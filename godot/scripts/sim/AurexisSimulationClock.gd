extends Node
# Deterministic strategic clock for the Godot migration.
# Advances at a configurable multiplier so later systems can tick economy,
# production and combat from a single, consistent source of game time.

signal hour_elapsed(hour_index: int)
signal day_elapsed(day_index: int)

const HOURS_PER_DAY := 24

var paused: bool = false
var speed_multiplier: float = 1.0
var seconds_per_game_hour: float = 2.0
var total_hours: int = 0
var _accumulator: float = 0.0

func _ready() -> void:
	process_mode = Node.PROCESS_MODE_ALWAYS

func _process(delta: float) -> void:
	if paused or speed_multiplier <= 0.0 or seconds_per_game_hour <= 0.0:
		return
	_accumulator += delta * speed_multiplier
	while _accumulator >= seconds_per_game_hour:
		_accumulator -= seconds_per_game_hour
		total_hours += 1
		emit_signal("hour_elapsed", total_hours)
		if total_hours % HOURS_PER_DAY == 0:
			emit_signal("day_elapsed", total_hours / HOURS_PER_DAY)

func set_paused(value: bool) -> void:
	paused = value

func set_speed(multiplier: float) -> void:
	speed_multiplier = clampf(multiplier, 0.0, 16.0)

func current_day() -> int:
	return int(floor(total_hours / float(HOURS_PER_DAY)))

func current_hour_of_day() -> int:
	return total_hours % HOURS_PER_DAY

func force_advance_hours(count: int) -> void:
	for i in range(maxi(count, 0)):
		total_hours += 1
		emit_signal("hour_elapsed", total_hours)
		if total_hours % HOURS_PER_DAY == 0:
			emit_signal("day_elapsed", total_hours / HOURS_PER_DAY)

func snapshot() -> Dictionary:
	return {
		"totalHours": total_hours,
		"paused": paused,
		"speedMultiplier": speed_multiplier,
		"secondsPerGameHour": seconds_per_game_hour,
		"accumulator": _accumulator,
	}

func restore_snapshot(data: Dictionary) -> void:
	total_hours = maxi(0, int(data.get("totalHours", 0)))
	paused = bool(data.get("paused", paused))
	speed_multiplier = clampf(float(data.get("speedMultiplier", speed_multiplier)), 0.0, 16.0)
	seconds_per_game_hour = maxf(0.05, float(data.get("secondsPerGameHour", seconds_per_game_hour)))
	_accumulator = clampf(float(data.get("accumulator", 0.0)), 0.0, seconds_per_game_hour)
