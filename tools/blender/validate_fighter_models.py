#!/usr/bin/env python3
"""Validate model-specific fighter GLBs and monotonically decreasing LODs."""
import json
from pathlib import Path
import bpy
ROOT=Path(__file__).resolve().parents[2]
ASSETS=ROOT/"godot/assets/generated/fighters"
CATALOG=json.loads((ROOT/"data/fighters/catalog.json").read_text(encoding="utf8"))

def main():
    count=0; unique=set()
    for entry in CATALOG:
        previous=None
        for lod in range(3):
            path=ASSETS/f"{entry['id']}_lod{lod}.glb"
            if not path.exists() or path.stat().st_size<700: raise RuntimeError(f"missing/empty {path}")
            bpy.ops.wm.read_factory_settings(use_empty=True); bpy.ops.import_scene.gltf(filepath=str(path))
            meshes=[o for o in bpy.context.scene.objects if o.type=="MESH"]
            if len(meshes)!=1: raise RuntimeError(f"{path.name}: expected one joined mesh, got {len(meshes)}")
            faces=len(meshes[0].data.polygons)
            if faces<=0: raise RuntimeError(f"{path.name}: empty mesh")
            if previous is not None and faces>previous: raise RuntimeError(f"{path.name}: LOD faces increased {faces}>{previous}")
            previous=faces; count+=1
        unique.add(entry["id"])
    if len(unique)!=len(CATALOG): raise RuntimeError("duplicate fighter ids")
    print(f"AUREXIS_BLENDER_FIGHTER_SMOKE_OK count={count} aircraft={len(unique)}")
if __name__=="__main__": main()
