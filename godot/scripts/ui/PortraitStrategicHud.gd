extends CanvasLayer

signal city_pressed

var status_label: Label
var counts_label: Label
var city_button: Button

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
	status_label.text = "Godot migration - portrait strategic map"
	status_label.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	status_label.add_theme_font_size_override("font_size", 16)
	status_label.add_theme_color_override("font_color", Color(0.45, 0.66, 0.73))
	column.add_child(status_label)
	var bottom := PanelContainer.new()
	bottom.set_anchors_preset(Control.PRESET_BOTTOM_WIDE)
	bottom.offset_top = -136.0
	bottom.mouse_filter = Control.MOUSE_FILTER_STOP
	var bottom_style := StyleBoxFlat.new()
	bottom_style.bg_color = Color(0.015, 0.035, 0.065, 0.92)
	bottom_style.border_color = Color(0.32, 0.58, 0.67, 0.65)
	bottom_style.set_border_width_all(2)
	bottom_style.corner_radius_top_left = 22
	bottom_style.corner_radius_top_right = 22
	bottom.add_theme_stylebox_override("panel", bottom_style)
	root.add_child(bottom)
	var actions := HBoxContainer.new()
	actions.alignment = BoxContainer.ALIGNMENT_CENTER
	actions.add_theme_constant_override("separation", 18)
	bottom.add_child(actions)
	var hint := Label.new()
	hint.mouse_filter = Control.MOUSE_FILTER_IGNORE
	hint.text = "DRAG TO PAN  /  PINCH TO ZOOM"
	hint.vertical_alignment = VERTICAL_ALIGNMENT_CENTER
	hint.add_theme_font_size_override("font_size", 17)
	hint.add_theme_color_override("font_color", Color(0.78, 0.85, 0.82))
	actions.add_child(hint)
	city_button = Button.new()
	city_button.text = "CITY / BUILD"
	city_button.disabled = true
	city_button.custom_minimum_size = Vector2(230, 78)
	city_button.add_theme_font_size_override("font_size", 19)
	city_button.pressed.connect(func(): emit_signal("city_pressed"))
	actions.add_child(city_button)

func set_campaign_active(active: bool) -> void:
	if city_button != null:
		city_button.disabled = not active

func apply_world_report(report: Dictionary) -> void:
	var counts: Dictionary = report.get("counts", {})
	counts_label.text = "%d COUNTRIES   -   %d CITIES   -   %d UNITS   -   %d FACILITIES" % [
		int(counts.get("countries", 0)), int(counts.get("cities", 0)),
		int(counts.get("units", 0)), int(counts.get("buildings", 0)),
	]
	if bool(report.get("ok", false)):
		status_label.text = "DATABASE VERIFIED   -   ALL PLAYABLE COUNTRIES LOADED"
		status_label.add_theme_color_override("font_color", Color(0.35, 0.87, 0.59))
	else:
		status_label.text = "DATA ERROR: %s" % str(report.get("errors", []))
		status_label.add_theme_color_override("font_color", Color(1.0, 0.35, 0.28))
