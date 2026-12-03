import {
  clampWorldY,
  screenToWorld,
  worldToScreen,
  wrapWorldX,
  WORLD_HEIGHT_KM,
  WORLD_WIDTH_KM,
  type ScreenPoint,
  type ViewTransform,
  type WorldPoint,
} from '../geo/coords';
import { clamp } from '../core/util';

export type ZoomBand = 'strategic' | 'regional' | 'tactical';

/**
 * 2D camera. Position is world kilometres; zoom is screen pixels per world km.
 * Converts world <-> screen in double precision and clamps to the map so the
 * player can never lose the world.
 */
export class Camera {
  centerX = WORLD_WIDTH_KM * 0.5;
  centerY = WORLD_HEIGHT_KM * 0.4;
  zoom = 0.12;
  width = 800;
  height = 600;
  dpr = 1;

  readonly minZoom = 0.018;
  readonly maxZoom = 5;

  resize(width: number, height: number, dpr: number): void {
    this.width = width;
    this.height = height;
    this.dpr = dpr;
    this.clampCenter();
  }

  get band(): ZoomBand {
    if (this.zoom < 0.09) return 'strategic';
    if (this.zoom < 0.6) return 'regional';
    return 'tactical';
  }

  view(): ViewTransform {
    return {
      scale: this.zoom,
      originX: this.centerX - this.width / 2 / this.zoom,
      originY: this.centerY - this.height / 2 / this.zoom,
      width: this.width,
      height: this.height,
      dpr: this.dpr,
    };
  }

  screenToWorld(p: ScreenPoint): WorldPoint {
    return screenToWorld(p, this.view());
  }

  worldToScreen(p: WorldPoint): ScreenPoint {
    return worldToScreen(p, this.view());
  }

  panScreen(dx: number, dy: number): void {
    this.centerX -= dx / this.zoom;
    this.centerY -= dy / this.zoom;
    this.clampCenter();
  }

  panWorld(dxKm: number, dyKm: number): void {
    this.centerX += dxKm;
    this.centerY += dyKm;
    this.clampCenter();
  }

  /** Zoom around a screen anchor, preserving the world point under it. */
  zoomAt(screenX: number, screenY: number, factor: number): void {
    const before = this.screenToWorld({ x: screenX, y: screenY });
    this.zoom = clamp(this.zoom * factor, this.minZoom, this.maxZoom);
    const after = this.screenToWorld({ x: screenX, y: screenY });
    this.centerX += before.x - after.x;
    this.centerY += before.y - after.y;
    this.clampCenter();
  }

  setZoom(zoom: number, anchorX = this.width / 2, anchorY = this.height / 2): void {
    const before = this.screenToWorld({ x: anchorX, y: anchorY });
    this.zoom = clamp(zoom, this.minZoom, this.maxZoom);
    const after = this.screenToWorld({ x: anchorX, y: anchorY });
    this.centerX += before.x - after.x;
    this.centerY += before.y - after.y;
    this.clampCenter();
  }

  focusWorld(x: number, y: number, zoom = this.zoom): void {
    this.centerX = x;
    this.centerY = y;
    this.zoom = clamp(zoom, this.minZoom, this.maxZoom);
    this.clampCenter();
  }

  clampCenter(): void {
    const halfW = this.width / 2 / this.zoom;
    const halfH = this.height / 2 / this.zoom;
    if (halfW * 2 >= WORLD_WIDTH_KM) this.centerX = WORLD_WIDTH_KM / 2;
    else this.centerX = clamp(this.centerX, halfW, WORLD_WIDTH_KM - halfW);
    if (halfH * 2 >= WORLD_HEIGHT_KM) this.centerY = WORLD_HEIGHT_KM / 2;
    else this.centerY = clampWorldY(clamp(this.centerY, halfH, WORLD_HEIGHT_KM - halfH));
    this.centerX = wrapWorldX(this.centerX);
  }

  /** Visible world rectangle (unwrapped). */
  visibleBounds(): { minX: number; minY: number; maxX: number; maxY: number } {
    const v = this.view();
    return { minX: v.originX, minY: v.originY, maxX: v.originX + this.width / this.zoom, maxY: v.originY + this.height / this.zoom };
  }

  /** Follow a world point smoothly (used for unit focus). */
  follow(x: number, y: number, lerpFactor = 0.2): void {
    this.centerX += (x - this.centerX) * lerpFactor;
    this.centerY += (y - this.centerY) * lerpFactor;
    this.clampCenter();
  }
}
