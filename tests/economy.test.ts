import { afterEach, describe, expect, it } from 'vitest';
import { newGame, testDb } from './helpers';
import { canAfford, spend, updateEconomy } from '../src/sim/economy';
import { enqueueProduction, updateProduction } from '../src/sim/production';

describe('economy and production', () => {
  it('applies daily income and upkeep', () => {
    const { state, sim } = newGame();
    const country = state.countries['country.usa']!;
    country.resources.money = 50000;
    const before = country.resources.money;
    sim.advance(1440);
    expect(country.dailyIncome).toBeGreaterThan(0);
    expect(country.resources.money).not.toBe(before);
  });

  it('produces regional resources from buildings', () => {
    const { state, sim } = newGame();
    const fuelBefore = state.countries['country.usa']!.resources.fuel ?? 0;
    sim.advance(1440);
    expect(state.countries['country.usa']!.resources.fuel).not.toBe(fuelBefore);
  });

  it('enforces and spends resource costs', () => {
    const { state } = newGame();
    const country = state.countries['country.usa']!;
    country.resources.money = 100;
    expect(canAfford(country, { money: 500 })).toBe(false);
    expect(canAfford(country, { money: 50 })).toBe(true);
    spend(country, { money: 50 });
    expect(country.resources.money).toBe(50);
  });

  it('builds a tank through a factory queue', () => {
    const { db, state, sim } = newGame();
    const country = state.countries['country.usa']!;
    country.resources = Object.fromEntries(Object.keys(country.resources).map((k) => [k, 100000]));
    const before = state.units.filter((u) => u.ownerId === 'country.usa').length;
    const city = Object.values(state.cities).find((c) => c.ownerId === 'country.usa' && c.id === 'city.denver')!;
    const result = enqueueProduction(sim.ctx, city.id, 'unit', 'unit.mbt');
    expect(result.ok, result.reason).toBe(true);
    expect(state.production.length).toBe(1);
    sim.advance(60 * 60); // 60 hours
    expect(state.units.filter((u) => u.ownerId === 'country.usa').length).toBeGreaterThan(before);
    expect(state.stats.unitsBuilt).toBeGreaterThanOrEqual(1);
    expect(db.units.has('unit.mbt')).toBe(true);
  });

  it('refuses production without a suitable facility', () => {
    const { state, sim } = newGame();
    const city = Object.values(state.cities).find((c) => c.ownerId === 'country.usa' && c.id === 'city.denver')!;
    expect(enqueueProduction(sim.ctx, city.id, 'unit', 'unit.destroyer').ok).toBe(false);
  });

  it('pays nothing and queues nothing when unaffordable', () => {
    const { state, sim } = newGame();
    const country = state.countries['country.usa']!;
    country.resources.money = 0;
    country.resources.industry = 0;
    const city = Object.values(state.cities).find((c) => c.ownerId === 'country.usa' && c.id === 'city.denver')!;
    const result = enqueueProduction(sim.ctx, city.id, 'unit', 'unit.mbt');
    expect(result.ok).toBe(false);
    expect(state.production.length).toBe(0);
  });

  it('advances production only when simulated', () => {
    const { state, sim } = newGame();
    const country = state.countries['country.usa']!;
    country.resources = Object.fromEntries(Object.keys(country.resources).map((k) => [k, 100000]));
    const city = Object.values(state.cities).find((c) => c.ownerId === 'country.usa' && c.id === 'city.denver')!;
    enqueueProduction(sim.ctx, city.id, 'unit', 'unit.apc');
    updateProduction(sim.ctx);
    const entry = state.production[0];
    expect(entry).toBeDefined();
    expect(entry!.remainingHours).toBeGreaterThan(0);
  });
});

/**
 * tuning.taxBaseMultiplier used to be dead config: updateEconomy() read it and
 * then multiplied the tax base by a hardcoded 25, so editing the value had no
 * effect at all. These tests lock the knob to real behaviour.
 */
describe('tax base multiplier tuning', () => {
  const db = testDb();
  const original = db.config.tuning.taxBaseMultiplier;

  afterEach(() => {
    db.config.tuning.taxBaseMultiplier = original;
  });

  function incomeWithMultiplier(multiplier: number): number {
    db.config.tuning.taxBaseMultiplier = multiplier;
    const { sim } = newGame('country.usa', db);
    const report = updateEconomy(sim.ctx).find((r) => r.countryId === 'country.usa');
    expect(report).toBeDefined();
    return report!.income;
  }

  it('raises daily income when the coefficient is raised', () => {
    const low = incomeWithMultiplier(25);
    const high = incomeWithMultiplier(50);
    expect(low).toBeGreaterThan(0);
    expect(high).toBeGreaterThan(low);
  });

  it('falls back to the historical coefficient on a damaged value', () => {
    const normal = incomeWithMultiplier(25);
    const broken = incomeWithMultiplier(0);
    // A zero/invalid config must not silently zero out every economy.
    expect(broken).toBe(normal);
  });
});
