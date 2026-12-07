import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { framePainted } from '../src/render/overlayGate';

describe('overlay gate', () => {
  it('treats a painted frame (staticFrames 0) as drawable', () => {
    expect(framePainted({ staticFrames: 0 })).toBe(true);
  });

  it('skips every static frame so translucent overlays cannot stack', () => {
    expect(framePainted({ staticFrames: 1 })).toBe(false);
    expect(framePainted({ staticFrames: 2 })).toBe(false);
    expect(framePainted({ staticFrames: 500 })).toBe(false);
  });

  it('never hides overlays when the renderer has no counter', () => {
    expect(framePainted({})).toBe(true);
    expect(framePainted({ staticFrames: 'x' })).toBe(true);
  });

  it.each(['frontLineOverlay', 'mapMarkerOverlay', 'mapLabelOverlay'])(
    '%s only draws through the gate',
    (name) => {
      const source = readFileSync(resolve(process.cwd(), `src/render/${name}.ts`), 'utf8');
      expect(source).toContain("from './overlayGate'");
      expect(source).toMatch(/if \(framePainted\(this\)\) draw\w+\(this, args\[0\]\);/);
    },
  );
});
