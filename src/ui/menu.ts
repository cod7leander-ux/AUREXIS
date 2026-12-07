import type { GameDatabase } from '../data/database';
import { t, LOCALES, i18n, type Locale } from '../i18n/i18n';
import { el, button, clear } from './dom';
import { paintCampaignBackdrop } from '../render/renderer';

export interface MenuSaveInfo {
  countryName?: string;
  date?: string;
  savedAt?: number;
  playtimeSeconds?: number;
}

export interface MenuActions {
  onNewCampaign(): void;
  onContinue(): void;
  onLoad(): void;
  onSettings(): void;
  onHelp(): void;
  onLocale(locale: Locale): void;
}

/**
 * Main menu, built to the reference composition: a full-bleed strategic map,
 * an ornate wordmark with its orbit arc, five stacked action bars where the
 * primary campaign entry is a raised gold panel, a language switch and a
 * bottom emblem. RTL mirrors the whole arrangement.
 */
export class MainMenu {
  readonly root: HTMLElement;
  private db: GameDatabase;
  private actions: MenuActions;
  private backdrop: HTMLCanvasElement;
  private content: HTMLElement;
  private info: MenuSaveInfo | null = null;
  private open = false;
  private paintedFor = '';

  constructor(host: HTMLElement, db: GameDatabase, actions: MenuActions) {
    this.db = db;
    this.actions = actions;
    this.backdrop = el('canvas', { class: 'menu-backdrop' });
    this.content = el('div', { class: 'menu-content' });
    this.root = el('div', { class: 'menu-screen' }, [
      this.backdrop,
      el('div', { class: 'menu-scrim' }),
      el('div', { class: 'frame-corner tl' }),
      el('div', { class: 'frame-corner tr' }),
      el('div', { class: 'frame-corner bl' }),
      el('div', { class: 'frame-corner br' }),
      this.content,
    ]);
    this.root.hidden = true;
    host.appendChild(this.root);
  }

  get isOpen(): boolean {
    return this.open;
  }

  show(info: MenuSaveInfo | null): void {
    this.info = info;
    this.open = true;
    this.root.hidden = false;
    this.root.classList.add('open');
    this.paint();
    this.render();
  }

  hide(): void {
    this.open = false;
    this.root.classList.remove('open');
    this.root.hidden = true;
  }

  setInfo(info: MenuSaveInfo | null): void {
    this.info = info;
    if (this.open) this.render();
  }

  refreshLocale(): void {
    if (this.open) this.render();
  }

  private paint(): void {
    const width = Math.max(320, this.root.clientWidth || window.innerWidth);
    const height = Math.max(480, this.root.clientHeight || window.innerHeight);
    const key = `${width}x${height}`;
    if (key === this.paintedFor) return;
    this.paintedFor = key;
    paintCampaignBackdrop(this.backdrop, this.db, { width, height, detail: width > 700 ? 0.62 : 0.42 });
  }

