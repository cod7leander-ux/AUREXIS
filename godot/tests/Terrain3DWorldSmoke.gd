extends SceneTree

const TerrainAdapterScript = preload("res://scripts/tools/Terrain3DAdapter.gd")
const DataBridgeScript = preload("res://scripts/data/AurexisDataBridge.gd")

func _initialize() -> void:
	var bridge: Node = DataBridgeScript.new()
	var data: Dictionary = bridge.load_all(true)
	var world: Dictionary = data.get("world", {})
	if world.is_empty():
		_fail("world data did not load")
		return
	var adapter: RefCounted = TerrainAdapterScript.new()
	var report: Dictionary = adapter._build_map_images(world, 128)
	var height_map: Image = report.get("height_map")
	var color_map: Image = report.get("color_map")
	var control_map: Image = report.get("control_map")
	if height_map == null or color_map == null or control_map == null:
		_fail("terrain builder did not return all maps")
		return
	if height_map.get_format() != Image.FORMAT_RF:
		_fail("height map must be FORMAT_RF")
		return
	if color_map.get_format() != Image.FORMAT_RGBA8:
		_fail("color map must be FORMAT_RGBA8")
		return
	if control_map.get_format() != Image.FORMAT_RF:
		_fail("control map must be FORMAT_RF")
		return
	if int(report.get("region_size", 0)) != 128:
		_fail("report must preserve the requested region size")
		return
	if float(report.get("min_height", 0.0)) >= -10.0:
		_fail("ocean floor should be below sea level, got %f" % float(report.get("min_height", 0.0)))
		return
	if float(report.get("max_height", 0.0)) <= 40.0:
		_fail("mountains should rise above 40m, got %f" % float(report.get("max_height", 0.0)))
		return
	var counts: Dictionary = report.get("terrain_counts", {})
	for terrain_id in ["ocean", "coast", "plains", "forest", "desert", "mountain", "tundra", "swamp", "urban"]:
		if int(counts.get(terrain_id, 0)) <= 0:
			_fail("missing terrain pixels for %s" % terrain_id)
			return
	# Native class availability is tested separately. Here we verify that the
	# adapter always produces a visible scene node and attaches the world report
	# when Terrain3D is present.
	var host := Node3D.new()
	adapter.mount(host)
	var native_node := host.get_node_or_null("Terrain3DWorld")
	var fallback_node := host.get_node_or_null("FallbackStrategicTerrain")
	if native_node == null and fallback_node == null:
		_fail("terrain adapter mounted neither native Terrain3D nor fallback mesh")
		return
	if native_node != null and not native_node.has_meta("aurexis_world_report"):
		_fail("native Terrain3D node did not receive the AUREXIS world report")
		return
	host.free()
	print("AUREXIS_TERRAIN3D_WORLD_SMOKE_OK min=%f max=%f native=%s" % [float(report.get("min_height", 0.0)), float(report.get("max_height", 0.0)), str(native_node != null)])
	quit(0)

func _fail(message: String) -> void:
	push_error(message)
	quit(1)
