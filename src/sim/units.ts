import { latLonToWorld, worldToCellIndex } from '../geo/coords';
import type { GameDatabase } from '../data/database';
import type { GameState, UnitState } from '../world/state';
import { createLogger } from '../core/log';
import { hashString } from '../core/rng';
import type { GameContext } from './context';

const log = createLogger('units');

export interface SpawnOptions {
  baseCityId?: string | null;
  regionId?: string | null;
  jitterKm?: number;
}

/**
 * Create and register a unit instance. Single canonical path used by the
 * initial scenario, production, events and AI so all units share invariants.
 */
export function spawnUnit(
  db: GameDatabase,
  state: GameState,
  ownerId: string,
  defId: string,
  x: number,
  y: number,
  options: SpawnOptions = {},
): UnitState | null {
  const def = db.units.tryGet(defId);
  if (!def) {
    log.warn(`spawn: unknown unit "${defId}"`);
    return null;
  }
  let px = x;
  let py = y;
  if (def.domain === 'sea') {
    const water = db.map.nearestWaterCell({ x, y }, 10);
    if (water < 0) return null;
    const c = db.map.cellCenter(water);
    px = c.x;
    py = c.y;
  } else if (def.domain === 'land') {
    const land = db.map.nearestLandCell({ x, y }, 8);
    if (land < 0) return null;
    const c = db.map.cellCenter(land);
    px = c.x;
    py = c.y;
  }
  const cell = worldToCellIndex({ x: px, y: py }, db.map.grid);
  const unit: UnitState = {
    id: state.nextEntityId++,
    defId,
    ownerId,
    x: px,
    y: py,
    cell,
    hp: def.hp,
    maxHp: def.hp,
    fuel: def.fuelCapacity,
    maxFuel: def.fuelCapacity,
    ammo: def.ammoCapacity,
    maxAmmo: def.ammoCapacity,
    morale: 70,
    readiness: 0.85,
    status: 'idle',
    order: null,
    path: [],
    pathIndex: 0,
    targetId: null,
    weaponCooldowns: def.weaponIds.map(() => 0),
    baseCityId: options.baseCityId ?? null,
    regionId: options.regionId ?? db.map.regionIdAtCell(cell),
    createdAtTick: state.clock.tick,
    lod: 1,
    lastCombatTick: -999,
    captureProgress: 0,
    moving: false,
    distanceToGoal: 0,
  };
  state.units.push(unit);
  return unit;
}

export function spawnAtCity(
  db: GameDatabase,
  state: GameState,
  ownerId: string,
  defId: string,
  cityId: string,
  rngJitter?: { x: number; y: number },
): UnitState | null {
  const city = db.cities.tryGet(cityId);
  if (!city) return null;
  const p = latLonToWorld({ lat: city.lat, lon: city.lon });
  const def = db.units.tryGet(defId);
  const jitter = def?.domain === 'land' ? 40 : 0;
  // Deterministic positional jitter derived from the city id (no Math.random in sim).
  const h = hashString(cityId);
  const jx = rngJitter?.x ?? (jitter ? (((h & 0xff) / 255) - 0.5) * jitter : 0);
  const jy = rngJitter?.y ?? (jitter ? ((((h >> 8) & 0xff) / 255) - 0.5) * jitter : 0);
  const unit = spawnUnit(db, state, ownerId, defId, p.x + jx, p.y + jy, { baseCityId: cityId });
  if (unit && def?.domain === 'air') unit.baseCityId = cityId;
  return unit;
}

/** Legacy building ids that have always acted as air and naval hosts. */
const AIR_HOST_IDS = ['building.airbase', 'building.aircraft_factory'];
const NAVAL_HOST_IDS = ['building.shipyard', 'building.naval_base'];

/**
 * Whether a city has an operational facility able to host a unit category.
 *
 * Accepts the historical hardcoded ids so existing content is untouched, and
 * additionally any facility whose definition declares `hostsCategories`, which
 * is how new facilities (for example a Transport Airfield) become real bases
 * instead of decorative buildings. Incomplete, inactive and destroyed sites
 * cannot host units.
 */
