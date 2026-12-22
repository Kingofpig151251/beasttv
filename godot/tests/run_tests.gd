extends SceneTree

# BeastTV Godot 4.8 — Headless Unit, Scene Focus, 6-Key Remote & Visual QA §8 Runner
# Run with:
#   godot --headless --path godot --script res://tests/run_tests.gd

var _passed: int = 0
var _failed: int = 0
var _failures: Array[String] = []


func _initialize() -> void:
	# Defer until the SceneTree root and autoloads are active; otherwise
	# instantiated scenes have no @onready vars and get_node("/root/...") fails.
	_run_all.call_deferred()


func _run_all() -> void:
	await process_frame
	print("============================================================")
	print("BeastTV Godot 4.8 — E2E / Unit / Scene / Visual QA Test Suite")
	print("============================================================")

	_run_unit_tests()
	_run_scene_and_visual_qa_tests()
	_test_local_persistence_and_web_overlay()
	_test_w203_qr_policy()
	_test_w203_button_nine_slice_fit()
	await _test_w206_icon_first_play()
	_test_w204_config_single_source()

	print("============================================================")
	print("SUMMARY: Passed = %d, Failed = %d" % [_passed, _failed])
	if _failed > 0:
		print("FAILURES:")
		for f in _failures:
			print("  - " + f)
		quit(1)
	else:
		print("ALL TESTS PASSED")
		quit(0)


func _assert_true(cond: bool, test_name: String, detail: String = "") -> void:
	if cond:
		_passed += 1
		print("[PASS] %s" % test_name)
	else:
		_failed += 1
		var msg := test_name if detail.is_empty() else "%s: %s" % [test_name, detail]
		_failures.append(msg)
		print("[FAIL] %s" % msg)


func _assert_eq(actual: Variant, expected: Variant, test_name: String) -> void:
	if actual == expected:
		_passed += 1
		print("[PASS] %s" % test_name)
	else:
		_failed += 1
		var msg := "%s: expected=%s actual=%s" % [test_name, str(expected), str(actual)]
		_failures.append(msg)
		print("[FAIL] %s" % msg)


func _color_matches(c1: Color, c2: Color, eps: float = 0.02) -> bool:
	return absf(c1.r - c2.r) <= eps and absf(c1.g - c2.g) <= eps and absf(c1.b - c2.b) <= eps


# ============================================================================
# TIER 2: UNIT TESTS (GameState, AudioManager, BackendSync, QrGenerator)
# ============================================================================

func _run_unit_tests() -> void:
	print("\n--- Tier 2: Unit Tests ---")
	_test_game_state()
	_test_audio_manager()
	_test_backend_sync()
	_test_qr_generator()
	_test_local_core_autoloads()


func _test_game_state() -> void:
	var gs: Node = root.get_node_or_null("GameState")
	_assert_true(gs != null, "GameState autoload exists")
	if gs == null:
		return

	# 1. 4 royal national default teams & unique card_texture StyleBoxes
	var teams: Array = gs.get("teams")
	_assert_eq(teams.size(), 4, "GameState has 4 default royal teams")

	var expected_ids := ["lion", "panda", "shiba", "bunny"]
	var actual_ids: Array[String] = []
	var seen_card_textures := {}
	for t in teams:
		if typeof(t) == TYPE_DICTIONARY:
			var tid := str(t.get("id", ""))
			actual_ids.append(tid)
			var card_path := str(t.get("card_texture", ""))
			_assert_true(
				not card_path.is_empty() and ResourceLoader.exists(card_path),
				"Team '%s' card_texture exists" % tid,
				card_path
			)
			if ResourceLoader.exists(card_path):
				var sb = load(card_path)
				_assert_true(sb is StyleBox, "Team '%s' card_texture loads as StyleBox" % tid)
				seen_card_textures[card_path] = true
	_assert_eq(seen_card_textures.size(), 4, "All 4 royal teams have distinct card_texture StyleBoxes")
	_assert_eq(actual_ids, expected_ids, "GameState default teams match 4 royal nations (lion, panda, shiba, bunny)")

	# 2. Active team count clamping (2..4)
	if gs.has_method("set_active_team_count"):
		gs.call("set_active_team_count", 1)
		_assert_eq(int(gs.get("active_team_count")), 2, "active_team_count clamps low (1 -> 2)")
		gs.call("set_active_team_count", 12)
		_assert_eq(int(gs.get("active_team_count")), 4, "active_team_count clamps high (12 -> 4)")
		gs.call("set_active_team_count", 4)
		_assert_eq(int(gs.get("active_team_count")), 4, "active_team_count accepts valid (4)")
	else:
		gs.set("active_team_count", 1)
		_assert_eq(int(gs.get("active_team_count")), 2, "active_team_count property clamps low (1 -> 2)")
		gs.set("active_team_count", 12)
		_assert_eq(int(gs.get("active_team_count")), 4, "active_team_count property clamps high (12 -> 4)")
		gs.set("active_team_count", 4)
		_assert_eq(int(gs.get("active_team_count")), 4, "active_team_count property accepts valid (4)")

	# 3. Fisher-Yates deck draw & reshuffle without immediate repeat
	var small_words := ["詞A", "詞B", "詞C", "詞D", "詞E"]
	gs.call("apply_config", {
		"rules": {"round_seconds": 90, "rounds_per_team": 2, "max_skips": 3, "foul_penalty": -1},
		"words": small_words
	})
	gs.call("start_new_game")
	gs.call("start_round")

	var first_pass: Array[String] = []
	var current_w := str(gs.get("current_word")) if gs.get("current_word") != null else ""
	if not current_w.is_empty():
		first_pass.append(current_w)
	while first_pass.size() < small_words.size():
		first_pass.append(str(gs.call("draw_next_word")))

	var unique_map := {}
	for w in first_pass:
		unique_map[w] = true
	_assert_eq(unique_map.size(), small_words.size(), "Deck draw yields all unique words before reshuffle")

	var last_before_reshuffle: String = first_pass[first_pass.size() - 1]
	var first_after_reshuffle: String = str(gs.call("draw_next_word"))
	_assert_true(
		first_after_reshuffle != last_before_reshuffle and not first_after_reshuffle.is_empty(),
		"Deck reshuffle avoids immediate repeat",
		"last=%s next=%s" % [last_before_reshuffle, first_after_reshuffle]
	)

	# 4. Scoring: Correct (+1), Foul (-1 when foul_penalty=-1, 0 when foul_penalty=0)
	gs.call("apply_config", {
		"rules": {"round_seconds": 90, "rounds_per_team": 2, "max_skips": 3, "foul_penalty": -1},
		"words": small_words
	})
	gs.call("start_new_game")
	gs.call("start_round")

	var active_idx: int = int(gs.get("current_team_index")) if gs.get("current_team_index") != null else 0
	var word_before_correct: String = str(gs.get("current_word")) if gs.get("current_word") != null else ""

	_assert_true(not bool(gs.call("can_undo")), "can_undo() is false at start of round")

	gs.call("judge_correct")
	teams = gs.get("teams")
	_assert_eq(int(teams[active_idx]["score"]), 1, "judge_correct increments score by +1")
	_assert_eq(int(teams[active_idx]["ok"]), 1, "judge_correct increments ok count by +1")

	# 5. Single-level Undo
	_assert_true(bool(gs.call("can_undo")), "can_undo() is true after judge_correct")
	var undo_ok: bool = bool(gs.call("undo_last"))
	_assert_true(undo_ok, "undo_last() returns true on first undo")
	teams = gs.get("teams")
	_assert_eq(int(teams[active_idx]["score"]), 0, "undo_last() restores score to 0")
	_assert_eq(int(teams[active_idx]["ok"]), 0, "undo_last() restores ok count to 0")
	if not word_before_correct.is_empty() and gs.get("current_word") != null:
		_assert_eq(str(gs.get("current_word")), word_before_correct, "undo_last() restores previous word")
	_assert_true(not bool(gs.call("can_undo")), "can_undo() is false after single undo")
	_assert_true(not bool(gs.call("undo_last")), "undo_last() returns false on second consecutive undo")

	# Foul with foul_penalty = -1
	gs.call("judge_foul")
	teams = gs.get("teams")
	_assert_eq(int(teams[active_idx]["score"]), -1, "judge_foul applies -1 when foul_penalty=-1")
	_assert_eq(int(teams[active_idx]["foul"]), 1, "judge_foul increments foul count")

	# Foul with foul_penalty = 0
	gs.call("apply_config", {
		"rules": {"round_seconds": 90, "rounds_per_team": 2, "max_skips": 3, "foul_penalty": 0},
		"words": small_words
	})
	gs.call("start_new_game")
	gs.call("start_round")
	gs.call("judge_foul")
	teams = gs.get("teams")
	_assert_eq(int(teams[active_idx]["score"]), 0, "judge_foul applies 0 when foul_penalty=0")
	_assert_eq(int(teams[active_idx]["foul"]), 1, "judge_foul still increments foul count when foul_penalty=0")

	# 6. Skip limits: 1..10, 0 (disabled), -1 (unlimited)
	gs.call("apply_config", {
		"rules": {"round_seconds": 90, "rounds_per_team": 2, "max_skips": 3, "foul_penalty": -1},
		"words": small_words
	})
	gs.call("start_new_game")
	gs.call("start_round")
	var s1 := bool(gs.call("judge_skip"))
	var s2 := bool(gs.call("judge_skip"))
	var s3 := bool(gs.call("judge_skip"))
	var s4 := bool(gs.call("judge_skip"))
	_assert_true(s1 and s2 and s3 and not s4, "judge_skip allows exactly 3 skips when max_skips=3")

	# Undo restores skip_left
	var undo_skip_ok := bool(gs.call("undo_last"))
	_assert_true(undo_skip_ok, "undo_last() works after judge_skip")
	var s3_again := bool(gs.call("judge_skip"))
	_assert_true(s3_again, "undo_last() restores skip_left so skip can be used again")

	# max_skips = 0 (disabled)
	gs.call("apply_config", {
		"rules": {"round_seconds": 90, "rounds_per_team": 2, "max_skips": 0, "foul_penalty": -1},
		"words": small_words
	})
	gs.call("start_new_game")
	gs.call("start_round")
	_assert_true(not bool(gs.call("judge_skip")), "judge_skip returns false when max_skips=0")

	# max_skips = -1 (unlimited)
	gs.call("apply_config", {
		"rules": {"round_seconds": 90, "rounds_per_team": 2, "max_skips": -1, "foul_penalty": -1},
		"words": small_words
	})
	gs.call("start_new_game")
	gs.call("start_round")
	var unlimited_ok := true
	for _i in range(15):
		if not bool(gs.call("judge_skip")):
			unlimited_ok = false
			break
	_assert_true(unlimited_ok, "judge_skip allows unlimited skips when max_skips=-1")

	# 7. Competition ranking with ties (1, 1, 3, 4)
	if gs.has_method("set_active_team_count"):
		gs.call("set_active_team_count", 4)
	else:
		gs.set("active_team_count", 4)
	gs.call("start_new_game")
	teams = gs.get("teams")
	teams[0]["score"] = 10
	teams[1]["score"] = 5
	teams[2]["score"] = 10
	teams[3]["score"] = 2
	var ranked: Array = gs.call("get_ranked_teams")
	_assert_eq(ranked.size(), 4, "get_ranked_teams returns active_team_count entries")
	if ranked.size() == 4:
		var scores_ordered := (
			int(ranked[0]["score"]) == 10
			and int(ranked[1]["score"]) == 10
			and int(ranked[2]["score"]) == 5
			and int(ranked[3]["score"]) == 2
		)
		_assert_true(scores_ordered, "get_ranked_teams sorts descending by score")
		var ranks_ok := (
			int(ranked[0].get("rank", -1)) == 1
			and int(ranked[1].get("rank", -1)) == 1
			and int(ranked[2].get("rank", -1)) == 3
			and int(ranked[3].get("rank", -1)) == 4
		)
		_assert_true(
			ranks_ok,
			"get_ranked_teams uses competition ranking (1, 1, 3, 4)",
			"got ranks=[%s, %s, %s, %s]" % [
				str(ranked[0].get("rank", -1)),
				str(ranked[1].get("rank", -1)),
				str(ranked[2].get("rank", -1)),
				str(ranked[3].get("rank", -1)),
			]
		)


