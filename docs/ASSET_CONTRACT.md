# Asset Contract

The game refers to art only by stable IDs from `data/assets.json`. Gameplay never
loads files directly; `AssetManager` resolves an ID to an image if one exists and
otherwise reports a fallback so Phase 1 runs without final art.

## Registry fields

| Field | Meaning |
| --- | --- |
| `id` | Stable asset id, also the manifest key (`unit.mbt`, `flag.usa`, `icon.resource.money`) |
| `type` | `sprite`, `icon`, `tileset`, `vfx`, `sound`, `music`, `ui` |
| `path` | Relative path once art exists; `null` means fallback only |
| `width`, `height` | Contracted display size in pixels (source may be larger) |
| `pivot` | Normalised origin, `{x: 0.5, y: 0.5}` is centred |
| `fallback` | Procedural representation: `shape`, `color`, `accent` |
| `notes` | Human guidance for the artist |

## Directory layout (Phase 2)

```
public/assets/
  units/<id>.png             transparent, top-down, north-up
  buildings/<id>.png
  terrain/<id>.png           seamless tiles
  icons/<id>.png
  flags/<id>.png
  vfx/<id>.png               horizontal sprite sheet
  audio/<id>.ogg             or .wav
  ui/<id>.png
manifest.json
```

`manifest.json`:

```json
{
  "name": "AUREXIS art package",
  "version": 1,
  "assets": [
    { "id": "unit.mbt", "path": "./assets/units/unit-mbt.png", "width": 64, "height": 64, "pivot": { "x": 0.5, "y": 0.5 } }
  ]
}
```

Supported extensions: `width`, `height`, `pivot`, `frames` (animation frames), `lod`
(lower-detail variants).

## Dimensions

| Type | Contract |
| --- | --- |
| Unit sprites | 64×64 display, 128×128 source recommended, centred pivot |
| Buildings | 96×96 display |
| Terrain tiles | 256×256, seamless |
| Icons | 32×32 |
| Flags | 64×40 |
| VFX sheets | horizontal, 128 px frame height |
| UI | as declared in `assets.json` |

Mismatches are warnings, not errors: the renderer scales to the contracted box.

## Art direction

- Top-down orthographic, north-up, no perspective or drop shadows baked in.
- Consistent light from the north-west, 10–15 % ambient occlusion at the base.
- Muted, readable palette; country colour must remain distinguishable underneath.
- Avoid text inside sprites; labels are drawn by the renderer.
- Preserve alpha; no fake checkerboard "transparency".

## Import and validation

Programmatic import (used by the test suite):

```ts
const assets = new AssetManager(db);
const result = await assets.importPackage(manifest);
// result.ok, result.warnings, result.report { loaded, errors, missing }
```

The import path is unchanged between Phase 1 and Phase 2: package entries are matched
against `data/assets.json`, loaded, and registered in the VFX/render fallback chain.
`validatePackage()` performs metadata-only checks and is safe in Node.

## Fallbacks (Phase 1 behaviour)

When an asset has no file or fails to load:

- Units draw as domain/role-coloured markers with a directional notch.
- Buildings draw as the fallback rectangle with an accent stripe.
- Terrain uses `terrain.color`; the political overlay uses country colours.
- Audio is synthesised from the audio definition; no files are required.
- VFX are procedurally drawn particles.

Missing assets are logged once and counted in the load report; the game never crashes or
blocks on art.

## Workflow for the artist / Phase 2

1. Export art at the contracted size into `public/assets/...`.
2. Add or update the matching entry in `manifest.json` (same ID).
3. Run `npm run dev`, open the debug overlay (`~`) and check the load report in the console.
4. Run `npm test` — the package tests verify IDs, dimensions and file presence.
5. Do not rename IDs; add aliases as new assets instead.
