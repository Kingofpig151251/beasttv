extends RefCounted
## 統一 UI 動畫工具（彈跳、按掣回彈、淡入淡出）。
## 使用 preload("res://scenes/common/ui_anim.gd") 呼叫，全場共用標準手感與時長。

const Autoloads := preload("res://scenes/common/autoloads.gd")

# 標準彈跳檔位（輕彈 / 中彈 / 大彈 / 由小彈入）
const POP_LIGHT_SCALE := 1.12
const POP_LIGHT_DUR := 0.22
const POP_MEDIUM_SCALE := 1.25
const POP_MEDIUM_DUR := 0.24
const POP_STRONG_SCALE := 1.40
const POP_STRONG_DUR := 0.26
const POP_IN_SCALE := 0.30
const POP_IN_DUR := 0.42

# 標準淡入淡出時長
const FADE_DUR := 0.35


static func pop_spring(
	host: Node,
	target: Control,
	from_scale: float = POP_MEDIUM_SCALE,
	duration: float = POP_MEDIUM_DUR,
	prev_tween: Tween = null,
	from_rot_deg: float = 0.0
) -> Tween:
	Autoloads.kill_tween(prev_tween)
	if host == null or target == null or not host.is_inside_tree():
		return null
	target.pivot_offset = target.size * 0.5
	target.scale = Vector2(from_scale, from_scale)
	var rot_rad := deg_to_rad(from_rot_deg)
	if absf(rot_rad) > 0.001:
		target.rotation = rot_rad
	var tw := host.create_tween()
	tw.set_parallel(true)
	tw.tween_property(target, "scale", Vector2.ONE, duration).set_trans(Tween.TRANS_BACK).set_ease(Tween.EASE_OUT)
	if absf(rot_rad) > 0.001:
		tw.tween_property(target, "rotation", 0.0, duration + 0.04).set_trans(Tween.TRANS_BACK).set_ease(Tween.EASE_OUT)
	return tw


static func tap_bounce(btn: Control, prev_tween: Tween = null) -> Tween:
	Autoloads.kill_tween(prev_tween)
	if btn == null or not btn.is_inside_tree():
		return null
	btn.pivot_offset = btn.size * 0.5
	var tw := btn.create_tween()
	tw.tween_property(btn, "scale", Vector2(0.95, 0.95), 0.05).set_ease(Tween.EASE_OUT)
	tw.tween_property(btn, "scale", Vector2.ONE, 0.12).set_trans(Tween.TRANS_BACK).set_ease(Tween.EASE_OUT)
	return tw


static func fade(
	host: Node,
	target: CanvasItem,
	target_alpha: float,
	duration: float = FADE_DUR,
	prev_tween: Tween = null,
	use_color_alpha: bool = false
) -> Tween:
	Autoloads.kill_tween(prev_tween)
	if target == null:
		return null
	if duration <= 0.0 or host == null or not host.is_inside_tree():
		if use_color_alpha and target is ColorRect:
			var cr := target as ColorRect
			cr.color = Color(cr.color.r, cr.color.g, cr.color.b, target_alpha)
		else:
			target.modulate.a = target_alpha
		return null
	var prop := "color:a" if use_color_alpha else "modulate:a"
	var tw := host.create_tween()
	tw.tween_property(target, prop, target_alpha, duration).set_trans(Tween.TRANS_SINE).set_ease(Tween.EASE_OUT)
	return tw
