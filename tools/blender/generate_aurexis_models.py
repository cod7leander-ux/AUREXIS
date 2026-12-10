#!/usr/bin/env python3
"""Generate original AUREXIS strategic unit models with Blender.

Runs headlessly and exports deterministic GLB assets for Godot. The geometry is
created from code, not downloaded packs. Each archetype receives three LODs.
"""
from __future__ import annotations
import argparse
from pathlib import Path
import bpy

PALETTE = {
    "body": (0.12, 0.16, 0.19, 1.0),
    "secondary": (0.23, 0.29, 0.31, 1.0),
    "metal": (0.08, 0.10, 0.12, 1.0),
    "accent": (0.78, 0.48, 0.12, 1.0),
    "glass": (0.04, 0.22, 0.28, 1.0),
}

def reset() -> None:
    bpy.ops.object.select_all(action="SELECT")
    bpy.ops.object.delete(use_global=False)
    for datablocks in (bpy.data.meshes, bpy.data.curves, bpy.data.materials):
        for block in list(datablocks):
            if block.users == 0:
                datablocks.remove(block)

def material(name: str, color: tuple[float, float, float, float], metallic=0.0, roughness=0.55):
    mat = bpy.data.materials.get(name) or bpy.data.materials.new(name)
    mat.diffuse_color = color
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = color
    bsdf.inputs["Metallic"].default_value = metallic
    bsdf.inputs["Roughness"].default_value = roughness
    return mat

def cube(name, location, scale, mat, bevel=0.08):
    bpy.ops.mesh.primitive_cube_add(location=location)
    obj = bpy.context.object
    obj.name = name
    obj.scale = scale
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    if bevel:
        modifier = obj.modifiers.new("EdgeBevel", "BEVEL")
        modifier.width = bevel
        modifier.segments = 1
    obj.data.materials.append(mat)
    return obj

def cylinder(name, location, radius, depth, mat, vertices=12, rotation=(0, 0, 0)):
    bpy.ops.mesh.primitive_cylinder_add(vertices=vertices, radius=radius, depth=depth, location=location, rotation=rotation)
    obj = bpy.context.object
    obj.name = name
    obj.data.materials.append(mat)
    return obj

def wedge(name, location, scale, mat):
    verts = [(-1,-1,-.35),(1,-1,-.35),(1,1,-.35),(-1,1,-.35),(-.55,-.75,.35),(.55,-.75,.35),(.35,.75,.2),(-.35,.75,.2)]
    faces = [(0,1,2,3),(4,7,6,5),(0,4,5,1),(1,5,6,2),(2,6,7,3),(3,7,4,0)]
    mesh = bpy.data.meshes.new(name + "Mesh")
    mesh.from_pydata(verts, [], faces)
    mesh.update()
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    obj.location = location
    obj.scale = scale
    bpy.ops.object.select_all(action="DESELECT")
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    obj.data.materials.append(mat)
    return obj

def fighter(lod, mats):
    wedge("Fuselage", (0,0,0.45), (0.65,3.5,0.7), mats["body"])
    cube("LeftWing", (-1.65,0.2,0.25), (1.7,1.35,0.12), mats["secondary"], .04)
    cube("RightWing", (1.65,0.2,0.25), (1.7,1.35,0.12), mats["secondary"], .04)
    cube("TailL", (-0.68,2.55,0.72), (.13,.65,.72), mats["body"], .03)
    cube("TailR", (0.68,2.55,0.72), (.13,.65,.72), mats["body"], .03)
    wedge("Canopy", (0,-1.15,1.05), (.42,.75,.34), mats["glass"])
    if lod == 0:
        cylinder("EngineL", (-.38,2.7,.25), .24, .65, mats["metal"], 12, (1.5708,0,0))
        cylinder("EngineR", (.38,2.7,.25), .24, .65, mats["metal"], 12, (1.5708,0,0))

def armor(lod, mats):
    cube("Hull", (0,0,.65), (1.65,2.65,.6), mats["body"], .12)
    cube("Glacis", (0,-2.25,1.05), (1.4,.65,.35), mats["secondary"], .08)
    cube("Turret", (0,-.25,1.55), (1.15,1.15,.45), mats["secondary"], .12)
    cylinder("Gun", (0,-2.25,1.65), .12, 3.25, mats["metal"], 10, (1.5708,0,0))
    cube("TrackL", (-1.65,0,.35), (.32,2.65,.42), mats["metal"], .06)
    cube("TrackR", (1.65,0,.35), (.32,2.65,.42), mats["metal"], .06)
    if lod == 0:
        cylinder("CommanderCupola", (0,-.2,2.1), .35, .25, mats["accent"], 12)
        cube("SideArmorL", (-1.78,0,.85), (.12,2.1,.35), mats["secondary"], .03)
        cube("SideArmorR", (1.78,0,.85), (.12,2.1,.35), mats["secondary"], .03)

