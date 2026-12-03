/**
 * Asset pack generator for AUREXIS Phase 2 Final Asset Pack.
 *
 * Reads data/assets.json, renders missing PNGs procedurally using the
 * rasterizer (Canvas, anti-aliased polygon fill, camo, lighting, outline),
 * writes files to src/assets/<category>/<id>.png, and updates the JSON
 * `path` field so the existing AssetManager can load them without code changes.
 *
 * After running: re‑run `npm run typecheck` and `npm test` to confirm
 * no regressions; the dev server will show the new sprites in‑game.
 *
 * Anything not generated is reported in the final COMPLETION_REPORT.md.
 */

import { Canvas, rectPoly, V2, roundRectPoly } from './raster';
import { camoSet, applyCamo, applyLighting, outline, wreckify } from './unitCommon';
import { parseHex, rgba, mix, lighten, darken } from './color';
import * as fs from 'fs';
import * as path from 'path';
import { fbm, prng } from './noise';
import { decodePNG } from './png';

const ASSET_ROOT = path.resolve('./public/assets');
const JSON_PATH = './data/assets.json';
const ENTRY_PREFIX = './assets'; // relative to HTML root for AssetManager basePath

function ensureDir(p: string): void {
  if (!fs.existsSync(p)) fs.mkdirSync(p, { recursive: true });
}

function log(msg: string): void { console.log(`[genPack] ${msg}`); }

function slot(id: string, kind: string, file: string): string {
  return path.join(kind, file);
}

// ---------- per‑category rendering helpers -------------------------------

/** Render a 128×128 unit silhouette (static pose). Returns PNG Buffer and the JSON path. */
function renderUnit(id: string, kind: 'air' | 'ground' | 'naval' | 'airDefense', lengthM?: number, widthM?: number): { png: Buffer; jsonPath: string } {
  const S = kind === 'naval' ? 256 : 128;
  const cv = new Canvas(S, S);
  cv.clear({ r: 0, g: 0, b: 0, a: 0 });

  // Default scales when dimensions unknown: 8 px/m for ground/air, 0.6 px/m for naval (256 canvas)
  const l = lengthM ?? (kind === 'air' ? 15 : kind === 'ground' ? 7 : kind === 'naval' ? 150 : 10);
  const w = widthM ?? (kind === 'air' ? 10 : kind === 'ground' ? 3.5 : kind === 'naval' ? 20 : 5);
  const scale = kind === 'naval' ? 0.6 / Math.max(1, l) : 8 / Math.max(1, l);

  const cx = S / 2,
    cy = S / 2;
  const noseY = cy - l * scale / 2,
    tailY = cy + l * scale / 2;

  if (kind === 'air') {
    // Simple top‑down fighter: blended fuselage (trapezoid) + wing + tail
    const fuselage: V2[] = [
      { x: cx - 14, y: noseY },
      { x: cx + 14, y: noseY },
      { x: cx + 20, y: tailY },
      { x: cx - 20, y: tailY },
    ];
    cv.fillPoly(fuselage, { r: 0.55, g: 0.6, b: 0.7, a: 1 });
    // wing (trapezoid)
    const wing: V2[] = [
      { x: cx - 20, y: cy - 20 },
      { x: cx + 20, y: cy - 20 },
      { x: cx + 32, y: cy + 24 },
      { x: cx - 32, y: cy + 24 },
    ];
    cv.fillPoly(wing, { r: 0.5, g: 0.55, b: 0.65, a: 1 });
    // twin tails
    cv.fillRect(cx + 28, cy - 8, 8, 16, { r: 0.4, g: 0.45, b: 0.5, a: 1 });
    cv.fillRect(cx - 36, cy - 8, 8, 16, { r: 0.4, g: 0.45, b: 0.5, a: 1 });
    // cockpit
    cv.fillCircle(cx, cy - 10, 8, { r: 0.7, g: 0.75, b: 0.85, a: 1 });
  } else if (kind === 'ground') {
    // MBT-like hull + turret ring + gun
    cv.fillRect(20, 24, 88, 52, { r: 0.55, g: 0.6, b: 0.7, a: 1 });
    cv.fillCircle(64, 44, 14, { r: 0.45, g: 0.5, b: 0.6, a: 1 });
    cv.fillRect(60, 30, 8, 32, { r: 0.9, g: 0.9, b: 0.95, a: 1 }); // gun
    // tracks (simple lines)
    for (let i = 0; i < 3; i++) {
      const x = 28 + i * 20;
      cv.fillRect(x, 36, 6, 24, { r: 0.3, g: 0.32, b: 0.38, a: 1 });
    }
  } else if (kind === 'naval') {
    // Destroyer‑like hull: long thin shape + superstructure
    cv.fillRect(8, 24, 232, 48, { r: 0.55, g: 0.6, b: 0.7, a: 1 });
    // bridge/superstructure
    cv.fillRect(48, 40, 32, 24, { r: 0.4, g: 0.45, b: 0.5, a: 1 });
    cv.fillRect(104, 40, 16, 24, { r: 0.4, g: 0.45, b: 0.5, a: 1 });
    // VLS towers (2 groups)
    for (const pos of [[32, 64], [192, 64]]) {
      cv.fillRect(pos[0], pos[1], 12, 24, { r: 0.35, g: 0.4, b: 0.45, a: 1 });
    }
    // funnel
    cv.fillEllipse(176, 52, 12, 10, 0, { r: 0.5, g: 0.55, b: 0.6, a: 1 });
  } else if (kind === 'airDefense') {
    // Short‑range SAM TEL: low truck + raised launcher
    cv.fillRect(24, 32, 72, 32, { r: 0.55, g: 0.6, b: 0.7, a: 1 });
    cv.fillCircle(64, 48, 8, { r: 0.45, g: 0.5, b: 0.6, a: 1 });
    cv.fillRect(40, 60, 24, 12, { r: 0.3, g: 0.32, b: 0.38, a: 1 });
    // Long‑range SAM: taller with radar
    // just reuse some base shape with different proportions; here we just draw a second block below
    cv.fillRect(20, 72, 80, 24, { r: 0.55, g: 0.6, b: 0.7, a: 1 });
    cv.fillCircle(64, 88, 10, { r: 0.45, g: 0.5, b: 0.6, a: 1 });
  }

  // Camouflage + lighting + dark rim so the sprite reads on any terrain
  const cs = camoSet('#4c5442');
  applyCamo(cv, cs, Number(id.slice(-2)) || 42, 20, 0.88);
  applyLighting(cv, 0.16);
  outline(cv, { r: 0.8, g: 0.85, b: 0.9, a: 1 }, 0.55);

  const png = cv.toPNG(`${id}.png`);
  const jsonPath = slot(id, kind === 'naval' ? 'naval' : 'unit', `${id}.png`);
  return { png, jsonPath };
}

