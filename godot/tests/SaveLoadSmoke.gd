extends SceneTree
# Headless contract for Godot campaign save/load.

const SAVE_PATH := "user://aurexis_save_load_smoke.json"

func _initialize() -> void:
	var absolute_save_path := ProjectSettings.globalize_path(SAVE_PATH)
	DirAccess.remove_absolute(absolute_save_path)
	DirAccess.remove_absolute("%s.tmp" % absolute_save_path)
	var bridge: Node = load("res://scripts/data/AurexisDataBridge.gd").new()
	bridge.name = "AurexisDataBridge"
	root.add_child(bridge)
	bridge.load_all(true)
	var validation: Dictionary = bridge.validate_loaded()
	if not bool(validation.get("ok", false)):
		_fail("Save smoke data invalid: %s" % validation.get("errors", []))
		return
	var clock: Node = load("res://scripts/sim/AurexisSimulationClock.gd").new()
	root.add_child(clock)
	var economy: Node = load("res://scripts/sim/AurexisEconomy.gd").new()
	root.add_child(economy)
	economy.bootstrap()
	var production: Node = load("res://scripts/sim/AurexisProduction.gd").new()
	root.add_child(production)
	production.bootstrap(economy)
	var save_game: Node = load("res://scripts/sim/AurexisSaveGame.gd").new()
	root.add_child(save_game)
	save_game.setup(clock, economy, production)
	var order: Dictionary = production.enqueue("country.usa", "city.washington", "unit", "unit.infantry")
	if not bool(order.get("ok", false)):
		_fail("Could not queue infantry before save: %s" % order)
		return
	clock.force_advance_hours(3)
	production.process_hour(1)
	var money_saved: float = economy.get_state("country.usa").amount("money")
	var remaining_saved := float(production.queue[0].get("remainingHours", 0.0))
	var save_result: Dictionary = save_game.save_game(SAVE_PATH, "country.usa")
	if not bool(save_result.get("ok", false)) or not FileAccess.file_exists(SAVE_PATH):
		_fail("Save failed: %s" % save_result)
		return
	clock.total_hours = 999
	economy.get_state("country.usa").resources["money"] = 1.0
	production.queue.clear()
	production.spawned_units.append({"id": 999, "defId": "unit.fake"})
	var load_result: Dictionary = save_game.load_game(SAVE_PATH)
	if not bool(load_result.get("ok", false)):
		_fail("Load failed: %s" % load_result)
		return
	if String(load_result.get("playerCountryId", "")) != "country.usa":
		_fail("Loaded player country mismatch: %s" % load_result)
		return
	if clock.total_hours != 3:
		_fail("Clock was not restored: %d" % clock.total_hours)
		return
	if absf(economy.get_state("country.usa").amount("money") - money_saved) > 0.001:
		_fail("Economy resources were not restored")
		return
	if production.queue.size() != 1 or production.spawned_units.size() != 0:
		_fail("Production state was not restored: queue=%d units=%d" % [production.queue.size(), production.spawned_units.size()])
		return
	if absf(float(production.queue[0].get("remainingHours", 0.0)) - remaining_saved) > 0.001:
		_fail("Production progress was not restored")
		return
	DirAccess.remove_absolute(absolute_save_path)
	print("AUREXIS_SAVE_LOAD_SMOKE=", JSON.stringify({
		"country": load_result.get("playerCountryId", ""),
		"hours": clock.total_hours,
		"queue": production.queue.size(),
	}))
	print("AUREXIS_SAVE_LOAD_SMOKE_OK")
	quit(0)

func _fail(message: String) -> void:
	push_error(message)
	quit(1)
