/**
 * Static content bundle. The only module that knows where content lives on
 * disk; everything else receives a built GameDatabase. In Phase 2 these imports
 * can be swapped for streamed/fetched content without touching gameplay code.
 */
import resourcesJson from '../../data/resources.json';
import weaponsJson from '../../data/weapons.json';
import sensorsJson from '../../data/sensors.json';
import unitsJson from '../../data/units.json';
import buildingsJson from '../../data/buildings.json';
import techsJson from '../../data/techs.json';
import countriesJson from '../../data/countries.json';
import regionsJson from '../../data/regions.json';
import citiesJson from '../../data/cities.json';
import eventsJson from '../../data/events.json';
import assetsJson from '../../data/assets.json';
import terrainJson from '../../data/terrain.json';
import vfxJson from '../../data/vfx.json';
import audioJson from '../../data/audio.json';
import configJson from '../../data/config.json';
import worldJson from '../../data/map/world.json';
import roadsJson from '../../data/map/roads.json';
import facilityBuildingsJson from '../../data/facilities/buildings.json';
import facilityAssetsJson from '../../data/facilities/assets.json';

import type {
  AssetDef,
  AudioDef,
  BuildingDef,
  CityDef,
  CountryDef,
  EventDef,
  RegionDef,
  ResourceDef,
  SensorDef,
  TechDef,
  TerrainDef,
  UnitDef,
  VfxDef,
  WeaponDef,
  WorldConfig,
  WorldMapFile,
} from './schema';

export interface RoadLink {
  a: string;
  b: string;
  type: string;
}

export interface RawContent {
  resources: ResourceDef[];
  weapons: WeaponDef[];
  sensors: SensorDef[];
  units: UnitDef[];
  buildings: BuildingDef[];
  techs: TechDef[];
  countries: CountryDef[];
  regions: RegionDef[];
  cities: CityDef[];
  events: EventDef[];
  assets: AssetDef[];
  terrain: TerrainDef[];
  vfx: VfxDef[];
  audio: AudioDef[];
  config: WorldConfig;
  map: WorldMapFile;
  roads: RoadLink[];
}

/**
 * Append extra definitions to a base list. An id that already exists in the
 * base is skipped, so the facility catalogue can never duplicate or override a
 * definition that shipped earlier.
 */
function mergeById<T extends { id: string }>(base: T[], extra: T[]): T[] {
  const seen = new Set(base.map((item) => item.id));
  return [...base, ...extra.filter((item) => !seen.has(item.id))];
}

export function rawContent(): RawContent {
  return {
    resources: resourcesJson as unknown as ResourceDef[],
    weapons: weaponsJson as unknown as WeaponDef[],
    sensors: sensorsJson as unknown as SensorDef[],
    units: unitsJson as unknown as UnitDef[],
    buildings: mergeById(
      buildingsJson as unknown as BuildingDef[],
      facilityBuildingsJson as unknown as BuildingDef[],
    ),
    techs: techsJson as unknown as TechDef[],
    countries: countriesJson as unknown as CountryDef[],
    regions: regionsJson as unknown as RegionDef[],
    cities: citiesJson as unknown as CityDef[],
    events: eventsJson as unknown as EventDef[],
    assets: mergeById(assetsJson as unknown as AssetDef[], facilityAssetsJson as unknown as AssetDef[]),
    terrain: terrainJson as unknown as TerrainDef[],
    vfx: vfxJson as unknown as VfxDef[],
    audio: audioJson as unknown as AudioDef[],
    config: configJson as unknown as WorldConfig,
    map: worldJson as unknown as WorldMapFile,
    roads: (roadsJson as unknown as { links: RoadLink[] }).links ?? [],
  };
}