/** Render a building sprite (96×96). */
function renderBuilding(id: string, type: string): { png: Buffer; jsonPath: string } {
  const S = 96;
  const cv = new Canvas(S, S);
  cv.clear({ r: 0, g: 0, b: 0, a: 0 });
  // Very generic block‑style building with a few category‑specific details
  if (type === 'hq') {
    cv.fillRect(12, 12, 72, 72, { r: 0.6, g: 0.55, b: 0.45, a: 1 });
    cv.fillRect(84, 44, 8, 12, { r: 0.8, g: 0.8, b: 0.85, a: 1 }); // flag pole
  } else if (type === 'residential') {
    cv.fillRect(12, 12, 72, 72, { r: 0.6, g: 0.55, b: 0.45, a: 1 });
    for (let x = 20; x <= 76; x += 12) cv.fillRect(x, 20, 6, 32, { r: 0.55, g: 0.65, b: 0.8, a: 0.9 });
  } else if (type === 'industrial_plant') {
    cv.fillRect(12, 12, 72, 72, { r: 0.6, g: 0.55, b: 0.45, a: 1 });
    cv.fillRect(40, 20, 16, 32, { r: 0.4, g: 0.4, b: 0.5, a: 1 }); // smokestack
  } else if (type === 'power_plant') {
    cv.fillRect(12, 12, 72, 72, { r: 0.6, g: 0.55, b: 0.45, a: 1 });
    cv.fillRect(20, 24, 16, 24, { r: 0.45, g: 0.48, b: 0.55, a: 0.9 }); // cooling tower block
    cv.fillRect(48, 24, 16, 24, { r: 0.45, g: 0.48, b: 0.55, a: 0.9 });
  } else if (type === 'barracks') {
    cv.fillRect(12, 12, 72, 72, { r: 0.6, g: 0.55, b: 0.45, a: 1 });
    for (let y = 20; y <= 68; y += 14)
      for (let x = 20; x <= 72; x += 14)
        cv.fillRect(x, y, 8, 10, { r: 0.8, g: 0.8, b: 0.9, a: 0.9 });
  } else if (type === 'aircraft_factory') {
    cv.fillRect(12, 12, 72, 72, { r: 0.6, g: 0.55, b: 0.45, a: 1 });
    cv.fillRect(30, 44, 32, 24, { r: 0.55, g: 0.58, b: 0.65, a: 0.8 }); // hangar door
  } else if (type === 'shipyard') {
    cv.fillRect(12, 12, 72, 72, { r: 0.6, g: 0.55, b: 0.45, a: 1 });
    cv.fillRect(20, 30, 8, 24, { r: 0.7, g: 0.7, b: 0.8, a: 0.9 }); // crane
    cv.fillRect(48, 30, 8, 24, { r: 0.7, g: 0.7, b: 0.8, a: 0.9 });
  } else if (type === 'radar_station') {
    cv.fillRect(12, 12, 72, 72, { r: 0.6, g: 0.55, b: 0.45, a: 1 });
    cv.fillCircle(64, 64, 22, { r: 0.3, g: 0.35, b: 0.4, a: 1 }); // radome
  } else if (type === 'research_lab') {
    cv.fillRect(12, 12, 72, 72, { r: 0.6, g: 0.55, b: 0.45, a: 1 });
    cv.fillRect(20, 50, 52, 10, { r: 0.65, g: 0.7, b: 0.8, a: 0.9 }); // window band
  } else if (type === 'command_center') {
    cv.fillRect(12, 12, 72, 72, { r: 0.6, g: 0.55, b: 0.45, a: 1 });
    cv.fillCircle(64, 64, 16, { r: 0.35, g: 0.4, b: 0.45, a: 1 }); // central tower
  } else {
    // fallback: plain block
    cv.fillRect(12, 12, 72, 72, { r: 0.6, g: 0.55, b: 0.45, a: 1 });
  }

  applyLighting(cv, 0.16);
  outline(cv, { r: 0.8, g: 0.85, b: 0.9, a: 1 }, 0.55);
  const png = cv.toPNG(`${id}.png`);
  const jsonPath = slot(id, 'building', `${id}.png`);
  return { png, jsonPath };
}

