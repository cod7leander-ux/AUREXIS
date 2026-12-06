/**
 * Environment art: the hand-tuned primitives that give each derived biome its
 * own readable surface and landmarks.
 *
 * Everything here is drawn with canvas paths into the cached terrain tiles (or
 * a small cached sprite in the case of cities), so the cost is paid once per
 * tile bake and never in the frame loop. The vocabulary follows the four
 * AUREXIS environment packs: urban blocks, highways and bridges, forests,
 * farmland, rivers and lakes, dune fields, ridgelines, volcanic rock, beaches,
 * islands, snow and sea ice.
 */
import { ENV, type EnvironmentField } from './environment';
import { hash2 } from './worldPainter';

const TAU = Math.PI * 2;

function waterAt(field: EnvironmentField, col: number, row: number): boolean {
  if (row < 0 || row >= field.rows) return false;
  const c = ((col % field.cols) + field.cols) % field.cols;
  return field.water[row * field.cols + c] === 1;
}

/**
 * Detail for one cell. `ppc` is the baked pixels-per-cell, so the same code
 * scales from a 26 px patch to a 146 px tactical patch.
 */
export function paintEnvDetail(
  ctx: CanvasRenderingContext2D,
  px: number,
  py: number,
  w: number,
  h: number,
  cell: number,
  field: EnvironmentField,
  ppc: number,
  detail: number,
): void {
  const env = field.env[cell] ?? ENV.grassland;
  if (env === ENV.ocean || env === ENV.shallow || env === ENV.lake) {
    if (detail > 0.5) paintWaterGlints(ctx, px, py, w, h, cell, env);
    return;
  }
  if (env === ENV.iceWater) {
    paintIceFloes(ctx, px, py, w, h, cell, detail);
    return;
  }
  const col = cell % field.cols;
  const row = Math.floor(cell / field.cols);
  const size = Math.min(w, h);
  if (size < 20) return;

  // Beach: a sand rim and surf only on the sides that face open water.
  if (field.waterDist[cell] === 1) paintShore(ctx, px, py, w, h, col, row, field, detail);

  switch (env) {
    case ENV.forest:
      paintTrees(ctx, px, py, w, h, cell, detail, false, false);
      break;
    case ENV.boreal:
      paintTrees(ctx, px, py, w, h, cell, detail, true, false);
      break;
    case ENV.snow: {
      const lat = Math.abs(90 - ((row + 0.5) / field.rows) * 180);
      paintSnow(ctx, px, py, w, h, cell, detail, field.elev[cell] ?? 0.5, lat < 60);
      break;
    }
    case ENV.iceLand:
      paintFrozenGround(ctx, px, py, w, h, cell, detail);
      break;
    case ENV.farmland:
      paintFarmland(ctx, px, py, w, h, cell, detail);
      break;
    case ENV.grassland:
      paintGrass(ctx, px, py, w, h, cell, detail);
      break;
    case ENV.wetland:
      paintWetland(ctx, px, py, w, h, cell, detail);
      break;
    case ENV.dunes:
      paintDunes(ctx, px, py, w, h, cell, detail);
      break;
    case ENV.rocky:
      paintRocky(ctx, px, py, w, h, cell, detail);
      break;
    case ENV.mountain:
      paintRanges(ctx, px, py, w, h, cell, field.elev[cell] ?? 0.7, detail, false);
      break;
    case ENV.volcanic:
      paintRanges(ctx, px, py, w, h, cell, field.elev[cell] ?? 0.8, detail, true);
      break;
    case ENV.urban:
      paintBlocks(ctx, px, py, w, h, cell, detail, 'urban');
      break;
    case ENV.industrial:
      paintBlocks(ctx, px, py, w, h, cell, detail, 'industrial');
      break;
    case ENV.coastalCity:
      paintBlocks(ctx, px, py, w, h, cell, detail, 'coastal');
      paintPiers(ctx, px, py, w, h, col, row, field, detail);
      break;
    case ENV.military:
      paintMilitary(ctx, px, py, w, h, cell, detail);
      break;
    default:
      paintGrass(ctx, px, py, w, h, cell, detail);
      break;
  }
}

// ---- Water ----

function paintWaterGlints(ctx: CanvasRenderingContext2D, px: number, py: number, w: number, h: number, cell: number, env: number): void {
  const n = hash2(cell, 3, 77);
  const count = env === ENV.shallow ? 4 : 2;
  ctx.save();
  for (let i = 0; i < count; i++) {
    const x = px + (0.15 + hash2(cell * 7 + i, cell, 11) * 0.7) * w;
    const y = py + (0.15 + hash2(cell, cell * 5 + i, 13) * 0.7) * h;
    const len = w * (0.1 + hash2(cell + i, 9, 17) * 0.16);
    ctx.strokeStyle = `rgba(196, 232, 244, ${0.08 + n * 0.06})`;
    ctx.lineWidth = Math.max(0.7, w * 0.02);
    ctx.beginPath();
    ctx.moveTo(x - len / 2, y);
    ctx.quadraticCurveTo(x, y - h * 0.035, x + len / 2, y);
    ctx.stroke();
  }
  ctx.restore();
}

