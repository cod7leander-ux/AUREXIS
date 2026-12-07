/**
 * Shared gate for the presentation overlays (borders, markers, labels).
 *
 * Renderer.render() returns early on a static frame (paused game, unchanged
 * camera, fog and selection) and deliberately leaves the previous pixels on the
 * canvas. Anything drawn after it on such a frame lands on top of the overlay
 * pixels from the last painted frame, so translucent fills, glows and text
 * shadows stack until they turn opaque.
 *
 * The renderer resets its private staticFrames counter to 0 whenever it paints
 * and increments it whenever it skips. Overlays must therefore draw only when
 * the counter is 0. A renderer without the counter is treated as painted so an
 * unexpected renderer shape can never hide the overlays.
 */
export function framePainted(renderer: object): boolean {
  const frames = (renderer as { staticFrames?: unknown }).staticFrames;
  return typeof frames !== 'number' || frames === 0;
}
