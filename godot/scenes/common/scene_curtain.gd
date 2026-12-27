extends CanvasLayer
## 高清皇室鈷藍絲絨劇院直落幕布轉場（純粹放下拉起，無變形 Shader，原圖 1080p 高清輸出）。
## 關幕從頂部平滑垂降完全覆蓋舞台 → 切換場景 → 幕布俐落拉起退場，穩跑 60fps。

const CURTAIN_DROP_TEX_PATH := "res://assets/art/ui/curtain-drop-royal.webp"

const DROP_DURATION := 0.34
const HOLD_DURATION := 0.08
const LIFT_DURATION := 0.38
const SHADOW_HEIGHT := 38.0

var _backdrop: ColorRect = null
var _curtain_holder: Control = null
var _curtain_rect: TextureRect = null
var _bottom_shadow: TextureRect = null
var _tween: Tween = null
var _transitioning: bool = false


func _ready() -> void:
	name = "SceneCurtain"
	layer = 100
	process_mode = Node.PROCESS_MODE_ALWAYS
	_build_curtain_nodes()
	visible = false


func _exit_tree() -> void:
	_kill_tween()


func _kill_tween() -> void:
	if _tween != null and _tween.is_valid():
		_tween.kill()
	_tween = null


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

	var vh := _viewport_height()
	var hidden_y := -(vh + SHADOW_HEIGHT + 8.0)

	_curtain_holder.position.y = hidden_y
	_backdrop.color.a = 0.0
	_backdrop.mouse_filter = Control.MOUSE_FILTER_STOP
	visible = true

	_play_whoosh(-5.0)
	_kill_tween()

	# 1. 幕布從頂部平滑放下，完整遮蔽畫面
	_tween = create_tween()
	_tween.set_parallel(true)
	_tween.tween_property(_curtain_holder, "position:y", 0.0, DROP_DURATION).set_trans(Tween.TRANS_CUBIC).set_ease(Tween.EASE_OUT)
	_tween.tween_property(_backdrop, "color:a", 0.36, DROP_DURATION * 0.85).set_ease(Tween.EASE_OUT)
	await _tween.finished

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

	# 3. 幕布俐落拉起退場
	_play_whoosh(-7.0)
	_kill_tween()
	var lift_y := -(_viewport_height() + SHADOW_HEIGHT + 8.0)
	_tween = create_tween()
	_tween.set_parallel(true)
	_tween.tween_property(_curtain_holder, "position:y", lift_y, LIFT_DURATION).set_trans(Tween.TRANS_CUBIC).set_ease(Tween.EASE_IN)
	_tween.tween_property(_backdrop, "color:a", 0.0, LIFT_DURATION * 0.75).set_ease(Tween.EASE_IN)
	await _tween.finished

	if is_instance_valid(self):
		visible = false
		_backdrop.mouse_filter = Control.MOUSE_FILTER_IGNORE
	_transitioning = false
