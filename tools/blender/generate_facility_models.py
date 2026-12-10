#!/usr/bin/env python3
"""Generate original model-specific AUREXIS facility GLBs with PBR materials.

Reads both building catalogues, creates one deterministic Blender model per
facility and LOD, and exports binary glTF. No downloaded model or texture is
used.
"""
from __future__ import annotations
import argparse, importlib.util, json
from pathlib import Path
import bpy

ROOT = Path(__file__).resolve().parents[2]
BASE_PATH = Path(__file__).with_name("generate_aurexis_models.py")
spec = importlib.util.spec_from_file_location("aurexis_base_models", BASE_PATH)
base = importlib.util.module_from_spec(spec); spec.loader.exec_module(base)


def catalogue() -> list[dict]:
    core = json.loads((ROOT / "data/buildings.json").read_text(encoding="utf8"))
    extra = json.loads((ROOT / "data/facilities/buildings.json").read_text(encoding="utf8"))
    return core + extra


def slug(value: str) -> str:
    return value.removeprefix("building.").replace(".", "_")


def archetype(item: dict) -> str:
    uid, category = item["id"], item.get("category", "")
    if category == "airport" or "airbase" in uid or "airfield" in uid: return "airfield"
    if category == "port" or "shipyard" in uid or "naval" in uid: return "naval"
    if "depot" in uid or "refinery" in uid: return "storage"
    if category in {"industrial", "energy"} or any(x in uid for x in ("factory", "plant", "mine")): return "industrial"
    if category in {"radar", "communications"} or any(x in uid for x in ("radar", "intel", "comms")): return "radar"
    if category == "airDefense" or "sam" in uid or "coastal_defense" in uid: return "defense"
    if category == "headquarters" or "command" in uid or uid == "building.hq": return "command"
    return "generic"


def stable(text: str) -> int:
    value = 2166136261
    for byte in text.encode("utf8"): value = ((value ^ byte) * 16777619) & 0xffffffff
    return value


def materials(item: dict) -> dict:
    h = stable(item["id"])
    tint = ((h >> 8) & 31) / 255.0
    return {
        "concrete": base.material("Concrete", (.18+tint,.20+tint*.7,.21+tint*.4,1), .08, .78),
        "steel": base.material("PaintedSteel", (.11+tint,.16+tint*.5,.18+tint*.3,1), .72, .28),
        "roof": base.material("Roof", (.07,.09,.11,1), .55, .42),
        "accent": base.material("SafetyAccent", base.PALETTE["accent"], .48, .32),
        "glass": base.material("TacticalGlass", base.PALETTE["glass"], .72, .13),
        "ground": base.material("CompoundGround", (.13,.14,.13,1), .02, .92),
    }


def build(item: dict, lod: int, m: dict) -> None:
    kind, uid = archetype(item), item["id"]
    base.cube("Foundation", (0,0,.18), (4.8,4.2,.18), m["ground"], .05)
    if kind == "airfield":
        base.cube("Runway", (0,0,.35), (2.2,8.5,.12), m["concrete"], .03)
        base.cube("Hangar", (5,1,1.65), (3.2,2.8,1.5), m["steel"], .18)
        base.cube("ControlTower", (-4,-1,2.7), (.7,.7,2.5), m["concrete"], .08)
        if lod == 0: base.cube("TowerGlass", (-4,-1,5.15), (1.0,1.0,.35), m["glass"], .04)
    elif kind == "naval":
        base.cube("Dock", (0,-2,.45), (6.8,2.0,.3), m["concrete"], .04)
        base.cube("Warehouse", (0,2,2.0), (4.2,2.3,1.8), m["steel"], .12)
        for x in (-4,4): base.cube("Crane", (x,-1,3.0), (.25,.25,2.7), m["accent"], .02)
    elif kind == "industrial":
        base.cube("FactoryHall", (0,0,2.2), (4.0,3.2,2.0), m["steel"], .12)
        base.cube("Roof", (0,0,4.35), (4.25,3.45,.22), m["roof"], .04)
        count = 1 if lod == 2 else 2
        for i in range(count): base.cylinder("Stack", (2.4-i*1.2,1.5,5.0), .34, 5.2, m["concrete"], 8 if lod else 16)
    elif kind == "storage":
        count = 2 if lod == 2 else 3
        for i in range(count): base.cylinder("StorageTank", (-2.5+i*2.5,0,1.65), 1.05, 3.1, m["steel"], 10 if lod else 18)
        base.cube("PumpHouse", (0,3,1.1), (3.4,1.0,.9), m["concrete"], .08)
    elif kind == "radar":
        base.cube("Operations", (0,0,1.5), (3.2,2.7,1.3), m["concrete"], .12)
        base.cylinder("Mast", (0,0,5.0), .22, 7.0, m["steel"], 8)
        base.cylinder("RadarDish", (0,0,8.3), 1.55, .22, m["accent"], 14 if lod == 0 else 8)
    elif kind == "defense":
        base.cube("Bunker", (0,0,1.25), (3.5,3.0,1.1), m["concrete"], .2)
        tubes = 2 if lod == 2 else 4
        for i in range(tubes):
            x = -1.8 + i * (3.6 / max(1,tubes-1))
            base.cylinder("Launcher", (x,-.4,3.0), .20, 4.1, m["accent"], 8, (1.15,0,0))
    elif kind == "command":
        base.cube("CommandBlock", (0,0,2.1), (3.7,3.3,1.9), m["concrete"], .25)
        base.cube("CommandRoof", (0,0,4.2), (4.0,3.6,.18), m["roof"], .04)
        base.cylinder("Antenna", (0,0,7.0), .14, 5.6, m["accent"], 8)
    else:
        base.cube("MainBlock", (0,0,1.8), (3.6,3.0,1.6), m["concrete"], .18)
        base.cube("Roof", (0,0,3.55), (3.85,3.25,.18), m["roof"], .04)
    if lod == 0:
        base.cube("ServiceRoad", (0,-5.2,.28), (1.1,2.0,.08), m["concrete"], .02)
        if item.get("weaponIds"): base.cube("WeaponControl", (3.2,3.0,1.0), (1.0,1.0,.8), m["accent"], .06)


def main() -> None:
    parser = argparse.ArgumentParser(); parser.add_argument("--output", default="godot/assets/generated/facilities")
    args, _ = parser.parse_known_args(); output = Path(args.output).resolve()
    items = catalogue(); formats=set(); count=0
    for item in items:
        for lod in range(3):
            base.reset(); build(item,lod,materials(item))
            formats.add(base.join_and_export(output / f"{slug(item['id'])}_lod{lod}.glb", slug(item["id"]), lod)); count += 1
    print(f"AUREXIS_BLENDER_FACILITIES_OK count={count} facilities={len(items)} formats={','.join(sorted(formats))}")

if __name__ == "__main__": main()
