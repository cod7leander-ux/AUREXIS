/**
 * Coordinate systems.
 *
 *  lat/lon (degrees)
 *      -> world position (kilometres, equirectangular plate carrée)
 *      -> map position    (grid cell / tile coordinates)
 *      -> screen position (camera transform, device pixels)
 *
 * World units are kilometres, kept in float64, and are always transformed
 * relative to the camera origin before rasterisation so that large-map
 * precision never degrades (no giant translated canvases).
 */
export interface LatLon {
  lat: number;
  lon: number;
}

export interface WorldPoint {
  x: number; // km, east
  y: number; // km, south
}

export interface GridPoint {
  col: number;
  row: number;
}

export interface ScreenPoint {
  x: number;
  y: number;
}

/** Equatorial circumference used as world width. */
export const WORLD_WIDTH_KM = 40075.016686;
export const WORLD_HEIGHT_KM = WORLD_WIDTH_KM / 2;

export const EARTH_RADIUS_KM = 6371.0088;

export function latLonToWorld(ll: LatLon, out?: WorldPoint): WorldPoint {
  const p = out ?? { x: 0, y: 0 };
  p.x = ((ll.lon + 180) / 360) * WORLD_WIDTH_KM;
  p.y = ((90 - ll.lat) / 180) * WORLD_HEIGHT_KM;
  return p;
}

export function worldToLatLon(p: WorldPoint): LatLon {
  return {
    lat: 90 - (p.y / WORLD_HEIGHT_KM) * 180,
    lon: (p.x / WORLD_WIDTH_KM) * 360 - 180,
  };
}

export const wrapWorldX = (x: number): number => ((x % WORLD_WIDTH_KM) + WORLD_WIDTH_KM) % WORLD_WIDTH_KM;
export const clampWorldY = (y: number): number => (y < 0 ? 0 : y > WORLD_HEIGHT_KM ? WORLD_HEIGHT_KM : y);

/** Great-circle distance in km (for range checks that must be geographically sane). */
export function haversineKm(a: LatLon, b: LatLon): number {
  const toRad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * toRad;
  const dLon = (b.lon - a.lon) * toRad;
  const s =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(a.lat * toRad) * Math.cos(b.lat * toRad) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(s)));
}

/** Grid geometry shared by the map, pathfinding and fog of war. */
export interface GridGeometry {
  cols: number;
  rows: number;
  cellWidthKm: number;
  cellHeightKm: number;
}

export function makeGridGeometry(cols: number, rows: number): GridGeometry {
  return {
    cols,
    rows,
    cellWidthKm: WORLD_WIDTH_KM / cols,
    cellHeightKm: WORLD_HEIGHT_KM / rows,
  };
}

export function worldToGrid(p: WorldPoint, g: GridGeometry, out?: GridPoint): GridPoint {
  const gp = out ?? { col: 0, row: 0 };
  gp.col = clampInt(Math.floor(p.x / g.cellWidthKm), 0, g.cols - 1);
  gp.row = clampInt(Math.floor(p.y / g.cellHeightKm), 0, g.rows - 1);
  return gp;
}

export function gridToWorld(col: number, row: number, g: GridGeometry): WorldPoint {
  return {
    x: (col + 0.5) * g.cellWidthKm,
    y: (row + 0.5) * g.cellHeightKm,
  };
}

export function gridIndex(col: number, row: number, g: GridGeometry): number {
  if (col < 0 || row < 0 || col >= g.cols || row >= g.rows) return -1;
  return row * g.cols + col;
}

export function indexToGrid(index: number, g: GridGeometry): GridPoint {
  return { col: index % g.cols, row: Math.floor(index / g.cols) };
}

export function cellCenterWorld(index: number, g: GridGeometry): WorldPoint {
  return gridToWorld(index % g.cols, Math.floor(index / g.cols), g);
}

export function worldToCellIndex(p: WorldPoint, g: GridGeometry): number {
  const gp = worldToGrid(p, g);
  return gridIndex(gp.col, gp.row, g);
}

export function clampInt(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

export function clampLatLon(ll: LatLon): LatLon {
  return {
    lat: clampInt(ll.lat, -89.9, 89.9),
    lon: ((ll.lon + 180) % 360 + 360) % 360 - 180,
  };
}

/** Screen transform is produced by the camera; this is the shared shape. */
export interface ViewTransform {
  /** Screen pixels per world kilometre. */
  scale: number;
  /** World km at the top-left corner of the viewport. */
  originX: number;
  originY: number;
  /** Viewport size in CSS pixels. */
  width: number;
  height: number;
  dpr: number;
}

export function worldToScreen(p: WorldPoint, v: ViewTransform, out?: ScreenPoint): ScreenPoint {
  const s = out ?? { x: 0, y: 0 };
  s.x = (p.x - v.originX) * v.scale;
  s.y = (p.y - v.originY) * v.scale;
  return s;
}

export function screenToWorld(p: ScreenPoint, v: ViewTransform): WorldPoint {
  return {
    x: p.x / v.scale + v.originX,
    y: p.y / v.scale + v.originY,
  };
}
