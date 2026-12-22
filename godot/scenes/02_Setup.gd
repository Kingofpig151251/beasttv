extends Control

const HOME_SCENE_PATH := "res://scenes/01_Home.tscn"
const PLAY_SCENE_PATH := "res://scenes/03_Play.tscn"
const SETTINGS_SCENE_PATH := "res://scenes/05_SettingsBackend.tscn"
const TEAM_CARD_SCENE := preload("res://scenes/components/TeamCard.tscn")
const MAX_SLOTS := 4
const MIN_TEAMS := 2

@onready var btn_settings: Button = %BtnSettings
@onready var team_cards_row: HBoxContainer = %TeamCardsRow
@onready var btn_start_game: Button = %BtnStartGame

var _card_buttons: Array[Button] = []
var _settings_overlay: Node = null
var _picking_slot: int = -1
var _pick_steps_from_entry: int = 0


func _gs() -> Node:
	return get_node_or_null("/root/GameState")


func _ffx() -> Node:
	return get_node_or_null("/root/FocusFX")


func _am() -> Node:
	return get_node_or_null("/root/AudioManager")


func _ready() -> void:
	var ffx := _ffx()
	if ffx != null and ffx.has_method("register_button"):
		ffx.call("register_button", btn_settings)
		ffx.call("register_button", btn_start_game)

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
	_rebuild_team_cards()
	_wire_focus_neighbors()
	_update_picking_visuals()
	if is_inside_tree() and get_viewport().gui_get_focus_owner() == null and btn_start_game != null:
		btn_start_game.grab_focus()


func _rebuild_team_cards() -> void:
	for child in team_cards_row.get_children():
		team_cards_row.remove_child(child)
		child.queue_free()
	_card_buttons.clear()

	var gs := _gs()
	if gs == null:
		return
	var teams: Array = gs.get("teams")
	var count: int = clampi(int(gs.get("active_team_count")), MIN_TEAMS, mini(MAX_SLOTS, teams.size()))
	var ffx := _ffx()

	for i in range(MAX_SLOTS):
		var card := TEAM_CARD_SCENE.instantiate() as Button
		team_cards_row.add_child(card)
		if i < count and i < teams.size():
			card.call("setup", teams[i], i, MAX_SLOTS)
		else:
			card.call("setup_empty", i)
		card.connect("card_selected", _on_team_card_pressed)
		card.connect("rename_requested", _on_rename_team_pressed)
		card.connect("swap_step_requested", _on_swap_step_requested)
		var slot_idx := i
		card.gui_input.connect(func(ev: InputEvent) -> void:
			_on_card_gui_input(slot_idx, ev)
		)
		if ffx != null and ffx.has_method("register_button"):
			ffx.call("register_button", card)
		_card_buttons.append(card)


func _wire_focus_neighbors() -> void:
	if _card_buttons.is_empty():
		return
	var first_card := _card_buttons[0]
	var last_card := _card_buttons[_card_buttons.size() - 1]

	btn_settings.focus_neighbor_left = NodePath("")
	btn_settings.focus_neighbor_bottom = btn_settings.get_path_to(last_card)

	for i in range(_card_buttons.size()):
		var card := _card_buttons[i]
		if i > 0:
			card.focus_neighbor_left = card.get_path_to(_card_buttons[i - 1])
		if i < _card_buttons.size() - 1:
			card.focus_neighbor_right = card.get_path_to(_card_buttons[i + 1])
		card.focus_neighbor_top = card.get_path_to(btn_settings)
		card.focus_neighbor_bottom = card.get_path_to(btn_start_game)

	btn_start_game.focus_neighbor_top = btn_start_game.get_path_to(first_card)


func _update_picking_visuals() -> void:
	for i in range(_card_buttons.size()):
		var card := _card_buttons[i]
		if card.has_method("set_picking"):
			card.call("set_picking", i == _picking_slot)


func _exit_picking_mode() -> void:
	if _picking_slot < 0:
		return
	_picking_slot = -1
	_pick_steps_from_entry = 0
	_update_picking_visuals()


func _on_card_gui_input(idx: int, event: InputEvent) -> void:
	if _picking_slot != idx:
		return
	if event.is_action_pressed("ui_left"):
		get_viewport().set_input_as_handled()
		_step_slot_character(idx, -1)
	elif event.is_action_pressed("ui_right"):
		get_viewport().set_input_as_handled()
		_step_slot_character(idx, 1)
	elif event.is_action_pressed("ui_up") or event.is_action_pressed("ui_down") or event.is_action_pressed("ui_cancel"):
		get_viewport().set_input_as_handled()
		_exit_picking_mode()


func _on_team_card_pressed(idx: int) -> void:
	var gs := _gs()
	if gs == null:
		return
	var teams: Array = gs.get("teams")
	var count: int = clampi(int(gs.get("active_team_count")), MIN_TEAMS, mini(MAX_SLOTS, teams.size()))
	var am := _am()

	# 若正在撥選該席，再按「確定」即鎖定角色並退出撥選狀態
	if _picking_slot == idx:
		if am != null and am.has_method("play_sfx"):
			am.call("play_sfx", "tap")
		_exit_picking_mode()
		return

	# 點擊灰色 ? 空位：即刻拉開鐵閘 +1 隊並進入該席撥選狀態（◀ ▶ 亮起）
	if idx >= count:
		if count < mini(MAX_SLOTS, teams.size()):
			var new_slot := count
			gs.set("active_team_count", count + 1)
			_picking_slot = new_slot
			_pick_steps_from_entry = 0
			if am != null and am.has_method("play_sfx"):
				am.call("play_sfx", "tap")
			_refresh_all()
			if new_slot < _card_buttons.size():
				_card_buttons[new_slot].grab_focus()
		return

	# 點擊已啟用隊伍卡：進入該席撥選狀態（◀ ▶ 亮起，左右撥換動物；3P/4P 向左撥可落鐵閘退席）
	_picking_slot = idx
	_pick_steps_from_entry = 0
	if am != null and am.has_method("play_sfx"):
		am.call("play_sfx", "tap")
	_update_picking_visuals()
	if idx < _card_buttons.size():
		_card_buttons[idx].grab_focus()


