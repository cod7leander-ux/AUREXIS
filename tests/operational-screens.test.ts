import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { newGame } from './helpers';
import {
  assignCommander,
  commanderOffenseBonus,
  commanderOfUnit,
  updateCommanders,
} from '../src/sim/commander';
import { ensureWarehouseState, WAREHOUSE_RESOURCES } from '../src/sim/warehouse';

const USA = 'country.usa';

function read(relative: string): string {
  return readFileSync(new URL(relative, import.meta.url), 'utf8');
}

describe('commander panel behaviour', () => {
  it('assigns an officer through the same API the panel calls', () => {
    const { sim, state } = newGame();
    const officer = state.commanders[USA]!.officers[0]!;
    const unit = state.units.find((u) => u.ownerId === USA)!;

    expect(assignCommander(sim.ctx, USA, officer.id, unit.id)).toBe(true);
    expect(commanderOfUnit(sim.ctx, unit)?.id).toBe(officer.id);
    expect(commanderOffenseBonus(sim.ctx, unit)).toBeGreaterThan(0);
  });

  it('moves an officer between units instead of double-assigning', () => {
    const { sim, state } = newGame();
    const [first, second] = state.commanders[USA]!.officers;
    const units = state.units.filter((u) => u.ownerId === USA);
    const unit = units[0]!;

    assignCommander(sim.ctx, USA, first!.id, unit.id);
    assignCommander(sim.ctx, USA, second!.id, unit.id);

    expect(first!.assignedUnitId).toBeNull();
    expect(second!.assignedUnitId).toBe(unit.id);
  });

  it('rejects assignment to a unit owned by another country', () => {
    const { sim, state } = newGame();
    const officer = state.commanders[USA]!.officers[0]!;
    const foreign = state.units.find((u) => u.ownerId !== USA);
    if (!foreign) return;

    expect(assignCommander(sim.ctx, USA, officer.id, foreign.id)).toBe(false);
    expect(officer.assignedUnitId).toBeNull();
  });

  it('frees an officer when the assigned unit is gone', () => {
    const { sim, state } = newGame();
    const officer = state.commanders[USA]!.officers[0]!;
    const unit = state.units.find((u) => u.ownerId === USA)!;
    assignCommander(sim.ctx, USA, officer.id, unit.id);

    unit.status = 'destroyed';
    sim.ctx.rebuildIndices();
    updateCommanders(sim.ctx);

    expect(officer.assignedUnitId).toBeNull();
  });
});

describe('warehouse panel data', () => {
  it('exposes capacity, stock and throughput for every tracked resource', () => {
    const { sim } = newGame();
    sim.advance(24);
    const warehouse = ensureWarehouseState(sim.ctx, USA);

    expect(warehouse.totalCapacity).toBeGreaterThan(0);
    expect(warehouse.efficiency).toBeGreaterThan(0);
    for (const id of WAREHOUSE_RESOURCES) {
      const resource = warehouse.resources[id]!;
      expect(resource.capacity).toBeGreaterThanOrEqual(0);
      expect(resource.stored).toBeLessThanOrEqual(resource.capacity);
      expect(resource.throughputPerHour).toBeGreaterThanOrEqual(0);
    }
  });
});

describe('operational screen wiring', () => {
  it('reads runtime state from the injected shell only', () => {
    const screens = read('../src/ui/operationalScreens.ts');

    expect(screens).not.toContain('window.aurexis');
    expect(screens).not.toContain('__aurexis');
    expect(screens).toContain('this.shell.sim');
    expect(screens).toContain('assignCommander(');
  });

  it('routes both operational entries through the config integration', () => {
    const integration = read('../src/ui/configScreensIntegration.ts');

    expect(integration).toContain('CommanderScreen');
    expect(integration).toContain('WarehouseScreen');
    expect(integration).toContain('data-aurexis-screen="commanders"');
    expect(integration).toContain('data-aurexis-screen="warehouse"');
    expect(integration).not.toContain('window.aurexis');
  });

  it('keeps the operational stylesheet loaded by the entry point', () => {
    expect(read('../src/main.ts')).toContain("import './styles/operational-screens.css';");
  });
});
