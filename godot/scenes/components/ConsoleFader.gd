extends Control
## 無外盒透視斜角混音推桿＋即時 10 段 LED VU 音量錶（ConsoleFader）。
## 直接嵌於中區梯形控台金屬面上（透明背景、零貼紙方盒），
## 推桿滑槽與 LED 燈柱依一點透視斜率微傾，配自繪向量圖示（零豆腐字）與立體金屬推桿帽。

signal volume_changed(new_volume: int)

const COL_FOCUS_BORDER := Color(1.0, 0.85, 0.34, 0.95)
const COL_SLOT_BG := Color(0.015, 0.028, 0.065, 0.96)
const COL_LED_OFF := Color(0.06, 0.10, 0.18, 0.65)
const COL_LED_GREEN := Color(0.18, 0.92, 0.46, 1.0)
const COL_LED_AMBER := Color(1.0, 0.76, 0.18, 1.0)
const COL_LED_RED := Color(0.98, 0.24, 0.20, 1.0)

var channel_label: String = "BGM"
var icon_kind: String = "music"  # "music" | "sfx"
var volume: int = 80
var effective_active: bool = true

# 一點透視傾斜量（頂部與底部相對中心水平偏移，單位 px @ 276px 標準寬度）
# BGM（左聲道）：頂部向右靠、底部向左張（平行左側 / 金隔板）
# SFX（右聲道）：頂部向左靠、底部向右張（平行右側 \ 金隔板）
var tilt_top_dx: float = 0.0
var tilt_bot_dx: float = 0.0

var _last_nonzero: int = 80
var _dragging: bool = false
var _hovered: bool = false
var _anim_t: float = 0.0
var _vu_phase: float = 0.0


func _init() -> void:
	focus_mode = Control.FOCUS_ALL
	mouse_filter = Control.MOUSE_FILTER_STOP
	mouse_default_cursor_shape = Control.CURSOR_POINTING_HAND
	custom_minimum_size = Vector2(140, 260)


func _ready() -> void:
	_vu_phase = float(get_instance_id() % 97) * 0.19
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
	set_process(DisplayServer.get_name() != "headless")


func configure(p_label: String, _p_icon: Texture2D = null, p_vol: int = 80) -> void:
	channel_label = p_label
	icon_kind = "sfx" if p_label.to_upper().contains("SFX") else "music"
	set_volume_state(p_vol, p_vol > 0)


func set_perspective_tilt(p_top_dx: float, p_bot_dx: float) -> void:
	tilt_top_dx = p_top_dx
	tilt_bot_dx = p_bot_dx
	queue_redraw()


func set_volume_state(p_vol: int, p_active: bool) -> void:
	volume = clampi(p_vol, 0, 100)
	if volume > 0:
		_last_nonzero = volume
	effective_active = p_active and volume > 0
	queue_redraw()


func _process(delta: float) -> void:
	if not visible or not effective_active:
		return
	_anim_t += delta
	queue_redraw()


func _ui_font() -> Font:
	var f := get_theme_default_font()
	return f if f != null else ThemeDB.fallback_font


func _rail_y_bounds() -> Vector2:
	var h := size.y
	return Vector2(maxf(56.0, h * 0.175), h - maxf(38.0, h * 0.115))


func _rail_cx_at(frac_top_to_bot: float) -> float:
	var w := size.x
	var scale_x := w / 276.0
	var base_cx := w * 0.45
	var dx := lerpf(tilt_top_dx, tilt_bot_dx, frac_top_to_bot) * scale_x
	return base_cx + dx


func _vol_from_local_y(ly: float) -> int:
	var yb := _rail_y_bounds()
	var t := 1.0 - clampf((ly - yb.x) / maxf(1.0, yb.y - yb.x), 0.0, 1.0)
	var snapped := int(round(t * 20.0)) * 5
	return clampi(snapped, 0, 100)