func _test_audio_manager() -> void:
	var am: Node = root.get_node_or_null("AudioManager")
	_assert_true(am != null, "AudioManager autoload exists")
	if am == null:
		return

	am.call("set_bgm_enabled", false)
	_assert_eq(bool(am.get("bgm_enabled")), false, "AudioManager.set_bgm_enabled(false)")
	am.call("set_bgm_enabled", true)
	_assert_eq(bool(am.get("bgm_enabled")), true, "AudioManager.set_bgm_enabled(true)")

	am.call("set_sfx_enabled", false)
	_assert_eq(bool(am.get("sfx_enabled")), false, "AudioManager.set_sfx_enabled(false)")
	am.call("set_sfx_enabled", true)
	_assert_eq(bool(am.get("sfx_enabled")), true, "AudioManager.set_sfx_enabled(true)")

	am.call("play_sfx", "tap")
	am.call("start_drums")
	am.call("stop_drums")
	am.call("play_bgm", "champion")
	am.call("stop_bgm")
	_assert_true(true, "AudioManager headless playback methods execute without error")


func _test_backend_sync() -> void:
	var bs: Node = root.get_node_or_null("BackendSync")
	_assert_true(bs != null, "BackendSync autoload exists")
	if bs == null:
		return

	var words: PackedStringArray = bs.call("load_offline_seed")
	_assert_true(
		words.size() >= 300,
		"BackendSync.load_offline_seed() loads >= 300 words",
		"got %d words" % words.size()
	)


func _test_qr_generator() -> void:
	var qr: Node = root.get_node_or_null("QrGenerator")
	_assert_true(qr != null, "QrGenerator autoload exists")
	if qr == null:
		return

	var tex = qr.call("generate_texture", "http://192.168.1.88:8080", 280)
	_assert_true(tex is ImageTexture, "QrGenerator.generate_texture returns ImageTexture")
	if not (tex is ImageTexture):
		return

	var img: Image = (tex as ImageTexture).get_image()
	_assert_true(img != null, "QrGenerator ImageTexture has valid Image")
	if img == null:
		return

	_assert_true(
		img.get_width() >= 280 and img.get_height() >= 280,
		"QrGenerator image dimensions >= 280x280",
		"got %dx%d" % [img.get_width(), img.get_height()]
	)

	var corner: Color = img.get_pixel(0, 0)
	var has_white_bg := corner.r > 0.9 and corner.g > 0.9 and corner.b > 0.9
	var has_black_module := false
	for y in range(0, img.get_height(), 4):
		for x in range(0, img.get_width(), 4):
			var p: Color = img.get_pixel(x, y)
			# 新版 QR 生成器使用深靛藍 #0B1020（ECC M），非純黑
			if p.r < 0.2 and p.g < 0.2 and p.b < 0.3:
				has_black_module = true
				break
		if has_black_module:
			break

	_assert_true(has_white_bg, "QrGenerator image has white quiet-zone background", "corner=%s" % str(corner))
	_assert_true(has_black_module, "QrGenerator image contains dark QR modules")

	var matrix: Array = qr.call("encode_matrix", "http://192.168.1.88:8080/control")
	_assert_true(matrix.size() > 0, "QrGenerator.encode_matrix (ECC M, v1-10) returns non-empty matrix")
	var too_long: Array = qr.call("encode_matrix", "x".repeat(400))
	_assert_eq(too_long.size(), 0, "QrGenerator.encode_matrix returns empty array beyond Version 10")


func _test_local_core_autoloads() -> void:
	var cfg: Node = root.get_node_or_null("ConfigStore")
	_assert_true(cfg != null, "ConfigStore autoload exists")
	if cfg != null:
		var cfg_dict: Dictionary = cfg.call("to_dict")
		_assert_eq(cfg_dict.size(), 9, "ConfigStore has 9 settings fields")
		_assert_true(cfg_dict.has("rounds") and cfg_dict.has("team_names"), "ConfigStore exposes rounds and team_names")

	var bank: Node = root.get_node_or_null("BankLoader")
	_assert_true(bank != null, "BankLoader autoload exists")
	if bank != null:
		_assert_true(bool(bank.call("is_loaded")), "BankLoader loaded res://assets/data/question-bank-v2.json")
		_assert_eq((bank.call("items") as Array).size(), 320, "BankLoader items() = 320 questions")
		_assert_eq((bank.call("categories") as Array).size(), 8, "BankLoader categories() = 8 categories")

	var deck: Node = root.get_node_or_null("DeckManager")
	_assert_true(deck != null, "DeckManager autoload exists")
	if deck != null:
		_assert_true(deck.has_method("draw") and deck.has_method("mark_seen") and deck.has_method("reset_seen"),
			"DeckManager exposes draw/mark_seen/reset_seen")

	var control: Node = root.get_node_or_null("LocalControlServer")
	_assert_true(control != null, "LocalControlServer autoload exists")
	if control != null:
		var url := str(control.call("control_url"))
		_assert_true(url.begins_with("http://") and url.ends_with("/control"), "LocalControlServer.control_url() has /control form", url)
		_assert_true(not url.begins_with("http://127.") and not url.begins_with("http://169.254."),
			"LocalControlServer.control_url() avoids loopback/link-local when a LAN IPv4 exists")


# ============================================================================
# TIER 3: SCENE FOCUS, 6-KEY REMOTE & VISUAL QA §8
# ============================================================================

