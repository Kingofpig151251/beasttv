extends Control

enum Phase { READY, COUNTDOWN, PLAYING, SETTLE }

const PAUSE_SCENE_PATH := "res://scenes/06_Pause.tscn"
const RESULT_SCENE_PATH := "res://scenes/04_Result.tscn"
const WORD_FONT_MAX := 200
const WORD_FONT_MIN := 120
const URGENT_SECONDS := 10.0
const UNDO_HINT_SECONDS := 2.0
const SCORE_GOLD_BG := Color(0.972, 0.776, 0.286, 1.0)
const WATERMARK_ALPHA := 0.12
const URGENT_EXTRA_BORDER_MIN := 5
const URGENT_EXTRA_BORDER_MAX := 6

@onready var team_badge: PanelContainer = $SafeMargin/MainVBox/TopHud/TopLeft/TopLeftContent/TeamBadge
@onready var team_avatar: TextureRect = $SafeMargin/MainVBox/TopHud/TopLeft/TopLeftContent/TeamBadge/TeamAvatar
@onready var round_dots: HBoxContainer = $SafeMargin/MainVBox/TopHud/TopLeft/TopLeftContent/RoundDots
@onready var score_pill: PanelContainer = $SafeMargin/MainVBox/TopHud/TopCenter/ScorePill
@onready var score_value: Label = $SafeMargin/MainVBox/TopHud/TopCenter/ScorePill/ScoreRow/ScoreValue
@onready var score_delta: Label = $SafeMargin/MainVBox/TopHud/TopCenter/ScoreDelta
@onready var timer_ring: Control = $SafeMargin/MainVBox/TopHud/TopRight/TimerRing

@onready var center_stage: Control = $SafeMargin/MainVBox/CenterStage
@onready var countdown_watermark: Label = $SafeMargin/MainVBox/CenterStage/WordCardWrap/WordCard/WatermarkLayer/CountdownWatermark
@onready var word_card_wrap: Control = $SafeMargin/MainVBox/CenterStage/WordCardWrap
@onready var word_card: PanelContainer = $SafeMargin/MainVBox/CenterStage/WordCardWrap/WordCard
@onready var word_label: Label = $SafeMargin/MainVBox/CenterStage/WordCardWrap/WordCard/WordLabel
@onready var mascot_sprite: TextureRect = $SafeMargin/MainVBox/CenterStage/WordCardWrap/MascotSprite
@onready var foul_stamp: Label = $SafeMargin/MainVBox/CenterStage/FoulStamp

@onready var bottom_area: Control = $SafeMargin/MainVBox/BottomArea
@onready var focus_ring: Panel = $SafeMargin/MainVBox/BottomArea/FocusRing
@onready var btn_foul: Button = $SafeMargin/MainVBox/BottomArea/BottomActionDock/BtnFoul
@onready var btn_correct: Button = $SafeMargin/MainVBox/BottomArea/BottomActionDock/BtnCorrect
@onready var btn_skip: Button = $SafeMargin/MainVBox/BottomArea/BottomActionDock/SkipWrap/BtnSkip
@onready var skip_badge: PanelContainer = $SafeMargin/MainVBox/BottomArea/BottomActionDock/SkipWrap/SkipBadge
@onready var skip_badge_label: Label = $SafeMargin/MainVBox/BottomArea/BottomActionDock/SkipWrap/SkipBadge/SkipBadgeLabel
@onready var hint_undo: Label = $SafeMargin/MainVBox/BottomArea/HintUndo

@onready var dim_overlay: ColorRect = $DimOverlay
@onready var foul_flash: ColorRect = $FoulFlash
@onready var spark_burst: CPUParticles2D = $SparkBurst
@onready var ready_overlay: ColorRect = $ReadyOverlay
@onready var countdown_overlay: ColorRect = $CountdownOverlay
@onready var settle_overlay: ColorRect = $SettleOverlay

var _phase: Phase = Phase.READY
var _time_left: float = 90.0
var _pause_instance: Node = null
var _streak: int = 0
var _urgent_mode: bool = false
var _last_ding_pitch: float = 1.0

var _card_layout_ready: bool = false
var _card_home_pos: Vector2 = Vector2.ZERO
var _score_delta_home: Vector2 = Vector2.ZERO
var _stamp_home_pos: Vector2 = Vector2.ZERO

var _word_style: StyleBoxFlat = null
var _word_style_gold_color: Color = Color(0.871, 0.671, 0.267, 1)
var _word_style_gold_shadow: Color = Color(0.02, 0.04, 0.1, 0.36)
var _word_style_gold_widths: Array[int] = [5, 5, 5, 7]
var _word_label_settings: LabelSettings = null
var _team_badge_style: StyleBoxFlat = null
var _score_pill_style: StyleBoxFlat = null
var _focused_action: Control = null
var _focus_ring_tween: Tween = null

var _card_tween: Tween = null
var _ghost_tween: Tween = null
var _ghost: Control = null
var _score_tween: Tween = null
var _delta_tween: Tween = null
var _stamp_tween: Tween = null
var _number_tween: Tween = null
var _dim_tween: Tween = null
var _flash_tween: Tween = null
var _hint_tween: Tween = null
var _mascot_tween: Tween = null
var _mascot_generation: int = 0
var _ding_player: AudioStreamPlayer = null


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


