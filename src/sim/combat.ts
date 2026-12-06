import { clamp, dist } from '../core/util';
import type { WeaponDef, Domain } from '../data/schema';
import type { GameContext } from './context';
import { isAtWar } from '../world/state';
import type { BuildingState, UnitState } from '../world/state';
import { maxWeaponRange } from './movement';
import { awardCommanderExperience, commanderDefenseFactor, commanderOffenseBonus } from './commander';
import type { WorldPoint } from '../geo/coords';
import { cellCenterWorld } from '../geo/coords';

/**
 * Generic combat resolution over weapon definitions. No unit-specific code:
 * every engagement is driven by range, accuracy, penetration, armour, morale,
 * readiness, supply, terrain cover, technology and commander modifiers.
 */

interface TargetCandidate {
  id: number;
  x: number;
  y: number;
  domain: Domain;
  hp: number;
  armor: number;
  cover: number;
}

const BUCKET_KM = 300;

class SpatialHash {
  private buckets = new Map<string, TargetCandidate[]>();

  private key(x: number, y: number): string {
    return `${Math.floor(x / BUCKET_KM)},${Math.floor(y / BUCKET_KM)}`;
  }

  insert(t: TargetCandidate): void {
    const k = this.key(t.x, t.y);
    let arr = this.buckets.get(k);
    if (!arr) {
      arr = [];
      this.buckets.set(k, arr);
    }
    arr.push(t);
  }

  query(x: number, y: number, radiusKm: number, out: TargetCandidate[]): void {
    out.length = 0;
    const minX = Math.floor((x - radiusKm) / BUCKET_KM);
    const maxX = Math.floor((x + radiusKm) / BUCKET_KM);
    const minY = Math.floor((y - radiusKm) / BUCKET_KM);
    const maxY = Math.floor((y + radiusKm) / BUCKET_KM);
    for (let bx = minX; bx <= maxX; bx++) {
      for (let by = minY; by <= maxY; by++) {
        const arr = this.buckets.get(`${bx},${by}`);
        if (!arr) continue;
        for (const t of arr) {
          if (Math.abs(t.x - x) <= radiusKm && Math.abs(t.y - y) <= radiusKm) out.push(t);
        }
      }
    }
  }
}

export function updateCombat(ctx: GameContext): void {
  const state = ctx.state;
  const hash = new SpatialHash();
  for (const unit of state.units) {
    if (unit.status === 'destroyed') continue;
    const def = ctx.db.units.get(unit.defId);
    hash.insert({
      id: unit.id,
      x: unit.x,
      y: unit.y,
      domain: def.domain,
      hp: unit.hp,
      armor: def.armor,
      cover: ctx.db.map.terrainAtCell(unit.cell).cover,
    });
  }

  const candidates: TargetCandidate[] = [];
  for (const unit of state.units) {
    if (unit.status === 'destroyed') continue;
    if (unit.lod > 1 && (state.clock.tick + unit.id) % unit.lod !== 0) continue;
    const def = ctx.db.units.get(unit.defId);
    const country = state.countries[unit.ownerId]!;

    // Weapon cooldowns tick down once per minute.
    for (let i = 0; i < unit.weaponCooldowns.length; i++) {
      unit.weaponCooldowns[i] = Math.max(0, (unit.weaponCooldowns[i] ?? 0) - 1);
    }

    const range = Math.max(2, maxWeaponRange(ctx, unit));
    hash.query(unit.x, unit.y, range, candidates);

    for (let wi = 0; wi < def.weaponIds.length; wi++) {
      const weapon = ctx.db.weapons.tryGet(def.weaponIds[wi]!);
      if (!weapon) continue;
      if ((unit.weaponCooldowns[wi] ?? 0) > 0) continue;
      if (unit.ammo < weapon.ammoPerSalvo) continue;

      const target = selectTarget(ctx, unit, weapon, candidates);
      if (!target) continue;

      fireWeapon(
        ctx,
        unit,
        weapon,
        target,
        country.modifiers.combat + domainTechBonus(country.modifiers, def.domain) + commanderOffenseBonus(ctx, unit),
      );
      unit.weaponCooldowns[wi] = weapon.reloadMinutes;
      unit.ammo = Math.max(0, unit.ammo - weapon.ammoPerSalvo);
      state.stats.shotsFired++;
      awardCommanderExperience(ctx, unit, 1);
      unit.lastCombatTick = state.clock.tick;
      if (unit.status === 'idle' && !unit.order) unit.status = 'engaged';
    }
  }

  // Static defences (SAM sites, naval batteries) fire at hostile air/naval units.
  for (const building of state.buildings) {
    if (!building.active || building.hp <= 0) continue;
    const def = ctx.db.buildings.get(building.defId);
    if (!def.weaponIds || def.weaponIds.length === 0) continue;
    const pos = ctx.db.map.cellCenter(ctx.db.cityCell.get(building.cityId ?? '') ?? 0);
    const country = state.countries[building.ownerId];
    if (!country) continue;
    for (const wid of def.weaponIds) {
      const weapon = ctx.db.weapons.tryGet(wid);
      if (!weapon) continue;
      const idx = def.weaponIds.indexOf(wid);
      building.weaponCooldowns[idx] = Math.max(0, (building.weaponCooldowns[idx] ?? 0) - 1);
      if ((building.weaponCooldowns[idx] ?? 0) > 0) continue;
      hash.query(pos.x, pos.y, weapon.rangeKm, candidates);
      let best: TargetCandidate | null = null;
      let bestScore = Infinity;
      for (const c of candidates) {
        if (c.domain === 'land') continue;
        if (!weapon.targets.includes(c.domain)) continue;
        if (!isAtWar(state, building.ownerId, state.units.find((u) => u.id === c.id)?.ownerId ?? '')) continue;
        const d = dist(pos.x, pos.y, c.x, c.y);
        if (d > weapon.rangeKm || d < (weapon.minRangeKm ?? 0)) continue;
        const score = d + c.hp * 0.001;
        if (score < bestScore) {
          bestScore = score;
          best = c;
        }
      }
      if (!best) continue;
      const targetUnit = ctx.unitIndex.get(best!.id);
      if (!targetUnit) continue;
      resolveHits(ctx, null, country.modifiers.combat, weapon, best, targetUnit);
      building.weaponCooldowns[idx] = weapon.reloadMinutes;
    }
  }

  cleanupDestroyed(ctx);
}

