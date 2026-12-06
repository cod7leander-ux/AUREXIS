import type { GameDatabase } from '../data/database';
import type { Camera } from '../render/camera';
import type { QualityTier, Renderer, SelectionState } from '../render/renderer';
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
import {
  listSaves,
  deleteSave,
  serializeState,
  deserializeSave,
  readSaveMeta,
  readSaveStatus,
  latestSave,
  hasSave,
  AUTOSAVE_SLOT,
  QUICK_SLOT,
  MANUAL_SLOTS,
  formatPlaytime,
  type SaveMeta,
} from '../save/saveGame';
import type { UnitState } from '../world/state';
import { getLogEntries } from '../core/log';
import { MainMenu, LoadingScreen, type MenuSaveInfo } from './menu';
import { CountrySelect } from './countrySelect';

export interface GameShell {
  db: GameDatabase;
  camera: Camera;
  renderer: Renderer;
  assets: AssetManager;
  audio: AudioSystem;
  sim: Simulation | null;
  startCampaign(
    countryId: string,
    state?: import('../world/state').GameState,
    view?: { centerX: number; centerY: number; zoom: number },
  ): Promise<boolean>;
  saveSlot(slot: string): void;
  /** Load a slot; resolves false when the save is broken instead of hanging. */
  loadSlot(slot: string): Promise<boolean>;
  setLocale(locale: Locale): void;
  setInputMode(mode: InputMode): void;
  toggleDebug(): void;
  debugEnabled: boolean;
  setQuality(tier: QualityTier): void;
  /** Summary for the main menu's Continue entry, or null when nothing is saved. */
  menuInfo(): MenuSaveInfo | null;
}

type PanelMode =
  | 'context'
  | 'army'
  | 'production'
  | 'research'
  | 'diplomacy'
  | 'logistics'
  | 'events';

type CityTab = 'overview' | 'production' | 'construction' | 'research' | 'logistics';

interface Toast {
  node: HTMLElement;
  expires: number;
}

/**
 * AUREXIS tactical HUD.
 *
 * Map first: the HUD is a compact top strip, a contextual side panel that only
 * exists while something is selected, a small minimap card and a command bar at
 * the bottom that changes with the selection. All values are read from the live
 * simulation; all commands go through simulation APIs.
 */
export class GameUI {
  readonly selection: SelectionState = { unitIds: [], regionId: null, cityId: null, hoverUnitId: null };
  readonly menu: MainMenu;
  readonly loading: LoadingScreen;
  readonly countrySelect: CountrySelect;

  private root: HTMLElement;
  private shell: GameShell;
  private canvas: HTMLCanvasElement;
  private topbar: HTMLElement;
  private tools: HTMLElement;
  private panel: HTMLElement;
  private command: HTMLElement;
  private minimapCard: HTMLElement;
  private minimap: HTMLCanvasElement;
  private toasts: HTMLElement;
  private saveFlag: HTMLElement;
  private modalRoot: HTMLElement;
  private selectionStrip: HTMLElement;
  private topbarKey = '';
  private topValues: {
    resources: Map<string, HTMLElement>;
    date: HTMLElement;
    time: HTMLElement;
    faction: HTMLElement;
    factionSub: HTMLElement;
    speed: HTMLElement[];
  } | null = null;
  private commandKey = '';
  private panelKey = '';
  private panelVersion = 0;
  private minimapAt = 0;
  private selectionKey = '__init';

  private panelMode: PanelMode = 'context';
  private cityTab: CityTab = 'overview';
  private productionCityId: string | null = null;
  private orderKind: 'move' | 'attack' | 'capture' | 'patrol' | null = null;
  private toastList: Toast[] = [];
  private saveState: 'saving' | 'saved' | null = null;
  private saveStateTimer = 0;
  private lastRefresh = 0;
  private listeners: Array<() => void> = [];
  private simListeners: Array<() => void> = [];
  private panelOpen = false;

  /**
   * In-app navigation stack. Every open screen pushes one entry and one history
   * state, so Android's hardware/gesture Back closes exactly one screen and
   * returns to the menu instead of closing the app or leaving a stuck overlay.
   */
  private backStack: Array<{ kind: 'modal' | 'country' | 'loading'; close: () => void }> = [];
  private programmaticBack = 0;
  private loadingVisible = false;
  /**
   * One extra history entry below every screen. Without it, after all screens
   * close programmatically the WebView sits on its first entry and Back can no
   * longer fire popstate, so the battlefield could never route Back to the
   * menu. The guard is re-armed whenever it is consumed.
   */
  private backGuardArmed = false;

  constructor(root: HTMLElement, shell: GameShell, canvas: HTMLCanvasElement) {
    this.root = root;
    this.shell = shell;
    this.canvas = canvas;
    this.minimap = el('canvas', { class: 'minimap-canvas', attrs: { width: 240, height: 132 } });
    this.topbar = el('header', { class: 'hud-top' });
    this.tools = el('div', { class: 'map-tools' });
    this.panel = el('aside', { class: 'ctx-panel' });
    this.command = el('footer', { class: 'cmd-bar' });
    this.toasts = el('div', { class: 'toasts' });
    this.saveFlag = el('div', { class: 'save-flag' });
    this.modalRoot = el('div', { class: 'modal-root' });
    this.minimapCard = el('div', { class: 'minimap-card' });
    this.selectionStrip = el('div', { class: 'selection-strip' });

    this.build();

    this.menu = new MainMenu(root, shell.db, {
      onNewCampaign: () => this.openCountrySelect(),
      onContinue: () => this.continueCampaign(),
      onLoad: () => this.openSaveLoad(),
      onSettings: () => this.openSettings(),
      onHelp: () => this.openHelp(),
      onLocale: (locale) => this.shell.setLocale(locale),
    });
    this.loading = new LoadingScreen(root, shell.db);
    this.countrySelect = new CountrySelect(root, shell.db, shell.assets, {
      onBack: () => this.closeTopScreen(),
      onStart: (countryId) => {
        const top = this.backStack[this.backStack.length - 1];
        if (top?.kind === 'country') {
          this.backStack.pop();
          this.markHistoryBack();
        }
        this.countrySelect.hide();
        this.startCampaign(countryId);
      },
    });
    window.addEventListener('popstate', this.handlePopState);
    this.ensureBackGuard();

    document.documentElement.dir = i18n.dir;
    document.documentElement.lang = i18n.locale;
    this.listeners.push(
      i18n.onChange(() => {
        this.menu.refreshLocale();
        this.loading.refreshLocale();
        this.countrySelect.refreshLocale();
        this.shell.renderer.refreshLocale();
        this.rebuildChrome();
        this.refresh(true);
      }),
    );
  }

  private build(): void {
    clear(this.root);
    this.minimapCard.append(
      el('div', { class: 'minimap-head' }, [
        el('span', { class: 'minimap-title', text: t('panel.world') }),
        el('span', { class: 'minimap-scale', text: '1:40M' }),
      ]),
      this.minimap,
    );
    this.panel.hidden = true;
    this.root.appendChild(
      el('div', { class: 'game-root' }, [
        this.canvas,
        el('div', { class: 'map-vignette' }),
        this.topbar,
        this.tools,
        this.minimapCard,
        this.selectionStrip,
        this.panel,
        this.command,
        this.saveFlag,
        this.toasts,
        this.modalRoot,
      ]),
    );
    this.rebuildChrome();
    this.minimap.addEventListener('pointerdown', (event) => {
      event.stopPropagation();
      const p = this.shell.renderer.minimapClick(this.minimap, event.clientX, event.clientY);
      this.shell.camera.focusWorld(p.x, p.y, Math.max(this.shell.camera.zoom, 0.14));
      this.refresh(true);
    });
    this.minimap.addEventListener('pointermove', (event) => {
      if (event.buttons !== 1) return;
      const p = this.shell.renderer.minimapClick(this.minimap, event.clientX, event.clientY);
      this.shell.camera.focusWorld(p.x, p.y, Math.max(this.shell.camera.zoom, 0.14));
      this.refresh(true);
    });
  }

  private rebuildChrome(): void {
    this.buildTopbar();
    this.buildTools();
  }

  // ---- Top HUD ----

  private buildTopbar(): void {
    const sim = this.shell.sim;
    const state = sim?.ctx.state;
    const playerDef = state ? this.shell.db.countries.get(state.playerCountryId) : null;
    const key = `${state?.playerCountryId ?? '-'}|${i18n.locale}|${sim ? 'sim' : 'boot'}`;
    if (key === this.topbarKey && this.topValues) {
      this.updateTopbar();
      return;
    }
    this.topbarKey = key;
    clear(this.topbar);

    const factionName = el('span', {
      class: 'faction-name',
      text: playerDef ? t(playerDef.nameKey) : t('game.selectCountry'),
    });
    const factionSub = el('span', {
      class: 'faction-sub',
      text: state
        ? t('hud.regionsControlled', {
            count: Object.values(state.regions).filter((r) => r.controllerId === state.playerCountryId).length,
          })
        : t('game.selectCountryHint'),
    });

    const brand = el('div', { class: 'hud-brand' }, [
      el('span', { class: 'brand-rule' }),
      el('span', { class: 'brand-word', text: 'AUREXIS' }),
      el('span', { class: 'brand-rule' }),
    ]);

    const notified = sim ? sim.ctx.state.eventState.log.length : 0;
    const icons = el('div', { class: 'hud-icons' }, [
      el('button', {
        class: 'icon-btn',
        attrs: { type: 'button', title: t('hud.notifications') },
        html: `${iconMail()}${notified ? `<span class="icon-dot">${Math.min(9, notified % 10)}</span>` : ''}`,
        on: { click: () => this.openPanel('events') },
      }),
      el('button', {
        class: 'icon-btn',
        attrs: { type: 'button', title: t('hud.notifications') },
        html: iconBell(),
        on: { click: () => this.openPanel('events') },
      }),
      el('button', {
        class: 'icon-btn',
        attrs: { type: 'button', title: t('ui.settings') },
        html: iconGear(),
        on: { click: () => this.openSettings() },
      }),
    ]);

    const top = el('div', { class: 'hud-row hud-row-top' }, [
      el('div', { class: 'hud-faction' }, [
        el('span', { class: 'faction-flag', style: { background: playerDef?.color ?? '#39424c' } }),
        el('div', { class: 'faction-text' }, [factionName, factionSub]),
      ]),
      brand,
      icons,
    ]);

    const resources = new Map<string, HTMLElement>();
    const resourceRow = el('div', { class: 'hud-resources' });
    const chips: Array<{ id: string; icon: string }> = [
      { id: 'money', icon: iconCoin() },
      { id: 'fuel', icon: iconFuel() },
      { id: 'ammunition', icon: iconAmmo() },
      { id: 'industry', icon: iconGear() },
      { id: 'manpower', icon: iconPeople() },
      { id: '__population', icon: iconPopulation() },
    ];
    for (const chip of chips) {
      const isPopulation = chip.id === '__population';
      if (!isPopulation && !this.shell.db.resources.tryGet(chip.id)) continue;
      const value = el('span', { class: 'res-value', text: '0' });
      resources.set(chip.id, value);
      resourceRow.appendChild(
        el('div', { class: 'res-chip', title: isPopulation ? t('stat.population') : t(this.shell.db.resources.get(chip.id).nameKey) }, [
          el('span', { class: 'res-icon', html: chip.icon }),
          value,
        ]),
      );
    }

    const date = el('span', { class: 'clock-date', text: '' });
    const time = el('span', { class: 'clock-time', text: '' });

    const speedButtons: HTMLElement[] = [];
    const speedRow = el('div', { class: 'hud-speed' });
    const speeds: Array<{ speed: 0 | 1 | 2 | 4 | 8; label: string }> = [
      { speed: 0, label: '❚❚' },
      { speed: 1, label: '1×' },
      { speed: 2, label: '2×' },
      { speed: 4, label: '4×' },
      { speed: 8, label: '8×' },
    ];
    for (const entry of speeds) {
      const node = button(entry.label, () => {
        const live = this.shell.sim;
        if (!live) return;
        if (entry.speed === 0) live.setPaused(true);
        else {
          live.setPaused(false);
          live.setSpeed(entry.speed);
        }
        this.refresh(true);
      }, { class: 'speed-btn', title: t(entry.speed === 0 ? 'ui.pause' : 'ui.speed') });
      speedButtons.push(node);
      speedRow.appendChild(node);
    }

    const bottom = el('div', { class: 'hud-row hud-row-res' }, [
      resourceRow,
      el('div', { class: 'hud-time-group' }, [
        speedRow,
        el('div', { class: 'hud-clock' }, [
          el('span', { class: 'clock-chip', html: iconCalendar() }),
          el('div', { class: 'clock-stack' }, [date, time]),
        ]),
      ]),
    ]);

    this.topbar.append(top, bottom);
    this.topValues = { resources, date, time, faction: factionName, factionSub, speed: speedButtons };
    this.updateTopbar();
  }

