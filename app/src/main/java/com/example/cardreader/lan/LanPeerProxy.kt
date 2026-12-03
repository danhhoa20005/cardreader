package com.example.cardreader.lan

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
     * Thăm dò thông tin định danh của một TV Box tại `http://ip:port/api/lan/identity`
     * (tự động fallback về `/api/status` nếu thiết bị đích chạy phiên bản v2.0.0 cũ trả 404).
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

        // Hỗ trợ tương thích ngược với TV Box đang chạy bản v2.0 cũ chưa có /api/lan/identity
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
        if (!json.optBoolean("ok", false)) return false
        if (json.optString("app", "") == "CardReader") return true
        return json.optJSONObject("webview") != null && json.optJSONObject("config") != null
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
