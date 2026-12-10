extends CanvasLayer
# Portrait-first export fighter marketplace. Every offer is derived from the
# live unit catalogue and the real AurexisArmsMarket service.

signal closed
signal purchase_submitted(result: Dictionary)

const TacticalUiTheme = preload("res://scripts/ui/TacticalUiTheme.gd")

var market: Node = null
var economy: Node = null
var data_bridge: Node = null
var buyer_id: String = ""
var _root: Control = null
var _title: Label = null
var _balance: Label = null
var _status: Label = null
var _offers: VBoxContainer = null
var _contracts: VBoxContainer = null
var _offers_count: Label = null

func _ready() -> void:
	layer = 35
	_build_ui()
	hide_screen()

func setup(market_service: Node, economy_service: Node, data_service: Node = null) -> void:
	market = market_service
	economy = economy_service
	data_bridge = data_service
	if data_bridge == null:
		data_bridge = get_node_or_null("/root/AurexisDataBridge")
	if market != null:
		if not market.contract_requested.is_connected(_on_contract_changed):
			market.contract_requested.connect(_on_contract_changed)
		if not market.contract_progress.is_connected(_on_contract_changed):
			market.contract_progress.connect(_on_contract_changed)
		if not market.contract_delivered.is_connected(_on_contract_delivered):
			market.contract_delivered.connect(_on_contract_delivered)

func open_for(country_id: String) -> bool:
	if market == null or economy == null or data_bridge == null or country_id.is_empty() or economy.get_state(country_id) == null:
		return false
	buyer_id = country_id
	if _root == null:
		_build_ui()
	_root.visible = true
	_refresh()
	return true

func hide_screen() -> void:
	if _root != null:
		_root.visible = false
	emit_signal("closed")

func offer_entries() -> Array[Dictionary]:
	var entries: Array[Dictionary] = []
	if market == null or data_bridge == null or buyer_id.is_empty():
		return entries
	var definitions: Array = _as_array(data_bridge.get_table("units"))
	for definition_value in definitions:
		if not (definition_value is Dictionary):
			continue
		var definition: Dictionary = definition_value
		var unit_id: String = str(definition.get("id", ""))
		if not unit_id.begins_with("unit.fighter."):
			continue
		var origin: String = str(definition.get("originCountryId", ""))
		if origin.is_empty() or origin == buyer_id:
			continue
		var check: Dictionary = market.can_buy(buyer_id, unit_id)
		entries.append({
			"id": unit_id,
			"label": str(definition.get("displayName", _humanise(definition))),
			"origin": origin,
			"originLabel": _country_label(origin),
			"role": str(definition.get("role", definition.get("category", "fighter"))).replace("_", " ").capitalize(),
			"generation": str(definition.get("generation", "")),
			"price": float(check.get("price", 0.0)),
			"hours": float(check.get("deliveryHours", 0.0)),
			"available": bool(check.get("ok", false)),
			"reason": str(check.get("reason", "")),
		})
	entries.sort_custom(Callable(self, "_offer_before"))
	return entries

func _offer_before(a: Dictionary, b: Dictionary) -> bool:
	var a_available: bool = bool(a.get("available", false))
	var b_available: bool = bool(b.get("available", false))
	if a_available != b_available:
		return a_available
	var a_origin: String = str(a.get("originLabel", ""))
	var b_origin: String = str(b.get("originLabel", ""))
	if a_origin != b_origin:
		return a_origin < b_origin
	return str(a.get("label", "")) < str(b.get("label", ""))

func purchase(unit_id: String) -> Dictionary:
	if market == null or buyer_id.is_empty():
		return {"ok": false, "reason": "screen_not_ready"}
	var result: Dictionary = market.request_purchase(buyer_id, unit_id)
	emit_signal("purchase_submitted", result.duplicate(true))
	if bool(result.get("ok", false)):
		_set_status("EXPORT CONTRACT SIGNED", TacticalUiTheme.GREEN)
	else:
		_set_status("PURCHASE REFUSED: %s" % str(result.get("reason", "unknown")).replace("_", " ").to_upper(), TacticalUiTheme.RED)
	_refresh()
	return result

func contract_entries() -> Array[Dictionary]:
	var result: Array[Dictionary] = []
	if market == null or buyer_id.is_empty():
		return result
	var raw: Variant = market.active_contracts_for(buyer_id)
	if raw is Array:
		for contract_value in raw:
			if contract_value is Dictionary:
				var contract: Dictionary = contract_value
				result.append(contract.duplicate(true))
	return result

