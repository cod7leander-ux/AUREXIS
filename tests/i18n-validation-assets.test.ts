import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { i18n } from '../src/i18n/i18n';
import en from '../src/i18n/locales/en.json';
import fa from '../src/i18n/locales/fa.json';
import { buildDatabase } from '../src/data/database';
import { rawContent, type RawContent } from '../src/data/content';
import { validateContent } from '../src/data/validate';
import { AssetManager, type AssetManifest } from '../src/assets/assetRegistry';
import { testDb } from './helpers';

describe('localization', () => {
  it('has a complete Persian catalog', () => {
    expect(i18n.missingIn('fa')).toEqual([]);
  });

  it('has no empty strings or untranslated placeholders', () => {
    for (const [key, value] of Object.entries(en)) expect(value.length, key).toBeGreaterThan(0);
    for (const [key, value] of Object.entries(fa)) expect(value.length, key).toBeGreaterThan(0);
  });

  it('keeps interpolation tokens consistent between locales', () => {
    const tokens = (text: string) => [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
    for (const key of Object.keys(en)) {
      expect(tokens((fa as Record<string, string>)[key] ?? ''), key).toEqual(tokens((en as Record<string, string>)[key]!));
    }
  });

  it('has localization entries for every content key', () => {
    const keys = new Set<string>();
    const walk = (value: unknown): void => {
      if (Array.isArray(value)) return value.forEach(walk);
      if (value && typeof value === 'object') {
        for (const [key, val] of Object.entries(value)) {
          if (key.endsWith('Key') && typeof val === 'string') keys.add(val);
          walk(val);
        }
      }
    };
    for (const file of readdirSync('data')) {
      if (!file.endsWith('.json')) continue;
      walk(JSON.parse(readFileSync(`data/${file}`, 'utf8')));
    }
    expect(keys.size).toBeGreaterThan(100);
    for (const key of keys) {
      expect((en as Record<string, string>)[key], `en: ${key}`).toBeDefined();
      expect((fa as Record<string, string>)[key], `fa: ${key}`).toBeDefined();
    }
  });

  it('switches direction and translates known keys', () => {
    i18n.setLocale('fa');
    expect(i18n.dir).toBe('rtl');
    expect(i18n.t('header.objectives')).toBe((fa as Record<string, string>)['header.objectives']);
    i18n.setLocale('en');
    expect(i18n.dir).toBe('ltr');
    expect(i18n.t('header.objectives')).toBe('Objectives');
  });

  it('falls back to English and reports unknown keys', () => {
    i18n.setLocale('fa');
    expect(i18n.t('this.key.does.not.exist')).toBe('this.key.does.not.exist');
    expect(i18n.missingKeys).toContain('this.key.does.not.exist');
    i18n.setLocale('en');
  });

  it('interpolates parameters', () => {
    expect(i18n.t('notify.regionCaptured', { region: 'Ruhr' })).toBe('Region captured: Ruhr');
    expect(i18n.t('notify.researchComplete', { tech: 'Radar' })).toContain('Radar');
  });

  it('formats numbers per locale', () => {
    expect(i18n.formatNumber(1234, { maximumFractionDigits: 0 })).toBe('1,234');
    i18n.setLocale('fa');
    expect(i18n.formatNumber(1234, { maximumFractionDigits: 0 })).not.toBe('1,234');
    i18n.setLocale('en');
  });
});

describe('content validation', () => {
  it('reports unknown cross references with paths', () => {
    const raw = rawContent();
    const broken: RawContent = { ...raw, units: raw.units.map((u, i) => (i === 0 ? { ...u, weaponIds: ['weapon.does_not_exist'] } : u)) };
    const built = buildDatabase(broken);
    const report = validateContent(built.db);
    expect(report.errors.concat(built.errors).some((e) => e.includes('weapon.does_not_exist'))).toBe(true);
  });

  it('reports production facilities that do not list a unit', () => {
    const raw = rawContent();
    const broken: RawContent = { ...raw, units: raw.units.map((u, i) => (i === 0 ? { ...u, producedBy: ['building.vehicle_factory'] } : u)) };
    const built = buildDatabase(broken);
    const report = validateContent(built.db);
    // Either the reference is unknown or the factory never lists this unit.
    expect(report.warnings.concat(report.errors).length).toBeGreaterThan(0);
  });

  it('flags assets that are missing from the registry', () => {
    const raw = rawContent();
    const broken: RawContent = { ...raw, units: raw.units.map((u, i) => (i === 0 ? { ...u, visualAssetId: 'missing.asset' } : u)) };
    const built = buildDatabase(broken);
    const report = validateContent(built.db);
    expect(report.errors.some((e) => e.includes('missing.asset'))).toBe(true);
  });

  it('the shipped content validates cleanly', () => {
    const report = validateContent(testDb());
    expect(report.errors).toEqual([]);
  });
});

describe('Phase 2 asset package compatibility', () => {
  const db = testDb();
  const manifestPath = join(process.cwd(), 'data', 'sample-assets', 'manifest.json');

  it('ships a sample package manifest', () => {
    expect(existsSync(manifestPath)).toBe(true);
  });

  it('imports the package through the same registry without core changes', async () => {
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as AssetManifest;
    const assets = new AssetManager(db);
    const result = await assets.importPackage(manifest);
    expect(result.ok, result.report.errors.join('; ')).toBe(true);
    expect(result.report.total).toBe(manifest.assets.length);
    expect(result.warnings).toEqual([]);
  });

  it('contains only ids that already exist in the asset contract', () => {
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as AssetManifest;
    const assets = new AssetManager(db);
    for (const entry of manifest.assets) expect(assets.has(entry.id), entry.id).toBe(true);
  });

  it('all package files exist on disk', () => {
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as AssetManifest;
    for (const entry of manifest.assets) {
      const path = join(process.cwd(), 'data', entry.path.replace('./', ''));
      expect(existsSync(path), entry.path).toBe(true);
    }
  });

  it('rejects a package that references an unknown asset', async () => {
    const manifest: AssetManifest = {
      name: 'bad',
      version: 1,
      assets: [{ id: 'unit.does_not_exist', path: './missing.png' }],
    };
    const assets = new AssetManager(db);
    const result = await assets.importPackage(manifest);
    expect(result.ok).toBe(false);
    expect(result.report.errors[0]).toContain('not in the asset registry');
  });

  it('reports dimension contract mismatches as warnings', () => {
    const assets = new AssetManager(db);
    const check = assets.validatePackage({ name: 'dim', version: 1, assets: [{ id: 'unit.mbt', path: './x.png', width: 1, height: 1 }] });
    expect(check.ok).toBe(true);
    expect(check.warnings.length).toBe(2);
  });
});
