extends Node
## BankLoader — 讀取並正規化 question-bank-v2.json
## 標準題目結構：{ "id": String, "t": String, "cat": String, "lv": String }
## 分類索引：categories() → [{ "id", "name", "count" }]

const DEFAULT_BANK_PATH := "res://assets/data/question-bank-v2.json"

var _items: Array = []
var _categories: Array = []
var _bank_name_text := ""
var _bank_id := "question-bank-v2"
var _loaded := false


func _ready() -> void:
	load_bank()


func _clear() -> void:
	_items = []
	_categories = []
	_bank_name_text = ""
	_bank_id = "question-bank-v2"
	_loaded = false


func load_bank() -> bool:
	return load_from_path(DEFAULT_BANK_PATH)


## 方便測試／開發時直接讀取其他路徑；失敗時安全清空並回傳 false。
func load_from_path(path: String) -> bool:
	if path.is_empty() or not FileAccess.file_exists(path):
		_clear()
		return false
	var file := FileAccess.open(path, FileAccess.READ)
	if file == null:
		_clear()
		return false
	var raw_text := file.get_as_text()
	file.close()
	var parser := JSON.new()
	if parser.parse(raw_text) != OK:
		_clear()
		return false
	var parsed: Variant = parser.data
	if typeof(parsed) != TYPE_DICTIONARY:
		_clear()
		return false
	var data: Dictionary = parsed
	var raw_questions: Variant = data.get("questions", null)
	if typeof(raw_questions) != TYPE_ARRAY:
		_clear()
		return false

	_items = []
	_categories = []
	_bank_name_text = str(data.get("name", "")).strip_edges()
	_bank_id = str(data.get("id", data.get("slug", "question-bank-v2"))).strip_edges()
	if _bank_id.is_empty():
		_bank_id = "question-bank-v2"

	# 1) 先建立分類名稱對照與固定順序（保留檔案內 categories 的次序）
	var id_to_name: Dictionary = {}
	var name_to_id: Dictionary = {}
	var category_order: Array[String] = []
	var raw_categories: Variant = data.get("categories", [])
	if typeof(raw_categories) == TYPE_ARRAY:
		for raw_cat in raw_categories:
			var cat_id := ""
			var cat_name := ""
			if typeof(raw_cat) == TYPE_DICTIONARY:
				var cat_dict: Dictionary = raw_cat
				cat_id = str(cat_dict.get("id", cat_dict.get("categoryId", ""))).strip_edges()
				cat_name = str(cat_dict.get("name", cat_dict.get("category", cat_id))).strip_edges()
			elif typeof(raw_cat) == TYPE_STRING or typeof(raw_cat) == TYPE_STRING_NAME:
				cat_id = str(raw_cat).strip_edges()
				cat_name = cat_id
			if cat_id.is_empty():
				continue
			if cat_name.is_empty():
				cat_name = cat_id
			if not id_to_name.has(cat_id):
				category_order.append(cat_id)
			id_to_name[cat_id] = cat_name
			name_to_id[cat_name] = cat_id

	# 2) 正規化題目；逐分類產生穩定、唯一的 id
	var used_ids: Dictionary = {}
	var per_cat_index: Dictionary = {}
	var questions: Array = raw_questions
	for raw_q in questions:
		if typeof(raw_q) != TYPE_DICTIONARY:
			continue
		var q: Dictionary = raw_q
		var word := str(q.get("word", q.get("t", ""))).strip_edges()
		if word.is_empty():
			continue
		var cat_id := str(q.get("categoryId", q.get("cat", ""))).strip_edges()
		var cat_label := str(q.get("category", q.get("categoryName", ""))).strip_edges()
		if cat_id.is_empty() and not cat_label.is_empty() and name_to_id.has(cat_label):
			cat_id = str(name_to_id[cat_label])
		if cat_id.is_empty() and not cat_label.is_empty():
			# 未列在 categories 的題目：用分類名稱做穩定 id
			cat_id = cat_label
			name_to_id[cat_label] = cat_id
		if cat_id.is_empty():
			cat_id = "uncategorized"
		if not id_to_name.has(cat_id):
			id_to_name[cat_id] = cat_label if not cat_label.is_empty() else cat_id
			category_order.append(cat_id)

		var lv := str(q.get("difficulty", q.get("lv", ""))).strip_edges().to_lower()
		if lv.is_empty():
			lv = "medium"
		var item_id := str(q.get("id", "")).strip_edges()
		if item_id.is_empty():
			var seq: int = int(per_cat_index.get(cat_id, 0))
			per_cat_index[cat_id] = seq + 1
			item_id = "%s:%d" % [cat_id, seq]
		if used_ids.has(item_id):
			var suffix := 2
			while used_ids.has("%s_%d" % [item_id, suffix]):
				suffix += 1
			item_id = "%s_%d" % [item_id, suffix]
		used_ids[item_id] = true
		_items.append({
			"id": item_id,
			"t": word,
			"cat": cat_id,
			"lv": lv,
		})

	# 3) 分類索引（只計實際存在的題目）
	var counts: Dictionary = {}
	for item in _items:
		var cat_key := str((item as Dictionary).get("cat", ""))
		counts[cat_key] = int(counts.get(cat_key, 0)) + 1
	for cat_id in category_order:
		_categories.append({
			"id": cat_id,
			"name": str(id_to_name.get(cat_id, cat_id)),
			"count": int(counts.get(cat_id, 0)),
		})
	_loaded = true
	return true


func categories() -> Array:
	return _categories.duplicate(true)


func items(cat_id: String = "") -> Array:
	if cat_id.is_empty():
		return _items.duplicate(true)
	var out: Array = []
	for item in _items:
		if str((item as Dictionary).get("cat", "")) == cat_id:
			out.append((item as Dictionary).duplicate(true))
	return out


func bank_name(cat_id: String) -> String:
	if not cat_id.is_empty():
		for cat in _categories:
			var cat_dict: Dictionary = cat
			if str(cat_dict.get("id", "")) == cat_id:
				return str(cat_dict.get("name", cat_id))
		return _bank_name_text
	return _bank_name_text


func is_loaded() -> bool:
	return _loaded


func bank_id() -> String:
	return _bank_id
