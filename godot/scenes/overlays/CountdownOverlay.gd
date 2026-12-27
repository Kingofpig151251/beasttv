extends ColorRect

const Autoloads := preload("res://scenes/common/autoloads.gd")
const UiAnim := preload("res://scenes/common/ui_anim.gd")

signal countdown_finished

@onready var countdown_label: Label = $CountdownLabel

var _countdown_tween: Tween = null
var _pop_tween: Tween = null


func _exit_tree() -> void:
	_countdown_tween = Autoloads.kill_tween(_countdown_tween)
	_pop_tween = Autoloads.kill_tween(_pop_tween)


func play_countdown() -> void:
	_countdown_tween = Autoloads.kill_tween(_countdown_tween)
	_pop_tween = Autoloads.kill_tween(_pop_tween)
	visible = true
	Autoloads.play_sfx(self, "countdown")

	var steps := ["3", "2", "1", "GO!"]
	_countdown_tween = create_tween()
	for i in range(steps.size()):
		var step_text: String = steps[i]
		_countdown_tween.tween_callback(func() -> void:
			countdown_label.text = step_text
			_pop_tween = UiAnim.pop_spring(
				self,
				countdown_label,
				UiAnim.POP_STRONG_SCALE,
				UiAnim.POP_STRONG_DUR,
				_pop_tween
			)
		)
		_countdown_tween.tween_interval(0.75 if i < 3 else 0.45)
	_countdown_tween.tween_callback(func() -> void:
		visible = false
		countdown_finished.emit()
	)