func _run_scene_and_visual_qa_tests() -> void:
	print("\n--- Tier 3: Scene Focus, 6-Key Remote & Visual QA §8 ---")

	# Visual QA #8 (part 1): 6-key InputMap
	for action in ["ui_up", "ui_down", "ui_left", "ui_right", "ui_accept", "ui_cancel"]:
		_assert_true(InputMap.has_action(action), "InputMap has 6-key action '%s'" % action)

	# Visual QA #7: All 4 royal national team sprites (team/*.webp) exist and load cleanly
	var team_ids := ["lion", "panda", "shiba", "bunny"]
	var poses := ["", "idle", "correct", "foul", "skip"]
	var missing_sprites: Array[String] = []
	for tid in team_ids:
		for pose in poses:
			var path := "res://assets/art/team/%s.webp" % tid if pose.is_empty() else "res://assets/art/team/%s-%s.webp" % [tid, pose]
			if not ResourceLoader.exists(path):
				missing_sprites.append(path)
			else:
				var res = load(path)
				if not (res is Texture2D):
					missing_sprites.append(path + " (not Texture2D)")
	_assert_true(
		missing_sprites.is_empty(),
		"Visual QA #7: All 20 royal team WebP sprites exist and load cleanly",
		"missing/invalid: %s" % str(missing_sprites)
	)

	# Prepare GameState for scene instantiation (4 active teams includes Chick)
	var gs: Node = root.get_node_or_null("GameState")
	if gs != null:
		if gs.has_method("set_active_team_count"):
			gs.call("set_active_team_count", 4)
		else:
			gs.set("active_team_count", 4)
		gs.call("start_new_game")

	var scene_specs := [
		{"path": "res://scenes/01_Home.tscn", "default_focus": "BtnStart"},
		{"path": "res://scenes/02_Setup.tscn", "default_focus": "BtnStartGame"},
		{"path": "res://scenes/03_Play.tscn", "default_focus": "BtnCorrect"},
		{"path": "res://scenes/04_Result.tscn", "default_focus": "BtnPlayAgain"},
		{"path": "res://scenes/05_SettingsBackend.tscn", "default_focus": "BtnResync"},
		{"path": "res://scenes/06_Pause.tscn", "default_focus": "BtnResume"},
	]

	for spec in scene_specs:
		_verify_scene(spec["path"], spec["default_focus"])


func _verify_scene(scene_path: String, expected_focus_name: String) -> void:
	var exists := ResourceLoader.exists(scene_path)
	_assert_true(exists, "Scene exists: %s" % scene_path)
	if not exists:
		return

	var packed: PackedScene = load(scene_path)
	_assert_true(packed != null, "Scene loads as PackedScene: %s" % scene_path)
	if packed == null:
		return

	var inst: Node = packed.instantiate()
	root.add_child(inst)

	# 1. Default focus target exists and is focusable
	var focus_node: Node = _find_node_by_name(inst, expected_focus_name)
	_assert_true(
		focus_node != null and focus_node is Control and (focus_node as Control).focus_mode == Control.FOCUS_ALL,
		"Scene %s has focusable default focus node '%s'" % [scene_path.get_file(), expected_focus_name]
	)

	# 2. Visual QA #1: TV Safe Area MarginContainer (96 / 96 / 54 / 54)
	var has_safe_margin := _has_tv_safe_margin_container(inst)
	_assert_true(
		has_safe_margin,
		"Visual QA #1: %s has TV safe-area MarginContainer (96/96/54/54)" % scene_path.get_file()
	)

	# 3. Visual QA #2: Zero forbidden strings ("OK", "LB", "RB", "返回鍵", virtual Back/Close buttons)
	var forbidden_hits := _find_forbidden_strings(inst, scene_path.ends_with("03_Play.tscn"))
	_assert_true(
		forbidden_hits.is_empty(),
		"Visual QA #2: %s has zero forbidden strings / virtual Back-Close buttons" % scene_path.get_file(),
		"found: %s" % str(forbidden_hits)
	)

	# Scene-specific checks
	if scene_path.ends_with("02_Setup.tscn"):
		_verify_setup_regressions(inst)
	elif scene_path.ends_with("03_Play.tscn"):
		_verify_play_stage(inst)
	elif scene_path.ends_with("05_SettingsBackend.tscn"):
		_verify_settings_web_close_orb(inst)

	root.remove_child(inst)
	inst.free()


func _verify_setup_icon_first(setup_root: Node, gs: Node) -> void:
	# W207: icon-first selection cues — team-colour ring/bar, gold SelectedRing + ✓ badge,
	# >=64px swap arrows, symbol-only hint row; no team-name or hint-sentence Labels.
	if gs == null:
		return
	var saved_teams: Array = (gs.get("teams") as Array).duplicate(true)
	var saved_count: int = int(gs.get("active_team_count"))
	if setup_root.has_method("_exit_picking_mode"):
		setup_root.call("_exit_picking_mode")
	gs.set("active_team_count", 4)
	setup_root.call("_refresh_all")

	# 1) Icon-only text: only the title, '?' medallions and '✓' badges are Labels.
	var allowed_labels := ["隊伍設定", "?", "✓"]
	var bad_labels: Array[String] = []
	for lbl in _collect_labels(setup_root):
		if not (lbl.text in allowed_labels):
			bad_labels.append("%s='%s'" % [lbl.name, lbl.text])
	_assert_true(
		bad_labels.is_empty(),
		"W207: 02_Setup has no team-name or hint-sentence Labels (icons only)",
		"unexpected Labels: %s" % str(bad_labels)
	)

	# 2) Active cards carry a team-coloured ring + colour bar (different per team).
	var row := _find_node_by_name(setup_root, "TeamCardsRow")
	var card0: Node = null
	var card1: Node = null
	if row != null and row.get_child_count() > 0:
		var slot0 := row.get_child(0)
		if slot0.get_child_count() > 0:
			card0 = slot0.get_child(0)
	if row != null and row.get_child_count() > 1:
		var slot1 := row.get_child(1)
		if slot1.get_child_count() > 0:
			card1 = slot1.get_child(0)
	var teams: Array = gs.get("teams")
	var ring0_ok := false
	var bar0_ok := false
	var ring1_ok := false
	if card0 != null and teams.size() > 0:
		var team0_color: Color = teams[0]["color"]
		var ring0 := _find_node_by_name(card0, "TeamColorRing") as Panel
		if ring0 != null and ring0.is_visible_in_tree() and ring0.get_theme_stylebox("panel") is StyleBoxFlat:
			var rsb := ring0.get_theme_stylebox("panel") as StyleBoxFlat
			ring0_ok = rsb.draw_center == false and rsb.border_width_top >= 4 and _color_matches(rsb.border_color, team0_color.lightened(0.14), 0.03)
		var bar0 := _find_node_by_name(card0, "TeamColorBar") as Panel
		if bar0 != null and bar0.is_visible_in_tree() and bar0.get_theme_stylebox("panel") is StyleBoxFlat:
			var bsb := bar0.get_theme_stylebox("panel") as StyleBoxFlat
			bar0_ok = bsb.corner_radius_top_left >= 6 and _color_matches(bsb.bg_color, team0_color.lightened(0.06), 0.03)
	if card1 != null and teams.size() > 1:
		var team0_c: Color = teams[0]["color"]
		var team1_color: Color = teams[1]["color"]
		var ring1 := _find_node_by_name(card1, "TeamColorRing") as Panel
		if ring1 != null and ring1.get_theme_stylebox("panel") is StyleBoxFlat:
			var rsb1 := ring1.get_theme_stylebox("panel") as StyleBoxFlat
			ring1_ok = (
				_color_matches(rsb1.border_color, team1_color.lightened(0.14), 0.03)
				and not _color_matches(rsb1.border_color, team0_c.lightened(0.14), 0.05)
			)
	_assert_true(
		ring0_ok and bar0_ok and ring1_ok,
		"W207: 02_Setup active cards show per-team colour ring and colour bar",
		"ring0=%s bar0=%s ring1=%s" % [str(ring0_ok), str(bar0_ok), str(ring1_ok)]
	)

	# 3) 2-team mode keeps the ? medallions and hides team-colour accents on empty seats.
	gs.set("active_team_count", 2)
	setup_root.call("_refresh_all")
	var empty_card := _find_node_by_name(setup_root, "TeamCard_Empty_2")
	var empty_ok := false
	if empty_card != null:
		var medallion := _find_node_by_name(empty_card, "EmptyMedallion") as Control
		var q_icon := _find_node_by_name(empty_card, "QuestionIcon") as Label
		var empty_ring := _find_node_by_name(empty_card, "TeamColorRing") as Control
		var empty_bar := _find_node_by_name(empty_card, "TeamColorBar") as Control
		empty_ok = (
			medallion != null and medallion.is_visible_in_tree()
			and q_icon != null and q_icon.text == "?"
			and empty_ring != null and not empty_ring.visible
			and empty_bar != null and not empty_bar.visible
		)
	_assert_true(
		empty_ok,
		"W207: 02_Setup empty seats keep the ? medallion without team-colour cues"
	)

	# 4) Selecting a team (picking mode): gold SelectedRing + ✓ badge + FocusFX overlay + ~1.06 scale,
	#    and both swap arrows are >= 64px hit targets with StyleBoxEmpty button styles.
	gs.set("active_team_count", 4)
	setup_root.call("_refresh_all")
	setup_root.call("_on_team_card_pressed", 1)
	var picked_card := _find_node_by_name(setup_root, "TeamCard_1")
	var picked_ok := false
	var arrows_ok := false
	var scale_ok := false
	if picked_card != null:
		var sel_ring := _find_node_by_name(picked_card, "SelectedRing") as Panel
		var badge := _find_node_by_name(picked_card, "CheckBadge") as Control
		var mark := _find_node_by_name(picked_card, "CheckMark") as Label
		var sel_gold := false
		if sel_ring != null and sel_ring.is_visible_in_tree() and sel_ring.get_theme_stylebox("panel") is StyleBoxFlat:
			var ssb := sel_ring.get_theme_stylebox("panel") as StyleBoxFlat
			sel_gold = (
				ssb.draw_center == false
				and ssb.border_width_top >= 5
				and ssb.border_color.r >= 0.9
				and ssb.border_color.g >= 0.8
				and ssb.border_color.b <= 0.8
			)
		picked_ok = (
			sel_gold
			and badge != null and badge.is_visible_in_tree()
			and mark != null and mark.text == "✓"
			and bool(picked_card.call("is_picking"))
		)
		var lbtn := _find_node_by_name(picked_card, "SwapLeftBtn") as Button
		var rbtn := _find_node_by_name(picked_card, "SwapRightBtn") as Button
		if lbtn != null and rbtn != null:
			var lw := lbtn.offset_right - lbtn.offset_left
			var rw := rbtn.offset_right - rbtn.offset_left
			var empty_styles := (
				lbtn.get_theme_stylebox("normal") is StyleBoxEmpty
				and lbtn.get_theme_stylebox("hover") is StyleBoxEmpty
				and lbtn.get_theme_stylebox("pressed") is StyleBoxEmpty
				and rbtn.get_theme_stylebox("normal") is StyleBoxEmpty
				and rbtn.get_theme_stylebox("hover") is StyleBoxEmpty
				and rbtn.get_theme_stylebox("pressed") is StyleBoxEmpty
			)
			var chips := (
				_find_node_by_name(lbtn, "ArrowChip") != null
				and _find_node_by_name(rbtn, "ArrowChip") != null
				and _find_node_by_name(lbtn, "ArrowLeft") is TextureRect
				and _find_node_by_name(rbtn, "ArrowRight") is TextureRect
			)
			arrows_ok = (
				lbtn.is_visible_in_tree() and rbtn.is_visible_in_tree()
				and lw >= 64.0 and rw >= 64.0
				and lbtn.custom_minimum_size.x >= 64.0 and rbtn.custom_minimum_size.x >= 64.0
				and empty_styles and chips
			)
		var const_map: Dictionary = (picked_card.get_script() as Script).get_script_constant_map()
		var content_scale := float(const_map.get("SELECTED_CONTENT_SCALE", 0.0))
		scale_ok = (
			picked_card.get_node_or_null("FocusRingOverlay") != null
			and picked_card.has_meta("_focus_fx_registered")
			and absf(content_scale * 1.032 - 1.06) <= 0.01
		)
	_assert_true(
		picked_ok,
		"W207: 02_Setup picking card shows obvious gold SelectedRing and ✓ badge"
	)
	_assert_true(
		arrows_ok,
		"W207: 02_Setup swap arrows have >=64px hit area, StyleBoxEmpty styles and icon chips"
	)
	_assert_true(
		scale_ok,
		"W207: 02_Setup picking card keeps FocusFX ring and ~1.06 combined scale"
	)

	# 5) Hint row: exactly three controller symbols (◀ ▶ + gold ✓), no text sentence.
	var hint_row := _find_node_by_name(setup_root, "HintRow")
	var hint_left := _find_node_by_name(setup_root, "HintLeft") as TextureRect
	var hint_right := _find_node_by_name(setup_root, "HintRight") as TextureRect
	var hint_confirm := _find_node_by_name(setup_root, "HintConfirm")
	var hint_check := _find_node_by_name(setup_root, "HintConfirmCheck") as Label
	var hint_ok := (
		hint_row != null and hint_row.get_child_count() == 3
		and hint_left != null and hint_left.texture != null
		and hint_right != null and hint_right.texture != null
		and hint_confirm != null and hint_check != null and hint_check.text == "✓"
		and hint_left.modulate.a >= 0.9
	)
	_assert_true(
		hint_ok,
		"W207: 02_Setup hint row uses three symbols only (◀ ▶ + gold ✓) and brightens while picking"
	)

	# Leave the scene and GameState as found.
	if setup_root.has_method("_exit_picking_mode"):
		setup_root.call("_exit_picking_mode")
	gs.set("teams", saved_teams)
	gs.set("active_team_count", saved_count)
	setup_root.call("_refresh_all")


