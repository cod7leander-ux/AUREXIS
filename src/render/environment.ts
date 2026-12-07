/**
 * Environment layer.
 *
 * The simulation only knows nine coarse terrain codes on a 240x120 grid. That
 * is far too little to read as a modern strategy map, so this module derives a
 * richer, fully data-driven environment vocabulary from what the game already
 * has: the terrain grid, the region biome hints, city population/tier/coast
 * flags, latitude and deterministic noise. Nothing here is authored per pixel
 * and nothing is fetched: one compact field is built per map and then shared by
 * the terrain baker, the road/city layers and the country-selection map.
 *
 * Everything is presentation-only. Gameplay, movement costs, ownership, saves
 * and the simulation are untouched.
 */
import type { GameDatabase } from '../data/database';
import { latLonToWorld, WORLD_HEIGHT_KM, WORLD_WIDTH_KM } from '../geo/coords';
import { hash2 } from './worldPainter';

export const ENV = {
  ocean: 0,
  shallow: 1,
  iceWater: 2,
  lake: 3,
  grassland: 4,
  farmland: 5,
  forest: 6,
  boreal: 7,
  wetland: 8,
  dunes: 9,
  rocky: 10,
  mountain: 11,
  volcanic: 12,
  snow: 13,
  iceLand: 14,
  urban: 15,
  industrial: 16,
  coastalCity: 17,
  military: 18,
} as const;

export type EnvId = (typeof ENV)[keyof typeof ENV];

type Rgb = [number, number, number];

export interface EnvStyle {
  base: Rgb;
  light: Rgb;
  dark: Rgb;
  accent: Rgb;
}

/** Palettes follow the reference sheets: real terrain, navy-leaning shadows. */
export const ENV_STYLES: EnvStyle[] = [
  { base: [18, 72, 104], light: [28, 96, 133], dark: [8, 38, 60], accent: [58, 140, 184] }, // ocean
  { base: [62, 156, 178], light: [96, 194, 210], dark: [38, 116, 144], accent: [158, 221, 231] }, // shallow
  { base: [138, 181, 196], light: [184, 215, 224], dark: [98, 140, 158], accent: [224, 242, 248] }, // ice water
  { base: [31, 108, 140], light: [47, 143, 174], dark: [20, 80, 106], accent: [122, 196, 216] }, // lake
  { base: [111, 127, 74], light: [139, 154, 94], dark: [84, 99, 58], accent: [167, 180, 120] }, // grassland
  { base: [138, 143, 79], light: [176, 167, 101], dark: [107, 112, 64], accent: [199, 189, 124] }, // farmland
  { base: [63, 93, 56], light: [85, 122, 70], dark: [44, 69, 41], accent: [109, 148, 85] }, // forest
  { base: [49, 81, 63], light: [71, 107, 85], dark: [36, 59, 47], accent: [96, 132, 106] }, // boreal
  { base: [74, 91, 69], light: [95, 118, 87], dark: [56, 69, 47], accent: [124, 148, 108] }, // wetland
  { base: [203, 175, 112], light: [230, 205, 147], dark: [163, 138, 85], accent: [244, 227, 182] }, // dunes
  { base: [131, 122, 107], light: [163, 153, 135], dark: [95, 88, 76], accent: [196, 187, 167] }, // rocky
  { base: [122, 114, 102], light: [160, 150, 138], dark: [84, 78, 69], accent: [222, 214, 200] }, // mountain
  { base: [64, 58, 55], light: [90, 81, 75], dark: [38, 34, 32], accent: [206, 94, 42] }, // volcanic
  { base: [195, 208, 212], light: [226, 236, 238], dark: [156, 171, 177], accent: [246, 251, 252] }, // snow
  { base: [168, 188, 196], light: [203, 220, 221], dark: [135, 152, 160], accent: [232, 242, 244] }, // ice land
  { base: [138, 138, 128], light: [171, 170, 158], dark: [99, 100, 92], accent: [198, 196, 182] }, // urban
  { base: [130, 125, 115], light: [160, 154, 141], dark: [91, 86, 78], accent: [184, 163, 126] }, // industrial
  { base: [136, 136, 122], light: [169, 167, 152], dark: [98, 99, 90], accent: [127, 195, 192] }, // coastal city
  { base: [116, 118, 95], light: [147, 149, 122], dark: [84, 86, 67], accent: [183, 180, 140] }, // military
];

