import { describe, expect, it } from 'vitest';
import { markerKindForBuilding } from '../src/render/mapMarkers';
import { cityHostsCategory } from '../src/sim/units';
import { facilityStorageBonus, updateWarehouse } from '../src/sim/warehouse';
import type { BuildingState } from '../src/world/state';
import { newGame } from './helpers';

const COUNTRY = 'country.usa';
type TestGame = ReturnType<typeof newGame>;

function ownedCityId(game: TestGame): string {
  const city = Object.values(game.state.cities).find((candidate) => candidate.ownerId === COUNTRY);
  if (!city) throw new Error('expected an owned USA city');
  return city.id;
}

function addFacility(
  game: TestGame,
  defId: string,
  cityId: string,
  constructionHoursLeft = 0,
): BuildingState {
  const city = game.state.cities[cityId];
  if (!city) throw new Error(`unknown city ${cityId}`);
  const def = game.db.buildings.get(defId);
  const building: BuildingState = {
    id: game.state.nextEntityId++,
    defId,
    ownerId: COUNTRY,
    cityId,
    regionId: city.regionId,
    hp: def.hp,
    maxHp: def.hp,
    active: true,
    constructionHoursLeft,
    weaponCooldowns: (def.weaponIds ?? []).map(() => 0),
  };
  game.state.buildings.push(building);
  return building;
}

/** Remove pre-existing air hosts so each hosting assertion tests only its subject. */
function disableExistingAirHosts(game: TestGame, cityId: string): void {
  for (const building of game.state.buildings) {
    if (building.cityId !== cityId || building.ownerId !== COUNTRY) continue;
    const def = game.db.buildings.tryGet(building.defId);
    const legacy = building.defId === 'building.airbase' || building.defId === 'building.aircraft_factory';
    if (legacy || def?.hostsCategories?.includes('air')) building.active = false;
  }
}

describe('facility runtime integration', () => {
  it('adds fuel-depot storage to fuel capacity, not unrelated resources', () => {
    const game = newGame(COUNTRY);
    const cityId = ownedCityId(game);
    const before = facilityStorageBonus(game.sim.ctx, COUNTRY);
    addFacility(game, 'building.fuel_depot', cityId);
    const after = facilityStorageBonus(game.sim.ctx, COUNTRY);

    expect(after.fuel - before.fuel).toBe(1200);
    expect(after.ammunition - before.ammunition).toBe(0);
    expect(after.materials - before.materials).toBe(0);
  });

  it('adds mixed resource-depot storage to every declared resource', () => {
    const game = newGame(COUNTRY);
    const cityId = ownedCityId(game);
    const before = facilityStorageBonus(game.sim.ctx, COUNTRY);
    addFacility(game, 'building.resource_depot', cityId);
    const after = facilityStorageBonus(game.sim.ctx, COUNTRY);

    expect(after.fuel - before.fuel).toBe(300);
    expect(after.ammunition - before.ammunition).toBe(300);
    expect(after.materials - before.materials).toBe(600);
  });

  it('does not grant storage until construction is complete', () => {
    const game = newGame(COUNTRY);
    const cityId = ownedCityId(game);
    const before = facilityStorageBonus(game.sim.ctx, COUNTRY);
    addFacility(game, 'building.ammo_depot', cityId, 12);
    expect(facilityStorageBonus(game.sim.ctx, COUNTRY)).toEqual(before);
  });

  it('raises live warehouse capacity and throughput after a depot is built', () => {
    const game = newGame(COUNTRY);
    const cityId = ownedCityId(game);
    game.state.countries[COUNTRY]!.resources.fuel = 100_000;
    updateWarehouse(game.sim.ctx);
    const beforeCapacity = game.state.warehouse[COUNTRY]!.resources.fuel!.capacity;
    const beforeThroughput = game.state.warehouse[COUNTRY]!.resources.fuel!.throughputPerHour;

    addFacility(game, 'building.fuel_depot', cityId);
    updateWarehouse(game.sim.ctx);
    const fuel = game.state.warehouse[COUNTRY]!.resources.fuel!;
    expect(fuel.capacity).toBeGreaterThanOrEqual(beforeCapacity + 1200);
    expect(fuel.throughputPerHour).toBeGreaterThan(beforeThroughput);
  });

  it('recognises a completed Transport Airfield as a real air host', () => {
    const game = newGame(COUNTRY);
    const cityId = ownedCityId(game);
    disableExistingAirHosts(game, cityId);
    addFacility(game, 'building.transport_airfield', cityId);
    expect(cityHostsCategory(game.sim.ctx, cityId, COUNTRY, 'air')).toBe(true);
  });

  it('does not use inactive facilities as hosts', () => {
    const game = newGame(COUNTRY);
    const cityId = ownedCityId(game);
    disableExistingAirHosts(game, cityId);
    const airfield = addFacility(game, 'building.transport_airfield', cityId);
    airfield.active = false;
    expect(cityHostsCategory(game.sim.ctx, cityId, COUNTRY, 'air')).toBe(false);
  });

  it('does not use unfinished or destroyed facilities as hosts', () => {
    const game = newGame(COUNTRY);
    const cityId = ownedCityId(game);
    disableExistingAirHosts(game, cityId);
    const airfield = addFacility(game, 'building.transport_airfield', cityId, 8);
    expect(cityHostsCategory(game.sim.ctx, cityId, COUNTRY, 'air')).toBe(false);
    airfield.constructionHoursLeft = 0;
    airfield.hp = 0;
    expect(cityHostsCategory(game.sim.ctx, cityId, COUNTRY, 'air')).toBe(false);
  });

  it('maps sensor centres and strategic defences to their real map roles', () => {
    expect(markerKindForBuilding('building.comms_center', 'communications')).toBe('radar');
    expect(markerKindForBuilding('building.intel_center', 'communications')).toBe('radar');
    expect(markerKindForBuilding('building.coastal_defense', 'military')).toBe('base');
    expect(markerKindForBuilding('building.transport_airfield', 'airport')).toBe('airfield');
  });
});
