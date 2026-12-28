extends Control
## 實體金屬滑動檔位開關（ConsoleDetent）。
## 以鉚釘銅牌＋凹槽軌道＋立體金銅滑塊呈現離散檔位（2–4 檔），
## 支援電視遙控器左右切檔、OK 循環切檔，以及滑鼠／觸控直接點選或拖拉。

signal index_changed(new_index: int)

const COL_BRASS_BG := Color(0.68, 0.54, 0.28, 0.96)
const COL_BRASS_TOP := Color(0.84, 0.69, 0.39, 1.0)
const COL_BRASS_BORDER := Color(0.32, 0.22, 0.09, 0.95)
const COL_FOCUS_GLOW := Color(1.0, 0.85, 0.34, 1.0)
const COL_TRACK_BG := Color(0.055, 0.085, 0.165, 0.96)
const COL_TRACK_FILL := Color(1.0, 0.78, 0.24, 0.90)
const COL_TITLE := Color(0.14, 0.09, 0.03, 1.0)
const COL_TICK_DIM := Color(0.24, 0.16, 0.06, 0.90)
const COL_TICK_ACTIVE := Color(1.0, 0.96, 0.82, 1.0)
const COL_RIVET := Color(0.38, 0.27, 0.11, 0.92)

var title_text: String = ""
var options: Array[String] = []
var current_index: int = 0

var _visual_t: float = 0.0
var _hovered: bool = false
var _dragging: bool = false
var _slide_tween: Tween = null


func _init() -> void:
	focus_mode = Control.FOCUS_ALL
	mouse_filter = Control.MOUSE_FILTER_STOP
	mouse_default_cursor_shape = Control.CURSOR_POINTING_HAND
	custom_minimum_size = Vector2(400, 88)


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


func _track_rect() -> Rect2:
	var w := size.x
	var h := size.y
	var left := maxf(168.0, w * 0.37)
	var right := w - 26.0
	return Rect2(left, h * 0.24, maxf(80.0, right - left), 16.0)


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
	var plate := StyleBoxFlat.new()
	plate.bg_color = COL_BRASS_TOP if focused else (COL_BRASS_BG.lightened(0.06) if _hovered else COL_BRASS_BG)
	plate.border_color = COL_FOCUS_GLOW if focused else COL_BRASS_BORDER
	plate.set_border_width_all(3 if focused else 2)
	plate.set_corner_radius_all(10)
	if focused:
		plate.shadow_color = Color(1.0, 0.80, 0.24, 0.42)
		plate.shadow_size = 10
	else:
		plate.shadow_color = Color(0.0, 0.01, 0.05, 0.48)
		plate.shadow_size = 4
		plate.shadow_offset = Vector2(0, 3)
	draw_style_box(plate, Rect2(Vector2.ZERO, size))

	# 頂部金屬高光線
	draw_line(Vector2(12, 3), Vector2(w - 12, 3), Color(1.0, 0.94, 0.72, 0.55), 1.5)

	# 四角鉚釘
	for pt in [Vector2(10, 10), Vector2(w - 10, 10), Vector2(10, h - 10), Vector2(w - 10, h - 10)]:
		draw_circle(pt, 3.2, COL_RIVET)
		draw_circle(pt + Vector2(-0.7, -0.7), 1.2, Color(0.95, 0.85, 0.58, 0.6))

	var font := ThemeDB.fallback_font
	# 左側標題銘文
	var title_fs := 24
	var title_y := h * 0.5 + float(title_fs) * 0.34
	draw_string(font, Vector2(20, title_y), title_text, HORIZONTAL_ALIGNMENT_LEFT, w * 0.34, title_fs, COL_TITLE)

	# 右側滑動檔位軌道
	var tr := _track_rect()
	var track_sb := StyleBoxFlat.new()
	track_sb.bg_color = COL_TRACK_BG
	track_sb.border_color = Color(0.28, 0.19, 0.08, 0.9)
	track_sb.set_border_width_all(1)
	track_sb.set_corner_radius_all(8)
	draw_style_box(track_sb, tr)

	# 亮起進度光條
	var knob_x := tr.position.x + tr.size.x * clampf(_visual_t, 0.0, 1.0)
	if knob_x > tr.position.x + 4.0:
		var fill_sb := StyleBoxFlat.new()
		fill_sb.bg_color = COL_TRACK_FILL
		fill_sb.set_corner_radius_all(6)
		draw_style_box(fill_sb, Rect2(tr.position.x + 2.0, tr.position.y + 3.0, maxf(6.0, knob_x - tr.position.x - 2.0), tr.size.y - 6.0))

	# 檔位刻度點與下方數值文字
	var count := options.size()
	var opt_fs := 20
	var opt_y := tr.position.y + tr.size.y + 29.0
	for i in range(count):
		var frac := float(i) / float(count - 1) if count > 1 else 0.5
		var tx := tr.position.x + tr.size.x * frac
		var is_cur := (i == current_index)
		# 軌道檔位刻點
		draw_circle(Vector2(tx, tr.position.y + tr.size.y * 0.5), 3.6 if is_cur else 2.5, COL_FOCUS_GLOW if is_cur else Color(0.55, 0.62, 0.75, 0.5))
		var lbl := options[i]
		var str_w := font.get_string_size(lbl, HORIZONTAL_ALIGNMENT_LEFT, -1, opt_fs).x
		var lx := clampf(tx - str_w * 0.5, tr.position.x - 16.0, w - str_w - 14.0)
		if is_cur:
			# 選中檔位深藍高對比膠囊底
			var pill := StyleBoxFlat.new()
			pill.bg_color = Color(0.06, 0.14, 0.32, 0.92)
			pill.border_color = COL_FOCUS_GLOW
			pill.set_border_width_all(1)
			pill.set_corner_radius_all(6)
			draw_style_box(pill, Rect2(lx - 7.0, opt_y - opt_fs + 2.0, str_w + 14.0, float(opt_fs) + 8.0))
			draw_string(font, Vector2(lx, opt_y), lbl, HORIZONTAL_ALIGNMENT_LEFT, -1, opt_fs, COL_TICK_ACTIVE)
		else:
			draw_string(font, Vector2(lx, opt_y), lbl, HORIZONTAL_ALIGNMENT_LEFT, -1, opt_fs, COL_TICK_DIM)

	# 立體金屬防滑推塊
	var knob_w := 28.0
	var knob_h := 30.0
	var knob_rect := Rect2(knob_x - knob_w * 0.5, tr.position.y + (tr.size.y - knob_h) * 0.5, knob_w, knob_h)
	var knob_sb := StyleBoxFlat.new()
	knob_sb.bg_color = Color(0.96, 0.80, 0.36, 1.0) if focused else Color(0.88, 0.71, 0.34, 1.0)
	knob_sb.border_color = Color(0.28, 0.18, 0.05, 1.0)
	knob_sb.set_border_width_all(2)
	knob_sb.set_corner_radius_all(5)
	knob_sb.shadow_color = Color(0.0, 0.0, 0.0, 0.5)
	knob_sb.shadow_size = 4
	draw_style_box(knob_sb, knob_rect)
	# 防滑直紋
	for dx in [-4.5, 0.0, 4.5]:
		draw_line(
			Vector2(knob_x + dx, knob_rect.position.y + 6.0),
			Vector2(knob_x + dx, knob_rect.position.y + knob_h - 6.0),
			Color(0.35, 0.23, 0.07, 0.8),
			1.8
		)
