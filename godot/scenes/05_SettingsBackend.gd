extends Control

const Autoloads := preload("res://scenes/common/autoloads.gd")
const ConsoleGauge := preload("res://scenes/components/ConsoleGauge.gd")

signal closed

# 與 ConfigStore 合法範圍對齊（手機控制頁與電視設定共用同一組值）。
const TURN_SECONDS_OPTIONS: Array[int] = [60, 90]
const ROUNDS_MIN := 1
const ROUNDS_MAX := 3
const SKIPS_MIN := 0
const SKIPS_MAX := 5
const FOUL_MIN := 0
const FOUL_MAX := 1

@onready var toggle_bgm: Button = %ToggleBGM
@onready var toggle_sfx: Button = %ToggleSFX
@onready var btn_resync: Button = %BtnResync

@onready var modal_title: Label = $SafeMargin/CenterBox/ModalPanel/ModalMargin/ModalVBox/HeaderRow/ModalTitle
@onready var btn_web_close: Button = %BtnWebClose
@onready var web_close_spacer: Control = %WebCloseSpacer
@onready var left_spacer: Control = %LeftSpacer
@onready var right_spacer: Control = %RightSpacer
@onready var rules_box: VBoxContainer = %RulesBox
@onready var _rule_time_val: Label = %RuleTimeVal
@onready var _rule_rounds_val: Label = %RuleRoundsVal
@onready var _rule_skips_val: Label = %RuleSkipsVal
@onready var _rule_foul_val: Label = %RuleFoulVal
@onready var btn_time_minus: Button = %BtnTimeMinus
@onready var btn_time_plus: Button = %BtnTimePlus
@onready var btn_rounds_minus: Button = %BtnRoundsMinus
@onready var btn_rounds_plus: Button = %BtnRoundsPlus
@onready var btn_skips_minus: Button = %BtnSkipsMinus
@onready var btn_skips_plus: Button = %BtnSkipsPlus
@onready var btn_foul_minus: Button = %BtnFoulMinus
@onready var btn_foul_plus: Button = %BtnFoulPlus

@onready var qr_modal_overlay: Control = %QrModalOverlay
@onready var qr_modal_panel: Control = %QrModalPanel
@onready var qr_frame: Control = %QrFrame
@onready var qr_texture: TextureRect = %QrTexture
@onready var qr_hint_label: Label = %QrHintLabel
@onready var url_label: Label = %UrlLabel
@onready var qr_offline_label: Label = %QrOfflineLabel
@onready var btn_close_qr: Button = %BtnCloseQr

var _is_web := false
var _opened_msec := 0
var _fade_tween: Tween = null
var _gauge_time: Control = null
var _gauge_rounds: Control = null
var _gauge_skips: Control = null
var _gauge_foul: Control = null
var _gauge_bgm: Control = null
var _gauge_sfx: Control = null
var _rack_style_normal: StyleBoxFlat = null
var _rack_style_focus: StyleBoxFlat = null


func _gs() -> Node:
	return Autoloads.game_state(self)


func _am() -> Node:
	return Autoloads.audio(self)


func _ffx() -> Node:
	return Autoloads.focus_fx(self)


