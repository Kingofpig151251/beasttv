extends SceneTree
## BeastTV Godot 資料層 headless 測試
## 執行：godot --headless --script res://tests/data_test.gd
## 全部 PASS → quit(0)；任一 FAIL → 印出原因並 quit(1)。

const ConfigStoreScript = preload("res://autoload/config_store.gd")
const BankLoaderScript = preload("res://autoload/bank_loader.gd")
const DeckManagerScript = preload("res://autoload/deck_manager.gd")
const SAMPLE_PATH := "res://assets/data/question-bank-v2.json"
const CONFIG_PATH := "user://config.json"
const SEEN_PATH := "user://seen.json"

var passed := 0
var failed := 0
var failures: Array[String] = []


func check(condition: bool, label: String) -> void:
	if condition:
		passed += 1
		print("  PASS  %s" % label)
	else:
		failed += 1
		failures.append(label)
		printerr("  FAIL  %s" % label)


func _init() -> void:
	print("=== BeastTV Godot data layer tests ===")
	_remove_user_file("config.json")
	_remove_user_file("seen.json")
	_test_config()
	_test_bank()
	_test_deck()
	_remove_user_file("config.json")
	_remove_user_file("seen.json")
	print("\n=== RESULT: %d passed, %d failed ===" % [passed, failed])
	if failed == 0:
		print("ALL PASS")
		quit(0)
	else:
		for reason in failures:
			printerr("FAILED: %s" % reason)
		quit(1)


# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------

func _user_path(file_name: String) -> String:
	return ProjectSettings.globalize_path("user://" + file_name)


func _remove_user_file(file_name: String) -> void:
	var path := _user_path(file_name)
	if FileAccess.file_exists(path):
		DirAccess.remove_absolute(path)


func _write_user_file(file_name: String, text: String) -> bool:
	DirAccess.make_dir_recursive_absolute(ProjectSettings.globalize_path("user://"))
	var file := FileAccess.open("user://" + file_name, FileAccess.WRITE)
	if file == null:
		return false
	file.store_string(text)
	file.close()
	return true


func _errors_mention(errors: Array, needle: String) -> bool:
	for entry in errors:
		if str(entry).contains(needle):
			return true
	return false


# ---------------------------------------------------------------------------
# ConfigStore
# ---------------------------------------------------------------------------

