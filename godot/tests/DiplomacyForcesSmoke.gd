extends SceneTree
# Headless contract for diplomacy and country starting-force migration.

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
	var spawned: Dictionary = production.bootstrap_starting_forces()
	if int(spawned.get("units", 0)) <= 0:
		_fail("No starting forces were migrated")
		return
	var owners: Dictionary = {}
	for unit in production.spawned_units:
		owners[String(unit.get("ownerId", ""))] = true
	if owners.size() < 100:
		_fail("Starting forces cover too few countries: %d" % owners.size())
		return
	var diplomacy: Node = load("res://scripts/sim/AurexisDiplomacy.gd").new()
	root.add_child(diplomacy)
	diplomacy.bootstrap(economy)
	if diplomacy.relations.size() < 15000:
		_fail("Diplomatic matrix incomplete: %d" % diplomacy.relations.size())
		return
	if diplomacy.is_hostile("country.usa", "country.russia"):
		_fail("Fresh campaigns must begin at peace")
		return
	var war: Dictionary = diplomacy.perform("country.usa", "country.russia", "declareWar")
	if not bool(war.get("ok", false)) or not diplomacy.is_hostile("country.usa", "country.russia"):
		_fail("War declaration did not activate hostility")
		return
	var peace: Dictionary = diplomacy.perform("country.russia", "country.usa", "offerPeace")
	if not bool(peace.get("ok", false)) or diplomacy.is_hostile("country.usa", "country.russia"):
		_fail("Peace did not clear hostility")
		return
	var saved: Dictionary = diplomacy.snapshot()
	diplomacy.perform("country.usa", "country.russia", "declareWar")
	diplomacy.restore(saved)
	if diplomacy.is_hostile("country.usa", "country.russia"):
		_fail("Diplomacy snapshot restore failed")
		return
	print("AUREXIS_DIPLOMACY_FORCES_SMOKE=", JSON.stringify({"relations": diplomacy.relations.size(), "units": production.spawned_units.size(), "owners": owners.size()}))
	print("AUREXIS_DIPLOMACY_FORCES_SMOKE_OK")
	quit(0)

func _fail(message: String) -> void:
	push_error(message)
	quit(1)