func _ready() -> void:
	_is_web = OS.has_feature("web")
	_opened_msec = Time.get_ticks_msec()

	var ffx := _ffx()
	if ffx != null and ffx.has_method("register_button"):
		ffx.call("register_button", toggle_bgm)
		ffx.call("register_button", toggle_sfx)
		ffx.call("register_button", btn_resync)
		ffx.call("register_button", btn_close_qr)

	toggle_bgm.focus_neighbor_bottom = toggle_bgm.get_path_to(toggle_sfx)
	toggle_sfx.focus_neighbor_top = toggle_sfx.get_path_to(toggle_bgm)
	toggle_sfx.focus_neighbor_bottom = toggle_sfx.get_path_to(btn_resync)
	btn_resync.focus_neighbor_top = btn_resync.get_path_to(toggle_sfx)

	_build_console_hardware_ui()
	_wire_console_focus_neighbors()
	_refresh_sound_toggles()

	toggle_bgm.toggled.connect(_on_bgm_toggled)
	toggle_sfx.toggled.connect(_on_sfx_toggled)

	# 「編輯題庫」按平台分流：Web 版直接編輯；TV／原生端顯示 QR Code 彈窗。
	btn_resync.pressed.connect(_on_edit_wordbank_pressed)
	if btn_web_close != null:
		btn_web_close.pressed.connect(_close_modal)
	if btn_close_qr != null:
		btn_close_qr.pressed.connect(_close_qr_modal)
	_wire_rule_steppers()

	var gs := _gs()
	if gs != null and gs.has_signal("state_changed") and not gs.is_connected("state_changed", _on_game_state_changed):
		gs.connect("state_changed", _on_game_state_changed)
	var store := Autoloads.get_node_safe(self, "ConfigStore")
	if store != null and store.has_signal("changed") and not store.is_connected("changed", _on_config_changed):
		store.connect("changed", _on_config_changed)

	# Web 與 TV 主設定畫面統一：左側顯示遊戲規則，右側顯示音效與「編輯題庫」。
	modal_title.text = "設定與題庫"
	btn_resync.text = "編輯題庫"
	_set_web_close_visible(_is_web)
	if rules_box != null:
		rules_box.visible = true
	if qr_modal_overlay != null:
		qr_modal_overlay.visible = false
	_refresh_rule_labels()

	if DisplayServer.get_name() != "headless":
		modulate.a = 0.0
		_fade_tween = create_tween()
		_fade_tween.tween_property(self, "modulate:a", 1.0, 0.18).set_ease(Tween.EASE_OUT)

	btn_resync.grab_focus()


func _exit_tree() -> void:
	_fade_tween = Autoloads.kill_tween(_fade_tween)
	var gs := _gs()
	if gs != null and gs.has_signal("state_changed") and gs.is_connected("state_changed", _on_game_state_changed):
		gs.disconnect("state_changed", _on_game_state_changed)
	var store := Autoloads.get_node_safe(self, "ConfigStore")
	if store != null and store.has_signal("changed") and store.is_connected("changed", _on_config_changed):
		store.disconnect("changed", _on_config_changed)


func _build_console_hardware_ui() -> void:
	_rack_style_normal = StyleBoxFlat.new()
	_rack_style_normal.bg_color = Color(0.032, 0.072, 0.18, 0.84)
	_rack_style_normal.border_color = Color(0.76, 0.61, 0.28, 0.55)
	_rack_style_normal.set_border_width_all(2)
	_rack_style_normal.set_corner_radius_all(14)
	_rack_style_normal.content_margin_left = 16.0
	_rack_style_normal.content_margin_right = 16.0
	_rack_style_normal.content_margin_top = 10.0
	_rack_style_normal.content_margin_bottom = 10.0

	_rack_style_focus = _rack_style_normal.duplicate() as StyleBoxFlat
	_rack_style_focus.bg_color = Color(0.068, 0.135, 0.30, 0.94)
	_rack_style_focus.border_color = Color(1.0, 0.84, 0.32, 1.0)
	_rack_style_focus.set_border_width_all(3)
	_rack_style_focus.shadow_color = Color(1.0, 0.78, 0.22, 0.28)
	_rack_style_focus.shadow_size = 8

	# 左側規則機架槽 + 實體推桿／LED／刻度槽／警示燈
	_gauge_time = _wrap_rack_slot(
		rules_box.get_node_or_null("RowTurnSeconds"),
		ConsoleGauge.Mode.FADER,
		Vector2(0, 22),
		[btn_time_minus, btn_time_plus]
	)
	_gauge_rounds = _wrap_rack_slot(
		rules_box.get_node_or_null("RowRounds"),
		ConsoleGauge.Mode.STEP_LEDS,
		Vector2(0, 20),
		[btn_rounds_minus, btn_rounds_plus]
	)
	_gauge_skips = _wrap_rack_slot(
		rules_box.get_node_or_null("RowMaxSkips"),
		ConsoleGauge.Mode.SCALE_METER,
		Vector2(0, 20),
		[btn_skips_minus, btn_skips_plus]
	)
	_gauge_foul = _wrap_rack_slot(
		rules_box.get_node_or_null("RowFoulPenalty"),
		ConsoleGauge.Mode.ALERT_LAMP,
		Vector2(0, 22),
		[btn_foul_minus, btn_foul_plus]
	)

	# 右側音控軌道槽 + 即時動態 VU 錶
	var right_col := get_node_or_null("SafeMargin/CenterBox/ModalPanel/ModalMargin/ModalVBox/ColumnsRow/RightCol")
	if right_col != null:
		_gauge_bgm = _wrap_rack_slot(
			right_col.get_node_or_null("BgmRow"),
			ConsoleGauge.Mode.VU_METER,
			Vector2(0, 18),
			[toggle_bgm]
		)
		_gauge_sfx = _wrap_rack_slot(
			right_col.get_node_or_null("SfxRow"),
			ConsoleGauge.Mode.VU_METER,
			Vector2(0, 18),
			[toggle_sfx]
		)


