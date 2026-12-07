import { describe, expect, it } from 'vitest';
import { rawContent } from '../src/data/content';
import { validateContent } from '../src/data/validate';
import { i18n } from '../src/i18n/i18n';
import { enqueueProduction } from '../src/sim/production';
import { newGame, testDb } from './helpers';

const NEW_FACILITIES = [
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

describe('strategic facility catalogue', () => {
  const db = testDb();

  it('registers every facility exactly once', () => {
    const ids = rawContent().buildings.map((b) => b.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of NEW_FACILITIES) expect(db.buildings.has(id), id).toBe(true);
  });

  it('has a registered visual asset for every facility', () => {
    for (const id of NEW_FACILITIES) {
      const def = db.buildings.get(id);
      expect(db.assets.has(def.visualAssetId), id).toBe(true);
    }
  });

  it('translates every facility name in English and Persian', () => {
    for (const id of NEW_FACILITIES) {
      const key = db.buildings.get(id).nameKey;
      i18n.setLocale('en');
      expect(i18n.has(key), `en ${key}`).toBe(true);
      expect(i18n.t(key)).not.toBe(key);
      i18n.setLocale('fa');
      expect(i18n.t(key), `fa ${key}`).not.toBe(i18n.t('facility.mine') === key ? '' : key);
    }
    i18n.setLocale('en');
    expect(i18n.missingIn('fa')).toEqual([]);
  });

  it('keeps the shipped content valid', () => {
    expect(validateContent(db).errors).toEqual([]);
  });

  it('wires each facility to real runtime data', () => {
    expect(db.buildings.get('building.military_factory').production.ammunition).toBeGreaterThan(0);
    expect(db.buildings.get('building.mine').production.materials).toBeGreaterThan(0);
    expect(db.buildings.get('building.resource_depot').storage.materials).toBeGreaterThan(0);
    expect(db.buildings.get('building.fuel_depot').storage.fuel).toBeGreaterThan(0);
    expect(db.buildings.get('building.ammo_depot').storage.ammunition).toBeGreaterThan(0);
    expect(db.buildings.get('building.maintenance_center').production.industry).toBeGreaterThan(0);
    expect(db.buildings.get('building.intel_center').sensorIds).toContain('sensor.ew');
    expect(db.buildings.get('building.coastal_defense').weaponIds).toContain('weapon.ashm');
    expect(db.buildings.get('building.coastal_defense').placement).toBe('coast');
    expect(db.buildings.get('building.transport_airfield').hostsCategories).toContain('air');
  });

  it('lets a country buy every facility from a city', () => {
    for (const id of NEW_FACILITIES) {
      const game = newGame('country.usa');
      const ctx = game.sim.ctx;
      const needsCoast = game.db.buildings.get(id).placement === 'coast';
      const city = Object.values(game.state.cities).find(
        (c) => c.ownerId === 'country.usa' && (!needsCoast || game.db.cities.get(c.id).coastal),
      );
      expect(city, `${id}: a suitable USA city`).toBeDefined();
      const country = game.state.countries['country.usa']!;
      for (const rid of ['money', 'industry', 'materials']) country.resources[rid] = 1_000_000;
      const before = country.resources.money ?? 0;
      const result = enqueueProduction(ctx, city!.id, 'building', id);
      expect(result.ok, `${id}: ${result.reason ?? ''}`).toBe(true);
      expect(country.resources.money ?? 0, `${id} cost paid`).toBeLessThan(before);
    }
  });
});
