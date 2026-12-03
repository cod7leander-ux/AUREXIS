# AUREXIS — Phase 1 Implementation Report

Date: 2026-12-03
Scope: complete Phase 1 foundation for a data-driven, mobile-first, real-world top-down 2D RTS.

---

## 1. What was built

A playable, deterministic strategy game foundation with:

- A generated Earth-scale world (240 × 120 grid, 1.5° cells, 40075 km wide) with terrain, country claims, regions, cities, roads and coastlines.
- A complete simulation loop with economy, production, research, military units (ground, air, naval, air defence), weapons, combat, logistics, capture, diplomacy, weather, world events, fog of war/sensors and a three-layer AI.
- A Canvas 2D renderer with camera, layered drawing, chunk caching, fog, units, cities, roads, selection and minimap.
- A UI shell with nine panels, modals, toasts, save/load, settings, language switching and a debug overlay.
- Data-driven audio synthesis, VFX and animation systems.
- English and Persian (RTL) localization with full key parity.
- Versioned save/load with migration, localStorage slots and text export/import.
- Content tooling: world generation, asset registry generation, deep validation, sample Phase 2 asset package.
- 77 automated tests across nine files, a passing typecheck and a production build.

The dev dataset ships 9 countries, 28 regions, 42 cities, 28 unit definitions, 17 building definitions, 17 weapons, 10 sensors, 14 technologies, 10 events and 134 asset contract entries. The architecture is not limited to these counts.

---

## 2. Repository structure

```
data/                     content JSON, generated world/roads, sample asset package
src/core/                 rng, scheduler, clock, events, registry, log, util
src/data/                 schema, content bundle, database builder, validation
src/geo/                  lat/lon <-> world km <-> grid transforms
src/world/                world map, game state, relations, AI state
src/sim/                  movement, pathfinding, combat, capture, sensors,
                          logistics, economy, production, research, diplomacy,
                          weather, events, units, context, simulation
src/ai/                   strategic, operational, tactical, registration
src/render/               camera, renderer (chunk cache, layers, minimap)
src/input/                pointer/touch/wheel/pinch/box/order input
src/ui/                   DOM helpers, full game UI
src/assets/               asset registry, contract validation, package import
src/audio/                WebAudio synthesis from data definitions
src/vfx/                  data-driven effects
src/animation/            animation clocks/easing
src/i18n/                 i18n core, en.json, fa.json
src/save/                 serialize, migrate, slots, export/import
src/debug/                developer overlay
src/app.ts, main.ts       bootstrap, loop, shell wiring
tools/                    worldgen, asset gen, validate, sample assets
tests/                    nine Vitest files
docs/                     architecture, schemas, asset contract, content, testing
index.html, styles.css    entry point + mobile-first theme
```

---

## 3. Systems and how they work

### World and geography
Coordinates: lat/lon → world kilometres → grid → screen. Grid cells carry terrain, country claim and region index. Regions are Voronoi anchors inside claimed land, assigned per country. Adjacency, coast flags and region→city links are derived once. Roads rasterise onto the grid and reduce movement cost. `ownerId` is the sovereign claim; `controllerId` changes through capture.

### Time and scheduling
1 tick = 1 in-game minute. The real-time loop converts frames to ticks (8 ticks/s × speed, max 40/frame). A central scheduler runs systems on fixed cadences: movement/combat every tick; capture/sensors every 15; logistics/production/research every 60; economy/weather/events/diplomacy daily; AI strategic daily, operational every 6 h, tactical as needed. The scheduler measures per-task cost for the debug overlay.

### Economy
Daily income from population, resource buildings and trade; maintenance upkeep; stability and bankruptcy penalties; per-resource stock accounting. The UI shows income, expenses and stocks.

### Military and combat
Units are instances of data definitions with domain (land/air/sea), weapons, sensors, armour, morale, readiness, fuel and ammunition. Combat resolves by range, accuracy, salvo, penetration vs armour, terrain cover, morale/readiness and tech modifiers. Air defences use `targets: ["air"]` and `antiAirMultiplier`; static SAM/naval batteries fire independently. Spatial hashing keeps target search local.

