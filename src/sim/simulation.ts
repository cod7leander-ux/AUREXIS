import { MINUTES_PER_DAY } from '../core/time';
import type { GameDatabase } from '../data/database';
import type { GameState } from '../world/state';
import { createContext, type GameContext } from './context';
import { updateMovement } from './movement';
import { updateCombat } from './combat';
import { updateCapture } from './capture';
import { updateSensors } from './sensors';
import { updateWarehouse } from './warehouse';
import { updateLogistics } from './logistics';
import { updateProduction } from './production';
import { updateResearch } from './research';
import { updateEconomy, recomputeModifiers } from './economy';
import { updateWeather } from './weather';
import { updateEvents } from './events';
import { updateDiplomacy } from './diplomacy';
import { seedAllCommanders, updateCommanders } from './commander';
import { registerAI } from '../ai';
import type { GameSpeed } from '../core/time';

/**
 * Simulation orchestration. All systems are registered with explicit cadences:
 * movement/combat every minute, capture/sensors every 15, logistics/production/
 * research hourly, economy/weather/events/diplomacy daily, AI on its own layers.
 */
export interface Simulation {
  ctx: GameContext;
  /** Advance N ticks immediately regardless of pause (tests, fast-forward). */
  advance(ticks: number): void;
  /** One tick (called by the real-time loop when unpaused). */
  tick(): void;
  setSpeed(speed: GameSpeed): void;
  setPaused(paused: boolean): void;
  readonly paused: boolean;
  dispose(): void;
}

export function createSimulation(db: GameDatabase, state: GameState): Simulation {
  const ctx = createContext(db, state);
  let lastDay = -1;
  let lastMonth = -1;

  for (const countryId of db.countryOrder) recomputeModifiers(ctx, countryId);

  ctx.scheduler.add('movement', 1, (c) => updateMovement(c));
  ctx.scheduler.add('combat', 1, (c) => updateCombat(c));
  ctx.scheduler.add('capture', 15, (c) => updateCapture(c));
  ctx.scheduler.add('sensors', 15, (c) => updateSensors(c));
  ctx.scheduler.add('warehouse', 60, (c) => updateWarehouse(c));
  ctx.scheduler.add('commanders', 60, (c) => updateCommanders(c));
  ctx.scheduler.add('logistics', 60, (c) => updateLogistics(c));
  ctx.scheduler.add('production', 60, (c) => updateProduction(c));
  ctx.scheduler.add('research', 60, (c) => updateResearch(c));
  ctx.scheduler.add('economy', 1440, (c) => updateEconomy(c));
  ctx.scheduler.add('weather', 1440, (c) => updateWeather(c), 1);
  ctx.scheduler.add('events', 1440, (c) => updateEvents(c), 2);
  ctx.scheduler.add('diplomacy', 1440, (c) => updateDiplomacy(c), 3);
  registerAI(ctx);

  // Prime derived state so the first frame already shows supply, depot capacity,
  // contacts and weather. Officers are seeded once; loaded rosters are kept.
  seedAllCommanders(ctx);
  updateWeather(ctx);
  updateWarehouse(ctx);
  updateLogistics(ctx);
  updateSensors(ctx);

  const sim: Simulation = {
    ctx,
    get paused() {
      return ctx.clock.paused;
    },
    advance(ticks: number) {
      for (let i = 0; i < ticks; i++) sim.tick();
    },
    tick() {
      ctx.clock.advance();
      ctx.state.clock.tick = ctx.clock.tick;
      ctx.state.clock.totalMinutes = ctx.clock.totalMinutes;
      const tick = ctx.clock.tick;

      ctx.scheduler.run(ctx, tick);

      const day = Math.floor(ctx.clock.totalMinutes / MINUTES_PER_DAY);
      if (day !== lastDay) {
        lastDay = day;
        if (ctx.state.playerCountryId) {
          ctx.events.emit('sim:day', { day, date: ctx.clock.formatDate() });
        }
      }
      const month = ctx.clock.date.year * 12 + ctx.clock.date.month;
      if (month !== lastMonth) {
        lastMonth = month;
        ctx.events.emit('sim:month', { month: ctx.clock.date.month, date: ctx.clock.formatDate() });
      }
      if (tick % 60 === 0) {
        ctx.events.emit('sim:tick', { tick, date: ctx.clock.format() });
      }
    },
    setSpeed(speed: GameSpeed) {
      ctx.clock.setSpeed(speed);
      ctx.events.emit('sim:speed', { speed });
    },
    setPaused(paused: boolean) {
      ctx.clock.paused = paused;
      if (paused) ctx.clock.speed = 0;
      else if (ctx.clock.speed === 0) ctx.clock.speed = 1;
      ctx.events.emit('sim:paused', { paused: ctx.clock.paused });
    },
    dispose() {
      ctx.scheduler.clear();
      ctx.events.clear();
    },
  };
  return sim;
}
