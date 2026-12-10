extends RefCounted
# Shared portrait-first tactical UI styling helpers for AUREXIS Godot screens.

const GOLD := Color(0.98, 0.76, 0.32)
const CYAN := Color(0.38, 0.86, 0.95)
const GREEN := Color(0.35, 0.88, 0.58)
const RED := Color(1.0, 0.34, 0.28)
const MUTED := Color(0.58, 0.72, 0.78)
const PANEL := Color(0.012, 0.028, 0.052, 0.965)
const PANEL_ALT := Color(0.020, 0.052, 0.086, 0.965)
const FIELD := Color(0.028, 0.073, 0.112, 0.94)
const BORDER_GOLD := Color(0.83, 0.62, 0.25, 0.92)
const BORDER_CYAN := Color(0.28, 0.70, 0.82, 0.78)

static func panel_style(accent: Color = BORDER_CYAN, radius: int = 22, fill: Color = PANEL) -> StyleBoxFlat:
	var style := StyleBoxFlat.new()
	style.bg_color = fill
	style.border_color = accent
	style.set_border_width_all(2)
	style.corner_radius_top_left = radius
	style.corner_radius_top_right = radius
	style.corner_radius_bottom_left = radius
	style.corner_radius_bottom_right = radius
	style.shadow_color = Color(0.0, 0.0, 0.0, 0.45)
	style.shadow_size = 14
	style.content_margin_left = 12
	style.content_margin_right = 12
	style.content_margin_top = 10
	style.content_margin_bottom = 10
	return style

static func button_style(accent: Color = BORDER_CYAN, fill: Color = FIELD) -> StyleBoxFlat:
	var style := StyleBoxFlat.new()
	style.bg_color = fill
	style.border_color = accent
	style.set_border_width_all(1)
	style.corner_radius_top_left = 14
	style.corner_radius_top_right = 14
	style.corner_radius_bottom_left = 14
	style.corner_radius_bottom_right = 14
	style.shadow_color = Color(0.0, 0.0, 0.0, 0.30)
	style.shadow_size = 6
	style.content_margin_left = 14
	style.content_margin_right = 14
	style.content_margin_top = 10
	style.content_margin_bottom = 10
	return style

static func card_style(accent: Color = BORDER_CYAN, available: bool = true) -> StyleBoxFlat:
	var edge := accent if available else Color(0.20, 0.29, 0.34, 0.65)
	var fill := PANEL_ALT if available else Color(0.014, 0.024, 0.034, 0.88)
	return panel_style(edge, 16, fill)

static func apply_title(label: Label, size: int = 28) -> void:
	if label == null:
		return
	label.add_theme_font_size_override("font_size", size)
	label.add_theme_color_override("font_color", GOLD)
	label.add_theme_constant_override("outline_size", 2)
	label.add_theme_color_override("font_outline_color", Color(0.0, 0.0, 0.0, 0.75))

static func apply_body(label: Label, size: int = 16, color: Color = MUTED) -> void:
	if label == null:
		return
	label.add_theme_font_size_override("font_size", size)
	label.add_theme_color_override("font_color", color)

static func apply_button(button: Button, accent: Color = BORDER_CYAN) -> void:
	if button == null:
		return
	button.add_theme_stylebox_override("normal", button_style(accent, FIELD))
	button.add_theme_stylebox_override("hover", button_style(accent.lightened(0.12), FIELD.lightened(0.07)))
	button.add_theme_stylebox_override("pressed", button_style(GOLD, Color(0.075, 0.060, 0.025, 0.96)))
	button.add_theme_stylebox_override("disabled", button_style(Color(0.20, 0.28, 0.32, 0.55), Color(0.018, 0.028, 0.038, 0.72)))
	button.add_theme_font_size_override("font_size", 17)
	button.add_theme_color_override("font_color", Color(0.88, 0.98, 1.0))
	button.add_theme_color_override("font_disabled_color", Color(0.36, 0.45, 0.49))

static func apply_progress(progress: ProgressBar) -> void:
	if progress == null:
		return
	var bg := panel_style(Color(0.14, 0.26, 0.31, 0.80), 8, Color(0.012, 0.022, 0.032, 0.90))
	var fg := panel_style(GOLD, 8, Color(0.78, 0.55, 0.18, 0.98))
	progress.add_theme_stylebox_override("background", bg)
	progress.add_theme_stylebox_override("fill", fg)

static func apply_tabs(tabs: TabContainer) -> void:
	if tabs == null:
		return
	tabs.add_theme_stylebox_override("panel", panel_style(BORDER_CYAN, 16, Color(0.008, 0.020, 0.036, 0.86)))
	tabs.add_theme_font_size_override("font_size", 17)
	tabs.add_theme_color_override("font_selected_color", GOLD)
	tabs.add_theme_color_override("font_unselected_color", MUTED)

static func make_badge(text: String, accent: Color = CYAN) -> Label:
	var label := Label.new()
	label.text = text
	label.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	label.vertical_alignment = VERTICAL_ALIGNMENT_CENTER
	label.custom_minimum_size = Vector2(82, 34)
	label.add_theme_stylebox_override("normal", panel_style(accent, 10, Color(accent.r * 0.10, accent.g * 0.10, accent.b * 0.10, 0.94)))
	apply_body(label, 13, accent)
	return label

static func make_section_label(text: String) -> Label:
	var label := Label.new()
	label.text = text
	apply_body(label, 18, GOLD)
	label.add_theme_constant_override("outline_size", 1)
	label.add_theme_color_override("font_outline_color", Color(0.0, 0.0, 0.0, 0.70))
	return label
