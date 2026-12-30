extends Control

const Autoloads := preload("res://scenes/common/autoloads.gd")
const ConsoleDetent := preload("res://scenes/components/ConsoleDetent.gd")
const ConsoleRockerSwitch := preload("res://scenes/components/ConsoleRockerSwitch.gd")
const ConsoleFader := preload("res://scenes/components/ConsoleFader.gd")
const Keybinds := preload("res://scenes/common/keybinds.gd")

signal closed

# 與 ConfigStore 合法範圍對齊（手機控制頁與電視設定共用同一組值）。
const TURN_SECONDS_OPTIONS: Array[int] = [60, 90, 120]
const ROUNDS_OPTIONS: Array[int] = [1, 2, 3]
const SKIPS_OPTIONS: Array[int] = [0, 1, 3, 5]
const FOUL_OPTIONS: Array[int] = [0, -1]

# 1920x1080 backstage-control-royal.webp v4 實測精準座標
const REF_W := 1920.0
const REF_H := 1080.0
const OLED_QUAD_PX := [
	Vector2(1290.0, 662.0),
	Vector2(1674.0, 662.0),
	Vector2(1794.0, 964.0),
	Vector2(1338.0, 964.0),
]

@onready var btn_web_close: Button = %BtnWebClose
@onready var rules_box: Control = %RulesBox
@onready var audio_bay: Control = %AudioBay
@onready var oled_sub_viewport: SubViewport = %OledSubViewport
@onready var oled_quad: Control = %OledQuad

@onready var screen_header: Label = %ScreenHeader
@onready var screen_menu_view: VBoxContainer = %ScreenMenuView
@onready var btn_resync: Button = %BtnResync
@onready var word_count_label: Label = %WordCountLabel
@onready var btn_keybinds: Button = %BtnKeybinds

@onready var qr_modal_overlay: Control = %QrModalOverlay
@onready var qr_frame: Control = %QrFrame
@onready var qr_texture: TextureRect = %QrTexture
@onready var qr_hint_label: Label = %QrHintLabel
@onready var url_label: Label = %UrlLabel
@onready var qr_offline_label: Label = %QrOfflineLabel
@onready var btn_close_qr: Button = %BtnCloseQr

@onready var keybinds_view: VBoxContainer = %KeybindsView
@onready var keybinds_list: VBoxContainer = %KeybindsList
@onready var btn_reset_keys: Button = %BtnResetKeys
@onready var btn_close_keys: Button = %BtnCloseKeys

var _is_web := false
var _opened_msec := 0
var _closing := false

var _detent_time: Control = null
var _detent_rounds: Control = null
var _detent_skips: Control = null
var _rocker_foul: Control = null
var _fader_bgm: Control = null
var _fader_sfx: Control = null

var _keybind_buttons: Dictionary = {}  # action_id -> Button
var _capturing_action: String = ""
var _last_sfx_preview_msec: int = 0


func _gs() -> Node:
	return Autoloads.game_state(self)


func _am() -> Node:
	return Autoloads.audio(self)


func _ffx() -> Node:
	return Autoloads.focus_fx(self)


func _curtain() -> Node:
	return Autoloads.get_node_safe(self, "SceneCurtain")


