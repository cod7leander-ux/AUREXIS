import { Renderer } from './renderer';
import { paintCityCompound, type RendererInternals } from './cityLayout';

const INSTALL_FLAG = '__aurexisCityLayout';

/**
 * Replace the renderer's fixed city grid once. This module is imported only by
 * the browser entry point; the deterministic layout module remains safe for
 * vitest's Node environment.
 */
export function installCityLayout(): void {
  const proto = Renderer.prototype as unknown as Record<string, unknown>;
  if (proto[INSTALL_FLAG]) return;
  if (typeof proto.drawCityBuildings !== 'function') return;
  proto[INSTALL_FLAG] = true;
  proto.drawCityBuildings = function (
    this: RendererInternals,
    cityId: string,
    x: number,
    y: number,
    scale: number,
  ): void {
    paintCityCompound(this, cityId, x, y, scale);
  };
}
