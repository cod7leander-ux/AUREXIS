extends Node3D
# Cinematic atmosphere for the strategic map.
#
# Owns the sky, the sun/moon rig, global fog and the post-processing stack so the
# world reads like a lit planet instead of a flat board. Everything here is
# deterministic: the sun angle is a pure function of the campaign hour, so two
# machines running the same save show the same lighting.
#
# Quality tiers map to real renderer costs. "ultra" and "high" enable SSAO/SSIL
# and volumetric fog; "medium" keeps glow and fog; "low" strips every optional
# pass so low-end Android keeps a stable frame rate.

signal quality_changed(tier: String)
signal time_of_day_changed(hour: float)

const QUALITY_TIERS := ["low", "medium", "high", "ultra"]

# Colour grade for the AUREXIS tactical look: cold steel shadows, warm sun.
const SUN_COLOR_DAY := Color(1.0, 0.953, 0.878)
const SUN_COLOR_DAWN := Color(1.0, 0.682, 0.447)
const MOON_COLOR := Color(0.541, 0.651, 0.839)
const SKY_TOP_DAY := Color(0.157, 0.329, 0.541)
const SKY_TOP_NIGHT := Color(0.016, 0.039, 0.082)
const SKY_HORIZON_DAY := Color(0.498, 0.627, 0.737)
const SKY_HORIZON_NIGHT := Color(0.063, 0.098, 0.169)
const GROUND_BOTTOM := Color(0.035, 0.055, 0.075)

var world_environment: WorldEnvironment = null
var environment: Environment = null
var sky_material: ProceduralSkyMaterial = null
var sun: DirectionalLight3D = null
var moon: DirectionalLight3D = null
var quality: String = "high"
var hour_of_day: float = 11.0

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
	sky_material.sun_angle_max = 12.0
	sky_material.sun_curve = 0.18

	var sky := Sky.new()
	sky.sky_material = sky_material
	sky.radiance_size = Sky.RADIANCE_SIZE_128

	environment = Environment.new()
	environment.background_mode = Environment.BG_SKY
	environment.sky = sky
	environment.ambient_light_source = Environment.AMBIENT_SOURCE_SKY
	environment.ambient_light_sky_contribution = 0.85
	environment.ambient_light_energy = 1.0
	environment.tonemap_mode = Environment.TONE_MAPPER_ACES
	environment.tonemap_white = 6.0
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
	sun.light_angular_distance = 0.6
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

# --- Deterministic time of day -------------------------------------------------

## Sun elevation in degrees for a campaign hour. Noon is the zenith, midnight the
## nadir, so the curve is a plain cosine with a 12 hour offset.
static func sun_elevation_degrees(hour: float) -> float:
	var normalised: float = fposmod(hour, 24.0)
	return -cos(normalised / 24.0 * TAU) * 72.0

## Sun azimuth in degrees so the light sweeps east to west across the campaign day.
static func sun_azimuth_degrees(hour: float) -> float:
	return fposmod(hour, 24.0) / 24.0 * 360.0 - 180.0

## 0 at night, 1 at full day. Drives sky colour, fog and light energy together.
static func daylight_factor(hour: float) -> float:
	return clampf((sun_elevation_degrees(hour) + 8.0) / 48.0, 0.0, 1.0)

func set_hour(hour: float) -> void:
	hour_of_day = fposmod(hour, 24.0)
	var elevation := deg_to_rad(sun_elevation_degrees(hour_of_day))
	var azimuth := deg_to_rad(sun_azimuth_degrees(hour_of_day))
	var basis := Basis.IDENTITY
	basis = basis.rotated(Vector3.UP, azimuth)
	basis = basis.rotated(basis.x, -elevation)
	if sun != null:
		sun.transform.basis = basis
	if moon != null:
		moon.transform.basis = basis.rotated(Vector3.UP, PI)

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
	emit_signal("time_of_day_changed", hour_of_day)

## Convenience hook: the simulation clock reports an absolute hour counter.
func sync_with_clock_hour(absolute_hour: int) -> void:
	set_hour(float(absolute_hour))

# --- Quality tiers -------------------------------------------------------------

## Pure description of a tier so tests and settings share one source of truth.
static func quality_profile(tier: String) -> Dictionary:
	match tier:
		"ultra":
			return {
				"ssao": true, "ssil": true, "sdfgi": false, "glow": true,
				"volumetric_fog": true, "fog": true, "shadows": true,
				"shadow_distance": 3400.0, "msaa": Viewport.MSAA_4X,
			}
		"high":
			return {
				"ssao": true, "ssil": false, "sdfgi": false, "glow": true,
				"volumetric_fog": true, "fog": true, "shadows": true,
				"shadow_distance": 2600.0, "msaa": Viewport.MSAA_2X,
			}
		"medium":
			return {
				"ssao": false, "ssil": false, "sdfgi": false, "glow": true,
				"volumetric_fog": false, "fog": true, "shadows": true,
				"shadow_distance": 1600.0, "msaa": Viewport.MSAA_2X,
			}
		_:
			return {
				"ssao": false, "ssil": false, "sdfgi": false, "glow": false,
				"volumetric_fog": false, "fog": true, "shadows": false,
				"shadow_distance": 900.0, "msaa": Viewport.MSAA_DISABLED,
			}

func apply_quality(tier: String) -> void:
	var resolved := tier if QUALITY_TIERS.has(tier) else "high"
	quality = resolved
	var profile := quality_profile(resolved)
	if environment != null:
		environment.ssao_enabled = bool(profile["ssao"])
		environment.ssao_intensity = 1.6
		environment.ssao_radius = 6.0
		environment.ssil_enabled = bool(profile["ssil"])
		environment.glow_enabled = bool(profile["glow"])
		environment.glow_intensity = 0.55
		environment.glow_bloom = 0.08
		environment.glow_hdr_threshold = 1.1
		environment.fog_enabled = bool(profile["fog"])
		environment.fog_density = 0.0016
		environment.fog_sky_affect = 0.3
		environment.fog_aerial_perspective = 0.45
		environment.volumetric_fog_enabled = bool(profile["volumetric_fog"])
		environment.volumetric_fog_density = 0.008
		environment.volumetric_fog_length = 2400.0
	if sun != null:
		sun.shadow_enabled = bool(profile["shadows"])
		sun.directional_shadow_max_distance = float(profile["shadow_distance"])
	emit_signal("quality_changed", resolved)
	set_hour(hour_of_day)

func describe() -> Dictionary:
	return {
		"quality": quality,
		"hour": hour_of_day,
		"daylight": daylight_factor(hour_of_day),
		"sun_energy": sun.light_energy if sun != null else 0.0,
		"ssao": environment.ssao_enabled if environment != null else false,
		"volumetric_fog": environment.volumetric_fog_enabled if environment != null else false,
	}
