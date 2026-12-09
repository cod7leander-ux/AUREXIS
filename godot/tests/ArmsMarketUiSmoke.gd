extends SceneTree
# Headless contract for the portrait fighter marketplace controller.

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
	var diplomacy: Node = load("res://scripts/sim/AurexisDiplomacy.gd").new()
	root.add_child(diplomacy)
	diplomacy.bootstrap(economy)
	var market: Node = load("res://scripts/sim/AurexisArmsMarket.gd").new()
	root.add_child(market)
	market.setup(economy, production, diplomacy)
	_prepare_export_capacity(bridge, economy, production, "country.russia")
	var buyer: Variant = economy.get_state("country.usa")
	if buyer == null:
		_fail("Missing USA economy state")
		return
	buyer.resources["money"] = 10000000.0
	var screen: CanvasLayer = load("res://scripts/ui/ArmsMarketScreen.gd").new()
	root.add_child(screen)
	await process_frame
	screen.setup(market, economy, bridge)
	if not screen.open_for("country.usa"):
		_fail("Arms market screen could not open for the player country")
		return
	var entries: Array = screen.offer_entries()
	if entries.size() < 20:
		_fail("Portrait market did not expose the international fighter catalogue: %d" % entries.size())
		return
	var su57_found: bool = false
	for entry_value in entries:
		if not entry_value is Dictionary:
			continue
		var entry: Dictionary = entry_value
		if String(entry.get("id", "")) == "unit.fighter.su57":
			su57_found = true
			if not bool(entry.get("available", false)):
				_fail("Su-57 offer was present but unavailable: %s" % entry)
				return
	if not su57_found:
		_fail("Su-57 missing from portrait fighter market")
		return
	var money_before: float = buyer.amount("money")
	var purchase: Dictionary = screen.purchase("unit.fighter.su57")
	if not bool(purchase.get("ok", false)):
		_fail("UI fighter purchase did not reach the market service: %s" % purchase)
		return
	if screen.contract_entries().size() != 1:
		_fail("Live contracts tab did not expose the submitted purchase")
		return
	if buyer.amount("money") >= money_before:
		_fail("Portrait market did not charge the buyer")
		return
	if screen.open_for(""):
		_fail("Market accepted an empty buyer")
		return
	print("AUREXIS_ARMS_MARKET_UI_SMOKE=", JSON.stringify({"offers": entries.size(), "contracts": screen.contract_entries().size()}))
	print("AUREXIS_ARMS_MARKET_UI_SMOKE_OK")
	quit(0)

func _prepare_export_capacity(bridge: Node, economy: Node, production: Node, seller_id: String) -> void:
	var country: Dictionary = bridge.get_by_id("countries", seller_id)
	var city_id: String = String(country.get("capitalCityId", ""))
	var city: Dictionary = production.city_states.get(city_id, {})
	var buildings: Array = city.get("buildings", [])
	for building_id_value in ["building.aircraft_factory", "building.airbase"]:
		var building_id: String = String(building_id_value)
		if not buildings.has(building_id):
			buildings.append(building_id)
	city["buildings"] = buildings
	production.city_states[city_id] = city
	var seller: Variant = economy.get_state(seller_id)
	if seller == null:
		return
	for key_value in ["money", "materials", "rareEarth", "fuel", "ammunition", "industry", "manpower"]:
		var key: String = String(key_value)
		seller.resources[key] = 1000000.0

func _fail(message: String) -> void:
	push_error(message)
	quit(1)
