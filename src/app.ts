import { loadDatabase } from './data/database';
import { AssetManager } from './assets/assetRegistry';
import { AudioSystem } from './audio/audio';
import { VfxSystem } from './vfx/vfx';
import { AnimationSystem } from './animation/animation';
import { Camera } from './render/camera';
import { Renderer } from './render/renderer';
import { InputController } from './input/input';
import { GameUI, type GameShell } from './ui/gameUI';
import { DebugOverlay } from './debug/debug';
import { createGameState, type GameState } from './world/state';
import { createSimulation, type Simulation } from './sim/simulation';
import { i18n, type Locale } from './i18n/i18n';
import { latLonToWorld } from './geo/coords';
import { saveToStorage, loadFromStorage, serializeState } from './save/saveGame';
import { createLogger, setLogLevel } from './core/log';

const log = createLogger('app');

/**
 * Application bootstrap: owns the real-time loop, wires input/presentation to
 * the deterministic simulation, and exposes developer hooks on window.aurexis.
 */
export async function bootstrap(root: HTMLElement): Promise<void> {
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
  const vfx = new VfxSystem(db.vfx.all());
  const animation = new AnimationSystem();
  let sim: Simulation | null = null;
  let debug: DebugOverlay | null = null;
  let input: InputController | null = null;

  const shell: GameShell = {
    db,
    camera,
    renderer,
    assets,
    audio,
    sim: null,
    startCampaign(countryId, state) {
      startCampaign(countryId, state);
    },
    saveSlot(slot) {
      if (!sim) throw new Error('no game running');
      const save = serializeState(
        sim.ctx.state,
        {
          day: sim.ctx.clock.dayNumber,
          date: sim.ctx.clock.formatDate(),
          countries: Object.keys(sim.ctx.state.countries).length,
          units: sim.ctx.state.units.length,
        },
        { centerX: camera.centerX, centerY: camera.centerY, zoom: camera.zoom },
      );
      saveToStorage(slot, save);
      sim.ctx.events.emit('save:written', { slot });
    },
    loadSlot(slot) {
      const result = loadFromStorage(slot);
      if (result.warnings.length) log.warn(result.warnings.join('; '));
      startCampaign(result.state.playerCountryId, result.state);
      if (result.view) camera.focusWorld(result.view.centerX, result.view.centerY, result.view.zoom);
      sim?.ctx.events.emit('save:loaded', { slot });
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
  };

  const ui = new GameUI(root, shell, canvas);

  function startCampaign(countryId: string, providedState?: GameState): void {
    try {
      audio.init();
      const state = providedState ?? createGameState(db!, { playerCountryId: countryId });
      sim?.dispose();
      vfx.clear();
      sim = createSimulation(db!, state);
      sim.setPaused(true);
      shell.sim = sim;
      ui.attachSimulation(sim);
      audio.attach(sim.ctx);
      vfx.attach(sim.ctx);
      if (debug) debug.root.remove();
      debug = new DebugOverlay(sim.ctx, camera, renderer, (ticks) => {
        sim?.advance(ticks);
        ui.refresh(true);
      });
      document.body.appendChild(debug.root);
      renderer.invalidatePolitical();

      // Focus the player's capital at a regional zoom.
      const country = db!.countries.get(state.playerCountryId);
      const capital = db!.cities.tryGet(country.capitalCityId);
      if (capital) {
        const p = latLonToWorld({ lat: capital.lat, lon: capital.lon });
        camera.focusWorld(p.x, p.y, 0.32);
      }
      resize();
      ui.refresh(true);
      audio.playMusic('audio.music.strategic').catch(() => undefined);
      log.info(`campaign started as ${state.playerCountryId} (${state.units.length} units)`);
    } catch (err) {
      console.error(err);
      ui.toast(`Failed to start campaign: ${(err as Error).message}`, 'error', 8000);
    }
  }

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

  let last = performance.now();
  let accumulator = 0;
  let started = false;

  function frame(now: number): void {
    const dt = Math.min(0.12, (now - last) / 1000);
    last = now;
    if (sim && !sim.ctx.clock.paused) {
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
    debug?.update(dt);
    requestAnimationFrame(frame);
  }

  // Load dev assets in the background; missing art falls back procedurally.
  void assets.loadAll().then((report) => {
    if (report.missing.length) {
      log.info(`${report.missing.length} assets use development fallbacks (${report.loaded} loaded)`);
    }
    for (const [id, image] of assets.loadedImages()) vfx.registerImage(id, image);
  });

  window.addEventListener(
    'pointerdown',
    () => {
      audio.init();
      if (!started) {
        started = true;
        audio.playMusic('audio.music.strategic').catch(() => undefined);
      }
    },
    { once: true },
  );

  requestAnimationFrame(frame);
  ui.openCountrySelect();

  // Developer hooks.
  (window as unknown as { aurexis: unknown }).aurexis = {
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
  };

  log.info(`AUREXIS ready: ${db.units.size} unit definitions, ${db.regions.size} regions, ${db.map.cellCount} map cells`);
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
