extends Node
## LocalControlServer — 純本地區網手機控制伺服器（無雲端、無 PIN）
##
## 規格：
## - 原生端自動監聽 0.0.0.0:8787；port 被佔用時只 log 不 crash。
## - Web 匯出（OS.has_feature("web")）直接停用，不開 TCPServer。
## - 只支援最簡 HTTP/1.1（GET/POST、Content-Length），於 _process() 非阻塞輪詢：
##     GET  /control 或 /   → res://web_control/control.html
##     GET  /api/config     → ConfigStore.to_dict() JSON
##     POST /api/config     → body ≤ 8 KB，ConfigStore.apply(dict)，emit config_pushed(dict)，
##                            回 200 {"ok": true, "config": {...}}
##     其他路徑 → 404；非 GET/POST → 405；所有回應 Cache-Control: no-store。
## - 區網 IPv4 偵測排除 loopback（127.*）與 link-local（169.254.*）。
## - control_url()、get_qr_texture(scale)、start_server(port)、stop_server()、is_running()。
## - _exit_tree() 自動關閉 socket 釋放 port；_ready() 於原生端自動啟動。
##
## 測試可注入 config_store（預設使用 /root/ConfigStore autoload），
## 亦可直接呼叫 _process(0.0) 驅動（無需加入 SceneTree）。

signal config_pushed(dict: Dictionary)

const DEFAULT_PORT := 8787
const BIND_ADDRESS := "0.0.0.0"
const MAX_BODY_BYTES := 8 * 1024
const MAX_HEADER_BYTES := 16 * 1024
const CONTROL_PAGE_PATH := "res://web_control/control.html"
const CLIENT_TIMEOUT_MS := 15000
const MAX_CLIENTS := 16
const READ_CHUNK_BYTES := 16384

const QrGenerator = preload("res://addons/qr/qr_generator.gd")

const STATUS_TEXT := {
	200: "OK",
	400: "Bad Request",
	404: "Not Found",
	405: "Method Not Allowed",
	408: "Request Timeout",
	411: "Length Required",
	413: "Payload Too Large",
	431: "Request Header Fields Too Large",
	500: "Internal Server Error",
}


class Client:
	var peer: StreamPeerTCP = null
	var buffer: PackedByteArray = PackedByteArray()
	var started_ms: int = 0


## 測試用注入點；null 時使用 /root/ConfigStore autoload。
var config_store = null

var _server: TCPServer = null
var _clients: Array = []
var _port: int = DEFAULT_PORT
var _running: bool = false


func _ready() -> void:
	if OS.has_feature("web"):
		return
	start_server(DEFAULT_PORT)


func _exit_tree() -> void:
	stop_server()


## 啟動監聽；成功回 true。Web 匯出或 port 被佔用／無效時回 false（只 log 不 crash）。
func start_server(port: int = DEFAULT_PORT) -> bool:
	if OS.has_feature("web"):
		push_warning("LocalControlServer: Web 匯出已停用本機控制伺服器（不監聽 TCP）。")
		return false
	if port <= 0 or port > 65535:
		push_warning("LocalControlServer: 無效的 port %d，伺服器未啟動。" % port)
		return false

	if _running or _server != null:
		stop_server()

	var tcp := TCPServer.new()
	var err: int = tcp.listen(port, BIND_ADDRESS)
	if err != OK:
		push_warning("LocalControlServer: 無法監聽 %s:%d（%s），伺服器未啟動。" % [BIND_ADDRESS, port, error_string(err)])
		return false

	_server = tcp
	_port = port
	_running = true
	print("LocalControlServer: 已監聽 http://%s:%d/control" % [get_lan_ipv4(), _port])
	return true


## 停止監聽並關閉所有連線，立即釋放 port；可安全重複呼叫。
func stop_server() -> void:
	for client in _clients:
		if client != null and client.peer != null:
			client.peer.disconnect_from_host()
	_clients.clear()
	if _server != null:
		_server.stop()
	_server = null
	_running = false


func is_running() -> bool:
	return _running and _server != null and _server.is_listening()


## 目前控制頁網址（依偵測到的區網 IPv4 與實際監聽 port）。
func control_url() -> String:
	return "http://%s:%d/control" % [get_lan_ipv4(), _port]


## 控制頁網址的 QR Code 貼圖（失敗回 null）。
func get_qr_texture(scale: int = 8) -> ImageTexture:
	return QrGenerator.make_texture(control_url(), scale)