func _verify_setup_regressions(setup_root: Node) -> void:
	# 1. Web glass orb back button is non-focusable & compliant with TV remote rules
	if setup_root.has_method("_add_web_back_button"):
		setup_root.call("_add_web_back_button")
		var back_btn := _find_node_by_name(setup_root, "BtnWebBack") as Control
		_assert_true(
			back_btn != null and back_btn.focus_mode == Control.FOCUS_NONE,
			"Regression: 02_Setup Web back orb exists with FOCUS_NONE"
		)
		_assert_true(
			_find_forbidden_strings(setup_root).is_empty(),
			"Regression: 02_Setup Web back orb passes forbidden string check"
		)

	# 2. Fixed 4-slot layout: 2-4 teams, empty ? slot adds team, remove button removes team, active card cycles bench FIFO
	var gs: Node = root.get_node_or_null("GameState")
	if gs == null or not setup_root.has_method("_on_team_card_pressed"):
		return
	var orig_teams: Array = (gs.get("teams") as Array).duplicate(true)
	var orig_count: int = int(gs.get("active_team_count"))

	# When 2 teams active, 4 fixed arcade pods are rendered (2 active + 2 empty ? shutters)
	# Clicking an empty ? shutter opens it (2 -> 3) in picking mode; stepping left (-1) drops shutter back (3 -> 2)
	gs.set("active_team_count", 2)
	setup_root.call("_refresh_all")
	var cards_row := _find_node_by_name(setup_root, "TeamCardsRow")
	_assert_eq(cards_row.get_child_count() if cards_row != null else 0, 4, "Regression: 02_Setup always renders 4 fixed team slots at 2 teams")
	setup_root.call("_on_team_card_pressed", 2)
	_assert_eq(int(gs.get("active_team_count")), 3, "Regression: 02_Setup pressing empty '?' slot adds a team (2 -> 3)")
	if setup_root.has_method("_step_slot_character"):
		setup_root.call("_step_slot_character", 2, -1)
		_assert_eq(int(gs.get("active_team_count")), 2, "Regression: 02_Setup stepping left on 3P drops shutter back to 2 teams")

	# When 3 teams active, stepping slot 1 forward (+1) swaps in benched teams[3] and pushes old slot 1 to bench tail
	gs.set("active_team_count", 3)
	setup_root.call("_refresh_all")
	var snap: Array[String] = []
	for t in (gs.get("teams") as Array):
		snap.append(str(t["id"]))
	setup_root.call("_on_team_card_pressed", 1)
	if setup_root.has_method("_step_slot_character"):
		setup_root.call("_step_slot_character", 1, 1)
	var after: Array = gs.get("teams")
	var cycle_ok := (
		str(after[0]["id"]) == snap[0]
		and str(after[1]["id"]) == snap[3]
		and str(after[2]["id"]) == snap[2]
		and str(after[3]["id"]) == snap[1]
	)
	_assert_true(
		cycle_ok,
		"Regression: 02_Setup card press cycles benched animal FIFO without shifting other active slots"
	)

	# Restore original GameState
	gs.set("teams", orig_teams)
	gs.set("active_team_count", orig_count)
	_verify_setup_icon_first(setup_root, gs)


func _verify_settings_web_close_orb(settings_root: Node) -> void:
	if settings_root.has_method("_add_web_close_button"):
		settings_root.call("_add_web_close_button")
		var close_btn := _find_node_by_name(settings_root, "BtnWebClose") as Control
		_assert_true(
			close_btn != null and close_btn.focus_mode == Control.FOCUS_NONE,
			"Regression: 05_SettingsBackend Web close orb exists with FOCUS_NONE"
		)
		_assert_true(
			_find_forbidden_strings(settings_root).is_empty(),
			"Regression: 05_SettingsBackend Web close orb passes forbidden string check"
		)


