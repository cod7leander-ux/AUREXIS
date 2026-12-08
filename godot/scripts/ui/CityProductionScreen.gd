extends CanvasLayer
# Portrait-first city production sheet wired directly to AurexisProduction.

signal closed

var production: Node
var economy: Node
var country_id := ""
var city_id := ""
var _root: Control
var _title: Label
var _resources: Label
var _tabs: HBoxContainer
var _catalog: VBoxContainer
var _queue: VBoxContainer
var _notice: Label
var _kind := "unit"

func setup(production_service: Node, economy_service: Node, owner_id: String, initial_city_id: String) -> void:
	production = production_service
	economy = economy_service
	country_id = owner_id
	city_id = initial_city_id
	if production != null:
		production.production_queued.connect(_on_production_changed)
		production.production_progress.connect(_on_production_progress)
		production.production_completed.connect(_on_production_completed)
		production.production_halted.connect(_on_production_halted)
	if is_inside_tree():
		_refresh()

func _ready() -> void:
	layer = 30
	_build_ui()
	_refresh()

func _build_ui() -> void:
	_root = Control.new()
	_root.name = "CityProductionRoot"
	_root.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	_root.mouse_filter = Control.MOUSE_FILTER_STOP
	add_child(_root)
	var shade := ColorRect.new()
	shade.color = Color(0.005, 0.012, 0.024, 0.72)
	shade.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	_root.add_child(shade)
	var sheet := PanelContainer.new()
	sheet.set_anchors_preset(Control.PRESET_FULL_RECT)
	sheet.offset_left = 18.0
	sheet.offset_right = -18.0
	sheet.offset_top = 210.0
	sheet.offset_bottom = -24.0
	var style := StyleBoxFlat.new()
	style.bg_color = Color(0.014, 0.032, 0.058, 0.985)
	style.border_color = Color(0.72, 0.53, 0.20, 0.92)
	style.set_border_width_all(3)
	style.set_corner_radius_all(24)
	sheet.add_theme_stylebox_override("panel", style)
	_root.add_child(sheet)
	var margin := MarginContainer.new()
	margin.add_theme_constant_override("margin_left", 24)
	margin.add_theme_constant_override("margin_right", 24)
	margin.add_theme_constant_override("margin_top", 20)
	margin.add_theme_constant_override("margin_bottom", 20)
	sheet.add_child(margin)
	var column := VBoxContainer.new()
	column.add_theme_constant_override("separation", 12)
	margin.add_child(column)
	var header := HBoxContainer.new()
	column.add_child(header)
	_title = Label.new()
	_title.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	_title.add_theme_font_size_override("font_size", 28)
	_title.add_theme_color_override("font_color", Color(0.96, 0.78, 0.36))
	header.add_child(_title)
	var close := Button.new()
	close.text = "CLOSE"
	close.pressed.connect(_close)
	header.add_child(close)
	_resources = Label.new()
	_resources.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	_resources.add_theme_font_size_override("font_size", 17)
	_resources.add_theme_color_override("font_color", Color(0.70, 0.84, 0.90))
	column.add_child(_resources)
	_tabs = HBoxContainer.new()
	column.add_child(_tabs)
	_add_tab("UNITS", "unit")
	_add_tab("FACILITIES", "building")
	_notice = Label.new()
	_notice.add_theme_color_override("font_color", Color(0.95, 0.62, 0.24))
	_notice.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	column.add_child(_notice)
	var split := VSplitContainer.new()
	split.size_flags_vertical = Control.SIZE_EXPAND_FILL
	split.split_offset = 760
	column.add_child(split)
	var catalog_scroll := ScrollContainer.new()
	catalog_scroll.size_flags_vertical = Control.SIZE_EXPAND_FILL
	split.add_child(catalog_scroll)
	_catalog = VBoxContainer.new()
	_catalog.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	_catalog.add_theme_constant_override("separation", 8)
	catalog_scroll.add_child(_catalog)
	var queue_panel := VBoxContainer.new()
	queue_panel.custom_minimum_size.y = 280
	split.add_child(queue_panel)
	var queue_title := Label.new()
	queue_title.text = "PRODUCTION QUEUE"
	queue_title.add_theme_font_size_override("font_size", 21)
	queue_title.add_theme_color_override("font_color", Color(0.38, 0.78, 0.82))
	queue_panel.add_child(queue_title)
	var queue_scroll := ScrollContainer.new()
	queue_scroll.size_flags_vertical = Control.SIZE_EXPAND_FILL
	queue_panel.add_child(queue_scroll)
	_queue = VBoxContainer.new()
	_queue.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	_queue.add_theme_constant_override("separation", 6)
	queue_scroll.add_child(_queue)

func _add_tab(text: String, kind: String) -> void:
	var button := Button.new()
	button.text = text
	button.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	button.pressed.connect(func(): _kind = kind; _refresh_catalog())
	_tabs.add_child(button)

func show_city(new_city_id: String) -> void:
	city_id = new_city_id
	show()
	_refresh()

func _refresh() -> void:
	if _title == null:
		return
	var city := AurexisDataBridge.get_by_id("cities", city_id)
	_title.text = "%s  /  PRODUCTION" % _human_name(city)
	_refresh_resources()
	_refresh_catalog()
	_refresh_queue()

func _refresh_resources() -> void:
	var state: Variant = economy.get_state(country_id) if economy != null else null
	if state == null:
		_resources.text = "ECONOMY UNAVAILABLE"
		return
	_resources.text = "MONEY %.0f   MATERIALS %.0f   INDUSTRY %.0f   FUEL %.0f   AMMO %.0f   MANPOWER %.0f" % [
		state.amount("money"), state.amount("materials"), state.amount("industry"),
		state.amount("fuel"), state.amount("ammunition"), state.amount("manpower")]

