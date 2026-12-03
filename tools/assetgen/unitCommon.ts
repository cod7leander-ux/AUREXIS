/**
 * Shared drawing helpers for unit sprites.
 *
 * Consistency rules baked in here (documented in DOCS/ASSET_GUIDE.md):
 *  - north-up: the nose/bow points to -Y (up)
 *  - light from the upper-left, so highlights sit on the top/left edges and
 *    shadows fall to the bottom-right
 *  - soft dark outline so silhouettes read against any terrain colour
 */
import { Canvas, coverageMask, blurMask, type V2 } from './raster';
import type { RGBA } from './color';
import { parseHex, lighten, darken, mix } from './color';
import { fbm } from './noise';

export interface CamoSet {
  base: RGBA;
  light: RGBA;
  dark: RGBA;
  patch: RGBA;
}

export function camoSet(baseHex: string, patchHex?: string): CamoSet {
  const base = parseHex(baseHex);
  return {
    base,
    light: lighten(base, 0.16),
    dark: darken(base, 0.3),
    patch: parseHex(patchHex ?? '#2c3328'),
  };
}

/** Paint a two-tone camouflage over already-drawn pixels (alpha > 0). */
export function applyCamo(cv: Canvas, camo: CamoSet, seed: number, scale = 20, strength = 0.85): void {
  for (let y = 0; y < cv.h; y++) {
    for (let x = 0; x < cv.w; x++) {
      const o = (y * cv.w + x) * 4;
      if (cv.data[o + 3] <= 0.02) continue;
      const n = fbm(x * (256 / scale) * 0.25, y * (256 / scale) * 0.25, {
        size: 256,
        octaves: 3,
        baseFrequency: 4,
        seed,
      });
      const t = n > 0.52 ? Math.min(1, (n - 0.52) * 5) * strength : 0;
      if (t <= 0) continue;
      cv.data[o] = cv.data[o] * (1 - t) + camo.patch.r * t;
      cv.data[o + 1] = cv.data[o + 1] * (1 - t) + camo.patch.g * t;
      cv.data[o + 2] = cv.data[o + 2] * (1 - t) + camo.patch.b * t;
    }
  }
}

/** Directional lighting: brighter toward the upper-left, darker lower-right. */
export function applyLighting(cv: Canvas, strength = 0.16): void {
  const cx = cv.w / 2;
  const cy = cv.h / 2;
  const inv = 1 / Math.max(cv.w, cv.h);
  for (let y = 0; y < cv.h; y++) {
    for (let x = 0; x < cv.w; x++) {
      const o = (y * cv.w + x) * 4;
      if (cv.data[o + 3] <= 0.02) continue;
      // light direction (-1,-1) normalised
      const k = 1 - ((x - cx) + (y - cy)) * inv * strength;
      cv.data[o] *= k;
      cv.data[o + 1] *= k;
      cv.data[o + 2] *= k;
    }
  }
}

/** Dark rim so the unit separates from terrain at tiny on-screen sizes. */
export function outline(cv: Canvas, colour: RGBA, threshold = 0.55): void {
  const alpha = new Float32Array(cv.w * cv.h);
  for (let i = 0; i < cv.w * cv.h; i++) alpha[i] = cv.data[i * 4 + 3];
  const out = cv.clone();
  for (let y = 1; y < cv.h - 1; y++) {
    for (let x = 1; x < cv.w - 1; x++) {
      const i = y * cv.w + x;
      if (alpha[i] < threshold) continue;
      const right = alpha[i + 1];
      const down = alpha[i + cv.w];
      const right2 = alpha[i + 2];
      const anyEdge = right < 0.35 || down < 0.35;
      if (anyEdge) out.blendPixel(x, y, colour, 0.55);
      else if (right2 < 0.2) out.blendPixel(x, y, colour, 0.25);
    }
  }
  cv.data.set(out.data);
}

