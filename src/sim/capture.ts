import { clamp } from '../core/util';
import type { GameContext } from './context';
import { unitPower } from './combat';
import { isAtWar } from '../world/state';

/**
 * Territorial control. Ground capture-capable units contest enemy regions:
 *
 *   controller holds (control 1.0) -> contested -> control decays -> transferred
 *
 * Ownership (`ownerId`) stays as the legitimate claim; `controllerId` is who
 * actually administers the region. Cities and buildings follow the controller.
 */
export function updateCapture(ctx: GameContext): void {
  const state = ctx.state;
  const db = ctx.db;

  const attackersByRegion = new Map<string, Array<{ ownerId: string; power: number }>>();
  const defendersByRegion = new Map<string, number>();

  for (const unit of state.units) {
    if (unit.status === 'destroyed' || !unit.regionId) continue;
    const def = db.units.get(unit.defId);
    if (def.domain !== 'land') continue;
    const region = state.regions[unit.regionId];
    if (!region) continue;
    const power = unitPower(ctx, unit);
    if (unit.ownerId !== region.controllerId) {
      if (!isAtWar(state, unit.ownerId, region.controllerId)) continue;
      if (!def.canCapture) continue;
      const list = attackersByRegion.get(region.id) ?? [];
      list.push({ ownerId: unit.ownerId, power });
      attackersByRegion.set(region.id, list);
    } else {
      defendersByRegion.set(region.id, (defendersByRegion.get(region.id) ?? 0) + power);
    }
  }

  for (const region of Object.values(state.regions)) {
    const attackers = attackersByRegion.get(region.id);
    if (attackers && attackers.length > 0) {
      // Strongest attacker drives the flag.
      const byOwner = new Map<string, number>();
      for (const a of attackers) byOwner.set(a.ownerId, (byOwner.get(a.ownerId) ?? 0) + a.power);
      let leadOwner = '';
      let leadPower = 0;
      for (const [owner, power] of byOwner) {
        if (power > leadPower) {
          leadPower = power;
          leadOwner = owner;
        }
      }
      const defenders = defendersByRegion.get(region.id) ?? 0;
      region.contested = true;
      region.lastAttackerId = leadOwner;
      if (defenders <= 0.01) {
        const rate = db.config.tuning.captureRatePerHour;
        const strengthFactor = clamp(1 + leadPower / 60, 0.5, 3);
        region.control = clamp(region.control - rate * strengthFactor * 0.25, -1, 1);
        if (region.control <= 0) {
          transferRegion(ctx, region.id, leadOwner);
        }
      } else {
        // Contested but defended: control slowly recovers.
        region.control = clamp(region.control + 0.004, 0, 1);
      }
    } else {
      region.contested = false;
      region.control = clamp(region.control + 0.01, 0, 1);
    }
  }
}

export function transferRegion(ctx: GameContext, regionId: string, newControllerId: string): void {
  const state = ctx.state;
  const region = state.regions[regionId];
  if (!region) return;
  if (region.controllerId === newControllerId) return;
  const previous = region.controllerId;
  region.controllerId = newControllerId;
  region.control = 0.35;
  region.changedTick = state.clock.tick;
  // ownerId is the legitimate claim and is intentionally retained after capture.
  state.stats.regionsCaptured++;

  for (const city of Object.values(state.cities)) {
    if (city.regionId !== regionId) continue;
    if (city.ownerId === newControllerId) continue;
    const oldOwner = city.ownerId;
    city.ownerId = newControllerId;
    city.changedTick = state.clock.tick;
    // A share of the city's installations changes hands damaged.
    for (const building of state.buildings) {
      if (building.cityId !== city.id) continue;
      building.ownerId = newControllerId;
      if (building.active) building.hp = Math.max(1, Math.round(building.hp * 0.8));
    }
    for (const entry of [...state.production]) {
      if (entry.cityId !== city.id) continue;
      if (entry.ownerId === newControllerId) continue;
      state.production = state.production.filter((p) => p.id !== entry.id);
      city.queue = city.queue.filter((p) => p.id !== entry.id);
    }
    ctx.events.emit('city:captured', { cityId: city.id, from: oldOwner, to: newControllerId });
  }

  ctx.events.emit('region:captured', { regionId, from: previous, to: newControllerId });
  ctx.events.emit('country:occupied', { regionId, countryId: newControllerId });
  if (newControllerId === state.playerCountryId) {
    ctx.events.emit('ui:notify', {
      textKey: 'notify.regionCaptured',
      params: { region: ctx.db.regions.get(regionId).nameKey },
      level: 'info',
    });
  } else if (previous === state.playerCountryId) {
    ctx.events.emit('ui:notify', {
      textKey: 'notify.regionLost',
      params: { region: ctx.db.regions.get(regionId).nameKey },
      level: 'error',
    });
  }
}
