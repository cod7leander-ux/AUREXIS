import type { GameShell } from './gameUI';
import { HelpScreen } from './helpScreen';
import { CommanderScreen, WarehouseScreen, operationalButtonIcon } from './operationalScreens';
import { SettingsScreen, type SettingsHost } from './settingsScreen';

type ScreenKind = 'settings' | 'help' | 'commanders' | 'warehouse';

const OPERATIONAL_ENTRIES: Array<{ kind: 'commanders' | 'warehouse'; title: string }> = [
  { kind: 'commanders', title: 'Command Staff / ستاد فرماندهی' },
  { kind: 'warehouse', title: 'Strategic Warehouse / انبار راهبردی' },
];

/**
 * Route the existing menu/HUD entries to full reference screens. GameShell is
 * injected by main.ts; no screen discovers runtime state through globals.
 */
export function installConfigScreens(host: HTMLElement, shell: GameShell): () => void {
  let settings: SettingsScreen | null = null;
  let help: HelpScreen | null = null;
  let commanders: CommanderScreen | null = null;
  let warehouse: WarehouseScreen | null = null;
  let openKind: ScreenKind | null = null;
  let historyOwned = false;

  const settingsHost: SettingsHost = {
    db: shell.db,
    setQuality: (tier) => shell.setQuality(tier),
    setQualityMode: (mode) => shell.setQualityMode(mode),
    setEffectsEnabled: (on) => shell.setEffectsEnabled(on),
    get effectsEnabled() { return shell.effectsEnabled; },
    setInputMode: (mode) => shell.setInputMode(mode),
    setLocale: (locale) => shell.setLocale(locale),
    toggleDebug: () => shell.toggleDebug(),
    get debugEnabled() { return shell.debugEnabled; },
    setLayer(name, on) {
      shell.renderer.layers[name] = on;
      shell.renderer.invalidateFrame();
    },
    setAudioEnabled: (on) => shell.audio.setEnabled(on),
    setMusicVolume: (value) => shell.audio.setMusicVolume(value),
    setSfxVolume: (value) => shell.audio.setSfxVolume(value),
    inCampaign: () => shell.sim !== null,
  };

  const closeScreen = (popHistory: boolean): void => {
    if (!openKind) return;
    settings?.hide();
    help?.hide();
    commanders?.hide();
    warehouse?.hide();
    openKind = null;
    if (popHistory && historyOwned) {
      historyOwned = false;
      history.back();
    }
  };

  const ensureScreens = (): void => {
    if (settings) return;
    settings = new SettingsScreen(host, settingsHost, () => closeScreen(true));
    help = new HelpScreen(host, () => closeScreen(true));
    commanders = new CommanderScreen(host, shell, () => closeScreen(true));
    warehouse = new WarehouseScreen(host, shell, () => closeScreen(true));
    settings.applyAll();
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

  const openScreen = (kind: ScreenKind): void => {
    // The operational panels read live campaign state; without a running
    // simulation there is nothing to show, so the entry stays inert.
    if ((kind === 'commanders' || kind === 'warehouse') && !shell.sim) return;
    ensureScreens();
    settings!.hide();
    help!.hide();
    commanders!.hide();
    warehouse!.hide();
    openKind = kind;
    if (kind === 'settings') settings!.show();
    else if (kind === 'help') help!.show();
    else if (kind === 'commanders') commanders!.show();
    else warehouse!.show();
    pushHistory();
  };

  const routeClick = (event: MouseEvent): void => {
    const target = event.target;
    if (!(target instanceof Element)) return;
    const button = target.closest('button');
    if (!button) return;

    let kind: ScreenKind | null = null;
    if (button.matches('.menu-actions .menu-row:nth-child(4)')) kind = 'settings';
    else if (button.matches('.menu-actions .menu-row:nth-child(5)')) kind = 'help';
    else if (button.matches('[data-aurexis-screen="commanders"]')) kind = 'commanders';
    else if (button.matches('[data-aurexis-screen="warehouse"]')) kind = 'warehouse';
    else if (button.matches('.hud-icons .icon-btn:last-child')) kind = 'settings';
    if (!kind) return;

    event.preventDefault();
    event.stopPropagation();
    event.stopImmediatePropagation();
    openScreen(kind);
  };

  /**
   * Insert the two operational entries just before the settings gear.
   * GameUI.buildTopbar() rebuilds the whole toolbar on locale/country change,
   * so this is idempotent and re-run by the observer below. Entries are hidden
   * while no campaign is running.
   */
  const installHudEntries = (): void => {
    const toolbar = host.querySelector('.hud-icons');
    if (!toolbar) return;
    const inCampaign = shell.sim !== null;
    for (const entry of OPERATIONAL_ENTRIES) {
      let button = toolbar.querySelector<HTMLButtonElement>(`[data-aurexis-screen="${entry.kind}"]`);
      if (!button) {
        button = document.createElement('button');
        button.type = 'button';
        button.className = 'icon-btn operational-entry';
        button.dataset.aurexisScreen = entry.kind;
        button.title = entry.title;
        button.setAttribute('aria-label', entry.title);
        button.innerHTML = operationalButtonIcon(entry.kind);
        toolbar.insertBefore(button, toolbar.lastElementChild);
      }
      if (button.hidden === inCampaign) button.hidden = !inCampaign;
    }
  };

  const removeHudEntries = (): void => {
    for (const node of host.querySelectorAll('[data-aurexis-screen]')) node.remove();
  };

  /**
   * The HUD rewrites text nodes every frame. Coalesce all mutations into at
   * most one idempotent check per animation frame so the observer never adds
   * per-mutation work to the frame loop.
   */
  let installScheduled = false;
  const scheduleInstall = (): void => {
    if (installScheduled) return;
    installScheduled = true;
    const run = (): void => {
      installScheduled = false;
      installHudEntries();
    };
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(run);
    else window.setTimeout(run, 16);
  };

  installHudEntries();
  const observer = typeof MutationObserver === 'undefined' ? null : new MutationObserver(scheduleInstall);
  observer?.observe(host, { childList: true, subtree: true });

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
    observer?.disconnect();
    removeHudEntries();
    settings?.root.remove();
    help?.root.remove();
    commanders?.root.remove();
    warehouse?.root.remove();
  };
}
