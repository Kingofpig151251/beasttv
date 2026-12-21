extends SceneTree
## BeastTV Godot 本機控制伺服器與 QR 生成器 headless 測試
## 執行：godot --headless --path D:\beasttv-godot --script res://tests/server_test.gd
## 全部 PASS → quit(0)；任一 FAIL → 印出原因並 quit(1)。

const ServerScript = preload("res://autoload/local_control_server.gd")
const ConfigStoreScript = preload("res://autoload/config_store.gd")
const QrGenerator = preload("res://addons/qr/qr_generator.gd")
const CONFIG_PATH := "user://config.json"
const TEST_PORT := 18787

var passed := 0
var failed := 0
var failures: Array[String] = []
var config_pushes: Array = []
var _had_config := false
var _config_backup := PackedByteArray()


func check(condition: bool, label: String) -> void:
	if condition:
		passed += 1
		print("  PASS  %s" % label)
	else:
		failed += 1
		failures.append(label)
		printerr("  FAIL  %s" % label)


func _init() -> void:
	print("=== BeastTV Godot local control server tests ===")
	_backup_config()

	var store := ConfigStoreScript.new()
	_test_qr_generator()
	_test_server_routing(store)
	_test_post_limits_and_errors(store)
	_test_lifecycle(store)
	store.free()

	_restore_config()
	print("\n=== RESULT: %d passed, %d failed ===" % [passed, failed])
	if failed == 0:
		print("ALL PASS")
		quit(0)
	else:
		for reason in failures:
			printerr("FAILED: %s" % reason)
		quit(1)


# ---------------------------------------------------------------------------
# 設定檔備份／還原（避免測試污染使用者設定）
# ---------------------------------------------------------------------------

func _config_global_path() -> String:
	return ProjectSettings.globalize_path(CONFIG_PATH)


func _backup_config() -> void:
	_had_config = FileAccess.file_exists(CONFIG_PATH)
	if _had_config:
		_config_backup = FileAccess.get_file_as_bytes(CONFIG_PATH)
	if FileAccess.file_exists(CONFIG_PATH):
		DirAccess.remove_absolute(_config_global_path())


func _restore_config() -> void:
	if _had_config:
		DirAccess.make_dir_recursive_absolute(ProjectSettings.globalize_path("user://"))
		var file := FileAccess.open(CONFIG_PATH, FileAccess.WRITE)
		if file != null:
			file.store_buffer(_config_backup)
			file.close()
	elif FileAccess.file_exists(CONFIG_PATH):
		DirAccess.remove_absolute(_config_global_path())


func _on_config_pushed(dict: Dictionary) -> void:
	config_pushes.append(dict)


# ---------------------------------------------------------------------------
# QR 生成器
# ---------------------------------------------------------------------------

