extends Node
## QrGenerator autoload — 轉接 addons/qr/qr_generator.gd（ECC M、Version 1–10）。
## 保留舊介面 generate_texture(text, size)，新程式可直接用 encode_matrix()／make_texture()。

const QrCode = preload("res://addons/qr/qr_generator.gd")


func encode_matrix(text: String) -> Array:
	return QrCode.encode_matrix(text)


func make_texture(text: String, scale: int = 8) -> ImageTexture:
	return QrCode.make_texture(text, scale)


## 相容舊介面：以最小邊長 target_size 換算模組放大倍率後產生貼圖；失敗回 null。
func generate_texture(text: String, target_size: int = 280) -> ImageTexture:
	var matrix: Array = QrCode.encode_matrix(text)
	if matrix.is_empty():
		return null
	var modules: int = matrix.size()
	var scale: int = maxi(1, int(ceil(float(target_size) / float(modules))))
	return QrCode.make_texture(text, scale)
