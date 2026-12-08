extends RefCounted

func tool_id() -> String:
	return "meshoptimizer"

func is_available() -> bool:
	return true

func mode() -> String:
	return "Godot mesh import LOD + external gltfpack pipeline"

func notes() -> String:
	return "Godot uses meshoptimizer during mesh import and LOD generation. The external gltfpack step is tracked in godot/toolchain for mobile GLB optimization."

func mount(root: Node) -> void:
	var node := Node.new()
	node.name = "MeshoptimizerImportPipeline"
	root.add_child(node)
