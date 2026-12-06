import type { GameContext } from '../sim/context';
import type { GameDatabase } from '../data/database';
import type { AssetManager } from '../assets/assetRegistry';
import { Camera } from './camera';
import { cellCenterWorld, latLonToWorld, WORLD_HEIGHT_KM, WORLD_WIDTH_KM, type ViewTransform } from '../geo/coords';
import type { VfxSystem } from '../vfx/vfx';
import { t } from '../i18n/i18n';
import { clamp } from '../core/util';
import type { UnitState } from '../world/state';
import { hash2, styleFor } from './worldPainter';
import { sampleNoise, TerrainCache } from './terrain';
import { ENV_STYLES, getEnvironment, type EnvironmentField, type VisualRoad } from './environment';
import { CityArtCache, cityKindFromEnv, type CityKind } from './environmentArt';
import { FogLayer } from './fog';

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

export type QualityTier = 'high' | 'medium' | 'low';

const DPR_CAP: Record<QualityTier, number> = { high: 1.5, medium: 1.15, low: 0.9 };
const MAX_LABELS: Record<QualityTier, number> = { high: 70, medium: 40, low: 18 };

interface CityMarker {
  id: string;
  x: number;
  y: number;
  cell: number;
  tier: string;
  isCapital: boolean;
  name: string;
  width: number;
  countryId: string;
  kind: CityKind;
}

export interface RenderPerf {
  fps: number;
  frameMs: number;
  renderMs: number;
  terrainMs: number;
  cityMs: number;
  unitMs: number;
  fogMs: number;
  minimapMs: number;
  drawCalls: number;
  visibleUnits: number;
  totalUnits: number;
  visibleCities: number;
  quality: QualityTier;
  tiles: number;
  resolution: string;
  pendingTiles: number;
}

