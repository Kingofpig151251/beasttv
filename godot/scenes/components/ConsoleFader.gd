extends Control
## 混音推桿＋10 段 LED 音量錶（ConsoleFader）。
## - baked_slot_mode = true（v4 全屏控台特寫）：
##   背景完全透明，嚴格對齊底圖烤入的推桿軌道與 LED 燈柱槽。
##   LED 燈條高度完全跟隨實際音量百分比亮起（0% 全暗、60% 亮 6 格、100% 全亮），
##   絕不做無意義的隨機跳動動畫。
##   繪製 3D 雕塑立體黃銅推桿帽（雙斜面＋凹陷指槽＋金屬高光）、10 段 LED 燈格與底部音量指示。

signal volume_changed(new_volume: int)

const COL_FOCUS_BORDER := Color(1.0, 0.85, 0.34, 0.95)
const COL_SLOT_BG := Color(0.015, 0.028, 0.065, 0.96)
const COL_LED_OFF := Color(0.05, 0.09, 0.16, 0.72)
const COL_LED_GREEN := Color(0.18, 0.94, 0.46, 1.0)
const COL_LED_AMBER := Color(1.0, 0.78, 0.18, 1.0)
const COL_LED_RED := Color(0.98, 0.24, 0.20, 1.0)

var channel_label: String = "BGM"
var icon_kind: String = "music"
var volume: int = 80
var effective_active: bool = true

var baked_slot_mode: bool = false
var baked_ref_size := Vector2(176.0, 335.0)
var baked_slot_top := Vector2(60.0, 25.0)
var baked_slot_bot := Vector2(48.0, 275.0)
var baked_led_top := Vector2(126.0, 25.0)
var baked_led_bot := Vector2(120.0, 275.0)
var baked_led_w: float = 18.0

var tilt_top_dx: float = 0.0
var tilt_bot_dx: float = 0.0

var _last_nonzero: int = 80
var _dragging: bool = false
var _hovered: bool = false


func _init() -> void:
	focus_mode = Control.FOCUS_ALL
	mouse_filter = Control.MOUSE_FILTER_STOP
	mouse_default_cursor_shape = Control.CURSOR_POINTING_HAND
	custom_minimum_size = Vector2(120, 220)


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
	set_process(false)


func configure(p_label: String, _p_icon: Texture2D = null, p_vol: int = 80) -> void:
	channel_label = p_label
	icon_kind = "sfx" if p_label.to_upper().contains("SFX") else "music"
	set_volume_state(p_vol, p_vol > 0)


func enable_baked_slot_mode(
	p_slot_top: Vector2,
	p_slot_bot: Vector2,
	p_led_top: Vector2,
	p_led_bot: Vector2,
	p_led_w: float = 18.0,
	p_ref_size: Vector2 = Vector2(176.0, 335.0)
) -> void:
	baked_slot_mode = true
	baked_slot_top = p_slot_top
	baked_slot_bot = p_slot_bot
	baked_led_top = p_led_top
	baked_led_bot = p_led_bot
	baked_led_w = p_led_w
	baked_ref_size = p_ref_size
	set_process(false)
	queue_redraw()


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


func _ui_font() -> Font:
	var f := get_theme_default_font()
	return f if f != null else ThemeDB.fallback_font


func _scale_pt(p: Vector2) -> Vector2:
	if baked_ref_size.x <= 1.0 or baked_ref_size.y <= 1.0:
		return p
	return Vector2(p.x * (size.x / baked_ref_size.x), p.y * (size.y / baked_ref_size.y))


func _rail_y_bounds() -> Vector2:
	if baked_slot_mode:
		return Vector2(_scale_pt(baked_slot_top).y, _scale_pt(baked_slot_bot).y)
	var h := size.y
	return Vector2(maxf(56.0, h * 0.175), h - maxf(38.0, h * 0.115))


func _rail_pos_at(frac_top_to_bot: float) -> Vector2:
	if baked_slot_mode:
		return _scale_pt(baked_slot_top).lerp(_scale_pt(baked_slot_bot), frac_top_to_bot)
	var w := size.x
	var yb := _rail_y_bounds()
	var scale_x := w / 276.0
	var dx := lerpf(tilt_top_dx, tilt_bot_dx, frac_top_to_bot) * scale_x
	return Vector2(w * 0.45 + dx, lerpf(yb.x, yb.y, frac_top_to_bot))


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


func _draw() -> void:
	var w := size.x
	var h := size.y
	if w < 60.0 or h < 120.0:
		return
	if baked_slot_mode:
		_draw_baked_slot(w, h)
		return
	_draw_legacy_fader(w, h)


