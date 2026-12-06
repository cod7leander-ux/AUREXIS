import type { GameDatabase } from '../data/database';
import type { GameContext } from '../sim/context';
import type { ViewTransform } from '../geo/coords';
import { hash2 } from './worldPainter';
import { ENV, ENV_STYLES, envMaterial, getEnvironment, type EnvironmentField } from './environment';
import { paintEnvDetail, paintRivers } from './environmentArt';

/**
 * Static map layers.
 *
 * The whole world is baked once into a low-resolution canvas, and higher
 * resolution tiles are built lazily, a few milliseconds per frame, only for the
 * area the camera can actually see. Nothing in this file is called from inside
 * the per-frame hot path except `draw()` and a bounded `update()` slice.
 *
 * Layer order inside one tile: biome/political wash, material grain, props,
 * shoreline, borders. Fog, units and effects live in the renderer above it.
 */

type Level = 'world' | 'regional' | 'tactical';

interface LevelSpec {
  /** Cells covered by one tile. */
  cells: number;
  /** Pixels per cell in the baked tile. */
  ppc: number;
  /** Draw props / fine material detail. */
  props: boolean;
}

const LEVELS: Record<Level, LevelSpec> = {
  world: { cells: 8, ppc: 8, props: false },
  regional: { cells: 8, ppc: 64, props: true },
  tactical: { cells: 4, ppc: 146, props: true },
};

/** Maximum decoded tile pixels kept at once (~26 MB of canvas memory). */
const TILE_BUDGET_PX = 6_500_000;

const NOISE_N = 256;
const NOISE = new Float32Array(NOISE_N * NOISE_N);
for (let y = 0; y < NOISE_N; y++) {
  for (let x = 0; x < NOISE_N; x++) NOISE[y * NOISE_N + x] = hash2(x, y, 911);
}

export function sampleNoise(x: number, y: number): number {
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
  const a = NOISE[y0 * NOISE_N + x0]!;
  const b = NOISE[y0 * NOISE_N + x1]!;
  const c = NOISE[y1 * NOISE_N + x0]!;
  const d = NOISE[y1 * NOISE_N + x1]!;
  return (a * (1 - u) + b * u) * (1 - v) + (c * (1 - u) + d * u) * v;
}

