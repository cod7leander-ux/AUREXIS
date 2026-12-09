extends Node3D

## Data-driven 3D facilities for the strategic map. The layer turns every real
## city building definition into a deterministic compound assembled from in-house
## primitive geometry. Shared MultiMeshes keep the Android draw-call budget low.
const MAP_SCALE := 6.0
const MAX_PER_TIER := {"low": 180, "medium": 360, "high": 720, "ultra": 1100}
const RING_RADII := [0.0, 7.5, 12.5, 18.0, 24.0]

var build_report: Dictionary = {}

func build(cities: Array, building_defs: Array, quality: String = "high") -> Dictionary:
	_clear_layers()
	var definitions: Dictionary = _index_by_id(building_defs)
	var placements: Array = _derive_placements(cities, definitions, quality)
	var layers: Dictionary = _component_layers(placements)
	_add_box_layer("FacilityFoundations", layers.get("foundation", []), Color(0.075, 0.09, 0.105), Vector3(1.0, 1.0, 1.0))
	_add_box_layer("FacilityMainBlocks", layers.get("block", []), Color.WHITE, Vector3(1.0, 1.0, 1.0), true)
	_add_box_layer("FacilityRoofs", layers.get("roof", []), Color(0.16, 0.20, 0.24), Vector3(1.0, 1.0, 1.0))
	_add_cylinder_layer("FacilityTowers", layers.get("tower", []), Color(0.22, 0.27, 0.30), false)
	_add_sphere_layer("FacilityDomes", layers.get("dome", []), Color(0.50, 0.64, 0.69), Vector3(1.0, 0.52, 1.0))
	_add_box_layer("FacilityRunways", layers.get("runway", []), Color(0.095, 0.105, 0.115), Vector3(1.0, 1.0, 1.0))
	_add_cylinder_layer("FacilityStorageTanks", layers.get("tank", []), Color(0.37, 0.40, 0.40), true)
	_add_box_layer("FacilityWeaponLaunchers", layers.get("weapon", []), Color(0.25, 0.30, 0.25), Vector3(1.0, 1.0, 1.0))
	_add_cylinder_layer("FacilityRadarMasts", layers.get("radar", []), Color(0.33, 0.38, 0.39), false)
	_add_box_layer("FacilityServiceRoads", layers.get("road", []), Color(0.12, 0.13, 0.14), Vector3(1.0, 1.0, 1.0))
	var archetypes: Dictionary = {}
	var weapon_sites := 0
	for placement_value: Variant in placements:
		var placement: Dictionary = placement_value
		archetypes[String(placement.get("archetype", "generic"))] = true
		if bool(placement.get("armed", false)): weapon_sites += 1
	build_report = {
		"quality": quality,
		"facilities": placements.size(),
		"weapon_sites": weapon_sites,
		"archetypes": archetypes.size(),
		"draw_calls": _active_layer_count(),
		"deterministic": true,
	}
	set_meta("aurexis_facility_report", build_report)
	return build_report

func _derive_placements(cities: Array, definitions: Dictionary, quality: String) -> Array:
	var placements: Array = []
	var limit := int(MAX_PER_TIER.get(quality, MAX_PER_TIER["high"]))
	for city_value: Variant in cities:
		if placements.size() >= limit: break
		if not city_value is Dictionary: continue
		var city: Dictionary = city_value
		var building_ids: Variant = city.get("buildings", [])
		if not building_ids is Array or building_ids.is_empty(): continue
		var city_position := _lat_lon_to_map(float(city.get("lat", 0.0)), float(city.get("lon", 0.0)), 7.0)
		var city_seed := _stable_hash(String(city.get("id", "city")))
		for local_index in range(building_ids.size()):
			if placements.size() >= limit: break
			var building_id := String(building_ids[local_index])
			var definition: Dictionary = definitions.get(building_id, {})
			if definition.is_empty(): continue
			var ring := mini(4, 1 + local_index / 6)
			var slots := maxi(1, ring * 6)
			var angle := TAU * float(local_index % slots) / float(slots) + _hash01(city_seed + local_index * 17) * 0.42
			var radius := float(RING_RADII[ring]) * (0.82 + _hash01(city_seed + local_index * 31) * 0.28)
			var position := city_position + Vector3(cos(angle) * radius, 0.0, sin(angle) * radius)
			var archetype := _archetype(definition)
			placements.append({
				"id": building_id,
				"position": position,
				"yaw": angle + PI * 0.5,
				"archetype": archetype,
				"color": _archetype_color(archetype),
				"armed": not _as_array(definition.get("weaponIds", [])).is_empty(),
				"radar": float(definition.get("detectionKm", 0.0)) >= 80.0 or not _as_array(definition.get("sensorIds", [])).is_empty(),
			})
	return placements

