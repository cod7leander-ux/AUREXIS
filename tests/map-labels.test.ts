import { describe, expect, it } from 'vitest';
import {
  buildMapLabels,
  labelBandForZoom,
  labelVisibleInBand,
  selectLabels,
  LABEL_BUDGET,
} from '../src/render/mapLabels';
import { newGame, testDb } from './helpers';

describe('map label derivation', () => {
  it('creates one world label for every country that has a capital', () => {
    const db = testDb();
    const { state } = newGame('country.usa', db);
    const labels = buildMapLabels(db, state);
    const countriesWithCapitals = db.countries.all().filter((country) => db.cities.tryGet(country.capitalCityId));
    const countryLabels = labels.filter((label) => label.kind === 'country');
    expect(countryLabels.length).toBe(countriesWithCapitals.length);
    expect(countryLabels.every((label) => label.band === 'world')).toBe(true);
  });

  it('creates city labels without removing any selectable country data', () => {
    const db = testDb();
    const { state } = newGame('country.usa', db);
    const labels = buildMapLabels(db, state);
    const cityLabels = labels.filter((label) => label.kind === 'capital' || label.kind === 'city');
    expect(cityLabels.length).toBe(db.cities.size);
    expect(db.countries.size).toBeGreaterThanOrEqual(170);
  });

  it('uses capitals and major cities at regional zoom and local cities at tactical zoom', () => {
    expect(labelBandForZoom(0.01)).toBe('world');
    expect(labelBandForZoom(0.2)).toBe('regional');
    expect(labelBandForZoom(0.8)).toBe('tactical');
    expect(labelVisibleInBand({ kind: 'city', id: 'x', nameKey: 'x', countryId: 'c', x: 0, y: 0, cell: 0, band: 'tactical', weight: 0.2 }, 'regional')).toBe(false);
  });

  it('respects per-zoom draw budgets', () => {
    const db = testDb();
    const { state } = newGame('country.usa', db);
    const labels = buildMapLabels(db, state);
    expect(selectLabels(labels, 0.01).length).toBeLessThanOrEqual(LABEL_BUDGET.world);
    expect(selectLabels(labels, 0.2).length).toBeLessThanOrEqual(LABEL_BUDGET.regional);
    expect(selectLabels(labels, 0.8).length).toBeLessThanOrEqual(LABEL_BUDGET.tactical);
  });

  it('can fog-filter labels through the supplied visibility predicate', () => {
    const db = testDb();
    const { state } = newGame('country.usa', db);
    const labels = buildMapLabels(db, state);
    const none = selectLabels(labels, 0.8, () => false);
    expect(none).toHaveLength(0);
  });
});
