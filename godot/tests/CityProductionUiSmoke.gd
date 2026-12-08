extends SceneTree
# Headless contract for the portrait city production menu.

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
	screen.setup(production, economy, "country.usa", "city.washington")
	await process_frame
	if screen.get_node_or_null("CityProductionRoot") == null:
		_fail("City production root was not created")
		return
	if screen.city_id != "city.washington" or screen.country_id != "country.usa":
		_fail("City production context was not retained")
		return
	var before := production.queue.size()
	var result: Dictionary = production.enqueue("country.usa", "city.washington", "unit", "unit.infantry")
	if not bool(result.get("ok", false)):
		_fail("Production UI service rejected infantry: %s" % result)
		return
	await process_frame
	if production.queue.size() != before + 1:
		_fail("Production queue did not update")
		return
	var order_id := int(production.queue[0].get("id", 0))
	if not production.cancel(order_id, 0.5):
		_fail("Production order could not be cancelled")
		return
	print("AUREXIS_CITY_PRODUCTION_UI_SMOKE_OK")
	quit(0)

func _fail(message: String) -> void:
	push_error(message)
	quit(1)
