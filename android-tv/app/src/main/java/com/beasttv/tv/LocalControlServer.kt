package com.beasttv.tv

import android.content.Context
import android.os.Handler
import android.os.Looper
import android.util.Log
import android.webkit.JavascriptInterface
import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject
import java.io.BufferedInputStream
import java.io.BufferedOutputStream
import java.io.ByteArrayOutputStream
import java.io.IOException
import java.io.InputStream
import java.io.OutputStream
import java.net.Inet4Address
import java.net.InetSocketAddress
import java.net.NetworkInterface
import java.net.ServerSocket
import java.net.Socket
import java.util.Collections
import java.util.Locale
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors
import java.util.concurrent.RejectedExecutionException
import java.util.concurrent.ThreadFactory
import java.util.concurrent.atomic.AtomicInteger

/**
 * 純本機、免雲端的區網設定伺服器（Android framework only，零第三方依賴）。
 *
 * - 監聽 `0.0.0.0:8787`；若埠口被佔用，只記錄警告並停止，不影響 App 運作。
 * - `GET  /control`     手機設定頁（單一 HTML，內嵌 CSS/JS，不連外網）。
 * - `GET  /api/config`  讀取目前設定（SharedPreferences，未儲存時回傳預設值）。
 * - `POST /api/config`  驗證並儲存設定（body 上限 64 KB），成功後通知 WebView：
 *   `window.__onBeastTvConfigUpdate && window.__onBeastTvConfigUpdate(<config json>)`
 * - 儲存設定一律在 [configLock] 內完成「讀取 → 合併 → 驗證 → 寫入」，避免併發覆寫。
 */
