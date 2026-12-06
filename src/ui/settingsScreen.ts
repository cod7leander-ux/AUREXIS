import type { GameDatabase } from '../data/database';
import type { QualityTier } from '../render/renderer';
import type { InputMode } from '../input/input';
import { i18n, t, LOCALES, type Locale } from '../i18n/i18n';
import { el, clear } from './dom';
import { createLogger } from '../core/log';

const log = createLogger('settings');

const STORAGE_KEY = 'aurexis.settings';

/** Visual tiers shown to the player. "ultra" maps onto the renderer's high. */
export type VisualTier = 'ultra' | 'high' | 'medium' | 'low';
export type ResolutionTier = 'high' | 'medium' | 'low';

export interface GameSettings {
  visual: VisualTier;
  resolution: ResolutionTier;
  shadows: boolean;
  effects: boolean;
  terrainDetail: boolean;
  showGrid: boolean;
  showSupply: boolean;
  masterAudio: boolean;
  musicVolume: number;
  sfxVolume: number;
  inputMode: InputMode;
  edgeScroll: boolean;
  confirmOrders: boolean;
  autosave: boolean;
  pauseOnFocusLoss: boolean;
  showTutorialHints: boolean;
  debugOverlay: boolean;
}

export const DEFAULT_SETTINGS: GameSettings = {
  visual: 'high',
  resolution: 'high',
  shadows: true,
  effects: true,
  terrainDetail: true,
  showGrid: false,
  showSupply: false,
  masterAudio: true,
  musicVolume: 0.35,
  sfxVolume: 0.9,
  inputMode: 'inspect',
  edgeScroll: false,
  confirmOrders: false,
  autosave: true,
  pauseOnFocusLoss: true,
  showTutorialHints: true,
  debugOverlay: false,
};

/** Renderer tier behind each visual preset. Ultra and High share the tier but
 *  differ in the extra detail switches the preset turns on. */
const TIER_FOR_VISUAL: Record<VisualTier, QualityTier> = {
  ultra: 'high',
  high: 'high',
  medium: 'medium',
  low: 'low',
};

/** Presets applied when the player picks a visual tier. */
const VISUAL_PRESETS: Record<VisualTier, Pick<GameSettings, 'shadows' | 'effects' | 'terrainDetail' | 'resolution'>> = {
  ultra: { shadows: true, effects: true, terrainDetail: true, resolution: 'high' },
  high: { shadows: true, effects: true, terrainDetail: true, resolution: 'high' },
  medium: { shadows: false, effects: true, terrainDetail: true, resolution: 'medium' },
  low: { shadows: false, effects: false, terrainDetail: false, resolution: 'low' },
};

export function loadSettings(): GameSettings {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_SETTINGS };
    const parsed = JSON.parse(raw) as Partial<GameSettings>;
    return { ...DEFAULT_SETTINGS, ...parsed };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveSettings(settings: GameSettings): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  } catch (err) {
    log.warn(`settings persist failed: ${(err as Error).message}`);
  }
}

/** Everything the settings screen is allowed to touch in the running game. */
export interface SettingsHost {
  db: GameDatabase;
  setQuality(tier: QualityTier): void;
  setInputMode(mode: InputMode): void;
  setLocale(locale: Locale): void;
  toggleDebug(): void;
  debugEnabled: boolean;
  /** Renderer layer switches (roads, cities, grid, supply, fog, contacts). */
  setLayer(name: 'grid' | 'supply' | 'roads' | 'cities' | 'contacts', on: boolean): void;
  setAudioEnabled(on: boolean): void;
  setMusicVolume(v: number): void;
  setSfxVolume(v: number): void;
  /** True while a campaign is running; gameplay-only rows unlock then. */
  inCampaign(): boolean;
}

type TabId = 'graphics' | 'audio' | 'controls' | 'language' | 'gameplay';

interface TabDef {
  id: TabId;
  labelKey: string;
  fallback: string;
  icon: string;
}

