#!/usr/bin/env python3
"""Generate original AUREXIS missile and launcher GLB assets from reference metadata."""
from __future__ import annotations
import argparse, importlib.util, json
from pathlib import Path
import bpy
ROOT = Path(__file__).resolve().parents[2]
CATALOG = ROOT / "data/missiles/catalog.json"
BASE = Path(__file__).with_name("generate_aurexis_models.py")
spec = importlib.util.spec_from_file_location("aurexis_base", BASE)
base = importlib.util.module_from_spec(spec); spec.loader.exec_module(base)

def stable(text):
    h=2166136261
    for b in text.encode(): h=((h^b)*16777619)&0xffffffff
    return h

def mats(origin):
    h=stable(origin); tint=((h>>8)&31)/255
    return {
      "body":base.material("Body",(.16+tint,.18+tint*.5,.15+tint*.25,1),.68,.29),
      "secondary":base.material("Secondary",(.31,.29,.22,1),.52,.37),
      "metal":base.material("Metal",(.07,.08,.08,1),.88,.2),
      "accent":base.material("Warning",(.7,.12,.06,1),.35,.3),
      "glass":base.material("Glass",(.04,.16,.18,1),.65,.15),
    }

def missile(spec,lod,m):
    family=spec["family"]; band=spec["range"]
    length={"tactical":3.8,"intermediate":5.7,"icbm":8.4,"slbm":7.4,"long":5.0,"airLaunched":4.4,"antiShip":4.5}.get(band,4.8)
    radius=.28 if band in ("tactical","antiShip","airLaunched") else .42 if band in ("intermediate","long") else .58
    base.cylinder("Airframe",(0,0,length*.5),radius,length,m["body"],12 if lod else 20)
    base.cylinder("Nose",(0,0,length+.35),0.02,.7,m["accent"],12 if lod else 20)
    if lod<2:
      fins=4 if family!="hypersonic" else 3
      for i in range(fins):
        angle=i*6.283185/fins
        bpy.ops.mesh.primitive_cone_add(vertices=4,radius1=radius*.72,radius2=.03,depth=.62,location=(0,0,.65),rotation=(0,0,angle))
        bpy.context.object.data.materials.append(m["secondary"])
    if lod==0:
      for z in (length*.36,length*.68): base.cylinder("Band",(0,0,z),radius*1.03,.08,m["accent"],20)

def wheels(y_positions,m,lod):
    for y in y_positions:
      for x in (-1.55,1.55): base.cylinder("Wheel",(x,y,.5),.48,.34,m["metal"],8 if lod else 14,(0,1.5708,0))

def launcher(spec,lod,m,missiles):
    naval=spec["platform"]=="naval"
    if naval:
      base.cube("Deck",(0,0,.5),(2.2,4.8,.35),m["body"],.08)
      base.cube("LaunchWell",(0,.4,1.0),(1.25,1.35,.28),m["secondary"],.05)
      missile({"family":"ballistic","range":"slbm"},lod,m)
      bpy.context.object.location.y=.4
      return
    base.cube("Chassis",(0,0,.85),(1.45,3.7,.42),m["body"],.1)
    base.cube("Cab",(0,-2.65,1.5),(1.25,.95,.85),m["secondary"],.1)
    base.cube("LauncherBed",(0,.8,1.55),(1.1,2.05,.18),m["metal"],.04)
    wheels((-2.2,-.7,.9,2.35),m,lod)
    tubes=2 if spec["id"]=="himars" else 4
    for i in range(tubes):
      x=(i-(tubes-1)/2)*.48
      base.cylinder("LaunchTube",(x,1.0,2.85),.2,3.5,m["body"],8 if lod else 14,(1.05,0,0))
    if lod==0:
      base.cube("ControlBox",(.9,-.7,1.65),(.3,.5,.48),m["accent"],.04)
      base.cylinder("Antenna",(-.8,-1.2,2.4),.035,1.3,m["metal"],6)

def main():
    p=argparse.ArgumentParser(); p.add_argument("--output",default="godot/assets/generated/missiles"); args,_=p.parse_known_args()
    out=Path(args.output).resolve(); data=json.loads(CATALOG.read_text())
    formats=set(); count=0
    for kind,items in (("missile",data["missiles"]),("launcher",data["launchers"])):
      for spec in items:
        for lod in range(3):
          base.reset(); material=mats(spec["origin"])
          missile(spec,lod,material) if kind=="missile" else launcher(spec,lod,material,data["missiles"])
          formats.add(base.join_and_export(out/f"{kind}_{spec['id']}_lod{lod}.glb",f"{kind}_{spec['id']}",lod)); count+=1
    print(f"AUREXIS_BLENDER_MISSILES_OK count={count} missiles={len(data['missiles'])} launchers={len(data['launchers'])} formats={','.join(sorted(formats))}")
if __name__=="__main__": main()
