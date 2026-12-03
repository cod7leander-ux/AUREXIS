/**
 * Deterministic software rasteriser for the AUREXIS asset pack.
 *
 * No native dependencies: a float RGBA framebuffer plus analytic coverage for
 * polygons (4 sub-scanlines and fractional horizontal coverage) so sprites get
 * clean anti-aliased edges at small sizes, which matters because the RTS camera
 * draws units at roughly 16-38 px.
 */
import { encodePNG } from './png';
import type { RGBA } from './color';
import { rgba, mix, lighten, darken } from './color';

export interface V2 {
  x: number;
  y: number;
}

export const v2 = (x: number, y: number): V2 => ({ x, y });
export const cloneRGBA = (c: RGBA): RGBA => ({ r: c.r, g: c.g, b: c.b, a: c.a });

const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);

/** Filled polygon mask (0..1 coverage per pixel), computed once per shape. */
export function coverageMask(poly: V2[], w: number, h: number): Float32Array {
  const mask = new Float32Array(w * h);
  const n = poly.length;
  if (n < 3) return mask;
  const SUB = 4;
  const crossings: number[] = [];
  for (let py = 0; py < h; py++) {
    for (let s = 0; s < SUB; s++) {
      const y = py + (s + 0.5) / SUB;
      crossings.length = 0;
      for (let i = 0; i < n; i++) {
        const a = poly[i];
        const b = poly[(i + 1) % n];
        if (a.y === b.y) continue;
        if ((a.y <= y && b.y > y) || (b.y <= y && a.y > y)) {
          const t = (y - a.y) / (b.y - a.y);
          crossings.push(a.x + t * (b.x - a.x), b.y > a.y ? 1 : -1);
        }
      }
      if (!crossings.length) continue;
      // sort crossing indices by x
      const order: number[] = [];
      for (let i = 0; i < crossings.length; i += 2) order.push(i);
      order.sort((ia, ib) => crossings[ia] - crossings[ib]);
      let winding = 0;
      let start = 0;
      for (const i of order) {
        const prev = winding;
        winding += crossings[i + 1];
        if (prev === 0 && winding !== 0) start = crossings[i];
        else if (prev !== 0 && winding === 0) addSpan(mask, w, h, py, start, crossings[i], 1 / SUB);
      }
    }
  }
  return mask;
}

function addSpan(mask: Float32Array, w: number, h: number, py: number, x0: number, x1: number, weight: number): void {
  if (py < 0 || py >= h) return;
  let a = Math.max(0, x0);
  const b = Math.min(w, x1);
  if (b <= a) return;
  const rowOff = py * w;
  let px = Math.floor(a);
  while (px < b) {
    const overlap = Math.min(b, px + 1) - Math.max(a, px);
    if (overlap > 0) mask[rowOff + px] += overlap * weight;
    px++;
  }
}

/** Box-blur a mask (three passes approximate a Gaussian). */
export function blurMask(mask: Float32Array, w: number, h: number, radius: number): Float32Array {
  if (radius <= 0) return mask.slice();
  let src = mask.slice();
  const passes = 3;
  let tmp = new Float32Array(w * h);
  for (let p = 0; p < passes; p++) {
    // horizontal
    for (let y = 0; y < h; y++) {
      const rowOff = y * w;
      let acc = 0;
      const r = Math.max(1, Math.round(radius / passes));
      const window = r * 2 + 1;
      for (let x = -r; x <= r; x++) acc += src[rowOff + Math.min(w - 1, Math.max(0, x))];
      for (let x = 0; x < w; x++) {
        tmp[rowOff + x] = acc / window;
        const outIdx = Math.min(w - 1, Math.max(0, x - r));
        const inIdx = Math.min(w - 1, Math.max(0, x + r + 1));
        acc += src[rowOff + inIdx] - src[rowOff + outIdx];
      }
    }
    // vertical
    for (let x = 0; x < w; x++) {
      let acc = 0;
      const r = Math.max(1, Math.round(radius / passes));
      const window = r * 2 + 1;
      for (let y = -r; y <= r; y++) acc += tmp[Math.min(h - 1, Math.max(0, y)) * w + x];
      for (let y = 0; y < h; y++) {
        src[y * w + x] = acc / window;
        const outIdx = Math.min(h - 1, Math.max(0, y - r));
        const inIdx = Math.min(h - 1, Math.max(0, y + r + 1));
        acc += tmp[inIdx * w + x] - tmp[outIdx * w + x];
      }
    }
  }
  return src;
}

export class Canvas {
  readonly w: number;
  readonly h: number;
  /** Straight-alpha RGBA float data, 4 per pixel. */
  readonly data: Float32Array;

