/**
 * World painter: turns the coarse simulation grid into readable geography.
 *
 * The simulation keeps a 240x120 cell grid, but gameplay must never read as
 * "coloured squares". Every cell is painted with a biome base, deterministic
 * texture variation and hand-authored detail primitives (tree clusters, dune
 * arcs, ridges, city blocks, surf). Detail density is chosen by the caller from
 * the current zoom so a cell can be a single flat chip at world view or a
 * rich patch at tactical view.
 */

export interface TerrainStyle {
  base: string;
  light: string;
  dark: string;
  accent: string;
  /** Roughness of the deterministic variation, 0..1. */
  grain: number;
}

export const TERRAIN_STYLES: Record<string, TerrainStyle> = {
  ocean: { base: '#123a56', light: '#1b5375', dark: '#0a2438', accent: '#2f7fa8', grain: 0.5 },
  coast: { base: '#1c5570', light: '#2d7c9c', dark: '#123c52', accent: '#7fc7de', grain: 0.6 },
  plains: { base: '#6f7d4a', light: '#8b9a5f', dark: '#55623a', accent: '#a8b273', grain: 0.9 },
  forest: { base: '#3f5d38', light: '#537747', dark: '#2a4227', accent: '#6f9459', grain: 0.9 },
  desert: { base: '#b09a63', light: '#cbb277', dark: '#8f7a4b', accent: '#e0c993', grain: 0.8 },
  mountain: { base: '#6b6459', light: '#8f877a', dark: '#49443c', accent: '#cfc7b6', grain: 1 },
  tundra: { base: '#8b9490', light: '#aab2ad', dark: '#6a726d', accent: '#e7ecea', grain: 0.7 },
  swamp: { base: '#4a5b45', light: '#5f7357', dark: '#343f31', accent: '#7d9470', grain: 0.9 },
  urban: { base: '#787b73', light: '#9a9d93', dark: '#54574f', accent: '#b3b6ab', grain: 0.55 },
};

export function styleFor(terrainId: string): TerrainStyle {
  return TERRAIN_STYLES[terrainId] ?? TERRAIN_STYLES.plains!;
}

/** Deterministic 0..1 hash for a grid coordinate. */
export function hash2(x: number, y: number, seed = 0): number {
  let h = (x | 0) * 374761393 + (y | 0) * 668265263 + seed * 2147483647;
  h = (h ^ (h >>> 13)) * 1274126177;
  h = h ^ (h >>> 16);
  return (h >>> 0) / 4294967295;
}

function shade(hex: string, amount: number): string {
  const n = parseInt(hex.slice(1), 16);
  const r = Math.max(0, Math.min(255, Math.round(((n >> 16) & 255) + amount)));
  const g = Math.max(0, Math.min(255, Math.round(((n >> 8) & 255) + amount)));
  const b = Math.max(0, Math.min(255, Math.round((n & 255) + amount)));
  return `rgb(${r},${g},${b})`;
}

export interface PaintCellOptions {
  /** 0 = flat chip, 1 = full detail. */
  detail: number;
  /** Latitude of the cell (0 = north pole) for ocean depth shading. */
  latFraction?: number;
  /** True when this land cell touches water (drawn as a coast). */
  coastal?: boolean;
  /** Only draw terrain props (trees/ridges) over an existing base. */
  propsOnly?: boolean;
}

/**
 * Paint one terrain cell into the target context at (px,py) with (w,h) size.
 * Coordinates are shared with the renderer's chunk cache, so this is the single
 * place that decides how terrain looks at every zoom level.
 */
