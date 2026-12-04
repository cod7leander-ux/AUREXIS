/**
 * AUREXIS content pipeline.
 *
 * Generates the shipping asset set from deterministic code:
 *  - seamless terrain textures per biome (used by the renderer as an overlay)
 *  - high-resolution top-down unit sprites (used by the renderer)
 *  - building sprites for city tactical view
 *  - the original AUREXIS soundtrack + ambient beds (used by AudioSystem)
 *
 * Everything written here is referenced by the game through the asset registry;
 * nothing is padding.
 */
import fs from 'node:fs';
import path from 'node:path';
import { Canvas, rectPoly } from './assetgen/raster';
import { fbm, ridged, prng } from './assetgen/noise';
import { applyCamo, applyLighting, camoSet, makeShadow, outline } from './assetgen/unitCommon';
import { parseHex } from './assetgen/color';

const ROOT = process.cwd();
const ASSETS = path.join(ROOT, 'public', 'assets');
const SAMPLE_RATE = 44100;

interface RGBA {
  r: number;
  g: number;
  b: number;
  a: number;
}
const rgba = (hex: string, a = 1): RGBA => {
  const c = parseHex(hex);
  return { r: c.r, g: c.g, b: c.b, a };
};

function ensure(dir: string): void {
  fs.mkdirSync(dir, { recursive: true });
}

// ---------------------------------------------------------------------------
// Terrain
// ---------------------------------------------------------------------------

const BIOMES: Record<string, { base: string; light: string; dark: string; accent: string }> = {
  ocean: { base: '#123a56', light: '#1e5e83', dark: '#08192a', accent: '#4d9dc4' },
  coast: { base: '#1c5570', light: '#2f88a8', dark: '#0e3547', accent: '#8bd3e6' },
  plains: { base: '#6f7d4a', light: '#93a266', dark: '#4b5731', accent: '#b6bd7d' },
  forest: { base: '#3f5d38', light: '#587f4a', dark: '#253c23', accent: '#7ba363' },
  desert: { base: '#b09a63', light: '#d0b87c', dark: '#8a7446', accent: '#eddcae' },
  mountain: { base: '#6b6459', light: '#928b7d', dark: '#423d35', accent: '#d8d2c4' },
  tundra: { base: '#8b9490', light: '#b0b9b4', dark: '#616a66', accent: '#eef3f2' },
  swamp: { base: '#4a5b45', light: '#63785a', dark: '#2d3a2b', accent: '#8aa87a' },
  urban: { base: '#7a7466', light: '#9a9281', dark: '#4f4a40', accent: '#c6bfae' },
};

function terrainTexture(id: string, size = 512, variant = 0): Buffer {
  const palette = BIOMES[id] ?? BIOMES.plains!;
  const base = rgba(palette.base);
  const light = rgba(palette.light);
  const dark = rgba(palette.dark);
  const accent = rgba(palette.accent);
  const cv = new Canvas(size, size);
  const seed = 11 + variant * 97 + id.length * 13;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const o = (y * size + x) * 4;
      const broad = fbm(x, y, { size, octaves: 5, baseFrequency: 3, seed });
      const fine = fbm(x + 91, y + 37, { size, octaves: 3, baseFrequency: 14, seed: seed + 3 });
      let mix = broad * 0.72 + fine * 0.28;

      if (id === 'mountain') {
        const ridge = ridged(x, y, { size, octaves: 4, baseFrequency: 5, seed: seed + 7 });
        mix = ridge * 0.85 + fine * 0.15;
      } else if (id === 'desert') {
        const dune = 0.5 + 0.5 * Math.sin((x / size) * Math.PI * 8 + broad * 3.4);
        mix = mix * 0.7 + dune * 0.3;
      } else if (id === 'ocean' || id === 'coast') {
        const swell = 0.5 + 0.5 * Math.sin((x / size) * Math.PI * 10 + (y / size) * Math.PI * 4 + broad * 2.2);
        mix = mix * 0.62 + swell * 0.38;
      } else if (id === 'forest') {
        const clump = fbm(x + 13, y + 71, { size, octaves: 2, baseFrequency: 22, seed: seed + 11 });
        mix = mix * 0.6 + clump * 0.4;
      } else if (id === 'urban') {
        const blockX = Math.abs(((x % 64) / 64) - 0.5);
        const blockY = Math.abs(((y % 64) / 64) - 0.5);
        const grid = Math.min(blockX, blockY) * 2;
        mix = mix * 0.55 + (1 - grid) * 0.45;
      }

      // Interpolate dark -> base -> light -> accent by mix.
      let r: number;
      let g: number;
      let b: number;
      if (mix < 0.4) {
        const k = mix / 0.4;
        r = dark.r * 255 + (base.r * 255 - dark.r * 255) * k;
        g = dark.g * 255 + (base.g * 255 - dark.g * 255) * k;
        b = dark.b * 255 + (base.b * 255 - dark.b * 255) * k;
      } else if (mix < 0.75) {
        const k = (mix - 0.4) / 0.35;
        r = base.r * 255 + (light.r * 255 - base.r * 255) * k;
        g = base.g * 255 + (light.g * 255 - base.g * 255) * k;
        b = base.b * 255 + (light.b * 255 - base.b * 255) * k;
      } else {
        const k = (mix - 0.75) / 0.25;
        r = light.r * 255 + (accent.r * 255 - light.r * 255) * k;
        g = light.g * 255 + (accent.g * 255 - light.g * 255) * k;
        b = light.b * 255 + (accent.b * 255 - light.b * 255) * k;
      }
      const grain = (fine - 0.5) * (id === 'ocean' ? 10 : 16);
      cv.data[o] = Math.max(0, Math.min(1, (r + grain) / 255));
      cv.data[o + 1] = Math.max(0, Math.min(1, (g + grain) / 255));
      cv.data[o + 2] = Math.max(0, Math.min(1, (b + grain) / 255));
      cv.data[o + 3] = 1;
    }
  }
  return cv.toPNG(`terrain.${id}.v${variant}`);
}

