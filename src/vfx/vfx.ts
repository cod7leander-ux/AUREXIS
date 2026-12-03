import type { VfxDef } from '../data/schema';
import type { GameContext } from '../sim/context';
import type { ViewTransform } from '../geo/coords';
import { worldToScreen } from '../geo/coords';
import { createLogger } from '../core/log';

const log = createLogger('vfx');

interface VfxInstance {
  def: VfxDef;
  x: number;
  y: number;
  ageMs: number;
  durationMs: number;
  scale: number;
}

/**
 * Presentation-only VFX. The simulation never draws; it emits `vfx:spawn` with
 * a catalogue ID. If a final VFX asset exists it is drawn, otherwise a
 * procedural fallback is rendered.
 */
export class VfxSystem {
  private instances: VfxInstance[] = [];
  private defs = new Map<string, VfxDef>();
  private images = new Map<string, HTMLImageElement>();
  private off = (): void => {};

  constructor(defs: VfxDef[]) {
    for (const def of defs) this.defs.set(def.id, def);
  }

  attach(ctx: GameContext): void {
    this.off();
    this.off = ctx.events.on('vfx:spawn', (e) => this.spawn(e.vfxId, e.x, e.y, e.scale ?? 1));
  }

  spawn(vfxId: string, x: number, y: number, scale = 1): void {
    const def = this.defs.get(vfxId);
    if (!def) {
      log.debug(`unknown vfx "${vfxId}"`);
      return;
    }
    if (this.instances.length > 400) this.instances.shift();
    this.instances.push({
      def,
      x,
      y,
      ageMs: 0,
      durationMs: def.durationMs,
      scale,
    });
  }

  /** @param dtSeconds real-time delta (effects are not simulation-timed). */
  update(dtSeconds: number): void {
    const dt = dtSeconds * 1000;
    for (const inst of this.instances) inst.ageMs += dt;
    this.instances = this.instances.filter((i) => i.ageMs < i.durationMs);
  }

  render(canvas: CanvasRenderingContext2D, view: ViewTransform): void {
    for (const inst of this.instances) {
      const t = inst.ageMs / inst.durationMs;
      const p = worldToScreen({ x: inst.x, y: inst.y }, view);
      if (p.x < -80 || p.y < -80 || p.x > view.width + 80 || p.y > view.height + 80) continue;
      const radius = (6 + 22 * t) * inst.scale * Math.max(0.6, Math.min(2, view.scale / 30));
      const alpha = 1 - t;
      canvas.save();
      canvas.globalAlpha = alpha * 0.85;
      const img = this.images.get(`asset.${inst.def.id}`);
      if (img) {
        const size = radius * 2;
        canvas.drawImage(img, p.x - size / 2, p.y - size / 2, size, size);
      } else {
        const gradient = canvas.createRadialGradient(p.x, p.y, 0, p.x, p.y, radius);
        gradient.addColorStop(0, inst.def.accent ?? inst.def.color);
        gradient.addColorStop(0.5, inst.def.color);
        gradient.addColorStop(1, 'rgba(0,0,0,0)');
        canvas.fillStyle = gradient;
        canvas.beginPath();
        canvas.arc(p.x, p.y, radius, 0, Math.PI * 2);
        canvas.fill();
      }
      canvas.restore();
    }
  }

  registerImage(assetId: string, img: HTMLImageElement): void {
    this.images.set(assetId, img);
  }

  get count(): number {
    return this.instances.length;
  }

  clear(): void {
    this.instances = [];
  }

  dispose(): void {
    this.off();
    this.instances = [];
  }
}
