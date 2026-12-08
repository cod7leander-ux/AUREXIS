extends SceneTree
# Headless contract for the Godot production pipeline.

func _initialize() -> void:
	var bridge: Node = load("res://scripts/data/AurexisDataBridge.gd").new()
	bridge.name = "AurexisDataBridge"
	root.add_child(bridge)
	bridge.load_all(true)
	var validation: Dictionary = bridge.validate_loaded()
	if not bool(validation.get("ok", false)):
		_fail("Production smoke data invalid: %s" % validation.get("errors", []))
		return
	var economy: Node = load("res://scripts/sim/AurexisEconomy.gd").new()
	root.add_child(economy)
	economy.bootstrap()
	var production: Node = load("res://scripts/sim/AurexisProduction.gd").new()
	root.add_child(production)
	production.bootstrap(economy)
	if production.city_states.size() < 177:
		_fail("Production loaded too few cities: %d" % production.city_states.size())
		return
	var usa: Variant = economy.get_state("country.usa")
	if usa == null:
		_fail("USA economy state missing")
		return
	var manpower_before: float = usa.amount("manpower")
	var order: Dictionary = production.enqueue("country.usa", "city.washington", "unit", "unit.infantry")
	if not bool(order.get("ok", false)):
		_fail("Infantry order rejected: %s" % order)
		return
	if usa.amount("manpower") >= manpower_before:
		_fail("Production did not charge resources up front")
		return
	var foreign: Dictionary = production.can_enqueue("country.russia", "city.washington", "unit", "unit.infantry")
	if String(foreign.get("reason", "")) != "not_owner":
		_fail("Foreign production was not rejected: %s" % foreign)
		return
	var inland: Dictionary = production.can_enqueue("country.usa", "city.denver", "building", "building.coastal_defense")
	if String(inland.get("reason", "")) != "requires_coast":
		_fail("Inland coastal defense was not rejected: %s" % inland)
		return
	for hour in range(1, 25):
		production.process_hour(hour)
	if production.spawned_units.size() != 1:
		_fail("Expected one completed unit, found %d" % production.spawned_units.size())
		return
	var unit: Dictionary = production.spawned_units[0]
	if String(unit.get("defId", "")) != "unit.infantry" or String(unit.get("ownerId", "")) != "country.usa":
		_fail("Completed unit identity is wrong: %s" % unit)
		return
	if not production.queue.is_empty():
		_fail("Completed order remained in the queue")
		return
	print("AUREXIS_PRODUCTION_SMOKE=", JSON.stringify({
		"cities": production.city_states.size(),
		"units": production.spawned_units.size(),
		"unit": unit.get("defId", ""),
		"owner": unit.get("ownerId", ""),
	}))
	print("AUREXIS_PRODUCTION_SMOKE_OK")
	quit(0)

func _fail(message: String) -> void:
	push_error(message)
	quit(1)
