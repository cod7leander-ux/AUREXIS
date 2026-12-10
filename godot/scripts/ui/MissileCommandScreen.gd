extends CanvasLayer
# Portrait-first missile command: procurement, arsenal readiness and live strikes.

signal closed
signal transaction_submitted(result: Dictionary)
signal strike_submitted(result: Dictionary)

const TacticalUiTheme = preload("res://scripts/ui/TacticalUiTheme.gd")

var program: Node = null
var economy: Node = null
var production: Node = null
var data_bridge: Node = null
var country_id: String = ""
var _root: Control = null
var _funds: Label = null
var _status: Label = null
var _missile_list: VBoxContainer = null
var _launcher_list: VBoxContainer = null
var _arsenal_list: VBoxContainer = null

func _ready() -> void:
	layer = 36
	_build_ui()
	hide_screen()

func setup(program_service: Node, economy_service: Node, production_service: Node, data_service: Node = null) -> void:
	program = program_service
	economy = economy_service
	production = production_service
	data_bridge = data_service
	if data_bridge == null:
		data_bridge = get_node_or_null("/root/AurexisDataBridge")
	if program != null:
		if not program.order_requested.is_connected(_on_program_changed):
			program.order_requested.connect(_on_program_changed)
		if not program.order_delivered.is_connected(_on_program_changed):
			program.order_delivered.connect(_on_program_changed)
		if not program.strike_resolved.is_connected(_on_strike_resolved):
			program.strike_resolved.connect(_on_strike_resolved)

func open_for(player_country_id: String) -> bool:
	if program == null or economy == null or production == null or data_bridge == null:
		return false
	if player_country_id.is_empty() or economy.get_state(player_country_id) == null:
		return false
	country_id = player_country_id
	if _root == null:
		_build_ui()
	_root.visible = true
	_refresh()
	return true

func hide_screen() -> void:
	if _root != null:
		_root.visible = false
	closed.emit()

func catalogue_entries(kind: String) -> Array[Dictionary]:
	var result: Array[Dictionary] = []
	var catalog: Variant = data_bridge.get_table("missiles") if data_bridge != null else null
	if not (catalog is Dictionary):
		return result
	var raw: Variant = catalog.get(kind, [])
	if not (raw is Array):
		return result
	for value in raw:
		if not (value is Dictionary):
			continue
		var definition: Dictionary = value
		var asset_id: String = str(definition.get("id", ""))
		var check: Dictionary = program.can_order(country_id, kind, asset_id, 1)
		result.append({
			"id": asset_id,
			"name": str(definition.get("name", asset_id)),
			"origin": str(definition.get("origin", "")),
			"originLabel": _country_label(str(definition.get("origin", ""))),
			"family": str(definition.get("family", definition.get("platform", kind))),
			"range": str(definition.get("range", definition.get("platform", ""))),
			"price": float(check.get("price", 0.0)),
			"hours": float(check.get("deliveryHours", 0.0)),
			"available": bool(check.get("ok", false)),
			"reason": str(check.get("reason", "")),
		})
	result.sort_custom(Callable(self, "_entry_before"))
	return result

func order_asset(kind: String, asset_id: String, quantity: int = 1) -> Dictionary:
	if program == null or country_id.is_empty():
		return {"ok": false, "reason": "screen_not_ready"}
	var result: Dictionary = program.request_order(country_id, kind, asset_id, quantity)
	transaction_submitted.emit(result.duplicate(true))
	if bool(result.get("ok", false)):
		_set_status("PROCUREMENT ORDER CONFIRMED", TacticalUiTheme.GREEN)
	else:
		_set_status("ORDER REFUSED: %s" % str(result.get("reason", "unknown")).replace("_", " ").to_upper(), TacticalUiTheme.RED)
	_refresh()
	return result

func strike(launcher_id: String, missile_id: String, target_unit_id: int) -> Dictionary:
	if program == null or country_id.is_empty():
		return {"ok": false, "reason": "screen_not_ready"}
	var result: Dictionary = program.launch(country_id, launcher_id, missile_id, target_unit_id)
	strike_submitted.emit(result.duplicate(true))
	if bool(result.get("ok", false)):
		_set_status("STRATEGIC STRIKE EXECUTED", TacticalUiTheme.GREEN)
	else:
		_set_status("STRIKE REFUSED: %s" % str(result.get("reason", "unknown")).replace("_", " ").to_upper(), TacticalUiTheme.RED)
	_refresh()
	return result

