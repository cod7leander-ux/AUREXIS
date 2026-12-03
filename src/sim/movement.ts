import { clamp, dist } from '../core/util';
import { indexToGrid, worldToCellIndex, cellCenterWorld } from '../geo/coords';
import type { GameContext } from './context';
import { findPath } from './pathfinding';
import type { GameState, UnitOrder, UnitState } from '../world/state';
import { isAtWar } from '../world/state';

/** Orders */

export function issueOrder(ctx: GameContext, unit: UnitState, order: UnitOrder): boolean {
  if (unit.status === 'destroyed') return false;
  const def = ctx.db.units.get(unit.defId);
  const state = ctx.state;

  if (order.type === 'attack' && order.targetId !== undefined) {
    const target = ctx.unitIndex.get(order.targetId);
    if (!target || target.ownerId === unit.ownerId) return false;
    if (!isAtWar(state, unit.ownerId, target.ownerId)) return false;
  }

  unit.order = order;
  unit.targetId = order.type === 'attack' ? (order.targetId ?? null) : null;
  unit.path = [];
  unit.pathIndex = 0;
  unit.moving = false;
  unit.captureProgress = 0;

  if (order.type === 'move' || order.type === 'attack' || order.type === 'capture' || order.type === 'retreat') {
    const target = order.targetId !== undefined ? ctx.unitIndex.get(order.targetId) : undefined;
    const x = target ? target.x : order.x;
    const y = target ? target.y : order.y;
    if (x === undefined || y === undefined) return false;
    const goal = worldToCellIndex({ x, y }, ctx.db.map.grid);
    const start = worldToCellIndex({ x: unit.x, y: unit.y }, ctx.db.map.grid);
    unit.path = findPath(ctx.db.map, start, goal, def.domain);
    unit.pathIndex = 0;
    unit.distanceToGoal = dist(unit.x, unit.y, x, y);
    unit.status = unit.path.length > 0 ? 'moving' : 'idle';
    unit.moving = unit.path.length > 0;
  } else if (order.type === 'patrol') {
    unit.status = 'moving';
  } else if (order.type === 'intercept') {
    unit.status = 'moving';
  }

  ctx.events.emit('unit:ordered', { unitId: unit.id, order: order.type });
  return true;
}

export function stopUnit(unit: UnitState): void {
  unit.order = null;
  unit.path = [];
  unit.pathIndex = 0;
  unit.moving = false;
  unit.targetId = null;
  unit.status = 'idle';
}

export function maxWeaponRange(ctx: GameContext, unit: UnitState): number {
  const def = ctx.db.units.get(unit.defId);
  let range = 0;
  for (const wid of def.weaponIds) {
    const w = ctx.db.weapons.tryGet(wid);
    if (w) range = Math.max(range, w.rangeKm);
  }
  return range;
}

/** Movement + order execution, called every simulation tick. */
export function updateMovement(ctx: GameContext): void {
  const state = ctx.state;
  for (const unit of state.units) {
    if (unit.status === 'destroyed') continue;
    // Distant/AI units update at a lower, deterministic cadence.
    if (unit.lod > 1 && (state.clock.tick + unit.id) % unit.lod !== 0) continue;

    const def = ctx.db.units.get(unit.defId);
    tickUnit(ctx, unit, def.domain, def.speedKmh, def.operationalRangeKm, def.fuelCapacity);

    // Air units automatically return to base when fuel runs low.
    if (def.domain === 'air' && !unit.order && unit.fuel < unit.maxFuel * 0.25) {
      const base = unit.baseCityId ? ctx.db.cities.tryGet(unit.baseCityId) : undefined;
      if (base) {
        const cell = ctx.db.cityCell.get(base.id);
        if (cell !== undefined) {
          const center = cellCenterWorld(cell, ctx.db.map.grid);
          issueOrder(ctx, unit, { type: 'retreat', x: center.x, y: center.y });
        }
      }
    }
  }
}