function paintIceFloes(ctx: CanvasRenderingContext2D, px: number, py: number, w: number, h: number, cell: number, detail: number): void {
  const count = detail > 0.5 ? 4 : 2;
  ctx.save();
  for (let i = 0; i < count; i++) {
    const hx = hash2(cell * 13 + i, cell * 3, 21);
    const hy = hash2(cell * 5, cell * 17 + i, 23);
    const r = Math.min(w, h) * (0.1 + hx * 0.14);
    const cx = px + (0.15 + hy * 0.7) * w;
    const cy = py + (0.15 + hx * 0.7) * h;
    ctx.beginPath();
    const sides = 5 + Math.floor(hx * 3);
    for (let s = 0; s < sides; s++) {
      const a = (s / sides) * TAU + hx * 3;
      const rr = r * (0.62 + hash2(cell + s, i, 29) * 0.5);
      const x = cx + Math.cos(a) * rr;
      const y = cy + Math.sin(a) * rr * 0.72;
      if (s === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.closePath();
    ctx.fillStyle = 'rgba(226, 240, 244, 0.62)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(120, 158, 172, 0.5)';
    ctx.lineWidth = Math.max(0.6, r * 0.06);
    ctx.stroke();
  }
  ctx.restore();
}

// ---- Shore / beach ----

function paintShore(
  ctx: CanvasRenderingContext2D,
  px: number,
  py: number,
  w: number,
  h: number,
  col: number,
  row: number,
  field: EnvironmentField,
  detail: number,
): void {
  const band = Math.min(w, h) * 0.16;
  const sand = `rgba(226, 206, 160, ${0.32 + detail * 0.2})`;
  const foam = `rgba(236, 247, 250, ${0.3 + detail * 0.26})`;
  // At bake resolutions the palette already carries a sand ring; painting
  // cell-aligned quads on top of it produced a visibly stepped shoreline.
  const coarse = Math.min(w, h) < 24;
  ctx.save();
  const sides: Array<[number, number, number, number, number, number, number, number]> = [
    [1, 0, px + w, py, px + w, py + h, -1, 0],
    [-1, 0, px, py, px, py + h, 1, 0],
    [0, 1, px, py + h, px + w, py + h, 0, -1],
    [0, -1, px, py, px + w, py, 0, 1],
  ];
  for (const [dx, dy, x0, y0, x1, y1, ix, iy] of sides) {
    if (!waterAt(field, col + dx, row + dy)) continue;
    if (coarse) {
      ctx.fillStyle = sand;
      ctx.beginPath();
      ctx.moveTo(x0, y0);
      ctx.lineTo(x1, y1);
      ctx.lineTo(x1 + ix * band, y1 + iy * band);
      ctx.lineTo(x0 + ix * band, y0 + iy * band);
      ctx.closePath();
      ctx.fill();
    }
    // Surf is only drawn on the coarse world layer, where a cell is a pixel
    // or two. At bake resolution a cell-long stroke reads as a rectangle drawn
    // along the grid, so the palette's sand ring carries the beach instead.
    if (!coarse) continue;
    ctx.strokeStyle = foam;
    ctx.lineWidth = Math.max(0.7, Math.min(w, h) * 0.026);
    const wobble = (hash2(col + (dx === 0 ? 0 : 3), row + (dy === 0 ? 0 : 7), 149) - 0.5) * band * 0.5;
    const inset = band * 1.3;
    const mx = (x0 + x1) / 2 + ix * inset + wobble;
    const my = (y0 + y1) / 2 + iy * inset + wobble;
    ctx.beginPath();
    ctx.moveTo(x0 + ix * inset, y0 + iy * inset);
    ctx.quadraticCurveTo(mx, my, x1 + ix * inset, y1 + iy * inset);
    ctx.stroke();
  }
  ctx.restore();
}

// ---- Vegetation ----

function conifer(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, snowy: boolean): void {
  ctx.fillStyle = 'rgba(12, 20, 14, 0.16)';
  ctx.beginPath();
  ctx.ellipse(x + r * 0.35, y + r * 0.55, r * 0.8, r * 0.34, 0, 0, TAU);
  ctx.fill();
  ctx.fillStyle = snowy ? 'rgba(38, 62, 56, 0.95)' : 'rgba(28, 54, 34, 0.95)';
  ctx.beginPath();
  ctx.moveTo(x, y - r * 1.15);
  ctx.lineTo(x + r * 0.72, y + r * 0.6);
  ctx.lineTo(x - r * 0.72, y + r * 0.6);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = snowy ? 'rgba(190, 208, 210, 0.85)' : 'rgba(72, 108, 62, 0.9)';
  ctx.beginPath();
  ctx.moveTo(x, y - r * 1.15);
  ctx.lineTo(x + r * 0.38, y - r * 0.05);
  ctx.lineTo(x - r * 0.12, y - r * 0.12);
  ctx.closePath();
  ctx.fill();
}

function broadleaf(ctx: CanvasRenderingContext2D, x: number, y: number, r: number): void {
  ctx.fillStyle = 'rgba(14, 22, 14, 0.12)';
  ctx.beginPath();
  ctx.ellipse(x + r * 0.5, y + r * 0.55, r * 1.05, r * 0.45, 0, 0, TAU);
  ctx.fill();
  // A broken crown silhouette instead of one flat disc: several lobes, lit
  // from the north-west. Reads as a tree at close zoom, as canopy at far zoom.
  ctx.fillStyle = 'rgba(44, 72, 38, 0.92)';
  ctx.beginPath();
  ctx.arc(x - r * 0.34, y + r * 0.05, r * 0.72, 0, TAU);
  ctx.arc(x + r * 0.36, y + r * 0.1, r * 0.66, 0, TAU);
  ctx.arc(x, y - r * 0.38, r * 0.7, 0, TAU);
  ctx.fill();
  ctx.fillStyle = 'rgba(78, 108, 56, 0.8)';
  ctx.beginPath();
  ctx.arc(x - r * 0.26, y - r * 0.3, r * 0.4, 0, TAU);
  ctx.fill();
  ctx.fillStyle = 'rgba(108, 138, 74, 0.5)';
  ctx.beginPath();
  ctx.arc(x - r * 0.34, y - r * 0.42, r * 0.2, 0, TAU);
  ctx.fill();
}

function paintTrees(
  ctx: CanvasRenderingContext2D,
  px: number,
  py: number,
  w: number,
  h: number,
  cell: number,
  detail: number,
  boreal: boolean,
  snowy: boolean,
): void {
  const size = Math.min(w, h);
  // Clustered, not scattered: two or three groves per cell with clearings.
  const groves = detail > 0.55 ? 3 : 2;
  ctx.save();
  for (let g = 0; g < groves; g++) {
    const gx = px + (0.18 + hash2(cell * 3 + g, cell, 31) * 0.64) * w;
    const gy = py + (0.18 + hash2(cell, cell * 3 + g, 33) * 0.64) * h;
    const perGrove = 6 + Math.floor(hash2(cell + g, 7, 35) * 4);
    const spread = size * (0.16 + hash2(cell * 11 + g, 9, 37) * 0.12);
    for (let i = 0; i < perGrove; i++) {
      const a = hash2(g + i, cell, 39) * TAU;
      const d = spread * (0.25 + hash2(cell + i, g, 41));
      const x = gx + Math.cos(a) * d;
      const y = gy + Math.sin(a) * d * 0.8;
      // Canopies read at regional zoom, then resolve into texture at world zoom.
      const r = size * (boreal ? 0.045 : 0.05) * (0.6 + hash2(i, cell, 43) * 0.8);
      if (boreal) conifer(ctx, x, y, r, snowy);
      else broadleaf(ctx, x, y, r);
    }
  }
  ctx.restore();
}

// ---- Farmland ----

function paintFarmland(ctx: CanvasRenderingContext2D, px: number, py: number, w: number, h: number, cell: number, detail: number): void {
  if (detail < 0.2) return;
  const size = Math.min(w, h);
  const angle = (hash2(cell, 5, 47) - 0.5) * 0.5;
  const cols = 4 + Math.floor(hash2(cell, 7, 49) * 3);
  const rows = 3 + Math.floor(hash2(cell, 11, 51) * 2);
  // Low contrast on purpose: fields are a surface pattern under the terrain
  // colour, not opaque slabs sitting on top of it.
  const palette = ['rgba(178, 158, 90, 0.34)', 'rgba(138, 150, 78, 0.28)', 'rgba(118, 128, 70, 0.26)', 'rgba(194, 172, 100, 0.3)'];
  ctx.save();
  ctx.translate(px + w / 2, py + h / 2);
  ctx.rotate(angle);
  const fw = w * 0.94;
  const fh = h * 0.94;
  const cw = fw / cols;
  const ch = fh / rows;
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) {
      const pick = Math.floor(hash2(cell * 5 + i, cell * 3 + j, 53) * palette.length);
      const x = -fw / 2 + i * cw;
      const y = -fh / 2 + j * ch;
      ctx.fillStyle = palette[pick]!;
      ctx.fillRect(x + 0.5, y + 0.5, cw - 1, ch - 1);
      // Crop rows inside the parcel read as worked land.
      if (detail > 0.5 && size > 42) {
        ctx.strokeStyle = 'rgba(96, 104, 58, 0.2)';
        ctx.lineWidth = Math.max(0.4, size * 0.005);
        const lines = 3;
        for (let k = 1; k <= lines; k++) {
          const ly = y + (k / (lines + 1)) * ch;
          ctx.beginPath();
          ctx.moveTo(x + cw * 0.08, ly);
          ctx.lineTo(x + cw * 0.92, ly);
          ctx.stroke();
        }
      }
    }
  }
  // Hedgerows along parcel edges.
  ctx.strokeStyle = 'rgba(58, 72, 42, 0.3)';
  ctx.lineWidth = Math.max(0.7, size * 0.008);
  for (let i = 1; i < cols; i++) {
    ctx.beginPath();
    ctx.moveTo(-fw / 2 + i * cw, -fh / 2);
    ctx.lineTo(-fw / 2 + i * cw, fh / 2);
    ctx.stroke();
  }
  for (let j = 1; j < rows; j++) {
    ctx.beginPath();
    ctx.moveTo(-fw / 2, -fh / 2 + j * ch);
    ctx.lineTo(fw / 2, -fh / 2 + j * ch);
    ctx.stroke();
  }
  ctx.restore();
  // Farmstead / barn cluster.
  if (hash2(cell, 13, 57) > 0.45) {
    const bx = px + (0.2 + hash2(cell, 17, 59) * 0.6) * w;
    const by = py + (0.2 + hash2(cell, 19, 61) * 0.6) * h;
    const r = size * 0.035;
    ctx.fillStyle = 'rgba(36, 34, 30, 0.3)';
    ctx.fillRect(bx + r * 0.5, by + r * 0.5, r * 2.4, r * 1.6);
    ctx.fillStyle = 'rgba(178, 168, 146, 0.7)';
    ctx.fillRect(bx, by, r * 2.4, r * 1.6);
    ctx.fillStyle = 'rgba(120, 92, 68, 0.95)';
    ctx.fillRect(bx, by, r * 2.4, r * 0.55);
  }
}

