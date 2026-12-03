import type { Domain } from '../data/schema';
import { indexToGrid } from '../geo/coords';
import type { WorldMap } from '../world/worldMap';

/**
 * A* over the world grid with domain passability and terrain/road costs.
 *
 * Deterministic (stable tie-breaking by cell index) and bounded by an expansion
 * limit so a mis-click can never stall a mobile frame.
 */
interface HeapNode {
  cell: number;
  f: number;
}

class MinHeap {
  private items: HeapNode[] = [];

  push(node: HeapNode): void {
    const items = this.items;
    items.push(node);
    let i = items.length - 1;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (items[parent]!.f <= items[i]!.f) break;
      [items[parent], items[i]] = [items[i]!, items[parent]!];
      i = parent;
    }
  }

  pop(): HeapNode | undefined {
    const items = this.items;
    if (items.length === 0) return undefined;
    const top = items[0];
    const last = items.pop()!;
    if (items.length > 0) {
      items[0] = last;
      let i = 0;
      for (;;) {
        const l = i * 2 + 1;
        const r = l + 1;
        let smallest = i;
        if (l < items.length && items[l]!.f < items[smallest]!.f) smallest = l;
        if (r < items.length && items[r]!.f < items[smallest]!.f) smallest = r;
        if (smallest === i) break;
        [items[smallest], items[i]] = [items[i]!, items[smallest]!];
        i = smallest;
      }
    }
    return top;
  }

  get size(): number {
    return this.items.length;
  }
}

const NEIGHBORS: Array<[number, number, number]> = [
  [1, 0, 1],
  [-1, 0, 1],
  [0, 1, 1],
  [0, -1, 1],
  [1, 1, Math.SQRT2],
  [1, -1, Math.SQRT2],
  [-1, 1, Math.SQRT2],
  [-1, -1, Math.SQRT2],
];

export interface PathOptions {
  maxExpansions?: number;
  /** Air units ignore terrain and fly straight. */
  direct?: boolean;
}

export function findPath(
  map: WorldMap,
  startCell: number,
  goalCell: number,
  domain: Domain,
  options: PathOptions = {},
): number[] {
  if (startCell < 0 || goalCell < 0) return [];
  if (startCell === goalCell) return [];
  if (options.direct || domain === 'air') {
    return map.movementCost('air', goalCell) === Infinity ? [] : [goalCell];
  }
  const maxExpansions = options.maxExpansions ?? 14000;
  if (map.movementCost(domain, goalCell) === Infinity) return [];

  const total = map.cellCount;
  const gScore = new Float64Array(total).fill(Infinity);
  const cameFrom = new Int32Array(total).fill(-1);
  const closed = new Uint8Array(total);
  const open = new MinHeap();
  const goal = indexToGrid(goalCell, map.grid);

  const heuristic = (cell: number): number => {
    const g = indexToGrid(cell, map.grid);
    const dx = Math.abs(g.col - goal.col);
    const dy = Math.abs(g.row - goal.row);
    return (dx + dy) * 0.35;
  };

  gScore[startCell] = 0;
  open.push({ cell: startCell, f: heuristic(startCell) });
  let expansions = 0;

  while (open.size > 0) {
    const current = open.pop()!;
    if (closed[current.cell]) continue;
    closed[current.cell] = 1;
    if (current.cell === goalCell) break;
    if (++expansions > maxExpansions) break;

    const grid = indexToGrid(current.cell, map.grid);
    for (const [dx, dy, mult] of NEIGHBORS) {
      const col = grid.col + dx;
      const row = grid.row + dy;
      if (col < 0 || row < 0 || col >= map.grid.cols || row >= map.grid.rows) continue;
      const next = row * map.grid.cols + col;
      if (closed[next]) continue;
      const costBase = map.movementCost(domain, next);
      if (!Number.isFinite(costBase)) continue;
      const road = domain === 'land' ? map.roadMultiplierAtCell(next) : 1;
      const step = costBase * mult / road;
      const tentative = gScore[current.cell]! + step;
      if (tentative < gScore[next]!) {
        gScore[next] = tentative;
        cameFrom[next] = current.cell;
        open.push({ cell: next, f: tentative + heuristic(next) });
      }
    }
  }

  if (cameFrom[goalCell] === -1) return [];
  const path: number[] = [];
  let cursor = goalCell;
  while (cursor !== startCell && cursor >= 0) {
    path.push(cursor);
    cursor = cameFrom[cursor]!;
  }
  if (cursor !== startCell) return [];
  path.reverse();
  return path;
}

/** Straight-line path helper used by AI for air missions. */
export function directPath(map: WorldMap, startCell: number, goalCell: number): number[] {
  return findPath(map, startCell, goalCell, 'air');
}
