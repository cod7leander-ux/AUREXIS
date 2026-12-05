# Rendering and presentation pass

This pass rebuilt the map renderer and the presentation layer (boot, loading,
menu, HUD) without touching simulation, saves, controls or gameplay data.

## What changed

**Terrain is baked once, not every frame.** `src/render/terrain.ts` keeps

- a world layer (1920 × 960, 8 px per 1.5° cell) painted in horizontal strips,
- LOD tiles built lazily around the camera: regional (8 cells @ 64 px) and
  tactical (4 cells @ 146 px),
- an LRU cap on tile pixels, so a long session cannot grow unbounded.

Tiles are now built **row-sliced**: `update()` paints at most 28 pixel rows per
step inside a 5.5 ms budget, so a 340k-pixel tile never lands on one frame.
Unbuilt tiles are covered by the stretched world layer, so panning never shows
a hole.

Cell colour comes from a per-cell LUT (biome × political tint) sampled
bilinearly at a warped position: coastlines and biome edges are continuous
curves instead of the old grid staircase, and the blend is confined to the cell
edge so a cell still reads as one material.

**Fog** (`src/render/fog.ts`) is a cached cell-resolution alpha mask, checksum
polled at most every 180 ms, blurred once and drawn as a single stretched image.
No per-frame `createImageData` and no canvas `filter`.

**Layer order** matches the brief: terrain → coast/borders → roads → cities →
fog → units → effects → UI.

**Draw cost control**: cities, roads and labels are precomputed in world space;
labels are width-cached and capped per quality; units use flat world→screen math
with no per-object allocation; contact scanning is allocation-free.

**VFX** (`src/vfx/vfx.ts`) uses pooled instances, pre-rendered radial sprites and
in-place compaction.

**Adaptive quality** (HIGH/MEDIUM/LOW) is driven by an EMA of frame time and only
affects rendering: DPR cap, label budget, particle cap, tile budget.

**UI** (`src/ui/gameUI.ts`) never rebuilds per frame: the top bar updates in
place from a signature, the command bar and panel re-render only when their
signature changes, the minimap is throttled to 380 ms.

**Loading** is staged and real: splash → essential art → menu, with the campaign
load reporting terrain bake progress, country data, military art and simulation
init separately.

## Measurements

Environment: cloud Linux VM, Chromium headless with software rasterisation
(SwiftShader). **This is not a phone measurement.** No Android device or emulator
is attached to this workspace.

Viewport 412 × 915 CSS px (phone portrait), HIGH quality, campaign running,
177 units on the map.

Pan + zoom sweep, 6 s, camera moving ±220 km and zoom 0.34 → 0.51 (crosses the
world → regional → tactical LOD thresholds):

| metric | value |
| --- | --- |
| frames | 360 |
| average frame | 16.67 ms (60.0 fps) |
| p50 / p95 | 16.7 / 16.7 ms |
| p99 | 16.8 ms |
| worst frame | 16.8 ms |
| frames over 25 ms | 0 |

Steady state after settling (`window.aurexis.perf()`):

| metric | value |
| --- | --- |
| render | 0.2–0.3 ms |
| terrain | 0.0–0.1 ms |
| cities | 0.1 ms |
| units | 0.0–0.2 ms |
| fog | 0.0–0.1 ms |
| minimap | 0.0–0.1 ms |
| draw calls | 72–78 |
| tiles drawn | 6 |
| pending tiles | 0 |
| JS heap | 34.2 MB |

Texture memory: world layer 1920 × 960 × 4 B ≈ 7.4 MB, regional tile
512 × 512 × 4 B = 1.0 MB, tactical tile 584 × 584 × 4 B ≈ 1.4 MB; the LRU cap
keeps the live set around 10 MB.

At a desktop-sized canvas (1536 × 1152 CSS, DPR 2 → 3072 × 2304 backing store)
the same scene reports 30 fps with render time still 0.3 ms, i.e. the frame cost
sits in software rasterisation of the large canvas, not in the renderer's own
JavaScript. A device GPU should be well clear of this; it was not measured.

## Visual audit against the references

Checked by screenshot at 412 × 915 against the five reference images.

| screen | state |
| --- | --- |
| Loading | Structure, panel, progress bar with percentage, four staged rows with icons and per-row state, globe and wordmark all match the reference layout. Backdrop is the campaign map with a scrim. Close. |
| Menu | Arc, gold wordmark, subtitle, five full-width rows with a highlighted campaign row and emblem, language pills, emblem badge, corner frame. Colors, type scale and rhythm were rebuilt from the references. Close. |
| Country select | Functional two-column card grid with population/regions/cities and a per-card action. **Layout does not match** the reference's map-plus-list composition; this is the largest remaining presentation gap. |
| HUD | Two-row top bar (identity/actions, then resource chips), right-hand tool rail, minimap card, bottom command bar with army identity and five category buttons. Matches the reference's arrangement and dark panel treatment. |
| Map at strategic scale | Smooth coastlines, political tint, forest/mountain props, city labels with dark plates, unit faction rings. Terrain is smoother and less detailed than the reference's satellite look: the bake has grain and tonal drift but no per-biome texture at this scale. |
| Map at tactical scale | Urban block art, road and rail lines, crisp unit markers. City blocks are simple rectangles, not the reference's dense fabric. |

The two honest visual gaps are the country-select composition and fine terrain
texture at regional/tactical zoom.

## Acceptance status

- Loading, menu, HUD rebuilt to the reference structure — done, screenshot-checked.
- No dashboard look: presentation is full-bleed art with overlay chrome — done.
- Stable rendering: no frame over 25 ms during a 6 s pan/zoom sweep on this VM.
- Static layers cached, only visible content drawn — done (tiles, fog, cities,
  labels, units all culled).
- Progressive assets, no hot-loop allocation — done (`loadIds`, pooled VFX,
  flat unit loop).
- Typecheck and production build pass; 77 tests in 9 files pass.
- Android `assembleDebug` passed in CI run 15 (commit `a9baabf`, artifact
  `Apps-debug-apk`, 151 MB zip, APK 158 MB); the APK is in `build/aurexis-debug.apk`.
- **Not done:** real-device FPS, startup time, memory and touch testing; no
  Android device is available in this workspace.
