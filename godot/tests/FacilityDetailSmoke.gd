extends SceneTree

const FacilityLayer = preload("res://scripts/world/StrategicFacilityLayer.gd")

func _init() -> void:
	var bridge_script: Script = load("res://scripts/data/AurexisDataBridge.gd") as Script
	var bridge: Node = bridge_script.new()
	var data: Dictionary = bridge.load_all(true)
	var cities: Array = _as_array(data.get("cities", []))
	var buildings: Array = _as_array(data.get("buildings", []))
	var first := FacilityLayer.new(); get_root().add_child(first)
	var report: Dictionary = first.build(cities, buildings, "high")
	_assert(int(report.get("facilities", 0)) >= 100, "real city data should generate substantial 3D facilities")
	_assert(int(report.get("weapon_sites", 0)) > 0, "armed facilities must create weapon sites")
	_assert(int(report.get("archetypes", 0)) >= 7, "facility catalogue should produce distinct visual archetypes")
	_assert(int(report.get("draw_calls", 99)) <= int(report.get("facilities", 0)), "facility batches must be grouped instead of one node per placement")
	_assert(int(report.get("blender_assets", 0)) >= 12, "facility layer must load model-specific Blender GLB assets")
	_assert(int(report.get("lod", -1)) == 0, "high quality should use facility LOD0")
	var second := FacilityLayer.new(); get_root().add_child(second)
	var repeated: Dictionary = second.build(cities, buildings, "high")
	_assert(report.get("facilities") == repeated.get("facilities"), "facility generation must be deterministic")
	var low := FacilityLayer.new(); get_root().add_child(low)
	var low_report: Dictionary = low.build(cities, buildings, "low")
	_assert(int(low_report.get("facilities", 0)) < int(report.get("facilities", 0)), "low quality must reduce facility geometry")
	_assert(int(low_report.get("lod", -1)) == 2, "low quality should use facility LOD2")
	_assert(int(low_report.get("blender_assets", 0)) > 0, "low quality must still use Blender facility assets")
	print("AUREXIS_FACILITY_DETAIL_SMOKE_OK ", report)
	quit(0)

func _as_array(value: Variant) -> Array:
	if value is Array: return value
	if value is Dictionary and value.has("items") and value["items"] is Array: return value["items"]
	return []

func _assert(condition: bool, message: String) -> void:
	if condition: return
	push_error(message)
	quit(1)
