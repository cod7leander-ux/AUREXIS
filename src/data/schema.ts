/**
 * AUREXIS content schemas (Phase 1).
 *
 * Everything gameplay-relevant is defined here as plain serializable data.
 * Gameplay code only ever sees these definitions; it never contains
 * country/vehicle-specific logic. Phase 2 replaces values, not code.
 */
import type { LatLon } from '../geo/coords';

export type Domain = 'land' | 'air' | 'sea';
export type UnitCategory = 'ground' | 'air' | 'naval' | 'airDefense';
export type ResourceId = string;
/** Sparse resource cost/amount map. */
export type Amounts = Record<ResourceId, number>;

export const UNIT_CATEGORIES: readonly UnitCategory[] = ['ground', 'air', 'naval', 'airDefense'];
export const DOMAINS: readonly Domain[] = ['land', 'air', 'sea'];

export type ResourceCategory = 'currency' | 'fuel' | 'material' | 'manpower' | 'industry' | 'strategic';

export interface ResourceDef {
  id: string;
  nameKey: string;
  category: ResourceCategory;
  /** Base trade value, used for AI budgeting and deficits. */
  value: number;
  /** Whether the resource can be stored without a cap (currency does). */
  uncapped?: boolean;
  icon?: string;
}

export type WeaponCategory =
  | 'cannon'
  | 'autocannon'
  | 'machinegun'
  | 'atgm'
  | 'artillery'
  | 'rocketArtillery'
  | 'sam'
  | 'aam'
  | 'ashm'
  | 'torpedo'
  | 'bomb'
  | 'depthCharge'
  | 'ciws';

export interface WeaponDef {
  id: string;
  nameKey: string;
  category: WeaponCategory;
  /** Domains this weapon can engage. */
  targets: Domain[];
  rangeKm: number;
  minRangeKm?: number;
  /** Base damage per hit against unarmoured targets. */
  damage: number;
  /** Armour penetration in arbitrary armour points. */
  penetration: number;
  /** 0..1 hit chance before modifiers. */
  accuracy: number;
  /** Rounds fired per engagement (salvo size). */
  salvo: number;
  ammoResource: ResourceId;
  ammoPerSalvo: number;
  reloadMinutes: number;
  /** Whether this weapon can intercept incoming aircraft/missiles. */
  interceptsAir?: boolean;
  /** Bonus multiplier when firing at air targets. */
  antiAirMultiplier?: number;
  /** Minimum target altitude for SAM engagement (m) - 0 for none. */
  maxAltitude?: number;
  vfxId: string;
  audioEventId: string;
  /** Optional AI hint of intended role. */
  roleTag?: string;
}

export type SensorType = 'radar' | 'visual' | 'ir' | 'sonar' | 'satellite' | 'ew' | 'acoustic';

export interface SensorDef {
  id: string;
  nameKey: string;
  type: SensorType;
  rangeKm: number;
  /** Detection efficiency 0..1 per domain. */
  detect: Record<Domain, number>;
  /** Passive sensors do not reveal the emitter. */
  passive?: boolean;
  /** Ignores this fraction of target stealth. */
  counterStealth?: number;
}

export interface UnitDef {
  id: string;
  nameKey: string;
  category: UnitCategory;
  domain: Domain;
  /** Free-form role used by AI and UI filters: 'mbt', 'fighter', 'frigate'... */
  role: string;
  cost: Amounts;
  /** Hours of production time in a suitable facility. */
  buildTimeHours: number;
  /** Money per day while active. */
  maintenance: number;
  hp: number;
  armor: number;
  speedKmh: number;
  /** Max distance on a full tank (km), used for fuel consumption derivation. */
  operationalRangeKm: number;
  fuelCapacity: number;
  ammoCapacity: number;
  /** Supply points consumed per day. */
  supplyUse: number;
  sensorIds: string[];
  weaponIds: string[];
  requiresTechs: string[];
  /** Building definitions that can produce this unit. */
  producedBy: string[];
  /** 0..1 signature reduction. */
  stealth: number;
  /** km of visual detection. */
  visionKm: number;
  /** Can take control of regions. */
  canCapture: boolean;
  /** Transport capacity in supply points (0 = none). */
  transportCapacity: number;
  /** Altitude band used by air-defence engagement (m). */
  altitude?: number;
  visualAssetId: string;
  audioPrefix: string;
  /** AI production weight; higher = more attractive relative to cost. */
  aiWeight: number;
  crew?: number;
  tags?: string[];
}

