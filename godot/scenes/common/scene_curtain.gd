extends CanvasLayer
## 皇室鈷藍絲絨劇院幕布轉場（1D 物理質點鏈 + 絲絨褶皺法線打光）。
## 頂部掛環先拉動、下擺因慣性滯後並帶剎停回擺，切場景穩跑 60fps。

const CURTAIN_SHADER_PATH := "res://shaders/curtain_drape.gdshader"

const CHAIN_NODES := 10
const CLOSE_DURATION := 0.36
const HOLD_DURATION := 0.07
const OPEN_DURATION := 0.44
const CLOSED_EDGE := 0.506
const OPEN_EDGE := -0.045

# 1D 垂直布料彈簧阻尼參數（上緊下柔，模擬絲絨重力與空氣阻力）
const K_UP := 190.0
const K_DOWN := 68.0
const K_GRAV := 20.0
const DAMPING := 11.2
const MAX_SUBSTEP := 1.0 / 120.0

var _stage_rect: ColorRect = null
var _mat: ShaderMaterial = null
var _rail_tween: Tween = null
var _transitioning: bool = false

var _rail_pos: float = OPEN_EDGE
var _backdrop_alpha: float = 0.0
var _sway_time: float = 0.0
var _pos: PackedFloat32Array = PackedFloat32Array()
var _vel: PackedFloat32Array = PackedFloat32Array()
var _shader_profile: Array[float] = []


func _ready() -> void:
	name = "SceneCurtain"
	layer = 100
	process_mode = Node.PROCESS_MODE_ALWAYS
	_init_chain(OPEN_EDGE)
	_build_curtain_node()
	visible = false
	set_process(false)


func _exit_tree() -> void:
	_kill_rail_tween()


func _kill_rail_tween() -> void:
	if _rail_tween != null and _rail_tween.is_valid():
		_rail_tween.kill()
	_rail_tween = null


func _play_whoosh(volume_db: float) -> void:
	var tree := get_tree()
	if tree == null:
		return
	var am := tree.root.get_node_or_null("AudioManager")
	if am != null and is_instance_valid(am) and am.has_method("play_sfx"):
		am.call("play_sfx", "whoosh", volume_db)


func _init_chain(edge_x: float) -> void:
	_pos.resize(CHAIN_NODES)
	_vel.resize(CHAIN_NODES)
	_shader_profile.resize(CHAIN_NODES)
	for i in range(CHAIN_NODES):
		_pos[i] = edge_x
		_vel[i] = 0.0
		_shader_profile[i] = edge_x


func _build_curtain_node() -> void:
	_stage_rect = ColorRect.new()
	_stage_rect.name = "CurtainStage"
	_stage_rect.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	_stage_rect.color = Color(0.075, 0.204, 0.510, 0.0)
	_stage_rect.mouse_filter = Control.MOUSE_FILTER_IGNORE

	var shader: Shader = load(CURTAIN_SHADER_PATH) as Shader if ResourceLoader.exists(CURTAIN_SHADER_PATH) else null
	if shader != null:
		_mat = ShaderMaterial.new()
		_mat.shader = shader
		_stage_rect.material = _mat
	add_child(_stage_rect)
	_push_shader_uniforms()


func _process(delta: float) -> void:
	if not _transitioning:
		set_process(false)
		return
	var dt := minf(delta, 0.05)
	_sway_time += dt
	var steps := maxi(1, ceili(dt / MAX_SUBSTEP))
	var h := dt / float(steps)
	for _s in range(steps):
		_step_cloth(h)
	_push_shader_uniforms()


func _step_cloth(h: float) -> void:
	# 第 0 節固定於幕頂路軌掛環
	_pos[0] = _rail_pos
	_vel[0] = 0.0
	for i in range(1, CHAIN_NODES):
		var p := _pos[i]
		var v := _vel[i]
		var weight := 1.0 - 0.35 * (float(i) / float(CHAIN_NODES - 1))
		var force := (_pos[i - 1] - p) * (K_UP * weight)
		if i + 1 < CHAIN_NODES:
			force += (_pos[i + 1] - p) * K_DOWN
		force += (_rail_pos - p) * K_GRAV
		force -= v * DAMPING
		v += force * h
		p += v * h
		_pos[i] = p
		_vel[i] = v


