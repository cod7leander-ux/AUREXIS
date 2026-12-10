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
const StrategicImpactVfx = preload("res://scripts/world/StrategicImpactVfx.gd")
const StrategicAtmosphere = preload("res://scripts/world/StrategicAtmosphere.gd")
const StrategicUnitLayer = preload("res://scripts/world/StrategicUnitLayer.gd")
const PortraitStrategicHud = preload("res://scripts/ui/PortraitStrategicHud.gd")
const CountrySelectScreen = preload("res://scripts/ui/CountrySelectScreen.gd")
const CityProductionScreen = preload("res://scripts/ui/CityProductionScreen.gd")
const ArmsMarketScreen = preload("res://scripts/ui/ArmsMarketScreen.gd")
const MissileCommandScreen = preload("res://scripts/ui/MissileCommandScreen.gd")
const SimulationClock = preload("res://scripts/sim/AurexisSimulationClock.gd")
const Economy = preload("res://scripts/sim/AurexisEconomy.gd")
const Production = preload("res://scripts/sim/AurexisProduction.gd")
const Movement = preload("res://scripts/sim/AurexisMovement.gd")
const Combat = preload("res://scripts/sim/AurexisCombat.gd")
const Diplomacy = preload("res://scripts/sim/AurexisDiplomacy.gd")
const ArmsMarket = preload("res://scripts/sim/AurexisArmsMarket.gd")
const MissileProgram = preload("res://scripts/sim/AurexisMissileProgram.gd")
const SaveGame = preload("res://scripts/sim/AurexisSaveGame.gd")

const DEFAULT_GRAPHICS_QUALITY := "high"

var camera: Camera3D = null
var atmosphere: Node3D = null
var clock: Node = null
var economy: Node = null
var production: Node = null
var movement: Node = null
var combat: Node = null
var diplomacy: Node = null
var arms_market: Node = null
var missile_program: Node = null
var impact_vfx: Node3D = null
var unit_layer: Node3D = null
var save_game: Node = null
var hud: CanvasLayer = null
var production_screen: CanvasLayer = null
var arms_market_screen: CanvasLayer = null
var missile_command_screen: CanvasLayer = null
var player_country_id: String = ""

func _ready() -> void:
	camera = _setup_camera()
	_setup_atmosphere()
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
	hud.set_quality(DEFAULT_GRAPHICS_QUALITY)
	hud.city_pressed.connect(_open_capital_production)
	hud.market_pressed.connect(_open_fighter_market)
	hud.missile_pressed.connect(_open_missile_command)
	hud.save_pressed.connect(_manual_save)
	hud.load_pressed.connect(_manual_load)
	hud.quality_requested.connect(_on_quality_requested)
	_setup_simulation()
	_setup_production_screen()
	_setup_arms_market_screen()
	_setup_missile_command_screen()
	_setup_country_select()
	print("AUREXIS Godot strategic world ready: ", report)
	print("AUREXIS atmosphere: ", atmosphere.describe())
	print("AUREXIS vfx: ", impact_vfx.describe())
	print("AUREXIS units: ", unit_layer.last_report)
	print("AUREXIS tool stack: ", AurexisToolRegistry.summary())

func _setup_simulation() -> void:
	clock = SimulationClock.new(); clock.name = "SimulationClock"; add_child(clock)
	economy = Economy.new(); economy.name = "Economy"; add_child(economy); economy.bootstrap()
	production = Production.new(); production.name = "Production"; add_child(production); production.bootstrap(economy)
	diplomacy = Diplomacy.new(); diplomacy.name = "Diplomacy"; add_child(diplomacy); diplomacy.bootstrap(economy)
	arms_market = ArmsMarket.new(); arms_market.name = "ArmsMarket"; add_child(arms_market); arms_market.setup(economy, production, diplomacy)
	missile_program = MissileProgram.new(); missile_program.name = "MissileProgram"; add_child(missile_program); missile_program.setup(economy, production, diplomacy)
	movement = Movement.new(); movement.name = "Movement"; add_child(movement); movement.bootstrap(production, _navigation_map())
	combat = Combat.new(); combat.name = "Combat"; add_child(combat); combat.bootstrap(production, Callable(diplomacy, "is_hostile"))
	impact_vfx = StrategicImpactVfx.new(); impact_vfx.name = "StrategicImpactVfx"; add_child(impact_vfx); impact_vfx.apply_quality(graphics_quality()); impact_vfx.attach(combat, production)
	unit_layer = StrategicUnitLayer.new(); unit_layer.name = "StrategicUnitLayer"; add_child(unit_layer); unit_layer.setup(production, graphics_quality())
	save_game = SaveGame.new(); save_game.name = "SaveGame"; add_child(save_game); save_game.setup(clock, economy, production, movement, diplomacy, arms_market, missile_program)
	clock.hour_elapsed.connect(production.process_hour)
	clock.hour_elapsed.connect(arms_market.process_hour)
	clock.hour_elapsed.connect(missile_program.process_hour)
	clock.hour_elapsed.connect(movement.process_hour)
	clock.hour_elapsed.connect(unit_layer.sync_positions)
	clock.hour_elapsed.connect(combat.resolve_hour)
	clock.hour_elapsed.connect(atmosphere.sync_with_clock_hour)
	clock.day_elapsed.connect(economy.process_day)
	clock.day_elapsed.connect(diplomacy.process_day)
	clock.set_paused(true)
	_sync_atmosphere_to_clock()