func _verify_play_stage(play_root: Node) -> void:
	# Regression: Web pause glass orb button
	if play_root.has_method("_add_web_pause_button"):
		play_root.call("_add_web_pause_button")
		var pause_btn := _find_node_by_name(play_root, "BtnWebPause") as Control
		_assert_true(
			pause_btn != null and pause_btn.focus_mode == Control.FOCUS_NONE,
			"Regression: 03_Play Web pause orb exists with FOCUS_NONE"
		)
		_assert_true(
			_find_forbidden_strings(play_root, true).is_empty(),
			"Regression: 03_Play Web pause orb passes forbidden string check"
		)

	# Visual QA #4: Play stage word card has zero category/difficulty/live-score labels
	# (W206: WordCard now also hosts the centered CountdownWatermark behind WordLabel.)
	var word_card: Node = _find_node_by_name(play_root, "WordCard")
	if word_card == null:
		word_card = _find_node_by_name(play_root, "PanelWordCard")
	_assert_true(word_card != null, "Visual QA #4: 03_Play has WordCard node")
	if word_card != null:
		var labels := _collect_labels(word_card)
		var forbidden_meta := false
		var word_label_count := 0
		var watermark_count := 0
		for l in labels:
			var t := l.text
			if t.contains("分類") or t.contains("難度") or t.contains("★") or t.contains("分"):
				forbidden_meta = true
			if l.name == "CountdownWatermark":
				watermark_count += 1
			else:
				word_label_count += 1
		_assert_true(
			word_label_count == 1 and watermark_count == 1 and not forbidden_meta,
			"Visual QA #4: WordCard has only word label + countdown watermark (no category/difficulty/live score)",
			"word_labels=%d watermarks=%d total=%d" % [word_label_count, watermark_count, labels.size()]
		)

	# Visual QA #5: 3-button dock order (BtnFoul, BtnCorrect largest, BtnSkip + SkipBadge)
	var btn_foul := _find_node_by_name(play_root, "BtnFoul") as Control
	var btn_correct := _find_node_by_name(play_root, "BtnCorrect") as Control
	var btn_skip := _find_node_by_name(play_root, "BtnSkip") as Control
	var skip_badge := _find_node_by_name(play_root, "SkipBadge")

	_assert_true(
		btn_foul != null and btn_correct != null and btn_skip != null and skip_badge != null,
		"Visual QA #5: 03_Play has BtnFoul, BtnCorrect, BtnSkip, and SkipBadge"
	)
	if btn_foul != null and btn_correct != null and btn_skip != null:
		var correct_largest := (
			btn_correct.custom_minimum_size.x >= btn_foul.custom_minimum_size.x
			and btn_correct.custom_minimum_size.x >= btn_skip.custom_minimum_size.x
		)
		_assert_true(
			correct_largest,
			"Visual QA #5: BtnCorrect is largest button in 3-button dock",
			"foul=%s correct=%s skip=%s" % [
				str(btn_foul.custom_minimum_size),
				str(btn_correct.custom_minimum_size),
				str(btn_skip.custom_minimum_size),
			]
		)

	# Visual QA #6: SkipBadge handles max_skips = 10 ("×10") and -1 ("∞")
	var gs: Node = root.get_node_or_null("GameState")
	if gs != null and skip_badge != null:
		gs.call("apply_config", {"rules": {"round_seconds": 90, "rounds_per_team": 2, "max_skips": 10, "foul_penalty": -1}})
		gs.call("start_new_game")
		gs.call("start_round")
		if play_root.has_method("_refresh_ui"):
			play_root.call("_refresh_ui")
		elif play_root.has_method("refresh_ui"):
			play_root.call("refresh_ui")
		var badge_text_10 := _extract_text(skip_badge)
		_assert_true(
			badge_text_10.contains("10"),
			"Visual QA #6: SkipBadge displays ×10 when max_skips=10",
			"got '%s'" % badge_text_10
		)

		gs.call("apply_config", {"rules": {"round_seconds": 90, "rounds_per_team": 2, "max_skips": -1, "foul_penalty": -1}})
		gs.call("start_new_game")
		gs.call("start_round")
		if play_root.has_method("_refresh_ui"):
			play_root.call("_refresh_ui")
		elif play_root.has_method("refresh_ui"):
			play_root.call("refresh_ui")
		var badge_text_inf := _extract_text(skip_badge)
		_assert_true(
			badge_text_inf.contains("∞"),
			"Visual QA #6: SkipBadge displays ∞ when max_skips=-1",
			"got '%s'" % badge_text_inf
		)


# ============================================================================
# HELPERS
# ============================================================================

func _find_node_by_name(node: Node, target_name: String) -> Node:
	if node.name == target_name:
		return node
	for child in node.get_children():
		var found := _find_node_by_name(child, target_name)
		if found != null:
			return found
	return null


func _has_tv_safe_margin_container(node: Node) -> bool:
	if node is MarginContainer:
		var mc := node as MarginContainer
		var ml := mc.get_theme_constant("margin_left")
		var mr := mc.get_theme_constant("margin_right")
		var mt := mc.get_theme_constant("margin_top")
		var mb := mc.get_theme_constant("margin_bottom")
		if ml == 96 and mr == 96 and mt == 54 and mb == 54:
			return true
	for child in node.get_children():
		if _has_tv_safe_margin_container(child):
			return true
	return false


func _find_forbidden_strings(node: Node, allow_ok_token: bool = false) -> Array[String]:
	var hits: Array[String] = []
	var forbidden_tokens := ["LB", "RB", "返回鍵"]
	if not allow_ok_token:
		forbidden_tokens.push_front("OK")
	var text := ""
	if node is Label:
		text = (node as Label).text
	elif node is Button:
		text = (node as Button).text
		var trimmed := text.strip_edges()
		if trimmed == "返回" or trimmed == "關閉" or trimmed == "Back" or trimmed == "Close":
			hits.append("%s(virtual button '%s')" % [node.name, trimmed])
	elif node is RichTextLabel:
		text = (node as RichTextLabel).text

	if not text.is_empty():
		for tok in forbidden_tokens:
			if text.contains(tok):
				hits.append("%s(contains '%s' in '%s')" % [node.name, tok, text])

	for child in node.get_children():
		hits.append_array(_find_forbidden_strings(child, allow_ok_token))
	return hits


func _find_text_controls_with_text(node: Node, substr: String) -> Array[Control]:
	var res: Array[Control] = []
	if node is Label and (node as Label).text.contains(substr):
		res.append(node as Control)
	elif node is Button and (node as Button).text.contains(substr):
		res.append(node as Control)
	for child in node.get_children():
		res.append_array(_find_text_controls_with_text(child, substr))
	return res


func _collect_labels(node: Node) -> Array[Label]:
	var res: Array[Label] = []
	if node is Label:
		res.append(node as Label)
	for child in node.get_children():
		res.append_array(_collect_labels(child))
	return res


func _extract_text(node: Node) -> String:
	if node is Label:
		return (node as Label).text
	if node is Button:
		return (node as Button).text
	for child in node.get_children():
		var t := _extract_text(child)
		if not t.is_empty():
			return t
	return ""


func _test_local_persistence_and_web_overlay() -> void:
	print("\n--- Local Persistence & WebInputOverlay Tests ---")

	var web_overlay := root.get_node_or_null("WebInputOverlay")
	_assert_true(web_overlay != null, "WebInputOverlay autoload exists")
	if web_overlay != null:
		var opened_single: bool = bool(web_overlay.call(
			"open_text_input", "測試", "abc", "", Callable()
		))
		_assert_eq(opened_single, false, "WebInputOverlay.open_text_input returns false on non-web")
		var opened_wb: bool = bool(web_overlay.call(
			"open_wordbank_editor", "題庫", PackedStringArray(["a"]), Callable(), Callable()
		))
		_assert_eq(opened_wb, false, "WebInputOverlay.open_wordbank_editor returns false on non-web")

	var gs := root.get_node_or_null("GameState")
	_assert_true(gs != null, "GameState autoload exists")
	if gs == null:
		return

	# Save original state
	var orig_rules: Dictionary = (gs.get("rules") as Dictionary).duplicate(true)
	var orig_words: PackedStringArray = gs.get("words")
	var orig_name_0: String = str((gs.get("teams") as Array)[0]["name"])

	# Test set_rule + clamping
	gs.call("set_rule", "round_seconds", 120)
	_assert_eq(int(gs.get("rules")["round_seconds"]), 120, "set_rule updates round_seconds")
	gs.call("set_rule", "rounds_per_team", 99)
	_assert_eq(int(gs.get("rules")["rounds_per_team"]), 10, "set_rule clamps rounds_per_team to 10")
	gs.call("set_rule", "max_skips", -5)
	_assert_eq(int(gs.get("rules")["max_skips"]), -1, "set_rule normalizes negative max_skips to -1")
	gs.call("set_rule", "foul_penalty", 0)
	_assert_eq(int(gs.get("rules")["foul_penalty"]), 0, "set_rule updates foul_penalty to 0")

	# Test set_words filtering blank lines
	var saved_count: int = int(gs.call("set_words", PackedStringArray([" 蘋果 ", "", "   ", "香蕉"])))
	_assert_eq(saved_count, 2, "set_words filters blank lines and trims")

	# Test set_team_name trims and ignores empty
	gs.call("set_team_name", 0, "  超級青蛙  ")
	_assert_eq(str((gs.get("teams") as Array)[0]["name"]), "超級青蛙", "set_team_name trims and updates name")
	gs.call("set_team_name", 0, "   ")
	_assert_eq(str((gs.get("teams") as Array)[0]["name"]), "超級青蛙", "set_team_name ignores empty string")

	# Verify persistence file reload
	gs.call("load_local_state")
	_assert_eq(int(gs.get("rules")["round_seconds"]), 120, "load_local_state restores round_seconds")
	_assert_eq((gs.get("words") as PackedStringArray).size(), 2, "load_local_state restores words")
	_assert_eq(str((gs.get("teams") as Array)[0]["name"]), "超級青蛙", "load_local_state restores team name")

	# Test restore_default_words
	var default_count: int = int(gs.call("restore_default_words"))
	_assert_true(default_count >= 100, "restore_default_words reloads offline seed", "count=%d" % default_count)

	# Restore original state & clean up test config file
	gs.set("rules", orig_rules)
	gs.set("words", orig_words)
	(gs.get("teams") as Array)[0]["name"] = orig_name_0
	var local_path: String = str(gs.get("LOCAL_STATE_PATH"))
	if FileAccess.file_exists(local_path):
		DirAccess.remove_absolute(ProjectSettings.globalize_path(local_path))


