import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { loadSettings, saveSettings, DEFAULT_SETTINGS } from '../src/ui/settingsScreen';

class MemoryStorage {
  private values = new Map<string, string>();

  getItem(key: string): string | null {
    return this.values.get(key) ?? null;
  }

  setItem(key: string, value: string): void {
    this.values.set(key, value);
  }
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('Stage 2 settings architecture', () => {
  it('returns the actual GameShell from bootstrap and injects it in main', () => {
    const app = readFileSync(new URL('../src/app.ts', import.meta.url), 'utf8');
    const main = readFileSync(new URL('../src/main.ts', import.meta.url), 'utf8');

    expect(app).toContain('export async function bootstrap(root: HTMLElement): Promise<GameShell>');
    expect(app).toContain('const shell: GameShell = {');
    expect(app).toContain('return shell;');
    expect(main).toContain('.then((shell) => {');
    expect(main).toContain('installConfigScreens(root, shell);');
  });

  it('injects GameShell directly into config screens without global lookup or polling', () => {
    const integration = readFileSync(new URL('../src/ui/configScreensIntegration.ts', import.meta.url), 'utf8');

    expect(integration).toContain('installConfigScreens(host: HTMLElement, shell: GameShell)');
    expect(integration).not.toContain('window.aurexis');
    expect(integration).not.toContain('applyWhenReady');
    expect(integration).not.toContain('setTimeout(applyWhenReady');
  });

  it('keeps manual quality authoritative and preserves VFX state through quality changes', () => {
    const app = readFileSync(new URL('../src/app.ts', import.meta.url), 'utf8');

    expect(app).toContain("let qualityMode: 'auto' | 'manual' = 'auto';");
    expect(app).toContain("if (qualityMode === 'manual')");
    expect(app).toContain('renderer.setQuality(manualTier);');
    expect(app).toContain('vfx.setEnabled(effectsEnabled);');
    expect(app).toContain('setEffectsEnabled(on)');
  });

  it('does not expose unsupported fake settings', () => {
    const settings = readFileSync(new URL('../src/ui/settingsScreen.ts', import.meta.url), 'utf8');

    expect(settings).not.toContain('settings.shadows');
    expect(settings).not.toContain('settings.resolution');
    expect(settings).not.toContain('settings.edgeScroll');
    expect(settings).not.toContain('settings.confirmOrders');
    expect(settings).not.toContain('settings.autosave');
    expect(settings).not.toContain('settings.pauseOnFocusLoss');
    expect(settings).not.toContain('settings.tutorialHints');
  });
});

describe('settings persistence and migration', () => {
  it('persists real runtime settings including Auto quality and VFX', () => {
    vi.stubGlobal('localStorage', new MemoryStorage());
    const next = {
      ...DEFAULT_SETTINGS,
      quality: 'auto' as const,
      effects: false,
      sfxVolume: 0.23,
      inputMode: 'order' as const,
    };

    saveSettings(next);

    expect(loadSettings()).toEqual(next);
  });

  it('migrates the old unsupported ultra preset to real High quality', () => {
    const storage = new MemoryStorage();
    storage.setItem('aurexis.settings', JSON.stringify({ visual: 'ultra', effects: false }));
    vi.stubGlobal('localStorage', storage);

    const migrated = loadSettings();

    expect(migrated.quality).toBe('high');
    expect(migrated.effects).toBe(false);
    expect(migrated.masterAudio).toBe(true);
  });
});
