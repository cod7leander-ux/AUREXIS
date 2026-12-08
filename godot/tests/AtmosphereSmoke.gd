extends SceneTree
# Headless contract for the cinematic atmosphere: deterministic sun curve,
# quality tiers that really toggle renderer passes, and clock synchronisation.

const AtmosphereScript = preload("res://scripts/world/StrategicAtmosphere.gd")

# SceneTree._initialize() runs before the root viewport has entered the tree, so
# a node added here does not receive _ready() yet. The rig is therefore built
# through its public build() entry point, which is the same code _ready() calls.
# The real _ready() path is exercised by the "Boot portrait strategic scene" step.
func _make_rig() -> Node3D:
	var rig: Node3D = AtmosphereScript.new()
	root.add_child(rig)
	if rig.world_environment == null:
		rig.build()
	return rig

func _initialize() -> void:
	# --- Pure sun curve -----------------------------------------------------
	if absf(AtmosphereScript.sun_elevation_degrees(12.0) - 72.0) > 0.001:
		_fail("Noon elevation should be the 72 degree zenith, got %f" % AtmosphereScript.sun_elevation_degrees(12.0))
		return
	if absf(AtmosphereScript.sun_elevation_degrees(0.0) + 72.0) > 0.001:
		_fail("Midnight elevation should be -72 degrees, got %f" % AtmosphereScript.sun_elevation_degrees(0.0))
		return
	if absf(AtmosphereScript.sun_elevation_degrees(6.0)) > 0.001:
		_fail("06:00 should be sunrise at the horizon, got %f" % AtmosphereScript.sun_elevation_degrees(6.0))
		return
	if AtmosphereScript.sun_elevation_degrees(36.0) != AtmosphereScript.sun_elevation_degrees(12.0):
		_fail("Sun curve must wrap every 24 hours")
		return
	if AtmosphereScript.daylight_factor(12.0) < 0.999 or AtmosphereScript.daylight_factor(0.0) > 0.001:
		_fail("Daylight factor must be 1 at noon and 0 at midnight")
		return
	var dawn := AtmosphereScript.daylight_factor(6.0)
	if dawn <= 0.0 or dawn >= 1.0:
		_fail("Dawn must be a partial daylight factor, got %f" % dawn)
		return

	# --- Quality profiles are monotonic in cost ---------------------------
	var low: Dictionary = AtmosphereScript.quality_profile("low")
	var ultra: Dictionary = AtmosphereScript.quality_profile("ultra")
	if bool(low["ssao"]) or bool(low["volumetric_fog"]) or bool(low["shadows"]):
		_fail("Low tier must disable SSAO, volumetric fog and shadows")
		return
	if not bool(ultra["ssao"]) or not bool(ultra["ssil"]) or not bool(ultra["volumetric_fog"]):
		_fail("Ultra tier must enable SSAO, SSIL and volumetric fog")
		return
	if float(low["shadow_distance"]) >= float(ultra["shadow_distance"]):
		_fail("Shadow distance must grow with the tier")
		return

	# --- Live node applies tiers to a real Environment ---------------------
	var atmosphere: Node3D = _make_rig()
	if atmosphere.environment == null or atmosphere.sun == null or atmosphere.moon == null:
		_fail("Atmosphere build() did not create its environment, sun and moon")
		return
	if atmosphere.world_environment == null or atmosphere.world_environment.environment != atmosphere.environment:
		_fail("Atmosphere did not attach its Environment to a WorldEnvironment node")
		return
	atmosphere.apply_quality("low")
	if atmosphere.feature_enabled(&"ssao_enabled") or atmosphere.feature_enabled(&"volumetric_fog_enabled") or atmosphere.sun.shadow_enabled:
		_fail("Applying low did not strip the heavy passes")
		return
	atmosphere.apply_quality("ultra")
	if not atmosphere.sun.shadow_enabled:
		_fail("Applying ultra did not enable strategic sun shadows")
		return
	# SSAO and volumetric fog are renderer-dependent Environment features. They
	# must be enabled when the runtime exposes the properties, but the smoke test
	# stays portable on headless/mobile builds where those fields are absent.
	if atmosphere._has_environment_property(&"ssao_enabled") and not atmosphere.feature_enabled(&"ssao_enabled"):
		_fail("Applying ultra did not enable SSAO on a renderer that exposes it")
		return
	if atmosphere._has_environment_property(&"volumetric_fog_enabled") and not atmosphere.feature_enabled(&"volumetric_fog_enabled"):
		_fail("Applying ultra did not enable volumetric fog on a renderer that exposes it")
		return
	atmosphere.apply_quality("not-a-tier")
	if atmosphere.quality != "high":
		_fail("Unknown tier must fall back to high, got %s" % atmosphere.quality)
		return

	# --- Time of day drives light energy ----------------------------------
	atmosphere.set_hour(12.0)
	var noon_energy: float = atmosphere.sun.light_energy
	atmosphere.set_hour(0.0)
	var midnight_energy: float = atmosphere.sun.light_energy
	if noon_energy <= midnight_energy:
		_fail("Noon sun must be brighter than midnight: %f vs %f" % [noon_energy, midnight_energy])
		return
	if atmosphere.moon.light_energy <= 0.0:
		_fail("Moon fill must be lit at midnight")
		return

	# --- Clock sync wraps the absolute hour counter ------------------------
	atmosphere.sync_with_clock_hour(24 * 5 + 15)
	if absf(atmosphere.hour_of_day - 15.0) > 0.001:
		_fail("Absolute hour 135 should map to 15:00, got %f" % atmosphere.hour_of_day)
		return

	# --- Determinism: two rigs at the same hour share the same sun basis ---
	var twin: Node3D = _make_rig()
	twin.apply_quality("high")
	twin.set_hour(15.0)
	atmosphere.apply_quality("high")
	atmosphere.set_hour(15.0)
	if not atmosphere.sun.transform.basis.is_equal_approx(twin.sun.transform.basis):
		_fail("Two atmospheres at the same hour produced different sun angles")
		return
	if absf(atmosphere.sun.light_energy - twin.sun.light_energy) > 0.0001:
		_fail("Two atmospheres at the same hour produced different sun energy")
		return

	print("AUREXIS_ATMOSPHERE_SMOKE=", JSON.stringify(atmosphere.describe()))
	print("AUREXIS_ATMOSPHERE_SMOKE_OK")
	quit(0)

func _fail(message: String) -> void:
	push_error(message)
	quit(1)
