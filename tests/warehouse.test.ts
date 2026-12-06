import { describe, expect, it } from 'vitest';
import { newGame } from './helpers';
import { deserializeSave, serializeState } from '../src/save/saveGame';
import { createSimulation } from '../src/sim/simulation';
import { updateWarehouse, withdrawWarehouseResource } from '../src/sim/warehouse';

describe('operational warehouse', () => {
  it('builds depot capacity and staged stocks from the live country resource pool', () => {
    const { sim, state } = newGame();
    const usa = state.countries['country.usa']!;
    usa.resources.fuel = 10_000;
    usa.resources.ammunition = 8_000;

    updateWarehouse(sim.ctx);
    const depot = state.warehouse['country.usa']!;

    expect(depot.totalCapacity).toBeGreaterThan(1_000);
    expect(depot.resources.fuel!.capacity).toBeGreaterThan(0);
    expect(depot.resources.fuel!.stored).toBeGreaterThan(0);
    expect(depot.resources.fuel!.stored).toBeLessThanOrEqual(depot.resources.fuel!.capacity);
    expect(depot.resources.ammunition!.throughputPerHour).toBeGreaterThan(0);
  });

  it('caps hourly issue by warehouse throughput and reduces national stock', () => {
    const { sim, state } = newGame();
    const usa = state.countries['country.usa']!;
    usa.resources.fuel = 100_000;
    updateWarehouse(sim.ctx);

    const depotFuel = state.warehouse['country.usa']!.resources.fuel!;
    const throughput = depotFuel.throughputPerHour;
    const issued = withdrawWarehouseResource(sim.ctx, 'country.usa', 'fuel', throughput * 3);

    expect(issued).toBe(throughput);
    expect(usa.resources.fuel).toBeCloseTo(100_000 - throughput, 6);
    expect(depotFuel.usedThisHour).toBe(throughput);

    const secondIssue = withdrawWarehouseResource(sim.ctx, 'country.usa', 'fuel', 50);
    expect(secondIssue).toBe(0);
  });

  it('lets logistics resupply through warehouse state rather than bypassing it', () => {
    const { sim, state } = newGame();
    const unit = state.units.find((u) => u.ownerId === 'country.usa' && u.maxFuel > 0 && u.maxAmmo > 0)!;
    unit.fuel = 0;
    unit.ammo = 0;
    state.countries['country.usa']!.resources.fuel = 100_000;
    state.countries['country.usa']!.resources.ammunition = 100_000;

    sim.advance(60);

    const depot = state.warehouse['country.usa']!;
    expect(unit.fuel).toBeGreaterThan(0);
    expect(unit.ammo).toBeGreaterThan(0);
    expect(depot.resources.fuel!.usedThisHour).toBeGreaterThan(0);
    expect(depot.resources.ammunition!.usedThisHour).toBeGreaterThan(0);
  });

  it('migrates older saves without warehouse state and rebuilds depots on simulation start', () => {
    const { db, state } = newGame();
    const save = serializeState(state);
    const raw = JSON.parse(JSON.stringify(save));
    delete raw.state.warehouse;

    const loaded = deserializeSave(raw);
    expect(loaded.state.warehouse).toEqual({});
    expect(loaded.warnings.some((w) => w.includes('warehouse'))).toBe(true);

    const sim = createSimulation(db, loaded.state);
    expect(sim.ctx.state.warehouse['country.usa']!.totalCapacity).toBeGreaterThan(0);
  });
});
