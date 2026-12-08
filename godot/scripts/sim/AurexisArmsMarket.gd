extends Node
# Export market for origin-locked aircraft.
#
# A country may not directly produce another country's fighter, but it can buy it
# from the origin country when diplomacy allows and the seller has a real city
# capable of producing that aircraft. The contract is paid up front, advances on
# the campaign clock, and delivers a real spawned unit owned by the buyer.

signal contract_requested(contract: Dictionary)
signal contract_progress(contract: Dictionary)
signal contract_delivered(contract: Dictionary, unit: Dictionary)
signal contract_rejected(reason: String, details: Dictionary)

const PRICE_WEIGHTS := {
	"money": 1.0,
	"materials": 2.0,
	"rareEarth": 8.0,
	"fuel": 1.2,
	"ammunition": 1.5,
	"industry": 4.0,
	"manpower": 0.8,
	"energy": 1.0,
}
const EXPORT_MARKUP := 1.4
const SELLER_REVENUE_SHARE := 0.85
const DELIVERY_BUFFER_HOURS := 12.0

var economy: Node = null
var production: Node = null
var diplomacy: Node = null
var contracts: Array[Dictionary] = []
var next_contract_id: int = 1

func setup(economy_service: Node, production_service: Node, diplomacy_service: Node = null) -> void:
	economy = economy_service
	production = production_service
	diplomacy = diplomacy_service

func can_buy(buyer_id: String, unit_id: String, seller_id: String = "") -> Dictionary:
	if economy == null or production == null:
		return {"ok": false, "reason": "market_unavailable"}
	if buyer_id.is_empty():
		return {"ok": false, "reason": "missing_buyer"}
	var unit: Dictionary = AurexisDataBridge.get_by_id("units", unit_id)
	if unit.is_empty():
		return {"ok": false, "reason": "unknown_unit"}
	if not String(unit_id).begins_with("unit.fighter."):
		return {"ok": false, "reason": "not_exportable"}
	var origin := String(unit.get("originCountryId", ""))
	if origin.is_empty():
		return {"ok": false, "reason": "missing_origin"}
	var seller := seller_id if not seller_id.is_empty() else origin
	if seller != origin:
		return {"ok": false, "reason": "seller_not_origin", "origin": origin, "sellerId": seller}
	if buyer_id == seller:
		return {"ok": false, "reason": "domestic_production"}
	if AurexisDataBridge.get_by_id("countries", buyer_id).is_empty() or AurexisDataBridge.get_by_id("countries", seller).is_empty():
		return {"ok": false, "reason": "unknown_country"}
	if diplomacy != null and diplomacy.has_method("is_hostile") and bool(diplomacy.is_hostile(buyer_id, seller)):
		return {"ok": false, "reason": "hostile"}
	var buyer_state: Variant = economy.get_state(buyer_id)
	var seller_state: Variant = economy.get_state(seller)
	if buyer_state == null or seller_state == null:
		return {"ok": false, "reason": "missing_economy"}
	var producer_city := _seller_city_for(seller, unit_id)
	if producer_city.is_empty():
		return {"ok": false, "reason": "seller_cannot_produce"}
	var price := _export_price(unit)
	if buyer_state.amount("money") < price:
		return {"ok": false, "reason": "insufficient_money", "price": price}
	return {
		"ok": true,
		"buyerId": buyer_id,
		"sellerId": seller,
		"unitId": unit_id,
		"producerCityId": producer_city,
		"price": price,
		"deliveryHours": _delivery_hours(unit),
	}

func request_purchase(buyer_id: String, unit_id: String, seller_id: String = "") -> Dictionary:
	var check := can_buy(buyer_id, unit_id, seller_id)
	if not bool(check.get("ok", false)):
		emit_signal("contract_rejected", String(check.get("reason", "unknown")), check.duplicate(true))
		return check
	var buyer_state: Variant = economy.get_state(String(check.get("buyerId", "")))
	var seller_state: Variant = economy.get_state(String(check.get("sellerId", "")))
	var price := float(check.get("price", 0.0))
	if buyer_state == null or seller_state == null or not buyer_state.spend({"money": price}):
		var failed := {"ok": false, "reason": "insufficient_money", "price": price}
		emit_signal("contract_rejected", "insufficient_money", failed.duplicate(true))
		return failed
	seller_state.add_resource("money", price * SELLER_REVENUE_SHARE)
	var contract: Dictionary = {
		"id": next_contract_id,
		"buyerId": String(check.get("buyerId", "")),
		"sellerId": String(check.get("sellerId", "")),
		"unitId": String(check.get("unitId", "")),
		"producerCityId": String(check.get("producerCityId", "")),
		"price": price,
		"sellerRevenue": price * SELLER_REVENUE_SHARE,
		"remainingHours": float(check.get("deliveryHours", 1.0)),
		"totalHours": float(check.get("deliveryHours", 1.0)),
		"status": "queued",
		"deliveredUnitId": 0,
	}
	next_contract_id += 1
	contracts.append(contract)
	emit_signal("contract_requested", contract.duplicate(true))
	return {"ok": true, "contract": contract.duplicate(true)}

