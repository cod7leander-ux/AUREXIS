import type { VfxDef } from '../data/schema';
import type { GameContext } from '../sim/context';
import type { ViewTransform } from '../geo/coords';
import { createLogger } from '../core/log';

const log = createLogger('vfx');

interface VfxInstance {
  defId: string;
  color: string;
  accent: string;
  x: number;
  y: number;
  ageMs: number;
  durationMs: number;
  scale: number;
}

const SPRITE_PX = 64;

/**
 * Presentation-only VFX. The simulation emits `vfx:spawn` with a catalogue ID.
 *
 * Particles are pooled and the procedural fallback is a pre-rendered radial
 * sprite per colour, so a frame of effects costs a handful of drawImage calls
 * instead of a new gradient per particle. Nothing here allocates per frame.
 */
export class VfxSystem {
  private instances: VfxInstance[] = [];
  private active = 0;
  private defs = new Map<string, VfxDef>();
  private images = new Map<string, HTMLImageElement>();
  private sprites = new Map<string, HTMLCanvasElement>();
  private off = (): void => {};
  private maxParticles = 260;
  private enabled = true;

  constructor(defs: VfxDef[]) {
    for (const def of defs) this.defs.set(def.id, def);
  }

  attach(ctx: GameContext): void {
    this.off();
    this.off = ctx.events.on('vfx:spawn', (e) => this.spawn(e.vfxId, e.x, e.y, e.scale ?? 1));
  }

  setLimit(max: number): void {
    this.maxParticles = Math.max(20, max);
  }

  /** Disabling VFX immediately releases active effects and stops all VFX work. */
  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    if (!enabled) this.clear();
  }

  get isEnabled(): boolean {
    return this.enabled;
  }

  spawn(vfxId: string, x: number, y: number, scale = 1): void {
    if (!this.enabled) return;
    const def = this.defs.get(vfxId);
    if (!def) {
      log.debug(`unknown vfx "${vfxId}"`);
      return;
    }
    if (this.active >= this.maxParticles) {
      // Drop the oldest rather than growing without bound.
      this.removeAt(0);
    }
    let instance = this.instances[this.active];
    if (!instance) {
      instance = {
        defId: vfxId,
        color: def.color,
        accent: def.accent ?? def.color,
        x: 0,
        y: 0,
        ageMs: 0,
        durationMs: 1,
        scale: 1,
      };
      this.instances[this.active] = instance;
    }
    instance.defId = vfxId;
    instance.color = def.color;
    instance.accent = def.accent ?? def.color;
    instance.x = x;
    instance.y = y;
    instance.ageMs = 0;
    instance.durationMs = def.durationMs;
    instance.scale = scale;
    this.active++;
  }

  private removeAt(index: number): void {
    if (index < 0 || index >= this.active) return;
    this.instances[index] = this.instances[this.active - 1]!;
    this.instances[this.active - 1] = this.instances[index]!;
    this.active--;
  }

  /** @param dtSeconds real-time delta (effects are not simulation-timed). */
  update(dtSeconds: number): void {
    if (!this.enabled) return;
    const dt = dtSeconds * 1000;
    let i = 0;
    while (i < this.active) {
      const instance = this.instances[i]!;
      instance.ageMs += dt;
      if (instance.ageMs >= instance.durationMs) {
        this.active--;
        this.instances[i] = this.instances[this.active]!;
        this.instances[this.active] = instance;
        continue;
      }
      i++;
    }
  }

  render(canvas: CanvasRenderingContext2D, view: ViewTransform, quality: 'high' | 'medium' | 'low' = 'high'): void {
    if (!this.enabled) return;
    const count = quality === 'low' ? Math.min(this.active, 60) : quality === 'medium' ? Math.min(this.active, 140) : this.active;
    const scaleFactor = Math.max(0.6, Math.min(2, view.scale / 30));
    canvas.save();
    for (let i = 0; i < count; i++) {
      const inst = this.instances[i]!;
      const progress = inst.ageMs / inst.durationMs;
      const x = (inst.x - view.originX) * view.scale;
      const y = (inst.y - view.originY) * view.scale;
      if (x < -80 || y < -80 || x > view.width + 80 || y > view.height + 80) continue;
      const radius = (6 + 22 * progress) * inst.scale * scaleFactor;
      canvas.globalAlpha = (1 - progress) * 0.85;
      const image = this.images.get(`asset.${inst.defId}`);
      if (image) {
        const size = radius * 2;
        canvas.drawImage(image, x - size / 2, y - size / 2, size, size);
      } else {
        const sprite = this.sprite(inst.color, inst.accent);
        canvas.drawImage(sprite, x - radius, y - radius, radius * 2, radius * 2);
      }
    }
    canvas.restore();
    canvas.globalAlpha = 1;
  }

  /** Pre-rendered radial falloff sprite; one canvas per colour, reused forever. */
  private sprite(color: string, accent: string): HTMLCanvasElement {
    const cached = this.sprites.get(color);
    if (cached) return cached;
    const canvas = document.createElement('canvas');
    canvas.width = SPRITE_PX;
    canvas.height = SPRITE_PX;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      const g = ctx.createRadialGradient(SPRITE_PX / 2, SPRITE_PX / 2, 0, SPRITE_PX / 2, SPRITE_PX / 2, SPRITE_PX / 2);
      g.addColorStop(0, accent);
      g.addColorStop(0.45, color);
      g.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, SPRITE_PX, SPRITE_PX);
    }
    this.sprites.set(color, canvas);
    return canvas;
  }

  registerImage(assetId: string, img: HTMLImageElement): void {
    this.images.set(assetId, img);
  }

  get count(): number {
    return this.active;
  }

  clear(): void {
    this.active = 0;
  }

  dispose(): void {
    this.off();
    this.active = 0;
  }
}
