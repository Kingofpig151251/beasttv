extends RefCounted
## 零依賴 QR Code 生成器（純 GDScript 4，移植自 D:\beasttv\src\tv\qr.ts）
##
## 規格：QR Model 2、Byte mode（UTF-8）、Error Correction Level M、Version 1–10。
## 只用純數學：Reed–Solomon over GF(256)、BCH 格式／版本資訊、8 種遮罩 penalty 計分。
## Version 1–6 已足夠編碼區網控制網址（例如 http://192.168.151.102:8787/control），
## 一併支援至 Version 10 與來源 JS 版保持一致。
##
## 對外介面：
##   static func encode_matrix(text: String) -> Array
##     回傳含 4 模組 quiet zone 的 2D bool 陣列（true = 深色模組）。
##   static func make_texture(text: String, scale: int = 8) -> ImageTexture
##     每個模組放大 scale 像素，深色 #0B1020、淺色白底；失敗回 null。

const QR_EC_LEVEL := "M"
const QR_MAX_VERSION := 10
const QR_DEFAULT_QUIET_ZONE := 4
const QR_DARK_COLOR := Color(0.043, 0.063, 0.125, 1.0)
const QR_LIGHT_COLOR := Color(1.0, 1.0, 1.0, 1.0)

## [區塊數, 每區塊資料碼字數]；Version 8+ 有兩個群組。
const QR_VERSIONS: Array = [
	{"version": 1, "ec_per_block": 10, "groups": [[1, 16]], "alignment": []},
	{"version": 2, "ec_per_block": 16, "groups": [[1, 28]], "alignment": [6, 18]},
	{"version": 3, "ec_per_block": 26, "groups": [[1, 44]], "alignment": [6, 22]},
	{"version": 4, "ec_per_block": 18, "groups": [[2, 32]], "alignment": [6, 26]},
	{"version": 5, "ec_per_block": 24, "groups": [[2, 43]], "alignment": [6, 30]},
	{"version": 6, "ec_per_block": 16, "groups": [[4, 27]], "alignment": [6, 34]},
	{"version": 7, "ec_per_block": 18, "groups": [[4, 31]], "alignment": [6, 22, 38]},
	{"version": 8, "ec_per_block": 22, "groups": [[2, 38], [2, 39]], "alignment": [6, 24, 42]},
	{"version": 9, "ec_per_block": 22, "groups": [[3, 36], [2, 37]], "alignment": [6, 26, 46]},
	{"version": 10, "ec_per_block": 26, "groups": [[4, 43], [1, 44]], "alignment": [6, 28, 50]},
]


# ---------------------------------------------------------------------------
# 容量與資料碼字
# ---------------------------------------------------------------------------

static func _data_codewords(spec: Dictionary) -> int:
	var total := 0
	for group in spec["groups"]:
		total += int(group[0]) * int(group[1])
	return total


## Byte mode 字元計數器：Version 1–9 用 8 bits，Version 10 以上用 16 bits。
static func _count_bits(version: int) -> int:
	return 8 if version <= 9 else 16


static func _pick_version(byte_length: int) -> Dictionary:
	for spec in QR_VERSIONS:
		var capacity_bits: int = _data_codewords(spec) * 8
		var needed_bits: int = 4 + _count_bits(int(spec["version"])) + byte_length * 8
		if needed_bits <= capacity_bits:
			return spec
	return {}


static func _append_bits(bits: Array, value: int, length: int) -> void:
	for i in range(length - 1, -1, -1):
		bits.append((value >> i) & 1)


static func _build_data_codewords(spec: Dictionary, bytes: PackedByteArray) -> Array:
	var capacity_bits: int = _data_codewords(spec) * 8
	var bits: Array = []
	_append_bits(bits, 0b0100, 4)  # Byte mode indicator
	_append_bits(bits, bytes.size(), _count_bits(int(spec["version"])))
	for byte in bytes:
		_append_bits(bits, int(byte), 8)

	var terminator: int = mini(4, maxi(0, capacity_bits - bits.size()))
	for i in range(terminator):
		bits.append(0)
	while bits.size() % 8 != 0:
		bits.append(0)

	var words: Array[int] = []
	for i in range(0, bits.size(), 8):
		var word := 0
		for j in range(8):
			word = (word << 1) | int(bits[i + j])
		words.append(word)

	var total_codewords: int = _data_codewords(spec)
	var pad := 0
	while words.size() < total_codewords:
		words.append(0xEC if pad % 2 == 0 else 0x11)
		pad += 1
	return words


