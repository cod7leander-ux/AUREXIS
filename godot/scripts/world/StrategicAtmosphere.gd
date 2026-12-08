extends Node3D
# Deterministic strategic-map atmosphere. This implementation deliberately uses
# the portable Godot 4 Environment API shared by the Mobile and Forward+
# renderers; optional high-end effects are applied through guarded property
# setters so Android/headless imports cannot fail on renderer-specific fields.

signal quality_changed(tier: String)
signal time_of_day_changed(hour: float)

const QUALITY_TIERS := ["low", "medium", "high", "ultra"]
const SUN_COLOR_DAY := Color(1.0, 0.953, 0.878)
const SUN_COLOR_DAWN := Color(1.0, 0.682, 0.447)
const MOON_COLOR := Color(0.541, 0.651, 0.839)
const SKY_TOP_DAY := Color(0.157, 0.329, 0.541)
const SKY_TOP_NIGHT := Color(0.016, 0.039, 0.082)
const SKY_HORIZON_DAY := Color(0.498, 0.627, 0.737)
const SKY_HORIZON_NIGHT := Color(0.063, 0.098, 0.169)
const GROUND_BOTTOM := Color(0.035, 0.055, 0.075)

var world_environment: WorldEnvironment
var environment: Environment
var sky_material: ProceduralSkyMaterial
var sun: DirectionalLight3D
var moon: DirectionalLight3D
var quality := "high"
var hour_of_day := 11.0

func _ready() -> void:
	if world_environment == null:
		build()

func build() -> void:
	_build_environment()
	_build_lights()
	apply_quality(quality)
	set_hour(hour_of_day)

func _build_environment() -> void:
	sky_material = ProceduralSkyMaterial.new()
	sky_material.sky_energy_multiplier = 1.0
	sky_material.ground_bottom_color = GROUND_BOTTOM
	sky_material.ground_horizon_color = SKY_HORIZON_DAY

	var strategic_sky := Sky.new()
	strategic_sky.sky_material = sky_material
	strategic_sky.radiance_size = Sky.RADIANCE_SIZE_128

	environment = Environment.new()
	environment.background_mode = Environment.BG_SKY
	environment.sky = strategic_sky
	environment.ambient_light_source = Environment.AMBIENT_SOURCE_SKY
	environment.ambient_light_sky_contribution = 0.85
	environment.ambient_light_energy = 1.0
	environment.tonemap_mode = Environment.TONE_MAPPER_ACES
	environment.adjustment_enabled = true
	environment.adjustment_contrast = 1.08
	environment.adjustment_saturation = 1.12
	environment.adjustment_brightness = 1.02

	world_environment = WorldEnvironment.new()
	world_environment.name = "StrategicWorldEnvironment"
	world_environment.environment = environment
	add_child(world_environment)

func _build_lights() -> void:
	sun = DirectionalLight3D.new()
	sun.name = "StrategicSun"
	sun.light_color = SUN_COLOR_DAY
	sun.light_energy = 1.35
	sun.shadow_enabled = true
	sun.directional_shadow_mode = DirectionalLight3D.SHADOW_PARALLEL_4_SPLITS
	sun.directional_shadow_max_distance = 2600.0
	sun.directional_shadow_blend_splits = true
	add_child(sun)

	moon = DirectionalLight3D.new()
	moon.name = "StrategicMoonFill"
	moon.light_color = MOON_COLOR
	moon.light_energy = 0.22
	moon.shadow_enabled = false
	add_child(moon)

static func sun_elevation_degrees(hour: float) -> float:
	var normalised := fposmod(hour, 24.0)
	return -cos(normalised / 24.0 * TAU) * 72.0

static func sun_azimuth_degrees(hour: float) -> float:
	return fposmod(hour, 24.0) / 24.0 * 360.0 - 180.0

static func daylight_factor(hour: float) -> float:
	return clampf((sun_elevation_degrees(hour) + 8.0) / 48.0, 0.0, 1.0)

