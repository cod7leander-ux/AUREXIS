extends SceneTree
# Headless contract for deterministic strategic combat.

func _initialize() -> void:
	var bridge: Node = load("res://scripts/data/AurexisDataBridge.gd").new()
	bridge.name = "AurexisDataBridge"
	root.add_child(bridge)
	bridge.load_all(true)
	var validation: Dictionary = bridge.validate_loaded()
	if not bool(validation.get("ok", false)):
		_fail("Combat smoke data invalid: %s" % validation.get("errors", []))
		return
	var economy: Node = load("res://scripts/sim/AurexisEconomy.gd").new()
	root.add_child(economy)
	economy.bootstrap()
	var production: Node = load("res://scripts/sim/AurexisProduction.gd").new()
	root.add_child(production)
	production.bootstrap(economy)
	var combat: Node = load("res://scripts/sim/AurexisCombat.gd").new()
	root.add_child(combat)
	combat.bootstrap(production)

	# Two hostile ground units placed within cannon range of each other.
	var attacker := {"id": 1, "defId": "unit.mbt", "ownerId": "country.usa", "lat": 10.0, "lon": 20.0, "hp": 520.0, "maxHp": 520.0}
	var defender := {"id": 2, "defId": "unit.infantry", "ownerId": "country.russia", "lat": 10.005, "lon": 20.005, "hp": 110.0, "maxHp": 110.0}
	production.spawned_units.append(attacker)
	production.spawned_units.append(defender)

	var before := float(defender.get("hp", 0.0))
	var summary: Dictionary = combat.resolve_hour(1)
	if int(summary.get("shots", 0)) <= 0:
		_fail("No shots were fired between hostile units in range")
		return
	if float(defender.get("hp", 0.0)) >= before:
		_fail("Defender took no damage: before=%f after=%f" % [before, float(defender.get("hp", 0.0))])
		return

	# Friendly units must never damage each other.
	production.spawned_units.clear()
	var friend_a := {"id": 3, "defId": "unit.mbt", "ownerId": "country.usa", "lat": 10.0, "lon": 20.0, "hp": 520.0, "maxHp": 520.0}
	var friend_b := {"id": 4, "defId": "unit.mbt", "ownerId": "country.usa", "lat": 10.005, "lon": 20.005, "hp": 520.0, "maxHp": 520.0}
	production.spawned_units.append(friend_a)
	production.spawned_units.append(friend_b)
	var friendly: Dictionary = combat.resolve_hour(2)
	if int(friendly.get("shots", 0)) != 0:
		_fail("Friendly units engaged each other")
		return

	# Out-of-range units must not engage (infantry cannon is ~2.5km; 5 deg lon is far).
	production.spawned_units.clear()
	var far_a := {"id": 5, "defId": "unit.mbt", "ownerId": "country.usa", "lat": 10.0, "lon": 20.0, "hp": 520.0, "maxHp": 520.0}
	var far_b := {"id": 6, "defId": "unit.infantry", "ownerId": "country.russia", "lat": 10.0, "lon": 25.0, "hp": 110.0, "maxHp": 110.0}
	production.spawned_units.append(far_a)
	production.spawned_units.append(far_b)
	var far_summary: Dictionary = combat.resolve_hour(3)
	if int(far_summary.get("shots", 0)) != 0:
		_fail("Out-of-range units engaged")
		return

	# A destroyed unit must be removed from the live list.
	production.spawned_units.clear()
	var killer := {"id": 7, "defId": "unit.mbt", "ownerId": "country.usa", "lat": 10.0, "lon": 20.0, "hp": 520.0, "maxHp": 520.0}
	var victim := {"id": 8, "defId": "unit.infantry", "ownerId": "country.russia", "lat": 10.001, "lon": 20.001, "hp": 5.0, "maxHp": 110.0}
	production.spawned_units.append(killer)
	production.spawned_units.append(victim)
	for hour in range(10):
		combat.resolve_hour(hour + 10)
	var still_present := false
	for unit in production.spawned_units:
		if int(unit.get("id", 0)) == 8:
			still_present = true
	if still_present:
		_fail("Destroyed unit was not removed from the live list")
		return

	print("AUREXIS_COMBAT_SMOKE=", JSON.stringify({"firstKills": summary.get("kills", 0), "survivors": production.spawned_units.size()}))
	print("AUREXIS_COMBAT_SMOKE_OK")
	quit(0)

func _fail(message: String) -> void:
	push_error(message)
	quit(1)
