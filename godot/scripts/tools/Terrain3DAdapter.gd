extends RefCounted

const WORLD_SIZE := Vector2(2160.0, 1080.0)
const REGION_SIZE := 256
const MAP_ASPECT := 2
const TERRAIN_COLORS := {
	"ocean": Color(0.018, 0.086, 0.165), "coast": Color(0.055, 0.355, 0.420),
	"plains": Color(0.365, 0.430, 0.245), "forest": Color(0.105, 0.255, 0.150),
	"desert": Color(0.690, 0.560, 0.310), "mountain": Color(0.390, 0.375, 0.355),
	"tundra": Color(0.610, 0.690, 0.700), "swamp": Color(0.160, 0.265, 0.205),
	"urban": Color(0.500, 0.465, 0.405),
}
const TERRAIN_HEIGHTS := {
	"ocean": -16.0, "coast": -1.5, "plains": 3.0, "forest": 7.5,
	"desert": 5.0, "mountain": 42.0, "tundra": 8.0, "swamp": 1.2, "urban": 9.0,
}
const TERRAIN_TEXTURE_IDS := {
	"ocean": 0, "coast": 1, "plains": 2, "forest": 3, "desert": 4,
	"mountain": 5, "tundra": 6, "swamp": 7, "urban": 8,
}

var terrain_node: Node = null
var build_report: Dictionary = {}

func tool_id() -> String:
	return "Terrain3D"

func is_available() -> bool:
	return ClassDB.class_exists("Terrain3D")

func mode() -> String:
	return "Terrain3D GDExtension with AUREXIS world height/color/control data" if is_available() else "fallback MeshInstance3D terrain until addon is fetched"

func notes() -> String:
	return "Builds a 2:1 world map from data/map/world.json. Height, biome colour, and raw Terrain3D control maps share one projection."

func mount(root: Node) -> void:
	var world: Dictionary = _load_world()
	if is_available():
		var terrain_object: Object = ClassDB.instantiate("Terrain3D")
		if terrain_object is Node:
			terrain_node = terrain_object as Node
			terrain_node.name = "Terrain3DWorld"
			build_report = _build_map_images(world, REGION_SIZE)
			terrain_node.set_meta("aurexis_world_report", build_report)
			terrain_node.set("region_size", REGION_SIZE)
			# 512 x 256 samples at this spacing cover exactly 2160 x 1080 world units.
			terrain_node.set("vertex_spacing", WORLD_SIZE.y / float(REGION_SIZE))
			terrain_node.set("cast_shadows", GeometryInstance3D.SHADOW_CASTING_SETTING_ON)
			root.add_child(terrain_node)
			if terrain_node.is_inside_tree() and terrain_node.get("data") != null:
				_apply_world_to_native_terrain(terrain_node)
			else:
				terrain_node.ready.connect(_apply_world_to_native_terrain.bind(terrain_node), CONNECT_ONE_SHOT)
			return
	_mount_fallback_mesh(root, world)

func _load_world() -> Dictionary:
	var bridge_script: Script = load("res://scripts/data/AurexisDataBridge.gd") as Script
	if bridge_script != null:
		var bridge: Node = bridge_script.new()
		var data: Dictionary = bridge.load_all(true)
		var world: Variant = data.get("world", {})
		if world is Dictionary:
			return world
	return {}

func _apply_world_to_native_terrain(terrain: Node) -> void:
	if build_report.is_empty():
		return
	var data_variant: Variant = terrain.get("data")
	if data_variant == null or not data_variant is Object:
		build_report["native_import"] = "failed:data_uninitialised"
		terrain.set_meta("aurexis_world_report", build_report)
		return
	var data_object: Object = data_variant as Object
	if not data_object.has_method("import_images"):
		build_report["native_import"] = "failed:import_images_unavailable"
		terrain.set_meta("aurexis_world_report", build_report)
		return
	var images: Array[Image] = [build_report["height_map"], build_report["control_map"], build_report["color_map"]]
	data_object.call("import_images", images, Vector3(-WORLD_SIZE.x * 0.5, 0.0, -WORLD_SIZE.y * 0.5), 0.0, 1.0)
	build_report["native_import"] = "import_images"
	terrain.set_meta("aurexis_world_report", build_report)

func _build_map_images(world: Dictionary, height: int) -> Dictionary:
	var width := height * MAP_ASPECT
	var height_map := Image.create(width, height, false, Image.FORMAT_RF)
	var color_map := Image.create(width, height, false, Image.FORMAT_RGBA8)
	# Terrain3D interprets FORMAT_RF storage as packed uint32 control bits. Build
	# those bytes directly; converting the integer to a float loses high bits.
	var control_bytes := PackedByteArray()
	control_bytes.resize(width * height * 4)
	var min_height := INF
	var max_height := -INF
	var terrain_counts: Dictionary = {}
	for y in range(height):
		for x in range(width):
			var uv := Vector2(float(x) / float(width - 1), float(y) / float(height - 1))
			var terrain_id := _terrain_at(world, uv)
			var sample_height := _height_for(terrain_id, uv)
			var color: Color = TERRAIN_COLORS.get(terrain_id, TERRAIN_COLORS["plains"])
			var control_bits := _encode_control(int(TERRAIN_TEXTURE_IDS.get(terrain_id, 2)), 0, terrain_id != "ocean")
			height_map.set_pixel(x, y, Color(sample_height, 0.0, 0.0, 1.0))
			color_map.set_pixel(x, y, Color(color.r, color.g, color.b, 0.58))
			control_bytes.encode_u32((y * width + x) * 4, control_bits)
			min_height = minf(min_height, sample_height)
			max_height = maxf(max_height, sample_height)
			terrain_counts[terrain_id] = int(terrain_counts.get(terrain_id, 0)) + 1
	var control_map := Image.create_from_data(width, height, false, Image.FORMAT_RF, control_bytes)
	return {
		"height_map": height_map, "color_map": color_map, "control_map": control_map,
		"min_height": min_height, "max_height": max_height, "terrain_counts": terrain_counts,
		"region_size": height, "map_width": width, "map_height": height,
		"world_aspect": float(width) / float(height), "control_encoding": "terrain3d_u32_le",
	}

