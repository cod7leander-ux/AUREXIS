import { describe, expect, it } from 'vitest';
import { ENV, getEnvironment } from '../src/render/environment';
import { canopyBlobs, installVegetationPass, paintCanopy } from '../src/render/vegetationPass';
import { TerrainCache } from '../src/render/terrain';
import { testDb } from './helpers';

function fakeCtx(): { ctx: CanvasRenderingContext2D; fills: number } {
  const state = { fills: 0 };
  const noop = (): void => undefined;
  const ctx = {
    save: noop,
    restore: noop,
    beginPath: noop,
    ellipse: noop,
    arc: noop,
    fill: () => {
      state.fills++;
    },
    fillStyle: '',
  } as unknown as CanvasRenderingContext2D;
  return {
    ctx,
    get fills() {
      return state.fills;
    },
  } as { ctx: CanvasRenderingContext2D; fills: number };
}

describe('vegetation pass', () => {
  const field = getEnvironment(testDb());
  const forestCell = Array.from(field.env).findIndex((e) => e === ENV.forest || e === ENV.boreal);
  const oceanCell = Array.from(field.env).findIndex((e) => e === ENV.ocean);

  it('finds woodland in the generated world', () => {
    expect(forestCell).toBeGreaterThanOrEqual(0);
    expect(oceanCell).toBeGreaterThanOrEqual(0);
  });

  it('produces canopy masses for woodland and none for water', () => {
    expect(canopyBlobs(field, forestCell, 64).length).toBeGreaterThanOrEqual(3);
    expect(canopyBlobs(field, oceanCell, 64)).toHaveLength(0);
  });

  it('keeps every mass inside its cell so tile edges never clip it', () => {
    for (const size of [24, 64, 146]) {
      for (const b of canopyBlobs(field, forestCell, size)) {
        expect(b.x - b.r).toBeGreaterThanOrEqual(-1e-6);
        expect(b.y - b.r).toBeGreaterThanOrEqual(-1e-6);
        expect(b.x + b.r).toBeLessThanOrEqual(size + 1e-6);
        expect(b.y + b.r).toBeLessThanOrEqual(size + 1e-6);
      }
    }
  });

  it('is deterministic and skips cells too small to resolve', () => {
    expect(canopyBlobs(field, forestCell, 64)).toEqual(canopyBlobs(field, forestCell, 64));
    expect(canopyBlobs(field, forestCell, 12)).toHaveLength(0);
  });

  it('actually paints woodland and leaves other cells untouched', () => {
    const forest = fakeCtx();
    expect(paintCanopy(forest.ctx, 0, 0, 64, field, forestCell)).toBeGreaterThan(0);
    expect(forest.fills).toBeGreaterThan(0);
    const sea = fakeCtx();
    expect(paintCanopy(sea.ctx, 0, 0, 64, field, oceanCell)).toBe(0);
    expect(sea.fills).toBe(0);
  });

  it('installs onto the terrain cache exactly once', () => {
    installVegetationPass();
    const proto = TerrainCache.prototype as unknown as Record<string, unknown>;
    const first = proto.paintProps;
    expect(typeof first).toBe('function');
    installVegetationPass();
    expect(proto.paintProps).toBe(first);
  });
});
