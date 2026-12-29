extends Control
## 透視貼合式金屬滑動檔位開關（ConsoleDetent）。
## 依循左側控台斜邊金框的真實透視斜率繪製內凹深色金屬槽＋立體拉絲金滑塊，
## 徹底移除扁平貼紙外框，使用專案中文字型清晰呈現規則銘文與 2–4 檔刻度。

signal index_changed(new_index: int)

const COL_SLOT_BG := Color(0.032, 0.068, 0.145, 0.64)
const COL_SLOT_HOVER := Color(0.055, 0.108, 0.215, 0.74)
const COL_SLOT_FOCUS := Color(0.078, 0.145, 0.275, 0.84)
const COL_BRASS_RIM := Color(0.76, 0.60, 0.28, 0.56)
const COL_FOCUS_GLOW := Color(1.0, 0.86, 0.36, 0.98)
const COL_TRACK_BG := Color(0.018, 0.036, 0.082, 0.95)
const COL_TRACK_FILL := Color(0.98, 0.76, 0.24, 0.92)
const COL_TITLE := Color(0.98, 0.91, 0.70, 0.98)
const COL_TITLE_SHADOW := Color(0.02, 0.04, 0.10, 0.85)
const COL_TICK_DIM := Color(0.70, 0.80, 0.94, 0.76)
const COL_TICK_ACTIVE := Color(1.0, 0.94, 0.62, 1.0)
const COL_RIVET := Color(0.72, 0.56, 0.26, 0.70)

var title_text: String = ""
var options: Array[String] = []
var current_index: int = 0

# 右側斜邊透視縮排（px，對應 1920x1080 比例自動縮放，讓 4 條檔位右緣嚴格平行控台斜隔板）
var right_inset_top: float = 0.0
var right_inset_bot: float = 12.0

var _visual_t: float = 0.0
var _hovered: bool = false
var _dragging: bool = false
var _slide_tween: Tween = null


func _init() -> void:
	focus_mode = Control.FOCUS_ALL
	mouse_filter = Control.MOUSE_FILTER_STOP
	mouse_default_cursor_shape = Control.CURSOR_POINTING_HAND
	custom_minimum_size = Vector2(320, 74)


func _ready() -> void:
	focus_entered.connect(func() -> void: queue_redraw())
	focus_exited.connect(func() -> void: queue_redraw())
	mouse_entered.connect(func() -> void:
		_hovered = true
		queue_redraw()
	)
	mouse_exited.connect(func() -> void:
		_hovered = false
		queue_redraw()
	)


func configure(p_title: String, p_options: Array[String], p_index: int = 0) -> void:
	title_text = p_title
	options = p_options.duplicate()
	set_selected_index(p_index, false)


func set_perspective_inset(p_top_inset: float, p_bot_inset: float) -> void:
	right_inset_top = p_top_inset
	right_inset_bot = p_bot_inset
	queue_redraw()


func set_selected_index(idx: int, animate: bool = true) -> void:
	var max_idx := maxi(0, options.size() - 1)
	var clamped := clampi(idx, 0, max_idx)
	current_index = clamped
	var target_t := float(clamped) / float(max_idx) if max_idx > 0 else 0.0
	if animate and is_inside_tree() and DisplayServer.get_name() != "headless":
		if _slide_tween != null and _slide_tween.is_valid():
			_slide_tween.kill()
		_slide_tween = create_tween()
		_slide_tween.tween_method(_set_visual_t, _visual_t, target_t, 0.14).set_trans(Tween.TRANS_BACK).set_ease(Tween.EASE_OUT)
	else:
		_visual_t = target_t
		queue_redraw()


func _set_visual_t(v: float) -> void:
	_visual_t = v
	queue_redraw()


func _step(delta: int, wrap: bool = false) -> void:
	if options.size() <= 1:
		return
	var next := current_index + delta
	if wrap:
		next = posmod(next, options.size())
	else:
		next = clampi(next, 0, options.size() - 1)
	if next != current_index:
		set_selected_index(next, true)
		index_changed.emit(current_index)


func _ui_font() -> Font:
	var f := get_theme_default_font()
	return f if f != null else ThemeDB.fallback_font


func _scaled_insets() -> Vector2:
	# 以 492px 標準寬度等比例縮放透視縮排
	var scale_x := size.x / 492.0
	return Vector2(right_inset_top * scale_x, right_inset_bot * scale_x)


func _track_rect() -> Rect2:
	var w := size.x
	var h := size.y
	var insets := _scaled_insets()
	var mid_inset := lerpf(insets.x, insets.y, 0.32)
	var left := maxf(126.0, w * 0.325)
	var right := w - mid_inset - 24.0
	return Rect2(left, h * 0.25, maxf(76.0, right - left), maxf(11.0, h * 0.155))


