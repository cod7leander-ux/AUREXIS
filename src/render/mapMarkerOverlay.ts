/**
 * Strategic map marker overlay.
 *
 * Drawn after the existing map renderer so important facilities remain crisp
 * above terrain and roads at world and regional zoom. At tactical zoom the main
 * renderer draws the real building footprints of each city, so pins are not
 * drawn there: a ring of pins on top of the buildings made capitals unreadable.
 * All symbols are original Canvas paths; no third-party or placeholder asset pack.
 *
 * The installer wraps Renderer.render once. It deliberately lives outside the
 * 64 KB renderer file so adding/removing this presentation layer cannot damage
 * the proven terrain, tile queue, zoom seam or unit rendering code.
 */
import { Renderer } from './renderer';
import type { GameContext } from '../sim/context';
import type { GameDatabase } from '../data/database';
import type { ViewTransform } from '../geo/coords';
import {
  bandForZoom,
  buildInstallationMarkers,
  selectMarkers,
  type InstallationMarker,
  type MarkerKind,
} from './mapMarkers';
import { framePainted } from './overlayGate';

interface RendererInternals {
  ctx: CanvasRenderingContext2D;
  db: GameDatabase;
  lastMarkerState?: object;
  lastMarkerBuildingCount?: number;
  installationMarkers?: InstallationMarker[];
}

const INSTALL_FLAG = '__aurexisMarkerOverlay';

type RenderFn = Renderer['render'];

/** Install once, even when Vite hot reload evaluates this module again. */
export function installMapMarkerOverlay(): void {
  const proto = Renderer.prototype as Renderer & Record<string, unknown>;
  if (proto[INSTALL_FLAG]) return;
  proto[INSTALL_FLAG] = true;

  const originalRender = Renderer.prototype.render;
  const wrapped: RenderFn = function (this: Renderer, ...args: Parameters<RenderFn>): void {
    originalRender.apply(this, args);
    if (framePainted(this)) drawMarkerOverlay(this, args[0]);
  };
  Renderer.prototype.render = wrapped;
}

function drawMarkerOverlay(renderer: Renderer, game: GameContext): void {
  if (!renderer.layers.cities) return;
  // Tactical zoom shows the real building footprints; pins would cover them.
  if (bandForZoom(renderer.camera.zoom) === 'tactical') return;
  const internals = renderer as unknown as RendererInternals;
  if (
    internals.lastMarkerState !== game.state ||
    internals.lastMarkerBuildingCount !== game.state.buildings.length
  ) {
    internals.lastMarkerState = game.state;
    internals.lastMarkerBuildingCount = game.state.buildings.length;
    internals.installationMarkers = buildInstallationMarkers(internals.db, game.state);
  }

  const markers = internals.installationMarkers ?? [];
  if (markers.length === 0) return;
  const view = renderer.camera.view();
  const player = game.state.playerCountryId;
  const selected = selectMarkers(markers, renderer.camera.zoom, (marker) => {
    if (marker.countryId === player) return true;
    return game.state.fog.visibility[marker.cell] === 2;
  });

  const ctx = internals.ctx;
  ctx.save();
  ctx.setTransform(view.dpr, 0, 0, view.dpr, 0, 0);
  for (const marker of selected) drawMarker(ctx, view, renderer, marker);
  ctx.restore();
}

