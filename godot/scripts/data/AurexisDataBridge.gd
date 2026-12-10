extends Node

const TABLE_PATHS := {
	"config": "config.json",
	"countries": "countries.json",
	"cities": "cities.json",
	"regions": "regions.json",
	"units": "units.json",
	"buildings": "buildings.json",
	"assets": "assets.json",
	"weapons": "weapons.json",
	"sensors": "sensors.json",
	"resources": "resources.json",
	"techs": "techs.json",
	"terrain": "terrain.json",
	"world": "map/world.json",
	"roads": "map/roads.json",
	"missiles": "missiles/catalog.json",
}

var cache: Dictionary = {}
var indexes: Dictionary = {}
var last_load_report: Dictionary = {}

func load_all(force_reload: bool = false) -> Dictionary:
	if not force_reload and not cache.is_empty():
		return cache
	cache.clear()
	indexes.clear()
	last_load_report = {"loaded": [], "missing": [], "errors": [], "counts": {}}
	for key in TABLE_PATHS:
		var relative_path: String = String(TABLE_PATHS[key])
		var value: Variant = _load_json_path(relative_path)
		if value == null:
			last_load_report["missing"].append(key)
		else:
			cache[key] = value
			last_load_report["loaded"].append(key)
	_load_facility_extensions()
	_build_indexes()
	last_load_report["counts"] = _table_counts()
	return cache

func _load_facility_extensions() -> void:
	var facility_buildings: Variant = _load_json_path("facilities/buildings.json")
	if facility_buildings != null:
		cache["buildings"] = _merge_by_id(_as_array(cache.get("buildings", [])), _as_array(facility_buildings))
		last_load_report["loaded"].append("facility_buildings")
	var facility_assets: Variant = _load_json_path("facilities/assets.json")
	if facility_assets != null:
		cache["assets"] = _merge_by_id(_as_array(cache.get("assets", [])), _as_array(facility_assets))
		last_load_report["loaded"].append("facility_assets")

func _load_json_path(relative_path: String) -> Variant:
	var project_root := ProjectSettings.globalize_path("res://")
	var candidates := [
		"res://data/generated/%s" % relative_path,
		"res://data/%s" % relative_path,
		project_root.path_join("../data").path_join(relative_path).simplify_path(),
		"user://aurexis_data/%s" % relative_path,
	]
	for path in candidates:
		if not FileAccess.file_exists(path):
			continue
		var text := FileAccess.get_file_as_string(path)
		var parser := JSON.new()
		var error := parser.parse(text)
		if error == OK:
			return parser.data
		last_load_report["errors"].append("%s:%s" % [relative_path, parser.get_error_message()])
	return null

func _as_array(value: Variant) -> Array:
	if value is Array:
		return value
	if value is Dictionary and value.has("items") and value["items"] is Array:
		return value["items"]
	return []

func _merge_by_id(base: Array, additions: Array) -> Array:
	var result := base.duplicate(true)
	var positions: Dictionary = {}
	for i in range(result.size()):
		if result[i] is Dictionary:
			positions[String(result[i].get("id", ""))] = i
	for item in additions:
		if not item is Dictionary:
			continue
		var id := String(item.get("id", ""))
		if id.is_empty():
			continue
		if positions.has(id):
			result[int(positions[id])] = item
		else:
			positions[id] = result.size()
			result.append(item)
	return result

func _build_indexes() -> void:
	for key in ["countries", "cities", "regions", "units", "buildings", "assets", "weapons", "sensors", "resources", "techs", "terrain"]:
		var table_index: Dictionary = {}
		for item in _as_array(cache.get(key, [])):
			if item is Dictionary:
				var id := String(item.get("id", ""))
				if not id.is_empty():
					table_index[id] = item
		indexes[key] = table_index

func _table_counts() -> Dictionary:
	var counts: Dictionary = {}
	for key in cache:
		var value: Variant = cache[key]
		if value is Array:
			counts[key] = value.size()
		elif value is Dictionary:
			if value.has("items") and value["items"] is Array:
				counts[key] = value["items"].size()
			else:
				for child_key in value.keys():
					var child: Variant = value[child_key]
					if child is Array:
						counts["%s_%s" % [key, String(child_key)]] = child.size()
	return counts

func get_table(name: String) -> Variant:
	if cache.is_empty():
		load_all()
	return cache.get(name)

func get_by_id(table: String, id: String) -> Dictionary:
	if cache.is_empty():
		load_all()
	return indexes.get(table, {}).get(id, {})

func playable_countries() -> Array:
	var result: Array = []
	for country in _as_array(get_table("countries")):
		if country is Dictionary and bool(country.get("playable", true)):
			result.append(country)
	return result

func validate_loaded() -> Dictionary:
	if cache.is_empty():
		load_all()
	var errors: Array[String] = []
	var warnings: Array[String] = []
	var countries := _as_array(cache.get("countries", []))
	var cities := _as_array(cache.get("cities", []))
	var units := _as_array(cache.get("units", []))
	var buildings := _as_array(cache.get("buildings", []))
	if countries.size() < 177:
		errors.append("expected at least 177 countries, found %d" % countries.size())
	if cities.is_empty():
		errors.append("city catalogue is empty")
	if units.is_empty():
		errors.append("unit catalogue is empty")
	if buildings.is_empty():
		errors.append("building catalogue is empty")
	var city_ids: Dictionary = indexes.get("cities", {})
	for country in countries:
		if not country is Dictionary:
			continue
		var capital_id := String(country.get("capitalCityId", ""))
		if capital_id.is_empty() or not city_ids.has(capital_id):
			errors.append("country %s has no valid capital" % String(country.get("id", "unknown")))
	var world: Variant = cache.get("world")
	if not world is Dictionary:
		errors.append("world map is missing")
	else:
		var rows := int(world.get("rows", 0))
		var cols := int(world.get("cols", 0))
		var terrain_rows: Variant = world.get("terrain", [])
		if not terrain_rows is Array or terrain_rows.size() != rows:
			errors.append("world terrain row count does not match metadata")
		elif rows > 0:
			for row in terrain_rows:
				if String(row).length() != cols:
					errors.append("world terrain contains a row with invalid width")
					break
	var missile_catalog: Variant = cache.get("missiles", {})
	if missile_catalog is Dictionary:
		var country_ids: Dictionary = indexes.get("countries", {})
		for key in ["missiles", "launchers"]:
			for entry in _as_array(missile_catalog.get(key, [])):
				if entry is Dictionary and not country_ids.has(String(entry.get("origin", ""))):
					errors.append("%s %s has invalid origin %s" % [key, String(entry.get("id", "unknown")), String(entry.get("origin", ""))])
	if not last_load_report.get("missing", []).is_empty():
		warnings.append("missing optional tables: %s" % ", ".join(last_load_report["missing"]))
	return {"ok": errors.is_empty(), "errors": errors, "warnings": warnings, "counts": _table_counts()}

func report() -> Dictionary:
	return last_load_report.duplicate(true)