# ============================================================================
# W203: QR policy (Home has no QR; Settings shows QR only for wordbank editing on TV)
# ============================================================================

func _test_w203_qr_policy() -> void:
	print("\n--- W203 QR Policy Tests ---")

	# 1. Home: QR card removed; only a clean gear settings entry remains.
	var home_packed: PackedScene = load("res://scenes/01_Home.tscn")
	var home: Node = home_packed.instantiate() if home_packed != null else null
	_assert_true(home != null, "W203: 01_Home.tscn loads")
	if home != null:
		root.add_child(home)
		var qr_card := _find_node_by_name(home, "BtnQrCard")
		var qr_tex := _find_node_by_name(home, "QrTexture")
		var gear := _find_node_by_name(home, "BtnSettings") as Control
		_assert_true(qr_card == null and qr_tex == null, "W203: 01_Home has no QR card / QR texture nodes")
		_assert_true(gear != null and gear.is_visible_in_tree(), "W203: 01_Home keeps a visible gear settings entry")
		_assert_true(gear != null and gear.focus_mode == Control.FOCUS_ALL, "W203: 01_Home gear settings entry is focusable")
		root.remove_child(home)
		home.free()

	# 2. Settings (TV/native): QR only in the 題庫編輯 block, pointing at LocalControlServer.control_url(),
	#    and only while LocalControlServer is running.
	var control: Node = root.get_node_or_null("LocalControlServer")
	_assert_true(control != null, "W203: LocalControlServer autoload exists")
	var settings_packed: PackedScene = load("res://scenes/05_SettingsBackend.tscn")
	var overlay: Node = settings_packed.instantiate() if settings_packed != null else null
	_assert_true(overlay != null, "W203: 05_SettingsBackend.tscn loads")
	if control != null and overlay != null:
		if not bool(control.call("is_running")):
			control.call("start_server")
		root.add_child(overlay)
		var qr_frame := _find_node_by_name(overlay, "QrFrame") as Control
		var qr_texture_node := _find_node_by_name(overlay, "QrTexture") as TextureRect
		var url_label := _find_node_by_name(overlay, "UrlLabel") as Label
		var heading := _find_node_by_name(overlay, "WordbankHeading") as Label
		var edit_btn := _find_node_by_name(overlay, "BtnResync") as Button

		_assert_true(heading != null and heading.text.contains("題庫編輯"), "W203: 05_SettingsBackend has a 題庫編輯 block")
		_assert_true(
			qr_frame != null and qr_frame.is_visible_in_tree()
				and qr_texture_node != null and qr_texture_node.texture != null,
			"W203: native Settings shows QR inside 題庫編輯 block while LocalControlServer is running"
		)
		_assert_eq(
			url_label.text if url_label != null else "",
			str(control.call("control_url")),
			"W203: native QR URL points at LocalControlServer.control_url()"
		)
		_assert_true(
			edit_btn != null and edit_btn.text == "編輯題庫",
			"W203: Settings primary action opens the wordbank editor (編輯題庫)"
		)

		# Stop the local control server → QR + hint + URL must hide, texture cleared.
		control.call("stop_server")
		overlay.call("_refresh_wordbank_qr")
		_assert_true(
			qr_frame != null and not qr_frame.is_visible_in_tree(),
			"W203: native Settings hides QR when LocalControlServer is not running"
		)
		_assert_true(
			qr_texture_node != null and qr_texture_node.texture == null,
			"W203: native Settings clears QR texture when LocalControlServer is not running"
		)
		# Restart → QR returns.
		control.call("start_server")
		overlay.call("_refresh_wordbank_qr")
		_assert_true(
			qr_frame != null and qr_frame.is_visible_in_tree()
				and qr_texture_node != null and qr_texture_node.texture != null,
			"W203: native Settings restores QR after LocalControlServer restarts"
		)

		# Native 「編輯題庫」 opens the built-in text editor dialog (no QR needed).
		if edit_btn != null:
			edit_btn.emit_signal("pressed")
			_assert_true(
				bool(overlay.call("_has_open_dialog")),
				"W203: native 編輯題庫 opens the built-in wordbank editor dialog"
			)
			for child in overlay.get_children():
				if child is Window:
					child.queue_free()

		root.remove_child(overlay)
		overlay.free()


func _test_w203_button_nine_slice_fit() -> void:
	print("\n--- W203 Button 9-slice Fit Tests ---")
	# The unified kit uses 9-slice StyleBoxTextures; top+bottom margins must fit the
	# smallest button height used in scenes (104px) or the frame collapses with a seam.
	var sb_paths := [
		"res://theme/styleboxes/btn_gold.tres",
		"res://theme/styleboxes/btn_navy_glass.tres",
		"res://theme/styleboxes/btn_royal_blue.tres",
		"res://theme/styleboxes/btn_red.tres",
	]
	for p in sb_paths:
		var sb = load(p)
		var ok := false
		var detail := "missing"
		if sb is StyleBoxTexture:
			var st := sb as StyleBoxTexture
			if st.texture == null:
				detail = "texture=null"
			else:
				detail = "top+bottom=%.0f left+right=%.0f tex=%dx%d" % [
					st.texture_margin_top + st.texture_margin_bottom,
					st.texture_margin_left + st.texture_margin_right,
					int(st.texture.get_size().x),
					int(st.texture.get_size().y),
				]
				ok = (st.texture_margin_top + st.texture_margin_bottom) <= 104.0 \
					and (st.texture_margin_left + st.texture_margin_right) <= 340.0
		_assert_true(ok, "W203: %s 9-slice margins fit the 104px minimum button height" % p.get_file(), detail)


# ============================================================================
# W204: ConfigStore single source of truth (GameState + AudioManager sound_on)
# ============================================================================

