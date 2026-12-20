extends Control

const HOME_SCENE_PATH := "res://scenes/01_Home.tscn"
const PLAY_SCENE_PATH := "res://scenes/03_Play.tscn"
const SETTINGS_SCENE_PATH := "res://scenes/05_SettingsBackend.tscn"

const CHICK_INK := Color("#3A1F00")

@onready var team_count_stepper: Button = %TeamCountStepper
@onready var btn_settings: Button = %BtnSettings
@onready var team_cards_row: HBoxContainer = %TeamCardsRow
@onready var pill_time_label: Label = %PillTimeLabel
@onready var pill_rounds_label: Label = %PillRoundsLabel
@onready var pill_skips_label: Label = %PillSkipsLabel
@onready var pill_foul_label: Label = %PillFoulLabel
@onready var btn_start_game: Button = %BtnStartGame

var _card_buttons: Array[Button] = []
var _settings_overlay: Node = null


func _gs() -> Node:
	return get_node_or_null("/root/GameState")


func _ffx() -> Node:
	return get_node_or_null("/root/FocusFX")


func _am() -> Node:
	return get_node_or_null("/root/AudioManager")


func _ready() -> void:
	var ffx := _ffx()
	if ffx != null and ffx.has_method("register_button"):
		ffx.call("register_button", team_count_stepper)
		ffx.call("register_button", btn_settings)
		ffx.call("register_button", btn_start_game)

	team_count_stepper.gui_input.connect(_on_stepper_gui_input)
	btn_settings.pressed.connect(_on_settings_pressed)
	btn_start_game.pressed.connect(_on_start_game_pressed)

	var gs := _gs()
	if gs != null and gs.has_signal("config_applied"):
		gs.connect("config_applied", _refresh_all)

	if OS.has_feature("web"):
		_add_web_back_button()
	_refresh_all()
	btn_start_game.grab_focus()


func _refresh_all() -> void:
	_refresh_stepper()
	_rebuild_team_cards()
	_refresh_rule_pills()
	_wire_focus_neighbors()
	if is_inside_tree() and get_viewport().gui_get_focus_owner() == null and btn_start_game != null:
		btn_start_game.grab_focus()


func _refresh_stepper() -> void:
	var gs := _gs()
	var count: int = int(gs.get("active_team_count")) if gs != null else 4
	team_count_stepper.text = "<  %d 隊  >" % count


func _rebuild_team_cards() -> void:
	for child in team_cards_row.get_children():
		team_cards_row.remove_child(child)
		child.queue_free()
	_card_buttons.clear()

	var gs := _gs()
	if gs == null:
		return
	var teams: Array = gs.get("teams")
	var count: int = clampi(int(gs.get("active_team_count")), 2, mini(8, teams.size()))
	var ffx := _ffx()
	for i in range(count):
		var team: Dictionary = teams[i]
		var card := _create_team_card(team, i, count)
		team_cards_row.add_child(card)
		if ffx != null and ffx.has_method("register_button"):
			ffx.call("register_button", card)
		_card_buttons.append(card)


func _create_team_card(team: Dictionary, idx: int, total_count: int) -> Button:
	var btn := Button.new()
	btn.name = "TeamCard_%d" % idx
	btn.focus_mode = Control.FOCUS_ALL
	btn.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	btn.size_flags_vertical = Control.SIZE_EXPAND_FILL
	btn.custom_minimum_size = Vector2(160, 260)

	var style_path: String = str(team.get("card_texture", "res://theme/styleboxes/card_team_green.tres"))
	if ResourceLoader.exists(style_path):
		var sb: StyleBox = load(style_path)
		btn.add_theme_stylebox_override("normal", sb)
		btn.add_theme_stylebox_override("hover", sb)
		btn.add_theme_stylebox_override("pressed", sb)

	var vbox := VBoxContainer.new()
	vbox.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	vbox.offset_left = 14.0
	vbox.offset_top = 18.0
	vbox.offset_right = -14.0
	vbox.offset_bottom = -18.0
	vbox.mouse_filter = Control.MOUSE_FILTER_IGNORE
	vbox.alignment = BoxContainer.ALIGNMENT_CENTER
	vbox.add_theme_constant_override("separation", 10)
	btn.add_child(vbox)

	var tid: String = str(team.get("id", "frog"))
	var portrait := TextureRect.new()
	portrait.name = "Portrait"
	portrait.mouse_filter = Control.MOUSE_FILTER_IGNORE
	portrait.size_flags_vertical = Control.SIZE_EXPAND_FILL
	portrait.expand_mode = TextureRect.EXPAND_IGNORE_SIZE
	portrait.stretch_mode = TextureRect.STRETCH_KEEP_ASPECT_CENTERED
	var portrait_path := "res://assets/art/team/%s.webp" % tid
	if ResourceLoader.exists(portrait_path):
		portrait.texture = load(portrait_path)
	vbox.add_child(portrait)

	var name_row := HBoxContainer.new()
	name_row.name = "NameRow"
	name_row.alignment = BoxContainer.ALIGNMENT_CENTER
	name_row.mouse_filter = Control.MOUSE_FILTER_IGNORE
	name_row.add_theme_constant_override("separation", 4)

	var name_btn := Button.new()
	name_btn.name = "TeamName"
	name_btn.flat = true
	name_btn.focus_mode = Control.FOCUS_NONE
	name_btn.mouse_filter = Control.MOUSE_FILTER_STOP
	name_btn.mouse_default_cursor_shape = Control.CURSOR_POINTING_HAND
	name_btn.text = str(team.get("name", "隊伍 %d" % (idx + 1)))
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
	name_btn.pressed.connect(_on_rename_team_pressed.bind(idx))
	name_row.add_child(name_btn)
	vbox.add_child(name_row)

	btn.pressed.connect(_on_team_card_pressed.bind(idx))
	return btn


