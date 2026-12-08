extends RefCounted

func tool_id() -> String:
	return "Effekseer"

func is_available() -> bool:
	return ClassDB.class_exists("EffekseerEmitter3D") or ClassDB.class_exists("EffekseerEffect")

func mode() -> String:
	return "EffekseerForGodot4" if is_available() else "fallback GPUParticles3D impact effects"

func notes() -> String:
	return "Effekseer drives missile trails, explosions, smoke and strategic map effects when the plugin is present. Fallback particles keep scenes runnable."

func mount(root: Node) -> void:
	if is_available() and ClassDB.class_exists("EffekseerEmitter3D"):
		var emitter_object: Object = ClassDB.instantiate("EffekseerEmitter3D")
		if emitter_object is Node:
			var emitter_node: Node = emitter_object as Node
			emitter_node.name = "EffekseerImpactEmitter"
			root.add_child(emitter_node)
			return
	var particles := GPUParticles3D.new()
	particles.name = "FallbackImpactParticles"
	particles.amount = 64
	particles.lifetime = 1.4
	particles.emitting = false
	var material := ParticleProcessMaterial.new()
	material.direction = Vector3.UP
	material.initial_velocity_min = 8.0
	material.initial_velocity_max = 28.0
	material.gravity = Vector3(0, -9.8, 0)
	particles.process_material = material
	root.add_child(particles)
