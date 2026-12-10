extends SceneTree
# Headless contract for the premium portrait HUD shell.

func _initialize() -> void:
	var hud: CanvasLayer = load("res://scripts/ui/PortraitStrategicHud.gd").new()
	root.add_child(hud)
	await process_frame
	var quality_events: Array[String] = []
	hud.quality_requested.connect(func(tier: String) -> void:
		quality_events.append(tier)
	)
	hud.apply_world_report({
		"ok": true,
		"counts": {"countries": 177, "cities": 210, "units": 68, "buildings": 32},
	})
	if hud.counts_label == null or not hud.counts_label.text.contains("177 COUNTRIES"):
		_fail("HUD did not render verified world counts: %s" % (hud.counts_label.text if hud.counts_label != null else "missing"))
		return
	if hud.city_button == null or hud.market_button == null or hud.quality_button == null:
		_fail("HUD did not create the primary portrait controls")
		return
	if not hud.city_button.disabled or not hud.market_button.disabled or not hud.save_button.disabled:
		_fail("Campaign controls must start disabled before a country is selected")
		return
	hud.set_campaign_active(true)
	if hud.city_button.disabled or hud.market_button.disabled or hud.save_button.disabled:
		_fail("Campaign controls did not become active after campaign start")
		return
	hud.set_quality("high")
	if hud.quality_tier() != "high" or not hud.quality_button.text.contains("HIGH"):
		_fail("HUD did not expose initial graphics quality")
		return
	hud.quality_button.pressed.emit()
	if quality_events.is_empty() or quality_events[0] != "ultra":
		_fail("Quality button did not emit the next tier: %s" % quality_events)
		return
	if hud.quality_tier() != "ultra":
		_fail("HUD did not store the cycled quality tier")
		return
	hud.set_status("TACTICAL UI ONLINE", Color(0.1, 0.9, 0.5))
	if hud.status_label == null or hud.status_label.text != "TACTICAL UI ONLINE":
		_fail("HUD status label did not update")
		return
	print("AUREXIS_PORTRAIT_HUD_SMOKE=", JSON.stringify({"quality": hud.quality_tier(), "controls": 5}))
	print("AUREXIS_PORTRAIT_HUD_SMOKE_OK")
	quit(0)

func _fail(message: String) -> void:
	push_error(message)
	quit(1)
