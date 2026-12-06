import type { QualityTier } from '../render/renderer';

declare module './gameUI' {
  interface GameShell {
    /** Select whether renderer quality is adaptive or locked to a player tier. */
    setQualityMode(mode: 'auto' | 'manual'): void;
    readonly qualityMode: 'auto' | 'manual';
    /** Real VFX master switch; OFF clears and blocks all effects. */
    setEffectsEnabled(on: boolean): void;
    readonly effectsEnabled: boolean;
    /** Existing manual quality API, repeated here for documentation clarity. */
    setQuality(tier: QualityTier): void;
  }
}

export {};
