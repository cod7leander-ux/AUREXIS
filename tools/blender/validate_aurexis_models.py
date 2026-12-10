#!/usr/bin/env python3
"""Blender-side validation for generated AUREXIS assets."""
from pathlib import Path
import bpy

ROOT = Path(__file__).resolve().parents[2]
ASSETS = ROOT / "godot/assets/generated/units"
ARCHETYPES = ("infantry", "armor", "air", "naval", "support")

def main():
    count = 0
    for archetype in ARCHETYPES:
        previous_faces = None
        for lod in range(3):
            path = ASSETS / f"{archetype}_lod{lod}.glb"
            if not path.exists() or path.stat().st_size < 500:
                raise RuntimeError(f"missing or empty asset: {path}")
            bpy.ops.wm.read_factory_settings(use_empty=True)
            bpy.ops.import_scene.gltf(filepath=str(path))
            meshes = [obj for obj in bpy.context.scene.objects if obj.type == "MESH"]
            if len(meshes) != 1:
                raise RuntimeError(f"{path.name}: expected one joined mesh, got {len(meshes)}")
            faces = len(meshes[0].data.polygons)
            if faces <= 0:
                raise RuntimeError(f"{path.name}: empty mesh")
            if previous_faces is not None and faces > previous_faces:
                raise RuntimeError(f"{path.name}: LOD face count increased ({faces}>{previous_faces})")
            previous_faces = faces
            count += 1
    print(f"AUREXIS_BLENDER_ASSET_SMOKE_OK count={count}")

if __name__ == "__main__":
    main()
