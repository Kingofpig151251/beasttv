extends Node

var _on_confirm_cb: Callable = Callable()
var _on_restore_cb: Callable = Callable()
var _on_cancel_cb: Callable = Callable()

# Persistent JS callback references so Godot GC does not collect them while overlay is open.
var _js_confirm_ref: Variant = null
var _js_restore_ref: Variant = null
var _js_cancel_ref: Variant = null


func is_web_available() -> bool:
	return OS.has_feature("web") and Engine.has_singleton("JavaScriptBridge")


func open_text_input(
	title: String,
	initial_text: String,
	placeholder: String,
	on_confirm: Callable,
	on_cancel: Callable = Callable()
) -> bool:
	if not is_web_available():
		return false

	_clear_callbacks()
	_on_confirm_cb = on_confirm
	_on_cancel_cb = on_cancel

	_js_confirm_ref = JavaScriptBridge.create_callback(_handle_js_confirm)
	_js_cancel_ref = JavaScriptBridge.create_callback(_handle_js_cancel)

	var window: Variant = JavaScriptBridge.get_interface("window")
	if window == null:
		_clear_callbacks()
		return false

	window._beasttvOnConfirm = _js_confirm_ref
	window._beasttvOnCancel = _js_cancel_ref

	var payload := JSON.stringify({
		"mode": "single",
		"title": title,
		"initialText": initial_text,
		"placeholder": placeholder,
		"maxLength": 20,
	})
	_inject_overlay(payload)
	return true


func open_wordbank_editor(
	title: String,
	initial_lines: PackedStringArray,
	on_save: Callable,
	on_restore_default: Callable,
	on_cancel: Callable = Callable()
) -> bool:
	if not is_web_available():
		return false

	_clear_callbacks()
	_on_confirm_cb = on_save
	_on_restore_cb = on_restore_default
	_on_cancel_cb = on_cancel

	_js_confirm_ref = JavaScriptBridge.create_callback(_handle_js_confirm)
	_js_restore_ref = JavaScriptBridge.create_callback(_handle_js_restore)
	_js_cancel_ref = JavaScriptBridge.create_callback(_handle_js_cancel)

	var window: Variant = JavaScriptBridge.get_interface("window")
	if window == null:
		_clear_callbacks()
		return false

	window._beasttvOnConfirm = _js_confirm_ref
	window._beasttvOnRestore = _js_restore_ref
	window._beasttvOnCancel = _js_cancel_ref

	var joined := "\n".join(initial_lines)
	var payload := JSON.stringify({
		"mode": "wordbank",
		"title": title,
		"initialText": joined,
		"placeholder": "每行輸入一題，空行會自動忽略",
	})
	_inject_overlay(payload)
	return true


func close() -> void:
	if is_web_available():
		JavaScriptBridge.eval("if (window._beasttvCloseOverlay) { window._beasttvCloseOverlay(); }")
	_clear_callbacks()


func _handle_js_confirm(args: Array) -> void:
	var text := ""
	if args.size() > 0 and args[0] != null:
		text = str(args[0])
	var cb := _on_confirm_cb
	_clear_callbacks()
	if cb.is_valid():
		cb.call_deferred(text)


func _handle_js_restore(_args: Array) -> void:
	var cb := _on_restore_cb
	_clear_callbacks()
	if cb.is_valid():
		cb.call_deferred()


func _handle_js_cancel(_args: Array) -> void:
	var cb := _on_cancel_cb
	_clear_callbacks()
	if cb.is_valid():
		cb.call_deferred()


func _clear_callbacks() -> void:
	_on_confirm_cb = Callable()
	_on_restore_cb = Callable()
	_on_cancel_cb = Callable()
	_js_confirm_ref = null
	_js_restore_ref = null
	_js_cancel_ref = null