  private render(): void {
    clear(this.content);
    this.content.setAttribute('dir', i18n.dir);

    const meta = [
      el('div', { class: 'menu-world-thumb', html: worldThumbSvg() }),
      el('div', { class: 'menu-coords', html: coordsSvg() }),
    ];

    const logo = el('div', { class: 'menu-logo' }, [
      el('div', { class: 'menu-arc', html: arcSvg() }),
      el('h1', { class: 'wordmark', text: 'AUREXIS' }),
      el('p', { class: 'wordmark-sub', text: t('menu.tagline') }),
      el('div', { class: 'menu-logo-rule', html: ruleSvg() }),
    ]);

    const savedLine = this.info
      ? el('span', { class: 'menu-btn-meta' }, [
          el('span', { class: 'menu-save-dot' }),
          el('span', { text: [this.info.countryName, this.info.date].filter(Boolean).join(' · ') }),
        ])
      : null;

    const row = (
      cls: string,
      title: string,
      metaLine: HTMLElement | null,
      icon: string,
      action: () => void,
      opts: { disabled?: boolean; emblem?: string } = {},
    ): HTMLElement =>
      el('button', {
        class: `menu-row ${cls}`,
        attrs: { type: 'button', disabled: opts.disabled ?? false },
        on: { click: action },
      }, [
        el('span', { class: 'menu-row-chevron', html: chevronSvg() }),
        el('span', { class: 'menu-row-body' }, [
          el('span', { class: 'menu-row-title', text: title }),
          metaLine,
        ]),
        el('span', { class: 'menu-row-icon', html: icon }),
        opts.emblem ? el('span', { class: 'menu-row-emblem', html: opts.emblem }) : null,
      ]);

    const actions = el('div', { class: 'menu-actions' }, [
      row('primary', t('ui.newGame'), el('span', { class: 'menu-btn-meta', text: t('menu.newCampaignSub') }), iconCampaign(), () => this.actions.onNewCampaign(), { emblem: laurelSvg() }),
      row('', t('ui.continue'), savedLine, iconPlay(), () => this.actions.onContinue(), { disabled: !this.info }),
      row('', t('menu.loadGame'), el('span', { class: 'menu-btn-meta', text: t('menu.loadGameSub') }), iconFolder(), () => this.actions.onLoad()),
      row('', t('ui.settings'), el('span', { class: 'menu-btn-meta', text: t('menu.settingsSub') }), iconGear(), () => this.actions.onSettings()),
      row('', t('menu.howToPlay'), el('span', { class: 'menu-btn-meta', text: t('menu.howToPlaySub') }), iconBook(), () => this.actions.onHelp()),
    ]);

    const langs = el('div', { class: 'menu-langs' }, LOCALES.map((locale) =>
      button(locale.id === 'fa' ? 'فارسی' : 'English', () => this.actions.onLocale(locale.id), {
        class: `menu-lang ${i18n.locale === locale.id ? 'active' : ''}`,
      }),
    ));
    for (const [index, node] of Array.from(langs.children).entries()) {
      node.insertBefore(el('span', { class: `lang-dot ${LOCALES[index]?.id ?? ''}` }), node.firstChild);
    }

    this.content.append(
      el('div', { class: 'menu-top' }, meta),
      logo,
      el('div', { class: 'menu-spacer' }),
      actions,
      el('div', { class: 'menu-bottom' }, [
        langs,
        el('div', { class: 'menu-emblem', html: emblemSvg() }),
        el('span', { class: 'menu-version', text: 'v1.0.0' }),
      ]),
    );
  }
}

interface StageRow {
  key: string;
  icon: string;
}

const STAGES: StageRow[] = [
  { key: 'loading.terrain', icon: iconTerrain() },
  { key: 'loading.countries', icon: iconGlobe() },
  { key: 'loading.military', icon: iconArmor() },
  { key: 'loading.simulation', icon: iconChip() },
];

/**
 * Loading presentation modelled on the reference: map backdrop, wordmark,
 * a translucent console panel with a clipped progress bar, the current phase
 * line and four real loading stages with their own completion state.
 */
export class LoadingScreen {
  readonly root: HTMLElement;
  private backdrop: HTMLCanvasElement;
  private bar: HTMLElement;
  private pct: HTMLElement;
  private phase: HTMLElement;
  private steps: HTMLElement;
  private stepNodes: HTMLElement[] = [];
  private fractions = [0, 0, 0, 0];
  private db: GameDatabase | null;
  private paintedFor = '';
  private overall = 0;