const TABS: TabDef[] = [
  { id: 'graphics', labelKey: 'settings.graphics', fallback: 'Graphics', icon: iconDisplay() },
  { id: 'audio', labelKey: 'settings.audio', fallback: 'Audio', icon: iconSpeaker() },
  { id: 'controls', labelKey: 'settings.controls', fallback: 'Controls', icon: iconPointer() },
  { id: 'language', labelKey: 'settings.language', fallback: 'Language', icon: iconGlobeSmall() },
  { id: 'gameplay', labelKey: 'settings.gameplay', fallback: 'Gameplay', icon: iconFlag() },
];

/** Translate with an inline fallback so a missing key never shows raw ids. */
function tx(key: string, fallback: string, params?: Record<string, string | number>): string {
  if (i18n.has(key)) return t(key, params);
  let text = fallback;
  if (params) {
    for (const [name, value] of Object.entries(params)) {
      text = text.split(`{${name}}`).join(String(value));
    }
  }
  return text;
}

/**
 * Settings screen, built to the reference composition: a framed console with a
 * titled header, a vertical tab rail, a scrolling body of grouped rows and a
 * footer with Reset / Back. Every row is a live control over the engine.
 */
export class SettingsScreen {
  readonly root: HTMLElement;

  private host: SettingsHost;
  private onBack: () => void;
  private body: HTMLElement;
  private rail: HTMLElement;
  private tab: TabId = 'graphics';
  private settings: GameSettings;
  private open = false;

  constructor(host: HTMLElement, settingsHost: SettingsHost, onBack: () => void) {
    this.host = settingsHost;
    this.onBack = onBack;
    this.settings = loadSettings();

    this.body = el('div', { class: 'cfg-body' });
    this.rail = el('nav', { class: 'cfg-rail' });

    this.root = el('div', { class: 'cfg-screen' }, [
      el('div', { class: 'cfg-scrim' }),
      el('div', { class: 'frame-corner tl' }),
      el('div', { class: 'frame-corner tr' }),
      el('div', { class: 'frame-corner bl' }),
      el('div', { class: 'frame-corner br' }),
      el('div', { class: 'cfg-console' }, [
        el('header', { class: 'cfg-head' }, [
          el('button', {
            class: 'cfg-back',
            attrs: { type: 'button', 'aria-label': t('ui.back') },
            html: backArrowSvg(),
            on: { click: () => this.onBack() },
          }),
          el('div', { class: 'cfg-head-text' }, [
            el('h1', { class: 'cfg-title', text: t('ui.settings') }),
            el('p', { class: 'cfg-sub', text: tx('settings.subtitle', 'Configure display, audio, controls and campaign behaviour') }),
          ]),
          el('div', { class: 'cfg-head-emblem', html: gearEmblemSvg() }),
        ]),
        el('div', { class: 'cfg-main' }, [this.rail, this.body]),
        el('footer', { class: 'cfg-foot' }, [
          el('button', {
            class: 'cfg-btn ghost',
            attrs: { type: 'button' },
            text: tx('settings.resetAll', 'Restore defaults'),
            on: { click: () => this.resetAll() },
          }),
          el('span', { class: 'cfg-foot-note', text: tx('settings.autoSaved', 'Changes apply immediately and are saved') }),
          el('button', {
            class: 'cfg-btn primary',
            attrs: { type: 'button' },
            text: t('ui.back'),
            on: { click: () => this.onBack() },
          }),
        ]),
      ]),
    ]);

    this.root.hidden = true;
    host.appendChild(this.root);
  }

  get isOpen(): boolean {
    return this.open;
  }

  get current(): GameSettings {
    return { ...this.settings };
  }

  show(): void {
    this.open = true;
    this.root.hidden = false;
    this.root.classList.add('open');
    this.render();
  }

  hide(): void {
    this.open = false;
    this.root.classList.remove('open');
    this.root.hidden = true;
  }

  refreshLocale(): void {
    if (this.open) this.render();
  }

  /** Push every stored setting into the engine. Called on boot and on reset. */
  applyAll(): void {
    const s = this.settings;
    this.host.setQuality(TIER_FOR_VISUAL[s.visual]);
    this.host.setLayer('grid', s.showGrid);
    this.host.setLayer('supply', s.showSupply);
    this.host.setLayer('roads', s.terrainDetail);
    this.host.setLayer('contacts', true);
    this.host.setAudioEnabled(s.masterAudio);
    this.host.setMusicVolume(s.musicVolume);
    this.host.setSfxVolume(s.sfxVolume);
    this.host.setInputMode(s.inputMode);
    if (s.debugOverlay !== this.host.debugEnabled) this.host.toggleDebug();
  }