// ---------------------------------------------------------------------------
// Units
// ---------------------------------------------------------------------------

type UnitKind = 'mbt' | 'ifv' | 'apc' | 'spg' | 'mlrs' | 'recon' | 'infantry' | 'mech_infantry' | 'engineer' | 'sam' | 'fighter' | 'multirole' | 'bomber' | 'attack_aircraft' | 'transport_air' | 'helicopter_attack' | 'awacs' | 'destroyer' | 'frigate' | 'corvette' | 'submarine' | 'carrier' | 'amphib' | 'supply_ship';

function classify(id: string): UnitKind {
  const key = id.replace('unit.', '');
  if (key.startsWith('sam')) return 'sam';
  if (key.includes('helicopter')) return 'helicopter_attack';
  if (key.includes('fighter')) return 'fighter';
  if (key.includes('interceptor')) return 'fighter';
  if (key.includes('multirole') || key.includes('attack_aircraft')) return 'multirole';
  if (key.includes('bomber')) return 'bomber';
  if (key.includes('transport_air')) return 'transport_air';
  if (key.includes('awacs') || key.includes('recon_air')) return 'awacs';
  if (key.includes('carrier')) return 'carrier';
  if (key.includes('amphib')) return 'amphib';
  if (key.includes('supply_ship')) return 'supply_ship';
  if (key.includes('submarine')) return 'submarine';
  if (key.includes('destroyer')) return 'destroyer';
  if (key.includes('frigate')) return 'frigate';
  if (key.includes('corvette')) return 'corvette';
  if (key.includes('infantry')) return key.startsWith('mech') ? 'mech_infantry' : 'infantry';
  if (key.includes('engineer')) return 'engineer';
  if (key.includes('recon')) return 'recon';
  if (key.includes('spg')) return 'spg';
  if (key.includes('mlrs')) return 'mlrs';
  if (key.includes('apc')) return 'apc';
  if (key.includes('ifv')) return 'ifv';
  return 'mbt';
}

const hull = rgba('#7d8a68');
const hullLight = rgba('#a6b28c');
const hullDark = rgba('#525a45');
const track = rgba('#33382c');
const glass = rgba('#8fb6c9', 0.9);
const metal = rgba('#8d949c');
const tyre = rgba('#1b1e1c');