func _index_from_local_x(lx: float) -> int:
	if options.size() <= 1:
		return 0
	var tr := _track_rect()
	var t := clampf((lx - tr.position.x) / maxf(1.0, tr.size.x), 0.0, 1.0)
	return clampi(int(round(t * float(options.size() - 1))), 0, options.size() - 1)


func _gui_input(event: InputEvent) -> void:
	if event is InputEventMouseButton:
		var mb := event as InputEventMouseButton
		if mb.button_index == MOUSE_BUTTON_LEFT:
			if mb.pressed:
				grab_focus()
				_dragging = true
				var idx := _index_from_local_x(mb.position.x)
				if idx != current_index:
					set_selected_index(idx, true)
					index_changed.emit(current_index)
				accept_event()
			else:
				_dragging = false
				accept_event()
	elif event is InputEventMouseMotion and _dragging:
		var mm := event as InputEventMouseMotion
		var idx := _index_from_local_x(mm.position.x)
		if idx != current_index:
			set_selected_index(idx, true)
			index_changed.emit(current_index)
		accept_event()
	elif event.is_action_pressed("ui_left"):
		if current_index > 0:
			_step(-1, false)
			accept_event()
	elif event.is_action_pressed("ui_right"):
		if current_index < options.size() - 1:
			_step(1, false)
			accept_event()
	elif event.is_action_pressed("ui_accept"):
		_step(1, true)
		accept_event()


