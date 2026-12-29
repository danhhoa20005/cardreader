package com.example.cardreader

import com.example.cardreader.lan.AppConfig
import com.example.cardreader.lan.AppStateHub
import com.example.cardreader.lan.CommandResult
import com.example.cardreader.lan.GithubReleaseParser
import com.example.cardreader.lan.LanCommandDispatcher
import com.example.cardreader.lan.LanHttpServer
import com.example.cardreader.lan.MdnsPacketCodec
import com.example.cardreader.lan.NetworkSnapshot
import com.example.cardreader.lan.PeerDeviceInfo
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

        val parsedLockedV2 = com.example.cardreader.lan.GithubReleaseParser.parseReleaseJson(sampleReleaseJson, "2.0.0")
        assertFalse("Dòng 2.x (2.0.0) đã tắt cập nhật bản mới nên isNewer phải là false", parsedLockedV2.isNewer)
        assertEquals("CardReader-v2.1.0.apk", parsedLockedV2.apkFileName)
        assertEquals(2150400L, parsedLockedV2.apkSizeBytes)

        val sampleV3Json = sampleReleaseJson.replace("v2.1.0", "v3.6.0")
        val parsedNewerV3 = com.example.cardreader.lan.GithubReleaseParser.parseReleaseJson(sampleV3Json, "3.5.0")
        assertTrue("Dòng 3.x (v3.6.0 > 3.5.0) vẫn cập nhật bình thường", parsedNewerV3.isNewer)

        val parsedSame = com.example.cardreader.lan.GithubReleaseParser.parseReleaseJson(sampleV3Json, "3.6.0")
        assertFalse("Cùng phiên bản 3.6.0 thì isNewer phải là false", parsedSame.isNewer)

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
        assertTrue("Mặc định autoInstallUpdate bật sẵn để tự động cập nhật từ GitHub (vẫn có thể tắt thủ công nếu muốn)", hubCfgRef.get().autoInstallUpdate)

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

    @Test
    fun nightly3AmMaintenanceSchedule_computesExactNext3AmDelayAcrossTimeBoundaries() {
        val tz = java.util.TimeZone.getTimeZone("Asia/Ho_Chi_Minh")

        fun epochAt(hour: Int, minute: Int, second: Int = 0): Long {
            return java.util.Calendar.getInstance(tz).apply {
                set(2026, java.util.Calendar.DECEMBER, 10, hour, minute, second)
                set(java.util.Calendar.MILLISECOND, 0)
            }.timeInMillis
        }

        // Lúc 02:00:00 sáng -> còn đúng 1 giờ (3.600.000 ms) nữa tới 03:00 sáng cùng ngày
        val delayFrom2Am = KioskReliabilityPolicy.computeDelayUntilNextNightlyRefreshMs(
            nowWallClockMs = epochAt(2, 0, 0),
            timeZone = tz
        )
        assertEquals(3_600_000L, delayFrom2Am)

        // Đúng 03:00:00 sáng vừa chạy xong -> phải lập lịch sang 03:00 sáng ngày hôm sau (~24 giờ), không bị lặp tức thì
        val delayAtExact3Am = KioskReliabilityPolicy.computeDelayUntilNextNightlyRefreshMs(
            nowWallClockMs = epochAt(3, 0, 0),
            timeZone = tz
        )
        assertEquals(24L * 3_600_000L, delayAtExact3Am)

        // Lúc 10:30:00 sáng -> còn 16 giờ 30 phút tới 03:00 sáng hôm sau
        val delayFrom1030Am = KioskReliabilityPolicy.computeDelayUntilNextNightlyRefreshMs(
            nowWallClockMs = epochAt(10, 30, 0),
            timeZone = tz
        )
        assertEquals(16L * 3_600_000L + 30L * 60_000L, delayFrom1030Am)
    }

    @Test
    fun offlineCardQueue_persistsDeduplicatesPrunesExpiredAndDrainsFifoOnReconnect() {
        val backingStorage = AtomicReference("[]")
        val baseTime = 1_700_000_000_000L

        val queue = OfflineCardQueue(
            storageReader = backingStorage::get,
            storageWriter = backingStorage::set,
            maxCapacity = 50,
            duplicateWindowMs = 15_000L,
            retentionMs = 2 * 3_600_000L
        )

        // 1. Thẻ cũ từ hôm qua (> 2 giờ trước) khi nạp vào phải bị dọn sạch tự động
        queue.enqueue(
            PendingOfflineCard("0000111199", 1, "Máy quét #1", 10, baseTime - 3 * 3_600_000L),
            nowEpochMs = baseTime - 3 * 3_600_000L
        )
        assertEquals("Thẻ cũ quá 2 giờ phải bị lọc bỏ khi có phiên mới", 0, queue.size(nowEpochMs = baseTime))

        // 2. Rớt mạng 20 giây giờ cao điểm: 3 học sinh quẹt thẻ liên tiếp trên các đầu đọc USB
        assertEquals(
            1,
            queue.enqueue(PendingOfflineCard("0026001001", 1, "Máy quét #1", 11, baseTime), nowEpochMs = baseTime)
        )
        // Học sinh 1 sốt ruột quẹt lại cùng thẻ sau 4 giây (< 15s) -> không được lưu trùng 2 lần!
        assertEquals(
            1,
            queue.enqueue(PendingOfflineCard("0026001001", 2, "Máy quét #2", 12, baseTime + 4_000L), nowEpochMs = baseTime + 4_000L)
        )
        assertEquals(
            2,
            queue.enqueue(PendingOfflineCard("0026001002", 2, "Máy quét #2", 12, baseTime + 5_000L), nowEpochMs = baseTime + 5_000L)
        )
        assertEquals(
            3,
            queue.enqueue(PendingOfflineCard("0026001003", 3, "Máy quét #3", 13, baseTime + 8_000L), nowEpochMs = baseTime + 8_000L)
        )

        // 3. Mô phỏng ứng dụng/WebView khởi tạo lại từ bộ nhớ JSON bền vững -> vẫn bảo toàn nguyên vẹn 3 thẻ
        val restoredQueue = OfflineCardQueue(
            storageReader = backingStorage::get,
            storageWriter = backingStorage::set
        )
        assertEquals(3, restoredQueue.size(nowEpochMs = baseTime + 12_000L))

        // 4. Khi có mạng Internet trở lại sau 15 giây -> rút toàn bộ theo đúng thứ tự FIFO để đẩy bù lên Web
        val drained = restoredQueue.drainValidCards(nowEpochMs = baseTime + 15_000L)
        assertEquals(listOf("0026001001", "0026001002", "0026001003"), drained.map { it.cardId })
        assertEquals("Kho lưu tạm phải rỗng sau khi đã rút gửi bù", 0, restoredQueue.size(nowEpochMs = baseTime + 15_000L))
        assertEquals("[]", backingStorage.get())
    }

    @Test
    fun kioskWatchdogAndRenderCrashGuard_restoresAfterHomePressAndRespectsSystemFlows() {
        // 1. Vừa bấm nhầm nút Home được 10 giây (< 18s) -> chưa kéo lại vội
        assertFalse(
            KioskReliabilityPolicy.shouldTriggerKioskReturnToForeground(
                watchdogEnabled = true,
                currentScreen = com.example.cardreader.lan.ScreenType.BACKGROUND,
                backgroundDurationMs = 10_000L,
                updateStatus = com.example.cardreader.lan.UpdateStatus.IDLE,
                systemFlowPauseUntilElapsedMs = 0L,
                nowElapsedMs = 50_000L
            )
        )

        // 2. Bị ẩn ra màn hình chính Android TV đủ 18 giây và không vướng cài đặt hệ thống -> KÍCH HOẠT kéo App nổi lên lại!
        assertTrue(
            KioskReliabilityPolicy.shouldTriggerKioskReturnToForeground(
                watchdogEnabled = true,
                currentScreen = com.example.cardreader.lan.ScreenType.BACKGROUND,
                backgroundDurationMs = 18_500L,
                updateStatus = com.example.cardreader.lan.UpdateStatus.IDLE,
                systemFlowPauseUntilElapsedMs = 0L,
                nowElapsedMs = 58_500L
            )
        )

        // 3. Đang mở màn hình Cài đặt hệ thống cấp quyền Overlay / cài đặt cập nhật APK -> TUYỆT ĐỐI KHÔNG cướp màn hình!
        assertFalse(
            KioskReliabilityPolicy.shouldTriggerKioskReturnToForeground(
                watchdogEnabled = true,
                currentScreen = com.example.cardreader.lan.ScreenType.BACKGROUND,
                backgroundDurationMs = 25_000L,
                updateStatus = com.example.cardreader.lan.UpdateStatus.IDLE,
                systemFlowPauseUntilElapsedMs = 120_000L,
                nowElapsedMs = 70_000L
            )
        )
        assertFalse(
            KioskReliabilityPolicy.shouldTriggerKioskReturnToForeground(
                watchdogEnabled = true,
                currentScreen = com.example.cardreader.lan.ScreenType.BACKGROUND,
                backgroundDurationMs = 25_000L,
                updateStatus = com.example.cardreader.lan.UpdateStatus.INSTALLING,
                systemFlowPauseUntilElapsedMs = 0L,
                nowElapsedMs = 70_000L
            )
        )

        // 4. Khi quản trị viên chủ động tắt Kiosk Watchdog từ Web LAN -> không tự bật lại
        assertFalse(
            KioskReliabilityPolicy.shouldTriggerKioskReturnToForeground(
                watchdogEnabled = false,
                currentScreen = com.example.cardreader.lan.ScreenType.BACKGROUND,
                backgroundDurationMs = 60_000L,
                updateStatus = com.example.cardreader.lan.UpdateStatus.IDLE,
                systemFlowPauseUntilElapsedMs = 0L,
                nowElapsedMs = 100_000L
            )
        )

        // 5. RenderCrashGuard cho phép tái tạo WebView tại chỗ tối đa 4 lần/60s, lần thứ 5 chuyển sang recreate Activity an toàn
        val guard = RenderCrashGuard(maxRecoveriesInWindow = 4, windowMs = 60_000L)
        assertTrue(guard.recordCrashAndAllowInPlaceRebuild(1_000L))
        assertTrue(guard.recordCrashAndAllowInPlaceRebuild(5_000L))
        assertTrue(guard.recordCrashAndAllowInPlaceRebuild(10_000L))
        assertTrue(guard.recordCrashAndAllowInPlaceRebuild(20_000L))
        assertFalse("Crash lần thứ 5 liên tiếp trong 60s phải chặn rebuild lặp vô hạn", guard.recordCrashAndAllowInPlaceRebuild(30_000L))
        // Sau khi qua cửa sổ 60s thì cho phép khôi phục tại chỗ trở lại
        assertTrue(guard.recordCrashAndAllowInPlaceRebuild(95_000L))
    }

    @Test
    fun offlineStoreAndForward_supportsAckTransactionMidSyncOutageAndMorningAfternoonScans() {
        val backingJson = AtomicReference("[]")
        val morning7Am = 1_700_100_000_000L
        val afternoon430Pm = morning7Am + (9L * 3_600_000L + 30L * 60_000L) // Mất mạng kéo dài 9 tiếng rưỡi cả ngày học

        val queue = OfflineCardQueue(
            storageReader = backingJson::get,
            storageWriter = backingJson::set
        )

        // 1. Buổi sáng 07:00 mất mạng: Học sinh A và B quẹt thẻ đến trường
        assertEquals(1, queue.enqueue(PendingOfflineCard("0026990001", 1, "Máy quét #1", 11, morning7Am), morning7Am))
        assertEquals(2, queue.enqueue(PendingOfflineCard("0026990002", 2, "Máy quét #2", 12, morning7Am + 2_000L), morning7Am + 2_000L))

        // 2. Buổi chiều 16:30 vẫn chưa có mạng: Học sinh A quẹt thẻ ra về -> phải được ghi nhận thêm lượt Trả (không bị coi là trùng)!
        assertEquals(
            3,
            queue.enqueue(PendingOfflineCard("0026990001", 1, "Máy quét #1", 11, afternoon430Pm), afternoon430Pm)
        )

        // Danh sách hiển thị trên màn hình TV xếp lượt mới nhất lên đầu
        val recentForTv = queue.recentCards(limit = 5, nowEpochMs = afternoon430Pm + 1_000L)
        assertEquals(3, recentForTv.size)
        assertEquals(afternoon430Pm, recentForTv[0].capturedAtEpochMs)
        assertEquals("0026990001", recentForTv[0].cardId)

        // 3. Có mạng lúc 16:40: Bắt đầu đồng bộ từng thẻ theo giao dịch ACK
        val firstPeek = queue.peekFirstValidCard(nowEpochMs = afternoon430Pm + 600_000L)
        assertNotNull(firstPeek)
        assertEquals("0026990001", firstPeek!!.cardId)
        assertEquals(morning7Am, firstPeek.capturedAtEpochMs)
        // Khi chưa gọi ackCardSynced thì thẻ vẫn còn nguyên trên đĩa (3 thẻ)
        assertEquals(3, queue.size(nowEpochMs = afternoon430Pm + 600_000L))

        // Server xác nhận đã nhận thẻ đầu tiên -> xóa đúng thẻ #1, còn 2 thẻ
        assertEquals(2, queue.ackCardSynced(firstPeek.queueId, firstPeek.cardId))

        // Đang chuẩn bị gửi thẻ thứ 2 thì rớt mạng hoặc mất điện TV Box -> khởi động lại từ JSON
        val secondPeekBeforeDrop = queue.peekFirstValidCard(nowEpochMs = afternoon430Pm + 601_000L)
        assertEquals("0026990002", secondPeekBeforeDrop!!.cardId)

        val rebootedQueue = OfflineCardQueue(
            storageReader = backingJson::get,
            storageWriter = backingJson::set
        )
        assertEquals("Rớt mạng giữa chừng phải bảo toàn nguyên vẹn 2 thẻ chưa ACK", 2, rebootedQueue.size(afternoon430Pm + 605_000L))

        // Mạng ổn định lại -> tiếp tục gửi nốt thẻ #2 và thẻ #3 (lượt Trả buổi chiều của Học sinh A)
        val resumeCard2 = rebootedQueue.peekFirstValidCard(afternoon430Pm + 610_000L)!!
        assertEquals("0026990002", resumeCard2.cardId)
        assertEquals(1, rebootedQueue.ackCardSynced(resumeCard2.queueId, resumeCard2.cardId))

        val resumeCard3 = rebootedQueue.peekFirstValidCard(afternoon430Pm + 611_000L)!!
        assertEquals("0026990001", resumeCard3.cardId)
        assertEquals(afternoon430Pm, resumeCard3.capturedAtEpochMs)
        assertEquals(0, rebootedQueue.ackCardSynced(resumeCard3.queueId, resumeCard3.cardId))
        assertEquals("[]", backingJson.get())

        // Kiểm tra kịch bản JS bắt lỗi fetch & đồng bộ bù
        val guardJs = WebAutomationScripts.buildOfflineFetchGuardScript()
        assertTrue(guardJs.contains("/api/check-in-out/"))
        assertTrue(guardJs.contains("onOnlineScanNetworkFailed"))

        val syncJs = WebAutomationScripts.buildSyncSingleOfflineCardScript(99L, "0026990001")
        assertTrue(syncJs.contains("https://api.dontrahs.com/api"))
        assertTrue(syncJs.contains("/check-in-out/"))
        assertTrue(syncJs.contains("onOfflineSyncResult"))
    }

    @Test
    fun hardwarePlugAndRunForever_handlesRtc1970PowerCutUsbHubResetAndCacheCleanup() {
        // 1. Mô phỏng Android TV Box không có pin CMOS bị mất điện rồi có điện lại lúc chưa có Internet:
        // Đồng hồ hệ thống bị reset về năm 1970 (epoch = 45.000 ms), học sinh vẫn quẹt thẻ bình thường!
        val storage = AtomicReference("[]")
        val queue = OfflineCardQueue(storageReader = storage::get, storageWriter = storage::set)

        assertEquals(1, queue.enqueue(PendingOfflineCard("0026770001", 1, "Máy quét #1", 10, 45_000L), nowEpochMs = 45_000L))
        // Quẹt lặp cùng thẻ sau 3 giây lúc đồng hồ 1970 -> vẫn chống trùng chính xác
        assertEquals(1, queue.enqueue(PendingOfflineCard("0026770001", 1, "Máy quét #1", 10, 48_000L), nowEpochMs = 48_000L))
        assertEquals(2, queue.enqueue(PendingOfflineCard("0026770002", 2, "Máy quét #2", 11, 50_000L), nowEpochMs = 50_000L))
        assertEquals(3, queue.enqueue(PendingOfflineCard("0026770003", 3, "Máy quét #3", 12, 53_000L), nowEpochMs = 53_000L))

        // Khi đồng hồ vẫn ở năm 1970, lịch làm mới 03:00 sáng phải hoãn 30 phút chờ NTP thay vì chạy nhầm
        assertEquals(30L * 60_000L, KioskReliabilityPolicy.computeDelayUntilNextNightlyRefreshMs(nowWallClockMs = 60_000L))

        // 2 phút sau có mạng Internet -> Android NTP nhảy vọt đồng hồ 56 năm lên năm 2026!
        val ntpSynced2026Ms = 1_796_780_000_000L
        queue.onSystemClockSynced(nowEpochMs = ntpSynced2026Ms)

        // Toàn bộ 3 thẻ vừa quẹt lúc đồng hồ 1970 phải được bảo toàn 100%, tuyệt đối không bị xóa nhầm là "quá hạn 56 năm"!
        assertEquals("Nhảy giờ NTP từ 1970 lên 2026 không được làm rơi bất kỳ thẻ nào", 3, queue.size(ntpSynced2026Ms + 5_000L))
        val firstSynced = queue.peekFirstValidCard(ntpSynced2026Ms + 5_000L)
        assertNotNull(firstSynced)
        assertEquals("0026770001", firstSynced!!.cardId)
        assertEquals(ntpSynced2026Ms, firstSynced.capturedAtEpochMs)

        // 2. Mô phỏng USB Hub 5 cổng bị sụt áp/rút cắm lại 25 đợt liên tiếp trong nhiều tháng chạy 24/7
        val demux = RfidScannerBuffer()
        var nextKernelDeviceId = 10
        var eventClock = 1_000L
        for (cycle in 1..25) {
            val waveIds = (1..5).map { nextKernelDeviceId++ }
            for ((idx, devId) in waveIds.withIndex()) {
                val code = "0026${cycle.toString().padStart(2, '0')}000${idx + 1}"
                for (ch in code) {
                    demux.onDeviceKey(devId, "USB RFID Reader", ch, isTerminator = false, eventTimeMs = eventClock)
                    eventClock += 2L
                }
                val scan = demux.onDeviceKey(devId, "USB RFID Reader", null, isTerminator = true, eventTimeMs = eventClock)
                assertNotNull(scan)
                eventClock += 10L
            }
            if (cycle < 25) {
                // Giả lập sụt áp USB Hub làm 5 đầu đọc ngắt kết nối trước khi nhận ID mới ở đợt sau
                for (devId in waveIds) {
                    demux.onUsbDeviceRemoved(devId)
                }
            }
        }

        // Sau 25 lần reset USB Hub (125 lần cấp deviceId mới), 5 đầu đọc đang cắm vẫn giữ đúng số thứ tự #1..#5!
        val activeSlots = demux.getScannersSnapshot().filter { it.connected }.map { it.slotNumber }.sorted()
        assertEquals(listOf(1, 2, 3, 4, 5), activeSlots)
        assertEquals(5, demux.getDetectedScannerCount())

        // 3. Kiểm tra tự động dọn rác file APK cập nhật cũ để không làm đầy bộ nhớ 8GB của TV Box
        val tempCache = kotlin.io.path.createTempDirectory("tvbox_cache_test").toFile()
        try {
            val otaDir = java.io.File(tempCache, "ota_updates").apply { mkdirs() }
            val oldApk = java.io.File(otaDir, "update_old.apk").apply {
                writeBytes(ByteArray(1024))
                setLastModified(System.currentTimeMillis() - 12L * 3600_000L)
            }
            val freshApk = java.io.File(otaDir, "update_fresh.apk").apply {
                writeBytes(ByteArray(1024))
                setLastModified(System.currentTimeMillis())
            }
            val deleted = KioskReliabilityPolicy.cleanupStaleCachedApks(tempCache, maxAgeMs = 6L * 3600_000L)
            assertEquals(1, deleted)
            assertFalse("File APK cũ quá 6 giờ phải được dọn sạch", oldApk.exists())
            assertTrue("File APK mới vừa tải chưa cài phải được giữ nguyên", freshApk.exists())
        } finally {
            tempCache.deleteRecursively()
        }
    }

    @Test
    fun multiDomainSupport_defaultsToDontraAndSupportsDiemdanhAndPaluzzRoutesAndApis() {
        // 1. Mặc định luôn là Đón Trả (https://dontrahs.com)
        assertEquals("https://dontrahs.com", AppConfig().targetUrl)
        assertEquals("https://dontrahs.com", com.example.cardreader.lan.AppConfigStore.normalizeTargetUrl(""))
        assertEquals("https://dontrahs.com", com.example.cardreader.lan.AppConfigStore.normalizeTargetUrl("http://dontrahs.com/"))

        // 2. Hỗ trợ đầy đủ cả https://diemdanhhs.com và https://paluzz.com (không ghi đè ngược về dontrahs)
        assertEquals("https://diemdanhhs.com", com.example.cardreader.lan.AppConfigStore.normalizeTargetUrl("https://diemdanhhs.com/"))
        assertEquals("https://diemdanhhs.com", com.example.cardreader.lan.AppConfigStore.normalizeTargetUrl("http://diemdanhhs.com"))
        assertEquals("https://diemdanhhs.com", com.example.cardreader.lan.AppConfigStore.normalizeTargetUrl("diemdanhhs.com"))

        assertEquals("https://paluzz.com", com.example.cardreader.lan.AppConfigStore.normalizeTargetUrl("https://paluzz.com/"))
        assertEquals("https://paluzz.com", com.example.cardreader.lan.AppConfigStore.normalizeTargetUrl("paluzz.com"))

        // 3. Ánh xạ route thông minh theo từng domain để không bao giờ bị /404
        assertEquals(
            "/tin-hieu-toan-don-vi",
            com.example.cardreader.lan.AppConfigStore.normalizeRouteForDomain("https://paluzz.com", "/tin-hieu-toan-truong")
        )
        assertEquals(
            "/tin-hieu-toan-truong",
            com.example.cardreader.lan.AppConfigStore.normalizeRouteForDomain("https://dontrahs.com", "/tin-hieu-toan-don-vi")
        )
        assertEquals(
            "/tin-hieu-don-tra",
            com.example.cardreader.lan.AppConfigStore.normalizeRouteForDomain("https://dontrahs.com", "/tin-hieu-diem-danh")
        )
        assertEquals(
            "/tin-hieu-diem-danh",
            com.example.cardreader.lan.AppConfigStore.normalizeRouteForDomain("https://diemdanhhs.com", "/tin-hieu-diem-danh")
        )

        // 4. API đồng bộ bù Offline khớp chính xác từng hệ thống
        assertEquals("https://api.dontrahs.com/api", RfidScannerBuffer.resolveApiBaseUrl("https://dontrahs.com"))
        assertEquals("https://api.diemdanhhs.com/api", RfidScannerBuffer.resolveApiBaseUrl("https://diemdanhhs.com"))
        assertEquals("https://api.paluzz.com/api", RfidScannerBuffer.resolveApiBaseUrl("https://paluzz.com"))

        val paluzzSyncJs = WebAutomationScripts.buildSyncSingleOfflineCardScript(
            queueId = 7L,
            cardId = "0026889900",
            targetOrActiveUrl = "https://paluzz.com/check-in-out"
        )
        assertTrue(paluzzSyncJs.contains("\"https://api.paluzz.com/api\""))
    }

    @Test
    fun multiDeviceSameAccount_neverClicksLogoutOrTriggersCardScannerLogoutConfirm() {
        val script = WebAutomationScripts.buildAutoLoginScript(
            username = "quetthe_thankhe",
            password = "Password123",
            autoRouteAfterLogin = "/check-in-out"
        )

        // 1. Kịch bản mới bắt buộc phải kiểm tra phiên trong localStorage trước khi chạm vào giao diện
        //    và tách riêng trường tên trường (displayNames) khỏi mã tài khoản (loginIds / __cardreader_login_user)
        assertTrue(script.contains("inspectActiveStoredSession"))
        assertTrue(script.contains("isSessionMatchingTargetUser"))
        assertTrue(script.contains("__cardreader_login_user"))
        assertTrue(script.contains("isLogoutOrAccountActionElement"))
        assertTrue(script.contains("hasVisibleLogoutUiOnPage"))
        assertTrue(script.contains("laTkQuetThe"))

        // 2. Tuyệt đối không còn đoạn bấm nút 'đăng xuất' hay click tọa độ mù góc phải trên (window.innerWidth - 40, 35)
        assertFalse(
            "Không bao giờ được tự bấm nút Đăng xuất làm bật popup 'Đăng xuất tài khoản quẹt thẻ khỏi máy này?'",
            script.contains("triggerReactClick(logoutBtn)")
        )
        assertFalse(
            "Không bao giờ được click tọa độ mù vào góc phải trên (nơi đặt nút Đăng xuất của tài khoản quẹt thẻ & nhà trường)",
            script.contains("window.innerWidth - 40")
        )

        // 3. Kịch bản khóa Kiosk (buildKioskDialogAndLogoutGuardScript) phải triệt tiêu toàn bộ window.confirm / alert / prompt
        //    và khóa focus/click nhầm vào nút Đăng xuất trên màn hình TV
        val kioskGuard = WebAutomationScripts.buildKioskDialogAndLogoutGuardScript()
        assertTrue(kioskGuard.contains("window.confirm = function"))
        assertTrue(kioskGuard.contains("return false;"))
        assertTrue(kioskGuard.contains("window.alert = function"))
        assertTrue(kioskGuard.contains("window.prompt = function"))
        assertTrue(kioskGuard.contains("tabindex"))
        assertTrue(kioskGuard.contains("blockAccidentalLogoutActivation"))
        assertTrue(kioskGuard.contains("__cardReaderAllowExplicitLogout"))

        // 4. Khi quản trị viên chủ động bấm Đăng xuất từ trang quản trị LAN (:8686), cờ __cardReaderAllowExplicitLogout được bật
        //    và toàn bộ khóa phiên trong localStorage + sessionStorage được dọn sạch êm ái không qua popup confirm
        val explicitLogout = WebAutomationScripts.buildLogoutScript()
        assertTrue(explicitLogout.contains("window.__cardReaderAllowExplicitLogout = true"))
        assertTrue(explicitLogout.contains("localStorage.removeItem('accessToken')"))
        assertTrue(explicitLogout.contains("localStorage.removeItem('__cardreader_login_user')"))
        assertTrue(explicitLogout.contains("localStorage.removeItem('phan_hieu')"))
        assertTrue(explicitLogout.contains("sessionStorage.clear()"))
    }

    @Test
    fun multiBoxClonedDeviceIdAndMixedPorts_keepsAllTvBoxesDistinctAndTriggersPortalAutoScan() {
        AppStateHub.clearRemotePeersForTest()
        AppStateHub.deviceId = "9774d5"
        AppStateHub.httpPort = 8686
        AppStateHub.updateNetwork {
            it.copy(
                lanConnected = true,
                internetConnected = true,
                transport = "ETHERNET",
                lanIps = listOf("192.168.1.10")
            )
        }

        try {
            val selfCfg = AppConfig(
                deviceId = "9774d5",
                deviceName = "TV Box Đón Trả"
            )

            // 1. Hai TV Box khác trên cùng Switch (cổng 8686 mới và cổng 8888 cũ) bị trùng cùng mã deviceId nhà máy "9774d5"
            AppStateHub.upsertPeer(
                com.example.cardreader.lan.PeerDeviceInfo(
                    deviceId = "9774d5",
                    deviceName = "TV Box Đón Trả",
                    ip = "192.168.1.20",
                    port = 8686,
                    online = true
                )
            )
            AppStateHub.upsertPeer(
                com.example.cardreader.lan.PeerDeviceInfo(
                    deviceId = "9774d5",
                    deviceName = "TV Box Cổng Phụ v1.0.10",
                    ip = "192.168.1.30",
                    port = 8888,
                    online = true
                )
            )

            val peers = AppStateHub.getPeersSnapshot(selfCfg)
            assertEquals("Cả 3 TV Box cắm chung Switch (kể cả trùng deviceId gốc & khác cổng 8686/8888) phải hiện đủ 3/3 máy", 3, peers.size)
            assertEquals(setOf("192.168.1.10:8686", "192.168.1.20:8686", "192.168.1.30:8888"), peers.map { it.endpoint }.toSet())
            assertEquals("Mỗi máy phải có deviceId đã khử trùng riêng biệt", 3, peers.map { it.deviceId }.toSet().size)

            // 2. Khi máy 192.168.1.20 tự xoay sang deviceId mới "f1e2d3", danh bạ cập nhật mượt tại chỗ không sinh bản ghi thừa
            AppStateHub.upsertPeer(
                com.example.cardreader.lan.PeerDeviceInfo(
                    deviceId = "f1e2d3",
                    deviceName = "TV Box Cổng 2",
                    ip = "192.168.1.20",
                    port = 8686,
                    online = true
                )
            )
            val afterRotate = AppStateHub.getPeersSnapshot(selfCfg)
            assertEquals(3, afterRotate.size)
            assertTrue(afterRotate.any { it.ip == "192.168.1.20" && it.deviceId == "f1e2d3" && it.deviceName == "TV Box Cổng 2" })

            // 3. Nếu driver Ethernet trên TV Box báo mặt nạ lỗi /32 hoặc 0, bộ quét vẫn quét đủ 253 IP của dải /24
            val brokenMaskHosts = com.example.cardreader.lan.NetworkUtils.enumerateSubnetHostIps("192.168.1.10", prefixLength = 32)
            assertEquals(253, brokenMaskHosts.size)
            assertTrue(brokenMaskHosts.contains("192.168.1.20"))

            // 4. Mở giao diện Web LAN (GET /api/peers) phải tự động kích hoạt onPortalPeersRequested để quét Switch ngay
            val portalPingCount = java.util.concurrent.atomic.AtomicInteger(0)
            val server = LanHttpServer(
                port = 0,
                configProvider = { selfCfg },
                dispatcher = object : LanCommandDispatcher {
                    override fun onConfigUpdated(newConfig: AppConfig, connectNow: Boolean) = CommandResult(true, "ok")
                    override fun onActionRequested(action: String, payload: JSONObject) = CommandResult(true, "ok")
                    override fun onCardScanRequested(cardCode: String, submit: Boolean) = CommandResult(true, "ok")
                },
                assetLoader = { null },
                peerController = object : com.example.cardreader.lan.LanPeerController {
                    override fun onPortalPeersRequested(currentConfig: AppConfig) {
                        portalPingCount.incrementAndGet()
                    }
                }
            )
            assertTrue(server.start())
            try {
                val conn = (URL("http://127.0.0.1:${server.boundPort}/api/peers").openConnection() as HttpURLConnection).apply {
                    requestMethod = "GET"
                }
                assertEquals(200, conn.responseCode)
                val bodyJson = JSONObject(conn.inputStream.bufferedReader().readText())
                assertEquals(3, bodyJson.getInt("totalCount"))
                assertEquals(1, portalPingCount.get())
            } finally {
                server.stop()
            }
        } finally {
            AppStateHub.clearRemotePeersForTest()
        }
    }

    @Test
    fun centralServerAndAndroidClient_endToEndMultiLocationRemoteControl() {
        val serverScript = listOf(
            java.io.File("../../Server_TrungTam/cardreader-central-server.js"),
            java.io.File("../Server_TrungTam/cardreader-central-server.js"),
            java.io.File("../central_server/cardreader-central-server.js"),
            java.io.File("central_server/cardreader-central-server.js")
        ).firstOrNull { it.isFile }
            ?: throw AssertionError("Không tìm thấy file cardreader-central-server.js")

        val nodeCandidates = listOf(
            "/opt/homebrew/bin/node",
            "/usr/local/bin/node",
            "node"
        )
        val nodeBin = nodeCandidates.firstOrNull { candidate ->
            candidate == "node" || java.io.File(candidate).canExecute()
        } ?: "node"

        val freePort = java.net.ServerSocket(0).use { it.localPort }
        val tempDataDir = kotlin.io.path.createTempDirectory("central_server_e2e").toFile()

        fun spawnCentralServerProcess(): Process =
            ProcessBuilder(nodeBin, serverScript.absolutePath)
                .apply {
                    environment()["PORT"] = freePort.toString()
                    environment()["HOST"] = "127.0.0.1"
                    environment()["CARDREADER_DATA_DIR"] = tempDataDir.absolutePath
                    environment()["CR_NO_SUPERVISOR"] = "1"
                    redirectErrorStream(true)
                }
                .start()

        var proc = spawnCentralServerProcess()

        val baseUrl = "http://127.0.0.1:$freePort"
        var box1Client: com.example.cardreader.lan.CentralServerClient? = null
        var box2Client: com.example.cardreader.lan.CentralServerClient? = null

        try {
            fun waitForServerHealth(timeoutMs: Long = 8_000L): Boolean {
                val deadline = System.currentTimeMillis() + timeoutMs
                while (System.currentTimeMillis() < deadline) {
                    try {
                        val c = (URL("$baseUrl/api/health").openConnection() as HttpURLConnection).apply {
                            connectTimeout = 500
                            readTimeout = 500
                        }
                        if (c.responseCode == 200) {
                            return true
                        }
                    } catch (_: Throwable) {
                    }
                    Thread.sleep(100L)
                }
                return false
            }

            // 1. Đợi Server Trung Tâm sẵn sàng (/api/health -> 200)
            assertTrue("File cardreader-central-server.js phải khởi động thành công", waitForServerHealth())

            // 2. Truy cập API quản trị khi chưa đăng nhập bắt buộc phải bị chặn 401
            val unauthConn = (URL("$baseUrl/api/admin/overview").openConnection() as HttpURLConnection).apply {
                requestMethod = "GET"
            }
            assertEquals(401, unauthConn.responseCode)

            // 3. Đăng nhập Quản trị viên (admin / admin123) và nhận Bearer token
            fun loginAsAdmin(): String {
                val loginConn = (URL("$baseUrl/api/auth/login").openConnection() as HttpURLConnection).apply {
                    requestMethod = "POST"
                    doOutput = true
                    setRequestProperty("Content-Type", "application/json")
                }
                loginConn.outputStream.use {
                    it.write("""{"username":"admin","password":"admin123"}""".toByteArray())
                }
                assertEquals(200, loginConn.responseCode)
                val loginRespText = loginConn.inputStream.bufferedReader().readText()
                assertFalse("Không được lộ passwordHash trong phản hồi login", loginRespText.contains("passwordHash"))
                val tok = JSONObject(loginRespText).getString("token")
                assertTrue(tok.length >= 32)
                return tok
            }

            var adminToken = loginAsAdmin()

            fun adminPost(path: String, payload: JSONObject): Pair<Int, JSONObject> {
                val conn = (URL("$baseUrl$path").openConnection() as HttpURLConnection).apply {
                    requestMethod = "POST"
                    doOutput = true
                    setRequestProperty("Content-Type", "application/json")
                    setRequestProperty("Authorization", "Bearer $adminToken")
                }
                conn.outputStream.use { it.write(payload.toString().toByteArray(Charsets.UTF_8)) }
                val code = conn.responseCode
                val stream = if (code in 200..299) conn.inputStream else conn.errorStream
                val txt = stream?.bufferedReader()?.readText().orEmpty()
                return code to (if (txt.isNotEmpty()) JSONObject(txt) else JSONObject())
            }

            fun adminGetJson(path: String): Pair<Int, JSONObject> {
                val conn = (URL("$baseUrl$path").openConnection() as HttpURLConnection).apply {
                    requestMethod = "GET"
                    setRequestProperty("Authorization", "Bearer $adminToken")
                }
                val code = conn.responseCode
                val txt = (if (code in 200..299) conn.inputStream else conn.errorStream)?.bufferedReader()?.readText().orEmpty()
                return code to (if (txt.isNotEmpty()) JSONObject(txt) else JSONObject())
            }

            // 4. Khởi tạo 2 TV Box Client ở 2 trường / địa điểm khác nhau kết nối qua WebSocket về Server Trung Tâm
            val box1Cfg = AtomicReference(
                AppConfig(
                    deviceId = "thankhe01",
                    deviceName = "TV Box Cổng 1",
                    schoolGroup = "Trường MN Thần Khê",
                    centralServerUrl = baseUrl
                )
            )
            val box1Token = AtomicReference("tok_thankhe_00112233445566778899")
            val box1PairCode = AtomicReference("482-915")
            val box1Rev = AtomicReference(0)
            val box1ConfigApplyCount = java.util.concurrent.atomic.AtomicInteger(0)
            val box1LastAction = AtomicReference("")
            val box1LastCard = AtomicReference("")
            val fakeJpeg = byteArrayOf(0xFF.toByte(), 0xD8.toByte(), 0xFF.toByte(), 0xE0.toByte(), 0x11, 0x22, 0xFF.toByte(), 0xD9.toByte())

            box1Client = com.example.cardreader.lan.CentralServerClient(
                configProvider = box1Cfg::get,
                configSaver = { box1Cfg.set(it); it },
                deviceTokenProvider = box1Token::get,
                deviceTokenSaver = box1Token::set,
                pairingCodeProvider = box1PairCode::get,
                pairingCodeSaver = box1PairCode::set,
                appliedRevisionProvider = box1Rev::get,
                appliedRevisionSaver = box1Rev::set,
                dispatcher = object : LanCommandDispatcher {
                    override fun onConfigUpdated(newConfig: AppConfig, connectNow: Boolean): CommandResult {
                        box1ConfigApplyCount.incrementAndGet()
                        box1Cfg.set(newConfig.copy(targetUrl = com.example.cardreader.lan.AppConfigStore.normalizeTargetUrl(newConfig.targetUrl)))
                        return CommandResult(true, "Box1ConfigUpdated(connectNow=$connectNow)")
                    }
                    override fun onActionRequested(action: String, payload: JSONObject): CommandResult {
                        box1LastAction.set("$action:${payload.optString("route", payload.optString("key", ""))}")
                        return CommandResult(true, "Box1Action:$action")
                    }
                    override fun onCardScanRequested(cardCode: String, submit: Boolean): CommandResult {
                        box1LastCard.set("$cardCode:$submit")
                        return CommandResult(true, "Box1Scanned:$cardCode")
                    }
                },
                screenshotProvider = { fakeJpeg },
                enableUdpLanBeaconDiscovery = false,
                allowLoopbackForTest = true
            )
            box1Client.start()

            val box2Cfg = AtomicReference(
                AppConfig(
                    deviceId = "donghung02",
                    deviceName = "TV Box Cổng Phụ",
                    schoolGroup = "Trường TH Đông Hưng",
                    centralServerUrl = baseUrl
                )
            )
            val box2Token = AtomicReference("tok_donghung_99887766554433221100")
            val box2PairCode = AtomicReference("719-304")
            val box2Rev = AtomicReference(0)
            val box2LastAction = AtomicReference("")
            val box2LastCard = AtomicReference("")

            fun createBox2Client() = com.example.cardreader.lan.CentralServerClient(
                configProvider = box2Cfg::get,
                configSaver = { box2Cfg.set(it); it },
                deviceTokenProvider = box2Token::get,
                deviceTokenSaver = box2Token::set,
                pairingCodeProvider = box2PairCode::get,
                pairingCodeSaver = box2PairCode::set,
                appliedRevisionProvider = box2Rev::get,
                appliedRevisionSaver = box2Rev::set,
                dispatcher = object : LanCommandDispatcher {
                    override fun onConfigUpdated(newConfig: AppConfig, connectNow: Boolean): CommandResult {
                        box2Cfg.set(newConfig)
                        return CommandResult(true, "Box2ConfigUpdated")
                    }
                    override fun onActionRequested(action: String, payload: JSONObject): CommandResult {
                        box2LastAction.set(action)
                        return CommandResult(true, "Box2Action:$action")
                    }
                    override fun onCardScanRequested(cardCode: String, submit: Boolean): CommandResult {
                        box2LastCard.set("$cardCode:$submit")
                        return CommandResult(true, "Box2Scanned:$cardCode")
                    }
                },
                enableUdpLanBeaconDiscovery = false,
                allowLoopbackForTest = true
            )

            box2Client = createBox2Client()
            box2Client.start()

            // Chờ cả 2 TV Box báo danh lên Server Trung Tâm qua WebSocket
            val wsDeadline = System.currentTimeMillis() + 6_000L
            var onlineBoxes = 0
            while (System.currentTimeMillis() < wsDeadline) {
                val (c, ov) = adminGetJson("/api/admin/overview")
                if (c == 200) {
                    onlineBoxes = ov.getJSONObject("summary").getInt("onlineDevices")
                    if (onlineBoxes == 2) break
                }
                Thread.sleep(120L)
            }
            assertEquals("Server Trung Tâm phải nhận đủ cả 2 TV Box từ 2 trường khác nhau", 2, onlineBoxes)

            // 5. Quản trị viên ngồi ở nhà đẩy cấu hình tài khoản & đổi domain sang paluzz.com cho Box 1
            val (cfgCode, cfgResp) = adminPost(
                "/api/admin/devices/thankhe01/config",
                JSONObject().apply {
                    put("username", "quetthe_thankhe")
                    put("password", "TopSecretSchoolPass#99")
                    put("targetUrl", "https://paluzz.com")
                    put("autoRouteAfterLogin", "/tin-hieu-toan-truong")
                    put("connectNow", true)
                }
            )
            assertEquals(200, cfgCode)
            assertTrue(cfgResp.getBoolean("pushedLive"))

            val syncDeadline = System.currentTimeMillis() + 4_000L
            while (System.currentTimeMillis() < syncDeadline && box1Rev.get() < 1) {
                Thread.sleep(80L)
            }
            assertEquals(1, box1Rev.get())
            assertEquals("quetthe_thankhe", box1Cfg.get().username)
            assertEquals("TopSecretSchoolPass#99", box1Cfg.get().password)
            assertEquals("https://paluzz.com", box1Cfg.get().targetUrl)
            assertEquals("/tin-hieu-toan-don-vi", box1Cfg.get().autoRouteAfterLogin)

            // Kiểm tra /api/admin/overview tuyệt đối không rò rỉ mật khẩu trường học
            val (_, ovAfterCfg) = adminGetJson("/api/admin/overview")
            assertFalse(ovAfterCfg.toString().contains("TopSecretSchoolPass#99"))

            // 6. Điều khiển trực tiếp từ nhà: Chuyển trang hiển thị, phím Remote và Quẹt thẻ thử từ xa (nhận ACK tức thì!)
            val (cmdCode, cmdResp) = adminPost(
                "/api/admin/devices/thankhe01/command",
                JSONObject().apply {
                    put("commandType", "action")
                    put("payload", JSONObject().put("action", "key").put("payload", JSONObject().put("key", "ENTER")))
                }
            )
            assertEquals(200, cmdCode)
            assertTrue(cmdResp.getBoolean("ok"))
            assertEquals("key:ENTER", box1LastAction.get())

            val (cardCode, _) = adminPost(
                "/api/admin/devices/thankhe01/command",
                JSONObject().apply {
                    put("commandType", "card_scan")
                    put("payload", JSONObject().put("cardCode", "0026991122").put("submit", true))
                }
            )
            assertEquals(200, cardCode)
            assertEquals("0026991122:true", box1LastCard.get())

            // 7. Xem hình ảnh trực tiếp màn hình TV từ nhà (On-Demand Screenshot Streaming)
            adminPost("/api/admin/devices/thankhe01/watch", JSONObject())
            var receivedShot: ByteArray? = null
            val shotDeadline = System.currentTimeMillis() + 4_000L
            while (System.currentTimeMillis() < shotDeadline) {
                val shotConn = (URL("$baseUrl/api/admin/devices/thankhe01/screenshot").openConnection() as HttpURLConnection).apply {
                    setRequestProperty("Authorization", "Bearer $adminToken")
                }
                if (shotConn.responseCode == 200) {
                    receivedShot = shotConn.inputStream.readBytes()
                    break
                }
                Thread.sleep(150L)
            }
            assertNotNull("Quản trị viên ở nhà phải nhận được khung hình JPEG trực tiếp từ TV Box", receivedShot)
            assertArrayEquals(fakeJpeg, receivedShot)

            // 8. Kiểm chứng Desired-State & Hàng đợi lệnh khi Box 2 ở trường đang TẮT ĐIỆN / MẤT MẠNG:
            box2Client.stop()
            Thread.sleep(250L)

            val (offlineCfgCode, offlineCfgResp) = adminPost(
                "/api/admin/devices/donghung02/config",
                JSONObject().apply {
                    put("username", "tk_donghung_moi")
                    put("password", "MatKhauMoi2026")
                    put("connectNow", true)
                }
            )
            assertEquals(200, offlineCfgCode)
            assertFalse("Khi Box 2 đang tắt điện, pushedLive phải là false (lưu chờ đồng bộ)", offlineCfgResp.getBoolean("pushedLive"))

            val (offlineCmdCode, offlineCmdResp) = adminPost(
                "/api/admin/devices/donghung02/command",
                JSONObject().apply {
                    put("commandType", "action")
                    put("payload", JSONObject().put("action", "reload"))
                }
            )
            assertEquals(200, offlineCmdCode)
            assertTrue("Lệnh gửi lúc Box tắt điện phải được xếp hàng đợi (queued = true)", offlineCmdResp.getBoolean("queued"))

            // Sáng hôm sau trường bật điện lại cho Box 2 -> tự động kéo cấu hình mới & chạy lệnh chờ ngay lập tức!
            box2Client = createBox2Client()
            box2Client.start()
            val wakeDeadline = System.currentTimeMillis() + 5_000L
            while (System.currentTimeMillis() < wakeDeadline && (box2Rev.get() < 1 || box2LastAction.get() != "reload")) {
                Thread.sleep(100L)
            }
            assertEquals("Box 2 bật điện lại phải tự nhận cấu hình mới đã lưu từ nhà", "tk_donghung_moi", box2Cfg.get().username)
            assertEquals("MatKhauMoi2026", box2Cfg.get().password)
            assertEquals("Box 2 bật điện lại phải tự thực thi lệnh chờ", "reload", box2LastAction.get())

            // 9. KIỂM CHỨNG SERVER TRUNG TÂM BỊ SẬP ĐỘT NGỘT (MẤT ĐIỆN / CRASH) RỒI HOẠT ĐỘNG LẠI:
            // 9a. Tạm dừng Box 2, xếp hàng 1 lệnh chờ xuống đĩa, rồi flush dữ liệu 2 lần để tạo bản sao .bak mới nhất
            box2Client.stop()
            Thread.sleep(200L)
            val (qBeforeCrashCode, qBeforeCrashResp) = adminPost(
                "/api/admin/devices/donghung02/command",
                JSONObject().apply {
                    put("commandType", "card_scan")
                    put("payload", JSONObject().put("cardCode", "0088776655").put("submit", true))
                }
            )
            assertEquals(200, qBeforeCrashCode)
            assertTrue(qBeforeCrashResp.getBoolean("queued"))
            // Gọi lưu cấu hình Server để đồng bộ cả file chính lẫn file dự phòng .bak xuống đĩa
            adminPost("/api/admin/server-settings", JSONObject().put("serverTitle", "Trung Tâm Kiosk 24/7"))
            adminPost("/api/admin/server-settings", JSONObject().put("serverTitle", "Trung Tâm Kiosk 24/7"))

            val applyCountBeforeServerCrash = box1ConfigApplyCount.get()

            // 9b. Đánh sập hoàn toàn tiến trình Server Trung Tâm + giả lập file DB chính bị hỏng dở do mất điện giữa chừng!
            proc.destroyForcibly()
            proc.waitFor(3, java.util.concurrent.TimeUnit.SECONDS)
            val dbMainFile = java.io.File(tempDataDir, "cardreader-central-db.json")
            val dbBakFile = java.io.File(tempDataDir, "cardreader-central-db.json.bak")
            assertTrue("Phải có bản sao lưu dự phòng .bak trên đĩa", dbBakFile.isFile && dbBakFile.length() > 50)
            dbMainFile.writeText("{\"corrupted_by_sudden_power_loss\":", Charsets.UTF_8)

            // Đợi TV Box 1 phát hiện Server đã sập và chuyển sang trạng thái hoạt động độc lập (STANDBY_RETRY)
            val disconnectDeadline = System.currentTimeMillis() + 4_500L
            while (System.currentTimeMillis() < disconnectDeadline && AppStateHub.getCentralSnapshot().connected) {
                Thread.sleep(100L)
            }
            assertFalse("Khi Server sập, trạng thái connected phải về false", AppStateHub.getCentralSnapshot().connected)
            assertTrue("Box 1 vẫn phải tiếp tục chạy bình thường", box1Client.isRunning())
            assertEquals("Cấu hình Box 1 phải giữ nguyên 100% khi Server sập", "quetthe_thankhe", box1Cfg.get().username)
            assertEquals("https://paluzz.com", box1Cfg.get().targetUrl)
            assertEquals(
                "Tuyệt đối không được reload hay ghi đè cấu hình trên TV Box khi Server bị sập",
                applyCountBeforeServerCrash,
                box1ConfigApplyCount.get()
            )

            // 9c. Khởi động lại Server Trung Tâm trên cùng cổng & thư mục dữ liệu
            proc = spawnCentralServerProcess()
            assertTrue("Server Trung Tâm phải tự khôi phục từ .bak và khởi động lại thành công", waitForServerHealth())
            adminToken = loginAsAdmin()

            // Chờ Box 1 (không hề bị khởi động lại!) tự động kết nối lại về Server Trung Tâm
            val reconnectDeadline = System.currentTimeMillis() + 7_000L
            var box1Reconnected = false
            while (System.currentTimeMillis() < reconnectDeadline) {
                val (rc, rov) = adminGetJson("/api/admin/overview")
                if (rc == 200) {
                    val devs = rov.optJSONArray("devices")
                    if (devs != null) {
                        for (i in 0 until devs.length()) {
                            val d = devs.getJSONObject(i)
                            if (d.optString("deviceId") == "thankhe01" && d.optBoolean("wsConnected")) {
                                box1Reconnected = true
                                break
                            }
                        }
                    }
                    if (box1Reconnected) break
                }
                Thread.sleep(150L)
            }
            assertTrue("Ngay khi Server hoạt động lại, TV Box 1 phải tự động kết nối lại từ xa mà không cần thao tác tại trường", box1Reconnected)
            assertEquals(
                "Khi nối lại mà cấu hình không đổi, không được reload trang Web đang quẹt thẻ trên TV Box",
                applyCountBeforeServerCrash,
                box1ConfigApplyCount.get()
            )

            // 9d. Ngay sau khi Server sống lại, điều khiển từ xa Box 1 hoạt động lại 100% tức thì!
            val (postCrashCmdCode, postCrashCmdResp) = adminPost(
                "/api/admin/devices/thankhe01/command",
                JSONObject().apply {
                    put("commandType", "card_scan")
                    put("payload", JSONObject().put("cardCode", "0026554433").put("submit", true))
                }
            )
            assertEquals(200, postCrashCmdCode)
            assertTrue(postCrashCmdResp.getBoolean("ok"))
            assertEquals("0026554433:true", box1LastCard.get())

            // 9e. Bật lại Box 2 -> lệnh đã xếp hàng TRƯỚC KHI Server sập vẫn được bảo toàn trên đĩa và thực thi ngay!
            box2Client = createBox2Client()
            box2Client.start()
            val postCrashQueueDeadline = System.currentTimeMillis() + 5_500L
            while (System.currentTimeMillis() < postCrashQueueDeadline && box2LastCard.get() != "0088776655:true") {
                Thread.sleep(100L)
            }
            assertEquals(
                "Lệnh chờ lưu trên Server trước lúc sập nguồn phải được khôi phục từ .bak và đẩy xuống Box 2 ngay khi nối lại",
                "0088776655:true",
                box2LastCard.get()
            )
        } finally {
            try { box1Client?.stop() } catch (_: Throwable) {}
            try { box2Client?.stop() } catch (_: Throwable) {}
            try { proc.destroyForcibly() } catch (_: Throwable) {}
            tempDataDir.deleteRecursively()
        }
    }

    @Test
    fun lanHttpServer_embeddedWebSocket_pushesHelloAndHandlesTwoWayRpcAndLiveBroadcast() {
        val cfgRef = AtomicReference(
            AppConfig(
                deviceId = "wsbox01",
                deviceName = "MN Thần Khê - Cổng 1",
                schoolGroup = "MN Thần Khê"
            )
        )
        val scannedCardRef = AtomicReference("")
        val server = LanHttpServer(
            port = 0,
            configProvider = cfgRef::get,
            dispatcher = object : LanCommandDispatcher {
                override fun onConfigUpdated(newConfig: AppConfig, connectNow: Boolean): CommandResult {
                    cfgRef.set(newConfig)
                    return CommandResult(true, "saved")
                }
                override fun onActionRequested(action: String, payload: JSONObject) = CommandResult(true, "action:$action")
                override fun onCardScanRequested(cardCode: String, submit: Boolean): CommandResult {
                    scannedCardRef.set("$cardCode:$submit")
                    return CommandResult(true, "Đã nhận mã thẻ $cardCode")
                }
            },
            assetLoader = { null },
            allowLoopbackPeersForTest = true
        )
        assertTrue(server.start())
        var rawSocket: java.net.Socket? = null
        try {
            rawSocket = java.net.Socket("127.0.0.1", server.boundPort).apply {
                soTimeout = 4000
                tcpNoDelay = true
            }
            val out = rawSocket.getOutputStream()
            val inp = java.io.BufferedInputStream(rawSocket.getInputStream())
            val wsHandshake = "GET /ws HTTP/1.1\r\n" +
                "Host: 127.0.0.1:${server.boundPort}\r\n" +
                "Upgrade: websocket\r\n" +
                "Connection: Upgrade\r\n" +
                "Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n" +
                "Sec-WebSocket-Version: 13\r\n\r\n"
            out.write(wsHandshake.toByteArray(Charsets.US_ASCII))
            out.flush()

            // Đọc header HTTP 101 Switching Protocols
            val headerBuf = java.io.ByteArrayOutputStream()
            while (true) {
                val b = inp.read()
                assertTrue("Socket đóng sớm khi bắt tay WS", b != -1)
                headerBuf.write(b)
                val arr = headerBuf.toByteArray()
                val n = arr.size
                if (n >= 4 && arr[n - 4] == '\r'.code.toByte() && arr[n - 3] == '\n'.code.toByte() &&
                    arr[n - 2] == '\r'.code.toByte() && arr[n - 1] == '\n'.code.toByte()
                ) break
            }
            val headerStr = headerBuf.toString(Charsets.US_ASCII.name())
            assertTrue("Phải trả về 101 Switching Protocols: $headerStr", headerStr.contains("101 Switching Protocols"))

            fun readServerWsTextFrame(): JSONObject {
                while (true) {
                    val b0 = inp.read()
                    val b1 = inp.read()
                    assertTrue("WS EOF", b0 != -1 && b1 != -1)
                    val opcode = b0 and 0x0F
                    var len = b1 and 0x7F
                    if (len == 126) {
                        len = ((inp.read() and 0xFF) shl 8) or (inp.read() and 0xFF)
                    } else if (len == 127) {
                        var v = 0L
                        repeat(8) { v = (v shl 8) or (inp.read().toLong() and 0xFFL) }
                        len = v.toInt()
                    }
                    val buf = ByteArray(len)
                    var off = 0
                    while (off < len) {
                        val r = inp.read(buf, off, len - off)
                        assertTrue(r > 0)
                        off += r
                    }
                    if (opcode == 0x01) {
                        return JSONObject(String(buf, Charsets.UTF_8))
                    }
                }
            }

            fun sendMaskedClientWsText(json: JSONObject) {
                val payload = json.toString().toByteArray(Charsets.UTF_8)
                val mask = byteArrayOf(0x12, 0x34, 0x56, 0x78)
                out.write(0x81)
                if (payload.size <= 125) {
                    out.write(0x80 or payload.size)
                } else {
                    out.write(0x80 or 126)
                    out.write((payload.size ushr 8) and 0xFF)
                    out.write(payload.size and 0xFF)
                }
                out.write(mask)
                for (i in payload.indices) {
                    out.write(payload[i].toInt() xor mask[i and 3].toInt())
                }
                out.flush()
            }

            // 1. Phải nhận ngay gói hello kèm status và peers
            val helloMsg = readServerWsTextFrame()
            assertEquals("hello", helloMsg.optString("type"))
            assertEquals("MN Thần Khê - Cổng 1", helloMsg.getJSONObject("status").getJSONObject("app").optString("deviceName"))

            // 2. Gửi lệnh quẹt thẻ 2 chiều trực tiếp qua WebSocket (api_req -> api_res)
            sendMaskedClientWsText(
                JSONObject()
                    .put("type", "api_req")
                    .put("reqId", "ws_card_1")
                    .put("path", "/api/card-scan")
                    .put("payload", JSONObject().put("cardCode", "0099112233").put("submit", true))
            )
            var gotApiRes = false
            var tries1 = 0
            while (!gotApiRes && tries1++ < 3) {
                val frame = readServerWsTextFrame()
                if (frame.optString("type") == "api_res" && frame.optString("reqId") == "ws_card_1") {
                    assertEquals(200, frame.optInt("statusCode"))
                    assertTrue(frame.getJSONObject("data").optBoolean("ok"))
                    gotApiRes = true
                }
            }
            assertTrue("Phải nhận được api_res qua WebSocket", gotApiRes)
            assertEquals("0099112233:true", scannedCardRef.get())

            // 3. Khi trạng thái phần cứng thay đổi (VD: cắm thêm đầu đọc USB), Server tự động đẩy live_push qua WebSocket
            AppStateHub.updateWebView { it.copy(usbScannersCount = 4) }
            var gotLivePush = false
            var tries2 = 0
            while (!gotLivePush && tries2++ < 4) {
                val frame = readServerWsTextFrame()
                if (frame.optString("type") == "live_push") {
                    val scanners = frame.getJSONObject("status").getJSONObject("webview").optInt("usbScannersCount")
                    if (scanners == 4) {
                        gotLivePush = true
                    }
                }
            }
            assertTrue("Localhost WebSocket /ws phải tự động đẩy live_push khi số đầu đọc USB thay đổi", gotLivePush)
        } finally {
            try { rawSocket?.close() } catch (_: Throwable) {}
            server.stop()
        }
    }

    @Test
    fun lanTree_groupsMultipleMachinesAndMultipleSoftwaresOnSameLanAndSameHostIp() {
        AppStateHub.clearRemotePeersForTest()
        AppStateHub.deviceId = "crself01"
        AppStateHub.httpPort = 8686
        AppStateHub.updateNetwork {
            NetworkSnapshot(
                lanConnected = true,
                internetConnected = true,
                transport = "ETHERNET",
                lanIps = listOf("192.168.1.50"),
                mdnsRunning = true,
                httpRunning = true
            )
        }

        val selfCfg = AppConfig(
            deviceId = "crself01",
            deviceName = "Cổng Chính 1",
            schoolGroup = "MN Thần Khê",
            targetUrl = "https://dontrahs.com"
        )

        // 1. Cùng chiếc TV Box 192.168.1.50 chạy song song thêm phần mềm Paluzz Chấm Công cổng :8080
        val sameHostPaluzzJson = JSONObject()
            .put("ok", true)
            .put("app", "Paluzz")
            .put("appType", "PALUZZ")
            .put("softwareKey", "PALUZZ_DONTRA")
            .put("softwareLabel", "Paluzz Chấm Công • Đón trả HS")
            .put("deviceId", "crself01")
            .put("deviceName", "Cổng Chính 1")
            .put("schoolGroup", "MN Thần Khê")
            .put("ip", "192.168.1.50")
            .put("port", 8080)
            .put("attendanceRunning", true)
            .put("terminalsConnected", 2)
            .put("terminalsTotal", 2)
            .put("versionName", "2.15.0")

        val paluzzOnSameBox = PeerDeviceInfo.fromIdentityJson(
            json = sameHostPaluzzJson,
            fallbackIp = "192.168.1.50",
            fallbackPort = 8080
        )!!
        assertEquals("PALUZZ", paluzzOnSameBox.appType)
        assertFalse(paluzzOnSameBox.controllableInline)
        assertEquals("192.168.1.0/24", paluzzOnSameBox.lanSubnet)
        assertEquals("192.168.1.50", paluzzOnSameBox.hostNodeKey)
        AppStateHub.upsertPeer(paluzzOnSameBox)

        // 2. Máy lân cận 192.168.1.51 chạy CardReader hệ thống Điểm Danh (diemdanhhs.com)
        val neighborCrJson = JSONObject()
            .put("ok", true)
            .put("app", "CardReader")
            .put("deviceId", "crbox02")
            .put("deviceName", "Cổng Phụ 2")
            .put("schoolGroup", "MN Thần Khê")
            .put("ip", "192.168.1.51")
            .put("port", 8686)
            .put("targetUrl", "https://diemdanhhs.com")
            .put("versionName", "1.0.24")

        val neighborCr = PeerDeviceInfo.fromIdentityJson(
            json = neighborCrJson,
            fallbackIp = "192.168.1.51",
            fallbackPort = 8686
        )!!
        assertEquals("CARDREADER", neighborCr.appType)
        assertTrue(neighborCr.controllableInline)
        assertEquals("CARDREADER_DIEMDANH", neighborCr.resolvedSoftwareKey)
        AppStateHub.upsertPeer(neighborCr)

        // 3. Máy lân cận 192.168.1.40 (IP nhỏ hơn máy hiện tại!) nhưng chỉ chạy Paluzz :8080 -> không được giành quyền diemdanh.local của CardReader!
        val lowerIpPaluzz = PeerDeviceInfo.fromIdentityJson(
            json = JSONObject()
                .put("ok", true)
                .put("app", "Paluzz")
                .put("deviceId", "pzbox00")
                .put("deviceName", "Phòng Bảo Vệ")
                .put("ip", "192.168.1.40")
                .put("port", 8080),
            fallbackIp = "192.168.1.40",
            fallbackPort = 8080
        )!!
        AppStateHub.upsertPeer(lowerIpPaluzz)

        val snapshot = AppStateHub.getPeersSnapshot(selfCfg)
        assertEquals(4, snapshot.size)

        val sameHostProcesses = snapshot.filter { it.hostNodeKey == "192.168.1.50" }
        assertEquals("Máy 192.168.1.50 phải giữ nguyên vẹn cả 2 nhánh phần mềm CardReader :8686 và Paluzz :8080", 2, sameHostProcesses.size)
        assertTrue(sameHostProcesses.any { it.appType == "CARDREADER" && it.port == 8686 && it.isSelf })
        assertTrue(sameHostProcesses.any { it.appType == "PALUZZ" && it.port == 8080 && !it.isSelf })

        // Máy giữ diemdanh.local phải là crself01 (192.168.1.50), không phải Paluzz ở 192.168.1.40
        val coordinators = snapshot.filter { it.isCoordinator }
        assertEquals(1, coordinators.size)
        assertEquals("crself01", coordinators.first().deviceId)
    }

    @Test
    fun githubAutoUpdate_defaultsToAutoInstallAndParsesVersionJsonWithSha256() {
        val defaultCfg = AppConfig()
        assertTrue("autoCheckUpdate phải bật mặc định", defaultCfg.autoCheckUpdate)
        assertTrue("autoInstallUpdate phải bật mặc định để TV Box tự cập nhật từ GitHub", defaultCfg.autoInstallUpdate)

        val manifestJson = """
            {
              "versionCode": 10025,
              "versionName": "1.0.25",
              "apkUrl": "https://github.com/danhhoa20005/cardreader/releases/download/v1.0.25/CardReader_v1.0.25_LAN_8686.apk",
              "sha256": "a1b2c3d4e5f60718293a4b5c6d7e8f90123456789abcdef0123456789abcdef0",
              "notes": "Tự động cập nhật OTA từ GitHub"
            }
        """.trimIndent()
        val parsed = GithubReleaseParser.parseReleaseJson(manifestJson, "1.0.24")
        assertTrue(parsed.isNewer)
        assertEquals("1.0.25", parsed.versionTag)
        assertEquals("CardReader_v1.0.25_LAN_8686.apk", parsed.apkFileName)
        assertEquals(
            "a1b2c3d4e5f60718293a4b5c6d7e8f90123456789abcdef0123456789abcdef0",
            parsed.sha256
        )
    }

    @Test
    fun kioskOtaGuard_offlineCsvExport_andSafeConfigBackupRestore_handleAllEdgeCases() {
        // 1. READY_TO_INSTALL (đã tải sẵn APK trong cache) KHÔNG ĐƯỢC chặn Kiosk Watchdog nếu ai đó bấm nhầm nút Home
        assertTrue(
            KioskReliabilityPolicy.shouldTriggerKioskReturnToForeground(
                watchdogEnabled = true,
                currentScreen = com.example.cardreader.lan.ScreenType.BACKGROUND,
                backgroundDurationMs = 19_000L,
                updateStatus = com.example.cardreader.lan.UpdateStatus.READY_TO_INSTALL,
                systemFlowPauseUntilElapsedMs = 0L,
                nowElapsedMs = 80_000L
            )
        )
        // 2. INSTALLING / NEEDS_PERMISSION: nhường tối đa 120s, quá 120s không có người bấm Remote trên TV -> Kiosk Watchdog TỰ CỨU HỘ!
        assertFalse(
            KioskReliabilityPolicy.shouldTriggerKioskReturnToForeground(
                watchdogEnabled = true,
                currentScreen = com.example.cardreader.lan.ScreenType.BACKGROUND,
                backgroundDurationMs = 60_000L,
                updateStatus = com.example.cardreader.lan.UpdateStatus.NEEDS_PERMISSION,
                systemFlowPauseUntilElapsedMs = 0L,
                nowElapsedMs = 100_000L
            )
        )
        assertTrue(
            "Quá 120s hộp thoại cài đặt bị bỏ quên trên TV không có người trực -> phải kéo màn hình Đón Trả quay lại!",
            KioskReliabilityPolicy.shouldTriggerKioskReturnToForeground(
                watchdogEnabled = true,
                currentScreen = com.example.cardreader.lan.ScreenType.BACKGROUND,
                backgroundDurationMs = 125_000L,
                updateStatus = com.example.cardreader.lan.UpdateStatus.INSTALLING,
                systemFlowPauseUntilElapsedMs = 200_000L,
                nowElapsedMs = 130_000L
            )
        )

        // 3. Sao lưu từ Box A nạp sang Box B giữ nguyên deviceId riêng của Box B (chống nhân bản trùng ID!) + kiểm chứng API /api/offline-cards/csv & /api/backup/*
        val boxAConfig = AppConfig(
            deviceId = "boxaaa",
            deviceName = "MN Thần Khê - Cổng Chính",
            schoolGroup = "Trường MN Thần Khê",
            username = "tk_thankhe",
            password = "Secret123",
            targetUrl = "https://diemdanhhs.com",
            autoRouteAfterLogin = "/check-in-out"
        )
        val backupJson = AppStateHub.buildConfigBackupJson(boxAConfig, setOf("192.168.1.88:8686"))

        val boxBState = java.util.concurrent.atomic.AtomicReference(
            AppConfig(deviceId = "boxbbb", deviceName = "TV Box Đón Trả")
        )
        val savedManualPeers = java.util.concurrent.atomic.AtomicReference<Set<String>>(emptySet())
        val sampleOfflineCards = listOf(
            PendingOfflineCard("0012345678", 1, "Máy quét #1", 10, 1_766_300_000_000L, 1L)
        )

        val server = com.example.cardreader.lan.LanHttpServer(
            port = 0,
            configProvider = boxBState::get,
            dispatcher = object : com.example.cardreader.lan.LanCommandDispatcher {
                override fun onConfigUpdated(newConfig: AppConfig, connectNow: Boolean) =
                    com.example.cardreader.lan.CommandResult(true, "OK").also { boxBState.set(newConfig) }
                override fun onActionRequested(action: String, payload: JSONObject) =
                    com.example.cardreader.lan.CommandResult(true, action)
                override fun onCardScanRequested(cardCode: String, submit: Boolean) =
                    com.example.cardreader.lan.CommandResult(true, cardCode)
            },
            assetLoader = { null },
            manualPeersProvider = savedManualPeers::get,
            manualPeersSaver = savedManualPeers::set,
            offlineCardsProvider = { sampleOfflineCards }
        )
        assertTrue(server.start())
        try {
            val base = "http://127.0.0.1:${server.boundPort}"
            val csvText = java.net.URL("$base/api/offline-cards/csv").readText(Charsets.UTF_8)
            assertTrue(csvText.contains("0012345678"))
            assertTrue(csvText.contains("Máy quét #1"))

            val importConn = (java.net.URL("$base/api/backup/import").openConnection() as java.net.HttpURLConnection).apply {
                requestMethod = "POST"
                doOutput = true
                setRequestProperty("Content-Type", "application/json")
                outputStream.use {
                    it.write(JSONObject().put("backup", backupJson).toString().toByteArray(Charsets.UTF_8))
                }
            }
            assertEquals(200, importConn.responseCode)
            assertEquals("Phải bảo toàn deviceId riêng của Box B để không xung đột mạng!", "boxbbb", boxBState.get().deviceId)
            assertEquals("tk_thankhe", boxBState.get().username)
            assertEquals("https://diemdanhhs.com", boxBState.get().targetUrl)
            assertTrue(savedManualPeers.get().contains("192.168.1.88:8686"))
        } finally {
            server.stop()
        }

        // 4. Kiểm chứng TlsCompatHelper (gộp System CAs + Let's Encrypt ISRG Root X1 + ưu tiên IPv4) & dọn cache OTA bảo toàn APK chờ cài
        val sslFactory = com.example.cardreader.lan.TlsCompatHelper.getSocketFactory()
        assertNotNull(sslFactory)
        val loAddrs = com.example.cardreader.lan.TlsCompatHelper.resolveAddressesIpv4First("127.0.0.1")
        assertTrue(loAddrs.isNotEmpty() && loAddrs.first() is java.net.Inet4Address)

        val tmpCacheRoot = java.nio.file.Files.createTempDirectory("cr_ota_cleanup_test").toFile()
        try {
            val updatesDir = java.io.File(tmpCacheRoot, "updates").apply { mkdirs() }
            val readyApk = java.io.File(updatesDir, "cardreader-github-update.apk").apply {
                writeText("ready-apk")
                setLastModified(System.currentTimeMillis() - 12L * 3600_000L)
            }
            val stalePart = java.io.File(updatesDir, "downloading-update.apk.part").apply {
                writeText("stale-part")
                setLastModified(System.currentTimeMillis() - 12L * 3600_000L)
            }
            val deletedWhileReady = KioskReliabilityPolicy.cleanupStaleCachedApks(
                cacheDirs = listOf(tmpCacheRoot),
                maxAgeMs = 3600_000L,
                preserveReadyApk = true
            )
            assertEquals(1, deletedWhileReady)
            assertTrue("Phải giữ nguyên gói APK đã tải sẵn khi trạng thái là READY_TO_INSTALL", readyApk.exists())
            assertFalse("Phải dọn sạch file .part tải dở cũ", stalePart.exists())

            val deletedAfterIdle = KioskReliabilityPolicy.cleanupStaleCachedApks(
                cacheDirs = listOf(tmpCacheRoot),
                maxAgeMs = 3600_000L,
                preserveReadyApk = false
            )
            assertEquals(1, deletedAfterIdle)
            assertFalse(readyApk.exists())
        } finally {
            tmpCacheRoot.deleteRecursively()
        }
    }

    @Test
    fun centralClient_smartUrlNormalization_mdnsDiscovery_wsFragmentation_andCmisServerE2e() {
        // 1. Chuẩn hóa URL thông minh cho cả tên miền Internet (cmis.io.vn) và mạng LAN (cmis.local / IP)
        assertEquals(
            "https://cmis.io.vn",
            com.example.cardreader.lan.AppConfigStore.normalizeCentralServerUrl("cmis.io.vn")
        )
        assertEquals(
            "https://cmis.io.vn",
            com.example.cardreader.lan.AppConfigStore.normalizeCentralServerUrl("wss://cmis.io.vn/ws/device?box=1")
        )
        assertEquals(
            "http://cmis.local:9090",
            com.example.cardreader.lan.AppConfigStore.normalizeCentralServerUrl("cmis.local")
        )
        assertEquals(
            "http://192.168.1.28:9090",
            com.example.cardreader.lan.AppConfigStore.normalizeCentralServerUrl("192.168.1.28")
        )
        assertEquals(
            "http://cmis.local:9090, https://cmis.io.vn",
            com.example.cardreader.lan.AppConfigStore.normalizeCentralServerUrl("cmis.local; cmis.io.vn/")
        )

        // 2. Truy vấn & giải mã phản hồi mDNS cmis.local -> IP LAN Server
        val mdnsQuery = com.example.cardreader.lan.CentralServerClient.buildMdnsCentralServerQueryPacket(0x434D)
        assertTrue(mdnsQuery.size >= 28)
        val fakeMdnsAnswer = ByteArrayOutputStream().apply {
            val dos = DataOutputStream(this)
            dos.writeShort(0x434D)
            dos.writeShort(0x8400) // QR=1, AA=1
            dos.writeShort(0)      // QD=0
            dos.writeShort(1)      // AN=1
            dos.writeShort(0)
            dos.writeShort(0)
            dos.writeByte(4); dos.write("cmis".toByteArray(Charsets.UTF_8))
            dos.writeByte(5); dos.write("local".toByteArray(Charsets.UTF_8))
            dos.writeByte(0)
            dos.writeShort(1)      // TYPE A
            dos.writeShort(0x8001) // CLASS IN + flush
            dos.writeInt(120)      // TTL
            dos.writeShort(4)      // RDLENGTH 4
            dos.write(byteArrayOf(192.toByte(), 168.toByte(), 1.toByte(), 28.toByte()))
            dos.flush()
        }.toByteArray()
        assertEquals(
            "192.168.1.28",
            com.example.cardreader.lan.CentralServerClient.parseMdnsCentralServerIpv4(fakeMdnsAnswer, 0, fakeMdnsAnswer.size)
        )

        // 3. Kiểm chứng ghép mảnh khung WebSocket RFC 6455 (FIN=0 + opcode=0x00) & Redirect HTTP 307 -> WS thật
        val fragReceived = AtomicReference<String>("")
        val wsTestServer = java.net.ServerSocket(0)
        val redirectServer = java.net.ServerSocket(0)
        val wsThread = Thread {
            try {
                wsTestServer.soTimeout = 5000
                val sock = wsTestServer.accept()
                sock.use { s ->
                    val inp = s.getInputStream()
                    val out = s.getOutputStream()
                    val hdr = ByteArrayOutputStream()
                    while (true) {
                        val b = inp.read()
                        if (b == -1) break
                        hdr.write(b)
                        val arr = hdr.toByteArray()
                        val n = arr.size
                        if (n >= 4 && arr[n - 4] == '\r'.code.toByte() && arr[n - 2] == '\r'.code.toByte()) break
                    }
                    val reqLines = hdr.toString(Charsets.ISO_8859_1.name()).split("\r\n")
                    val key = reqLines.first { it.startsWith("Sec-WebSocket-Key:", true) }.substringAfter(':').trim()
                    val accept = com.example.cardreader.lan.CentralServerClient.encodeBase64(
                        java.security.MessageDigest.getInstance("SHA-1")
                            .digest((key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11").toByteArray(Charsets.US_ASCII))
                    )
                    out.write("HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: $accept\r\n\r\n".toByteArray(Charsets.US_ASCII))
                    out.flush()

                    // Gửi gói command cắt làm 2 mảnh RFC 6455 (FIN=0 opcode=0x01, xen Ping 0x09 ở giữa, rồi FIN=1 opcode=0x00)
                    val fullJson = """{"type":"command","command":{"cmdId":"frag_1","commandType":"tap","payload":{"nx":0.4,"ny":0.6}}}""".toByteArray(Charsets.UTF_8)
                    val part1 = fullJson.copyOfRange(0, 35)
                    val part2 = fullJson.copyOfRange(35, fullJson.size)
                    out.write(byteArrayOf(0x01, part1.size.toByte())) // FIN=0, opcode=Text
                    out.write(part1)
                    out.write(byteArrayOf(0x89.toByte(), 0x02, 'O'.code.toByte(), 'K'.code.toByte())) // Interleaved Ping
                    out.write(byteArrayOf(0x80.toByte(), part2.size.toByte())) // FIN=1, opcode=Continuation
                    out.write(part2)
                    out.flush()
                    Thread.sleep(500L)
                }
            } catch (_: Throwable) {}
        }.apply { isDaemon = true; start() }

        val redirectThread = Thread {
            try {
                redirectServer.soTimeout = 5000
                redirectServer.accept().use { s ->
                    val inp = s.getInputStream()
                    val hdr = ByteArrayOutputStream()
                    while (true) {
                        val b = inp.read()
                        if (b == -1) break
                        hdr.write(b)
                        val arr = hdr.toByteArray()
                        val n = arr.size
                        if (n >= 4 && arr[n - 4] == '\r'.code.toByte() && arr[n - 2] == '\r'.code.toByte()) break
                    }
                    val resp = "HTTP/1.1 307 Temporary Redirect\r\nLocation: http://127.0.0.1:${wsTestServer.localPort}/ws/device\r\nConnection: close\r\n\r\n"
                    s.getOutputStream().write(resp.toByteArray(Charsets.US_ASCII))
                    s.getOutputStream().flush()
                }
            } catch (_: Throwable) {}
        }.apply { isDaemon = true; start() }

        val fragCfg = AtomicReference(
            AppConfig(
                deviceId = "crfrag01",
                deviceName = "Box Test Fragment",
                centralServerUrl = "http://127.0.0.1:${redirectServer.localPort}"
            )
        )
        val fragClient = com.example.cardreader.lan.CentralServerClient(
            configProvider = fragCfg::get,
            configSaver = { fragCfg.set(it); it },
            deviceTokenProvider = { "tok_frag_0123456789abcdef0123456789" },
            deviceTokenSaver = {},
            pairingCodeProvider = { "123-456" },
            pairingCodeSaver = {},
            appliedRevisionProvider = { 0 },
            appliedRevisionSaver = {},
            dispatcher = object : LanCommandDispatcher {
                override fun onConfigUpdated(newConfig: AppConfig, connectNow: Boolean) = CommandResult(true, "ok")
                override fun onActionRequested(action: String, payload: JSONObject): CommandResult {
                    fragReceived.set("$action:${payload.optDouble("nx")}:${payload.optDouble("ny")}")
                    return CommandResult(true, "tapped")
                }
                override fun onCardScanRequested(cardCode: String, submit: Boolean) = CommandResult(true, "ok")
            },
            screenshotProvider = { null },
            enableUdpLanBeaconDiscovery = false,
            allowLoopbackForTest = true
        )
        try {
            fragClient.start()
            val deadline = System.currentTimeMillis() + 5_000L
            while (System.currentTimeMillis() < deadline && fragReceived.get().isEmpty()) {
                Thread.sleep(60L)
            }
            assertEquals("Phải tự nâng cấp qua Redirect 307 và ghép mảnh RFC 6455 chuẩn xác", "tap:0.4:0.6", fragReceived.get())
        } finally {
            fragClient.stop()
            runCatching { wsTestServer.close() }
            runCatching { redirectServer.close() }
            wsThread.join(1000)
            redirectThread.join(1000)
        }

        // 4. Kiểm thử End-to-End thật giữa CentralServerClient (CardReader) và cardreader-central-server.js (CMIS v2.1.1)
        val serverScript = listOf(
            java.io.File("../Server_TrungTam/cardreader-central-server.js"),
            java.io.File("../../Server_TrungTam/cardreader-central-server.js"),
            java.io.File("../central_server/cardreader-central-server.js"),
            java.io.File("central_server/cardreader-central-server.js")
        ).firstOrNull { it.exists() }?.canonicalFile
        assertNotNull("Phải tìm thấy cardreader-central-server.js để chạy E2E", serverScript)

        val freePort = java.net.ServerSocket(0).use { it.localPort }
        val tempDir = java.nio.file.Files.createTempDirectory("cr_cmis_e2e_").toFile()
        var proc: Process? = null
        val executedActions = java.util.concurrent.CopyOnWriteArrayList<String>()
        val boxCfg = AtomicReference(
            AppConfig(
                deviceId = "cre2e01",
                deviceName = "TV Box Cổng Trường E2E",
                schoolGroup = "Trường TH Thần Khê",
                username = "thankhe",
                password = "pw",
                centralServerUrl = "127.0.0.1:$freePort"
            )
        )
        val tokRef = AtomicReference("abcdef0123456789abcdef0123456789abcdef01")
        val pairRef = AtomicReference("777-888")
        val revRef = AtomicReference(0)
        val e2eClient = com.example.cardreader.lan.CentralServerClient(
            configProvider = boxCfg::get,
            configSaver = { boxCfg.set(it); it },
            deviceTokenProvider = tokRef::get,
            deviceTokenSaver = tokRef::set,
            pairingCodeProvider = pairRef::get,
            pairingCodeSaver = pairRef::set,
            appliedRevisionProvider = revRef::get,
            appliedRevisionSaver = revRef::set,
            dispatcher = object : LanCommandDispatcher {
                override fun onConfigUpdated(newConfig: AppConfig, connectNow: Boolean): CommandResult {
                    boxCfg.set(newConfig)
                    return CommandResult(true, "saved")
                }
                override fun onActionRequested(action: String, payload: JSONObject): CommandResult {
                    val key = payload.optString("key", "")
                    executedActions.add(if (key.isNotEmpty()) "$action:$key" else action)
                    return CommandResult(true, "done:$action")
                }
                override fun onCardScanRequested(cardCode: String, submit: Boolean) = CommandResult(true, "scanned:$cardCode")
                override fun onUpdateCheckRequested(repoOverride: String): CommandResult {
                    executedActions.add("update_check:$repoOverride")
                    return CommandResult(true, "checking")
                }
            },
            screenshotProvider = { byteArrayOf(0xFF.toByte(), 0xD8.toByte(), 0xFF.toByte(), 0xD9.toByte()) },
            enableUdpLanBeaconDiscovery = false,
            allowLoopbackForTest = true
        )
        try {
            proc = ProcessBuilder("node", serverScript!!.absolutePath).apply {
                environment()["PORT"] = freePort.toString()
                environment()["HOST"] = "127.0.0.1"
                environment()["CARDREADER_DATA_DIR"] = tempDir.absolutePath
                environment()["CR_NO_SUPERVISOR"] = "1"
                environment()["CR_DISABLE_MDNS"] = "1"
                environment()["PUBLIC_SERVER_URL"] = ""
                environment()["CLOUDFLARE_TUNNEL_TOKEN"] = ""
                redirectErrorStream(true)
            }.start()

            val healthDeadline = System.currentTimeMillis() + 8_000L
            var serverReady = false
            while (System.currentTimeMillis() < healthDeadline) {
                if (runCatching { (URL("http://127.0.0.1:$freePort/api/health").openConnection() as HttpURLConnection).responseCode == 200 }.getOrDefault(false)) {
                    serverReady = true
                    break
                }
                Thread.sleep(80L)
            }
            assertTrue("CMIS Central Server phải khởi động thành công", serverReady)

            // Đăng nhập Admin trước rồi chờ Box cre2e01 đăng ký hoàn tất vào danh sách thiết bị trên Server
            val loginConn = (URL("http://127.0.0.1:$freePort/api/auth/login").openConnection() as HttpURLConnection).apply {
                requestMethod = "POST"
                doOutput = true
                setRequestProperty("Content-Type", "application/json")
                outputStream.use { it.write("""{"username":"admin","password":"admin123"}""".toByteArray()) }
            }
            val adminToken = JSONObject(loginConn.inputStream.bufferedReader().readText()).getString("token")

            AppStateHub.setAccessibilityEnabledState(true, notify = false)
            AppStateHub.setSystemHomeState(defaultHome = true, aliasEnabled = true, notify = false)
            e2eClient.start()
            val wsDeadline = System.currentTimeMillis() + 8_000L
            var deviceRegisteredOnServer = false
            while (System.currentTimeMillis() < wsDeadline) {
                val registered = runCatching {
                    val c = (URL("http://127.0.0.1:$freePort/api/devices").openConnection() as HttpURLConnection).apply {
                        requestMethod = "GET"
                        setRequestProperty("Authorization", "Bearer $adminToken")
                    }
                    c.responseCode == 200 && c.inputStream.bufferedReader().readText().contains("cre2e01")
                }.getOrDefault(false)
                if (registered && AppStateHub.getCentralSnapshot().connected) {
                    deviceRegisteredOnServer = true
                    break
                }
                Thread.sleep(80L)
            }
            assertTrue("CardReader cre2e01 phải kết nối WebSocket & đăng ký thành công trên CMIS Server", deviceRegisteredOnServer)

            for (actBody in listOf(
                """{"action":"tap","x":0.3,"y":0.7}""",
                """{"action":"home"}""",
                """{"action":"back"}""",
                """{"action":"relogin"}""",
                """{"action":"check_update"}""",
                """{"action":"reboot_device"}"""
            )) {
                val cmdConn = (URL("http://127.0.0.1:$freePort/api/devices/cre2e01/commands").openConnection() as HttpURLConnection).apply {
                    requestMethod = "POST"
                    doOutput = true
                    setRequestProperty("Content-Type", "application/json")
                    setRequestProperty("Authorization", "Bearer $adminToken")
                    outputStream.use { it.write(actBody.toByteArray()) }
                }
                assertEquals(200, cmdConn.responseCode)
                val cmdJson = JSONObject(cmdConn.inputStream.bufferedReader().readText())
                assertTrue(cmdJson.optBoolean("ok"))
                assertEquals("Lệnh $actBody phải hoàn tất done", "done", cmdJson.getJSONObject("command").getString("status"))
            }
            assertTrue(executedActions.contains("tap"))
            assertTrue(executedActions.contains("key:HOME"))
            assertTrue(executedActions.contains("key:BACK"))
            assertTrue(executedActions.contains("relogin"))
            assertTrue(executedActions.contains("reboot_device"))
            assertTrue(executedActions.any { it.startsWith("update_check:__AUTO_INSTALL_TRUE__") })
        } finally {
            e2eClient.stop()
            runCatching {
                proc?.destroy()
                if (proc?.waitFor(3, java.util.concurrent.TimeUnit.SECONDS) == false) proc.destroyForcibly()
            }
            runCatching { tempDir.deleteRecursively() }
        }
    }

    @Test
    fun zeroTouchEcosystemAndZeroAnimationLiteMode_worksOutOfTheBox() {
        assertEquals("https://cmis.io.vn", com.example.cardreader.lan.LanConstants.DEFAULT_ECOSYSTEM_CENTRAL_URL)
        assertEquals(8, com.example.cardreader.lan.LanConstants.DEFAULT_COUNTDOWN_SECONDS)
        assertTrue(com.example.cardreader.lan.AppConfigStore.isExplicitLanOnlyServerSetting("local"))
        assertTrue(com.example.cardreader.lan.AppConfigStore.isExplicitLanOnlyServerSetting("LAN"))
        assertFalse(com.example.cardreader.lan.AppConfigStore.isExplicitLanOnlyServerSetting(""))

        val cfgRef = AtomicReference(AppConfig(deviceId = "zt01", centralServerUrl = ""))
        val zeroTouchClient = com.example.cardreader.lan.CentralServerClient(
            configProvider = cfgRef::get,
            configSaver = { cfgRef.set(it); it },
            deviceTokenProvider = { "tok_zt01" },
            deviceTokenSaver = {},
            pairingCodeProvider = { "123-456" },
            pairingCodeSaver = {},
            appliedRevisionProvider = { 0 },
            appliedRevisionSaver = {},
            dispatcher = object : LanCommandDispatcher {
                override fun onConfigUpdated(newConfig: AppConfig, connectNow: Boolean) = CommandResult(true, "ok")
                override fun onActionRequested(action: String, payload: JSONObject) = CommandResult(true, "ok")
                override fun onCardScanRequested(cardCode: String, submit: Boolean) = CommandResult(true, "ok")
            },
            enableUdpLanBeaconDiscovery = false,
            allowLoopbackForTest = false,
            enableDefaultCloudFallback = true
        )
        assertEquals(
            "Khi để trống URL Server, Box mới phải tự kết nối hệ sinh thái https://cmis.io.vn (Zero-Touch)",
            listOf("https://cmis.io.vn"),
            zeroTouchClient.resolveCandidateServerUrls()
        )
        cfgRef.set(cfgRef.get().copy(centralServerUrl = "local"))
        assertTrue(
            "Khi đặt 'local' tường minh, Box chỉ nghe mạng LAN nội bộ, không tự gọi Cloud",
            zeroTouchClient.resolveCandidateServerUrls().isEmpty()
        )

        val liteCssScript = WebAutomationScripts.buildZeroAnimationLiteModeScript()
        assertTrue(liteCssScript.contains("__cr_zero_anim_lite"))
        assertTrue(liteCssScript.contains("animation-duration:0.001ms !important"))
        assertTrue(liteCssScript.contains("backdrop-filter:none !important"))

        // Kiểm chứng thẩm định PKIX tại mốc giờ mạng chuẩn cho trường hợp TV Box mất pin CMOS (1970)
        val kpg = java.security.KeyPairGenerator.getInstance("RSA").apply { initialize(2048) }
        assertNotNull(kpg)
        assertTrue(com.example.cardreader.lan.TlsCompatHelper.SAFE_MIN_VALID_CLOCK_MS >= 1_735_689_600_000L)

        // Kiểm chứng tự động nhận diện nút "Cập nhật" và chặn tuyệt đối nút "Hủy / Huỷ" trên hộp thoại TV Box
        assertTrue(CardReaderAccessibilityService.isPositiveLabelMatch("Cập nhật"))
        assertTrue(CardReaderAccessibilityService.isPositiveLabelMatch("CẬP NHẬT"))
        assertTrue(CardReaderAccessibilityService.isPositiveLabelMatch("Cài đặt"))
        assertTrue(CardReaderAccessibilityService.isPositiveLabelMatch("Update"))
        assertTrue(CardReaderAccessibilityService.isPositiveLabelMatch("Mở"))
        assertFalse(CardReaderAccessibilityService.isPositiveLabelMatch("Hủy"))
        assertFalse(CardReaderAccessibilityService.isPositiveLabelMatch("Huỷ"))
        assertFalse(CardReaderAccessibilityService.isPositiveLabelMatch("Cancel"))
        assertFalse(CardReaderAccessibilityService.isPositiveLabelMatch("Gỡ cài đặt"))

        // Kiểm chứng tên miền Localhost định danh riêng theo mã ID 002 và tên TV Box
        val uniqueIdHost = com.example.cardreader.lan.LanHostIdentity.buildShortIdLocalHostname(
            assignedShortId = "002",
            deviceName = "Cổng Chính",
            fallbackUniqueHost = "diemdanh-cong-chinh-abc"
        )
        assertEquals("id-002-cong-chinh.local", uniqueIdHost)
        val labelsWithSid = com.example.cardreader.lan.LanHostIdentity.buildResponderHostLabels(
            deviceName = "Cổng Chính",
            deviceId = "aabbcc11",
            assignedShortId = "002",
            claimSharedHost = false
        )
        assertTrue(labelsWithSid.contains("id-002-cong-chinh"))
        assertTrue(labelsWithSid.contains("id-002"))

        // Kiểm chứng bộ lọc nhận diện nút Khởi động lại hệ thống và chặn tuyệt đối Tắt nguồn / Khôi phục gốc
        assertTrue(com.example.cardreader.lan.SystemRebootAndBootBridge.isRebootMenuPositiveLabel("Khởi động lại"))
        assertTrue(com.example.cardreader.lan.SystemRebootAndBootBridge.isRebootMenuPositiveLabel("Restart"))
        assertTrue(com.example.cardreader.lan.SystemRebootAndBootBridge.isRebootMenuPositiveLabel("Reboot"))
        assertTrue(com.example.cardreader.lan.SystemRebootAndBootBridge.isRebootMenuPositiveLabel("Reset"))
        assertFalse(com.example.cardreader.lan.SystemRebootAndBootBridge.isRebootMenuPositiveLabel("Tắt nguồn"))
        assertFalse(com.example.cardreader.lan.SystemRebootAndBootBridge.isRebootMenuPositiveLabel("Power off"))
        assertFalse(com.example.cardreader.lan.SystemRebootAndBootBridge.isRebootMenuPositiveLabel("Khôi phục cài đặt gốc"))
        assertTrue(com.example.cardreader.lan.SystemRebootAndBootBridge.isRebootConfirmDialogLabel("OK", windowHasRebootContext = true))
        assertFalse(com.example.cardreader.lan.SystemRebootAndBootBridge.isRebootConfirmDialogLabel("OK", windowHasRebootContext = false))

        // Kiểm chứng Khôi phục gốc App xóa tài khoản trường cũ nhưng bảo toàn 100% định danh Box & kết nối Web Tổng
        val beforeResetCfg = AppConfig(
            username = "mn_thankhe",
            password = "secret_password",
            targetUrl = "https://paluzz.com",
            autoRouteAfterLogin = "/tin-hieu-toan-don-vi",
            schoolGroup = "Xã Thần Khê",
            adminPin = "8899",
            deviceId = "hw8899aa",
            deviceName = "TV Box Cổng Chính",
            mdnsAlias = "id-001-cong-chinh",
            centralServerUrl = "https://cmis.io.vn",
            centralEnrollmentKey = "enr_key_01"
        )
        val afterResetCfg = com.example.cardreader.lan.SystemRebootAndBootBridge.buildFactoryResetPreservingCentralConfig(beforeResetCfg)
        assertFalse(afterResetCfg.hasCredentials)
        assertEquals("", afterResetCfg.username)
        assertEquals("", afterResetCfg.password)
        assertEquals("", afterResetCfg.schoolGroup)
        assertEquals("", afterResetCfg.adminPin)
        assertEquals("https://dontrahs.com", afterResetCfg.targetUrl)
        assertEquals("hw8899aa", afterResetCfg.deviceId)
        assertEquals("TV Box Cổng Chính", afterResetCfg.deviceName)
        assertEquals("id-001-cong-chinh", afterResetCfg.mdnsAlias)
        assertEquals("https://cmis.io.vn", afterResetCfg.centralServerUrl)
        assertEquals("enr_key_01", afterResetCfg.centralEnrollmentKey)
        assertTrue(afterResetCfg.kioskWatchdogEnabled)

        // Kiểm chứng Decorrelated Reconnect Jitter (chống Thundering Herd 5.000 Box) & Delta Log Suppression
        val sessionDropDelay = zeroTouchClient.computeJitteredReconnectDelayMs(1_500L, wasActiveSessionDrop = true)
        assertTrue("Phiên rớt trong môi trường thực phải cộng Jitter 2.100..5.800ms", sessionDropDelay in 2_100L..5_800L)
        val retryJitterDelay = zeroTouchClient.computeJitteredReconnectDelayMs(6_000L, wasActiveSessionDrop = false)
        assertTrue("Backoff retry thực tế phải trải Jitter ±30%", retryJitterDelay in 4_200L..7_800L)
        AppStateHub.log("INFO", "Log kiểm thử Delta Heartbeat v3.0.8")
        val helloPayload = zeroTouchClient.buildSyncPayloadJson("hello")
        assertTrue("Gói hello đầu tiên bắt buộc gửi kèm mảng logs", helloPayload.getJSONObject("status").has("logs"))
        val deltaSyncPayload = zeroTouchClient.buildSyncPayloadJson("sync")
        assertFalse("Gói sync định kỳ khi log chưa đổi phải lược bỏ mảng logs để tiết kiệm băng thông", deltaSyncPayload.getJSONObject("status").has("logs"))

        // Kiểm chứng v3.0.9: lọc nút Khởi động lại không bị che bởi tiêu đề hộp thoại & đóng gói chuẩn giao thức ADB reboot:
        assertEquals(
            0,
            com.example.cardreader.lan.SystemRebootAndBootBridge.scoreRebootCandidateLabel(
                "Khởi động lại",
                isActionableControl = false,
                isTitleViewId = false,
                windowHasRebootContext = true
            )
        )
        assertEquals(
            0,
            com.example.cardreader.lan.SystemRebootAndBootBridge.scoreRebootCandidateLabel(
                "Khởi động lại",
                isActionableControl = true,
                isTitleViewId = true,
                windowHasRebootContext = true
            )
        )
        assertTrue(
            com.example.cardreader.lan.SystemRebootAndBootBridge.scoreRebootCandidateLabel(
                "OK",
                isActionableControl = true,
                isTitleViewId = false,
                windowHasRebootContext = true
            ) > com.example.cardreader.lan.SystemRebootAndBootBridge.scoreRebootCandidateLabel(
                "Khởi động lại",
                isActionableControl = true,
                isTitleViewId = false,
                windowHasRebootContext = true
            )
        )
        val adbOpenPkt = com.example.cardreader.lan.LocalAdbRebootHelper.buildAdbMessage(
            0x4e45504f,
            1,
            0,
            "reboot:\u0000".toByteArray(Charsets.US_ASCII)
        )
        val parsedAdb = com.example.cardreader.lan.LocalAdbRebootHelper.readAdbPacket(java.io.ByteArrayInputStream(adbOpenPkt))
        assertNotNull(parsedAdb)
        assertEquals("reboot:\u0000", String(parsedAdb!!.payload, Charsets.US_ASCII))

        // Kiểm chứng v3.1.0: khóa RSA 524-byte chuẩn libcrypto_utils AOSP + kịch bản mở khóa 1 chạm trọn bộ 3 nhóm quyền TV Box
        val rsaKp = java.security.KeyPairGenerator.getInstance("RSA").apply { initialize(2048) }.generateKeyPair()
        val rsaPub = rsaKp.public as java.security.interfaces.RSAPublicKey
        val adbPubBytes = com.example.cardreader.lan.LocalAdbRebootHelper.encodeAndroidRsaPublicKeyBytes(rsaPub)
        assertEquals(524, adbPubBytes.size)
        val leBuf = java.nio.ByteBuffer.wrap(adbPubBytes).order(java.nio.ByteOrder.LITTLE_ENDIAN)
        assertEquals(64, leBuf.getInt(0))
        assertEquals(rsaPub.publicExponent.toInt(), leBuf.getInt(520))
        val adbPubLine = com.example.cardreader.lan.LocalAdbRebootHelper.encodeAndroidRsaPublicKeyLine(rsaPub, "cardreader@tvbox")
        assertTrue(adbPubLine.endsWith(" cardreader@tvbox"))
        assertEquals(524, java.util.Base64.getDecoder().decode(adbPubLine.substringBefore(' ')).size)

        val suPaths = com.example.cardreader.lan.SystemRebootAndBootBridge.SU_CANDIDATES
        assertTrue(suPaths.contains("/debug_ramdisk/su"))
        assertTrue(suPaths.contains("/sbin/su"))
        assertTrue(suPaths.contains("/system/xbin/su"))
        assertTrue(suPaths.contains("/data/adb/ksu/bin/su"))

        val unlockScript = com.example.cardreader.lan.SystemRebootAndBootBridge.composeTvBoxUnlockShellScript(
            pkg = "com.example.cardreader",
            ownA11y = "com.example.cardreader/com.example.cardreader.CardReaderAccessibilityService",
            deviceAdminClass = ".CardReaderDeviceAdminReceiver",
            homeAliasClass = "com.example.cardreader.TvHomeLauncherAlias",
            siblingPkg = "com.edusing.chamcongtvbox",
            siblingA11y = "com.edusing.chamcongtvbox/com.edusing.chamcongtvbox.service.remote.TvRemoteAccessibilityService",
            currentServices = "",
            adbPubLine = adbPubLine,
            sdkInt = 33,
        )
        assertTrue(unlockScript.contains("setenforce 0"))
        assertTrue(unlockScript.contains("/data/misc/adb/adb_keys"))
        assertTrue(unlockScript.contains("persist.adb.tcp.port 5555"))
        assertTrue(unlockScript.contains("dpm set-device-owner com.example.cardreader/.CardReaderDeviceAdminReceiver"))
        assertTrue(unlockScript.contains("REQUEST_INSTALL_PACKAGES allow"))
        assertTrue(unlockScript.contains("set-home-activity com.example.cardreader/com.example.cardreader.TvHomeLauncherAlias"))
        assertTrue(unlockScript.contains("wifi_sleep_policy 2"))
        assertTrue(unlockScript.contains("hdmi_control_auto_device_off_enabled 0"))

        val rootedSnap = com.example.cardreader.lan.SystemRebootAndBootBridge.buildRootStatusSnapshot(
            isRooted = true,
            isDevOwner = false,
            isTestKeysRom = false,
            rootSource = "/system/xbin/su",
        )
        assertTrue(rootedSnap.checked && rootedSnap.isRooted)
        assertEquals("Root: ĐÃ ROOT (uid=0)", rootedSnap.shortLabel)

        val unrootedSnap = com.example.cardreader.lan.SystemRebootAndBootBridge.buildRootStatusSnapshot(
            isRooted = false,
            isDevOwner = false,
            isTestKeysRom = true,
            rootSource = "su",
        )
        assertTrue(unrootedSnap.checked && !unrootedSnap.isRooted)
        assertEquals("Root: CHƯA ROOT", unrootedSnap.shortLabel)
        assertTrue(unrootedSnap.detailLabel.contains("test-keys"))
    }

    @Test
    fun startupMandatoryPermissions_zeroBlockingLocksAndGatewaySwitchTelemetryParsedCleanly() {
        val ungranted = com.example.cardreader.lan.StartupMandatoryPermissions.evaluateForCapabilities(
            sdkInt = 35,
            a11yGranted = false,
            canResolveA11y = true,
            isHomeOsGranted = false,
            canAutoBoot = false,
            canResolveOverlay = true,
            canResolveHome = true,
            ignoringBattery = false,
            canResolveBattery = true,
            installGranted = false,
            canResolveInstall = true,
            notifGranted = false,
        )
        // Phiên bản v3.5.0: Bỏ hoàn toàn khóa bắt buộc phải bật quyền (allMandatoryGranted luôn = true để cài và điều khiển từ xa 100%)
        assertTrue(ungranted.allMandatoryGranted)
        assertEquals(0, ungranted.totalMandatoryCount)
        assertEquals(5, ungranted.companionEntries.size)
        assertEquals(0, ungranted.grantedMandatoryCount)
        assertEquals(com.example.cardreader.lan.MandatoryPermissionKind.ACCESSIBILITY, ungranted.nextPending?.kind)
        assertFalse(ungranted.isAccessibilityGranted)
        assertFalse(ungranted.isSystemHomeOsGranted)
        assertTrue(ungranted.buildChecklistText().contains("[TÙY CHỌN]"))

        val allFiveReady = com.example.cardreader.lan.StartupMandatoryPermissions.evaluateForCapabilities(
            sdkInt = 35,
            a11yGranted = true,
            canResolveA11y = true,
            isHomeOsGranted = true,
            canAutoBoot = true,
            canResolveOverlay = true,
            canResolveHome = true,
            ignoringBattery = true,
            canResolveBattery = true,
            installGranted = true,
            canResolveInstall = true,
            notifGranted = true,
        )
        assertTrue(allFiveReady.allMandatoryGranted)
        assertNull(allFiveReady.nextPending)
        assertTrue(allFiveReady.isAccessibilityGranted)
        assertTrue(allFiveReady.isSystemHomeOsGranted)

        // Kiểm chứng trích xuất IP Switch / Default Gateway & MAC Switch từ /proc/net/route và /proc/net/arp (little-endian hex)
        // 192.168.1.1 -> C0.A8.01.01 -> little-endian hex = "0101A8C0"
        val procRoutes = listOf(
            "Iface\tDestination\tGateway \tFlags\tRefCnt\tUse\tMetric\tMask\t\tMTU\tWindow\tIRTT",
            "eth0\t00000000\t0101A8C0\t0003\t0\t0\t100\t00000000\t0\t0\t0",
            "eth0\t0001A8C0\t00000000\t0001\t0\t0\t100\t00FFFFFF\t0\t0\t0"
        )
        assertEquals("192.168.1.1", com.example.cardreader.lan.NetworkUtils.parseProcNetRouteDefaultGateway(procRoutes))

        val procArp = listOf(
            "IP address       HW type     Flags       HW address            Mask     Device",
            "192.168.1.1      0x1         0x2         a4:b1:c2:d3:e4:f5     *        eth0"
        )
        assertEquals("A4:B1:C2:D3:E4:F5", com.example.cardreader.lan.NetworkUtils.parseProcNetArpMacForIp(procArp, "192.168.1.1"))
        assertEquals("10.20.30.1", com.example.cardreader.lan.NetworkUtils.inferSubnetGatewayIp("10.20.30.45"))

        AppStateHub.setSystemHomeState(defaultHome = true, aliasEnabled = true, notify = false)
        val statusJson = AppStateHub.buildStatusJson(AppConfig(deviceId = "cr350", deviceName = "Box Cổng 1"))
        assertTrue(statusJson.getBoolean("isDefaultHomeLauncher"))
        assertTrue(statusJson.getBoolean("systemHomeOsEnabled"))
    }

    @Test
    fun accessibilityPersistenceAndOemLauncherIntercept_neverFalseDropsAndProtectsSettingsFlows() {
        val pkg = "com.example.cardreader"
        val svc = "com.example.cardreader.CardReaderAccessibilityService"
        assertTrue(
            CardReaderAccessibilityService.matchesAccessibilityComponentList(
                packageName = pkg,
                serviceClassName = svc,
                enabledServicesRaw = "com.other/com.other.A11y:$pkg/.CardReaderAccessibilityService",
                accessibilityEnabledInt = 1,
            )
        )
        assertTrue(
            CardReaderAccessibilityService.matchesAccessibilityComponentList(
                packageName = pkg,
                serviceClassName = svc,
                enabledServicesRaw = "$pkg/$svc",
                accessibilityEnabledInt = 1,
            )
        )
        assertFalse(
            CardReaderAccessibilityService.matchesAccessibilityComponentList(
                packageName = pkg,
                serviceClassName = svc,
                enabledServicesRaw = "$pkg/$svc",
                accessibilityEnabledInt = 0,
            )
        )

        assertTrue(CardReaderAccessibilityService.isLikelyExternalHomeLauncherPackage("com.google.android.tvlauncher"))
        assertTrue(CardReaderAccessibilityService.isLikelyExternalHomeLauncherPackage("com.google.android.apps.tv.launcherx"))
        assertTrue(CardReaderAccessibilityService.isLikelyExternalHomeLauncherPackage("com.droidlogic.mboxlauncher"))
        assertTrue(CardReaderAccessibilityService.isLikelyExternalHomeLauncherPackage("com.softwinner.TvdLauncher"))
        assertFalse(CardReaderAccessibilityService.isLikelyExternalHomeLauncherPackage("com.android.tv.settings"))
        assertFalse(CardReaderAccessibilityService.isLikelyExternalHomeLauncherPackage("com.google.android.permissioncontroller"))
        assertFalse(CardReaderAccessibilityService.isLikelyExternalHomeLauncherPackage("com.android.packageinstaller"))
        assertFalse(CardReaderAccessibilityService.isLikelyExternalHomeLauncherPackage("com.edusing.chamcongtvbox"))

        val snap = com.example.cardreader.lan.StartupMandatoryPermissions.evaluateForCapabilities(
            sdkInt = 35,
            a11yGranted = true,
            canResolveA11y = true,
            isHomeOsGranted = false,
            canAutoBoot = true,
            canResolveOverlay = true,
            canResolveHome = true,
            ignoringBattery = true,
            canResolveBattery = true,
            installGranted = true,
            canResolveInstall = true,
            notifGranted = true,
        )
        val checklist = snap.buildChecklistText()
        assertTrue(checklist.contains("1. [XONG]"))
        assertTrue("Khi đã bật Trợ năng hoặc Overlay trên TV Box khóa Launcher, mục 2 phải đạt [XONG]", checklist.contains("2. [XONG]"))

        val snapPendingAutoBoot = com.example.cardreader.lan.StartupMandatoryPermissions.evaluateForCapabilities(
            sdkInt = 35,
            a11yGranted = false,
            canResolveA11y = true,
            isHomeOsGranted = false,
            canAutoBoot = false,
            canResolveOverlay = true,
            canResolveHome = true,
            ignoringBattery = true,
            canResolveBattery = true,
            installGranted = true,
            canResolveInstall = true,
            notifGranted = true,
        )
        assertTrue(snapPendingAutoBoot.buildChecklistText().contains("2. [TÙY CHỌN]"))
    }

    @Test
    fun siblingCmisHomePackage_preventsDualAppRoleHomeDeadlockAndBlocksStockLaunchers() {
        val ownPkg = "com.example.cardreader"
        assertTrue(com.example.cardreader.lan.SystemRebootAndBootBridge.isTrustedCmisHomePackage(ownPkg, "com.example.cardreader"))
        assertTrue(com.example.cardreader.lan.SystemRebootAndBootBridge.isTrustedCmisHomePackage(ownPkg, "com.edusing.chamcongtvbox"))
        assertFalse(com.example.cardreader.lan.SystemRebootAndBootBridge.isTrustedCmisHomePackage(ownPkg, "com.google.android.tvlauncher"))
        assertFalse(com.example.cardreader.lan.SystemRebootAndBootBridge.isTrustedCmisHomePackage(ownPkg, "com.droidlogic.mboxlauncher"))
        assertFalse(com.example.cardreader.lan.SystemRebootAndBootBridge.isTrustedCmisHomePackage(ownPkg, null))
        assertFalse(com.example.cardreader.lan.SystemRebootAndBootBridge.isTrustedCmisHomePackage(ownPkg, ""))
    }

    @Test
    fun rattleFormalContracts_networkArpGatewayAndIpv4FuzzInvariantsHold() {
        // Contract 1: /proc/net/arp must reject Flags == 0x0 (incomplete), multicast/broadcast MACs & dummy MACs
        val arpLines = listOf(
            "IP address       HW type     Flags       HW address            Mask     Device",
            "192.168.1.1      0x1         0x0         aa:bb:cc:dd:ee:01     *        eth0",
            "192.168.1.2      0x1         0x2         01:00:5e:00:00:fb     *        eth0",
            "192.168.1.3      0x1         0x2         ff:ff:ff:ff:ff:ff     *        eth0",
            "192.168.1.4      0x1         0x2         02:00:00:00:00:00     *        eth0",
            "192.168.1.254    0x1         0x2         1c-2b-3a-4d-5e-6f     *        eth0"
        )
        assertEquals("", com.example.cardreader.lan.NetworkUtils.parseProcNetArpMacForIp(arpLines, "192.168.1.1"))
        assertEquals("", com.example.cardreader.lan.NetworkUtils.parseProcNetArpMacForIp(arpLines, "192.168.1.2"))
        assertEquals("", com.example.cardreader.lan.NetworkUtils.parseProcNetArpMacForIp(arpLines, "192.168.1.3"))
        assertEquals("", com.example.cardreader.lan.NetworkUtils.parseProcNetArpMacForIp(arpLines, "192.168.1.4"))
        assertEquals("1C:2B:3A:4D:5E:6F", com.example.cardreader.lan.NetworkUtils.parseProcNetArpMacForIp(arpLines, "192.168.1.254"))

        // Contract 2: inferSubnetGatewayIp never returns boxIp itself and rejects non-LAN IPs
        assertEquals("192.168.10.254", com.example.cardreader.lan.NetworkUtils.inferSubnetGatewayIp("192.168.10.1"))
        assertEquals("192.168.10.1", com.example.cardreader.lan.NetworkUtils.inferSubnetGatewayIp("192.168.10.25"))
        assertEquals("", com.example.cardreader.lan.NetworkUtils.inferSubnetGatewayIp("127.0.0.1"))
        assertEquals("", com.example.cardreader.lan.NetworkUtils.inferSubnetGatewayIp("169.254.10.5"))
        assertEquals("", com.example.cardreader.lan.NetworkUtils.inferSubnetGatewayIp("999.168.1.10"))

        // Contract 3: 400-iteration deterministic property fuzzer over IPv4 & ARP lines
        val rng = java.util.Random(20261228L)
        repeat(400) { iter ->
            val a = rng.nextInt(320) - 10
            val b = rng.nextInt(320) - 10
            val c = rng.nextInt(320) - 10
            val d = rng.nextInt(320) - 10
            val candidate = "$a.$b.$c.$d"
            val gw = com.example.cardreader.lan.NetworkUtils.inferSubnetGatewayIp(candidate)
            if (gw.isNotEmpty()) {
                assertTrue("Gateway $gw from $candidate must be valid LAN IPv4 (iter=$iter)", com.example.cardreader.lan.NetworkUtils.isAllowedLanPeerIpv4(gw, allowLoopback = false))
                assertFalse("Gateway $gw must never equal box IP $candidate", gw == candidate)
            }
        }
    }

    @Test
    fun android15TvBoxManualInstall_tvSettingsNoFragmentArgsStubFilterAutoBootAndManifestContractsHold() {
        // 1. Stub Activity filter rejects com.android.tv.settings Stubs
        assertTrue(CardReaderAccessibilityService.isStubSettingsActivityName("com.android.tv.settings.StubSettingsActivity"))
        assertTrue(CardReaderAccessibilityService.isStubSettingsActivityName("com.android.tv.settings.NoOpStub"))
        assertTrue(CardReaderAccessibilityService.isStubSettingsActivityName(""))
        assertTrue(CardReaderAccessibilityService.isStubSettingsActivityName(null))
        assertFalse(CardReaderAccessibilityService.isStubSettingsActivityName("com.android.tv.settings.accessibility.AccessibilityActivity"))
        assertFalse(CardReaderAccessibilityService.isStubSettingsActivityName("com.android.tv.settings.MainSettings"))

        // 2. On TV device, openSettings fallback chain never attaches :settings:fragment_args_key (prevents 0ms silent finish() on HL2.0 Z3)
        val tvChain = CardReaderAccessibilityService.buildAccessibilitySettingsTargetSpecs(
            packageName = "com.example.cardreader",
            serviceClassName = CardReaderAccessibilityService::class.java.name,
            isTvDevice = true,
        )
        assertTrue(tvChain.size >= 4)
        assertTrue(tvChain.all { it.fragmentArgComponent == null })
        assertEquals(android.provider.Settings.ACTION_ACCESSIBILITY_SETTINGS, tvChain[0].action)
        assertEquals("com.android.tv.settings.accessibility.AccessibilityActivity", tvChain[1].targetClass)
        assertEquals("com.android.tv.settings.MainSettings", tvChain.last().targetClass)

        // 3. Manual TV Box install on locked Home ROM (isHomeOsGranted = false, canResolveHome = true):
        // AUTO_LAUNCH_ON_BOOT must pass when a11yGranted == true OR canAutoBoot (Overlay) == true
        val withA11yOnly = com.example.cardreader.lan.StartupMandatoryPermissions.evaluateForCapabilities(
            sdkInt = 35,
            a11yGranted = true,
            canResolveA11y = true,
            isHomeOsGranted = false,
            canAutoBoot = false,
            canResolveOverlay = true,
            canResolveHome = true,
            ignoringBattery = false,
            canResolveBattery = false,
            installGranted = false,
            canResolveInstall = false,
            notifGranted = false,
        )
        assertTrue(withA11yOnly.isAccessibilityGranted)
        assertTrue(withA11yOnly.isSystemHomeOsGranted)

        // 4. ROLE_HOME self-cancel threshold increased to 2500ms
        assertEquals(2_500L, com.example.cardreader.lan.SystemRebootAndBootBridge.ROLE_HOME_AUTO_CANCEL_THRESHOLD_MS)

        // 5. AndroidManifest.xml declares WRITE_SECURE_SETTINGS and com.android.tv.settings in <queries>
        val manifestFile = sequenceOf(
            java.io.File("src/main/AndroidManifest.xml"),
            java.io.File("app/src/main/AndroidManifest.xml"),
        ).first { it.isFile }
        val manifestXml = manifestFile.readText()
        assertTrue(manifestXml.contains("android.permission.WRITE_SECURE_SETTINGS"))
        assertTrue(manifestXml.contains("com.android.tv.settings"))
    }
}