func _test_qr_generator() -> void:
	print("\n[QR generator]")
	var url := "http://192.168.151.102:8787/control"
	var matrix: Array = QrGenerator.encode_matrix(url)
	check(matrix is Array and matrix.size() > 0, "encode_matrix 回傳非空 2D 陣列")
	if matrix.is_empty():
		return

	var total: int = matrix.size()
	var square := true
	for row in matrix:
		if not (row is Array) or row.size() != total:
			square = false
	check(square, "矩陣為正方形（%dx%d）" % [total, total])
	check(total == 37, "URL 35 bytes → Version 3（29 模組 + 兩邊 quiet zone = 37）")
	check(matrix[0].size() == total, "每一列長度一致")

	# Quiet zone：外圍 4 模組全為淺色
	var quiet_ok := true
	for i in range(total):
		for q in range(4):
			if matrix[q][i] or matrix[total - 1 - q][i] or matrix[i][q] or matrix[i][total - 1 - q]:
				quiet_ok = false
	check(quiet_ok, "四周 quiet zone 4 模組全部為淺色（false）")
	check(matrix[4][4] == true, "左上 finder 外框第一格為深色（quiet zone 剛好 4）")
	check(matrix[4 + 1][4 + 1] == false, "左上 finder 第二圈內側為淺色")
	check(matrix[4 + 3][4 + 3] == true, "左上 finder 中心為深色")
	check(matrix[4][total - 4 - 1] == true, "右上 finder 外框為深色")
	check(matrix[total - 4 - 1][4] == true, "左下 finder 外框為深色")
	check(matrix[total - 8][8] == true, "dark module（size-8, 8）為深色")

	var has_dark := false
	var has_light := false
	for row in matrix:
		for cell in row:
			if cell:
				has_dark = true
			else:
				has_light = true
	check(has_dark and has_light, "矩陣同時含深色與淺色模組")

	var again: Array = QrGenerator.encode_matrix(url)
	check(again == matrix, "同一輸入矩陣可重現")
	var other: Array = QrGenerator.encode_matrix("http://192.168.151.102:8787/other")
	check(other != matrix, "不同輸入產生不同矩陣")
	var unicode_matrix: Array = QrGenerator.encode_matrix("百獸台 http://192.168.1.8:8787/control")
	check(unicode_matrix.size() > 0, "UTF-8 中文文字可編碼")
	var too_long: Array = QrGenerator.encode_matrix("x".repeat(400))
	check(too_long.is_empty(), "超出 Version 10 容量回空陣列（不 crash）")

	var texture: ImageTexture = QrGenerator.make_texture(url, 8)
	check(texture != null, "make_texture 回傳 ImageTexture")
	if texture != null:
		check(texture.get_width() == total * 8, "貼圖寬度 = 模組數 × scale（%d）" % (total * 8))
		check(texture.get_height() == total * 8, "貼圖高度 = 模組數 × scale")
		var image: Image = texture.get_image()
		check(image != null and image.get_size() == Vector2i(total * 8, total * 8), "貼圖影像非空且尺寸正確")
		if image != null:
			var corner: Color = image.get_pixel(0, 0)
			check(corner.r > 0.9 and corner.g > 0.9 and corner.b > 0.9, "quiet zone 像素為白色")
			var dark_pixel: Color = image.get_pixel(4 * 8 + 2, 4 * 8 + 2)
			check(dark_pixel.r < 0.2 and dark_pixel.g < 0.2 and dark_pixel.b < 0.3, "深色模組像素為深色")
	var texture4: ImageTexture = QrGenerator.make_texture("hello", 4)
	check(texture4 != null and texture4.get_width() % 4 == 0, "自訂 scale=4 貼圖尺寸正確")
	var bad_texture: ImageTexture = QrGenerator.make_texture("x".repeat(400), 8)
	check(bad_texture == null, "過長內容 make_texture 回 null")


# ---------------------------------------------------------------------------
# 伺服器啟動、路由與基本 HTTP
# ---------------------------------------------------------------------------