func set_hour(hour: float) -> void:
	hour_of_day = fposmod(hour, 24.0)
	var elevation := deg_to_rad(sun_elevation_degrees(hour_of_day))
	var azimuth := deg_to_rad(sun_azimuth_degrees(hour_of_day))
	var light_basis := Basis.IDENTITY
	light_basis = light_basis.rotated(Vector3.UP, azimuth)
	light_basis = light_basis.rotated(light_basis.x, -elevation)
	if sun != null:
		sun.transform.basis = light_basis
	if moon != null:
		moon.transform.basis = light_basis.rotated(Vector3.UP, PI)

	var day := daylight_factor(hour_of_day)
	if sun != null:
		sun.light_energy = lerpf(0.05, 1.35, day)
		sun.light_color = SUN_COLOR_DAWN.lerp(SUN_COLOR_DAY, clampf(day * 1.6 - 0.2, 0.0, 1.0))
	if moon != null:
		moon.light_energy = lerpf(0.26, 0.0, day)
	if sky_material != null:
		sky_material.sky_top_color = SKY_TOP_NIGHT.lerp(SKY_TOP_DAY, day)
		sky_material.sky_horizon_color = SKY_HORIZON_NIGHT.lerp(SKY_HORIZON_DAY, day)
		sky_material.ground_horizon_color = SKY_HORIZON_NIGHT.lerp(SKY_HORIZON_DAY, day * 0.7)
	if environment != null:
		environment.ambient_light_energy = lerpf(0.35, 1.0, day)
		if environment.fog_enabled:
			environment.fog_light_color = SKY_HORIZON_NIGHT.lerp(SKY_HORIZON_DAY, day)
	time_of_day_changed.emit(hour_of_day)

func sync_with_clock_hour(absolute_hour: int) -> void:
	set_hour(float(absolute_hour))

static func quality_profile(tier: String) -> Dictionary:
	match tier:
		"ultra":
			return {"ssao": true, "ssil": true, "glow": true, "volumetric_fog": true, "fog": true, "shadows": true, "shadow_distance": 3400.0}
		"high":
			return {"ssao": true, "ssil": false, "glow": true, "volumetric_fog": true, "fog": true, "shadows": true, "shadow_distance": 2600.0}
		"medium":
			return {"ssao": false, "ssil": false, "glow": true, "volumetric_fog": false, "fog": true, "shadows": true, "shadow_distance": 1600.0}
		_:
			return {"ssao": false, "ssil": false, "glow": false, "volumetric_fog": false, "fog": true, "shadows": false, "shadow_distance": 900.0}

# `in environment` is not valid object introspection in GDScript. Query the
# published property list instead so optional renderer fields remain portable.
# Keep the loop untyped: Godot imports project scripts before running smoke
# tests, and typed loop variables are not accepted by every 4.x parser path.
func _has_environment_property(property_name: StringName) -> bool:
	if environment == null:
		return false
	for property in environment.get_property_list():
		if typeof(property) == TYPE_DICTIONARY and StringName(property.get("name", "")) == property_name:
			return true
	return false

func _set_optional(property_name: StringName, value: Variant) -> void:
	if _has_environment_property(property_name):
		environment.set(property_name, value)

func apply_quality(tier: String) -> void:
	var resolved := tier if QUALITY_TIERS.has(tier) else "high"
	quality = resolved
	var profile := quality_profile(resolved)
	if environment != null:
		_set_optional(&"ssao_enabled", bool(profile["ssao"]))
		_set_optional(&"ssao_intensity", 1.6)
		_set_optional(&"ssao_radius", 6.0)
		_set_optional(&"ssil_enabled", bool(profile["ssil"]))
		_set_optional(&"glow_enabled", bool(profile["glow"]))
		_set_optional(&"glow_intensity", 0.55)
		_set_optional(&"volumetric_fog_enabled", bool(profile["volumetric_fog"]))
		_set_optional(&"volumetric_fog_density", 0.008)
		_set_optional(&"volumetric_fog_length", 2400.0)
		environment.fog_enabled = bool(profile["fog"])
		environment.fog_density = 0.0016
		environment.fog_sky_affect = 0.3
	if sun != null:
		sun.shadow_enabled = bool(profile["shadows"])
		sun.directional_shadow_max_distance = float(profile["shadow_distance"])
	quality_changed.emit(resolved)
	set_hour(hour_of_day)

func feature_enabled(property_name: StringName) -> bool:
	if not _has_environment_property(property_name):
		return false
	return bool(environment.get(property_name))

func describe() -> Dictionary:
	return {
		"quality": quality,
		"hour": hour_of_day,
		"daylight": daylight_factor(hour_of_day),
		"sun_energy": sun.light_energy if sun != null else 0.0,
		"ssao": feature_enabled(&"ssao_enabled"),
		"volumetric_fog": feature_enabled(&"volumetric_fog_enabled"),
	}
