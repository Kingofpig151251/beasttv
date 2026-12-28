extends CanvasLayer
## 高清皇室鈷藍絲絨劇院直落幕布（兼任場景轉場與停駐背景）。
## 支援完整轉場（放下拉起）、落幕停駐（暫停／準備／回合結算用作實心防偷睇背景）與同幕連續切換。

const CURTAIN_DROP_TEX_PATH := "res://assets/art/ui/curtain-drop-royal.webp"

const DROP_DURATION := 0.34
const PAUSE_DROP_DURATION := 0.24
const HOLD_DURATION := 0.08
const LIFT_DURATION := 0.36
const SHADOW_HEIGHT := 38.0
const SCRIM_HOLD_ALPHA := 0.38

enum State { UP, DROPPING, HELD, LIFTING }

var _backdrop: ColorRect = null
var _curtain_holder: Control = null
var _curtain_rect: TextureRect = null
var _scrim: ColorRect = null
var _bottom_shadow: TextureRect = null
var _tween: Tween = null
var _scrim_tween: Tween = null
var _state: State = State.UP
var _transitioning: bool = false
var _hold_claimed: bool = false


func _ready() -> void:
	name = "SceneCurtain"
	layer = 100
	process_mode = Node.PROCESS_MODE_ALWAYS
	_build_curtain_nodes()
	visible = false


func _exit_tree() -> void:
	_kill_tween()
	_kill_scrim_tween()


func _kill_tween() -> void:
	if _tween != null and _tween.is_valid():
		_tween.kill()
	_tween = null


func _kill_scrim_tween() -> void:
	if _scrim_tween != null and _scrim_tween.is_valid():
		_scrim_tween.kill()
	_scrim_tween = null


func _play_whoosh(volume_db: float) -> void:
	var tree := get_tree()
	if tree == null:
		return
	var am := tree.root.get_node_or_null("AudioManager")
	if am != null and is_instance_valid(am) and am.has_method("play_sfx"):
		am.call("play_sfx", "whoosh", volume_db)


func _build_curtain_nodes() -> void:
	_backdrop = ColorRect.new()
	_backdrop.name = "CurtainBackdrop"
	_backdrop.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	_backdrop.color = Color(0.015, 0.035, 0.11, 0.0)
	_backdrop.mouse_filter = Control.MOUSE_FILTER_IGNORE
	add_child(_backdrop)

	_curtain_holder = Control.new()
	_curtain_holder.name = "CurtainHolder"
	_curtain_holder.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	_curtain_holder.mouse_filter = Control.MOUSE_FILTER_IGNORE
	add_child(_curtain_holder)

	_curtain_rect = TextureRect.new()
	_curtain_rect.name = "CurtainDropHD"
	_curtain_rect.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	_curtain_rect.expand_mode = TextureRect.EXPAND_IGNORE_SIZE
	_curtain_rect.stretch_mode = TextureRect.STRETCH_KEEP_ASPECT_COVERED
	_curtain_rect.texture_filter = CanvasItem.TEXTURE_FILTER_LINEAR_WITH_MIPMAPS
	_curtain_rect.mouse_filter = Control.MOUSE_FILTER_IGNORE

	var tex: Texture2D = load(CURTAIN_DROP_TEX_PATH) as Texture2D if ResourceLoader.exists(CURTAIN_DROP_TEX_PATH) else null
	if tex != null:
		_curtain_rect.texture = tex
	else:
		var fallback := ColorRect.new()
		fallback.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
		fallback.color = Color(0.075, 0.204, 0.510, 1.0)
		fallback.mouse_filter = Control.MOUSE_FILTER_IGNORE
		_curtain_holder.add_child(fallback)
	_curtain_holder.add_child(_curtain_rect)

	# 停駐作 UI 背景時疊加一層極淡深藍暗幕，保留絲絨與金飾細節同時確保前景文字與按鈕清晰易讀
	_scrim = ColorRect.new()
	_scrim.name = "CurtainUiScrim"
	_scrim.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	_scrim.color = Color(0.02, 0.05, 0.15, 0.0)
	_scrim.mouse_filter = Control.MOUSE_FILTER_IGNORE
	_curtain_holder.add_child(_scrim)

	# 幕布底緣柔和投影，放下與拉起時自然壓住舞台層次
	var grad := Gradient.new()
	grad.colors = PackedColorArray([Color(0.01, 0.025, 0.09, 0.52), Color(0.01, 0.025, 0.09, 0.0)])
	grad.offsets = PackedFloat32Array([0.0, 1.0])
	var grad_tex := GradientTexture2D.new()
	grad_tex.gradient = grad
	grad_tex.fill_from = Vector2(0.5, 0.0)
	grad_tex.fill_to = Vector2(0.5, 1.0)
	grad_tex.width = 4
	grad_tex.height = 32

	_bottom_shadow = TextureRect.new()
	_bottom_shadow.name = "CurtainBottomShadow"
	_bottom_shadow.texture = grad_tex
	_bottom_shadow.expand_mode = TextureRect.EXPAND_IGNORE_SIZE
	_bottom_shadow.stretch_mode = TextureRect.STRETCH_SCALE
	_bottom_shadow.mouse_filter = Control.MOUSE_FILTER_IGNORE
	_bottom_shadow.anchor_left = 0.0
	_bottom_shadow.anchor_right = 1.0
	_bottom_shadow.anchor_top = 1.0
	_bottom_shadow.anchor_bottom = 1.0
	_bottom_shadow.offset_left = 0.0
	_bottom_shadow.offset_right = 0.0
	_bottom_shadow.offset_top = 0.0
	_bottom_shadow.offset_bottom = SHADOW_HEIGHT
	_curtain_holder.add_child(_bottom_shadow)


