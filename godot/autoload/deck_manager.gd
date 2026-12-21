extends Node
## DeckManager — 每分類一個 Fisher–Yates 洗牌袋＋12 小時已出題記錄
## 不分難度共用同一個分類袋與 seen 記錄；user://seen.json 格式 { id: unix_timestamp }。

const SEEN_PATH := "user://seen.json"
const TTL_SECONDS := 12 * 60 * 60  # 43200 = 12 小時
const LEVELS: Array[String] = ["all", "easy", "medium", "hard"]

var rng := RandomNumberGenerator.new()
var _seen: Dictionary = {}                 # item_id -> unix timestamp
var _bags: Dictionary = {}                 # cat_id -> Array[String] (bag front = index 0)
var _last_drawn: Dictionary = {}           # cat_id -> last drawn item_id
var _last_cycle_order: Dictionary = {}     # cat_id -> previous full bag order
var _bank_loader: Node = null
var _time_provider: Callable = Callable()
var _seen_loaded := false


func _init() -> void:
	rng.randomize()


func _ready() -> void:
	load_seen()


## 測試或嵌入時可注入已載入題庫的 BankLoader；一般由 /root/BankLoader autoload 提供。
func set_bank_loader(loader: Node) -> void:
	_bank_loader = loader


## 測試 TTL 時可注入時間來源（回傳 unix 秒）；不設定則使用系統時間。
func set_time_provider(provider: Callable) -> void:
	_time_provider = provider


func _now() -> int:
	if _time_provider.is_valid():
		return int(_time_provider.call())
	return int(Time.get_unix_time_from_system())


func _resolve_bank() -> Node:
	if _bank_loader != null and is_instance_valid(_bank_loader):
		return _bank_loader
	var loop := Engine.get_main_loop()
	if loop is SceneTree:
		var tree: SceneTree = loop as SceneTree
		if tree.root != null:
			var node := tree.root.get_node_or_null("BankLoader")
			if node != null:
				_bank_loader = node
				return node
			node = tree.root.find_child("BankLoader", true, false)
			if node != null:
				_bank_loader = node
				return node
	# 不在 SceneTree 或沒有 autoload：退回獨立載入（方便 headless 單元測試）
	var script: Script = load("res://autoload/bank_loader.gd")
	if script != null:
		var fallback: Variant = script.new()
		if fallback != null and fallback is Node:
			if fallback.has_method("load_bank"):
				fallback.call("load_bank")
			_bank_loader = fallback
			return fallback
	return null


func _bank_items(cat_id: String) -> Array:
	var bank := _resolve_bank()
	if bank == null:
		return []
	if bank.has_method("is_loaded") and not bool(bank.call("is_loaded")):
		if bank.has_method("load_bank"):
			bank.call("load_bank")
	if not bank.has_method("items"):
		return []
	var raw: Variant = bank.call("items", cat_id)
	if typeof(raw) != TYPE_ARRAY:
		return []
	return raw


# ---------------------------------------------------------------------------
# seen 記錄（user://seen.json）
# ---------------------------------------------------------------------------

func _read_timestamp(raw: Variant) -> int:
	match typeof(raw):
		TYPE_INT:
			return int(raw)
		TYPE_FLOAT:
			if is_nan(raw) or is_inf(raw):
				return -1
			return int(raw)
		_:
			return -1


func _write_seen_raw() -> bool:
	var file := FileAccess.open(SEEN_PATH, FileAccess.WRITE)
	if file == null:
		push_error("DeckManager: 無法寫入 %s" % SEEN_PATH)
		return false
	file.store_string(JSON.stringify(_seen))
	file.close()
	return true


func _load_seen_from_disk(repair := true) -> void:
	var now := _now()
	var next_seen: Dictionary = {}
	var had_file := FileAccess.file_exists(SEEN_PATH)
	var should_rewrite := false
	if had_file:
		var file := FileAccess.open(SEEN_PATH, FileAccess.READ)
		if file == null:
			_seen = {}
			_seen_loaded = true
			return
		var raw_text := file.get_as_text()
		file.close()
		if raw_text.strip_edges().is_empty():
			should_rewrite = true
		else:
			var parser := JSON.new()
			if parser.parse(raw_text) != OK:
				should_rewrite = true  # 壞 JSON：安全降級成空記錄
			else:
				var parsed: Variant = parser.data
				if typeof(parsed) != TYPE_DICTIONARY:
					should_rewrite = true
				else:
					var parsed_dict: Dictionary = parsed
					for raw_key in parsed_dict.keys():
						var item_id := str(raw_key)
						var ts := _read_timestamp(parsed_dict[raw_key])
						if item_id.is_empty() or ts < 0:
							should_rewrite = true
							continue
						if now - ts >= TTL_SECONDS:
							should_rewrite = true  # 過期：讀取時自動淘汰
							continue
						next_seen[item_id] = ts
	_seen = next_seen
	_seen_loaded = true
	if had_file and should_rewrite and repair:
		_write_seen_raw()


