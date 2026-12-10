extends CanvasLayer
# Portrait-first city production controller and screen. It exposes testable
# catalogue/purchase methods while the same methods drive the live buttons.

signal closed
signal order_submitted(result: Dictionary)

const TacticalUiTheme = preload("res://scripts/ui/TacticalUiTheme.gd")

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
	for definition_value in _as_array(AurexisDataBridge.get_table(table_name)):
		if not (definition_value is Dictionary):
			continue
		var definition: Dictionary = definition_value
		var def_id := String(definition.get("id", ""))
		if def_id.is_empty():
			continue
		var check: Dictionary = production.can_enqueue(country_id, city_id, kind, def_id)
		result.append({
			"kind": kind,
			"id": def_id,
			"label": _humanise(definition),
			"category": String(definition.get("category", definition.get("role", kind))).replace("_", " ").to_upper(),
			"cost": Dictionary(definition.get("cost", {})).duplicate(true),
			"hours": maxf(1.0, float(definition.get("buildTimeHours", 1.0))),
			"available": bool(check.get("ok", false)),
			"reason": String(check.get("reason", "")),
		})
	result.sort_custom(Callable(self, "_catalogue_before"))
	return result

func _catalogue_before(a: Dictionary, b: Dictionary) -> bool:
	if bool(a.get("available", false)) != bool(b.get("available", false)):
		return bool(a.get("available", false))
	return String(a.get("label", "")).to_lower() < String(b.get("label", "")).to_lower()

func purchase(kind: String, def_id: String) -> Dictionary:
	if production == null or country_id.is_empty() or city_id.is_empty():
		return {"ok": false, "reason": "screen_not_ready"}
	var result: Dictionary = production.enqueue(country_id, city_id, kind, def_id)
	emit_signal("order_submitted", result.duplicate(true))
	if _status != null:
		_status.text = "ORDER ACCEPTED" if bool(result.get("ok", false)) else "UNAVAILABLE: %s" % String(result.get("reason", "unknown")).replace("_", " ").to_upper()
		_status.add_theme_color_override("font_color", TacticalUiTheme.GREEN if bool(result.get("ok", false)) else TacticalUiTheme.RED)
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
	shade.color = Color(0.004, 0.012, 0.026, 0.985)
	shade.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	_root.add_child(shade)
	var margin := MarginContainer.new()
	margin.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	margin.add_theme_constant_override("margin_left", 18)
	margin.add_theme_constant_override("margin_right", 18)
	margin.add_theme_constant_override("margin_top", 28)
	margin.add_theme_constant_override("margin_bottom", 18)
	_root.add_child(margin)
	var frame := PanelContainer.new()
	frame.add_theme_stylebox_override("panel", TacticalUiTheme.panel_style(TacticalUiTheme.BORDER_GOLD, 22, TacticalUiTheme.PANEL))
	margin.add_child(frame)
	var inner := MarginContainer.new()
	inner.add_theme_constant_override("margin_left", 16)
	inner.add_theme_constant_override("margin_right", 16)
	inner.add_theme_constant_override("margin_top", 14)
	inner.add_theme_constant_override("margin_bottom", 14)
	frame.add_child(inner)
	var column := VBoxContainer.new()
	column.add_theme_constant_override("separation", 10)
	inner.add_child(column)
	var header := HBoxContainer.new()
	column.add_child(header)
	_title = Label.new()
	_title.text = "CITY PRODUCTION"
	_title.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	TacticalUiTheme.apply_title(_title, 27)
	header.add_child(_title)
	var close := Button.new()
	close.text = "CLOSE"
	close.custom_minimum_size = Vector2(116, 52)
	TacticalUiTheme.apply_button(close, TacticalUiTheme.BORDER_GOLD)
	close.pressed.connect(hide_screen)
	header.add_child(close)
	_resources = Label.new()
	_resources.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	TacticalUiTheme.apply_body(_resources, 15, TacticalUiTheme.CYAN)
	column.add_child(_resources)
	_status = Label.new()
	_status.text = "SELECT A UNIT OR FACILITY TO ADD IT TO THE LIVE QUEUE"
	TacticalUiTheme.apply_body(_status, 14, TacticalUiTheme.MUTED)
	column.add_child(_status)
	var tabs := TabContainer.new()
	tabs.size_flags_vertical = Control.SIZE_EXPAND_FILL
	TacticalUiTheme.apply_tabs(tabs)
	column.add_child(tabs)
	var catalogue_scroll := ScrollContainer.new()
	catalogue_scroll.name = "BUY"
	tabs.add_child(catalogue_scroll)
	_catalogue = VBoxContainer.new()
	_catalogue.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	_catalogue.add_theme_constant_override("separation", 10)
	catalogue_scroll.add_child(_catalogue)
	var queue_scroll := ScrollContainer.new()
	queue_scroll.name = "QUEUE"
	tabs.add_child(queue_scroll)
	_queue_list = VBoxContainer.new()
	_queue_list.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	_queue_list.add_theme_constant_override("separation", 10)
	queue_scroll.add_child(_queue_list)