func _build_ui() -> void:
	if _root != null:
		return
	_root = Control.new()
	_root.name = "ArmsMarketRoot"
	_root.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	_root.mouse_filter = Control.MOUSE_FILTER_STOP
	add_child(_root)
	var shade := ColorRect.new()
	shade.color = Color(0.003, 0.010, 0.022, 0.99)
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
	_title.text = "GLOBAL FIGHTER MARKET"
	_title.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	TacticalUiTheme.apply_title(_title, 27)
	header.add_child(_title)
	var close := Button.new()
	close.text = "CLOSE"
	close.custom_minimum_size = Vector2(116, 52)
	TacticalUiTheme.apply_button(close, TacticalUiTheme.BORDER_GOLD)
	close.pressed.connect(hide_screen)
	header.add_child(close)
	var intel_strip := HBoxContainer.new()
	intel_strip.add_theme_constant_override("separation", 8)
	column.add_child(intel_strip)
	_balance = TacticalUiTheme.make_badge("FUNDS 0", TacticalUiTheme.CYAN)
	_balance.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	intel_strip.add_child(_balance)
	_offers_count = TacticalUiTheme.make_badge("0 AIRCRAFT", TacticalUiTheme.GOLD)
	_offers_count.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	intel_strip.add_child(_offers_count)
	_status = Label.new()
	_status.text = "ORIGIN-LOCKED EXPORTS / VERIFIED MANUFACTURERS / LIVE DELIVERY"
	_status.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	TacticalUiTheme.apply_body(_status, 14, TacticalUiTheme.MUTED)
	column.add_child(_status)
	var tabs := TabContainer.new()
	tabs.size_flags_vertical = Control.SIZE_EXPAND_FILL
	TacticalUiTheme.apply_tabs(tabs)
	column.add_child(tabs)
	var offers_scroll := ScrollContainer.new()
	offers_scroll.name = "OFFERS"
	tabs.add_child(offers_scroll)
	_offers = VBoxContainer.new()
	_offers.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	_offers.add_theme_constant_override("separation", 10)
	offers_scroll.add_child(_offers)
	var contracts_scroll := ScrollContainer.new()
	contracts_scroll.name = "CONTRACTS"
	tabs.add_child(contracts_scroll)
	_contracts = VBoxContainer.new()
	_contracts.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	_contracts.add_theme_constant_override("separation", 10)
	contracts_scroll.add_child(_contracts)

func _refresh() -> void:
	if _root == null or _buyer_missing():
		return
	var state: Variant = economy.get_state(buyer_id) if economy != null else null
	var funds: float = float(state.amount("money")) if state != null else 0.0
	_balance.text = "FUNDS  %.0f" % funds
	_clear(_offers)
	var offers: Array[Dictionary] = offer_entries()
	_offers_count.text = "%d AIRCRAFT" % offers.size()
	_offers.add_child(TacticalUiTheme.make_section_label("INTERNATIONAL EXPORT OFFERS"))
	for entry in offers:
		_offers.add_child(_offer_row(entry))
	_clear(_contracts)
	var active: Array[Dictionary] = contract_entries()
	_contracts.add_child(TacticalUiTheme.make_section_label("ACTIVE DELIVERY CONTRACTS"))
	if active.is_empty():
		var empty := Label.new()
		empty.text = "NO ACTIVE EXPORT CONTRACTS"
		empty.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
		TacticalUiTheme.apply_body(empty, 16, TacticalUiTheme.MUTED)
		_contracts.add_child(empty)
	else:
		for contract in active:
			_contracts.add_child(_contract_row(contract))

func _buyer_missing() -> bool:
	return buyer_id.is_empty()