### Movement
A* over the grid with domain passability, terrain cost, road bonus, operational range, fuel burn and path smoothing; move/attack/capture/hold orders; arrival and stop.

### Logistics
Supply propagates from city hubs and large supply buildings through the region graph. Units draw fuel/ammo from national stocks; low supply degrades readiness and morale, then destroys equipment. Regional supply is shown in the UI.

### Capture
Hostile capture-capable units contest control. Undefended regions fall at the configured rate; defenders slow or reverse it. A captured region flips its cities, buildings and ownership, emits events and updates stats.

### Production and research
Facilities gate what can be built in each city; queues consume resources, advance hourly and spawn finished units at the city. Research has prerequisites, cost, time, one project at a time and applies modifiers to combat, detection, logistics, economy, research and production.

### Diplomacy
War, peace, alliances, sanctions, trade, gifts and opinion. Opinion drifts; war weariness accumulates; alliances require positive opinion. AI uses the same public action layer as the player.

### Fog, sensors and weather
Per-country visibility grid with current/remembered states. Sensors have type, range, detection and terrain penalty; sonar is sea-only. AI receives contacts, not the full map. Weather changes daily per region and affects detection and air operations.

### AI
- **Strategic:** focus, threat, force composition, research priority, diplomacy, attack/defend objectives (adjacent regions and enemy contacts).
- **Operational:** assigns units to objectives, queues production toward the desired composition, reinforces and retreats.
- **Tactical:** target selection and engagement posture.

The player country is AI-excluded; other countries run autonomously.

### Rendering and UI
Layered Canvas 2D: terrain chunks, political overlay, roads, borders, cities, units, selection, fog, VFX. Terrain/political layers are cached in offscreen canvases and invalidated on capture. LOD reduces unit detail with zoom; minimap mirrors the map and supports navigation. UI is framework-free DOM with nine tabs, contextual orders, modals (country select, saves, settings, menu), toasts and a debug overlay. Mobile layout stacks the map and panel with a bottom sheet.

### Audio, VFX, animation, i18n
Audio is synthesized (oscillators/noise) from data definitions so the game has sound without files; Phase 2 can point entries at audio files. VFX are data-defined particles. i18n has English and Persian catalogs with RTL switching, interpolation, number formatting and a missing-key fallback.

### Saves
Full `GameState` serialization with base64 typed arrays, format/state versions, migration hook, localStorage slots, autosave every two in-game days, export/import as JSON text, and camera view metadata.

### Assets
A single registry of 134 asset IDs with contract dimensions, pivots, fallbacks and notes. `AssetManager` loads files when present, falls back procedurally otherwise, reports missing assets, validates packages and imports a Phase 2 manifest without code changes.

### Tooling
- `npm run worldgen` regenerates the terrain map from claims.
- `npm run validate` performs deep reference/cycle/map/asset validation.
- `npm run sample-assets` writes a manifest and placeholder images for Phase 2 pipeline testing.

---

## 4. Verification performed

| Check | Result |
| --- | --- |
| `npx tsc --noEmit` | Pass (0 errors) |
| `npm test` (Vitest) | 9 files, 77 tests, all pass |
| `npm run validate` | No errors; no warnings |
| `npm run build` | Pass; `dist/` JS 293 kB (72 kB gzip), CSS 13 kB (3.4 kB gzip) |
| Dev server | Runs on `0.0.0.0:3000`; HTTP 200 through the preview hostname |
| Browser smoke | Country selection rendered, campaign started, speed control advanced the clock from 1 Mar to 2 Mar 2027, date chip and economy values updated, no console errors (only a missing favicon 404) |

Automated coverage includes economy, production, research, diplomacy, movement/pathfinding, combat (including anti-air and capture), logistics, save/load round-trips, legacy migration, determinism, AI behaviour, a multi-day integration run, localization parity, content validation failures and Phase 2 package import.

