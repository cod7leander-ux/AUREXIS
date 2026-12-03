import type { GameDatabase } from '../data/database';
import type { Camera } from '../render/camera';
import type { Renderer, SelectionState } from '../render/renderer';
import type { Simulation } from '../sim/simulation';
import type { AssetManager } from '../assets/assetRegistry';
import type { AudioSystem } from '../audio/audio';
import type { InputMode } from '../input/input';
import { i18n, t, LOCALES, type Locale } from '../i18n/i18n';
import { el, button, row, section, progressBar, badge, fmt, clear } from './dom';
import { clamp } from '../core/util';
import { issueOrder, stopUnit, maxWeaponRange } from '../sim/movement';
import { isAtWar } from '../world/state';
import { latLonToWorld } from '../geo/coords';
import { canProduceUnit, canConstructBuilding } from '../sim/units';
import { enqueueProduction, cancelProduction } from '../sim/production';
import { availableTechs, startResearch, cancelResearch } from '../sim/research';
import { performDiplomacy, relationsOf } from '../sim/diplomacy';
import { averageSupply } from '../sim/logistics';
import { listSaves, deleteSave, serializeState, deserializeSave } from '../save/saveGame';
import type { UnitState } from '../world/state';
import { getLogEntries } from '../core/log';

export interface GameShell {
  db: GameDatabase;
  camera: Camera;
  renderer: Renderer;
  assets: AssetManager;
  audio: AudioSystem;
  sim: Simulation | null;
  startCampaign(countryId: string, state?: import('../world/state').GameState): void;
  saveSlot(slot: string): void;
  loadSlot(slot: string): void;
  setLocale(locale: Locale): void;
  setInputMode(mode: InputMode): void;
  toggleDebug(): void;
  debugEnabled: boolean;
}

type TabId = 'selection' | 'overview' | 'army' | 'production' | 'research' | 'diplomacy' | 'economy' | 'logistics' | 'intel';

const TABS: Array<{ id: TabId; key: string }> = [
  { id: 'selection', key: 'panel.selection' },
  { id: 'overview', key: 'panel.overview' },
  { id: 'army', key: 'panel.army' },
  { id: 'production', key: 'panel.production' },
  { id: 'research', key: 'panel.research' },
  { id: 'diplomacy', key: 'panel.diplomacy' },
  { id: 'economy', key: 'panel.economy' },
  { id: 'logistics', key: 'panel.logistics' },
  { id: 'intel', key: 'panel.intel' },
];

interface Toast {
  node: HTMLElement;
  expires: number;
}

/**
 * DOM-based strategic UI. Reads simulation state and issues commands through
 * simulation APIs; it contains no combat/economy rules of its own. Layout uses
 * logical CSS properties, so Persian runs right-to-left without extra code.
 */
export class GameUI {
  readonly selection: SelectionState = { unitIds: [], regionId: null, cityId: null, hoverUnitId: null };
  private root: HTMLElement;
  private shell: GameShell;
  private canvas: HTMLCanvasElement;
  private topbar: HTMLElement;
  private tabbar: HTMLElement;
  private panel: HTMLElement;
  private bottom: HTMLElement;
  private toasts: HTMLElement;
  private modalRoot: HTMLElement;
  private minimap: HTMLCanvasElement;
  private activeTab: TabId = 'overview';
  private productionCityId: string | null = null;
  private toastList: Toast[] = [];
  private refreshTimer = 0;
  private orderKind: 'move' | 'attack' | 'capture' | null = null;
  private lastSidebarBuild = 0;
  private listeners: Array<() => void> = [];
  private simListeners: Array<() => void> = [];

  constructor(root: HTMLElement, shell: GameShell, canvas: HTMLCanvasElement) {
    this.root = root;
    this.shell = shell;
    this.canvas = canvas;
    this.minimap = el('canvas', { class: 'minimap-canvas', attrs: { width: 220, height: 110 } });
    this.topbar = el('header', { class: 'topbar' });
    this.tabbar = el('nav', { class: 'tabbar' });
    this.panel = el('div', { class: 'panel-body' });
    this.bottom = el('footer', { class: 'bottombar' });
    this.toasts = el('div', { class: 'toasts' });
    this.modalRoot = el('div', { class: 'modal-root' });
    this.build();
    document.documentElement.dir = i18n.dir;
    document.documentElement.lang = i18n.locale;
    this.listeners.push(
      i18n.onChange(() => {
        this.rebuildChrome();
        this.refresh(true);
      }),
    );
  }

  private build(): void {
    clear(this.root);
    const mapWrap = el('div', { class: 'map-wrap' }, [
      this.canvas,
      el('div', { class: 'minimap' }, [
        this.minimap,
        el('div', { class: 'minimap-label', text: t('panel.world') }),
      ]),
      el('div', { class: 'map-hint', text: t('game.tutorialHint') }),
    ]);
    const workspace = el('div', { class: 'workspace' }, [
      el('aside', { class: 'sidebar' }, [
        el('div', { class: 'sidebar-title', text: t('app.title') }),
        this.tabbar,
        this.panel,
      ]),
      mapWrap,
    ]);
    this.root.appendChild(el('div', { class: 'game-ui' }, [this.topbar, workspace, this.bottom, this.toasts, this.modalRoot]));
    this.rebuildChrome();
    this.minimap.addEventListener('pointerdown', (event) => {
      const p = this.shell.renderer.minimapClick(this.minimap, event.clientX, event.clientY);
      this.shell.camera.focusWorld(p.x, p.y, Math.max(this.shell.camera.zoom, 0.12));
      this.refresh(true);
    });
  }

  private rebuildChrome(): void {
    this.buildTopbar();
    this.buildTabs();
  }

