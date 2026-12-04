import type { GameContext } from '../sim/context';
import type { GameDatabase } from '../data/database';
import type { AssetManager } from '../assets/assetRegistry';
import { Camera } from './camera';
import { cellCenterWorld, indexToGrid, latLonToWorld, worldToScreen, type ViewTransform } from '../geo/coords';
import type { VfxSystem } from '../vfx/vfx';
import { t } from '../i18n/i18n';
import { clamp } from '../core/util';
import type { UnitState } from '../world/state';
import { hash2, paintTerrainCell, styleFor } from './worldPainter';

export interface RenderLayers {
  terrain: boolean;
  political: boolean;
  borders: boolean;
  roads: boolean;
  cities: boolean;
  units: boolean;
  fog: boolean;
  contacts: boolean;
  supply: boolean;
  selection: boolean;
  grid: boolean;
}

export interface SelectionState {
  unitIds: number[];
  regionId: string | null;
  cityId: string | null;
  hoverUnitId: number | null;
}

export interface OrderPreview {
  kind: 'move' | 'attack' | 'capture' | 'patrol';
  x: number;
  y: number;
}

const CHUNK_CELLS = 16;
const MAX_CACHE = 220;

/**
 * Canvas 2D renderer. Terrain, borders and political wash are cached per chunk
 * and zoom bucket; units, cities, fog, order routes and VFX are drawn per frame.
 * Only visible chunks and entities are touched, so the world can stay large.
 */
export class Renderer {
  readonly camera: Camera;
  layers: RenderLayers = {
    terrain: true,
    political: true,
    borders: true,
    roads: true,
    cities: true,
    units: true,
    fog: true,
    contacts: true,
    supply: false,
    selection: true,
    grid: false,
  };

  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private db: GameDatabase;
  private assets: AssetManager;
  private chunkCache = new Map<string, HTMLCanvasElement>();
  private politicalVersion = 0;
  private colorByCountry = new Map<string, string>();
  private stats = { chunksDrawn: 0, cellsDrawn: 0, unitsDrawn: 0, cacheHits: 0, cacheMisses: 0 };
  private selectedUnits = new Set<number>();
  private preview: OrderPreview | null = null;
  private minimapBase: HTMLCanvasElement | null = null;
  private minimapKey = '';
  private fogCanvas: HTMLCanvasElement | null = null;