## 偵測本機區網 IPv4，排除 loopback（127.*）、link-local（169.254.*）與非 IPv4。
## 優先次序：192.168.* → 10.* → 172.16–31.* → 其他；找不到時回 127.0.0.1。
func get_lan_ipv4() -> String:
	var candidates: Array[String] = []
	for raw in IP.get_local_addresses():
		var addr := str(raw)
		if _is_lan_ipv4(addr):
			candidates.append(addr)
	if candidates.is_empty():
		return "127.0.0.1"

	var best: String = candidates[0]
	var best_rank: int = _ip_preference(best)
	for addr in candidates:
		var rank: int = _ip_preference(addr)
		if rank < best_rank:
			best = addr
			best_rank = rank
	return best


func _is_valid_ipv4(addr: String) -> bool:
	var parts: PackedStringArray = addr.split(".")
	if parts.size() != 4:
		return false
	for part in parts:
		if part.is_empty() or not part.is_valid_int():
			return false
		var n: int = int(part)
		if n < 0 or n > 255:
			return false
	return true


func _is_lan_ipv4(addr: String) -> bool:
	if not _is_valid_ipv4(addr):
		return false
	if addr.begins_with("127.") or addr.begins_with("169.254."):
		return false
	if addr == "0.0.0.0" or addr == "255.255.255.255":
		return false
	return true


func _ip_preference(addr: String) -> int:
	if addr.begins_with("192.168."):
		return 0
	if addr.begins_with("10."):
		return 1
	var parts: PackedStringArray = addr.split(".")
	if parts.size() == 4 and int(parts[0]) == 172 and int(parts[1]) >= 16 and int(parts[1]) <= 31:
		return 2
	return 3


## 取得 ConfigStore：優先用注入的物件，否則找 /root/ConfigStore autoload。
func _store():
	if config_store != null and is_instance_valid(config_store):
		return config_store
	if is_inside_tree():
		var node := get_node_or_null("/root/ConfigStore")
		if node != null:
			return node
	return null


# ---------------------------------------------------------------------------
# 連線輪詢
# ---------------------------------------------------------------------------

func _process(_delta: float) -> void:
	if not is_running():
		return

	_accept_connections()

	var now: int = Time.get_ticks_msec()
	for i in range(_clients.size() - 1, -1, -1):
		var client: Client = _clients[i]
		if _service_client(client, now):
			_clients.remove_at(i)


func _accept_connections() -> void:
	while _server != null and _server.is_connection_available() and _clients.size() < MAX_CLIENTS:
		var peer: StreamPeerTCP = _server.take_connection()
		if peer == null:
			break
		var client := Client.new()
		client.peer = peer
		client.started_ms = Time.get_ticks_msec()
		_clients.append(client)


## 處理單一連線；回傳 true 表示完成或連線已關閉，應移出清單。
func _service_client(client: Client, now: int) -> bool:
	var peer: StreamPeerTCP = client.peer
	if peer == null:
		return true
	peer.poll()
	if peer.get_status() != StreamPeerTCP.STATUS_CONNECTED:
		return true

	if now - client.started_ms > CLIENT_TIMEOUT_MS:
		_send_json(client, 408, {"ok": false, "error": "request timeout"})
		return true

	var available: int = peer.get_available_bytes()
	if available > 0:
		var want: int = mini(available, READ_CHUNK_BYTES)
		var res: Array = peer.get_partial_data(want)
		if res.size() >= 2 and int(res[0]) == OK:
			var chunk: PackedByteArray = res[1]
			client.buffer.append_array(chunk)

	return _try_handle_request(client)


func _find_header_end(buf: PackedByteArray) -> int:
	for i in range(buf.size() - 3):
		if buf[i] == 13 and buf[i + 1] == 10 and buf[i + 2] == 13 and buf[i + 3] == 10:
			return i + 4
	return -1


