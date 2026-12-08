package com.example.cardreader

import com.example.cardreader.lan.AppConfig
import com.example.cardreader.lan.AppStateHub
import com.example.cardreader.lan.CommandResult
import com.example.cardreader.lan.LanCommandDispatcher
import com.example.cardreader.lan.LanHttpServer
import com.example.cardreader.lan.MdnsPacketCodec
import com.example.cardreader.lan.QrCodeHelper
import org.json.JSONObject
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.ByteArrayOutputStream
import java.io.DataOutputStream
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.atomic.AtomicReference

class LanSystemTest {

    private fun buildDnsQuery(qName: String, qType: Int, qClass: Int = 1, id: Int = 0x1234): ByteArray {
        val baos = ByteArrayOutputStream()
        val dos = DataOutputStream(baos)
        dos.writeShort(id)
        dos.writeShort(0x0000) // Standard query (QR = 0)
        dos.writeShort(1) // QDCOUNT = 1
        dos.writeShort(0)
        dos.writeShort(0)
        dos.writeShort(0)
        for (label in qName.trimEnd('.').split('.')) {
            val bytes = label.toByteArray(Charsets.UTF_8)
            dos.writeByte(bytes.size)
            dos.write(bytes)
        }
        dos.writeByte(0)
        dos.writeShort(qType)
        dos.writeShort(qClass)
        dos.flush()
        return baos.toByteArray()
    }

    private fun containsSubArray(haystack: ByteArray, needle: ByteArray): Boolean {
        if (needle.isEmpty() || haystack.size < needle.size) return false
        outer@ for (i in 0..(haystack.size - needle.size)) {
            for (j in needle.indices) {
                if (haystack[i + j] != needle[j]) continue@outer
            }
            return true
        }
        return false
    }

    @Test
    fun mdnsCodec_resolvesDiemdanhLocalARecord() {
        val ipBytes = byteArrayOf(192.toByte(), 168.toByte(), 1.toByte(), 88.toByte())
        val query = buildDnsQuery("diemdanh.local", qType = 1) // TYPE_A

        val response = MdnsPacketCodec.buildResponseIfMatching(
            queryBytes = query,
            queryLength = query.size,
            hostLabel = "diemdanh",
            httpPort = 8686,
            ipv4Address = ipBytes
        )

        assertNotNull("mDNS phải trả lời truy vấn A cho diemdanh.local", response)
        val resp = response!!
        // Kiểm tra cờ QR=1, AA=1 (0x8400)
        assertEquals(0x84.toByte(), resp[2])
        assertEquals(0x00.toByte(), resp[3])
        // Kiểm tra ANCOUNT >= 1
        val anCount = ((resp[6].toInt() and 0xFF) shl 8) or (resp[7].toInt() and 0xFF)
        assertTrue("ANCOUNT phải >= 1", anCount >= 1)
        // Kiểm tra 4 byte địa chỉ IPv4 nằm trong gói phản hồi
        assertTrue("Gói phản hồi phải chứa IP 192.168.1.88", containsSubArray(resp, ipBytes))
    }

    @Test
    fun mdnsCodec_handlesAaaaQueryWithNsecAndIpv4Additional() {
        val ipBytes = byteArrayOf(10.toByte(), 0.toByte(), 0.toByte(), 25.toByte())
        val query = buildDnsQuery("DIEMDANH.LOCAL", qType = 28) // TYPE_AAAA (case-insensitive)

        val response = MdnsPacketCodec.buildResponseIfMatching(
            queryBytes = query,
            queryLength = query.size,
            hostLabel = "diemdanh",
            httpPort = 8686,
            ipv4Address = ipBytes
        )

        assertNotNull("Truy vấn AAAA cho diemdanh.local phải trả về NSEC + A fast-fallback", response)
        assertTrue(containsSubArray(response!!, ipBytes))
    }

    @Test
    fun mdnsCodec_resolvesHttpDnsSdServiceWithPort8686() {
        val ipBytes = byteArrayOf(192.toByte(), 168.toByte(), 100.toByte(), 15.toByte())
        val query = buildDnsQuery("_http._tcp.local", qType = 12) // TYPE_PTR

        val response = MdnsPacketCodec.buildResponseIfMatching(
            queryBytes = query,
            queryLength = query.size,
            hostLabel = "diemdanh",
            httpPort = 8686,
            ipv4Address = ipBytes
        )

        assertNotNull("Truy vấn PTR _http._tcp.local phải được phản hồi", response)
        val portBytes = byteArrayOf(((8686 shr 8) and 0xFF).toByte(), (8686 and 0xFF).toByte())
        assertTrue("Phản hồi DNS-SD phải chứa cổng 8686", containsSubArray(response!!, portBytes))
        assertTrue("Phản hồi DNS-SD phải đính kèm IP LAN", containsSubArray(response, ipBytes))
    }

    @Test
    fun mdnsCodec_ignoresUnrelatedDomainsAndCompressionLoops() {
        val ipBytes = byteArrayOf(192.toByte(), 168.toByte(), 1.toByte(), 88.toByte())
        val otherQuery = buildDnsQuery("appletv.local", qType = 1)
        assertNull(
            MdnsPacketCodec.buildResponseIfMatching(
                queryBytes = otherQuery,
                ipv4Address = ipBytes
            )
        )

        // Gói độc hại tự trỏ con trỏ nén vòng lặp tại offset 12 (0xC0 0x0C)
        val cyclicPacket = byteArrayOf(
            0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
            0xC0.toByte(), 0x0C, 0x00, 0x01, 0x00, 0x01
        )
        assertNull("Con trỏ nén tự lặp phải bị chặn an toàn", MdnsPacketCodec.parseQuery(cyclicPacket))
    }

