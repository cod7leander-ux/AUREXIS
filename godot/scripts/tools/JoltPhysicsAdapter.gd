extends RefCounted

func tool_id() -> String:
	return "JoltPhysics"

func is_available() -> bool:
	return String(ProjectSettings.get_setting("physics/3d/physics_engine", "")) == "Jolt Physics"

func mode() -> String:
	return "Godot 4 built-in Jolt Physics backend"

func notes() -> String:
	return "Project setting physics/3d/physics_engine is set to Jolt Physics. Strategic prototypes use rigid bodies only for 3D map interaction, projectile impacts and future vehicle collision."

func mount(root: Node) -> void:
	var body := StaticBody3D.new()
	body.name = "JoltWorldBoundary"
	var shape := CollisionShape3D.new()
	var plane := WorldBoundaryShape3D.new()
	shape.shape = plane
	body.add_child(shape)
	root.add_child(body)