const N = 256;
const NOISE = new Float32Array(N * N);
for (let y = 0; y < N; y++) {
  for (let x = 0; x < N; x++) NOISE[y * N + x] = hash2(x, y, 1201);
}

/** Smooth, wrapping value noise (0..1). Cheap enough for per-pixel use. */
export function fieldNoise(x: number, y: number): number {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const xf = x - xi;
  const yf = y - yi;
  const u = xf * xf * (3 - 2 * xf);
  const v = yf * yf * (3 - 2 * yf);
  const x0 = xi & 255;
  const y0 = yi & 255;
  const x1 = (x0 + 1) & 255;
  const y1 = (y0 + 1) & 255;
  const a = NOISE[y0 * N + x0]!;
  const b = NOISE[y0 * N + x1]!;
  const c = NOISE[y1 * N + x0]!;
  const d = NOISE[y1 * N + x1]!;
  return (a * (1 - u) + b * u) * (1 - v) + (c * (1 - u) + d * u) * v;
}

export type RoadClass = 'highway' | 'road' | 'rail';

export interface VisualRoad {
  ax: number;
  ay: number;
  cx: number;
  cy: number;
  bx: number;
  by: number;
  kind: RoadClass;
  /** Quadratic curve parameters (0..1) where the road crosses water. */
  crossings: number[];
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export interface RiverPath {
  /** Cell-space coordinates (col,row), already smoothed. */
  xs: Float32Array;
  ys: Float32Array;
  /** Half-width in cells. */
  width: number;
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export interface EnvironmentField {
  cols: number;
  rows: number;
  /** Env id per cell. */
  env: Uint8Array;
  /** Normalised pseudo-elevation, 0..1. */
  elev: Float32Array;
  /** Precomputed hill-shade multiplier, ~0.86..1.14. */
  shade: Float32Array;
  /** Pixels/cell helper value: cells to nearest water (capped at 15). */
  waterDist: Uint8Array;
  /** Cells to the nearest land (capped at 15). 0 on land. */
  landDist: Uint8Array;
  /** 1 when the cell is water and part of an enclosed lake. */
  lake: Uint8Array;
  /** 1 when the cell is water (ocean, coast or lake). */
  water: Uint8Array;
  /** City influence 0..255, used for farmland/suburb classification. */
  cityHeat: Uint8Array;
  rivers: RiverPath[];
  roads: VisualRoad[];
  envAt(cell: number): number;
  /** Env at a world position, for the city layer. */
  envAtWorld(x: number, y: number): number;
}

const cache = new WeakMap<object, EnvironmentField>();

export function getEnvironment(db: GameDatabase): EnvironmentField {
  const hit = cache.get(db.map);
  if (hit) return hit;
  const field = buildEnvironment(db);
  cache.set(db.map, field);
  return field;
}

function buildEnvironment(db: GameDatabase): EnvironmentField {
  const map = db.map;
  const cols = map.grid.cols;
  const rows = map.grid.rows;
  const n = cols * rows;
  const env = new Uint8Array(n);
  const elev = new Float32Array(n);
  const shade = new Float32Array(n).fill(1);
  const waterDist = new Uint8Array(n);
  const landDist = new Uint8Array(n);
  const lake = new Uint8Array(n);
  const water = new Uint8Array(n);
  const cityHeat = new Uint8Array(n);

  for (let cell = 0; cell < n; cell++) water[cell] = map.isWaterCell(cell) ? 1 : 0;

  // ---- Distance fields (multi-source BFS in cell space) ----
  const landQueue: number[] = [];
  const waterQueue: number[] = [];
  for (let cell = 0; cell < n; cell++) {
    if (water[cell]) {
      waterDist[cell] = 0;
      waterQueue.push(cell);
    } else {
      waterDist[cell] = 255;
      landQueue.push(cell);
    }
  }
  bfsDistance(waterQueue, waterDist, cols, rows, water, 1);
  landDist.fill(255);
  for (let cell = 0; cell < n; cell++) if (!water[cell]) landDist[cell] = 0;
  bfsDistance(landQueue, landDist, cols, rows, water, 0);

  // ---- Lakes: water cells that cannot reach the map border ----
  const open = floodBorderWater(water, cols, rows);
  for (let cell = 0; cell < n; cell++) if (water[cell] && !open[cell]) lake[cell] = 1;

  // ---- Latitudes and city influence ----
  const latAbs = new Float32Array(rows);
  for (let row = 0; row < rows; row++) latAbs[row] = Math.abs(90 - ((row + 0.5) / rows) * 180);
  for (const city of db.cities.all()) {
    const cell = db.cityCell.get(city.id);
    if (cell === undefined) continue;
    const radius = city.tier === 'capital' ? 4 : city.tier === 'major' ? 3 : city.tier === 'medium' ? 2 : 1;
    const w = city.tier === 'capital' ? 70 : city.tier === 'major' ? 48 : city.tier === 'medium' ? 30 : 16;
    const col = cell % cols;
    const row = Math.floor(cell / cols);
    for (let dy = -radius; dy <= radius; dy++) {
      const r = row + dy;
      if (r < 0 || r >= rows) continue;
      for (let dx = -radius; dx <= radius; dx++) {
        const d2 = dx * dx + dy * dy;
        if (d2 > radius * radius) continue;
        const c = (col + dx + cols) % cols;
        const idx = r * cols + c;
        const falloff = 1 - Math.sqrt(d2) / (radius + 0.6);
        const add = w * falloff;
        if (add > 0) cityHeat[idx] = Math.min(255, cityHeat[idx]! + add);
      }
    }
  }

  // ---- Elevation + hill shading ----
  const baseByCode: Record<string, number> = {
    ocean: 0.02,
    coast: 0.04,
    plains: 0.3,
    forest: 0.4,
    desert: 0.42,
    mountain: 0.84,
    tundra: 0.46,
    swamp: 0.2,
    urban: 0.32,
  };
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      const cell = row * cols + col;
      const code = map.terrainAtCell(cell).id;
      let e = baseByCode[code] ?? 0.35;
      e += (fieldNoise(col * 0.17 + 11, row * 0.17 + 7) - 0.5) * 0.2;
      if (code !== 'mountain') {
        // Raises foothills next to ranges, so ranges do not stop abruptly.
        const near = highestNeighbourElev(map, col, row, cols, rows, baseByCode);
        e = Math.max(e, near - 0.16);
      }
      elev[cell] = Math.min(1, Math.max(0, e));
    }
  }
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      const cell = row * cols + col;
      if (water[cell]) {
        shade[cell] = 1;
        continue;
      }
      const l = elev[row * cols + ((col - 1 + cols) % cols)]!;
      const r = elev[row * cols + ((col + 1) % cols)]!;
      const u = elev[Math.max(0, row - 1) * cols + col]!;
      const d = elev[Math.min(rows - 1, row + 1) * cols + col]!;
      shade[cell] = Math.min(1.16, Math.max(0.84, 1 + (l - r) * 1.6 + (u - d) * 0.9));
    }
  }

  // ---- Classification ----
  const regionTerrainOf = (cell: number): string | null => {
    const idx = map.regionIndexAtCell(cell);
    if (idx < 0) return null;
    const id = map.regionOrder[idx];
    return id ? db.regions.tryGet(id)?.terrain ?? null : null;
  };

  for (let row = 0; row < rows; row++) {
    const lat = latAbs[row]!;
    for (let col = 0; col < cols; col++) {
      const cell = row * cols + col;
      if (water[cell]) {
        if (lake[cell]) {
          env[cell] = ENV.lake;
        } else if (lat > 68) {
          env[cell] = ENV.iceWater;
        } else {
          // Continental shelf. Every environment reference sheet reads the
          // coast through a turquoise shelf band, not through a hard line
          // between land and deep ocean, so the first water cells off the
          // shore are shallow. The band breathes with low-frequency noise and
          // with how far the land behind it reaches, which keeps steep coasts
          // tight and opens the shelf out around island groups and bays.
          const toLand = landDist[cell]!;
          const broadShelf = fieldNoise(col * 0.07 + 23, row * 0.07 + 41);
          const reach = 1 + (broadShelf > 0.58 ? 1 : 0) + (broadShelf > 0.82 ? 1 : 0);
          env[cell] = toLand <= reach ? ENV.shallow : ENV.ocean;
        }
        continue;
      }
      const code = map.terrainAtCell(cell).id;
      const d = waterDist[cell]!;
      const roll = hash2(col, row, 404);
      // Low-frequency fields keep biome patches spatially coherent. Per-cell
      // randomness would checkerboard the map at regional zoom.
      const broad = fieldNoise(col * 0.085 + 3, row * 0.085 + 11);
      const broad2 = fieldNoise(col * 0.12 + 17, row * 0.12 + 5);
      switch (code) {
        case 'urban': {
          if (d <= 1) env[cell] = ENV.coastalCity;
          else if (roll < 0.3) env[cell] = ENV.industrial;
          else if (roll < 0.48) env[cell] = ENV.military;
          else env[cell] = ENV.urban;
          break;
        }
        case 'mountain': {
          // Volcanic belts cluster instead of speckling single cells.
          if (lat > 56) env[cell] = ENV.snow;
          else if (broad2 > 0.74 && elev[cell]! > 0.7 && roll < 0.4) env[cell] = ENV.volcanic;
          else env[cell] = ENV.mountain;
          break;
        }
        case 'tundra': {
          if (lat > 52) env[cell] = ENV.snow;
          else if (lat > 40) env[cell] = ENV.iceLand;
          else env[cell] = ENV.rocky;
          break;
        }
        case 'desert': {
          if (broad > 0.56 || elev[cell]! > 0.6) env[cell] = ENV.rocky;
          else env[cell] = ENV.dunes;
          break;
        }
        case 'forest': {
          if (lat > 54) env[cell] = ENV.boreal;
          else if (broad2 < 0.045) env[cell] = ENV.wetland;
          else env[cell] = ENV.forest;
          break;
        }
        case 'swamp':
          env[cell] = ENV.wetland;
          break;
        default: {
          if (lat > 62) env[cell] = ENV.snow;
          else if (cityHeat[cell]! > 30 || (regionTerrainOf(cell) === 'plains' && broad > 0.42)) env[cell] = ENV.farmland;
          else if (broad2 < 0.06 && d <= 2) env[cell] = ENV.wetland;
          else env[cell] = ENV.grassland;
          break;
        }
      }
    }
  }
  // Coastline beach tint: the first land ring is sandier than inland terrain.
  // Kept in the field so the LUT can blend it without a second pass.

  const rivers = buildRivers(map, elev, water, cols, rows);
  const roads = buildRoads(db, map, cols, rows);

  const field: EnvironmentField = {
    cols,
    rows,
    env,
    elev,
    shade,
    waterDist,
    landDist,
    lake,
    water,
    cityHeat,
    rivers,
    roads,
    envAt(cell: number) {
      return env[cell] ?? ENV.grassland;
    },
    envAtWorld(x: number, y: number) {
      const col = Math.min(cols - 1, Math.max(0, Math.floor((x / WORLD_WIDTH_KM) * cols)));
      const row = Math.min(rows - 1, Math.max(0, Math.floor((y / WORLD_HEIGHT_KM) * rows)));
      return env[row * cols + col] ?? ENV.grassland;
    },
  };
  return field;
}

