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
const StrategicCameraController = preload("res://scripts/world/StrategicCameraController.gd")
const PortraitStrategicHud = preload("res://scripts/ui/PortraitStrategicHud.gd")

func _ready() -> void:
	var camera: StrategicCameraController = _setup_camera()
	_setup_lighting()
	AurexisToolRegistry.reset()
	_register_stack()
	var map := StrategicMapPrototype.new()
	map.name = "StrategicMapPrototype"
	add_child(map)
	var report: Dictionary = map.bootstrap_from_existing_data()
	var hud := PortraitStrategicHud.new()
	hud.name = "PortraitStrategicHud"
	add_child(hud)
	hud.apply_world_report(report)
	_focus_default_country(camera)
	print("AUREXIS Godot strategic world ready: ", report)
	print("AUREXIS tool stack: ", AurexisToolRegistry.summary())

func _focus_default_country(camera: StrategicCameraController) -> void:
	var config: Variant = AurexisDataBridge.get_table("config")
	var default_country := "country.usa"
	if config is Dictionary:
		default_country = String(config.get("playerCountryDefault", default_country))
	var country := AurexisDataBridge.get_by_id("countries", default_country)
	if country.is_empty():
		return
	var capital := AurexisDataBridge.get_by_id("cities", String(country.get("capitalCityId", "")))
	if capital.is_empty():
		return
	camera.focus_lat_lon(float(capital.get("lat", 0.0)), float(capital.get("lon", 0.0)), 760.0)

func _setup_camera() -> StrategicCameraController:
	var camera := StrategicCameraController.new()
	camera.name = "StrategicCamera"
	add_child(camera)
	return camera

func _setup_lighting() -> void:
	var sun := DirectionalLight3D.new()
	sun.name = "TacticalSun"
	sun.rotation_degrees = Vector3(-52, -28, 0)
	sun.light_energy = 2.2
	sun.shadow_enabled = true
	add_child(sun)
	var environment_node := WorldEnvironment.new()
	environment_node.name = "WorldEnvironment"
	var environment := Environment.new()
	environment.background_mode = Environment.BG_COLOR
	environment.background_color = Color(0.008, 0.018, 0.032)
	environment.ambient_light_source = Environment.AMBIENT_SOURCE_COLOR
	environment.ambient_light_color = Color(0.20, 0.27, 0.31)
	environment.ambient_light_energy = 0.82
	environment.tonemap_mode = Environment.TONE_MAPPER_FILMIC
	environment_node.environment = environment
	add_child(environment_node)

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
