extends Control

const Autoloads := preload("res://scenes/common/autoloads.gd")

const HOME_SCENE_PATH := "res://scenes/01_Home.tscn"
const PLAY_SCENE_PATH := "res://scenes/03_Play.tscn"
const SETTINGS_SCENE_PATH := "res://scenes/05_SettingsBackend.tscn"
const MAX_SLOTS := 4
const MIN_TEAMS := 2
const ROSTER_ORDER := ["lion", "panda", "shiba", "bunny"]

@onready var btn_web_back: Button = %BtnWebBack
@onready var btn_settings: Button = %BtnSettings
@onready var team_cards_row: Control = %TeamCardsRow
@onready var btn_start_game: Button = %BtnStartGame

var _card_buttons: Array[Button] = []
var _selected_ids: Array[String] = []
var _settings_overlay: Node = null
var _navigating: bool = false
var _opening_settings: bool = false


func _gs() -> Node:
	return Autoloads.game_state(self)


func _ffx() -> Node:
	return Autoloads.focus_fx(self)


func _am() -> Node:
	return Autoloads.audio(self)


func _ready() -> void:
	var ffx := _ffx()
	if ffx != null and ffx.has_method("register_button"):
		ffx.call("register_button", btn_settings)
		ffx.call("register_button", btn_start_game)

	btn_settings.pressed.connect(_on_settings_pressed)
	btn_start_game.pressed.connect(_on_start_game_pressed)
	if btn_web_back != null:
		btn_web_back.visible = OS.has_feature("web")
		btn_web_back.pressed.connect(_on_web_back_pressed)

	_bind_existing_team_cards()

	var gs := _gs()
	if gs != null and gs.has_signal("config_applied"):
		gs.connect("config_applied", _refresh_all)

	# 預設 4 隻動物全剪影，由用戶自由點選 2–4 隻上場
	_selected_ids.clear()
	_refresh_all()
	if not _card_buttons.is_empty():
		_card_buttons[0].grab_focus()
	elif btn_start_game != null:
		btn_start_game.grab_focus()


func _exit_tree() -> void:
	var gs := _gs()
	if gs != null and gs.has_signal("config_applied") and gs.is_connected("config_applied", _refresh_all):
		gs.disconnect("config_applied", _refresh_all)


func _bind_existing_team_cards() -> void:
	_card_buttons.clear()
	var ffx := _ffx()
	for slot in team_cards_row.get_children():
		if slot.get_child_count() == 0:
			continue
		var card := slot.get_child(0) as Button
		if card == null:
			continue
		if not card.is_connected("card_selected", _on_team_card_pressed):
			card.connect("card_selected", _on_team_card_pressed)
		if ffx != null and ffx.has_method("register_button"):
			ffx.call("register_button", card)
		_card_buttons.append(card)


func get_selected_team_ids() -> Array[String]:
	return _selected_ids.duplicate()


func _get_roster_teams() -> Array[Dictionary]:
	var gs := _gs()
	var result: Array[Dictionary] = []
	if gs == null:
		return result
	var raw_teams: Array = gs.get("teams")
	var by_id: Dictionary = {}
	for item in raw_teams:
		if item is Dictionary:
			var tid := str((item as Dictionary).get("id", ""))
			if not tid.is_empty():
				by_id[tid] = item
	for tid in ROSTER_ORDER:
		if by_id.has(tid):
			result.append(by_id[tid] as Dictionary)
	for item in raw_teams:
		if result.size() >= MAX_SLOTS:
			break
		if item is Dictionary:
			var tid := str((item as Dictionary).get("id", ""))
			if not (tid in ROSTER_ORDER):
				result.append(item as Dictionary)
	return result


func _refresh_all() -> void:
	_update_team_cards()
	_update_start_button_state()
	_wire_focus_neighbors()
	if is_inside_tree() and get_viewport().gui_get_focus_owner() == null:
		if not _card_buttons.is_empty():
			_card_buttons[0].grab_focus()
		elif btn_start_game != null and not btn_start_game.disabled:
			btn_start_game.grab_focus()


func _update_team_cards() -> void:
	if _card_buttons.is_empty():
		_bind_existing_team_cards()
	var roster := _get_roster_teams()
	for i in range(mini(_card_buttons.size(), roster.size())):
		var card := _card_buttons[i]
		var team_dict: Dictionary = roster[i]
		var tid := str(team_dict.get("id", ""))
		if tid in _selected_ids:
			card.call("setup", team_dict, i, MAX_SLOTS)
		else:
			card.call("setup_empty", i, team_dict)


