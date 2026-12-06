import type { GameShell } from './gameUI';
import { HelpScreen } from './helpScreen';
import { SettingsScreen, type SettingsHost } from './settingsScreen';

/**
 * Route the existing menu/HUD entries to the full reference screens.
 *
 * The actual GameShell is injected by main.ts after bootstrap resolves. This
 * keeps Settings and Help on the same runtime object used by the HUD without
 * depending on a global runtime handle, TypeScript-private fields or polling.
 */
export function installConfigScreens(host: HTMLElement, shell: GameShell): () => void {
  let settings: SettingsScreen | null = null;
  let help: HelpScreen | null = null;
  let openKind: 'settings' | 'help' | null = null;
  let historyOwned = false;

  const settingsHost: SettingsHost = {
    db: shell.db,
    setQuality: (tier) => shell.setQuality(tier),
    setQualityMode: (mode) => shell.setQualityMode(mode),
    setEffectsEnabled: (on) => shell.setEffectsEnabled(on),
    get effectsEnabled() {
      return shell.effectsEnabled;
    },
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
  };

  const ensureScreens = (): void => {
    if (!settings) {
      settings = new SettingsScreen(host, settingsHost, () => closeScreen(true));
      help = new HelpScreen(host, () => closeScreen(true));
      settings.applyAll();
    }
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
    ensureScreens();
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

  ensureScreens();

  return () => {
    document.removeEventListener('click', routeClick, true);
    window.removeEventListener('popstate', onPopState);
    settings?.root.remove();
    help?.root.remove();
  };
}
