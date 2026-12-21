extends ColorRect

signal start_requested

@onready var ready_mascot: TextureRect = $ReadyPanel/VBox/ReadyMascot
@onready var ready_team_label: Label = $ReadyPanel/VBox/ReadyTeamLabel
@onready var btn_ready_go: Button = $ReadyPanel/VBox/BtnReadyGo


func _ready() -> void:
	var fx := get_node_or_null("/root/FocusFX")
	if fx != null and fx.has_method("register_button"):
		fx.call("register_button", btn_ready_go)
	btn_ready_go.pressed.connect(func() -> void:
		start_requested.emit()
	)


func show_for_turn(team_title: String, mascot_tex: Texture2D) -> void:
	ready_team_label.text = team_title
	ready_mascot.texture = mascot_tex
	visible = true
	focus_primary()


func focus_primary() -> void:
	btn_ready_go.call_deferred("grab_focus")
