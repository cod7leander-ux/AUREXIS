extends RefCounted
# Pure, deterministic classification and quality budgets for strategic combat VFX.
# Weapon data remains authoritative: vfxId/category/roleTag select the visual family.

const EFFECT_IMPACT := "impact"
const EFFECT_MISSILE := "missile"
const EFFECT_ARTILLERY := "artillery"
const EFFECT_WATER := "water"
const EFFECT_DESTRUCTION := "destruction"

static func effect_for_weapon(weapon: Dictionary) -> String:
	var vfx_id := String(weapon.get("vfxId", ""))
	var category := String(weapon.get("category", ""))
	if vfx_id.contains("water") or category == "torpedo":
		return EFFECT_WATER
	if vfx_id.contains("missile") or category in ["sam", "aam", "ashm", "atgm"]:
		return EFFECT_MISSILE
	if category in ["artillery", "rocketArtillery", "bomb"] or vfx_id.contains("explosion"):
		return EFFECT_ARTILLERY
	return EFFECT_IMPACT

static func quality_profile(tier: String) -> Dictionary:
	match tier:
		"low":
			return {"pool": 10, "particles": 18, "trails": false, "smoke": false}
		"medium":
			return {"pool": 18, "particles": 30, "trails": true, "smoke": false}
		"ultra":
			return {"pool": 40, "particles": 72, "trails": true, "smoke": true}
		_:
			return {"pool": 28, "particles": 48, "trails": true, "smoke": true}

static func effect_scale(effect: String, damage: float) -> float:
	var base := clampf(damage / 120.0, 0.28, 1.8)
	match effect:
		EFFECT_MISSILE:
			return base * 1.15
		EFFECT_ARTILLERY:
			return base * 1.4
		EFFECT_WATER:
			return base * 1.25
		EFFECT_DESTRUCTION:
			return maxf(2.2, base * 2.0)
		_:
			return base

static func color_for_effect(effect: String) -> Color:
	match effect:
		EFFECT_MISSILE:
			return Color(1.0, 0.78, 0.36, 1.0)
		EFFECT_ARTILLERY:
			return Color(1.0, 0.38, 0.12, 1.0)
		EFFECT_WATER:
			return Color(0.55, 0.88, 1.0, 0.9)
		EFFECT_DESTRUCTION:
			return Color(1.0, 0.24, 0.08, 1.0)
		_:
			return Color(1.0, 0.65, 0.25, 1.0)
