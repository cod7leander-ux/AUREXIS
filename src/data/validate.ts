import { buildDatabase } from './database';
import type { GameDatabase } from './database';

export interface ValidationReport {
  errors: string[];
  warnings: string[];
  stats: Record<string, number>;
}

/**
 * Deep content validation. Registry construction catches duplicate IDs; this
 * pass verifies every cross-reference and reports actionable paths.
 */
export function validateContent(db: GameDatabase): ValidationReport {
  const errors: string[] = [];
  const warnings: string[] = [];

  const check = (ok: boolean, message: string): void => {
    if (!ok) errors.push(message);
  };
  const warn = (ok: boolean, message: string): void => {
    if (!ok) warnings.push(message);
  };

  // ---- Weapons / sensors ----
  for (const w of db.weapons.all()) {
    check(db.vfx.has(w.vfxId), `weapon.${w.id}.vfxId: unknown vfx "${w.vfxId}"`);
    check(db.assets.has(`asset.${w.vfxId}`) || db.vfx.has(w.vfxId), `weapon.${w.id}: vfx "${w.vfxId}" not registered`);
    check(db.audio.has(w.audioEventId), `weapon.${w.id}.audioEventId: unknown audio "${w.audioEventId}"`);
    check(db.resources.has(w.ammoResource), `weapon.${w.id}.ammoResource: unknown resource "${w.ammoResource}"`);
    check(w.rangeKm > 0 && w.damage >= 0 && w.accuracy >= 0 && w.accuracy <= 1, `weapon.${w.id}: invalid range/damage/accuracy`);
    check(w.targets.length > 0, `weapon.${w.id}: no target domains`);
  }
  for (const s of db.sensors.all()) {
    check(s.rangeKm > 0, `sensor.${s.id}: range must be > 0`);
  }

  // ---- Units ----
  for (const u of db.units.all()) {
    for (const wid of u.weaponIds) check(db.weapons.has(wid), `unit.${u.id}.weaponIds: unknown weapon "${wid}"`);
    for (const sid of u.sensorIds) check(db.sensors.has(sid), `unit.${u.id}.sensorIds: unknown sensor "${sid}"`);
    for (const tid of u.requiresTechs) check(db.techs.has(tid), `unit.${u.id}.requiresTechs: unknown tech "${tid}"`);
    for (const bid of u.producedBy) {
      check(db.buildings.has(bid), `unit.${u.id}.producedBy: unknown building "${bid}"`);
      const b = db.buildings.tryGet(bid);
      if (b && b.producesUnits.length > 0) {
        warn(b.producesUnits.includes(u.id), `unit.${u.id}: "${bid}" does not list this unit in producesUnits`);
      }
    }
    check(db.assets.has(u.visualAssetId), `unit.${u.id}.visualAssetId: unknown asset "${u.visualAssetId}"`);
    check(u.hp > 0 && u.speedKmh > 0 && u.buildTimeHours > 0, `unit.${u.id}: invalid hp/speed/build time`);
    check(u.category !== 'air' || u.domain === 'air', `unit.${u.id}: air category must use air domain`);
    check(u.category !== 'naval' || u.domain === 'sea', `unit.${u.id}: naval category must use sea domain`);
    for (const [rid, amount] of Object.entries(u.cost)) {
      check(db.resources.has(rid), `unit.${u.id}.cost: unknown resource "${rid}"`);
      check(amount >= 0, `unit.${u.id}.cost.${rid}: negative cost`);
    }
    warn(u.producedBy.length > 0, `unit.${u.id}: no production building`);
  }

  // ---- Buildings ----
  for (const b of db.buildings.all()) {
    for (const uid of b.producesUnits) {
      check(db.units.has(uid), `building.${b.id}.producesUnits: unknown unit "${uid}"`);
      const u = db.units.tryGet(uid);
      if (u) warn(u.producedBy.includes(b.id), `building.${b.id}: lists "${uid}" but the unit does not list this building`);
    }
    for (const tid of b.requiresTechs) check(db.techs.has(tid), `building.${b.id}.requiresTechs: unknown tech "${tid}"`);
    for (const wid of b.weaponIds ?? []) check(db.weapons.has(wid), `building.${b.id}.weaponIds: unknown weapon "${wid}"`);
    for (const sid of b.sensorIds ?? []) check(db.sensors.has(sid), `building.${b.id}.sensorIds: unknown sensor "${sid}"`);
    check(db.assets.has(b.visualAssetId), `building.${b.id}.visualAssetId: unknown asset "${b.visualAssetId}"`);
    for (const rid of Object.keys({ ...b.cost, ...b.production, ...b.storage })) {
      check(db.resources.has(rid), `building.${b.id}: unknown resource "${rid}"`);
    }
  }

  // ---- Technologies ----
  for (const t of db.techs.all()) {
    for (const pid of t.prerequisites) {
      check(db.techs.has(pid), `tech.${t.id}.prerequisites: unknown tech "${pid}"`);
      warn(pid !== t.id, `tech.${t.id}: depends on itself`);
    }
    for (const uid of t.unlocksUnits) check(db.units.has(uid), `tech.${t.id}.unlocksUnits: unknown unit "${uid}"`);
    for (const bid of t.unlocksBuildings) check(db.buildings.has(bid), `tech.${t.id}.unlocksBuildings: unknown building "${bid}"`);
    for (const rid of Object.keys(t.cost)) check(db.resources.has(rid), `tech.${t.id}.cost: unknown resource "${rid}"`);
  }
  // Cycle detection over prerequisites.
  const state = new Map<string, number>();
  const visit = (id: string, stack: string[]): void => {
    const s = state.get(id) ?? 0;
    if (s === 2) return;
    if (s === 1) {
      errors.push(`tech cycle: ${[...stack, id].join(' -> ')}`);
      return;
    }
    state.set(id, 1);
    const t = db.techs.tryGet(id);
    for (const p of t?.prerequisites ?? []) if (db.techs.has(p)) visit(p, [...stack, id]);
    state.set(id, 2);
  };
  for (const t of db.techs.all()) visit(t.id, []);

  // ---- Countries ----
  for (const c of db.countries.all()) {
    const capital = db.cities.tryGet(c.capitalCityId);
    check(!!capital, `country.${c.id}.capitalCityId: unknown city "${c.capitalCityId}"`);
    if (capital) check(capital.countryId === c.id, `country.${c.id}: capital "${capital.id}" belongs to ${capital.countryId}`);
    check(db.assets.has(c.flagAssetId), `country.${c.id}.flagAssetId: unknown asset "${c.flagAssetId}"`);
    for (const tid of c.startingTechs) check(db.techs.has(tid), `country.${c.id}.startingTechs: unknown tech "${tid}"`);
    for (const [rid, amount] of Object.entries(c.startingResources)) {
      check(db.resources.has(rid), `country.${c.id}.startingResources: unknown resource "${rid}"`);
      check(amount >= 0, `country.${c.id}.startingResources.${rid}: negative`);
    }
    for (const force of c.startingForces) {
      check(db.units.has(force.defId), `country.${c.id}.startingForces: unknown unit "${force.defId}"`);
      if (force.at !== 'capital') {
        const ok = db.cities.has(force.at) || db.regions.has(force.at);
        check(ok, `country.${c.id}.startingForces: unknown deployment target "${force.at}"`);
      }
      check(force.count > 0, `country.${c.id}.startingForces: non-positive count for "${force.defId}"`);
    }
    check(c.territory.length > 0, `country.${c.id}: no territory polygon`);
    check(c.population > 0 && c.gdp > 0, `country.${c.id}: population/gdp must be positive`);
    const regionCount = db.countryRegions[db.countryIndex.get(c.id) ?? -1]?.length ?? 0;
    check(regionCount > 0, `country.${c.id}: no regions`);
  }

  // ---- Regions / cities ----
  for (const r of db.regions.all()) {
    check(db.countries.has(r.countryId), `region.${r.id}: unknown country "${r.countryId}"`);
    for (const rid of Object.keys(r.resources)) check(db.resources.has(rid), `region.${r.id}.resources: unknown resource "${rid}"`);
    const idx = db.regionIndex.get(r.id);
    check(idx !== undefined && (db.regionCells[idx]?.length ?? 0) > 0, `region.${r.id}: no owned map cells`);
  }
  for (const c of db.cities.all()) {
    check(db.countries.has(c.countryId), `city.${c.id}: unknown country "${c.countryId}"`);
    for (const bid of c.buildings) check(db.buildings.has(bid), `city.${c.id}.buildings: unknown building "${bid}"`);
    check(c.population > 0, `city.${c.id}: population must be positive`);
    check(c.lat >= -90 && c.lat <= 90 && c.lon >= -180 && c.lon <= 180, `city.${c.id}: invalid coordinates`);
  }

  // ---- Events ----
  for (const e of db.events.all()) {
    check(e.weight >= 0, `event.${e.id}: negative weight`);
    for (const eff of e.effects) {
      if (eff.type === 'resource') {
        check(!!eff.resource && db.resources.has(eff.resource), `event.${e.id}: unknown resource "${eff.resource}"`);
      }
      if (eff.type === 'spawn') {
        check(!!eff.unitDefId && db.units.has(eff.unitDefId), `event.${e.id}: unknown spawn unit "${eff.unitDefId}"`);
      }
      if (eff.target && !['*', 'player', 'randomPair', 'atWar'].includes(eff.target)) {
        check(db.countries.has(eff.target), `event.${e.id}: unknown effect target "${eff.target}"`);
      }
    }
  }

  // ---- Assets ----
  const assetIds = new Set(db.assets.ids());
  for (const a of db.assets.all()) {
    const visual = db.vfx.tryGet(a.id.replace(/^asset\./, ''));
    if (a.type === 'vfx' && !visual) warnings.push(`asset.${a.id}: vfx definition missing`);
    if (a.path !== null) {
      warnings.push(`asset.${a.id}: path "${a.path}" must be verified by the asset loader`);
    }
  }
  for (const v of db.vfx.all()) check(assetIds.has(`asset.${v.id}`), `vfx.${v.id}: no asset definition`);
  for (const a of db.audio.all()) check(assetIds.has(`asset.${a.id}`), `audio.${a.id}: no asset definition`);

  // ---- Terrain ----
  const symbols = new Set<string>();
  for (const t of db.terrain.all()) {
    check(t.symbol.length === 1, `terrain.${t.code}: symbol must be exactly one character`);
    check(!symbols.has(t.symbol), `terrain.${t.code}: duplicate symbol "${t.symbol}"`);
    symbols.add(t.symbol);
    check(t.moveCost > 0, `terrain.${t.code}: moveCost must be > 0`);
  }

  // ---- Country / region population sanity ----
  for (const c of db.countries.all()) {
    const share = db.regions.all().filter((r) => r.countryId === c.id).reduce((a, r) => a + r.populationShare, 0);
    warn(Math.abs(share - 1) < 0.05, `country.${c.id}: region populationShare sums to ${share.toFixed(2)}, expected ~1.0`);
  }

  const stats: Record<string, number> = {
    resources: db.resources.size,
    weapons: db.weapons.size,
    sensors: db.sensors.size,
    units: db.units.size,
    buildings: db.buildings.size,
    technologies: db.techs.size,
    countries: db.countries.size,
    regions: db.regions.size,
    cities: db.cities.size,
    events: db.events.size,
    assets: db.assets.size,
    mapCells: db.map.cellCount,
    claimedCells: db.regionCells.reduce((a, cells) => a + cells.length, 0),
    roadLinks: db.roads.length,
  };

  return { errors, warnings, stats };
}

/** Convenience for tools/tests: build + validate. */
export function loadAndValidate(): ValidationReport & { db: GameDatabase; buildErrors: string[] } {
  const result = buildDatabase();
  const report = validateContent(result.db);
  return { ...report, errors: [...result.errors, ...report.errors], db: result.db, buildErrors: result.errors };
}
