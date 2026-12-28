extends Control

const Autoloads := preload("res://scenes/common/autoloads.gd")
const PlayFx := preload("res://scenes/common/play_fx.gd")
const UiAnim := preload("res://scenes/common/ui_anim.gd")
const Keybinds := preload("res://scenes/common/keybinds.gd")

enum Phase { READY, COUNTDOWN, PLAYING, SETTLE }

const PAUSE_SCENE_PATH := "res://scenes/06_Pause.tscn"
const RESULT_SCENE_PATH := "res://scenes/04_Result.tscn"
const WORD_FONT_MAX := 200
const WORD_FONT_MIN := 120
const URGENT_SECONDS := 10.0
const JUDGE_COOLDOWN_MS := 650
const UNDO_COOLDOWN_MS := 350
const CARD_ENTER_OFFSET := Vector2(0, 96)
const CARD_ENTER_SCALE := 0.90
const SCORE_GOLD_BG := Color(0.972, 0.776, 0.286, 1.0)

@onready var round_dots: HBoxContainer = $SafeMargin/MainVBox/TopHud/TopRight/TimerCluster/RoundPlaque/RoundDots
@onready var score_pill: PanelContainer = $SafeMargin/MainVBox/TopHud/TopCenter/ScorePill
@onready var score_value: Label = $SafeMargin/MainVBox/TopHud/TopCenter/ScorePill/ScoreRow/ScoreValue
@onready var score_delta: Label = $SafeMargin/MainVBox/TopHud/TopCenter/ScoreDelta
@onready var timer_ring: Control = $SafeMargin/MainVBox/TopHud/TopRight/TimerCluster/TimerRing

@onready var center_stage: Control = $SafeMargin/MainVBox/CenterStage
@onready var countdown_watermark: Label = $SafeMargin/MainVBox/CenterStage/WordCardWrap/WordCard/WatermarkLayer/CountdownWatermark
@onready var word_card_wrap: Control = $SafeMargin/MainVBox/CenterStage/WordCardWrap
@onready var word_card: PanelContainer = $SafeMargin/MainVBox/CenterStage/WordCardWrap/WordCard
@onready var word_label: Label = $SafeMargin/MainVBox/CenterStage/WordCardWrap/WordCard/WordLabel
@onready var mascot_sprite: TextureRect = $SafeMargin/MainVBox/CenterStage/WordCardWrap/MascotSprite
@onready var foul_stamp: Label = $SafeMargin/MainVBox/CenterStage/FoulStamp

@onready var bottom_area: Control = $SafeMargin/MainVBox/BottomArea
@onready var focus_ring: Panel = $SafeMargin/MainVBox/BottomArea/FocusRing
@onready var btn_undo: Button = %BtnUndo
@onready var btn_foul: Button = $SafeMargin/MainVBox/BottomArea/BottomActionDock/BtnFoul
@onready var btn_correct: Button = $SafeMargin/MainVBox/BottomArea/BottomActionDock/BtnCorrect
@onready var btn_skip: Button = $SafeMargin/MainVBox/BottomArea/BottomActionDock/SkipWrap/BtnSkip
@onready var skip_badge: PanelContainer = $SafeMargin/MainVBox/BottomArea/BottomActionDock/SkipWrap/SkipBadge
@onready var skip_badge_label: Label = $SafeMargin/MainVBox/BottomArea/BottomActionDock/SkipWrap/SkipBadge/SkipBadgeLabel

@onready var dim_overlay: ColorRect = $DimOverlay
@onready var foul_flash: ColorRect = $FoulFlash
@onready var spark_burst: CPUParticles2D = $SparkBurst
@onready var ready_overlay: ColorRect = $ReadyOverlay
@onready var countdown_overlay: ColorRect = $CountdownOverlay
@onready var settle_overlay: ColorRect = $SettleOverlay

var _phase: Phase = Phase.READY
var _time_left: float = 90.0
var _pause_instance: Node = null
var _curtain_ui_layer: CanvasLayer = null
var _pause_opening: bool = false
var _pause_closing: bool = false
var _pause_from_ready: bool = false
var _settling_drop: bool = false
var _streak: int = 0
var _urgent_mode: bool = false
var _last_judge_ms: int = -10000
var _last_undo_ms: int = -10000
var _navigating: bool = false