export function paintTerrainCell(
  ctx: CanvasRenderingContext2D,
  px: number,
  py: number,
  w: number,
  h: number,
  terrainId: string,
  col: number,
  row: number,
  options: PaintCellOptions,
): void {
  const style = styleFor(terrainId);
  const detail = Math.max(0, Math.min(1, options.detail));
  const n = hash2(col, row, 7);
  const n2 = hash2(col, row, 19);
  const propsOnly = options.propsOnly === true;

  if (propsOnly) {
    // Only vegetation/elevation props; the caller already painted a smooth
    // biome field underneath.
    if (detail < 0.24) return;
    if (terrainId === 'ocean' || terrainId === 'coast') return;
    drawProps(ctx, px, py, w, h, terrainId, col, row, detail, style);
    return;
  }

  // Base with subtle per-cell tonal shift so the grid never looks banded.
  ctx.fillStyle = shade(style.base, (n - 0.5) * 18);
  ctx.fillRect(px, py, Math.ceil(w) + 1, Math.ceil(h) + 1);

  if (terrainId === 'ocean' || terrainId === 'coast') {
    const depth = (options.latFraction ?? 0.5) - 0.5;
    ctx.fillStyle = `rgba(4, 18, 30, ${0.10 + Math.abs(depth) * 0.16})`;
    ctx.fillRect(px, py, Math.ceil(w) + 1, Math.ceil(h) + 1);
    if (detail > 0.18) {
      // Long swell lines, never a grid.
      ctx.strokeStyle = `rgba(120, 190, 220, ${0.05 + detail * 0.07})`;
      ctx.lineWidth = Math.max(0.6, Math.min(1.6, w * 0.05));
      const lines = detail > 0.6 ? 3 : 2;
      for (let i = 0; i < lines; i++) {
        const y = py + h * (0.22 + i * 0.28 + n2 * 0.1);
        ctx.beginPath();
        ctx.moveTo(px + w * (0.08 + n * 0.2), y);
        ctx.quadraticCurveTo(px + w * 0.5, y + h * 0.07, px + w * (0.9 - n2 * 0.2), y);
        ctx.stroke();
      }
    }
    if (terrainId === 'coast' && detail > 0.3) {
      ctx.fillStyle = `rgba(180, 225, 235, ${0.10 + detail * 0.08})`;
      ctx.fillRect(px, py, Math.ceil(w) + 1, Math.ceil(Math.max(1, h * 0.18)));
    }
    return;
  }

  if (options.coastal && detail > 0.25) {
    // Surf line along the seaward edge of a coastal land cell.
    ctx.fillStyle = `rgba(196, 232, 240, ${0.16 + detail * 0.12})`;
    ctx.fillRect(px, py, Math.ceil(w) + 1, Math.max(1, h * 0.14));
  }

  if (detail < 0.2) {
    // World view: enough variation to read as land, no per-cell clutter.
    ctx.fillStyle = shade(style.light, (n2 - 0.5) * 22);
    ctx.globalAlpha = 0.18 + n * 0.12;
    const inset = Math.min(w, h) * 0.22;
    ctx.fillRect(px + inset, py + inset, Math.max(1, w - inset * 2), Math.max(1, h - inset * 2));
    ctx.globalAlpha = 1;
    return;
  }

  drawProps(ctx, px, py, w, h, terrainId, col, row, detail, style);
}

