extends RefCounted
## 自定義快捷鍵管理器（持久化至 user://keybinds.cfg）。
## 支援遊戲進行中 5 個核心動作的自訂鍵盤／簡報翻頁筆／遙控器按鍵綁定，
## 同時保留預設電視 6 鍵遙控器相容性。

const CONFIG_PATH := "user://keybinds.cfg"

const ACTIONS: Array[Dictionary] = [
	{"id": "correct", "label": "答對 ✓", "default_key": KEY_SPACE, "ui_action": "ui_accept"},
	{"id": "foul", "label": "犯規 ✕", "default_key": KEY_LEFT, "ui_action": "ui_left"},
	{"id": "skip", "label": "跳過 ⏩", "default_key": KEY_RIGHT, "ui_action": "ui_right"},
	{"id": "undo", "label": "撤銷 ↶", "default_key": KEY_UP, "ui_action": "ui_up"},
	{"id": "pause", "label": "暫停 ⏸", "default_key": KEY_ESCAPE, "ui_action": "ui_cancel"},
]

static var _loaded := false
static var _custom: Dictionary = {}  # action_id -> int (Key)


static func _ensure_loaded() -> void:
	if _loaded:
		return
	_loaded = true
	_custom.clear()
	var cfg := ConfigFile.new()
	if cfg.load(CONFIG_PATH) == OK:
		for item in ACTIONS:
			var aid: String = str(item["id"])
			if cfg.has_section_key("keybinds", aid):
				var kc := int(cfg.get_value("keybinds", aid, 0))
				if kc > 0:
					_custom[aid] = kc


static func _save() -> void:
	var cfg := ConfigFile.new()
	for aid in _custom.keys():
		cfg.set_value("keybinds", str(aid), int(_custom[aid]))
	cfg.save(CONFIG_PATH)


static func get_actions() -> Array[Dictionary]:
	return ACTIONS


static func get_default_key(action_id: String) -> int:
	for item in ACTIONS:
		if str(item["id"]) == action_id:
			return int(item["default_key"])
	return KEY_NONE


static func get_keycode(action_id: String) -> int:
	_ensure_loaded()
	if _custom.has(action_id):
		return int(_custom[action_id])
	return get_default_key(action_id)


static func is_custom(action_id: String) -> bool:
	_ensure_loaded()
	return _custom.has(action_id)


static func set_keycode(action_id: String, keycode: int) -> void:
	_ensure_loaded()
	if keycode <= 0:
		return
	# 若其他動作已佔用同一個自訂按鍵，先解除衝突
	var to_erase: Array[String] = []
	for other_id in _custom.keys():
		if str(other_id) != action_id and int(_custom[other_id]) == keycode:
			to_erase.append(str(other_id))
	for k in to_erase:
		_custom.erase(k)
	if keycode == get_default_key(action_id):
		_custom.erase(action_id)
	else:
		_custom[action_id] = keycode
	_save()


static func reset_defaults() -> void:
	_loaded = true
	_custom.clear()
	_save()


static func format_key(keycode: int) -> String:
	match keycode:
		KEY_SPACE:
			return "Space"
		KEY_ENTER, KEY_KP_ENTER:
			return "Enter"
		KEY_ESCAPE:
			return "Esc"
		KEY_LEFT:
			return "←"
		KEY_RIGHT:
			return "→"
		KEY_UP:
			return "↑"
		KEY_DOWN:
			return "↓"
		KEY_PAGEUP:
			return "PgUp"
		KEY_PAGEDOWN:
			return "PgDn"
		KEY_BACKSPACE:
			return "Bksp"
		KEY_TAB:
			return "Tab"
		KEY_DELETE:
			return "Del"
		KEY_HOME:
			return "Home"
		KEY_END:
			return "End"
		KEY_PERIOD:
			return "."
		KEY_COMMA:
			return ","
		_:
			var s := OS.get_keycode_string(keycode)
			return s if not s.is_empty() else "Key %d" % keycode


## 比對輸入事件對應的遊戲動作（優先檢查自訂按鍵，其次相容預設電視 6 鍵動作）。
static func match_action(event: InputEvent) -> String:
	_ensure_loaded()
	if event is InputEventKey:
		var kev := event as InputEventKey
		if kev.pressed and not kev.echo:
			var kc := int(kev.keycode)
			if kc == 0:
				kc = int(kev.physical_keycode)
			# 1) 優先比對使用者明確自訂的按鍵
			for item in ACTIONS:
				var aid: String = str(item["id"])
				if _custom.has(aid) and int(_custom[aid]) == kc:
					return aid
			# 2) 若此鍵未自訂，則走未重綁的預設 ui_* 動作
			for item in ACTIONS:
				var aid: String = str(item["id"])
				if _custom.has(aid):
					continue
				var ui_act: String = str(item["ui_action"])
				if not ui_act.is_empty() and event.is_action_pressed(ui_act):
					return aid
			return ""
	# 非鍵盤事件（手掣／Android TV D-Pad）：比對預設 ui_* 動作
	for item in ACTIONS:
		var ui_act: String = str(item["ui_action"])
		if not ui_act.is_empty() and event.is_action_pressed(ui_act):
			return str(item["id"])
	return ""
