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
 * AUREXIS main menu. A full-screen strategic-map backdrop with a wordmark,
 * campaign actions and a language switch — built for touch, RTL-aware.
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
    this.root = el('div', { class: 'menu-screen' }, [this.backdrop, el('div', { class: 'menu-scrim' }), this.content]);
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
    const dir = i18n.dir;
    this.content.setAttribute('dir', dir);

    const logo = el('div', { class: 'menu-logo' }, [
      el('div', { class: 'menu-logo-globe', html: globeSvg() }),
      el('h1', { class: 'menu-wordmark', text: 'AUREXIS' }),
      el('p', { class: 'menu-tagline', text: t('menu.tagline') }),
    ]);

    const savedLine = this.info
      ? el('div', { class: 'menu-save-line' }, [
          el('span', { class: 'menu-save-dot' }),
          el('span', {
            text: [this.info.countryName, this.info.date].filter(Boolean).join(' · '),
          }),
        ])
      : el('div', { class: 'menu-save-line empty', text: t('menu.continueEmpty') });

    const actions = el('div', { class: 'menu-actions' }, [
      el('button', {
        class: 'menu-btn menu-btn-primary',
        attrs: { type: 'button' },
        on: { click: () => this.actions.onNewCampaign() },
      }, [
        el('span', { class: 'menu-btn-icon', html: iconCrosshair() }),
        el('span', { class: 'menu-btn-body' }, [
          el('span', { class: 'menu-btn-title', text: t('ui.newGame') }),
          el('span', { class: 'menu-btn-sub', text: t('menu.newCampaignSub') }),
        ]),
        el('span', { class: 'menu-btn-chevron', text: dir === 'rtl' ? '‹' : '›' }),
      ]),
      el('button', {
        class: `menu-btn ${this.info ? '' : 'disabled'}`,
        attrs: { type: 'button', disabled: !this.info },
        on: { click: () => this.info && this.actions.onContinue() },
      }, [
        el('span', { class: 'menu-btn-icon', html: iconPlay() }),
        el('span', { class: 'menu-btn-body' }, [
          el('span', { class: 'menu-btn-title', text: t('ui.continue') }),
          savedLine,
        ]),
      ]),
      el('button', {
        class: 'menu-btn',
        attrs: { type: 'button' },
        on: { click: () => this.actions.onLoad() },
      }, [
        el('span', { class: 'menu-btn-icon', html: iconFolder() }),
        el('span', { class: 'menu-btn-body' }, [el('span', { class: 'menu-btn-title', text: t('menu.loadGame') })]),
      ]),
      el('button', {
        class: 'menu-btn',
        attrs: { type: 'button' },
        on: { click: () => this.actions.onSettings() },
      }, [
        el('span', { class: 'menu-btn-icon', html: iconGear() }),
        el('span', { class: 'menu-btn-body' }, [el('span', { class: 'menu-btn-title', text: t('ui.settings') })]),
      ]),
      el('button', {
        class: 'menu-btn',
        attrs: { type: 'button' },
        on: { click: () => this.actions.onHelp() },
      }, [
        el('span', { class: 'menu-btn-icon', html: iconBook() }),
        el('span', { class: 'menu-btn-body' }, [el('span', { class: 'menu-btn-title', text: t('menu.howToPlay') })]),
      ]),
    ]);

    const langs = el('div', { class: 'menu-langs' }, LOCALES.map((locale) =>
      button(locale.id === 'fa' ? 'فارسی' : 'English', () => this.actions.onLocale(locale.id), {
        class: `menu-lang ${i18n.locale === locale.id ? 'active' : ''}`,
      }),
    ));

    this.content.append(
      el('div', { class: 'menu-top' }, [
        el('div', { class: 'menu-coords', text: '41°07′N 74°06′W' }),
        langs,
      ]),
      logo,
      el('div', { class: 'menu-spacer' }),
      actions,
      el('div', { class: 'menu-footer' }, [
        el('span', { text: 'AUREXIS · ' + t('menu.footer') }),
        el('span', { class: 'menu-version', text: 'v0.1' }),
      ]),
    );
  }
}

