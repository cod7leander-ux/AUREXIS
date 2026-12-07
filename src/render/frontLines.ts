/**
 * Political control borders and live front lines.
 *
 * The strategic reference view distinguishes two very different kinds of line:
 * a quiet political border between two states at peace, and a hot front line
 * where a contested or hostile region meets its neighbour. The renderer only
 * tinted region fills, so a peaceful border and an active front looked the
 * same at every zoom level.
 *
 * This module derives both line sets from data the campaign already owns (the
 * region controller grid plus diplomatic status). It is pure: no canvas, no
 * DOM, no simulation mutation, so it is unit tested on node and can be reused
 * by the minimap or the country-selection preview.
 *
 * Presentation only. Nothing here affects movement, combat, supply or saves.
 */
import type { GameDatabase } from '../data/database';
import { isAtWar, type GameState } from '../world/state';

/** One grid-edge piece of border, in world kilometres. */
export interface FrontSegment {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  /** Controller on each side of the edge. */
  a: string;
  b: string;
  /** Map cells on each side, used for fog visibility lookups. */
  cellA: number;
  cellB: number;
  /** True when the two controllers are at war: this is a live front line. */
  hostile: boolean;
  /** True when either side's region is currently contested. */
  contested: boolean;
}

/**
 * Upper bound on drawn segments. The full world border set is well under this
 * on the shipped map; the cap only protects phones from a pathological save.
 */
export const FRONT_SEGMENT_CAP = 6000;

/** Controller country id per map cell, or null for unclaimed water/ice. */
export function buildControllerGrid(db: GameDatabase, state: GameState): Array<string | null> {
  const grid = new Array<string | null>(db.map.cellCount).fill(null);
  for (let ri = 0; ri < db.regionOrder.length; ri++) {
    const regionId = db.regionOrder[ri]!;
    const region = state.regions[regionId];
    if (!region) continue;
    for (const cell of db.regionCells[ri] ?? []) grid[cell] = region.controllerId;
  }
  return grid;
}

/** Contested flag per map cell, mirroring {@link buildControllerGrid}. */
export function buildContestedGrid(db: GameDatabase, state: GameState): Uint8Array {
  const grid = new Uint8Array(db.map.cellCount);
  for (let ri = 0; ri < db.regionOrder.length; ri++) {
    const regionId = db.regionOrder[ri]!;
    const region = state.regions[regionId];
    if (!region || !region.contested) continue;
    for (const cell of db.regionCells[ri] ?? []) grid[cell] = 1;
  }
  return grid;
}

/**
 * Build every border edge for the current control map.
 *
 * Hostile segments are returned first so truncating at the cap always keeps
 * the militarily relevant lines.
 */
export function buildFrontLines(
  db: GameDatabase,
  state: GameState,
  cap: number = FRONT_SEGMENT_CAP,
): FrontSegment[] {
  const owner = buildControllerGrid(db, state);
  const contested = buildContestedGrid(db, state);
  const { cols, rows, cellWidthKm, cellHeightKm } = db.map.grid;
  const hostile: FrontSegment[] = [];
  const quiet: FrontSegment[] = [];
  const warCache = new Map<string, boolean>();

  const atWar = (a: string, b: string): boolean => {
    const key = a < b ? `${a}|${b}` : `${b}|${a}`;
    let known = warCache.get(key);
    if (known === undefined) {
      known = isAtWar(state, a, b);
      warCache.set(key, known);
    }
    return known;
  };

  const push = (segment: FrontSegment): void => {
    if (segment.hostile) hostile.push(segment);
    else quiet.push(segment);
  };

  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      const cell = row * cols + col;
      const a = owner[cell];
      if (!a) continue;

      // East neighbour, wrapping at the anti-meridian so the border never
      // breaks at the map seam.
      const eastCell = row * cols + ((col + 1) % cols);
      const east = owner[eastCell];
      if (east && east !== a) {
        const x = (col + 1) * cellWidthKm;
        push({
          x1: x,
          y1: row * cellHeightKm,
          x2: x,
          y2: (row + 1) * cellHeightKm,
          a,
          b: east,
          cellA: cell,
          cellB: eastCell,
          hostile: atWar(a, east),
          contested: contested[cell] === 1 || contested[eastCell] === 1,
        });
      }

      if (row + 1 < rows) {
        const southCell = (row + 1) * cols + col;
        const south = owner[southCell];
        if (south && south !== a) {
          const y = (row + 1) * cellHeightKm;
          push({
            x1: col * cellWidthKm,
            y1: y,
            x2: (col + 1) * cellWidthKm,
            y2: y,
            a,
            b: south,
            cellA: cell,
            cellB: southCell,
            hostile: atWar(a, south),
            contested: contested[cell] === 1 || contested[southCell] === 1,
          });
        }
      }
    }
  }

  const out = hostile.concat(quiet);
  return out.length > cap ? out.slice(0, cap) : out;
}

/**
 * Cheap change key for the control map and diplomacy status. The overlay
 * rebuilds its cached segments only when this changes, never per frame.
 */
export function frontLineSignature(state: GameState): string {
  const regionIds = Object.keys(state.regions).sort();
  let signature = 'r:';
  for (const id of regionIds) {
    const region = state.regions[id]!;
    signature += `${region.controllerId}${region.contested ? '!' : ''},`;
  }

  // War/peace changes can turn an existing quiet border into an active front
  // line without any region changing controller, so relation status belongs in
  // the cache key too. Opinion changes do not affect the overlay.
  signature += '|d:';
  for (const key of Object.keys(state.relations).sort()) {
    signature += `${key}=${state.relations[key]!.status},`;
  }
  return signature;
}