func _ready() -> void:
	_is_web = OS.has_feature("web")
	_opened_msec = Time.get_ticks_msec()

	var ffx := _ffx()
	if ffx != null and ffx.has_method("register_button"):
		ffx.call("register_button", btn_resync)
		ffx.call("register_button", btn_keybinds)
		ffx.call("register_button", btn_close_qr)
		ffx.call("register_button", btn_reset_keys)
		ffx.call("register_button", btn_close_keys)

	if oled_quad != null and oled_sub_viewport != null and oled_quad.has_method("setup_viewport"):
		var corners := PackedVector2Array(OLED_QUAD_PX)
		oled_quad.call("setup_viewport", oled_sub_viewport, corners)

	_build_console_detents()
	_build_console_faders()
	_build_keybind_rows()
	_wire_console_focus_neighbors()

	btn_resync.pressed.connect(_on_edit_wordbank_pressed)
	btn_keybinds.pressed.connect(_open_keybinds_view)
	btn_close_qr.pressed.connect(_close_qr_modal)
	btn_reset_keys.pressed.connect(_on_reset_keybinds_pressed)
	btn_close_keys.pressed.connect(_close_keybinds_view)
	if btn_web_close != null:
		btn_web_close.pressed.connect(_close_modal)

	var gs := _gs()
	if gs != null and gs.has_signal("state_changed") and not gs.is_connected("state_changed", _on_game_state_changed):
		gs.connect("state_changed", _on_game_state_changed)
	var store := Autoloads.get_node_safe(self, "ConfigStore")
	if store != null and store.has_signal("changed") and not store.is_connected("changed", _on_config_changed):
		store.connect("changed", _on_config_changed)

	btn_resync.text = ""
	btn_keybinds.text = ""
	_set_web_close_visible(_is_web)
	_show_screen_view("menu")
	_refresh_rule_labels()
	_refresh_sound_faders()
	_refresh_word_count()

	btn_resync.grab_focus()


func _exit_tree() -> void:
	var gs := _gs()
	if gs != null and gs.has_signal("state_changed") and gs.is_connected("state_changed", _on_game_state_changed):
		gs.disconnect("state_changed", _on_game_state_changed)
	var store := Autoloads.get_node_safe(self, "ConfigStore")
	if store != null and store.has_signal("changed") and store.is_connected("changed", _on_config_changed):
		store.disconnect("changed", _on_config_changed)


# ---------------------------------------------------------------------------
# Place Controls Exactly Over v4 Full-Screen Baked Console Hardware
# ---------------------------------------------------------------------------
func _anchor_rect(ctrl: Control, x1: float, y1: float, x2: float, y2: float) -> void:
	ctrl.anchor_left = x1 / REF_W
	ctrl.anchor_top = y1 / REF_H
	ctrl.anchor_right = x2 / REF_W
	ctrl.anchor_bottom = y2 / REF_H
	ctrl.offset_left = 0.0
	ctrl.offset_top = 0.0
	ctrl.offset_right = 0.0
	ctrl.offset_bottom = 0.0


func _build_console_detents() -> void:
	if rules_box == null:
		return
	for child in rules_box.get_children():
		child.queue_free()

	# Plate 1: 每回合秒數（實測凹槽 x=416..643, cy=662.5）
	_detent_time = ConsoleDetent.new()
	_detent_time.name = "DetentTurnSeconds"
	_detent_time.call("configure", "每回合秒數", PackedStringArray(["60秒", "90秒", "120秒"]), 1)
	_detent_time.call("enable_baked_slot_mode", Rect2(0.05, 0.22, 0.90, 0.16))
	_detent_time.connect("index_changed", _on_time_detent_changed)
	rules_box.add_child(_detent_time)
	_anchor_rect(_detent_time, 404.0, 650.0, 656.0, 692.0)

	# Plate 2: 回合數（實測凹槽 x=395..624, cy=749.0）
	_detent_rounds = ConsoleDetent.new()
	_detent_rounds.name = "DetentRounds"
	_detent_rounds.call("configure", "回合數", PackedStringArray(["1輪", "2輪", "3輪"]), 1)
	_detent_rounds.call("enable_baked_slot_mode", Rect2(0.05, 0.21, 0.90, 0.14))
	_detent_rounds.connect("index_changed", _on_rounds_detent_changed)
	rules_box.add_child(_detent_rounds)
	_anchor_rect(_detent_rounds, 383.0, 735.0, 636.0, 785.0)

	# Plate 3: 跳過次數（實測凹槽 x=372..609, cy=849.0）
	_detent_skips = ConsoleDetent.new()
	_detent_skips.name = "DetentMaxSkips"
	_detent_skips.call("configure", "跳過次數", PackedStringArray(["停用", "1次", "3次", "5次"]), 2)
	_detent_skips.call("enable_baked_slot_mode", Rect2(0.05, 0.20, 0.90, 0.13))
	_detent_skips.connect("index_changed", _on_skips_detent_changed)
	rules_box.add_child(_detent_skips)
	_anchor_rect(_detent_skips, 360.0, 835.0, 622.0, 888.0)

	# Plate 4: 犯規扣分 ON/OFF 翹板開關（實測凹框 x=492..598, y=936..994；左側留白蝕刻狀態）
	_rocker_foul = ConsoleRockerSwitch.new()
	_rocker_foul.name = "RockerFoulPenalty"
	_rocker_foul.connect("toggled_state", _on_foul_rocker_toggled)
	rules_box.add_child(_rocker_foul)
	_anchor_rect(_rocker_foul, 430.0, 934.0, 600.0, 996.0)


