extends CanvasLayer
## 皇室劇院絲絨幕布轉場（關幕 → 切換場景 → 開幕）。
## 以單例掛載於 SceneTree.root（layer = 100），無需改動 project.godot。

const CURTAIN_SHADER_PATH := "res://shaders/curtain_drape.gdshader"
const CLOSE_DURATION := 0.32
const HOLD_DURATION := 0.05
const OPEN_DURATION := 0.36
const OVERLAP_PX := 24.0

var _root_ctrl: Control = null
var _backdrop_dim: ColorRect = null
var _left_curtain: ColorRect = null
var _right_curtain: ColorRect = null
var _left_mat: ShaderMaterial = null
var _right_mat: ShaderMaterial = null
var _tween: Tween = null
var _transitioning: bool = false


func _ready() -> void:
	name = "SceneCurtain"
	layer = 100
	process_mode = Node.PROCESS_MODE_ALWAYS
	_build_curtain_nodes()
	visible = false


func _exit_tree() -> void:
	if _tween != null and _tween.is_valid():
		_tween.kill()
		_tween = null


func _build_curtain_nodes() -> void:
	_root_ctrl = Control.new()
	_root_ctrl.name = "CurtainRoot"
	_root_ctrl.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	_root_ctrl.mouse_filter = Control.MOUSE_FILTER_IGNORE
	add_child(_root_ctrl)

	_backdrop_dim = ColorRect.new()
	_backdrop_dim.name = "BackdropDim"
	_backdrop_dim.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	_backdrop_dim.color = Color(0.02, 0.04, 0.12, 0.0)
	_backdrop_dim.mouse_filter = Control.MOUSE_FILTER_IGNORE
	_root_ctrl.add_child(_backdrop_dim)

	var shader: Shader = load(CURTAIN_SHADER_PATH) as Shader if ResourceLoader.exists(CURTAIN_SHADER_PATH) else null

	_left_curtain = _make_curtain_panel("LeftCurtain", shader, 0.0)
	_right_curtain = _make_curtain_panel("RightCurtain", shader, 1.0)
	_left_mat = _left_curtain.material as ShaderMaterial
	_right_mat = _right_curtain.material as ShaderMaterial
	_root_ctrl.add_child(_left_curtain)
	_root_ctrl.add_child(_right_curtain)


func _make_curtain_panel(panel_name: String, shader: Shader, is_right: float) -> ColorRect:
	var panel := ColorRect.new()
	panel.name = panel_name
	panel.color = Color(0.50, 0.07, 0.13, 1.0)
	panel.mouse_filter = Control.MOUSE_FILTER_IGNORE
	if shader != null:
		var mat := ShaderMaterial.new()
		mat.shader = shader
		mat.set_shader_parameter("is_right_panel", is_right)
		panel.material = mat
	return panel


func is_transitioning() -> bool:
	return _transitioning


func transition_to(scene_path: String) -> void:
	if scene_path.is_empty():
		return
	var tree := get_tree()
	if tree == null:
		return
	# Headless 測試環境直接切換場景，避免無顯示器時卡住測試
	if DisplayServer.get_name() == "headless":
		tree.change_scene_to_file(scene_path)
		return
	if _transitioning:
		return
	_transitioning = true
	_run_transition(scene_path)


func _run_transition(scene_path: String) -> void:
	var tree := get_tree()
	if tree == null:
		_transitioning = false
		return

	var vp_size := get_viewport().get_visible_rect().size
	if vp_size.x <= 1.0 or vp_size.y <= 1.0:
		vp_size = Vector2(1920.0, 1080.0)
	var half_w := vp_size.x * 0.5 + OVERLAP_PX

	_left_curtain.size = Vector2(half_w, vp_size.y)
	_right_curtain.size = Vector2(half_w, vp_size.y)
	_left_curtain.position = Vector2(-half_w, 0.0)
	_right_curtain.position = Vector2(vp_size.x, 0.0)
	_backdrop_dim.color = Color(0.02, 0.04, 0.12, 0.0)

	_root_ctrl.mouse_filter = Control.MOUSE_FILTER_STOP
	visible = true

	var am := tree.root.get_node_or_null("AudioManager")
	if am != null and am.has_method("play_sfx"):
		am.call("play_sfx", "whoosh", -5.0)

	if _tween != null and _tween.is_valid():
		_tween.kill()

	# 1. 關幕（左右兩側同時向中央合攏）
	_tween = create_tween()
	_tween.set_parallel(true)
	_tween.tween_property(_left_curtain, "position:x", 0.0, CLOSE_DURATION).set_trans(Tween.TRANS_CUBIC).set_ease(Tween.EASE_IN_OUT)
	_tween.tween_property(_right_curtain, "position:x", vp_size.x - half_w, CLOSE_DURATION).set_trans(Tween.TRANS_CUBIC).set_ease(Tween.EASE_IN_OUT)
	_tween.tween_property(_backdrop_dim, "color:a", 0.35, CLOSE_DURATION).set_ease(Tween.EASE_OUT)
	_tween.tween_method(_set_sway_phase, 0.0, 1.4, CLOSE_DURATION)
	await _tween.finished

	if not is_instance_valid(self) or get_tree() == null:
		_transitioning = false
		return

	# 2. 完整遮蔽期間切換場景並等待新場景完成首幀佈局
	tree.change_scene_to_file(scene_path)
	await tree.process_frame
	if HOLD_DURATION > 0.0:
		await tree.create_timer(HOLD_DURATION, true).timeout

	if not is_instance_valid(self) or get_tree() == null:
		_transitioning = false
		return

	# 3. 開幕（左右兩側大幅拉開，揭示新舞台）
	vp_size = get_viewport().get_visible_rect().size
	if vp_size.x <= 1.0 or vp_size.y <= 1.0:
		vp_size = Vector2(1920.0, 1080.0)
	half_w = vp_size.x * 0.5 + OVERLAP_PX
	_left_curtain.size = Vector2(half_w, vp_size.y)
	_right_curtain.size = Vector2(half_w, vp_size.y)
	_left_curtain.position = Vector2(0.0, 0.0)
	_right_curtain.position = Vector2(vp_size.x - half_w, 0.0)

	if am != null and is_instance_valid(am) and am.has_method("play_sfx"):
		am.call("play_sfx", "whoosh", -7.0)

	_tween = create_tween()
	_tween.set_parallel(true)
	_tween.tween_property(_left_curtain, "position:x", -half_w, OPEN_DURATION).set_trans(Tween.TRANS_QUINT).set_ease(Tween.EASE_OUT)
	_tween.tween_property(_right_curtain, "position:x", vp_size.x, OPEN_DURATION).set_trans(Tween.TRANS_QUINT).set_ease(Tween.EASE_OUT)
	_tween.tween_property(_backdrop_dim, "color:a", 0.0, OPEN_DURATION * 0.75).set_ease(Tween.EASE_IN)
	_tween.tween_method(_set_sway_phase, 1.4, 2.8, OPEN_DURATION)
	await _tween.finished

	if is_instance_valid(self):
		visible = false
		_root_ctrl.mouse_filter = Control.MOUSE_FILTER_IGNORE
	_transitioning = false


func _set_sway_phase(val: float) -> void:
	if _left_mat != null:
		_left_mat.set_shader_parameter("sway_phase", val)
	if _right_mat != null:
		_right_mat.set_shader_parameter("sway_phase", val)