  private commit(mutate: (s: GameSettings) => void, reapply = true): void {
    mutate(this.settings);
    saveSettings(this.settings);
    if (reapply) this.applyAll();
    this.render();
  }

  private resetAll(): void {
    this.settings = { ...DEFAULT_SETTINGS };
    saveSettings(this.settings);
    this.applyAll();
    this.render();
  }

  // ---- Rendering ----

  private render(): void {
    this.root.setAttribute('dir', i18n.dir);
    this.renderRail();
    this.renderBody();
  }

  private renderRail(): void {
    clear(this.rail);
    for (const tab of TABS) {
      this.rail.appendChild(
        el('button', {
          class: `cfg-tab ${this.tab === tab.id ? 'active' : ''}`,
          attrs: { type: 'button' },
          on: {
            click: () => {
              this.tab = tab.id;
              this.render();
            },
          },
        }, [
          el('span', { class: 'cfg-tab-icon', html: tab.icon }),
          el('span', { class: 'cfg-tab-label', text: tx(tab.labelKey, tab.fallback) }),
          el('span', { class: 'cfg-tab-mark' }),
        ]),
      );
    }
  }

  private renderBody(): void {
    clear(this.body);
    this.body.scrollTop = 0;
    switch (this.tab) {
      case 'graphics':
        this.buildGraphics();
        break;
      case 'audio':
        this.buildAudio();
        break;
      case 'controls':
        this.buildControls();
        break;
      case 'language':
        this.buildLanguage();
        break;
      case 'gameplay':
        this.buildGameplay();
        break;
      default:
        break;
    }
  }

  // ---- Sections ----

  private buildGraphics(): void {
    const s = this.settings;
    this.body.append(
      this.group(tx('settings.visualQuality', 'Visual quality'), [
        this.choiceRow(
          tx('settings.preset', 'Quality preset'),
          tx('settings.presetHint', 'Sets resolution, shadows and terrain detail together'),
          [
            { id: 'ultra', label: tx('settings.ultra', 'Ultra') },
            { id: 'high', label: tx('settings.high', 'High') },
            { id: 'medium', label: tx('settings.medium', 'Medium') },
            { id: 'low', label: tx('settings.low', 'Low') },
          ],
          s.visual,
          (id) => {
            const tier = id as VisualTier;
            const preset = VISUAL_PRESETS[tier];
            this.commit((next) => {
              next.visual = tier;
              next.shadows = preset.shadows;
              next.effects = preset.effects;
              next.terrainDetail = preset.terrainDetail;
              next.resolution = preset.resolution;
            });
          },
        ),
        this.choiceRow(
          tx('settings.resolution', 'Resolution scale'),
          tx('settings.resolutionHint', 'Lower values render fewer pixels and raise frame rate'),
          [
            { id: 'high', label: tx('settings.high', 'High') },
            { id: 'medium', label: tx('settings.medium', 'Medium') },
            { id: 'low', label: tx('settings.low', 'Low') },
          ],
          s.resolution,
          (id) => {
            const res = id as ResolutionTier;
            this.commit((next) => {
              next.resolution = res;
              // Resolution drives the renderer tier directly; keep the preset
              // label honest instead of silently disagreeing with it.
              next.visual = res === 'high' ? (next.visual === 'low' ? 'high' : next.visual) : res === 'medium' ? 'medium' : 'low';
            });
          },
        ),
      ]),
      this.group(tx('settings.detail', 'Detail'), [
        this.toggleRow(
          tx('settings.shadows', 'Shadows'),
          tx('settings.shadowsHint', 'Drop shadows under units, cities and terrain relief'),
          s.shadows,
          (on) => this.commit((next) => { next.shadows = on; }),
        ),
        this.toggleRow(
          tx('settings.effects', 'Visual effects'),
          tx('settings.effectsHint', 'Explosions, muzzle flashes, smoke and tracers'),
          s.effects,
          (on) => this.commit((next) => { next.effects = on; }),
        ),
        this.toggleRow(
          tx('settings.terrainDetail', 'Terrain detail'),
          tx('settings.terrainDetailHint', 'Roads, rivers, bridges and biome texture'),
          s.terrainDetail,
          (on) => this.commit((next) => { next.terrainDetail = on; }),
        ),
      ]),
      this.group(tx('settings.mapOverlays', 'Map overlays'), [
        this.toggleRow(
          tx('settings.showGrid', 'Coordinate grid'),
          tx('settings.showGridHint', 'Overlay the strategic grid on the map'),
          s.showGrid,
          (on) => this.commit((next) => { next.showGrid = on; }),
        ),
        this.toggleRow(
          tx('settings.showSupply', 'Supply overlay'),
          tx('settings.showSupplyHint', 'Shade regions by how well supplied they are'),
          s.showSupply,
          (on) => this.commit((next) => { next.showSupply = on; }),
        ),
      ]),
    );
  }