func _viewport_height() -> float:
	var vp := get_viewport()
	if vp != null:
		return maxf(vp.get_visible_rect().size.y, 1.0)
	return 1080.0


func _hidden_y() -> float:
	return -(_viewport_height() + SHADOW_HEIGHT + 8.0)


func is_transitioning() -> bool:
	return _transitioning


func is_down() -> bool:
	return _state == State.HELD or _state == State.DROPPING


func set_scrim(enabled: bool, duration: float = 0.16) -> void:
	if _scrim == null:
		return
	var target_a := SCRIM_HOLD_ALPHA if enabled else 0.0
	_kill_scrim_tween()
	if duration <= 0.0 or DisplayServer.get_name() == "headless":
		_scrim.color.a = target_a
		return
	_scrim_tween = create_tween()
	_scrim_tween.tween_property(_scrim, "color:a", target_a, duration).set_ease(Tween.EASE_OUT)


## 由新載入的場景（例如 03_Play 的 Ready 狀態）呼叫：宣告維持落幕作為背景，不自動拉起。
func hold_down_immediate(with_scrim: bool = true) -> void:
	_hold_claimed = true
	if DisplayServer.get_name() == "headless":
		_state = State.HELD
		return
	if _transitioning:
		# _run_transition 會在場景載入完成後看到 _hold_claimed，直接留在 HELD 並淡入暗幕
		return
	_kill_tween()
	_kill_scrim_tween()
	_curtain_holder.position.y = 0.0
	_backdrop.color.a = 0.36
	_backdrop.mouse_filter = Control.MOUSE_FILTER_STOP
	_scrim.color.a = SCRIM_HOLD_ALPHA if with_scrim else 0.0
	visible = true
	_state = State.HELD