function paintGrass(ctx: CanvasRenderingContext2D, px: number, py: number, w: number, h: number, cell: number, detail: number): void {
  if (detail < 0.35) return;
  const size = Math.min(w, h);
  ctx.save();
  ctx.strokeStyle = 'rgba(96, 112, 62, 0.4)';
  ctx.lineWidth = Math.max(0.6, size * 0.008);
  const tufts = 7;
  for (let i = 0; i < tufts; i++) {
    const x = px + (0.12 + hash2(cell * 7 + i, cell, 63) * 0.76) * w;
    const y = py + (0.12 + hash2(cell, cell * 7 + i, 65) * 0.76) * h;
    const len = size * 0.05;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x - len * 0.4, y - len);
    ctx.moveTo(x, y);
    ctx.lineTo(x + len * 0.5, y - len * 0.8);
    ctx.stroke();
  }
  ctx.restore();
}

function paintWetland(ctx: CanvasRenderingContext2D, px: number, py: number, w: number, h: number, cell: number, detail: number): void {
  if (detail < 0.25) return;
  const size = Math.min(w, h);
  ctx.save();
  // Small, low-contrast pools and reed lines. Large dark ellipses read as
  // polka dots from a distance instead of marsh.
  for (let i = 0; i < 3; i++) {
    const x = px + (0.15 + hash2(cell * 3 + i, cell, 67) * 0.7) * w;
    const y = py + (0.15 + hash2(cell, cell * 3 + i, 69) * 0.7) * h;
    ctx.fillStyle = 'rgba(38, 78, 72, 0.32)';
    ctx.beginPath();
    ctx.ellipse(x, y, size * 0.09, size * 0.045, hash2(cell, i, 71) * 2, 0, TAU);
    ctx.fill();
    if (detail > 0.45) {
      ctx.strokeStyle = 'rgba(126, 148, 96, 0.3)';
      ctx.lineWidth = Math.max(0.4, size * 0.006);
      for (let k = 0; k < 2; k++) {
        const rx = x + (hash2(cell + k, i, 145) - 0.5) * size * 0.16;
        ctx.beginPath();
        ctx.moveTo(rx, y);
        ctx.lineTo(rx + size * 0.008, y - size * 0.05);
        ctx.stroke();
      }
    }
  }
  ctx.restore();
}

// ---- Dry ----

