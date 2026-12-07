import { describe, expect, it } from 'vitest';
import {
  bandForZoom,
  buildInstallationMarkers,
  markerKindForBuilding,
  markerVisibleInBand,
  selectMarkers,
  BAND_MIN_ZOOM,
  MARKER_BUDGET,
} from '../src/render/mapMarkers';
import { testDb, newGame } from './helpers';

describe('markerKindForBuilding', () => {
  it('maps airport category to airfield', () => {
    expect(markerKindForBuilding('building.airbase', 'airport')).toBe('airfield');
  });
  it('maps port category to port', () => {
    expect(markerKindForBuilding('building.naval_base', 'port')).toBe('port');
  });
  it('maps shipyard to port regardless of category', () => {
    expect(markerKindForBuilding('building.shipyard', 'military')).toBe('port');
  });
  it('maps radar category to radar', () => {
    expect(markerKindForBuilding('building.radar_station', 'radar')).toBe('radar');
  });
  it('maps industrial to industry', () => {
    expect(markerKindForBuilding('building.industrial_plant', 'industrial')).toBe('industry');
  });
  it('maps headquarters to base', () => {
    expect(markerKindForBuilding('building.hq', 'headquarters')).toBe('base');
  });
  it('returns null for residential buildings', () => {
    expect(markerKindForBuilding('building.residential', 'residential')).toBeNull();
  });
});

describe('bandForZoom', () => {
  it('returns world at very low zoom', () => {
    expect(bandForZoom(0.01)).toBe('world');
  });
  it('returns regional at the regional threshold', () => {
    expect(bandForZoom(BAND_MIN_ZOOM.regional)).toBe('regional');
  });
  it('returns tactical at the tactical threshold', () => {
    expect(bandForZoom(BAND_MIN_ZOOM.tactical)).toBe('tactical');
  });
});

describe('markerVisibleInBand', () => {
  it('world markers are visible in world band only', () => {
    const m = { band: 'world' } as Parameters<typeof markerVisibleInBand>[0];
    expect(markerVisibleInBand(m, 'world')).toBe(true);
    expect(markerVisibleInBand(m, 'regional')).toBe(true);
    expect(markerVisibleInBand(m, 'tactical')).toBe(true);
  });
  it('tactical markers are hidden in world and regional band', () => {
    const m = { band: 'tactical' } as Parameters<typeof markerVisibleInBand>[0];
    expect(markerVisibleInBand(m, 'world')).toBe(false);
    expect(markerVisibleInBand(m, 'regional')).toBe(false);
    expect(markerVisibleInBand(m, 'tactical')).toBe(true);
  });
});

describe('buildInstallationMarkers', () => {
  it('produces at least one marker per city', () => {
    const db = testDb();
    const { state } = newGame('country.usa', db);
    const markers = buildInstallationMarkers(db, state);
    const cityIds = new Set(db.cities.all().map((c) => c.id));
    const markerCities = new Set(markers.map((m) => m.cityId));
    for (const id of cityIds) {
      expect(markerCities.has(id), `missing marker for city ${id}`).toBe(true);
    }
  });

  it('marks capitals with kind=capital at world band', () => {
    const db = testDb();
    const { state } = newGame('country.usa', db);
    const markers = buildInstallationMarkers(db, state);
    const capitals = markers.filter((m) => m.kind === 'capital');
    expect(capitals.length).toBeGreaterThan(0);
    for (const cap of capitals) {
      expect(cap.band).toBe('world');
    }
  });

  it('sorts markers by descending weight', () => {
    const db = testDb();
    const { state } = newGame('country.usa', db);
    const markers = buildInstallationMarkers(db, state);
    for (let i = 1; i < markers.length; i++) {
      expect(markers[i - 1]!.weight).toBeGreaterThanOrEqual(markers[i]!.weight);
    }
  });

  it('filters by country when option is set', () => {
    const db = testDb();
    const { state } = newGame('country.usa', db);
    const usaMarkers = buildInstallationMarkers(db, state, { countryId: 'country.usa' });
    for (const m of usaMarkers) {
      expect(m.countryId).toBe('country.usa');
    }
  });

  it('assigns installation markers to their city at correct band', () => {
    const db = testDb();
    const { state } = newGame('country.usa', db);
    const markers = buildInstallationMarkers(db, state);
    const hqMarkers = markers.filter((m) => m.kind === 'base');
    expect(hqMarkers.length).toBeGreaterThan(0);
    for (const m of hqMarkers) {
      expect(['regional', 'tactical']).toContain(m.band);
    }
  });
});

describe('selectMarkers', () => {
  it('respects the band budget', () => {
    const db = testDb();
    const { state } = newGame('country.usa', db);
    const markers = buildInstallationMarkers(db, state);
    const selected = selectMarkers(markers, BAND_MIN_ZOOM.world);
    expect(selected.length).toBeLessThanOrEqual(MARKER_BUDGET.world);
  });

  it('applies a visibility predicate', () => {
    const db = testDb();
    const { state } = newGame('country.usa', db);
    const markers = buildInstallationMarkers(db, state, { countryId: 'country.usa' });
    const noneVisible = selectMarkers(markers, 0.1, () => false);
    expect(noneVisible).toHaveLength(0);
    const allVisible = selectMarkers(markers, 0.1, () => true);
    expect(allVisible.length).toBeGreaterThan(0);
  });
});