func _wrap_rack_slot(row: Node, gauge_mode: int, gauge_size: Vector2, focus_controls: Array) -> Control:
	if row == null or not (row is Control):
		return null
	var parent := row.get_parent()
	if parent == null:
		return null
	var idx := row.get_index()

	var slot := PanelContainer.new()
	slot.name = row.name + "Rack"
	slot.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	slot.add_theme_stylebox_override("panel", _rack_style_normal)

	var vbox := VBoxContainer.new()
	vbox.add_theme_constant_override("separation", 8)
	slot.add_child(vbox)

	parent.remove_child(row)
	parent.add_child(slot)
	parent.move_child(slot, idx)
	vbox.add_child(row)

	var gauge := ConsoleGauge.new()
	gauge.configure(gauge_mode, gauge_size)
	gauge.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	vbox.add_child(gauge)

	for ctrl in focus_controls:
		if ctrl is Control:
			var c := ctrl as Control
			c.focus_entered.connect(func() -> void:
				slot.add_theme_stylebox_override("panel", _rack_style_focus)
			)
			c.focus_exited.connect(func() -> void:
				var still_focused := false
				for other in focus_controls:
					if other is Control and (other as Control).has_focus():
						still_focused = true
						break
				if not still_focused:
					slot.add_theme_stylebox_override("panel", _rack_style_normal)
			)
	return gauge


func _wire_console_focus_neighbors() -> void:
	var rows: Array = [
		[btn_time_minus, btn_time_plus, toggle_bgm],
		[btn_rounds_minus, btn_rounds_plus, toggle_bgm],
		[btn_skips_minus, btn_skips_plus, toggle_sfx],
		[btn_foul_minus, btn_foul_plus, btn_resync],
	]
	for i in range(rows.size()):
		var minus_btn: Button = rows[i][0]
		var plus_btn: Button = rows[i][1]
		var right_target: Button = rows[i][2]
		if minus_btn != null and plus_btn != null:
			minus_btn.focus_neighbor_right = minus_btn.get_path_to(plus_btn)
			plus_btn.focus_neighbor_left = plus_btn.get_path_to(minus_btn)
		if plus_btn != null and right_target != null:
			plus_btn.focus_neighbor_right = plus_btn.get_path_to(right_target)
		if i > 0:
			var prev_minus: Button = rows[i - 1][0]
			var prev_plus: Button = rows[i - 1][1]
			if minus_btn != null and prev_minus != null:
				minus_btn.focus_neighbor_top = minus_btn.get_path_to(prev_minus)
			if plus_btn != null and prev_plus != null:
				plus_btn.focus_neighbor_top = plus_btn.get_path_to(prev_plus)
		if i < rows.size() - 1:
			var next_minus: Button = rows[i + 1][0]
			var next_plus: Button = rows[i + 1][1]
			if minus_btn != null and next_minus != null:
				minus_btn.focus_neighbor_bottom = minus_btn.get_path_to(next_minus)
			if plus_btn != null and next_plus != null:
				plus_btn.focus_neighbor_bottom = plus_btn.get_path_to(next_plus)

	if toggle_bgm != null and btn_time_plus != null:
		toggle_bgm.focus_neighbor_left = toggle_bgm.get_path_to(btn_time_plus)
	if toggle_sfx != null and btn_skips_plus != null:
		toggle_sfx.focus_neighbor_left = toggle_sfx.get_path_to(btn_skips_plus)
	if btn_resync != null and btn_foul_plus != null:
		btn_resync.focus_neighbor_left = btn_resync.get_path_to(btn_foul_plus)


func _open_qr_modal() -> void:
	if qr_modal_overlay == null:
		return
	qr_modal_overlay.visible = true
	_refresh_wordbank_qr()
	if btn_close_qr != null:
		btn_close_qr.grab_focus()