function paintDunes(ctx: CanvasRenderingContext2D, px: number, py: number, w: number, h: number, cell: number, detail: number): void {
  const size = Math.min(w, h);
  const ridges = detail > 0.5 ? 4 : 2;
  ctx.save();
  for (let i = 0; i < ridges; i++) {
    const y0 = py + (0.18 + i * 0.2 + hash2(cell, i, 73) * 0.08) * h;
    const x0 = px + (0.04 + hash2(cell * 3 + i, 2, 75) * 0.2) * w;
    const x1 = px + (0.8 + hash2(cell + i, 4, 77) * 0.16) * w;
    const lift = h * (0.1 + hash2(cell + i, 6, 79) * 0.12);
    // Lee-side shadow.
    ctx.fillStyle = 'rgba(122, 99, 58, 0.2)';
    ctx.beginPath();
    ctx.moveTo(x0, y0 + lift * 0.5);
    ctx.quadraticCurveTo((x0 + x1) / 2, y0 - lift, x1, y0 + lift * 0.35);
    ctx.lineTo(x1, y0 + lift * 0.8);
    ctx.quadraticCurveTo((x0 + x1) / 2, y0 - lift * 0.5, x0, y0 + lift * 0.9);
    ctx.closePath();
    ctx.fill();
    // Lit crest.
    ctx.strokeStyle = 'rgba(246, 230, 186, 0.5)';
    ctx.lineWidth = Math.max(0.8, size * 0.016);
    ctx.beginPath();
    ctx.moveTo(x0, y0 + lift * 0.4);
    ctx.quadraticCurveTo((x0 + x1) / 2, y0 - lift, x1, y0 + lift * 0.3);
    ctx.stroke();
  }
  // Scattered rock outcrops in the sand.
  if (hash2(cell, 23, 81) > 0.6) {
    const x = px + (0.2 + hash2(cell, 25, 83) * 0.6) * w;
    const y = py + (0.45 + hash2(cell, 27, 85) * 0.4) * h;
    ctx.fillStyle = 'rgba(104, 92, 72, 0.75)';
    ctx.beginPath();
    ctx.moveTo(x - size * 0.05, y);
    ctx.lineTo(x - size * 0.01, y - size * 0.045);
    ctx.lineTo(x + size * 0.05, y - size * 0.01);
    ctx.lineTo(x + size * 0.02, y + size * 0.02);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();
}

function paintRocky(ctx: CanvasRenderingContext2D, px: number, py: number, w: number, h: number, cell: number, detail: number): void {
  const size = Math.min(w, h);
  const rocks = detail > 0.55 ? 5 : 3;
  ctx.save();
  for (let i = 0; i < rocks; i++) {
    const x = px + (0.12 + hash2(cell * 5 + i, cell, 87) * 0.76) * w;
    const y = py + (0.2 + hash2(cell, cell * 5 + i, 89) * 0.66) * h;
    const r = size * (0.05 + hash2(cell + i, 3, 91) * 0.07);
    ctx.fillStyle = 'rgba(46, 42, 36, 0.3)';
    ctx.beginPath();
    ctx.ellipse(x + r * 0.5, y + r * 0.55, r * 1.1, r * 0.45, 0, 0, TAU);
    ctx.fill();
    ctx.beginPath();
    const verts = 5;
    for (let v = 0; v < verts; v++) {
      const a = (v / verts) * TAU + hash2(i, v, 93) * 0.5;
      const rr = r * (0.62 + hash2(cell + v, i, 95) * 0.5);
      const vx = x + Math.cos(a) * rr;
      const vy = y + Math.sin(a) * rr * 0.8;
      if (v === 0) ctx.moveTo(vx, vy);
      else ctx.lineTo(vx, vy);
    }
    ctx.closePath();
    ctx.fillStyle = '#8b8071';
    ctx.fill();
    ctx.fillStyle = 'rgba(196, 188, 170, 0.65)';
    ctx.beginPath();
    ctx.moveTo(x - r * 0.5, y - r * 0.1);
    ctx.lineTo(x + r * 0.1, y - r * 0.62);
    ctx.lineTo(x + r * 0.35, y - r * 0.05);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = 'rgba(58, 52, 44, 0.55)';
    ctx.lineWidth = Math.max(0.6, r * 0.12);
    ctx.beginPath();
    ctx.moveTo(x + r * 0.1, y - r * 0.6);
    ctx.lineTo(x + r * 0.28, y + r * 0.45);
    ctx.stroke();
  }
  ctx.restore();
}

// ---- Mountains ----

function paintRanges(
  ctx: CanvasRenderingContext2D,
  px: number,
  py: number,
  w: number,
  h: number,
  cell: number,
  elevation: number,
  detail: number,
  volcanic: boolean,
): void {
  const size = Math.min(w, h);
  // Several small peaks per cell read as a range; one big triangle per cell
  // reads as a repeating icon. Peaks sit on a shared base line so ranges line
  // up from cell to cell instead of floating.
  const ridges = detail > 0.55 ? 6 : 4;
  const baseLine = py + h * (0.82 + hash2(cell, 3, 143) * 0.1);
  ctx.save();
  for (let i = 0; i < ridges; i++) {
    const hx = hash2(cell * 13 + i, cell, 97);
    const hy = hash2(cell, cell * 17 + i, 99);
    const cx = px + (0.12 + hx * 0.78) * w;
    const baseY = baseLine + (hy - 0.5) * h * 0.05;
    const peakY = py + (0.42 + hy * 0.22) * h;
    const halfW = size * (0.13 + hx * 0.08);
    const lean = (hash2(cell + i, 5, 101) - 0.5) * halfW * 0.6;
    // Shadowed face.
    ctx.beginPath();
    ctx.moveTo(cx - halfW, baseY);
    ctx.quadraticCurveTo(cx - halfW * 0.5 + lean, baseY - (baseY - peakY) * 0.55, cx + lean, peakY);
    ctx.quadraticCurveTo(cx + halfW * 0.55, baseY - (baseY - peakY) * 0.4, cx + halfW, baseY);
    ctx.closePath();
    ctx.fillStyle = volcanic ? 'rgba(62, 55, 50, 0.95)' : 'rgba(98, 91, 80, 0.92)';
    ctx.fill();
    // Lit face.
    ctx.beginPath();
    ctx.moveTo(cx + lean, peakY);
    ctx.quadraticCurveTo(cx + halfW * 0.5, baseY - (baseY - peakY) * 0.42, cx + halfW, baseY);
    ctx.lineTo(cx + halfW * 0.18, baseY);
    ctx.quadraticCurveTo(cx + halfW * 0.2, baseY - (baseY - peakY) * 0.3, cx + lean, peakY);
    ctx.closePath();
    ctx.fillStyle = volcanic ? 'rgba(92, 80, 69, 0.92)' : 'rgba(158, 148, 132, 0.92)';
    ctx.fill();
    // Crest light + snow cap.
    ctx.strokeStyle = volcanic ? 'rgba(120, 96, 78, 0.8)' : 'rgba(222, 214, 198, 0.65)';
    ctx.lineWidth = Math.max(0.7, size * 0.012);
    ctx.beginPath();
    ctx.moveTo(cx - halfW * 0.6, baseY - (baseY - peakY) * 0.42);
    ctx.quadraticCurveTo(cx + lean, peakY, cx + halfW * 0.7, baseY - (baseY - peakY) * 0.42);
    ctx.stroke();
    if (!volcanic && elevation > 0.7) {
      ctx.fillStyle = `rgba(238, 243, 244, ${0.3 + Math.min(0.28, (elevation - 0.7) * 1.8)})`;
      ctx.beginPath();
      ctx.moveTo(cx + lean, peakY);
      ctx.lineTo(cx + halfW * 0.28, baseY - (baseY - peakY) * 0.42);
      ctx.lineTo(cx + halfW * 0.1, baseY - (baseY - peakY) * 0.5);
      ctx.lineTo(cx - halfW * 0.14, baseY - (baseY - peakY) * 0.55);
      ctx.lineTo(cx - halfW * 0.3, baseY - (baseY - peakY) * 0.38);
      ctx.closePath();
      ctx.fill();
    }
    // Crevices on the shadow side.
    if (detail > 0.5) {
      ctx.strokeStyle = volcanic ? 'rgba(30, 26, 24, 0.7)' : 'rgba(48, 44, 38, 0.5)';
      ctx.lineWidth = Math.max(0.5, size * 0.008);
      for (let k = 0; k < 2; k++) {
        const t = 0.3 + k * 0.22;
        ctx.beginPath();
        ctx.moveTo(cx + lean - halfW * t * 0.9, baseY - (baseY - peakY) * (1 - t) * 0.55);
        ctx.lineTo(cx + lean - halfW * t * 0.4, baseY - (baseY - peakY) * 0.08);
        ctx.stroke();
      }
    }
    if (volcanic) {
      // Lava threads from the crater, deliberately thin and not glowing.
      ctx.strokeStyle = 'rgba(206, 92, 44, 0.8)';
      ctx.lineWidth = Math.max(0.8, size * 0.014);
      ctx.beginPath();
      ctx.moveTo(cx + lean, peakY + size * 0.03);
      ctx.quadraticCurveTo(cx + lean + halfW * 0.18, baseY - (baseY - peakY) * 0.35, cx + lean + halfW * 0.12, baseY - size * 0.02);
      ctx.stroke();
      ctx.strokeStyle = 'rgba(240, 148, 72, 0.6)';
      ctx.lineWidth = Math.max(0.4, size * 0.007);
      ctx.stroke();
      ctx.fillStyle = 'rgba(24, 20, 18, 0.85)';
      ctx.beginPath();
      ctx.ellipse(cx + lean, peakY, size * 0.05, size * 0.022, 0, 0, TAU);
      ctx.fill();
    }
  }
  ctx.restore();
}

// ---- Cold ----

function paintSnow(
  ctx: CanvasRenderingContext2D,
  px: number,
  py: number,
  w: number,
  h: number,
  cell: number,
  detail: number,
  elevation: number,
  allowTrees: boolean,
): void {
  const size = Math.min(w, h);
  ctx.save();
  // Snow drifts: long soft wedges, never a flat white cell.
  for (let i = 0; i < 2; i++) {
    const y = py + (0.25 + hash2(cell, i, 103) * 0.5) * h;
    ctx.fillStyle = `rgba(244, 250, 252, ${0.16 + hash2(cell * 3 + i, 1, 105) * 0.18})`;
    ctx.beginPath();
    ctx.moveTo(px + w * 0.05, y);
    ctx.quadraticCurveTo(px + w * 0.5, y - size * 0.1, px + w * 0.95, y + size * 0.02);
    ctx.lineTo(px + w * 0.95, y + size * 0.09);
    ctx.quadraticCurveTo(px + w * 0.5, y - size * 0.02, px + w * 0.05, y + size * 0.08);
    ctx.closePath();
    ctx.fill();
  }
  // Rock and soil breaking the white, plus sparse conifers.
  if (elevation > 0.55) {
    paintRanges(ctx, px, py, w, h, cell, elevation, detail, false);
  } else if (detail > 0.4) {
    for (let i = 0; i < 3; i++) {
      const x = px + (0.15 + hash2(cell * 7 + i, cell, 107) * 0.7) * w;
      const y = py + (0.3 + hash2(cell, cell * 7 + i, 109) * 0.5) * h;
      const r = size * (0.03 + hash2(cell + i, 2, 111) * 0.035);
      ctx.fillStyle = 'rgba(96, 104, 102, 0.7)';
      ctx.beginPath();
      ctx.moveTo(x - r, y);
      ctx.lineTo(x - r * 0.2, y - r * 0.9);
      ctx.lineTo(x + r, y + r * 0.1);
      ctx.closePath();
      ctx.fill();
    }
    if (allowTrees && hash2(cell, 3, 113) > 0.4) conifer(ctx, px + w * 0.3, py + h * 0.7, size * 0.045, true);
  }
  ctx.restore();
}

function paintFrozenGround(ctx: CanvasRenderingContext2D, px: number, py: number, w: number, h: number, cell: number, detail: number): void {
  if (detail < 0.3) return;
  const size = Math.min(w, h);
  ctx.save();
  ctx.strokeStyle = 'rgba(120, 146, 156, 0.4)';
  ctx.lineWidth = Math.max(0.5, size * 0.008);
  for (let i = 0; i < 3; i++) {
    const x = px + (0.2 + hash2(cell * 3 + i, cell, 115) * 0.6) * w;
    const y = py + (0.2 + hash2(cell, cell * 3 + i, 117) * 0.6) * h;
    ctx.beginPath();
    ctx.moveTo(x - size * 0.09, y);
    ctx.lineTo(x - size * 0.02, y - size * 0.04);
    ctx.lineTo(x + size * 0.05, y + size * 0.01);
    ctx.lineTo(x + size * 0.1, y - size * 0.03);
    ctx.stroke();
  }
  ctx.restore();
}

// ---- Cities on the terrain ----

function paintBlocks(
  ctx: CanvasRenderingContext2D,
  px: number,
  py: number,
  w: number,
  h: number,
  cell: number,
  detail: number,
  kind: 'urban' | 'industrial' | 'coastal',
): void {
  const size = Math.min(w, h);
  if (hash2(cell, 9, 157) < 0.14) return;
  ctx.save();
  // Built-up area sits inside the cell, never edge to edge: full-cell slabs
  // tiled into an obvious checkerboard at strategic zoom.
  const inset = 0.12 + hash2(cell, 5, 159) * 0.1;
  const bx0 = px + w * inset;
  const by0 = py + h * inset;
  const bw0 = w * (1 - inset * 2);
  const bh0 = h * (1 - inset * 2);
  ctx.beginPath();
  ctx.roundRect(bx0, by0, bw0, bh0, Math.min(w, h) * 0.06);
  ctx.fillStyle = 'rgba(46, 48, 45, 0.34)';
  ctx.fill();
  ctx.clip();
  const blocks = Math.max(4, Math.min(9, Math.round(w / 22)));
  const slotW = bw0 / blocks;
  const slotH = bh0 / blocks;
  const roofs = ['#a9a496', '#8f9187', '#b8ae96', '#7d8b90', '#9a9484'];
  for (let j = 0; j < blocks; j++) {
    for (let i = 0; i < blocks; i++) {
      const hx = hash2(cell * 11 + i, cell * 7 + j, 119);
      const x = bx0 + i * slotW;
      const y = by0 + j * slotH;
      const pad = Math.min(slotW, slotH) * 0.16;
      const bw = slotW - pad * 2;
      const bh = slotH - pad * 2;
      if (bw <= 0.5 || bh <= 0.5) continue;
      if (hx < 0.09) {
        // Pocket park / plaza.
        ctx.fillStyle = 'rgba(74, 98, 62, 0.8)';
        ctx.fillRect(x + pad, y + pad, bw, bh);
        continue;
      }
      if (kind === 'industrial' && hx > 0.78) {
        // Storage tanks read immediately as industry.
        ctx.fillStyle = 'rgba(30, 34, 34, 0.45)';
        ctx.beginPath();
        ctx.arc(x + slotW / 2 + 1, y + slotH / 2 + 1.4, Math.min(bw, bh) * 0.34, 0, TAU);
        ctx.fill();
        ctx.fillStyle = '#9fa196';
        ctx.beginPath();
        ctx.arc(x + slotW / 2, y + slotH / 2, Math.min(bw, bh) * 0.34, 0, TAU);
        ctx.fill();
        ctx.strokeStyle = 'rgba(220, 224, 214, 0.6)';
        ctx.lineWidth = 0.8;
        ctx.stroke();
        continue;
      }
      const lift = 0.8 + hx * 2.2;
      ctx.fillStyle = 'rgba(12, 16, 16, 0.4)';
      ctx.fillRect(x + pad + lift, y + pad + lift, bw, bh);
      ctx.fillStyle = roofs[Math.floor(hash2(i, j + cell, 121) * roofs.length)]!;
      ctx.fillRect(x + pad, y + pad, bw, bh);
      ctx.fillStyle = 'rgba(232, 236, 230, 0.34)';
      ctx.fillRect(x + pad, y + pad, bw, Math.max(0.8, bh * 0.28));
    }
  }
  // Arterials.
  ctx.strokeStyle = 'rgba(196, 190, 172, 0.45)';
  ctx.lineWidth = Math.max(1, size * 0.02);
  ctx.beginPath();
  ctx.moveTo(px + w * 0.08, py + h * 0.55);
  ctx.quadraticCurveTo(px + w * 0.5, py + h * 0.4, px + w * 0.92, py + h * 0.48);
  ctx.moveTo(px + w * 0.42, py + h * 0.06);
  ctx.quadraticCurveTo(px + w * 0.55, py + h * 0.5, px + w * 0.5, py + h * 0.94);
  ctx.stroke();
  if (kind === 'industrial' && detail > 0.4) {
    // Chimneys with a thin smoke plume.
    for (let i = 0; i < 2; i++) {
      const x = px + w * (0.24 + i * 0.12);
      const y = py + h * 0.28;
      ctx.fillStyle = '#7f7d72';
      ctx.fillRect(x, y, Math.max(1.2, size * 0.03), size * 0.16);
      ctx.fillStyle = 'rgba(190, 194, 190, 0.35)';
      ctx.beginPath();
      ctx.ellipse(x + size * 0.02, y - size * 0.05, size * 0.07, size * 0.03, 0, 0, TAU);
      ctx.fill();
    }
  }
  ctx.restore();
}

function paintPiers(
  ctx: CanvasRenderingContext2D,
  px: number,
  py: number,
  w: number,
  h: number,
  col: number,
  row: number,
  field: EnvironmentField,
  detail: number,
): void {
  if (detail < 0.3) return;
  const size = Math.min(w, h);
  const dirs: Array<[number, number, number, number]> = [
    [1, 0, px + w, py],
    [-1, 0, px, py],
    [0, 1, px, py + h],
    [0, -1, px, py],
  ];
  ctx.save();
  ctx.strokeStyle = 'rgba(188, 184, 168, 0.75)';
  ctx.lineWidth = Math.max(1, size * 0.018);
  for (const [dx, dy, x0, y0] of dirs) {
    if (!waterAt(field, col + dx, row + dy)) continue;
    for (let i = 0; i < 2; i++) {
      const off = (0.35 + i * 0.3) * (dx !== 0 ? h : w);
      const len = size * (0.1 + i * 0.04);
      ctx.beginPath();
      if (dx !== 0) {
        ctx.moveTo(x0, y0 + off);
        ctx.lineTo(x0 + dx * len, y0 + off + dy * 0);
      } else {
        ctx.moveTo(x0 + off, y0);
        ctx.lineTo(x0 + off, y0 + dy * len);
      }
      ctx.stroke();
    }
  }
  ctx.restore();
}

function paintMilitary(ctx: CanvasRenderingContext2D, px: number, py: number, w: number, h: number, cell: number, detail: number): void {
  const size = Math.min(w, h);
  ctx.save();
  // Perimeter.
  ctx.strokeStyle = 'rgba(150, 154, 128, 0.5)';
  ctx.lineWidth = Math.max(0.8, size * 0.01);
  ctx.setLineDash([size * 0.05, size * 0.035]);
  ctx.strokeRect(px + w * 0.09, py + h * 0.09, w * 0.82, h * 0.82);
  ctx.setLineDash([]);
  // Runway.
  const ry = py + h * 0.55;
  ctx.fillStyle = 'rgba(52, 54, 50, 0.85)';
  ctx.fillRect(px + w * 0.12, ry, w * 0.76, Math.max(2, h * 0.13));
  ctx.strokeStyle = 'rgba(232, 232, 220, 0.7)';
  ctx.lineWidth = Math.max(0.5, size * 0.006);
  ctx.setLineDash([size * 0.05, size * 0.05]);
  ctx.beginPath();
  ctx.moveTo(px + w * 0.14, ry + h * 0.065);
  ctx.lineTo(px + w * 0.86, ry + h * 0.065);
  ctx.stroke();
  ctx.setLineDash([]);
  // Hangars / barracks.
  for (let i = 0; i < 3; i++) {
    const x = px + w * (0.16 + i * 0.16);
    const y = py + h * 0.24;
    ctx.fillStyle = 'rgba(20, 24, 22, 0.35)';
    ctx.fillRect(x + 1, y + 1.4, w * 0.11, h * 0.1);
    ctx.fillStyle = '#9a9c8c';
    ctx.fillRect(x, y, w * 0.11, h * 0.1);
    ctx.fillStyle = 'rgba(60, 66, 58, 0.9)';
    ctx.fillRect(x, y + h * 0.06, w * 0.11, h * 0.04);
  }
  // Control tower.
  ctx.fillStyle = '#b0b2a0';
  ctx.fillRect(px + w * 0.72, py + h * 0.2, Math.max(1.5, w * 0.035), Math.max(3, h * 0.1));
  ctx.fillStyle = 'rgba(120, 200, 220, 0.8)';
  ctx.fillRect(px + w * 0.715, py + h * 0.18, Math.max(2, w * 0.05), Math.max(1.5, h * 0.025));
  if (detail > 0.5) {
    // Parked vehicles.
    for (let i = 0; i < 4; i++) {
      const x = px + w * (0.2 + hash2(cell + i, 7, 123) * 0.6);
      const y = py + h * (0.4 + hash2(cell, cell + i, 125) * 0.1);
      ctx.fillStyle = 'rgba(74, 82, 62, 0.9)';
      ctx.fillRect(x, y, Math.max(1, w * 0.02), Math.max(1, h * 0.014));
    }
  }
  ctx.restore();
}

// ---- Rivers ----

/**
 * Draw every river that intersects the tile. Stroked in two passes from the
 * smoothed cell-space polyline, so rivers flow across cell and tile borders
 * without seams.
 */
export function paintRivers(
  ctx: CanvasRenderingContext2D,
  field: EnvironmentField,
  startCol: number,
  startRow: number,
  cols: number,
  rows: number,
  ppc: number,
  detail: number,
): void {
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, 0, cols * ppc, rows * ppc);
  ctx.clip();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  const endCol = startCol + cols + 1;
  const endRow = startRow + rows + 1;
  for (const river of field.rivers) {
    if (river.maxX < startCol - 1 || river.minX > endCol) continue;
    if (river.maxY < startRow - 1 || river.minY > endRow) continue;
    const path = new Path2D();
    const n = river.xs.length;
    for (let i = 0; i < n; i++) {
      const x = (river.xs[i]! - startCol) * ppc;
      const y = (river.ys[i]! - startRow) * ppc;
      if (i === 0) path.moveTo(x, y);
      else path.lineTo(x, y);
    }
    const wpx = Math.max(0.75, river.width * 2 * ppc * (detail > 0.3 ? 1 : 1.5));
    ctx.strokeStyle = 'rgba(12, 44, 58, 0.5)';
    ctx.lineWidth = wpx + Math.max(0.7, ppc * 0.02);
    ctx.stroke(path);
    ctx.strokeStyle = detail > 0.3 ? 'rgba(74, 148, 174, 0.92)' : 'rgba(84, 156, 182, 0.75)';
    ctx.lineWidth = wpx;
    ctx.stroke(path);
  }
  ctx.restore();
}

