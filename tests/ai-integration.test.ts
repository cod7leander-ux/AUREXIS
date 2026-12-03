import { describe, expect, it } from 'vitest';
import { newGame, setWar, spawnNear } from './helpers';
import { performDiplomacy } from '../src/sim/diplomacy';
import { enqueueProduction } from '../src/sim/production';
import { issueOrder } from '../src/sim/movement';
import { serializeState, deserializeSave } from '../src/save/saveGame';
import { createSimulation } from '../src/sim/simulation';

describe('AI layers', () => {
  it('sets strategic focus and desired units for AI countries', () => {
    const { state, sim } = newGame();
    sim.advance(1440 + 30);
    const ai = state.ai['country.russia']!;
    expect(['economy', 'military', 'research', 'defense']).toContain(ai.focus);
    expect(ai.desiredUnits.length).toBeGreaterThan(0);
    expect(ai.threat).toBeGreaterThanOrEqual(0);
  });

  it('generates attack objectives during a war', () => {
    const { state, sim } = newGame();
    setWar(state, 'country.china', 'country.india');
    sim.advance(1440 + 30);
    const ai = state.ai['country.china']!;
    expect(ai.objectives.length).toBeGreaterThan(0);
    expect(ai.objectives.some((o) => o.kind === 'attack' || o.kind === 'defend')).toBe(true);
  });

  it('queues production for AI countries', () => {
    const { state, sim } = newGame();
    sim.advance(1440 + 60 * 30);
    expect(state.production.length).toBeGreaterThan(0);
    expect(state.production.some((p) => p.ownerId !== 'country.usa')).toBe(true);
  });

  it('moves AI units toward objectives', () => {
    const { state, sim } = newGame();
    setWar(state, 'country.china', 'country.india');
    sim.advance(1440 + 60 * 6);
    const moved = state.units.filter((u) => (u.ownerId === 'country.china' || u.ownerId === 'country.india') && (u.moving || u.order));
    expect(moved.length).toBeGreaterThan(0);
  });
});

describe('full-game integration', () => {
  it('runs production, movement, combat, capture, AI and save/load without errors', () => {
    const { db, state, sim } = newGame();
    const usa = state.countries['country.usa']!;
    usa.resources = Object.fromEntries(Object.keys(usa.resources).map((k) => [k, 100000]));

    // Economy + production.
    const city = Object.values(state.cities).find((c) => c.ownerId === 'country.usa' && c.id === 'city.denver')!;
    expect(enqueueProduction(sim.ctx, city.id, 'unit', 'unit.mbt').ok).toBe(true);

    // Diplomacy through the public action layer.
    expect(performDiplomacy(sim.ctx, 'country.usa', 'country.russia', 'declareWar').ok).toBe(true);

    // Force a contact and give an explicit order.
    const contact = spawnNear(db, state, 'country.russia', 'unit.infantry', 2100, 3100, sim.ctx);
    const attacker = spawnNear(db, state, 'country.usa', 'unit.mbt', 2101, 3100, sim.ctx);
    issueOrder(sim.ctx, attacker, { type: 'move', x: contact.x, y: contact.y });

    const startDate = state.clock.tick;
    sim.advance(1440 * 3);
    expect(state.clock.tick).toBe(startDate + 1440 * 3);
    expect(state.clock.tick).toBeGreaterThan(0);
    expect(state.stats.shotsFired).toBeGreaterThan(0);
    expect(Array.isArray(state.eventState.log)).toBe(true);
    expect(state.ai['country.russia']!.desiredUnits.length).toBeGreaterThan(0);

    // Save, load, and keep simulating.
    const loaded = deserializeSave(JSON.parse(JSON.stringify(serializeState(state))));
    const sim2 = createSimulation(db, loaded.state);
    sim2.advance(360);
    expect(loaded.state.units.length).toBeGreaterThan(0);
    expect(loaded.state.stats.unitsBuilt).toBeGreaterThan(0);
    expect(loaded.state.clock.tick).toBeGreaterThan(state.clock.tick);
  });

  it('keeps the world simulation stable across a full week', () => {
    const { state, sim } = newGame();
    sim.advance(1440 * 7);
    expect(state.clock.tick).toBeGreaterThanOrEqual(1440 * 7);
    expect(state.units.length).toBeGreaterThan(0);
    expect(state.regions['region.usa_west']!.controllerId).toBeTruthy();
    const positions = state.units.every((u) => Number.isFinite(u.x) && Number.isFinite(u.y));
    expect(positions).toBe(true);
  });
});
