import type { GameDatabase } from '../data/database';
import type { AssetManager } from '../assets/assetRegistry';
import type { CountryDef } from '../data/schema';
import { i18n, t } from '../i18n/i18n';
import { el, clear, fmt } from './dom';
import { paintWorldMap } from '../render/renderer';
import en from '../i18n/locales/en.json';
import fa from '../i18n/locales/fa.json';

const EN = en as Record<string, string>;
const FA = fa as Record<string, string>;

export interface CountrySelectActions {
  /** Leave the screen without starting a campaign. */
  onBack(): void;
  /** Begin a campaign as the chosen country. */
  onStart(countryId: string): void;
}

interface CountryRow {
  country: CountryDef;
  regions: number;
  cities: number;
  population: number;
  government: string;
  capitalName: string;
  search: string;
}

const GOVERNMENTS = ['federal_republic', 'republic', 'constitutional_monarchy', 'single_party_state'] as const;

/**
 * Country selection, rebuilt to the reference composition: a command header
 * with back / title / search / filter, a political world chart with the chosen
 * territory lit up, a details plate for the selection, a dense two-column
 * roster of every playable country in the dataset, and a gold start bar.
 *
 * Everything is data driven: flags, names, population, region and city counts
 * come from the content database, and all 177 countries are listed.
 */
export class CountrySelect {
  readonly root: HTMLElement;

  private actions: CountrySelectActions;
  private db: GameDatabase;
  private assets: AssetManager;
  private rows: CountryRow[] = [];
  private byId = new Map<string, CountryRow>();
  private selectedId: string | null = null;
  private query = '';
  private government: string | null = null;
  private filterOpen = false;
  private open = false;
  private starting = false;

  private headerTitle: HTMLElement;
  private headerSub: HTMLElement;
  private backLabel: HTMLElement;
  private searchInput: HTMLInputElement;
  private filterButton: HTMLElement;
  private filterPanel: HTMLElement;
  private mapCanvas: HTMLCanvasElement;
  private mapCaption: HTMLElement;
  private detail: HTMLElement;
  private countLabel: HTMLElement;
  private list: HTMLElement;
  private footer: HTMLElement;
  private startButton: HTMLButtonElement;
  private paintedFor = '';
  private scrollTop = 0;

