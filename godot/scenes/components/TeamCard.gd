extends Button

signal card_selected(slot_index: int)
signal rename_requested(slot_index: int)
signal swap_step_requested(slot_index: int, delta: int)

const CHICK_INK := Color("#3A1F00")
const EMPTY_TEXT_COLOR := Color(0.84, 0.9, 0.98, 0.95)
const POD_SHADER := preload("res://shaders/team_pod_tint.gdshader")

@onready var pod_backdrop: ColorRect = $PodBackdrop
@onready var portrait: TextureRect = $Portrait
@onready var pod_frame_active: TextureRect = $PodFrameActive
@onready var pod_frame_empty: TextureRect = $PodFrameEmpty
@onready var slot_tag_label: Label = $SlotTagLabel
@onready var name_btn: Button = $TeamName
@onready var swap_left_btn: Button = $SwapLeftBtn
@onready var swap_right_btn: Button = $SwapRightBtn

var _slot_index: int = 0
var _is_empty: bool = false
var _is_picking: bool = false
var _pod_mat: ShaderMaterial = null
var _arrow_tween: Tween = null


func _ready() -> void:
	_pod_mat = ShaderMaterial.new()
	_pod_mat.shader = POD_SHADER
	pod_frame_active.material = _pod_mat

	pressed.connect(func() -> void:
		card_selected.emit(_slot_index)
	)
	name_btn.pressed.connect(func() -> void:
		if not _is_empty and not _is_picking:
			rename_requested.emit(_slot_index)
	)
	swap_left_btn.pressed.connect(func() -> void:
		swap_step_requested.emit(_slot_index, -1)
	)
	swap_right_btn.pressed.connect(func() -> void:
		swap_step_requested.emit(_slot_index, 1)
	)
	focus_entered.connect(_update_focus_visual)
	focus_exited.connect(_update_focus_visual)


func is_empty_slot() -> bool:
	return _is_empty


func set_picking(active: bool) -> void:
	_is_picking = active
	swap_left_btn.visible = active
	swap_right_btn.visible = active
	_update_focus_visual()
	if _arrow_tween != null and _arrow_tween.is_valid():
		_arrow_tween.kill()
		_arrow_tween = null
	if active and is_inside_tree():
		_arrow_tween = create_tween().set_loops()
		_arrow_tween.set_parallel(true)
		_arrow_tween.tween_property(swap_left_btn, "offset_left", -28.0, 0.38).set_trans(Tween.TRANS_SINE)
		_arrow_tween.tween_property(swap_right_btn, "offset_right", 28.0, 0.38).set_trans(Tween.TRANS_SINE)
		_arrow_tween.chain().set_parallel(true)
		_arrow_tween.tween_property(swap_left_btn, "offset_left", -22.0, 0.38).set_trans(Tween.TRANS_SINE)
		_arrow_tween.tween_property(swap_right_btn, "offset_right", 22.0, 0.38).set_trans(Tween.TRANS_SINE)
	else:
		swap_left_btn.offset_left = -22.0
		swap_right_btn.offset_right = 22.0


func _update_focus_visual() -> void:
	if _pod_mat != null:
		var boost := 1.0 if _is_picking else (0.45 if has_focus() else 0.0)
		_pod_mat.set_shader_parameter("focus_boost", boost)


func setup(team: Dictionary, slot_index: int, _total_count: int) -> void:
	_slot_index = slot_index
	_is_empty = false
	name = "TeamCard_%d" % slot_index

	slot_tag_label.text = "%dP" % (slot_index + 1)
	slot_tag_label.add_theme_color_override("font_color", Color(1, 1, 1, 0.98))

	pod_backdrop.visible = true
	portrait.visible = true
	pod_frame_active.visible = true
	pod_frame_empty.visible = false

	# 用 Shader 將銀白街機艙母版實時染成對應隊色並保留高光
	var base_col: Color = team.get("color", Color("#34C759"))
	var dark_col: Color = base_col.darkened(0.68)
	var hi_col: Color = base_col.lightened(0.64)
	pod_backdrop.color = Color(dark_col.r, dark_col.g, dark_col.b, 0.66)
	if _pod_mat != null:
		_pod_mat.set_shader_parameter("dark_color", dark_col)
		_pod_mat.set_shader_parameter("main_color", base_col)
		_pod_mat.set_shader_parameter("highlight_color", hi_col)

	var tid: String = str(team.get("id", "frog"))
	var idle_path := "res://assets/art/team/%s-idle.webp" % tid
	var fallback_path := "res://assets/art/team/%s.webp" % tid
	if ResourceLoader.exists(idle_path):
		portrait.texture = load(idle_path)
	elif ResourceLoader.exists(fallback_path):
		portrait.texture = load(fallback_path)

	name_btn.anchor_top = 0.70
	name_btn.anchor_bottom = 0.81
	name_btn.disabled = false
	name_btn.mouse_filter = Control.MOUSE_FILTER_STOP
	name_btn.text = str(team.get("name", "隊伍 %d" % (slot_index + 1)))
	name_btn.add_theme_font_size_override("font_size", 30)

	var ink: Color = team.get("ink_color", Color.WHITE)
	if tid == "chick":
		ink = CHICK_INK
	name_btn.add_theme_color_override("font_color", ink)
	name_btn.add_theme_color_override("font_hover_color", ink.lightened(0.2))
	name_btn.add_theme_color_override("font_pressed_color", ink.darkened(0.1))
	if tid != "chick":
		name_btn.add_theme_color_override("font_outline_color", Color(0.05, 0.1, 0.25, 0.85))
		name_btn.add_theme_constant_override("outline_size", 4)
	else:
		name_btn.add_theme_constant_override("outline_size", 0)
	_update_focus_visual()


func setup_empty(slot_index: int) -> void:
	_slot_index = slot_index
	_is_empty = true
	name = "TeamCard_Empty_%d" % slot_index

	slot_tag_label.text = "%dP" % (slot_index + 1)
	slot_tag_label.add_theme_color_override("font_color", Color(0.75, 0.8, 0.88, 0.88))

	pod_backdrop.visible = false
	portrait.visible = false
	pod_frame_active.visible = false
	pod_frame_empty.visible = true

	name_btn.anchor_top = 0.685
	name_btn.anchor_bottom = 0.795
	name_btn.disabled = true
	name_btn.mouse_filter = Control.MOUSE_FILTER_IGNORE
	name_btn.text = "＋ 加入隊伍"
	name_btn.add_theme_font_size_override("font_size", 24)
	name_btn.add_theme_color_override("font_color", EMPTY_TEXT_COLOR)
	name_btn.add_theme_color_override("font_disabled_color", EMPTY_TEXT_COLOR)
	name_btn.add_theme_color_override("font_outline_color", Color(0.04, 0.08, 0.16, 0.8))
	name_btn.add_theme_constant_override("outline_size", 3)
	_update_focus_visual()
