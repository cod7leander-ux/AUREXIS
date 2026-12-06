import { i18n, t } from '../i18n/i18n';
import { assignCommander } from '../sim/commander';
import { WAREHOUSE_RESOURCES, type WarehouseResourceId } from '../sim/warehouse';
import type { CommanderState, UnitState, WarehouseResourceState } from '../world/state';
import type { GameShell } from './gameUI';
import { clear, el } from './dom';

function copy(en: string, fa: string): string {
  return i18n.locale === 'fa' ? fa : en;
}

function number(value: number, digits = 0): string {
  return i18n.formatNumber(value, { maximumFractionDigits: digits });
}

function backIcon(): string {
  return '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
}

function commanderIcon(): string {
  return '<svg viewBox="0 0 64 64" aria-hidden="true"><path d="M14 48c2-11 9-17 18-17s16 6 18 17" fill="none" stroke="currentColor" stroke-width="3"/><circle cx="32" cy="20" r="10" fill="none" stroke="currentColor" stroke-width="3"/><path d="M20 13l12-7 12 7-3 4H23zM25 50h14" fill="none" stroke="currentColor" stroke-width="3"/><path d="M32 34l3 6-3 7-3-7z" fill="currentColor"/></svg>';
}

function warehouseIcon(): string {
  return '<svg viewBox="0 0 64 64" aria-hidden="true"><path d="M8 25L32 9l24 16v31H8z" fill="none" stroke="currentColor" stroke-width="3"/><path d="M18 30h28M18 40h28M18 50h28M24 30v26M40 30v26" fill="none" stroke="currentColor" stroke-width="2"/></svg>';
}

function progress(value: number, max: number, tone = ''): HTMLElement {
  const fraction = max > 0 ? Math.max(0, Math.min(1, value / max)) : 0;
  return el('div', { class: `ops-progress ${tone}` }, [
    el('span', { class: 'ops-progress-fill', style: { width: `${fraction * 100}%` } }),
  ]);
}

function stat(label: string, value: number, max = 10): HTMLElement {
  return el('div', { class: 'ops-stat' }, [
    el('span', { class: 'ops-stat-label', text: label }),
    progress(value, max),
    el('strong', { text: number(value) }),
  ]);
}

function unitName(shell: GameShell, unit: UnitState): string {
  const def = shell.db.units.tryGet(unit.defId);
  if (!def) return unit.defId;
  return i18n.has(def.nameKey) ? t(def.nameKey) : unit.defId;
}

abstract class OperationalScreen {
  readonly root: HTMLElement;
  protected readonly shell: GameShell;
  protected readonly body: HTMLElement;
  private readonly title: HTMLElement;
  private open = false;

  protected constructor(
    host: HTMLElement,
    shell: GameShell,
    private readonly kind: 'commanders' | 'warehouse',
    private readonly onBack: () => void,
  ) {
    this.shell = shell;
    this.body = el('div', { class: 'ops-body' });
    this.title = el('h1', { class: 'ops-title' });
    const icon = kind === 'commanders' ? commanderIcon() : warehouseIcon();
    this.root = el('div', { class: `cfg-screen ops-screen ops-${kind}` }, [
      el('div', { class: 'cfg-scrim' }),
      el('section', { class: 'cfg-console ops-console' }, [
        el('header', { class: 'cfg-head ops-head' }, [
          el('button', {
            class: 'cfg-back',
            attrs: { type: 'button', 'aria-label': copy('Back', 'بازگشت') },
            html: backIcon(),
            on: { click: () => this.onBack() },
          }),
          el('div', { class: 'cfg-head-emblem ops-emblem', html: icon }),
          el('div', { class: 'cfg-head-text' }, [
            this.title,
            el('p', { class: 'cfg-sub ops-subtitle' }),
          ]),
        ]),
        this.body,
        el('footer', { class: 'cfg-foot ops-foot' }, [
          el('span', { class: 'cfg-foot-note ops-live-note', text: copy('LIVE CAMPAIGN DATA', 'داده زنده کمپین') }),
          el('button', {
            class: 'cfg-btn primary',
            attrs: { type: 'button' },
            text: copy('Back', 'بازگشت'),
            on: { click: () => this.onBack() },
          }),
        ]),
      ]),
    ]);
    this.root.hidden = true;
    host.appendChild(this.root);
  }

  show(): void {
    this.open = true;
    this.root.hidden = false;
    this.render();
  }

  hide(): void {
    this.open = false;
    this.root.hidden = true;
  }

  get isOpen(): boolean {
    return this.open;
  }

  protected setHeading(title: string, subtitle: string): void {
    this.root.dir = i18n.dir;
    this.title.textContent = title;
    const subtitleNode = this.root.querySelector('.ops-subtitle');
    if (subtitleNode) subtitleNode.textContent = subtitle;
  }

  protected abstract render(): void;
}