  constructor(w: number, h: number, fill?: RGBA) {
    this.w = w;
    this.h = h;
    this.data = new Float32Array(w * h * 4);
    if (fill) this.clear(fill);
  }

  clear(c: RGBA): void {
    for (let i = 0; i < this.w * this.h; i++) {
      this.data[i * 4] = c.r;
      this.data[i * 4 + 1] = c.g;
      this.data[i * 4 + 2] = c.b;
      this.data[i * 4 + 3] = c.a;
    }
  }

  /** Copy of this canvas. */
  clone(): Canvas {
    const copy = new Canvas(this.w, this.h);
    copy.data.set(this.data);
    return copy;
  }

  /** Blend colour `c` with coverage `k` (0..1) over pixel (x,y). */
  blendPixel(x: number, y: number, c: RGBA, k: number): void {
    if (x < 0 || y < 0 || x >= this.w || y >= this.h) return;
    const a = c.a * k;
    if (a <= 0) return;
    const off = (y * this.w + x) * 4;
    const dstA = this.data[off + 3];
    const outA = a + dstA * (1 - a);
    if (outA <= 0) {
      this.data[off + 3] = 0;
      return;
    }
    const srcK = a / outA;
    this.data[off] = c.r * srcK + this.data[off] * (1 - srcK);
    this.data[off + 1] = c.g * srcK + this.data[off + 1] * (1 - srcK);
    this.data[off + 2] = c.b * srcK + this.data[off + 2] * (1 - srcK);
    this.data[off + 3] = outA;
  }

  /** Paint a coverage mask with a colour or a per-pixel colour function. */
  paintMask(mask: Float32Array, colour: RGBA | ((x: number, y: number) => RGBA), alphaMul = 1): void {
    const isFn = typeof colour === 'function';
    for (let y = 0; y < this.h; y++) {
      for (let x = 0; x < this.w; x++) {
        const k = mask[y * this.w + x] * alphaMul;
        if (k <= 0.002) continue;
        this.blendPixel(x, y, isFn ? (colour as (x: number, y: number) => RGBA)(x, y) : (colour as RGBA), k);
      }
    }
  }

  /** Fill polygon. `colour` may be a function for gradients/lighting. */
  fillPoly(poly: V2[], colour: RGBA | ((x: number, y: number) => RGBA), alphaMul = 1, mask?: Float32Array): void {
    const m = mask ?? coverageMask(poly, this.w, this.h);
    this.paintMask(m, colour, alphaMul);
  }

  /** Stroke a polyline with round joins/caps. */
  stroke(points: V2[], width: number, colour: RGBA | ((x: number, y: number) => RGBA), alphaMul = 1): void {
    const r = width / 2;
    for (let i = 0; i < points.length - 1; i++) {
      this.strokeSegment(points[i], points[i + 1], r, colour, alphaMul);
      if (i > 0) this.fillCircle(points[i].x, points[i].y, r, colour, alphaMul);
    }
    this.fillCircle(points[0].x, points[0].y, r, colour, alphaMul);
    const last = points[points.length - 1];
    this.fillCircle(last.x, last.y, r, colour, alphaMul);
  }

  strokeSegment(a: V2, b: V2, r: number, colour: RGBA | ((x: number, y: number) => RGBA), alphaMul: number): void {
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len = Math.hypot(dx, dy);
    if (len < 1e-6) return;
    const nx = (-dy / len) * r;
    const ny = (dx / len) * r;
    const quad: V2[] = [
      { x: a.x + nx, y: a.y + ny },
      { x: b.x + nx, y: b.y + ny },
      { x: b.x - nx, y: b.y - ny },
      { x: a.x - nx, y: a.y - ny },
    ];
    this.fillPoly(quad, colour, alphaMul);
  }