var _card_layout_ready: bool = false
var _card_home_pos: Vector2 = Vector2.ZERO
var _word_label_settings: LabelSettings = null
var _score_pill_style: StyleBoxFlat = null
var _dot_style_current: StyleBoxFlat = null
var _dot_style_done: StyleBoxFlat = null
var _dot_style_upcoming: StyleBoxFlat = null

var _fx: RefCounted = PlayFx.new()
var _card_tween: Tween = null
var _hint_tween: Tween = null
var _mascot_tween: Tween = null
var _settle_tween: Tween = null
var _mascot_generation: int = 0
var _ding_player: AudioStreamPlayer = null


func _gs() -> Node:
	return Autoloads.game_state(self)


func _am() -> Node:
	return Autoloads.audio(self)


func _curtain() -> Node:
	return Autoloads.get_curtain(self)


func _setup_curtain_ui_layer() -> void:
	_curtain_ui_layer = CanvasLayer.new()
	_curtain_ui_layer.name = "CurtainUiLayer"
	_curtain_ui_layer.layer = 105
	_curtain_ui_layer.process_mode = Node.PROCESS_MODE_ALWAYS
	add_child(_curtain_ui_layer)
	for ov in [ready_overlay, countdown_overlay, settle_overlay]:
		if ov != null and ov.get_parent() != _curtain_ui_layer:
			ov.reparent(_curtain_ui_layer, false)
			ov.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)


func _ready() -> void:
	_fx.bind(self, word_card, foul_stamp, foul_flash, dim_overlay, spark_burst, countdown_watermark)
	_fx.setup_word_style()
	_fx.setup_spark_particles()
	_setup_word_label_settings()
	_setup_team_styles()
	_setup_ding_player()
	_register_buttons()

	btn_undo.pressed.connect(_on_undo)
	btn_correct.pressed.connect(_on_correct)
	btn_foul.pressed.connect(_on_foul)
	btn_skip.pressed.connect(_on_skip)
	timer_ring.connect("second_ticked", _on_timer_second_ticked)
	ready_overlay.connect("start_requested", _start_countdown)
	countdown_overlay.connect("countdown_finished", _enter_playing)
	settle_overlay.connect("next_turn_requested", _on_next_turn)

	var web_pause := get_node_or_null("%BtnWebPause") as Button
	if web_pause != null:
		web_pause.visible = OS.has_feature("web")
		if not web_pause.pressed.is_connected(_on_web_pause_pressed):
			web_pause.pressed.connect(_on_web_pause_pressed)
	_setup_curtain_ui_layer()
	var curtain := _curtain()
	if curtain != null and curtain.has_method("hold_down_immediate"):
		curtain.call("hold_down_immediate", true)
	_capture_layout.call_deferred()
	_enter_ready()
	_refresh_ui()


func _exit_tree() -> void:
	_card_tween = Autoloads.kill_tween(_card_tween)
	_hint_tween = Autoloads.kill_tween(_hint_tween)
	_mascot_tween = Autoloads.kill_tween(_mascot_tween)
	_settle_tween = Autoloads.kill_tween(_settle_tween)
	_fx.kill_all()
	if not _navigating:
		var curtain := _curtain()
		if curtain != null and curtain.has_method("is_transitioning") and not bool(curtain.call("is_transitioning")):
			if curtain.has_method("is_down") and bool(curtain.call("is_down")) and curtain.has_method("lift"):
				curtain.call("lift", 0.20)


func _setup_word_label_settings() -> void:
	if word_label == null or word_label.label_settings == null:
		return
	_word_label_settings = word_label.label_settings.duplicate() as LabelSettings
	word_label.label_settings = _word_label_settings


func _setup_team_styles() -> void:
	if score_pill != null:
		var pill_base := score_pill.get_theme_stylebox("panel")
		if pill_base is StyleBoxFlat:
			_score_pill_style = (pill_base as StyleBoxFlat).duplicate() as StyleBoxFlat
			score_pill.add_theme_stylebox_override("panel", _score_pill_style)
	_dot_style_current = _make_dot_style(
		4, Color(1.0, 0.84, 0.30, 1.0), Color(1.0, 0.97, 0.84, 0.98), 3, Color(1.0, 0.74, 0.20, 0.76), 10, Vector2.ZERO
	)
	_dot_style_done = _make_dot_style(
		3, Color(0.86, 0.65, 0.20, 0.92), Color(0.48, 0.32, 0.06, 0.80), 2, Color(0, 0, 0, 0.30), 3, Vector2(0, 2)
	)
	_dot_style_upcoming = _make_dot_style(
		3, Color(0.04, 0.09, 0.24, 0.78), Color(0.92, 0.80, 0.48, 0.85), 2, Color(0, 0, 0, 0.30), 3, Vector2(0, 2)
	)


