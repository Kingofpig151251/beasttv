extends Node

# Pure GDScript QR Code Encoder (Versions 1-4, Byte Mode, ECC Level L)
# Generates crisp white-background, black-module ImageTexture with 4-module quiet zone.

# Version specs for ECC Level L (single block for V1-V4):
# version -> { size, data_codewords, ecc_codewords, alignment }
const VERSION_SPECS := {
	1: {"size": 21, "data_cw": 19, "ecc_cw": 7, "align": []},
	2: {"size": 25, "data_cw": 34, "ecc_cw": 10, "align": [6, 18]},
	3: {"size": 29, "data_cw": 55, "ecc_cw": 15, "align": [6, 22]},
	4: {"size": 33, "data_cw": 80, "ecc_cw": 20, "align": [6, 26]},
}

var _gf_exp: PackedInt32Array = PackedInt32Array()
var _gf_log: PackedInt32Array = PackedInt32Array()


func _ready() -> void:
	_init_gf256()


func _init_gf256() -> void:
	if _gf_exp.size() == 512:
		return
	_gf_exp.resize(512)
	_gf_log.resize(256)
	var x: int = 1
	for i in range(255):
		_gf_exp[i] = x
		_gf_log[x] = i
		x <<= 1
		if (x & 0x100) != 0:
			x ^= 0x11D
	for i in range(255, 512):
		_gf_exp[i] = _gf_exp[i - 255]


func _gf_mul(a: int, b: int) -> int:
	if a == 0 or b == 0:
		return 0
	return _gf_exp[_gf_log[a] + _gf_log[b]]


func _rs_generator_poly(degree: int) -> PackedInt32Array:
	var poly := PackedInt32Array([1])
	for i in range(degree):
		var next_poly := PackedInt32Array()
		next_poly.resize(poly.size() + 1)
		next_poly.fill(0)
		var factor := _gf_exp[i]
		for j in range(poly.size()):
			next_poly[j] ^= poly[j]
			next_poly[j + 1] ^= _gf_mul(poly[j], factor)
		poly = next_poly
	return poly


func _rs_encode(data: PackedInt32Array, ecc_len: int) -> PackedInt32Array:
	var gen := _rs_generator_poly(ecc_len)
	var rem := PackedInt32Array()
	rem.resize(ecc_len)
	rem.fill(0)
	for byte_val in data:
		var factor := byte_val ^ rem[0]
		for i in range(ecc_len - 1):
			rem[i] = rem[i + 1]
		rem[ecc_len - 1] = 0
		if factor != 0:
			for i in range(ecc_len):
				rem[i] ^= _gf_mul(gen[i + 1], factor)
	return rem


func _select_version(byte_len: int) -> int:
	# Byte mode overhead: 4-bit mode + 8-bit count = 12 bits -> 2 bytes
	for v in [1, 2, 3, 4]:
		var cap: int = int(VERSION_SPECS[v]["data_cw"]) - 2
		if byte_len <= cap:
			return v
	return 4


func _encode_data(bytes: PackedByteArray, version: int) -> PackedInt32Array:
	var data_cw: int = int(VERSION_SPECS[version]["data_cw"])
	var max_bytes := data_cw - 2
	var payload := bytes.slice(0, mini(bytes.size(), max_bytes))

	var bits: Array[int] = []
	# Mode indicator: Byte mode = 0100
	bits.append_array([0, 1, 0, 0])
	# Character count (8 bits for V1-V9)
	for i in range(7, -1, -1):
		bits.append((payload.size() >> i) & 1)
	# Payload bytes
	for b in payload:
		for i in range(7, -1, -1):
			bits.append((int(b) >> i) & 1)
	# Terminator (up to 4 zero bits)
	var max_bits := data_cw * 8
	for _i in range(mini(4, max_bits - bits.size())):
		bits.append(0)
	# Pad to byte boundary
	while bits.size() % 8 != 0:
		bits.append(0)

	var codewords := PackedInt32Array()
	for i in range(0, bits.size(), 8):
		var val: int = 0
		for j in range(8):
			val = (val << 1) | bits[i + j]
		codewords.append(val)

	var pad_bytes := [0xEC, 0x11]
	var pad_idx := 0
	while codewords.size() < data_cw:
		codewords.append(pad_bytes[pad_idx % 2])
		pad_idx += 1

	return codewords