func _test_server_routing(store: Node) -> void:
	print("\n[LocalControlServer routing]")
	var server = ServerScript.new()
	server.config_store = store
	config_pushes.clear()
	server.config_pushed.connect(_on_config_pushed)

	check(not server.is_running(), "啟動前 is_running() 為 false")
	check(server.start_server(TEST_PORT), "start_server(%d) 成功監聽 0.0.0.0" % TEST_PORT)
	check(server.is_running(), "啟動後 is_running() 為 true")

	# 區網 IP 與 URL
	var lan_ip: String = server.get_lan_ipv4()
	var url: String = server.control_url()
	check(url.begins_with("http://") and url.ends_with(":%d/control" % TEST_PORT), "control_url 格式正確：%s" % url)
	check(url.contains(lan_ip), "control_url 使用偵測到的區網 IPv4（%s）" % lan_ip)
	check(not url.begins_with("http://169.254."), "control_url 不含 link-local 169.254.*")
	check(server._is_lan_ipv4("127.0.0.1") == false, "區網 IP 偵測排除 loopback 127.*")
	check(server._is_lan_ipv4("169.254.10.20") == false, "區網 IP 偵測排除 link-local 169.254.*")
	check(server._is_lan_ipv4("192.168.151.102") == true, "區網 IP 接受 192.168.*")
	check(server._is_lan_ipv4("10.0.0.5") == true, "區網 IP 接受 10.*")
	check(server._is_lan_ipv4("::1") == false and server._is_lan_ipv4("not-an-ip") == false, "區網 IP 拒絕 IPv6／無效字串")

	var qr_tex: ImageTexture = server.get_qr_texture(8)
	check(qr_tex != null and qr_tex.get_width() > 0, "get_qr_texture() 回傳非空 QR 貼圖")

	# GET /control
	var res: Dictionary = _request(server, "GET", "/control")
	check(res.get("status", -1) == 200, "GET /control → 200")
	var headers: Dictionary = res.get("headers", {})
	check(str(headers.get("content-type", "")).begins_with("text/html"), "GET /control Content-Type 為 text/html")
	check(headers.get("cache-control", "") == "no-store", "GET /control 帶 Cache-Control: no-store")
	check(str(res.get("body", "")).contains("configForm") and str(res.get("body", "")).contains("百獸台"), "GET /control 回傳 control.html 內容")
	check(headers.get("content-length", "") == str(str(res.get("body", "")).to_utf8_buffer().size()), "GET /control Content-Length 與 UTF-8 body 長度一致")

	# GET /
	var root_res: Dictionary = _request(server, "GET", "/")
	check(root_res.get("status", -1) == 200, "GET / → 200")
	check(str(root_res.get("body", "")).contains("手機設定"), "GET / 同樣回傳控制頁")

	# GET /api/config（無 PIN／無 Authorization）
	var cfg_res: Dictionary = _request(server, "GET", "/api/config")
	check(cfg_res.get("status", -1) == 200, "GET /api/config → 200（無 PIN）")
	check(cfg_res.get("headers", {}).get("cache-control", "") == "no-store", "GET /api/config 帶 Cache-Control: no-store")
	var cfg_json = cfg_res.get("json", null)
	check(cfg_json is Dictionary, "GET /api/config 回傳 JSON 物件")
	if cfg_json is Dictionary:
		check(cfg_json.get("bank_id", "") == "hk-tw-food", "預設 bank_id 為 hk-tw-food")
		check(cfg_json.get("difficulty", "") == "all", "預設 difficulty 為 all")
		check(cfg_json.get("turn_seconds", -1) == 90, "預設 turn_seconds 為 90")
		check(cfg_json.get("rounds", -1) == 2, "預設 rounds 為 2")
		check(cfg_json.get("skip_limit", -1) == 3, "預設 skip_limit 為 3")
		check(cfg_json.get("foul_penalty", -1) == 1, "預設 foul_penalty 為 1")
		check(cfg_json.get("team_count", -1) == 2, "預設 team_count 為 2")
		check(cfg_json.get("sound_on", false) == true, "預設 sound_on 為 true")
		check(cfg_json.get("team_names", []) is Array and cfg_json.get("team_names", []).size() == 4, "預設 team_names 有 4 個隊名")

	# Query string 與 lowercase header 解析
	var raw_res: Dictionary = _raw_http(server, "GET /api/config?foo=bar HTTP/1.1\r\nhost: localhost\r\nconnection: close\r\n\r\n")
	check(raw_res.get("status", -1) == 200, "GET /api/config?foo=bar（query string／小寫 header）→ 200")

	# POST /api/config（無 PIN，snake_case 欄位）
	var payload := {
		"sound_on": false,
		"bank_id": "animals",
		"difficulty": "hard",
		"turn_seconds": 30,
		"rounds": 4,
		"skip_limit": 5,
		"foul_penalty": 2,
		"team_count": 3,
		"team_names": ["甲隊", "乙隊", "丙隊"],
	}
	var raw_body := JSON.stringify(payload)
	# 不帶 Content-Type，驗證最簡 HTTP/1.1 亦可直接存取
	var post_res: Dictionary = _raw_http(server, "POST /api/config HTTP/1.1\r\nHost: 127.0.0.1\r\nContent-Length: %d\r\n\r\n%s" % [raw_body.to_utf8_buffer().size(), raw_body])
	check(post_res.get("status", -1) == 200, "POST /api/config → 200（無 PIN、無 Content-Type）")
	check(post_res.get("headers", {}).get("cache-control", "") == "no-store", "POST /api/config 帶 Cache-Control: no-store")
	var post_json = post_res.get("json", null)
	check(post_json is Dictionary and post_json.get("ok", false) == true, "POST 回應 ok=true")
	if post_json is Dictionary:
		var returned: Dictionary = post_json.get("config", {})
		check(returned.get("sound_on", true) == false, "回應 config.sound_on 已更新為 false")
		check(returned.get("rounds", -1) == 4, "回應 config.rounds 已更新為 4")
		check(returned.get("team_count", -1) == 3, "回應 config.team_count 已更新為 3")
		check(returned.get("team_names", []) == ["甲隊", "乙隊", "丙隊"], "回應 config.team_names 已更新")
		check(returned.get("foul_penalty", -1) == 2, "回應 config.foul_penalty 已更新為 2")
	check(store.get_value("rounds") == 4 and store.get_value("difficulty") == "hard", "ConfigStore 實際套用新設定")
	check(config_pushes.size() == 1, "config_pushed signal 發出一次")
	if config_pushes.size() >= 1:
		check(config_pushes[0] is Dictionary and config_pushes[0].get("rounds", -1) == 4, "config_pushed 帶出解析後的 dict")

	var after_res: Dictionary = _request(server, "GET", "/api/config")
	var after_json = after_res.get("json", {})
	check(after_json is Dictionary and after_json.get("rounds", -1) == 4 and after_json.get("bank_id", "") == "animals", "再次 GET /api/config 讀到已更新設定")
	check(after_json is Dictionary and after_json.get("turn_seconds", -1) == 30, "turn_seconds 30 已保存")

	server.stop_server()
	server.free()


