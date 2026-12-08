extends Node
# Deterministic hourly production for the Godot migration.
#
# Orders are paid up front, remain attached to their city, and complete from the
# shared simulation clock. Static catalogue dictionaries stay immutable: this
# service owns runtime city building lists, queues and spawned unit records.

signal production_queued(entry: Dictionary)
signal production_progress(entry: Dictionary)
signal production_completed(entry: Dictionary, result: Dictionary)
signal production_halted(entry: Dictionary, reason: String)

var economy: Node = null
var city_states: Dictionary = {}
var queue: Array[Dictionary] = []
var spawned_units: Array[Dictionary] = []
var next_order_id: int = 1
var next_unit_id: int = 1

func bootstrap(economy_service: Node) -> void:
	economy = economy_service
	city_states.clear()
	queue.clear()
	spawned_units.clear()
	next_order_id = 1
	next_unit_id = 1
	for city in _as_array(AurexisDataBridge.get_table("cities")):
		if not city is Dictionary:
			continue
		var city_id := String(city.get("id", ""))
		if city_id.is_empty():
			continue
		var buildings: Array[String] = []
		for building_id in city.get("buildings", []):
			buildings.append(String(building_id))
		city_states[city_id] = {
			"id": city_id,
			"ownerId": String(city.get("countryId", "")),
			"coastal": bool(city.get("coastal", false)),
			"buildings": buildings,
			"queueIds": [],
		}

func _as_array(value: Variant) -> Array:
	if value is Array:
		return value
	if value is Dictionary and value.has("items") and value["items"] is Array:
		return value["items"]
	return []

func can_enqueue(country_id: String, city_id: String, kind: String, def_id: String) -> Dictionary:
	if economy == null:
		return {"ok": false, "reason": "economy_unavailable"}
	var city: Dictionary = city_states.get(city_id, {})
	if city.is_empty():
		return {"ok": false, "reason": "unknown_city"}
	if String(city.get("ownerId", "")) != country_id:
		return {"ok": false, "reason": "not_owner"}
	var country_state: Variant = economy.get_state(country_id)
	if country_state == null:
		return {"ok": false, "reason": "unknown_country"}
	var definition := _definition(kind, def_id)
	if definition.is_empty():
		return {"ok": false, "reason": "unknown_definition"}
	if not _has_required_techs(country_state.definition, definition):
		return {"ok": false, "reason": "missing_technology"}
	if kind == "unit":
		var producers: Array = definition.get("producedBy", [])
		if producers.is_empty() or not _city_has_any(city, producers):
			return {"ok": false, "reason": "missing_producer"}
		var category := String(definition.get("category", ""))
		if category == "air" and not _city_hosts(city, "air"):
			return {"ok": false, "reason": "missing_airbase"}
		if category == "naval" and not bool(city.get("coastal", false)):
			return {"ok": false, "reason": "requires_coast"}
		if category == "naval" and not _city_hosts(city, "naval"):
			return {"ok": false, "reason": "missing_naval_base"}
	elif kind == "building":
		var placement := String(definition.get("placement", "land"))
		if placement == "coast" and not bool(city.get("coastal", false)):
			return {"ok": false, "reason": "requires_coast"}
		if _building_count(city, def_id) + _queued_count(city_id, kind, def_id) >= 3:
			return {"ok": false, "reason": "limit_reached"}
	else:
		return {"ok": false, "reason": "invalid_kind"}
	if not country_state.can_afford(Dictionary(definition.get("cost", {}))):
		return {"ok": false, "reason": "insufficient_resources"}
	return {"ok": true}

func enqueue(country_id: String, city_id: String, kind: String, def_id: String) -> Dictionary:
	var check := can_enqueue(country_id, city_id, kind, def_id)
	if not bool(check.get("ok", false)):
		return check
	var definition := _definition(kind, def_id)
	var country_state: Variant = economy.get_state(country_id)
	var cost: Dictionary = Dictionary(definition.get("cost", {})).duplicate(true)
	if not country_state.spend(cost):
		return {"ok": false, "reason": "insufficient_resources"}
	var entry: Dictionary = {
		"id": next_order_id,
		"kind": kind,
		"defId": def_id,
		"cityId": city_id,
		"ownerId": country_id,
		"remainingHours": maxf(1.0, float(definition.get("buildTimeHours", 1.0))),
		"totalHours": maxf(1.0, float(definition.get("buildTimeHours", 1.0))),
		"paidCost": cost,
	}
	next_order_id += 1
	queue.append(entry)
	var city: Dictionary = city_states[city_id]
	var queue_ids: Array = city.get("queueIds", [])
	queue_ids.append(int(entry["id"]))
	city["queueIds"] = queue_ids
	city_states[city_id] = city
	emit_signal("production_queued", entry.duplicate(true))
	return {"ok": true, "entry": entry.duplicate(true)}

func cancel(order_id: int, refund_ratio: float = 0.5) -> bool:
	for index in range(queue.size()):
		var entry: Dictionary = queue[index]
		if int(entry.get("id", 0)) != order_id:
			continue
		var country_state: Variant = economy.get_state(String(entry.get("ownerId", ""))) if economy != null else null
		if country_state != null:
			for key in Dictionary(entry.get("paidCost", {})).keys():
				country_state.add_resource(String(key), float(entry["paidCost"][key]) * clampf(refund_ratio, 0.0, 1.0))
		_remove_city_queue_id(String(entry.get("cityId", "")), order_id)
		queue.remove_at(index)
		return true
	return false

