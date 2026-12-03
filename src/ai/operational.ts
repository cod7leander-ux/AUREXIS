import { dist } from '../core/util';
import { latLonToWorld } from '../geo/coords';
import type { GameContext } from '../sim/context';
import type { AIState } from '../world/state';
import { issueOrder } from '../sim/movement';
import { enqueueProduction } from '../sim/production';
import { canProduceUnit, unitsOf } from '../sim/units';
import { isAtWar } from '../world/state';

/**
 * Operational AI: army/fleet/air-force tasking, production and logistics.
 * Runs on a slower cadence than tactical unit decisions.
 */
export function updateOperationalAI(ctx: GameContext): void {
  for (const [countryId, ai] of Object.entries(ctx.state.ai)) {
    if (ctx.clock.tick - ai.lastOperationalTick < 360) continue;
    ai.lastOperationalTick = ctx.clock.tick;
    const country = ctx.state.countries[countryId];
    if (!country) continue;

    manageProduction(ctx, countryId, ai);
    assignLandForces(ctx, countryId, ai);
    assignAirForces(ctx, countryId, ai);
    assignNavalForces(ctx, countryId, ai);
    routeLogistics(ctx, countryId);
  }
}

function manageProduction(ctx: GameContext, countryId: string, ai: AIState): void {
  const state = ctx.state;
  const country = state.countries[countryId];
  if (!country) return;
  const unitCount = unitsOf(ctx, countryId).length;
  const cap = 70;
  if (unitCount >= cap) return;
  if ((country.resources.money ?? 0) < 2500) return;

  const target = ai.desiredUnits[0];
  if (!target) return;
  const cities = Object.values(state.cities)
    .filter((c) => c.ownerId === countryId && c.queue.length < 3)
    .filter((c) => canProduceUnit(ctx, c.id, countryId, target).ok)
    .sort((a, b) => a.queue.length - b.queue.length || (a.supplyHub === b.supplyHub ? 0 : a.supplyHub ? -1 : 1));
  const city = cities[0];
  if (!city) return;
  if (!canProduceUnit(ctx, city.id, countryId, target).ok) return;
  const result = enqueueProduction(ctx, city.id, 'unit', target);
  if (!result.ok) return;

  // Economic focus: invest in infrastructure when the treasury is healthy.
  if (ai.focus === 'economy' && (country.resources.money ?? 0) > 12000 && ctx.rng.chance(0.35)) {
    const buildingChoices = ['building.industrial_plant', 'building.refinery', 'building.logistics_depot', 'building.power_plant'];
    const pick = ctx.rng.pick(buildingChoices);
    for (const candidate of Object.values(state.cities)) {
      if (candidate.ownerId !== countryId || candidate.queue.length >= 3) continue;
      if (!townHas(ctx, candidate.id, countryId, pick)) {
        enqueueProduction(ctx, candidate.id, 'building', pick);
        break;
      }
    }
  }
}

function townHas(ctx: GameContext, cityId: string, ownerId: string, defId: string): boolean {
  return ctx.state.buildings.some((b) => b.cityId === cityId && b.ownerId === ownerId && b.defId === defId);
}

function assignLandForces(ctx: GameContext, countryId: string, ai: AIState): void {
  const land = unitsOf(ctx, countryId, 'land').filter((u) => !u.order);
  if (land.length === 0) return;
  const objectives = ai.objectives.filter((o) => o.kind === 'attack' || o.kind === 'defend');
  if (objectives.length === 0) {
    // Peace-time: garrison the capital and border regions loosely.
    return;
  }

  const used = new Set<number>();
  for (const objective of objectives) {
    const region = ctx.state.regions[objective.regionId];
    if (!region) continue;
    const regionDef = ctx.db.regions.get(region.id);
    if (objective.kind === 'attack' && !isAtWar(ctx.state, countryId, region.controllerId)) continue;
    const target = latLonToWorld(regionDef.anchor);
    const candidates = land
      .filter((u) => !used.has(u.id))
      .map((u) => ({ unit: u, d: dist(u.x, u.y, target.x, target.y) }))
      .sort((a, b) => a.d - b.d)
      .slice(0, objective.kind === 'defend' ? 3 : 4);
    for (const { unit } of candidates) {
      const orderType = objective.kind === 'defend' ? 'move' : 'capture';
      if (issueOrder(ctx, unit, { type: orderType, x: target.x, y: target.y, regionId: region.id })) {
        used.add(unit.id);
      }
    }
  }
}

function assignAirForces(ctx: GameContext, countryId: string, ai: AIState): void {
  const air = unitsOf(ctx, countryId, 'air').filter((u) => !u.order);
  if (air.length === 0) return;
  const enemies = ai.contacts;
  if (enemies.length > 0) {
    for (let i = 0; i < air.length && i < enemies.length; i++) {
      const contact = enemies[i]!;
      const unit = air[i]!;
      const targetUnit = ctx.unitIndex.get(contact.unitId);
      if (targetUnit && isAtWar(ctx.state, countryId, targetUnit.ownerId)) {
        issueOrder(ctx, unit, { type: 'attack', targetId: targetUnit.id });
      }
    }
    return;
  }
  // Reconnaissance patrol over the nearest contested border.
  const objective = ai.objectives.find((o) => o.kind === 'attack');
  if (objective) {
    const regionDef = ctx.db.regions.get(objective.regionId);
    const target = latLonToWorld(regionDef.anchor);
    for (const unit of air.slice(0, 2)) {
      issueOrder(ctx, unit, { type: 'patrol', x: target.x, y: target.y });
    }
  }
}

function assignNavalForces(ctx: GameContext, countryId: string, ai: AIState): void {
  const naval = unitsOf(ctx, countryId, 'sea').filter((u) => !u.order);
  if (naval.length === 0) return;
  const enemyContacts = ai.contacts.filter((c) => c.domain === 'sea');
  for (let i = 0; i < naval.length; i++) {
    const unit = naval[i]!;
    const contact = enemyContacts[i];
    if (contact) {
      const targetUnit = ctx.unitIndex.get(contact.unitId);
      if (targetUnit && isAtWar(ctx.state, countryId, targetUnit.ownerId)) {
        issueOrder(ctx, unit, { type: 'attack', targetId: targetUnit.id });
        continue;
      }
    }
    if (ai.objectives[0]) {
      const regionDef = ctx.db.regions.get(ai.objectives[0].regionId);
      const target = latLonToWorld(regionDef.anchor);
      const water = ctx.db.map.nearestWaterCell(target, 10);
      if (water >= 0) {
        const c = ctx.db.map.cellCenter(water);
        issueOrder(ctx, unit, { type: 'patrol', x: c.x, y: c.y });
      }
    }
  }
}

function routeLogistics(ctx: GameContext, countryId: string): void {
  for (const unit of ctx.state.units) {
    if (unit.ownerId !== countryId || unit.order) continue;
    if (unit.ammo > unit.maxAmmo * 0.4 && unit.fuel > unit.maxFuel * 0.4) continue;
    // Move to the nearest supplied friendly city.
    let best: { x: number; y: number; d: number } | null = null;
    for (const city of Object.values(ctx.state.cities)) {
      if (city.ownerId !== countryId || !city.supplyHub) continue;
      const def = ctx.db.cities.get(city.id);
      const p = latLonToWorld({ lat: def.lat, lon: def.lon });
      const d = dist(unit.x, unit.y, p.x, p.y);
      if (!best || d < best.d) best = { x: p.x, y: p.y, d };
    }
    if (best && best.d > 30) issueOrder(ctx, unit, { type: 'move', x: best.x, y: best.y });
  }
}
