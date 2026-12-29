package com.example.cardreader.lan

import android.content.Context
import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject
import java.io.BufferedInputStream
import java.io.BufferedOutputStream
import java.io.ByteArrayOutputStream
import java.io.EOFException
import java.io.IOException
import java.io.InputStream
import java.net.InetSocketAddress
import java.net.ServerSocket
import java.net.Socket
import java.net.URI
import java.net.URLDecoder
import java.security.MessageDigest
import java.util.Locale
import java.util.concurrent.Callable
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.ScheduledExecutorService
import java.util.concurrent.ThreadPoolExecutor
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicInteger

/**
 * Máy chủ HTTP/1.1 nội bộ nhẹ và an toàn đa luồng phục vụ Web Portal điều khiển LAN (`http://diemdanh.local:8888`),
 * trung tâm điều phối cụm nhiều TV Box (Fleet Hub) và Transparent LAN Reverse Proxy xuyên thiết bị.
 */
class LanHttpServer(
    private val port: Int = LanConstants.DEFAULT_HTTP_PORT,
    private val configProvider: () -> AppConfig,
    private val dispatcher: LanCommandDispatcher,
    private val assetLoader: (String) -> ByteArray?,
    private val peerController: LanPeerController = object : LanPeerController {},
    private val allowLoopbackPeersForTest: Boolean = false,
    private val manualPeersProvider: () -> Set<String> = { emptySet() },
    private val manualPeersSaver: (Set<String>) -> Unit = {},
    private val offlineCardsProvider: () -> List<com.example.cardreader.PendingOfflineCard> = { emptyList() }
) {

    /**
     * Constructor tiện lợi cho môi trường Android thực tế, tự động đọc cấu hình từ [AppConfigStore]
     * và nạp tài nguyên Web UI từ thư mục `assets/lan_portal/`.
     */
    constructor(
        context: Context,
        configStore: AppConfigStore,
        dispatcher: LanCommandDispatcher,
        port: Int = LanConstants.DEFAULT_HTTP_PORT,
        peerController: LanPeerController = object : LanPeerController {}
    ) : this(
        port = port,
        configProvider = configStore::load,
        dispatcher = dispatcher,
        assetLoader = createAndroidAssetLoader(context),
        peerController = peerController,
        allowLoopbackPeersForTest = false,
        manualPeersProvider = configStore::loadManualPeerEndpoints,
        manualPeersSaver = configStore::saveManualPeerEndpoints,
        offlineCardsProvider = { com.example.cardreader.OfflineCardQueue.getInstance(context).snapshotAllCards() }
    )

    companion object {
        private const val MAX_HEADER_BYTES = 32 * 1024
        private const val MAX_BODY_BYTES = 2 * 1024 * 1024
        private const val SOCKET_READ_TIMEOUT_MS = 15_000
        private const val WS_IDLE_TIMEOUT_MS = 45_000
        private const val WS_GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11"
        private const val BATCH_CONCURRENCY = 24
        private const val MAX_FAILED_PIN_ATTEMPTS = 8
        private const val PIN_LOCKOUT_DURATION_MS = 5 * 60_000L

        private val PROXYABLE_API_PATHS = setOf(
            "/api/status",
            "/api/screenshot",
            "/api/health",
            "/api/config",
            "/api/action",
            "/api/card-scan",
            "/api/rfid/scan",
            "/api/web/navigate",
            "/api/web/login",
            "/api/update/check",
            "/api/update/install",
            "/api/offline-cards",
            "/api/offline-cards/csv",
            "/api/backup/export",
            "/api/backup/import"
        )

        private val ALLOWED_BATCH_ENDPOINTS = setOf(
            "/api/action",
            "/api/card-scan",
            "/api/update/check",
            "/api/update/install",
            "/api/config"
        )

        private const val DEFAULT_FAVICON_SVG =
            """<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" fill="none"><rect width="64" height="64" rx="15" fill="#1D4ED8"/><rect x="11" y="18" width="32" height="28" rx="5" fill="#FFFFFF"/><rect x="16" y="24" width="9" height="7" rx="1.8" fill="#2563EB"/><rect x="16" y="35" width="20" height="3" rx="1.5" fill="#93C5FD"/><rect x="16" y="40" width="13" height="2.6" rx="1.3" fill="#BFDBFE"/><path d="M47 26.5C49.4 28.9 49.4 35.1 47 37.5" stroke="#FFFFFF" stroke-width="2.6" stroke-linecap="round"/><path d="M51.5 22.5C55.6 26.8 55.6 37.2 51.5 41.5" stroke="#93C5FD" stroke-width="2.6" stroke-linecap="round"/></svg>"""

        private fun createAndroidAssetLoader(context: Context): (String) -> ByteArray? {
            val appContext = context.applicationContext
            return { relativePath ->
                val cleanRel = relativePath.trim().trimStart('/')
                if (cleanRel.isEmpty() || cleanRel.contains("..")) {
                    null
                } else {
                    try {
                        appContext.assets.open("lan_portal/$cleanRel").use { it.readBytes() }
                    } catch (_: Throwable) {
                        null
                    }
                }
            }
        }
    }

    private val running = AtomicBoolean(false)
    private val workerCounter = AtomicInteger(1)
    private val batchWorkerCounter = AtomicInteger(1)
    private val activeSockets: MutableSet<Socket> =
        java.util.Collections.newSetFromMap(ConcurrentHashMap<Socket, Boolean>())
    private val wsClients: MutableSet<LanWsSession> =
        java.util.Collections.newSetFromMap(ConcurrentHashMap<LanWsSession, Boolean>())
    private val wsDebounceScheduled = AtomicBoolean(false)

    @Volatile
    private var lastWsBroadcastSig: String = ""

    @Volatile
    private var wsScheduler: ScheduledExecutorService? = null

    private val hubLiveListener: () -> Unit = {
        scheduleDebouncedWsBroadcast()
    }

    private val configLiveListener: (AppConfig) -> Unit = {
        scheduleDebouncedWsBroadcast()
    }

    @Volatile
    private var serverSocket: ServerSocket? = null

    @Volatile
    private var acceptThread: Thread? = null

    @Volatile
    private var clientExecutor: ExecutorService? = null

    @Volatile
    private var batchExecutor: ThreadPoolExecutor? = null

    /**
     * Cổng thực tế mà máy chủ đang lắng nghe (hữu ích khi truyền `port = 0` trong kiểm thử JUnit).
     */
    @Volatile
    var boundPort: Int = port
        private set

    private data class ParsedHttpRequest(
        val method: String,
        val rawPath: String,
        val cleanPath: String,
        val queryString: String,
        val httpVersion: String,
        val headers: Map<String, String>,
        val bodyBytes: ByteArray,
        val bodyText: String,
        val remoteIp: String = ""
    )

    private class HttpParseException(
        val statusCode: Int,
        val errorCode: String,
        override val message: String
    ) : Exception(message)

    /**
     * Mở cổng `0.0.0.0:port` và bắt đầu vòng lặp phục vụ kết nối HTTP từ mạng LAN.
     */
    @Synchronized
    fun start(): Boolean {
        if (isRunning()) return true

        return try {
            val socket = ServerSocket().apply {
                reuseAddress = true
                bind(InetSocketAddress("0.0.0.0", port), 512)
            }
            serverSocket = socket
            boundPort = socket.localPort

            val pool = ThreadPoolExecutor(
                4,
                64,
                30L,
                TimeUnit.SECONDS,
                LinkedBlockingQueue()
            ) { runnable ->
                Thread(
                    runnable,
                    "CardReader-HTTP-Worker-${workerCounter.getAndIncrement()}"
                ).apply {
                    isDaemon = true
                }
            }.apply {
                allowCoreThreadTimeOut(true)
            }
            clientExecutor = pool

            val batchPool = ThreadPoolExecutor(
                BATCH_CONCURRENCY,
                BATCH_CONCURRENCY,
                30L,
                TimeUnit.SECONDS,
                LinkedBlockingQueue()
            ) { runnable ->
                Thread(
                    runnable,
                    "CardReader-Batch-Worker-${batchWorkerCounter.getAndIncrement()}"
                ).apply {
                    isDaemon = true
                }
            }.apply {
                allowCoreThreadTimeOut(true)
            }
            batchExecutor = batchPool

            running.set(true)

            val wsExec = Executors.newSingleThreadScheduledExecutor { r ->
                Thread(r, "CardReader-LAN-WS-Push").apply { isDaemon = true }
            }
            wsScheduler = wsExec
            wsExec.scheduleWithFixedDelay({ pingAllWsClients() }, 18L, 18L, TimeUnit.SECONDS)
            AppStateHub.addStateListener(hubLiveListener)
            AppConfigStore.addListener(configLiveListener)

            AppStateHub.httpPort = boundPort
            AppStateHub.updateNetwork { it.copy(httpRunning = true) }

            val acceptor = Thread(
                { runAcceptLoop(socket, pool) },
                "CardReader-HTTP-Acceptor"
            ).apply {
                isDaemon = true
            }
            acceptThread = acceptor
            acceptor.start()

            AppStateHub.log("INFO", "Máy chủ điều khiển LAN đang lắng nghe trên cổng $boundPort.")
            true
        } catch (e: Throwable) {
            running.set(false)
            try {
                serverSocket?.close()
            } catch (_: Throwable) {
            }
            serverSocket = null
            try {
                batchExecutor?.shutdownNow()
            } catch (_: Throwable) {
            }
            batchExecutor = null
            AppStateHub.updateNetwork { it.copy(httpRunning = false) }
            AppStateHub.log(
                "ERROR",
                "Không thể mở cổng HTTP $port (${e.javaClass.simpleName}: ${e.message ?: "lỗi không xác định"})."
            )
            false
        }
    }

    /**
     * Dừng máy chủ HTTP LAN và đóng toàn bộ kết nối đang mở một cách an toàn.
     */
    @Synchronized
    fun stop() {
        val wasRunning = running.getAndSet(false)
        AppStateHub.removeStateListener(hubLiveListener)
        AppConfigStore.removeListener(configLiveListener)

        for (ws in wsClients) {
            ws.closeQuietly()
        }
        wsClients.clear()

        try {
            wsScheduler?.shutdownNow()
        } catch (_: Throwable) {
        }
        wsScheduler = null

        try {
            serverSocket?.close()
        } catch (_: Throwable) {
        }
        serverSocket = null

        for (client in activeSockets) {
            try {
                client.close()
            } catch (_: Throwable) {
            }
        }
        activeSockets.clear()

        try {
            acceptThread?.interrupt()
        } catch (_: Throwable) {
        }
        acceptThread = null

        try {
            batchExecutor?.shutdownNow()
        } catch (_: Throwable) {
        }
        batchExecutor = null

        try {
            clientExecutor?.shutdownNow()
        } catch (_: Throwable) {
        }
        clientExecutor = null

        AppStateHub.updateNetwork { it.copy(httpRunning = false) }
        if (wasRunning) {
            AppStateHub.log("INFO", "Đã dừng máy chủ HTTP LAN (cổng $boundPort).")
        }
    }

    /**
     * Kiểm tra máy chủ HTTP có đang lắng nghe hợp lệ hay không.
     */
    fun isRunning(): Boolean {
        val socket = serverSocket
        return running.get() && socket != null && !socket.isClosed
    }

    private fun runAcceptLoop(socket: ServerSocket, executor: ExecutorService) {
        while (running.get() && !socket.isClosed && !Thread.currentThread().isInterrupted) {
            val client = try {
                socket.accept()
            } catch (_: Throwable) {
                if (!running.get() || socket.isClosed) break
                continue
            }

            try {
                client.soTimeout = SOCKET_READ_TIMEOUT_MS
                client.tcpNoDelay = true
                activeSockets.add(client)
                executor.execute {
                    try {
                        handleClientConnection(client)
                    } finally {
                        activeSockets.remove(client)
                        closeQuietly(client)
                    }
                }
            } catch (_: Throwable) {
                activeSockets.remove(client)
                closeQuietly(client)
            }
        }
    }

    private data class PinFailWindow(val count: Int, val resetAtMs: Long)
    private val pinFailByIp = ConcurrentHashMap<String, PinFailWindow>()

    private fun checkPinLockoutRemainingSec(remoteIp: String): Long {
        if (remoteIp.isBlank()) return 0L
        val win = pinFailByIp[remoteIp] ?: return 0L
        val now = System.currentTimeMillis()
        if (now >= win.resetAtMs) {
            pinFailByIp.remove(remoteIp)
            return 0L
        }
        return if (win.count >= MAX_FAILED_PIN_ATTEMPTS) ((win.resetAtMs - now + 999L) / 1000L).coerceAtLeast(1L) else 0L
    }

    private fun recordPinAttempt(remoteIp: String, success: Boolean) {
        if (remoteIp.isBlank()) return
        if (success) {
            pinFailByIp.remove(remoteIp)
            return
        }
        val now = System.currentTimeMillis()
        val prev = pinFailByIp[remoteIp]
        val nextCount = if (prev == null || now >= prev.resetAtMs) 1 else (prev.count + 1)
        val nextReset = if (prev == null || now >= prev.resetAtMs) (now + PIN_LOCKOUT_DURATION_MS) else prev.resetAtMs
        if (pinFailByIp.size > 256) pinFailByIp.entries.removeAll { it.value.resetAtMs <= now }
        pinFailByIp[remoteIp] = PinFailWindow(nextCount, nextReset)
    }

    private fun isTrustedEcosystemOrigin(rawOrigin: String): Boolean {
        val h = try { URI(rawOrigin).host?.lowercase(Locale.ROOT).orEmpty() } catch (_: Throwable) { "" }
        return h == "dontrahs.com" || h.endsWith(".dontrahs.com") ||
            h == "diemdanhhs.com" || h.endsWith(".diemdanhhs.com") ||
            h == "paluzz.com" || h.endsWith(".paluzz.com") ||
            h == "cmis.io.vn" || h.endsWith(".cmis.io.vn")
    }

    private fun isCrossOriginCsrfBlocked(request: ParsedHttpRequest, allowTrustedRfid: Boolean = false): Boolean {
        val rawOrigin = request.headers["origin"]?.trim().orEmpty()
        if (rawOrigin.isEmpty() || rawOrigin.equals("null", ignoreCase = true)) return false
        if (allowTrustedRfid && isTrustedEcosystemOrigin(rawOrigin)) return false
        val originHostPort = try {
            val u = URI(rawOrigin)
            if (u.port > 0) "${u.host}:${u.port}".lowercase(Locale.ROOT) else u.host.orEmpty().lowercase(Locale.ROOT)
        } catch (_: Throwable) {
            return true
        }
        val reqHost = request.headers["host"]?.trim()?.lowercase(Locale.ROOT).orEmpty()
        if (reqHost.isNotEmpty() && (originHostPort == reqHost || originHostPort.substringBefore(':') == reqHost.substringBefore(':'))) {
            return false
        }
        return originHostPort != "cmis.io.vn" && !originHostPort.endsWith(".cmis.io.vn")
    }

    private fun handleClientConnection(socket: Socket) {
        val input = BufferedInputStream(socket.getInputStream(), 8192)
        val output = BufferedOutputStream(socket.getOutputStream(), 8192)
        val remoteIp = socket.inetAddress?.hostAddress.orEmpty()
        var upgradedToWebSocket = false

        try {
            val request = readHttpRequest(input, remoteIp) ?: return
            if (isWebSocketUpgradeRequest(request)) {
                if (isCrossOriginCsrfBlocked(request)) {
                    sendJsonSafe(output, 403, JSONObject().put("ok", false).put("error", "CSRF_ORIGIN_BLOCKED").put("message", "Từ chối kết nối WebSocket chéo miền."))
                    return
                }
                upgradedToWebSocket = true
                handleWebSocketSession(socket, input, output, request)
                return
            }
            routeRequest(request, output)
        } catch (parseErr: HttpParseException) {
            val errJson = JSONObject().apply {
                put("ok", false)
                put("error", parseErr.errorCode)
                put("message", parseErr.message)
            }
            sendJsonSafe(output, parseErr.statusCode, errJson)
        } catch (_: Throwable) {
            if (!upgradedToWebSocket) {
                val errJson = JSONObject().apply {
                    put("ok", false)
                    put("error", "INTERNAL_ERROR")
                    put("message", "Lỗi xử lý yêu cầu nội bộ trên thiết bị.")
                }
                sendJsonSafe(output, 500, errJson)
            }
        } finally {
            if (!upgradedToWebSocket) {
                try {
                    output.flush()
                } catch (_: Throwable) {
                }
                try {
                    socket.shutdownOutput()
                } catch (_: Throwable) {
                }
            }
        }
    }

    /**
     * Đọc HTTP/1.1 request trực tiếp từ [BufferedInputStream] (tuyệt đối không trộn `BufferedReader`)
     * để bảo toàn chính xác từng byte UTF-8 của phần JSON body.
     */
    private fun readHttpRequest(input: BufferedInputStream, remoteIp: String = ""): ParsedHttpRequest? {
        val headerBuffer = ByteArrayOutputStream(1024)
        while (true) {
            val b = input.read()
            if (b == -1) {
                if (headerBuffer.size() == 0) {
                    // Trình duyệt mở kết nối preconnect rồi đóng mà không gửi dữ liệu
                    return null
                }
                throw HttpParseException(400, "BAD_REQUEST", "Yêu cầu HTTP chưa hoàn chỉnh.")
            }

            headerBuffer.write(b)
            val currentSize = headerBuffer.size()
            if (currentSize > MAX_HEADER_BYTES) {
                throw HttpParseException(431, "HEADER_TOO_LARGE", "Phần tiêu đề HTTP vượt quá giới hạn 16KB.")
            }

            if (endsWithHeaderTerminator(headerBuffer)) {
                break
            }
        }

        val rawHeaderText = headerBuffer.toString(Charsets.ISO_8859_1.name())
        val lines = rawHeaderText
            .split('\n')
            .map { it.trimEnd('\r') }

        val requestLine = lines.firstOrNull()?.trim().orEmpty()
        if (requestLine.isEmpty()) {
            throw HttpParseException(400, "BAD_REQUEST", "Dòng yêu cầu HTTP trống.")
        }

        val requestParts = requestLine.split(Regex("\\s+"), limit = 3)
        if (requestParts.size < 2) {
            throw HttpParseException(400, "BAD_REQUEST", "Định dạng dòng yêu cầu HTTP không hợp lệ.")
        }

        val method = requestParts[0].uppercase(Locale.ROOT)
        val rawTarget = requestParts[1]
        val httpVersion = if (requestParts.size >= 3) requestParts[2] else "HTTP/1.1"

        val queryIdx = rawTarget.indexOf('?')
        val rawPath = if (queryIdx >= 0) rawTarget.substring(0, queryIdx) else rawTarget
        val queryString = if (queryIdx >= 0) rawTarget.substring(queryIdx + 1) else ""
        val cleanPath = sanitizePath(rawPath)
            ?: throw HttpParseException(400, "BAD_PATH", "Đường dẫn truy cập không hợp lệ.")

        val headers = LinkedHashMap<String, String>()
        for (i in 1 until lines.size) {
            val line = lines[i]
            if (line.isEmpty()) break
            val colonIdx = line.indexOf(':')
            if (colonIdx > 0) {
                val key = line.substring(0, colonIdx).trim().lowercase(Locale.ROOT)
                val value = line.substring(colonIdx + 1).trim()
                headers[key] = value
            }
        }

        val transferEncoding = headers["transfer-encoding"]?.lowercase(Locale.ROOT).orEmpty()
        val bodyBytes: ByteArray = when {
            transferEncoding.contains("chunked") -> {
                readChunkedBody(input)
            }
            headers.containsKey("content-length") -> {
                val contentLength = headers["content-length"]?.toLongOrNull()
                    ?: throw HttpParseException(400, "BAD_CONTENT_LENGTH", "Giá trị Content-Length không hợp lệ.")
                if (contentLength < 0L) {
                    throw HttpParseException(400, "BAD_CONTENT_LENGTH", "Giá trị Content-Length âm không hợp lệ.")
                }
                if (contentLength > MAX_BODY_BYTES) {
                    throw HttpParseException(413, "PAYLOAD_TOO_LARGE", "Dữ liệu gửi lên vượt quá giới hạn 2MB.")
                }
                readFixedLengthBody(input, contentLength.toInt())
            }
            else -> ByteArray(0)
        }

        val bodyText = if (bodyBytes.isEmpty()) "" else String(bodyBytes, Charsets.UTF_8)
        return ParsedHttpRequest(
            method = method,
            rawPath = rawPath,
            cleanPath = cleanPath,
            queryString = queryString,
            httpVersion = httpVersion,
            headers = headers,
            bodyBytes = bodyBytes,
            bodyText = bodyText,
            remoteIp = remoteIp
        )
    }

    private fun endsWithHeaderTerminator(buffer: ByteArrayOutputStream): Boolean {
        val bytes = buffer.toByteArray()
        val n = bytes.size
        if (n >= 4 &&
            bytes[n - 4] == '\r'.code.toByte() &&
            bytes[n - 3] == '\n'.code.toByte() &&
            bytes[n - 2] == '\r'.code.toByte() &&
            bytes[n - 1] == '\n'.code.toByte()
        ) {
            return true
        }
        if (n >= 2 &&
            bytes[n - 2] == '\n'.code.toByte() &&
            bytes[n - 1] == '\n'.code.toByte()
        ) {
            return true
        }
        return false
    }

    private fun readFixedLengthBody(input: BufferedInputStream, length: Int): ByteArray {
        if (length == 0) return ByteArray(0)
        val buffer = ByteArray(length)
        var offset = 0
        while (offset < length) {
            val readCount = input.read(buffer, offset, length - offset)
            if (readCount == -1) {
                throw HttpParseException(400, "INCOMPLETE_BODY", "Kết nối bị ngắt trước khi nhận đủ dữ liệu.")
            }
            offset += readCount
        }
        return buffer
    }

    private fun readChunkedBody(input: BufferedInputStream): ByteArray {
        val out = ByteArrayOutputStream()
        while (true) {
            val sizeLine = readAsciiLine(input, 128)
                ?: throw HttpParseException(400, "BAD_CHUNK", "Định dạng chunked không hợp lệ.")
            val cleanHex = sizeLine.substringBefore(';').trim()
            val chunkSize = cleanHex.toIntOrNull(16)
                ?: throw HttpParseException(400, "BAD_CHUNK", "Kích thước chunk không hợp lệ.")
            if (chunkSize < 0) {
                throw HttpParseException(400, "BAD_CHUNK", "Kích thước chunk âm.")
            }
            if (chunkSize == 0) {
                // Đọc dòng trống kết thúc trailer
                readAsciiLine(input, 128)
                break
            }
            if (out.size() + chunkSize > MAX_BODY_BYTES) {
                throw HttpParseException(413, "PAYLOAD_TOO_LARGE", "Dữ liệu gửi lên vượt quá giới hạn 2MB.")
            }
            val chunkBytes = readFixedLengthBody(input, chunkSize)
            out.write(chunkBytes)
            // Tiêu thụ CRLF sau mỗi chunk
            readAsciiLine(input, 16)
        }
        return out.toByteArray()
    }

    private fun readAsciiLine(input: BufferedInputStream, maxLen: Int): String? {
        val lineBuf = ByteArrayOutputStream()
        while (true) {
            val b = input.read()
            if (b == -1) return if (lineBuf.size() == 0) null else lineBuf.toString(Charsets.ISO_8859_1.name())
            if (b == '\n'.code) {
                return lineBuf.toString(Charsets.ISO_8859_1.name()).trimEnd('\r')
            }
            lineBuf.write(b)
            if (lineBuf.size() > maxLen) return null
        }
    }

    private fun sanitizePath(rawPath: String): String? {
        if (rawPath.isEmpty()) return "/"
        val decoded = try {
            URLDecoder.decode(rawPath.replace("+", "%2B"), Charsets.UTF_8.name())
        } catch (_: Throwable) {
            rawPath
        }
        if (decoded.contains('\u0000') || decoded.contains('\\')) return null

        val segments = decoded.split('/')
        if (segments.any { it == ".." }) return null

        return "/" + segments.filter { it.isNotEmpty() && it != "." }.joinToString("/")
    }

    private fun routeRequest(request: ParsedHttpRequest, output: BufferedOutputStream) {
        val method = request.method
        val path = request.cleanPath

        if (method == "OPTIONS") {
            val allowOrigin = resolveSafeCorsOrigin(request)
            sendResponse(
                output = output,
                statusCode = 204,
                contentType = null,
                body = ByteArray(0),
                headOnly = false,
                extraHeaders = if (allowOrigin.isNotEmpty()) mapOf(
                    "Access-Control-Allow-Origin" to allowOrigin,
                    "Access-Control-Allow-Methods" to "GET, POST, OPTIONS",
                    "Access-Control-Allow-Headers" to "Content-Type, X-Admin-Pin, X-Target-Peer"
                ) else emptyMap()
            )
            return
        }

        if (method == "POST" && isCrossOriginCsrfBlocked(request, allowTrustedRfid = (path == "/api/rfid/scan"))) {
            sendJson(
                output,
                403,
                JSONObject()
                    .put("ok", false)
                    .put("error", "CSRF_ORIGIN_BLOCKED")
                    .put("message", "Từ chối yêu cầu chéo trang không hợp lệ (LAN CSRF Protection).")
            )
            return
        }

        val isGetOrHead = method == "GET" || method == "HEAD"
        val headOnly = method == "HEAD"

        // 1. Các endpoint điều phối cụm đa thiết bị (luôn xử lý cục bộ trên Hub, không proxy)
        if (isGetOrHead) {
            when (path) {
                "/api/lan/identity" -> {
                    val currentConfig = configProvider()
                    val identityJson = AppStateHub.buildIdentityJson(currentConfig).apply {
                        put("port", boundPort)
                    }
                    sendJson(output, 200, identityJson, headOnly)
                    return
                }
                "/api/peers" -> {
                    val currentConfig = configProvider()
                    val peersJson = buildPeersResponseJson(currentConfig)
                    sendJson(output, 200, peersJson, headOnly)
                    return
                }
            }
        }

        if (method == "POST") {
            when (path) {
                "/api/peers/scan" -> {
                    handlePeersScan(request, output)
                    return
                }
                "/api/peers/manual" -> {
                    handlePeersManualAdd(request, output)
                    return
                }
                "/api/peers/remove" -> {
                    handlePeersRemove(request, output)
                    return
                }
                "/api/peers/batch" -> {
                    handlePeersBatch(request, output)
                    return
                }
            }
        }

        // 2. Kiểm tra Transparent LAN Reverse Proxy cho các API điều khiển & giám sát từng thiết bị
        if ((isGetOrHead || method == "POST") && path in PROXYABLE_API_PATHS) {
            if (tryProxyRequestIfTargetingRemotePeer(request, headOnly, output)) {
                return
            }
        }

        // 3. Phục vụ tài nguyên tĩnh và API cục bộ của chính TV Box này
        if (isGetOrHead) {
            when (path) {
                "/", "/index.html" -> {
                    serveAssetOr404("index.html", "text/html; charset=utf-8", headOnly, output)
                    return
                }
                "/styles.css" -> {
                    serveAssetOr404("styles.css", "text/css; charset=utf-8", headOnly, output)
                    return
                }
                "/app.js" -> {
                    serveAssetOr404("app.js", "application/javascript; charset=utf-8", headOnly, output)
                    return
                }
                "/favicon.svg" -> {
                    val customSvg = assetLoader("favicon.svg")
                    sendResponse(
                        output = output,
                        statusCode = 200,
                        contentType = "image/svg+xml; charset=utf-8",
                        body = customSvg ?: DEFAULT_FAVICON_SVG.toByteArray(Charsets.UTF_8),
                        headOnly = headOnly
                    )
                    return
                }
                "/favicon.ico" -> {
                    val customIcon = assetLoader("favicon.ico")
                    if (customIcon != null) {
                        sendResponse(output, 200, "image/x-icon", customIcon, headOnly)
                    } else {
                        sendResponse(
                            output = output,
                            statusCode = 200,
                            contentType = "image/svg+xml; charset=utf-8",
                            body = DEFAULT_FAVICON_SVG.toByteArray(Charsets.UTF_8),
                            headOnly = headOnly
                        )
                    }
                    return
                }
                "/api/health" -> {
                    val health = JSONObject().apply {
                        put("ok", true)
                        put("hostname", AppStateHub.mdnsHostname)
                        put("port", boundPort)
                    }
                    sendJson(output, 200, health, headOnly)
                    return
                }
                "/api/status" -> {
                    val currentConfig = configProvider()
                    val statusJson = AppStateHub.buildStatusJson(currentConfig).apply {
                        put("port", boundPort)
                    }
                    sendJson(output, 200, statusJson, headOnly)
                    return
                }
                "/api/screenshot" -> {
                    val jpegBytes = AppStateHub.captureScreenshotJpeg()
                    if (jpegBytes != null && jpegBytes.isNotEmpty()) {
                        sendResponse(output, 200, "image/jpeg", jpegBytes, headOnly)
                    } else {
                        sendResponse(output, 204, null, ByteArray(0), headOnly)
                    }
                    return
                }
                "/api/offline-cards" -> {
                    val currentConfig = configProvider()
                    if (!isGetPinAuthorized(request, currentConfig)) {
                        sendPinRequired(output)
                        return
                    }
                    val cards = offlineCardsProvider()
                    val arr = JSONArray()
                    for (c in cards) {
                        arr.put(
                            JSONObject().apply {
                                put("queueId", c.queueId)
                                put("cardId", c.cardId)
                                put("scannerSlot", c.scannerSlot)
                                put("scannerLabel", c.scannerLabel)
                                put("capturedAtEpochMs", c.capturedAtEpochMs)
                            }
                        )
                    }
                    val resp = JSONObject().apply {
                        put("ok", true)
                        put("count", cards.size)
                        put("deviceName", currentConfig.deviceName)
                        put("cards", arr)
                    }
                    sendJson(output, 200, resp, headOnly)
                    return
                }
                "/api/offline-cards/csv" -> {
                    val currentConfig = configProvider()
                    if (!isGetPinAuthorized(request, currentConfig)) {
                        sendPinRequired(output)
                        return
                    }
                    val cards = offlineCardsProvider()
                    val fmt = java.text.SimpleDateFormat("yyyy-MM-dd HH:mm:ss", Locale.US)
                    val csv = buildString {
                        append('\uFEFF')
                        append("STT,Ma_The,Thoi_Gian_Quet,Dau_Doc_USB,Ten_TV_Box\r\n")
                        cards.forEachIndexed { idx, c ->
                            val ts = if (c.capturedAtEpochMs > 0L) fmt.format(java.util.Date(c.capturedAtEpochMs)) else ""
                            val safeReader = c.scannerLabel.replace("\"", "\"\"")
                            val safeBox = currentConfig.deviceName.replace("\"", "\"\"")
                            append("${idx + 1},\"${c.cardId}\",\"$ts\",\"$safeReader\",\"$safeBox\"\r\n")
                        }
                    }
                    val slug = LanHostIdentity.slugifyDnsPart(currentConfig.deviceName).ifEmpty { "tvbox" }
                    sendResponse(
                        output = output,
                        statusCode = 200,
                        contentType = "text/csv; charset=utf-8",
                        body = csv.toByteArray(Charsets.UTF_8),
                        headOnly = headOnly,
                        extraHeaders = mapOf("Content-Disposition" to "attachment; filename=\"the_ngoai_tuyen_$slug.csv\"")
                    )
                    return
                }
                "/api/backup/export" -> {
                    val currentConfig = configProvider()
                    if (!isGetPinAuthorized(request, currentConfig)) {
                        sendPinRequired(output)
                        return
                    }
                    val backupObj = AppStateHub.buildConfigBackupJson(currentConfig, manualPeersProvider())
                    val slug = LanHostIdentity.slugifyDnsPart(currentConfig.deviceName).ifEmpty { currentConfig.deviceId.ifEmpty { "tvbox" } }
                    val bodyBytes = backupObj.toString(2).toByteArray(Charsets.UTF_8)
                    sendResponse(
                        output = output,
                        statusCode = 200,
                        contentType = "application/json; charset=utf-8",
                        body = bodyBytes,
                        headOnly = headOnly,
                        extraHeaders = mapOf("Content-Disposition" to "attachment; filename=\"cardreader_backup_$slug.json\"")
                    )
                    return
                }
                "/api/rfid/scan" -> {
                    val cardId = extractQueryParam(request.queryString, "cardId")
                        ?.trim()
                        .orEmpty()
                        .ifEmpty { extractQueryParam(request.queryString, "cardCode")?.trim().orEmpty() }
                    val currentConfig = configProvider()
                    val headerPin = request.headers["x-admin-pin"]?.trim().orEmpty()
                    val isDirectLocalhost = request.headers[LanConstants.HEADER_PROXIED_HOP].isNullOrBlank() &&
                        (request.headers["host"]?.startsWith("127.0.0.1") == true || request.headers["host"]?.startsWith("localhost") == true)
                    if (currentConfig.adminPin.isNotEmpty() && !isDirectLocalhost && !secureEquals(headerPin, currentConfig.adminPin)) {
                        sendPinRequired(output)
                        return
                    }
                    val body = JSONObject().put("cardCode", cardId).put("submit", true)
                    val (code, resp) = processPostCardScan(body)
                    sendJson(output, code, resp, headOnly)
                    return
                }
            }
        }

        if (method == "POST" && path.startsWith("/api/")) {
            handleApiPostRequest(path, request, output)
            return
        }

        // Xử lý tài nguyên phụ trong lan_portal hoặc định tuyến SPA fallback cho trình duyệt
        if (isGetOrHead && !path.startsWith("/api/")) {
            val lastSegment = path.substringAfterLast('/')
            if (lastSegment.contains('.')) {
                val relAsset = path.trimStart('/')
                val bytes = assetLoader(relAsset)
                if (bytes != null) {
                    sendResponse(output, 200, guessMimeType(lastSegment), bytes, headOnly)
                } else {
                    sendNotFoundJson(output, headOnly)
                }
            } else {
                serveAssetOr404("index.html", "text/html; charset=utf-8", headOnly, output)
            }
            return
        }

        sendNotFoundJson(output, headOnly)
    }

    /**
     * Nếu request có chỉ định `X-Target-Peer` hoặc `?peer=...` trỏ tới TV Box khác:
     * thực hiện chuyển tiếp HTTP trong suốt và trả về `true` (đã gửi xong phản hồi).
     * Nếu đích là rỗng, `"self"` hoặc trùng với chính máy này: trả về `false` để xử lý nội bộ bình thường.
     */
    private fun tryProxyRequestIfTargetingRemotePeer(
        request: ParsedHttpRequest,
        headOnly: Boolean,
        output: BufferedOutputStream
    ): Boolean {
        val headerTarget = request.headers[LanConstants.HEADER_TARGET_PEER]?.trim().orEmpty()
        val queryTarget = extractQueryParam(request.queryString, "peer")?.trim().orEmpty()
        val rawTarget = headerTarget.ifEmpty { queryTarget }

        if (rawTarget.isEmpty() || rawTarget.equals("self", ignoreCase = true)) {
            return false
        }

        // Chặn tuyệt đối vòng lặp chuyển tiếp nếu gói đã đi qua một hop proxy trước đó
        if (!request.headers[LanConstants.HEADER_PROXIED_HOP].isNullOrBlank()) {
            val loopErr = JSONObject().apply {
                put("ok", false)
                put("error", "LOOP_DETECTED")
                put("message", "Phát hiện vòng lặp chuyển tiếp LAN Proxy (X-Proxied-Hop).")
            }
            sendJson(output, 400, loopErr, headOnly)
            return true
        }

        val currentConfig = configProvider()
        if (isTargetingSelf(rawTarget, currentConfig)) {
            return false
        }

        val knownPeers = peerController.listPeers(currentConfig)
        val resolvedEndpoint = LanPeerProxy.resolvePeerEndpoint(
            rawTarget = rawTarget,
            knownPeers = knownPeers,
            allowLoopback = allowLoopbackPeersForTest
        )
        if (resolvedEndpoint == null) {
            val invalidErr = JSONObject().apply {
                put("ok", false)
                put("error", "INVALID_PEER_TARGET")
                put("message", "Địa chỉ hoặc mã định danh TV Box đích không hợp lệ: $rawTarget")
            }
            sendJson(output, 400, invalidErr, headOnly)
            return true
        }

        val (targetIp, targetPort) = resolvedEndpoint
        if (isSelfIpAndPort(targetIp, targetPort)) {
            return false
        }

        val strippedQuery = stripQueryParam(request.queryString, "peer")
        val forwardPathAndQuery = if (strippedQuery.isEmpty()) {
            request.cleanPath
        } else {
            "${request.cleanPath}?$strippedQuery"
        }

        val readTimeout = if (request.cleanPath == "/api/screenshot") 6_500 else 5_500
        val proxied = LanPeerProxy.forwardHttpRequest(
            ip = targetIp,
            port = targetPort,
            method = request.method,
            pathAndQuery = forwardPathAndQuery,
            bodyBytes = request.bodyBytes,
            contentType = request.headers["content-type"],
            adminPin = request.headers["x-admin-pin"],
            connectTimeoutMs = 2_200,
            readTimeoutMs = readTimeout
        )

        sendResponse(
            output = output,
            statusCode = proxied.statusCode,
            contentType = proxied.contentType,
            body = proxied.body,
            headOnly = headOnly
        )
        return true
    }

    private fun isTargetingSelf(rawTarget: String, currentConfig: AppConfig): Boolean {
        val clean = rawTarget.trim()
        if (clean.isEmpty() || clean.equals("self", ignoreCase = true)) return true

        if (currentConfig.deviceId.isNotEmpty() && clean.equals(currentConfig.deviceId, ignoreCase = true)) {
            return true
        }
        if (AppStateHub.deviceId.isNotEmpty() && clean.equals(AppStateHub.deviceId, ignoreCase = true)) {
            return true
        }

        val selfPeer = AppStateHub.buildSelfPeerInfo(currentConfig)
        if (selfPeer.deviceId.isNotEmpty() && clean.equals(selfPeer.deviceId, ignoreCase = true)) {
            return true
        }

        val withoutScheme = clean
            .removePrefix("http://")
            .removePrefix("HTTP://")
            .trimEnd('/')

        val uniqueFqdn = currentConfig.uniqueFqdn
        if (uniqueFqdn.isNotEmpty() &&
            (withoutScheme.equals(uniqueFqdn, ignoreCase = true) ||
                withoutScheme.equals("$uniqueFqdn:$boundPort", ignoreCase = true))
        ) {
            return true
        }

        val selfLanIps = collectSelfLanIps()
        for (selfIp in selfLanIps) {
            if (withoutScheme == "$selfIp:$boundPort") return true
            if (withoutScheme == selfIp && boundPort == LanConstants.DEFAULT_HTTP_PORT) return true
        }

        if (allowLoopbackPeersForTest) {
            if (withoutScheme == "127.0.0.1:$boundPort") return true
            if (withoutScheme == "127.0.0.1" && boundPort == LanConstants.DEFAULT_HTTP_PORT) return true
        }

        return false
    }

    private fun isSelfIpAndPort(ip: String, port: Int): Boolean {
        if (port != boundPort) return false
        if (allowLoopbackPeersForTest && ip == "127.0.0.1") return true
        return ip in collectSelfLanIps()
    }

    private fun collectSelfLanIps(): Set<String> {
        val result = LinkedHashSet<String>()
        result.addAll(AppStateHub.getNetworkSnapshot().lanIps)
        result.addAll(NetworkUtils.getLanIpv4Addresses())
        return result
    }

    private fun buildPeersResponseJson(selfCfg: AppConfig): JSONObject {
        peerController.onPortalPeersRequested(selfCfg)
        val peersList = peerController.listPeers(selfCfg)
        val selfPeer = peersList.firstOrNull { it.isSelf } ?: AppStateHub.buildSelfPeerInfo(selfCfg)
        val resolvedSelfId = selfCfg.deviceId.ifEmpty { selfPeer.deviceId }
        val peersArray = JSONArray()
        for (peer in peersList) {
            if (peer.isSelf && peer.port != boundPort) {
                peersArray.put(peer.copy(port = boundPort).toJson())
            } else {
                peersArray.put(peer.toJson())
            }
        }
        val onlineCount = peersList.count { it.online }

        return JSONObject().apply {
            put("ok", true)
            put("hubHostname", AppStateHub.mdnsHostname)
            put("uniqueHostname", selfPeer.uniqueHostname)
            put("hubPort", boundPort)
            put("selfDeviceId", resolvedSelfId)
            put("isCoordinator", AppStateHub.isSharedHostnameCoordinator)
            put("scanning", peerController.isScanning())
            put("onlineCount", onlineCount)
            put("totalCount", peersList.size)
            put("peers", peersArray)
        }
    }

    private fun handlePeersScan(request: ParsedHttpRequest, output: BufferedOutputStream) {
        if (request.bodyText.isNotBlank()) {
            try {
                JSONObject(request.bodyText)
            } catch (_: JSONException) {
                sendInvalidJson(output)
                return
            }
        }

        val scanResult = peerController.triggerLanScanAsync()
        val selfCfg = configProvider()
        val resp = buildPeersResponseJson(selfCfg).apply {
            put("ok", scanResult.ok)
            put("message", scanResult.message)
        }
        sendJson(output, if (scanResult.ok) 200 else 400, resp)
    }

    private fun handlePeersManualAdd(request: ParsedHttpRequest, output: BufferedOutputStream) {
        val body = parseJsonBodyOrSendError(request.bodyText, output) ?: return
        val directAddress = optCleanString(body, "address", "").trim()
            .ifEmpty { optCleanString(body, "endpoint", "").trim() }

        val rawAddress = if (directAddress.isNotEmpty()) {
            directAddress
        } else {
            val ip = optCleanString(body, "ip", "").trim()
            val portVal = body.optInt("port", LanConstants.DEFAULT_HTTP_PORT)
            when {
                ip.isEmpty() -> ""
                ip.contains(':') -> ip
                else -> "$ip:$portVal"
            }
        }

        val addResult = peerController.addManualPeer(rawAddress)
        val selfCfg = configProvider()
        val resp = buildPeersResponseJson(selfCfg).apply {
            put("ok", addResult.ok)
            put("message", addResult.message)
            if (addResult.data != null) {
                put("peer", addResult.data)
            }
        }
        sendJson(output, if (addResult.ok) 200 else 400, resp)
    }

    private fun handlePeersRemove(request: ParsedHttpRequest, output: BufferedOutputStream) {
        val body = parseJsonBodyOrSendError(request.bodyText, output) ?: return
        val target = optCleanString(body, "target", "").trim()
            .ifEmpty { optCleanString(body, "deviceId", "").trim() }
            .ifEmpty { optCleanString(body, "endpoint", "").trim() }
            .ifEmpty { optCleanString(body, "address", "").trim() }

        val removeResult = peerController.removePeer(target)
        val selfCfg = configProvider()
        val resp = buildPeersResponseJson(selfCfg).apply {
            put("ok", removeResult.ok)
            put("message", removeResult.message)
        }
        sendJson(output, if (removeResult.ok) 200 else 400, resp)
    }

    private fun handlePeersBatch(request: ParsedHttpRequest, output: BufferedOutputStream) {
        val body = parseJsonBodyOrSendError(request.bodyText, output) ?: return
        val endpoint = optCleanString(body, "endpoint", "").trim()
        if (endpoint !in ALLOWED_BATCH_ENDPOINTS) {
            val err = JSONObject().apply {
                put("ok", false)
                put("error", "INVALID_BATCH_ENDPOINT")
                put("message", "Endpoint thực thi đồng loạt không hợp lệ: $endpoint")
            }
            sendJson(output, 400, err)
            return
        }

        val targetsJson = body.optJSONArray("targets")
        if (targetsJson == null || targetsJson.length() == 0) {
            val err = JSONObject().apply {
                put("ok", false)
                put("error", "EMPTY_TARGETS")
                put("message", "Vui lòng chọn ít nhất một TV Box đích để thực thi.")
            }
            sendJson(output, 400, err)
            return
        }

        val uniqueTargets = ArrayList<String>(targetsJson.length())
        val seenTargets = LinkedHashSet<String>()
        for (i in 0 until targetsJson.length()) {
            val t = targetsJson.optString(i, "").trim()
            if (t.isNotEmpty() && seenTargets.add(t.lowercase(Locale.ROOT))) {
                uniqueTargets.add(t)
            }
        }

        if (uniqueTargets.isEmpty()) {
            val err = JSONObject().apply {
                put("ok", false)
                put("error", "EMPTY_TARGETS")
                put("message", "Danh sách TV Box đích trống.")
            }
            sendJson(output, 400, err)
            return
        }

        val payloadObj = body.optJSONObject("payload") ?: JSONObject()
        val payloadBytes = payloadObj.toString().toByteArray(Charsets.UTF_8)
        val pinsMap = body.optJSONObject("pins")
        val fallbackBodyPin = optCleanString(body, "pin", "").trim()
        val headerPin = request.headers["x-admin-pin"]?.trim().orEmpty()

        val selfConfig = configProvider()
        val knownPeers = peerController.listPeers(selfConfig)
        val selfPeerInfo = knownPeers.firstOrNull { it.isSelf } ?: AppStateHub.buildSelfPeerInfo(selfConfig)

        val tasks = uniqueTargets.map { rawTarget ->
            Callable<JSONObject> {
                executeSingleBatchTarget(
                    rawTarget = rawTarget,
                    endpoint = endpoint,
                    payloadObj = payloadObj,
                    payloadBytes = payloadBytes,
                    pinsMap = pinsMap,
                    fallbackBodyPin = fallbackBodyPin,
                    headerPin = headerPin,
                    selfConfig = selfConfig,
                    selfPeerInfo = selfPeerInfo,
                    knownPeers = knownPeers
                )
            }
        }

        val pool = batchExecutor
        val batchTimeoutSec = (15L + (tasks.size / BATCH_CONCURRENCY) * 6L).coerceAtMost(240L)
        val resultObjects: List<JSONObject> = if (pool != null && !pool.isShutdown && tasks.size > 1) {
            try {
                val futures = pool.invokeAll(tasks, batchTimeoutSec, TimeUnit.SECONDS)
                futures.mapIndexed { idx, fut ->
                    if (fut.isDone && !fut.isCancelled) {
                        try {
                            fut.get()
                        } catch (e: Throwable) {
                            JSONObject().apply {
                                put("target", uniqueTargets[idx])
                                put("ok", false)
                                put("statusCode", 500)
                                put("error", "BATCH_TASK_ERROR")
                                put("message", "Lỗi thực thi trên đích ${uniqueTargets[idx]} (${e.javaClass.simpleName}).")
                            }
                        }
                    } else {
                        JSONObject().apply {
                            put("target", uniqueTargets[idx])
                            put("ok", false)
                            put("statusCode", 504)
                            put("error", "BATCH_TIMEOUT")
                            put("message", "Quá thời gian chờ phản hồi từ thiết bị ${uniqueTargets[idx]}.")
                        }
                    }
                }
            } catch (_: Throwable) {
                tasks.map { it.call() }
            }
        } else {
            tasks.map { it.call() }
        }

        val resultsArray = JSONArray()
        var successCount = 0
        for (item in resultObjects) {
            if (item.optBoolean("ok", false)) {
                successCount++
            }
            resultsArray.put(item)
        }

        val totalCount = uniqueTargets.size
        val summaryJson = JSONObject().apply {
            put("ok", true)
            put("successCount", successCount)
            put("totalCount", totalCount)
            put("failedCount", totalCount - successCount)
            put("message", "Đã thực thi thành công trên $successCount/$totalCount TV Box.")
            put("results", resultsArray)
        }
        sendJson(output, 200, summaryJson)
    }

    private fun executeSingleBatchTarget(
        rawTarget: String,
        endpoint: String,
        payloadObj: JSONObject,
        payloadBytes: ByteArray,
        pinsMap: JSONObject?,
        fallbackBodyPin: String,
        headerPin: String,
        selfConfig: AppConfig,
        selfPeerInfo: PeerDeviceInfo,
        knownPeers: List<PeerDeviceInfo>
    ): JSONObject {
        val resolvedRemote = if (isTargetingSelf(rawTarget, selfConfig)) {
            null
        } else {
            LanPeerProxy.resolvePeerEndpoint(
                rawTarget = rawTarget,
                knownPeers = knownPeers,
                allowLoopback = allowLoopbackPeersForTest
            )
        }

        val isSelf = isTargetingSelf(rawTarget, selfConfig) ||
            (resolvedRemote != null && isSelfIpAndPort(resolvedRemote.first, resolvedRemote.second))

        if (isSelf) {
            val pinForSelf = resolveBatchPinForTarget(
                pinsMap = pinsMap,
                candidateKeys = listOf(
                    rawTarget,
                    "self",
                    selfConfig.deviceId,
                    selfPeerInfo.deviceId,
                    selfPeerInfo.endpoint,
                    "default"
                ),
                fallbackBodyPin = fallbackBodyPin,
                headerPin = headerPin
            )
            // Tạo bản sao JSONObject cho luồng thực thi nội bộ để tránh tranh chấp đa luồng trên JSONObject
            val isolatedBody = JSONObject(payloadObj.toString())
            val (statusCode, localResp) = executeLocalPostEndpoint(
                path = endpoint,
                currentConfig = configProvider(),
                body = isolatedBody,
                suppliedPin = pinForSelf
            )
            val ok = statusCode in 200..299 && localResp.optBoolean("ok", true)
            return JSONObject().apply {
                put("target", rawTarget)
                put("deviceId", selfConfig.deviceId.ifEmpty { selfPeerInfo.deviceId })
                put("deviceName", selfConfig.deviceName)
                put("isSelf", true)
                put("statusCode", statusCode)
                put("ok", ok)
                put("message", localResp.optString("message", ""))
                if (localResp.has("error")) {
                    put("error", localResp.optString("error"))
                }
                put("response", localResp)
            }
        }

        if (resolvedRemote == null) {
            return JSONObject().apply {
                put("target", rawTarget)
                put("isSelf", false)
                put("statusCode", 400)
                put("ok", false)
                put("error", "INVALID_PEER_TARGET")
                put("message", "Địa chỉ TV Box đích không hợp lệ: $rawTarget")
            }
        }

        val (peerIp, peerPort) = resolvedRemote
        val endpointStr = "$peerIp:$peerPort"
        val matchedPeer = knownPeers.firstOrNull { !it.isSelf && it.ip == peerIp && it.port == peerPort }
        val pinForRemote = resolveBatchPinForTarget(
            pinsMap = pinsMap,
            candidateKeys = listOfNotNull(
                rawTarget,
                endpointStr,
                peerIp,
                matchedPeer?.deviceId,
                "default"
            ),
            fallbackBodyPin = fallbackBodyPin,
            headerPin = headerPin
        )

        val proxied = LanPeerProxy.forwardHttpRequest(
            ip = peerIp,
            port = peerPort,
            method = "POST",
            pathAndQuery = endpoint,
            bodyBytes = payloadBytes,
            contentType = "application/json; charset=utf-8",
            adminPin = pinForRemote,
            connectTimeoutMs = 2_400,
            readTimeoutMs = 6_000
        )

        val parsedJson = try {
            if (proxied.body.isNotEmpty()) JSONObject(String(proxied.body, Charsets.UTF_8)) else null
        } catch (_: Throwable) {
            null
        }

        val itemOk = proxied.statusCode in 200..299 && (parsedJson?.optBoolean("ok", true) ?: true)
        val itemMessage = parsedJson?.optString("message", "").orEmpty().ifEmpty {
            if (itemOk) "Thực thi thành công." else "Thiết bị phản hồi mã HTTP ${proxied.statusCode}."
        }

        return JSONObject().apply {
            put("target", rawTarget)
            put("endpoint", endpointStr)
            if (matchedPeer != null) {
                put("deviceId", matchedPeer.deviceId)
                put("deviceName", matchedPeer.deviceName)
            }
            put("isSelf", false)
            put("statusCode", proxied.statusCode)
            put("ok", itemOk)
            put("message", itemMessage)
            if (parsedJson != null && parsedJson.has("error")) {
                put("error", parsedJson.optString("error"))
            }
            if (parsedJson != null) {
                put("response", parsedJson)
            }
        }
    }

    private fun resolveBatchPinForTarget(
        pinsMap: JSONObject?,
        candidateKeys: List<String>,
        fallbackBodyPin: String,
        headerPin: String
    ): String {
        if (pinsMap != null) {
            for (key in candidateKeys) {
                if (key.isEmpty()) continue
                if (pinsMap.has(key) && !pinsMap.isNull(key)) {
                    val value = pinsMap.optString(key, "").trim()
                    if (value.isNotEmpty()) return value
                }
            }
        }
        return fallbackBodyPin.ifEmpty { headerPin }
    }

    private fun parseJsonBodyOrSendError(rawBodyText: String, output: BufferedOutputStream): JSONObject? {
        if (rawBodyText.isBlank()) return JSONObject()
        return try {
            JSONObject(rawBodyText)
        } catch (_: JSONException) {
            sendInvalidJson(output)
            null
        }
    }

    private fun sendInvalidJson(output: BufferedOutputStream) {
        val invalidJson = JSONObject().apply {
            put("ok", false)
            put("error", "INVALID_JSON")
            put("message", "Dữ liệu JSON gửi lên không đúng định dạng.")
        }
        sendJson(output, 400, invalidJson)
    }

    private fun handleApiPostRequest(
        path: String,
        request: ParsedHttpRequest,
        output: BufferedOutputStream
    ) {
        val currentConfig = configProvider()
        val requiredPin = currentConfig.adminPin
        val headerPin = request.headers["x-admin-pin"]?.trim().orEmpty()

        val body: JSONObject = if (request.bodyText.isBlank()) {
            JSONObject()
        } else {
            try {
                JSONObject(request.bodyText)
            } catch (_: JSONException) {
                if (requiredPin.isNotEmpty() && !secureEquals(headerPin, requiredPin)) {
                    sendPinRequired(output)
                    return
                }
                sendInvalidJson(output)
                return
            }
        }

        val isDirectLocalhostRfid = path == "/api/rfid/scan" &&
            request.headers[LanConstants.HEADER_PROXIED_HOP].isNullOrBlank() &&
            (request.headers["host"]?.startsWith("127.0.0.1") == true || request.headers["host"]?.startsWith("localhost") == true)

        val (statusCode, responseJson) = executeLocalPostEndpoint(
            path = path,
            currentConfig = currentConfig,
            body = body,
            suppliedPin = if (isDirectLocalhostRfid && headerPin.isEmpty()) "__LOCALHOST_RFID_BYPASS__" else headerPin,
            remoteIp = request.remoteIp
        )
        val allowOrigin = resolveSafeCorsOrigin(request)
        if (allowOrigin.isNotEmpty()) {
            sendResponse(
                output = output,
                statusCode = statusCode,
                contentType = "application/json; charset=utf-8",
                body = responseJson.toString().toByteArray(Charsets.UTF_8),
                headOnly = false,
                extraHeaders = mapOf("Access-Control-Allow-Origin" to allowOrigin)
            )
        } else {
            sendJson(output, statusCode, responseJson)
        }
    }

    private fun executeLocalPostEndpoint(
        path: String,
        currentConfig: AppConfig,
        body: JSONObject,
        suppliedPin: String,
        remoteIp: String = ""
    ): Pair<Int, JSONObject> {
        val requiredPin = currentConfig.adminPin
        val isLocalhostRfidBypass = path == "/api/rfid/scan" && suppliedPin == "__LOCALHOST_RFID_BYPASS__"
        if (requiredPin.isNotEmpty() && !isLocalhostRfidBypass) {
            val lockRemain = checkPinLockoutRemainingSec(remoteIp)
            if (lockRemain > 0L) {
                val mins = ((lockRemain + 59L) / 60L).coerceAtLeast(1L)
                return 429 to JSONObject().apply {
                    put("ok", false)
                    put("error", "PIN_LOCKED")
                    put("message", "Nhập sai mã PIN quá 8 lần liên tiếp — tạm khóa IP $mins phút.")
                }
            }
            val bodyPin = optCleanString(body, "pin", "").trim().ifEmpty {
                optCleanString(body, "currentPin", "").trim()
            }
            val pinValid = (suppliedPin.isNotEmpty() && secureEquals(suppliedPin, requiredPin)) ||
                (bodyPin.isNotEmpty() && secureEquals(bodyPin, requiredPin))

            if (!pinValid) {
                if (suppliedPin.isNotEmpty() || bodyPin.isNotEmpty()) {
                    recordPinAttempt(remoteIp, false)
                }
                return 401 to buildPinRequiredJson()
            }
            recordPinAttempt(remoteIp, true)
        }

        return when (path) {
            "/api/config" -> processPostConfig(currentConfig, body)
            "/api/action" -> processPostAction(body)
            "/api/card-scan", "/api/rfid/scan" -> {
                val normalizedCardBody = if (!body.has("cardCode") && body.has("cardId")) {
                    JSONObject(body.toString()).put("cardCode", body.optString("cardId", ""))
                } else {
                    body
                }
                processPostCardScan(normalizedCardBody)
            }
            "/api/web/navigate" -> {
                val actionBody = JSONObject().apply {
                    put("action", "select_web_interface")
                    put("payload", body)
                }
                processPostAction(actionBody)
            }
            "/api/web/login" -> {
                val cfgBody = JSONObject(body.toString()).apply {
                    if (body.has("route") && !body.has("autoRouteAfterLogin")) {
                        put("autoRouteAfterLogin", body.optString("route", ""))
                    }
                    put("connectNow", true)
                }
                processPostConfig(currentConfig, cfgBody)
            }
            "/api/update/check" -> processPostUpdateCheck(currentConfig, body)
            "/api/update/install" -> processPostUpdateInstall(body)
            "/api/backup/import" -> processPostBackupImport(currentConfig, body)
            else -> 404 to buildNotFoundJson()
        }
    }

    private fun processPostConfig(
        currentConfig: AppConfig,
        body: JSONObject
    ): Pair<Int, JSONObject> {
        val username = optCleanString(body, "username", currentConfig.username)

        val hasPasswordField = body.has("password") && !body.isNull("password")
        val incomingPassword = if (hasPasswordField) body.optString("password", "") else ""
        val keepExistingPassword = body.optBoolean("keepExistingPassword", true)
        val password = if (hasPasswordField && (incomingPassword.isNotEmpty() || !keepExistingPassword)) {
            incomingPassword
        } else {
            currentConfig.password
        }

        val targetUrl = optCleanString(body, "targetUrl", currentConfig.targetUrl)
        val autoRouteAfterLogin = optCleanString(body, "autoRouteAfterLogin", currentConfig.autoRouteAfterLogin)
        val countdownSeconds = body.optInt("countdownSeconds", currentConfig.countdownSeconds)
        val deviceName = optCleanString(body, "deviceName", currentConfig.deviceName)
        val mdnsAlias = optCleanString(body, "mdnsAlias", currentConfig.mdnsAlias)
        val adminPin = if (body.has("newPin") && !body.isNull("newPin")) {
            body.optString("newPin", "").trim()
        } else {
            currentConfig.adminPin
        }

        val githubRepo = optCleanString(body, "githubRepo", "").ifEmpty { currentConfig.githubRepo }
        val hasTokenField = body.has("githubToken") && !body.isNull("githubToken")
        val incomingToken = if (hasTokenField) body.optString("githubToken", "").trim() else ""
        val keepExistingToken = body.optBoolean("keepExistingGithubToken", true)
        val githubToken = if (hasTokenField && (incomingToken.isNotEmpty() || !keepExistingToken)) {
            incomingToken
        } else {
            currentConfig.githubToken
        }
        val autoCheckUpdate = body.optBoolean("autoCheckUpdate", currentConfig.autoCheckUpdate)
        val autoInstallUpdate = body.optBoolean("autoInstallUpdate", currentConfig.autoInstallUpdate)
        val dismissedUpdateVersion = if (body.has("dismissedUpdateVersion") && !body.isNull("dismissedUpdateVersion")) {
            body.optString("dismissedUpdateVersion", "").trim()
        } else {
            currentConfig.dismissedUpdateVersion
        }
        val kioskWatchdogEnabled = body.optBoolean("kioskWatchdogEnabled", currentConfig.kioskWatchdogEnabled)
        val centralServerUrl = if (body.has("centralServerUrl") && !body.isNull("centralServerUrl")) {
            body.optString("centralServerUrl", "").trim()
        } else {
            currentConfig.centralServerUrl
        }
        val centralEnrollmentKey = if (body.has("centralEnrollmentKey") && !body.isNull("centralEnrollmentKey")) {
            body.optString("centralEnrollmentKey", "").trim()
        } else {
            currentConfig.centralEnrollmentKey
        }
        val schoolGroup = if (body.has("schoolGroup") && !body.isNull("schoolGroup")) {
            body.optString("schoolGroup", "").trim()
        } else {
            currentConfig.schoolGroup
        }
        val connectNow = body.optBoolean("connectNow", body.optBoolean("applyAndConnect", false))

        val updatedConfig = AppConfig(
            username = username,
            password = password,
            targetUrl = targetUrl,
            autoRouteAfterLogin = autoRouteAfterLogin,
            countdownSeconds = countdownSeconds,
            deviceName = deviceName,
            adminPin = adminPin,
            githubRepo = githubRepo,
            githubToken = githubToken,
            autoCheckUpdate = autoCheckUpdate,
            autoInstallUpdate = autoInstallUpdate,
            dismissedUpdateVersion = dismissedUpdateVersion,
            deviceId = currentConfig.deviceId,
            mdnsAlias = mdnsAlias,
            kioskWatchdogEnabled = kioskWatchdogEnabled,
            centralServerUrl = centralServerUrl,
            centralEnrollmentKey = centralEnrollmentKey,
            schoolGroup = schoolGroup
        )

        val result = dispatcher.onConfigUpdated(updatedConfig, connectNow)
        val statusCode = if (result.ok) 200 else 400
        return statusCode to result.toJson()
    }

    private fun processPostUpdateCheck(
        currentConfig: AppConfig,
        body: JSONObject
    ): Pair<Int, JSONObject> {
        val incomingRepo = optCleanString(body, "githubRepo", "").trim()
        val hasTokenField = body.has("githubToken") && !body.isNull("githubToken")
        val incomingToken = if (hasTokenField) body.optString("githubToken", "").trim() else ""
        val keepExistingToken = body.optBoolean("keepExistingGithubToken", true)
        val hasAutoCheck = body.has("autoCheckUpdate") && !body.isNull("autoCheckUpdate")
        val hasAutoInstall = body.has("autoInstallUpdate") && !body.isNull("autoInstallUpdate")

        // Khi bấm Kiểm tra chủ động, xóa cờ bỏ qua bản cũ để hiển thị lại đầy đủ bản mới trên GitHub
        if (incomingRepo.isNotEmpty() ||
            (hasTokenField && (!keepExistingToken || incomingToken.isNotEmpty())) ||
            hasAutoCheck ||
            hasAutoInstall ||
            currentConfig.dismissedUpdateVersion.isNotEmpty()
        ) {
            val resolvedToken = if (hasTokenField && (incomingToken.isNotEmpty() || !keepExistingToken)) {
                incomingToken
            } else {
                currentConfig.githubToken
            }
            val updated = currentConfig.copy(
                githubRepo = incomingRepo.ifEmpty { currentConfig.githubRepo },
                githubToken = resolvedToken,
                autoCheckUpdate = if (hasAutoCheck) body.optBoolean("autoCheckUpdate", true) else currentConfig.autoCheckUpdate,
                autoInstallUpdate = if (hasAutoInstall) body.optBoolean("autoInstallUpdate", false) else currentConfig.autoInstallUpdate,
                dismissedUpdateVersion = ""
            )
            dispatcher.onConfigUpdated(updated, connectNow = false)
        }

        val result = dispatcher.onUpdateCheckRequested(incomingRepo)
        val statusCode = if (result.ok) 200 else 400
        return statusCode to result.toJson()
    }

    private fun isGetPinAuthorized(request: ParsedHttpRequest, currentConfig: AppConfig): Boolean {
        val requiredPin = currentConfig.adminPin
        if (requiredPin.isEmpty()) return true
        if (checkPinLockoutRemainingSec(request.remoteIp) > 0L) return false
        val headerPin = request.headers["x-admin-pin"]?.trim().orEmpty()
        val queryPin = extractQueryParam(request.queryString, "pin")?.trim().orEmpty()
        val ok = (headerPin.isNotEmpty() && secureEquals(headerPin, requiredPin)) ||
            (queryPin.isNotEmpty() && secureEquals(queryPin, requiredPin))
        if (ok) {
            recordPinAttempt(request.remoteIp, true)
        } else if (headerPin.isNotEmpty() || queryPin.isNotEmpty()) {
            recordPinAttempt(request.remoteIp, false)
        }
        return ok
    }

    private fun processPostBackupImport(
        currentConfig: AppConfig,
        body: JSONObject
    ): Pair<Int, JSONObject> {
        val backupObj = body.optJSONObject("backup") ?: body
        if (!backupObj.has("config") && !backupObj.has("targetUrl") && !backupObj.has("username") && !backupObj.has("deviceName")) {
            return 400 to JSONObject().apply {
                put("ok", false)
                put("message", "Tệp sao lưu không hợp lệ hoặc không đúng định dạng CardReader.")
            }
        }
        val restoreId = body.optBoolean("restoreDeviceId", false)
        val connectNow = body.optBoolean("connectNow", false)
        val (mergedCfg, manualPeers) = AppStateHub.mergeConfigFromBackupJson(
            currentConfig = currentConfig,
            root = backupObj,
            restoreDeviceId = restoreId
        )
        if (manualPeers != null) {
            manualPeersSaver(manualPeers)
        }
        val res = dispatcher.onConfigUpdated(mergedCfg, connectNow = connectNow && mergedCfg.hasCredentials)
        val code = if (res.ok) 200 else 400
        return code to JSONObject().apply {
            put("ok", res.ok)
            put("message", if (res.ok) "Đã khôi phục cấu hình cho '${mergedCfg.deviceName}' (giữ định danh máy độc lập '${mergedCfg.deviceId}')." else res.message)
        }
    }

    private fun processPostUpdateInstall(body: JSONObject): Pair<Int, JSONObject> {
        val forceInstall = body.optBoolean("forceInstall", false)
        val directApkUrl = optCleanString(body, "apkUrl", "").trim()
        val result = dispatcher.onUpdateInstallRequested(forceInstall, directApkUrl)
        val statusCode = if (result.ok) 200 else 400
        return statusCode to result.toJson()
    }

    private fun processPostAction(body: JSONObject): Pair<Int, JSONObject> {
        val action = optCleanString(body, "action", "").trim()
        if (action.isEmpty()) {
            val err = JSONObject().apply {
                put("ok", false)
                put("message", "Vui lòng chỉ định thao tác cần thực hiện (action).")
            }
            return 400 to err
        }

        val payload = body.optJSONObject("payload") ?: body
        val result = dispatcher.onActionRequested(action, payload)
        val statusCode = if (result.ok) 200 else 400
        return statusCode to result.toJson()
    }

    private fun processPostCardScan(body: JSONObject): Pair<Int, JSONObject> {
        val cardCode = optCleanString(body, "cardCode", "").trim()
        if (cardCode.isEmpty()) {
            val err = JSONObject().apply {
                put("ok", false)
                put("message", "Vui lòng nhập mã thẻ.")
            }
            return 400 to err
        }

        val submit = body.optBoolean("submit", true)
        val result = dispatcher.onCardScanRequested(cardCode, submit)
        val statusCode = if (result.ok) 200 else 400
        return statusCode to result.toJson()
    }

    private fun extractQueryParam(queryString: String, paramName: String): String? {
        if (queryString.isEmpty()) return null
        for (segment in queryString.split('&')) {
            if (segment.isEmpty()) continue
            val eqIdx = segment.indexOf('=')
            val rawKey = if (eqIdx >= 0) segment.substring(0, eqIdx) else segment
            val rawVal = if (eqIdx >= 0) segment.substring(eqIdx + 1) else ""
            val decodedKey = urlDecodeSafe(rawKey)
            if (decodedKey == paramName) {
                return urlDecodeSafe(rawVal)
            }
        }
        return null
    }

    private fun stripQueryParam(queryString: String, paramToRemove: String): String {
        if (queryString.isEmpty()) return ""
        val kept = ArrayList<String>()
        for (segment in queryString.split('&')) {
            if (segment.isEmpty()) continue
            val eqIdx = segment.indexOf('=')
            val rawKey = if (eqIdx >= 0) segment.substring(0, eqIdx) else segment
            if (urlDecodeSafe(rawKey) != paramToRemove) {
                kept.add(segment)
            }
        }
        return kept.joinToString("&")
    }

    private fun urlDecodeSafe(value: String): String {
        return try {
            URLDecoder.decode(value, Charsets.UTF_8.name())
        } catch (_: Throwable) {
            value
        }
    }

    private fun serveAssetOr404(
        assetName: String,
        contentType: String,
        headOnly: Boolean,
        output: BufferedOutputStream
    ) {
        val bytes = assetLoader(assetName)
        if (bytes != null) {
            sendResponse(output, 200, contentType, bytes, headOnly)
        } else {
            sendNotFoundJson(output, headOnly)
        }
    }

    private fun buildPinRequiredJson(): JSONObject = JSONObject().apply {
        put("ok", false)
        put("error", "PIN_REQUIRED")
        put("message", "Mã PIN quản trị không đúng hoặc còn thiếu.")
    }

    private fun buildNotFoundJson(): JSONObject = JSONObject().apply {
        put("ok", false)
        put("error", "NOT_FOUND")
        put("message", "Không tìm thấy đường dẫn yêu cầu.")
    }

    private fun sendPinRequired(output: BufferedOutputStream) {
        sendJson(output, 401, buildPinRequiredJson())
    }

    private fun sendNotFoundJson(output: BufferedOutputStream, headOnly: Boolean) {
        sendJson(output, 404, buildNotFoundJson(), headOnly)
    }

    private fun sendJson(
        output: BufferedOutputStream,
        statusCode: Int,
        json: JSONObject,
        headOnly: Boolean = false
    ) {
        val bytes = json.toString().toByteArray(Charsets.UTF_8)
        sendResponse(
            output = output,
            statusCode = statusCode,
            contentType = "application/json; charset=utf-8",
            body = bytes,
            headOnly = headOnly
        )
    }

    private fun sendJsonSafe(output: BufferedOutputStream, statusCode: Int, json: JSONObject) {
        try {
            sendJson(output, statusCode, json, headOnly = false)
        } catch (_: Throwable) {
        }
    }

    private fun resolveSafeCorsOrigin(request: ParsedHttpRequest): String {
        val rawOrigin = request.headers["origin"]?.trim().orEmpty()
        if (rawOrigin.isEmpty() || rawOrigin.equals("null", ignoreCase = true)) return ""
        if (!isCrossOriginCsrfBlocked(request, allowTrustedRfid = (request.cleanPath == "/api/rfid/scan"))) {
            return rawOrigin
        }
        return ""
    }

    @Throws(IOException::class)
    private fun sendResponse(
        output: BufferedOutputStream,
        statusCode: Int,
        contentType: String?,
        body: ByteArray,
        headOnly: Boolean,
        extraHeaders: Map<String, String> = emptyMap()
    ) {
        val statusText = httpStatusReason(statusCode)
        val headerBuilder = StringBuilder(256)
        headerBuilder.append("HTTP/1.1 ").append(statusCode).append(' ').append(statusText).append("\r\n")
        if (contentType != null) {
            headerBuilder.append("Content-Type: ").append(contentType).append("\r\n")
        }
        headerBuilder.append("Content-Length: ").append(body.size).append("\r\n")
        headerBuilder.append("Cache-Control: no-store, no-cache, must-revalidate\r\n")
        headerBuilder.append("Pragma: no-cache\r\n")
        headerBuilder.append("X-Content-Type-Options: nosniff\r\n")
        headerBuilder.append("X-Frame-Options: DENY\r\n")
        headerBuilder.append("Content-Security-Policy: frame-ancestors 'none'; object-src 'none'; base-uri 'self'\r\n")
        headerBuilder.append("Cross-Origin-Resource-Policy: same-origin\r\n")
        headerBuilder.append("Referrer-Policy: no-referrer\r\n")
        for ((hk, hv) in extraHeaders) {
            if (hk.isNotBlank() && hv.isNotBlank()) {
                headerBuilder.append(hk).append(": ").append(hv).append("\r\n")
            }
        }
        headerBuilder.append("Connection: close\r\n")
        headerBuilder.append("\r\n")

        output.write(headerBuilder.toString().toByteArray(Charsets.ISO_8859_1))
        if (!headOnly && body.isNotEmpty() && statusCode != 204) {
            output.write(body)
        }
        output.flush()
    }

    private fun httpStatusReason(code: Int): String = when (code) {
        200 -> "OK"
        204 -> "No Content"
        400 -> "Bad Request"
        401 -> "Unauthorized"
        403 -> "Forbidden"
        404 -> "Not Found"
        405 -> "Method Not Allowed"
        413 -> "Payload Too Large"
        429 -> "Too Many Requests"
        431 -> "Request Header Fields Too Large"
        500 -> "Internal Server Error"
        502 -> "Bad Gateway"
        504 -> "Gateway Timeout"
        else -> "OK"
    }

    private fun guessMimeType(fileName: String): String {
        val ext = fileName.substringAfterLast('.', "").lowercase(Locale.ROOT)
        return when (ext) {
            "html", "htm" -> "text/html; charset=utf-8"
            "css" -> "text/css; charset=utf-8"
            "js", "mjs" -> "application/javascript; charset=utf-8"
            "json" -> "application/json; charset=utf-8"
            "svg" -> "image/svg+xml; charset=utf-8"
            "png" -> "image/png"
            "jpg", "jpeg" -> "image/jpeg"
            "webp" -> "image/webp"
            "ico" -> "image/x-icon"
            else -> "application/octet-stream"
        }
    }

    private fun optCleanString(json: JSONObject, key: String, fallback: String): String {
        if (!json.has(key) || json.isNull(key)) return fallback
        return json.optString(key, fallback)
    }

    private fun secureEquals(a: String, b: String): Boolean {
        val bytesA = a.toByteArray(Charsets.UTF_8)
        val bytesB = b.toByteArray(Charsets.UTF_8)
        return MessageDigest.isEqual(bytesA, bytesB)
    }

    private fun closeQuietly(socket: Socket?) {
        try {
            socket?.close()
        } catch (_: Throwable) {
        }
    }

    // =========================================================================
    // Embedded RFC 6455 WebSocket Server (/ws) cho Localhost LAN (:8686)
    // =========================================================================

    private fun isWebSocketUpgradeRequest(request: ParsedHttpRequest): Boolean {
        if (request.method != "GET") return false
        if (request.cleanPath != "/ws" && request.cleanPath != "/api/ws") return false
        val upgrade = request.headers["upgrade"]?.lowercase(Locale.ROOT).orEmpty()
        val key = request.headers["sec-websocket-key"]?.trim().orEmpty()
        return upgrade.contains("websocket") && key.isNotEmpty()
    }

    private fun handleWebSocketSession(
        socket: Socket,
        input: BufferedInputStream,
        output: BufferedOutputStream,
        request: ParsedHttpRequest
    ) {
        val secKey = request.headers["sec-websocket-key"]?.trim().orEmpty()
        val acceptHash = CentralServerClient.encodeBase64(
            MessageDigest.getInstance("SHA-1").digest((secKey + WS_GUID).toByteArray(Charsets.US_ASCII))
        )
        val handshake = buildString {
            append("HTTP/1.1 101 Switching Protocols\r\n")
            append("Upgrade: websocket\r\n")
            append("Connection: Upgrade\r\n")
            append("Sec-WebSocket-Accept: $acceptHash\r\n\r\n")
        }
        output.write(handshake.toByteArray(Charsets.US_ASCII))
        output.flush()
        socket.soTimeout = WS_IDLE_TIMEOUT_MS

        val session = LanWsSession(socket, output)
        wsClients.add(session)
        try {
            val cfg = configProvider()
            val hello = JSONObject().apply {
                put("type", "hello")
                put("status", AppStateHub.buildStatusJson(cfg).apply { put("port", boundPort) })
                put("peers", buildPeersResponseJson(cfg))
            }
            session.sendJson(hello)
            session.readLoop(input) { msg ->
                handleIncomingLanWsMessage(session, msg)
            }
        } finally {
            wsClients.remove(session)
            session.closeQuietly()
        }
    }

    private fun handleIncomingLanWsMessage(session: LanWsSession, msg: JSONObject) {
        when (msg.optString("type", "")) {
            "ping" -> {
                session.sendJson(JSONObject().put("type", "pong").put("ts", System.currentTimeMillis()))
            }

            "refresh" -> {
                val cfg = configProvider()
                session.sendJson(
                    JSONObject()
                        .put("type", "status")
                        .put("data", AppStateHub.buildStatusJson(cfg).apply { put("port", boundPort) })
                )
                session.sendJson(
                    JSONObject()
                        .put("type", "peers")
                        .put("data", buildPeersResponseJson(cfg))
                )
            }

            "api_req" -> {
                val reqId = msg.optString("reqId", "")
                val apiPath = msg.optString("path", "").trim()
                val payload = msg.optJSONObject("payload") ?: JSONObject()
                val pin = msg.optString("pin", "").trim()
                val currentConfig = configProvider()

                val (code, respJson) = when (apiPath) {
                    "/api/peers/scan" -> {
                        val r = peerController.triggerLanScanAsync()
                        200 to r.toJson()
                    }
                    "/api/peers/manual" -> {
                        val addr = payload.optString("address", "").trim()
                        val r = peerController.addManualPeer(addr)
                        (if (r.ok) 200 else 400) to r.toJson()
                    }
                    "/api/peers/remove" -> {
                        val target = payload.optString("target", "").trim()
                        val r = peerController.removePeer(target)
                        (if (r.ok) 200 else 404) to r.toJson()
                    }
                    else -> executeLocalPostEndpoint(apiPath, currentConfig, payload, pin, session.remoteIp)
                }

                session.sendJson(
                    JSONObject().apply {
                        put("type", "api_res")
                        put("reqId", reqId)
                        put("statusCode", code)
                        put("data", respJson)
                    }
                )
                scheduleDebouncedWsBroadcast()
            }
        }
    }

    private fun scheduleDebouncedWsBroadcast() {
        if (!running.get() || wsClients.isEmpty()) return
        if (!wsDebounceScheduled.compareAndSet(false, true)) return
        try {
            wsScheduler?.schedule({
                wsDebounceScheduled.set(false)
                broadcastLiveStateToWsClients()
            }, 150L, TimeUnit.MILLISECONDS)
        } catch (_: Throwable) {
            wsDebounceScheduled.set(false)
        }
    }

    private fun broadcastLiveStateToWsClients() {
        if (!running.get() || wsClients.isEmpty()) return
        try {
            val cfg = configProvider()
            val statusJson = AppStateHub.buildStatusJson(cfg).apply { put("port", boundPort) }
            val peersJson = buildPeersResponseJson(cfg)
            val sig = statusJson.toString() + "|" + peersJson.optJSONArray("peers")?.toString().orEmpty()
            if (sig == lastWsBroadcastSig) return
            lastWsBroadcastSig = sig

            val pushMsg = JSONObject().apply {
                put("type", "live_push")
                put("status", statusJson)
                put("peers", peersJson)
            }
            for (ws in wsClients) {
                if (!ws.sendJson(pushMsg)) {
                    wsClients.remove(ws)
                    ws.closeQuietly()
                }
            }
        } catch (_: Throwable) {
        }
    }

    private fun pingAllWsClients() {
        if (wsClients.isEmpty()) return
        for (ws in wsClients) {
            if (!ws.sendPing()) {
                wsClients.remove(ws)
                ws.closeQuietly()
            }
        }
    }

    private class LanWsSession(
        private val socket: Socket,
        private val output: BufferedOutputStream
    ) {
        private val closed = AtomicBoolean(false)
        private val writeLock = Any()
        val remoteIp: String get() = socket.inetAddress?.hostAddress.orEmpty()

        fun sendJson(json: JSONObject): Boolean =
            sendServerFrame(0x01, json.toString().toByteArray(Charsets.UTF_8))

        fun sendPing(): Boolean =
            sendServerFrame(0x09, ByteArray(0))

        private fun sendServerFrame(opcode: Int, payload: ByteArray): Boolean {
            if (closed.get()) return false
            return try {
                synchronized(writeLock) {
                    output.write(0x80 or (opcode and 0x0F))
                    val len = payload.size
                    when {
                        len <= 125 -> output.write(len)
                        len <= 65535 -> {
                            output.write(126)
                            output.write((len ushr 8) and 0xFF)
                            output.write(len and 0xFF)
                        }
                        else -> {
                            output.write(127)
                            val l = len.toLong()
                            for (shift in 56 downTo 0 step 8) {
                                output.write(((l ushr shift) and 0xFFL).toInt())
                            }
                        }
                    }
                    if (len > 0) {
                        output.write(payload)
                    }
                    output.flush()
                }
                true
            } catch (_: Throwable) {
                closeQuietly()
                false
            }
        }

        fun readLoop(input: BufferedInputStream, onJsonMessage: (JSONObject) -> Unit) {
            try {
                while (!closed.get() && !socket.isClosed) {
                    val b0 = input.read()
                    if (b0 == -1) break
                    val b1 = input.read()
                    if (b1 == -1) break

                    val opcode = b0 and 0x0F
                    val isMasked = (b1 and 0x80) != 0
                    var payloadLen = (b1 and 0x7F).toLong()
                    if (payloadLen == 126L) {
                        val ext = readExactBytes(input, 2)
                        payloadLen = (((ext[0].toInt() and 0xFF) shl 8) or (ext[1].toInt() and 0xFF)).toLong()
                    } else if (payloadLen == 127L) {
                        val ext = readExactBytes(input, 8)
                        var v = 0L
                        for (i in 0 until 8) {
                            v = (v shl 8) or (ext[i].toLong() and 0xFFL)
                        }
                        payloadLen = v
                    }
                    if (payloadLen < 0L || payloadLen > 1024 * 1024L) break
                    val maskKey = if (isMasked) readExactBytes(input, 4) else null
                    val payload = readExactBytes(input, payloadLen.toInt())
                    if (isMasked && maskKey != null) {
                        for (i in payload.indices) {
                            payload[i] = (payload[i].toInt() xor maskKey[i and 3].toInt()).toByte()
                        }
                    }

                    when (opcode) {
                        0x08 -> break
                        0x09 -> sendServerFrame(0x0A, payload)
                        0x01 -> {
                            try {
                                onJsonMessage(JSONObject(String(payload, Charsets.UTF_8)))
                            } catch (_: Throwable) {
                            }
                        }
                    }
                }
            } catch (_: Throwable) {
            } finally {
                closeQuietly()
            }
        }

        private fun readExactBytes(stream: InputStream, count: Int): ByteArray {
            if (count == 0) return ByteArray(0)
            val buf = ByteArray(count)
            var off = 0
            while (off < count) {
                val r = stream.read(buf, off, count - off)
                if (r == -1) throw EOFException()
                off += r
            }
            return buf
        }

        fun closeQuietly() {
            if (closed.getAndSet(true)) return
            try {
                socket.close()
            } catch (_: Throwable) {
            }
        }
    }
}