func _ready() -> void:
	_setup_word_style()
	_setup_word_label_settings()
	_setup_team_styles()
	_setup_spark_particles()
	_setup_ding_player()
	_register_buttons()

	btn_correct.pressed.connect(_on_correct)
	btn_foul.pressed.connect(_on_foul)
	btn_skip.pressed.connect(_on_skip)
	timer_ring.connect("second_ticked", _on_timer_second_ticked)
	ready_overlay.connect("start_requested", _start_countdown)
	countdown_overlay.connect("countdown_finished", _enter_playing)
	settle_overlay.connect("next_turn_requested", _on_next_turn)

	if OS.has_feature("web"):
		_add_web_pause_button()
	if not get_viewport().size_changed.is_connected(_on_viewport_resized):
		get_viewport().size_changed.connect(_on_viewport_resized)
	_capture_layout.call_deferred()
	_enter_ready()
	_refresh_ui()


func _setup_word_style() -> void:
	if word_card == null:
		return
	var base := word_card.get_theme_stylebox("panel")
	if base is StyleBoxFlat:
		_word_style = (base as StyleBoxFlat).duplicate() as StyleBoxFlat
		word_card.add_theme_stylebox_override("panel", _word_style)
		_word_style_gold_color = _word_style.border_color
		_word_style_gold_shadow = _word_style.shadow_color
		_word_style_gold_widths = [
			_word_style.border_width_left,
			_word_style.border_width_top,
			_word_style.border_width_right,
			_word_style.border_width_bottom,
		]


func _setup_word_label_settings() -> void:
	if word_label == null or word_label.label_settings == null:
		return
	_word_label_settings = word_label.label_settings.duplicate() as LabelSettings
	word_label.label_settings = _word_label_settings


## 隊伍頭像徽章與計分膠囊的樣式需逐場依隊伍色改寫，先複製一份獨立 StyleBoxFlat。
func _setup_team_styles() -> void:
	if team_badge != null:
		var badge_base := team_badge.get_theme_stylebox("panel")
		if badge_base is StyleBoxFlat:
			_team_badge_style = (badge_base as StyleBoxFlat).duplicate() as StyleBoxFlat
			team_badge.add_theme_stylebox_override("panel", _team_badge_style)
	if score_pill != null:
		var pill_base := score_pill.get_theme_stylebox("panel")
		if pill_base is StyleBoxFlat:
			_score_pill_style = (pill_base as StyleBoxFlat).duplicate() as StyleBoxFlat
			score_pill.add_theme_stylebox_override("panel", _score_pill_style)


func _setup_spark_particles() -> void:
	if spark_burst == null:
		return
	var size := 28
	var img := Image.create(size, size, false, Image.FORMAT_RGBA8)
	var center := (float(size) - 1.0) * 0.5
	for y in range(size):
		for x in range(size):
			var dx := absf(float(x) - center) / center
			var dy := absf(float(y) - center) / center
			var d := sqrt(dx * dx + dy * dy)
			var core := clampf(1.0 - d, 0.0, 1.0)
			core = core * core * (3.0 - 2.0 * core)
			var ray_h := clampf(1.0 - absf(float(y) - center) / 1.5, 0.0, 1.0) * clampf(1.0 - absf(float(x) - center) / center, 0.0, 1.0)
			var ray_v := clampf(1.0 - absf(float(x) - center) / 1.5, 0.0, 1.0) * clampf(1.0 - absf(float(y) - center) / center, 0.0, 1.0)
			var a := clampf(maxf(core, maxf(ray_h, ray_v)), 0.0, 1.0)
			img.set_pixel(x, y, Color(1.0, 0.95, 0.78, a))
	spark_burst.texture = ImageTexture.create_from_image(img)
	var ramp := Gradient.new()
	ramp.offsets = PackedFloat32Array([0.0, 0.45, 1.0])
	ramp.colors = PackedColorArray([
		Color(1.0, 1.0, 0.86, 1.0),
		Color(1.0, 0.76, 0.28, 0.95),
		Color(1.0, 0.35, 0.08, 0.0),
	])
	spark_burst.color_ramp = ramp


func _setup_ding_player() -> void:
	_ding_player = AudioStreamPlayer.new()
	_ding_player.name = "DingPlayer"
	_ding_player.volume_db = 0.0
	add_child(_ding_player)


func _register_buttons() -> void:
	btn_foul.focus_mode = Control.FOCUS_NONE
	btn_skip.focus_mode = Control.FOCUS_NONE
	btn_correct.focus_mode = Control.FOCUS_ALL
	for btn in [btn_foul, btn_correct, btn_skip]:
		if btn == null:
			continue
		if not btn.focus_entered.is_connected(_on_action_focus_entered):
			btn.focus_entered.connect(_on_action_focus_entered.bind(btn))
		if not btn.focus_exited.is_connected(_on_action_focus_exited):
			btn.focus_exited.connect(_on_action_focus_exited.bind(btn))


func _capture_layout() -> void:
	if word_card != null and word_card.size.x > 0.0:
		_card_home_pos = word_card.position
		word_card.pivot_offset = word_card.size * 0.5
		_card_layout_ready = true
	if score_delta != null:
		_score_delta_home = score_delta.position
	if foul_stamp != null:
		_stamp_home_pos = foul_stamp.position


func _enter_ready() -> void:
	_phase = Phase.READY
	_streak = 0
	_kill_card_tween()
	_clear_ghost()
	_hide_undo_hint()
	_reset_urgent_state(true)
	_reset_card_transform()
	score_pill.scale = Vector2.ONE
	score_delta.modulate = Color(1, 1, 1, 0)
	foul_stamp.visible = false

	var gs := _gs()
	var rules: Dictionary = gs.get("rules") if gs != null else {}
	_time_left = float(int(rules.get("round_seconds", 90)))
	timer_ring.call("reset", _time_left)

	var team: Dictionary = gs.call("get_current_team") if gs != null else {}
	var tid := str(team.get("id", "lion"))
	var tname := str(team.get("name", "獅子王子"))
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


