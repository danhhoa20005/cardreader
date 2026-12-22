package com.example.cardreader.lan

import android.content.Context
import android.net.nsd.NsdManager
import android.net.nsd.NsdServiceInfo
import android.os.Build
import org.json.JSONObject
import java.net.ConnectException
import java.net.DatagramPacket
import java.net.Inet4Address
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.MulticastSocket
import java.net.NetworkInterface
import java.net.Socket
import java.util.Locale
import java.util.concurrent.Callable
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.ScheduledExecutorService
import java.util.concurrent.ThreadPoolExecutor
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicInteger

/**
 * Bộ dò tìm tự động đa tầng các TV Box chạy CardReader trong cùng mạng LAN:
 * 1. UDP Heartbeat & Discovery (`239.255.80.80:53540` + Subnet Broadcast cổng `53540`).
 * 2. Android [NsdManager] lắng nghe dịch vụ `_diemdanh._tcp.` và `_http._tcp.` (`diemdanh*`).
 * 3. Active Subnet `/24` HTTP Scanner (24 luồng song song) + làm mới định kỳ danh sách peer/manual peers.
 */
class LanPeerDiscovery(
    private val context: Context,
    private val configStore: AppConfigStore,
    private val onCoordinatorRoleMayChange: () -> Unit = {}
) : LanPeerController {

    companion object {
        private const val HEARTBEAT_INTERVAL_MS = 5_000L
        private const val INITIAL_SUBNET_SCAN_DELAY_MS = 1_200L
        private const val FOLLOWUP_BOOT_SCAN_DELAY_MS = 8_000L
        private const val PERIODIC_SUBNET_SCAN_MS = 300_000L
        private const val PEER_REFRESH_INTERVAL_MS = 15_000L
        private const val PORTAL_AUTO_SCAN_COOLDOWN_MS = 12_000L
        private const val SUBNET_SCAN_CONCURRENCY = 16
        private const val TCP_PRIMARY_CONNECT_TIMEOUT_MS = 230
        private const val TCP_LEGACY_CONNECT_TIMEOUT_MS = 150
        private const val HTTP_IDENTITY_PROBE_TIMEOUT_MS = 900
        private const val REFRESH_PROBE_TIMEOUT_MS = 1_100
        private const val MANUAL_PROBE_TIMEOUT_MS = 2_000
        private const val NSD_PROBE_DEBOUNCE_MS = 3_500L
        private const val UDP_BUFFER_SIZE = 8_192

        private const val NSD_TYPE_HTTP = "_http._tcp."
        private const val NSD_TYPE_DIEMDANH = "_diemdanh._tcp."
    }

    private val appContext: Context = context.applicationContext
    private val running = AtomicBoolean(false)
    private val scanning = AtomicBoolean(false)
    private val nsdHttpActive = AtomicBoolean(false)
    private val nsdDiemdanhActive = AtomicBoolean(false)

    private val socketSendLock = Any()
    private val joinedInterfaces: MutableSet<String> =
        java.util.Collections.newSetFromMap(ConcurrentHashMap<String, Boolean>())
    private val manualEndpoints: MutableSet<String> =
        java.util.Collections.newSetFromMap(ConcurrentHashMap<String, Boolean>())
    private val recentNsdProbeTimestamps = ConcurrentHashMap<String, Long>()
    private val threadCounter = AtomicInteger(1)

    @Volatile
    private var defaultGroupJoined: Boolean = false

    @Volatile
    private var udpSocket: MulticastSocket? = null

    @Volatile
    private var udpReceiverThread: Thread? = null

    @Volatile
    private var periodicScheduler: ScheduledExecutorService? = null

    @Volatile
    private var probeExecutor: ThreadPoolExecutor? = null

    @Volatile
    private var subnetScanExecutor: ThreadPoolExecutor? = null

    @Volatile
    private var scanCoordinatorExecutor: ThreadPoolExecutor? = null

    @Volatile
    private var httpDiscoveryListener: NsdManager.DiscoveryListener? = null

    @Volatile
    private var diemdanhDiscoveryListener: NsdManager.DiscoveryListener? = null

    @Volatile
    private var lastCoordinatorRole: Boolean? = null

    @Volatile
    private var lastResponderLabels: Set<String> = emptySet()

    @Volatile
    private var lastSubnetScanStartedAtMs: Long = 0L

    @Volatile
    private var lastPortalPingAtMs: Long = 0L

    /**
     * Khởi chạy toàn bộ các cơ chế dò tìm thiết bị LAN đa tầng một cách an toàn đa luồng.
     */
    @Synchronized
    fun start(): Boolean {
        if (running.get()) return true

        manualEndpoints.clear()
        manualEndpoints.addAll(configStore.loadManualPeerEndpoints())
        joinedInterfaces.clear()
        recentNsdProbeTimestamps.clear()
        defaultGroupJoined = false

        val initialCfg = configStore.load()
        if (initialCfg.deviceId.isNotEmpty()) {
            AppStateHub.deviceId = initialCfg.deviceId
        }
        AppStateHub.getPeersSnapshot(initialCfg)
        lastCoordinatorRole = AppStateHub.isSharedHostnameCoordinator
        lastResponderLabels = LanHostIdentity.buildResponderHostLabels(
            deviceName = initialCfg.deviceName,
            deviceId = initialCfg.deviceId,
            mdnsAlias = initialCfg.mdnsAlias,
            claimSharedHost = AppStateHub.isSharedHostnameCoordinator,
            assignedShortId = AppStateHub.getCentralSnapshot().shortId.ifEmpty { HardwareBoxIdentity.getAssignedShortId() }
        )

        udpSocket = createBoundDiscoverySocket()

        probeExecutor = ThreadPoolExecutor(
            2,
            16,
            30L,
            TimeUnit.SECONDS,
            LinkedBlockingQueue(),
            { r ->
                Thread(r, "CardReader-PeerProbe-${threadCounter.getAndIncrement()}").apply {
                    isDaemon = true
                }
            }
        ).apply {
            allowCoreThreadTimeOut(true)
        }

        subnetScanExecutor = ThreadPoolExecutor(
            2,
            SUBNET_SCAN_CONCURRENCY,
            15L,
            TimeUnit.SECONDS,
            LinkedBlockingQueue(),
            { r ->
                Thread(r, "CardReader-SubnetScan-${threadCounter.getAndIncrement()}").apply {
                    isDaemon = true
                }
            }
        ).apply {
            allowCoreThreadTimeOut(true)
        }

        scanCoordinatorExecutor = ThreadPoolExecutor(
            1,
            1,
            15L,
            TimeUnit.SECONDS,
            LinkedBlockingQueue(4),
            { r ->
                Thread(r, "CardReader-ScanCoordinator").apply {
                    isDaemon = true
                }
            },
            ThreadPoolExecutor.DiscardPolicy()
        ).apply {
            allowCoreThreadTimeOut(true)
        }

        running.set(true)

        if (udpSocket != null) {
            val receiver = Thread(
                { runUdpReceiveLoop() },
                "CardReader-PeerUDP-Receiver"
            ).apply {
                isDaemon = true
            }
            udpReceiverThread = receiver
            receiver.start()
        }

        val scheduler = Executors.newSingleThreadScheduledExecutor { runnable ->
            Thread(runnable, "CardReader-PeerHeartbeat").apply { isDaemon = true }
        }
        periodicScheduler = scheduler

        // Khởi động ngay: join multicast, phát DISCOVER + ANNOUNCE và probe lại danh sách manual peers
        scheduler.execute {
            joinDiscoveryMulticastGroupsSafe()
            sendDiscoveryPacketSafe()
            sendAnnouncePacketSafe()
            probeManualPeersAsync()
        }

        // Quét nhanh ở 1.2s và bồi thêm ở 8s (bắt kịp trường hợp bật 2 TV Box cùng lúc trên Switch đang chờ cấp IP DHCP)
        scheduler.schedule(
            { triggerLanScanAsync() },
            INITIAL_SUBNET_SCAN_DELAY_MS,
            TimeUnit.MILLISECONDS
        )
        scheduler.schedule(
            { triggerLanScanAsync() },
            FOLLOWUP_BOOT_SCAN_DELAY_MS,
            TimeUnit.MILLISECONDS
        )

        // Tự động quét nền toàn dải LAN mỗi 45s để luôn nhận diện được TV Box cắm thêm vào Switch kể cả khi Switch chặn UDP Multicast
        scheduler.scheduleWithFixedDelay(
            { triggerLanScanAsync() },
            PERIODIC_SUBNET_SCAN_MS,
            PERIODIC_SUBNET_SCAN_MS,
            TimeUnit.MILLISECONDS
        )

        // Định kỳ mỗi 4000ms phát gói ANNOUNCE tới Multicast 239.255.80.80:53540 + Subnet Broadcast
        scheduler.scheduleWithFixedDelay(
            {
                joinDiscoveryMulticastGroupsSafe()
                sendAnnouncePacketSafe()
                checkAndNotifyCoordinatorChange()
            },
            HEARTBEAT_INTERVAL_MS,
            HEARTBEAT_INTERVAL_MS,
            TimeUnit.MILLISECONDS
        )

        // Định kỳ mỗi 15000ms làm mới trạng thái HTTP của các peer đã biết + manual peers
        scheduler.scheduleWithFixedDelay(
            { refreshKnownAndManualPeers() },
            PEER_REFRESH_INTERVAL_MS,
            PEER_REFRESH_INTERVAL_MS,
            TimeUnit.MILLISECONDS
        )

        startNsdDiscoverySafe()
        return true
    }

    /**
     * Dừng toàn bộ tiến trình dò tìm LAN, đóng socket UDP, hủy NsdManager và giải phóng mọi thread pool.
     */
    @Synchronized
    fun stop() {
        running.set(false)
        scanning.set(false)

        stopNsdDiscoverySafe()

        try {
            periodicScheduler?.shutdownNow()
        } catch (_: Throwable) {
        }
        periodicScheduler = null

        try {
            scanCoordinatorExecutor?.shutdownNow()
        } catch (_: Throwable) {
        }
        scanCoordinatorExecutor = null

        try {
            subnetScanExecutor?.shutdownNow()
        } catch (_: Throwable) {
        }
        subnetScanExecutor = null

        try {
            probeExecutor?.shutdownNow()
        } catch (_: Throwable) {
        }
        probeExecutor = null

        try {
            udpSocket?.close()
        } catch (_: Throwable) {
        }
        udpSocket = null

        try {
            udpReceiverThread?.interrupt()
        } catch (_: Throwable) {
        }
        udpReceiverThread = null

        joinedInterfaces.clear()
        recentNsdProbeTimestamps.clear()
        defaultGroupJoined = false
    }

    fun isRunning(): Boolean = running.get()

    /**
     * Phát ngay lập tức bản tin định danh mới lên mạng LAN (gọi khi cấu hình, URL hoặc vai trò thay đổi).
     */
    fun announceNow() {
        if (!running.get()) return
        val scheduler = periodicScheduler
        if (scheduler != null && !scheduler.isShutdown) {
            try {
                scheduler.execute {
                    joinDiscoveryMulticastGroupsSafe()
                    sendAnnouncePacketSafe()
                    checkAndNotifyCoordinatorChange()
                }
            } catch (_: Throwable) {
            }
        }
    }

    override fun listPeers(currentConfig: AppConfig): List<PeerDeviceInfo> {
        return AppStateHub.getPeersSnapshot(currentConfig)
    }

    override fun onPortalPeersRequested(currentConfig: AppConfig) {
        if (!running.get()) return
        val now = System.currentTimeMillis()
        if (now - lastPortalPingAtMs >= 3_000L) {
            lastPortalPingAtMs = now
            probeExecutor?.execute {
                joinDiscoveryMulticastGroupsSafe()
                sendDiscoveryPacketSafe()
            }
        }
        val currentPeers = AppStateHub.getPeersSnapshot(currentConfig)
        val onlineRemoteCount = currentPeers.count { !it.isSelf && it.online }
        if (!scanning.get() &&
            (onlineRemoteCount == 0 && now - lastSubnetScanStartedAtMs >= PORTAL_AUTO_SCAN_COOLDOWN_MS ||
                now - lastSubnetScanStartedAtMs >= PERIODIC_SUBNET_SCAN_MS)
        ) {
            triggerLanScanAsync()
        }
    }

    override fun isScanning(): Boolean = scanning.get()

    override fun triggerLanScanAsync(): CommandResult {
        if (!running.get()) {
            return CommandResult(
                ok = false,
                message = "Dịch vụ dò tìm LAN hiện chưa khởi chạy."
            )
        }

        // Luôn phát ngay gói UDP DISCOVER kể cả khi một lượt quét HTTP đang diễn ra
        probeExecutor?.execute {
            joinDiscoveryMulticastGroupsSafe()
            sendDiscoveryPacketSafe()
        }

        if (!scanning.compareAndSet(false, true)) {
            return CommandResult(
                ok = true,
                message = "Đang quét các thiết bị TV Box trong mạng LAN..."
            )
        }

        val coordinator = scanCoordinatorExecutor
        if (coordinator == null || coordinator.isShutdown) {
            scanning.set(false)
            return CommandResult(
                ok = false,
                message = "Bộ điều phối quét mạng LAN đang dừng."
            )
        }

        try {
            lastSubnetScanStartedAtMs = System.currentTimeMillis()
            coordinator.execute {
                try {
                    performActiveSubnetScan()
                } catch (_: Throwable) {
                } finally {
                    scanning.set(false)
                    checkAndNotifyCoordinatorChange()
                }
            }
        } catch (_: Throwable) {
            scanning.set(false)
        }

        return CommandResult(
            ok = true,
            message = "Đã bắt đầu quét toàn bộ mạng LAN để tìm các TV Box Điểm Danh."
        )
    }

    override fun addManualPeer(rawAddress: String): CommandResult {
        val cleanInput = rawAddress.trim()
        if (cleanInput.isEmpty()) {
            return CommandResult(
                ok = false,
                message = "Vui lòng nhập địa chỉ IP LAN của TV Box (ví dụ: 192.168.1.55 hoặc 192.168.1.55:8686)."
            )
        }

        val resolved = LanPeerProxy.resolvePeerEndpoint(
            rawTarget = cleanInput,
            knownPeers = emptyList(),
            allowLoopback = false
        ) ?: return CommandResult(
            ok = false,
            message = "Địa chỉ '$cleanInput' không hợp lệ. Chỉ chấp nhận IPv4 nội bộ LAN và cổng 1024..65535."
        )

        val (ip, port) = resolved
        val hasExplicitPort = cleanInput.removePrefix("http://").removePrefix("HTTP://").contains(':')
        val selfIps = NetworkUtils.getLanIpv4Addresses().toSet()
        if (hasExplicitPort && ip in selfIps && port == AppStateHub.httpPort) {
            return CommandResult(
                ok = false,
                message = "Địa chỉ $ip:$port chính là phần mềm CardReader hiện tại."
            )
        }

        val discoveredOnHost = ArrayList<PeerDeviceInfo>(2)
        if (hasExplicitPort) {
            LanPeerProxy.probePeerIdentity(
                ip = ip,
                port = port,
                manualAdded = true,
                timeoutMs = MANUAL_PROBE_TIMEOUT_MS,
                allowLoopback = false
            )?.let { discoveredOnHost.add(it.copy(ip = ip, port = port, manualAdded = true, online = true)) }
        } else {
            val crPorts = intArrayOf(LanConstants.DEFAULT_HTTP_PORT, 8888, 8386, 18080)
            for (tryPort in crPorts) {
                if (ip in selfIps && tryPort == AppStateHub.httpPort) continue
                val candidate = LanPeerProxy.probePeerIdentity(
                    ip = ip,
                    port = tryPort,
                    manualAdded = true,
                    timeoutMs = MANUAL_PROBE_TIMEOUT_MS,
                    allowLoopback = false
                )
                if (candidate != null) {
                    discoveredOnHost.add(candidate.copy(ip = ip, port = tryPort, manualAdded = true, online = true))
                    break
                }
            }
            if (!(ip in selfIps && AppStateHub.httpPort == 8080)) {
                LanPeerProxy.probePeerIdentity(
                    ip = ip,
                    port = 8080,
                    manualAdded = true,
                    timeoutMs = MANUAL_PROBE_TIMEOUT_MS,
                    allowLoopback = false
                )?.let { discoveredOnHost.add(it.copy(ip = ip, port = 8080, manualAdded = true, online = true)) }
            }
        }

        if (discoveredOnHost.isEmpty()) {
            return CommandResult(
                ok = false,
                message = "Không tìm thấy phần mềm CardReader (:8686) hay Paluzz (:8080) tại $ip. Vui lòng kiểm tra TV Box đích đang bật và cắm cùng mạng LAN."
            )
        }

        for (savedPeer in discoveredOnHost) {
            manualEndpoints.add("${savedPeer.ip}:${savedPeer.port}")
            upsertProbedPeerWithCollisionGuard(savedPeer)
        }
        persistManualEndpointsSafe()
        checkAndNotifyCoordinatorChange()

        val firstSaved = discoveredOnHost.first()
        val swSummary = discoveredOnHost.joinToString(", ") { "${it.resolvedSoftwareLabel} (:${it.port})" }
        return CommandResult(
            ok = true,
            message = "Đã thêm máy $ip với ${discoveredOnHost.size} phần mềm ($swSummary) vào nhánh cây LAN.",
            data = firstSaved.toJson()
        )
    }

    override fun removePeer(targetKey: String): CommandResult {
        val clean = targetKey.trim()
        if (clean.isEmpty()) {
            return CommandResult(
                ok = false,
                message = "Vui lòng chỉ định thiết bị cần xóa."
            )
        }

        val cfg = configStore.load()
        val matchedPeers = AppStateHub.getPeersSnapshot(cfg).filter { peer ->
            !peer.isSelf && (
                peer.deviceId.equals(clean, ignoreCase = true) ||
                    peer.endpoint.equals(clean, ignoreCase = true) ||
                    peer.ip.equals(clean, ignoreCase = true)
                )
        }

        val entriesToRemove = manualEndpoints.filter { entry ->
            entry.equals(clean, ignoreCase = true) ||
                entry.startsWith("$clean:", ignoreCase = true) ||
                matchedPeers.any { peer ->
                    entry.equals(peer.endpoint, ignoreCase = true) || entry.equals(peer.ip, ignoreCase = true)
                }
        }
        var removedManual = false
        for (entry in entriesToRemove) {
            if (manualEndpoints.remove(entry)) {
                removedManual = true
            }
        }
        if (removedManual) {
            persistManualEndpointsSafe()
        }

        val removedHub = AppStateHub.removePeer(clean)
        checkAndNotifyCoordinatorChange(cfg)

        return if (removedHub || removedManual) {
            CommandResult(ok = true, message = "Đã xóa thiết bị khỏi danh sách theo dõi LAN.")
        } else {
            CommandResult(ok = false, message = "Không tìm thấy thiết bị cần xóa ($clean).")
        }
    }

    private fun createBoundDiscoverySocket(): MulticastSocket? {
        return try {
            MulticastSocket(null).apply {
                reuseAddress = true
                broadcast = true
                bind(InetSocketAddress(LanConstants.DISCOVERY_UDP_PORT))
                try {
                    timeToLive = 32
                } catch (_: Throwable) {
                }
            }
        } catch (e: Throwable) {
            AppStateHub.log(
                "WARN",
                "Cổng UDP ${LanConstants.DISCOVERY_UDP_PORT} đang bận (${e.javaClass.simpleName}), chuyển sang cổng UDP động + quét HTTP."
            )
            try {
                MulticastSocket(null).apply {
                    reuseAddress = true
                    broadcast = true
                    bind(InetSocketAddress(0))
                }
            } catch (_: Throwable) {
                null
            }
        }
    }

    private fun joinDiscoveryMulticastGroupsSafe() {
        val socket = udpSocket ?: return
        if (socket.isClosed) return

        val groupAddress = try {
            InetAddress.getByName(LanConstants.DISCOVERY_MULTICAST_GROUP)
        } catch (_: Throwable) {
            return
        }
        val groupSocketAddr = InetSocketAddress(groupAddress, LanConstants.DISCOVERY_UDP_PORT)
        val activeInterfaces = NetworkUtils.getActiveNetworkInterfacesForMulticast()

        if (activeInterfaces.isNotEmpty()) {
            for (nif in activeInterfaces) {
                val name = nif.name.orEmpty()
                if (name.isNotEmpty() && !joinedInterfaces.contains(name)) {
                    try {
                        socket.joinGroup(groupSocketAddr, nif)
                        joinedInterfaces.add(name)
                    } catch (_: Throwable) {
                    }
                }
            }
        } else if (!defaultGroupJoined) {
            try {
                @Suppress("DEPRECATION")
                socket.joinGroup(groupAddress)
                defaultGroupJoined = true
            } catch (_: Throwable) {
            }
        }
    }

    private fun runUdpReceiveLoop() {
        val buffer = ByteArray(UDP_BUFFER_SIZE)
        while (running.get() && !Thread.currentThread().isInterrupted) {
            val socket = udpSocket ?: break
            if (socket.isClosed) break

            val packet = DatagramPacket(buffer, buffer.size)
            try {
                socket.receive(packet)
            } catch (_: Throwable) {
                if (!running.get() || socket.isClosed) break
                continue
            }

            try {
                handleIncomingUdpPacket(packet)
            } catch (_: Throwable) {
            }
        }
    }

    private fun handleIncomingUdpPacket(packet: DatagramPacket) {
        if (packet.length <= 2 || packet.length > UDP_BUFFER_SIZE) return
        val senderAddress = packet.address ?: return
        val senderIp = senderAddress.hostAddress?.trim().orEmpty()
        if (!NetworkUtils.isAllowedLanPeerIpv4(senderIp, allowLoopback = false)) return

        val rawText = String(packet.data, packet.offset, packet.length, Charsets.UTF_8)
        val json = try {
            JSONObject(rawText)
        } catch (_: Throwable) {
            return
        }

        val type = json.optString("type", "").trim().uppercase(Locale.ROOT)
        val cfg = configStore.load()
        val selfDeviceId = cfg.deviceId.ifEmpty { AppStateHub.deviceId }
        val selfIps = NetworkUtils.getLanIpv4Addresses().toSet()

        when (type) {
            "DISCOVER" -> {
                val incomingPayload = json.optJSONObject("payload")
                val senderId = json.optString("deviceId", "").trim()
                    .ifEmpty { incomingPayload?.optString("deviceId", "")?.trim().orEmpty() }
                val senderHttpPort = json.optInt(
                    "port",
                    incomingPayload?.optInt("port", LanConstants.DEFAULT_HTTP_PORT) ?: LanConstants.DEFAULT_HTTP_PORT
                )

                if (senderIp in selfIps && senderHttpPort == AppStateHub.httpPort) {
                    return
                }
                if (selfDeviceId.isNotEmpty() && senderId == selfDeviceId && senderIp in selfIps) {
                    return
                }

                if (incomingPayload != null) {
                    ingestAnnouncedPayload(incomingPayload, senderIp, cfg, selfDeviceId, selfIps)
                }

                // Phản hồi ANNOUNCE tức thì về địa chỉ unicast của máy hỏi + phát broadcast
                val announceBytes = buildAnnouncePacketBytes(cfg)
                sendUnicastUdpSafe(announceBytes, senderAddress, packet.port)
                if (packet.port != LanConstants.DISCOVERY_UDP_PORT) {
                    sendUnicastUdpSafe(announceBytes, senderAddress, LanConstants.DISCOVERY_UDP_PORT)
                }
                sendUdpToMulticastAndBroadcastSafe(announceBytes)
            }

            "ANNOUNCE" -> {
                val payload = json.optJSONObject("payload") ?: return
                ingestAnnouncedPayload(payload, senderIp, cfg, selfDeviceId, selfIps)
            }
        }
    }

    private fun ingestAnnouncedPayload(
        payload: JSONObject,
        senderIp: String,
        cfg: AppConfig,
        selfDeviceId: String,
        selfIps: Set<String>
    ) {
        if (payload.optString("app", "") != "CardReader" && !payload.optBoolean("ok", false)) {
            return
        }
        val parsed = PeerDeviceInfo.fromIdentityJson(
            json = payload,
            fallbackIp = senderIp,
            fallbackPort = LanConstants.DEFAULT_HTTP_PORT
        ) ?: return

        val effectiveIp = if (NetworkUtils.isAllowedLanPeerIpv4(parsed.ip, allowLoopback = false)) {
            parsed.ip
        } else {
            senderIp
        }
        if (!NetworkUtils.isAllowedLanPeerIpv4(effectiveIp, allowLoopback = false)) return
        if (effectiveIp in selfIps && parsed.port == AppStateHub.httpPort) return

        var activeCfg = cfg
        if (selfDeviceId.isNotEmpty() && parsed.deviceId == selfDeviceId) {
            if (effectiveIp in selfIps) return
            // Hai TV Box khác IP trên cùng Switch bị trùng deviceId (do cùng lô ROM cũ / clone dữ liệu):
            // Máy có IP lớn hơn tự động đổi sang deviceId mới; máy có IP nhỏ hơn VẪN tiếp nhận peer (AppStateHub tự tách khoá IP)
            val myPrimaryIp = selfIps.firstOrNull().orEmpty()
            if (myPrimaryIp.isEmpty() || NetworkUtils.ipv4SortKey(myPrimaryIp) > NetworkUtils.ipv4SortKey(effectiveIp)) {
                activeCfg = configStore.rotateDeviceIdOnCollision(selfDeviceId)
            }
        }

        val isManual = manualEndpoints.contains("$effectiveIp:${parsed.port}") || manualEndpoints.contains(effectiveIp)
        val normalizedPeer = parsed.copy(
            ip = effectiveIp,
            online = true,
            manualAdded = parsed.manualAdded || isManual
        )
        AppStateHub.upsertPeer(normalizedPeer)
        checkAndNotifyCoordinatorChange(activeCfg)
    }

    private fun buildAnnouncePacketBytes(cfg: AppConfig = configStore.load()): ByteArray {
        val message = JSONObject().apply {
            put("type", "ANNOUNCE")
            put("payload", AppStateHub.buildIdentityJson(cfg))
        }
        return message.toString().toByteArray(Charsets.UTF_8)
    }

    private fun buildDiscoverPacketBytes(cfg: AppConfig = configStore.load()): ByteArray {
        val message = JSONObject().apply {
            put("type", "DISCOVER")
            put("deviceId", cfg.deviceId.ifEmpty { AppStateHub.deviceId })
            put("port", AppStateHub.httpPort)
            put("payload", AppStateHub.buildIdentityJson(cfg))
        }
        return message.toString().toByteArray(Charsets.UTF_8)
    }

    private fun sendAnnouncePacketSafe() {
        if (!running.get()) return
        val bytes = try {
            buildAnnouncePacketBytes()
        } catch (_: Throwable) {
            return
        }
        sendUdpToMulticastAndBroadcastSafe(bytes)
    }

    private fun sendDiscoveryPacketSafe() {
        if (!running.get()) return
        val bytes = try {
            buildDiscoverPacketBytes()
        } catch (_: Throwable) {
            return
        }
        sendUdpToMulticastAndBroadcastSafe(bytes)
    }

    private fun sendUdpToMulticastAndBroadcastSafe(payload: ByteArray) {
        val socket = udpSocket ?: return
        if (socket.isClosed) return

        // 1. Gửi tới nhóm Multicast 239.255.80.80:53540 trên mọi giao diện LAN hợp lệ
        val groupAddr = try {
            InetAddress.getByName(LanConstants.DISCOVERY_MULTICAST_GROUP)
        } catch (_: Throwable) {
            null
        }
        if (groupAddr != null) {
            val interfaces = NetworkUtils.getActiveNetworkInterfacesForMulticast()
            var sentMulticast = false
            for (nif in interfaces) {
                val pkt = DatagramPacket(payload, payload.size, groupAddr, LanConstants.DISCOVERY_UDP_PORT)
                if (sendOnInterfaceSafe(socket, nif, pkt)) {
                    sentMulticast = true
                }
            }
            if (!sentMulticast) {
                val pkt = DatagramPacket(payload, payload.size, groupAddr, LanConstants.DISCOVERY_UDP_PORT)
                synchronized(socketSendLock) {
                    try {
                        socket.send(pkt)
                    } catch (_: Throwable) {
                    }
                }
            }
        }

        // 2. Gửi song song tới địa chỉ Subnet Broadcast cổng 53540 (phòng trường hợp AP chặn IGMP Multicast)
        val broadcasts = NetworkUtils.getSubnetBroadcastAddresses()
        for (bcast in broadcasts) {
            val pkt = DatagramPacket(payload, payload.size, bcast, LanConstants.DISCOVERY_UDP_PORT)
            synchronized(socketSendLock) {
                try {
                    socket.send(pkt)
                } catch (_: Throwable) {
                }
            }
        }
    }

    private fun sendOnInterfaceSafe(
        socket: MulticastSocket,
        nif: NetworkInterface,
        packet: DatagramPacket
    ): Boolean {
        synchronized(socketSendLock) {
            return try {
                try {
                    socket.networkInterface = nif
                } catch (_: Throwable) {
                }
                socket.send(packet)
                true
            } catch (_: Throwable) {
                false
            }
        }
    }

    private fun sendUnicastUdpSafe(payload: ByteArray, address: InetAddress, port: Int) {
        if (port !in 1..65535) return
        val socket = udpSocket ?: return
        if (socket.isClosed) return
        val packet = DatagramPacket(payload, payload.size, address, port)
        synchronized(socketSendLock) {
            try {
                socket.send(packet)
            } catch (_: Throwable) {
            }
        }
    }

    private fun upsertProbedPeerWithCollisionGuard(peer: PeerDeviceInfo) {
        val selfIps = NetworkUtils.getLanIpv4Addresses().toSet()
        if (peer.ip in selfIps && peer.port == AppStateHub.httpPort) return
        val cfg = configStore.load()
        val selfDeviceId = cfg.deviceId.ifEmpty { AppStateHub.deviceId }
        if (selfDeviceId.isNotEmpty() && peer.deviceId == selfDeviceId && peer.ip !in selfIps) {
            val myPrimaryIp = selfIps.firstOrNull().orEmpty()
            if (myPrimaryIp.isEmpty() || NetworkUtils.ipv4SortKey(myPrimaryIp) > NetworkUtils.ipv4SortKey(peer.ip)) {
                configStore.rotateDeviceIdOnCollision(selfDeviceId)
            }
        }
        AppStateHub.upsertPeer(peer)
    }

    private enum class TcpProbeState {
        OPEN,
        REFUSED_HOST_ALIVE,
        UNREACHABLE
    }

    private fun fastCheckTcpPort(ip: String, port: Int, timeoutMs: Int): TcpProbeState {
        val sock = Socket()
        return try {
            sock.connect(InetSocketAddress(ip, port), timeoutMs)
            TcpProbeState.OPEN
        } catch (_: ConnectException) {
            TcpProbeState.REFUSED_HOST_ALIVE
        } catch (_: Throwable) {
            TcpProbeState.UNREACHABLE
        } finally {
            try {
                sock.close()
            } catch (_: Throwable) {
            }
        }
    }

    /**
     * Dò thông minh đa cổng trên một địa chỉ IP LAN (`8686` hiện hành + `8888`, `8386`, `8080`, `18080` của các bản trước / cổng dự phòng):
     * - Kiểm tra TCP nhanh cổng `8686` và `8888`.
     * - Nếu thiết bị đang bật (phản hồi `OPEN`, `Connection refused` hoặc nằm trong bảng ARP Switch), kiểm tra trọn bộ cổng dự phòng.
     */
    private fun probeHostAcrossCandidatePorts(
        ip: String,
        selfIpSet: Set<String>,
        isKnownNeighborOrManual: Boolean,
        explicitPort: Int? = null
    ): List<PeerDeviceInfo> {
        val found = ArrayList<PeerDeviceInfo>(1)
        if (explicitPort != null) {
            if (ip in selfIpSet && explicitPort == AppStateHub.httpPort) return emptyList()
            val isManual = manualEndpoints.contains("$ip:$explicitPort") || manualEndpoints.contains(ip)
            val peer = LanPeerProxy.probePeerIdentity(
                ip = ip,
                port = explicitPort,
                manualAdded = isManual,
                timeoutMs = if (isManual) REFRESH_PROBE_TIMEOUT_MS else HTTP_IDENTITY_PROBE_TIMEOUT_MS,
                allowLoopback = false
            )
            if (peer != null) found.add(peer)
            return found
        }

        val isManualIp = manualEndpoints.contains(ip)
        var hostConfirmedAlive = isKnownNeighborOrManual || isManualIp || (ip in selfIpSet)
        var cardReaderFoundOnHost = ip in selfIpSet

        // 1. Thử cổng chính 8686 của phần mềm CardReader trước
        if (!cardReaderFoundOnHost && !(ip in selfIpSet && AppStateHub.httpPort == LanConstants.DEFAULT_HTTP_PORT)) {
            when (fastCheckTcpPort(ip, LanConstants.DEFAULT_HTTP_PORT, TCP_PRIMARY_CONNECT_TIMEOUT_MS)) {
                TcpProbeState.OPEN -> {
                    hostConfirmedAlive = true
                    LanPeerProxy.probePeerIdentity(
                        ip = ip,
                        port = LanConstants.DEFAULT_HTTP_PORT,
                        manualAdded = isManualIp || manualEndpoints.contains("$ip:${LanConstants.DEFAULT_HTTP_PORT}"),
                        timeoutMs = HTTP_IDENTITY_PROBE_TIMEOUT_MS,
                        allowLoopback = false
                    )?.let {
                        found.add(it)
                        cardReaderFoundOnHost = true
                    }
                }
                TcpProbeState.REFUSED_HOST_ALIVE -> {
                    hostConfirmedAlive = true
                }
                TcpProbeState.UNREACHABLE -> {}
            }
        }

        // 2. Thử thêm cổng 8888 (bản v1.0.6 - v1.0.10) nếu chưa thấy cổng 8686 trên IP này
        if (!cardReaderFoundOnHost && !(ip in selfIpSet && AppStateHub.httpPort == 8888)) {
            when (fastCheckTcpPort(ip, 8888, TCP_LEGACY_CONNECT_TIMEOUT_MS)) {
                TcpProbeState.OPEN -> {
                    hostConfirmedAlive = true
                    LanPeerProxy.probePeerIdentity(
                        ip = ip,
                        port = 8888,
                        manualAdded = isManualIp || manualEndpoints.contains("$ip:8888"),
                        timeoutMs = HTTP_IDENTITY_PROBE_TIMEOUT_MS,
                        allowLoopback = false
                    )?.let {
                        found.add(it)
                        cardReaderFoundOnHost = true
                    }
                }
                TcpProbeState.REFUSED_HOST_ALIVE -> {
                    hostConfirmedAlive = true
                }
                TcpProbeState.UNREACHABLE -> {}
            }
        }

        // 3. Nếu thiết bị đang sống mà chưa thấy CardReader ở 8686/8888, kiểm tra cổng dự phòng CardReader (8386, 18080)
        if (hostConfirmedAlive && !cardReaderFoundOnHost) {
            for (altPort in LanConstants.DISCOVERY_CANDIDATE_PORTS) {
                if (altPort == LanConstants.DEFAULT_HTTP_PORT || altPort == 8888 || altPort == 8080) continue
                if (ip in selfIpSet && AppStateHub.httpPort == altPort) continue
                if (fastCheckTcpPort(ip, altPort, TCP_LEGACY_CONNECT_TIMEOUT_MS) == TcpProbeState.OPEN) {
                    LanPeerProxy.probePeerIdentity(
                        ip = ip,
                        port = altPort,
                        manualAdded = isManualIp || manualEndpoints.contains("$ip:$altPort"),
                        timeoutMs = HTTP_IDENTITY_PROBE_TIMEOUT_MS,
                        allowLoopback = false
                    )?.let {
                        found.add(it)
                        cardReaderFoundOnHost = true
                        break
                    }
                }
            }
        }

        // 4. Luôn kiểm tra đồng thời cổng 8080 (phần mềm Paluzz Chấm Công chạy trên cùng máy IP hoặc máy riêng trong cùng mạng LAN)
        if (!(ip in selfIpSet && AppStateHub.httpPort == 8080)) {
            val paluzzProbeTimeout = if (hostConfirmedAlive) TCP_LEGACY_CONNECT_TIMEOUT_MS else 120
            if (fastCheckTcpPort(ip, 8080, paluzzProbeTimeout) == TcpProbeState.OPEN) {
                LanPeerProxy.probePeerIdentity(
                    ip = ip,
                    port = 8080,
                    manualAdded = isManualIp || manualEndpoints.contains("$ip:8080"),
                    timeoutMs = HTTP_IDENTITY_PROBE_TIMEOUT_MS,
                    allowLoopback = false
                )?.let {
                    found.add(it)
                }
            }
        }
        return found
    }

    private fun performActiveSubnetScan() {
        if (!running.get()) return
        val pool = subnetScanExecutor ?: return
        if (pool.isShutdown) return

        val localIps = NetworkUtils.getLanIpv4Addresses()
        val selfIpSet = localIps.toSet()
        val arpNeighbors = NetworkUtils.readArpNeighborLanIps().toSet()

        val explicitManualTargets = LinkedHashMap<String, Pair<String, Int>>()
        val hostSweepIps = LinkedHashSet<String>()

        // Ưu tiên số 1: Các thiết bị thêm thủ công và các láng giềng có sẵn trong bảng ARP của Switch
        for (rawManual in manualEndpoints) {
            val hasExplicitPort = rawManual.removePrefix("http://").removePrefix("HTTP://").contains(':')
            val parsed = LanPeerProxy.resolvePeerEndpoint(rawManual, emptyList(), allowLoopback = false)
            if (parsed != null && !(parsed.first in selfIpSet && parsed.second == AppStateHub.httpPort)) {
                if (hasExplicitPort) {
                    explicitManualTargets["${parsed.first}:${parsed.second}"] = parsed
                } else {
                    hostSweepIps.add(parsed.first)
                }
            }
        }
        hostSweepIps.addAll(localIps)
        hostSweepIps.addAll(arpNeighbors)
        for (candidateIp in NetworkUtils.enumerateActiveSubnetHostIps()) {
            hostSweepIps.add(candidateIp)
        }

        if (explicitManualTargets.isEmpty() && hostSweepIps.isEmpty()) return

        val tasks = ArrayList<Callable<Unit>>(explicitManualTargets.size + hostSweepIps.size)
        for ((ip, port) in explicitManualTargets.values) {
            tasks.add(
                Callable {
                    if (!running.get() || Thread.currentThread().isInterrupted) return@Callable
                    for (peer in probeHostAcrossCandidatePorts(ip, selfIpSet, isKnownNeighborOrManual = true, explicitPort = port)) {
                        upsertProbedPeerWithCollisionGuard(peer)
                    }
                }
            )
        }
        for (ip in hostSweepIps) {
            tasks.add(
                Callable {
                    if (!running.get() || Thread.currentThread().isInterrupted) return@Callable
                    val isArp = ip in arpNeighbors
                    for (peer in probeHostAcrossCandidatePorts(ip, selfIpSet, isKnownNeighborOrManual = isArp, explicitPort = null)) {
                        upsertProbedPeerWithCollisionGuard(peer)
                    }
                }
            )
        }

        val scanTimeoutSec = (15L + (tasks.size / 32L)).coerceAtMost(90L)
        try {
            pool.invokeAll(tasks, scanTimeoutSec, TimeUnit.SECONDS)
        } catch (_: Throwable) {
        }
    }

    private fun probeManualPeersAsync() {
        val pool = probeExecutor ?: return
        if (pool.isShutdown) return
        val selfIps = NetworkUtils.getLanIpv4Addresses().toSet()

        for (raw in manualEndpoints) {
            val parsed = LanPeerProxy.resolvePeerEndpoint(raw, emptyList(), allowLoopback = false) ?: continue
            val (ip, port) = parsed
            if (ip in selfIps && port == AppStateHub.httpPort) continue
            pool.execute {
                if (!running.get()) return@execute
                val peer = LanPeerProxy.probePeerIdentity(
                    ip = ip,
                    port = port,
                    manualAdded = true,
                    timeoutMs = REFRESH_PROBE_TIMEOUT_MS,
                    allowLoopback = false
                )
                if (peer != null) {
                    upsertProbedPeerWithCollisionGuard(peer)
                    checkAndNotifyCoordinatorChange()
                }
            }
        }
    }

    private fun refreshKnownAndManualPeers() {
        if (!running.get()) return
        val pool = probeExecutor ?: return
        if (pool.isShutdown) return

        val cfg = configStore.load()
        val selfIps = NetworkUtils.getLanIpv4Addresses().toSet()
        val endpoints = LinkedHashMap<String, Triple<String, Int, Boolean>>()

        for (peer in AppStateHub.getPeersSnapshot(cfg)) {
            if (peer.isSelf || peer.ip.isBlank()) continue
            val key = "${peer.ip}:${peer.port}"
            endpoints[key] = Triple(peer.ip, peer.port, peer.manualAdded)
        }

        for (raw in manualEndpoints) {
            val parsed = LanPeerProxy.resolvePeerEndpoint(raw, emptyList(), allowLoopback = false) ?: continue
            val key = "${parsed.first}:${parsed.second}"
            endpoints[key] = Triple(parsed.first, parsed.second, true)
        }

        for ((_, target) in endpoints) {
            val (ip, port, isManual) = target
            if (ip in selfIps && port == AppStateHub.httpPort) continue
            pool.execute {
                if (!running.get()) return@execute
                val probed = LanPeerProxy.probePeerIdentity(
                    ip = ip,
                    port = port,
                    manualAdded = isManual,
                    timeoutMs = REFRESH_PROBE_TIMEOUT_MS,
                    allowLoopback = false
                )
                if (probed != null) {
                    upsertProbedPeerWithCollisionGuard(probed)
                } else {
                    AppStateHub.markPeerOfflineByEndpoint(ip, port)
                }
                checkAndNotifyCoordinatorChange()
            }
        }

        checkAndNotifyCoordinatorChange(cfg)
    }

    private fun startNsdDiscoverySafe() {
        val nsdManager = try {
            appContext.getSystemService(Context.NSD_SERVICE) as? NsdManager
        } catch (_: Throwable) {
            null
        } ?: return

        val diemdanhListener = createNsdDiscoveryListener(nsdManager, isDedicatedType = true, activeFlag = nsdDiemdanhActive)
        diemdanhDiscoveryListener = diemdanhListener
        try {
            nsdManager.discoverServices(NSD_TYPE_DIEMDANH, NsdManager.PROTOCOL_DNS_SD, diemdanhListener)
            nsdDiemdanhActive.set(true)
        } catch (_: Throwable) {
            diemdanhDiscoveryListener = null
            nsdDiemdanhActive.set(false)
        }

        val httpListener = createNsdDiscoveryListener(nsdManager, isDedicatedType = false, activeFlag = nsdHttpActive)
        httpDiscoveryListener = httpListener
        try {
            nsdManager.discoverServices(NSD_TYPE_HTTP, NsdManager.PROTOCOL_DNS_SD, httpListener)
            nsdHttpActive.set(true)
        } catch (_: Throwable) {
            httpDiscoveryListener = null
            nsdHttpActive.set(false)
        }
    }

    private fun stopNsdDiscoverySafe() {
        val nsdManager = try {
            appContext.getSystemService(Context.NSD_SERVICE) as? NsdManager
        } catch (_: Throwable) {
            null
        }

        val diemdanhListener = diemdanhDiscoveryListener
        diemdanhDiscoveryListener = null
        if (diemdanhListener != null && nsdDiemdanhActive.getAndSet(false)) {
            try {
                nsdManager?.stopServiceDiscovery(diemdanhListener)
            } catch (_: Throwable) {
            }
        }

        val httpListener = httpDiscoveryListener
        httpDiscoveryListener = null
        if (httpListener != null && nsdHttpActive.getAndSet(false)) {
            try {
                nsdManager?.stopServiceDiscovery(httpListener)
            } catch (_: Throwable) {
            }
        }
    }

    private fun createNsdDiscoveryListener(
        nsdManager: NsdManager,
        isDedicatedType: Boolean,
        activeFlag: AtomicBoolean
    ): NsdManager.DiscoveryListener {
        return object : NsdManager.DiscoveryListener {
            override fun onStartDiscoveryFailed(serviceType: String?, errorCode: Int) {
                activeFlag.set(false)
            }

            override fun onStopDiscoveryFailed(serviceType: String?, errorCode: Int) {
                activeFlag.set(false)
            }

            override fun onDiscoveryStarted(serviceType: String?) {
                activeFlag.set(true)
            }

            override fun onDiscoveryStopped(serviceType: String?) {
                activeFlag.set(false)
            }

            override fun onServiceFound(serviceInfo: NsdServiceInfo?) {
                if (!running.get() || serviceInfo == null) return
                val rawName = serviceInfo.serviceName?.trim().orEmpty()
                if (!isDedicatedType && !rawName.lowercase(Locale.ROOT).startsWith("diemdanh")) {
                    return
                }
                val selfUnique = configStore.load().uniqueHostLabel
                if (rawName.isNotEmpty() && rawName.equals(selfUnique, ignoreCase = true)) {
                    return
                }
                resolveNsdServiceSafe(nsdManager, serviceInfo)
            }

            override fun onServiceLost(serviceInfo: NsdServiceInfo?) {
            }
        }
    }

    @Suppress("DEPRECATION")
    private fun resolveNsdServiceSafe(nsdManager: NsdManager, serviceInfo: NsdServiceInfo) {
        try {
            nsdManager.resolveService(
                serviceInfo,
                object : NsdManager.ResolveListener {
                    override fun onResolveFailed(failedInfo: NsdServiceInfo?, errorCode: Int) {
                    }

                    override fun onServiceResolved(resolvedInfo: NsdServiceInfo?) {
                        if (!running.get() || resolvedInfo == null) return
                        val hostIp = extractNsdHostIpv4(resolvedInfo)
                        val resolvedPort = resolvedInfo.port.takeIf { it in 1024..65535 }
                            ?: LanConstants.DEFAULT_HTTP_PORT
                        if (!NetworkUtils.isAllowedLanPeerIpv4(hostIp, allowLoopback = false)) return

                        val selfIps = NetworkUtils.getLanIpv4Addresses().toSet()
                        if (hostIp in selfIps && resolvedPort == AppStateHub.httpPort) return

                        val endpointKey = "$hostIp:$resolvedPort"
                        val now = System.currentTimeMillis()
                        val lastProbed = recentNsdProbeTimestamps[endpointKey] ?: 0L
                        if (now - lastProbed < NSD_PROBE_DEBOUNCE_MS) return
                        recentNsdProbeTimestamps[endpointKey] = now

                        probeExecutor?.execute {
                            if (!running.get()) return@execute
                            val isManual = manualEndpoints.contains(endpointKey) || manualEndpoints.contains(hostIp)
                            val peer = LanPeerProxy.probePeerIdentity(
                                ip = hostIp,
                                port = resolvedPort,
                                manualAdded = isManual,
                                timeoutMs = 1_200,
                                allowLoopback = false
                            )
                            if (peer != null) {
                                upsertProbedPeerWithCollisionGuard(peer)
                                checkAndNotifyCoordinatorChange()
                            }
                        }
                    }
                }
            )
        } catch (_: Throwable) {
        }
    }

    private fun extractNsdHostIpv4(resolvedInfo: NsdServiceInfo): String {
        return try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
                val addresses = resolvedInfo.hostAddresses
                val ipv4 = addresses.firstOrNull { it is Inet4Address }
                (ipv4 ?: addresses.firstOrNull())?.hostAddress?.trim().orEmpty()
            } else {
                @Suppress("DEPRECATION")
                resolvedInfo.host?.hostAddress?.trim().orEmpty()
            }
        } catch (_: Throwable) {
            ""
        }
    }

    private fun checkAndNotifyCoordinatorChange(cfg: AppConfig = configStore.load()) {
        if (!running.get()) return
        AppStateHub.getPeersSnapshot(cfg)
        val currentCoordinator = AppStateHub.isSharedHostnameCoordinator
        val desiredLabels = LanHostIdentity.buildResponderHostLabels(
            deviceName = cfg.deviceName,
            deviceId = cfg.deviceId,
            mdnsAlias = cfg.mdnsAlias,
            claimSharedHost = currentCoordinator,
            assignedShortId = AppStateHub.getCentralSnapshot().shortId.ifEmpty { HardwareBoxIdentity.getAssignedShortId() }
        )
        if (lastCoordinatorRole != currentCoordinator || lastResponderLabels != desiredLabels) {
            lastCoordinatorRole = currentCoordinator
            lastResponderLabels = desiredLabels
            try {
                onCoordinatorRoleMayChange()
            } catch (_: Throwable) {
            }
        }
    }

    private fun persistManualEndpointsSafe() {
        try {
            configStore.saveManualPeerEndpoints(manualEndpoints.toSet())
        } catch (_: Throwable) {
        }
    }
}
