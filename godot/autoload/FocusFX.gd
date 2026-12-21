extends Node

const FOCUS_RING_STYLE_PATH := "res://theme/styleboxes/btn_focus_ring.tres"

const RING_PAD := 3.0
const HOVER_SCALE := Vector2(1.022, 1.022)
const FOCUS_SCALE := Vector2(1.032, 1.032)
const PRESS_SCALE := Vector2(0.96, 0.96)

const IDLE_TINT := Color(1.0, 1.0, 1.0, 1.0)
const HOVER_TINT := Color(1.06, 1.06, 1.06, 1.0)
const FOCUS_TINT := Color(1.08, 1.08, 1.08, 1.0)

const HOVER_RING_ALPHA := 0.52
const FOCUS_RING_ALPHA := 0.96
const PULSE_MIN_ALPHA := 0.78

var _focus_ring_base: StyleBoxFlat
var _tweens: Dictionary = {}
var _pulse_tweens: Dictionary = {}


func _ready() -> void:
	if ResourceLoader.exists(FOCUS_RING_STYLE_PATH):
		var loaded := load(FOCUS_RING_STYLE_PATH)
		if loaded is StyleBoxFlat:
			_focus_ring_base = loaded as StyleBoxFlat


func register_button(btn: Control) -> void:
	if btn == null or btn.get_meta("_focus_fx_registered", false):
		return
	btn.set_meta("_focus_fx_registered", true)
	btn.set_meta("_focus_fx_hovered", false)
	btn.focus_mode = Control.FOCUS_ALL
	if btn.mouse_default_cursor_shape == Control.CURSOR_ARROW:
		btn.mouse_default_cursor_shape = Control.CURSOR_POINTING_HAND

	var overlay := _create_focus_overlay(btn)
	btn.set_meta("_focus_fx_overlay", overlay)

	btn.resized.connect(func() -> void:
		if not is_instance_valid(btn):
			return
		btn.pivot_offset = btn.size * 0.5
		_sync_overlay_shape(btn, overlay)
	)
	btn.pivot_offset = btn.size * 0.5
	_sync_overlay_shape(btn, overlay)

	btn.focus_entered.connect(func() -> void:
		_on_focus_entered(btn)
	)
	btn.focus_exited.connect(func() -> void:
		_on_focus_exited(btn)
	)
	btn.mouse_entered.connect(func() -> void:
		_on_mouse_entered(btn)
	)
	btn.mouse_exited.connect(func() -> void:
		_on_mouse_exited(btn)
	)
	btn.tree_exiting.connect(func() -> void:
		_kill_tween(btn)
		_kill_pulse_tween(btn)
	)

	if btn is BaseButton:
		(btn as BaseButton).pressed.connect(func() -> void:
			_on_pressed(btn)
		)


func _build_ring_style() -> StyleBoxFlat:
	if _focus_ring_base != null:
		return _focus_ring_base.duplicate() as StyleBoxFlat
	var sb := StyleBoxFlat.new()
	sb.draw_center = false
	sb.set_border_width_all(3)
	sb.border_color = Color(1.0, 0.941176, 0.741176, 0.95)
	sb.set_corner_radius_all(32)
	sb.corner_detail = 20
	sb.shadow_color = Color(1.0, 0.870588, 0.45098, 0.48)
	sb.shadow_size = 14
	sb.shadow_offset = Vector2.ZERO
	sb.anti_aliasing = true
	sb.anti_aliasing_size = 1.0
	return sb


func _create_focus_overlay(btn: Control) -> Panel:
	var panel := Panel.new()
	var sb := _build_ring_style()
	panel.add_theme_stylebox_override("panel", sb)
	panel.set_meta("_focus_fx_style", sb)
	panel.name = "FocusRingOverlay"
	panel.mouse_filter = Control.MOUSE_FILTER_IGNORE
	panel.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	panel.offset_left = -RING_PAD
	panel.offset_top = -RING_PAD
	panel.offset_right = RING_PAD
	panel.offset_bottom = RING_PAD
	panel.z_index = 10
	panel.modulate = Color(1.0, 1.0, 1.0, 0.0)
	panel.visible = false
	btn.add_child(panel)
	return panel


func _sync_overlay_shape(btn: Control, overlay: Control) -> void:
	if not is_instance_valid(btn) or not is_instance_valid(overlay):
		return
	var sb: StyleBoxFlat = overlay.get_meta("_focus_fx_style", null) as StyleBoxFlat
	if sb == null:
		return

	var pad_i := int(RING_PAD)
	var src_sb: StyleBox = btn.get_theme_stylebox("normal") if btn.has_theme_stylebox("normal") else null
	if src_sb is StyleBoxFlat:
		var flat := src_sb as StyleBoxFlat
		sb.corner_radius_top_left = flat.corner_radius_top_left + pad_i
		sb.corner_radius_top_right = flat.corner_radius_top_right + pad_i
		sb.corner_radius_bottom_right = flat.corner_radius_bottom_right + pad_i
		sb.corner_radius_bottom_left = flat.corner_radius_bottom_left + pad_i
		return

	var sz := btn.size
	if sz.x <= 0.0 or sz.y <= 0.0:
		sz = btn.custom_minimum_size
	if sz.x > 0.0 and sz.y > 0.0:
		# Circular glass orbs or pill-shaped TextureButtons (e.g. audio toggles)
		var min_edge := minf(sz.x, sz.y)
		if absf(sz.x - sz.y) <= 6.0 or btn is TextureButton:
			var r := int(ceilf(min_edge * 0.5)) + pad_i
			sb.set_corner_radius_all(r)
		else:
			sb.set_corner_radius_all(mini(28 + pad_i, int(ceilf(min_edge * 0.5)) + pad_i))