## 只在真正開始回合時呼叫一次 start_round()，避免 _ready() 先抽一題後
## 進入 PLAYING 又重抽而白白吃掉一題。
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
	_streak = 0
	_ensure_card_layout()
	_reset_urgent_state(true)
	_reset_card_transform()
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
	if _phase != Phase.PLAYING:
		return
	if whole <= int(URGENT_SECONDS) and whole > 0:
		_activate_urgent()
		_apply_urgent_frame(whole)
		if whole <= 3:
			_show_urgent_number(whole)
		else:
			_hide_urgent_number()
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


# ---------------------------------------------------------------------------
# HUD / word / mascot refresh
# ---------------------------------------------------------------------------
func _refresh_ui() -> void:
	_refresh_team_hud()
	_refresh_score()
	_update_skip_badge()
	_refresh_word_label()
	_refresh_mascot_idle()


## 左上以「隊伍頭像徽章 + 回合圓點」取代文字；同時把當前隊伍色套進計分膠囊。
func _refresh_team_hud() -> void:
	var gs := _gs()
	if gs == null:
		return
	var team: Dictionary = gs.call("get_current_team")
	var tid := str(team.get("id", "frog"))
	var team_color := _team_color(team)
	var rules: Dictionary = gs.get("rules")
	var cur_round := maxi(1, int(gs.get("current_round")))
	var total_rounds := clampi(int(rules.get("rounds_per_team", 2)), 1, 10)

	if team_avatar != null:
		team_avatar.texture = _load_team_tex(tid, "portrait")
	if _team_badge_style != null:
		_team_badge_style.bg_color = team_color
		_team_badge_style.shadow_color = Color(team_color.r, team_color.g, team_color.b, 0.55)
	if _score_pill_style != null:
		_score_pill_style.bg_color = SCORE_GOLD_BG.lerp(team_color, 0.32)
		_score_pill_style.border_color = team_color.darkened(0.18)
		_score_pill_style.shadow_color = Color(team_color.r, team_color.g, team_color.b, 0.55)
		_score_pill_style.shadow_size = 18
	_refresh_round_dots(cur_round, total_rounds)


func _team_color(team: Dictionary) -> Color:
	var raw = team.get("color", null)
	if raw is Color:
		return raw
	if raw is String and not str(raw).is_empty():
		return Color(str(raw))
	return Color("#34C759")


func _refresh_round_dots(cur_round: int, total_rounds: int) -> void:
	if round_dots == null:
		return
	if round_dots.get_child_count() != total_rounds:
		for old_dot in round_dots.get_children():
			round_dots.remove_child(old_dot)
			old_dot.queue_free()
		for i in range(total_rounds):
			var fresh := Panel.new()
			fresh.name = "RoundDot%d" % (i + 1)
			fresh.mouse_filter = Control.MOUSE_FILTER_IGNORE
			fresh.size_flags_vertical = Control.SIZE_SHRINK_CENTER
			round_dots.add_child(fresh)
	for i in range(round_dots.get_child_count()):
		var dot := round_dots.get_child(i) as Panel
		if dot == null:
			continue
		var is_current := (i + 1) == cur_round
		var is_done := (i + 1) < cur_round
		var dot_size := 30.0 if is_current else 20.0
		dot.custom_minimum_size = Vector2(dot_size, dot_size)
		var sb := StyleBoxFlat.new()
		sb.corner_radius_top_left = int(dot_size * 0.5)
		sb.corner_radius_top_right = int(dot_size * 0.5)
		sb.corner_radius_bottom_right = int(dot_size * 0.5)
		sb.corner_radius_bottom_left = int(dot_size * 0.5)
		sb.corner_detail = 16
		sb.anti_aliasing = true
		sb.anti_aliasing_size = 1.2
		if is_current:
			# 當前回合：大金點 + 白邊 + 金光暈
			sb.bg_color = Color(1.0, 0.83, 0.29, 1.0)
			sb.border_color = Color(1, 1, 1, 0.95)
			sb.set_border_width_all(3)
			sb.shadow_color = Color(1.0, 0.72, 0.2, 0.75)
			sb.shadow_size = 10
			sb.shadow_offset = Vector2.ZERO
		elif is_done:
			# 已完成的回合：實心金點
			sb.bg_color = Color(0.96, 0.77, 0.26, 0.95)
			sb.border_color = Color(0.45, 0.3, 0.05, 0.75)
			sb.set_border_width_all(2)
			sb.shadow_color = Color(0, 0, 0, 0.35)
			sb.shadow_size = 4
			sb.shadow_offset = Vector2(0, 2)
		else:
			# 未到的回合：深藍空心圓
			sb.bg_color = Color(0.05, 0.1, 0.24, 0.5)
			sb.border_color = Color(0.92, 0.95, 1.0, 0.92)
			sb.set_border_width_all(3)
			sb.shadow_color = Color(0, 0, 0, 0.4)
			sb.shadow_size = 4
			sb.shadow_offset = Vector2(0, 2)
		dot.add_theme_stylebox_override("panel", sb)


func _refresh_score() -> void:
	var gs := _gs()
	var delta := int(gs.get("round_score_delta")) if gs != null else 0
	if delta < 0:
		score_value.text = "−%d" % absi(delta)
	else:
		score_value.text = str(delta)


func _refresh_word_label() -> void:
	var gs := _gs()
	var cur_word := str(gs.get("current_word")) if gs != null else ""
	_update_word_label(cur_word)


func _update_word_label(word: String) -> void:
	if word_label == null:
		return
	var display := word
	if display.is_empty():
		display = "準備開始"
	word_label.text = display
	var char_len := display.length()
	var font_sz := WORD_FONT_MAX
	if char_len > 4:
		font_sz = clampi(int(round(float(WORD_FONT_MAX) * 4.0 / float(char_len))), WORD_FONT_MIN, WORD_FONT_MAX - 24)
	if _word_label_settings != null:
		_word_label_settings.font_size = font_sz
	elif word_label.label_settings != null:
		word_label.label_settings = word_label.label_settings.duplicate()
		word_label.label_settings.font_size = font_sz


