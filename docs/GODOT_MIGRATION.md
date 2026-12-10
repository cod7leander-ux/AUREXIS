# AUREXIS Godot Architecture

AUREXIS now uses Godot 4.7 as its only game runtime. The former TypeScript/Canvas/Capacitor client has been retired and removed from the active build pipeline. Gameplay definitions in `data/` remain authoritative and are staged into Godot by `tools/sync-godot-data.mjs`.

## Integrated stack

| Tool | Use in AUREXIS |
| --- | --- |
| JoltPhysics | 3D collisions, physical proxies, projectile impacts and vehicle contact. |
| Terrain3D | Strategic world terrain, heightmaps and biome control maps. |
| Effekseer | Explosions, missile trails, smoke and fire. |
| godot_voxel | Local deformation for craters and destructible tactical terrain. |
| Recast Navigation | NavigationServer3D navmesh for formations and logistics. |
| meshoptimizer | GLB optimisation and final LOD processing. |
| Material Maker | Custom PBR terrain, facility and unit materials. |
| TerraForge3D | Macro heightmap and biome-mask authoring. |
| FastNoise2 | Procedural terrain and biome detail generation. |
| Blender | Reproducible models, materials and LOD assets generated in CI. |

## Runtime addons

```bash
bash tools/install-godot-runtime-addons.sh
```

The installer downloads pinned Terrain3D and Effekseer releases, validates them, and installs them under `godot/addons`. CI repeats the same process and requires their native classes through `RuntimeAddonsSmoke.gd`.

## Data pipeline

```bash
node tools/sync-godot-data.mjs --check
node tools/sync-godot-data.mjs
```

The sync script validates country, city, unit, fighter, missile, launcher, building and facility references before staging data into `godot/data/generated`.

## Production pipeline

1. Validate and stage gameplay data.
2. Generate Blender GLB assets and LODs.
3. Install pinned native Godot addons.
4. Import the project in Godot headless mode.
5. Run gameplay, UI, rendering, market and save/load smoke tests.
6. Export Android builds through the dedicated Godot Android workflow when signing/export presets are finalised.
