import type { GameDatabase } from '../data/database';
import type { GameContext } from '../sim/context';
import type { ViewTransform } from '../geo/coords';
import { hash2, styleFor } from './worldPainter';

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

  constructor(db: GameDatabase, colorOf: (countryId: string | null | undefined) => string) {
    this.db = db;
    this.colorOf = colorOf;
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
    for (let row = 0; row < rows; row++) {
      for (let col = 0; col < cols; col++) {
        const cell = row * cols + col;
        const base = parseHex(styleFor(map.terrainAtCell(cell).id).base);
        let r = base[0];
        let g = base[1];
        let b = base[2];
        if (this.political) {
          const idx = map.regionIndexAtCell(cell);
          if (idx >= 0) {
            const regionId = map.regionOrder[idx];
            const controllerId = this.controllerOf(regionId);
            const owner = controllerId ? parseHex(this.colorOf(controllerId)) : null;
            if (owner) {
              const k = 0.26;
              r = r * (1 - k) + owner[0] * k;
              g = g * (1 - k) + owner[1] * k;
              b = b * (1 - k) + owner[2] * k;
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
        const fx = u + w1 * 1.05;
        const fy = v + w2 * 1.05;
        let x0 = Math.floor(fx);
        let y0 = Math.floor(fy);
        // Only blend near the cell boundary: a soft edge, not a watercolour
        // smear across the whole cell.
        const edge = 0.38;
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
        const k = grain * shade * (water ? 1.02 : 1.2);
        const w00 = (1 - tx) * (1 - ty);
        const w10 = tx * (1 - ty);
        const w01 = (1 - tx) * ty;
        const w11 = tx * ty;
        const o = (y * width + x) * 4;
        data[o] = (lut[o00]! * w00 + lut[o10]! * w10 + lut[o01]! * w01 + lut[o11]! * w11) * k;
        data[o + 1] = (lut[o00 + 1]! * w00 + lut[o10 + 1]! * w10 + lut[o01 + 1]! * w01 + lut[o11 + 1]! * w11) * k;
        data[o + 2] = (lut[o00 + 2]! * w00 + lut[o10 + 2]! * w10 + lut[o01 + 2]! * w01 + lut[o11 + 2]! * w11) * k;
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
        const terrain = map.terrainAtCell(row * map.grid.cols + col);
        paintPropsCell(ctx, c * ppc, r * ppc, ppc, ppc, terrain.id, col, row, detail);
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

/** Props-only terrain detail, kept separate from the pixel bake. */
function paintPropsCell(
  ctx: CanvasRenderingContext2D,
  px: number,
  py: number,
  w: number,
  h: number,
  terrainId: string,
  col: number,
  row: number,
  detail: number,
): void {
  if (terrainId === 'ocean' || terrainId === 'coast') return;
  if (minSide(w, h) < 26) return;
  const style = styleFor(terrainId);
  const n = hash2(col, row, 7);
  const n2 = hash2(col, row, 19);
  const stamps = Math.min(30, Math.round((minSide(w, h) / 3) ** 2 * 0.2));
  switch (terrainId) {
    case 'forest': {
      for (let i = 0; i < stamps; i++) {
        const hx = hash2(col * 31 + i, row * 17, 3);
        const hy = hash2(col * 7, row * 41 + i, 5);
        const r = Math.max(0.9, minSide(w, h) * (0.05 + hx * 0.045));
        const cx = px + hx * w;
        const cy = py + hy * h;
        ctx.fillStyle = style.dark;
        ctx.beginPath();
        ctx.arc(cx + r * 0.32, cy + r * 0.34, r, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = style.light;
        ctx.beginPath();
        ctx.arc(cx, cy, r * 0.84, 0, Math.PI * 2);
        ctx.fill();
      }
      break;
    }
    case 'mountain': {
      for (let i = 0; i < (detail > 0.55 ? 2 : 1); i++) {
        const hx = hash2(col * 13 + i, row * 29, 11);
        const hy = hash2(col * 5, row * 11 + i, 13);
        const cx = px + (0.2 + hx * 0.6) * w;
        const cy = py + (0.28 + hy * 0.5) * h;
        const size = minSide(w, h) * (0.26 + hx * 0.2);
        ctx.beginPath();
        ctx.moveTo(cx - size, cy + size * 0.62);
        ctx.lineTo(cx - size * 0.12, cy - size * 0.72);
        ctx.lineTo(cx + size * 0.9, cy + size * 0.62);
        ctx.closePath();
        ctx.fillStyle = style.dark;
        ctx.fill();
        ctx.beginPath();
        ctx.moveTo(cx - size * 0.12, cy - size * 0.72);
        ctx.lineTo(cx + size * 0.9, cy + size * 0.62);
        ctx.lineTo(cx + size * 0.1, cy + size * 0.18);
        ctx.closePath();
        ctx.fillStyle = style.light;
        ctx.fill();
        ctx.beginPath();
        ctx.moveTo(cx - size * 0.4, cy - size * 0.16);
        ctx.lineTo(cx - size * 0.12, cy - size * 0.72);
        ctx.lineTo(cx + size * 0.04, cy - size * 0.18);
        ctx.closePath();
        ctx.fillStyle = 'rgba(240,244,244,0.8)';
        ctx.fill();
      }
      break;
    }
    case 'desert': {
      ctx.strokeStyle = 'rgba(255, 244, 210, 0.14)';
      ctx.lineWidth = Math.max(0.8, minSide(w, h) * 0.03);
      for (let i = 0; i < 3; i++) {
        const hx = hash2(col * 23 + i, row * 31, 17);
        const hy = hash2(col * 3, row * 19 + i, 23);
        const y = py + (0.2 + hy * 0.6) * h;
        ctx.beginPath();
        ctx.moveTo(px + hx * w * 0.2, y);
        ctx.quadraticCurveTo(px + w * 0.5, y - h * 0.16, px + w * (0.8 + hx * 0.18), y + h * 0.04);
        ctx.stroke();
      }
      break;
    }
    case 'urban': {
      // Below tactical scale a cell is too small for a block plan: the flat
      // urban tone plus the city label reads better than a black slab.
      if (minSide(w, h) < 90) return;
      if (hash2(col, row, 53) < 0.16) return;
      // Continuous asphalt underneath, so the gaps read as streets rather than
      // as the cell boundary showing through.
      ctx.fillStyle = 'rgba(44, 50, 52, 0.45)';
      ctx.fillRect(px, py, w, h);
      const blocks = Math.max(3, Math.min(9, Math.round(w / 32)));
      const slotW = w / blocks;
      const slotH = h / blocks;
      ctx.globalAlpha = 0.5;
      for (let i = 0; i < blocks * blocks; i++) {
        const bx = i % blocks;
        const by = Math.floor(i / blocks);
        const hx = hash2(col * 11 + bx, row * 7 + by, 29);
        const x = px + bx * slotW;
        const y = py + by * slotH;
        const pad = minSide(slotW, slotH) * 0.08;
        const bw = slotW - pad * 2;
        const bh = slotH - pad * 2;
        if (hx < 0.12) {
          ctx.fillStyle = 'rgba(74, 94, 62, 0.55)';
          ctx.fillRect(x + pad, y + pad, bw, bh);
          continue;
        }
        const lift = 1 + hx * Math.min(2.4, w / 150);
        ctx.fillStyle = 'rgba(10, 14, 16, 0.22)';
        ctx.fillRect(x + pad + lift, y + pad + lift, bw, bh);
        ctx.fillStyle = style.dark;
        ctx.fillRect(x + pad, y + pad, bw, bh);
        ctx.fillStyle = style.light;
        ctx.fillRect(x + pad, y + pad, bw, Math.max(1, bh * 0.32));
      }
      ctx.globalAlpha = 1;
      break;
    }
    case 'swamp': {
      for (let i = 0; i < stamps / 3; i++) {
        const hx = hash2(col * 31 + i, row * 13, 37);
        const hy = hash2(col * 17, row * 43 + i, 41);
        ctx.fillStyle = 'rgba(30, 48, 44, 0.32)';
        ctx.beginPath();
        ctx.ellipse(px + hx * w, py + hy * h, w * 0.12, h * 0.08, hx * 3, 0, Math.PI * 2);
        ctx.fill();
      }
      break;
    }
    case 'tundra': {
      for (let i = 0; i < stamps / 3; i++) {
        const hx = hash2(col * 19 + i, row * 23, 43);
        const hy = hash2(col * 29, row * 7 + i, 47);
        ctx.fillStyle = `rgba(235, 242, 244, ${0.14 + hx * 0.26})`;
        ctx.fillRect(px + hx * w, py + hy * h, Math.max(1, w * 0.1), Math.max(1, h * 0.07));
      }
      break;
    }
    default: {
      for (let i = 0; i < stamps / 4; i++) {
        const hx = hash2(col * 37 + i, row * 29, 59);
        const hy = hash2(col * 11, row * 31 + i, 61);
        ctx.fillStyle = `rgba(150, 166, 104, ${0.1 + hx * 0.16})`;
        ctx.fillRect(px + hx * w, py + hy * h, Math.max(1, w * 0.08), Math.max(1, h * 0.08));
      }
      break;
    }
  }
  void n;
  void n2;
}

function minSide(w: number, h: number): number {
  return w < h ? w : h;
}