/** Full-screen boot/loading presentation with named loading phases. */
export class LoadingScreen {
  readonly root: HTMLElement;
  private bar: HTMLElement;
  private pct: HTMLElement;
  private steps: HTMLElement;
  private current = 0;
  private readonly stepsTotal = 5;

  constructor(host: HTMLElement) {
    this.bar = el('div', { class: 'loading-bar-fill' });
    this.pct = el('span', { class: 'loading-pct', text: '0%' });
    this.steps = el('div', { class: 'loading-steps' });
    this.root = el('div', { class: 'loading-screen' }, [
      el('div', { class: 'loading-inner' }, [
        el('h1', { class: 'loading-wordmark', text: 'AUREXIS' }),
        el('p', { class: 'loading-title', text: t('loading.title') }),
        this.steps,
        el('div', { class: 'loading-bar' }, [this.bar]),
        this.pct,
      ]),
      el('div', { class: 'loading-footer', text: t('menu.tagline') }),
    ]);
    this.root.hidden = true;
    host.appendChild(this.root);
    this.renderSteps();
  }

  private renderSteps(): void {
    clear(this.steps);
    const keys = ['loading.world', 'loading.terrain', 'loading.countries', 'loading.military', 'loading.simulation'];
    keys.forEach((key, index) => {
      const status = index < this.current ? 'done' : index === this.current ? 'active' : 'idle';
      this.steps.appendChild(
        el('div', { class: `loading-step ${status}` }, [
          el('span', { class: 'loading-step-mark', text: status === 'done' ? '✓' : status === 'active' ? '◈' : '○' }),
          el('span', { text: t(key) }),
        ]),
      );
    });
  }

  show(): void {
    this.current = 0;
    this.root.hidden = false;
    this.root.classList.add('open');
    this.setProgress(0, 0);
  }

  hide(): void {
    this.root.classList.remove('open');
    this.root.hidden = true;
  }

  /** @param step 0..5, @param fraction 0..1 */
  setProgress(step: number, fraction: number): void {
    this.current = Math.max(0, Math.min(this.stepsTotal, step));
    const pct = Math.round(Math.max(0, Math.min(1, fraction)) * 100);
    this.bar.style.width = `${pct}%`;
    this.pct.textContent = `${pct}%`;
    this.renderSteps();
  }

  refreshLocale(): void {
    this.renderSteps();
  }
}

function globeSvg(): string {
  return `<svg viewBox="0 0 64 64" aria-hidden="true"><defs><radialGradient id="g" cx="38%" cy="30%"><stop offset="0" stop-color="#8fd7ff" stop-opacity=".55"/><stop offset="1" stop-color="#0b2536" stop-opacity="0"/></radialGradient></defs><circle cx="32" cy="32" r="28" fill="url(#g)" stroke="#d8b45a" stroke-opacity=".7"/><circle cx="32" cy="32" r="28" fill="none" stroke="#8fd7ff" stroke-opacity=".28"/><ellipse cx="32" cy="32" rx="12" ry="28" fill="none" stroke="#8fd7ff" stroke-opacity=".3"/><ellipse cx="32" cy="32" rx="22" ry="28" fill="none" stroke="#8fd7ff" stroke-opacity=".18"/><path d="M4 32h56M8 18h48M8 46h48" stroke="#8fd7ff" stroke-opacity=".22"/></svg>`;
}

function iconCrosshair(): string {
  return `<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="7" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M12 2v5M12 17v5M2 12h5M17 12h5" stroke="currentColor" stroke-width="1.5"/><circle cx="12" cy="12" r="2.2" fill="currentColor"/></svg>`;
}

function iconPlay(): string {
  return `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5l11 7-11 7z" fill="currentColor"/></svg>`;
}

function iconFolder(): string {
  return `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 6h7l2 2h9v11H3z" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M3 6h7l2 2" stroke="currentColor" stroke-width="1.6"/></svg>`;
}

function iconGear(): string {
  return `<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="3.4" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M19.1 4.9L17 7M7 17l-2.1 2.1" stroke="currentColor" stroke-width="1.6"/></svg>`;
}

function iconBook(): string {
  return `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 4h7a2 2 0 012 2v14a2 2 0 00-2-2H4zM20 4h-7a2 2 0 00-2 2v14a2 2 0 012-2h7z" fill="none" stroke="currentColor" stroke-width="1.5"/></svg>`;
}