func _build_console_faders() -> void:
	if audio_bay == null:
		return
	for child in audio_bay.get_children():
		child.queue_free()

	# BGM 區（Control 矩形 x=780..956, y=680..1015；實測軌道與 LED 中心線）
	_fader_bgm = ConsoleFader.new()
	_fader_bgm.name = "FaderBGM"
	_fader_bgm.call("configure", "BGM", null, 80)
	_fader_bgm.call(
		"enable_baked_slot_mode",
		Vector2(840.0 - 780.0, 705.0 - 680.0),
		Vector2(828.0 - 780.0, 955.0 - 680.0),
		Vector2(906.0 - 780.0, 705.0 - 680.0),
		Vector2(900.0 - 780.0, 955.0 - 680.0),
		18.0,
		Vector2(176.0, 335.0)
	)
	_fader_bgm.connect("volume_changed", _on_bgm_volume_changed)
	audio_bay.add_child(_fader_bgm)
	_anchor_rect(_fader_bgm, 780.0, 680.0, 956.0, 1015.0)

	# SFX 區（Control 矩形 x=1030..1218, y=680..1015；實測軌道與 LED 中心線）
	_fader_sfx = ConsoleFader.new()
	_fader_sfx.name = "FaderSFX"
	_fader_sfx.call("configure", "SFX", null, 80)
	_fader_sfx.call(
		"enable_baked_slot_mode",
		Vector2(1078.0 - 1030.0, 705.0 - 680.0),
		Vector2(1093.0 - 1030.0, 955.0 - 680.0),
		Vector2(1146.0 - 1030.0, 705.0 - 680.0),
		Vector2(1170.5 - 1030.0, 955.0 - 680.0),
		18.0,
		Vector2(188.0, 335.0)
	)
	_fader_sfx.connect("volume_changed", _on_sfx_volume_changed)
	audio_bay.add_child(_fader_sfx)
	_anchor_rect(_fader_sfx, 1030.0, 680.0, 1218.0, 1015.0)


func _build_keybind_rows() -> void:
	if keybinds_list == null:
		return
	for child in keybinds_list.get_children():
		child.queue_free()
	_keybind_buttons.clear()

	var row_normal := StyleBoxFlat.new()
	row_normal.bg_color = Color(0.055, 0.135, 0.255, 0.80)
	row_normal.border_color = Color(0.32, 0.68, 0.92, 0.55)
	row_normal.set_border_width_all(2)
	row_normal.set_corner_radius_all(14)
	row_normal.content_margin_left = 26.0
	row_normal.content_margin_right = 26.0
	row_normal.content_margin_top = 4.0
	row_normal.content_margin_bottom = 4.0

	var row_focus := row_normal.duplicate() as StyleBoxFlat
	row_focus.bg_color = Color(0.14, 0.26, 0.44, 0.96)
	row_focus.border_color = Color(1.0, 0.86, 0.36, 1.0)
	row_focus.set_border_width_all(4)

	var actions := Keybinds.get_actions()
	for i in range(actions.size()):
		var item: Dictionary = actions[i]
		var aid: String = str(item["id"])
		var btn := Button.new()
		btn.name = "Keybind_" + aid
		btn.size_flags_horizontal = Control.SIZE_EXPAND_FILL
		btn.size_flags_vertical = Control.SIZE_EXPAND_FILL
		btn.custom_minimum_size = Vector2(0, 82)
		btn.mouse_default_cursor_shape = Control.CURSOR_POINTING_HAND
		btn.alignment = HORIZONTAL_ALIGNMENT_LEFT
		btn.add_theme_font_size_override("font_size", 36)
		btn.add_theme_color_override("font_color", Color(0.95, 0.98, 1.0, 1.0))
		btn.add_theme_stylebox_override("normal", row_normal)
		btn.add_theme_stylebox_override("hover", row_focus)
		btn.add_theme_stylebox_override("pressed", row_focus)
		btn.add_theme_stylebox_override("focus", row_focus)
		btn.pressed.connect(_start_key_capture.bind(aid))
		keybinds_list.add_child(btn)
		_keybind_buttons[aid] = btn
	_refresh_keybind_rows()


