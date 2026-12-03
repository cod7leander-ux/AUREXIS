# AUREXIS

A data-driven, real-world, top-down 2D military strategy game. Mobile-first, deterministic simulation core in TypeScript with a Canvas 2D renderer.

Phase 1 implements the complete game foundation: world model, economy, military, combat, logistics, diplomacy, three-layer AI, fog of war, production, research, save/load, UI, audio/VFX, localization and content tooling. The art pipeline is Phase 2; the game runs now with procedural fallbacks and a sample Phase 2 package proves the integration path.

## Quick start

```bash
npm install
npm run dev       # http://localhost:3000
```

Other scripts:

| Script | Purpose |
| --- | --- |
| `npm run build` | Typecheck + production build to `dist/` |
| `npm run typecheck` | `tsc --noEmit` |
| `npm test` | Vitest suite (77 tests) |
| `npm run validate` | Deep content validation (references, cycles, assets) |
| `npm run worldgen` | Regenerate `data/map/world.json` from country claims |
| `npm run sample-assets` | Regenerate the Phase 2 sample asset package |

## Controls

- **Tap / click** a region or unit to inspect and select it.
- **Drag** the map to pan; **wheel / pinch** to zoom.
- **Shift + tap** adds to the selection.
- **Drag a box** in select mode to select multiple units.
- Order buttons: **Move**, **Attack**, **Capture**, **Hold** (order mode then tap the target).
- **Space** pause/resume, **1–4** speed, **Esc** menu, **`** debug overlay.
- Save / load through the top bar and menu. Autosave runs every two in-game days.

The UI ships in English and Persian (RTL); the language switch lives in the menu.

## Project layout

```
data/                  All content definitions (JSON), generated map, sample asset package
src/core/              RNG, scheduler, clock, event emitter, registry, logging, utilities
src/data/              Schema, content bundle, database builder, deep validation
src/geo/               Coordinate chain: lat/lon <-> world km <-> grid <-> screen
src/world/             World map, game state, region/city ownership
src/sim/               Deterministic systems (movement, combat, economy, logistics, ...)
src/ai/                Strategic, operational and tactical AI layers
src/render/            Camera, chunk-cached Canvas 2D renderer, minimap
src/input/             Pointer, wheel, pinch, box selection and order modes
src/ui/                Framework-free UI shell: tabs, panels, modals, toasts
src/assets/            Asset registry, contract validation, Phase 2 package import
src/audio/             Procedural WebAudio synthesis driven by data definitions
src/vfx/               Data-driven VFX system
src/animation/         Shared animation clocks and easing
src/i18n/              Localization catalogs (en, fa) with RTL switching
src/save/              Versioned saves, migration, localStorage slots, export/import
src/debug/             Developer overlay (timings, AI state, clock controls)
tools/                 worldgen, asset generation, content validation, sample assets
tests/                 Unit, system, integration, save and content tests
docs/                  Architecture, schemas, asset contract, testing, report
```

## Documentation

- [Architecture](docs/ARCHITECTURE.md)
- [Data schemas](docs/DATA_SCHEMAS.md)
- [Asset contract](docs/ASSET_CONTRACT.md)
- [Adding content](docs/ADDING_CONTENT.md)
- [Testing](docs/TESTING.md)
- **[Implementation report](docs/IMPLEMENTATION_REPORT.md)**

## Status

Phase 1 is feature-complete for the systems listed above and verified by a passing typecheck, production build, 77-test suite and content validation. Phase 2 work is intentionally deferred: final art, sound files, scenario/campaign scripting, multiplayer, and a full 200-country content set. See the implementation report for the exact list of limitations and deferred items.
