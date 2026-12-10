extends CanvasLayer
# Premium portrait-first strategic HUD. Keeps the map readable while exposing
# the live production, markets, save/load and graphics controls as thumb targets.

signal city_pressed
signal market_pressed
signal missile_pressed
signal save_pressed
signal load_pressed
signal quality_requested(tier: String)

const TacticalUiTheme = preload("res://scripts/ui/TacticalUiTheme.gd")
const QUALITY_ORDER: Array[String] = ["low", "medium", "high", "ultra"]

var status_label: Label
var counts_label: Label
var city_button: Button
var market_button: Button
var missile_button: Button
var save_button: Button
var load_button: Button
var quality_button: Button
var _quality: String = "high"

func _ready() -> void:
	layer = 20
	var root := Control.new()
	root.name = "PortraitStrategicHud"
	root.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	root.mouse_filter = Control.MOUSE_FILTER_IGNORE
	add_child(root)
	_build_top_command(root)
	_build_bottom_dock(root)

func _build_top_command(root: Control) -> void:
	var frame := PanelContainer.new()
	frame.name = "TopCommandFrame"
	frame.set_anchors_preset(Control.PRESET_TOP_WIDE)
	frame.offset_left = 12.0
	frame.offset_right = -12.0
	frame.offset_top = 10.0
	frame.offset_bottom = 190.0
	frame.mouse_filter = Control.MOUSE_FILTER_IGNORE
	frame.add_theme_stylebox_override("panel", TacticalUiTheme.panel_style(TacticalUiTheme.BORDER_GOLD, 24, Color(0.010, 0.026, 0.049, 0.955)))
	root.add_child(frame)
	var margin := MarginContainer.new()
	margin.mouse_filter = Control.MOUSE_FILTER_IGNORE
	margin.add_theme_constant_override("margin_left", 20)
	margin.add_theme_constant_override("margin_right", 20)
	margin.add_theme_constant_override("margin_top", 14)
	margin.add_theme_constant_override("margin_bottom", 14)
	frame.add_child(margin)
	var column := VBoxContainer.new()
	column.mouse_filter = Control.MOUSE_FILTER_IGNORE
	column.add_theme_constant_override("separation", 7)
	margin.add_child(column)
	var title_row := HBoxContainer.new()
	title_row.mouse_filter = Control.MOUSE_FILTER_IGNORE
	column.add_child(title_row)
	var crest := Label.new()
	crest.text = "◆"
	TacticalUiTheme.apply_body(crest, 23, TacticalUiTheme.CYAN)
	title_row.add_child(crest)
	var title := Label.new()
	title.text = "A U R E X I S"
	title.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	title.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	TacticalUiTheme.apply_title(title, 27)
	title_row.add_child(title)
	var version := Label.new()
	version.text = "v1.0.0"
	TacticalUiTheme.apply_body(version, 14, TacticalUiTheme.MUTED)
	version.vertical_alignment = VERTICAL_ALIGNMENT_CENTER
	title_row.add_child(version)
	counts_label = Label.new()
	counts_label.name = "StrategicCounts"
	counts_label.text = "VERIFYING STRATEGIC DATABASE"
	counts_label.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	TacticalUiTheme.apply_body(counts_label, 17, Color(0.74, 0.89, 0.94))
	column.add_child(counts_label)
	var divider := HSeparator.new()
	divider.modulate = Color(0.48, 0.70, 0.77, 0.55)
	column.add_child(divider)
	status_label = Label.new()
	status_label.name = "CommandStatus"
	status_label.text = "GODOT STRATEGIC COMMAND"
	status_label.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	status_label.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	TacticalUiTheme.apply_body(status_label, 15, TacticalUiTheme.MUTED)
	column.add_child(status_label)

