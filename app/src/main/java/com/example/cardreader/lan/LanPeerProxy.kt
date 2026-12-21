package com.example.cardreader.lan

import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.io.IOException
import java.io.InputStream
import java.net.HttpURLConnection
import java.net.URL
import java.util.Locale

/**
 * Phản hồi HTTP nhận được sau khi chuyển tiếp yêu cầu sang một TV Box lân cận trong cùng mạng LAN.
 */
data class ProxiedHttpResponse(
    val statusCode: Int,
    val contentType: String?,
    val body: ByteArray
) {
    override fun equals(other: Any?): Boolean {
        if (this === other) return true
        if (other !is ProxiedHttpResponse) return false
        return statusCode == other.statusCode &&
            contentType == other.contentType &&
            body.contentEquals(other.body)
    }

    override fun hashCode(): Int {
        var result = statusCode
        result = 31 * result + (contentType?.hashCode() ?: 0)
        result = 31 * result + body.contentHashCode()
        return result
    }
}

/**
 * Bộ chuyển tiếp HTTP/1.1 nội bộ (Reverse Proxy xuyên thiết bị) và thăm dò danh tính TV Box an toàn:
 * - Chống SSRF bằng cách chỉ cho phép địa chỉ IPv4 LAN RFC 1918 hợp lệ (hoặc `127.0.0.1` khi kiểm thử).
 * - Chống vòng lặp chuyển tiếp vô hạn bằng header `X-Proxied-Hop: 1` và tắt tự động redirect.
 * - Giới hạn kích thước phản hồi tối đa 4MB để bảo vệ bộ nhớ trên Android TV Box.
 */
object LanPeerProxy {

    const val MAX_PROXY_RESPONSE_BYTES = 4 * 1024 * 1024
    private const val MAX_IDENTITY_RESPONSE_BYTES = 128 * 1024

    private class PayloadOverflowException(message: String) : IOException(message)

    /**
     * Phân giải định danh đích (`deviceId`, `uniqueHostname`, `"ip"`, `"ip:port"`, `"http://ip:port"`)
     * thành cặp `(ip, port)` đã qua kiểm tra an toàn dải mạng LAN.
     */
    fun resolvePeerEndpoint(
        rawTarget: String,
        knownPeers: List<PeerDeviceInfo>,
        allowLoopback: Boolean = false
    ): Pair<String, Int>? {
        val trimmed = rawTarget.trim()
        if (trimmed.isEmpty() || trimmed.equals("self", ignoreCase = true)) {
            return null
        }

        // 1. Tra cứu trực tiếp theo deviceId, endpoint hoặc uniqueHostname trong danh bạ các peer đã biết
        val strippedForLookup = trimmed
            .removePrefix("http://")
            .removePrefix("HTTP://")
            .trimEnd('/')

        val matchedByIdOrHost = knownPeers.firstOrNull { peer ->
            !peer.isSelf && (
                (peer.deviceId.isNotEmpty() && peer.deviceId.equals(trimmed, ignoreCase = true)) ||
                    (peer.endpoint.isNotEmpty() && peer.endpoint.equals(strippedForLookup, ignoreCase = true)) ||
                    (peer.uniqueHostname.isNotEmpty() && peer.uniqueHostname.equals(strippedForLookup, ignoreCase = true)) ||
                    (peer.uniqueHostname.isNotEmpty() && "${peer.uniqueHostname}:${peer.port}".equals(strippedForLookup, ignoreCase = true))
                )
        }
        if (matchedByIdOrHost != null) {
            if (isValidEndpoint(matchedByIdOrHost.ip, matchedByIdOrHost.port, allowLoopback)) {
                return matchedByIdOrHost.ip to matchedByIdOrHost.port
            }
            return null
        }

        // 2. Phân tích trực tiếp chuỗi "http://ip:port", "ip:port" hoặc "ip"
        if (trimmed.startsWith("https://", ignoreCase = true)) {
            return null
        }

        val withoutScheme = if (trimmed.startsWith("http://", ignoreCase = true)) {
            trimmed.substring(7).trim()
        } else {
            trimmed
        }
        if (withoutScheme.isEmpty()) return null

        // Chặn mọi ký tự chèn đường dẫn, query, userinfo hoặc khoảng trắng để chống SSRF/path injection
        if (withoutScheme.any { it == '?' || it == '#' || it == '@' || it.isWhitespace() }) {
            return null
        }

        val slashIdx = withoutScheme.indexOf('/')
        val hostPortPart = if (slashIdx >= 0) {
            val trailing = withoutScheme.substring(slashIdx + 1)
            if (trailing.isNotEmpty()) return null
            withoutScheme.substring(0, slashIdx)
        } else {
            withoutScheme
        }
        if (hostPortPart.isEmpty()) return null

        val colonCount = hostPortPart.count { it == ':' }
        if (colonCount > 1) return null

        val rawHost: String
        val explicitPort: Int?
        if (colonCount == 1) {
            rawHost = hostPortPart.substringBefore(':').trim()
            val portStr = hostPortPart.substringAfter(':').trim()
            explicitPort = portStr.toIntOrNull() ?: return null
        } else {
            rawHost = hostPortPart.trim()
            explicitPort = null
        }
        if (rawHost.isEmpty()) return null

        // Hỗ trợ trường hợp rawHost là uniqueHostname đã biết kèm cổng tùy chỉnh
        val hostMatchedPeer = knownPeers.firstOrNull { peer ->
            !peer.isSelf && peer.uniqueHostname.isNotEmpty() && peer.uniqueHostname.equals(rawHost, ignoreCase = true)
        }
        val finalIp = hostMatchedPeer?.ip ?: rawHost
        val finalPort = explicitPort ?: hostMatchedPeer?.port ?: LanConstants.DEFAULT_HTTP_PORT

        return if (isValidEndpoint(finalIp, finalPort, allowLoopback)) {
            finalIp to finalPort
        } else {
            null
        }
    }

