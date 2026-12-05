import type { GameContext } from '../sim/context';
import type { ViewTransform } from '../geo/coords';

/**
 * Fog of war as a cached low-resolution alpha mask.
 *
 * Rebuilding the mask is the only expensive part, and it happens at most a few
 * times a second when the simulation's visibility actually changes. The frame
 * itself only draws one stretched image, so fog costs a single draw call.
 */
export class FogLayer {
  private mask: HTMLCanvasElement | null = null;
  private maskCtx: CanvasRenderingContext2D | null = null;
  private scratch: Float32Array | null = null;
  private checksum = -1;
  private lastCheck = 0;
  private version = 0;
  private dirty = true;
  private rebuilds = 0;
  private lastRebuildMs = 0;

  get revision(): number {
    return this.version;
  }

  get stats(): { rebuilds: number; lastRebuildMs: number; version: number } {
    return { rebuilds: this.rebuilds, lastRebuildMs: this.lastRebuildMs, version: this.version };
  }

  /** Poll the simulation's visibility flags; cheap and heavily throttled. */
  update(game: GameContext, nowMs: number): void {
    if (!this.dirty && nowMs - this.lastCheck < 180) return;
    this.lastCheck = nowMs;
    const vis = game.state.fog.visibility;
    let sum = 2166136261;
    for (let i = 0; i < vis.length; i++) {
      sum = (sum ^ vis[i]!) * 16777619;
      sum |= 0;
    }
    if (sum === this.checksum && !this.dirty) return;
    this.checksum = sum;
    this.rebuild(game);
  }

  private rebuild(game: GameContext): void {
    const started = performance.now();
    const map = game.db.map;
    const cols = map.grid.cols;
    const rows = map.grid.rows;
    if (!this.mask) {
      this.mask = document.createElement('canvas');
      this.mask.width = cols;
      this.mask.height = rows;
      this.maskCtx = this.mask.getContext('2d');
    }
    const ctx = this.maskCtx;
    if (!ctx) return;
    const vis = game.state.fog.visibility;
    const alpha = this.scratch && this.scratch.length === cols * rows ? this.scratch : new Float32Array(cols * rows);
    this.scratch = alpha;
    for (let i = 0; i < alpha.length; i++) {
      const flag = vis[i] ?? 0;
      alpha[i] = flag === 2 ? 0 : flag === 1 ? 54 : 168;
    }
    // One separable blur at cell resolution: the frontier becomes a soft
    // gradient without any per-frame canvas filter.
    const tmp = new Float32Array(alpha.length);
    boxBlur(alpha, tmp, cols, rows);
    const image = ctx.createImageData(cols, rows);
    const data = image.data;
    for (let i = 0; i < alpha.length; i++) {
      const a = alpha[i]!;
      const o = i * 4;
      data[o] = 3;
      data[o + 1] = 9;
      data[o + 2] = 16;
      data[o + 3] = a;
    }
    ctx.putImageData(image, 0, 0);
    this.version++;
    this.dirty = false;
    this.rebuilds++;
    this.lastRebuildMs = performance.now() - started;
  }

  /** Call when a new campaign starts so the first frame always has fog. */
  invalidate(): void {
    this.dirty = true;
    this.checksum = -1;
  }

  render(ctx: CanvasRenderingContext2D, view: ViewTransform, game: GameContext): void {
    if (!this.mask) return;
    const map = game.db.map;
    const cellW = map.grid.cellWidthKm * view.scale;
    const cellH = map.grid.cellHeightKm * view.scale;
    ctx.save();
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(this.mask, 0, 0, map.grid.cols * cellW, map.grid.rows * cellH);
    ctx.restore();
  }
}

/** Separable blur of a float field (radius 1, 1-2-1 kernel), in place. */
function boxBlur(field: Float32Array, tmp: Float32Array, cols: number, rows: number): void {
  const inv = 0.25;
  for (let y = 0; y < rows; y++) {
    const row = y * cols;
    for (let x = 0; x < cols; x++) {
      const i = row + x;
      const a = x === 0 ? field[i]! : field[i - 1]!;
      const c = x === cols - 1 ? field[i]! : field[i + 1]!;
      tmp[i] = (a + field[i]! * 2 + c) * inv;
    }
  }
  for (let y = 0; y < rows; y++) {
    const row = y * cols;
    for (let x = 0; x < cols; x++) {
      const i = row + x;
      const a = y === 0 ? tmp[i]! : tmp[i - cols]!;
      const c = y === rows - 1 ? tmp[i]! : tmp[i + cols]!;
      field[i] = (a + tmp[i]! * 2 + c) * inv;
    }
  }
}
