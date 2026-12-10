extends SceneTree
# Headless contract for Blender assets, model-specific LODs and Jolt proxies.

func _initialize() -> void:
	var bridge: Node = load("res://scripts/data/AurexisDataBridge.gd").new()
	bridge.name = "AurexisDataBridge"
	root.add_child(bridge)
	bridge.load_all(true)
	var production := Node.new()
	production.set_script(load("res://scripts/sim/AurexisProduction.gd"))
	root.add_child(production)
	var sample_units: Array[Dictionary] = [
		{"id": 1, "defId": "unit.infantry", "ownerId": "country.usa", "lat": 38.9, "lon": -77.0, "hp": 100.0},
		{"id": 2, "defId": "unit.mbt", "ownerId": "country.usa", "lat": 39.0, "lon": -77.1, "hp": 500.0},
		{"id": 3, "defId": "unit.fighter.f22", "ownerId": "country.usa", "lat": 39.1, "lon": -77.2, "hp": 100.0},
		{"id": 4, "defId": "unit.fighter.su57", "ownerId": "country.russia", "lat": 55.7, "lon": 37.6, "hp": 100.0},
		{"id": 5, "defId": "unit.destroyer", "ownerId": "country.usa", "lat": 36.0, "lon": -74.0, "hp": 900.0},
		{"id": 6, "defId": "unit.sam_lr", "ownerId": "country.usa", "lat": 38.8, "lon": -76.9, "hp": 260.0},
	]
	production.spawned_units = sample_units
	var layer: Node3D = load("res://scripts/world/StrategicUnitLayer.gd").new()
	root.add_child(layer)
	layer.setup(production, "high")
	await process_frame
	var report: Dictionary = layer.last_report
	if int(report.get("visuals", 0)) != 6:
		_fail("Unit layer did not render all live units: %s" % report); return
	if int(report.get("drawCalls", 0)) > 7:
		_fail("Unit layer exceeded expected model batches: %s" % report); return
	if int(report.get("collisionProxies", 0)) != 6:
		_fail("Jolt collision proxies missing: %s" % report); return
	if not bool(report.get("joltBackend", false)):
		_fail("Unit collision layer is not running on Jolt"); return
	if int(report.get("fighterAssets", 0)) < 2 or int(report.get("forceAssets", 0)) < 4 or int(report.get("lod", -1)) != 0:
		_fail("High quality did not load model-specific fighter/force LOD0 assets: %s" % report); return
	var air_position: Vector3 = layer.world_position(production.spawned_units[2], bridge.get_by_id("units", "unit.fighter.f22"))
	var land_position: Vector3 = layer.world_position(production.spawned_units[0], bridge.get_by_id("units", "unit.infantry"))
	if air_position.y <= land_position.y:
		_fail("Air unit was not elevated above land unit"); return
	layer.apply_quality("low")
	if int(layer.last_report.get("collisionProxies", 0)) > int(layer.COLLISION_LIMITS["low"]):
		_fail("Low quality collision budget was ignored"); return
	if int(layer.last_report.get("lod", -1)) != 2 or int(layer.last_report.get("fighterAssets", 0)) < 4 or int(layer.last_report.get("forceAssets", 0)) < 8:
		_fail("Low quality did not switch fighter and force models to Blender LOD2: %s" % layer.last_report); return
	print("AUREXIS_UNIT_VISUAL_SMOKE=", JSON.stringify(layer.last_report))
	print("AUREXIS_UNIT_VISUAL_SMOKE_OK")
	quit(0)

func _fail(message: String) -> void:
	push_error(message)
	quit(1)
