#!/usr/bin/env python3
"""Validate PBR biome GLBs and monotonic LOD complexity."""
from pathlib import Path
import bpy
ROOT=Path(__file__).resolve().parents[2]
ASSETS=ROOT/"godot/assets/generated/biomes"
BIOMES=("forest","desert","mountain","urban","tundra","swamp")

def main()->None:
    count=0
    for biome in BIOMES:
        previous=None
        for lod in range(3):
            path=ASSETS/f"{biome}_lod{lod}.glb"
            if not path.exists() or path.stat().st_size < 650: raise RuntimeError(f"missing/empty biome asset: {path}")
            bpy.ops.wm.read_factory_settings(use_empty=True); bpy.ops.import_scene.gltf(filepath=str(path))
            meshes=[o for o in bpy.context.scene.objects if o.type=="MESH"]
            if len(meshes)!=1: raise RuntimeError(f"{path.name}: expected one joined mesh, got {len(meshes)}")
            faces=len(meshes[0].data.polygons)
            if faces<=0: raise RuntimeError(f"{path.name}: empty mesh")
            if previous is not None and faces>previous: raise RuntimeError(f"{path.name}: LOD faces increased {faces}>{previous}")
            previous=faces
            materials=list(meshes[0].data.materials)
            if not materials or not all(m and m.use_nodes for m in materials): raise RuntimeError(f"{path.name}: missing PBR node material")
            count+=1
    print(f"AUREXIS_BLENDER_BIOME_SMOKE_OK count={count} biomes={len(BIOMES)}")

if __name__=="__main__": main()
