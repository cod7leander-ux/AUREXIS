import { loadDatabase } from './data/database';
import { AssetManager } from './assets/assetRegistry';
import { AudioSystem } from './audio/audio';
import { VfxSystem } from './vfx/vfx';
import { AnimationSystem } from './animation/animation';
import { Camera } from './render/camera';
import { Renderer, type QualityTier } from './render/renderer';
import { InputController } from './input/input';
import { GameUI, type GameShell } from './ui/gameUI';
import { DebugOverlay } from './debug/debug';
import { createGameState, type GameState } from './world/state';
import { createSimulation, type Simulation } from './sim/simulation';
import { i18n, t, type Locale } from './i18n/i18n';
import { latLonToWorld } from './geo/coords';
import {
  AUTOSAVE_SLOT,
  latestSave,
  loadFromStorage,
  readSaveMeta,
  saveToStorage,
  serializeState,
  type SaveMeta,
} from './save/saveGame';
import { createLogger, setLogLevel } from './core/log';
import type { MenuSaveInfo } from './ui/menu';

const log = createLogger('app');

/** Let the browser paint pending DOM before the next loading stage. */
function nextFrame(): Promise<void> {
  return new Promise((resolve) => {
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(() => resolve());
    else window.setTimeout(resolve, 16);
  });
}

/**
 * Application bootstrap: owns the real-time loop, wires input/presentation to
 * the deterministic simulation, and handles campaign persistence.
 *
 * Boot is staged: the loading screen is shown before heavy work, art is decoded
 * progressively, and map tiles are baked in slices instead of blocking a frame.
 *
 * Returns the live {@link GameShell} so the caller (main.ts) can inject it
 * directly into the settings/help integration instead of reaching it through a
 * global window handle.
 */
