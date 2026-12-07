/**
 * Strategic installation markers.
 *
 * The four AUREXIS map reference sheets show every settlement carrying
 * readable iconography: airfields, harbours, military bases, industrial
 * districts, radar stations and air-defence sites. The renderer previously
 * drew one generic urban cluster plus a text label, so a major airbase and a
 * farming town were visually identical at every zoom level.
 *
 * This module turns data the game already owns (the live building list and the
 * static city definitions) into a ranked, zoom-aware marker set. It is pure:
 * no canvas, no DOM, no simulation mutation, so it can be unit tested on node
 * and reused by the world map, the minimap and the country-selection map.
 *
 * Presentation only. Nothing here affects movement, combat, supply or saves.
 */
import type { GameDatabase } from '../data/database';
import type { BuildingState, GameState } from '../world/state';

/** Installation classes the map can draw, in ascending strategic weight. */
export type MarkerKind =
  | 'settlement'
  | 'industry'
  | 'logistics'
  | 'radar'
  | 'airDefense'
  | 'port'
  | 'airfield'
  | 'base'
  | 'capital';

/**
 * Zoom bands, matching the terrain baker's three levels.
 *
 * `world` is the strategic overview (reference sheet 2), `regional` is the
 * operational view, `tactical` is the close battlefield view (sheet 1).
 */
export type MarkerBand = 'world' | 'regional' | 'tactical';

/** Camera zoom (screen px per world km) at which each band begins. */
export const BAND_MIN_ZOOM: Record<MarkerBand, number> = {
  world: 0,
  regional: 0.14,
  tactical: 0.62,
};

export interface InstallationMarker {
  kind: MarkerKind;
  /** City this installation belongs to. */
  cityId: string;
  /** Owner at build time; the renderer re-reads ownership each frame. */
  countryId: string;
  /** World position in km. */
  x: number;
  y: number;
  /** Map cell, used for fog visibility lookups. */
  cell: number;
  /** Lowest zoom band at which this marker should be drawn. */
  band: MarkerBand;
  /** 0..1 strategic weight; higher wins when the draw budget is full. */
  weight: number;
  /** Ring offset so several installations around one city do not overlap. */
  slot: number;
  /** True while any contributing building is still under construction. */
  underConstruction: boolean;
}

/** Marker draw budget per band, keeping the frame cost bounded on phones. */
export const MARKER_BUDGET: Record<MarkerBand, number> = {
  world: 90,
  regional: 220,
  tactical: 420,
};

const KIND_WEIGHT: Record<MarkerKind, number> = {
  capital: 1,
  base: 0.82,
  airfield: 0.78,
  port: 0.72,
  airDefense: 0.6,
  radar: 0.55,
  logistics: 0.5,
  industry: 0.42,
  settlement: 0.3,
};

const KIND_BAND: Record<MarkerKind, MarkerBand> = {
  capital: 'world',
  base: 'regional',
  airfield: 'regional',
  port: 'regional',
  airDefense: 'tactical',
  radar: 'tactical',
  logistics: 'tactical',
  industry: 'tactical',
  settlement: 'regional',
};

/** Map a building definition category/id onto the marker it contributes to. */
export function markerKindForBuilding(defId: string, category: string): MarkerKind | null {
  switch (category) {
    case 'airport':
      return 'airfield';
    case 'port':
      return 'port';
    case 'radar':
    // Communications and intelligence sites are sensor installations.
    case 'communications':
      return 'radar';
    case 'airDefense':
      return 'airDefense';
    case 'logistics':
      return 'logistics';
    case 'industrial':
    case 'energy':
      return 'industry';
    case 'headquarters':
      return 'base';
    case 'military':
      // Shipyards read as harbour infrastructure on the reference sheets.
      return defId.includes('shipyard') ? 'port' : 'base';
    default:
      return null;
  }
}

/** Band for a settlement marker, derived from its tier. */
export function bandForCityTier(tier: string): MarkerBand {
  if (tier === 'capital' || tier === 'major') return 'world';
  if (tier === 'medium') return 'regional';
  return 'tactical';
}