function renderUnit(id: string): Buffer {
  const S = 256;
  const kind = classify(id);
  const cv = new Canvas(S, S);
  const cx = S / 2;
  const cy = S / 2;

  const air = ['fighter', 'multirole', 'bomber', 'attack_aircraft', 'transport_air', 'awacs', 'helicopter_attack'].includes(kind);
  const naval = ['destroyer', 'frigate', 'corvette', 'submarine', 'carrier', 'amphib', 'supply_ship'].includes(kind);

  if (air) {
    if (kind === 'helicopter_attack') {
      cv.fillEllipse(cx, cy, 26, 74, 0, hullDark);
      cv.fillRect(cx - 8, cy - 30, 16, 70, hull);
      cv.fillEllipse(cx, cy + 32, 22, 14, 0, hull);
      // rotor blades
      cv.fillRect(cx - 92, cy - 3, 184, 6, rgba('#20252a', 0.82));
      cv.fillRect(cx - 3, cy - 78, 6, 150, rgba('#20252a', 0.7));
      cv.fillCircle(cx, cy - 6, 10, metal);
    } else if (kind === 'awacs' || kind === 'transport_air') {
      cv.fillEllipse(cx, cy, 22, 88, 0, hullLight);
      cv.fillPoly([{ x: cx - 96, y: cy - 18 }, { x: cx + 96, y: cy - 18 }, { x: cx + 70, y: cy + 26 }, { x: cx - 70, y: cy + 26 }], hull);
      cv.fillRect(cx - 34, cy + 62, 68, 20, hullDark);
      if (kind === 'awacs') cv.fillCircle(cx, cy - 26, 26, rgba('#c9ced4'));
    } else {
      const nose = kind === 'bomber' ? 78 : 92;
      cv.fillPoly([{ x: cx, y: cy - nose }, { x: cx + 18, y: cy + 30 }, { x: cx + 22, y: cy + 88 }, { x: cx - 22, y: cy + 88 }, { x: cx - 18, y: cy + 30 }], hullLight);
      const wingSpan = kind === 'bomber' ? 108 : 84;
      const wingY = kind === 'bomber' ? cy + 6 : cy - 4;
      cv.fillPoly([
        { x: cx - wingSpan, y: wingY + 30 },
        { x: cx + wingSpan, y: wingY + 30 },
        { x: cx + 26, y: wingY - 22 },
        { x: cx - 26, y: wingY - 22 },
      ], hull);
      cv.fillRect(cx - 34, cy + 74, 68, 18, hullDark);
      cv.fillEllipse(cx, cy - 26, 9, 16, 0, glass);
      if (kind === 'multirole' || kind === 'fighter') {
        cv.fillRect(cx - 66, cy + 22, 44, 8, hullDark);
        cv.fillRect(cx + 22, cy + 22, 44, 8, hullDark);
      }
    }
  } else if (naval) {
    const long = kind === 'carrier' ? 216 : kind === 'submarine' ? 190 : 176;
    const wide = kind === 'carrier' ? 62 : kind === 'submarine' ? 26 : 44;
    // Wake-free hull silhouette: pointed bow, square stern.
    cv.fillPoly([
      { x: cx, y: cy - long / 2 },
      { x: cx + wide / 2, y: cy - long / 2 + 34 },
      { x: cx + wide / 2, y: cy + long / 2 },
      { x: cx - wide / 2, y: cy + long / 2 },
      { x: cx - wide / 2, y: cy - long / 2 + 34 },
    ], kind === 'submarine' ? rgba('#2a3138') : hull);
    if (kind === 'carrier') {
      cv.fillRect(cx - wide / 2, cy - long / 2 + 18, wide, long - 34, rgba('#3d4449'));
      cv.stroke([{ x: cx, y: cy - long / 2 + 30 }, { x: cx, y: cy + long / 2 - 14 }], 3, rgba('#e8e4d6', 0.8));
      cv.fillRect(cx - 16, cy - 12, 32, 46, hullDark);
    } else if (kind === 'submarine') {
      cv.fillRect(cx - 9, cy - 24, 18, 54, rgba('#1c2226'));
      cv.fillCircle(cx, cy - 38, 5, metal);
    } else {
      cv.fillRect(cx - 18, cy - 42, 36, 52, hullLight);
      cv.fillRect(cx - 12, cy - 70, 24, 22, rgba('#b9b6ab'));
      cv.fillCircle(cx, cy + 22, 12, hullDark);
      cv.fillRect(cx - 26, cy + 6, 52, 10, rgba('#9aa0a6'));
    }
  } else {
    // Ground vehicles and infantry, all facing north.
    const trackPair = (inset: number): void => {
      cv.fillRoundRect(cx - 58, cy - 66 + inset, 28, 138 - inset * 2, 9, track);
      cv.fillRoundRect(cx + 30, cy - 66 + inset, 28, 138 - inset * 2, 9, track);
    };
    if (kind === 'infantry' || kind === 'mech_infantry' || kind === 'engineer') {
      // A squad reads as several figures, not a single dot.
      for (let i = 0; i < 4; i++) {
        const ox = (i % 2 === 0 ? -1 : 1) * 22;
        const oy = (i < 2 ? -1 : 1) * 22;
        cv.fillEllipse(cx + ox, cy + oy, 15, 19, 0.2, hullDark);
        cv.fillCircle(cx + ox, cy + oy - 3, 9, i === 0 ? hullLight : hull);
        cv.fillRect(cx + ox - 3, cy + oy + 12, 6, 14, track);
      }
      if (kind === 'engineer') cv.fillRect(cx - 4, cy - 58, 8, 30, rgba('#d8b45a'));
    } else {
      trackPair(kind === 'mbt' ? 0 : 6);
      const bodyW = kind === 'mlrs' ? 76 : kind === 'spg' ? 78 : 70;
      const bodyL = kind === 'spg' ? 120 : kind === 'mlrs' ? 128 : 112;
      cv.fillRoundRect(cx - bodyW / 2, cy - bodyL / 2, bodyW, bodyL, 7, hull);
      cv.fillRect(cx - bodyW / 2 + 4, cy - bodyL / 2 + 4, bodyW - 8, 14, hullLight);
      if (kind === 'mbt') {
        cv.fillCircle(cx, cy + 6, 38, hullDark);
        cv.fillCircle(cx, cy + 6, 30, hullLight);
        cv.fillRect(cx - 5, cy - 74, 10, 84, metal);
        cv.fillCircle(cx, cy + 6, 9, rgba('#2a2e29'));
      } else if (kind === 'spg') {
        cv.fillRoundRect(cx - 30, cy - 30, 60, 66, 8, hullDark);
        cv.fillRect(cx + 4, cy - 96, 9, 74, metal);
        cv.fillCircle(cx + 8, cy - 92, 6, rgba('#2a2e29'));
      } else if (kind === 'mlrs') {
        cv.fillRoundRect(cx - 34, cy - 36, 68, 62, 6, hullDark);
        for (let i = 0; i < 6; i++) {
          const ox = -22 + (i % 3) * 18;
          const oy = -28 + Math.floor(i / 3) * 20;
          cv.fillCircle(cx + ox, cy + oy, 6, rgba('#151a1c'));
          cv.fillCircle(cx + ox, cy + oy, 3, rgba('#6f767c'));
        }
      } else if (kind === 'sam') {
        cv.fillRoundRect(cx - 34, cy - 30, 68, 58, 7, hullDark);
        cv.fillCircle(cx, cy - 46, 18, rgba('#6d757c'));
        cv.fillCircle(cx, cy - 46, 10, rgba('#2a3136'));
        for (const ox of [-16, 0, 16]) cv.fillRect(cx + ox - 3, cy - 20, 6, 48, rgba('#b9bcb6'));
      } else if (kind === 'ifv' || kind === 'apc') {
        cv.fillRoundRect(cx - 24, cy - 24, 48, 60, 8, hullDark);
        cv.fillRect(cx + 2, cy - 66, 7, 44, metal);
        cv.fillCircle(cx, cy - 22, 12, hullLight);
      } else if (kind === 'recon') {
        cv.fillRoundRect(cx - 22, cy - 20, 44, 46, 8, hullDark);
        cv.fillRect(cx - 10, cy - 48, 20, 28, hullLight);
      } else {
        cv.fillRoundRect(cx - 22, cy - 22, 44, 52, 7, hullDark);
        cv.fillRect(cx - 4, cy - 58, 9, 40, metal);
      }
    }
  }

  const camo = camoSet(naval ? '#6a7d88' : air ? '#7b8796' : '#6f7b5c');
  if (!naval) applyCamo(cv, camo, Number(id.slice(-3).replace(/\D/g, '')) || 31, 26, 0.5);
  applyLighting(cv, 0.2);
  outline(cv, { r: 0.9, g: 0.94, b: 0.98, a: 0.95 }, 0.32);
  // Unit shadow, baked to the south-east like the reference art.
  const shadow = makeShadow(cv, 7, 0.55);
  const out = new Canvas(S, S);
  out.draw(shadow, 0.38, 7, 9);
  out.draw(cv, 1);
  return out.toPNG(`${id}.png`);
}

