extends Node
# Deterministic bilateral diplomacy for every playable country.
#
# Mirrors src/sim/diplomacy.ts: relations are symmetric, keyed by sorted ids,
# and every action has the same preconditions and opinion deltas as the shipped
# TypeScript campaign. Combat asks is_hostile(); only "war" is hostile.

signal relation_changed(a: String, b: String, relation: Dictionary)
signal war_declared(a: String, b: String)
signal peace_signed(a: String, b: String)

const VALID_STATUSES := ["neutral", "war", "alliance", "nap", "sanctions", "trade"]

var relations: Dictionary = {}
var economy: Node = null
var current_day: int = 0

func bootstrap(economy_service: Node = null) -> void:
	economy = economy_service
	relations.clear()
	current_day = 0
	var countries: Array = AurexisDataBridge.playable_countries()
	for i in range(countries.size()):
		var a := String(countries[i].get("id", ""))
		for j in range(i + 1, countries.size()):
			var b := String(countries[j].get("id", ""))
			if a.is_empty() or b.is_empty():
				continue
			relations[_key(a, b)] = {
				"opinion": _initial_opinion(a, b),
				"status": "neutral",
				"sinceDay": 0,
			}

func _initial_opinion(a: String, b: String) -> int:
	# Stable FNV-1a style hash mapped to the -12..12 opening range used by the
	# original deterministic campaign state.
	var h: int = 2166136261
	for byte in (a + "|" + b).to_utf8_buffer():
		h = ((h ^ int(byte)) * 16777619) & 0x7fffffff
	return int(h % 25) - 12

func _key(a: String, b: String) -> String:
	return "%s|%s" % [a, b] if a < b else "%s|%s" % [b, a]

func get_relation(a: String, b: String) -> Dictionary:
	if a == b:
		return {"opinion": 100, "status": "alliance", "sinceDay": 0}
	return Dictionary(relations.get(_key(a, b), {"opinion": 0, "status": "neutral", "sinceDay": 0}))

func is_hostile(a: String, b: String) -> bool:
	return a != b and String(get_relation(a, b).get("status", "neutral")) == "war"

func wars_of(country_id: String) -> Array[String]:
	var result: Array[String] = []
	for key in relations:
		if String(relations[key].get("status", "")) != "war":
			continue
		var parts: PackedStringArray = String(key).split("|")
		if parts.size() != 2:
			continue
		if parts[0] == country_id:
			result.append(parts[1])
		elif parts[1] == country_id:
			result.append(parts[0])
	return result

func perform(actor_id: String, target_id: String, action: String, amount: float = 2500.0) -> Dictionary:
	if actor_id == target_id:
		return {"ok": false, "reason": "self"}
	if AurexisDataBridge.get_by_id("countries", actor_id).is_empty() or AurexisDataBridge.get_by_id("countries", target_id).is_empty():
		return {"ok": false, "reason": "unknown_country"}
	var key := _key(actor_id, target_id)
	var relation: Dictionary = relations.get(key, {"opinion": 0, "status": "neutral", "sinceDay": current_day})
	var status := String(relation.get("status", "neutral"))
	match action:
		"declareWar":
			if status == "war": return {"ok": false, "reason": "already_at_war"}
			if status == "alliance": return {"ok": false, "reason": "allied"}
			relation["status"] = "war"
			relation["opinion"] = clampf(float(relation.get("opinion", 0)) - 40.0, -100.0, 100.0)
			emit_signal("war_declared", actor_id, target_id)
		"offerPeace":
			if status != "war": return {"ok": false, "reason": "not_at_war"}
			relation["status"] = "neutral"
			relation["opinion"] = clampf(float(relation.get("opinion", 0)) + 8.0, -100.0, 100.0)
			emit_signal("peace_signed", actor_id, target_id)
		"proposeAlliance":
			if status == "war": return {"ok": false, "reason": "at_war"}
			if float(relation.get("opinion", 0)) < 25.0: return {"ok": false, "reason": "low_opinion"}
			relation["status"] = "alliance"
		"breakAlliance":
			if status != "alliance": return {"ok": false, "reason": "not_allied"}
			relation["status"] = "neutral"
			relation["opinion"] = clampf(float(relation.get("opinion", 0)) - 20.0, -100.0, 100.0)
		"imposeSanctions":
			if status == "war": return {"ok": false, "reason": "at_war"}
			relation["status"] = "sanctions"
			relation["opinion"] = clampf(float(relation.get("opinion", 0)) - 15.0, -100.0, 100.0)
		"liftSanctions":
			if status != "sanctions": return {"ok": false, "reason": "no_sanctions"}
			relation["status"] = "neutral"
			relation["opinion"] = clampf(float(relation.get("opinion", 0)) + 5.0, -100.0, 100.0)
		"tradeAgreement":
			if status == "war": return {"ok": false, "reason": "at_war"}
			relation["status"] = "trade"
			relation["opinion"] = clampf(float(relation.get("opinion", 0)) + 6.0, -100.0, 100.0)
		"gift":
			if economy == null: return {"ok": false, "reason": "economy_unavailable"}
			var actor: Variant = economy.get_state(actor_id)
			var target: Variant = economy.get_state(target_id)
			if actor == null or target == null: return {"ok": false, "reason": "unknown_country"}
			if not actor.spend({"money": amount}): return {"ok": false, "reason": "insufficient_money"}
			target.add_resource("money", amount)
			relation["opinion"] = clampf(float(relation.get("opinion", 0)) + minf(30.0, amount / 250.0), -100.0, 100.0)
		"improveRelations":
			relation["opinion"] = clampf(float(relation.get("opinion", 0)) + 5.0, -100.0, 100.0)
		_:
			return {"ok": false, "reason": "unknown_action"}
	relation["sinceDay"] = current_day
	relations[key] = relation
	emit_signal("relation_changed", actor_id, target_id, relation.duplicate(true))
	return {"ok": true, "status": String(relation.get("status", "neutral")), "relation": relation.duplicate(true)}

func process_day(day_index: int) -> void:
	current_day = day_index
	for key in relations:
		var relation: Dictionary = relations[key]
		var opinion := float(relation.get("opinion", 0.0))
		match String(relation.get("status", "neutral")):
			"war": opinion -= 0.5
			"alliance", "trade": opinion += 0.2
			_: opinion += -0.15 if opinion > 0.0 else 0.15
		relation["opinion"] = clampf(opinion, -100.0, 100.0)
		relations[key] = relation

func snapshot() -> Dictionary:
	return {"relations": relations.duplicate(true), "currentDay": current_day}

func restore(data: Dictionary) -> void:
	var restored: Variant = data.get("relations", {})
	if restored is Dictionary:
		relations = restored.duplicate(true)
	current_day = maxi(0, int(data.get("currentDay", 0)))