  private buildAudio(): void {
    const s = this.settings;
    this.body.append(
      this.group(tx('ui.audio', 'Audio'), [
        this.toggleRow(
          tx('settings.masterAudio', 'Master audio'),
          tx('settings.masterAudioHint', 'Silences all music and effects when off'),
          s.masterAudio,
          (on) => this.commit((next) => { next.masterAudio = on; }),
        ),
        this.sliderRow(
          t('ui.music'),
          tx('settings.musicHint', 'Strategic score volume'),
          s.musicVolume,
          !s.masterAudio,
          (v) => this.commit((next) => { next.musicVolume = v; }, true),
        ),
        this.sliderRow(
          t('ui.sfx'),
          tx('settings.sfxHint', 'Weapons, alerts and interface sounds'),
          s.sfxVolume,
          !s.masterAudio,
          (v) => this.commit((next) => { next.sfxVolume = v; }, true),
        ),
      ]),
    );
  }

  private buildControls(): void {
    const s = this.settings;
    this.body.append(
      this.group(tx('settings.pointer', 'Pointer behaviour'), [
        this.choiceRow(
          tx('settings.inputMode', 'Default map mode'),
          tx('settings.inputModeHint', 'What a tap on the map does when nothing is pending'),
          [
            { id: 'inspect', label: tx('settings.modeInspect', 'Inspect') },
            { id: 'select', label: tx('settings.modeSelect', 'Select') },
            { id: 'order', label: tx('settings.modeOrder', 'Order') },
          ],
          s.inputMode,
          (id) => this.commit((next) => { next.inputMode = id as InputMode; }),
        ),
        this.toggleRow(
          tx('settings.confirmOrders', 'Confirm attack orders'),
          tx('settings.confirmOrdersHint', 'Ask before committing an attack on a defended target'),
          s.confirmOrders,
          (on) => this.commit((next) => { next.confirmOrders = on; }, false),
        ),
        this.toggleRow(
          tx('settings.edgeScroll', 'Edge scrolling'),
          tx('settings.edgeScrollHint', 'Pan the map when the pointer reaches a screen edge (desktop)'),
          s.edgeScroll,
          (on) => this.commit((next) => { next.edgeScroll = on; }, false),
        ),
      ]),
      this.group(tx('settings.shortcuts', 'Keyboard shortcuts'), [
        this.infoRow(tx('settings.keyPause', 'Pause / resume'), 'Space'),
        this.infoRow(tx('settings.keySpeed', 'Game speed 1x / 2x / 4x / 8x'), '1 · 2 · 3 · 4'),
        this.infoRow(tx('settings.keyMenu', 'Open main menu'), 'Esc'),
        this.infoRow(tx('settings.keyDebug', 'Toggle debug overlay'), '~'),
        this.infoRow(tx('settings.gesturePan', 'Pan the map'), tx('settings.gesturePanValue', 'Drag with one finger')),
        this.infoRow(tx('settings.gestureZoom', 'Zoom'), tx('settings.gestureZoomValue', 'Pinch, or mouse wheel')),
        this.infoRow(tx('settings.gestureInspect', 'Inspect a region'), tx('settings.gestureInspectValue', 'Long press')),
      ]),
    );
  }