export class CommanderScreen extends OperationalScreen {
  constructor(host: HTMLElement, shell: GameShell, onBack: () => void) {
    super(host, shell, 'commanders', onBack);
  }

  protected render(): void {
    this.setHeading(copy('COMMAND STAFF', 'ستاد فرماندهی'), copy('Assign officers to units for real combat and logistics bonuses', 'فرماندهان را برای دریافت مزایای واقعی رزمی و لجستیکی به یگان‌ها منصوب کنید'));
    clear(this.body);
    const sim = this.shell.sim;
    if (!sim) {
      this.body.appendChild(el('div', { class: 'ops-empty', text: copy('Start a campaign to access command staff.', 'برای دسترسی به ستاد فرماندهی یک کمپین را شروع کنید.') }));
      return;
    }

    const countryId = sim.ctx.state.playerCountryId;
    const roster = sim.ctx.state.commanders[countryId];
    const officers = roster?.officers ?? [];
    const units = sim.ctx.state.units.filter((unit) => unit.ownerId === countryId && unit.status !== 'destroyed');
    const assigned = officers.filter((officer) => officer.assignedUnitId !== null).length;

    this.body.append(
      el('div', { class: 'ops-summary' }, [
        this.summaryCard(copy('Officers', 'افسران'), officers.length, commanderIcon()),
        this.summaryCard(copy('Assigned', 'منصوب'), assigned, commanderIcon()),
        this.summaryCard(copy('Available units', 'یگان‌های موجود'), units.length, commanderIcon()),
      ]),
      el('div', { class: 'ops-section-head' }, [
        el('h2', { text: copy('Officer roster', 'فهرست افسران') }),
        el('span', { text: copy('One officer per unit', 'یک افسر برای هر یگان') }),
      ]),
    );

    const grid = el('div', { class: 'ops-officer-grid' });
    for (const officer of officers) grid.appendChild(this.officerCard(officer, units));
    if (!officers.length) grid.appendChild(el('div', { class: 'ops-empty', text: copy('No officers are available.', 'هیچ افسری در دسترس نیست.') }));
    this.body.appendChild(grid);
  }

  private summaryCard(label: string, value: number, icon: string): HTMLElement {
    return el('div', { class: 'ops-summary-card' }, [
      el('span', { class: 'ops-summary-icon', html: icon }),
      el('span', { class: 'ops-summary-label', text: label }),
      el('strong', { text: number(value) }),
    ]);
  }

  private officerCard(officer: CommanderState, units: UnitState[]): HTMLElement {
    const assignedUnit = officer.assignedUnitId === null ? null : this.shell.sim?.ctx.unitIndex.get(officer.assignedUnitId) ?? null;
    const select = el('select', {
      class: 'ops-unit-select',
      attrs: { 'aria-label': copy(`Assignment for ${officer.name}`, `انتصاب ${officer.name}`) },
      on: {
        change: (event) => {
          const value = (event.currentTarget as HTMLSelectElement).value;
          const sim = this.shell.sim;
          if (!sim) return;
          assignCommander(sim.ctx, sim.ctx.state.playerCountryId, officer.id, value ? Number(value) : null);
          this.render();
        },
      },
    });
    select.appendChild(el('option', { text: copy('Unassigned', 'بدون انتصاب'), attrs: { value: '' } }));
    for (const unit of units) {
      select.appendChild(el('option', {
        text: `#${unit.id} · ${unitName(this.shell, unit)}`,
        attrs: { value: unit.id, selected: officer.assignedUnitId === unit.id },
      }));
    }

    return el('article', { class: `ops-officer-card ${assignedUnit ? 'assigned' : ''}` }, [
      el('div', { class: 'ops-officer-top' }, [
        el('div', { class: 'ops-portrait', html: commanderIcon() }),
        el('div', { class: 'ops-officer-identity' }, [
          el('h3', { text: officer.name }),
          el('span', { text: `${copy('Rank', 'درجه')} ${number(officer.rank)} · ${copy('Level', 'سطح')} ${number(officer.level)}` }),
        ]),
        el('span', { class: `ops-status ${assignedUnit ? 'active' : ''}`, text: assignedUnit ? copy('ASSIGNED', 'منصوب') : copy('READY', 'آماده') }),
      ]),
      el('div', { class: 'ops-stats' }, [
        stat(copy('Offense', 'تهاجم'), officer.offense),
        stat(copy('Defense', 'دفاع'), officer.defense),
        stat(copy('Logistics', 'لجستیک'), officer.logistics),
      ]),
      el('div', { class: 'ops-xp' }, [
        el('span', { text: `${copy('Experience', 'تجربه')}: ${number(officer.experience)}` }),
        progress(Math.min(officer.experience % 1000, 1000), 1000, 'xp'),
      ]),
      el('label', { class: 'ops-assign' }, [
        el('span', { text: copy('Assigned unit', 'یگان تحت فرمان') }),
        select,
      ]),
    ]);
  }
}

