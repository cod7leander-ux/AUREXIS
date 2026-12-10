# AUREXIS

AUREXIS is a mobile-first, real-world 3D military strategy game built with **Godot 4.7**. The active product is the Godot client in `godot/`; the former TypeScript/Canvas/Capacitor client has been retired.

## Active technology stack

- Godot 4.7, GDScript and portrait-first Android UI
- Jolt Physics for 3D collision and physical proxies
- Terrain3D for strategic terrain
- Effekseer for combat VFX
- Godot voxel tooling for local terrain deformation
- Recast/NavigationServer3D for navigation
- Blender for reproducible model generation
- meshoptimizer/gltfpack for GLB and LOD optimisation
- Material Maker and TerraForge3D for PBR materials and terrain authoring
- FastNoise2-compatible procedural world-detail pipeline

No ready-made game asset packs are used. Models and assets are generated in the project or recreated from the user's references.

## Repository layout

```text
godot/                         Active game project, scenes, scripts and Godot tests
data/                          Authoritative gameplay and world data
tools/blender/                 Reproducible Blender model and LOD generation
tools/sync-godot-data.mjs      Validates and stages shared data for Godot
tools/install-godot-runtime-addons.sh
.github/workflows/godot-bootstrap.yml
.github/workflows/missile-assets.yml
docs/                          Godot architecture and production notes
```

## Data validation

```bash
node tools/sync-godot-data.mjs --check
node tools/sync-godot-data.mjs
```

## Godot development

1. Install Godot 4.7.x.
2. Install pinned native addons:

```bash
bash tools/install-godot-runtime-addons.sh
```

3. Stage the gameplay data:

```bash
node tools/sync-godot-data.mjs
```

4. Open `godot/project.godot`.

## CI

- **Godot Bootstrap:** generates Blender assets, installs native addons, imports the Godot project, and runs headless gameplay/UI/render smoke tests.
- **Missile Assets:** validates missile/launcher data, Blender models, procurement, strikes and portrait Missile Command.

The retired Capacitor APK workflow is intentionally removed. A dedicated Godot Android export workflow will replace it when the Godot export preset and signing path are completed.

## Version

Current product version: **1.0.0**.
