extends Node

const DATA_FILES := [
	"config", "countries", "cities", "regions", "units", "buildings", "weapons", "sensors", "resources", "techs", "terrain"
]

var cache: Dictionary = {}
var last_load_report: Dictionary = {}

func load_all() -> Dictionary:
	cache.clear()
	last_load_report = {"loaded": [], "missing": []}
	for key in DATA_FILES:
		var value := load_json(key)
		if value == null:
			last_load_report.missing.append(key)
		else:
			cache[key] = value
			last_load_report.loaded.append(key)
	return cache

func load_json(name: String) -> Variant:
	var candidates := [
		"res://data/%s.json" % name,
		"res://../data/%s.json" % name,
		"user://aurexis_data/%s.json" % name,
	]
	for path in candidates:
		if FileAccess.file_exists(path):
			var text := FileAccess.get_file_as_string(path)
			var parsed := JSON.parse_string(text)
			if parsed != null:
				return parsed
	return null

func get_table(name: String) -> Variant:
	if cache.is_empty():
		load_all()
	return cache.get(name)

func report() -> Dictionary:
	return last_load_report.duplicate(true)
