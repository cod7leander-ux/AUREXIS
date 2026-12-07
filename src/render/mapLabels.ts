/**
 * Strategic map labels.
 *
 * The reference maps use a clear typographic hierarchy: country names at world
 * zoom, capitals and major settlements at regional zoom. At tactical zoom the
 * main renderer already prints the city name on its own city sprite, so this
 * overlay draws nothing there: drawing a second copy produced duplicated city
 * names and a country plate sitting on top of the capital's base cluster.
 * This module derives the hierarchy from live game data without changing
 * simulation, save data or the main renderer.
 */
import type { GameDatabase } from '../data/database';
import type { GameState } from '../world/state';

export type MapLabelKind = 'country' | 'capital' | 'city';
export type LabelBand = 'world' | 'regional' | 'tactical';

export const LABEL_BUDGET: Record<LabelBand, number> = {
  world: 70,
  regional: 160,
  tactical: 360,
};

export interface MapLabel {
  kind: MapLabelKind;
  id: string;
  /** Translation key for the label text. */
  nameKey: string;
  countryId: string;
  x: number;
  y: number;
  cell: number;
  band: LabelBand;
  /** Higher labels win when the draw budget or collision pass drops items. */
  weight: number;
}

const TIER_WEIGHT: Record<string, number> = {
  capital: 0.92,
  major: 0.7,
  medium: 0.48,
  town: 0.3,
};

export function labelBandForZoom(zoom: number): LabelBand {
  if (zoom >= 0.62) return 'tactical';
  if (zoom >= 0.14) return 'regional';
  return 'world';
}

/**
 * Exactly one tier of labels per zoom band:
 * - world: country names only;
 * - regional: capitals and major cities only (no country plates over them);
 * - tactical: nothing, the renderer's own city names take over.
 */
export function labelVisibleInBand(label: MapLabel, band: LabelBand): boolean {
  if (band === 'tactical') return false;
  return label.band === band;
}

function populationWeight(population: number): number {
  return Math.min(0.2, Math.log10(Math.max(1, population)) / 44);
}

function cityWeight(tier: string, population: number): number {
  return Math.min(1, (TIER_WEIGHT[tier] ?? 0.24) + populationWeight(population));
}

/** Build every potential label once for the current campaign state. */
export function buildMapLabels(db: GameDatabase, state: GameState): MapLabel[] {
  const labels: MapLabel[] = [];
  const countryPopulation = new Map<string, number>();
  for (const city of db.cities.all()) {
    const live = state.cities[city.id];
    const ownerId = live?.ownerId ?? city.countryId;
    countryPopulation.set(ownerId, (countryPopulation.get(ownerId) ?? 0) + (live?.population ?? city.population));
  }

  for (const country of db.countries.all()) {
    const capital = db.cities.tryGet(country.capitalCityId);
    if (!capital) continue;
    const cell = db.cityCell.get(capital.id);
    if (cell === undefined) continue;
    const centre = db.map.cellCenter(cell);
    const live = state.cities[capital.id];
    const ownerId = live?.ownerId ?? country.id;
    labels.push({
      kind: 'country',
      id: country.id,
      nameKey: country.nameKey,
      countryId: ownerId,
      x: centre.x,
      y: centre.y,
      cell,
      band: 'world',
      weight: 0.82 + populationWeight(countryPopulation.get(country.id) ?? capital.population),
    });
  }

  for (const city of db.cities.all()) {
    const cell = db.cityCell.get(city.id);
    if (cell === undefined) continue;
    const centre = db.map.cellCenter(cell);
    const live = state.cities[city.id];
    const ownerId = live?.ownerId ?? city.countryId;
    const tier = city.tier;
    const isCapital = tier === 'capital';
    labels.push({
      kind: isCapital ? 'capital' : 'city',
      id: city.id,
      nameKey: city.nameKey,
      countryId: ownerId,
      x: centre.x,
      y: centre.y,
      cell,
      band: isCapital || tier === 'major' ? 'regional' : 'tactical',
      weight: cityWeight(tier, live?.population ?? city.population),
    });
  }

  labels.sort((a, b) => b.weight - a.weight || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return labels;
}

export function selectLabels(
  labels: readonly MapLabel[],
  zoom: number,
  visible?: (label: MapLabel) => boolean,
): MapLabel[] {
  const band = labelBandForZoom(zoom);
  const budget = LABEL_BUDGET[band];
  const out: MapLabel[] = [];
  for (const label of labels) {
    if (out.length >= budget) break;
    if (!labelVisibleInBand(label, band)) continue;
    if (visible && !visible(label)) continue;
    out.push(label);
  }
  return out;
}