func _current_team_id() -> String:
	var gs := _gs()
	var team: Dictionary = gs.call("get_current_team") if gs != null else {}
	return str(team.get("id", "frog"))


func _refresh_mascot_idle() -> void:
	_mascot_generation += 1
	if _mascot_tween != null and _mascot_tween.is_valid():
		_mascot_tween.kill()
	if mascot_sprite == null:
		return
	mascot_sprite.scale = Vector2.ONE
	mascot_sprite.rotation = 0.0
	mascot_sprite.texture = _load_team_tex(_current_team_id(), "idle")


func _set_mascot_pose(pose: String) -> void:
	if mascot_sprite == null:
		return
	var tex := _load_team_tex(_current_team_id(), pose)
	if tex != null:
		mascot_sprite.texture = tex


func _flash_mascot(pose: String, duration: float) -> void:
	_mascot_generation += 1
	var gen := _mascot_generation
	_set_mascot_pose(pose)
	if mascot_sprite == null:
		return
	if _mascot_tween != null and _mascot_tween.is_valid():
		_mascot_tween.kill()
	mascot_sprite.pivot_offset = mascot_sprite.size * 0.5
	var pop_scale := 1.10 if pose == "correct" else 1.06
	var wiggle := 0.0
	if pose == "foul":
		wiggle = deg_to_rad(-5.0)
	elif pose == "skip":
		wiggle = deg_to_rad(4.0)
	mascot_sprite.scale = Vector2(pop_scale, pop_scale)
	mascot_sprite.rotation = wiggle
	_mascot_tween = create_tween()
	_mascot_tween.set_parallel(true)
	_mascot_tween.tween_property(mascot_sprite, "scale", Vector2.ONE, 0.26).set_trans(Tween.TRANS_BACK).set_ease(Tween.EASE_OUT)
	if absf(wiggle) > 0.001:
		_mascot_tween.tween_property(mascot_sprite, "rotation", 0.0, 0.30).set_trans(Tween.TRANS_BACK).set_ease(Tween.EASE_OUT)
	if duration <= 0.0:
		return
	await get_tree().create_timer(duration).timeout
	if not is_instance_valid(self) or mascot_sprite == null:
		return
	if gen == _mascot_generation:
		mascot_sprite.texture = _load_team_tex(_current_team_id(), "idle")
		mascot_sprite.rotation = 0.0


func _update_skip_badge() -> void:
	var gs := _gs()
	var rules: Dictionary = gs.get("rules") if gs != null else {}
	var max_skips := int(rules.get("max_skips", 3))
	var skip_left := int(gs.get("skip_left")) if gs != null else 3
	if max_skips < 0:
		if skip_badge_label != null:
			skip_badge_label.text = "∞"
		if btn_skip != null:
			btn_skip.disabled = false
			btn_skip.modulate = Color.WHITE
	elif max_skips == 0 or skip_left <= 0:
		if skip_badge_label != null:
			skip_badge_label.text = "×0"
		if btn_skip != null:
			btn_skip.disabled = true
			btn_skip.modulate = Color(0.55, 0.55, 0.55, 0.85)
	else:
		if skip_badge_label != null:
			skip_badge_label.text = "×%d" % skip_left
		if btn_skip != null:
			btn_skip.disabled = false
			btn_skip.modulate = Color.WHITE


# ---------------------------------------------------------------------------
# Judgment handlers
# ---------------------------------------------------------------------------
func _on_correct() -> void:
	if _phase != Phase.PLAYING:
		return
	_ensure_card_layout()
	_bounce_button(btn_correct)
	var gs := _gs()
	if gs == null:
		return

	var pitch := minf(1.3, 1.0 + 0.05 * float(_streak))
	_streak += 1
	_last_ding_pitch = pitch
	_play_ding(pitch)

	# The mascot stays at the card's bottom-left and reacts in place; only the
	# old WordCard copy flies to the score pill.
	_flash_mascot("correct", 0.8)
	var ghost := _spawn_card_ghost()

	gs.call("judge_correct")
	_prepare_card_for_new()
	_refresh_score()
	_refresh_word_label()
	_show_undo_hint()

	_fly_ghost_to_score(ghost)
	_pop_in_new_card(0.16, Vector2(0, 160), 0.86)


func _on_foul() -> void:
	if _phase != Phase.PLAYING:
		return
	var gs := _gs()
	if gs == null:
		return
	_streak = 0
	_bounce_button(btn_foul)
	var rules: Dictionary = gs.get("rules")
	var penalty := int(rules.get("foul_penalty", -1))
	gs.call("judge_foul")
	_refresh_score()

	var am := _am()
	if am != null:
		am.call("play_sfx", "foul")
	_flash_mascot("foul", 0.65)
	_trigger_foul_flash()
	if penalty < 0:
		_stamp_penalty(penalty)
	_show_undo_hint()
	_shake_card_for_foul()


func _on_skip() -> void:
	if _phase != Phase.PLAYING:
		return
	var gs := _gs()
	var am := _am()
	if gs == null or not bool(gs.call("judge_skip")):
		if am != null:
			am.call("play_sfx", "foul", -6.0)
		return
	_streak = 0
	_bounce_button(btn_skip)
	if am != null:
		am.call("play_sfx", "whoosh")
	_flash_mascot("skip", 0.6)
	_bounce_skip_badge()
	_update_skip_badge()
	_show_undo_hint()
	_slide_out_for_skip()


