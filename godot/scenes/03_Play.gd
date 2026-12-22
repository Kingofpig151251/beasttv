extends Control

enum Phase { READY, COUNTDOWN, PLAYING, SETTLE }

const PAUSE_SCENE_PATH := "res://scenes/06_Pause.tscn"
const RESULT_SCENE_PATH := "res://scenes/04_Result.tscn"

@onready var team_portrait: TextureRect = get_node_or_null("SafeMargin/MainVBox/TopHud/TeamRoundPill/HBox/TeamPortrait") as TextureRect
@onready var team_round_label: Label = $SafeMargin/MainVBox/TopHud/TeamRoundPill/HBox/TeamRoundLabel
@onready var btn_undo: Button = $SafeMargin/MainVBox/TopHud/BtnUndo
@onready var timer_ring: Control = $SafeMargin/MainVBox/TopHud/TimerRing

@onready var mascot_sprite: TextureRect = $SafeMargin/MainVBox/CenterStage/MascotArea/MascotSprite
@onready var floating_penalty: Label = $SafeMargin/MainVBox/CenterStage/MascotArea/FloatingPenalty
@onready var word_card: PanelContainer = $SafeMargin/MainVBox/CenterStage/WordCardWrap/WordCard
@onready var word_label: Label = $SafeMargin/MainVBox/CenterStage/WordCardWrap/WordCard/WordLabel

@onready var btn_foul: Button = $SafeMargin/MainVBox/BottomActionDock/BtnFoul
@onready var btn_correct: Button = $SafeMargin/MainVBox/BottomActionDock/BtnCorrect
@onready var btn_skip: Button = $SafeMargin/MainVBox/BottomActionDock/SkipWrap/BtnSkip
@onready var skip_badge: PanelContainer = $SafeMargin/MainVBox/BottomActionDock/SkipWrap/SkipBadge
@onready var skip_badge_label: Label = $SafeMargin/MainVBox/BottomActionDock/SkipWrap/SkipBadge/SkipBadgeLabel

@onready var ready_overlay: ColorRect = $ReadyOverlay
@onready var countdown_overlay: ColorRect = $CountdownOverlay
@onready var settle_overlay: ColorRect = $SettleOverlay

var _phase: Phase = Phase.READY
var _time_left: float = 90.0
var _mascot_timer: SceneTreeTimer
var _word_card_tween: Tween
var _pause_instance: Node = null


func _get_autoload(autoload_name: String) -> Node:
	if is_inside_tree():
		var n := get_node_or_null("/root/" + autoload_name)
		if n != null:
			return n
	var ml := Engine.get_main_loop()
	if ml is SceneTree:
		return (ml as SceneTree).root.get_node_or_null(autoload_name)
	return null


func _gs() -> Node:
	return _get_autoload("GameState")


func _am() -> Node:
	return _get_autoload("AudioManager")


func _fx() -> Node:
	return _get_autoload("FocusFX")


func _ready() -> void:
	_register_buttons()

	btn_correct.pressed.connect(_on_correct)
	btn_foul.pressed.connect(_on_foul)
	btn_skip.pressed.connect(_on_skip)
	btn_undo.pressed.connect(_on_undo)
	timer_ring.connect("second_ticked", _on_timer_second_ticked)
	ready_overlay.connect("start_requested", _start_countdown)
	countdown_overlay.connect("countdown_finished", _enter_playing)
	settle_overlay.connect("next_turn_requested", _on_next_turn)

	var gs := _gs()
	if gs != null and str(gs.get("current_word")).is_empty():
		gs.call("start_round")

	if OS.has_feature("web"):
		_add_web_pause_button()
	_enter_ready()
	_refresh_ui()


func _register_buttons() -> void:
	var fx := _fx()
	if fx == null:
		return
	fx.call("register_button", btn_correct)
	btn_foul.focus_mode = Control.FOCUS_NONE
	btn_skip.focus_mode = Control.FOCUS_NONE
	btn_undo.focus_mode = Control.FOCUS_NONE