func _make_dot_style(
	corner: int, bg: Color, border: Color, border_w: int, shadow: Color, shadow_sz: int, shadow_off: Vector2
) -> StyleBoxFlat:
	var sb := StyleBoxFlat.new()
	sb.set_corner_radius_all(corner)
	sb.corner_detail = 8
	sb.anti_aliasing = true
	sb.anti_aliasing_size = 1.2
	sb.bg_color = bg
	sb.border_color = border
	sb.set_border_width_all(border_w)
	sb.shadow_color = shadow
	sb.shadow_size = shadow_sz
	sb.shadow_offset = shadow_off
	return sb


func _setup_ding_player() -> void:
	_ding_player = AudioStreamPlayer.new()
	_ding_player.name = "DingPlayer"
	_ding_player.volume_db = 0.0
	add_child(_ding_player)


func _register_buttons() -> void:
	if btn_undo != null:
		btn_undo.focus_mode = Control.FOCUS_NONE
	btn_foul.focus_mode = Control.FOCUS_NONE
	btn_skip.focus_mode = Control.FOCUS_NONE
	btn_correct.focus_mode = Control.FOCUS_ALL
	if focus_ring != null:
		focus_ring.visible = false


func _capture_layout() -> void:
	if word_card != null and word_card.size.x > 0.0:
		_card_home_pos = word_card.position
		word_card.pivot_offset = word_card.size * 0.5
		_card_layout_ready = true
	_fx.capture_stamp_home()


func _enter_ready() -> void:
	_phase = Phase.READY
	_streak = 0
	_card_tween = Autoloads.kill_tween(_card_tween)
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

	var tid := _current_team_id()
	var cur_round := int(gs.get("current_round")) if gs != null else 1
	var team_title := "第 %d 輪" % cur_round

	countdown_overlay.visible = false
	settle_overlay.visible = false
	var curtain := _curtain()
	if curtain != null and curtain.has_method("hold_down_immediate"):
		if not curtain.has_method("is_down") or not bool(curtain.call("is_down")):
			curtain.call("hold_down_immediate", true)
		elif curtain.has_method("set_scrim"):
			curtain.call("set_scrim", true, 0.14)
	ready_overlay.call("show_for_turn", team_title, Autoloads.load_team_tex(tid, "idle"))


func _start_countdown() -> void:
	if _phase != Phase.READY:
		return
	_phase = Phase.COUNTDOWN
	ready_overlay.visible = false
	countdown_overlay.call("play_countdown")


## 只在真正開始回合時呼叫一次 start_round()，避免 _ready() 先抽一題後重複抽題。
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
	_last_judge_ms = -10000
	_last_undo_ms = -10000
	_ensure_card_layout()
	_reset_urgent_state(true)
	_reset_card_transform()
	_refresh_ui()
	btn_correct.grab_focus()
	var curtain := _curtain()
	if curtain != null and curtain.has_method("lift"):
		curtain.call("lift", 0.32)


func _process(delta: float) -> void:
	if _phase != Phase.PLAYING or _pause_instance != null or _pause_opening or _pause_closing:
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
	if _pause_instance != null or _pause_opening or _pause_closing or _settling_drop or event.is_echo():
		return
	var act := Keybinds.match_action(event)
	if _phase == Phase.PLAYING:
		match act:
			"foul":
				get_viewport().set_input_as_handled()
				_on_foul()
			"correct":
				get_viewport().set_input_as_handled()
				_on_correct()
			"skip":
				get_viewport().set_input_as_handled()
				_on_skip()
			"undo":
				get_viewport().set_input_as_handled()
				_on_undo()
			"pause":
				get_viewport().set_input_as_handled()
				_open_pause()
	elif _phase == Phase.READY and act == "pause":
		get_viewport().set_input_as_handled()
		_open_pause()


