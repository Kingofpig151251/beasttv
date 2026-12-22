extends Node

const SETTINGS_PATH := "user://settings.cfg"
const SFX_MAP := {
	"tap": "res://assets/sfx/tap.mp3",
	"ding": "res://assets/sfx/dingdong.mp3",
	"whoosh": "res://assets/sfx/whoosh.mp3",
	"foul": "res://assets/sfx/foul.mp3",
	"countdown": "res://assets/sfx/countdown.mp3",
	"tick": "res://assets/sfx/tick.mp3",
	"heart": "res://assets/sfx/hb3.mp3",
	"whistle": "res://assets/sfx/whistle.mp3",
	"settle": "res://assets/sfx/settle.mp3",
	"drums": "res://assets/sfx/drums.mp3",
	"snare": "res://assets/sfx/snare.mp3",
	"champion": "res://assets/sfx/champion.mp3",
}

# 各聲道偏好（存 user://settings.cfg）；總開關 sound_on 唯一來源是 ConfigStore.sound_on。
var _bgm_pref: bool = true
var _sfx_pref: bool = true
var _master_on: bool = true
var _syncing_config: bool = false

## 有效開關：總開關（ConfigStore.sound_on）關閉時一律為 false。
var bgm_enabled: bool:
	get:
		return _bgm_pref and _master_on
var sfx_enabled: bool:
	get:
		return _sfx_pref and _master_on
## ConfigStore.sound_on 的鏡像（總開關）。
var sound_on: bool:
	get:
		return _master_on

var _streams: Dictionary = {}
var _sfx_pool: Array[AudioStreamPlayer] = []
var _sfx_cursor: int = 0
var _bgm_player: AudioStreamPlayer
var _drums_player: AudioStreamPlayer


func _ready() -> void:
	_load_settings()
	_preload_streams()

	for _i in range(6):
		var p := AudioStreamPlayer.new()
		add_child(p)
		_sfx_pool.append(p)

	_bgm_player = AudioStreamPlayer.new()
	add_child(_bgm_player)

	_drums_player = AudioStreamPlayer.new()
	add_child(_drums_player)

	var store := _config_store()
	if store != null:
		if store.has_signal("changed") and not store.is_connected("changed", _on_config_changed):
			store.connect("changed", _on_config_changed)
		_sync_from_config_store()


func _config_store() -> Node:
	if not is_inside_tree():
		return null
	return get_node_or_null("/root/ConfigStore")


func _sync_from_config_store() -> void:
	var store := _config_store()
	if store == null:
		return
	_apply_master(bool(store.call("get_value", "sound_on", true)))


func _on_config_changed(keys: Array) -> void:
	if _syncing_config or not keys.has("sound_on"):
		return
	_sync_from_config_store()


func _apply_master(on: bool) -> void:
	_master_on = on
	if not on:
		stop_bgm()
		stop_drums()
		_stop_all_sfx()


func _stop_all_sfx() -> void:
	for p in _sfx_pool:
		if p != null:
			p.stop()


## 寫入 ConfigStore.sound_on（總開關）；ConfigStore 缺席時只改本機記憶體。
func set_sound_on(on: bool) -> void:
	var store := _config_store()
	if store != null and store.has_method("set_value"):
		_syncing_config = true
		var ok: bool = bool(store.call("set_value", "sound_on", on))
		_syncing_config = false
		if ok:
			_apply_master(bool(store.call("get_value", "sound_on", on)))
			return
	_apply_master(on)


func _preload_streams() -> void:
	for key in SFX_MAP.keys():
		var path: String = SFX_MAP[key]
		if ResourceLoader.exists(path):
			var stream := load(path)
			if stream is AudioStream:
				_streams[key] = stream


func _load_settings() -> void:
	var cfg := ConfigFile.new()
	if cfg.load(SETTINGS_PATH) == OK:
		_bgm_pref = bool(cfg.get_value("audio", "bgm_enabled", true))
		_sfx_pref = bool(cfg.get_value("audio", "sfx_enabled", true))


func _save_settings() -> void:
	var cfg := ConfigFile.new()
	cfg.load(SETTINGS_PATH)
	cfg.set_value("audio", "bgm_enabled", _bgm_pref)
	cfg.set_value("audio", "sfx_enabled", _sfx_pref)
	cfg.save(SETTINGS_PATH)


func set_bgm_enabled(v: bool) -> void:
	_bgm_pref = v
	_save_settings()
	if v and not _master_on:
		set_sound_on(true)  # 在電視上重新開啟聲道時，同步解除 ConfigStore 的總靜音
	if not bgm_enabled:
		stop_bgm()
		stop_drums()


func set_sfx_enabled(v: bool) -> void:
	_sfx_pref = v
	_save_settings()
	if v and not _master_on:
		set_sound_on(true)


func play_sfx(key: String, vol_db: float = 0.0) -> void:
	if not sfx_enabled:
		return
	if not _streams.has(key) or _sfx_pool.is_empty():
		return
	var p := _sfx_pool[_sfx_cursor]
	_sfx_cursor = (_sfx_cursor + 1) % _sfx_pool.size()
	p.stop()
	p.stream = _streams[key]
	p.volume_db = vol_db
	p.play()


func play_bgm(key: String, vol_db: float = -4.0) -> void:
	if not bgm_enabled:
		return
	if not _streams.has(key) or _bgm_player == null:
		return
	var stream: AudioStream = _streams[key]
	if stream is AudioStreamMP3:
		(stream as AudioStreamMP3).loop = true
	_bgm_player.stop()
	_bgm_player.stream = stream
	_bgm_player.volume_db = vol_db
	_bgm_player.play()


func stop_bgm() -> void:
	if _bgm_player != null:
		_bgm_player.stop()


func start_drums(vol_db: float = -3.0) -> void:
	if not bgm_enabled and not sfx_enabled:
		return
	if not _streams.has("drums") or _drums_player == null:
		return
	var stream: AudioStream = _streams["drums"]
	if stream is AudioStreamMP3:
		(stream as AudioStreamMP3).loop = true
	_drums_player.stop()
	_drums_player.stream = stream
	_drums_player.volume_db = vol_db
	_drums_player.play()


func stop_drums() -> void:
	if _drums_player != null:
		_drums_player.stop()