  private buildTopbar(): void {
    clear(this.topbar);
    const sim = this.shell.sim;
    const state = sim?.ctx.state;
    const playerDef = state ? this.shell.db.countries.get(state.playerCountryId) : null;
    this.topbar.appendChild(
      el('div', { class: 'brand' }, [
        el('span', { class: 'brand-mark', text: '◈' }),
        el('span', { class: 'brand-name', text: t('app.title') }),
      ]),
    );
    this.topbar.appendChild(
      el('div', { class: 'country-chip' }, [
        playerDef ? el('span', { class: 'flag-dot', style: { background: playerDef.color } }) : null,
        el('span', { text: playerDef ? t(playerDef.nameKey) : t('game.selectCountry') }),
      ]),
    );
    if (state && sim) {
      const clock = sim.ctx.clock;
      this.topbar.appendChild(el('div', { class: 'date-chip' }, [el('span', { text: clock.formatDate() })]));
      const resources = ['money', 'fuel', 'ammunition', 'industry'];
      for (const rid of resources) {
        const def = this.shell.db.resources.tryGet(rid);
        if (!def) continue;
        this.topbar.appendChild(
          el('div', { class: 'resource-chip', title: t(def.nameKey) }, [
            el('span', { class: 'resource-icon', text: rid === 'money' ? '¤' : rid === 'fuel' ? '⛽' : rid === 'ammunition' ? '▮' : '⚙' }),
            el('span', { text: fmt(state.countries[state.playerCountryId]?.resources[rid] ?? 0) }),
          ]),
        );
      }
      const speeds: Array<{ speed: 0 | 1 | 2 | 4 | 8; label: string }> = [
        { speed: 0, label: '❚❚' },
        { speed: 1, label: '1×' },
        { speed: 2, label: '2×' },
        { speed: 4, label: '4×' },
        { speed: 8, label: '8×' },
      ];
      const controls = el('div', { class: 'time-controls' });
      for (const entry of speeds) {
        const active = entry.speed === 0 ? sim.ctx.clock.paused : !sim.ctx.clock.paused && sim.ctx.clock.speed === entry.speed;
        controls.appendChild(
          button(entry.label, () => {
            if (entry.speed === 0) sim.setPaused(true);
            else {
              sim.setPaused(false);
              sim.setSpeed(entry.speed);
            }
            this.refresh(true);
          }, { class: `btn time-btn ${active ? 'active' : ''}`, title: t(entry.speed === 0 ? 'ui.pause' : 'ui.speed') }),
        );
      }
      this.topbar.appendChild(controls);
    }
    this.topbar.appendChild(
      el('div', { class: 'top-actions' }, [
        button(t('ui.save'), () => this.openSaveLoad(), { class: 'btn btn-ghost' }),
        button(t('ui.menu'), () => this.openMainMenu(), { class: 'btn btn-ghost' }),
      ]),
    );
  }

  private buildTabs(): void {
    clear(this.tabbar);
    for (const tab of TABS) {
      this.tabbar.appendChild(
        button(t(tab.key), () => {
          this.activeTab = tab.id;
          this.refresh(true);
        }, { class: `tab ${this.activeTab === tab.id ? 'active' : ''}` }),
      );
    }
  }

  attachSimulation(sim: Simulation): void {
    this.detachSimulation();
    const ctx = sim.ctx;
    this.simListeners.push(
      ctx.events.on('ui:notify', (n) => {
        this.toast(t(n.textKey, n.params), n.level ?? 'info');
      }),
    );
    this.simListeners.push(
      ctx.events.on('event:world', (e) => {
        this.toast(`${t(e.titleKey)} — ${t(e.bodyKey)}`, 'info', 8000);
      }),
    );
    this.simListeners.push(
      ctx.events.on('region:captured', () => {
        this.shell.renderer.invalidatePolitical();
      }),
    );
    this.simListeners.push(
      ctx.events.on('sim:day', () => {
        this.refresh(true);
      }),
    );
    this.simListeners.push(
      ctx.events.on('production:complete', () => this.refresh(true)),
    );
    this.refresh(true);
  }

  detachSimulation(): void {
    for (const off of this.simListeners) off();
    this.simListeners = [];
  }

  // ---- Interaction ----

  tap(world: { x: number; y: number }, screen: { x: number; y: number }, shift: boolean): void {
    const sim = this.shell.sim;
    if (!sim) return;
    const ctx = sim.ctx;
    const unit = this.shell.renderer.unitAtScreen(ctx, screen.x, screen.y);
    if (unit) {
      if (shift && unit.ownerId === ctx.state.playerCountryId) {
        if (this.selection.unitIds.includes(unit.id)) this.selection.unitIds = this.selection.unitIds.filter((id) => id !== unit.id);
        else this.selection.unitIds.push(unit.id);
      } else {
        this.selection.unitIds = unit.ownerId === ctx.state.playerCountryId ? [unit.id] : [];
        this.selection.regionId = unit.regionId;
        this.selection.cityId = null;
      }
      this.activeTab = 'selection';
      this.refresh(true);
      return;
    }
    const cell = this.shell.db.map.cellIndexOfWorld(world);
    const regionIdx = this.shell.db.map.regionIndexAtCell(cell);
    const regionId = regionIdx >= 0 ? this.shell.db.regionOrder[regionIdx] ?? null : null;
    this.selection.regionId = regionId;
    this.selection.cityId = null;
    this.selection.unitIds = [];
    const city = this.cityAtWorld(world);
    if (city) this.selection.cityId = city;
    this.activeTab = 'selection';
    this.refresh(true);
  }

  private cityAtWorld(world: { x: number; y: number }): string | null {
    let best: { id: string; d: number } | null = null;
    const view = this.shell.camera.view();
    const thresholdKm = 18 / view.scale;
    for (const city of this.shell.db.cities.all()) {
      const p = latLonToWorld({ lat: city.lat, lon: city.lon });
      const d = Math.hypot(p.x - world.x, p.y - world.y);
      if (d < thresholdKm && (!best || d < best.d)) best = { id: city.id, d };
    }
    return best?.id ?? null;
  }

  setOrderKind(kind: 'move' | 'attack' | 'capture' | null): void {
    this.orderKind = kind;
    this.shell.setInputMode(kind ? 'order' : 'inspect');
    this.refresh(true);
  }

  applyOrder(world: { x: number; y: number }, screen: { x: number; y: number }): void {
    const sim = this.shell.sim;
    if (!sim) return;
    const ctx = sim.ctx;
    const units = this.selection.unitIds
      .map((id) => ctx.unitIndex.get(id))
      .filter((u): u is UnitState => !!u);
    if (units.length === 0) {
      this.toast(t('notify.invalidTarget'), 'warn');
      return;
    }
    let changed = false;
    if (this.orderKind === 'move') {
      for (const unit of units) changed = issueOrder(ctx, unit, { type: 'move', x: world.x, y: world.y }) || changed;
    } else if (this.orderKind === 'capture') {
      const cell = this.shell.db.map.cellIndexOfWorld(world);
      const idx = this.shell.db.map.regionIndexAtCell(cell);
      const regionId = idx >= 0 ? this.shell.db.regionOrder[idx] ?? null : null;
      for (const unit of units) changed = issueOrder(ctx, unit, { type: 'capture', x: world.x, y: world.y, regionId: regionId ?? undefined }) || changed;
    } else if (this.orderKind === 'attack') {
      const target = this.shell.renderer.unitAtScreen(ctx, screen.x, screen.y, 26);
      if (!target || !isAtWar(ctx.state, ctx.state.playerCountryId, target.ownerId)) {
        this.toast(t('notify.needWar'), 'warn');
        this.setOrderKind(null);
        return;
      }
      for (const unit of units) changed = issueOrder(ctx, unit, { type: 'attack', targetId: target.id }) || changed;
    }
    this.toast(t(changed ? 'notify.orderIssued' : 'notify.actionsBlocked'), changed ? 'info' : 'warn');
    this.setOrderKind(null);
    this.refresh(true);
  }

