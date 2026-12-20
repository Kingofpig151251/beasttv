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

var bgm_enabled: bool = true
var sfx_enabled: bool = true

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
		bgm_enabled = bool(cfg.get_value("audio", "bgm_enabled", true))
		sfx_enabled = bool(cfg.get_value("audio", "sfx_enabled", true))


func _save_settings() -> void:
	var cfg := ConfigFile.new()
	cfg.load(SETTINGS_PATH)
	cfg.set_value("audio", "bgm_enabled", bgm_enabled)
	cfg.set_value("audio", "sfx_enabled", sfx_enabled)
	cfg.save(SETTINGS_PATH)


func set_bgm_enabled(v: bool) -> void:
	bgm_enabled = v
	_save_settings()
	if not bgm_enabled:
		stop_bgm()
		stop_drums()


func set_sfx_enabled(v: bool) -> void:
	sfx_enabled = v
	_save_settings()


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