def naval(lod, mats):
    wedge("Hull", (0,0,.45), (1.55,4.7,.85), mats["body"])
    cube("Deck", (0,.3,1.0), (1.28,3.4,.16), mats["secondary"], .05)
    cube("Bridge", (0,.75,1.65), (.75,1.0,.65), mats["secondary"], .08)
    cylinder("MainGun", (0,-2.25,1.35), .28, .38, mats["metal"], 12)
    cylinder("GunBarrel", (0,-3.05,1.55), .08, 1.65, mats["metal"], 8, (1.5708,0,0))
    cube("Mast", (0,1.2,2.65), (.08,.08,1.0), mats["metal"], 0)
    if lod == 0:
        cube("Radar", (0,1.2,3.25), (.65,.08,.35), mats["accent"], .02)
        cube("VLS", (0,-.65,1.25), (.7,.8,.12), mats["metal"], .02)

def support(lod, mats):
    cube("Carrier", (0,0,.65), (1.45,2.35,.55), mats["body"], .1)
    cube("Cab", (0,-1.45,1.35), (1.15,.65,.65), mats["secondary"], .08)
    for side in (-1, 1):
        cylinder("Wheel", (side*1.45,-1.35,.35), .35, .3, mats["metal"], 10, (0,1.5708,0))
        cylinder("Wheel", (side*1.45,1.05,.35), .35, .3, mats["metal"], 10, (0,1.5708,0))
    cube("Launcher", (0,.65,1.65), (1.0,1.0,.18), mats["accent"], .05)
    if lod == 0:
        for x in (-.55, 0, .55):
            cylinder("Missile", (x,.65,2.0), .11, 2.0, mats["metal"], 8, (1.5708,0,0))

def infantry(lod, mats):
    cube("CommandVehicle", (0,0,.65), (1.25,1.9,.55), mats["body"], .12)
    cube("Cab", (0,-1.15,1.3), (1.05,.55,.65), mats["secondary"], .08)
    cylinder("Antenna", (0.55,.65,2.0), .035, 1.65, mats["accent"], 6)
    if lod == 0:
        for x in (-1.2, 1.2):
            for y in (-1.0, .9):
                cylinder("Wheel", (x,y,.35), .32, .28, mats["metal"], 10, (0,1.5708,0))

BUILDERS = {"air": fighter, "armor": armor, "naval": naval, "support": support, "infantry": infantry}

def export_binary_gltf(output: Path) -> str:
    """Export GLB across distro and official Blender exporter enum variants."""
    common = {
        "filepath": str(output),
        "use_selection": True,
        "export_apply": True,
        "export_yup": True,
        "export_materials": "EXPORT",
    }
    errors = []
    # Ubuntu's Blender 5.0.1 package exposes GLB; some official/newer builds
    # expose GLTF_BINARY. Negotiate instead of guessing from Blender's version.
    for export_format in ("GLB", "GLTF_BINARY"):
        try:
            bpy.ops.export_scene.gltf(export_format=export_format, **common)
            return export_format
        except TypeError as exc:
            errors.append(f"{export_format}: {exc}")
    raise RuntimeError("No binary glTF export enum accepted: " + " | ".join(errors))

def join_and_export(output: Path, archetype: str, lod: int) -> str:
    bpy.ops.object.select_all(action="SELECT")
    meshes = [o for o in bpy.context.selected_objects if o.type == "MESH"]
    bpy.context.view_layer.objects.active = meshes[0]
    bpy.ops.object.join()
    root = bpy.context.object
    root.name = f"AUREXIS_{archetype}_LOD{lod}"
    root["aurexis_archetype"] = archetype
    root["aurexis_lod"] = lod
    root["generated_by"] = "Blender procedural pipeline"
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    output.parent.mkdir(parents=True, exist_ok=True)
    return export_binary_gltf(output)

def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--output", default="godot/assets/generated/units")
    args, _ = parser.parse_known_args()
    output = Path(args.output).resolve()
    formats = set()
    for archetype, builder in BUILDERS.items():
        for lod in range(3):
            reset()
            mats = {
                "body": material("Body", PALETTE["body"], .55, .36),
                "secondary": material("Secondary", PALETTE["secondary"], .4, .42),
                "metal": material("Metal", PALETTE["metal"], .8, .25),
                "accent": material("Accent", PALETTE["accent"], .45, .34),
                "glass": material("Glass", PALETTE["glass"], .7, .15),
            }
            builder(lod, mats)
            formats.add(join_and_export(output / f"{archetype}_lod{lod}.glb", archetype, lod))
    print(f"AUREXIS_BLENDER_MODELS_OK count={len(BUILDERS) * 3} formats={','.join(sorted(formats))} output={output}")

if __name__ == "__main__":
    main()
