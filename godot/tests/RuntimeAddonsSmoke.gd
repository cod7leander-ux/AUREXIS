extends SceneTree

func _initialize() -> void:
	var failures: Array[String] = []
	_require_class("Terrain3D", failures)
	_require_class("Terrain3DData", failures)
	if not ClassDB.class_exists("EffekseerEmitter3D") and not ClassDB.class_exists("EffekseerEffect"):
		failures.append("Effekseer runtime classes are unavailable")
	if not failures.is_empty():
		for failure in failures:
			push_error(failure)
		quit(1)
		return
	var terrain: Object = ClassDB.instantiate("Terrain3D")
	if terrain == null:
		push_error("Terrain3D could not be instantiated")
		quit(1)
		return
	if terrain is Node:
		(terrain as Node).free()
	print("AUREXIS_RUNTIME_ADDONS_SMOKE_OK terrain=Terrain3D effekseer=true")
	quit(0)

func _require_class(required_class: String, failures: Array[String]) -> void:
	if not ClassDB.class_exists(required_class):
		failures.append("Required runtime class missing: %s" % required_class)