function drawMarker(
  ctx: CanvasRenderingContext2D,
  view: ViewTransform,
  renderer: Renderer,
  marker: InstallationMarker,
): void {
  const band = bandForZoom(renderer.camera.zoom);
  const baseX = (marker.x - view.originX) * view.scale;
  const baseY = (marker.y - view.originY) * view.scale;
  const spacing = band === 'tactical' ? 21 : band === 'regional' ? 16 : 0;
  const slotAngle =
    marker.slot === 0 ? -Math.PI / 2 : -Math.PI / 2 + ((marker.slot - 1) % 8) * (Math.PI / 4);
  const ring = marker.slot === 0 ? 0 : spacing + Math.floor((marker.slot - 1) / 8) * 12;
  const x = baseX + Math.cos(slotAngle) * ring;
  const y = baseY + Math.sin(slotAngle) * ring;
  if (x < -30 || y < -30 || x > view.width + 30 || y > view.height + 30) return;

  const radius =
    marker.kind === 'capital'
      ? 7.2
      : marker.kind === 'settlement'
        ? 5.5
        : band === 'tactical'
          ? 6.3
          : 5.2;
  const owner = renderer.countryColor(marker.countryId);

  ctx.save();
  ctx.translate(x, y);
  ctx.globalAlpha = marker.underConstruction ? 0.58 : 1;

  // Dark map-pin plate, ownership rim, then a bright, type-specific glyph.
  ctx.fillStyle = 'rgba(3, 9, 14, 0.9)';
  ctx.beginPath();
  ctx.arc(0, 0, radius + 3.1, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = owner;
  ctx.lineWidth = marker.kind === 'capital' ? 2.2 : 1.45;
  ctx.beginPath();
  ctx.arc(0, 0, radius + 1.8, 0, Math.PI * 2);
  ctx.stroke();

  drawGlyph(ctx, marker.kind, radius);

  if (marker.underConstruction) {
    ctx.strokeStyle = '#79d8ff';
    ctx.lineWidth = 1.2;
    ctx.setLineDash([2.5, 2]);
    ctx.beginPath();
    ctx.arc(0, 0, radius + 4.2, -Math.PI / 2, Math.PI * 1.35);
    ctx.stroke();
    ctx.setLineDash([]);
  }
  ctx.restore();
}

function drawGlyph(ctx: CanvasRenderingContext2D, kind: MarkerKind, r: number): void {
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.lineWidth = Math.max(1.1, r * 0.22);
  ctx.strokeStyle = kind === 'capital' ? '#ffe6a4' : '#ecf6f8';
  ctx.fillStyle = kind === 'capital' ? '#ffe6a4' : '#dcecef';

  switch (kind) {
    case 'capital': {
      // Five-point strategic star.
      ctx.beginPath();
      for (let i = 0; i < 10; i++) {
        const a = -Math.PI / 2 + (i * Math.PI) / 5;
        const rr = i % 2 === 0 ? r * 0.78 : r * 0.34;
        const px = Math.cos(a) * rr;
        const py = Math.sin(a) * rr;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
      ctx.fill();
      break;
    }
    case 'settlement': {
      ctx.fillRect(-r * 0.52, -r * 0.16, r * 1.04, r * 0.72);
      ctx.beginPath();
      ctx.moveTo(-r * 0.66, -r * 0.12);
      ctx.lineTo(0, -r * 0.7);
      ctx.lineTo(r * 0.66, -r * 0.12);
      ctx.closePath();
      ctx.fill();
      break;
    }
    case 'airfield': {
      // Top-down aircraft silhouette.
      ctx.beginPath();
      ctx.moveTo(0, -r * 0.82);
      ctx.lineTo(r * 0.18, -r * 0.18);
      ctx.lineTo(r * 0.8, r * 0.12);
      ctx.lineTo(r * 0.74, r * 0.33);
      ctx.lineTo(r * 0.17, r * 0.18);
      ctx.lineTo(r * 0.14, r * 0.68);
      ctx.lineTo(r * 0.42, r * 0.82);
      ctx.lineTo(0, r * 0.74);
      ctx.lineTo(-r * 0.42, r * 0.82);
      ctx.lineTo(-r * 0.14, r * 0.68);
      ctx.lineTo(-r * 0.17, r * 0.18);
      ctx.lineTo(-r * 0.74, r * 0.33);
      ctx.lineTo(-r * 0.8, r * 0.12);
      ctx.lineTo(-r * 0.18, -r * 0.18);
      ctx.closePath();
      ctx.fill();
      break;
    }
    case 'port': {
      ctx.beginPath();
      ctx.moveTo(0, -r * 0.75);
      ctx.lineTo(0, r * 0.52);
      ctx.moveTo(-r * 0.45, -r * 0.35);
      ctx.lineTo(r * 0.45, -r * 0.35);
      ctx.moveTo(-r * 0.7, r * 0.1);
      ctx.quadraticCurveTo(-r * 0.5, r * 0.75, 0, r * 0.75);
      ctx.quadraticCurveTo(r * 0.5, r * 0.75, r * 0.7, r * 0.1);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(0, -r * 0.58, r * 0.14, 0, Math.PI * 2);
      ctx.fill();
      break;
    }
    case 'base': {
      ctx.beginPath();
      for (let i = 0; i < 6; i++) {
        const a = -Math.PI / 2 + (i * Math.PI) / 3;
        const px = Math.cos(a) * r * 0.72;
        const py = Math.sin(a) * r * 0.72;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
      ctx.stroke();
      ctx.fillRect(-r * 0.12, -r * 0.47, r * 0.24, r * 0.94);
      ctx.fillRect(-r * 0.47, -r * 0.12, r * 0.94, r * 0.24);
      break;
    }
    case 'industry': {
      ctx.fillRect(-r * 0.7, r * 0.05, r * 1.4, r * 0.58);
      ctx.fillRect(r * 0.37, -r * 0.72, r * 0.22, r * 0.8);
      ctx.beginPath();
      ctx.moveTo(-r * 0.68, r * 0.05);
      ctx.lineTo(-r * 0.3, -r * 0.35);
      ctx.lineTo(-r * 0.3, r * 0.05);
      ctx.lineTo(r * 0.08, -r * 0.35);
      ctx.lineTo(r * 0.08, r * 0.05);
      ctx.closePath();
      ctx.fill();
      break;
    }
    case 'logistics': {
      ctx.strokeRect(-r * 0.72, -r * 0.42, r * 1.03, r * 0.72);
      ctx.strokeRect(r * 0.31, -r * 0.22, r * 0.38, r * 0.52);
      ctx.beginPath();
      ctx.arc(-r * 0.4, r * 0.47, r * 0.17, 0, Math.PI * 2);
      ctx.arc(r * 0.43, r * 0.47, r * 0.17, 0, Math.PI * 2);
      ctx.fill();
      break;
    }
    case 'radar': {
      ctx.beginPath();
      ctx.arc(0, 0, r * 0.18, 0, Math.PI * 2);
      ctx.fill();
      for (const rr of [0.42, 0.72]) {
        ctx.beginPath();
        ctx.arc(0, 0, r * rr, -Math.PI * 0.75, Math.PI * 0.75);
        ctx.stroke();
      }
      break;
    }
    case 'airDefense': {
      ctx.beginPath();
      ctx.arc(0, 0, r * 0.66, 0, Math.PI * 2);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(-r * 0.72, 0);
      ctx.lineTo(r * 0.72, 0);
      ctx.moveTo(0, -r * 0.72);
      ctx.lineTo(0, r * 0.72);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(0, 0, r * 0.16, 0, Math.PI * 2);
      ctx.fill();
      break;
    }
  }
}