// ---------------------------------------------------------------------------
// Buildings
// ---------------------------------------------------------------------------

function renderBuilding(id: string): Buffer {
  const S = 256;
  const cv = new Canvas(S, S);
  const cx = S / 2;
  const cy = S / 2;
  const roof = rgba('#8b8d80');
  const roofLight = rgba('#b3b5a6');
  const roofDark = rgba('#5c5f56');
  const concrete = rgba('#6f7268');
  const kind = id.replace('building.', '');

  const pad = rectPoly(14, 14, S - 28, S - 28);
  cv.fillPoly(pad, concrete);
  cv.fillPoly(rectPoly(20, 20, S - 40, S - 40), rgba('#5a5d55'));

  if (kind === 'airbase' || kind === 'aircraft_factory') {
    cv.fillRoundRect(46, 30, 164, 74, 6, roof);
    cv.fillRect(56, 38, 144, 58, roofDark);
    for (let i = 0; i < 4; i++) cv.fillRect(62 + i * 36, 44, 22, 46, roofLight);
    cv.fillRect(30, 120, 196, 16, rgba('#33363a')); // runway
    for (let i = 0; i < 8; i++) cv.fillRect(36 + i * 24, 126, 12, 4, rgba('#e2dfd2'));
  } else if (kind === 'shipyard' || kind === 'naval_base') {
    cv.fillRect(20, 40, 216, 54, rgba('#1b4c63'));
    cv.fillRoundRect(28, 104, 120, 110, 4, roof);
    cv.fillRect(38, 114, 100, 90, roofDark);
    cv.fillRoundRect(160, 60, 68, 160, 12, roofLight);
    cv.stroke([{ x: 160, y: 80 }, { x: 228, y: 80 }], 6, rgba('#d8b45a'));
  } else if (kind === 'radar_station' || kind === 'sam_site') {
    cv.fillCircle(cx, cy + 24, 60, concrete);
    cv.fillCircle(cx, cy + 24, 44, roofDark);
    cv.fillEllipse(cx, cy + 10, 62, 26, 0, roofLight);
    cv.stroke([{ x: cx, y: cy + 10 }, { x: cx, y: cy - 44 }], 8, roof);
    cv.fillCircle(cx, cy - 46, 14, rgba('#d8b45a'));
    if (kind === 'sam_site') {
      for (const ox of [-46, 46]) {
        cv.fillRoundRect(cx + ox - 20, cy + 44, 40, 60, 6, roofDark);
        for (let i = 0; i < 2; i++) cv.fillCircle(cx + ox - 10 + i * 20, cy + 60, 8, rgba('#2b3034'));
      }
    }
  } else if (kind === 'power_plant' || kind === 'refinery' || kind === 'industrial_plant') {
    cv.fillRoundRect(34, 40, 120, 150, 6, roof);
    cv.fillRect(44, 50, 100, 130, roofDark);
    for (const [ox, oy] of [[176, 56], [206, 56], [176, 96]]) {
      cv.fillCircle(ox, oy, 24, roofLight);
      cv.fillCircle(ox, oy, 16, roof);
    }
    cv.fillRect(34, 200, 188, 18, roofLight);
  } else if (kind === 'vehicle_factory' || kind === 'ammo_plant') {
    cv.fillRoundRect(30, 46, 196, 128, 6, roof);
    cv.fillRect(40, 56, 176, 108, roofDark);
    for (let i = 0; i < 5; i++) cv.fillRect(50 + i * 34, 64, 22, 92, roofLight);
    cv.fillRect(30, 190, 196, 26, concrete);
  } else if (kind === 'residential') {
    for (let ry = 0; ry < 3; ry++) {
      for (let rx = 0; rx < 3; rx++) {
        const x = 34 + rx * 66;
        const y = 34 + ry * 66;
        cv.fillRoundRect(x, y, 54, 54, 3, roofDark);
        cv.fillRect(x + 5, y + 5, 44, 18, roofLight);
      }
    }
  } else {
    cv.fillRoundRect(38, 44, 180, 150, 6, roof);
    cv.fillRect(48, 54, 160, 130, roofDark);
    cv.fillRoundRect(96, 96, 64, 64, 4, roofLight);
    cv.fillCircle(cx, cy + 4, 12, rgba('#d8b45a'));
  }

  // Access roads and perimeter, shared by every building.
  cv.stroke([{ x: cx, y: 224 }, { x: cx, y: 248 }], 16, rgba('#4a4d47'));
  cv.stroke([{ x: 232, y: cy }, { x: 250, y: cy }], 14, rgba('#4a4d47'));
  applyLighting(cv, 0.22);
  outline(cv, { r: 0.86, g: 0.9, b: 0.92, a: 0.9 }, 0.24);

  const out = new Canvas(S, S);
  out.draw(makeShadow(cv, 9, 0.6), 0.5, 8, 10);
  out.draw(cv, 1);
  return out.toPNG(`${id}.png`);
}