func _build_bottom_dock(root: Control) -> void:
	var frame := PanelContainer.new()
	frame.name = "BottomCommandDock"
	frame.set_anchors_preset(Control.PRESET_BOTTOM_WIDE)
	frame.offset_left = 10.0
	frame.offset_right = -10.0
	frame.offset_top = -270.0
	frame.offset_bottom = -10.0
	frame.mouse_filter = Control.MOUSE_FILTER_STOP
	frame.add_theme_stylebox_override("panel", TacticalUiTheme.panel_style(TacticalUiTheme.BORDER_CYAN, 24, Color(0.010, 0.028, 0.050, 0.965)))
	root.add_child(frame)
	var margin := MarginContainer.new()
	margin.add_theme_constant_override("margin_left", 12)
	margin.add_theme_constant_override("margin_right", 12)
	margin.add_theme_constant_override("margin_top", 10)
	margin.add_theme_constant_override("margin_bottom", 10)
	frame.add_child(margin)
	var column := VBoxContainer.new()
	column.alignment = BoxContainer.ALIGNMENT_CENTER
	column.add_theme_constant_override("separation", 8)
	margin.add_child(column)
	var hint := Label.new()
	hint.text = "STRATEGIC COMMAND  •  DRAG MAP  •  PINCH TO ZOOM"
	hint.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	TacticalUiTheme.apply_body(hint, 13, Color(0.55, 0.75, 0.80))
	column.add_child(hint)
	var primary := GridContainer.new()
	primary.columns = 2
	primary.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	primary.add_theme_constant_override("h_separation", 8)
	primary.add_theme_constant_override("v_separation", 8)
	column.add_child(primary)
	city_button = _action_button("▣  CITY / BUILD", TacticalUiTheme.BORDER_GOLD)
	city_button.disabled = true
	city_button.pressed.connect(_emit_city)
	primary.add_child(city_button)
	market_button = _action_button("✦  FIGHTER MARKET", TacticalUiTheme.BORDER_CYAN)
	market_button.disabled = true
	market_button.pressed.connect(_emit_market)
	primary.add_child(market_button)
	missile_button = _action_button("➤  MISSILE COMMAND", TacticalUiTheme.RED)
	missile_button.disabled = true
	missile_button.pressed.connect(_emit_missile)
	primary.add_child(missile_button)
	quality_button = _action_button("QUALITY  HIGH", TacticalUiTheme.BORDER_CYAN)
	quality_button.pressed.connect(_cycle_quality)
	primary.add_child(quality_button)
	var secondary := HBoxContainer.new()
	secondary.alignment = BoxContainer.ALIGNMENT_CENTER
	secondary.add_theme_constant_override("separation", 8)
	column.add_child(secondary)
	save_button = _compact_button("SAVE")
	save_button.disabled = true
	save_button.pressed.connect(_emit_save)
	secondary.add_child(save_button)
	load_button = _compact_button("LOAD")
	load_button.pressed.connect(_emit_load)
	secondary.add_child(load_button)

func _action_button(text: String, accent: Color) -> Button:
	var button := Button.new()
	button.text = text
	button.custom_minimum_size = Vector2(0, 58)
	button.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	TacticalUiTheme.apply_button(button, accent)
	return button

func _compact_button(text: String) -> Button:
	var button := Button.new()
	button.text = text
	button.custom_minimum_size = Vector2(132, 50)
	TacticalUiTheme.apply_button(button, TacticalUiTheme.BORDER_CYAN)
	return button

func _emit_city() -> void:
	city_pressed.emit()

func _emit_market() -> void:
	market_pressed.emit()

func _emit_missile() -> void:
	missile_pressed.emit()

func _emit_save() -> void:
	save_pressed.emit()

func _emit_load() -> void:
	load_pressed.emit()

func _cycle_quality() -> void:
	var index := QUALITY_ORDER.find(_quality)
	_quality = QUALITY_ORDER[(index + 1) % QUALITY_ORDER.size()]
	_update_quality_label()
	quality_requested.emit(_quality)

func set_quality(tier: String) -> void:
	if QUALITY_ORDER.has(tier):
		_quality = tier
	_update_quality_label()

func quality_tier() -> String:
	return _quality

func _update_quality_label() -> void:
	if quality_button != null:
		quality_button.text = "QUALITY  %s" % _quality.to_upper()

func set_campaign_active(active: bool) -> void:
	if city_button != null:
		city_button.disabled = not active
	if market_button != null:
		market_button.disabled = not active
	if missile_button != null:
		missile_button.disabled = not active
	if save_button != null:
		save_button.disabled = not active

func set_status(text: String, color: Color = TacticalUiTheme.MUTED) -> void:
	if status_label == null:
		return
	status_label.text = text
	status_label.add_theme_color_override("font_color", color)

func apply_world_report(report: Dictionary) -> void:
	var counts: Dictionary = report.get("counts", {})
	counts_label.text = "%d COUNTRIES  •  %d CITIES  •  %d UNITS  •  %d FACILITIES" % [
		int(counts.get("countries", 0)), int(counts.get("cities", 0)),
		int(counts.get("units", 0)), int(counts.get("buildings", 0)),
	]
	if bool(report.get("ok", false)):
		set_status("DATABASE VERIFIED  •  ALL PLAYABLE COUNTRIES LOADED", TacticalUiTheme.GREEN)
	else:
		set_status("DATA ERROR: %s" % str(report.get("errors", [])), TacticalUiTheme.RED)
