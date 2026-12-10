#!/usr/bin/env python3
"""Validate non-fighter model-specific GLB assets and LOD monotonicity."""
from __future__ import annotations
import json
from pathlib import Path
import bpy

ROOT = Path(__file__).resolve().parents[2]
ASSETS = ROOT / "godot/assets/generated/forces"
UNITS = json.loads((ROOT / "data/units.json").read_text(encoding="utf8"))


def slug(unit_id: str) -> str:
    return unit_id.removeprefix("unit.").replace(".", "_")


def main() -> None:
    count = 0
    seen: set[str] = set()
    for unit in UNITS:
        uid = unit["id"]
        unit_slug = slug(uid)
        previous_faces: int | None = None
        for lod in range(3):
            path = ASSETS / f"{unit_slug}_lod{lod}.glb"
            if not path.exists() or path.stat().st_size < 700:
                raise RuntimeError(f"missing/empty force asset: {path}")
            bpy.ops.wm.read_factory_settings(use_empty=True)
            bpy.ops.import_scene.gltf(filepath=str(path))
            meshes = [obj for obj in bpy.context.scene.objects if obj.type == "MESH"]
            if len(meshes) != 1:
                raise RuntimeError(f"{path.name}: expected one joined mesh, got {len(meshes)}")
            faces = len(meshes[0].data.polygons)
            if faces <= 0:
                raise RuntimeError(f"{path.name}: empty mesh")
            if previous_faces is not None and faces > previous_faces:
                raise RuntimeError(f"{path.name}: LOD faces increased {faces}>{previous_faces}")
            previous_faces = faces
            count += 1
        seen.add(uid)
    if len(seen) != len(UNITS):
        raise RuntimeError("duplicate base unit ids")
    print(f"AUREXIS_BLENDER_FORCE_SMOKE_OK count={count} units={len(seen)}")


if __name__ == "__main__":
    main()