func _wire_console_focus_neighbors() -> void:
	var left_ctrls: Array[Control] = [_detent_time, _detent_rounds, _detent_skips, _rocker_foul]
	for i in range(left_ctrls.size()):
		var d := left_ctrls[i]
		if d == null:
			continue
		if i > 0 and left_ctrls[i - 1] != null:
			d.focus_neighbor_top = d.get_path_to(left_ctrls[i - 1])
		if i < left_ctrls.size() - 1 and left_ctrls[i + 1] != null:
			d.focus_neighbor_bottom = d.get_path_to(left_ctrls[i + 1])
		if _fader_bgm != null:
			d.focus_neighbor_right = d.get_path_to(_fader_bgm)

	if _fader_bgm != null:
		if _detent_time != null:
			_fader_bgm.focus_neighbor_left = _fader_bgm.get_path_to(_detent_time)
		if _fader_sfx != null:
			_fader_bgm.focus_neighbor_right = _fader_bgm.get_path_to(_fader_sfx)
	if _fader_sfx != null:
		if _fader_bgm != null:
			_fader_sfx.focus_neighbor_left = _fader_sfx.get_path_to(_fader_bgm)
		if btn_resync != null:
			_fader_sfx.focus_neighbor_right = _fader_sfx.get_path_to(btn_resync)

	if btn_resync != null and btn_keybinds != null:
		btn_resync.focus_neighbor_bottom = btn_resync.get_path_to(btn_keybinds)
		btn_keybinds.focus_neighbor_top = btn_keybinds.get_path_to(btn_resync)
		if _fader_sfx != null:
			btn_resync.focus_neighbor_left = btn_resync.get_path_to(_fader_sfx)
			btn_keybinds.focus_neighbor_left = btn_keybinds.get_path_to(_fader_sfx)


# ---------------------------------------------------------------------------
# Right Digital OLED Screen View Switching (Projected Inside SubViewport)
# ---------------------------------------------------------------------------
func _show_screen_view(mode: String) -> void:
	_capturing_action = ""
	if screen_menu_view != null:
		screen_menu_view.visible = (mode == "menu")
	if qr_modal_overlay != null:
		qr_modal_overlay.visible = (mode == "qr")
	if keybinds_view != null:
		keybinds_view.visible = (mode == "keys")
	if screen_header != null:
		match mode:
			"qr":
				screen_header.text = "後台系統  ● 掃碼連線"
				screen_header.add_theme_color_override("font_color", Color(1.0, 0.85, 0.34, 0.98))
			"keys":
				screen_header.text = "後台系統  ● 快捷鍵設定"
				screen_header.add_theme_color_override("font_color", Color(0.52, 0.88, 1.0, 0.98))
			_:
				screen_header.text = "後台系統  ● READY"
				screen_header.add_theme_color_override("font_color", Color(0.56, 0.94, 0.74, 0.98))


func _open_qr_modal() -> void:
	_show_screen_view("qr")
	_refresh_wordbank_qr()
	if btn_close_qr != null:
		btn_close_qr.grab_focus()


func _close_qr_modal() -> void:
	Autoloads.play_sfx(self, "tap")
	_show_screen_view("menu")
	if btn_resync != null:
		btn_resync.grab_focus()


