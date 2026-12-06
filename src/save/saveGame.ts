import type { GameState, RelationState, RelationStatus } from '../world/state';
import { STATE_VERSION } from '../world/state';
import { createLogger } from '../core/log';

const log = createLogger('save');

export const SAVE_FORMAT_VERSION = 2;
export const AUTOSAVE_SLOT = 'autosave';
export const QUICK_SLOT = 'quick';
export const MANUAL_SLOTS = ['1', '2', '3'] as const;

export interface SaveMeta {
  day: number;
  date: string;
  countries: number;
  units: number;
  /** Campaign identity, shown in menus. */
  campaign?: string;
  countryId?: string;
  countryNameKey?: string;
  /** Total simulated play time, seconds. */
  playtimeSeconds?: number;
  label?: string;
}

export interface SerializedSave {
  format: number;
  savedAt: number;
  contentVersion: string;
  playerCountryId: string;
  /** GameState with typed arrays encoded as base64. */
  state: unknown;
  /** Camera + selection for convenience (UI-only, optional). */
  view?: { centerX: number; centerY: number; zoom: number };
  meta?: SaveMeta;
}

export interface SaveSlotInfo {
  slot: string;
  savedAt: number;
  meta?: SaveMeta;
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

const RELATION_STATUSES: RelationStatus[] = ['neutral', 'war', 'alliance', 'nap', 'sanctions', 'trade'];

/**
 * Diploma relations cover every country pair (tens of thousands of entries),
 * which made a naive JSON save 1.7 MB - larger than some mobile storage quotas.
 * Store them as one id table plus a flat numeric array instead.
 */
function encodeRelations(relations: Record<string, RelationState>): unknown {
  const ids: string[] = [];
  const lookup = new Map<string, number>();
  const idOf = (id: string): number => {
    const existing = lookup.get(id);
    if (existing !== undefined) return existing;
    const next = ids.length;
    ids.push(id);
    lookup.set(id, next);
    return next;
  };
  const rows: number[] = [];
  for (const [key, relation] of Object.entries(relations)) {
    const sep = key.indexOf('|');
    if (sep < 0) continue;
    const a = idOf(key.slice(0, sep));
    const b = idOf(key.slice(sep + 1));
    rows.push(a, b, Math.round(relation.opinion * 10), RELATION_STATUSES.indexOf(relation.status), relation.sinceDay);
  }
  return { __rel: 1, ids, rows };
}

function decodeRelations(value: unknown): Record<string, RelationState> | null {
  if (!value || typeof value !== 'object') return null;
  const packed = value as { __rel?: number; ids?: unknown; rows?: unknown };
  if (packed.__rel !== 1 || !Array.isArray(packed.ids) || !Array.isArray(packed.rows)) return null;
  const ids = packed.ids as string[];
  const rows = packed.rows as number[];
  const out: Record<string, RelationState> = {};
  for (let i = 0; i + 4 < rows.length; i += 5) {
    const a = ids[rows[i]];
    const b = ids[rows[i + 1]];
    if (a === undefined || b === undefined) continue;
    out[`${a}|${b}`] = {
      opinion: rows[i + 2] / 10,
      status: RELATION_STATUSES[rows[i + 3]] ?? 'neutral',
      sinceDay: rows[i + 4],
    };
  }
  return out;
}

export function serializeState(state: GameState, meta?: SaveMeta, view?: SerializedSave['view']): SerializedSave {
  const fog: EncodedFog = {
    ...state.fog,
    visibility: encodeBase64(state.fog.visibility),
  };
  return {
    format: SAVE_FORMAT_VERSION,
    savedAt: Date.now(),
    contentVersion: `state-${STATE_VERSION}`,
    playerCountryId: state.playerCountryId,
    state: { ...state, fog, relations: encodeRelations(state.relations) },
    view,
    meta,
  };
}

export interface LoadResult {
  state: GameState;
  view?: SerializedSave['view'];
  meta?: SaveMeta;
  warnings: string[];
}

/** Structural validation that never mutates the payload. */
export function validateSavePayload(payload: unknown): string[] {
  const problems: string[] = [];
  if (!payload || typeof payload !== 'object') return ['save payload is not an object'];
  const doc = payload as Record<string, unknown>;
  if (typeof doc.format !== 'number') problems.push('missing format');
  if (typeof doc.savedAt !== 'number') problems.push('missing savedAt');
  const state = doc.state as Record<string, unknown> | undefined;
  if (!state) return [...problems, 'missing state'];
  if (typeof state.version !== 'number') problems.push('state has no version');
  if (!state.countries || typeof state.countries !== 'object') problems.push('state has no countries');
  if (!Array.isArray(state.units)) problems.push('state has no units');
  if (!state.regions || typeof state.regions !== 'object') problems.push('state has no regions');
  if (!state.clock || typeof state.clock !== 'object') problems.push('state has no clock');
  const fog = state.fog as Record<string, unknown> | undefined;
  if (!fog) problems.push('state has no fog');
  else if (typeof fog.visibility !== 'string' && !Array.isArray(fog.visibility) && !(fog.visibility instanceof Uint8Array)) {
    problems.push('invalid fog visibility');
  }
  if (typeof state.playerCountryId !== 'string' || !state.playerCountryId) problems.push('state has no player country');
  return problems;
}

/** Parse, migrate and validate a save payload. */
export function deserializeSave(payload: unknown): LoadResult {
  const warnings: string[] = [];
  const problems = validateSavePayload(payload);
  if (problems.length) throw new Error(`save: ${problems[0]}`);
  const save = migrate(payload as Record<string, unknown>, warnings);
  const state = save.state as Record<string, unknown>;
  const fog = state.fog as Omit<GameState['fog'], 'visibility'> & { visibility: unknown };
  if (typeof fog.visibility === 'string') {
    fog.visibility = decodeBase64(fog.visibility);
  } else if (Array.isArray(fog.visibility)) {
    fog.visibility = new Uint8Array(fog.visibility as number[]);
  } else if (!(fog.visibility instanceof Uint8Array)) {
    throw new Error('save: invalid fog visibility');
  }
  const relations = decodeRelations(state.relations);
  if (relations) state.relations = relations;
  const gameState = state as unknown as GameState;
  if (gameState.version > STATE_VERSION) {
    warnings.push(`save version ${gameState.version} is newer than supported ${STATE_VERSION}`);
  }
  if (!gameState.countries || !gameState.units || !gameState.regions) {
    throw new Error('save: incomplete game state');
  }
  if (!gameState.warehouse || typeof gameState.warehouse !== 'object') {
    gameState.warehouse = {};
    warnings.push('save missing warehouse state; rebuilt on load');
  }
  if (!gameState.commanders || typeof gameState.commanders !== 'object') {
    gameState.commanders = {};
    warnings.push('save missing commander roster; rebuilt on load');
  }
  // The map may have grown since the save; fog and cell indices must fit.
  if (gameState.fog.visibility.length === 0) {
    warnings.push('save has empty fog; rebuilt on load');
  }
  return { state: gameState, view: save.view, meta: save.meta, warnings };
}

type MigrationFn = (data: Record<string, unknown>, warnings: string[]) => Record<string, unknown>;

/** Future save migrations plug in here; version bumps are explicit. */
const MIGRATIONS: Record<number, MigrationFn> = {
  // 1 -> 2: campaign metadata added. State shape is unchanged, so only the
  // header is promoted; older saves keep working with empty metadata.
  1: (data, warnings) => {
    warnings.push('migrated save from format 1');
    return { ...data, format: 2 };
  },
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
        // Legacy minimal shape: accept it as format 1, then migrate onward.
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
//
// Writes are staged: encode -> write to a temp key -> read back and validate ->
// commit to the slot -> keep the previous value as a backup. A crash or quota
// error can therefore never destroy the last valid save.

const PREFIX = 'aurexis.save.';
const TMP = '.tmp';
const BAK = '.bak';

function storageAvailable(): boolean {
  return typeof localStorage !== 'undefined';
}

export function saveToStorage(slot: string, save: SerializedSave): void {
  if (!storageAvailable()) throw new Error('save: storage unavailable');
  const raw = JSON.stringify(save);
  const mainKey = PREFIX + slot;
  const tmpKey = mainKey + TMP;
  const bakKey = mainKey + BAK;
  const isQuotaError = (err: unknown): boolean =>
    err instanceof Error && /quota|exceeded/i.test(err.message + err.name);
  /** Write, freeing stale temp/backup copies once if storage reports quota. */
  const write = (key: string, value: string): void => {
    try {
      localStorage.setItem(key, value);
    } catch (err) {
      if (!isQuotaError(err)) throw err;
      for (const stale of [tmpKey, bakKey]) {
        try {
          localStorage.removeItem(stale);
        } catch {
          // ignore cleanup failure
        }
      }
      localStorage.setItem(key, value);
    }
  };
  try {
    write(tmpKey, raw);
    // Read back before committing: a truncated write must not replace the save.
    const check = localStorage.getItem(tmpKey);
    if (check !== raw) throw new Error('verification failed');
    const previous = localStorage.getItem(mainKey);
    if (previous) {
      try {
        write(bakKey, previous);
      } catch (err) {
        // Losing the backup is acceptable; losing the new save is not.
        log.warn(`save backup skipped: ${(err as Error).message}`);
      }
    }
    write(mainKey, raw);
    localStorage.removeItem(tmpKey);
    log.info(`saved ${slot} (${(raw.length / 1024).toFixed(1)} KB)`);
  } catch (err) {
    try {
      localStorage.removeItem(tmpKey);
    } catch {
      // ignore cleanup failure
    }
    throw new Error(`save: storage write failed (${(err as Error).message})`);
  }
}

export function loadFromStorage(slot: string): LoadResult {
  if (!storageAvailable()) throw new Error('save: storage unavailable');
  const mainKey = PREFIX + slot;
  const candidates = [mainKey, mainKey + BAK];
  let lastError: Error | null = null;
  for (const key of candidates) {
    const raw = localStorage.getItem(key);
    if (!raw) continue;
    try {
      const parsed = JSON.parse(raw) as unknown;
      const result = deserializeSave(parsed);
      if (key !== mainKey) result.warnings.push('recovered from backup save');
      return result;
    } catch (err) {
      lastError = err as Error;
      log.warn(`save ${slot} at ${key} is corrupt: ${(err as Error).message}`);
    }
  }
  if (lastError) throw new Error(`save: slot "${slot}" is corrupt (${lastError.message})`);
  throw new Error(`save: no save in slot "${slot}"`);
}

export function readSaveMeta(slot: string): SaveSlotInfo | null {
  if (!storageAvailable()) return null;
  try {
    const raw = localStorage.getItem(PREFIX + slot);
    if (!raw) return null;
    const doc = JSON.parse(raw) as SerializedSave;
    if (!doc || typeof doc.savedAt !== 'number') return null;
    return { slot, savedAt: doc.savedAt, meta: doc.meta };
  } catch {
    return null;
  }
}

export type SaveSlotState = 'empty' | 'ok' | 'corrupt';

export interface SaveSlotStatus {
  slot: string;
  state: SaveSlotState;
  savedAt?: number;
  meta?: SaveMeta;
  reason?: string;
  /** The main copy was unreadable and a valid backup exists. */
  recovered?: boolean;
}

/**
 * Classify a slot before the player taps Load: empty, valid, or corrupt.
 *
 * The old load dialog only called readSaveMeta(), which returns null for both
 * an empty slot and a damaged one, so a corrupt save looked empty (Load was
 * disabled with no explanation) and the failure only surfaced on tap. This
 * inspects the payload and the backup copy without decoding the whole state.
 */
export function readSaveStatus(slot: string): SaveSlotStatus {
  if (!storageAvailable()) return { slot, state: 'empty' };
  let firstProblem: string | null = null;
  for (const [index, key] of [PREFIX + slot, PREFIX + slot + BAK].entries()) {
    const raw = localStorage.getItem(key);
    if (!raw) continue;
    try {
      const doc = JSON.parse(raw) as SerializedSave;
      const problems = validateSavePayload(doc);
      if (problems.length) {
        firstProblem = firstProblem ?? problems[0]!;
        continue;
      }
      return {
        slot,
        state: 'ok',
        savedAt: doc.savedAt,
        meta: doc.meta,
        recovered: index > 0,
      };
    } catch (err) {
      firstProblem = firstProblem ?? (err as Error).message;
    }
  }
  if (firstProblem) return { slot, state: 'corrupt', reason: firstProblem };
  return { slot, state: 'empty' };
}

export function listSaves(): SaveSlotInfo[] {
  const out: SaveSlotInfo[] = [];
  if (!storageAvailable()) return out;
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i);
    if (!key?.startsWith(PREFIX)) continue;
    if (key.endsWith(TMP) || key.endsWith(BAK)) continue;
    const info = readSaveMeta(key.slice(PREFIX.length));
    if (info) out.push(info);
  }
  return out.sort((a, b) => b.savedAt - a.savedAt);
}

/** Most recent valid save across all slots (autosave included). */
export function latestSave(): SaveSlotInfo | null {
  return listSaves()[0] ?? null;
}

export function hasSave(): boolean {
  return latestSave() !== null;
}

export function deleteSave(slot: string): void {
  if (!storageAvailable()) return;
  localStorage.removeItem(PREFIX + slot);
  localStorage.removeItem(PREFIX + slot + BAK);
  localStorage.removeItem(PREFIX + slot + TMP);
}

export function exportSaveText(save: SerializedSave): string {
  return JSON.stringify(save);
}

export function importSaveText(text: string): LoadResult {
  return deserializeSave(JSON.parse(text));
}

export function formatPlaytime(seconds: number | undefined): string {
  const total = Math.max(0, Math.round(seconds ?? 0));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  return h > 0 ? `${h} ${'h'} ${m}${'m'}` : `${m}${'m'}`;
}