    /**
     * Chuyển tiếp yêu cầu HTTP/1.1 sang một thiết bị TV Box lân cận và trả lại nguyên vẹn mã trạng thái,
     * `Content-Type` cùng dữ liệu nhị phân/JSON.
     *
     * Tích hợp sẵn **Cầu nối Giao thức Tương thích Ngược (Legacy v1.0.x Protocol Bridge)**:
     * giúp các máy TV Box đã cài bản cũ (`v1.0.0` – `v1.0.7`) hoạt động và nhận lệnh bình thường
     * từ Hub mới mà **không bắt buộc phải cập nhật phần mềm** trên máy cũ.
     */
    fun forwardHttpRequest(
        ip: String,
        port: Int,
        method: String,
        pathAndQuery: String,
        bodyBytes: ByteArray = ByteArray(0),
        contentType: String? = null,
        adminPin: String? = null,
        connectTimeoutMs: Int = 2200,
        readTimeoutMs: Int = 5500
    ): ProxiedHttpResponse {
        val cleanIp = ip.trim()
        val upperMethod = method.trim().uppercase(Locale.ROOT)
        val normalizedPath = if (pathAndQuery.startsWith("/")) pathAndQuery else "/$pathAndQuery"
        val pathOnly = normalizedPath.substringBefore('?')
        val querySuffix = if (normalizedPath.contains('?')) {
            "?" + normalizedPath.substringAfter('?')
        } else {
            ""
        }

        val effectiveBody = if (upperMethod == "POST" && pathOnly == "/api/config" && bodyBytes.isNotEmpty()) {
            enrichConfigBodyForLegacy(bodyBytes)
        } else {
            bodyBytes
        }

        val primaryResp = executeRawHttpRequest(
            cleanIp = cleanIp,
            port = port,
            upperMethod = upperMethod,
            normalizedPath = normalizedPath,
            bodyBytes = effectiveBody,
            contentType = contentType,
            adminPin = adminPin,
            connectTimeoutMs = connectTimeoutMs,
            readTimeoutMs = readTimeoutMs
        )

        // 1. Chuyển đổi phản hồi GET /api/status của bản cũ v1.0.0..v1.0.7 sang lược đồ v1.0.10 chuẩn
        if (upperMethod == "GET" && pathOnly == "/api/status" && primaryResp.statusCode == 200 && primaryResp.body.isNotEmpty()) {
            try {
                val rawJson = JSONObject(String(primaryResp.body, Charsets.UTF_8))
                if (!rawJson.has("webview") && rawJson.has("versionCode")) {
                    val adaptedJson = adaptLegacyV1StatusJson(rawJson, cleanIp, port)
                    return ProxiedHttpResponse(
                        statusCode = 200,
                        contentType = "application/json; charset=utf-8",
                        body = adaptedJson.toString().toByteArray(Charsets.UTF_8)
                    )
                }
            } catch (_: Throwable) {
                // Giữ nguyên phản hồi gốc nếu không phải JSON phẳng cũ
            }
        }

        // 2. Fallback chụp màn hình cho TV Box bản cũ (/api/screenshot -> /api/web/screenshot)
        if ((upperMethod == "GET" || upperMethod == "HEAD") && pathOnly == "/api/screenshot" && primaryResp.statusCode == 404) {
            val legacyShot = executeRawHttpRequest(
                cleanIp = cleanIp,
                port = port,
                upperMethod = upperMethod,
                normalizedPath = "/api/web/screenshot$querySuffix",
                bodyBytes = ByteArray(0),
                contentType = null,
                adminPin = adminPin,
                connectTimeoutMs = connectTimeoutMs,
                readTimeoutMs = readTimeoutMs
            )
            if (legacyShot.statusCode == 503) {
                return ProxiedHttpResponse(statusCode = 204, contentType = null, body = ByteArray(0))
            }
            return legacyShot
        }

        // 3. Fallback điều khiển thao tác cho TV Box bản cũ (/api/action -> /api/web/navigate | /api/command | /api/web/action)
        if (upperMethod == "POST" && pathOnly == "/api/action" && primaryResp.statusCode == 404) {
            return forwardLegacyActionFallback(
                cleanIp = cleanIp,
                port = port,
                bodyBytes = bodyBytes,
                adminPin = adminPin,
                connectTimeoutMs = connectTimeoutMs,
                readTimeoutMs = readTimeoutMs
            )
        }

        // 4. Fallback quẹt thẻ RFID từ xa cho TV Box bản cũ (/api/card-scan -> /api/rfid/scan)
        if (upperMethod == "POST" && pathOnly == "/api/card-scan" && primaryResp.statusCode == 404) {
            val legacyScanBody = try {
                val parsed = JSONObject(String(bodyBytes, Charsets.UTF_8))
                val cardCode = parsed.optString("cardCode", "").trim()
                    .ifEmpty { parsed.optString("cardId", "").trim() }
                JSONObject().apply {
                    put("cardId", cardCode)
                    put("submit", parsed.optBoolean("submit", true))
                }.toString().toByteArray(Charsets.UTF_8)
            } catch (_: Throwable) {
                bodyBytes
            }
            val legacyScanResp = executeRawHttpRequest(
                cleanIp = cleanIp,
                port = port,
                upperMethod = "POST",
                normalizedPath = "/api/rfid/scan",
                bodyBytes = legacyScanBody,
                contentType = "application/json; charset=utf-8",
                adminPin = adminPin,
                connectTimeoutMs = connectTimeoutMs,
                readTimeoutMs = readTimeoutMs
            )
            return ensureJsonHasOkField(legacyScanResp)
        }

        return if (upperMethod == "POST") ensureJsonHasOkField(primaryResp) else primaryResp
    }

