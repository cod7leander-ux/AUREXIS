# AUREXIS Architecture

## Goals

1. **Data-driven.** Gameplay code never names a country, unit, vehicle or weapon. Every actor is an instance of a definition loaded from `data/`.
2. **Deterministic.** Same seed + same inputs = same outcome. No `Math.random()` in simulation code; all randomness flows through a seeded `Rng` stored in `GameState`.
3. **Headless.** The simulation core has no DOM dependency and runs in Vitest, Node tools and (potentially) a server.
4. **Mobile-first.** One canvas, throttled DOM updates, chunk-cached map drawing, no framework runtime.
5. **Phase 2 ready.** Content and assets have stable IDs and validation so art can be dropped in without touching code.

## Layers

```
┌──────────────────────────────────────────────────────────────┐
│ UI (src/ui, src/styles.css)   Canvas renderer, camera, input  │
├──────────────────────────────────────────────────────────────┤
│ Presentation: renderer, VFX, audio, animation, i18n, debug    │
├──────────────────────────────────────────────────────────────┤
│ Simulation: systems + scheduler + AI (framework-free)         │
├──────────────────────────────────────────────────────────────┤
│ World state: GameState, WorldMap, save/load                   │
├──────────────────────────────────────────────────────────────┤
│ Data: schema, content bundle, validated database              │
└──────────────────────────────────────────────────────────────┘
```

Dependencies point downward only. The renderer may read simulation state; the simulation never imports presentation modules.

## Coordinate chain

`lat/lon` → `world km` (equirectangular, 40075 km × 20037 km) → `grid cell` (240 × 120, 1.5°) → `screen px`.

- `src/geo/coords.ts` contains the pure transforms and the grid geometry.
- Distances in the simulation are kilometres.
- The camera works in world kilometres; zoom is kilometres-to-pixels.
- The map is finite in X (wraps are avoided for gameplay clarity) and clamped in Y.

## Time model

- 1 tick = **1 in-game minute**.
- `SimClock` owns date, tick, total minutes and speed. `GameState.clock` mirrors it for saves.
- The render loop converts real time into ticks: `8 ticks/s × speed`, capped at 40 ticks per frame to avoid death spirals.
- `Scheduler` runs systems on explicit cadences:

| Cadence | Systems |
| --- | --- |
| 1 tick | movement, combat |
| 15 ticks | capture, sensors/fog |
| 60 ticks | logistics, production, research |
| 1440 ticks (daily) | economy, weather, events, diplomacy |
| AI | strategic daily, operational every 6 h, tactical as needed |

The scheduler measures exponential moving-average cost per task; the debug overlay displays it.

## World model

- `WorldMap` is built from a generated terrain grid (`data/map/world.json`) plus country claim polygons.
- Each grid cell knows its terrain, country claim and region index.
- Regions are Voronoi anchors inside claimed land; cells are assigned to the nearest anchor of the claiming country.
- `RegionState.ownerId` is the legitimate claim; `controllerId` changes during war. Cities flip with their region.
- Region adjacency, coastal flags and region→city lists are derived once at database build time and cached.
- Roads are rasterised onto grid cells and reduce movement cost.

The dev world contains 9 countries, 28 regions, 42 cities and 40 road links; the model supports arbitrary counts.

## Simulation systems

- **Movement** (`movement.ts`): A* over the grid with domain-specific passability, road bonuses, terrain cost, operational range, fuel burn, path smoothing, arrival, hold/stop.
- **Combat** (`combat.ts`): generic weapon resolution — range, accuracy, salvo, penetration vs armour, cover, morale, readiness, tech modifiers, anti-air multipliers. Spatial hash narrows target search. Static defences (SAM/naval batteries) fire as separate sources.
- **Capture** (`capture.ts`): hostile units in a region contest control; undefended regions fall at a data-tuned rate; transferring a region flips its cities and buildings.
- **Sensors/fog** (`sensors.ts`): per-country visibility grid (0 hidden, 1 seen, 2 visible now), sensor ranges, terrain masking approximations, contacts for AI, sonar limited to sea.
- **Logistics** (`logistics.ts`): supply sources propagate through the region graph; units draw fuel/ammo from national stocks; low supply degrades readiness/morale and eventually equipment.
- **Economy** (`economy.ts`): daily income from population/buildings/trade, upkeep, stability, bankruptcy.
- **Production** (`production.ts`): facility capacity, queue progress, resource costs, spawn at the producing city, cancel/refund.
- **Research** (`research.ts`): prerequisites, cost/time, modifiers recomputation, one project at a time.
- **Diplomacy** (`diplomacy.ts`): war, peace, alliances, sanctions, trade, gifts; opinion drift and war weariness.
- **Weather** (`weather.ts`): per-region daily conditions that modify detection and air operations.
- **Events** (`events.ts`): weighted random world events with cooldowns, one-shots and timed modifiers.

## AI

Three layers, all reading the same state:

1. **Strategic** (`ai/strategic.ts`): focus (economy/military/research/defense), threat assessment, force composition, research choice, diplomacy, and campaign objectives (attack/defend regions, adjacent or from contacts).
2. **Operational** (`ai/operational.ts`): turns objectives into unit assignments, queues production toward the desired composition, routes reinforcements, retreats damaged formations.
3. **Tactical** (`ai/tactical.ts`): per-engagement target selection and posture (engage/retreat/hold).

The player country is excluded from AI control. AI perception is limited to its contacts, not the full map.

## Rendering

`Renderer` draws in layers: ocean/terrain chunks, political overlay, roads, region borders, cities, units, selection, fog, VFX.

- Terrain and political overlays are cached in offscreen chunk canvases and only redrawn when invalidated (`invalidatePolitical()`).
- Fog is drawn from the per-country visibility grid at chunk resolution.
- Units are culled by view rectangle and drawn with level-of-detail: shapes at far zoom, sprites when available, labels when close.
- The minimap renders the same data at low resolution and supports click-to-navigate.
- All colors come from content (country color, terrain color, asset fallback color).

## UI and input

The UI is framework-free DOM built with small helpers (`el`, `row`, `section`, `button`). Tabs: Selection, Overview, Armed forces, Production, Research, Diplomacy, Economy, Logistics, Intelligence. Panels refresh on a throttled timer and on simulation events. Modals cover country select, save/load, settings and the main menu. Toasts surface notifications.

Input supports mouse, touch, wheel, pinch, box selection and an order mode. Tap hit-testing uses the renderer's screen-space unit query.

## Saving

`save/saveGame.ts` serialises the whole `GameState` (typed arrays base64-encoded), plus camera view and metadata. Saves carry a format version and a state version; `migrate()` is the single place to add future upgrades. Slots live in `localStorage`; export/import moves saves as JSON text. Loading rebuilds the database context and all derived indices.

## Extension points

- New unit/building/weapon/tech/country/region/city/event: add JSON, run `npm run validate`.
- New map: regenerate `data/map/world.json` or replace it with any grid using the documented legend.
- New mechanics: add a system module, register it in `simulation.ts` with a cadence, and emit events for UI/VFX/audio.
- Phase 2 art: drop files matching `docs/ASSET_CONTRACT.md`; no code changes required.
