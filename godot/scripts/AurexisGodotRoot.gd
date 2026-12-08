extends Node3D
# Single orchestrator for the Godot client.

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
const CountrySelectScreen = preload("res://scripts/ui/CountrySelectScreen.gd")
const CityProductionScreen = preload("res://scripts/ui/CityProductionScreen.gd")
const SimulationClock = preload("res://scripts/sim/AurexisSimulationClock.gd")
const Economy = preload("res://scripts/sim/AurexisEconomy.gd")
const Production = preload("res://scripts/sim/AurexisProduction.gd")

var camera: Camera3D = null
var clock: Node = null
var economy: Node = null
var production: Node = null
var hud: CanvasLayer = null
var city_screen: CanvasLayer = null
var player_country_id: String = ""
var selected_city_id: String = ""

func _ready() -> void:
	camera = _setup_camera()
	_setup_lighting()
	AurexisToolRegistry.reset()
	_register_stack()
	var map := StrategicMapPrototype.new()
	map.name = "StrategicMapPrototype"
	add_child(map)
	var report: Dictionary = map.bootstrap_from_existing_data()
	hud = PortraitStrategicHud.new()
	hud.name = "PortraitStrategicHud"
	add_child(hud)
	hud.apply_world_report(report)
	hud.city_requested.connect(_open_city_production)
	_setup_simulation()
	_setup_country_select()
	print("AUREXIS Godot strategic world ready: ", report)
	print("AUREXIS tool stack: ", AurexisToolRegistry.summary())

func _setup_simulation() -> void:
	clock = SimulationClock.new()
	clock.name = "SimulationClock"
	add_child(clock)
	economy = Economy.new()
	economy.name = "Economy"
	add_child(economy)
	economy.bootstrap()
	production = Production.new()
	production.name = "Production"
	add_child(production)
	production.bootstrap(economy)
	clock.hour_elapsed.connect(production.process_hour)
	clock.day_elapsed.connect(economy.process_day)
	clock.set_paused(true)

func _setup_country_select() -> void:
	var select := CountrySelectScreen.new()
	select.name = "CountrySelectScreen"
	add_child(select)
	select.country_chosen.connect(_on_country_chosen)
	_focus_country(_default_country_id())

func _default_country_id() -> String:
	var config: Variant = AurexisDataBridge.get_table("config")
	if config is Dictionary:
		return String(config.get("playerCountryDefault", "country.usa"))
	return "country.usa"

func _on_country_chosen(country_id: String) -> void:
	player_country_id = country_id
	var country := AurexisDataBridge.get_by_id("countries", country_id)
	selected_city_id = String(country.get("capitalCityId", ""))
	_focus_country(country_id)
	if clock != null:
		clock.set_paused(false)
	if hud != null:
		hud.set_campaign_active(true)
	_open_city_production()
	print("AUREXIS campaign started as ", country_id)

func _open_city_production() -> void:
	if player_country_id.is_empty() or selected_city_id.is_empty() or production == null or economy == null:
		return
	if city_screen == null or not is_instance_valid(city_screen):
		city_screen = CityProductionScreen.new()
		city_screen.name = "CityProductionScreen"
		add_child(city_screen)
		city_screen.setup(production, economy, player_country_id, selected_city_id)
	else:
		city_screen.show_city(selected_city_id)

func _focus_country(country_id: String) -> void:
	if camera == null:
		return
	var country := AurexisDataBridge.get_by_id("countries", country_id)
	if country.is_empty():
		return
	var capital := AurexisDataBridge.get_by_id("cities", String(country.get("capitalCityId", "")))
	if capital.is_empty():
		return
	camera.focus_lat_lon(float(capital.get("lat", 0.0)), float(capital.get("lon", 0.0)), 760.0)

func _setup_camera() -> Camera3D:
	var controller := StrategicCameraController.new()
	controller.name = "StrategicCamera"
	add_child(controller)
	return controller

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
