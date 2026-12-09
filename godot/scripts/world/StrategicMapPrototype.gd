extends Node3D

const BiomeDetailLayer = preload("res://scripts/world/BiomeDetailLayer.gd")
const StrategicFacilityLayer = preload("res://scripts/world/StrategicFacilityLayer.gd")
const MAP_WIDTH := 2160.0
const MAP_HEIGHT := 1080.0
const TERRAIN_COLORS := {
	"ocean": Color(0.027, 0.113, 0.196), "coast": Color(0.070, 0.376, 0.470),
	"plains": Color(0.396, 0.462, 0.290), "forest": Color(0.145, 0.301, 0.211),
	"desert": Color(0.666, 0.541, 0.313), "mountain": Color(0.372, 0.356, 0.341),
	"tundra": Color(0.576, 0.647, 0.650), "swamp": Color(0.207, 0.309, 0.270),
	"urban": Color(0.505, 0.470, 0.403),
}
const TERRAIN_HEIGHTS := {"ocean": 0.25, "coast": 0.7, "plains": 2.0, "forest": 4.2, "desert": 2.8, "mountain": 18.0, "tundra": 3.0, "swamp": 1.2, "urban": 4.8}

func bootstrap_from_existing_data() -> Dictionary:
	var data := AurexisDataBridge.load_all(true)
	var validation := AurexisDataBridge.validate_loaded()
	if not bool(validation.get("ok", false)):
		push_error("AUREXIS data validation failed: %s" % validation.get("errors", []))
		return validation
	var world: Dictionary = data.get("world", {})
	# Terrain3D owns the live ground when its native class is installed. The
	# fallback mesh remains available for editor/test environments without it.
	if not ClassDB.class_exists("Terrain3D"):
		_build_world_terrain(world)
	var biome_details := BiomeDetailLayer.new()
	biome_details.name = "BiomeDetailLayer"
	add_child(biome_details)
	validation["biome_detail"] = biome_details.build(world, "high")
	var cities := _as_array(data.get("cities", []))
	var countries := _as_array(data.get("countries", []))
	var buildings := _as_array(data.get("buildings", []))
	var facility_details := StrategicFacilityLayer.new()
	facility_details.name = "StrategicFacilityLayer"
	add_child(facility_details)
	validation["facility_detail"] = facility_details.build(cities, buildings, "high")
	_build_city_lights(cities)
	_build_country_anchors(countries, cities)
	validation["rendered_countries"] = countries.size()
	validation["rendered_cities"] = cities.size()
	return validation

func _as_array(value: Variant) -> Array:
	if value is Array: return value
	if value is Dictionary and value.has("items") and value["items"] is Array: return value["items"]
	return []

func _build_world_terrain(world: Dictionary) -> void:
	var cols := int(world.get("cols", 0)); var rows := int(world.get("rows", 0))
	var terrain_rows: Variant = world.get("terrain", []); var legend: Dictionary = world.get("legend", {})
	if cols <= 0 or rows <= 0 or not terrain_rows is Array: return
	var vertices := PackedVector3Array(); var normals := PackedVector3Array(); var colors := PackedColorArray(); var indices := PackedInt32Array()
	var cell_width := MAP_WIDTH / float(cols); var cell_height := MAP_HEIGHT / float(rows)
	for row_index in range(mini(rows, terrain_rows.size())):
		var row_text := String(terrain_rows[row_index])
		for col_index in range(mini(cols, row_text.length())):
			var terrain_id := String(legend.get(row_text.substr(col_index, 1), "ocean"))
			var color: Color = TERRAIN_COLORS.get(terrain_id, TERRAIN_COLORS["ocean"]); var elevation := float(TERRAIN_HEIGHTS.get(terrain_id, 1.0))
			var x0 := -MAP_WIDTH * 0.5 + col_index * cell_width; var x1 := x0 + cell_width + 0.025
			var z0 := -MAP_HEIGHT * 0.5 + row_index * cell_height; var z1 := z0 + cell_height + 0.025; var base := vertices.size()
			vertices.append_array(PackedVector3Array([Vector3(x0, elevation, z0), Vector3(x1, elevation, z0), Vector3(x1, elevation, z1), Vector3(x0, elevation, z1)]))
			for unused_corner in range(4): normals.append(Vector3.UP); colors.append(color)
			indices.append_array(PackedInt32Array([base, base + 1, base + 2, base, base + 2, base + 3]))
	if vertices.is_empty(): return
	var arrays := []; arrays.resize(Mesh.ARRAY_MAX); arrays[Mesh.ARRAY_VERTEX] = vertices; arrays[Mesh.ARRAY_NORMAL] = normals; arrays[Mesh.ARRAY_COLOR] = colors; arrays[Mesh.ARRAY_INDEX] = indices
	var mesh := ArrayMesh.new(); mesh.add_surface_from_arrays(Mesh.PRIMITIVE_TRIANGLES, arrays)
	var material := StandardMaterial3D.new(); material.vertex_color_use_as_albedo = true; material.roughness = 0.93; mesh.surface_set_material(0, material)
	var terrain := MeshInstance3D.new(); terrain.name = "StrategicWorldTerrain"; terrain.mesh = mesh; terrain.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF; add_child(terrain)

