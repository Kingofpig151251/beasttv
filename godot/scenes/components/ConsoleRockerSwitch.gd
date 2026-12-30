extends Control
## 立體背光翹板開關（ConsoleRockerSwitch）。
## 專為 v4 控台左下第 4 格「犯規扣分」銘牌內的凹槽設計：
## 使用商用級手繪雙態背光翹板精靈圖（console-rocker-on.webp / console-rocker-off.webp），
## 緊密內嵌於底圖烤入凹框（x=492..598, y=936..994），同時提供 toggled_state(bool)
## 與 index_changed(int) 訊號以完全兼容設定頁與單元測試。

signal toggled_state(is_on: bool)
signal index_changed(new_index: int)

const TEX_ROCKER_ON: Texture2D = preload("res://assets/art/ui/console-rocker-on.webp")
const TEX_ROCKER_OFF: Texture2D = preload("res://assets/art/ui/console-rocker-off.webp")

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

	# 右側緊貼底圖烤入凹槽（約 106x58，比例 1.83 與 220x120 素材完美吻合），左側蝕刻狀態標籤
	var sw_left := w * 0.35
	var sw_rect := Rect2(sw_left + 2.0, 2.0, w - sw_left - 4.0, h - 4.0)

	# 1) 左側黃銅銘牌蝕刻狀態文字（即時清楚反映 -1分 / 不扣）
	var tag_lbl := "-1分" if current_index == 1 else "不扣"
	var tag_fs := clampi(int(round(h * 0.28)), 14, 17)
	var tag_w := font.get_string_size(tag_lbl, HORIZONTAL_ALIGNMENT_LEFT, -1, tag_fs).x
	var tag_x := maxf(2.0, sw_left - tag_w - 12.0)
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

	# 2) 焦點／懸停柔和暖金光暈外框
	if focused or _hovered:
		var halo := StyleBoxFlat.new()
		halo.bg_color = Color(0.0, 0.0, 0.0, 0.0)
		halo.border_color = Color(1.0, 0.88, 0.40, 0.98) if focused else Color(1.0, 0.88, 0.45, 0.55)
		halo.set_border_width_all(3 if focused else 2)
		halo.set_corner_radius_all(8)
		halo.shadow_color = Color(1.0, 0.82, 0.28, 0.42 if focused else 0.18)
		halo.shadow_size = 8 if focused else 4
		draw_style_box(halo, sw_rect.grow(2.5))

	# 3) 商用級手繪雙態翹板精靈圖（切換時平滑淡入淡出）
	var boost := 1.08 if (focused or _hovered) else 1.0
	if on_t < 0.99 and TEX_ROCKER_OFF != null:
		draw_texture_rect(TEX_ROCKER_OFF, sw_rect, false, Color(boost, boost, boost, 1.0 - on_t))
	if on_t > 0.01 and TEX_ROCKER_ON != null:
		draw_texture_rect(TEX_ROCKER_ON, sw_rect, false, Color(boost, boost, boost, on_t))