func _on_swap_step_requested(idx: int, delta: int) -> void:
	_step_slot_character(idx, delta)


func _step_slot_character(idx: int, delta: int) -> void:
	var gs := _gs()
	if gs == null:
		return
	var teams: Array = gs.get("teams")
	var count: int = clampi(int(gs.get("active_team_count")), MIN_TEAMS, mini(MAX_SLOTS, teams.size()))
	var am := _am()

	# 若正喺已落閘空席（3P/4P 撥到空席）再按 ◀ 或 ▶，即刻拉返開並派一隻後備動物
	if idx >= count:
		if count < mini(MAX_SLOTS, teams.size()):
			var new_slot := count
			gs.set("active_team_count", count + 1)
			_picking_slot = new_slot
			_pick_steps_from_entry = 0
			if am != null and am.has_method("play_sfx"):
				am.call("play_sfx", "tap")
			_refresh_all()
			if new_slot < _card_buttons.size():
				_card_buttons[new_slot].grab_focus()
		return

	# 3P / 4P：剛進入撥選按 ◀（或撥完後備動物一圈）即落鐵閘退回空席，無需移除按鈕
	var bench_size: int = maxi(0, teams.size() - count)
	if idx >= MIN_TEAMS and count > MIN_TEAMS:
		var trigger_empty := (delta < 0 and _pick_steps_from_entry == 0) or (delta > 0 and _pick_steps_from_entry >= bench_size)
		if trigger_empty:
			var removed_team: Dictionary = teams[idx]
			for s in range(idx, teams.size() - 1):
				teams[s] = teams[s + 1]
			teams[teams.size() - 1] = removed_team
			gs.set("active_team_count", count - 1)
			var focus_slot := count - 1
			_picking_slot = focus_slot
			_pick_steps_from_entry = 0
			if am != null and am.has_method("play_sfx"):
				am.call("play_sfx", "tap")
			_refresh_all()
			if focus_slot < _card_buttons.size():
				_card_buttons[focus_slot].grab_focus()
			return

	# 與後備池（teams[count..7]）雙向 FIFO 輪換動物
	if idx < 0 or count >= teams.size():
		return
	if delta >= 0:
		var current_team: Dictionary = teams[idx]
		var next_team: Dictionary = teams[count]
		for b in range(count, teams.size() - 1):
			teams[b] = teams[b + 1]
		teams[teams.size() - 1] = current_team
		teams[idx] = next_team
		_pick_steps_from_entry += 1
	else:
		var current_team_rev: Dictionary = teams[idx]
		var prev_team: Dictionary = teams[teams.size() - 1]
		for b in range(teams.size() - 1, count, -1):
			teams[b] = teams[b - 1]
		teams[count] = current_team_rev
		teams[idx] = prev_team
		_pick_steps_from_entry = maxi(0, _pick_steps_from_entry - 1)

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
	_exit_picking_mode()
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
	_exit_picking_mode()
	var gs := _gs()
	if gs != null and gs.has_method("start_new_game"):
		gs.call("start_new_game")
	get_tree().change_scene_to_file(PLAY_SCENE_PATH)


func _unhandled_input(event: InputEvent) -> void:
	if _settings_overlay != null and is_instance_valid(_settings_overlay):
		return
	if event.is_action_pressed("ui_cancel"):
		get_viewport().set_input_as_handled()
		if _picking_slot >= 0:
			_exit_picking_mode()
			return
		get_tree().change_scene_to_file(HOME_SCENE_PATH)


func _add_web_back_button() -> void:
	var top_bar := get_node_or_null("SafeMargin/MainVBox/TopBar") as Control
	if top_bar == null or top_bar.get_node_or_null("BtnWebBack") != null:
		return
	var back_btn := Button.new()
	back_btn.name = "BtnWebBack"
	back_btn.focus_mode = Control.FOCUS_NONE
	back_btn.custom_minimum_size = Vector2(76, 76)
	back_btn.set_anchors_preset(Control.PRESET_CENTER_LEFT)
	back_btn.offset_left = 0.0
	back_btn.offset_right = 76.0
	back_btn.offset_top = -38.0
	back_btn.offset_bottom = 38.0
	back_btn.mouse_default_cursor_shape = Control.CURSOR_POINTING_HAND
	back_btn.text = "←"
	back_btn.add_theme_font_size_override("font_size", 34)
	back_btn.add_theme_color_override("font_color", Color.WHITE)
	if ResourceLoader.exists("res://theme/styleboxes/btn_orb_glass.tres"):
		var orb_sb := load("res://theme/styleboxes/btn_orb_glass.tres") as StyleBox
		back_btn.add_theme_stylebox_override("normal", orb_sb)
		back_btn.add_theme_stylebox_override("hover", orb_sb)
		back_btn.add_theme_stylebox_override("pressed", orb_sb)
	back_btn.pressed.connect(func() -> void:
		var am := _am()
		if am != null and am.has_method("play_sfx"):
			am.call("play_sfx", "tap")
		get_tree().change_scene_to_file(HOME_SCENE_PATH)
	)
	top_bar.add_child(back_btn)
	top_bar.move_child(back_btn, 0)
