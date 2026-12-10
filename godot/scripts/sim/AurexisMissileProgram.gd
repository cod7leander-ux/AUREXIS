extends Node
# Country-locked missile and launcher procurement plus deterministic strategic strikes.

signal order_requested(order: Dictionary)
signal order_delivered(order: Dictionary)
signal strike_resolved(report: Dictionary)

const EXPORT_MARKUP := 1.35
const SELLER_SHARE := 0.85

var economy: Node = null
var production: Node = null
var diplomacy: Node = null
var orders: Array[Dictionary] = []
var arsenals: Dictionary = {}
var next_order_id: int = 1

func setup(economy_service: Node, production_service: Node, diplomacy_service: Node = null) -> void:
	economy = economy_service
	production = production_service
	diplomacy = diplomacy_service
	_bootstrap_arsenals()

func _catalog_entries(kind: String) -> Array:
	var catalog: Variant = AurexisDataBridge.get_table("missiles")
	if not (catalog is Dictionary):
		return []
	var value: Variant = catalog.get(kind, [])
	return value if value is Array else []

func _definition(kind: String, asset_id: String) -> Dictionary:
	for value in _catalog_entries(kind):
		if value is Dictionary and str(value.get("id", "")) == asset_id:
			return value
	return {}

func _bootstrap_arsenals() -> void:
	if economy == null:
		return
	for country_id in economy.states.keys():
		if not arsenals.has(country_id):
			arsenals[country_id] = {"missiles": {}, "launchers": {}}

func can_order(buyer_id: String, kind: String, asset_id: String, quantity: int = 1) -> Dictionary:
	if economy == null or production == null:
		return {"ok": false, "reason": "program_unavailable"}
	if kind != "missiles" and kind != "launchers":
		return {"ok": false, "reason": "invalid_kind"}
	if quantity <= 0 or quantity > 100:
		return {"ok": false, "reason": "invalid_quantity"}
	var definition := _definition(kind, asset_id)
	if definition.is_empty():
		return {"ok": false, "reason": "unknown_asset"}
	var seller_id := str(definition.get("origin", ""))
	if seller_id.is_empty() or economy.get_state(buyer_id) == null or economy.get_state(seller_id) == null:
		return {"ok": false, "reason": "unknown_country"}
	if diplomacy != null and diplomacy.has_method("is_hostile") and bool(diplomacy.is_hostile(buyer_id, seller_id)):
		return {"ok": false, "reason": "hostile"}
	var unit_price := _unit_price(kind, definition)
	var total := unit_price * float(quantity)
	var buyer: Variant = economy.get_state(buyer_id)
	if buyer.amount("money") < total:
		return {"ok": false, "reason": "insufficient_money", "price": total}
	return {
		"ok": true,
		"buyerId": buyer_id,
		"sellerId": seller_id,
		"kind": kind,
		"assetId": asset_id,
		"quantity": quantity,
		"price": total,
		"deliveryHours": _delivery_hours(kind, definition, quantity),
	}

func request_order(buyer_id: String, kind: String, asset_id: String, quantity: int = 1) -> Dictionary:
	var check := can_order(buyer_id, kind, asset_id, quantity)
	if not bool(check.get("ok", false)):
		return check
	var buyer: Variant = economy.get_state(buyer_id)
	var seller: Variant = economy.get_state(str(check.get("sellerId", "")))
	var price := float(check.get("price", 0.0))
	if not buyer.spend({"money": price}):
		return {"ok": false, "reason": "insufficient_money", "price": price}
	seller.add_resource("money", price * SELLER_SHARE)
	var order: Dictionary = check.duplicate(true)
	order["id"] = next_order_id
	order["status"] = "queued"
	order["totalHours"] = float(check.get("deliveryHours", 1.0))
	order["remainingHours"] = float(check.get("deliveryHours", 1.0))
	next_order_id += 1
	orders.append(order)
	emit_signal("order_requested", order.duplicate(true))
	return {"ok": true, "order": order.duplicate(true)}

func process_hour(_hour_index: int) -> void:
	for index in range(orders.size()):
		var order: Dictionary = orders[index]
		if str(order.get("status", "")) != "queued":
			continue
		order["remainingHours"] = maxf(0.0, float(order.get("remainingHours", 0.0)) - 1.0)
		if float(order["remainingHours"]) <= 0.0:
			order["status"] = "delivered"
			_add_stock(str(order.get("buyerId", "")), str(order.get("kind", "")), str(order.get("assetId", "")), int(order.get("quantity", 0)))
			emit_signal("order_delivered", order.duplicate(true))
		orders[index] = order