func _draw_baked_slot(_w: float, _h: float) -> void:
	var focused := has_focus()
	var font := _ui_font()
	var sx := size.x / maxf(1.0, baked_ref_size.x)
	var sy := size.y / maxf(1.0, baked_ref_size.y)
	var slot_top := _scale_pt(baked_slot_top)
	var slot_bot := _scale_pt(baked_slot_bot)
	var led_top := _scale_pt(baked_led_top)
	var led_bot := _scale_pt(baked_led_bot)
	var led_w := baked_led_w * sx

	var vol_frac := clampf(float(volume) / 100.0, 0.0, 1.0)
	var knob_t := 1.0 - vol_frac
	var knob_pos := slot_top.lerp(slot_bot, knob_t)

	# 1) 聚焦／懸停時畫克制暖金外框
	if focused or _hovered:
		var halo_poly := PackedVector2Array([
			slot_top + Vector2(-26.0 * sx, -12.0 * sy),
			led_top + Vector2(led_w * 0.5 + 10.0 * sx, -12.0 * sy),
			led_bot + Vector2(led_w * 0.5 + 10.0 * sx, 12.0 * sy),
			slot_bot + Vector2(-26.0 * sx, 12.0 * sy),
			slot_top + Vector2(-26.0 * sx, -12.0 * sy),
		])
		draw_polyline(halo_poly, COL_FOCUS_BORDER if focused else Color(1.0, 0.85, 0.36, 0.40), 2.2 if focused else 1.3, true)

	# 2) 槽內微弱暖琥珀能量線（由底至推桿帽）
	if effective_active and vol_frac > 0.01:
		draw_line(slot_bot, knob_pos, Color(1.0, 0.80, 0.26, 0.72), 3.6 * sx, true)

	# 3) 靜態音量比例 10 段 LED 燈條（零無意義跳動；熄滅格呈現深玻璃底格）
	var seg_count := 10
	var lit_segs := 0
	if effective_active and volume > 0:
		lit_segs = clampi(int(round(float(volume) / 10.0)), 1, seg_count)

	var total_led_h := led_bot.y - led_top.y
	var seg_gap := 4.5 * sy
	var seg_h := maxf(6.0, (total_led_h - seg_gap * float(seg_count - 1)) / float(seg_count))

	for i in range(seg_count):
		var sy_bot := led_bot.y - float(i) * (seg_h + seg_gap)
		var sy_top := sy_bot - seg_h
		var frac_top := clampf((sy_top - led_top.y) / maxf(1.0, total_led_h), 0.0, 1.0)
		var frac_bot := clampf((sy_bot - led_top.y) / maxf(1.0, total_led_h), 0.0, 1.0)
		var cx_top := led_top.lerp(led_bot, frac_top).x
		var cx_bot := led_top.lerp(led_bot, frac_bot).x
		var hw := led_w * 0.44

		var led_poly := PackedVector2Array([
			Vector2(cx_top - hw, sy_top),
			Vector2(cx_top + hw, sy_top),
			Vector2(cx_bot + hw, sy_bot),
			Vector2(cx_bot - hw, sy_bot),
		])

		var is_lit := (i < lit_segs)
		if not is_lit:
			draw_colored_polygon(led_poly, COL_LED_OFF)
			continue

		var col := COL_LED_GREEN
		if i >= 8:
			col = COL_LED_RED
		elif i >= 6:
			col = COL_LED_AMBER

		# 柔和外暈
		var glow_poly := PackedVector2Array([
			Vector2(cx_top - hw - 3.0, sy_top - 1.5),
			Vector2(cx_top + hw + 3.0, sy_top - 1.5),
			Vector2(cx_bot + hw + 3.0, sy_bot + 1.5),
			Vector2(cx_bot - hw - 3.0, sy_bot + 1.5),
		])
		draw_colored_polygon(glow_poly, Color(col.r, col.g, col.b, 0.28))

		# LED 主發光面＋中心亮芯
		draw_colored_polygon(led_poly, col)
		var inner_poly := PackedVector2Array([
			Vector2(cx_top - hw * 0.55, sy_top + 2.0),
			Vector2(cx_top + hw * 0.55, sy_top + 2.0),
			Vector2(cx_bot + hw * 0.55, sy_bot - 2.0),
			Vector2(cx_bot - hw * 0.55, sy_bot - 2.0),
		])
		draw_colored_polygon(inner_poly, Color(1.0, 1.0, 1.0, 0.28))

	# 4) 3D 雕塑立體黃銅推桿帽（雙斜面＋凹陷指槽＋投射陰影，對標審批參考圖！）
	var cap_w := 50.0 * sx
	var cap_h := 36.0 * sy
	var cap_rect := Rect2(knob_pos.x - cap_w * 0.5, knob_pos.y - cap_h * 0.5, cap_w, cap_h)

	# 柔和深投射陰影
	var c_sh := StyleBoxFlat.new()
	c_sh.bg_color = Color(0.0, 0.01, 0.04, 0.68)
	c_sh.set_corner_radius_all(5)
	draw_style_box(c_sh, Rect2(cap_rect.position + Vector2(3.0 * sx, 6.0 * sy), cap_rect.size))

	# 深古銅外殼底座
	var base_sb := StyleBoxFlat.new()
	base_sb.bg_color = Color(0.42, 0.28, 0.08, 1.0)
	base_sb.border_color = Color(0.18, 0.11, 0.02, 0.98)
	base_sb.set_border_width_all(2)
	base_sb.set_corner_radius_all(5)
	draw_style_box(base_sb, cap_rect)

	var inner := cap_rect.grow(-2.5)
	var hi_boost := 1.08 if (focused or _dragging) else 1.0
	# 上斜面（香檳拉絲金）
	var top_face := Rect2(inner.position.x, inner.position.y, inner.size.x, inner.size.y * 0.36)
	draw_rect(top_face, Color(minf(1.0, 0.96 * hi_boost), minf(1.0, 0.84 * hi_boost), minf(1.0, 0.50 * hi_boost), 1.0), true)
	# 中央凹陷指槽（深古銅陰影）
	var groove_y := inner.position.y + inner.size.y * 0.36
	var groove_h := inner.size.y * 0.24
	draw_rect(Rect2(inner.position.x, groove_y, inner.size.x, groove_h), Color(0.32, 0.20, 0.05, 1.0), true)
	# 下斜面（暖古銅金）
	var bot_y := groove_y + groove_h
	var bot_h := inner.end.y - bot_y
	draw_rect(Rect2(inner.position.x, bot_y, inner.size.x, bot_h * 0.72), Color(minf(1.0, 0.86 * hi_boost), minf(1.0, 0.69 * hi_boost), minf(1.0, 0.30 * hi_boost), 1.0), true)
	# 最底暗收邊
	draw_rect(Rect2(inner.position.x, bot_y + bot_h * 0.72, inner.size.x, bot_h * 0.28), Color(0.50, 0.34, 0.10, 1.0), true)

	# 頂緣鏡面高光＋指槽上下銳利反光線
	draw_line(
		Vector2(inner.position.x + 2.0, inner.position.y + 1.5),
		Vector2(inner.end.x - 2.0, inner.position.y + 1.5),
		Color(1.0, 0.99, 0.90, 0.92), 1.6, true
	)
	draw_line(
		Vector2(inner.position.x + 3.0, groove_y + 1.0),
		Vector2(inner.end.x - 3.0, groove_y + 1.0),
		Color(0.14, 0.08, 0.01, 0.92), 1.4, true
	)
	draw_line(
		Vector2(inner.position.x + 3.0, bot_y + 1.0),
		Vector2(inner.end.x - 3.0, bot_y + 1.0),
		Color(1.0, 0.96, 0.78, 0.85), 1.5, true
	)

	# 5) 底部克制音量百分比指示（收於底板內緣，絕不壓線）
	var is_muted := (not effective_active or volume == 0)
	var status_text := "MUTE" if is_muted else ("%d%%" % volume)
	var status_col := COL_LED_RED if is_muted else Color(0.74, 0.98, 0.84, 0.96)
	var status_fs := clampi(int(round(14.5 * sy)), 12, 16)
	var sw := font.get_string_size(status_text, HORIZONTAL_ALIGNMENT_LEFT, -1, status_fs).x
	var scx := (slot_bot.x + led_bot.x) * 0.5
	var badge_y := slot_bot.y + 24.0 * sy
	var badge := StyleBoxFlat.new()
	badge.bg_color = Color(0.03, 0.07, 0.14, 0.86)
	badge.border_color = Color(status_col.r, status_col.g, status_col.b, 0.45)
	badge.set_border_width_all(1)
	badge.set_corner_radius_all(5)
	draw_style_box(badge, Rect2(scx - sw * 0.5 - 10.0, badge_y - float(status_fs) - 2.0, sw + 20.0, float(status_fs) + 8.0))
	draw_string(font, Vector2(scx - sw * 0.5, badge_y), status_text, HORIZONTAL_ALIGNMENT_LEFT, -1, status_fs, status_col)


