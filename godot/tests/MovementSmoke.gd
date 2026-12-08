extends SceneTree
# Headless contract for deterministic strategic movement and terrain rules.

func _initialize() -> void:
	var bridge: Node = load("res://scripts/data/AurexisDataBridge.gd").new()
	bridge.name = "AurexisDataBridge"
	root.add_child(bridge)
	bridge.load_all(true)
	var validation: Dictionary = bridge.validate_loaded()
	if not bool(validation.get("ok", false)):
		_fail("Movement smoke data invalid: %s" % validation.get("errors", []))
		return
	var economy: Node = load("res://scripts/sim/AurexisEconomy.gd").new()
	root.add_child(economy)
	economy.bootstrap()
	var production: Node = load("res://scripts/sim/AurexisProduction.gd").new()
	root.add_child(production)
	production.bootstrap(economy)
	var movement: Node = load("res://scripts/sim/AurexisMovement.gd").new()
	root.add_child(movement)
	movement.bootstrap(production)
	var order: Dictionary = production.enqueue("country.usa", "city.washington", "unit", "unit.infantry")
	if not bool(order.get("ok", false)):
		_fail("Could not queue movement test infantry: %s" % order)
		return
	for hour in range(48):
		production.process_hour(hour + 1)
	if production.spawned_units.is_empty():
		_fail("Production did not create movement test unit")
		return
	var unit: Dictionary = production.spawned_units[0]
	var unit_id := int(unit.get("id", 0))
	var start_lat := float(unit.get("lat", 0.0))
	var start_lon := float(unit.get("lon", 0.0))
	var move: Dictionary = movement.order_move("country.usa", unit_id, start_lat + 0.05, start_lon + 0.05)
	if not bool(move.get("ok", false)):
		_fail("Owned unit move order rejected: %s" % move)
		return
	var foreign: Dictionary = movement.order_move("country.russia", unit_id, start_lat + 0.1, start_lon)
	if bool(foreign.get("ok", false)) or String(foreign.get("reason", "")) != "not_owner":
		_fail("Foreign country could order USA unit: %s" % foreign)
		return
	movement.process_hour(1)
	if is_equal_approx(float(unit.get("lat", 0.0)), start_lat) and is_equal_approx(float(unit.get("lon", 0.0)), start_lon):
		_fail("Movement hour did not advance live unit coordinates")
		return
	for hour in range(2, 12):
		movement.process_hour(hour)
	if movement.orders.has(unit_id):
		_fail("Short movement order did not complete")
		return
	if String(unit.get("status", "")) != "idle":
		_fail("Completed unit did not return to idle")
		return
	var ocean: Dictionary = movement.order_move("country.usa", unit_id, 0.0, -140.0)
	if bool(ocean.get("ok", false)) or String(ocean.get("reason", "")) != "impassable_destination":
		_fail("Ground unit accepted ocean destination: %s" % ocean)
		return
	var saved: Dictionary = movement.snapshot()
	movement.restore(saved)
	if int(saved.get("nextOrderId", 0)) < 2:
		_fail("Movement snapshot lost deterministic order counter")
		return
	print("AUREXIS_MOVEMENT_SMOKE=", JSON.stringify({"unitId": unit_id, "lat": unit.get("lat"), "lon": unit.get("lon"), "mode": move.get("order", {}).get("routeMode", "")}))
	print("AUREXIS_MOVEMENT_SMOKE_OK")
	quit(0)

func _fail(message: String) -> void:
	push_error(message)
	quit(1)
