extends Node3D
# Data-driven 3D presentation for live strategic units.
# Model-specific Blender GLBs are preferred for every unit; archetypes remain fallback.

const MAP_SCALE := 6.0
const QUALITY_LIMITS := {"low": 280, "medium": 700, "high": 1500, "ultra": 3000}
const COLLISION_LIMITS := {"low": 32, "medium": 64, "high": 96, "ultra": 144}
const ARCHETYPES := ["infantry", "armor", "air", "naval", "support"]
const GENERATED_ROOT := "res://assets/generated/units"
const FIGHTER_ROOT := "res://assets/generated/fighters"
const FORCE_ROOT := "res://assets/generated/forces"

var production: Node = null
var quality: String = "high"
var batches: Dictionary = {}
var collision_root: Node3D = null
var visual_count: int = 0
var collision_count: int = 0
var last_report: Dictionary = {}
var generated_meshes: Dictionary = {}
var specific_fighter_assets: Dictionary = {}
var specific_force_assets: Dictionary = {}

func setup(production_service: Node, tier: String = "high") -> void:
	production = production_service
	quality = _normalise_quality(tier)
	if collision_root == null:
		collision_root = Node3D.new()
		collision_root.name = "JoltUnitCollisionProxies"
		add_child(collision_root)
	if production != null and production.has_signal("unit_spawned"):
		if not production.unit_spawned.is_connected(_on_unit_spawned):
			production.unit_spawned.connect(_on_unit_spawned)
	refresh()

func apply_quality(tier: String) -> void:
	var next_quality := _normalise_quality(tier)
	if next_quality == quality:
		return
	quality = next_quality
	refresh()

func refresh() -> Dictionary:
	_clear_batches()
	_clear_collisions()
	visual_count = 0
	collision_count = 0
	if production == null:
		last_report = _report()
		return last_report
	var grouped: Dictionary = {}
	var visual_limit := int(QUALITY_LIMITS.get(quality, QUALITY_LIMITS["high"]))
	for unit_value in production.spawned_units:
		if not (unit_value is Dictionary):
			continue
		var unit: Dictionary = unit_value
		if float(unit.get("hp", 0.0)) <= 0.0 or visual_count >= visual_limit:
			continue
		var definition: Dictionary = AurexisDataBridge.get_by_id("units", str(unit.get("defId", "")))
		var visual_key := _visual_key(definition)
		if not grouped.has(visual_key):
			grouped[visual_key] = []
		var group: Array = grouped[visual_key]
		group.append(unit)
		grouped[visual_key] = group
		visual_count += 1
	var keys: Array = grouped.keys()
	keys.sort()
	for visual_key_value in keys:
		var visual_key := str(visual_key_value)
		var units: Array = grouped[visual_key]
		_build_batch(visual_key, units)
	_build_collision_proxies()
	last_report = _report()
	return last_report

func sync_positions(_hour_index: int = 0) -> void:
	refresh()

func world_position(unit: Dictionary, definition: Dictionary = {}) -> Vector3:
	var domain := str(definition.get("domain", "land"))
	var height := 5.5
	if domain == "air":
		height = 30.0
	elif domain == "sea":
		height = 1.8
	return Vector3(float(unit.get("lon", 0.0)) * MAP_SCALE, height, -float(unit.get("lat", 0.0)) * MAP_SCALE)

func _build_batch(visual_key: String, units: Array) -> void:
	if units.is_empty():
		return
	var mesh: Mesh = _mesh_for_key(visual_key)
	var multimesh := MultiMesh.new()
	multimesh.transform_format = MultiMesh.TRANSFORM_3D
	multimesh.use_colors = true
	multimesh.mesh = mesh
	multimesh.instance_count = units.size()
	for index in range(units.size()):
		var unit: Dictionary = units[index]
		var definition: Dictionary = AurexisDataBridge.get_by_id("units", str(unit.get("defId", "")))
		var archetype := _archetype(definition)
		var scale := _scale_for(archetype, definition)
		var transform := Transform3D(Basis().scaled(scale), world_position(unit, definition))
		multimesh.set_instance_transform(index, transform)
		multimesh.set_instance_color(index, _owner_color(str(unit.get("ownerId", ""))))
	var instance := MultiMeshInstance3D.new()
	instance.name = "%sUnits" % visual_key.replace(":", "_").capitalize()
	instance.multimesh = multimesh
	instance.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_ON if quality in ["high", "ultra"] else GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	add_child(instance)
	batches[visual_key] = instance

