extends Control

signal closed

# 與 ConfigStore 合法範圍對齊（手機控制頁與電視設定共用同一組值）。
const TURN_SECONDS_OPTIONS: Array[int] = [30, 60, 90, 120]
const ROUNDS_MIN := 1
const ROUNDS_MAX := 5
const SKIPS_MIN := 0
const SKIPS_MAX := 20
const FOUL_MIN := 0
const FOUL_MAX := 5

@onready var qr_texture: TextureRect = %QrTexture
@onready var url_label: Label = %UrlLabel
@onready var status_label: Label = %StatusLabel
@onready var qr_offline_label: Label = %QrOfflineLabel
@onready var toggle_bgm: Button = %ToggleBGM
@onready var toggle_sfx: Button = %ToggleSFX
@onready var btn_resync: Button = %BtnResync

@onready var left_col: VBoxContainer = $SafeMargin/CenterBox/ModalPanel/ModalMargin/ModalVBox/ColumnsRow/LeftCol
@onready var wordbank_heading: Label = $SafeMargin/CenterBox/ModalPanel/ModalMargin/ModalVBox/ColumnsRow/LeftCol/WordbankHeading
@onready var qr_frame: Control = $SafeMargin/CenterBox/ModalPanel/ModalMargin/ModalVBox/ColumnsRow/LeftCol/QrFrame
@onready var qr_hint_label: Label = $SafeMargin/CenterBox/ModalPanel/ModalMargin/ModalVBox/ColumnsRow/LeftCol/QrHintLabel
@onready var status_pill: Control = $SafeMargin/CenterBox/ModalPanel/ModalMargin/ModalVBox/ColumnsRow/LeftCol/StatusPill
@onready var modal_title: Label = $SafeMargin/CenterBox/ModalPanel/ModalMargin/ModalVBox/HeaderRow/ModalTitle
@onready var footer_label: Label = $SafeMargin/CenterBox/ModalPanel/ModalMargin/ModalVBox/FooterLabel

var _is_web := false
var _opened_msec := 0
var _rule_time_val: Label = null
var _rule_rounds_val: Label = null
var _rule_skips_val: Label = null
var _rule_foul_val: Label = null


func _ready() -> void:
	_is_web = OS.has_feature("web")
	_opened_msec = Time.get_ticks_msec()

	var ffx := get_node_or_null("/root/FocusFX")
	if ffx != null and ffx.has_method("register_button"):
		ffx.call("register_button", toggle_bgm)
		ffx.call("register_button", toggle_sfx)
		ffx.call("register_button", btn_resync)

	toggle_bgm.focus_neighbor_bottom = toggle_bgm.get_path_to(toggle_sfx)
	toggle_sfx.focus_neighbor_top = toggle_sfx.get_path_to(toggle_bgm)
	toggle_sfx.focus_neighbor_bottom = toggle_sfx.get_path_to(btn_resync)
	btn_resync.focus_neighbor_top = btn_resync.get_path_to(toggle_sfx)

	var am := get_node_or_null("/root/AudioManager")
	_refresh_sound_toggles()

	toggle_bgm.toggled.connect(_on_bgm_toggled)
	toggle_sfx.toggled.connect(_on_sfx_toggled)

	# 「編輯題庫」：Web 版開啟網頁內題庫編輯器；原生端退回內建文字編輯對話框。
	btn_resync.pressed.connect(_on_edit_wordbank_pressed)

	var gs := get_node_or_null("/root/GameState")
	if gs != null and gs.has_signal("state_changed"):
		gs.connect("state_changed", _on_game_state_changed)
	var store := get_node_or_null("/root/ConfigStore")
	if store != null and store.has_signal("changed") and not store.is_connected("changed", _on_config_changed):
		store.connect("changed", _on_config_changed)

	if _is_web:
		_setup_web_mode()
	else:
		_setup_native_mode()
	_refresh_status_pill()

	btn_resync.grab_focus()


## Web 版：不顯示 QR code，直接在「題庫編輯」區塊提供網頁內編輯器入口與規則調整。
func _setup_web_mode() -> void:
	modal_title.text = "設定與題庫"
	footer_label.text = "題庫在網頁內直接編輯 · 點擊空白處或右上角 ✕ 關閉"
	btn_resync.text = "編輯題庫"
	qr_frame.visible = false
	qr_hint_label.visible = false
	url_label.visible = false
	qr_offline_label.visible = false
	_add_web_close_button()
	_add_web_editor_hint()
	_add_rules_box()
	status_pill.visible = true