  setSelectionBox(start: { x: number; y: number }, end: { x: number; y: number }, shift: boolean): void {
    const sim = this.shell.sim;
    if (!sim) return;
    const ctx = sim.ctx;
    const camera = this.shell.camera;
    const minX = Math.min(start.x, end.x);
    const maxX = Math.max(start.x, end.x);
    const minY = Math.min(start.y, end.y);
    const maxY = Math.max(start.y, end.y);
    const ids: number[] = [];
    for (const unit of ctx.state.units) {
      if (unit.ownerId !== ctx.state.playerCountryId || unit.status === 'destroyed') continue;
      const p = camera.worldToScreen({ x: unit.x, y: unit.y });
      if (p.x >= minX && p.x <= maxX && p.y >= minY && p.y <= maxY) ids.push(unit.id);
    }
    this.selection.unitIds = shift ? [...new Set([...this.selection.unitIds, ...ids])] : ids;
    this.activeTab = 'selection';
    this.refresh(true);
  }

  hoverUnit(world: { x: number; y: number }, screen: { x: number; y: number } | null): void {
    const sim = this.shell.sim;
    if (!sim || !screen) {
      this.selection.hoverUnitId = null;
      return;
    }
    const unit = this.shell.renderer.unitAtScreen(sim.ctx, screen.x, screen.y);
    this.selection.hoverUnitId = unit?.id ?? null;
    void world;
  }

  // ---- Panels ----

  refresh(force = false): void {
    const now = performance.now();
    if (!force && now - this.lastSidebarBuild < 400) return;
    this.lastSidebarBuild = now;
    this.buildTopbar();
    this.buildTabs();
    this.renderSidebar();
    this.renderBottom();
    this.renderMinimap();
  }

  private renderMinimap(): void {
    const sim = this.shell.sim;
    if (!sim) return;
    this.shell.renderer.renderMinimap(this.minimap, sim.ctx);
  }

  private renderSidebar(): void {
    clear(this.panel);
    const sim = this.shell.sim;
    if (!sim) {
      this.panel.appendChild(
        section('panel.overview', [el('p', { class: 'hint', text: t('game.selectCountryHint') })]),
      );
      return;
    }
    const ctx = sim.ctx;
    const playerId = ctx.state.playerCountryId;
    switch (this.activeTab) {
      case 'selection':
        this.renderSelection(ctx, playerId);
        break;
      case 'overview':
        this.renderOverview(ctx, playerId);
        break;
      case 'army':
        this.renderArmy(ctx, playerId);
        break;
      case 'production':
        this.renderProduction(ctx, playerId);
        break;
      case 'research':
        this.renderResearch(ctx, playerId);
        break;
      case 'diplomacy':
        this.renderDiplomacy(ctx, playerId);
        break;
      case 'economy':
        this.renderEconomy(ctx, playerId);
        break;
      case 'logistics':
        this.renderLogistics(ctx, playerId);
        break;
      case 'intel':
        this.renderIntel(ctx, playerId);
        break;
      default:
        break;
    }
  }

  private renderSelection(ctx: Simulation['ctx'], playerId: string): void {
    const unitId = this.selection.unitIds[0];
    if (unitId !== undefined) {
      const unit = ctx.unitIndex.get(unitId);
      if (unit) {
        this.renderUnit(ctx, unit);
        return;
      }
    }
    if (this.selection.cityId) {
      this.renderCity(ctx, this.selection.cityId, playerId);
      return;
    }
    if (this.selection.regionId) {
      this.renderRegion(ctx, this.selection.regionId);
      return;
    }
    this.panel.appendChild(
      section('panel.selection', [
        el('p', { class: 'hint', text: t('game.tutorialHint') }),
      ]),
    );
  }

  private renderUnit(ctx: Simulation['ctx'], unit: UnitState): void {
    const def = ctx.db.units.get(unit.defId);
    const owner = ctx.db.countries.get(unit.ownerId);
    const region = unit.regionId ? ctx.db.regions.tryGet(unit.regionId) : null;
    this.panel.appendChild(
      section('panel.unit', [
        el('div', { class: 'entity-title' }, [
          el('span', { class: 'entity-name', text: t(def.nameKey) }),
          badge(t(`category.${def.category}`), 'neutral'),
        ]),
        el('p', { class: 'hint', text: `${t(owner.nameKey)} · ${region ? t(region.nameKey) : t('ui.unknown')}` }),
        row('header.status', t(`order.${unit.status === 'moving' ? 'moving' : unit.status === 'engaged' ? 'engaged' : unit.status === 'resupplying' ? 'resupplying' : 'idle'}`)),
        row('header.hp', `${Math.round(unit.hp)} / ${unit.maxHp}`),
        progressBar(unit.hp / unit.maxHp),
        row('header.fuel', `${Math.round(unit.fuel)} / ${unit.maxFuel}`),
        progressBar(unit.fuel / unit.maxFuel),
        row('header.ammo', `${Math.round(unit.ammo)} / ${unit.maxAmmo}`),
        progressBar(unit.ammo / unit.maxAmmo),
        row('header.morale', `${Math.round(unit.morale)}`),
        progressBar(unit.morale / 100),
        row('header.readiness', `${Math.round(unit.readiness * 100)}%`),
        progressBar(unit.readiness),
        row('header.armor', String(def.armor)),
        row('header.unitSpeed', `${def.speedKmh} km/h`),
        row('header.vision', `${def.visionKm} km`),
        row('header.range', `${maxWeaponRange(ctx, unit)} km`),
      ]),
    );
    this.panel.appendChild(
      section('header.weapons', this.weaponRows(ctx, def.weaponIds)),
    );
    this.panel.appendChild(
      section('header.sensors', def.sensorIds.map((sid) => {
        const sensor = ctx.db.sensors.tryGet(sid);
        return sensor ? row(t(sensor.nameKey), `${sensor.rangeKm} km`) : null;
      })),
    );
    this.panel.appendChild(
      el('div', { class: 'action-grid' }, [
        button(t('order.stop'), () => {
          for (const id of this.selection.unitIds) {
            const u = ctx.unitIndex.get(id);
            if (u) stopUnit(u);
          }
          this.refresh(true);
        }),
        button(t('order.retreat'), () => this.retreatSelection()),
        button(t('order.move'), () => this.setOrderKind('move'), { class: `btn ${this.orderKind === 'move' ? 'active' : ''}` }),
        button(t('order.attack'), () => this.setOrderKind('attack'), { class: `btn ${this.orderKind === 'attack' ? 'active' : ''}` }),
        button(t('order.capture'), () => this.setOrderKind('capture'), { class: `btn ${this.orderKind === 'capture' ? 'active' : ''}` }),
        button(t('ui.select'), () => {
          this.shell.camera.focusWorld(unit.x, unit.y, Math.max(this.shell.camera.zoom, 0.5));
        }),
      ]),
    );
  }

