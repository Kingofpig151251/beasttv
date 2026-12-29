extends Control

const Autoloads := preload("res://scenes/common/autoloads.gd")

const SETUP_SCENE_PATH := "res://scenes/02_Setup.tscn"
const SETTINGS_SCENE_PATH := "res://scenes/05_SettingsBackend.tscn"

@onready var btn_start: Button = %BtnStart
@onready var btn_settings: Button = %BtnSettings

var _settings_overlay: Node = null
var _navigating: bool = false
var _opening_settings: bool = false


func _ready() -> void:
	var ffx := Autoloads.focus_fx(self)
	if ffx != null and ffx.has_method("register_button"):
		ffx.call("register_button", btn_start)
		ffx.call("register_button", btn_settings)

	btn_start.pressed.connect(_on_start_pressed)
	btn_settings.pressed.connect(_on_settings_pressed)

	# 首頁不再顯示 QR 卡；右下角只保留乾淨的齒輪設定入口。
	btn_start.focus_neighbor_right = btn_start.get_path_to(btn_settings)
	btn_settings.focus_neighbor_left = btn_settings.get_path_to(btn_start)
	btn_start.grab_focus()


func _on_start_pressed() -> void:
	if _navigating:
		return
	_navigating = true
	Autoloads.change_scene(self, SETUP_SCENE_PATH)


func _on_settings_pressed() -> void:
	if _opening_settings or (_settings_overlay != null and is_instance_valid(_settings_overlay)):
		return
	var packed: PackedScene = load(SETTINGS_SCENE_PATH)
	if packed == null:
		return
	_opening_settings = true
	var curtain := Autoloads.get_node_safe(self, "SceneCurtain")
	if curtain != null and DisplayServer.get_name() != "headless" and curtain.has_method("drop_and_hold"):
		await curtain.call("drop_and_hold", 0.28, true)
	if not is_inside_tree():
		_opening_settings = false
		return
	_settings_overlay = packed.instantiate()
	add_child(_settings_overlay)
	_settings_overlay.tree_exited.connect(_on_settings_closed)
	_opening_settings = false
	if curtain != null and DisplayServer.get_name() != "headless" and curtain.has_method("lift"):
		await get_tree().process_frame
		curtain.call("lift", 0.34)


func _on_settings_closed() -> void:
	_settings_overlay = null
	if is_inside_tree() and btn_settings != null:
		btn_settings.grab_focus()


func _unhandled_input(event: InputEvent) -> void:
	if _settings_overlay != null and is_instance_valid(_settings_overlay):
		return
	if event.is_action_pressed("ui_cancel"):
		get_viewport().set_input_as_handled()
		get_tree().quit()
