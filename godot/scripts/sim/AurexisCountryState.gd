extends RefCounted
# Runtime state for a single country in the Godot client.
#
# The static catalogue in data/countries.json stays immutable; this object owns
# the mutable campaign values (stockpile, daily flows, stability) so the
# simulation can advance without rewriting source data.
#
# Field names mirror the shipped schema exactly: countries carry
# "startingResources" with money/fuel/ammunition/industry/manpower/energy/
# materials/rareEarth.

const RESOURCE_KEYS := [
	"money", "fuel", "ammunition", "industry",
	"manpower", "energy", "materials", "rareEarth",
]

var id: String = ""
var definition: Dictionary = {}
var resources: Dictionary = {}
var daily_income: float = 0.0
var daily_expenses: float = 0.0
var resource_delta: Dictionary = {}
var stability: float = 60.0
var bankrupt_days: int = 0
var last_tick_day: int = -1

func _init(country_id: String, data: Dictionary) -> void:
	id = country_id
	definition = data
	var starting: Dictionary = data.get("startingResources", {})
	for key in RESOURCE_KEYS:
		resources[key] = float(starting.get(key, 0.0))
	for key in starting.keys():
		if not resources.has(key):
			resources[key] = float(starting[key])

func amount(key: String) -> float:
	return float(resources.get(key, 0.0))

func add_resource(key: String, value: float) -> void:
	resources[key] = maxf(0.0, amount(key) + value)

func can_afford(cost: Dictionary) -> bool:
	for key in cost.keys():
		if amount(key) < float(cost[key]):
			return false
	return true

func spend(cost: Dictionary) -> bool:
	if not can_afford(cost):
		return false
	for key in cost.keys():
		resources[key] = maxf(0.0, amount(key) - float(cost[key]))
	return true

func snapshot() -> Dictionary:
	return {
		"id": id,
		"resources": resources.duplicate(true),
		"dailyIncome": daily_income,
		"dailyExpenses": daily_expenses,
		"resourceDelta": resource_delta.duplicate(true),
		"stability": stability,
		"bankruptDays": bankrupt_days,
		"lastTickDay": last_tick_day,
	}

func restore_snapshot(data: Dictionary) -> void:
	var restored_resources: Dictionary = data.get("resources", {})
	if restored_resources is Dictionary:
		resources.clear()
		for key in RESOURCE_KEYS:
			resources[key] = float(restored_resources.get(key, 0.0))
		for key in restored_resources.keys():
			if not resources.has(key):
				resources[key] = float(restored_resources[key])
	daily_income = float(data.get("dailyIncome", daily_income))
	daily_expenses = float(data.get("dailyExpenses", daily_expenses))
	var restored_delta: Variant = data.get("resourceDelta", resource_delta)
	resource_delta = restored_delta.duplicate(true) if restored_delta is Dictionary else {}
	stability = clampf(float(data.get("stability", stability)), 0.0, 100.0)
	bankrupt_days = maxi(0, int(data.get("bankruptDays", bankrupt_days)))
	last_tick_day = int(data.get("lastTickDay", last_tick_day))
