import type { GameContext } from '../sim/context';
import type { UnitState } from '../world/state';

/**
 * Animation interface. Gameplay requests logical states; the animation system
 * maps them to sprite-sheet frames declared in the asset registry. Phase 1 has
 * no final frames, so `frameFor` simply returns the requested logical state.
 */
export type AnimationState =
  | 'idle'
  | 'move'
  | 'attack'
  | 'damaged'
  | 'destroyed'
  | 'deploy'
  | 'resupply';

export interface AnimationSpec {
  assetId: string;
  state: AnimationState;
  frames: string[];
  fps: number;
  loop: boolean;
}

const STATE_FOR_STATUS: Record<string, AnimationState> = {
  idle: 'idle',
  moving: 'move',
  engaged: 'attack',
  retreating: 'move',
  resupplying: 'resupply',
  deployed: 'deploy',
  destroyed: 'destroyed',
};

export class AnimationSystem {
  private specs = new Map<string, AnimationSpec>();
  private clocks = new Map<number, { state: AnimationState; elapsed: number }>();

  registerSpec(spec: AnimationSpec): void {
    this.specs.set(`${spec.assetId}:${spec.state}`, spec);
  }

  /** Resolve the logical animation state for a unit right now. */
  stateFor(unit: UnitState): AnimationState {
    if (unit.hp < unit.maxHp * 0.25) return 'damaged';
    return STATE_FOR_STATUS[unit.status] ?? 'idle';
  }

  update(ctx: GameContext, dtSeconds: number): void {
    for (const unit of ctx.state.units) {
      if (unit.status === 'destroyed') continue;
      const state = this.stateFor(unit);
      const entry = this.clocks.get(unit.id);
      if (!entry || entry.state !== state) {
        this.clocks.set(unit.id, { state, elapsed: 0 });
        ctx.events.emit('anim:state', { unitId: unit.id, state });
      } else {
        entry.elapsed += dtSeconds;
      }
    }
    if (this.clocks.size > 2000) {
      const live = new Set(ctx.state.units.map((u) => u.id));
      for (const id of this.clocks.keys()) if (!live.has(id)) this.clocks.delete(id);
    }
  }

  frameFor(unitId: number, assetId: string): string | null {
    const clock = this.clocks.get(unitId);
    if (!clock) return null;
    const spec = this.specs.get(`${assetId}:${clock.state}`);
    if (!spec || spec.frames.length === 0) return clock.state;
    const index = Math.floor(clock.elapsed * spec.fps) % spec.frames.length;
    return spec.frames[index] ?? null;
  }
}