  /** Anti-aliased filled circle. */
  fillCircle(cx: number, cy: number, r: number, colour: RGBA | ((x: number, y: number) => RGBA), alphaMul = 1): void {
    if (r <= 0) return;
    const x0 = Math.max(0, Math.floor(cx - r - 1));
    const x1 = Math.min(this.w - 1, Math.ceil(cx + r + 1));
    const y0 = Math.max(0, Math.floor(cy - r - 1));
    const y1 = Math.min(this.h - 1, Math.ceil(cy + r + 1));
    const isFn = typeof colour === 'function';
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const d = Math.hypot(x + 0.5 - cx, y + 0.5 - cy);
        const k = clamp01(r + 0.5 - d);
        if (k <= 0) continue;
        this.blendPixel(x, y, isFn ? (colour as (x: number, y: number) => RGBA)(x, y) : (colour as RGBA), k * alphaMul);
      }
    }
  }

  /** Filled ellipse rotated by `rot` radians. */
  fillEllipse(cx: number, cy: number, rx: number, ry: number, rot: number, colour: RGBA, alphaMul = 1): void {
    const cos = Math.cos(-rot);
    const sin = Math.sin(-rot);
    const rr = Math.max(rx, ry);
    const x0 = Math.max(0, Math.floor(cx - rr - 1));
    const x1 = Math.min(this.w - 1, Math.ceil(cx + rr + 1));
    const y0 = Math.max(0, Math.floor(cy - rr - 1));
    const y1 = Math.min(this.h - 1, Math.ceil(cy + rr + 1));
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const dx = x + 0.5 - cx;
        const dy = y + 0.5 - cy;
        const lx = dx * cos - dy * sin;
        const ly = dx * sin + dy * cos;
        const q = (lx * lx) / (rx * rx) + (ly * ly) / (ry * ry);
        if (q > 1.2) continue;
        const k = clamp01((1 - q) * rx * 0.9 + 0.45);
        if (k <= 0) continue;
        this.blendPixel(x, y, colour, k * alphaMul);
      }
    }
  }

  fillRect(x: number, y: number, w: number, h: number, colour: RGBA, alphaMul = 1): void {
    const x0 = Math.max(0, Math.floor(x));
    const y0 = Math.max(0, Math.floor(y));
    const x1 = Math.min(this.w, Math.ceil(x + w));
    const y1 = Math.min(this.h, Math.ceil(y + h));
    for (let py = y0; py < y1; py++) {
      for (let px = x0; px < x1; px++) this.blendPixel(px, py, colour, alphaMul);
    }
  }

  /** Rounded rectangle (footprint helper). */
  fillRoundRect(x: number, y: number, w: number, h: number, r: number, colour: RGBA | ((x: number, y: number) => RGBA), alphaMul = 1): void {
    const poly = roundRectPoly(x, y, w, h, r);
    this.fillPoly(poly, colour, alphaMul);
    // corners
    this.fillCircle(x + r, y + r, r, colour, alphaMul);
    this.fillCircle(x + w - r, y + r, r, colour, alphaMul);
    this.fillCircle(x + r, y + h - r, r, colour, alphaMul);
    this.fillCircle(x + w - r, y + h - r, r, colour, alphaMul);
  }

  /** Outer glow / soft halo: coverage mask blurred and painted. */
  glow(poly: V2[], blurRadius: number, colour: RGBA, alphaMul = 1): void {
    const mask = coverageMask(poly, this.w, this.h);
    this.paintMask(blurMask(mask, this.w, this.h, blurRadius), colour, alphaMul);
  }

  /** Drop shadow of a polygon, offset and blurred. */
  dropShadow(poly: V2[], dx: number, dy: number, blurRadius: number, colour: RGBA, alphaMul = 1): void {
    const shifted = poly.map((p) => ({ x: p.x + dx, y: p.y + dy }));
    this.glow(shifted, blurRadius, colour, alphaMul);
  }

  /** Composite another canvas on top with opacity. */
  draw(other: Canvas, alphaMul = 1, offX = 0, offY = 0): void {
    for (let y = 0; y < other.h; y++) {
      const ty = y + offY;
      if (ty < 0 || ty >= this.h) continue;
      for (let x = 0; x < other.w; x++) {
        const tx = x + offX;
        if (tx < 0 || tx >= this.w) continue;
        const o = (y * other.w + x) * 4;
        const a = other.data[o + 3];
        if (a <= 0.002) continue;
        this.blendPixel(tx, ty, { r: other.data[o], g: other.data[o + 1], b: other.data[o + 2], a }, a * alphaMul);
      }
    }
  }

  /** Alpha coverage mask of this canvas (for shadow/wreck derivatives). */
  alphaMask(): Float32Array {
    const mask = new Float32Array(this.w * this.h);
    for (let i = 0; i < mask.length; i++) mask[i] = this.data[i * 4 + 3];
    return mask;
  }

  /** Replace alpha with the given mask (silhouette tightening). */
  applyAlphaMask(mask: Float32Array): void {
    for (let i = 0; i < this.w * this.h; i++) this.data[i * 4 + 3] = clamp01(mask[i]);
  }

  /** Multiply RGB (not alpha) — used for tinting and wear. */
  tint(r: number, g: number, b: number): void {
    for (let i = 0; i < this.w * this.h; i++) {
      const o = i * 4;
      this.data[o] *= r;
      this.data[o + 1] *= g;
      this.data[o + 2] *= b;
    }
  }

  /** Deterministic value noise (0..1) plus fBm helper lives in noise.ts. */
  addGrain(seed: number, amount: number): void {
    let s = seed >>> 0;
    for (let i = 0; i < this.w * this.h; i++) {
      s = (s * 1664525 + 1013904223) >>> 0;
      const n = (s / 4294967295 - 0.5) * amount;
      const o = i * 4;
      if (this.data[o + 3] <= 0) continue;
      this.data[o] = clamp01(this.data[o] + n);
      this.data[o + 1] = clamp01(this.data[o + 1] + n);
      this.data[o + 2] = clamp01(this.data[o + 2] + n);
    }
  }

  /** Horizontal top-light shading helper: light above, dark below. */
  static topLight(base: RGBA, strength = 0.18): (x: number, y: number) => RGBA {
    return (_x, y) => mix(lighten(base, strength), darken(base, strength), y);
  }

  toPNG(comment?: string): Buffer {
    const bytes = new Uint8Array(this.w * this.h * 4);
    for (let i = 0; i < this.w * this.h; i++) {
      const o = i * 4;
      bytes[o] = Math.round(clamp01(this.data[o]) * 255);
      bytes[o + 1] = Math.round(clamp01(this.data[o + 1]) * 255);
      bytes[o + 2] = Math.round(clamp01(this.data[o + 2]) * 255);
      bytes[o + 3] = Math.round(clamp01(this.data[o + 3]) * 255);
    }
    return encodePNG(this.w, this.h, bytes, { comment });
  }
}