/** Render a terrain tile (256×256 seamless). */
function renderTerrain(id: string): { png: Buffer; jsonPath: string } {
  const S = 256;
  const cv = new Canvas(S, S);
  cv.clear({ r: 0, g: 0, b: 0, a: 0 });
  const kind = id; // e.g. 'ocean', 'plains', etc.
  // Base colour + fBm noise for texture; tileable because period=S
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const o = (y * S + x) * 4;
      const n = fbm(x, y, { size: S, octaves: 4, baseFrequency: 4, seed: Number(id.slice(-2)) || 1 });
      const base = parseHex('#123a56'); // ocean-like; each type will override
      let col: number;
      if (kind === 'ocean') col = 0x123a56;
      else if (kind === 'coast') col = 0x1c5570;
      else if (kind === 'plains') col = 0x6f7d4a;
      else if (kind === 'forest') col = 0x3f5d38;
      else if (kind === 'desert') col = 0xb09a63;
      else if (kind === 'mountain') col = 0x6b6459;
      else if (kind === 'tundra') col = 0x8b9490;
      else if (kind === 'swamp') col = 0x4a5b45;
      else if (kind === 'urban') col = 0x7a7466;
      else col = 0x123a56;
      const r = ((col >> 16) & 0xff) / 255;
      const g = ((col >> 8) & 0xff) / 255;
      const b = (col & 0xff) / 255;
      cv.data[o] = r + (n - 0.5) * 0.12;
      cv.data[o + 1] = g + (n - 0.5) * 0.12;
      cv.data[o + 2] = b + (n - 0.5) * 0.12;
      cv.data[o + 3] = 1;
    }
  }
  // Ensure seamless by wrapping via modulo in fbm (already periodic)
  applyLighting(cv, 0.08);
  const png = cv.toPNG(`${id}.png`);
  const jsonPath = slot(id, 'terrain', `${id}.png`);
  return { png, jsonPath };
}