func _inject_overlay(payload_json: String) -> void:
	var escaped_payload := payload_json.replace("\\", "\\\\").replace("'", "\\'").replace("\n", "\\n").replace("\r", "\\r")
	var js := """
(function() {
  var cfg = JSON.parse('%s');
  var OVERLAY_ID = 'beasttv-web-input-overlay';

  function closeAndFocusCanvas() {
    var existing = document.getElementById(OVERLAY_ID);
    if (existing && existing.parentNode) {
      existing.parentNode.removeChild(existing);
    }
    var canvas = document.getElementById('canvas');
    if (canvas && typeof canvas.focus === 'function') {
      setTimeout(function() { canvas.focus(); }, 10);
    }
  }
  window._beasttvCloseOverlay = closeAndFocusCanvas;

  var prev = document.getElementById(OVERLAY_ID);
  if (prev && prev.parentNode) {
    prev.parentNode.removeChild(prev);
  }

  var backdrop = document.createElement('div');
  backdrop.id = OVERLAY_ID;
  backdrop.style.cssText = [
    'position:fixed',
    'inset:0',
    'z-index:99999',
    'display:flex',
    'align-items:center',
    'justify-content:center',
    'padding:16px',
    'box-sizing:border-box',
    'background:rgba(12,26,66,0.78)',
    'backdrop-filter:blur(6px)',
    '-webkit-backdrop-filter:blur(6px)',
    'touch-action:auto',
    'pointer-events:auto',
    'font-family:"PingFang TC","Noto Sans HK","Noto Sans TC","Microsoft JhengHei",system-ui,sans-serif'
  ].join(';');

  var stopEvent = function(e) { e.stopPropagation(); };
  ['keydown', 'keyup', 'keypress', 'pointerdown', 'pointerup', 'mousedown', 'mouseup', 'touchstart', 'touchend', 'wheel'].forEach(function(evt) {
    backdrop.addEventListener(evt, stopEvent, false);
  });

  var card = document.createElement('div');
  card.style.cssText = [
    'width:' + (cfg.mode === 'wordbank' ? 'min(92vw, 640px)' : 'min(92vw, 560px)'),
    'max-height:85dvh',
    'display:flex',
    'flex-direction:column',
    'gap:14px',
    'padding:20px 22px',
    'box-sizing:border-box',
    'border-radius:18px',
    'border:3px solid #FFC234',
    'background:linear-gradient(180deg,#153178 0%%,#0C1A42 100%%)',
    'box-shadow:0 20px 56px rgba(0,0,0,0.55),inset 0 1px 0 rgba(255,255,255,0.18)',
    'color:#FFFFFF',
    'overflow:hidden'
  ].join(';');

  var header = document.createElement('div');
  header.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:12px;';

  var titleEl = document.createElement('div');
  titleEl.textContent = cfg.title || '';
  titleEl.style.cssText = 'font-size:22px;font-weight:700;color:#F5C542;letter-spacing:0.5px;';
  header.appendChild(titleEl);

  var countEl = null;
  if (cfg.mode === 'wordbank') {
    countEl = document.createElement('div');
    countEl.style.cssText = 'font-size:15px;font-weight:600;color:#0C1A42;background:#F5C542;padding:4px 12px;border-radius:999px;white-space:nowrap;';
    header.appendChild(countEl);
  }
  card.appendChild(header);

  var isComposing = false;
  var field;
  if (cfg.mode === 'wordbank') {
    field = document.createElement('textarea');
    field.rows = 12;
    field.style.cssText = [
      'width:100%%',
      'min-height:220px',
      'max-height:50dvh',
      'resize:vertical',
      'box-sizing:border-box',
      'padding:12px 14px',
      'border-radius:12px',
      'border:2px solid rgba(255,194,52,0.55)',
      'background:rgba(6,14,38,0.85)',
      'color:#FFFFFF',
      'font-size:16px',
      'line-height:1.55',
      'outline:none',
      'font-family:inherit',
      'touch-action:pan-y',
      '-webkit-overflow-scrolling:touch'
    ].join(';');
  } else {
    field = document.createElement('input');
    field.type = 'text';
    if (cfg.maxLength) field.maxLength = cfg.maxLength;
    field.style.cssText = [
      'width:100%%',
      'box-sizing:border-box',
      'padding:12px 14px',
      'border-radius:12px',
      'border:2px solid rgba(255,194,52,0.65)',
      'background:rgba(6,14,38,0.85)',
      'color:#FFFFFF',
      'font-size:16px',
      'outline:none',
      'font-family:inherit'
    ].join(';');
  }
  field.placeholder = cfg.placeholder || '';
  field.value = cfg.initialText || '';
  card.appendChild(field);

  function updateCount() {
    if (!countEl) return;
    var lines = field.value.split(/\\r?\\n/);
    var count = 0;
    for (var i = 0; i < lines.length; i++) {
      if (lines[i].trim().length > 0) count++;
    }
    countEl.textContent = '目前共 ' + count + ' 題';
  }
  updateCount();
  field.addEventListener('input', updateCount);

  field.addEventListener('compositionstart', function() { isComposing = true; });
  field.addEventListener('compositionend', function() { isComposing = false; });

  function doCancel() {
    closeAndFocusCanvas();
    if (window._beasttvOnCancel) window._beasttvOnCancel();
  }

  function doConfirm() {
    var val = field.value;
    closeAndFocusCanvas();
    if (window._beasttvOnConfirm) window._beasttvOnConfirm(val);
  }

  function doRestore() {
    closeAndFocusCanvas();
    if (window._beasttvOnRestore) window._beasttvOnRestore();
  }

  field.addEventListener('keydown', function(e) {
    e.stopPropagation();
    var composing = isComposing || e.isComposing || e.keyCode === 229;
    if (composing) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      doCancel();
    } else if (e.key === 'Enter' && cfg.mode === 'single') {
      e.preventDefault();
      doConfirm();
    } else if (e.key === 'Enter' && cfg.mode === 'wordbank' && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      doConfirm();
    }
  });

  var btnRow = document.createElement('div');
  btnRow.style.cssText = 'display:flex;flex-wrap:wrap;justify-content:flex-end;gap:10px;margin-top:4px;';

  function makeBtn(label, bg, color, borderColor) {
    var b = document.createElement('button');
    b.type = 'button';
    b.textContent = label;
    b.style.cssText = [
      'padding:10px 20px',
      'border-radius:12px',
      'border:2px solid ' + borderColor,
      'background:' + bg,
      'color:' + color,
      'font-size:16px',
      'font-weight:700',
      'cursor:pointer',
      'font-family:inherit'
    ].join(';');
    return b;
  }

  if (cfg.mode === 'wordbank') {
    var restoreBtn = makeBtn('還原預設', 'rgba(255,255,255,0.08)', '#FFC234', 'rgba(255,194,52,0.5)');
    restoreBtn.style.marginRight = 'auto';
    restoreBtn.addEventListener('click', doRestore);
    btnRow.appendChild(restoreBtn);
  }

  var cancelBtn = makeBtn('取消', 'rgba(255,255,255,0.1)', '#FFFFFF', 'rgba(255,255,255,0.28)');
  cancelBtn.addEventListener('click', doCancel);
  btnRow.appendChild(cancelBtn);

  var okBtn = makeBtn(cfg.mode === 'wordbank' ? '儲存題庫' : '確認', '#FFC234', '#0C1A42', '#FFE58F');
  okBtn.addEventListener('click', doConfirm);
  btnRow.appendChild(okBtn);

  card.appendChild(btnRow);
  backdrop.appendChild(card);

  backdrop.addEventListener('click', function(e) {
    if (e.target === backdrop) doCancel();
  });

  document.body.appendChild(backdrop);

  setTimeout(function() {
    try {
      field.focus();
      if (cfg.mode === 'single' && typeof field.select === 'function') {
        field.select();
      }
    } catch (_err) {}
  }, 30);
})();
""" % escaped_payload
	JavaScriptBridge.eval(js)