    private fun executeRawHttpRequest(
        cleanIp: String,
        port: Int,
        upperMethod: String,
        normalizedPath: String,
        bodyBytes: ByteArray,
        contentType: String?,
        adminPin: String?,
        connectTimeoutMs: Int,
        readTimeoutMs: Int
    ): ProxiedHttpResponse {
        val targetUrl = "http://$cleanIp:$port$normalizedPath"
        var conn: HttpURLConnection? = null
        try {
            conn = (URL(targetUrl).openConnection() as HttpURLConnection).apply {
                instanceFollowRedirects = false
                useCaches = false
                connectTimeout = connectTimeoutMs.coerceIn(200, 15_000)
                readTimeout = readTimeoutMs.coerceIn(200, 20_000)
                requestMethod = upperMethod
                setRequestProperty("X-Proxied-Hop", "1")
                setRequestProperty("Accept", "*/*")
                setRequestProperty("Connection", "close")
                if (!adminPin.isNullOrBlank()) {
                    setRequestProperty("X-Admin-Pin", adminPin.trim())
                }
                if (!contentType.isNullOrBlank()) {
                    setRequestProperty("Content-Type", contentType.trim())
                }
            }

            val shouldSendBody = upperMethod == "POST" || upperMethod == "PUT" || upperMethod == "PATCH"
            if (shouldSendBody) {
                conn.doOutput = true
                conn.setFixedLengthStreamingMode(bodyBytes.size)
                conn.outputStream.use { out ->
                    if (bodyBytes.isNotEmpty()) {
                        out.write(bodyBytes)
                    }
                    out.flush()
                }
            }

            val statusCode = try {
                conn.responseCode
            } catch (_: IOException) {
                conn.responseCode
            }
            val respContentType = conn.contentType

            if (statusCode == 204 || upperMethod == "HEAD") {
                drainQuietly(conn)
                return ProxiedHttpResponse(
                    statusCode = statusCode,
                    contentType = respContentType,
                    body = ByteArray(0)
                )
            }

            val responseStream: InputStream? = if (statusCode in 200..399) {
                try {
                    conn.inputStream
                } catch (_: IOException) {
                    conn.errorStream
                }
            } else {
                conn.errorStream ?: try {
                    conn.inputStream
                } catch (_: IOException) {
                    null
                }
            }

            val payload = if (responseStream != null) {
                responseStream.use { readBoundedBytes(it, MAX_PROXY_RESPONSE_BYTES) }
            } else {
                ByteArray(0)
            }

            return ProxiedHttpResponse(
                statusCode = statusCode,
                contentType = respContentType,
                body = payload
            )
        } catch (overflow: PayloadOverflowException) {
            val errBytes = JSONObject().apply {
                put("ok", false)
                put("error", "RESPONSE_TOO_LARGE")
                put("message", overflow.message ?: "Phản hồi từ thiết bị đích vượt quá giới hạn an toàn 4MB.")
            }.toString().toByteArray(Charsets.UTF_8)
            return ProxiedHttpResponse(
                statusCode = 502,
                contentType = "application/json; charset=utf-8",
                body = errBytes
            )
        } catch (e: Throwable) {
            AppStateHub.markPeerOfflineByEndpoint(cleanIp, port)
            val errBytes = JSONObject().apply {
                put("ok", false)
                put("error", "PEER_UNREACHABLE")
                put(
                    "message",
                    "Không thể kết nối tới TV Box tại $cleanIp:$port (${e.javaClass.simpleName})."
                )
                put("endpoint", "$cleanIp:$port")
            }.toString().toByteArray(Charsets.UTF_8)
            return ProxiedHttpResponse(
                statusCode = 502,
                contentType = "application/json; charset=utf-8",
                body = errBytes
            )
        } finally {
            try {
                conn?.disconnect()
            } catch (_: Throwable) {
            }
        }
    }

