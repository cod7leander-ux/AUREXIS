/**
 * World generation tool (development geography).
 *
 * Phase 1 ships a coarse but recognisable Earth land mask so the full pipeline
 * (regions, borders, pathfinding, fog, rendering) can be exercised. Phase 2
 * replaces `data/map/world.json` with high-resolution real-world data; nothing
 * in the runtime reads this generator.
 *
 * Run: npm run worldgen
 */
import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import countries from '../data/countries.json';
import cities from '../data/cities.json';
import terrainDefs from '../data/terrain.json';
import { noise2 } from '../src/core/util';
import { hashString } from '../src/core/rng';

type LonLat = [number, number];

/** Coarse land polygons ([lon, lat]) used for the development land mask. */
const CONTINENTS: LonLat[][] = [
  // North America
  [[-168, 65], [-140, 70], [-110, 72], [-85, 70], [-60, 58], [-52, 47], [-65, 44], [-75, 40], [-81, 26], [-97, 26], [-107, 31], [-117, 33], [-125, 40], [-125, 49], [-135, 58], [-155, 60], [-168, 65]],
  // Central America
  [[-105, 22], [-92, 15], [-83, 9], [-77, 8], [-82, 15], [-95, 18]],
  // South America
  [[-79, 9], [-73, 11], [-60, 10], [-50, 0], [-35, -5], [-38, -22], [-48, -28], [-54, -34], [-58, -38], [-63, -42], [-68, -52], [-73, -53], [-75, -45], [-72, -30], [-70, -18], [-76, -5], [-79, 2]],
  // Europe
  [[-10, 36], [-9, 43], [-5, 50], [2, 51], [2, 58], [8, 58], [12, 55], [20, 55], [30, 60], [30, 45], [28, 41], [22, 40], [15, 38], [12, 45], [5, 43], [-2, 36]],
  // Africa
  [[-17, 15], [-16, 22], [-10, 30], [0, 36], [10, 37], [25, 32], [35, 31], [43, 12], [51, 12], [42, -2], [40, -12], [35, -25], [30, -31], [20, -35], [15, -28], [12, -18], [8, -2], [5, 5], [-10, 5], [-17, 10]],
  // Arabian peninsula
  [[35, 31], [48, 30], [58, 25], [55, 18], [45, 13], [38, 22]],
  // Asia
  [[30, 60], [60, 60], [70, 72], [100, 76], [140, 72], [160, 68], [170, 62], [160, 55], [142, 48], [135, 45], [125, 42], [122, 35], [122, 30], [118, 24], [110, 21], [100, 22], [97, 25], [88, 28], [80, 32], [75, 36], [60, 40], [50, 42], [40, 43], [37, 47], [30, 45]],
  // South-East Asia
  [[95, 20], [105, 20], [110, 20], [120, 10], [112, -8], [100, 0], [97, 8]],
  // Indonesia
  [[95, 5], [120, 5], [140, -2], [130, -8], [110, -9], [100, -3]],
  // Japan
  [[129, 32], [141, 40], [145, 44], [141, 46], [135, 34], [131, 31]],
  // Australia
  [[113, -22], [114, -26], [116, -33], [121, -34], [129, -32], [135, -35], [140, -38], [146, -39], [150, -37], [153, -30], [153, -25], [149, -21], [146, -18], [142, -11], [136, -12], [130, -11], [125, -14], [120, -18]],
  // Greenland
  [[-58, 60], [-20, 70], [-20, 82], [-55, 83], [-62, 72]],
  // Antarctica
  [[-180, -60], [180, -60], [180, -90], [-180, -90]],
  // Madagascar
  [[43, -12], [50, -15], [48, -25], [44, -22]],
  // New Zealand
  [[166, -34], [178, -38], [174, -47], [168, -45]],
];

const COLS = 240;
const ROWS = 120;
const CELL_DEG = 180 / ROWS; // 1.5 degrees

function inPolygon(lon: number, lat: number, poly: LonLat[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i]!;
    const [xj, yj] = poly[j]!;
    if (yi > lat !== yj > lat && lon < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) {
      inside = !inside;
    }
  }
  return inside;
}