# ---------------------------------------------------------------------------
# Reed–Solomon over GF(256)，primitive polynomial 0x11D
# ---------------------------------------------------------------------------

static func _gf_multiply(x: int, y: int) -> int:
	var z := 0
	for i in range(7, -1, -1):
		z = (z << 1) ^ ((z >> 7) * 0x11D)
		z ^= ((y >> i) & 1) * x
	return z & 0xFF


static func _rs_divisor(degree: int) -> Array[int]:
	var result: Array[int] = []
	result.resize(degree)
	result.fill(0)
	result[degree - 1] = 1
	var root := 1
	for i in range(degree):
		for j in range(degree):
			result[j] = _gf_multiply(result[j], root)
			if j + 1 < degree:
				result[j] ^= result[j + 1]
		root = _gf_multiply(root, 0x02)
	return result


static func _rs_remainder(data: Array, divisor: Array[int]) -> Array[int]:
	var result: Array[int] = []
	result.resize(divisor.size())
	result.fill(0)
	for byte in data:
		var factor: int = (int(byte) ^ result[0]) & 0xFF
		result.pop_front()
		result.append(0)
		for i in range(divisor.size()):
			result[i] ^= _gf_multiply(divisor[i], factor)
	return result


static func _interleave_with_ec(spec: Dictionary, data_words: Array) -> Array:
	var divisor: Array[int] = _rs_divisor(int(spec["ec_per_block"]))
	var data_blocks: Array = []
	var ec_blocks: Array = []
	var offset := 0
	for group in spec["groups"]:
		var count: int = int(group[0])
		var words_per_block: int = int(group[1])
		for i in range(count):
			var block: Array = []
			for j in range(words_per_block):
				block.append(int(data_words[offset + j]))
			offset += words_per_block
			data_blocks.append(block)
			ec_blocks.append(_rs_remainder(block, divisor))

	var out: Array = []
	var longest := 0
	for block in data_blocks:
		longest = maxi(longest, block.size())
	for i in range(longest):
		for block in data_blocks:
			if i < block.size():
				out.append(block[i])
	for i in range(int(spec["ec_per_block"])):
		for block in ec_blocks:
			out.append(block[i])
	return out


# ---------------------------------------------------------------------------
# 格式／版本資訊、遮罩與 penalty
# ---------------------------------------------------------------------------

## EC M 指示位 = 00；5-bit 資料 + 10-bit BCH(15,5)，再 XOR 0x5412。
static func _format_bits(mask: int) -> int:
	var data: int = mask & 0b111
	var rem: int = data
	for i in range(10):
		rem = (rem << 1) ^ ((rem >> 9) * 0x537)
	return ((data << 10) | rem) ^ 0x5412


static func _format_placements(size: int, bits: int) -> Array:
	var out: Array = []
	for i in range(0, 6):
		out.append([i, 8, ((bits >> i) & 1) != 0])
	out.append([7, 8, ((bits >> 6) & 1) != 0])
	out.append([8, 8, ((bits >> 7) & 1) != 0])
	out.append([8, 7, ((bits >> 8) & 1) != 0])
	for i in range(9, 15):
		out.append([8, 14 - i, ((bits >> i) & 1) != 0])
	for i in range(0, 8):
		out.append([size - 1 - i, 8, ((bits >> i) & 1) != 0])
	for i in range(8, 15):
		out.append([8, size - 15 + i, ((bits >> i) & 1) != 0])
	out.append([8, size - 8, true])  # dark module
	return out


static func _version_bits(version: int) -> int:
	var rem: int = version
	for i in range(12):
		rem = (rem << 1) ^ ((rem >> 11) * 0x1F25)
	return (version << 12) | rem


