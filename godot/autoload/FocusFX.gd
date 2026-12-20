extends Node

const FOCUS_RING_STYLE_PATH := "res://theme/styleboxes/btn_focus_ring.tres"
const FOCUS_RING_TEX_PATH := "res://assets/art/ui/btn-focus-ring.png"

var _focus_ring_style: StyleBox
var _focus_ring_tex: Texture2D
var _tweens: Dictionary = {}


func _ready() -> void:
	if ResourceLoader.exists(FOCUS_RING_STYLE_PATH):
		_focus_ring_style = load(FOCUS_RING_STYLE_PATH)
	if ResourceLoader.exists(FOCUS_RING_TEX_PATH):
		_focus_ring_tex = load(FOCUS_RING_TEX_PATH)


func register_button(btn: Control) -> void:
	if btn == null or btn.get_meta("_focus_fx_registered", false):
		return
	btn.set_meta("_focus_fx_registered", true)
	btn.focus_mode = Control.FOCUS_ALL

	var overlay := _create_focus_overlay(btn)
	btn.set_meta("_focus_fx_overlay", overlay)

	btn.resized.connect(func() -> void:
		btn.pivot_offset = btn.size * 0.5
	)
	btn.pivot_offset = btn.size * 0.5

	btn.focus_entered.connect(func() -> void:
		_on_focus_entered(btn)
	)
	btn.focus_exited.connect(func() -> void:
		_on_focus_exited(btn)
	)

	if btn is BaseButton:
		(btn as BaseButton).pressed.connect(func() -> void:
			_on_pressed(btn)
		)


func _create_focus_overlay(btn: Control) -> Control:
	var overlay: Control
	if _focus_ring_style != null:
		var panel := Panel.new()
		panel.add_theme_stylebox_override("panel", _focus_ring_style)
		overlay = panel
	else:
		var np := NinePatchRect.new()
		np.texture = _focus_ring_tex
		np.patch_margin_left = 52
		np.patch_margin_right = 52
		np.patch_margin_top = 36
		np.patch_margin_bottom = 36
		overlay = np

	overlay.name = "FocusRingOverlay"
	overlay.mouse_filter = Control.MOUSE_FILTER_IGNORE
	overlay.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	overlay.offset_left = -6.0
	overlay.offset_top = -6.0
	overlay.offset_right = 6.0
	overlay.offset_bottom = 6.0
	overlay.z_index = 10
	overlay.visible = false
	btn.add_child(overlay)
	return overlay


func _kill_tween(btn: Control) -> void:
	var id := btn.get_instance_id()
	if _tweens.has(id):
		var tw: Tween = _tweens[id]
		if tw != null and tw.is_valid():
			tw.kill()
		_tweens.erase(id)


func _on_focus_entered(btn: Control) -> void:
	btn.pivot_offset = btn.size * 0.5
	var overlay: Control = btn.get_meta("_focus_fx_overlay", null)
	if overlay != null:
		overlay.visible = true

	_kill_tween(btn)
	var tw := btn.create_tween()
	tw.set_trans(Tween.TRANS_BACK).set_ease(Tween.EASE_OUT)
	tw.tween_property(btn, "scale", Vector2(1.05, 1.05), 0.12)
	_tweens[btn.get_instance_id()] = tw

	var am := get_node_or_null("/root/AudioManager")
	if am != null and am.has_method("play_sfx"):
		am.call("play_sfx", "tap")


func _on_focus_exited(btn: Control) -> void:
	var overlay: Control = btn.get_meta("_focus_fx_overlay", null)
	if overlay != null:
		overlay.visible = false

	_kill_tween(btn)
	var tw := btn.create_tween()
	tw.set_trans(Tween.TRANS_QUAD).set_ease(Tween.EASE_OUT)
	tw.tween_property(btn, "scale", Vector2.ONE, 0.10)
	_tweens[btn.get_instance_id()] = tw


func _on_pressed(btn: Control) -> void:
	btn.pivot_offset = btn.size * 0.5
	_kill_tween(btn)
	var target_scale := Vector2(1.05, 1.05) if btn.has_focus() else Vector2.ONE
	var tw := btn.create_tween()
	tw.tween_property(btn, "scale", Vector2(0.92, 0.92), 0.06).set_trans(Tween.TRANS_QUAD).set_ease(Tween.EASE_OUT)
	tw.tween_property(btn, "scale", target_scale, 0.10).set_trans(Tween.TRANS_BACK).set_ease(Tween.EASE_OUT)
	_tweens[btn.get_instance_id()] = tw