// ---- City sprites ----

export type CityKind = 'urban' | 'industrial' | 'coastal' | 'military';

export function cityKindFromEnv(env: number): CityKind {
  if (env === ENV.industrial) return 'industrial';
  if (env === ENV.coastalCity) return 'coastal';
  if (env === ENV.military) return 'military';
  return 'urban';
}

const SPRITE = 176;

/**
 * Cities are drawn from a small set of pre-rendered sprites (tier x kind) and
 * scaled, so a dense urban footprint costs one drawImage per city instead of
 * dozens of block rectangles every frame, at every zoom.
 */
export class CityArtCache {
  private sprites = new Map<string, HTMLCanvasElement>();
  private order: string[] = [];

  draw(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    diameter: number,
    tier: string,
    kind: CityKind,
    capital: boolean,
  ): void {
    if (diameter < 6) return;
    const key = `${tier}|${kind}|${capital ? 1 : 0}`;
    const sprite = this.spriteFor(key, tier, kind, capital);
    const size = Math.round(diameter);
    ctx.drawImage(sprite, Math.round(x - size / 2), Math.round(y - size / 2), size, size);
  }

  private spriteFor(key: string, tier: string, kind: CityKind, capital: boolean): HTMLCanvasElement {
    const hit = this.sprites.get(key);
    if (hit) return hit;
    const canvas = document.createElement('canvas');
    canvas.width = SPRITE;
    canvas.height = SPRITE;
    const ctx = canvas.getContext('2d');
    if (ctx) this.paintSprite(ctx, tier, kind, capital);
    this.sprites.set(key, canvas);
    this.order.push(key);
    // Bounded: the sprite set is small by construction, but never grow forever.
    while (this.order.length > 24) {
      const old = this.order.shift();
      if (old) this.sprites.delete(old);
    }
    return canvas;
  }