func _update_start_button_state() -> void:
	if btn_start_game == null:
		return
	var can_start := _selected_ids.size() >= MIN_TEAMS
	btn_start_game.disabled = not can_start
	btn_start_game.modulate = Color.WHITE if can_start else Color(0.56, 0.60, 0.70, 0.62)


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


func _sync_selection_to_game_state() -> void:
	var gs := _gs()
	if gs == null or _selected_ids.size() < MIN_TEAMS:
		return
	var roster := _get_roster_teams()
	var selected_teams: Array[Dictionary] = []
	var benched_teams: Array[Dictionary] = []
	for team_dict in roster:
		var tid := str(team_dict.get("id", ""))
		if tid in _selected_ids:
			selected_teams.append(team_dict)
		else:
			benched_teams.append(team_dict)

	var reordered: Array[Dictionary] = []
	for t in selected_teams:
		reordered.append(t)
	for t in benched_teams:
		reordered.append(t)
	for i in range(reordered.size()):
		reordered[i]["order"] = i

	gs.set("teams", reordered)
	var new_count := clampi(selected_teams.size(), MIN_TEAMS, MAX_SLOTS)
	if gs.has_method("set_active_team_count"):
		gs.call("set_active_team_count", new_count)
	else:
		gs.set("active_team_count", new_count)
	if gs.has_method("sync_team_names_to_config"):
		gs.call("sync_team_names_to_config")


func _on_team_card_pressed(idx: int) -> void:
	var roster := _get_roster_teams()
	if idx < 0 or idx >= roster.size():
		return
	var tid := str(roster[idx].get("id", ""))
	if tid.is_empty():
		return

	if tid in _selected_ids:
		_selected_ids.erase(tid)
	else:
		_selected_ids.append(tid)

	if _selected_ids.size() >= MIN_TEAMS:
		_sync_selection_to_game_state()

	Autoloads.play_sfx(self, "tap")
	_refresh_all()
	if idx < _card_buttons.size():
		_card_buttons[idx].grab_focus()


func _on_settings_pressed() -> void:
	if _opening_settings or (_settings_overlay != null and is_instance_valid(_settings_overlay)):
		return
	var packed: PackedScene = load(SETTINGS_SCENE_PATH)
	if packed == null:
		return
	_opening_settings = true
	var curtain := Autoloads.get_node_safe(self, "SceneCurtain")
	if curtain != null and DisplayServer.get_name() != "headless" and curtain.has_method("drop_and_hold"):
		await curtain.call("drop_and_hold", 0.28, true)
	if not is_inside_tree():
		_opening_settings = false
		return
	_settings_overlay = packed.instantiate()
	add_child(_settings_overlay)
	_settings_overlay.tree_exited.connect(_on_settings_closed)
	_opening_settings = false
	if curtain != null and DisplayServer.get_name() != "headless" and curtain.has_method("lift"):
		await get_tree().process_frame
		curtain.call("lift", 0.34)


func _on_settings_closed() -> void:
	_settings_overlay = null
	_refresh_all()
	if is_inside_tree() and btn_settings != null:
		btn_settings.grab_focus()


func _on_start_game_pressed() -> void:
	if _navigating:
		return
	if _selected_ids.size() < MIN_TEAMS:
		Autoloads.play_sfx(self, "foul")
		return
	_navigating = true
	_sync_selection_to_game_state()
	var gs := _gs()
	if gs != null and gs.has_method("start_new_game"):
		gs.call("start_new_game")
	Autoloads.change_scene(self, PLAY_SCENE_PATH)


func _on_web_back_pressed() -> void:
	if _navigating:
		return
	_navigating = true
	Autoloads.play_sfx(self, "tap")
	Autoloads.change_scene(self, HOME_SCENE_PATH)


func _unhandled_input(event: InputEvent) -> void:
	if _settings_overlay != null and is_instance_valid(_settings_overlay):
		return
	if event.is_action_pressed("ui_cancel"):
		if _navigating:
			return
		_navigating = true
		get_viewport().set_input_as_handled()
		Autoloads.change_scene(self, HOME_SCENE_PATH)


func _add_web_back_button() -> void:
	if btn_web_back != null:
		btn_web_back.visible = true