func active_orders() -> Array[Dictionary]:
	var result: Array[Dictionary] = []
	if program == null:
		return result
	for value in program.orders:
		if value is Dictionary and str(value.get("buyerId", "")) == country_id:
			result.append((value as Dictionary).duplicate(true))
	return result

func _build_ui() -> void:
	if _root != null:
		return
	_root = Control.new()
	_root.name = "MissileCommandRoot"
	_root.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	_root.mouse_filter = Control.MOUSE_FILTER_STOP
	add_child(_root)
	var shade := ColorRect.new()
	shade.color = Color(0.003, 0.009, 0.018, 0.992)
	shade.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	_root.add_child(shade)
	var margin := MarginContainer.new()
	margin.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	margin.add_theme_constant_override("margin_left", 16)
	margin.add_theme_constant_override("margin_right", 16)
	margin.add_theme_constant_override("margin_top", 24)
	margin.add_theme_constant_override("margin_bottom", 16)
	_root.add_child(margin)
	var frame := PanelContainer.new()
	frame.add_theme_stylebox_override("panel", TacticalUiTheme.panel_style(TacticalUiTheme.RED, 22, TacticalUiTheme.PANEL))
	margin.add_child(frame)
	var inner := MarginContainer.new()
	inner.add_theme_constant_override("margin_left", 15)
	inner.add_theme_constant_override("margin_right", 15)
	inner.add_theme_constant_override("margin_top", 14)
	inner.add_theme_constant_override("margin_bottom", 14)
	frame.add_child(inner)
	var column := VBoxContainer.new()
	column.add_theme_constant_override("separation", 9)
	inner.add_child(column)
	var header := HBoxContainer.new()
	column.add_child(header)
	var title := Label.new()
	title.text = "STRATEGIC MISSILE COMMAND"
	title.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	TacticalUiTheme.apply_title(title, 25)
	header.add_child(title)
	var close := Button.new()
	close.text = "CLOSE"
	close.custom_minimum_size = Vector2(112, 52)
	TacticalUiTheme.apply_button(close, TacticalUiTheme.RED)
	close.pressed.connect(hide_screen)
	header.add_child(close)
	var intel := HBoxContainer.new()
	intel.add_theme_constant_override("separation", 8)
	column.add_child(intel)
	_funds = TacticalUiTheme.make_badge("FUNDS 0", TacticalUiTheme.CYAN)
	_funds.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	intel.add_child(_funds)
	var doctrine := TacticalUiTheme.make_badge("ORIGIN-LOCKED / LIVE ARSENAL", TacticalUiTheme.GOLD)
	doctrine.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	intel.add_child(doctrine)
	_status = Label.new()
	_status.text = "PROCUREMENT • READINESS • STRATEGIC STRIKE CONTROL"
	_status.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	TacticalUiTheme.apply_body(_status, 14, TacticalUiTheme.MUTED)
	column.add_child(_status)
	var tabs := TabContainer.new()
	tabs.name = "MissileCommandTabs"
	tabs.size_flags_vertical = Control.SIZE_EXPAND_FILL
	TacticalUiTheme.apply_tabs(tabs)
	column.add_child(tabs)
	_missile_list = _add_tab(tabs, "MISSILES")
	_launcher_list = _add_tab(tabs, "LAUNCHERS")
	_arsenal_list = _add_tab(tabs, "ARSENAL / STRIKE")

func _add_tab(tabs: TabContainer, tab_name: String) -> VBoxContainer:
	var scroll := ScrollContainer.new()
	scroll.name = tab_name
	tabs.add_child(scroll)
	var list := VBoxContainer.new()
	list.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	list.add_theme_constant_override("separation", 10)
	scroll.add_child(list)
	return list

func _refresh() -> void:
	if _root == null or country_id.is_empty():
		return
	var state: Variant = economy.get_state(country_id) if economy != null else null
	_funds.text = "FUNDS  %.0f" % (float(state.amount("money")) if state != null else 0.0)
	_fill_catalogue(_missile_list, "missiles", "MISSILE PROCUREMENT")
	_fill_catalogue(_launcher_list, "launchers", "LAUNCHER PROCUREMENT")
	_fill_arsenal()

