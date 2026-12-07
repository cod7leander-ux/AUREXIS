import { describe, expect, it } from 'vitest';
import { updateLogistics } from '../src/sim/logistics';
import { MAINTENANCE_CENTER_ID, maintenanceRepairMultiplier, repairSuppliedUnit } from '../src/sim/maintenance';
import { updateWarehouse } from '../src/sim/warehouse';
import type { UnitState } from '../src/world/state';
import type { TestGame } from './helpers';
import { newGame } from './helpers';

const COUNTRY = 'country.usa';

function playerUnit(game: TestGame): UnitState {
  const unit = game.state.units.find((u) => u.ownerId === COUNTRY && u.status !== 'destroyed');
  if (!unit) throw new Error('expected a starting USA unit');
  return unit;
}

function anyRegionId(game: TestGame): string {
  const id = Object.keys(game.state.regions)[0];
  if (!id) throw new Error('expected at least one region');
  return id;
}

function stockUp(game: TestGame): void {
  const country = game.state.countries[COUNTRY]!;
  for (const rid of ['materials', 'fuel', 'ammunition']) country.resources[rid] = 500_000;
  updateWarehouse(game.sim.ctx);
}

/** Put the unit in a supply hub it owns, so logistics really resupplies it. */
function anchorToSupplyHub(game: TestGame, unit: UnitState): void {
  const hub = Object.values(game.state.cities).find((c) => c.ownerId === COUNTRY && c.supplyHub);
  if (!hub) throw new Error('expected a USA supply hub city');
  unit.baseCityId = hub.id;
  unit.regionId = hub.regionId;
}

function addMaintenanceCenter(game: TestGame, unit: UnitState): void {
  game.state.buildings.push({
    id: game.state.nextEntityId++,
    defId: MAINTENANCE_CENTER_ID,
    ownerId: COUNTRY,
    cityId: unit.baseCityId,
    regionId: unit.regionId ?? anyRegionId(game),
    hp: 450,
    maxHp: 450,
    active: true,
    constructionHoursLeft: 0,
    weaponCooldowns: [],
  });
}

describe('maintenance centers', () => {
  it('is neutral when the country has no maintenance center', () => {
    const game = newGame(COUNTRY);
    const unit = playerUnit(game);
    expect(maintenanceRepairMultiplier(game.sim.ctx, unit)).toBe(1);
  });

  it('raises the repair multiplier for a local center', () => {
    const game = newGame(COUNTRY);
    const unit = playerUnit(game);
    anchorToSupplyHub(game, unit);
    addMaintenanceCenter(game, unit);
    expect(maintenanceRepairMultiplier(game.sim.ctx, unit)).toBeGreaterThan(1);
  });

  it('caps the multiplier no matter how many centers exist', () => {
    const game = newGame(COUNTRY);
    const unit = playerUnit(game);
    anchorToSupplyHub(game, unit);
    for (let i = 0; i < 40; i++) addMaintenanceCenter(game, unit);
    expect(maintenanceRepairMultiplier(game.sim.ctx, unit)).toBeLessThanOrEqual(2.6);
  });

  it('ignores inactive or destroyed centers', () => {
    const game = newGame(COUNTRY);
    const unit = playerUnit(game);
    anchorToSupplyHub(game, unit);
    addMaintenanceCenter(game, unit);
    const center = game.state.buildings.find((b) => b.defId === MAINTENANCE_CENTER_ID)!;
    center.active = false;
    expect(maintenanceRepairMultiplier(game.sim.ctx, unit)).toBe(1);
    center.active = true;
    center.hp = 0;
    expect(maintenanceRepairMultiplier(game.sim.ctx, unit)).toBe(1);
  });

  it('repairs a damaged supplied unit faster with a maintenance center', () => {
    const plain = newGame(COUNTRY);
    stockUp(plain);
    const plainUnit = playerUnit(plain);
    anchorToSupplyHub(plain, plainUnit);
    plainUnit.hp = plainUnit.maxHp * 0.5;
    const plainRepaired = repairSuppliedUnit(plain.sim.ctx, plainUnit, 1);

    const serviced = newGame(COUNTRY);
    stockUp(serviced);
    const servicedUnit = playerUnit(serviced);
    anchorToSupplyHub(serviced, servicedUnit);
    servicedUnit.hp = servicedUnit.maxHp * 0.5;
    addMaintenanceCenter(serviced, servicedUnit);
    const servicedRepaired = repairSuppliedUnit(serviced.sim.ctx, servicedUnit, 1);

    expect(plainRepaired).toBeGreaterThan(0);
    expect(servicedRepaired).toBeGreaterThan(plainRepaired);
  });

  it('never repairs past full health', () => {
    const game = newGame(COUNTRY);
    stockUp(game);
    const unit = playerUnit(game);
    unit.hp = unit.maxHp;
    expect(repairSuppliedUnit(game.sim.ctx, unit, 1)).toBe(0);
    expect(unit.hp).toBe(unit.maxHp);
  });

  it('cannot repair without staged materials', () => {
    const game = newGame(COUNTRY);
    const country = game.state.countries[COUNTRY]!;
    country.resources.materials = 0;
    updateWarehouse(game.sim.ctx);
    const unit = playerUnit(game);
    unit.hp = unit.maxHp * 0.4;
    expect(repairSuppliedUnit(game.sim.ctx, unit, 1)).toBe(0);
  });

  it('keeps the hourly logistics tick working end to end', () => {
    const game = newGame(COUNTRY);
    stockUp(game);
    const unit = playerUnit(game);
    anchorToSupplyHub(game, unit);
    unit.hp = unit.maxHp * 0.6;
    const before = unit.hp;
    addMaintenanceCenter(game, unit);
    updateLogistics(game.sim.ctx);
    const after = game.state.units.find((u) => u.id === unit.id);
    expect(after).toBeDefined();
    expect(after!.hp).toBeGreaterThan(before);
    expect(after!.hp).toBeLessThanOrEqual(after!.maxHp);
  });
});
