import { clamp } from '../core/util';
import type { GameContext } from './context';
import type { ProductionEntry } from '../world/state';
import { canAfford, recomputeModifiers, spend } from './economy';
import { canConstructBuilding, canProduceUnit, spawnAtCity } from './units';

export interface EnqueueResult {
  ok: boolean;
  reason?: string;
  entry?: ProductionEntry;
}

/** Queue a unit or building; costs are paid up front (standard RTS model). */
export function enqueueProduction(
  ctx: GameContext,
  cityId: string,
  kind: 'unit' | 'building',
  defId: string,
  options: { targetRegionId?: string | null } = {},
): EnqueueResult {
  const state = ctx.state;
  const city = state.cities[cityId];
  if (!city) return { ok: false, reason: 'unknown_city' };
  const country = state.countries[city.ownerId];
  if (!country) return { ok: false, reason: 'unknown_country' };

  const def = kind === 'unit' ? ctx.db.units.tryGet(defId) : ctx.db.buildings.tryGet(defId);
  if (!def) return { ok: false, reason: 'unknown_definition' };

  const check = kind === 'unit'
    ? canProduceUnit(ctx, cityId, city.ownerId, defId)
    : canConstructBuilding(ctx, cityId, city.ownerId, defId);
  if (!check.ok) return { ok: false, reason: check.reason };

  if (!canAfford(country, def.cost)) return { ok: false, reason: 'insufficient_resources' };
  spend(country, def.cost);

  const entry: ProductionEntry = {
    id: state.nextEntityId++,
    kind,
    defId,
    cityId,
    ownerId: city.ownerId,
    remainingHours: def.buildTimeHours,
    paid: true,
    targetRegionId: options.targetRegionId ?? null,
    count: 1,
  };
  city.queue.push(entry);
  state.production.push(entry);
  ctx.events.emit('production:queued', { cityId, defId, kind });
  return { ok: true, entry };
}

export function cancelProduction(ctx: GameContext, entryId: number, refundRatio = 0.5): boolean {
  const state = ctx.state;
  const idx = state.production.findIndex((p) => p.id === entryId);
  if (idx < 0) return false;
  const entry = state.production[idx]!;
  const city = state.cities[entry.cityId];
  if (city) {
    const ci = city.queue.findIndex((p) => p.id === entryId);
    if (ci >= 0) city.queue.splice(ci, 1);
  }
  const def = entry.kind === 'unit' ? ctx.db.units.tryGet(entry.defId) : ctx.db.buildings.tryGet(entry.defId);
  const country = city ? state.countries[city.ownerId] : undefined;
  if (def && country && refundRatio > 0) {
    for (const [rid, amount] of Object.entries(def.cost)) {
      country.resources[rid] = (country.resources[rid] ?? 0) + amount * refundRatio;
    }
  }
  state.production.splice(idx, 1);
  return true;
}

/** Hourly production progress. */
export function updateProduction(ctx: GameContext): void {
  const state = ctx.state;
  const completed: ProductionEntry[] = [];

  for (const entry of [...state.production]) {
    const city = state.cities[entry.cityId];
    if (!city) {
      removeEntry(state.production, entry);
      continue;
    }
    const country = state.countries[city.ownerId];
    if (!country) continue;
    if (city.ownerId !== entry.ownerId) {
      // City lost while producing: the order is lost.
      removeEntry(state.production, entry);
      const ci = city.queue.findIndex((p) => p.id === entry.id);
      if (ci >= 0) city.queue.splice(ci, 1);
      ctx.events.emit('production:halted', { cityId: city.id, defId: entry.defId, reason: 'city_captured' });
      continue;
    }

    const rate = (1 + country.modifiers.production) * (0.6 + (country.stability / 100) * 0.5);
    entry.remainingHours = Math.max(0, entry.remainingHours - rate);
    if (entry.remainingHours > 0) continue;
    completed.push(entry);
  }

  for (const entry of completed) {
    const city = state.cities[entry.cityId];
    if (!city) {
      removeEntry(state.production, entry);
      continue;
    }
    removeEntry(state.production, entry);
    city.queue = city.queue.filter((p) => p.id !== entry.id);

    if (entry.kind === 'unit') {
      const check = canProduceUnit(ctx, city.id, city.ownerId, entry.defId);
      if (!check.ok) {
        ctx.events.emit('production:halted', { cityId: city.id, defId: entry.defId, reason: check.reason ?? 'blocked' });
        continue;
      }
      const unit = spawnAtCity(ctx.db, ctx.state, city.ownerId, entry.defId, city.id);
      if (unit) {
        state.stats.unitsBuilt++;
        ctx.rebuildIndices();
        ctx.events.emit('production:complete', { cityId: city.id, defId: entry.defId, kind: 'unit' });
        ctx.events.emit('unit:spawned', { unitId: unit.id, defId: unit.defId, ownerId: unit.ownerId });
      }
    } else {
      const bdef = ctx.db.buildings.tryGet(entry.defId);
      if (!bdef) continue;
      const existing = state.buildings.filter(
        (b) => b.cityId === city.id && b.defId === entry.defId && b.ownerId === city.ownerId,
      );
      if (existing.length >= 3) {
        ctx.events.emit('production:halted', { cityId: city.id, defId: entry.defId, reason: 'limit_reached' });
        continue;
      }
      const regionId = city.regionId;
      state.buildings.push({
        id: state.nextEntityId++,
        defId: entry.defId,
        ownerId: city.ownerId,
        cityId: city.id,
        regionId,
        hp: bdef.hp,
        maxHp: bdef.hp,
        active: true,
        constructionHoursLeft: 0,
        weaponCooldowns: bdef.weaponIds?.map(() => 0) ?? [],
      });
      recomputeModifiers(ctx, city.ownerId);
      ctx.events.emit('production:complete', { cityId: city.id, defId: entry.defId, kind: 'building' });
    }
  }
}

function removeEntry(list: ProductionEntry[], entry: ProductionEntry): void {
  const idx = list.findIndex((p) => p.id === entry.id);
  if (idx >= 0) list.splice(idx, 1);
}

export function productionRate(ctx: GameContext, countryId: string): number {
  const country = ctx.state.countries[countryId];
  if (!country) return 0;
  return clamp((1 + country.modifiers.production) * (0.6 + (country.stability / 100) * 0.5), 0.2, 3);
}
