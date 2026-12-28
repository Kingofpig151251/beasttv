extends Control
## 垂直混音推桿＋即時 10 段 LED VU 音量錶（ConsoleFader）。
## 模擬專業廣播調音台聲道條（0–100%），推到 0% 自動亮起紅色 MUTE 燈。
## 支援滑鼠／觸控直接拖拉推桿、滾輪微調，以及電視遙控器上下鍵逐格（10%）調校與 OK 快速靜音切換。

signal volume_changed(new_volume: int)

const COL_PANEL_BG := Color(0.085, 0.155, 0.30, 0.94)
const COL_PANEL_FOCUS := Color(0.115, 0.205, 0.38, 0.98)
const COL_GOLD_BORDER := Color(0.76, 0.61, 0.28, 0.92)
const COL_FOCUS_BORDER := Color(1.0, 0.85, 0.34, 1.0)
const COL_SLOT_BG := Color(0.03, 0.05, 0.11, 0.98)
const COL_LED_OFF := Color(0.09, 0.13, 0.22, 0.72)
const COL_LED_GREEN := Color(0.16, 0.88, 0.44, 1.0)
const COL_LED_AMBER := Color(1.0, 0.74, 0.18, 1.0)
const COL_LED_RED := Color(0.96, 0.22, 0.18, 1.0)

var channel_label: String = "BGM"
var volume: int = 80
var effective_active: bool = true
var icon_texture: Texture2D = null

var _last_nonzero: int = 80
var _dragging: bool = false
var _hovered: bool = false
var _anim_t: float = 0.0
var _vu_phase: float = 0.0


func _init() -> void:
	focus_mode = Control.FOCUS_ALL
	mouse_filter = Control.MOUSE_FILTER_STOP
	mouse_default_cursor_shape = Control.CURSOR_POINTING_HAND
	custom_minimum_size = Vector2(180, 360)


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


func configure(p_label: String, p_icon: Texture2D = null, p_vol: int = 80) -> void:
	channel_label = p_label
	icon_texture = p_icon
	set_volume_state(p_vol, p_vol > 0)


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


func _slot_rect() -> Rect2:
	var w := size.x
	var h := size.y
	var cx := w * 0.44
	var top := 66.0
	var bot := h - 46.0
	return Rect2(cx - 7.0, top, 14.0, maxf(100.0, bot - top))