  private weaponRows(ctx: Simulation['ctx'], ids: string[]): HTMLElement[] {
    const rows: HTMLElement[] = [];
    for (const wid of ids) {
      const weapon = ctx.db.weapons.tryGet(wid);
      if (!weapon) continue;
      rows.push(
        el('div', { class: 'weapon-row' }, [
          el('div', { class: 'weapon-name', text: t(weapon.nameKey) }),
          el('div', { class: 'weapon-stats', text: `${t('header.range')} ${weapon.rangeKm} km · ${t('header.damage')} ${weapon.damage} · ${t('header.accuracy')} ${Math.round(weapon.accuracy * 100)}%` }),
        ]),
      );
    }
    return rows.length ? rows : [el('p', { class: 'hint', text: t('ui.none') })];
  }

  private retreatSelection(): void {
    const sim = this.shell.sim;
    if (!sim) return;
    const ctx = sim.ctx;
    for (const id of this.selection.unitIds) {
      const unit = ctx.unitIndex.get(id);
      if (!unit) continue;
      const base = unit.baseCityId ? ctx.db.cities.tryGet(unit.baseCityId) : null;
      const fallbackId = Object.values(ctx.state.cities).find((c) => c.ownerId === unit.ownerId)?.id;
      const city = base ?? (fallbackId ? ctx.db.cities.tryGet(fallbackId) : null);
      if (!city) continue;
      const target = latLonToWorld({ lat: city.lat, lon: city.lon });
      issueOrder(ctx, unit, { type: 'retreat', x: target.x, y: target.y });
    }
    this.refresh(true);
  }

  private renderRegion(ctx: Simulation['ctx'], regionId: string): void {
    const region = ctx.state.regions[regionId];
    const def = ctx.db.regions.get(regionId);
    if (!region) return;
    const owner = ctx.db.countries.get(def.countryId);
    const controller = ctx.db.countries.get(region.controllerId);
    const cities = this.shell.db.regionCities[region.regionIndex] ?? [];
    const neighbors = this.shell.db.regionNeighbors[region.regionIndex] ?? [];
    this.panel.appendChild(
      section('panel.region', [
        el('div', { class: 'entity-title' }, [
          el('span', { class: 'entity-name', text: t(def.nameKey) }),
          region.contested ? badge(t('order.engaged'), 'bad') : null,
        ]),
        row('header.owner', t(owner.nameKey)),
        row('header.controller', t(controller.nameKey)),
        row('header.control', `${Math.round(region.control * 100)}%`),
        progressBar(region.control),
        row('header.supply', `${Math.round(region.supply * 100)}%`),
        progressBar(region.supply),
        row('header.population', fmt(region.population)),
        row('header.terrain', t(`terrain.${def.terrain}`)),
        row('header.value', def.strategicValue.toFixed(1)),
      ]),
    );
    this.panel.appendChild(
      section('panel.city', cities.length ? cities.map((cid) => {
        const cdef = this.shell.db.cities.get(cid);
        return button(t(cdef.nameKey), () => {
          this.selection.cityId = cid;
          this.refresh(true);
        }, { class: 'btn btn-list' });
      }) : [el('p', { class: 'hint', text: t('ui.none') })]),
    );
    this.panel.appendChild(
      section('header.neighbors', neighbors.map((idx) => {
        const rid = this.shell.db.regionOrder[idx];
        const r = rid ? this.shell.db.regions.get(rid) : null;
        return r ? button(t(r.nameKey), () => {
          this.selection.regionId = rid ?? null;
          this.refresh(true);
        }, { class: 'btn btn-list' }) : null;
      })),
    );
  }

  private renderCity(ctx: Simulation['ctx'], cityId: string, playerId: string): void {
    const city = ctx.state.cities[cityId];
    const def = this.shell.db.cities.tryGet(cityId);
    if (!city || !def) return;
    const owner = ctx.db.countries.get(city.ownerId);
    const region = this.shell.db.regions.get(city.regionId);
    const buildings = ctx.state.buildings.filter((b) => b.cityId === cityId);
    this.panel.appendChild(
      section('panel.city', [
        el('div', { class: 'entity-title' }, [
          el('span', { class: 'entity-name', text: t(def.nameKey) }),
          city.isCapital ? badge(t('header.value'), 'good') : null,
        ]),
        row('header.owner', t(owner.nameKey)),
        row('header.region', region ? t(region.nameKey) : t('ui.unknown')),
        row('header.population', fmt(city.population)),
        row('header.income', fmt(city.economy)),
      ]),
    );
    this.panel.appendChild(
      el('div', { class: 'action-grid' }, [
        button(t('panel.production'), () => {
          this.productionCityId = cityId;
          this.activeTab = 'production';
          this.refresh(true);
        }, { disabled: city.ownerId !== playerId }),
        el('span', { class: 'hint', text: `${t('header.buildings')}: ${buildings.length}` }),
      ]),
    );
    this.panel.appendChild(
      section('panel.bases', buildings.map((b) => {
        const bdef = ctx.db.buildings.get(b.defId);
        return row(t(bdef.nameKey), `${Math.round(b.hp)}/${b.maxHp}`);
      })),
    );
    if (city.queue.length > 0) {
      this.panel.appendChild(
        section('header.queue', city.queue.map((entry) => {
          const d = entry.kind === 'unit' ? ctx.db.units.get(entry.defId) : ctx.db.buildings.get(entry.defId);
          return row(t(d.nameKey), `${Math.ceil(entry.remainingHours)} h`);
        })),
      );
    }
  }