func _enter_ready() -> void:
	_phase = Phase.READY
	var gs := _gs()
	var rules: Dictionary = gs.get("rules") if gs != null else {}
	_time_left = float(int(rules.get("round_seconds", 90)))
	timer_ring.call("reset", _time_left)

	var team: Dictionary = gs.call("get_current_team") if gs != null else {}
	var tid := str(team.get("id", "frog"))
	var tname := str(team.get("name", "青蛙隊"))
	var cur_round := int(gs.get("current_round")) if gs != null else 1
	var total_rounds := int(rules.get("rounds_per_team", 2))
	var team_title := "%s · 第 %d/%d 回合" % [tname, cur_round, total_rounds]

	countdown_overlay.visible = false
	settle_overlay.visible = false
	ready_overlay.call("show_for_turn", team_title, _load_team_tex(tid, "idle"))


func _start_countdown() -> void:
	if _phase != Phase.READY:
		return
	_phase = Phase.COUNTDOWN
	ready_overlay.visible = false
	countdown_overlay.call("play_countdown")


func _enter_playing() -> void:
	_phase = Phase.PLAYING
	countdown_overlay.visible = false
	ready_overlay.visible = false
	settle_overlay.visible = false
	var gs := _gs()
	if gs != null:
		gs.call("start_round")
	var rules: Dictionary = gs.get("rules") if gs != null else {}
	_time_left = float(int(rules.get("round_seconds", 90)))
	timer_ring.call("reset", _time_left)
	_refresh_ui()
	btn_correct.grab_focus()


func _process(delta: float) -> void:
	if _phase != Phase.PLAYING or _pause_instance != null:
		return
	_time_left = maxf(0.0, _time_left - delta)
	timer_ring.call("set_time", _time_left)
	if _time_left <= 0.0:
		_on_time_up()


func _on_timer_second_ticked(whole: int) -> void:
	if whole <= 10 and whole > 0:
		var am := _am()
		if am != null:
			am.call("play_sfx", "tick")
			am.call("play_sfx", "heart", -2.0)


func _input(event: InputEvent) -> void:
	if _pause_instance != null:
		return
	if _phase == Phase.PLAYING:
		if event.is_action_pressed("ui_left"):
			get_viewport().set_input_as_handled()
			_on_foul()
		elif event.is_action_pressed("ui_accept"):
			get_viewport().set_input_as_handled()
			_on_correct()
		elif event.is_action_pressed("ui_right"):
			get_viewport().set_input_as_handled()
			_on_skip()
		elif event.is_action_pressed("ui_up"):
			get_viewport().set_input_as_handled()
			_on_undo()
		elif event.is_action_pressed("ui_cancel"):
			get_viewport().set_input_as_handled()
			_open_pause()
	elif _phase == Phase.READY and event.is_action_pressed("ui_cancel"):
		get_viewport().set_input_as_handled()
		_open_pause()


func _refresh_ui() -> void:
	var gs := _gs()
	var team: Dictionary = gs.call("get_current_team") if gs != null else {}
	var rules: Dictionary = gs.get("rules") if gs != null else {}
	var tid := str(team.get("id", "frog"))
	var tname := str(team.get("name", "青蛙隊"))
	var cur_round := int(gs.get("current_round")) if gs != null else 1
	var total_rounds := int(rules.get("rounds_per_team", 2))

	var portrait := team_portrait if team_portrait != null else get_node_or_null("SafeMargin/MainVBox/TopHud/TeamRoundPill/HBox/TeamPortrait") as TextureRect
	var round_lbl := team_round_label if team_round_label != null else get_node_or_null("SafeMargin/MainVBox/TopHud/TeamRoundPill/HBox/TeamRoundLabel") as Label
	var mascot := mascot_sprite if mascot_sprite != null else get_node_or_null("SafeMargin/MainVBox/CenterStage/MascotArea/MascotSprite") as TextureRect
	var undo_btn := btn_undo if btn_undo != null else get_node_or_null("SafeMargin/MainVBox/TopHud/BtnUndo") as Button

	if portrait != null:
		portrait.texture = _load_team_tex(tid, "portrait")
	if round_lbl != null:
		round_lbl.text = "%s · 第 %d/%d 回合" % [tname, cur_round, total_rounds]


	if mascot != null and mascot.texture == null:
		mascot.texture = _load_team_tex(tid, "idle")

	var cur_word := str(gs.get("current_word")) if gs != null else ""
	_update_word_label(cur_word)
	_update_skip_badge()
	var can_u := bool(gs.call("can_undo")) if gs != null else false
	if undo_btn != null:
		undo_btn.disabled = not can_u
		undo_btn.modulate = Color.WHITE if can_u else Color(0.6, 0.6, 0.6, 0.65)


