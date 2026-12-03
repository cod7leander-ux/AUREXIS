import type { GameState } from '../world/state';
import { STATE_VERSION } from '../world/state';
import { createLogger } from '../core/log';

const log = createLogger('save');

export const SAVE_FORMAT_VERSION = 1;

export interface SerializedSave {
  format: number;
  savedAt: number;
  contentVersion: string;
  playerCountryId: string;
  /** GameState with typed arrays encoded as base64. */
  state: unknown;
  /** Camera + selection for convenience (UI-only, optional). */
  view?: { centerX: number; centerY: number; zoom: number };
  meta?: { day: number; date: string; countries: number; units: number };
}

type EncodedFog = Omit<GameState['fog'], 'visibility'> & { visibility: string };

export function encodeBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  if (typeof btoa === 'function') return btoa(binary);
  return Buffer.from(bytes).toString('base64');
}

export function decodeBase64(text: string): Uint8Array {
  if (typeof atob === 'function') {
    const binary = atob(text);
    const out = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
    return out;
  }
  return new Uint8Array(Buffer.from(text, 'base64'));
}

export function serializeState(state: GameState, meta?: SerializedSave['meta'], view?: SerializedSave['view']): SerializedSave {
  const fog: EncodedFog = {
    ...state.fog,
    visibility: encodeBase64(state.fog.visibility),
  };
  return {
    format: SAVE_FORMAT_VERSION,
    savedAt: Date.now(),
    contentVersion: `state-${STATE_VERSION}`,
    playerCountryId: state.playerCountryId,
    state: { ...state, fog },
    view,
    meta,
  };
}

export interface LoadResult {
  state: GameState;
  view?: SerializedSave['view'];
  warnings: string[];
}

/** Parse, migrate and validate a save payload. */
export function deserializeSave(payload: unknown): LoadResult {
  const warnings: string[] = [];
  if (!payload || typeof payload !== 'object') throw new Error('save: payload is not an object');
  const save = migrate(payload as Record<string, unknown>, warnings);
  const state = save.state as Record<string, unknown> | undefined;
  if (!state) throw new Error('save: missing state');
  if (typeof state.version !== 'number') throw new Error('save: state has no version');
  const fog = state.fog as (Omit<GameState['fog'], 'visibility'> & { visibility: unknown }) | undefined;
  if (!fog) throw new Error('save: missing fog state');
  if (typeof fog.visibility === 'string') {
    fog.visibility = decodeBase64(fog.visibility);
  } else if (Array.isArray(fog.visibility)) {
    fog.visibility = new Uint8Array(fog.visibility as number[]);
  } else if (!(fog.visibility instanceof Uint8Array)) {
    throw new Error('save: invalid fog visibility');
  }
  const gameState = state as unknown as GameState;
  if (gameState.version > STATE_VERSION) {
    warnings.push(`save version ${gameState.version} is newer than supported ${STATE_VERSION}`);
  }
  if (!gameState.countries || !gameState.units || !gameState.regions) {
    throw new Error('save: incomplete game state');
  }
  return { state: gameState, view: save.view, warnings };
}

type MigrationFn = (data: Record<string, unknown>, warnings: string[]) => Record<string, unknown>;

/** Future save migrations plug in here; version bumps are explicit. */
const MIGRATIONS: Record<number, MigrationFn> = {
  // 0 -> 1: no shipped format 0 saves yet; placeholder demonstrates the path.
};

function migrate(data: Record<string, unknown>, warnings: string[]): SerializedSave {
  let doc = data;
  let format = typeof doc.format === 'number' ? doc.format : 0;
  if (format > SAVE_FORMAT_VERSION) warnings.push(`save format ${format} is newer than ${SAVE_FORMAT_VERSION}`);
  let guard = 0;
  while (format < SAVE_FORMAT_VERSION && guard++ < 20) {
    const fn = MIGRATIONS[format];
    if (!fn) {
      if (format === 0) {
        // Legacy minimal shape: accept it as format 1.
        doc = { ...doc, format: 1 };
        format = 1;
        warnings.push('migrated legacy save (format 0)');
        continue;
      }
      throw new Error(`save: no migration from format ${format}`);
    }
    doc = fn(doc, warnings);
    format = typeof doc.format === 'number' ? doc.format : format + 1;
  }
  return doc as unknown as SerializedSave;
}

// ---- Storage ----

const PREFIX = 'aurexis.save.';

export function saveToStorage(slot: string, save: SerializedSave): void {
  const raw = JSON.stringify(save);
  try {
    localStorage.setItem(PREFIX + slot, raw);
    log.info(`saved ${slot} (${(raw.length / 1024).toFixed(1)} KB)`);
  } catch (err) {
    throw new Error(`save: storage write failed (${(err as Error).message})`);
  }
}

export function loadFromStorage(slot: string): LoadResult {
  const raw = localStorage.getItem(PREFIX + slot);
  if (!raw) throw new Error(`save: no save in slot "${slot}"`);
  const parsed = JSON.parse(raw) as unknown;
  return deserializeSave(parsed);
}

export function listSaves(): Array<{ slot: string; savedAt: number; meta?: SerializedSave['meta'] }> {
  const out: Array<{ slot: string; savedAt: number; meta?: SerializedSave['meta'] }> = [];
  if (typeof localStorage === 'undefined') return out;
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i);
    if (!key?.startsWith(PREFIX)) continue;
    try {
      const doc = JSON.parse(localStorage.getItem(key) ?? '{}') as SerializedSave;
      out.push({ slot: key.slice(PREFIX.length), savedAt: doc.savedAt, meta: doc.meta });
    } catch {
      // Ignore corrupt entries.
    }
  }
  return out.sort((a, b) => b.savedAt - a.savedAt);
}

export function deleteSave(slot: string): void {
  localStorage.removeItem(PREFIX + slot);
}

export function exportSaveText(save: SerializedSave): string {
  return JSON.stringify(save);
}

export function importSaveText(text: string): LoadResult {
  return deserializeSave(JSON.parse(text));
}