export type BuildingCategory =
  | 'residential'
  | 'industrial'
  | 'military'
  | 'logistics'
  | 'energy'
  | 'communications'
  | 'research'
  | 'infrastructure'
  | 'airport'
  | 'port'
  | 'radar'
  | 'airDefense'
  | 'headquarters';

export interface BuildingDef {
  id: string;
  nameKey: string;
  category: BuildingCategory;
  cost: Amounts;
  buildTimeHours: number;
  hp: number;
  upkeep: number;
  /** Supply points produced per day. */
  supplyOutput: number;
  /** Extra storage per resource (0/undefined = none). */
  storage: Amounts;
  /** Resource production per day (negative = consumption). */
  production: Amounts;
  /** Money income per day. */
  income: number;
  /** Unit categories this building may produce. */
  producesCategories: UnitCategory[];
  /** Explicit unit whitelist; empty = any of producesCategories with requirements met. */
  producesUnits: string[];
  detectionKm: number;
  requiresTechs: string[];
  /** Placement rule. */
  placement: 'land' | 'coast';
  visualAssetId: string;
  /** Whether the installation counts as a military base for deployment. */
  isBase: boolean;
  /** Unit domains this installation can host/deploy. */
  hostsCategories?: UnitCategory[];
  /** Fixed defensive weapons (e.g. static SAM sites). */
  weaponIds?: string[];
  /** Fixed sensors. */
  sensorIds?: string[];
  /** Supply propagation radius in km. */
  logisticsRange?: number;
  /** Additive research speed bonus (0.35 = +35%). */
  researchBonus?: number;
  aiWeight: number;
}

export interface CountryDef {
  id: string;
  nameKey: string;
  adjectiveKey: string;
  flagAssetId: string;
  color: string;
  capitalCityId: string;
  government: string;
  population: number;
  gdp: number;
  /** Starting stockpile; missing resources start at zero. */
  startingResources: Amounts;
  startingTechs: string[];
  aiProfile: 'balanced' | 'defensive' | 'aggressive' | 'economic';
  /** Territory claim polygon(s) as [lon, lat] pairs. */
  territory: Array<Array<[number, number]>>;
  startingForces: Array<{ defId: string; count: number; at: string }>;
  /** Multiplier on tax income. */
  taxRate: number;
  playable: boolean;
}

export interface RegionDef {
  id: string;
  nameKey: string;
  countryId: string;
  /** Voronoi anchor: cells inside the country go to the nearest anchor. */
  anchor: LatLon;
  /** Rural population weight (used to distribute population). */
  populationShare: number;
  /** Natural resource yield per day. */
  resources: Amounts;
  /** Terrain flavour for AI/UI; actual terrain comes from the map grid. */
  terrain: string;
  strategicValue: number;
}

export type CityTier = 'capital' | 'major' | 'medium' | 'small';

export interface CityDef {
  id: string;
  nameKey: string;
  countryId: string;
  lat: number;
  lon: number;
  population: number;
  tier: CityTier;
  economy: number;
  /** Building definition ids present at start. */
  buildings: string[];
  /** Whether the city can host naval production. */
  coastal: boolean;
  supplyHub: boolean;
}

export type TechCategory = 'military' | 'industry' | 'logistics' | 'intelligence' | 'economy';

export interface TechEffects {
  /** Multiplier additions, e.g. 0.1 = +10%. */
  combat?: number;
  airCombat?: number;
  groundCombat?: number;
  navalCombat?: number;
  detection?: number;
  logistics?: number;
  economy?: number;
  research?: number;
  production?: number;
}

