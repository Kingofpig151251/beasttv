extends Control

signal closed

@onready var qr_texture: TextureRect = %QrTexture
@onready var url_label: Label = %UrlLabel
@onready var status_label: Label = %StatusLabel
@onready var toggle_bgm: TextureButton = %ToggleBGM
@onready var toggle_sfx: TextureButton = %ToggleSFX
@onready var btn_resync: Button = %BtnResync


func _ready() -> void:
	var ffx := get_node_or_null("/root/FocusFX")
	if ffx != null and ffx.has_method("register_button"):
		ffx.call("register_button", toggle_bgm)
		ffx.call("register_button", toggle_sfx)
		ffx.call("register_button", btn_resync)

	toggle_bgm.focus_neighbor_bottom = toggle_bgm.get_path_to(toggle_sfx)
	toggle_sfx.focus_neighbor_top = toggle_sfx.get_path_to(toggle_bgm)
	toggle_sfx.focus_neighbor_bottom = toggle_sfx.get_path_to(btn_resync)
	btn_resync.focus_neighbor_top = btn_resync.get_path_to(toggle_sfx)

	var am := get_node_or_null("/root/AudioManager")
	if am != null:
		toggle_bgm.button_pressed = bool(am.get("bgm_enabled"))
		toggle_sfx.button_pressed = bool(am.get("sfx_enabled"))

	toggle_bgm.toggled.connect(_on_bgm_toggled)
	toggle_sfx.toggled.connect(_on_sfx_toggled)
	btn_resync.pressed.connect(_on_resync_pressed)

	var bs := get_node_or_null("/root/BackendSync")
	if bs != null:
		if bs.has_signal("config_synced"):
			bs.connect("config_synced", _on_config_synced)
		if bs.has_signal("sync_failed"):
			bs.connect("sync_failed", _on_sync_failed)

	_refresh_backend_info()
	btn_resync.grab_focus()


func _refresh_backend_info() -> void:
	var bs := get_node_or_null("/root/BackendSync")
	var url: String = str(bs.get("backend_url")) if bs != null else ""
	if url.is_empty():
		url = "http://localhost:3000"
	url_label.text = url

	var qr := get_node_or_null("/root/QrGenerator")
	if qr != null and qr.has_method("generate_texture"):
		qr_texture.texture = qr.call("generate_texture", url, 280)

	var connected: bool = bool(bs.get("is_connected")) if bs != null else false
	var status_str: String = str(bs.get("status_text")) if bs != null else "離線模式（內建題庫）"
	status_label.text = "● %s" % status_str
	if connected:
		status_label.add_theme_color_override("font_color", Color("#38DA72"))
	else:
		status_label.add_theme_color_override("font_color", Color("#FFC234"))


func _on_bgm_toggled(pressed_state: bool) -> void:
	var am := get_node_or_null("/root/AudioManager")
	if am != null and am.has_method("set_bgm_enabled"):
		am.call("set_bgm_enabled", pressed_state)


func _on_sfx_toggled(pressed_state: bool) -> void:
	var am := get_node_or_null("/root/AudioManager")
	if am != null and am.has_method("set_sfx_enabled"):
		am.call("set_sfx_enabled", pressed_state)


func _on_resync_pressed() -> void:
	status_label.text = "● 正在同步題庫…"
	status_label.add_theme_color_override("font_color", Color("#FFE876"))
	var bs := get_node_or_null("/root/BackendSync")
	if bs != null and bs.has_method("fetch_config"):
		bs.call("fetch_config")


func _on_config_synced(_cfg: Dictionary) -> void:
	_refresh_backend_info()


func _on_sync_failed(_reason: String) -> void:
	_refresh_backend_info()


func _unhandled_input(event: InputEvent) -> void:
	if event.is_action_pressed("ui_cancel"):
		get_viewport().set_input_as_handled()
		closed.emit()
		queue_free()
