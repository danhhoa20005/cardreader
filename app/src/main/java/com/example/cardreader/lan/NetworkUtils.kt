package com.example.cardreader.lan

import android.content.Context
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import java.net.Inet4Address
import java.net.InetAddress
import java.net.NetworkInterface
import java.util.Locale

/**
 * Tiện ích kiểm tra kết nối mạng LAN/Internet và lựa chọn giao diện mạng IPv4/Multicast
 * tối ưu cho Android TV Box (ưu tiên Ethernet rồi đến Wi-Fi).
 */
object NetworkUtils {

    private val IGNORED_INTERFACE_PREFIXES = listOf(
        "tun",
        "tap",
        "ppp",
        "rmnet",
        "ccmni",
        "dummy",
        "lo",
        "clat",
        "v4-rmnet",
        "ipsec",
        "wg"
    )

    private data class InterfaceIpv4Candidate(
        val interfaceName: String,
        val hostAddress: String,
        val rawBytes: ByteArray,
        val prefixLength: Int,
        val priority: Int
    )

    /**
     * Quét tất cả giao diện mạng đang hoạt động và trả về danh sách địa chỉ IPv4 LAN hợp lệ,
     * sắp xếp ưu tiên Ethernet (`eth*`, `en*`) -> Wi-Fi (`wlan*`, `ap*`, `swlan*`) -> Private LAN IPv4 khác.
     */
    fun getLanIpv4Addresses(): List<String> {
        return collectIpv4Candidates()
            .map { it.hostAddress }
            .distinct()
    }

    /**
     * Trả về danh sách các [NetworkInterface] đang bật, hỗ trợ Multicast và có ít nhất một địa chỉ IPv4 LAN hợp lệ.
     */
    fun getActiveNetworkInterfacesForMulticast(): List<NetworkInterface> {
        val result = mutableListOf<Pair<Int, NetworkInterface>>()
        val interfaces = try {
            NetworkInterface.getNetworkInterfaces()
        } catch (_: Throwable) {
            null
        } ?: return emptyList()

        while (interfaces.hasMoreElements()) {
            val nif = try {
                interfaces.nextElement()
            } catch (_: Throwable) {
                continue
            }
            if (!isEligibleLanInterface(nif, requireMulticast = true)) continue

            val hasValidIpv4 = try {
                val addrs = nif.inetAddresses
                var found = false
                while (addrs.hasMoreElements()) {
                    val addr = addrs.nextElement()
                    if (addr is Inet4Address && isValidLanIpv4(addr)) {
                        found = true
                        break
                    }
                }
                found
            } catch (_: Throwable) {
                false
            }

            if (hasValidIpv4) {
                val rank = interfacePriorityRank(nif.name.orEmpty(), isSiteLocal = true)
                result.add(rank to nif)
            }
        }

        return result
            .sortedWith(compareBy<Pair<Int, NetworkInterface>> { it.first }.thenBy { it.second.name.orEmpty() })
            .map { it.second }
    }