    @Test
    fun lanHttpServer_servesPortalStatusConfigPinAndCardScan() {
        val stateConfig = AtomicReference(
            AppConfig(
                username = "truong_thpt_a",
                password = "SuperSecret#Password123",
                targetUrl = "https://dontrahs.com",
                countdownSeconds = 30,
                deviceName = "TV Box Cổng 1",
                adminPin = ""
            )
        )
        val lastAction = AtomicReference("")
        val lastCard = AtomicReference("")

        val dispatcher = object : LanCommandDispatcher {
            override fun onConfigUpdated(newConfig: AppConfig, connectNow: Boolean): CommandResult {
                stateConfig.set(newConfig)
                return CommandResult(ok = true, message = "Saved(connectNow=$connectNow)")
            }

            override fun onActionRequested(action: String, payload: JSONObject): CommandResult {
                lastAction.set("$action:${payload.optString("route", "")}")
                return CommandResult(ok = true, message = "ActionExecuted")
            }

            override fun onCardScanRequested(cardCode: String, submit: Boolean): CommandResult {
                lastCard.set("$cardCode:$submit")
                return CommandResult(ok = true, message = "CardScanned")
            }
        }

        val server = LanHttpServer(
            port = 0,
            configProvider = stateConfig::get,
            dispatcher = dispatcher,
            assetLoader = { path ->
                when (path) {
                    "index.html" -> "<!doctype html><title>LAN Portal</title>".toByteArray()
                    "styles.css" -> "body{background:#121824}".toByteArray()
                    "app.js" -> "console.log('ready')".toByteArray()
                    else -> null
                }
            }
        )

        assertTrue("Máy chủ HTTP phải khởi động thành công", server.start())
        try {
            val baseUrl = "http://127.0.0.1:${server.boundPort}"

            // 1. Kiểm tra GET /
            val htmlConn = (URL("$baseUrl/").openConnection() as HttpURLConnection).apply {
                requestMethod = "GET"
            }
            assertEquals(200, htmlConn.responseCode)
            val htmlText = htmlConn.inputStream.bufferedReader().readText()
            assertTrue(htmlText.contains("LAN Portal"))

            // 2. Kiểm tra GET /api/status không lộ mật khẩu
            val statusConn = (URL("$baseUrl/api/status").openConnection() as HttpURLConnection).apply {
                requestMethod = "GET"
            }
            assertEquals(200, statusConn.responseCode)
            val statusBody = statusConn.inputStream.bufferedReader().readText()
            assertFalse("Không được rò rỉ mật khẩu trong /api/status", statusBody.contains("SuperSecret#Password123"))
            val statusJson = JSONObject(statusBody)
            assertTrue(statusJson.getBoolean("ok"))
            assertEquals("truong_thpt_a", statusJson.getJSONObject("config").getString("username"))
            assertTrue(statusJson.getJSONObject("config").getBoolean("hasPassword"))

            // 3. Kiểm tra POST /api/config giữ nguyên mật khẩu cũ khi password rỗng và đặt PIN mới
            val updateConn = (URL("$baseUrl/api/config").openConnection() as HttpURLConnection).apply {
                requestMethod = "POST"
                doOutput = true
                setRequestProperty("Content-Type", "application/json; charset=utf-8")
            }
            val updatePayload = JSONObject().apply {
                put("username", "truong_thpt_b")
                put("password", "")
                put("keepExistingPassword", true)
                put("autoRouteAfterLogin", "/check-in-out")
                put("newPin", "8899")
                put("connectNow", true)
            }
            updateConn.outputStream.use { it.write(updatePayload.toString().toByteArray()) }
            assertEquals(200, updateConn.responseCode)
            assertEquals("truong_thpt_b", stateConfig.get().username)
            assertEquals("SuperSecret#Password123", stateConfig.get().password)
            assertEquals("/check-in-out", stateConfig.get().autoRouteAfterLogin)
            assertEquals("8899", stateConfig.get().adminPin)

            // 4. Khi đã có PIN (8899), gọi POST không gửi PIN phải bị chặn 401
            val unauthConn = (URL("$baseUrl/api/action").openConnection() as HttpURLConnection).apply {
                requestMethod = "POST"
                doOutput = true
                setRequestProperty("Content-Type", "application/json")
            }
            unauthConn.outputStream.use {
                it.write("""{"action":"navigate","payload":{"route":"/check-in-out"}}""".toByteArray())
            }
            assertEquals(401, unauthConn.responseCode)

            // 5. Gửi đúng X-Admin-Pin -> thành công 200
            val authActionConn = (URL("$baseUrl/api/action").openConnection() as HttpURLConnection).apply {
                requestMethod = "POST"
                doOutput = true
                setRequestProperty("Content-Type", "application/json")
                setRequestProperty("X-Admin-Pin", "8899")
            }
            authActionConn.outputStream.use {
                it.write("""{"action":"navigate","payload":{"route":"/check-in-out"}}""".toByteArray())
            }
            assertEquals(200, authActionConn.responseCode)
            assertEquals("navigate:/check-in-out", lastAction.get())

            // 6. Kiểm tra POST /api/card-scan kèm PIN
            val scanConn = (URL("$baseUrl/api/card-scan").openConnection() as HttpURLConnection).apply {
                requestMethod = "POST"
                doOutput = true
                setRequestProperty("Content-Type", "application/json")
                setRequestProperty("X-Admin-Pin", "8899")
            }
            scanConn.outputStream.use {
                it.write("""{"cardCode":"0011223344","submit":true}""".toByteArray())
            }
            assertEquals(200, scanConn.responseCode)
            assertEquals("0011223344:true", lastCard.get())
        } finally {
            server.stop()
        }
    }

    @Test
    fun webAutomationScripts_escapesSpecialCharactersSafely() {
        val trickyUser = """admin"user'\$`"""
        val trickyPass = "p\"a\\ss\nword\$1"
        val script = WebAutomationScripts.buildAutoLoginScript(
            username = trickyUser,
            password = trickyPass,
            autoRouteAfterLogin = "/check-in-out"
        )
        assertTrue(script.contains(JSONObject.quote(trickyUser)))
        assertTrue(script.contains(JSONObject.quote(trickyPass)))
        assertFalse("Không được để lọt xuống dòng thô trong hằng chuỗi JS", script.contains("p\"a\\ss\nword"))
    }

    @Test
    fun qrCodeHelper_encodesLanUrlMatrix() {
        val matrix = QrCodeHelper.encodeQrMatrix("http://diemdanh.local:8686", 240)
        assertNotNull("Ma trận QR phải được tạo thành công", matrix)
        assertTrue(matrix!!.width >= 21)
        assertEquals(matrix.width, matrix.height)
        assertArrayEquals(
            byteArrayOf(192.toByte(), 168.toByte(), 1.toByte(), 1.toByte()),
            com.example.cardreader.lan.NetworkUtils.ipv4StringToBytes("192.168.1.1")
        )
        AppStateHub.log("INFO", "Unit test log check")
        assertTrue(AppStateHub.getLogs().isNotEmpty())
    }

