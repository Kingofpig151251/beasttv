extends Control
## 立體背光翹板開關（ConsoleRockerSwitch）。
## 專為 v4 控台左下第 4 格「犯規扣分」銘牌內的凹槽設計：
## 緊密內嵌於底圖烤入凹框（x=492..598, y=936..994），雙斜面真實翹板（左 OFF / 右 ON），
## 同時提供 toggled_state(bool) 與 index_changed(int) 訊號以完全兼容設定頁與單元測試。

signal toggled_state(is_on: bool)
signal index_changed(new_index: int)

var current_index: int = 1  # 0 = OFF (不扣), 1 = ON (-1分)
var _hovered: bool = false
var _visual_on: float = 1.0
var _anim_tween: Tween = null


func _init() -> void:
	focus_mode = Control.FOCUS_ALL
	mouse_filter = Control.MOUSE_FILTER_STOP
	mouse_default_cursor_shape = Control.CURSOR_POINTING_HAND
	custom_minimum_size = Vector2(96, 52)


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


func is_on() -> bool:
	return current_index == 1


func set_on(p_on: bool, animate: bool = true) -> void:
	set_selected_index(1 if p_on else 0, animate)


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


func _emit_change() -> void:
	toggled_state.emit(current_index == 1)
	index_changed.emit(current_index)


func _toggle() -> void:
	var next := 0 if current_index == 1 else 1
	set_selected_index(next, true)
	_emit_change()


