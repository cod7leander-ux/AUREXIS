extends Node3D
# Data-driven combat presentation. Simulation remains deterministic; this node
# converts combat signals into pooled impact, missile, artillery and water VFX.
# Effekseer is used when a native emitter and an authored effect resource exist;
# pooled Godot particles keep headless/mobile/fallback builds fully functional.

const VfxLibrary = preload("res://scripts/world/StrategicVfxLibrary.gd")
const WORLD_SCALE := 6.0
const IMPACT_LIFETIME := 1.4

var quality := "high"
var production: Node = null
var _pools: Dictionary = {}
var _native_effect_paths := {
	"impact": "res://vfx/effekseer/impact.efkefc",
	"missile": "res://vfx/effekseer/missile_hit.efkefc",
	"artillery": "res://vfx/effekseer/artillery.efkefc",
	"water": "res://vfx/effekseer/water_impact.efkefc",
	"destruction": "res://vfx/effekseer/destruction.efkefc",
}

func _ready() -> void:
	_rebuild_pools()

func attach(combat: Node, production_service: Node = null) -> void:
	production = production_service
	if combat == null:
		return
	if combat.has_signal("shot_fired") and not combat.shot_fired.is_connected(_on_shot_fired):
		combat.shot_fired.connect(_on_shot_fired)
	if combat.has_signal("unit_destroyed") and not combat.unit_destroyed.is_connected(_on_unit_destroyed):
		combat.unit_destroyed.connect(_on_unit_destroyed)

func apply_quality(tier: String) -> void:
	quality = tier if tier in ["low", "medium", "high", "ultra"] else "high"
	_rebuild_pools()

func describe() -> Dictionary:
	var native_effects := 0
	for path in _native_effect_paths.values():
		if ResourceLoader.exists(String(path)):
			native_effects += 1
	return {"quality": quality, "poolPerEffect": int(VfxLibrary.quality_profile(quality)["pool"]), "effectFamilies": _pools.size(), "nativeEffectResources": native_effects}

func _on_shot_fired(shooter_id: int, target_id: int, weapon_id: String, damage: float) -> void:
	var target := _find_unit(target_id)
	if target.is_empty():
		return
	var weapon := AurexisDataBridge.get_by_id("weapons", weapon_id)
	var effect := VfxLibrary.effect_for_weapon(weapon)
	var target_position := _unit_position(target)
	var profile: Dictionary = VfxLibrary.quality_profile(quality)
	if effect == VfxLibrary.EFFECT_MISSILE and bool(profile["trails"]):
		var shooter := _find_unit(shooter_id)
		if not shooter.is_empty():
			_spawn_tracer(_unit_position(shooter), target_position, VfxLibrary.color_for_effect(effect))
	_spawn_effect(effect, target_position, VfxLibrary.effect_scale(effect, damage))

func _on_unit_destroyed(unit_id: int, _owner_id: String, _killer_owner_id: String) -> void:
	var unit := _find_unit(unit_id)
	if unit.is_empty():
		return
	_spawn_effect(VfxLibrary.EFFECT_DESTRUCTION, _unit_position(unit), 2.6)

func _find_unit(unit_id: int) -> Dictionary:
	var service := production
	if service == null and get_tree() != null:
		service = get_tree().root.find_child("Production", true, false)
	if service == null:
		return {}
	for unit in service.spawned_units:
		if unit is Dictionary and int(unit.get("id", 0)) == unit_id:
			return unit
	return {}

func _unit_position(unit: Dictionary) -> Vector3:
	return Vector3(float(unit.get("lon", 0.0)) * WORLD_SCALE, 9.0, -float(unit.get("lat", 0.0)) * WORLD_SCALE)

func _spawn_effect(effect: String, position: Vector3, scale_factor: float) -> void:
	if _spawn_native(effect, position, scale_factor):
		return
	var particles := _next_emitter(effect)
	particles.global_position = position
	particles.scale = Vector3.ONE * scale_factor
	particles.restart()
	particles.emitting = true

