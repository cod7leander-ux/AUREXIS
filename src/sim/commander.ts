import { clamp } from '../core/util';
import type { GameContext } from './context';
import type {
  CommanderState,
  CountryCommanderRoster,
  UnitState,
} from '../world/state';

/**
 * Commander (officer) layer.
 *
 * Commanders are a thin, optional modifier source on top of the existing
 * simulation. Each commander belongs to a country and may be assigned to one
 * live unit. When assigned, the commander's stats are read by combat and
 * logistics through the small helpers at the bottom of this file, which return
 * neutral values when a unit has no commander. Nothing in the base simulation
 * is rewritten: a game with an empty commander roster behaves exactly as before.
 */

export const COMMANDER_STATS = ['offense', 'defense', 'logistics', 'experience'] as const;
export type CommanderStat = (typeof COMMANDER_STATS)[number];

/** Experience needed to reach the next level (index = current level - 1). */
const LEVEL_XP = [0, 120, 300, 560, 920, 1400, 2040, 2880, 3960, 5320];
const MAX_LEVEL = LEVEL_XP.length;

/** How much each point of a stat is worth to the systems that read it. */
const OFFENSE_PER_POINT = 0.05; // +5% attack tech bonus per offense point
const DEFENSE_PER_POINT = 0.045; // -4.5% incoming effective damage per defense point
const LOGI_READINESS_FLOOR = 0.04; // readiness floor added per logistics point

/** Deterministic officer name parts; no Math.random in the simulation. */
const FIRST = ['Adan', 'Besar', 'Caine', 'Dara', 'Esen', 'Faruk', 'Galen', 'Hale', 'Iver', 'Juno', 'Kael', 'Lira', 'M稀'.slice(0, 0) + 'Mira', 'Noor', 'Oran', 'Pell', 'Rook', 'Sael', 'T越'.slice(0, 0) + 'Toran', 'Vane'];
const RANKS = ['rank.lieutenant', 'rank.captain', 'rank.major', 'rank.colonel', 'rank.general'];

