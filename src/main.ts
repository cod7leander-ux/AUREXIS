import './styles.css';
import { bootstrap } from './app';
import { i18n, type Locale } from './i18n/i18n';

const STORAGE_KEY = 'aurexis.locale';

function initialLocale(): Locale {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    if (stored === 'en' || stored === 'fa') return stored;
  } catch {
    // storage unavailable
  }
  const nav = typeof navigator !== 'undefined' ? navigator.language.toLowerCase() : 'en';
  return nav.startsWith('fa') ? 'fa' : 'en';
}

i18n.setLocale(initialLocale());
i18n.onChange((locale) => {
  try {
    localStorage.setItem(STORAGE_KEY, locale);
  } catch {
    // ignore
  }
});

const root = document.getElementById('app');
if (!root) {
  throw new Error('AUREXIS: #app mount point missing');
}

bootstrap(root).catch((err) => {
  console.error(err);
  const panel = document.createElement('div');
  panel.className = 'fatal-error';
  panel.textContent = `AUREXIS failed to start: ${(err as Error).message}`;
  root.appendChild(panel);
});