func _spawn_native(effect: String, position: Vector3, scale_factor: float) -> bool:
	if not ClassDB.class_exists("EffekseerEmitter3D"):
		return false
	var path := String(_native_effect_paths.get(effect, ""))
	if path.is_empty() or not ResourceLoader.exists(path):
		return false
	var object: Object = ClassDB.instantiate("EffekseerEmitter3D")
	if not object is Node:
		return false
	var emitter := object as Node
	add_child(emitter)
	if emitter is Node3D:
		(emitter as Node3D).global_position = position
		(emitter as Node3D).scale = Vector3.ONE * scale_factor
	var effect_resource: Resource = load(path)
	if effect_resource != null:
		emitter.set("effect", effect_resource)
	if emitter.has_method("play"):
		emitter.call("play")
	get_tree().create_timer(IMPACT_LIFETIME * 2.5).timeout.connect(emitter.queue_free)
	return true

func _spawn_tracer(from: Vector3, to: Vector3, color: Color) -> void:
	var distance := from.distance_to(to)
	if distance <= 0.1:
		return
	var tracer := MeshInstance3D.new()
	var mesh := BoxMesh.new()
	mesh.size = Vector3(0.34, 0.34, maxf(2.0, distance * 0.12))
	var material := StandardMaterial3D.new()
	material.shading_mode = BaseMaterial3D.SHADING_MODE_UNSHADED
	material.albedo_color = color
	material.emission_enabled = true
	material.emission = color
	material.emission_energy_multiplier = 4.0
	mesh.material = material
	tracer.mesh = mesh
	tracer.global_position = from
	tracer.look_at(to, Vector3.UP)
	add_child(tracer)
	var tween := create_tween()
	tween.tween_property(tracer, "global_position", to, clampf(distance / 900.0, 0.12, 0.55))
	tween.tween_callback(tracer.queue_free)

func _rebuild_pools() -> void:
	for children in _pools.values():
		for child in children:
			if is_instance_valid(child):
				child.queue_free()
	_pools.clear()
	var count := int(VfxLibrary.quality_profile(quality)["pool"])
	for effect in [VfxLibrary.EFFECT_IMPACT, VfxLibrary.EFFECT_MISSILE, VfxLibrary.EFFECT_ARTILLERY, VfxLibrary.EFFECT_WATER, VfxLibrary.EFFECT_DESTRUCTION]:
		var emitters: Array[GPUParticles3D] = []
		for i in range(count):
			emitters.append(_make_emitter(effect))
		_pools[effect] = emitters

func _next_emitter(effect: String) -> GPUParticles3D:
	var emitters: Array = _pools.get(effect, [])
	for particles in emitters:
		if not particles.emitting:
			return particles
	var extra := _make_emitter(effect)
	emitters.append(extra)
	_pools[effect] = emitters
	return extra

func _make_emitter(effect: String) -> GPUParticles3D:
	var profile: Dictionary = VfxLibrary.quality_profile(quality)
	var particles := GPUParticles3D.new()
	particles.amount = int(profile["particles"])
	particles.lifetime = 2.3 if effect == VfxLibrary.EFFECT_DESTRUCTION else IMPACT_LIFETIME
	particles.one_shot = true
	particles.explosiveness = 0.96
	particles.emitting = false
	var material := ParticleProcessMaterial.new()
	material.direction = Vector3.UP
	material.spread = 78.0 if effect != VfxLibrary.EFFECT_WATER else 35.0
	material.initial_velocity_min = 9.0
	material.initial_velocity_max = 38.0 if effect == VfxLibrary.EFFECT_DESTRUCTION else 28.0
	material.gravity = Vector3(0, -15.0, 0) if effect != VfxLibrary.EFFECT_WATER else Vector3(0, -22.0, 0)
	material.scale_min = 0.45
	material.scale_max = 1.8 if bool(profile["smoke"]) else 1.1
	material.color = VfxLibrary.color_for_effect(effect)
	particles.process_material = material
	var mesh := SphereMesh.new()
	mesh.radius = 0.52
	mesh.height = 1.05
	particles.draw_pass_1 = mesh
	add_child(particles)
	return particles
