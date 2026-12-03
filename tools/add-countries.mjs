import fs from 'node:fs';
import path from 'node:path';

const ROOT = '/workspace/chats/a736e4059e6d3a1e2c092cd4';
const DATA = path.join(ROOT, 'public', 'assets'); // for flags
// We'll write flags to public/assets/flag/ and update data/assets.json

const countries = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'countries.json'), 'utf8'));
const regions = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'regions.json'), 'utf8'));
const cities = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'cities.json'), 'utf8'));
const assets = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'assets.json'), 'utf8'));
const en = JSON.parse(fs.readFileSync(path.join(ROOT, 'src', 'i18n', 'locales', 'en.json'), 'utf8'));
const fa = JSON.parse(fs.readFileSync(path.join(ROOT, 'src', 'i18n', 'locales', 'fa.json'), 'utf8'));

const geo = JSON.parse(fs.readFileSync('/tmp/world.geojson', 'utf8'));

const existingCountryIds = new Set(countries.map(c => c.id));
const existingRegionIds = new Set(regions.map(r => r.id));
const existingCityIds = new Set(cities.map(c => c.id));
const existingAssetIds = new Set(assets.map(a => a.id));

const SLUG_OVERRIDES = {
  'United States': 'usa',
  'United Kingdom': 'uk',
  'Russia': 'russia',
  'China': 'china',
  'India': 'india',
  'Brazil': 'brazil',
  'Australia': 'australia',
  'Egypt': 'egypt',
  'Nigeria': 'nigeria',
};
function slugify(name) {
  if (SLUG_OVERRIDES[name]) return SLUG_OVERRIDES[name];
  return name.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
}

function centroid(coords) {
  // coords: array of [lon,lat]
  let sx = 0, sy = 0, n = 0;
  for (const [lon, lat] of coords) { sx += lon; sy += lat; n++; }
  return n ? { lon: sx / n, lat: sy / n } : { lon: 0, lat: 0 };
}

function outerRings(geom) {
  const rings = [];
  if (geom.type === 'Polygon') {
    rings.push(geom.coordinates[0]);
  } else if (geom.type === 'MultiPolygon') {
    for (const poly of geom.coordinates) {
      rings.push(poly[0]);
    }
  }
  return rings;
}

function allCoords(geom) {
  const out = [];
  for (const ring of outerRings(geom)) for (const c of ring) out.push(c);
  return out;
}

const resources = ['money','fuel','ammunition','industry','manpower','energy','materials','rareEarth'];
const defaultResources = { money: 20000, fuel: 3000, ammunition: 2000, industry: 400, manpower: 15000, energy: 300, materials: 500, rareEarth: 50 };

let added = 0;
for (const f of geo.features) {
  const name = f.properties.name;
  const slug = slugify(name);
  const id = `country.${slug}`;
  if (existingCountryIds.has(id)) continue; // skip existing (usa, uk, etc. already there)
  // Also skip if slug maps to existing short id (e.g. usa)
  // We'll just add new ones

  const iso = f.properties.iso_a3 || f.properties.adm0_a3 || slug.toUpperCase().slice(0,3);
  const pop = f.properties.pop_est || 1000000;
  const gdpMd = f.properties.gdp_md_est || 1000;
  const color = '#' + ((f.properties.mapcolor7 || 1) * 0x1a3f6b + 0x204060).toString(16).padStart(6,'0').slice(-6);
  // simpler: use a deterministic color from name hash
  let h = 0; for (const ch of name) h = ((h << 5) - h + ch.charCodeAt(0)) | 0;
  const col = '#' + ((h >>> 0) % 0xffffff).toString(16).padStart(6, '0');

  const rings = outerRings(f.geometry);
  const territory = rings.map(ring => ring.map(c => [c[0], c[1]]));
  if (territory.length === 0) continue;

  const coords = allCoords(f.geometry);
  const c = centroid(coords);

  // Country entry
  const country = {
    id,
    nameKey: `country.${slug}`,
    adjectiveKey: `country.${slug}.adj`,
    flagAssetId: `flag.${slug}`,
    color: col,
    capitalCityId: `city.${slug}.capital`,
    government: 'republic',
    population: Math.round(pop),
    gdp: Math.round(gdpMd * 1e6),
    startingResources: { ...defaultResources },
    startingTechs: [],
    aiProfile: 'balanced',
    taxRate: 1,
    playable: false,
    territory,
    startingForces: [],
  };
  countries.push(country);
  existingCountryIds.add(id);

  // Region
  const regionId = `region.${slug}`;
  if (!existingRegionIds.has(regionId)) {
    regions.push({
      id: regionId,
      nameKey: `region.${slug}`,
      countryId: id,
      anchor: { lat: c.lat, lon: c.lon },
      populationShare: 1.0,
      resources: {},
      terrain: 'plains',
      strategicValue: 1.0,
    });
    existingRegionIds.add(regionId);
  }

  // Capital city
  const cityId = `city.${slug}.capital`;
  if (!existingCityIds.has(cityId)) {
    cities.push({
      id: cityId,
      nameKey: `city.${slug}Capital`,
      countryId: id,
      lat: c.lat,
      lon: c.lon,
      population: Math.max(100000, Math.round(pop / 20)),
      tier: 'capital',
      economy: 1.0,
      coastal: false,
      supplyHub: false,
      buildings: [],
    });
    existingCityIds.add(cityId);
  }

  // i18n
  en[`country.${slug}`] = name;
  en[`country.${slug}.adj`] = name;
  en[`region.${slug}`] = `${name} Region`;
  en[`city.${slug}Capital`] = `${name} Capital`;
  fa[`country.${slug}`] = name;
  fa[`country.${slug}.adj`] = name;
  fa[`region.${slug}`] = `${name} Region`;
  fa[`city.${slug}Capital`] = `${name} Capital`;

  // Flag asset entry
  const flagId = `flag.${slug}`;
  if (!existingAssetIds.has(flagId)) {
    assets.push({
      id: flagId,
      type: 'icon',
      path: `flag/${flagId}.png`,
      width: 64,
      height: 40,
      pivot: { x: 0.5, y: 0.5 },
      fallback: { shape: 'rect', color: col, accent: '#ffffff' },
      notes: 'Flag icon, 4:3 or 3:2, used in UI lists.',
    });
    existingAssetIds.add(flagId);
  }

  added++;
}

// Write data files
fs.writeFileSync(path.join(ROOT, 'data', 'countries.json'), JSON.stringify(countries, null, 2));
fs.writeFileSync(path.join(ROOT, 'data', 'regions.json'), JSON.stringify(regions, null, 2));
fs.writeFileSync(path.join(ROOT, 'data', 'cities.json'), JSON.stringify(cities, null, 2));
fs.writeFileSync(path.join(ROOT, 'data', 'assets.json'), JSON.stringify(assets, null, 2));
fs.writeFileSync(path.join(ROOT, 'src', 'i18n', 'locales', 'en.json'), JSON.stringify(en, null, 2));
fs.writeFileSync(path.join(ROOT, 'src', 'i18n', 'locales', 'fa.json'), JSON.stringify(fa, null, 2));

console.log('Added countries:', added);
console.log('Total countries:', countries.length);
console.log('Total regions:', regions.length);
console.log('Total cities:', cities.length);
console.log('Total assets:', assets.length);
