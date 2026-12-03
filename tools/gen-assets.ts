/**
 * Builds `data/assets.json`: the canonical list of asset IDs the game expects.
 *
 * Phase 1 entries have `path: null` and procedural fallbacks. Phase 2 supplies
 * real files by setting `path` (and optional frames/lod metadata) — validated
 * by `tools/validate.ts` and by the runtime asset registry.
 *
 * Run: npm run sample-assets  (or: npx vite-node tools/gen-assets.ts)
 */
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import units from '../data/units.json';
import buildings from '../data/buildings.json';
import countries from '../data/countries.json';
import resources from '../data/resources.json';
import terrain from '../data/terrain.json';
import vfx from '../data/vfx.json';
import audio from '../data/audio.json';
import type { AssetDef } from '../src/data/schema';

const assets: AssetDef[] = [];
const seen = new Set<string>();

function add(a: AssetDef): void {
  if (seen.has(a.id)) throw new Error(`duplicate asset id ${a.id}`);
  seen.add(a.id);
  assets.push(a);
}

const unitColors: Record<string, string> = {
  ground: '#8a9a6b',
  air: '#7fb2d9',
  naval: '#4a86a8',
  airDefense: '#c2a35e',
};
const unitShapes: Record<string, AssetDef['fallback']['shape']> = {
  ground: 'rect',
  air: 'triangle',
  naval: 'diamond',
  airDefense: 'hex',
};

for (const u of units) {
  add({
    id: u.visualAssetId,
    type: 'sprite',
    path: null,
    width: 64,
    height: 64,
    pivot: { x: 0.5, y: 0.5 },
    fallback: {
      shape: unitShapes[u.category] ?? 'rect',
      color: unitColors[u.category] ?? '#999999',
      accent: '#1b1f24',
    },
    notes: `Unit sprite. Required contract: top-down orthographic, north-up, pivot centred, 128x128 source recommended.`,
  });
}

for (const b of buildings) {
  add({
    id: b.visualAssetId,
    type: 'sprite',
    path: null,
    width: 96,
    height: 96,
    pivot: { x: 0.5, y: 0.65 },
    fallback: { shape: 'rect', color: '#9a8c74', accent: '#4c4437' },
    notes: 'Building sprite. Top-down, north-up, footprint anchored at pivot.',
  });
}

for (const c of countries) {
  add({
    id: c.flagAssetId,
    type: 'icon',
    path: null,
    width: 64,
    height: 40,
    fallback: { shape: 'rect', color: c.color, accent: '#ffffff' },
    notes: 'Flag icon, 4:3 or 3:2, used in UI lists.',
  });
}

for (const r of resources) {
  add({
    id: r.icon ?? `icon.resource.${r.id}`,
    type: 'icon',
    path: null,
    width: 32,
    height: 32,
    fallback: { shape: 'circle', color: '#d8c27a', accent: '#5a4a22' },
    notes: 'Resource icon, monochrome-friendly, 32x32 or 64x64.',
  });
}

for (const t of terrain) {
  add({
    id: `terrain.${t.code}`,
    type: 'tileset',
    path: null,
    width: 256,
    height: 256,
    fallback: { shape: 'rect', color: t.color, accent: '#000000' },
    notes: 'Seamless terrain tile for grid rendering. 256x256 per tile recommended.',
  });
}

for (const v of vfx) {
  add({
    id: `asset.${v.id}`,
    type: 'vfx',
    path: null,
    width: 128,
    height: 128,
    pivot: { x: 0.5, y: 0.5 },
    fallback: { shape: v.shape as AssetDef['fallback']['shape'], color: v.color, accent: v.accent },
    notes: `VFX sprite sheet, ${v.durationMs}ms, additive blending.`,
  });
}

for (const a of audio) {
  add({
    id: `asset.${a.id}`,
    type: a.category === 'music' ? 'music' : 'sound',
    path: null,
    loop: a.loop,
    fallback: { shape: 'circle', color: '#6d7fa3', accent: '#2b3550' },
    notes: a.category === 'music' ? 'Music track, ogg/mp3.' : 'Sound effect, ogg/mp3.',
  });
}

// Common UI icons used by the framework (not content-specific).
const uiIcons = [
  'icon.ui.play', 'icon.ui.pause', 'icon.ui.speed', 'icon.ui.menu', 'icon.ui.close',
  'icon.ui.save', 'icon.ui.load', 'icon.ui.settings', 'icon.ui.zoomIn', 'icon.ui.zoomOut',
  'icon.ui.move', 'icon.ui.attack', 'icon.ui.capture', 'icon.ui.produce', 'icon.ui.research',
  'icon.ui.diplomacy', 'icon.ui.logistics', 'icon.ui.intel', 'icon.ui.economy', 'icon.ui.warning',
  'icon.ui.unit', 'icon.ui.building', 'icon.ui.city', 'icon.ui.region', 'icon.ui.globe',
];
for (const id of uiIcons) {
  add({
    id,
    type: 'ui',
    path: null,
    width: 32,
    height: 32,
    fallback: { shape: 'circle', color: '#cfd6e4', accent: '#3a4353' },
    notes: 'UI glyph, 32x32 vector-friendly.',
  });
}

for (const id of ['icon.stat.income', 'icon.stat.expense', 'icon.stat.supply', 'icon.stat.readiness', 'icon.stat.morale']) {
  add({
    id,
    type: 'ui',
    path: null,
    width: 24,
    height: 24,
    fallback: { shape: 'diamond', color: '#d8c27a', accent: '#4a3f20' },
    notes: 'Statistic glyph for panels.',
  });
}

const out = resolve(process.cwd(), 'data/assets.json');
writeFileSync(out, JSON.stringify(assets, null, 1) + '\n');
console.log(`assets.json written: ${assets.length} asset definitions`);
