import { afterEach, describe, expect, it, vi } from 'vitest';
import { AudioSystem } from '../src/audio/audio';
import type { AssetManager } from '../src/assets/assetRegistry';
import type { VfxDef } from '../src/data/schema';
import { VfxSystem } from '../src/vfx/vfx';

class FakeGainNode {
  gain = { value: -1 };
  connect(): FakeGainNode {
    return this;
  }
}

class FakeAudioContext {
  static instances: FakeAudioContext[] = [];
  readonly destination = {};
  readonly gains: FakeGainNode[] = [];
  currentTime = 0;

  constructor() {
    FakeAudioContext.instances.push(this);
  }

  createGain(): FakeGainNode {
    const gain = new FakeGainNode();
    this.gains.push(gain);
    return gain;
  }

  close(): Promise<void> {
    return Promise.resolve();
  }
}

const fakeAssets = {
  get: () => undefined,
  url: (path: string) => path,
} as unknown as AssetManager;

function installAudioContext(): void {
  FakeAudioContext.instances = [];
  vi.stubGlobal('window', { AudioContext: FakeAudioContext });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('AudioSystem settings persistence', () => {
  it('applies enabled, music and SFX settings selected before init', () => {
    installAudioContext();
    const audio = new AudioSystem(fakeAssets);

    audio.setEnabled(false);
    audio.setMusicVolume(0.62);
    audio.setSfxVolume(0.27);
    audio.init();

    const context = FakeAudioContext.instances[0]!;
    expect(context.gains).toHaveLength(3);
    expect(context.gains[0]!.gain.value).toBe(0);
    expect(context.gains[1]!.gain.value).toBeCloseTo(0.62);
    expect(context.gains[2]!.gain.value).toBeCloseTo(0.27);
  });

  it('clamps stored volumes and keeps applying changes after init', () => {
    installAudioContext();
    const audio = new AudioSystem(fakeAssets);

    audio.setMusicVolume(4);
    audio.setSfxVolume(-2);
    audio.init();
    audio.setEnabled(false);
    audio.setEnabled(true);

    const context = FakeAudioContext.instances[0]!;
    expect(context.gains[0]!.gain.value).toBeCloseTo(0.8);
    expect(context.gains[1]!.gain.value).toBe(1);
    expect(context.gains[2]!.gain.value).toBe(0);
    expect(audio.isEnabled).toBe(true);
  });
});

describe('VfxSystem enabled state', () => {
  const defs: VfxDef[] = [
    {
      id: 'vfx.test',
      nameKey: 'vfx.test',
      durationMs: 1000,
      shape: 'circle',
      color: '#ffffff',
      accent: '#ff0000',
    },
  ];

  it('clears effects and prevents spawning while disabled', () => {
    const vfx = new VfxSystem(defs);
    vfx.spawn('vfx.test', 10, 20);
    expect(vfx.count).toBe(1);

    vfx.setEnabled(false);
    expect(vfx.isEnabled).toBe(false);
    expect(vfx.count).toBe(0);

    vfx.spawn('vfx.test', 30, 40);
    vfx.update(2);
    expect(vfx.count).toBe(0);
  });

  it('restores normal spawning after being enabled again', () => {
    const vfx = new VfxSystem(defs);
    vfx.setEnabled(false);
    vfx.setEnabled(true);
    vfx.spawn('vfx.test', 10, 20);

    expect(vfx.isEnabled).toBe(true);
    expect(vfx.count).toBe(1);
    vfx.update(1);
    expect(vfx.count).toBe(0);
  });
});