# ---------------------------------------------------------------------------
# HUD / word / mascot refresh
# ---------------------------------------------------------------------------
func _refresh_ui() -> void:
	_refresh_team_hud()
	_refresh_score()
	_update_skip_badge()
	_refresh_undo_button()
	_refresh_word_label()
	_refresh_mascot_idle()


func _refresh_team_hud() -> void:
	var gs := _gs()
	if gs == null:
		return
	var team: Dictionary = gs.call("get_current_team")
	var team_color := _team_color(team)
	var rules: Dictionary = gs.get("rules")
	var cur_round := maxi(1, int(gs.get("current_round")))
	var total_rounds := clampi(int(rules.get("rounds_per_team", 2)), 1, 3)

	if _score_pill_style != null:
		_score_pill_style.bg_color = SCORE_GOLD_BG.lerp(team_color, 0.22)
		_score_pill_style.border_color = team_color.darkened(0.18)
		_score_pill_style.shadow_color = Color(team_color.r, team_color.g, team_color.b, 0.50)
		_score_pill_style.shadow_size = 14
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
	for i in range(round_dots.get_child_count()):
		var dot := round_dots.get_child(i) as Panel
		if dot == null:
			continue
		dot.visible = i < total_rounds
		if not dot.visible:
			continue
		var is_current := (i + 1) == cur_round
		var is_done := (i + 1) < cur_round
		var dot_size := 24.0 if is_current else 16.0
		dot.custom_minimum_size = Vector2(dot_size, dot_size)
		dot.pivot_offset = Vector2(dot_size * 0.5, dot_size * 0.5)
		dot.rotation = PI * 0.25
		var sb := _dot_style_current if is_current else (_dot_style_done if is_done else _dot_style_upcoming)
		if sb != null:
			dot.add_theme_stylebox_override("panel", sb)


func _refresh_score() -> void:
	var gs := _gs()
	var delta := int(gs.get("round_score_delta")) if gs != null else 0
	score_value.text = "−%d" % absi(delta) if delta < 0 else str(delta)


func _refresh_word_label() -> void:
	var gs := _gs()
	var cur_word := str(gs.get("current_word")) if gs != null else ""
	_update_word_label(cur_word)


func _update_word_label(word: String) -> void:
	if word_label == null:
		return
	var display := word if not word.is_empty() else "準備開始"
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
	return str(team.get("id", "lion"))


func _refresh_mascot_idle() -> void:
	_mascot_generation += 1
	_mascot_tween = Autoloads.kill_tween(_mascot_tween)
	if mascot_sprite == null:
		return
	mascot_sprite.scale = Vector2.ONE
	mascot_sprite.rotation = 0.0
	mascot_sprite.texture = Autoloads.load_team_tex(_current_team_id(), "idle")


func _flash_mascot(pose: String, duration: float) -> void:
	_mascot_generation += 1
	var gen := _mascot_generation
	if mascot_sprite == null:
		return
	var tex := Autoloads.load_team_tex(_current_team_id(), pose)
	if tex != null:
		mascot_sprite.texture = tex
	var wiggle_deg := -5.0 if pose == "foul" else (4.0 if pose == "skip" else 0.0)
	_mascot_tween = UiAnim.pop_spring(
		self,
		mascot_sprite,
		UiAnim.POP_LIGHT_SCALE,
		UiAnim.POP_LIGHT_DUR,
		_mascot_tween,
		wiggle_deg
	)
	if duration <= 0.0:
		return
	await get_tree().create_timer(duration).timeout
	if not is_instance_valid(self) or mascot_sprite == null:
		return
	if gen == _mascot_generation:
		mascot_sprite.texture = Autoloads.load_team_tex(_current_team_id(), "idle")
		mascot_sprite.rotation = 0.0


func _update_skip_badge() -> void:
	var gs := _gs()
	var rules: Dictionary = gs.get("rules") if gs != null else {}
	var max_skips := int(rules.get("max_skips", 3))
	var skip_left := int(gs.get("skip_left")) if gs != null else 3
	var exhausted := max_skips >= 0 and (max_skips == 0 or skip_left <= 0)
	if skip_badge_label != null:
		skip_badge_label.text = "∞" if max_skips < 0 else ("×0" if exhausted else "×%d" % skip_left)
	if btn_skip != null:
		btn_skip.disabled = exhausted
		btn_skip.modulate = Color(0.55, 0.55, 0.55, 0.85) if exhausted else Color.WHITE