func _on_undo() -> void:
	if _phase != Phase.PLAYING:
		return
	var gs := _gs()
	if gs != null and bool(gs.call("undo_last")):
		_streak = 0
		_hide_undo_hint()
		var am := _am()
		if am != null:
			am.call("play_sfx", "tap")
		_ensure_card_layout()
		_kill_card_tween()
		_clear_ghost()
		_reset_card_transform()
		_refresh_ui()
		_pop_in_new_card(0.0, Vector2(0, 80), 0.92)


# ---------------------------------------------------------------------------
# Card animations
# ---------------------------------------------------------------------------
func _ensure_card_layout() -> void:
	if _card_layout_ready:
		return
	_capture_layout()


func _kill_card_tween() -> void:
	if _card_tween != null and _card_tween.is_valid():
		_card_tween.kill()
	_card_tween = null


func _clear_ghost() -> void:
	if _ghost_tween != null and _ghost_tween.is_valid():
		_ghost_tween.kill()
	_ghost_tween = null
	if _ghost != null and is_instance_valid(_ghost):
		_ghost.queue_free()
	_ghost = null


func _reset_card_transform() -> void:
	if not _card_layout_ready:
		return
	word_card.position = _card_home_pos
	word_card.scale = Vector2.ONE
	word_card.rotation = 0.0
	word_card.modulate = Color.WHITE
	word_card.visible = true


func _prepare_card_for_new() -> void:
	_kill_card_tween()
	if not _card_layout_ready:
		return
	word_card.modulate = Color(1, 1, 1, 0)
	word_card.scale = Vector2(0.86, 0.86)
	word_card.position = _card_home_pos + Vector2(0, 160)
	word_card.rotation = 0.0


func _spawn_card_ghost() -> Control:
	_clear_ghost()
	var ghost := word_card.duplicate(0) as Control
	if ghost == null:
		return null
	ghost.name = "CardGhost"
	word_card_wrap.add_child(ghost)
	word_card_wrap.move_child(ghost, 0)
	ghost.position = _card_home_pos
	ghost.pivot_offset = word_card.size * 0.5
	ghost.scale = Vector2.ONE
	ghost.rotation = 0.0
	ghost.modulate = Color.WHITE
	if _word_style != null:
		ghost.add_theme_stylebox_override("panel", _word_style)
	var ghost_label := ghost.get_node_or_null("WordLabel") as Label
	if ghost_label != null and _word_label_settings != null:
		ghost_label.label_settings = _word_label_settings.duplicate() as LabelSettings
	_ghost = ghost
	return ghost


func _fly_ghost_to_score(ghost: Control) -> void:
	if ghost == null or not is_instance_valid(ghost):
		return
	var target_global := score_pill.global_position + score_pill.size * 0.5
	var target_local := word_card_wrap.get_global_transform().affine_inverse() * target_global
	var end_scale := 0.26
	var end_pos := target_local - ghost.size * 0.5 * end_scale
	if _ghost_tween != null and _ghost_tween.is_valid():
		_ghost_tween.kill()
	_ghost_tween = create_tween()
	_ghost_tween.tween_property(ghost, "scale", Vector2(1.06, 1.06), 0.10).set_trans(Tween.TRANS_BACK).set_ease(Tween.EASE_OUT)
	_ghost_tween.tween_interval(0.03)
	_ghost_tween.tween_property(ghost, "scale", Vector2(end_scale, end_scale), 0.32).set_trans(Tween.TRANS_CUBIC).set_ease(Tween.EASE_IN)
	_ghost_tween.parallel().tween_property(ghost, "position", end_pos, 0.32).set_trans(Tween.TRANS_CUBIC).set_ease(Tween.EASE_IN)
	_ghost_tween.parallel().tween_property(ghost, "rotation", -0.08, 0.32)
	_ghost_tween.parallel().tween_property(ghost, "modulate:a", 0.0, 0.14).set_delay(0.18).set_ease(Tween.EASE_IN)
	_ghost_tween.tween_callback(_on_ghost_arrived.bind(ghost))


func _on_ghost_arrived(ghost: Control) -> void:
	if ghost != null and is_instance_valid(ghost):
		if ghost == _ghost:
			_ghost = null
		ghost.queue_free()
	_bounce_score_pill()
	_show_score_delta("+1")
	_burst_sparks()


func _pop_in_new_card(delay: float, offset: Vector2, start_scale: float) -> void:
	_kill_card_tween()
	if not _card_layout_ready:
		return
	word_card.visible = true
	word_card.rotation = 0.0
	word_card.scale = Vector2(start_scale, start_scale)
	word_card.position = _card_home_pos + offset
	word_card.modulate = Color(1, 1, 1, 0)
	_card_tween = create_tween()
	if delay > 0.0:
		_card_tween.tween_interval(delay)
	_card_tween.set_parallel(true)
	_card_tween.tween_property(word_card, "position", _card_home_pos, 0.42).set_trans(Tween.TRANS_BACK).set_ease(Tween.EASE_OUT)
	_card_tween.tween_property(word_card, "scale", Vector2.ONE, 0.34).set_trans(Tween.TRANS_BACK).set_ease(Tween.EASE_OUT)
	_card_tween.tween_property(word_card, "modulate:a", 1.0, 0.16).set_ease(Tween.EASE_OUT)


func _slide_out_for_skip() -> void:
	_ensure_card_layout()
	_kill_card_tween()
	_clear_ghost()
	if not _card_layout_ready:
		_after_skip_slide_out()
		return
	word_card.position = _card_home_pos
	_card_tween = create_tween()
	_card_tween.set_parallel(true)
	_card_tween.tween_property(word_card, "position", _card_home_pos + Vector2(1500, 0), 0.24).set_trans(Tween.TRANS_CUBIC).set_ease(Tween.EASE_IN)
	_card_tween.tween_property(word_card, "modulate:a", 0.0, 0.24).set_ease(Tween.EASE_IN)
	_card_tween.tween_property(word_card, "rotation", 0.04, 0.24).set_ease(Tween.EASE_IN)
	_card_tween.chain().tween_callback(_after_skip_slide_out)


