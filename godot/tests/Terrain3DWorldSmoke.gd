extends SceneTree

const TerrainAdapterScript = preload("res://scripts/tools/Terrain3DAdapter.gd")
const DataBridgeScript = preload("res://scripts/data/AurexisDataBridge.gd")

func _initialize() -> void:
	_run.call_deferred()

func _run() -> void:
	var bridge: Node = DataBridgeScript.new()
	var data: Dictionary = bridge.load_all(true)
	var world: Dictionary = data.get("world", {})
	if world.is_empty(): return _fail("world data did not load")
	var adapter: RefCounted = TerrainAdapterScript.new()
	var report: Dictionary = adapter._build_map_images(world, 128)
	var height_map: Image = report.get("height_map")
	var color_map: Image = report.get("color_map")
	var control_map: Image = report.get("control_map")
	if height_map == null or color_map == null or control_map == null: return _fail("terrain builder did not return all maps")
	if height_map.get_format() != Image.FORMAT_RF or control_map.get_format() != Image.FORMAT_RF: return _fail("height/control maps must be FORMAT_RF")
	if color_map.get_format() != Image.FORMAT_RGBA8: return _fail("color map must be FORMAT_RGBA8")
	if height_map.get_width() != 256 or height_map.get_height() != 128: return _fail("world maps must preserve the 2:1 projection")
	if color_map.get_size() != height_map.get_size() or control_map.get_size() != height_map.get_size(): return _fail("all terrain maps must share one projection")
	if absf(float(report.get("world_aspect", 0.0)) - 2.0) > 0.001: return _fail("world aspect report is not 2:1")
	if String(report.get("control_encoding", "")) != "terrain3d_u32_le": return _fail("control map is not raw Terrain3D uint32 data")
	if float(report.get("min_height", 0.0)) >= -10.0: return _fail("ocean floor should be below sea level")
	if float(report.get("max_height", 0.0)) <= 40.0: return _fail("mountains should rise above 40m")
	var counts: Dictionary = report.get("terrain_counts", {})
	for terrain_id in ["ocean", "coast", "plains", "forest", "desert", "mountain", "tundra", "swamp", "urban"]:
		if int(counts.get(terrain_id, 0)) <= 0: return _fail("missing terrain pixels for %s" % terrain_id)
	var control_bytes := control_map.get_data()
	if control_bytes.size() != control_map.get_width() * control_map.get_height() * 4: return _fail("invalid control byte count")
	var nonzero_high_byte := false
	for offset in range(3, control_bytes.size(), 4):
		if control_bytes[offset] != 0:
			nonzero_high_byte = true
			break
	if not nonzero_high_byte: return _fail("control texture ids lost their high bits")
	var host := Node3D.new()
	root.add_child(host)
	adapter.mount(host)
	# Terrain3DData is initialised after the native node enters the SceneTree.
	# Give the deferred importer two frames before asserting its report.
	await process_frame
	await process_frame
	var native_node := host.get_node_or_null("Terrain3DWorld")
	var fallback_node := host.get_node_or_null("FallbackStrategicTerrain")
	if native_node == null and fallback_node == null: return _fail("terrain adapter mounted neither native Terrain3D nor fallback mesh")
	var native_import := "fallback"
	if native_node != null:
		if not native_node.has_meta("aurexis_world_report"): return _fail("native Terrain3D node did not receive the world report")
		var native_report: Dictionary = native_node.get_meta("aurexis_world_report")
		native_import = String(native_report.get("native_import", "pending"))
		if native_import != "import_images": return _fail("native Terrain3D import did not complete: %s" % native_import)
	host.queue_free()
	print("AUREXIS_TERRAIN3D_WORLD_SMOKE_OK size=%dx%d native=%s import=%s" % [height_map.get_width(), height_map.get_height(), str(native_node != null), native_import])
	quit(0)

func _fail(message: String) -> void:
	push_error(message)
	quit(1)