  constructor(host: HTMLElement, db: GameDatabase, assets: AssetManager, actions: CountrySelectActions) {
    this.db = db;
    this.assets = assets;
    this.actions = actions;

    this.rows = this.buildRows();
    for (const row of this.rows) this.byId.set(row.country.id, row);
    this.selectedId = pickDefaultSelection(this.rows, db);

    const chevron = el('span', { class: 'cs-back-chevron', html: chevronSvg() });
    this.backLabel = el('span', { class: 'cs-back-label', text: t('ui.back') });
    const back = el('button', {
      class: 'cs-back',
      attrs: { type: 'button', 'aria-label': t('ui.back') },
      on: { click: () => this.actions.onBack() },
    }, [chevron, this.backLabel]);

    this.headerTitle = el('h1', { class: 'cs-title', text: t('game.selectCountry') });
    this.headerSub = el('span', { class: 'cs-subtitle', text: secondaryTitle() });

    this.searchInput = el('input', {
      class: 'cs-search-input',
      attrs: {
        type: 'search',
        inputmode: 'search',
        placeholder: t('country.searchPlaceholder'),
        'aria-label': t('country.searchPlaceholder'),
        autocomplete: 'off',
        spellcheck: 'false',
      },
      on: {
        input: () => {
          this.query = this.searchInput.value.trim().toLowerCase();
          this.renderList();
        },
      },
    });

    this.filterButton = el('button', {
      class: 'cs-filter',
      attrs: { type: 'button', 'aria-label': t('country.filter'), 'aria-expanded': 'false' },
      html: `${filterSvg()}<span class="cs-filter-label">${t('country.filter')}</span>`,
      on: {
        click: () => {
          this.filterOpen = !this.filterOpen;
          this.filterButton.classList.toggle('active', this.filterOpen);
          this.filterButton.setAttribute('aria-expanded', String(this.filterOpen));
          this.filterPanel.hidden = !this.filterOpen;
        },
      },
    });

    this.filterPanel = el('div', { class: 'cs-filter-panel', attrs: { hidden: true } });
    this.renderFilters();

    const tools = el('div', { class: 'cs-tools' }, [
      el('div', { class: 'cs-search' }, [
        el('span', { class: 'cs-search-icon', html: searchSvg() }),
        this.searchInput,
      ]),
      this.filterButton,
    ]);

    const header = el('header', { class: 'cs-bar' }, [
      back,
      el('div', { class: 'cs-titles' }, [
        el('span', { class: 'cs-wing', html: wingSvg() }),
        el('div', { class: 'cs-title-block' }, [this.headerTitle, this.headerSub]),
        el('span', { class: 'cs-wing flip', html: wingSvg() }),
      ]),
      tools,
    ]);

    this.mapCanvas = el('canvas', { class: 'cs-map-canvas' });
    this.mapCaption = el('span', { class: 'cs-map-caption', text: '' });
    const mapPanel = el('div', { class: 'cs-map' }, [
      this.mapCanvas,
      el('div', { class: 'cs-map-shade' }),
      el('div', { class: 'cs-map-chip' }, [el('span', { class: 'cs-map-globe', html: globeSvg() }), this.mapCaption]),
      el('div', { class: 'cs-compass', html: compassSvg() }),
    ]);

    this.detail = el('div', { class: 'cs-detail' });
    this.countLabel = el('span', { class: 'cs-count', text: '' });
    this.list = el('div', { class: 'cs-list', attrs: { role: 'listbox', 'aria-label': t('game.selectCountry') } });
    this.list.addEventListener('scroll', () => {
      this.scrollTop = this.list.scrollTop;
    });

    const selectedText = el('div', { class: 'cs-foot-selected' });
    this.startButton = el('button', {
      class: 'cs-start',
      attrs: { type: 'button' },
      on: {
        click: () => {
          if (this.starting || !this.selectedId) return;
          this.starting = true;
          this.startButton.disabled = true;
          this.actions.onStart(this.selectedId);
        },
      },
    }, [el('span', { class: 'cs-start-label', text: t('country.startGame') }), el('span', { class: 'cs-start-icon', html: playSvg() })]);
    this.footer = el('footer', { class: 'cs-foot' }, [
      el('div', { class: 'cs-foot-left' }, [
        el('span', { class: 'cs-foot-star', html: starSvg() }),
        selectedText,
      ]),
      this.startButton,
    ]);

    this.root = el('div', { class: 'country-screen' }, [
      header,
      this.filterPanel,
      el('div', { class: 'cs-body' }, [
        mapPanel,
        this.detail,
        el('div', { class: 'cs-list-head' }, [el('span', { class: 'cs-list-title', text: t('country.listTitle') }), this.countLabel]),
        this.list,
      ]),
      this.footer,
    ]);
    this.root.hidden = true;
    host.appendChild(this.root);
    this.selectedText = selectedText;
  }

  private selectedText: HTMLElement;

  get isOpen(): boolean {
    return this.open;
  }

  show(countryId?: string | null): void {
    this.open = true;
    this.starting = false;
    this.filterOpen = false;
    this.filterPanel.hidden = true;
    this.filterButton.classList.remove('active');
    this.query = '';
    this.searchInput.value = '';
    this.government = null;
    this.scrollTop = 0;
    const preferred = countryId && this.byId.has(countryId) ? countryId : null;
    if (preferred) this.selectedId = preferred;
    else if (!this.selectedId) this.selectedId = pickDefaultSelection(this.rows, this.db);
    this.root.hidden = false;
    document.documentElement.dir = i18n.dir;
    this.root.setAttribute('dir', i18n.dir);
    this.renderFilters();
    this.renderHeader();
    this.paintMap();
    this.renderDetail();
    this.renderList();
    this.list.scrollTop = 0;
  }

  hide(): void {
    this.open = false;
    this.root.hidden = true;
    this.starting = false;
  }

  /** Re-label without losing the selection, query or scroll position. */
  refreshLocale(): void {
    if (!this.open) return;
    this.root.setAttribute('dir', i18n.dir);
    this.renderFilters();
    this.renderHeader();
    this.searchInput.placeholder = t('country.searchPlaceholder');
    this.searchInput.setAttribute('aria-label', t('country.searchPlaceholder'));
    this.paintMap(true);
    this.renderDetail();
    this.renderList();
  }

  // ---- Data ----

