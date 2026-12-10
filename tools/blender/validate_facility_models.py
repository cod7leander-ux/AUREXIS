#!/usr/bin/env python3
"""Validate model-specific facility GLBs, PBR materials, and LOD monotonicity."""
from __future__ import annotations
import json
from pathlib import Path
import bpy
ROOT=Path(__file__).resolve().parents[2]; ASSETS=ROOT/"godot/assets/generated/facilities"
ITEMS=json.loads((ROOT/"data/buildings.json").read_text())+json.loads((ROOT/"data/facilities/buildings.json").read_text())
def slug(v:str)->str:return v.removeprefix("building.").replace(".","_")
def main()->None:
 count=0
 for item in ITEMS:
  previous=None
  for lod in range(3):
   path=ASSETS/f"{slug(item['id'])}_lod{lod}.glb"
   if not path.exists() or path.stat().st_size<700: raise RuntimeError(f"missing/empty facility asset: {path}")
   bpy.ops.wm.read_factory_settings(use_empty=True); bpy.ops.import_scene.gltf(filepath=str(path))
   meshes=[o for o in bpy.context.scene.objects if o.type=="MESH"]
   if len(meshes)!=1: raise RuntimeError(f"{path.name}: expected one joined mesh, got {len(meshes)}")
   faces=len(meshes[0].data.polygons)
   if faces<=0: raise RuntimeError(f"{path.name}: empty mesh")
   if previous is not None and faces>previous: raise RuntimeError(f"{path.name}: LOD faces increased {faces}>{previous}")
   previous=faces
   mats=list(meshes[0].data.materials)
   if not mats or not any(m and m.use_nodes for m in mats): raise RuntimeError(f"{path.name}: missing PBR node material")
   count+=1
 print(f"AUREXIS_BLENDER_FACILITY_SMOKE_OK count={count} facilities={len(ITEMS)}")
if __name__=="__main__":main()