func _test_config() -> void:
	print("\n[ConfigStore]")
	_remove_user_file("config.json")
	var store: Variant = ConfigStoreScript.new()
	store.load_config()

	check(store.get_value("sound_on", false) == true, "預設 sound_on = true")
	check(store.get_value("bank_id", "") == "hk-tw-food", "預設 bank_id = hk-tw-food")
	check(store.get_value("difficulty", "") == "all", "預設 difficulty = all")
	check(store.get_value("turn_seconds", 0) == 90, "預設 turn_seconds = 90")
	check(store.get_value("rounds", 0) == 2, "預設 rounds = 2")
	check(store.get_value("skip_limit", -1) == 3, "預設 skip_limit = 3")
	check(store.get_value("foul_penalty", -1) == 1, "預設 foul_penalty = 1")
	check(store.get_value("team_count", 0) == 2, "預設 team_count = 2")
	check(
		store.get_value("team_names", []) == ["獅子王子", "熊貓皇帝", "柴犬將軍", "白兔公主"],
		"預設 team_names 為四隊名稱"
	)
	check(store.get_value("not_exists", "fallback") == "fallback", "get_value 未知鍵回傳 default_val")

	# 訊號觸發
	var changed_events: Array = []
	store.connect("changed", func(keys: Array) -> void: changed_events.append(keys))

	# 邊界 clamp（數值、離散回合時間）
	var errs: Array = store.apply({
		"rounds": 99,
		"turn_seconds": 1,
		"team_count": 8,
		"skip_limit": -3,
		"foul_penalty": 10,
		"difficulty": "nightmare",
		"unknown_key": 1,
		"team_names": "not-an-array",
	})
	check(store.get_value("rounds", 0) == 5, "apply rounds 99 → clamp 5")
	check(store.get_value("turn_seconds", 0) == 30, "apply turn_seconds 1 → clamp 30")
	check(store.get_value("team_count", 0) == 4, "apply team_count 8 → clamp 4")
	check(store.get_value("skip_limit", -1) == 0, "apply skip_limit -3 → clamp 0")
	check(store.get_value("foul_penalty", -1) == 5, "apply foul_penalty 10 → clamp 5")
	check(store.get_value("difficulty", "") == "all", "無效 difficulty 被忽略並保留原值")
	check(not store.to_dict().has("unknown_key"), "未知鍵被忽略且不寫入")
	check(errs.size() >= 3, "apply 回傳錯誤／忽略清單")
	check(_errors_mention(errs, "difficulty"), "錯誤清單包含 difficulty")
	check(_errors_mention(errs, "unknown_key"), "錯誤清單包含 unknown_key")
	check(_errors_mention(errs, "team_names"), "錯誤清單包含 team_names")
	check(changed_events.size() == 1, "apply 變更後發一次 changed 訊號")
	if changed_events.size() == 1:
		var keys: Array = changed_events[0]
		check(keys.has("rounds") and keys.has("turn_seconds") and keys.has("team_count"), "changed 訊號帶變更鍵清單")

	# 另一端 clamp
	store.apply({"rounds": -9, "turn_seconds": 999, "team_count": 0, "skip_limit": 30, "foul_penalty": -2})
	check(store.get_value("rounds", 0) == 1, "apply rounds -9 → clamp 1")
	check(store.get_value("turn_seconds", 0) == 120, "apply turn_seconds 999 → clamp 120")
	check(store.get_value("team_count", 0) == 2, "apply team_count 0 → clamp 2")
	check(store.get_value("skip_limit", -1) == 20, "apply skip_limit 30 → clamp 20")
	check(store.get_value("foul_penalty", -1) == 0, "apply foul_penalty -2 → clamp 0")
	check(changed_events.size() == 2, "第二次 apply 再次觸發 changed")

	# 合法值、team_names、bank_id、sound_on
	var marker: int = changed_events.size()
	var valid_errs: Array = store.apply({
		"difficulty": "hard",
		"team_names": ["甲隊", "乙隊", "丙隊"],
		"bank_id": "animals",
		"sound_on": false,
	})
	check(valid_errs.is_empty(), "合法值 apply 無錯誤")
	check(store.get_value("difficulty", "") == "hard", "difficulty 合法值寫入")
	check(store.get_value("bank_id", "") == "animals", "bank_id 合法值寫入")
	check(store.get_value("sound_on", true) == false, "sound_on false 寫入")
	check(store.get_value("team_names", []) == ["甲隊", "乙隊", "丙隊"], "team_names 合法陣列寫入")
	check(changed_events.size() == marker + 1, "合法 apply 觸發 changed")

	# set_value
	check(store.set_value("rounds", 4) == true, "set_value 合法值回傳 true")
	check(store.get_value("rounds", 0) == 4, "set_value 更新值")
	check(store.set_value("difficulty", "easy") == true, "set_value difficulty easy")
	check(store.get_value("difficulty", "") == "easy", "set_value 更新 difficulty")
	check(store.set_value("difficulty", "bad") == false, "set_value 非法值回傳 false")
	check(store.get_value("difficulty", "") == "easy", "set_value 非法值不覆寫原值")

	# to_dict 深層副本
	var snapshot: Dictionary = store.to_dict()
	(snapshot["team_names"] as Array).append("突變隊")
	check((store.get_value("team_names", []) as Array).size() == 3, "to_dict 回傳副本，外部修改不影響 store")

	# 存檔與重新載入
	check(store.save_config() == true, "save_config 回傳 true")
	var on_disk: Variant = JSON.parse_string(FileAccess.get_file_as_string(CONFIG_PATH))
	check(typeof(on_disk) == TYPE_DICTIONARY, "user://config.json 為合法 JSON")
	var store2: Variant = ConfigStoreScript.new()
	store2.load_config()
	check(store2.get_value("difficulty", "") == "easy", "重新載入保留 difficulty")
	check(store2.get_value("rounds", 0) == 4, "重新載入保留 rounds")
	check(store2.get_value("team_names", []) == ["甲隊", "乙隊", "丙隊"], "重新載入保留 team_names")

	# 壞 JSON／缺檔安全降級
	_write_user_file("config.json", "{ this is broken json")
	var bad_store: Variant = ConfigStoreScript.new()
	bad_store.load_config()
	check(bad_store.get_value("turn_seconds", 0) == 90, "壞 JSON 降級回預設 turn_seconds")
	check(bad_store.get_value("rounds", 0) == 2, "壞 JSON 降級回預設 rounds")
	check(
		bad_store.get_value("team_names", []) == ["獅子王子", "熊貓皇帝", "柴犬將軍", "白兔公主"],
		"壞 JSON 降級回預設 team_names"
	)
	_remove_user_file("config.json")
	var missing_store: Variant = ConfigStoreScript.new()
	missing_store.load_config()
	check(missing_store.get_value("bank_id", "") == "hk-tw-food", "缺檔降級回預設 bank_id")
	check(missing_store.to_dict().size() == 9, "to_dict 包含 9 個設定欄位")
	if store is Node:
		(store as Node).free()
	if store2 is Node:
		(store2 as Node).free()
	if bad_store is Node:
		(bad_store as Node).free()
	if missing_store is Node:
		(missing_store as Node).free()


