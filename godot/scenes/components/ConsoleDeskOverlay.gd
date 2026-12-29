extends Control
## 控台表面光影融合層（ConsoleDeskOverlay）。
## 以 1920x1080 歸一化座標精準貼合斜角控台底圖：
## 1) 在右側古銅金斜邊螢幕框內繪製真實梯形 OLED 玻璃底色、微弱掃描線與內凹暗角。
## 2) 在中區調音槽繪製微弱內陰影，讓無外盒推桿自然融入控台金屬板。

const DESIGN_W := 1920.0
const DESIGN_H := 1080.0

# 右側螢幕玻璃四頂點（1920x1080 像素座標，嚴格貼齊古銅金內框）
const SCREEN_TL := Vector2(1288.0, 664.0)
const SCREEN_TR := Vector2(1662.0, 664.0)
const SCREEN_BR := Vector2(1662.0, 976.0)
const SCREEN_BL := Vector2(1330.0, 976.0)


func _init() -> void:
	mouse_filter = Control.MOUSE_FILTER_IGNORE


func _p(px: Vector2) -> Vector2:
	return Vector2(px.x / DESIGN_W * size.x, px.y / DESIGN_H * size.y)


func _draw() -> void:
	if size.x < 64.0 or size.y < 36.0:
		return

	var tl := _p(SCREEN_TL)
	var tr := _p(SCREEN_TR)
	var br := _p(SCREEN_BR)
	var bl := _p(SCREEN_BL)

	# 1) 右側斜邊嵌入式數位螢幕底光（深青藍 OLED 螢幕面，完全貼合梯形金框）
	var screen_poly := PackedVector2Array([tl, tr, br, bl])
	draw_colored_polygon(screen_poly, Color(0.024, 0.065, 0.145, 0.86))

	# 2) 頂部與左側內凹陰影（營造螢幕深陷於古銅金邊框內的真實立體感）
	var top_sh_h := (bl.y - tl.y) * 0.09
	var top_sh := PackedVector2Array([
		tl,
		tr,
		Vector2(tr.x, tr.y + top_sh_h),
		tl.lerp(bl, 0.09),
	])
	draw_colored_polygon(top_sh, Color(0.0, 0.01, 0.04, 0.55))

	var left_sh := PackedVector2Array([
		tl,
		tl + Vector2((tr.x - tl.x) * 0.055, 0.0),
		bl + Vector2((br.x - bl.x) * 0.055, 0.0),
		bl,
	])
	draw_colored_polygon(left_sh, Color(0.0, 0.01, 0.04, 0.45))

	# 3) 柔和水平掃描線（只畫在梯形玻璃區域內）
	var scan_count := 26
	for i in range(1, scan_count):
		var t := float(i) / float(scan_count)
		var lx := lerpf(tl.x, bl.x, t) + 2.0
		var rx := tr.x - 2.0
		var ly := lerpf(tl.y, bl.y, t)
		draw_line(Vector2(lx, ly), Vector2(rx, ly), Color(0.32, 0.72, 0.96, 0.045), 1.0)

	# 4) 左上角微弱斜向玻璃反光
	var sheen := PackedVector2Array([
		tl.lerp(tr, 0.03),
		tl.lerp(tr, 0.46),
		tl.lerp(bl, 0.42),
		tl.lerp(bl, 0.04),
	])
	draw_colored_polygon(sheen, Color(0.55, 0.82, 1.0, 0.045))

	# 5) 螢幕玻璃內緣微弱青藍發光邊線
	var rim := PackedVector2Array([tl, tr, br, bl, tl])
	draw_polyline(rim, Color(0.28, 0.68, 0.92, 0.28), 1.5, true)
