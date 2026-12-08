extends CanvasLayer
# Portrait-first country select. Every playable country in the catalogue is
# listed; nothing is filtered out, so all 177 nations stay selectable, exactly
# like the TypeScript client.
#
# Display names come from the shipped "nameKey" field (there is no English name
# column in the data), so the id suffix is humanised until the Godot locale
# tables land.

signal country_chosen(country_id: String)

var query: String = ""
var selected_id: String = ""
var _list: VBoxContainer = null
var _detail: Label = null
var _count_label: Label = null
var _deploy: Button = null

func _ready() -> void:
	layer = 20
	var root := Control.new()
	root.name = "CountrySelectRoot"
	root.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	root.mouse_filter = Control.MOUSE_FILTER_STOP
	add_child(root)
	var background := ColorRect.new()
	background.color = Color(0.012, 0.028, 0.052, 0.98)
	background.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	background.mouse_filter = Control.MOUSE_FILTER_IGNORE
	root.add_child(background)
	var margin := MarginContainer.new()
	margin.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	margin.add_theme_constant_override("margin_left", 26)
	margin.add_theme_constant_override("margin_right", 26)
	margin.add_theme_constant_override("margin_top", 54)
	margin.add_theme_constant_override("margin_bottom", 30)
	root.add_child(margin)
	var column := VBoxContainer.new()
	column.add_theme_constant_override("separation", 14)
	margin.add_child(column)
	var header := Label.new()
	header.text = "SELECT YOUR NATION"
	header.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	header.add_theme_color_override("font_color", Color(0.96, 0.78, 0.36))
	header.add_theme_font_size_override("font_size", 34)
	column.add_child(header)
	_count_label = Label.new()
	_count_label.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	_count_label.add_theme_color_override("font_color", Color(0.52, 0.70, 0.78))
	_count_label.add_theme_font_size_override("font_size", 17)
	column.add_child(_count_label)
	var search := LineEdit.new()
	search.placeholder_text = "Search nations"
	search.text_changed.connect(_on_search_changed)
	column.add_child(search)
	_detail = Label.new()
	_detail.text = "Pick a nation to read its briefing"
	_detail.add_theme_color_override("font_color", Color(0.74, 0.86, 0.92))
	_detail.add_theme_font_size_override("font_size", 19)
	_detail.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	column.add_child(_detail)
	var scroll := ScrollContainer.new()
	scroll.size_flags_vertical = Control.SIZE_EXPAND_FILL
	column.add_child(scroll)
	_list = VBoxContainer.new()
	_list.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	_list.add_theme_constant_override("separation", 6)
	scroll.add_child(_list)
	_deploy = Button.new()
	_deploy.text = "DEPLOY"
	_deploy.disabled = true
	_deploy.add_theme_font_size_override("font_size", 24)
	_deploy.pressed.connect(_on_deploy_pressed)
	column.add_child(_deploy)
	_populate()

func humanise(country: Dictionary) -> String:
	var key := String(country.get("nameKey", country.get("id", "")))
	var tail := key.get_slice(".", key.get_slice_count(".") - 1)
	return tail.replace("_", " ").capitalize()

func _populate() -> void:
	for child in _list.get_children():
		child.queue_free()
	var countries: Array = AurexisDataBridge.playable_countries()
	var rows: Array = []
	for country in countries:
		if country is Dictionary:
			rows.append({"country": country, "label": humanise(country)})
	rows.sort_custom(func(a, b): return String(a["label"]).to_lower() < String(b["label"]).to_lower())
	var shown := 0
	for row in rows:
		var label := String(row["label"])
		if not query.is_empty() and not label.to_lower().contains(query.to_lower()):
			continue
		var country: Dictionary = row["country"]
		var button := Button.new()
		button.text = "  %s" % label
		button.alignment = HORIZONTAL_ALIGNMENT_LEFT
		button.add_theme_font_size_override("font_size", 20)
		button.pressed.connect(_select_country.bind(country, label))
		_list.add_child(button)
		shown += 1
	_count_label.text = "%d OF %d NATIONS SHOWN" % [shown, rows.size()]

func _select_country(country: Dictionary, label: String) -> void:
	selected_id = String(country.get("id", ""))
	_deploy.disabled = selected_id.is_empty()
	var capital: Dictionary = AurexisDataBridge.get_by_id("cities", String(country.get("capitalCityId", "")))
	var capital_name := "unknown"
	if not capital.is_empty():
		var key := String(capital.get("nameKey", capital.get("id", "")))
		capital_name = key.get_slice(".", key.get_slice_count(".") - 1).replace("_", " ").capitalize()
	var population := float(country.get("population", 0.0)) / 1000000.0
	_detail.text = "%s\nCAPITAL: %s\nPOPULATION: %.1fM\nGOVERNMENT: %s" % [
		label.to_upper(), capital_name, population,
		String(country.get("government", "unknown")).replace("_", " ").to_upper(),
	]

func _on_search_changed(text: String) -> void:
	query = text
	_populate()

func _on_deploy_pressed() -> void:
	if selected_id.is_empty():
		return
	emit_signal("country_chosen", selected_id)
	queue_free()