func _refresh_rule_pills() -> void:
	var gs := _gs()
	var r: Dictionary = gs.get("rules") if gs != null else {}
	var sec: int = int(r.get("round_seconds", 90))
	var rounds: int = int(r.get("rounds_per_team", 2))
	var skips: int = int(r.get("max_skips", 3))
	var foul: int = int(r.get("foul_penalty", -1))

	pill_time_label.text = "%ds" % sec
	pill_rounds_label.text = "%d回合/隊" % rounds
	if skips < 0:
		pill_skips_label.text = "∞"
	elif skips == 0:
		pill_skips_label.text = "×0"
	else:
		pill_skips_label.text = "×%d" % skips
	pill_foul_label.text = "−1" if foul < 0 else "0"


func _wire_focus_neighbors() -> void:
	if _card_buttons.is_empty():
		return
	var first_card := _card_buttons[0]
	var last_card := _card_buttons[_card_buttons.size() - 1]
	var mid_card := _card_buttons[_card_buttons.size() / 2]

	team_count_stepper.focus_neighbor_right = team_count_stepper.get_path_to(btn_settings)
	team_count_stepper.focus_neighbor_bottom = team_count_stepper.get_path_to(mid_card)
	btn_settings.focus_neighbor_left = btn_settings.get_path_to(team_count_stepper)
	btn_settings.focus_neighbor_bottom = btn_settings.get_path_to(last_card)

	for i in range(_card_buttons.size()):
		var card := _card_buttons[i]
		if i > 0:
			card.focus_neighbor_left = card.get_path_to(_card_buttons[i - 1])
		if i < _card_buttons.size() - 1:
			card.focus_neighbor_right = card.get_path_to(_card_buttons[i + 1])
		card.focus_neighbor_top = card.get_path_to(btn_settings if i == _card_buttons.size() - 1 else team_count_stepper)
		card.focus_neighbor_bottom = card.get_path_to(btn_start_game)

	btn_start_game.focus_neighbor_top = btn_start_game.get_path_to(first_card)


func _on_stepper_gui_input(event: InputEvent) -> void:
	var gs := _gs()
	if gs == null:
		return
	var count: int = int(gs.get("active_team_count"))
	var am := _am()
	if event.is_action_pressed("ui_left"):
		get_viewport().set_input_as_handled()
		if count > 2:
			gs.set("active_team_count", count - 1)
			if am != null and am.has_method("play_sfx"):
				am.call("play_sfx", "tap")
			_refresh_all()
	elif event.is_action_pressed("ui_right"):
		if count < 8:
			get_viewport().set_input_as_handled()
			gs.set("active_team_count", count + 1)
			if am != null and am.has_method("play_sfx"):
				am.call("play_sfx", "tap")
			_refresh_all()
	elif event is InputEventMouseButton and event.pressed and event.button_index == MOUSE_BUTTON_LEFT:
		var half_w: float = team_count_stepper.size.x * 0.5
		if event.position.x < half_w and count > 2:
			get_viewport().set_input_as_handled()
			gs.set("active_team_count", count - 1)
			if am != null and am.has_method("play_sfx"):
				am.call("play_sfx", "tap")
			_refresh_all()
		elif event.position.x >= half_w and count < 8:
			get_viewport().set_input_as_handled()
			gs.set("active_team_count", count + 1)
			if am != null and am.has_method("play_sfx"):
				am.call("play_sfx", "tap")
			_refresh_all()


func _on_team_card_pressed(idx: int) -> void:
	var gs := _gs()
	if gs == null:
		return
	var teams: Array = gs.get("teams")
	var count: int = clampi(int(gs.get("active_team_count")), 2, teams.size())
	if idx < 0 or idx >= count or count >= teams.size():
		return
	var current_team: Dictionary = teams[idx]
	var next_team: Dictionary = teams[count]
	for b in range(count, teams.size() - 1):
		teams[b] = teams[b + 1]
	teams[teams.size() - 1] = current_team
	teams[idx] = next_team
	var am := _am()
	if am != null and am.has_method("play_sfx"):
		am.call("play_sfx", "tap")
	_refresh_all()
	if idx < _card_buttons.size():
		_card_buttons[idx].grab_focus()