## 放下幕布並停駐在舞台前作為背景（可 await 等待落地）。若幕布已經落下，則直接維持不重複開合。
func drop_and_hold(duration: float = DROP_DURATION, with_scrim: bool = true) -> void:
	if DisplayServer.get_name() == "headless":
		_state = State.HELD
		return
	if _state == State.HELD:
		visible = true
		_curtain_holder.position.y = 0.0
		_backdrop.mouse_filter = Control.MOUSE_FILTER_STOP
		set_scrim(with_scrim, 0.14)
		return
	if _state == State.DROPPING and _tween != null and _tween.is_valid():
		await _tween.finished
		if is_instance_valid(self) and _state == State.HELD:
			set_scrim(with_scrim, 0.14)
		return

	_kill_tween()
	_kill_scrim_tween()
	if _state == State.UP:
		_curtain_holder.position.y = _hidden_y()
		_backdrop.color.a = 0.0
		_scrim.color.a = 0.0
	_backdrop.mouse_filter = Control.MOUSE_FILTER_STOP
	visible = true
	_state = State.DROPPING

	_play_whoosh(-5.0)
	var target_scrim := SCRIM_HOLD_ALPHA if with_scrim else 0.0
	_tween = create_tween()
	_tween.set_parallel(true)
	_tween.tween_property(_curtain_holder, "position:y", 0.0, duration).set_trans(Tween.TRANS_CUBIC).set_ease(Tween.EASE_OUT)
	_tween.tween_property(_backdrop, "color:a", 0.36, duration * 0.85).set_ease(Tween.EASE_OUT)
	_tween.tween_property(_scrim, "color:a", target_scrim, duration * 0.9).set_ease(Tween.EASE_OUT)
	await _tween.finished

	if is_instance_valid(self) and _state == State.DROPPING:
		_state = State.HELD


## 拉起幕布退場，露出背後舞台（可 await 等待完成）。
func lift(duration: float = LIFT_DURATION) -> void:
	if DisplayServer.get_name() == "headless":
		_state = State.UP
		visible = false
		return
	if _state == State.UP:
		return
	_hold_claimed = false
	_kill_tween()
	_kill_scrim_tween()
	_state = State.LIFTING
	_play_whoosh(-7.0)

	var lift_y := _hidden_y()
	_tween = create_tween()
	_tween.set_parallel(true)
	_tween.tween_property(_curtain_holder, "position:y", lift_y, duration).set_trans(Tween.TRANS_CUBIC).set_ease(Tween.EASE_IN)
	_tween.tween_property(_backdrop, "color:a", 0.0, duration * 0.75).set_ease(Tween.EASE_IN)
	_tween.tween_property(_scrim, "color:a", 0.0, duration * 0.55).set_ease(Tween.EASE_IN)
	await _tween.finished

	if is_instance_valid(self) and _state == State.LIFTING:
		visible = false
		_backdrop.mouse_filter = Control.MOUSE_FILTER_IGNORE
		_state = State.UP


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
	_hold_claimed = false
	_run_transition(scene_path)


func _run_transition(scene_path: String) -> void:
	var tree := get_tree()
	if tree == null:
		_transitioning = false
		return

	# 1. 若幕布尚未落下，先從頂部平滑放下；若已停駐（如暫停／結算），直接沿用不重複落幕
	if _state != State.HELD:
		await drop_and_hold(DROP_DURATION, false)
	else:
		set_scrim(false, 0.12)

	if not is_instance_valid(self) or get_tree() == null:
		_transitioning = false
		return

	# 2. 完整遮蔽期間切換場景
	tree.change_scene_to_file(scene_path)
	await tree.process_frame
	if HOLD_DURATION > 0.0:
		await tree.create_timer(HOLD_DURATION, true).timeout

	if not is_instance_valid(self) or get_tree() == null:
		_transitioning = false
		return

	# 3. 若新場景宣告停駐（如 03_Play 的準備畫面），保持落幕並淡入輕暗幕；否則俐落拉起
	if _hold_claimed:
		_state = State.HELD
		visible = true
		_curtain_holder.position.y = 0.0
		_backdrop.mouse_filter = Control.MOUSE_FILTER_STOP
		set_scrim(true, 0.18)
		_transitioning = false
		return

	await lift(LIFT_DURATION)
	_transitioning = false
