import { Emitter } from '../core/events';
import type { GameEvents } from '../core/gameEvents';
import { Rng } from '../core/rng';
import { Scheduler } from '../core/scheduler';
import { SimClock } from '../core/time';
import { createLogger, type Logger } from '../core/log';
import type { GameDatabase } from '../data/database';
import type { GameState, UnitState } from '../world/state';

/**
 * Shared, mutable simulation context. Systems receive this and never reach for
 * globals. Rebuilt whenever a save is loaded so all derived indices are fresh.
 */
export interface GameContext {
  db: GameDatabase;
  state: GameState;
  clock: SimClock;
  rng: Rng;
  events: Emitter<GameEvents>;
  scheduler: Scheduler<GameContext>;
  log: Logger;
  unitIndex: Map<number, UnitState>;
  /** Cached land/sea/air unit lists, rebuilt when units change. */
  rebuildIndices(): void;
  /** Replace state (save load / new game) and rebuild all derived internals. */
  setState(state: GameState): void;
}

export function createContext(db: GameDatabase, state: GameState): GameContext {
  const log = createLogger('sim');
  const events = new Emitter<GameEvents>();
  const start = db.config.startDate;
  const clock = new SimClock(start.year, start.month, start.day);
  if (state.clock) clock.load(state.clock);
  const rng = Rng.restore(state.rng, state.seed);
  const scheduler = new Scheduler<GameContext>();

  const ctx: GameContext = {
    db,
    state,
    clock,
    rng,
    events,
    scheduler,
    log,
    unitIndex: new Map(),
    rebuildIndices() {
      ctx.unitIndex.clear();
      for (const u of ctx.state.units) {
        if (u.status === 'destroyed') continue;
        ctx.unitIndex.set(u.id, u);
      }
    },
    setState(next) {
      ctx.state = next;
      clock.load(next.clock);
      const restored = Rng.restore(next.rng, next.seed);
      (rng as unknown as { s: number }).s = (restored.save().s as number) >>> 0;
      ctx.rebuildIndices();
    },
  };
  ctx.rebuildIndices();
  return ctx;
}

/** Sync the live rng/clock back into serializable state before saving. */
export function syncContextToState(ctx: GameContext): void {
  ctx.state.clock = ctx.clock.save();
  ctx.state.rng = ctx.rng.save();
}