  private renderOverview(ctx: Simulation['ctx'], playerId: string): void {
    const country = ctx.state.countries[playerId];
    const def = ctx.db.countries.get(playerId);
    const units = ctx.state.units.filter((u) => u.ownerId === playerId).length;
    const regions = Object.values(ctx.state.regions).filter((r) => r.controllerId === playerId).length;
    const cities = Object.values(ctx.state.cities).filter((c) => c.ownerId === playerId).length;
    this.panel.appendChild(
      section('panel.country', [
        el('div', { class: 'entity-title' }, [
          el('span', { class: 'flag-dot', style: { background: def.color } }),
          el('span', { class: 'entity-name', text: t(def.nameKey) }),
        ]),
        row('stat.population', fmt(def.population)),
        row('stat.gdp', fmt(def.gdp)),
        row('stat.stability', `${Math.round(country.stability)}%`),
        progressBar(country.stability / 100),
        row('stat.weariness', `${Math.round(country.warWeariness)}%`),
        row('stat.income', fmt(country.dailyIncome)),
        row('stat.expenses', fmt(country.dailyExpenses)),
        row('header.supply', `${Math.round(averageSupply(ctx, playerId) * 100)}%`),
      ]),
    );
    this.panel.appendChild(
      section('header.units', [
        row('stat.units', String(units)),
        row('stat.regions', String(regions)),
        row('stat.cities', String(cities)),
        row('panel.army', String(ctx.state.units.filter((u) => u.ownerId === playerId && u.status === 'engaged').length)),
      ]),
    );
    this.panel.appendChild(
      section('header.resources', ['money', 'fuel', 'ammunition', 'materials', 'manpower', 'energy', 'rareEarth', 'industry'].map((rid) => {
        const rdef = ctx.db.resources.tryGet(rid);
        return rdef ? row(t(rdef.nameKey), fmt(country.resources[rid] ?? 0)) : null;
      })),
    );
    this.appendEventLog(ctx);
  }

  private appendEventLog(ctx: Simulation['ctx']): void {
    const log = ctx.state.eventState.log.slice(-6).reverse();
    this.panel.appendChild(
      section('panel.events', log.length ? log.map((entry) => el('div', { class: 'event-row' }, [
        el('span', { class: 'event-date', text: `D${Math.floor(entry.tick / 1440)}` }),
        el('span', { text: t(entry.titleKey) }),
      ])) : [el('p', { class: 'hint', text: t('ui.none') })]),
    );
  }

  private renderArmy(ctx: Simulation['ctx'], playerId: string): void {
    const units = ctx.state.units.filter((u) => u.ownerId === playerId);
    const byDomain: Record<string, UnitState[]> = { land: [], air: [], sea: [] };
    for (const unit of units) {
      const domain = ctx.db.units.get(unit.defId).domain;
      byDomain[domain].push(unit);
    }
    for (const [domain, list] of Object.entries(byDomain)) {
      const grouped = new Map<string, UnitState[]>();
      for (const unit of list) {
        const arr = grouped.get(unit.defId) ?? [];
        arr.push(unit);
        grouped.set(unit.defId, arr);
      }
      this.panel.appendChild(
        section(`category.${domain}`, grouped.size ? [...grouped.entries()].map(([defId, group]) => {
          const def = ctx.db.units.get(defId);
          const avgHp = group.reduce((a, u) => a + u.hp / u.maxHp, 0) / group.length;
          return el('button', {
            class: 'btn btn-list army-row',
            on: {
              click: () => {
                this.selection.unitIds = group.length ? [group[0]!.id] : [];
                this.activeTab = 'selection';
                this.refresh(true);
              },
            },
          }, [
            el('span', { text: `${t(def.nameKey)} ×${group.length}` }),
            el('span', { class: 'army-hp', text: `${Math.round(avgHp * 100)}%` }),
          ]);
        }) : [el('p', { class: 'hint', text: t('ui.none') })]),
      );
    }
  }

  private renderProduction(ctx: Simulation['ctx'], playerId: string): void {
    const cities = Object.values(ctx.state.cities).filter((c) => c.ownerId === playerId);
    if (cities.length === 0) {
      this.panel.appendChild(el('p', { class: 'hint', text: t('ui.none') }));
      return;
    }
    if (!this.productionCityId || !ctx.state.cities[this.productionCityId] || ctx.state.cities[this.productionCityId]!.ownerId !== playerId) {
      this.productionCityId = cities[0]!.id;
    }
    const cityId = this.productionCityId;
    const city = ctx.state.cities[cityId]!;
    const cityDef = this.shell.db.cities.get(cityId);

    this.panel.appendChild(
      section('panel.production', [
        el('div', { class: 'entity-title' }, [el('span', { class: 'entity-name', text: t(cityDef.nameKey) })]),
        el('select', {
          class: 'select',
          on: {
            change: (event) => {
              this.productionCityId = (event.target as HTMLSelectElement).value;
              this.refresh(true);
            },
          },
        }, cities.map((c) => {
          const d = this.shell.db.cities.get(c.id);
          return el('option', { text: t(d.nameKey), attrs: { value: c.id, selected: c.id === cityId } });
        })),
        el('p', { class: 'hint', text: `${t('header.queue')}: ${city.queue.length}` }),
      ]),
    );

    for (const category of ['ground', 'air', 'naval', 'airDefense'] as const) {
      const defs = ctx.db.units.all().filter((u) => u.category === category);
      if (defs.length === 0) continue;
      this.panel.appendChild(
        section(`category.${category}`, defs.map((def) => {
          const check = canProduceUnit(ctx, cityId, playerId, def.id);
          const affordable = Object.entries(def.cost).every(([rid, amount]) => (ctx.state.countries[playerId]!.resources[rid] ?? 0) >= amount);
          return el('button', {
            class: 'btn btn-produce',
            attrs: { disabled: !check.ok || !affordable },
            title: check.ok ? `${t('header.cost')}: ${Object.entries(def.cost).map(([r, a]) => `${t(`resource.${r}`)} ${a}`).join(', ')}, ${def.buildTimeHours}h` : check.reason ?? '',
            on: {
              click: () => {
                const result = enqueueProduction(ctx, cityId, 'unit', def.id);
                this.toast(result.ok ? t('notify.orderIssued') : t('notify.actionsBlocked'), result.ok ? 'info' : 'warn');
                this.refresh(true);
              },
            },
          }, [
            el('span', { text: t(def.nameKey) }),
            el('span', { class: 'produce-meta', text: `${def.buildTimeHours}h` }),
          ]);
        })),
      );
    }

    this.panel.appendChild(
      section('header.buildings', ctx.db.buildings.all().map((def) => {
        const check = canConstructBuilding(ctx, cityId, playerId, def.id);
        return el('button', {
          class: 'btn btn-produce',
          attrs: { disabled: !check.ok },
          title: check.ok ? `${t('header.cost')}: ${Object.entries(def.cost).map(([r, a]) => `${t(`resource.${r}`)} ${a}`).join(', ')}` : check.reason ?? '',
          on: {
            click: () => {
              const result = enqueueProduction(ctx, cityId, 'building', def.id);
              this.toast(result.ok ? t('notify.orderIssued') : t('notify.actionsBlocked'), result.ok ? 'info' : 'warn');
              this.refresh(true);
            },
          },
        }, [
          el('span', { text: t(def.nameKey) }),
          el('span', { class: 'produce-meta', text: `${def.buildTimeHours}h` }),
        ]);
      })),
    );

    this.panel.appendChild(
      section('header.queue', city.queue.length ? city.queue.map((entry) => {
        const d = entry.kind === 'unit' ? ctx.db.units.get(entry.defId) : ctx.db.buildings.get(entry.defId);
        return el('div', { class: 'queue-row' }, [
          el('span', { text: t(d.nameKey) }),
          el('span', { text: `${Math.ceil(entry.remainingHours)}h` }),
          button('×', () => {
            cancelProduction(ctx, entry.id);
            this.refresh(true);
          }, { class: 'btn btn-small' }),
        ]);
      }) : [el('p', { class: 'hint', text: t('ui.none') })]),
    );
  }

