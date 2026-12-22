extends Control

signal closed

@onready var qr_texture: TextureRect = %QrTexture
@onready var url_label: Label = %UrlLabel
@onready var status_label: Label = %StatusLabel
@onready var toggle_bgm: Button = %ToggleBGM
@onready var toggle_sfx: Button = %ToggleSFX
@onready var btn_resync: Button = %BtnResync

@onready var left_col: VBoxContainer = $SafeMargin/CenterBox/ModalPanel/ModalMargin/ModalVBox/ColumnsRow/LeftCol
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
	if am != null:
		toggle_bgm.call("set_checked_no_signal", bool(am.get("bgm_enabled")))
		toggle_sfx.call("set_checked_no_signal", bool(am.get("sfx_enabled")))

	toggle_bgm.toggled.connect(_on_bgm_toggled)
	toggle_sfx.toggled.connect(_on_sfx_toggled)

	if _is_web:
		_setup_web_mode()
	else:
		btn_resync.pressed.connect(_on_resync_pressed)
		var bs := get_node_or_null("/root/BackendSync")
		if bs != null:
			if bs.has_signal("config_synced"):
				bs.connect("config_synced", _on_config_synced)
			if bs.has_signal("sync_failed"):
				bs.connect("sync_failed", _on_sync_failed)
		_refresh_backend_info()

	btn_resync.grab_focus()


func _setup_web_mode() -> void:
	qr_frame.visible = false
	qr_hint_label.visible = false
	url_label.visible = false
	status_pill.visible = false

	modal_title.text = "規則、題庫與音效設定"
	footer_label.text = "本機模式自動儲存 · 點擊空白處或右上角 ✕ 關閉"
	btn_resync.text = "編輯題庫"
	_add_web_close_button()
	btn_resync.pressed.connect(_on_edit_wordbank_pressed)

	var rules_box := VBoxContainer.new()
	rules_box.name = "RulesBox"
	rules_box.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	rules_box.add_theme_constant_override("separation", 14)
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
		_rule_foul_val.text = "−1 分" if foul < 0 else "不扣分"


func _step_round_seconds(dir: int) -> void:
	var gs := get_node_or_null("/root/GameState")
	if gs == null or not gs.has_method("set_rule"):
		return
	var cur := int(gs.get("rules").get("round_seconds", 90))
	gs.call("set_rule", "round_seconds", clampi(cur + dir * 15, 15, 300))
	_refresh_rule_labels()


func _step_rounds_per_team(dir: int) -> void:
	var gs := get_node_or_null("/root/GameState")
	if gs == null or not gs.has_method("set_rule"):
		return
	var cur := int(gs.get("rules").get("rounds_per_team", 2))
	gs.call("set_rule", "rounds_per_team", clampi(cur + dir, 1, 10))
	_refresh_rule_labels()


func _step_max_skips(dir: int) -> void:
	var gs := get_node_or_null("/root/GameState")
	if gs == null or not gs.has_method("set_rule"):
		return
	var cur := int(gs.get("rules").get("max_skips", 3))
	var next := cur
	if dir > 0:
		if cur < 0:
			next = 0
		elif cur >= 10:
			next = -1
		else:
			next = cur + 1
	else:
		if cur < 0:
			next = 10
		elif cur == 0:
			next = -1
		else:
			next = cur - 1
	gs.call("set_rule", "max_skips", next)
	_refresh_rule_labels()


func _toggle_foul_penalty(_dir: int) -> void:
	var gs := get_node_or_null("/root/GameState")
	if gs == null or not gs.has_method("set_rule"):
		return
	var cur := int(gs.get("rules").get("foul_penalty", -1))
	gs.call("set_rule", "foul_penalty", 0 if cur < 0 else -1)
	_refresh_rule_labels()


