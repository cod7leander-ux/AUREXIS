extends CanvasLayer

signal city_pressed
signal market_pressed
signal save_pressed
signal load_pressed

var status_label: Label
var counts_label: Label
var city_button: Button
var market_button: Button
var save_button: Button
var load_button: Button

func _ready() -> void:
	var root := Control.new()
	root.name = "PortraitStrategicHud"
	root.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	root.mouse_filter = Control.MOUSE_FILTER_IGNORE
	add_child(root)
	var top_panel := PanelContainer.new()
	top_panel.set_anchors_preset(Control.PRESET_TOP_WIDE)
	top_panel.offset_bottom = 176.0
	top_panel.mouse_filter = Control.MOUSE_FILTER_IGNORE
	var top_style := StyleBoxFlat.new()
	top_style.bg_color = Color(0.015, 0.035, 0.065, 0.94)
	top_style.border_color = Color(0.72, 0.53, 0.20, 0.88)
	top_style.set_border_width_all(2)
	top_style.corner_radius_bottom_left = 22
	top_style.corner_radius_bottom_right = 22
	top_panel.add_theme_stylebox_override("panel", top_style)
	root.add_child(top_panel)
	var margin := MarginContainer.new()
	margin.mouse_filter = Control.MOUSE_FILTER_IGNORE
	margin.add_theme_constant_override("margin_left", 28)
	margin.add_theme_constant_override("margin_right", 28)
	margin.add_theme_constant_override("margin_top", 18)
	margin.add_theme_constant_override("margin_bottom", 18)
	top_panel.add_child(margin)
	var column := VBoxContainer.new()
	column.mouse_filter = Control.MOUSE_FILTER_IGNORE
	column.add_theme_constant_override("separation", 8)
	margin.add_child(column)
	var title := Label.new()
	title.text = "A U R E X I S   -   v1.0.0"
	title.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	title.add_theme_font_size_override("font_size", 28)
	title.add_theme_color_override("font_color", Color(0.96, 0.78, 0.36))
	column.add_child(title)
	counts_label = Label.new()
	counts_label.text = "Loading strategic database..."
	counts_label.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	counts_label.add_theme_font_size_override("font_size", 19)
	counts_label.add_theme_color_override("font_color", Color(0.72, 0.85, 0.91))
	column.add_child(counts_label)
	status_label = Label.new()
	status_label.text = "GODOT STRATEGIC COMMAND"
	status_label.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	status_label.add_theme_font_size_override("font_size", 16)
	status_label.add_theme_color_override("font_color", Color(0.45, 0.66, 0.73))
	column.add_child(status_label)
	var bottom := PanelContainer.new()
	bottom.set_anchors_preset(Control.PRESET_BOTTOM_WIDE)
	bottom.offset_top = -164.0
	bottom.mouse_filter = Control.MOUSE_FILTER_STOP
	var bottom_style := StyleBoxFlat.new()
	bottom_style.bg_color = Color(0.015, 0.035, 0.065, 0.94)
	bottom_style.border_color = Color(0.32, 0.58, 0.67, 0.72)
	bottom_style.set_border_width_all(2)
	bottom_style.corner_radius_top_left = 22
	bottom_style.corner_radius_top_right = 22
	bottom.add_theme_stylebox_override("panel", bottom_style)
	root.add_child(bottom)
	var action_column := VBoxContainer.new()
	action_column.alignment = BoxContainer.ALIGNMENT_CENTER
	action_column.add_theme_constant_override("separation", 8)
	bottom.add_child(action_column)
	var hint := Label.new()
	hint.mouse_filter = Control.MOUSE_FILTER_IGNORE
	hint.text = "STRATEGIC COMMAND   /   DRAG + PINCH MAP"
	hint.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	hint.add_theme_font_size_override("font_size", 14)
	hint.add_theme_color_override("font_color", Color(0.62, 0.76, 0.78))
	action_column.add_child(hint)
	var actions := HBoxContainer.new()
	actions.alignment = BoxContainer.ALIGNMENT_CENTER
	actions.add_theme_constant_override("separation", 10)
	action_column.add_child(actions)
	city_button = _action_button("CITY / BUILD", 190)
	city_button.disabled = true
	city_button.pressed.connect(func(): emit_signal("city_pressed"))
	actions.add_child(city_button)
	market_button = _action_button("FIGHTER MARKET", 210)
	market_button.disabled = true
	market_button.pressed.connect(func(): emit_signal("market_pressed"))
	actions.add_child(market_button)
	save_button = _action_button("SAVE", 125)
	save_button.disabled = true
	save_button.pressed.connect(func(): emit_signal("save_pressed"))
	actions.add_child(save_button)
	load_button = _action_button("LOAD", 125)
	load_button.pressed.connect(func(): emit_signal("load_pressed"))
	actions.add_child(load_button)

func _action_button(text: String, width: float) -> Button:
	var button := Button.new()
	button.text = text
	button.custom_minimum_size = Vector2(width, 76)
	button.add_theme_font_size_override("font_size", 17)
	return button

func set_campaign_active(active: bool) -> void:
	if city_button != null:
		city_button.disabled = not active
	if market_button != null:
		market_button.disabled = not active
	if save_button != null:
		save_button.disabled = not active

func set_status(text: String, color: Color = Color(0.45, 0.66, 0.73)) -> void:
	if status_label == null:
		return
	status_label.text = text
	status_label.add_theme_color_override("font_color", color)

func apply_world_report(report: Dictionary) -> void:
	var counts: Dictionary = report.get("counts", {})
	counts_label.text = "%d COUNTRIES   -   %d CITIES   -   %d UNITS   -   %d FACILITIES" % [
		int(counts.get("countries", 0)), int(counts.get("cities", 0)),
		int(counts.get("units", 0)), int(counts.get("buildings", 0)),
	]
	if bool(report.get("ok", false)):
		set_status("DATABASE VERIFIED   -   ALL PLAYABLE COUNTRIES LOADED", Color(0.35, 0.87, 0.59))
	else:
		set_status("DATA ERROR: %s" % str(report.get("errors", [])), Color(1.0, 0.35, 0.28))