## TV／原生端：只有「題庫編輯」區塊會顯示 QR code，且僅在 LocalControlServer 正在監聽時顯示。
func _setup_native_mode() -> void:
	modal_title.text = "設定與題庫"
	footer_label.text = "題庫修改後即時套用 · 按「返回」關閉"
	btn_resync.text = "編輯題庫"
	wordbank_heading.visible = true
	_refresh_wordbank_qr()


func _refresh_wordbank_qr() -> void:
	if _is_web:
		qr_frame.visible = false
		qr_hint_label.visible = false
		url_label.visible = false
		qr_offline_label.visible = false
		qr_texture.texture = null
		return

	var control := get_node_or_null("/root/LocalControlServer")
	var running: bool = (
		control != null
		and control.has_method("is_running")
		and bool(control.call("is_running"))
	)
	qr_frame.visible = running
	qr_hint_label.visible = running
	url_label.visible = running
	qr_offline_label.visible = not running
	if not running:
		qr_texture.texture = null
		url_label.text = ""
		return

	var url: String = str(control.call("control_url")) if control.has_method("control_url") else ""
	url_label.text = url
	var qr := get_node_or_null("/root/QrGenerator")
	if qr != null and qr.has_method("generate_texture") and not url.is_empty():
		qr_texture.texture = qr.call("generate_texture", url, 280)
	else:
		qr_texture.texture = null


func _refresh_status_pill() -> void:
	var gs := get_node_or_null("/root/GameState")
	var count := 0
	if gs != null:
		var words = gs.get("words")
		if words is PackedStringArray:
			count = (words as PackedStringArray).size()
	if _is_web:
		status_label.text = "● 目前共 %d 題 · 儲存後即時套用" % count
	else:
		status_label.text = "● 目前共 %d 題 · 本機自動儲存" % count
	status_label.add_theme_color_override("font_color", Color("#38DA72"))


func _add_web_editor_hint() -> void:
	if left_col.get_node_or_null("WebEditorHint") != null:
		return
	var hint := Label.new()
	hint.name = "WebEditorHint"
	hint.text = "在網頁內直接編輯題庫，一行一題，儲存後即時套用。"
	hint.custom_minimum_size = Vector2(420, 0)
	hint.size_flags_horizontal = Control.SIZE_SHRINK_CENTER
	hint.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	hint.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	hint.add_theme_font_size_override("font_size", 26)
	hint.add_theme_color_override("font_color", Color(0.82, 0.89, 1, 1))
	left_col.add_child(hint)
	left_col.move_child(hint, 1)


func _add_rules_box() -> void:
	if left_col.get_node_or_null("RulesBox") != null:
		return
	var rules_box := VBoxContainer.new()
	rules_box.name = "RulesBox"
	rules_box.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	rules_box.add_theme_constant_override("separation", 12)
	left_col.add_child(rules_box)

	var heading := Label.new()
	heading.text = "遊戲規則"
	heading.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	heading.add_theme_font_size_override("font_size", 28)
	heading.add_theme_color_override("font_color", Color("#F5C542"))
	rules_box.add_child(heading)

	_rule_time_val = _add_stepper_row(rules_box, "每回合秒數", _step_round_seconds)
	_rule_rounds_val = _add_stepper_row(rules_box, "每隊回合數", _step_rounds_per_team)
	_rule_skips_val = _add_stepper_row(rules_box, "跳過上限", _step_max_skips)
	_rule_foul_val = _add_stepper_row(rules_box, "犯規扣分", _toggle_foul_penalty)
	_refresh_rule_labels()


func _add_stepper_row(parent: VBoxContainer, label_text: String, on_step: Callable) -> Label:
	var row := HBoxContainer.new()
	row.add_theme_constant_override("separation", 12)
	parent.add_child(row)

	var name_lbl := Label.new()
	name_lbl.text = label_text
	name_lbl.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	name_lbl.add_theme_font_size_override("font_size", 24)
	name_lbl.add_theme_color_override("font_color", Color.WHITE)
	row.add_child(name_lbl)

	var btn_minus := _make_step_btn("－")
	btn_minus.pressed.connect(func() -> void: on_step.call(-1))
	row.add_child(btn_minus)

	var val_lbl := Label.new()
	val_lbl.custom_minimum_size = Vector2(110, 0)
	val_lbl.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	val_lbl.vertical_alignment = VERTICAL_ALIGNMENT_CENTER
	val_lbl.add_theme_font_size_override("font_size", 24)
	val_lbl.add_theme_color_override("font_color", Color("#FFC234"))
	row.add_child(val_lbl)

	var btn_plus := _make_step_btn("＋")
	btn_plus.pressed.connect(func() -> void: on_step.call(1))
	row.add_child(btn_plus)

	return val_lbl