func _build_collision_proxies() -> void:
	if collision_root == null or production == null:
		return
	var limit := int(COLLISION_LIMITS.get(quality, COLLISION_LIMITS["high"]))
	for unit_value in production.spawned_units:
		if collision_count >= limit:
			break
		if not (unit_value is Dictionary):
			continue
		var unit: Dictionary = unit_value
		if float(unit.get("hp", 0.0)) <= 0.0:
			continue
		var definition: Dictionary = AurexisDataBridge.get_by_id("units", str(unit.get("defId", "")))
		var body := AnimatableBody3D.new()
		body.name = "UnitCollision_%d" % int(unit.get("id", 0))
		body.set_meta("unit_id", int(unit.get("id", 0)))
		body.set_meta("owner_id", str(unit.get("ownerId", "")))
		body.position = world_position(unit, definition)
		body.collision_layer = 2
		body.collision_mask = 0
		var collision := CollisionShape3D.new()
		var shape := CapsuleShape3D.new()
		shape.radius = 2.0 if str(definition.get("domain", "land")) == "land" else 2.8
		shape.height = 5.0
		collision.shape = shape
		body.add_child(collision)
		collision_root.add_child(body)
		collision_count += 1

func _visual_key(definition: Dictionary) -> String:
	var definition_id := str(definition.get("id", ""))
	if definition_id.begins_with("unit.fighter."):
		return "fighter:%s" % definition_id.trim_prefix("unit.fighter.")
	if definition_id.begins_with("unit."):
		return "force:%s" % definition_id.trim_prefix("unit.").replace(".", "_")
	return _archetype(definition)

func _mesh_for_key(visual_key: String) -> Mesh:
	if visual_key.begins_with("fighter:"):
		var fighter_mesh := _generated_fighter_mesh(visual_key.trim_prefix("fighter:"), _lod_for_quality())
		if fighter_mesh != null:
			return fighter_mesh
	if visual_key.begins_with("force:"):
		var force_mesh := _generated_force_mesh(visual_key.trim_prefix("force:"), _lod_for_quality())
		if force_mesh != null:
			return force_mesh
	return _mesh_for(visual_key if visual_key in ARCHETYPES else "air")

func _generated_fighter_mesh(fighter_id: String, lod: int) -> Mesh:
	var cache_key := "fighter:%s:%d" % [fighter_id, lod]
	if generated_meshes.has(cache_key):
		return generated_meshes[cache_key] as Mesh
	var mesh := _load_glb_mesh("%s/%s_lod%d.glb" % [FIGHTER_ROOT, fighter_id, lod])
	if mesh != null:
		generated_meshes[cache_key] = mesh
		specific_fighter_assets[cache_key] = true
	return mesh

func _generated_force_mesh(unit_slug: String, lod: int) -> Mesh:
	var cache_key := "force:%s:%d" % [unit_slug, lod]
	if generated_meshes.has(cache_key):
		return generated_meshes[cache_key] as Mesh
	var mesh := _load_glb_mesh("%s/%s_lod%d.glb" % [FORCE_ROOT, unit_slug, lod])
	if mesh != null:
		generated_meshes[cache_key] = mesh
		specific_force_assets[cache_key] = true
	return mesh

func _mesh_for(archetype: String) -> Mesh:
	var generated: Mesh = _generated_mesh(archetype, _lod_for_quality())
	if generated != null:
		return generated
	return _fallback_mesh(archetype)

func _generated_mesh(archetype: String, lod: int) -> Mesh:
	var cache_key := "%s:%d" % [archetype, lod]
	if generated_meshes.has(cache_key):
		return generated_meshes[cache_key] as Mesh
	var mesh := _load_glb_mesh("%s/%s_lod%d.glb" % [GENERATED_ROOT, archetype, lod])
	if mesh != null:
		generated_meshes[cache_key] = mesh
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
	for child_value in node.get_children():
		if child_value is Node:
			var found: Mesh = _find_mesh(child_value as Node)
			if found != null:
				return found
	return null

