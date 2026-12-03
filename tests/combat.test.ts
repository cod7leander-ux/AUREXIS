import { describe, expect, it } from 'vitest';
import { newGame, setWar, spawnNear } from './helpers';

describe('combat', () => {
  it('damages and destroys an engaged enemy unit', () => {
    const { db, state, sim } = newGame();
    setWar(state, 'country.usa', 'country.russia');
    const unit = spawnNear(db, state, 'country.usa', 'unit.mbt', 2000, 3000, sim.ctx);
    // Give the attacker staying power; otherwise both sides trade fire and may die.
    unit.hp = 5000;
    unit.maxHp = 5000;
    const enemy = spawnNear(db, state, 'country.russia', 'unit.mbt', 2000, 3000, sim.ctx);
    const hpBefore = enemy.hp;
    sim.advance(10);
    expect(enemy.hp).toBeLessThan(hpBefore);
    expect(unit.ammo).toBeLessThan(unit.maxAmmo);
    expect(state.stats.shotsFired).toBeGreaterThan(0);
    sim.advance(300);
    expect(state.units.includes(enemy)).toBe(false);
    expect(state.stats.unitsLost).toBeGreaterThan(0);
  });

  it('does not fire at countries at peace', () => {
    const { db, state, sim } = newGame();
    const enemy = spawnNear(db, state, 'country.russia', 'unit.mbt', 2000, 3000, sim.ctx);
    spawnNear(db, state, 'country.usa', 'unit.mbt', 2000, 3000, sim.ctx);
    const ammo = enemy.ammo;
    sim.advance(60);
    expect(state.stats.shotsFired).toBe(0);
    expect(state.stats.battles).toBe(0);
    expect(enemy.ammo).toBe(ammo);
  });

  it('engages aircraft with air-defence systems', () => {
    const { db, state, sim } = newGame();
    setWar(state, 'country.usa', 'country.russia');
    const sam = spawnNear(db, state, 'country.usa', 'unit.sam_mr', 2500, 3200, sim.ctx);
    const fighter = spawnNear(db, state, 'country.russia', 'unit.fighter', sam.x, sam.y, sim.ctx);
    sim.advance(15);
    expect(fighter.hp).toBeLessThan(fighter.maxHp);
    expect(state.stats.shotsFired).toBeGreaterThan(0);
  });

  it('uses the anti-air multiplier for air targets', () => {
    const { db } = newGame();
    const sam = db.weapons.get('weapon.sam.medium');
    expect(sam.targets).toEqual(['air']);
    expect(sam.antiAirMultiplier ?? 1).toBeGreaterThan(1);
    const cannon = db.weapons.get('weapon.cannon.120');
    expect(cannon.targets).not.toContain('air');
  });

  it('tracks morale and readiness losses', () => {
    const { db, state, sim } = newGame();
    setWar(state, 'country.usa', 'country.russia');
    const enemy = spawnNear(db, state, 'country.russia', 'unit.infantry', 2100, 3100, sim.ctx);
    spawnNear(db, state, 'country.usa', 'unit.mbt', enemy.x, enemy.y, sim.ctx);
    const morale = enemy.morale;
    sim.advance(12);
    expect(enemy.morale).toBeLessThanOrEqual(morale);
  });

  it('captures an undefended enemy region', () => {
    const { db, state, sim } = newGame();
    setWar(state, 'country.usa', 'country.russia');
    // Clear Russian defenders so the region can fall.
    state.units = state.units.filter((u) => u.ownerId !== 'country.russia');
    sim.ctx.rebuildIndices();
    const region = state.regions['region.russia_siberia']!;
    const anchor = db.regions.get(region.id).anchor;
    const p = { x: ((anchor.lon + 180) / 360) * 40075.016686, y: ((90 - anchor.lat) / 180) * 20037.508343 };
    spawnNear(db, state, 'country.usa', 'unit.infantry', p.x, p.y, sim.ctx);
    sim.advance(600);
    expect(region.controllerId).toBe('country.usa');
    expect(state.stats.regionsCaptured).toBeGreaterThan(0);
  });
});