func _open_keybinds_view() -> void:
	Autoloads.play_sfx(self, "tap")
	_show_screen_view("keys")
	_refresh_keybind_rows()
	var actions := Keybinds.get_actions()
	if not actions.is_empty():
		var first_id: String = str(actions[0]["id"])
		var b: Button = _keybind_buttons.get(first_id, null)
		if b != null:
			b.grab_focus()


func _close_keybinds_view() -> void:
	Autoloads.play_sfx(self, "tap")
	_show_screen_view("menu")
	if btn_keybinds != null:
		btn_keybinds.grab_focus()


func _start_key_capture(action_id: String) -> void:
	Autoloads.play_sfx(self, "tap")
	_capturing_action = action_id
	_refresh_keybind_rows()


func _on_reset_keybinds_pressed() -> void:
	Autoloads.play_sfx(self, "tap")
	_capturing_action = ""
	Keybinds.reset_defaults()
	_refresh_keybind_rows()


func _refresh_keybind_rows() -> void:
	for item in Keybinds.get_actions():
		var aid: String = str(item["id"])
		var lbl: String = str(item["label"])
		var b: Button = _keybind_buttons.get(aid, null)
		if b == null:
			continue
		if _capturing_action == aid:
			b.text = "%s    [ 請按任意鍵... ]" % lbl
			b.add_theme_color_override("font_color", Color(1.0, 0.86, 0.32, 1.0))
		else:
			var key_name := Keybinds.format_key(Keybinds.get_keycode(aid))
			var tag := " (自訂)" if Keybinds.is_custom(aid) else ""
			b.text = "%s    [ %s ]%s" % [lbl, key_name, tag]
			b.add_theme_color_override("font_color", Color(0.95, 0.98, 1.0, 1.0))


func _refresh_wordbank_qr() -> void:
	if _is_web:
		if qr_frame != null:
			qr_frame.visible = false
		if qr_hint_label != null:
			qr_hint_label.visible = false
		if url_label != null:
			url_label.visible = false
		if qr_offline_label != null:
			qr_offline_label.visible = false
		if qr_texture != null:
			qr_texture.texture = null
		return

	var control := Autoloads.get_node_safe(self, "LocalControlServer")
	var running: bool = (
		control != null
		and control.has_method("is_running")
		and bool(control.call("is_running"))
	)
	if qr_frame != null:
		qr_frame.visible = running
	if qr_hint_label != null:
		qr_hint_label.visible = running
	if url_label != null:
		url_label.visible = running
	if qr_offline_label != null:
		qr_offline_label.visible = not running
	if not running:
		if qr_texture != null:
			qr_texture.texture = null
		if url_label != null:
			url_label.text = ""
		return

	var url: String = str(control.call("control_url")) if control.has_method("control_url") else ""
	if url_label != null:
		url_label.text = url
	var qr := Autoloads.get_node_safe(self, "QrGenerator")
	if qr != null and qr.has_method("generate_texture") and not url.is_empty():
		if qr_texture != null:
			qr_texture.texture = qr.call("generate_texture", url, 280)
	else:
		if qr_texture != null:
			qr_texture.texture = null


# ---------------------------------------------------------------------------
# Rules Detent & Rocker Switch Handlers
# ---------------------------------------------------------------------------
func _nearest_idx(options: Array[int], val: int) -> int:
	var best_idx := 0
	var best_dist := 1 << 30
	for i in range(options.size()):
		var d := absi(options[i] - val)
		if d < best_dist:
			best_dist = d
			best_idx = i
	return best_idx


func _refresh_rule_labels() -> void:
	var gs := _gs()
	if gs == null:
		return
	var r: Dictionary = gs.get("rules")
	var sec := int(r.get("round_seconds", 90))
	var rounds := int(r.get("rounds_per_team", 2))
	var skips := int(r.get("max_skips", 3))
	var foul := int(r.get("foul_penalty", -1))

	if _detent_time != null:
		_detent_time.call("set_selected_index", _nearest_idx(TURN_SECONDS_OPTIONS, sec), false)
	if _detent_rounds != null:
		_detent_rounds.call("set_selected_index", _nearest_idx(ROUNDS_OPTIONS, rounds), false)
	if _detent_skips != null:
		var skip_val := 5 if skips < 0 else skips
		_detent_skips.call("set_selected_index", _nearest_idx(SKIPS_OPTIONS, skip_val), false)
	if _rocker_foul != null:
		_rocker_foul.call("set_on", foul < 0, false)


