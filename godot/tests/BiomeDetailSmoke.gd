extends SceneTree

const BiomeDetailLayer = preload("res://scripts/world/BiomeDetailLayer.gd")

func _init() -> void:
	var bridge_script: Script = load("res://scripts/data/AurexisDataBridge.gd") as Script
	var bridge: Node = bridge_script.new()
	var data: Dictionary = bridge.load_all(true)
	var world: Dictionary = data.get("world", {})
	var first := BiomeDetailLayer.new()
	get_root().add_child(first)
	var report_a: Dictionary = first.build(world, "high")
	_assert(int(report_a.get("total_instances", 0)) > 300, "biome dressing should create substantial 3D detail")
	_assert(int(report_a.get("draw_calls", 0)) <= 6, "biome dressing must stay inside mobile draw-call budget")
	var counts: Dictionary = report_a.get("counts", {})
	_assert(int(counts.get("forest", 0)) > 0, "forest must create visible trees")
	_assert(int(counts.get("desert", 0)) > 0, "desert must create visible outcrops")
	_assert(int(counts.get("urban", 0)) > 0, "urban terrain must create blocks")
	_assert(first.get_node_or_null("ForestCanopy") != null, "forest MultiMesh should be mounted")
	var second := BiomeDetailLayer.new()
	get_root().add_child(second)
	var report_b: Dictionary = second.build(world, "high")
	_assert(report_a.get("counts", {}) == report_b.get("counts", {}), "biome generation must be deterministic")
	var low := BiomeDetailLayer.new()
	get_root().add_child(low)
	var low_report: Dictionary = low.build(world, "low")
	_assert(int(low_report.get("total_instances", 0)) < int(report_a.get("total_instances", 0)), "low tier must reduce geometry")
	print("AUREXIS_BIOME_DETAIL_SMOKE_OK ", report_a)
	quit(0)

func _assert(condition: bool, message: String) -> void:
	if condition: return
	push_error(message)
	quit(1)