export function cityHostsCategory(
  ctx: GameContext,
  cityId: string,
  ownerId: string,
  category: 'air' | 'naval',
): boolean {
  const legacyIds = category === 'air' ? AIR_HOST_IDS : NAVAL_HOST_IDS;
  for (const building of ctx.state.buildings) {
    if (building.cityId !== cityId || building.ownerId !== ownerId || !building.active) continue;
    if (building.constructionHoursLeft > 0 || building.hp <= 0) continue;
    if (legacyIds.includes(building.defId)) return true;
    const def = ctx.db.buildings.tryGet(building.defId);
    if (def?.hostsCategories?.includes(category)) return true;
  }
  return false;
}

/** Production capability check for a unit in a given city. */
export function canProduceUnit(ctx: GameContext, cityId: string, ownerId: string, defId: string): { ok: boolean; reason?: string } {
  const state = ctx.state;
  const db = ctx.db;
  const city = state.cities[cityId];
  if (!city) return { ok: false, reason: 'unknown_city' };
  if (city.ownerId !== ownerId) return { ok: false, reason: 'not_owner' };
  const def = db.units.tryGet(defId);
  if (!def) return { ok: false, reason: 'unknown_unit' };
  const country = state.countries[ownerId];
  if (!country) return { ok: false, reason: 'unknown_country' };
  for (const techId of def.requiresTechs) {
    if (!country.techs.includes(techId)) return { ok: false, reason: `requires ${techId}` };
  }
  const activeBuildings = state.buildings.filter(
    (b) => b.cityId === cityId && b.ownerId === ownerId && b.active,
  );
  const hasProducer = activeBuildings.some((b) => {
    const bdef = db.buildings.get(b.defId);
    return def.producedBy.includes(b.defId) || bdef.producesUnits.includes(defId);
  });
  if (!hasProducer) return { ok: false, reason: 'no_production_building' };
  if (def.domain === 'sea') {
    if (!city.coastal) return { ok: false, reason: 'not_coastal' };
    if (!cityHostsCategory(ctx, cityId, ownerId, 'naval')) {
      return { ok: false, reason: 'no_shipyard' };
    }
  }
  if (def.domain === 'air') {
    if (!cityHostsCategory(ctx, cityId, ownerId, 'air')) {
      return { ok: false, reason: 'no_airbase' };
    }
  }
  return { ok: true };
}

export function canConstructBuilding(ctx: GameContext, cityId: string, ownerId: string, defId: string): { ok: boolean; reason?: string } {
  const state = ctx.state;
  const city = state.cities[cityId];
  if (!city || city.ownerId !== ownerId) return { ok: false, reason: 'not_owner' };
  const def = ctx.db.buildings.tryGet(defId);
  if (!def) return { ok: false, reason: 'unknown_building' };
  const country = state.countries[ownerId];
  if (!country) return { ok: false, reason: 'unknown_country' };
  for (const techId of def.requiresTechs) {
    if (!country.techs.includes(techId)) return { ok: false, reason: `requires ${techId}` };
  }
  if (def.placement === 'coast' && !city.coastal) return { ok: false, reason: 'not_coastal' };
  const existing = state.buildings.filter((b) => b.cityId === cityId && b.defId === defId && b.ownerId === ownerId);
  if (existing.length >= 3) return { ok: false, reason: 'limit_reached' };
  return { ok: true };
}

/** Units owned by a country, optionally filtered by domain. */
export function unitsOf(ctx: GameContext, countryId: string, domain?: 'land' | 'air' | 'sea'): UnitState[] {
  const out: UnitState[] = [];
  for (const u of ctx.state.units) {
    if (u.ownerId !== countryId || u.status === 'destroyed') continue;
    if (domain && ctx.db.units.get(u.defId).domain !== domain) continue;
    out.push(u);
  }
  return out;
}

export function regionOfUnit(unit: UnitState): string | null {
  return unit.regionId;
}
