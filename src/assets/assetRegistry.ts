import type { AssetDef, AssetType } from '../data/schema';
import type { GameDatabase } from '../data/database';
import { createLogger } from '../core/log';

const log = createLogger('assets');

export interface AssetManifestEntry {
  id: string;
  path: string;
  width?: number;
  height?: number;
  pivot?: { x: number; y: number };
  frames?: string[];
  lod?: string[];
}

export interface AssetManifest {
  name: string;
  version: number;
  assets: AssetManifestEntry[];
}

export interface AssetLoadReport {
  total: number;
  loaded: number;
  fallbacks: number;
  missing: string[];
  errors: string[];
}

/**
 * Central asset registry. Gameplay only knows stable asset IDs; this class
 * resolves them to images when available and otherwise reports a fallback so
 * Phase 1 runs without final art and Phase 2 can drop files in without code
 * changes.
 */
export class AssetManager {
  private defs = new Map<string, AssetDef>();
  private images = new Map<string, HTMLImageElement>();
  private report: AssetLoadReport = { total: 0, loaded: 0, fallbacks: 0, missing: [], errors: [] };
  private basePath = '';

  constructor(db: GameDatabase, basePath = './assets/') {
    this.basePath = basePath;
    for (const asset of db.assets.all()) this.defs.set(asset.id, asset);
    this.report.total = this.defs.size;
  }

  get(id: string): AssetDef | undefined {
    return this.defs.get(id);
  }

  /** Public URL for a registry-relative asset path. */
  url(path: string): string {
    return this.basePath + path.replace(/^\/+/, '');
  }

  has(id: string): boolean {
    return this.defs.has(id);
  }

  /** Whether a real image is loaded for this id. */
  isLoaded(id: string): boolean {
    return this.images.has(id);
  }

  image(id: string): HTMLImageElement | undefined {
    return this.images.get(id);
  }

  loadedImages(): Array<[string, HTMLImageElement]> {
    return [...this.images.entries()];
  }

  fallback(id: string): AssetDef['fallback'] {
    return (
      this.defs.get(id)?.fallback ?? {
        shape: 'rect',
        color: '#9aa3ad',
        accent: '#3a4353',
      }
    );
  }

  /** Load every asset that has a real path (browser only). */
  async loadAll(): Promise<AssetLoadReport> {
    const report: AssetLoadReport = { total: this.defs.size, loaded: 0, fallbacks: 0, missing: [], errors: [] };
    if (typeof Image === 'undefined') {
      report.fallbacks = this.defs.size;
      this.report = report;
      return report;
    }
    const jobs: Array<Promise<void>> = [];
    for (const def of this.defs.values()) {
      // Audio is streamed on demand by the audio system, never decoded here.
      if (def.type === 'sound' || def.type === 'music') {
        report.fallbacks++;
        continue;
      }
      if (!def.path) {
        report.fallbacks++;
        report.missing.push(def.id);
        continue;
      }
      jobs.push(
        this.loadImage(def.id, def.path)
          .then(() => {
            report.loaded++;
          })
          .catch((err: Error) => {
            report.errors.push(`${def.id}: ${err.message}`);
          }),
      );
    }
    await Promise.all(jobs);
    this.report = report;
    if (report.errors.length) log.warn(`asset load errors: ${report.errors.length}`);
    return report;
  }

  private loadImage(id: string, path: string): Promise<void> {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => {
        this.images.set(id, img);
        resolve();
      };
      img.onerror = () => reject(new Error(`failed to load ${path}`));
      img.src = this.url(path);
    });
  }

  /**
   * Import a Phase 2 asset package: verifies every ID exists, loads the files,
   * and reports metadata mismatches without throwing away the working game.
   */
  /** Metadata-only validation of a Phase 2 package (works headless). */
  validatePackage(manifest: AssetManifest): { ok: boolean; warnings: string[]; errors: string[] } {
    const warnings: string[] = [];
    const errors: string[] = [];
    const seen = new Set<string>();
    for (const entry of manifest.assets) {
      if (seen.has(entry.id)) errors.push(`duplicate package asset id "${entry.id}"`);
      seen.add(entry.id);
      const def = this.defs.get(entry.id);
      if (!def) {
        errors.push(`package asset "${entry.id}" is not in the asset registry`);
        continue;
      }
      if (!entry.path) errors.push(`asset "${entry.id}" has no path`);
      if (entry.width !== undefined && def.width !== undefined && entry.width !== def.width) {
        warnings.push(`asset "${entry.id}" width ${entry.width} != contract ${def.width}`);
      }
      if (entry.height !== undefined && def.height !== undefined && entry.height !== def.height) {
        warnings.push(`asset "${entry.id}" height ${entry.height} != contract ${def.height}`);
      }
    }
    return { ok: errors.length === 0, warnings, errors };
  }

  async importPackage(manifest: AssetManifest): Promise<{ ok: boolean; warnings: string[]; report: AssetLoadReport }> {
    const check = this.validatePackage(manifest);
    const report: AssetLoadReport = { total: manifest.assets.length, loaded: 0, fallbacks: 0, missing: [], errors: [...check.errors] };
    if (typeof Image === 'undefined') {
      return { ok: check.ok, warnings: check.warnings, report };
    }
    for (const entry of manifest.assets) {
      if (!this.defs.has(entry.id) || !entry.path) continue;
      try {
        await this.loadImage(entry.id, entry.path);
        report.loaded++;
      } catch (err) {
        report.errors.push(`${entry.id}: ${(err as Error).message}`);
      }
    }
    return { ok: report.errors.length === 0, warnings: check.warnings, report };
  }

  /** Validate registry consistency (used by tools/validate). */
  validateRequired(ids: string[]): string[] {
    return ids.filter((id) => !this.defs.has(id));
  }

  assetsOfType(type: AssetType): AssetDef[] {
    return [...this.defs.values()].filter((a) => a.type === type);
  }

  get stats(): AssetLoadReport {
    return this.report;
  }
}