    /**
     * Bổ sung song song các trường JSON cũ (`applyAndConnect`, `autoEnterCheckInPage`, `adminPin`, `clearPin`)
     * để cùng một gói `POST /api/config` tương thích với cả TV Box bản cũ (`v1.0.7`) lẫn bản mới (`v1.0.10`).
     */
    private fun enrichConfigBodyForLegacy(bodyBytes: ByteArray): ByteArray {
        return try {
            val json = JSONObject(String(bodyBytes, Charsets.UTF_8))
            if (json.has("connectNow") && !json.has("applyAndConnect")) {
                json.put("applyAndConnect", json.optBoolean("connectNow", false))
            }
            if (json.has("autoRouteAfterLogin") && !json.has("autoEnterCheckInPage")) {
                val route = json.optString("autoRouteAfterLogin", "").trim()
                json.put("autoEnterCheckInPage", route == "/check-in-out")
            }
            if (json.has("mdnsAlias") && !json.has("mdnsHostname")) {
                val alias = json.optString("mdnsAlias", "").trim()
                if (alias.isNotEmpty()) {
                    json.put("mdnsHostname", LanHostIdentity.slugifyDnsPart(alias))
                }
            }
            if (json.has("newPin")) {
                val nextPin = json.optString("newPin", "").trim()
                if (nextPin.isEmpty()) {
                    if (!json.has("clearPin")) json.put("clearPin", true)
                } else {
                    if (!json.has("adminPin")) json.put("adminPin", nextPin)
                }
            }
            json.toString().toByteArray(Charsets.UTF_8)
        } catch (_: Throwable) {
            bodyBytes
        }
    }

