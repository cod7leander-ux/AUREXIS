import { clamp } from '../core/util';
import type { GameContext } from './context';
import { getRelation, relationKey, type RelationStatus, type RelationState } from '../world/state';

export type DiplomaticAction =
  | 'declareWar'
  | 'offerPeace'
  | 'proposeAlliance'
  | 'breakAlliance'
  | 'imposeSanctions'
  | 'liftSanctions'
  | 'tradeAgreement'
  | 'gift'
  | 'improveRelations';

export interface DiplomacyResult {
  ok: boolean;
  reason?: string;
  status?: RelationStatus;
}

function ensureRelation(a: string, b: string): RelationState {
  return { opinion: 0, status: 'neutral', sinceDay: 0 };
}

export function performDiplomacy(
  ctx: GameContext,
  actorId: string,
  targetId: string,
  action: DiplomaticAction,
  params: { amount?: number } = {},
): DiplomacyResult {
  const state = ctx.state;
  if (actorId === targetId) return { ok: false, reason: 'self' };
  if (!state.countries[actorId] || !state.countries[targetId]) return { ok: false, reason: 'unknown_country' };
  const key = relationKey(actorId, targetId);
  const rel = state.relations[key] ?? (state.relations[key] = ensureRelation(actorId, targetId));
  const actor = state.countries[actorId]!;
  const day = ctx.clock.dayNumber;

  switch (action) {
    case 'declareWar': {
      if (rel.status === 'war') return { ok: false, reason: 'already_at_war' };
      if (rel.status === 'alliance') return { ok: false, reason: 'allied' };
      rel.status = 'war';
      rel.opinion = clamp(rel.opinion - 40, -100, 100);
      rel.sinceDay = day;
      actor.warWeariness = Math.min(actor.warWeariness + 5, 100);
      ctx.events.emit('country:atWar', { a: actorId, b: targetId });
      ctx.events.emit('diplomacy:changed', { a: actorId, b: targetId, status: 'war' });
      return { ok: true, status: 'war' };
    }
    case 'offerPeace': {
      if (rel.status !== 'war') return { ok: false, reason: 'not_at_war' };
      rel.status = 'neutral';
      rel.opinion = clamp(rel.opinion + 8, -100, 100);
      rel.sinceDay = day;
      ctx.events.emit('country:peace', { a: actorId, b: targetId });
      ctx.events.emit('diplomacy:changed', { a: actorId, b: targetId, status: 'neutral' });
      return { ok: true, status: 'neutral' };
    }
    case 'proposeAlliance': {
      if (rel.status === 'war') return { ok: false, reason: 'at_war' };
      if (rel.opinion < 25) return { ok: false, reason: 'low_opinion' };
      rel.status = 'alliance';
      rel.sinceDay = day;
      ctx.events.emit('diplomacy:changed', { a: actorId, b: targetId, status: 'alliance' });
      return { ok: true, status: 'alliance' };
    }
    case 'breakAlliance': {
      if (rel.status !== 'alliance') return { ok: false, reason: 'not_allied' };
      rel.status = 'neutral';
      rel.opinion = clamp(rel.opinion - 20, -100, 100);
      rel.sinceDay = day;
      ctx.events.emit('diplomacy:changed', { a: actorId, b: targetId, status: 'neutral' });
      return { ok: true, status: 'neutral' };
    }
    case 'imposeSanctions': {
      if (rel.status === 'war') return { ok: false, reason: 'at_war' };
      rel.status = 'sanctions';
      rel.opinion = clamp(rel.opinion - 15, -100, 100);
      rel.sinceDay = day;
      ctx.events.emit('diplomacy:changed', { a: actorId, b: targetId, status: 'sanctions' });
      return { ok: true, status: 'sanctions' };
    }
    case 'liftSanctions': {
      if (rel.status !== 'sanctions') return { ok: false, reason: 'no_sanctions' };
      rel.status = 'neutral';
      rel.opinion = clamp(rel.opinion + 5, -100, 100);
      rel.sinceDay = day;
      return { ok: true, status: 'neutral' };
    }
    case 'tradeAgreement': {
      if (rel.status === 'war') return { ok: false, reason: 'at_war' };
      rel.status = 'trade';
      rel.opinion = clamp(rel.opinion + 6, -100, 100);
      rel.sinceDay = day;
      ctx.events.emit('diplomacy:changed', { a: actorId, b: targetId, status: 'trade' });
      return { ok: true, status: 'trade' };
    }
    case 'gift': {
      const amount = params.amount ?? 2500;
      if ((actor.resources.money ?? 0) < amount) return { ok: false, reason: 'insufficient_money' };
      actor.resources.money -= amount;
      rel.opinion = clamp(rel.opinion + Math.min(30, amount / 250), -100, 100);
      return { ok: true, status: rel.status };
    }
    case 'improveRelations': {
      rel.opinion = clamp(rel.opinion + 5, -100, 100);
      return { ok: true, status: rel.status };
    }
    default:
      return { ok: false, reason: 'unknown_action' };
  }
}

/** Daily relation drift and war exhaustion. */
export function updateDiplomacy(ctx: GameContext): void {
  const state = ctx.state;
  for (const [key, rel] of Object.entries(state.relations)) {
    const [a, b] = key.split('|') as [string, string];
    if (!state.countries[a] || !state.countries[b]) continue;
    if (rel.status === 'war') {
      // Casualties drive weariness up; opinion drifts down.
      state.countries[a]!.warWeariness = clamp(state.countries[a]!.warWeariness + 0.35, 0, 100);
      state.countries[b]!.warWeariness = clamp(state.countries[b]!.warWeariness + 0.35, 0, 100);
      rel.opinion = clamp(rel.opinion - 0.5, -100, 100);
    } else if (rel.status === 'alliance') {
      rel.opinion = clamp(rel.opinion + 0.2, -100, 100);
    } else if (rel.status === 'trade') {
      rel.opinion = clamp(rel.opinion + 0.2, -100, 100);
    } else {
      rel.opinion = clamp(rel.opinion + (rel.opinion > 0 ? -0.15 : 0.15), -100, 100);
    }
  }
}

export function relationsOf(ctx: GameContext, countryId: string): Array<{ countryId: string; relation: RelationState }> {
  const out: Array<{ countryId: string; relation: RelationState }> = [];
  for (const other of ctx.db.countryOrder) {
    if (other === countryId) continue;
    out.push({ countryId: other, relation: getRelation(ctx.state, countryId, other) });
  }
  return out.sort((a, b) => b.relation.opinion - a.relation.opinion);
}

export function atWarWith(ctx: GameContext, countryId: string): string[] {
  return ctx.db.countryOrder.filter((other) => other !== countryId && getRelation(ctx.state, countryId, other).status === 'war');
}

export function alliesOf(ctx: GameContext, countryId: string): string[] {
  return ctx.db.countryOrder.filter((other) => other !== countryId && getRelation(ctx.state, countryId, other).status === 'alliance');
}

export function hostile(ctx: GameContext, a: string, b: string): boolean {
  if (a === b) return false;
  return getRelation(ctx.state, a, b).status === 'war';
}
