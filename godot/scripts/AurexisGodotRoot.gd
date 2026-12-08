extends Node3D

const Terrain3DAdapter = preload("res://scripts/tools/Terrain3DAdapter.gd")
const JoltPhysicsAdapter = preload("res://scripts/tools/JoltPhysicsAdapter.gd")
const EffekseerAdapter = preload("res://scripts/tools/EffekseerAdapter.gd")
const VoxelTerrainAdapter = preload("res://scripts/tools/VoxelTerrainAdapter.gd")
const RecastNavigationAdapter = preload("res://scripts/tools/RecastNavigationAdapter.gd")
const MeshoptimizerPipelineAdapter = preload("res://scripts/tools/MeshoptimizerPipelineAdapter.gd")
const MaterialMakerAdapter = preload("res://scripts/tools/MaterialMakerAdapter.gd")
const TerraForgeAdapter = preload("res://scripts/tools/TerraForgeAdapter.gd")
const StrategicMapPrototype = preload("res://scripts/world/StrategicMapPrototype.gd")

func _ready() -> void:
	_setup_camera()
	_setup_lighting()
	AurexisToolRegistry.reset()
	_register_stack()
	var map := StrategicMapPrototype.new()
	map.name = "StrategicMapPrototype"
	add_child(map)
	map.bootstrap_from_existing_data()
	print("AUREXIS Godot bootstrap ready: ", AurexisToolRegistry.summary())

func _setup_camera() -> void:
	var camera := Camera3D.new()
	camera.name = "StrategicCamera"
	camera.current = true
	camera.position = Vector3(0, 1250, 880)
	camera.rotation_degrees = Vector3(-58, 0, 0)
	camera.fov = 42
	add_child(camera)

func _setup_lighting() -> void:
	var sun := DirectionalLight3D.new()
	sun.name = "TacticalSun"
	sun.rotation_degrees = Vector3(-52, -28, 0)
	sun.light_energy = 2.2
	sun.shadow_enabled = true
	add_child(sun)
	var env := WorldEnvironment.new()
	env.name = "WorldEnvironment"
	var environment := Environment.new()
	environment.background_mode = Environment.BG_COLOR
	environment.background_color = Color(0.015, 0.027, 0.045)
	environment.ambient_light_source = Environment.AMBIENT_SOURCE_COLOR
	environment.ambient_light_color = Color(0.18, 0.23, 0.28)
	environment.ambient_light_energy = 0.75
	env.environment = environment
	add_child(env)

func _register_stack() -> void:
	AurexisToolRegistry.register_adapter(JoltPhysicsAdapter.new())
	AurexisToolRegistry.register_adapter(Terrain3DAdapter.new())
	AurexisToolRegistry.register_adapter(EffekseerAdapter.new())
	AurexisToolRegistry.register_adapter(VoxelTerrainAdapter.new())
	AurexisToolRegistry.register_adapter(RecastNavigationAdapter.new())
	AurexisToolRegistry.register_adapter(MeshoptimizerPipelineAdapter.new())
	AurexisToolRegistry.register_adapter(MaterialMakerAdapter.new())
	AurexisToolRegistry.register_adapter(TerraForgeAdapter.new())
	for adapter in AurexisToolRegistry.adapters:
		if adapter.has_method("mount"):
			adapter.mount(self)
