import { clamp, dist } from '../core/util';
import { latLonToWorld, type WorldPoint } from '../geo/coords';
import type { GameDatabase } from '../data/database';
import type { GameContext } from './context';
import { withdrawWarehouseResource } from './warehouse';
import { commanderReadinessFloor } from './commander';

/**
 * Logistics: supply sources propagate through the region graph, units draw
 * fuel/ammunition from national stockpiles through that network, and supply
 * shortages degrade readiness, morale and finally equipment.
 */

const anchorCache = new WeakMap<GameDatabase, WorldPoint[]>();

export function regionAnchors(db: GameDatabase): WorldPoint[] {
  let cached = anchorCache.get(db);
  if (cached) return cached;
  cached = db.regions.all().map((r) => latLonToWorld(r.anchor));
  anchorCache.set(db, cached);
  return cached;
}

export function supplySources(ctx: GameContext, countryId: string): number[] {
  const sources = new Set<number>();
  for (const city of Object.values(ctx.state.cities)) {
    if (city.ownerId !== countryId) continue;
    if (!city.supplyHub) continue;
    const idx = ctx.db.regionIndex.get(city.regionId);
    if (idx !== undefined) sources.add(idx);
  }
  for (const building of ctx.state.buildings) {
    if (!building.active || building.ownerId !== countryId) continue;
    const def = ctx.db.buildings.get(building.defId);
    if (def.supplyOutput >= 15) {
      const idx = ctx.db.regionIndex.get(building.regionId);
      if (idx !== undefined) sources.add(idx);
    }
  }
  return [...sources];
}

/** Supply level (0..1) per region for a country. */
export function computeSupply(ctx: GameContext, countryId: string): Float32Array {
  const db = ctx.db;
  const country = ctx.state.countries[countryId];
  const levels = new Float32Array(db.regionOrder.length);
  if (!country) return levels;
  const anchors = regionAnchors(db);
  const rangeKm = 1300 * (1 + country.modifiers.logistics);
  const sources = supplySources(ctx, countryId);
  const queue: number[] = [];
  for (const src of sources) {
    if (levels[src]! < 1) {
      levels[src] = 1;
      queue.push(src);
    }
  }
  let guard = 0;
  while (queue.length > 0 && guard++ < 5000) {
    const current = queue.shift()!;
    const level = levels[current]!;
    if (level < 0.08) continue;
    for (const neighbor of db.regionNeighbors[current] ?? []) {
      const d = dist(anchors[current]!.x, anchors[current]!.y, anchors[neighbor]!.x, anchors[neighbor]!.y);
      const decay = Math.exp(-d / Math.max(150, rangeKm * 0.45));
      const next = level * decay;
      if (next > levels[neighbor]! + 0.02) {
        levels[neighbor] = next;
        queue.push(neighbor);
      }
    }
  }
  return levels;
}

/** Hourly logistics tick: regional supply levels + resupply + attrition. */
export function updateLogistics(ctx: GameContext): void {
  const state = ctx.state;
  const db = ctx.db;
  const supplyByCountry = new Map<string, Float32Array>();
  for (const country of Object.values(state.countries)) {
    const levels = computeSupply(ctx, country.id);
    supplyByCountry.set(country.id, levels);
    for (const region of Object.values(state.regions)) {
      if (region.controllerId !== country.id) continue;
      const level = levels[region.regionIndex] ?? 0;
      region.supply = clamp(level, 0, 1);
    }
  }

  for (const unit of state.units) {
    if (unit.status === 'destroyed') continue;
    const country = state.countries[unit.ownerId];
    if (!country) continue;
    const regionIdx = unit.regionId ? db.regionIndex.get(unit.regionId) : undefined;
    const region = unit.regionId ? state.regions[unit.regionId] : undefined;
    let supply = regionIdx !== undefined ? (supplyByCountry.get(unit.ownerId)?.[regionIdx] ?? 0) : 0;
    if (region && region.controllerId !== unit.ownerId) supply *= 0.35;
    if (unit.baseCityId) {
      const base = state.cities[unit.baseCityId];
      if (base && base.ownerId === unit.ownerId && base.supplyHub) supply = Math.max(supply, 0.9);
    }

    if (supply > 0.05) {
      const ammoNeed = unit.maxAmmo - unit.ammo;
      const fuelNeed = unit.maxFuel - unit.fuel;
      const ammoRate = Math.min(ammoNeed, (8 + unit.maxAmmo * 0.12) * supply);
      const fuelRate = Math.min(fuelNeed, (6 + unit.maxFuel * 0.1) * supply);
      const ammoTaken = withdrawWarehouseResource(ctx, unit.ownerId, 'ammunition', ammoRate);
      const fuelTaken = withdrawWarehouseResource(ctx, unit.ownerId, 'fuel', fuelRate);
      unit.ammo += ammoTaken;
      unit.fuel += fuelTaken;

      unit.readiness = clamp(unit.readiness + 0.1 * supply, 0, 1);
      unit.morale = clamp(unit.morale + 0.9 * supply, 0, 100);
      if (unit.hp < unit.maxHp) {
        unit.hp = Math.min(unit.maxHp, unit.hp + unit.maxHp * 0.015 * supply);
      }
      if (supply < 0.2) {
        ctx.events.emit('unit:lowSupply', { unitId: unit.id });
      }
    } else {
      // A commander with logistics skill keeps a cut-off unit from collapsing.
      const readinessFloor = Math.max(0.05, commanderReadinessFloor(ctx, unit));
      unit.readiness = clamp(unit.readiness - 0.05, readinessFloor, 1);
      unit.morale = clamp(unit.morale - 0.35, 0, 100);
      unit.hp -= unit.maxHp * 0.004;
      if (unit.hp <= 0) {
        unit.status = 'destroyed';
        ctx.events.emit('unit:destroyed', {
          unitId: unit.id,
          defId: unit.defId,
          ownerId: unit.ownerId,
          x: unit.x,
          y: unit.y,
        });
      }
    }
  }
  if (state.units.some((u) => u.status === 'destroyed')) {
    state.units = state.units.filter((u) => u.status !== 'destroyed');
    ctx.rebuildIndices();
  }
}

/** Average supply across a country's controlled regions (0..1). */
export function averageSupply(ctx: GameContext, countryId: string): number {
  let total = 0;
  let count = 0;
  for (const region of Object.values(ctx.state.regions)) {
    if (region.controllerId !== countryId) continue;
    total += region.supply;
    count++;
  }
  return count === 0 ? 0 : total / count;
}
