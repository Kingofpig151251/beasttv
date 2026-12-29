extends ColorRect
## 透視四邊形 OLED 數位螢幕投影控制器（ConsoleOledProjection）。
## 將 SubViewport（平面清晰 UI）透過 exact 3x3 單應性逆矩陣（inverse homography）
## 投射至底圖右側傾斜玻璃面板，並把滑鼠 hover／click／scroll 逆透視轉送至 SubViewport，
## 確保每一個按鈕既平貼透視玻璃又可精準點擊。

@export var sub_viewport_path: NodePath

# 預設對應 backstage-control-royal.webp (1920x1080) 右側 OLED 玻璃內緣四角
var quad_corners_px: PackedVector2Array = PackedVector2Array([
	Vector2(1290.0, 662.0),  # TL
	Vector2(1674.0, 662.0),  # TR
	Vector2(1794.0, 964.0),  # BR
	Vector2(1338.0, 964.0),  # BL
])
var reference_size := Vector2(1920.0, 1080.0)

var _inv_h: Array[float] = [1.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0]
var _svp: SubViewport = null
var _pointer_inside: bool = false


func _ready() -> void:
	mouse_filter = Control.MOUSE_FILTER_PASS
	_resolve_viewport()
	_recompute_homography()
	resized.connect(_recompute_homography)


func setup_viewport(svp: SubViewport, corners_px: PackedVector2Array = PackedVector2Array()) -> void:
	_svp = svp
	if corners_px.size() == 4:
		quad_corners_px = corners_px
	_recompute_homography()


func _resolve_viewport() -> void:
	if _svp != null:
		return
	if not sub_viewport_path.is_empty():
		var n := get_node_or_null(sub_viewport_path)
		if n is SubViewport:
			_svp = n as SubViewport


func _recompute_homography() -> void:
	# Source quad in normalized [0,1]^2 of the OLED SubViewport
	var dst: Array[Vector2] = [
		Vector2(0.0, 0.0),
		Vector2(1.0, 0.0),
		Vector2(1.0, 1.0),
		Vector2(0.0, 1.0),
	]
	# Target quad in normalized [0,1]^2 of StageCanvas (1920x1080)
	var src: Array[Vector2] = []
	for p in quad_corners_px:
		src.append(Vector2(p.x / reference_size.x, p.y / reference_size.y))

	_inv_h = _solve_homography(src, dst)

	if material is ShaderMaterial:
		var sm := material as ShaderMaterial
		sm.set_shader_parameter("inv_h_row0", Vector3(_inv_h[0], _inv_h[1], _inv_h[2]))
		sm.set_shader_parameter("inv_h_row1", Vector3(_inv_h[3], _inv_h[4], _inv_h[5]))
		sm.set_shader_parameter("inv_h_row2", Vector3(_inv_h[6], _inv_h[7], _inv_h[8]))
		if _svp != null:
			sm.set_shader_parameter("screen_tex", _svp.get_texture())


func _solve_homography(src: Array[Vector2], dst: Array[Vector2]) -> Array[float]:
	# Solve 8x8 linear system A * h = b for homography mapping src -> dst (h[8] = 1)
	var a: Array = []
	var b: Array[float] = []
	for i in range(4):
		var sx := src[i].x
		var sy := src[i].y
		var dx := dst[i].x
		var dy := dst[i].y
		a.append([sx, sy, 1.0, 0.0, 0.0, 0.0, -dx * sx, -dx * sy])
		b.append(dx)
		a.append([0.0, 0.0, 0.0, sx, sy, 1.0, -dy * sx, -dy * sy])
		b.append(dy)

	# Gaussian elimination with partial pivoting
	for col in range(8):
		var pivot := col
		var max_val := absf(float(a[col][col]))
		for row in range(col + 1, 8):
			var v := absf(float(a[row][col]))
			if v > max_val:
				max_val = v
				pivot = row
		if max_val < 1e-12:
			return [1.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0]
		if pivot != col:
			var tmp_r = a[col]
			a[col] = a[pivot]
			a[pivot] = tmp_r
			var tmp_b := b[col]
			b[col] = b[pivot]
			b[pivot] = tmp_b

		var diag := float(a[col][col])
		for row in range(col + 1, 8):
			var factor := float(a[row][col]) / diag
			for k in range(col, 8):
				a[row][k] = float(a[row][k]) - factor * float(a[col][k])
			b[row] = b[row] - factor * b[col]

	var x: Array[float] = [0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 1.0]
	for row in range(7, -1, -1):
		var s := b[row]
		for k in range(row + 1, 8):
			s -= float(a[row][k]) * x[k]
		x[row] = s / float(a[row][row])
	return x


func map_local_to_screen_uv(local_pos: Vector2) -> Vector2:
	if size.x <= 1.0 or size.y <= 1.0:
		return Vector2(-1.0, -1.0)
	var u := local_pos.x / size.x
	var v := local_pos.y / size.y
	var denom := _inv_h[6] * u + _inv_h[7] * v + _inv_h[8]
	if absf(denom) < 1e-6:
		return Vector2(-1.0, -1.0)
	var sx := (_inv_h[0] * u + _inv_h[1] * v + _inv_h[2]) / denom
	var sy := (_inv_h[3] * u + _inv_h[4] * v + _inv_h[5]) / denom
	return Vector2(sx, sy)


func _is_inside_uv(uv: Vector2) -> bool:
	return uv.x >= 0.0 and uv.x <= 1.0 and uv.y >= 0.0 and uv.y <= 1.0


func _gui_input(event: InputEvent) -> void:
	if _svp == null:
		return
	if event is InputEventMouse:
		var me := event as InputEventMouse
		var uv := map_local_to_screen_uv(me.position)
		if _is_inside_uv(uv):
			_pointer_inside = true
			var fwd := event.duplicate() as InputEventMouse
			fwd.position = Vector2(uv.x * float(_svp.size.x), uv.y * float(_svp.size.y))
			fwd.global_position = fwd.position
			_svp.push_input(fwd)
			if event is InputEventMouseButton:
				accept_event()
		elif _pointer_inside and event is InputEventMouseMotion:
			_pointer_inside = false
			var out_ev := event.duplicate() as InputEventMouseMotion
			out_ev.position = Vector2(-10.0, -10.0)
			out_ev.global_position = out_ev.position
			_svp.push_input(out_ev)