Not verified automatically: pixel-perfect rendering, touch gestures, WebAudio output quality, and every UI panel/button path. The browser smoke test covered the campaign start, speed controls, HUD updates and base rendering only.

---

## 5. Known limitations

1. **Dev dataset, not full Earth.** The engine supports full Earth scale and arbitrary country counts, but the shipped content is 9 countries/28 regions. Expanding is data-only work.
2. **Coarse geography.** The 1.5° grid (≈167 km cells) and simplified claim polygons make coastlines and borders blocky and snap a few coastal cities. Rendering shows large cells at regional zoom.
3. **Placeholder art and synthesized audio.** There are no final sprites, tilesets or sound files; everything renders with fallbacks. This is intentional for Phase 1.
4. **AI is heuristic.** It plans objectives and compositions credibly but has no long-horizon power projection, naval invasion planning or coalition coordination.
5. **Combat abstraction.** No projectile simulation, line of sight, fortification levels or combined-arms stacking beyond weapon/armour/cover modifiers.
6. **Logistics abstraction.** No individual convoy entities or interdiction of specific routes; supply is a regional field.
7. **Air/naval depth.** Air units have basing and range but no sortie generation or runway damage; naval units have no transport/amphibious loading.
8. **Diplomacy breadth.** No treaties with timed terms, coalition war entry or peace conferences.
9. **No scenario/campaign scripting.** Only the generated sandbox campaign exists.
10. **No multiplayer or persistence server.** Saves are local files.
11. **Performance.** Chunk caching and LOD are in place, but there has been no profiling on low-end mobile devices; very large unit counts may need further culling/batching.

---

## 6. Deferred to Phase 2 and beyond

- Final art package (units, buildings, terrain, flags, icons, UI) and final audio.
- Full country/region/city dataset for the whole world.
- Campaigns, scenarios, objectives, historical starts and win conditions.
- Deeper air/naval warfare (sorties, carriers, amphibious operations, submarines).
- Diplomacy treaties, war coalitions, UN-style resolutions.
- AI improvements: operational planning with fronts, naval invasions, coalition coordination.
- Multiplayer/netcode or server-authoritative persistence.
- Accessibility pass (screen-reader semantics, colour-blind palettes, remapping).
- Performance profiling and mobile-device tuning.
- Mod packaging/loading from disk or URL.

---

## 7. Phase 2 asset replacement procedure

The asset layer is already wired for drop-in art.

1. **Read the contract:** `docs/ASSET_CONTRACT.md` lists every ID, type, dimension and pivot.
2. **Produce files** into `public/assets/{units,buildings,terrain,icons,flags,vfx,audio,ui}/` using the exact asset IDs as filenames (e.g. `unit.mbt.png`).
3. **Create `public/assets/manifest.json`:**

   ```json
   {
     "name": "AUREXIS Phase 2",
     "version": 1,
     "assets": [
       { "id": "unit.mbt", "path": "./assets/units/unit-mbt.png", "width": 64, "height": 64, "pivot": { "x": 0.5, "y": 0.5 } }
     ]
   }
   ```

4. **Load it** in the app (or a dev-only import button) with `AssetManager.importPackage(manifest)`; the registry matches IDs, validates dimensions, loads images and registers them for rendering.
5. **Verify:** `npm run dev` + browser; console reports loaded/missing counts. `npm test` verifies IDs, dimensions and file presence for the sample package.
6. **No core changes are required.** Gameplay, UI and renderer already consume asset IDs; only paths/manifests change. If an asset is missing, the procedural fallback stays active.

The repository includes `data/sample-assets/` (8 assets: ground, air, naval, air-defence, building, terrain, icon, VFX) generated by `npm run sample-assets`, and tests import it through the real pipeline. This is the "sample asset package imports without core changes" compatibility check.

---

## 8. How to run

```bash
npm install
npm run dev       # game at http://localhost:3000
npm test
npm run validate
npm run build
```