    /**
     * Dịch yêu cầu `POST /api/action` từ Web Portal mới sang các endpoint cũ trên TV Box `v1.0.0` – `v1.0.7`
     * để thiết bị cũ hoạt động bình thường không cần bắt buộc cập nhật.
     */
    private fun forwardLegacyActionFallback(
        cleanIp: String,
        port: Int,
        bodyBytes: ByteArray,
        adminPin: String?,
        connectTimeoutMs: Int,
        readTimeoutMs: Int
    ): ProxiedHttpResponse {
        val parsed = try {
            JSONObject(String(bodyBytes, Charsets.UTF_8))
        } catch (_: Throwable) {
            JSONObject()
        }
        val action = parsed.optString("action", "").trim().lowercase(Locale.ROOT)
        val payload = parsed.optJSONObject("payload") ?: JSONObject()

        val (legacyPath, legacyBodyObj) = when (action) {
            "select_web_interface", "navigate" -> {
                val route = payload.optString("route", "").trim()
                val url = payload.optString("url", "").trim()
                "/api/web/navigate" to JSONObject().apply {
                    if (route.isNotEmpty()) put("route", route)
                    if (url.isNotEmpty()) put("url", url)
                }
            }
            "tap" -> {
                "/api/web/action" to JSONObject().apply {
                    put("type", "tap")
                    put("nx", payload.optDouble("nx", 0.5))
                    put("ny", payload.optDouble("ny", 0.5))
                }
            }
            "scroll" -> {
                "/api/web/action" to JSONObject().apply {
                    put("type", "scroll")
                    put("dx", payload.optInt("dx", 0))
                    put("dy", payload.optInt("dy", 0))
                }
            }
            "input_text" -> {
                "/api/web/action" to JSONObject().apply {
                    put("type", "text")
                    put("text", payload.optString("text", ""))
                    put("submit", payload.optBoolean("submit", false))
                }
            }
            "connect_now", "reload", "hard_reload", "relogin", "logout_web", "open_settings" -> {
                val mappedCmd = if (action == "hard_reload") "reload" else action
                "/api/command" to JSONObject().apply {
                    put("action", mappedCmd)
                }
            }
            "dismiss_update", "clear_logs" -> {
                val msg = JSONObject().apply {
                    put("ok", true)
                    put("message", "Thiết bị đang chạy phiên bản cũ (không bắt buộc cập nhật).")
                }.toString().toByteArray(Charsets.UTF_8)
                return ProxiedHttpResponse(200, "application/json; charset=utf-8", msg)
            }
            else -> {
                val msg = JSONObject().apply {
                    put("ok", false)
                    put(
                        "message",
                        "Thao tác '$action' chỉ hỗ trợ từ bản v1.0.8 trở lên (thiết bị cũ vẫn hoạt động ổn định, không bắt buộc cập nhật)."
                    )
                }.toString().toByteArray(Charsets.UTF_8)
                return ProxiedHttpResponse(400, "application/json; charset=utf-8", msg)
            }
        }

        val resp = executeRawHttpRequest(
            cleanIp = cleanIp,
            port = port,
            upperMethod = "POST",
            normalizedPath = legacyPath,
            bodyBytes = legacyBodyObj.toString().toByteArray(Charsets.UTF_8),
            contentType = "application/json; charset=utf-8",
            adminPin = adminPin,
            connectTimeoutMs = connectTimeoutMs,
            readTimeoutMs = readTimeoutMs
        )
        return ensureJsonHasOkField(resp)
    }

    /**
     * Chuẩn hóa JSON phản hồi của endpoint cũ luôn có khóa boolean `"ok"` để Web Portal và Batch xử lý đồng nhất.
     */
    private fun ensureJsonHasOkField(resp: ProxiedHttpResponse): ProxiedHttpResponse {
        if (resp.body.isEmpty()) return resp
        val isLikelyJson = resp.contentType?.contains("json", ignoreCase = true) == true ||
            (resp.body.firstOrNull()?.toInt()?.toChar() == '{')
        if (!isLikelyJson) return resp

        return try {
            val json = JSONObject(String(resp.body, Charsets.UTF_8))
            if (!json.has("ok")) {
                json.put("ok", resp.statusCode in 200..299)
                ProxiedHttpResponse(
                    statusCode = resp.statusCode,
                    contentType = "application/json; charset=utf-8",
                    body = json.toString().toByteArray(Charsets.UTF_8)
                )
            } else {
                resp
            }
        } catch (_: Throwable) {
            resp
        }
    }