# ---------------------------------------------------------------------------
# 大小限制、錯誤路徑、方法限制
# ---------------------------------------------------------------------------

func _test_post_limits_and_errors(store: Node) -> void:
	print("\n[LocalControlServer limits & errors]")
	var server = ServerScript.new()
	server.config_store = store
	config_pushes.clear()
	server.config_pushed.connect(_on_config_pushed)
	check(server.start_server(TEST_PORT), "重新啟動伺服器（同 port 可重用）")

	# 剛好 8 KB（JSON + 空白填充）→ 200
	var body := "{\"rounds\": 3}"
	var pad_len: int = ServerScript.MAX_BODY_BYTES - body.to_utf8_buffer().size()
	var exact_body: String = body + " ".repeat(pad_len)
	check(exact_body.to_utf8_buffer().size() == 8192, "測試 body 剛好 8192 bytes")
	var exact_res: Dictionary = _request(server, "POST", "/api/config", exact_body)
	check(exact_res.get("status", -1) == 200, "POST body 剛好 8 KB → 200")
	check(store.get_value("rounds") == 3, "8 KB 邊界請求成功套用 rounds=3")

	# 超過 8 KB → 413，且不套用
	var too_big: String = "{\"rounds\": 5}" + " ".repeat(8193)
	check(too_big.to_utf8_buffer().size() > ServerScript.MAX_BODY_BYTES, "測試 body 超過 8192 bytes")
	var pushes_before: int = config_pushes.size()
	var big_res: Dictionary = _request(server, "POST", "/api/config", too_big)
	check(big_res.get("status", -1) == 413, "POST body > 8 KB → 413")
	check(big_res.get("headers", {}).get("cache-control", "") == "no-store", "413 回應帶 Cache-Control: no-store")
	check(big_res.get("headers", {}).get("content-type", "").begins_with("application/json"), "413 回應為 JSON")
	check(store.get_value("rounds") == 3, "413 請求不會改動設定（rounds 仍為 3）")
	check(config_pushes.size() == pushes_before, "413 請求不發出 config_pushed")

	# 未知路徑 404
	var not_found: Dictionary = _request(server, "GET", "/no-such-path")
	check(not_found.get("status", -1) == 404, "未知路徑 GET /no-such-path → 404")
	check(not_found.get("headers", {}).get("cache-control", "") == "no-store", "404 回應帶 Cache-Control: no-store")
	var nf_json = not_found.get("json", null)
	check(nf_json is Dictionary and nf_json.get("ok", true) == false, "404 回應 JSON ok=false")

	# 非 GET/POST → 405
	for method in ["PUT", "DELETE", "PATCH", "OPTIONS"]:
		var m_res: Dictionary = _request(server, method, "/api/config")
		check(m_res.get("status", -1) == 405, "%s /api/config → 405" % method)
		check(m_res.get("headers", {}).get("cache-control", "") == "no-store", "%s 405 帶 Cache-Control: no-store" % method)
		check(m_res.get("headers", {}).get("allow", "").contains("GET") and m_res.get("headers", {}).get("allow", "").contains("POST"), "%s 405 帶 Allow: GET, POST" % method)
	var post_control: Dictionary = _request(server, "POST", "/control", "")
	check(post_control.get("status", -1) == 405, "POST /control → 405")
	check(post_control.get("headers", {}).get("allow", "") == "GET", "POST /control Allow: GET")

	# 壞 JSON → 400
	var bad_res: Dictionary = _request(server, "POST", "/api/config", "{broken-json")
	check(bad_res.get("status", -1) == 400, "POST 壞 JSON → 400")
	check(config_pushes.size() == pushes_before, "壞 JSON 不發出 config_pushed")
	var array_res: Dictionary = _request(server, "POST", "/api/config", "[1,2,3]")
	check(array_res.get("status", -1) == 400, "POST JSON 陣列（非物件）→ 400")

	# 缺 Content-Length → 411
	var no_len: Dictionary = _raw_http(server, "POST /api/config HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n")
	check(no_len.get("status", -1) == 411, "POST 缺 Content-Length → 411")

	# 請求行格式錯誤 → 400
	var malformed: Dictionary = _raw_http(server, "GARBAGE\r\n\r\n")
	check(malformed.get("status", -1) == 400, "格式錯誤請求行 → 400")

	# 多個設定值邊界夾緊（交給 ConfigStore）
	var clamp_body := JSON.stringify({"rounds": 99, "skip_limit": -5, "foul_penalty": 99, "team_count": 9})
	var clamp_res: Dictionary = _request(server, "POST", "/api/config", clamp_body)
	check(clamp_res.get("status", -1) == 200, "超範圍數值 POST 仍 200（ConfigStore 夾緊）")
	var clamped: Dictionary = clamp_res.get("json", {}).get("config", {})
	check(clamped.get("rounds", -1) == 5 and clamped.get("skip_limit", -1) == 0, "rounds 夾到 5、skip_limit 夾到 0")
	check(clamped.get("foul_penalty", -1) == 5 and clamped.get("team_count", -1) == 4, "foul_penalty 夾到 5、team_count 夾到 4")

	server.stop_server()
	server.free()