func _after_skip_slide_out() -> void:
	if not _card_layout_ready:
		return
	word_card.rotation = 0.0
	word_card.modulate = Color(1, 1, 1, 0)
	word_card.scale = Vector2(0.86, 0.86)
	word_card.position = _card_home_pos + Vector2(0, 160)
	_refresh_team_hud()
	_refresh_score()
	_update_skip_badge()
	_refresh_word_label()
	_pop_in_new_card(0.0, Vector2(0, 160), 0.86)


func _shake_card_for_foul() -> void:
	_ensure_card_layout()
	_kill_card_tween()
	_clear_ghost()
	if not _card_layout_ready:
		_after_foul_shake()
		return
	word_card.position = _card_home_pos
	_card_tween = create_tween()
	for off in [-28.0, 24.0, -16.0, 9.0, 0.0]:
		_card_tween.tween_property(word_card, "position:x", _card_home_pos.x + off, 0.045)
	_card_tween.tween_callback(_after_foul_shake)


func _after_foul_shake() -> void:
	if not _card_layout_ready:
		return
	word_card.position = _card_home_pos
	word_card.rotation = 0.0
	_refresh_team_hud()
	_refresh_score()
	_update_skip_badge()
	_refresh_word_label()
	_pop_in_new_card(0.0, Vector2(0, 100), 0.90)


func _trigger_foul_flash() -> void:
	if foul_flash == null:
		return
	var mat := foul_flash.material as ShaderMaterial
	if mat == null:
		return
	if _flash_tween != null and _flash_tween.is_valid():
		_flash_tween.kill()
	mat.set_shader_parameter("strength", 1.0)
	_flash_tween = create_tween()
	_flash_tween.tween_method(func(v: float) -> void:
		if mat != null:
			mat.set_shader_parameter("strength", v)
	, 1.0, 0.0, 0.08)


func _stamp_penalty(penalty: int) -> void:
	if foul_stamp == null:
		return
	foul_stamp.text = "−%d" % absi(penalty)
	foul_stamp.visible = true
	foul_stamp.modulate = Color(1, 1, 1, 1)
	foul_stamp.position = _stamp_home_pos
	foul_stamp.pivot_offset = foul_stamp.size * 0.5
	foul_stamp.scale = Vector2(2.0, 2.0)
	foul_stamp.rotation = deg_to_rad(-10.0)
	if _stamp_tween != null and _stamp_tween.is_valid():
		_stamp_tween.kill()
	_stamp_tween = create_tween()
	_stamp_tween.tween_property(foul_stamp, "scale", Vector2.ONE, 0.13).set_trans(Tween.TRANS_BACK).set_ease(Tween.EASE_OUT)
	_stamp_tween.tween_interval(0.04)
	_stamp_tween.set_parallel(true)
	_stamp_tween.tween_property(foul_stamp, "position:y", _stamp_home_pos.y + 70.0, 0.38).set_trans(Tween.TRANS_CUBIC).set_ease(Tween.EASE_IN)
	_stamp_tween.tween_property(foul_stamp, "modulate:a", 0.0, 0.38).set_ease(Tween.EASE_IN)
	_stamp_tween.chain().tween_callback(func() -> void:
		if foul_stamp != null:
			foul_stamp.visible = false
			foul_stamp.scale = Vector2.ONE
	)


# ---------------------------------------------------------------------------
# Score / undo hint / micro feedback
# ---------------------------------------------------------------------------
func _bounce_score_pill() -> void:
	if score_pill == null:
		return
	if _score_tween != null and _score_tween.is_valid():
		_score_tween.kill()
	score_pill.pivot_offset = score_pill.size * 0.5
	score_pill.scale = Vector2(1.35, 1.35)
	_score_tween = create_tween()
	_score_tween.tween_property(score_pill, "scale", Vector2.ONE, 0.32).set_trans(Tween.TRANS_BACK).set_ease(Tween.EASE_OUT)


func _show_score_delta(text: String) -> void:
	if score_delta == null:
		return
	score_delta.text = text
	score_delta.visible = true
	score_delta.modulate = Color(1, 1, 1, 1)
	if _score_delta_home == Vector2.ZERO:
		_score_delta_home = score_delta.position
	score_delta.position = _score_delta_home
	score_delta.pivot_offset = score_delta.size * 0.5
	score_delta.scale = Vector2(0.85, 0.85)
	if _delta_tween != null and _delta_tween.is_valid():
		_delta_tween.kill()
	_delta_tween = create_tween()
	_delta_tween.set_parallel(true)
	_delta_tween.tween_property(score_delta, "position", _score_delta_home + Vector2(0, -44), 0.62).set_trans(Tween.TRANS_CUBIC).set_ease(Tween.EASE_OUT)
	_delta_tween.tween_property(score_delta, "scale", Vector2.ONE, 0.20).set_trans(Tween.TRANS_BACK).set_ease(Tween.EASE_OUT)
	_delta_tween.tween_property(score_delta, "modulate:a", 0.0, 0.24).set_delay(0.38).set_ease(Tween.EASE_IN)


func _burst_sparks() -> void:
	if spark_burst == null:
		return
	spark_burst.position = score_pill.global_position + score_pill.size * 0.5
	spark_burst.restart()
	spark_burst.emitting = true


