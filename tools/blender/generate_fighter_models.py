#!/usr/bin/env python3
"""Generate original, model-specific AUREXIS fighter GLBs in Blender.

The geometry is deterministic and driven by data/fighters/catalog.json. It does
not download or copy third-party meshes. Every aircraft receives LOD0/1/2.
"""
from __future__ import annotations
import argparse
import json
import math
from pathlib import Path
import bpy

ROOT = Path(__file__).resolve().parents[2]
CATALOG = ROOT / "data/fighters/catalog.json"

COUNTRY_COLORS = {
    "country.russia": (0.24, 0.29, 0.32, 1), "country.usa": (0.18, 0.23, 0.27, 1),
    "country.china": (0.25, 0.27, 0.25, 1), "country.france": (0.22, 0.28, 0.34, 1),
    "country.uk": (0.20, 0.25, 0.28, 1), "country.india": (0.27, 0.30, 0.27, 1),
    "country.korea": (0.25, 0.29, 0.31, 1), "country.turkey": (0.26, 0.28, 0.27, 1),
}

def reset():
    bpy.ops.wm.read_factory_settings(use_empty=True)

def mat(name, color, metallic=.5, roughness=.38):
    m = bpy.data.materials.new(name)
    m.diffuse_color = color
    m.use_nodes = True
    p = m.node_tree.nodes.get("Principled BSDF")
    p.inputs["Base Color"].default_value = color
    p.inputs["Metallic"].default_value = metallic
    p.inputs["Roughness"].default_value = roughness
    return m

def mesh_obj(name, verts, faces, material):
    mesh = bpy.data.meshes.new(name + "Mesh")
    mesh.from_pydata(verts, [], faces); mesh.update()
    obj = bpy.data.objects.new(name, mesh); bpy.context.collection.objects.link(obj)
    obj.data.materials.append(material)
    return obj

def prism(name, points, z0, z1, material):
    n = len(points)
    verts = [(x,y,z0) for x,y in points] + [(x,y,z1) for x,y in points]
    faces = [tuple(range(n)), tuple(range(n, 2*n))]
    for i in range(n): faces.append((i,(i+1)%n,(i+1)%n+n,i+n))
    return mesh_obj(name, verts, faces, material)

def cylinder(name, loc, radius, depth, material, vertices=12, rot=(math.pi/2,0,0)):
    bpy.ops.mesh.primitive_cylinder_add(vertices=vertices, radius=radius, depth=depth, location=loc, rotation=rot)
    o=bpy.context.object; o.name=name; o.data.materials.append(material); return o

def stable(seed):
    value=2166136261
    for c in seed.encode("utf8"): value=((value ^ c)*16777619)&0xffffffff
    return value