  private renderResearch(ctx: Simulation['ctx'], playerId: string): void {
    const country = ctx.state.countries[playerId]!;
    const current = country.researching;
    if (current) {
      const tech = ctx.db.techs.get(current.techId);
      this.panel.appendChild(
        section('panel.research', [
          el('div', { class: 'entity-title' }, [el('span', { class: 'entity-name', text: t(tech.nameKey) })]),
          progressBar(current.progressHours / tech.timeHours, `${Math.round((current.progressHours / tech.timeHours) * 100)}%`),
          button(t('ui.cancel'), () => {
            cancelResearch(ctx, playerId);
            this.refresh(true);
          }, { class: 'btn btn-ghost' }),
        ]),
      );
    }
    const available = availableTechs(ctx, playerId);
    this.panel.appendChild(
      section('header.available', available.length ? available.map((tech) => {
        const affordable = Object.entries(tech.cost).every(([rid, amount]) => (country.resources[rid] ?? 0) >= amount);
        return el('div', { class: 'tech-card' }, [
          el('div', { class: 'tech-head' }, [
            el('span', { class: 'tech-name', text: t(tech.nameKey) }),
            badge(`${tech.timeHours}h`, 'neutral'),
          ]),
          el('p', { class: 'hint', text: t(tech.descriptionKey) }),
          el('div', { class: 'tech-foot' }, [
            el('span', { class: 'hint', text: Object.entries(tech.cost).map(([r, a]) => `${t(`resource.${r}`)} ${a}`).join(' · ') }),
            button(t('ui.start'), () => {
              const result = startResearch(ctx, playerId, tech.id);
              this.toast(result.ok ? t('notify.orderIssued') : result.reason ?? t('notify.actionsBlocked'), result.ok ? 'info' : 'warn');
              this.refresh(true);
            }, { class: 'btn btn-small', disabled: !affordable || !!country.researching }),
          ]),
        ]);
      }) : [el('p', { class: 'hint', text: t('ui.none') })]),
    );
    this.panel.appendChild(
      section('header.tech', country.techs.length ? country.techs.map((tid) => {
        const tech = ctx.db.techs.tryGet(tid);
        return tech ? row(t(tech.nameKey), '✓') : null;
      }) : [el('p', { class: 'hint', text: t('ui.none') })]),
    );
  }

  private renderDiplomacy(ctx: Simulation['ctx'], playerId: string): void {
    const relations = relationsOf(ctx, playerId);
    this.panel.appendChild(
      section('panel.diplomacy', relations.map(({ countryId, relation }) => {
        const def = ctx.db.countries.get(countryId);
        const statusKey = relation.status === 'nap' ? 'relation.nap' : `relation.${relation.status}`;
        const tone = relation.status === 'war' ? 'bad' : relation.status === 'alliance' ? 'good' : relation.status === 'neutral' ? 'neutral' : 'warn';
        const actions: HTMLElement[] = [];
        const act = (label: string, action: Parameters<typeof performDiplomacy>[3], cls = '') => {
          actions.push(button(label, () => {
            const result = performDiplomacy(ctx, playerId, countryId, action);
            this.toast(result.ok ? t('notify.orderIssued') : t(`notify.actionsBlocked`), result.ok ? 'info' : 'warn');
            this.refresh(true);
          }, { class: `btn btn-small ${cls}` }));
        };
        if (relation.status === 'war') act(t('diplo.offerPeace'), 'offerPeace', 'btn-danger');
        else act(t('diplo.declareWar'), 'declareWar', 'btn-danger');
        if (relation.status !== 'alliance') act(t('diplo.proposeAlliance'), 'proposeAlliance');
        if (relation.status === 'alliance') act(t('diplo.breakAlliance'), 'breakAlliance');
        if (relation.status !== 'sanctions') act(t('diplo.sanctions'), 'imposeSanctions');
        else act(t('diplo.liftSanctions'), 'liftSanctions');
        if (relation.status !== 'trade' && relation.status !== 'war') act(t('diplo.trade'), 'tradeAgreement');
        act(t('diplo.gift'), 'gift');
        return el('div', { class: 'diplo-card' }, [
          el('div', { class: 'diplo-head' }, [
            el('span', { class: 'flag-dot', style: { background: def.color } }),
            el('span', { class: 'entity-name', text: t(def.nameKey) }),
            badge(t(statusKey), tone),
          ]),
          row(t('header.relations'), `${relation.opinion > 0 ? '+' : ''}${Math.round(relation.opinion)}`),
          el('div', { class: 'action-grid' }, actions),
        ]);
      })),
    );
  }

  private renderEconomy(ctx: Simulation['ctx'], playerId: string): void {
    const country = ctx.state.countries[playerId]!;
    this.panel.appendChild(
      section('panel.economy', [
        row('stat.income', fmt(country.dailyIncome)),
        row('stat.expenses', fmt(country.dailyExpenses)),
        row('header.balance', fmt(country.dailyIncome - country.dailyExpenses)),
        row('header.stability', `${Math.round(country.stability)}%`),
        progressBar(country.stability / 100),
      ]),
    );
    this.panel.appendChild(
      section('header.stockpile', ['money', 'fuel', 'ammunition', 'materials', 'manpower', 'energy', 'rareEarth', 'industry'].map((rid) => {
        const def = ctx.db.resources.tryGet(rid);
        return def ? row(t(def.nameKey), fmt(country.resources[rid] ?? 0)) : null;
      })),
    );
    const buildingCounts = new Map<string, number>();
    for (const b of ctx.state.buildings) {
      if (b.ownerId !== playerId) continue;
      buildingCounts.set(b.defId, (buildingCounts.get(b.defId) ?? 0) + 1);
    }
    this.panel.appendChild(
      section('header.buildings', [...buildingCounts.entries()].map(([id, count]) => {
        const def = ctx.db.buildings.get(id);
        return row(t(def.nameKey), `×${count}`);
      })),
    );
    this.panel.appendChild(
      section('header.modifiers', [
        row('category.ground', `+${Math.round(country.modifiers.groundCombat * 100)}%`),
        row('category.air', `+${Math.round(country.modifiers.airCombat * 100)}%`),
        row('category.naval', `+${Math.round(country.modifiers.navalCombat * 100)}%`),
        row('panel.intel', `+${Math.round(country.modifiers.detection * 100)}%`),
        row('panel.logistics', `+${Math.round(country.modifiers.logistics * 100)}%`),
        row('panel.production', `+${Math.round(country.modifiers.production * 100)}%`),
      ]),
    );
  }