function highestNeighbourElev(
  map: GameDatabase['map'],
  col: number,
  row: number,
  cols: number,
  rows: number,
  base: Record<string, number>,
): number {
  let best = 0;
  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      if (dx === 0 && dy === 0) continue;
      const r = row + dy;
      if (r < 0 || r >= rows) continue;
      const c = (col + dx + cols) % cols;
      const code = map.terrainAtCell(r * cols + c).id;
      if (code === 'mountain') best = Math.max(best, base.mountain ?? 0.84);
    }
  }
  return best || 0;
}

function bfsDistance(queue: number[], dist: Uint8Array, cols: number, rows: number, water: Uint8Array, mode: 0 | 1): void {
  let head = 0;
  while (head < queue.length) {
    const cell = queue[head++]!;
    const d = dist[cell]!;
    if (d >= 15) continue;
    const col = cell % cols;
    const row = Math.floor(cell / cols);
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
      const r = row + dy;
      if (r < 0 || r >= rows) continue;
      const c = (col + dx + cols) % cols;
      const next = r * cols + c;
      // mode 1: spread out of water into land. mode 0: out of land into water.
      if (mode === 1 && water[next]) continue;
      if (mode === 0 && !water[next]) continue;
      if (dist[next]! <= d + 1) continue;
      dist[next] = d + 1;
      queue.push(next);
    }
  }
}

