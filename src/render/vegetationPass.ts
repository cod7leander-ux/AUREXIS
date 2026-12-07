/**
 * Vegetation pass: canopy masses for forest and boreal cells.
 *
 * The existing tree props are drawn at ~3 px in a 64 px regional tile, and the
 * tile is then shown at 9-58 px per cell, so individual trees shrink below a
 * pixel and forests read as plain green. This pass paints large, overlapping
 * canopy masses under those trees so woodland reads as dark, textured forest
 * at regional zoom, while tactical zoom still shows the individual crowns on
 * top.
 *
 * It is baked into terrain tiles (never in the frame loop) by wrapping
 * TerrainCache.paintProps once, so the large terrain/renderer files are not
 * rewritten. Presentation only: gameplay, saves and simulation are untouched.
 */
import { TerrainCache } from './terrain';
import { ENV, type EnvironmentField } from './environment';
import { hash2 } from './worldPainter';

const TAU = Math.PI * 2;

export interface CanopyBlob {
  /** Centre, in pixels relative to the cell's top-left corner. */
  x: number;
  y: number;
  r: number;
  /** 0..1 deterministic tone variation. */
  tone: number;
}

export function isWoodland(env: number | undefined): boolean {
  return env === ENV.forest || env === ENV.boreal;
}

/** Number of woodland cells among the four neighbours (columns wrap). */
export function woodlandNeighbours(field: EnvironmentField, col: number, row: number): number {
  let count = 0;
  const at = (c: number, r: number): number | undefined => {
    if (r < 0 || r >= field.rows) return undefined;
    const cc = ((c % field.cols) + field.cols) % field.cols;
    return field.env[r * field.cols + cc];
  };
  if (isWoodland(at(col - 1, row))) count++;
  if (isWoodland(at(col + 1, row))) count++;
  if (isWoodland(at(col, row - 1))) count++;
  if (isWoodland(at(col, row + 1))) count++;
  return count;
}

/**
 * Deterministic canopy masses for one cell. Interior forest is denser than a
 * forest edge, so woodland has soft borders instead of square cell blocks.
 * Every blob stays fully inside the cell so tile edges never clip a mass.
 */
export function canopyBlobs(field: EnvironmentField, cell: number, size: number): CanopyBlob[] {
  const env = field.env[cell];
  if (!isWoodland(env)) return [];
  if (size < 20) return [];
  const col = cell % field.cols;
  const row = Math.floor(cell / field.cols);
  const neighbours = woodlandNeighbours(field, col, row);
  const count = 3 + neighbours + (size > 100 ? 2 : 0);
  const blobs: CanopyBlob[] = [];
  for (let i = 0; i < count; i++) {
    const r = size * (0.15 + hash2(cell * 13 + i, i, 301) * 0.12);
    const span = Math.max(0, size - r * 2);
    blobs.push({
      x: r + hash2(cell, i * 7 + 1, 303) * span,
      y: r + hash2(i * 5 + 3, cell, 305) * span,
      r,
      tone: hash2(i, cell, 307),
    });
  }
  return blobs;
}

/** Paint the canopy masses of one cell. Returns the number of masses drawn. */
export function paintCanopy(
  ctx: CanvasRenderingContext2D,
  px: number,
  py: number,
  size: number,
  field: EnvironmentField,
  cell: number,
): number {
  const blobs = canopyBlobs(field, cell, size);
  if (blobs.length === 0) return 0;
  const boreal = field.env[cell] === ENV.boreal;
  ctx.save();
  // Ground shadow first so the masses read as raised canopy.
  ctx.fillStyle = 'rgba(8, 16, 10, 0.3)';
  for (const b of blobs) {
    ctx.beginPath();
    ctx.ellipse(px + b.x + b.r * 0.22, py + b.y + b.r * 0.28, b.r, b.r * 0.82, 0, 0, TAU);
    ctx.fill();
  }
  for (const b of blobs) {
    const g = boreal ? 52 + b.tone * 14 : 70 + b.tone * 20;
    const r = boreal ? 26 + b.tone * 8 : 40 + b.tone * 14;
    const bl = boreal ? 44 + b.tone * 10 : 34 + b.tone * 10;
    ctx.fillStyle = `rgba(${Math.round(r)}, ${Math.round(g)}, ${Math.round(bl)}, 0.9)`;
    ctx.beginPath();
    ctx.arc(px + b.x, py + b.y, b.r, 0, TAU);
    ctx.fill();
    // Sunlit crown from the north-west, matching the terrain light direction.
    ctx.fillStyle = boreal ? 'rgba(84, 116, 92, 0.42)' : 'rgba(112, 148, 78, 0.45)';
    ctx.beginPath();
    ctx.arc(px + b.x - b.r * 0.28, py + b.y - b.r * 0.3, b.r * 0.52, 0, TAU);
    ctx.fill();
  }
  ctx.restore();
  return blobs.length;
}

const INSTALL_FLAG = '__aurexisVegetationPass';

type PaintPropsFn = (
  ctx: CanvasRenderingContext2D,
  startCol: number,
  startRow: number,
  cols: number,
  rows: number,
  ppc: number,
  detail: number,
) => void;

/** Wrap TerrainCache.paintProps once. Safe to call repeatedly (HMR). */
export function installVegetationPass(): void {
  const proto = TerrainCache.prototype as unknown as Record<string, unknown>;
  if (proto[INSTALL_FLAG]) return;
  const original = proto.paintProps as PaintPropsFn | undefined;
  if (typeof original !== 'function') return;
  proto[INSTALL_FLAG] = true;
  const wrapped = function (
    this: { environment?: EnvironmentField },
    ctx: CanvasRenderingContext2D,
    startCol: number,
    startRow: number,
    cols: number,
    rows: number,
    ppc: number,
    detail: number,
  ): void {
    const field = this.environment;
    if (field) {
      for (let r = 0; r < rows; r++) {
        const row = startRow + r;
        if (row >= field.rows) continue;
        for (let c = 0; c < cols; c++) {
          const col = startCol + c;
          if (col >= field.cols) continue;
          paintCanopy(ctx, c * ppc, r * ppc, ppc, field, row * field.cols + col);
        }
      }
    }
    original.call(this, ctx, startCol, startRow, cols, rows, ppc, detail);
  };
  proto.paintProps = wrapped;
}
