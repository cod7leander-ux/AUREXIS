extends SceneTree
# Headless contract for cross-country fighter purchases.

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
	var seller: Variant = economy.get_state("country.russia")
	if buyer == null or seller == null:
		_fail("Missing buyer or seller economy state")
		return
	buyer.resources["money"] = maxf(buyer.amount("money"), 1000000.0)
	var buyer_money_before: float = buyer.amount("money")
	var seller_money_before: float = seller.amount("money")

	# Direct foreign production stays locked: the USA cannot build a Su-57.
	var direct: Dictionary = production.can_enqueue("country.usa", "city.washington", "unit", "unit.fighter.su57")
	if String(direct.get("reason", "")) != "origin_only":
		_fail("Foreign direct production was not blocked: %s" % direct)
		return
	# A seller other than the origin country is refused.
	var wrong_seller: Dictionary = market.can_buy("country.usa", "unit.fighter.su57", "country.china")
	if String(wrong_seller.get("reason", "")) != "seller_not_origin":
		_fail("Non-origin seller was accepted: %s" % wrong_seller)
		return
	# Buying your own fighter through the export market is refused.
	var domestic: Dictionary = market.can_buy("country.russia", "unit.fighter.su57")
	if String(domestic.get("reason", "")) != "domestic_production":
		_fail("Origin country was allowed to import its own fighter: %s" % domestic)
		return
	var offer: Dictionary = market.can_buy("country.usa", "unit.fighter.su57")
	if not bool(offer.get("ok", false)):
		_fail("Valid fighter export was not available: %s" % offer)
		return
	if String(offer.get("sellerId", "")) != "country.russia" or String(offer.get("producerCityId", "")).is_empty():
		_fail("Market selected the wrong seller/city: %s" % offer)
		return
	var purchase: Dictionary = market.request_purchase("country.usa", "unit.fighter.su57")
	if not bool(purchase.get("ok", false)):
		_fail("Purchase failed: %s" % purchase)
		return
	var contract: Dictionary = purchase.get("contract", {})
	if buyer.amount("money") >= buyer_money_before:
		_fail("Buyer was not charged")
		return
	if seller.amount("money") <= seller_money_before:
		_fail("Seller did not receive export revenue")
		return
	var total_hours := int(ceil(float(contract.get("totalHours", 1.0))))
	for hour in range(1, total_hours + 2):
		market.process_hour(hour)
	var delivered := false
	for unit in production.spawned_units:
		if String(unit.get("defId", "")) == "unit.fighter.su57" and String(unit.get("ownerId", "")) == "country.usa" and String(unit.get("source", "")) == "arms_market":
			delivered = true
	if not delivered:
		_fail("Purchased fighter was not delivered to the buyer")
		return

	var saved: Dictionary = market.snapshot()
	market.contracts.clear()
	market.restore(saved)
	var saved_contracts: Array = saved.get("contracts", [])
	if market.contracts.size() != saved_contracts.size():
		_fail("Market contracts did not survive restore")
		return
	diplomacy.perform("country.usa", "country.russia", "declareWar")
	var hostile: Dictionary = market.can_buy("country.usa", "unit.fighter.su35s")
	if String(hostile.get("reason", "")) != "hostile":
		_fail("Hostile countries were allowed to trade: %s" % hostile)
		return
	print("AUREXIS_ARMS_MARKET_SMOKE=", JSON.stringify({
		"contracts": market.contracts.size(),
		"delivered": delivered,
		"price": float(contract.get("price", 0.0)),
		"producerCity": String(contract.get("producerCityId", "")),
	}))
	print("AUREXIS_ARMS_MARKET_SMOKE_OK")
	quit(0)

func _prepare_export_capacity(bridge: Node, economy: Node, production: Node, seller_id: String) -> void:
	var seller_country: Dictionary = bridge.get_by_id("countries", seller_id)
	var city_id := String(seller_country.get("capitalCityId", ""))
	var city: Dictionary = production.city_states.get(city_id, {})
	if city.is_empty():
		return
	var buildings: Array = city.get("buildings", [])
	# Real ids from data/buildings.json: the factory produces, the airbase hosts.
	for building_id in ["building.aircraft_factory", "building.airbase"]:
		if not buildings.has(building_id):
			buildings.append(building_id)
	city["buildings"] = buildings
	production.city_states[city_id] = city
	var seller: Variant = economy.get_state(seller_id)
	if seller != null:
		for key in ["money", "materials", "rareEarth", "fuel", "ammunition", "industry", "manpower"]:
			seller.resources[key] = maxf(seller.amount(key), 1000000.0)

func _fail(message: String) -> void:
	push_error(message)
	quit(1)
