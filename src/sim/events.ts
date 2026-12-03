import { clamp } from '../core/util';
import type { GameContext } from './context';
import type { EventDef, EventEffect } from '../data/schema';
import { addResource } from './economy';
import { getRelation, relationKey } from '../world/state';
import { spawnAtCity } from './units';

/** Data-driven world events with conditions, cooldowns and generic effects. */

const MAX_DAILY_EVENTS = 1;

export function eligibleEvents(ctx: GameContext): EventDef[] {
  const state = ctx.state;
  const day = ctx.clock.dayNumber;
  const anyWar = Object.values(state.relations).some((r) => r.status === 'war');
  const playerAtWar = ctx.db.countryOrder.some((id) => {
    if (id === state.playerCountryId) return false;
    return getRelation(state, state.playerCountryId, id).status === 'war';
  });
  return ctx.db.events.all().filter((event) => {
    if (event.minDay !== undefined && day < event.minDay) return false;
    if (event.requiresWar && !anyWar) return false;
    if (event.requiresPeace && playerAtWar) return false;
    const last = state.eventState.lastFiredDay[event.id];
    if (last !== undefined && day - last < event.cooldownDays) return false;
    if (event.once && state.eventState.firedOnce.includes(event.id)) return false;
    return true;
  });
}

export function updateEvents(ctx: GameContext): void {
  const state = ctx.state;
  const day = ctx.clock.dayNumber;
  const eligible = eligibleEvents(ctx);
  if (eligible.length === 0) return;
  const chance = 0.35;
  if (!ctx.rng.chance(chance)) return;

  for (let i = 0; i < MAX_DAILY_EVENTS; i++) {
    const pick = ctx.rng.weighted(eligible, (e) => e.weight);
    if (!pick) return;
    fireEvent(ctx, pick);
    eligible.splice(eligible.indexOf(pick), 1);
    if (eligible.length === 0) break;
  }
  void day;
}

export function fireEvent(ctx: GameContext, event: EventDef): void {
  const state = ctx.state;
  const playerId = state.playerCountryId;
  ctx.events.emit('event:world', {
    eventId: event.id,
    titleKey: event.titleKey,
    bodyKey: event.bodyKey,
    params: {},
  });

  for (const effect of event.effects) {
    applyEffect(ctx, event, effect, playerId);
  }
  state.eventState.lastFiredDay[event.id] = ctx.clock.dayNumber;
  if (event.once) state.eventState.firedOnce.push(event.id);
  state.eventState.log.push({ tick: state.clock.tick, eventId: event.id, titleKey: event.titleKey });
  if (state.eventState.log.length > 60) state.eventState.log.shift();
}

function resolveTargets(ctx: GameContext, target: string | undefined, playerId: string): string[] {
  const ids = ctx.db.countryOrder;
  if (!target || target === '*') return [...ids];
  if (target === 'player') return [playerId];
  if (target === 'randomPair') {
    if (ids.length < 2) return [];
    const a = ctx.rng.pick(ids);
    let b = ctx.rng.pick(ids);
    let guard = 0;
    while (b === a && guard++ < 20) b = ctx.rng.pick(ids);
    return [a, b];
  }
  if (target === 'atWar') {
    const wars = Object.entries(ctx.state.relations).filter(([, r]) => r.status === 'war');
    if (wars.length === 0) return [];
    return wars[ctx.rng.int(0, wars.length - 1)]![0].split('|');
  }
  return ctx.state.countries[target] ? [target] : [];
}

function applyEffect(ctx: GameContext, event: EventDef, effect: EventEffect, playerId: string): void {
  const state = ctx.state;
  const targets = resolveTargets(ctx, effect.target, playerId);
  switch (effect.type) {
    case 'resource': {
      if (!effect.resource || effect.amount === undefined) return;
      for (const target of targets) addResource(ctx, target, effect.resource, effect.amount);
      break;
    }
    case 'stability': {
      for (const target of targets) {
        const country = state.countries[target];
        if (country) country.stability = clamp(country.stability + (effect.amount ?? 0), 0, 100);
      }
      break;
    }
    case 'morale': {
      for (const unit of state.units) {
        if (targets.length > 0 && !targets.includes(unit.ownerId)) continue;
        unit.morale = clamp(unit.morale + (effect.amount ?? 0), 0, 100);
      }
      break;
    }
    case 'relation': {
      if (targets.length < 2) return;
      const [a, b] = targets;
      if (!a || !b) return;
      const rel = state.relations[relationKey(a, b)];
      if (rel) rel.opinion = clamp(rel.opinion + (effect.relationDelta ?? 0), -100, 100);
      break;
    }
    case 'spawn': {
      if (!effect.unitDefId) return;
      const count = effect.count ?? 1;
      for (const target of targets) {
        const country = ctx.db.countries.get(target);
        const capital = country.capitalCityId;
        for (let i = 0; i < count; i++) spawnAtCity(ctx.db, state, target, effect.unitDefId, capital);
      }
      break;
    }
    case 'notification': {
      if (!targets.includes(playerId)) return;
      ctx.events.emit('ui:notify', {
        textKey: effect.textKey ?? event.bodyKey,
        params: { event: event.titleKey },
        level: 'info',
      });
      break;
    }
    default:
      break;
  }
}
