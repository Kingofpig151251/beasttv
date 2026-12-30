extends Control
## 向量 OLED 圖示繪製器（零點陣鋸齒，支援 "database" 題庫圓柱與 "keyboard" 鍵盤圖示）。

@export var icon_kind: String = "database"
@export var icon_color: Color = Color(1.0, 0.90, 0.56, 1.0)


func _init() -> void:
	mouse_filter = Control.MOUSE_FILTER_IGNORE


func _draw() -> void:
	var w := size.x
	var h := size.y
	if w < 16.0 or h < 16.0:
		return
	var cx := w * 0.5
	var cy := h * 0.5
	var s := minf(w, h)
	if icon_kind == "keyboard":
		_draw_keyboard(cx, cy, s)
	else:
		_draw_database(cx, cy, s)


func _draw_database(cx: float, cy: float, s: float) -> void:
	var rw := s * 0.36
	var rh := s * 0.115
	var body_h := s * 0.56
	var top_y := cy - body_h * 0.44
	var bot_y := cy + body_h * 0.44
	var stroke := maxf(2.6, s * 0.048)

	# Soft glow
	draw_circle(Vector2(cx, cy), s * 0.42, Color(icon_color.r, icon_color.g, icon_color.b, 0.10))

	# Cylinder side walls
	draw_line(Vector2(cx - rw, top_y), Vector2(cx - rw, bot_y), icon_color, stroke, true)
	draw_line(Vector2(cx + rw, top_y), Vector2(cx + rw, bot_y), icon_color, stroke, true)

	# Top full ellipse
	_draw_ellipse_arc(Vector2(cx, top_y), rw, rh, 0.0, TAU, icon_color, stroke)
	# Inner top highlight fill
	_draw_ellipse_fill(Vector2(cx, top_y), rw - stroke * 0.5, rh - stroke * 0.35, Color(icon_color.r, icon_color.g, icon_color.b, 0.16))

	# Two middle rings + bottom arc
	var y1 := lerpf(top_y, bot_y, 0.34)
	var y2 := lerpf(top_y, bot_y, 0.67)
	_draw_ellipse_arc(Vector2(cx, y1), rw, rh, 0.0, PI, icon_color, stroke)
	_draw_ellipse_arc(Vector2(cx, y2), rw, rh, 0.0, PI, icon_color, stroke)
	_draw_ellipse_arc(Vector2(cx, bot_y), rw, rh, 0.0, PI, icon_color, stroke)


func _draw_keyboard(cx: float, cy: float, s: float) -> void:
	var kw := s * 0.86
	var kh := s * 0.56
	var rect := Rect2(cx - kw * 0.5, cy - kh * 0.5, kw, kh)
	var stroke := maxf(2.6, s * 0.048)

	draw_circle(Vector2(cx, cy), s * 0.42, Color(icon_color.r, icon_color.g, icon_color.b, 0.10))

	var sb := StyleBoxFlat.new()
	sb.bg_color = Color(icon_color.r, icon_color.g, icon_color.b, 0.12)
	sb.border_color = icon_color
	sb.set_border_width_all(int(round(stroke)))
	sb.set_corner_radius_all(int(round(s * 0.10)))
	draw_style_box(sb, rect)

	# 3 rows of crisp keycaps
	var pad_x := kw * 0.11
	var pad_y := kh * 0.18
	var inner_w := kw - pad_x * 2.0
	var inner_h := kh - pad_y * 2.0
	var key_h := inner_h * 0.22
	var gap_y := (inner_h - key_h * 3.0) * 0.5

	# Row 1: 6 keys
	var cols1 := 6
	var gap_x := inner_w * 0.045
	var kw1 := (inner_w - gap_x * float(cols1 - 1)) / float(cols1)
	var y_r1 := rect.position.y + pad_y
	for i in range(cols1):
		var kx := rect.position.x + pad_x + float(i) * (kw1 + gap_x)
		draw_rect(Rect2(kx, y_r1, kw1, key_h), icon_color, true)

	# Row 2: 5 keys slightly inset
	var cols2 := 5
	var inset2 := kw1 * 0.35
	var rw2 := inner_w - inset2 * 2.0
	var kw2 := (rw2 - gap_x * float(cols2 - 1)) / float(cols2)
	var y_r2 := y_r1 + key_h + gap_y
	for i in range(cols2):
		var kx := rect.position.x + pad_x + inset2 + float(i) * (kw2 + gap_x)
		draw_rect(Rect2(kx, y_r2, kw2, key_h), icon_color, true)

	# Row 3: side key + spacebar + side key
	var y_r3 := y_r2 + key_h + gap_y
	var side_w := kw1 * 1.15
	var space_x := rect.position.x + pad_x + side_w + gap_x
	var space_w := inner_w - (side_w + gap_x) * 2.0
	draw_rect(Rect2(rect.position.x + pad_x, y_r3, side_w, key_h), icon_color, true)
	draw_rect(Rect2(space_x, y_r3, space_w, key_h), icon_color, true)
	draw_rect(Rect2(rect.end.x - pad_x - side_w, y_r3, side_w, key_h), icon_color, true)


func _draw_ellipse_arc(center: Vector2, rx: float, ry: float, a0: float, a1: float, col: Color, width: float) -> void:
	var segs := 28
	var pts := PackedVector2Array()
	for i in range(segs + 1):
		var a := lerpf(a0, a1, float(i) / float(segs))
		pts.append(center + Vector2(cos(a) * rx, sin(a) * ry))
	draw_polyline(pts, col, width, true)


func _draw_ellipse_fill(center: Vector2, rx: float, ry: float, col: Color) -> void:
	var segs := 28
	var pts := PackedVector2Array()
	for i in range(segs):
		var a := TAU * float(i) / float(segs)
		pts.append(center + Vector2(cos(a) * rx, sin(a) * ry))
	draw_colored_polygon(pts, col)
