extends Node

signal state_changed
signal config_applied

const LOCAL_STATE_PATH := "user://local_state.cfg"
const CONFIG_TEAM_SLOTS := 4

var _config_writing: bool = false
var _config_syncing: bool = false

var teams: Array[Dictionary] = []
var active_team_count: int = 4:
	set(value):
		active_team_count = clampi(value, 2, 4)
		if not _config_syncing:
			_persist_team_count()
			sync_team_names_to_config()
		state_changed.emit()

var rules: Dictionary = {
	"round_seconds": 90,
	"rounds_per_team": 2,
	"max_skips": 3,
	"foul_penalty": -1,
}

var words: PackedStringArray = PackedStringArray()
var pool: Array[String] = []
var used: Array[String] = []
var current_word: String = ""

var current_team_index: int = 0
var current_round: int = 1
var turn_index: int = 0
var skip_left: int = 3

var round_score_delta: int = 0
var round_ok: int = 0
var round_skip: int = 0
var round_foul: int = 0

var _last_undo: Dictionary = {}
var _rng: RandomNumberGenerator = RandomNumberGenerator.new()


func _init() -> void:
	_rng.randomize()
	_init_default_teams()


func _ready() -> void:
	if teams.is_empty():
		_init_default_teams()
	var store := _config_store()
	if store != null and store.has_signal("changed"):
		if not store.is_connected("changed", _on_config_changed):
			store.connect("changed", _on_config_changed)
	load_local_state()
	_ensure_words_loaded()


func _init_default_teams() -> void:
	teams = [
		{
			"id": "frog",
			"name": "青蛙隊",
			"color": Color("#34C759"),
			"ink_color": Color.WHITE,
			"card_texture": "res://theme/styleboxes/card_team_green.tres",
			"score": 0,
			"ok": 0,
			"skip": 0,
			"foul": 0,
			"order": 0,
		},
		{
			"id": "fox",
			"name": "狐狸隊",
			"color": Color("#FF6200"),
			"ink_color": Color.WHITE,
			"card_texture": "res://theme/styleboxes/card_team_orange.tres",
			"score": 0,
			"ok": 0,
			"skip": 0,
			"foul": 0,
			"order": 1,
		},
		{
			"id": "penguin",
			"name": "企鵝隊",
			"color": Color("#2563EB"),
			"ink_color": Color.WHITE,
			"card_texture": "res://theme/styleboxes/card_team_cyan.tres",
			"score": 0,
			"ok": 0,
			"skip": 0,
			"foul": 0,
			"order": 2,
		},
		{
			"id": "chick",
			"name": "小雞隊",
			"color": Color("#F5C400"),
			"ink_color": Color("#3A1F00"),
			"card_texture": "res://theme/styleboxes/card_team_yellow.tres",
			"score": 0,
			"ok": 0,
			"skip": 0,
			"foul": 0,
			"order": 3,
		},
		{
			"id": "octopus",
			"name": "章魚隊",
			"color": Color("#EF4444"),
			"ink_color": Color.WHITE,
			"card_texture": "res://theme/styleboxes/card_team_red.tres",
			"score": 0,
			"ok": 0,
			"skip": 0,
			"foul": 0,
			"order": 4,
		},
		{
			"id": "bunny",
			"name": "兔兔隊",
			"color": Color("#EC4899"),
			"ink_color": Color.WHITE,
			"card_texture": "res://theme/styleboxes/card_team_pink.tres",
			"score": 0,
			"ok": 0,
			"skip": 0,
			"foul": 0,
			"order": 5,
		},
		{
			"id": "dolphin",
			"name": "海豚隊",
			"color": Color("#14B8A6"),
			"ink_color": Color.WHITE,
			"card_texture": "res://theme/styleboxes/card_team_teal.tres",
			"score": 0,
			"ok": 0,
			"skip": 0,
			"foul": 0,
			"order": 6,
		},
		{
			"id": "bear",
			"name": "棕熊隊",
			"color": Color("#8B5E3C"),
			"ink_color": Color.WHITE,
			"card_texture": "res://theme/styleboxes/card_team_brown.tres",
			"score": 0,
			"ok": 0,
			"skip": 0,
			"foul": 0,
			"order": 7,
		},
	]