func process_hour(_hour_index: int) -> void:
	var completed_ids: Array[int] = []
	for index in range(queue.size()):
		var entry: Dictionary = queue[index]
		var city: Dictionary = city_states.get(String(entry.get("cityId", "")), {})
		if city.is_empty() or String(city.get("ownerId", "")) != String(entry.get("ownerId", "")):
			emit_signal("production_halted", entry.duplicate(true), "city_captured")
			completed_ids.append(int(entry.get("id", 0)))
			continue
		var country_state: Variant = economy.get_state(String(entry.get("ownerId", ""))) if economy != null else null
		if country_state == null:
			continue
		var stability := float(country_state.stability)
		var rate := clampf(0.6 + (stability / 100.0) * 0.5, 0.2, 3.0)
		entry["remainingHours"] = maxf(0.0, float(entry.get("remainingHours", 0.0)) - rate)
		queue[index] = entry
		emit_signal("production_progress", entry.duplicate(true))
		if float(entry["remainingHours"]) <= 0.0:
			_complete(entry)
			completed_ids.append(int(entry["id"]))
	for order_id in completed_ids:
		_remove_order(order_id)

func _complete(entry: Dictionary) -> void:
	var city_id := String(entry.get("cityId", ""))
	var city: Dictionary = city_states.get(city_id, {})
	var result: Dictionary = {}
	if String(entry.get("kind", "")) == "unit":
		var definition := _definition("unit", String(entry.get("defId", "")))
		var source_city := AurexisDataBridge.get_by_id("cities", city_id)
		var unit: Dictionary = {
			"id": next_unit_id,
			"defId": String(entry.get("defId", "")),
			"ownerId": String(entry.get("ownerId", "")),
			"cityId": city_id,
			"lat": float(source_city.get("lat", 0.0)),
			"lon": float(source_city.get("lon", 0.0)),
			"hp": float(definition.get("hp", 1.0)),
			"maxHp": float(definition.get("hp", 1.0)),
			"fuel": float(definition.get("fuelCapacity", 0.0)),
			"ammunition": float(definition.get("ammoCapacity", 0.0)),
		}
		next_unit_id += 1
		spawned_units.append(unit)
		result = unit
	else:
		var buildings: Array = city.get("buildings", [])
		buildings.append(String(entry.get("defId", "")))
		city["buildings"] = buildings
		city_states[city_id] = city
		result = {"cityId": city_id, "defId": String(entry.get("defId", "")), "count": _building_count(city, String(entry.get("defId", "")))}
	emit_signal("production_completed", entry.duplicate(true), result.duplicate(true))

func _definition(kind: String, def_id: String) -> Dictionary:
	return AurexisDataBridge.get_by_id("units" if kind == "unit" else "buildings", def_id)

func _has_required_techs(country_definition: Dictionary, definition: Dictionary) -> bool:
	var required: Array = definition.get("requiresTechs", [])
	if required.is_empty():
		return true
	var unlocked: Array = country_definition.get("startingTechs", country_definition.get("techs", []))
	for tech_id in required:
		if not unlocked.has(tech_id):
			return false
	return true

func _city_has_any(city: Dictionary, ids: Array) -> bool:
	var buildings: Array = city.get("buildings", [])
	for id in ids:
		if buildings.has(String(id)):
			return true
	return false

func _city_hosts(city: Dictionary, category: String) -> bool:
	for building_id in city.get("buildings", []):
		var definition := AurexisDataBridge.get_by_id("buildings", String(building_id))
		var hosted: Array = definition.get("hostsCategories", [])
		if hosted.has(category):
			return true
	return false

func _building_count(city: Dictionary, def_id: String) -> int:
	var count := 0
	for building_id in city.get("buildings", []):
		if String(building_id) == def_id:
			count += 1
	return count

func _queued_count(city_id: String, kind: String, def_id: String) -> int:
	var count := 0
	for entry in queue:
		if String(entry.get("cityId", "")) == city_id and String(entry.get("kind", "")) == kind and String(entry.get("defId", "")) == def_id:
			count += 1
	return count

func _remove_city_queue_id(city_id: String, order_id: int) -> void:
	var city: Dictionary = city_states.get(city_id, {})
	if city.is_empty():
		return
	var queue_ids: Array = city.get("queueIds", [])
	queue_ids.erase(order_id)
	city["queueIds"] = queue_ids
	city_states[city_id] = city

func _remove_order(order_id: int) -> void:
	for index in range(queue.size() - 1, -1, -1):
		if int(queue[index].get("id", 0)) == order_id:
			_remove_city_queue_id(String(queue[index].get("cityId", "")), order_id)
			queue.remove_at(index)
			return

func transfer_city(city_id: String, new_owner_id: String) -> bool:
	var city: Dictionary = city_states.get(city_id, {})
	if city.is_empty() or economy == null or economy.get_state(new_owner_id) == null:
		return false
	city["ownerId"] = new_owner_id
	city_states[city_id] = city
	return true

func snapshot() -> Dictionary:
	return {
		"cities": city_states.duplicate(true),
		"queue": queue.duplicate(true),
		"units": spawned_units.duplicate(true),
		"nextOrderId": next_order_id,
		"nextUnitId": next_unit_id,
	}

func restore_snapshot(data: Dictionary) -> void:
	var restored_cities: Variant = data.get("cities", {})
	city_states = restored_cities.duplicate(true) if restored_cities is Dictionary else {}
	queue.clear()
	for entry in _as_array(data.get("queue", [])):
		if entry is Dictionary:
			queue.append(entry.duplicate(true))
	spawned_units.clear()
	for unit in _as_array(data.get("units", [])):
		if unit is Dictionary:
			spawned_units.append(unit.duplicate(true))
	next_order_id = maxi(1, int(data.get("nextOrderId", next_order_id)))
	next_unit_id = maxi(1, int(data.get("nextUnitId", next_unit_id)))
