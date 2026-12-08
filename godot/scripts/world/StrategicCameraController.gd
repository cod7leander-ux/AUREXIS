extends Camera3D

const MAP_HALF_WIDTH := 1080.0
const MAP_HALF_HEIGHT := 540.0
const MIN_DISTANCE := 260.0
const MAX_DISTANCE := 1650.0

var focus := Vector3.ZERO
var target_distance := 980.0
var current_distance := 980.0
var touches: Dictionary = {}
var previous_pinch_distance := 0.0
var mouse_panning := false

func _ready() -> void:
	current = true
	fov = 38.0
	near = 1.0
	far = 6000.0
	_sync_transform()

func _process(delta: float) -> void:
	current_distance = lerpf(current_distance, target_distance, 1.0 - exp(-delta * 10.0))
	_sync_transform()

func _unhandled_input(event: InputEvent) -> void:
	if event is InputEventScreenTouch:
		if event.pressed:
			touches[event.index] = event.position
		else:
			touches.erase(event.index)
			previous_pinch_distance = 0.0
	elif event is InputEventScreenDrag:
		touches[event.index] = event.position
		if touches.size() == 1:
			_pan_by_pixels(event.relative)
		elif touches.size() >= 2:
			_apply_pinch()
	elif event is InputEventMouseButton:
		if event.button_index == MOUSE_BUTTON_MIDDLE or event.button_index == MOUSE_BUTTON_LEFT:
			mouse_panning = event.pressed
		if event.pressed and event.button_index == MOUSE_BUTTON_WHEEL_UP:
			zoom_by(0.88)
		elif event.pressed and event.button_index == MOUSE_BUTTON_WHEEL_DOWN:
			zoom_by(1.14)
	elif event is InputEventMouseMotion and mouse_panning:
		_pan_by_pixels(event.relative)

func _apply_pinch() -> void:
	var points := touches.values()
	if points.size() < 2:
		return
	var distance := Vector2(points[0]).distance_to(Vector2(points[1]))
	if previous_pinch_distance > 0.0 and distance > 1.0:
		zoom_by(previous_pinch_distance / distance)
	previous_pinch_distance = distance

func _pan_by_pixels(relative: Vector2) -> void:
	var viewport_size := get_viewport().get_visible_rect().size
	var scale := current_distance / maxf(480.0, viewport_size.y)
	focus.x -= relative.x * scale * 1.45
	focus.z -= relative.y * scale * 1.05
	focus.x = clampf(focus.x, -MAP_HALF_WIDTH, MAP_HALF_WIDTH)
	focus.z = clampf(focus.z, -MAP_HALF_HEIGHT, MAP_HALF_HEIGHT)

func zoom_by(multiplier: float) -> void:
	target_distance = clampf(target_distance * multiplier, MIN_DISTANCE, MAX_DISTANCE)

func focus_lat_lon(lat: float, lon: float, distance: float = 720.0) -> void:
	focus = Vector3(clampf(lon, -180.0, 180.0) * 6.0, 0.0, -clampf(lat, -90.0, 90.0) * 6.0)
	target_distance = clampf(distance, MIN_DISTANCE, MAX_DISTANCE)

func _sync_transform() -> void:
	position = focus + Vector3(0.0, current_distance * 0.78, current_distance * 0.62)
	look_at(focus, Vector3.UP)