func _sync_seen() -> void:
	_load_seen_from_disk(true)


## 由磁碟重新載入並淘汰過期記錄（亦方便測試 TTL）。
func load_seen() -> void:
	_load_seen_from_disk(true)


func _prune_seen_memory() -> bool:
	var now := _now()
	var removed := false
	for item_id in _seen.keys():
		var ts := int(_seen[item_id])
		if now - ts >= TTL_SECONDS:
			_seen.erase(item_id)
			removed = true
	return removed


func _save_seen() -> bool:
	_prune_seen_memory()
	return _write_seen_raw()


func mark_seen(item_id: String) -> void:
	var clean_id := item_id.strip_edges()
	if clean_id.is_empty():
		return
	_sync_seen()
	_seen[clean_id] = _now()  # 寫入時亦會夾帶淘汰過期記錄
	_save_seen()


func reset_seen(cat_id: String = "") -> void:
	_sync_seen()
	if cat_id.is_empty():
		_seen.clear()
		_bags.clear()
		_last_drawn.clear()
		_last_cycle_order.clear()
	else:
		for item in _bank_items(cat_id):
			var item_id := str((item as Dictionary).get("id", ""))
			if not item_id.is_empty():
				_seen.erase(item_id)
		# 題庫未載入時仍可用 id 前綴（cat_id:index）清理
		var prefix := cat_id + ":"
		for existing_id in _seen.keys():
			if str(existing_id).begins_with(prefix):
				_seen.erase(existing_id)
		_bags.erase(cat_id)
		_last_drawn.erase(cat_id)
		_last_cycle_order.erase(cat_id)
	_save_seen()


func stats(cat_id: String = "") -> Dictionary:
	_sync_seen()
	var scope := _bank_items(cat_id)
	var total := scope.size()
	var seen_count := 0
	for item in scope:
		var item_id := str((item as Dictionary).get("id", ""))
		if _seen.has(item_id):
			seen_count += 1
	return {"seen": seen_count, "total": total}


# ---------------------------------------------------------------------------
# 洗牌袋（真正 Fisher–Yates）
# ---------------------------------------------------------------------------

func _fisher_yates(arr: Array) -> void:
	for i in range(arr.size() - 1, 0, -1):
		var j := rng.randi_range(0, i)
		if j != i:
			var tmp: Variant = arr[i]
			arr[i] = arr[j]
			arr[j] = tmp


func _level_matches(item: Dictionary, level: String) -> bool:
	if level.is_empty() or level == "all":
		return true
	return str(item.get("lv", "")).to_lower() == level


func _new_bag(cat_id: String, items: Array) -> Array:
	var unseen_ids: Array = []
	var seen_ids: Array = []
	for item in items:
		var item_id := str((item as Dictionary).get("id", ""))
		if item_id.is_empty():
			continue
		if _seen.has(item_id):
			seen_ids.append(item_id)
		else:
			unseen_ids.append(item_id)
	_fisher_yates(unseen_ids)
	_fisher_yates(seen_ids)
	var bag: Array = []
	bag.append_array(unseen_ids)  # 未出過的新題優先
	bag.append_array(seen_ids)    # 已出過區段亦重新 Fisher–Yates

	# 新一圈的袋不可與上一圈完全同序
	var prev: Variant = _last_cycle_order.get(cat_id, [])
	if typeof(prev) == TYPE_ARRAY and not (prev as Array).is_empty() and bag == prev:
		_fisher_yates(unseen_ids)
		_fisher_yates(seen_ids)
		bag.clear()
		bag.append_array(unseen_ids)
		bag.append_array(seen_ids)
		if bag == prev and bag.size() > 1:
			if unseen_ids.size() > 1:
				var t0: Variant = bag[0]
				bag[0] = bag[1]
				bag[1] = t0
			elif seen_ids.size() > 1:
				var offset := unseen_ids.size()
				var t1: Variant = bag[offset]
				bag[offset] = bag[offset + 1]
				bag[offset + 1] = t1
			else:
				var t2: Variant = bag[0]
				bag[0] = bag[1]
				bag[1] = t2

	# 重洗時避開「新一圈第一題 == 上一題」（多於一題時）
	var last := str(_last_drawn.get(cat_id, ""))
	if bag.size() > 1 and not last.is_empty() and str(bag[0]) == last:
		var swap_idx := 1
		if unseen_ids.size() > 1:
			swap_idx = rng.randi_range(1, unseen_ids.size() - 1)
		else:
			swap_idx = rng.randi_range(1, bag.size() - 1)
		var tmp: Variant = bag[0]
		bag[0] = bag[swap_idx]
		bag[swap_idx] = tmp

	_last_cycle_order[cat_id] = bag.duplicate()
	return bag


