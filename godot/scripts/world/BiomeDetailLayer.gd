extends Node3D

## Procedural 3D biome dressing for the strategic world. All geometry is built
## in-house from Godot primitives and instanced through MultiMesh for Android.
const MAP_WIDTH := 2160.0
const MAP_HEIGHT := 1080.0
const BUDGETS := {
	"forest": 2400,
	"desert": 900,
	"mountain": 1000,
	"urban": 520,
	"tundra": 620,
	"swamp": 700,
}
const HEIGHTS := {
	"ocean": -16.0, "coast": -1.5, "plains": 3.0, "forest": 7.5,
	"desert": 5.0, "mountain": 42.0, "tundra": 8.0, "swamp": 1.2, "urban": 9.0,
}

var build_report: Dictionary = {}

func build(world: Dictionary, quality: String = "high") -> Dictionary:
	_clear_layers()
	var placements := _derive_placements(world, quality)
	_add_forest(placements.get("forest", []))
	_add_desert(placements.get("desert", []))
	_add_mountain(placements.get("mountain", []))
	_add_urban(placements.get("urban", []))
	_add_tundra(placements.get("tundra", []))
	_add_swamp(placements.get("swamp", []))
	var counts := {}
	var total := 0
	for biome in placements:
		counts[biome] = placements[biome].size()
		total += placements[biome].size()
	build_report = {"quality": quality, "counts": counts, "total_instances": total, "draw_calls": 6, "deterministic": true}
	set_meta("aurexis_biome_report", build_report)
	return build_report

func _derive_placements(world: Dictionary, quality: String) -> Dictionary:
	var result := {"forest": [], "desert": [], "mountain": [], "urban": [], "tundra": [], "swamp": []}
	var rows := int(world.get("rows", 0))
	var cols := int(world.get("cols", 0))
	var terrain_rows: Variant = world.get("terrain", [])
	var legend: Dictionary = world.get("legend", {})
	if rows <= 0 or cols <= 0 or not terrain_rows is Array:
		return result
	var quality_scale := 1.0
	if quality == "low": quality_scale = 0.34
	elif quality == "medium": quality_scale = 0.62
	elif quality == "ultra": quality_scale = 1.35
	var stride := 1 if quality in ["high", "ultra"] else 2
	for row in range(0, mini(rows, terrain_rows.size()), stride):
		var row_text := String(terrain_rows[row])
		for col in range(0, mini(cols, row_text.length()), stride):
			var biome := String(legend.get(row_text.substr(col, 1), "ocean"))
			if not result.has(biome): continue
			var chance := _density_for(biome) * quality_scale
			var copies := 2 if biome == "forest" and quality == "ultra" else 1
			for copy in range(copies):
				var seed := row * 8191 + col * 131 + copy * 104729
				if _hash01(seed) > chance: continue
				var limit := int(float(BUDGETS[biome]) * quality_scale)
				if result[biome].size() >= limit: continue
				var x := -MAP_WIDTH * 0.5 + (float(col) + 0.5 + (_hash01(seed + 7) - 0.5) * 0.72) * MAP_WIDTH / float(cols)
				var z := -MAP_HEIGHT * 0.5 + (float(row) + 0.5 + (_hash01(seed + 19) - 0.5) * 0.72) * MAP_HEIGHT / float(rows)
				var scale := 0.72 + _hash01(seed + 31) * 0.75
				var yaw := _hash01(seed + 47) * TAU
				result[biome].append({"position": Vector3(x, float(HEIGHTS.get(biome, 2.0)), z), "scale": scale, "yaw": yaw})
	return result

func _density_for(biome: String) -> float:
	match biome:
		"forest": return 0.82
		"urban": return 0.68
		"mountain": return 0.58
		"swamp": return 0.52
		"desert": return 0.44
		"tundra": return 0.34
	return 0.0

func _hash01(value: int) -> float:
	var n := value
	n = ((n >> 16) ^ n) * 0x45d9f3b
	n = ((n >> 16) ^ n) * 0x45d9f3b
	n = (n >> 16) ^ n
	return float(n & 0x7fffffff) / 2147483647.0

