extends Control

const Autoloads := preload("res://scenes/common/autoloads.gd")
const UiAnim := preload("res://scenes/common/ui_anim.gd")

const PLAY_SCENE_PATH := "res://scenes/03_Play.tscn"
const HOME_SCENE_PATH := "res://scenes/01_Home.tscn"

@onready var stage_dim: ColorRect = $StageDim
@onready var champion_subtitle: Label = $SafeMargin/MainVBox/TopBanner/ChampionSubtitle

@onready var slot_1st: VBoxContainer = $SafeMargin/MainVBox/PodiumStage/Slot1st
@onready var trophy_icon: TextureRect = $SafeMargin/MainVBox/PodiumStage/Slot1st/TrophyIcon
@onready var mascot_1st: TextureRect = $SafeMargin/MainVBox/PodiumStage/Slot1st/Mascot1st
@onready var name_1st: Label = $SafeMargin/MainVBox/PodiumStage/Slot1st/Name1st
@onready var score_1st: Label = $SafeMargin/MainVBox/PodiumStage/Slot1st/Score1st

@onready var slot_2nd: VBoxContainer = $SafeMargin/MainVBox/PodiumStage/Slot2nd
@onready var mascot_2nd: TextureRect = $SafeMargin/MainVBox/PodiumStage/Slot2nd/Mascot2nd
@onready var name_2nd: Label = $SafeMargin/MainVBox/PodiumStage/Slot2nd/Name2nd
@onready var score_2nd: Label = $SafeMargin/MainVBox/PodiumStage/Slot2nd/Score2nd

@onready var slot_3rd: VBoxContainer = $SafeMargin/MainVBox/PodiumStage/Slot3rd
@onready var mascot_3rd: TextureRect = $SafeMargin/MainVBox/PodiumStage/Slot3rd/Mascot3rd
@onready var name_3rd: Label = $SafeMargin/MainVBox/PodiumStage/Slot3rd/Name3rd
@onready var score_3rd: Label = $SafeMargin/MainVBox/PodiumStage/Slot3rd/Score3rd

@onready var bottom_buttons: HBoxContainer = $SafeMargin/MainVBox/BottomButtons
@onready var btn_play_again: Button = $SafeMargin/MainVBox/BottomButtons/BtnPlayAgain
@onready var btn_home: Button = $SafeMargin/MainVBox/BottomButtons/BtnHome

var _ceremony_done: bool = false
var _timeline_tween: Tween
var _sub_tweens: Array[Tween] = []
var _has_3rd: bool = false
var _navigating: bool = false
var _ceremony_done_ms: int = -10000


func _gs() -> Node:
	return Autoloads.game_state(self)


func _am() -> Node:
	return Autoloads.audio(self)


func _fx() -> Node:
	return Autoloads.focus_fx(self)


func _ready() -> void:
	var fx := _fx()
	if fx != null:
		fx.call("register_button", btn_play_again)
		fx.call("register_button", btn_home)

	btn_play_again.focus_neighbor_right = btn_play_again.get_path_to(btn_home)
	btn_home.focus_neighbor_left = btn_home.get_path_to(btn_play_again)

	btn_play_again.pressed.connect(_on_play_again)
	btn_home.pressed.connect(_on_home)

	_populate_podium()
	_start_5_act_timeline()


func _exit_tree() -> void:
	_kill_ceremony_tweens()


func _kill_ceremony_tweens() -> void:
	_timeline_tween = Autoloads.kill_tween(_timeline_tween)
	for tw in _sub_tweens:
		Autoloads.kill_tween(tw)
	_sub_tweens.clear()


func _track_tween(tw: Tween) -> void:
	if tw != null:
		_sub_tweens.append(tw)


func _populate_podium() -> void:
	var gs := _gs()
	var ranked: Array = gs.call("get_ranked_teams") if gs != null else []
	if ranked.size() >= 1:
		_apply_slot(ranked[0], mascot_1st, name_1st, score_1st)
		var champs: Array[String] = []
		for t in ranked:
			if int(t.get("rank", 99)) == 1:
				champs.append(str(t.get("name", "")))
		champion_subtitle.text = " · ".join(champs)
	if ranked.size() >= 2:
		slot_2nd.visible = true
		_apply_slot(ranked[1], mascot_2nd, name_2nd, score_2nd)
	else:
		slot_2nd.visible = false

	if ranked.size() >= 3:
		_has_3rd = true
		slot_3rd.visible = true
		_apply_slot(ranked[2], mascot_3rd, name_3rd, score_3rd)
	else:
		_has_3rd = false
		slot_3rd.visible = false