    @Test
    fun lanHttpServer_servesRealBundledPortalAssets() {
        val portalDir = java.io.File("src/main/assets/lan_portal")
        assertTrue("Thư mục assets/lan_portal phải tồn tại", portalDir.isDirectory)

        val checkedRepoRef = AtomicReference("")
        val installCalledRef = AtomicReference("")

        val server = LanHttpServer(
            port = 0,
            configProvider = { AppConfig(username = "test_box", password = "pw") },
            dispatcher = object : LanCommandDispatcher {
                override fun onConfigUpdated(newConfig: AppConfig, connectNow: Boolean) = CommandResult(true, "ok")
                override fun onActionRequested(action: String, payload: JSONObject) = CommandResult(true, "ok")
                override fun onCardScanRequested(cardCode: String, submit: Boolean) = CommandResult(true, "ok")
                override fun onUpdateCheckRequested(repoOverride: String): CommandResult {
                    checkedRepoRef.set(repoOverride)
                    return CommandResult(true, "checking")
                }
                override fun onUpdateInstallRequested(forceInstall: Boolean, directApkUrl: String): CommandResult {
                    installCalledRef.set("$forceInstall:$directApkUrl")
                    return CommandResult(true, "installing")
                }
            },
            assetLoader = { rel ->
                val f = java.io.File(portalDir, rel)
                if (f.isFile) f.readBytes() else null
            }
        )
        assertTrue(server.start())
        try {
            val base = "http://127.0.0.1:${server.boundPort}"
            for (asset in listOf("/", "/styles.css", "/app.js")) {
                val conn = (URL("$base$asset").openConnection() as HttpURLConnection).apply { requestMethod = "GET" }
                assertEquals("GET $asset phải trả 200", 200, conn.responseCode)
                val bytes = conn.inputStream.readBytes()
                assertTrue("Nội dung $asset không được rỗng", bytes.size > 1000)
            }

            // Kiểm tra POST /api/update/check
            val checkConn = (URL("$base/api/update/check").openConnection() as HttpURLConnection).apply {
                requestMethod = "POST"
                doOutput = true
                setRequestProperty("Content-Type", "application/json")
            }
            checkConn.outputStream.use {
                it.write("""{"githubRepo":"school-org/CardReader"}""".toByteArray())
            }
            assertEquals(200, checkConn.responseCode)
            assertEquals("school-org/CardReader", checkedRepoRef.get())

            // Kiểm tra POST /api/update/install
            val installConn = (URL("$base/api/update/install").openConnection() as HttpURLConnection).apply {
                requestMethod = "POST"
                doOutput = true
                setRequestProperty("Content-Type", "application/json")
            }
            installConn.outputStream.use {
                it.write("""{"forceInstall":true,"apkUrl":"https://github.com/school-org/CardReader/releases/download/v2.1.0/app.apk"}""".toByteArray())
            }
            assertEquals(200, installConn.responseCode)
            assertEquals("true:https://github.com/school-org/CardReader/releases/download/v2.1.0/app.apk", installCalledRef.get())
        } finally {
            server.stop()
        }
    }

    @Test
    fun githubReleaseParser_parsesRepoUrlsVersionsAndAssetsAccurately() {
        val slugSpec = com.example.cardreader.lan.GithubReleaseParser.resolveTargetSpec("nguyenvana/CardReader")
        assertTrue(slugSpec is com.example.cardreader.lan.GithubTargetSpec.RepoReleaseApi)
        assertEquals(
            "https://api.github.com/repos/nguyenvana/CardReader/releases/latest",
            (slugSpec as com.example.cardreader.lan.GithubTargetSpec.RepoReleaseApi).apiUrl
        )

        val urlSpec = com.example.cardreader.lan.GithubReleaseParser.resolveTargetSpec("https://github.com/nguyenvana/CardReader/releases")
        assertTrue(urlSpec is com.example.cardreader.lan.GithubTargetSpec.RepoReleaseApi)
        assertEquals("nguyenvana/CardReader", (urlSpec as com.example.cardreader.lan.GithubTargetSpec.RepoReleaseApi).repoSlug)

        val apkSpec = com.example.cardreader.lan.GithubReleaseParser.resolveTargetSpec(
            "https://github.com/nguyenvana/CardReader/releases/latest/download/CardReader.apk"
        )
        assertTrue(apkSpec is com.example.cardreader.lan.GithubTargetSpec.DirectApkUrl)

        val sampleReleaseJson = """
            {
              "tag_name": "v2.1.0",
              "name": "CardReader v2.1.0 LAN & GitHub OTA",
              "body": "- Sửa lỗi và thêm cập nhật tự động",
              "published_at": "2026-11-25T08:00:00Z",
              "assets": [
                {
                  "name": "checksums.txt",
                  "size": 128,
                  "browser_download_url": "https://github.com/nguyenvana/CardReader/releases/download/v2.1.0/checksums.txt",
                  "url": "https://api.github.com/repos/nguyenvana/CardReader/releases/assets/1"
                },
                {
                  "name": "CardReader-v2.1.0.apk",
                  "size": 2150400,
                  "content_type": "application/vnd.android.package-archive",
                  "browser_download_url": "https://github.com/nguyenvana/CardReader/releases/download/v2.1.0/CardReader-v2.1.0.apk",
                  "url": "https://api.github.com/repos/nguyenvana/CardReader/releases/assets/2"
                }
              ]
            }
        """.trimIndent()

        val parsedNewer = com.example.cardreader.lan.GithubReleaseParser.parseReleaseJson(sampleReleaseJson, "2.0.0")
        assertTrue("v2.1.0 phải mới hơn 2.0.0", parsedNewer.isNewer)
        assertEquals("CardReader-v2.1.0.apk", parsedNewer.apkFileName)
        assertEquals(2150400L, parsedNewer.apkSizeBytes)

        val parsedSame = com.example.cardreader.lan.GithubReleaseParser.parseReleaseJson(sampleReleaseJson, "2.1.0")
        assertFalse("Cùng phiên bản 2.1.0 thì isNewer phải là false", parsedSame.isNewer)

        assertTrue(
            com.example.cardreader.lan.GithubReleaseParser.hasZipApkMagicBytes(
                byteArrayOf(0x50, 0x4B, 0x03, 0x04, 0x14)
            )
        )
        assertFalse(
            com.example.cardreader.lan.GithubReleaseParser.hasZipApkMagicBytes(
                "<html>Not Found</html>".toByteArray()
            )
        )
    }

    @Test
    fun multiBoxMdnsAndLeaderElection_preventsDiemdanhLocalCollision() {
        AppStateHub.clearRemotePeersForTest()
        AppStateHub.deviceId = "b202"
        AppStateHub.httpPort = 8686
        AppStateHub.updateNetwork {
            it.copy(
                lanConnected = true,
                internetConnected = true,
                transport = "WIFI",
                lanIps = listOf("192.168.1.35")
            )
        }

        val boxBConfig = AppConfig(
            deviceId = "b202",
            deviceName = "TV Box Cổng Phụ",
            mdnsAlias = "cong-phu"
        )

        // Khi chỉ có 1 máy (Box B), Box B tự giữ vai trò Coordinator cho diemdanh.local
        val singleSnapshot = AppStateHub.getPeersSnapshot(boxBConfig)
        assertEquals(1, singleSnapshot.size)
        assertTrue("Khi chỉ có 1 máy trong LAN, máy đó phải giữ diemdanh.local", AppStateHub.isSharedHostnameCoordinator)

        // Khi Box A (cắm dây ETHERNET, IP 192.168.1.20) xuất hiện trong LAN -> Box A thắng Coordinator, Box B nhường diemdanh.local
        AppStateHub.upsertPeer(
            com.example.cardreader.lan.PeerDeviceInfo(
                deviceId = "a101",
                deviceName = "TV Box Cổng Chính",
                ip = "192.168.1.20",
                port = 8686,
                uniqueHostname = "diemdanh-cong-chinh.local",
                transport = "ETHERNET",
                online = true
            )
        )

        val dualSnapshot = AppStateHub.getPeersSnapshot(boxBConfig)
        assertEquals(2, dualSnapshot.size)
        assertFalse("Box B phải nhường tên miền chung diemdanh.local cho Box A (Ethernet)", AppStateHub.isSharedHostnameCoordinator)
        assertTrue(dualSnapshot.first { it.deviceId == "a101" }.isCoordinator)
        assertFalse(dualSnapshot.first { it.deviceId == "b202" }.isCoordinator)

        val boxBLabels = com.example.cardreader.lan.LanHostIdentity.buildResponderHostLabels(
            deviceName = boxBConfig.deviceName,
            deviceId = boxBConfig.deviceId,
            mdnsAlias = boxBConfig.mdnsAlias,
            claimSharedHost = AppStateHub.isSharedHostnameCoordinator
        )
        assertFalse("Tập nhãn của Box B không được chứa diemdanh", boxBLabels.contains("diemdanh"))
        assertTrue("Tập nhãn của Box B phải chứa diemdanh-cong-phu", boxBLabels.contains("diemdanh-cong-phu"))

        val boxBIp = byteArrayOf(192.toByte(), 168.toByte(), 1.toByte(), 35.toByte())
        val sharedQuery = buildDnsQuery("diemdanh.local", qType = 1)
        val uniqueQuery = buildDnsQuery("diemdanh-cong-phu.local", qType = 1)

        assertNull(
            "Box B không được trả lời bản ghi A cho diemdanh.local khi đã nhường quyền",
            MdnsPacketCodec.buildResponseIfMatching(
                queryBytes = sharedQuery,
                hostLabel = boxBConfig.uniqueHostLabel,
                httpPort = 8686,
                ipv4Address = boxBIp,
                additionalHostLabels = boxBLabels,
                deviceId = boxBConfig.deviceId
            )
        )
        assertNotNull(
            "Box B vẫn phải trả lời tức thì cho tên miền riêng diemdanh-cong-phu.local",
            MdnsPacketCodec.buildResponseIfMatching(
                queryBytes = uniqueQuery,
                hostLabel = boxBConfig.uniqueHostLabel,
                httpPort = 8686,
                ipv4Address = boxBIp,
                additionalHostLabels = boxBLabels,
                deviceId = boxBConfig.deviceId
            )
        )
        AppStateHub.clearRemotePeersForTest()
    }