func _test_w204_config_single_source() -> void:
	print("\n--- W204 ConfigStore Single-Source Tests ---")
	var gs: Node = root.get_node_or_null("GameState")
	var cfg: Node = root.get_node_or_null("ConfigStore")
	var am: Node = root.get_node_or_null("AudioManager")
	_assert_true(gs != null and cfg != null and am != null, "W204: GameState/ConfigStore/AudioManager autoloads exist")
	if gs == null or cfg == null or am == null:
		return

	# Snapshot so later runs / restored user state stay intact
	var orig_cfg: Dictionary = (cfg.call("to_dict") as Dictionary).duplicate(true)
	var orig_teams: Array = (gs.get("teams") as Array).duplicate(true)
	var orig_rules: Dictionary = (gs.get("rules") as Dictionary).duplicate(true)
	var orig_words: PackedStringArray = gs.get("words")
	var orig_bgm_pref: bool = bool(am.get("bgm_enabled"))
	var orig_sfx_pref: bool = bool(am.get("sfx_enabled"))

	# 1) ConfigStore -> GameState
	cfg.call("apply", {
		"turn_seconds": 120,
		"rounds": 3,
		"skip_limit": 5,
		"foul_penalty": 2,
		"team_count": 3,
		"team_names": ["甲隊", "乙隊", "丙隊", "丁隊"],
	})
	var r: Dictionary = gs.get("rules")
	_assert_eq(int(r.get("round_seconds", -1)), 120, "W204: ConfigStore turn_seconds syncs to rules.round_seconds")
	_assert_eq(int(r.get("rounds_per_team", -1)), 3, "W204: ConfigStore rounds syncs to rules.rounds_per_team")
	_assert_eq(int(r.get("max_skips", -1)), 5, "W204: ConfigStore skip_limit syncs to rules.max_skips")
	_assert_eq(int(r.get("foul_penalty", 0)), -2, "W204: ConfigStore foul_penalty 2 syncs to rules.foul_penalty -2")
	_assert_eq(int(gs.get("active_team_count")), 3, "W204: ConfigStore team_count syncs to active_team_count")
	var t0: Array = gs.get("teams")
	_assert_eq(str(t0[0].get("name", "")), "甲隊", "W204: ConfigStore team_names[0] syncs to teams[0]")
	_assert_eq(str(t0[2].get("name", "")), "丙隊", "W204: ConfigStore team_names[2] syncs to teams[2]")

	# 2) GameState setters -> ConfigStore (single persistence)
	gs.call("set_rule", "round_seconds", 60)
	gs.call("set_rule", "rounds_per_team", 4)
	gs.call("set_rule", "max_skips", 6)
	gs.call("set_rule", "foul_penalty", -1)
	_assert_eq(int(cfg.call("get_value", "turn_seconds", -1)), 60, "W204: set_rule round_seconds persists ConfigStore.turn_seconds")
	_assert_eq(int(cfg.call("get_value", "rounds", -1)), 4, "W204: set_rule rounds_per_team persists ConfigStore.rounds")
	_assert_eq(int(cfg.call("get_value", "skip_limit", -1)), 6, "W204: set_rule max_skips persists ConfigStore.skip_limit")
	_assert_eq(int(cfg.call("get_value", "foul_penalty", -1)), 1, "W204: set_rule foul_penalty -1 persists ConfigStore.foul_penalty 1")
	_assert_true(not FileAccess.file_exists("user://local_state.cfg"), "W204: set_rule no longer writes legacy local_state.cfg")
	gs.call("set_team_name", 0, "  新甲隊  ")
	_assert_eq(str((cfg.call("get_value", "team_names", []) as Array)[0]), "新甲隊", "W204: set_team_name persists ConfigStore.team_names")
	gs.call("set_active_team_count", 4)
	_assert_eq(int(cfg.call("get_value", "team_count", -1)), 4, "W204: set_active_team_count persists ConfigStore.team_count")

	# 3) External change mid-round (same path as phone POST /api/config -> ConfigStore.apply)
	gs.call("start_new_game")
	gs.call("start_round")
	gs.call("judge_correct")
	var before_word := str(gs.get("current_word"))
	var before_turn := int(gs.get("turn_index"))
	var before_round := int(gs.get("current_round"))
	var before_skip_left := int(gs.get("skip_left"))
	var before_team_index := int(gs.get("current_team_index"))
	var before_score := int((gs.get("teams") as Array)[before_team_index]["score"])
	var before_round_ok := int(gs.get("round_ok"))
	cfg.call("apply", {"turn_seconds": 30, "rounds": 5, "skip_limit": 9, "foul_penalty": 4})
	var r2: Dictionary = gs.get("rules")
	_assert_eq(int(r2.get("round_seconds", -1)), 30, "W204: mid-round ConfigStore change updates round_seconds")
	_assert_eq(int(r2.get("rounds_per_team", -1)), 5, "W204: mid-round ConfigStore change updates rounds_per_team")
	_assert_eq(int(r2.get("max_skips", -1)), 9, "W204: mid-round ConfigStore change updates max_skips")
	_assert_eq(int(r2.get("foul_penalty", 0)), -4, "W204: mid-round ConfigStore change updates foul_penalty")
	_assert_eq(str(gs.get("current_word")), before_word, "W204: mid-round sync keeps current_word")
	_assert_eq(int(gs.get("turn_index")), before_turn, "W204: mid-round sync keeps turn_index")
	_assert_eq(int(gs.get("current_round")), before_round, "W204: mid-round sync keeps current_round")
	_assert_eq(int(gs.get("current_team_index")), before_team_index, "W204: mid-round sync keeps current_team_index")
	_assert_eq(int(gs.get("skip_left")), before_skip_left, "W204: mid-round sync keeps skip_left")
	_assert_eq(int(gs.get("round_ok")), before_round_ok, "W204: mid-round sync keeps round_ok")
	_assert_eq(int((gs.get("teams") as Array)[before_team_index]["score"]), before_score, "W204: mid-round sync keeps team score")

	# 4) AudioManager <-> ConfigStore.sound_on master switch
	cfg.call("apply", {"sound_on": false})
	_assert_eq(bool(am.get("sound_on")), false, "W204: ConfigStore sound_on=false syncs AudioManager.sound_on")
	_assert_eq(bool(am.get("sfx_enabled")), false, "W204: sound_on=false mutes effective sfx_enabled")
	_assert_eq(bool(am.get("bgm_enabled")), false, "W204: sound_on=false mutes effective bgm_enabled")
	cfg.call("apply", {"sound_on": true})
	_assert_eq(bool(am.get("sound_on")), true, "W204: ConfigStore sound_on=true syncs AudioManager.sound_on")
	_assert_eq(bool(am.get("sfx_enabled")), true, "W204: sound_on=true restores effective sfx_enabled")
	_assert_eq(bool(am.get("bgm_enabled")), true, "W204: sound_on=true restores effective bgm_enabled")
	am.call("set_sound_on", false)
	_assert_eq(bool(cfg.call("get_value", "sound_on", true)), false, "W204: AudioManager.set_sound_on(false) persists ConfigStore.sound_on")
	am.call("set_sound_on", true)
	_assert_eq(bool(cfg.call("get_value", "sound_on", true)), true, "W204: AudioManager.set_sound_on(true) persists ConfigStore.sound_on")

	# Restore snapshot
	cfg.call("apply", orig_cfg)
	gs.set("teams", orig_teams)
	gs.set("rules", orig_rules)
	gs.set("words", orig_words)
	am.call("set_bgm_enabled", orig_bgm_pref)
	am.call("set_sfx_enabled", orig_sfx_pref)
	_assert_true(
		int((cfg.call("get_value", "team_count", -1))) == int(orig_cfg.get("team_count", -1)),
		"W204: ConfigStore snapshot restored"
	)


# ============================================================================
# W206: Icon-first Play (watermark countdown, team badge + round dots, dock plate/focus ring)
# ============================================================================

