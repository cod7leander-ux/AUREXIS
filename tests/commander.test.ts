import { describe, expect, it } from 'vitest';
import { newGame } from './helpers';
import { deserializeSave, serializeState } from '../src/save/saveGame';
import { createSimulation } from '../src/sim/simulation';
import {
  assignCommander,
  awardCommanderExperience,
  commanderDefenseFactor,
  commanderOffenseBonus,
  commanderOfUnit,
  commanderReadinessFloor,
  levelForExperience,
  updateCommanders,
} from '../src/sim/commander';

const USA = 'country.usa';

describe('commanders', () => {
  it('seeds an officer roster for every country on simulation start', () => {
    const { state } = newGame();
    expect(state.commanders[USA]!.officers.length).toBe(5);
    const others = Object.keys(state.countries).filter((id) => id !== USA);
    expect(others.length).toBeGreaterThan(0);
    for (const id of others) expect(state.commanders[id]!.officers.length).toBe(3);
    for (const officer of state.commanders[USA]!.officers) {
      expect(officer.offense).toBeGreaterThanOrEqual(1);
      expect(officer.assignedUnitId).toBeNull();
    }
  });

  it('gives no bonus to a unit without a commander and a positive bonus with one', () => {
    const { sim, state } = newGame();
    const unit = state.units.find((u) => u.ownerId === USA)!;
    expect(commanderOfUnit(sim.ctx, unit)).toBeNull();
    expect(commanderOffenseBonus(sim.ctx, unit)).toBe(0);
    expect(commanderDefenseFactor(sim.ctx, unit)).toBe(0);
    expect(commanderReadinessFloor(sim.ctx, unit)).toBe(0);

    const officer = state.commanders[USA]!.officers[0]!;
    expect(assignCommander(sim.ctx, USA, officer.id, unit.id)).toBe(true);
    expect(commanderOfUnit(sim.ctx, unit)?.id).toBe(officer.id);
    expect(commanderOffenseBonus(sim.ctx, unit)).toBeGreaterThan(0);
    expect(commanderDefenseFactor(sim.ctx, unit)).toBeGreaterThan(0);
    expect(commanderDefenseFactor(sim.ctx, unit)).toBeLessThanOrEqual(0.4);
    expect(commanderReadinessFloor(sim.ctx, unit)).toBeGreaterThan(0);

    expect(assignCommander(sim.ctx, USA, officer.id, null)).toBe(true);
    expect(commanderOffenseBonus(sim.ctx, unit)).toBe(0);
  });

  it('keeps one commander per unit and rejects foreign units', () => {
    const { sim, state } = newGame();
    const unit = state.units.find((u) => u.ownerId === USA)!;
    const [a, b] = state.commanders[USA]!.officers;
    expect(assignCommander(sim.ctx, USA, a!.id, unit.id)).toBe(true);
    expect(assignCommander(sim.ctx, USA, b!.id, unit.id)).toBe(true);
    expect(a!.assignedUnitId).toBeNull();
    expect(b!.assignedUnitId).toBe(unit.id);

    const foreign = state.units.find((u) => u.ownerId !== USA)!;
    expect(assignCommander(sim.ctx, USA, a!.id, foreign.id)).toBe(false);
    expect(assignCommander(sim.ctx, USA, 99999, unit.id)).toBe(false);
  });

  it('frees a commander when the assigned unit no longer exists', () => {
    const { sim, state } = newGame();
    const unit = state.units.find((u) => u.ownerId === USA)!;
    const officer = state.commanders[USA]!.officers[0]!;
    assignCommander(sim.ctx, USA, officer.id, unit.id);

    state.units = state.units.filter((u) => u.id !== unit.id);
    sim.ctx.rebuildIndices();
    updateCommanders(sim.ctx);
    expect(officer.assignedUnitId).toBeNull();
  });

  it('levels up with experience and strengthens the bonus', () => {
    const { sim, state } = newGame();
    const unit = state.units.find((u) => u.ownerId === USA)!;
    const officer = state.commanders[USA]!.officers[0]!;
    assignCommander(sim.ctx, USA, officer.id, unit.id);

    const before = commanderOffenseBonus(sim.ctx, unit);
    awardCommanderExperience(sim.ctx, unit, 500);
    expect(officer.experience).toBe(500);
    expect(officer.level).toBe(levelForExperience(500));
    expect(officer.level).toBe(3);
    expect(commanderOffenseBonus(sim.ctx, unit)).toBeGreaterThan(before);
  });

  it('does nothing when experience is awarded to a unit without a commander', () => {
    const { sim, state } = newGame();
    const unit = state.units.find((u) => u.ownerId === USA)!;
    awardCommanderExperience(sim.ctx, unit, 1000);
    for (const officer of state.commanders[USA]!.officers) expect(officer.experience).toBe(0);
  });

  it('survives a save round-trip with assignments intact', () => {
    const { db, sim, state } = newGame();
    const unit = state.units.find((u) => u.ownerId === USA)!;
    const officer = state.commanders[USA]!.officers[0]!;
    assignCommander(sim.ctx, USA, officer.id, unit.id);

    const raw = JSON.parse(JSON.stringify(serializeState(state)));
    const loaded = deserializeSave(raw);
    const restored = loaded.state.commanders[USA]!.officers.find((c) => c.id === officer.id)!;
    expect(restored.assignedUnitId).toBe(unit.id);

    const sim2 = createSimulation(db, loaded.state);
    // Loaded rosters are kept, not reseeded.
    expect(sim2.ctx.state.commanders[USA]!.officers.length).toBe(5);
    expect(sim2.ctx.state.commanders[USA]!.officers.find((c) => c.id === officer.id)!.assignedUnitId).toBe(unit.id);
  });

  it('migrates older saves without commanders and seeds officers on simulation start', () => {
    const { db, state } = newGame();
    const raw = JSON.parse(JSON.stringify(serializeState(state)));
    delete raw.state.commanders;

    const loaded = deserializeSave(raw);
    expect(loaded.state.commanders).toEqual({});
    expect(loaded.warnings.some((w) => w.includes('commander'))).toBe(true);

    const sim = createSimulation(db, loaded.state);
    expect(sim.ctx.state.commanders[USA]!.officers.length).toBe(5);
  });

  it('does not change a full simulation run when nobody is assigned', () => {
    const a = newGame();
    const b = newGame();
    a.sim.advance(180);
    b.sim.advance(180);
    expect(a.state.stats).toEqual(b.state.stats);
    expect(a.state.units.length).toBe(b.state.units.length);
  });
});
