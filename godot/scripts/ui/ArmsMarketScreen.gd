extends CanvasLayer
# Portrait-first export fighter marketplace. Every offer is derived from the
# live unit catalogue and the real AurexisArmsMarket service.

signal closed
signal purchase_submitted(result: Dictionary)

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
	for definition_value: Variant in definitions:
		if not definition_value is Dictionary:
			continue
		var definition: Dictionary = definition_value
		var unit_id: String = String(definition.get("id", ""))
		if not unit_id.begins_with("unit.fighter."):
			continue
		var origin: String = String(definition.get("originCountryId", ""))
		if origin.is_empty() or origin == buyer_id:
			continue
		var check: Dictionary = market.can_buy(buyer_id, unit_id)
		var entry: Dictionary = {
			"id": unit_id,
			"label": String(definition.get("displayName", _humanise(definition))),
			"origin": origin,
			"originLabel": _country_label(origin),
			"role": String(definition.get("role", definition.get("category", "fighter"))).replace("_", " ").capitalize(),
			"generation": String(definition.get("generation", "")),
			"price": float(check.get("price", 0.0)),
			"hours": float(check.get("deliveryHours", 0.0)),
			"available": bool(check.get("ok", false)),
			"reason": String(check.get("reason", "")),
		}
		entries.append(entry)
	entries.sort_custom(_offer_before)
	return entries

func _offer_before(a: Dictionary, b: Dictionary) -> bool:
	var a_available: bool = bool(a.get("available", false))
	var b_available: bool = bool(b.get("available", false))
	if a_available != b_available:
		return a_available
	var a_origin: String = String(a.get("originLabel", ""))
	var b_origin: String = String(b.get("originLabel", ""))
	if a_origin != b_origin:
		return a_origin < b_origin
	return String(a.get("label", "")) < String(b.get("label", ""))

func purchase(unit_id: String) -> Dictionary:
	if market == null or buyer_id.is_empty():
		return {"ok": false, "reason": "screen_not_ready"}
	var result: Dictionary = market.request_purchase(buyer_id, unit_id)
	emit_signal("purchase_submitted", result.duplicate(true))
	if bool(result.get("ok", false)):
		_status.text = "EXPORT CONTRACT SIGNED"
		_status.add_theme_color_override("font_color", Color(0.35, 0.87, 0.59))
	else:
		_status.text = "PURCHASE REFUSED: %s" % String(result.get("reason", "unknown")).replace("_", " ").to_upper()
		_status.add_theme_color_override("font_color", Color(1.0, 0.35, 0.28))
	_refresh()
	return result

func contract_entries() -> Array[Dictionary]:
	var result: Array[Dictionary] = []
	if market == null or buyer_id.is_empty():
		return result
	var raw: Variant = market.active_contracts_for(buyer_id)
	if raw is Array:
		for contract_value: Variant in raw:
			if contract_value is Dictionary:
				var contract: Dictionary = contract_value
				result.append(contract.duplicate(true))
	return result

func _build_ui() -> void:
	_root = Control.new()
	_root.name = "ArmsMarketRoot"
	_root.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	_root.mouse_filter = Control.MOUSE_FILTER_STOP
	add_child(_root)
	var shade: ColorRect = ColorRect.new()
	shade.color = Color(0.004, 0.012, 0.025, 0.985)
	shade.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	_root.add_child(shade)
	var frame: PanelContainer = PanelContainer.new()
	frame.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	frame.offset_left = 18.0
	frame.offset_right = -18.0
	frame.offset_top = 32.0
	frame.offset_bottom = -22.0
	var style: StyleBoxFlat = StyleBoxFlat.new()
	style.bg_color = Color(0.018, 0.045, 0.075, 0.97)
	style.border_color = Color(0.76, 0.56, 0.22, 0.9)
	style.set_border_width_all(2)
	style.corner_radius_top_left = 20
	style.corner_radius_top_right = 20
	style.corner_radius_bottom_left = 20
	style.corner_radius_bottom_right = 20
	frame.add_theme_stylebox_override("panel", style)
	_root.add_child(frame)
	var margin: MarginContainer = MarginContainer.new()
	margin.add_theme_constant_override("margin_left", 20)
	margin.add_theme_constant_override("margin_right", 20)
	margin.add_theme_constant_override("margin_top", 18)
	margin.add_theme_constant_override("margin_bottom", 18)
	frame.add_child(margin)
	var column: VBoxContainer = VBoxContainer.new()
	column.add_theme_constant_override("separation", 10)
	margin.add_child(column)
	var header: HBoxContainer = HBoxContainer.new()
	column.add_child(header)
	_title = Label.new()
	_title.text = "GLOBAL FIGHTER MARKET"
	_title.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	_title.add_theme_font_size_override("font_size", 28)
	_title.add_theme_color_override("font_color", Color(0.98, 0.78, 0.34))
	header.add_child(_title)
	var close: Button = Button.new()
	close.text = "CLOSE"
	close.custom_minimum_size = Vector2(120, 54)
	close.pressed.connect(hide_screen)
	header.add_child(close)
	_balance = Label.new()
	_balance.add_theme_font_size_override("font_size", 17)
	_balance.add_theme_color_override("font_color", Color(0.42, 0.86, 0.92))
	column.add_child(_balance)
	_status = Label.new()
	_status.text = "BUY ORIGIN-LOCKED AIRCRAFT FROM THEIR MANUFACTURER"
	_status.add_theme_color_override("font_color", Color(0.64, 0.73, 0.78))
	column.add_child(_status)
	var tabs: TabContainer = TabContainer.new()
	tabs.size_flags_vertical = Control.SIZE_EXPAND_FILL
	column.add_child(tabs)
	var offers_scroll: ScrollContainer = ScrollContainer.new()
	offers_scroll.name = "OFFERS"
	tabs.add_child(offers_scroll)
	_offers = VBoxContainer.new()
	_offers.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	_offers.add_theme_constant_override("separation", 9)
	offers_scroll.add_child(_offers)
	var contracts_scroll: ScrollContainer = ScrollContainer.new()
	contracts_scroll.name = "CONTRACTS"
	tabs.add_child(contracts_scroll)
	_contracts = VBoxContainer.new()
	_contracts.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	_contracts.add_theme_constant_override("separation", 9)
	contracts_scroll.add_child(_contracts)

