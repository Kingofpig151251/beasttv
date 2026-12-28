extends RefCounted
## 共用 Autoload 查詢、隊伍貼圖快取、幕布轉場與 Tween 清理工具。
## 使用 preload("res://scenes/common/autoloads.gd") 呼叫，不依賴全域 class_name 快取。

const SceneCurtainScript := preload("res://scenes/common/scene_curtain.gd")

static var _team_tex_cache: Dictionary = {}


static func get_node_safe(host: Node, autoload_name: String) -> Node:
	if host != null and host.is_inside_tree():
		var n := host.get_node_or_null("/root/" + autoload_name)
		if n != null:
			return n
	var ml := Engine.get_main_loop()
	if ml is SceneTree:
		return (ml as SceneTree).root.get_node_or_null(autoload_name)
	return null


static func game_state(host: Node) -> Node:
	return get_node_safe(host, "GameState")


static func audio(host: Node) -> Node:
	return get_node_safe(host, "AudioManager")


static func play_sfx(host: Node, sfx_name: String, volume_db: float = 0.0) -> void:
	var am := audio(host)
	if am == null or not am.has_method("play_sfx"):
		return
	if is_zero_approx(volume_db):
		am.call("play_sfx", sfx_name)
	else:
		am.call("play_sfx", sfx_name, volume_db)


static func focus_fx(host: Node) -> Node:
	return get_node_safe(host, "FocusFX")


static func load_team_tex(tid: String, pose: String = "portrait") -> Texture2D:
	if tid.is_empty():
		return null
	var key := "%s:%s" % [tid, pose]
	if _team_tex_cache.has(key):
		return _team_tex_cache[key] as Texture2D
	var path := (
		"res://assets/art/team/%s.webp" % tid
		if pose == "portrait" or pose.is_empty()
		else "res://assets/art/team/%s-%s.webp" % [tid, pose]
	)
	var tex: Texture2D = null
	if ResourceLoader.exists(path):
		tex = load(path) as Texture2D
	if tex != null:
		_team_tex_cache[key] = tex
	return tex


static func kill_tween(tw: Tween) -> Tween:
	if tw != null and tw.is_valid():
		tw.kill()
	return null


static func get_curtain(host: Node) -> Node:
	var tree: SceneTree = host.get_tree() if (host != null and host.is_inside_tree()) else (Engine.get_main_loop() as SceneTree)
	if tree == null:
		return null
	var curtain := tree.root.get_node_or_null("SceneCurtain")
	if curtain == null:
		curtain = SceneCurtainScript.new()
		tree.root.add_child(curtain)
	return curtain


static func change_scene(host: Node, scene_path: String) -> void:
	if scene_path.is_empty():
		return
	var tree: SceneTree = host.get_tree() if (host != null and host.is_inside_tree()) else (Engine.get_main_loop() as SceneTree)
	if tree == null:
		return
	if DisplayServer.get_name() == "headless":
		tree.change_scene_to_file(scene_path)
		return
	var curtain := get_curtain(host)
	if curtain != null:
		curtain.call("transition_to", scene_path)