  /** Write live HUD values into nodes that already exist: no DOM churn. */
  private updateTopbar(): void {
    const values = this.topValues;
    if (!values) return;
    const sim = this.shell.sim;
    const state = sim?.ctx.state;
    const country = state ? state.countries[state.playerCountryId] : null;
    if (sim && state && country) {
      for (const [id, node] of values.resources) {
        if (id === '__population') {
          node.textContent = fmt(this.shell.db.countries.get(state.playerCountryId).population);
        } else {
          node.textContent = fmt(country.resources[id] ?? 0);
        }
      }
      const clock = sim.ctx.clock;
      const minutes = clock.totalMinutes % 1440;
      values.date.textContent = clock.formatDate().split(' ').slice(0, 3).join(' ');
      values.time.textContent = `${String(Math.floor(minutes / 60) % 24).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
      const rows = Object.values(state.regions).filter((r) => r.controllerId === state.playerCountryId).length;
      values.factionSub.textContent = t('hud.regionsControlled', { count: rows });
      values.speed.forEach((node, index) => {
        const entry = [0, 1, 2, 4, 8][index] ?? 1;
        const active = entry === 0 ? clock.paused : !clock.paused && clock.speed === entry;
        node.classList.toggle('active', active);
      });
    } else {
      for (const [, node] of values.resources) node.textContent = '—';
      values.date.textContent = '—';
      values.time.textContent = '--:--';
    }
  }
  private buildTools(): void {
    clear(this.tools);
    const tool = (label: string, html: string, action: () => void, title: string): HTMLElement =>
      el('button', { class: 'tool-btn', attrs: { type: 'button', title }, html, on: { click: action } }, [
        el('span', { class: 'tool-label', text: label }),
      ]);
    this.tools.append(
      tool('', iconLayers(), () => this.cycleLayers(), t('hud.mapLayers')),
      tool('', iconZoomIn(), () => {
        this.shell.camera.setZoom(this.shell.camera.zoom * 1.45);
        this.refresh(true);
      }, t('ui.zoomIn')),
      tool('', iconZoomOut(), () => {
        this.shell.camera.setZoom(this.shell.camera.zoom / 1.45);
        this.refresh(true);
      }, t('ui.zoomOut')),
      tool('', iconTarget(), () => this.focusHome(), t('hud.focusCapital')),
      tool('', iconMenu(), () => this.openMainMenu(), t('ui.menu')),
    );
  }

  private cycleLayers(): void {
    const layers = this.shell.renderer.layers;
    // Three presets: political / terrain / supply.
    if (layers.political) {
      layers.political = false;
      layers.supply = true;
    } else if (layers.supply) {
      layers.supply = false;
      layers.political = true;
      layers.roads = !layers.roads;
    } else {
      layers.political = true;
      layers.roads = true;
    }
    this.shell.renderer.invalidatePolitical();
    this.refresh(true);
  }

  private focusHome(): void {
    const sim = this.shell.sim;
    if (!sim) return;
    const country = this.shell.db.countries.get(sim.ctx.state.playerCountryId);
    const capital = this.shell.db.cities.tryGet(country.capitalCityId);
    if (!capital) return;
    const p = latLonToWorld({ lat: capital.lat, lon: capital.lon });
    this.shell.camera.focusWorld(p.x, p.y, Math.max(this.shell.camera.zoom, 0.32));
    this.refresh(true);
  }

  attachSimulation(sim: Simulation): void {
    this.detachSimulation();
    const ctx = sim.ctx;
    this.simListeners.push(
      ctx.events.on('ui:notify', (n) => this.toast(t(n.textKey, n.params), n.level ?? 'info')),
    );
    this.simListeners.push(
      ctx.events.on('event:world', (e) => this.toast(`${t(e.titleKey)} — ${t(e.bodyKey)}`, 'info', 8000)),
    );
    this.simListeners.push(ctx.events.on('region:captured', () => this.shell.renderer.invalidatePolitical()));
    this.simListeners.push(ctx.events.on('sim:day', () => this.refresh(true)));
    this.simListeners.push(ctx.events.on('production:complete', () => this.refresh(true)));
    this.refresh(true);
  }

  detachSimulation(): void {
    for (const off of this.simListeners) off();
    this.simListeners = [];
  }

  // ---- Menu / loading ----

  showMainMenu(): void {
    this.countrySelect.hide();
    document.body.classList.add('in-menu');
    this.menu.show(this.shell.menuInfo());
  }

  hideMenu(): void {
    document.body.classList.remove('in-menu');
    this.menu.hide();
  }

  refreshMenuInfo(): void {
    this.menu.setInfo(this.shell.menuInfo());
  }

  get isLoading(): boolean {
    return this.loadingVisible;
  }

  /**
   * Show the staged loader and register a Back target. `onCancel` aborts the
   * pending campaign start, so Android Back during loading returns to the menu
   * instead of leaving the game stuck behind a loading screen.
   */
  showLoading(onCancel?: () => void): void {
    document.body.classList.add('in-menu');
    this.loading.show();
    this.loadingVisible = true;
    const top = this.backStack[this.backStack.length - 1];
    if (top?.kind !== 'loading') {
      this.pushBack('loading', () => {
        this.loadingVisible = false;
        this.loading.hide();
        document.body.classList.remove('in-menu');
        onCancel?.();
      });
    }
  }

  hideLoading(): void {
    const top = this.backStack[this.backStack.length - 1];
    if (top?.kind === 'loading') this.popBackEntry();
    this.loadingVisible = false;
    document.body.classList.remove('in-menu');
    this.loading.hide();
  }

  // ---- Navigation (hardware Back) ----

  private pushBack(kind: 'modal' | 'country' | 'loading', close: () => void): void {
    this.backStack.push({ kind, close });
    try {
      // One state per screen: the WebView's Back pops it and fires popstate,
      // which closes exactly this screen.
      window.history.pushState({ aurexisScreen: this.backStack.length }, '');
    } catch {
      // History is unavailable (rare embedded context); in-app back still works.
    }
  }

  private markHistoryBack(): void {
    this.programmaticBack++;
    try {
      window.history.back();
    } catch {
      this.programmaticBack = Math.max(0, this.programmaticBack - 1);
    }
  }

  private popBackEntry(): { kind: 'modal' | 'country' | 'loading'; close: () => void } | null {
    const entry = this.backStack.pop();
    if (!entry) return null;
    this.markHistoryBack();
    return entry;
  }

  /** Back button / Back gesture on the topmost screen. */
  private closeTopScreen(): void {
    const entry = this.popBackEntry();
    if (entry) {
      entry.close();
      return;
    }
    this.countrySelect.hide();
    this.showMainMenu();
  }

  /** Keep one history state under the app so hardware Back always reaches us. */
  private ensureBackGuard(): void {
    if (this.backGuardArmed) return;
    this.backGuardArmed = true;
    try {
      window.history.pushState({ aurexisGuard: true }, '');
    } catch {
      this.backGuardArmed = false;
    }
  }

  private handlePopState = (): void => {
    // A close button already popped its own history state; consume that event.
    if (this.programmaticBack > 0) {
      this.programmaticBack--;
      return;
    }
    const entry = this.backStack.pop();
    if (entry) {
      entry.close();
      return;
    }
    // The guard was consumed: re-arm it so the app is never navigated away
    // from, then route Back to the main menu when a campaign is running.
    this.backGuardArmed = false;
    this.ensureBackGuard();
    if (this.shell.sim) this.openMainMenu();
  };

  setLoadingProgress(step: number, fraction: number): void {
    this.loading.setProgress(step, fraction);
  }

  setSaveState(state: 'saving' | 'saved' | null): void {
    this.saveState = state;
    this.saveStateTimer = state === 'saved' ? performance.now() + 1800 : 0;
    this.renderSaveFlag();
  }

  private renderSaveFlag(): void {
    clear(this.saveFlag);
    if (!this.saveState) return;
    this.saveFlag.className = `save-flag ${this.saveState}`;
    this.saveFlag.append(
      el('span', { class: 'save-spinner' }),
      el('span', { text: this.saveState === 'saving' ? t('save.saving') : t('save.saved') }),
    );
  }

  // ---- Interaction ----

  tap(world: { x: number; y: number }, screen: { x: number; y: number }, shift: boolean): void {
    const sim = this.shell.sim;
    if (!sim) return;
    const ctx = sim.ctx;
    if (this.orderKind) {
      this.applyOrder(world, screen);
      return;
    }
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
      this.panelMode = 'context';
      this.panelOpen = true;
      this.refresh(true);
      return;
    }
    const cell = this.shell.db.map.cellIndexOfWorld(world);
    const regionIdx = this.shell.db.map.regionIndexAtCell(cell);
    const regionId = regionIdx >= 0 ? this.shell.db.regionOrder[regionIdx] ?? null : null;
    const city = this.cityAtWorld(world);
    this.selection.regionId = regionId;
    this.selection.cityId = city;
    this.selection.unitIds = [];
    this.panelMode = 'context';
    // Tapping open ground closes contextual panels, as in a real RTS.
    this.panelOpen = city !== null;
    this.refresh(true);
  }

  private cityAtWorld(world: { x: number; y: number }): string | null {
    let best: { id: string; d: number } | null = null;
    const view = this.shell.camera.view();
    const thresholdKm = 22 / Math.max(0.02, view.scale);
    for (const city of this.shell.db.cities.all()) {
      const p = latLonToWorld({ lat: city.lat, lon: city.lon });
      const d = Math.hypot(p.x - world.x, p.y - world.y);
      if (d < thresholdKm && (!best || d < best.d)) best = { id: city.id, d };
    }
    return best?.id ?? null;
  }

  setOrderKind(kind: 'move' | 'attack' | 'capture' | 'patrol' | null): void {
    this.orderKind = kind;
    this.shell.setInputMode(kind ? 'order' : 'inspect');
    const sim = this.shell.sim;
    if (sim && kind && this.selection.unitIds.length) {
      const unit = sim.ctx.unitIndex.get(this.selection.unitIds[0]!);
      if (unit) this.shell.renderer.setOrderPreview({ kind, x: unit.x, y: unit.y });
    } else {
      this.shell.renderer.setOrderPreview(null);
    }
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
      this.setOrderKind(null);
      return;
    }
    let changed = false;
    const kind = this.orderKind;
    if (kind === 'move') {
      for (const unit of units) changed = issueOrder(ctx, unit, { type: 'move', x: world.x, y: world.y }) || changed;
    } else if (kind === 'capture') {
      const cell = this.shell.db.map.cellIndexOfWorld(world);
      const idx = this.shell.db.map.regionIndexAtCell(cell);
      const regionId = idx >= 0 ? this.shell.db.regionOrder[idx] ?? null : null;
      for (const unit of units) changed = issueOrder(ctx, unit, { type: 'capture', x: world.x, y: world.y, regionId: regionId ?? undefined }) || changed;
    } else if (kind === 'patrol') {
      for (const unit of units) changed = issueOrder(ctx, unit, { type: 'patrol', x: world.x, y: world.y }) || changed;
    } else if (kind === 'attack') {
      const target = this.shell.renderer.unitAtScreen(ctx, screen.x, screen.y, 28);
      if (!target || !isAtWar(ctx.state, ctx.state.playerCountryId, target.ownerId)) {
        this.toast(t('notify.needWar'), 'warn');
        this.setOrderKind(null);
        return;
      }
      for (const unit of units) changed = issueOrder(ctx, unit, { type: 'attack', targetId: target.id }) || changed;
    }
    this.toast(t(changed ? 'notify.orderIssued' : 'notify.actionsBlocked'), changed ? 'info' : 'warn');
    this.setOrderKind(null);
    this.shell.renderer.setOrderPreview(null);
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
    this.selection.cityId = null;
    this.panelMode = 'context';
    this.panelOpen = ids.length > 0;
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

  // ---- Refresh ----

  refresh(force = false): void {
    const now = performance.now();
    if (!force && now - this.lastRefresh < 900) return;
    this.lastRefresh = now;
    this.buildTopbar();
    this.renderCommandBar(force);
    this.renderPanel(force);
    this.renderSelectionStrip();
    this.renderMinimap(force);
  }

  private renderMinimap(force = false): void {
    const sim = this.shell.sim;
    if (!sim) return;
    const now = performance.now();
    if (!force && now - this.minimapAt < 380) return;
    this.minimapAt = now;
    this.shell.renderer.renderMinimap(this.minimap, sim.ctx);
  }

  /**
   * Floating selection card above the command bar: what is selected, its
   * condition and a direct route into the detail panel.
   */
  private renderSelectionStrip(): void {
    const sim = this.shell.sim;
    if (!sim) {
      this.selectionStrip.hidden = true;
      return;
    }
    const selected = this.selectedUnits();
    const cityId = this.selection.cityId;
    const city = cityId ? sim.ctx.state.cities[cityId] : null;
    const hpRatio = selected.length
      ? Math.round((selected.reduce((a, u) => a + u.hp / u.maxHp, 0) / selected.length) * 20)
      : 0;
    const key = `${this.selection.unitIds.join(',')}|${cityId ?? ''}|${hpRatio}|${this.orderKind ?? ''}|${i18n.locale}`;
    if (key === this.selectionKey) return;
    this.selectionKey = key;
    clear(this.selectionStrip);

    if (selected.length === 0 && !city) {
      this.selectionStrip.hidden = true;
      return;
    }
    this.selectionStrip.hidden = false;

    const badge = el('div', { class: 'strip-badge' });
    const title = el('span', { class: 'strip-title', text: '' });
    const sub = el('span', { class: 'strip-sub', text: '' });
    const bars = el('div', { class: 'strip-bars' });
    let thumb: HTMLElement | null = null;

    if (selected.length > 0) {
      const first = selected[0]!;
      const def = sim.ctx.db.units.get(first.defId);
      const country = sim.ctx.db.countries.get(first.ownerId);
      badge.style.background = country.color;
      badge.textContent = String(selected.length);
      title.textContent = selected.length > 1 ? t('hud.groupSelected', { count: selected.length }) : t(def.nameKey);
      sub.textContent = selected.length > 1
        ? t('hud.groupHint')
        : `${t(`category.${def.category}`)} · ${Math.round(first.hp)}/${first.maxHp} ${t('header.hp')}`;
      bars.append(
        stripBar('hp', selected.reduce((a, u) => a + u.hp / u.maxHp, 0) / selected.length),
        stripBar('ammo', selected.reduce((a, u) => a + u.ammo / u.maxAmmo, 0) / selected.length),
      );
      const asset = this.shell.db.assets.tryGet(def.visualAssetId);
      if (asset?.path) {
        thumb = el('img', {
          class: 'strip-thumb',
          attrs: { src: this.shell.assets.url(asset.path), alt: '', loading: 'lazy', decoding: 'async' },
        });
      }
    } else if (city && cityId) {
      const def = this.shell.db.cities.tryGet(cityId);
      const country = sim.ctx.db.countries.get(city.ownerId);
      badge.style.background = country.color;
      badge.textContent = '★';
      title.textContent = def ? t(def.nameKey) : '';
      sub.textContent = `${t('stat.population')} ${fmt(city.population)} · ${t(country.nameKey)}`;
      bars.append(
        stripBar('hp', clamp(city.economy ? Math.min(1, city.economy / 5000) : 0.4, 0, 1)),
        stripBar('ammo', clamp(city.population ? Math.min(1, city.population / 2_000_000) : 0.35, 0, 1)),
      );
    }

    this.selectionStrip.append(
      el('button', {
        class: 'strip-main',
        attrs: { type: 'button', title: t('hud.details') },
        on: { click: () => this.openPanel('context') },
      }, [
        badge,
        el('div', { class: 'strip-text' }, [title, sub, bars]),
      ]),
      ...(thumb ? [thumb] : []),
      el('button', {
        class: 'strip-more',
        attrs: { type: 'button', title: t('hud.details') },
        html: iconChevron(),
        on: { click: () => this.openPanel('context') },
      }),
    );
  }

  private selectedUnits(): UnitState[] {
    const sim = this.shell.sim;
    if (!sim) return [];
    return this.selection.unitIds
      .map((id) => sim.ctx.unitIndex.get(id))
      .filter((u): u is UnitState => !!u);
  }

  private hasContext(): boolean {
    return this.selection.unitIds.length > 0 || !!this.selection.cityId || (!!this.selection.regionId && this.panelMode === 'context');
  }

  private openPanel(mode: PanelMode): void {
    this.panelMode = mode;
    this.panelOpen = true;
    if (mode === 'production' && this.selection.cityId) this.productionCityId = this.selection.cityId;
    this.refresh(true);
  }

  private closePanel(): void {
    this.panelOpen = false;
    this.panelMode = 'context';
    this.refresh(true);
  }

  // ---- Command bar ----

  private renderCommandBar(force = false): void {
    const key = [
      this.selection.unitIds.join(','),
      this.selection.cityId ?? '',
      this.orderKind ?? '',
      this.panelOpen ? 1 : 0,
      this.panelMode,
      i18n.locale,
      Math.round((this.selectedUnits()[0]?.hp ?? 0) / 10),
    ].join('|');
    if (!force && key === this.commandKey) return;
    this.commandKey = key;
    clear(this.command);
    const sim = this.shell.sim;
    if (!sim) return;
    const selected = this.selectedUnits();
    const identity = el('div', { class: 'cmd-identity' });

    if (selected.length === 1) {
      const unit = selected[0]!;
      const def = sim.ctx.db.units.get(unit.defId);
      identity.append(
        el('span', { class: 'cmd-title', text: t(def.nameKey) }),
        el('span', { class: 'cmd-sub', text: `${t(`category.${def.category}`)} · ${Math.round(unit.hp)}/${unit.maxHp} ${t('header.hp')}` }),
      );
    } else if (selected.length > 1) {
      identity.append(
        el('span', { class: 'cmd-title', text: t('hud.groupSelected', { count: selected.length }) }),
        el('span', { class: 'cmd-sub', text: t('hud.groupHint') }),
      );
    } else if (this.selection.cityId) {
      const city = sim.ctx.state.cities[this.selection.cityId];
      const def = this.shell.db.cities.tryGet(this.selection.cityId);
      identity.append(
        el('span', { class: 'cmd-title', text: def ? t(def.nameKey) : '' }),
        el('span', {
          class: 'cmd-sub',
          text: city ? `${t('stat.population')} ${fmt(city.population)}` : '',
        }),
      );
    } else {
      identity.append(
        el('span', { class: 'cmd-title', text: t('panel.selection') }),
        el('span', { class: 'cmd-sub', text: t('hud.noSelection') }),
      );
    }

    const buttons = el('div', { class: 'cmd-buttons' });
    const cmd = (label: string, html: string, action: () => void, opts: { active?: boolean; disabled?: boolean; tone?: string } = {}): HTMLElement =>
      el('button', {
        class: `cmd-btn ${opts.active ? 'active' : ''} ${opts.tone ?? ''}`,
        attrs: { type: 'button', disabled: opts.disabled ?? false },
        on: { click: action },
      }, [el('span', { class: 'cmd-icon', html }), el('span', { class: 'cmd-label', text: label })]);

    if (selected.length > 0) {
      buttons.append(
        cmd(t('order.move'), iconMove(), () => this.setOrderKind(this.orderKind === 'move' ? null : 'move'), { active: this.orderKind === 'move' }),
        cmd(t('order.attack'), iconAttack(), () => this.setOrderKind(this.orderKind === 'attack' ? null : 'attack'), { active: this.orderKind === 'attack', tone: 'danger' }),
        cmd(t('order.patrol'), iconPatrol(), () => this.setOrderKind(this.orderKind === 'patrol' ? null : 'patrol'), { active: this.orderKind === 'patrol' }),
        cmd(t('order.capture'), iconFlag(), () => this.setOrderKind(this.orderKind === 'capture' ? null : 'capture'), { active: this.orderKind === 'capture' }),
        cmd(t('order.stop'), iconStop(), () => {
          for (const unit of selected) stopUnit(unit);
          this.refresh(true);
        }),
        cmd(t('hud.details'), iconInfo(), () => this.openPanel('context'), { active: this.panelOpen && this.panelMode === 'context' }),
      );
    } else if (this.selection.cityId) {
      const city = sim.ctx.state.cities[this.selection.cityId];
      const own = city?.ownerId === sim.ctx.state.playerCountryId;
      buttons.append(
        cmd(t('panel.production'), iconFactory(), () => this.openPanel('production'), { disabled: !own }),
        cmd(t('panel.construction'), iconBuild(), () => {
          this.cityTab = 'construction';
          this.openPanel('production');
        }, { disabled: !own }),
        cmd(t('panel.upgrades'), iconUpgrade(), () => {
          this.cityTab = 'logistics';
          this.openPanel('production');
        }, { disabled: !own }),
        cmd(t('panel.research'), iconResearch(), () => this.openPanel('research')),
        cmd(t('panel.defense'), iconShield(), () => {
          this.cityTab = 'overview';
          this.openPanel('context');
        }),
        cmd(t('hud.details'), iconInfo(), () => this.openPanel('context')),
      );
    } else {
      buttons.append(
        cmd(t('hud.army'), iconArmy(), () => this.openPanel('army'), { active: this.panelOpen && this.panelMode === 'army' }),
        cmd(t('panel.production'), iconFactory(), () => this.openPanel('production'), { active: this.panelOpen && this.panelMode === 'production' }),
        cmd(t('panel.research'), iconResearch(), () => this.openPanel('research'), { active: this.panelOpen && this.panelMode === 'research' }),
        cmd(t('panel.diplomacy'), iconDiplomacy(), () => this.openPanel('diplomacy'), { active: this.panelOpen && this.panelMode === 'diplomacy' }),
        cmd(t('panel.logistics'), iconTruck(), () => this.openPanel('logistics'), { active: this.panelOpen && this.panelMode === 'logistics' }),
      );
    }

    if (this.orderKind) {
      identity.append(el('span', { class: 'cmd-order-hint', text: `${t(`order.${this.orderKind}`)} — ${t('hud.pickTarget')}` }));
    }

    this.command.append(identity, buttons);
  }

  // ---- Contextual panel ----

  private renderPanel(force = false): void {
    const key = [
      this.panelMode,
      this.selection.unitIds.join(','),
      this.selection.cityId ?? '',
      this.selection.regionId ?? '',
      this.cityTab,
      i18n.locale,
      this.panelOpen ? 1 : 0,
      this.panelVersion,
    ].join('|');
    if (!force && key === this.panelKey) return;
    this.panelKey = key;
    clear(this.panel);
    const sim = this.shell.sim;
    if (!sim) {
      this.panel.hidden = true;
      return;
    }
    if (!this.panelOpen) {
      this.panel.hidden = true;
      return;
    }
    this.panel.hidden = false;
    this.panel.className = 'ctx-panel open';

    const header = el('div', { class: 'ctx-header' }, [
      el('div', { class: 'ctx-heading' }),
      el('button', { class: 'ctx-close', attrs: { type: 'button', title: t('ui.close') }, html: iconClose(), on: { click: () => this.closePanel() } }),
    ]);
    this.panel.appendChild(header);
    const heading = header.firstElementChild as HTMLElement;
    const body = el('div', { class: 'ctx-body' });
    this.panel.appendChild(body);

    const ctx = sim.ctx;
    const playerId = ctx.state.playerCountryId;

    if (this.panelMode === 'context') {
      const unit = this.selectedUnits()[0];
      if (this.selection.unitIds.length > 1) {
        this.renderGroup(body, this.selectedUnits(), heading);
      } else if (unit) {
        this.renderUnit(ctx, unit, body, heading);
      } else if (this.selection.cityId) {
        this.renderCity(ctx, this.selection.cityId, playerId, body, heading);
      } else if (this.selection.regionId) {
        this.renderRegion(ctx, this.selection.regionId, body, heading);
      } else {
        body.appendChild(el('p', { class: 'hint', text: t('hud.noSelection') }));
      }
      return;
    }

    switch (this.panelMode) {
      case 'army':
        heading.append(el('span', { class: 'ctx-title', text: t('panel.army') }));
        this.renderArmy(ctx, playerId, body);
        break;
      case 'production':
        heading.append(el('span', { class: 'ctx-title', text: t('panel.production') }));
        this.renderProduction(ctx, playerId, body);
        break;
      case 'research':
        heading.append(el('span', { class: 'ctx-title', text: t('panel.research') }));
        this.renderResearch(ctx, playerId, body);
        break;
      case 'diplomacy':
        heading.append(el('span', { class: 'ctx-title', text: t('panel.diplomacy') }));
        this.renderDiplomacy(ctx, playerId, body);
        break;
      case 'logistics':
        heading.append(el('span', { class: 'ctx-title', text: t('panel.logistics') }));
        this.renderLogistics(ctx, playerId, body);
        break;
      case 'events':
        heading.append(el('span', { class: 'ctx-title', text: t('panel.events') }));
        this.renderEvents(ctx, body);
        break;
      default:
        break;
    }
  }

  private renderUnit(ctx: Simulation['ctx'], unit: UnitState, body: HTMLElement, heading: HTMLElement): void {
    const def = ctx.db.units.get(unit.defId);
    const owner = ctx.db.countries.get(unit.ownerId);
    const region = unit.regionId ? ctx.db.regions.tryGet(unit.regionId) : null;
    heading.append(
      el('span', { class: 'ctx-kicker', text: t(`category.${def.category}`) }),
      el('span', { class: 'ctx-title', text: t(def.nameKey) }),
      el('span', { class: 'ctx-sub', text: `${t(owner.nameKey)} · ${region ? t(region.nameKey) : t('ui.unknown')}` }),
    );

    body.appendChild(
      el('div', { class: 'stat-strip' }, [
        statChip(t('header.status'), t(`order.${unit.status}`)),
        statChip(t('header.readiness'), `${Math.round(unit.readiness * 100)}%`),
        statChip(t('header.morale'), `${Math.round(unit.morale)}`),
      ]),
    );
    body.appendChild(
      el('div', { class: 'bar-stack' }, [
        labelledBar(t('header.hp'), unit.hp, unit.maxHp, 'hp'),
        labelledBar(t('header.fuel'), unit.fuel, unit.maxFuel, 'fuel'),
        labelledBar(t('header.ammo'), unit.ammo, unit.maxAmmo, 'ammo'),
      ]),
    );
    body.appendChild(
      el('div', { class: 'stat-grid' }, [
        statCell(t('header.armor'), String(def.armor)),
        statCell(t('header.unitSpeed'), `${def.speedKmh} km/h`),
        statCell(t('header.vision'), `${def.visionKm} km`),
        statCell(t('header.range'), `${maxWeaponRange(ctx, unit)} km`),
      ]),
    );
    body.appendChild(
      el('div', { class: 'panel-subhead', text: t('header.weapons') }),
    );
    const weapons = def.weaponIds
      .map((wid) => ctx.db.weapons.tryGet(wid))
      .filter((w): w is NonNullable<typeof w> => !!w);
    body.appendChild(
      el('div', { class: 'weapon-list' }, weapons.length
        ? weapons.map((weapon) =>
            el('div', { class: 'weapon-row' }, [
              el('span', { class: 'weapon-name', text: t(weapon.nameKey) }),
              el('span', { class: 'weapon-stats', text: `${weapon.rangeKm} km · ${weapon.damage}` }),
            ]),
          )
        : [el('p', { class: 'hint', text: t('ui.none') })]),
    );
    body.appendChild(
      el('div', { class: 'action-grid' }, [
        button(t('order.move'), () => this.setOrderKind('move'), { class: 'btn' }),
        button(t('order.attack'), () => this.setOrderKind('attack'), { class: 'btn' }),
        button(t('order.patrol'), () => this.setOrderKind('patrol'), { class: 'btn' }),
        button(t('order.stop'), () => {
          for (const id of this.selection.unitIds) {
            const u = ctx.unitIndex.get(id);
            if (u) stopUnit(u);
          }
          this.refresh(true);
        }, { class: 'btn' }),
        button(t('order.retreat'), () => this.retreatSelection(), { class: 'btn' }),
        button(t('ui.select'), () => {
          this.shell.camera.focusWorld(unit.x, unit.y, Math.max(this.shell.camera.zoom, 0.8));
        }, { class: 'btn' }),
      ]),
    );
  }

  private renderGroup(body: HTMLElement, units: UnitState[], heading: HTMLElement): void {
    const ctx = this.shell.sim!.ctx;
    const hp = units.reduce((a, u) => a + u.hp / u.maxHp, 0) / units.length;
    const fuel = units.reduce((a, u) => a + u.fuel / u.maxFuel, 0) / units.length;
    const ammo = units.reduce((a, u) => a + u.ammo / u.maxAmmo, 0) / units.length;
    heading.append(
      el('span', { class: 'ctx-kicker', text: t('hud.group') }),
      el('span', { class: 'ctx-title', text: t('hud.groupSelected', { count: units.length }) }),
      el('span', { class: 'ctx-sub', text: t('hud.groupHint') }),
    );
    body.appendChild(
      el('div', { class: 'bar-stack' }, [
        labelledBar(t('header.hp'), hp, 1, 'hp'),
        labelledBar(t('header.fuel'), fuel, 1, 'fuel'),
        labelledBar(t('header.ammo'), ammo, 1, 'ammo'),
      ]),
    );
    const byDef = new Map<string, UnitState[]>();
    for (const unit of units) {
      const arr = byDef.get(unit.defId) ?? [];
      arr.push(unit);
      byDef.set(unit.defId, arr);
    }
    body.appendChild(
      el('div', { class: 'list-stack' }, [...byDef.entries()].map(([defId, group]) => {
        const def = ctx.db.units.get(defId);
        const avgHp = Math.round((group.reduce((a, u) => a + u.hp / u.maxHp, 0) / group.length) * 100);
        return el('button', {
          class: 'list-row',
          attrs: { type: 'button' },
          on: {
            click: () => {
              this.selection.unitIds = [group[0]!.id];
              this.refresh(true);
            },
          },
        }, [
          el('span', { text: `${t(def.nameKey)} ×${group.length}` }),
          el('span', { class: 'list-value', text: `${avgHp}%` }),
        ]);
      })),
    );
    body.appendChild(
      el('div', { class: 'action-grid' }, [
        button(t('order.move'), () => this.setOrderKind('move'), { class: 'btn' }),
        button(t('order.attack'), () => this.setOrderKind('attack'), { class: 'btn' }),
        button(t('order.patrol'), () => this.setOrderKind('patrol'), { class: 'btn' }),
        button(t('order.stop'), () => {
          for (const unit of units) stopUnit(unit);
          this.refresh(true);
        }, { class: 'btn' }),
      ]),
    );
  }

  private renderCity(ctx: Simulation['ctx'], cityId: string, playerId: string, body: HTMLElement, heading: HTMLElement): void {
    const city = ctx.state.cities[cityId];
    const def = this.shell.db.cities.tryGet(cityId);
    if (!city || !def) return;
    const owner = ctx.db.countries.get(city.ownerId);
    const region = this.shell.db.regions.tryGet(city.regionId);
    const own = city.ownerId === playerId;
    heading.append(
      el('span', { class: 'ctx-kicker', text: def.tier === 'capital' ? t('hud.capital') : t('panel.city') }),
      el('span', { class: 'ctx-title', text: t(def.nameKey) }),
      el('span', { class: 'ctx-sub' }, [
        el('span', { class: 'flag-dot', style: { background: owner.color } }),
        el('span', { text: `${t(owner.nameKey)} · ${region ? t(region.nameKey) : ''}` }),
      ]),
    );

    const tabs: Array<{ id: CityTab; key: string }> = [
      { id: 'overview', key: 'panel.overview' },
      { id: 'production', key: 'panel.production' },
      { id: 'construction', key: 'panel.construction' },
      { id: 'research', key: 'panel.research' },
      { id: 'logistics', key: 'panel.logistics' },
    ];
    body.appendChild(
      el('div', { class: 'ctx-tabs' }, tabs.map((tab) =>
        button(t(tab.key), () => {
          this.cityTab = tab.id;
          this.refresh(true);
        }, { class: `ctx-tab ${this.cityTab === tab.id ? 'active' : ''}` }),
      )),
    );

    if (this.cityTab === 'overview') {
      const buildings = ctx.state.buildings.filter((b) => b.cityId === cityId);
      const garrison = ctx.state.units.filter((u) => u.baseCityId === cityId && u.status !== 'destroyed').length;
      body.appendChild(
        el('div', { class: 'stat-grid' }, [
          statCell(t('stat.population'), fmt(city.population)),
          statCell(t('header.income'), fmt(city.economy)),
          statCell(t('header.buildings'), String(buildings.length)),
          statCell(t('header.units'), String(garrison)),
        ]),
      );
      body.appendChild(
        el('div', { class: 'panel-subhead', text: t('header.queue') }),
      );
      body.appendChild(
        el('div', { class: 'queue-list' }, city.queue.length
          ? city.queue.map((entry) => {
              const d = entry.kind === 'unit' ? ctx.db.units.get(entry.defId) : ctx.db.buildings.get(entry.defId);
              return el('div', { class: 'queue-row' }, [
                el('span', { class: 'queue-name', text: t(d.nameKey) }),
                el('span', { class: 'queue-time', text: `${Math.ceil(entry.remainingHours)}h` }),
              ]);
            })
          : [el('p', { class: 'hint', text: t('ui.none') })]),
      );
      body.appendChild(
        el('div', { class: 'panel-subhead', text: t('header.buildings') }),
      );
      body.appendChild(
        el('div', { class: 'chip-wrap' }, buildings.slice(0, 12).map((b) => {
          const bdef = ctx.db.buildings.get(b.defId);
          return el('span', { class: 'chip', text: t(bdef.nameKey) });
        })),
      );
      if (own) {
        body.appendChild(
          el('div', { class: 'action-grid' }, [
            button(t('ui.save'), () => this.openSaveLoad(), { class: 'btn' }),
            button(t('ui.select'), () => this.focusHome(), { class: 'btn' }),
          ]),
        );
      }
    } else if (this.cityTab === 'production' || this.cityTab === 'construction') {
      this.renderCityProduction(ctx, cityId, playerId, body, this.cityTab === 'construction');
    } else if (this.cityTab === 'research') {
      this.renderResearch(ctx, playerId, body);
    } else {
      this.renderLogistics(ctx, playerId, body);
    }
  }

  private renderCityProduction(ctx: Simulation['ctx'], cityId: string, playerId: string, body: HTMLElement, buildings: boolean): void {
    const country = ctx.state.countries[playerId]!;
    const affordable = (cost: Record<string, number>): boolean =>
      Object.entries(cost).every(([rid, amount]) => (country.resources[rid] ?? 0) >= amount);

    if (!buildings) {
      const categories = ['ground', 'air', 'naval', 'airDefense'] as const;
      for (const category of categories) {
        const defs = ctx.db.units.all().filter((u) => u.category === category);
        if (!defs.length) continue;
        body.appendChild(el('div', { class: 'panel-subhead', text: t(`category.${category}`) }));
        body.appendChild(
          el('div', { class: 'card-grid' }, defs.map((def) => {
            const check = canProduceUnit(ctx, cityId, playerId, def.id);
            const canPay = affordable(def.cost);
            return el('button', {
              class: 'prod-card',
              attrs: { type: 'button', disabled: !check.ok || !canPay },
              title: check.ok ? costLabel(def.cost) : check.reason ?? '',
              on: {
                click: () => {
                  const result = enqueueProduction(ctx, cityId, 'unit', def.id);
                  this.toast(result.ok ? t('notify.orderIssued') : t('notify.actionsBlocked'), result.ok ? 'info' : 'warn');
                  this.refresh(true);
                },
              },
            }, [
              el('span', { class: 'prod-name', text: t(def.nameKey) }),
              el('span', { class: 'prod-cost', text: costLabel(def.cost) }),
              el('span', { class: 'prod-time', text: `${def.buildTimeHours}h` }),
            ]);
          })),
        );
      }
    } else {
      body.appendChild(
        el('div', { class: 'card-grid' }, ctx.db.buildings.all().map((def) => {
          const check = canConstructBuilding(ctx, cityId, playerId, def.id);
          return el('button', {
            class: 'prod-card',
            attrs: { type: 'button', disabled: !check.ok },
            title: check.ok ? costLabel(def.cost) : check.reason ?? '',
            on: {
              click: () => {
                const result = enqueueProduction(ctx, cityId, 'building', def.id);
                this.toast(result.ok ? t('notify.orderIssued') : t('notify.actionsBlocked'), result.ok ? 'info' : 'warn');
                this.refresh(true);
              },
            },
          }, [
            el('span', { class: 'prod-name', text: t(def.nameKey) }),
            el('span', { class: 'prod-cost', text: costLabel(def.cost) }),
            el('span', { class: 'prod-time', text: `${def.buildTimeHours}h` }),
          ]);
        })),
      );
    }
    const city = ctx.state.cities[cityId];
    if (city && city.queue.length) {
      body.appendChild(el('div', { class: 'panel-subhead', text: t('header.queue') }));
      body.appendChild(
        el('div', { class: 'queue-list' }, city.queue.map((entry) => {
          const d = entry.kind === 'unit' ? ctx.db.units.get(entry.defId) : ctx.db.buildings.get(entry.defId);
          return el('div', { class: 'queue-row' }, [
            el('span', { class: 'queue-name', text: t(d.nameKey) }),
            el('span', { class: 'queue-time', text: `${Math.ceil(entry.remainingHours)}h` }),
            button('×', () => {
              cancelProduction(ctx, entry.id);
              this.refresh(true);
            }, { class: 'btn btn-small' }),
          ]);
        })),
      );
    }
  }

  private renderRegion(ctx: Simulation['ctx'], regionId: string, body: HTMLElement, heading: HTMLElement): void {
    const region = ctx.state.regions[regionId];
    const def = ctx.db.regions.get(regionId);
    if (!region) return;
    const owner = ctx.db.countries.get(def.countryId);
    const controller = ctx.db.countries.get(region.controllerId);
    const cities = this.shell.db.regionCities[region.regionIndex] ?? [];
    heading.append(
      el('span', { class: 'ctx-kicker', text: t('panel.region') }),
      el('span', { class: 'ctx-title', text: t(def.nameKey) }),
      el('span', { class: 'ctx-sub' }, [
        el('span', { class: 'flag-dot', style: { background: controller.color } }),
        el('span', { text: `${t(owner.nameKey)} → ${t(controller.nameKey)}` }),
        region.contested ? badge(t('order.engaged'), 'bad') : null,
      ]),
    );
    body.appendChild(
      el('div', { class: 'stat-grid' }, [
        statCell(t('header.control'), `${Math.round(region.control * 100)}%`),
        statCell(t('header.supply'), `${Math.round(region.supply * 100)}%`),
        statCell(t('header.population'), fmt(region.population)),
        statCell(t('header.terrain'), t(`terrain.${def.terrain}`)),
      ]),
    );
    body.appendChild(progressBar(region.control, `${t('header.control')} ${Math.round(region.control * 100)}%`));
    body.appendChild(el('div', { class: 'panel-subhead', text: t('panel.city') }));
    body.appendChild(
      el('div', { class: 'list-stack' }, cities.length
        ? cities.map((cid) => {
            const cdef = this.shell.db.cities.get(cid);
            return el('button', {
              class: 'list-row',
              attrs: { type: 'button' },
              on: {
                click: () => {
                  this.selection.cityId = cid;
                  this.panelOpen = true;
                  this.refresh(true);
                },
              },
            }, [
              el('span', { text: t(cdef.nameKey) }),
              el('span', { class: 'list-value', text: cdef.tier }),
            ]);
          })
        : [el('p', { class: 'hint', text: t('ui.none') })]),
    );
    body.appendChild(
      el('div', { class: 'action-grid' }, [
        button(t('order.capture'), () => {
          if (this.selection.unitIds.length === 0) {
            this.toast(t('hud.selectUnitsFirst'), 'warn');
            return;
          }
          this.setOrderKind('capture');
        }, { class: 'btn' }),
        button(t('ui.select'), () => {
          const cell = this.shell.db.regionCells[region.regionIndex]?.[0] ?? 0;
          const p = this.shell.db.map.cellCenter(cell);
          this.shell.camera.focusWorld(p.x, p.y, Math.max(this.shell.camera.zoom, 0.3));
        }, { class: 'btn' }),
      ]),
    );
  }

  private renderArmy(ctx: Simulation['ctx'], playerId: string, body: HTMLElement): void {
    const units = ctx.state.units.filter((u) => u.ownerId === playerId && u.status !== 'destroyed');
    body.appendChild(
      el('div', { class: 'stat-strip' }, [
        statChip(t('header.units'), String(units.length)),
        statChip(t('category.ground'), String(units.filter((u) => ctx.db.units.get(u.defId).domain === 'land').length)),
        statChip(t('category.air'), String(units.filter((u) => ctx.db.units.get(u.defId).domain === 'air').length)),
        statChip(t('category.naval'), String(units.filter((u) => ctx.db.units.get(u.defId).domain === 'sea').length)),
      ]),
    );
    for (const domain of ['land', 'air', 'sea'] as const) {
      const list = units.filter((u) => ctx.db.units.get(u.defId).domain === domain);
      if (!list.length) continue;
      body.appendChild(el('div', { class: 'panel-subhead', text: t(`category.${domain}`) }));
      const grouped = new Map<string, UnitState[]>();
      for (const unit of list) {
        const arr = grouped.get(unit.defId) ?? [];
        arr.push(unit);
        grouped.set(unit.defId, arr);
      }
      body.appendChild(
        el('div', { class: 'list-stack' }, [...grouped.entries()].map(([defId, group]) => {
          const def = ctx.db.units.get(defId);
          const avgHp = Math.round((group.reduce((a, u) => a + u.hp / u.maxHp, 0) / group.length) * 100);
          return el('button', {
            class: 'list-row',
            attrs: { type: 'button' },
            on: {
              click: () => {
                this.selection.unitIds = group.map((u) => u.id);
                this.selection.cityId = null;
                this.panelMode = 'context';
                this.shell.camera.focusWorld(group[0]!.x, group[0]!.y, Math.max(this.shell.camera.zoom, 0.7));
                this.refresh(true);
              },
            },
          }, [
            el('span', { text: `${t(def.nameKey)} ×${group.length}` }),
            el('span', { class: 'list-value', text: `${avgHp}%` }),
          ]);
        })),
      );
    }
  }

  private renderProduction(ctx: Simulation['ctx'], playerId: string, body: HTMLElement): void {
    const cities = Object.values(ctx.state.cities).filter((c) => c.ownerId === playerId);
    if (!cities.length) {
      body.appendChild(el('p', { class: 'hint', text: t('ui.none') }));
      return;
    }
    if (!this.productionCityId || !ctx.state.cities[this.productionCityId] || ctx.state.cities[this.productionCityId]!.ownerId !== playerId) {
      this.productionCityId = cities[0]!.id;
    }
    const cityId = this.productionCityId;
    const cityDef = this.shell.db.cities.get(cityId);
    body.appendChild(
      el('div', { class: 'city-picker' }, [
        el('span', { class: 'panel-subhead', text: t('panel.city') }),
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
        el('span', { class: 'ctx-sub', text: `${t('header.queue')}: ${ctx.state.cities[cityId]?.queue.length ?? 0}` }),
      ]),
    );
    void cityDef;
    this.renderCityProduction(ctx, cityId, playerId, body, false);
  }

  private renderResearch(ctx: Simulation['ctx'], playerId: string, body: HTMLElement): void {
    const country = ctx.state.countries[playerId]!;
    const current = country.researching;
    if (current) {
      const tech = ctx.db.techs.get(current.techId);
      body.appendChild(
        el('div', { class: 'research-active' }, [
          el('span', { class: 'panel-subhead', text: t('panel.research') }),
          el('span', { class: 'research-name', text: t(tech.nameKey) }),
          progressBar(clamp(current.progressHours / tech.timeHours, 0, 1), `${Math.round((current.progressHours / tech.timeHours) * 100)}%`),
          button(t('ui.cancel'), () => {
            cancelResearch(ctx, playerId);
            this.refresh(true);
          }, { class: 'btn btn-small' }),
        ]),
      );
    }
    const available = availableTechs(ctx, playerId);
    body.appendChild(el('div', { class: 'panel-subhead', text: t('header.available') }));
    body.appendChild(
      el('div', { class: 'list-stack' }, available.length
        ? available.map((tech) => {
            const affordable = Object.entries(tech.cost).every(([rid, amount]) => (country.resources[rid] ?? 0) >= amount);
            return el('div', { class: 'tech-card' }, [
              el('div', { class: 'tech-head' }, [
                el('span', { class: 'tech-name', text: t(tech.nameKey) }),
                badge(`${tech.timeHours}h`, 'neutral'),
              ]),
              el('p', { class: 'hint', text: t(tech.descriptionKey) }),
              el('div', { class: 'tech-foot' }, [
                el('span', { class: 'prod-cost', text: costLabel(tech.cost) }),
                button(t('ui.start'), () => {
                  const result = startResearch(ctx, playerId, tech.id);
                  this.toast(result.ok ? t('notify.orderIssued') : result.reason ?? t('notify.actionsBlocked'), result.ok ? 'info' : 'warn');
                  this.refresh(true);
                }, { class: 'btn btn-small', disabled: !affordable || !!country.researching }),
              ]),
            ]);
          })
        : [el('p', { class: 'hint', text: t('ui.none') })]),
    );
  }

  private renderDiplomacy(ctx: Simulation['ctx'], playerId: string, body: HTMLElement): void {
    const relations = relationsOf(ctx, playerId).slice(0, 24);
    body.appendChild(
      el('div', { class: 'list-stack' }, relations.map(({ countryId, relation }) => {
        const def = ctx.db.countries.get(countryId);
        const tone = relation.status === 'war' ? 'bad' : relation.status === 'alliance' ? 'good' : relation.status === 'neutral' ? 'neutral' : 'warn';
        const actions: HTMLElement[] = [];
        const act = (label: string, action: Parameters<typeof performDiplomacy>[3]): void => {
          actions.push(button(label, () => {
            const result = performDiplomacy(ctx, playerId, countryId, action);
            this.toast(result.ok ? t('notify.orderIssued') : t('notify.actionsBlocked'), result.ok ? 'info' : 'warn');
            this.refresh(true);
          }, { class: 'btn btn-small' }));
        };
        if (relation.status === 'war') act(t('diplo.offerPeace'), 'offerPeace');
        else act(t('diplo.declareWar'), 'declareWar');
        if (relation.status !== 'alliance') act(t('diplo.proposeAlliance'), 'proposeAlliance');
        if (relation.status !== 'trade' && relation.status !== 'war') act(t('diplo.trade'), 'tradeAgreement');
        return el('div', { class: 'diplo-card' }, [
          el('div', { class: 'diplo-head' }, [
            el('span', { class: 'flag-dot', style: { background: def.color } }),
            el('span', { class: 'entity-name', text: t(def.nameKey) }),
            badge(t(relation.status === 'nap' ? 'relation.nap' : `relation.${relation.status}`), tone),
          ]),
          el('div', { class: 'action-grid compact' }, actions),
        ]);
      })),
    );
  }

  private renderLogistics(ctx: Simulation['ctx'], playerId: string, body: HTMLElement): void {
    const supply = averageSupply(ctx, playerId);
    body.appendChild(
      el('div', { class: 'stat-strip' }, [
        statChip(t('header.supply'), `${Math.round(supply * 100)}%`),
        statChip(t('header.stability'), `${Math.round(ctx.state.countries[playerId]!.stability)}%`),
      ]),
    );
    body.appendChild(progressBar(supply, `${Math.round(supply * 100)}%`));
    const low = ctx.state.units.filter((u) => u.ownerId === playerId && (u.ammo < u.maxAmmo * 0.4 || u.fuel < u.maxFuel * 0.4));
    body.appendChild(el('div', { class: 'panel-subhead', text: t('header.units') }));
    body.appendChild(
      el('div', { class: 'list-stack' }, low.length
        ? low.slice(0, 12).map((u) => {
            const def = ctx.db.units.get(u.defId);
            return el('div', { class: 'list-row' }, [
              el('span', { text: t(def.nameKey) }),
              el('span', { class: 'list-value', text: `${Math.round((u.fuel / u.maxFuel) * 100)}% ${t('header.fuel')}` }),
            ]);
          })
        : [el('p', { class: 'hint', text: t('ui.none') })]),
    );
    const regions = Object.values(ctx.state.regions)
      .filter((r) => r.controllerId === playerId)
      .sort((a, b) => a.supply - b.supply)
      .slice(0, 8);
    body.appendChild(el('div', { class: 'panel-subhead', text: t('header.regions') }));
    body.appendChild(
      el('div', { class: 'list-stack' }, regions.map((region) => {
        const def = ctx.db.regions.get(region.id);
        return el('div', { class: 'list-row' }, [
          el('span', { text: t(def.nameKey) }),
          el('span', { class: 'list-value', text: `${Math.round(region.supply * 100)}%` }),
        ]);
      })),
    );
  }

  private renderEvents(ctx: Simulation['ctx'], body: HTMLElement): void {
    const entries = ctx.state.eventState.log.slice(-20).reverse();
    body.appendChild(
      el('div', { class: 'list-stack' }, entries.length
        ? entries.map((entry) =>
            el('div', { class: 'event-row' }, [
              el('span', { class: 'event-date', text: `D${Math.floor(entry.tick / 1440)}` }),
              el('span', { text: t(entry.titleKey) }),
            ]),
          )
        : [el('p', { class: 'hint', text: t('ui.none') })]),
    );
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

  // ---- Toasts ----

  toast(text: string, level: 'info' | 'warn' | 'error' = 'info', duration = 4200): void {
    const node = el('div', { class: `toast toast-${level}`, text });
    this.toasts.appendChild(node);
    this.toastList.push({ node, expires: performance.now() + duration });
    while (this.toastList.length > 4) {
      const old = this.toastList.shift();
      old?.node.remove();
    }
  }

  /**
   * Per-frame hook. Deliberately tiny: it only expires toasts and asks for a
   * throttled value refresh. It never lays out or rebuilds the HUD.
   */
  update(): void {
    const now = performance.now();
    for (let i = this.toastList.length - 1; i >= 0; i--) {
      const toast = this.toastList[i]!;
      if (now <= toast.expires) continue;
      toast.node.classList.add('toast-out');
      const node = toast.node;
      window.setTimeout(() => node.remove(), 300);
      this.toastList.splice(i, 1);
    }
    if (this.saveState === 'saved' && this.saveStateTimer && now > this.saveStateTimer) {
      this.saveState = null;
      this.saveStateTimer = 0;
      this.renderSaveFlag();
    }
    this.refresh(false);
  }

  // ---- Menus / modals ----

  private modal(title: string, content: HTMLElement[], onClose?: () => void): void {
    clear(this.modalRoot);
    this.modalRoot.classList.remove('fullscreen');
    const backdrop = el('div', {
      class: 'modal-backdrop',
      on: {
        click: (event) => {
          if (event.target === backdrop) this.closeModal();
        },
      },
    });
    const close = (): void => {
      clear(this.modalRoot);
      this.modalRoot.classList.remove('open', 'fullscreen');
      onClose?.();
    };
    const box = el('div', { class: 'modal', attrs: { role: 'dialog', 'aria-modal': 'true' } }, [
      el('div', { class: 'modal-head' }, [
        el('h2', { text: title }),
        button('×', () => this.closeModal(), { class: 'btn btn-ghost modal-close', title: t('ui.close') }),
      ]),
      el('div', { class: 'modal-body' }, content),
    ]);
    backdrop.appendChild(box);
    this.modalRoot.appendChild(backdrop);
    this.modalRoot.classList.add('open');
    // One back entry per dialog. Re-populating the same dialog (saving, then
    // refreshing the slot list) must not stack duplicate navigation states.
    const top = this.backStack[this.backStack.length - 1];
    if (top?.kind === 'modal') top.close = close;
    else this.pushBack('modal', close);
  }

  /** New campaign: the full country roster, rebuilt to the reference screen. */
  openCountrySelect(): void {
    this.menu.hide();
    this.countrySelect.show();
    const top = this.backStack[this.backStack.length - 1];
    if (top?.kind === 'country') return;
    this.pushBack('country', () => {
      this.countrySelect.hide();
      this.showMainMenu();
    });
  }

  startCampaign(countryId: string): void {
    // Close a dialog that launched the campaign before the loader appears.
    // (The country screen pops its own entry in its start handler.)
    const top = this.backStack[this.backStack.length - 1];
    if (top?.kind === 'modal') this.popBackEntry()?.close();
    clear(this.modalRoot);
    this.modalRoot.classList.remove('open', 'fullscreen');
    this.countrySelect.hide();
    this.menu.hide();
    this.selection.unitIds = [];
    this.selection.regionId = null;
    this.selection.cityId = null;
    this.panelOpen = false;
    this.panelMode = 'context';
    void this.shell.startCampaign(countryId);
  }

  private async continueCampaign(): Promise<void> {
    const latest = latestSave();
    if (!latest) {
      this.toast(t('menu.continueEmpty'), 'warn');
      return;
    }
    this.menu.hide();
    try {
      const ok = await this.shell.loadSlot(latest.slot);
      if (ok) this.toast(t('notify.loaded'), 'info');
      else this.showMainMenu();
    } catch (err) {
      this.showMainMenu();
      this.toast(t('notify.loadFailed', { reason: (err as Error).message }), 'error', 7000);
    }
  }

  openMainMenu(): void {
    const sim = this.shell.sim;
    if (sim) {
      // Persist before leaving the battlefield, as the brief requires.
      try {
        this.shell.saveSlot(AUTOSAVE_SLOT);
      } catch {
        // Autosave failures are surfaced by the save indicator path.
      }
      this.refreshMenuInfo();
    }
    this.showMainMenu();
  }

  openSettings(): void {
    const qualitySelect = el('select', {
      class: 'select',
      on: {
        change: (event) => {
          this.shell.setQuality((event.target as HTMLSelectElement).value as QualityTier);
        },
      },
    }, (['high', 'medium', 'low'] as QualityTier[]).map((tier) =>
      el('option', { text: t(`quality.${tier}`), attrs: { value: tier, selected: this.shell.renderer.currentQuality === tier } }),
    ));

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
          on: {
            change: (event) => {
              this.shell.renderer.layers[key] = (event.target as HTMLInputElement).checked;
              if (key === 'political') this.shell.renderer.invalidatePolitical();
              this.refresh(true);
            },
          },
        }),
      ]);

    this.modal(t('ui.settings'), [
      section('ui.language', [languageSelect]),
      section('ui.quality', [qualitySelect, el('p', { class: 'hint', text: t('ui.qualityHint') })]),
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
        layerToggle('header.roads', 'roads'),
      ]),
      section('panel.save', [
        el('div', { class: 'action-grid' }, [
          button(t('save.quickSave'), () => {
            try {
              this.shell.saveSlot(QUICK_SLOT);
              this.toast(t('notify.saved', { slot: t('save.quickSave') }), 'info');
            } catch (err) {
              this.toast(t('notify.saveFailed', { reason: (err as Error).message }), 'error');
            }
          }, { class: 'btn btn-small', disabled: !this.shell.sim }),
          button(t('panel.save'), () => this.openSaveLoad(), { class: 'btn btn-small' }),
        ]),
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
    this.modal(t('menu.howToPlay'), [
      el('p', { class: 'hint', text: t('game.tutorialHint') }),
      section('panel.orders', [
        row(t('order.move'), t('help.tapMove')),
        row(t('order.attack'), t('help.tapAttack')),
        row(t('order.capture'), t('help.tapCapture')),
        row(t('ui.zoomIn'), t('help.pinch')),
        row(t('ui.help'), t('help.longPress')),
      ]),
    ]);
  }

  openSaveLoad(): void {
    const saveInfo = this.shell.menuInfo();
    const slots: Array<{ slot: string; labelKey: string }> = [
      { slot: AUTOSAVE_SLOT, labelKey: 'save.autosave' },
      { slot: QUICK_SLOT, labelKey: 'save.quickSave' },
      ...MANUAL_SLOTS.map((slot) => ({ slot, labelKey: 'ui.slot' })),
    ];
    const rows: HTMLElement[] = [];
    let anyValid = false;
    for (const entry of slots) {
      // Inspect the payload before the player taps Load so an empty slot and a
      // damaged slot are different, explicit states instead of both looking
      // "empty" and then failing on tap.
      const status = readSaveStatus(entry.slot);
      const info = status.state === 'ok' ? status : null;
      const valid = status.state === 'ok';
      if (valid) anyValid = true;
      const isManual = MANUAL_SLOTS.includes(entry.slot as (typeof MANUAL_SLOTS)[number]);
      const label = isManual ? `${t(entry.labelKey)} ${entry.slot}` : t(entry.labelKey);
      const countryName = status.meta?.countryNameKey ? t(status.meta.countryNameKey) : null;
      const when = status.savedAt ? new Date(status.savedAt).toLocaleString() : null;
      const detail = status.state === 'ok'
        ? [countryName, status.meta?.date, when, status.recovered ? t('save.recovered') : null].filter(Boolean).join(' · ')
        : status.state === 'corrupt'
          ? `${t('save.corrupt')} — ${t('save.corruptHint')}`
          : t('ui.empty');
      rows.push(
        el('div', { class: `save-row ${status.state}` }, [
          el('div', { class: 'save-meta' }, [
            el('strong', { text: label }),
            el('span', { class: `hint ${status.state === 'corrupt' ? 'save-corrupt-hint' : ''}`, text: detail }),
          ]),
          el('div', { class: 'save-actions' }, [
            button(t('ui.save'), () => {
              try {
                this.shell.saveSlot(entry.slot);
                this.toast(t('notify.saved', { slot: label }), 'info');
                this.openSaveLoad();
              } catch (err) {
                this.toast(t('notify.saveFailed', { reason: (err as Error).message }), 'error');
              }
            }, { class: 'btn btn-small', disabled: !this.shell.sim }),
            button(t('ui.load'), () => { void this.loadSlotFromDialog(entry.slot); }, { class: 'btn btn-small', disabled: !info }),
            button(t('ui.delete'), () => {
              deleteSave(entry.slot);
              this.openSaveLoad();
            }, { class: 'btn btn-small btn-danger', disabled: status.state === 'empty' }),
          ]),
        ]),
      );
    }
    const sim = this.shell.sim;
    const exportArea = el('textarea', { class: 'save-text', attrs: { placeholder: 'AUREXIS save JSON', rows: 4 } });
    this.modal(t('panel.save'), [
      ...(saveInfo
        ? [
            el('div', { class: 'save-summary' }, [
              el('span', { class: 'menu-save-dot' }),
              el('span', { text: `${saveInfo.countryName ?? ''} ${saveInfo.date ?? ''}` }),
              saveInfo.playtimeSeconds !== undefined
                ? el('span', { class: 'hint', text: `${t('save.playtime')} ${formatPlaytime(saveInfo.playtimeSeconds)}` })
                : null,
            ]),
          ]
        : []),
      ...(!anyValid ? [el('p', { class: 'hint save-empty-note', text: t('save.noSaves') })] : []),
      ...rows,
      section('ui.export', [
        el('div', { class: 'action-grid' }, [
          button(t('ui.export'), () => {
            if (!sim) return;
            const save = serializeState(sim.ctx.state, this.saveMeta());
            exportArea.value = JSON.stringify(save);
            exportArea.select();
          }, { class: 'btn btn-small' }),
          button(t('ui.import'), () => {
            let result: ReturnType<typeof deserializeSave>;
            try {
              result = deserializeSave(JSON.parse(exportArea.value));
            } catch (err) {
              this.toast(t('notify.loadFailed', { reason: (err as Error).message }), 'error');
              return;
            }
            this.closeModal();
            void this.shell
              .startCampaign(result.state.playerCountryId, result.state)
              .then((ok) => {
                if (!ok) this.showMainMenu();
              });
          }, { class: 'btn btn-small' }),
        ]),
        exportArea,
      ]),
      el('p', { class: 'hint', text: `Log entries: ${getLogEntries().length}` }),
    ]);
  }

  /**
   * Load from the save dialog. The dialog closes first so the staged loader is
   * the only overlay, and any failure re-opens the dialog with an explicit
   * error toast instead of leaving the player on a stuck loading screen.
   */
  private async loadSlotFromDialog(slot: string): Promise<boolean> {
    this.closeModal();
    try {
      const ok = await this.shell.loadSlot(slot);
      if (ok) {
        this.toast(t('notify.loaded'), 'info');
        return true;
      }
      // The start path already returned to the menu; let the player retry.
      this.openSaveLoad();
      return false;
    } catch (err) {
      this.toast(t('notify.loadFailed', { reason: (err as Error).message }), 'error', 8000);
      this.openSaveLoad();
      return false;
    }
  }

  private saveMeta(): SaveMeta | undefined {
    const sim = this.shell.sim;
    if (!sim) return undefined;
    const country = this.shell.db.countries.get(sim.ctx.state.playerCountryId);
    const startMinutes = Date.now();
    void startMinutes;
    return {
      day: sim.ctx.clock.dayNumber,
      date: sim.ctx.clock.formatDate(),
      countries: Object.keys(sim.ctx.state.countries).length,
      units: sim.ctx.state.units.length,
      countryId: country.id,
      countryNameKey: country.nameKey,
      campaign: t('menu.tagline'),
      playtimeSeconds: sim.ctx.clock.dayNumber * 0,
    };
  }

  private closeModal(): void {
    const top = this.backStack[this.backStack.length - 1];
    if (top?.kind === 'modal') {
      this.popBackEntry()?.close();
      return;
    }
    clear(this.modalRoot);
    this.modalRoot.classList.remove('open', 'fullscreen');
  }

  dispose(): void {
    window.removeEventListener('popstate', this.handlePopState);
    this.detachSimulation();
    for (const off of this.listeners) off();
    this.listeners = [];
  }
}

// ---- Small presentation helpers ----

function stripBar(tone: string, ratio: number): HTMLElement {
  return el('span', { class: `strip-bar ${tone}` }, [
    el('span', { class: 'strip-bar-fill', style: { width: `${clamp(ratio, 0, 1) * 100}%` } }),
  ]);
}

function iconCalendar(): string {
  return `<svg viewBox="0 0 24 24"><rect x="3.5" y="5" width="17" height="15" rx="2" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M3.5 9.5h17M8 3v4M16 3v4" stroke="currentColor" stroke-width="1.4"/></svg>`;
}
function iconMail(): string {
  return `<svg viewBox="0 0 24 24"><rect x="3" y="6" width="18" height="12" rx="2" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M4 7.5l8 6 8-6" fill="none" stroke="currentColor" stroke-width="1.4"/></svg>`;
}
function iconPopulation(): string {
  return `<svg viewBox="0 0 24 24"><circle cx="12" cy="8" r="3.4" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M5 20c0-3.6 3.1-6 7-6s7 2.4 7 6" fill="none" stroke="currentColor" stroke-width="1.4"/></svg>`;
}
function iconChevron(): string {
  return `<svg viewBox="0 0 24 24"><path d="M9 5l7 7-7 7" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>`;
}

function statChip(label: string, value: string): HTMLElement {
  return el('div', { class: 'stat-chip' }, [
    el('span', { class: 'stat-chip-label', text: label }),
    el('span', { class: 'stat-chip-value', text: value }),
  ]);
}

function statCell(label: string, value: string): HTMLElement {
  return el('div', { class: 'stat-cell' }, [
    el('span', { class: 'stat-cell-label', text: label }),
    el('span', { class: 'stat-cell-value', text: value }),
  ]);
}

function labelledBar(label: string, value: number, max: number, tone: string): HTMLElement {
  const ratio = clamp(max > 0 ? value / max : 0, 0, 1);
  return el('div', { class: `labelled-bar ${tone}` }, [
    el('div', { class: 'labelled-bar-head' }, [
      el('span', { text: label }),
      el('span', { class: 'labelled-bar-value', text: `${Math.round(value)} / ${Math.round(max)}` }),
    ]),
    el('div', { class: 'bar-track' }, [el('div', { class: 'bar-fill', style: { width: `${ratio * 100}%` } })]),
  ]);
}

function costLabel(cost: Record<string, number>): string {
  return Object.entries(cost)
    .map(([rid, amount]) => `${rid === 'money' ? '¤' : rid === 'fuel' ? '⛽' : rid === 'ammunition' ? '▮' : '⚙'}${amount}`)
    .join(' ');
}

function iconCoin(): string {
  return `<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="8" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M12 7v10M9.6 9.4h3.6a2 2 0 010 4H9.6" fill="none" stroke="currentColor" stroke-width="1.4"/></svg>`;
}
function iconFuel(): string {
  return `<svg viewBox="0 0 24 24"><path d="M12 3s5 5.6 5 9.2A5 5 0 017 12.2C7 8.6 12 3 12 3z" fill="none" stroke="currentColor" stroke-width="1.5"/></svg>`;
}
function iconAmmo(): string {
  return `<svg viewBox="0 0 24 24"><path d="M8 3h8v5l2 4v9H6v-9l2-4z" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M8 13h8" stroke="currentColor" stroke-width="1.5"/></svg>`;
}
function iconGear(): string {
  return `<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="3" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M12 3v3M12 18v3M3 12h3M18 12h3M5.6 5.6l2.1 2.1M16.3 16.3l2.1 2.1M18.4 5.6l-2.1 2.1M7.7 16.3l-2.1 2.1" stroke="currentColor" stroke-width="1.5"/></svg>`;
}
function iconPeople(): string {
  return `<svg viewBox="0 0 24 24"><circle cx="9" cy="8" r="3" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M3.5 20c0-3 2.5-5 5.5-5s5.5 2 5.5 5" fill="none" stroke="currentColor" stroke-width="1.5"/><circle cx="17" cy="9" r="2.4" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M15 20c0-2.4 1.6-4 3.5-4 1.4 0 2.6.7 3.2 1.8" fill="none" stroke="currentColor" stroke-width="1.4"/></svg>`;
}
function iconBell(): string {
  return `<svg viewBox="0 0 24 24"><path d="M6 17h12l-1.5-2.5V10a4.5 4.5 0 10-9 0v4.5z" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M10 20a2 2 0 004 0" fill="none" stroke="currentColor" stroke-width="1.5"/></svg>`;
}
function iconMenu(): string {
  return `<svg viewBox="0 0 24 24"><path d="M4 7h16M4 12h16M4 17h16" stroke="currentColor" stroke-width="1.8"/></svg>`;
}
function iconClose(): string {
  return `<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18" stroke="currentColor" stroke-width="1.8"/></svg>`;
}
function iconZoomIn(): string {
  return `<svg viewBox="0 0 24 24"><circle cx="10.5" cy="10.5" r="6" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M10.5 8v5M8 10.5h5M15 15l4.5 4.5" stroke="currentColor" stroke-width="1.6"/></svg>`;
}
function iconZoomOut(): string {
  return `<svg viewBox="0 0 24 24"><circle cx="10.5" cy="10.5" r="6" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M8 10.5h5M15 15l4.5 4.5" stroke="currentColor" stroke-width="1.6"/></svg>`;
}
function iconLayers(): string {
  return `<svg viewBox="0 0 24 24"><path d="M12 4l9 5-9 5-9-5z" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M3 14l9 5 9-5" fill="none" stroke="currentColor" stroke-width="1.5"/></svg>`;
}
function iconTarget(): string {
  return `<svg viewBox="0 0 24 24"><path d="M12 3l7 3v6c0 4.4-3 7.4-7 9-4-1.6-7-4.6-7-9V6z" fill="none" stroke="currentColor" stroke-width="1.5"/><circle cx="12" cy="11" r="2.4" fill="currentColor"/></svg>`;
}
function iconMove(): string {
  return `<svg viewBox="0 0 24 24"><path d="M4 12h16M14 6l6 6-6 6" fill="none" stroke="currentColor" stroke-width="1.7"/></svg>`;
}
function iconAttack(): string {
  return `<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="7" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M12 2v6M12 16v6M2 12h6M16 12h6" stroke="currentColor" stroke-width="1.5"/></svg>`;
}
function iconPatrol(): string {
  return `<svg viewBox="0 0 24 24"><path d="M4 16c4 0 4-8 8-8s4 8 8 8" fill="none" stroke="currentColor" stroke-width="1.6"/><circle cx="4" cy="16" r="1.6" fill="currentColor"/><circle cx="20" cy="16" r="1.6" fill="currentColor"/></svg>`;
}
function iconFlag(): string {
  return `<svg viewBox="0 0 24 24"><path d="M6 3v18" stroke="currentColor" stroke-width="1.8"/><path d="M6 4h11l-2.5 4L17 12H6z" fill="none" stroke="currentColor" stroke-width="1.5"/></svg>`;
}
function iconStop(): string {
  return `<svg viewBox="0 0 24 24"><rect x="7" y="7" width="10" height="10" rx="1" fill="none" stroke="currentColor" stroke-width="1.8"/></svg>`;
}
function iconInfo(): string {
  return `<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="8" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M12 11v6M12 8h.01" stroke="currentColor" stroke-width="1.8"/></svg>`;
}
function iconFactory(): string {
  return `<svg viewBox="0 0 24 24"><path d="M3 20V10l5 3V10l5 3V8l8 4v8z" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M7 20v-4M11 20v-4M15 20v-4" stroke="currentColor" stroke-width="1.3"/></svg>`;
}
function iconBuild(): string {
  return `<svg viewBox="0 0 24 24"><path d="M4 20V9l8-5 8 5v11z" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M10 20v-5h4v5" fill="none" stroke="currentColor" stroke-width="1.4"/></svg>`;
}
function iconUpgrade(): string {
  return `<svg viewBox="0 0 24 24"><path d="M12 4l6 7h-4v9h-4v-9H6z" fill="none" stroke="currentColor" stroke-width="1.5"/></svg>`;
}
function iconResearch(): string {
  return `<svg viewBox="0 0 24 24"><path d="M9 3h6M10 3v7l-4 9a2 2 0 002 2h8a2 2 0 002-2l-4-9V3" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M8 15h8" stroke="currentColor" stroke-width="1.4"/></svg>`;
}
function iconShield(): string {
  return `<svg viewBox="0 0 24 24"><path d="M12 3l7 3v6c0 4.4-3 7.4-7 9-4-1.6-7-4.6-7-9V6z" fill="none" stroke="currentColor" stroke-width="1.5"/></svg>`;
}
function iconArmy(): string {
  return `<svg viewBox="0 0 24 24"><path d="M5 20v-6h4v6M15 20v-9h4v9" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M2 20h20" stroke="currentColor" stroke-width="1.6"/><circle cx="7" cy="9" r="2" fill="none" stroke="currentColor" stroke-width="1.3"/><circle cx="17" cy="6" r="2" fill="none" stroke="currentColor" stroke-width="1.3"/></svg>`;
}
function iconDiplomacy(): string {
  return `<svg viewBox="0 0 24 24"><path d="M3 8l4-4 3 3-4 4zM21 8l-4-4-3 3 4 4z" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M8 14l4 4 4-4" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M12 4v13" stroke="currentColor" stroke-width="1.2"/></svg>`;
}
function iconTruck(): string {
  return `<svg viewBox="0 0 24 24"><path d="M2 16V7h11v9M13 10h5l3 3v3h-8" fill="none" stroke="currentColor" stroke-width="1.5"/><circle cx="6.5" cy="18" r="1.8" fill="none" stroke="currentColor" stroke-width="1.4"/><circle cx="17" cy="18" r="1.8" fill="none" stroke="currentColor" stroke-width="1.4"/></svg>`;
}

export { hasSave };
