import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { testDb } from './helpers';

const FACILITY_IDS = [
  'building.military_factory',
  'building.mine',
  'building.resource_depot',
  'building.maintenance_center',
  'building.ammo_depot',
  'building.fuel_depot',
  'building.comms_center',
  'building.intel_center',
  'building.coastal_defense',
  'building.transport_airfield',
];

const PUBLIC_ASSETS = resolve(process.cwd(), 'public/assets');

describe('facility art', () => {
  const db = testDb();

  it('ships a real art file for every facility', () => {
    for (const id of FACILITY_IDS) {
      const def = db.buildings.get(id);
      const asset = db.assets.get(def.visualAssetId);
      expect(asset.path, `${id} asset path`).toBeTruthy();
      const file = resolve(PUBLIC_ASSETS, asset.path!);
      expect(existsSync(file), `${id}: missing ${asset.path}`).toBe(true);
    }
  });

  it('uses vector art so facilities stay sharp and small on mobile', () => {
    for (const id of FACILITY_IDS) {
      const asset = db.assets.get(db.buildings.get(id).visualAssetId);
      expect(asset.path!.endsWith('.svg'), `${id} should be vector`).toBe(true);
      const svg = readFileSync(resolve(PUBLIC_ASSETS, asset.path!), 'utf8');
      expect(svg.includes('<svg'), `${id} svg root`).toBe(true);
      expect(svg.includes('viewBox="0 0 256 256"'), `${id} viewBox`).toBe(true);
      // Vector facilities must stay tiny compared with a 256px bitmap.
      expect(svg.length, `${id} art size`).toBeLessThan(8000);
    }
  });

  it('keeps a fallback shape so headless rendering still works', () => {
    for (const id of FACILITY_IDS) {
      const asset = db.assets.get(db.buildings.get(id).visualAssetId);
      expect(asset.fallback, `${id} fallback`).toBeDefined();
      expect(asset.fallback.color, `${id} fallback colour`).toMatch(/^#[0-9a-f]{6}$/i);
    }
  });

  it('gives each facility its own art file', () => {
    const paths = FACILITY_IDS.map((id) => db.assets.get(db.buildings.get(id).visualAssetId).path);
    expect(new Set(paths).size).toBe(FACILITY_IDS.length);
  });
});