// ---------------------------------------------------------------------------
// Audio: original procedural soundtrack
// ---------------------------------------------------------------------------

type Track = 'menu' | 'strategic' | 'wind' | 'ocean';

interface TrackSpec {
  seconds: number;
  bpm: number;
  root: number;
  minor: boolean;
}

const TRACKS: Record<Track, TrackSpec> = {
  menu: { seconds: 240, bpm: 66, root: 110, minor: true },
  strategic: { seconds: 300, bpm: 92, root: 98, minor: true },
  wind: { seconds: 180, bpm: 0, root: 146.83, minor: true },
  ocean: { seconds: 180, bpm: 0, root: 174.61, minor: true },
};

/** Simple deterministic stereo synthesizer: pads, bass, arpeggio and percussion. */
function renderTrack(name: Track): Buffer {
  const spec = TRACKS[name];
  const frames = Math.floor(spec.seconds * SAMPLE_RATE);
  const left = new Float32Array(frames);
  const right = new Float32Array(frames);
  const rnd = prng(name.length * 7717 + spec.root);

  const addTone = (
    startSec: number,
    durSec: number,
    freq: number,
    amp: number,
    pan: number,
    harmonics = [1, 0.42, 0.2],
    attack = 0.6,
    release = 1.4,
    detune = 0,
  ): void => {
    const start = Math.floor(startSec * SAMPLE_RATE);
    const len = Math.floor(durSec * SAMPLE_RATE);
    const fadeIn = Math.max(1, Math.floor(attack * SAMPLE_RATE));
    const fadeOut = Math.max(1, Math.floor(release * SAMPLE_RATE));
    const lGain = Math.sqrt(0.5 * (1 - pan));
    const rGain = Math.sqrt(0.5 * (1 + pan));
    const f = freq * (1 + detune);
    for (let i = 0; i < len; i++) {
      const idx = start + i;
      if (idx < 0 || idx >= frames) continue;
      const t = i / SAMPLE_RATE;
      let env = 1;
      if (i < fadeIn) env = i / fadeIn;
      const remain = len - i;
      if (remain < fadeOut) env = Math.min(env, remain / fadeOut);
      // Slow amplitude drift keeps pads from sounding like a test tone.
      env *= 0.86 + 0.14 * Math.sin(t * 0.7 + freq * 0.03);
      let s = 0;
      for (let h = 0; h < harmonics.length; h++) {
        s += harmonics[h]! * Math.sin(2 * Math.PI * f * (h + 1) * t + h * 0.4);
      }
      const v = s * amp * env * 0.22;
      left[idx]! += v * lGain;
      right[idx]! += v * rGain;
    }
  };

  const addNoise = (startSec: number, durSec: number, amp: number, pan: number, lowpass = 0.02): void => {
    const start = Math.floor(startSec * SAMPLE_RATE);
    const len = Math.floor(durSec * SAMPLE_RATE);
    let state = 0;
    const lGain = Math.sqrt(0.5 * (1 - pan));
    const rGain = Math.sqrt(0.5 * (1 + pan));
    for (let i = 0; i < len; i++) {
      const idx = start + i;
      if (idx < 0 || idx >= frames) continue;
      const w = rnd() * 2 - 1;
      state += (w - state) * lowpass;
      const t = i / len;
      const env = Math.min(1, t * 24) * (1 - t) ** 1.6;
      const v = state * amp * env;
      left[idx]! += v * lGain;
      right[idx]! += v * rGain;
    }
  };

  if (name === 'menu' || name === 'strategic') {
    const beat = 60 / spec.bpm;
    const bar = beat * 4;
    // i - VI - III - VII, resolved to i on the last bar of each cycle.
    const progression = [0, 8, 3, 10];
    const scale = spec.minor ? [0, 2, 3, 5, 7, 8, 10] : [0, 2, 4, 5, 7, 9, 11];
    const noteFreq = (semi: number): number => spec.root * 2 ** (semi / 12);
    const bars = Math.ceil(spec.seconds / bar);
    for (let b = 0; b < bars; b++) {
      const chordRoot = progression[b % progression.length]!;
      const time = b * bar;
      // Pad: root, third, fifth, plus an octave colour note.
      const chord = [chordRoot, chordRoot + 3, chordRoot + 7, chordRoot + 12];
      chord.forEach((semi, index) => {
        addTone(time, bar * 1.08, noteFreq(semi), 0.75 - index * 0.1, (index - 1.5) * 0.35, [1, 0.36, 0.18, 0.08], 1.5, 2.2);
        addTone(time, bar * 1.08, noteFreq(semi), 0.28, (1.5 - index) * 0.4, [1, 0.2], 2, 2.4, 0.004);
      });
      // Bass
      addTone(time, beat * 1.7, noteFreq(chordRoot - 12), 1.1, 0, [1, 0.5, 0.25], 0.05, 0.5);
      addTone(time + beat * 2, beat * 1.4, noteFreq(chordRoot - 12), 0.8, 0, [1, 0.4], 0.05, 0.6);
      if (name === 'strategic') {
        // Driving arpeggio and a pulse on the beat.
        const steps = 8;
        for (let s = 0; s < steps; s++) {
          const semi = scale[(s + b) % scale.length]! + chordRoot;
          addTone(time + (s * bar) / steps, bar / steps * 1.4, noteFreq(semi + 12), 0.32, s % 2 ? 0.3 : -0.3, [1, 0.25], 0.02, 0.2);
        }
        addNoise(time, 0.22, 0.5, 0.1, 0.09);
        addNoise(time + beat * 2, 0.3, 0.4, -0.1, 0.07);
        addNoise(time + beat * 3.5, 0.16, 0.22, 0.25, 0.3);
      } else {
        addNoise(time + beat * 2, bar * 0.7, 0.06, 0.2, 0.006);
      }
    }
  } else {
    // Ambient beds: wind and ocean are filtered noise with slow swells.
    const swell = name === 'ocean' ? 0.09 : 0.14;
    let stateL = 0;
    let stateR = 0;
    for (let i = 0; i < frames; i++) {
      const t = i / SAMPLE_RATE;
      const wl = rnd() * 2 - 1;
      const wr = rnd() * 2 - 1;
      stateL += (wl - stateL) * (name === 'ocean' ? 0.012 : 0.03);
      stateR += (wr - stateR) * (name === 'ocean' ? 0.012 : 0.03);
      const envelope = 0.55 + 0.45 * Math.sin(t * swell + Math.sin(t * 0.03) * 2);
      const tone = Math.sin(2 * Math.PI * spec.root * t) * 0.05 + Math.sin(2 * Math.PI * spec.root * 1.5 * t) * 0.03;
      left[i] = (stateL * 2.4 + tone) * envelope * 0.7;
      right[i] = (stateR * 2.4 + tone * 1.1) * envelope * 0.7;
    }
  }

  // Loop-safe crossfade: blend the tail into the head.
  const fade = Math.floor(2.5 * SAMPLE_RATE);
  for (let i = 0; i < fade; i++) {
    const k = i / fade;
    const tail = frames - fade + i;
    left[i] = left[i]! * k + left[tail]! * (1 - k);
    right[i] = right[i]! * k + right[tail]! * (1 - k);
  }
  for (let i = 0; i < fade; i++) {
    const k = i / fade;
    left[frames - fade + i] = left[frames - fade + i]! * (1 - k);
    right[frames - fade + i] = right[frames - fade + i]! * (1 - k);
  }

  // Soft limiter, then 16-bit PCM.
  const data = Buffer.alloc(44 + frames * 4);
  data.write('RIFF', 0, 'ascii');
  data.writeUInt32LE(36 + frames * 4, 4);
  data.write('WAVE', 8, 'ascii');
  data.write('fmt ', 12, 'ascii');
  data.writeUInt32LE(16, 16);
  data.writeUInt16LE(1, 20); // PCM
  data.writeUInt16LE(2, 22); // stereo
  data.writeUInt32LE(SAMPLE_RATE, 24);
  data.writeUInt32LE(SAMPLE_RATE * 4, 28);
  data.writeUInt16LE(4, 32);
  data.writeUInt16LE(16, 34);
  data.write('data', 36, 'ascii');
  data.writeUInt32LE(frames * 4, 40);
  let offset = 44;
  for (let i = 0; i < frames; i++) {
    const l = Math.tanh(left[i]! * 1.05);
    const r = Math.tanh(right[i]! * 1.05);
    data.writeInt16LE(Math.round(Math.max(-1, Math.min(1, l)) * 32767), offset);
    data.writeInt16LE(Math.round(Math.max(-1, Math.min(1, r)) * 32767), offset + 2);
    offset += 4;
  }
  return data;
}

