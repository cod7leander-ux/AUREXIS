# Adding Content

All new content is JSON plus localization keys. No gameplay file needs editing, provided
the referenced definitions already exist.

## Before you start

```bash
npm run validate   # catches broken references early
```

`validateContent()` checks every cross-reference (weapons, sensors, techs, buildings,
assets, cities, regions, countries), tech prerequisite cycles, map rows, production
consistency and asset contract IDs.

## Add a unit

1. Add the definition to `data/units.json`:

```json
{
  "id": "unit.ifv",
  "nameKey": "unit.ifv",
  "category": "ground",
  "domain": "land",
  "role": "ifv",
  "cost": { "money": 2600, "manpower": 180, "industry": 120, "materials": 90, "fuel": 40 },
  "buildTimeHours": 28,
  "maintenance": 5,
  "hp": 300,
  "armor": 55,
  "speedKmh": 65,
  "operationalRangeKm": 500,
  "fuelCapacity": 900,
  "ammoCapacity": 260,
  "supplyUse": 2,
  "sensorIds": ["sensor.visual", "sensor.ir"],
  "weaponIds": ["weapon.cannon.30"],
  "requiresTechs": [],
  "producedBy": ["building.vehicle_factory"],
  "stealth": 0.04,
  "visionKm": 25,
  "canCapture": true,
  "transportCapacity": 6,
  "visualAssetId": "unit.ifv",
  "audioPrefix": "audio.vehicle",
  "aiWeight": 1.6,
  "crew": 3,
  "tags": ["armor", "ifv"]
}
```

2. Add the building→unit link in `data/buildings.json` (`producesUnits`).
3. Add an asset entry in `data/assets.json` with a fallback colour/shape.
4. Add `unit.ifv` to `src/i18n/locales/en.json` and `fa.json`.
5. Add the unit to a country's `startingForces` or research/build it in game.
6. Run `npm run validate && npm test`.

## Add a country

Add a `country.*` definition with a `territory` polygon ring (`[lon, lat]`), a capital
city, starting resources/techs/forces and an AI profile. Then add at least one region whose
`countryId` matches, and cities in that region. If the polygon has no land cells, the
validator reports the country as empty.

Use `npm run worldgen` afterwards only if you want the terrain/coastline regenerated; the
claim itself is enough for ownership.

## Add a region or city

Regions need an `anchor` inside claimed land and a `populationShare`; cities need
coordinates inside or near their country's claim (coastal cities snap to the nearest
claimed cell and log a warning if the snap is over 250 km). City `buildings` must exist,
and production cities need the relevant factory.

## Add a technology

Add prerequisites and effects; effects feed `recomputeModifiers()` and apply to combat,
detection, logistics, economy, research and production. Reference it from units/buildings
via `requiresTechs`. Cycles are rejected by the validator.

## Add an event

Use `weight`, `minDay`/`maxDay`, optional `once`, `conditions` and `effects`. Effects can
modify resources for a country, stability or relations, with an optional duration in days.
Add title/body localization keys.

## Add localization

Add the key to both `en.json` and `fa.json`. The i18n test fails if the Persian catalog is
missing a key, if either catalog has an empty string, or if interpolation placeholders
(`{name}`) differ between locales.

## Add a mechanic

1. Create `src/sim/<system>.ts` exporting an update function that takes `GameContext`.
2. Register it in `src/sim/simulation.ts` with an explicit cadence.
3. Read content through `ctx.db` registries; never hardcode IDs of countries/units.
4. Emit events (`ctx.events.emit`) for UI/VFX/audio instead of importing presentation.
5. Add tests under `tests/`.
6. Document the cadence and mechanics in `docs/ARCHITECTURE.md`.

## Determinism rules

- Never call `Math.random()`; use `ctx.rng`.
- Never depend on wall-clock time in the simulation; use `ctx.clock.tick`.
- Iterate arrays/maps deterministically (insertion order or sorted keys).
- Keep all state inside `GameState` so saves reproduce it exactly.