function floodBorderWater(water: Uint8Array, cols: number, rows: number): Uint8Array {
  const open = new Uint8Array(cols * rows);
  const stack: number[] = [];
  const push = (cell: number): void => {
    if (!water[cell] || open[cell]) return;
    open[cell] = 1;
    stack.push(cell);
  };
  for (let col = 0; col < cols; col++) {
    push(col);
    push((rows - 1) * cols + col);
  }
  for (let row = 0; row < rows; row++) {
    push(row * cols);
    push(row * cols + cols - 1);
  }
  while (stack.length) {
    const cell = stack.pop()!;
    const col = cell % cols;
    const row = Math.floor(cell / cols);
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
      const r = row + dy;
      if (r < 0 || r >= rows) continue;
      const c = (col + dx + cols) % cols;
      push(r * cols + c);
    }
  }
  return open;
}

// ---- Hydrology ----

function buildRivers(
  map: GameDatabase['map'],
  elev: Float32Array,
  water: Uint8Array,
  cols: number,
  rows: number,
): RiverPath[] {
  const n = cols * rows;
  const used = new Uint8Array(n);
  const sources: number[] = [];
  for (let cell = 0; cell < n; cell++) {
    if (water[cell] || elev[cell]! < 0.66) continue;
    // Rivers rise in high ground. Starting them in low desert produced blue
    // lines crossing the Sahara, which no map reads well.
    if (map.terrainAtCell(cell).id !== 'mountain' && elev[cell]! < 0.78) continue;
    if (hash2(cell % cols, Math.floor(cell / cols), 777) > 0.3) continue;
    sources.push(cell);
  }
  sources.sort((a, b) => elev[b]! - elev[a]!);
  const rivers: RiverPath[] = [];
  for (const source of sources) {
    if (rivers.length >= 96) break;
    if (used[source]) continue;
    const path: number[] = [source];
    let cur = source;
    let reachedWater = false;
    for (let step = 0; step < 54; step++) {
      if (water[cur] && step > 0) {
        reachedWater = true;
        break;
      }
      const col = cur % cols;
      const row = Math.floor(cur / cols);
      let best = -1;
      let bestE = elev[cur]! + 0.02;
      for (let dy = -1; dy <= 1; dy++) {
        const r = row + dy;
        if (r < 0 || r >= rows) continue;
        for (let dx = -1; dx <= 1; dx++) {
          if (dx === 0 && dy === 0) continue;
          const c = (col + dx + cols) % cols;
          const next = r * cols + c;
          if (used[next]) continue;
          const e = elev[next]! + (fieldNoise(c * 0.4 + 3, r * 0.4 + 5) - 0.5) * 0.05;
          if (e < bestE) {
            bestE = e;
            best = next;
          }
        }
      }
      if (best < 0) break;
      cur = best;
      path.push(cur);
    }
    if (!reachedWater || path.length < 6) continue;
    // Keep sources apart; tributaries should merge, not run in parallel.
    for (const cell of path) {
      used[cell] = 1;
      const col = cell % cols;
      const row = Math.floor(cell / cols);
      for (let dy = -1; dy <= 1; dy++) {
        const r = row + dy;
        if (r < 0 || r >= rows) continue;
        for (let dx = -1; dx <= 1; dx++) {
          const c = (col + dx + cols) % cols;
          used[r * cols + c] = 1;
        }
      }
    }
    const xs: number[] = [];
    const ys: number[] = [];
    for (const cell of path) {
      xs.push((cell % cols) + 0.5);
      ys.push(Math.floor(cell / cols) + 0.5);
    }
    const smoothX = smoothPath(xs);
    const smoothY = smoothPath(ys);
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (let i = 0; i < smoothX.length; i++) {
      minX = Math.min(minX, smoothX[i]!);
      maxX = Math.max(maxX, smoothX[i]!);
      minY = Math.min(minY, smoothY[i]!);
      maxY = Math.max(maxY, smoothY[i]!);
    }
    rivers.push({
      xs: Float32Array.from(smoothX),
      ys: Float32Array.from(smoothY),
      width: 0.018 + Math.min(0.035, path.length * 0.001),
      minX,
      minY,
      maxX,
      maxY,
    });
  }
  return rivers;
}

