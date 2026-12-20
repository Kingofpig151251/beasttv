extends Node

signal config_synced(cfg: Dictionary)
signal sync_failed(reason: String)

const SEED_PATH := "res://assets/data/seed.txt"

var backend_url: String = "http://localhost:3000"
var is_connected: bool = false
var status_text: String = "離線模式（內建題庫）"

var _http: HTTPRequest


func _ready() -> void:
	_http = HTTPRequest.new()
	_http.timeout = 5.0
	add_child(_http)
	_http.request_completed.connect(_on_request_completed)


func fetch_config() -> void:
	if OS.has_feature("web"):
		is_connected = false
		status_text = "本機模式"
		return
	if _http == null:
		sync_failed.emit("HTTPRequest not initialized")
		return
	_http.cancel_request()
	var url := backend_url.trim_suffix("/") + "/api/config"
	var err := _http.request(url)
	if err != OK:
		is_connected = false
		status_text = "離線模式（無法連線）"
		sync_failed.emit("HTTPRequest error: %d" % err)


func _on_request_completed(result: int, response_code: int, _headers: PackedStringArray, body: PackedByteArray) -> void:
	if result != HTTPRequest.RESULT_SUCCESS or response_code != 200:
		is_connected = false
		status_text = "離線模式（後台未連線）"
		sync_failed.emit("HTTP result=%d code=%d" % [result, response_code])
		return

	var text := body.get_string_from_utf8()
	var parsed = JSON.parse_string(text)
	if typeof(parsed) != TYPE_DICTIONARY:
		is_connected = false
		status_text = "離線模式（格式錯誤）"
		sync_failed.emit("Invalid JSON response")
		return

	var cfg: Dictionary = parsed
	if cfg.has("backend_url") and not str(cfg["backend_url"]).strip_edges().is_empty():
		backend_url = str(cfg["backend_url"]).strip_edges()

	is_connected = true
	status_text = "已連線至後台"

	var gs := get_node_or_null("/root/GameState")
	if gs != null and gs.has_method("apply_config"):
		gs.call("apply_config", cfg)

	config_synced.emit(cfg)


func load_offline_seed() -> PackedStringArray:
	var result := PackedStringArray()
	if not FileAccess.file_exists(SEED_PATH):
		return result
	var f := FileAccess.open(SEED_PATH, FileAccess.READ)
	if f == null:
		return result
	while not f.eof_reached():
		var line := f.get_line().strip_edges()
		if not line.is_empty():
			result.append(line)
	f.close()
	return result
