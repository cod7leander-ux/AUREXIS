extends RefCounted

func tool_id() -> String:
	return "TerraForge3D"

func is_available() -> bool:
	return FileAccess.file_exists("res://art/terraforge/world_heightmap.png") or FileAccess.file_exists("res://art/terraforge/world_heightmap.exr")

func mode() -> String:
	return "offline world heightmap source"

func notes() -> String:
	return "TerraForge3D exports macro heightmaps and biome masks that feed Terrain3D. The fallback terrain remains flat until exports are provided."

func mount(root: Node) -> void:
	var node := Node3D.new()
	node.name = "TerraForgeHeightmapSource"
	root.add_child(node)
