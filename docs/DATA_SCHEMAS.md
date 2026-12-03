# Data Schemas

All content lives in `data/*.json`. The authoritative TypeScript interfaces are in
`src/data/schema.ts`; this document explains the intent and the required fields.
`npm run validate` checks every reference, cycle, range and asset link described here.

## Conventions

- IDs are stable, lowercase, dot-namespaced strings: `unit.mbt`, `country.usa`,
  `region.usa_west`, `city.denver`, `weapon.cannon.120`, `tech.composite_armor`.
- Name keys (`nameKey`) point at localization entries, not literal text.
- Costs are `{ [resourceId]: number }`.
- Time is in hours unless the field says otherwise.
- Distances are kilometres; speeds km/h.
- No definition may reference a country directly. A unit is available to whoever
  owns the required technology and facility.

## resources.json

| Field | Type | Notes |
| --- | --- | --- |
| `id` | string | `resource.money` style |
| `nameKey` | string | |
| `category` | string | currency, fuel, material, manpower, energy, strategic |
| `icon` | string | asset id |
| `basePrice` | number | trade value |
| `strategic` | boolean | highlighted in UI |

Eight resources ship: money, fuel, ammunition, materials, manpower, energy, rare earths, industry.

## terrain.json

| Field | Type | Notes |
| --- | --- | --- |
| `id` | string | Must equal `code` |
| `code` | string | plains, forest, desert, mountain, tundra, jungle, ocean, coast, urban |
| `symbol` | string | one character used by the map file |
| `nameKey` | string | |
| `moveCost` | number | multiplier (1 = road speed baseline) |
| `passableLand` / `passableSea` | boolean | movement domain |
| `cover` | number | 0..1 damage reduction input |
| `vision` | number | detection multiplier |
| `color` | hex | minimap/renderer fallback |
| `supply` | number | supply throughput multiplier |

## weapons.json

`targets` is a domain list (`land`, `air`, `sea`). Combat uses only these fields, so a new
weapon needs no code.

| Field | Type | Notes |
| --- | --- | --- |
| `id`, `nameKey` | string | |
| `category` | string | cannon, machinegun, sam, aam, atgm, artillery, torpedo, bomb |
| `targets` | Domain[] | who it can hit |
| `rangeKm`, `minRangeKm` | number | |
| `damage`, `penetration` | number | |
| `accuracy` | 0..1 | |
| `salvo` | number | shots per engagement |
| `ammoPerSalvo` | number | consumed per volley |
| `reloadMinutes` | number | cooldown |
| `antiAirMultiplier` | number? | applied vs air targets |
| `interceptsAir` | boolean? | used by air defence |
| `maxAltitude` | number? | metres |
| `vfxId`, `audioEventId` | string | must exist in registries |
| `ammoResource` | string | resource consumed |

## sensors.json

| Field | Type | Notes |
| --- | --- | --- |
| `id`, `nameKey` | string | |
| `type` | radar, visual, ir, sonar, satellite, ew, acoustic | sonar is sea-only |
| `rangeKm` | number | |
| `detection` | number | multiplier |
| `terrainPenalty` | number | how much terrain masks it |

## units.json

| Field | Type | Notes |
| --- | --- | --- |
| `id`, `nameKey`, `category`, `domain`, `role` | string | domain: land/air/sea |
| `cost` | object | resources |
| `buildTimeHours`, `maintenance` | number | |
| `hp`, `armor`, `speedKmh` | number | |
| `operationalRangeKm`, `fuelCapacity`, `ammoCapacity` | number | |
| `supplyUse` | number | logistics load |
| `sensorIds`, `weaponIds` | string[] | must exist |
| `requiresTechs` | string[] | |
| `producedBy` | string[] | building ids that can build it |
| `stealth` | 0..1 | detection modifier |
| `visionKm` | number | |
| `canCapture` | boolean | |
| `transportCapacity` | number | |
| `altitude` | number? | air units |
| `visualAssetId` | string | asset contract id |
| `audioPrefix` | string | base for synthesized audio |
| `aiWeight` | number | AI composition preference |
| `crew`, `tags` | number/string[] | flavour + AI filters |

