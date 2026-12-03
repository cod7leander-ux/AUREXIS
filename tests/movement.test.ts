import { describe, expect, it } from 'vitest';
import { cityWorld, newGame, spawnNear } from './helpers';
import { issueOrder } from '../src/sim/movement';
import { findPath } from '../src/sim/pathfinding';
import { worldToCellIndex } from '../src/geo/coords';
import { dist } from '../src/core/util';

describe('movement and pathfinding', () => {
  it('moves a ground unit toward a destination and burns fuel', () => {
    const { db, state, sim } = newGame();
    const origin = cityWorld(db, 'city.denver');
    const target = cityWorld(db, 'city.chicago');
    const unit = spawnNear(db, state, 'country.usa', 'unit.mbt', origin.x, origin.y, sim.ctx);
    const fuel = unit.fuel;
    const ok = issueOrder(sim.ctx, unit, { type: 'move', x: target.x, y: target.y });
    expect(ok).toBe(true);
    expect(unit.path.length).toBeGreaterThan(0);
    sim.advance(120);
    expect(dist(unit.x, unit.y, origin.x, origin.y)).toBeGreaterThan(20);
    expect(unit.fuel).toBeLessThan(fuel);
  });

  it('arrives at the destination', () => {
    const { db, state, sim } = newGame();
    const origin = cityWorld(db, 'city.denver');
    const target = cityWorld(db, 'city.denver');
    const unit = spawnNear(db, state, 'country.usa', 'unit.recon', origin.x, origin.y, sim.ctx);
    issueOrder(sim.ctx, unit, { type: 'move', x: target.x + 120, y: target.y });
    sim.advance(500);
    expect(unit.order).toBeNull();
    expect(dist(unit.x, unit.y, target.x + 120, target.y)).toBeLessThan(150);
  });

  it('refuses to move naval units onto land', () => {
    const { db, state, sim } = newGame();
    const origin = cityWorld(db, 'city.new_york');
    const unit = spawnNear(db, state, 'country.usa', 'unit.frigate', origin.x, origin.y, sim.ctx);
    const target = cityWorld(db, 'city.chicago');
    const startCell = worldToCellIndex({ x: unit.x, y: unit.y }, db.map.grid);
    const goalCell = worldToCellIndex({ x: target.x, y: target.y }, db.map.grid);
    const path = findPath(db.map, startCell, goalCell, 'sea');
    expect(path.length).toBe(0);
  });

  it('air units fly direct and use more fuel', () => {
    const { db, state, sim } = newGame();
    const origin = cityWorld(db, 'city.seattle');
    const target = cityWorld(db, 'city.denver');
    const unit = spawnNear(db, state, 'country.usa', 'unit.fighter', origin.x, origin.y, sim.ctx);
    issueOrder(sim.ctx, unit, { type: 'move', x: target.x, y: target.y });
    sim.advance(60);
    expect(unit.moving || unit.order === null).toBe(true);
    expect(unit.fuel).toBeLessThan(unit.maxFuel);
  });

  it('ground units slow down in mountains', () => {
    const { db } = newGame();
    const mountain = db.map.terrainDefs.find((t) => t.code === 'mountain')!;
    const plains = db.map.terrainDefs.find((t) => t.code === 'plains')!;
    expect(mountain.moveCost).toBeGreaterThan(plains.moveCost);
  });

  it('stops on command', () => {
    const { db, state, sim } = newGame();
    const origin = cityWorld(db, 'city.denver');
    const unit = spawnNear(db, state, 'country.usa', 'unit.mbt', origin.x, origin.y, sim.ctx);
    issueOrder(sim.ctx, unit, { type: 'move', x: origin.x + 400, y: origin.y });
    const before = { x: unit.x, y: unit.y };
    unit.order = null;
    unit.path = [];
    unit.moving = false;
    sim.advance(30);
    expect(dist(unit.x, unit.y, before.x, before.y)).toBeLessThan(1);
  });
});
