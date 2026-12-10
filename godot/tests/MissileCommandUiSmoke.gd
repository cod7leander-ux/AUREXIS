extends SceneTree
# Headless contract for procurement, arsenal presentation and live strike UI.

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
	if usa == null:
		_fail("Missing USA economy state"); return
	usa.resources["money"] = 5000000.0
	var screen: CanvasLayer = load("res://scripts/ui/MissileCommandScreen.gd").new()
	root.add_child(screen)
	await process_frame
	screen.setup(program, economy, production, bridge)
	if not screen.open_for("country.usa"):
		_fail("Missile command screen did not open"); return
	var command_root: Node = screen.get_node_or_null("MissileCommandRoot")
	if command_root == null or not (command_root is Control) or not (command_root as Control).visible:
		_fail("Missile command root is missing or hidden"); return
	var missiles: Array = screen.catalogue_entries("missiles")
	var launchers: Array = screen.catalogue_entries("launchers")
	if missiles.size() < 70 or launchers.size() < 5:
		_fail("Missile command did not expose the full catalogue"); return
	var nodes: Dictionary = _count_nodes(command_root)
	if int(nodes.get("tabs", 0)) != 1 or int(nodes.get("buttons", 0)) < 8 or int(nodes.get("panels", 0)) < 8:
		_fail("Missile command tactical controls are incomplete: %s" % nodes); return
	var money_before: float = usa.amount("money")
	var launcher_order: Dictionary = screen.order_asset("launchers", "himars", 1)
	var missile_order: Dictionary = screen.order_asset("missiles", "atacms", 2)
	if not bool(launcher_order.get("ok", false)) or not bool(missile_order.get("ok", false)):
		_fail("UI procurement did not reach missile programme"); return
	if usa.amount("money") >= money_before or screen.active_orders().size() != 2:
		_fail("UI procurement did not charge or expose orders"); return
	for hour in range(1, 300):
		program.process_hour(hour)
	var own_target: Dictionary = {"id": 201, "defId": "unit.mbt", "ownerId": "country.usa", "hp": 100.0, "maxHp": 100.0}
	var enemy_target: Dictionary = {"id": 202, "defId": "unit.mbt", "ownerId": "country.russia", "hp": 100.0, "maxHp": 100.0}
	var fixtures: Array[Dictionary] = [own_target, enemy_target]
	production.spawned_units = fixtures
	var peaceful: Dictionary = screen.strike("himars", "atacms", 202)
	if str(peaceful.get("reason", "")) != "not_hostile":
		_fail("UI permitted a strike during peace: %s" % peaceful); return
	diplomacy.perform("country.usa", "country.russia", "declareWar")
	var strike: Dictionary = screen.strike("himars", "atacms", 202)
	if not bool(strike.get("ok", false)) or program.stock("country.usa", "missiles", "atacms") != 1:
		_fail("UI strategic strike failed: %s" % strike); return
	print("AUREXIS_MISSILE_COMMAND_UI_SMOKE=", JSON.stringify({"missiles": missiles.size(), "launchers": launchers.size(), "orders": screen.active_orders().size(), "nodes": nodes}))
	print("AUREXIS_MISSILE_COMMAND_UI_SMOKE_OK")
	quit(0)

func _count_nodes(node: Node) -> Dictionary:
	var counts: Dictionary = {"panels": 0, "buttons": 0, "tabs": 0, "progress": 0}
	var pending: Array[Node] = [node]
	while not pending.is_empty():
		var current: Node = pending.pop_back()
		if current is PanelContainer: counts["panels"] = int(counts["panels"]) + 1
		if current is Button: counts["buttons"] = int(counts["buttons"]) + 1
		if current is TabContainer: counts["tabs"] = int(counts["tabs"]) + 1
		if current is ProgressBar: counts["progress"] = int(counts["progress"]) + 1
		for child in current.get_children():
			if child is Node: pending.append(child as Node)
	return counts

func _fail(message: String) -> void:
	push_error(message)
	quit(1)