function main(): void {
  const seed = 20270301;
  const legend: Record<string, string> = {};
  for (const t of terrainDefs) legend[t.symbol] = t.code;

  const symbols = Object.fromEntries(terrainDefs.map((t) => [t.code, t.symbol])) as Record<string, string>;
  const land = new Uint8Array(COLS * ROWS);

  // Rasterise continents + country claims (claims guarantee their cells are land).
  const claims = countries.flatMap((c) => c.territory);
  for (let row = 0; row < ROWS; row++) {
    for (let col = 0; col < COLS; col++) {
      const lon = -180 + (col + 0.5) * CELL_DEG;
      const lat = 90 - (row + 0.5) * CELL_DEG;
      let isLand = false;
      for (const poly of CONTINENTS as LonLat[][]) {
        if (inPolygon(lon, lat, poly)) {
          isLand = true;
          break;
        }
      }
      if (!isLand) {
        outer: for (const poly of claims as LonLat[][]) {
          if (inPolygon(lon, lat, poly)) {
            isLand = true;
            break outer;
          }
        }
      }
      land[row * COLS + col] = isLand ? 1 : 0;
    }
  }

  // Urban cells around cities.
  const urban = new Uint8Array(COLS * ROWS);
  for (const city of cities) {
    const cx = Math.floor((city.lon + 180) / CELL_DEG);
    const cy = Math.floor((90 - city.lat) / CELL_DEG);
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const c = cx + dx;
        const r = cy + dy;
        if (c < 0 || r < 0 || c >= COLS || r >= ROWS) continue;
        if (Math.abs(dx) + Math.abs(dy) <= 1) urban[r * COLS + c] = 1;
      }
    }
  }

  const rows: string[] = [];
  for (let row = 0; row < ROWS; row++) {
    let line = '';
    for (let col = 0; col < COLS; col++) {
      const idx = row * COLS + col;
      const lon = -180 + (col + 0.5) * CELL_DEG;
      const lat = 90 - (row + 0.5) * CELL_DEG;
      if (!land[idx]) {
        // Shallow water next to land.
        let adjacentLand = false;
        for (let dy = -1; dy <= 1 && !adjacentLand; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            const c = col + dx;
            const r = row + dy;
            if (c < 0 || r < 0 || c >= COLS || r >= ROWS) continue;
            if (land[r * COLS + c]) {
              adjacentLand = true;
              break;
            }
          }
        }
        line += adjacentLand ? symbols.coast! : symbols.ocean!;
        continue;
      }
      if (urban[idx]) {
        line += symbols.urban!;
        continue;
      }
      const absLat = Math.abs(lat);
      const ridge = noise2(lon * 1.7 + 11, lat * 1.7 - 5, 0.09);
      const wet = noise2(lon, lat, 0.23);
      let code: string;
      if (absLat > 68) code = symbols.tundra!;
      else if (ridge > 0.52 && absLat < 66) code = symbols.mountain!;
      else if (absLat > 60 && wet < 0.1) code = symbols.tundra!;
      else if (absLat > 52) code = wet > 0.25 ? symbols.forest! : symbols.plains!;
      else if (absLat > 33) code = wet > 0.45 ? symbols.forest! : wet > -0.2 ? symbols.plains! : symbols.desert!;
      else if (absLat > 18) code = wet > 0.1 ? symbols.desert! : wet > -0.35 ? symbols.plains! : symbols.swamp!;
      else code = wet > 0.3 ? symbols.forest! : wet > -0.15 ? symbols.plains! : symbols.swamp!;
      line += code;
    }
    rows.push(line);
  }

  const world = {
    version: 1,
    seed,
    cols: COLS,
    rows: ROWS,
    terrain: rows,
    legend,
  };

  // Roads / rail between cities of the same country.
  const cityById = new Map(cities.map((c) => [c.id, c]));
  const links: Array<{ a: string; b: string; type: string }> = [];
  const seen = new Set<string>();
  const addLink = (a: string, b: string, type: string): void => {
    const key = [a, b].sort().join('|');
    if (seen.has(key)) return;
    seen.add(key);
    links.push({ a, b, type });
  };
  for (const country of countries) {
    const own = cities.filter((c) => c.countryId === country.id);
    const capital = cityById.get(country.capitalCityId);
    if (capital) {
      for (const c of own) {
        if (c.id === capital.id) continue;
        const dkm = Math.hypot(
          (c.lon - capital.lon) * 111 * Math.cos(((c.lat + capital.lat) / 2) * (Math.PI / 180)),
          (c.lat - capital.lat) * 111,
        );
        if (dkm < 2200) addLink(capital.id, c.id, dkm > 1200 ? 'rail' : 'road');
      }
    }
    for (const a of own) {
      let best: (typeof own)[number] | null = null;
      let bestD = Infinity;
      for (const b of own) {
        if (a.id === b.id) continue;
        const d = Math.hypot(
          (b.lon - a.lon) * 111 * Math.cos(((a.lat + b.lat) / 2) * (Math.PI / 180)),
          (b.lat - a.lat) * 111,
        );
        if (d < bestD) {
          bestD = d;
          best = b;
        }
      }
      if (best && bestD < 2600) addLink(a.id, best.id, bestD > 1400 ? 'rail' : 'road');
    }
  }

  const outDir = resolve(process.cwd(), 'data/map');
  mkdirSync(outDir, { recursive: true });
  writeFileSync(resolve(outDir, 'world.json'), JSON.stringify(world, null, 0) + '\n');
  writeFileSync(resolve(outDir, 'roads.json'), JSON.stringify({ version: 1, links }, null, 1) + '\n');

  const landCount = land.reduce((a, b) => a + b, 0);
  console.log(`world.json written: ${COLS}x${ROWS} cells, ${landCount} land (${((landCount / (COLS * ROWS)) * 100).toFixed(1)}%)`);
  console.log(`roads.json written: ${links.length} links, seed ${seed}`);
}

main();