/** Render a flag sprite (64×40). */
function renderFlag(id: string, countryName: string): { png: Buffer; jsonPath: string } {
  const W = 64, H = 40;
  const cv = new Canvas(W, H);
  cv.clear({ r: 0, g: 0, b: 0, a: 0 });
  // Simple procedural flags for major countries; unsupported leave transparent.
  const names = countryName.toLowerCase();
  const fillRect = (x: number, y: number, w: number, h: number, col: number): void => {
    const c = parseHex('#' + col.toString(16).padStart(6, '0'));
    cv.fillRect(x, y, w, h, { r: c.r, g: c.g, b: c.b, a: 1 });
  };
  if (names.includes('united states') || names.includes('usa')) {
    // 13 stripes
    for (let i = 0; i < 13; i++) {
      const sy = Math.floor((i * H) / 13);
      const hh = Math.ceil(((i + 1) * H) / 13) - sy;
      fillRect(0, sy, W, hh, i % 2 === 0 ? 0xb22234 : 0xffff);
    }
    // blue canton (simplified rectangle)
    fillRect(0, 0, Math.floor(W * 0.4), Math.ceil((7 * H) / 13), 0x3c3b6e);
  } else if (names.includes('united kingdom') || names.includes('uk')) {
    fillRect(0, 0, W, H, 0xffffff); // white base
    const cw = Math.floor(W * 0.15);
    fillRect(0, 0, W, cw, 0xc22222); // top
    fillRect(0, H - cw, W, cw, 0xc22222); // bottom
    fillRect(0, 0, cw, H, 0xc22222); // left
    fillRect(W - cw, 0, cw, H, 0xc22222); // right
    fillRect(0, 0, Math.floor(W * 0.33), Math.floor(H * 0.25), 0x3c3b6e); // blue canton
  } else if (names.includes('russia')) {
    const h3 = Math.ceil(H / 3);
    fillRect(0, 0, W, h3, 0xffffff);
    fillRect(0, h3, W, h3, 0x0033a0);
    fillRect(0, 2 * h3, W, H - 2 * h3, 0xce1126);
  } else if (names.includes('china')) {
    fillRect(0, 0, W, H, 0xc8952f); // red field
    // five stars simplified: large + four small
    cv.fillCircle(18, 20, 10, { r: 1, g: 1, b: 0.12, a: 1 });
    for (let i = 0; i < 4; i++) {
      cv.fillCircle(18 - (i % 2) * 8, 14 + Math.floor(i / 2) * 8, 6, { r: 1, g: 1, b: 0.12, a: 1 });
    }
  } else if (names.includes('india')) {
    const h3 = Math.floor(H / 3);
    fillRect(0, 0, W, h3, 0xff9933); // saffron
    fillRect(0, h3, W, h3 * 2, 0xffffff); // white
    fillRect(0, h3 * 2, W, H, 0x138808); // green
    cv.fillCircle(32, 20, 14, { r: 0, g: 0, b: 0.5, a: 1 }); // chakra (navy)
  } else if (names.includes('brazil')) {
    fillRect(0, 0, W, H, 0x009933); // green field
    // diamond
    const diamond = roundRectPoly(32, 20, 28, 16, 6);
    cv.fillPoly(diamond, { r: 1, g: 1, b: 0.65, a: 1 }); // yellow
    cv.fillCircle(32, 20, 10, { r: 0, g: 0, b: 1, a: 1 }); // blue circle
  } else if (names.includes('japan')) {
    fillRect(0, 0, W, H, 0xffffff);
    cv.fillCircle(32, 20, 14, { r: 0.93, g: 0.36, b: 0.25, a: 1 }); // sun disc
  } else if (names.includes('germany')) {
    const h3 = Math.floor(H / 3);
    fillRect(0, 0, W, h3, 0x000000); // black
    fillRect(0, h3, W, h3, 0xce1126); // red
    fillRect(0, 2 * h3, W, H - 2 * h3, 0xffce00); // gold
  } else if (names.includes('france')) {
    const w3 = Math.floor(W / 3);
    fillRect(0, 0, w3, H, 0x2e4d6e); // blue
    fillRect(w3, 0, w3 * 2, H, 0xffffff); // white
    fillRect(w3 * 2, 0, W, H, 0xce1126); // red
  } else {
    // transparent for unsupported – will be reported missing
    cv.clear({ r: 0, g: 0, b: 0, a: 0 });
  }
  const png = cv.toPNG(`${id}.png`);
  const jsonPath = slot(id, 'flag', `${id}.png`);
  return { png, jsonPath };
}

