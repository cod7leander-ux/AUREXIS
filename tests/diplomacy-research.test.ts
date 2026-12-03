import { describe, expect, it } from 'vitest';
import { newGame } from './helpers';
import { performDiplomacy, relationsOf } from '../src/sim/diplomacy';
import { cancelResearch, startResearch } from '../src/sim/research';
import { getRelation, relationKey } from '../src/world/state';

describe('diplomacy', () => {
  it('declares war and returns to peace', () => {
    const { sim } = newGame();
    const war = performDiplomacy(sim.ctx, 'country.usa', 'country.russia', 'declareWar');
    expect(war.ok).toBe(true);
    expect(getRelation(sim.ctx.state, 'country.usa', 'country.russia').status).toBe('war');
    expect(performDiplomacy(sim.ctx, 'country.usa', 'country.russia', 'offerPeace').ok).toBe(true);
    expect(getRelation(sim.ctx.state, 'country.usa', 'country.russia').status).toBe('neutral');
  });

  it('requires positive opinion for an alliance', () => {
    const { sim } = newGame();
    expect(performDiplomacy(sim.ctx, 'country.usa', 'country.uk', 'proposeAlliance').ok).toBe(false);
    sim.ctx.state.relations[relationKey('country.usa', 'country.uk')]!.opinion = 40;
    expect(performDiplomacy(sim.ctx, 'country.usa', 'country.uk', 'proposeAlliance').ok).toBe(true);
    expect(getRelation(sim.ctx.state, 'country.usa', 'country.uk').status).toBe('alliance');
  });

  it('applies and lifts sanctions', () => {
    const { sim } = newGame();
    expect(performDiplomacy(sim.ctx, 'country.usa', 'country.china', 'imposeSanctions').ok).toBe(true);
    expect(getRelation(sim.ctx.state, 'country.usa', 'country.china').status).toBe('sanctions');
    expect(performDiplomacy(sim.ctx, 'country.usa', 'country.china', 'liftSanctions').ok).toBe(true);
  });

  it('gifts money and improves opinion', () => {
    const { state, sim } = newGame();
    const country = state.countries['country.usa']!;
    country.resources.money = 20000;
    const rel = getRelation(state, 'country.usa', 'country.egypt');
    const opinion = rel.opinion;
    expect(performDiplomacy(sim.ctx, 'country.usa', 'country.egypt', 'gift', { amount: 5000 }).ok).toBe(true);
    expect(country.resources.money).toBe(15000);
    expect(getRelation(state, 'country.usa', 'country.egypt').opinion).toBeGreaterThan(opinion);
  });

  it('lists relations sorted by opinion', () => {
    const { sim } = newGame();
    const list = relationsOf(sim.ctx, 'country.usa');
    expect(list.length).toBe(sim.ctx.db.countries.size - 1);
    for (let i = 1; i < list.length; i++) {
      expect(list[i - 1]!.relation.opinion).toBeGreaterThanOrEqual(list[i]!.relation.opinion);
    }
  });

  it('drifts opinions over time', () => {
    const { state, sim } = newGame();
    const key = relationKey('country.usa', 'country.brazil');
    state.relations[key]!.opinion = 50;
    sim.advance(1440 * 3);
    expect(state.relations[key]!.opinion).not.toBe(50);
  });
});

describe('research', () => {
  it('researches a technology and applies modifiers', () => {
    const { state, sim } = newGame();
    const country = state.countries['country.usa']!;
    country.resources = Object.fromEntries(Object.keys(country.resources).map((k) => [k, 100000]));
    expect(startResearch(sim.ctx, 'country.usa', 'tech.fuel_efficiency').ok).toBe(true);
    expect(country.researching?.techId).toBe('tech.fuel_efficiency');
    sim.advance(60 * 110);
    expect(country.techs).toContain('tech.fuel_efficiency');
    expect(country.modifiers.logistics).toBeGreaterThan(0.15);
    expect(country.researching).toBeNull();
  });

  it('enforces prerequisites', () => {
    const { state, sim } = newGame();
    expect(startResearch(sim.ctx, 'country.usa', 'tech.missile_defense').ok).toBe(false);
  });

  it('refunds half on cancellation', () => {
    const { state, sim } = newGame();
    const country = state.countries['country.usa']!;
    country.resources = Object.fromEntries(Object.keys(country.resources).map((k) => [k, 100000]));
    startResearch(sim.ctx, 'country.usa', 'tech.composite_armor');
    const after = country.resources.money;
    expect(cancelResearch(sim.ctx, 'country.usa')).toBe(true);
    expect(country.resources.money).toBeGreaterThan(after);
    expect(country.researching).toBeNull();
  });

  it('only researches one technology at a time', () => {
    const { state, sim } = newGame();
    const country = state.countries['country.usa']!;
    country.resources = Object.fromEntries(Object.keys(country.resources).map((k) => [k, 100000]));
    startResearch(sim.ctx, 'country.usa', 'tech.composite_armor');
    expect(startResearch(sim.ctx, 'country.usa', 'tech.encryption').ok).toBe(false);
  });
});