/** One Chaikin pass: removes the staircase look of grid-following rivers. */
function smoothPath(values: number[]): number[] {
  if (values.length < 3) return values.slice();
  const out: number[] = [values[0]!];
  for (let i = 0; i < values.length - 1; i++) {
    const a = values[i]!;
    const b = values[i + 1]!;
    out.push(a * 0.75 + b * 0.25, a * 0.25 + b * 0.75);
  }
  out.push(values[values.length - 1]!);
  return out;
}

// ---- Roads ----

function buildRoads(db: GameDatabase, map: GameDatabase['map'], cols: number, rows: number): VisualRoad[] {
  const cities = db.cities.all();
  const positions = new Map<string, { x: number; y: number; tier: string; pop: number }>();
  for (const city of cities) {
    const p = latLonToWorld({ lat: city.lat, lon: city.lon });
    positions.set(city.id, { x: p.x, y: p.y, tier: city.tier, pop: city.population });
  }
  const links: Array<{ a: string; b: string; kind: RoadClass }> = [];
  const seen = new Set<string>();
  const keyOf = (a: string, b: string): string => (a < b ? `${a}|${b}` : `${b}|${a}`);

  const add = (a: string, b: string, kind: RoadClass): void => {
    if (a === b) return;
    const key = keyOf(a, b);
    if (seen.has(key)) return;
    seen.add(key);
    links.push({ a, b, kind });
  };

  for (const link of db.roads) {
    const pa = positions.get(link.a);
    const pb = positions.get(link.b);
    if (!pa || !pb) continue;
    const big = (pa.tier === 'capital' || pa.pop > 6e6) && (pb.tier === 'capital' || pb.pop > 6e6);
    add(link.a, link.b, link.type === 'rail' ? 'rail' : big ? 'highway' : 'road');
  }

  // Fill the network so every city of consequence sits on a road: each city
  // links to its two nearest neighbours. Presentation-only, the simulation
  // road bonus is untouched.
  for (const city of cities) {
    const p = positions.get(city.id);
    if (!p) continue;
    const nearest: Array<{ id: string; d: number }> = [];
    for (const other of cities) {
      if (other.id === city.id) continue;
      const q = positions.get(other.id);
      if (!q) continue;
      const dx = Math.abs(q.x - p.x);
      const dy = q.y - p.y;
      const d = Math.hypot(dx * Math.cos((p.y / WORLD_HEIGHT_KM) * Math.PI), dy);
      nearest.push({ id: other.id, d });
    }
    nearest.sort((a, b) => a.d - b.d);
    const count = city.tier === 'capital' ? 3 : city.tier === 'small' ? 1 : 2;
    for (let i = 0; i < Math.min(count, nearest.length); i++) {
      const other = nearest[i]!;
      if (other.d > 2600) break;
      const q = positions.get(other.id)!;
      const big = (p.tier === 'capital' || p.pop > 6e6) && (q.tier === 'capital' || q.pop > 6e6);
      if (!big && other.d > 650) continue;
      if (big && other.d > 1700) continue;
      add(city.id, other.id, big ? 'highway' : 'road');
    }
  }

  const roads: VisualRoad[] = [];
  for (const link of links) {
    const pa = positions.get(link.a)!;
    const pb = positions.get(link.b)!;
    if (Math.abs(pa.x - pb.x) > 18000) continue; // no wrap-around links
    const dx = pb.x - pa.x;
    const dy = pb.y - pa.y;
    const len = Math.hypot(dx, dy) || 1;
    const bend = (hash2(pa.x * 0.01, pb.y * 0.01, 3) - 0.5) * Math.min(0.4, len / 5200) * len;
    const nx = -dy / len;
    const ny = dx / len;
    const cx = (pa.x + pb.x) / 2 + nx * bend;
    const cy = (pa.y + pb.y) / 2 + ny * bend;
    const crossings = findWaterCrossings(map, cols, rows, pa, cx, cy, pb);
    // Never draw a road that spends most of its length at sea: a highway
    // across an ocean reads as a laser beam, not a transport network.
    if (waterFraction(map, cols, rows, pa, cx, cy, pb) > 0.32) continue;
    roads.push({
      ax: pa.x,
      ay: pa.y,
      cx,
      cy,
      bx: pb.x,
      by: pb.y,
      kind: link.kind,
      crossings,
      minX: Math.min(pa.x, pb.x, cx) - 2,
      minY: Math.min(pa.y, pb.y, cy) - 2,
      maxX: Math.max(pa.x, pb.x, cx) + 2,
      maxY: Math.max(pa.y, pb.y, cy) + 2,
    });
  }
  return roads;
}

