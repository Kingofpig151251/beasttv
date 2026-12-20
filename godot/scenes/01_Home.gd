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

	if OS.has_feature("web"):
		btn_qr_card.visible = false
		btn_web_settings.visible = true
		btn_start.focus_neighbor_right = btn_start.get_path_to(btn_web_settings)
		btn_web_settings.focus_neighbor_left = btn_web_settings.get_path_to(btn_start)
	else:
		btn_qr_card.visible = true
		btn_web_settings.visible = false
		btn_start.focus_neighbor_right = btn_start.get_path_to(btn_qr_card)
		btn_qr_card.focus_neighbor_left = btn_qr_card.get_path_to(btn_start)
		_refresh_qr()
	btn_start.grab_focus()


func _refresh_qr() -> void:
	if qr_texture == null:
		return
	var bs := get_node_or_null("/root/BackendSync")
	var url: String = str(bs.get("backend_url")) if bs != null else ""
	if url.is_empty():
		url = "http://localhost:3000"
	var qr := get_node_or_null("/root/QrGenerator")
	if qr != null and qr.has_method("generate_texture"):
		qr_texture.texture = qr.call("generate_texture", url, 160)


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
	_refresh_qr()
	if is_inside_tree():
		if OS.has_feature("web") and btn_web_settings != null:
			btn_web_settings.grab_focus()
		elif btn_qr_card != null:
			btn_qr_card.grab_focus()


func _unhandled_input(event: InputEvent) -> void:
	if _settings_overlay != null and is_instance_valid(_settings_overlay):
		return
	if event.is_action_pressed("ui_cancel"):
		get_viewport().set_input_as_handled()
		get_tree().quit()