func _close_qr_modal() -> void:
	Autoloads.play_sfx(self, "tap")
	if qr_modal_overlay != null:
		qr_modal_overlay.visible = false
	if btn_resync != null:
		btn_resync.grab_focus()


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


func _wire_rule_steppers() -> void:
	var ffx := _ffx()
	var pairs := [
		[btn_time_minus, _step_round_seconds, -1],
		[btn_time_plus, _step_round_seconds, 1],
		[btn_rounds_minus, _step_rounds_per_team, -1],
		[btn_rounds_plus, _step_rounds_per_team, 1],
		[btn_skips_minus, _step_max_skips, -1],
		[btn_skips_plus, _step_max_skips, 1],
		[btn_foul_minus, _toggle_foul_penalty, -1],
		[btn_foul_plus, _toggle_foul_penalty, 1],
	]
	for item in pairs:
		var b: Button = item[0]
		var cb: Callable = item[1]
		var delta: int = item[2]
		if b == null:
			continue
		b.pressed.connect(func() -> void: cb.call(delta))
		if ffx != null and ffx.has_method("register_button"):
			ffx.call("register_button", b)


func _refresh_rule_labels() -> void:
	var gs := _gs()
	if gs == null:
		return
	var r: Dictionary = gs.get("rules")
	var sec := int(r.get("round_seconds", 90))
	var rounds := int(r.get("rounds_per_team", 2))
	var skips := int(r.get("max_skips", 3))
	var foul := int(r.get("foul_penalty", -1))

	if _rule_time_val != null:
		_rule_time_val.text = "%d 秒" % sec
	if _rule_rounds_val != null:
		_rule_rounds_val.text = "%d 輪" % rounds
	if _rule_skips_val != null:
		if skips < 0:
			_rule_skips_val.text = "∞ 無限"
		elif skips == 0:
			_rule_skips_val.text = "停用"
		else:
			_rule_skips_val.text = "%d 次" % skips
	if _rule_foul_val != null:
		_rule_foul_val.text = ("−%d 分" % -foul) if foul < 0 else "不扣分"

	if _gauge_time != null and _gauge_time.has_method("set_gauge_state"):
		var time_ratio := 1.0 if sec >= 90 else 0.0
		_gauge_time.call("set_gauge_state", time_ratio, 1.0, true, false)
	if _gauge_rounds != null and _gauge_rounds.has_method("set_gauge_state"):
		_gauge_rounds.call("set_gauge_state", float(rounds), float(ROUNDS_MAX), true, false)
	if _gauge_skips != null and _gauge_skips.has_method("set_gauge_state"):
		_gauge_skips.call("set_gauge_state", float(maxi(skips, 0)), float(SKIPS_MAX), skips != 0, skips < 0)
	if _gauge_foul != null and _gauge_foul.has_method("set_gauge_state"):
		_gauge_foul.call("set_gauge_state", 1.0 if foul < 0 else 0.0, 1.0, foul < 0, false)


func _step_round_seconds(dir: int) -> void:
	var gs := _gs()
	if gs == null or not gs.has_method("set_rule"):
		return
	var cur := int(gs.get("rules").get("round_seconds", 90))
	var idx := 0
	var best := 1 << 30
	for i in range(TURN_SECONDS_OPTIONS.size()):
		var d: int = absi(int(TURN_SECONDS_OPTIONS[i]) - cur)
		if d < best:
			best = d
			idx = i
	idx = clampi(idx + dir, 0, TURN_SECONDS_OPTIONS.size() - 1)
	gs.call("set_rule", "round_seconds", int(TURN_SECONDS_OPTIONS[idx]))
	_refresh_rule_labels()


func _step_rounds_per_team(dir: int) -> void:
	var gs := _gs()
	if gs == null or not gs.has_method("set_rule"):
		return
	var cur := int(gs.get("rules").get("rounds_per_team", 2))
	gs.call("set_rule", "rounds_per_team", clampi(cur + dir, ROUNDS_MIN, ROUNDS_MAX))
	_refresh_rule_labels()


func _step_max_skips(dir: int) -> void:
	var gs := _gs()
	if gs == null or not gs.has_method("set_rule"):
		return
	var cur := int(gs.get("rules").get("max_skips", 3))
	var base := maxi(cur, SKIPS_MIN)
	gs.call("set_rule", "max_skips", clampi(base + dir, SKIPS_MIN, SKIPS_MAX))
	_refresh_rule_labels()