func _fill_catalogue(list: VBoxContainer, kind: String, heading: String) -> void:
	_clear(list)
	list.add_child(TacticalUiTheme.make_section_label(heading))
	for entry in catalogue_entries(kind):
		list.add_child(_procurement_card(kind, entry))

func _procurement_card(kind: String, entry: Dictionary) -> Control:
	var available: bool = bool(entry.get("available", false))
	var panel := PanelContainer.new()
	panel.add_theme_stylebox_override("panel", TacticalUiTheme.card_style(TacticalUiTheme.RED if kind == "missiles" else TacticalUiTheme.GOLD, available))
	var row := HBoxContainer.new()
	row.add_theme_constant_override("separation", 10)
	panel.add_child(row)
	var icon := Label.new()
	icon.text = "➤" if kind == "missiles" else "▰"
	icon.custom_minimum_size = Vector2(52, 102)
	icon.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	icon.vertical_alignment = VERTICAL_ALIGNMENT_CENTER
	TacticalUiTheme.apply_body(icon, 31, TacticalUiTheme.RED if kind == "missiles" else TacticalUiTheme.GOLD)
	row.add_child(icon)
	var details := VBoxContainer.new()
	details.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	row.add_child(details)
	var title := Label.new()
	title.text = str(entry.get("name", "")).to_upper()
	TacticalUiTheme.apply_body(title, 18, Color(0.91, 0.98, 1.0))
	details.add_child(title)
	var origin := Label.new()
	origin.text = "%s  /  %s  /  %s" % [str(entry.get("originLabel", "")).to_upper(), str(entry.get("family", "")).replace("_", " ").to_upper(), str(entry.get("range", "")).replace("_", " ").to_upper()]
	TacticalUiTheme.apply_body(origin, 13, TacticalUiTheme.MUTED)
	details.add_child(origin)
	var logistics := Label.new()
	logistics.text = "PRICE %.0f    DELIVERY %.0f HOURS" % [float(entry.get("price", 0.0)), float(entry.get("hours", 0.0))]
	TacticalUiTheme.apply_body(logistics, 14, TacticalUiTheme.CYAN)
	details.add_child(logistics)
	var button := Button.new()
	button.text = "ORDER" if available else str(entry.get("reason", "LOCKED")).replace("_", " ").to_upper()
	button.custom_minimum_size = Vector2(124, 102)
	button.disabled = not available
	TacticalUiTheme.apply_button(button, TacticalUiTheme.RED if kind == "missiles" else TacticalUiTheme.GOLD)
	button.pressed.connect(order_asset.bind(kind, str(entry.get("id", "")), 1))
	row.add_child(button)
	return panel

func _fill_arsenal() -> void:
	_clear(_arsenal_list)
	_arsenal_list.add_child(TacticalUiTheme.make_section_label("ARSENAL READINESS"))
	var launchers: Array[Dictionary] = _definitions("launchers")
	var targets: Array[Dictionary] = _enemy_targets()
	var any_launcher := false
	for launcher in launchers:
		var launcher_id: String = str(launcher.get("id", ""))
		var launcher_stock: int = program.stock(country_id, "launchers", launcher_id)
		if launcher_stock <= 0:
			continue
		any_launcher = true
		_arsenal_list.add_child(_launcher_readiness_card(launcher, launcher_stock, targets))
	if not any_launcher:
		var empty := Label.new()
		empty.text = "NO OPERATIONAL LAUNCHERS — PROCURE A LAUNCH PLATFORM FIRST"
		empty.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
		empty.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
		TacticalUiTheme.apply_body(empty, 16, TacticalUiTheme.MUTED)
		_arsenal_list.add_child(empty)
	var orders: Array[Dictionary] = active_orders()
	if not orders.is_empty():
		_arsenal_list.add_child(TacticalUiTheme.make_section_label("INBOUND ORDERS"))
		for order in orders:
			_arsenal_list.add_child(_order_card(order))