func _navigation_map() -> RID:
	var region := get_node_or_null("StrategicRecastNavigationRegion") as NavigationRegion3D
	return RID() if region == null else region.get_navigation_map()

func _setup_production_screen() -> void:
	production_screen = CityProductionScreen.new(); production_screen.name = "CityProductionScreen"; add_child(production_screen); production_screen.setup(production, economy)

func _setup_arms_market_screen() -> void:
	arms_market_screen = ArmsMarketScreen.new(); arms_market_screen.name = "ArmsMarketScreen"; add_child(arms_market_screen); arms_market_screen.setup(arms_market, economy, AurexisDataBridge); arms_market_screen.purchase_submitted.connect(_on_market_purchase)

func _setup_missile_command_screen() -> void:
	missile_command_screen = MissileCommandScreen.new(); missile_command_screen.name = "MissileCommandScreen"; add_child(missile_command_screen)
	missile_command_screen.setup(missile_program, economy, production, AurexisDataBridge)
	missile_command_screen.transaction_submitted.connect(_on_missile_transaction)
	missile_command_screen.strike_submitted.connect(_on_missile_strike)

func _setup_country_select() -> void:
	var select := CountrySelectScreen.new(); select.name = "CountrySelectScreen"; add_child(select); select.country_chosen.connect(_on_country_chosen); _focus_country(_default_country_id())

func _default_country_id() -> String:
	var config: Variant = AurexisDataBridge.get_table("config")
	return String(config.get("playerCountryDefault", "country.usa")) if config is Dictionary else "country.usa"

func _on_country_chosen(country_id: String) -> void:
	player_country_id = country_id
	var forces: Dictionary = production.bootstrap_starting_forces()
	if unit_layer != null: unit_layer.refresh()
	_focus_country(country_id)
	if clock != null: clock.set_paused(false)
	if hud != null:
		hud.set_campaign_active(true)
		hud.set_status("CAMPAIGN ACTIVE  •  %d UNITS DEPLOYED" % production.spawned_units.size(), Color(0.35, 0.87, 0.59))
	print("AUREXIS campaign started as ", country_id, " forces=", forces)

func buy_fighter(unit_id: String) -> Dictionary:
	if arms_market == null or player_country_id.is_empty(): return {"ok": false, "reason": "no_campaign"}
	var result: Dictionary = arms_market.request_purchase(player_country_id, unit_id)
	_show_transaction_status(result, "EXPORT CONTRACT SIGNED", "PURCHASE REFUSED")
	return result

func buy_missile(asset_id: String, quantity: int = 1) -> Dictionary:
	if missile_program == null or player_country_id.is_empty(): return {"ok": false, "reason": "no_campaign"}
	var result: Dictionary = missile_program.request_order(player_country_id, "missiles", asset_id, quantity)
	_show_transaction_status(result, "MISSILE ORDER CONFIRMED", "MISSILE ORDER REFUSED")
	return result

func buy_launcher(asset_id: String, quantity: int = 1) -> Dictionary:
	if missile_program == null or player_country_id.is_empty(): return {"ok": false, "reason": "no_campaign"}
	var result: Dictionary = missile_program.request_order(player_country_id, "launchers", asset_id, quantity)
	_show_transaction_status(result, "LAUNCHER ORDER CONFIRMED", "LAUNCHER ORDER REFUSED")
	return result

func launch_missile(launcher_id: String, missile_id: String, target_unit_id: int) -> Dictionary:
	if missile_program == null or player_country_id.is_empty(): return {"ok": false, "reason": "no_campaign"}
	var result: Dictionary = missile_program.launch(player_country_id, launcher_id, missile_id, target_unit_id)
	_show_transaction_status(result, "STRATEGIC STRIKE EXECUTED", "STRIKE REFUSED")
	if unit_layer != null: unit_layer.refresh()
	return result

