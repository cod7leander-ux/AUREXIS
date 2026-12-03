import { dist } from '../core/util';
import { latLonToWorld } from '../geo/coords';
import type { GameContext } from '../sim/context';
import { issueOrder, maxWeaponRange, stopUnit } from '../sim/movement';
import { isAtWar } from '../world/state';

/**
 * Tactical AI: per-unit target selection, engagement, retreat and local
 * objective taking. Staggered across ticks so hundreds of units stay cheap.
 */
export function updateTacticalAI(ctx: GameContext): void {
  const state = ctx.state;
  for (const unit of state.units) {
    if (unit.status === 'destroyed') continue;
    const ai = state.ai[unit.ownerId];
    if (!ai) continue; // player-controlled
    if ((state.clock.tick + unit.id) % 5 !== 0) continue;

    const def = ctx.db.units.get(unit.defId);
    const country = state.countries[unit.ownerId];
    if (!country) continue;

    // Retreat badly damaged or unsupplied units.
    const critical = unit.hp < unit.maxHp * 0.3 || unit.readiness < 0.2 || unit.ammo < 1;
    if (critical) {
      if (unit.order?.type !== 'retreat') {
        const home = retreatTarget(ctx, unit);
        if (home) issueOrder(ctx, unit, { type: 'retreat', x: home.x, y: home.y });
      }
      continue;
    }

    // Engage known contacts in range.
    let bestContact: { id: number; d: number } | null = null;
    const range = maxWeaponRange(ctx, unit) + 20;
    for (const contact of ai.contacts) {
      const target = ctx.unitIndex.get(contact.unitId);
      if (!target || target.status === 'destroyed') continue;
      if (!isAtWar(state, unit.ownerId, target.ownerId)) continue;
      const d = dist(unit.x, unit.y, contact.x, contact.y);
      if (d > range) continue;
      if (!bestContact || d < bestContact.d) bestContact = { id: target.id, d };
    }
    if (bestContact) {
      if (unit.targetId !== bestContact.id || unit.order?.type !== 'attack') {
        issueOrder(ctx, unit, { type: 'attack', targetId: bestContact.id });
      }
      continue;
    }

    // Capture undefended enemy regions the unit is standing in.
    if (def.canCapture && unit.regionId) {
      const region = state.regions[unit.regionId];
      if (
        region &&
        region.controllerId !== unit.ownerId &&
        isAtWar(state, unit.ownerId, region.controllerId) &&
        !hasDefenders(ctx, unit.regionId, region.controllerId)
      ) {
        if (unit.order?.type !== 'capture' || unit.order.regionId !== region.id) {
          issueOrder(ctx, unit, { type: 'capture', x: unit.x, y: unit.y, regionId: region.id });
        }
        continue;
      }
    }

    // Pursue distant contacts when aggressive and idle.
    if (!unit.order && ai.aggression > 0.4) {
      const contact = ai.contacts
        .map((c) => ({ c, d: dist(unit.x, unit.y, c.x, c.y) }))
        .sort((a, b) => a.d - b.d)[0];
      if (contact && contact.d < 700) {
        const target = ctx.unitIndex.get(contact.c.unitId);
        if (target && isAtWar(state, unit.ownerId, target.ownerId)) {
          issueOrder(ctx, unit, { type: 'attack', targetId: target.id });
          continue;
        }
      }
    }

    // Defend own contested region if idle.
    if (!unit.order && unit.regionId) {
      const region = state.regions[unit.regionId];
      if (region?.contested && region.controllerId === unit.ownerId) {
        const enemy = ai.contacts.find((c) => dist(unit.x, unit.y, c.x, c.y) < 400);
        if (enemy) {
          const target = ctx.unitIndex.get(enemy.unitId);
          if (target && isAtWar(state, unit.ownerId, target.ownerId)) {
            issueOrder(ctx, unit, { type: 'attack', targetId: target.id });
          }
        }
      }
    }

  }
}

function hasDefenders(ctx: GameContext, regionId: string, controllerId: string): boolean {
  for (const unit of ctx.state.units) {
    if (unit.status === 'destroyed' || unit.regionId !== regionId) continue;
    if (unit.ownerId !== controllerId) continue;
    const def = ctx.db.units.get(unit.defId);
    if (def.domain === 'land' && unit.hp > 0) return true;
  }
  return false;
}

function retreatTarget(ctx: GameContext, unit: import('../world/state').UnitState): { x: number; y: number } | null {
  const state = ctx.state;
  if (unit.baseCityId) {
    const city = ctx.db.cities.tryGet(unit.baseCityId);
    if (city) return latLonToWorld({ lat: city.lat, lon: city.lon });
  }
  let best: { x: number; y: number; d: number } | null = null;
  for (const city of Object.values(state.cities)) {
    if (city.ownerId !== unit.ownerId) continue;
    const def = ctx.db.cities.get(city.id);
    const p = latLonToWorld({ lat: def.lat, lon: def.lon });
    const d = dist(unit.x, unit.y, p.x, p.y);
    if (!best || d < best.d) best = { x: p.x, y: p.y, d };
  }
  return best ? { x: best.x, y: best.y } : null;
}

/** Called by UI when the player overrides an AI unit (not used in Phase 1). */
export function releaseUnit(ctx: GameContext, unitId: number): void {
  const unit = ctx.unitIndex.get(unitId);
  if (unit) stopUnit(unit);
}