func _kill_tween(btn: Control) -> void:
	var id := btn.get_instance_id()
	if _tweens.has(id):
		var tw: Tween = _tweens[id]
		if tw != null and tw.is_valid():
			tw.kill()
		_tweens.erase(id)


func _kill_pulse_tween(btn: Control) -> void:
	var id := btn.get_instance_id()
	if _pulse_tweens.has(id):
		var tw: Tween = _pulse_tweens[id]
		if tw != null and tw.is_valid():
			tw.kill()
		_pulse_tweens.erase(id)


func _is_hovered(btn: Control) -> bool:
	return bool(btn.get_meta("_focus_fx_hovered", false))


func _apply_visual_state(btn: Control) -> void:
	if not is_instance_valid(btn) or not btn.is_inside_tree():
		return
	btn.pivot_offset = btn.size * 0.5
	var overlay: Control = btn.get_meta("_focus_fx_overlay", null) as Control
	if overlay != null:
		_sync_overlay_shape(btn, overlay)

	var focused := btn.has_focus()
	var hovered := _is_hovered(btn)

	var target_scale := FOCUS_SCALE if focused else (HOVER_SCALE if hovered else Vector2.ONE)
	var target_tint := FOCUS_TINT if focused else (HOVER_TINT if hovered else IDLE_TINT)
	var target_alpha := FOCUS_RING_ALPHA if focused else (HOVER_RING_ALPHA if hovered else 0.0)
	var duration := 0.14 if (focused or hovered) else 0.12

	_kill_tween(btn)
	_kill_pulse_tween(btn)

	var tw := btn.create_tween().set_parallel(true)
	tw.set_trans(Tween.TRANS_CUBIC).set_ease(Tween.EASE_OUT)
	tw.tween_property(btn, "scale", target_scale, duration)
	tw.tween_property(btn, "modulate", target_tint, duration)

	if overlay != null and is_instance_valid(overlay):
		if target_alpha > 0.0:
			overlay.visible = true
		tw.tween_property(overlay, "modulate:a", target_alpha, duration)
		tw.chain().tween_callback(func() -> void:
			if not is_instance_valid(btn) or not is_instance_valid(overlay):
				return
			if target_alpha <= 0.0:
				overlay.visible = false
			elif btn.has_focus():
				_start_focus_pulse(btn, overlay)
		)

	_tweens[btn.get_instance_id()] = tw


func _start_focus_pulse(btn: Control, overlay: Control) -> void:
	if not is_instance_valid(btn) or not btn.is_inside_tree() or not btn.has_focus():
		return
	_kill_pulse_tween(btn)
	var ptw := btn.create_tween().set_loops()
	ptw.set_trans(Tween.TRANS_SINE).set_ease(Tween.EASE_IN_OUT)
	ptw.tween_property(overlay, "modulate:a", PULSE_MIN_ALPHA, 0.9)
	ptw.tween_property(overlay, "modulate:a", FOCUS_RING_ALPHA, 0.9)
	_pulse_tweens[btn.get_instance_id()] = ptw


func _on_focus_entered(btn: Control) -> void:
	_apply_visual_state(btn)
	var am := get_node_or_null("/root/AudioManager")
	if am != null and am.has_method("play_sfx"):
		am.call("play_sfx", "tap")


func _on_focus_exited(btn: Control) -> void:
	_apply_visual_state(btn)


func _on_mouse_entered(btn: Control) -> void:
	btn.set_meta("_focus_fx_hovered", true)
	_apply_visual_state(btn)


func _on_mouse_exited(btn: Control) -> void:
	btn.set_meta("_focus_fx_hovered", false)
	_apply_visual_state(btn)


func _on_pressed(btn: Control) -> void:
	if not is_instance_valid(btn) or not btn.is_inside_tree():
		return
	btn.pivot_offset = btn.size * 0.5
	_kill_tween(btn)
	var target_scale := FOCUS_SCALE if btn.has_focus() else (HOVER_SCALE if _is_hovered(btn) else Vector2.ONE)
	var tw := btn.create_tween()
	tw.tween_property(btn, "scale", PRESS_SCALE, 0.055).set_trans(Tween.TRANS_QUAD).set_ease(Tween.EASE_OUT)
	tw.tween_property(btn, "scale", target_scale, 0.11).set_trans(Tween.TRANS_CUBIC).set_ease(Tween.EASE_OUT)
	_tweens[btn.get_instance_id()] = tw