func _show_transaction_status(result: Dictionary, success_text: String, failure_text: String) -> void:
	if hud == null: return
	if bool(result.get("ok", false)): hud.set_status(success_text, Color(0.35, 0.87, 0.59))
	else: hud.set_status("%s: %s" % [failure_text, String(result.get("reason", "unknown")).to_upper()], Color(1.0, 0.35, 0.28))

func _open_capital_production() -> void:
	if player_country_id.is_empty() or production_screen == null: return
	var country := AurexisDataBridge.get_by_id("countries", player_country_id)
	production_screen.open_city(player_country_id, String(country.get("capitalCityId", "")))

func _open_fighter_market() -> void:
	if player_country_id.is_empty() or arms_market_screen == null: return
	if arms_market_screen.open_for(player_country_id) and hud != null: hud.set_status("FIGHTER MARKET OPEN", Color(0.42, 0.86, 0.92))

func _open_missile_command() -> void:
	if player_country_id.is_empty() or missile_command_screen == null: return
	if missile_command_screen.open_for(player_country_id) and hud != null: hud.set_status("MISSILE COMMAND OPEN", Color(1.0, 0.45, 0.28))

func _on_market_purchase(result: Dictionary) -> void:
	_show_transaction_status(result, "EXPORT CONTRACT SIGNED", "PURCHASE REFUSED")

func _on_missile_transaction(result: Dictionary) -> void:
	_show_transaction_status(result, "MISSILE PROCUREMENT CONFIRMED", "ORDER REFUSED")

func _on_missile_strike(result: Dictionary) -> void:
	_show_transaction_status(result, "STRATEGIC STRIKE EXECUTED", "STRIKE REFUSED")
	if unit_layer != null: unit_layer.refresh()

func _on_quality_requested(tier: String) -> void:
	set_graphics_quality(tier)
	if hud != null: hud.set_status("GRAPHICS QUALITY  •  %s" % tier.to_upper(), Color(0.42, 0.86, 0.92))

func _manual_save() -> void:
	if save_game == null or player_country_id.is_empty(): return
	_show_transaction_status(save_game.save_game(SaveGame.DEFAULT_PATH, player_country_id), "CAMPAIGN SAVED", "SAVE FAILED")

func _manual_load() -> void:
	if save_game == null: return
	var result: Dictionary = save_game.load_game(SaveGame.DEFAULT_PATH)
	if not bool(result.get("ok", false)):
		_show_transaction_status(result, "", "LOAD FAILED"); return
	player_country_id = String(result.get("playerCountryId", ""))
	if player_country_id.is_empty(): player_country_id = _default_country_id()
	if unit_layer != null: unit_layer.refresh()
	_focus_country(player_country_id); _sync_atmosphere_to_clock()
	if clock != null: clock.set_paused(false)
	if hud != null: hud.set_campaign_active(true); hud.set_status("CAMPAIGN LOADED", Color(0.35, 0.87, 0.59))
	if production_screen != null: production_screen.hide_screen()
	if arms_market_screen != null: arms_market_screen.hide_screen()
	if missile_command_screen != null: missile_command_screen.hide_screen()

func set_graphics_quality(tier: String) -> void:
	if atmosphere != null: atmosphere.apply_quality(tier)
	if impact_vfx != null: impact_vfx.apply_quality(tier)
	if unit_layer != null: unit_layer.apply_quality(tier)
	if hud != null: hud.set_quality(tier)

func graphics_quality() -> String:
	return atmosphere.quality if atmosphere != null else DEFAULT_GRAPHICS_QUALITY

func _sync_atmosphere_to_clock() -> void:
	if atmosphere != null and clock != null: atmosphere.sync_with_clock_hour(clock.total_hours)

func _focus_country(country_id: String) -> void:
	if camera == null: return
	var country := AurexisDataBridge.get_by_id("countries", country_id)
	var capital := AurexisDataBridge.get_by_id("cities", String(country.get("capitalCityId", "")))
	if not capital.is_empty(): camera.focus_lat_lon(float(capital.get("lat", 0.0)), float(capital.get("lon", 0.0)), 760.0)

func _setup_camera() -> Camera3D:
	var controller := StrategicCameraController.new(); controller.name = "StrategicCamera"; add_child(controller); return controller

func _setup_atmosphere() -> void:
	atmosphere = StrategicAtmosphere.new(); atmosphere.name = "StrategicAtmosphere"; atmosphere.quality = DEFAULT_GRAPHICS_QUALITY; add_child(atmosphere)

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
		if adapter.has_method("mount"): adapter.mount(self)