func _update_word_label(word: String) -> void:
	var wl := word_label if word_label != null else get_node_or_null("SafeMargin/MainVBox/CenterStage/WordCardWrap/WordCard/WordLabel") as Label
	if wl == null:
		return
	wl.text = word
	var char_len := word.length()
	var font_sz := 132
	if char_len >= 5:
		font_sz = maxi(84, int(round(132.0 * 4.5 / float(char_len))))
	if wl.label_settings != null:
		wl.label_settings = wl.label_settings.duplicate()
		wl.label_settings.font_size = font_sz


func _update_skip_badge() -> void:
	var gs := _gs()
	var rules: Dictionary = gs.get("rules") if gs != null else {}
	var max_skips := int(rules.get("max_skips", 3))
	var skip_left := int(gs.get("skip_left")) if gs != null else 3
	var badge_lbl := skip_badge_label if skip_badge_label != null else get_node_or_null("SafeMargin/MainVBox/BottomActionDock/SkipWrap/SkipBadge/SkipBadgeLabel") as Label
	var skip_btn := btn_skip if btn_skip != null else get_node_or_null("SafeMargin/MainVBox/BottomActionDock/SkipWrap/BtnSkip") as Button
	if max_skips < 0:
		if badge_lbl != null:
			badge_lbl.text = "∞"
		if skip_btn != null:
			skip_btn.disabled = false
			skip_btn.modulate = Color.WHITE
	elif max_skips == 0 or skip_left <= 0:
		if badge_lbl != null:
			badge_lbl.text = "×0"
		if skip_btn != null:
			skip_btn.disabled = true
			skip_btn.modulate = Color(0.55, 0.55, 0.55, 0.85)
	else:
		if badge_lbl != null:
			badge_lbl.text = "×%d" % skip_left
		if skip_btn != null:
			skip_btn.disabled = false
			skip_btn.modulate = Color.WHITE


func _on_correct() -> void:
	if _phase != Phase.PLAYING:
		return
	_bounce_button(btn_correct)
	var gs := _gs()
	if gs != null:
		gs.call("judge_correct")
	var am := _am()
	if am != null:
		am.call("play_sfx", "ding")
	_flash_mascot("correct", 0.6)
	_animate_word_card_next()
	_refresh_ui()


func _on_foul() -> void:
	if _phase != Phase.PLAYING:
		return
	_bounce_button(btn_foul)
	var gs := _gs()
	var rules: Dictionary = gs.get("rules") if gs != null else {}
	var penalty := int(rules.get("foul_penalty", -1))
	if gs != null:
		gs.call("judge_foul")
	var am := _am()
	if am != null:
		am.call("play_sfx", "foul")
	_flash_mascot("foul", 0.6)
	_animate_word_card_shake()
	if penalty < 0:
		_show_floating_penalty(penalty)
	_refresh_ui()


func _on_skip() -> void:
	if _phase != Phase.PLAYING:
		return
	var gs := _gs()
	var am := _am()
	if gs == null or not bool(gs.call("judge_skip")):
		if am != null:
			am.call("play_sfx", "foul", -6.0)
		return
	_bounce_button(btn_skip)
	if am != null:
		am.call("play_sfx", "whoosh")
	_flash_mascot("skip", 0.5)
	_bounce_skip_badge()
	_animate_word_card_next()
	_refresh_ui()


func _on_undo() -> void:
	if _phase != Phase.PLAYING:
		return
	var gs := _gs()
	if gs != null and bool(gs.call("undo_last")):
		_bounce_button(btn_undo)
		var am := _am()
		if am != null:
			am.call("play_sfx", "tap")
		_refresh_ui()


