import { describe, expect, it } from 'vitest';
import { cityWorld, newGame, spawnNear } from './helpers';
import { computeSupply, updateLogistics } from '../src/sim/logistics';

describe('logistics', () => {
  it('computes supply from hubs across the region graph', () => {
    const { db, state, sim } = newGame();
    const levels = computeSupply(sim.ctx, 'country.usa');
    expect(levels.length).toBe(db.regionOrder.length);
    const hubRegion = state.cities['city.denver']!.regionId;
    expect(levels[db.regionIndex.get(hubRegion)!]).toBeGreaterThan(0.8);
    expect(Math.max(...levels)).toBeLessThanOrEqual(1);
    expect(Array.from(levels).every((v) => v >= 0 && v <= 1)).toBe(true);
    expect(Array.from(levels).filter((v) => v > 0).length).toBeGreaterThan(0);
  });

  it('resupplies a unit from national stocks', () => {
    const { db, state, sim } = newGame();
    const country = state.countries['country.usa']!;
    country.resources.ammunition = 100000;
    country.resources.fuel = 100000;
    const origin = cityWorld(db, 'city.denver');
    const unit = spawnNear(db, state, 'country.usa', 'unit.mbt', origin.x, origin.y, sim.ctx);
    unit.ammo = 0;
    unit.fuel = 0;
    updateLogistics(sim.ctx);
    expect(unit.ammo).toBeGreaterThan(0);
    expect(unit.fuel).toBeGreaterThan(0);
  });

  it('degrades readiness when supply is cut off', () => {
    const { db, state, sim } = newGame();
    const origin = cityWorld(db, 'city.denver');
    const unit = spawnNear(db, state, 'country.usa', 'unit.infantry', origin.x, origin.y, sim.ctx);
    // Remove every supply source and stock, then place the unit in unfriendly territory.
    state.cities = Object.fromEntries(
      Object.entries(state.cities).map(([id, city]) => [id, { ...city, supplyHub: false }]),
    );
    state.buildings = [];
    state.countries['country.usa']!.resources.ammunition = 0;
    state.countries['country.usa']!.resources.fuel = 0;
    const regionId = 'region.russia_siberia';
    const { lat, lon } = db.regions.get(regionId).anchor;
    unit.x = ((lon + 180) / 360) * 40075.016686;
    unit.y = ((90 - lat) / 180) * 20037.508343;
    unit.regionId = regionId;
    unit.readiness = 1;
    const before = unit.readiness;
    updateLogistics(sim.ctx);
    sim.advance(120);
    expect(unit.readiness).toBeLessThan(before);
  });

  it('never exceeds stock levels', () => {
    const { db, state, sim } = newGame();
    const country = state.countries['country.usa']!;
    country.resources.ammunition = 5;
    country.resources.fuel = 5;
    const origin = cityWorld(db, 'city.denver');
    const unit = spawnNear(db, state, 'country.usa', 'unit.mbt', origin.x, origin.y, sim.ctx);
    unit.ammo = 0;
    unit.fuel = 0;
    updateLogistics(sim.ctx);
    expect(unit.ammo).toBeLessThanOrEqual(5);
    expect(unit.fuel).toBeLessThanOrEqual(5);
  });
});