func _set_function_module(modules: Array, is_func: Array, x: int, y: int, dark: bool) -> void:
	modules[y][x] = 1 if dark else 0
	is_func[y][x] = true


func _draw_finder_pattern(modules: Array, is_func: Array, cx: int, cy: int, size: int) -> void:
	for dy in range(-4, 5):
		for dx in range(-4, 5):
			var xx := cx + dx
			var yy := cy + dy
			if xx < 0 or xx >= size or yy < 0 or yy >= size:
				continue
			var dist := maxi(absi(dx), absi(dy))
			var dark := (dist != 2 and dist != 4)
			_set_function_module(modules, is_func, xx, yy, dark)


func _draw_alignment_pattern(modules: Array, is_func: Array, cx: int, cy: int) -> void:
	for dy in range(-2, 3):
		for dx in range(-2, 3):
			var dist := maxi(absi(dx), absi(dy))
			_set_function_module(modules, is_func, cx + dx, cy + dy, dist != 1)


func _draw_format_bits(modules: Array, is_func: Array, size: int, mask_id: int) -> void:
	# ECC Level L = 01
	var data: int = (1 << 3) | mask_id
	var rem: int = data
	for _i in range(10):
		rem = (rem << 1) ^ ((rem >> 9) * 0x537)
	var bits: int = ((data << 10) | rem) ^ 0x5412

	# Around top-left finder
	for i in range(6):
		_set_function_module(modules, is_func, 8, i, ((bits >> i) & 1) != 0)
	_set_function_module(modules, is_func, 8, 7, ((bits >> 6) & 1) != 0)
	_set_function_module(modules, is_func, 8, 8, ((bits >> 7) & 1) != 0)
	_set_function_module(modules, is_func, 7, 8, ((bits >> 8) & 1) != 0)
	for i in range(9, 15):
		_set_function_module(modules, is_func, 14 - i, 8, ((bits >> i) & 1) != 0)

	# Bottom-left and top-right
	for i in range(8):
		_set_function_module(modules, is_func, size - 1 - i, 8, ((bits >> i) & 1) != 0)
	for i in range(8, 15):
		_set_function_module(modules, is_func, 8, size - 15 + i, ((bits >> i) & 1) != 0)
	_set_function_module(modules, is_func, 8, size - 8, true)


func _mask_condition(mask_id: int, x: int, y: int) -> bool:
	match mask_id:
		0: return (x + y) % 2 == 0
		1: return y % 2 == 0
		2: return x % 3 == 0
		3: return (x + y) % 3 == 0
		4: return (int(y / 2) + int(x / 3)) % 2 == 0
		5: return (x * y) % 2 + (x * y) % 3 == 0
		6: return ((x * y) % 2 + (x * y) % 3) % 2 == 0
		7: return ((x + y) % 2 + (x * y) % 3) % 2 == 0
	return false


func _apply_mask(modules: Array, is_func: Array, size: int, mask_id: int) -> void:
	for y in range(size):
		for x in range(size):
			if not is_func[y][x] and _mask_condition(mask_id, x, y):
				modules[y][x] = 1 - modules[y][x]


func _penalty_score(modules: Array, size: int) -> int:
	var score := 0
	# Rule 1: runs of 5+ same color in rows and columns
	for y in range(size):
		var run_color: int = modules[y][0]
		var run_len := 1
		for x in range(1, size):
			if modules[y][x] == run_color:
				run_len += 1
				if run_len == 5:
					score += 3
				elif run_len > 5:
					score += 1
			else:
				run_color = modules[y][x]
				run_len = 1
	for x in range(size):
		var run_color: int = modules[0][x]
		var run_len := 1
		for y in range(1, size):
			if modules[y][x] == run_color:
				run_len += 1
				if run_len == 5:
					score += 3
				elif run_len > 5:
					score += 1
			else:
				run_color = modules[y][x]
				run_len = 1
	# Rule 2: 2x2 blocks
	for y in range(size - 1):
		for x in range(size - 1):
			var c: int = modules[y][x]
			if c == modules[y][x + 1] and c == modules[y + 1][x] and c == modules[y + 1][x + 1]:
				score += 3
	return score


