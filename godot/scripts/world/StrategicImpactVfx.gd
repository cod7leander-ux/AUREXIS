extends Node3D
# Bridges combat events to the Effekseer stack (or the fallback particle
# emitter registered by EffekseerAdapter) so every shot and kill on the
# strategic map produces a visible, short-lived impact without touching the
# deterministic simulation.

const WORLD_SCALE := 6.0
const IMPACT_LIFETIME := 1.4

var _pool: Array[GPUParticles3D] = []
var _effekseer_available: bool = false

func _ready() -> void:
	_effekseer_available = ClassDB.class_exists("EffekseerEmitter3D")
	for i in range(12):
		_pool.append(_make_fallback_emitter())

func attach(combat: Node) -> void:
	if combat == null:
		return
	if combat.has_signal("shot_fired"):
		combat.shot_fired.connect(_on_shot_fired)
	if combat.has_signal("unit_destroyed"):
		combat.unit_destroyed.connect(_on_unit_destroyed)

func _on_shot_fired(_shooter_id: int, target_id: int, _weapon_id: String, damage: float) -> void:
	var unit := _find_unit(target_id)
	if unit.is_empty():
		return
	_spawn_impact(float(unit.get("lat", 0.0)), float(unit.get("lon", 0.0)), clampf(damage / 120.0, 0.3, 1.6))

func _on_unit_destroyed(unit_id: int, _owner_id: String, _killer_owner_id: String) -> void:
	var unit := _find_unit(unit_id)
	if unit.is_empty():
		return
	_spawn_impact(float(unit.get("lat", 0.0)), float(unit.get("lon", 0.0)), 2.4)

func _find_unit(unit_id: int) -> Dictionary:
	var production := get_tree().root.find_child("Production", true, false)
	if production == null:
		return {}
	for unit in production.spawned_units:
		if unit is Dictionary and int(unit.get("id", 0)) == unit_id:
			return unit
	return {}

func _spawn_impact(lat: float, lon: float, scale: float) -> void:
	var position := Vector3(lon * WORLD_SCALE, 9.0, -lat * WORLD_SCALE)
	if _effekseer_available:
		var emitter: Node = ClassDB.instantiate("EffekseerEmitter3D")
		if emitter != null:
			add_child(emitter)
			if emitter is Node3D:
				(emitter as Node3D).global_position = position
				(emitter as Node3D).scale = Vector3.ONE * scale
			if emitter.has_method("play"):
				emitter.call("play")
			get_tree().create_timer(IMPACT_LIFETIME * 2.0).timeout.connect(emitter.queue_free)
			return
	var particles := _next_free_emitter()
	particles.global_position = position
	particles.scale = Vector3.ONE * scale
	particles.restart()
	particles.emitting = true

func _next_free_emitter() -> GPUParticles3D:
	for particles in _pool:
		if not particles.emitting:
			return particles
	var extra := _make_fallback_emitter()
	_pool.append(extra)
	return extra

func _make_fallback_emitter() -> GPUParticles3D:
	var particles := GPUParticles3D.new()
	particles.amount = 48
	particles.lifetime = IMPACT_LIFETIME
	particles.one_shot = true
	particles.explosiveness = 0.95
	particles.emitting = false
	var material := ParticleProcessMaterial.new()
	material.direction = Vector3.UP
	material.spread = 70.0
	material.initial_velocity_min = 10.0
	material.initial_velocity_max = 30.0
	material.gravity = Vector3(0, -14.0, 0)
	material.scale_min = 0.6
	material.scale_max = 1.6
	material.color = Color(1.0, 0.62, 0.22, 1.0)
	particles.process_material = material
	var mesh := SphereMesh.new()
	mesh.radius = 0.5
	mesh.height = 1.0
	particles.draw_pass_1 = mesh
	add_child(particles)
	return particles
