extends Control

signal second_ticked(whole_seconds: int)

@onready var bezel: Panel = $Bezel
@onready var timer_progress: TextureProgressBar = $TimerProgress
@onready var timer_label: Label = $TimerLabel

const RING_COLOR_ROYAL_GOLD := Color("#F7C948")
const RING_COLOR_ROYAL_AMBER := Color("#F59E0B")
const RING_COLOR_ROYAL_CRIMSON := Color("#F23847")
const TEXT_COLOR_IVORY := Color(1.0, 0.97, 0.88, 1.0)
const TEXT_COLOR_URGENT := Color("#FF4D4D")
const BEZEL_BORDER_GOLD := Color(0.93, 0.76, 0.34, 0.94)
const BEZEL_BORDER_CRIMSON := Color(0.98, 0.26, 0.30, 0.96)
const FONT_SIZE_NORMAL := 52
const FONT_SIZE_URGENT := 76

var _max_seconds: float = 90.0
var _last_whole_sec: int = 90
var _pulse_tween: Tween
var _urgent: bool = false
var _current_font_size: int = FONT_SIZE_NORMAL
var _bezel_style: StyleBoxFlat = null


func _ready() -> void:
	_setup_ring_texture()
	_update_visuals(_last_whole_sec, _max_seconds, false)


func _setup_ring_texture() -> void:
	var sz := 256
	var img := Image.create(sz, sz, false, Image.FORMAT_RGBA8)
	var track_img := Image.create(sz, sz, false, Image.FORMAT_RGBA8)
	var center := Vector2(sz * 0.5, sz * 0.5)
	var outer_r := 116.0
	var inner_r := 100.0
	var aa := 2.0
	for y in range(sz):
		for x in range(sz):
			var p := Vector2(x + 0.5, y + 0.5) - center
			var d := p.length()
			var alpha := clampf((outer_r - d) / aa, 0.0, 1.0) * clampf((d - inner_r) / aa, 0.0, 1.0)
			if alpha > 0.001:
				img.set_pixel(x, y, Color(1.0, 1.0, 1.0, alpha))
				# 錶盤底軌加上 12 處細微皇室刻度線
				var ang := fposmod(atan2(p.y, p.x) + PI * 0.5, TAU)
				var step := TAU / 12.0
				var rem := fposmod(ang, step)
				var dist_tick := minf(rem, step - rem) * d
				var tick_boost := 0.38 if dist_tick < 2.2 else 0.0
				track_img.set_pixel(x, y, Color(1.0, 0.92, 0.68, clampf((0.28 + tick_boost) * alpha, 0.0, 1.0)))
			else:
				img.set_pixel(x, y, Color(0, 0, 0, 0))
				track_img.set_pixel(x, y, Color(0, 0, 0, 0))
	var tex := ImageTexture.create_from_image(img)
	var track_tex := ImageTexture.create_from_image(track_img)
	timer_progress.texture_under = track_tex
	timer_progress.tint_under = Color(0.85, 0.72, 0.42, 0.55)
	timer_progress.texture_progress = tex
	timer_progress.tint_progress = RING_COLOR_ROYAL_GOLD
	if bezel != null:
		var base_sb := bezel.get_theme_stylebox("panel")
		if base_sb is StyleBoxFlat:
			_bezel_style = (base_sb as StyleBoxFlat).duplicate() as StyleBoxFlat
			bezel.add_theme_stylebox_override("panel", _bezel_style)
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
	if _bezel_style != null:
		_bezel_style.border_color = BEZEL_BORDER_GOLD
		_bezel_style.shadow_color = Color(0.01, 0.02, 0.08, 0.52)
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
		if _bezel_style != null:
			_bezel_style.border_color = BEZEL_BORDER_CRIMSON
			_bezel_style.shadow_color = Color(0.92, 0.14, 0.18, 0.55)
	else:
		_urgent = false
		stop_pulse()
		_current_font_size = FONT_SIZE_NORMAL
		if ratio <= 0.28:
			ring_col = RING_COLOR_ROYAL_AMBER
		if _bezel_style != null:
			_bezel_style.border_color = BEZEL_BORDER_GOLD
			_bezel_style.shadow_color = Color(0.01, 0.02, 0.08, 0.52)
	timer_progress.tint_progress = ring_col
	if timer_label.label_settings != null:
		timer_label.label_settings.font_size = _current_font_size
		timer_label.label_settings.font_color = text_col
	if pop_digit and whole <= 10 and whole > 0:
		timer_label.pivot_offset = timer_label.size * 0.5
		timer_label.scale = Vector2(1.22, 1.22)
		var pop := create_tween()
		pop.tween_property(timer_label, "scale", Vector2.ONE, 0.18).set_trans(Tween.TRANS_BACK).set_ease(Tween.EASE_OUT)


func _start_urgent_pulse() -> void:
	timer_progress.tint_progress = RING_COLOR_ROYAL_CRIMSON
	if _pulse_tween != null and _pulse_tween.is_valid():
		return
	pivot_offset = size * 0.5
	_pulse_tween = create_tween().set_loops()
	_pulse_tween.tween_property(self, "scale", Vector2(1.08, 1.08), 0.5).set_ease(Tween.EASE_IN_OUT)
	_pulse_tween.tween_property(self, "scale", Vector2.ONE, 0.5).set_ease(Tween.EASE_IN_OUT)
