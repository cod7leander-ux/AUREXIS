extends Node
# Deterministic strategic movement shared by player and AI.
#
# The service owns move orders but updates the live unit dictionaries created by
# AurexisProduction. Ground and naval destinations are checked against the real
# world terrain table. NavigationServer3D/Recast can supply a baked path when a
# navigation map is available; the deterministic great-circle fallback keeps
# headless simulation and saves fully reproducible.

signal movement_ordered(order: Dictionary)
signal movement_progress(unit: Dictionary, order: Dictionary)
signal movement_completed(unit: Dictionary, order: Dictionary)
signal movement_rejected(unit_id: int, reason: String)

const KM_PER_LATITUDE_DEGREE := 111.0
const MAP_COLS_FALLBACK := 240
const MAP_ROWS_FALLBACK := 120

var production: Node = null
var orders: Dictionary = {}
var next_order_id: int = 1
var navigation_map: RID = RID()

func bootstrap(production_service: Node, nav_map: RID = RID()) -> void:
	production = production_service
	navigation_map = nav_map
	orders.clear()
	next_order_id = 1

func order_move(owner_id: String, unit_id: int, target_lat: float, target_lon: float) -> Dictionary:
	var unit := _find_unit(unit_id)
	if unit.is_empty():
		return _reject(unit_id, "unknown_unit")
	if String(unit.get("ownerId", "")) != owner_id:
		return _reject(unit_id, "not_owner")
	var definition := AurexisDataBridge.get_by_id("units", String(unit.get("defId", "")))
	if definition.is_empty():
		return _reject(unit_id, "unknown_definition")
	target_lat = clampf(target_lat, -89.9, 89.9)
	target_lon = _wrap_longitude(target_lon)
	var domain := String(definition.get("domain", "land"))
	if not _destination_passable(domain, target_lat, target_lon):
		return _reject(unit_id, "impassable_destination")
	var waypoints := _build_route(unit, target_lat, target_lon)
	var order: Dictionary = {
		"id": next_order_id,
		"unitId": unit_id,
		"ownerId": owner_id,
		"targetLat": target_lat,
		"targetLon": target_lon,
		"waypoints": waypoints,
		"waypointIndex": 0,
		"routeMode": "recast" if _navigation_available() else "deterministic",
	}
	next_order_id += 1
	orders[unit_id] = order
	unit["status"] = "moving"
	unit["moveOrderId"] = int(order["id"])
	emit_signal("movement_ordered", order.duplicate(true))
	return {"ok": true, "order": order.duplicate(true)}

func cancel(unit_id: int, owner_id: String = "") -> bool:
	var unit := _find_unit(unit_id)
	if unit.is_empty() or (not owner_id.is_empty() and String(unit.get("ownerId", "")) != owner_id):
		return false
	if not orders.erase(unit_id):
		return false
	unit["status"] = "idle"
	unit.erase("moveOrderId")
	return true

func process_hour(_hour_index: int) -> void:
	if production == null:
		return
	var completed: Array[int] = []
	for unit_id_value in orders.keys():
		var unit_id := int(unit_id_value)
		var unit := _find_unit(unit_id)
		if unit.is_empty() or float(unit.get("hp", 0.0)) <= 0.0:
			completed.append(unit_id)
			continue
		var definition := AurexisDataBridge.get_by_id("units", String(unit.get("defId", "")))
		var order: Dictionary = orders[unit_id]
		var distance_budget := maxf(0.1, float(definition.get("speedKmh", 1.0)))
		var waypoints: Array = order.get("waypoints", [])
		var waypoint_index := int(order.get("waypointIndex", 0))
		while distance_budget > 0.0001 and waypoint_index < waypoints.size():
			var target: Dictionary = waypoints[waypoint_index]
			var current_lat := float(unit.get("lat", 0.0))
			var current_lon := float(unit.get("lon", 0.0))
			var target_lat := float(target.get("lat", current_lat))
			var target_lon := float(target.get("lon", current_lon))
			var distance := _distance_km(current_lat, current_lon, target_lat, target_lon)
			if distance <= distance_budget + 0.001:
				unit["lat"] = target_lat
				unit["lon"] = target_lon
				distance_budget -= distance
				waypoint_index += 1
			else:
				var ratio := distance_budget / maxf(distance, 0.001)
				unit["lat"] = lerpf(current_lat, target_lat, ratio)
				unit["lon"] = _interpolate_longitude(current_lon, target_lon, ratio)
				distance_budget = 0.0
		order["waypointIndex"] = waypoint_index
		orders[unit_id] = order
		if waypoint_index >= waypoints.size():
			unit["status"] = "idle"
			unit.erase("moveOrderId")
			completed.append(unit_id)
			emit_signal("movement_completed", unit.duplicate(true), order.duplicate(true))
		else:
			emit_signal("movement_progress", unit.duplicate(true), order.duplicate(true))
	for unit_id in completed:
		orders.erase(unit_id)