    /**
     * Tổng hợp trạng thái mạng hiện tại từ [ConnectivityManager] kết hợp danh sách IP LAN thực tế.
     * Giữ nguyên cờ `mdnsRunning` và `httpRunning` từ [AppStateHub] nếu không truyền tường minh.
     */
    fun inspectConnectivity(
        context: Context,
        mdnsRunning: Boolean = AppStateHub.getNetworkSnapshot().mdnsRunning,
        httpRunning: Boolean = AppStateHub.getNetworkSnapshot().httpRunning
    ): NetworkSnapshot {
        val lanIps = getLanIpv4Addresses()
        val appContext = context.applicationContext
        val cm = try {
            appContext.getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager
        } catch (_: Throwable) {
            null
        }

        val caps = try {
            val activeNetwork = cm?.activeNetwork
            if (activeNetwork != null) cm.getNetworkCapabilities(activeNetwork) else null
        } catch (_: Throwable) {
            null
        }

        val hasEthernet = caps?.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET) == true
        val hasWifi = caps?.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) == true
        val hasCellular = caps?.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR) == true

        val internetConnected = caps?.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET) == true

        val transport = when {
            hasEthernet -> "ETHERNET"
            hasWifi -> "WIFI"
            hasCellular -> "CELLULAR"
            lanIps.isNotEmpty() -> "LAN"
            else -> "NONE"
        }

        val lanConnected = lanIps.isNotEmpty() || hasEthernet || hasWifi
        val primaryCand = collectIpv4Candidates().firstOrNull()
        val prefixLen = primaryCand?.prefixLength ?: 24
        val gwInfo = detectGatewayAndSwitchInfo(cm, lanIps.firstOrNull().orEmpty(), prefixLen)

        return NetworkSnapshot(
            lanConnected = lanConnected,
            internetConnected = internetConnected,
            transport = transport,
            lanIps = lanIps,
            gatewayIp = gwInfo.first,
            switchIp = gwInfo.first,
            switchMac = gwInfo.second,
            subnetPrefix = prefixLen,
            mdnsRunning = mdnsRunning,
            httpRunning = httpRunning
        )
    }

    internal fun parseProcNetRouteDefaultGateway(lines: Iterable<String>): String {
        for (raw in lines) {
            val trimmed = raw.trim()
            if (trimmed.isEmpty() || trimmed.startsWith("Iface", ignoreCase = true)) continue
            val cols = trimmed.split(Regex("\\s+"))
            if (cols.size < 3) continue
            val destHex = cols[1]
            val gwHex = cols[2]
            if (destHex == "00000000" && gwHex.length == 8 && gwHex != "00000000") {
                val gwLong = gwHex.toLongOrNull(16) ?: continue
                val b0 = (gwLong and 0xFFL)
                val b1 = ((gwLong ushr 8) and 0xFFL)
                val b2 = ((gwLong ushr 16) and 0xFFL)
                val b3 = ((gwLong ushr 24) and 0xFFL)
                val ip = "$b0.$b1.$b2.$b3"
                if (isAllowedLanPeerIpv4(ip, allowLoopback = false)) return ip
            }
        }
        return ""
    }

    internal fun parseProcNetArpMacForIp(lines: Iterable<String>, targetIp: String): String {
        val cleanTarget = targetIp.trim()
        if (cleanTarget.isEmpty()) return ""
        for (raw in lines) {
            val trimmed = raw.trim()
            if (trimmed.isEmpty() || trimmed.startsWith("IP", ignoreCase = true)) continue
            val cols = trimmed.split(Regex("\\s+"))
            if (cols.size >= 4 && cols[0] == cleanTarget) {
                // Rattle contract: Linux /proc/net/arp Flags == 0x0 denotes an incomplete/unresolved ARP entry
                val flagsHex = cols[2].trim().lowercase(Locale.ROOT)
                if (flagsHex == "0x0" || flagsHex == "0") continue
                val mac = normalizeValidHardwareMac(cols[3])
                if (mac.isNotEmpty()) return mac
            }
        }
        return ""
    }

    internal fun inferSubnetGatewayIp(lanIp: String): String {
        val raw = ipv4StringToBytes(lanIp) ?: return ""
        if (!isAllowedLanPeerIpv4(lanIp, allowLoopback = false)) return ""
        val b0 = raw[0].toInt() and 0xFF
        val b1 = raw[1].toInt() and 0xFF
        val b2 = raw[2].toInt() and 0xFF
        val b3 = raw[3].toInt() and 0xFF
        val cand = if (b3 == 1) "$b0.$b1.$b2.254" else "$b0.$b1.$b2.1"
        return if (cand != "$b0.$b1.$b2.$b3") cand else ""
    }

    fun detectGatewayAndSwitchInfo(
        cm: ConnectivityManager?,
        primaryLanIp: String,
        @Suppress("UNUSED_PARAMETER") prefixLength: Int = 24
    ): Pair<String, String> {
        var gw = ""
        try {
            val active = cm?.activeNetwork
            val lp = if (active != null) cm.getLinkProperties(active) else null
            if (lp != null) {
                for (route in lp.routes) {
                    val gwAddr = route.gateway
                    if (route.isDefaultRoute && gwAddr is Inet4Address) {
                        val host = gwAddr.hostAddress.orEmpty()
                        if (isAllowedLanPeerIpv4(host, allowLoopback = false)) {
                            gw = host
                            break
                        }
                    }
                }
            }
        } catch (_: Throwable) {
        }
        if (gw.isEmpty()) {
            try {
                val routeFile = java.io.File("/proc/net/route")
                if (routeFile.isFile && routeFile.canRead()) {
                    gw = parseProcNetRouteDefaultGateway(routeFile.readLines())
                }
            } catch (_: Throwable) {
            }
        }
        if (gw.isEmpty() && primaryLanIp.isNotEmpty()) {
            gw = inferSubnetGatewayIp(primaryLanIp)
        }
        var swMac = ""
        if (gw.isNotEmpty()) {
            try {
                val arpFile = java.io.File("/proc/net/arp")
                if (arpFile.isFile && arpFile.canRead()) {
                    swMac = parseProcNetArpMacForIp(arpFile.readLines(), gw)
                }
            } catch (_: Throwable) {
            }
        }
        return gw to swMac
    }

    /**
     * Chọn địa chỉ IPv4 LAN (4 bytes) phù hợp nhất để phản hồi cho thiết bị truy vấn `peerAddress`.
     * Ưu tiên địa chỉ IPv4 nằm cùng subnet với `peerAddress`; nếu không khớp thì chọn IP LAN ưu tiên đầu tiên.
     */
    fun selectBestIpv4BytesForPeer(peerAddress: InetAddress?): ByteArray? {
        val candidates = collectIpv4Candidates()
        if (candidates.isEmpty()) return null

        val peerBytes = (peerAddress as? Inet4Address)?.address
        if (peerBytes != null && peerBytes.size == 4) {
            val sameSubnet = candidates.firstOrNull { candidate ->
                isSameSubnet(candidate.rawBytes, peerBytes, candidate.prefixLength)
            }
            if (sameSubnet != null) {
                return sameSubnet.rawBytes.copyOf()
            }
        }

        return candidates.first().rawBytes.copyOf()
    }

    /**
     * Chọn địa chỉ IPv4 LAN (4 bytes) đầu tiên thuộc một [NetworkInterface] cụ thể.
     */
    fun getPrimaryIpv4BytesOfInterface(networkInterface: NetworkInterface): ByteArray? {
        return try {
            val candidates = mutableListOf<Inet4Address>()
            val addrs = networkInterface.inetAddresses
            while (addrs.hasMoreElements()) {
                val addr = addrs.nextElement()
                if (addr is Inet4Address && isValidLanIpv4(addr)) {
                    candidates.add(addr)
                }
            }
            val chosen = candidates.firstOrNull { it.isSiteLocalAddress } ?: candidates.firstOrNull()
            chosen?.address?.takeIf { it.size == 4 }?.copyOf()
        } catch (_: Throwable) {
            null
        }
    }

    /**
     * Chuyển chuỗi địa chỉ IPv4 dạng chấm thập phân (ví dụ `"192.168.1.10"`) sang mảng 4 bytes mà không gọi DNS.
     */
    fun ipv4StringToBytes(ip: String): ByteArray? {
        val parts = ip.trim().split('.')
        if (parts.size != 4) return null
        val bytes = ByteArray(4)
        for (i in 0 until 4) {
            val octet = parts[i].toIntOrNull() ?: return null
            if (octet !in 0..255) return null
            bytes[i] = octet.toByte()
        }
        return bytes
    }

    /**
     * Giá trị sắp xếp không dấu 32-bit của địa chỉ IPv4 để bầu chọn máy đại diện `diemdanh.local` tất định.
     */
    fun ipv4SortKey(ip: String): Long {
        val raw = ipv4StringToBytes(ip) ?: return Long.MAX_VALUE
        return ((raw[0].toLong() and 0xFFL) shl 24) or
            ((raw[1].toLong() and 0xFFL) shl 16) or
            ((raw[2].toLong() and 0xFFL) shl 8) or
            (raw[3].toLong() and 0xFFL)
    }

    /**
     * Kiểm tra nghiêm ngặt địa chỉ IPv4 của thiết bị TV Box đích trong mạng LAN nội bộ (chống SSRF):
     * Chỉ chấp nhận dải RFC 1918 (`10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`) hoặc `127.0.0.1` khi bật cờ kiểm thử.
     */
    fun isAllowedLanPeerIpv4(ip: String, allowLoopback: Boolean = false): Boolean {
        val raw = ipv4StringToBytes(ip) ?: return false
        val b0 = raw[0].toInt() and 0xFF
        val b1 = raw[1].toInt() and 0xFF
        val b2 = raw[2].toInt() and 0xFF
        val b3 = raw[3].toInt() and 0xFF

        if (b0 == 0 || b0 >= 224) return false
        if (b0 == 169 && b1 == 254) return false
        if (b0 == 255 && b1 == 255 && b2 == 255 && b3 == 255) return false

        if (b0 == 127) {
            return allowLoopback && b1 == 0 && b2 == 0 && b3 == 1
        }

        // Cho phép cả .0 và .255 của octet cuối để hỗ trợ đầy đủ mạng lớn /23, /22, /16, /8 (>254 thiết bị)
        if (b0 == 192 && b1 == 168 && b2 == 0 && b3 == 0) return false

        val isPrivate10 = b0 == 10
        val isPrivate172 = b0 == 172 && b1 in 16..31
        val isPrivate192 = b0 == 192 && b1 == 168
        return isPrivate10 || isPrivate172 || isPrivate192
    }

    /**
     * Trả về danh sách địa chỉ Broadcast của các subnet LAN đang hoạt động để phát gói UDP tìm kiếm TV Box.
     */
    fun getSubnetBroadcastAddresses(): List<InetAddress> {
        val broadcasts = LinkedHashSet<InetAddress>()
        val interfaces = try {
            NetworkInterface.getNetworkInterfaces()
        } catch (_: Throwable) {
            null
        }

        if (interfaces != null) {
            while (interfaces.hasMoreElements()) {
                val nif = try {
                    interfaces.nextElement()
                } catch (_: Throwable) {
                    continue
                }
                if (!isEligibleLanInterface(nif, requireMulticast = false)) continue
                try {
                    for (ifaceAddr in nif.interfaceAddresses) {
                        val bcast = ifaceAddr?.broadcast
                        if (bcast is Inet4Address) {
                            broadcasts.add(bcast)
                        }
                    }
                } catch (_: Throwable) {
                }
            }
        }

        for (candidate in collectIpv4Candidates()) {
            val raw = candidate.rawBytes
            if (raw.size == 4) {
                val bcastBytes = byteArrayOf(raw[0], raw[1], raw[2], 0xFF.toByte())
                try {
                    broadcasts.add(InetAddress.getByAddress(bcastBytes))
                } catch (_: Throwable) {
                }
            }
        }

        return broadcasts.toList()
    }

    /**
     * Sinh danh sách các IP lân cận `.1`..`.254` trong cùng dải `/24` (trừ chính `localIp`).
     */
    fun enumerateSlash24HostIps(localIp: String): List<String> {
        return enumerateSubnetHostIps(localIp, prefixLength = 24, maxHosts = 254)
    }

    /**
     * Quét dải IP theo đúng mặt nạ mạng thực tế của giao diện LAN (hỗ trợ cả `/24`, `/23`, `/22`, `/20` cho hàng nghìn máy;
     * nếu mặt nạ quá rộng như `/16` hay `/8`, tự khoanh vùng cửa sổ lân cận `maxHostsPerInterface` quanh IP máy hiện tại
     * kết hợp UDP Multicast/Broadcast không giới hạn trên toàn mạng).
     */
    fun enumerateActiveSubnetHostIps(maxHostsPerInterface: Int = 2048): List<String> {
        val result = LinkedHashSet<String>()
        for (candidate in collectIpv4Candidates()) {
            val ips = enumerateSubnetHostIps(
                localIp = candidate.hostAddress,
                prefixLength = candidate.prefixLength,
                maxHosts = maxHostsPerInterface
            )
            result.addAll(ips)
        }
        return result.toList()
    }

    /**
     * Đọc nhanh bảng láng giềng ARP từ nhân Linux (`/proc/net/arp` khi hệ điều hành cho phép)
     * để ưu tiên dò tìm tức thì các thiết bị đang cắm chung Switch Ethernet/Wi-Fi trong < 50ms.
     */
    fun readArpNeighborLanIps(): List<String> {
        val neighbors = LinkedHashSet<String>()
        val selfIps = getLanIpv4Addresses().toSet()
        try {
            val arpFile = java.io.File("/proc/net/arp")
            if (arpFile.isFile && arpFile.canRead()) {
                arpFile.forEachLine { line ->
                    val trimmed = line.trim()
                    if (trimmed.isEmpty() || trimmed.startsWith("IP", ignoreCase = true)) return@forEachLine
                    val parts = trimmed.split(Regex("\\s+"))
                    if (parts.size >= 4) {
                        val ip = parts[0]
                        val mac = parts[3]
                        if (mac != "00:00:00:00:00:00" &&
                            ip !in selfIps &&
                            isAllowedLanPeerIpv4(ip, allowLoopback = false)
                        ) {
                            neighbors.add(ip)
                        }
                    }
                }
            }
        } catch (_: Throwable) {
        }
        return neighbors.toList()
    }

    fun enumerateSubnetHostIps(localIp: String, prefixLength: Int, maxHosts: Int = 2048): List<String> {
        val raw = ipv4StringToBytes(localIp) ?: return emptyList()
        if (!isAllowedLanPeerIpv4(localIp, allowLoopback = false)) return emptyList()

        // Phòng trường hợp driver Ethernet (eth0) trên một số Android TV Box báo mặt nạ lỗi /32 hoặc 0 -> luôn quét tối thiểu /24
        val normalizedPrefix = if (prefixLength <= 0 || prefixLength >= 31) 24 else prefixLength
        val effectivePrefix = normalizedPrefix.coerceIn(20, 30)
        val selfUnsigned = bytesToInt(raw).toLong() and 0xFFFFFFFFL
        val hostBits = 32 - effectivePrefix
        val blockSize = 1L shl hostBits
        val netMask = (0xFFFFFFFFL shl hostBits) and 0xFFFFFFFFL
        val networkAddr = selfUnsigned and netMask
        val broadcastAddr = networkAddr or (blockSize - 1L)

        val firstHost = networkAddr + 1L
        val lastHost = broadcastAddr - 1L
        if (lastHost < firstHost) return emptyList()

        val totalHosts = (lastHost - firstHost + 1L)
        val safeMax = maxHosts.coerceAtLeast(254).toLong()
        val startIpLong: Long
        val endIpLong: Long
        if (totalHosts <= safeMax) {
            startIpLong = firstHost
            endIpLong = lastHost
        } else {
            val half = safeMax / 2L
            var s = (selfUnsigned - half).coerceAtLeast(firstHost)
            var e = (s + safeMax - 1L).coerceAtMost(lastHost)
            s = (e - safeMax + 1L).coerceAtLeast(firstHost)
            startIpLong = s
            endIpLong = e
        }

        val out = ArrayList<String>((endIpLong - startIpLong + 1L).toInt().coerceAtLeast(0))
        var cur = startIpLong
        while (cur <= endIpLong) {
            if (cur != selfUnsigned) {
                val o0 = (cur ushr 24) and 0xFFL
                val o1 = (cur ushr 16) and 0xFFL
                val o2 = (cur ushr 8) and 0xFFL
                val o3 = cur and 0xFFL
                out.add("$o0.$o1.$o2.$o3")
            }
            cur++
        }
        return out
    }

    private fun collectIpv4Candidates(): List<InterfaceIpv4Candidate> {
        val candidates = mutableListOf<InterfaceIpv4Candidate>()
        val interfaces = try {
            NetworkInterface.getNetworkInterfaces()
        } catch (_: Throwable) {
            null
        } ?: return emptyList()

        while (interfaces.hasMoreElements()) {
            val nif = try {
                interfaces.nextElement()
            } catch (_: Throwable) {
                continue
            }
            if (!isEligibleLanInterface(nif, requireMulticast = false)) continue

            val ifaceName = nif.name.orEmpty()
            val prefixByIp = mutableMapOf<String, Int>()
            try {
                for (ifaceAddr in nif.interfaceAddresses) {
                    val addr = ifaceAddr?.address
                    if (addr is Inet4Address) {
                        val host = addr.hostAddress.orEmpty()
                        val prefix = ifaceAddr.networkPrefixLength.toInt()
                        if (host.isNotEmpty() && prefix in 1..32) {
                            prefixByIp[host] = prefix
                        }
                    }
                }
            } catch (_: Throwable) {
            }

            try {
                val addrs = nif.inetAddresses
                while (addrs.hasMoreElements()) {
                    val addr = addrs.nextElement()
                    if (addr is Inet4Address && isValidLanIpv4(addr)) {
                        val host = addr.hostAddress?.trim().orEmpty()
                        val raw = addr.address
                        if (host.isEmpty() || raw == null || raw.size != 4) continue
                        val prefix = prefixByIp[host] ?: defaultPrefixLength(raw)
                        val priority = interfacePriorityRank(ifaceName, addr.isSiteLocalAddress)
                        candidates.add(
                            InterfaceIpv4Candidate(
                                interfaceName = ifaceName,
                                hostAddress = host,
                                rawBytes = raw,
                                prefixLength = prefix,
                                priority = priority
                            )
                        )
                    }
                }
            } catch (_: Throwable) {
                continue
            }
        }

        return candidates.sortedWith(
            compareBy<InterfaceIpv4Candidate> { it.priority }
                .thenBy { it.interfaceName }
                .thenBy { it.hostAddress }
        )
    }

    private fun isEligibleLanInterface(nif: NetworkInterface, requireMulticast: Boolean): Boolean {
        return try {
            if (!nif.isUp || nif.isLoopback || nif.isVirtual) return false
            if (requireMulticast && !nif.supportsMulticast()) return false
            val lowerName = nif.name?.lowercase(Locale.ROOT)?.trim().orEmpty()
            if (lowerName.isEmpty()) return false
            IGNORED_INTERFACE_PREFIXES.none { prefix -> lowerName.startsWith(prefix) }
        } catch (_: Throwable) {
            false
        }
    }

    private fun isValidLanIpv4(addr: Inet4Address): Boolean {
        if (addr.isLoopbackAddress || addr.isLinkLocalAddress || addr.isMulticastAddress || addr.isAnyLocalAddress) {
            return false
        }
        val raw = addr.address ?: return false
        if (raw.size != 4) return false
        val b0 = raw[0].toInt() and 0xFF
        val b1 = raw[1].toInt() and 0xFF
        // Loại trừ 127.x.x.x (loopback) và 169.254.x.x (APIPA link-local)
        if (b0 == 127) return false
        if (b0 == 169 && b1 == 254) return false
        return true
    }

    private fun interfacePriorityRank(rawName: String, isSiteLocal: Boolean): Int {
        val name = rawName.lowercase(Locale.ROOT)
        val isEthernet = name.startsWith("eth") || name.startsWith("en")
        val isWifi = name.startsWith("wlan") || name.startsWith("ap") || name.startsWith("swlan")
        return when {
            isEthernet && isSiteLocal -> 0
            isWifi && isSiteLocal -> 1
            isSiteLocal -> 2
            isEthernet -> 3
            isWifi -> 4
            else -> 5
        }
    }

    private fun defaultPrefixLength(rawBytes: ByteArray): Int {
        val b0 = rawBytes[0].toInt() and 0xFF
        val b1 = rawBytes[1].toInt() and 0xFF
        return when {
            b0 == 10 -> 8
            b0 == 172 && b1 in 16..31 -> 16
            else -> 24
        }
    }

    private fun isSameSubnet(ipA: ByteArray, ipB: ByteArray, prefixLength: Int): Boolean {
        val safePrefix = prefixLength.coerceIn(1, 32)
        val intA = bytesToInt(ipA)
        val intB = bytesToInt(ipB)
        val mask = if (safePrefix == 32) -1 else (-1 shl (32 - safePrefix))
        return (intA and mask) == (intB and mask)
    }

    private fun bytesToInt(bytes: ByteArray): Int {
        return ((bytes[0].toInt() and 0xFF) shl 24) or
            ((bytes[1].toInt() and 0xFF) shl 16) or
            ((bytes[2].toInt() and 0xFF) shl 8) or
            (bytes[3].toInt() and 0xFF)
    }

    /**
     * Đọc địa chỉ MAC phần cứng thực của Android TV Box (ưu tiên cổng mạng dây `eth0`, rồi đến `wlan0`),
     * loại trừ địa chỉ ảo ẩn danh `02:00:00:00:00:00` của Android 6+.
     * Nếu hệ điều hành chặn hoàn toàn MAC phần cứng, sinh mã MAC cục bộ bền vững `02:C5:XX:XX:XX:XX` từ `fallbackId`.
     */
    fun getHardwareMacAddress(fallbackId: String = ""): String {
        val sysPaths = listOf("/sys/class/net/eth0/address", "/sys/class/net/wlan0/address")
        for (path in sysPaths) {
            try {
                val f = java.io.File(path)
                if (f.isFile && f.canRead()) {
                    val mac = normalizeValidHardwareMac(f.readText())
                    if (mac.isNotEmpty()) return mac
                }
            } catch (_: Throwable) {
            }
        }

        try {
            val nifs = NetworkInterface.getNetworkInterfaces()
            if (nifs != null) {
                val candidates = mutableListOf<Pair<Int, String>>()
                while (nifs.hasMoreElements()) {
                    val nif = try { nifs.nextElement() } catch (_: Throwable) { continue }
                    val name = nif.name.orEmpty().lowercase(Locale.ROOT)
                    if (IGNORED_INTERFACE_PREFIXES.any { name.startsWith(it) }) continue
                    val hw = try { nif.hardwareAddress } catch (_: Throwable) { null } ?: continue
                    if (hw.size != 6) continue
                    val formatted = hw.joinToString(":") { "%02X".format(it) }
                    val valid = normalizeValidHardwareMac(formatted)
                    if (valid.isNotEmpty()) {
                        val rank = interfacePriorityRank(name, isSiteLocal = true)
                        candidates.add(rank to valid)
                    }
                }
                val best = candidates.minByOrNull { it.first }?.second
                if (!best.isNullOrEmpty()) return best
            }
        } catch (_: Throwable) {
        }

        val seed = fallbackId.trim().ifEmpty { "cardreader-box" }
        return try {
            val digest = java.security.MessageDigest.getInstance("SHA-256")
                .digest(seed.toByteArray(Charsets.UTF_8))
            "02:C5:%02X:%02X:%02X:%02X".format(
                digest[0].toInt() and 0xFF,
                digest[1].toInt() and 0xFF,
                digest[2].toInt() and 0xFF,
                digest[3].toInt() and 0xFF
            )
        } catch (_: Throwable) {
            "02:C5:00:00:00:01"
        }
    }

    private fun normalizeValidHardwareMac(raw: String): String {
        val clean = raw.trim().uppercase(Locale.ROOT).replace('-', ':')
        if (!clean.matches(Regex("^[0-9A-F]{2}(:[0-9A-F]{2}){5}$"))) return ""
        if (clean == "02:00:00:00:00:00" || clean == "00:00:00:00:00:00" || clean == "FF:FF:FF:FF:FF:FF") {
            return ""
        }
        // Rattle contract: LSB of first octet == 1 indicates multicast/broadcast MAC, never a unicast hardware/switch MAC
        val firstOctet = clean.substring(0, 2).toIntOrNull(16) ?: return ""
        if ((firstOctet and 0x01) != 0) return ""
        return clean
    }
}