    @Test
    fun multiBoxHubProxyAndBatch_controlsMultipleTvBoxesFromSingleLocalhost() {
        AppStateHub.clearRemotePeersForTest()

        val box1Action = AtomicReference("")
        val box2Action = AtomicReference("")
        val box3Action = AtomicReference("")

        val box1Config = AtomicReference(
            AppConfig(deviceId = "box101", deviceName = "TV Box Cổng 1", username = "u1", password = "p1")
        )
        val box2Config = AtomicReference(
            AppConfig(deviceId = "box202", deviceName = "TV Box Cổng 2", username = "u2", password = "SecretBox2Password!", adminPin = "5678")
        )
        val box3Config = AtomicReference(
            AppConfig(deviceId = "box303", deviceName = "TV Box Hành Lang", username = "u3", password = "p3")
        )

        fun makeDispatcher(targetRef: AtomicReference<String>, cfgRef: AtomicReference<AppConfig>) =
            object : LanCommandDispatcher {
                override fun onConfigUpdated(newConfig: AppConfig, connectNow: Boolean): CommandResult {
                    cfgRef.set(newConfig)
                    return CommandResult(true, "ConfigSaved:${newConfig.deviceName}")
                }

                override fun onActionRequested(action: String, payload: JSONObject): CommandResult {
                    val route = payload.optString("route", "")
                    targetRef.set("$action:$route")
                    return CommandResult(true, "Executed:$action:$route")
                }

                override fun onCardScanRequested(cardCode: String, submit: Boolean): CommandResult {
                    targetRef.set("scan:$cardCode")
                    return CommandResult(true, "Scanned:$cardCode")
                }
            }

        val knownPeersForHub = java.util.concurrent.CopyOnWriteArrayList<com.example.cardreader.lan.PeerDeviceInfo>()
        val peerController = object : com.example.cardreader.lan.LanPeerController {
            override fun listPeers(currentConfig: AppConfig): List<com.example.cardreader.lan.PeerDeviceInfo> {
                val selfPeer = com.example.cardreader.lan.PeerDeviceInfo(
                    deviceId = currentConfig.deviceId,
                    deviceName = currentConfig.deviceName,
                    ip = "127.0.0.1",
                    port = AppStateHub.httpPort,
                    uniqueHostname = currentConfig.uniqueFqdn,
                    isSelf = true,
                    isCoordinator = true,
                    online = true
                )
                return listOf(selfPeer) + knownPeersForHub
            }
        }

        val server2 = LanHttpServer(
            port = 0,
            configProvider = box2Config::get,
            dispatcher = makeDispatcher(box2Action, box2Config),
            assetLoader = { null },
            allowLoopbackPeersForTest = true
        )
        val server3 = LanHttpServer(
            port = 0,
            configProvider = box3Config::get,
            dispatcher = makeDispatcher(box3Action, box3Config),
            assetLoader = { null },
            allowLoopbackPeersForTest = true
        )
        val hubServer1 = LanHttpServer(
            port = 0,
            configProvider = box1Config::get,
            dispatcher = makeDispatcher(box1Action, box1Config),
            assetLoader = { "ok".toByteArray() },
            peerController = peerController,
            allowLoopbackPeersForTest = true
        )

        assertTrue(server2.start())
        assertTrue(server3.start())
        assertTrue(hubServer1.start())

        try {
            val peer2 = com.example.cardreader.lan.LanPeerProxy.probePeerIdentity(
                ip = "127.0.0.1",
                port = server2.boundPort,
                timeoutMs = 1500,
                allowLoopback = true
            )
            val peer3 = com.example.cardreader.lan.LanPeerProxy.probePeerIdentity(
                ip = "127.0.0.1",
                port = server3.boundPort,
                timeoutMs = 1500,
                allowLoopback = true
            )
            assertNotNull("Hub phải dò tìm được thông tin định danh của TV Box 2", peer2)
            assertNotNull("Hub phải dò tìm được thông tin định danh của TV Box 3", peer3)
            knownPeersForHub.add(peer2!!)
            knownPeersForHub.add(peer3!!)

            val hubBase = "http://127.0.0.1:${hubServer1.boundPort}"

            // 1. GET /api/peers trên 1 localhost duy nhất nhận diện đủ cả 3 máy TV Box
            val peersConn = (URL("$hubBase/api/peers").openConnection() as HttpURLConnection).apply {
                requestMethod = "GET"
            }
            assertEquals(200, peersConn.responseCode)
            val peersJson = JSONObject(peersConn.inputStream.bufferedReader().readText())
            assertEquals(3, peersJson.getInt("totalCount"))

            // 2. Proxy GET /api/status sang TV Box 2 qua X-Target-Peer mà không rò rỉ mật khẩu của Box 2
            val proxyStatusConn = (URL("$hubBase/api/status").openConnection() as HttpURLConnection).apply {
                requestMethod = "GET"
                setRequestProperty("X-Target-Peer", "127.0.0.1:${server2.boundPort}")
            }
            assertEquals(200, proxyStatusConn.responseCode)
            val proxyStatusText = proxyStatusConn.inputStream.bufferedReader().readText()
            assertFalse(proxyStatusText.contains("SecretBox2Password!"))
            assertEquals("TV Box Cổng 2", JSONObject(proxyStatusText).getJSONObject("app").getString("deviceName"))

            // 3. Gửi lệnh chọn giao diện web tới TV Box 2 (đang có PIN 5678): thiếu PIN -> 401, đúng PIN -> 200
            val unauthProxyAction = (URL("$hubBase/api/action").openConnection() as HttpURLConnection).apply {
                requestMethod = "POST"
                doOutput = true
                setRequestProperty("Content-Type", "application/json")
                setRequestProperty("X-Target-Peer", "box202")
            }
            unauthProxyAction.outputStream.use {
                it.write("""{"action":"select_web_interface","payload":{"route":"/tin-hieu-toan-truong"}}""".toByteArray())
            }
            assertEquals("Máy 2 có PIN phải trả 401 qua Proxy", 401, unauthProxyAction.responseCode)

            val authProxyAction = (URL("$hubBase/api/action").openConnection() as HttpURLConnection).apply {
                requestMethod = "POST"
                doOutput = true
                setRequestProperty("Content-Type", "application/json")
                setRequestProperty("X-Target-Peer", "box202")
                setRequestProperty("X-Admin-Pin", "5678")
            }
            authProxyAction.outputStream.use {
                it.write("""{"action":"select_web_interface","payload":{"route":"/tin-hieu-toan-truong"}}""".toByteArray())
            }
            assertEquals(200, authProxyAction.responseCode)
            assertEquals("select_web_interface:/tin-hieu-toan-truong", box2Action.get())
            assertEquals("Lệnh gửi cho Box 2 không được ảnh hưởng sang Box 1", "", box1Action.get())

            // 4. Lệnh đồng loạt (/api/peers/batch) chuyển giao diện web cho cả 3 máy TV Box cùng lúc
            val batchConn = (URL("$hubBase/api/peers/batch").openConnection() as HttpURLConnection).apply {
                requestMethod = "POST"
                doOutput = true
                setRequestProperty("Content-Type", "application/json")
            }
            val batchPayload = JSONObject().apply {
                put("targets", org.json.JSONArray(listOf("self", "box202", "box303")))
                put("endpoint", "/api/action")
                put(
                    "payload",
                    JSONObject().apply {
                        put("action", "select_web_interface")
                        put("payload", JSONObject().put("route", "/check-in-out"))
                    }
                )
                put("pins", JSONObject().put("box202", "5678"))
            }
            batchConn.outputStream.use { it.write(batchPayload.toString().toByteArray()) }
            assertEquals(200, batchConn.responseCode)
            val batchResult = JSONObject(batchConn.inputStream.bufferedReader().readText())
            assertEquals(3, batchResult.getInt("successCount"))
            assertEquals("select_web_interface:/check-in-out", box1Action.get())
            assertEquals("select_web_interface:/check-in-out", box2Action.get())
            assertEquals("select_web_interface:/check-in-out", box3Action.get())

            // 5. Chống SSRF (IP WAN / Metadata) và chống vòng lặp X-Proxied-Hop
            val ssrfConn = (URL("$hubBase/api/status").openConnection() as HttpURLConnection).apply {
                requestMethod = "GET"
                setRequestProperty("X-Target-Peer", "8.8.8.8:8686")
            }
            assertEquals(400, ssrfConn.responseCode)

            val metadataConn = (URL("$hubBase/api/status").openConnection() as HttpURLConnection).apply {
                requestMethod = "GET"
                setRequestProperty("X-Target-Peer", "169.254.169.254:80")
            }
            assertEquals(400, metadataConn.responseCode)

            val loopConn = (URL("$hubBase/api/status").openConnection() as HttpURLConnection).apply {
                requestMethod = "GET"
                setRequestProperty("X-Target-Peer", "box202")
                setRequestProperty("X-Proxied-Hop", "1")
            }
            assertEquals(400, loopConn.responseCode)
        } finally {
            hubServer1.stop()
            server2.stop()
            server3.stop()
            AppStateHub.clearRemotePeersForTest()
        }
    }

