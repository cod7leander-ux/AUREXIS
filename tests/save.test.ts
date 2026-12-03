import { describe, expect, it } from 'vitest';
import { newGame } from './helpers';
import { createGameState } from '../src/world/state';
import { serializeState, deserializeSave, encodeBase64, decodeBase64, importSaveText, exportSaveText } from '../src/save/saveGame';
import { createSimulation } from '../src/sim/simulation';

describe('save / load', () => {
  it('round-trips game state through JSON', () => {
    const { db, state, sim } = newGame();
    sim.advance(600);
    const save = serializeState(state, { day: 1, date: 'test', countries: 9, units: state.units.length });
    const json = JSON.parse(JSON.stringify(save));
    const loaded = deserializeSave(json);
    expect(loaded.state.playerCountryId).toBe(state.playerCountryId);
    expect(loaded.state.units.length).toBe(state.units.length);
    expect(loaded.state.regions['region.usa_west']!.controllerId).toBe(state.regions['region.usa_west']!.controllerId);
    expect(loaded.state.fog.visibility).toBeInstanceOf(Uint8Array);
    expect(loaded.state.fog.visibility.length).toBe(state.fog.visibility.length);
    expect(loaded.warnings).toEqual([]);
  });

  it('continues simulation from a loaded save', () => {
    const { db, state, sim } = newGame();
    sim.advance(1440);
    const save = serializeState(state);
    const loaded = deserializeSave(JSON.parse(JSON.stringify(save)));
    const sim2 = createSimulation(db, loaded.state);
    const before = loaded.state.clock.tick;
    sim2.advance(240);
    expect(loaded.state.clock.tick).toBe(before + 240);
    expect(loaded.state.clock.tick).toBeGreaterThan(before);
  });

  it('preserves fog bytes exactly', () => {
    const { state } = newGame();
    state.fog.visibility[10] = 2;
    state.fog.visibility[11] = 1;
    const loaded = deserializeSave(JSON.parse(JSON.stringify(serializeState(state))));
    expect(loaded.state.fog.visibility[10]).toBe(2);
    expect(loaded.state.fog.visibility[11]).toBe(1);
  });

  it('base64 helpers round-trip bytes', () => {
    const bytes = new Uint8Array([0, 1, 2, 250, 255]);
    expect(Array.from(decodeBase64(encodeBase64(bytes)))).toEqual(Array.from(bytes));
  });

  it('exports and imports a text save', () => {
    const { state } = newGame();
    const text = exportSaveText(serializeState(state));
    expect(text.startsWith('{')).toBe(true);
    const loaded = importSaveText(text);
    expect(loaded.state.playerCountryId).toBe(state.playerCountryId);
  });

  it('rejects garbage payloads with a clear error', () => {
    expect(() => deserializeSave({})).toThrow(/missing/);
    expect(() => deserializeSave(null)).toThrow(/not an object/);
  });

  it('migrates legacy format 0 saves with a warning', () => {
    const { state } = newGame();
    const save = serializeState(state);
    const legacy = { ...save, format: 0 };
    const loaded = deserializeSave(JSON.parse(JSON.stringify(legacy)));
    expect(loaded.warnings.some((w) => w.includes('legacy'))).toBe(true);
  });
});

describe('determinism', () => {
  it('two identically seeded games stay identical', () => {
    const { db } = newGame();
    const a = createGameState(db, { playerCountryId: 'country.usa', seed: 12345 });
    const b = createGameState(db, { playerCountryId: 'country.usa', seed: 12345 });
    const simA = createSimulation(db, a);
    const simB = createSimulation(db, b);
    simA.advance(500);
    simB.advance(500);
    expect(a.countries['country.usa']!.resources).toEqual(b.countries['country.usa']!.resources);
    expect(a.units.length).toBe(b.units.length);
    for (let i = 0; i < a.units.length; i++) {
      expect(a.units[i]!.x).toBeCloseTo(b.units[i]!.x, 6);
      expect(a.units[i]!.y).toBeCloseTo(b.units[i]!.y, 6);
    }
    expect(a.clock.tick).toBe(b.clock.tick);
  });

  it('different seeds diverge', () => {
    const { db } = newGame();
    const a = createGameState(db, { playerCountryId: 'country.usa', seed: 1 });
    const b = createGameState(db, { playerCountryId: 'country.usa', seed: 999 });
    expect(a.seed).not.toBe(b.seed);
    expect(a.rng).not.toEqual(b.rng);
  });
});