/** Wreck/derelict variant: desaturate, darken, tighten alpha. */
export function wreckify(cv: Canvas, damage: number): void {
  for (let i = 0; i < cv.w * cv.h; i++) {
    const o = i * 4;
    if (cv.data[o + 3] <= 0.02) continue;
    const luma = cv.data[o] * 0.3 + cv.data[o + 1] * 0.59 + cv.data[o + 2] * 0.11;
    const k = 0.45 * (1 - damage * 0.5);
    cv.data[o] = cv.data[o] * (1 - k) + luma * 0.25 * k;
    cv.data[o + 1] = cv.data[o + 1] * (1 - k) + luma * 0.24 * k;
    cv.data[o + 2] = cv.data[o + 2] * (1 - k) + luma * 0.22 * k;
    cv.data[o] *= 0.75;
    cv.data[o + 1] *= 0.72;
    cv.data[o + 2] *= 0.7;
  }
}

/** Smoke plume made of soft overlapping puffs; used by damaged/destroyed states. */
export function smokePlume(cv: Canvas, x: number, y: number, height: number, seed: number, intensity = 1): void {
  const puffs = Math.max(3, Math.round(height / 7));
  for (let i = 0; i < puffs; i++) {
    const t = i / (puffs - 1);
    const px = x + Math.sin(i * 1.7 + seed * 0.3) * 4 * t;
    const py = y - t * height;
    const r = (4 + t * 7) * intensity;
    const alpha = (0.55 - t * 0.35) * intensity;
    const tone = mix(parseHex('#6f6f6b'), parseHex('#2b2b2a'), t * 0.7);
    cv.fillCircle(px, py, r, { ...tone, a: alpha });
  }
}

/** Bright fire/burning spot with additive-looking hot core. */
export function flame(cv: Canvas, x: number, y: number, radius: number, seed: number): void {
  cv.fillCircle(x, y, radius, { r: 1, g: 0.45, b: 0.08, a: 0.85 });
  cv.fillCircle(x, y, radius * 0.6, { r: 1, g: 0.8, b: 0.35, a: 0.9 });
  cv.fillCircle(x + Math.sin(seed) * 2, y - radius * 0.5, radius * 0.35, { r: 1, g: 0.95, b: 0.8, a: 0.95 });
}

/** Exhaust/afterburner plume behind an engine. */
export function exhaust(cv: Canvas, x: number, y: number, len: number, width: number, hot: boolean): void {
  const colour: RGBA = hot ? { r: 1, g: 0.62, b: 0.24, a: 0.55 } : { r: 0.75, g: 0.78, b: 0.82, a: 0.28 };
  for (let i = 0; i < len; i++) {
    const t = i / len;
    const w = width * (1 - t * 0.55);
    cv.fillEllipse(x, y + i, w, 2.2, 0, { ...colour, a: colour.a * (1 - t) });
  }
}

/** Build a shadow image: pure black silhouette, offset by the caller at draw time. */
export function makeShadow(body: Canvas, softness = 3, opacity = 1): Canvas {
  const shadow = new Canvas(body.w, body.h);
  const mask = blurMask(body.alphaMask(), body.w, body.h, softness);
  shadow.paintMask(mask, { r: 0, g: 0, b: 0, a: 0.42 * opacity });
  return shadow;
}

/** Mirror a unit body to make an enemy/variant skin without a second drawing pass. */
export function mirror(cv: Canvas): Canvas {
  const out = new Canvas(cv.w, cv.h);
  for (let y = 0; y < cv.h; y++) {
    for (let x = 0; x < cv.w; x++) {
      const s = (y * cv.w + x) * 4;
      const d = (y * cv.w + (cv.w - 1 - x)) * 4;
      out.data[d] = cv.data[s];
      out.data[d + 1] = cv.data[s + 1];
      out.data[d + 2] = cv.data[s + 2];
      out.data[d + 3] = cv.data[s + 3];
    }
  }
  return out;
}

/** Convenience: polygon of a trapezoid between two chords at two spans. */
export function trapezoid(
  cx: number,
  y1: number,
  y2: number,
  half1: number,
  half2: number,
): [V2[], V2[]] {
  return [
    [
      { x: cx - half1, y: y1 },
      { x: cx - half2, y: y2 },
      { x: cx - half2 * 0.92, y: y2 },
      { x: cx - half1, y: y1 },
    ],
    [
      { x: cx + half1, y: y1 },
      { x: cx + half2, y: y2 },
      { x: cx + half2 * 0.92, y: y2 },
      { x: cx + half1, y: y1 },
    ],
  ];
}

export { coverageMask, parseHex, lighten, darken, mix };
