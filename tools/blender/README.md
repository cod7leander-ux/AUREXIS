# AUREXIS Blender Asset Pipeline

This pipeline creates original, deterministic 3D assets for the Godot edition of AUREXIS. It does not download or reuse asset packs.

## Generate

```bash
blender --background --factory-startup --python tools/blender/generate_aurexis_models.py -- --output godot/assets/generated/units
```

## Validate

```bash
blender --background --factory-startup --python tools/blender/validate_aurexis_models.py
```

It generates five strategic archetypes (`air`, `armor`, `naval`, `support`, `infantry`) at LOD0, LOD1 and LOD2. Godot falls back to procedural primitives if generated GLBs are absent, so a clean source checkout remains editable before generation.

The generated folder is build output. CI regenerates it before Godot import and optimization. Final country-specific models will use the same naming, LOD and validation contract.
