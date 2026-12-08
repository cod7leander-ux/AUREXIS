extends Node

var adapters: Array = []
var statuses: Dictionary = {}

func reset() -> void:
	adapters.clear()
	statuses.clear()

func register_adapter(adapter: Object) -> void:
	adapters.append(adapter)
	var id := "unknown"
	if adapter.has_method("tool_id"):
		id = adapter.tool_id()
	statuses[id] = {
		"available": adapter.has_method("is_available") and adapter.is_available(),
		"mode": adapter.call("mode") if adapter.has_method("mode") else "unreported",
		"notes": adapter.call("notes") if adapter.has_method("notes") else "",
	}

func summary() -> String:
	var parts: Array[String] = []
	for id in statuses.keys():
		var s: Dictionary = statuses[id]
		parts.append("%s=%s/%s" % [id, "available" if s.available else "fallback", s.mode])
	return ", ".join(parts)