func process_hour(hour_index: int) -> void:
	var completed: Array[int] = []
	for index in range(contracts.size()):
		var contract: Dictionary = contracts[index]
		if String(contract.get("status", "")) != "queued":
			continue
		contract["remainingHours"] = maxf(0.0, float(contract.get("remainingHours", 0.0)) - 1.0)
		contracts[index] = contract
		emit_signal("contract_progress", contract.duplicate(true))
		if float(contract.get("remainingHours", 0.0)) <= 0.0:
			completed.append(int(contract.get("id", 0)))
	for contract_id in completed:
		_deliver(contract_id, hour_index)

func _deliver(contract_id: int, hour_index: int) -> void:
	for index in range(contracts.size()):
		var contract: Dictionary = contracts[index]
		if int(contract.get("id", 0)) != contract_id or String(contract.get("status", "")) != "queued":
			continue
		var unit := _spawn_export_unit(contract)
		if unit.is_empty():
			contract["status"] = "failed"
			contracts[index] = contract
			return
		contract["status"] = "delivered"
		contract["remainingHours"] = 0.0
		contract["deliveredUnitId"] = int(unit.get("id", 0))
		contract["deliveryHour"] = hour_index
		contracts[index] = contract
		emit_signal("contract_delivered", contract.duplicate(true), unit.duplicate(true))
		return

func _spawn_export_unit(contract: Dictionary) -> Dictionary:
	if production == null:
		return {}
	var unit_def: Dictionary = AurexisDataBridge.get_by_id("units", String(contract.get("unitId", "")))
	var buyer_country: Dictionary = AurexisDataBridge.get_by_id("countries", String(contract.get("buyerId", "")))
	if unit_def.is_empty() or buyer_country.is_empty():
		return {}
	var capital_id := String(buyer_country.get("capitalCityId", ""))
	var city: Dictionary = AurexisDataBridge.get_by_id("cities", capital_id)
	if city.is_empty():
		city = AurexisDataBridge.get_by_id("cities", String(contract.get("producerCityId", "")))
	var unit: Dictionary = {
		"id": int(production.next_unit_id),
		"defId": String(contract.get("unitId", "")),
		"ownerId": String(contract.get("buyerId", "")),
		"sellerId": String(contract.get("sellerId", "")),
		"cityId": capital_id,
		"lat": float(city.get("lat", 0.0)),
		"lon": float(city.get("lon", 0.0)),
		"hp": float(unit_def.get("hp", 1.0)),
		"maxHp": float(unit_def.get("hp", 1.0)),
		"fuel": float(unit_def.get("fuelCapacity", 0.0)),
		"ammunition": float(unit_def.get("ammoCapacity", 0.0)),
		"status": "delivered",
		"source": "arms_market",
	}
	production.next_unit_id += 1
	production.spawned_units.append(unit)
	production.emit_signal("unit_spawned", unit.duplicate(true))
	return unit

func _seller_city_for(seller_id: String, unit_id: String) -> String:
	if production == null:
		return ""
	for city_id in production.city_states.keys():
		var city: Dictionary = production.city_states[city_id]
		if String(city.get("ownerId", "")) != seller_id:
			continue
		var check: Dictionary = production.can_enqueue(seller_id, String(city_id), "unit", unit_id)
		if bool(check.get("ok", false)):
			return String(city_id)
	return ""

func _export_price(unit: Dictionary) -> float:
	var cost_value: Variant = unit.get("cost", {})
	var cost: Dictionary = cost_value if cost_value is Dictionary else {}
	var total := 0.0
	for key in cost.keys():
		var resource := String(key)
		total += float(cost[key]) * float(PRICE_WEIGHTS.get(resource, 1.0))
	return maxf(1000.0, ceil(total * EXPORT_MARKUP))

func _delivery_hours(unit: Dictionary) -> float:
	return maxf(12.0, ceil(float(unit.get("buildTimeHours", 1.0)) * 1.2 + DELIVERY_BUFFER_HOURS))

func active_contracts_for(country_id: String) -> Array[Dictionary]:
	var result: Array[Dictionary] = []
	for contract in contracts:
		if String(contract.get("buyerId", "")) == country_id or String(contract.get("sellerId", "")) == country_id:
			result.append(contract.duplicate(true))
	return result

func snapshot() -> Dictionary:
	return {
		"contracts": contracts.duplicate(true),
		"nextContractId": next_contract_id,
	}

func restore(data: Dictionary) -> void:
	contracts.clear()
	var restored: Variant = data.get("contracts", [])
	if restored is Array:
		for contract in restored:
			if contract is Dictionary:
				contracts.append(contract.duplicate(true))
	next_contract_id = maxi(1, int(data.get("nextContractId", next_contract_id)))