func _refresh_word_count() -> void:
	if word_count_label == null:
		return
	var gs := _gs()
	var words: PackedStringArray = gs.get("words") if gs != null else PackedStringArray()
	word_count_label.text = "%d 題" % words.size()


func _on_time_detent_changed(idx: int) -> void:
	Autoloads.play_sfx(self, "tap")
	var gs := _gs()
	if gs != null and gs.has_method("set_rule") and idx >= 0 and idx < TURN_SECONDS_OPTIONS.size():
		gs.call("set_rule", "round_seconds", TURN_SECONDS_OPTIONS[idx])


func _on_rounds_detent_changed(idx: int) -> void:
	Autoloads.play_sfx(self, "tap")
	var gs := _gs()
	if gs != null and gs.has_method("set_rule") and idx >= 0 and idx < ROUNDS_OPTIONS.size():
		gs.call("set_rule", "rounds_per_team", ROUNDS_OPTIONS[idx])


func _on_skips_detent_changed(idx: int) -> void:
	Autoloads.play_sfx(self, "tap")
	var gs := _gs()
	if gs != null and gs.has_method("set_rule") and idx >= 0 and idx < SKIPS_OPTIONS.size():
		gs.call("set_rule", "max_skips", SKIPS_OPTIONS[idx])


func _on_foul_rocker_toggled(is_on: bool) -> void:
	Autoloads.play_sfx(self, "tap")
	var gs := _gs()
	if gs != null and gs.has_method("set_rule"):
		gs.call("set_rule", "foul_penalty", -1 if is_on else 0)


func _on_game_state_changed() -> void:
	_refresh_rule_labels()
	_refresh_word_count()


func _on_config_changed(keys: Array) -> void:
	if keys.has("sound_on"):
		_refresh_sound_faders()
	_refresh_rule_labels()


# ---------------------------------------------------------------------------
# Audio Mixer Fader Handlers & Sync
# ---------------------------------------------------------------------------
func _refresh_sound_faders() -> void:
	var am := _am()
	if am == null:
		return
	var bgm_vol := int(am.get("bgm_volume")) if am.get("bgm_volume") != null else (80 if bool(am.get("bgm_enabled")) else 0)
	var sfx_vol := int(am.get("sfx_volume")) if am.get("sfx_volume") != null else (80 if bool(am.get("sfx_enabled")) else 0)
	var bgm_on := bool(am.get("bgm_enabled"))
	var sfx_on := bool(am.get("sfx_enabled"))
	if _fader_bgm != null:
		_fader_bgm.call("set_volume_state", bgm_vol, bgm_on)
	if _fader_sfx != null:
		_fader_sfx.call("set_volume_state", sfx_vol, sfx_on)


func _on_bgm_volume_changed(new_vol: int) -> void:
	var am := _am()
	if am != null and am.has_method("set_bgm_volume"):
		am.call("set_bgm_volume", new_vol)
	_refresh_sound_faders()


func _on_sfx_volume_changed(new_vol: int) -> void:
	var am := _am()
	if am != null and am.has_method("set_sfx_volume"):
		am.call("set_sfx_volume", new_vol)
	_refresh_sound_faders()
	var now := Time.get_ticks_msec()
	if new_vol > 0 and now - _last_sfx_preview_msec >= 160:
		_last_sfx_preview_msec = now
		Autoloads.play_sfx(self, "tap")