function settlementWeight(tier: string, population: number): number {
  const tierBase = tier === 'capital' ? 1 : tier === 'major' ? 0.74 : tier === 'medium' ? 0.52 : 0.34;
  // Population nudges within the tier so the biggest city of a tier wins ties.
  const popBoost = Math.min(0.18, Math.log10(Math.max(1, population)) / 46);
  return Math.min(1, tierBase + popBoost);
}

export interface MarkerBuildOptions {
  /** Restrict to one owner (used by the country-selection preview). */
  countryId?: string;
}

/**
 * Build the full marker set for a campaign.
 *
 * Called when the campaign starts and whenever the building count changes, not
 * per frame. The result is sorted by descending weight so a renderer can take
 * the first N markers of a band and stay inside its budget.
 */
export function buildInstallationMarkers(
  db: GameDatabase,
  state: GameState,
  options: MarkerBuildOptions = {},
): InstallationMarker[] {
  const byCity = new Map<string, BuildingState[]>();
  for (const building of state.buildings) {
    if (!building.cityId) continue;
    let list = byCity.get(building.cityId);
    if (!list) {
      list = [];
      byCity.set(building.cityId, list);
    }
    list.push(building);
  }

  const markers: InstallationMarker[] = [];
  for (const def of db.cities.all()) {
    const cityState = state.cities[def.id];
    const ownerId = cityState?.ownerId ?? def.countryId;
    if (options.countryId && ownerId !== options.countryId) continue;
    const cell = db.cityCell.get(def.id);
    if (cell === undefined) continue;
    const centre = db.map.cellCenter(cell);
    const population = cityState?.population ?? def.population;

    const isCapital = def.tier === 'capital';
    markers.push({
      kind: isCapital ? 'capital' : 'settlement',
      cityId: def.id,
      countryId: ownerId,
      x: centre.x,
      y: centre.y,
      cell,
      band: isCapital ? 'world' : bandForCityTier(def.tier),
      weight: settlementWeight(def.tier, population),
      slot: 0,
      underConstruction: false,
    });

    // One marker per installation class, not per building, so a city with six
    // factories shows a single industry icon instead of a cluttered pile.
    const kinds = new Map<MarkerKind, boolean>();
    for (const building of byCity.get(def.id) ?? []) {
      const bdef = db.buildings.tryGet(building.defId);
      if (!bdef) continue;
      const kind = markerKindForBuilding(bdef.id, bdef.category);
      if (!kind) continue;
      const pending = building.constructionHoursLeft > 0;
      // A finished installation outranks a site still under construction.
      kinds.set(kind, (kinds.get(kind) ?? true) && pending);
    }

    let slot = 1;
    for (const [kind, underConstruction] of kinds) {
      markers.push({
        kind,
        cityId: def.id,
        countryId: ownerId,
        x: centre.x,
        y: centre.y,
        cell,
        band: KIND_BAND[kind],
        weight: KIND_WEIGHT[kind] * (underConstruction ? 0.7 : 1),
        slot: slot++,
        underConstruction,
      });
    }
  }

  markers.sort((a, b) => b.weight - a.weight || (a.cityId < b.cityId ? -1 : a.cityId > b.cityId ? 1 : a.slot - b.slot));
  return markers;
}

/** Band currently in view for a camera zoom. */
export function bandForZoom(zoom: number): MarkerBand {
  if (zoom >= BAND_MIN_ZOOM.tactical) return 'tactical';
  if (zoom >= BAND_MIN_ZOOM.regional) return 'regional';
  return 'world';
}

/** True when a marker is legible at this zoom band. */
export function markerVisibleInBand(marker: InstallationMarker, band: MarkerBand): boolean {
  if (band === 'tactical') return true;
  if (band === 'regional') return marker.band !== 'tactical';
  return marker.band === 'world';
}

/**
 * Markers to draw for one zoom level, already culled, ranked and budgeted.
 * `visible` lets the caller apply fog without this module knowing about it.
 */
export function selectMarkers(
  markers: readonly InstallationMarker[],
  zoom: number,
  visible?: (marker: InstallationMarker) => boolean,
): InstallationMarker[] {
  const band = bandForZoom(zoom);
  const budget = MARKER_BUDGET[band];
  const out: InstallationMarker[] = [];
  for (const marker of markers) {
    if (out.length >= budget) break;
    if (!markerVisibleInBand(marker, band)) continue;
    if (visible && !visible(marker)) continue;
    out.push(marker);
  }
  return out;
}