func _apply_volume(new_vol: int) -> void:
	var clamped := clampi(new_vol, 0, 100)
	if clamped == volume:
		return
	volume = clamped
	if volume > 0:
		_last_nonzero = volume
	effective_active = volume > 0
	queue_redraw()
	volume_changed.emit(volume)


func _gui_input(event: InputEvent) -> void:
	if event is InputEventMouseButton:
		var mb := event as InputEventMouseButton
		if mb.button_index == MOUSE_BUTTON_LEFT:
			if mb.pressed:
				grab_focus()
				_dragging = true
				_apply_volume(_vol_from_local_y(mb.position.y))
				accept_event()
			else:
				_dragging = false
				accept_event()
		elif mb.pressed and mb.button_index == MOUSE_BUTTON_WHEEL_UP:
			_apply_volume(volume + 10)
			accept_event()
		elif mb.pressed and mb.button_index == MOUSE_BUTTON_WHEEL_DOWN:
			_apply_volume(volume - 10)
			accept_event()
	elif event is InputEventMouseMotion and _dragging:
		var mm := event as InputEventMouseMotion
		_apply_volume(_vol_from_local_y(mm.position.y))
		accept_event()
	elif event.is_action_pressed("ui_up"):
		if volume < 100:
			_apply_volume(mini(100, int(floor(float(volume) / 10.0)) * 10 + 10))
			accept_event()
	elif event.is_action_pressed("ui_down"):
		if volume > 0:
			_apply_volume(maxi(0, int(ceil(float(volume) / 10.0)) * 10 - 10))
			accept_event()
	elif event.is_action_pressed("ui_accept"):
		if volume > 0:
			_apply_volume(0)
		else:
			_apply_volume(maxi(20, _last_nonzero))
		accept_event()


func _draw_vector_icon(center: Vector2, r: float, col: Color) -> void:
	if icon_kind == "music":
		# 自繪雙八分音符（零缺字風險）
		var n1 := center + Vector2(-r * 0.45, r * 0.42)
		var n2 := center + Vector2(r * 0.45, r * 0.28)
		draw_circle(n1, r * 0.28, col)
		draw_circle(n2, r * 0.28, col)
		var top1 := Vector2(n1.x + r * 0.20, center.y - r * 0.58)
		var top2 := Vector2(n2.x + r * 0.20, center.y - r * 0.72)
		draw_line(Vector2(n1.x + r * 0.20, n1.y), top1, col, 2.0, true)
		draw_line(Vector2(n2.x + r * 0.20, n2.y), top2, col, 2.0, true)
		draw_line(top1, top2, col, 3.0, true)
	else:
		# 自繪喇叭＋聲波（零缺字風險）
		var body := PackedVector2Array([
			center + Vector2(-r * 0.65, -r * 0.28),
			center + Vector2(-r * 0.22, -r * 0.28),
			center + Vector2(r * 0.18, -r * 0.64),
			center + Vector2(r * 0.18, r * 0.64),
			center + Vector2(-r * 0.22, r * 0.28),
			center + Vector2(-r * 0.65, r * 0.28),
		])
		draw_colored_polygon(body, col)
		draw_arc(center + Vector2(r * 0.24, 0.0), r * 0.34, -0.78, 0.78, 10, col, 1.8, true)
		draw_arc(center + Vector2(r * 0.24, 0.0), r * 0.62, -0.78, 0.78, 12, col, 1.8, true)