func _push_shader_uniforms() -> void:
	if _mat == null:
		return
	for i in range(CHAIN_NODES):
		_shader_profile[i] = clampf(_pos[i], 0.0, 0.54)
	_mat.set_shader_parameter("edge_profile", _shader_profile)
	_mat.set_shader_parameter("sway_time", _sway_time)
	_mat.set_shader_parameter("backdrop_alpha", _backdrop_alpha)


func _min_chain_pos() -> float:
	var m := _pos[0]
	for i in range(1, CHAIN_NODES):
		if _pos[i] < m:
			m = _pos[i]
	return m


func _max_chain_pos() -> float:
	var m := _pos[0]
	for i in range(1, CHAIN_NODES):
		if _pos[i] > m:
			m = _pos[i]
	return m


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

	_init_chain(OPEN_EDGE)
	_rail_pos = OPEN_EDGE
	_backdrop_alpha = 0.0
	_sway_time = 0.0
	_push_shader_uniforms()

	_stage_rect.mouse_filter = Control.MOUSE_FILTER_STOP
	visible = true
	set_process(true)

	_play_whoosh(-5.0)
	_kill_rail_tween()

	# 1. 關幕：頂部路軌拉向中線，下擺因慣性滯後並在合攏時自然回擺
	_rail_tween = create_tween()
	_rail_tween.set_parallel(true)
	_rail_tween.tween_property(self, "_rail_pos", CLOSED_EDGE, CLOSE_DURATION).set_trans(Tween.TRANS_CUBIC).set_ease(Tween.EASE_OUT)
	_rail_tween.tween_property(self, "_backdrop_alpha", 0.34, CLOSE_DURATION * 0.85).set_ease(Tween.EASE_OUT)
	await _rail_tween.finished

	# 等待下擺慣性完全覆蓋中線（最多等 0.18s），確保切換場景零穿幫
	var wait_elapsed := 0.0
	while is_instance_valid(self) and get_tree() != null and _min_chain_pos() < 0.495 and wait_elapsed < 0.18:
		await tree.process_frame
		wait_elapsed += get_process_delta_time()

	if not is_instance_valid(self) or get_tree() == null:
		_transitioning = false
		set_process(false)
		return

	# 2. 完整遮蔽期間切換場景，同時布料下擺繼續自然微晃沉靜
	tree.change_scene_to_file(scene_path)
	await tree.process_frame
	if HOLD_DURATION > 0.0:
		await tree.create_timer(HOLD_DURATION, true).timeout

	if not is_instance_valid(self) or get_tree() == null:
		_transitioning = false
		set_process(false)
		return

	# 3. 開幕：頂部先向兩側拉開，下擺拖出絲絨弧線隨之聚攏退場
	_play_whoosh(-7.0)
	_kill_rail_tween()
	_rail_tween = create_tween()
	_rail_tween.set_parallel(true)
	_rail_tween.tween_property(self, "_rail_pos", OPEN_EDGE, OPEN_DURATION).set_trans(Tween.TRANS_QUINT).set_ease(Tween.EASE_OUT)
	_rail_tween.tween_property(self, "_backdrop_alpha", 0.0, OPEN_DURATION * 0.7).set_ease(Tween.EASE_IN)
	await _rail_tween.finished

	# 等待下擺完全退至畫面外（最多等 0.28s）
	var clear_elapsed := 0.0
	while is_instance_valid(self) and get_tree() != null and _max_chain_pos() > 0.002 and clear_elapsed < 0.28:
		await tree.process_frame
		clear_elapsed += get_process_delta_time()

	if is_instance_valid(self):
		visible = false
		set_process(false)
		_stage_rect.mouse_filter = Control.MOUSE_FILTER_IGNORE
	_transitioning = false