# ---------------------------------------------------------------------------
# 生命週期：port 佔用、_exit_tree、重啟
# ---------------------------------------------------------------------------

func _test_lifecycle(store: Node) -> void:
	print("\n[LocalControlServer lifecycle]")
	var occupied_port := TEST_PORT + 1
	var blocker := TCPServer.new()
	var block_err: int = blocker.listen(occupied_port, "0.0.0.0")
	check(block_err == OK, "測試用 blocker 佔用 port %d" % occupied_port)
	var server = ServerScript.new()
	server.config_store = store
	var started_on_occupied: bool = server.start_server(occupied_port)
	check(started_on_occupied == false, "port 被佔用時 start_server 優雅回 false（不 crash）")
	check(not server.is_running(), "port 被佔用後 is_running() 為 false")
	blocker.stop()

	var reusable_port := TEST_PORT + 2
	var server_a = ServerScript.new()
	server_a.config_store = store
	check(server_a.start_server(reusable_port), "server_a 成功監聽 %d" % reusable_port)
	check(server_a.is_running(), "server_a is_running() 為 true")
	server_a._exit_tree()
	check(not server_a.is_running(), "_exit_tree() 自動關閉伺服器")
	server_a.free()

	# port 已釋放：另一個 server 可立即綁定
	var server_b = ServerScript.new()
	server_b.config_store = store
	check(server_b.start_server(reusable_port), "_exit_tree() 後 port 已釋放，server_b 可綁定同一 port")
	server_b.stop_server()
	check(not server_b.is_running(), "stop_server() 後 is_running() 為 false")
	server_b.stop_server()
	check(not server_b.is_running(), "stop_server() 可重複呼叫不拋錯")
	server_b.free()

	# 停止後 port 可再次使用
	var server_c = ServerScript.new()
	server_c.config_store = store
	check(server_c.start_server(reusable_port), "stop_server() 後同一 port 可再次監聽")
	server_c.stop_server()
	server_c.free()
	server.free()

	# 無 config_store 時仍優雅：HTTP 500 而非 crash
	var no_store_server = ServerScript.new()
	check(no_store_server.start_server(reusable_port), "無 ConfigStore 的 server 仍可啟動")
	var res: Dictionary = _request(no_store_server, "GET", "/api/config")
	check(res.get("status", -1) == 500, "無 ConfigStore 時 GET /api/config 回 500（不 crash）")
	no_store_server.stop_server()
	no_store_server.free()


