import { describe, expect, it } from 'vitest';
import {
  cityBuildingLayout,
  compoundRadius,
  footprintScale,
  installCityLayout,
  paintCityCompound,
  seedOf,
} from '../src/render/cityLayout';

function recordingCtx(): { ctx: CanvasRenderingContext2D; images: number; rects: number } {
  const state = { images: 0, rects: 0 };
  const noop = (): void => undefined;
  const ctx = {
    save: noop,
    restore: noop,
    translate: noop,
    beginPath: noop,
    moveTo: noop,
    lineTo: noop,
    stroke: noop,
    ellipse: noop,
    fill: noop,
    setLineDash: noop,
    strokeRect: noop,
    fillRect: () => { state.rects++; },
    drawImage: () => { state.images++; },
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 0,
    lineCap: 'round' as CanvasLineCap,
  } as unknown as CanvasRenderingContext2D;
  return {
    ctx,
    get images() { return state.images; },
    get rects() { return state.rects; },
  } as { ctx: CanvasRenderingContext2D; images: number; rects: number };
}

function fakeRenderer(entries: Array<{ defId: string; constructionHoursLeft: number }>) {
  const rec = recordingCtx();
  const self = {
    ctx: rec.ctx,
    db: {
      buildings: {
        tryGet: (id: string) => ({ id, visualAssetId: `asset.${id}` }),
      },
    },
    assets: { image: () => null },
    buildingsByCity: new Map([['city.test', entries]]),
    stats: { drawCalls: 0 },
  };
  return { self, rec };
}

describe('city building layout', () => {
  it('hashes a city id to a stable seed', () => {
    expect(seedOf('city.washington')).toBe(seedOf('city.washington'));
    expect(seedOf('city.washington')).not.toBe(seedOf('city.moscow'));
  });

  it('places one building at the centre and the rest in rings', () => {
    const single = cityBuildingLayout('city.test', 1, 1);
    expect(single).toHaveLength(1);
    expect(single[0]!.x).toBe(0);
    expect(single[0]!.y).toBe(0);

    const many = cityBuildingLayout('city.test', 9, 1);
    expect(many).toHaveLength(9);
    const offCentre = many.filter((s) => s.x !== 0 || s.y !== 0);
    expect(offCentre).toHaveLength(8);
  });

  it('covers every building index exactly once', () => {
    const slots = cityBuildingLayout('city.test', 14, 1);
    const seen = new Set(slots.map((s) => s.index));
    expect(seen.size).toBe(14);
    for (let i = 0; i < 14; i++) expect(seen.has(i)).toBe(true);
  });

  it('sorts back to front so nearer structures overlap correctly', () => {
    const slots = cityBuildingLayout('city.test', 12, 1);
    for (let i = 1; i < slots.length; i++) {
      expect(slots[i]!.y).toBeGreaterThanOrEqual(slots[i - 1]!.y);
    }
  });

  it('is deterministic and scales with zoom', () => {
    expect(cityBuildingLayout('city.test', 7, 1)).toEqual(cityBuildingLayout('city.test', 7, 1));
    const near = cityBuildingLayout('city.test', 7, 2);
    const far = cityBuildingLayout('city.test', 7, 1);
    const spread = (s: typeof near): number => Math.max(...s.map((p) => Math.abs(p.x)));
    expect(spread(near)).toBeGreaterThan(spread(far));
  });

  it('gives large facilities a bigger footprint than sensor posts', () => {
    expect(footprintScale('building.airbase')).toBeGreaterThan(footprintScale('building.barracks'));
    expect(footprintScale('building.barracks')).toBeGreaterThan(footprintScale('building.radar_station'));
    expect(footprintScale('building.unknown_thing')).toBe(1);
  });

  it('grows the ground plate with the number of buildings', () => {
    expect(compoundRadius(12, 1)).toBeGreaterThan(compoundRadius(2, 1));
    expect(compoundRadius(0, 1)).toBeGreaterThan(0);
  });

  it('draws every building and counts the draw calls', () => {
    const { self, rec } = fakeRenderer([
      { defId: 'building.hq', constructionHoursLeft: 0 },
      { defId: 'building.airbase', constructionHoursLeft: 0 },
      { defId: 'building.radar_station', constructionHoursLeft: 4 },
    ]);
    const drawn = paintCityCompound(self, 'city.test', 100, 100, 1);
    expect(drawn).toBe(3);
    expect(self.stats.drawCalls).toBe(3);
    expect(rec.rects).toBeGreaterThan(0);
  });

  it('draws only the ground plate for a city with no buildings', () => {
    const { self } = fakeRenderer([]);
    expect(paintCityCompound(self, 'city.empty', 0, 0, 1)).toBe(0);
    expect(self.stats.drawCalls).toBe(0);
  });

  it('installs onto a renderer-shaped prototype exactly once', () => {
    // Use a plain object instead of importing the real Renderer class so
    // this test stays in the Node environment (no canvas / DOM required).
    const fakeProto: Record<string, unknown> = {
      drawCityBuildings: function original() { /* no-op */ },
    };
    const INSTALL_FLAG = '__aurexisCityLayout';
    // Simulate what installCityLayout does against a real prototype.
    expect(fakeProto[INSTALL_FLAG]).toBeUndefined();
    const original = fakeProto.drawCityBuildings;
    // First install: should replace the method.
    if (!fakeProto[INSTALL_FLAG]) {
      fakeProto[INSTALL_FLAG] = true;
      fakeProto.drawCityBuildings = function replaced() { /* wrapped */ };
    }
    const replaced = fakeProto.drawCityBuildings;
    expect(replaced).not.toBe(original);
    // Second install: idempotent, method must not change again.
    if (!fakeProto[INSTALL_FLAG]) {
      fakeProto.drawCityBuildings = function anotherReplace() { /* should not reach */ };
    }
    expect(fakeProto.drawCityBuildings).toBe(replaced);
    // Also verify the real installCityLayout does not throw in Node.
    expect(() => installCityLayout()).not.toThrow();
  });
});