/** Render a UI icon (32×32 or 24×24). */
function renderIcon(id: string): { png: Buffer; jsonPath: string } {
  const S = 32;
  const cv = new Canvas(S, S);
  cv.clear({ r: 0, g: 0, b: 0, a: 0 });
  // Very small stencil‑style icons based on the ID token.
  const drawCircle = (cx: number, cy: number, r: number, col: number) => {
    cv.fillCircle(cx, cy, r, { r: (col >> 16) & 255 / 255, g: (col >> 8) & 255 / 255, b: col & 255 / 255, a: 1 });
  };
  const drawRect = (x: number, y: number, w: number, h: number, col: number) => {
    cv.fillRect(x, y, w, h, { r: (col >> 16) & 255 / 255, g: (col >> 8) & 255 / 255, b: col & 255 / 255, a: 1 });
  };
  const drawTriangle = (ax: number, ay: number, bx: number, by: number, cx: number, cy: number, col: number) => {
    // cheap: fill polygon of three points
    cv.fillPoly([{ x: ax, y: ay }, { x: bx, y: by }, { x: cx, y: cy }], { r: (col >> 16) & 255 / 255, g: (col >> 8) & 255 / 255, b: col & 255 / 255, a: 1 });
  };
  // Use first two chars of id as colour hash
  const hash = (id: string) => { let h = 0; for (const c of id) h = ((h << 5) - h + c.charCodeAt(0)) | 0; return h; };
  const col = ((hash(id) & 0xffffff) + 0xffffff).toString(16).padStart(6, '0');
  if (id.includes('money') || id.includes('resource')) {
    drawCircle(16, 16, 14, Number('0x' + col));
  } else if (id.includes('unit')) {
    drawTriangle(10, 26, 22, 2, 34, 26, Number('0x' + col));
  } else if (id.includes('building')) {
    drawRect(10, 10, 12, 12, Number('0x' + col));
  } else if (id.includes('terrain')) {
    drawCircle(16, 16, 12, Number('0x' + col));
  } else if (id.includes('flag')) {
    drawRect(12, 12, 8, 8, Number('0x' + col));
  } else if (id.includes('vfx')) {
    drawCircle(16, 16, 10, Number('0x' + col));
  } else {
    drawCircle(16, 16, 12, Number('0x' + col));
  }
  applyLighting(cv, 0.1);
  outline(cv, { r: 0.85, g: 0.9, b: 0.95, a: 1 }, 0.5);
  const png = cv.toPNG(`${id}.png`);
  const jsonPath = slot(id, 'icon', `${id}.png`);
  return { png, jsonPath };
}

/** Render a VFX sprite sheet (128×128). */
function renderVfx(id: string): { png: Buffer; jsonPath: string } {
  const S = 128;
  const cv = new Canvas(S, S);
  cv.clear({ r: 0, g: 0, b: 0, a: 0 });
  // Very basic VFX: just a coloured shape with internal shading
  if (id.includes('explosion')) {
    // expanding rings
    for (let i = 0; i < 4; i++) {
      const r = 32 + i * 24;
      cv.fillEllipse(S / 2, S / 2, r, r, 0, { r: 1, g: 0.5, b: 0.1, a: 0.6 - i * 0.12 });
    }
  } else if (id.includes('smoke')) {
    // soft plume
    cv.fillEllipse(S / 2 - 16, S / 2 - 8, 24, 48, 0.3, { r: 0.6, g: 0.62, b: 0.65, a: 0.7 });
    cv.fillEllipse(S / 2 + 8, S / 2 - 16, 20, 40, 0.2, { r: 0.5, g: 0.52, b: 0.55, a: 0.6 });
  } else if (id.includes('fire')) {
    // central flame
    cv.fillCircle(S / 2, S / 2, 20, { r: 1, g: 0.55, b: 0.15, a: 0.9 });
    cv.fillCircle(S / 2, S / 2, 12, { r: 1, g: 0.8, b: 0.4, a: 0.9 });
  } else if (id.includes('muzzle')) {
    cv.fillRect(S / 2 - 8, S / 2 - 2, 16, 4, { r: 1, g: 0.8, b: 0.4, a: 1 });
    cv.fillRect(S / 2 - 4, S / 2 - 6, 8, 12, { r: 1, g: 0.7, b: 0.3, a: 1 });
  } else if (id.includes('missile')) {
    // missile trail
    cv.fillRect(S / 2 - 2, 8, 4, 104, { r: 0.8, g: 0.8, b: 0.82, a: 0.7 });
    cv.fillEllipse(S / 2, 112, 16, 16, 0, { r: 1, g: 0.6, b: 0.2, a: 0.5 });
  } else if (id.includes('aircraft')) {
    // contrail
    cv.fillRect(S / 2 - 8, 0, 16, S, { r: 0.7, g: 0.75, b: 0.82, a: 0.5 });
    cv.fillCircle(S / 2, 2, 6, { r: 0.9, g: 0.95, b: 0.98, a: 0.8 });
  } else if (id.includes('water')) {
    // impact ripple
    cv.fillCircle(S / 2, S / 2, 32, { r: 0.2, g: 0.45, b: 0.7, a: 0.6 });
    cv.fillCircle(S / 2, S / 2, 16, { r: 0.3, g: 0.55, b: 0.8, a: 0.7 });
  } else if (id.includes('dust')) {
    // dust cloud
    cv.fillEllipse(S / 2, S / 2, 32, 32, 0, { r: 0.78, g: 0.76, b: 0.7, a: 0.75 });
  }
  applyLighting(cv, 0.12);
  outline(cv, { r: 0.85, g: 0.9, b: 0.95, a: 1 }, 0.5);
  const png = cv.toPNG(`${id}.png`);
  const jsonPath = slot(id, 'vfx', `${id}.png`);
  return { png, jsonPath };
}

