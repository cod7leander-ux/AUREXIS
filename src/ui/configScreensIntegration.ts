import type { GameDatabase } from '../data/database';
import type { Renderer } from '../render/renderer';
import type { AudioSystem } from '../audio/audio';
import type { InputMode } from '../input/input';
import type { Locale } from '../i18n/i18n';
import { HelpScreen } from './helpScreen';
import { SettingsScreen, type SettingsHost } from './settingsScreen';

interface RuntimeShell {
  db: GameDatabase;
  renderer: Renderer;
  audio: AudioSystem;
  sim: unknown | null;
  setQuality(tier: 'high' | 'medium' | 'low'): void;
  setInputMode(mode: InputMode): void;
  setLocale(locale: Locale): void;
  toggleDebug(): void;
  readonly debugEnabled: boolean;
}

interface RuntimeHooks {
  ui: { shell?: RuntimeShell };
  renderer: Renderer;
  db: GameDatabase;
  sim: unknown | null;
}

declare global {
  interface Window {
    aurexis?: RuntimeHooks;
  }
}

/**
 * Route the existing menu/HUD entries to the full reference screens.
 *
 * This is intentionally separate from GameUI: the older modal remains as a
 * fallback, while this capture-phase router takes over only when the new
 * screens can access a fully booted runtime. It avoids a risky rewrite of the
 * monolithic HUD file and can be removed cleanly once GameUI is split.
 */
export function installConfigScreens(host: HTMLElement): () => void {
  let settings: SettingsScreen | null = null;
  let help: HelpScreen | null = null;
  let openKind: 'settings' | 'help' | null = null;
  let historyOwned = false;

  const runtime = (): RuntimeShell | null => {
    const hooks = window.aurexis;
    if (!hooks?.ui) return null;
    // TypeScript private fields are normal object fields at runtime. GameUI
    // owns the shell; accessing it here keeps all engine calls on the same API
    // already used by its legacy settings modal.
    return hooks.ui.shell ?? null;
  };

  const settingsHost = (shell: RuntimeShell): SettingsHost => ({
    db: shell.db,
    setQuality: (tier) => shell.setQuality(tier),
    setInputMode: (mode) => shell.setInputMode(mode),
    setLocale: (locale) => shell.setLocale(locale),
    toggleDebug: () => shell.toggleDebug(),
    get debugEnabled() {
      return shell.debugEnabled;
    },
    setLayer(name, on) {
      shell.renderer.layers[name] = on;
      shell.renderer.invalidateFrame();
    },
    setAudioEnabled: (on) => shell.audio.setEnabled(on),
    setMusicVolume: (value) => shell.audio.setMusicVolume(value),
    setSfxVolume: (value) => shell.audio.setSfxVolume(value),
    inCampaign: () => shell.sim !== null,
  });

  const ensureScreens = (): boolean => {
    const shell = runtime();
    if (!shell) return false;
    if (!settings) {
      settings = new SettingsScreen(host, settingsHost(shell), () => closeScreen(true));
      help = new HelpScreen(host, () => closeScreen(true));
    }
    return true;
  };

  const pushHistory = (): void => {
    if (historyOwned) return;
    try {
      history.pushState({ aurexisConfigScreen: true }, '', location.href);
      historyOwned = true;
    } catch {
      historyOwned = false;
    }
  };

  const openScreen = (kind: 'settings' | 'help'): void => {
    if (!ensureScreens()) return;
    settings!.hide();
    help!.hide();
    openKind = kind;
    if (kind === 'settings') settings!.show();
    else help!.show();
    pushHistory();
  };

  function closeScreen(popHistory: boolean): void {
    if (!openKind) return;
    settings?.hide();
    help?.hide();
    openKind = null;
    if (popHistory && historyOwned) {
      historyOwned = false;
      history.back();
    }
  }

  const routeClick = (event: MouseEvent): void => {
    const target = event.target;
    if (!(target instanceof Element)) return;
    const button = target.closest('button');
    if (!button) return;

    let kind: 'settings' | 'help' | null = null;
    if (button.matches('.menu-actions .menu-row:nth-child(4)')) kind = 'settings';
    else if (button.matches('.menu-actions .menu-row:nth-child(5)')) kind = 'help';
    else if (button.matches('.hud-icons .icon-btn:last-child')) kind = 'settings';
    if (!kind) return;
    if (!ensureScreens()) return;

    // Prevent the old compact modal handler on the button from running.
    event.preventDefault();
    event.stopPropagation();
    event.stopImmediatePropagation();
    openScreen(kind);
  };

  const onPopState = (): void => {
    if (!openKind) return;
    historyOwned = false;
    closeScreen(false);
  };

  document.addEventListener('click', routeClick, true);
  window.addEventListener('popstate', onPopState);

  /** Apply saved preferences once bootstrap has published its runtime hooks. */
  const applyWhenReady = (): void => {
    if (ensureScreens()) {
      settings!.applyAll();
      return;
    }
    window.setTimeout(applyWhenReady, 50);
  };
  applyWhenReady();

  return () => {
    document.removeEventListener('click', routeClick, true);
    window.removeEventListener('popstate', onPopState);
    settings?.root.remove();
    help?.root.remove();
  };
}
