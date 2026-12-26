extends RefCounted
## 03_Play 專屬視覺特效控制器：全螢幕色調閃光、印章蓋下、火花粒子、
## 最後 10 秒紅框／暗場／3-2-1 浮水印與按鈕微彈跳。

const Autoloads := preload("res://scenes/common/autoloads.gd")

const URGENT_SECONDS := 10.0
const WATERMARK_ALPHA := 0.12
const URGENT_EXTRA_BORDER_MIN := 5
const URGENT_EXTRA_BORDER_MAX := 6

var _host: Control = null
var _word_card: PanelContainer = null
var _foul_stamp: Label = null
var _foul_flash: ColorRect = null
var _dim_overlay: ColorRect = null
var _spark_burst: CPUParticles2D = null
var _countdown_watermark: Label = null

var _word_style: StyleBoxFlat = null
var _gold_color: Color = Color(0.871, 0.671, 0.267, 1.0)
var _gold_shadow: Color = Color(0.02, 0.04, 0.1, 0.36)
var _gold_widths: Array[int] = [5, 5, 5, 7]
var _stamp_home_pos: Vector2 = Vector2.ZERO
var _stamp_label_settings: LabelSettings = null

var _stamp_tween: Tween = null
var _flash_tween: Tween = null
var _dim_tween: Tween = null
var _number_tween: Tween = null


func bind(
	host: Control,
	word_card: PanelContainer,
	foul_stamp: Label,
	foul_flash: ColorRect,
	dim_overlay: ColorRect,
	spark_burst: CPUParticles2D,
	countdown_watermark: Label
) -> void:
	_host = host
	_word_card = word_card
	_foul_stamp = foul_stamp
	_foul_flash = foul_flash
	_dim_overlay = dim_overlay
	_spark_burst = spark_burst
	_countdown_watermark = countdown_watermark
	if _foul_stamp != null and _foul_stamp.label_settings != null:
		_stamp_label_settings = _foul_stamp.label_settings.duplicate() as LabelSettings
		_foul_stamp.label_settings = _stamp_label_settings


func setup_word_style() -> StyleBoxFlat:
	if _word_card == null:
		return null
	var base := _word_card.get_theme_stylebox("panel")
	if base is StyleBoxFlat:
		_word_style = (base as StyleBoxFlat).duplicate() as StyleBoxFlat
		_word_card.add_theme_stylebox_override("panel", _word_style)
		_gold_color = _word_style.border_color
		_gold_shadow = _word_style.shadow_color
		_gold_widths = [
			_word_style.border_width_left,
			_word_style.border_width_top,
			_word_style.border_width_right,
			_word_style.border_width_bottom,
		]
	return _word_style


func setup_spark_particles() -> void:
	if _spark_burst == null:
		return
	var size := 28
	var img := Image.create(size, size, false, Image.FORMAT_RGBA8)
	var center := (float(size) - 1.0) * 0.5
	for y in range(size):
		for x in range(size):
			var dx := absf(float(x) - center) / center
			var dy := absf(float(y) - center) / center
			var d := sqrt(dx * dx + dy * dy)
			var core := clampf(1.0 - d, 0.0, 1.0)
			core = core * core * (3.0 - 2.0 * core)
			var ray_h := clampf(1.0 - absf(float(y) - center) / 1.5, 0.0, 1.0) * clampf(1.0 - dx, 0.0, 1.0)
			var ray_v := clampf(1.0 - absf(float(x) - center) / 1.5, 0.0, 1.0) * clampf(1.0 - dy, 0.0, 1.0)
			var a := clampf(maxf(core, maxf(ray_h, ray_v)), 0.0, 1.0)
			img.set_pixel(x, y, Color(1.0, 0.95, 0.78, a))
	_spark_burst.texture = ImageTexture.create_from_image(img)
	var ramp := Gradient.new()
	ramp.offsets = PackedFloat32Array([0.0, 0.45, 1.0])
	ramp.colors = PackedColorArray([
		Color(1.0, 1.0, 0.86, 1.0),
		Color(1.0, 0.76, 0.28, 0.95),
		Color(1.0, 0.35, 0.08, 0.0),
	])
	_spark_burst.color_ramp = ramp


func capture_stamp_home() -> void:
	if _foul_stamp != null:
		_stamp_home_pos = _foul_stamp.position


func trigger_action_flash(tint: Color) -> void:
	if _host == null or _foul_flash == null:
		return
	var mat := _foul_flash.material as ShaderMaterial
	if mat == null:
		return
	_flash_tween = Autoloads.kill_tween(_flash_tween)
	mat.set_shader_parameter("tint_color", Vector3(tint.r, tint.g, tint.b))
	mat.set_shader_parameter("strength", 1.0)
	_flash_tween = _host.create_tween()
	_flash_tween.tween_method(func(v: float) -> void:
		if mat != null:
			mat.set_shader_parameter("strength", v)
	, 1.0, 0.0, 0.08)


