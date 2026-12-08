extends SceneTree
# Headless contract for the portrait city-production controller.

func _initialize() -> void:
	var bridge: Node = load("res://scripts/data/AurexisDataBridge.gd").new()
	bridge.name = "AurexisDataBridge"
	root.add_child(bridge)
	bridge.load_all(true)
	var economy: Node = load("res://scripts/sim/AurexisEconomy.gd").new()
	root.add_child(economy)
	economy.bootstrap()
	var production: Node = load("res://scripts/sim/AurexisProduction.gd").new()
	root.add_child(production)
	production.bootstrap(economy)
	var screen: CanvasLayer = load("res://scripts/ui/CityProductionScreen.gd").new()
	root.add_child(screen)
	screen.setup(production, economy)
	if not screen.open_city("country.usa", "city.washington"):
		_fail("Portrait production screen could not open owned capital")
		return
	var units: Array[Dictionary] = screen.catalog_entries("unit")
	var buildings: Array[Dictionary] = screen.catalog_entries("building")
	if units.is_empty() or buildings.is_empty():
		_fail("Production catalogue did not expose both units and facilities")
		return
	var infantry_found := false
	for entry in units:
		if String(entry.get("id", "")) == "unit.infantry":
			infantry_found = true
			if not bool(entry.get("available", false)):
				_fail("Infantry was present but unavailable: %s" % entry)
				return
	if not infantry_found:
		_fail("Infantry missing from portrait production catalogue")
		return
	var money_before: float = economy.get_state("country.usa").amount("money")
	var result: Dictionary = screen.purchase("unit", "unit.infantry")
	if not bool(result.get("ok", false)):
		_fail("UI purchase did not reach production service: %s" % result)
		return
	if screen.queue_entries().size() != 1:
		_fail("Live queue did not show the submitted UI order")
		return
	if economy.get_state("country.usa").amount("money") >= money_before:
		_fail("UI purchase did not charge the country economy")
		return
	var order_id := int(screen.queue_entries()[0].get("id", 0))
	if not production.cancel(order_id, 0.5) or not screen.queue_entries().is_empty():
		_fail("Queue cancellation did not update the production screen")
		return
	if screen.open_city("country.russia", "city.washington"):
		_fail("Production screen opened a foreign city")
		return
	print("AUREXIS_CITY_PRODUCTION_UI_SMOKE=", JSON.stringify({"units": units.size(), "buildings": buildings.size(), "city": screen.city_id}))
	print("AUREXIS_CITY_PRODUCTION_UI_SMOKE_OK")
	quit(0)

func _fail(message: String) -> void:
	push_error(message)
	quit(1)
