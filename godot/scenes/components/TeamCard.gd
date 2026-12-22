extends Button

signal card_selected(slot_index: int)
signal swap_step_requested(slot_index: int, delta: int)

## FocusFX 聚焦時會把按鈕放大 1.032；選角時 Content 再放大 1.028，合計約 1.061 倍。
const SELECTED_CONTENT_SCALE := 1.028
const ARROW_REST_LEFT := 4.0
const ARROW_REST_RIGHT := 88.0
const ARROW_RIGHT_REST_LEFT := -88.0
const ARROW_RIGHT_REST_RIGHT := -4.0
const ARROW_PUSH := 4.0

@onready var content: Control = $Content
@onready var portrait: TextureRect = $Content/Portrait
@onready var empty_medallion: PanelContainer = $Content/EmptyMedallion
@onready var team_color_ring: Panel = $Content/TeamColorRing
@onready var team_color_bar: Panel = $Content/TeamColorBar
@onready var selected_ring: Panel = $Content/SelectedRing
@onready var check_badge: Panel = $Content/CheckBadge
@onready var swap_left_btn: Button = $SwapLeftBtn
@onready var swap_right_btn: Button = $SwapRightBtn

var _slot_index: int = 0
var _is_empty: bool = false
var _is_picking: bool = false
var _team_color: Color = Color("#FFD648")
var _arrow_tween: Tween = null
var _content_tween: Tween = null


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
	_bind_arrow_feedback(swap_left_btn, swap_left_btn.get_node("ArrowChip") as Panel)
	_bind_arrow_feedback(swap_right_btn, swap_right_btn.get_node("ArrowChip") as Panel)


func _sync_content_pivot() -> void:
	if content != null:
		content.pivot_offset = content.size * 0.5


func _bind_arrow_feedback(btn: Button, chip: Panel) -> void:
	if btn == null or chip == null:
		return
	btn.mouse_entered.connect(func() -> void:
		_style_arrow_chip(chip, true, false)
	)
	btn.mouse_exited.connect(func() -> void:
		_style_arrow_chip(chip, false, false)
	)
	btn.button_down.connect(func() -> void:
		_style_arrow_chip(chip, true, true)
	)
	btn.button_up.connect(func() -> void:
		_style_arrow_chip(chip, btn.is_hovered(), false)
	)


func _style_arrow_chip(chip: Panel, hovered: bool, pressed: bool) -> void:
	if not is_instance_valid(chip):
		return
	chip.pivot_offset = chip.size * 0.5
	if pressed:
		chip.scale = Vector2(0.93, 0.93)
		chip.modulate = Color(0.86, 0.86, 0.86, 1.0)
	elif hovered:
		chip.scale = Vector2(1.07, 1.07)
		chip.modulate = Color(1.18, 1.18, 1.18, 1.0)
	else:
		chip.scale = Vector2.ONE
		chip.modulate = Color.WHITE


func is_empty_slot() -> bool:
	return _is_empty


func is_picking() -> bool:
	return _is_picking


func get_team_color() -> Color:
	return _team_color


