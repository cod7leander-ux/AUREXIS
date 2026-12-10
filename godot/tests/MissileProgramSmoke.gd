extends SceneTree
# Headless contract for origin-locked procurement, delivery, save and strike.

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
	var program: Node = load("res://scripts/sim/AurexisMissileProgram.gd").new()
	root.add_child(program)
	program.setup(economy, production, diplomacy)

	var usa: Variant = economy.get_state("country.usa")
	var russia: Variant = economy.get_state("country.russia")
	if usa == null or russia == null:
		_fail("Missing economy states"); return
	usa.resources["money"] = 2000000.0
	russia.resources["money"] = 2000000.0

	var launcher_order: Dictionary = program.request_order("country.usa", "launchers", "himars", 1)
	var missile_order: Dictionary = program.request_order("country.usa", "missiles", "atacms", 2)
	if not bool(launcher_order.get("ok", false)) or not bool(missile_order.get("ok", false)):
		_fail("Domestic procurement failed"); return
	var import_order: Dictionary = program.request_order("country.usa", "missiles", "iskanderm", 1)
	if not bool(import_order.get("ok", false)) or str(import_order.get("order", {}).get("sellerId", "")) != "country.russia":
		_fail("Foreign origin purchase failed: %s" % import_order); return
	for hour in range(1, 300):
		program.process_hour(hour)
	if program.stock("country.usa", "launchers", "himars") != 1 or program.stock("country.usa", "missiles", "atacms") != 2:
		_fail("Delivered arsenal stock is wrong"); return

	var own_target: Dictionary = {"id": 101, "defId": "unit.mbt", "ownerId": "country.usa", "hp": 100.0, "maxHp": 100.0, "lat": 38.0, "lon": -77.0}
	var enemy_target: Dictionary = {"id": 102, "defId": "unit.mbt", "ownerId": "country.russia", "hp": 100.0, "maxHp": 100.0, "lat": 55.0, "lon": 37.0}
	var fixtures: Array[Dictionary] = [own_target, enemy_target]
	production.spawned_units = fixtures
	var incompatible: Dictionary = program.can_launch("country.usa", "launchers", "himars", "iskanderm", 102)
	if str(incompatible.get("reason", "")) != "incompatible_missile":
		_fail("Launcher accepted incompatible missile"); return
	var peaceful: Dictionary = program.can_launch("country.usa", "launchers", "himars", "atacms", 102)
	if str(peaceful.get("reason", "")) != "not_hostile":
		_fail("Strike was allowed during peace: %s" % peaceful); return
	diplomacy.perform("country.usa", "country.russia", "declareWar")
	var strike: Dictionary = program.launch("country.usa", "himars", "atacms", 102)
	if not bool(strike.get("ok", false)) or program.stock("country.usa", "missiles", "atacms") != 1:
		_fail("Operational strike failed: %s" % strike); return
	var saved: Dictionary = program.snapshot()
	program.orders.clear()
	program.arsenals.clear()
	program.restore(saved)
	if program.stock("country.usa", "launchers", "himars") != 1 or program.stock("country.usa", "missiles", "atacms") != 1:
		_fail("Missile programme did not survive restore"); return
	print("AUREXIS_MISSILE_PROGRAM_SMOKE=", JSON.stringify({"orders": program.orders.size(), "stock": program.stock("country.usa", "missiles", "atacms"), "damage": strike.get("damage", 0.0)}))
	print("AUREXIS_MISSILE_PROGRAM_SMOKE_OK")
	quit(0)

func _fail(message: String) -> void:
	push_error(message)
	quit(1)
