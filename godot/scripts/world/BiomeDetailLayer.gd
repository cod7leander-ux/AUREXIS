extends Node3D

## Deterministic high-detail biome dressing. Blender-generated PBR assets are
## instanced through MultiMesh; Godot primitives remain a safe runtime fallback.
const MAP_WIDTH := 2160.0
const MAP_HEIGHT := 1080.0
const BIOME_ASSET_ROOT := "res://assets/generated/biomes"
const BUDGETS := {
	"forest": 2400, "desert": 900, "mountain": 1000,
	"urban": 520, "tundra": 620, "swamp": 700,
}
const HEIGHTS := {
	"ocean": -16.0, "coast": -1.5, "plains": 3.0, "forest": 7.5,
	"desert": 5.0, "mountain": 42.0, "tundra": 8.0, "swamp": 1.2, "urban": 9.0,
}
const LAYER_NAMES := {
	"forest": "ForestCanopy", "desert": "DesertOutcrops",
	"mountain": "MountainCrags", "urban": "UrbanBlocks",
	"tundra": "TundraRocks", "swamp": "SwampReeds",
}
const SHADOW_TINTS := {
	"forest": Color(0.01, 0.055, 0.025), "desert": Color(0.12, 0.06, 0.02),
	"mountain": Color(0.025, 0.03, 0.035), "urban": Color(0.04, 0.055, 0.07),
	"tundra": Color(0.08, 0.12, 0.15), "swamp": Color(0.02, 0.07, 0.025),
}

var build_report: Dictionary = {}

func build(world: Dictionary, quality: String = "high") -> Dictionary:
	_clear_layers()
	var placements: Dictionary = _derive_placements(world, quality)
	var lod: int = _lod_for_quality(quality)
	var blender_assets: int = 0
	var fallback_assets: int = 0
	for biome_value in placements.keys():
		var biome: String = str(biome_value)
		var items: Array = placements.get(biome, [])
		if items.is_empty(): continue
		var mesh: Mesh = _load_blender_mesh(biome, lod)
		var using_blender: bool = mesh != null
		if not using_blender:
			mesh = _fallback_mesh(biome)
		if mesh == null: continue
		_add_multimesh(str(LAYER_NAMES.get(biome, biome)), mesh, items, SHADOW_TINTS.get(biome, Color.BLACK), using_blender)
		if using_blender: blender_assets += 1
		else: fallback_assets += 1
	var counts: Dictionary = {}
	var total: int = 0
	for biome_value in placements.keys():
		var biome: String = str(biome_value)
		var count: int = (placements.get(biome, []) as Array).size()
		counts[biome] = count
		total += count
	build_report = {
		"quality": quality, "lod": lod, "counts": counts,
		"total_instances": total, "draw_calls": counts.size(), "deterministic": true,
		"blender_assets": blender_assets, "fallback_assets": fallback_assets,
	}
	set_meta("aurexis_biome_report", build_report)
	return build_report

func _lod_for_quality(quality: String) -> int:
	if quality == "low": return 2
	if quality == "medium": return 1
	return 0

func _load_blender_mesh(biome: String, lod: int) -> Mesh:
	var path: String = "%s/%s_lod%d.glb" % [BIOME_ASSET_ROOT, biome, lod]
	if not ResourceLoader.exists(path): return null
	var packed: Resource = load(path)
	if not packed is PackedScene: return null
	var scene: Node = (packed as PackedScene).instantiate()
	var mesh: Mesh = _find_mesh(scene)
	scene.free()
	return mesh

func _find_mesh(node: Node) -> Mesh:
	if node is MeshInstance3D and (node as MeshInstance3D).mesh != null:
		return (node as MeshInstance3D).mesh
	for child_value in node.get_children():
		if child_value is Node:
			var child_mesh: Mesh = _find_mesh(child_value as Node)
			if child_mesh != null: return child_mesh
	return null