class LocalControlServer(
    context: Context,
    private val onConfigUpdate: (configJson: String) -> Unit,
) {
    private val appContext = context.applicationContext
    private val prefs = appContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
    private val mainHandler = Handler(Looper.getMainLooper())

    private val stateLock = Any()
    private val configLock = Any()
    private val clientLock = Any()

    @Volatile
    private var running = false
    private var serverSocket: ServerSocket? = null
    private var acceptThread: Thread? = null
    private var workers: ExecutorService? = null
    private val activeClients = mutableSetOf<Socket>()

    // ---------------------------------------------------------------------
    // 生命週期
    // ---------------------------------------------------------------------

    /** 啟動伺服器；可重複呼叫（onStart 與 onResume 都會呼叫）。埠口被佔用時優雅降級。 */
    fun start() {
        val pool: ExecutorService
        val thread: Thread
        synchronized(stateLock) {
            if (running) return
            running = true
            pool = Executors.newFixedThreadPool(WORKER_THREAD_COUNT, WorkerThreadFactory)
            workers = pool
            thread = Thread({ bindAndServe(pool) }, "beasttv-control-server").apply {
                isDaemon = true
            }
            acceptThread = thread
        }
        thread.start()
    }

    /** 關閉監聽 socket 與所有連線，立即釋放 8787 埠口。 */
    fun stop() {
        val socket: ServerSocket?
        val thread: Thread?
        val pool: ExecutorService?
        synchronized(stateLock) {
            running = false
            socket = serverSocket
            serverSocket = null
            thread = acceptThread
            acceptThread = null
            pool = workers
            workers = null
        }
        closeQuietly(socket)
        thread?.interrupt()

        val clients: List<Socket>
        synchronized(clientLock) {
            clients = activeClients.toList()
            activeClients.clear()
        }
        for (client in clients) closeQuietly(client)
        pool?.shutdownNow()
    }

    /** 伺服器是否正在監聽。 */
    fun isRunning(): Boolean = synchronized(stateLock) { running && serverSocket != null }

    /**
     * 回傳手機可開啟的設定頁網址；伺服器未啟動或找不到可用區網 IPv4 時回傳空字串。
     */
    fun controlUrl(): String {
        if (!isRunning()) return ""
        val ip = findLanIpv4() ?: return ""
        return "http://$ip:$PORT/control"
    }

    // ---------------------------------------------------------------------
    // 設定儲存與驗證（HTTP 與 JS Bridge 共用）
    // ---------------------------------------------------------------------

    /** 讀取目前設定 JSON 字串（尚未儲存時回傳預設值）。 */
    fun getConfigJson(): String = synchronized(configLock) { loadConfigLocked().toString() }

    /**
     * 供 JS Bridge 使用：驗證、儲存設定，並通知 WebView 套用。成功回傳 true。
     */
    fun saveConfigJson(json: String): Boolean {
        return try {
            persistConfig(json)
            true
        } catch (e: ConfigException) {
            Log.w(TAG, "Rejected config from JS bridge: ${e.message}")
            false
        } catch (e: Exception) {
            Log.w(TAG, "Failed to save config from JS bridge", e)
            false
        }
    }

    /** 驗證、保存並透過主執行緒通知 WebView；回傳正規化後的設定。 */
    private fun persistConfig(json: String): JSONObject {
        if (json.toByteArray(Charsets.UTF_8).size > MAX_BODY_BYTES) {
            throw ConfigException("設定內容過大（上限 64 KB）")
        }
        val saved: JSONObject
        val normalized: String
        synchronized(configLock) {
            val input = try {
                JSONObject(json)
            } catch (_: JSONException) {
                throw ConfigException("設定必須是有效的 JSON 物件")
            }
            val merged = mergeAndValidate(input, loadConfigLocked())
            normalized = merged.toString()
            prefs.edit().putString(KEY_CONFIG, normalized).apply()
            saved = JSONObject(normalized)
        }
        notifyConfigUpdated(normalized)
        return saved
    }

    /** 一律在 [configLock] 內呼叫。 */
    private fun loadConfigLocked(): JSONObject {
        val defaults = defaultConfig()
        val raw = prefs.getString(KEY_CONFIG, null) ?: return defaults
        return try {
            mergeAndValidate(JSONObject(raw), defaults)
        } catch (e: Exception) {
            Log.w(TAG, "Stored config is invalid; falling back to defaults", e)
            defaults
        }
    }

    /** 以 [base] 為底，套用 [input] 中有提供的欄位並逐一驗證；未提供的欄位沿用 [base]。 */
    private fun mergeAndValidate(input: JSONObject, base: JSONObject): JSONObject {
        val out = JSONObject(base.toString())
        for (key in CONFIG_KEYS) {
            if (!input.has(key) || input.isNull(key)) continue
            val value = input.opt(key)
            when (key) {
                KEY_SOUND_ON -> out.put(key, requireBoolean(key, value))
                KEY_BANK_ID -> out.put(key, requireBankId(value))
                KEY_DIFFICULTY -> out.put(key, requireDifficulty(value))
                KEY_TURN_SECONDS -> out.put(key, requireTurnSeconds(value))
                KEY_ROUNDS -> out.put(key, requireIntInRange(key, value, 1, 5))
                KEY_SKIP_LIMIT -> out.put(key, requireIntInRange(key, value, -1, 10))
                KEY_FOUL_PENALTY -> out.put(key, requirePenaltyFlag(value))
                KEY_TEAM_COUNT -> out.put(key, requireIntInRange(key, value, 2, 4))
                KEY_TEAM_NAMES -> out.put(key, requireTeamNames(value))
            }
        }
        return out
    }

    private fun requireBoolean(key: String, value: Any?): Boolean =
        value as? Boolean ?: throw ConfigException("$key 必須是 boolean（true 或 false）")

    /**
     * 規格以 boolean 表示犯規扣分（true＝扣 1 分）。TV 端 `saveConfigJson` 送來的設定
     * 是數字 0–5（0＝不扣分、1–5＝扣分幅度），因此一併接受並正規化為 boolean。
     */
    private fun requirePenaltyFlag(value: Any?): Boolean = when (value) {
        is Boolean -> value
        is Number -> {
            val points = requireInteger(KEY_FOUL_PENALTY, value)
            if (points < 0 || points > 5) {
                throw ConfigException("$KEY_FOUL_PENALTY 必須是 boolean，或 0–5 的整數")
            }
            points > 0
        }
        else -> throw ConfigException("$KEY_FOUL_PENALTY 必須是 boolean（true 或 false）")
    }

    private fun requireInteger(key: String, value: Any?): Int {
        val number = value as? Number ?: throw ConfigException("$key 必須是數字")
        val asDouble = number.toDouble()
        if (asDouble.isNaN() || asDouble.isInfinite() || asDouble != Math.floor(asDouble)) {
            throw ConfigException("$key 必須是整數")
        }
        if (asDouble < Int.MIN_VALUE || asDouble > Int.MAX_VALUE) {
            throw ConfigException("$key 超出允許範圍")
        }
        return asDouble.toInt()
    }

    private fun requireIntInRange(key: String, value: Any?, min: Int, max: Int): Int {
        val number = requireInteger(key, value)
        if (number < min || number > max) {
            throw ConfigException("$key 必須介於 $min 至 $max")
        }
        return number
    }

    private fun requireBankId(value: Any?): String {
        val raw = value as? String ?: throw ConfigException("bankId 必須是字串")
        val trimmed = raw.trim()
        if (trimmed.length > MAX_BANK_ID_LENGTH) {
            throw ConfigException("bankId 最多 $MAX_BANK_ID_LENGTH 個字元")
        }
        if (trimmed.any { it.isISOControl() }) {
            throw ConfigException("bankId 含有不合法字元")
        }
        return trimmed
    }

    private fun requireDifficulty(value: Any?): String {
        val raw = value as? String ?: throw ConfigException("difficulty 必須是字串")
        val normalized = raw.trim().lowercase(Locale.ROOT)
        if (normalized !in DIFFICULTY_OPTIONS) {
            throw ConfigException("difficulty 必須是 all、easy、medium 或 hard")
        }
        return normalized
    }

    private fun requireTurnSeconds(value: Any?): Int {
        val seconds = requireInteger("turnSeconds", value)
        if (seconds !in TURN_SECONDS_OPTIONS) {
            throw ConfigException("turnSeconds 必須是 30、60、90 或 120")
        }
        return seconds
    }

    private fun requireTeamNames(value: Any?): JSONArray {
        val array = value as? JSONArray ?: throw ConfigException("teamNames 必須是字串陣列")
        if (array.length() > MAX_TEAMS) {
            throw ConfigException("teamNames 最多 $MAX_TEAMS 隊")
        }
        val out = JSONArray()
        for (index in 0 until array.length()) {
            val item = array.opt(index) as? String
                ?: throw ConfigException("teamNames 的每一項都必須是字串")
            val name = item.trim()
            if (name.isEmpty()) throw ConfigException("隊名不可為空")
            if (name.length > MAX_TEAM_NAME_LENGTH) {
                throw ConfigException("隊名最多 $MAX_TEAM_NAME_LENGTH 個字元")
            }
            if (name.any { it.isISOControl() }) throw ConfigException("隊名含有不合法字元")
            out.put(name)
        }
        return out
    }

    private fun notifyConfigUpdated(configJson: String) {
        // U+2028 / U+2029 在 JSON 字串中合法，但在部分 JS 環境是換行字元；先跳脫再內嵌。
        val jsSafe = configJson
            .replace("\u2028", "\\u2028")
            .replace("\u2029", "\\u2029")
        mainHandler.post {
            try {
                onConfigUpdate(jsSafe)
            } catch (e: Throwable) {
                Log.w(TAG, "Config update callback failed", e)
            }
        }
    }

    // ---------------------------------------------------------------------
    // HTTP 伺服器
    // ---------------------------------------------------------------------

    private fun bindAndServe(pool: ExecutorService) {
        val socket = try {
            ServerSocket().apply {
                reuseAddress = true
                bind(InetSocketAddress(BIND_ADDRESS, PORT), 16)
            }
        } catch (e: Exception) {
            Log.w(TAG, "Local control server unavailable: cannot bind $BIND_ADDRESS:$PORT; continuing without it", e)
            synchronized(stateLock) {
                if (acceptThread === Thread.currentThread()) {
                    running = false
                    workers = null
                    acceptThread = null
                }
            }
            pool.shutdownNow()
            return
        }

        var stillRunning: Boolean
        synchronized(stateLock) {
            stillRunning = running && acceptThread === Thread.currentThread()
            if (stillRunning) serverSocket = socket
        }
        if (!stillRunning) {
            closeQuietly(socket)
            pool.shutdownNow()
            return
        }

        Log.i(TAG, "Local control server listening on $BIND_ADDRESS:$PORT (control: ${controlUrl().ifEmpty { "LAN IP unavailable" }})")

        try {
            while (isRunning()) {
                val client = try {
                    socket.accept()
                } catch (e: IOException) {
                    if (isRunning()) Log.w(TAG, "Local control server accept failed", e)
                    break
                } catch (e: SecurityException) {
                    Log.w(TAG, "Local control server accept denied", e)
                    break
                }
                synchronized(clientLock) { activeClients.add(client) }
                try {
                    pool.execute { handleClient(client) }
                } catch (_: RejectedExecutionException) {
                    synchronized(clientLock) { activeClients.remove(client) }
                    closeQuietly(client)
                    break
                }
            }
        } finally {
            closeQuietly(socket)
            synchronized(stateLock) {
                if (serverSocket === socket) serverSocket = null
                if (running && acceptThread === Thread.currentThread()) {
                    running = false
                    workers = null
                    acceptThread = null
                }
            }
            pool.shutdownNow()
        }
    }

    private fun handleClient(client: Socket) {
        try {
            client.soTimeout = SOCKET_TIMEOUT_MS
            try {
                client.tcpNoDelay = true
            } catch (_: Exception) {
                // 非致命，忽略。
            }
            val input = BufferedInputStream(client.getInputStream())
            val output = BufferedOutputStream(client.getOutputStream())
            val request = try {
                readRequest(input)
            } catch (e: HttpError) {
                sendError(output, e.status, e.message ?: "HTTP 請求錯誤")
                // 讓 413/431 等回應先送出，再短暫排空未讀的請求內容，避免客戶端只收到 RST。
                drainQuietly(client, input)
                return
            }
            try {
                route(request, output)
            } catch (e: HttpError) {
                sendError(output, e.status, e.message ?: "HTTP 請求錯誤")
            } catch (e: Exception) {
                Log.w(TAG, "Local request failed", e)
                sendError(output, 500, "伺服器內部錯誤")
            }
            output.flush()
        } catch (_: IOException) {
            // 用戶端中断，或 stop() 關閉了 socket：安靜結束。
        } catch (e: Exception) {
            Log.w(TAG, "Unexpected error handling local request", e)
        } finally {
            synchronized(clientLock) { activeClients.remove(client) }
            closeQuietly(client)
        }
    }

    private fun readRequest(input: InputStream): HttpRequest {
        val budget = intArrayOf(MAX_HEADER_BYTES)
        val requestLine = readHttpLine(input, budget)
            ?: throw HttpError(400, "連線未傳送 HTTP 請求")
        if (requestLine.isEmpty()) throw HttpError(400, "HTTP 請求行為空")

        val parts = requestLine.split(' ', limit = 3)
        if (parts.size != 3) throw HttpError(400, "HTTP 請求格式錯誤")
        val method = parts[0].uppercase(Locale.ROOT)
        val target = parts[1]
        if (method.isEmpty() || target.isEmpty() || !parts[2].startsWith("HTTP/")) {
            throw HttpError(400, "HTTP 請求格式錯誤")
        }

        val headers = HashMap<String, String>()
        while (true) {
            val line = readHttpLine(input, budget)
                ?: throw HttpError(400, "HTTP 標頭不完整")
            if (line.isEmpty()) break
            val colon = line.indexOf(':')
            if (colon <= 0) throw HttpError(400, "HTTP 標頭格式錯誤")
            val name = line.substring(0, colon).trim().lowercase(Locale.ROOT)
            val value = line.substring(colon + 1).trim()
            if (name.isEmpty()) throw HttpError(400, "HTTP 標頭格式錯誤")
            headers[name] = headers[name]?.let { "$it, $value" } ?: value
        }

        val transferEncoding = headers["transfer-encoding"]?.lowercase(Locale.ROOT)
        if (!transferEncoding.isNullOrEmpty() && transferEncoding != "identity") {
            throw HttpError(400, "不支援的 Transfer-Encoding")
        }

        val rawLength = headers["content-length"]
        val contentLength = if (rawLength.isNullOrEmpty()) {
            0L
        } else {
            rawLength.toLongOrNull()?.takeIf { it >= 0 }
                ?: throw HttpError(400, "Content-Length 無效")
        }
        if (contentLength > MAX_BODY_BYTES) {
            throw HttpError(413, "設定內容過大（上限 64 KB）")
        }

        val body = if (contentLength > 0L) {
            val bytes = ByteArray(contentLength.toInt())
            var offset = 0
            while (offset < bytes.size) {
                val read = input.read(bytes, offset, bytes.size - offset)
                if (read < 0) throw HttpError(400, "請求內容不完整")
                offset += read
            }
            bytes
        } else {
            ByteArray(0)
        }

        return HttpRequest(method, target, body)
    }

    /** 讀取一行 HTTP 文字（以 LF 結尾、去掉 CR），並共用 [budget] 限制標頭總大小。 */
    private fun readHttpLine(input: InputStream, budget: IntArray): String? {
        val buffer = ByteArrayOutputStream()
        while (true) {
            val b = input.read()
            if (b == -1) {
                if (buffer.size() == 0) return null
                break
            }
            budget[0] -= 1
            if (budget[0] < 0) throw HttpError(431, "HTTP 標頭過大")
            if (b == '\n'.code) break
            buffer.write(b)
        }
        var bytes = buffer.toByteArray()
        if (bytes.isNotEmpty() && bytes[bytes.size - 1] == '\r'.code.toByte()) {
            bytes = bytes.copyOf(bytes.size - 1)
        }
        return String(bytes, Charsets.UTF_8)
    }

    /**
     * 僅用於錯誤回應已送出後：以很短的時間排空尚未讀取的請求 body，避免 close() 因接收緩衝區
     * 仍有資料而送出 RST，讓客戶端收不到剛剛寫出的 413/431/400 回應。最多丟棄 128 KB。
     */
    private fun drainQuietly(socket: Socket, input: InputStream) {
        try {
            socket.soTimeout = DRAIN_TIMEOUT_MS
            val buffer = ByteArray(4096)
            var remaining = MAX_DRAIN_BYTES
            while (remaining > 0) {
                val read = input.read(buffer, 0, minOf(buffer.size, remaining))
                if (read < 0) break
                remaining -= read
            }
        } catch (_: Exception) {
            // 沒有更多資料或對方已關閉：直接結束。
        }
    }

    private fun route(request: HttpRequest, output: OutputStream) {
        val path = routePath(request.target)
        if (request.method != "GET" && request.method != "POST") {
            sendJson(
                output,
                405,
                errorBody("只支援 GET 與 POST"),
                listOf("Allow" to "GET, POST"),
            )
            return
        }

        when (path) {
            "/control" -> {
                if (request.method == "GET") {
                    sendResponse(
                        output,
                        200,
                        "text/html; charset=utf-8",
                        controlPage(),
                    )
                } else {
                    sendJson(
                        output,
                        405,
                        errorBody("/control 只支援 GET"),
                        listOf("Allow" to "GET"),
                    )
                }
            }

            "/api/config" -> {
                if (request.method == "GET") {
                    val json = getConfigJson()
                    sendResponse(
                        output,
                        200,
                        JSON_CONTENT_TYPE,
                        json.toByteArray(Charsets.UTF_8),
                    )
                } else {
                    handleSaveConfig(request, output)
                }
            }

            else -> sendJson(output, 404, errorBody("找不到此路徑"))
        }
    }

    private fun handleSaveConfig(request: HttpRequest, output: OutputStream) {
        if (request.body.isEmpty()) {
            sendJson(output, 400, errorBody("缺少設定 JSON"))
            return
        }
        val saved = try {
            persistConfig(String(request.body, Charsets.UTF_8))
        } catch (e: ConfigException) {
            sendJson(output, 400, errorBody(e.message ?: "設定無效"))
            return
        }
        val response = JSONObject()
            .put("ok", true)
            .put("config", saved)
        sendResponse(
            output,
            200,
            JSON_CONTENT_TYPE,
            response.toString().toByteArray(Charsets.UTF_8),
        )
    }

    private fun routePath(target: String): String {
        var raw = target
        if (raw.startsWith("http://", ignoreCase = true) || raw.startsWith("https://", ignoreCase = true)) {
            raw = try {
                java.net.URI(raw).rawPath ?: "/"
            } catch (_: Exception) {
                "/"
            }
        }
        raw = raw.substringBefore('?').substringBefore('#')
        return if (raw.isEmpty()) "/" else raw
    }

    private fun sendError(output: OutputStream, status: Int, message: String) {
        sendJson(output, status, errorBody(message))
        output.flush()
    }

    private fun errorBody(message: String): JSONObject =
        JSONObject().put("ok", false).put("error", message)

    private fun sendJson(
        output: OutputStream,
        status: Int,
        body: JSONObject,
        extraHeaders: List<Pair<String, String>> = emptyList(),
    ) {
        sendResponse(
            output,
            status,
            JSON_CONTENT_TYPE,
            body.toString().toByteArray(Charsets.UTF_8),
            extraHeaders,
        )
    }

    private fun sendResponse(
        output: OutputStream,
        status: Int,
        contentType: String,
        body: ByteArray,
        extraHeaders: List<Pair<String, String>> = emptyList(),
    ) {
        val header = buildString {
            append("HTTP/1.1 ").append(status).append(' ').append(reasonPhrase(status)).append("\r\n")
            append("Content-Type: ").append(contentType).append("\r\n")
            append("Content-Length: ").append(body.size).append("\r\n")
            append("Cache-Control: no-store\r\n")
            append("X-Content-Type-Options: nosniff\r\n")
            append("Referrer-Policy: no-referrer\r\n")
            for ((name, value) in extraHeaders) {
                append(name).append(": ").append(value).append("\r\n")
            }
            append("Connection: close\r\n\r\n")
        }
        output.write(header.toByteArray(Charsets.US_ASCII))
        output.write(body)
        output.flush()
    }

    private fun reasonPhrase(status: Int): String = when (status) {
        200 -> "OK"
        400 -> "Bad Request"
        404 -> "Not Found"
        405 -> "Method Not Allowed"
        413 -> "Payload Too Large"
        431 -> "Request Header Fields Too Large"
        500 -> "Internal Server Error"
        else -> "Error"
    }

    private fun controlPage(): ByteArray = cachedControlPage

    // ---------------------------------------------------------------------
    // 區網 IPv4 偵測
    // ---------------------------------------------------------------------

    /** 優先挑 Wi-Fi／Ethernet 的私有 IPv4，排除 loopback 與 link-local（169.254.x.x）。 */
    private fun findLanIpv4(): String? {
        return try {
            val interfaces = NetworkInterface.getNetworkInterfaces() ?: return null
            var bestRank = Int.MAX_VALUE
            var bestAddress: String? = null
            for (iface in Collections.list(interfaces)) {
                val rank = interfaceRank(iface.name.lowercase(Locale.ROOT))
                if (rank == UNUSABLE_INTERFACE_RANK) continue
                if (!iface.isUp || iface.isLoopback) continue
                for (address in Collections.list(iface.inetAddresses)) {
                    if (address !is Inet4Address) continue
                    if (address.isLoopbackAddress || address.isLinkLocalAddress ||
                        address.isAnyLocalAddress || address.isMulticastAddress
                    ) {
                        continue
                    }
                    val host = address.hostAddress?.trim().orEmpty()
                    if (host.isEmpty() || host.startsWith("127.") || host.startsWith("169.254.")) continue
                    if (rank < bestRank) {
                        bestRank = rank
                        bestAddress = host
                    }
                }
            }
            bestAddress
        } catch (e: Exception) {
            Log.w(TAG, "Unable to enumerate LAN IPv4 addresses", e)
            null
        }
    }

    private fun interfaceRank(name: String): Int = when {
        name.startsWith("rmnet") || name.startsWith("ccmni") || name.startsWith("p2p") ||
            name.startsWith("tun") || name.startsWith("tap") || name.startsWith("ppp") ||
            name.startsWith("dummy") || name.startsWith("sit") || name.startsWith("ip6tnl") ||
            name.startsWith("v4-") -> UNUSABLE_INTERFACE_RANK

        name.startsWith("wlan") || name.startsWith("wifi") || name.startsWith("wl") -> 0
        name.startsWith("eth") || name.startsWith("en") -> 1
        name.startsWith("rndis") || name.startsWith("usb") -> 2
        else -> 3
    }

    // ---------------------------------------------------------------------
    // WebView JS Bridge：window.BeastTvLocal
    // ---------------------------------------------------------------------

    /** 掛載給 WebView 的 `window.BeastTvLocal`；方法在 JavaBridge 執行緒被呼叫。 */
    inner class JsBridge {
        @JavascriptInterface
        fun getControlUrl(): String = this@LocalControlServer.controlUrl()

        @JavascriptInterface
        fun getConfigJson(): String = this@LocalControlServer.getConfigJson()

        @JavascriptInterface
        fun saveConfigJson(json: String): Boolean = this@LocalControlServer.saveConfigJson(json)
    }

    // ---------------------------------------------------------------------
    // 資料型別與常數
    // ---------------------------------------------------------------------

    private data class HttpRequest(
        val method: String,
        val target: String,
        val body: ByteArray,
    )

    private class HttpError(val status: Int, override val message: String) : Exception(message)

    private class ConfigException(message: String) : Exception(message)

    private object WorkerThreadFactory : ThreadFactory {
        private val sequence = AtomicInteger(1)
        override fun newThread(runnable: Runnable): Thread =
            Thread(runnable, "beasttv-control-worker-${sequence.getAndIncrement()}").apply {
                isDaemon = true
            }
    }

    private val cachedControlPage: ByteArray by lazy(LazyThreadSafetyMode.SYNCHRONIZED) {
        try {
            appContext.resources.openRawResource(R.raw.control_page).use { it.readBytes() }
        } catch (e: Exception) {
            Log.w(TAG, "Unable to read control page resource", e)
            FALLBACK_HTML.toByteArray(Charsets.UTF_8)
        }
    }

    companion object {
        private const val TAG = "BeastTvControl"

        /** 區網設定伺服器監聽的埠口。 */
        const val PORT = 8787
        private const val BIND_ADDRESS = "0.0.0.0"
        private const val WORKER_THREAD_COUNT = 4
        private const val SOCKET_TIMEOUT_MS = 10_000
        private const val DRAIN_TIMEOUT_MS = 200
        private const val MAX_DRAIN_BYTES = 128 * 1024

        /** 單次設定請求 body 上限（64 KB）。 */
        const val MAX_BODY_BYTES = 64 * 1024
        private const val MAX_HEADER_BYTES = 16 * 1024

        private const val PREFS_NAME = "beasttv_local_config"
        private const val KEY_CONFIG = "config_json"

        private const val JSON_CONTENT_TYPE = "application/json; charset=utf-8"

        private const val KEY_SOUND_ON = "soundOn"
        private const val KEY_BANK_ID = "bankId"
        private const val KEY_DIFFICULTY = "difficulty"
        private const val KEY_TURN_SECONDS = "turnSeconds"
        private const val KEY_ROUNDS = "rounds"
        private const val KEY_SKIP_LIMIT = "skipLimit"
        private const val KEY_FOUL_PENALTY = "foulPenalty"
        private const val KEY_TEAM_COUNT = "teamCount"
        private const val KEY_TEAM_NAMES = "teamNames"

        private val CONFIG_KEYS = listOf(
            KEY_SOUND_ON,
            KEY_BANK_ID,
            KEY_DIFFICULTY,
            KEY_TURN_SECONDS,
            KEY_ROUNDS,
            KEY_SKIP_LIMIT,
            KEY_FOUL_PENALTY,
            KEY_TEAM_COUNT,
            KEY_TEAM_NAMES,
        )

        private val DIFFICULTY_OPTIONS = setOf("all", "easy", "medium", "hard")
        private val TURN_SECONDS_OPTIONS = setOf(30, 60, 90, 120)
        private const val MAX_BANK_ID_LENGTH = 64
        /** 與 TV 端 `normalizeTeamNames` 的 12 字上限對齊，避免手機存得下但電視被截短。 */
        private const val MAX_TEAM_NAME_LENGTH = 12
        private const val MAX_TEAMS = 4
        private const val UNUSABLE_INTERFACE_RANK = Int.MAX_VALUE

        /** 尚未儲存任何設定時的預設值，與手機設定頁的初始表單一致。 */
        private fun defaultConfig(): JSONObject = JSONObject().apply {
            put(KEY_SOUND_ON, true)
            put(KEY_BANK_ID, "hk-tw-food")
            put(KEY_DIFFICULTY, "all")
            put(KEY_TURN_SECONDS, 90)
            put(KEY_ROUNDS, 2)
            put(KEY_SKIP_LIMIT, 3)
            put(KEY_FOUL_PENALTY, true)
            put(KEY_TEAM_COUNT, 2)
            put(
                KEY_TEAM_NAMES,
                JSONArray().put("兔兔隊").put("棕熊隊"),
            )
        }

        private fun closeQuietly(closeable: java.io.Closeable?) {
            try {
                closeable?.close()
            } catch (_: Exception) {
                // 忽略關閉錯誤。
            }
        }

        private val FALLBACK_HTML = """
            <!DOCTYPE html>
            <html lang="zh-Hant">
            <head>
              <meta charset="utf-8">
              <meta name="viewport" content="width=device-width, initial-scale=1">
              <title>百獸台 · 手機設定</title>
            </head>
            <body style="font-family: sans-serif; background: #0f0b09; color: #fbf1e2; padding: 24px;">
              <h1>百獸台 · 手機設定</h1>
              <p>設定頁載入失敗，請確認 APK 完整後重新安裝。</p>
            </body>
            </html>
        """.trimIndent()
    }
}