const RESOURCE_LABELS: Record<WarehouseResourceId, [string, string]> = {
  fuel: ['Fuel', 'سوخت'],
  ammunition: ['Ammunition', 'مهمات'],
  materials: ['Materials', 'مواد اولیه'],
};

export class WarehouseScreen extends OperationalScreen {
  constructor(host: HTMLElement, shell: GameShell, onBack: () => void) {
    super(host, shell, 'warehouse', onBack);
  }

  protected render(): void {
    this.setHeading(copy('STRATEGIC WAREHOUSE', 'انبار راهبردی'), copy('Operational capacity, staged stock and hourly issue limits', 'ظرفیت عملیاتی، موجودی آماده و محدودیت تحویل ساعتی'));
    clear(this.body);
    const sim = this.shell.sim;
    if (!sim) {
      this.body.appendChild(el('div', { class: 'ops-empty', text: copy('Start a campaign to inspect the warehouse network.', 'برای مشاهده شبکه انبار یک کمپین را شروع کنید.') }));
      return;
    }
    const countryId = sim.ctx.state.playerCountryId;
    const warehouse = sim.ctx.state.warehouse[countryId];
    const national = sim.ctx.state.countries[countryId];
    if (!warehouse || !national) {
      this.body.appendChild(el('div', { class: 'ops-empty', text: copy('Warehouse data will be available after the next simulation hour.', 'داده‌های انبار پس از ساعت بعدی شبیه‌سازی آماده می‌شود.') }));
      return;
    }

    this.body.append(
      el('div', { class: 'ops-summary' }, [
        this.metric(copy('Total capacity', 'ظرفیت کل'), number(warehouse.totalCapacity)),
        this.metric(copy('Network efficiency', 'بهره‌وری شبکه'), `${number(warehouse.efficiency * 100, 1)}%`),
        this.metric(copy('Last update', 'آخرین به‌روزرسانی'), `${copy('Tick', 'تیک')} ${number(warehouse.lastUpdatedTick)}`),
      ]),
      el('div', { class: 'ops-section-head' }, [
        el('h2', { text: copy('Operational stockpiles', 'ذخایر عملیاتی') }),
        el('span', { text: copy('National stock is the source; throughput limits hourly delivery', 'ذخیره ملی منبع اصلی است؛ توان خروج، تحویل ساعتی را محدود می‌کند') }),
      ]),
    );

    const grid = el('div', { class: 'ops-warehouse-grid' });
    for (const resourceId of WAREHOUSE_RESOURCES) {
      const resource = warehouse.resources[resourceId];
      if (!resource) continue;
      grid.appendChild(this.resourceCard(resourceId, resource, national.resources[resourceId] ?? 0));
    }
    this.body.appendChild(grid);
  }

  private metric(label: string, value: string): HTMLElement {
    return el('div', { class: 'ops-summary-card ops-metric' }, [
      el('span', { class: 'ops-summary-icon', html: warehouseIcon() }),
      el('span', { class: 'ops-summary-label', text: label }),
      el('strong', { text: value }),
    ]);
  }

  private resourceCard(id: WarehouseResourceId, resource: WarehouseResourceState, national: number): HTMLElement {
    const [en, fa] = RESOURCE_LABELS[id];
    const availableThroughput = Math.max(0, resource.throughputPerHour - resource.usedThisHour);
    return el('article', { class: `ops-resource-card resource-${id}` }, [
      el('header', { class: 'ops-resource-head' }, [
        el('div', { class: 'ops-resource-symbol', text: id === 'fuel' ? 'F' : id === 'ammunition' ? 'A' : 'M' }),
        el('div', {}, [
          el('h3', { text: copy(en, fa) }),
          el('span', { text: `${copy('National stock', 'ذخیره ملی')}: ${number(national)}` }),
        ]),
      ]),
      el('div', { class: 'ops-storage-readout' }, [
        el('strong', { text: number(resource.stored) }),
        el('span', { text: `/ ${number(resource.capacity)}` }),
      ]),
      progress(resource.stored, resource.capacity, id),
      el('div', { class: 'ops-resource-details' }, [
        el('div', {}, [el('span', { text: copy('Hourly throughput', 'توان خروج ساعتی') }), el('strong', { text: number(resource.throughputPerHour) })]),
        el('div', {}, [el('span', { text: copy('Used this hour', 'مصرف این ساعت') }), el('strong', { text: number(resource.usedThisHour) })]),
        el('div', {}, [el('span', { text: copy('Available now', 'قابل تحویل') }), el('strong', { text: number(availableThroughput) })]),
      ]),
    ]);
  }
}

export function operationalButtonIcon(kind: 'commanders' | 'warehouse'): string {
  return kind === 'commanders' ? commanderIcon() : warehouseIcon();
}