# ---------------------------------------------------------------------------
# Judgment handlers
# ---------------------------------------------------------------------------
func _try_consume_judge_cooldown() -> bool:
	var now_ms := Time.get_ticks_msec()
	if now_ms - _last_judge_ms < JUDGE_COOLDOWN_MS:
		return false
	_last_judge_ms = now_ms
	return true


func _trigger_judge_fx(
	btn: Control,
	pose: String,
	mascot_dur: float,
	flash_tint: Color,
	stamp_text: String,
	stamp_fill: Color,
	stamp_outline: Color
) -> void:
	_fx.bounce_button(btn)
	_flash_mascot(pose, mascot_dur)
	_fx.trigger_action_flash(flash_tint)
	if not stamp_text.is_empty():
		_fx.show_action_stamp(stamp_text, stamp_fill, stamp_outline, -10.0)
	_show_undo_hint()
	_shake_card_for_action()


func _on_correct() -> void:
	if _phase != Phase.PLAYING or not _try_consume_judge_cooldown():
		return
	_ensure_card_layout()
	var gs := _gs()
	if gs == null:
		return

	var pitch := minf(1.3, 1.0 + 0.05 * float(_streak))
	_streak += 1
	_play_ding(pitch)

	gs.call("judge_correct")
	_refresh_score()
	_fx.burst_sparks(score_pill)
	_trigger_judge_fx(
		btn_correct,
		"correct",
		0.8,
		Color(0.14, 0.88, 0.42),
		"+1",
		Color(0.22, 0.92, 0.44, 0.96),
		Color(0.03, 0.28, 0.10, 0.96)
	)


func _on_foul() -> void:
	if _phase != Phase.PLAYING or not _try_consume_judge_cooldown():
		return
	var gs := _gs()
	if gs == null:
		return
	_streak = 0
	var rules: Dictionary = gs.get("rules")
	var penalty := int(rules.get("foul_penalty", -1))
	gs.call("judge_foul")
	_refresh_score()

	Autoloads.play_sfx(self, "foul")
	var stamp_text := "−%d" % absi(penalty) if penalty < 0 else ""
	_trigger_judge_fx(
		btn_foul,
		"foul",
		0.65,
		Color(0.96, 0.06, 0.04),
		stamp_text,
		Color(0.95, 0.18, 0.13, 0.92),
		Color(0.35, 0.03, 0.04, 0.95)
	)


func _on_skip() -> void:
	if _phase != Phase.PLAYING or not _try_consume_judge_cooldown():
		return
	var gs := _gs()
	if gs == null or not bool(gs.call("judge_skip")):
		Autoloads.play_sfx(self, "foul", -6.0)
		return
	_streak = 0
	Autoloads.play_sfx(self, "whoosh")
	_fx.bounce_badge(skip_badge)
	_update_skip_badge()
	_trigger_judge_fx(
		btn_skip,
		"skip",
		0.6,
		Color(0.98, 0.72, 0.14),
		"PASS",
		Color(1.0, 0.78, 0.22, 0.96),
		Color(0.32, 0.16, 0.02, 0.96)
	)


func _on_undo() -> void:
	if _phase != Phase.PLAYING:
		return
	var now_ms := Time.get_ticks_msec()
	if now_ms - _last_undo_ms < UNDO_COOLDOWN_MS:
		return
	var gs := _gs()
	if gs != null and bool(gs.call("undo_last")):
		_last_undo_ms = now_ms
		_last_judge_ms = -10000
		_streak = 0
		_hide_undo_hint()
		Autoloads.play_sfx(self, "tap")
		_ensure_card_layout()
		_card_tween = Autoloads.kill_tween(_card_tween)
		_reset_card_transform()
		_refresh_ui()
		_pop_in_new_card()


# ---------------------------------------------------------------------------
# Card transitions
# ---------------------------------------------------------------------------
func _ensure_card_layout() -> void:
	if not _card_layout_ready:
		_capture_layout()