func _on_rename_team_pressed(idx: int) -> void:
	var gs := _gs()
	if gs == null:
		return
	var teams: Array = gs.get("teams")
	if idx < 0 or idx >= teams.size():
		return
	var current_name: String = str(teams[idx].get("name", "隊伍 %d" % (idx + 1)))
	var am := _am()
	if am != null and am.has_method("play_sfx"):
		am.call("play_sfx", "tap")

	var on_confirm := func(new_text: String) -> void:
		var gs_inner := _gs()
		if gs_inner != null and gs_inner.has_method("set_team_name"):
			gs_inner.call("set_team_name", idx, new_text)
		_refresh_all()

	var web_overlay := get_node_or_null("/root/WebInputOverlay")
	if web_overlay != null and web_overlay.has_method("open_text_input"):
		var opened: bool = bool(web_overlay.call(
			"open_text_input",
			"修改隊伍名稱",
			current_name,
			"請輸入隊名",
			on_confirm
		))
		if opened:
			return

	_open_fallback_rename_dialog(current_name, on_confirm)


func _open_fallback_rename_dialog(initial_text: String, on_confirm: Callable) -> void:
	var dialog := AcceptDialog.new()
	dialog.title = "修改隊伍名稱"
	dialog.ok_button_text = "確認"
	var line := LineEdit.new()
	line.text = initial_text
	line.placeholder_text = "請輸入隊名"
	line.custom_minimum_size = Vector2(360, 44)
	line.max_length = 20
	dialog.add_child(line)
	dialog.confirmed.connect(func() -> void:
		on_confirm.call(line.text)
		dialog.queue_free()
	)
	dialog.canceled.connect(func() -> void:
		dialog.queue_free()
	)
	line.text_submitted.connect(func(submitted: String) -> void:
		on_confirm.call(submitted)
		dialog.hide()
		dialog.queue_free()
	)
	add_child(dialog)
	dialog.popup_centered()
	line.grab_focus()
	line.select_all()


func _on_settings_pressed() -> void:
	if _settings_overlay != null and is_instance_valid(_settings_overlay):
		return
	var packed: PackedScene = load(SETTINGS_SCENE_PATH)
	if packed == null:
		return
	_settings_overlay = packed.instantiate()
	add_child(_settings_overlay)
	_settings_overlay.tree_exited.connect(_on_settings_closed)


func _on_settings_closed() -> void:
	_settings_overlay = null
	_refresh_all()
	if is_inside_tree() and btn_settings != null:
		btn_settings.grab_focus()


func _on_start_game_pressed() -> void:
	var gs := _gs()
	if gs != null and gs.has_method("start_new_game"):
		gs.call("start_new_game")
	get_tree().change_scene_to_file(PLAY_SCENE_PATH)


func _unhandled_input(event: InputEvent) -> void:
	if _settings_overlay != null and is_instance_valid(_settings_overlay):
		return
	if event.is_action_pressed("ui_cancel"):
		get_viewport().set_input_as_handled()
		get_tree().change_scene_to_file(HOME_SCENE_PATH)


func _add_web_back_button() -> void:
	var top_bar := get_node_or_null("SafeMargin/MainVBox/TopBar") as HBoxContainer
	if top_bar == null or top_bar.get_node_or_null("BtnWebBack") != null:
		return
	var back_btn := Button.new()
	back_btn.name = "BtnWebBack"
	back_btn.flat = true
	back_btn.focus_mode = Control.FOCUS_NONE
	back_btn.custom_minimum_size = Vector2(72, 72)
	back_btn.size_flags_vertical = Control.SIZE_SHRINK_CENTER
	back_btn.mouse_default_cursor_shape = Control.CURSOR_POINTING_HAND
	back_btn.text = "←"
	back_btn.add_theme_font_size_override("font_size", 34)
	back_btn.add_theme_color_override("font_color", Color.WHITE)
	if ResourceLoader.exists("res://assets/art/ui/btn-orb-glass.png"):
		var orb := TextureRect.new()
		orb.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
		orb.mouse_filter = Control.MOUSE_FILTER_IGNORE
		orb.show_behind_parent = true
		orb.texture = load("res://assets/art/ui/btn-orb-glass.png")
		orb.expand_mode = TextureRect.EXPAND_IGNORE_SIZE
		orb.stretch_mode = TextureRect.STRETCH_KEEP_ASPECT_CENTERED
		back_btn.add_child(orb)
	back_btn.pressed.connect(func() -> void:
		var am := _am()
		if am != null and am.has_method("play_sfx"):
			am.call("play_sfx", "tap")
		get_tree().change_scene_to_file(HOME_SCENE_PATH)
	)
	top_bar.add_child(back_btn)
	top_bar.move_child(back_btn, 0)
