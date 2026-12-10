extends Node3D

## Data-driven facility renderer. Model-specific Blender GLBs are preferred;
## compact procedural boxes remain a safe fallback when an asset is absent.
const MAP_SCALE := 6.0
const GENERATED_ROOT := "res://assets/generated/facilities"
const MAX_PER_TIER := {"low": 180, "medium": 360, "high": 720, "ultra": 1100}
const RING_RADII := [0.0, 7.5, 12.5, 18.0, 24.0]

var build_report: Dictionary = {}
var generated_meshes: Dictionary = {}
var specific_assets: Dictionary = {}

func build(cities: Array, building_defs: Array, quality: String = "high") -> Dictionary:
	_clear_layers()
	var tier: String = _normalise_quality(quality)
	var definitions: Dictionary = _index_by_id(building_defs)
	var placements: Array = _derive_placements(cities, definitions, tier)
	var grouped: Dictionary = {}
	var archetypes: Dictionary = {}
	var weapon_sites: int = 0
	for placement_value: Variant in placements:
		if not (placement_value is Dictionary):
			continue
		var placement: Dictionary = placement_value
		var building_id: String = str(placement.get("id", ""))
		if not grouped.has(building_id):
			grouped[building_id] = []
		var group: Array = grouped[building_id]
		group.append(placement)
		grouped[building_id] = group
		archetypes[str(placement.get("archetype", "generic"))] = true
		if bool(placement.get("armed", false)):
			weapon_sites += 1
	var ids: Array = grouped.keys()
	ids.sort()
	for id_value: Variant in ids:
		var building_id: String = str(id_value)
		_build_batch(building_id, grouped[building_id], tier)
	build_report = {
		"quality": tier,
		"facilities": placements.size(),
		"weapon_sites": weapon_sites,
		"archetypes": archetypes.size(),
		"draw_calls": _active_layer_count(),
		"blender_assets": specific_assets.size(),
		"lod": _lod_for_quality(tier),
		"deterministic": true,
	}
	set_meta("aurexis_facility_report", build_report)
	return build_report

func _build_batch(building_id: String, placements: Array, quality: String) -> void:
	if placements.is_empty():
		return
	var mesh: Mesh = _generated_facility_mesh(building_id, _lod_for_quality(quality))
	if mesh == null:
		mesh = _fallback_mesh()
	var multimesh := MultiMesh.new()
	multimesh.transform_format = MultiMesh.TRANSFORM_3D
	multimesh.mesh = mesh
	multimesh.instance_count = placements.size()
	for index in range(placements.size()):
		var placement: Dictionary = placements[index]
		var yaw: float = float(placement.get("yaw", 0.0))
		var scale: float = float(placement.get("scale", 1.0))
		var basis := Basis(Vector3.UP, yaw).scaled(Vector3.ONE * scale)
		multimesh.set_instance_transform(index, Transform3D(basis, placement.get("position", Vector3.ZERO)))
	var instance := MultiMeshInstance3D.new()
	instance.name = "Facility_%s" % _slug(building_id).capitalize()
	instance.multimesh = multimesh
	instance.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_ON if quality in ["high", "ultra"] else GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	instance.visibility_range_end = 700.0
	instance.visibility_range_fade_mode = GeometryInstance3D.VISIBILITY_RANGE_FADE_SELF
	add_child(instance)

func _generated_facility_mesh(building_id: String, lod: int) -> Mesh:
	var cache_key := "%s:%d" % [building_id, lod]
	if generated_meshes.has(cache_key):
		return generated_meshes[cache_key] as Mesh
	var path := "%s/%s_lod%d.glb" % [GENERATED_ROOT, _slug(building_id), lod]
	var mesh := _load_glb_mesh(path)
	if mesh != null:
		generated_meshes[cache_key] = mesh
		specific_assets[cache_key] = true
	return mesh

func _load_glb_mesh(path: String) -> Mesh:
	if not ResourceLoader.exists(path):
		return null
	var packed_value: Variant = load(path)
	if not (packed_value is PackedScene):
		return null
	var root: Node = (packed_value as PackedScene).instantiate()
	var mesh: Mesh = _find_mesh(root)
	root.free()
	return mesh

func _find_mesh(node: Node) -> Mesh:
	if node is MeshInstance3D:
		return (node as MeshInstance3D).mesh
	for child_value: Variant in node.get_children():
		if child_value is Node:
			var found: Mesh = _find_mesh(child_value as Node)
			if found != null:
				return found
	return null

