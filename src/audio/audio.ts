import type { GameContext } from '../sim/context';
import type { AssetManager } from '../assets/assetRegistry';
import { createLogger } from '../core/log';

const log = createLogger('audio');
const MASTER_VOLUME = 0.8;

/**
 * Audio system. Gameplay emits logical audio events (`audio.weapon.cannon`);
 * this module maps them to registered assets. Missing audio is silent, never
 * fatal (Phase 1 ships no final sounds).
 */
export class AudioSystem {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private musicGain: GainNode | null = null;
  private sfxGain: GainNode | null = null;
  private buffers = new Map<string, AudioBuffer>();
  private assetManager: AssetManager;
  private enabled = true;
  private musicPlaying: string | null = null;
  private currentMusicSource: AudioBufferSourceNode | null = null;
  /** Music beds are streamed (never fully decoded) to keep mobile memory low. */
  private musicElement: HTMLAudioElement | null = null;
  private musicVolume = 0.35;
  private sfxVolume = 0.9;
  private lastPlayed = new Map<string, number>();
  private unsub: Array<() => void> = [];

  constructor(assetManager: AssetManager) {
    this.assetManager = assetManager;
  }

  /** Lazily create the AudioContext after a user gesture (browser policy). */
  init(): void {
    if (this.ctx || typeof window === 'undefined') return;
    const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) {
      log.info('WebAudio unavailable; running silent');
      return;
    }
    this.ctx = new Ctor();
    this.master = this.ctx.createGain();
    this.master.gain.value = this.enabled ? MASTER_VOLUME : 0;
    this.master.connect(this.ctx.destination);
    this.musicGain = this.ctx.createGain();
    this.musicGain.gain.value = this.musicVolume;
    this.musicGain.connect(this.master);
    this.sfxGain = this.ctx.createGain();
    this.sfxGain.gain.value = this.sfxVolume;
    this.sfxGain.connect(this.master);
  }

  attach(ctx: GameContext): void {
    this.detach();
    this.unsub.push(ctx.events.on('audio:play', (e) => this.play(e.eventId, e.volume ?? 1)));
    this.unsub.push(
      ctx.events.on('unit:destroyed', () => this.play('audio.weapon.bomb', 0.5)),
    );
    this.unsub.push(
      ctx.events.on('production:complete', () => this.play('audio.ui.confirm', 0.6)),
    );
    this.unsub.push(ctx.events.on('ui:notify', () => this.play('audio.ui.alarm', 0.4)));
  }

  detach(): void {
    for (const off of this.unsub) off();
    this.unsub = [];
  }

  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    if (this.master) this.master.gain.value = enabled ? MASTER_VOLUME : 0;
    if (this.musicElement) this.musicElement.muted = !enabled;
  }

  get isEnabled(): boolean {
    return this.enabled;
  }

  setMusicVolume(v: number): void {
    this.musicVolume = Math.max(0, Math.min(1, v));
    if (this.musicGain) this.musicGain.gain.value = this.musicVolume;
    if (this.musicElement) this.musicElement.volume = this.musicVolume;
  }

  setSfxVolume(v: number): void {
    this.sfxVolume = Math.max(0, Math.min(1, v));
    if (this.sfxGain) this.sfxGain.gain.value = this.sfxVolume;
  }

  async play(eventId: string, volume = 1): Promise<void> {
    if (!this.enabled) return;
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    const last = this.lastPlayed.get(eventId) ?? -1;
    if (now - last < 0.04) return; // cheap throttling of stacked sounds
    this.lastPlayed.set(eventId, now);
    const buffer = await this.getBuffer(eventId);
    if (!buffer || !this.sfxGain) return;
    const src = this.ctx.createBufferSource();
    src.buffer = buffer;
    const gain = this.ctx.createGain();
    gain.gain.value = volume;
    src.connect(gain).connect(this.sfxGain);
    src.start();
  }

  async playMusic(eventId: string): Promise<void> {
    if (!this.ctx || !this.musicGain) return;
    if (this.musicPlaying === eventId && this.musicElement) return;
    const def = this.assetManager.get(`asset.${eventId}`);
    if (!def?.path || typeof Audio === 'undefined') return;
    this.stopMusic();
    const el = new Audio(this.assetManager.url(def.path));
    el.loop = true;
    el.volume = this.musicVolume;
    el.muted = !this.enabled;
    el.preload = 'auto';
    this.musicElement = el;
    this.musicPlaying = eventId;
    try {
      await el.play();
    } catch (err) {
      log.warn(`music autoplay blocked: ${(err as Error).message}`);
    }
  }

  stopMusic(): void {
    try {
      this.currentMusicSource?.stop();
    } catch {
      // already stopped
    }
    this.currentMusicSource = null;
    if (this.musicElement) {
      this.musicElement.pause();
      this.musicElement.src = '';
      this.musicElement = null;
    }
    // Music never uses decoded buffers; drop any legacy entries.
    for (const key of [...this.buffers.keys()]) {
      if (key.startsWith('music.') || key.startsWith('ambient.')) this.buffers.delete(key);
    }
    this.musicPlaying = null;
  }

  private async getBuffer(eventId: string): Promise<AudioBuffer | null> {
    if (!this.ctx) return null;
    const cached = this.buffers.get(eventId);
    if (cached) return cached;
    const assetId = `asset.${eventId}`;
    const def = this.assetManager.get(assetId);
    if (!def?.path) return null;
    try {
      const res = await fetch(this.assetManager.url(def.path));
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.arrayBuffer();
      const buffer = await this.ctx.decodeAudioData(data);
      this.buffers.set(eventId, buffer);
      return buffer;
    } catch (err) {
      log.warn(`failed to decode ${def.path}: ${(err as Error).message}`);
      return null;
    }
  }

  dispose(): void {
    this.detach();
    this.stopMusic();
    void this.ctx?.close();
    this.ctx = null;
  }
}
