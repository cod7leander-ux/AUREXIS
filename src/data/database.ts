import { Registry, type Identified } from '../core/registry';
import { cellCenterWorld, gridIndex, latLonToWorld, makeGridGeometry, worldToGrid } from '../geo/coords';
import { WorldMap } from '../world/worldMap';
import { createLogger } from '../core/log';
import { rawContent, type RawContent, type RoadLink } from './content';
import type {
  AssetDef,
  AudioDef,
  BuildingDef,
  CityDef,
  CountryDef,
  EventDef,
  RegionDef,
  ResourceDef,
  SensorDef,
  TechDef,
  TerrainDef,
  UnitDef,
  VfxDef,
  WeaponDef,
  WorldConfig,
} from './schema';

const log = createLogger('db');

export interface GameDatabase {
  version: string;
  config: WorldConfig;
  resources: Registry<ResourceDef>;
  weapons: Registry<WeaponDef>;
  sensors: Registry<SensorDef>;
  units: Registry<UnitDef>;
  buildings: Registry<BuildingDef>;
  techs: Registry<TechDef>;
  countries: Registry<CountryDef>;
  regions: Registry<RegionDef>;
  cities: Registry<CityDef>;
  events: Registry<EventDef>;
  assets: Registry<AssetDef>;
  terrain: Registry<TerrainDef>;
  vfx: Registry<VfxDef>;
  audio: Registry<AudioDef>;

  map: WorldMap;
  roads: RoadLink[];

  countryOrder: string[];
  countryIndex: Map<string, number>;
  regionOrder: string[];
  regionIndex: Map<string, number>;
  regionCountryIndex: number[];
  regionCells: number[][];
  regionNeighbors: number[][];
  regionCities: string[][];
  regionIsCoastal: boolean[];
  cityCell: Map<string, number>;
  cityRegionIndex: Map<string, number>;
  countryRegions: string[][];

  /** Warnings produced while building the database (non-fatal). */
  warnings: string[];
}

export interface DatabaseResult {
  db: GameDatabase;
  errors: string[];
  warnings: string[];
}

function buildRegistry<T extends Identified>(kind: string, items: T[], errors: string[]): Registry<T> {
  const reg = new Registry<T>(kind);
  for (const item of items) {
    try {
      reg.add(item);
    } catch (err) {
      errors.push((err as Error).message);
    }
  }
  return reg;
}

function pointInPolygon(lon: number, lat: number, poly: Array<[number, number]>): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i]!;
    const [xj, yj] = poly[j]!;
    if (yi > lat !== yj > lat && lon < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

function polygonArea(poly: Array<[number, number]>): number {
  let s = 0;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i]!;
    const [xj, yj] = poly[j]!;
    s += (xj - xi) * (yi + yj);
  }
  return Math.abs(s) / 2;
}

function countryClaimIndex(countries: CountryDef[], lon: number, lat: number): number {
  let best = -1;
  let bestArea = Infinity;
  for (let i = 0; i < countries.length; i++) {
    for (const poly of countries[i]!.territory) {
      if (pointInPolygon(lon, lat, poly)) {
        const a = polygonArea(poly);
        if (a < bestArea) { bestArea = a; best = i; }
        break;
      }
    }
  }
  return best;
}

function nearestRegionOfCountry(
  regions: RegionDef[],
  regionCountryIndex: number[],
  countryIdx: number,
  lon: number,
  lat: number,
): number {
  let best = -1;
  let bestD = Infinity;
  const cosLat = Math.cos((lat * Math.PI) / 180);
  for (let i = 0; i < regions.length; i++) {
    if (regionCountryIndex[i] !== countryIdx) continue;
    const a = regions[i]!.anchor;
    const dx = (a.lon - lon) * cosLat;
    const dy = a.lat - lat;
    const d = dx * dx + dy * dy;
    if (d < bestD) {
      bestD = d;
      best = i;
    }
  }
  return best;
}

