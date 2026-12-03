import { clamp } from '../core/util';
import { latLonToWorld } from '../geo/coords';
import type { GameContext } from './context';
import type { WeatherState } from '../world/state';

/**
 * Daily weather per region. Phase 1 models temperature, precipitation,
 * visibility and wind generically; effects are consumed by sensors, air
 * operations and combat (all read the same WeatherState).
 */
export function updateWeather(ctx: GameContext): void {
  const state = ctx.state;
  const date = ctx.clock.date;
  const day = ctx.clock.dayNumber;
  // Rough northern-hemisphere summer peak (July).
  const seasonal = Math.cos(((date.month - 7) / 12) * Math.PI * 2);

  for (const def of ctx.db.regions.all()) {
    const existing = state.weather[def.id];
    if (existing && existing.lastDay === day) continue;
    const latFactor = Math.abs(def.anchor.lat) / 90;
    const baseTemp = 32 - latFactor * 55 + seasonal * (def.anchor.lat >= 0 ? 10 : -10);
    const temp = Math.round(baseTemp + ctx.rng.range(-4, 4));
    const roll = ctx.rng.next();
    let condition: WeatherState['condition'] = 'clear';
    let precipitation = 0;
    let visibility = 1;
    let wind = Math.round(ctx.rng.range(2, 22));

    const stormy = ctx.rng.chance(0.12 + latFactor * 0.1);
    if (stormy) {
      condition = temp < 1 ? 'snow' : 'storm';
      precipitation = 0.8;
      visibility = 0.45;
      wind += 15;
    } else if (roll < 0.18) {
      condition = temp < 1 ? 'snow' : 'rain';
      precipitation = 0.5;
      visibility = 0.75;
    } else if (roll < 0.28) {
      condition = 'fog';
      precipitation = 0.1;
      visibility = 0.55;
    }

    state.weather[def.id] = {
      regionId: def.id,
      temperature: temp,
      precipitation,
      visibility: clamp(visibility, 0.2, 1),
      condition,
      wind,
      lastDay: day,
    };
  }
}

export function weatherAt(ctx: GameContext, regionId: string | null): WeatherState | null {
  if (!regionId) return null;
  return ctx.state.weather[regionId] ?? null;
}

export function weatherAtWorld(ctx: GameContext, x: number, y: number): WeatherState | null {
  const idx = ctx.db.map.regionIndexAtCell(ctx.db.map.cellIndexOfWorld({ x, y }));
  if (idx < 0) return null;
  if (idx >= ctx.db.regionOrder.length) return null;
  return ctx.state.weather[ctx.db.regionOrder[idx]!] ?? null;
}
