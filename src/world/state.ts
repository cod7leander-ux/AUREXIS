import type { ClockState } from '../core/time';
import type { RngState } from '../core/rng';
import { Rng } from '../core/rng';
import type { GameDatabase } from '../data/database';
import { latLonToWorld, worldToCellIndex } from '../geo/coords';
import { createLogger } from '../core/log';

const log = createLogger('state');

export const STATE_VERSION = 1;

export type RelationStatus = 'neutral' | 'war' | 'alliance' | 'nap' | 'sanctions' | 'trade';

export interface RelationState {
  opinion: number; // -100..100
  status: RelationStatus;
  sinceDay: number;
}

export interface TechnologyProgress {
  techId: string;
  progressHours: number;
}

export interface CountryState {
  id: string;
  resources: Record<string, number>;
  techs: string[];
  researching: TechnologyProgress | null;
  stability: number; // 0..100
  warWeariness: number; // 0..100
  isPlayer: boolean;
  /** Last daily economy report. */
  dailyIncome: number;
  dailyExpenses: number;
  lastDayTick: number;
  bankruptDays: number;
  /** Supply/industry multipliers derived from tech + buildings, recomputed daily. */
  modifiers: {
    combat: number;
    airCombat: number;
    groundCombat: number;
    navalCombat: number;
    detection: number;
    logistics: number;
    economy: number;
    research: number;
    production: number;
  };
}

export interface WarehouseResourceState {
  /** Maximum amount this country's depots can stage for this resource. */
  capacity: number;
  /** Amount currently staged and available to logistics this hour. */
  stored: number;
  /** Maximum amount that can be issued from depots per simulation hour. */
  throughputPerHour: number;
  /** Amount already issued during the current warehouse hour. */
  usedThisHour: number;
}

export interface CountryWarehouseState {
  countryId: string;
  resources: Record<string, WarehouseResourceState>;
  totalCapacity: number;
  efficiency: number;
  lastUpdatedTick: number;
}

/** A single officer that can be assigned to one live unit for real combat/logistics bonuses. */
export interface CommanderState {
  id: number;
  countryId: string;
  name: string;
  /** 1..5, drives the base stat spread and the UI rank label. */
  rank: number;
  offense: number;
  defense: number;
  logistics: number;
  experience: number;
  level: number;
  assignedUnitId: number | null;
}

export interface CountryCommanderRoster {
  countryId: string;
  officers: CommanderState[];
  nextId: number;
}

export interface AIState {
  focus: 'economy' | 'military' | 'research' | 'defense';
  threat: number;
  aggression: number;
  desiredTechId: string | null;
  desiredUnits: string[];
  objectives: Array<{ regionId: string; priority: number; kind: 'attack' | 'defend' }>;
  /** Last known enemy contacts (fog for AI). */
  contacts: SensorContact[];
  lastStrategicDay: number;
  lastOperationalTick: number;
  lastDiplomacyDay: number;
}

export interface RegionState {
  id: string;
  regionIndex: number;
  ownerId: string;
  controllerId: string;
  /** 0..1: controller's hold on the region. */
  control: number;
  contested: boolean;
  lastAttackerId: string | null;
  supply: number; // 0..1
  population: number;
  /** Tick when ownership last changed (for UI/AI). */
  changedTick: number;
}

export interface CityState {
  id: string;
  ownerId: string;
  regionId: string;
  population: number;
  economy: number;
  isCapital: boolean;
  coastal: boolean;
  supplyHub: boolean;
  queue: ProductionEntry[];
  changedTick: number;
}

export interface BuildingState {
  id: number;
  defId: string;
  ownerId: string;
  cityId: string | null;
  regionId: string;
  hp: number;
  maxHp: number;
  active: boolean;
  constructionHoursLeft: number;
  weaponCooldowns: number[];
}

export type ProductionKind = 'unit' | 'building';

export interface ProductionEntry {
  id: number;
  kind: ProductionKind;
  defId: string;
  cityId: string;
  /** Country that placed the order; capture cancels foreign orders. */
  ownerId: string;
  remainingHours: number;
  paid: boolean;
  /** For units: target deployment region (defaults to city region). */
  targetRegionId: string | null;
  count: number;
}