  constructor(host: HTMLElement, db?: GameDatabase) {
    this.db = db ?? null;
    this.backdrop = el('canvas', { class: 'loading-backdrop' });
    this.bar = el('div', { class: 'loading-bar-fill' });
    this.pct = el('span', { class: 'loading-pct-value', text: '0%' });
    this.phase = el('div', { class: 'loading-phase' }, [
      el('span', { class: 'loading-phase-chevrons', text: '»' }),
      el('span', { class: 'loading-phase-text', text: t('loading.terrain') }),
    ]);
    this.steps = el('div', { class: 'loading-steps' });
    this.root = el('div', { class: 'loading-screen' }, [
      this.backdrop,
      el('div', { class: 'loading-scrim' }),
      el('div', { class: 'frame-corner tl' }),
      el('div', { class: 'frame-corner tr' }),
      el('div', { class: 'frame-corner bl' }),
      el('div', { class: 'frame-corner br' }),
      el('div', { class: 'loading-top' }, [
        el('div', { class: 'menu-arc small', html: arcSvg() }),
        el('h1', { class: 'wordmark small', text: 'AUREXIS' }),
        el('p', { class: 'wordmark-sub', text: t('menu.tagline') }),
      ]),
      el('div', { class: 'loading-panel' }, [
        el('div', { class: 'loading-panel-head' }, [
          el('span', { class: 'loading-spinner' }),
          el('h2', { class: 'loading-title', text: t('loading.title') }),
        ]),
        el('p', { class: 'loading-sub', text: t('loading.subtitle') }),
        el('div', { class: 'loading-progress' }, [
          el('div', { class: 'loading-bar' }, [this.bar]),
          el('div', { class: 'loading-pct' }, [this.pct]),
        ]),
        this.phase,
        el('div', { class: 'loading-console' }, [
          this.steps,
          el('div', { class: 'loading-globe', html: wiredGlobeSvg() }),
        ]),
      ]),
    ]);
    this.root.hidden = true;
    host.appendChild(this.root);
    this.renderSteps();
  }

  private renderSteps(): void {
    clear(this.steps);
    this.stepNodes = STAGES.map((stage, index) => {
      const fraction = this.fractions[index] ?? 0;
      const done = fraction >= 1;
      const node = el('div', { class: `loading-step ${done ? 'done' : fraction > 0 ? 'active' : 'idle'}` }, [
        el('span', { class: 'loading-step-mark', html: done ? checkSvg() : stage.icon }),
        el('span', { class: 'loading-step-label', text: t(stage.key) }),
        el('span', { class: 'loading-step-value', text: done ? '✓ 100%' : `${Math.round(fraction * 100)}%` }),
      ]);
      this.steps.appendChild(node);
      return node;
    });
  }

  private paint(): void {
    if (!this.db) return;
    const width = Math.max(320, this.root.clientWidth || window.innerWidth);
    const height = Math.max(480, this.root.clientHeight || window.innerHeight);
    const key = `${width}x${height}`;
    if (key === this.paintedFor) return;
    this.paintedFor = key;
    paintCampaignBackdrop(this.backdrop, this.db, { width, height, detail: 0.5 });
  }

  show(): void {
    this.fractions = [0, 0, 0, 0];
    this.overall = 0;
    this.root.hidden = false;
    this.root.classList.add('open');
    // Paint the backdrop before the browser gets a chance to show an empty screen.
    this.paint();
    this.renderSteps();
    this.applyProgress();
  }

  hide(): void {
    this.root.classList.remove('open');
    this.root.hidden = true;
  }

  /** Per-stage progress (0..3), weighted into the overall bar. */
  setStage(index: number, fraction: number): void {
    const clamped = Math.max(0, Math.min(1, fraction));
    if (this.fractions[index] === clamped) return;
    this.fractions[index] = clamped;
    this.overall = this.fractions.reduce((a, b) => a + b, 0) / this.fractions.length;
    if (index >= 0 && index < STAGES.length) this.setPhase(STAGES[index]!.key);
    this.renderSteps();
    this.applyProgress();
  }

  setPhase(key: string): void {
    const node = this.phase.lastElementChild;
    if (node) node.textContent = t(key);
  }

  private applyProgress(): void {
    const pct = Math.round(this.overall * 100);
    this.bar.style.width = `${pct}%`;
    this.pct.textContent = `${pct}%`;
  }

  /** Legacy shape used by older call sites: step 1..5 maps onto the stages. */
  setProgress(step: number, fraction: number): void {
    const index = Math.max(0, Math.min(STAGES.length - 1, step - 1));
    this.setStage(index, fraction);
  }

  refreshLocale(): void {
    this.renderSteps();
    this.setPhase(STAGES[Math.min(STAGES.length - 1, Math.floor(this.overall * STAGES.length))]!.key);
  }
}

