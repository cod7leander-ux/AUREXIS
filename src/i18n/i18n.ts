import en from './locales/en.json';
import fa from './locales/fa.json';
import facilitiesEn from './locales/facilities.en.json';
import facilitiesFa from './locales/facilities.fa.json';
import { createLogger } from '../core/log';

const log = createLogger('i18n');

export type Locale = 'en' | 'fa';
export type TextDir = 'ltr' | 'rtl';

export interface LocaleInfo {
  id: Locale;
  label: string;
  englishLabel: string;
  dir: TextDir;
}

export const LOCALES: LocaleInfo[] = [
  { id: 'en', label: 'English', englishLabel: 'English', dir: 'ltr' },
  { id: 'fa', label: 'فارسی', englishLabel: 'Persian', dir: 'rtl' },
];

// The facility catalogue ships its own string tables so the two large base
// catalogs stay untouched; both are merged here into one catalog per locale.
const CATALOGS: Record<Locale, Record<string, string>> = {
  en: { ...(en as Record<string, string>), ...(facilitiesEn as Record<string, string>) },
  fa: { ...(fa as Record<string, string>), ...(facilitiesFa as Record<string, string>) },
};

type ChangeHandler = (locale: Locale, dir: TextDir) => void;

class I18n {
  private current: Locale = 'en';
  private handlers: ChangeHandler[] = [];
  private missing = new Set<string>();

  get locale(): Locale {
    return this.current;
  }

  get dir(): TextDir {
    return LOCALES.find((l) => l.id === this.current)?.dir ?? 'ltr';
  }

  get isRtl(): boolean {
    return this.dir === 'rtl';
  }

  setLocale(locale: Locale): void {
    if (!CATALOGS[locale]) return;
    this.current = locale;
    if (typeof document !== 'undefined') {
      document.documentElement.lang = locale;
      document.documentElement.dir = this.dir;
    }
    for (const handler of this.handlers) handler(locale, this.dir);
  }

  onChange(handler: ChangeHandler): () => void {
    this.handlers.push(handler);
    return () => {
      this.handlers = this.handlers.filter((h) => h !== handler);
    };
  }

  /** Translate a key, with English fallback and `{param}` interpolation. */
  t(key: string, params?: Record<string, string | number>): string {
    let text = CATALOGS[this.current][key];
    if (text === undefined) {
      text = CATALOGS.en[key];
      if (text === undefined) {
        if (!this.missing.has(key)) {
          this.missing.add(key);
          log.warn(`missing localization key "${key}"`);
        }
        return key;
      }
    }
    if (params) {
      for (const [name, value] of Object.entries(params)) {
        text = text.split(`{${name}}`).join(String(value));
      }
    }
    return text;
  }

  has(key: string): boolean {
    return CATALOGS[this.current][key] !== undefined || CATALOGS.en[key] !== undefined;
  }

  get missingKeys(): string[] {
    return [...this.missing];
  }

  /** Validate a locale for missing keys (used by tests). */
  missingIn(locale: Locale): string[] {
    const base = CATALOGS.en;
    return Object.keys(base).filter((key) => CATALOGS[locale][key] === undefined);
  }

  formatNumber(value: number, options: Intl.NumberFormatOptions = {}): string {
    try {
      return new Intl.NumberFormat(this.current === 'fa' ? 'fa-IR' : 'en-US', {
        maximumFractionDigits: 1,
        ...options,
      }).format(value);
    } catch {
      return String(value);
    }
  }
}

export const i18n = new I18n();

export function t(key: string, params?: Record<string, string | number>): string {
  return i18n.t(key, params);
}

export function tn(key: string): string {
  return i18n.t(key);
}