func _on_time_up() -> void:
	_phase = Phase.SETTLE
	timer_ring.call("stop_pulse")
	var am := _am()
	if am != null:
		am.call("play_sfx", "whistle")
	var tw := create_tween()
	tw.tween_interval(0.55)
	tw.tween_callback(func() -> void:
		var am2 := _am()
		if am2 != null:
			am2.call("play_sfx", "settle")
		_show_settle_overlay()
	)


func _show_settle_overlay() -> void:
	var gs := _gs()
	var team: Dictionary = gs.call("get_current_team") if gs != null else {}
	var rules: Dictionary = gs.get("rules") if gs != null else {}
	var tid := str(team.get("id", "frog"))
	var delta_score := int(gs.get("round_score_delta")) if gs != null else 0
	var r_ok := int(gs.get("round_ok")) if gs != null else 0
	var r_skip := int(gs.get("round_skip")) if gs != null else 0
	var r_foul := int(gs.get("round_foul")) if gs != null else 0
	var sign_str := "+" if delta_score >= 0 else ""
	var stats_text := "答對 %d · 跳過 %d · 犯規 %d · 本回合 %s%d" % [
		r_ok,
		r_skip,
		r_foul,
		sign_str,
		delta_score,
	]
	var active_count := int(gs.get("active_team_count")) if gs != null else 4
	var turn_idx := int(gs.get("turn_index")) if gs != null else 0
	var total_turns := active_count * int(rules.get("rounds_per_team", 2))
	var next_label := "查看結果" if (turn_idx + 1 >= total_turns) else "下一隊"
	settle_overlay.call("show_summary", _load_team_tex(tid, "correct"), stats_text, next_label)


func _on_next_turn() -> void:
	var gs := _gs()
	if gs != null and bool(gs.call("advance_turn")):
		_enter_ready()
		_refresh_ui()
	else:
		get_tree().change_scene_to_file(RESULT_SCENE_PATH)


func _open_pause() -> void:
	if _pause_instance != null or not ResourceLoader.exists(PAUSE_SCENE_PATH):
		return
	var packed: PackedScene = load(PAUSE_SCENE_PATH)
	if packed == null:
		return
	_pause_instance = packed.instantiate()
	_pause_instance.tree_exited.connect(func() -> void:
		_pause_instance = null
		if _phase == Phase.PLAYING:
			btn_correct.call_deferred("grab_focus")
		elif _phase == Phase.READY:
			ready_overlay.call("focus_primary")
	)
	add_child(_pause_instance)


func _flash_mascot(pose: String, duration: float) -> void:
	var gs := _gs()
	var team: Dictionary = gs.call("get_current_team") if gs != null else {}
	var tid := str(team.get("id", "frog"))
	mascot_sprite.texture = _load_team_tex(tid, pose)
	_mascot_timer = get_tree().create_timer(duration)
	_mascot_timer.timeout.connect(func() -> void:
		if is_instance_valid(self) and mascot_sprite != null:
			var gs2 := _gs()
			var cur: Dictionary = gs2.call("get_current_team") if gs2 != null else {}
			mascot_sprite.texture = _load_team_tex(str(cur.get("id", "frog")), "idle")
	)


func _animate_word_card_next() -> void:
	if _word_card_tween != null and _word_card_tween.is_valid():
		_word_card_tween.kill()
	word_card.pivot_offset = word_card.size * 0.5
	word_card.scale = Vector2(0.92, 0.92)
	word_card.modulate.a = 0.4
	_word_card_tween = create_tween().set_parallel(true)
	_word_card_tween.tween_property(word_card, "scale", Vector2.ONE, 0.18).set_trans(Tween.TRANS_BACK).set_ease(Tween.EASE_OUT)
	_word_card_tween.tween_property(word_card, "modulate:a", 1.0, 0.18).set_ease(Tween.EASE_OUT)