func _ensure_words_loaded() -> void:
	if words.size() > 0:
		return
	var bs := get_node_or_null("/root/BackendSync")
	if bs != null and bs.has_method("load_offline_seed"):
		var loaded: PackedStringArray = bs.call("load_offline_seed")
		if loaded.size() > 0:
			words = loaded


# ---------------------------------------------------------------------------
# ConfigStore 單一設定來源（user://config.json）
# 舊 API（rules / set_rule / set_team_name / active_team_count）保持不變，
# 但持久化一律寫入 ConfigStore；ConfigStore.changed（含手機 POST /api/config）
# 會即時同步回來，且不清空 current_word、分數、turn_index 或 skip_left。
# ---------------------------------------------------------------------------

func _config_store() -> Node:
	if not is_inside_tree():
		return null
	return get_node_or_null("/root/ConfigStore")


func _store_set(key: String, value: Variant) -> void:
	var store := _config_store()
	if store == null or not store.has_method("set_value"):
		return
	_config_writing = true
	store.call("set_value", key, value)
	_config_writing = false


func _on_config_changed(_keys: Array) -> void:
	if _config_syncing or _config_writing:
		return
	_sync_from_config_store(true)


## 讀取 ConfigStore 並套用設定欄位；只更新設定，不重置進行中的回合狀態。
func _sync_from_config_store(emit_signals: bool = false) -> bool:
	var store := _config_store()
	if store == null or not store.has_method("to_dict"):
		return false
	var data: Dictionary = store.call("to_dict")
	_config_syncing = true
	if data.has("turn_seconds"):
		rules["round_seconds"] = clampi(int(data.get("turn_seconds", 90)), 5, 600)
	if data.has("rounds"):
		rules["rounds_per_team"] = clampi(int(data.get("rounds", 2)), 1, 10)
	if data.has("skip_limit"):
		rules["max_skips"] = clampi(int(data.get("skip_limit", 3)), 0, 20)
	if data.has("foul_penalty"):
		# ConfigStore：0 = 不扣分、1–5 = 扣 N 分；GameState 舊介面以負數表示扣分。
		rules["foul_penalty"] = -clampi(int(data.get("foul_penalty", 1)), 0, 5)
	if data.has("team_count"):
		active_team_count = clampi(int(data.get("team_count", 2)), 2, 4)
	var names: Variant = data.get("team_names", [])
	if typeof(names) == TYPE_ARRAY:
		_apply_team_names_from_config(names)
	_config_syncing = false
	if emit_signals:
		config_applied.emit()
		state_changed.emit()
	return true


func _apply_team_names_from_config(raw_names: Array) -> void:
	var limit := mini(CONFIG_TEAM_SLOTS, mini(raw_names.size(), teams.size()))
	for i in range(limit):
		if typeof(raw_names[i]) != TYPE_STRING and typeof(raw_names[i]) != TYPE_STRING_NAME:
			continue
		var nm := str(raw_names[i]).strip_edges()
		if nm.is_empty():
			continue
		teams[i]["name"] = nm
		if str(teams[i].get("id", "")) == "chick":
			teams[i]["ink_color"] = Color("#3A1F00")


## 把目前前 4 個隊伍的隊名寫回 ConfigStore（2–4 個字串；值相同時 ConfigStore 不發訊號）。
func sync_team_names_to_config() -> void:
	if _config_syncing or teams.is_empty():
		return
	var names: Array = []
	for i in range(mini(CONFIG_TEAM_SLOTS, teams.size())):
		var nm := str(teams[i].get("name", "")).strip_edges()
		if nm.is_empty():
			nm = "隊伍 %d" % (i + 1)
		names.append(nm)
	if names.size() < 2:
		return
	_store_set("team_names", names)


func _persist_team_count() -> void:
	_store_set("team_count", active_team_count)


