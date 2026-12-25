extends Button

const Autoloads := preload("res://scenes/common/autoloads.gd")

signal card_selected(slot_index: int)
signal swap_step_requested(slot_index: int, delta: int)

@onready var content: Control = $Content
@onready var portrait: TextureRect = $Content/Portrait
@onready var empty_medallion: PanelContainer = $Content/EmptyMedallion
@onready var team_color_ring: Panel = $Content/TeamColorRing
@onready var selected_ring: Panel = $Content/SelectedRing
@onready var check_badge: Panel = $Content/CheckBadge
@onready var swap_left_btn: Button = $SwapLeftBtn
@onready var swap_right_btn: Button = $SwapRightBtn

var _slot_index: int = 0
var _is_empty: bool = false
var _team_color: Color = Color("#FFD648")


func _ready() -> void:
	pressed.connect(func() -> void:
		card_selected.emit(_slot_index)
	)
	swap_left_btn.pressed.connect(func() -> void:
		swap_step_requested.emit(_slot_index, -1)
	)
	swap_right_btn.pressed.connect(func() -> void:
		swap_step_requested.emit(_slot_index, 1)
	)
	content.resized.connect(_sync_content_pivot)
	_sync_content_pivot()


func _sync_content_pivot() -> void:
	if content != null:
		content.pivot_offset = content.size * 0.5


func is_empty_slot() -> bool:
	return _is_empty


func get_team_color() -> Color:
	return _team_color


func setup(team: Dictionary, slot_index: int, _total_count: int) -> void:
	_slot_index = slot_index
	_is_empty = false
	name = "TeamCard_%d" % slot_index

	portrait.visible = true
	portrait.modulate = Color.WHITE
	empty_medallion.visible = false
	_hide_legacy_chrome()

	var tid: String = str(team.get("id", "lion"))
	var tex := Autoloads.load_team_tex(tid, "portrait")
	if tex != null:
		portrait.texture = tex
	var raw: Variant = team.get("color", Color("#FFD648"))
	var col: Color = raw if raw is Color else Color("#FFD648")
	col.a = 1.0
	_team_color = col


func setup_empty(slot_index: int, team: Dictionary = {}) -> void:
	_slot_index = slot_index
	_is_empty = true
	name = "TeamCard_Empty_%d" % slot_index

	var tid: String = str(team.get("id", ""))
	var tex := Autoloads.load_team_tex(tid, "portrait")
	if tex != null:
		portrait.texture = tex
		portrait.visible = true
		portrait.modulate = Color(0.0, 0.0, 0.0, 0.88)
		empty_medallion.visible = false
	else:
		portrait.visible = false
		empty_medallion.visible = true
	_hide_legacy_chrome()


func _hide_legacy_chrome() -> void:
	team_color_ring.visible = false
	selected_ring.visible = false
	check_badge.visible = false
	swap_left_btn.visible = false
	swap_right_btn.visible = false
