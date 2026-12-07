import { describe, expect, it } from 'vitest';
import { ENV, ENV_STYLES, envKinds, getEnvironment } from '../src/render/environment';
import { testDb } from './helpers';

describe('map environment classification', () => {
  it('creates a real shallow-water shelf around non-polar coasts', () => {
    const db = testDb();
    const field = getEnvironment(db);
    const shallow: number[] = [];

    for (let cell = 0; cell < field.env.length; cell++) {
      if (field.env[cell] === ENV.shallow) shallow.push(cell);
    }

    expect(shallow.length).toBeGreaterThan(0);
    for (const cell of shallow) {
      expect(field.water[cell]).toBe(1);
      expect(field.lake[cell]).toBe(0);
      expect(field.landDist[cell]).toBeGreaterThan(0);
      expect(field.landDist[cell]).toBeLessThanOrEqual(3);
    }
  });

  it('keeps deep ocean outside the continental shelf', () => {
    const db = testDb();
    const field = getEnvironment(db);
    let deepOcean = 0;

    for (let cell = 0; cell < field.env.length; cell++) {
      if (field.env[cell] !== ENV.ocean) continue;
      deepOcean++;
      expect(field.water[cell]).toBe(1);
      expect(field.lake[cell]).toBe(0);
      expect(field.landDist[cell]).toBeGreaterThan(1);
    }

    expect(deepOcean).toBeGreaterThan(0);
  });

  it('keeps the palette index aligned with every environment id', () => {
    const ids = Object.values(ENV);
    expect(envKinds()).toBe(ids.length);
    expect(ENV_STYLES).toHaveLength(ids.length);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) expect(ENV_STYLES[id]).toBeDefined();
  });

  it('reuses the computed field for the same map instance', () => {
    const db = testDb();
    expect(getEnvironment(db)).toBe(getEnvironment(db));
  });
});