export type UnitStatus = 'idle' | 'moving' | 'engaged' | 'retreating' | 'resupplying' | 'deployed' | 'destroyed';

export type OrderType = 'move' | 'attack' | 'capture' | 'patrol' | 'intercept' | 'retreat' | 'support';

export interface UnitOrder {
  type: OrderType;
  x?: number;
  y?: number;
  targetId?: number;
  regionId?: string;
}

export interface UnitState {
  id: number;
  defId: string;
  ownerId: string;
  /** World position in km. */
  x: number;
  y: number;
  cell: number;
  hp: number;
  maxHp: number;
  fuel: number;
  maxFuel: number;
  ammo: number;
  maxAmmo: number;
  morale: number;
  readiness: number;
  status: UnitStatus;
  order: UnitOrder | null;
  path: number[];
  pathIndex: number;
  targetId: number | null;
  weaponCooldowns: number[];
  baseCityId: string | null;
  regionId: string | null;
  createdAtTick: number;
  lod: number;
  lastCombatTick: number;
  /** Progress toward capturing the current region, 0..1. */
  captureProgress: number;
  moving: boolean;
  /** Cached distance to destination, km. */
  distanceToGoal: number;
}

export interface WeatherState {
  regionId: string;
  temperature: number;
  precipitation: number;
  visibility: number;
  condition: 'clear' | 'rain' | 'snow' | 'storm' | 'fog';
  wind: number;
  lastDay: number;
}

export interface SensorContact {
  unitId: number;
  x: number;
  y: number;
  tick: number;
  domain: 'land' | 'air' | 'sea';
}

export interface FogState {
  visibility: Uint8Array;
  contacts: SensorContact[];
  lastSensorTick: number;
}

export interface EventState {
  lastFiredDay: Record<string, number>;
  firedOnce: string[];
  log: Array<{ tick: number; eventId: string; titleKey: string }>;
  modifiers: Array<{ id: string; countryId: string; resource: string; amountPerDay: number; untilDay: number }>;
}

export interface GameStats {
  unitsBuilt: number;
  unitsLost: number;
  regionsCaptured: number;
  battles: number;
  shotsFired: number;
}

export interface GameState {
  version: number;
  seed: number;
  clock: ClockState;
  playerCountryId: string;
  countries: Record<string, CountryState>;
  /** Operational stockpile/throughput state used by logistics resupply. */
  warehouse: Record<string, CountryWarehouseState>;
  /** Officer rosters, keyed by country id. */
  commanders: Record<string, CountryCommanderRoster>;
  regions: Record<string, RegionState>;
  cities: Record<string, CityState>;
  buildings: BuildingState[];
  units: UnitState[];
  nextEntityId: number;
  relations: Record<string, RelationState>;
  weather: Record<string, WeatherState>;
  fog: FogState;
  ai: Record<string, AIState>;
  production: ProductionEntry[];
  eventState: EventState;
  stats: GameStats;
  rng: RngState;
}

export function relationKey(a: string, b: string): string {
  return a < b ? `${a}|${b}` : `${b}|${a}`;
}

export interface NewGameOptions {
  seed?: number;
  playerCountryId?: string;
}