  private buildLanguage(): void {
    this.body.append(
      this.group(t('ui.language'), [
        this.choiceRow(
          tx('settings.interfaceLanguage', 'Interface language'),
          tx('settings.interfaceLanguageHint', 'Switches every label and mirrors the layout for right-to-left scripts'),
          LOCALES.map((locale) => ({ id: locale.id, label: locale.label })),
          i18n.locale,
          (id) => {
            this.host.setLocale(id as Locale);
            this.render();
          },
        ),
        this.infoRow(
          tx('settings.textDirection', 'Text direction'),
          i18n.dir === 'rtl' ? tx('settings.rtl', 'Right to left') : tx('settings.ltr', 'Left to right'),
        ),
      ]),
    );
  }

  private buildGameplay(): void {
    const s = this.settings;
    this.body.append(
      this.group(tx('settings.campaign', 'Campaign'), [
        this.toggleRow(
          tx('settings.autosave', 'Autosave'),
          tx('settings.autosaveHint', 'Write the autosave slot periodically and when the app is backgrounded'),
          s.autosave,
          (on) => this.commit((next) => { next.autosave = on; }, false),
        ),
        this.toggleRow(
          tx('settings.pauseOnFocusLoss', 'Pause when minimised'),
          tx('settings.pauseOnFocusLossHint', 'Freeze the simulation while the app is in the background'),
          s.pauseOnFocusLoss,
          (on) => this.commit((next) => { next.pauseOnFocusLoss = on; }, false),
        ),
        this.toggleRow(
          tx('settings.tutorialHints', 'Tutorial hints'),
          tx('settings.tutorialHintsHint', 'Show contextual tips the first time a system is opened'),
          s.showTutorialHints,
          (on) => this.commit((next) => { next.showTutorialHints = on; }, false),
        ),
      ]),
      this.group(tx('settings.advanced', 'Advanced'), [
        this.toggleRow(
          tx('settings.debugOverlay', 'Debug overlay'),
          tx('settings.debugOverlayHint', 'Frame time, draw calls, tile cache and simulation counters'),
          s.debugOverlay,
          (on) => this.commit((next) => { next.debugOverlay = on; }),
        ),
        this.infoRow(tx('settings.world', 'World data'), tx('settings.worldValue', '{countries} countries · {regions} regions · {cities} cities', {
          countries: this.host.db.countries.size,
          regions: this.host.db.regions.size,
          cities: this.host.db.cities.size,
        })),
        this.infoRow(tx('settings.build', 'Build'), 'AUREXIS v0.1'),
      ]),
    );
  }

  // ---- Row builders ----

  private group(title: string, rows: HTMLElement[]): HTMLElement {
    return el('section', { class: 'cfg-group' }, [
      el('h2', { class: 'cfg-group-title' }, [
        el('span', { class: 'cfg-group-bar' }),
        el('span', { text: title }),
      ]),
      el('div', { class: 'cfg-rows' }, rows),
    ]);
  }

  private rowShell(label: string, hint: string, control: HTMLElement, extraClass = ''): HTMLElement {
    return el('div', { class: `cfg-row ${extraClass}` }, [
      el('div', { class: 'cfg-row-text' }, [
        el('span', { class: 'cfg-row-label', text: label }),
        hint ? el('span', { class: 'cfg-row-hint', text: hint }) : null,
      ]),
      el('div', { class: 'cfg-row-control' }, [control]),
    ]);
  }

  private toggleRow(label: string, hint: string, value: boolean, onChange: (on: boolean) => void): HTMLElement {
    const sw = el('button', {
      class: `cfg-switch ${value ? 'on' : 'off'}`,
      attrs: { type: 'button', role: 'switch', 'aria-checked': value ? 'true' : 'false' },
      on: { click: () => onChange(!value) },
    }, [
      el('span', { class: 'cfg-switch-track' }, [el('span', { class: 'cfg-switch-knob' })]),
      el('span', { class: 'cfg-switch-text', text: value ? t('ui.on') : t('ui.off') }),
    ]);
    return this.rowShell(label, hint, sw);
  }