    /**
     * Ánh xạ JSON phẳng từ `/api/status` của TV Box bản cũ (`v1.0.0` – `v1.0.7`) sang cấu trúc chuẩn mới,
     * đảm bảo mọi thẻ thông tin trên Web Portal hiển thị đầy đủ mà không ép thiết bị cũ phải cập nhật.
     */
    private fun adaptLegacyV1StatusJson(rawJson: JSONObject, cleanIp: String, port: Int): JSONObject {
        val verName = rawJson.optString("versionName", "1.0.7").trim().ifEmpty { "1.0.7" }
        val verCode = rawJson.optInt("versionCode", 1)
        val locked = rawJson.optBoolean("locked", false)
        val pinReq = rawJson.optBoolean("hasAdminPin", false) || locked

        val rawHost = rawJson.optString("mdnsHostname", "").trim().removeSuffix(".local")
        val fqdn = if (rawHost.isNotEmpty()) {
            "$rawHost.local"
        } else {
            "${LanConstants.DEFAULT_MDNS_HOST_LABEL}.local"
        }

        val webSess = rawJson.optJSONObject("webSession")
        val schoolOrAccount = webSess?.let { ws ->
            ws.optString("schoolName", "").trim().ifEmpty { ws.optString("accountName", "").trim() }
        }.orEmpty()

        val devName = when {
            schoolOrAccount.isNotEmpty() -> schoolOrAccount
            rawHost.isNotEmpty() && !rawHost.equals(LanConstants.DEFAULT_MDNS_HOST_LABEL, ignoreCase = true) ->
                "TV Box ($rawHost)"
            else -> "TV Box v$verName ($cleanIp)"
        }
        val deviceId = "v1_${cleanIp.replace('.', '_')}_$port"
        val lanIp = rawJson.optString("lanIp", cleanIp).trim().ifEmpty { cleanIp }
        val targetUrl = rawJson.optString("targetUrl", LanConstants.DEFAULT_TARGET_URL).trim()
            .ifEmpty { LanConstants.DEFAULT_TARGET_URL }
        val activeWebUrl = rawJson.optString("activeWebUrl", "").trim().ifEmpty { targetUrl }
        val autoRoute = if (rawJson.optBoolean("autoEnterCheckInPage", false)) "/check-in-out" else ""

        val loggedInBool = webSess?.optBoolean("loggedIn", false) == true
        val rawLoginState = rawJson.optString("loginState", "").uppercase(Locale.ROOT)
        val mappedLoginState = when {
            loggedInBool || rawLoginState == "SUCCESS" || rawLoginState == "LOGGED_IN" -> "LOGGED_IN"
            rawLoginState.contains("LOADING") || rawLoginState.contains("LOGGING") -> "LOGGING_IN"
            rawLoginState.contains("ERROR") || rawLoginState.contains("FAIL") -> "LOGIN_ERROR"
            else -> "IDLE"
        }

        val rawUpdState = rawJson.optString("updateState", "IDLE").uppercase(Locale.ROOT)
        val updateAvail = rawJson.optBoolean("updateAvailable", false)
        val mappedUpdStatus = when {
            rawUpdState in setOf("CHECKING", "DOWNLOADING", "READY_TO_INSTALL", "UP_TO_DATE", "UPDATE_AVAILABLE", "ERROR", "INSTALLING") ->
                rawUpdState
            updateAvail -> "UPDATE_AVAILABLE"
            else -> "IDLE"
        }

        val logsArr = JSONArray()
        val rawLogs = rawJson.optJSONArray("logs")
        if (rawLogs != null) {
            for (i in 0 until rawLogs.length()) {
                val elem = rawLogs.opt(i)
                when (elem) {
                    is JSONObject -> logsArr.put(elem)
                    is String -> {
                        val line = elem.trim()
                        val hasTimeBracket = line.startsWith("[") && line.contains("]")
                        val timePart = if (hasTimeBracket) {
                            line.substringAfter('[').substringBefore(']').trim()
                        } else {
                            "--:--:--"
                        }
                        val msgPart = if (hasTimeBracket) {
                            line.substringAfter(']').trim()
                        } else {
                            line
                        }
                        val inferredLevel = when {
                            msgPart.contains("lỗi", ignoreCase = true) || msgPart.contains("error", ignoreCase = true) -> "ERROR"
                            msgPart.contains("cảnh báo", ignoreCase = true) || msgPart.contains("warn", ignoreCase = true) -> "WARN"
                            else -> "INFO"
                        }
                        logsArr.put(
                            JSONObject().apply {
                                put("timestampMs", 0L)
                                put("time", timePart)
                                put("level", inferredLevel)
                                put("message", msgPart)
                            }
                        )
                    }
                }
            }
        }

        return JSONObject().apply {
            put("ok", true)
            put("legacyProtocol", true)
            put("hostname", fqdn)
            put("uniqueHostname", fqdn)
            put("isCoordinator", false)
            put("port", port)
            put("lanIps", JSONArray().put(lanIp))

            put(
                "network",
                JSONObject().apply {
                    put("lanConnected", true)
                    put("internetConnected", rawJson.optBoolean("internetConnected", true))
                    put("transport", "LAN")
                    put("lanIps", JSONArray().put(lanIp))
                }
            )

            put(
                "app",
                JSONObject().apply {
                    put("name", "CardReader")
                    put("legacyProtocol", true)
                    put("deviceId", deviceId)
                    put("deviceName", devName)
                    put("mdnsAlias", rawHost)
                    put("uniqueHostname", fqdn)
                    put("isCoordinator", false)
                    put("versionName", verName)
                    put("versionCode", verCode)
                    put("currentScreen", rawJson.optString("currentScreen", "WEBVIEW").uppercase(Locale.ROOT))
                    put("uptimeSeconds", 0L)
                    put("countdownRemaining", 0)
                    put("countdownPaused", false)
                    put("pinRequired", pinReq)
                }
            )

            put(
                "config",
                JSONObject().apply {
                    put("username", rawJson.optString("username", ""))
                    put("hasPassword", rawJson.optBoolean("hasPassword", false))
                    put("targetUrl", targetUrl)
                    put("autoRouteAfterLogin", autoRoute)
                    put("countdownSeconds", 30)
                    put("deviceName", devName)
                    put("deviceId", deviceId)
                    put("mdnsAlias", rawHost)
                    put("uniqueHostname", fqdn)
                    put("hasPin", pinReq)
                    put("githubRepo", rawJson.optString("githubRepo", LanConstants.DEFAULT_GITHUB_REPO))
                    put("hasGithubToken", false)
                    put("autoCheckUpdate", true)
                    put("autoInstallUpdate", false)
                    put("dismissedUpdateVersion", "")
                }
            )

            put(
                "webview",
                JSONObject().apply {
                    put("currentUrl", activeWebUrl)
                    put("pageTitle", schoolOrAccount)
                    put("isLoading", false)
                    put("progress", 100)
                    put("canGoBack", true)
                    put("canGoForward", false)
                    put("loginState", mappedLoginState)
                    put(
                        "loggedInUser",
                        webSess?.optString("accountName", "").orEmpty()
                            .ifEmpty { rawJson.optString("username", "") }
                    )
                    put("zoomPercent", 100)
                    put("lastCardCode", "")
                    put("lastCardTimestampMs", 0L)
                    put(
                        "lastError",
                        if (locked) {
                            "Thiết bị phiên bản cũ (v$verName) đang bật Mã PIN — bấm 'Nhập mã PIN' trên thanh công cụ để mở khóa đầy đủ."
                        } else {
                            rawJson.optString("lastError", "")
                        }
                    )
                }
            )

            put(
                "update",
                JSONObject().apply {
                    put("status", mappedUpdStatus)
                    put(
                        "message",
                        rawJson.optString("updateMessage", "").trim().ifEmpty {
                            "Thiết bị đang chạy bản v$verName (ổn định — không bắt buộc cập nhật, có thể nâng cấp OTA bất kỳ lúc nào)."
                        }
                    )
                    put("currentVersion", verName)
                    put("latestVersion", rawJson.optString("latestVersion", ""))
                    put("releaseTitle", "")
                    put("releaseNotes", rawJson.optString("latestNotes", ""))
                    put("publishedAt", "")
                    put("apkFileName", "")
                    put("apkDownloadUrl", "")
                    put("apkSizeBytes", 0L)
                    put("downloadedBytes", 0L)
                    put("downloadProgress", rawJson.optInt("updateProgress", 0))
                    put("updateAvailable", updateAvail)
                    put("rawUpdateAvailable", updateAvail)
                    put("dismissedByAdmin", false)
                    put("dismissedVersion", "")
                    put("autoInstallUpdate", false)
                    put("mandatory", false)
                    put("lastCheckedTime", "")
                }
            )

            put("logs", logsArr)
        }
    }

