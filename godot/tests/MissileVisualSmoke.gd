extends SceneTree
# Requires Blender-generated missile and launcher GLBs and real LOD switching.

func _initialize() -> void:
	var layer: Node3D = load("res://scripts/world/StrategicMissileLayer.gd").new()
	root.add_child(layer)
	var missiles: Array[Dictionary] = [
		{"id":"df21","lat":39.0,"lon":116.0,"altitude":20.0},
		{"id":"tomahawk","lat":38.0,"lon":-77.0,"altitude":24.0},
	]
	var launchers: Array[Dictionary] = [
		{"id":"himars","lat":38.5,"lon":-77.2},
		{"id":"shaheen3tel","lat":33.7,"lon":73.0},
	]
	layer.setup(missiles, launchers, "high")
	await process_frame
	var report: Dictionary = layer.last_report
	if int(report.get("assets",0)) < 4 or int(report.get("lod",-1)) != 0 or int(report.get("drawCalls",0)) != 4:
		_fail("High quality missile assets missing: %s" % report); return
	layer.apply_quality("low")
	if int(layer.last_report.get("lod",-1)) != 2 or int(layer.last_report.get("assets",0)) < 8:
		_fail("Low quality missile LOD2 assets missing: %s" % layer.last_report); return
	print("AUREXIS_MISSILE_VISUAL_SMOKE=",JSON.stringify(layer.last_report))
	print("AUREXIS_MISSILE_VISUAL_SMOKE_OK")
	quit(0)

func _fail(message:String)->void:
	push_error(message); quit(1)
