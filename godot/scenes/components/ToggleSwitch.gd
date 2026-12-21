extends Button

const KNOB_X_OFF := 7.0
const KNOB_X_ON := 81.0
const LABEL_X_OFF := 62.0
const LABEL_X_ON := 14.0
const COLOR_TEXT_OFF := Color(0.70, 0.80, 0.95, 0.92)

@onready var state_label: Label = $StateLabel
@onready var toggle_knob: Panel = $ToggleKnob

var _slide_tween: Tween


func _ready() -> void:
	_apply_visuals(button_pressed, false)
	toggled.connect(_on_toggled)


func set_checked_no_signal(is_on: bool) -> void:
	set_pressed_no_signal(is_on)
	if is_node_ready():
		_apply_visuals(is_on, false)


func _on_toggled(is_on: bool) -> void:
	_apply_visuals(is_on, true)


func _apply_visuals(is_on: bool, animate: bool) -> void:
	if _slide_tween != null and _slide_tween.is_valid():
		_slide_tween.kill()
		_slide_tween = null

	var target_x := KNOB_X_ON if is_on else KNOB_X_OFF
	if animate and is_inside_tree():
		_slide_tween = create_tween()
		_slide_tween.tween_property(toggle_knob, "position:x", target_x, 0.16).set_trans(Tween.TRANS_CUBIC).set_ease(Tween.EASE_OUT)
	else:
		toggle_knob.position.x = target_x

	state_label.text = "開" if is_on else "關"
	state_label.position.x = LABEL_X_ON if is_on else LABEL_X_OFF
	state_label.add_theme_color_override("font_color", Color.WHITE if is_on else COLOR_TEXT_OFF)