# ---------------------------------------------------------------------------
# BankLoader
# ---------------------------------------------------------------------------

func _test_bank() -> void:
	print("\n[BankLoader]")
	var bank: Variant = BankLoaderScript.new()
	check(FileAccess.file_exists(SAMPLE_PATH), "取樣題庫存在：%s" % SAMPLE_PATH)
	var loaded: bool = bank.load_from_path(SAMPLE_PATH)
	check(loaded, "load_from_path 成功解析 question-bank-v2.json")
	if not loaded:
		(bank as Node).free()
		return

	var cats: Array = bank.categories()
	check(cats.size() == 8, "categories() 共 8 類")
	check(bank.items().size() == 320, "items() 共 320 題（8 類 × 40）")
	check(bank.items("hk-tw-food").size() == 40, "hk-tw-food 分類 40 題")

	var count_sum := 0
	var counts_ok := true
	var cat_shape_ok := true
	var first_cat: Dictionary = {}
	for raw_cat in cats:
		if typeof(raw_cat) != TYPE_DICTIONARY:
			cat_shape_ok = false
			continue
		var cat: Dictionary = raw_cat
		if not cat.has("id") or not cat.has("name") or not cat.has("count"):
			cat_shape_ok = false
		if str(cat.get("id", "")).is_empty() or str(cat.get("name", "")).is_empty():
			cat_shape_ok = false
		var cat_count: int = int(cat.get("count", -1))
		if cat_count != 40:
			counts_ok = false
		count_sum += cat_count
		if first_cat.is_empty():
			first_cat = cat
	check(cat_shape_ok, "categories() 每筆有 id／name／count")
	check(counts_ok, "每個分類 count = 40")
	check(count_sum == 320, "分類 count 總和 = 320")
	check(first_cat.get("id", "") == "hk-tw-food", "第一分類 id = hk-tw-food")
	check(first_cat.get("name", "") == "港台美食", "第一分類 name = 港台美食")
	check(bank.bank_name("hk-tw-food") == "港台美食", "bank_name(cat_id) 回傳分類名稱")
	check(bank.bank_name("") == "beasttv 派對題庫 v2", "bank_name('') 回傳題庫名稱")

	var all_items: Array = bank.items()
	var ids: Dictionary = {}
	var shape_ok := true
	var unique_ok := true
	for raw_item in all_items:
		if typeof(raw_item) != TYPE_DICTIONARY:
			shape_ok = false
			continue
		var item: Dictionary = raw_item
		for key in ["id", "t", "cat", "lv"]:
			if not item.has(key):
				shape_ok = false
		var item_id := str(item.get("id", ""))
		var word := str(item.get("t", ""))
		var lv := str(item.get("lv", ""))
		if item_id.is_empty() or word.strip_edges().is_empty():
			shape_ok = false
		if not ["easy", "medium", "hard"].has(lv):
			shape_ok = false
		if ids.has(item_id):
			unique_ok = false
		ids[item_id] = true
	check(shape_ok, "每題標準結構 {id,t,cat,lv} 且欄位非空／lv 合法")
	check(unique_ok and ids.size() == 320, "320 題 id 全部唯一")
	check(bank.items("animals").size() == 40, "animals 分類 40 題")

	# 預設路徑 load_bank()（若 res://assets/data 已同步）
	if FileAccess.file_exists("res://assets/data/question-bank-v2.json"):
		var res_bank: Variant = BankLoaderScript.new()
		check(res_bank.load_bank(), "load_bank() 讀取預設 res://assets/data/question-bank-v2.json")
		check(res_bank.items().size() == 320, "load_bank() 載入 320 題")
		(res_bank as Node).free()
	else:
		print("  SKIP  res://assets/data/question-bank-v2.json 尚未同步（由 load_from_path 驗證解析）")

	var bad_bank: Variant = BankLoaderScript.new()
	check(bad_bank.load_from_path("res://does-not-exist.json") == false, "load_from_path 缺檔安全回傳 false")
	check(bad_bank.items().is_empty(), "缺檔後 items() 為空")
	(bad_bank as Node).free()
	(bank as Node).free()