def build(entry, lod):
    fid=entry["id"]; role=entry["role"]; gen=float(entry["generation"]); h=stable(fid)
    stealth=gen>=5; naval=role=="navalFighter"; strike=role=="strike"; interceptor=role=="interceptor"
    length=7.2 + ((h>>2)&7)*.16 + (1.0 if interceptor else 0)
    half=2.55 + ((h>>7)&7)*.13 + (.45 if strike else 0)
    sweep=.42 + ((h>>12)&7)*.035 + (.18 if stealth else 0)
    twin=((h>>17)&1)==1 or gen>=4.5 or interceptor
    canard=(fid in {"rafale","typhoon","j10","su30mki","su30","su33","gripen","kaan"})
    body=mat("Body", COUNTRY_COLORS.get(entry["origin"],(.23,.27,.28,1)), .58, .34)
    edge=mat("Edge",(.10,.13,.15,1),.72,.27); glass=mat("Canopy",(.03,.17,.22,1),.65,.16)
    accent=mat("Marking",(.70,.46,.16,1),.45,.30)
    nose=-length/2; tail=length/2
    fus=[(-.18,nose),(.18,nose),(.50,nose+1.5),(.62,tail-1.0),(.38,tail),(-.38,tail),(-.62,tail-1.0),(-.50,nose+1.5)]
    prism("Fuselage",fus,.18,.72,body)
    wing_y=-.15 if strike else .10
    left=[(-.35,wing_y-1.15),(-half,wing_y+sweep*3.2),(-half*.72,wing_y+1.2),(-.40,wing_y+1.65)]
    right=[(-x,y) for x,y in reversed(left)]
    prism("WingL",left,.18,.34,body); prism("WingR",right,.18,.34,body)
    tail_span=1.18 if stealth else .92
    for side in (-1,1):
        pts=[(side*.28,tail-1.25),(side*tail_span,tail-.30),(side*.72,tail+.05),(side*.24,tail-.35)]
        prism("TailPlane",pts,.25,.42,body)
    canopy=[(-.28,nose+1.45),(.28,nose+1.45),(.34,nose+2.55),(0,nose+3.05),(-.34,nose+2.55)]
    prism("Canopy",canopy,.72,1.02,glass)
    if lod<=1:
        fins=2 if twin else 1
        xs=(-.48,.48) if fins==2 else (0,)
        for x in xs:
            pts=[(x-.06,tail-1.35),(x+.06,tail-1.35),(x+.11,tail-.15),(x-.11,tail+.12)]
            obj=prism("Fin",pts,.38,1.18,edge); obj.rotation_euler[1]=(-.20 if x<0 else .20)
        if canard:
            for side in (-1,1):
                pts=[(side*.25,nose+2.45),(side*1.0,nose+2.70),(side*.32,nose+3.05)]
                prism("Canard",pts,.45,.56,body)
    if lod==0:
        engine_x=.32 if twin else 0
        for x in ((-engine_x,engine_x) if twin else (0,)):
            cylinder("Engine",(x,tail-.28,.43),.20,.58,edge,12)
        if naval:
            cylinder("ArrestorHook",(0,tail+.15,.17),.035,.9,accent,6)
        # deterministic panel strips and hardpoints, omitted on lower LODs
        for side in (-1,1):
            prism("Panel",[(side*.48,-.7),(side*1.45,-.15),(side*1.35,.02),(side*.48,-.48)],.345,.37,edge)
        if strike:
            for side in (-1,1): cylinder("Store",(side*1.05,.25,.04),.09,1.25,accent,8)

def export_glb(path):
    bpy.ops.object.select_all(action="SELECT")
    meshes=[o for o in bpy.context.selected_objects if o.type=="MESH"]
    bpy.context.view_layer.objects.active=meshes[0]; bpy.ops.object.join()
    root=bpy.context.object; root.name=path.stem
    root["generated_by"]="AUREXIS Blender fighter pipeline"
    bpy.ops.object.transform_apply(location=False,rotation=False,scale=True)
    common={"filepath":str(path),"use_selection":True,"export_apply":True,"export_yup":True,"export_materials":"EXPORT"}
    for mode in ("GLB","GLTF_BINARY"):
        try: bpy.ops.export_scene.gltf(export_format=mode,**common); return mode
        except TypeError: pass
    raise RuntimeError("No binary glTF export mode accepted")

def main():
    parser=argparse.ArgumentParser(); parser.add_argument("--output",default="godot/assets/generated/fighters")
    args,_=parser.parse_known_args(); out=Path(args.output).resolve(); out.mkdir(parents=True,exist_ok=True)
    catalog=json.loads(CATALOG.read_text(encoding="utf8")); formats=set(); count=0
    for entry in catalog:
        for lod in range(3):
            reset(); build(entry,lod); formats.add(export_glb(out/f"{entry['id']}_lod{lod}.glb")); count+=1
    print(f"AUREXIS_BLENDER_FIGHTERS_OK count={count} aircraft={len(catalog)} formats={','.join(sorted(formats))}")
if __name__=="__main__": main()
