/**
 * Localised strategic map label overlay.
 *
 * Runs after the existing terrain/unit renderer and after facility markers.
 * It adds the typographic layer from the reference maps without touching the
 * large renderer implementation: country names at world zoom, capitals/major
 * cities at regional zoom and local settlements at tactical zoom.
 */
import { Renderer } from './renderer';
import type { GameContext } from '../sim/context';
import type { GameDatabase } from '../data/database';
import type { ViewTransform } from '../geo/coords';
import { t } from '../i18n/i18n';
import { buildMapLabels, labelBandForZoom, selectLabels, type MapLabel } from './mapLabels';
import { framePainted } from './overlayGate';

interface RendererInternals {
  ctx: CanvasRenderingContext2D;
  db: GameDatabase;
  lastLabelState?: object;
  lastLabelCityCount?: number;
  mapLabels?: MapLabel[];
}

const INSTALL_FLAG = '__aurexisMapLabelOverlay';
type RenderFn = Renderer['render'];

export function installMapLabelOverlay(): void {
  const proto = Renderer.prototype as Renderer & Record<string, unknown>;
  if (proto[INSTALL_FLAG]) return;
  proto[INSTALL_FLAG] = true;

  const originalRender = Renderer.prototype.render;
  const wrapped: RenderFn = function (this: Renderer, ...args: Parameters<RenderFn>): void {
    originalRender.apply(this, args);
    if (framePainted(this)) drawLabelOverlay(this, args[0]);
  };
  Renderer.prototype.render = wrapped;
}

function drawLabelOverlay(renderer: Renderer, game: GameContext): void {
  if (!renderer.layers.cities) return;
  const internals = renderer as unknown as RendererInternals;
  if (internals.lastLabelState !== game.state || internals.lastLabelCityCount !== Object.keys(game.state.cities).length) {
    internals.lastLabelState = game.state;
    internals.lastLabelCityCount = Object.keys(game.state.cities).length;
    internals.mapLabels = buildMapLabels(internals.db, game.state);
  }

  const labels = internals.mapLabels ?? [];
  if (labels.length === 0) return;
  const player = game.state.playerCountryId;
  const selected = selectLabels(labels, renderer.camera.zoom, (label) => {
    if (label.countryId === player) return true;
    return game.state.fog.visibility[label.cell] === 2;
  });
  if (selected.length === 0) return;

  const ctx = internals.ctx;
  const view = renderer.camera.view();
  const placed: Array<{ x: number; y: number; w: number; h: number }> = [];
  ctx.save();
  ctx.setTransform(view.dpr, 0, 0, view.dpr, 0, 0);
  for (const label of selected) drawLabel(ctx, view, renderer, label, placed);
  ctx.restore();
}

function drawLabel(
  ctx: CanvasRenderingContext2D,
  view: ViewTransform,
  renderer: Renderer,
  label: MapLabel,
  placed: Array<{ x: number; y: number; w: number; h: number }>,
): void {
  const x = (label.x - view.originX) * view.scale;
  const y = (label.y - view.originY) * view.scale;
  if (x < -120 || y < -60 || x > view.width + 120 || y > view.height + 60) return;

  const band = labelBandForZoom(renderer.camera.zoom);
  const text = t(label.nameKey);
  const isCountry = label.kind === 'country';
  const fontSize = isCountry ? (band === 'world' ? 17 : 15) : label.kind === 'capital' ? 12.5 : band === 'tactical' ? 11 : 10;
  const uppercase = isCountry;
  const shown = uppercase ? text.toLocaleUpperCase() : text;
  const owner = renderer.countryColor(label.countryId);
  const offsetY = isCountry ? -12 : label.kind === 'capital' ? 18 : 16;

  ctx.save();
  ctx.font = `${isCountry ? 700 : 650} ${fontSize}px "Rajdhani", "Vazirmatn", system-ui, sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.direction = document.documentElement.dir === 'rtl' ? 'rtl' : 'ltr';
  const metrics = ctx.measureText(shown);
  const boxW = Math.min(180, metrics.width + (isCountry ? 22 : 14));
  const boxH = fontSize + (isCountry ? 12 : 8);
  const box = { x: x - boxW / 2, y: y + offsetY - boxH / 2, w: boxW, h: boxH };
  if (collides(box, placed)) {
    ctx.restore();
    return;
  }
  placed.push(box);

  if (isCountry) {
    ctx.globalAlpha = 0.78;
    ctx.fillStyle = 'rgba(3, 9, 14, 0.52)';
    roundRect(ctx, box.x, box.y, box.w, box.h, 9);
    ctx.fill();
    ctx.strokeStyle = mixWithWhite(owner, 0.38, 0.72);
    ctx.lineWidth = 1.1;
    ctx.stroke();
    ctx.globalAlpha = 1;
    ctx.shadowColor = 'rgba(0, 0, 0, 0.85)';
    ctx.shadowBlur = 4;
    ctx.fillStyle = '#f6dfaa';
    ctx.fillText(shown, x, y + offsetY + 0.5, 170);
  } else {
    ctx.fillStyle = 'rgba(2, 7, 10, 0.62)';
    roundRect(ctx, box.x, box.y, box.w, box.h, 6);
    ctx.fill();
    ctx.strokeStyle = label.kind === 'capital' ? 'rgba(244, 204, 120, 0.82)' : 'rgba(166, 214, 226, 0.58)';
    ctx.lineWidth = 0.85;
    ctx.stroke();
    ctx.shadowColor = 'rgba(0, 0, 0, 0.8)';
    ctx.shadowBlur = 3;
    ctx.fillStyle = label.kind === 'capital' ? '#ffe2a1' : '#d9edf0';
    ctx.fillText(shown, x, y + offsetY + 0.5, 160);
  }
  ctx.restore();
}

function collides(box: { x: number; y: number; w: number; h: number }, placed: Array<{ x: number; y: number; w: number; h: number }>): boolean {
  const pad = 4;
  for (const other of placed) {
    if (box.x + box.w + pad < other.x) continue;
    if (other.x + other.w + pad < box.x) continue;
    if (box.y + box.h + pad < other.y) continue;
    if (other.y + other.h + pad < box.y) continue;
    return true;
  }
  return false;
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

function mixWithWhite(hex: string, white: number, alpha: number): string {
  const h = hex.replace('#', '').slice(0, 6);
  const n = Number.parseInt(h, 16);
  if (Number.isNaN(n)) return `rgba(238, 210, 148, ${alpha})`;
  const r = (n >> 16) & 255;
  const g = (n >> 8) & 255;
  const b = n & 255;
  return `rgba(${Math.round(r * (1 - white) + 255 * white)}, ${Math.round(g * (1 - white) + 255 * white)}, ${Math.round(b * (1 - white) + 255 * white)}, ${alpha})`;
}