func _toggle_foul_penalty(dir: int) -> void:
	var gs := _gs()
	if gs == null or not gs.has_method("set_rule"):
		return
	var foul := int(gs.get("rules").get("foul_penalty", -1))
	var cur := clampi(-foul, FOUL_MIN, FOUL_MAX) if foul < 0 else FOUL_MIN
	var span := FOUL_MAX - FOUL_MIN + 1
	var next: int = FOUL_MIN + posmod(cur - FOUL_MIN + dir, span)
	gs.call("set_rule", "foul_penalty", -next if next > 0 else 0)
	_refresh_rule_labels()


func _on_game_state_changed() -> void:
	_refresh_rule_labels()


func _on_config_changed(keys: Array) -> void:
	if keys.has("sound_on"):
		_refresh_sound_toggles()
	_refresh_rule_labels()


func _refresh_sound_toggles() -> void:
	var am := _am()
	if am == null:
		return
	var bgm_on := bool(am.get("bgm_enabled"))
	var sfx_on := bool(am.get("sfx_enabled"))
	if toggle_bgm != null:
		toggle_bgm.call("set_checked_no_signal", bgm_on)
	if toggle_sfx != null:
		toggle_sfx.call("set_checked_no_signal", sfx_on)
	if _gauge_bgm != null and _gauge_bgm.has_method("set_gauge_state"):
		_gauge_bgm.call("set_gauge_state", 1.0 if bgm_on else 0.0, 1.0, bgm_on, false)
	if _gauge_sfx != null and _gauge_sfx.has_method("set_gauge_state"):
		_gauge_sfx.call("set_gauge_state", 1.0 if sfx_on else 0.0, 1.0, sfx_on, false)


func _on_bgm_toggled(pressed_state: bool) -> void:
	var am := _am()
	if am != null and am.has_method("set_bgm_enabled"):
		am.call("set_bgm_enabled", pressed_state)
	_refresh_sound_toggles()


func _on_sfx_toggled(pressed_state: bool) -> void:
	var am := _am()
	if am != null and am.has_method("set_sfx_enabled"):
		am.call("set_sfx_enabled", pressed_state)
	_refresh_sound_toggles()


## 開啟題庫編輯器：Web 版直接編輯；TV／原生端開啟 QR Code 彈窗供手機掃碼編輯。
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
	# 原生端的內建題庫編輯器：無邊框嵌入視窗 + 遊戲同款深藍金框面板。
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
	if web_close_spacer != null:
		web_close_spacer.visible = show_btn
	if left_spacer != null:
		left_spacer.visible = show_btn
	if right_spacer != null:
		right_spacer.visible = show_btn


func _add_web_close_button() -> void:
	_set_web_close_visible(true)


func _close_modal() -> void:
	Autoloads.play_sfx(self, "tap")
	closed.emit()
	queue_free()


func _has_open_dialog() -> bool:
	if qr_modal_overlay != null and qr_modal_overlay.visible:
		return true
	for child in get_children():
		if child is Window and (child as Window).visible:
			return true
	return false


func _input(event: InputEvent) -> void:
	if Time.get_ticks_msec() - _opened_msec < 200:
		return
	if event is InputEventMouseButton and event.pressed and event.button_index == MOUSE_BUTTON_LEFT:
		if qr_modal_overlay != null and qr_modal_overlay.visible:
			if qr_modal_panel != null and not qr_modal_panel.get_global_rect().has_point(event.position):
				get_viewport().set_input_as_handled()
				_close_qr_modal()
			return
		if _has_open_dialog():
			return
		var modal_panel := get_node_or_null("SafeMargin/CenterBox/ModalPanel") as Control
		if modal_panel != null and not modal_panel.get_global_rect().has_point(event.position):
			get_viewport().set_input_as_handled()
			_close_modal()


func _unhandled_input(event: InputEvent) -> void:
	if event.is_action_pressed("ui_cancel"):
		if qr_modal_overlay != null and qr_modal_overlay.visible:
			get_viewport().set_input_as_handled()
			_close_qr_modal()
			return
		if _has_open_dialog():
			return
		get_viewport().set_input_as_handled()
		_close_modal()