/** Build a fresh campaign state entirely from content data. */
export function createGameState(db: GameDatabase, options: NewGameOptions = {}): GameState {
  const seed = options.seed ?? 20270301;
  const rng = new Rng(seed);
  const playerCountryId = options.playerCountryId ?? db.config.playerCountryDefault;
  if (!db.countries.has(playerCountryId)) throw new Error(`unknown player country "${playerCountryId}"`);

  const countries: Record<string, CountryState> = {};
  for (const def of db.countries.all()) {
    const resources: Record<string, number> = {};
    for (const r of db.resources.all()) resources[r.id] = 0;
    for (const [rid, amount] of Object.entries(def.startingResources)) resources[rid] = amount;
    countries[def.id] = {
      id: def.id,
      resources,
      techs: [...def.startingTechs],
      researching: null,
      stability: 70,
      warWeariness: 0,
      isPlayer: def.id === playerCountryId,
      dailyIncome: 0,
      dailyExpenses: 0,
      lastDayTick: 0,
      bankruptDays: 0,
      modifiers: {
        combat: 0,
        airCombat: 0,
        groundCombat: 0,
        navalCombat: 0,
        detection: 0,
        logistics: 0,
        economy: 0,
        research: 0,
        production: 0,
      },
    };
  }

  const regions: Record<string, RegionState> = {};
  for (const def of db.regions.all()) {
    const regionIdx = db.regionIndex.get(def.id)!;
    const population = Math.round(
      (db.countries.get(def.countryId).population ?? 0) * def.populationShare,
    );
    regions[def.id] = {
      id: def.id,
      regionIndex: regionIdx,
      ownerId: def.countryId,
      controllerId: def.countryId,
      control: 1,
      contested: false,
      lastAttackerId: null,
      supply: 0.6,
      population,
      changedTick: 0,
    };
  }

  const cities: Record<string, CityState> = {};
  const buildings: BuildingState[] = [];
  const nextIdRef = { value: 1 };
  const allocId = (): number => nextIdRef.value++;

  for (const def of db.cities.all()) {
    const regionIdx = db.cityRegionIndex.get(def.id);
    if (regionIdx === undefined) continue;
    const regionId = db.regionOrder[regionIdx]!;
    cities[def.id] = {
      id: def.id,
      ownerId: def.countryId,
      regionId,
      population: def.population,
      economy: def.economy,
      isCapital: def.tier === 'capital',
      coastal: def.coastal,
      supplyHub: def.supplyHub,
      queue: [],
      changedTick: 0,
    };
    for (const bid of def.buildings) {
      const bdef = db.buildings.tryGet(bid);
      if (!bdef) continue;
      buildings.push({
        id: allocId(),
        defId: bid,
        ownerId: def.countryId,
        cityId: def.id,
        regionId,
        hp: bdef.hp,
        maxHp: bdef.hp,
        active: true,
        constructionHoursLeft: 0,
        weaponCooldowns: bdef.weaponIds?.map(() => 0) ?? [],
      });
    }
  }

  const units: UnitState[] = [];
  const spawnUnit = (
    ownerId: string,
    defId: string,
    x: number,
    y: number,
    opts: { baseCityId?: string | null; regionId?: string | null } = {},
  ): UnitState | null => {
    const def = db.units.tryGet(defId);
    if (!def) {
      log.warn(`spawn: unknown unit definition "${defId}"`);
      return null;
    }
    let px = x;
    let py = y;
    if (def.domain === 'sea') {
      const water = db.map.nearestWaterCell({ x, y }, 8);
      if (water < 0) return null;
      const c = db.map.cellCenter(water);
      px = c.x;
      py = c.y;
    } else if (def.domain === 'land') {
      const land = db.map.nearestLandCell({ x, y }, 6);
      if (land < 0) return null;
      const c = db.map.cellCenter(land);
      px = c.x;
      py = c.y;
    }
    const cell = worldToCellIndex({ x: px, y: py }, db.map.grid);
    const unit: UnitState = {
      id: allocId(),
      defId,
      ownerId,
      x: px,
      y: py,
      cell,
      hp: def.hp,
      maxHp: def.hp,
      fuel: def.fuelCapacity,
      maxFuel: def.fuelCapacity,
      ammo: def.ammoCapacity,
      maxAmmo: def.ammoCapacity,
      morale: 70,
      readiness: 0.85,
      status: 'idle',
      order: null,
      path: [],
      pathIndex: 0,
      targetId: null,
      weaponCooldowns: def.weaponIds.map(() => 0),
      baseCityId: opts.baseCityId ?? null,
      regionId: opts.regionId ?? db.map.regionIdAtCell(cell),
      createdAtTick: 0,
      lod: 1,
      lastCombatTick: -999,
      captureProgress: 0,
      moving: false,
      distanceToGoal: 0,
    };
    units.push(unit);
    return unit;
  };

  for (const country of db.countries.all()) {
    for (const force of country.startingForces) {
      let city = country.capitalCityId;
      if (force.at !== 'capital') {
        if (db.cities.has(force.at)) city = force.at;
        else if (db.regions.has(force.at)) {
          const regionIdx = db.regionIndex.get(force.at)!;
          const cells = db.regionCells[regionIdx] ?? [];
          for (let i = 0; i < force.count; i++) {
            const cell = cells[(i * 7 + 3) % Math.max(1, cells.length)];
            if (cell === undefined) continue;
            const c = db.map.cellCenter(cell);
            spawnUnit(country.id, force.defId, c.x, c.y, { regionId: force.at });
          }
          continue;
        }
      }
      const cdef = db.cities.tryGet(city);
      if (!cdef) continue;
      const p = latLonToWorld({ lat: cdef.lat, lon: cdef.lon });
      for (let i = 0; i < force.count; i++) {
        const jitterX = (rng.next() - 0.5) * db.map.grid.cellWidthKm * 1.5;
        const jitterY = (rng.next() - 0.5) * db.map.grid.cellHeightKm * 1.5;
        spawnUnit(country.id, force.defId, p.x + jitterX, p.y + jitterY, { baseCityId: city });
      }
    }
  }

  // Initial relations: neutral with slight deterministic variance; no wars.
  const relations: Record<string, RelationState> = {};
  const countryIds = db.countryOrder;
  for (let i = 0; i < countryIds.length; i++) {
    for (let j = i + 1; j < countryIds.length; j++) {
      relations[relationKey(countryIds[i]!, countryIds[j]!)] = {
        opinion: Math.round(rng.range(-12, 12)),
        status: 'neutral',
        sinceDay: 0,
      };
    }
  }

  const weather: Record<string, WeatherState> = {};
  for (const def of db.regions.all()) {
    weather[def.id] = {
      regionId: def.id,
      temperature: 15,
      precipitation: 0,
      visibility: 1,
      condition: 'clear',
      wind: 5,
      lastDay: -1,
    };
  }

  const ai: Record<string, AIState> = {};
  for (const def of db.countries.all()) {
    if (def.id === playerCountryId) continue;
    ai[def.id] = {
      focus: 'economy',
      threat: 0,
      aggression: def.aiProfile === 'aggressive' ? 0.7 : def.aiProfile === 'defensive' ? 0.2 : 0.45,
      desiredTechId: null,
      desiredUnits: [],
      objectives: [],
      contacts: [],
      lastStrategicDay: -1,
      lastOperationalTick: -1,
      lastDiplomacyDay: -1,
    };
  }

  const visibility = new Uint8Array(db.map.cellCount);
  const state: GameState = {
    version: STATE_VERSION,
    seed,
    clock: {
      tick: 0,
      totalMinutes: 0,
      speed: 1,
      paused: true,
    },
    playerCountryId,
    countries,
    warehouse: {},
    commanders: {},
    regions,
    cities,
    buildings,
    units,
    nextEntityId: nextIdRef.value,
    relations,
    weather,
    fog: { visibility, contacts: [], lastSensorTick: -1 },
    ai,
    production: [],
    eventState: { lastFiredDay: {}, firedOnce: [], log: [], modifiers: [] },
    stats: { unitsBuilt: 0, unitsLost: 0, regionsCaptured: 0, battles: 0, shotsFired: 0 },
    rng: rng.save(),
  };

  return state;
}

/** Number of live units owned by a country. */
export function countUnits(state: GameState, countryId: string): number {
  let n = 0;
  for (const u of state.units) if (u.ownerId === countryId) n++;
  return n;
}

export function isAtWar(state: GameState, a: string, b: string): boolean {
  if (a === b) return false;
  return state.relations[relationKey(a, b)]?.status === 'war';
}

export function getRelation(state: GameState, a: string, b: string): RelationState {
  const rel = state.relations[relationKey(a, b)];
  if (!rel) throw new Error(`no relation "${a}" / "${b}"`);
  return rel;
}

export function isAllied(state: GameState, a: string, b: string): boolean {
  if (a === b) return true;
  return state.relations[relationKey(a, b)]?.status === 'alliance';
}
