/**
 * Political border and front-line overlay.
 *
 * Installed before the facility and label overlays so borders render beneath
 * markers and typography, matching the reference strategic view. Lives outside
 * the large renderer file so this presentation layer can be added or removed
 * without risking the terrain, tile queue, zoom seam or unit rendering code.
 */
import { Renderer } from './renderer';
import type { GameContext } from '../sim/context';
import type { GameDatabase } from '../data/database';
import type { ViewTransform } from '../geo/coords';
import { buildFrontLines, frontLineSignature, type FrontSegment } from './frontLines';
import { framePainted } from './overlayGate';

interface RendererInternals {
  ctx: CanvasRenderingContext2D;
  db: GameDatabase;
  lastFrontState?: object;
  lastFrontSignature?: string;
  frontSegments?: FrontSegment[];
}

const INSTALL_FLAG = '__aurexisFrontLineOverlay';
type RenderFn = Renderer['render'];

/** Install once, even when Vite hot reload evaluates this module again. */
export function installFrontLineOverlay(): void {
  const proto = Renderer.prototype as Renderer & Record<string, unknown>;
  if (proto[INSTALL_FLAG]) return;
  proto[INSTALL_FLAG] = true;

  const originalRender = Renderer.prototype.render;
  const wrapped: RenderFn = function (this: Renderer, ...args: Parameters<RenderFn>): void {
    originalRender.apply(this, args);
    // A skipped static frame keeps the old pixels, overlay included.
    if (framePainted(this)) drawFrontLines(this, args[0]);
  };
  Renderer.prototype.render = wrapped;
}

function drawFrontLines(renderer: Renderer, game: GameContext): void {
  if (!renderer.layers.borders) return;
  const internals = renderer as unknown as RendererInternals;
  const signature = frontLineSignature(game.state);
  if (internals.lastFrontState !== game.state || internals.lastFrontSignature !== signature) {
    internals.lastFrontState = game.state;
    internals.lastFrontSignature = signature;
    internals.frontSegments = buildFrontLines(internals.db, game.state);
  }

  const segments = internals.frontSegments ?? [];
  if (segments.length === 0) return;

  const view = renderer.camera.view();
  const player = game.state.playerCountryId;
  const visibility = game.state.fog.visibility;
  const ctx = internals.ctx;
  const zoom = renderer.camera.zoom;

  const quiet: FrontSegment[] = [];
  const hot: FrontSegment[] = [];
  for (const segment of segments) {
    const known =
      segment.a === player ||
      segment.b === player ||
      visibility[segment.cellA] === 2 ||
      visibility[segment.cellB] === 2;
    if (!known) continue;
    const x1 = (segment.x1 - view.originX) * view.scale;
    const x2 = (segment.x2 - view.originX) * view.scale;
    const y1 = (segment.y1 - view.originY) * view.scale;
    const y2 = (segment.y2 - view.originY) * view.scale;
    if (Math.max(x1, x2) < -24 || Math.min(x1, x2) > view.width + 24) continue;
    if (Math.max(y1, y2) < -24 || Math.min(y1, y2) > view.height + 24) continue;
    if (segment.hostile || segment.contested) hot.push(segment);
    else quiet.push(segment);
  }
  if (quiet.length === 0 && hot.length === 0) return;

  ctx.save();
  ctx.setTransform(view.dpr, 0, 0, view.dpr, 0, 0);
  ctx.lineCap = 'round';

  if (quiet.length > 0) {
    ctx.strokeStyle = 'rgba(214, 231, 240, 0.34)';
    ctx.lineWidth = zoom >= 0.62 ? 1.5 : 1.1;
    strokeAll(ctx, view, quiet);
  }

  if (hot.length > 0) {
    // Wide soft glow, then a crisp dashed core: readable at every zoom without
    // hiding the terrain underneath.
    ctx.strokeStyle = 'rgba(255, 92, 70, 0.26)';
    ctx.lineWidth = zoom >= 0.62 ? 7 : 5;
    strokeAll(ctx, view, hot);

    ctx.strokeStyle = 'rgba(255, 138, 96, 0.95)';
    ctx.lineWidth = zoom >= 0.62 ? 2.1 : 1.6;
    ctx.setLineDash(zoom >= 0.62 ? [7, 4] : [5, 3]);
    strokeAll(ctx, view, hot);
    ctx.setLineDash([]);
  }

  ctx.restore();
}

function strokeAll(
  ctx: CanvasRenderingContext2D,
  view: ViewTransform,
  segments: readonly FrontSegment[],
): void {
  ctx.beginPath();
  for (const segment of segments) {
    ctx.moveTo((segment.x1 - view.originX) * view.scale, (segment.y1 - view.originY) * view.scale);
    ctx.lineTo((segment.x2 - view.originX) * view.scale, (segment.y2 - view.originY) * view.scale);
  }
  ctx.stroke();
}
