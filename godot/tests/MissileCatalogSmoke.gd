extends SceneTree
# Headless contract for the missile and launcher reference catalogues.

func _initialize() -> void:
	var bridge: Node = load("res://scripts/data/AurexisDataBridge.gd").new()
	bridge.name = "AurexisDataBridge"
	root.add_child(bridge)
	bridge.load_all(true)
	var validation: Dictionary = bridge.validate_loaded()
	if not bool(validation.get("ok", false)):
		_fail("Data invalid after missile catalogue load: %s" % validation.get("errors", [])); return
	var catalog: Variant = bridge.get_table("missiles")
	if not catalog is Dictionary:
		_fail("Missile catalogue was not loaded into the data bridge"); return
	var missiles: Array = catalog.get("missiles", [])
	var launchers: Array = catalog.get("launchers", [])
	if missiles.size() < 70:
		_fail("Expected at least 70 missile definitions, got %d" % missiles.size()); return
	if launchers.size() < 5:
		_fail("Expected launcher definitions from the reference sheet"); return
	var countries: Dictionary = {}
	for country_value in bridge.get_table("countries"):
		if country_value is Dictionary:
			countries[String(country_value.get("id", ""))] = true
	var missile_ids: Dictionary = {}
	var families: Dictionary = {}
	for missile_value in missiles:
		if not (missile_value is Dictionary):
			continue
		var missile: Dictionary = missile_value
		var id := String(missile.get("id", ""))
		if id.is_empty() or missile_ids.has(id):
			_fail("Invalid or duplicate missile id: %s" % id); return
		missile_ids[id] = true
		families[String(missile.get("family", ""))] = true
		if not countries.has(String(missile.get("origin", ""))):
			_fail("Invalid missile origin: %s" % JSON.stringify(missile)); return
	for required in ["ballistic", "cruise", "hypersonic", "supersonic"]:
		if not families.has(required):
			_fail("Missing missile family %s" % required); return
	for launcher_value in launchers:
		if not (launcher_value is Dictionary):
			continue
		var launcher: Dictionary = launcher_value
		if not countries.has(String(launcher.get("origin", ""))):
			_fail("Invalid launcher origin: %s" % JSON.stringify(launcher)); return
		for missile_id in launcher.get("missileIds", []):
			if not missile_ids.has(String(missile_id)):
				_fail("Launcher %s references unknown missile %s" % [String(launcher.get("id", "")), String(missile_id)]); return
	print("AUREXIS_MISSILE_CATALOG_SMOKE=", JSON.stringify({"missiles": missiles.size(), "launchers": launchers.size(), "families": families.keys()}))
	print("AUREXIS_MISSILE_CATALOG_SMOKE_OK")
	quit(0)

func _fail(message: String) -> void:
	push_error(message)
	quit(1)
