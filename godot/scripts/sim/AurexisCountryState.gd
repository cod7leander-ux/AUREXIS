extends RefCounted
# Runtime state for a single country.
# Separated from the static catalogue in AurexisDataBridge so the simulation
# layer can mutate values without touching source data.

class_name AurexisCountryState

var id: String = ""
var definition: Dictionary = {}
var stockpile: Dictionary = {
	"money": 0.0,
	"materials": 0.0,
	"ammunition": 0.0,
	"fuel": 0.0,
	"rareEarth": 0.0,
	"energy": 0.0,
}
var daily_income: Dictionary = {}
var daily_upkeep: Dictionary = {}
var last_tick_day: int = -1
var morale: float = 0.65
var stability: float = 0.75

func _init(country_id: String, data: Dictionary) -> void:
	id = country_id
	definition = data
	var initial: Dictionary = data.get("initialStockpile", {})
	for key in stockpile.keys():
		if initial.has(key):
			stockpile[key] = float(initial.get(key, stockpile[key]))
	morale = float(data.get("baseMorale", morale))
	stability = float(data.get("baseStability", stability))

func add_resource(key: String, amount: float) -> void:
	stockpile[key] = maxf(0.0, float(stockpile.get(key, 0.0)) + amount)

func spend(cost: Dictionary) -> bool:
	for key in cost.keys():
		if float(stockpile.get(key, 0.0)) < float(cost[key]):
			return false
	for key in cost.keys():
		stockpile[key] = float(stockpile[key]) - float(cost[key])
	return true

func snapshot() -> Dictionary:
	return {
		"id": id,
		"stockpile": stockpile.duplicate(true),
		"dailyIncome": daily_income.duplicate(true),
		"dailyUpkeep": daily_upkeep.duplicate(true),
		"morale": morale,
		"stability": stability,
		"lastTickDay": last_tick_day,
	}