  private renderLogistics(ctx: Simulation['ctx'], playerId: string): void {
    const regions = Object.values(ctx.state.regions)
      .filter((r) => r.controllerId === playerId)
      .sort((a, b) => a.supply - b.supply);
    this.panel.appendChild(
      section('panel.logistics', [
        row('stat.supply', `${Math.round(averageSupply(ctx, playerId) * 100)}%`),
        progressBar(averageSupply(ctx, playerId)),
      ]),
    );
    const low = ctx.state.units.filter((u) => u.ownerId === playerId && (u.ammo < u.maxAmmo * 0.35 || u.fuel < u.maxFuel * 0.35));
    this.panel.appendChild(
      section('header.units', low.length ? low.slice(0, 12).map((u) => {
        const def = ctx.db.units.get(u.defId);
        return row(t(def.nameKey), `${Math.round((u.ammo / u.maxAmmo) * 100)}% ${t('header.ammo')}`);
      }) : [el('p', { class: 'hint', text: t('ui.none') })]),
    );
    this.panel.appendChild(
      section('header.regions', regions.slice(0, 14).map((region) => {
        const def = ctx.db.regions.get(region.id);
        return el('div', { class: 'supply-row' }, [
          el('span', { text: t(def.nameKey) }),
          progressBar(region.supply, `${Math.round(region.supply * 100)}%`),
        ]);
      })),
    );
  }

  private renderIntel(ctx: Simulation['ctx'], playerId: string): void {
    const contacts = ctx.state.fog.contacts;
    const country = ctx.state.countries[playerId]!;
    this.panel.appendChild(
      section('panel.intel', [
        row('header.detected', String(contacts.length)),
        row('header.range', `+${Math.round(country.modifiers.detection * 100)}%`),
        row('intel.fog', '•'),
      ]),
    );
    this.panel.appendChild(
      section('intel.contacts', contacts.length ? contacts.slice(0, 14).map((contact) => {
        const unit = ctx.state.units.find((u) => u.id === contact.unitId);
        const def = unit ? ctx.db.units.get(unit.defId) : null;
        const age = ctx.clock.tick - contact.tick;
        return row(def ? t(def.nameKey) : `#${contact.unitId}`, `${Math.round(age / 60)}h`, t(`category.${contact.domain}`));
      }) : [el('p', { class: 'hint', text: t('intel.none') })]),
    );
    const sensorCount = ctx.state.buildings.filter((b) => (ctx.db.buildings.get(b.defId).detectionKm ?? 0) > 0 && b.ownerId === playerId).length
      + ctx.state.units.filter((u) => u.ownerId === playerId).length;
    this.panel.appendChild(section('intel.sensors', [row('header.detected', String(sensorCount))]));
  }

  private renderBottom(): void {
    clear(this.bottom);
    const sim = this.shell.sim;
    if (!sim) return;
    const ctx = sim.ctx;
    const selected = this.selection.unitIds.map((id) => ctx.unitIndex.get(id)).filter((u): u is UnitState => !!u);
    this.bottom.appendChild(
      el('div', { class: 'bottom-info' }, [
        el('span', { class: 'hint', text: selected.length ? `${t('panel.selection')}: ${selected.length}` : t('panel.selection') }),
        ...selected.slice(0, 3).map((u) => {
          const def = ctx.db.units.get(u.defId);
          return el('span', { class: 'sel-chip', text: t(def.nameKey) });
        }),
      ]),
    );
    const orders = el('div', { class: 'bottom-orders' }, [
      button(t('order.move'), () => this.setOrderKind('move'), { class: `btn ${this.orderKind === 'move' ? 'active' : ''}`, disabled: selected.length === 0 }),
      button(t('order.attack'), () => this.setOrderKind('attack'), { class: `btn ${this.orderKind === 'attack' ? 'active' : ''}`, disabled: selected.length === 0 }),
      button(t('order.capture'), () => this.setOrderKind('capture'), { class: `btn ${this.orderKind === 'capture' ? 'active' : ''}`, disabled: selected.length === 0 }),
      button(t('order.stop'), () => {
        for (const unit of selected) stopUnit(unit);
        this.refresh(true);
      }, { class: 'btn', disabled: selected.length === 0 }),
    ]);
    this.bottom.appendChild(orders);
    if (this.orderKind) {
      this.bottom.appendChild(el('div', { class: 'order-hint', text: `${t(`order.${this.orderKind}`)} — ${t('ui.select')}` }));
    }
  }

  // ---- Toasts ----

  toast(text: string, level: 'info' | 'warn' | 'error' = 'info', duration = 4200): void {
    const node = el('div', { class: `toast toast-${level}`, text });
    this.toasts.appendChild(node);
    this.toastList.push({ node, expires: performance.now() + duration });
    while (this.toastList.length > 5) {
      const old = this.toastList.shift();
      old?.node.remove();
    }
  }

  update(): void {
    const now = performance.now();
    for (const toast of [...this.toastList]) {
      if (now > toast.expires) {
        toast.node.classList.add('toast-out');
        setTimeout(() => toast.node.remove(), 300);
        this.toastList = this.toastList.filter((entry) => entry !== toast);
      }
    }
    this.refreshTimer += 1;
    if (this.refreshTimer % 15 === 0) this.refresh();
  }

  // ---- Modals ----

  private modal(title: string, content: HTMLElement[], onClose?: () => void): void {
    clear(this.modalRoot);
    const backdrop = el('div', { class: 'modal-backdrop', on: { click: (event) => {
      if (event.target === backdrop) close();
    } } });
    const close = (): void => {
      clear(this.modalRoot);
      this.modalRoot.classList.remove('open');
      onClose?.();
    };
    const box = el('div', { class: 'modal' }, [
      el('div', { class: 'modal-head' }, [
        el('h2', { text: title }),
        button('×', close, { class: 'btn btn-ghost modal-close' }),
      ]),
      el('div', { class: 'modal-body' }, content),
    ]);
    backdrop.appendChild(box);
    this.modalRoot.appendChild(backdrop);
    this.modalRoot.classList.add('open');
  }