func _build_city_lights(cities: Array) -> void:
	if cities.is_empty(): return
	var marker_mesh := SphereMesh.new(); marker_mesh.radius = 1.8; marker_mesh.height = 3.6; marker_mesh.radial_segments = 8; marker_mesh.rings = 4
	var material := StandardMaterial3D.new(); material.albedo_color = Color(0.97, 0.72, 0.22); material.emission_enabled = true; material.emission = Color(0.55, 0.24, 0.025); material.emission_energy_multiplier = 1.8; marker_mesh.material = material
	var multimesh := MultiMesh.new(); multimesh.transform_format = MultiMesh.TRANSFORM_3D; multimesh.mesh = marker_mesh; multimesh.instance_count = cities.size()
	for i in range(cities.size()):
		var city: Dictionary = cities[i]; var marker_position := _lat_lon_to_map(float(city.get("lat", 0.0)), float(city.get("lon", 0.0)), 7.0)
		var tier := String(city.get("tier", "small")); var marker_scale := 2.15 if tier == "capital" else (1.55 if tier == "major" else 1.0)
		multimesh.set_instance_transform(i, Transform3D(Basis().scaled(Vector3.ONE * marker_scale), marker_position))
	var instance := MultiMeshInstance3D.new(); instance.name = "CityLights"; instance.multimesh = multimesh; instance.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF; add_child(instance)

func _build_country_anchors(countries: Array, cities: Array) -> void:
	var cities_by_id: Dictionary = {}; for city in cities: if city is Dictionary: cities_by_id[String(city.get("id", ""))] = city
	var marker_mesh := CylinderMesh.new(); marker_mesh.top_radius = 2.5; marker_mesh.bottom_radius = 4.4; marker_mesh.height = 10.0; marker_mesh.radial_segments = 10
	for country in countries:
		if not country is Dictionary: continue
		var capital: Dictionary = cities_by_id.get(String(country.get("capitalCityId", "")), {}); if capital.is_empty(): continue
		var anchor := Node3D.new(); anchor.name = "Country_%s" % String(country.get("id", "unknown")).replace(".", "_"); anchor.position = _lat_lon_to_map(float(capital.get("lat", 0.0)), float(capital.get("lon", 0.0)), 7.0)
		var marker := MeshInstance3D.new(); marker.mesh = marker_mesh
		var material := StandardMaterial3D.new(); material.albedo_color = Color.from_string(String(country.get("color", "#d6aa4a")), Color(0.839, 0.666, 0.290)); material.metallic = 0.45; material.roughness = 0.38; marker.material_override = material; anchor.add_child(marker)
		var label := Label3D.new(); label.text = String(country.get("id", "country")).trim_prefix("country.").replace("_", " ").to_upper(); label.position = Vector3(0.0, 13.0, 0.0); label.font_size = 26; label.outline_size = 8; label.modulate = Color(0.94, 0.82, 0.54); label.outline_modulate = Color(0.015, 0.025, 0.04, 0.94); label.billboard = BaseMaterial3D.BILLBOARD_ENABLED; label.no_depth_test = true; label.fixed_size = true; anchor.add_child(label); add_child(anchor)

func _lat_lon_to_map(lat: float, lon: float, height: float) -> Vector3:
	return Vector3(clampf(lon, -180.0, 180.0) * 6.0, height, -clampf(lat, -90.0, 90.0) * 6.0)
