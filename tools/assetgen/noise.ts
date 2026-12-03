/**
 * Deterministic, seamlessly tileable noise for terrain tiles.
 *
 * Everything is periodic with an integer period, so a 256x256 tile sampled from
 * fBm(x, y, period = 256) wraps without a visible seam when the map repeats it.
 * No Math.random anywhere in the generator: identical input => identical bytes.
 */

export function hash2(x: number, y: number, seed: number): number {
  let h = (x * 374761393 + y * 668265263 + seed * 1442695040888963407) | 0;
  h = (h ^ (h >>> 13)) * 1274126177;
  h = h ^ (h >>> 16);
  return (h >>> 0) / 4294967295;
}

const fade = (t: number): number => t * t * t * (t * (t * 6 - 15) + 10);
const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
const wrap = (v: number, period: number): number => ((v % period) + period) % period;

/** Periodic value noise in [0,1]. */
export function valueNoise(x: number, y: number, period: number, seed = 1): number {
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const fx = fade(x - x0);
  const fy = fade(y - y0);
  const xa = wrap(x0, period);
  const xb = wrap(x0 + 1, period);
  const ya = wrap(y0, period);
  const yb = wrap(y0 + 1, period);
  const v00 = hash2(xa, ya, seed);
  const v10 = hash2(xb, ya, seed);
  const v01 = hash2(xa, yb, seed);
  const v11 = hash2(xb, yb, seed);
  return lerp(lerp(v00, v10, fx), lerp(v01, v11, fx), fy);
}

export interface FbmOptions {
  octaves?: number;
  /** Base feature size in pixels (must divide the tile size for seamlessness). */
  baseFrequency?: number;
  persistence?: number;
  seed?: number;
  /** Tile size in pixels; frequencies are chosen to divide it. */
  size?: number;
}

/** Fractal Brownian motion built only from integers that divide `size`. */
export function fbm(x: number, y: number, options: FbmOptions = {}): number {
  const size = options.size ?? 256;
  const octaves = options.octaves ?? 4;
  const base = options.baseFrequency ?? 4;
  const persistence = options.persistence ?? 0.5;
  const seed = options.seed ?? 1;
  let total = 0;
  let amplitude = 1;
  let norm = 0;
  for (let o = 0; o < octaves; o++) {
    // period must be an integer divisor of `size` for a seamless wrap
    const period = base << o;
    const scale = period / size;
    total += valueNoise(x * scale, y * scale, period, seed + o * 101) * amplitude;
    norm += amplitude;
    amplitude *= persistence;
  }
  return total / norm;
}

/** Ridged noise: sharp crests, good for mountains and rock. */
export function ridged(x: number, y: number, options: FbmOptions = {}): number {
  const size = options.size ?? 256;
  const octaves = options.octaves ?? 4;
  const base = options.baseFrequency ?? 3;
  const seed = options.seed ?? 7;
  let total = 0;
  let amplitude = 1;
  let norm = 0;
  for (let o = 0; o < octaves; o++) {
    const period = base << o;
    const scale = period / size;
    const n = valueNoise(x * scale, y * scale, period, seed + o * 71);
    total += (1 - Math.abs(n * 2 - 1)) * amplitude;
    norm += amplitude;
    amplitude *= 0.55;
  }
  return total / norm;
}

/** Deterministic PRNG (mulberry32) for scattering props. */
export function prng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
