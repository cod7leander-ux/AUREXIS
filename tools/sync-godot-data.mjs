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
  'facilities/buildings.json', 'facilities/assets.json', 'fighters/catalog.json',
  'missiles/catalog.json',
];
const checkOnly = process.argv.includes('--check');
const manifest = { generatedAt: new Date().toISOString(), files: {}, counts: {} };

function readJson(relative) {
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
  else if (parsed && typeof parsed === 'object') {
    for (const [childKey, child] of Object.entries(parsed)) {
      if (Array.isArray(child)) manifest.counts[`${key}_${childKey}`] = child.length;
    }
  }
  return { text, parsed };
}

function fighterUnit(spec) {
  const generation = Number(spec.generation);
  const elite = generation >= 5;
  const advanced = generation >= 4.5;
  const strike = spec.role === 'strike';
  const interceptor = spec.role === 'interceptor';
  const naval = spec.role === 'navalFighter';
  const light = spec.role === 'lightFighter';
  const multirole = spec.role === 'multirole';
  const power = elite ? 1.3 : advanced ? 1.15 : generation >= 4 ? 1 : 0.82;
  return {
    id: `unit.fighter.${spec.id}`,
    nameKey: `fighter.${spec.id}`,
    displayName: spec.name,
    originCountryId: spec.origin,
    generation,
    category: 'air', domain: 'air', role: spec.role,
    cost: {
      money: Math.round((light ? 1400 : elite ? 4200 : advanced ? 3100 : generation >= 4 ? 2300 : 1200) * (strike ? 1.08 : 1)),
      manpower: light ? 45 : 70,
      ammunition: Math.round((elite ? 180 : 130) * power),
      industry: Math.round((elite ? 240 : advanced ? 190 : 135) * (naval ? 1.12 : 1)),
      materials: Math.round((elite ? 160 : 100) * power),
      rareEarth: elite ? 55 : advanced ? 32 : generation >= 4 ? 16 : 4,
    },
    buildTimeHours: light ? 40 : elite ? 92 : advanced ? 72 : generation >= 4 ? 58 : 44,
    maintenance: Number((light ? 4.2 : elite ? 9.5 : advanced ? 7.4 : 5.8).toFixed(1)),
    hp: Math.round((light ? 115 : strike ? 185 : 150) * power),
    armor: Math.round((strike ? 24 : 16) * power),
    speedKmh: interceptor ? 2900 : elite ? 2450 : light ? 1950 : 2250,
    operationalRangeKm: strike ? 1900 : naval ? 1500 : multirole ? 1400 : 1200,
    fuelCapacity: Math.round((strike ? 780 : light ? 390 : 560) * power),
    ammoCapacity: Math.round((strike ? 260 : 200) * power),
    supplyUse: Number((light ? 2.4 : elite ? 4.8 : 3.5).toFixed(1)),
    sensorIds: ['sensor.aircraft.radar', 'sensor.ir'],
    weaponIds: strike ? ['weapon.aam.short', 'weapon.aam.medium', 'weapon.bomb.guided'] : ['weapon.aam.short', 'weapon.aam.medium'],
    requiresTechs: [], producedBy: ['building.aircraft_factory'],
    stealth: elite ? 0.78 : advanced ? 0.38 : generation >= 4 ? 0.22 : 0.1,
    visionKm: elite ? 190 : advanced ? 155 : 125,
    canCapture: false, transportCapacity: 0,
    visualAssetId: 'unit.fighter', audioPrefix: 'audio.aircraft',
    aiWeight: Number((power * (elite ? 1.35 : 1)).toFixed(2)), crew: light ? 1 : 2,
    tags: ['fighter', spec.role, `generation${String(generation).replace('.', '_')}`, naval ? 'carrierCapable' : 'landBased'],
  };
}

if (!checkOnly) fs.rmSync(targetRoot, { recursive: true, force: true });
const loaded = new Map();
for (const relative of files) loaded.set(relative, readJson(relative));

const countries = loaded.get('countries.json').parsed;
const countryList = Array.isArray(countries) ? countries : countries.items;
if (!countryList || countryList.length < 177) throw new Error(`Expected at least 177 countries, found ${countryList?.length ?? 0}`);
const countryIds = new Set(countryList.map((country) => country.id));
const fighterSpecs = loaded.get('fighters/catalog.json').parsed;
if (!Array.isArray(fighterSpecs) || fighterSpecs.length !== 40) throw new Error(`Expected 40 fighter definitions, found ${fighterSpecs?.length ?? 0}`);
for (const fighter of fighterSpecs) {
  if (!countryIds.has(fighter.origin)) throw new Error(`Unknown fighter origin ${fighter.origin} for ${fighter.id}`);
}
const missileCatalog = loaded.get('missiles/catalog.json').parsed;
if (!missileCatalog || !Array.isArray(missileCatalog.missiles) || !Array.isArray(missileCatalog.launchers)) {
  throw new Error('Missile catalogue must contain missiles[] and launchers[]');
}
for (const kind of ['missiles', 'launchers']) {
  const seen = new Set();
  for (const entry of missileCatalog[kind]) {
    if (!entry.id || seen.has(entry.id)) throw new Error(`Invalid/duplicate ${kind} id ${entry.id}`);
    seen.add(entry.id);
    if (!countryIds.has(entry.origin)) throw new Error(`Unknown ${kind} origin ${entry.origin} for ${entry.id}`);
  }
}
const missileIds = new Set(missileCatalog.missiles.map((entry) => entry.id));
for (const launcher of missileCatalog.launchers) {
  for (const missileId of launcher.missileIds ?? []) {
    if (!missileIds.has(missileId)) throw new Error(`Launcher ${launcher.id} references unknown missile ${missileId}`);
  }
}
const fighterUnits = fighterSpecs.map(fighterUnit);
const baseUnits = loaded.get('units.json').parsed;
const mergedUnits = [...baseUnits, ...fighterUnits];
if (new Set(mergedUnits.map((unit) => unit.id)).size !== mergedUnits.length) throw new Error('Duplicate unit id after fighter merge');
manifest.counts.units_merged = mergedUnits.length;
manifest.counts.fighters = fighterUnits.length;

const world = loaded.get('map/world.json').parsed;
if (world.terrain.length !== world.rows || world.terrain.some((row) => row.length !== world.cols)) {
  throw new Error('World terrain dimensions do not match cols/rows');
}

if (!checkOnly) {
  for (const relative of files) {
    if (relative === 'fighters/catalog.json') continue;
    const target = path.join(targetRoot, relative);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    const content = relative === 'units.json' ? JSON.stringify(mergedUnits, null, 2) + '\n' : loaded.get(relative).text;
    fs.writeFileSync(target, content);
  }
  fs.mkdirSync(path.join(targetRoot, 'fighters'), { recursive: true });
  fs.writeFileSync(path.join(targetRoot, 'fighters', 'catalog.json'), loaded.get('fighters/catalog.json').text);
  fs.writeFileSync(path.join(targetRoot, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
  console.log(`Synced ${files.length} sources with ${fighterUnits.length} origin-locked fighters and ${missileCatalog.missiles.length} missiles into godot/data/generated`);
} else {
  console.log(`Validated ${files.length} Godot sources, ${countryList.length} countries, ${fighterUnits.length} fighters and ${missileCatalog.missiles.length} missiles`);
}
