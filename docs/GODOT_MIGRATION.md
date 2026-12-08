# AUREXIS Godot Migration

AUREXIS is being rebuilt on Godot 4.7 in `godot/` while the existing TypeScript/Capacitor game remains buildable. This keeps `main` usable during the migration and lets the new engine client grow until it can replace the old one.

## Integrated stack

| Tool | Use in AUREXIS Godot |
| --- | --- |
| JoltPhysics | Godot 4 built-in 3D physics backend for collisions, projectile impacts and future vehicle contact. |
| Terrain3D | World terrain, heightmaps, biome textures and foliage once the addon is fetched into `godot/addons`. |
| Effekseer | Explosions, missile trails, smoke and fire through EffekseerForGodot4. |
| godot_voxel | Operational deformation layer: craters, fortifications, tunnels and destructible tactical terrain. |
| RecastNavigation | Godot NavigationServer3D navmesh baking for ground formations and logistics convoys. |
| meshoptimizer | Godot import LOD plus `gltfpack` optimization for GLB assets before Android export. |
| Material Maker | Offline source for custom PBR terrain, facility and unit textures. Exports go to `godot/art/material_maker`. |
| TerraForge3D | Offline macro world heightmaps and biome masks. Exports go to `godot/art/terraforge`. |

## Current state

The first commit is a bootstrapped Godot project with adapters for all 8 tools. Each adapter has a fallback so the project opens before binary addons are downloaded. This is not the finished game yet. It is the new engine foundation.

## Next steps

1. Fetch binary addons and tools with `node tools/fetch-godot-stack.mjs`.
2. Add Godot data export so `godot/data/*.json` mirrors the existing `data/*.json` for Android export.
3. Replace fallback terrain with Terrain3D + TerraForge heightmap.
4. Replace fallback VFX with Effekseer effects authored for AUREXIS.
5. Convert unit/building assets to GLB and run the meshoptimizer/gltfpack pipeline.
6. Port the deterministic simulation systems from TypeScript into Godot scripts.