    @Test
    fun unlimitedFleetScale_supportsHundredsOfTvBoxesAndLargeSubnets() {
        AppStateHub.clearRemotePeersForTest()
        AppStateHub.deviceId = "hub001"
        AppStateHub.httpPort = 8686
        AppStateHub.updateNetwork {
            it.copy(lanConnected = true, internetConnected = true, transport = "ETHERNET", lanIps = listOf("10.0.0.1"))
        }

        // Hỗ trợ các IP kết thúc bằng .0 hoặc .255 hợp lệ trên mạng lớn /22, /16, /8 (>254 thiết bị)
        assertTrue(com.example.cardreader.lan.NetworkUtils.isAllowedLanPeerIpv4("10.0.1.0"))
        assertTrue(com.example.cardreader.lan.NetworkUtils.isAllowedLanPeerIpv4("10.0.1.255"))
        assertTrue(com.example.cardreader.lan.NetworkUtils.isAllowedLanPeerIpv4("192.168.1.0"))
        val slash22Hosts = com.example.cardreader.lan.NetworkUtils.enumerateSubnetHostIps("192.168.1.50", prefixLength = 22)
        assertEquals("Mạng /22 phải sinh đầy đủ 1021 IP lân cận (trừ chính máy đang quét)", 1021, slash22Hosts.size)

        // Đăng ký 150 máy TV Box vào AppStateHub (vượt xa ngưỡng 64 cũ) -> không máy nào bị rơi
        for (i in 1..150) {
            val b2 = (i / 250) + 1
            val b3 = (i % 250) + 1
            AppStateHub.upsertPeer(
                com.example.cardreader.lan.PeerDeviceInfo(
                    deviceId = "box_${i.toString().padStart(4, '0')}",
                    deviceName = "TV Box Phòng $i",
                    ip = "10.0.$b2.$b3",
                    port = 8686,
                    online = true
                )
            )
        }

        val hubCfg = AppConfig(deviceId = "hub001", deviceName = "TV Box Trung Tâm")
        val snapshot = AppStateHub.getPeersSnapshot(hubCfg)
        assertEquals("Phải quản lý đầy đủ 151 TV Box (1 Hub + 150 máy thành viên) không giới hạn", 151, snapshot.size)

        // Kiểm tra Batch thực thi trên >100 thiết bị không bị cắt ở 64 máy
        val executedCounter = java.util.concurrent.atomic.AtomicInteger(0)
        val workerServer = LanHttpServer(
            port = 0,
            configProvider = { AppConfig(deviceId = "worker", deviceName = "Worker Box") },
            dispatcher = object : LanCommandDispatcher {
                override fun onConfigUpdated(newConfig: AppConfig, connectNow: Boolean) = CommandResult(true, "ok")
                override fun onActionRequested(action: String, payload: JSONObject): CommandResult {
                    executedCounter.incrementAndGet()
                    return CommandResult(true, "ok")
                }
                override fun onCardScanRequested(cardCode: String, submit: Boolean) = CommandResult(true, "ok")
            },
            assetLoader = { null },
            allowLoopbackPeersForTest = true
        )
        assertTrue(workerServer.start())

        val virtualHundredPeers = (1..100).map { idx ->
            com.example.cardreader.lan.PeerDeviceInfo(
                deviceId = "vbox_$idx",
                deviceName = "Virtual Box $idx",
                ip = "127.0.0.1",
                port = workerServer.boundPort,
                online = true
            )
        }

        val hubServer = LanHttpServer(
            port = 0,
            configProvider = { hubCfg },
            dispatcher = object : LanCommandDispatcher {
                override fun onConfigUpdated(newConfig: AppConfig, connectNow: Boolean) = CommandResult(true, "ok")
                override fun onActionRequested(action: String, payload: JSONObject) = CommandResult(true, "ok")
                override fun onCardScanRequested(cardCode: String, submit: Boolean) = CommandResult(true, "ok")
            },
            assetLoader = { null },
            peerController = object : com.example.cardreader.lan.LanPeerController {
                override fun listPeers(currentConfig: AppConfig) =
                    listOf(AppStateHub.buildSelfPeerInfo(currentConfig)) + virtualHundredPeers
            },
            allowLoopbackPeersForTest = true
        )
        assertTrue(hubServer.start())

        try {
            val batchConn = (URL("http://127.0.0.1:${hubServer.boundPort}/api/peers/batch").openConnection() as HttpURLConnection).apply {
                requestMethod = "POST"
                doOutput = true
                setRequestProperty("Content-Type", "application/json")
            }
            val allTargets = org.json.JSONArray(virtualHundredPeers.map { it.deviceId })
            val reqJson = JSONObject().apply {
                put("targets", allTargets)
                put("endpoint", "/api/action")
                put("payload", JSONObject().put("action", "reload"))
            }
            batchConn.outputStream.use { it.write(reqJson.toString().toByteArray()) }
            assertEquals(200, batchConn.responseCode)
            val respJson = JSONObject(batchConn.inputStream.bufferedReader().readText())
            assertEquals("Batch phải thực thi đủ 100/100 TV Box không bị giới hạn 64 máy", 100, respJson.getInt("successCount"))
            assertEquals(100, executedCounter.get())
        } finally {
            hubServer.stop()
            workerServer.stop()
            AppStateHub.clearRemotePeersForTest()
        }
    }

