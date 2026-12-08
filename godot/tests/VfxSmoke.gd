extends SceneTree
# Headless contract for weapon-driven VFX classification, quality budgets and
# pooled runtime construction. Rendering itself is intentionally not asserted.
#
# Scripts are loaded at runtime (not preloaded) because the --script entry
# point is compiled before autoload identifiers such as AurexisDataBridge are
# registered; every other green smoke test follows the same pattern.

func _initialize() -> void:
	var bridge: Node = load("res://scripts/data/AurexisDataBridge.gd").new()
	bridge.name = "AurexisDataBridge"
	root.add_child(bridge)
	bridge.load_all(true)
	var library: Script = load("res://scripts/world/StrategicVfxLibrary.gd")
	var vfx_script: Script = load("res://scripts/world/StrategicImpactVfx.gd")
	if library == null or vfx_script == null:
		_fail("VFX scripts failed to load")
		return
	var missile: Dictionary = bridge.get_by_id("weapons", "weapon.sam.long")
	var artillery: Dictionary = bridge.get_by_id("weapons", "weapon.artillery.155")
	var water: Dictionary = bridge.get_by_id("weapons", "weapon.torpedo")
	var cannon: Dictionary = bridge.get_by_id("weapons", "weapon.cannon.120")
	if String(library.call("effect_for_weapon", missile)) != "missile":
		_fail("SAM did not select missile VFX")
		return
	if String(library.call("effect_for_weapon", artillery)) != "artillery":
		_fail("Artillery did not select artillery VFX")
		return
	if String(library.call("effect_for_weapon", water)) != "water":
		_fail("Torpedo did not select water VFX")
		return
	if String(library.call("effect_for_weapon", cannon)) != "impact":
		_fail("Cannon did not select direct impact VFX")
		return
	var low: Dictionary = library.call("quality_profile", "low")
	var ultra: Dictionary = library.call("quality_profile", "ultra")
	if int(low["pool"]) >= int(ultra["pool"]) or int(low["particles"]) >= int(ultra["particles"]):
		_fail("VFX budgets do not increase with quality")
		return
	if bool(low["trails"]) or not bool(ultra["trails"]):
		_fail("Trail quality gate is wrong")
		return
	var vfx: Node3D = vfx_script.new()
	root.add_child(vfx)
	vfx.apply_quality("low")
	var description: Dictionary = vfx.describe()
	if description.get("quality", "") != "low" or int(description.get("effectFamilies", 0)) != 5:
		_fail("Live VFX node did not construct five low-quality pools: %s" % description)
		return
	vfx.apply_quality("ultra")
	description = vfx.describe()
	if int(description.get("poolPerEffect", 0)) != int(ultra["pool"]):
		_fail("Live VFX node did not apply ultra budget")
		return
	print("AUREXIS_VFX_SMOKE=", JSON.stringify(description))
	print("AUREXIS_VFX_SMOKE_OK")
	quit(0)

func _fail(message: String) -> void:
	push_error(message)
	quit(1)
