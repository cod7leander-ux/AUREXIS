extends SceneTree
# Headless contract for diplomacy, real starting forces and their save round-trip.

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

	# Coverage is measured against the countries whose data actually declares
	# startingForces. A hard-coded threshold would test an assumption about the
	# dataset instead of the migration itself.
	var declared: int = 0
	for country in bridge._as_array(bridge.get_table("countries")):
		if not country is Dictionary:
			continue
		var forces: Variant = country.get("startingForces", null)
		if (forces is Array and not forces.is_empty()) or (forces is Dictionary and not forces.is_empty()):
			declared += 1
	if declared <= 0:
		_fail("No country declares startingForces in the dataset")
		return

	# Starting forces come from countries.json, not from hard-coded spawns.
	var spawned: Dictionary = production.bootstrap_starting_forces()
	if int(spawned.get("units", 0)) <= 0:
		_fail("No starting forces were migrated: %s" % spawned)
		return
	var owners: Dictionary = {}
	for unit in production.spawned_units:
		owners[String(unit.get("ownerId", ""))] = true
		var definition: Dictionary = bridge.get_by_id("units", String(unit.get("defId", "")))
		if definition.is_empty():
			_fail("Spawned unit references unknown definition %s" % unit)
			return
	if owners.size() != declared:
		_fail("Starting forces reached %d of %d declaring countries" % [owners.size(), declared])
		return
	var second: Dictionary = production.bootstrap_starting_forces()
	if not bool(second.get("alreadySpawned", false)):
		_fail("Starting forces were spawned twice")
		return

	var diplomacy: Node = load("res://scripts/sim/AurexisDiplomacy.gd").new()
	root.add_child(diplomacy)
	diplomacy.bootstrap(economy)
	var playable: int = bridge.playable_countries().size()
	var expected_pairs: int = playable * (playable - 1) / 2
	if diplomacy.relations.size() != expected_pairs:
		_fail("Diplomatic matrix incomplete: %d of %d" % [diplomacy.relations.size(), expected_pairs])
		return
	if diplomacy.is_hostile("country.usa", "country.russia"):
		_fail("Fresh campaigns must begin at peace")
		return

	# Combat must respect diplomacy: no war, no shots.
	var combat: Node = load("res://scripts/sim/AurexisCombat.gd").new()
	root.add_child(combat)
	combat.bootstrap(production, Callable(diplomacy, "is_hostile"))
	production.spawned_units.append({"id": 900001, "defId": "unit.mbt", "ownerId": "country.usa", "lat": 10.0, "lon": 20.0, "hp": 520.0, "maxHp": 520.0})
	production.spawned_units.append({"id": 900002, "defId": "unit.infantry", "ownerId": "country.russia", "lat": 10.005, "lon": 20.005, "hp": 110.0, "maxHp": 110.0})
	var peace_summary: Dictionary = combat.resolve_hour(1)
	if int(peace_summary.get("shots", 0)) != 0:
		_fail("Combat fired between countries at peace")
		return
	var war: Dictionary = diplomacy.perform("country.usa", "country.russia", "declareWar")
	if not bool(war.get("ok", false)) or not diplomacy.is_hostile("country.usa", "country.russia"):
		_fail("War declaration did not activate hostility")
		return
	var war_summary: Dictionary = combat.resolve_hour(2)
	if int(war_summary.get("shots", 0)) <= 0:
		_fail("Combat did not fire after war was declared")
		return
	var repeat: Dictionary = diplomacy.perform("country.usa", "country.russia", "declareWar")
	if bool(repeat.get("ok", false)) or String(repeat.get("reason", "")) != "already_at_war":
		_fail("Duplicate war declaration was accepted")
		return
	var peace: Dictionary = diplomacy.perform("country.russia", "country.usa", "offerPeace")
	if not bool(peace.get("ok", false)) or diplomacy.is_hostile("country.usa", "country.russia"):
		_fail("Peace did not clear hostility")
		return

	# Diplomacy must survive a save round-trip.
	var saved: Dictionary = diplomacy.snapshot()
	diplomacy.perform("country.usa", "country.russia", "declareWar")
	diplomacy.restore(saved)
	if diplomacy.is_hostile("country.usa", "country.russia"):
		_fail("Diplomacy snapshot restore failed")
		return

	print("AUREXIS_DIPLOMACY_FORCES_SMOKE=", JSON.stringify({"relations": diplomacy.relations.size(), "units": production.spawned_units.size(), "owners": owners.size(), "declaringCountries": declared, "skipped": int(spawned.get("skipped", 0))}))
	print("AUREXIS_DIPLOMACY_FORCES_SMOKE_OK")
	quit(0)

func _fail(message: String) -> void:
	push_error(message)
	quit(1)