func _lod_for_quality() -> int:
	if quality == "low":
		return 2
	if quality == "medium":
		return 1
	return 0

func _fallback_mesh(archetype: String) -> PrimitiveMesh:
	var material := StandardMaterial3D.new()
	material.albedo_color = Color.WHITE
	material.metallic = 0.28
	material.roughness = 0.48
	material.vertex_color_use_as_albedo = true
	if archetype == "air":
		var mesh_air := PrismMesh.new()
		mesh_air.size = Vector3(7.2, 1.1, 6.0)
		mesh_air.material = material
		return mesh_air
	if archetype == "naval":
		var mesh_naval := PrismMesh.new()
		mesh_naval.size = Vector3(4.0, 2.1, 10.0)
		mesh_naval.material = material
		return mesh_naval
	if archetype == "armor":
		var mesh_armor := BoxMesh.new()
		mesh_armor.size = Vector3(5.8, 2.2, 8.0)
		mesh_armor.material = material
		return mesh_armor
	if archetype == "support":
		var mesh_support := CylinderMesh.new()
		mesh_support.top_radius = 2.0
		mesh_support.bottom_radius = 2.4
		mesh_support.height = 4.0
		mesh_support.radial_segments = 8
		mesh_support.material = material
		return mesh_support
	var mesh_infantry := CapsuleMesh.new()
	mesh_infantry.radius = 1.25
	mesh_infantry.height = 4.5
	mesh_infantry.radial_segments = 8
	mesh_infantry.rings = 4
	mesh_infantry.material = material
	return mesh_infantry

func _archetype(definition: Dictionary) -> String:
	var domain := str(definition.get("domain", "land"))
	if domain == "air":
		return "air"
	if domain == "sea":
		return "naval"
	var category := str(definition.get("category", ""))
	var id := str(definition.get("id", ""))
	if category in ["armored", "armor"] or "mbt" in id or "tank" in id or "ifv" in id:
		return "armor"
	if category in ["support", "artillery", "airDefense"] or "artillery" in id or "sam" in id:
		return "support"
	return "infantry"

func _scale_for(archetype: String, definition: Dictionary) -> Vector3:
	var base := 1.0
	var mass := float(definition.get("massTons", 0.0))
	if mass > 0.0:
		base = clampf(0.75 + log(1.0 + mass) * 0.12, 0.8, 2.2)
	if archetype == "air":
		return Vector3(base * 1.15, base, base * 1.15)
	if archetype == "naval":
		return Vector3(base, base, base * 1.25)
	return Vector3.ONE * base

func _owner_color(owner_id: String) -> Color:
	var country: Dictionary = AurexisDataBridge.get_by_id("countries", owner_id)
	return Color.from_string(str(country.get("color", "#b9c6d8")), Color(0.72, 0.78, 0.85))

func _normalise_quality(tier: String) -> String:
	var value := tier.to_lower()
	return value if value in QUALITY_LIMITS else "high"

func _clear_batches() -> void:
	for instance_value in batches.values():
		if instance_value is Node and is_instance_valid(instance_value):
			(instance_value as Node).queue_free()
	batches.clear()

func _clear_collisions() -> void:
	if collision_root == null:
		return
	for child in collision_root.get_children():
		child.queue_free()

func _on_unit_spawned(_unit: Dictionary) -> void:
	call_deferred("refresh")

func _report() -> Dictionary:
	return {
		"quality": quality,
		"visuals": visual_count,
		"collisionProxies": collision_count,
		"drawCalls": batches.size(),
		"joltBackend": str(ProjectSettings.get_setting("physics/3d/physics_engine", "")) == "Jolt Physics",
		"blenderAssets": generated_meshes.size(),
		"fighterAssets": specific_fighter_assets.size(),
		"forceAssets": specific_force_assets.size(),
		"lod": _lod_for_quality(),
	}