function drawProps(
  ctx: CanvasRenderingContext2D,
  px: number,
  py: number,
  w: number,
  h: number,
  terrainId: string,
  col: number,
  row: number,
  detail: number,
  style: TerrainStyle,
): void {
  // Below this cell size props turn into a carpet of oversized stamps; the
  // base colour and texture carry the world view instead.
  if (Math.min(w, h) < 26) return;
  const n = hash2(col, row, 7);
  const n2 = hash2(col, row, 19);
  // Biome-specific detail primitives.
  const cellsAcross = Math.max(1, Math.round(Math.min(w, h) / 3));
  const stamps = Math.min(46, Math.round(cellsAcross * cellsAcross * 0.34));
  switch (terrainId) {
    case 'forest': {
      for (let i = 0; i < stamps; i++) {
        const hx = hash2(col * 31 + i, row * 17, 3);
        const hy = hash2(col * 7, row * 41 + i, 5);
        const r = Math.max(0.8, Math.min(w, h) * (0.055 + hx * 0.05));
        const cx = px + hx * w;
        const cy = py + hy * h;
        ctx.fillStyle = shade(style.dark, hy * 14);
        ctx.beginPath();
        ctx.arc(cx + r * 0.3, cy + r * 0.3, r, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = shade(style.light, -hx * 10);
        ctx.beginPath();
        ctx.arc(cx, cy, r * 0.86, 0, Math.PI * 2);
        ctx.fill();
      }
      break;
    }
    case 'mountain': {
      const ridges = detail > 0.55 ? 3 : 2;
      for (let i = 0; i < ridges; i++) {
        const hx = hash2(col * 13 + i, row * 29, 11);
        const hy = hash2(col * 5, row * 11 + i, 13);
        const cx = px + (0.2 + hx * 0.6) * w;
        const cy = py + (0.28 + hy * 0.5) * h;
        const size = Math.min(w, h) * (0.24 + hx * 0.2);
        ctx.beginPath();
        ctx.moveTo(cx - size, cy + size * 0.62);
        ctx.lineTo(cx - size * 0.12, cy - size * 0.7);
        ctx.lineTo(cx + size * 0.9, cy + size * 0.62);
        ctx.closePath();
        ctx.fillStyle = shade(style.dark, 6);
        ctx.fill();
        ctx.beginPath();
        ctx.moveTo(cx - size * 0.12, cy - size * 0.7);
        ctx.lineTo(cx + size * 0.9, cy + size * 0.62);
        ctx.lineTo(cx + size * 0.1, cy + size * 0.2);
        ctx.closePath();
        ctx.fillStyle = shade(style.light, 10);
        ctx.fill();
        if (detail > 0.6) {
          ctx.beginPath();
          ctx.moveTo(cx - size * 0.42, cy - size * 0.18);
          ctx.lineTo(cx - size * 0.12, cy - size * 0.7);
          ctx.lineTo(cx + size * 0.05, cy - size * 0.2);
          ctx.closePath();
          ctx.fillStyle = 'rgba(240,244,244,0.85)';
          ctx.fill();
        }
      }
      break;
    }
    case 'desert': {
      ctx.strokeStyle = `rgba(255, 244, 210, ${0.12 + detail * 0.1})`;
      ctx.lineWidth = Math.max(0.8, Math.min(w, h) * 0.04);
      for (let i = 0; i < 3; i++) {
        const hx = hash2(col * 23 + i, row * 31, 17);
        const hy = hash2(col * 3, row * 19 + i, 23);
        const y = py + (0.2 + hy * 0.6) * h;
        ctx.beginPath();
        ctx.moveTo(px + hx * w * 0.2, y);
        ctx.quadraticCurveTo(px + w * 0.5, y - h * 0.16, px + w * (0.8 + hx * 0.18), y + h * 0.04);
        ctx.stroke();
      }
      break;
    }
    case 'urban': {
      if (detail < 0.32) return;
      // Not every urban cell is built up: gaps of open ground keep districts
      // readable instead of an unbroken grey grid.
      if (hash2(col, row, 53) < 0.34) return;
      const blocks = Math.max(5, Math.min(11, Math.round(w / 30)));
      const slotW = w / blocks;
      const slotH = h / blocks;
      for (let i = 0; i < blocks * blocks; i++) {
        const bx = i % blocks;
        const by = Math.floor(i / blocks);
        const hx = hash2(col * 11 + bx, row * 7 + by, 29);
        const x = px + bx * slotW;
        const y = py + by * slotH;
        const pad = Math.min(slotW, slotH) * (0.08 + hx * 0.12);
        const bw = slotW - pad * 2;
        const bh = slotH - pad * 2;
        if (hx < 0.07) {
          // Pocket park / plaza breaks the grid.
          ctx.fillStyle = 'rgba(74, 96, 62, 0.8)';
          ctx.fillRect(x + pad, y + pad, bw, bh);
          continue;
        }
        const lift = 1 + hx * Math.min(3, w / 90);
        ctx.fillStyle = 'rgba(12, 16, 18, 0.32)';
        ctx.fillRect(x + pad + lift, y + pad + lift, bw, bh);
        ctx.fillStyle = shade(style.dark, 6 + hx * 20);
        ctx.fillRect(x + pad, y + pad, bw, bh);
        ctx.fillStyle = shade(style.light, -14 + hx * 26);
        ctx.fillRect(x + pad, y + pad, bw, Math.max(1, bh * 0.42));
      }
      break;
    }
    case 'swamp': {
      for (let i = 0; i < stamps / 3; i++) {
        const hx = hash2(col * 31 + i, row * 13, 37);
        const hy = hash2(col * 17, row * 43 + i, 41);
        ctx.fillStyle = `rgba(30, 48, 44, ${0.3 + hx * 0.3})`;
        ctx.beginPath();
        ctx.ellipse(px + hx * w, py + hy * h, w * 0.13, h * 0.09, hx * 3, 0, Math.PI * 2);
        ctx.fill();
      }
      break;
    }
    case 'tundra': {
      for (let i = 0; i < stamps / 3; i++) {
        const hx = hash2(col * 19 + i, row * 23, 43);
        const hy = hash2(col * 29, row * 7 + i, 47);
        ctx.fillStyle = `rgba(235, 242, 244, ${0.18 + hx * 0.32})`;
        ctx.fillRect(px + hx * w, py + hy * h, Math.max(1, w * 0.11), Math.max(1, h * 0.08));
      }
      break;
    }
    default: {
      // Plains / farmland: field patches and grass flecks.
      if (detail > 0.5) {
        ctx.strokeStyle = `rgba(120, 138, 78, ${0.16 + detail * 0.12})`;
        ctx.lineWidth = Math.max(0.7, Math.min(w, h) * 0.03);
        for (let i = 0; i < 3; i++) {
          const hx = hash2(col * 9 + i, row * 5, 53);
          ctx.beginPath();
          ctx.moveTo(px + hx * w, py + h * 0.15);
          ctx.lineTo(px + hx * w + w * 0.06, py + h * 0.9);
          ctx.stroke();
        }
      }
      for (let i = 0; i < stamps / 4; i++) {
        const hx = hash2(col * 37 + i, row * 29, 59);
        const hy = hash2(col * 11, row * 31 + i, 61);
        ctx.fillStyle = shade(style.light, -hx * 14);
        ctx.fillRect(px + hx * w, py + hy * h, Math.max(1, w * 0.09), Math.max(1, h * 0.09));
      }
      break;
    }
  }
}

export interface WorldPaintOptions {
  /** Optional owner colour per cell, drawn as a political wash. */
  political?: { alpha: number; colorAt: (col: number, row: number) => string | null };
  /** draw detail (default true for larger maps). */
  detail?: number;
}

/**
 * Paint a whole world map into a rectangle. Used by the main menu backdrop and
 * the minimap, so both share the same geography as the battlefield.
 */
export function paintWorld(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  cols: number,
  rows: number,
  terrainAt: (col: number, row: number) => string,
  options: WorldPaintOptions = {},
): void {
  const cw = width / cols;
  const ch = height / rows;
  const detail = options.detail ?? (cw > 2.2 ? 0.34 : 0.12);
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, 0, width, height);
  ctx.clip();
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      const terrain = terrainAt(col, row);
      paintTerrainCell(ctx, col * cw, row * ch, cw, ch, terrain, col, row, {
        detail,
        latFraction: row / rows,
      });
      const owner = options.political?.colorAt(col, row) ?? null;
      if (owner) {
        ctx.globalAlpha = options.political?.alpha ?? 0.3;
        ctx.fillStyle = owner;
        ctx.fillRect(col * cw, row * ch, Math.ceil(cw) + 0.5, Math.ceil(ch) + 0.5);
        ctx.globalAlpha = 1;
      }
    }
  }
  ctx.restore();
}