func _refresh() -> void:
	if _root == null or city_id.is_empty():
		return
	var city_def := AurexisDataBridge.get_by_id("cities", city_id)
	_title.text = "%s / PRODUCTION" % _humanise(city_def).to_upper()
	var state: Variant = economy.get_state(country_id) if economy != null else null
	if state != null:
		_resources.text = "MONEY %.0f   MATERIALS %.0f   FUEL %.0f   AMMO %.0f   MANPOWER %.0f" % [state.amount("money"), state.amount("materials"), state.amount("fuel"), state.amount("ammunition"), state.amount("manpower")]
	_clear(_catalogue)
	for kind in ["unit", "building"]:
		_catalogue.add_child(TacticalUiTheme.make_section_label("UNITS" if kind == "unit" else "FACILITIES"))
		for entry in catalog_entries(kind):
			_catalogue.add_child(_catalogue_row(entry))
	_clear(_queue_list)
	var entries := queue_entries()
	if entries.is_empty():
		var empty := Label.new()
		empty.text = "NO ACTIVE ORDERS"
		empty.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
		TacticalUiTheme.apply_body(empty, 16, TacticalUiTheme.MUTED)
		_queue_list.add_child(empty)
	else:
		for entry in entries:
			_queue_list.add_child(_queue_row(entry))

func _catalogue_row(entry: Dictionary) -> Control:
	var panel := PanelContainer.new()
	panel.add_theme_stylebox_override("panel", TacticalUiTheme.card_style(TacticalUiTheme.CYAN if bool(entry.get("available", false)) else TacticalUiTheme.MUTED, bool(entry.get("available", false))))
	var row := HBoxContainer.new()
	row.add_theme_constant_override("separation", 12)
	panel.add_child(row)
	var icon := Label.new()
	icon.text = "⚙" if String(entry.get("kind", "")) == "building" else "◆"
	icon.custom_minimum_size = Vector2(48, 70)
	icon.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	icon.vertical_alignment = VERTICAL_ALIGNMENT_CENTER
	TacticalUiTheme.apply_body(icon, 28, TacticalUiTheme.GOLD)
	row.add_child(icon)
	var text := VBoxContainer.new()
	text.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	row.add_child(text)
	var title := Label.new()
	title.text = String(entry.get("label", "")).to_upper()
	TacticalUiTheme.apply_body(title, 18, Color(0.88, 0.98, 1.0))
	text.add_child(title)
	var meta := Label.new()
	meta.text = "%s   %.0f HOURS" % [String(entry.get("category", "")), float(entry.get("hours", 0.0))]
	TacticalUiTheme.apply_body(meta, 13, TacticalUiTheme.MUTED)
	text.add_child(meta)
	var cost := Label.new()
	cost.text = _cost_text(Dictionary(entry.get("cost", {})))
	TacticalUiTheme.apply_body(cost, 13, TacticalUiTheme.CYAN)
	text.add_child(cost)
	var button := Button.new()
	button.text = "BUY" if bool(entry.get("available", false)) else String(entry.get("reason", "LOCKED")).replace("_", " ").to_upper()
	button.custom_minimum_size = Vector2(108, 70)
	button.disabled = not bool(entry.get("available", false))
	TacticalUiTheme.apply_button(button, TacticalUiTheme.GOLD if bool(entry.get("available", false)) else TacticalUiTheme.MUTED)
	button.pressed.connect(purchase.bind(String(entry.get("kind", "")), String(entry.get("id", ""))))
	row.add_child(button)
	return panel

func _queue_row(entry: Dictionary) -> Control:
	var panel := PanelContainer.new()
	panel.add_theme_stylebox_override("panel", TacticalUiTheme.card_style(TacticalUiTheme.BORDER_GOLD, true))
	var column := VBoxContainer.new()
	panel.add_child(column)
	var label := Label.new()
	label.text = "%s  /  %s" % [String(entry.get("defId", "")).trim_prefix("unit.").trim_prefix("building.").replace("_", " ").to_upper(), String(entry.get("kind", "")).to_upper()]
	TacticalUiTheme.apply_body(label, 17, Color(0.90, 0.98, 1.0))
	column.add_child(label)
	var progress := ProgressBar.new()
	var total := maxf(1.0, float(entry.get("totalHours", 1.0)))
	progress.value = (1.0 - float(entry.get("remainingHours", 0.0)) / total) * 100.0
	progress.show_percentage = true
	TacticalUiTheme.apply_progress(progress)
	column.add_child(progress)
	var cancel := Button.new()
	cancel.text = "CANCEL / 50% REFUND"
	TacticalUiTheme.apply_button(cancel, TacticalUiTheme.RED)
	cancel.pressed.connect(_cancel_order.bind(int(entry.get("id", 0))))
	column.add_child(cancel)
	return panel

func _cancel_order(order_id: int) -> void:
	if production != null and production.cancel(order_id, 0.5):
		_status.text = "ORDER CANCELLED - 50% REFUNDED"
		_status.add_theme_color_override("font_color", TacticalUiTheme.GOLD)
	_refresh()

func _on_production_changed(_entry: Dictionary) -> void:
	_refresh()

func _on_production_completed(_entry: Dictionary, _result: Dictionary) -> void:
	_status.text = "PRODUCTION COMPLETE"
	_status.add_theme_color_override("font_color", TacticalUiTheme.GREEN)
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
