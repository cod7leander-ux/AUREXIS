import type { GameContext } from '../sim/context';
import type { GameDatabase } from '../data/database';
import type { AssetManager } from '../assets/assetRegistry';
import { Camera } from './camera';
import { cellCenterWorld, indexToGrid, worldToScreen, type ViewTransform } from '../geo/coords';
import type { VfxSystem } from '../vfx/vfx';
import { t } from '../i18n/i18n';
import { clamp } from '../core/util';
import type { UnitState } from '../world/state';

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

const CHUNK_CELLS = 16;
const MAX_CACHE = 160;

/**
 * Canvas 2D renderer: terrain/politics/borders/roads are cached per chunk and
 * zoom bucket; units, fog, selections and VFX are drawn per frame. Only visible
 * chunks/cells/entities are touched. Layer visibility and zoom-band LOD are
 * data-driven through `layers` and `camera.band`.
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
  }

  invalidatePolitical(): void {
    this.politicalVersion++;
    this.chunkCache.clear();
  }

  countryColor(id: string | null | undefined): string {
    if (!id) return '#5b6152';
    return this.colorByCountry.get(id) ?? '#6a6f63';
  }

  render(game: GameContext, vfx: VfxSystem, selection: SelectionState, dtSeconds: number): void {
    const ctx = this.ctx;
    const view = this.camera.view();
    const state = game.state;
    this.stats = { chunksDrawn: 0, cellsDrawn: 0, unitsDrawn: 0, cacheHits: 0, cacheMisses: 0 };
    this.selectedUnits = new Set(selection.unitIds);

    ctx.setTransform(view.dpr, 0, 0, view.dpr, 0, 0);
    ctx.fillStyle = '#0b1420';
    ctx.fillRect(0, 0, view.width, view.height);

    if (this.layers.terrain || this.layers.political) {
      this.drawChunks(game, view);
    }
    if (this.layers.fog) this.drawFog(game, view);
    if (this.layers.roads) this.drawRoads(game, view);
    if (this.layers.cities) this.drawCities(game, view);
    if (this.layers.units) this.drawUnits(game, view, selection);
    if (this.layers.contacts) this.drawContacts(game, view);
    if (this.layers.selection && selection.regionId) this.drawRegionHighlight(game, view, selection.regionId);
    vfx.render(ctx, view);
    if (this.layers.grid) this.drawGrid(game, view);
    void dtSeconds;
    void state;
  }

  private drawChunks(game: GameContext, view: ViewTransform): void {
    const map = this.db.map;
    const cellW = map.grid.cellWidthKm * view.scale;
    const cellH = map.grid.cellHeightKm * view.scale;
    const minCol = Math.max(0, Math.floor(view.originX / map.grid.cellWidthKm));
    const maxCol = Math.min(map.grid.cols - 1, Math.ceil((view.originX + view.width / view.scale) / map.grid.cellWidthKm));
    const minRow = Math.max(0, Math.floor(view.originY / map.grid.cellHeightKm));
    const maxRow = Math.min(map.grid.rows - 1, Math.ceil((view.originY + view.height / view.scale) / map.grid.cellHeightKm));
    const zoomKey = Math.round(view.scale * 1000) / 1000;
    // Keep chunk canvases bounded regardless of zoom level.
    const chunkCells = Math.max(1, Math.min(CHUNK_CELLS, Math.floor(640 / Math.max(1, cellW))));

    for (let chunkRow = Math.floor(minRow / chunkCells); chunkRow <= Math.floor(maxRow / chunkCells); chunkRow++) {
      for (let chunkCol = Math.floor(minCol / chunkCells); chunkCol <= Math.floor(maxCol / chunkCells); chunkCol++) {
        const key = `${chunkCol},${chunkRow},${chunkCells},${zoomKey},${this.politicalVersion}`;
        let chunk = this.chunkCache.get(key);
        if (!chunk) {
          this.stats.cacheMisses++;
          chunk = this.buildChunk(game, chunkCol, chunkRow, cellW, cellH, chunkCells);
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
    void this.stats.cellsDrawn;
  }

  private buildChunk(game: GameContext, chunkCol: number, chunkRow: number, cellW: number, cellH: number, chunkCells: number): HTMLCanvasElement {
    const map = this.db.map;
    const cols = Math.min(chunkCells, map.grid.cols - chunkCol * chunkCells);
    const rows = Math.min(chunkCells, map.grid.rows - chunkRow * chunkCells);
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.ceil(cols * cellW));
    canvas.height = Math.max(1, Math.ceil(rows * cellH));
    const ctx = canvas.getContext('2d');
    if (!ctx) return canvas;

    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const col = chunkCol * chunkCells + c;
        const row = chunkRow * chunkCells + r;
        const cell = row * map.grid.cols + col;
        const terrain = map.terrainAtCell(cell);
        ctx.fillStyle = terrain.color;
        ctx.fillRect(c * cellW, r * cellH, Math.ceil(cellW) + 1, Math.ceil(cellH) + 1);
        this.stats.cellsDrawn++;

        const regionIdx = map.regionIndexAtCell(cell);
        if (regionIdx >= 0 && this.layers.political) {
          const regionId = map.regionOrder[regionIdx];
          const region = regionId ? game.state.regions[regionId] : undefined;
          if (region) {
            const color = this.countryColor(region.controllerId);
            ctx.globalAlpha = region.contested ? 0.5 : 0.32;
            ctx.fillStyle = color;
            ctx.fillRect(c * cellW, r * cellH, Math.ceil(cellW) + 1, Math.ceil(cellH) + 1);
            ctx.globalAlpha = 1;
          }
        }
        if (this.layers.supply && regionIdx >= 0) {
          const regionId = map.regionOrder[regionIdx];
          const region = regionId ? game.state.regions[regionId] : undefined;
          if (region) {
            const s = clamp(region.supply, 0, 1);
            ctx.fillStyle = `rgba(${Math.round(200 - 160 * s)}, ${Math.round(70 + 140 * s)}, 70, 0.28)`;
            ctx.fillRect(c * cellW, r * cellH, Math.ceil(cellW) + 1, Math.ceil(cellH) + 1);
          }
        }
      }
    }

    if (this.layers.borders) {
      ctx.strokeStyle = 'rgba(10, 14, 20, 0.65)';
      ctx.lineWidth = Math.max(1, Math.min(2.5, cellW * 0.16));
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          const col = chunkCol * chunkCells + c;
          const row = chunkRow * chunkCells + r;
          const cell = row * map.grid.cols + col;
          const regionIdx = map.regionIndexAtCell(cell);
          if (regionIdx < 0) continue;
          const right = col + 1 < map.grid.cols ? map.regionIndexAtCell(cell + 1) : regionIdx;
          const down = row + 1 < map.grid.rows ? map.regionIndexAtCell(cell + map.grid.cols) : regionIdx;
          if (right !== regionIdx) {
            ctx.beginPath();
            ctx.moveTo((c + 1) * cellW, r * cellH);
            ctx.lineTo((c + 1) * cellW, (r + 1) * cellH);
            ctx.stroke();
          }
          if (down !== regionIdx) {
            ctx.beginPath();
            ctx.moveTo(c * cellW, (r + 1) * cellH);
            ctx.lineTo((c + 1) * cellW, (r + 1) * cellH);
            ctx.stroke();
          }
        }
      }
    }
    return canvas;
  }

  private drawGrid(game: GameContext, view: ViewTransform): void {
    const map = this.db.map;
    const cellW = map.grid.cellWidthKm * view.scale;
    if (cellW < 12) return;
    const ctx = this.ctx;
    const minCol = Math.floor(view.originX / map.grid.cellWidthKm);
    const maxCol = Math.ceil((view.originX + view.width / view.scale) / map.grid.cellWidthKm);
    const minRow = Math.floor(view.originY / map.grid.cellHeightKm);
    const maxRow = Math.ceil((view.originY + view.height / view.scale) / map.grid.cellHeightKm);
    ctx.strokeStyle = 'rgba(255,255,255,0.06)';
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
  }

  private drawRoads(game: GameContext, view: ViewTransform): void {
    const ctx = this.ctx;
    ctx.save();
    ctx.strokeStyle = 'rgba(226, 205, 160, 0.5)';
    ctx.lineWidth = Math.max(1, view.scale * 6);
    for (const link of this.db.roads) {
      const a = this.db.cities.tryGet(link.a);
      const b = this.db.cities.tryGet(link.b);
      if (!a || !b) continue;
      const pa = { x: ((a.lon + 180) / 360) * 40075.016686, y: ((90 - a.lat) / 180) * 20037.508343 };
      const pb = { x: ((b.lon + 180) / 360) * 40075.016686, y: ((90 - b.lat) / 180) * 20037.508343 };
      const sa = worldToScreen(pa, view);
      const sb = worldToScreen(pb, view);
      if (Math.max(sa.x, sb.x) < 0 || Math.min(sa.x, sb.x) > view.width) continue;
      if (Math.max(sa.y, sb.y) < 0 || Math.min(sa.y, sb.y) > view.height) continue;
      ctx.setLineDash(link.type === 'rail' ? [8, 5] : []);
      ctx.beginPath();
      ctx.moveTo(sa.x, sa.y);
      ctx.lineTo(sb.x, sb.y);
      ctx.stroke();
    }
    ctx.restore();
    void game;
  }

  private drawFog(game: GameContext, view: ViewTransform): void {
    if (this.camera.zoom < 0.045) return; // strategic LOD: fog too coarse to draw
    const map = this.db.map;
    const fog = game.state.fog.visibility;
    const ctx = this.ctx;
    const cellW = map.grid.cellWidthKm * view.scale;
    const cellH = map.grid.cellHeightKm * view.scale;
    const minCol = Math.max(0, Math.floor(view.originX / map.grid.cellWidthKm));
    const maxCol = Math.min(map.grid.cols - 1, Math.ceil((view.originX + view.width / view.scale) / map.grid.cellWidthKm));
    const minRow = Math.max(0, Math.floor(view.originY / map.grid.cellHeightKm));
    const maxRow = Math.min(map.grid.rows - 1, Math.ceil((view.originY + view.height / view.scale) / map.grid.cellHeightKm));
    for (let row = minRow; row <= maxRow; row++) {
      for (let col = minCol; col <= maxCol; col++) {
        const flag = fog[row * map.grid.cols + col] ?? 0;
        if (flag === 2) continue;
        const p = worldToScreen({ x: col * map.grid.cellWidthKm, y: row * map.grid.cellHeightKm }, view);
        ctx.fillStyle = flag === 1 ? 'rgba(4, 8, 14, 0.38)' : 'rgba(4, 8, 14, 0.78)';
        ctx.fillRect(Math.floor(p.x), Math.floor(p.y), Math.ceil(cellW) + 1, Math.ceil(cellH) + 1);
      }
    }
  }

  private drawCities(game: GameContext, view: ViewTransform): void {
    const ctx = this.ctx;
    const zoom = this.camera.zoom;
    const state = game.state;
    const player = state.playerCountryId;
    for (const def of this.db.cities.all()) {
      const cell = this.db.cityCell.get(def.id);
      if (cell === undefined) continue;
      const pos = cellCenterWorld(cell, this.db.map.grid);
      const p = worldToScreen(pos, view);
      if (p.x < -30 || p.y < -30 || p.x > view.width + 30 || p.y > view.height + 30) continue;
      if (def.tier === 'small' && zoom < 0.35) continue;
      if (def.tier === 'medium' && zoom < 0.12) continue;
      if (def.tier === 'major' && zoom < 0.045) continue;
      const city = state.cities[def.id];
      const ownerId = city?.ownerId ?? def.countryId;
      const color = this.countryColor(ownerId);
      const visible = ownerId === player || game.state.fog.visibility[cell] === 2;
      if (!visible) continue;
      const radius = def.tier === 'capital' ? 5.5 : def.tier === 'major' ? 4.5 : def.tier === 'medium' ? 3.5 : 2.5;
      const r = Math.max(2.5, radius * clamp(zoom / 0.12, 0.75, 2.4));
      ctx.beginPath();
      ctx.arc(p.x, p.y, r + 1.5, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(10, 14, 18, 0.75)';
      ctx.fill();
      ctx.beginPath();
      ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
      ctx.fillStyle = def.tier === 'capital' ? '#f4e2a1' : '#e8e6dd';
      ctx.fill();
      ctx.beginPath();
      ctx.arc(p.x, p.y, r * 0.45, 0, Math.PI * 2);
      ctx.fillStyle = color;
      ctx.fill();

      if (zoom > 0.2 || def.tier === 'capital' || def.tier === 'major') {
        ctx.font = `${def.tier === 'capital' ? '600 ' : ''}${zoom > 0.5 ? 12 : 10}px system-ui, sans-serif`;
        ctx.fillStyle = 'rgba(6,10,16,0.85)';
        ctx.textAlign = 'center';
        const label = t(def.nameKey);
        ctx.fillText(label, p.x + 1, p.y - r - 5);
        ctx.fillStyle = '#f2f4f8';
        ctx.fillText(label, p.x, p.y - r - 6);
      }
    }
  }

  private drawUnits(game: GameContext, view: ViewTransform, selection: SelectionState): void {
    const ctx = this.ctx;
    const state = game.state;
    const zoom = this.camera.zoom;
    const player = state.playerCountryId;
    const contacts = new Map<number, { x: number; y: number }>();
    for (const c of state.fog.contacts) contacts.set(c.unitId, c);

    for (const unit of game.state.units) {
      if (unit.status === 'destroyed') continue;
      const isOwn = unit.ownerId === player;
      const contact = contacts.get(unit.id);
      if (!isOwn && !contact) continue;
      const x = isOwn ? unit.x : contact!.x;
      const y = isOwn ? unit.y : contact!.y;
      const p = worldToScreen({ x, y }, view);
      if (p.x < -20 || p.y < -20 || p.x > view.width + 20 || p.y > view.height + 20) continue;
      const def = this.db.units.get(unit.defId);
      const color = this.countryColor(unit.ownerId);
      const selected = this.selectedUnits.has(unit.id);
      const hovered = selection.hoverUnitId === unit.id;
      const baseSize = this.unitSize(unit, zoom);
      this.drawUnitMarker(game, unit, p.x, p.y, baseSize, color, selected, hovered, isOwn, zoom);
      this.stats.unitsDrawn++;
      if (def.domain === 'air') {
        ctx.globalAlpha = 0.25;
        ctx.fillStyle = '#000';
        ctx.beginPath();
        ctx.ellipse(p.x + baseSize * 0.5, p.y + baseSize * 0.6, baseSize * 0.8, baseSize * 0.4, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.globalAlpha = 1;
      }
    }
  }

  private unitSize(unit: UnitState, zoom: number): number {
    const def = this.db.units.get(unit.defId);
    const scale = clamp(zoom / 0.12, 0.7, 2.4);
    switch (def.category) {
      case 'air':
        return 7 * scale;
      case 'naval':
        return 8 * scale;
      case 'airDefense':
        return 6 * scale;
      default:
        return 6.5 * scale;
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
    ctx.save();
    ctx.translate(x, y);
    if (selected) {
      ctx.beginPath();
      ctx.arc(0, 0, size + 3, 0, Math.PI * 2);
      ctx.strokeStyle = '#7fe3ff';
      ctx.lineWidth = 1.5;
      ctx.stroke();
    } else if (hovered) {
      ctx.beginPath();
      ctx.arc(0, 0, size + 2, 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(255,255,255,0.6)';
      ctx.lineWidth = 1;
      ctx.stroke();
    }
    if (asset) {
      const w = size * 2.4;
      const h = size * 2.4;
      ctx.drawImage(asset, -w / 2, -h / 2, w, h);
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
      const w = def.domain === 'sea' ? size * 1.8 : size * 1.2;
      const h = def.domain === 'sea' ? size * 0.9 : size * 1.2;
      ctx.fillStyle = color;
      ctx.strokeStyle = '#0a1018';
      ctx.lineWidth = 1;
      ctx.fillRect(-w / 2, -h / 2, w, h);
      ctx.strokeRect(-w / 2, -h / 2, w, h);
      ctx.fillStyle = isOwn ? 'rgba(255,255,255,0.85)' : 'rgba(255,220,220,0.85)';
      ctx.fillRect(-w * 0.18, -h * 0.18, w * 0.36, h * 0.36);
    }
    ctx.restore();

    // Health bar for selected / damaged units.
    if ((selected || unit.hp < unit.maxHp) && zoom > 0.1) {
      const w = Math.max(14, size * 2.4);
      const ratio = clamp(unit.hp / unit.maxHp, 0, 1);
      ctx.fillStyle = 'rgba(0,0,0,0.6)';
      ctx.fillRect(x - w / 2, y - size - 6, w, 3);
      ctx.fillStyle = ratio > 0.6 ? '#7bd88f' : ratio > 0.3 ? '#e8c15a' : '#e06666';
      ctx.fillRect(x - w / 2, y - size - 6, w * ratio, 3);
    }
    void game;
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
    ctx.fillStyle = 'rgba(127, 227, 255, 0.16)';
    ctx.strokeStyle = 'rgba(127, 227, 255, 0.55)';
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
  unitAtScreen(game: GameContext, x: number, y: number, radius = 18): UnitState | null {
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

  /** Render a compact world minimap. */
  renderMinimap(canvas: HTMLCanvasElement, game: GameContext): void {
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const w = canvas.width;
    const h = canvas.height;
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = '#0b1420';
    ctx.fillRect(0, 0, w, h);
    const map = this.db.map;
    const cw = w / map.grid.cols;
    const ch = h / map.grid.rows;
    for (let row = 0; row < map.grid.rows; row++) {
      for (let col = 0; col < map.grid.cols; col++) {
        const cell = row * map.grid.cols + col;
        const tDef = map.terrainAtCell(cell);
        let color = tDef.color;
        const idx = map.regionIndexAtCell(cell);
        if (idx >= 0) {
          const regionId = map.regionOrder[idx];
          const region = regionId ? game.state.regions[regionId] : undefined;
          if (region) color = this.countryColor(region.controllerId);
        }
        ctx.fillStyle = color;
        ctx.fillRect(col * cw, row * ch, Math.ceil(cw), Math.ceil(ch));
      }
    }
    // Camera viewport rectangle.
    const v = this.camera.view();
    const x = (v.originX / 40075.016686) * w;
    const y = (v.originY / 20037.508343) * h;
    const vw = (v.width / v.scale / 40075.016686) * w;
    const vh = (v.height / v.scale / 20037.508343) * h;
    ctx.strokeStyle = 'rgba(255,255,255,0.9)';
    ctx.lineWidth = 1;
    ctx.strokeRect(x, y, vw, vh);
  }

  /** Convert minimap click into a camera focus. */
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