export async function bootstrap(root: HTMLElement): Promise<GameShell> {
  setLogLevel(import.meta.env.DEV ? 'debug' : 'info');

  let db;
  try {
    db = loadDatabase();
  } catch (err) {
    root.appendChild(errorPanel('Content failed to load', (err as Error).message));
    throw err;
  }

  const assets = new AssetManager(db);
  const audio = new AudioSystem(assets);
  const camera = new Camera();
  const canvas = document.createElement('canvas');
  canvas.id = 'map-canvas';
  canvas.className = 'map-canvas';
  const renderer = new Renderer(canvas, db, assets, camera);
  // Development-only inspection handle (never present in a production build).
  // Used by the render checks to jump the camera, toggle layers and read the
  // real render stats without touching gameplay from the UI.
  if (import.meta.env.DEV) {
    (window as unknown as Record<string, unknown>).__aurexis = {
      camera,
      renderer,
      get sim() {
        return sim;
      },
    };
  }
  const vfx = new VfxSystem(db.vfx.all());
  const animation = new AnimationSystem();
  let sim: Simulation | null = null;
  let debug: DebugOverlay | null = null;
  let input: InputController | null = null;
  let playtimeSeconds = 0;
  let lastSaveAt = 0;
  let autosaveTimer = 0;

  /**
   * Presentation effects master switch, owned here so it survives every quality
   * change. Settings OFF must stay OFF even after a quality preset re-applies
   * the particle limit, so the limit and the enabled flag are applied together.
   */
  let effectsEnabled = true;
  /**
   * Quality mode. In 'auto' the renderer's adaptive logic may raise or lower the
   * tier to protect the frame rate. In 'manual' the player picked an explicit
   * tier (high/medium/low) and the frame loop must not let the adaptive result
   * override it.
   */
  let qualityMode: 'auto' | 'manual' = 'auto';
  /** The tier the player locked in while in manual mode. */
  let manualTier: QualityTier = renderer.currentQuality;

  const shell: GameShell = {
    db,
    camera,
    renderer,
    assets,
    audio,
    sim: null,
    startCampaign(countryId, state, view) {
      return startCampaign(countryId, state, view);
    },
    saveSlot(slot) {
      writeSave(slot);
    },
    async loadSlot(slot) {
      // Parse and validate first: a corrupt or missing slot throws here, before
      // any UI state changes, and the caller shows the error and stays on the
      // Load screen.
      const result = loadFromStorage(slot);
      if (result.warnings.length) log.warn(result.warnings.join('; '));
      playtimeSeconds = result.meta?.playtimeSeconds ?? 0;
      const ok = await startCampaign(result.state.playerCountryId, result.state, result.view);
      if (ok) {
        sim?.ctx.events.emit('save:loaded', { slot });
      }
      return ok;
    },
    setLocale(locale: Locale) {
      i18n.setLocale(locale);
    },
    setInputMode(mode) {
      input?.setMode(mode);
    },
    toggleDebug() {
      debug?.toggle();
    },
    get debugEnabled() {
      return debug?.enabled ?? false;
    },
    setQuality(tier) {
      // An explicit tier is a manual choice; adaptive logic must not undo it.
      qualityMode = 'manual';
      manualTier = tier;
      renderer.setQuality(tier);
      applyQualityToEffects();
    },
    setQualityMode(mode) {
      qualityMode = mode;
      if (mode === 'manual') {
        manualTier = renderer.currentQuality;
      }
    },
    get qualityMode() {
      return qualityMode;
    },
    setEffectsEnabled(on) {
      effectsEnabled = on;
      vfx.setEnabled(on);
    },
    get effectsEnabled() {
      return effectsEnabled;
    },
    menuInfo() {
      return buildMenuInfo();
    },
  };

  const ui = new GameUI(root, shell, canvas);

  /**
   * Keep the particle budget in step with the active tier, then re-assert the
   * effects master switch. Order matters: the limit is set first, the enabled
   * flag last, so a quality change can never silently turn effects back on.
   */
  function applyQualityToEffects(): void {
    const tier = renderer.currentQuality;
    vfx.setLimit(tier === 'low' ? 70 : tier === 'medium' ? 150 : 260);
    vfx.setEnabled(effectsEnabled);
  }

  function buildSaveMeta(): SaveMeta | undefined {
    if (!sim) return undefined;
    const country = db!.countries.get(sim.ctx.state.playerCountryId);
    return {
      day: sim.ctx.clock.dayNumber,
      date: sim.ctx.clock.formatDate(),
      countries: Object.keys(sim.ctx.state.countries).length,
      units: sim.ctx.state.units.length,
      countryId: country.id,
      countryNameKey: country.nameKey,
      campaign: t('menu.tagline'),
      playtimeSeconds: Math.round(playtimeSeconds),
    };
  }

  function writeSave(slot: string): void {
    if (!sim) throw new Error('no game running');
    ui.setSaveState('saving');
    try {
      const save = serializeState(
        sim.ctx.state,
        buildSaveMeta(),
        { centerX: camera.centerX, centerY: camera.centerY, zoom: camera.zoom },
      );
      saveToStorage(slot, save);
      lastSaveAt = Date.now();
      ui.setSaveState('saved');
      sim.ctx.events.emit('save:written', { slot });
    } catch (err) {
      ui.setSaveState(null);
      throw err;
    }
  }

  /** Debounced autosave: a burst of orders produces one write, never a tick loop. */
  function requestAutosave(delayMs = 2200): void {
    if (!sim) return;
    window.clearTimeout(autosaveTimer);
    autosaveTimer = window.setTimeout(() => {
      if (!sim) return;
      try {
        writeSave(AUTOSAVE_SLOT);
      } catch (err) {
        log.warn(`autosave failed: ${(err as Error).message}`);
        ui.toast(t('notify.saveFailed', { reason: (err as Error).message }), 'error');
      }
    }, delayMs);
  }

  function buildMenuInfo(): MenuSaveInfo | null {
    const latest = latestSave();
    if (!latest) return null;
    const meta = latest.meta;
    return {
      countryName: meta?.countryNameKey ? t(meta.countryNameKey) : undefined,
      date: meta?.date,
      savedAt: latest.savedAt,
      playtimeSeconds: meta?.playtimeSeconds,
    };
  }

  /**
   * Cancellation + watchdog for campaign start.
   *
   * A load can fail on a decode error, a broken asset or a save whose contents
   * hang a stage. A guarded token lets Back cancel the start and a watchdog
   * fails safely after 30 s, so loading can never deadlock permanently.
   */
  let campaignToken = 0;
  /** Token of the start that currently owns the live simulation. */
  let activeSimToken = 0;

  /** Asset ids the battlefield needs before the first gameplay frame. */
  function essentialAssetIds(): string[] {
    const ids = new Set<string>();
    for (const unit of db!.units.all()) ids.add(unit.visualAssetId);
    for (const building of db!.buildings.all()) ids.add(building.visualAssetId);
    for (const effect of db!.vfx.all()) ids.add(`asset.${effect.id}`);
    return [...ids].filter((id) => assets.has(id));
  }

  /** Tear down a start that was cancelled or timed out mid-way. */
  function abandonStart(token: number): void {
    // A newer start may already own the simulation; never dispose that one.
    if (activeSimToken !== token) return;
    activeSimToken = 0;
    ui.detachSimulation();
    sim?.dispose();
    sim = null;
    shell.sim = null;
    vfx.clear();
  }

  function startCampaign(
    countryId: string,
    providedState?: GameState,
    view?: { centerX: number; centerY: number; zoom: number },
  ): Promise<boolean> {
    return runCampaignStart(countryId, providedState, view);
  }

  async function runCampaignStart(
    countryId: string,
    providedState?: GameState,
    view?: { centerX: number; centerY: number; zoom: number },
  ): Promise<boolean> {
    const token = ++campaignToken;
    const cancelled = (): boolean => token !== campaignToken;
    let watchdog = 0;
    try {
      audio.init();
      // Back during loading cancels the start and returns to the menu.
      ui.showLoading(() => {
        if (token === campaignToken) campaignToken++;
        abandonStart(token);
        ui.showMainMenu();
      });
      // Hard ceiling: no combination of slow decode, huge map or damaged save
      // may leave the player on the loading screen indefinitely.
      watchdog = window.setTimeout(() => {
        if (token !== campaignToken) return;
        campaignToken++;
        abandonStart(token);
        ui.hideLoading();
        ui.showMainMenu();
        ui.toast(t('save.loadTimeout'), 'error', 9000);
        log.warn('campaign start watchdog fired');
      }, 30000);
      ui.setLoadingProgress(1, 0.08);
      await nextFrame();
      if (cancelled()) return false;

      const state = providedState ?? createGameState(db!, { playerCountryId: countryId });
      ui.setLoadingProgress(1, 0.22);
      ui.setLoadingProgress(2, 1);
      sim?.dispose();
      vfx.clear();
      sim = createSimulation(db!, state);
      activeSimToken = token;
      shell.sim = sim;
      ui.setLoadingProgress(4, 0.35);
      ui.attachSimulation(sim);
      audio.attach(sim.ctx);
      vfx.attach(sim.ctx);
      if (debug) debug.root.remove();
      debug = new DebugOverlay(sim.ctx, camera, renderer, (ticks) => {
        sim?.advance(ticks);
        ui.refresh(true);
      });
      document.body.appendChild(debug.root);
      // A fresh DebugOverlay starts disabled; re-assert the saved preference so
      // a Settings debug toggle survives starting or loading a campaign.
      if (shell.debugEnabled !== pendingDebugEnabled) debug.toggle();
      renderer.invalidatePolitical();
      applyQualityToEffects();

      // Load restores the saved camera; a new campaign opens on the capital at
      // a regional zoom.
      if (view) {
        camera.focusWorld(view.centerX, view.centerY, view.zoom);
      } else {
        const country = db!.countries.get(state.playerCountryId);
        const capital = db!.cities.tryGet(country.capitalCityId);
        if (capital) {
          const p = latLonToWorld({ lat: capital.lat, lon: capital.lon });
          camera.focusWorld(p.x, p.y, 0.34);
        }
      }
      resize();
      renderer.invalidateFrame();

      // Bake the visible map in slices; the bar tracks real tile progress.
      await renderer.warmTerrain(sim.ctx, (fraction) => {
        ui.setLoadingProgress(1, 0.22 + fraction * 0.78);
      });
      if (cancelled()) {
        abandonStart(token);
        return false;
      }
      ui.setLoadingProgress(1, 1);

      const needed = essentialAssetIds();
      if (needed.length) {
        let done = 0;
        const total = needed.length;
        await assets.loadIds(needed, 6, () => {
          done++;
          if (done % 3 === 0 || done === total) ui.setLoadingProgress(3, done / total);
        });
      }
      if (cancelled()) {
        abandonStart(token);
        return false;
      }
      ui.setLoadingProgress(3, 1);
      for (const [id, image] of assets.loadedImages()) vfx.registerImage(id, image);

      ui.selection.unitIds = [];
      ui.selection.cityId = null;
      ui.selection.regionId = null;
      ui.refresh(true);
      ui.hideMenu();
      sim.setPaused(false);
      sim.setSpeed(state.clock.speed && state.clock.speed > 0 ? state.clock.speed : 1);
      ui.setLoadingProgress(4, 1);
      await nextFrame();
      if (cancelled()) {
        abandonStart(token);
        return false;
      }
      renderer.invalidateFrame();
      // Let the final loading frame paint before the HUD appears.
      window.setTimeout(() => {
        if (token === campaignToken) ui.hideLoading();
      }, 340);
      audio.playMusic('audio.music.strategic').catch(() => undefined);
      autosaveTimer = window.setTimeout(() => requestAutosave(400), 8000);
      log.info(`campaign started as ${state.playerCountryId} (${state.units.length} units)`);
      return true;
    } catch (err) {
      console.error(err);
      if (token === campaignToken) {
        ui.hideLoading();
        ui.showMainMenu();
        ui.toast(t('notify.loadFailed', { reason: (err as Error).message }), 'error', 9000);
      }
      return false;
    } finally {
      if (watchdog) window.clearTimeout(watchdog);
    }
  }

  /**
   * Desired debug state, applied to each freshly created DebugOverlay. The
   * Settings debug toggle flips the live overlay through shell.toggleDebug and
   * records the intent here so a new campaign reopens with the same state.
   */
  let pendingDebugEnabled = false;
  const baseToggleDebug = shell.toggleDebug;
  shell.toggleDebug = (): void => {
    baseToggleDebug();
    pendingDebugEnabled = shell.debugEnabled;
  };

  input = new InputController(canvas, camera, {
    onTap(info) {
      audio.init();
      ui.tap(info.world, info.screen, info.shift);
    },
    onLongPress(info) {
      ui.tap(info.world, info.screen, false);
    },
    onHover(info) {
      ui.hoverUnit(info?.world ?? { x: 0, y: 0 }, info?.screen ?? null);
    },
    onSelectionBox(start, end, shift) {
      ui.setSelectionBox(start, end, shift);
    },
    onOrder(info) {
      ui.applyOrder(info.world, info.screen);
    },
  });

  function resize(): void {
    const parent = canvas.parentElement;
    if (!parent) return;
    const rect = parent.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    renderer.resize(rect.width, rect.height);
  }

  window.addEventListener('resize', resize);
  window.addEventListener('orientationchange', () => window.setTimeout(resize, 120));
  if (typeof ResizeObserver !== 'undefined') {
    const observer = new ResizeObserver(() => resize());
    if (canvas.parentElement) observer.observe(canvas.parentElement);
  }
  resize();

  window.addEventListener('keydown', (event) => {
    if (!sim) return;
    if (event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement || event.target instanceof HTMLSelectElement) return;
    switch (event.key) {
      case ' ':
        event.preventDefault();
        sim.setPaused(!sim.ctx.clock.paused);
        ui.refresh(true);
        break;
      case '1':
        sim.setPaused(false);
        sim.setSpeed(1);
        ui.refresh(true);
        break;
      case '2':
        sim.setPaused(false);
        sim.setSpeed(2);
        ui.refresh(true);
        break;
      case '3':
        sim.setPaused(false);
        sim.setSpeed(4);
        ui.refresh(true);
        break;
      case '4':
        sim.setPaused(false);
        sim.setSpeed(8);
        ui.refresh(true);
        break;
      case 'Escape':
        ui.openMainMenu();
        break;
      case '`':
      case '~':
        shell.toggleDebug();
        break;
      default:
        break;
    }
  });

  // Android/browser lifecycle: persist before the app is frozen or closed.
  const persistOnPause = (): void => {
    if (!sim) return;
    try {
      window.clearTimeout(autosaveTimer);
      writeSave(AUTOSAVE_SLOT);
    } catch (err) {
      log.warn(`pause save failed: ${(err as Error).message}`);
    }
  };
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      persistOnPause();
    } else if (sim) {
      // Resume the campaign exactly where it was; never bounce to the menu.
      renderer.invalidateFrame();
      ui.hideMenu();
      ui.refresh(true);
    }
  });
  window.addEventListener('pagehide', persistOnPause);
  window.addEventListener('beforeunload', persistOnPause);

  // Periodic autosave (well away from the frame loop).
  window.setInterval(() => {
    if (!sim || sim.ctx.clock.paused) return;
    if (Date.now() - lastSaveAt < 25000) return;
    try {
      writeSave(AUTOSAVE_SLOT);
    } catch (err) {
      log.warn(`periodic autosave failed: ${(err as Error).message}`);
    }
  }, 30000);

  let last = performance.now();
  let accumulator = 0;
  let appliedQuality: QualityTier = renderer.currentQuality;

  function frame(now: number): void {
    const dt = Math.min(0.12, (now - last) / 1000);
    last = now;
    // Simulation ticks are decoupled from the render rate: the game clock is
    // deterministic and only the presentation adapts.
    if (sim && !sim.ctx.clock.paused) {
      playtimeSeconds += dt;
      const speed = sim.ctx.clock.speed || 1;
      accumulator += dt * 8 * speed;
      const ticks = Math.min(40, Math.floor(accumulator));
      accumulator -= ticks;
      if (ticks > 0) sim.advance(ticks);
    }
    if (sim) {
      vfx.update(dt);
      animation.update(sim.ctx, dt);
      renderer.render(sim.ctx, vfx, ui.selection, dt);
      ui.update();
    }
    // In manual mode the player's chosen tier is authoritative: if the renderer's
    // adaptive logic drifted it, pull it straight back. In auto mode the adaptive
    // result stands and we just keep the effect budget in step with it.
    if (qualityMode === 'manual') {
      if (renderer.currentQuality !== manualTier) {
        renderer.setQuality(manualTier);
        appliedQuality = manualTier;
        applyQualityToEffects();
      }
    } else if (renderer.currentQuality !== appliedQuality) {
      appliedQuality = renderer.currentQuality;
      applyQualityToEffects();
    }
    debug?.update(dt);
    requestAnimationFrame(frame);
  }

  // Imported game assets arrive in two passes: essentials before gameplay,
  // everything else in the background so memory and decode cost stay bounded.
  const essentials = essentialAssetIds();
  let loadedEssential = 0;
  const totalEssential = Math.max(1, essentials.length);

  requestAnimationFrame(frame);
  ui.showLoading();
  ui.setLoadingProgress(1, 1);
  ui.setLoadingProgress(2, 1);
  await nextFrame();
  await assets.loadIds(essentials, 6, (id) => {
    loadedEssential++;
    if (loadedEssential % 2 === 0 || loadedEssential === totalEssential) {
      ui.setLoadingProgress(3, loadedEssential / totalEssential);
    }
    const image = assets.image(id);
    if (image) vfx.registerImage(id, image);
  });
  ui.setLoadingProgress(3, 1);
  ui.setLoadingProgress(4, 1);
  await nextFrame();
  ui.hideLoading();
  ui.showMainMenu();

  const deferred = assets.imageIds().filter((id) => !assets.isLoaded(id));
  void assets.loadIds(deferred, 3, (id) => {
    const image = assets.image(id);
    if (image) vfx.registerImage(id, image);
  });

  window.addEventListener(
    'pointerdown',
    () => {
      audio.init();
    },
    { once: true },
  );

  // Developer hooks (debug/inspection only). Settings and Help no longer rely
  // on this object: the shell is injected directly by the caller. It remains
  // available for the render checks and manual debugging.
  const hooks = {
    db,
    ui,
    camera,
    renderer,
    assets,
    get sim() {
      return sim;
    },
    startCampaign,
    saveSlot: shell.saveSlot,
    loadSlot: shell.loadSlot,
    requestAutosave,
    saveInfo: readSaveMeta,
    perf: () => renderer.performance,
  };
  (window as unknown as { aurexis: unknown }).aurexis = hooks;
  log.info(`AUREXIS ready: ${db.units.size} unit definitions, ${db.regions.size} regions, ${db.map.cellCount} map cells`);

  return shell;
}

function errorPanel(title: string, message: string): HTMLElement {
  const div = document.createElement('div');
  div.className = 'fatal-error';
  const heading = document.createElement('h1');
  heading.textContent = title;
  const pre = document.createElement('pre');
  pre.textContent = message;
  div.append(heading, pre);
  return div;
}

// Keep GameState referenced for the public developer API type.
export type { GameState };
