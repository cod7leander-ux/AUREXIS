extends SceneTree

func _initialize() -> void:
	var bridge_script := load("res://scripts/data/AurexisDataBridge.gd")
	var bridge: Node = bridge_script.new()
	root.add_child(bridge)
	bridge.load_all(true)
	var validation: Dictionary = bridge.validate_loaded()
	print("AUREXIS_DATA_SMOKE=", JSON.stringify(validation))
	if not bool(validation.get("ok", false)):
		push_error("Data bridge validation failed: %s" % validation.get("errors", []))
		quit(1)
		return
	var counts: Dictionary = validation.get("counts", {})
	if int(counts.get("countries", 0)) < 177:
		push_error("Godot migration lost playable countries")
		quit(1)
		return
	if bridge.get_by_id("countries", "country.usa").is_empty():
		push_error("Default country lookup failed")
		quit(1)
		return
	if bridge.get_table("world") == null:
		push_error("World map lookup failed")
		quit(1)
		return
	print("AUREXIS_DATA_SMOKE_OK")
	quit(0)