func _show_undo_hint() -> void:
	if hint_undo == null:
		return
	var gs := _gs()
	if gs != null and not bool(gs.call("can_undo")):
		return
	if _hint_tween != null and _hint_tween.is_valid():
		_hint_tween.kill()
	_hint_tween = create_tween()
	_hint_tween.tween_property(hint_undo, "modulate:a", 1.0, 0.14).set_ease(Tween.EASE_OUT)
	_hint_tween.tween_interval(UNDO_HINT_SECONDS)
	_hint_tween.tween_property(hint_undo, "modulate:a", 0.0, 0.25).set_ease(Tween.EASE_IN)


func _hide_undo_hint() -> void:
	if _hint_tween != null and _hint_tween.is_valid():
		_hint_tween.kill()
	_hint_tween = null
	if hint_undo != null:
		hint_undo.modulate = Color(1, 1, 1, 0)


func _bounce_skip_badge() -> void:
	if skip_badge == null:
		return
	skip_badge.pivot_offset = skip_badge.size * 0.5
	skip_badge.scale = Vector2(1.3, 1.3)
	var tw := create_tween()
	tw.tween_property(skip_badge, "scale", Vector2.ONE, 0.2).set_trans(Tween.TRANS_BACK).set_ease(Tween.EASE_OUT)


func _bounce_button(btn: Control) -> void:
	if btn == null:
		return
	btn.pivot_offset = btn.size * 0.5
	var tw := btn.create_tween()
	tw.tween_property(btn, "scale", Vector2(0.96, 0.96), 0.05).set_ease(Tween.EASE_OUT)
	tw.tween_property(btn, "scale", Vector2.ONE, 0.12).set_trans(Tween.TRANS_BACK).set_ease(Tween.EASE_OUT)


# ---------------------------------------------------------------------------
# Dock focus ring: 被遙控器焦點選中的 Gemini 圓鈕加上金色焦點環／光暈
# ---------------------------------------------------------------------------
func _on_action_focus_entered(btn: Control) -> void:
	_focused_action = btn
	_refresh_focus_ring(true)


func _on_action_focus_exited(btn: Control) -> void:
	if _focused_action == btn:
		_focused_action = null
		_refresh_focus_ring(false)


func _on_viewport_resized() -> void:
	_refresh_focus_ring(false)


func _refresh_focus_ring(animate: bool = false) -> void:
	if focus_ring == null:
		return
	var btn := _focused_action
	if btn == null or not is_instance_valid(btn) or not btn.is_visible_in_tree():
		focus_ring.visible = false
		return
	if bottom_area == null:
		return
	var pad := 12.0
	var btn_rect := btn.get_global_rect()
	var origin := bottom_area.get_global_rect().position
	focus_ring.position = btn_rect.position - origin - Vector2(pad, pad)
	focus_ring.size = btn_rect.size + Vector2(pad * 2.0, pad * 2.0)
	focus_ring.pivot_offset = focus_ring.size * 0.5
	if _focus_ring_tween != null and _focus_ring_tween.is_valid():
		_focus_ring_tween.kill()
	focus_ring.visible = true
	if animate:
		focus_ring.scale = Vector2(1.16, 1.16)
		_focus_ring_tween = create_tween()
		_focus_ring_tween.tween_property(focus_ring, "scale", Vector2.ONE, 0.24).set_trans(Tween.TRANS_BACK).set_ease(Tween.EASE_OUT)
	else:
		focus_ring.scale = Vector2.ONE


# ---------------------------------------------------------------------------
# Last 10 seconds: dim, red frame, giant countdown watermark
# ---------------------------------------------------------------------------
func _activate_urgent() -> void:
	if _urgent_mode:
		return
	_urgent_mode = true
	_dim_background(0.25, 0.35)


func _dim_background(target_alpha: float, duration: float) -> void:
	if dim_overlay == null:
		return
	if _dim_tween != null and _dim_tween.is_valid():
		_dim_tween.kill()
	_dim_tween = null
	if duration <= 0.0:
		dim_overlay.color = Color(dim_overlay.color.r, dim_overlay.color.g, dim_overlay.color.b, target_alpha)
		return
	_dim_tween = create_tween()
	_dim_tween.tween_property(dim_overlay, "color:a", target_alpha, duration).set_trans(Tween.TRANS_SINE).set_ease(Tween.EASE_OUT)


func _apply_urgent_frame(whole: int) -> void:
	if _word_style == null:
		return
	var t := clampf(float(whole) / URGENT_SECONDS, 0.0, 1.0)
	# 金框 -> 紅框過渡：10 秒先轉一半紅，9 秒起全紅；接近 0 秒時再亮一點。
	var heat := clampf((URGENT_SECONDS + 1.0 - float(whole)) / 2.0, 0.0, 1.0)
	var red_col := Color(0.91, 0.16, 0.12, 1).lerp(Color(1.0, 0.36, 0.2, 1), 0.3 * (1.0 - t))
	_word_style.border_color = _word_style_gold_color.lerp(red_col, heat)
	_word_style.shadow_color = _word_style_gold_shadow.lerp(Color(0.9, 0.08, 0.05, 0.55), heat)
	if _word_style_gold_widths.size() >= 4:
		# 金框 5/5/5/7 → 紅框 10/10/10/12（10 秒）至 11/11/11/13（最後 3 秒）。
		var extra := roundi(float(URGENT_EXTRA_BORDER_MIN) + float(URGENT_EXTRA_BORDER_MAX - URGENT_EXTRA_BORDER_MIN) * (1.0 - t))
		_word_style.border_width_left = _word_style_gold_widths[0] + extra
		_word_style.border_width_top = _word_style_gold_widths[1] + extra
		_word_style.border_width_right = _word_style_gold_widths[2] + extra
		_word_style.border_width_bottom = _word_style_gold_widths[3] + extra
	word_card.queue_redraw()


