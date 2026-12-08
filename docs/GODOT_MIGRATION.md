# AUREXIS Godot Migration

AUREXIS is being rebuilt on Godot 4.7 in `godot/` while the existing TypeScript/Capacitor game remains buildable. The new client shares the authoritative gameplay data and is validated independently in CI.

## Integrated stack

| Tool | Use in AUREXIS Godot |
| --- | --- |
| JoltPhysics | Godot 4 built-in 3D physics backend for collisions, projectile impacts and vehicle contact. |
| Terrain3D | World terrain, heightmaps, biome textures, ocean and foliage. The pinned native addon is installed and class-checked in CI. |
| Effekseer | Explosions, missile trails, smoke and fire. The pinned native plugin is installed and class-checked in CI. |
| godot_voxel | Operational deformation layer for craters, fortifications, tunnels and destructible tactical terrain. |
| RecastNavigation | Godot NavigationServer3D navmesh baking for ground formations and logistics convoys. |
| meshoptimizer | Godot import LOD plus `gltfpack` optimization for GLB assets before Android export. |
| Material Maker | Offline source for custom PBR terrain, facility and unit textures. Exports go to `godot/art/material_maker`. |
| TerraForge3D | Offline macro world heightmaps and biome masks. Exports go to `godot/art/terraforge`. |

## Reproducible runtime addon installation

Run:

```bash
bash tools/install-godot-runtime-addons.sh
```

The installer downloads exact Terrain3D 1.1.0 and EffekseerForGodot4 1.80.5.1 release archives, verifies their published SHA-256 checksums, and copies only their addon directories into `godot/addons`. Downloads and extracted binary addons remain ignored by Git; CI performs the same installation before importing the project. `RuntimeAddonsSmoke.gd` then requires the native classes and instantiates Terrain3D, so fallback-only builds cannot report green.

## Current migration state

The Godot client has real data loading, country selection, economy, production, movement, combat, diplomacy, save/load, portrait UI, day/night atmosphere and an origin-locked fighter catalogue. Terrain3D and Effekseer now have reproducible native installation and CI verification; the next terrain stage generates Terrain3D regions from the AUREXIS world map instead of rendering the prototype mesh.

## Pipeline order

1. Install runtime addons with `tools/install-godot-runtime-addons.sh`.
2. Stage gameplay data with `node tools/sync-godot-data.mjs`.
3. Generate Terrain3D world regions and biome control maps from `world.json` and TerraForge outputs.
4. Author AUREXIS PBR materials in Material Maker and retain source graphs.
5. Convert unit/building assets to GLB and run the meshoptimizer/gltfpack pipeline.
6. Author combat effects in Effekseer and retain editable source effects.
7. Add godot_voxel deformation after the strategic terrain path is stable.
