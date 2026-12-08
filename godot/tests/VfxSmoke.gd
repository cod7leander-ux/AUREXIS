extends SceneTree
# Headless contract for weapon-driven VFX classification, quality budgets and
# pooled runtime construction. Rendering itself is intentionally not asserted.

const Library = preload("res://scripts/world/StrategicVfxLibrary.gd")
const Vfx = preload("res://scripts/world/StrategicImpactVfx.gd")

func _initialize() -> void:
	var bridge: Node = load("res://scripts/data/AurexisDataBridge.gd").new()
	bridge.name = "AurexisDataBridge"
	root.add_child(bridge)
	bridge.load_all(true)
	var missile: Dictionary = bridge.get_by_id("weapons", "weapon.sam.long")
	var artillery: Dictionary = bridge.get_by_id("weapons", "weapon.artillery.155")
	var water: Dictionary = bridge.get_by_id("weapons", "weapon.torpedo")
	var cannon: Dictionary = bridge.get_by_id("weapons", "weapon.cannon.120")
	if Library.effect_for_weapon(missile) != Library.EFFECT_MISSILE:
		_fail("SAM did not select missile VFX")
		return
	if Library.effect_for_weapon(artillery) != Library.EFFECT_ARTILLERY:
		_fail("Artillery did not select artillery VFX")
		return
	if Library.effect_for_weapon(water) != Library.EFFECT_WATER:
		_fail("Torpedo did not select water VFX")
		return
	if Library.effect_for_weapon(cannon) != Library.EFFECT_IMPACT:
		_fail("Cannon did not select direct impact VFX")
		return
	var low: Dictionary = Library.quality_profile("low")
	var ultra: Dictionary = Library.quality_profile("ultra")
	if int(low["pool"]) >= int(ultra["pool"]) or int(low["particles"]) >= int(ultra["particles"]):
		_fail("VFX budgets do not increase with quality")
		return
	if bool(low["trails"]) or not bool(ultra["trails"]):
		_fail("Trail quality gate is wrong")
		return
	var vfx: Node3D = Vfx.new()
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