static func _mask_bit(mask: int, x: int, y: int) -> bool:
	var product: int = x * y
	match mask:
		0:
			return (x + y) % 2 == 0
		1:
			return y % 2 == 0
		2:
			return x % 3 == 0
		3:
			return (x + y) % 3 == 0
		4:
			return (int(floor(float(x) / 3.0)) + int(floor(float(y) / 2.0))) % 2 == 0
		5:
			return (product % 2) + (product % 3) == 0
		6:
			return ((product % 2) + (product % 3)) % 2 == 0
		_:
			return (((x + y) % 2) + (product % 3)) % 2 == 0


static func _penalty_score(modules: Array, size: int) -> int:
	var penalty := 0

	# N1：同一行／列連續 ≥5 個同色模組
	for y in range(size):
		var run := 1
		for x in range(1, size):
			if modules[y][x] == modules[y][x - 1]:
				run += 1
			else:
				if run >= 5:
					penalty += 3 + run - 5
				run = 1
		if run >= 5:
			penalty += 3 + run - 5
	for x in range(size):
		var run := 1
		for y in range(1, size):
			if modules[y][x] == modules[y - 1][x]:
				run += 1
			else:
				if run >= 5:
					penalty += 3 + run - 5
				run = 1
		if run >= 5:
			penalty += 3 + run - 5

	# N2：2×2 同色方塊
	for y in range(size - 1):
		for x in range(size - 1):
			var color: bool = modules[y][x]
			if modules[y][x + 1] == color and modules[y + 1][x] == color and modules[y + 1][x + 1] == color:
				penalty += 3

	# N3：1:1:3:1:1 finder-like 圖案（前後 4 個淺色）
	var pattern_a := "10111010000"
	var pattern_b := "00001011101"
	for y in range(size):
		var row_text := ""
		for x in range(size):
			row_text += "1" if modules[y][x] else "0"
		for i in range(0, size - 11 + 1):
			var window: String = row_text.substr(i, 11)
			if window == pattern_a or window == pattern_b:
				penalty += 40
	for x in range(size):
		var col_text := ""
		for y in range(size):
			col_text += "1" if modules[y][x] else "0"
		for i in range(0, size - 11 + 1):
			var window: String = col_text.substr(i, 11)
			if window == pattern_a or window == pattern_b:
				penalty += 40

	# N4：深色比例偏離 50%
	var dark := 0
	for y in range(size):
		for x in range(size):
			if modules[y][x]:
				dark += 1
	var percent := float(dark * 100) / float(size * size)
	penalty += int(floor(absf(percent - 50.0) / 5.0)) * 10
	return penalty


# ---------------------------------------------------------------------------
# 矩陣
# ---------------------------------------------------------------------------

static func _set_function(modules: Array, is_function: Array, size: int, x: int, y: int, dark: bool) -> void:
	if x < 0 or y < 0 or x >= size or y >= size:
		return
	modules[y][x] = dark
	is_function[y][x] = true


static func _draw_finder(modules: Array, is_function: Array, size: int, cx: int, cy: int) -> void:
	for dy in range(-4, 5):
		for dx in range(-4, 5):
			var dist: int = maxi(absi(dx), absi(dy))
			_set_function(modules, is_function, size, cx + dx, cy + dy, dist != 2 and dist != 4)