func _terrain_at(world: Dictionary, uv: Vector2) -> String:
	var rows := int(world.get("rows", 0))
	var cols := int(world.get("cols", 0))
	var terrain_rows: Variant = world.get("terrain", [])
	var legend: Dictionary = world.get("legend", {})
	if rows <= 0 or cols <= 0 or not terrain_rows is Array:
		return "plains"
	var col := clampi(int(floor(uv.x * float(cols))), 0, cols - 1)
	var row := clampi(int(floor(uv.y * float(rows))), 0, rows - 1)
	var row_text := String(terrain_rows[row])
	if col >= row_text.length():
		return "ocean"
	return String(legend.get(row_text.substr(col, 1), "ocean"))

func _height_for(terrain_id: String, uv: Vector2) -> float:
	var base := float(TERRAIN_HEIGHTS.get(terrain_id, 1.0))
	var ridged := absf(_noise01(uv, 13.73) - 0.5) * 2.0
	var soft := _noise01(uv, 41.19)
	if terrain_id == "mountain": return base + ridged * 34.0 + soft * 9.0
	if terrain_id == "forest": return base + soft * 4.5
	if terrain_id == "desert": return base + sin(uv.x * 96.0 + uv.y * 37.0) * 1.8 + soft * 2.0
	if terrain_id == "ocean": return base - soft * 8.0
	if terrain_id == "coast": return base + soft * 2.0
	return base + (soft - 0.5) * 2.2

func _noise01(uv: Vector2, salt: float) -> float:
	var value := sin((uv.x * 127.1 + uv.y * 311.7 + salt) * 43758.5453)
	return value - floor(value)

func _encode_control(base_id: int, overlay_id: int, navigation: bool) -> int:
	var bits := 0
	bits |= (base_id & 0x1F) << 27
	bits |= (overlay_id & 0x1F) << 22
	bits |= (3 & 0x7) << 7
	bits |= (1 if navigation else 0) << 1
	bits |= 1
	return bits

func _mount_fallback_mesh(root: Node, world: Dictionary) -> void:
	var instance := MeshInstance3D.new()
	instance.name = "FallbackStrategicTerrain"
	instance.mesh = _build_fallback_mesh(world)
	instance.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_ON
	root.add_child(instance)

func _build_fallback_mesh(world: Dictionary) -> ArrayMesh:
	var cols := int(world.get("cols", 0))
	var rows := int(world.get("rows", 0))
	var terrain_rows: Variant = world.get("terrain", [])
	if cols <= 0 or rows <= 0 or not terrain_rows is Array: return ArrayMesh.new()
	var vertices := PackedVector3Array()
	var normals := PackedVector3Array()
	var colors := PackedColorArray()
	var indices := PackedInt32Array()
	var cell_width := WORLD_SIZE.x / float(cols)
	var cell_depth := WORLD_SIZE.y / float(rows)
	for row_index in range(mini(rows, terrain_rows.size())):
		var row_text := String(terrain_rows[row_index])
		for col_index in range(mini(cols, row_text.length())):
			var uv := Vector2(float(col_index) / float(cols), float(row_index) / float(rows))
			var terrain_id := _terrain_at(world, uv)
			var sample_height := _height_for(terrain_id, uv)
			var color: Color = TERRAIN_COLORS.get(terrain_id, TERRAIN_COLORS["plains"])
			var x0 := -WORLD_SIZE.x * 0.5 + col_index * cell_width
			var x1 := x0 + cell_width + 0.025
			var z0 := -WORLD_SIZE.y * 0.5 + row_index * cell_depth
			var z1 := z0 + cell_depth + 0.025
			var base := vertices.size()
			vertices.append_array(PackedVector3Array([Vector3(x0, sample_height, z0), Vector3(x1, sample_height, z0), Vector3(x1, sample_height, z1), Vector3(x0, sample_height, z1)]))
			for unused_corner in range(4):
				normals.append(Vector3.UP)
				colors.append(color)
			indices.append_array(PackedInt32Array([base, base + 1, base + 2, base, base + 2, base + 3]))
	var arrays := []
	arrays.resize(Mesh.ARRAY_MAX)
	arrays[Mesh.ARRAY_VERTEX] = vertices
	arrays[Mesh.ARRAY_NORMAL] = normals
	arrays[Mesh.ARRAY_COLOR] = colors
	arrays[Mesh.ARRAY_INDEX] = indices
	var mesh := ArrayMesh.new()
	mesh.add_surface_from_arrays(Mesh.PRIMITIVE_TRIANGLES, arrays)
	var material := StandardMaterial3D.new()
	material.vertex_color_use_as_albedo = true
	material.roughness = 0.92
	mesh.surface_set_material(0, material)
	return mesh