# ---------------------------------------------------------------------------
# 原始 HTTP 請求／回應工具（同步輪詢 server._process，無需加入 SceneTree）
# ---------------------------------------------------------------------------

func _request(server, method: String, path: String, body: String = "", extra_headers: Dictionary = {}) -> Dictionary:
	var raw := "%s %s HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\n" % [method, path]
	if method == "POST":
		raw += "Content-Length: %d\r\n" % body.to_utf8_buffer().size()
	for key in extra_headers.keys():
		raw += "%s: %s\r\n" % [str(key), str(extra_headers[key])]
	raw += "\r\n"
	raw += body
	return _raw_http(server, raw)


func _raw_http(server, raw: String) -> Dictionary:
	var port: int = int(server._port)
	var client := StreamPeerTCP.new()
	var err: int = client.connect_to_host("127.0.0.1", port)
	if err != OK:
		return {"error": "connect_to_host failed: %s" % error_string(err)}

	var deadline: int = Time.get_ticks_msec() + 3000
	var connected := false
	while Time.get_ticks_msec() < deadline:
		client.poll()
		if client.get_status() == StreamPeerTCP.STATUS_CONNECTED:
			connected = true
			break
		if client.get_status() == StreamPeerTCP.STATUS_ERROR:
			return {"error": "connect error"}
		OS.delay_msec(1)
	if not connected:
		client.disconnect_from_host()
		return {"error": "connect timeout"}

	var payload: PackedByteArray = raw.to_utf8_buffer()
	var send_err: int = client.put_data(payload)
	if send_err != OK:
		client.disconnect_from_host()
		return {"error": "put_data failed: %s" % error_string(send_err)}

	var response := PackedByteArray()
	var complete := false
	while Time.get_ticks_msec() < deadline:
		server._process(0.0)
		client.poll()
		var avail: int = client.get_available_bytes()
		if avail > 0:
			var chunk: Array = client.get_partial_data(avail)
			if chunk.size() >= 2 and int(chunk[0]) == OK:
				var bytes: PackedByteArray = chunk[1]
				response.append_array(bytes)
				if _response_complete(response):
					complete = true
					break
		elif client.get_status() != StreamPeerTCP.STATUS_CONNECTED:
			break
		OS.delay_msec(1)
	client.disconnect_from_host()

	if response.is_empty():
		return {"error": "empty response (timeout=%s)" % str(not complete)}
	return _parse_response(response)


func _find_header_end(response: PackedByteArray) -> int:
	for i in range(response.size() - 3):
		if response[i] == 13 and response[i + 1] == 10 and response[i + 2] == 13 and response[i + 3] == 10:
			return i
	return -1


func _response_complete(response: PackedByteArray) -> bool:
	var end: int = _find_header_end(response)
	if end < 0:
		return false
	var head: String = response.slice(0, end).get_string_from_utf8()
	var content_length := -1
	for line in head.split("\r\n"):
		var low: String = line.to_lower()
		if low.begins_with("content-length:"):
			content_length = int(line.substr(line.find(":") + 1).strip_edges())
	if content_length < 0:
		return false
	return response.size() >= end + 4 + content_length


func _parse_response(response: PackedByteArray) -> Dictionary:
	var end: int = _find_header_end(response)
	if end < 0:
		return {"error": "missing header terminator", "raw": response.get_string_from_utf8()}
	var head: String = response.slice(0, end).get_string_from_utf8()
	var body: String = response.slice(end + 4).get_string_from_utf8()
	var lines: PackedStringArray = head.split("\r\n")
	var status_parts: PackedStringArray = lines[0].split(" ", false)
	var status := -1
	if status_parts.size() >= 2 and status_parts[1].is_valid_int():
		status = int(status_parts[1])
	var headers: Dictionary = {}
	for i in range(1, lines.size()):
		var line: String = lines[i]
		var sep: int = line.find(":")
		if sep > 0:
			headers[line.substr(0, sep).strip_edges().to_lower()] = line.substr(sep + 1).strip_edges()
	var json_data = null
	if not body.strip_edges().is_empty():
		var parser := JSON.new()
		if parser.parse(body) == OK:
			json_data = parser.data
	return {
		"status": status,
		"headers": headers,
		"body": body,
		"json": json_data,
	}
