import { t } from '../i18n/i18n';
import { formatNumber } from '../core/util';

export type Child = Node | string | number | null | undefined | false;

export interface ElProps {
  class?: string;
  id?: string;
  text?: string;
  title?: string;
  html?: string;
  attrs?: Record<string, string | number | boolean>;
  style?: Partial<CSSStyleDeclaration>;
  on?: Partial<Record<keyof HTMLElementEventMap, (event: Event) => void>>;
}

/** Minimal DOM builder used by every panel (no framework dependency). */
export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: ElProps = {},
  children: Child[] = [],
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (props.class) node.className = props.class;
  if (props.id) node.id = props.id;
  if (props.text !== undefined) node.textContent = props.text;
  if (props.html !== undefined) node.innerHTML = props.html;
  if (props.title) node.title = props.title;
  if (props.attrs) {
    for (const [key, value] of Object.entries(props.attrs)) {
      if (value === false) continue;
      node.setAttribute(key, String(value));
    }
  }
  if (props.style) Object.assign(node.style, props.style);
  if (props.on) {
    for (const [event, handler] of Object.entries(props.on)) {
      node.addEventListener(event, handler as EventListener);
    }
  }
  append(node, children);
  return node;
}

export function append(parent: Node, children: Child[]): void {
  for (const child of children) {
    if (child === null || child === undefined || child === false) continue;
    parent.appendChild(typeof child === 'string' || typeof child === 'number' ? document.createTextNode(String(child)) : child);
  }
}

export function clear(node: Element): void {
  while (node.firstChild) node.removeChild(node.firstChild);
}

export function button(label: string, onClick: () => void, opts: { class?: string; disabled?: boolean; title?: string } = {}): HTMLButtonElement {
  return el('button', {
    class: opts.class ?? 'btn',
    text: label,
    title: opts.title,
    attrs: { disabled: opts.disabled ?? false, type: 'button' },
    on: { click: onClick },
  });
}

export function row(labelKey: string, value: string, extra?: string): HTMLElement {
  // Callers pass localization keys; unknown keys fall through unchanged.
  const label = t(labelKey);
  return el('div', { class: 'kv' }, [
    el('span', { class: 'kv-label', text: label }),
    el('span', { class: 'kv-value', text: value }),
    extra ? el('span', { class: 'kv-extra', text: extra }) : null,
  ]);
}

export function section(titleKey: string, children: Child[], opts: { class?: string; hint?: string } = {}): HTMLElement {
  return el('section', { class: `panel-section ${opts.class ?? ''}` }, [
    el('h3', { class: 'section-title', text: t(titleKey), title: opts.hint }),
    ...children,
  ]);
}

export function progressBar(fraction: number, label?: string): HTMLElement {
  const pct = Math.max(0, Math.min(1, fraction)) * 100;
  return el('div', { class: 'progress', attrs: { role: 'progressbar', 'aria-valuenow': Math.round(pct) } }, [
    el('div', { class: 'progress-fill', style: { width: `${pct}%` } }),
    label ? el('span', { class: 'progress-label', text: label }) : null,
  ]);
}

export function badge(text: string, tone: 'neutral' | 'good' | 'warn' | 'bad' = 'neutral'): HTMLElement {
  return el('span', { class: `badge badge-${tone}`, text });
}

export function fmt(n: number): string {
  return formatNumber(n);
}

export function cssVar(name: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}
