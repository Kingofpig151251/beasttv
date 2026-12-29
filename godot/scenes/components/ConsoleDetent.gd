extends Control
## 透視貼合式金屬滑動檔位開關（ConsoleDetent）。
## 支援兩種模式：
## - baked_slot_mode = true（v4 全屏控台特寫）：背景完全透明，直接貼合底圖已烤入的
##   黃銅銘牌、標題與凹槽軌道，只繪製 3D 拉絲金滑塊與凹槽正下方的檔位刻度文字。
## - baked_slot_mode = false（舊版兼容）：自繪梯形凹槽＋標題＋刻度＋滑塊。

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
const COL_ETCH_DIM := Color(0.20, 0.13, 0.04, 0.86)
const COL_ETCH_ACTIVE := Color(1.0, 0.95, 0.66, 1.0)
const COL_RIVET := Color(0.72, 0.56, 0.26, 0.70)

var title_text: String = ""
var options: Array[String] = []
var current_index: int = 0

var baked_slot_mode: bool = false
# 烤入底圖凹槽座標（相對本 Control size，用於 baked_slot_mode = true）
var slot_rect_norm := Rect2(0.0, 0.35, 1.0, 0.22)

# 右側斜邊透視縮排（僅用於非 baked 模式）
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
	custom_minimum_size = Vector2(180, 56)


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


func enable_baked_slot_mode(p_slot_rect_norm: Rect2 = Rect2(0.06, 0.20, 0.88, 0.24)) -> void:
	baked_slot_mode = true
	slot_rect_norm = p_slot_rect_norm
	queue_redraw()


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
	var scale_x := size.x / 492.0
	return Vector2(right_inset_top * scale_x, right_inset_bot * scale_x)


func _track_rect() -> Rect2:
	var w := size.x
	var h := size.y
	if baked_slot_mode:
		return Rect2(
			w * slot_rect_norm.position.x,
			h * slot_rect_norm.position.y,
			maxf(60.0, w * slot_rect_norm.size.x),
			maxf(8.0, h * slot_rect_norm.size.y)
		)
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
	if baked_slot_mode:
		_draw_baked_slot(w, h)
		return
	_draw_legacy_plate(w, h)


func _draw_baked_slot(w: float, h: float) -> void:
	var focused := has_focus()
	var font := _ui_font()
	var tr := _track_rect()
	var knob_x := tr.position.x + tr.size.x * clampf(_visual_t, 0.0, 1.0)
	var track_cy := tr.position.y + tr.size.y * 0.5

	# 聚焦／懸停時只畫貼合凹槽周邊的暖金細光暈（絕不覆蓋底圖黃銅銘牌與標題）
	if focused or _hovered:
		var glow_rect := Rect2(tr.position.x - 10.0, tr.position.y - 10.0, tr.size.x + 20.0, h - tr.position.y + 8.0)
		var g_sb := StyleBoxFlat.new()
		g_sb.bg_color = Color(1.0, 0.85, 0.32, 0.09 if focused else 0.04)
		g_sb.border_color = COL_FOCUS_GLOW if focused else Color(1.0, 0.86, 0.38, 0.45)
		g_sb.set_border_width_all(2 if focused else 1)
		g_sb.set_corner_radius_all(8)
		draw_style_box(g_sb, glow_rect)

	# 暖金進度微光槽（嵌入底圖凹槽中央，讓目前檔位一目了然）
	if knob_x > tr.position.x + 4.0:
		var fill_sb := StyleBoxFlat.new()
		fill_sb.bg_color = Color(1.0, 0.78, 0.24, 0.78)
		fill_sb.set_corner_radius_all(int(round(tr.size.y * 0.4)))
		draw_style_box(fill_sb, Rect2(tr.position.x + 2.0, track_cy - 3.0, maxf(6.0, knob_x - tr.position.x - 2.0), 6.0))

	# 刻度圓釘＋凹槽下方清晰檔位標籤
	var count := options.size()
	var opt_fs := clampi(int(round(h * 0.24)), 14, 18)
	var opt_y := tr.end.y + float(opt_fs) + 5.0
	for i in range(count):
		var frac := float(i) / float(maxi(1, count - 1)) if count > 1 else 0.5
		var tx := tr.position.x + tr.size.x * frac
		var is_sel := (i == current_index)
		draw_circle(
			Vector2(tx, track_cy),
			3.8 if is_sel else 2.6,
			Color(1.0, 0.96, 0.74, 0.98) if is_sel else Color(0.54, 0.45, 0.28, 0.78)
		)

		var lbl := options[i]
		var lw := font.get_string_size(lbl, HORIZONTAL_ALIGNMENT_LEFT, -1, opt_fs).x
		var lx := clampf(tx - lw * 0.5, 2.0, w - lw - 2.0)
		if is_sel:
			var pill := StyleBoxFlat.new()
			pill.bg_color = Color(0.10, 0.16, 0.28, 0.92)
			pill.border_color = Color(1.0, 0.85, 0.36, 0.92)
			pill.set_border_width_all(1)
			pill.set_corner_radius_all(5)
			draw_style_box(pill, Rect2(lx - 6.0, opt_y - float(opt_fs) - 1.0, lw + 12.0, float(opt_fs) + 6.0))
			draw_string(font, Vector2(lx, opt_y), lbl, HORIZONTAL_ALIGNMENT_LEFT, -1, opt_fs, COL_ETCH_ACTIVE)
		else:
			draw_string(font, Vector2(lx, opt_y + 1.0), lbl, HORIZONTAL_ALIGNMENT_LEFT, -1, opt_fs, Color(1.0, 0.94, 0.76, 0.35))
			draw_string(font, Vector2(lx, opt_y), lbl, HORIZONTAL_ALIGNMENT_LEFT, -1, opt_fs, COL_ETCH_DIM)

	# 3D 拉絲金銅滑動撥塊（直接騎喺底圖凹槽上）
	var knob_w := clampf(tr.size.y * 1.9, 24.0, 32.0)
	var knob_h := clampf(tr.size.y * 2.5, 32.0, 40.0)
	var knob_rect := Rect2(knob_x - knob_w * 0.5, track_cy - knob_h * 0.5, knob_w, knob_h)
	# 投射陰影
	var k_sh := StyleBoxFlat.new()
	k_sh.bg_color = Color(0.0, 0.01, 0.04, 0.65)
	k_sh.set_corner_radius_all(5)
	draw_style_box(k_sh, Rect2(knob_rect.position + Vector2(2.5, 4.0), knob_rect.size))
	# 金屬主體
	var k_sb := StyleBoxFlat.new()
	k_sb.bg_color = Color(0.99, 0.89, 0.52, 1.0) if (focused or _dragging) else Color(0.90, 0.74, 0.36, 1.0)
	k_sb.border_color = Color(0.24, 0.15, 0.04, 0.96)
	k_sb.set_border_width_all(2)
	k_sb.set_corner_radius_all(5)
	draw_style_box(k_sb, knob_rect)
	# 頂部高光＋雙刻紋指槽
	draw_line(Vector2(knob_rect.position.x + 3.0, knob_rect.position.y + 3.0), Vector2(knob_rect.end.x - 3.0, knob_rect.position.y + 3.0), Color(1.0, 0.98, 0.88, 0.92), 1.8)
	var g1 := knob_rect.position.x + knob_w * 0.36
	var g2 := knob_rect.position.x + knob_w * 0.64
	draw_line(Vector2(g1, knob_rect.position.y + 7.0), Vector2(g1, knob_rect.end.y - 7.0), Color(0.28, 0.18, 0.05, 0.82), 1.6)
	draw_line(Vector2(g2, knob_rect.position.y + 7.0), Vector2(g2, knob_rect.end.y - 7.0), Color(0.28, 0.18, 0.05, 0.82), 1.6)


