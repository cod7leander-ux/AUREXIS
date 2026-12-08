extends Node
# Deterministic strategic combat for the Godot migration.
#
# Combat is resolved from the real weapon, unit and terrain catalogues so the
# Godot client produces the same outcomes as the shipped TypeScript build and
# every result is reproducible inside headless CI and inside a save file. The
# service only mutates the live unit dictionaries owned by AurexisProduction;
# it never edits the immutable data tables.
#
# Targeting rules, kept identical to the design:
#   * a weapon can only engage a target whose domain is in weapon.targets
#     (land/air/sea), mapped from the unit category
#   * the shooter must be within the weapon range (and above any minRangeKm)
#   * only hostile owners are engaged; neutral and own units are skipped
#   * damage = weapon.damage * salvo * accuracy * stance, reduced by armor and
#     by the target terrain cover, then clamped so a single exchange cannot heal
#   * air defense weapons gain their antiAirMultiplier against air targets

signal shot_fired(shooter_id: int, target_id: int, weapon_id: String, damage: float)
signal unit_destroyed(unit_id: int, owner_id: String, killer_owner_id: String)
signal engagement_resolved(summary: Dictionary)

const KM_PER_LATITUDE_DEGREE := 111.0

var production: Node = null
var diplomacy: Callable = Callable()

func bootstrap(production_service: Node, hostility_resolver: Callable = Callable()) -> void:
	production = production_service
	diplomacy = hostility_resolver

func are_hostile(owner_a: String, owner_b: String) -> bool:
	if owner_a.is_empty() or owner_b.is_empty() or owner_a == owner_b:
		return false
	if diplomacy.is_valid():
		return bool(diplomacy.call(owner_a, owner_b))
	# Without a diplomacy table every different owner is treated as hostile so the
	# combat layer is still exercised in isolation and in tests.
	return true

func resolve_hour(_hour_index: int) -> Dictionary:
	if production == null:
		return {"shots": 0, "kills": 0}
	var units: Array = production.spawned_units
	var shots := 0
	var kills := 0
	var destroyed: Array[int] = []
	for shooter in units:
		if not shooter is Dictionary or float(shooter.get("hp", 0.0)) <= 0.0:
			continue
		var target := _acquire_target(shooter, units)
		if target.is_empty():
			continue
		var result := _exchange(shooter, target)
		shots += int(result.get("shots", 0))
		if float(target.get("hp", 0.0)) <= 0.0 and not destroyed.has(int(target.get("id", 0))):
			destroyed.append(int(target.get("id", 0)))
			kills += 1
			emit_signal("unit_destroyed", int(target.get("id", 0)), String(target.get("ownerId", "")), String(shooter.get("ownerId", "")))
	if not destroyed.is_empty():
		_remove_destroyed(destroyed)
	var summary := {"shots": shots, "kills": kills, "survivors": production.spawned_units.size()}
	emit_signal("engagement_resolved", summary)
	return summary

func _acquire_target(shooter: Dictionary, units: Array) -> Dictionary:
	var shooter_owner := String(shooter.get("ownerId", ""))
	var definition := AurexisDataBridge.get_by_id("units", String(shooter.get("defId", "")))
	var weapons: Array = definition.get("weaponIds", [])
	if weapons.is_empty():
		return {}
	var best: Dictionary = {}
	var best_distance := INF
	for candidate in units:
		if not candidate is Dictionary or candidate == shooter:
			continue
		if float(candidate.get("hp", 0.0)) <= 0.0:
			continue
		if not are_hostile(shooter_owner, String(candidate.get("ownerId", ""))):
			continue
		var target_domain := _domain_of(candidate)
		if not _can_engage_domain(weapons, target_domain):
			continue
		var distance := _distance_km(shooter, candidate)
		if distance >= best_distance:
			continue
		if not _within_any_weapon(weapons, target_domain, distance):
			continue
		best = candidate
		best_distance = distance
	return best

func _exchange(shooter: Dictionary, target: Dictionary) -> Dictionary:
	var definition := AurexisDataBridge.get_by_id("units", String(shooter.get("defId", "")))
	var target_domain := _domain_of(target)
	var distance := _distance_km(shooter, target)
	var armor := float(AurexisDataBridge.get_by_id("units", String(target.get("defId", ""))).get("armor", 0.0))
	var cover := _terrain_cover(target)
	var shots := 0
	var total_damage := 0.0
	for weapon_id in definition.get("weaponIds", []):
		var weapon := AurexisDataBridge.get_by_id("weapons", String(weapon_id))
		if weapon.is_empty():
			continue
		if not _weapon_targets(weapon, target_domain):
			continue
		var range_km := float(weapon.get("rangeKm", 0.0))
		var min_range := float(weapon.get("minRangeKm", 0.0))
		if distance > range_km or distance < min_range:
			continue
		var salvo := maxf(1.0, float(weapon.get("salvo", 1.0)))
		var accuracy := clampf(float(weapon.get("accuracy", 0.5)), 0.05, 1.0)
		var base := float(weapon.get("damage", 0.0)) * salvo * accuracy
		if target_domain == "air" and bool(weapon.get("interceptsAir", false)):
			base *= float(weapon.get("antiAirMultiplier", 1.0))
		var penetration := float(weapon.get("penetration", 0.0))
		var armor_factor := clampf(penetration / maxf(penetration + armor, 1.0), 0.1, 1.0)
		var applied := maxf(0.0, base * armor_factor * (1.0 - cover))
		total_damage += applied
		shots += 1
		emit_signal("shot_fired", int(shooter.get("id", 0)), int(target.get("id", 0)), String(weapon_id), applied)
	if total_damage > 0.0:
		target["hp"] = maxf(0.0, float(target.get("hp", 0.0)) - total_damage)
	return {"shots": shots, "damage": total_damage}