func _draw_legacy_fader(w: float, h: float) -> void:
	var font := _ui_font()
	var top_pt := _rail_pos_at(0.0)
	var bot_pt := _rail_pos_at(1.0)
	var half_slot := 6.5
	var slot_poly := PackedVector2Array([
		top_pt + Vector2(-half_slot, 0.0),
		top_pt + Vector2(half_slot, 0.0),
		bot_pt + Vector2(half_slot, 0.0),
		bot_pt + Vector2(-half_slot, 0.0),
	])
	draw_colored_polygon(slot_poly, COL_SLOT_BG)

	var vol_frac := clampf(float(volume) / 100.0, 0.0, 1.0)
	var knob_pos := _rail_pos_at(1.0 - vol_frac)
	var cap_rect := Rect2(knob_pos.x - 20.0, knob_pos.y - 12.0, 40.0, 24.0)
	var cap_sb := StyleBoxFlat.new()
	cap_sb.bg_color = Color(0.90, 0.74, 0.36, 1.0)
	cap_sb.set_corner_radius_all(4)
	draw_style_box(cap_sb, cap_rect)
	var status_text := "MUTE" if (not effective_active or volume == 0) else ("%d%%" % volume)
	draw_string(font, Vector2(w * 0.35, h - 10.0), status_text, HORIZONTAL_ALIGNMENT_LEFT, -1, 15, Color(0.68, 0.96, 0.78, 1.0))
