extends Button

var _pop_tween: Tween


func _ready() -> void:
	pivot_offset = custom_minimum_size * 0.5
	toggled.connect(_on_toggled)


func set_checked_no_signal(is_on: bool) -> void:
	set_pressed_no_signal(is_on)


func _on_toggled(_is_on: bool) -> void:
	if not is_inside_tree():
		return
	pivot_offset = size * 0.5
	if _pop_tween != null and _pop_tween.is_valid():
		_pop_tween.kill()
	_pop_tween = create_tween()
	_pop_tween.tween_property(self, "scale", Vector2(1.06, 1.06), 0.08).set_trans(Tween.TRANS_QUAD).set_ease(Tween.EASE_OUT)
	_pop_tween.tween_property(self, "scale", Vector2.ONE, 0.10).set_trans(Tween.TRANS_QUAD).set_ease(Tween.EASE_IN_OUT)