/** Build every registry plus derived geospatial indices. Pure and deterministic. */
export function buildDatabase(raw: RawContent = rawContent()): DatabaseResult {
  const errors: string[] = [];
  const warnings: string[] = [];

  const resources = buildRegistry('resource', raw.resources, errors);
  const weapons = buildRegistry('weapon', raw.weapons, errors);
  const sensors = buildRegistry('sensor', raw.sensors, errors);
  const units = buildRegistry('unit', raw.units, errors);
  const buildings = buildRegistry('building', raw.buildings, errors);
  const techs = buildRegistry('tech', raw.techs, errors);
  const countries = buildRegistry('country', raw.countries, errors);
  const regions = buildRegistry('region', raw.regions, errors);
  const cities = buildRegistry('city', raw.cities, errors);
  const events = buildRegistry('event', raw.events, errors);
  const assets = buildRegistry('asset', raw.assets, errors);
  const terrain = buildRegistry('terrain', raw.terrain, errors);
  const vfx = buildRegistry('vfx', raw.vfx, errors);
  const audio = buildRegistry('audio', raw.audio, errors);

  const terrainByCode = new Map<string, number>();
  terrain.all().forEach((t, i) => terrainByCode.set(t.code, i));
  const symbols: Record<string, string> = {};
  for (const t of terrain.all()) symbols[t.code] = t.symbol;

  const countryOrder = countries.ids();
  const countryIndex = new Map(countryOrder.map((id, i) => [id, i]));
  const regionOrder = regions.ids();
  const regionIndex = new Map(regionOrder.map((id, i) => [id, i]));
  const regionList = regions.all();

  const regionCountryIndex: number[] = regionList.map((r) => {
    const idx = countryIndex.get(r.countryId);
    if (idx === undefined) {
      errors.push(`region.${r.id}: unknown countryId "${r.countryId}"`);
      return -1;
    }
    return idx;
  });

  const countryRegions: string[][] = countryOrder.map(() => []);
  for (const r of regionList) {
    const ci = countryIndex.get(r.countryId);
    if (ci !== undefined) countryRegions[ci]!.push(r.id);
  }

  const { cols, rows, terrain: terrainRows } = raw.map;
  if (!Number.isInteger(cols) || !Number.isInteger(rows) || cols <= 0 || rows <= 0) {
    errors.push(`map: invalid grid size ${cols}x${rows}`);
  }
  if (terrainRows.length !== rows) {
    errors.push(`map: terrain has ${terrainRows.length} rows, expected ${rows}`);
  }
  const grid = makeGridGeometry(cols, rows);
  const cellCount = cols * rows;
  const regionIndexGrid = new Int16Array(cellCount).fill(-1);
  const countryGrid = new Int8Array(cellCount).fill(-1);
  const roadFactor = new Float32Array(cellCount).fill(1);

  // Terrain symbol validity + cell ownership/region derivation.
  const countryDefs = countries.all();
  for (let row = 0; row < rows; row++) {
    const line = terrainRows[row] ?? '';
    if (line.length !== cols) warnings.push(`map: row ${row} has ${line.length} chars, expected ${cols}`);
    for (let col = 0; col < cols; col++) {
      const symbol = line[col] ?? '~';
      const code = Object.keys(symbols).find((c) => symbols[c] === symbol);
      if (!code) {
        errors.push(`map: unknown terrain symbol "${symbol}" at ${col},${row}`);
        continue;
      }
      const t = terrain.get(code as TerrainDef['code']);
      if (!t.passableLand) continue;
      const lon = -180 + ((col + 0.5) * 360) / cols;
      const lat = 90 - ((row + 0.5) * 180) / rows;
      const ci = countryClaimIndex(countryDefs, lon, lat);
      if (ci < 0) continue;
      const ri = nearestRegionOfCountry(regionList, regionCountryIndex, ci, lon, lat);
      const idx = row * cols + col;
      countryGrid[idx] = ci;
      regionIndexGrid[idx] = ri;
    }
  }

  // Region cell lists, neighbourhood and coastal flag.
  const regionCells: number[][] = regionOrder.map(() => []);
  for (let cell = 0; cell < cellCount; cell++) {
    const ri = regionIndexGrid[cell]!;
    if (ri >= 0) regionCells[ri]!.push(cell);
  }
  // Ensure every region (and thus every country) owns at least one map cell,
  // even for tiny states whose territory contains no 1-degree grid centre.
  // Reassign the nearest passable-land cell to the region's country.
  for (let ri = 0; ri < regionOrder.length; ri++) {
    if (regionCells[ri]!.length > 0) continue;
    const ci = regionCountryIndex[ri];
    if (ci === undefined || ci < 0) continue;
    const anchor = regionList[ri]!.anchor;
    const cosLat = Math.cos((anchor.lat * Math.PI) / 180);
    let bestCell = -1;
    let bestD = Infinity;
    for (let cell = 0; cell < cellCount; cell++) {
      const row = Math.floor(cell / cols);
      const col = cell % cols;
      const line = terrainRows[row] ?? '';
      const symbol = line[col] ?? '~';
      const code = Object.keys(symbols).find((c) => symbols[c] === symbol);
      if (!code) continue;
      const t = terrain.get(code as TerrainDef['code']);
      if (!t.passableLand) continue;
      const lon = -180 + ((col + 0.5) * 360) / cols;
      const lat = 90 - ((row + 0.5) * 180) / rows;
      const dx = (anchor.lon - lon) * cosLat;
      const dy = anchor.lat - lat;
      const d = dx * dx + dy * dy;
      if (d < bestD) { bestD = d; bestCell = cell; }
    }
    if (bestCell >= 0) {
      const oldRi = regionIndexGrid[bestCell]!;
      if (oldRi >= 0 && oldRi !== ri && (regionCells[oldRi]?.length ?? 0) > 1) {
        regionCells[oldRi] = regionCells[oldRi]!.filter((x) => x !== bestCell);
        regionIndexGrid[bestCell] = ri;
        countryGrid[bestCell] = ci;
        regionCells[ri]!.push(bestCell);
      } else {
        // Donor would be emptied: keep grid as-is, record virtual ownership.
        regionCells[ri]!.push(bestCell);
      }
    }
  }
  const regionNeighborSets: Set<number>[] = regionOrder.map(() => new Set<number>());
  const regionIsCoastal: boolean[] = regionOrder.map(() => false);
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      const cell = row * cols + col;
      const ri = regionIndexGrid[cell]!;
      const here = terrainGridCode(terrainRows[row]!, col, symbols);
      const isWater = here ? terrain.get(here as TerrainDef['code']).passableSea : false;
      if (ri >= 0) {
        if (!isWater) {
          for (const [dx, dy] of [
            [1, 0],
            [-1, 0],
            [0, 1],
            [0, -1],
          ] as const) {
            const nc = col + dx;
            const nr = row + dy;
            if (nc < 0 || nr < 0 || nc >= cols || nr >= rows) continue;
            const other = regionIndexGrid[nr * cols + nc]!;
            if (other >= 0 && other !== ri) regionNeighborSets[ri]!.add(other);
            if (other < 0) {
              const sym = terrainGridCode(terrainRows[nr]!, nc, symbols);
              if (sym && terrain.get(sym as TerrainDef['code']).passableSea) regionIsCoastal[ri] = true;
            }
          }
        } else {
          regionIsCoastal[ri] = true;
        }
      }
    }
  }
  const regionNeighbors = regionNeighborSets.map((s) => [...s].sort((a, b) => a - b));
  for (let i = 0; i < regionOrder.length; i++) {
    if (regionCells[i]!.length === 0) {
      warnings.push(`region.${regionOrder[i]}: has no map cells (anchor outside claimed land?)`);
    }
  }
  for (const c of countryOrder) {
    const ci = countryIndex.get(c)!;
    if (countryRegions[ci]!.every((rid) => regionCells[regionIndex.get(rid)!]!.length === 0)) {
      warnings.push(`country.${c}: has no map cells`);
    }
  }

  // City -> cell / region.
  const cityCell = new Map<string, number>();
  const cityRegionIndex = new Map<string, number>();
  const regionCities: string[][] = regionOrder.map(() => []);
  for (const city of cities.all()) {
    const p = latLonToWorld({ lat: city.lat, lon: city.lon });
    const gp = worldToGrid(p, grid);
    let cell = gridIndex(gp.col, gp.row, grid);
    let ri = cell >= 0 ? regionIndexGrid[cell]! : -1;
    if (ri < 0) {
      const ci = countryIndex.get(city.countryId);
      if (ci === undefined) {
        errors.push(`city.${city.id}: unknown countryId "${city.countryId}"`);
        continue;
      }
      ri = nearestRegionOfCountry(regionList, regionCountryIndex, ci, city.lon, city.lat);
      if (ri >= 0) {
        // Snap to the closest cell of the resolved region (coastal cities often
        // fall just outside the coarse land mask).
        let best = regionCells[ri]![0] ?? cell;
        let bestDistance = Infinity;
        for (const candidate of regionCells[ri]!) {
          const center = cellCenterWorld(candidate, grid);
          const dx = center.x - p.x;
          const dy = center.y - p.y;
          const d = dx * dx + dy * dy;
          if (d < bestDistance) {
            bestDistance = d;
            best = candidate;
          }
        }
        cell = best;
        if (Math.sqrt(bestDistance) > 250) {
          warnings.push(`city.${city.id}: coordinates outside claimed land; snapped ${Math.round(Math.sqrt(bestDistance))} km to ${regionOrder[ri]}`);
        }
      }
    }
    cityCell.set(city.id, cell);
    if (ri >= 0) {
      cityRegionIndex.set(city.id, ri);
      regionCities[ri]!.push(city.id);
    } else {
      errors.push(`city.${city.id}: cannot resolve a region`);
    }
  }

  // Roads: rasterise links onto the grid for movement/supply bonuses.
  for (const link of raw.roads) {
    const a = cities.tryGet(link.a);
    const b = cities.tryGet(link.b);
    if (!a || !b) {
      warnings.push(`road ${link.a}->${link.b}: unknown city`);
      continue;
    }
    const pa = latLonToWorld({ lat: a.lat, lon: a.lon });
    const pb = latLonToWorld({ lat: b.lat, lon: b.lon });
    const ga = worldToGrid(pa, grid);
    const gb = worldToGrid(pb, grid);
    const strength = link.type === 'rail' ? 1.55 : 1.75;
    const steps = Math.max(Math.abs(gb.col - ga.col), Math.abs(gb.row - ga.row));
    for (let s = 0; s <= steps; s++) {
      const t = steps === 0 ? 0 : s / steps;
      const col = Math.round(ga.col + (gb.col - ga.col) * t);
      const row = Math.round(ga.row + (gb.row - ga.row) * t);
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const c = col + dx;
          const r = row + dy;
          if (c < 0 || r < 0 || c >= cols || r >= rows) continue;
          const idx = r * cols + c;
          const dist2 = dx * dx + dy * dy;
          const value = dist2 === 0 ? strength : dist2 === 1 ? 1.25 : 1.08;
          if (roadFactor[idx]! < value) roadFactor[idx] = value;
        }
      }
    }
  }

  const map = new WorldMap(
    cols,
    rows,
    terrainByCode,
    symbols,
    terrainRows,
    regionOrder,
    regionIndexGrid,
    roadFactor,
    terrain,
  );

  const db: GameDatabase = {
    version: `content-${raw.config.version}`,
    config: raw.config,
    resources,
    weapons,
    sensors,
    units,
    buildings,
    techs,
    countries,
    regions,
    cities,
    events,
    assets,
    terrain,
    vfx,
    audio,
    map,
    roads: raw.roads,
    countryOrder,
    countryIndex,
    regionOrder,
    regionIndex,
    regionCountryIndex,
    regionCells,
    regionNeighbors,
    regionCities,
    regionIsCoastal,
    cityCell,
    cityRegionIndex,
    countryRegions,
    warnings,
  };

  if (errors.length) log.error(`database build produced ${errors.length} error(s)`);
  if (warnings.length) log.warn(`database build produced ${warnings.length} warning(s)`);
  return { db, errors, warnings };
}

function terrainGridCode(line: string, col: number, symbols: Record<string, string>): string | null {
  const symbol = line[col];
  if (!symbol) return null;
  for (const [code, sym] of Object.entries(symbols)) {
    if (sym === symbol) return code;
  }
  return null;
}

let cached: GameDatabase | null = null;

/** Load (once) and return the database. Throws a readable error on mandatory data problems. */
export function loadDatabase(): GameDatabase {
  if (cached) return cached;
  const result = buildDatabase();
  if (result.errors.length) {
    throw new Error(
      `AUREXIS content failed validation:\n - ${result.errors.slice(0, 25).join('\n - ')}` +
        (result.errors.length > 25 ? `\n ... ${result.errors.length - 25} more` : ''),
    );
  }
  cached = result.db;
  return cached;
}

/** Test helper: discard the cached database. */
export function resetDatabaseCache(): void {
  cached = null;
}