function hash(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function ensureCommanderRoster(ctx: GameContext, countryId: string): CountryCommanderRoster {
  ctx.state.commanders ??= {};
  let roster = ctx.state.commanders[countryId];
  if (!roster) {
    roster = { countryId, officers: [], nextId: 1 };
    ctx.state.commanders[countryId] = roster;
  }
  return roster;
}

export function levelForExperience(experience: number): number {
  let level = 1;
  for (let i = 1; i < MAX_LEVEL; i++) {
    if (experience >= (LEVEL_XP[i] ?? Infinity)) level = i + 1;
    else break;
  }
  return level;
}

function makeCommander(countryId: string, id: number, seed: number): CommanderState {
  const first = FIRST[seed % FIRST.length] ?? 'Adan';
  const rankIndex = (seed >> 3) % RANKS.length;
  // Stats spread 1..6 deterministically, biased by rank.
  const base = 1 + rankIndex;
  const offense = clamp(base + ((seed >> 5) % 3), 1, 9);
  const defense = clamp(base + ((seed >> 7) % 3), 1, 9);
  const logistics = clamp(1 + ((seed >> 9) % 4), 1, 9);
  return {
    id,
    countryId,
    name: `${first}`,
    rankKey: RANKS[rankIndex] ?? 'rank.captain',
    offense,
    defense,
    logistics,
    experience: 0,
    level: 1,
    assignedUnitId: null,
  };
}

/** Seed a starting officer pool for a country that has none yet. */
export function seedCommanders(ctx: GameContext, countryId: string, count = 4): void {
  const roster = ensureCommanderRoster(ctx, countryId);
  if (roster.officers.length > 0) return;
  for (let i = 0; i < count; i++) {
    const seed = hash(`${countryId}:${i}`);
    const commander = makeCommander(countryId, roster.nextId++, seed);
    roster.officers.push(commander);
  }
}

/** Seed every country's roster once (called on simulation start). */
export function seedAllCommanders(ctx: GameContext): void {
  ctx.state.commanders ??= {};
  for (const countryId of Object.keys(ctx.state.countries)) {
    seedCommanders(ctx, countryId, countryId === ctx.state.playerCountryId ? 5 : 3);
  }
}

export function commanderById(ctx: GameContext, countryId: string, commanderId: number): CommanderState | null {
  const roster = ctx.state.commanders?.[countryId];
  if (!roster) return null;
  return roster.officers.find((c) => c.id === commanderId) ?? null;
}

/** Commander currently assigned to a unit, or null. */
export function commanderOfUnit(ctx: GameContext, unit: UnitState): CommanderState | null {
  const roster = ctx.state.commanders?.[unit.ownerId];
  if (!roster) return null;
  return roster.officers.find((c) => c.assignedUnitId === unit.id) ?? null;
}

/**
 * Assign a commander to a unit. A commander can hold only one unit and a unit
 * only one commander, so both sides are cleared first. Returns false if the
 * commander or unit does not belong to the country.
 */
export function assignCommander(ctx: GameContext, countryId: string, commanderId: number, unitId: number | null): boolean {
  const roster = ctx.state.commanders?.[countryId];
  if (!roster) return false;
  const commander = roster.officers.find((c) => c.id === commanderId);
  if (!commander) return false;
  if (unitId !== null) {
    const unit = ctx.unitIndex.get(unitId);
    if (!unit || unit.ownerId !== countryId) return false;
    // Free any other commander that held this unit.
    for (const other of roster.officers) {
      if (other.id !== commanderId && other.assignedUnitId === unitId) other.assignedUnitId = null;
    }
  }
  commander.assignedUnitId = unitId;
  return true;
}

/** Drop assignments pointing at units that no longer exist (hourly upkeep). */
export function updateCommanders(ctx: GameContext): void {
  ctx.state.commanders ??= {};
  for (const roster of Object.values(ctx.state.commanders)) {
    for (const commander of roster.officers) {
      if (commander.assignedUnitId !== null && !ctx.unitIndex.has(commander.assignedUnitId)) {
        commander.assignedUnitId = null;
      }
      const newLevel = levelForExperience(commander.experience);
      if (newLevel !== commander.level) commander.level = newLevel;
    }
  }
}

/**
 * Award combat experience to the commander of a unit that just fought. Called
 * from combat; safe to call for units with no commander.
 */
export function awardCommanderExperience(ctx: GameContext, unit: UnitState, amount: number): void {
  const commander = commanderOfUnit(ctx, unit);
  if (!commander) return;
  commander.experience += amount;
  const level = levelForExperience(commander.experience);
  if (level !== commander.level) {
    commander.level = level;
    ctx.events.emit('ui:notify', { textKey: 'commander.promoted', params: { name: commander.name }, level: 'info' });
  }
}

// ---- Modifier helpers read by the base simulation (neutral without a commander) ----

/** Extra attack tech bonus from the unit's commander (0 when none). */
export function commanderOffenseBonus(ctx: GameContext, unit: UnitState): number {
  const commander = commanderOfUnit(ctx, unit);
  if (!commander) return 0;
  const levelScale = 1 + (commander.level - 1) * 0.08;
  return commander.offense * OFFENSE_PER_POINT * levelScale;
}

/** Incoming-damage reduction factor (0..~0.4) from the target's commander. */
export function commanderDefenseFactor(ctx: GameContext, unit: UnitState): number {
  const commander = commanderOfUnit(ctx, unit);
  if (!commander) return 0;
  const levelScale = 1 + (commander.level - 1) * 0.08;
  return clamp(commander.defense * DEFENSE_PER_POINT * levelScale, 0, 0.4);
}

/** Readiness floor contributed by the commander's logistics stat. */
export function commanderReadinessFloor(ctx: GameContext, unit: UnitState): number {
  const commander = commanderOfUnit(ctx, unit);
  if (!commander) return 0;
  return clamp(commander.logistics * LOGI_READINESS_FLOOR, 0, 0.5);
}