func _derive_placements(world: Dictionary, quality: String) -> Dictionary:
	var result: Dictionary = {"forest": [], "desert": [], "mountain": [], "urban": [], "tundra": [], "swamp": []}
	var rows: int = int(world.get("rows", 0)); var cols: int = int(world.get("cols", 0))
	var terrain_rows: Variant = world.get("terrain", []); var legend: Dictionary = world.get("legend", {})
	if rows <= 0 or cols <= 0 or not terrain_rows is Array: return result
	var quality_scale: float = 1.0
	if quality == "low": quality_scale = 0.34
	elif quality == "medium": quality_scale = 0.62
	elif quality == "ultra": quality_scale = 1.35
	var stride: int = 1 if quality in ["high", "ultra"] else 2
	for row in range(0, mini(rows, terrain_rows.size()), stride):
		var row_text: String = str(terrain_rows[row])
		for col in range(0, mini(cols, row_text.length()), stride):
			var biome: String = str(legend.get(row_text.substr(col, 1), "ocean"))
			if not result.has(biome): continue
			var chance: float = _density_for(biome) * quality_scale
			var copies: int = 2 if biome == "forest" and quality == "ultra" else 1
			for copy in range(copies):
				var seed: int = row * 8191 + col * 131 + copy * 104729
				if _hash01(seed) > chance: continue
				var limit: int = int(float(BUDGETS[biome]) * quality_scale)
				if (result[biome] as Array).size() >= limit: continue
				var x: float = -MAP_WIDTH * .5 + (float(col) + .5 + (_hash01(seed+7)-.5)*.72) * MAP_WIDTH / float(cols)
				var z: float = -MAP_HEIGHT * .5 + (float(row) + .5 + (_hash01(seed+19)-.5)*.72) * MAP_HEIGHT / float(rows)
				var scale: float = .72 + _hash01(seed+31)*.75
				(result[biome] as Array).append({"position":Vector3(x,float(HEIGHTS.get(biome,2.0)),z),"scale":scale,"yaw":_hash01(seed+47)*TAU})
	return result

func _density_for(biome: String) -> float:
	match biome:
		"forest": return .82
		"urban": return .68
		"mountain": return .58
		"swamp": return .52
		"desert": return .44
		"tundra": return .34
	return 0.0

func _hash01(value: int) -> float:
	var n: int = value
	n = ((n >> 16) ^ n) * 0x45d9f3b; n = ((n >> 16) ^ n) * 0x45d9f3b; n = (n >> 16) ^ n
	return float(n & 0x7fffffff) / 2147483647.0

func _fallback_mesh(biome: String) -> Mesh:
	match biome:
		"forest":
			var mesh := CylinderMesh.new(); mesh.top_radius=.18; mesh.bottom_radius=1.45; mesh.height=5.8; mesh.radial_segments=7; return mesh
		"desert", "tundra":
			var mesh := SphereMesh.new(); mesh.radius=1.0; mesh.height=.85; mesh.radial_segments=8; mesh.rings=4; return mesh
		"mountain":
			var mesh := CylinderMesh.new(); mesh.top_radius=.05; mesh.bottom_radius=2.3; mesh.height=8.5; mesh.radial_segments=6; return mesh
		"urban":
			var mesh := BoxMesh.new(); mesh.size=Vector3(2,4.8,2); return mesh
		"swamp":
			var mesh := CylinderMesh.new(); mesh.top_radius=.08; mesh.bottom_radius=.14; mesh.height=2.6; mesh.radial_segments=5; return mesh
	return null

func _add_multimesh(layer_name: String, mesh: Mesh, items: Array, shadow_color: Color, using_blender: bool) -> void:
	var multimesh := MultiMesh.new(); multimesh.transform_format=MultiMesh.TRANSFORM_3D; multimesh.mesh=mesh; multimesh.instance_count=items.size()
	for index in range(items.size()):
		var item: Dictionary = items[index]; var scalar: float = float(item.get("scale",1.0))
		var basis := Basis(Vector3.UP,float(item.get("yaw",0.0))).scaled(Vector3.ONE*scalar)
		multimesh.set_instance_transform(index,Transform3D(basis,item.get("position",Vector3.ZERO)))
	var instance := MultiMeshInstance3D.new(); instance.name=layer_name; instance.multimesh=multimesh
	instance.cast_shadow=GeometryInstance3D.SHADOW_CASTING_SETTING_ON; instance.visibility_range_end=720.0
	instance.visibility_range_fade_mode=GeometryInstance3D.VISIBILITY_RANGE_FADE_SELF
	instance.set_meta("aurexis_shadow_tint",shadow_color); instance.set_meta("aurexis_blender_asset",using_blender); add_child(instance)

func _clear_layers() -> void:
	for child_value in get_children():
		if child_value is Node: (child_value as Node).queue_free()