    @Test
    fun legacyV107DeviceCoexistenceAndOptionalOta_worksWithoutForcingUpdate() {
        AppStateHub.clearRemotePeersForTest()

        val legacyNavigatedRoute = AtomicReference("")
        val legacyCommandAction = AtomicReference("")
        val legacyScannedCard = AtomicReference("")
        val legacyConfigBody = AtomicReference("")

        // 1. Giả lập máy TV Box cũ đã cài bản v1.0.7 (chưa có /api/lan/identity, /api/action, /api/screenshot, /api/card-scan)
        val legacySocket = java.net.ServerSocket(0)
        val legacyPort = legacySocket.localPort
        val legacyRunning = java.util.concurrent.atomic.AtomicBoolean(true)
        val legacyThread = Thread {
            while (legacyRunning.get()) {
                val client = try {
                    legacySocket.accept()
                } catch (_: Throwable) {
                    break
                }
                try {
                    client.soTimeout = 3000
                    val reader = client.getInputStream().bufferedReader(Charsets.UTF_8)
                    val requestLine = reader.readLine() ?: continue
                    val parts = requestLine.split(' ')
                    val method = parts.getOrElse(0) { "GET" }
                    val rawPath = parts.getOrElse(1) { "/" }.substringBefore('?')
                    var contentLength = 0
                    while (true) {
                        val h = reader.readLine() ?: break
                        if (h.isEmpty()) break
                        if (h.startsWith("Content-Length:", ignoreCase = true)) {
                            contentLength = h.substringAfter(':').trim().toIntOrNull() ?: 0
                        }
                    }
                    val bodyChars = CharArray(contentLength)
                    var readTotal = 0
                    while (readTotal < contentLength) {
                        val n = reader.read(bodyChars, readTotal, contentLength - readTotal)
                        if (n <= 0) break
                        readTotal += n
                    }
                    val bodyStr = String(bodyChars, 0, readTotal)

                    val (code, contentType, respBytes) = when {
                        method == "GET" && rawPath == "/api/status" -> {
                            val v107Json = JSONObject().apply {
                                put("versionName", "1.0.7")
                                put("versionCode", 8)
                                put("port", legacyPort)
                                put("locked", false)
                                put("hasAdminPin", false)
                                put("currentScreen", "WEBVIEW")
                                put("username", "truong_cu")
                                put("hasPassword", true)
                                put("targetUrl", "https://dontrahs.com")
                                put("activeWebUrl", "https://dontrahs.com/check-in-out")
                                put("mdnsHostname", "diemdanh")
                                put("githubRepo", "danhhoa20005/cardreader")
                                put("autoEnterCheckInPage", true)
                                put("lanIp", "127.0.0.1")
                                put("internetConnected", true)
                                put("loginState", "LOGGED_IN")
                                put(
                                    "webSession",
                                    JSONObject()
                                        .put("loggedIn", true)
                                        .put("schoolName", "TV Box Cổng Phụ Cũ v1.0.7")
                                        .put("accountName", "truong_cu")
                                )
                                put("updateState", "IDLE")
                                put("updateAvailable", false)
                                put("logs", org.json.JSONArray().put("[08:15:00] Máy cũ hoạt động ổn định"))
                            }
                            Triple(200, "application/json; charset=utf-8", v107Json.toString().toByteArray(Charsets.UTF_8))
                        }
                        method == "GET" && rawPath == "/api/web/screenshot" -> {
                            Triple(503, "application/json", """{"error":"Screen sleeping"}""".toByteArray(Charsets.UTF_8))
                        }
                        method == "POST" && rawPath == "/api/web/navigate" -> {
                            val j = JSONObject(bodyStr)
                            legacyNavigatedRoute.set(j.optString("route", ""))
                            Triple(200, "application/json", """{"message":"Navigated"}""".toByteArray(Charsets.UTF_8))
                        }
                        method == "POST" && rawPath == "/api/command" -> {
                            val j = JSONObject(bodyStr)
                            legacyCommandAction.set(j.optString("action", ""))
                            Triple(200, "application/json", """{"message":"Executed"}""".toByteArray(Charsets.UTF_8))
                        }
                        method == "POST" && rawPath == "/api/rfid/scan" -> {
                            val j = JSONObject(bodyStr)
                            legacyScannedCard.set(j.optString("cardId", ""))
                            Triple(200, "application/json", """{"message":"Scanned"}""".toByteArray(Charsets.UTF_8))
                        }
                        method == "POST" && rawPath == "/api/config" -> {
                            legacyConfigBody.set(bodyStr)
                            Triple(200, "application/json", """{"message":"ConfigSaved"}""".toByteArray(Charsets.UTF_8))
                        }
                        else -> {
                            Triple(404, "application/json", """{"error":"Not Found"}""".toByteArray(Charsets.UTF_8))
                        }
                    }

                    val out = client.getOutputStream()
                    val statusReason = when (code) {
                        200 -> "OK"
                        503 -> "Service Unavailable"
                        else -> "Not Found"
                    }
                    val headers = "HTTP/1.1 $code $statusReason\r\n" +
                        "Content-Type: $contentType\r\n" +
                        "Content-Length: ${respBytes.size}\r\n" +
                        "Connection: close\r\n\r\n"
                    out.write(headers.toByteArray(Charsets.US_ASCII))
                    out.write(respBytes)
                    out.flush()
                } catch (_: Throwable) {
                } finally {
                    try {
                        client.close()
                    } catch (_: Throwable) {
                    }
                }
            }
        }.apply {
            isDaemon = true
            start()
        }

        val hubCfgRef = AtomicReference(
            AppConfig(
                deviceId = "hub_v1010",
                deviceName = "TV Box Trung Tâm v1.0.10"
            )
        )
        assertFalse("Mặc định autoInstallUpdate phải TẮT (không bắt buộc tự cài đặt)", hubCfgRef.get().autoInstallUpdate)

        val discoveredLegacyPeer = com.example.cardreader.lan.LanPeerProxy.probePeerIdentity(
            ip = "127.0.0.1",
            port = legacyPort,
            timeoutMs = 1500,
            allowLoopback = true
        )
        assertNotNull("Hub v1.0.10 phải tự động nhận diện được TV Box cũ v1.0.7 mà không ép máy cũ cập nhật", discoveredLegacyPeer)
        assertEquals("1.0.7", discoveredLegacyPeer!!.versionName)
        assertEquals("TV Box Cổng Phụ Cũ v1.0.7", discoveredLegacyPeer.deviceName)
        assertEquals("/check-in-out", discoveredLegacyPeer.autoRouteAfterLogin)

        val hubServer = LanHttpServer(
            port = 0,
            configProvider = hubCfgRef::get,
            dispatcher = object : LanCommandDispatcher {
                override fun onConfigUpdated(newConfig: AppConfig, connectNow: Boolean): CommandResult {
                    hubCfgRef.set(newConfig)
                    return CommandResult(true, "saved")
                }
                override fun onActionRequested(action: String, payload: JSONObject) = CommandResult(true, "ok")
                override fun onCardScanRequested(cardCode: String, submit: Boolean) = CommandResult(true, "ok")
            },
            assetLoader = { null },
            peerController = object : com.example.cardreader.lan.LanPeerController {
                override fun listPeers(currentConfig: AppConfig) =
                    listOf(AppStateHub.buildSelfPeerInfo(currentConfig), discoveredLegacyPeer)
            },
            allowLoopbackPeersForTest = true
        )
        assertTrue(hubServer.start())

        try {
            val hubBase = "http://127.0.0.1:${hubServer.boundPort}"
            val legacyTargetKey = discoveredLegacyPeer.deviceId

            // 2. Đọc /api/status máy cũ qua Hub Proxy -> chuyển đổi sang schema v1.0.10 đầy đủ
            val statusConn = (URL("$hubBase/api/status").openConnection() as HttpURLConnection).apply {
                requestMethod = "GET"
                setRequestProperty("X-Target-Peer", legacyTargetKey)
            }
            assertEquals(200, statusConn.responseCode)
            val adaptedStatus = JSONObject(statusConn.inputStream.bufferedReader().readText())
            assertTrue(adaptedStatus.getBoolean("ok"))
            assertTrue(adaptedStatus.getBoolean("legacyProtocol"))
            assertEquals("1.0.7", adaptedStatus.getJSONObject("app").getString("versionName"))
            assertEquals("https://dontrahs.com/check-in-out", adaptedStatus.getJSONObject("webview").getString("currentUrl"))
            assertFalse("Cập nhật trên máy cũ cũng phải đánh dấu mandatory = false", adaptedStatus.getJSONObject("update").getBoolean("mandatory"))
            assertEquals("08:15:00", adaptedStatus.getJSONArray("logs").getJSONObject(0).getString("time"))

            // 3. Chụp màn hình máy cũ đang ngủ (503 trên /api/web/screenshot) -> chuẩn hóa thành 204
            val shotConn = (URL("$hubBase/api/screenshot").openConnection() as HttpURLConnection).apply {
                requestMethod = "GET"
                setRequestProperty("X-Target-Peer", legacyTargetKey)
            }
            assertEquals(204, shotConn.responseCode)

            // 4. Đổi giao diện web & Tải lại trang trên máy v1.0.7 qua /api/action chuẩn
            val navConn = (URL("$hubBase/api/action").openConnection() as HttpURLConnection).apply {
                requestMethod = "POST"
                doOutput = true
                setRequestProperty("Content-Type", "application/json")
                setRequestProperty("X-Target-Peer", legacyTargetKey)
            }
            navConn.outputStream.use {
                it.write("""{"action":"select_web_interface","payload":{"route":"/tin-hieu-toan-truong"}}""".toByteArray())
            }
            assertEquals(200, navConn.responseCode)
            assertEquals("/tin-hieu-toan-truong", legacyNavigatedRoute.get())

            val reloadConn = (URL("$hubBase/api/action").openConnection() as HttpURLConnection).apply {
                requestMethod = "POST"
                doOutput = true
                setRequestProperty("Content-Type", "application/json")
                setRequestProperty("X-Target-Peer", legacyTargetKey)
            }
            reloadConn.outputStream.use {
                it.write("""{"action":"reload","payload":{}}""".toByteArray())
            }
            assertEquals(200, reloadConn.responseCode)
            assertEquals("reload", legacyCommandAction.get())

            // 5. Quẹt thẻ RFID từ xa vào máy v1.0.7 (/api/card-scan -> /api/rfid/scan)
            val cardConn = (URL("$hubBase/api/card-scan").openConnection() as HttpURLConnection).apply {
                requestMethod = "POST"
                doOutput = true
                setRequestProperty("Content-Type", "application/json")
                setRequestProperty("X-Target-Peer", legacyTargetKey)
            }
            cardConn.outputStream.use {
                it.write("""{"cardCode":"99887766","submit":true}""".toByteArray())
            }
            assertEquals(200, cardConn.responseCode)
            assertEquals("99887766", legacyScannedCard.get())

            // 6. Lưu cấu hình vào máy v1.0.7 bổ sung song song khóa cũ (applyAndConnect & autoEnterCheckInPage)
            val cfgConn = (URL("$hubBase/api/config").openConnection() as HttpURLConnection).apply {
                requestMethod = "POST"
                doOutput = true
                setRequestProperty("Content-Type", "application/json")
                setRequestProperty("X-Target-Peer", legacyTargetKey)
            }
            cfgConn.outputStream.use {
                it.write("""{"username":"truong_moi","autoRouteAfterLogin":"/check-in-out","connectNow":true}""".toByteArray())
            }
            assertEquals(200, cfgConn.responseCode)
            val sentLegacyCfg = JSONObject(legacyConfigBody.get())
            assertTrue(sentLegacyCfg.getBoolean("applyAndConnect"))
            assertTrue(sentLegacyCfg.getBoolean("autoEnterCheckInPage"))

            // 7. Kiểm chứng cơ chế bỏ qua bản cập nhật (dismissedUpdateVersion) & không bắt buộc (mandatory = false)
            AppStateHub.updateGithubState {
                it.copy(
                    status = com.example.cardreader.lan.UpdateStatus.UPDATE_AVAILABLE,
                    latestVersion = "v1.0.11",
                    updateAvailable = true
                )
            }
            val dismissedCfg = hubCfgRef.get().copy(dismissedUpdateVersion = "1.0.11", autoInstallUpdate = false)
            val hubStatusDismissed = AppStateHub.buildStatusJson(dismissedCfg)
            val updJson = hubStatusDismissed.getJSONObject("update")
            assertFalse("Bản cập nhật đã bấm bỏ qua thì updateAvailable phải là false", updJson.getBoolean("updateAvailable"))
            assertTrue("rawUpdateAvailable vẫn lưu trạng thái gốc", updJson.getBoolean("rawUpdateAvailable"))
            assertTrue("dismissedByAdmin phải là true", updJson.getBoolean("dismissedByAdmin"))
            assertFalse("mandatory phải luôn là false để không ép thiết bị cũ cập nhật", updJson.getBoolean("mandatory"))
        } finally {
            legacyRunning.set(false)
            try {
                legacySocket.close()
            } catch (_: Throwable) {
            }
            legacyThread.join(1000)
            hubServer.stop()
            AppStateHub.updateGithubState { com.example.cardreader.lan.UpdateSnapshot() }
            AppStateHub.clearRemotePeersForTest()
        }
    }

