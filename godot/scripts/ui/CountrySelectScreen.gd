extends CanvasLayer
# Portrait-first country select for all 177 playable countries.
# Lives inside the Godot migration so the next-gen client has a real entry
# point parity with the existing TypeScript menu, while rendering through
# standard Godot UI so Terrain3D, Jolt and Effekseer can be layered later.

signal country_chosen(country_id: String)

var query: String = ""
var filter: String = "all"
var _list: VBoxContainer = null
var _selected: String = ""
var _search: LineEdit = null
var _detail_label: Label = null

func _ready() -> void:
	var root := Control.new()
	root.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	root.mouse_filter = Control.MOUSE_FILTER_STOP
	add_child(root)
	var background := ColorRect.new()
	background.color = Color(0.015, 0.03, 0.055, 0.985)
	background.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	root.add_child(background)
	var margin := MarginContainer.new()
	margin.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	margin.add_theme_constant_override("margin_left", 24)
	margin.add_theme_constant_override("margin_right", 24)
	margin.add_theme_constant_override("margin_top", 48)
	margin.add_theme_constant_override("margin_bottom", 24)
	root.add_child(margin)
	var column := VBoxContainer.new()
	column.add_theme_constant_override("separation", 14)
	margin.add_child(column)
	var header := Label.new()
	header.text = "SELECT YOUR NATION"
	header.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	header.add_theme_color_override("font_color", Color(0.96, 0.78, 0.36))
	header.add_theme_font_size_override("font_size", 32)
	column.add_child(header)
	_search = LineEdit.new()
	_search.placeholder_text = "Search countries..."
	_search.text_changed.connect(_on_search_changed)
	column.add_child(_search)
	_detail_label = Label.new()
	_detail_label.text = "Pick a country to view its briefing"
	_detail_label.add_theme_color_override("font_color", Color(0.72, 0.85, 0.91))
	_detail_label.add_theme_font_size_override("font_size", 20)
	column.add_child(_detail_label)
	var scroll := ScrollContainer.new()
	scroll.size_flags_vertical = Control.SIZE_EXPAND_FILL
	column.add_child(scroll)
	_list = VBoxContainer.new()
	_list.add_theme_constant_override("separation", 8)
	scroll.add_child(_list)
	var start := Button.new()
	start.text = "DEPLOY"
	start.pressed.connect(_on_start_pressed)
	start.add_theme_font_size_override("font_size", 24)
	column.add_child(start)
	_populate()

func _populate() -> void:
	for child in _list.get_children():
		child.queue_free()
	var countries: Array = AurexisDataBridge.playable_countries()
	countries.sort_custom(func(a, b):
		var name_a := String(a.get("nameEnglish", a.get("id", "")))
		var name_b := String(b.get("nameEnglish", b.get("id", "")))
		return name_a.to_lower() < name_b.to_lower())
	for country in countries:
		if not country is Dictionary:
			continue
		var name := String(country.get("nameEnglish", country.get("id", "")))
		if query != "" and not name.to_lower().contains(query.to_lower()):
			continue
		if filter == "major" and not bool(country.get("isMajorPower", false)):
			continue
		var row := Button.new()
		row.text = "  %s" % name
		row.alignment = HORIZONTAL_ALIGNMENT_LEFT
		row.add_theme_font_size_override("font_size", 20)
		row.pressed.connect(func(): _select_country(country))
		_list.add_child(row)

func _select_country(country: Dictionary) -> void:
	_selected = String(country.get("id", ""))
	var capital := AurexisDataBridge.get_by_id("cities", String(country.get("capitalCityId", "")))
	var capital_name := String(capital.get("nameEnglish", capital.get("id", "?"))) if not capital.is_empty() else "?"
	_detail_label.text = "%s\nCAPITAL: %s\nPOWER TIER: %s" % [
		country.get("nameEnglish", country.get("id", "?")),
		capital_name,
		country.get("powerTier", "-"),
	]

func _on_search_changed(text: String) -> void:
	query = text
	_populate()

func _on_start_pressed() -> void:
	if _selected.is_empty():
		return
	emit_signal("country_chosen", _selected)
