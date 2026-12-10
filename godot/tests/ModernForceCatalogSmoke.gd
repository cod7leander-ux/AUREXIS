extends SceneTree

func _initialize() -> void:
	var bridge: Node = load("res://scripts/data/AurexisDataBridge.gd").new()
	bridge.name = "AurexisDataBridge"
	root.add_child(bridge)
	bridge.load_all(true)
	var expected := {"unit.helicopter.":14,"unit.bomber.":8,"unit.airdefense.":6,"unit.tank.":9}
	var counts := {"unit.helicopter.":0,"unit.bomber.":0,"unit.airdefense.":0,"unit.tank.":0}
	for unit_value in bridge.get_table("units"):
		if not (unit_value is Dictionary): continue
		var unit: Dictionary = unit_value
		var id := str(unit.get("id", ""))
		for prefix in expected.keys():
			if id.begins_with(str(prefix)):
				counts[prefix] += 1
				if str(unit.get("originCountryId", "")).is_empty(): return _fail("Missing origin: %s" % id)
				if Array(unit.get("producedBy", [])).is_empty(): return _fail("Missing producer: %s" % id)
	for prefix in expected.keys():
		if int(counts[prefix]) != int(expected[prefix]): return _fail("Count mismatch %s: %s" % [prefix, counts])
	print("AUREXIS_MODERN_FORCE_CATALOG_SMOKE=", JSON.stringify(counts))
	print("AUREXIS_MODERN_FORCE_CATALOG_SMOKE_OK")
	quit(0)

func _fail(message: String) -> void:
	push_error(message)
	quit(1)
