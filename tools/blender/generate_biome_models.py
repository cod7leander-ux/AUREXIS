#!/usr/bin/env python3
"""Generate original PBR biome dressing models for AUREXIS.

Creates deterministic forest, desert, mountain, urban, tundra and swamp
assets in three mobile-safe LODs. No downloaded model or texture is used.
"""
from __future__ import annotations
import argparse, importlib.util
from pathlib import Path
import bpy

BASE_PATH = Path(__file__).with_name("generate_aurexis_models.py")
spec = importlib.util.spec_from_file_location("aurexis_base_models", BASE_PATH)
base = importlib.util.module_from_spec(spec); spec.loader.exec_module(base)

BIOMES = ("forest", "desert", "mountain", "urban", "tundra", "swamp")


def mats() -> dict:
    return {
        "trunk": base.material("Bark", (.12,.065,.025,1), .02, .92),
        "leaf": base.material("NeedleCanopy", (.035,.19,.075,1), .0, .88),
        "sand": base.material("WeatheredSandstone", (.58,.34,.14,1), .01, .96),
        "rock": base.material("Granite", (.25,.27,.29,1), .08, .90),
        "snow": base.material("PackedSnow", (.69,.77,.79,1), .0, .72),
        "concrete": base.material("UrbanConcrete", (.18,.22,.25,1), .05, .82),
        "glass": base.material("ColdGlass", (.035,.16,.22,1), .62, .18),
        "reed": base.material("WetReeds", (.11,.25,.07,1), .0, .94),
        "water": base.material("MarshWater", (.025,.13,.11,1), .18, .20),
    }


def build(kind: str, lod: int, m: dict) -> None:
    if kind == "forest":
        base.cylinder("Trunk", (0,0,1.7), .28, 3.4, m["trunk"], 6 if lod else 10)
        crowns = 1 if lod == 2 else (2 if lod == 1 else 3)
        for i in range(crowns):
            base.cylinder("Crown", (0,0,3.0+i*1.25), .12, 2.8, m["leaf"], 7 if lod else 12)
            bpy.context.object.scale = (1.0+i*.12, 1.0+i*.12, 1.0)
    elif kind == "desert":
        base.wedge("MainOutcrop", (0,0,.75), (1.8,1.15,1.5), m["sand"])
        if lod < 2: base.wedge("BrokenRock", (1.65,.6,.35), (.65,.5,.65), m["rock"])
        if lod == 0: base.cylinder("DryScrub", (-1.5,-.5,.45), .12, .9, m["reed"], 6)
    elif kind == "mountain":
        base.wedge("Crag", (0,0,2.2), (2.3,2.0,4.4), m["rock"])
        if lod < 2: base.wedge("SnowCap", (0,0,4.65), (.85,.75,.65), m["snow"])
        if lod == 0: base.wedge("SideCrag", (1.65,.7,1.05), (.85,.7,2.1), m["rock"])
    elif kind == "urban":
        base.cube("Tower", (0,0,2.3), (1.15,1.05,2.3), m["concrete"], .10)
        if lod < 2: base.cube("GlassBand", (0,-1.08,2.7), (.82,.04,1.25), m["glass"], .01)
        if lod == 0:
            base.cube("Annex", (1.55,.45,1.15), (.65,.85,1.15), m["concrete"], .08)
            base.cylinder("RoofAntenna", (0,0,5.45), .05, 1.1, m["glass"], 6)
    elif kind == "tundra":
        base.wedge("IceRock", (0,0,.55), (1.45,1.0,1.1), m["snow"])
        if lod < 2: base.wedge("DarkStone", (1.25,.55,.3), (.55,.45,.6), m["rock"])
    elif kind == "swamp":
        base.cylinder("Pool", (0,0,.08), 1.65, .12, m["water"], 10 if lod else 18)
        reeds = 2 if lod == 2 else (4 if lod == 1 else 7)
        for i in range(reeds):
            x = ((i * 37) % 11) / 5.0 - 1.0
            y = ((i * 53) % 13) / 6.0 - 1.0
            base.cylinder("Reed", (x,y,.8), .045, 1.6, m["reed"], 5)


def main() -> None:
    parser=argparse.ArgumentParser(); parser.add_argument("--output", default="godot/assets/generated/biomes")
    args,_=parser.parse_known_args(); output=Path(args.output).resolve(); formats=set(); count=0
    for kind in BIOMES:
        for lod in range(3):
            base.reset(); build(kind,lod,mats())
            formats.add(base.join_and_export(output/f"{kind}_lod{lod}.glb", kind, lod)); count += 1
    print(f"AUREXIS_BLENDER_BIOMES_OK count={count} biomes={len(BIOMES)} formats={','.join(sorted(formats))}")

if __name__ == "__main__": main()