func generate_texture(text: String, pixel_size: int = 280) -> ImageTexture:
	_init_gf256()
	var bytes := text.to_utf8_buffer()
	var version := _select_version(bytes.size())
	var spec: Dictionary = VERSION_SPECS[version]
	var size: int = int(spec["size"])
	var ecc_cw: int = int(spec["ecc_cw"])

	var data_codewords := _encode_data(bytes, version)
	var ecc_codewords := _rs_encode(data_codewords, ecc_cw)

	var all_bits: Array[int] = []
	for cw in data_codewords:
		for i in range(7, -1, -1):
			all_bits.append((cw >> i) & 1)
	for cw in ecc_codewords:
		for i in range(7, -1, -1):
			all_bits.append((cw >> i) & 1)

	var modules: Array = []
	var is_func: Array = []
	for _y in range(size):
		var row: Array = []
		var frow: Array = []
		row.resize(size)
		frow.resize(size)
		row.fill(0)
		frow.fill(false)
		modules.append(row)
		is_func.append(frow)

	# Timing patterns
	for i in range(size):
		_set_function_module(modules, is_func, 6, i, i % 2 == 0)
		_set_function_module(modules, is_func, i, 6, i % 2 == 0)

	# Finder patterns
	_draw_finder_pattern(modules, is_func, 3, 3, size)
	_draw_finder_pattern(modules, is_func, size - 4, 3, size)
	_draw_finder_pattern(modules, is_func, 3, size - 4, size)

	# Alignment patterns
	var align_pos: Array = spec["align"]
	if align_pos.size() >= 2:
		for ay in align_pos:
			for ax in align_pos:
				if (ax == 6 and ay == 6) or (ax == 6 and ay == size - 7) or (ax == size - 7 and ay == 6):
					continue
				_draw_alignment_pattern(modules, is_func, int(ax), int(ay))

	# Reserve format areas
	_draw_format_bits(modules, is_func, size, 0)

	# Place data bits in zigzag
	var bit_idx := 0
	var upward := true
	var right := size - 1
	while right >= 1:
		if right == 6:
			right -= 1
		for vert in range(size):
			var y := (size - 1 - vert) if upward else vert
			for j in range(2):
				var x := right - j
				if not is_func[y][x]:
					var bit := all_bits[bit_idx] if bit_idx < all_bits.size() else 0
					modules[y][x] = bit
					bit_idx += 1
		upward = not upward
		right -= 2

	# Choose best mask (0..7)
	var best_mask := 0
	var best_penalty := 1 << 30
	for m in range(8):
		_apply_mask(modules, is_func, size, m)
		_draw_format_bits(modules, is_func, size, m)
		var p := _penalty_score(modules, size)
		if p < best_penalty:
			best_penalty = p
			best_mask = m
		_apply_mask(modules, is_func, size, m)

	_apply_mask(modules, is_func, size, best_mask)
	_draw_format_bits(modules, is_func, size, best_mask)

	# Render to Image with 4-module white quiet zone
	var quiet := 4
	var total_modules := size + quiet * 2
	var scale := maxi(1, int(ceil(float(pixel_size) / float(total_modules))))
	var img_size := total_modules * scale

	var img := Image.create(img_size, img_size, false, Image.FORMAT_RGBA8)
	img.fill(Color.WHITE)

	for y in range(size):
		for x in range(size):
			if modules[y][x] == 1:
				var px := (x + quiet) * scale
				var py := (y + quiet) * scale
				img.fill_rect(Rect2i(px, py, scale, scale), Color.BLACK)

	return ImageTexture.create_from_image(img)
