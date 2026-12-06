import { clamp } from '../core/util';
import type { GameContext } from './context';
import type { CommanderState, CountryCommanderRoster, UnitState } from '../world/state';

/**
 * Commander (officer) layer.
 *
 * Commanders are a thin, optional modifier source on top of the existing
 * simulation. Each commander belongs to a country and may be assigned to one
 * live unit. When assigned, the commander's stats are read by combat and
 * logistics through the helpers at the bottom of this file, which return
 * neutral values when a unit has no commander. A game with nobody assigned
 * behaves exactly as it did before commanders existed.
 */

/** Experience needed to reach each level (index = level - 1). */
const LEVEL_XP = [0, 120, 300, 560, 920, 1400, 2040, 2880, 3960, 5320];
export const MAX_COMMANDER_LEVEL = LEVEL_XP.length;

const OFFENSE_PER_POINT = 0.05; // +5% attack bonus per offense point
const DEFENSE_PER_POINT = 0.045; // -4.5% incoming damage per defense point
const LOGISTICS_FLOOR_PER_POINT = 0.04; // readiness floor per logistics point
const LEVEL_SCALE = 0.08; // each level beyond 1 adds 8% to offense/defense

const FIRST_NAMES = ['Adan', 'Besar', 'Caine', 'Dara', 'Esen', 'Faruk', 'Galen', 'Hale', 'Iver', 'Juno', 'Kael', 'Lira', 'Mira', 'Noor', 'Oran', 'Pell', 'Rook', 'Sael', 'Toran', 'Vane'];
const LAST_NAMES = ['Ashford', 'Brandt', 'Calder', 'Dray', 'Ellory', 'Fenn', 'Garrick', 'Holt', 'Ivarsen', 'Kessler', 'Lund', 'Marek', 'Novak', 'Orlov', 'Pryce', 'Quill', 'Rennick', 'Stroud', 'Thorne', 'Voss'];

/** Deterministic string hash (FNV-1a). The simulation never uses Math.random. */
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
  for (let i = 1; i < LEVEL_XP.length; i++) {
    if (experience >= (LEVEL_XP[i] ?? Infinity)) level = i + 1;
    else break;
  }
  return level;
}

function makeCommander(countryId: string, id: number, seed: number): CommanderState {
  const rank = 1 + ((seed >> 3) % 5);
  return {
    id,
    countryId,
    name: `${FIRST_NAMES[seed % FIRST_NAMES.length]} ${LAST_NAMES[(seed >> 11) % LAST_NAMES.length]}`,
    rank,
    offense: clamp(rank + ((seed >> 5) % 3), 1, 9),
    defense: clamp(rank + ((seed >> 7) % 3), 1, 9),
    logistics: clamp(1 + ((seed >> 9) % 4), 1, 9),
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
    roster.officers.push(makeCommander(countryId, roster.nextId++, hash(`${countryId}:${i}`)));
  }
}

/** Seed every country's roster once (simulation start). Existing rosters are kept. */
export function seedAllCommanders(ctx: GameContext): void {
  ctx.state.commanders ??= {};
  for (const countryId of Object.keys(ctx.state.countries)) {
    seedCommanders(ctx, countryId, countryId === ctx.state.playerCountryId ? 5 : 3);
  }
}

export function commanderById(ctx: GameContext, countryId: string, commanderId: number): CommanderState | null {
  return ctx.state.commanders?.[countryId]?.officers.find((c) => c.id === commanderId) ?? null;
}

/** Commander currently assigned to a unit, or null. */
export function commanderOfUnit(ctx: GameContext, unit: UnitState): CommanderState | null {
  const roster = ctx.state.commanders?.[unit.ownerId];
  if (!roster) return null;
  for (const officer of roster.officers) {
    if (officer.assignedUnitId === unit.id) return officer;
  }
  return null;
}

/**
 * Assign a commander to a unit (or pass null to unassign). A commander holds
 * one unit and a unit one commander. Returns false when the commander or unit
 * does not belong to the country.
 */
export function assignCommander(ctx: GameContext, countryId: string, commanderId: number, unitId: number | null): boolean {
  const roster = ctx.state.commanders?.[countryId];
  const commander = roster?.officers.find((c) => c.id === commanderId);
  if (!roster || !commander) return false;
  if (unitId !== null) {
    const unit = ctx.unitIndex.get(unitId);
    if (!unit || unit.ownerId !== countryId) return false;
    for (const other of roster.officers) {
      if (other.id !== commanderId && other.assignedUnitId === unitId) other.assignedUnitId = null;
    }
  }
  commander.assignedUnitId = unitId;
  return true;
}

/** Hourly upkeep: free commanders whose unit died, refresh levels. */
export function updateCommanders(ctx: GameContext): void {
  ctx.state.commanders ??= {};
  for (const roster of Object.values(ctx.state.commanders)) {
    for (const commander of roster.officers) {
      if (commander.assignedUnitId !== null && !ctx.unitIndex.has(commander.assignedUnitId)) {
        commander.assignedUnitId = null;
      }
      commander.level = levelForExperience(commander.experience);
    }
  }
}

/** Grant experience to the commander of a unit that just fired. Safe with no commander. */
export function awardCommanderExperience(ctx: GameContext, unit: UnitState, amount: number): void {
  const commander = commanderOfUnit(ctx, unit);
  if (!commander) return;
  commander.experience += amount;
  commander.level = levelForExperience(commander.experience);
}

// ---- Modifier helpers read by the base simulation (0 without a commander) ----

function levelMultiplier(commander: CommanderState): number {
  return 1 + (commander.level - 1) * LEVEL_SCALE;
}

/** Extra attack bonus from the attacker's commander. */
export function commanderOffenseBonus(ctx: GameContext, unit: UnitState): number {
  const commander = commanderOfUnit(ctx, unit);
  return commander ? commander.offense * OFFENSE_PER_POINT * levelMultiplier(commander) : 0;
}

/** Incoming-damage reduction (0..0.4) from the target's commander. */
export function commanderDefenseFactor(ctx: GameContext, unit: UnitState): number {
  const commander = commanderOfUnit(ctx, unit);
  return commander ? clamp(commander.defense * DEFENSE_PER_POINT * levelMultiplier(commander), 0, 0.4) : 0;
}

/** Readiness floor (0..0.5) from the commander's logistics stat. */
export function commanderReadinessFloor(ctx: GameContext, unit: UnitState): number {
  const commander = commanderOfUnit(ctx, unit);
  return commander ? clamp(commander.logistics * LOGISTICS_FLOOR_PER_POINT, 0, 0.5) : 0;
}
