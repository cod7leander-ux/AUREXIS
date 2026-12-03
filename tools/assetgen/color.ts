/** Small colour toolkit: hex parsing, palettes and shading helpers. */

export interface RGBA {
  r: number;
  g: number;
  b: number;
  a: number;
}

export const rgba = (r: number, g: number, b: number, a = 1): RGBA => ({ r, g, b, a });

export function parseHex(hex: string, alpha = 1): RGBA {
  let h = hex.trim().replace('#', '');
  if (h.length === 3) h = h.split('').map((c) => c + c).join('');
  if (h.length === 8) {
    return {
      r: parseInt(h.slice(0, 2), 16) / 255,
      g: parseInt(h.slice(2, 4), 16) / 255,
      b: parseInt(h.slice(4, 6), 16) / 255,
      a: parseInt(h.slice(6, 8), 16) / 255,
    };
  }
  if (h.length !== 6) throw new Error(`bad hex colour "${hex}"`);
  return {
    r: parseInt(h.slice(0, 2), 16) / 255,
    g: parseInt(h.slice(2, 4), 16) / 255,
    b: parseInt(h.slice(4, 6), 16) / 255,
    a: alpha,
  };
}

export function mix(a: RGBA, b: RGBA, t: number): RGBA {
  const k = Math.max(0, Math.min(1, t));
  return {
    r: a.r + (b.r - a.r) * k,
    g: a.g + (b.g - a.g) * k,
    b: a.b + (b.b - a.b) * k,
    a: a.a + (b.a - a.a) * k,
  };
}

export const lighten = (c: RGBA, t: number): RGBA => mix(c, rgba(1, 1, 1, c.a), t);
export const darken = (c: RGBA, t: number): RGBA => mix(c, rgba(0, 0, 0, c.a), t);
export const withAlpha = (c: RGBA, a: number): RGBA => ({ r: c.r, g: c.g, b: c.b, a });

/** Multiply RGB by a scalar while keeping alpha. */
export const scaleRGB = (c: RGBA, k: number): RGBA => ({ r: Math.min(1, c.r * k), g: Math.min(1, c.g * k), b: Math.min(1, c.b * k), a: c.a });

/** Shared AUREXIS palette. Kept in one place so UI/units stay consistent. */
export const PALETTE = {
  ink: '#0e141b',
  inkSoft: '#1b2430',
  steel: '#3f4a57',
  steelLight: '#6f7c8b',
  olive: '#4a5340',
  oliveLight: '#6c7557',
  sand: '#a89773',
  sandDark: '#7d6f52',
  rubber: '#22262a',
  glass: '#2a3f52',
  glassHi: '#6d97b4',
  muzzle: '#ffd27a',
  fire: '#ff8a2a',
  fireHot: '#ffe9a8',
  smoke: '#8d8d8b',
  smokeDark: '#5b5c5c',
  water: '#1b4a63',
  waterDeep: '#123a56',
  snow: '#e6edf2',
  metal: '#8d949c',
  warning: '#d9a93f',
  hostile: '#c2533f',
  friendly: '#4f8fc0',
  highlight: '#cfe6f6',
} as const;

/** Standardised faction-ish vehicle colour sets (camo). */
export interface Camo {
  base: RGBA;
  light: RGBA;
  dark: RGBA;
  accent: RGBA;
}

export function camo(hex: string, accentHex = '#20262b'): Camo {
  const base = parseHex(hex);
  return { base, light: lighten(base, 0.22), dark: darken(base, 0.3), accent: parseHex(accentHex) };
}

export const CAMO = {
  natoGreen: camo('#4c5442'),
  natoTan: camo('#8d7f60'),
  usGray: camo('#5d6673'),
  russianGreen: camo('#49523c'),
  russianSand: camo('#7d7357'),
  chineseGreen: camo('#4b5a45'),
  desert: camo('#9c8a63'),
  urban: camo('#59616b'),
  navalGray: camo('#5b6670'),
  navalDark: camo('#3d4650'),
  airGray: camo('#6a7481'),
  airDark: camo('#454d58'),
  airBlue: camo('#5a6b80'),
  heliOlive: camo('#4d5444'),
  snow: camo('#c9d4dc'),
};