func _persist_rule_to_config(key: String) -> void:
	match key:
		"round_seconds":
			_store_set("turn_seconds", int(rules.get("round_seconds", 90)))
		"rounds_per_team":
			_store_set("rounds", clampi(int(rules.get("rounds_per_team", 2)), 1, 5))
		"max_skips":
			var ms := int(rules.get("max_skips", 3))
			if ms >= 0:
				_store_set("skip_limit", clampi(ms, 0, 20))
			# -1（無限跳過）是舊版專用 sentinel，ConfigStore 無對應值，只保留於本局記憶體。
		"foul_penalty":
			_store_set("foul_penalty", clampi(-int(rules.get("foul_penalty", -1)), 0, 5))


func set_active_team_count(n: int) -> void:
	active_team_count = clampi(n, 2, 4)


func get_active_teams() -> Array[Dictionary]:
	var result: Array[Dictionary] = []
	var count := mini(active_team_count, teams.size())
	for i in range(count):
		result.append(teams[i])
	return result


func get_current_team() -> Dictionary:
	if teams.is_empty():
		return {}
	return teams[clampi(current_team_index, 0, teams.size() - 1)]


func apply_config(cfg: Dictionary) -> void:
	if cfg.has("rules") and typeof(cfg["rules"]) == TYPE_DICTIONARY:
		var r: Dictionary = cfg["rules"]
		if r.has("round_seconds"):
			rules["round_seconds"] = clampi(int(r["round_seconds"]), 5, 600)
		if r.has("rounds_per_team"):
			rules["rounds_per_team"] = clampi(int(r["rounds_per_team"]), 1, 5)
		if r.has("max_skips"):
			var ms := int(r["max_skips"])
			if ms < 0:
				rules["max_skips"] = -1
			else:
				rules["max_skips"] = clampi(ms, 0, 20)
		if r.has("foul_penalty"):
			var fp := int(r["foul_penalty"])
			rules["foul_penalty"] = -1 if fp < 0 else 0
		# 可表示的規則值同步寫入 ConfigStore（唯一持久化來源）；-1 無限跳過僅存在本局記憶體。
		for key in ["round_seconds", "rounds_per_team", "max_skips", "foul_penalty"]:
			if r.has(key):
				_persist_rule_to_config(key)

	if cfg.has("teams_override") and typeof(cfg["teams_override"]) == TYPE_ARRAY:
		var overrides: Array = cfg["teams_override"]
		for item in overrides:
			if typeof(item) != TYPE_DICTIONARY:
				continue
			var tid := str(item.get("id", ""))
			var tname := str(item.get("name", "")).strip_edges()
			if tid.is_empty() or tname.is_empty():
				continue
			for t in teams:
				if str(t["id"]) == tid:
					t["name"] = tname
					if tid == "chick":
						t["ink_color"] = Color("#3A1F00")
					break

	if cfg.has("words"):
		var raw_words = cfg["words"]
		var parsed := PackedStringArray()
		if raw_words is PackedStringArray:
			for w in raw_words:
				var trimmed: String = str(w).strip_edges()
				if not trimmed.is_empty():
					parsed.append(trimmed)
		elif raw_words is Array:
			for w in raw_words:
				var trimmed: String = str(w).strip_edges()
				if not trimmed.is_empty():
					parsed.append(trimmed)
		if parsed.size() > 0:
			words = parsed

	config_applied.emit()
	state_changed.emit()


func load_local_state() -> void:
	# 規則／隊數／隊名唯一來源是 ConfigStore（user://config.json）。
	_sync_from_config_store(false)

	# local_state.cfg 只保留自訂題庫文字（words）這類 ConfigStore 沒有的內容。
	var cfg := ConfigFile.new()
	if cfg.load(LOCAL_STATE_PATH) != OK:
		return

	if cfg.has_section_key("words", "list"):
		var raw = cfg.get_value("words", "list", [])
		var parsed := _filter_words(raw)
		if parsed.size() > 0:
			words = parsed


func save_local_state() -> void:
	var cfg := ConfigFile.new()
	var words_arr: Array[String] = []
	for w in words:
		words_arr.append(str(w))
	cfg.set_value("words", "list", words_arr)
	cfg.save(LOCAL_STATE_PATH)


