extends Control
## 舞台後台實體控台視覺化模組（推桿／段位燈／刻度槽／警示燈／音控 VU 錶）。
## 全向量繪製，確保 1080p／4K 銳利清晰，與皇室鈷藍＋暖金銅 UI 風格完全統一。

enum Mode { FADER, STEP_LEDS, SCALE_METER, ALERT_LAMP, VU_METER }

var mode: Mode = Mode.FADER
var value: float = 0.0
var max_value: float = 1.0
var active_flag: bool = true
var infinite_flag: bool = false

var _display_value: float = 0.0
var _tween: Tween = null
var _vu_phase: float = 0.0
var _vu_levels: PackedFloat32Array = PackedFloat32Array([0.35, 0.55, 0.72, 0.48, 0.64, 0.80, 0.58, 0.42, 0.28, 0.18])


func _ready() -> void:
	mouse_filter = Control.MOUSE_FILTER_IGNORE
	if mode == Mode.VU_METER:
		_vu_phase = randf() * TAU
		set_process(DisplayServer.get_name() != "headless")
	else:
		set_process(false)


func _exit_tree() -> void:
	if _tween != null and _tween.is_valid():
		_tween.kill()
	_tween = null


func configure(p_mode: Mode, p_min_size: Vector2) -> void:
	mode = p_mode
	custom_minimum_size = p_min_size
	if is_inside_tree():
		set_process(mode == Mode.VU_METER and DisplayServer.get_name() != "headless")
	queue_redraw()


func set_gauge_state(p_value: float, p_max: float = 1.0, p_active: bool = true, p_infinite: bool = false) -> void:
	value = p_value
	max_value = maxf(p_max, 1.0)
	active_flag = p_active
	infinite_flag = p_infinite

	if mode == Mode.FADER and is_inside_tree() and DisplayServer.get_name() != "headless":
		if _tween != null and _tween.is_valid():
			_tween.kill()
		_tween = create_tween()
		_tween.tween_method(_set_display_value, _display_value, value, 0.18).set_trans(Tween.TRANS_CUBIC).set_ease(Tween.EASE_OUT)
	else:
		_display_value = value
		queue_redraw()


func _set_display_value(v: float) -> void:
	_display_value = v
	queue_redraw()


func _process(delta: float) -> void:
	if mode != Mode.VU_METER:
		return
	_vu_phase += delta * (4.2 if active_flag else 2.5)
	queue_redraw()


func _draw() -> void:
	match mode:
		Mode.FADER:
			_draw_fader()
		Mode.STEP_LEDS:
			_draw_step_leds()
		Mode.SCALE_METER:
			_draw_scale_meter()
		Mode.ALERT_LAMP:
			_draw_alert_lamp()
		Mode.VU_METER:
			_draw_vu_meter()


func _draw_fader() -> void:
	var w := size.x
	var h := size.y
	if w <= 4.0 or h <= 4.0:
		return
	var pad_x := 14.0
	var track_w := maxf(w - pad_x * 2.0, 10.0)
	var track_h := 8.0
	var track_y := (h - track_h) * 0.5
	var ratio := clampf(_display_value / max_value, 0.0, 1.0)

	# 凹槽底軌
	draw_rect(Rect2(pad_x, track_y, track_w, track_h), Color(0.02, 0.05, 0.14, 0.95), true)
	draw_rect(Rect2(pad_x, track_y, track_w, track_h), Color(0.62, 0.49, 0.24, 0.65), false, 1.5)

	# 刻度線
	for i in range(5):
		var tx := pad_x + track_w * (float(i) / 4.0)
		draw_line(Vector2(tx, track_y - 5.0), Vector2(tx, track_y - 1.5), Color(0.85, 0.72, 0.40, 0.55), 1.5)
		draw_line(Vector2(tx, track_y + track_h + 1.5), Vector2(tx, track_y + track_h + 5.0), Color(0.85, 0.72, 0.40, 0.55), 1.5)

	# 暖金發光進度條
	var fill_w := track_w * ratio
	if fill_w > 1.0:
		draw_rect(Rect2(pad_x + 1.0, track_y + 1.5, maxf(fill_w - 2.0, 1.0), track_h - 3.0), Color(0.98, 0.78, 0.26, 0.92), true)

	# 金銅實體推桿帽
	var cap_w := 24.0
	var cap_h := h - 4.0
	var cap_x := pad_x + track_w * ratio - cap_w * 0.5
	var cap_y := 2.0
	draw_rect(Rect2(cap_x, cap_y + 2.0, cap_w, cap_h), Color(0.0, 0.02, 0.08, 0.55), true)
	draw_rect(Rect2(cap_x, cap_y, cap_w, cap_h), Color(0.95, 0.77, 0.34, 1.0), true)
	draw_rect(Rect2(cap_x, cap_y, cap_w, cap_h), Color(1.0, 0.93, 0.68, 0.95), false, 1.5)
	# 推桿帽中線刻痕
	var mid_x := cap_x + cap_w * 0.5
	draw_line(Vector2(mid_x, cap_y + 4.0), Vector2(mid_x, cap_y + cap_h - 4.0), Color(0.28, 0.16, 0.03, 0.85), 2.2)


