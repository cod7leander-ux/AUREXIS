extends SceneTree
# Headless CI check: the Godot economy applies at least one day of income to
# the default country and produces a non-empty aggregated snapshot, proving
# that catalogue, bridge and daily economy pipeline agree.

func _initialize() -> void:
	var bridge := load("res://scripts/data/AurexisDataBridge.gd").new()
	root.add_child(bridge)
	bridge.load_all(true)
	var validation: Dictionary = bridge.validate_loaded()
	if not bool(validation.get("ok", false)):
		push_error("Economy smoke aborted: data bridge invalid %s" % validation.get("errors", []))
		quit(1)
		return
	var economy := load("res://scripts/sim/AurexisEconomy.gd").new()
	root.add_child(economy)
	economy.bootstrap()
	economy.process_day(1)
	var snapshot: Dictionary = economy.snapshot_all()
	if snapshot.is_empty():
		push_error("Economy smoke produced empty snapshot")
		quit(1)
		return
	var default_state: Variant = snapshot.get("country.usa")
	if default_state == null:
		push_error("Economy smoke missing default country state")
		quit(1)
		return
	var aggregated: Dictionary = economy.aggregated_last_day
	print("AUREXIS_ECONOMY_SMOKE=", JSON.stringify(aggregated))
	if int(aggregated.get("countries", 0)) < 177:
		push_error("Economy smoke processed fewer than 177 countries")
		quit(1)
		return
	print("AUREXIS_ECONOMY_SMOKE_OK")
	quit(0)
