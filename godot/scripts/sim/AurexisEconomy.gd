extends Node
# Daily economy for every country, ported from src/sim/economy.ts so the Godot
# client produces the same numbers as the shipped TypeScript build.
#
# Income formula (identical to the TypeScript pass):
#   taxBase   = sum over owned cities of (population / 1_000_000) * economy
#   income    = (taxBase * taxBaseMultiplier + buildingIncome) * country.taxRate
#               * stabilityFactor
#   expenses  = sum of building upkeep
# Building "production" entries are applied per resource, money excluded, just
# like the original implementation.

const CountryState := preload("res://scripts/sim/AurexisCountryState.gd")
const DEFAULT_TAX_BASE_MULTIPLIER := 25.0

signal country_updated(country_id: String, snapshot: Dictionary)
signal day_processed(day_index: int, summary: Dictionary)

var states: Dictionary = {}
var aggregated_last_day: Dictionary = {}

func bootstrap() -> void:
	if AurexisDataBridge == null:
		return
	if AurexisDataBridge.cache.is_empty():
		AurexisDataBridge.load_all()
	states.clear()
	for country in _as_array(AurexisDataBridge.get_table("countries")):
		if not country is Dictionary:
			continue
		var country_id := String(country.get("id", ""))
		if country_id.is_empty():
			continue
		states[country_id] = CountryState.new(country_id, country)

func _as_array(value: Variant) -> Array:
	if value is Array:
		return value
	if value is Dictionary and value.has("items") and value["items"] is Array:
		return value["items"]
	return []

func _tax_multiplier() -> float:
	var config: Variant = AurexisDataBridge.get_table("config")
	if config is Dictionary:
		var tuning: Variant = config.get("tuning", {})
		if tuning is Dictionary:
			var configured := float(tuning.get("taxBaseMultiplier", 0.0))
			if configured > 0.0:
				return configured
	return DEFAULT_TAX_BASE_MULTIPLIER

func process_day(day_index: int) -> void:
	if states.is_empty():
		bootstrap()
	if states.is_empty():
		return
	var tax_multiplier := _tax_multiplier()
	var buildings_index: Dictionary = AurexisDataBridge.indexes.get("buildings", {})
	var tax_base: Dictionary = {}
	var building_income: Dictionary = {}
	var upkeep: Dictionary = {}
	var deltas: Dictionary = {}
	for city in _as_array(AurexisDataBridge.get_table("cities")):
		if not city is Dictionary:
			continue
		var owner_id := String(city.get("countryId", ""))
		if owner_id.is_empty():
			continue
		var population := float(city.get("population", 0.0))
		var economy_weight := float(city.get("economy", 1.0))
		tax_base[owner_id] = float(tax_base.get(owner_id, 0.0)) + (population / 1000000.0) * economy_weight
		for entry in city.get("buildings", []):
			var def_id := String(entry) if not entry is Dictionary else String(entry.get("id", ""))
			var bdef: Dictionary = buildings_index.get(def_id, {})
			if bdef.is_empty():
				continue
			building_income[owner_id] = float(building_income.get(owner_id, 0.0)) + float(bdef.get("income", 0.0))
			upkeep[owner_id] = float(upkeep.get(owner_id, 0.0)) + float(bdef.get("upkeep", 0.0))
			var production: Dictionary = bdef.get("production", {})
			var bucket: Dictionary = deltas.get(owner_id, {})
			for key in production.keys():
				bucket[key] = float(bucket.get(key, 0.0)) + float(production[key])
			deltas[owner_id] = bucket
	var totals: Dictionary = {}
	for country_id in states.keys():
		var state: CountryState = states[country_id]
		var def: Dictionary = state.definition
		var stability_factor := 0.7 + (state.stability / 100.0) * 0.3
		var income := (
			float(tax_base.get(country_id, 0.0)) * tax_multiplier
			+ float(building_income.get(country_id, 0.0))
		) * float(def.get("taxRate", 1.0)) * stability_factor
		var expenses := float(upkeep.get(country_id, 0.0))
		var delta: Dictionary = deltas.get(country_id, {})
		for key in delta.keys():
			if key == "money":
				continue
			state.add_resource(key, float(delta[key]))
		state.resources["money"] = state.amount("money") + income - expenses
		if state.amount("money") < 0.0:
			state.bankrupt_days += 1
			state.stability = clampf(state.stability - 1.5, 0.0, 100.0)
			state.resources["money"] = 0.0
		else:
			state.bankrupt_days = 0
		state.daily_income = income
		state.daily_expenses = expenses
		state.resource_delta = delta
		state.last_tick_day = day_index
		emit_signal("country_updated", country_id, state.snapshot())
		for key in state.resources.keys():
			totals[key] = float(totals.get(key, 0.0)) + state.amount(key)
	aggregated_last_day = {
		"day": day_index,
		"countries": states.size(),
		"totals": totals,
	}
	emit_signal("day_processed", day_index, aggregated_last_day)

func get_state(country_id: String) -> CountryState:
	return states.get(country_id, null)

func snapshot_all() -> Dictionary:
	var result: Dictionary = {}
	for key in states.keys():
		result[key] = states[key].snapshot()
	return result

func restore_all(data: Dictionary) -> void:
	if states.is_empty():
		bootstrap()
	for country_id in data.keys():
		if not states.has(country_id):
			continue
		var snapshot: Variant = data[country_id]
		if snapshot is Dictionary:
			states[country_id].restore_snapshot(snapshot)
