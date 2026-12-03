import {
  cellCenterWorld,
  gridIndex,
  makeGridGeometry,
  worldToGrid,
  type GridGeometry,
  type WorldPoint,
} from '../geo/coords';
import type { TerrainDef } from '../data/schema';
import type { Registry } from '../core/registry';

/**
 * Runtime view of the world grid. Owns no gameplay state (ownership lives in
 * RegionState); only static geography. Everything is typed-array backed so a
 * 240x120 (or much larger Phase 2) world stays compact.
 */
export class WorldMap {
  readonly grid: GridGeometry;
  readonly terrainGrid: Uint8Array;
  readonly regionIndexGrid: Int16Array;
  /** Movement multiplier from road/rail proximity; 1 = no infrastructure. */
  readonly roadFactor: Float32Array;
  readonly terrainDefs: TerrainDef[];
  private readonly terrainByIndex: TerrainDef[];
  private readonly regionIds: string[];
  private readonly regionIndexById: Map<string, number>;

  constructor(
    cols: number,
    rows: number,
    terrainByCode: Map<string, number>,
    symbols: Record<string, string>,
    terrainRows: string[],
    regionIds: string[],
    regionIndexGrid: Int16Array,
    roadFactor: Float32Array,
    terrainRegistry: Registry<TerrainDef>,
  ) {
    this.grid = makeGridGeometry(cols, rows);
    this.terrainDefs = terrainRegistry.all();
    this.terrainByIndex = this.terrainDefs;
    this.regionIds = regionIds;
    this.regionIndexById = new Map(regionIds.map((id, i) => [id, i]));
    this.terrainGrid = new Uint8Array(cols * rows);
    this.regionIndexGrid = regionIndexGrid;
    this.roadFactor = roadFactor;

    const symbolToIndex = new Map<string, number>();
    for (const [code, symbol] of Object.entries(symbols)) {
      const idx = terrainByCode.get(code);
      if (idx !== undefined) symbolToIndex.set(symbol, idx);
    }
    const oceanIndex = terrainByCode.get('ocean') ?? 0;

    for (let row = 0; row < rows; row++) {
      const line = terrainRows[row] ?? '';
      for (let col = 0; col < cols; col++) {
        const symbol = line[col] ?? '~';
        this.terrainGrid[row * cols + col] = symbolToIndex.get(symbol) ?? oceanIndex;
      }
    }
  }

  get cols(): number {
    return this.grid.cols;
  }

  get rows(): number {
    return this.grid.rows;
  }

  get cellCount(): number {
    return this.grid.cols * this.grid.rows;
  }

  /** Region ids in registry order (index == regionIndexGrid value). */
  get regionOrder(): string[] {
    return this.regionIds;
  }

  terrainIndexAtCell(cell: number): number {
    return this.terrainGrid[cell] ?? 0;
  }

  terrainAtCell(cell: number): TerrainDef {
    return this.terrainByIndex[this.terrainGrid[cell] ?? 0]!;
  }

  terrainAtWorld(p: WorldPoint): TerrainDef {
    const gp = worldToGrid(p, this.grid);
    return this.terrainAtCell(gridIndex(gp.col, gp.row, this.grid));
  }

  isLandCell(cell: number): boolean {
    return cell >= 0 && this.terrainAtCell(cell).passableLand;
  }

  isWaterCell(cell: number): boolean {
    return cell >= 0 && this.terrainAtCell(cell).passableSea;
  }

  /** Movement cost multiplier of a cell for a domain; Infinity = impassable. */
  movementCost(domain: 'land' | 'air' | 'sea', cell: number): number {
    if (cell < 0) return Infinity;
    const t = this.terrainAtCell(cell);
    if (domain === 'air') return 1;
    if (domain === 'sea') return t.passableSea ? t.moveCost : Infinity;
    if (!t.passableLand) return Infinity;
    return t.moveCost;
  }

  roadMultiplierAtCell(cell: number): number {
    return this.roadFactor[cell] ?? 1;
  }

  regionIndexAtCell(cell: number): number {
    return cell < 0 ? -1 : (this.regionIndexGrid[cell] ?? -1);
  }

  regionIdAtCell(cell: number): string | null {
    const idx = this.regionIndexAtCell(cell);
    return idx >= 0 ? this.regionIds[idx] ?? null : null;
  }

  regionIndexById_(id: string): number {
    return this.regionIndexById.get(id) ?? -1;
  }

  cellCenter(cell: number): WorldPoint {
    return cellCenterWorld(cell, this.grid);
  }

  cellIndexOfWorld(p: WorldPoint): number {
    const gp = worldToGrid(p, this.grid);
    return gridIndex(gp.col, gp.row, this.grid);
  }

  /** Nearest water cell to a world position (for naval deployment). */
  nearestWaterCell(p: WorldPoint, maxRadius = 6): number {
    const start = worldToGrid(p, this.grid);
    const maxR = Math.max(1, Math.floor(maxRadius));
    for (let r = 0; r <= maxR; r++) {
      for (let dy = -r; dy <= r; dy++) {
        for (let dx = -r; dx <= r; dx++) {
          if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
          const cell = gridIndex(start.col + dx, start.row + dy, this.grid);
          if (cell >= 0 && this.isWaterCell(cell)) return cell;
        }
      }
    }
    return -1;
  }

  /** Nearest land cell to a world position (for ground/air deployment). */
  nearestLandCell(p: WorldPoint, maxRadius = 6): number {
    const start = worldToGrid(p, this.grid);
    const maxR = Math.max(1, Math.floor(maxRadius));
    for (let r = 0; r <= maxR; r++) {
      for (let dy = -r; dy <= r; dy++) {
        for (let dx = -r; dx <= r; dx++) {
          if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
          const cell = gridIndex(start.col + dx, start.row + dy, this.grid);
          if (cell >= 0 && this.isLandCell(cell)) return cell;
        }
      }
    }
    return -1;
  }
}
