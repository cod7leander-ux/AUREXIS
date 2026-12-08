extends Node
# Daily economy processor for every playable country.
# Pulls country, city and building data from AurexisDataBridge, computes
# aggregated income/upkeep and mutates AurexisCountryState snapshots when the
# simulation clock emits day_elapsed.

const CountryState := preload("res://scripts/sim/AurexisCountryState.gd")

signal country_updated(country_id: String, snapshot: Dictionary)
signal day_processed(day_index: int, summary: Dictionary)

var states: Dictionary = {}
var aggregated_last_day: Dictionary = {}

func bootstrap() -> void:
	var bridge := AurexisDataBridge
	if bridge == null:
		return
	if bridge.cache.is_empty():
		bridge.load_all()
	states.clear()
	for country in _as_array(bridge.get_table("countries")):
		if country is Dictionary:
			var id := String(country.get("id", ""))
			if not id.is_empty():
				states[id] = CountryState.new(id, country)

func _as_array(value: Variant) -> Array:
	if value is Array:
		return value
	if value is Dictionary and value.has("items") and value["items"] is Array:
		return value["items"]
	return []

func process_day(day_index: int) -> void:
	if states.is_empty():
		bootstrap()
	var bridge := AurexisDataBridge
	var cities := _as_array(bridge.get_table("cities")) if bridge != null else []
	var buildings_index: Dictionary = bridge.indexes.get("buildings", {}) if bridge != null else {}
	var per_country_income: Dictionary = {}
	var per_country_upkeep: Dictionary = {}
	for city in cities:
		if not city is Dictionary:
			continue
		var owner := String(city.get("countryId", ""))
		if owner.is_empty():
			continue
		var population := float(city.get("population", 0.0))
		var tax_rate := float(city.get("taxRate", 0.0015))
		var city_income: Dictionary = {
			"money": population * tax_rate,
		}
		var structures: Array = city.get("buildings", [])
		for structure in structures:
			var def_id := String(structure) if not structure is Dictionary else String(structure.get("id", ""))
			if def_id.is_empty():
				continue
			var bdef: Dictionary = buildings_index.get(def_id, {})
			if bdef.is_empty():
				continue
			var production: Dictionary = bdef.get("production", {})
			for key in production.keys():
				city_income[key] = float(city_income.get(key, 0.0)) + float(production[key])
			var income: Dictionary = bdef.get("income", {})
			for key in income.keys():
				city_income[key] = float(city_income.get(key, 0.0)) + float(income[key])
			var upkeep: Dictionary = bdef.get("upkeep", {})
			for key in upkeep.keys():
				var bucket: Dictionary = per_country_upkeep.get(owner, {})
				bucket[key] = float(bucket.get(key, 0.0)) + float(upkeep[key])
				per_country_upkeep[owner] = bucket
		var bucket_income: Dictionary = per_country_income.get(owner, {})
		for key in city_income.keys():
			bucket_income[key] = float(bucket_income.get(key, 0.0)) + float(city_income[key])
		per_country_income[owner] = bucket_income
	var totals: Dictionary = {}
	for country_id in states.keys():
		var state: CountryState = states[country_id]
		state.daily_income = per_country_income.get(country_id, {})
		state.daily_upkeep = per_country_upkeep.get(country_id, {})
		for key in state.daily_income.keys():
			state.add_resource(key, float(state.daily_income[key]))
		for key in state.daily_upkeep.keys():
			state.add_resource(key, -float(state.daily_upkeep[key]))
		state.last_tick_day = day_index
		emit_signal("country_updated", country_id, state.snapshot())
		for key in state.stockpile.keys():
			totals[key] = float(totals.get(key, 0.0)) + float(state.stockpile[key])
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
