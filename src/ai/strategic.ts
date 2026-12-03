import { clamp } from '../core/util';
import type { GameContext } from '../sim/context';
import { availableTechs } from '../sim/research';
import { canProduceUnit } from '../sim/units';
import { unitPower } from '../sim/combat';
import { isAtWar, relationKey, type AIState } from '../world/state';
import { performDiplomacy } from '../sim/diplomacy';
import { averageSupply } from '../sim/logistics';

/**
 * Strategic AI: priorities, research, force composition, diplomacy and the
 * campaign-level objectives that the operational layer executes.
 */
export function updateStrategicAI(ctx: GameContext): void {
  for (const [countryId, ai] of Object.entries(ctx.state.ai)) {
    if (ai.lastStrategicDay === ctx.clock.dayNumber) continue;
    ai.lastStrategicDay = ctx.clock.dayNumber;

    const country = ctx.state.countries[countryId];
    if (!country) continue;
    const def = ctx.db.countries.get(countryId);
    const ownPower = totalPower(ctx, countryId);
    const threat = assessThreat(ctx, countryId);
    ai.threat = threat;
    const supply = averageSupply(ctx, countryId);

    decideFocus(ai, country.resources.money ?? 0, ownPower, threat, def.aiProfile);

    // Research: pick the highest-value available technology.
    if (!country.researching) {
      const candidates = availableTechs(ctx, countryId)
        .filter((t) => canAffordTech(ctx, countryId, t.cost))
        .sort((a, b) => b.aiWeight - a.aiWeight);
      if (candidates[0]) ai.desiredTechId = candidates[0].id;
    }

    // Force composition: pick a shortlist appropriate to the current focus.
    ai.desiredUnits = chooseDesiredUnits(ctx, countryId, ai, threat);

    updateObjectives(ctx, countryId, ai);
    runDiplomacy(ctx, countryId, ai);
    void supply;
  }
}

function decideFocus(ai: AIState, money: number, power: number, threat: number, profile: string): void {
  if (threat > 25) ai.focus = 'defense';
  else if (money < 3000) ai.focus = 'economy';
  else if (profile === 'aggressive' && threat > 6) ai.focus = 'military';
  else if (power < 30) ai.focus = 'military';
  else if (profile === 'economic') ai.focus = 'economy';
  else ai.focus = 'research';
}

function totalPower(ctx: GameContext, countryId: string): number {
  let power = 0;
  for (const unit of ctx.state.units) {
    if (unit.ownerId !== countryId || unit.status === 'destroyed') continue;
    power += unitPower(ctx, unit);
  }
  return power;
}

function assessThreat(ctx: GameContext, countryId: string): number {
  const state = ctx.state;
  let threat = 0;
  for (const region of Object.values(state.regions)) {
    if (region.controllerId !== countryId) continue;
    const regionIdx = ctx.db.regionIndex.get(region.id);
    if (regionIdx === undefined) continue;
    for (const neighborIdx of ctx.db.regionNeighbors[regionIdx] ?? []) {
      const neighborId = ctx.db.regionOrder[neighborIdx];
      const neighbor = neighborId ? state.regions[neighborId] : undefined;
      if (!neighbor || neighbor.controllerId === countryId) continue;
      if (!isAtWar(state, countryId, neighbor.controllerId)) continue;
      threat += 6;
    }
  }
  for (const enemy of state.units) {
    if (enemy.ownerId === countryId || enemy.status === 'destroyed') continue;
    if (!isAtWar(state, countryId, enemy.ownerId)) continue;
    threat += unitPower(ctx, enemy) * 0.3;
  }
  const ai = state.ai[countryId];
  if (ai) threat += ai.contacts.length * 1.5;
  return clamp(threat, 0, 200);
}

function canAffordTech(ctx: GameContext, countryId: string, cost: Record<string, number>): boolean {
  const country = ctx.state.countries[countryId];
  if (!country) return false;
  for (const [rid, amount] of Object.entries(cost)) {
    if ((country.resources[rid] ?? 0) < amount) return false;
  }
  return true;
}

function chooseDesiredUnits(ctx: GameContext, countryId: string, ai: AIState, threat: number): string[] {
  const country = ctx.state.countries[countryId];
  if (!country) return [];
  const ownCities = Object.values(ctx.state.cities).filter((c) => c.ownerId === countryId).map((c) => c.id);
  if (ownCities.length === 0) return [];
  const def = ctx.db.countries.get(countryId);
  const candidates = ctx.db.units
    .all()
    .filter((unit) => {
      if (!unit.requiresTechs.every((t) => country.techs.includes(t))) return false;
      return ownCities.some((cityId) => canProduceUnit(ctx, cityId, countryId, unit.id).ok);
    })
    .map((unit) => {
      let weight = unit.aiWeight;
      const dom = ctx.db.units.get(unit.id).domain;
      if (ai.focus === 'defense' && dom === 'air') weight *= 1.4;
      if (ai.focus === 'defense' && unit.category === 'airDefense') weight *= 1.8;
      if (ai.focus === 'military' && threat > 20 && dom === 'land') weight *= 1.3;
      if (def.aiProfile === 'aggressive' && dom === 'land') weight *= 1.2;
      // Cost effectiveness.
      const totalCost = Object.values(unit.cost).reduce((a, b) => a + b, 0);
      weight = weight / Math.max(1, totalCost / 3000);
      return { id: unit.id, weight };
    })
    .sort((a, b) => b.weight - a.weight);
  return candidates.slice(0, 4).map((c) => c.id);
}