func _draw_step_leds() -> void:
	var count := maxi(1, int(round(max_value)))
	var active_count := clampi(int(round(value)), 0, count)
	var gap := 10.0
	var pad_x := 8.0
	var total_w := maxf(size.x - pad_x * 2.0, 20.0)
	var seg_w := (total_w - gap * float(count - 1)) / float(count)
	var seg_h := minf(size.y - 8.0, 14.0)
	var seg_y := (size.y - seg_h) * 0.5

	for i in range(count):
		var sx := pad_x + float(i) * (seg_w + gap)
		var lit := (i + 1) <= active_count
		var rect := Rect2(sx, seg_y, seg_w, seg_h)
		if lit:
			draw_rect(rect.grow(2.0), Color(1.0, 0.78, 0.22, 0.25), true)
			draw_rect(rect, Color(0.99, 0.80, 0.28, 1.0), true)
			draw_rect(Rect2(sx + 2.0, seg_y + 2.0, maxf(seg_w - 4.0, 2.0), seg_h * 0.36), Color(1.0, 0.97, 0.82, 0.68), true)
			draw_rect(rect, Color(1.0, 0.92, 0.62, 0.95), false, 1.5)
		else:
			draw_rect(rect, Color(0.03, 0.08, 0.20, 0.92), true)
			draw_rect(rect, Color(0.45, 0.48, 0.62, 0.45), false, 1.2)


func _draw_scale_meter() -> void:
	var count := maxi(1, int(round(max_value)))
	var active_count := count if infinite_flag else clampi(int(round(value)), 0, count)
	var gap := 6.0
	var pad_x := 8.0
	var total_w := maxf(size.x - pad_x * 2.0, 20.0)
	var seg_w := (total_w - gap * float(count - 1)) / float(count)
	var seg_h := minf(size.y - 8.0, 14.0)
	var seg_y := (size.y - seg_h) * 0.5

	for i in range(count):
		var sx := pad_x + float(i) * (seg_w + gap)
		var lit := (i + 1) <= active_count
		var rect := Rect2(sx, seg_y, seg_w, seg_h)
		if lit:
			var col := Color(0.28, 0.88, 0.56, 1.0) if infinite_flag else Color(0.98, 0.76, 0.24, 1.0)
			draw_rect(rect.grow(1.5), Color(col.r, col.g, col.b, 0.22), true)
			draw_rect(rect, col, true)
			draw_rect(rect, Color(1.0, 0.94, 0.72, 0.85), false, 1.2)
		else:
			draw_rect(rect, Color(0.03, 0.08, 0.20, 0.92), true)
			draw_rect(rect, Color(0.45, 0.48, 0.62, 0.42), false, 1.2)


func _draw_alert_lamp() -> void:
	var cy := size.y * 0.5
	var r := minf(size.y * 0.36, 9.0)
	var x_left := size.x * 0.32
	var x_right := size.x * 0.68

	# 左燈：不扣分（安全藍綠）；右燈：扣分（警示紅）
	var safe_on := not active_flag
	var warn_on := active_flag

	_draw_jewel_lamp(Vector2(x_left, cy), r, safe_on, Color(0.24, 0.86, 0.66, 1.0))
	_draw_jewel_lamp(Vector2(x_right, cy), r, warn_on, Color(0.95, 0.26, 0.22, 1.0))

	# 連接橫條
	var bar_col := Color(0.95, 0.32, 0.26, 0.55) if warn_on else Color(0.28, 0.82, 0.66, 0.55)
	draw_line(Vector2(x_left + r + 4.0, cy), Vector2(x_right - r - 4.0, cy), bar_col, 2.5)


func _draw_jewel_lamp(center: Vector2, r: float, lit: bool, lit_col: Color) -> void:
	draw_circle(center, r + 2.5, Color(0.75, 0.60, 0.28, 0.85))
	if lit:
		draw_circle(center, r + 6.0, Color(lit_col.r, lit_col.g, lit_col.b, 0.24))
		draw_circle(center, r, lit_col)
		draw_circle(center + Vector2(-r * 0.28, -r * 0.28), r * 0.34, Color(1.0, 1.0, 1.0, 0.72))
	else:
		draw_circle(center, r, Color(0.05, 0.10, 0.22, 0.95))


func _draw_vu_meter() -> void:
	var count := _vu_levels.size()
	var gap := 4.0
	var pad_x := 4.0
	var total_w := maxf(size.x - pad_x * 2.0, 20.0)
	var seg_w := (total_w - gap * float(count - 1)) / float(count)
	var seg_h := minf(size.y - 6.0, 12.0)
	var seg_y := (size.y - seg_h) * 0.5

	var level := 0.0
	if active_flag:
		level = 0.45 + 0.32 * sin(_vu_phase) + 0.16 * sin(_vu_phase * 2.3 + 0.8)
		level = clampf(level, 0.18, 0.96)
	var lit_count := int(round(level * float(count)))

	for i in range(count):
		var sx := pad_x + float(i) * (seg_w + gap)
		var rect := Rect2(sx, seg_y, seg_w, seg_h)
		if active_flag and i < lit_count:
			var col := Color(0.24, 0.86, 0.52, 1.0)
			if i >= count - 2:
				col = Color(0.98, 0.36, 0.24, 1.0)
			elif i >= count - 4:
				col = Color(0.99, 0.78, 0.24, 1.0)
			draw_rect(rect, col, true)
		else:
			draw_rect(rect, Color(0.04, 0.09, 0.22, 0.88), true)
			draw_rect(rect, Color(0.35, 0.44, 0.62, 0.32), false, 1.0)