// ---- Artwork ----

function arcSvg(): string {
  return `<svg viewBox="0 0 320 90" aria-hidden="true">
    <defs><linearGradient id="arc" x1="0" x2="1"><stop offset="0" stop-color="#f0c96a" stop-opacity="0"/><stop offset=".5" stop-color="#f7dfa0"/><stop offset="1" stop-color="#f0c96a" stop-opacity="0"/></linearGradient></defs>
    <path d="M14 76 A160 62 0 0 1 306 76" fill="none" stroke="url(#arc)" stroke-width="1.6"/>
    <path d="M30 82 A144 54 0 0 1 290 82" fill="none" stroke="#7fd6ff" stroke-opacity=".28" stroke-width="1"/>
    <circle cx="160" cy="14" r="3.4" fill="#ffe6a6"/>
    <circle cx="160" cy="14" r="9" fill="none" stroke="#ffe6a6" stroke-opacity=".35"/>
    <g stroke="#8fd7ff" stroke-opacity=".45" fill="none">
      <path d="M160 4v6M160 18v6M150 14h6M164 14h6"/>
    </g>
  </svg>`;
}

function ruleSvg(): string {
  return `<svg viewBox="0 0 240 12" aria-hidden="true"><path d="M0 6h100M140 6h100" stroke="#d8b45a" stroke-opacity=".5"/><path d="M112 6l8-5 8 5-8 5z" fill="#d8b45a" fill-opacity=".8"/></svg>`;
}

function worldThumbSvg(): string {
  return `<svg viewBox="0 0 44 34" aria-hidden="true"><rect x=".6" y=".6" width="42.8" height="32.8" rx="2" fill="#081923" stroke="#3c6f86" stroke-opacity=".7"/><path d="M6 22c3-6 7-9 11-9s5 4 8 6 5 1 7 3M9 9c4-2 7-1 9 1s4 2 6 1 6-1 8 1" fill="none" stroke="#7fd6ff" stroke-opacity=".45"/><circle cx="22" cy="17" r="12" fill="none" stroke="#7fd6ff" stroke-opacity=".22"/></svg>`;
}

function coordsSvg(): string {
  return `<svg viewBox="0 0 150 26" aria-hidden="true"><path d="M0 13h96" stroke="#7fd6ff" stroke-opacity=".25"/><path d="M100 4l14 9-14 9z" fill="#7fd6ff" fill-opacity=".55"/><text x="0" y="9" fill="#9fd8ee" font-size="7" font-family="monospace" opacity=".75">41°07′28″ N</text><text x="0" y="22" fill="#9fd8ee" font-size="7" font-family="monospace" opacity=".55">74°06′06″ W</text></svg>`;
}

function emblemSvg(): string {
  return `<svg viewBox="0 0 64 64" aria-hidden="true"><circle cx="32" cy="32" r="27" fill="none" stroke="#d8b45a" stroke-opacity=".35"/><circle cx="32" cy="32" r="22" fill="none" stroke="#d8b45a" stroke-opacity=".18"/><path d="M22 44l10-26 10 26h-5l-2-6h-6l-2 6z" fill="#f2d07a" fill-opacity=".85"/><path d="M28 33h8" stroke="#0a1620" stroke-width="2"/></svg>`;
}

function laurelSvg(): string {
  return `<svg viewBox="0 0 64 64" aria-hidden="true"><path d="M52 12c-12 2-20 10-22 22" fill="none" stroke="#f2d07a" stroke-width="1.4" stroke-opacity=".9"/><path d="M12 12c12 2 20 10 22 22" fill="none" stroke="#f2d07a" stroke-width="1.4" stroke-opacity=".9"/><g fill="#f2d07a" fill-opacity=".8"><path d="M44 20l7-2-4 6z"/><path d="M40 27l7-1-5 6z"/><path d="M37 34l7 1-6 5z"/><path d="M20 20l-7-2 4 6z"/><path d="M24 27l-7-1 5 6z"/><path d="M27 34l-7 1 6 5z"/></g><path d="M32 24l8 18H24z" fill="#ffe9b0" fill-opacity=".65"/></svg>`;
}