func _add_forest(items: Array) -> void:
	var mesh := CylinderMesh.new()
	mesh.top_radius = 0.18
	mesh.bottom_radius = 1.45
	mesh.height = 5.8
	mesh.radial_segments = 7
	mesh.rings = 2
	_add_multimesh("ForestCanopy", mesh, items, Color(0.055, 0.22, 0.105), Color(0.01, 0.055, 0.025), Vector3(1.0, 1.0, 1.0))

func _add_desert(items: Array) -> void:
	var mesh := SphereMesh.new()
	mesh.radius = 1.0
	mesh.height = 1.3
	mesh.radial_segments = 8
	mesh.rings = 4
	_add_multimesh("DesertOutcrops", mesh, items, Color(0.62, 0.38, 0.16), Color(0.12, 0.06, 0.02), Vector3(1.8, 0.55, 0.8))

func _add_mountain(items: Array) -> void:
	var mesh := CylinderMesh.new()
	mesh.top_radius = 0.05
	mesh.bottom_radius = 2.3
	mesh.height = 8.5
	mesh.radial_segments = 6
	mesh.rings = 1
	_add_multimesh("MountainCrags", mesh, items, Color(0.31, 0.32, 0.34), Color(0.025, 0.03, 0.035), Vector3(1.0, 1.0, 1.0))

func _add_urban(items: Array) -> void:
	var mesh := BoxMesh.new()
	mesh.size = Vector3(2.0, 4.8, 2.0)
	_add_multimesh("UrbanBlocks", mesh, items, Color(0.22, 0.27, 0.31), Color(0.04, 0.055, 0.07), Vector3(1.0, 1.0, 1.0), Color(0.12, 0.28, 0.40))

func _add_tundra(items: Array) -> void:
	var mesh := SphereMesh.new()
	mesh.radius = 0.85
	mesh.height = 0.7
	mesh.radial_segments = 7
	mesh.rings = 3
	_add_multimesh("TundraRocks", mesh, items, Color(0.63, 0.72, 0.75), Color(0.08, 0.12, 0.15), Vector3(1.4, 0.45, 1.1))

func _add_swamp(items: Array) -> void:
	var mesh := CylinderMesh.new()
	mesh.top_radius = 0.08
	mesh.bottom_radius = 0.14
	mesh.height = 2.6
	mesh.radial_segments = 5
	_add_multimesh("SwampReeds", mesh, items, Color(0.18, 0.31, 0.12), Color(0.02, 0.07, 0.025), Vector3(0.75, 1.0, 0.75))

func _add_multimesh(layer_name: String, mesh: PrimitiveMesh, items: Array, albedo: Color, shadow_color: Color, base_scale: Vector3, emission: Color = Color.BLACK) -> void:
	if items.is_empty(): return
	var material := StandardMaterial3D.new()
	material.albedo_color = albedo
	material.roughness = 0.88
	material.metallic = 0.03
	if emission != Color.BLACK:
		material.emission_enabled = true
		material.emission = emission
		material.emission_energy_multiplier = 0.35
	mesh.material = material
	var multimesh := MultiMesh.new()
	multimesh.transform_format = MultiMesh.TRANSFORM_3D
	multimesh.mesh = mesh
	multimesh.instance_count = items.size()
	for index in range(items.size()):
		var item: Dictionary = items[index]
		var scalar := float(item.get("scale", 1.0))
		var basis := Basis(Vector3.UP, float(item.get("yaw", 0.0))).scaled(base_scale * scalar)
		multimesh.set_instance_transform(index, Transform3D(basis, item.get("position", Vector3.ZERO)))
	var instance := MultiMeshInstance3D.new()
	instance.name = layer_name
	instance.multimesh = multimesh
	instance.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_ON
	instance.visibility_range_end = 720.0
	instance.visibility_range_fade_mode = GeometryInstance3D.VISIBILITY_RANGE_FADE_SELF
	instance.set_meta("aurexis_shadow_tint", shadow_color)
	add_child(instance)

func _clear_layers() -> void:
	for child in get_children():
		child.queue_free()