func _build_route(unit: Dictionary, target_lat: float, target_lon: float) -> Array[Dictionary]:
	# Strategic positions are converted to the same coordinates used by the map.
	# A baked NavigationServer map can refine this route later without changing
	# the simulation contract or serialized order format. Godot 4.7 does not expose
	# the old map_get_active helper, so availability is simply the presence of a
	# valid RID; CI uses the deterministic path because it passes no navigation RID.
	if _navigation_available():
		var start := Vector3(float(unit.get("lon", 0.0)) * 6.0, 8.0, -float(unit.get("lat", 0.0)) * 6.0)
		var finish := Vector3(target_lon * 6.0, 8.0, -target_lat * 6.0)
		var points := NavigationServer3D.map_get_path(navigation_map, start, finish, true)
		if points.size() > 1:
			var result: Array[Dictionary] = []
			for index in range(1, points.size()):
				result.append({"lat": -points[index].z / 6.0, "lon": points[index].x / 6.0})
			return result
	return [{"lat": target_lat, "lon": target_lon}]

func _navigation_available() -> bool:
	return navigation_map.is_valid()

func _destination_passable(domain: String, lat: float, lon: float) -> bool:
	if domain == "air":
		return true
	var terrain_id := _terrain_at(lat, lon)
	var terrain := AurexisDataBridge.get_by_id("terrain", terrain_id)
	if terrain.is_empty():
		return false
	if domain == "sea":
		return bool(terrain.get("passableSea", false))
	return bool(terrain.get("passableLand", false))

func _terrain_at(lat: float, lon: float) -> String:
	var world: Variant = AurexisDataBridge.get_table("world")
	if not world is Dictionary:
		return "ocean"
	var cols := int(world.get("cols", MAP_COLS_FALLBACK))
	var rows := int(world.get("rows", MAP_ROWS_FALLBACK))
	var terrain_rows: Variant = world.get("terrain", [])
	var legend: Dictionary = world.get("legend", {})
	if cols <= 0 or rows <= 0 or not terrain_rows is Array or terrain_rows.is_empty():
		return "ocean"
	var col := clampi(int(floor((_wrap_longitude(lon) + 180.0) / 360.0 * cols)), 0, cols - 1)
	var row := clampi(int(floor((90.0 - clampf(lat, -90.0, 90.0)) / 180.0 * rows)), 0, rows - 1)
	if row >= terrain_rows.size():
		return "ocean"
	var row_text := String(terrain_rows[row])
	if col >= row_text.length():
		return "ocean"
	return String(legend.get(row_text.substr(col, 1), "ocean"))

func _find_unit(unit_id: int) -> Dictionary:
	if production == null:
		return {}
	for unit in production.spawned_units:
		if unit is Dictionary and int(unit.get("id", 0)) == unit_id:
			return unit
	return {}

func _distance_km(lat_a: float, lon_a: float, lat_b: float, lon_b: float) -> float:
	var mean_lat := deg_to_rad((lat_a + lat_b) * 0.5)
	var lat_km := (lat_b - lat_a) * KM_PER_LATITUDE_DEGREE
	var lon_delta := _shortest_longitude_delta(lon_a, lon_b)
	var lon_km := lon_delta * KM_PER_LATITUDE_DEGREE * maxf(0.08, cos(mean_lat))
	return sqrt(lat_km * lat_km + lon_km * lon_km)

func _interpolate_longitude(from_lon: float, to_lon: float, ratio: float) -> float:
	return _wrap_longitude(from_lon + _shortest_longitude_delta(from_lon, to_lon) * ratio)

func _shortest_longitude_delta(from_lon: float, to_lon: float) -> float:
	return fposmod(to_lon - from_lon + 540.0, 360.0) - 180.0

func _wrap_longitude(value: float) -> float:
	return fposmod(value + 180.0, 360.0) - 180.0

func _reject(unit_id: int, reason: String) -> Dictionary:
	emit_signal("movement_rejected", unit_id, reason)
	return {"ok": false, "reason": reason}

func snapshot() -> Dictionary:
	return {"orders": orders.duplicate(true), "nextOrderId": next_order_id}

func restore(data: Dictionary) -> void:
	orders.clear()
	for key in Dictionary(data.get("orders", {})).keys():
		orders[int(key)] = Dictionary(data["orders"][key]).duplicate(true)
	next_order_id = maxi(1, int(data.get("nextOrderId", 1)))