function wiredGlobeSvg(): string {
  return `<svg viewBox="0 0 120 120" aria-hidden="true">
    <defs><radialGradient id="lg" cx="38%" cy="32%"><stop offset="0" stop-color="#3f9fc4" stop-opacity=".5"/><stop offset="1" stop-color="#06131d" stop-opacity="0"/></radialGradient></defs>
    <circle cx="60" cy="60" r="44" fill="url(#lg)" stroke="#7fd6ff" stroke-opacity=".55"/>
    <ellipse cx="60" cy="60" rx="20" ry="44" fill="none" stroke="#7fd6ff" stroke-opacity=".3"/>
    <ellipse cx="60" cy="60" rx="34" ry="44" fill="none" stroke="#7fd6ff" stroke-opacity=".18"/>
    <path d="M18 46c14 6 30 2 42-6s26-6 42 2M18 74c14-6 30-2 42 6s26 6 42-2M16 60h88" fill="none" stroke="#7fd6ff" stroke-opacity=".3"/>
    <g stroke="#d8b45a" stroke-opacity=".55"><path d="M60 6v10M60 104v10M6 60h10M104 60h10"/></g>
  </svg>`;
}

function chevronSvg(): string {
  return `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 4L7 12l8 8" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>`;
}

function iconCampaign(): string {
  return `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 20V9l7-5 7 5v11z" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M9 20v-6h6v6" fill="none" stroke="currentColor" stroke-width="1.4"/></svg>`;
}
function iconPlay(): string {
  return `<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8.4" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M10 8.4l6 3.6-6 3.6z" fill="currentColor"/></svg>`;
}
function iconFolder(): string {
  return `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 6h7l2 2h9v11H3z" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M12 12v5M9.4 14.6L12 12l2.6 2.6" fill="none" stroke="currentColor" stroke-width="1.4"/></svg>`;
}
function iconGear(): string {
  return `<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="3.2" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M12 2.6v2.8M12 18.6v2.8M2.6 12h2.8M18.6 12h2.8M5.2 5.2l2 2M16.8 16.8l2 2M18.8 5.2l-2 2M7.2 16.8l-2 2" stroke="currentColor" stroke-width="1.5"/></svg>`;
}
function iconBook(): string {
  return `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5.4C10.4 4.2 8.3 3.6 5 3.6v13.2c3.3 0 5.4.6 7 1.8 1.6-1.2 3.7-1.8 7-1.8V3.6c-3.3 0-5.4.6-7 1.8z" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M12 5.4v13.2" stroke="currentColor" stroke-width="1.2"/></svg>`;
}
function iconTerrain(): string {
  return `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 18l6-9 4 5 3-4 7 8z" fill="none" stroke="currentColor" stroke-width="1.4"/></svg>`;
}
function iconGlobe(): string {
  return `<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8.4" fill="none" stroke="currentColor" stroke-width="1.3"/><ellipse cx="12" cy="12" rx="3.8" ry="8.4" fill="none" stroke="currentColor" stroke-width="1.1"/><path d="M3.6 12h16.8M5 8h14M5 16h14" stroke="currentColor" stroke-width="1.1"/></svg>`;
}
function iconArmor(): string {
  return `<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="8" width="14" height="7" rx="1" fill="none" stroke="currentColor" stroke-width="1.3"/><rect x="8" y="5" width="5" height="4" rx="1" fill="none" stroke="currentColor" stroke-width="1.2"/><path d="M17 10h4M6 15v3M13 15v3" stroke="currentColor" stroke-width="1.3"/></svg>`;
}
function iconChip(): string {
  return `<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="6" y="6" width="12" height="12" rx="2" fill="none" stroke="currentColor" stroke-width="1.3"/><path d="M10 3v3M14 3v3M10 18v3M14 18v3M3 10h3M3 14h3M18 10h3M18 14h3" stroke="currentColor" stroke-width="1.2"/></svg>`;
}
function checkSvg(): string {
  return `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
}
