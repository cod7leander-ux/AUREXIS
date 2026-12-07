import './styles.css';
import './styles/reference-theme.css';
import './styles/resource-icons.css';
import './styles/config-screens.css';
import './styles/country-select-art.css';
import './styles/operational-screens.css';
// Must stay last: this pass corrects portrait sizes set by both base themes.
import './styles/portrait-hud.css';
import { bootstrap } from './app';
import { installConfigScreens } from './ui/configScreensIntegration';
import { installFrontLineOverlay } from './render/frontLineOverlay';
import { installMapMarkerOverlay } from './render/mapMarkerOverlay';
import { installMapLabelOverlay } from './render/mapLabelOverlay';
import { installVegetationPass } from './render/vegetationPass';
import { installCityLayout } from './render/cityLayoutInstall';
import { i18n, type Locale } from './i18n/i18n';

// Baked into terrain tiles; must be installed before the first tile bake.
installVegetationPass();
// Replaces the tactical city grid with a scattered, depth-sorted compound.
installCityLayout();
// Draw order: borders first, then facility markers, then labels on top.
installFrontLineOverlay();
installMapMarkerOverlay();
installMapLabelOverlay();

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

/** Drop the static boot splash as soon as the app has painted its own UI. */
function reveal(): void {
  const splash = document.getElementById('boot-splash');
  if (!splash) return;
  if (root!.childElementCount > 0) {
    splash.remove();
    return;
  }
  requestAnimationFrame(reveal);
}
requestAnimationFrame(reveal);

bootstrap(root)
  .then((shell) => {
    installConfigScreens(root, shell);
  })
  .catch((err) => {
    console.error(err);
    const panel = document.createElement('div');
    panel.className = 'fatal-error';
    panel.textContent = `AUREXIS failed to start: ${(err as Error).message}`;
    root.appendChild(panel);
  });