func show_action_stamp(
	stamp_text: String,
	fill_color: Color,
	outline_color: Color,
	tilt_deg: float = -10.0
) -> void:
	if _host == null or _foul_stamp == null:
		return
	_foul_stamp.text = stamp_text
	if _stamp_label_settings != null:
		_stamp_label_settings.font_color = fill_color
		_stamp_label_settings.outline_color = outline_color
	_foul_stamp.visible = true
	_foul_stamp.modulate = Color.WHITE
	_foul_stamp.position = _stamp_home_pos
	_foul_stamp.pivot_offset = _foul_stamp.size * 0.5
	_foul_stamp.scale = Vector2(2.0, 2.0)
	_foul_stamp.rotation = deg_to_rad(tilt_deg)
	_stamp_tween = Autoloads.kill_tween(_stamp_tween)
	_stamp_tween = _host.create_tween()
	_stamp_tween.tween_property(_foul_stamp, "scale", Vector2.ONE, 0.13).set_trans(Tween.TRANS_BACK).set_ease(Tween.EASE_OUT)
	_stamp_tween.tween_interval(0.04)
	_stamp_tween.set_parallel(true)
	_stamp_tween.tween_property(_foul_stamp, "position:y", _stamp_home_pos.y + 70.0, 0.38).set_trans(Tween.TRANS_CUBIC).set_ease(Tween.EASE_IN)
	_stamp_tween.tween_property(_foul_stamp, "modulate:a", 0.0, 0.38).set_ease(Tween.EASE_IN)
	_stamp_tween.chain().tween_callback(func() -> void:
		if _foul_stamp != null:
			_foul_stamp.visible = false
			_foul_stamp.scale = Vector2.ONE
	)


func burst_sparks(fallback_target: Control = null) -> void:
	if _spark_burst == null:
		return
	if _word_card != null:
		_spark_burst.position = _word_card.global_position + _word_card.size * 0.5
	elif fallback_target != null:
		_spark_burst.position = fallback_target.global_position + fallback_target.size * 0.5
	_spark_burst.restart()
	_spark_burst.emitting = true


func bounce_badge(badge: Control) -> void:
	if _host == null or badge == null:
		return
	badge.pivot_offset = badge.size * 0.5
	badge.scale = Vector2(1.3, 1.3)
	var tw := _host.create_tween()
	tw.tween_property(badge, "scale", Vector2.ONE, 0.2).set_trans(Tween.TRANS_BACK).set_ease(Tween.EASE_OUT)


func bounce_button(btn: Control) -> void:
	if btn == null:
		return
	btn.pivot_offset = btn.size * 0.5
	var tw := btn.create_tween()
	tw.tween_property(btn, "scale", Vector2(0.96, 0.96), 0.05).set_ease(Tween.EASE_OUT)
	tw.tween_property(btn, "scale", Vector2.ONE, 0.12).set_trans(Tween.TRANS_BACK).set_ease(Tween.EASE_OUT)


func dim_background(target_alpha: float, duration: float) -> void:
	if _dim_overlay == null:
		return
	_dim_tween = Autoloads.kill_tween(_dim_tween)
	if duration <= 0.0 or _host == null:
		_dim_overlay.color = Color(_dim_overlay.color.r, _dim_overlay.color.g, _dim_overlay.color.b, target_alpha)
		return
	_dim_tween = _host.create_tween()
	_dim_tween.tween_property(_dim_overlay, "color:a", target_alpha, duration).set_trans(Tween.TRANS_SINE).set_ease(Tween.EASE_OUT)


func apply_urgent_frame(whole: int) -> void:
	if _word_style == null or _word_card == null:
		return
	var t := clampf(float(whole) / URGENT_SECONDS, 0.0, 1.0)
	var heat := clampf((URGENT_SECONDS + 1.0 - float(whole)) / 2.0, 0.0, 1.0)
	var red_col := Color(0.91, 0.16, 0.12, 1.0).lerp(Color(1.0, 0.36, 0.2, 1.0), 0.3 * (1.0 - t))
	_word_style.border_color = _gold_color.lerp(red_col, heat)
	_word_style.shadow_color = _gold_shadow.lerp(Color(0.9, 0.08, 0.05, 0.55), heat)
	if _gold_widths.size() >= 4:
		var extra := roundi(float(URGENT_EXTRA_BORDER_MIN) + float(URGENT_EXTRA_BORDER_MAX - URGENT_EXTRA_BORDER_MIN) * (1.0 - t))
		_word_style.border_width_left = _gold_widths[0] + extra
		_word_style.border_width_top = _gold_widths[1] + extra
		_word_style.border_width_right = _gold_widths[2] + extra
		_word_style.border_width_bottom = _gold_widths[3] + extra
	_word_card.queue_redraw()


func reset_urgent_frame() -> void:
	if _word_style == null or _word_card == null:
		return
	_word_style.border_color = _gold_color
	_word_style.shadow_color = _gold_shadow
	if _gold_widths.size() >= 4:
		_word_style.border_width_left = _gold_widths[0]
		_word_style.border_width_top = _gold_widths[1]
		_word_style.border_width_right = _gold_widths[2]
		_word_style.border_width_bottom = _gold_widths[3]
	_word_card.queue_redraw()


func show_urgent_number(whole: int) -> void:
	if _host == null or _countdown_watermark == null:
		return
	_countdown_watermark.text = str(whole)
	_countdown_watermark.visible = true
	_countdown_watermark.modulate = Color(1, 1, 1, WATERMARK_ALPHA)
	_countdown_watermark.pivot_offset = _countdown_watermark.size * 0.5
	_countdown_watermark.scale = Vector2(1.18, 1.18)
	_number_tween = Autoloads.kill_tween(_number_tween)
	_number_tween = _host.create_tween()
	_number_tween.tween_property(_countdown_watermark, "scale", Vector2.ONE, 0.30).set_trans(Tween.TRANS_BACK).set_ease(Tween.EASE_OUT)


func hide_urgent_number() -> void:
	_number_tween = Autoloads.kill_tween(_number_tween)
	if _countdown_watermark != null:
		_countdown_watermark.visible = false
		_countdown_watermark.modulate = Color(1, 1, 1, 0)


func kill_all() -> void:
	_stamp_tween = Autoloads.kill_tween(_stamp_tween)
	_flash_tween = Autoloads.kill_tween(_flash_tween)
	_dim_tween = Autoloads.kill_tween(_dim_tween)
	_number_tween = Autoloads.kill_tween(_number_tween)
