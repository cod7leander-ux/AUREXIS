import type { Camera } from '../render/camera';
import type { WorldPoint } from '../geo/coords';
import { clamp } from '../core/util';

export interface PointerInfo {
  screen: { x: number; y: number };
  world: WorldPoint;
  shift: boolean;
  ctrl: boolean;
}

export type InputMode = 'inspect' | 'select' | 'order';

export interface InputHandlers {
  onTap(info: PointerInfo): void;
  onLongPress(info: PointerInfo): void;
  onHover(info: PointerInfo | null): void;
  onSelectionBox(start: { x: number; y: number }, end: { x: number; y: number }, shift: boolean): void;
  onOrder(info: PointerInfo): void;
}

/**
 * Mobile-first input abstraction. Raw pointer/touch events are interpreted into
 * gestures here; gameplay code only sees semantic callbacks. The camera is
 * manipulated here, never by gameplay systems.
 */
export class InputController {
  private element: HTMLElement;
  private camera: Camera;
  private handlers: InputHandlers;
  private pointers = new Map<number, { x: number; y: number }>();
  private downAt: { x: number; y: number; time: number } | null = null;
  private lastPos: { x: number; y: number } | null = null;
  private pinchStart: { distance: number; zoom: number; midX: number; midY: number } | null = null;
  private longPressTimer: number | null = null;
  private moved = false;
  private shift = false;
  private mode: InputMode = 'inspect';
  private disposed = false;

  constructor(element: HTMLElement, camera: Camera, handlers: InputHandlers) {
    this.element = element;
    this.camera = camera;
    this.handlers = handlers;
    this.bind();
  }

  setMode(mode: InputMode): void {
    this.mode = mode;
    this.element.style.cursor = mode === 'order' ? 'crosshair' : 'grab';
  }

  get currentMode(): InputMode {
    return this.mode;
  }

  private bind(): void {
    this.element.addEventListener('pointerdown', this.onPointerDown);
    this.element.addEventListener('pointermove', this.onPointerMove);
    this.element.addEventListener('pointerup', this.onPointerUp);
    this.element.addEventListener('pointercancel', this.onPointerCancel);
    this.element.addEventListener('pointerleave', this.onPointerLeave);
    this.element.addEventListener('wheel', this.onWheel, { passive: false });
    this.element.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  private local(e: PointerEvent | WheelEvent): { x: number; y: number } {
    const rect = this.element.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  }

  private info(screen: { x: number; y: number }, shift: boolean): PointerInfo {
    return { screen, world: this.camera.screenToWorld(screen), shift, ctrl: false };
  }

  private onPointerDown = (e: PointerEvent): void => {
    this.element.setPointerCapture?.(e.pointerId);
    const p = this.local(e);
    this.pointers.set(e.pointerId, p);
    this.shift = e.shiftKey;
    if (this.pointers.size === 1) {
      this.downAt = { x: p.x, y: p.y, time: performance.now() };
      this.lastPos = p;
      this.moved = false;
      this.longPressTimer = window.setTimeout(() => {
        if (!this.moved && this.downAt) {
          this.handlers.onLongPress(this.info(this.downAt, this.shift));
          this.downAt = null;
        }
      }, 520);
    } else if (this.pointers.size === 2) {
      this.clearLongPress();
      this.beginPinch();
    }
  };

  private beginPinch(): void {
    const [a, b] = [...this.pointers.values()];
    if (!a || !b) return;
    this.pinchStart = {
      distance: Math.hypot(a.x - b.x, a.y - b.y),
      zoom: this.camera.zoom,
      midX: (a.x + b.x) / 2,
      midY: (a.y + b.y) / 2,
    };
  }

  private onPointerMove = (e: PointerEvent): void => {
    const p = this.local(e);
    if (!this.pointers.has(e.pointerId)) {
      this.handlers.onHover(this.info(p, e.shiftKey));
      return;
    }
    const previous = this.pointers.get(e.pointerId)!;
    this.pointers.set(e.pointerId, p);

    if (this.pointers.size === 2 && this.pinchStart) {
      const [a, b] = [...this.pointers.values()];
      if (!a || !b) return;
      const distance = Math.hypot(a.x - b.x, a.y - b.y);
      const midX = (a.x + b.x) / 2;
      const midY = (a.y + b.y) / 2;
      const ratio = distance / Math.max(1, this.pinchStart.distance);
      const targetZoom = clamp(this.pinchStart.zoom * ratio, this.camera.minZoom, this.camera.maxZoom);
      this.camera.setZoom(targetZoom, midX, midY);
      this.camera.panScreen(midX - this.pinchStart.midX, midY - this.pinchStart.midY);
      this.pinchStart = { distance, zoom: targetZoom, midX, midY };
      this.moved = true;
      this.clearLongPress();
      return;
    }

    const dx = p.x - previous.x;
    const dy = p.y - previous.y;
    if (this.downAt && Math.hypot(p.x - this.downAt.x, p.y - this.downAt.y) > 7) {
      this.moved = true;
      this.clearLongPress();
    }
    if (this.moved && this.downAt) {
      // Single-finger drag pans the map.
      this.camera.panScreen(dx, dy);
    }
    this.lastPos = p;
    void dx;
    void dy;
  };

  private onPointerUp = (e: PointerEvent): void => {
    const p = this.local(e);
    this.pointers.delete(e.pointerId);
    this.clearLongPress();

    if (this.pointers.size === 1) {
      this.beginPinch();
      this.moved = false;
      this.downAt = null;
      return;
    }
    if (this.pointers.size > 0) return;

    if (this.downAt && !this.moved) {
      const info = this.info(p, this.shift);
      if (this.mode === 'order') this.handlers.onOrder(info);
      else this.handlers.onTap(info);
    } else if (this.downAt && this.moved && this.mode === 'select') {
      this.handlers.onSelectionBox(this.downAt, p, this.shift);
    }
    this.downAt = null;
    this.lastPos = null;
    this.moved = false;
    this.pinchStart = null;
  };

  private onPointerCancel = (): void => {
    this.pointers.clear();
    this.clearLongPress();
    this.downAt = null;
    this.pinchStart = null;
  };

  private onPointerLeave = (): void => {
    if (this.pointers.size === 0) this.handlers.onHover(null);
  };

  private onWheel = (e: WheelEvent): void => {
    e.preventDefault();
    const p = this.local(e);
    const factor = Math.exp(-e.deltaY * 0.0015);
    this.camera.zoomAt(p.x, p.y, factor);
  };

  private clearLongPress(): void {
    if (this.longPressTimer !== null) {
      clearTimeout(this.longPressTimer);
      this.longPressTimer = null;
    }
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.clearLongPress();
    this.element.removeEventListener('pointerdown', this.onPointerDown);
    this.element.removeEventListener('pointermove', this.onPointerMove);
    this.element.removeEventListener('pointerup', this.onPointerUp);
    this.element.removeEventListener('pointercancel', this.onPointerCancel);
    this.element.removeEventListener('pointerleave', this.onPointerLeave);
    this.element.removeEventListener('wheel', this.onWheel);
  }
}
