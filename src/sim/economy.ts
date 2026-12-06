import { clamp } from '../core/util';
import type { GameContext } from './context';
import type { Amounts } from '../data/schema';
import type { CountryState } from '../world/state';

/** Resource helpers shared by production, research, logistics and events. */

export function canAfford(country: CountryState, cost: Amounts): boolean {
  for (const [rid, amount] of Object.entries(cost)) {
    if (amount <= 0) continue;
    if ((country.resources[rid] ?? 0) < amount) return false;
  }
  return true;
}

export function spend(country: CountryState, cost: Amounts): void {
  for (const [rid, amount] of Object.entries(cost)) {
    if (amount <= 0) continue;
    country.resources[rid] = Math.max(0, (country.resources[rid] ?? 0) - amount);
  }
}

export function refund(country: CountryState, cost: Amounts, ratio = 1): void {
  for (const [rid, amount] of Object.entries(cost)) {
    if (amount <= 0) continue;
    country.resources[rid] = (country.resources[rid] ?? 0) + amount * ratio;
  }
}

export function addResource(ctx: GameContext, countryId: string, resource: string, amount: number): void {
  const country = ctx.state.countries[countryId];
  if (!country) return;
  country.resources[resource] = (country.resources[resource] ?? 0) + amount;
}

/** Recompute technology/building modifiers for one country. */
export function recomputeModifiers(ctx: GameContext, countryId: string): void {
  const country = ctx.state.countries[countryId];
  if (!country) return;
  const mods = {
    combat: 0,
    airCombat: 0,
    groundCombat: 0,
    navalCombat: 0,
    detection: 0,
    logistics: 0,
    economy: 0,
    research: 0,
    production: 0,
  };
  for (const techId of country.techs) {
    const tech = ctx.db.techs.tryGet(techId);
    if (!tech) continue;
    for (const [key, value] of Object.entries(tech.effects)) {
      if (typeof value === 'number' && key in mods) {
        (mods as Record<string, number>)[key] += value;
      }
    }
  }
  // Research labs accelerate research; industrial plants accelerate production.
  let labs = 0;
  let plants = 0;
  for (const b of ctx.state.buildings) {
    if (!b.active || b.ownerId !== countryId) continue;
    const def = ctx.db.buildings.tryGet(b.defId);
    if (!def) continue;
    if (def.researchBonus) labs += def.researchBonus;
    if (def.category === 'industrial') plants++;
  }
  mods.research += labs;
  mods.production += plants * 0.04;
  country.modifiers = mods;
}

export interface EconomyReport {
  countryId: string;
  income: number;
  expenses: number;
  net: number;
  byResource: Record<string, number>;
}

/**
 * Fallback tax coefficient, used only when the content config is missing or
 * non-finite. Mirrors the historical hardcoded value so a damaged config can
 * never silently zero out every economy in the world.
 */
const DEFAULT_TAX_BASE_MULTIPLIER = 25;

/** Daily economy tick: taxes, resource production/consumption, upkeep. */
export function updateEconomy(ctx: GameContext): EconomyReport[] {
  const state = ctx.state;
  const reports: EconomyReport[] = [];

  // Single live tuning value for the whole pass. Previously this was read and
  // then ignored while the formula used a literal 25, so the config knob did
  // nothing at all.
  const configured = ctx.db.config.tuning.taxBaseMultiplier;
  const taxMultiplier =
    typeof configured === 'number' && Number.isFinite(configured) && configured > 0
      ? configured
      : DEFAULT_TAX_BASE_MULTIPLIER;

  for (const country of Object.values(state.countries)) {
    const def = ctx.db.countries.get(country.id);
    let taxBase = 0;
    let buildingIncome = 0;
    const resourceDelta: Record<string, number> = {};

    for (const city of Object.values(state.cities)) {
      if (city.ownerId !== country.id) continue;
      taxBase += (city.population / 1_000_000) * city.economy;
    }
    for (const b of state.buildings) {
      if (!b.active || b.ownerId !== country.id) continue;
      const bdef = ctx.db.buildings.tryGet(b.defId);
      if (!bdef) continue;
      buildingIncome += bdef.income;
      for (const [rid, amount] of Object.entries(bdef.production)) {
        resourceDelta[rid] = (resourceDelta[rid] ?? 0) + amount;
      }
    }
    for (const region of Object.values(state.regions)) {
      if (region.controllerId !== country.id) continue;
      const rdef = ctx.db.regions.get(region.id);
      for (const [rid, amount] of Object.entries(rdef.resources)) {
        resourceDelta[rid] = (resourceDelta[rid] ?? 0) + amount;
      }
    }

    const stabilityFactor = 0.7 + (country.stability / 100) * 0.3;
    const income = Math.round(
      (taxBase * taxMultiplier + buildingIncome) *
        (1 + country.modifiers.economy) *
        def.taxRate *
        stabilityFactor,
    );

    let upkeep = 0;
    for (const unit of state.units) {
      if (unit.ownerId !== country.id || unit.status === 'destroyed') continue;
      upkeep += ctx.db.units.get(unit.defId).maintenance;
    }
    for (const b of state.buildings) {
      if (!b.active || b.ownerId !== country.id) continue;
      upkeep += ctx.db.buildings.get(b.defId).upkeep;
    }
    const expenses = Math.round(upkeep);

    for (const [rid, amount] of Object.entries(resourceDelta)) {
      if (rid === 'money') continue;
      country.resources[rid] = Math.max(0, (country.resources[rid] ?? 0) + amount);
    }
    country.resources.money = (country.resources.money ?? 0) + income - expenses;

    if (country.resources.money < 0) {
      country.bankruptDays++;
      country.stability = clamp(country.stability - 1.5, 0, 100);
      country.resources.money = 0;
      ctx.events.emit('country:bankrupt', { countryId: country.id });
      ctx.events.emit('ui:notify', {
        textKey: 'notify.bankrupt',
        params: { country: def.nameKey },
        level: 'warn',
      });
      for (const unit of state.units) {
        if (unit.ownerId !== country.id) continue;
        unit.readiness = clamp(unit.readiness - 0.03, 0.05, 1);
        unit.morale = clamp(unit.morale - 2, 0, 100);
      }
    } else {
      country.bankruptDays = 0;
    }

    // Stability drift toward 60, biased by war weariness.
    const atWar = Object.entries(state.relations).some(
      ([key, rel]) => rel.status === 'war' && key.split('|').includes(country.id),
    );
    country.warWeariness = clamp(country.warWeariness + (atWar ? 0.6 : -0.8), 0, 100);
    const targetStability = 60 - country.warWeariness * 0.35;
    country.stability = clamp(country.stability + (targetStability - country.stability) * 0.02, 0, 100);
    country.dailyIncome = income;
    country.dailyExpenses = expenses;
    country.lastDayTick = state.clock.tick;

    reports.push({
      countryId: country.id,
      income,
      expenses,
      net: income - expenses,
      byResource: resourceDelta,
    });

  }
  return reports;
}

/** Show a country's resources in canonical order. */
export function resourceRows(ctx: GameContext, countryId: string): Array<{ id: string; nameKey: string; amount: number }> {
  const country = ctx.state.countries[countryId];
  if (!country) return [];
  return ctx.db.resources.all().map((r) => ({
    id: r.id,
    nameKey: r.nameKey,
    amount: country.resources[r.id] ?? 0,
  }));
}
