extends ColorRect

const Autoloads := preload("res://scenes/common/autoloads.gd")

signal next_turn_requested

@onready var settle_mascot: TextureRect = $SettlePanel/VBox/SettleMascot
@onready var settle_stats_label: Label = $SettlePanel/VBox/SettleStatsLabel
@onready var btn_next_turn: Button = $SettlePanel/VBox/BtnNextTurn

var _triggered: bool = false
var _fade_tween: Tween = null


func _ready() -> void:
	var fx := Autoloads.focus_fx(self)
	if fx != null and fx.has_method("register_button"):
		fx.call("register_button", btn_next_turn)
	btn_next_turn.pressed.connect(func() -> void:
		if _triggered or not visible:
			return
		_triggered = true
		next_turn_requested.emit()
	)


func _exit_tree() -> void:
	_fade_tween = Autoloads.kill_tween(_fade_tween)


func show_summary(mascot_tex: Texture2D, stats_text: String, next_button_text: String) -> void:
	_triggered = false
	settle_mascot.texture = mascot_tex
	settle_stats_label.text = stats_text
	btn_next_turn.text = next_button_text
	visible = true
	_fade_tween = Autoloads.kill_tween(_fade_tween)
	if DisplayServer.get_name() != "headless":
		modulate.a = 0.0
		_fade_tween = create_tween()
		_fade_tween.tween_property(self, "modulate:a", 1.0, 0.18).set_ease(Tween.EASE_OUT)
	else:
		modulate.a = 1.0
	btn_next_turn.call_deferred("grab_focus")
