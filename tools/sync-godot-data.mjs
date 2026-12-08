#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const sourceRoot = path.join(root, 'data');
const targetRoot = path.join(root, 'godot', 'data', 'generated');
const files = [
  'config.json', 'countries.json', 'cities.json', 'regions.json', 'units.json',
  'buildings.json', 'assets.json', 'weapons.json', 'sensors.json', 'resources.json',
  'techs.json', 'terrain.json', 'map/world.json', 'map/roads.json',
  'facilities/buildings.json', 'facilities/assets.json',
];
const checkOnly = process.argv.includes('--check');
const manifest = { generatedAt: new Date().toISOString(), files: {}, counts: {} };

if (!checkOnly) fs.rmSync(targetRoot, { recursive: true, force: true });
for (const relative of files) {
  const source = path.join(sourceRoot, relative);
  if (!fs.existsSync(source)) throw new Error(`Missing Godot data source: data/${relative}`);
  const text = fs.readFileSync(source, 'utf8');
  const parsed = JSON.parse(text);
  manifest.files[relative] = {
    bytes: Buffer.byteLength(text),
    sha256: crypto.createHash('sha256').update(text).digest('hex'),
  };
  const key = relative.replace(/\.json$/, '').replaceAll('/', '_');
  if (Array.isArray(parsed)) manifest.counts[key] = parsed.length;
  else if (Array.isArray(parsed.items)) manifest.counts[key] = parsed.items.length;
  if (!checkOnly) {
    const target = path.join(targetRoot, relative);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.copyFileSync(source, target);
  }
}
const countries = JSON.parse(fs.readFileSync(path.join(sourceRoot, 'countries.json'), 'utf8'));
const countryList = Array.isArray(countries) ? countries : countries.items;
if (!countryList || countryList.length < 177) throw new Error(`Expected at least 177 countries, found ${countryList?.length ?? 0}`);
const world = JSON.parse(fs.readFileSync(path.join(sourceRoot, 'map', 'world.json'), 'utf8'));
if (world.terrain.length !== world.rows || world.terrain.some((row) => row.length !== world.cols)) {
  throw new Error('World terrain dimensions do not match cols/rows');
}
if (!checkOnly) {
  fs.writeFileSync(path.join(targetRoot, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
  console.log(`Synced ${files.length} data files into godot/data/generated`);
} else {
  console.log(`Validated ${files.length} Godot source files and ${countryList.length} countries`);
}