function domainTechBonus(
  mods: { combat: number; airCombat: number; groundCombat: number; navalCombat: number },
  domain: Domain,
): number {
  if (domain === 'air') return mods.airCombat;
  if (domain === 'sea') return mods.navalCombat;
  return mods.groundCombat;
}

function selectTarget(
  ctx: GameContext,
  attacker: UnitState,
  weapon: WeaponDef,
  candidates: TargetCandidate[],
): TargetCandidate | null {
  const state = ctx.state;
  let best: TargetCandidate | null = null;
  let bestScore = Infinity;
  for (const c of candidates) {
    if (c.id === attacker.id) continue;
    if (!weapon.targets.includes(c.domain)) continue;
    const targetUnit = ctx.unitIndex.get(c.id);
    if (!targetUnit) continue;
    if (targetUnit.ownerId === attacker.ownerId) continue;
    if (!isAtWar(state, attacker.ownerId, targetUnit.ownerId)) continue;
    // Prefer the unit already targeted (focus fire), then the closest/weakest.
    const d = dist(attacker.x, attacker.y, c.x, c.y);
    if (d > weapon.rangeKm) continue;
    if (weapon.minRangeKm && d < weapon.minRangeKm) continue;
    const preferred = attacker.targetId === c.id ? -500 : 0;
    const score = preferred + d + c.hp * 0.02;
    if (score < bestScore) {
      bestScore = score;
      best = c;
    }
  }
  return best;
}

function fireWeapon(
  ctx: GameContext,
  attacker: UnitState,
  weapon: WeaponDef,
  target: TargetCandidate,
  techBonus: number,
): void {
  const targetUnit = ctx.unitIndex.get(target.id);
  if (!targetUnit) return;

  ctx.events.emit('combat:volley', {
    attackerId: attacker.id,
    targetId: target.id,
    weaponId: weapon.id,
    x: target.x,
    y: target.y,
  });
  ctx.events.emit('audio:play', { eventId: weapon.audioEventId, x: attacker.x, y: attacker.y });

  resolveHits(ctx, attacker, techBonus, weapon, target, targetUnit);
}