  private buildRows(): CountryRow[] {
    const db = this.db;
    const cityCount = new Map<string, number>();
    for (const city of db.cities.all()) cityCount.set(city.countryId, (cityCount.get(city.countryId) ?? 0) + 1);
    const rows: CountryRow[] = [];
    for (const country of db.countries.all()) {
      const ci = db.countryIndex.get(country.id) ?? -1;
      const regions = ci >= 0 ? db.countryRegions[ci]?.length ?? 0 : 0;
      const cities = cityCount.get(country.id) ?? 0;
      const capital = db.cities.tryGet(country.capitalCityId);
      const primary = t(country.nameKey);
      const secondary = otherLocaleName(country.nameKey, primary);
      rows.push({
        country,
        regions,
        cities,
        population: country.population,
        government: country.government,
        capitalName: capital ? t(capital.nameKey) : '',
        search: `${primary} ${secondary} ${country.id.replace(/^country\./, '').replace(/_/g, ' ')}`.toLowerCase(),
      });
    }
    // Largest first: a strong overview instead of dataset order.
    rows.sort((a, b) => b.population - a.population || t(a.country.nameKey).localeCompare(t(b.country.nameKey)));
    return rows;
  }

  private visibleRows(): CountryRow[] {
    return this.rows.filter((row) => {
      if (this.government && row.government !== this.government) return false;
      if (!this.query) return true;
      return row.search.includes(this.query);
    });
  }

  // ---- Rendering ----

  private renderHeader(): void {
    this.headerTitle.textContent = t('game.selectCountry');
    this.headerSub.textContent = secondaryTitle();
    this.backLabel.textContent = t('ui.back');
    this.filterButton.innerHTML = `${filterSvg()}<span class="cs-filter-label">${t('country.filter')}</span>`;
  }

  private renderFilters(): void {
    clear(this.filterPanel);
    const chip = (label: string, value: string | null): HTMLElement =>
      el('button', {
        class: `cs-chip ${this.government === value ? 'active' : ''}`,
        attrs: { type: 'button' },
        text: label,
        on: {
          click: () => {
            this.government = value;
            this.renderFilters();
            this.renderList();
          },
        },
      });
    this.filterPanel.append(
      el('span', { class: 'cs-filter-title', text: t('country.government') }),
      el('div', { class: 'cs-chips' }, [
        chip(t('country.all'), null),
        ...GOVERNMENTS.map((gov) => chip(t(`government.${gov}`), gov)),
      ]),
    );
  }

  private renderDetail(): void {
    clear(this.detail);
    const row = this.selectedId ? this.byId.get(this.selectedId) : undefined;
    if (!row) {
      this.detail.appendChild(el('p', { class: 'cs-empty-detail', text: t('country.noSelection') }));
      this.renderFooter();
      return;
    }
    const country = row.country;
    const primaryName = t(country.nameKey);
    const secondary = otherLocaleName(country.nameKey, primaryName);
    const stat = (icon: string, value: string, labelKey: string): HTMLElement =>
      el('div', { class: 'cs-dstat', title: t(labelKey) }, [
        el('span', { class: 'cs-dstat-icon', html: icon }),
        el('span', { class: 'cs-dstat-value', text: value }),
        el('span', { class: 'cs-dstat-label', text: t(labelKey) }),
      ]);
    this.detail.append(
      el('div', { class: 'cs-detail-main' }, [
        el('div', { class: 'cs-detail-flag', style: { background: country.color } }, [
          flagImage(this.assets, country, 'cs-detail-flag-img'),
        ]),
        el('div', { class: 'cs-detail-names' }, [
          el('h2', { class: 'cs-detail-name', text: primaryName }),
          el('span', { class: 'cs-detail-secondary', text: secondary }),
          el('span', { class: 'cs-detail-meta', text: `${t(`government.${row.government}`)}${row.capitalName ? ` · ${row.capitalName}` : ''}` }),
        ]),
      ]),
      el('div', { class: 'cs-detail-stats' }, [
        stat(peopleSvg(), fmt(row.population), 'stat.population'),
        stat(globeSvg(), String(row.regions), 'stat.regions'),
        stat(citySvg(), String(row.cities), 'stat.cities'),
      ]),
    );
    this.renderFooter();
  }

