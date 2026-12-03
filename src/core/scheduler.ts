/**
 * Centralized fixed-step scheduler.
 *
 * Rendering runs at display frequency, but simulation systems run on explicit
 * cadences measured in simulation ticks (1 tick = 1 in-game minute). This keeps
 * the economy, diplomacy and strategic AI off the per-minute hot path and lets
 * distant/AI work be throttled.
 */
export interface ScheduledTask<Ctx> {
  name: string;
  /** Run every N ticks. 1 = every tick. */
  interval: number;
  offset: number;
  fn: (ctx: Ctx, tick: number) => void;
  /** Measured cost in ms, exponential moving average (for the debug overlay). */
  costMs: number;
  lastRun: number;
  runs: number;
}

export class Scheduler<Ctx> {
  private tasks: ScheduledTask<Ctx>[] = [];
  private byName = new Map<string, ScheduledTask<Ctx>>();

  add(name: string, interval: number, fn: (ctx: Ctx, tick: number) => void, offset = 0): this {
    if (this.byName.has(name)) throw new Error(`Scheduler: duplicate task "${name}"`);
    const task: ScheduledTask<Ctx> = {
      name,
      interval: Math.max(1, Math.floor(interval)),
      offset: offset % Math.max(1, Math.floor(interval)),
      fn,
      costMs: 0,
      lastRun: -1,
      runs: 0,
    };
    this.tasks.push(task);
    this.byName.set(name, task);
    return this;
  }

  remove(name: string): void {
    const task = this.byName.get(name);
    if (!task) return;
    this.byName.delete(name);
    this.tasks = this.tasks.filter((t) => t !== task);
  }

  run(ctx: Ctx, tick: number): void {
    for (const task of this.tasks) {
      if (tick % task.interval !== task.offset) continue;
      if (task.lastRun === tick) continue;
      task.lastRun = tick;
      const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
      task.fn(ctx, tick);
      const dt = (typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0;
      task.costMs = task.costMs * 0.85 + dt * 0.15;
      task.runs++;
    }
  }

  get stats(): readonly ScheduledTask<Ctx>[] {
    return this.tasks;
  }

  clear(): void {
    this.tasks = [];
    this.byName.clear();
  }
}