function waterFraction(
  map: GameDatabase['map'],
  cols: number,
  rows: number,
  a: { x: number; y: number },
  cx: number,
  cy: number,
  b: { x: number; y: number },
): number {
  let water = 0;
  const steps = 18;
  for (let i = 1; i < steps; i++) {
    const t = i / steps;
    const x = (1 - t) * (1 - t) * a.x + 2 * (1 - t) * t * cx + t * t * b.x;
    const y = (1 - t) * (1 - t) * a.y + 2 * (1 - t) * t * cy + t * t * b.y;
    const col = Math.min(cols - 1, Math.max(0, Math.floor((x / WORLD_WIDTH_KM) * cols)));
    const row = Math.min(rows - 1, Math.max(0, Math.floor((y / WORLD_HEIGHT_KM) * rows)));
    if (map.isWaterCell(row * cols + col)) water++;
  }
  return water / (steps - 1);
}

function findWaterCrossings(
  map: GameDatabase['map'],
  cols: number,
  rows: number,
  a: { x: number; y: number },
  cx: number,
  cy: number,
  b: { x: number; y: number },
): number[] {
  const crossings: number[] = [];
  const steps = 26;
  let wasWater = false;
  for (let i = 1; i < steps; i++) {
    const t = i / steps;
    const x = (1 - t) * (1 - t) * a.x + 2 * (1 - t) * t * cx + t * t * b.x;
    const y = (1 - t) * (1 - t) * a.y + 2 * (1 - t) * t * cy + t * t * b.y;
    const col = Math.min(cols - 1, Math.max(0, Math.floor((x / WORLD_WIDTH_KM) * cols)));
    const row = Math.min(rows - 1, Math.max(0, Math.floor((y / WORLD_HEIGHT_KM) * rows)));
    const isWater = map.isWaterCell(row * cols + col);
    if (isWater && !wasWater) crossings.push(t);
    wasWater = isWater;
  }
  return crossings;
}