func _refresh() -> void:
	if _root == null or city_id_is_invalid():
		return
	var state: Variant = economy.get_state(buyer_id) if economy != null else null
	_balance.text = "AVAILABLE FUNDS   %.0f" % (state.amount("money") if state != null else 0.0)
	_clear(_offers)
	var offers: Array[Dictionary] = offer_entries()
	for entry: Dictionary in offers:
		_offers.add_child(_offer_row(entry))
	_clear(_contracts)
	var active: Array[Dictionary] = contract_entries()
	if active.is_empty():
		var empty: Label = Label.new()
		empty.text = "NO ACTIVE EXPORT CONTRACTS"
		empty.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
		empty.add_theme_color_override("font_color", Color(0.46, 0.58, 0.63))
		_contracts.add_child(empty)
	else:
		for contract: Dictionary in active:
			_contracts.add_child(_contract_row(contract))

func city_id_is_invalid() -> bool:
	return buyer_id.is_empty()

func _offer_row(entry: Dictionary) -> Control:
	var button: Button = Button.new()
	var generation: String = ""
	if not String(entry.get("generation", "")).is_empty():
		generation = "  GEN %s" % String(entry.get("generation", ""))
	button.text = "%s%s\n%s  /  %s\nPRICE %.0f   DELIVERY %.0fH" % [String(entry.get("label", "")), generation, String(entry.get("originLabel", "")), String(entry.get("role", "")), float(entry.get("price", 0.0)), float(entry.get("hours", 0.0))]
	button.alignment = HORIZONTAL_ALIGNMENT_LEFT
	button.custom_minimum_size = Vector2(0, 108)
	button.add_theme_font_size_override("font_size", 17)
	button.disabled = not bool(entry.get("available", false))
	if button.disabled:
		button.tooltip_text = String(entry.get("reason", "unavailable")).replace("_", " ").capitalize()
	button.pressed.connect(purchase.bind(String(entry.get("id", ""))))
	return button

func _contract_row(contract: Dictionary) -> Control:
	var panel: PanelContainer = PanelContainer.new()
	var box: VBoxContainer = VBoxContainer.new()
	panel.add_child(box)
	var title: Label = Label.new()
	title.text = "%s  /  %s" % [String(contract.get("unitId", "")).trim_prefix("unit.fighter.").to_upper(), String(contract.get("status", "")).to_upper()]
	box.add_child(title)
	var progress: ProgressBar = ProgressBar.new()
	var total: float = maxf(1.0, float(contract.get("totalHours", 1.0)))
	progress.value = (1.0 - float(contract.get("remainingHours", 0.0)) / total) * 100.0
	progress.show_percentage = true
	box.add_child(progress)
	var route: Label = Label.new()
	route.text = "%s  >  %s   /   %.0f" % [_country_label(String(contract.get("sellerId", ""))), _country_label(String(contract.get("buyerId", ""))), float(contract.get("price", 0.0))]
	route.add_theme_color_override("font_color", Color(0.55, 0.78, 0.84))
	box.add_child(route)
	return panel

func _on_contract_changed(_contract: Dictionary) -> void:
	_refresh()

func _on_contract_delivered(_contract: Dictionary, _unit: Dictionary) -> void:
	_status.text = "AIRCRAFT DELIVERED TO CAPITAL AIRSPACE"
	_status.add_theme_color_override("font_color", Color(0.35, 0.87, 0.59))
	_refresh()

func _country_label(country_id: String) -> String:
	if data_bridge == null:
		return country_id.trim_prefix("country.").replace("_", " ").capitalize()
	var country: Dictionary = data_bridge.get_by_id("countries", country_id)
	return _humanise(country) if not country.is_empty() else country_id.trim_prefix("country.").replace("_", " ").capitalize()

func _humanise(definition: Dictionary) -> String:
	var key: String = String(definition.get("nameKey", definition.get("id", "unknown")))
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
	for child: Node in container.get_children():
		child.queue_free()