func _gui_input(event: InputEvent) -> void:
	if event is InputEventMouseButton:
		var mb := event as InputEventMouseButton
		if mb.button_index == MOUSE_BUTTON_LEFT and mb.pressed:
			grab_focus()
			# 點左半強制 OFF，點右半強制 ON；若已係該狀態則切換，手感直覺
			var clicked_right := mb.position.x >= size.x * 0.5
			var desired := 1 if clicked_right else 0
			if desired != current_index:
				set_selected_index(desired, true)
				_emit_change()
			else:
				_toggle()
			accept_event()
	elif event.is_action_pressed("ui_left"):
		if current_index != 0:
			set_selected_index(0, true)
			_emit_change()
			accept_event()
	elif event.is_action_pressed("ui_right"):
		if current_index != 1:
			set_selected_index(1, true)
			_emit_change()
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
	if w < 40.0 or h < 24.0:
		return

	var focused := has_focus()
	var on_t := clampf(_visual_on, 0.0, 1.0)
	var font := _ui_font()

	# 右側預留寬度繪製緊貼底圖凹槽的實體雙面翹板，左側於黃銅空白處蝕刻狀態字（-1分 / 不扣）
	var sw_left := w * 0.36
	var sw_w := w - sw_left
	var slant := sw_w * 0.045
	var pad := 4.0

	var tl := Vector2(sw_left + pad + slant, pad)
	var tr := Vector2(w - pad + slant * 0.25, pad)
	var br := Vector2(w - pad - slant * 0.45, h - pad)
	var bl := Vector2(sw_left + pad - slant * 0.25, h - pad)

	# 1) 左側黃銅銘牌蝕刻狀態文字（即時清楚反映 -1分 / 不扣）
	var tag_lbl := "-1分" if current_index == 1 else "不扣"
	var tag_fs := clampi(int(round(h * 0.29)), 14, 17)
	var tag_w := font.get_string_size(tag_lbl, HORIZONTAL_ALIGNMENT_LEFT, -1, tag_fs).x
	var tag_x := maxf(2.0, sw_left - tag_w - 14.0)
	var tag_y := h * 0.5 + float(tag_fs) * 0.35
	if current_index == 1:
		var t_pill := StyleBoxFlat.new()
		t_pill.bg_color = Color(0.26, 0.12, 0.04, 0.88)
		t_pill.border_color = Color(1.0, 0.72, 0.32, 0.88)
		t_pill.set_border_width_all(1)
		t_pill.set_corner_radius_all(5)
		draw_style_box(t_pill, Rect2(tag_x - 6.0, tag_y - float(tag_fs) - 1.0, tag_w + 12.0, float(tag_fs) + 5.0))
		draw_string(font, Vector2(tag_x, tag_y), tag_lbl, HORIZONTAL_ALIGNMENT_LEFT, -1, tag_fs, Color(1.0, 0.94, 0.76, 1.0))
	else:
		draw_string(font, Vector2(tag_x + 0.8, tag_y + 1.0), tag_lbl, HORIZONTAL_ALIGNMENT_LEFT, -1, tag_fs, Color(1.0, 0.93, 0.72, 0.36))
		draw_string(font, Vector2(tag_x, tag_y), tag_lbl, HORIZONTAL_ALIGNMENT_LEFT, -1, tag_fs, Color(0.20, 0.12, 0.04, 0.90))

	# 2) 焦點／懸停柔和金光外框（貼合凹槽周邊）
	if focused or _hovered:
		var g := 3.0
		var glow_poly := PackedVector2Array([
			tl + Vector2(-g, -g), tr + Vector2(g, -g),
			br + Vector2(g, g), bl + Vector2(-g, g),
			tl + Vector2(-g, -g),
		])
		if focused:
			draw_polyline(glow_poly, Color(1.0, 0.84, 0.28, 0.38), 5.5, true)
			draw_polyline(glow_poly, Color(1.0, 0.90, 0.44, 0.98), 2.0, true)
		else:
			draw_polyline(glow_poly, Color(1.0, 0.88, 0.45, 0.52), 1.6, true)

	# 3) 凹槽黑鋼底座外殼（穩固鑲嵌於黃銅板中）
	var housing := PackedVector2Array([tl, tr, br, bl])
	draw_colored_polygon(housing, Color(0.04, 0.06, 0.10, 0.98))

	# 內縮翹板本體四角
	var ins := 3.5
	var itl := tl + Vector2(ins, ins)
	var itr := tr + Vector2(-ins, ins)
	var ibr := br + Vector2(-ins, -ins)
	var ibl := bl + Vector2(ins, -ins)
	var mid_top := itl.lerp(itr, 0.5)
	var mid_bot := ibl.lerp(ibr, 0.5)

	# 4) 左半面（OFF）：ON 時翹起較亮深槍灰，OFF 時下壓呈微藍背光
	var off_up := Color(0.20, 0.25, 0.34, 1.0)
	var off_down := Color(0.14, 0.28, 0.44, 1.0)
	var left_col := off_down.lerp(off_up, on_t)
	var left_face := PackedVector2Array([itl, mid_top, mid_bot, ibl])
	draw_colored_polygon(left_face, left_col)

	# 5) 右半面（ON）：OFF 時翹起為暗紅寶石未亮，ON 時下壓點亮琥珀緋紅背光
	var on_up := Color(0.30, 0.13, 0.12, 1.0)
	var on_down := Color(0.76, 0.22, 0.12, 1.0)
	var right_col := on_up.lerp(on_down, on_t)
	var right_face := PackedVector2Array([mid_top, itr, ibr, mid_bot])
	draw_colored_polygon(right_face, right_col)

	# 6) 翹板背光核心光暈（ON 點亮暖紅金光；OFF 點亮微冷藍光）
	var l_center := (itl + mid_top + mid_bot + ibl) * 0.25
	var r_center := (mid_top + itr + ibr + mid_bot) * 0.25
	if on_t > 0.15:
		draw_circle(r_center, h * 0.28, Color(1.0, 0.56, 0.18, 0.36 * on_t))
		# 內部燈絲指示小條
		draw_line(
			r_center + Vector2(-9.0, -h * 0.22),
			r_center + Vector2(9.0, -h * 0.22),
			Color(1.0, 0.90, 0.54, 0.92 * on_t), 2.4, true
		)
	if on_t < 0.85:
		var off_t := 1.0 - on_t
		draw_circle(l_center, h * 0.24, Color(0.45, 0.78, 1.0, 0.24 * off_t))
		draw_line(
			l_center + Vector2(-9.0, -h * 0.22),
			l_center + Vector2(9.0, -h * 0.22),
			Color(0.62, 0.88, 1.0, 0.85 * off_t), 2.0, true
		)

	# 7) 翹起側的立體厚邊與下壓側內陰影（真實 3D 翹板立體感）
	if on_t > 0.5:
		# 左緣翹起高光＋右緣下壓暗影
		draw_line(itl, ibl, Color(0.75, 0.84, 0.96, 0.45), 2.0, true)
		draw_line(itr, ibr, Color(0.05, 0.01, 0.0, 0.70), 2.2, true)
	else:
		draw_line(itl, ibl, Color(0.02, 0.04, 0.08, 0.70), 2.2, true)
		draw_line(itr, ibr, Color(0.95, 0.72, 0.58, 0.40), 2.0, true)

	# 中央轉軸稜線（高光＋暗槽雙線）
	draw_line(mid_top, mid_bot, Color(0.04, 0.04, 0.06, 0.78), 2.2, true)
	draw_line(mid_top + Vector2(1.4, 0.0), mid_bot + Vector2(1.4, 0.0), Color(1.0, 0.94, 0.82, 0.35), 1.0, true)

	# 頂緣微弱玻璃反光＋黃銅外框細線
	draw_line(itl + Vector2(2.0, 1.2), itr + Vector2(-2.0, 1.2), Color(1.0, 0.96, 0.88, 0.30), 1.2, true)
	var rim := PackedVector2Array([tl, tr, br, bl, tl])
	draw_polyline(rim, Color(0.88, 0.72, 0.36, 0.78), 1.5, true)

	# 8) 雙面清晰雕刻字：左「OFF」、右「ON」（ASCII 零缺字風險）
	var fs := clampi(int(round(h * 0.25)), 11, 14)
	var off_w := font.get_string_size("OFF", HORIZONTAL_ALIGNMENT_LEFT, -1, fs).x
	var on_w := font.get_string_size("ON", HORIZONTAL_ALIGNMENT_LEFT, -1, fs).x
	var off_txt_col := Color(0.92, 0.97, 1.0, 0.98) if current_index == 0 else Color(0.62, 0.70, 0.80, 0.62)
	var on_txt_col := Color(1.0, 0.98, 0.88, 1.0) if current_index == 1 else Color(0.76, 0.60, 0.56, 0.56)

	draw_string(font, Vector2(l_center.x - off_w * 0.5, l_center.y + float(fs) * 0.42), "OFF", HORIZONTAL_ALIGNMENT_LEFT, -1, fs, off_txt_col)
	draw_string(font, Vector2(r_center.x - on_w * 0.5, r_center.y + float(fs) * 0.42), "ON", HORIZONTAL_ALIGNMENT_LEFT, -1, fs, on_txt_col)