// ---- Per-pixel material ----

/**
 * Low-amplitude surface texture per environment. Runs inside the terrain bake
 * (never per frame), so it can afford a couple of noise taps but must stay
 * branch-light: one function, no allocation.
 */
export function envMaterial(env: number, u: number, v: number, ppc: number, detail: number): number {
  const amp = 0.45 + detail * 0.55;
  switch (env) {
    case ENV.ocean:
    case ENV.lake:
      return 0.985 + (fieldNoise(u * 0.55 + 9, v * 0.55 + 4) - 0.5) * 0.06 * amp + (fieldNoise(u * 3.1, v * 3.1) - 0.5) * 0.025 * amp;
    case ENV.shallow:
      return 1 + (fieldNoise(u * 0.9 + 2, v * 0.9) - 0.5) * 0.08 + (fieldNoise(u * 4.5, v * 4.5) - 0.5) * 0.04;
    case ENV.iceWater:
    case ENV.iceLand:
      return 0.99 + (fieldNoise(u * 1.6, v * 1.6) - 0.5) * 0.05 + (fieldNoise(u * 6.2, v * 6.2) - 0.5) * 0.03;
    case ENV.farmland: {
      const warp = fieldNoise(u * 0.42 + 5, v * 0.42 + 13);
      const band = Math.sin((u * 0.8 + v * 0.5 + warp * 1.5) * 11.5);
      return 1 + band * 0.032 * amp + (fieldNoise(u * 3.4, v * 3.4) - 0.5) * 0.07;
    }
    case ENV.forest:
    case ENV.boreal: {
      const canopy = fieldNoise(u * 2.1 + 3, v * 2.1 + 8);
      const crowns = fieldNoise(u * 9.5 + 11, v * 9.5 + 2);
      return 0.88 + canopy * 0.19 * amp + (crowns - 0.5) * 0.075 * amp;
    }
    case ENV.dunes: {
      const warp = fieldNoise(u * 0.5 + 7, v * 0.5 + 2);
      const ripple = Math.sin((u * 1.9 + v * 0.9 + warp * 2.2) * 9.5);
      return 1 + ripple * 0.026 * amp + (fieldNoise(u * 2.6, v * 2.6) - 0.5) * 0.06;
    }
    case ENV.mountain: {
      const ridge = fieldNoise(u * 2.4 + 1, v * 2.4 + 6);
      return 0.9 + ridge * 0.18 * amp + (fieldNoise(u * 8.2, v * 8.2) - 0.5) * 0.05;
    }
    case ENV.rocky:
      return 0.95 + (fieldNoise(u * 3.2, v * 3.2) - 0.5) * 0.11 * amp + (fieldNoise(u * 9.1, v * 9.1) - 0.5) * 0.04;
    case ENV.volcanic:
      return 0.94 + (fieldNoise(u * 2.2 + 4, v * 2.2) - 0.5) * 0.09 + (fieldNoise(u * 7.7, v * 7.7) - 0.5) * 0.05;
    case ENV.snow:
      return 0.985 + (fieldNoise(u * 1.1, v * 1.1) - 0.5) * 0.04 + (fieldNoise(u * 5.4, v * 5.4) - 0.5) * 0.022;
    case ENV.urban:
    case ENV.industrial:
    case ENV.coastalCity:
    case ENV.military: {
      const concrete = fieldNoise(u * 5.5 + 2, v * 5.5 + 9);
      // Fine street grain only where the bake can resolve it.
      const grid = ppc >= 40 ? Math.abs(fieldNoise(u * 9.2, v * 9.2) - 0.5) * 0.06 : 0;
      return 0.94 + concrete * 0.12 * amp + grid;
    }
    case ENV.wetland:
      return 0.94 + (fieldNoise(u * 2.8, v * 2.8) - 0.5) * 0.1 + (fieldNoise(u * 6.4, v * 6.4) - 0.5) * 0.05;
    default:
      return 0.97 + (fieldNoise(u * 1.4 + 6, v * 1.4 + 1) - 0.5) * 0.08 * amp + (fieldNoise(u * 5.1, v * 5.1) - 0.5) * 0.035;
  }
}

export function envKinds(): number {
  return ENV_STYLES.length;
}