/**
 * Layered Canvas 2D renderer.
 *
 * Static terrain, shoreline and borders are baked into tiles once (see
 * TerrainCache) and only the visible tiles are composited per frame. Everything
 * dynamic is viewport-culled against precomputed world positions, and the fog
 * mask is a cached image instead of a per-frame pixel rebuild. The render loop
 * performs no initialisation: tile builds are queued and time-sliced.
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
  private terrain: TerrainCache;
  private fog = new FogLayer();
  private politicalVersion = 0;
  private colorByCountry = new Map<string, string>();
  private cities: CityMarker[] = [];
  private roadSegments: VisualRoad[] = [];
  private field: EnvironmentField;
  private cityArt = new CityArtCache();
  private lastRoadCount = -1;
  private buildingsByCity = new Map<string, { defId: string; constructionHoursLeft: number }[]>();
  private buildingCount = -1;
  private selectionIds: number[] = [];
  private selectionLength = -1;
  private selectionSum = 0;
  private selectedSet = new Set<number>();
  private preview: OrderPreview | null = null;
  private minimapBase: HTMLCanvasElement | null = null;
  private minimapFog: HTMLCanvasElement | null = null;
  private minimapKey = '';
  private minimapFogKey = -1;
  private quality: QualityTier = 'high';
  private cssWidth = 800;
  private cssHeight = 600;
  private dpr = 1;
  private stats = {
    chunksDrawn: 0,
    cellsDrawn: 0,
    unitsDrawn: 0,
    cacheHits: 0,
    cacheMisses: 0,
    citiesDrawn: 0,
    roadsDrawn: 0,
    drawCalls: 0,
    terrainMs: 0,
    cityMs: 0,
    unitMs: 0,
    fogMs: 0,
    minimapMs: 0,
  };
  private perf: RenderPerf = {
    fps: 0,
    frameMs: 0,
    renderMs: 0,
    terrainMs: 0,
    cityMs: 0,
    unitMs: 0,
    fogMs: 0,
    minimapMs: 0,
    drawCalls: 0,
    visibleUnits: 0,
    totalUnits: 0,
    visibleCities: 0,
    quality: 'high',
    tiles: 0,
    resolution: '-',
    pendingTiles: 0,
  };
  /** Adaptive quality state. */
  private emaMs = 16;
  private slowFrames = 0;
  private fastFrames = 0;
  /** Frame-skip bookkeeping for a static paused view. */
  private lastCameraKey = '';
  private lastFogRevision = -1;
  private lastSelectionKey = '';
  private lastVfxCount = -1;
  private staticFrames = 0;

  constructor(canvas: HTMLCanvasElement, db: GameDatabase, assets: AssetManager, camera = new Camera()) {
    this.canvas = canvas;
    const ctx = canvas.getContext('2d', { alpha: false, desynchronized: true });
    if (!ctx) throw new Error('renderer: 2D canvas context unavailable');
    this.ctx = ctx;
    this.db = db;
    this.assets = assets;
    this.camera = camera;
    for (const c of db.countries.all()) this.colorByCountry.set(c.id, c.color);
    this.terrain = new TerrainCache(db, (id) => this.countryColor(id));
    this.field = getEnvironment(db);
    this.indexStaticWorld();
  }

  // ---- Setup ----

  /** Precompute screen-independent world geometry once, never in the loop. */
  private indexStaticWorld(): void {
    const map = this.db.map;
    for (const def of this.db.cities.all()) {
      const cell = this.db.cityCell.get(def.id);
      if (cell === undefined) continue;
      const pos = cellCenterWorld(cell, map.grid);
      this.cities.push({
        id: def.id,
        x: pos.x,
        y: pos.y,
        cell,
        tier: def.tier,
        isCapital: def.tier === 'capital',
        name: t(def.nameKey),
        width: 0,
        countryId: def.countryId,
        kind: cityKindFromEnv(this.field.env[cell] ?? 0),
      });
    }
    // Capitals first so labels of important cities win when the budget is full.
    this.cities.sort((a, b) => tierRank(b.tier) - tierRank(a.tier));
    this.indexRoads();
  }

  /**
   * Road geometry is derived once by the environment field (existing city
   * links plus a nearest-neighbour network), including where each segment
   * crosses water so bridges can be placed without any per-frame sampling.
   */
  private indexRoads(): void {
    this.roadSegments = this.field.roads;
    this.lastRoadCount = this.roadSegments.length;
  }

  resize(width: number, height: number): void {
    this.cssWidth = width;
    this.cssHeight = height;
    this.applyPixelRatio();
  }

  private applyPixelRatio(): void {
    const dpr = Math.min(DPR_CAP[this.quality], typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1);
    if (this.canvas.width === Math.round(this.cssWidth * dpr) && this.canvas.height === Math.round(this.cssHeight * dpr)) {
      this.camera.resize(this.cssWidth, this.cssHeight, dpr);
      return;
    }
    this.dpr = dpr;
    this.canvas.width = Math.round(this.cssWidth * dpr);
    this.canvas.height = Math.round(this.cssHeight * dpr);
    this.canvas.style.width = `${this.cssWidth}px`;
    this.canvas.style.height = `${this.cssHeight}px`;
    this.camera.resize(this.cssWidth, this.cssHeight, dpr);
    this.minimapBase = null;
    // Canvas resize clears the backing store: force the next frame to redraw.
    this.lastCameraKey = '';
  }

  /**
   * Build the visible map ahead of gameplay, in short slices, so the campaign
   * opens on a finished map instead of popping tiles in. Progress is real.
   */
  async warmTerrain(game: GameContext, onProgress: (fraction: number) => void): Promise<void> {
    const started = performance.now();
    const yieldFrame = (): Promise<void> => new Promise((resolve) => window.setTimeout(resolve, 0));
    while (!this.terrain.terrainStats.worldReady && performance.now() - started < 3000) {
      this.terrain.update(game, 24);
      onProgress(this.terrain.worldProgress * 0.55);
      await yieldFrame();
    }
    this.terrain.enqueueVisible(this.camera.view());
    let guard = 0;
    while (this.terrain.terrainStats.pending > 0 && guard < 80 && performance.now() - started < 4000) {
      this.terrain.update(game, 22);
      const pending = this.terrain.terrainStats.pending;
      onProgress(0.55 + 0.45 * (1 - Math.min(1, pending / 20)));
      await yieldFrame();
      guard++;
    }
    onProgress(1);
  }

  setQuality(tier: QualityTier): void {
    if (this.quality === tier) return;
    this.quality = tier;
    this.applyPixelRatio();
  }

  get currentQuality(): QualityTier {
    return this.quality;
  }

  invalidatePolitical(): void {
    this.politicalVersion++;
    this.terrain.invalidate();
    this.minimapBase = null;
    this.minimapKey = '';
    this.fog.invalidate();
  }

  setOrderPreview(preview: OrderPreview | null): void {
    this.preview = preview;
  }

  countryColor(id: string | null | undefined): string {
    if (!id) return '#5b6152';
    return this.colorByCountry.get(id) ?? '#6a6f63';
  }

  get renderStats(): typeof this.stats {
    return this.stats;
  }

  get performance(): RenderPerf {
    return this.perf;
  }

  get cachedChunks(): number {
    return this.terrain.terrainStats.tiles;
  }

  get isAnimating(): boolean {
    return this.staticFrames < 3;
  }

  /** Force the next frame to repaint (camera jump, resize, new campaign). */
  invalidateFrame(): void {
    this.lastCameraKey = '';
    this.staticFrames = 0;
  }

  // ---- Frame ----

  render(game: GameContext, vfx: VfxSystem, selection: SelectionState, dtSeconds: number): void {
    const started = performance.now();
    this.terrain.setLayers(this.layers.political, this.layers.borders);
    this.syncSelection(selection);
    this.syncBuildings(game);
    this.fog.update(game, started);
    // Always stream a slice of pending tiles, even on a static frame, so the
    // map sharpens while the camera is parked.
    this.terrain.update(game, this.quality === 'low' ? 3 : 5.5);

    const cameraKey = `${this.camera.centerX.toFixed(1)}|${this.camera.centerY.toFixed(1)}|${this.camera.zoom.toFixed(4)}|${this.canvas.width}x${this.canvas.height}`;
    const selectionKey = this.selectionIds.length + ':' + (this.selectionIds[0] ?? 0) + ':' + (selection.hoverUnitId ?? 0);
    const staticNow =
      game.clock.paused &&
      cameraKey === this.lastCameraKey &&
      this.fog.revision === this.lastFogRevision &&
      selectionKey === this.lastSelectionKey &&
      vfx.count === this.lastVfxCount &&
      !this.preview;
    if (staticNow) {
      // Skip the canvas entirely: nothing visible can have changed. UI and
      // simulation keep running; this only avoids burning battery when idle.
      this.staticFrames++;
      this.updatePerf(dtSeconds, started, 0);
      return;
    }
    this.staticFrames = 0;
    this.lastCameraKey = cameraKey;
    this.lastFogRevision = this.fog.revision;
    this.lastSelectionKey = selectionKey;
    this.lastVfxCount = vfx.count;

    const ctx = this.ctx;
    const view = this.camera.view();
    this.stats = {
      chunksDrawn: 0,
      cellsDrawn: 0,
      unitsDrawn: 0,
      cacheHits: 0,
      cacheMisses: 0,
      citiesDrawn: 0,
      roadsDrawn: 0,
      drawCalls: 1,
      terrainMs: 0,
      cityMs: 0,
      unitMs: 0,
      fogMs: 0,
      minimapMs: this.stats.minimapMs,
    };

    ctx.setTransform(view.dpr, 0, 0, view.dpr, 0, 0);
    ctx.fillStyle = '#04141f';
    ctx.fillRect(0, 0, view.width, view.height);

    const centreCol = this.camera.centerX / this.db.map.grid.cellWidthKm;
    const centreRow = this.camera.centerY / this.db.map.grid.cellHeightKm;

    if (this.layers.terrain || this.layers.political) {
      const t0 = performance.now();
      const result = this.terrain.draw(ctx, view, game, centreCol, centreRow);
      this.stats.chunksDrawn = result.tiles;
      this.stats.terrainMs = performance.now() - t0;
      this.stats.drawCalls += result.tiles;
      this.perf.tiles = result.tiles;
      this.perf.resolution = result.resolution;
    }
    if (this.layers.supply) this.drawSupply(game, view);
    if (this.layers.roads && this.camera.zoom >= 0.042) this.drawRoads(view);
    // Fog sits on the terrain (layer 4) and under everything the player must
    // read: cities, units and effects stay crisp in observed territory.
    if (this.layers.fog) {
      const t0 = performance.now();
      this.fog.render(ctx, view, game);
      this.stats.fogMs = performance.now() - t0;
    }
    if (this.layers.cities) this.drawCities(game, view);
    const selRegion = this.layers.selection ? selection.regionId : null;
    if (selRegion) this.drawRegionHighlight(game, view, selRegion);
    if (this.layers.units) this.drawUnits(game, view, selection);
    this.drawOrderRoutes(game, view);
    if (this.layers.contacts) this.drawContacts(game, view);
    vfx.render(ctx, view, this.quality);
    if (this.layers.grid) this.drawGrid(view);
    this.updatePerf(dtSeconds, started, this.stats.unitsDrawn);
  }

  private updatePerf(dtSeconds: number, started: number, visibleUnits: number): void {
    const frameMs = dtSeconds > 0 ? Math.min(200, dtSeconds * 1000) : 16;
    const renderMs = performance.now() - started;
    this.perf = {
      fps: frameMs > 0 ? 1000 / frameMs : 0,
      frameMs,
      renderMs,
      terrainMs: this.stats.terrainMs,
      cityMs: this.stats.cityMs,
      unitMs: this.stats.unitMs,
      fogMs: this.stats.fogMs,
      minimapMs: this.stats.minimapMs,
      drawCalls: this.stats.drawCalls,
      visibleUnits,
      totalUnits: this.stats.cellsDrawn,
      visibleCities: this.stats.citiesDrawn,
      quality: this.quality,
      tiles: this.perf.tiles,
      resolution: this.perf.resolution,
      pendingTiles: this.terrain.terrainStats.pending,
    };
    if (dtSeconds <= 0) return;
    this.emaMs = this.emaMs * 0.9 + frameMs * 0.1;
    // Adaptive quality: rendering only, gameplay is untouched.
    if (this.emaMs > 24) {
      this.slowFrames++;
      this.fastFrames = 0;
    } else if (this.emaMs < 13) {
      this.fastFrames++;
      this.slowFrames = 0;
    } else {
      this.slowFrames = 0;
      this.fastFrames = 0;
    }
    if (this.slowFrames > 45 && this.quality !== 'low') {
      this.slowFrames = 0;
      const next: QualityTier = this.quality === 'high' ? 'medium' : 'low';
      console.info(`[aurexis] low frame budget (${this.emaMs.toFixed(1)} ms) → quality ${next}`);
      this.setQuality(next);
    } else if (this.fastFrames > 300 && this.quality !== 'high') {
      this.fastFrames = 0;
      const next: QualityTier = this.quality === 'low' ? 'medium' : 'high';
      console.info(`[aurexis] frame budget recovered → quality ${next}`);
      this.setQuality(next);
    }
  }

  private syncSelection(selection: SelectionState): void {
    const ids = selection.unitIds;
    let sum = 0;
    for (let i = 0; i < ids.length; i++) sum += ids[i]!;
    if (ids.length === this.selectionLength && sum === this.selectionSum) return;
    this.selectionLength = ids.length;
    this.selectionSum = sum;
    this.selectionIds = ids;
    this.selectedSet.clear();
    for (const id of ids) this.selectedSet.add(id);
  }

  /** Rebuild cached labels after a locale change. */
  refreshLocale(): void {
    for (const city of this.cities) {
      city.name = t(this.db.cities.get(city.id).nameKey);
      city.width = 0;
    }
  }

  private syncBuildings(game: GameContext): void {
    if (game.state.buildings.length === this.buildingCount) return;
    this.buildingCount = game.state.buildings.length;
    this.buildingsByCity.clear();
    for (const building of game.state.buildings) {
      const cityId = building.cityId;
      if (!cityId) continue;
      let list = this.buildingsByCity.get(cityId);
      if (!list) {
        list = [];
        this.buildingsByCity.set(cityId, list);
      }
      list.push({ defId: building.defId, constructionHoursLeft: building.constructionHoursLeft });
    }
  }

  // ---- Layers ----

  private drawGrid(view: ViewTransform): void {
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
    ctx.beginPath();
    for (let col = minCol; col <= maxCol; col++) {
      const x = (col * map.grid.cellWidthKm - view.originX) * view.scale;
      ctx.moveTo(x, 0);
      ctx.lineTo(x, view.height);
    }
    for (let row = minRow; row <= maxRow; row++) {
      const y = (row * map.grid.cellHeightKm - view.originY) * view.scale;
      ctx.moveTo(0, y);
      ctx.lineTo(view.width, y);
    }
    ctx.stroke();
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
        const x = (col * map.grid.cellWidthKm - view.originX) * view.scale;
        const y = (row * map.grid.cellHeightKm - view.originY) * view.scale;
        ctx.fillStyle = `rgba(${Math.round(214 - 170 * s)},${Math.round(70 + 150 * s)},82,0.18)`;
        ctx.fillRect(x, y, cellW + 1, cellH + 1);
      }
    }
  }

  private drawRoads(view: ViewTransform): void {
    if (this.lastRoadCount !== this.roadSegments.length) this.indexRoads();
    const ctx = this.ctx;
    const zoom = this.camera.zoom;
    // LOD: far zoom keeps only the trunk highways, medium zoom adds the local
    // network, close zoom adds rail and bridge structures.
    const detailed = zoom >= 0.26;
    const medium = zoom >= 0.085;
    const minX = view.originX - 40 / view.scale;
    const maxX = view.originX + (view.width + 40) / view.scale;
    const minY = view.originY - 40 / view.scale;
    const maxY = view.originY + (view.height + 40) / view.scale;
    const highways = new Path2D();
    const locals = new Path2D();
    const rails = new Path2D();
    const bridges: number[][] = [];
    let count = 0;
    for (const seg of this.roadSegments) {
      if (!medium && seg.kind !== 'highway') continue;
      if (seg.maxX < minX || seg.minX > maxX || seg.maxY < minY || seg.minY > maxY) continue;
      const ax = (seg.ax - view.originX) * view.scale;
      const ay = (seg.ay - view.originY) * view.scale;
      const bx = (seg.bx - view.originX) * view.scale;
      const by = (seg.by - view.originY) * view.scale;
      const cx = (seg.cx - view.originX) * view.scale;
      const cy = (seg.cy - view.originY) * view.scale;
      if (Math.max(ax, bx, cx) < -40 || Math.min(ax, bx, cx) > view.width + 40) continue;
      if (Math.max(ay, by, cy) < -40 || Math.min(ay, by, cy) > view.height + 40) continue;
      const target = seg.kind === 'highway' ? highways : seg.kind === 'rail' ? rails : locals;
      target.moveTo(ax, ay);
      target.quadraticCurveTo(cx, cy, bx, by);
      count++;
      if (detailed && seg.crossings.length > 0) {
        for (const t of seg.crossings) {
          const mt = 1 - t;
          const px = mt * mt * ax + 2 * mt * t * cx + t * t * bx;
          const py = mt * mt * ay + 2 * mt * t * cy + t * t * by;
          const dx = 2 * mt * (cx - ax) + 2 * t * (bx - cx);
          const dyy = 2 * mt * (cy - ay) + 2 * t * (by - cy);
          bridges.push([px, py, Math.atan2(dyy, dx), seg.kind === 'highway' ? 1.2 : 0.85]);
        }
      }
    }
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    // Highway shoulder, then deck.
    ctx.strokeStyle = 'rgba(22, 26, 30, 0.42)';
    ctx.lineWidth = detailed ? 5.4 : 3.4;
    ctx.stroke(highways);
    ctx.strokeStyle = 'rgba(228, 216, 184, 0.5)';
    ctx.lineWidth = detailed ? 2.4 : 1.5;
    ctx.stroke(highways);
    if (medium) {
      ctx.strokeStyle = 'rgba(30, 34, 38, 0.36)';
      ctx.lineWidth = detailed ? 3 : 2;
      ctx.stroke(locals);
      ctx.strokeStyle = 'rgba(212, 202, 176, 0.5)';
      ctx.lineWidth = detailed ? 1.4 : 1;
      ctx.stroke(locals);
      ctx.strokeStyle = 'rgba(208, 194, 158, 0.7)';
      ctx.lineWidth = Math.max(0.9, zoom * 1.6);
      ctx.setLineDash([9, 7]);
      ctx.stroke(rails);
      ctx.setLineDash([]);
    }
    // Bridges: deck, railings and piers over the water crossing.
    for (const [bx, by, angle, w] of bridges) {
      const len = clamp(zoom * 30, 13, 34);
      const width = 4.4 * w;
      ctx.save();
      ctx.translate(bx!, by!);
      ctx.rotate(angle!);
      ctx.fillStyle = 'rgba(18, 22, 26, 0.85)';
      ctx.fillRect(-len / 2 - 1.5, -width / 2 - 1.2, len + 3, width + 2.4);
      ctx.fillStyle = '#d8d2bd';
      ctx.fillRect(-len / 2, -width / 2, len, width);
      ctx.strokeStyle = 'rgba(120, 124, 118, 0.9)';
      ctx.lineWidth = 0.8;
      ctx.beginPath();
      ctx.moveTo(-len / 2, 0);
      ctx.lineTo(len / 2, 0);
      ctx.stroke();
      ctx.fillStyle = 'rgba(28, 32, 34, 0.85)';
      for (let k = -1; k <= 1; k++) ctx.fillRect((k * len) / 3.4, width / 2, 1.3, 3.2);
      ctx.restore();
      this.stats.drawCalls += 1;
    }
    ctx.restore();
    this.stats.roadsDrawn = count;
    this.stats.drawCalls += 5;
  }

  private drawCities(game: GameContext, view: ViewTransform): void {
    const ctx = this.ctx;
    const zoom = this.camera.zoom;
    const state = game.state;
    const player = state.playerCountryId;
    const tactical = zoom >= 0.62;
    const regional = zoom >= 0.14;
    const labelBudget = MAX_LABELS[this.quality];
    let labels = 0;
    let drawn = 0;
    const t0 = performance.now();
    const tacticalCities: Array<{ x: number; y: number; id: string; scale: number }> = [];

    for (const city of this.cities) {
      if (city.tier === 'small' && !regional) continue;
      if (!regional && !city.isCapital) continue;
      const sx = (city.x - view.originX) * zoom;
      const sy = (city.y - view.originY) * zoom;
      if (sx < -70 || sy < -70 || sx > view.width + 70 || sy > view.height + 70) continue;
      const cityState = state.cities[city.id];
      const ownerId = cityState?.ownerId ?? city.countryId;
      const visible = ownerId === player || state.fog.visibility[city.cell] === 2;
      if (!visible) continue;
      const color = this.countryColor(ownerId);
      drawn++;

      if (tactical) {
        if (tacticalCities.length < 3) tacticalCities.push({ x: sx, y: sy, id: city.id, scale: clamp(zoom / 1.1, 0.55, 2.6) });
        // Keep the urban footprint visible under the individual buildings.
        this.drawCityCluster(sx, sy, zoom, city.tier, color, city.isCapital, city.kind);
      } else if (regional) {
        this.drawCityCluster(sx, sy, zoom, city.tier, color, city.isCapital, city.kind);
      } else {
        const r = city.isCapital ? 4.2 : 3;
        ctx.fillStyle = 'rgba(4, 8, 12, 0.7)';
        ctx.beginPath();
        ctx.arc(sx, sy, r + 2, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = city.isCapital ? '#f2dda0' : '#e7e9ee';
        ctx.beginPath();
        ctx.arc(sx, sy, r, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.arc(sx, sy, r * 0.44, 0, Math.PI * 2);
        ctx.fill();
        this.stats.drawCalls += 3;
      }

      const wantsLabel = labels < labelBudget && (regional || city.isCapital || city.tier === 'major');
      if (wantsLabel) {
        labels++;
        const fontPx = tactical ? 12 : zoom > 0.3 ? 11 : 9.5;
        ctx.font = `${city.isCapital ? '700 ' : '600 '}${fontPx}px "Rajdhani", "Segoe UI", system-ui, sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        if (city.width === 0) city.width = ctx.measureText(city.name).width + 14;
        const y = sy - (tactical ? 74 : 13);
        const w = city.width;
        ctx.fillStyle = 'rgba(3, 9, 15, 0.82)';
        ctx.beginPath();
        ctx.roundRect(sx - w / 2, y - fontPx * 0.78, w, fontPx * 1.55, 3);
        ctx.fill();
        ctx.strokeStyle = 'rgba(217, 181, 98, 0.24)';
        ctx.lineWidth = 0.8;
        ctx.stroke();
        ctx.fillStyle = city.isCapital ? '#ffe9b0' : '#f2f7fa';
        ctx.fillText(city.name, sx, y);
        this.stats.drawCalls += 2;
      }
      if (cityState && cityState.queue.length > 0 && regional && !tactical) {
        ctx.strokeStyle = 'rgba(127, 214, 255, 0.85)';
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.arc(sx, sy, 11, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * 0.65);
        ctx.stroke();
      }
    }

    for (const city of tacticalCities) this.drawCityBuildings(city.id, city.x, city.y, city.scale);
    this.stats.citiesDrawn = drawn;
    this.stats.cityMs = performance.now() - t0;
  }

  /** Cached urban sprite: block plan, arterials, harbour/industry/military trim. */
  private drawCityCluster(
    x: number,
    y: number,
    zoom: number,
    tier: string,
    color: string,
    isCapital: boolean,
    kind: CityKind,
  ): void {
    const ctx = this.ctx;
    const scale = clamp(zoom / 0.3, 0.7, 1.8);
    const size = (tier === 'capital' ? 30 : tier === 'major' ? 25 : tier === 'medium' ? 20 : 16) * scale;
    this.cityArt.draw(ctx, x, y, size * 2, tier, kind, isCapital);
    // Ownership pin stays on top and unscaled by the sprite so it reads at zoom.
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(x, y, isCapital ? 3.4 : 2.6, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = isCapital ? '#ffe6a6' : 'rgba(240,244,248,0.8)';
    ctx.lineWidth = 1;
    ctx.stroke();
    this.stats.drawCalls += 3;
  }

  private drawCityBuildings(cityId: string, x: number, y: number, scale: number): void {
    const ctx = this.ctx;
    const buildings = this.buildingsByCity.get(cityId);
    ctx.save();
    ctx.translate(x, y);
    ctx.fillStyle = 'rgba(48, 52, 46, 0.13)';
    ctx.beginPath();
    ctx.ellipse(0, 0, 96 * scale, 76 * scale, 0, 0, Math.PI * 2);
    ctx.fill();
    if (!buildings || buildings.length === 0) {
      ctx.restore();
      return;
    }
    const perRow = Math.max(1, Math.ceil(Math.sqrt(buildings.length)));
    const spacing = 38 * scale;
    const startX = -((perRow - 1) * spacing) / 2;
    const startY = -((perRow - 1) * spacing) / 2;
    for (let index = 0; index < buildings.length; index++) {
      const building = buildings[index]!;
      const def = this.db.buildings.tryGet(building.defId);
      if (!def) continue;
      const col = index % perRow;
      const row = Math.floor(index / perRow);
      const bx = startX + col * spacing;
      const by = startY + row * spacing;
      const size = (def.id.includes('airbase') || def.id.includes('factory') ? 40 : 29) * scale;
      const img = this.assets.image(def.visualAssetId);
      ctx.fillStyle = 'rgba(6, 10, 12, 0.34)';
      ctx.beginPath();
      ctx.ellipse(bx + size * 0.12, by + size * 0.16, size * 0.5, size * 0.34, 0, 0, Math.PI * 2);
      ctx.fill();
      if (img) {
        ctx.drawImage(img, bx - size / 2, by - size / 2, size, size);
      } else {
        ctx.fillStyle = '#8d8676';
        ctx.fillRect(bx - size / 2, by - size / 2, size, size);
        ctx.fillStyle = '#b8b09c';
        ctx.fillRect(bx - size / 2, by - size / 2, size, size * 0.4);
      }
      if (building.constructionHoursLeft > 0) {
        ctx.fillStyle = 'rgba(127, 214, 255, 0.4)';
        ctx.fillRect(bx - size / 2, by - size / 2, size, size);
      }
      this.stats.drawCalls++;
    }
    ctx.restore();
  }

  // ---- Units ----

  private drawUnits(game: GameContext, view: ViewTransform, selection: SelectionState): void {
    const ctx = this.ctx;
    const state = game.state;
    const zoom = this.camera.zoom;
    const player = state.playerCountryId;
    const t0 = performance.now();
    const contacts = state.fog.contacts;
    const contactCount = contacts.length;
    // Contacts are few; a flat scan beats allocating a Map every frame.
    let drawn = 0;

    for (let i = 0; i < state.units.length; i++) {
      const unit = state.units[i]!;
      if (unit.status === 'destroyed') continue;
      const isOwn = unit.ownerId === player;
      let x = unit.x;
      let y = unit.y;
      if (!isOwn) {
        let found = false;
        for (let c = 0; c < contactCount; c++) {
          const contact = contacts[c]!;
          if (contact.unitId === unit.id) {
            x = contact.x;
            y = contact.y;
            found = true;
            break;
          }
        }
        if (!found) continue;
      }
      const sx = (x - view.originX) * zoom;
      const sy = (y - view.originY) * zoom;
      if (sx < -34 || sy < -34 || sx > view.width + 34 || sy > view.height + 34) continue;
      const selected = this.selectedSet.has(unit.id);
      this.drawUnitMarker(game, unit, sx, sy, this.unitSize(unit, zoom), this.countryColor(unit.ownerId), selected, selection.hoverUnitId === unit.id, isOwn, zoom);
      drawn++;
    }
    this.stats.unitsDrawn = drawn;
    this.stats.cellsDrawn = state.units.length;
    this.stats.unitMs = performance.now() - t0;
  }

  private unitSize(unit: UnitState, zoom: number): number {
    const def = this.db.units.get(unit.defId);
    const scale = clamp(zoom / 0.2, 0.6, 2.2);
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
    const sea = def.domain === 'sea';
    const drawShadow = this.quality !== 'low';
    ctx.save();
    ctx.translate(x, y);

    if (drawShadow) {
      ctx.fillStyle = sea ? 'rgba(6, 20, 28, 0.32)' : 'rgba(6, 10, 12, 0.36)';
      ctx.beginPath();
      ctx.ellipse(size * 0.26, size * 0.38, size, size * 0.5, 0, 0, Math.PI * 2);
      ctx.fill();
    }

    if (selected) {
      ctx.strokeStyle = '#8be9ff';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(0, 0, size + 4, 0, Math.PI * 2);
      ctx.stroke();
      if (this.quality === 'high') {
        ctx.lineWidth = 2;
        for (let i = 0; i < 4; i++) {
          const a = (Math.PI / 2) * i + Math.PI / 4;
          ctx.beginPath();
          ctx.arc(0, 0, size + 7, a - 0.16, a + 0.16);
          ctx.stroke();
        }
      }
    } else if (hovered) {
      ctx.strokeStyle = 'rgba(255,255,255,0.5)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(0, 0, size + 3, 0, Math.PI * 2);
      ctx.stroke();
    } else if (zoom > 0.16) {
      // Thin faction ring under every unit, so ownership reads at a glance
      // against light terrain without hiding the model.
      ctx.globalAlpha = 0.6;
      ctx.strokeStyle = color;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(0, 0, size + 2.5, 0, Math.PI * 2);
      ctx.stroke();
      ctx.globalAlpha = 1;
    }

    const asset = this.assets.image(def.visualAssetId);
    if (asset) {
      const w = size * 3.1;
      ctx.drawImage(asset, -w / 2, -w / 2, w, w);
    } else {
      ctx.fillStyle = color;
      ctx.strokeStyle = '#0a1018';
      ctx.lineWidth = 1;
      ctx.beginPath();
      if (def.domain === 'air') {
        ctx.moveTo(size, 0);
        ctx.lineTo(-size * 0.7, size * 0.72);
        ctx.lineTo(-size * 0.35, 0);
        ctx.lineTo(-size * 0.7, -size * 0.72);
        ctx.closePath();
      } else if (sea) {
        ctx.ellipse(0, 0, size, size * 0.42, 0, 0, Math.PI * 2);
      } else {
        ctx.rect(-size * 0.65, -size * 0.65, size * 1.3, size * 1.3);
      }
      ctx.fill();
      ctx.stroke();
    }

    ctx.fillStyle = color;
    ctx.fillRect(-size * 0.55, size * 0.85, size * 1.1, Math.max(1.4, size * 0.16));
    ctx.restore();

    if ((selected || unit.hp < unit.maxHp) && zoom > 0.09) {
      const w = Math.max(16, size * 2.4);
      const ratio = clamp(unit.hp / unit.maxHp, 0, 1);
      ctx.fillStyle = 'rgba(0,0,0,0.62)';
      ctx.fillRect(x - w / 2, y - size - 8, w, 3.2);
      ctx.fillStyle = ratio > 0.6 ? '#7bd88f' : ratio > 0.3 ? '#e8c15a' : '#e06666';
      ctx.fillRect(x - w / 2, y - size - 8, w * ratio, 3.2);
      if (selected) {
        ctx.fillStyle = 'rgba(0,0,0,0.55)';
        ctx.fillRect(x - w / 2, y - size - 4, w, 2.2);
        ctx.fillStyle = 'rgba(140, 220, 255, 0.9)';
        ctx.fillRect(x - w / 2, y - size - 4, w * clamp(unit.fuel / unit.maxFuel, 0, 1), 2.2);
      }
    }
    void game;
    void isOwn;
    this.stats.drawCalls += 3;
  }

  private drawOrderRoutes(game: GameContext, view: ViewTransform): void {
    if (this.selectedSet.size === 0) return;
    const ctx = this.ctx;
    const zoom = this.camera.zoom;
    ctx.save();
    ctx.setLineDash([6, 6]);
    ctx.lineWidth = 1.4;
    for (const id of this.selectionIds) {
      const unit = game.unitIndex.get(id);
      if (!unit || !unit.order) continue;
      const order = unit.order;
      if (order.x === undefined || order.y === undefined) {
        if (order.type === 'attack' && order.targetId !== undefined) {
          const target = game.unitIndex.get(order.targetId);
          if (!target) continue;
          this.strokeRoute(ctx, unit, target.x, target.y, view, 'rgba(255, 120, 110, 0.72)');
        }
        continue;
      }
      const color =
        order.type === 'attack' ? 'rgba(255, 120, 110, 0.75)'
          : order.type === 'capture' ? 'rgba(255, 206, 120, 0.72)'
            : 'rgba(140, 226, 255, 0.68)';
      this.strokeRoute(ctx, unit, order.x, order.y, view, color);
    }
    ctx.restore();
    if (this.preview) {
      const px = (this.preview.x - view.originX) * zoom;
      const py = (this.preview.y - view.originY) * zoom;
      ctx.save();
      ctx.strokeStyle = this.preview.kind === 'attack' ? '#ff8577' : '#8be9ff';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.arc(px, py, 13, 0, Math.PI * 2);
      ctx.moveTo(px - 6, py);
      ctx.lineTo(px + 6, py);
      ctx.moveTo(px, py - 6);
      ctx.lineTo(px, py + 6);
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
    const ax = (unit.x - view.originX) * view.scale;
    const ay = (unit.y - view.originY) * view.scale;
    const bx = (tx - view.originX) * view.scale;
    const by = (ty - view.originY) * view.scale;
    const mx = (ax + bx) / 2;
    const my = (ay + by) / 2 - Math.min(30, Math.hypot(bx - ax, by - ay) * 0.12);
    ctx.strokeStyle = color;
    ctx.beginPath();
    ctx.moveTo(ax, ay);
    ctx.quadraticCurveTo(mx, my, bx, by);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.font = '600 10px system-ui, sans-serif';
    ctx.fillStyle = color;
    ctx.textAlign = 'center';
    ctx.fillText(`${Math.round(Math.hypot(tx - unit.x, ty - unit.y))} km`, bx, by - 16);
    ctx.setLineDash([6, 6]);
  }

  private drawContacts(game: GameContext, view: ViewTransform): void {
    const ctx = this.ctx;
    const zoom = this.camera.zoom;
    const tick = game.state.clock.tick;
    ctx.strokeStyle = '#ff9d5c';
    ctx.lineWidth = 1.4;
    for (const contact of game.state.fog.contacts) {
      if (tick - contact.tick >= 60) continue;
      const x = (contact.x - view.originX) * zoom;
      const y = (contact.y - view.originY) * zoom;
      if (x < 0 || y < 0 || x > view.width || y > view.height) continue;
      ctx.beginPath();
      ctx.arc(x, y, 7, 0, Math.PI * 2);
      ctx.moveTo(x - 4, y - 4);
      ctx.lineTo(x + 4, y + 4);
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
    const zoom = this.camera.zoom;
    ctx.fillStyle = 'rgba(127, 227, 255, 0.12)';
    ctx.beginPath();
    for (const cell of cells) {
      const col = cell % map.grid.cols;
      const row = Math.floor(cell / map.grid.cols);
      const x = (col * map.grid.cellWidthKm - view.originX) * zoom;
      const y = (row * map.grid.cellHeightKm - view.originY) * zoom;
      if (x + cellW < 0 || y + cellH < 0 || x > view.width || y > view.height) continue;
      ctx.rect(x, y, cellW + 0.5, cellH + 0.5);
    }
    ctx.fill();
    void game;
  }

  /** Hit-testing: nearest unit to a screen point (own units or known contacts). */
  unitAtScreen(game: GameContext, x: number, y: number, radius = 20): UnitState | null {
    let best: UnitState | null = null;
    let bestD = radius;
    const zoom = this.camera.zoom;
    const view = this.camera.view();
    const contacts = game.state.fog.contacts;
    for (const unit of game.state.units) {
      if (unit.status === 'destroyed') continue;
      const own = unit.ownerId === game.state.playerCountryId;
      let ux = unit.x;
      let uy = unit.y;
      if (!own) {
        let found = false;
        for (const contact of contacts) {
          if (contact.unitId === unit.id) {
            ux = contact.x;
            uy = contact.y;
            found = true;
            break;
          }
        }
        if (!found) continue;
      }
      const sx = (ux - view.originX) * zoom;
      const sy = (uy - view.originY) * zoom;
      const d = Math.hypot(sx - x, sy - y);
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
    const cols = map.grid.cols;
    const rows = map.grid.rows;
    const image = ctx.createImageData(width, height);
    const data = image.data;
    const sx = cols / width;
    const sy = rows / height;
    const political = this.layers.political;
    for (let y = 0; y < height; y++) {
      const row = Math.min(rows - 1, Math.floor(y * sy));
      for (let x = 0; x < width; x++) {
        const col = Math.min(cols - 1, Math.floor(x * sx));
        const cell = row * cols + col;
        const terrain = map.terrainAtCell(cell);
        const base = hexToRgb(styleFor(terrain.id).base);
        let r = base[0];
        let g = base[1];
        let b = base[2];
        if (political && terrain.passableLand) {
          const idx = map.regionIndexAtCell(cell);
          const regionId = idx >= 0 ? map.regionOrder[idx] : null;
          const controllerId = regionId ? game.state.regions[regionId]?.controllerId : null;
          if (controllerId) {
            const own = hexToRgb(this.countryColor(controllerId));
            r = r * 0.34 + own[0] * 0.66;
            g = g * 0.34 + own[1] * 0.66;
            b = b * 0.34 + own[2] * 0.66;
          }
        }
        const o = (y * width + x) * 4;
        data[o] = r;
        data[o + 1] = g;
        data[o + 2] = b;
        data[o + 3] = 255;
      }
    }
    ctx.putImageData(image, 0, 0);
    // City pins, capitals brightest.
    for (const city of this.cities) {
      if (city.tier === 'small') continue;
      const cell = city.cell;
      const col = cell % cols;
      const row = Math.floor(cell / cols);
      ctx.fillStyle = city.isCapital ? '#ffe6a2' : '#dfe4ea';
      const r = city.isCapital ? 2 : 1.2;
      ctx.fillRect((col / cols) * width - r / 2, (row / rows) * height - r / 2, r, r);
    }
    return canvas;
  }

  private buildMinimapFog(game: GameContext, width: number, height: number): HTMLCanvasElement {
    const canvas = this.minimapFog ?? document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return canvas;
    const map = this.db.map;
    const image = ctx.createImageData(width, height);
    const data = image.data;
    const vis = game.state.fog.visibility;
    const cols = map.grid.cols;
    const rows = map.grid.rows;
    for (let y = 0; y < height; y++) {
      const row = Math.min(rows - 1, Math.floor((y / height) * rows));
      for (let x = 0; x < width; x++) {
        const col = Math.min(cols - 1, Math.floor((x / width) * cols));
        const flag = vis[row * cols + col] ?? 0;
        const o = (y * width + x) * 4;
        data[o] = 2;
        data[o + 1] = 7;
        data[o + 2] = 13;
        data[o + 3] = flag === 2 ? 0 : flag === 1 ? 60 : 165;
      }
    }
    ctx.putImageData(image, 0, 0);
    return canvas;
  }

  /** Render the RTS minimap. Cheap enough to run at a few Hz, never per frame. */
  renderMinimap(canvas: HTMLCanvasElement, game: GameContext): void {
    const started = performance.now();
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const w = canvas.width;
    const h = canvas.height;
    const key = `${w}x${h}:${this.politicalVersion}`;
    if (!this.minimapBase || this.minimapKey !== key) {
      this.minimapBase = this.buildMinimapBase(game, w, h);
      this.minimapKey = key;
      this.minimapFog = null;
      this.minimapFogKey = -1;
    }
    ctx.clearRect(0, 0, w, h);
    ctx.drawImage(this.minimapBase, 0, 0);

    const fogKey = this.fog.revision;
    if (!this.minimapFog || this.minimapFogKey !== fogKey) {
      this.minimapFog = this.buildMinimapFog(game, w, h);
      this.minimapFogKey = fogKey;
    }
    ctx.drawImage(this.minimapFog!, 0, 0);

    const map = this.db.map;
    const sx = w / map.grid.cols;
    const sy = h / map.grid.rows;
    ctx.fillStyle = '#8be9ff';
    for (const unit of game.state.units) {
      if (unit.status === 'destroyed' || unit.ownerId !== game.state.playerCountryId) continue;
      const col = unit.x / map.grid.cellWidthKm;
      const row = unit.y / map.grid.cellHeightKm;
      ctx.fillRect(col * sx - 1, row * sy - 1, 2, 2);
    }

    const view = this.camera.view();
    const x = (view.originX / map.grid.cellWidthKm) * sx;
    const y = (view.originY / map.grid.cellHeightKm) * sy;
    const vw = (view.width / view.scale / map.grid.cellWidthKm) * sx;
    const vh = (view.height / view.scale / map.grid.cellHeightKm) * sy;
    const cx = clamp(x, 0, w);
    const cy = clamp(y, 0, h);
    const cw = Math.min(w - cx, Math.max(5, vw));
    const ch = Math.min(h - cy, Math.max(5, vh));
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.9)';
    ctx.lineWidth = 1.2;
    ctx.strokeRect(cx + 0.5, cy + 0.5, cw, ch);
    ctx.strokeStyle = 'rgba(0,0,0,0.55)';
    ctx.lineWidth = 2.2;
    ctx.strokeRect(cx - 0.7, cy - 0.7, cw + 1.4, ch + 1.4);
    this.stats.minimapMs = performance.now() - started;
  }

  minimapClick(canvas: HTMLCanvasElement, x: number, y: number): { x: number; y: number } {
    const rect = canvas.getBoundingClientRect();
    const nx = (x - rect.left) / rect.width;
    const ny = (y - rect.top) / rect.height;
    return { x: nx * WORLD_WIDTH_KM, y: ny * WORLD_HEIGHT_KM };
  }

  dispose(): void {
    this.terrain.dispose();
    this.minimapBase = null;
    this.minimapFog = null;
  }
}

function tierRank(tier: string): number {
  switch (tier) {
    case 'capital':
      return 3;
    case 'major':
      return 2;
    case 'medium':
      return 1;
    default:
      return 0;
  }
}

const HEX_CACHE = new Map<string, [number, number, number]>();

function hexToRgb(value: string): [number, number, number] {
  const cached = HEX_CACHE.get(value);
  if (cached) return cached;
  const h = value.trim().replace('#', '');
  const full = h.length === 3 ? h.split('').map((c) => c + c).join('') : h;
  const n = Number.parseInt(full.slice(0, 6), 16);
  const out: [number, number, number] = Number.isNaN(n)
    ? [110, 120, 95]
    : [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  HEX_CACHE.set(value, out);
  return out;
}

/**
 * Cinematic campaign backdrop for the menu and loading screens.
 *
 * Rendered from the real world grid at sub-cell resolution with a noise warp,
 * so coastlines are organic curves rather than coloured squares, then cropped
 * to the Atlantic theatre the way the reference art is composed. Painted once
 * per screen size, never per frame.
 */
export function paintCampaignBackdrop(
  canvas: HTMLCanvasElement,
  db: GameDatabase,
  options: { width: number; height: number; detail?: number } = { width: 1, height: 1 },
): void {
  const width = Math.max(1, Math.round(options.width));
  const height = Math.max(1, Math.round(options.height));
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const map = db.map;
  const cols = map.grid.cols;
  const rows = map.grid.rows;

  // Ownership per cell, resolved once from the database.
  const owner = new Int16Array(cols * rows * 3);
  owner.fill(-1);
  for (const country of db.countries.all()) {
    const rgb = hexToRgb(country.color);
    const regions = db.countryRegions[db.countryIndex.get(country.id) ?? -1] ?? [];
    for (const regionId of regions) {
      const idx = db.regionIndex.get(regionId);
      if (idx === undefined) continue;
      for (const cell of db.regionCells[idx] ?? []) {
        owner[cell * 3] = rgb[0];
        owner[cell * 3 + 1] = rgb[1];
        owner[cell * 3 + 2] = rgb[2];
      }
    }
  }

  // Per-cell colour including the political wash, so the pixel loop is a pure
  // four-tap blend with no lookups into the content database. Palette and
  // relief shading come from the shared environment field, so the menu backdrop
  // matches the battlefield.
  const envField = getEnvironment(db);
  const cellRgb = new Uint8Array(cols * rows * 3);
  for (let cell = 0; cell < cols * rows; cell++) {
    const env = envField.env[cell] ?? 0;
    const style = ENV_STYLES[env] ?? ENV_STYLES[4]!;
    const sh = envField.shade[cell] ?? 1;
    const base: [number, number, number] = [style.base[0] * sh, style.base[1] * sh, style.base[2] * sh];
    const o = cell * 3;
    const k = owner[o]! >= 0 ? 0.17 : 0;
    cellRgb[o] = Math.min(255, base[0] * (1 - k) + (owner[o]! >= 0 ? owner[o]! : 0) * k + 8);
    cellRgb[o + 1] = Math.min(255, base[1] * (1 - k) + (owner[o]! >= 0 ? owner[o + 1]! : 0) * k + 8);
    cellRgb[o + 2] = Math.min(255, base[2] * (1 - k) + (owner[o]! >= 0 ? owner[o + 2]! : 0) * k + 6);
  }

  // Theatre crop sized from the screen aspect so geography is not stretched:
  // the eastern seaboard on the left, the Atlantic on the right.
  const midLat = 26;
  const latSpan = 96;
  const lonSpan = (latSpan * (width / height)) / Math.max(0.5, Math.cos((midLat * Math.PI) / 180));
  const lonCentre = -72;
  const lon0 = lonCentre - lonSpan / 2;
  const lon1 = lonCentre + lonSpan / 2;
  const lat0 = midLat - latSpan / 2;
  const lat1 = midLat + latSpan / 2;
  const cellX = (lon: number): number => ((lon + 180) / 360) * cols;
  const cellY = (lat: number): number => ((90 - lat) / 180) * rows;

  // Supersample and downscale: coastlines get soft photographic edges instead
  // of one-cell stair steps. Done once when the screen is laid out.
  const ss = Math.min(1.8, Math.max(1.3, Math.sqrt((width * height) / 320000)));
  const fw = Math.round(width * ss);
  const fh = Math.round(height * ss);
  const field = document.createElement('canvas');
  field.width = fw;
  field.height = fh;
  const fctx = field.getContext('2d');
  if (!fctx) return;
  const image = fctx.createImageData(fw, fh);
  const data = image.data;
  for (let y = 0; y < fh; y++) {
    const lat = lat1 - (y / fh) * (lat1 - lat0);
    const v = cellY(lat);
    for (let x = 0; x < fw; x++) {
      const lon = lon0 + (x / fw) * (lon1 - lon0);
      const u = cellX(lon);
      // Warped bilinear sampling: biome and ownership edges become continuous
      // curves that read like a painted satellite map, not a cell lattice.
      const w1 = sampleNoise(u * 0.9 + 31, v * 0.9 + 11) - 0.5;
      const w2 = sampleNoise(u * 0.9 + 89, v * 0.9 + 47) - 0.5;
      const fx = u + w1 * 2.4;
      const fy = v + w2 * 2.4;
      let x0 = Math.floor(fx);
      let y0 = Math.floor(fy);
      const tx = fx - x0;
      const ty = fy - y0;
      if (x0 < 0) x0 = 0;
      else if (x0 >= cols) x0 = cols - 1;
      if (y0 < 0) y0 = 0;
      else if (y0 >= rows) y0 = rows - 1;
      const x1 = x0 + 1 < cols ? x0 + 1 : x0;
      const y1 = y0 + 1 < rows ? y0 + 1 : y0;
      const o00 = (y0 * cols + x0) * 3;
      const o10 = (y0 * cols + x1) * 3;
      const o01 = (y1 * cols + x0) * 3;
      const o11 = (y1 * cols + x1) * 3;
      const w00 = (1 - tx) * (1 - ty);
      const w10 = tx * (1 - ty);
      const w01 = (1 - tx) * ty;
      const w11 = tx * ty;
      const wWater =
        w00 * (map.isWaterCell(y0 * cols + x0) ? 1 : 0) +
        w10 * (map.isWaterCell(y0 * cols + x1) ? 1 : 0) +
        w01 * (map.isWaterCell(y1 * cols + x0) ? 1 : 0) +
        w11 * (map.isWaterCell(y1 * cols + x1) ? 1 : 0);
      const coast = 1 - Math.abs(wWater * 2 - 1);
      let r = cellRgb[o00]! * w00 + cellRgb[o10]! * w10 + cellRgb[o01]! * w01 + cellRgb[o11]! * w11;
      let g = cellRgb[o00 + 1]! * w00 + cellRgb[o10 + 1]! * w10 + cellRgb[o01 + 1]! * w01 + cellRgb[o11 + 1]! * w11;
      let b = cellRgb[o00 + 2]! * w00 + cellRgb[o10 + 2]! * w10 + cellRgb[o01 + 2]! * w01 + cellRgb[o11 + 2]! * w11;
      if (wWater > 0.5) {
        const m = coast * 0.8;
        r += (48 - r) * m;
        g += (132 - g) * m;
        b += (160 - b) * m;
      } else if (coast > 0.01) {
        const m = coast * 0.65;
        r += (216 - r) * m;
        g += (198 - g) * m;
        b += (156 - b) * m;
      }
      // Terrain relief: grain plus broad tonal drift.
      const grain = 0.98 + sampleNoise(u * 1.7 + 3, v * 1.7 + 5) * 0.14;
      const shade = 0.96 + sampleNoise(u * 0.14 + 17, v * 0.14 + 23) * 0.18;
      // Ocean falls off toward the frame edges for depth.
      const edge = Math.min(1, Math.min(x / fw, 1 - x / fw) * 3.2 + 0.35);
      const land = map.isLandCell(y0 * cols + x0);
      const depth = land ? 1.1 : 0.88 + edge * 0.14;
      const p = (y * fw + x) * 4;
      data[p] = r * grain * shade * depth;
      data[p + 1] = g * grain * shade * depth;
      data[p + 2] = b * grain * shade * depth;
      data[p + 3] = 255;
    }
  }
  fctx.putImageData(image, 0, 0);

  // Paths are built on the supersampled field, then downscaled with the rest
  // of the artwork, so coastlines are soft curves rather than cell stairs.
  const sx = (col: number): number => (((col / cols) * 360 - 180 - lon0) / (lon1 - lon0)) * fw;
  const sy = (row: number): number => ((90 - (row / rows) * 180 - lat1) / (lat0 - lat1)) * fh;

  // Shoreline: a bright hairline with a soft outer glow.
  const shore = new Path2D();
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      const cell = row * cols + col;
      if (!map.isLandCell(cell)) continue;
      if (col > 0 && map.isWaterCell(cell - 1)) {
        shore.moveTo(sx(col), sy(row));
        shore.lineTo(sx(col), sy(row + 1));
      }
      if (col < cols - 1 && map.isWaterCell(cell + 1)) {
        shore.moveTo(sx(col + 1), sy(row));
        shore.lineTo(sx(col + 1), sy(row + 1));
      }
      if (row > 0 && map.isWaterCell(cell - cols)) {
        shore.moveTo(sx(col), sy(row));
        shore.lineTo(sx(col + 1), sy(row));
      }
      if (row < rows - 1 && map.isWaterCell(cell + cols)) {
        shore.moveTo(sx(col), sy(row + 1));
        shore.lineTo(sx(col + 1), sy(row + 1));
      }
    }
  }
  fctx.save();
  fctx.lineJoin = 'round';
  // No cell-edge outline here: the bilinear field already draws a smooth
  // coastline, and stroking the grid would put the staircase back on top.
  void shore;

  // National borders, drawn as faint map ink.
  const borders = new Path2D();
  const regionAt = (col: number, row: number): number =>
    col < 0 || row < 0 || col >= cols || row >= rows ? -1 : map.regionIndexAtCell(row * cols + col);
  const countryAt = (col: number, row: number): string | null => {
    const idx = regionAt(col, row);
    if (idx < 0) return null;
    const regionId = map.regionOrder[idx];
    return regionId ? db.regions.tryGet(regionId)?.countryId ?? null : null;
  };
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      if (countryAt(col, row) !== countryAt(col - 1, row)) {
        borders.moveTo(sx(col), sy(row));
        borders.lineTo(sx(col), sy(row + 1));
      }
      if (countryAt(col, row) !== countryAt(col, row - 1)) {
        borders.moveTo(sx(col), sy(row));
        borders.lineTo(sx(col + 1), sy(row));
      }
    }
  }
  fctx.strokeStyle = 'rgba(232, 204, 142, 0.26)';
  fctx.lineWidth = Math.max(0.9, fw * 0.0022);
  fctx.stroke(borders);
  fctx.restore();

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(field, 0, 0, width, height);

  // Cloud veil: three soft banks, matching the reference's atmosphere.
  for (const cloud of [
    { x: 0.18, y: 0.88, r: 0.72, a: 0.16 },
    { x: 0.82, y: 0.2, r: 0.55, a: 0.1 },
    { x: 0.5, y: 0.62, r: 0.5, a: 0.05 },
  ]) {
    const g = ctx.createRadialGradient(
      width * cloud.x, height * cloud.y, 0,
      width * cloud.x, height * cloud.y, Math.max(width, height) * cloud.r,
    );
    g.addColorStop(0, `rgba(214, 234, 245, ${cloud.a})`);
    g.addColorStop(0.55, `rgba(180, 208, 224, ${cloud.a * 0.35})`);
    g.addColorStop(1, 'rgba(180, 208, 224, 0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, width, height);
  }
}

/**
 * Political world map for the country selection screen.
 *
 * Painted once per screen size from the real map grid (the same bilinear
 * colour field the battlefield uses), so the selected country's territory is
 * shown in place instead of a decorative graphic. The crop runs from 84°N to
 * 58°S to skip the empty polar band, and the field is supersampled before
 * downscaling so coastlines read as drawn curves, not cell stairs.
 */
export function paintWorldMap(
  canvas: HTMLCanvasElement,
  db: GameDatabase,
  options: { width: number; height: number; highlight?: string | null },
): void {
  const width = Math.max(1, Math.round(options.width));
  const height = Math.max(1, Math.round(options.height));
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const map = db.map;
  const cols = map.grid.cols;
  const rows = map.grid.rows;

  // Country index per cell, resolved once (no per-pixel database lookups).
  const countryIndex = new Map<string, number>();
  const ownerOf = new Int16Array(cols * rows).fill(-1);
  for (const country of db.countries.all()) {
    const ci = db.countryIndex.get(country.id);
    if (ci === undefined) continue;
    countryIndex.set(country.id, ci);
    for (const regionId of db.countryRegions[ci] ?? []) {
      const ri = db.regionIndex.get(regionId);
      if (ri === undefined) continue;
      for (const cell of db.regionCells[ri] ?? []) ownerOf[cell] = ci;
    }
  }

  const countryColors = db.countries.all().map((country) => hexToRgb(country.color));
  const envField = getEnvironment(db);
  const lut = new Uint8Array(cols * rows * 3);
  for (let cell = 0; cell < cols * rows; cell++) {
    const env = envField.env[cell] ?? 0;
    const style = ENV_STYLES[env] ?? ENV_STYLES[4]!;
    const sh = envField.shade[cell] ?? 1;
    const base: [number, number, number] = [style.base[0] * sh, style.base[1] * sh, style.base[2] * sh];
    const o = cell * 3;
    const tint = ownerOf[cell]! >= 0 ? 0.1 : 0;
    let r = base[0] + 6;
    let g = base[1] + 8;
    let b = base[2] + 10;
    if (tint > 0) {
      const rgb = countryColors[ownerOf[cell]!] ?? [140, 150, 160];
      r = r * (1 - tint) + rgb[0]! * tint;
      g = g * (1 - tint) + rgb[1]! * tint;
      b = b * (1 - tint) + rgb[2]! * tint;
    }
    lut[o] = r;
    lut[o + 1] = g;
    lut[o + 2] = b;
  }

  // Crop and fit: 84°N … 58°S, contained in the panel with correct aspect.
  const latTop = 84;
  const latBottom = -58;
  const rowTop = ((90 - latTop) / 180) * rows;
  const rowBottom = ((90 - latBottom) / 180) * rows;
  const cropCols = cols;
  const cropRows = rowBottom - rowTop;
  const aspect = cropCols / cropRows;
  const mapW = Math.max(1, Math.min(width, Math.round(height * aspect)));
  const mapH = Math.max(1, Math.round(mapW / aspect));
  const offsetX = Math.round((width - mapW) / 2);
  const offsetY = Math.round((height - mapH) / 2);

  // Backdrop: deep ocean so a letterboxed panel never shows raw page black.
  const bg = ctx.createLinearGradient(0, 0, 0, height);
  bg.addColorStop(0, '#061927');
  bg.addColorStop(0.6, '#04121d');
  bg.addColorStop(1, '#020b12');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, width, height);

  const field = document.createElement('canvas');
  field.width = mapW;
  field.height = mapH;
  const fctx = field.getContext('2d');
  if (!fctx) return;
  const image = fctx.createImageData(mapW, mapH);
  const data = image.data;
  for (let y = 0; y < mapH; y++) {
    const v = rowTop + (y / mapH) * cropRows;
    for (let x = 0; x < mapW; x++) {
      const u = (x / mapW) * cols;
      // Gentle warp plus bilinear taps: smooth, organic coastlines.
      const fx = u + (sampleNoise(u * 1.2 + 21, v * 1.2 + 7) - 0.5) * 1.1;
      const fy = v + (sampleNoise(u * 1.2 + 61, v * 1.2 + 47) - 0.5) * 1.1;
      let x0 = Math.floor(fx);
      let y0 = Math.floor(fy);
      const tx = fx - x0;
      const ty = fy - y0;
      if (x0 < 0) x0 = 0;
      else if (x0 >= cols) x0 = cols - 1;
      if (y0 < 0) y0 = 0;
      else if (y0 >= rows) y0 = rows - 1;
      const x1 = x0 + 1 < cols ? x0 + 1 : x0;
      const y1 = y0 + 1 < rows ? y0 + 1 : y0;
      const o00 = (y0 * cols + x0) * 3;
      const o10 = (y0 * cols + x1) * 3;
      const o01 = (y1 * cols + x0) * 3;
      const o11 = (y1 * cols + x1) * 3;
      const w00 = (1 - tx) * (1 - ty);
      const w10 = tx * (1 - ty);
      const w01 = (1 - tx) * ty;
      const w11 = tx * ty;
      const relief = 0.96 + sampleNoise(u * 2.4 + 5, v * 2.4 + 9) * 0.16;
      const wWater =
        w00 * (map.isWaterCell(y0 * cols + x0) ? 1 : 0) +
        w10 * (map.isWaterCell(y0 * cols + x1) ? 1 : 0) +
        w01 * (map.isWaterCell(y1 * cols + x0) ? 1 : 0) +
        w11 * (map.isWaterCell(y1 * cols + x1) ? 1 : 0);
      const coast = 1 - Math.abs(wWater * 2 - 1);
      let r = (lut[o00]! * w00 + lut[o10]! * w10 + lut[o01]! * w01 + lut[o11]! * w11) * relief;
      let g = (lut[o00 + 1]! * w00 + lut[o10 + 1]! * w10 + lut[o01 + 1]! * w01 + lut[o11 + 1]! * w11) * relief;
      let b = (lut[o00 + 2]! * w00 + lut[o10 + 2]! * w10 + lut[o01 + 2]! * w01 + lut[o11 + 2]! * w11) * relief;
      if (wWater > 0.5) {
        const m = coast * 0.8;
        r += (48 - r) * m;
        g += (132 - g) * m;
        b += (160 - b) * m;
      } else if (coast > 0.01) {
        const m = coast * 0.65;
        r += (216 - r) * m;
        g += (198 - g) * m;
        b += (156 - b) * m;
      }
      const p = (y * mapW + x) * 4;
      data[p] = r;
      data[p + 1] = g;
      data[p + 2] = b;
      data[p + 3] = 255;
    }
  }
  fctx.putImageData(image, 0, 0);

  const px = (col: number): number => (col / cols) * mapW;
  const py = (row: number): number => ((row - rowTop) / cropRows) * mapH;

  // Selected territory: a translucent tactical green wash over its cells.
  const highlightCi = options.highlight ? countryIndex.get(options.highlight) : undefined;
  const outline = new Path2D();
  const highlight = new Path2D();
  if (highlightCi !== undefined) {
    for (let row = 0; row < rows; row++) {
      for (let col = 0; col < cols; col++) {
        const cell = row * cols + col;
        if (ownerOf[cell] !== highlightCi) continue;
        highlight.rect(px(col), py(row), px(col + 1) - px(col) + 0.4, py(row + 1) - py(row) + 0.4);
        if (col > 0 && ownerOf[cell - 1] !== highlightCi) {
          outline.moveTo(px(col), py(row));
          outline.lineTo(px(col), py(row + 1));
        }
        if (col < cols - 1 && ownerOf[cell + 1] !== highlightCi) {
          outline.moveTo(px(col + 1), py(row));
          outline.lineTo(px(col + 1), py(row + 1));
        }
        if (row > 0 && ownerOf[cell - cols] !== highlightCi) {
          outline.moveTo(px(col), py(row));
          outline.lineTo(px(col + 1), py(row));
        }
        if (row < rows - 1 && ownerOf[cell + cols] !== highlightCi) {
          outline.moveTo(px(col), py(row + 1));
          outline.lineTo(px(col + 1), py(row + 1));
        }
      }
    }
    fctx.save();
    fctx.fillStyle = 'rgba(64, 210, 128, 0.34)';
    fctx.fill(highlight);
    fctx.strokeStyle = 'rgba(126, 255, 178, 0.95)';
    fctx.lineWidth = Math.max(1.2, mapW * 0.004);
    fctx.shadowColor = 'rgba(90, 255, 160, 0.85)';
    fctx.shadowBlur = Math.max(3, mapW * 0.012);
    fctx.stroke(outline);
    fctx.restore();
  }

  // National borders as fine map ink.
  const borders = new Path2D();
  const ownerAt = (col: number, row: number): number =>
    col < 0 || row < 0 || col >= cols || row >= rows ? -1 : ownerOf[row * cols + col]!;
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      const own = ownerAt(col, row);
      if (own < 0) continue;
      if (ownerAt(col - 1, row) !== own) {
        borders.moveTo(px(col), py(row));
        borders.lineTo(px(col), py(row + 1));
      }
      if (ownerAt(col, row - 1) !== own) {
        borders.moveTo(px(col), py(row));
        borders.lineTo(px(col + 1), py(row));
      }
    }
  }
  fctx.strokeStyle = 'rgba(226, 238, 244, 0.2)';
  fctx.lineWidth = Math.max(0.7, mapW * 0.0022);
  fctx.stroke(borders);

  // Graticule over the field only.
  fctx.save();
  fctx.beginPath();
  fctx.rect(0, 0, mapW, mapH);
  fctx.clip();
  fctx.strokeStyle = 'rgba(150, 210, 235, 0.1)';
  fctx.lineWidth = 1;
  for (let lon = -150; lon <= 150; lon += 30) {
    const gx = ((lon + 180) / 360) * mapW;
    fctx.beginPath();
    fctx.moveTo(gx, 0);
    fctx.lineTo(gx, mapH);
    fctx.stroke();
  }
  for (let lat = -40; lat <= 80; lat += 20) {
    const gy = py(((90 - lat) / 180) * rows);
    fctx.beginPath();
    fctx.moveTo(0, gy);
    fctx.lineTo(mapW, gy);
    fctx.stroke();
  }
  fctx.restore();

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(field, offsetX, offsetY, mapW, mapH);

  // Frame the chart: hairline + edge shading so the panel reads as a table.
  ctx.save();
  ctx.beginPath();
  ctx.rect(offsetX, offsetY, mapW, mapH);
  ctx.clip();
  const vignette = ctx.createRadialGradient(
    offsetX + mapW / 2, offsetY + mapH / 2, Math.min(mapW, mapH) * 0.36,
    offsetX + mapW / 2, offsetY + mapH / 2, Math.max(mapW, mapH) * 0.72,
  );
  vignette.addColorStop(0, 'rgba(2, 10, 16, 0)');
  vignette.addColorStop(1, 'rgba(2, 10, 16, 0.55)');
  ctx.fillStyle = vignette;
  ctx.fillRect(offsetX, offsetY, mapW, mapH);
  ctx.restore();
  ctx.strokeStyle = 'rgba(139, 217, 247, 0.22)';
  ctx.lineWidth = 1;
  ctx.strokeRect(offsetX + 0.5, offsetY + 0.5, mapW - 1, mapH - 1);
}

export { latLonToWorld };
