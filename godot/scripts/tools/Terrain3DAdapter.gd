extends RefCounted

var terrain_node: Node = null

func tool_id() -> String:
	return "Terrain3D"

func is_available() -> bool:
	return ClassDB.class_exists("Terrain3D")

func mode() -> String:
	return "Terrain3D GDExtension" if is_available() else "fallback MeshInstance3D terrain until addon is fetched"

func notes() -> String:
	return "Uses Terrain3D when addons/terrain_3d is installed. Fallback draws a strategic plane so the project opens before binary addons are downloaded."

func mount(root: Node) -> void:
	if is_available():
		var terrain_object: Object = ClassDB.instantiate("Terrain3D")
		if terrain_object is Node:
			terrain_node = terrain_object as Node
			terrain_node.name = "Terrain3DWorld"
			root.add_child(terrain_node)
			return
	var mesh := PlaneMesh.new()
	mesh.size = Vector2(2600, 1500)
	mesh.subdivide_width = 96
	mesh.subdivide_depth = 56
	var instance := MeshInstance3D.new()
	instance.name = "FallbackStrategicTerrain"
	instance.mesh = mesh
	var mat := StandardMaterial3D.new()
	mat.albedo_color = Color(0.055, 0.13, 0.12)
	mat.roughness = 0.95
	instance.material_override = mat
	root.add_child(instance)