func _make_step_btn(text_val: String) -> Button:
	var b := Button.new()
	b.custom_minimum_size = Vector2(56, 56)
	b.mouse_default_cursor_shape = Control.CURSOR_POINTING_HAND
	var tex_path := "res://assets/art/ui/btn-minus-royal.png" if text_val == "－" else "res://assets/art/ui/btn-plus-royal.png"
	if ResourceLoader.exists(tex_path):
		var empty_sb := StyleBoxEmpty.new()
		b.add_theme_stylebox_override("normal", empty_sb)
		b.add_theme_stylebox_override("hover", empty_sb)
		b.add_theme_stylebox_override("pressed", empty_sb)
		var icon := TextureRect.new()
		icon.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
		icon.mouse_filter = Control.MOUSE_FILTER_IGNORE
		icon.texture = load(tex_path)
		icon.expand_mode = TextureRect.EXPAND_IGNORE_SIZE
		icon.stretch_mode = TextureRect.STRETCH_KEEP_ASPECT_CENTERED
		b.add_child(icon)
	else:
		b.text = text_val
		b.add_theme_font_size_override("font_size", 26)
		b.add_theme_color_override("font_color", Color.WHITE)
	var ffx := get_node_or_null("/root/FocusFX")
	if ffx != null and ffx.has_method("register_button"):
		ffx.call("register_button", b)
	return b


func _refresh_rule_labels() -> void:
	var gs := get_node_or_null("/root/GameState")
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
		_rule_rounds_val.text = "%d 回合" % rounds
	if _rule_skips_val != null:
		if skips < 0:
			_rule_skips_val.text = "∞ 無限"
		elif skips == 0:
			_rule_skips_val.text = "停用"
		else:
			_rule_skips_val.text = "%d 次" % skips
	if _rule_foul_val != null:
		_rule_foul_val.text = ("−%d 分" % -foul) if foul < 0 else "不扣分"


func _step_round_seconds(dir: int) -> void:
	var gs := get_node_or_null("/root/GameState")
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
	var gs := get_node_or_null("/root/GameState")
	if gs == null or not gs.has_method("set_rule"):
		return
	var cur := int(gs.get("rules").get("rounds_per_team", 2))
	gs.call("set_rule", "rounds_per_team", clampi(cur + dir, ROUNDS_MIN, ROUNDS_MAX))
	_refresh_rule_labels()


func _step_max_skips(dir: int) -> void:
	var gs := get_node_or_null("/root/GameState")
	if gs == null or not gs.has_method("set_rule"):
		return
	var cur := int(gs.get("rules").get("max_skips", 3))
	var base := maxi(cur, SKIPS_MIN)
	gs.call("set_rule", "max_skips", clampi(base + dir, SKIPS_MIN, SKIPS_MAX))
	_refresh_rule_labels()


func _toggle_foul_penalty(dir: int) -> void:
	var gs := get_node_or_null("/root/GameState")
	if gs == null or not gs.has_method("set_rule"):
		return
	var foul := int(gs.get("rules").get("foul_penalty", -1))
	var cur := clampi(-foul, FOUL_MIN, FOUL_MAX) if foul < 0 else FOUL_MIN
	var span := FOUL_MAX - FOUL_MIN + 1
	var next: int = FOUL_MIN + posmod(cur - FOUL_MIN + dir, span)
	gs.call("set_rule", "foul_penalty", -next if next > 0 else 0)
	_refresh_rule_labels()


func _on_game_state_changed() -> void:
	_refresh_status_pill()
	_refresh_rule_labels()


func _on_config_changed(keys: Array) -> void:
	if keys.has("sound_on"):
		_refresh_sound_toggles()
	_refresh_rule_labels()


func _refresh_sound_toggles() -> void:
	var am := get_node_or_null("/root/AudioManager")
	if am == null:
		return
	if toggle_bgm != null:
		toggle_bgm.call("set_checked_no_signal", bool(am.get("bgm_enabled")))
	if toggle_sfx != null:
		toggle_sfx.call("set_checked_no_signal", bool(am.get("sfx_enabled")))


func _on_bgm_toggled(pressed_state: bool) -> void:
	var am := get_node_or_null("/root/AudioManager")
	if am != null and am.has_method("set_bgm_enabled"):
		am.call("set_bgm_enabled", pressed_state)
	_refresh_sound_toggles()


func _on_sfx_toggled(pressed_state: bool) -> void:
	var am := get_node_or_null("/root/AudioManager")
	if am != null and am.has_method("set_sfx_enabled"):
		am.call("set_sfx_enabled", pressed_state)
	_refresh_sound_toggles()