function tickUnit(
  ctx: GameContext,
  unit: UnitState,
  domain: 'land' | 'air' | 'sea',
  baseSpeed: number,
  rangeKm: number,
  fuelCapacity: number,
): void {
  const state = ctx.state;
  const order = unit.order;
  if (!order) {
    regenReadiness(unit, 0.0008);
    return;
  }

  // Track dynamic targets.
  let goalX = order.x;
  let goalY = order.y;
  if (order.type === 'attack' && order.targetId !== undefined) {
    const target = ctx.unitIndex.get(order.targetId);
    if (!target || target.status === 'destroyed') {
      stopUnit(unit);
      return;
    }
    goalX = target.x;
    goalY = target.y;
    unit.targetId = target.id;
    if (dist(unit.x, unit.y, target.x, target.y) <= maxWeaponRange(ctx, unit)) {
      unit.moving = false;
      unit.path = [];
      unit.pathIndex = 0;
      unit.status = 'engaged';
      return;
    }
  }
  if (goalX === undefined || goalY === undefined) {
    stopUnit(unit);
    return;
  }

  // Re-path dynamic targets occasionally.
  if (order.type === 'attack' && unit.path.length === 0 && (state.clock.tick + unit.id) % 5 === 0) {
    const goalCell = worldToCellIndex({ x: goalX, y: goalY }, ctx.db.map.grid);
    const startCell = worldToCellIndex({ x: unit.x, y: unit.y }, ctx.db.map.grid);
    unit.path = findPath(ctx.db.map, startCell, goalCell, domain);
  }

  const cell = worldToCellIndex({ x: unit.x, y: unit.y }, ctx.db.map.grid);
  const terrain = ctx.db.map.terrainAtCell(cell);
  const roadMult = domain === 'land' ? ctx.db.map.roadMultiplierAtCell(cell) : 1;
  const supplyFactor = 0.55 + 0.45 * clamp(unit.readiness, 0, 1);
  const moraleFactor = 0.75 + 0.25 * clamp01(unit.morale / 100);
  let speed = baseSpeed * supplyFactor * moraleFactor;
  if (domain === 'land') speed /= terrain.moveCost;
  if (domain === 'sea') speed = baseSpeed;
  speed *= roadMult;
  if (unit.fuel <= 0.01) speed = 0;

  const step = (speed / 60) * 1; // km per tick (minute)

  // Choose the next waypoint.
  let wx: number;
  let wy: number;
  if (domain === 'air') {
    wx = goalX;
    wy = goalY;
  } else if (unit.path.length > 0 && unit.pathIndex < unit.path.length) {
    const nextCell = unit.path[unit.pathIndex]!;
    const c = cellCenterWorld(nextCell, ctx.db.map.grid);
    wx = c.x;
    wy = c.y;
  } else if (unit.path.length > 0) {
    const c = cellCenterWorld(unit.path[unit.path.length - 1]!, ctx.db.map.grid);
    wx = c.x;
    wy = c.y;
  } else {
    wx = goalX;
    wy = goalY;
  }

  const remaining = dist(unit.x, unit.y, wx, wy);
  unit.distanceToGoal = dist(unit.x, unit.y, goalX, goalY);

  if (remaining <= step || remaining < 0.5) {
    unit.x = wx;
    unit.y = wy;
    if (domain !== 'air' && unit.path.length > 0) {
      unit.pathIndex++;
      if (unit.pathIndex >= unit.path.length) {
        unit.path = [];
        unit.pathIndex = 0;
        // Final approach to the exact destination.
        const finalDist = dist(unit.x, unit.y, goalX, goalY);
        if (finalDist > 1) {
          unit.x = goalX;
          unit.y = goalY;
        }
        arrive(ctx, unit, order);
      }
    } else {
      unit.x = goalX;
      unit.y = goalY;
      arrive(ctx, unit, order);
    }
  } else {
    unit.x += ((wx - unit.x) / remaining) * step;
    unit.y += ((wy - unit.y) / remaining) * step;
  }

  // Fuel burn: operational range / capacity gives km per fuel unit.
  const kmPerFuel = Math.max(0.01, rangeKm / Math.max(1, fuelCapacity));
  const burn = (step * (domain === 'air' ? 1.8 : 1)) / kmPerFuel;
  unit.fuel = Math.max(0, unit.fuel - burn);
  if (unit.fuel <= 0) {
    unit.readiness = Math.max(0.1, unit.readiness - 0.002);
  }

  // Position bookkeeping.
  const newCell = worldToCellIndex({ x: unit.x, y: unit.y }, ctx.db.map.grid);
  if (newCell !== unit.cell) {
    unit.cell = newCell;
    unit.regionId = ctx.db.map.regionIdAtCell(newCell);
  }
  unit.moving = true;
  if (unit.status !== 'engaged') unit.status = 'moving';
  unit.readiness = clamp(unit.readiness - 0.00004, 0.15, 1);
}

function arrive(ctx: GameContext, unit: UnitState, order: UnitOrder): void {
  unit.moving = false;
  if (order.type === 'move' || order.type === 'retreat' || order.type === 'capture') {
    unit.order = null;
    unit.status = 'idle';
    ctx.events.emit('unit:arrived', { unitId: unit.id });
    if (order.type === 'retreat' && ctx.db.units.get(unit.defId).domain === 'air') {
      unit.status = 'resupplying';
    }
  } else if (order.type === 'patrol') {
    unit.status = 'idle';
  }
}

function regenReadiness(unit: UnitState, rate: number): void {
  if (unit.readiness < 1) unit.readiness = clamp(unit.readiness + rate, 0, 1);
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

/** Test helper: number of grid cells a unit would traverse. */
export function planPathLength(state: GameState, ctx: GameContext, unit: UnitState, x: number, y: number): number {
  const def = ctx.db.units.get(unit.defId);
  const start = worldToCellIndex({ x: unit.x, y: unit.y }, ctx.db.map.grid);
  const goal = worldToCellIndex({ x, y }, ctx.db.map.grid);
  return findPath(ctx.db.map, start, goal, def.domain).length;
}

/** Debug helper used by the overlay. */
export function unitGridPosition(ctx: GameContext, unit: UnitState): { col: number; row: number } {
  return indexToGrid(unit.cell, ctx.db.map.grid);
}