func _draw() -> void:
	var w := size.x
	var h := size.y
	if w < 80.0 or h < 140.0:
		return

	var focused := has_focus()
	var font := _ui_font()
	var yb := _rail_y_bounds()
	var top_y := yb.x
	var bot_y := yb.y
	var cx_top := _rail_cx_at(0.0)
	var cx_bot := _rail_cx_at(1.0)

	# 1) 聚焦／懸停時只畫貼合斜率的細緻金銅高光括弧（平時完全透明無外盒！）
	if focused or _hovered:
		var half_w_top := w * 0.39
		var half_w_bot := w * 0.43
		var mid_top := _rail_cx_at(-0.08) + w * 0.06
		var mid_bot := _rail_cx_at(1.06) + w * 0.06
		var frame := PackedVector2Array([
			Vector2(mid_top - half_w_top, 6.0),
			Vector2(mid_top + half_w_top, 6.0),
			Vector2(mid_bot + half_w_bot, h - 6.0),
			Vector2(mid_bot - half_w_bot, h - 6.0),
			Vector2(mid_top - half_w_top, 6.0),
		])
		if focused:
			draw_colored_polygon(frame.slice(0, 4), Color(1.0, 0.84, 0.32, 0.06))
			draw_polyline(frame, COL_FOCUS_BORDER, 2.2, true)
		else:
			draw_polyline(frame, Color(0.95, 0.80, 0.36, 0.35), 1.4, true)

	# 2) 頂部鑲嵌式銅質聲道銘牌（居中對齊推桿與 VU 之間）
	var plaque_w := clampf(w * 0.62, 108.0, 168.0)
	var plaque_h := clampf(h * 0.095, 28.0, 36.0)
	var plaque_cx := cx_top + w * 0.07
	var plaque_rect := Rect2(plaque_cx - plaque_w * 0.5, 12.0, plaque_w, plaque_h)
	# 銘牌投射陰影
	var p_sh := StyleBoxFlat.new()
	p_sh.bg_color = Color(0.0, 0.01, 0.04, 0.55)
	p_sh.set_corner_radius_all(6)
	draw_style_box(p_sh, Rect2(plaque_rect.position + Vector2(1.5, 2.5), plaque_rect.size))
	# 銘牌本體
	var p_sb := StyleBoxFlat.new()
	p_sb.bg_color = Color(0.86, 0.70, 0.35, 0.96) if focused else Color(0.72, 0.56, 0.27, 0.92)
	p_sb.border_color = Color(0.26, 0.17, 0.05, 0.95)
	p_sb.set_border_width_all(2)
	p_sb.set_corner_radius_all(6)
	draw_style_box(p_sb, plaque_rect)
	draw_line(Vector2(plaque_rect.position.x + 6.0, plaque_rect.position.y + 3.0), Vector2(plaque_rect.end.x - 6.0, plaque_rect.position.y + 3.0), Color(1.0, 0.95, 0.75, 0.6), 1.2)

	var title_fs := clampi(int(round(plaque_h * 0.62)), 15, 21)
	var lbl_w := font.get_string_size(channel_label, HORIZONTAL_ALIGNMENT_LEFT, -1, title_fs).x
	var icon_r := plaque_h * 0.29
	var total_w := icon_r * 2.2 + 8.0 + lbl_w
	var sx := plaque_rect.position.x + (plaque_rect.size.x - total_w) * 0.5
	var ink := Color(0.13, 0.08, 0.02, 1.0)
	_draw_vector_icon(Vector2(sx + icon_r, plaque_rect.position.y + plaque_h * 0.5), icon_r, ink)
	draw_string(font, Vector2(sx + icon_r * 2.2 + 8.0, plaque_rect.position.y + plaque_h * 0.5 + float(title_fs) * 0.35), channel_label, HORIZONTAL_ALIGNMENT_LEFT, -1, title_fs, ink)

	# 3) 透視斜角深凹推桿軌道（直接刻入深藍金屬控台面）
	var half_slot := 6.5
	var slot_poly := PackedVector2Array([
		Vector2(cx_top - half_slot, top_y),
		Vector2(cx_top + half_slot, top_y),
		Vector2(cx_bot + half_slot, bot_y),
		Vector2(cx_bot - half_slot, bot_y),
	])
	draw_colored_polygon(slot_poly, COL_SLOT_BG)
	# 軌道金屬切邊高光（右／下亮、左／上暗）
	draw_line(Vector2(cx_top + half_slot, top_y), Vector2(cx_bot + half_slot, bot_y), Color(0.76, 0.64, 0.36, 0.45), 1.4, true)
	draw_line(Vector2(cx_top - half_slot, top_y), Vector2(cx_bot - half_slot, bot_y), Color(0.0, 0.01, 0.03, 0.85), 1.4, true)

	# 亮起金色能量槽（自底部至推桿位置）
	var vol_frac := clampf(float(volume) / 100.0, 0.0, 1.0)
	var knob_t := 1.0 - vol_frac
	var knob_y := lerpf(top_y, bot_y, knob_t)
	var knob_cx := _rail_cx_at(knob_t)
	if vol_frac > 0.01:
		var fill_hw := 2.8
		var fill_col := Color(1.0, 0.80, 0.26, 0.92) if effective_active else Color(0.55, 0.45, 0.25, 0.45)
		var fill_poly := PackedVector2Array([
			Vector2(knob_cx - fill_hw, knob_y),
			Vector2(knob_cx + fill_hw, knob_y),
			Vector2(cx_bot + fill_hw, bot_y - 2.0),
			Vector2(cx_bot - fill_hw, bot_y - 2.0),
		])
		draw_colored_polygon(fill_poly, fill_col)

	# 4) 左側透視對齊刻度線與 0..100 數字（直接印刷喺控台面板上）
	var tick_fs := clampi(int(round(h * 0.036)), 11, 14)
	for pct in [0, 20, 40, 60, 80, 100]:
		var frac := 1.0 - float(pct) / 100.0
		var ty := lerpf(top_y, bot_y, frac)
		var tcx := _rail_cx_at(frac)
		var tick_len := 12.0 if (pct == 0 or pct == 100) else 8.0
		draw_line(Vector2(tcx - half_slot - 4.0 - tick_len, ty), Vector2(tcx - half_slot - 4.0, ty), Color(0.84, 0.78, 0.62, 0.68), 1.4)
		var lbl := str(pct)
		var lw := font.get_string_size(lbl, HORIZONTAL_ALIGNMENT_LEFT, -1, tick_fs).x
		draw_string(font, Vector2(tcx - half_slot - 8.0 - tick_len - lw, ty + float(tick_fs) * 0.35), lbl, HORIZONTAL_ALIGNMENT_LEFT, -1, tick_fs, Color(0.82, 0.88, 0.98, 0.78))

	# 5) 平行透視 10 段嵌入式 LED VU 音量錶
	var vu_offset_x := clampf(w * 0.21, 34.0, 56.0)
	var vu_w := clampf(w * 0.068, 12.0, 17.0)
	var seg_count := 10
	var seg_gap := 4.5
	var total_h := bot_y - top_y
	var seg_h := (total_h - seg_gap * float(seg_count - 1)) / float(seg_count)

	# VU 黑色內凹底槽
	var vu_bg := PackedVector2Array([
		Vector2(cx_top + vu_offset_x - 3.0, top_y - 3.0),
		Vector2(cx_top + vu_offset_x + vu_w + 3.0, top_y - 3.0),
		Vector2(cx_bot + vu_offset_x + vu_w + 3.0, bot_y + 3.0),
		Vector2(cx_bot + vu_offset_x - 3.0, bot_y + 3.0),
	])
	draw_colored_polygon(vu_bg, Color(0.012, 0.025, 0.06, 0.82))

	var lit_segs := 0
	if effective_active and volume > 0:
		var pulse := 0.86 + 0.14 * sin(_anim_t * 6.5 + _vu_phase) + 0.08 * sin(_anim_t * 14.3 + _vu_phase * 2.1)
		lit_segs = clampi(int(round(float(volume) / 100.0 * float(seg_count) * pulse)), 1, seg_count)

	for i in range(seg_count):
		var sy_bot := bot_y - float(i) * (seg_h + seg_gap)
		var sy_top := sy_bot - seg_h
		var frac_mid := clampf(((sy_top + sy_bot) * 0.5 - top_y) / maxf(1.0, total_h), 0.0, 1.0)
		var vcx := _rail_cx_at(frac_mid) + vu_offset_x
		var is_lit := (i < lit_segs)
		var col := COL_LED_OFF
		if is_lit:
			if i >= 8:
				col = COL_LED_RED
			elif i >= 6:
				col = COL_LED_AMBER
			else:
				col = COL_LED_GREEN
			# 柔和發光暈
			draw_rect(Rect2(vcx - 2.0, sy_top - 1.5, vu_w + 4.0, seg_h + 3.0), Color(col.r, col.g, col.b, 0.22), true)
		var seg_sb := StyleBoxFlat.new()
		seg_sb.bg_color = col
		seg_sb.set_corner_radius_all(2)
		draw_style_box(seg_sb, Rect2(vcx, sy_top, vu_w, seg_h))

	# 6) 立體金屬推桿帽（含立體陰影、金屬斜面、中央深色指槽）
	var cap_w := clampf(w * 0.175, 34.0, 46.0)
	var cap_h := clampf(h * 0.068, 22.0, 28.0)
	var cap_rect := Rect2(knob_cx - cap_w * 0.5, knob_y - cap_h * 0.5, cap_w, cap_h)
	# 底部投射陰影
	var c_sh := StyleBoxFlat.new()
	c_sh.bg_color = Color(0.0, 0.01, 0.04, 0.68)
	c_sh.set_corner_radius_all(5)
	draw_style_box(c_sh, Rect2(cap_rect.position + Vector2(2.5, 4.5), cap_rect.size))
	# 推桿帽主體
	var cap_sb := StyleBoxFlat.new()
	cap_sb.bg_color = Color(0.98, 0.87, 0.50, 1.0) if (focused or _dragging) else Color(0.86, 0.72, 0.38, 1.0)
	cap_sb.border_color = Color(0.24, 0.16, 0.04, 0.96)
	cap_sb.set_border_width_all(2)
	cap_sb.set_corner_radius_all(5)
	draw_style_box(cap_sb, cap_rect)
	# 頂部高光與中央凹陷防滑線
	draw_line(Vector2(cap_rect.position.x + 4.0, cap_rect.position.y + 3.5), Vector2(cap_rect.end.x - 4.0, cap_rect.position.y + 3.5), Color(1.0, 0.98, 0.86, 0.88), 1.6)
	draw_line(Vector2(cap_rect.position.x + 6.0, knob_y), Vector2(cap_rect.end.x - 6.0, knob_y), Color(0.22, 0.14, 0.04, 0.92), 2.6)
	draw_line(Vector2(cap_rect.position.x + 6.0, knob_y + 2.5), Vector2(cap_rect.end.x - 6.0, knob_y + 2.5), Color(1.0, 0.94, 0.72, 0.65), 1.2)

	# 7) 底部狀態指示燈（MUTE 紅燈 / 即時音量%）
	var status_y := bot_y + clampf(h * 0.068, 22.0, 28.0)
	var status_fs := clampi(int(round(h * 0.046)), 14, 18)
	var is_muted := (not effective_active or volume == 0)
	var status_text := "MUTE" if is_muted else ("%d%%" % volume)
	var status_col := COL_LED_RED if is_muted else Color(0.62, 0.95, 0.78, 0.96)
	var sw := font.get_string_size(status_text, HORIZONTAL_ALIGNMENT_LEFT, -1, status_fs).x
	var scx := cx_bot + w * 0.07
	var led_x := scx - (sw + 14.0) * 0.5
	draw_circle(Vector2(led_x + 4.0, status_y - float(status_fs) * 0.34), 4.2, status_col)
	if is_muted:
		draw_circle(Vector2(led_x + 4.0, status_y - float(status_fs) * 0.34), 7.5, Color(1.0, 0.2, 0.18, 0.26))
	draw_string(font, Vector2(led_x + 13.0, status_y), status_text, HORIZONTAL_ALIGNMENT_LEFT, -1, status_fs, status_col)
