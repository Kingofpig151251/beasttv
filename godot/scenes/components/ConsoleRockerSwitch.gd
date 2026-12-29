extends Control
## 立體發光翹板開關（ConsoleRockerSwitch）。
## 專為 v4 控台左下第 4 格「犯規扣分」銘牌內的凹槽設計：
## 透明背景，只繪製貼合凹槽透視的 ON (-1分) / OFF 翹板按鍵。

signal index_changed(new_index: int)

var current_index: int = 1  # 0 = OFF (不扣), 1 = ON (-1分)
var _hovered: bool = false
var _visual_on: float = 1.0
var _anim_tween: Tween = null


func _init() -> void:
	focus_mode = Control.FOCUS_ALL
	mouse_filter = Control.MOUSE_FILTER_STOP
	mouse_default_cursor_shape = Control.CURSOR_POINTING_HAND
	custom_minimum_size = Vector2(96, 56)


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


func configure(_p_title: String, _p_options: Array[String] = [], p_index: int = 1) -> void:
	set_selected_index(p_index, false)


func set_selected_index(idx: int, animate: bool = true) -> void:
	var clamped := clampi(idx, 0, 1)
	current_index = clamped
	var target := float(clamped)
	if animate and is_inside_tree() and DisplayServer.get_name() != "headless":
		if _anim_tween != null and _anim_tween.is_valid():
			_anim_tween.kill()
		_anim_tween = create_tween()
		_anim_tween.tween_method(func(v: float) -> void:
			_visual_on = v
			queue_redraw(), _visual_on, target, 0.12).set_trans(Tween.TRANS_CUBIC).set_ease(Tween.EASE_OUT)
	else:
		_visual_on = target
		queue_redraw()


func _toggle() -> void:
	var next := 0 if current_index == 1 else 1
	set_selected_index(next, true)
	index_changed.emit(current_index)


func _gui_input(event: InputEvent) -> void:
	if event is InputEventMouseButton:
		var mb := event as InputEventMouseButton
		if mb.button_index == MOUSE_BUTTON_LEFT and mb.pressed:
			grab_focus()
			_toggle()
			accept_event()
	elif event.is_action_pressed("ui_left"):
		if current_index != 0:
			set_selected_index(0, true)
			index_changed.emit(0)
			accept_event()
	elif event.is_action_pressed("ui_right"):
		if current_index != 1:
			set_selected_index(1, true)
			index_changed.emit(1)
			accept_event()
	elif event.is_action_pressed("ui_accept"):
		_toggle()
		accept_event()


func _ui_font() -> Font:
	var f := get_theme_default_font()
	return f if f != null else ThemeDB.fallback_font


func _draw() -> void:
	var w := size.x
	var h := size.y
	if w < 30.0 or h < 20.0:
		return

	var focused := has_focus()
	var on_t := clampf(_visual_on, 0.0, 1.0)

	# 透視微斜翹板外框（吻合底圖 Plate 4 右側凹槽斜率）
	var slant := w * 0.055
	var pad := 4.0
	var tl := Vector2(pad + slant, pad)
	var tr := Vector2(w - pad + slant * 0.3, pad)
	var br := Vector2(w - pad - slant * 0.5, h - pad)
	var bl := Vector2(pad - slant * 0.2, h - pad)

	# 焦點／懸停柔和金光外環
	if focused or _hovered:
		var g := 3.5
		var glow_poly := PackedVector2Array([
			tl + Vector2(-g, -g), tr + Vector2(g, -g),
			br + Vector2(g, g), bl + Vector2(-g, g),
			tl + Vector2(-g, -g),
		])
		if focused:
			draw_polyline(glow_poly, Color(1.0, 0.84, 0.28, 0.38), 6.0, true)
			draw_polyline(glow_poly, Color(1.0, 0.90, 0.42, 0.98), 2.2, true)
		else:
			draw_polyline(glow_poly, Color(1.0, 0.88, 0.45, 0.55), 1.8, true)

	# 翹板底色：ON 為發光暖紅橘／琥珀金，OFF 為深藍灰金屬
	var off_body := Color(0.16, 0.22, 0.32, 0.98)
	var on_body := Color(0.76, 0.20, 0.14, 0.98)
	var base_col := off_body.lerp(on_body, on_t)

	# 翹板投射陰影（按下邊更貼槽）
	var shadow_poly := PackedVector2Array([
		tl + Vector2(1.0, 3.0), tr + Vector2(1.0, 3.0),
		br + Vector2(1.0, 4.0), bl + Vector2(1.0, 4.0),
	])
	draw_colored_polygon(shadow_poly, Color(0.0, 0.0, 0.02, 0.65))

	# 翹板主面（中線分成左 OFF / 右 ON 兩斜面）
	var mid_top := tl.lerp(tr, 0.5)
	var mid_bot := bl.lerp(br, 0.5)

	var left_face := PackedVector2Array([tl, mid_top, mid_bot, bl])
	var right_face := PackedVector2Array([mid_top, tr, br, mid_bot])

	# 當 ON 時：右面下壓暗些微發亮，左面抬起微亮高光；OFF 時反之
	var left_shade := lerpf(0.78, 1.18, on_t)
	var right_shade := lerpf(1.18, 1.08, on_t)
	draw_colored_polygon(left_face, Color(base_col.r * left_shade, base_col.g * left_shade, base_col.b * left_shade, 1.0))
	draw_colored_polygon(right_face, Color(
		clampf(base_col.r * right_shade, 0.0, 1.0),
		clampf(base_col.g * right_shade, 0.0, 1.0),
		clampf(base_col.b * right_shade, 0.0, 1.0),
		1.0
	))

	# 翹板中央稜線（真實實體按鍵轉軸感）
	draw_line(mid_top, mid_bot, Color(1.0, 0.94, 0.80, 0.42), 1.6, true)

	# 頂緣玻璃高光線
	draw_line(tl + Vector2(2.0, 1.5), tr + Vector2(-2.0, 1.5), Color(1.0, 0.95, 0.82, 0.36), 1.2, true)

	# 外框細線
	var rim := PackedVector2Array([tl, tr, br, bl, tl])
	draw_polyline(rim, Color(0.95, 0.78, 0.38, 0.72) if on_t > 0.5 else Color(0.45, 0.58, 0.74, 0.65), 1.5, true)

	# 內嵌狀態發光燈條（右上角／左緣小條）
	if on_t > 0.2:
		var glow_a := on_t * 0.42
		draw_circle(tr.lerp(br, 0.5) + Vector2(-w * 0.24, 0.0), h * 0.32, Color(1.0, 0.45, 0.20, glow_a))

	# 清晰 ASCII 文字標籤（ZERO 豆腐字風險）
	var font := _ui_font()
	var fs := clampi(int(round(h * 0.29)), 12, 16)
	var lbl := "ON" if current_index == 1 else "OFF"
	var l_col := Color(1.0, 0.97, 0.88, 1.0) if current_index == 1 else Color(0.76, 0.84, 0.94, 0.90)
	var center := (tl + tr + br + bl) * 0.25
	var lw := font.get_string_size(lbl, HORIZONTAL_ALIGNMENT_LEFT, -1, fs).x
	draw_string(font, Vector2(center.x - lw * 0.5, center.y + float(fs) * 0.35 + 1.0), lbl, HORIZONTAL_ALIGNMENT_LEFT, -1, fs, Color(0.05, 0.02, 0.0, 0.85))
	draw_string(font, Vector2(center.x - lw * 0.5, center.y + float(fs) * 0.35), lbl, HORIZONTAL_ALIGNMENT_LEFT, -1, fs, l_col)