function parseHex(value: string): [number, number, number] {
  const h = value.trim().replace('#', '');
  const full = h.length === 3 ? h.split('').map((c) => c + c).join('') : h;
  const n = Number.parseInt(full.slice(0, 6), 16);
  if (Number.isNaN(n)) return [110, 120, 95];
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

interface Tile {
  canvas: HTMLCanvasElement;
  level: Level;
  col: number;
  row: number;
  version: number;
  pixels: number;
}

export interface TerrainStats {
  tiles: number;
  pending: number;
  bakes: number;
  lastBakeMs: number;
  worldReady: boolean;
}

export class TerrainCache {
  private db: GameDatabase;
  private colorOf: (countryId: string | null | undefined) => string;
  private tiles = new Map<string, Tile>();
  private inFlight = new Set<string>();
  private queue: Array<{ level: Level; col: number; row: number; dist: number }> = [];
  private political = true;
  private borders = true;
  private version = 0;
  private world: HTMLCanvasElement | null = null;
  private worldBuilt = false;
  private worldRow = 0;
  private pendingTile: {
    level: Level;
    col: number;
    row: number;
    canvas: HTMLCanvasElement;
    ctx: CanvasRenderingContext2D;
    image: ImageData;
    nextRow: number;
    started: number;
  } | null = null;
  /** Game context for the current political state (never mutated here). */
  private activeGame: GameContext | null = null;
  /** Per-cell colour lookup for the current political state. */
  private lut: Uint8Array | null = null;
  private lutVersion = -1;
  private stats: TerrainStats = { tiles: 0, pending: 0, bakes: 0, lastBakeMs: 0, worldReady: false };
  /** Derived biome/hydrology/road field shared with the other render layers. */
  readonly environment: EnvironmentField;

  constructor(db: GameDatabase, colorOf: (countryId: string | null | undefined) => string) {
    this.db = db;
    this.colorOf = colorOf;
    this.environment = getEnvironment(db);
  }

  invalidate(): void {
    this.version++;
    this.lut = null;
    this.tiles.clear();
    this.inFlight.clear();
    this.queue.length = 0;
    this.worldBuilt = false;
    this.world = null;
    this.worldRow = 0;
    this.pendingTile = null;
  }

  setLayers(political: boolean, borders: boolean): void {
    if (this.political === political && this.borders === borders) return;
    this.political = political;
    this.borders = borders;
    this.invalidate();
  }

  get terrainStats(): TerrainStats {
    this.stats.tiles = this.tiles.size;
    this.stats.pending = this.queue.length + this.inFlight.size + (this.pendingTile ? 1 : 0);
    this.stats.worldReady = this.worldBuilt;
    return this.stats;
  }

  /** 0..1 progress of the one-time world layer bake. */
  get worldProgress(): number {
    if (this.worldBuilt) return 1;
    return Math.min(0.99, this.worldRow / this.db.map.grid.rows);
  }

  /** Queue the tiles the current viewport needs, without drawing a frame. */
  enqueueVisible(view: ViewTransform): void {
    const map = this.db.map;
    const level = this.levelFor(map.grid.cellWidthKm * view.scale);
    if (level === 'world' || !this.worldBuilt) return;
    const spec = LEVELS[level];
    const centreCol = view.originX / map.grid.cellWidthKm + view.width / view.scale / map.grid.cellWidthKm / 2;
    const centreRow = view.originY / map.grid.cellHeightKm + view.height / view.scale / map.grid.cellHeightKm / 2;
    const startCol = Math.max(0, Math.floor(view.originX / map.grid.cellWidthKm / spec.cells));
    const endCol = Math.min(Math.ceil(map.grid.cols / spec.cells) - 1, Math.floor((view.originX + view.width / view.scale) / map.grid.cellWidthKm / spec.cells));
    const startRow = Math.max(0, Math.floor(view.originY / map.grid.cellHeightKm / spec.cells));
    const endRow = Math.min(Math.ceil(map.grid.rows / spec.cells) - 1, Math.floor((view.originY + view.height / view.scale) / map.grid.cellHeightKm / spec.cells));
    for (let row = startRow; row <= endRow; row++) {
      for (let col = startCol; col <= endCol; col++) this.enqueue(level, col, row, centreCol, centreRow);
    }
  }

  // ---- Colour lookup ----

  private buildLut(): Uint8Array {
    if (this.lut && this.lutVersion === this.version) return this.lut;
    const map = this.db.map;
    const cols = map.grid.cols;
    const rows = map.grid.rows;
    const lut = new Uint8Array(cols * rows * 3);
    const field = this.environment;
    for (let row = 0; row < rows; row++) {
      for (let col = 0; col < cols; col++) {
        const cell = row * cols + col;
        const env = field.env[cell] ?? ENV.grassland;
        const style = ENV_STYLES[env] ?? ENV_STYLES[ENV.grassland]!;
        let r = style.base[0];
        let g = style.base[1];
        let b = style.base[2];
        // Relief is baked into the per-cell colour: it survives at every zoom
        // and costs nothing at draw time.
        const shade = field.shade[cell] ?? 1;
        r *= shade;
        g *= shade;
        b *= shade;
        // Peaks stay white even when the pixel bake is only 8 px per cell.
        if (env === ENV.mountain && (field.elev[cell] ?? 0) > 0.86) {
          const k = Math.min(0.5, ((field.elev[cell] ?? 0) - 0.86) * 3.4 + 0.16);
          r = r * (1 - k) + 232 * k;
          g = g * (1 - k) + 238 * k;
          b = b * (1 - k) + 240 * k;
        }
        // Beaches and shallows are added per pixel from the continuous coast
        // field (see paintRows), so no per-cell sand ring is baked here: a
        // cell-aligned ring is exactly the stepped shoreline to avoid.
        if (this.political) {
          const idx = map.regionIndexAtCell(cell);
          if (idx >= 0) {
            const regionId = map.regionOrder[idx];
            const controllerId = this.controllerOf(regionId);
            const owner = controllerId ? parseHex(this.colorOf(controllerId)) : null;
            if (owner) {
              // Enough to read ownership at a glance, light enough that the
              // terrain palette is not washed into a flat national colour.
              // Owner hues are pulled toward neutral first so 177 saturated
              // flag colours do not turn the map into a pastel quilt.
              const k = 0.18;
              const or = owner[0] * 0.62 + 118 * 0.38;
              const og = owner[1] * 0.62 + 118 * 0.38;
              const ob = owner[2] * 0.62 + 118 * 0.38;
              r = r * (1 - k) + or * k;
              g = g * (1 - k) + og * k;
              b = b * (1 - k) + ob * k;
            }
          }
        }
        const o = cell * 3;
        lut[o] = r;
        lut[o + 1] = g;
        lut[o + 2] = b;
      }
    }
    this.lut = lut;
    this.lutVersion = this.version;
    return lut;
  }

  private controllerOf(regionId: string | null | undefined): string | null {
    if (!regionId) return null;
    const live = this.activeGame?.state.regions[regionId];
    if (live) return live.controllerId;
    return this.db.regions.tryGet(regionId)?.countryId ?? null;
  }

  // ---- Pixel bake ----

  private paintPixels(
    ctx: CanvasRenderingContext2D,
    startCol: number,
    startRow: number,
    cols: number,
    rows: number,
    ppc: number,
    detail: number,
  ): void {
    const width = Math.round(cols * ppc);
    const height = Math.round(rows * ppc);
    if (width <= 0 || height <= 0) return;
    const image = ctx.createImageData(width, height);
    this.paintRows(image, startCol, startRow, ppc, detail, 0, height);
    ctx.putImageData(image, 0, 0);
  }

  /** Paint a horizontal band of a tile into an existing ImageData. */
  private paintRows(
    image: ImageData,
    startCol: number,
    startRow: number,
    ppc: number,
    detail: number,
    yStart: number,
    yEnd: number,
  ): void {
    const map = this.db.map;
    const field = this.environment;
    const width = image.width;
    const data = image.data;
    const lut = this.buildLut();
    const mapCols = map.grid.cols;
    const mapRows = map.grid.rows;
    // Noise frequency in cell units. Coarse warp bends biome edges; the fine
    // component breaks the lattice into organic shapes.
    const warpScale = 1.1;
    const grainScale = ppc > 24 ? 1.9 : 0.9;
    for (let y = yStart; y < yEnd; y++) {
      const v = startRow + y / ppc;
      for (let x = 0; x < width; x++) {
        const u = startCol + x / ppc;
        const w1 = sampleNoise(u * warpScale + 31, v * warpScale + 11) - 0.5;
        const w2 = sampleNoise(u * warpScale + 77, v * warpScale + 53) - 0.5;
        // Bilinear sampling of the warped field: biome and ownership edges
        // fade across one cell instead of stepping along the grid.
        // Stronger warp where the bake can resolve it: coastlines and biome
        // edges leave the cell lattice instead of stair-stepping along it.
        const warp = ppc >= 24 ? 1.7 : 1.05;
        const fx = u + w1 * warp;
        const fy = v + w2 * warp;
        let x0 = Math.floor(fx);
        let y0 = Math.floor(fy);
        // Blend across most of the cell. At world bake resolution this is
        // sub-pixel anyway; at regional/tactical resolution it is what turns
        // the 240x120 lattice into continuous coastline and biome gradients
        // instead of a quilt of hard-edged rectangles.
        const edge = ppc >= 24 ? 0.95 : 0.4;
        const tx = Math.min(1, Math.max(0, (fx - x0 - 0.5) / edge + 0.5));
        const ty = Math.min(1, Math.max(0, (fy - y0 - 0.5) / edge + 0.5));
        if (x0 < 0) x0 = 0;
        else if (x0 >= mapCols) x0 = mapCols - 1;
        if (y0 < 0) y0 = 0;
        else if (y0 >= mapRows) y0 = mapRows - 1;
        const x1 = x0 + 1 < mapCols ? x0 + 1 : x0;
        const y1 = y0 + 1 < mapRows ? y0 + 1 : y0;
        const o00 = (y0 * mapCols + x0) * 3;
        const o10 = (y0 * mapCols + x1) * 3;
        const o01 = (y1 * mapCols + x0) * 3;
        const o11 = (y1 * mapCols + x1) * 3;
        // Material grain, plus soft large-scale shading so continents are not
        // a flat fill. Both come from the shared lattice: no allocation.
        const grain = 0.9 + sampleNoise(u * grainScale + 5, v * grainScale + 9) * 0.2;
        const shade = 0.94 + sampleNoise(u * 0.22 + 3, v * 0.22 + 7) * 0.12;
        const water = map.isWaterCell(y0 * mapCols + x0);
        const k = grain * shade * (water ? 1.02 : 1.13);
        const w00 = (1 - tx) * (1 - ty);
        const w10 = tx * (1 - ty);
        const w01 = (1 - tx) * ty;
        const w11 = tx * ty;
        // Continuous land/water fraction of the four sampled cells. The same
        // weights that blend the colours also drive the beach and shallows, so
        // the coastline follows the warped field instead of the cell lattice.
        const wWater =
          w00 * field.water[y0 * mapCols + x0]! +
          w10 * field.water[y0 * mapCols + x1]! +
          w01 * field.water[y1 * mapCols + x0]! +
          w11 * field.water[y1 * mapCols + x1]!;
        const coast = 1 - Math.abs(wWater * 2 - 1);
        // Surface treatment of the dominant biome. Transition pixels blend the
        // palettes, so the material can switch at the cell edge without a seam.
        const envCell =
          tx < 0.5
            ? ty < 0.5
              ? y0 * mapCols + x0
              : y1 * mapCols + x0
            : ty < 0.5
              ? y0 * mapCols + x1
              : y1 * mapCols + x1;
        const material = envMaterial(field ? field.env[envCell]! : ENV.grassland, u, v, ppc, detail);
        const o = (y * width + x) * 4;
        const t = k * material;
        let r = (lut[o00]! * w00 + lut[o10]! * w10 + lut[o01]! * w01 + lut[o11]! * w11) * t;
        let g = (lut[o00 + 1]! * w00 + lut[o10 + 1]! * w10 + lut[o01 + 1]! * w01 + lut[o11 + 1]! * w11) * t;
        let b = (lut[o00 + 2]! * w00 + lut[o10 + 2]! * w10 + lut[o01 + 2]! * w01 + lut[o11 + 2]! * w11) * t;
        if (wWater > 0.5) {
          // Shallows: brighter, greener water immediately off the coast.
          const m = coast * 0.85;
          r += (48 - r) * m;
          g += (132 - g) * m;
          b += (160 - b) * m;
        } else if (coast > 0.01) {
          // Beach: sand that fades inland over roughly one cell.
          const m = coast * 0.7;
          r += (216 - r) * m;
          g += (198 - g) * m;
          b += (156 - b) * m;
        }
        data[o] = r;
        data[o + 1] = g;
        data[o + 2] = b;
        data[o + 3] = 255;
      }
    }
  }

  private paintCoast(ctx: CanvasRenderingContext2D, startCol: number, startRow: number, cols: number, rows: number, ppc: number): void {
    // At tile scale the bilinear colour field already draws the coast.
    if (ppc > 20) return;
    const map = this.db.map;
    const shore = new Path2D();
    const cellW = ppc;
    const cellH = ppc;
    for (let r = -1; r <= rows; r++) {
      for (let c = -1; c <= cols; c++) {
        const col = startCol + c;
        const row = startRow + r;
        if (col < 0 || row < 0 || col >= map.grid.cols || row >= map.grid.rows) continue;
        const cell = row * map.grid.cols + col;
        if (!map.isLandCell(cell)) continue;
        const x = c * cellW;
        const y = r * cellH;
        if (col > 0 && map.isWaterCell(cell - 1)) {
          shore.moveTo(x, y);
          shore.lineTo(x, y + cellH);
        }
        if (col < map.grid.cols - 1 && map.isWaterCell(cell + 1)) {
          shore.moveTo(x + cellW, y);
          shore.lineTo(x + cellW, y + cellH);
        }
        if (row > 0 && map.isWaterCell(cell - map.grid.cols)) {
          shore.moveTo(x, y);
          shore.lineTo(x + cellW, y);
        }
        if (row < map.grid.rows - 1 && map.isWaterCell(cell + map.grid.cols)) {
          shore.moveTo(x, y + cellH);
          shore.lineTo(x + cellW, y + cellH);
        }
      }
    }
    ctx.save();
    ctx.lineJoin = 'round';
    ctx.strokeStyle = 'rgba(170, 214, 230, 0.2)';
    ctx.lineWidth = Math.max(1, Math.min(3, ppc * 0.18));
    ctx.stroke(shore);
    ctx.restore();
  }

  private paintBorders(
    ctx: CanvasRenderingContext2D,
    game: GameContext,
    startCol: number,
    startRow: number,
    cols: number,
    rows: number,
    ppc: number,
  ): void {
    const map = this.db.map;
    const national = new Path2D();
    const regional = new Path2D();
    const controllerAt = (col: number, row: number): string | null => {
      if (col < 0 || row < 0 || col >= map.grid.cols || row >= map.grid.rows) return null;
      const idx = map.regionIndexAtCell(row * map.grid.cols + col);
      const id = idx >= 0 ? map.regionOrder[idx] : null;
      return id ? game.state.regions[id]?.controllerId ?? null : null;
    };
    const regionAt = (col: number, row: number): number => {
      if (col < 0 || row < 0 || col >= map.grid.cols || row >= map.grid.rows) return -1;
      return map.regionIndexAtCell(row * map.grid.cols + col);
    };
    for (let r = -1; r <= rows; r++) {
      for (let c = -1; c <= cols; c++) {
        const col = startCol + c;
        const row = startRow + r;
        if (c < cols) {
          const a = regionAt(col - 1, row);
          const b = regionAt(col, row);
          if (a >= 0 && b >= 0 && a !== b) {
            const x = c * ppc;
            const path = controllerAt(col - 1, row) !== controllerAt(col, row) ? national : regional;
            path.moveTo(x, r * ppc);
            path.lineTo(x, (r + 1) * ppc);
          }
        }
        if (r < rows) {
          const a = regionAt(col, row - 1);
          const b = regionAt(col, row);
          if (a >= 0 && b >= 0 && a !== b) {
            const y = r * ppc;
            const path = controllerAt(col, row - 1) !== controllerAt(col, row) ? national : regional;
            path.moveTo(c * ppc, y);
            path.lineTo((c + 1) * ppc, y);
          }
        }
      }
    }
    ctx.save();
    ctx.lineJoin = 'round';
    if (ppc >= 24) {
      ctx.strokeStyle = 'rgba(10, 16, 20, 0.34)';
      ctx.lineWidth = Math.max(0.8, Math.min(2.4, ppc * 0.1));
      ctx.stroke(regional);
    }
    const faded = ppc >= 60;
    ctx.strokeStyle = faded ? 'rgba(8, 12, 16, 0.34)' : 'rgba(8, 12, 16, 0.6)';
    ctx.lineWidth = Math.max(1.1, Math.min(3.2, ppc * 0.13));
    ctx.stroke(national);
    ctx.strokeStyle = faded ? 'rgba(226, 198, 136, 0.26)' : 'rgba(226, 198, 136, 0.45)';
    ctx.lineWidth = Math.max(0.7, Math.min(1.6, ppc * 0.055));
    ctx.stroke(national);
    ctx.restore();
  }

  private paintProps(ctx: CanvasRenderingContext2D, startCol: number, startRow: number, cols: number, rows: number, ppc: number, detail: number): void {
    const map = this.db.map;
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const col = startCol + c;
        const row = startRow + r;
        if (col >= map.grid.cols || row >= map.grid.rows) continue;
        paintEnvDetail(ctx, c * ppc, r * ppc, ppc, ppc, row * map.grid.cols + col, this.environment, ppc, detail);
      }
    }
  }

  private startTile(level: Level, col: number, row: number): void {
    const spec = LEVELS[level];
    const map = this.db.map;
    const cols = Math.min(spec.cells, map.grid.cols - col * spec.cells);
    const rows = Math.min(spec.cells, map.grid.rows - row * spec.cells);
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(cols * spec.ppc));
    canvas.height = Math.max(1, Math.round(rows * spec.ppc));
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) return;
    this.pendingTile = {
      level,
      col,
      row,
      canvas,
      ctx,
      image: ctx.createImageData(canvas.width, canvas.height),
      nextRow: 0,
      started: performance.now(),
    };
  }

  /**
   * Advance the current tile by a bounded number of pixel rows. Returns true
   * when the tile is finished and cached. This is what keeps a 340k-pixel tile
   * from ever landing on one frame.
   */
  private continueTile(game: GameContext, deadline: number): boolean {
    const pending = this.pendingTile;
    if (!pending) return true;
    const spec = LEVELS[pending.level];
    const detail = pending.level === 'tactical' ? 1 : pending.level === 'regional' ? 0.72 : 0.2;
    const height = pending.image.height;
    const startCol = pending.col * spec.cells;
    const startRow = pending.row * spec.cells;
    while (pending.nextRow < height) {
      const end = Math.min(height, pending.nextRow + 28);
      this.paintRows(pending.image, startCol, startRow, spec.ppc, detail, pending.nextRow, end);
      pending.nextRow = end;
      if (performance.now() >= deadline) break;
    }
    if (pending.nextRow < height) return false;

    pending.ctx.putImageData(pending.image, 0, 0);
    const map = this.db.map;
    const cols = Math.min(spec.cells, map.grid.cols - startCol);
    const rows = Math.min(spec.cells, map.grid.rows - startRow);
    if (spec.props) this.paintProps(pending.ctx, startCol, startRow, cols, rows, spec.ppc, detail);
    // Rivers sit above the surface but under the shoreline and borders, and are
    // baked with the tile so panning never re-strokes the network.
    paintRivers(pending.ctx, this.environment, startCol, startRow, cols, rows, spec.ppc, detail);
    this.paintCoast(pending.ctx, startCol, startRow, cols, rows, spec.ppc);
    if (this.borders) this.paintBorders(pending.ctx, game, startCol, startRow, cols, rows, spec.ppc);
    const key = `${pending.level}:${pending.col},${pending.row}:${this.version}`;
    this.tiles.set(key, {
      canvas: pending.canvas,
      level: pending.level,
      col: pending.col,
      row: pending.row,
      version: this.version,
      pixels: pending.canvas.width * pending.canvas.height,
    });
    this.stats.bakes++;
    this.stats.lastBakeMs = performance.now() - pending.started;
    this.pendingTile = null;
    this.trim();
    return true;
  }

  private trim(): void {
    let total = 0;
    for (const tile of this.tiles.values()) total += tile.pixels;
    if (total <= TILE_BUDGET_PX && this.tiles.size <= 40) return;
    for (const [key, tile] of this.tiles) {
      if (total <= TILE_BUDGET_PX * 0.75 && this.tiles.size <= 30) break;
      this.tiles.delete(key);
      total -= tile.pixels;
    }
  }

  /**
   * Process queued tile bakes within a time budget. Called from the frame loop
   * with a small budget so tiles stream in without ever stalling a frame.
   */
  update(game: GameContext, budgetMs = 6): void {
    this.activeGame = game;
    const start = performance.now();
    const deadline = start + budgetMs;
    if (!this.worldBuilt) this.buildWorldSlice(game);
    while (this.queue.length > 0 || this.pendingTile) {
      if (!this.pendingTile) {
        const next = this.queue.shift()!;
        const slot = `${next.level}:${next.col},${next.row}`;
        this.inFlight.delete(slot);
        const key = `${slot}:${this.version}`;
        if (this.tiles.has(key)) continue;
        this.startTile(next.level, next.col, next.row);
        if (!this.pendingTile) continue;
      }
      if (!this.continueTile(game, deadline)) break;
    }
  }

  /** The world layer is baked in strips so the boot screen stays responsive. */
  private buildWorldSlice(game: GameContext): void {
    const map = this.db.map;
    const spec = LEVELS.world;
    if (!this.world) {
      this.world = document.createElement('canvas');
      this.world.width = map.grid.cols * spec.ppc;
      this.world.height = map.grid.rows * spec.ppc;
      this.worldRow = 0;
    }
    const ctx = this.world.getContext('2d', { alpha: false });
    if (!ctx) {
      this.worldBuilt = true;
      return;
    }
    const rowsPerSlice = 10;
    const rows = Math.min(rowsPerSlice, map.grid.rows - this.worldRow);
    if (rows > 0) {
      // Paint into the shared canvas region for this strip.
      const strip = document.createElement('canvas');
      strip.width = this.world.width;
      strip.height = rows * spec.ppc;
      const sctx = strip.getContext('2d', { alpha: false });
      if (sctx) {
        this.paintPixels(sctx, 0, this.worldRow, map.grid.cols, rows, spec.ppc, 0.12);
        ctx.drawImage(strip, 0, this.worldRow * spec.ppc);
      }
      this.worldRow += rows;
    }
    if (this.worldRow >= map.grid.rows) {
      ctx.save();
      paintRivers(ctx, this.environment, 0, 0, map.grid.cols, map.grid.rows, spec.ppc, 0.1);
      this.paintCoast(ctx, 0, 0, map.grid.cols, map.grid.rows, spec.ppc);
      if (this.borders) this.paintBorders(ctx, game, 0, 0, map.grid.cols, map.grid.rows, spec.ppc);
      ctx.restore();
      this.worldBuilt = true;
    }
  }

  // ---- Drawing ----

  private levelFor(cellPx: number): Level {
    if (cellPx >= 58) return 'tactical';
    if (cellPx >= 9) return 'regional';
    return 'world';
  }

  private enqueue(level: Level, col: number, row: number, cx: number, cy: number): void {
    // Two different keys on purpose: cached tiles are versioned (a political
    // change invalidates them) while the in-flight set only tracks a bake in
    // progress. The guard used to test the versioned key against the
    // unversioned in-flight set, so it never matched and the same tile was
    // queued again on every frame - thousands of duplicate bakes (the pending
    // count reached 6,493 at rest), wasted CPU and late tiles.
    const tileKey = `${level}:${col},${row}:${this.version}`;
    const slot = `${level}:${col},${row}`;
    if (this.tiles.has(tileKey) || this.inFlight.has(slot)) return;
    if (this.queue.length > 600) return;
    this.inFlight.add(slot);
    const spec = LEVELS[level];
    const dx = col * spec.cells - cx;
    const dy = row * spec.cells - cy;
    this.queue.push({ level, col, row, dist: dx * dx + dy * dy });
  }

  /**
   * Draw the visible static map. Tiles that are not baked yet are covered by
   * the (already painted) world layer stretched into place, so panning never
   * shows a hole and never waits for a bake.
   */
  draw(
    ctx: CanvasRenderingContext2D,
    view: ViewTransform,
    game: GameContext,
    centreCol: number,
    centreRow: number,
  ): { tiles: number; resolution: Level } {
    this.activeGame = game;
    const map = this.db.map;
    const cellW = map.grid.cellWidthKm * view.scale;
    const cellH = map.grid.cellHeightKm * view.scale;
    const level = this.levelFor(cellW);
    if (level === 'world' || !this.worldBuilt) {
      if (this.world) {
        const worldPpc = LEVELS.world.ppc;
        // Source rectangle in baked-layer pixels, clipped to the layer and the
        // destination adjusted to match, so a viewport edge touching the world
        // border can never stretch or smear the last row of pixels.
        const sx = view.originX * (worldPpc / map.grid.cellWidthKm);
        const sy = view.originY * (worldPpc / map.grid.cellHeightKm);
        const sw = (view.width / view.scale) * (worldPpc / map.grid.cellWidthKm);
        const sh = (view.height / view.scale) * (worldPpc / map.grid.cellHeightKm);
        const x0 = Math.max(0, sx);
        const y0 = Math.max(0, sy);
        const x1 = Math.min(this.world.width, sx + sw);
        const y1 = Math.min(this.world.height, sy + sh);
        if (x1 > x0 && y1 > y0) {
          const dx = ((x0 - sx) / sw) * view.width;
          const dy = ((y0 - sy) / sh) * view.height;
          const dw = ((x1 - x0) / sw) * view.width;
          const dh = ((y1 - y0) / sh) * view.height;
          ctx.imageSmoothingEnabled = true;
          ctx.imageSmoothingQuality = 'medium';
          ctx.drawImage(this.world, x0, y0, x1 - x0, y1 - y0, dx, dy, dw, dh);
        }
      }
      return { tiles: 1, resolution: 'world' };
    }

    const spec = LEVELS[level];
    const startCol = Math.max(0, Math.floor(view.originX / map.grid.cellWidthKm / spec.cells));
    const endCol = Math.min(Math.ceil(map.grid.cols / spec.cells) - 1, Math.floor((view.originX + view.width / view.scale) / map.grid.cellWidthKm / spec.cells));
    const startRow = Math.max(0, Math.floor(view.originY / map.grid.cellHeightKm / spec.cells));
    const endRow = Math.min(Math.ceil(map.grid.rows / spec.cells) - 1, Math.floor((view.originY + view.height / view.scale) / map.grid.cellHeightKm / spec.cells));
    const originXpx = view.originX / map.grid.cellWidthKm * cellW;
    const originYpx = view.originY / map.grid.cellHeightKm * cellH;
    let drawn = 0;

    for (let row = startRow; row <= endRow; row++) {
      for (let col = startCol; col <= endCol; col++) {
        const key = `${level}:${col},${row}:${this.version}`;
        const tile = this.tiles.get(key);
        if (!tile) {
          this.enqueue(level, col, row, centreCol, centreRow);
          // Fallback: stretch the matching piece of the world layer.
          if (this.world) {
            const worldPpc = LEVELS.world.ppc;
            const tileWorldX = col * spec.cells * map.grid.cellWidthKm;
            const tileWorldY = row * spec.cells * map.grid.cellHeightKm;
            const sx = tileWorldX / map.grid.cellWidthKm * worldPpc;
            const sy = tileWorldY / map.grid.cellHeightKm * worldPpc;
            const sw = Math.min(spec.cells, map.grid.cols - col * spec.cells) * worldPpc;
            const sh = Math.min(spec.cells, map.grid.rows - row * spec.cells) * worldPpc;
            const dx = tileWorldX / map.grid.cellWidthKm * cellW - originXpx;
            const dy = tileWorldY / map.grid.cellHeightKm * cellH - originYpx;
            ctx.imageSmoothingEnabled = true;
            ctx.drawImage(this.world, sx, sy, sw, sh, dx, dy, sw * (cellW / worldPpc), sh * (cellH / worldPpc));
            drawn++;
          }
          continue;
        }
        // Re-insert to keep insertion order as a rough LRU.
        this.tiles.delete(key);
        this.tiles.set(key, tile);
        const dx = tile.col * spec.cells * cellW - originXpx;
        const dy = tile.row * spec.cells * cellH - originYpx;
        const dw = tile.canvas.width * (cellW / spec.ppc);
        const dh = tile.canvas.height * (cellH / spec.ppc);
        ctx.drawImage(tile.canvas, Math.round(dx), Math.round(dy), Math.round(dw) + 1, Math.round(dh) + 1);
        drawn++;
      }
    }
    return { tiles: drawn, resolution: level };
  }

  dispose(): void {
    this.tiles.clear();
    this.queue.length = 0;
    this.world = null;
  }
}