// ---------------------------------------------------------------------------
// Registry wiring
// ---------------------------------------------------------------------------

interface AssetEntry {
  id: string;
  path: string | null;
  width?: number;
  height?: number;
  [key: string]: unknown;
}

function wireRegistry(): void {
  const file = path.join(ROOT, 'data', 'assets.json');
  const entries = JSON.parse(fs.readFileSync(file, 'utf8')) as AssetEntry[];
  const audioPaths: Record<string, string> = {
    'asset.audio.music.menu': 'audio/music.menu.wav',
    'asset.audio.music.strategic': 'audio/music.strategic.wav',
    'asset.audio.ambient.wind': 'audio/ambient.wind.wav',
    'asset.audio.ambient.ocean': 'audio/ambient.ocean.wav',
  };
  for (const entry of entries) {
    if (audioPaths[entry.id]) entry.path = audioPaths[entry.id]!;
    if (entry.id.startsWith('terrain.')) {
      entry.width = 512;
      entry.height = 512;
    }
    if (entry.id.startsWith('unit.')) {
      entry.width = 256;
      entry.height = 256;
    }
    if (entry.id.startsWith('building.')) {
      entry.width = 256;
      entry.height = 256;
    }
  }
  fs.writeFileSync(file, `${JSON.stringify(entries, null, 2)}\n`);
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

function main(): void {
  const only = process.argv[2] ?? 'all';

  if (only === 'all' || only === 'art') {
    ensure(path.join(ASSETS, 'terrain'));
    for (const id of Object.keys(BIOMES)) {
      const png = terrainTexture(id);
      fs.writeFileSync(path.join(ASSETS, 'terrain', `terrain.${id}.png`), png);
    }
    console.log(`terrain: ${Object.keys(BIOMES).length} textures`);

    ensure(path.join(ASSETS, 'unit'));
    const unitIds = (JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'units.json'), 'utf8')) as Array<{ id: string }>).map((u) => u.id);
    let unitBytes = 0;
    for (const id of unitIds) {
      const png = renderUnit(id);
      const target = path.join(ASSETS, 'unit', `${id}.png`);
      fs.writeFileSync(target, png);
      unitBytes += png.length;
    }
    console.log(`units: ${unitIds.length} sprites (${(unitBytes / 1024 / 1024).toFixed(1)} MB)`);

    ensure(path.join(ASSETS, 'building'));
    const buildingIds = (JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'buildings.json'), 'utf8')) as Array<{ id: string }>).map((b) => b.id);
    for (const id of buildingIds) {
      fs.writeFileSync(path.join(ASSETS, 'building', `${id}.png`), renderBuilding(id));
    }
    console.log(`buildings: ${buildingIds.length} sprites`);
    wireRegistry();
  }

  if (only === 'all' || only === 'audio') {
    ensure(path.join(ASSETS, 'audio'));
    const names: Record<Track, string> = {
      menu: 'music.menu.wav',
      strategic: 'music.strategic.wav',
      wind: 'ambient.wind.wav',
      ocean: 'ambient.ocean.wav',
    };
    for (const name of Object.keys(TRACKS) as Track[]) {
      const started = Date.now();
      const wav = renderTrack(name);
      fs.writeFileSync(path.join(ASSETS, 'audio', names[name]), wav);
      console.log(`audio: ${name} → ${(wav.length / 1024 / 1024).toFixed(1)} MB in ${((Date.now() - started) / 1000).toFixed(1)}s`);
    }
    wireRegistry();
  }

  if (only === 'all') {
    console.log('done');
  }
}

main();
