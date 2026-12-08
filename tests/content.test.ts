import { describe, expect, it } from 'vitest';
import { buildDatabase } from '../src/data/database';
import { validateContent } from '../src/data/validate';
import { Registry } from '../src/core/registry';

describe('content database', () => {
  const result = buildDatabase();
  const db = result.db;
  const report = validateContent(db);

  it('builds without mandatory errors', () => {
    expect(result.errors).toEqual([]);
    expect(report.errors).toEqual([]);
  });

  it('loads every content category', () => {
    expect(db.units.size).toBeGreaterThanOrEqual(20);
    expect(db.buildings.size).toBeGreaterThanOrEqual(10);
    expect(db.weapons.size).toBeGreaterThanOrEqual(10);
    expect(db.sensors.size).toBeGreaterThanOrEqual(5);
    expect(db.techs.size).toBeGreaterThanOrEqual(8);
    expect(db.countries.size).toBeGreaterThanOrEqual(5);
    expect(db.regions.size).toBeGreaterThanOrEqual(10);
    expect(db.cities.size).toBeGreaterThanOrEqual(10);
    expect(db.events.size).toBeGreaterThanOrEqual(5);
    expect(db.assets.size).toBeGreaterThanOrEqual(50);
  });

  it('assigns map cells and regions to every country', () => {
    for (const country of db.countries.all()) {
      const regionIds = db.countryRegions[db.countryIndex.get(country.id)!]!;
      expect(regionIds.length).toBeGreaterThan(0);
      const cells = regionIds.reduce((sum, rid) => sum + (db.regionCells[db.regionIndex.get(rid)!]?.length ?? 0), 0);
      expect(cells, `${country.id} has no cells`).toBeGreaterThan(0);
    }
  });

  it('derives region adjacency symmetrically', () => {
    let edges = 0;
    for (let i = 0; i < db.regionOrder.length; i++) {
      for (const j of db.regionNeighbors[i] ?? []) {
        edges++;
        expect(db.regionNeighbors[j]).toContain(i);
      }
    }
    expect(edges).toBeGreaterThan(4);
  });

  it('resolves every city to a region and cell', () => {
    for (const city of db.cities.all()) {
      expect(db.cityCell.get(city.id)).toBeTypeOf('number');
      expect(db.cityRegionIndex.get(city.id)).toBeTypeOf('number');
    }
  });

  it('keeps country-specific units data-driven', () => {
    for (const unit of db.units.all()) {
      const originCountryId = (unit as typeof unit & { originCountryId?: string }).originCountryId;
      if (originCountryId) expect(db.countries.has(originCountryId), `${unit.id} origin`).toBe(true);
      expect(unit.producedBy.every((b) => db.buildings.has(b))).toBe(true);
    }
  });

  it('has at least one production path for each affordable starting unit', () => {
    for (const unit of db.units.all()) {
      expect(unit.producedBy.length, `${unit.id} has no production building`).toBeGreaterThan(0);
    }
  });

  it('reports no map symbol problems', () => {
    expect(report.warnings.filter((w) => w.includes('terrain symbol'))).toEqual([]);
  });

  it('rejects duplicate ids in a registry', () => {
    const registry = new Registry<{ id: string }>('test');
    registry.add({ id: 'a' });
    expect(() => registry.add({ id: 'a' })).toThrow(/duplicate id/);
  });

  it('has a road network', () => {
    expect(db.roads.length).toBeGreaterThan(0);
  });

  it('terrain definitions carry stable ids equal to their code', () => {
    for (const terrain of db.terrain.all()) {
      expect(terrain.id).toBe(terrain.code);
    }
  });
});
