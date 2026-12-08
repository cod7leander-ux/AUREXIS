extends CanvasLayer
# Portrait-first city production controller and screen. It exposes testable
# catalogue/purchase methods while the same methods drive the live buttons.

signal closed
signal order_submitted(result: Dictionary)

var production: Node = null
var economy: Node = null
var country_id: String = ""
var city_id: String = ""
var _root: Control = null
var _title: Label = null
var _resources: Label = null
var _catalogue: VBoxContainer = null
var _queue_list: VBoxContainer = null
var _status: Label = null

func _ready() -> void:
	layer = 30
	_build_ui()
	hide_screen()

func setup(production_service: Node, economy_service: Node) -> void:
	production = production_service
	economy = economy_service
	if production != null:
		if not production.production_queued.is_connected(_on_production_changed):
			production.production_queued.connect(_on_production_changed)
		if not production.production_progress.is_connected(_on_production_changed):
			production.production_progress.connect(_on_production_changed)
		if not production.production_completed.is_connected(_on_production_completed):
			production.production_completed.connect(_on_production_completed)

func open_city(target_country_id: String, target_city_id: String) -> bool:
	if production == null or economy == null:
		return false
	var city: Dictionary = production.city_states.get(target_city_id, {})
	if city.is_empty() or String(city.get("ownerId", "")) != target_country_id:
		return false
	country_id = target_country_id
	city_id = target_city_id
	if _root != null:
		_root.visible = true
	_refresh()
	return true

func hide_screen() -> void:
	if _root != null:
		_root.visible = false
	emit_signal("closed")

func catalog_entries(kind: String) -> Array[Dictionary]:
	var result: Array[Dictionary] = []
	if production == null or country_id.is_empty() or city_id.is_empty():
		return result
	var table_name := "units" if kind == "unit" else "buildings"
	for definition in _as_array(AurexisDataBridge.get_table(table_name)):
		if not definition is Dictionary:
			continue
		var def_id := String(definition.get("id", ""))
		if def_id.is_empty():
			continue
		var check: Dictionary = production.can_enqueue(country_id, city_id, kind, def_id)
		result.append({
			"kind": kind,
			"id": def_id,
			"label": _humanise(definition),
			"cost": Dictionary(definition.get("cost", {})).duplicate(true),
			"hours": maxf(1.0, float(definition.get("buildTimeHours", 1.0))),
			"available": bool(check.get("ok", false)),
			"reason": String(check.get("reason", "")),
		})
	result.sort_custom(func(a, b):
		if bool(a["available"]) != bool(b["available"]):
			return bool(a["available"])
		return String(a["label"]).to_lower() < String(b["label"]).to_lower()
	)
	return result

func purchase(kind: String, def_id: String) -> Dictionary:
	if production == null or country_id.is_empty() or city_id.is_empty():
		return {"ok": false, "reason": "screen_not_ready"}
	var result: Dictionary = production.enqueue(country_id, city_id, kind, def_id)
	emit_signal("order_submitted", result.duplicate(true))
	if _status != null:
		_status.text = "ORDER ACCEPTED" if bool(result.get("ok", false)) else "UNAVAILABLE: %s" % String(result.get("reason", "unknown")).replace("_", " ").to_upper()
	_refresh()
	return result

func queue_entries() -> Array[Dictionary]:
	var result: Array[Dictionary] = []
	if production == null:
		return result
	for entry in production.queue:
		if String(entry.get("cityId", "")) == city_id:
			result.append(entry.duplicate(true))
	return result

func _build_ui() -> void:
	_root = Control.new()
	_root.name = "CityProductionRoot"
	_root.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	_root.mouse_filter = Control.MOUSE_FILTER_STOP
	add_child(_root)
	var shade := ColorRect.new()
	shade.color = Color(0.006, 0.015, 0.028, 0.98)
	shade.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	_root.add_child(shade)
	var margin := MarginContainer.new()
	margin.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	margin.add_theme_constant_override("margin_left", 24)
	margin.add_theme_constant_override("margin_right", 24)
	margin.add_theme_constant_override("margin_top", 42)
	margin.add_theme_constant_override("margin_bottom", 26)
	_root.add_child(margin)
	var column := VBoxContainer.new()
	column.add_theme_constant_override("separation", 12)
	margin.add_child(column)
	var header := HBoxContainer.new()
	column.add_child(header)
	_title = Label.new()
	_title.text = "CITY PRODUCTION"
	_title.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	_title.add_theme_font_size_override("font_size", 28)
	_title.add_theme_color_override("font_color", Color(0.96, 0.78, 0.36))
	header.add_child(_title)
	var close := Button.new()
	close.text = "CLOSE"
	close.pressed.connect(hide_screen)
	header.add_child(close)
	_resources = Label.new()
	_resources.add_theme_font_size_override("font_size", 16)
	_resources.add_theme_color_override("font_color", Color(0.56, 0.82, 0.88))
	_resources.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	column.add_child(_resources)
	_status = Label.new()
	_status.text = "SELECT AN ITEM TO ADD IT TO THE LIVE QUEUE"
	_status.add_theme_color_override("font_color", Color(0.66, 0.74, 0.77))
	column.add_child(_status)
	var tabs := TabContainer.new()
	tabs.size_flags_vertical = Control.SIZE_EXPAND_FILL
	column.add_child(tabs)
	var catalogue_scroll := ScrollContainer.new()
	catalogue_scroll.name = "BUY"
	tabs.add_child(catalogue_scroll)
	_catalogue = VBoxContainer.new()
	_catalogue.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	_catalogue.add_theme_constant_override("separation", 8)
	catalogue_scroll.add_child(_catalogue)
	var queue_scroll := ScrollContainer.new()
	queue_scroll.name = "QUEUE"
	tabs.add_child(queue_scroll)
	_queue_list = VBoxContainer.new()
	_queue_list.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	_queue_list.add_theme_constant_override("separation", 8)
	queue_scroll.add_child(_queue_list)