func _pick_eligible_index(bag: Array, by_id: Dictionary, level: String, last_id: String) -> int:
	var first_idx := -1
	var second_idx := -1
	var eligible_count := 0
	for i in range(bag.size()):
		var item_id := str(bag[i])
		var raw_item: Variant = by_id.get(item_id, null)
		if typeof(raw_item) != TYPE_DICTIONARY:
			continue
		if not _level_matches(raw_item as Dictionary, level):
			continue
		eligible_count += 1
		if first_idx < 0:
			first_idx = i
		elif second_idx < 0:
			second_idx = i
		if eligible_count >= 2:
			break
	if first_idx < 0:
		return -1
	if eligible_count > 1 and str(bag[first_idx]) == last_id and second_idx >= 0:
		return second_idx
	return first_idx


## 抽一題；level = "all" 或 "easy"／"medium"／"hard"。
## 抽題不會自動 mark_seen（由呼叫方在題目展示後呼叫），袋與 seen 跨難度共用。
func draw(cat_id: String, level: String = "all") -> Dictionary:
	var lvl := level.strip_edges().to_lower()
	if lvl.is_empty():
		lvl = "all"
	if not LEVELS.has(lvl):
		return {}
	_sync_seen()
	var items := _bank_items(cat_id)
	if items.is_empty():
		return {}

	var has_eligible := false
	var by_id: Dictionary = {}
	for item in items:
		var dict: Dictionary = item
		var id := str(dict.get("id", ""))
		if id.is_empty():
			continue
		by_id[id] = dict
		if _level_matches(dict, lvl):
			has_eligible = true
	if not has_eligible or by_id.is_empty():
		return {}

	var bag: Array = []
	if _bags.has(cat_id) and typeof(_bags[cat_id]) == TYPE_ARRAY and not (_bags[cat_id] as Array).is_empty():
		bag = _bags[cat_id]
	else:
		bag = _new_bag(cat_id, items)
		_bags[cat_id] = bag

	# 若呼叫方中途 mark_seen，維持「袋內未出過題目全部排在已出過之前」
	var still_unseen: Array = []
	var already_seen: Array = []
	for bag_id in bag:
		if _seen.has(str(bag_id)):
			already_seen.append(bag_id)
		else:
			still_unseen.append(bag_id)
	if not already_seen.is_empty():
		var partitioned: Array = []
		partitioned.append_array(still_unseen)
		partitioned.append_array(already_seen)
		if partitioned != bag:
			bag = partitioned
			_bags[cat_id] = bag

	var last_id := str(_last_drawn.get(cat_id, ""))
	var pick_idx := _pick_eligible_index(bag, by_id, lvl, last_id)
	if pick_idx < 0:
		# 此難度在現有袋中已抽完：重洗整個分類袋再揀
		bag = _new_bag(cat_id, items)
		_bags[cat_id] = bag
		pick_idx = _pick_eligible_index(bag, by_id, lvl, last_id)
		if pick_idx < 0:
			return {}

	var chosen_id := str(bag[pick_idx])
	bag.remove_at(pick_idx)
	_bags[cat_id] = bag
	var chosen: Variant = by_id.get(chosen_id, null)
	if typeof(chosen) != TYPE_DICTIONARY:
		return {}
	_last_drawn[cat_id] = chosen_id
	return (chosen as Dictionary).duplicate(true)