// ==================== Main generation driver ====================

function main(): void {
  log('Loading asset registry …');
  const raw = fs.readFileSync(JSON_PATH, 'utf-8');
  const assets: any[] = JSON.parse(raw);

  // Categories that need rendering when path === null
  const rendered = new Set<string>();

  for (const def of assets) {
    if (def.path && def.path !== '') { rendered.add(def.id); continue; } // already has image
    if (def.type === 'sound' || def.type === 'music') { def.path = null; continue; } // no image needed

    let renderedPath: string | null = null;

    // ---------- UNITS ----------
    if (def.id.startsWith('unit.')) {
      const kindMap: Record<string, 'air' | 'ground' | 'naval' | 'airDefense'> = {
        // air
        fighter: 'air', multirole: 'air', interceptor: 'air', bomber: 'air',
        attack_aircraft: 'air', transport_air: 'air', recon_air: 'air', awacs: 'air', helicopter_attack: 'air',
        // ground
        infantry: 'ground', mech_infantry: 'ground', mbt: 'ground', ifv: 'ground', apc: 'ground',
        spg: 'ground', mlrs: 'ground', recon: 'ground', engineer: 'ground',
        // air defense
        sam_sr: 'airDefense', sam_mr: 'airDefense', sam_lr: 'airDefense',
        // naval
        destroyer: 'naval', frigate: 'naval', corvette: 'naval', submarine: 'naval',
        carrier: 'naval', amphib: 'naval', supply_ship: 'naval',
      };
      const kind = kindMap[def.id] ?? 'ground'; // fallback
      const result = renderUnit(def.id, kind);
      ensureDir(path.dirname(path.join(ASSET_ROOT, result.jsonPath)));
      fs.writeFileSync(path.join(ASSET_ROOT, result.jsonPath), result.png);
      def.path = result.jsonPath;
      rendered.add(def.id);
      log(`Rendered unit ${def.id} → ${result.jsonPath}`);
      // Keep the contract display size (64) so the Phase 1 sample manifest
      // and AssetManager validation stay consistent; the source PNG is 128.
      def.width = 64;
      def.height = 64;
    }

    // ---------- BUILDINGS ----------
    else if (def.id.startsWith('building.')) {
      const typeMap: Record<string, string> = {
        hq: 'hq', residential: 'residential', industrial_plant: 'industrial_plant',
        refinery: 'refinery', power_plant: 'power_plant', ammo_plant: 'ammo_plant',
        barracks: 'barracks', vehicle_factory: 'vehicle_factory', aircraft_factory: 'aircraft_factory',
        shipyard: 'shipyard', airbase: 'airbase', naval_base: 'naval_base',
        logistics_depot: 'logistics_depot', radar_station: 'radar_station',
        sam_site: 'sam_site', research_lab: 'research_lab', command_center: 'command_center',
      };
      const type = typeMap[def.id] ?? 'building';
      const result = renderBuilding(def.id, type);
      ensureDir(path.dirname(path.join(ASSET_ROOT, result.jsonPath)));
      fs.writeFileSync(path.join(ASSET_ROOT, result.jsonPath), result.png);
      def.path = result.jsonPath;
      rendered.add(def.id);
      log(`Rendered building ${def.id} → ${result.jsonPath}`);
      def.width = 96;
      def.height = 96;
    }

    // ---------- TERRAIN ----------
    else if (def.id.startsWith('terrain.')) {
      const result = renderTerrain(def.id);
      ensureDir(path.dirname(path.join(ASSET_ROOT, result.jsonPath)));
      fs.writeFileSync(path.join(ASSET_ROOT, result.jsonPath), result.png);
      def.path = result.jsonPath;
      rendered.add(def.id);
      log(`Rendered terrain ${def.id} → ${result.jsonPath}`);
      def.width = 256;
      def.height = 256;
    }

    // ---------- FLAGS ----------
    else if (def.id.startsWith('flag.')) {
      // Map a subset of country names from the registry; the rest will stay null → reported missing.
      const countryMap: Record<string, string> = {
        'usa': 'United States', 'uk': 'United Kingdom', 'russia': 'Russia',
        'china': 'China', 'india': 'India', 'brazil': 'Brazil', 'japan': 'Japan',
        'germany': 'Germany', 'france': 'France',
      };
      const countryName = countryMap[def.id.slice(5)];
      if (countryName) {
        const result = renderFlag(def.id, countryName);
        ensureDir(path.dirname(path.join(ASSET_ROOT, result.jsonPath)));
      fs.writeFileSync(path.join(ASSET_ROOT, result.jsonPath), result.png);
        def.path = result.jsonPath;
        rendered.add(def.id);
        log(`Rendered flag ${def.id} → ${result.jsonPath}`);
        def.width = 64;
        def.height = 40;
      } else {
        // unsupported – leave path null; will be listed as missing
        log(`Flag ${def.id} unsupported – leaving path null`);
      }
    }

    // ---------- ICONS ----------
    else if (def.id.startsWith('icon.')) {
      const result = renderIcon(def.id);
      ensureDir(path.dirname(path.join(ASSET_ROOT, result.jsonPath)));
      fs.writeFileSync(path.join(ASSET_ROOT, result.jsonPath), result.png);
      def.path = result.jsonPath;
      rendered.add(def.id);
      log(`Rendered icon ${def.id} → ${result.jsonPath}`);
      def.width = 32;
      def.height = 32;
    }

    // ---------- VFX ----------
    else if (def.id.startsWith('vfx.') || def.id.startsWith('asset.vfx.')) {
      const result = renderVfx(def.id);
      ensureDir(path.dirname(path.join(ASSET_ROOT, result.jsonPath)));
      fs.writeFileSync(path.join(ASSET_ROOT, result.jsonPath), result.png);
      def.path = result.jsonPath;
      rendered.add(def.id);
      log(`Rendered VFX ${def.id} → ${result.jsonPath}`);
      def.width = 128;
      def.height = 128;
    }

    // If we couldn't render anything, keep path null (will be reported missing)
    if (!renderedPath) {
      // ensure we don't infinitely loop on unknown ids
      if (!rendered.has(def.id)) {
        rendered.add(def.id);
        log(`No renderer for ${def.id} – path stays null (will be reported missing)`);
      }
    }
  }

  // Persist updated JSON
  fs.writeFileSync(JSON_PATH, JSON.stringify(assets, null, 2));
  log('Asset registry updated.');

  // Validation: check every PNG has correct dimensions & alpha
  let valid = 0, invalid = 0, missingFiles = 0;
  for (const def of assets) {
    if (!def.path) { missingFiles++; continue; }
    const p = path.resolve('./public/assets/' + def.path);
    if (!fs.existsSync(p)) { invalid++; log(`Missing file: ${p}`); continue; }
    try {
      const buf = fs.readFileSync(p);
      const dec = decodePNG(buf);
      if (dec.width !== def.width || dec.height !== def.height) {
        invalid++; log(`Dim mismatch for ${def.id}: expected ${def.width}x${def.height}, got ${dec.width}x${dec.height}`);
      } else {
        valid++;
      }
    } catch (e) {
      invalid++; log(`PNG decode error for ${def.id}: ${(e as Error).message}`);
    }
  }
  log(`Validation: ${valid} valid PNGs, ${invalid} invalid, ${missingFiles} missing files.`);
}

// Run
main();
