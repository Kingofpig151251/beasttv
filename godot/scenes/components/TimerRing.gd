extends Control

const Autoloads := preload("res://scenes/common/autoloads.gd")
const UiAnim := preload("res://scenes/common/ui_anim.gd")

signal second_ticked(whole_seconds: int)

@onready var bezel_tex: TextureRect = $BezelTex
@onready var timer_progress: TextureProgressBar = $TimerProgress
@onready var timer_label: Label = $TimerLabel

const RING_COLOR_ROYAL_GOLD := Color("#F7C948")
const RING_COLOR_ROYAL_AMBER := Color("#F59E0B")
const RING_COLOR_ROYAL_CRIMSON := Color("#F23847")
const TEXT_COLOR_IVORY := Color(1.0, 0.97, 0.88, 1.0)
const TEXT_COLOR_URGENT := Color("#FF4D4D")
const BEZEL_TINT_URGENT := Color(1.0, 0.72, 0.72, 1.0)
const FONT_SIZE_NORMAL := 52
const FONT_SIZE_URGENT := 76

var _max_seconds: float = 90.0
var _last_whole_sec: int = 90
var _pulse_tween: Tween
var _digit_tween: Tween
var _urgent: bool = false
var _current_font_size: int = FONT_SIZE_NORMAL


func _exit_tree() -> void:
	_pulse_tween = Autoloads.kill_tween(_pulse_tween)
	_digit_tween = Autoloads.kill_tween(_digit_tween)


func _ready() -> void:
	_setup_ring_texture()
	_update_visuals(_last_whole_sec, _max_seconds, false)


func _setup_ring_texture() -> void:
	var sz := 256
	var img := Image.create(sz, sz, false, Image.FORMAT_RGBA8)
	var center := Vector2(sz * 0.5, sz * 0.5)
	var outer_r := 122.0
	var inner_r := 109.0
	var aa := 2.0
	for y in range(sz):
		for x in range(sz):
			var d := Vector2(x + 0.5, y + 0.5).distance_to(center)
			var alpha := clampf((outer_r - d) / aa, 0.0, 1.0) * clampf((d - inner_r) / aa, 0.0, 1.0)
			if alpha > 0.001:
				img.set_pixel(x, y, Color(1.0, 1.0, 1.0, alpha))
			else:
				img.set_pixel(x, y, Color(0, 0, 0, 0))
	var tex := ImageTexture.create_from_image(img)
	timer_progress.texture_under = tex
	timer_progress.tint_under = Color(0.02, 0.05, 0.14, 0.35)
	timer_progress.texture_progress = tex
	timer_progress.tint_progress = RING_COLOR_ROYAL_GOLD
	if timer_label.label_settings != null:
		timer_label.label_settings = timer_label.label_settings.duplicate()


func reset(total_seconds: float) -> void:
	stop_pulse()
	_max_seconds = maxf(1.0, total_seconds)
	_last_whole_sec = int(ceil(total_seconds))
	timer_progress.max_value = _max_seconds
	timer_progress.value = total_seconds
	_update_visuals(_last_whole_sec, total_seconds, false)


func set_time(time_left: float) -> void:
	timer_progress.value = maxf(0.0, time_left)
	var whole := int(ceil(maxf(0.0, time_left)))
	if whole != _last_whole_sec:
		_last_whole_sec = whole
		_update_visuals(whole, time_left, true)
		if whole <= 10 and whole > 0:
			_start_urgent_pulse()
		second_ticked.emit(whole)


func is_urgent() -> bool:
	return _urgent


func get_digit_font_size() -> int:
	return _current_font_size


func clear_urgent() -> void:
	_urgent = false
	stop_pulse()
	_current_font_size = FONT_SIZE_NORMAL
	if bezel_tex != null:
		bezel_tex.modulate = Color.WHITE
	if timer_label != null and timer_label.label_settings != null:
		timer_label.label_settings.font_size = _current_font_size
		timer_label.label_settings.font_color = TEXT_COLOR_IVORY


func stop_pulse() -> void:
	if _pulse_tween != null and _pulse_tween.is_valid():
		_pulse_tween.kill()
	_pulse_tween = null
	scale = Vector2.ONE


func _update_visuals(whole: int, time_left: float, pop_digit: bool) -> void:
	timer_label.text = str(whole)
	var ratio := time_left / maxf(1.0, _max_seconds)
	var ring_col := RING_COLOR_ROYAL_GOLD
	var text_col := TEXT_COLOR_IVORY
	if whole <= 10:
		_urgent = true
		ring_col = RING_COLOR_ROYAL_CRIMSON
		text_col = TEXT_COLOR_URGENT
		_current_font_size = FONT_SIZE_URGENT
		if bezel_tex != null:
			bezel_tex.modulate = BEZEL_TINT_URGENT
	else:
		_urgent = false
		stop_pulse()
		_current_font_size = FONT_SIZE_NORMAL
		if ratio <= 0.28:
			ring_col = RING_COLOR_ROYAL_AMBER
		if bezel_tex != null:
			bezel_tex.modulate = Color.WHITE
	timer_progress.tint_progress = ring_col
	if timer_label.label_settings != null:
		timer_label.label_settings.font_size = _current_font_size
		timer_label.label_settings.font_color = text_col
	if pop_digit and whole <= 10 and whole > 0:
		_digit_tween = UiAnim.pop_spring(self, timer_label, UiAnim.POP_MEDIUM_SCALE, UiAnim.POP_MEDIUM_DUR, _digit_tween)


func _start_urgent_pulse() -> void:
	timer_progress.tint_progress = RING_COLOR_ROYAL_CRIMSON
	if _pulse_tween != null and _pulse_tween.is_valid():
		return
	pivot_offset = size * 0.5
	_pulse_tween = create_tween().set_loops()
	_pulse_tween.tween_property(self, "scale", Vector2(1.08, 1.08), 0.5).set_ease(Tween.EASE_IN_OUT)
	_pulse_tween.tween_property(self, "scale", Vector2.ONE, 0.5).set_ease(Tween.EASE_IN_OUT)
