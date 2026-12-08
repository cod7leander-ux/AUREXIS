extends Node
# Versioned, atomic save/load service for the Godot migration.
#
# The service serializes only mutable campaign state. Static catalogues remain in
# data/*.json and are reloaded through AurexisDataBridge on boot, so future data
# updates do not duplicate large tables inside save files.

signal saved(path: String, payload: Dictionary)
signal loaded(path: String, payload: Dictionary)
signal save_failed(path: String, reason: String)
signal load_failed(path: String, reason: String)

const SAVE_VERSION := 3
const DEFAULT_PATH := "user://aurexis_autosave.json"

var clock: Node = null
var economy: Node = null
var production: Node = null
var movement: Node = null
var diplomacy: Node = null
var arms_market: Node = null

func setup(clock_service: Node, economy_service: Node, production_service: Node, movement_service: Node = null, diplomacy_service: Node = null, arms_market_service: Node = null) -> void:
	clock = clock_service
	economy = economy_service
	production = production_service
	movement = movement_service
	diplomacy = diplomacy_service
	arms_market = arms_market_service

func save_game(path: String = DEFAULT_PATH, player_country_id: String = "") -> Dictionary:
	var payload := snapshot(player_country_id)
	var result := _write_atomic(path, JSON.stringify(payload, "  "))
	if not bool(result.get("ok", false)):
		emit_signal("save_failed", path, String(result.get("reason", "write_failed")))
		return result
	emit_signal("saved", path, payload.duplicate(true))
	return {"ok": true, "path": path, "payload": payload}

func load_game(path: String = DEFAULT_PATH) -> Dictionary:
	if not FileAccess.file_exists(path):
		var missing := {"ok": false, "reason": "missing_save"}
		emit_signal("load_failed", path, "missing_save")
		return missing
	var file := FileAccess.open(path, FileAccess.READ)
	if file == null:
		var open_reason := "open_failed_%d" % FileAccess.get_open_error()
		emit_signal("load_failed", path, open_reason)
		return {"ok": false, "reason": open_reason}
	var text := file.get_as_text()
	file.close()
	var parsed: Variant = JSON.parse_string(text)
	if not parsed is Dictionary:
		emit_signal("load_failed", path, "invalid_json")
		return {"ok": false, "reason": "invalid_json"}
	var payload: Dictionary = _migrate(parsed)
	if payload.is_empty():
		emit_signal("load_failed", path, "unsupported_version")
		return {"ok": false, "reason": "unsupported_version"}
	apply_snapshot(payload)
	emit_signal("loaded", path, payload.duplicate(true))
	return {"ok": true, "path": path, "payload": payload, "playerCountryId": String(payload.get("playerCountryId", ""))}

func snapshot(player_country_id: String = "") -> Dictionary:
	return {
		"version": SAVE_VERSION,
		"savedAtUnix": Time.get_unix_time_from_system(),
		"playerCountryId": player_country_id,
		"clock": clock.snapshot() if clock != null and clock.has_method("snapshot") else {},
		"economy": economy.snapshot_all() if economy != null and economy.has_method("snapshot_all") else {},
		"production": production.snapshot() if production != null and production.has_method("snapshot") else {},
		"movement": movement.snapshot() if movement != null and movement.has_method("snapshot") else {},
		"diplomacy": diplomacy.snapshot() if diplomacy != null and diplomacy.has_method("snapshot") else {},
		"armsMarket": arms_market.snapshot() if arms_market != null and arms_market.has_method("snapshot") else {},
	}

func apply_snapshot(payload: Dictionary) -> void:
	if clock != null and clock.has_method("restore_snapshot"):
		var clock_data: Variant = payload.get("clock", {})
		clock.restore_snapshot(clock_data if clock_data is Dictionary else {})
	if economy != null and economy.has_method("restore_all"):
		var economy_data: Variant = payload.get("economy", {})
		economy.restore_all(economy_data if economy_data is Dictionary else {})
	if production != null and production.has_method("restore_snapshot"):
		var production_data: Variant = payload.get("production", {})
		production.restore_snapshot(production_data if production_data is Dictionary else {})
	if movement != null and movement.has_method("restore"):
		var movement_data: Variant = payload.get("movement", {})
		movement.restore(movement_data if movement_data is Dictionary else {})
	if diplomacy != null and diplomacy.has_method("restore"):
		var diplomacy_data: Variant = payload.get("diplomacy", {})
		# Version 1 saves predate diplomacy: keep the freshly bootstrapped neutral
		# matrix instead of wiping it with an empty table.
		if diplomacy_data is Dictionary and not diplomacy_data.is_empty():
			diplomacy.restore(diplomacy_data)
	if arms_market != null and arms_market.has_method("restore"):
		var market_data: Variant = payload.get("armsMarket", {})
		arms_market.restore(market_data if market_data is Dictionary else {})

func _migrate(raw_payload: Dictionary) -> Dictionary:
	var version := int(raw_payload.get("version", 0))
	if version == SAVE_VERSION:
		return raw_payload.duplicate(true)
	if version == 2:
		var upgraded_v2 := raw_payload.duplicate(true)
		upgraded_v2["version"] = SAVE_VERSION
		if not upgraded_v2.has("armsMarket"):
			upgraded_v2["armsMarket"] = {}
		return upgraded_v2
	if version == 1:
		var upgraded := raw_payload.duplicate(true)
		upgraded["version"] = SAVE_VERSION
		if not upgraded.has("movement"):
			upgraded["movement"] = {}
		if not upgraded.has("diplomacy"):
			upgraded["diplomacy"] = {}
		upgraded["armsMarket"] = {}
		return upgraded
	# Pre-release Godot saves had no version but used the same top-level keys.
	if version == 0 and raw_payload.has("clock") and raw_payload.has("economy") and raw_payload.has("production"):
		var migrated := raw_payload.duplicate(true)
		migrated["version"] = SAVE_VERSION
		migrated["movement"] = {}
		migrated["diplomacy"] = {}
		migrated["armsMarket"] = {}
		return migrated
	return {}

func _write_atomic(path: String, text: String) -> Dictionary:
	# DirAccess absolute operations do not accept res:// or user:// URIs. Resolve
	# them first so saves work identically on Android, desktop and headless CI.
	var absolute_path := ProjectSettings.globalize_path(path)
	var directory_path := absolute_path.get_base_dir()
	var mkdir_code := DirAccess.make_dir_recursive_absolute(directory_path)
	if mkdir_code != OK:
		return {"ok": false, "reason": "directory_create_failed_%d" % mkdir_code}
	var temp_path := "%s.tmp" % absolute_path
	var temp := FileAccess.open(temp_path, FileAccess.WRITE)
	if temp == null:
		return {"ok": false, "reason": "temp_open_failed_%d" % FileAccess.get_open_error()}
	temp.store_string(text)
	temp.flush()
	temp.close()
	if FileAccess.file_exists(absolute_path):
		var remove_code := DirAccess.remove_absolute(absolute_path)
		if remove_code != OK:
			DirAccess.remove_absolute(temp_path)
			return {"ok": false, "reason": "replace_remove_failed_%d" % remove_code}
	var rename_code := DirAccess.rename_absolute(temp_path, absolute_path)
	if rename_code != OK:
		DirAccess.remove_absolute(temp_path)
		return {"ok": false, "reason": "rename_failed_%d" % rename_code}
	return {"ok": true}
