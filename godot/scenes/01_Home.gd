extends Control

const SETUP_SCENE_PATH := "res://scenes/02_Setup.tscn"
const SETTINGS_SCENE_PATH := "res://scenes/05_SettingsBackend.tscn"

@onready var btn_start: Button = %BtnStart
@onready var btn_qr_card: Button = %BtnQrCard
@onready var qr_texture: TextureRect = %QrTexture
@onready var btn_web_settings: Button = %BtnWebSettings

var _settings_overlay: Node = null


func _ready() -> void:
	var ffx := get_node_or_null("/root/FocusFX")
	if ffx != null and ffx.has_method("register_button"):
		ffx.call("register_button", btn_start)
		ffx.call("register_button", btn_qr_card)
		ffx.call("register_button", btn_web_settings)

	btn_start.pressed.connect(_on_start_pressed)
	btn_qr_card.pressed.connect(_on_qr_card_pressed)
	btn_web_settings.pressed.connect(_on_qr_card_pressed)

	var bs := get_node_or_null("/root/BackendSync")
	if bs != null and bs.has_signal("config_synced"):
		bs.connect("config_synced", _on_config_synced)

	_update_settings_entry()
	btn_start.grab_focus()


## 手機掃碼設定卡只在「非 Web 且 LocalControlServer 正在監聽」時顯示；
## Web 匯出（或原生端控制伺服器未啟動）不顯示假網址 QR，改用齒輪設定入口。
func _update_settings_entry() -> void:
	var show_qr := _qr_control_ready()
	btn_qr_card.visible = show_qr
	btn_web_settings.visible = not show_qr
	var entry: Button = btn_qr_card if show_qr else btn_web_settings
	btn_start.focus_neighbor_right = btn_start.get_path_to(entry)
	entry.focus_neighbor_left = entry.get_path_to(btn_start)
	if show_qr:
		_refresh_qr()
	elif qr_texture != null:
		qr_texture.texture = null


func _qr_control_ready() -> bool:
	if OS.has_feature("web"):
		return false
	var control := get_node_or_null("/root/LocalControlServer")
	if control == null or not control.has_method("is_running"):
		return false
	return bool(control.call("is_running"))


func _refresh_qr() -> void:
	if qr_texture == null or not _qr_control_ready():
		if qr_texture != null:
			qr_texture.texture = null
		return
	var control := get_node_or_null("/root/LocalControlServer")
	var qr := get_node_or_null("/root/QrGenerator")
	if control == null or qr == null or not qr.has_method("generate_texture"):
		qr_texture.texture = null
		return
	var url: String = str(control.call("control_url"))
	qr_texture.texture = qr.call("generate_texture", url, 168)


func _on_config_synced(_cfg: Dictionary) -> void:
	_refresh_qr()


func _on_start_pressed() -> void:
	get_tree().change_scene_to_file(SETUP_SCENE_PATH)


func _on_qr_card_pressed() -> void:
	if _settings_overlay != null and is_instance_valid(_settings_overlay):
		return
	var packed: PackedScene = load(SETTINGS_SCENE_PATH)
	if packed == null:
		return
	_settings_overlay = packed.instantiate()
	add_child(_settings_overlay)
	_settings_overlay.tree_exited.connect(_on_settings_closed)


func _on_settings_closed() -> void:
	_settings_overlay = null
	_update_settings_entry()
	if is_inside_tree():
		if btn_web_settings != null and btn_web_settings.visible:
			btn_web_settings.grab_focus()
		elif btn_qr_card != null and btn_qr_card.visible:
			btn_qr_card.grab_focus()


func _unhandled_input(event: InputEvent) -> void:
	if _settings_overlay != null and is_instance_valid(_settings_overlay):
		return
	if event.is_action_pressed("ui_cancel"):
		get_viewport().set_input_as_handled()
		get_tree().quit()