func _offer_row(entry: Dictionary) -> Control:
	var available: bool = bool(entry.get("available", false))
	var panel := PanelContainer.new()
	panel.add_theme_stylebox_override("panel", TacticalUiTheme.card_style(TacticalUiTheme.CYAN if available else TacticalUiTheme.MUTED, available))
	var row := HBoxContainer.new()
	row.add_theme_constant_override("separation", 12)
	panel.add_child(row)
	var silhouette := Label.new()
	silhouette.text = "✈"
	silhouette.custom_minimum_size = Vector2(58, 108)
	silhouette.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	silhouette.vertical_alignment = VERTICAL_ALIGNMENT_CENTER
	TacticalUiTheme.apply_body(silhouette, 34, TacticalUiTheme.GOLD if available else TacticalUiTheme.MUTED)
	row.add_child(silhouette)
	var details := VBoxContainer.new()
	details.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	details.add_theme_constant_override("separation", 3)
	row.add_child(details)
	var title_line := HBoxContainer.new()
	details.add_child(title_line)
	var title := Label.new()
	title.text = str(entry.get("label", "")).to_upper()
	title.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	TacticalUiTheme.apply_body(title, 18, Color(0.90, 0.98, 1.0))
	title_line.add_child(title)
	var generation: String = str(entry.get("generation", ""))
	if not generation.is_empty():
		title_line.add_child(TacticalUiTheme.make_badge("GEN %s" % generation, TacticalUiTheme.GOLD))
	var manufacturer := Label.new()
	manufacturer.text = "%s  /  %s" % [str(entry.get("originLabel", "")).to_upper(), str(entry.get("role", "")).to_upper()]
	TacticalUiTheme.apply_body(manufacturer, 13, TacticalUiTheme.MUTED)
	details.add_child(manufacturer)
	var logistics := Label.new()
	logistics.text = "PRICE %.0f    DELIVERY %.0f HOURS" % [float(entry.get("price", 0.0)), float(entry.get("hours", 0.0))]
	TacticalUiTheme.apply_body(logistics, 14, TacticalUiTheme.CYAN)
	details.add_child(logistics)
	var button := Button.new()
	button.text = "CONTRACT" if available else str(entry.get("reason", "LOCKED")).replace("_", " ").to_upper()
	button.custom_minimum_size = Vector2(126, 108)
	button.disabled = not available
	if button.disabled:
		button.tooltip_text = str(entry.get("reason", "unavailable")).replace("_", " ").capitalize()
	TacticalUiTheme.apply_button(button, TacticalUiTheme.GOLD if available else TacticalUiTheme.MUTED)
	button.pressed.connect(purchase.bind(str(entry.get("id", ""))))
	row.add_child(button)
	return panel

func _contract_row(contract: Dictionary) -> Control:
	var panel := PanelContainer.new()
	panel.add_theme_stylebox_override("panel", TacticalUiTheme.card_style(TacticalUiTheme.BORDER_GOLD, true))
	var box := VBoxContainer.new()
	box.add_theme_constant_override("separation", 7)
	panel.add_child(box)
	var header := HBoxContainer.new()
	box.add_child(header)
	var title := Label.new()
	title.text = str(contract.get("unitId", "")).trim_prefix("unit.fighter.").replace("_", " ").to_upper()
	title.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	TacticalUiTheme.apply_body(title, 18, Color(0.90, 0.98, 1.0))
	header.add_child(title)
	header.add_child(TacticalUiTheme.make_badge(str(contract.get("status", "")).to_upper(), TacticalUiTheme.GREEN))
	var progress := ProgressBar.new()
	var total: float = maxf(1.0, float(contract.get("totalHours", 1.0)))
	progress.value = (1.0 - float(contract.get("remainingHours", 0.0)) / total) * 100.0
	progress.show_percentage = true
	TacticalUiTheme.apply_progress(progress)
	box.add_child(progress)
	var route := Label.new()
	route.text = "%s  >  %s    CONTRACT %.0f" % [_country_label(str(contract.get("sellerId", ""))), _country_label(str(contract.get("buyerId", ""))), float(contract.get("price", 0.0))]
	TacticalUiTheme.apply_body(route, 14, TacticalUiTheme.CYAN)
	box.add_child(route)
	return panel

func _set_status(text: String, color: Color) -> void:
	if _status == null:
		return
	_status.text = text
	_status.add_theme_color_override("font_color", color)

func _on_contract_changed(_contract: Dictionary) -> void:
	_refresh()

func _on_contract_delivered(_contract: Dictionary, _unit: Dictionary) -> void:
	_set_status("AIRCRAFT DELIVERED TO CAPITAL AIRSPACE", TacticalUiTheme.GREEN)
	_refresh()

func _country_label(country_id: String) -> String:
	if data_bridge == null:
		return country_id.trim_prefix("country.").replace("_", " ").capitalize()
	var country: Dictionary = data_bridge.get_by_id("countries", country_id)
	return _humanise(country) if not country.is_empty() else country_id.trim_prefix("country.").replace("_", " ").capitalize()

func _humanise(definition: Dictionary) -> String:
	var key: String = str(definition.get("nameKey", definition.get("id", "unknown")))
	var tail: String = key.get_slice(".", key.get_slice_count(".") - 1)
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
		if child is Node:
			(child as Node).queue_free()