  private paintSprite(ctx: CanvasRenderingContext2D, tier: string, kind: CityKind, capital: boolean): void {
    const s = SPRITE;
    const cx = s / 2;
    const cy = s / 2;
    const seed = tier.length * 7 + kind.length * 13 + (capital ? 3 : 0);
    const radius = s * (tier === 'capital' ? 0.43 : tier === 'major' ? 0.38 : tier === 'medium' ? 0.32 : 0.27);

    // Irregular urban footprint: a city should not look like a stamped square.
    ctx.beginPath();
    const verts = 14;
    for (let i = 0; i < verts; i++) {
      const a = (i / verts) * TAU;
      const rr = radius * (0.78 + hash2(seed + i, i * 3, 127) * 0.34);
      const x = cx + Math.cos(a) * rr;
      const y = cy + Math.sin(a) * rr * 0.92;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.closePath();
    ctx.fillStyle = 'rgba(40, 43, 40, 0.5)';
    ctx.fill();
    ctx.save();
    ctx.clip();

    // Surface.
    ctx.fillStyle = kind === 'industrial' ? '#4e5049' : '#53554e';
    ctx.fillRect(0, 0, s, s);

    const blocks = tier === 'capital' ? 9 : tier === 'major' ? 8 : 6;
    const cellSize = (radius * 2) / blocks;
    const startX = cx - radius;
    const startY = cy - radius * 0.92;
    const roofPalette = ['#8f8c80', '#7d8078', '#9c9382', '#717d81', '#948c7a', '#656f6d'];
    for (let j = 0; j < blocks; j++) {
      for (let i = 0; i < blocks; i++) {
        const hx = hash2(seed + i, j, 129);
        const x = startX + i * cellSize;
        const y = startY + j * cellSize;
        const pad = cellSize * (0.06 + hx * 0.12);
        const bw = cellSize - pad * 2;
        const bh = cellSize - pad * 2;
        if (bw <= 0.6 || bh <= 0.6) continue;
        if (hx < 0.09) {
          ctx.fillStyle = 'rgba(64, 92, 58, 0.95)';
          ctx.fillRect(x + pad, y + pad, bw, bh);
          continue;
        }
        if (kind === 'industrial' && hx > 0.8) {
          ctx.fillStyle = '#8c8d82';
          ctx.beginPath();
          ctx.arc(x + cellSize / 2, y + cellSize / 2, Math.min(bw, bh) * 0.42, 0, TAU);
          ctx.fill();
          ctx.strokeStyle = 'rgba(226, 228, 220, 0.55)';
          ctx.lineWidth = 0.8;
          ctx.stroke();
          continue;
        }
        const tall = capital && Math.hypot(i - blocks / 2, j - blocks / 2) < 1.6;
        const lift = tall ? cellSize * 0.22 : cellSize * 0.12;
        ctx.fillStyle = 'rgba(10, 13, 13, 0.55)';
        ctx.fillRect(x + pad + lift, y + pad + lift, bw, bh);
        ctx.fillStyle = roofPalette[Math.floor(hash2(i + seed, j, 131) * roofPalette.length)]!;
        ctx.fillRect(x + pad, y + pad, bw, bh);
        if (tall) {
          ctx.fillStyle = 'rgba(150, 178, 190, 0.55)';
          ctx.fillRect(x + pad + bw * 0.15, y + pad + bh * 0.15, bw * 0.7, bh * 0.5);
        } else {
          ctx.fillStyle = 'rgba(236, 238, 232, 0.28)';
          ctx.fillRect(x + pad, y + pad, bw, Math.max(0.8, bh * 0.3));
        }
      }
    }

    // Street grid. Kept dark and thin: light grid lines turned the city into
    // graph paper once the sprite was scaled down on screen.
    ctx.strokeStyle = 'rgba(30, 33, 31, 0.55)';
    ctx.lineWidth = 1.2;
    for (let i = 0; i <= blocks; i++) {
      const x = startX + i * cellSize;
      ctx.beginPath();
      ctx.moveTo(x, startY);
      ctx.lineTo(x, startY + blocks * cellSize);
      ctx.stroke();
      const y = startY + i * cellSize;
      ctx.beginPath();
      ctx.moveTo(startX, y);
      ctx.lineTo(startX + blocks * cellSize, y);
      ctx.stroke();
    }
    // A single slightly bent avenue instead of a cross through the middle:
    // the cross read as a printed icon rather than a street plan.
    ctx.strokeStyle = 'rgba(196, 190, 172, 0.42)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(startX + blocks * cellSize * 0.04, startY + blocks * cellSize * 0.72);
    ctx.quadraticCurveTo(cx, cy + cellSize * 0.6, startX + blocks * cellSize * 0.96, startY + blocks * cellSize * 0.34);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(28, 30, 28, 0.35)';
    ctx.lineWidth = 0.7;
    ctx.stroke();

    if (kind === 'coastal') {
      // Waterfront: a wedge of water, quays and two piers.
      ctx.fillStyle = 'rgba(24, 86, 112, 0.9)';
      ctx.beginPath();
      ctx.moveTo(0, s);
      ctx.lineTo(s, s);
      ctx.lineTo(s, s * 0.74);
      ctx.quadraticCurveTo(cx, s * 0.82, 0, s * 0.7);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = 'rgba(200, 232, 238, 0.45)';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(0, s * 0.7);
      ctx.quadraticCurveTo(cx, s * 0.82, s, s * 0.74);
      ctx.stroke();
      ctx.strokeStyle = 'rgba(190, 186, 168, 0.8)';
      ctx.lineWidth = 2;
      for (let i = 0; i < 2; i++) {
        const x = s * (0.26 + i * 0.34);
        ctx.beginPath();
        ctx.moveTo(x, s * 0.76);
        ctx.lineTo(x, s * 0.92);
        ctx.stroke();
      }
    }
    if (kind === 'military') {
      ctx.fillStyle = 'rgba(58, 60, 54, 0.95)';
      ctx.fillRect(s * 0.12, s * 0.28, s * 0.7, s * 0.1);
      ctx.strokeStyle = 'rgba(236, 236, 224, 0.7)';
      ctx.lineWidth = 0.8;
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      ctx.moveTo(s * 0.14, s * 0.33);
      ctx.lineTo(s * 0.8, s * 0.33);
      ctx.stroke();
      ctx.setLineDash([]);
    }
    ctx.restore();

    // Outlying blocks break the clean circular silhouette.
    for (let i = 0; i < 10; i++) {
      const a = hash2(seed + i, 11, 151) * TAU;
      const rr = radius * (0.98 + hash2(seed, i, 153) * 0.28);
      const bx = cx + Math.cos(a) * rr;
      const by = cy + Math.sin(a) * rr * 0.92;
      const bw = radius * (0.06 + hash2(i, seed, 155) * 0.08);
      ctx.fillStyle = 'rgba(22, 26, 24, 0.4)';
      ctx.fillRect(bx + 1, by + 1, bw, bw * 0.8);
      ctx.fillStyle = '#84887c';
      ctx.fillRect(bx, by, bw, bw * 0.8);
    }

    // Rim: dark edge plus a cool highlight from the north-west.
    ctx.beginPath();
    for (let i = 0; i < verts; i++) {
      const a = (i / verts) * TAU;
      const rr = radius * (0.78 + hash2(seed + i, i * 3, 127) * 0.34);
      const x = cx + Math.cos(a) * rr;
      const y = cy + Math.sin(a) * rr * 0.92;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.closePath();
    ctx.strokeStyle = 'rgba(10, 14, 14, 0.5)';
    ctx.lineWidth = 1.6;
    ctx.stroke();
    ctx.strokeStyle = 'rgba(226, 232, 226, 0.16)';
    ctx.lineWidth = 0.8;
    ctx.stroke();
  }
}