## 嘗試從緩衝區解析並回應一個請求；回傳 true 表示已回應（連線可關）。
func _try_handle_request(client: Client) -> bool:
	var buf: PackedByteArray = client.buffer
	var header_end: int = _find_header_end(buf)
	if header_end < 0:
		if buf.size() > MAX_HEADER_BYTES:
			_send_json(client, 431, {"ok": false, "error": "request header too large"})
			return true
		return false
	if header_end - 4 > MAX_HEADER_BYTES:
		_send_json(client, 431, {"ok": false, "error": "request header too large"})
		return true

	var header_text: String = buf.slice(0, header_end - 4).get_string_from_utf8()
	var lines: PackedStringArray = header_text.split("\r\n")
	if lines.is_empty():
		_send_json(client, 400, {"ok": false, "error": "malformed request"})
		return true

	var parts: PackedStringArray = lines[0].split(" ", false)
	if parts.size() < 3:
		_send_json(client, 400, {"ok": false, "error": "malformed request line"})
		return true

	var method: String = parts[0]
	var target: String = parts[1]
	var query_at: int = target.find("?")
	if query_at >= 0:
		target = target.substr(0, query_at)

	var headers: Dictionary = {}
	for idx in range(1, lines.size()):
		var line: String = lines[idx]
		var sep: int = line.find(":")
		if sep > 0:
			headers[line.substr(0, sep).strip_edges().to_lower()] = line.substr(sep + 1).strip_edges()

	# 非 GET/POST 一律 405
	if method != "GET" and method != "POST":
		_send_json(client, 405, {"ok": false, "error": "method not allowed"}, {"Allow": "GET, POST"})
		return true

	# 路由
	if target == "/control" or target == "/":
		if method != "GET":
			_send_json(client, 405, {"ok": false, "error": "method not allowed"}, {"Allow": "GET"})
			return true
		var html: String = _read_control_page()
		if html.is_empty():
			_send_json(client, 500, {"ok": false, "error": "control page unavailable"})
			return true
		_send_response(client, 200, "text/html; charset=utf-8", html)
		return true

	if target == "/api/config":
		if method == "GET":
			var store_get = _store()
			if store_get == null:
				_send_json(client, 500, {"ok": false, "error": "config store unavailable"})
				return true
			_send_json(client, 200, store_get.to_dict())
			return true
		return _handle_post_config(client, headers, header_end)

	_send_json(client, 404, {"ok": false, "error": "not found"})
	return true


func _handle_post_config(client: Client, headers: Dictionary, header_end: int) -> bool:
	var raw_length: String = str(headers.get("content-length", "")).strip_edges()
	if raw_length.is_empty():
		_send_json(client, 411, {"ok": false, "error": "content-length required"})
		return true
	if not raw_length.is_valid_int():
		_send_json(client, 400, {"ok": false, "error": "invalid content-length"})
		return true
	var content_length: int = int(raw_length)
	if content_length < 0:
		_send_json(client, 400, {"ok": false, "error": "invalid content-length"})
		return true
	if content_length > MAX_BODY_BYTES:
		_send_json(client, 413, {"ok": false, "error": "request body too large (max 8 KB)"})
		return true

	var buf: PackedByteArray = client.buffer
	var total_needed: int = header_end + content_length
	if buf.size() < total_needed:
		return false  # 尚未收齊 body，等下一輪

	var body_text: String = buf.slice(header_end, total_needed).get_string_from_utf8()
	var parser := JSON.new()
	if parser.parse(body_text) != OK or typeof(parser.data) != TYPE_DICTIONARY:
		_send_json(client, 400, {"ok": false, "error": "invalid JSON object"})
		return true
	var dict: Dictionary = parser.data

	var store = _store()
	if store == null:
		_send_json(client, 500, {"ok": false, "error": "config store unavailable"})
		return true

	var errors = store.apply(dict)
	config_pushed.emit(dict)

	var payload: Dictionary = {"ok": true, "config": store.to_dict()}
	if typeof(errors) == TYPE_ARRAY and not errors.is_empty():
		payload["errors"] = errors
	_send_json(client, 200, payload)
	return true


func _read_control_page() -> String:
	if not FileAccess.file_exists(CONTROL_PAGE_PATH):
		push_error("LocalControlServer: 找不到 %s" % CONTROL_PAGE_PATH)
		return ""
	var file := FileAccess.open(CONTROL_PAGE_PATH, FileAccess.READ)
	if file == null:
		push_error("LocalControlServer: 無法讀取 %s" % CONTROL_PAGE_PATH)
		return ""
	var text: String = file.get_as_text()
	file.close()
	return text


# ---------------------------------------------------------------------------
# 回應
# ---------------------------------------------------------------------------

func _send_json(client: Client, status: int, payload: Dictionary, extra_headers: Dictionary = {}) -> void:
	_send_response(client, status, "application/json; charset=utf-8", JSON.stringify(payload), extra_headers)


func _send_response(client: Client, status: int, content_type: String, body: String, extra_headers: Dictionary = {}) -> void:
	var body_bytes: PackedByteArray = body.to_utf8_buffer()
	var lines: Array[String] = []
	lines.append("HTTP/1.1 %d %s" % [status, str(STATUS_TEXT.get(status, "OK"))])
	lines.append("Content-Type: %s" % content_type)
	lines.append("Content-Length: %d" % body_bytes.size())
	lines.append("Cache-Control: no-store")
	lines.append("Connection: close")
	lines.append("X-Content-Type-Options: nosniff")
	for key in extra_headers.keys():
		lines.append("%s: %s" % [str(key), str(extra_headers[key])])

	var response_bytes: PackedByteArray = ("\r\n".join(lines) + "\r\n\r\n").to_utf8_buffer()
	response_bytes.append_array(body_bytes)

	var peer: StreamPeerTCP = client.peer
	if peer != null:
		peer.put_data(response_bytes)
		peer.disconnect_from_host()
