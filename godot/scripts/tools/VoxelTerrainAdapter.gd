extends RefCounted

func tool_id() -> String:
	return "godot_voxel"

func is_available() -> bool:
	return ClassDB.class_exists("VoxelTerrain") or ClassDB.class_exists("VoxelLodTerrain")

func mode() -> String:
	return "Voxel Tools terrain" if is_available() else "fallback strategic deformation layer"

func notes() -> String:
	return "Reserved for destructible fortifications, craters, tunnels and tactical terrain deformation. The global map remains Terrain3D height terrain."

func mount(root: Node) -> void:
	if is_available():
		var terrain_class := "VoxelLodTerrain" if ClassDB.class_exists("VoxelLodTerrain") else "VoxelTerrain"
		var voxel := ClassDB.instantiate(terrain_class)
		voxel.name = "VoxelOperationalLayer"
		root.add_child(voxel)
	else:
		var marker := Node3D.new()
		marker.name = "FallbackVoxelOperationalLayer"
		root.add_child(marker)
