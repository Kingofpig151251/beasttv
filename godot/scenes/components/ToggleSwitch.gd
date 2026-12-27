extends Button

const Autoloads := preload("res://scenes/common/autoloads.gd")
const UiAnim := preload("res://scenes/common/ui_anim.gd")

var _pop_tween: Tween


func _ready() -> void:
	pivot_offset = custom_minimum_size * 0.5
	toggled.connect(_on_toggled)


func _exit_tree() -> void:
	_pop_tween = Autoloads.kill_tween(_pop_tween)


func set_checked_no_signal(is_on: bool) -> void:
	set_pressed_no_signal(is_on)


func _on_toggled(_is_on: bool) -> void:
	_pop_tween = UiAnim.tap_bounce(self, _pop_tween)
