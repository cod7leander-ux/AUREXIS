import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { testDb } from './helpers';
import { applyArtOverrides, buildingArtOverrides, rawContent } from '../src/data/content';
import { buildDatabase } from '../src/data/database';
import baseAssetsJson from '../data/assets.json';
import type { AssetDef } from '../src/data/schema';

const PUBLIC = resolve(process.cwd(), 'public/assets');
const BASE_ASSETS = baseAssetsJson as unknown as AssetDef[];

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

  it('every override points at a real .svg file', () => {
    const overrides = buildingArtOverrides();
    expect(overrides.length).toBeGreaterThanOrEqual(CORE_BUILDINGS.length);
    for (const override of overrides) {
      expect(override.path.endsWith('.svg'), override.id).toBe(true);
      expect(existsSync(resolve(PUBLIC, override.path)), `${override.id}: missing ${override.path}`).toBe(true);
    }
  });

  it('every core building resolves to its .svg asset in the live database', () => {
    for (const id of CORE_BUILDINGS) {
      const asset = db.assets.get(db.buildings.get(id).visualAssetId);
      expect(asset.path, `${id}: no path`).toBeTruthy();
      expect(asset.path!.endsWith('.svg'), `${id}: should be svg`).toBe(true);
      expect(existsSync(resolve(PUBLIC, asset.path!)), `${id}: svg missing`).toBe(true);
    }
  });

  it('every svg is a valid 256 vector tile under 8 KB', () => {
    for (const id of CORE_BUILDINGS) {
      const asset = db.assets.get(db.buildings.get(id).visualAssetId);
      const svg = readFileSync(resolve(PUBLIC, asset.path!), 'utf8');
      expect(svg.includes('<svg'), `${id}: svg root`).toBe(true);
      expect(svg.includes('viewBox="0 0 256 256"'), `${id}: viewBox`).toBe(true);
      expect(svg.length, `${id}: too large`).toBeLessThan(8000);
    }
  });

  it('an override changes only the path of the base asset', () => {
    const base = BASE_ASSETS.find((a) => a.id === 'building.hq');
    expect(base).toBeDefined();
    const live = db.assets.get('building.hq');
    expect(live.id).toBe(base!.id);
    expect(live.width).toBe(base!.width);
    expect(live.height).toBe(base!.height);
    expect(live.fallback).toEqual(base!.fallback);
    expect(live.path).toBe('building/building.hq.svg');
  });

  it('content builds without errors after overrides', () => {
    expect(buildDatabase(rawContent()).errors).toEqual([]);
  });

  it('ignores override ids that do not exist', () => {
    const patched = applyArtOverrides(BASE_ASSETS, [{ id: 'building.does_not_exist', path: 'x.svg' }]);
    expect(patched.length).toBe(BASE_ASSETS.length);
    expect(patched.some((a) => a.id === 'building.does_not_exist')).toBe(false);
  });
});