  openCountrySelect(): void {
    const db = this.shell.db;
    const playable = db.countries.all().filter((c) => c.playable);
    const grid = el('div', { class: 'country-grid' }, playable.map((country) => {
      const regions = db.countryRegions[db.countryIndex.get(country.id) ?? 0]?.length ?? 0;
      const cities = db.cities.all().filter((c) => c.countryId === country.id).length;
      return el('button', {
        class: 'country-card',
        on: {
          click: () => {
            this.startCampaign(country.id);
          },
        },
      }, [
        el('div', { class: 'country-card-head' }, [
          el('span', { class: 'flag-dot big', style: { background: country.color } }),
          el('span', { class: 'country-name', text: t(country.nameKey) }),
        ]),
        el('div', { class: 'country-stats' }, [
          row('stat.population', fmt(country.population)),
          row('stat.regions', String(regions)),
          row('stat.cities', String(cities)),
        ]),
        el('span', { class: 'country-cta', text: t('ui.select') }),
      ]);
    }));
    this.modal(t('game.selectCountry'), [
      el('p', { class: 'hint', text: t('game.selectCountryHint') }),
      grid,
    ]);
  }

  startCampaign(countryId: string): void {
    clear(this.modalRoot);
    this.modalRoot.classList.remove('open');
    this.selection.unitIds = [];
    this.selection.regionId = null;
    this.selection.cityId = null;
    this.activeTab = 'overview';
    this.shell.startCampaign(countryId);
  }

  openMainMenu(): void {
    this.modal(t('ui.menu'), [
      el('div', { class: 'menu-list' }, [
        button(t('ui.newGame'), () => this.openCountrySelect(), { class: 'btn btn-primary' }),
        button(t('panel.save'), () => this.openSaveLoad(), { class: 'btn' }),
        button(t('ui.settings'), () => this.openSettings(), { class: 'btn' }),
        button(t('ui.help'), () => this.openHelp(), { class: 'btn' }),
      ]),
    ]);
  }

  openSettings(): void {
    const languageSelect = el('select', {
      class: 'select',
      on: {
        change: (event) => {
          this.shell.setLocale((event.target as HTMLSelectElement).value as Locale);
        },
      },
    }, LOCALES.map((locale) => el('option', { text: locale.label, attrs: { value: locale.id, selected: locale.id === i18n.locale } })));

    const layerToggle = (labelKey: string, key: keyof Renderer['layers']): HTMLElement =>
      el('label', { class: 'toggle-row' }, [
        el('span', { text: t(labelKey) }),
        el('input', {
          attrs: { type: 'checkbox', checked: this.shell.renderer.layers[key] },
          on: { change: (event) => { this.shell.renderer.layers[key] = (event.target as HTMLInputElement).checked; } },
        }),
      ]);

    this.modal(t('ui.settings'), [
      section('ui.language', [languageSelect]),
      section('ui.audio', [
        el('label', { class: 'toggle-row' }, [
          el('span', { text: t('ui.audio') }),
          el('input', {
            attrs: { type: 'checkbox', checked: this.shell.audio.isEnabled },
            on: { change: (event) => this.shell.audio.setEnabled((event.target as HTMLInputElement).checked) },
          }),
        ]),
      ]),
      section('panel.world', [
        layerToggle('panel.region', 'political'),
        layerToggle('panel.logistics', 'supply'),
        layerToggle('intel.fog', 'fog'),
        layerToggle('panel.units', 'units'),
        layerToggle('panel.city', 'cities'),
      ]),
      section('ui.help', [
        el('label', { class: 'toggle-row' }, [
          el('span', { text: 'Debug overlay' }),
          el('input', {
            attrs: { type: 'checkbox', checked: this.shell.debugEnabled },
            on: { change: () => this.shell.toggleDebug() },
          }),
        ]),
      ]),
      el('p', { class: 'hint', text: t('ui.developmentAssets') }),
    ]);
  }

  openHelp(): void {
    this.modal(t('ui.help'), [
      el('p', { class: 'hint', text: t('game.tutorialHint') }),
      section('panel.orders', [
        row(t('order.move'), '1'),
        row(t('order.attack'), '2'),
        row(t('order.capture'), '3'),
        row('~', 'debug'),
      ]),
    ]);
  }

  openSaveLoad(): void {
    const saves = listSaves();
    const rows: HTMLElement[] = [];
    for (const slot of ['1', '2', '3']) {
      const existing = saves.find((s) => s.slot === slot);
      rows.push(
        el('div', { class: 'save-row' }, [
          el('div', { class: 'save-meta' }, [
            el('strong', { text: `${t('ui.slot')} ${slot}` }),
            el('span', { class: 'hint', text: existing ? new Date(existing.savedAt).toLocaleString() : t('ui.empty') }),
          ]),
          el('div', { class: 'save-actions' }, [
            button(t('ui.save'), () => {
              try {
                this.shell.saveSlot(slot);
                this.toast(t('notify.saved', { slot }), 'info');
                this.openSaveLoad();
              } catch (err) {
                this.toast(t('notify.saveFailed', { reason: (err as Error).message }), 'error');
              }
            }, { class: 'btn btn-small', disabled: !this.shell.sim }),
            button(t('ui.load'), () => {
              try {
                this.shell.loadSlot(slot);
                this.toast(t('notify.loaded'), 'info');
                clear(this.modalRoot);
                this.modalRoot.classList.remove('open');
              } catch (err) {
                this.toast(t('notify.loadFailed', { reason: (err as Error).message }), 'error');
              }
            }, { class: 'btn btn-small', disabled: !existing }),
            button(t('ui.delete'), () => {
              deleteSave(slot);
              this.openSaveLoad();
            }, { class: 'btn btn-small btn-danger', disabled: !existing }),
          ]),
        ]),
      );
    }
    const sim = this.shell.sim;
    const exportArea = el('textarea', { class: 'save-text', attrs: { placeholder: 'AUREXIS save JSON', rows: 4 } });
    this.modal(t('panel.save'), [
      ...rows,
      section('ui.export', [
        el('div', { class: 'action-grid' }, [
          button(t('ui.export'), () => {
            if (!sim) return;
            const save = serializeState(sim.ctx.state, {
              day: sim.ctx.clock.dayNumber,
              date: sim.ctx.clock.formatDate(),
              countries: Object.keys(sim.ctx.state.countries).length,
              units: sim.ctx.state.units.length,
            });
            exportArea.value = JSON.stringify(save);
            exportArea.select();
          }, { class: 'btn btn-small' }),
          button(t('ui.import'), () => {
            try {
              const result = deserializeSave(JSON.parse(exportArea.value));
              const state = result.state;
              this.shell.startCampaign(state.playerCountryId, state);
              clear(this.modalRoot);
              this.modalRoot.classList.remove('open');
            } catch (err) {
              this.toast(t('notify.loadFailed', { reason: (err as Error).message }), 'error');
            }
          }, { class: 'btn btn-small' }),
        ]),
        exportArea,
      ]),
      el('p', { class: 'hint', text: `Log entries: ${getLogEntries().length}` }),
    ]);
  }

  dispose(): void {
    this.detachSimulation();
    for (const off of this.listeners) off();
    this.listeners = [];
  }
}
