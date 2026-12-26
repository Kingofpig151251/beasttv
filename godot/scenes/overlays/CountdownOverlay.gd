extends ColorRect

const Autoloads := preload("res://scenes/common/autoloads.gd")

signal countdown_finished

@onready var countdown_label: Label = $CountdownLabel

var _countdown_tween: Tween = null


func _exit_tree() -> void:
	_countdown_tween = Autoloads.kill_tween(_countdown_tween)


func play_countdown() -> void:
	_countdown_tween = Autoloads.kill_tween(_countdown_tween)
	visible = true
	var am := Autoloads.audio(self)
	if am != null and am.has_method("play_sfx"):
		am.call("play_sfx", "countdown")

	var steps := ["3", "2", "1", "GO!"]
	_countdown_tween = create_tween()
	for i in range(steps.size()):
		var step_text: String = steps[i]
		_countdown_tween.tween_callback(func() -> void:
			countdown_label.text = step_text
			countdown_label.pivot_offset = countdown_label.size * 0.5
			countdown_label.scale = Vector2(1.4, 1.4)
			var pop := create_tween()
			pop.tween_property(countdown_label, "scale", Vector2.ONE, 0.25).set_trans(Tween.TRANS_BACK).set_ease(Tween.EASE_OUT)
		)
		_countdown_tween.tween_interval(0.75 if i < 3 else 0.45)
	_countdown_tween.tween_callback(func() -> void:
		visible = false
		countdown_finished.emit()
	)
