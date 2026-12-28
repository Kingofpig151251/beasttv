extends ColorRect

const Autoloads := preload("res://scenes/common/autoloads.gd")

signal start_requested

@onready var ready_mascot: TextureRect = $ReadyPanel/VBox/ReadyMascot
@onready var ready_team_label: Label = $ReadyPanel/VBox/ReadyTeamLabel
@onready var btn_ready_go: Button = $ReadyPanel/VBox/BtnReadyGo

var _triggered: bool = false
var _fade_tween: Tween = null


func _ready() -> void:
	var fx := Autoloads.focus_fx(self)
	if fx != null and fx.has_method("register_button"):
		fx.call("register_button", btn_ready_go)
	btn_ready_go.pressed.connect(func() -> void:
		if _triggered or not visible:
			return
		_triggered = true
		start_requested.emit()
	)


func _exit_tree() -> void:
	_fade_tween = Autoloads.kill_tween(_fade_tween)


func show_for_turn(team_title: String, mascot_tex: Texture2D) -> void:
	_triggered = false
	ready_team_label.text = team_title
	ready_mascot.texture = mascot_tex
	visible = true
	_fade_tween = Autoloads.kill_tween(_fade_tween)
	if DisplayServer.get_name() != "headless":
		modulate.a = 0.0
		_fade_tween = create_tween()
		_fade_tween.tween_property(self, "modulate:a", 1.0, 0.18).set_ease(Tween.EASE_OUT)
	else:
		modulate.a = 1.0
	focus_primary()


func focus_primary() -> void:
	btn_ready_go.call_deferred("grab_focus")
