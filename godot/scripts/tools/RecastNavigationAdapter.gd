extends RefCounted

func tool_id() -> String:
	return "RecastNavigation"

func is_available() -> bool:
	return true

func mode() -> String:
	return "Godot NavigationServer3D / Recast baking pipeline"

func notes() -> String:
	return "Godot's 3D navigation uses Recast-style navmesh baking. This adapter creates the strategic NavigationRegion3D used by ground formations and logistics convoys."

func mount(root: Node) -> void:
	var region := NavigationRegion3D.new()
	region.name = "StrategicRecastNavigationRegion"
	var navmesh := NavigationMesh.new()
	navmesh.cell_size = 12.0
	navmesh.cell_height = 4.0
	navmesh.agent_radius = 18.0
	navmesh.agent_height = 12.0
	navmesh.agent_max_climb = 12.0
	navmesh.agent_max_slope = 38.0
	region.navigation_mesh = navmesh
	root.add_child(region)
