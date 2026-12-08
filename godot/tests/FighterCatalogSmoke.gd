extends SceneTree
# Verifies the generated fighter catalogue and origin-country production lock.
#
# A fighter's origin must be a real country in the catalogue. Whether that
# country is currently flagged playable is a separate campaign concern, so the
# origin check uses the full country index, matching tools/sync-godot-data.mjs.

func _initialize() -> void:
	var bridge: Node = load("res://scripts/data/AurexisDataBridge.gd").new()
	bridge.name = "AurexisDataBridge"
	root.add_child(bridge)
	bridge.load_all(true)
	var countries: Dictionary = {}
	for country in bridge._as_array(bridge.get_table("countries")):
		if country is Dictionary:
			countries[String(country.get("id", ""))] = true
	var fighters: Array = []
	for unit in bridge.get_table("units"):
		if unit is Dictionary and String(unit.get("id", "")).begins_with("unit.fighter."):
			fighters.append(unit)
	if fighters.size() != 40:
		_fail("Expected 40 origin-locked fighters, got %d" % fighters.size())
		return
	var ids: Dictionary = {}
	var origins: Dictionary = {}
	for fighter in fighters:
		var fighter_id := String(fighter.get("id", ""))
		var origin := String(fighter.get("originCountryId", ""))
		if fighter_id.is_empty() or ids.has(fighter_id):
			_fail("Duplicate or empty fighter id: %s" % fighter_id)
			return
		ids[fighter_id] = true
		if not countries.has(origin):
			_fail("Unknown origin %s for %s" % [origin, fighter_id])
			return
		origins[origin] = true
		if String(fighter.get("category", "")) != "air" or String(fighter.get("domain", "")) != "air":
			_fail("Fighter is not an air unit: %s" % fighter_id)
			return
		if not Array(fighter.get("producedBy", [])).has("building.aircraft_factory"):
			_fail("Fighter lacks aircraft factory producer: %s" % fighter_id)
			return

	var economy: Node = load("res://scripts/sim/AurexisEconomy.gd").new()
	root.add_child(economy)
	economy.bootstrap()
	var production: Node = load("res://scripts/sim/AurexisProduction.gd").new()
	root.add_child(production)
	production.bootstrap(economy)
	var foreign_check: Dictionary = production.can_enqueue("country.usa", "city.washington", "unit", "unit.fighter.su57")
	if String(foreign_check.get("reason", "")) != "origin_only":
		_fail("Foreign direct production was not blocked: %s" % foreign_check)
		return
	# The origin country must never be blocked by the origin lock. It may still be
	# gated by technology, funds or a missing factory, which are separate rules.
	var domestic_check: Dictionary = production.can_enqueue("country.usa", "city.washington", "unit", "unit.fighter.f22")
	if String(domestic_check.get("reason", "")) == "origin_only":
		_fail("Origin country was blocked from its own fighter: %s" % domestic_check)
		return
	print("AUREXIS_FIGHTER_CATALOG_SMOKE=", JSON.stringify({
		"fighters": fighters.size(),
		"originCountries": origins.size(),
		"domesticF22": domestic_check.get("reason", "ok") if not bool(domestic_check.get("ok", false)) else "ok",
	}))
	print("AUREXIS_FIGHTER_CATALOG_SMOKE_OK")
	quit(0)

func _fail(message: String) -> void:
	push_error(message)
	quit(1)