    /**
     * Thăm dò thông tin định danh của một TV Box tại `http://ip:port/api/lan/identity`
     * (tự động fallback về `/api/status` nếu thiết bị đích chạy phiên bản cũ `v1.0.x` trả 404).
     */
    fun probePeerIdentity(
        ip: String,
        port: Int = LanConstants.DEFAULT_HTTP_PORT,
        manualAdded: Boolean = false,
        timeoutMs: Int = 900,
        allowLoopback: Boolean = false
    ): PeerDeviceInfo? {
        val cleanIp = ip.trim()
        if (!isValidEndpoint(cleanIp, port, allowLoopback)) {
            return null
        }

        val safeTimeout = timeoutMs.coerceIn(180, 10_000)
        val identityProbe = executeJsonGet("http://$cleanIp:$port/api/lan/identity", safeTimeout)
        if (identityProbe.first == 200 && identityProbe.second != null) {
            val json = identityProbe.second!!
            if (isValidCardReaderPayload(json)) {
                return PeerDeviceInfo.fromIdentityJson(
                    json = json,
                    fallbackIp = cleanIp,
                    fallbackPort = port,
                    manualAdded = manualAdded
                )?.copy(ip = cleanIp, port = port)
            }
            return null
        }

        // Hỗ trợ tương thích ngược với TV Box đang chạy bản cũ (v1.0.0 - v1.0.7) chưa có /api/lan/identity
        if (identityProbe.first == 404) {
            val statusProbe = executeJsonGet("http://$cleanIp:$port/api/status", safeTimeout)
            if (statusProbe.first == 200 && statusProbe.second != null) {
                val json = statusProbe.second!!
                if (isValidCardReaderPayload(json)) {
                    return PeerDeviceInfo.fromIdentityJson(
                        json = json,
                        fallbackIp = cleanIp,
                        fallbackPort = port,
                        manualAdded = manualAdded
                    )?.copy(ip = cleanIp, port = port)
                }
            }
        }

        return null
    }

