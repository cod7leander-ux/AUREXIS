import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { testDb } from './helpers';
import { applyArtOverrides, buildingArtOverrides } from '../src/data/content';
import { buildDatabase } from '../src/data/database';
import { rawContent } from '../src/data/content';

const PUBLIC = resolve(process.cwd(), 'public/assets');

const CORE_BUILDINGS = [
  'building.hq',
  'building.residential',
  'building.industrial_plant',
  'building.refinery',
  'building.power_plant',
  'building.ammo_plant',
  'building.barracks',
  'building.vehicle_factory',
  'building.aircraft_factory',
  'building.airbase',
  'building.shipyard',
  'building.naval_base',
  'building.logistics_depot',
  'building.radar_station',
  'building.sam_site',
  'building.research_lab',
  'building.command_center',
];

describe('core building vector art', () => {
  const db = testDb();

  it('every overridden building points at a real .svg file', () => {
    const overrides = buildingArtOverrides();
    expect(overrides.length).toBeGreaterThanOrEqual(CORE_BUILDINGS.length);
    for (const override of overrides) {
      const file = resolve(PUBLIC, override.path);
      expect(existsSync(file), `${override.id}: file missing at ${override.path}`).toBe(true);
    }
  });

  it('every core building resolves to an .svg asset after override', () => {
    for (const id of CORE_BUILDINGS) {
      const def = db.buildings.get(id);
      const asset = db.assets.get(def.visualAssetId);
      expect(asset.path, `${id}: no path after override`).toBeTruthy();
      expect(asset.path!.endsWith('.svg'), `${id}: should be svg`).toBe(true);
      const file = resolve(PUBLIC, asset.path!);
      expect(existsSync(file), `${id}: svg missing on disk`).toBe(true);
    }
  });

  it('every svg is a valid vector tile (viewBox 256, under 8 KB)', () => {
    for (const id of CORE_BUILDINGS) {
      const def = db.buildings.get(id);
      const asset = db.assets.get(def.visualAssetId);
      const svg = readFileSync(resolve(PUBLIC, asset.path!), 'utf8');
      expect(svg.includes('<svg'), `${id}: svg root`).toBe(true);
      expect(svg.includes('viewBox="0 0 256 256"'), `${id}: viewBox`).toBe(true);
      expect(svg.length, `${id}: svg too large`).toBeLessThan(8000);
    }
  });

  it('applyArtOverrides only changes path, leaves other fields intact', () => {
    const raw = rawContent();
    const original = raw.assets.find((a) => a.id === 'building.hq');
    const overridden = testDb().assets.get('building.hq');
    expect(overridden.id).toBe(original!.id);
    expect(overridden.width).toBe(original!.width);
    expect(overridden.height).toBe(original!.height);
    expect(overridden.path).not.toBe(original!.path);
    expect(overridden.path!.endsWith('.svg')).toBe(true);
  });

  it('content validates cleanly after all overrides are applied', () => {
    const result = buildDatabase(rawContent());
    expect(result.errors).toEqual([]);
  });

  it('unknown ids in the override list are silently ignored', () => {
    const raw = rawContent();
    const patched = applyArtOverrides(raw.assets, [{ id: 'building.this_does_not_exist', path: 'x.svg' }]);
    expect(patched.length).toBe(raw.assets.length);
    expect(patched.find((a) => a.id === 'building.this_does_not_exist')).toBeUndefined();
  });
});