  private choiceRow(
    label: string,
    hint: string,
    options: Array<{ id: string; label: string }>,
    value: string,
    onChange: (id: string) => void,
  ): HTMLElement {
    const group = el('div', { class: 'cfg-choice' }, options.map((option) =>
      el('button', {
        class: `cfg-choice-btn ${option.id === value ? 'active' : ''}`,
        attrs: { type: 'button' },
        text: option.label,
        on: { click: () => { if (option.id !== value) onChange(option.id); } },
      }),
    ));
    return this.rowShell(label, hint, group, 'wide');
  }

  private sliderRow(
    label: string,
    hint: string,
    value: number,
    disabled: boolean,
    onChange: (value: number) => void,
  ): HTMLElement {
    const percent = Math.round(value * 100);
    const readout = el('span', { class: 'cfg-slider-value', text: `${percent}%` });
    const input = el('input', {
      class: 'cfg-slider',
      attrs: {
        type: 'range',
        min: '0',
        max: '100',
        step: '5',
        value: String(percent),
        disabled: disabled,
      },
    }) as HTMLInputElement;
    // Live readout while dragging; commit once on release so the whole screen
    // is not rebuilt on every pixel of travel.
    input.addEventListener('input', () => {
      readout.textContent = `${input.value}%`;
    });
    input.addEventListener('change', () => {
      onChange(Number(input.value) / 100);
    });
    const wrap = el('div', { class: `cfg-slider-wrap ${disabled ? 'disabled' : ''}` }, [input, readout]);
    return this.rowShell(label, hint, wrap, 'wide');
  }

  private infoRow(label: string, value: string): HTMLElement {
    return this.rowShell(label, '', el('span', { class: 'cfg-readout', text: value }));
  }
}

// ---- Artwork ----

function backArrowSvg(): string {
  return `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
}

function gearEmblemSvg(): string {
  return `<svg viewBox="0 0 48 48" aria-hidden="true">
    <circle cx="24" cy="24" r="20" fill="none" stroke="#d8b45a" stroke-opacity=".3"/>
    <circle cx="24" cy="24" r="15" fill="none" stroke="#d8b45a" stroke-opacity=".18"/>
    <circle cx="24" cy="24" r="5" fill="none" stroke="#f2d07a" stroke-width="1.6"/>
    <g stroke="#f2d07a" stroke-width="1.6" stroke-linecap="round">
      <path d="M24 9v5M24 34v5M9 24h5M34 24h5M13.4 13.4l3.5 3.5M31.1 31.1l3.5 3.5M34.6 13.4l-3.5 3.5M16.9 31.1l-3.5 3.5"/>
    </g>
  </svg>`;
}

function iconDisplay(): string {
  return `<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="2.6" y="4" width="18.8" height="12.6" rx="1.6" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M9 20h6M12 16.6V20" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/><path d="M6 13l3.4-4 2.6 3 2-2.4 3.8 5" fill="none" stroke="currentColor" stroke-width="1.2" stroke-opacity=".75"/></svg>`;
}

function iconSpeaker(): string {
  return `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9.4h3.4L12 5.4v13.2l-4.6-4H4z" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/><path d="M15.4 9.2a4 4 0 0 1 0 5.6M18 6.6a7.6 7.6 0 0 1 0 10.8" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg>`;
}

function iconPointer(): string {
  return `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 3.6l12.4 7.2-5.3 1.3L10.9 17z" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/><path d="M4 14.4a8 8 0 0 0 5.6 5.6" fill="none" stroke="currentColor" stroke-width="1.3" stroke-opacity=".7" stroke-linecap="round"/></svg>`;
}

function iconGlobeSmall(): string {
  return `<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8.4" fill="none" stroke="currentColor" stroke-width="1.4"/><ellipse cx="12" cy="12" rx="3.8" ry="8.4" fill="none" stroke="currentColor" stroke-width="1.1"/><path d="M3.6 12h16.8M5.2 8h13.6M5.2 16h13.6" stroke="currentColor" stroke-width="1.1"/></svg>`;
}

function iconFlag(): string {
  return `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 21V4" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/><path d="M6 4.6h11.4l-2.2 4 2.2 4H6z" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/></svg>`;
}