func _vol_from_local_y(ly: float) -> int:
	var sr := _slot_rect()
	var t := 1.0 - clampf((ly - sr.position.y) / maxf(1.0, sr.size.y), 0.0, 1.0)
	var snapped := int(round(t * 20.0)) * 5  # 每 5% 一格，拖拉順滑又整齊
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
	if w < 80.0 or h < 160.0:
		return

	var focused := has_focus()
	var body_sb := StyleBoxFlat.new()
	body_sb.bg_color = COL_PANEL_FOCUS if focused else (COL_PANEL_BG.lightened(0.04) if _hovered else COL_PANEL_BG)
	body_sb.border_color = COL_FOCUS_BORDER if focused else COL_GOLD_BORDER
	body_sb.set_border_width_all(3 if focused else 2)
	body_sb.set_corner_radius_all(14)
	if focused:
		body_sb.shadow_color = Color(1.0, 0.82, 0.28, 0.36)
		body_sb.shadow_size = 10
	draw_style_box(body_sb, Rect2(Vector2.ZERO, size))

	# 頂部銅質聲道銘牌
	var plaque_w := w - 28.0
	var plaque_rect := Rect2(14.0, 12.0, plaque_w, 38.0)
	var plaque_sb := StyleBoxFlat.new()
	plaque_sb.bg_color = Color(0.84, 0.68, 0.35, 0.96) if focused else Color(0.70, 0.56, 0.28, 0.94)
	plaque_sb.border_color = Color(0.30, 0.20, 0.07, 0.95)
	plaque_sb.set_border_width_all(2)
	plaque_sb.set_corner_radius_all(8)
	draw_style_box(plaque_sb, plaque_rect)

	var font := ThemeDB.fallback_font
	var title_fs := 22
	var str_w := font.get_string_size(channel_label, HORIZONTAL_ALIGNMENT_LEFT, -1, title_fs).x
	var content_w := str_w + (28.0 if icon_texture != null else 0.0)
	var start_x := (w - content_w) * 0.5
	if icon_texture != null:
		draw_texture_rect(icon_texture, Rect2(start_x, 19.0, 24.0, 24.0), false)
		start_x += 28.0
	draw_string(font, Vector2(start_x, 38.0), channel_label, HORIZONTAL_ALIGNMENT_LEFT, -1, title_fs, Color(0.14, 0.09, 0.03, 1.0))

	# 中央垂直滑槽
	var sr := _slot_rect()
	var slot_sb := StyleBoxFlat.new()
	slot_sb.bg_color = COL_SLOT_BG
	slot_sb.border_color = Color(0.32, 0.42, 0.62, 0.65)
	slot_sb.set_border_width_all(1)
	slot_sb.set_corner_radius_all(6)
	draw_style_box(slot_sb, sr)

	# 左側 0..100 刻度線與數字
	var tick_fs := 13
	for pct in [0, 20, 40, 60, 80, 100]:
		var frac := 1.0 - float(pct) / 100.0
		var ty := sr.position.y + sr.size.y * frac
		draw_line(Vector2(sr.position.x - 12.0, ty), Vector2(sr.position.x - 3.0, ty), Color(0.75, 0.82, 0.94, 0.65), 1.4)
		var lbl := str(pct)
		var lw := font.get_string_size(lbl, HORIZONTAL_ALIGNMENT_LEFT, -1, tick_fs).x
		draw_string(font, Vector2(sr.position.x - 16.0 - lw, ty + 4.5), lbl, HORIZONTAL_ALIGNMENT_LEFT, -1, tick_fs, Color(0.78, 0.85, 0.96, 0.85))

	# 亮起音量滑槽底光
	var vol_frac := float(volume) / 100.0
	var knob_y := sr.position.y + sr.size.y * (1.0 - vol_frac)
	if effective_active and vol_frac > 0.01:
		var fill_h := (sr.position.y + sr.size.y) - knob_y
		var fill_sb := StyleBoxFlat.new()
		fill_sb.bg_color = Color(1.0, 0.78, 0.24, 0.88)
		fill_sb.set_corner_radius_all(4)
		draw_style_box(fill_sb, Rect2(sr.position.x + 3.0, knob_y, sr.size.x - 6.0, fill_h))

	# 立體金屬調音推桿帽
	var cap_w := 44.0
	var cap_h := 28.0
	var cap_rect := Rect2(sr.position.x + sr.size.x * 0.5 - cap_w * 0.5, knob_y - cap_h * 0.5, cap_w, cap_h)
	var cap_sb := StyleBoxFlat.new()
	cap_sb.bg_color = Color(0.98, 0.83, 0.40, 1.0) if focused else Color(0.86, 0.70, 0.34, 1.0)
	cap_sb.border_color = Color(0.24, 0.16, 0.05, 1.0)
	cap_sb.set_border_width_all(2)
	cap_sb.set_corner_radius_all(5)
	cap_sb.shadow_color = Color(0.0, 0.0, 0.0, 0.55)
	cap_sb.shadow_size = 5
	draw_style_box(cap_sb, cap_rect)
	draw_line(Vector2(cap_rect.position.x + 5.0, knob_y), Vector2(cap_rect.position.x + cap_w - 5.0, knob_y), Color(0.22, 0.14, 0.04, 0.9), 2.4)

	# 右側 10 段即時動態 LED VU 錶
	var vu_x := w * 0.74
	var vu_w := 18.0
	var vu_bg := StyleBoxFlat.new()
	vu_bg.bg_color = COL_SLOT_BG
	vu_bg.set_corner_radius_all(5)
	draw_style_box(vu_bg, Rect2(vu_x - 3.0, sr.position.y - 2.0, vu_w + 6.0, sr.size.y + 4.0))

	var segs := 10
	var seg_gap := 4.0
	var seg_h := (sr.size.y - seg_gap * float(segs - 1)) / float(segs)
	var lit_count := 0
	if effective_active:
		var base_ratio := float(volume) / 100.0
		var wave := 0.80 + 0.20 * sin(_anim_t * 5.2 + _vu_phase) * cos(_anim_t * 2.9 + _vu_phase * 0.6)
		lit_count = clampi(int(round(base_ratio * wave * float(segs))), 1 if volume > 0 else 0, segs)

	for i in range(segs):
		# i=0 在最底，i=9 在最頂
		var sy := sr.position.y + sr.size.y - float(i + 1) * seg_h - float(i) * seg_gap
		var col := COL_LED_OFF
		if i < lit_count:
			if i >= 8:
				col = COL_LED_RED
			elif i >= 6:
				col = COL_LED_AMBER
			else:
				col = COL_LED_GREEN
		draw_rect(Rect2(vu_x, sy, vu_w, seg_h), col, true)

	# 底部數值 / MUTE 狀態燈
	var footer_y := h - 14.0
	var val_text := "MUTE" if not effective_active else "%d%%" % volume
	var val_col := COL_LED_RED if not effective_active else Color(1.0, 0.90, 0.56, 1.0)
	var val_fs := 18
	var vw := font.get_string_size(val_text, HORIZONTAL_ALIGNMENT_LEFT, -1, val_fs).x
	var vx := (w - vw) * 0.5 + 8.0
	draw_circle(Vector2(vx - 12.0, footer_y - 6.0), 4.5, COL_LED_RED if not effective_active else COL_LED_GREEN)
	draw_string(font, Vector2(vx, footer_y), val_text, HORIZONTAL_ALIGNMENT_LEFT, -1, val_fs, val_col)
