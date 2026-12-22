extends Node
## ConfigStore — 派對設定持久化（user://config.json）
## 純 GDScript 4、無外部依賴；所有值都會驗證／夾到合法範圍。
## 由 project.godot 以 ConfigStore 名稱掛成 autoload，也可 preload 後 .new() 測試。

signal changed(keys: Array)

const CONFIG_PATH := "user://config.json"
const DIFFICULTIES: Array[String] = ["all", "easy", "medium", "hard"]
const TURN_OPTIONS: Array[int] = [30, 60, 90, 120]
const DEFAULT_TEAM_NAMES: Array[String] = ["獅子王子", "熊貓皇帝", "柴犬將軍", "白兔公主"]
const NUMERIC_RANGES := {
	"rounds": [1, 5],
	"skip_limit": [0, 20],
	"foul_penalty": [0, 5],
	"team_count": [2, 4],
}

var _data: Dictionary = {}
var _loaded := false


func _ready() -> void:
	load_config()


func _defaults() -> Dictionary:
	return {
		"sound_on": true,
		"bank_id": "hk-tw-food",
		"difficulty": "all",
		"turn_seconds": 90,
		"rounds": 2,
		"skip_limit": 3,
		"foul_penalty": 1,
		"team_count": 2,
		"team_names": DEFAULT_TEAM_NAMES.duplicate(),
	}


func _ensure_loaded() -> void:
	if not _loaded:
		load_config()


func _error(key: String, reason: String) -> Dictionary:
	return {"ok": false, "error": "%s：%s" % [key, reason]}


func _coerce_int_value(raw: Variant, key: String) -> Dictionary:
	match typeof(raw):
		TYPE_INT:
			return {"ok": true, "value": int(raw)}
		TYPE_FLOAT:
			if is_nan(raw) or is_inf(raw):
				return _error(key, "不是有效數字")
			return {"ok": true, "value": int(raw)}
		TYPE_STRING:
			var text := str(raw).strip_edges()
			if not text.is_valid_int():
				return _error(key, "必須是整數")
			return {"ok": true, "value": text.to_int()}
		_:
			return _error(key, "必須是整數")


func _coerce_bool(raw: Variant) -> Dictionary:
	match typeof(raw):
		TYPE_BOOL:
			return {"ok": true, "value": bool(raw)}
		TYPE_INT:
			if int(raw) == 0 or int(raw) == 1:
				return {"ok": true, "value": int(raw) == 1}
			return _error("sound_on", "必須是布林值")
		TYPE_STRING:
			var text := str(raw).strip_edges().to_lower()
			if text in ["true", "false", "1", "0", "on", "off", "yes", "no"]:
				return {"ok": true, "value": text in ["true", "1", "on", "yes"]}
			return _error("sound_on", "必須是布林值")
		_:
			return _error("sound_on", "必須是布林值")


func _coerce_turn_seconds(raw: Variant) -> Dictionary:
	var res := _coerce_int_value(raw, "turn_seconds")
	if not bool(res.get("ok", false)):
		return res
	var n: int = int(res.get("value", 90))
	# 離散選項以最近合法值夾緊（低於 30 → 30；高於 120 → 120）
	var best: int = TURN_OPTIONS[0]
	var best_dist: int = absi(n - best)
	for option in TURN_OPTIONS:
		var dist: int = absi(n - option)
		if dist < best_dist:
			best = option
			best_dist = dist
	return {"ok": true, "value": best}


func _coerce_team_names(raw: Variant) -> Dictionary:
	if typeof(raw) != TYPE_ARRAY:
		return _error("team_names", "必須是字串陣列")
	var source: Array = raw
	if source.size() < 2 or source.size() > 4:
		return _error("team_names", "必須有 2–4 個隊名")
	var names: Array[String] = []
	for entry in source:
		if typeof(entry) != TYPE_STRING and typeof(entry) != TYPE_STRING_NAME:
			return _error("team_names", "隊名必須是字串")
		var clean := str(entry).strip_edges()
		if clean.is_empty():
			return _error("team_names", "隊名不可空白")
		names.append(clean)
	return {"ok": true, "value": names}