# ---------------------------------------------------------------------------
# Wordbank Editor (Web Overlay / Native Fallback / TV QR Screen)
# ---------------------------------------------------------------------------
func _on_edit_wordbank_pressed() -> void:
	if not _is_web:
		_open_qr_modal()
		return

	var gs := _gs()
	var current_words: PackedStringArray = gs.get("words") if gs != null else PackedStringArray()

	var on_save := func(raw_text: String) -> void:
		var lines := raw_text.replace("\r\n", "\n").split("\n")
		var gs_inner := _gs()
		if gs_inner != null and gs_inner.has_method("set_words"):
			gs_inner.call("set_words", lines)

	var on_restore := func() -> void:
		var gs_inner := _gs()
		if gs_inner != null and gs_inner.has_method("restore_default_words"):
			gs_inner.call("restore_default_words")

	var web_overlay := Autoloads.get_node_safe(self, "WebInputOverlay")
	if web_overlay != null and web_overlay.has_method("open_wordbank_editor"):
		var opened: bool = bool(web_overlay.call(
			"open_wordbank_editor",
			"編輯題庫（一行一題）",
			current_words,
			on_save,
			on_restore
		))
		if opened:
			return

	_open_fallback_wordbank_dialog(current_words, on_save, on_restore)


func _open_fallback_wordbank_dialog(
	initial_lines: PackedStringArray,
	on_save: Callable,
	on_restore: Callable
) -> void:
	var dialog := Window.new()
	dialog.name = "WordbankEditorDialog"
	dialog.title = "編輯題庫（一行一題）"
	dialog.borderless = true
	dialog.unresizable = true
	dialog.exclusive = true
	dialog.min_size = Vector2i(920, 700)
	dialog.size = Vector2i(920, 700)

	var panel := PanelContainer.new()
	panel.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	var panel_sb := load("res://theme/styleboxes/panel_modal_glass.tres")
	if panel_sb is StyleBox:
		panel.add_theme_stylebox_override("panel", panel_sb)
	dialog.add_child(panel)

	var vbox := VBoxContainer.new()
	vbox.add_theme_constant_override("separation", 14)
	panel.add_child(vbox)

	var title_lbl := Label.new()
	title_lbl.text = "編輯題庫（一行一題）"
	title_lbl.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	title_lbl.add_theme_font_size_override("font_size", 34)
	title_lbl.add_theme_color_override("font_color", Color(1, 1, 1, 1))
	vbox.add_child(title_lbl)

	var count_lbl := Label.new()
	count_lbl.add_theme_color_override("font_color", Color("#FFC234"))
	count_lbl.add_theme_font_size_override("font_size", 24)
	vbox.add_child(count_lbl)

	var edit := TextEdit.new()
	edit.text = "\n".join(initial_lines)
	edit.size_flags_vertical = Control.SIZE_EXPAND_FILL
	edit.custom_minimum_size = Vector2(600, 340)
	edit.add_theme_font_size_override("font_size", 22)
	edit.add_theme_color_override("font_color", Color(1, 1, 1, 1))
	edit.add_theme_color_override("caret_color", Color("#FFC234"))
	var edit_sb := StyleBoxFlat.new()
	edit_sb.bg_color = Color(0.035, 0.075, 0.17, 0.95)
	edit_sb.border_color = Color(1.0, 0.76, 0.2, 0.55)
	edit_sb.set_border_width_all(2)
	edit_sb.set_corner_radius_all(12)
	edit_sb.content_margin_left = 14.0
	edit_sb.content_margin_right = 14.0
	edit_sb.content_margin_top = 12.0
	edit_sb.content_margin_bottom = 12.0
	edit.add_theme_stylebox_override("normal", edit_sb)
	edit.add_theme_stylebox_override("focus", edit_sb)
	edit.add_theme_stylebox_override("read_only", edit_sb)
	vbox.add_child(edit)

	var update_count := func() -> void:
		var c := 0
		for line in edit.text.replace("\r\n", "\n").split("\n"):
			if not line.strip_edges().is_empty():
				c += 1
		count_lbl.text = "目前共 %d 題（一行一題，空行會自動忽略）" % c
	update_count.call()
	edit.text_changed.connect(update_count)

	var btn_row := HBoxContainer.new()
	btn_row.alignment = BoxContainer.ALIGNMENT_CENTER
	btn_row.add_theme_constant_override("separation", 24)
	vbox.add_child(btn_row)

	var close_dialog := func() -> void:
		dialog.hide()
		dialog.queue_free()

	var restore_btn := _make_dialog_button("還原預設", "res://theme/styleboxes/btn_royal_blue.tres", Vector2(280, 100), 28)
	restore_btn.pressed.connect(func() -> void:
		on_restore.call()
		close_dialog.call()
	)
	btn_row.add_child(restore_btn)

	var cancel_btn := _make_dialog_button("取消", "res://theme/styleboxes/btn_royal_blue.tres", Vector2(210, 100), 28)
	cancel_btn.pressed.connect(func() -> void: close_dialog.call())
	btn_row.add_child(cancel_btn)

	var save_btn := _make_dialog_button("儲存題庫", "res://theme/styleboxes/btn_gold.tres", Vector2(300, 100), 30)
	save_btn.pressed.connect(func() -> void:
		on_save.call(edit.text)
		close_dialog.call()
	)
	btn_row.add_child(save_btn)

	dialog.close_requested.connect(func() -> void: close_dialog.call())
	dialog.window_input.connect(func(ev: InputEvent) -> void:
		if ev.is_action_pressed("ui_cancel"):
			dialog.set_input_as_handled()
			close_dialog.call()
	)
	add_child(dialog)
	dialog.popup_centered()
	edit.grab_focus()