  private renderFooter(): void {
    clear(this.selectedText);
    const row = this.selectedId ? this.byId.get(this.selectedId) : undefined;
    if (!row) {
      this.selectedText.append(el('span', { class: 'cs-foot-hint', text: t('country.noSelection') }));
      this.startButton.disabled = true;
      return;
    }
    const name = t(row.country.nameKey);
    this.selectedText.append(
      el('span', { class: 'cs-foot-label', text: t('country.selectedLabel') }),
      el('strong', { class: 'cs-foot-name', text: name }),
      el('span', { class: 'cs-foot-ready', text: t('country.ready') }),
    );
    this.startButton.disabled = false;
    this.startButton.querySelector('.cs-start-label')!.textContent = t('country.startGame');
  }

  private renderList(): void {
    const visible = this.visibleRows();
    const keepScroll = this.list.scrollTop;
    clear(this.list);
    this.countLabel.textContent = t('country.results', { count: visible.length });
    this.mapCaption.textContent = t('country.mapCaption');
    if (!visible.length) {
      this.list.appendChild(
        el('div', { class: 'cs-no-results' }, [
          el('span', { class: 'cs-no-results-icon', html: searchSvg() }),
          el('p', { text: t('country.noResults') }),
          el('button', {
            class: 'cs-chip active',
            attrs: { type: 'button' },
            text: t('country.clearFilters'),
            on: {
              click: () => {
                this.query = '';
                this.searchInput.value = '';
                this.government = null;
                this.renderFilters();
                this.renderList();
              },
            },
          }),
        ]),
      );
      return;
    }
    const frag = document.createDocumentFragment();
    for (const row of visible) frag.appendChild(this.countryRow(row));
    this.list.appendChild(frag);
    this.list.scrollTop = this.scrollTop > 0 ? this.scrollTop : keepScroll;
  }

  private countryRow(row: CountryRow): HTMLElement {
    const country = row.country;
    const selected = country.id === this.selectedId;
    const primary = t(country.nameKey);
    const secondary = otherLocaleName(country.nameKey, primary);
    const node = el('button', {
      class: `cs-row ${selected ? 'selected' : ''}`,
      attrs: { type: 'button', role: 'option', 'data-country-id': country.id, 'aria-selected': String(selected) },
      on: {
        click: () => {
          if (this.starting) return;
          if (this.selectedId === country.id) return;
          this.selectedId = country.id;
          this.updateSelection();
        },
      },
    }, [
      el('span', { class: 'cs-flag', style: { background: country.color } }, [
        flagImage(this.assets, country, 'cs-flag-img'),
      ]),
      el('span', { class: 'cs-row-names' }, [
        el('span', { class: 'cs-row-name', text: primary }),
        el('span', { class: 'cs-row-secondary', text: secondary }),
      ]),
      el('span', { class: 'cs-row-stats' }, [
        el('span', { class: 'cs-stat', title: t('stat.population') }, [el('span', { class: 'cs-stat-icon', html: peopleSvg() }), el('span', { text: fmt(row.population) })]),
        el('span', { class: 'cs-stat', title: t('stat.regions') }, [el('span', { class: 'cs-stat-icon', html: globeSvg() }), el('span', { text: String(row.regions) })]),
        el('span', { class: 'cs-stat', title: t('stat.cities') }, [el('span', { class: 'cs-stat-icon', html: citySvg() }), el('span', { text: String(row.cities) })]),
      ]),
      el('span', { class: 'cs-radio' }, [selected ? el('span', { class: 'cs-radio-dot', html: checkSvg() }) : null]),
    ]);
    return node;
  }

  /** Repaint only the selection-dependent surfaces (no list rebuild → no scroll jump). */
  private updateSelection(): void {
    for (const node of Array.from(this.list.querySelectorAll('.cs-row'))) {
      const id = (node as HTMLElement).dataset.countryId;
      node.classList.toggle('selected', id === this.selectedId);
      node.setAttribute('aria-selected', String(id === this.selectedId));
      const radio = node.querySelector('.cs-radio');
      if (radio) radio.innerHTML = id === this.selectedId ? `<span class="cs-radio-dot">${checkSvg()}</span>` : '';
    }
    this.paintMap();
    this.renderDetail();
  }

  private paintMap(force = false): void {
    const width = Math.max(240, this.mapCanvas.clientWidth || this.root.clientWidth || 360);
    const height = Math.max(96, this.mapCanvas.clientHeight || 150);
    const key = `${width}x${height}|${this.selectedId ?? '-'}`;
    if (!force && key === this.paintedFor) return;
    this.paintedFor = key;
    paintWorldMap(this.mapCanvas, this.db, { width, height, highlight: this.selectedId });
  }
}

