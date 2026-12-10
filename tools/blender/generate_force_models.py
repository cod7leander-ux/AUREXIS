#!/usr/bin/env python3
"""Generate model-specific Blender GLBs for every non-catalogue AUREXIS unit.

The source of truth is data/units.json. Geometry is original and procedural;
no third-party model or asset pack is consumed. Every unit receives LOD0/1/2.
"""
from __future__ import annotations
import argparse
import importlib.util
import json
from pathlib import Path
import bpy

ROOT = Path(__file__).resolve().parents[2]
UNITS = ROOT / "data/units.json"
BASE_PATH = Path(__file__).with_name("generate_aurexis_models.py")
spec = importlib.util.spec_from_file_location("aurexis_base_models", BASE_PATH)
base = importlib.util.module_from_spec(spec)
spec.loader.exec_module(base)


def slug(unit_id: str) -> str:
    return unit_id.removeprefix("unit.").replace(".", "_")


def archetype(unit: dict) -> str:
    domain = unit.get("domain", "land")
    role = unit.get("role", "")
    uid = unit.get("id", "")
    if domain == "air":
        return "air"
    if domain == "sea":
        return "naval"
    if role in {"mbt", "ifv", "apc", "mechanized"} or any(token in uid for token in ("mbt", "tank", "ifv", "apc")):
        return "armor"
    if role in {"spg", "mlrs", "samShort", "samMedium", "samLong", "engineer"}:
        return "support"
    return "infantry"


def stable(text: str) -> int:
    value = 2166136261
    for byte in text.encode("utf8"):
        value = ((value ^ byte) * 16777619) & 0xffffffff
    return value


def add_identity_detail(unit: dict, lod: int, mats: dict) -> None:
    """Add role-specific silhouette cues before the scene is joined."""
    if lod > 1:
        return
    role = unit.get("role", "")
    uid = unit.get("id", "")
    h = stable(uid)
    if role == "mlrs":
        for x in (-0.55, -0.18, 0.18, 0.55):
            base.cylinder("RocketTube", (x, 0.75, 2.25), 0.10, 2.1, mats["accent"], 8, (1.5708, 0, 0))
    elif role in {"samShort", "samMedium", "samLong"}:
        count = 2 if lod == 1 else 4
        for index in range(count):
            x = -0.55 + index * (1.1 / max(1, count - 1))
            base.cylinder("SAMTube", (x, 0.65, 2.2), 0.13, 2.5, mats["accent"], 8, (1.25, 0, 0))
    elif role == "spg":
        base.cube("ArtilleryBreech", (0, -0.25, 2.05), (0.55, 0.75, 0.35), mats["secondary"], 0.06)
    elif role == "recon":
        base.cylinder("ReconMast", (0.45, 0.35, 2.2), 0.05, 1.7, mats["accent"], 8)
    elif role == "engineer":
        base.cube("DozerBlade", (0, -2.2, 0.55), (1.7, 0.18, 0.55), mats["accent"], 0.04)
    elif role == "carrier":
        base.cube("FlightDeck", (0, 0.25, 1.45), (2.0, 4.8, 0.12), mats["secondary"], 0.04)
        base.cube("Island", (1.25, 0.85, 2.1), (0.38, 0.8, 0.65), mats["body"], 0.05)
    elif role == "submarine":
        base.cylinder("PressureHull", (0, 0, 0.65), 1.05, 7.4, mats["body"], 16, (1.5708, 0, 0))
        base.cube("Sail", (0, 0.3, 1.65), (0.35, 0.75, 0.55), mats["secondary"], 0.06)
    elif role in {"amphibious", "supply"}:
        base.cube("CargoDeck", (0, 0.65, 1.55), (1.15, 1.8, 0.25), mats["accent"], 0.04)
    elif role == "awacs":
        base.cylinder("RadarDisc", (0, 0.25, 1.45), 0.95, 0.12, mats["accent"], 20)
    elif role == "transport":
        base.cube("CargoFuselage", (0, 0.75, 0.85), (0.75, 2.3, 0.55), mats["secondary"], 0.08)
    elif role == "helicopter":
        base.cylinder("MainRotor", (0, 0, 1.65), 0.10, 5.4, mats["metal"], 8, (0, 1.5708, 0))
        base.cylinder("TailRotor", (0, 2.9, 0.85), 0.08, 1.15, mats["accent"], 8, (1.5708, 0, 0))
    elif role == "bomber":
        base.cube("BombBay", (0, 0.45, 0.05), (0.42, 1.25, 0.12), mats["accent"], 0.03)
    elif role in {"attack", "multirole"}:
        for side in (-1, 1):
            base.cylinder("WeaponPylon", (side * 1.15, 0.2, 0.0), 0.09, 1.2, mats["accent"], 8, (1.5708, 0, 0))
    if lod == 0 and archetype(unit) in {"armor", "support", "infantry"}:
        base.cube("UnitMark", (0, -0.4, 2.15), (0.18 + (h & 3) * 0.03, 0.30, 0.05), mats["accent"], 0.02)


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--output", default="godot/assets/generated/forces")
    args, _ = parser.parse_known_args()
    output = Path(args.output).resolve()
    units = json.loads(UNITS.read_text(encoding="utf8"))
    formats = set()
    count = 0
    for unit in units:
        unit_slug = slug(unit["id"])
        kind = archetype(unit)
        builder = base.BUILDERS[kind]
        for lod in range(3):
            base.reset()
            tint = ((stable(unit_slug) >> 8) & 31) / 255.0
            mats = {
                "body": base.material("Body", (0.11 + tint, 0.15 + tint * .6, 0.17 + tint * .4, 1), .58, .35),
                "secondary": base.material("Secondary", base.PALETTE["secondary"], .42, .40),
                "metal": base.material("Metal", base.PALETTE["metal"], .82, .24),
                "accent": base.material("Accent", base.PALETTE["accent"], .48, .31),
                "glass": base.material("Glass", base.PALETTE["glass"], .72, .14),
            }
            builder(lod, mats)
            add_identity_detail(unit, lod, mats)
            target = output / f"{unit_slug}_lod{lod}.glb"
            formats.add(base.join_and_export(target, unit_slug, lod))
            count += 1
    print(f"AUREXIS_BLENDER_FORCES_OK count={count} units={len(units)} formats={','.join(sorted(formats))}")


if __name__ == "__main__":
    main()