## buildings.json

Similar shape: `cost`, `buildTimeHours`, `hp`, `requiresTechs`, `producesUnits`,
`producesResources`, `supplyOutput`, `visionKm`, `weaponIds` (static defences),
`constructionSite`, `upgradeTo`. Facilities gate production; resource buildings feed the
daily economy; `supplyOutput ≥ 15` acts as a logistics source.

## techs.json

| Field | Type | Notes |
| --- | --- | --- |
| `id`, `nameKey`, `descriptionKey` | string | |
| `cost` | object | |
| `timeHours` | number | |
| `prerequisites` | string[] | acyclic; validated |
| `effects` | partial modifiers | combat, airCombat, groundCombat, navalCombat, detection, logistics, economy, research, production |
| `unlocks` | string[] | units/buildings for UI display |
| `aiWeight` | number | AI research priority |

## countries.json

| Field | Type | Notes |
| --- | --- | --- |
| `id`, `nameKey`, `color` | string | colour used everywhere |
| `territory` | polygon[][] | `[lon, lat]` rings |
| `capitalCityId` | string | |
| `startingResources` | object | |
| `startingTechs` | string[] | |
| `startingForces` | `{ cityId, units[] }[]` | spawned at campaign start |
| `aiProfile` | string | aggressive, economic, defensive, balanced |
| `population`, `gdp` | number | display + economy |

## regions.json

| Field | Type | Notes |
| --- | --- | --- |
| `id`, `nameKey`, `countryId` | string | |
| `anchor` | `{ lat, lon }` | Voronoi seed inside claimed land |
| `populationShare` | number | sums to ~1 per country |
| `resources` | object | per-day output |
| `terrain` | string | dominant terrain code |
| `strategicValue` | number | AI objective weight |

## cities.json

| Field | Type | Notes |
| --- | --- | --- |
| `id`, `nameKey`, `countryId` | string | |
| `lat`, `lon` | number | snapped to the nearest claimed cell if coastal |
| `population`, `tier`, `economy` | number/string | |
| `coastal` | boolean | |
| `supplyHub` | boolean | acts as a logistics source |
| `buildings` | string[] | initial building definitions at the city |

## events.json

`id`, `nameKey`, `titleKey`, `bodyKey`, `weight`, `minDay`, `maxDay`, `once`,
`conditions` (optional), `effects` (resource modifier, stability, relations), `vfxId`,
`audioEventId`. Effects with a duration create timed modifiers in `eventState.modifiers`.

## assets.json

The asset contract registry — see [ASSET_CONTRACT.md](ASSET_CONTRACT.md).
Fields: `id`, `type`, `path` (null until Phase 2 art exists), `width`, `height`, `pivot`,
`fallback` (`shape`, `color`, `accent`), `notes`.

## vfx.json / audio.json

VFX: `id`, `nameKey`, `frames`, `frameDuration`, `loop`, `scale`, `blend`, `color`.
Audio: `id`, `nameKey`, `kind` (effect/music/ambience/ui), `duration`, `frequencies`,
`waveform`, `gain`, `loop`. Phase 2 may replace synthesis with files by adding paths.

## config.json

`version`, `startDate` (`{year, month, day}`), `playerCountryDefault`, `tuning`:

| Tuning key | Meaning |
| --- | --- |
| `tickMinutes` | always 1 |
| `captureRatePerHour` | control loss speed |
| `supplyRangeKm` | base logistics reach |
| `incomeMultiplier` | global economy scale |
| `upkeepMultiplier` | global upkeep scale |
| `repairRate` | building/unit repair |
| `maxUnitsPerRegion` | AI/stacking guard |

## map/world.json

```json
{ "cols": 240, "rows": 120, "legend": { "p": "plains", ... }, "terrain": ["...", "..."] }
```

`terrain` has exactly `rows` strings of exactly `cols` characters from the legend. It is
generated by `npm run worldgen` from country claims and terrain noise, but any grid in this
format is valid.

## map/roads.json

`{ "a": "city.id", "b": "city.id", "type": "road" | "rail" }[]`.