  constructor(canvas: HTMLCanvasElement, db: GameDatabase, assets: AssetManager, camera = new Camera()) {
    this.canvas = canvas;
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) throw new Error('renderer: 2D canvas context unavailable');
    this.ctx = ctx;
    this.db = db;
    this.assets = assets;
    this.camera = camera;
    for (const c of db.countries.all()) this.colorByCountry.set(c.id, c.color);
  }

  resize(width: number, height: number): void {
    const dpr = typeof window !== 'undefined' ? Math.min(2, window.devicePixelRatio || 1) : 1;
    this.canvas.width = Math.round(width * dpr);
    this.canvas.height = Math.round(height * dpr);
    this.canvas.style.width = `${width}px`;
    this.canvas.style.height = `${height}px`;
    this.camera.resize(width, height, dpr);
    this.minimapBase = null;
  }

  invalidatePolitical(): void {
    this.politicalVersion++;
    this.chunkCache.clear();
    this.minimapBase = null;
  }

  setOrderPreview(preview: OrderPreview | null): void {
    this.preview = preview;
  }

  countryColor(id: string | null | undefined): string {
    if (!id) return '#5b6152';
    return this.colorByCountry.get(id) ?? '#6a6f63';
  }

  render(game: GameContext, vfx: VfxSystem, selection: SelectionState, dtSeconds: number): void {
    const ctx = this.ctx;
    const view = this.camera.view();
    this.stats = { chunksDrawn: 0, cellsDrawn: 0, unitsDrawn: 0, cacheHits: 0, cacheMisses: 0 };
    this.selectedUnits = new Set(selection.unitIds);

    ctx.setTransform(view.dpr, 0, 0, view.dpr, 0, 0);
    ctx.fillStyle = '#061019';
    ctx.fillRect(0, 0, view.width, view.height);

    if (this.layers.terrain || this.layers.political) this.drawChunks(game, view);
    if (this.layers.supply) this.drawSupply(game, view);
    if (this.layers.roads) this.drawRoads(game, view);
    if (this.layers.cities) this.drawCities(game, view);
    if (this.layers.selection && selection.regionId) this.drawRegionHighlight(game, view, selection.regionId);
    if (this.layers.units) this.drawUnits(game, view, selection);
    this.drawOrderRoutes(game, view);
    if (this.layers.contacts) this.drawContacts(game, view);
    vfx.render(ctx, view);
    if (this.layers.fog) this.drawFog(game, view);
    if (this.layers.grid) this.drawGrid(game, view);
    void dtSeconds;
  }

  // ---- Terrain chunks ----

  private drawChunks(game: GameContext, view: ViewTransform): void {
    const map = this.db.map;
    const cellW = map.grid.cellWidthKm * view.scale;
    const cellH = map.grid.cellHeightKm * view.scale;
    if (cellW <= 0 || cellH <= 0) return;
    const minCol = Math.max(0, Math.floor(view.originX / map.grid.cellWidthKm));
    const maxCol = Math.min(map.grid.cols - 1, Math.ceil((view.originX + view.width / view.scale) / map.grid.cellWidthKm));
    const minRow = Math.max(0, Math.floor(view.originY / map.grid.cellHeightKm));
    const maxRow = Math.min(map.grid.rows - 1, Math.ceil((view.originY + view.height / view.scale) / map.grid.cellHeightKm));
    const detail = clamp((cellW - 3) / 46, 0, 1);
    const zoomKey = Math.round(view.scale * 400) / 400;
    const chunkCells = Math.max(1, Math.min(CHUNK_CELLS, Math.floor(760 / Math.max(1, cellW))));
    // Full-detail chunks at tactical zoom need fewer cells to stay bounded.
    const maxChunkPx = chunkCells * cellW;
    void maxChunkPx;

    for (let chunkRow = Math.floor(minRow / chunkCells); chunkRow <= Math.floor(maxRow / chunkCells); chunkRow++) {
      for (let chunkCol = Math.floor(minCol / chunkCells); chunkCol <= Math.floor(maxCol / chunkCells); chunkCol++) {
        const key = `${chunkCol},${chunkRow},${chunkCells},${zoomKey},${this.politicalVersion}`;
        let chunk = this.chunkCache.get(key);
        if (!chunk) {
          this.stats.cacheMisses++;
          chunk = this.buildChunk(game, chunkCol, chunkRow, cellW, cellH, chunkCells, detail);
          this.chunkCache.set(key, chunk);
          if (this.chunkCache.size > MAX_CACHE) {
            const first = this.chunkCache.keys().next().value;
            if (first) this.chunkCache.delete(first);
          }
        } else {
          this.stats.cacheHits++;
        }
        const worldX = chunkCol * chunkCells * map.grid.cellWidthKm;
        const worldY = chunkRow * chunkCells * map.grid.cellHeightKm;
        const p = worldToScreen({ x: worldX, y: worldY }, view);
        this.ctx.drawImage(chunk, Math.round(p.x), Math.round(p.y));
        this.stats.chunksDrawn++;
      }
    }
  }

  private buildChunk(
    game: GameContext,
    chunkCol: number,
    chunkRow: number,
    cellW: number,
    cellH: number,
    chunkCells: number,
    detail: number,
  ): HTMLCanvasElement {
    const map = this.db.map;
    const cols = Math.min(chunkCells, map.grid.cols - chunkCol * chunkCells);
    const rows = Math.min(chunkCells, map.grid.rows - chunkRow * chunkCells);
    const widthPx = Math.max(1, Math.ceil(cols * cellW));
    const heightPx = Math.max(1, Math.ceil(rows * cellH));
    const canvas = document.createElement('canvas');
    canvas.width = widthPx;
    canvas.height = heightPx;
    const ctx = canvas.getContext('2d');
    if (!ctx) return canvas;

    // Paint the biome and political fields on a one-pixel-per-cell buffer, then
    // upscale it smoothly. This is what removes the "grid of coloured squares"
    // look: ownership and biome transitions become organic gradients while the
    // detail stamps below stay crisp.
    // Sub-cell sampling with a noise warp: the simulation grid stays coarse, but
    // biome boundaries become organic curves instead of 167 km squares.
    const sub = cellW >= 36 ? 4 : cellW >= 16 ? 2 : 1;
    const base = document.createElement('canvas');
    base.width = cols * sub;
    base.height = rows * sub;
    const bctx = base.getContext('2d');
    if (!bctx) return canvas;
    const colourAt = (col: number, row: number): [number, number, number] => {
      const cc = Math.max(0, Math.min(map.grid.cols - 1, col));
      const rr = Math.max(0, Math.min(map.grid.rows - 1, row));
      const cell = rr * map.grid.cols + cc;
      const biome = styleFor(map.terrainAtCell(cell).id).base;
      let rgb = parseColour(biome);
      const regionIdx = map.regionIndexAtCell(cell);
      if (regionIdx >= 0 && this.layers.political) {
        const regionId = map.regionOrder[regionIdx];
        const region = regionId ? game.state.regions[regionId] : undefined;
        if (region) {
          const owner = parseColour(this.countryColor(region.controllerId));
          const k = region.contested ? 0.5 : 0.3;
          rgb = [
            rgb[0] * (1 - k) + owner[0] * k,
            rgb[1] * (1 - k) + owner[1] * k,
            rgb[2] * (1 - k) + owner[2] * k,
          ];
        }
      }
      return rgb;
    };
    for (let by = 0; by < rows * sub; by++) {
      for (let bx = 0; bx < cols * sub; bx++) {
        const u = bx / sub;
        const v = by / sub;
        const coarse = valueNoise(u * 0.6 + 31, v * 0.6 + 11, 19) - 0.5;
        const fineX = valueNoise(u * 2.1, v * 2.1, 17) - 0.5;
        const fineY = valueNoise(u * 2.1 + 7, v * 2.1 + 3, 23) - 0.5;
        const warpX = fineX * 1.8 + coarse * 1.25;
        const warpY = fineY * 1.8 + coarse * 1.25;
        const rgb = colourAt(
          chunkCol * chunkCells + Math.floor(u + warpX),
          chunkRow * chunkCells + Math.floor(v + warpY),
        );
        const grain = 0.9 + valueNoise(u * 5.3, v * 5.3, 29) * 0.2;
        const shade = 0.94 + valueNoise(u * 1.3 + 3, v * 1.3 + 5, 37) * 0.12;
        bctx.fillStyle = `rgb(${Math.round(rgb[0] * grain * shade)},${Math.round(rgb[1] * grain * shade)},${Math.round(rgb[2] * grain * shade)})`;
        bctx.fillRect(bx, by, 1, 1);
        this.stats.cellsDrawn++;
      }
    }
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(base, 0, 0, widthPx, heightPx);

    // Material detail: one continuous texture pattern per biome. The pattern is
    // anchored to world space and drawn at a constant screen density, so it
    // never stretches into giant bricks or repeats per cell.
    if (detail > 0.1) {
      const byBiome = new Map<string, Path2D>();
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          const terrainId = map.terrainAtCell((chunkRow * chunkCells + r) * map.grid.cols + (chunkCol * chunkCells + c)).id;
          let path = byBiome.get(terrainId);
          if (!path) {
            path = new Path2D();
            byBiome.set(terrainId, path);
          }
          path.rect(c * cellW, r * cellH, cellW + 0.6, cellH + 0.6);
        }
      }
      for (const [terrainId, path] of byBiome) {
        const texture = this.assets.image(`terrain.${terrainId}`);
        if (!texture) continue;
        const pattern = ctx.createPattern(texture, 'repeat');
        if (!pattern) continue;
        const tilePx = 110;
        const patternScale = tilePx / texture.width;
        const offsetX = -((chunkCol * chunkCells * cellW) % tilePx);
        const offsetY = -((chunkRow * chunkCells * cellH) % tilePx);
        if (typeof DOMMatrix !== 'undefined' && typeof pattern.setTransform === 'function') {
          pattern.setTransform(new DOMMatrix().translate(offsetX, offsetY).scale(patternScale));
        }
        ctx.save();
        ctx.clip(path);
        ctx.globalAlpha = terrainId === 'urban' ? 0.04 : 0.07 + detail * 0.06;
        ctx.fillStyle = pattern;
        ctx.fillRect(0, 0, widthPx, heightPx);
        ctx.restore();
      }
    }
    // Terrain props are painted with a transparent fill pass over the smoothed
    // base, so forest and mountain shapes read continuously across cells.
    const props = document.createElement('canvas');
    props.width = widthPx;
    props.height = heightPx;
    const pctx = props.getContext('2d');
    if (pctx) {
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          const col = chunkCol * chunkCells + c;
          const row = chunkRow * chunkCells + r;
          const terrain = map.terrainAtCell(row * map.grid.cols + col);
          paintTerrainCell(pctx, c * cellW, r * cellH, cellW, cellH, terrain.id, col, row, {
            detail,
            latFraction: row / map.grid.rows,
            coastal: false,
            propsOnly: true,
          });
        }
      }
      ctx.drawImage(props, 0, 0);
    }

    this.strokeCoastline(ctx, game, chunkCol, chunkRow, cellW, cellH, chunkCells, cols, rows, detail);
    if (this.layers.borders) this.strokeBorders(ctx, game, chunkCol, chunkRow, cellW, cellH, chunkCells, cols, rows, detail);
    return canvas;
  }

  /** Crisp shoreline along every land/water seam in this chunk. */
  private strokeCoastline(
    ctx: CanvasRenderingContext2D,
    game: GameContext,
    chunkCol: number,
    chunkRow: number,
    cellW: number,
    cellH: number,
    chunkCells: number,
    cols: number,
    rows: number,
    detail: number,
  ): void {
    if (detail < 0.08) return;
    const map = this.db.map;
    const isWater = (col: number, row: number): boolean => {
      if (col < 0 || row < 0 || col >= map.grid.cols || row >= map.grid.rows) return false;
      return map.isWaterCell(row * map.grid.cols + col);
    };
    const shore = new Path2D();
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const col = chunkCol * chunkCells + c;
        const row = chunkRow * chunkCells + r;
        if (!map.isLandCell(row * map.grid.cols + col)) continue;
        if (isWater(col - 1, row)) {
          shore.moveTo(c * cellW, r * cellH);
          shore.lineTo(c * cellW, (r + 1) * cellH);
        }
        if (isWater(col + 1, row)) {
          shore.moveTo((c + 1) * cellW, r * cellH);
          shore.lineTo((c + 1) * cellW, (r + 1) * cellH);
        }
        if (isWater(col, row - 1)) {
          shore.moveTo(c * cellW, r * cellH);
          shore.lineTo((c + 1) * cellW, r * cellH);
        }
        if (isWater(col, row + 1)) {
          shore.moveTo(c * cellW, (r + 1) * cellH);
          shore.lineTo((c + 1) * cellW, (r + 1) * cellH);
        }
      }
    }
    ctx.save();
    ctx.lineJoin = 'round';
    ctx.strokeStyle = 'rgba(220, 238, 242, 0.42)';
    ctx.lineWidth = Math.max(1.2, Math.min(6, cellW * 0.2));
    ctx.stroke(shore);
    ctx.strokeStyle = 'rgba(230, 250, 255, 0.28)';
    ctx.lineWidth = Math.max(0.8, Math.min(2.4, cellW * 0.06));
    ctx.stroke(shore);
    ctx.restore();
    void game;
  }

  private touchesWater(cell: number, cols: number, rows: number): boolean {
    const map = this.db.map;
    const col = cell % cols;
    const row = Math.floor(cell / cols);
    const neighbors = [
      [col - 1, row],
      [col + 1, row],
      [col, row - 1],
      [col, row + 1],
    ];
    for (const [c, r] of neighbors) {
      if (c < 0 || r < 0 || c >= cols || r >= rows) continue;
      if (map.isWaterCell(r * cols + c)) return true;
    }
    return false;
  }

  private strokeBorders(
    ctx: CanvasRenderingContext2D,
    game: GameContext,
    chunkCol: number,
    chunkRow: number,
    cellW: number,
    cellH: number,
    chunkCells: number,
    cols: number,
    rows: number,
    detail: number,
  ): void {
    const map = this.db.map;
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

    const national = new Path2D();
    const regional = new Path2D();
    for (let r = 0; r <= rows; r++) {
      for (let c = 0; c <= cols; c++) {
        const col = chunkCol * chunkCells + c;
        const row = chunkRow * chunkCells + r;
        // Vertical seam
        if (c < cols) {
          const a = regionAt(col - 1, row);
          const b = regionAt(col, row);
          if (a >= 0 && b >= 0 && a !== b) {
            const x = c * cellW;
            const different = controllerAt(col - 1, row) !== controllerAt(col, row);
            const path = different ? national : regional;
            path.moveTo(x, r * cellH);
            path.lineTo(x, (r + 1) * cellH);
          }
        }
        // Horizontal seam
        if (r < rows) {
          const a = regionAt(col, row - 1);
          const b = regionAt(col, row);
          if (a >= 0 && b >= 0 && a !== b) {
            const y = r * cellH;
            const different = controllerAt(col, row - 1) !== controllerAt(col, row);
            const path = different ? national : regional;
            path.moveTo(c * cellW, y);
            path.lineTo((c + 1) * cellW, y);
          }
        }
      }
    }

    if (detail > 0.06) {
      ctx.save();
      ctx.lineJoin = 'round';
      ctx.strokeStyle = 'rgba(8, 12, 16, 0.5)';
      ctx.lineWidth = Math.max(1, Math.min(3.4, cellW * 0.22));
      ctx.stroke(regional);
      ctx.restore();
    }
    // National borders: dark casing plus a warm highlight, like map ink.
    ctx.save();
    ctx.lineJoin = 'round';
    ctx.strokeStyle = 'rgba(6, 10, 14, 0.85)';
    ctx.lineWidth = Math.max(1.4, Math.min(5, cellW * 0.34));
    ctx.stroke(national);
    ctx.strokeStyle = 'rgba(226, 196, 128, 0.62)';
    ctx.lineWidth = Math.max(0.8, Math.min(2.2, cellW * 0.14));
    ctx.stroke(national);
    ctx.restore();
  }

  private drawGrid(game: GameContext, view: ViewTransform): void {
    const map = this.db.map;
    const cellW = map.grid.cellWidthKm * view.scale;
    if (cellW < 14) return;
    const ctx = this.ctx;
    const minCol = Math.floor(view.originX / map.grid.cellWidthKm);
    const maxCol = Math.ceil((view.originX + view.width / view.scale) / map.grid.cellWidthKm);
    const minRow = Math.floor(view.originY / map.grid.cellHeightKm);
    const maxRow = Math.ceil((view.originY + view.height / view.scale) / map.grid.cellHeightKm);
    ctx.strokeStyle = 'rgba(255,255,255,0.05)';
    ctx.lineWidth = 1;
    for (let col = minCol; col <= maxCol; col++) {
      const p = worldToScreen({ x: col * map.grid.cellWidthKm, y: 0 }, view);
      ctx.beginPath();
      ctx.moveTo(p.x, 0);
      ctx.lineTo(p.x, view.height);
      ctx.stroke();
    }
    for (let row = minRow; row <= maxRow; row++) {
      const p = worldToScreen({ x: 0, y: row * map.grid.cellHeightKm }, view);
      ctx.beginPath();
      ctx.moveTo(0, p.y);
      ctx.lineTo(view.width, p.y);
      ctx.stroke();
    }
    void game;
  }

  private drawSupply(game: GameContext, view: ViewTransform): void {
    const map = this.db.map;
    const cellW = map.grid.cellWidthKm * view.scale;
    const cellH = map.grid.cellHeightKm * view.scale;
    const ctx = this.ctx;
    const minCol = Math.max(0, Math.floor(view.originX / map.grid.cellWidthKm));
    const maxCol = Math.min(map.grid.cols - 1, Math.ceil((view.originX + view.width / view.scale) / map.grid.cellWidthKm));
    const minRow = Math.max(0, Math.floor(view.originY / map.grid.cellHeightKm));
    const maxRow = Math.min(map.grid.rows - 1, Math.ceil((view.originY + view.height / view.scale) / map.grid.cellHeightKm));
    for (let row = minRow; row <= maxRow; row++) {
      for (let col = minCol; col <= maxCol; col++) {
        const idx = map.regionIndexAtCell(row * map.grid.cols + col);
        if (idx < 0) continue;
        const regionId = map.regionOrder[idx];
        const region = regionId ? game.state.regions[regionId] : undefined;
        if (!region) continue;
        const s = clamp(region.supply, 0, 1);
        const p = worldToScreen({ x: col * map.grid.cellWidthKm, y: row * map.grid.cellHeightKm }, view);
        ctx.fillStyle = `rgba(${Math.round(214 - 170 * s)}, ${Math.round(70 + 150 * s)}, 82, 0.2)`;
        ctx.fillRect(p.x, p.y, Math.ceil(cellW) + 1, Math.ceil(cellH) + 1);
      }
    }
  }

  private drawRoads(game: GameContext, view: ViewTransform): void {
    const ctx = this.ctx;
    const zoom = this.camera.zoom;
    if (zoom < 0.05) return;
    ctx.save();
    ctx.lineCap = 'round';
    for (const link of this.db.roads) {
      const a = this.db.cities.tryGet(link.a);
      const b = this.db.cities.tryGet(link.b);
      if (!a || !b) continue;
      const pa = latLonToWorld({ lat: a.lat, lon: a.lon });
      const pb = latLonToWorld({ lat: b.lat, lon: b.lon });
      const sa = worldToScreen(pa, view);
      const sb = worldToScreen(pb, view);
      if (Math.max(sa.x, sb.x) < -40 || Math.min(sa.x, sb.x) > view.width + 40) continue;
      if (Math.max(sa.y, sb.y) < -40 || Math.min(sa.y, sb.y) > view.height + 40) continue;
      const major = link.type === 'rail';
      // A subtle mid-point bend stops highways reading as a wireframe.
      const mx = (sa.x + sb.x) / 2 + (hash2(a.lon * 10, b.lat * 10, 3) - 0.5) * 26;
      const my = (sa.y + sb.y) / 2 + (hash2(b.lon * 10, a.lat * 10, 5) - 0.5) * 26;
      ctx.lineCap = 'round';
      ctx.strokeStyle = major ? 'rgba(28, 32, 36, 0.75)' : 'rgba(24, 26, 28, 0.6)';
      ctx.lineWidth = Math.min(9, Math.max(1.4, zoom * 5.5));
      ctx.beginPath();
      ctx.moveTo(sa.x, sa.y);
      ctx.quadraticCurveTo(mx, my, sb.x, sb.y);
      ctx.stroke();
      ctx.strokeStyle = major ? 'rgba(214, 198, 158, 0.82)' : 'rgba(232, 220, 186, 0.7)';
      ctx.lineWidth = Math.min(4.2, Math.max(0.8, zoom * 2.4));
      if (major) ctx.setLineDash([10, 6]);
      ctx.beginPath();
      ctx.moveTo(sa.x, sa.y);
      ctx.quadraticCurveTo(mx, my, sb.x, sb.y);
      ctx.stroke();
      ctx.setLineDash([]);
    }
    ctx.restore();
    void game;
  }

  private drawFog(game: GameContext, view: ViewTransform): void {
    if (this.camera.zoom < 0.045) return;
    const map = this.db.map;
    const fog = game.state.fog.visibility;
    const ctx = this.ctx;
    const cellW = map.grid.cellWidthKm * view.scale;
    const cellH = map.grid.cellHeightKm * view.scale;
    const minCol = Math.max(0, Math.floor(view.originX / map.grid.cellWidthKm));
    const maxCol = Math.min(map.grid.cols - 1, Math.ceil((view.originX + view.width / view.scale) / map.grid.cellWidthKm));
    const minRow = Math.max(0, Math.floor(view.originY / map.grid.cellHeightKm));
    const maxRow = Math.min(map.grid.rows - 1, Math.ceil((view.originY + view.height / view.scale) / map.grid.cellHeightKm));
    const fw = maxCol - minCol + 1;
    const fh = maxRow - minRow + 1;
    if (fw <= 0 || fh <= 0) return;
    if (!this.fogCanvas || this.fogCanvas.width !== fw || this.fogCanvas.height !== fh) {
      this.fogCanvas = document.createElement('canvas');
      this.fogCanvas.width = fw;
      this.fogCanvas.height = fh;
    }
    const fctx = this.fogCanvas.getContext('2d');
    if (!fctx) return;
    const image = fctx.createImageData(fw, fh);
    for (let row = 0; row < fh; row++) {
      for (let col = 0; col < fw; col++) {
        const flag = fog[(row + minRow) * map.grid.cols + (col + minCol)] ?? 0;
        const o = (row * fw + col) * 4;
        if (flag === 2) continue;
        const alpha = flag === 1 ? 72 : 190;
        image.data[o] = 4;
        image.data[o + 1] = 12;
        image.data[o + 2] = 21;
        image.data[o + 3] = alpha;
      }
    }
    fctx.putImageData(image, 0, 0);
    const fogCanvas = this.fogCanvas;
    const origin = worldToScreen({ x: minCol * map.grid.cellWidthKm, y: minRow * map.grid.cellHeightKm }, view);
    const previous = ctx.imageSmoothingEnabled;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    // Blur the cell grid away so reconnaissance reads as a soft frontier.
    const previousFilter = ctx.filter;
    ctx.filter = `blur(${Math.max(2, Math.min(14, cellW * 0.55))}px)`;
    ctx.drawImage(fogCanvas, origin.x, origin.y, fw * cellW, fh * cellH);
    ctx.filter = previousFilter;
    ctx.imageSmoothingEnabled = previous;
  }

  // ---- Cities & infrastructure ----

  private drawCities(game: GameContext, view: ViewTransform): void {
    const ctx = this.ctx;
    const zoom = this.camera.zoom;
    const state = game.state;
    const player = state.playerCountryId;
    const tactical = zoom >= 0.62;
    const regional = zoom >= 0.14;

    for (const def of this.db.cities.all()) {
      const cell = this.db.cityCell.get(def.id);
      if (cell === undefined) continue;
      const pos = cellCenterWorld(cell, this.db.map.grid);
      const p = worldToScreen(pos, view);
      if (p.x < -60 || p.y < -60 || p.x > view.width + 60 || p.y > view.height + 60) continue;
      if (def.tier === 'small' && !regional) continue;
      if (def.tier === 'medium' && !regional) continue;
      if (def.tier === 'major' && !regional) continue;
      const city = state.cities[def.id];
      const ownerId = city?.ownerId ?? def.countryId;
      const color = this.countryColor(ownerId);
      const visible = ownerId === player || game.state.fog.visibility[cell] === 2;
      if (!visible) continue;
      const label = t(def.nameKey);
      const isCapital = def.tier === 'capital';

      if (tactical) {
        this.drawCityBuildings(game, def.id, p.x, p.y, zoom, color);
      } else if (regional) {
        this.drawCityCluster(p.x, p.y, zoom, def.tier, color, isCapital);
      } else {
        // Strategic marker: small pin, readable at world scale.
        const r = isCapital ? 4.2 : 3;
        ctx.beginPath();
        ctx.arc(p.x, p.y, r + 2, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(4, 8, 12, 0.7)';
        ctx.fill();
        ctx.beginPath();
        ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
        ctx.fillStyle = isCapital ? '#f2dda0' : '#e7e9ee';
        ctx.fill();
        ctx.beginPath();
        ctx.arc(p.x, p.y, r * 0.42, 0, Math.PI * 2);
        ctx.fillStyle = color;
        ctx.fill();
      }

      if (regional || isCapital || def.tier === 'major') {
        const fontPx = tactical ? 12.5 : zoom > 0.3 ? 11.5 : 10;
        ctx.font = `${isCapital ? '700 ' : '600 '}${fontPx}px "Rajdhani", "Segoe UI", system-ui, sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        const cityScale = clamp(zoom / 1.1, 0.55, 3.2);
        const y = p.y - (tactical ? 66 * cityScale + 16 : 12);
        ctx.fillStyle = 'rgba(3, 8, 14, 0.72)';
        const width = ctx.measureText(label).width + 12;
        ctx.beginPath();
        ctx.roundRect(p.x - width / 2, y - fontPx * 0.72, width, fontPx * 1.44, 3);
        ctx.fill();
        ctx.fillStyle = isCapital ? '#ffe9b0' : '#eef2f6';
        ctx.fillText(label, p.x, y);
        if (isCapital) {
          ctx.fillStyle = '#f2c14e';
          ctx.beginPath();
          ctx.moveTo(p.x + width / 2 - 8, y - 4);
          ctx.lineTo(p.x + width / 2 - 4.5, y);
          ctx.lineTo(p.x + width / 2 - 8, y + 4);
          ctx.closePath();
          ctx.fill();
        }
      }

      if (city && city.queue.length > 0 && regional) {
        // Production activity ring above the city.
        ctx.strokeStyle = 'rgba(127, 214, 255, 0.85)';
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.arc(p.x, p.y, 11, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * 0.65);
        ctx.stroke();
      }
    }
  }

  private drawCityCluster(x: number, y: number, zoom: number, tier: string, color: string, isCapital: boolean): void {
    const ctx = this.ctx;
    const scale = clamp(zoom / 0.3, 0.65, 1.7);
    const blocks = tier === 'capital' ? 9 : tier === 'major' ? 7 : tier === 'medium' ? 5 : 3;
    const size = (tier === 'capital' ? 16 : 11) * scale;
    ctx.save();
    ctx.translate(x, y);
    // Urban footprint
    ctx.fillStyle = 'rgba(30, 34, 32, 0.45)';
    ctx.beginPath();
    ctx.ellipse(0, 0, size * 1.35, size * 1.05, 0, 0, Math.PI * 2);
    ctx.fill();
    for (let i = 0; i < blocks; i++) {
      const a = hash2(i, tier.length, 71) * Math.PI * 2;
      const d = hash2(i, 3, 73) * size;
      const w = 2 + hash2(i, 5, 77) * size * 0.4;
      const h = 2 + hash2(i, 7, 79) * size * 0.4;
      const bx = Math.cos(a) * d;
      const by = Math.sin(a) * d;
      ctx.fillStyle = 'rgba(20, 24, 26, 0.55)';
      ctx.fillRect(bx + 1, by + 1.4, w, h);
      ctx.fillStyle = i % 3 === 0 ? '#c9c3b2' : '#a9a496';
      ctx.fillRect(bx, by, w, h);
    }
    // Faction crest
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(0, 0, isCapital ? 3.4 : 2.6, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = isCapital ? '#ffe6a6' : 'rgba(240,244,248,0.8)';
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.restore();
  }

  private drawCityBuildings(
    game: GameContext,
    cityId: string,
    x: number,
    y: number,
    zoom: number,
    factionColor: string,
  ): void {
    const ctx = this.ctx;
    const cityDef = this.db.cities.tryGet(cityId);
    if (!cityDef) return;
    const scale = clamp(zoom / 1.1, 0.55, 3.2);
    const buildings = game.state.buildings.filter((b) => b.cityId === cityId);
    // Ground plate: a faint urban apron and a street grid, not a grey blob.
    ctx.save();
    ctx.translate(x, y);
    ctx.fillStyle = 'rgba(48, 52, 46, 0.14)';
    ctx.beginPath();
    ctx.ellipse(0, 0, 92 * scale, 74 * scale, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = 'rgba(226, 214, 178, 0.2)';
    ctx.lineWidth = Math.max(1, 1.6 * scale);
    for (let i = -2; i <= 2; i++) {
      const p = i * 26 * scale;
      ctx.beginPath();
      ctx.moveTo(p, -74 * scale);
      ctx.lineTo(p, 74 * scale);
      ctx.moveTo(-92 * scale, p);
      ctx.lineTo(92 * scale, p);
      ctx.stroke();
    }

    const drawBuilding = (defId: string, bx: number, by: number, size: number, key: number): void => {
      const def = this.db.buildings.tryGet(defId);
      if (!def) return;
      const img = this.assets.image(def.visualAssetId);
      ctx.fillStyle = 'rgba(6, 10, 12, 0.38)';
      ctx.beginPath();
      ctx.ellipse(bx + size * 0.14, by + size * 0.18, size * 0.5, size * 0.36, 0, 0, Math.PI * 2);
      ctx.fill();
      if (img) {
        ctx.drawImage(img, bx - size / 2, by - size / 2, size, size);
      } else {
        ctx.fillStyle = '#8d8676';
        ctx.fillRect(bx - size / 2, by - size / 2, size, size);
        ctx.fillStyle = '#b8b09c';
        ctx.fillRect(bx - size / 2, by - size / 2, size, size * 0.4);
        ctx.strokeStyle = 'rgba(16,20,22,0.7)';
        ctx.lineWidth = 1;
        ctx.strokeRect(bx - size / 2, by - size / 2, size, size);
      }
      void key;
    };

    // Real buildings, laid out on a jittered grid so the city has structure.
    const perRow = Math.max(1, Math.ceil(Math.sqrt(buildings.length)));
    const spacing = 36 * scale;
    const startX = -((perRow - 1) * spacing) / 2;
    const startY = -((perRow - 1) * spacing) / 2;
    buildings.forEach((building, index) => {
      const def = this.db.buildings.tryGet(building.defId);
      if (!def) return;
      const col = index % perRow;
      const row = Math.floor(index / perRow);
      const jx = (hash2(index, cityDef.lat * 100, 83) - 0.5) * 7 * scale;
      const jy = (hash2(index, 13, 89) - 0.5) * 7 * scale;
      const bx = startX + col * spacing + jx;
      const by = startY + row * spacing + jy;
      const size = (def.id.includes('airbase') || def.id.includes('factory') ? 36 : 26) * scale;
      drawBuilding(building.defId, bx, by, size, index);
      if (building.constructionHoursLeft > 0) {
        ctx.fillStyle = 'rgba(127, 214, 255, 0.45)';
        ctx.fillRect(bx - size / 2, by - size / 2, size, size);
      }
    });
    // Civilian fabric around the military core, so cities read as cities.
    const extra = Math.min(26, 12 + buildings.length);
    for (let i = 0; i < extra; i++) {
      const a = hash2(i, 41, 97) * Math.PI * 2;
      const r = (72 + hash2(i, 23, 101) * 54) * scale;
      const bx = Math.cos(a) * r;
      const by = Math.sin(a) * r * 0.78;
      const size = (8 + hash2(i, 31, 103) * 7) * scale;
      ctx.fillStyle = 'rgba(6, 10, 12, 0.32)';
      ctx.fillRect(bx - size / 2 + 1.5, by - size / 2 + 2, size, size);
      ctx.fillStyle = hash2(i, 5, 107) > 0.6 ? '#a8a394' : '#8f8b7e';
      ctx.fillRect(bx - size / 2, by - size / 2, size, size);
      ctx.fillStyle = 'rgba(230, 226, 210, 0.5)';
      ctx.fillRect(bx - size / 2, by - size / 2, size, Math.max(1, size * 0.3));
    }
    // Command crest over the city.
    ctx.fillStyle = factionColor;
    ctx.beginPath();
    ctx.arc(0, -84 * scale, 5 * scale, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#f4e2a1';
    ctx.lineWidth = Math.max(1, scale);
    ctx.stroke();
    ctx.restore();
  }

  // ---- Units ----

  private unitSize(unit: UnitState, zoom: number): number {
    const def = this.db.units.get(unit.defId);
    const scale = clamp(zoom / 0.2, 0.6, 2.6);
    switch (def.category) {
      case 'air':
        return 7.5 * scale;
      case 'naval':
        return 8.5 * scale;
      case 'airDefense':
        return 6 * scale;
      default:
        return 6.5 * scale;
    }
  }

  private drawUnits(game: GameContext, view: ViewTransform, selection: SelectionState): void {
    const ctx = this.ctx;
    const state = game.state;
    const zoom = this.camera.zoom;
    const player = state.playerCountryId;
    const contacts = new Map<number, { x: number; y: number }>();
    for (const c of state.fog.contacts) contacts.set(c.unitId, c);

    for (const unit of state.units) {
      if (unit.status === 'destroyed') continue;
      const isOwn = unit.ownerId === player;
      const contact = contacts.get(unit.id);
      if (!isOwn && !contact) continue;
      const x = isOwn ? unit.x : contact!.x;
      const y = isOwn ? unit.y : contact!.y;
      const p = worldToScreen({ x, y }, view);
      if (p.x < -30 || p.y < -30 || p.x > view.width + 30 || p.y > view.height + 30) continue;
      const selected = this.selectedUnits.has(unit.id);
      const hovered = selection.hoverUnitId === unit.id;
      this.drawUnitMarker(game, unit, p.x, p.y, this.unitSize(unit, zoom), this.countryColor(unit.ownerId), selected, hovered, isOwn, zoom);
      this.stats.unitsDrawn++;
    }
  }

  private drawUnitMarker(
    game: GameContext,
    unit: UnitState,
    x: number,
    y: number,
    size: number,
    color: string,
    selected: boolean,
    hovered: boolean,
    isOwn: boolean,
    zoom: number,
  ): void {
    const ctx = this.ctx;
    const def = this.db.units.get(unit.defId);
    const asset = this.assets.image(def.visualAssetId);
    const air = def.domain === 'air';
    const sea = def.domain === 'sea';

    ctx.save();
    ctx.translate(x, y);

    // Contact shadow / naval wake.
    ctx.fillStyle = sea ? 'rgba(6, 20, 28, 0.35)' : 'rgba(6, 10, 12, 0.4)';
    ctx.beginPath();
    ctx.ellipse(size * 0.28, size * 0.4, size * 1.05, size * 0.55, 0, 0, Math.PI * 2);
    ctx.fill();
    if (sea && (unit.moving || unit.status === 'moving')) {
      ctx.strokeStyle = 'rgba(214, 240, 248, 0.35)';
      ctx.lineWidth = Math.max(1, size * 0.12);
      for (let i = 1; i <= 3; i++) {
        ctx.beginPath();
        ctx.ellipse(-size * i * 0.9, 0, size * (0.5 + i * 0.2), size * 0.4, 0, 0.2, Math.PI - 0.2);
        ctx.stroke();
      }
    }

    if (selected) {
      ctx.strokeStyle = '#8be9ff';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.arc(0, 0, size + 4, 0, Math.PI * 2);
      ctx.stroke();
      // Corner brackets
      const r = size + 7;
      ctx.lineWidth = 2;
      for (let i = 0; i < 4; i++) {
        const a = (Math.PI / 2) * i + Math.PI / 4;
        ctx.beginPath();
        ctx.arc(0, 0, r, a - 0.16, a + 0.16);
        ctx.stroke();
      }
    } else if (hovered) {
      ctx.strokeStyle = 'rgba(255,255,255,0.55)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(0, 0, size + 3, 0, Math.PI * 2);
      ctx.stroke();
    }

    if (asset) {
      const w = size * 3.1;
      const h = size * 3.1;
      ctx.globalAlpha = air ? 0.96 : 1;
      ctx.drawImage(asset, -w / 2, -h / 2, w, h);
      ctx.globalAlpha = 1;
    } else if (def.domain === 'air') {
      ctx.beginPath();
      ctx.moveTo(size, 0);
      ctx.lineTo(-size * 0.7, size * 0.72);
      ctx.lineTo(-size * 0.35, 0);
      ctx.lineTo(-size * 0.7, -size * 0.72);
      ctx.closePath();
      ctx.fillStyle = color;
      ctx.fill();
      ctx.strokeStyle = '#0a1018';
      ctx.lineWidth = 1;
      ctx.stroke();
    } else if (def.category === 'airDefense') {
      ctx.beginPath();
      for (let i = 0; i < 6; i++) {
        const a = (Math.PI / 3) * i;
        const px = Math.cos(a) * size * 0.8;
        const py = Math.sin(a) * size * 0.8;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
      ctx.fillStyle = color;
      ctx.fill();
      ctx.strokeStyle = '#0a1018';
      ctx.stroke();
    } else {
      const w = sea ? size * 2 : size * 1.3;
      const h = sea ? size * 0.8 : size * 1.3;
      ctx.fillStyle = color;
      ctx.strokeStyle = '#0a1018';
      ctx.lineWidth = 1;
      ctx.fillRect(-w / 2, -h / 2, w, h);
      ctx.strokeRect(-w / 2, -h / 2, w, h);
      // Turret marker reads as a vehicle at a glance.
      ctx.fillStyle = 'rgba(12,16,18,0.8)';
      ctx.beginPath();
      ctx.arc(0, 0, size * 0.3, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = isOwn ? 'rgba(240,244,248,0.9)' : 'rgba(255,210,210,0.9)';
      ctx.fillRect(size * 0.1, -size * 0.08, size * 0.7, size * 0.16);
    }

    // Faction tab under the icon.
    ctx.fillStyle = color;
    ctx.fillRect(-size * 0.55, size * 0.85, size * 1.1, Math.max(1.4, size * 0.16));
    ctx.restore();

    if ((selected || unit.hp < unit.maxHp) && zoom > 0.09) {
      const w = Math.max(16, size * 2.4);
      const ratio = clamp(unit.hp / unit.maxHp, 0, 1);
      ctx.fillStyle = 'rgba(0,0,0,0.65)';
      ctx.fillRect(x - w / 2, y - size - 8, w, 3.2);
      ctx.fillStyle = ratio > 0.6 ? '#7bd88f' : ratio > 0.3 ? '#e8c15a' : '#e06666';
      ctx.fillRect(x - w / 2, y - size - 8, w * ratio, 3.2);
      if (selected) {
        ctx.fillStyle = 'rgba(0,0,0,0.6)';
        ctx.fillRect(x - w / 2, y - size - 4, w, 2.4);
        ctx.fillStyle = 'rgba(140, 220, 255, 0.9)';
        ctx.fillRect(x - w / 2, y - size - 4, w * clamp(unit.fuel / unit.maxFuel, 0, 1), 2.4);
      }
    }
    void game;
    void air;
  }

  /** Scenario-like order routes for the current selection. */
  private drawOrderRoutes(game: GameContext, view: ViewTransform): void {
    if (this.selectedUnits.size === 0) return;
    const ctx = this.ctx;
    ctx.save();
    ctx.setLineDash([6, 6]);
    ctx.lineWidth = 1.4;
    for (const id of this.selectedUnits) {
      const unit = game.state.units.find((u) => u.id === id);
      if (!unit || !unit.order) continue;
      const order = unit.order;
      if (order.x === undefined || order.y === undefined) {
        if (order.type === 'attack' && order.targetId !== undefined) {
          const target = game.state.units.find((u) => u.id === order.targetId);
          if (!target) continue;
          this.strokeRoute(ctx, unit, target.x, target.y, view, 'rgba(255, 120, 110, 0.75)');
        }
        continue;
      }
      const color = order.type === 'attack' ? 'rgba(255, 120, 110, 0.78)' : order.type === 'capture' ? 'rgba(255, 206, 120, 0.75)' : 'rgba(140, 226, 255, 0.72)';
      this.strokeRoute(ctx, unit, order.x, order.y, view, color);
    }
    ctx.restore();
    if (this.preview) {
      const p = worldToScreen({ x: this.preview.x, y: this.preview.y }, view);
      ctx.save();
      ctx.strokeStyle = this.preview.kind === 'attack' ? '#ff8577' : '#8be9ff';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.arc(p.x, p.y, 13, 0, Math.PI * 2);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(p.x - 6, p.y);
      ctx.lineTo(p.x + 6, p.y);
      ctx.moveTo(p.x, p.y - 6);
      ctx.lineTo(p.x, p.y + 6);
      ctx.stroke();
      ctx.restore();
    }
  }

  private strokeRoute(
    ctx: CanvasRenderingContext2D,
    unit: UnitState,
    tx: number,
    ty: number,
    view: ViewTransform,
    color: string,
  ): void {
    const a = worldToScreen({ x: unit.x, y: unit.y }, view);
    const b = worldToScreen({ x: tx, y: ty }, view);
    const mx = (a.x + b.x) / 2;
    const my = (a.y + b.y) / 2 - Math.min(30, Math.hypot(b.x - a.x, b.y - a.y) * 0.12);
    ctx.strokeStyle = color;
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.quadraticCurveTo(mx, my, b.x, b.y);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.font = '600 10px system-ui, sans-serif';
    ctx.fillStyle = color;
    ctx.textAlign = 'center';
    ctx.fillText(`${Math.round(Math.hypot(tx - unit.x, ty - unit.y))} km`, b.x, b.y - 16);
    ctx.setLineDash([6, 6]);
  }

  private drawContacts(game: GameContext, view: ViewTransform): void {
    const ctx = this.ctx;
    for (const contact of game.state.fog.contacts) {
      const unit = game.state.units.find((u) => u.id === contact.unitId);
      if (unit && unit.ownerId === game.state.playerCountryId) continue;
      const fresh = game.state.clock.tick - contact.tick < 60;
      if (!fresh) continue;
      const p = worldToScreen({ x: contact.x, y: contact.y }, view);
      if (p.x < 0 || p.y < 0 || p.x > view.width || p.y > view.height) continue;
      ctx.strokeStyle = '#ff9d5c';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.arc(p.x, p.y, 7, 0, Math.PI * 2);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(p.x - 4, p.y - 4);
      ctx.lineTo(p.x + 4, p.y + 4);
      ctx.stroke();
    }
  }

  private drawRegionHighlight(game: GameContext, view: ViewTransform, regionId: string): void {
    const idx = this.db.regionIndex.get(regionId);
    if (idx === undefined) return;
    const cells = this.db.regionCells[idx] ?? [];
    const ctx = this.ctx;
    const map = this.db.map;
    const cellW = map.grid.cellWidthKm * view.scale;
    const cellH = map.grid.cellHeightKm * view.scale;
    ctx.fillStyle = 'rgba(127, 227, 255, 0.12)';
    ctx.strokeStyle = 'rgba(127, 227, 255, 0.45)';
    ctx.lineWidth = 1;
    for (const cell of cells) {
      const g = indexToGrid(cell, map.grid);
      const p = worldToScreen({ x: g.col * map.grid.cellWidthKm, y: g.row * map.grid.cellHeightKm }, view);
      if (p.x + cellW < 0 || p.y + cellH < 0 || p.x > view.width || p.y > view.height) continue;
      ctx.fillRect(p.x, p.y, cellW + 0.5, cellH + 0.5);
    }
    void game;
  }

  /** Hit-testing: nearest unit to a screen point (own units or known contacts). */
  unitAtScreen(game: GameContext, x: number, y: number, radius = 20): UnitState | null {
    let best: UnitState | null = null;
    let bestD = radius;
    const contacts = new Map(game.state.fog.contacts.map((c) => [c.unitId, c]));
    for (const unit of game.state.units) {
      if (unit.status === 'destroyed') continue;
      const own = unit.ownerId === game.state.playerCountryId;
      const c = contacts.get(unit.id);
      if (!own && !c) continue;
      const p = this.camera.worldToScreen({ x: own ? unit.x : c!.x, y: own ? unit.y : c!.y });
      const d = Math.hypot(p.x - x, p.y - y);
      if (d < bestD) {
        bestD = d;
        best = unit;
      }
    }
    return best;
  }

  // ---- Minimap ----

  private buildMinimapBase(game: GameContext, width: number, height: number): HTMLCanvasElement {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return canvas;
    const map = this.db.map;
    const cw = width / map.grid.cols;
    const ch = height / map.grid.rows;
    for (let row = 0; row < map.grid.rows; row++) {
      for (let col = 0; col < map.grid.cols; col++) {
        const cell = row * map.grid.cols + col;
        const terrain = map.terrainAtCell(cell);
        const style = styleFor(terrain.id);
        ctx.fillStyle = style.base;
        ctx.fillRect(col * cw, row * ch, Math.ceil(cw) + 0.4, Math.ceil(ch) + 0.4);
        if (!terrain.passableLand) continue;
        const idx = map.regionIndexAtCell(cell);
        if (idx < 0) continue;
        const regionId = map.regionOrder[idx];
        const region = regionId ? game.state.regions[regionId] : undefined;
        if (!region) continue;
        ctx.globalAlpha = 0.62;
        ctx.fillStyle = this.countryColor(region.controllerId);
        ctx.fillRect(col * cw, row * ch, Math.ceil(cw) + 0.4, Math.ceil(ch) + 0.4);
        ctx.globalAlpha = 1;
      }
    }
    return canvas;
  }

  /** Render the RTS minimap: geography, ownership, cities, units, fog, camera. */
  renderMinimap(canvas: HTMLCanvasElement, game: GameContext): void {
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const w = canvas.width;
    const h = canvas.height;
    const key = `${w}x${h}:${this.politicalVersion}`;
    if (!this.minimapBase || this.minimapKey !== key) {
      this.minimapBase = this.buildMinimapBase(game, w, h);
      this.minimapKey = key;
    }
    ctx.clearRect(0, 0, w, h);
    ctx.drawImage(this.minimapBase, 0, 0);

    const map = this.db.map;
    const sx = w / map.grid.cols;
    const sy = h / map.grid.rows;
    // Fog
    const fog = game.state.fog.visibility;
    ctx.fillStyle = 'rgba(2, 6, 12, 0.44)';
    for (let row = 0; row < map.grid.rows; row++) {
      for (let col = 0; col < map.grid.cols; col++) {
        if ((fog[row * map.grid.cols + col] ?? 0) === 2) continue;
        ctx.fillRect(col * sx, row * sy, Math.ceil(sx) + 0.4, Math.ceil(sy) + 0.4);
      }
    }
    // Cities
    for (const def of this.db.cities.all()) {
      if (def.tier === 'small') continue;
      const cell = this.db.cityCell.get(def.id);
      if (cell === undefined) continue;
      const g = indexToGrid(cell, map.grid);
      ctx.fillStyle = def.tier === 'capital' ? '#ffe6a2' : '#dfe4ea';
      const r = def.tier === 'capital' ? 2 : 1.2;
      ctx.fillRect(g.col * sx - r / 2, g.row * sy - r / 2, r, r);
    }
    // Units
    for (const unit of game.state.units) {
      if (unit.status === 'destroyed') continue;
      const own = unit.ownerId === game.state.playerCountryId;
      if (!own) continue;
      const p = this.camera.worldToScreen({ x: unit.x, y: unit.y });
      void p;
      const gx = (unit.x / 40075.016686) * w;
      const gy = (unit.y / 20037.508343) * h;
      ctx.fillStyle = '#8be9ff';
      ctx.fillRect(gx - 1, gy - 1, 2, 2);
    }
    // Camera rectangle
    const v = this.camera.view();
    const x = (v.originX / 40075.016686) * w;
    const y = (v.originY / 20037.508343) * h;
    const vw = (v.width / v.scale / 40075.016686) * w;
    const vh = (v.height / v.scale / 20037.508343) * h;
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.92)';
    ctx.lineWidth = 1.4;
    ctx.strokeRect(clamp(x, 0, w), clamp(y, 0, h), Math.max(4, vw), Math.max(4, vh));
    ctx.strokeStyle = 'rgba(0,0,0,0.5)';
    ctx.lineWidth = 2;
    ctx.strokeRect(clamp(x, 0, w) - 1, clamp(y, 0, h) - 1, Math.max(4, vw) + 2, Math.max(4, vh) + 2);
  }

  minimapClick(canvas: HTMLCanvasElement, x: number, y: number): { x: number; y: number } {
    const rect = canvas.getBoundingClientRect();
    const nx = (x - rect.left) / rect.width;
    const ny = (y - rect.top) / rect.height;
    return { x: nx * 40075.016686, y: ny * 20037.508343 };
  }

  get renderStats(): typeof this.stats {
    return this.stats;
  }

  get cachedChunks(): number {
    return this.chunkCache.size;
  }
}

/** Smooth deterministic value noise, used for sub-cell terrain warping. */
function valueNoise(x: number, y: number, seed: number): number {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const xf = x - xi;
  const yf = y - yi;
  const smooth = (t: number): number => t * t * (3 - 2 * t);
  const u = smooth(xf);
  const v = smooth(yf);
  const a = hash2(xi, yi, seed);
  const b = hash2(xi + 1, yi, seed);
  const c = hash2(xi, yi + 1, seed);
  const d = hash2(xi + 1, yi + 1, seed);
  return (a * (1 - u) + b * u) * (1 - v) + (c * (1 - u) + d * u) * v;
}

const COLOUR_CACHE = new Map<string, [number, number, number]>();

function parseColour(value: string): [number, number, number] {
  const cached = COLOUR_CACHE.get(value);
  if (cached) return cached;
  let out: [number, number, number] = [110, 120, 95];
  const hex = value.trim();
  if (hex.startsWith('#')) {
    const h = hex.slice(1);
    const full = h.length === 3 ? h.split('').map((c) => c + c).join('') : h;
    const n = Number.parseInt(full.slice(0, 6), 16);
    if (!Number.isNaN(n)) out = [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }
  COLOUR_CACHE.set(value, out);
  return out;
}

/** Paint a campaign backdrop (main menu / loading) with real world geography. */
export function paintCampaignBackdrop(
  canvas: HTMLCanvasElement,
  db: GameDatabase,
  options: { width: number; height: number; detail?: number } = { width: 1, height: 1 },
): void {
  canvas.width = Math.max(1, Math.round(options.width));
  canvas.height = Math.max(1, Math.round(options.height));
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const map = db.map;
  const gradient = ctx.createLinearGradient(0, 0, 0, canvas.height);
  gradient.addColorStop(0, '#061019');
  gradient.addColorStop(0.5, '#0a1a26');
  gradient.addColorStop(1, '#04090e');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  const cols = map.grid.cols;
  const rows = map.grid.rows;
  const cw = canvas.width / cols;
  const ch = canvas.height / rows;

  // Faction ownership per cell, resolved once.
  const owner = new Array<string | null>(cols * rows).fill(null);
  for (const country of db.countries.all()) {
    const regions = db.countryRegions[db.countryIndex.get(country.id) ?? -1] ?? [];
    for (const regionId of regions) {
      const idx = db.regionIndex.get(regionId);
      if (idx === undefined) continue;
      for (const cell of db.regionCells[idx] ?? []) owner[cell] = country.color;
    }
  }

  // Low-resolution biome field, upscaled smoothly: continents look painted
  // rather than pixelated at menu size.
  const small = document.createElement('canvas');
  small.width = cols;
  small.height = rows;
  const sctx = small.getContext('2d');
  if (sctx) {
    for (let row = 0; row < rows; row++) {
      for (let col = 0; col < cols; col++) {
        const cell = row * cols + col;
        const base = parseColour(styleFor(map.terrainAtCell(cell).id).base);
        const tint = owner[cell] ? parseColour(owner[cell]!) : null;
        const k = tint ? 0.28 : 0;
        sctx.fillStyle = `rgb(${Math.round(base[0] * (1 - k) + (tint?.[0] ?? 0) * k)},${Math.round(base[1] * (1 - k) + (tint?.[1] ?? 0) * k)},${Math.round(base[2] * (1 - k) + (tint?.[2] ?? 0) * k)})`;
        sctx.fillRect(col, row, 1, 1);
      }
    }
    // Shoreline at cell resolution, then a single soft upscale.
    const shore = new Path2D();
    for (let row = 0; row < rows; row++) {
      for (let col = 0; col < cols; col++) {
        if (!map.isLandCell(row * cols + col)) continue;
        if (col > 0 && map.isWaterCell(row * cols + col - 1)) {
          shore.moveTo(col, row);
          shore.lineTo(col, row + 1);
        }
        if (col < cols - 1 && map.isWaterCell(row * cols + col + 1)) {
          shore.moveTo(col + 1, row);
          shore.lineTo(col + 1, row + 1);
        }
        if (row > 0 && map.isWaterCell((row - 1) * cols + col)) {
          shore.moveTo(col, row);
          shore.lineTo(col + 1, row);
        }
        if (row < rows - 1 && map.isWaterCell((row + 1) * cols + col)) {
          shore.moveTo(col, row + 1);
          shore.lineTo(col + 1, row + 1);
        }
      }
    }
    sctx.lineJoin = 'round';
    sctx.strokeStyle = 'rgba(198, 226, 234, 0.55)';
    sctx.lineWidth = 1;
    sctx.stroke(shore);

    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    const previousFilter = ctx.filter;
    ctx.filter = 'blur(2.2px) saturate(1.05)';
    ctx.drawImage(small, 0, 0, canvas.width, canvas.height);
    ctx.filter = previousFilter;
  }
}

export { latLonToWorld };