func _component_layers(placements: Array) -> Dictionary:
	var layers := {"foundation": [], "block": [], "roof": [], "tower": [], "dome": [], "runway": [], "tank": [], "weapon": [], "radar": [], "road": []}
	for value: Variant in placements:
		var item: Dictionary = value
		var position: Vector3 = item.get("position", Vector3.ZERO)
		var yaw := float(item.get("yaw", 0.0))
		var archetype := String(item.get("archetype", "generic"))
		var color: Color = item.get("color", Color.WHITE)
		layers["foundation"].append(_part(position + Vector3(0, 0.18, 0), Vector3(5.2, 0.35, 4.4), yaw, color))
		layers["road"].append(_part(position + Vector3(0, 0.38, 4.0), Vector3(1.25, 0.12, 5.5), yaw, color))
		match archetype:
			"airfield":
				layers["runway"].append(_part(position + Vector3(0, 0.52, 0), Vector3(4.0, 0.16, 15.0), yaw, color))
				layers["block"].append(_part(position + Vector3(5.2, 1.4, 0), Vector3(5.5, 2.8, 3.6), yaw, color))
				layers["tower"].append(_part(position + Vector3(-4.4, 2.5, -2.0), Vector3(0.8, 5.0, 0.8), yaw, color))
			"naval":
				layers["runway"].append(_part(position + Vector3(0, 0.5, -3.5), Vector3(12.0, 0.22, 3.0), yaw, color))
				layers["block"].append(_part(position + Vector3(0, 2.0, 2.0), Vector3(8.0, 4.0, 4.2), yaw, color))
				layers["tower"].append(_part(position + Vector3(4.0, 3.5, 0.5), Vector3(0.65, 7.0, 0.65), yaw, color))
			"industrial":
				layers["block"].append(_part(position + Vector3(0, 2.0, 0), Vector3(8.0, 4.0, 6.0), yaw, color))
				layers["roof"].append(_part(position + Vector3(0, 4.25, 0), Vector3(8.5, 0.45, 6.5), yaw, color))
				layers["tower"].append(_part(position + Vector3(3.0, 4.0, -2.0), Vector3(0.8, 8.0, 0.8), yaw, color))
			"storage":
				for offset in [-2.3, 0.0, 2.3]: layers["tank"].append(_part(position + Vector3(offset, 1.6, 0), Vector3(1.5, 3.2, 1.5), yaw, color))
				layers["block"].append(_part(position + Vector3(0, 1.2, 3.0), Vector3(7.0, 2.4, 2.5), yaw, color))
			"radar":
				layers["block"].append(_part(position + Vector3(0, 1.1, 0), Vector3(5.0, 2.2, 4.0), yaw, color))
				layers["radar"].append(_part(position + Vector3(0, 4.4, 0), Vector3(0.38, 6.6, 0.38), yaw, color))
				layers["dome"].append(_part(position + Vector3(0, 7.2, 0), Vector3(2.1, 1.2, 2.1), yaw, color))
			"defense":
				layers["block"].append(_part(position + Vector3(0, 1.2, 0), Vector3(5.8, 2.4, 5.2), yaw, color))
				for offset in [-2.0, 2.0]: layers["weapon"].append(_part(position + Vector3(offset, 3.0, 0), Vector3(1.0, 1.0, 4.8), yaw - 0.25, color))
				layers["radar"].append(_part(position + Vector3(0, 4.0, -2.0), Vector3(0.3, 5.0, 0.3), yaw, color))
			"command":
				layers["block"].append(_part(position + Vector3(0, 2.4, 0), Vector3(6.5, 4.8, 6.0), yaw, color))
				layers["roof"].append(_part(position + Vector3(0, 5.0, 0), Vector3(7.0, 0.4, 6.5), yaw, color))
				layers["radar"].append(_part(position + Vector3(0, 8.0, 0), Vector3(0.35, 6.0, 0.35), yaw, color))
			_:
				layers["block"].append(_part(position + Vector3(0, 1.8, 0), Vector3(5.5, 3.6, 4.8), yaw, color))
				layers["roof"].append(_part(position + Vector3(0, 3.8, 0), Vector3(5.9, 0.32, 5.2), yaw, color))
		if bool(item.get("armed", false)) and archetype != "defense": layers["weapon"].append(_part(position + Vector3(0, 4.5, -1.0), Vector3(0.9, 0.9, 4.0), yaw, color))
		if bool(item.get("radar", false)) and archetype not in ["radar", "defense", "command"]: layers["radar"].append(_part(position + Vector3(-2.0, 5.0, -1.5), Vector3(0.28, 5.0, 0.28), yaw, color))
	return layers

