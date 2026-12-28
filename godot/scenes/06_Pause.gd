extends Control

const Autoloads := preload("res://scenes/common/autoloads.gd")

signal resumed
signal restarted
signal back_home_requested

const HOME_SCENE_PATH := "res://scenes/01_Home.tscn"
const PLAY_SCENE_PATH := "res://scenes/03_Play.tscn"

@onready var btn_resume: Button = %BtnResume
@onready var btn_restart: Button = %BtnRestart
@onready var btn_back_home: Button = %BtnBackHome

var _opened_msec := 0
var _closing: bool = false
var _fade_tween: Tween = null


func _ready() -> void:
	_opened_msec = Time.get_ticks_msec()
	var ffx := Autoloads.focus_fx(self)
	if ffx != null and ffx.has_method("register_button"):
		ffx.call("register_button", btn_resume)
		ffx.call("register_button", btn_restart)
		ffx.call("register_button", btn_back_home)

	btn_resume.focus_neighbor_bottom = btn_resume.get_path_to(btn_restart)
	btn_restart.focus_neighbor_top = btn_restart.get_path_to(btn_resume)
	btn_restart.focus_neighbor_bottom = btn_restart.get_path_to(btn_back_home)
	btn_back_home.focus_neighbor_top = btn_back_home.get_path_to(btn_restart)

	btn_resume.pressed.connect(_on_resume_pressed)
	btn_restart.pressed.connect(_on_restart_pressed)
	btn_back_home.pressed.connect(_on_back_home_pressed)

	if DisplayServer.get_name() != "headless":
		modulate.a = 0.0
		_fade_tween = create_tween()
		_fade_tween.tween_property(self, "modulate:a", 1.0, 0.16).set_ease(Tween.EASE_OUT)

	btn_resume.grab_focus()


func _exit_tree() -> void:
	_fade_tween = Autoloads.kill_tween(_fade_tween)


func _on_resume_pressed() -> void:
	if _closing:
		return
	_closing = true
	get_tree().paused = false
	resumed.emit()
	queue_free()


func _on_restart_pressed() -> void:
	if _closing:
		return
	_closing = true
	get_tree().paused = false
	restarted.emit()
	var gs := Autoloads.game_state(self)
	if gs != null and gs.has_method("start_new_game"):
		gs.call("start_new_game")
	Autoloads.change_scene(self, PLAY_SCENE_PATH)


func _on_back_home_pressed() -> void:
	if _closing:
		return
	_closing = true
	get_tree().paused = false
	back_home_requested.emit()
	Autoloads.change_scene(self, HOME_SCENE_PATH)


func _input(event: InputEvent) -> void:
	if Time.get_ticks_msec() - _opened_msec < 200:
		return
	if event is InputEventMouseButton and event.pressed and event.button_index == MOUSE_BUTTON_LEFT:
		var modal_panel := get_node_or_null("SafeMargin/CenterBox/ModalPanel") as Control
		if modal_panel != null and not modal_panel.get_global_rect().has_point(event.position):
			get_viewport().set_input_as_handled()
			_on_resume_pressed()


func _unhandled_input(event: InputEvent) -> void:
	if event.is_action_pressed("ui_cancel"):
		get_viewport().set_input_as_handled()
		_on_resume_pressed()