    private fun isValidEndpoint(ip: String, port: Int, allowLoopback: Boolean): Boolean {
        val portRange = if (allowLoopback) 1..65535 else 1024..65535
        if (port !in portRange) return false
        return NetworkUtils.isAllowedLanPeerIpv4(ip, allowLoopback = allowLoopback)
    }

    private fun isValidCardReaderPayload(json: JSONObject): Boolean {
        if (json.optBoolean("ok", false)) {
            val appStr = json.optString("app", "")
            val appTypeStr = json.optString("appType", "")
            if (appStr.equals("CardReader", ignoreCase = true) || appTypeStr.equals("CARDREADER", ignoreCase = true)) return true
            if (appStr.equals("Paluzz", ignoreCase = true) || appTypeStr.equals("PALUZZ", ignoreCase = true)) return true
            if (json.optJSONObject("webview") != null && json.optJSONObject("config") != null) return true
        }
        // Nhận diện cấu trúc /api/status của các TV Box phiên bản cũ v1.0.0 - v1.0.7
        if (json.has("versionCode") && (json.has("hasAdminPin") || json.has("locked") || json.has("controlUrlLocalhost"))) {
            return true
        }
        return false
    }

    private fun executeJsonGet(url: String, timeoutMs: Int): Pair<Int, JSONObject?> {
        var conn: HttpURLConnection? = null
        return try {
            conn = (URL(url).openConnection() as HttpURLConnection).apply {
                instanceFollowRedirects = false
                useCaches = false
                connectTimeout = timeoutMs
                readTimeout = timeoutMs
                requestMethod = "GET"
                setRequestProperty("Accept", "application/json")
                setRequestProperty("X-Proxied-Hop", "1")
                setRequestProperty("Connection", "close")
            }
            val code = conn.responseCode
            if (code == 200) {
                val rawBytes = conn.inputStream.use { readBoundedBytes(it, MAX_IDENTITY_RESPONSE_BYTES) }
                val parsed = JSONObject(String(rawBytes, Charsets.UTF_8))
                200 to parsed
            } else {
                drainQuietly(conn)
                code to null
            }
        } catch (_: Throwable) {
            -1 to null
        } finally {
            try {
                conn?.disconnect()
            } catch (_: Throwable) {
            }
        }
    }

    @Throws(IOException::class)
    private fun readBoundedBytes(input: InputStream, maxBytes: Int): ByteArray {
        val out = ByteArrayOutputStream(1024)
        val buffer = ByteArray(8192)
        var total = 0
        while (true) {
            val read = input.read(buffer)
            if (read == -1) break
            total += read
            if (total > maxBytes) {
                throw PayloadOverflowException(
                    "Phản hồi từ thiết bị đích vượt quá giới hạn an toàn ${maxBytes / (1024 * 1024)}MB."
                )
            }
            out.write(buffer, 0, read)
        }
        return out.toByteArray()
    }

    private fun drainQuietly(conn: HttpURLConnection) {
        try {
            conn.inputStream?.close()
        } catch (_: Throwable) {
        }
        try {
            conn.errorStream?.close()
        } catch (_: Throwable) {
        }
    }
}
