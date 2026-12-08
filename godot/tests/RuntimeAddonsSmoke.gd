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
	print("AUREXIS_RUNTIME_ADDONS_SMOKE_OK terrain=Terrain3D effekseer=true")
	quit(0)

func _require_class(class_name: String, failures: Array[String]) -> void:
	if not ClassDB.class_exists(class_name):
		failures.append("Required runtime class missing: %s" % class_name)