func _fallback_mesh() -> Mesh:
	var mesh := BoxMesh.new()
	mesh.size = Vector3(7.0, 4.0, 6.0)
	var material := StandardMaterial3D.new()
	material.albedo_color = Color(0.25, 0.29, 0.31)
	material.metallic = 0.35
	material.roughness = 0.58
	mesh.material = material
	return mesh

func _derive_placements(cities: Array, definitions: Dictionary, quality: String) -> Array:
	var placements: Array = []
	var limit: int = int(MAX_PER_TIER.get(quality, MAX_PER_TIER["high"]))
	for city_value: Variant in cities:
		if placements.size() >= limit:
			break
		if not (city_value is Dictionary):
			continue
		var city: Dictionary = city_value
		var building_ids: Variant = city.get("buildings", [])
		if not (building_ids is Array) or building_ids.is_empty():
			continue
		var city_position := _lat_lon_to_map(float(city.get("lat", 0.0)), float(city.get("lon", 0.0)), 7.0)
		var city_seed: int = _stable_hash(str(city.get("id", "city")))
		for local_index in range(building_ids.size()):
			if placements.size() >= limit:
				break
			var building_id: String = str(building_ids[local_index])
			var definition: Dictionary = definitions.get(building_id, {})
			if definition.is_empty():
				continue
			var ring: int = mini(4, 1 + local_index / 6)
			var slots: int = maxi(1, ring * 6)
			var angle: float = TAU * float(local_index % slots) / float(slots) + _hash01(city_seed + local_index * 17) * 0.42
			var radius: float = float(RING_RADII[ring]) * (0.82 + _hash01(city_seed + local_index * 31) * 0.28)
			placements.append({
				"id": building_id,
				"position": city_position + Vector3(cos(angle) * radius, 0.0, sin(angle) * radius),
				"yaw": angle + PI * 0.5,
				"scale": _facility_scale(definition),
				"archetype": _archetype(definition),
				"armed": not _as_array(definition.get("weaponIds", [])).is_empty(),
			})
	return placements

func _facility_scale(definition: Dictionary) -> float:
	var category: String = str(definition.get("category", ""))
	if category in ["airport", "port"]:
		return 1.25
	if category in ["industrial", "energy"]:
		return 1.12
	if category in ["radar", "communications", "airDefense"]:
		return 0.9
	return 1.0

func _archetype(definition: Dictionary) -> String:
	var id: String = str(definition.get("id", ""))
	var category: String = str(definition.get("category", ""))
	if category == "airport" or id.contains("airbase") or id.contains("airfield"): return "airfield"
	if category == "port" or id.contains("shipyard") or id.contains("naval"): return "naval"
	if id.contains("depot") or id.contains("refinery"): return "storage"
	if category in ["industrial", "energy"] or id.contains("factory") or id.contains("plant") or id.contains("mine"): return "industrial"
	if category in ["radar", "communications"] or id.contains("radar") or id.contains("intel") or id.contains("comms"): return "radar"
	if category == "airDefense" or id.contains("sam") or id.contains("coastal_defense"): return "defense"
	if category == "headquarters" or id.contains("command") or id == "building.hq": return "command"
	return "generic"

func _lod_for_quality(tier: String) -> int:
	if tier == "low": return 2
	if tier == "medium": return 1
	return 0

func _normalise_quality(tier: String) -> String:
	var value := tier.to_lower()
	return value if value in MAX_PER_TIER else "high"

func _slug(building_id: String) -> String:
	return building_id.trim_prefix("building.").replace(".", "_")

func _active_layer_count() -> int:
	var count := 0
	for child: Node in get_children():
		if child is MultiMeshInstance3D:
			count += 1
	return count

func _index_by_id(items: Array) -> Dictionary:
	var result: Dictionary = {}
	for value: Variant in items:
		if value is Dictionary:
			var item: Dictionary = value
			result[str(item.get("id", ""))] = item
	return result

func _as_array(value: Variant) -> Array:
	return value if value is Array else []

func _stable_hash(text: String) -> int:
	var value: int = 2166136261
	for character: int in text.to_utf8_buffer():
		value = (value ^ character) * 16777619
	return value & 0x7fffffff

func _hash01(value: int) -> float:
	var n: int = value
	n = ((n >> 16) ^ n) * 0x45d9f3b
	n = ((n >> 16) ^ n) * 0x45d9f3b
	n = (n >> 16) ^ n
	return float(n & 0x7fffffff) / 2147483647.0

func _lat_lon_to_map(lat: float, lon: float, height: float) -> Vector3:
	return Vector3(clampf(lon, -180.0, 180.0) * MAP_SCALE, height, -clampf(lat, -90.0, 90.0) * MAP_SCALE)

func _clear_layers() -> void:
	for child: Node in get_children():
		child.queue_free()
