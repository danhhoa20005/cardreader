package com.example.cardreader.lan

import org.json.JSONArray
import org.json.JSONObject
import java.io.BufferedInputStream
import java.io.BufferedOutputStream
import java.io.ByteArrayOutputStream
import java.io.EOFException
import java.io.InputStream
import java.net.DatagramPacket
import java.net.HttpURLConnection
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.MulticastSocket
import java.net.Socket
import java.net.URI
import java.net.URL
import java.security.MessageDigest
import java.security.SecureRandom
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.concurrent.ConcurrentLinkedQueue
import java.util.concurrent.Executors
import java.util.concurrent.ScheduledExecutorService
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import javax.net.ssl.SSLSocket
import javax.net.ssl.SSLSocketFactory

/**
 * Bộ Client kết nối 2 chiều từ Android TV Box (Client) về Máy chủ Trung Tâm (Central Server):
 * - Tự động tìm máy tính Server cắm cùng mạng dây LAN / Switch qua sóng UDP `53541` (0 cần gõ IP).
 * - Kết nối từ xa qua Internet từ mọi trường học / tỉnh thành bằng WebSocket chuẩn RFC 6455 (`ws://` hoặc `wss://` TLS)
 *   kèm cơ chế tự động chuyển sang HTTP Heartbeat (`/api/device/sync`) nếu mạng trường chặn WebSocket.
 * - Thực thi trọn vẹn 100% lệnh điều khiển từ xa y hệt Localhost `:8686`: đổi tài khoản, đổi hệ thống Web,
 *   chuyển trang hiển thị, chạm màn hình TV, phím Remote D-Pad, quẹt thẻ thử từ xa, truyền ảnh màn hình trực tiếp
 *   theo yêu cầu (on-demand) và cập nhật APK từ GitHub.
 */