## 將文字編碼成 QR 模組矩陣（含 quiet zone，Byte mode / EC M）。
## 空字串會編碼成零長度 payload（Version 1）；超過 Version 10 容量時 push_error 並回傳空陣列。
static func encode_matrix(text: String) -> Array:
	var bytes: PackedByteArray = text.to_utf8_buffer()
	var spec: Dictionary = _pick_version(bytes.size())
	if spec.is_empty():
		push_warning("QrGenerator: payload too long (%d UTF-8 bytes, max Version 10 / EC M)" % bytes.size())
		return []

	var data_words: Array = _build_data_codewords(spec, bytes)
	var codewords: Array = _interleave_with_ec(spec, data_words)
	var version: int = int(spec["version"])
	var size: int = version * 4 + 17

	var modules: Array = []
	var is_function: Array = []
	for y in range(size):
		var row: Array = []
		row.resize(size)
		row.fill(false)
		modules.append(row)
		var frow: Array = []
		frow.resize(size)
		frow.fill(false)
		is_function.append(frow)

	# Finder patterns + separators
	_draw_finder(modules, is_function, size, 3, 3)
	_draw_finder(modules, is_function, size, size - 4, 3)
	_draw_finder(modules, is_function, size, 3, size - 4)

	# Timing patterns（第 6 行／第 6 列）
	for i in range(8, size - 8):
		_set_function(modules, is_function, size, i, 6, i % 2 == 0)
		_set_function(modules, is_function, size, 6, i, i % 2 == 0)

	# Alignment patterns（避開三個 finder 角落）
	var centers: Array = spec["alignment"]
	for i in range(centers.size()):
		for j in range(centers.size()):
			if (i == 0 and j == 0) or (i == 0 and j == centers.size() - 1) or (i == centers.size() - 1 and j == 0):
				continue
			var cy: int = int(centers[i])
			var cx: int = int(centers[j])
			for dy in range(-2, 3):
				for dx in range(-2, 3):
					_set_function(modules, is_function, size, cx + dx, cy + dy, maxi(absi(dx), absi(dy)) != 1)

	# Version information（Version 7+）
	if version >= 7:
		var vbits: int = _version_bits(version)
		for i in range(18):
			var dark: bool = ((vbits >> i) & 1) != 0
			var a: int = size - 11 + (i % 3)
			var b: int = int(floor(float(i) / 3.0))
			_set_function(modules, is_function, size, a, b, dark)
			_set_function(modules, is_function, size, b, a, dark)

	# 預留格式資訊位置（先用 mask 0 佔位；之後每個候選 mask 會覆寫）
	for p in _format_placements(size, _format_bits(0)):
		_set_function(modules, is_function, size, int(p[0]), int(p[1]), bool(p[2]))

	# 資料位元：由右下角開始、兩柱一組蛇形向上／落，跳過 function 模組
	var total_data_bits: int = codewords.size() * 8
	var bit_index := 0
	var right: int = size - 1
	while right >= 1:
		if right == 6:
			right = 5
		var upwards: bool = (((right + 1) & 2) == 0)
		for vert in range(size):
			var y: int = size - 1 - vert if upwards else vert
			for j in range(2):
				var x: int = right - j
				if is_function[y][x]:
					continue
				var dark := false
				if bit_index < total_data_bits:
					var word: int = int(codewords[bit_index >> 3])
					dark = ((word >> (7 - (bit_index & 7))) & 1) != 0
					bit_index += 1
				modules[y][x] = dark
		right -= 2

	# 8 個候選遮罩：只反轉資料模組、寫入對應格式資訊，揀 penalty 最低嘅
	var best: Array = []
	var best_penalty := 0x7FFFFFFF
	for mask in range(8):
		var candidate: Array = modules.duplicate(true)
		for y in range(size):
			for x in range(size):
				if not is_function[y][x] and _mask_bit(mask, x, y):
					candidate[y][x] = not candidate[y][x]
		for p in _format_placements(size, _format_bits(mask)):
			candidate[int(p[1])][int(p[0])] = bool(p[2])
		var score: int = _penalty_score(candidate, size)
		if score < best_penalty:
			best_penalty = score
			best = candidate

	# 加上 quiet zone
	var quiet: int = QR_DEFAULT_QUIET_ZONE
	var total_size: int = size + quiet * 2
	var output: Array = []
	for y in range(total_size):
		var out_row: Array = []
		out_row.resize(total_size)
		out_row.fill(false)
		output.append(out_row)
	for y in range(size):
		for x in range(size):
			if best[y][x]:
				output[y + quiet][x + quiet] = true
	return output


## 產生 QR Code 貼圖（ImageTexture）；每個模組放大 scale 像素（最少 1）。
static func make_texture(text: String, scale: int = 8) -> ImageTexture:
	var matrix: Array = encode_matrix(text)
	if matrix.is_empty():
		return null
	var cells: int = matrix.size()
	var px: int = maxi(1, scale)
	var image := Image.create(cells * px, cells * px, false, Image.FORMAT_RGB8)
	image.fill(QR_LIGHT_COLOR)
	for y in range(cells):
		for x in range(cells):
			if matrix[y][x]:
				image.fill_rect(Rect2i(x * px, y * px, px, px), QR_DARK_COLOR)
	return ImageTexture.create_from_image(image)