// ---------------------------------------------------------------- primitives

export function roundRectPoly(x: number, y: number, w: number, h: number, r: number): V2[] {
  const rr = Math.min(r, Math.min(w, h) / 2);
  const pts: V2[] = [];
  const steps = 6;
  const corners: Array<[number, number, number]> = [
    [x + rr, y + rr, Math.PI],
    [x + w - rr, y + rr, Math.PI * 1.5],
    [x + w - rr, y + h - rr, 0],
    [x + rr, y + h - rr, Math.PI * 0.5],
  ];
  for (const [cx, cy, start] of corners) {
    for (let i = 0; i <= steps; i++) {
      const a = start + (i / steps) * (Math.PI / 2);
      pts.push({ x: cx + Math.cos(a) * rr, y: cy + Math.sin(a) * rr });
    }
  }
  return pts;
}

export function circlePoly(cx: number, cy: number, r: number, steps = 24, startAngle = 0): V2[] {
  const pts: V2[] = [];
  for (let i = 0; i < steps; i++) {
    const a = startAngle + (i / steps) * Math.PI * 2;
    pts.push({ x: cx + Math.cos(a) * r, y: cy + Math.sin(a) * r });
  }
  return pts;
}

export function ellipsePoly(cx: number, cy: number, rx: number, ry: number, rot: number, steps = 24): V2[] {
  const cos = Math.cos(rot);
  const sin = Math.sin(rot);
  const pts: V2[] = [];
  for (let i = 0; i < steps; i++) {
    const a = (i / steps) * Math.PI * 2;
    const px = Math.cos(a) * rx;
    const py = Math.sin(a) * ry;
    pts.push({ x: cx + px * cos - py * sin, y: cy + px * sin + py * cos });
  }
  return pts;
}

export const rectPoly = (x: number, y: number, w: number, h: number): V2[] => [
  { x, y },
  { x: x + w, y },
  { x: x + w, y: y + h },
  { x, y: y + h },
];

/** Build a symmetric hull from a half-width profile along the length axis. */
export function profilePoly(
  centerX: number,
  centerY: number,
  length: number,
  profile: Array<[number, number]>,
): V2[] {
  // profile entries: [t (0..1 along length), halfWidth in px]
  const left: V2[] = [];
  const right: V2[] = [];
  for (const [t, hw] of profile) {
    const y = centerY - length / 2 + t * length;
    left.push({ x: centerX - hw, y });
    right.push({ x: centerX + hw, y });
  }
  return [...left, ...right.reverse()];
}

/** Rotate points around a pivot. */
export function rotatePts(points: V2[], cx: number, cy: number, angle: number): V2[] {
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  return points.map((p) => {
    const dx = p.x - cx;
    const dy = p.y - cy;
    return { x: cx + dx * cos - dy * sin, y: cy + dx * sin + dy * cos };
  });
}

export function bboxOf(points: V2[]): { minX: number; minY: number; maxX: number; maxY: number } {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of points) {
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.y > maxY) maxY = p.y;
  }
  return { minX, minY, maxX, maxY };
}

export { rgba, mix, lighten, darken };
