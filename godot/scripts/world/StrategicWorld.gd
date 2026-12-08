extends Node3D
# Thin orchestrator: ties the strategic map, camera, HUD, sim clock and economy
# into a single scene. Everything it does is defensive so the CI headless boot
# never touches partially loaded state.

const StrategicMapPrototype := preload("res://scripts/world/StrategicMapPrototype.gd")
const StrategicCameraController := preload("res://scripts/world/StrategicCameraController.gd")
const PortraitStrategicHud := preload("res://scripts/ui/PortraitStrategicHud.gd")
const SimulationClock := preload("res://scripts/sim/AurexisSimulationClock.gd")
const Economy := preload("res://scripts/sim/AurexisEconomy.gd")

var clock: Node = null
var economy: Node = null
var hud: CanvasLayer = null

func _ready() -> void:
	var camera := StrategicCameraController.new()
	camera.name = "StrategicCamera"
	add_child(camera)
	var map := StrategicMapPrototype.new()
	map.name = "StrategicMap"
	add_child(map)
	var report: Dictionary = map.bootstrap_from_existing_data()
	hud = PortraitStrategicHud.new()
	hud.name = "PortraitStrategicHud"
	add_child(hud)
	hud.apply_world_report(report)
	clock = SimulationClock.new()
	clock.name = "SimulationClock"
	add_child(clock)
	economy = Economy.new()
	economy.name = "Economy"
	add_child(economy)
	economy.bootstrap()
	clock.day_elapsed.connect(economy.process_day)
	var config: Variant = AurexisDataBridge.get_table("config")
	var default_country := "country.usa"
	if config is Dictionary:
		default_country = String(config.get("playerCountryDefault", default_country))
	var country := AurexisDataBridge.get_by_id("countries", default_country)
	if not country.is_empty():
		var capital := AurexisDataBridge.get_by_id("cities", String(country.get("capitalCityId", "")))
		if not capital.is_empty():
			camera.focus_lat_lon(float(capital.get("lat", 0.0)), float(capital.get("lon", 0.0)), 760.0)
	print("AUREXIS strategic world ready: ", report)
	print("AUREXIS tool stack: ", AurexisToolRegistry.summary())