func _validate_value(key: String, raw: Variant) -> Dictionary:
	match key:
		"sound_on":
			return _coerce_bool(raw)
		"bank_id":
			if typeof(raw) != TYPE_STRING and typeof(raw) != TYPE_STRING_NAME:
				return _error(key, "必須是字串")
			var bank_id := str(raw).strip_edges()
			if bank_id.is_empty():
				return _error(key, "不可空白")
			return {"ok": true, "value": bank_id}
		"difficulty":
			if typeof(raw) != TYPE_STRING and typeof(raw) != TYPE_STRING_NAME:
				return _error(key, "必須是字串")
			var difficulty := str(raw).strip_edges().to_lower()
			if not DIFFICULTIES.has(difficulty):
				return _error(key, "只接受 all／easy／medium／hard")
			return {"ok": true, "value": difficulty}
		"turn_seconds":
			return _coerce_turn_seconds(raw)
		"rounds", "skip_limit", "foul_penalty", "team_count":
			var range_for_key: Array = NUMERIC_RANGES[key]
			var res := _coerce_int_value(raw, key)
			if not bool(res.get("ok", false)):
				return res
			var lo: int = int(range_for_key[0])
			var hi: int = int(range_for_key[1])
			return {"ok": true, "value": clampi(int(res.get("value", lo)), lo, hi)}
		"team_names":
			return _coerce_team_names(raw)
		_:
			return _error(key, "未知設定鍵")


func get_value(key: String, default_val: Variant = null) -> Variant:
	_ensure_loaded()
	if _data.has(key):
		return _data[key]
	return default_val


func set_value(key: String, value: Variant) -> bool:
	_ensure_loaded()
	var res := _validate_value(key, value)
	if not bool(res.get("ok", false)):
		return false
	var next_value: Variant = res.get("value")
	if _data.has(key) and _data[key] == next_value:
		return true
	_data[key] = next_value
	save_config()
	emit_signal("changed", [key])
	return true


## 套用一批設定：合法值（含邊界 clamp）寫入；無效／未知值忽略並列出錯誤。
## 有實際變更時存檔並發 changed(keys)。錯誤訊息包含出錯的鍵名。
func apply(patch: Dictionary) -> Array[String]:
	_ensure_loaded()
	var errors: Array[String] = []
	var changed_keys: Array[String] = []
	for raw_key in patch.keys():
		var key := str(raw_key)
		var res := _validate_value(key, patch[raw_key])
		if not bool(res.get("ok", false)):
			errors.append(str(res.get("error", "%s：無效值" % key)))
			continue
		var next_value: Variant = res.get("value")
		if _data.has(key) and _data[key] == next_value:
			continue
		_data[key] = next_value
		changed_keys.append(key)
	if not changed_keys.is_empty():
		save_config()
		emit_signal("changed", changed_keys)
	return errors


func to_dict() -> Dictionary:
	_ensure_loaded()
	var copy: Dictionary = _data.duplicate(true)
	return copy


func load_config() -> void:
	_loaded = true
	_data = _defaults()
	if not FileAccess.file_exists(CONFIG_PATH):
		return
	var file := FileAccess.open(CONFIG_PATH, FileAccess.READ)
	if file == null:
		return
	var raw_text := file.get_as_text()
	file.close()
	if raw_text.strip_edges().is_empty():
		return
	var parser := JSON.new()
	if parser.parse(raw_text) != OK:
		return  # 壞 JSON：安全降級回預設值（不讓 JSON.parse_string 印引擎錯誤）
	var parsed: Variant = parser.data
	if typeof(parsed) != TYPE_DICTIONARY:
		return
	var patch: Dictionary = parsed
	for key in patch.keys():
		var res := _validate_value(str(key), patch[key])
		if bool(res.get("ok", false)):
			_data[str(key)] = res.get("value")


func save_config() -> bool:
	_ensure_loaded()
	var file := FileAccess.open(CONFIG_PATH, FileAccess.WRITE)
	if file == null:
		push_error("ConfigStore.save_config: 無法寫入 %s" % CONFIG_PATH)
		return false
	file.store_string(JSON.stringify(_data, "\t"))
	file.close()
	return true