// ---- Helpers ----

function pickDefaultSelection(rows: CountryRow[], db: GameDatabase): string | null {
  const playable = rows.find((row) => row.country.playable);
  if (playable) return playable.country.id;
  const preferred = db.config.playerCountryDefault;
  if (preferred && rows.some((row) => row.country.id === preferred)) return preferred;
  return rows[0]?.country.id ?? null;
}

function secondaryTitle(): string {
  return i18n.locale === 'fa' ? 'SELECT COUNTRY' : 'انتخاب کشور';
}

/**
 * The other language's name, shown under the primary one as in the reference.
 * Returns '' when both catalogs hold the same string (many entries are not
 * translated yet), so the row does not print the same word twice.
 */
function otherLocaleName(key: string, primary: string): string {
  const other = i18n.locale === 'fa' ? EN[key] ?? '' : FA[key] ?? '';
  return other.trim().toLowerCase() === primary.trim().toLowerCase() ? '' : other;
}

function flagImage(assets: AssetManager, country: CountryDef, className: string): HTMLElement {
  const def = assets.get(country.flagAssetId);
  if (!def?.path) return el('span', { class: `${className} fallback` });
  const img = el('img', {
    class: className,
    attrs: {
      src: assets.url(def.path),
      alt: '',
      loading: 'lazy',
      decoding: 'async',
      draggable: 'false',
    },
  });
  img.addEventListener('error', () => img.classList.add('failed'));
  return img;
}

function chevronSvg(): string {
  return `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 4L7 12l8 8" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"/></svg>`;
}
function searchSvg(): string {
  return `<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.2" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M15.2 15.2L21 21" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg>`;
}
function filterSvg(): string {
  return `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 5h18l-7 8v6l-4 2v-8z" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/></svg>`;
}
function globeSvg(): string {
  return `<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8.2" fill="none" stroke="currentColor" stroke-width="1.3"/><ellipse cx="12" cy="12" rx="3.7" ry="8.2" fill="none" stroke="currentColor" stroke-width="1"/><path d="M3.8 12h16.4M5.2 8h13.6M5.2 16h13.6" stroke="currentColor" stroke-width="1"/></svg>`;
}
function peopleSvg(): string {
  return `<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="9" cy="8" r="3" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M3.5 19c.4-3.2 2.6-5 5.5-5s5.1 1.8 5.5 5" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/><path d="M16 5.6a3 3 0 010 5.6M17.4 14.4c1.9.6 3 2.2 3.3 4.6" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/></svg>`;
}
function citySvg(): string {
  return `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20V10h5v10M9 20V5h6v15M15 20v-7h5v7M3 20h18" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"/><path d="M11 8h2M11 11h2M11 14h2" stroke="currentColor" stroke-width="1.1"/></svg>`;
}
function playSvg(): string {
  return `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5l11 7-11 7z" fill="currentColor"/></svg>`;
}
function starSvg(): string {
  return `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3l2.5 5.6 6.1.6-4.6 4 1.3 6-5.3-3.1L6.7 19l1.3-6-4.6-4 6.1-.6z" fill="currentColor"/></svg>`;
}
function checkSvg(): string {
  return `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4.5 12.5l5 5L20 7" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
}
function compassSvg(): string {
  return `<svg viewBox="0 0 64 64" aria-hidden="true">
    <circle cx="32" cy="32" r="17" fill="none" stroke="currentColor" stroke-opacity=".55"/>
    <path d="M32 6l4 11h-8z" fill="currentColor" fill-opacity=".85"/>
    <path d="M32 58l-4-11h8z" fill="currentColor" fill-opacity=".45"/>
    <path d="M6 32l11-4v8z" fill="currentColor" fill-opacity=".45"/>
    <path d="M58 32l-11 4v-8z" fill="currentColor" fill-opacity=".45"/>
    <text x="32" y="4" fill="currentColor" font-size="7" text-anchor="middle" opacity=".9">N</text>
  </svg>`;
}
function wingSvg(): string {
  return `<svg viewBox="0 0 70 22" aria-hidden="true">
    <path d="M0 11h44" stroke="currentColor" stroke-opacity=".5"/>
    <path d="M44 11l12-9 6 9-6 9z" fill="currentColor" fill-opacity=".35"/>
    <path d="M56 11l8-5v10z" fill="currentColor" fill-opacity=".7"/>
  </svg>`;
}