function resolveHits(
  ctx: GameContext,
  attacker: UnitState | null,
  techBonus: number,
  weapon: WeaponDef,
  target: TargetCandidate,
  targetUnit: UnitState,
): void {
  const state = ctx.state;
  const morale = attacker ? attacker.morale : 70;
  const readiness = attacker ? attacker.readiness : 0.8;
  const accuracy = clamp(weapon.accuracy * (0.6 + 0.4 * readiness) * (0.75 + 0.25 * (morale / 100)), 0.03, 0.98);
  const targetCountry = state.countries[targetUnit.ownerId];
  const defenseTech = targetCountry ? targetCountry.modifiers.combat : 0;
  const cover = target.cover;
  const armorRatio = clamp(target.armor / Math.max(1, weapon.penetration * 1.55), 0, 0.85);
  const attackMult = weapon.targets.includes('air') ? weapon.antiAirMultiplier ?? 1 : 1;

  let hits = 0;
  for (let i = 0; i < Math.max(1, weapon.salvo); i++) {
    if (ctx.rng.chance(accuracy)) hits++;
  }
  if (hits === 0) {
    ctx.events.emit('combat:miss', {
      attackerId: attacker?.id ?? -1,
      targetId: targetUnit.id,
      weaponId: weapon.id,
      x: target.x,
      y: target.y,
    });
    return;
  }
  const damagePerHit =
    weapon.damage *
    (1 - armorRatio) *
    (1 - cover * 0.35) *
    (1 + techBonus) *
    (1 - defenseTech * 0.5) *
    (1 - commanderDefenseFactor(ctx, targetUnit)) *
    attackMult;
  const damage = Math.max(1, hits * damagePerHit);
  targetUnit.hp -= damage;
  targetUnit.morale = clamp(targetUnit.morale - damage / Math.max(20, targetUnit.maxHp) * 12, 0, 100);
  targetUnit.readiness = clamp(targetUnit.readiness - damage / Math.max(50, targetUnit.maxHp) * 0.25, 0.05, 1);
  state.stats.battles++;

  ctx.events.emit('combat:hit', {
    attackerId: attacker?.id ?? -1,
    targetId: targetUnit.id,
    weaponId: weapon.id,
    damage,
    x: target.x,
    y: target.y,
  });
  ctx.events.emit('vfx:spawn', { vfxId: 'vfx.explosion.small', x: target.x, y: target.y });

  if (targetUnit.hp <= 0 && targetUnit.status !== 'destroyed') destroyUnit(ctx, targetUnit);
}

export function destroyUnit(ctx: GameContext, unit: UnitState): void {
  const state = ctx.state;
  unit.status = 'destroyed';
  unit.hp = 0;
  unit.order = null;
  ctx.unitIndex.delete(unit.id);
  state.stats.unitsLost++;
  if (state.countries[unit.ownerId]) {
    state.countries[unit.ownerId]!.stability = clamp(state.countries[unit.ownerId]!.stability - 0.15, 0, 100);
  }
  ctx.events.emit('unit:destroyed', {
    unitId: unit.id,
    defId: unit.defId,
    ownerId: unit.ownerId,
    x: unit.x,
    y: unit.y,
  });
  ctx.events.emit('vfx:spawn', {
    vfxId: ctx.db.units.get(unit.defId).domain === 'sea' ? 'vfx.water.impact' : 'vfx.explosion.medium',
    x: unit.x,
    y: unit.y,
  });
  // Survivors of the same owner in range take a small morale hit.
  for (const other of state.units) {
    if (other === unit || other.status === 'destroyed') continue;
    if (other.ownerId !== unit.ownerId) continue;
    if (dist(other.x, other.y, unit.x, unit.y) < 120) {
      other.morale = clamp(other.morale - 2, 0, 100);
    }
  }
}

function cleanupDestroyed(ctx: GameContext): void {
  const state = ctx.state;
  if (!state.units.some((u) => u.status === 'destroyed')) return;
  state.units = state.units.filter((u) => u.status !== 'destroyed');
  ctx.rebuildIndices();
}

/** Strength heuristic used by AI/UI: 0..∞ (rough combat power). */
export function unitPower(ctx: GameContext, unit: UnitState): number {
  const def = ctx.db.units.get(unit.defId);
  let weaponPower = 0;
  for (const wid of def.weaponIds) {
    const w = ctx.db.weapons.tryGet(wid);
    if (w) weaponPower += (w.damage * w.salvo * w.accuracy) / Math.max(1, w.reloadMinutes);
  }
  return (def.hp / 100 + weaponPower / 50 + def.armor / 50) * (0.4 + unit.readiness) * (0.7 + unit.morale / 200);
}

/** Buildings that can be engaged from the air (Phase 1: SAM sites only return fire). */
export function buildingPosition(ctx: GameContext, building: BuildingState): WorldPoint {
  const cell = ctx.db.cityCell.get(building.cityId ?? '') ?? 0;
  return cellCenterWorld(cell, ctx.db.map.grid);
}
