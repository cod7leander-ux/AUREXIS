#!/usr/bin/env python3
"""Validate AUREXIS missile/launcher GLBs and monotonic LOD geometry."""
import json
from pathlib import Path
import bpy
ROOT=Path(__file__).resolve().parents[2]
ASSETS=ROOT/"godot/assets/generated/missiles"
DATA=json.loads((ROOT/"data/missiles/catalog.json").read_text())

def main():
  count=0
  for kind,items in (("missile",DATA["missiles"]),("launcher",DATA["launchers"])):
    for item in items:
      previous=None
      for lod in range(3):
        path=ASSETS/f"{kind}_{item['id']}_lod{lod}.glb"
        if not path.exists() or path.stat().st_size<700: raise RuntimeError(f"missing/empty missile asset: {path}")
        bpy.ops.wm.read_factory_settings(use_empty=True); bpy.ops.import_scene.gltf(filepath=str(path))
        meshes=[o for o in bpy.context.scene.objects if o.type=="MESH"]
        if len(meshes)!=1: raise RuntimeError(f"{path.name}: expected one joined mesh, got {len(meshes)}")
        faces=len(meshes[0].data.polygons)
        if faces<=0: raise RuntimeError(f"{path.name}: empty mesh")
        if previous is not None and faces>previous: raise RuntimeError(f"{path.name}: LOD faces increased {faces}>{previous}")
        previous=faces; count+=1
  print(f"AUREXIS_BLENDER_MISSILE_SMOKE_OK count={count} missiles={len(DATA['missiles'])} launchers={len(DATA['launchers'])}")
if __name__=="__main__": main()