func _reset_card_transform() -> void:
	if not _card_layout_ready:
		return
	word_card.position = _card_home_pos
	word_card.scale = Vector2.ONE
	word_card.rotation = 0.0
	word_card.modulate = Color.WHITE
	word_card.visible = true


func _pop_in_new_card(delay: float = 0.0, offset: Vector2 = CARD_ENTER_OFFSET, start_scale: float = CARD_ENTER_SCALE) -> void:
	_card_tween = Autoloads.kill_tween(_card_tween)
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


func _shake_card_for_action() -> void:
	_ensure_card_layout()
	_card_tween = Autoloads.kill_tween(_card_tween)
	if not _card_layout_ready:
		_after_action_shake()
		return
	word_card.position = _card_home_pos
	_card_tween = create_tween()
	for off in [-28.0, 24.0, -16.0, 9.0, 0.0]:
		_card_tween.tween_property(word_card, "position:x", _card_home_pos.x + off, 0.045)
	_card_tween.tween_callback(_after_action_shake)


func _after_action_shake() -> void:
	if not _card_layout_ready:
		return
	word_card.position = _card_home_pos
	word_card.rotation = 0.0
	_refresh_team_hud()
	_refresh_score()
	_update_skip_badge()
	_refresh_word_label()
	_pop_in_new_card()


# ---------------------------------------------------------------------------
# Undo hint / focus ring (kept for W206 test compatibility)
# ---------------------------------------------------------------------------
func _refresh_undo_button() -> void:
	if btn_undo == null:
		return
	var gs := _gs()
	var can_undo := gs != null and bool(gs.call("can_undo"))
	btn_undo.disabled = not can_undo
	btn_undo.modulate = Color(1, 1, 1, 1.0 if can_undo else 0.32)


func _show_undo_hint() -> void:
	_refresh_undo_button()
	if btn_undo == null or btn_undo.disabled:
		return
	_hint_tween = UiAnim.pop_spring(self, btn_undo, UiAnim.POP_LIGHT_SCALE, UiAnim.POP_LIGHT_DUR, _hint_tween)


func _hide_undo_hint() -> void:
	_hint_tween = Autoloads.kill_tween(_hint_tween)
	if btn_undo != null:
		btn_undo.scale = Vector2.ONE
	_refresh_undo_button()


func _on_action_focus_entered(_btn: Control) -> void:
	if focus_ring != null:
		focus_ring.visible = false


func _on_action_focus_exited(_btn: Control) -> void:
	if focus_ring != null:
		focus_ring.visible = false


# ---------------------------------------------------------------------------
# Last 10 seconds urgent state (forwarding wrappers kept for W206 tests)
# ---------------------------------------------------------------------------
func _activate_urgent() -> void:
	if _urgent_mode:
		return
	_urgent_mode = true
	_fx.dim_background(0.25, 0.35)


func _apply_urgent_frame(whole: int) -> void:
	_fx.apply_urgent_frame(whole)


func _reset_urgent_state(immediate: bool) -> void:
	_urgent_mode = false
	_fx.hide_urgent_number()
	_fx.dim_background(0.0, 0.0 if immediate else 0.25)
	if timer_ring != null and timer_ring.has_method("clear_urgent"):
		timer_ring.call("clear_urgent")
	_fx.reset_urgent_frame()


func _show_urgent_number(whole: int) -> void:
	_fx.show_urgent_number(whole)


func _hide_urgent_number() -> void:
	_fx.hide_urgent_number()


# ---------------------------------------------------------------------------
# Turn end / settle / pause / audio
# ---------------------------------------------------------------------------
func _on_time_up() -> void:
	if _phase != Phase.PLAYING:
		return
	_phase = Phase.SETTLE
	timer_ring.call("stop_pulse")
	_hide_urgent_number()
	Autoloads.play_sfx(self, "whistle")
	_settle_tween = Autoloads.kill_tween(_settle_tween)
	_run_settle_sequence()


func _run_settle_sequence() -> void:
	_settling_drop = true
	if DisplayServer.get_name() != "headless":
		await get_tree().create_timer(0.45).timeout
		if not is_instance_valid(self) or _navigating:
			_settling_drop = false
			return
		var curtain := _curtain()
		if curtain != null and curtain.has_method("drop_and_hold"):
			await curtain.call("drop_and_hold", 0.34, true)
		if not is_instance_valid(self) or _navigating:
			_settling_drop = false
			return
	_settling_drop = false
	_reset_urgent_state(true)
	Autoloads.play_sfx(self, "settle")
	_show_settle_overlay()


