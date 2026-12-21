extends Button

signal card_selected(slot_index: int)
signal rename_requested(slot_index: int)

const CHICK_INK := Color("#3A1F00")

@onready var portrait: TextureRect = $VBox/Portrait
@onready var name_btn: Button = $VBox/NameRow/TeamName

var _slot_index: int = 0


func _ready() -> void:
	pressed.connect(func() -> void:
		card_selected.emit(_slot_index)
	)
	name_btn.pressed.connect(func() -> void:
		rename_requested.emit(_slot_index)
	)


func setup(team: Dictionary, slot_index: int, total_count: int) -> void:
	_slot_index = slot_index
	name = "TeamCard_%d" % slot_index

	var style_path: String = str(team.get("card_texture", "res://theme/styleboxes/card_team_green.tres"))
	if ResourceLoader.exists(style_path):
		var sb: StyleBox = load(style_path)
		add_theme_stylebox_override("normal", sb)
		add_theme_stylebox_override("hover", sb)
		add_theme_stylebox_override("pressed", sb)

	var tid: String = str(team.get("id", "frog"))
	var portrait_path := "res://assets/art/team/%s.webp" % tid
	if ResourceLoader.exists(portrait_path):
		portrait.texture = load(portrait_path)

	name_btn.text = str(team.get("name", "隊伍 %d" % (slot_index + 1)))
	name_btn.add_theme_font_size_override("font_size", 28 if total_count <= 6 else 24)

	var ink: Color = team.get("ink_color", Color.WHITE)
	if tid == "chick":
		ink = CHICK_INK
	name_btn.add_theme_color_override("font_color", ink)
	name_btn.add_theme_color_override("font_hover_color", ink.lightened(0.2))
	name_btn.add_theme_color_override("font_pressed_color", ink.darkened(0.1))
	if tid != "chick":
		name_btn.add_theme_color_override("font_outline_color", Color(0.05, 0.1, 0.25, 0.7))
		name_btn.add_theme_constant_override("outline_size", 3)
	else:
		name_btn.add_theme_constant_override("outline_size", 0)