func _archetype(definition: Dictionary) -> String:
	var id := String(definition.get("id", ""))
	var category := String(definition.get("category", ""))
	if category == "airport" or id.contains("airbase") or id.contains("airfield"): return "airfield"
	if category == "port" or id.contains("shipyard") or id.contains("naval"): return "naval"
	if id.contains("depot") or id.contains("refinery"): return "storage"
	if category in ["industrial", "energy"] or id.contains("factory") or id.contains("plant") or id.contains("mine"): return "industrial"
	if category in ["radar", "communications"] or id.contains("radar") or id.contains("intel") or id.contains("comms"): return "radar"
	if category == "airDefense" or id.contains("sam") or id.contains("coastal_defense"): return "defense"
	if category == "headquarters" or id.contains("command") or id == "building.hq": return "command"
	return "generic"

func _archetype_color(archetype: String) -> Color:
	match archetype:
		"airfield": return Color(0.31, 0.39, 0.36)
		"naval": return Color(0.20, 0.34, 0.42)
		"industrial": return Color(0.39, 0.31, 0.24)
		"storage": return Color(0.34, 0.36, 0.30)
		"radar": return Color(0.22, 0.38, 0.42)
		"defense": return Color(0.29, 0.34, 0.23)
		"command": return Color(0.31, 0.32, 0.40)
	return Color(0.35, 0.35, 0.34)

func _part(position: Vector3, scale: Vector3, yaw: float, color: Color) -> Dictionary:
	return {"position": position, "scale": scale, "yaw": yaw, "color": color}

func _add_box_layer(layer_name: String, items: Array, albedo: Color, base_scale: Vector3, per_instance_color: bool = false) -> void:
	var mesh := BoxMesh.new(); mesh.size = Vector3.ONE
	_add_multimesh(layer_name, mesh, items, albedo, base_scale, per_instance_color)

func _add_cylinder_layer(layer_name: String, items: Array, albedo: Color, capped: bool) -> void:
	var mesh := CylinderMesh.new(); mesh.top_radius = 0.5; mesh.bottom_radius = 0.5; mesh.height = 1.0; mesh.radial_segments = 10 if capped else 7
	_add_multimesh(layer_name, mesh, items, albedo, Vector3.ONE, false)

func _add_sphere_layer(layer_name: String, items: Array, albedo: Color, base_scale: Vector3) -> void:
	var mesh := SphereMesh.new(); mesh.radius = 0.5; mesh.height = 1.0; mesh.radial_segments = 10; mesh.rings = 5
	_add_multimesh(layer_name, mesh, items, albedo, base_scale, false)

func _add_multimesh(layer_name: String, mesh: PrimitiveMesh, items: Array, albedo: Color, base_scale: Vector3, per_instance_color: bool) -> void:
	if items.is_empty(): return
	var material := StandardMaterial3D.new(); material.albedo_color = albedo; material.roughness = 0.72; material.metallic = 0.18; material.vertex_color_use_as_albedo = per_instance_color
	mesh.material = material
	var multimesh := MultiMesh.new(); multimesh.transform_format = MultiMesh.TRANSFORM_3D; multimesh.use_colors = per_instance_color; multimesh.mesh = mesh; multimesh.instance_count = items.size()
	for index in range(items.size()):
		var item: Dictionary = items[index]
		var basis := Basis(Vector3.UP, float(item.get("yaw", 0.0))).scaled(base_scale * Vector3(item.get("scale", Vector3.ONE)))
		multimesh.set_instance_transform(index, Transform3D(basis, item.get("position", Vector3.ZERO)))
		if per_instance_color: multimesh.set_instance_color(index, item.get("color", Color.WHITE))
	var instance := MultiMeshInstance3D.new(); instance.name = layer_name; instance.multimesh = multimesh; instance.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_ON; instance.visibility_range_end = 620.0; instance.visibility_range_fade_mode = GeometryInstance3D.VISIBILITY_RANGE_FADE_SELF; add_child(instance)

func _active_layer_count() -> int:
	var count := 0
	for child: Node in get_children():
		if child is MultiMeshInstance3D: count += 1
	return count

func _index_by_id(items: Array) -> Dictionary:
	var result: Dictionary = {}
	for value: Variant in items:
		if value is Dictionary:
			var item: Dictionary = value
			result[String(item.get("id", ""))] = item
	return result

func _as_array(value: Variant) -> Array:
	return value if value is Array else []

func _stable_hash(text: String) -> int:
	var value := 2166136261
	for character in text.to_utf8_buffer(): value = (value ^ int(character)) * 16777619
	return value & 0x7fffffff

func _hash01(value: int) -> float:
	var n := value; n = ((n >> 16) ^ n) * 0x45d9f3b; n = ((n >> 16) ^ n) * 0x45d9f3b; n = (n >> 16) ^ n
	return float(n & 0x7fffffff) / 2147483647.0

func _lat_lon_to_map(lat: float, lon: float, height: float) -> Vector3:
	return Vector3(clampf(lon, -180.0, 180.0) * MAP_SCALE, height, -clampf(lat, -90.0, 90.0) * MAP_SCALE)

func _clear_layers() -> void:
	for child: Node in get_children(): child.queue_free()