func _within_any_weapon(weapons: Array, target_domain: String, distance: float) -> bool:
	for weapon_id in weapons:
		var weapon := AurexisDataBridge.get_by_id("weapons", String(weapon_id))
		if weapon.is_empty() or not _weapon_targets(weapon, target_domain):
			continue
		if distance <= float(weapon.get("rangeKm", 0.0)) and distance >= float(weapon.get("minRangeKm", 0.0)):
			return true
	return false

func _can_engage_domain(weapons: Array, target_domain: String) -> bool:
	for weapon_id in weapons:
		var weapon := AurexisDataBridge.get_by_id("weapons", String(weapon_id))
		if not weapon.is_empty() and _weapon_targets(weapon, target_domain):
			return true
	return false

func _weapon_targets(weapon: Dictionary, target_domain: String) -> bool:
	var targets: Array = weapon.get("targets", [])
	return targets.has(target_domain)

func _domain_of(unit: Dictionary) -> String:
	var definition := AurexisDataBridge.get_by_id("units", String(unit.get("defId", "")))
	var domain := String(definition.get("domain", ""))
	if domain == "land":
		return "land"
	if domain == "air":
		return "air"
	if domain == "sea":
		return "sea"
	match String(definition.get("category", "")):
		"air", "airDefense":
			return "air" if String(definition.get("category", "")) == "air" else "land"
		"naval":
			return "sea"
		_:
			return "land"

func _terrain_cover(unit: Dictionary) -> float:
	var world: Variant = AurexisDataBridge.get_table("world")
	if not world is Dictionary:
		return 0.0
	var terrain_id := _terrain_at(float(unit.get("lat", 0.0)), float(unit.get("lon", 0.0)))
	var terrain := AurexisDataBridge.get_by_id("terrain", terrain_id)
	return clampf(float(terrain.get("cover", 0.0)), 0.0, 0.8)

func _terrain_at(lat: float, lon: float) -> String:
	var world: Variant = AurexisDataBridge.get_table("world")
	if not world is Dictionary:
		return "ocean"
	var cols := int(world.get("cols", 240))
	var rows := int(world.get("rows", 120))
	var terrain_rows: Variant = world.get("terrain", [])
	var legend: Dictionary = world.get("legend", {})
	if cols <= 0 or rows <= 0 or not terrain_rows is Array or terrain_rows.is_empty():
		return "ocean"
	var wrapped_lon := fposmod(lon + 180.0, 360.0) - 180.0
	var col := clampi(int(floor((wrapped_lon + 180.0) / 360.0 * cols)), 0, cols - 1)
	var row := clampi(int(floor((90.0 - clampf(lat, -90.0, 90.0)) / 180.0 * rows)), 0, rows - 1)
	if row >= terrain_rows.size():
		return "ocean"
	var row_text := String(terrain_rows[row])
	if col >= row_text.length():
		return "ocean"
	return String(legend.get(row_text.substr(col, 1), "ocean"))

func _distance_km(a: Dictionary, b: Dictionary) -> float:
	var lat_a := float(a.get("lat", 0.0))
	var lon_a := float(a.get("lon", 0.0))
	var lat_b := float(b.get("lat", 0.0))
	var lon_b := float(b.get("lon", 0.0))
	var mean_lat := deg_to_rad((lat_a + lat_b) * 0.5)
	var lat_km := (lat_b - lat_a) * KM_PER_LATITUDE_DEGREE
	var lon_delta := fposmod(lon_b - lon_a + 540.0, 360.0) - 180.0
	var lon_km := lon_delta * KM_PER_LATITUDE_DEGREE * maxf(0.08, cos(mean_lat))
	return sqrt(lat_km * lat_km + lon_km * lon_km)

func _remove_destroyed(ids: Array[int]) -> void:
	for index in range(production.spawned_units.size() - 1, -1, -1):
		var unit: Variant = production.spawned_units[index]
		if unit is Dictionary and ids.has(int(unit.get("id", 0))):
			production.spawned_units.remove_at(index)