func _refresh_catalog() -> void:
	if _catalog == null:
		return
	_clear(_catalog)
	var table := "units" if _kind == "unit" else "buildings"
	var definitions: Array = _as_array(AurexisDataBridge.get_table(table))
	definitions.sort_custom(func(a, b): return _human_name(a) < _human_name(b))
	var shown := 0
	for definition in definitions:
		if not definition is Dictionary:
			continue
		var def_id := String(definition.get("id", ""))
		var check: Dictionary = production.can_enqueue(country_id, city_id, _kind, def_id) if production != null else {"ok": false, "reason": "production_unavailable"}
		var row := Button.new()
		row.alignment = HORIZONTAL_ALIGNMENT_LEFT
		row.custom_minimum_size.y = 74
		row.add_theme_font_size_override("font_size", 18)
		row.text = "%s\n%s  /  %.0f HOURS" % [_human_name(definition), _cost_text(Dictionary(definition.get("cost", {}))), float(definition.get("buildTimeHours", 1.0))]
		row.disabled = not bool(check.get("ok", false))
		row.tooltip_text = _reason_text(String(check.get("reason", "")))
		row.pressed.connect(_buy.bind(def_id))
		_catalog.add_child(row)
		shown += 1
	_notice.text = "%d OPTIONS  /  DISABLED ITEMS SHOW THEIR REQUIREMENT WHEN HELD" % shown

func _refresh_queue() -> void:
	if _queue == null:
		return
	_clear(_queue)
	var count := 0
	for entry in production.queue if production != null else []:
		if String(entry.get("cityId", "")) != city_id:
			continue
		var row := HBoxContainer.new()
		var label := Label.new()
		label.size_flags_horizontal = Control.SIZE_EXPAND_FILL
		var total := maxf(1.0, float(entry.get("totalHours", 1.0)))
		var remaining := float(entry.get("remainingHours", 0.0))
		label.text = "%s   %.0f%%   %.1fh" % [_human_id(String(entry.get("defId", ""))), (1.0 - remaining / total) * 100.0, remaining]
		row.add_child(label)
		var cancel := Button.new()
		cancel.text = "CANCEL"
		cancel.pressed.connect(_cancel.bind(int(entry.get("id", 0))))
		row.add_child(cancel)
		_queue.add_child(row)
		count += 1
	if count == 0:
		var empty := Label.new()
		empty.text = "NO ACTIVE ORDERS"
		empty.add_theme_color_override("font_color", Color(0.48, 0.58, 0.64))
		_queue.add_child(empty)

func _buy(def_id: String) -> void:
	var result: Dictionary = production.enqueue(country_id, city_id, _kind, def_id)
	if not bool(result.get("ok", false)):
		_notice.text = "ORDER REJECTED: %s" % _reason_text(String(result.get("reason", "unknown")))
	else:
		_notice.text = "ORDER ACCEPTED: %s" % _human_id(def_id)
	_refresh()

func _cancel(order_id: int) -> void:
	if production.cancel(order_id, 0.5):
		_notice.text = "ORDER CANCELLED / 50% REFUND"
	_refresh()

func _on_production_changed(_entry: Dictionary) -> void:
	_refresh()

func _on_production_progress(entry: Dictionary) -> void:
	if String(entry.get("cityId", "")) == city_id:
		_refresh_queue()

func _on_production_completed(entry: Dictionary, _result: Dictionary) -> void:
	if String(entry.get("cityId", "")) == city_id:
		_notice.text = "COMPLETED: %s" % _human_id(String(entry.get("defId", "")))
		_refresh()

func _on_production_halted(entry: Dictionary, reason: String) -> void:
	if String(entry.get("cityId", "")) == city_id:
		_notice.text = "HALTED: %s" % _reason_text(reason)
		_refresh_queue()

func _close() -> void:
	hide()
	emit_signal("closed")

func _human_name(definition: Dictionary) -> String:
	return _human_id(String(definition.get("nameKey", definition.get("id", "UNKNOWN"))))

func _human_id(value: String) -> String:
	var tail := value.get_slice(".", value.get_slice_count(".") - 1)
	return tail.replace("_", " ").capitalize()

func _cost_text(cost: Dictionary) -> String:
	if cost.is_empty():
		return "NO COST"
	var parts: Array[String] = []
	for key in cost.keys():
		var amount := float(cost[key])
		if amount > 0.0:
			parts.append("%s %.0f" % [String(key).to_upper(), amount])
	return "  ".join(parts)

func _reason_text(reason: String) -> String:
	var labels := {
		"": "READY", "not_owner": "CITY NOT OWNED", "missing_technology": "TECHNOLOGY REQUIRED",
		"missing_producer": "PRODUCTION FACILITY REQUIRED", "missing_airbase": "AIR BASE REQUIRED",
		"missing_naval_base": "NAVAL BASE REQUIRED", "requires_coast": "COASTAL CITY REQUIRED",
		"limit_reached": "CITY LIMIT REACHED", "insufficient_resources": "INSUFFICIENT RESOURCES",
		"city_captured": "CITY CAPTURED", "unknown_definition": "UNKNOWN ITEM",
	}
	return String(labels.get(reason, reason.replace("_", " ").to_upper()))

func _as_array(value: Variant) -> Array:
	if value is Array:
		return value
	if value is Dictionary and value.has("items") and value["items"] is Array:
		return value["items"]
	return []

func _clear(container: Node) -> void:
	for child in container.get_children():
		child.queue_free()