export interface TechDef {
  id: string;
  nameKey: string;
  descriptionKey: string;
  category: TechCategory;
  cost: Amounts;
  timeHours: number;
  prerequisites: string[];
  unlocksUnits: string[];
  unlocksBuildings: string[];
  effects: TechEffects;
  /** AI desirability weight. */
  aiWeight: number;
}

export interface SensorContacts {
  // reserved for future sensor specialization
  [key: string]: never;
}

export interface EventEffect {
  type: 'resource' | 'relation' | 'stability' | 'morale' | 'spawn' | 'notification';
  /** Country selector: country id, or "*" for all, or "atWar" resolver. */
  target?: string;
  resource?: ResourceId;
  amount?: number;
  relationDelta?: number;
  unitDefId?: string;
  count?: number;
  textKey?: string;
}

export interface EventDef {
  id: string;
  titleKey: string;
  bodyKey: string;
  weight: number;
  cooldownDays: number;
  /** Earliest day number. */
  minDay?: number;
  /** Requires any war to exist. */
  requiresWar?: boolean;
  /** Requires the player country to be at peace. */
  requiresPeace?: boolean;
  effects: EventEffect[];
  once?: boolean;
}

export type AssetType =
  | 'sprite'
  | 'tileset'
  | 'texture'
  | 'icon'
  | 'animation'
  | 'vfx'
  | 'sound'
  | 'music'
  | 'ui';

export interface AssetDef {
  id: string;
  type: AssetType;
  /** Repo-relative path. In Phase 1 dev assets this may be null (fallback). */
  path: string | null;
  width?: number;
  height?: number;
  /** Pivot/origin as a fraction of the image (0..1). */
  pivot?: { x: number; y: number };
  /** Animation frame names (frame-based sprite sheets). */
  frames?: string[];
  /** LOD variant asset ids. */
  lod?: string[];
  /** Fallback drawing used while no final asset exists. */
  fallback: {
    shape: 'rect' | 'circle' | 'triangle' | 'diamond' | 'hex' | 'silhouette';
    color: string;
    accent?: string;
  };
  /** Sound/VFX loop metadata. */
  loop?: boolean;
  /** Free-form authoring notes for Phase 2. */
  notes?: string;
}

/** Raw map file: terrain grid only. Ownership and regions derive from data. */
export interface WorldMapFile {
  version: number;
  seed: number;
  cols: number;
  rows: number;
  /** One string per row, one char per cell. */
  terrain: string[];
  legend: Record<string, TerrainCode>;
}

export type TerrainCode =
  | 'ocean'
  | 'coast'
  | 'plains'
  | 'forest'
  | 'desert'
  | 'mountain'
  | 'tundra'
  | 'swamp'
  | 'urban';

export interface TerrainDef {
  /** Registry id; always equal to `code`. */
  id: string;
  code: TerrainCode;
  /** Marks the code as a single-char grid symbol. */
  symbol: string;
  nameKey: string;
  /** Relative movement cost. 1 = normal. */
  moveCost: number;
  /** Combat cover bonus 0..1. */
  cover: number;
  /** Supply propagation multiplier. */
  supplyFactor: number;
  passableLand: boolean;
  passableSea: boolean;
  color: string;
  /** Buildings/facilities allowed on this terrain. */
  buildable: boolean;
}

/** Visual effect catalogue entry (presentation-only; simulation emits ids). */
export interface VfxDef {
  id: string;
  nameKey: string;
  durationMs: number;
  shape: 'circle' | 'triangle' | 'diamond' | 'rect';
  color: string;
  accent?: string;
}

/** Audio catalogue entry (presentation-only; simulation emits ids). */
export interface AudioDef {
  id: string;
  nameKey: string;
  category: 'weapon' | 'unit' | 'ui' | 'music' | 'ambient';
  loop: boolean;
}

export interface WorldConfig {
  version: number;
  startDate: { year: number; month: number; day: number };
  playerCountryDefault: string;
  /** Simulation tuning constants (data, not magic numbers in systems). */
  tuning: {
    taxBaseMultiplier: number;
    supplyConsumptionMultiplier: number;
    captureRatePerHour: number;
    attritionRatePerHour: number;
    repairRatePerDay: number;
  };
}