func _launcher_readiness_card(launcher: Dictionary, launcher_stock: int, targets: Array[Dictionary]) -> Control:
	var panel := PanelContainer.new()
	panel.add_theme_stylebox_override("panel", TacticalUiTheme.card_style(TacticalUiTheme.RED, true))
	var box := VBoxContainer.new()
	box.add_theme_constant_override("separation", 7)
	panel.add_child(box)
	var header := Label.new()
	header.text = "%s  •  %d READY" % [str(launcher.get("name", "LAUNCHER")).to_upper(), launcher_stock]
	TacticalUiTheme.apply_body(header, 18, TacticalUiTheme.GOLD)
	box.add_child(header)
	var missile_ids: Variant = launcher.get("missileIds", [])
	if missile_ids is Array:
		for missile_value in missile_ids:
			var missile_id: String = str(missile_value)
			var available: int = program.stock(country_id, "missiles", missile_id)
			if available <= 0:
				continue
			var missile: Dictionary = _definition("missiles", missile_id)
			var line := Label.new()
			line.text = "%s  •  %d AVAILABLE" % [str(missile.get("name", missile_id)).to_upper(), available]
			TacticalUiTheme.apply_body(line, 14, TacticalUiTheme.CYAN)
			box.add_child(line)
			for target in targets.slice(0, mini(3, targets.size())):
				var fire := Button.new()
				fire.text = "STRIKE  %s  /  TARGET #%d" % [str(target.get("ownerId", "")).trim_prefix("country.").replace("_", " ").to_upper(), int(target.get("id", 0))]
				fire.custom_minimum_size.y = 50.0
				TacticalUiTheme.apply_button(fire, TacticalUiTheme.RED)
				fire.pressed.connect(strike.bind(str(launcher.get("id", "")), missile_id, int(target.get("id", 0))))
				box.add_child(fire)
	return panel

func _order_card(order: Dictionary) -> Control:
	var panel := PanelContainer.new()
	panel.add_theme_stylebox_override("panel", TacticalUiTheme.card_style(TacticalUiTheme.BORDER_GOLD, true))
	var box := VBoxContainer.new()
	panel.add_child(box)
	var label := Label.new()
	label.text = "%s  x%d  •  %s" % [str(order.get("assetId", "")).to_upper(), int(order.get("quantity", 0)), str(order.get("status", "")).to_upper()]
	TacticalUiTheme.apply_body(label, 16, Color(0.91, 0.98, 1.0))
	box.add_child(label)
	var progress := ProgressBar.new()
	var total: float = maxf(1.0, float(order.get("totalHours", 1.0)))
	progress.value = (1.0 - float(order.get("remainingHours", 0.0)) / total) * 100.0
	TacticalUiTheme.apply_progress(progress)
	box.add_child(progress)
	return panel

func _definitions(kind: String) -> Array[Dictionary]:
	var result: Array[Dictionary] = []
	var catalog: Variant = data_bridge.get_table("missiles") if data_bridge != null else null
	if catalog is Dictionary:
		var raw: Variant = catalog.get(kind, [])
		if raw is Array:
			for value in raw:
				if value is Dictionary:
					result.append(value)
	return result

func _definition(kind: String, asset_id: String) -> Dictionary:
	for definition in _definitions(kind):
		if str(definition.get("id", "")) == asset_id:
			return definition
	return {}

func _enemy_targets() -> Array[Dictionary]:
	var result: Array[Dictionary] = []
	if production == null:
		return result
	for value in production.spawned_units:
		if value is Dictionary and str(value.get("ownerId", "")) != country_id:
			result.append(value)
	return result

func _entry_before(a: Dictionary, b: Dictionary) -> bool:
	var a_available: bool = bool(a.get("available", false))
	var b_available: bool = bool(b.get("available", false))
	if a_available != b_available:
		return a_available
	return str(a.get("name", "")) < str(b.get("name", ""))

func _country_label(origin_id: String) -> String:
	var country: Dictionary = data_bridge.get_by_id("countries", origin_id) if data_bridge != null else {}
	var key: String = str(country.get("nameKey", origin_id))
	var tail: String = key.get_slice(".", key.get_slice_count(".") - 1)
	return tail.replace("_", " ").capitalize()

func _set_status(text: String, color: Color) -> void:
	if _status != null:
		_status.text = text
		_status.add_theme_color_override("font_color", color)

func _on_program_changed(_order: Dictionary) -> void:
	_refresh()

func _on_strike_resolved(report: Dictionary) -> void:
	_set_status("TARGET DESTROYED" if bool(report.get("destroyed", false)) else "STRIKE IMPACT CONFIRMED", TacticalUiTheme.GREEN)
	_refresh()

func _clear(container: Node) -> void:
	if container == null:
		return
	for child in container.get_children():
		if child is Node:
			(child as Node).queue_free()