func set_rule(key: String, value: Variant) -> void:
	if not _apply_single_rule(key, value):
		return
	_persist_rule_to_config(key)
	state_changed.emit()


func _apply_single_rule(key: String, value: Variant) -> bool:
	match key:
		"round_seconds":
			rules["round_seconds"] = clampi(int(value), 5, 600)
			return true
		"rounds_per_team":
			rules["rounds_per_team"] = clampi(int(value), 1, 10)
			return true
		"max_skips":
			var ms := int(value)
			rules["max_skips"] = -1 if ms < 0 else clampi(ms, 0, 20)
			return true
		"foul_penalty":
			var fp := int(value)
			rules["foul_penalty"] = -clampi(-fp, 0, 5) if fp < 0 else 0
			return true
	return false


func set_words(lines: PackedStringArray) -> int:
	var parsed := _filter_words(lines)
	words = parsed
	pool.clear()
	used.clear()
	save_local_state()
	state_changed.emit()
	return words.size()


func restore_default_words() -> int:
	var loaded := PackedStringArray()
	var bs: Node = get_node_or_null("/root/BackendSync") if is_inside_tree() else null
	if bs != null and bs.has_method("load_offline_seed"):
		loaded = bs.call("load_offline_seed")
	elif FileAccess.file_exists("res://assets/data/seed.txt"):
		var f := FileAccess.open("res://assets/data/seed.txt", FileAccess.READ)
		if f != null:
			while not f.eof_reached():
				var line := f.get_line().strip_edges()
				if not line.is_empty():
					loaded.append(line)
			f.close()
	words = loaded
	pool.clear()
	used.clear()
	save_local_state()
	state_changed.emit()
	return words.size()


func set_team_name(idx: int, new_name: String) -> void:
	if idx < 0 or idx >= teams.size():
		return
	var trimmed := new_name.strip_edges()
	if trimmed.is_empty():
		return
	teams[idx]["name"] = trimmed
	if str(teams[idx]["id"]) == "chick":
		teams[idx]["ink_color"] = Color("#3A1F00")
	sync_team_names_to_config()
	state_changed.emit()


func _filter_words(raw_words: Variant) -> PackedStringArray:
	var parsed := PackedStringArray()
	if raw_words is PackedStringArray:
		for w in raw_words:
			var trimmed: String = str(w).strip_edges()
			if not trimmed.is_empty():
				parsed.append(trimmed)
	elif raw_words is Array:
		for w in raw_words:
			var trimmed: String = str(w).strip_edges()
			if not trimmed.is_empty():
				parsed.append(trimmed)
	return parsed


func start_new_game() -> void:
	_ensure_words_loaded()
	for t in teams:
		t["score"] = 0
		t["ok"] = 0
		t["skip"] = 0
		t["foul"] = 0

	current_team_index = 0
	current_round = 1
	turn_index = 0
	current_word = ""
	_last_undo = {}

	pool.clear()
	used.clear()
	for w in words:
		pool.append(w)
	_fisher_yates_shuffle(pool)
	state_changed.emit()


func start_round() -> void:
	round_score_delta = 0
	round_ok = 0
	round_skip = 0
	round_foul = 0
	_last_undo = {}
	skip_left = int(rules.get("max_skips", 3))
	draw_next_word()
	state_changed.emit()


func draw_next_word() -> String:
	if pool.is_empty():
		var source: Array[String] = []
		if used.size() > 0:
			for w in used:
				source.append(w)
		else:
			for w in words:
				source.append(w)

		var candidates: Array[String] = []
		if source.size() > 1 and not current_word.is_empty():
			for w in source:
				if w != current_word:
					candidates.append(w)
		else:
			candidates = source.duplicate()

		_fisher_yates_shuffle(candidates)
		pool = candidates
		used.clear()
		if not current_word.is_empty():
			used.append(current_word)

	if pool.is_empty():
		current_word = ""
		return ""

	var next_word: String = pool.pop_back()
	current_word = next_word
	used.append(next_word)
	return current_word