    @Test
    fun dualUsbRfidScanners_demultiplexesSimultaneousInterleavedKeystrokesWithoutCollision() {
        val demux = RfidScannerBuffer(maxGapMs = 300L, minLength = 4, duplicateDebounceMs = 800L)
        val card1 = "0012345678"
        val card2 = "0012399999"
        val emitted = mutableListOf<DemuxedCardScan>()

        // Mô phỏng 2 máy quét USB (deviceId=101 và deviceId=202) bắn từng ký tự đan xen nhau cùng 1 mili-giây!
        var t = 1000L
        for (i in card1.indices) {
            assertNull(demux.onDeviceKey(101, "USB RFID Reader #1", card1[i], isTerminator = false, eventTimeMs = t))
            assertNull(demux.onDeviceKey(202, "USB RFID Reader #2", card2[i], isTerminator = false, eventTimeMs = t))
            t += 4L
        }

        // Máy quét #2 gửi Enter trước 1ms so với Máy quét #1
        demux.onDeviceKey(202, "USB RFID Reader #2", null, isTerminator = true, eventTimeMs = t)?.let { emitted.add(it) }
        demux.onDeviceKey(101, "USB RFID Reader #1", null, isTerminator = true, eventTimeMs = t + 1L)?.let { emitted.add(it) }

        assertEquals("Phải tách chính xác đủ 2 mã thẻ từ 2 đầu đọc USB không bị trộn ký tự", 2, emitted.size)
        assertEquals("0012399999", emitted[0].cardId)
        assertEquals(2, emitted[0].scannerSlot)
        assertEquals("0012345678", emitted[1].cardId)
        assertEquals(1, emitted[1].scannerSlot)
        assertEquals(2, demux.getDetectedScannerCount())

        // Kiểm tra chống dội trùng thẻ trong vòng < 800ms trên cùng đầu đọc
        for (ch in card1) {
            demux.onDeviceKey(101, "USB RFID Reader #1", ch, isTerminator = false, eventTimeMs = t + 50L)
        }
        assertNull(
            "Quẹt dội trùng thẻ trong <800ms trên cùng đầu đọc phải được lọc bỏ",
            demux.onDeviceKey(101, "USB RFID Reader #1", null, isTerminator = true, eventTimeMs = t + 90L)
        )

        // Kiểm tra đầu đọc USB thứ 3 quên cấu hình hậu tố Enter -> tự chốt sau 140ms idle
        val card3 = "A1B2C3D4"
        var t3 = 5000L
        for (ch in card3) {
            demux.onDeviceKey(303, "No-Enter Reader", ch, isTerminator = false, eventTimeMs = t3)
            t3 += 5L
        }
        val flushed = demux.flushIdleDevices(nowEventTimeMs = t3 + 150L, idleThresholdMs = 140L)
        assertEquals(1, flushed.size)
        assertEquals("A1B2C3D4", flushed[0].cardId)
        assertEquals(3, flushed[0].scannerSlot)
    }