func _draw() -> void:
	var w := size.x
	var h := size.y
	if w < 40.0 or h < 30.0:
		return

	var focused := has_focus()
	var insets := _scaled_insets()
	var r_top := w - insets.x
	var r_bot := w - insets.y

	# 1) 內凹梯形金屬槽（直接嵌於深藍控台板上，右緣嚴格平行斜角金柱）
	var poly := PackedVector2Array([
		Vector2(2.0, 2.0),
		Vector2(r_top - 2.0, 2.0),
		Vector2(r_bot - 2.0, h - 2.0),
		Vector2(2.0, h - 2.0),
	])
	var bg_col := COL_SLOT_FOCUS if focused else (COL_SLOT_HOVER if _hovered else COL_SLOT_BG)
	draw_colored_polygon(poly, bg_col)

	# 頂部內陰影條（凹槽立體感）
	var sh_h := clampf(h * 0.16, 6.0, 14.0)
	var inner_sh := PackedVector2Array([
		Vector2(3.0, 3.0),
		Vector2(r_top - 3.0, 3.0),
		Vector2(lerpf(r_top, r_bot, sh_h / h) - 3.0, 3.0 + sh_h),
		Vector2(3.0, 3.0 + sh_h),
	])
	draw_colored_polygon(inner_sh, Color(0.0, 0.01, 0.04, 0.42))

	# 底部微弱金屬反光線
	draw_line(Vector2(6.0, h - 2.5), Vector2(r_bot - 6.0, h - 2.5), Color(0.88, 0.74, 0.40, 0.24), 1.2)

	# 焦點發光外框或細緻古銅金邊框
	var outline := PackedVector2Array([
		Vector2(2.0, 2.0),
		Vector2(r_top - 2.0, 2.0),
		Vector2(r_bot - 2.0, h - 2.0),
		Vector2(2.0, h - 2.0),
		Vector2(2.0, 2.0),
	])
	if focused:
		draw_polyline(outline, Color(1.0, 0.84, 0.30, 0.28), 6.0, true)
		draw_polyline(outline, COL_FOCUS_GLOW, 2.4, true)
	else:
		draw_polyline(outline, COL_BRASS_RIM, 1.4, true)

	# 左側兩顆細緻銅鉚釘
	for ry in [11.0, h - 11.0]:
		var pt := Vector2(10.0, ry)
		draw_circle(pt, 2.6, COL_RIVET)
		draw_circle(pt + Vector2(-0.6, -0.6), 1.0, Color(1.0, 0.92, 0.68, 0.65))

	# 2) 左側清晰繁體中文規則標題（使用專案主題字型，零豆腐字）
	var font := _ui_font()
	var title_fs := clampi(int(round(h * 0.255)), 15, 23)
	var title_y := h * 0.5 + float(title_fs) * 0.35
	var title_max_w := maxf(80.0, _track_rect().position.x - 28.0)
	draw_string(font, Vector2(21.0, title_y + 1.5), title_text, HORIZONTAL_ALIGNMENT_LEFT, title_max_w, title_fs, COL_TITLE_SHADOW)
	draw_string(font, Vector2(20.0, title_y), title_text, HORIZONTAL_ALIGNMENT_LEFT, title_max_w, title_fs, COL_TITLE)

	# 3) 右側深凹滑動軌道
	var tr := _track_rect()
	var track_sb := StyleBoxFlat.new()
	track_sb.bg_color = COL_TRACK_BG
	track_sb.border_color = Color(0.68, 0.54, 0.25, 0.55)
	track_sb.set_border_width_all(1)
	track_sb.set_corner_radius_all(int(round(tr.size.y * 0.5)))
	draw_style_box(track_sb, tr)

	# 亮起暖金進度槽
	var knob_x := tr.position.x + tr.size.x * clampf(_visual_t, 0.0, 1.0)
	if knob_x > tr.position.x + 4.0:
		var fill_sb := StyleBoxFlat.new()
		fill_sb.bg_color = COL_TRACK_FILL
		fill_sb.set_corner_radius_all(int(round(tr.size.y * 0.4)))
		draw_style_box(fill_sb, Rect2(tr.position.x + 2.0, tr.position.y + 2.5, maxf(6.0, knob_x - tr.position.x - 2.0), tr.size.y - 5.0))

	# 4) 檔位凹槽刻度點與下方數值文字
	var count := options.size()
	var opt_fs := clampi(int(round(h * 0.215)), 13, 19)
	var opt_y := tr.position.y + tr.size.y + float(opt_fs) + 8.0
	for i in range(count):
		var frac := float(i) / float(maxi(1, count - 1)) if count > 1 else 0.5
		var tx := tr.position.x + tr.size.x * frac
		var is_sel := (i == current_index)
		# 軌道凹位小圓釘
		draw_circle(Vector2(tx, tr.position.y + tr.size.y * 0.5), 3.4 if is_sel else 2.6, Color(1.0, 0.95, 0.72, 0.95) if is_sel else Color(0.42, 0.52, 0.68, 0.75))

		var lbl := options[i]
		var lw := font.get_string_size(lbl, HORIZONTAL_ALIGNMENT_LEFT, -1, opt_fs).x
		var lx := clampf(tx - lw * 0.5, tr.position.x - 10.0, tr.end.x - lw + 10.0)
		if is_sel:
			var pill := StyleBoxFlat.new()
			pill.bg_color = Color(0.84, 0.64, 0.22, 0.26)
			pill.border_color = Color(1.0, 0.85, 0.36, 0.72)
			pill.set_border_width_all(1)
			pill.set_corner_radius_all(5)
			draw_style_box(pill, Rect2(lx - 6.0, opt_y - float(opt_fs) - 1.0, lw + 12.0, float(opt_fs) + 6.0))
		draw_string(font, Vector2(lx, opt_y), lbl, HORIZONTAL_ALIGNMENT_LEFT, -1, opt_fs, COL_TICK_ACTIVE if is_sel else COL_TICK_DIM)

	# 5) 立體拉絲金銅滑動撥塊（多層陰影＋高光＋防滑刻紋）
	var knob_w := clampf(h * 0.24, 18.0, 24.0)
	var knob_h := clampf(h * 0.36, 26.0, 34.0)
	var knob_rect := Rect2(knob_x - knob_w * 0.5, tr.position.y + tr.size.y * 0.5 - knob_h * 0.5, knob_w, knob_h)
	# 投射陰影
	var k_sh := StyleBoxFlat.new()
	k_sh.bg_color = Color(0.0, 0.01, 0.04, 0.62)
	k_sh.set_corner_radius_all(5)
	draw_style_box(k_sh, Rect2(knob_rect.position + Vector2(2.0, 3.0), knob_rect.size))
	# 滑塊主體
	var k_sb := StyleBoxFlat.new()
	k_sb.bg_color = Color(0.98, 0.86, 0.48, 1.0) if (focused or _dragging) else Color(0.88, 0.72, 0.34, 1.0)
	k_sb.border_color = Color(0.28, 0.18, 0.05, 0.96)
	k_sb.set_border_width_all(2)
	k_sb.set_corner_radius_all(5)
	draw_style_box(k_sb, knob_rect)
	# 頂部高光與中央雙刻紋
	draw_line(Vector2(knob_rect.position.x + 3.0, knob_rect.position.y + 3.0), Vector2(knob_rect.end.x - 3.0, knob_rect.position.y + 3.0), Color(1.0, 0.98, 0.86, 0.85), 1.6)
	var g_x1 := knob_rect.position.x + knob_w * 0.38
	var g_x2 := knob_rect.position.x + knob_w * 0.62
	draw_line(Vector2(g_x1, knob_rect.position.y + 7.0), Vector2(g_x1, knob_rect.end.y - 7.0), Color(0.32, 0.21, 0.06, 0.75), 1.4)
	draw_line(Vector2(g_x2, knob_rect.position.y + 7.0), Vector2(g_x2, knob_rect.end.y - 7.0), Color(0.32, 0.21, 0.06, 0.75), 1.4)