func _refresh() -> void:
	if _root == null or city_id.is_empty():
		return
	var city_def := AurexisDataBridge.get_by_id("cities", city_id)
	_title.text = "%s  /  PRODUCTION" % _humanise(city_def).to_upper()
	var state: Variant = economy.get_state(country_id) if economy != null else null
	if state != null:
		_resources.text = "MONEY %.0f   MATERIALS %.0f   FUEL %.0f   AMMO %.0f   MANPOWER %.0f" % [state.amount("money"), state.amount("materials"), state.amount("fuel"), state.amount("ammunition"), state.amount("manpower")]
	_clear(_catalogue)
	for kind in ["unit", "building"]:
		var heading := Label.new()
		heading.text = "UNITS" if kind == "unit" else "FACILITIES"
		heading.add_theme_font_size_override("font_size", 21)
		heading.add_theme_color_override("font_color", Color(0.93, 0.68, 0.25))
		_catalogue.add_child(heading)
		for entry in catalog_entries(kind):
			_catalogue.add_child(_catalogue_row(entry))
	_clear(_queue_list)
	var entries := queue_entries()
	if entries.is_empty():
		var empty := Label.new()
		empty.text = "NO ACTIVE ORDERS"
		empty.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
		_queue_list.add_child(empty)
	else:
		for entry in entries:
			_queue_list.add_child(_queue_row(entry))

func _catalogue_row(entry: Dictionary) -> Control:
	var button := Button.new()
	var cost_text := _cost_text(Dictionary(entry.get("cost", {})))
	button.text = "%s\n%s  -  %.0f HOURS" % [String(entry.get("label", "")), cost_text, float(entry.get("hours", 0.0))]
	button.alignment = HORIZONTAL_ALIGNMENT_LEFT
	button.custom_minimum_size = Vector2(0, 78)
	button.add_theme_font_size_override("font_size", 18)
	button.disabled = not bool(entry.get("available", false))
	if button.disabled:
		button.tooltip_text = String(entry.get("reason", "unavailable")).replace("_", " ").capitalize()
	button.pressed.connect(purchase.bind(String(entry.get("kind", "")), String(entry.get("id", ""))))
	return button

func _queue_row(entry: Dictionary) -> Control:
	var panel := PanelContainer.new()
	var column := VBoxContainer.new()
	panel.add_child(column)
	var label := Label.new()
	label.text = "%s  /  %s" % [String(entry.get("defId", "")).trim_prefix("unit.").trim_prefix("building.").replace("_", " ").to_upper(), String(entry.get("kind", "")).to_upper()]
	column.add_child(label)
	var progress := ProgressBar.new()
	var total := maxf(1.0, float(entry.get("totalHours", 1.0)))
	progress.value = (1.0 - float(entry.get("remainingHours", 0.0)) / total) * 100.0
	progress.show_percentage = true
	column.add_child(progress)
	var cancel := Button.new()
	cancel.text = "CANCEL / 50% REFUND"
	cancel.pressed.connect(_cancel_order.bind(int(entry.get("id", 0))))
	column.add_child(cancel)
	return panel

func _cancel_order(order_id: int) -> void:
	if production != null and production.cancel(order_id, 0.5):
		_status.text = "ORDER CANCELLED - 50% REFUNDED"
	_refresh()

func _on_production_changed(_entry: Dictionary) -> void:
	_refresh()

func _on_production_completed(_entry: Dictionary, _result: Dictionary) -> void:
	_status.text = "PRODUCTION COMPLETE"
	_refresh()

func _cost_text(cost: Dictionary) -> String:
	var parts: Array[String] = []
	for key in cost.keys():
		var amount := float(cost[key])
		if amount > 0.0:
			parts.append("%s %.0f" % [String(key).to_upper(), amount])
	return "  ".join(parts) if not parts.is_empty() else "NO COST"

func _humanise(definition: Dictionary) -> String:
	var key := String(definition.get("nameKey", definition.get("id", "unknown")))
	var tail := key.get_slice(".", key.get_slice_count(".") - 1)
	return tail.replace("_", " ").capitalize()

func _as_array(value: Variant) -> Array:
	if value is Array:
		return value
	if value is Dictionary and value.has("items") and value["items"] is Array:
		return value["items"]
	return []

func _clear(container: Node) -> void:
	if container == null:
		return
	for child in container.get_children():
		child.queue_free()