func _save_undo_snapshot() -> void:
	var t := teams[current_team_index]
	_last_undo = {
		"team_idx": current_team_index,
		"score": int(t["score"]),
		"ok": int(t["ok"]),
		"skip": int(t["skip"]),
		"foul": int(t["foul"]),
		"skip_left": skip_left,
		"round_score_delta": round_score_delta,
		"round_ok": round_ok,
		"round_skip": round_skip,
		"round_foul": round_foul,
		"word": current_word,
	}


func judge_correct() -> void:
	if teams.is_empty():
		return
	_save_undo_snapshot()
	var t := teams[current_team_index]
	t["score"] = int(t["score"]) + 1
	t["ok"] = int(t["ok"]) + 1
	round_score_delta += 1
	round_ok += 1
	draw_next_word()
	state_changed.emit()


func judge_foul() -> void:
	if teams.is_empty():
		return
	_save_undo_snapshot()
	var penalty := int(rules.get("foul_penalty", -1))
	var t := teams[current_team_index]
	t["score"] = int(t["score"]) + penalty
	t["foul"] = int(t["foul"]) + 1
	round_score_delta += penalty
	round_foul += 1
	draw_next_word()
	state_changed.emit()


func judge_skip() -> bool:
	if teams.is_empty():
		return false
	var max_skips := int(rules.get("max_skips", 3))
	if max_skips == 0:
		return false
	if max_skips > 0 and skip_left <= 0:
		return false

	_save_undo_snapshot()
	if max_skips > 0:
		skip_left -= 1
	var t := teams[current_team_index]
	t["skip"] = int(t["skip"]) + 1
	round_skip += 1
	draw_next_word()
	state_changed.emit()
	return true


func can_undo() -> bool:
	return not _last_undo.is_empty()


func undo_last() -> bool:
	if _last_undo.is_empty():
		return false
	var idx: int = int(_last_undo["team_idx"])
	var t := teams[idx]
	t["score"] = int(_last_undo["score"])
	t["ok"] = int(_last_undo["ok"])
	t["skip"] = int(_last_undo["skip"])
	t["foul"] = int(_last_undo["foul"])
	skip_left = int(_last_undo["skip_left"])
	round_score_delta = int(_last_undo["round_score_delta"])
	round_ok = int(_last_undo["round_ok"])
	round_skip = int(_last_undo["round_skip"])
	round_foul = int(_last_undo["round_foul"])

	if not current_word.is_empty():
		pool.append(current_word)
		if not used.is_empty() and used[used.size() - 1] == current_word:
			used.pop_back()
	current_word = str(_last_undo["word"])
	_last_undo = {}
	state_changed.emit()
	return true


func is_game_over() -> bool:
	var total_turns := active_team_count * int(rules.get("rounds_per_team", 2))
	return turn_index >= total_turns


func advance_turn() -> bool:
	turn_index += 1
	_last_undo = {}
	if is_game_over():
		state_changed.emit()
		return false
	current_team_index = turn_index % active_team_count
	current_round = int(turn_index / active_team_count) + 1
	state_changed.emit()
	return true


func get_ranked_teams() -> Array[Dictionary]:
	var active: Array[Dictionary] = []
	var count := mini(active_team_count, teams.size())
	for i in range(count):
		active.append(teams[i].duplicate(true))

	active.sort_custom(func(a: Dictionary, b: Dictionary) -> bool:
		var sa := int(a["score"])
		var sb := int(b["score"])
		if sa != sb:
			return sa > sb
		var oa := int(a["ok"])
		var ob := int(b["ok"])
		if oa != ob:
			return oa > ob
		return int(a["order"]) < int(b["order"])
	)

	var prev_score: int = 0
	var has_prev := false
	var current_rank: int = 1
	for i in range(active.size()):
		var s := int(active[i]["score"])
		if not has_prev or s != prev_score:
			current_rank = i + 1
			prev_score = s
			has_prev = true
		active[i]["rank"] = current_rank
		active[i]["is_champion"] = (current_rank == 1)

	return active


func _fisher_yates_shuffle(arr: Array[String]) -> void:
	for i in range(arr.size() - 1, 0, -1):
		var j := _rng.randi_range(0, i)
		var tmp := arr[i]
		arr[i] = arr[j]
		arr[j] = tmp