func _reset_urgent_state(immediate: bool) -> void:
	_urgent_mode = false
	_hide_urgent_number()
	_dim_background(0.0, 0.0 if immediate else 0.25)
	if timer_ring != null and timer_ring.has_method("clear_urgent"):
		timer_ring.call("clear_urgent")
	if _word_style != null:
		_word_style.border_color = _word_style_gold_color
		_word_style.shadow_color = _word_style_gold_shadow
		if _word_style_gold_widths.size() >= 4:
			_word_style.border_width_left = _word_style_gold_widths[0]
			_word_style.border_width_top = _word_style_gold_widths[1]
			_word_style.border_width_right = _word_style_gold_widths[2]
			_word_style.border_width_bottom = _word_style_gold_widths[3]
		word_card.queue_redraw()


## 最後 3 秒：3/2/1 置中浮水印在 WordCard 內、WordLabel 底下（紅色、約 12% 透明）。
func _show_urgent_number(whole: int) -> void:
	if countdown_watermark == null:
		return
	countdown_watermark.text = str(whole)
	countdown_watermark.visible = true
	countdown_watermark.modulate = Color(1, 1, 1, WATERMARK_ALPHA)
	countdown_watermark.pivot_offset = countdown_watermark.size * 0.5
	countdown_watermark.scale = Vector2(1.18, 1.18)
	if _number_tween != null and _number_tween.is_valid():
		_number_tween.kill()
	_number_tween = create_tween()
	_number_tween.tween_property(countdown_watermark, "scale", Vector2.ONE, 0.30).set_trans(Tween.TRANS_BACK).set_ease(Tween.EASE_OUT)


func _hide_urgent_number() -> void:
	if _number_tween != null and _number_tween.is_valid():
		_number_tween.kill()
	_number_tween = null
	if countdown_watermark != null:
		countdown_watermark.visible = false
		countdown_watermark.modulate = Color(1, 1, 1, 0)


func _on_time_up() -> void:
	if _phase != Phase.PLAYING:
		return
	_phase = Phase.SETTLE
	timer_ring.call("stop_pulse")
	_hide_urgent_number()
	var am := _am()
	if am != null:
		am.call("play_sfx", "whistle")
	var tw := create_tween()
	tw.tween_interval(0.55)
	tw.tween_callback(func() -> void:
		_reset_urgent_state(true)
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


func _play_ding(pitch: float) -> void:
	var am := _am()
	if am == null or not bool(am.get("sfx_enabled")):
		return
	if _ding_player != null:
		if _ding_player.stream == null:
			var streams = am.get("_streams")
			if streams is Dictionary and (streams as Dictionary).has("ding"):
				var stream = (streams as Dictionary)["ding"]
				if stream is AudioStream:
					_ding_player.stream = stream
		if _ding_player.stream != null:
			_ding_player.pitch_scale = pitch
			_ding_player.play()
			return
	am.call("play_sfx", "ding")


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
	var top_hud := get_node_or_null("SafeMargin/MainVBox/TopHud") as Control
	if top_hud == null or top_hud.find_child("BtnWebPause", true, false) != null:
		return
	var top_left := top_hud.get_node_or_null("TopLeft") as Control
	var parent: Control = top_left if top_left != null else top_hud
	var pause_btn := Button.new()
	pause_btn.name = "BtnWebPause"
	pause_btn.focus_mode = Control.FOCUS_NONE
	pause_btn.custom_minimum_size = Vector2(68, 68)
	pause_btn.mouse_default_cursor_shape = Control.CURSOR_POINTING_HAND
	if parent == top_left:
		pause_btn.layout_mode = 1
		pause_btn.anchors_preset = 6
		pause_btn.anchor_left = 1.0
		pause_btn.anchor_top = 0.5
		pause_btn.anchor_right = 1.0
		pause_btn.anchor_bottom = 0.5
		pause_btn.offset_left = -76.0
		pause_btn.offset_top = -34.0
		pause_btn.offset_right = -8.0
		pause_btn.offset_bottom = 34.0
		pause_btn.grow_horizontal = 0
		pause_btn.grow_vertical = 2
	else:
		pause_btn.size_flags_vertical = Control.SIZE_SHRINK_CENTER
	var empty_sb := StyleBoxEmpty.new()
	pause_btn.add_theme_stylebox_override("normal", empty_sb)
	pause_btn.add_theme_stylebox_override("hover", empty_sb)
	pause_btn.add_theme_stylebox_override("pressed", empty_sb)
	if ResourceLoader.exists("res://assets/art/ui/btn-pause-royal.png"):
		var icon := TextureRect.new()
		icon.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
		icon.mouse_filter = Control.MOUSE_FILTER_IGNORE
		icon.texture = load("res://assets/art/ui/btn-pause-royal.png")
		icon.expand_mode = TextureRect.EXPAND_IGNORE_SIZE
		icon.stretch_mode = TextureRect.STRETCH_KEEP_ASPECT_CENTERED
		pause_btn.add_child(icon)
	else:
		for x_off in [-11.0, 3.0]:
			var bar := ColorRect.new()
			bar.set_anchors_and_offsets_preset(Control.PRESET_CENTER)
			bar.offset_left = x_off
			bar.offset_top = -15.0
			bar.offset_right = x_off + 8.0
			bar.offset_bottom = 15.0
			bar.mouse_filter = Control.MOUSE_FILTER_IGNORE
			bar.color = Color.WHITE
			pause_btn.add_child(bar)
	pause_btn.pressed.connect(func() -> void:
		if _pause_instance == null and (_phase == Phase.PLAYING or _phase == Phase.READY):
			_open_pause()
	)
	parent.add_child(pause_btn)