## 開啟題庫編輯器：Web 版用網頁內編輯器，原生端用內建文字編輯對話框。
func _on_edit_wordbank_pressed() -> void:
	var gs := get_node_or_null("/root/GameState")
	var current_words: PackedStringArray = gs.get("words") if gs != null else PackedStringArray()

	var on_save := func(raw_text: String) -> void:
		var lines := raw_text.replace("\r\n", "\n").split("\n")
		var gs_inner := get_node_or_null("/root/GameState")
		if gs_inner != null and gs_inner.has_method("set_words"):
			gs_inner.call("set_words", lines)
		_refresh_status_pill()

	var on_restore := func() -> void:
		var gs_inner := get_node_or_null("/root/GameState")
		if gs_inner != null and gs_inner.has_method("restore_default_words"):
			gs_inner.call("restore_default_words")
		_refresh_status_pill()

	# 單一平台分流：Web 直接開網頁內題庫編輯器（WebInputOverlay）；原生端不經 Web overlay，
	# 直接使用內建文字編輯對話框（QR code 只在原生端「題庫編輯」區塊顯示）。
	if _is_web:
		var web_overlay := get_node_or_null("/root/WebInputOverlay")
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


func _add_web_close_button() -> void:
	var header_row := get_node_or_null("SafeMargin/CenterBox/ModalPanel/ModalMargin/ModalVBox/HeaderRow") as HBoxContainer
	if header_row == null or header_row.get_node_or_null("BtnWebClose") != null:
		return
	var left_pad := Control.new()
	left_pad.name = "WebCloseSpacer"
	left_pad.custom_minimum_size = Vector2(64, 64)
	left_pad.mouse_filter = Control.MOUSE_FILTER_IGNORE
	header_row.add_child(left_pad)
	header_row.move_child(left_pad, 0)

	var right_spacer := Control.new()
	right_spacer.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	right_spacer.mouse_filter = Control.MOUSE_FILTER_IGNORE
	header_row.add_child(right_spacer)

	var left_spacer := Control.new()
	left_spacer.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	left_spacer.mouse_filter = Control.MOUSE_FILTER_IGNORE
	header_row.add_child(left_spacer)
	header_row.move_child(left_spacer, 1)

	var close_btn := Button.new()
	close_btn.name = "BtnWebClose"
	close_btn.focus_mode = Control.FOCUS_NONE
	close_btn.custom_minimum_size = Vector2(68, 68)
	close_btn.size_flags_vertical = Control.SIZE_SHRINK_CENTER
	close_btn.mouse_default_cursor_shape = Control.CURSOR_POINTING_HAND

	var empty_sb := StyleBoxEmpty.new()
	close_btn.add_theme_stylebox_override("normal", empty_sb)
	close_btn.add_theme_stylebox_override("hover", empty_sb)
	close_btn.add_theme_stylebox_override("pressed", empty_sb)

	if ResourceLoader.exists("res://assets/art/ui/btn-close-royal.png"):
		var icon := TextureRect.new()
		icon.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
		icon.mouse_filter = Control.MOUSE_FILTER_IGNORE
		icon.texture = load("res://assets/art/ui/btn-close-royal.png")
		icon.expand_mode = TextureRect.EXPAND_IGNORE_SIZE
		icon.stretch_mode = TextureRect.STRETCH_KEEP_ASPECT_CENTERED
		close_btn.add_child(icon)
	else:
		close_btn.text = "✕"

	close_btn.pressed.connect(_close_modal)
	header_row.add_child(close_btn)


func _close_modal() -> void:
	var am := get_node_or_null("/root/AudioManager")
	if am != null and am.has_method("play_sfx"):
		am.call("play_sfx", "tap")
	closed.emit()
	queue_free()


func _has_open_dialog() -> bool:
	for child in get_children():
		if child is Window and (child as Window).visible:
			return true
	return false


func _input(event: InputEvent) -> void:
	if Time.get_ticks_msec() - _opened_msec < 200 or _has_open_dialog():
		return
	if event is InputEventMouseButton and event.pressed and event.button_index == MOUSE_BUTTON_LEFT:
		var modal_panel := get_node_or_null("SafeMargin/CenterBox/ModalPanel") as Control
		if modal_panel != null and not modal_panel.get_global_rect().has_point(event.position):
			get_viewport().set_input_as_handled()
			_close_modal()


func _unhandled_input(event: InputEvent) -> void:
	if _has_open_dialog():
		return
	if event.is_action_pressed("ui_cancel"):
		get_viewport().set_input_as_handled()
		_close_modal()