func _refresh_backend_info() -> void:
	var bs := get_node_or_null("/root/BackendSync")
	var url: String = str(bs.get("backend_url")) if bs != null else ""
	if url.is_empty():
		url = "http://localhost:3000"
	url_label.text = url

	var qr := get_node_or_null("/root/QrGenerator")
	if qr != null and qr.has_method("generate_texture"):
		qr_texture.texture = qr.call("generate_texture", url, 280)

	var connected: bool = bool(bs.get("is_connected")) if bs != null else false
	var status_str: String = str(bs.get("status_text")) if bs != null else "離線模式（內建題庫）"
	status_label.text = "● %s" % status_str
	if connected:
		status_label.add_theme_color_override("font_color", Color("#38DA72"))
	else:
		status_label.add_theme_color_override("font_color", Color("#FFC234"))


func _on_bgm_toggled(pressed_state: bool) -> void:
	var am := get_node_or_null("/root/AudioManager")
	if am != null and am.has_method("set_bgm_enabled"):
		am.call("set_bgm_enabled", pressed_state)


func _on_sfx_toggled(pressed_state: bool) -> void:
	var am := get_node_or_null("/root/AudioManager")
	if am != null and am.has_method("set_sfx_enabled"):
		am.call("set_sfx_enabled", pressed_state)


func _on_resync_pressed() -> void:
	status_label.text = "● 正在同步題庫…"
	status_label.add_theme_color_override("font_color", Color("#FFE876"))
	var bs := get_node_or_null("/root/BackendSync")
	if bs != null and bs.has_method("fetch_config"):
		bs.call("fetch_config")


func _on_edit_wordbank_pressed() -> void:
	var gs := get_node_or_null("/root/GameState")
	var current_words: PackedStringArray = gs.get("words") if gs != null else PackedStringArray()

	var on_save := func(raw_text: String) -> void:
		var lines := raw_text.replace("\r\n", "\n").split("\n")
		var gs_inner := get_node_or_null("/root/GameState")
		if gs_inner != null and gs_inner.has_method("set_words"):
			gs_inner.call("set_words", lines)

	var on_restore := func() -> void:
		var gs_inner := get_node_or_null("/root/GameState")
		if gs_inner != null and gs_inner.has_method("restore_default_words"):
			gs_inner.call("restore_default_words")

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
	var dialog := AcceptDialog.new()
	dialog.title = "編輯題庫（一行一題）"
	dialog.ok_button_text = "儲存題庫"
	dialog.custom_minimum_size = Vector2(640, 480)

	var vbox := VBoxContainer.new()
	vbox.add_theme_constant_override("separation", 10)
	dialog.add_child(vbox)

	var count_lbl := Label.new()
	count_lbl.add_theme_color_override("font_color", Color("#FFC234"))
	vbox.add_child(count_lbl)

	var edit := TextEdit.new()
	edit.text = "\n".join(initial_lines)
	edit.size_flags_vertical = Control.SIZE_EXPAND_FILL
	edit.custom_minimum_size = Vector2(600, 340)
	vbox.add_child(edit)

	var update_count := func() -> void:
		var c := 0
		for line in edit.text.replace("\r\n", "\n").split("\n"):
			if not line.strip_edges().is_empty():
				c += 1
		count_lbl.text = "目前共 %d 題" % c
	update_count.call()
	edit.text_changed.connect(update_count)

	var restore_btn := Button.new()
	restore_btn.text = "還原預設"
	restore_btn.pressed.connect(func() -> void:
		on_restore.call()
		dialog.hide()
		dialog.queue_free()
	)
	vbox.add_child(restore_btn)

	dialog.confirmed.connect(func() -> void:
		on_save.call(edit.text)
		dialog.queue_free()
	)
	dialog.canceled.connect(func() -> void:
		dialog.queue_free()
	)
	add_child(dialog)
	dialog.popup_centered()
	edit.grab_focus()


func _on_config_synced(_cfg: Dictionary) -> void:
	_refresh_backend_info()


func _on_sync_failed(_reason: String) -> void:
	_refresh_backend_info()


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
	if event.is_action_pressed("ui_cancel"):
		get_viewport().set_input_as_handled()
		_close_modal()