func _animate_word_card_shake() -> void:
	if _word_card_tween != null and _word_card_tween.is_valid():
		_word_card_tween.kill()
	word_card.position.x = 0.0
	var base_x := 0.0
	_word_card_tween = create_tween()
	_word_card_tween.tween_property(word_card, "position:x", base_x - 18.0, 0.05)
	_word_card_tween.tween_property(word_card, "position:x", base_x + 18.0, 0.05)
	_word_card_tween.tween_property(word_card, "position:x", base_x - 10.0, 0.05)
	_word_card_tween.tween_property(word_card, "position:x", base_x, 0.05)


func _show_floating_penalty(penalty: int) -> void:
	floating_penalty.text = str(penalty)
	floating_penalty.visible = true
	floating_penalty.modulate.a = 1.0
	floating_penalty.position.y = 40.0
	var tw := create_tween().set_parallel(true)
	tw.tween_property(floating_penalty, "position:y", -24.0, 0.7).set_ease(Tween.EASE_OUT)
	tw.tween_property(floating_penalty, "modulate:a", 0.0, 0.7).set_ease(Tween.EASE_IN)
	tw.chain().tween_callback(func() -> void:
		floating_penalty.visible = false
	)


func _bounce_skip_badge() -> void:
	skip_badge.pivot_offset = skip_badge.size * 0.5
	skip_badge.scale = Vector2(1.3, 1.3)
	var tw := create_tween()
	tw.tween_property(skip_badge, "scale", Vector2.ONE, 0.2).set_trans(Tween.TRANS_BACK).set_ease(Tween.EASE_OUT)


func _bounce_button(btn: Control) -> void:
	btn.pivot_offset = btn.size * 0.5
	var target := Vector2(1.032, 1.032) if btn.has_focus() else Vector2.ONE
	var tw := create_tween()
	tw.tween_property(btn, "scale", Vector2(0.92, 0.92), 0.06).set_ease(Tween.EASE_OUT)
	tw.tween_property(btn, "scale", target, 0.10).set_trans(Tween.TRANS_BACK).set_ease(Tween.EASE_OUT)


func _load_team_tex(tid: String, pose: String) -> Texture2D:
	if pose == "portrait":
		var p1 := "res://assets/art/team/%s.webp" % tid
		if ResourceLoader.exists(p1):
			return load(p1) as Texture2D
	var path := "res://assets/art/team/%s-%s.webp" % [tid, pose]
	if ResourceLoader.exists(path):
		return load(path) as Texture2D
	return null


func _add_web_pause_button() -> void:
	var top_hud := get_node_or_null("SafeMargin/MainVBox/TopHud") as HBoxContainer
	if top_hud == null or top_hud.get_node_or_null("BtnWebPause") != null:
		return
	var pause_btn := Button.new()
	pause_btn.name = "BtnWebPause"
	pause_btn.focus_mode = Control.FOCUS_NONE
	pause_btn.custom_minimum_size = Vector2(84, 84)
	pause_btn.size_flags_vertical = Control.SIZE_SHRINK_CENTER
	pause_btn.mouse_default_cursor_shape = Control.CURSOR_POINTING_HAND
	if ResourceLoader.exists("res://theme/styleboxes/btn_orb_glass.tres"):
		var orb_sb := load("res://theme/styleboxes/btn_orb_glass.tres") as StyleBox
		pause_btn.add_theme_stylebox_override("normal", orb_sb)
		pause_btn.add_theme_stylebox_override("hover", orb_sb)
		pause_btn.add_theme_stylebox_override("pressed", orb_sb)
	for x_off in [-11.0, 3.0]:
		var bar := ColorRect.new()
		bar.set_anchors_and_offsets_preset(Control.PRESET_CENTER)
		bar.offset_left = x_off
		bar.offset_top = -16.0
		bar.offset_right = x_off + 8.0
		bar.offset_bottom = 16.0
		bar.mouse_filter = Control.MOUSE_FILTER_IGNORE
		bar.color = Color.WHITE
		pause_btn.add_child(bar)
	pause_btn.pressed.connect(func() -> void:
		if _pause_instance == null and (_phase == Phase.PLAYING or _phase == Phase.READY):
			_open_pause()
	)
	top_hud.add_child(pause_btn)
	top_hud.move_child(pause_btn, 0)
