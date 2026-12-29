extends Control
## 混音推桿＋10 段 LED 音量錶（ConsoleFader）。
## 支援 baked_slot_mode = true（v4 全屏控台特寫）：
## - 背景完全透明，嚴格對齊底圖烤入的推桿軌道與 LED 燈柱槽。
## - LED 燈條高度完全跟隨實際音量百分比亮起（0% 全暗、60% 亮 6 格、100% 全亮），
##   絕不做無意義的隨機跳動動畫。
## - 只繪製 3D 立體黃銅推桿帽、LED 燈格與底部音量狀態標籤。

signal volume_changed(new_volume: int)

const COL_FOCUS_BORDER := Color(1.0, 0.85, 0.34, 0.95)
const COL_SLOT_BG := Color(0.015, 0.028, 0.065, 0.96)
const COL_LED_OFF := Color(0.06, 0.10, 0.18, 0.55)
const COL_LED_GREEN := Color(0.18, 0.94, 0.46, 1.0)
const COL_LED_AMBER := Color(1.0, 0.78, 0.18, 1.0)
const COL_LED_RED := Color(0.98, 0.24, 0.20, 1.0)

var channel_label: String = "BGM"
var icon_kind: String = "music"  # "music" | "sfx"
var volume: int = 80
var effective_active: bool = true

var baked_slot_mode: bool = false
# 烤入底圖軌道與 LED 燈柱座標（相對本 Control local pixels）
var baked_slot_top := Vector2(40.0, 20.0)
var baked_slot_bot := Vector2(24.0, 275.0)
var baked_led_top := Vector2(107.0, 20.0)
var baked_led_bot := Vector2(102.0, 275.0)
var baked_led_w: float = 20.0

# 一點透視傾斜量（僅用於非 baked 模式）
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
	# LED 燈條嚴格反映音量數值，不需要每幀空轉重繪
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
	p_led_w: float = 20.0
) -> void:
	baked_slot_mode = true
	baked_slot_top = p_slot_top
	baked_slot_bot = p_slot_bot
	baked_led_top = p_led_top
	baked_led_bot = p_led_bot
	baked_led_w = p_led_w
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


func _rail_y_bounds() -> Vector2:
	if baked_slot_mode:
		return Vector2(baked_slot_top.y, baked_slot_bot.y)
	var h := size.y
	return Vector2(maxf(56.0, h * 0.175), h - maxf(38.0, h * 0.115))


