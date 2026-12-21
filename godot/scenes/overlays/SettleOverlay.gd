extends ColorRect

signal next_turn_requested

@onready var settle_mascot: TextureRect = $SettlePanel/VBox/SettleMascot
@onready var settle_stats_label: Label = $SettlePanel/VBox/SettleStatsLabel
@onready var btn_next_turn: Button = $SettlePanel/VBox/BtnNextTurn


func _ready() -> void:
	var fx := get_node_or_null("/root/FocusFX")
	if fx != null and fx.has_method("register_button"):
		fx.call("register_button", btn_next_turn)
	btn_next_turn.pressed.connect(func() -> void:
		next_turn_requested.emit()
	)


func show_summary(mascot_tex: Texture2D, stats_text: String, next_button_text: String) -> void:
	settle_mascot.texture = mascot_tex
	settle_stats_label.text = stats_text
	btn_next_turn.text = next_button_text
	visible = true
	btn_next_turn.call_deferred("grab_focus")