func _show_settle_overlay() -> void:
	var gs := _gs()
	var rules: Dictionary = gs.get("rules") if gs != null else {}
	var tid := _current_team_id()
	var delta_score := int(gs.get("round_score_delta")) if gs != null else 0
	var r_ok := int(gs.get("round_ok")) if gs != null else 0
	var r_skip := int(gs.get("round_skip")) if gs != null else 0
	var r_foul := int(gs.get("round_foul")) if gs != null else 0
	var sign_str := "+" if delta_score >= 0 else ""
	var stats_text := "答對 %d · 跳過 %d · 犯規 %d · 本輪 %s%d" % [r_ok, r_skip, r_foul, sign_str, delta_score]
	var active_count := int(gs.get("active_team_count")) if gs != null else 4
	var turn_idx := int(gs.get("turn_index")) if gs != null else 0
	var total_turns := active_count * int(rules.get("rounds_per_team", 2))
	var next_label := "查看結果" if (turn_idx + 1 >= total_turns) else "下一隊"
	settle_overlay.call("show_summary", Autoloads.load_team_tex(tid, "correct"), stats_text, next_label)


func _on_next_turn() -> void:
	if _phase != Phase.SETTLE or _navigating:
		return
	var gs := _gs()
	if gs != null and bool(gs.call("advance_turn")):
		_enter_ready()
		_refresh_ui()
	else:
		_navigating = true
		Autoloads.change_scene(self, RESULT_SCENE_PATH)


func _open_pause() -> void:
	if _pause_instance != null or _pause_opening or _pause_closing or _settling_drop or _navigating:
		return
	if not ResourceLoader.exists(PAUSE_SCENE_PATH):
		return
	_pause_from_ready = (_phase == Phase.READY)
	if _pause_from_ready:
		ready_overlay.visible = false
		var curtain := _curtain()
		if curtain != null and curtain.has_method("hold_down_immediate"):
			curtain.call("hold_down_immediate", true)
	else:
		_pause_opening = true
		var curtain := _curtain()
		if curtain != null and curtain.has_method("drop_and_hold"):
			await curtain.call("drop_and_hold", 0.24, true)
		_pause_opening = false
		if not is_instance_valid(self) or _navigating:
			return
	var packed: PackedScene = load(PAUSE_SCENE_PATH)
	if packed == null:
		if _pause_from_ready:
			ready_overlay.visible = true
			ready_overlay.call("focus_primary")
		return
	_pause_instance = packed.instantiate()
	if _pause_instance.has_signal("resumed"):
		_pause_instance.connect("resumed", _on_pause_resumed)
	if _pause_instance.has_signal("restarted"):
		_pause_instance.connect("restarted", func() -> void: _navigating = true)
	if _pause_instance.has_signal("back_home_requested"):
		_pause_instance.connect("back_home_requested", func() -> void: _navigating = true)
	_pause_instance.tree_exited.connect(func() -> void:
		_pause_instance = null
	)
	var mount: Node = _curtain_ui_layer if _curtain_ui_layer != null else self
	mount.add_child(_pause_instance)


func _on_pause_resumed() -> void:
	if not is_instance_valid(self) or _navigating:
		return
	if _pause_from_ready and _phase == Phase.READY:
		ready_overlay.visible = true
		ready_overlay.call("focus_primary")
	elif _phase == Phase.PLAYING:
		_pause_closing = true
		var curtain := _curtain()
		if curtain != null and curtain.has_method("lift"):
			await curtain.call("lift", 0.28)
		_pause_closing = false
		if is_instance_valid(self) and _phase == Phase.PLAYING and not _navigating:
			btn_correct.call_deferred("grab_focus")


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
			if am.has_method("get_sfx_volume_db"):
				_ding_player.volume_db = float(am.call("get_sfx_volume_db"))
			_ding_player.play()
			return
	am.call("play_sfx", "ding")


func _on_web_pause_pressed() -> void:
	if _pause_instance == null and not _pause_opening and not _pause_closing and not _settling_drop and (_phase == Phase.PLAYING or _phase == Phase.READY):
		_open_pause()