func can_launch(country_id: String, launcher_id: String, missile_id: String, target_unit_id: int) -> Dictionary:
	var launcher := _definition("launchers", launcher_id)
	var missile := _definition("missiles", missile_id)
	if launcher.is_empty() or missile.is_empty():
		return {"ok": false, "reason": "unknown_asset"}
	if not _string_array(launcher.get("missileIds", [])).has(missile_id):
		return {"ok": false, "reason": "incompatible_missile"}
	if stock(country_id, "launchers", launcher_id) < 1:
		return {"ok": false, "reason": "missing_launcher"}
	if stock(country_id, "missiles", missile_id) < 1:
		return {"ok": false, "reason": "missing_missile"}
	var target := _target_unit(target_unit_id)
	if target.is_empty():
		return {"ok": false, "reason": "unknown_target"}
	var target_owner := str(target.get("ownerId", ""))
	if target_owner == country_id:
		return {"ok": false, "reason": "friendly_target"}
	if diplomacy != null and diplomacy.has_method("is_hostile") and not bool(diplomacy.is_hostile(country_id, target_owner)):
		return {"ok": false, "reason": "not_hostile"}
	return {"ok": true, "target": target, "missile": missile, "launcher": launcher}

func launch(country_id: String, launcher_id: String, missile_id: String, target_unit_id: int) -> Dictionary:
	var check := can_launch(country_id, launcher_id, missile_id, target_unit_id)
	if not bool(check.get("ok", false)):
		return check
	_add_stock(country_id, "missiles", missile_id, -1)
	var target: Dictionary = check.get("target", {})
	var missile: Dictionary = check.get("missile", {})
	var damage := _strike_damage(missile)
	target["hp"] = maxf(0.0, float(target.get("hp", 0.0)) - damage)
	var destroyed := float(target.get("hp", 0.0)) <= 0.0
	if destroyed:
		_remove_target(target_unit_id)
	var report := {
		"ok": true,
		"countryId": country_id,
		"launcherId": launcher_id,
		"missileId": missile_id,
		"targetUnitId": target_unit_id,
		"damage": damage,
		"destroyed": destroyed,
	}
	emit_signal("strike_resolved", report.duplicate(true))
	return report

func stock(country_id: String, kind: String, asset_id: String) -> int:
	var country: Dictionary = arsenals.get(country_id, {})
	var bucket: Dictionary = country.get(kind, {})
	return int(bucket.get(asset_id, 0))

func _add_stock(country_id: String, kind: String, asset_id: String, amount: int) -> void:
	if not arsenals.has(country_id):
		arsenals[country_id] = {"missiles": {}, "launchers": {}}
	var country: Dictionary = arsenals[country_id]
	var bucket: Dictionary = country.get(kind, {})
	bucket[asset_id] = maxi(0, int(bucket.get(asset_id, 0)) + amount)
	country[kind] = bucket
	arsenals[country_id] = country

func _target_unit(target_unit_id: int) -> Dictionary:
	if production == null:
		return {}
	for value in production.spawned_units:
		if value is Dictionary and int(value.get("id", 0)) == target_unit_id:
			return value
	return {}

func _remove_target(target_unit_id: int) -> void:
	for index in range(production.spawned_units.size() - 1, -1, -1):
		if int(production.spawned_units[index].get("id", 0)) == target_unit_id:
			production.spawned_units.remove_at(index)
			return

func _unit_price(kind: String, definition: Dictionary) -> float:
	var family := str(definition.get("family", ""))
	var range_class := str(definition.get("range", ""))
	var base := 2800.0 if kind == "missiles" else 18000.0
	if family == "hypersonic": base *= 2.2
	elif family == "ballistic": base *= 1.5
	elif family == "supersonic": base *= 1.35
	if range_class == "icbm" or range_class == "slbm": base *= 2.4
	elif range_class == "intermediate" or range_class == "long": base *= 1.5
	return ceil(base * EXPORT_MARKUP)

func _delivery_hours(kind: String, definition: Dictionary, quantity: int) -> float:
	var base := 36.0 if kind == "missiles" else 120.0
	if str(definition.get("range", "")) == "icbm": base *= 1.8
	return ceil(base + float(quantity - 1) * base * 0.3)

func _strike_damage(missile: Dictionary) -> float:
	var family := str(missile.get("family", ""))
	var range_class := str(missile.get("range", ""))
	var damage := 85.0
	if family == "ballistic": damage = 150.0
	elif family == "hypersonic": damage = 190.0
	elif family == "supersonic": damage = 125.0
	if range_class == "icbm" or range_class == "slbm": damage *= 1.5
	return damage

func _string_array(value: Variant) -> Array[String]:
	var result: Array[String] = []
	if value is Array:
		for entry in value:
			result.append(str(entry))
	return result

func snapshot() -> Dictionary:
	return {"orders": orders.duplicate(true), "arsenals": arsenals.duplicate(true), "nextOrderId": next_order_id}

func restore(data: Dictionary) -> void:
	orders.clear()
	var restored_orders: Variant = data.get("orders", [])
	if restored_orders is Array:
		for value in restored_orders:
			if value is Dictionary:
				orders.append(value.duplicate(true))
	var restored_arsenals: Variant = data.get("arsenals", {})
	arsenals = restored_arsenals.duplicate(true) if restored_arsenals is Dictionary else {}
	next_order_id = maxi(1, int(data.get("nextOrderId", 1)))
	_bootstrap_arsenals()
