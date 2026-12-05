import type { GameContext } from '../sim/context';
import { getLogEntries } from '../core/log';
import { averageSupply } from '../sim/logistics';
import type { Camera } from '../render/camera';
import type { Renderer } from '../render/renderer';
import { el } from '../ui/dom';
import { spawnAtCity } from '../sim/units';

/**
 * Developer overlay and tools. Toggle with `~` or the settings panel. Spawning
 * test entities is intentionally developer-only.
 */
export class DebugOverlay {
  readonly root: HTMLElement;
  private lines: HTMLElement;
  private ctx: GameContext;
  private camera: Camera;
  private renderer: Renderer;
  private fps = 0;
  private frameAccumulator = 0;
  private frames = 0;
  private lastUpdate = 0;
  enabled = false;

  private advanceTicks: (ticks: number) => void;

  constructor(ctx: GameContext, camera: Camera, renderer: Renderer, advanceTicks: (ticks: number) => void = () => {}) {
    this.ctx = ctx;
    this.camera = camera;
    this.renderer = renderer;
    this.advanceTicks = advanceTicks;
    this.lines = el('pre', { class: 'debug-lines' });
    this.root = el('div', { class: 'debug-overlay hidden' }, [
      el('div', { class: 'debug-title', text: 'AUREXIS debug (~ to toggle)' }, [
        el('button', { class: 'debug-close', text: '×', on: { click: () => this.setEnabled(false) } }),
      ]),
      this.lines,
    ]);
    this.attachTools();
  }

  private attachTools(): void {
    this.root.appendChild(
      el('div', { class: 'debug-tools' }, [
        el('button', {
          class: 'btn btn-small',
          text: '+ Test MBT',
          on: { click: () => this.spawnTest('unit.mbt') },
        }),
        el('button', {
          class: 'btn btn-small',
          text: '+ Test Fighter',
          on: { click: () => this.spawnTest('unit.fighter') },
        }),
        el('button', {
          class: 'btn btn-small',
          text: '+ 1 day',
          on: { click: () => this.advanceTicks(1440) },
        }),
      ]),
    );
  }

  private spawnTest(defId: string): void {
    const state = this.ctx.state;
    const player = state.playerCountryId;
    const capital = this.ctx.db.countries.get(player).capitalCityId;
    const unit = spawnAtCity(this.ctx.db, state, player, defId, capital);
    if (unit) this.ctx.rebuildIndices();
  }

  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    this.root.classList.toggle('hidden', !enabled);
    if (enabled) this.update(0);
  }

  toggle(): void {
    this.setEnabled(!this.enabled);
  }

  update(dt: number): void {
    if (!this.enabled) return;
    this.frames++;
    this.frameAccumulator += dt;
    const now = performance.now();
    if (now - this.lastUpdate < 400) return;
    if (this.frameAccumulator > 0) this.fps = this.frames / this.frameAccumulator;
    this.frames = 0;
    this.frameAccumulator = 0;
    this.lastUpdate = now;

    const ctx = this.ctx;
    const state = ctx.state;
    const aiRows = Object.entries(state.ai)
      .slice(0, 6)
      .map(
        ([id, ai]) =>
          `${id.replace('country.', '').padEnd(8)} focus=${ai.focus.padEnd(8)} threat=${ai.threat.toFixed(0).padStart(3)} obj=${ai.objectives.length} contacts=${ai.contacts.length}`,
      );
    const schedulerRows = ctx.scheduler.stats
      .map((task) => `${task.name.padEnd(12)} ${task.costMs.toFixed(2)}ms  runs=${task.runs}`)
      .join('\n');
    const logRows = getLogEntries()
      .slice(-6)
      .map((e) => `[${e.level}] ${e.scope}: ${e.msg}`)
      .join('\n');

    const perf = this.renderer.performance;
    const memory = (performance as unknown as { memory?: { usedJSHeapSize: number } }).memory;
    this.lines.textContent = [
      `fps=${this.fps.toFixed(1)}  frame=${perf.frameMs.toFixed(1)}ms  render=${perf.renderMs.toFixed(2)}ms  tick=${ctx.clock.tick}  date=${ctx.clock.format()}  speed=${ctx.clock.speed}x ${ctx.clock.paused ? 'paused' : 'running'}`,
      `terrain=${perf.terrainMs.toFixed(2)}ms fog=${perf.fogMs.toFixed(2)}ms city=${perf.cityMs.toFixed(2)}ms unit=${perf.unitMs.toFixed(2)}ms minimap=${perf.minimapMs.toFixed(2)}ms`,
      `quality=${perf.quality} dpr=${this.renderer.camera.dpr} tiles=${perf.tiles} res=${perf.resolution} pending=${perf.pendingTiles} drawCalls=${perf.drawCalls}`,
      `visible units=${perf.visibleUnits}/${perf.totalUnits} cities=${perf.visibleCities} heap=${memory ? (memory.usedJSHeapSize / 1048576).toFixed(0) + 'MB' : 'n/a'}`,
      `zoom=${this.camera.zoom.toFixed(3)} band=${this.camera.band} cam=${this.camera.centerX.toFixed(0)},${this.camera.centerY.toFixed(0)}`,
      `units=${state.units.length} buildings=${state.buildings.length} cities=${Object.keys(state.cities).length} regions=${Object.keys(state.regions).length}`,
      `player=${state.playerCountryId} supply=${averageSupply(ctx, state.playerCountryId).toFixed(2)} contacts=${state.fog.contacts.length}`,
      `--- scheduler ---`,
      schedulerRows,
      `--- ai ---`,
      aiRows.join('\n'),
      `--- log ---`,
      logRows,
    ].join('\n');
  }
}