func _apply_slot(team: Dictionary, mascot: TextureRect, lbl_name: Label, lbl_score: Label) -> void:
	var tid := str(team.get("id", "lion"))
	var tname := str(team.get("name", ""))
	var tscore := int(team.get("score", 0))
	var trank := int(team.get("rank", 1))
	mascot.texture = Autoloads.load_team_tex(tid, "correct")
	lbl_name.text = "#%d %s" % [trank, tname]
	lbl_score.text = "%d 分" % tscore
	var ink: Color = Color.WHITE
	if lbl_name.label_settings != null:
		var name_ls := lbl_name.label_settings.duplicate() as LabelSettings
		name_ls.font_color = ink
		lbl_name.label_settings = name_ls
	else:
		lbl_name.add_theme_color_override("font_color", ink)
	if lbl_score.label_settings != null:
		var score_ls := lbl_score.label_settings.duplicate() as LabelSettings
		score_ls.font_color = ink
		lbl_score.label_settings = score_ls
	else:
		lbl_score.add_theme_color_override("font_color", ink)


func _start_5_act_timeline() -> void:
	_ceremony_done = false
	stage_dim.modulate.a = 1.0
	slot_1st.modulate.a = 0.0
	slot_2nd.modulate.a = 0.0
	slot_3rd.modulate.a = 0.0
	bottom_buttons.modulate.a = 0.0
	var am := _am()
	if am != null:
		am.call("start_drums")

	_timeline_tween = create_tween()
	# Act 1 (0.0s): Dark stage spotlight + drums
	_timeline_tween.tween_interval(0.6)

	# Act 2 (0.6s): 3rd place rises
	_timeline_tween.tween_callback(func() -> void:
		if _has_3rd:
			Autoloads.play_sfx(self, "tap")
			_track_tween(UiAnim.fade(self, slot_3rd, 1.0))
	)
	_timeline_tween.tween_interval(0.8)

	# Act 3 (1.4s): 2nd place rises
	_timeline_tween.tween_callback(func() -> void:
		if slot_2nd.visible:
			Autoloads.play_sfx(self, "tap")
			_track_tween(UiAnim.fade(self, slot_2nd, 1.0))
	)
	_timeline_tween.tween_interval(0.9)

	# Act 4 (2.3s): Drums stop, snare + champion fanfare, 1st place & trophy reveal
	_timeline_tween.tween_callback(func() -> void:
		var am4 := _am()
		if am4 != null:
			am4.call("stop_drums")
			am4.call("play_sfx", "snare")
			am4.call("play_bgm", "champion")
		_track_tween(UiAnim.fade(self, stage_dim, 0.0))
		_track_tween(UiAnim.fade(self, slot_1st, 1.0))
		_track_tween(UiAnim.pop_spring(self, trophy_icon, UiAnim.POP_IN_SCALE, UiAnim.POP_IN_DUR))
	)
	_timeline_tween.tween_interval(0.9)

	# Act 5 (3.2s): Show bottom buttons & focus BtnPlayAgain
	_timeline_tween.tween_callback(_finish_ceremony)


func _finish_ceremony() -> void:
	if _ceremony_done:
		return
	_ceremony_done = true
	_kill_ceremony_tweens()
	var am := _am()
	if am != null:
		am.call("stop_drums")
		am.call("play_bgm", "champion")
	stage_dim.modulate.a = 0.0
	slot_1st.modulate.a = 1.0
	if slot_2nd.visible:
		slot_2nd.modulate.a = 1.0
	if _has_3rd:
		slot_3rd.modulate.a = 1.0
	trophy_icon.scale = Vector2.ONE
	bottom_buttons.modulate.a = 1.0
	_ceremony_done_ms = Time.get_ticks_msec()
	btn_play_again.grab_focus()


func _unhandled_input(event: InputEvent) -> void:
	if not _ceremony_done and (
		event.is_action_pressed("ui_accept")
		or (event is InputEventMouseButton and event.pressed and event.button_index == MOUSE_BUTTON_LEFT)
	):
		get_viewport().set_input_as_handled()
		_finish_ceremony()
	elif _ceremony_done and event.is_action_pressed("ui_cancel"):
		get_viewport().set_input_as_handled()
		_on_home()


func _on_play_again() -> void:
	if _navigating or Time.get_ticks_msec() - _ceremony_done_ms < 350:
		return
	_navigating = true
	var am := _am()
	if am != null:
		am.call("stop_drums")
		am.call("stop_bgm")
	var gs := _gs()
	if gs != null:
		gs.call("start_new_game")
	Autoloads.change_scene(self, PLAY_SCENE_PATH)


func _on_home() -> void:
	if _navigating or Time.get_ticks_msec() - _ceremony_done_ms < 350:
		return
	_navigating = true
	var am := _am()
	if am != null:
		am.call("stop_drums")
		am.call("stop_bgm")
	Autoloads.change_scene(self, HOME_SCENE_PATH)