    @Test
    fun sixUsbHubScanners_demultiplexesAllSimultaneousBurstsAndBlocksCrossReaderBounce() {
        val demux = RfidScannerBuffer(maxGapMs = 300L, minLength = 4, duplicateDebounceMs = 1200L)
        // 6 đầu đọc thẻ cùng cắm qua 1 USB Hub vào TV Box, cả 6 thẻ đều có chung đầu số trường học "0026"
        val readers = listOf(
            11 to "0026880001",
            12 to "0026880002",
            13 to "0026880003",
            14 to "0026880004",
            15 to "0026880005",
            16 to "0026880006"
        )
        val emitted = mutableListOf<DemuxedCardScan>()

        var t = 10_000L
        for (charIdx in 0 until 10) {
            for ((devId, card) in readers) {
                assertNull(
                    demux.onDeviceKey(
                        deviceId = devId,
                        deviceName = "USB Hub Reader $devId",
                        keyChar = card[charIdx],
                        isTerminator = false,
                        eventTimeMs = t
                    )
                )
            }
            t += 3L
        }

        // Cả 6 máy gửi Enter theo thứ tự đảo ngược
        for ((devId, _) in readers.reversed()) {
            demux.onDeviceKey(devId, "USB Hub Reader $devId", null, isTerminator = true, eventTimeMs = t)?.let {
                emitted.add(it)
            }
            t += 1L
        }

        assertEquals("Cả 6 máy quét trên USB Hub phải tách đủ 6/6 mã thẻ không trộn 1 ký tự nào", 6, emitted.size)
        assertEquals(
            setOf("0026880001", "0026880002", "0026880003", "0026880004", "0026880005", "0026880006"),
            emitted.map { it.cardId }.toSet()
        )
        assertEquals(6, demux.getDetectedScannerCount())

        // Học sinh cầm thẻ "0026880001" vừa quẹt ở Máy #11 lướt nhầm qua luôn Máy #14 bên cạnh sau 300ms -> phải bị chặn chống dội!
        var tBounce = t + 300L
        for (ch in "0026880001") {
            demux.onDeviceKey(14, "USB Hub Reader 14", ch, isTerminator = false, eventTimeMs = tBounce)
            tBounce += 2L
        }
        assertNull(
            "Quơ cùng 1 thẻ sang máy quét kế bên trong <1200ms phải được chặn để không tính nhầm Đón + Trả liên tiếp",
            demux.onDeviceKey(14, "USB Hub Reader 14", null, isTerminator = true, eventTimeMs = tBounce)
        )

        // Rút bớt 1 đầu đọc khỏi USB Hub
        demux.onUsbDeviceRemoved(16)
        assertEquals(5, demux.getDetectedScannerCount())
    }
}