func set_picking(active: bool) -> void:
	_is_picking = active
	var show_pick := active and not _is_empty
	swap_left_btn.visible = show_pick
	swap_right_btn.visible = show_pick
	selected_ring.visible = show_pick
	check_badge.visible = show_pick
	if _arrow_tween != null and _arrow_tween.is_valid():
		_arrow_tween.kill()
		_arrow_tween = null
	if show_pick and is_inside_tree():
		swap_left_btn.offset_left = ARROW_REST_LEFT
		swap_left_btn.offset_right = ARROW_REST_RIGHT
		swap_right_btn.offset_left = ARROW_RIGHT_REST_LEFT
		swap_right_btn.offset_right = ARROW_RIGHT_REST_RIGHT
		_arrow_tween = create_tween().set_loops()
		_arrow_tween.set_parallel(true)
		_arrow_tween.tween_property(swap_left_btn, "offset_left", ARROW_REST_LEFT - ARROW_PUSH, 0.38).set_trans(Tween.TRANS_SINE)
		_arrow_tween.tween_property(swap_left_btn, "offset_right", ARROW_REST_RIGHT - ARROW_PUSH, 0.38).set_trans(Tween.TRANS_SINE)
		_arrow_tween.tween_property(swap_right_btn, "offset_left", ARROW_RIGHT_REST_LEFT + ARROW_PUSH, 0.38).set_trans(Tween.TRANS_SINE)
		_arrow_tween.tween_property(swap_right_btn, "offset_right", ARROW_RIGHT_REST_RIGHT + ARROW_PUSH, 0.38).set_trans(Tween.TRANS_SINE)
		_arrow_tween.chain().set_parallel(true)
		_arrow_tween.tween_property(swap_left_btn, "offset_left", ARROW_REST_LEFT, 0.38).set_trans(Tween.TRANS_SINE)
		_arrow_tween.tween_property(swap_left_btn, "offset_right", ARROW_REST_RIGHT, 0.38).set_trans(Tween.TRANS_SINE)
		_arrow_tween.tween_property(swap_right_btn, "offset_left", ARROW_RIGHT_REST_LEFT, 0.38).set_trans(Tween.TRANS_SINE)
		_arrow_tween.tween_property(swap_right_btn, "offset_right", ARROW_RIGHT_REST_RIGHT, 0.38).set_trans(Tween.TRANS_SINE)
	else:
		swap_left_btn.offset_left = ARROW_REST_LEFT
		swap_left_btn.offset_right = ARROW_REST_RIGHT
		swap_right_btn.offset_left = ARROW_RIGHT_REST_LEFT
		swap_right_btn.offset_right = ARROW_RIGHT_REST_RIGHT
	_apply_content_scale(show_pick)


func _apply_content_scale(selected: bool) -> void:
	if _content_tween != null and _content_tween.is_valid():
		_content_tween.kill()
		_content_tween = null
	_sync_content_pivot()
	var target := Vector2.ONE * (SELECTED_CONTENT_SCALE if selected else 1.0)
	if not is_inside_tree():
		content.scale = target
		return
	_content_tween = create_tween()
	_content_tween.set_trans(Tween.TRANS_CUBIC).set_ease(Tween.EASE_OUT)
	_content_tween.tween_property(content, "scale", target, 0.16)


func setup(team: Dictionary, slot_index: int, _total_count: int) -> void:
	_slot_index = slot_index
	_is_empty = false
	name = "TeamCard_%d" % slot_index

	portrait.visible = true
	empty_medallion.visible = false

	var tid: String = str(team.get("id", "lion"))
	var headshot_path := "res://assets/art/team/%s.webp" % tid
	if ResourceLoader.exists(headshot_path):
		portrait.texture = load(headshot_path)
	_apply_team_color(team)


func setup_empty(slot_index: int) -> void:
	_slot_index = slot_index
	_is_empty = true
	name = "TeamCard_Empty_%d" % slot_index

	portrait.visible = false
	empty_medallion.visible = true
	team_color_ring.visible = false
	team_color_bar.visible = false
	selected_ring.visible = false
	check_badge.visible = false


func _apply_team_color(team: Dictionary) -> void:
	var raw: Variant = team.get("color", Color("#FFD648"))
	var col: Color = raw if raw is Color else Color("#FFD648")
	col.a = 1.0
	_team_color = col

	var ring_style := team_color_ring.get_theme_stylebox("panel") as StyleBoxFlat
	if ring_style != null:
		var ring_dup := ring_style.duplicate() as StyleBoxFlat
		ring_dup.border_color = col.lightened(0.14)
		ring_dup.shadow_color = Color(0.02, 0.04, 0.12, 0.55)
		team_color_ring.add_theme_stylebox_override("panel", ring_dup)
	team_color_ring.visible = true

	var bar_style := team_color_bar.get_theme_stylebox("panel") as StyleBoxFlat
	if bar_style != null:
		var bar_dup := bar_style.duplicate() as StyleBoxFlat
		bar_dup.bg_color = col.lightened(0.06)
		bar_dup.border_color = Color(1.0, 1.0, 1.0, 0.92)
		bar_dup.shadow_color = Color(0.02, 0.04, 0.12, 0.5)
		team_color_bar.add_theme_stylebox_override("panel", bar_dup)
	team_color_bar.visible = true

	selected_ring.visible = false
	check_badge.visible = false
