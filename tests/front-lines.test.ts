import { describe, expect, it } from 'vitest';
import {
  buildContestedGrid,
  buildControllerGrid,
  buildFrontLines,
  frontLineSignature,
  FRONT_SEGMENT_CAP,
} from '../src/render/frontLines';
import { newGame, setPeace, setWar, testDb } from './helpers';

describe('political borders and front lines', () => {
  it('marks every claimed cell with its region controller', () => {
    const db = testDb();
    const { state } = newGame('country.usa', db);
    const grid = buildControllerGrid(db, state);
    expect(grid.length).toBe(db.map.cellCount);
    const claimed = grid.filter((owner) => owner !== null);
    expect(claimed.length).toBeGreaterThan(0);
    for (const owner of claimed) expect(state.countries[owner!]).toBeDefined();
  });

  it('only emits segments between two different controllers', () => {
    const db = testDb();
    const { state } = newGame('country.usa', db);
    const segments = buildFrontLines(db, state);
    expect(segments.length).toBeGreaterThan(0);
    for (const segment of segments) expect(segment.a).not.toBe(segment.b);
  });

  it('flags a border as hostile only while the two sides are at war', () => {
    const db = testDb();
    const { state } = newGame('country.usa', db);
    const peaceful = buildFrontLines(db, state);
    const pair = peaceful[0];
    expect(pair).toBeDefined();
    expect(peaceful.some((segment) => segment.hostile)).toBe(false);

    setWar(state, pair!.a, pair!.b);
    const atWar = buildFrontLines(db, state);
    expect(atWar.some((segment) => segment.hostile)).toBe(true);
    expect(atWar[0]!.hostile).toBe(true);

    setPeace(state, pair!.a, pair!.b);
    expect(buildFrontLines(db, state).some((segment) => segment.hostile)).toBe(false);
  });

  it('marks contested regions and keeps the cached signature in step', () => {
    const db = testDb();
    const { state } = newGame('country.usa', db);
    const before = frontLineSignature(state);
    expect(buildContestedGrid(db, state).some((flag) => flag === 1)).toBe(false);

    const regionId = Object.keys(state.regions)[0]!;
    state.regions[regionId]!.contested = true;
    expect(buildContestedGrid(db, state).some((flag) => flag === 1)).toBe(true);
    expect(frontLineSignature(state)).not.toBe(before);
  });

  it('updates the overlay cache signature when diplomacy changes', () => {
    const db = testDb();
    const { state } = newGame('country.usa', db);
    const pair = buildFrontLines(db, state)[0];
    expect(pair).toBeDefined();
    const before = frontLineSignature(state);
    setWar(state, pair!.a, pair!.b);
    expect(frontLineSignature(state)).not.toBe(before);
  });

  it('never exceeds the segment cap', () => {
    const db = testDb();
    const { state } = newGame('country.usa', db);
    expect(buildFrontLines(db, state).length).toBeLessThanOrEqual(FRONT_SEGMENT_CAP);
    expect(buildFrontLines(db, state, 12).length).toBeLessThanOrEqual(12);
  });
});