function updateObjectives(ctx: GameContext, countryId: string, ai: AIState): void {
  const state = ctx.state;
  const objectives: AIState['objectives'] = [];
  const enemyContacts = ai.contacts;

  for (const region of Object.values(state.regions)) {
    if (region.controllerId === countryId) {
      if (region.contested) objectives.push({ regionId: region.id, priority: 90, kind: 'defend' });
      else if (region.supply < 0.25) objectives.push({ regionId: region.id, priority: 20, kind: 'defend' });
      continue;
    }
    if (!isAtWar(state, countryId, region.controllerId)) continue;
    const regionIdx = ctx.db.regionIndex.get(region.id);
    if (regionIdx === undefined) continue;
    const adjacent = (ctx.db.regionNeighbors[regionIdx] ?? []).some((n) => {
      const nid = ctx.db.regionOrder[n];
      return nid ? state.regions[nid]?.controllerId === countryId : false;
    });
    if (adjacent) {
      const value = ctx.db.regions.get(region.id).strategicValue;
      objectives.push({ regionId: region.id, priority: 40 + value * 20, kind: 'attack' });
    }
  }
  // Counter-attack where enemy formations were last seen near our territory.
  for (const contact of enemyContacts) {
    const idx = ctx.db.map.regionIndexAtCell(ctx.db.map.cellIndexOfWorld({ x: contact.x, y: contact.y }));
    const regionId = idx >= 0 ? ctx.db.regionOrder[idx] : undefined;
    if (!regionId) continue;
    const region = state.regions[regionId];
    if (!region || region.controllerId === countryId) continue;
    if (!isAtWar(state, countryId, region.controllerId)) continue;
    objectives.push({ regionId, priority: 70, kind: 'attack' });
  }

  const seen = new Set<string>();
  ai.objectives = objectives
    .sort((a, b) => b.priority - a.priority)
    .filter((o) => {
      if (seen.has(o.regionId)) return false;
      seen.add(o.regionId);
      return true;
    })
    .slice(0, 6);
}

function runDiplomacy(ctx: GameContext, countryId: string, ai: AIState): void {
  const state = ctx.state;
  if (ai.lastDiplomacyDay === ctx.clock.dayNumber) return;
  ai.lastDiplomacyDay = ctx.clock.dayNumber;
  const country = state.countries[countryId];
  if (!country) return;
  const ownPower = totalPower(ctx, countryId);

  for (const otherId of ctx.db.countryOrder) {
    if (otherId === countryId) continue;
    const other = state.countries[otherId];
    if (!other) continue;
    const rel = state.relations[relationKey(countryId, otherId)];
    if (!rel) continue;

    if (rel.status === 'war') {
      const losing = ownPower < totalPower(ctx, otherId) * 0.7;
      if ((country.warWeariness > 55 && losing) || country.warWeariness > 80) {
        performDiplomacy(ctx, countryId, otherId, 'offerPeace');
      }
      continue;
    }

    const bordering = sharesBorder(ctx, countryId, otherId);
    if (
      rel.status === 'neutral' &&
      bordering &&
      ai.aggression > 0.55 &&
      rel.opinion < -15 &&
      ownPower > totalPower(ctx, otherId) * 1.35 &&
      country.warWeariness < 30
    ) {
      const result = performDiplomacy(ctx, countryId, otherId, 'declareWar');
      if (result.ok) {
        ctx.events.emit('ai:objective', { countryId, objective: `war:${otherId}` });
      }
      continue;
    }
    if (rel.opinion > 45 && rel.status === 'neutral') {
      performDiplomacy(ctx, countryId, otherId, 'tradeAgreement');
    }
    if (rel.opinion > 60 && rel.status === 'trade' && ai.aggression < 0.35) {
      performDiplomacy(ctx, countryId, otherId, 'proposeAlliance');
    }
    if ((country.resources.money ?? 0) > 20000 && rel.opinion < 0 && bordering) {
      performDiplomacy(ctx, countryId, otherId, 'gift', { amount: 1500 });
    }
  }
}

function sharesBorder(ctx: GameContext, a: string, b: string): boolean {
  for (const region of Object.values(ctx.state.regions)) {
    if (region.controllerId !== a) continue;
    const idx = ctx.db.regionIndex.get(region.id);
    if (idx === undefined) continue;
    for (const n of ctx.db.regionNeighbors[idx] ?? []) {
      const nid = ctx.db.regionOrder[n];
      if (nid && ctx.state.regions[nid]?.controllerId === b) return true;
    }
  }
  return false;
}