func _rail_pos_at(frac_top_to_bot: float) -> Vector2:
	if baked_slot_mode:
		return baked_slot_top.lerp(baked_slot_bot, frac_top_to_bot)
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
	var vol_frac := clampf(float(volume) / 100.0, 0.0, 1.0)
	var knob_t := 1.0 - vol_frac
	var knob_pos := _rail_pos_at(knob_t)

	# 1) 聚焦／懸停時喺滑槽與燈柱周圍畫微弱暖金外框（平時完全透明）
	if focused or _hovered:
		var halo_poly := PackedVector2Array([
			baked_slot_top + Vector2(-28.0, -14.0),
			baked_led_top + Vector2(baked_led_w * 0.5 + 10.0, -14.0),
			baked_led_bot + Vector2(baked_led_w * 0.5 + 10.0, 14.0),
			baked_slot_bot + Vector2(-28.0, 14.0),
			baked_slot_top + Vector2(-28.0, -14.0),
		])
		draw_polyline(halo_poly, COL_FOCUS_BORDER if focused else Color(1.0, 0.85, 0.36, 0.42), 2.4 if focused else 1.4, true)

	# 2) 槽內微弱暖金能量線（從底部到推桿帽中心）
	if effective_active and vol_frac > 0.01:
		draw_line(baked_slot_bot, knob_pos, Color(1.0, 0.80, 0.24, 0.72), 4.0, true)

	# 3) 靜態音量比例 10 段 LED 燈條（零無意義跳動！）
	var seg_count := 10
	var lit_segs := 0
	if effective_active and volume > 0:
		lit_segs = clampi(int(round(float(volume) / 10.0)), 1, seg_count)

	var total_led_h := baked_led_bot.y - baked_led_top.y
	var seg_gap := 4.5
	var seg_h := maxf(8.0, (total_led_h - seg_gap * float(seg_count - 1)) / float(seg_count))

	for i in range(seg_count):
		var sy_bot := baked_led_bot.y - float(i) * (seg_h + seg_gap)
		var sy_top := sy_bot - seg_h
		var frac_top := clampf((sy_top - baked_led_top.y) / maxf(1.0, total_led_h), 0.0, 1.0)
		var frac_bot := clampf((sy_bot - baked_led_top.y) / maxf(1.0, total_led_h), 0.0, 1.0)
		var cx_top := baked_led_top.lerp(baked_led_bot, frac_top).x
		var cx_bot := baked_led_top.lerp(baked_led_bot, frac_bot).x
		var hw := baked_led_w * 0.44
		var is_lit := (i < lit_segs)
		if not is_lit:
			continue
		var col := COL_LED_GREEN
		if i >= 8:
			col = COL_LED_RED
		elif i >= 6:
			col = COL_LED_AMBER

		# 柔和外暈
		var glow_poly := PackedVector2Array([
			Vector2(cx_top - hw - 3.0, sy_top - 2.0),
			Vector2(cx_top + hw + 3.0, sy_top - 2.0),
			Vector2(cx_bot + hw + 3.0, sy_bot + 2.0),
			Vector2(cx_bot - hw - 3.0, sy_bot + 2.0),
		])
		draw_colored_polygon(glow_poly, Color(col.r, col.g, col.b, 0.28))

		# LED 主發光面
		var led_poly := PackedVector2Array([
			Vector2(cx_top - hw, sy_top),
			Vector2(cx_top + hw, sy_top),
			Vector2(cx_bot + hw, sy_bot),
			Vector2(cx_bot - hw, sy_bot),
		])
		draw_colored_polygon(led_poly, col)

		# 頂部微高光條
		draw_line(
			Vector2(cx_top - hw + 2.0, sy_top + 2.0),
			Vector2(cx_top + hw - 2.0, sy_top + 2.0),
			Color(1.0, 1.0, 1.0, 0.42),
			1.4
		)

	# 4) 立體 machined 黃銅推桿帽（直接騎喺底圖滑槽上）
	var cap_w := 56.0
	var cap_h := 32.0
	var cap_rect := Rect2(knob_pos.x - cap_w * 0.5, knob_pos.y - cap_h * 0.5, cap_w, cap_h)
	var c_sh := StyleBoxFlat.new()
	c_sh.bg_color = Color(0.0, 0.01, 0.04, 0.72)
	c_sh.set_corner_radius_all(5)
	draw_style_box(c_sh, Rect2(cap_rect.position + Vector2(3.0, 5.0), cap_rect.size))

	var cap_sb := StyleBoxFlat.new()
	cap_sb.bg_color = Color(0.99, 0.89, 0.52, 1.0) if (focused or _dragging) else Color(0.88, 0.72, 0.36, 1.0)
	cap_sb.border_color = Color(0.22, 0.14, 0.04, 0.98)
	cap_sb.set_border_width_all(2)
	cap_sb.set_corner_radius_all(5)
	draw_style_box(cap_sb, cap_rect)

	# 頂部金屬反光＋中央凹陷指槽
	draw_line(Vector2(cap_rect.position.x + 5.0, cap_rect.position.y + 4.0), Vector2(cap_rect.end.x - 5.0, cap_rect.position.y + 4.0), Color(1.0, 0.98, 0.88, 0.90), 1.8)
	draw_line(Vector2(cap_rect.position.x + 7.0, knob_pos.y), Vector2(cap_rect.end.x - 7.0, knob_pos.y), Color(0.20, 0.12, 0.03, 0.94), 3.0)
	draw_line(Vector2(cap_rect.position.x + 7.0, knob_pos.y + 3.0), Vector2(cap_rect.end.x - 7.0, knob_pos.y + 3.0), Color(1.0, 0.94, 0.72, 0.72), 1.2)

	# 5) 底部精緻音量百分比 / MUTE 指示
	var is_muted := (not effective_active or volume == 0)
	var status_text := "MUTE" if is_muted else ("%d%%" % volume)
	var status_col := COL_LED_RED if is_muted else Color(0.68, 0.98, 0.80, 0.98)
	var status_fs := 16
	var sw := font.get_string_size(status_text, HORIZONTAL_ALIGNMENT_LEFT, -1, status_fs).x
	var scx := (baked_slot_bot.x + baked_led_bot.x) * 0.5
	var sy := baked_slot_bot.y + 30.0
	var badge := StyleBoxFlat.new()
	badge.bg_color = Color(0.04, 0.09, 0.18, 0.88)
	badge.border_color = Color(status_col.r, status_col.g, status_col.b, 0.55)
	badge.set_border_width_all(1)
	badge.set_corner_radius_all(6)
	draw_style_box(badge, Rect2(scx - sw * 0.5 - 12.0, sy - float(status_fs) - 3.0, sw + 24.0, float(status_fs) + 10.0))
	draw_string(font, Vector2(scx - sw * 0.5, sy), status_text, HORIZONTAL_ALIGNMENT_LEFT, -1, status_fs, status_col)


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