func _make_dialog_button(text_val: String, sb_path: String, min_size: Vector2, font_size: int) -> Button:
	var b := Button.new()
	b.text = text_val
	b.custom_minimum_size = min_size
	b.focus_mode = Control.FOCUS_NONE
	b.mouse_default_cursor_shape = Control.CURSOR_POINTING_HAND
	b.add_theme_font_size_override("font_size", font_size)
	b.add_theme_color_override("font_color", Color(1, 1, 1, 1))
	b.add_theme_color_override("font_outline_color", Color(0.227451, 0.121569, 0, 1))
	b.add_theme_constant_override("outline_size", 4)
	var sb = load(sb_path)
	if sb is StyleBox:
		b.add_theme_stylebox_override("normal", sb)
		b.add_theme_stylebox_override("hover", sb)
		b.add_theme_stylebox_override("pressed", sb)
	b.add_theme_stylebox_override("focus", StyleBoxEmpty.new())
	return b


func _set_web_close_visible(show_btn: bool) -> void:
	if btn_web_close != null:
		btn_web_close.visible = show_btn


func _add_web_close_button() -> void:
	_set_web_close_visible(true)


func _close_modal() -> void:
	if _closing:
		return
	_closing = true
	Autoloads.play_sfx(self, "tap")
	var curtain := _curtain()
	if curtain != null and DisplayServer.get_name() != "headless" and curtain.has_method("drop_and_hold"):
		await curtain.call("drop_and_hold", 0.24, true)
		closed.emit()
		queue_free()
		if curtain.has_method("lift"):
			curtain.call("lift", 0.30)
		return
	closed.emit()
	queue_free()


func _has_open_dialog() -> bool:
	for child in get_children():
		if child is Window and (child as Window).visible:
			return true
	return false


func _input(event: InputEvent) -> void:
	if not _capturing_action.is_empty():
		if event is InputEventKey:
			var kev := event as InputEventKey
			if kev.pressed and not kev.echo:
				get_viewport().set_input_as_handled()
				var kc := int(kev.keycode)
				if kc == 0:
					kc = int(kev.physical_keycode)
				if kc == KEY_ESCAPE:
					_capturing_action = ""
					Autoloads.play_sfx(self, "tap")
					_refresh_keybind_rows()
					return
				Keybinds.set_keycode(_capturing_action, kc)
				_capturing_action = ""
				Autoloads.play_sfx(self, "ding")
				_refresh_keybind_rows()
		return

	if event.is_echo() or _has_open_dialog():
		return
	if Time.get_ticks_msec() - _opened_msec < 180:
		return
	if event.is_action_pressed("ui_cancel"):
		get_viewport().set_input_as_handled()
		if qr_modal_overlay != null and qr_modal_overlay.visible:
			_close_qr_modal()
		elif keybinds_view != null and keybinds_view.visible:
			_close_keybinds_view()
		else:
			_close_modal()
