extends SceneTree
# Headless CI check for the Godot economy pipeline.
#
# Verifies that the data bridge, the country state objects and the daily
# economy pass agree: every country is bootstrapped, a processed day produces a
# positive income for a major economy, and the aggregated summary covers the
# whole 177-country catalogue.

func _initialize() -> void:
	var bridge: Node = load("res://scripts/data/AurexisDataBridge.gd").new()
	bridge.name = "AurexisDataBridge"
	root.add_child(bridge)
	bridge.load_all(true)
	var validation: Dictionary = bridge.validate_loaded()
	if not bool(validation.get("ok", false)):
		push_error("Economy smoke aborted, data invalid: %s" % validation.get("errors", []))
		quit(1)
		return
	var economy: Node = load("res://scripts/sim/AurexisEconomy.gd").new()
	root.add_child(economy)
	economy.bootstrap()
	if economy.states.size() < 177:
		push_error("Economy bootstrapped %d countries, expected at least 177" % economy.states.size())
		quit(1)
		return
	var usa: Variant = economy.get_state("country.usa")
	if usa == null:
		push_error("Default country state missing from economy")
		quit(1)
		return
	var money_before: float = usa.amount("money")
	economy.process_day(1)
	var money_after: float = usa.amount("money")
	if money_after <= money_before:
		push_error("Daily economy produced no income: %f -> %f" % [money_before, money_after])
		quit(1)
		return
	if usa.last_tick_day != 1:
		push_error("Country state did not record the processed day")
		quit(1)
		return
	var summary: Dictionary = economy.aggregated_last_day
	if int(summary.get("countries", 0)) < 177:
		push_error("Economy summary covered %s countries" % summary.get("countries", 0))
		quit(1)
		return
	print("AUREXIS_ECONOMY_SMOKE=", JSON.stringify({
		"day": summary.get("day", 0),
		"countries": summary.get("countries", 0),
		"usaIncome": usa.daily_income,
		"usaExpenses": usa.daily_expenses,
	}))
	print("AUREXIS_ECONOMY_SMOKE_OK")
	quit(0)