func _draw_legacy_plate(w: float, h: float) -> void:
	var focused := has_focus()
	var insets := _scaled_insets()
	var r_top := w - insets.x
	var r_bot := w - insets.y

	var poly := PackedVector2Array([
		Vector2(2.0, 2.0),
		Vector2(r_top - 2.0, 2.0),
		Vector2(r_bot - 2.0, h - 2.0),
		Vector2(2.0, h - 2.0),
	])
	var bg_col := COL_SLOT_FOCUS if focused else (COL_SLOT_HOVER if _hovered else COL_SLOT_BG)
	draw_colored_polygon(poly, bg_col)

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

	for ry in [11.0, h - 11.0]:
		var pt := Vector2(10.0, ry)
		draw_circle(pt, 2.6, COL_RIVET)
		draw_circle(pt + Vector2(-0.6, -0.6), 1.0, Color(1.0, 0.92, 0.68, 0.65))

	var font := _ui_font()
	var title_fs := clampi(int(round(h * 0.255)), 15, 23)
	var title_y := h * 0.5 + float(title_fs) * 0.35
	var title_max_w := maxf(80.0, _track_rect().position.x - 28.0)
	draw_string(font, Vector2(21.0, title_y + 1.5), title_text, HORIZONTAL_ALIGNMENT_LEFT, title_max_w, title_fs, COL_TITLE_SHADOW)
	draw_string(font, Vector2(20.0, title_y), title_text, HORIZONTAL_ALIGNMENT_LEFT, title_max_w, title_fs, COL_TITLE)

	var tr := _track_rect()
	var track_sb := StyleBoxFlat.new()
	track_sb.bg_color = COL_TRACK_BG
	track_sb.border_color = Color(0.68, 0.54, 0.25, 0.55)
	track_sb.set_border_width_all(1)
	track_sb.set_corner_radius_all(int(round(tr.size.y * 0.5)))
	draw_style_box(track_sb, tr)

	var knob_x := tr.position.x + tr.size.x * clampf(_visual_t, 0.0, 1.0)
	if knob_x > tr.position.x + 4.0:
		var fill_sb := StyleBoxFlat.new()
		fill_sb.bg_color = COL_TRACK_FILL
		fill_sb.set_corner_radius_all(int(round(tr.size.y * 0.4)))
		draw_style_box(fill_sb, Rect2(tr.position.x + 2.0, tr.position.y + 2.5, maxf(6.0, knob_x - tr.position.x - 2.0), tr.size.y - 5.0))

	var count := options.size()
	var opt_fs := clampi(int(round(h * 0.215)), 13, 19)
	var opt_y := tr.position.y + tr.size.y + float(opt_fs) + 8.0
	for i in range(count):
		var frac := float(i) / float(maxi(1, count - 1)) if count > 1 else 0.5
		var tx := tr.position.x + tr.size.x * frac
		var is_sel := (i == current_index)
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

	var knob_w := clampf(h * 0.24, 18.0, 24.0)
	var knob_h := clampf(h * 0.36, 26.0, 34.0)
	var knob_rect := Rect2(knob_x - knob_w * 0.5, tr.position.y + tr.size.y * 0.5 - knob_h * 0.5, knob_w, knob_h)
	var k_sb := StyleBoxFlat.new()
	k_sb.bg_color = Color(0.98, 0.86, 0.48, 1.0) if (focused or _dragging) else Color(0.88, 0.72, 0.34, 1.0)
	k_sb.border_color = Color(0.28, 0.18, 0.05, 0.96)
	k_sb.set_border_width_all(2)
	k_sb.set_corner_radius_all(5)
	draw_style_box(k_sb, knob_rect)
