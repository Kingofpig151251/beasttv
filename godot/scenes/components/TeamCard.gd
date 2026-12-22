extends Button

signal card_selected(slot_index: int)
signal swap_step_requested(slot_index: int, delta: int)

@onready var portrait: TextureRect = $Portrait
@onready var empty_medallion: PanelContainer = $EmptyMedallion
@onready var swap_left_btn: Button = $SwapLeftBtn
@onready var swap_right_btn: Button = $SwapRightBtn

var _slot_index: int = 0
var _is_empty: bool = false
var _is_picking: bool = false
var _arrow_tween: Tween = null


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


func is_empty_slot() -> bool:
	return _is_empty


func set_picking(active: bool) -> void:
	_is_picking = active
	swap_left_btn.visible = active
	swap_right_btn.visible = active
	if _arrow_tween != null and _arrow_tween.is_valid():
		_arrow_tween.kill()
		_arrow_tween = null
	if active and is_inside_tree():
		_arrow_tween = create_tween().set_loops()
		_arrow_tween.set_parallel(true)
		_arrow_tween.tween_property(swap_left_btn, "offset_left", -30.0, 0.38).set_trans(Tween.TRANS_SINE)
		_arrow_tween.tween_property(swap_right_btn, "offset_right", 30.0, 0.38).set_trans(Tween.TRANS_SINE)
		_arrow_tween.chain().set_parallel(true)
		_arrow_tween.tween_property(swap_left_btn, "offset_left", -24.0, 0.38).set_trans(Tween.TRANS_SINE)
		_arrow_tween.tween_property(swap_right_btn, "offset_right", 24.0, 0.38).set_trans(Tween.TRANS_SINE)
	else:
		swap_left_btn.offset_left = -24.0
		swap_right_btn.offset_right = 24.0


func setup(team: Dictionary, slot_index: int, _total_count: int) -> void:
	_slot_index = slot_index
	_is_empty = false
	name = "TeamCard_%d" % slot_index

	portrait.visible = true
	empty_medallion.visible = false

	var tid: String = str(team.get("id", "frog"))
	var headshot_path := "res://assets/art/team/%s.webp" % tid
	if ResourceLoader.exists(headshot_path):
		portrait.texture = load(headshot_path)


func setup_empty(slot_index: int) -> void:
	_slot_index = slot_index
	_is_empty = true
	name = "TeamCard_Empty_%d" % slot_index

	portrait.visible = false
	empty_medallion.visible = true