func _test_w206_icon_first_play() -> void:
	print("\n--- W206 Icon-First Play Tests ---")
	var gs: Node = root.get_node_or_null("GameState")
	_assert_true(gs != null, "W206: GameState autoload exists")
	if gs == null:
		return
	var packed: PackedScene = load("res://scenes/03_Play.tscn")
	var play: Node = packed.instantiate() if packed != null else null
	_assert_true(play != null, "W206: 03_Play.tscn loads")
	if play == null:
		return

	var orig_rules: Dictionary = (gs.get("rules") as Dictionary).duplicate(true)
	var orig_team_index: int = int(gs.get("current_team_index"))
	var orig_round: int = int(gs.get("current_round"))
	var orig_teams: Array = (gs.get("teams") as Array).duplicate(true)
	gs.set("active_team_count", 4)
	gs.call("apply_config", {"rules": {"round_seconds": 90, "rounds_per_team": 2, "max_skips": 3, "foul_penalty": -1}})
	gs.call("start_new_game")
	root.add_child(play)
	await process_frame
	await process_frame

	# 1) 舊文字回合標籤已移除；左上只有隊伍頭像徽章 + 回合圓點。
	var top_left: Node = _find_node_by_name(play, "TopLeft")
	_assert_true(_find_node_by_name(play, "RoundLabel") == null, "W206: old text RoundLabel is removed")
	_assert_true(
		top_left != null and _collect_labels(top_left).is_empty(),
		"W206: TopLeft has no text label (avatar badge + round dots only)"
	)
	var badge := _find_node_by_name(play, "TeamBadge") as PanelContainer
	var avatar := _find_node_by_name(play, "TeamAvatar") as TextureRect
	var dots := _find_node_by_name(play, "RoundDots") as HBoxContainer
	_assert_true(
		badge != null and avatar != null and avatar.texture != null,
		"W206: current team avatar badge is present with a headshot texture"
	)
	_assert_true(
		avatar != null and avatar.texture != null and avatar.texture.resource_path.ends_with("/lion.webp"),
		"W206: team avatar reuses existing team sprite asset",
		avatar.texture.resource_path if avatar != null and avatar.texture != null else "null"
	)
	_assert_true(dots != null and dots.get_child_count() == 2, "W206: RoundDots renders total_rounds (2) icon dots")

	# 隊伍色：徽章外圈與 ScorePill 邊框／底色／光暈（獅子紅）。
	var lion_color := Color("#DC2626")
	if badge != null:
		var badge_sb := badge.get_theme_stylebox("panel")
		_assert_true(
			badge_sb is StyleBoxFlat and _color_matches((badge_sb as StyleBoxFlat).bg_color, lion_color, 0.03),
			"W206: TeamBadge ring uses current team colour (lion crimson)"
		)
	var pill := _find_node_by_name(play, "ScorePill") as PanelContainer
	var pill_sb = pill.get_theme_stylebox("panel") if pill != null else null
	if pill_sb is StyleBoxFlat:
		var psb := pill_sb as StyleBoxFlat
		_assert_true(
			absf(psb.shadow_color.r - lion_color.r) < 0.05 and absf(psb.shadow_color.g - lion_color.g) < 0.05,
			"W206: ScorePill glow carries current team colour",
			"shadow=%s" % str(psb.shadow_color)
		)
		_assert_true(
			psb.border_color.r > psb.border_color.b + 0.15,
			"W206: ScorePill border carries current team colour",
			"border=%s" % str(psb.border_color)
		)
	else:
		_assert_true(false, "W206: ScorePill uses a StyleBoxFlat")

	# 回合圓點：第 1 回合時第 1 點較大（當前），第 2 回合時移到第 2 點。
	if dots != null and dots.get_child_count() == 2:
		var d0 := dots.get_child(0) as Panel
		var d1 := dots.get_child(1) as Panel
		_assert_true(
			d0 != null and d1 != null and d0.custom_minimum_size.x > d1.custom_minimum_size.x,
			"W206: round 1 emphasises the first round dot"
		)
		gs.set("current_round", 2)
		play.call("_refresh_ui")
		_assert_true(
			(dots.get_child(0) as Panel).custom_minimum_size.x < (dots.get_child(1) as Panel).custom_minimum_size.x,
			"W206: round 2 moves the emphasised dot to the second position"
		)
		gs.set("current_round", 1)
		play.call("_refresh_ui")

	# 換隊時徽章外圈與頭像跟著換（熊貓翡翠綠）。
	gs.set("current_team_index", 1)
	play.call("_refresh_ui")
	if badge != null:
		var badge_sb2 := badge.get_theme_stylebox("panel")
		_assert_true(
			badge_sb2 is StyleBoxFlat and _color_matches((badge_sb2 as StyleBoxFlat).bg_color, Color("#10B981"), 0.03),
			"W206: TeamBadge ring follows the current team when the turn changes (panda jade)"
		)
	_assert_true(
		avatar != null and avatar.texture != null and avatar.texture.resource_path.ends_with("/panda.webp"),
		"W206: team avatar switches with the current team"
	)
	gs.set("current_team_index", 0)
	play.call("_refresh_ui")

	# 2) 倒數浮水印在 WordCard 內、WordLabel 之後繪製（即在其底下）。
	var watermark := _find_node_by_name(play, "CountdownWatermark") as Label
	var word_card := _find_node_by_name(play, "WordCard") as PanelContainer
	var word_label := _find_node_by_name(play, "WordLabel") as Label
	_assert_true(_find_node_by_name(play, "CountdownBackdrop") == null, "W206: old offset CountdownBackdrop node is removed")
	_assert_true(
		watermark != null and word_card != null and word_card.is_ancestor_of(watermark),
		"W206: CountdownWatermark lives inside WordCard"
	)
	_assert_true(
		watermark != null and word_label != null and watermark.get_parent().get_index() < word_label.get_index(),
		"W206: watermark layer is drawn behind WordLabel"
	)
	if watermark != null:
		play.call("_show_urgent_number", 3)
		_assert_true(watermark.visible and watermark.text == "3", "W206: _show_urgent_number shows 3/2/1 in the watermark")
		_assert_true(
			absf(watermark.modulate.a - 0.12) < 0.02,
			"W206: watermark uses ~12% alpha",
			"alpha=%.3f" % watermark.modulate.a
		)
		var wls := watermark.label_settings
		_assert_true(
			wls != null and wls.font_size >= 380 and wls.font_size <= 440,
			"W206: watermark font size is ~420px",
			"size=%s" % (str(wls.font_size) if wls != null else "null")
		)
		_assert_true(
			wls != null and wls.font_color.r > 0.8 and wls.font_color.g < 0.3,
			"W206: watermark is red"
		)
		play.call("_hide_urgent_number")
		_assert_true(not watermark.visible, "W206: _hide_urgent_number hides the watermark")

	# 紅框：最後 3 秒約 10–13px、紅色；10 秒時已加粗並開始由金轉紅。
	play.call("_apply_urgent_frame", 3)
	var ws := word_card.get_theme_stylebox("panel") as StyleBoxFlat if word_card != null else null
	if ws != null:
		_assert_true(
			ws.border_width_left >= 10 and ws.border_width_left <= 13
				and ws.border_width_top >= 10 and ws.border_width_right >= 10
				and ws.border_width_bottom >= 12 and ws.border_width_bottom <= 15,
			"W206: last-3s red frame is ~10-12px thick",
			"%d/%d/%d/%d" % [ws.border_width_left, ws.border_width_top, ws.border_width_right, ws.border_width_bottom]
		)
		_assert_true(ws.border_color.r > ws.border_color.g + 0.4, "W206: last-3s frame colour is red", str(ws.border_color))
		play.call("_apply_urgent_frame", 10)
		_assert_true(
			ws.border_width_left >= 9 and ws.border_width_left <= 12 and ws.border_color.r > ws.border_color.g + 0.3,
			"W206: frame is already thickened and turning red at 10s",
			"w=%d color=%s" % [ws.border_width_left, str(ws.border_color)]
		)
	else:
		_assert_true(false, "W206: WordCard has an overridden StyleBoxFlat panel")
	play.call("_reset_urgent_state", true)

	# TimerRing：<=10 秒字級 72–80、數字與環轉紅；>10 秒還原。
	var ring := _find_node_by_name(play, "TimerRing")
	if ring != null:
		ring.call("reset", 90.0)
		ring.call("set_time", 3.0)
		var tls := (ring.get_node("TimerLabel") as Label).label_settings
		var tprog := ring.get_node("TimerProgress") as TextureProgressBar
		_assert_true(bool(ring.call("is_urgent")), "W206: TimerRing enters urgent mode at <=10s")
		var dfs := int(ring.call("get_digit_font_size"))
		_assert_true(dfs >= 72 and dfs <= 80, "W206: urgent TimerRing digit is ~72-80px", str(dfs))
		_assert_true(
			tls != null and tls.font_color.r > tls.font_color.g + 0.4,
			"W206: urgent TimerRing digit turns red",
			str(tls.font_color) if tls != null else "null"
		)
		_assert_true(
			tprog != null and tprog.tint_progress.r > tprog.tint_progress.g,
			"W206: urgent TimerRing progress ring turns red",
			str(tprog.tint_progress) if tprog != null else "null"
		)
		ring.call("set_time", 30.0)
		_assert_true(
			not bool(ring.call("is_urgent")) and int(ring.call("get_digit_font_size")) < 60,
			"W206: TimerRing restores normal size/colour above 10s"
		)

	# 3) 底部深藍玻璃底板 + 焦點金環；Gemini 圓鈕原圖保留。
	var dock_plate := _find_node_by_name(play, "DockPlate") as Panel
	var focus_ring := _find_node_by_name(play, "FocusRing") as Panel
	var dock := _find_node_by_name(play, "BottomActionDock") as Control
	_assert_true(
		dock_plate != null and dock_plate.get_theme_stylebox("panel") is StyleBoxFlat,
		"W206: dock plate behind the three round buttons exists"
	)
	if dock_plate != null and dock_plate.get_theme_stylebox("panel") is StyleBoxFlat:
		var dsb := dock_plate.get_theme_stylebox("panel") as StyleBoxFlat
		_assert_true(
			dsb.bg_color.a >= 0.45 and dsb.bg_color.a <= 0.6 and dsb.bg_color.b > dsb.bg_color.r,
			"W206: dock plate is ~50% transparent deep blue glass",
			"bg=%s" % str(dsb.bg_color)
		)
		_assert_true(dsb.corner_radius_top_left >= 24, "W206: dock plate has rounded corners")
	_assert_true(
		dock_plate != null and dock != null and dock_plate.get_index() < dock.get_index(),
		"W206: dock plate is drawn behind the Gemini round buttons"
	)
	_assert_true(
		focus_ring != null and dock != null and focus_ring.get_index() < dock.get_index(),
		"W206: FocusRing is drawn behind the dock buttons"
	)
	var icon_correct := _find_node_by_name(play, "IconCorrect") as TextureRect
	var icon_foul := _find_node_by_name(play, "IconFoul") as TextureRect
	var icon_skip := _find_node_by_name(play, "IconSkip") as TextureRect
	_assert_true(
		icon_correct != null and icon_correct.texture != null and icon_correct.texture.resource_path.ends_with("btn-play-correct.png"),
		"W206: Gemini ✓ round button art is preserved"
	)
	_assert_true(
		icon_foul != null and icon_foul.texture != null and icon_foul.texture.resource_path.ends_with("btn-play-foul.png"),
		"W206: Gemini ✕ round button art is preserved"
	)
	_assert_true(
		icon_skip != null and icon_skip.texture != null and icon_skip.texture.resource_path.ends_with("btn-play-skip.png"),
		"W206: Gemini ⏩ round button art is preserved"
	)

	# 焦點金環：focus 進入時包住該按鈕，離開時隱藏。
	var btn_correct := _find_node_by_name(play, "BtnCorrect") as Control
	if focus_ring != null and btn_correct != null:
		play.call("_on_action_focus_entered", btn_correct)
		_assert_true(focus_ring.visible, "W206: focused action button shows the gold FocusRing")
		_assert_true(
			focus_ring.get_global_rect().encloses(btn_correct.get_global_rect()),
			"W206: FocusRing encloses the focused Gemini button"
		)
		play.call("_on_action_focus_exited", btn_correct)
		_assert_true(not focus_ring.visible, "W206: FocusRing hides when focus leaves the action button")

	# 真實流程：進入 PLAYING 會把焦點放到 ✓，焦點環應出現。
	play.call("_enter_playing")
	await process_frame
	if focus_ring != null and btn_correct != null:
		_assert_true(focus_ring.visible, "W206: entering PLAYING focuses ✓ and shows the gold focus ring")
	if watermark != null:
		_assert_true(not watermark.visible, "W206: watermark stays hidden outside the last 3 seconds")

	root.remove_child(play)
	play.free()
	gs.set("teams", orig_teams)
	gs.set("rules", orig_rules)
	gs.set("current_team_index", orig_team_index)
	gs.set("current_round", orig_round)