class CentralServerClient(
    private val configProvider: () -> AppConfig,
    private val configSaver: (AppConfig) -> AppConfig,
    private val deviceTokenProvider: () -> String,
    private val deviceTokenSaver: (String) -> Unit,
    private val pairingCodeProvider: () -> String,
    private val pairingCodeSaver: (String) -> Unit,
    private val appliedRevisionProvider: () -> Int,
    private val appliedRevisionSaver: (Int) -> Unit,
    private val dispatcher: LanCommandDispatcher,
    private val screenshotProvider: () -> ByteArray? = { AppStateHub.captureScreenshotJpeg(maxWidth = 854, quality = 65) },
    private val enableUdpLanBeaconDiscovery: Boolean = true,
    private val allowLoopbackForTest: Boolean = false,
    private val enableDefaultCloudFallback: Boolean = !allowLoopbackForTest,
    private val rebootCapabilityProvider: () -> String = { "ANDROID" },
    private val accessibilityEnabledProvider: () -> Boolean = { AppStateHub.accessibilityEnabled },
    private val clockMs: () -> Long = System::currentTimeMillis
) {

    constructor(
        configStore: AppConfigStore,
        dispatcher: LanCommandDispatcher,
        rebootCapabilityProvider: () -> String = { "ANDROID" },
        accessibilityEnabledProvider: () -> Boolean = { AppStateHub.accessibilityEnabled }
    ) : this(
        configProvider = configStore::load,
        configSaver = configStore::save,
        deviceTokenProvider = configStore::getOrCreateCentralDeviceToken,
        deviceTokenSaver = configStore::saveCentralDeviceToken,
        pairingCodeProvider = configStore::getOrCreateCentralPairingCode,
        pairingCodeSaver = configStore::saveCentralPairingCode,
        appliedRevisionProvider = configStore::getCentralAppliedRevision,
        appliedRevisionSaver = configStore::saveCentralAppliedRevision,
        dispatcher = dispatcher,
        rebootCapabilityProvider = rebootCapabilityProvider,
        accessibilityEnabledProvider = accessibilityEnabledProvider
    )

    companion object {
        private const val WS_GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11"
        private const val BASE64_CHARS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/"
        private val BASE64_LOOKUP = IntArray(256) { -1 }.apply {
            for (i in BASE64_CHARS.indices) this[BASE64_CHARS[i].code] = i
        }
        private const val HEARTBEAT_CHECK_TICK_MS = 4_000L
        private const val DEFAULT_HEARTBEAT_INTERVAL_MS = 18_000L
        private const val MIN_ADAPTIVE_HEARTBEAT_MS = 12_000L
        private const val MAX_ADAPTIVE_HEARTBEAT_MS = 48_000L
        private const val RUSH_HOUR_COALESCE_WINDOW_MS = 2_800L
        private const val FULL_LOGS_REFRESH_INTERVAL_MS = 120_000L
        private const val SCREENSHOT_STREAM_INTERVAL_MS = 2_100L
        private const val UDP_DISCOVER_INTERVAL_MS = 15_000L
        private const val TCP_CONNECT_TIMEOUT_MS = 3_800
        private const val WS_READ_IDLE_TIMEOUT_MS = 78_000
        private const val HTTP_TIMEOUT_MS = 5_500
        private const val MAX_WS_MESSAGE_BYTES = 8 * 1024 * 1024L
        private const val MDNS_MULTICAST_GROUP = "224.0.0.251"
        private const val MDNS_UDP_PORT = 5353
        private const val DEFAULT_CENTRAL_LAN_PORT = 9090
        private val ACCEPTED_CENTRAL_MDNS_HOSTS = setOf(
            "cmis.local",
            "webtong.local",
            "serverchamcong.local"
        )

        internal fun buildMdnsCentralServerQueryPacket(txId: Int = 0x434D): ByteArray {
            val out = ByteArrayOutputStream(64)
            fun writeU16(v: Int) {
                out.write((v ushr 8) and 0xFF)
                out.write(v and 0xFF)
            }
            fun writeQName(fqdn: String) {
                for (label in fqdn.split('.')) {
                    if (label.isEmpty()) continue
                    val b = label.toByteArray(Charsets.UTF_8)
                    out.write(b.size and 0x3F)
                    out.write(b)
                }
                out.write(0)
            }
            writeU16(txId and 0xFFFF)
            writeU16(0x0000) // Standard query
            writeU16(2)      // QDCOUNT = 2 (cmis.local + webtong.local)
            writeU16(0)
            writeU16(0)
            writeU16(0)
            for (host in listOf("cmis.local", "webtong.local")) {
                writeQName(host)
                writeU16(1)      // TYPE A
                writeU16(0x8001) // CLASS IN + Unicast-Response (QU)
            }
            return out.toByteArray()
        }

        internal fun parseMdnsCentralServerIpv4(data: ByteArray, offset: Int, length: Int): String? {
            if (length < 24 || offset < 0 || offset + length > data.size) return null
            val end = offset + length
            fun u16(pos: Int): Int =
                ((data[pos].toInt() and 0xFF) shl 8) or (data[pos + 1].toInt() and 0xFF)

            val flags = u16(offset + 2)
            if ((flags and 0x8000) == 0 || (flags and 0x000F) != 0) return null
            val qdCount = u16(offset + 4)
            val anCount = u16(offset + 6)
            if (anCount !in 1..24 || qdCount !in 0..24) return null

            fun readName(startPos: Int): Pair<String, Int>? {
                val labels = mutableListOf<String>()
                var p = startPos
                var nextPos = -1
                var jumps = 0
                while (p < end && jumps < 12) {
                    val len = data[p].toInt() and 0xFF
                    if (len == 0) {
                        if (nextPos < 0) nextPos = p + 1
                        return labels.joinToString(".").lowercase(Locale.ROOT) to nextPos
                    }
                    if ((len and 0xC0) == 0xC0) {
                        if (p + 1 >= end) return null
                        if (nextPos < 0) nextPos = p + 2
                        val ptr = offset + (((len and 0x3F) shl 8) or (data[p + 1].toInt() and 0xFF))
                        if (ptr < offset || ptr >= end) return null
                        p = ptr
                        jumps++
                        continue
                    }
                    if ((len and 0xC0) != 0 || p + 1 + len > end) return null
                    labels.add(String(data, p + 1, len, Charsets.UTF_8))
                    p += 1 + len
                }
                return null
            }

            var pos = offset + 12
            for (q in 0 until qdCount) {
                val (_, afterName) = readName(pos) ?: return null
                if (afterName + 4 > end) return null
                pos = afterName + 4
            }
            for (a in 0 until anCount) {
                val (rrName, afterName) = readName(pos) ?: return null
                if (afterName + 10 > end) return null
                val rrType = u16(afterName)
                val rdLen = u16(afterName + 8)
                val rdataPos = afterName + 10
                if (rdataPos + rdLen > end) return null
                if (rrType == 1 && rdLen == 4 && rrName in ACCEPTED_CENTRAL_MDNS_HOSTS) {
                    val b0 = data[rdataPos].toInt() and 0xFF
                    val b1 = data[rdataPos + 1].toInt() and 0xFF
                    val b2 = data[rdataPos + 2].toInt() and 0xFF
                    val b3 = data[rdataPos + 3].toInt() and 0xFF
                    return "$b0.$b1.$b2.$b3"
                }
                pos = rdataPos + rdLen
            }
            return null
        }

        /**
         * Mã hóa Base64 thuần Kotlin tương thích từ Android 6.0 (API 23) lẫn môi trường kiểm thử JUnit JVM.
         */
        fun encodeBase64(data: ByteArray): String {
            if (data.isEmpty()) return ""
            val out = StringBuilder(((data.size + 2) / 3) * 4)
            var i = 0
            while (i < data.size) {
                val b0 = data[i].toInt() and 0xFF
                val b1 = if (i + 1 < data.size) data[i + 1].toInt() and 0xFF else 0
                val b2 = if (i + 2 < data.size) data[i + 2].toInt() and 0xFF else 0
                val triple = (b0 shl 16) or (b1 shl 8) or b2

                out.append(BASE64_CHARS[(triple ushr 18) and 0x3F])
                out.append(BASE64_CHARS[(triple ushr 12) and 0x3F])
                out.append(if (i + 1 < data.size) BASE64_CHARS[(triple ushr 6) and 0x3F] else '=')
                out.append(if (i + 2 < data.size) BASE64_CHARS[triple and 0x3F] else '=')
                i += 3
            }
            return out.toString()
        }

        fun decodeBase64(input: String): ByteArray {
            if (input.isBlank()) return ByteArray(0)
            val out = ByteArrayOutputStream((input.length * 3) / 4)
            var acc = 0
            var bits = 0
            for (ch in input) {
                if (ch == '=') break
                val code = ch.code
                if (code >= 256) continue
                val v = BASE64_LOOKUP[code]
                if (v < 0) continue
                acc = (acc shl 6) or v
                bits += 6
                if (bits >= 8) {
                    bits -= 8
                    out.write((acc ushr bits) and 0xFF)
                }
            }
            return out.toByteArray()
        }
    }

    private val running = AtomicBoolean(false)
    private val applyingServerConfig = AtomicBoolean(false)
    private val livePushScheduled = AtomicBoolean(false)
    private val pendingHttpAcks = ConcurrentLinkedQueue<JSONObject>()
    private val secureRandom = SecureRandom()
    private val wakeLockObj = Object()
    private val startedAtMs = clockMs()
    private val triedSiblingSync = AtomicBoolean(false)

    @Volatile
    private var lastCriticalLiveSig: String = ""

    @Volatile
    private var lastHighFreqLiveSig: String = ""

    @Volatile
    private var serverRecommendedHeartbeatMs: Long = DEFAULT_HEARTBEAT_INTERVAL_MS

    @Volatile
    private var lastAnySyncSentAtMs: Long = 0L

    @Volatile
    private var lastSentLogsSig: String = ""

    @Volatile
    private var lastFullLogsSentAtMs: Long = 0L

    private val hubLiveStateListener: () -> Unit = {
        onLocalLiveStateMayHaveChanged()
    }

    @Volatile
    private var discoveredLanServerUrl: String = ""

    @Volatile
    private var activeWs: CentralWsConnection? = null

    @Volatile
    private var watchScreenUntilMs: Long = 0L

    @Volatile
    private var lastScreenshotSentAtMs: Long = 0L

    @Volatile
    private var wsWorkerThread: Thread? = null

    @Volatile
    private var udpBeaconSocket: MulticastSocket? = null

    @Volatile
    private var udpReceiverThread: Thread? = null

    @Volatile
    private var scheduler: ScheduledExecutorService? = null

    private val stateChangePushDebouncer = Runnable {
        pushImmediateStatusIfConnected()
    }

    @Synchronized
    fun start() {
        if (running.getAndSet(true)) return

        val initialCfg = configProvider()
        val code = pairingCodeProvider()
        deviceTokenProvider()
        AppStateHub.updateCentralState {
            it.copy(
                configuredUrl = initialCfg.centralServerUrl,
                pairingCode = code,
                appliedRevision = appliedRevisionProvider(),
                message = if (initialCfg.centralServerUrl.isNotEmpty()) {
                    "Đang kết nối tới Server Trung Tâm (${initialCfg.centralServerUrl})..."
                } else {
                    "Mã Box: $code • Tự động kết nối hệ sinh thái CMIS (LAN cmis.local / cmis.io.vn)"
                }
            )
        }

        val exec = Executors.newScheduledThreadPool(2) { r ->
            Thread(r, "CardReader-CentralClient-Timer").apply { isDaemon = true }
        }
        scheduler = exec
        AppStateHub.addStateListener(hubLiveStateListener)

        if (enableUdpLanBeaconDiscovery) {
            startUdpBeaconListener(exec)
            exec.execute { syncFromLocalPaluzzSiblingIfUnconfigured() }
        }

        val worker = Thread({ runPersistentConnectionLoop() }, "CardReader-CentralClient-WS").apply {
            isDaemon = true
            start()
        }
        wsWorkerThread = worker

        // Định kỳ kiểm tra nhịp tim thích ứng (tự giãn 18s..48s theo điều phối từ Server Trung Tâm)
        exec.scheduleWithFixedDelay(
            { periodicSyncTick() },
            HEARTBEAT_CHECK_TICK_MS,
            HEARTBEAT_CHECK_TICK_MS,
            TimeUnit.MILLISECONDS
        )

        // Luồng chụp ảnh màn hình theo yêu cầu (chỉ hoạt động trong khoảng thời gian Admin đang mở xem Box này)
        exec.scheduleWithFixedDelay(
            { streamScreenshotTickIfWatched() },
            1_800L,
            SCREENSHOT_STREAM_INTERVAL_MS,
            TimeUnit.MILLISECONDS
        )
    }

    @Synchronized
    fun stop() {
        if (!running.getAndSet(false)) return
        AppStateHub.removeStateListener(hubLiveStateListener)
        synchronized(wakeLockObj) {
            wakeLockObj.notifyAll()
        }
        try {
            activeWs?.closeQuietly()
        } catch (_: Throwable) {
        }
        activeWs = null

        try {
            udpBeaconSocket?.close()
        } catch (_: Throwable) {
        }
        udpBeaconSocket = null

        try {
            scheduler?.shutdownNow()
        } catch (_: Throwable) {
        }
        scheduler = null

        try {
            wsWorkerThread?.interrupt()
        } catch (_: Throwable) {
        }
        wsWorkerThread = null

        try {
            udpReceiverThread?.interrupt()
        } catch (_: Throwable) {
        }
        udpReceiverThread = null
    }

    fun isRunning(): Boolean = running.get()

    /**
     * Gọi khi cấu hình trên TV Box vừa thay đổi hoặc mạng vừa khôi phục để kết nối / báo cáo ngay lập tức.
     */
    fun notifyConfigOrNetworkChanged() {
        if (!running.get()) return
        val cfg = configProvider()
        AppStateHub.updateCentralState {
            it.copy(
                configuredUrl = cfg.centralServerUrl,
                pairingCode = pairingCodeProvider()
            )
        }
        val ws = activeWs
        val targetUrls = resolveCandidateServerUrls(cfg)
        if (ws != null && !ws.isClosed() && ws.baseServerUrl in targetUrls) {
            try {
                scheduler?.schedule(stateChangePushDebouncer, 250L, TimeUnit.MILLISECONDS)
            } catch (_: Throwable) {
            }
        } else {
            ws?.closeQuietly()
            wakeWorkerNow()
        }
    }

    private fun wakeWorkerNow() {
        synchronized(wakeLockObj) {
            wakeLockObj.notifyAll()
        }
    }

    private fun waitInterruptibly(ms: Long) {
        if (!running.get() || ms <= 0L) return
        synchronized(wakeLockObj) {
            try {
                wakeLockObj.wait(ms)
            } catch (_: InterruptedException) {
            }
        }
    }

    internal fun resolveCandidateServerUrls(cfg: AppConfig = configProvider()): List<String> {
        val list = LinkedHashSet<String>()
        val explicitUrls = AppConfigStore.splitCentralServerUrls(cfg.centralServerUrl)
        val lanDiscovered = AppConfigStore.normalizeSingleCentralServerUrl(discoveredLanServerUrl)
        if (explicitUrls.isNotEmpty()) {
            list.addAll(explicitUrls)
            if (lanDiscovered.isNotEmpty()) list.add(lanDiscovered)
        } else {
            // Chế độ Zero-Touch (0 cần cài đặt): ưu tiên Server LAN (0ms) -> tự động kết nối hệ sinh thái https://cmis.io.vn
            if (lanDiscovered.isNotEmpty()) {
                list.add(lanDiscovered)
            }
            if (enableDefaultCloudFallback && !AppConfigStore.isExplicitLanOnlyServerSetting(cfg.centralServerUrl)) {
                list.add(LanConstants.DEFAULT_ECOSYSTEM_CENTRAL_URL)
            }
        }
        return list.toList()
    }

    /**
     * Đồng bộ hệ sinh thái trên cùng TV Box: nếu máy cũng đang cài ứng dụng Chấm công `paluzz` (:8080)
     * và đã cấu hình Tên trường / Nhóm hoặc Server riêng, tự động thừa hưởng để kỹ thuật không phải nhập 2 lần.
     */
    private fun syncFromLocalPaluzzSiblingIfUnconfigured() {
        if (!triedSiblingSync.compareAndSet(false, true)) return
        val cur = configProvider()
        if (cur.centralServerUrl.isNotEmpty() && cur.schoolGroup.isNotEmpty()) return
        var conn: HttpURLConnection? = null
        try {
            conn = (URL("http://127.0.0.1:8080/api/status").openConnection() as HttpURLConnection).apply {
                requestMethod = "GET"
                connectTimeout = 450
                readTimeout = 600
            }
            if (conn.responseCode != 200) return
            val json = JSONObject(conn.inputStream.bufferedReader(Charsets.UTF_8).use { it.readText() })
            val cs = json.optJSONObject("centralServer")
            val siblingUrl = AppConfigStore.normalizeCentralServerUrl(cs?.optString("serverUrl", "").orEmpty())
            val siblingGroup = cs?.optString("groupName", "")?.trim().orEmpty()
                .ifEmpty { json.optString("orgName", "").trim() }
            val nextUrl = cur.centralServerUrl.ifEmpty { siblingUrl }
            val nextGroup = cur.schoolGroup.ifEmpty { siblingGroup }
            if (nextUrl != cur.centralServerUrl || nextGroup != cur.schoolGroup) {
                configSaver(cur.copy(centralServerUrl = nextUrl, schoolGroup = nextGroup))
                wakeWorkerNow()
            }
        } catch (_: Throwable) {
        } finally {
            try { conn?.disconnect() } catch (_: Throwable) {}
        }
    }

    // =========================================================================
    // 1. Tự động phát hiện máy tính chạy Server Trung Tâm cắm cùng mạng LAN (UDP 53541)
    // =========================================================================

    private fun startUdpBeaconListener(exec: ScheduledExecutorService) {
        val socket = try {
            MulticastSocket(null).apply {
                reuseAddress = true
                broadcast = true
                bind(InetSocketAddress(LanConstants.CENTRAL_BEACON_UDP_PORT))
            }
        } catch (_: Throwable) {
            try {
                MulticastSocket(null).apply {
                    reuseAddress = true
                    broadcast = true
                    bind(InetSocketAddress(0))
                }
            } catch (_: Throwable) {
                null
            }
        } ?: return

        udpBeaconSocket = socket
        try {
            val group = InetAddress.getByName(LanConstants.DISCOVERY_MULTICAST_GROUP)
            val groupSock = InetSocketAddress(group, LanConstants.CENTRAL_BEACON_UDP_PORT)
            val nifs = NetworkUtils.getActiveNetworkInterfacesForMulticast()
            if (nifs.isNotEmpty()) {
                for (nif in nifs) {
                    try {
                        socket.joinGroup(groupSock, nif)
                    } catch (_: Throwable) {
                    }
                }
            } else {
                @Suppress("DEPRECATION")
                socket.joinGroup(group)
            }
        } catch (_: Throwable) {
        }

        val receiver = Thread({
            val buf = ByteArray(4096)
            while (running.get() && !socket.isClosed) {
                val pkt = DatagramPacket(buf, buf.size)
                try {
                    socket.receive(pkt)
                    handleIncomingBeaconPacket(pkt)
                } catch (_: Throwable) {
                    if (!running.get() || socket.isClosed) break
                }
            }
        }, "CardReader-CentralBeacon-Listener").apply {
            isDaemon = true
            start()
        }
        udpReceiverThread = receiver

        exec.execute { sendUdpDiscoverCentralServer() }
        exec.scheduleWithFixedDelay(
            {
                if (activeWs?.isClosed() != false) {
                    sendUdpDiscoverCentralServer()
                }
            },
            UDP_DISCOVER_INTERVAL_MS,
            UDP_DISCOVER_INTERVAL_MS,
            TimeUnit.MILLISECONDS
        )
    }

    private fun sendUdpDiscoverCentralServer() {
        val sock = udpBeaconSocket ?: return
        if (sock.isClosed) return
        val payload = """{"type":"DISCOVER_CENTRAL_SERVER"}""".toByteArray(Charsets.UTF_8)
        try {
            val group = InetAddress.getByName(LanConstants.DISCOVERY_MULTICAST_GROUP)
            sock.send(DatagramPacket(payload, payload.size, group, LanConstants.CENTRAL_BEACON_UDP_PORT))
        } catch (_: Throwable) {
        }
        for (bcast in NetworkUtils.getSubnetBroadcastAddresses()) {
            try {
                sock.send(DatagramPacket(payload, payload.size, bcast, LanConstants.CENTRAL_BEACON_UDP_PORT))
            } catch (_: Throwable) {
            }
        }
        // Kênh dò dự phòng thứ 2 qua mDNS chuẩn (224.0.0.251:5353 hỏi cmis.local & webtong.local) xuyên Switch chặn cổng 53541
        try {
            val mdnsQuery = buildMdnsCentralServerQueryPacket()
            val mdnsGroup = InetAddress.getByName(MDNS_MULTICAST_GROUP)
            sock.send(DatagramPacket(mdnsQuery, mdnsQuery.size, mdnsGroup, MDNS_UDP_PORT))
        } catch (_: Throwable) {
        }
    }

    private fun handleIncomingBeaconPacket(packet: DatagramPacket) {
        if (packet.length <= 2 || packet.length > 4096) return
        val senderIp = packet.address?.hostAddress?.trim().orEmpty()
        if (!NetworkUtils.isAllowedLanPeerIpv4(senderIp, allowLoopback = allowLoopbackForTest)) return

        val firstByte = packet.data[packet.offset].toInt() and 0xFF
        if (firstByte != '{'.code) {
            val mdnsIp = parseMdnsCentralServerIpv4(packet.data, packet.offset, packet.length) ?: return
            if (!NetworkUtils.isAllowedLanPeerIpv4(mdnsIp, allowLoopback = allowLoopbackForTest)) return
            val mdnsLanUrl = AppConfigStore.normalizeSingleCentralServerUrl("http://$mdnsIp:$DEFAULT_CENTRAL_LAN_PORT")
            if (mdnsLanUrl.isNotEmpty() && mdnsLanUrl != discoveredLanServerUrl) {
                discoveredLanServerUrl = mdnsLanUrl
                AppStateHub.updateCentralState { it.copy(discoveredLanUrl = mdnsLanUrl) }
                if (activeWs?.isClosed() != false) {
                    wakeWorkerNow()
                }
            }
            return
        }

        val json = try {
            JSONObject(String(packet.data, packet.offset, packet.length, Charsets.UTF_8))
        } catch (_: Throwable) {
            return
        }
        if (json.optString("type", "") != "CARDREADER_CENTRAL_SERVER_BEACON") return

        val port = json.optInt("port", DEFAULT_CENTRAL_LAN_PORT).takeIf { it in 1..65535 } ?: DEFAULT_CENTRAL_LAN_PORT
        val rawLanUrl = json.optString("lanServerUrl", "").trim()
            .ifEmpty { "http://$senderIp:$port" }
        val normalizedLanUrl = AppConfigStore.normalizeSingleCentralServerUrl(rawLanUrl)
        val publicUrl = AppConfigStore.normalizeSingleCentralServerUrl(json.optString("publicServerUrl", ""))
        val enrollKey = json.optString("enrollmentKey", "").trim()

        var shouldWake = false
        if (normalizedLanUrl.isNotEmpty() && normalizedLanUrl != discoveredLanServerUrl) {
            discoveredLanServerUrl = normalizedLanUrl
            shouldWake = true
            AppStateHub.updateCentralState { it.copy(discoveredLanUrl = normalizedLanUrl) }
        }

        val currentCfg = configProvider()
        var nextCfg = currentCfg
        var saveNeeded = false
        val isEphemeralQuickTunnel = publicUrl.lowercase(Locale.ROOT).contains(".trycloudflare.com")
        if (publicUrl.isNotEmpty() && !isEphemeralQuickTunnel && currentCfg.centralServerUrl.isEmpty()) {
            nextCfg = nextCfg.copy(centralServerUrl = publicUrl)
            saveNeeded = true
        }
        if (enrollKey.isNotEmpty() && currentCfg.centralEnrollmentKey.isEmpty()) {
            nextCfg = nextCfg.copy(centralEnrollmentKey = enrollKey)
            saveNeeded = true
        }
        if (saveNeeded) {
            configSaver(nextCfg)
            shouldWake = true
        }
        // Nếu Server vừa khởi động lại sau khi sập và phát sóng UDP LAN, đánh thức ngay luồng kết nối 0ms!
        if (activeWs?.isClosed() != false && (shouldWake || normalizedLanUrl.isNotEmpty())) {
            wakeWorkerNow()
        }
    }

    // =========================================================================
    // 2. Vòng lặp duy trì WebSocket thời gian thực + HTTP Sync dự phòng
    // =========================================================================

    private data class WsConnectAttempt(
        val connection: CentralWsConnection?,
        val tcpReachableButUpgradeRejected: Boolean
    )

    internal fun getRecommendedHeartbeatMs(): Long = serverRecommendedHeartbeatMs

    internal fun computeJitteredReconnectDelayMs(baseMs: Long, wasActiveSessionDrop: Boolean): Long {
        if (allowLoopbackForTest) return baseMs
        if (wasActiveSessionDrop) {
            // Trải đều 5.000 TV Box trên cửa sổ ngẫu nhiên 1.5s..5.8s khi Server vừa khởi động lại sau OTA (chống Thundering Herd)
            return baseMs + 600L + secureRandom.nextInt(3_701).toLong()
        }
        // Decorrelated Jitter ±30% cho các chu kỳ thử lại để các đợt retry không bao giờ cộng hưởng cùng nhịp
        val factorPermille = 700L + secureRandom.nextInt(601).toLong()
        return ((baseMs * factorPermille) / 1_000L).coerceAtLeast(1_200L)
    }

    private fun runPersistentConnectionLoop() {
        // Nhường 1.6s..3.2s đầu tiên lúc mới mở máy cho sóng UDP/mDNS LAN tìm Server nội bộ trước khi tự nối Cloud cmis.io.vn
        if (enableDefaultCloudFallback && enableUdpLanBeaconDiscovery && configProvider().centralServerUrl.isBlank()) {
            val startupWaitMs = if (allowLoopbackForTest) 1_600L else (1_600L + secureRandom.nextInt(1_601).toLong())
            waitInterruptibly(startupWaitMs)
        }
        var failStreak = 0
        while (running.get() && !Thread.currentThread().isInterrupted) {
            val candidates = resolveCandidateServerUrls()
            if (candidates.isEmpty()) {
                waitInterruptibly(5_000L)
                continue
            }

            var connectedOnce = false
            for (serverUrl in candidates) {
                if (!running.get()) break
                val attempt = tryConnectWebSocket(serverUrl)
                val ws = attempt.connection
                if (ws != null) {
                    activeWs = ws
                    lastSentLogsSig = ""
                    failStreak = 0
                    connectedOnce = true
                    markCentralConnected(serverUrl, "WEBSOCKET")

                    // Gửi ngay bản tin hello đồng bộ trạng thái ban đầu (không làm gián đoạn WebView đang quẹt thẻ!)
                    lastAnySyncSentAtMs = clockMs()
                    ws.sendJson(buildSyncPayloadJson("hello", forceFullLogs = true))
                    ws.runReadLoop { incomingJson ->
                        handleServerWsMessage(serverUrl, ws, incomingJson)
                    }

                    if (activeWs === ws) {
                        activeWs = null
                    }
                    lastSentLogsSig = ""
                    ws.closeQuietly()
                    break
                } else if (attempt.tcpReachableButUpgradeRejected) {
                    // Chỉ gọi HTTP fallback khi cổng TCP Server đang sống nhưng proxy trung gian chặn WebSocket Upgrade
                    if (performHttpSyncFallback(serverUrl)) {
                        failStreak = 0
                        connectedOnce = true
                        waitInterruptibly(computeJitteredReconnectDelayMs(5_000L, wasActiveSessionDrop = false))
                        break
                    }
                }
            }

            if (!running.get()) break
            if (!connectedOnce) {
                failStreak = (failStreak + 1).coerceAtMost(32)
                val firstTarget = candidates.firstOrNull().orEmpty()
                val baseBackoffMs = when {
                    failStreak == 1 -> 3_000L
                    failStreak == 2 -> 10_000L
                    failStreak == 3 -> 30_000L
                    failStreak == 4 -> 60_000L      // 1 phút
                    failStreak == 5 -> 120_000L     // 2 phút
                    failStreak == 6 -> 180_000L     // 3 phút
                    failStreak == 7 -> 300_000L     // 5 phút
                    failStreak == 8 -> 600_000L     // 10 phút
                    failStreak == 9 -> 900_000L     // 15 phút
                    failStreak == 10 -> 1_200_000L  // 20 phút
                    else -> 1_800_000L              // Tối đa 30 phút
                }
                val retryHint = if (baseBackoffMs >= 60_000L) "${baseBackoffMs / 60_000L} phút" else "${baseBackoffMs / 1_000L} giây"
                AppStateHub.updateCentralState {
                    it.copy(
                        connected = false,
                        transportMode = "STANDBY_RETRY",
                        pairingCode = pairingCodeProvider(),
                        message = "Server Trung Tâm tạm ngắt ($firstTarget) — TV Box vẫn hoạt động độc lập bình thường, tự dò lại sau ~$retryHint."
                    )
                }
                waitInterruptibly(computeJitteredReconnectDelayMs(baseBackoffMs, wasActiveSessionDrop = false))
            } else {
                // Vừa ngắt phiên đang chạy (ví dụ Server vừa restart sau OTA) -> rải Jitter chống Thundering Herd
                waitInterruptibly(computeJitteredReconnectDelayMs(1_500L, wasActiveSessionDrop = true))
            }
        }
    }

    private fun periodicSyncTick() {
        if (!running.get()) return
        val ws = activeWs
        if (ws != null && !ws.isClosed()) {
            val now = clockMs()
            if (pendingHttpAcks.isEmpty() && (now - lastAnySyncSentAtMs) < serverRecommendedHeartbeatMs) {
                return
            }
            lastAnySyncSentAtMs = now
            if (!ws.sendJson(buildSyncPayloadJson("sync", forceFullLogs = false))) {
                ws.closeQuietly()
                wakeWorkerNow()
            }
        }
    }

    private fun pushImmediateStatusIfConnected(forceFullLogs: Boolean = false) {
        if (!running.get()) return
        val ws = activeWs
        if (ws != null && !ws.isClosed()) {
            lastAnySyncSentAtMs = clockMs()
            ws.sendJson(buildSyncPayloadJson("sync", forceFullLogs = forceFullLogs))
        }
    }

    private fun streamScreenshotTickIfWatched() {
        if (!running.get()) return
        val now = clockMs()
        if (now >= watchScreenUntilMs) return
        if (now - lastScreenshotSentAtMs < 1_500L) return
        captureAndPushScreenshotNow()
    }

    private fun captureAndPushScreenshotNow() {
        if (!running.get()) return
        val jpeg = try {
            screenshotProvider()
        } catch (_: Throwable) {
            null
        } ?: return
        if (jpeg.isEmpty()) return
        lastScreenshotSentAtMs = clockMs()

        val ws = activeWs
        if (ws != null && !ws.isClosed()) {
            val msg = JSONObject().apply {
                put("type", "screenshot")
                put("jpegBase64", encodeBase64(jpeg))
            }
            if (ws.sendJson(msg)) return
        }

        // Fallback đẩy ảnh nhị phân qua HTTP POST
        val serverUrl = resolveCandidateServerUrls().firstOrNull() ?: return
        val cfg = configProvider()
        postBinaryScreenshotHttp(
            serverUrl = serverUrl,
            deviceId = cfg.deviceId.ifEmpty { AppStateHub.deviceId },
            deviceToken = deviceTokenProvider(),
            jpegBytes = jpeg
        )
    }

    // =========================================================================
    // 3. Đóng gói dữ liệu đồng bộ, nhận Desired Config & Thực thi Lệnh từ xa
    // =========================================================================

    internal fun buildSyncPayloadJson(messageType: String, forceFullLogs: Boolean = false): JSONObject {
        val now = clockMs()
        val cfg = configProvider()
        val net = AppStateHub.getNetworkSnapshot()
        val web = AppStateHub.getWebViewSnapshot()
        val upd = AppStateHub.getUpdateSnapshot()
        val selfPeer = AppStateHub.buildSelfPeerInfo(cfg)

        val recentLogs = AppStateHub.getLogs().take(30)
        val topLog = recentLogs.firstOrNull()
        val currentLogsSig = if (topLog != null) "${recentLogs.size}:${topLog.timestampMs}:${topLog.message.hashCode()}" else "0"
        val shouldIncludeLogs =
            messageType == "hello" ||
                forceFullLogs ||
                now < watchScreenUntilMs ||
                currentLogsSig != lastSentLogsSig ||
                (now - lastFullLogsSentAtMs) >= FULL_LOGS_REFRESH_INTERVAL_MS

        val logsArray: JSONArray? = if (shouldIncludeLogs) {
            lastSentLogsSig = currentLogsSig
            lastFullLogsSentAtMs = now
            JSONArray().also { arr ->
                for (entry in recentLogs) {
                    arr.put(
                        JSONObject().apply {
                            put("timestampMs", entry.timestampMs)
                            put("time", entry.timeFormatted)
                            put("level", entry.level)
                            put("message", entry.message)
                        }
                    )
                }
            }
        } else {
            null
        }

        val acksArray = JSONArray()
        while (true) {
            val ack = pendingHttpAcks.poll() ?: break
            acksArray.put(ack)
        }

        val hwIdentity = HardwareBoxIdentity.getCachedOrDefault(selfPeer.deviceId)
        val hwMac = hwIdentity.realMac.ifEmpty { NetworkUtils.getHardwareMacAddress(selfPeer.deviceId) }
        val hwManufacturer = try { android.os.Build.MANUFACTURER?.trim().orEmpty() } catch (_: Throwable) { "" }
        val hwModel = try { android.os.Build.MODEL?.trim().orEmpty() } catch (_: Throwable) { "" }
        val hwAndroidVer = try { android.os.Build.VERSION.RELEASE?.trim().orEmpty() } catch (_: Throwable) { "" }
        val combinedModel = "$hwManufacturer $hwModel".trim().ifEmpty { "Android TV Box" }

        return JSONObject().apply {
            put("type", messageType)
            put("deviceId", selfPeer.deviceId)
            put("deviceToken", deviceTokenProvider())
            put("pairingCode", pairingCodeProvider())
            put("enrollmentKey", cfg.centralEnrollmentKey)
            put("mac", hwMac)
            put("hwBoxId", hwIdentity.hwBoxId)
            put("hwFingerprint", hwIdentity.hwFingerprint)
            put("hwSource", hwIdentity.hwSource)
            put("deviceModel", combinedModel)
            put(
                "hardware",
                JSONObject().apply {
                    put("manufacturer", hwManufacturer.ifEmpty { "Android" })
                    put("model", hwModel.ifEmpty { "TV Box" })
                    put("androidVersion", hwAndroidVer.ifEmpty { "Android" })
                    put("hwBoxId", hwIdentity.hwBoxId)
                    put("hwFingerprint", hwIdentity.hwFingerprint)
                    put("hwSource", hwIdentity.hwSource)
                    put("rooted", SystemRebootAndBootBridge.currentRootStatus.isRooted)
                    put("isDeviceOwner", AppStateHub.isDeviceOwner)
                    put("rootChecked", SystemRebootAndBootBridge.currentRootStatus.checked)
                    put("rootStatusText", SystemRebootAndBootBridge.currentRootStatus.shortLabel)
                    put("accessibilityEnabled", accessibilityEnabledProvider())
                    put("isDefaultHomeLauncher", AppStateHub.isDefaultHomeLauncher)
                    put("systemHomeOsEnabled", AppStateHub.isDefaultHomeLauncher)
                    put("batteryOptimizationIgnored", AppStateHub.batteryOptimizationIgnored)
                    put("tvHomeAliasEnabled", AppStateHub.tvHomeAliasEnabled)
                    put("allMandatoryPermissionsGranted", AppStateHub.allMandatoryPermissionsGranted)
                    put("grantedMandatoryPermissions", AppStateHub.grantedMandatoryPermissions)
                    put("totalMandatoryPermissions", AppStateHub.totalMandatoryPermissions)
                }
            )
            put("schoolGroup", cfg.schoolGroup)
            put("deviceName", cfg.deviceName)
            put("appliedRevision", appliedRevisionProvider())
            put(
                "network",
                JSONObject().apply {
                    put("lanIps", JSONArray(net.lanIps))
                    put("gatewayIp", net.gatewayIp)
                    put("switchIp", net.switchIp.ifEmpty { net.gatewayIp })
                    put("switchMac", net.switchMac)
                    put("subnetPrefix", net.subnetPrefix)
                    put("transport", net.transport)
                }
            )
            if (acksArray.length() > 0) {
                put("commandAcks", acksArray)
            }
            put(
                "status",
                JSONObject().apply {
                    put("deviceName", cfg.deviceName)
                    put("schoolGroup", cfg.schoolGroup)
                    put("mac", hwMac)
                    put("hwBoxId", hwIdentity.hwBoxId)
                    put("hwFingerprint", hwIdentity.hwFingerprint)
                    put("hwSource", hwIdentity.hwSource)
                    put("rooted", SystemRebootAndBootBridge.currentRootStatus.isRooted)
                    put("isDeviceOwner", AppStateHub.isDeviceOwner)
                    put("rootChecked", SystemRebootAndBootBridge.currentRootStatus.checked)
                    put("rootStatusText", SystemRebootAndBootBridge.currentRootStatus.shortLabel)
                    put("accessibilityEnabled", accessibilityEnabledProvider())
                    put("isDefaultHomeLauncher", AppStateHub.isDefaultHomeLauncher)
                    put("systemHomeOsEnabled", AppStateHub.isDefaultHomeLauncher)
                    put("batteryOptimizationIgnored", AppStateHub.batteryOptimizationIgnored)
                    put("tvHomeAliasEnabled", AppStateHub.tvHomeAliasEnabled)
                    put("allMandatoryPermissionsGranted", AppStateHub.allMandatoryPermissionsGranted)
                    put("grantedMandatoryPermissions", AppStateHub.grantedMandatoryPermissions)
                    put("totalMandatoryPermissions", AppStateHub.totalMandatoryPermissions)
                    put("deviceModel", combinedModel)
                    val primaryLanIp = net.lanIps.firstOrNull().orEmpty()
                    put("lanIp", primaryLanIp)
                    put("gatewayIp", net.gatewayIp)
                    put("switchIp", net.switchIp.ifEmpty { net.gatewayIp })
                    put("switchMac", net.switchMac)
                    put("subnetPrefix", net.subnetPrefix)
                    put("lanPort", AppStateHub.httpPort)
                    put("webConsoleUrl", if (primaryLanIp.isNotEmpty()) "http://$primaryLanIp:${AppStateHub.httpPort}" else "")
                    put("supportsWebConsoleTunnel", true)
                    put("transport", net.transport)
                    put("internetConnected", net.internetConnected)
                    put("versionName", upd.currentVersion.ifEmpty { LanConstants.APP_VERSION_NAME })
                    put("currentScreen", AppStateHub.getScreenType().name)
                    put("loginState", web.loginState.name)
                    put("loggedInUser", web.loggedInUser)
                    put("currentUrl", web.currentUrl)
                    put("zoomPercent", web.zoomPercent)
                    put("usbScannersCount", web.usbScannersCount)
                    put("offlinePendingCards", web.offlinePendingCards)
                    put("autoRediscoverActive", web.autoRediscoverActive)
                    put("autoRediscoverIntervalMin", web.autoRediscoverIntervalMin)
                    put("autoRediscoverNextSec", web.autoRediscoverNextSec)
                    put("autoRediscoverAttempts", web.autoRediscoverAttempts)
                    put("disconnectFreq30m", web.disconnectFreq30m)
                    put("autoRediscoverSummary", web.autoRediscoverSummary)
                    put("uptimeSeconds", selfPeer.uptimeSeconds)
                    put("osUptimeSeconds", SystemRebootAndBootBridge.readOsUptimeSeconds())
                    put("deviceEpochMs", clockMs())
                    val freeMb = SystemRebootAndBootBridge.readInternalFreeStorageMb()
                    if (freeMb >= 0L) put("freeStorageMb", freeMb)
                    put("bootId", SystemRebootAndBootBridge.readKernelBootId())
                    put("rebootCapability", rebootCapabilityProvider())
                    put("username", cfg.username)
                    put("hasPassword", cfg.password.isNotEmpty())
                    put("targetUrl", cfg.targetUrl)
                    put("autoRouteAfterLogin", cfg.autoRouteAfterLogin)
                    put("countdownSeconds", cfg.countdownSeconds)
                    put("kioskWatchdogEnabled", cfg.kioskWatchdogEnabled)
                    put("githubRepo", cfg.githubRepo)
                    put("autoInstallUpdate", cfg.autoInstallUpdate)
                    put("pinRequired", cfg.adminPin.isNotEmpty())
                    put("updateStatus", upd.status.name)
                    put("updateLatestVersion", upd.latestVersion)
                    put("updateAvailable", upd.updateAvailable)
                    put("updateProgress", upd.downloadProgress)
                    put("updateMessage", upd.message)
                    if (logsArray != null) {
                        put("logs", logsArray)
                    }
                }
            )
        }
    }

    private fun onLocalLiveStateMayHaveChanged() {
        if (!running.get() || applyingServerConfig.get()) return
        val ws = activeWs ?: return
        if (ws.isClosed()) return
        val cfg = configProvider()
        val web = AppStateHub.getWebViewSnapshot()
        val net = AppStateHub.getNetworkSnapshot()
        val upd = AppStateHub.getUpdateSnapshot()
        val topLogTs = AppStateHub.getLogs().firstOrNull()?.timestampMs ?: 0L
        // Tách trạng thái điều khiển quan trọng (đẩy nhanh 240ms) khỏi biến động bộ đếm/log dồn dập giờ cao điểm (gộp 2.8s)
        val criticalSig = "${AppStateHub.getScreenType().name}|${web.loginState.name}|${web.currentUrl}|${web.usbScannersCount}|${net.internetConnected}|${upd.status.name}|${upd.downloadProgress / 10}|${upd.latestVersion}|${cfg.deviceName}|${cfg.schoolGroup}|${cfg.username}|${cfg.targetUrl}|${cfg.autoInstallUpdate}|${accessibilityEnabledProvider()}|${AppStateHub.isDefaultHomeLauncher}|${AppStateHub.allMandatoryPermissionsGranted}|${AppStateHub.grantedMandatoryPermissions}/${AppStateHub.totalMandatoryPermissions}|${AppStateHub.isDeviceOwner}"
        val highFreqSig = "${web.offlinePendingCards}|$topLogTs"
        val criticalChanged = criticalSig != lastCriticalLiveSig
        val highFreqChanged = highFreqSig != lastHighFreqLiveSig
        if (!criticalChanged && !highFreqChanged) return
        lastCriticalLiveSig = criticalSig
        lastHighFreqLiveSig = highFreqSig
        if (!livePushScheduled.compareAndSet(false, true)) return
        val delayMs = if (criticalChanged) {
            240L
        } else {
            val elapsedSinceLastSync = (clockMs() - lastAnySyncSentAtMs).coerceAtLeast(0L)
            (RUSH_HOUR_COALESCE_WINDOW_MS - elapsedSinceLastSync).coerceIn(300L, RUSH_HOUR_COALESCE_WINDOW_MS)
        }
        try {
            scheduler?.schedule({
                livePushScheduled.set(false)
                pushImmediateStatusIfConnected()
            }, delayMs, TimeUnit.MILLISECONDS)
        } catch (_: Throwable) {
            livePushScheduled.set(false)
        }
    }

    private fun handleServerWsMessage(serverUrl: String, ws: CentralWsConnection, msg: JSONObject) {
        when (msg.optString("type", "")) {
            "sync_reply" -> {
                handleSyncResponseJson(serverUrl, "WEBSOCKET", msg)
            }

            "desired_config" -> {
                val desired = msg.optJSONObject("desiredConfig")
                if (desired != null) {
                    applyDesiredConfigFromServer(desired)
                    ws.sendJson(buildSyncPayloadJson("sync"))
                }
            }

            "command" -> {
                val cmd = msg.optJSONObject("command") ?: return
                val ack = executeSingleRemoteCommand(cmd)
                ws.sendJson(
                    JSONObject().apply {
                        put("type", "ack")
                        put("cmdId", ack.optString("cmdId"))
                        put("ok", ack.optBoolean("ok", true))
                        put("message", ack.optString("message"))
                    }
                )
                try {
                    scheduler?.schedule({ pushImmediateStatusIfConnected() }, 450L, TimeUnit.MILLISECONDS)
                } catch (_: Throwable) {
                }
            }

            "capture_screenshot_now" -> {
                val isSingleShot = msg.optBoolean("singleShot", false) || msg.optLong("watchDurationMs", 14_000L) <= 0L
                if (!isSingleShot) {
                    val dur = msg.optLong("watchDurationMs", 14_000L).coerceIn(3_000L, 60_000L)
                    watchScreenUntilMs = clockMs() + dur
                }
                try {
                    scheduler?.execute { captureAndPushScreenshotNow() }
                } catch (_: Throwable) {
                }
            }

            "stop_watch_screen" -> {
                watchScreenUntilMs = 0L
            }

            "web_proxy_req" -> {
                try {
                    scheduler?.execute {
                        val reply = handleLocalPortalProxyRequest(msg)
                        ws.sendJson(reply)
                    }
                } catch (_: Throwable) {
                }
            }

            "server_endpoint_update" -> {
                val pub = AppConfigStore.normalizeSingleCentralServerUrl(msg.optString("publicServerUrl", ""))
                if (pub.isNotEmpty()) {
                    adoptServerPublicUrlIfAppropriate(pub)
                }
            }

            "rotate_device_id" -> {
                val suggestedId = msg.optString("newDeviceId", "").trim()
                rotateClonedDeviceIdentityAndReconnect(suggestedId, ws)
            }

            "ping" -> {
                ws.sendJson(JSONObject().put("type", "pong").put("ts", clockMs()))
            }

            "auth_error" -> {
                val errCode = msg.optString("error", "AUTH_ERROR").trim()
                val errMsg = msg.optString("message", "Máy chủ từ chối khóa xác thực thiết bị.").trim()
                AppStateHub.updateCentralState {
                    it.copy(
                        connected = false,
                        transportMode = "AUTH_ERROR",
                        message = "Server Trung Tâm từ chối kết nối ($errCode): $errMsg"
                    )
                }
                AppStateHub.log("WARN", "Central Server ($serverUrl) từ chối xác thực [$errCode]: $errMsg")
            }
        }
    }

    private fun rotateClonedDeviceIdentityAndReconnect(suggestedId: String, ws: CentralWsConnection?) {
        val current = configProvider()
        val oldId = current.deviceId.ifEmpty { AppStateHub.deviceId }
        val cleanSuggested = LanHostIdentity.normalizeDeviceId(suggestedId)
        val newId = if (cleanSuggested.length >= 4 && cleanSuggested != oldId) {
            cleanSuggested
        } else {
            val rndBytes = ByteArray(4)
            secureRandom.nextBytes(rndBytes)
            rndBytes.joinToString("") { "%02x".format(it) }.take(6).let { cand ->
                if (cand == oldId) "bx${cand.take(4)}" else cand
            }
        }
        val tokBytes = ByteArray(24)
        secureRandom.nextBytes(tokBytes)
        val newTok = tokBytes.joinToString("") { "%02x".format(it) }
        val pairNum = (secureRandom.nextInt(900_000) + 100_000).toString()
        val newPair = "${pairNum.substring(0, 3)}-${pairNum.substring(3)}"

        deviceTokenSaver(newTok)
        pairingCodeSaver(newPair)
        appliedRevisionSaver(0)
        val savedCfg = configSaver(current.copy(deviceId = newId))
        AppStateHub.deviceId = savedCfg.deviceId
        AppStateHub.uniqueMdnsHostname = savedCfg.uniqueFqdn
        AppStateHub.updateCentralState {
            it.copy(
                pairingCode = newPair,
                appliedRevision = 0,
                message = "Phát hiện TV Box nhân bản trùng mã '$oldId' -> đã tự tách sang mã mới '$newId' (Mã Box: $newPair)."
            )
        }
        AppStateHub.log(
            "WARN",
            "Central Server: Phát hiện TV Box khác đang dùng chung mã '$oldId' (do nhân bản ROM/dữ liệu) -> đã tự tách sang mã độc lập '$newId' ($newPair)."
        )
        ws?.closeQuietly()
        wakeWorkerNow()
    }

    /**
     * Đường hầm Reverse-Proxy cho phép mở nguyên vẹn giao diện Localhost gốc (`:8686` — `lan_portal`)
     * xuyên qua Web Tổng từ xa, trong khi Localhost LAN tại chỗ vẫn hoạt động song song 100%.
     */
    private fun handleLocalPortalProxyRequest(msg: JSONObject): JSONObject {
        val reqId = msg.optString("reqId", "")
        val method = msg.optString("method", "GET").uppercase(Locale.ROOT)
        val rawPath = msg.optString("path", "/").ifBlank { "/" }
        val cleanPath = if (rawPath.startsWith("/")) rawPath else "/$rawPath"
        val query = msg.optString("query", "")
        val bodyBase64 = msg.optString("bodyBase64", "")
        val reqBytes = if (bodyBase64.isNotBlank()) decodeBase64(bodyBase64) else ByteArray(0)
        val fwdHeaders = msg.optJSONObject("headers")
        val port = AppStateHub.httpPort.takeIf { it in 1..65535 } ?: LanConstants.DEFAULT_HTTP_PORT
        val fullUrl = "http://127.0.0.1:$port$cleanPath" + if (query.isNotBlank()) "?$query" else ""

        var conn: HttpURLConnection? = null
        return try {
            conn = (URL(fullUrl).openConnection() as HttpURLConnection).apply {
                requestMethod = method
                instanceFollowRedirects = false
                connectTimeout = 5_000
                readTimeout = 18_000
                val cfg = configProvider()
                val incomingPin = fwdHeaders?.optString("x-admin-pin", "")?.trim().orEmpty()
                val effectivePin = incomingPin.ifEmpty { cfg.adminPin }
                if (effectivePin.isNotEmpty()) {
                    setRequestProperty("X-Admin-Pin", effectivePin)
                }
                val targetPeer = fwdHeaders?.optString("x-target-peer", "")?.trim().orEmpty()
                if (targetPeer.isNotEmpty()) {
                    setRequestProperty("X-Target-Peer", targetPeer)
                }
                val contentTypeReq = fwdHeaders?.optString("content-type", "")?.trim().orEmpty()
                if (contentTypeReq.isNotEmpty()) {
                    setRequestProperty("Content-Type", contentTypeReq)
                } else if (reqBytes.isNotEmpty()) {
                    setRequestProperty("Content-Type", "application/json; charset=utf-8")
                }
                if (method != "GET" && method != "HEAD" && reqBytes.isNotEmpty()) {
                    doOutput = true
                    setFixedLengthStreamingMode(reqBytes.size)
                    outputStream.use { it.write(reqBytes) }
                }
            }
            val code = conn.responseCode
            val cType = conn.contentType ?: "application/octet-stream"
            val contentDisp = conn.getHeaderField("Content-Disposition").orEmpty()
            val stream = try {
                if (code in 200..399) conn.inputStream else (conn.errorStream ?: conn.inputStream)
            } catch (_: Throwable) {
                conn.errorStream
            }
            val respBytes = stream?.use { it.readBytes() } ?: ByteArray(0)
            val respHeaders = JSONObject().apply {
                if (contentDisp.isNotBlank()) {
                    put("Content-Disposition", contentDisp)
                }
            }
            JSONObject().apply {
                put("type", "web_proxy_res")
                put("reqId", reqId)
                put("statusCode", code)
                put("contentType", cType)
                put("headers", respHeaders)
                put("bodyBase64", encodeBase64(respBytes))
            }
        } catch (e: Throwable) {
            val errJson = JSONObject()
                .put("ok", false)
                .put("message", "Không thể kết nối Localhost nội bộ trên TV Box: ${e.message}")
                .toString()
                .toByteArray(Charsets.UTF_8)
            JSONObject().apply {
                put("type", "web_proxy_res")
                put("reqId", reqId)
                put("statusCode", 502)
                put("contentType", "application/json; charset=utf-8")
                put("bodyBase64", encodeBase64(errJson))
            }
        } finally {
            try {
                conn?.disconnect()
            } catch (_: Throwable) {
            }
        }
    }

    private fun handleSyncResponseJson(serverUrl: String, transport: String, resp: JSONObject) {
        if (!resp.optBoolean("ok", false)) return
        val reassignedId = resp.optString("reassignedDeviceId", "").trim()
        if (reassignedId.length >= 4) {
            rotateClonedDeviceIdentityAndReconnect(reassignedId, activeWs)
            return
        }

        val returnedToken = resp.optString("deviceToken", "").trim()
        if (returnedToken.length >= 16) {
            deviceTokenSaver(returnedToken)
        }
        val returnedShortId = resp.optString("shortId", "").trim()
        if (returnedShortId.isNotEmpty()) {
            HardwareBoxIdentity.onServerAssignedShortId(returnedShortId)
            AppStateHub.updateCentralState {
                it.copy(shortId = HardwareBoxIdentity.getAssignedShortId().ifEmpty { returnedShortId })
            }
        }
        val returnedCode = resp.optString("pairingCode", "").trim()
        if (returnedCode.isNotEmpty()) {
            pairingCodeSaver(returnedCode)
        }
        val publicUrl = AppConfigStore.normalizeSingleCentralServerUrl(resp.optString("publicServerUrl", ""))
        if (publicUrl.isNotEmpty()) {
            adoptServerPublicUrlIfAppropriate(publicUrl)
        }

        val serverHbSec = resp.optInt("heartbeatSeconds", 0)
        if (serverHbSec in 10..120) {
            serverRecommendedHeartbeatMs = (serverHbSec * 1_000L).coerceIn(MIN_ADAPTIVE_HEARTBEAT_MS, MAX_ADAPTIVE_HEARTBEAT_MS)
        }

        val approved = resp.optBoolean("approved", true)
        if (resp.optBoolean("watchScreen", false)) {
            watchScreenUntilMs = clockMs() + 13_000L
            try {
                scheduler?.execute { captureAndPushScreenshotNow() }
            } catch (_: Throwable) {
            }
        } else {
            watchScreenUntilMs = 0L
        }

        markCentralConnected(serverUrl, transport, approved)

        val desired = resp.optJSONObject("desiredConfig")
        var configApplied = false
        if (approved && desired != null) {
            configApplied = applyDesiredConfigFromServer(desired)
        }

        val commands = resp.optJSONArray("commands")
        if (approved && commands != null && commands.length() > 0) {
            for (i in 0 until commands.length()) {
                val cmdObj = commands.optJSONObject(i) ?: continue
                val ack = executeSingleRemoteCommand(cmdObj)
                val ws = activeWs
                if (ws != null && !ws.isClosed()) {
                    ws.sendJson(
                        JSONObject().apply {
                            put("type", "ack")
                            put("cmdId", ack.optString("cmdId"))
                            put("ok", ack.optBoolean("ok", true))
                            put("message", ack.optString("message"))
                        }
                    )
                } else {
                    pendingHttpAcks.add(ack)
                }
            }
        }

        if (configApplied) {
            val ws = activeWs
            if (ws != null && !ws.isClosed()) {
                ws.sendJson(buildSyncPayloadJson("sync"))
            }
        }
    }

    private fun adoptServerPublicUrlIfAppropriate(publicUrl: String) {
        // Không ghi đè cố định bằng link dùng thử tạm thời *.trycloudflare.com (vì link thử sẽ đổi khi Server khởi động lại)
        if (publicUrl.lowercase(Locale.ROOT).contains(".trycloudflare.com")) return
        val current = configProvider()
        if (current.centralServerUrl != publicUrl &&
            (current.centralServerUrl.isEmpty() || current.centralServerUrl == discoveredLanServerUrl)
        ) {
            val saved = configSaver(current.copy(centralServerUrl = publicUrl))
            AppStateHub.updateCentralState { it.copy(configuredUrl = saved.centralServerUrl) }
            AppStateHub.log("INFO", "Central Server: Đã tự lưu địa chỉ điều khiển qua Internet ($publicUrl).")
        }
    }

    private fun applyDesiredConfigFromServer(desired: JSONObject): Boolean {
        val rev = desired.optInt("revision", 0)
        if (rev <= 0) return false

        applyingServerConfig.set(true)
        try {
            val current = configProvider()
            val nextUser = if (desired.has("username") && !desired.isNull("username")) {
                desired.optString("username", "").trim()
            } else {
                current.username
            }
            val keepExistingPass = desired.optBoolean("keepExistingPassword", true)
            val incomingPass = if (desired.has("password") && !desired.isNull("password")) {
                desired.optString("password", "")
            } else {
                ""
            }
            val nextPass = if (incomingPass.isNotEmpty() || !keepExistingPass) {
                incomingPass
            } else {
                current.password
            }

            val nextTarget = desired.optString("targetUrl", "").trim().ifEmpty { current.targetUrl }
            val nextAutoRoute = if (desired.has("autoRouteAfterLogin") && !desired.isNull("autoRouteAfterLogin")) {
                desired.optString("autoRouteAfterLogin", "").trim()
            } else {
                current.autoRouteAfterLogin
            }
            val nextDeviceName = desired.optString("deviceName", "").trim().ifEmpty { current.deviceName }
            val nextSchoolGroup = if (desired.has("schoolGroup") && !desired.isNull("schoolGroup")) {
                desired.optString("schoolGroup", "").trim()
            } else {
                current.schoolGroup
            }
            val nextCountdown = desired.optInt("countdownSeconds", current.countdownSeconds).coerceIn(3, 300)
            val nextWatchdog = desired.optBoolean("kioskWatchdogEnabled", current.kioskWatchdogEnabled)
            val nextRepo = desired.optString("githubRepo", "").trim().ifEmpty { current.githubRepo }
            val nextAutoInstall = desired.optBoolean("autoInstallUpdate", current.autoInstallUpdate)
            val nextPin = if (desired.has("newPin") && !desired.isNull("newPin")) {
                desired.optString("newPin", "").trim()
            } else {
                current.adminPin
            }
            val incomingCentralUrl = AppConfigStore.normalizeSingleCentralServerUrl(desired.optString("centralServerUrl", ""))
            val isEphemeralQuickUrl = incomingCentralUrl.lowercase(Locale.ROOT).contains(".trycloudflare.com")
            val nextCentralUrl = if (incomingCentralUrl.isNotEmpty() &&
                !isEphemeralQuickUrl &&
                (current.centralServerUrl.isEmpty() || current.centralServerUrl == discoveredLanServerUrl)
            ) {
                incomingCentralUrl
            } else {
                current.centralServerUrl
            }

            val merged = current.copy(
                username = nextUser,
                password = nextPass,
                targetUrl = nextTarget,
                autoRouteAfterLogin = nextAutoRoute,
                deviceName = nextDeviceName,
                schoolGroup = nextSchoolGroup,
                countdownSeconds = nextCountdown,
                kioskWatchdogEnabled = nextWatchdog,
                githubRepo = nextRepo,
                autoInstallUpdate = nextAutoInstall,
                adminPin = nextPin,
                centralServerUrl = nextCentralUrl
            )

            val shouldConnectNow = desired.optBoolean("connectNow", !current.hasCredentials) && merged.hasCredentials
            dispatcher.onConfigUpdated(merged, connectNow = shouldConnectNow, fromCentralServer = true)
            appliedRevisionSaver(rev)
            AppStateHub.updateCentralState { it.copy(appliedRevision = rev) }
            AppStateHub.log("SUCCESS", "Đã đồng bộ cấu hình từ Server Trung Tâm (bản #$rev).")
            return true
        } catch (e: Throwable) {
            AppStateHub.log("WARN", "Lỗi áp dụng cấu hình từ Server Trung Tâm: ${e.message}")
            return false
        } finally {
            applyingServerConfig.set(false)
        }
    }

    private fun executeSingleRemoteCommand(cmdObj: JSONObject): JSONObject {
        val cmdId = cmdObj.optString("cmdId", "")
        val cmdType = cmdObj.optString("commandType", "action").trim().lowercase(Locale.ROOT)
        val payload = cmdObj.optJSONObject("payload") ?: JSONObject()

        val result: CommandResult = try {
            when (cmdType) {
                "action", "chamcong" -> {
                    val actionName = payload.optString("action", "").trim()
                    val innerPayload = payload.optJSONObject("payload") ?: payload
                    dispatcher.onActionRequested(actionName, innerPayload)
                }

                "tap", "touch" -> {
                    val innerPayload = payload.optJSONObject("payload") ?: payload
                    dispatcher.onActionRequested("tap", innerPayload)
                }

                "key" -> {
                    val innerPayload = payload.optJSONObject("payload") ?: payload
                    dispatcher.onActionRequested("key", innerPayload)
                }

                "ping", "refresh_info", "restart_app", "reset_app", "reboot_device", "set_system_home", "open_accessibility", "open_battery_settings", "open_app_info", "open_next_permission", "open_android_settings", "unlock_system_permissions", "reset_peripherals", "factory_reset_app" -> {
                    val innerPayload = payload.optJSONObject("payload") ?: payload
                    dispatcher.onActionRequested(cmdType, innerPayload)
                }

                "card_scan" -> {
                    val cardCode = payload.optString("cardCode", "").trim()
                        .ifEmpty { payload.optString("cardId", "").trim() }
                    val submit = payload.optBoolean("submit", true)
                    dispatcher.onCardScanRequested(cardCode, submit)
                }

                "update_check" -> {
                    val repoOverride = payload.optString("repoOverride", "").trim()
                        .ifEmpty { payload.optString("githubRepo", "").trim() }
                    val safeBg = payload.optBoolean("safeBackground", false)
                    val flags = mutableListOf<String>()
                    if (payload.has("autoInstall") && !payload.isNull("autoInstall")) {
                        flags.add(
                            if (payload.optBoolean("autoInstall", false)) "__AUTO_INSTALL_TRUE__" else "__AUTO_INSTALL_FALSE__"
                        )
                    }
                    if (safeBg) {
                        flags.add("__SAFE_BG__")
                    }
                    val encodedArg = when {
                        flags.isEmpty() -> repoOverride
                        repoOverride.isEmpty() -> flags.joinToString("|")
                        else -> flags.joinToString("|") + "|" + repoOverride
                    }
                    dispatcher.onUpdateCheckRequested(encodedArg)
                }

                "update_install" -> {
                    val forceInstall = payload.optBoolean("forceInstall", false)
                    val directApkUrl = payload.optString("directApkUrl", "").trim()
                        .ifEmpty { payload.optString("apkUrl", "").trim() }
                    dispatcher.onUpdateInstallRequested(forceInstall, directApkUrl)
                }

                else -> CommandResult(ok = false, message = "Loại lệnh từ xa không hỗ trợ: $cmdType")
            }
        } catch (e: Throwable) {
            CommandResult(ok = false, message = "Lỗi thực thi lệnh từ xa: ${e.javaClass.simpleName}")
        }

        return JSONObject().apply {
            put("cmdId", cmdId)
            put("ok", result.ok)
            put("message", result.message)
        }
    }

    private fun markCentralConnected(serverUrl: String, mode: String, approved: Boolean = true) {
        val nowFormatted = SimpleDateFormat("HH:mm:ss", Locale.US).format(Date(clockMs()))
        val code = pairingCodeProvider()
        AppStateHub.updateCentralState {
            it.copy(
                configuredUrl = configProvider().centralServerUrl,
                activeServerUrl = serverUrl,
                discoveredLanUrl = discoveredLanServerUrl,
                connected = true,
                transportMode = mode,
                pairingCode = code,
                approved = approved,
                appliedRevision = appliedRevisionProvider(),
                lastSyncTime = nowFormatted,
                message = if (approved) {
                    "Đã kết nối Server Trung Tâm ($serverUrl) • Mã Box: $code"
                } else {
                    "Chờ duyệt Mã ghép nối $code trên Server Trung Tâm ($serverUrl)"
                }
            )
        }
    }

    // =========================================================================
    // 4. Giao tiếp HTTP Sync Dự Phòng & RFC 6455 WebSocket Client
    // =========================================================================

    private fun resolveRedirectBaseUrl(currentBaseUrl: String, locationHeader: String?): String {
        val loc = locationHeader?.trim().orEmpty()
        if (loc.isEmpty()) return ""
        val resolvedRaw = try {
            if (loc.startsWith("http://", true) || loc.startsWith("https://", true) ||
                loc.startsWith("ws://", true) || loc.startsWith("wss://", true)
            ) {
                loc
            } else {
                URI(currentBaseUrl).resolve(loc).toString()
            }
        } catch (_: Throwable) {
            loc
        }
        return AppConfigStore.normalizeSingleCentralServerUrl(resolvedRaw)
    }

    private fun performHttpSyncFallback(serverUrl: String, redirectDepth: Int = 0): Boolean {
        val endpoint = "${serverUrl.trimEnd('/')}/api/device/sync"
        var conn: HttpURLConnection? = null
        return try {
            val bodyBytes = buildSyncPayloadJson("sync").toString().toByteArray(Charsets.UTF_8)
            conn = (URL(endpoint).openConnection() as HttpURLConnection).apply {
                TlsCompatHelper.configureHttpsConnection(this)
                instanceFollowRedirects = false
                requestMethod = "POST"
                doOutput = true
                useCaches = false
                connectTimeout = HTTP_TIMEOUT_MS
                readTimeout = HTTP_TIMEOUT_MS
                setRequestProperty("Content-Type", "application/json; charset=utf-8")
                setFixedLengthStreamingMode(bodyBytes.size)
            }
            conn.outputStream.use { out ->
                out.write(bodyBytes)
                out.flush()
            }
            val code = conn.responseCode
            if (code in listOf(301, 302, 307, 308) && redirectDepth < 2) {
                val nextBase = resolveRedirectBaseUrl(serverUrl, conn.getHeaderField("Location"))
                if (nextBase.isNotEmpty() && nextBase != serverUrl) {
                    try { conn.disconnect() } catch (_: Throwable) {}
                    conn = null
                    return performHttpSyncFallback(nextBase, redirectDepth + 1)
                }
            }
            if (code == 200) {
                val respText = conn.inputStream.bufferedReader(Charsets.UTF_8).use { it.readText() }
                val respJson = JSONObject(respText)
                handleSyncResponseJson(serverUrl, "HTTP", respJson)
                true
            } else {
                false
            }
        } catch (_: Throwable) {
            false
        } finally {
            try {
                conn?.disconnect()
            } catch (_: Throwable) {
            }
        }
    }

    private fun postBinaryScreenshotHttp(
        serverUrl: String,
        deviceId: String,
        deviceToken: String,
        jpegBytes: ByteArray,
        redirectDepth: Int = 0
    ) {
        val endpoint = "${serverUrl.trimEnd('/')}/api/device/screenshot"
        var conn: HttpURLConnection? = null
        try {
            conn = (URL(endpoint).openConnection() as HttpURLConnection).apply {
                TlsCompatHelper.configureHttpsConnection(this)
                instanceFollowRedirects = false
                requestMethod = "POST"
                doOutput = true
                useCaches = false
                connectTimeout = 5_000
                readTimeout = 6_000
                setRequestProperty("Content-Type", "image/jpeg")
                setRequestProperty("X-Device-Id", deviceId)
                setRequestProperty("X-Device-Token", deviceToken)
                setFixedLengthStreamingMode(jpegBytes.size)
            }
            conn.outputStream.use { out ->
                out.write(jpegBytes)
                out.flush()
            }
            val code = conn.responseCode
            if (code in listOf(301, 302, 307, 308) && redirectDepth < 2) {
                val nextBase = resolveRedirectBaseUrl(serverUrl, conn.getHeaderField("Location"))
                if (nextBase.isNotEmpty() && nextBase != serverUrl) {
                    try { conn.disconnect() } catch (_: Throwable) {}
                    conn = null
                    postBinaryScreenshotHttp(nextBase, deviceId, deviceToken, jpegBytes, redirectDepth + 1)
                }
            }
        } catch (_: Throwable) {
        } finally {
            try {
                conn?.disconnect()
            } catch (_: Throwable) {
            }
        }
    }

    private fun tryConnectWebSocket(
        baseServerUrl: String,
        redirectDepth: Int = 0,
        logicalBaseUrl: String = baseServerUrl
    ): WsConnectAttempt {
        var rawSocket: Socket? = null
        var finalSocket: Socket? = null
        var tcpConnected = false
        return try {
            val uri = URI(baseServerUrl.trim().trimEnd('/'))
            val scheme = uri.scheme?.lowercase(Locale.ROOT) ?: "http"
            val isTls = scheme == "https" || scheme == "wss"
            val host = uri.host ?: return WsConnectAttempt(null, false)
            val port = if (uri.port > 0) uri.port else if (isTls) 443 else 80
            val basePath = uri.rawPath?.trimEnd('/').orEmpty()
            val wsPath = "$basePath/ws/device"

            val sock = TlsCompatHelper.connectIpv4FirstTcpSocket(host, port, TCP_CONNECT_TIMEOUT_MS)
            rawSocket = sock
            tcpConnected = true

            val socket: Socket = if (isTls) {
                TlsCompatHelper.upgradeToVerifiedTlsSocket(
                    rawSocket = sock,
                    host = host,
                    port = port,
                    readTimeoutMs = WS_READ_IDLE_TIMEOUT_MS
                )
            } else {
                sock.apply {
                    soTimeout = WS_READ_IDLE_TIMEOUT_MS
                }
            }
            finalSocket = socket

            val input = BufferedInputStream(socket.getInputStream(), 32_768)
            val output = BufferedOutputStream(socket.getOutputStream(), 32_768)

            val keyBytes = ByteArray(16)
            secureRandom.nextBytes(keyBytes)
            val secKey = encodeBase64(keyBytes)
            val hostHeader = if ((isTls && port == 443) || (!isTls && port == 80)) host else "$host:$port"

            val handshakeReq = buildString {
                append("GET $wsPath HTTP/1.1\r\n")
                append("Host: $hostHeader\r\n")
                append("Upgrade: websocket\r\n")
                append("Connection: Upgrade\r\n")
                append("Sec-WebSocket-Key: $secKey\r\n")
                append("Sec-WebSocket-Version: 13\r\n")
                append("\r\n")
            }
            output.write(handshakeReq.toByteArray(Charsets.US_ASCII))
            output.flush()

            val headerBytes = ByteArrayOutputStream(512)
            while (true) {
                val b = input.read()
                if (b == -1 || headerBytes.size() > 8192) {
                    try { socket.close() } catch (_: Throwable) {}
                    return WsConnectAttempt(null, tcpConnected)
                }
                headerBytes.write(b)
                val arr = headerBytes.toByteArray()
                val n = arr.size
                if (n >= 4 &&
                    arr[n - 4] == '\r'.code.toByte() &&
                    arr[n - 3] == '\n'.code.toByte() &&
                    arr[n - 2] == '\r'.code.toByte() &&
                    arr[n - 1] == '\n'.code.toByte()
                ) {
                    break
                }
            }

            val headerStr = headerBytes.toString(Charsets.ISO_8859_1.name())
            val lines = headerStr.split("\r\n")
            val statusLine = lines.firstOrNull().orEmpty()
            if (redirectDepth < 2 &&
                (statusLine.contains(" 301 ") || statusLine.contains(" 302 ") ||
                    statusLine.contains(" 307 ") || statusLine.contains(" 308 "))
            ) {
                val locHeader = lines.firstOrNull { it.startsWith("Location:", ignoreCase = true) }
                    ?.substringAfter(':')
                    ?.trim()
                try { socket.close() } catch (_: Throwable) {}
                val nextBase = resolveRedirectBaseUrl(baseServerUrl, locHeader)
                if (nextBase.isNotEmpty() && nextBase != baseServerUrl) {
                    return tryConnectWebSocket(nextBase, redirectDepth + 1, logicalBaseUrl)
                }
                return WsConnectAttempt(null, true)
            }
            if (!statusLine.contains(" 101 ")) {
                try { socket.close() } catch (_: Throwable) {}
                return WsConnectAttempt(null, true)
            }

            val expectedAccept = encodeBase64(
                MessageDigest.getInstance("SHA-1")
                    .digest((secKey + WS_GUID).toByteArray(Charsets.US_ASCII))
            )
            val acceptLine = lines.firstOrNull { it.startsWith("Sec-WebSocket-Accept:", ignoreCase = true) }
            val actualAccept = acceptLine?.substringAfter(':')?.trim().orEmpty()
            if (actualAccept != expectedAccept) {
                try { socket.close() } catch (_: Throwable) {}
                return WsConnectAttempt(null, true)
            }

            WsConnectAttempt(CentralWsConnection(logicalBaseUrl, socket, input, output, secureRandom), false)
        } catch (_: Throwable) {
            try { finalSocket?.close() } catch (_: Throwable) {}
            try { rawSocket?.close() } catch (_: Throwable) {}
            WsConnectAttempt(null, tcpConnected)
        }
    }

    private class CentralWsConnection(
        val baseServerUrl: String,
        private val socket: Socket,
        private val input: BufferedInputStream,
        private val output: BufferedOutputStream,
        private val rng: SecureRandom
    ) {
        private val closed = AtomicBoolean(false)
        private val writeLock = Any()

        fun isClosed(): Boolean = closed.get() || socket.isClosed

        fun sendJson(obj: JSONObject): Boolean {
            if (isClosed()) return false
            val bytes = obj.toString().toByteArray(Charsets.UTF_8)
            return sendMaskedFrame(0x01, bytes)
        }

        private fun sendMaskedFrame(opcode: Int, payload: ByteArray): Boolean {
            if (isClosed()) return false
            val maskKey = ByteArray(4)
            rng.nextBytes(maskKey)
            val len = payload.size
            val headerLen = when {
                len < 126 -> 2
                len < 65536 -> 4
                else -> 10
            }
            val frame = ByteArray(headerLen + 4 + len)
            frame[0] = (0x80 or (opcode and 0x0F)).toByte()
            when {
                len < 126 -> {
                    frame[1] = (0x80 or len).toByte()
                }
                len < 65536 -> {
                    frame[1] = (0x80 or 126).toByte()
                    frame[2] = ((len ushr 8) and 0xFF).toByte()
                    frame[3] = (len and 0xFF).toByte()
                }
                else -> {
                    frame[1] = (0x80 or 127).toByte()
                    val bigLen = len.toLong()
                    var p = 2
                    for (shift in 56 downTo 0 step 8) {
                        frame[p++] = ((bigLen ushr shift) and 0xFFL).toByte()
                    }
                }
            }
            System.arraycopy(maskKey, 0, frame, headerLen, 4)
            val dataOffset = headerLen + 4
            val m0 = maskKey[0].toInt()
            val m1 = maskKey[1].toInt()
            val m2 = maskKey[2].toInt()
            val m3 = maskKey[3].toInt()
            var i = 0
            val fastLimit = len - 3
            while (i < fastLimit) {
                frame[dataOffset + i] = (payload[i].toInt() xor m0).toByte()
                frame[dataOffset + i + 1] = (payload[i + 1].toInt() xor m1).toByte()
                frame[dataOffset + i + 2] = (payload[i + 2].toInt() xor m2).toByte()
                frame[dataOffset + i + 3] = (payload[i + 3].toInt() xor m3).toByte()
                i += 4
            }
            while (i < len) {
                frame[dataOffset + i] = (payload[i].toInt() xor maskKey[i and 3].toInt()).toByte()
                i++
            }

            synchronized(writeLock) {
                return try {
                    output.write(frame)
                    output.flush()
                    true
                } catch (_: Throwable) {
                    closeQuietly()
                    false
                }
            }
        }

        fun runReadLoop(onTextJson: (JSONObject) -> Unit) {
            var fragOpcode = 0
            val fragBuffer = ByteArrayOutputStream()
            try {
                while (!isClosed()) {
                    val b0 = input.read()
                    if (b0 == -1) break
                    val b1 = input.read()
                    if (b1 == -1) break

                    val isFin = (b0 and 0x80) != 0
                    val opcode = b0 and 0x0F
                    val isMasked = (b1 and 0x80) != 0
                    var payloadLen = (b1 and 0x7F).toLong()

                    if (payloadLen == 126L) {
                        val lenBytes = readExact(input, 2)
                        payloadLen = (((lenBytes[0].toInt() and 0xFF) shl 8) or (lenBytes[1].toInt() and 0xFF)).toLong()
                    } else if (payloadLen == 127L) {
                        val lenBytes = readExact(input, 8)
                        var v = 0L
                        for (i in 0 until 8) {
                            v = (v shl 8) or (lenBytes[i].toLong() and 0xFFL)
                        }
                        payloadLen = v
                    }

                    if (payloadLen < 0L || payloadLen > MAX_WS_MESSAGE_BYTES) {
                        break
                    }

                    val maskKey = if (isMasked) readExact(input, 4) else null
                    val payload = readExact(input, payloadLen.toInt())
                    if (isMasked && maskKey != null) {
                        for (i in payload.indices) {
                            payload[i] = (payload[i].toInt() xor maskKey[i and 3].toInt()).toByte()
                        }
                    }

                    when (opcode) {
                        0x08 -> {
                            sendMaskedFrame(0x08, ByteArray(0))
                            break
                        }
                        0x09 -> sendMaskedFrame(0x0A, payload)
                        0x0A -> Unit
                        0x01, 0x02 -> {
                            if (isFin) {
                                fragOpcode = 0
                                fragBuffer.reset()
                                if (opcode == 0x01) {
                                    try {
                                        onTextJson(JSONObject(String(payload, Charsets.UTF_8)))
                                    } catch (_: Throwable) {
                                    }
                                }
                            } else {
                                fragOpcode = opcode
                                fragBuffer.reset()
                                fragBuffer.write(payload)
                            }
                        }
                        0x00 -> {
                            if (fragOpcode != 0) {
                                if (fragBuffer.size().toLong() + payload.size.toLong() > MAX_WS_MESSAGE_BYTES) {
                                    break
                                }
                                fragBuffer.write(payload)
                                if (isFin) {
                                    val completedOpcode = fragOpcode
                                    val fullBytes = fragBuffer.toByteArray()
                                    fragOpcode = 0
                                    fragBuffer.reset()
                                    if (completedOpcode == 0x01) {
                                        try {
                                            onTextJson(JSONObject(String(fullBytes, Charsets.UTF_8)))
                                        } catch (_: Throwable) {
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
            } catch (_: Throwable) {
            } finally {
                closeQuietly()
            }
        }

        private fun readExact(stream: InputStream, count: Int): ByteArray {
            if (count == 0) return ByteArray(0)
            val buf = ByteArray(count)
            var offset = 0
            while (offset < count) {
                val r = stream.read(buf, offset, count - offset)
                if (r == -1) throw EOFException()
                offset += r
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
