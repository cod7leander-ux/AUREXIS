extends SceneTree

# The migration deliberately keeps a deterministic fallback for platforms where
# an optional native GDExtension cannot be loaded. This smoke test verifies both
# sides of that contract: native classes when available, and the real adapters'
# fallback nodes otherwise. A missing native binary is reported, not hidden, but
# it must not make the whole Godot project unbootable.

func _initialize() -> void:
	var failures: Array[String] = []
	var native_status: Array[String] = []
	_validate_terrain(failures, native_status)
	_validate_effekseer(failures, native_status)
	if not failures.is_empty():
		for failure in failures:
			push_error(failure)
		quit(1)
		return
	print("AUREXIS_RUNTIME_ADDONS_SMOKE_OK %s" % " ".join(native_status))
	quit(0)

func _validate_terrain(failures: Array[String], status: Array[String]) -> void:
	if ClassDB.class_exists("Terrain3D") and ClassDB.class_exists("Terrain3DData"):
		var terrain: Object = ClassDB.instantiate("Terrain3D")
		if terrain == null or not terrain is Node:
			failures.append("Terrain3D is registered but cannot be instantiated as a Node")
			return
		(terrain as Node).free()
		status.append("terrain=native")
		return
	var adapter_script: Script = load("res://scripts/tools/Terrain3DAdapter.gd") as Script
	if adapter_script == null:
		failures.append("Terrain3D adapter could not be loaded")
		return
	var adapter: RefCounted = adapter_script.new()
	var host := Node3D.new()
	adapter.mount(host)
	if host.get_node_or_null("FallbackStrategicTerrain") == null:
		failures.append("Terrain3D native classes are unavailable and fallback terrain did not mount")
	host.free()
	status.append("terrain=fallback")

func _validate_effekseer(failures: Array[String], status: Array[String]) -> void:
	if ClassDB.class_exists("EffekseerEmitter3D") or ClassDB.class_exists("EffekseerEffect"):
		if ClassDB.class_exists("EffekseerEmitter3D"):
			var emitter: Object = ClassDB.instantiate("EffekseerEmitter3D")
			if emitter == null or not emitter is Node:
				failures.append("EffekseerEmitter3D is registered but cannot be instantiated as a Node")
				return
			(emitter as Node).free()
		status.append("effekseer=native")
		return
	var adapter_script: Script = load("res://scripts/tools/EffekseerAdapter.gd") as Script
	if adapter_script == null:
		failures.append("Effekseer adapter could not be loaded")
		return
	var adapter: RefCounted = adapter_script.new()
	var host := Node3D.new()
	adapter.mount(host)
	if host.get_node_or_null("FallbackImpactParticles") == null:
		failures.append("Effekseer native classes are unavailable and fallback particles did not mount")
	host.free()
	status.append("effekseer=fallback")
