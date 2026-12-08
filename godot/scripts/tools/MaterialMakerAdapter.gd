extends RefCounted

func tool_id() -> String:
	return "MaterialMaker"

func is_available() -> bool:
	return DirAccess.dir_exists_absolute("res://art/material_maker")

func mode() -> String:
	return "offline procedural texture source"

func notes() -> String:
	return "Material Maker exports terrain, facility and unit material maps into godot/art/material_maker. The game loads those exports, not sample assets from the tool."

func mount(root: Node) -> void:
	var library := Node.new()
	library.name = "MaterialMakerTextureLibrary"
	root.add_child(library)