# ---------------------------------------------------------------------------
# DeckManager
# ---------------------------------------------------------------------------

func _test_deck() -> void:
	print("\n[DeckManager]")
	var bank: Variant = BankLoaderScript.new()
	var loaded: bool = bank.load_from_path(SAMPLE_PATH)
	check(loaded, "DeckManager 測試用題庫載入成功")
	if not loaded:
		(bank as Node).free()
		return

	var deck: Variant = DeckManagerScript.new()
	deck.set_bank_loader(bank)
	deck.reset_seen("")
	_remove_user_file("seen.json")
	deck.reset_seen("")

	# 1) 同袋 40 題無重複
	var round1: Array = []
	var seen_in_round: Dictionary = {}
	var round1_ok := true
	for i in range(40):
		var item: Dictionary = deck.draw("hk-tw-food")
		if item.is_empty():
			round1_ok = false
			continue
		var item_id := str(item.get("id", ""))
		if seen_in_round.has(item_id):
			round1_ok = false
		seen_in_round[item_id] = true
		round1.append(item_id)
		if str(item.get("cat", "")) != "hk-tw-food":
			round1_ok = false
	check(round1_ok and round1.size() == 40, "同袋連續抽 40 題全部無重複且屬同一分類")
	check(seen_in_round.size() == 40, "同袋 40 題覆蓋全部分類題目")

	# 2) 袋空重洗：第一題不與上一題相同、新一圈不原序
	var last_of_round1 := str(round1[39])
	var first_of_round2_item: Dictionary = deck.draw("hk-tw-food")
	check(not first_of_round2_item.is_empty(), "袋空後自動重洗可繼續抽題")
	check(
		str(first_of_round2_item.get("id", "")) != last_of_round1,
		"袋空重洗第一題不與上一題相同（>1 題）"
	)
	var round2: Array = [str(first_of_round2_item.get("id", ""))]
	for i in range(39):
		var item: Dictionary = deck.draw("hk-tw-food")
		round2.append(str(item.get("id", "")))
	check(round2.size() == 40 and round1 != round2, "袋空重洗後新一圈順序與上一圈不同")
	var round2_unique: Dictionary = {}
	for item_id in round2:
		round2_unique[item_id] = true
	check(round2_unique.size() == 40, "重洗後新一圈 40 題仍無重複")

	# 3) 新題優先 + 跨難度共用已出記錄
	deck.reset_seen("")
	var cat_items: Array = bank.items("hk-tw-food")
	var marked: Array = []
	var levels_used: Dictionary = {}
	for raw_item in cat_items:
		var item: Dictionary = raw_item
		var lv := str(item.get("lv", ""))
		if not levels_used.has(lv) and marked.size() < 3:
			marked.append(str(item.get("id", "")))
			levels_used[lv] = true
	for marked_id in marked:
		deck.mark_seen(str(marked_id))
	check(marked.size() == 3, "測試預先標記 3 題不同難度為已出過")
	var st: Dictionary = deck.stats("hk-tw-food")
	check(int(st.get("seen", -1)) == 3, "stats(cat).seen 跨難度合計 3")
	check(int(st.get("total", -1)) == 40, "stats(cat).total = 40")

	var marked_lookup: Dictionary = {}
	for marked_id in marked:
		marked_lookup[str(marked_id)] = true
	var order_after_seen: Array = []
	for i in range(40):
		var item: Dictionary = deck.draw("hk-tw-food")
		order_after_seen.append(str(item.get("id", "")))
	var new_first_ok := true
	for i in range(37):
		if marked_lookup.has(str(order_after_seen[i])):
			new_first_ok = false
	var old_last_ok := true
	for i in range(37, 40):
		if not marked_lookup.has(str(order_after_seen[i])):
			old_last_ok = false
	check(new_first_ok, "12 小時內未出過的新題（37 題）優先排前")
	check(old_last_ok, "已出過區段（3 題）重新洗牌排後段")

	# 同分類跨難度共用 seen：只標記一題 easy，抽 easy 時新題仍先出
	deck.reset_seen("hk-tw-food")
	var easy_items: Array = []
	for raw_item in cat_items:
		var item: Dictionary = raw_item
		if str(item.get("lv", "")) == "easy":
			easy_items.append(item)
	check(easy_items.size() >= 2, "hk-tw-food 有多於一題 easy 供測試")
	var marked_easy_id := str((easy_items[0] as Dictionary).get("id", ""))
	deck.mark_seen(marked_easy_id)
	var easy_drawn: Dictionary = deck.draw("hk-tw-food", "easy")
	check(not easy_drawn.is_empty() and str(easy_drawn.get("lv", "")) == "easy", "draw(level='easy') 回傳 easy 題目")
	check(
		str(easy_drawn.get("id", "")) != marked_easy_id,
		"跨難度共用已出記錄：easy 抽題避開已標記同分類 easy 題（新題優先）"
	)
	var medium_drawn: Dictionary = deck.draw("hk-tw-food", "medium")
	check(not medium_drawn.is_empty() and str(medium_drawn.get("lv", "")) == "medium", "draw(level='medium') 回傳 medium 題目")
	check(int(deck.stats("hk-tw-food").get("seen", -1)) == 1, "抽題不自動 mark_seen，stats 仍為 1")
	check(deck.draw("hk-tw-food", "invalid-level").is_empty(), "無效 level 回傳空字典")

	# 4) TTL 過期淘汰（讀取與寫入）
	deck.reset_seen("")
	var now_ts := int(Time.get_unix_time_from_system())
	var id_a := str((cat_items[0] as Dictionary).get("id", ""))
	var id_b := str((cat_items[1] as Dictionary).get("id", ""))
	var id_c := str((cat_items[2] as Dictionary).get("id", ""))
	var records: Dictionary = {}
	records[id_a] = now_ts - 43201  # 12 小時 + 1 秒：過期
	records[id_b] = now_ts - 120    # 2 分鐘前：未過期
	_write_user_file("seen.json", JSON.stringify(records))
	deck.load_seen()
	var st_ttl: Dictionary = deck.stats("hk-tw-food")
	check(int(st_ttl.get("seen", -1)) == 1, "讀取 seen.json 時淘汰 12 小時前過期記錄")

	deck.mark_seen(id_c)
	var raw_after_write: String = FileAccess.get_file_as_string(SEEN_PATH)
	var parsed_after: Variant = JSON.parse_string(raw_after_write)
	var write_ok := typeof(parsed_after) == TYPE_DICTIONARY
	check(write_ok, "mark_seen 後 user://seen.json 為合法 JSON")
	if write_ok:
		var after_dict: Dictionary = parsed_after
		check(not after_dict.has(id_a), "寫入時自動淘汰過期記錄（舊 id 不再存在）")
		check(after_dict.has(id_b) and after_dict.has(id_c), "寫入保留未過期與新標記記錄")
	check(int(deck.stats("hk-tw-food").get("seen", -1)) == 2, "寫入後 stats seen = 2（id_b + id_c）")

	# 壞 JSON 安全降級
	_write_user_file("seen.json", "{ broken seen json")
	var corrupt_deck: Variant = DeckManagerScript.new()
	corrupt_deck.set_bank_loader(bank)
	corrupt_deck.load_seen()
	check(int(corrupt_deck.stats("hk-tw-food").get("seen", -1)) == 0, "seen.json 損壞時安全降級為空記錄")
	check(not corrupt_deck.draw("hk-tw-food").is_empty(), "seen.json 損壞後仍可正常抽題")

	# 新實例讀回標記（寫入持久化）
	deck.reset_seen("")
	deck.mark_seen(id_a)
	var deck_reload: Variant = DeckManagerScript.new()
	deck_reload.set_bank_loader(bank)
	deck_reload.load_seen()
	check(int(deck_reload.stats("hk-tw-food").get("seen", -1)) == 1, "新 DeckManager 可讀回已儲存的 seen 記錄")

	(corrupt_deck as Node).free()
	(deck_reload as Node).free()
	(deck as Node).free()
	(bank as Node).free()
