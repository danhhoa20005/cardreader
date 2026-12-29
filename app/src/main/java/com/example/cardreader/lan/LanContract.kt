package com.example.cardreader.lan

import android.app.Activity
import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.os.Build
import android.os.Handler
import android.os.HandlerThread
import android.os.Looper
import android.provider.Settings
import android.view.PixelCopy
import com.example.cardreader.BuildConfig
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.lang.ref.WeakReference
import java.text.Normalizer
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.ConcurrentLinkedDeque
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicReference

/**
 * Hằng số chuẩn cho hệ thống điều khiển LAN đa thiết bị (Multi-TV-Box Fleet Hub)
 * và cập nhật OTA qua GitHub trên Android TV Box.
 */
object LanConstants {
    const val DEFAULT_MDNS_HOST_LABEL = "diemdanh"
    const val DEFAULT_MDNS_FQDN = "diemdanh.local"
    const val DEFAULT_HTTP_PORT = 8686
    val FALLBACK_HTTP_PORTS = intArrayOf(8686, 8386, 18080)
    val DISCOVERY_CANDIDATE_PORTS = intArrayOf(8686, 8888, 8386, 8080, 18080)
    const val DISCOVERY_UDP_PORT = 53540
    const val CENTRAL_BEACON_UDP_PORT = 53541
    const val DISCOVERY_MULTICAST_GROUP = "239.255.80.80"
    const val DIEMDANH_MDNS_SERVICE_TYPE = "_diemdanh._tcp.local"

    const val DEFAULT_TARGET_URL = "https://dontrahs.com"
    const val DONTRA_TARGET_URL = "https://dontrahs.com"
    const val DIEMDANH_TARGET_URL = "https://diemdanhhs.com"
    const val PALUZZ_TARGET_URL = "https://paluzz.com"
    const val DEFAULT_ECOSYSTEM_CENTRAL_URL = "https://cmis.io.vn"
    const val DEFAULT_GITHUB_REPO = "danhhoa20005/cardreader"
    const val DEFAULT_COUNTDOWN_SECONDS = 8
    const val DEFAULT_DEVICE_NAME = "TV Box Đón Trả"
    const val APP_VERSION_NAME = BuildConfig.VERSION_NAME

    const val PREFS_NAME = "AppPrefs"
    const val KEY_USERNAME = "username"
    const val KEY_PASSWORD = "password"
    const val KEY_TARGET_URL = "target_url"
    const val KEY_AUTO_ROUTE = "auto_route_after_login"
    const val KEY_COUNTDOWN_SECONDS = "countdown_seconds"
    const val KEY_DEVICE_NAME = "device_name"
    const val KEY_DEVICE_ID = "device_id"
    const val KEY_MDNS_ALIAS = "mdns_alias"
    const val KEY_MANUAL_PEERS = "manual_lan_peers"
    const val KEY_ADMIN_PIN = "admin_pin"
    const val KEY_GITHUB_REPO = "github_repo"
    const val KEY_GITHUB_TOKEN = "github_token"
    const val KEY_AUTO_CHECK_UPDATE = "auto_check_update"
    const val KEY_AUTO_INSTALL_UPDATE = "auto_install_update"
    const val KEY_AUTO_INSTALL_V2_DEFAULTED = "auto_install_update_v2_defaulted"
    const val KEY_DISMISSED_UPDATE_VERSION = "dismissed_update_version"
    const val KEY_KIOSK_WATCHDOG_ENABLED = "kiosk_watchdog_enabled"
    const val KEY_CENTRAL_SERVER_URL = "central_server_url"
    const val KEY_CENTRAL_ENROLLMENT_KEY = "central_enrollment_key"
    const val KEY_CENTRAL_DEVICE_TOKEN = "central_device_token"
    const val KEY_CENTRAL_PAIRING_CODE = "central_pairing_code"
    const val KEY_CENTRAL_APPLIED_REVISION = "central_applied_revision"
    const val KEY_SCHOOL_GROUP = "school_group"
    const val KEY_LEGACY_AUTO_CHECKIN = "auto_checkin_page"

    const val HEADER_TARGET_PEER = "x-target-peer"
    const val HEADER_PROXIED_HOP = "x-proxied-hop"
}

/**
 * Bộ chuẩn hóa định danh thiết bị và tên miền mDNS riêng biệt cho từng TV Box trong cùng mạng LAN.
 */
object LanHostIdentity {

    private val SLUG_CLEAN_REGEX = Regex("[^a-z0-9-]+")
    private val MULTI_DASH_REGEX = Regex("-{2,}")

    /**
     * Chuyển chuỗi tiếng Việt có dấu sang slug DNS an toàn (RFC 1123 label, tối đa 48 ký tự).
     */
    fun slugifyDnsPart(raw: String): String {
        if (raw.isBlank()) return ""
        val deaccented = Normalizer.normalize(raw.trim(), Normalizer.Form.NFD)
            .replace(Regex("\\p{InCombiningDiacriticalMarks}+"), "")
            .replace('đ', 'd')
            .replace('Đ', 'd')
            .lowercase(Locale.ROOT)

        return deaccented
            .replace(SLUG_CLEAN_REGEX, "-")
            .replace(MULTI_DASH_REGEX, "-")
            .trim('-')
            .take(44)
            .trim('-')
    }

    /**
     * Chuẩn hóa mã định danh thiết bị ngắn (4-8 ký tự chữ thường + số).
     */
    fun normalizeDeviceId(rawId: String): String {
        val cleaned = rawId.trim().lowercase(Locale.ROOT).filter { it in 'a'..'z' || it in '0'..'9' }
        return if (cleaned.length >= 4) cleaned.take(8) else ""
    }

    /**
     * Tạo nhãn mDNS riêng không xung đột cho một TV Box (ví dụ `diemdanh-a1b2c3` hoặc `diemdanh-cong-1`).
     */
    fun buildUniqueHostLabel(
        deviceName: String,
        deviceId: String,
        mdnsAlias: String = ""
    ): String {
        val shortId = normalizeDeviceId(deviceId).take(6).ifEmpty { "box1" }
        val cleanAlias = slugifyDnsPart(mdnsAlias.removeSuffix(".local"))
        if (cleanAlias.isNotEmpty() && cleanAlias != LanConstants.DEFAULT_MDNS_HOST_LABEL) {
            return if (cleanAlias.startsWith("diemdanh-")) {
                cleanAlias.take(60).trim('-')
            } else {
                "diemdanh-$cleanAlias".take(60).trim('-')
            }
        }

        val nameSlug = slugifyDnsPart(deviceName)
            .removePrefix("tv-box-")
            .removePrefix("tvbox-")
            .removePrefix("diem-danh-")
            .removePrefix("diemdanh-")
            .trim('-')

        return if (nameSlug.isNotEmpty() && nameSlug != "diem-danh" && nameSlug != "tv-box") {
            "diemdanh-$nameSlug-$shortId".take(60).trim('-')
        } else {
            "diemdanh-$shortId"
        }
    }

    /**
     * Tạo tên miền `.local` định danh theo mã `ID 001` và tên máy (ví dụ `id-001-cong-chinh.local`).
     */
    fun buildShortIdLocalHostname(
        assignedShortId: String,
        deviceName: String,
        fallbackUniqueHost: String
    ): String {
        val sidSlug = slugifyDnsPart(assignedShortId).take(10).trim('-')
        if (sidSlug.isEmpty()) {
            val fb = fallbackUniqueHost.trim().removeSuffix(".local").ifEmpty { LanConstants.DEFAULT_MDNS_HOST_LABEL }
            return "$fb.local"
        }
        val nameSlug = slugifyDnsPart(deviceName)
            .removePrefix("tv-box-")
            .removePrefix("tvbox-")
            .removePrefix("don-tra-")
            .removePrefix("dontra-")
            .removePrefix("diem-danh-")
            .removePrefix("diemdanh-")
            .trim('-')
            .take(28)
            .trim('-')
        return if (nameSlug.isNotEmpty() && nameSlug != "tv-box" && nameSlug != "don-tra" && nameSlug != "diem-danh") {
            "id-$sidSlug-$nameSlug.local"
        } else {
            "id-$sidSlug.local"
        }
    }

    /**
     * Tập hợp các nhãn mDNS mà TV Box này chịu trách nhiệm phản hồi:
     * - Luôn phản hồi nhãn riêng `uniqueHostLabel`, `id-<assignedShortId>-<slug>`, `id-<assignedShortId>` và `diemdanh-<shortId>`.
     * - Chỉ phản hồi nhãn chung `diemdanh` / `dontra` khi `claimSharedHost == true` (máy đại diện Coordinator).
     */
    fun buildResponderHostLabels(
        deviceName: String,
        deviceId: String,
        mdnsAlias: String = "",
        claimSharedHost: Boolean = true,
        assignedShortId: String = ""
    ): Set<String> {
        val labels = LinkedHashSet<String>()
        val sidSlug = slugifyDnsPart(assignedShortId).take(10).trim('-')
        if (sidSlug.isNotEmpty()) {
            val idHost = buildShortIdLocalHostname(sidSlug, deviceName, "").removeSuffix(".local")
            if (idHost.isNotEmpty()) labels.add(idHost)
            labels.add("id-$sidSlug")
        }

        val unique = buildUniqueHostLabel(deviceName, deviceId, mdnsAlias)
        labels.add(unique)

        val shortId = normalizeDeviceId(deviceId).take(6)
        if (shortId.isNotEmpty()) {
            labels.add("diemdanh-$shortId")
        }

        if (claimSharedHost) {
            labels.add(LanConstants.DEFAULT_MDNS_HOST_LABEL)
            labels.add("dontra")
        }
        return labels
    }
}

enum class ScreenType {
    MAIN,
    WEBVIEW,
    BACKGROUND
}

enum class WebLoginState {
    IDLE,
    LOGGING_IN,
    LOGGED_IN,
    LOGGED_OUT,
    LOGIN_ERROR
}

enum class UpdateStatus {
    IDLE,
    CHECKING,
    UP_TO_DATE,
    UPDATE_AVAILABLE,
    DOWNLOADING,
    READY_TO_INSTALL,
    INSTALLING,
    NEEDS_PERMISSION,
    ERROR
}

/**
 * Cấu hình bền vững của ứng dụng, tương thích ngược 100% với SharedPreferences hiện hữu.
 */
data class AppConfig(
    val username: String = "",
    val password: String = "",
    val targetUrl: String = LanConstants.DEFAULT_TARGET_URL,
    val autoRouteAfterLogin: String = "",
    val countdownSeconds: Int = LanConstants.DEFAULT_COUNTDOWN_SECONDS,
    val deviceName: String = LanConstants.DEFAULT_DEVICE_NAME,
    val adminPin: String = "",
    val githubRepo: String = LanConstants.DEFAULT_GITHUB_REPO,
    val githubToken: String = "",
    val autoCheckUpdate: Boolean = true,
    val autoInstallUpdate: Boolean = true,
    val dismissedUpdateVersion: String = "",
    val deviceId: String = "",
    val mdnsAlias: String = "",
    val kioskWatchdogEnabled: Boolean = true,
    val centralServerUrl: String = "",
    val centralEnrollmentKey: String = "",
    val schoolGroup: String = ""
) {
    val hasCredentials: Boolean
        get() = username.isNotBlank() && password.isNotBlank()

    val uniqueHostLabel: String
        get() = LanHostIdentity.buildUniqueHostLabel(deviceName, deviceId, mdnsAlias)

    val uniqueFqdn: String
        get() = "$uniqueHostLabel.local"
}

/**
 * Thông tin một thiết bị TV Box đã cài ứng dụng được phát hiện trong cùng mạng LAN.
 */
data class PeerDeviceInfo(
    val deviceId: String,
    val deviceName: String,
    val ip: String,
    val port: Int = LanConstants.DEFAULT_HTTP_PORT,
    val uniqueHostname: String = "",
    val schoolGroup: String = "",
    val isSelf: Boolean = false,
    val isCoordinator: Boolean = false,
    val online: Boolean = true,
    val manualAdded: Boolean = false,
    val transport: String = "LAN",
    val internetConnected: Boolean = false,
    val currentScreen: String = "BACKGROUND",
    val loginState: String = "IDLE",
    val loggedInUser: String = "",
    val currentUrl: String = "",
    val autoRouteAfterLogin: String = "",
    val targetUrl: String = LanConstants.DEFAULT_TARGET_URL,
    val versionName: String = LanConstants.APP_VERSION_NAME,
    val pinRequired: Boolean = false,
    val uptimeSeconds: Long = 0L,
    val lastSeenMs: Long = System.currentTimeMillis(),
    val appType: String = "CARDREADER",
    val softwareKey: String = "",
    val softwareLabel: String = "",
    val attendanceRunning: Boolean = false,
    val terminalsConnected: Int = 0,
    val terminalsTotal: Int = 0,
    val totalCheckInsToday: Int = 0
) {
    val endpoint: String
        get() = if (ip.isNotBlank()) "$ip:$port" else ""

    val isPaluzzApp: Boolean
        get() = appType.equals("PALUZZ", ignoreCase = true)

    val controllableInline: Boolean
        get() = !isPaluzzApp

    val lanSubnet: String
        get() = extractIpv4Subnet24(ip)

    val hostNodeKey: String
        get() = ip.trim().ifEmpty { deviceId }

    val resolvedSoftwareKey: String
        get() {
            if (softwareKey.isNotBlank()) return softwareKey
            if (isPaluzzApp) return "PALUZZ_ATTENDANCE"
            return detectCardReaderSoftwareProfile(targetUrl).first
        }

    val resolvedSoftwareLabel: String
        get() {
            if (softwareLabel.isNotBlank()) return softwareLabel
            if (isPaluzzApp) return "Paluzz • Cầu nối Máy chấm công"
            return detectCardReaderSoftwareProfile(targetUrl).second
        }

    fun toJson(): JSONObject = JSONObject().apply {
        put("deviceId", deviceId)
        put("deviceName", deviceName)
        put("ip", ip)
        put("port", port)
        put("endpoint", endpoint)
        put("lanSubnet", lanSubnet)
        put("hostNodeKey", hostNodeKey)
        put("appType", if (isPaluzzApp) "PALUZZ" else "CARDREADER")
        put("softwareKey", resolvedSoftwareKey)
        put("softwareLabel", resolvedSoftwareLabel)
        put("controllableInline", controllableInline)
        put("uniqueHostname", uniqueHostname)
        put("schoolGroup", schoolGroup)
        put("directIpUrl", if (ip.isNotBlank()) "http://$ip:$port" else "")
        put("uniqueUrl", if (uniqueHostname.isNotBlank()) "http://$uniqueHostname:$port" else "")
        put("isSelf", isSelf)
        put("isCoordinator", isCoordinator)
        put("online", online)
        put("manualAdded", manualAdded)
        put("transport", transport)
        put("internetConnected", internetConnected)
        put("currentScreen", currentScreen)
        put("loginState", loginState)
        put("loggedInUser", loggedInUser)
        put("currentUrl", currentUrl)
        put("autoRouteAfterLogin", autoRouteAfterLogin)
        put("targetUrl", targetUrl)
        put("versionName", versionName)
        put("pinRequired", pinRequired)
        put("uptimeSeconds", uptimeSeconds)
        put("attendanceRunning", attendanceRunning)
        put("terminalsConnected", terminalsConnected)
        put("terminalsTotal", terminalsTotal)
        put("totalCheckInsToday", totalCheckInsToday)
        put("lastSeenMs", lastSeenMs)
    }

    companion object {
        fun extractIpv4Subnet24(rawIp: String): String {
            val clean = rawIp.trim()
            val parts = clean.split('.')
            if (parts.size == 4 && parts.all { it.toIntOrNull() in 0..255 }) {
                return "${parts[0]}.${parts[1]}.${parts[2]}.0/24"
            }
            return "Mạng LAN nội bộ"
        }

        fun detectCardReaderSoftwareProfile(rawTargetUrl: String): Pair<String, String> {
            val lower = rawTargetUrl.trim().lowercase(Locale.ROOT)
            return when {
                lower.isEmpty() || lower.contains("dontrahs.com") ->
                    "CARDREADER_DONTRA" to "CardReader • Đón Trả (dontrahs.com)"
                lower.contains("diemdanhhs.com") ->
                    "CARDREADER_DIEMDANH" to "CardReader • Điểm Danh (diemdanhhs.com)"
                lower.contains("paluzz.com") ->
                    "CARDREADER_PALUZZ_WEB" to "CardReader • PALUZZ Web (paluzz.com)"
                else -> {
                    val host = lower.removePrefix("https://").removePrefix("http://").substringBefore('/')
                    "CARDREADER_CUSTOM" to "CardReader • Web ($host)"
                }
            }
        }

        fun fromIdentityJson(
            json: JSONObject,
            fallbackIp: String,
            fallbackPort: Int = LanConstants.DEFAULT_HTTP_PORT,
            manualAdded: Boolean = false,
            nowMs: Long = System.currentTimeMillis()
        ): PeerDeviceInfo? {
            // Hỗ trợ cả JSON từ /api/lan/identity (v1.0.8+), /api/status (v2.0) lẫn thiết bị cũ v1.0.0–v1.0.7 chưa cập nhật
            val appObj = json.optJSONObject("app")
            val netObj = json.optJSONObject("network")
            val webObj = json.optJSONObject("webview")
            val cfgObj = json.optJSONObject("config")
            val legacyWebSession = json.optJSONObject("webSession")

            val ip = json.optString("ip", "").trim()
                .ifEmpty { json.optString("lanIp", "").trim() }
                .ifEmpty {
                    val ipsArr = json.optJSONArray("lanIps")
                    if (ipsArr != null && ipsArr.length() > 0) ipsArr.optString(0, "").trim() else fallbackIp
                }
                .ifEmpty { fallbackIp }
            if (ip.isEmpty()) return null

            val port = json.optInt("port", fallbackPort).takeIf { it in 1..65535 } ?: fallbackPort
            val rawId = json.optString("deviceId", "").trim()
                .ifEmpty { cfgObj?.optString("deviceId", "")?.trim().orEmpty() }
            val resolvedId = LanHostIdentity.normalizeDeviceId(rawId).ifEmpty {
                "ip-" + ip.replace('.', '-')
            }

            val legacyVer = json.optString("versionName", "").trim()
            val isLegacyV1 = appObj == null && json.has("versionCode")
            val fallbackLegacyName = if (isLegacyV1 && legacyVer.isNotEmpty()) {
                "TV Box ($ip • v$legacyVer)"
            } else {
                "TV Box ($ip)"
            }

            val deviceName = json.optString("deviceName", "").trim()
                .ifEmpty { appObj?.optString("deviceName", "")?.trim().orEmpty() }
                .ifEmpty { cfgObj?.optString("deviceName", "")?.trim().orEmpty() }
                .ifEmpty { legacyWebSession?.optString("schoolName", "")?.trim().orEmpty() }
                .ifEmpty { fallbackLegacyName }

            val uniqueHost = json.optString("uniqueHostname", "").trim()
                .ifEmpty { json.optString("hostname", "").trim() }
                .ifEmpty { json.optString("mdnsHostname", "").trim() }
                .ifEmpty { "${LanHostIdentity.buildUniqueHostLabel(deviceName, resolvedId)}.local" }

            val schoolGroup = json.optString("schoolGroup", "").trim()
                .ifEmpty { cfgObj?.optString("schoolGroup", "")?.trim().orEmpty() }

            val resolvedCurrentUrl = json.optString("currentUrl", "")
                .ifEmpty { webObj?.optString("currentUrl", "") ?: "" }
                .ifEmpty { json.optString("activeWebUrl", "") }

            val resolvedAutoRoute = json.optString("autoRouteAfterLogin", "")
                .ifEmpty { cfgObj?.optString("autoRouteAfterLogin", "") ?: "" }
                .ifEmpty { if (json.optBoolean("autoEnterCheckInPage", false)) "/check-in-out" else "" }

            val resolvedLoggedUser = json.optString("loggedInUser", "")
                .ifEmpty { webObj?.optString("loggedInUser", "") ?: "" }
                .ifEmpty { legacyWebSession?.optString("accountName", "") ?: "" }
                .ifEmpty { json.optString("username", "") }

            val resolvedPinReq = when {
                json.has("pinRequired") -> json.optBoolean("pinRequired", false)
                appObj != null -> appObj.optBoolean("pinRequired", false)
                json.has("hasAdminPin") -> json.optBoolean("hasAdminPin", false)
                json.has("locked") -> json.optBoolean("locked", false)
                else -> false
            }

            val rawLoginState = json.optString("loginState", "")
                .ifEmpty { webObj?.optString("loginState", "") ?: "" }
                .ifEmpty {
                    if (legacyWebSession?.optBoolean("loggedIn", false) == true) "LOGGED_IN" else "IDLE"
                }

            val rawAppStr = json.optString("appType", "").trim()
                .ifEmpty { json.optString("app", "").trim() }
            val isPaluzz = rawAppStr.equals("PALUZZ", ignoreCase = true) ||
                json.optString("deviceCategory", "").equals("PALUZZ_BOX", ignoreCase = true)
            val resolvedAppType = if (isPaluzz) "PALUZZ" else "CARDREADER"
            val modeLabel = json.optString("modeLabel", "").trim().ifEmpty { json.optString("mode", "").trim() }
            val resolvedTargetUrl = json.optString("targetUrl", "")
                .ifEmpty { cfgObj?.optString("targetUrl", LanConstants.DEFAULT_TARGET_URL) ?: LanConstants.DEFAULT_TARGET_URL }
            val resolvedSwKey = json.optString("softwareKey", "").trim().ifEmpty {
                if (isPaluzz) {
                    val m = json.optString("mode", "PALUZZ").trim().uppercase(Locale.ROOT).ifEmpty { "PALUZZ" }
                    "PALUZZ_$m"
                } else {
                    detectCardReaderSoftwareProfile(resolvedTargetUrl).first
                }
            }
            val resolvedSwLabel = json.optString("softwareLabel", "").trim().ifEmpty {
                if (isPaluzz) {
                    if (modeLabel.isNotEmpty()) "Paluzz Chấm Công • $modeLabel" else "Paluzz • Cầu nối Máy chấm công"
                } else {
                    detectCardReaderSoftwareProfile(resolvedTargetUrl).second
                }
            }

            return PeerDeviceInfo(
                deviceId = if (isPaluzz && !resolvedId.startsWith("paluzz-")) "paluzz-$resolvedId" else resolvedId,
                deviceName = deviceName,
                ip = ip,
                port = port,
                uniqueHostname = uniqueHost,
                schoolGroup = schoolGroup,
                isSelf = false,
                isCoordinator = !isPaluzz && json.optBoolean("isCoordinator", false),
                online = true,
                manualAdded = manualAdded,
                transport = json.optString("transport", "").ifEmpty { netObj?.optString("transport", "LAN") ?: "LAN" },
                internetConnected = if (json.has("internetConnected")) {
                    json.optBoolean("internetConnected", false)
                } else {
                    netObj?.optBoolean("internetConnected", true) ?: true
                },
                currentScreen = json.optString("currentScreen", "")
                    .ifEmpty { appObj?.optString("currentScreen", if (isPaluzz) "ATTENDANCE_24_7" else "WEBVIEW") ?: "WEBVIEW" },
                loginState = rawLoginState,
                loggedInUser = resolvedLoggedUser,
                currentUrl = resolvedCurrentUrl,
                autoRouteAfterLogin = resolvedAutoRoute,
                targetUrl = resolvedTargetUrl,
                versionName = legacyVer
                    .ifEmpty { appObj?.optString("versionName", LanConstants.APP_VERSION_NAME) ?: LanConstants.APP_VERSION_NAME },
                pinRequired = resolvedPinReq,
                uptimeSeconds = if (json.has("uptimeSeconds")) {
                    json.optLong("uptimeSeconds", 0L)
                } else {
                    appObj?.optLong("uptimeSeconds", 0L) ?: 0L
                },
                lastSeenMs = nowMs,
                appType = resolvedAppType,
                softwareKey = resolvedSwKey,
                softwareLabel = resolvedSwLabel,
                attendanceRunning = json.optBoolean("attendanceRunning", false),
                terminalsConnected = json.optInt("terminalsConnected", json.optInt("fkTerminalsConnected", 0)),
                terminalsTotal = json.optInt("terminalsTotal", json.optInt("fkTerminalsTotal", 0)),
                totalCheckInsToday = json.optInt("totalCheckInsToday", 0)
            )
        }
    }
}

data class LogEntry(
    val timestampMs: Long,
    val timeFormatted: String,
    val level: String,
    val message: String
)

data class WebViewSnapshot(
    val currentUrl: String = "",
    val pageTitle: String = "",
    val isLoading: Boolean = false,
    val progress: Int = 0,
    val loginState: WebLoginState = WebLoginState.IDLE,
    val loggedInUser: String = "",
    val lastError: String = "",
    val zoomPercent: Int = 100,
    val usbScannersCount: Int = 0,
    val offlinePendingCards: Int = 0,
    val autoRediscoverActive: Boolean = false,
    val autoRediscoverIntervalMin: Int = 1,
    val autoRediscoverNextSec: Long = 0L,
    val autoRediscoverAttempts: Int = 0,
    val disconnectFreq30m: Int = 0,
    val autoRediscoverSummary: String = ""
)

data class NetworkSnapshot(
    val lanConnected: Boolean = false,
    val internetConnected: Boolean = false,
    val transport: String = "NONE",
    val lanIps: List<String> = emptyList(),
    val gatewayIp: String = "",
    val switchIp: String = "",
    val switchMac: String = "",
    val subnetPrefix: Int = 24,
    val mdnsRunning: Boolean = false,
    val httpRunning: Boolean = false
)

data class UpdateSnapshot(
    val status: UpdateStatus = UpdateStatus.IDLE,
    val currentVersion: String = LanConstants.APP_VERSION_NAME,
    val latestVersion: String = "",
    val releaseTitle: String = "",
    val releaseNotes: String = "",
    val publishedAt: String = "",
    val apkFileName: String = "",
    val apkDownloadUrl: String = "",
    val apkSizeBytes: Long = 0L,
    val downloadedBytes: Long = 0L,
    val downloadProgress: Int = 0,
    val updateAvailable: Boolean = false,
    val lastCheckedTime: String = "",
    val message: String = ""
)

data class CentralServerSnapshot(
    val configuredUrl: String = "",
    val activeServerUrl: String = "",
    val discoveredLanUrl: String = "",
    val connected: Boolean = false,
    val transportMode: String = "IDLE",
    val shortId: String = "",
    val pairingCode: String = "",
    val approved: Boolean = true,
    val appliedRevision: Int = 0,
    val lastSyncTime: String = "",
    val message: String = "Đang dò Server Trung Tâm trong LAN hoặc chờ nhập địa chỉ Server..."
)

data class CommandResult(
    val ok: Boolean,
    val message: String,
    val data: JSONObject? = null
) {
    fun toJson(): JSONObject = JSONObject().apply {
        put("ok", ok)
        put("message", message)
        if (data != null) {
            put("data", data)
        }
    }
}

/**
 * Hợp đồng điều phối lệnh từ máy chủ HTTP LAN vào tầng ứng dụng Android.
 */
interface LanCommandDispatcher {
    fun onConfigUpdated(newConfig: AppConfig, connectNow: Boolean): CommandResult
    fun onConfigUpdated(newConfig: AppConfig, connectNow: Boolean, fromCentralServer: Boolean): CommandResult =
        onConfigUpdated(newConfig, connectNow)
    fun onActionRequested(action: String, payload: JSONObject): CommandResult
    fun onCardScanRequested(cardCode: String, submit: Boolean): CommandResult
    fun onUpdateCheckRequested(repoOverride: String = ""): CommandResult =
        CommandResult(ok = false, message = "Chức năng kiểm tra cập nhật chưa được gắn kết.")
    fun onUpdateInstallRequested(forceInstall: Boolean = false, directApkUrl: String = ""): CommandResult =
        CommandResult(ok = false, message = "Chức năng cài đặt cập nhật chưa được gắn kết.")
}

/**
 * Hợp đồng quản lý cụm nhiều thiết bị TV Box trong cùng mạng LAN (dò tìm tự động, quét subnet và thêm thủ công).
 */
interface LanPeerController {
    fun listPeers(currentConfig: AppConfig): List<PeerDeviceInfo> =
        AppStateHub.getPeersSnapshot(currentConfig)

    fun onPortalPeersRequested(currentConfig: AppConfig) {}

    fun isScanning(): Boolean = false

    fun triggerLanScanAsync(): CommandResult =
        CommandResult(ok = true, message = "Đã gửi yêu cầu quét các thiết bị TV Box trong mạng LAN.")

    fun addManualPeer(rawAddress: String): CommandResult =
        CommandResult(ok = false, message = "Bộ quản lý thiết bị LAN chưa được khởi tạo.")

    fun removePeer(targetKey: String): CommandResult {
        val removed = AppStateHub.removePeer(targetKey)
        return if (removed) {
            CommandResult(ok = true, message = "Đã xóa thiết bị khỏi danh sách theo dõi.")
        } else {
            CommandResult(ok = false, message = "Không tìm thấy thiết bị cần xóa.")
        }
    }
}

/**
 * Kho lưu trữ cấu hình ứng dụng trong SharedPreferences có cơ chế thông báo thay đổi đa luồng
 * và tự động sinh `deviceId` duy nhất bền vững cho từng TV Box.
 */
class AppConfigStore(context: Context) {
    private val appContext = context.applicationContext
    private val prefs = appContext.getSharedPreferences(LanConstants.PREFS_NAME, Context.MODE_PRIVATE)

    companion object {
        private val listeners = CopyOnWriteArrayList<(AppConfig) -> Unit>()

        fun addListener(listener: (AppConfig) -> Unit) {
            listeners.addIfAbsent(listener)
        }

        fun removeListener(listener: (AppConfig) -> Unit) {
            listeners.remove(listener)
        }

        private fun notifyListeners(config: AppConfig) {
            for (listener in listeners) {
                try {
                    listener(config)
                } catch (_: Exception) {
                }
            }
        }
        /**
         * Chuẩn hóa địa chỉ trang Web đích, giữ mặc định là Đón Trả (`https://dontrahs.com`)
         * và hỗ trợ đầy đủ `https://diemdanhhs.com`, `https://paluzz.com` cũng như tên miền tùy chỉnh.
         */
        fun normalizeTargetUrl(rawUrl: String): String {
            val trimmed = rawUrl.trim().trimEnd('/')
            if (trimmed.isEmpty()) {
                return LanConstants.DEFAULT_TARGET_URL
            }
            val lower = trimmed.lowercase(Locale.ROOT)
            return when {
                lower == "dontrahs.com" || lower == "www.dontrahs.com" ||
                    lower == "http://dontrahs.com" || lower == "https://dontrahs.com" ||
                    lower == "http://www.dontrahs.com" || lower == "https://www.dontrahs.com" ->
                    LanConstants.DONTRA_TARGET_URL

                lower == "diemdanhhs.com" || lower == "www.diemdanhhs.com" ||
                    lower == "http://diemdanhhs.com" || lower == "https://diemdanhhs.com" ||
                    lower == "http://www.diemdanhhs.com" || lower == "https://www.diemdanhhs.com" ->
                    LanConstants.DIEMDANH_TARGET_URL

                lower == "paluzz.com" || lower == "www.paluzz.com" ||
                    lower == "http://paluzz.com" || lower == "https://paluzz.com" ||
                    lower == "http://www.paluzz.com" || lower == "https://www.paluzz.com" ->
                    LanConstants.PALUZZ_TARGET_URL

                trimmed.startsWith("http://", ignoreCase = true) ||
                    trimmed.startsWith("https://", ignoreCase = true) -> trimmed

                else -> "https://$trimmed"
            }
        }

        /**
         * Ánh xạ thông minh đường dẫn con khi chuyển đổi qua lại giữa 3 hệ thống
         * (`dontrahs.com`, `diemdanhhs.com`, `paluzz.com`) để không bao giờ rơi vào trang `/404`.
         */
        fun normalizeRouteForDomain(targetUrl: String, route: String): String {
            val clean = route.trim()
            if (clean.isEmpty()) return ""
            val lowerTarget = targetUrl.lowercase(Locale.ROOT)
            return when {
                lowerTarget.contains("dontrahs.com") -> when (clean) {
                    "/tin-hieu-diem-danh" -> "/tin-hieu-don-tra"
                    "/danh-sach-diem-danh" -> "/danh-sach-don-tra"
                    "/trang-thai-diem-danh" -> "/trang-thai-don-tra"
                    "/quy-dinh-diem-danh" -> "/quy-dinh-don-tra"
                    "/tin-hieu-toan-don-vi" -> "/tin-hieu-toan-truong"
                    else -> clean
                }
                lowerTarget.contains("paluzz.com") -> when (clean) {
                    "/tin-hieu-toan-truong" -> "/tin-hieu-toan-don-vi"
                    else -> clean
                }
                lowerTarget.contains("diemdanhhs.com") -> when (clean) {
                    "/tin-hieu-toan-don-vi" -> "/tin-hieu-toan-truong"
                    else -> clean
                }
                else -> clean
            }
        }

        private const val DEFAULT_CENTRAL_LAN_PORT = 9090
        private val IPV4_LITERAL_REGEX = Regex("^\\d{1,3}(?:\\.\\d{1,3}){3}$")
        private val PRIVATE_172_REGEX = Regex("^172\\.(1[6-9]|2[0-9]|3[0-1])\\..*")

        fun isExplicitLanOnlyServerSetting(rawUrl: String): Boolean {
            val clean = rawUrl.trim().lowercase(Locale.ROOT)
            return clean == "local" || clean == "lan" || clean == "off" || clean == "none"
        }

        fun normalizeSingleCentralServerUrl(rawUrl: String): String {
            var s = rawUrl.trim()
            if (s.isEmpty() || isExplicitLanOnlyServerSetting(s)) return ""
            s = s.substringBefore('#').substringBefore('?').trim()
            if (s.isEmpty()) return ""

            var autoAttachLanPort = false
            s = when {
                s.startsWith("ws://", ignoreCase = true) -> "http://" + s.substring(5)
                s.startsWith("wss://", ignoreCase = true) -> "https://" + s.substring(6)
                s.startsWith("http://", ignoreCase = true) || s.startsWith("https://", ignoreCase = true) -> s
                !s.contains("://") -> {
                    val hostAndPort = s.substringBefore('/')
                    val rawHost: String
                    val explicitPort: Int?
                    if (hostAndPort.startsWith("[")) {
                        rawHost = hostAndPort.substringBefore(']', hostAndPort) + "]"
                        explicitPort = hostAndPort.substringAfter("]:", "").toIntOrNull()
                    } else if (hostAndPort.count { it == ':' } == 1) {
                        rawHost = hostAndPort.substringBefore(':')
                        explicitPort = hostAndPort.substringAfter(':').toIntOrNull()
                    } else {
                        rawHost = hostAndPort
                        explicitPort = null
                    }
                    val lowerHost = rawHost.lowercase(Locale.ROOT)
                    val isLocalHost = lowerHost == "localhost" ||
                        lowerHost == "[::1]" ||
                        lowerHost.startsWith("127.") ||
                        lowerHost.startsWith("10.") ||
                        lowerHost.startsWith("192.168.") ||
                        PRIVATE_172_REGEX.matches(lowerHost) ||
                        lowerHost.endsWith(".local")
                    val isIpv4 = IPV4_LITERAL_REGEX.matches(lowerHost)
                    when {
                        explicitPort == 443 -> "https://$s"
                        isLocalHost || isIpv4 -> {
                            if (explicitPort == null) autoAttachLanPort = true
                            "http://$s"
                        }
                        explicitPort != null -> "http://$s"
                        else -> "https://$s"
                    }
                }
                else -> return ""
            }

            return try {
                val uri = java.net.URI(s)
                val scheme = uri.scheme?.lowercase(Locale.ROOT) ?: return ""
                if (scheme != "http" && scheme != "https") return ""
                val host = uri.host?.lowercase(Locale.ROOT)?.trim() ?: return ""
                if (host.isEmpty()) return ""
                val resolvedPort = when {
                    uri.port > 0 -> uri.port
                    autoAttachLanPort && scheme == "http" -> DEFAULT_CENTRAL_LAN_PORT
                    else -> -1
                }
                val portPart = if (resolvedPort > 0 &&
                    !((scheme == "http" && resolvedPort == 80) || (scheme == "https" && resolvedPort == 443))
                ) {
                    ":$resolvedPort"
                } else {
                    ""
                }
                var cleanPath = (uri.rawPath ?: "").trimEnd('/')
                val lowerPath = cleanPath.lowercase(Locale.ROOT)
                for (suffix in listOf("/ws/device", "/ws/admin", "/api/device/sync", "/api/health", "/index.html")) {
                    if (lowerPath.endsWith(suffix)) {
                        cleanPath = cleanPath.dropLast(suffix.length).trimEnd('/')
                        break
                    }
                }
                "$scheme://$host$portPart$cleanPath"
            } catch (_: Throwable) {
                ""
            }
        }

        fun normalizeCentralServerUrl(rawUrl: String): String {
            if (rawUrl.isBlank()) return ""
            return rawUrl.split(',', ';')
                .map { normalizeSingleCentralServerUrl(it) }
                .filter { it.isNotEmpty() }
                .distinct()
                .joinToString(", ")
        }

        fun splitCentralServerUrls(rawUrl: String): List<String> {
            if (rawUrl.isBlank()) return emptyList()
            return rawUrl.split(',', ';')
                .map { normalizeSingleCentralServerUrl(it) }
                .filter { it.isNotEmpty() }
                .distinct()
        }
    }

    private fun generateFreshRandomDeviceId(excludeId: String = ""): String {
        repeat(8) {
            val candidate = UUID.randomUUID().toString().replace("-", "").lowercase(Locale.ROOT).take(6)
            if (candidate.length >= 4 && candidate != excludeId) {
                return candidate
            }
        }
        return UUID.randomUUID().toString().replace("-", "").lowercase(Locale.ROOT).take(6)
    }

    private fun ensurePersistentDeviceId(): String {
        val existing = LanHostIdentity.normalizeDeviceId(prefs.getString(LanConstants.KEY_DEVICE_ID, "") ?: "")
        if (existing.isNotEmpty()) return existing

        // Luôn sinh bằng UUID ngẫu nhiên độc lập (không lấy ANDROID_ID vì nhiều Android TV Box cùng lô ROM có chung ANDROID_ID!)
        val generated = generateFreshRandomDeviceId()
        prefs.edit().putString(LanConstants.KEY_DEVICE_ID, generated).apply()
        return generated
    }

    /**
     * Khóa bí mật 192-bit riêng biệt của từng TV Box dùng để xác thực với Server Trung Tâm (tuyệt đối không lộ ra /api/status).
     */
    @Synchronized
    fun getOrCreateCentralDeviceToken(): String {
        val existing = (prefs.getString(LanConstants.KEY_CENTRAL_DEVICE_TOKEN, "") ?: "").trim()
        if (existing.length >= 24) return existing
        val bytes = ByteArray(24)
        java.security.SecureRandom().nextBytes(bytes)
        val token = bytes.joinToString("") { "%02x".format(it) }
        prefs.edit().putString(LanConstants.KEY_CENTRAL_DEVICE_TOKEN, token).apply()
        return token
    }

    @Synchronized
    fun saveCentralDeviceToken(token: String) {
        val clean = token.trim()
        if (clean.length >= 16) {
            prefs.edit().putString(LanConstants.KEY_CENTRAL_DEVICE_TOKEN, clean).apply()
        }
    }

    /**
     * Mã ghép nối 6 chữ số (VD: `482-915`) hiển thị trên TV Box để quản trị viên ngồi ở nhà nhập ghép nối nhanh.
     */
    @Synchronized
    fun getOrCreateCentralPairingCode(): String {
        val existing = (prefs.getString(LanConstants.KEY_CENTRAL_PAIRING_CODE, "") ?: "").trim()
        if (existing.matches(Regex("\\d{3}-\\d{3}"))) return existing
        val num = (java.security.SecureRandom().nextInt(900_000) + 100_000).toString()
        val formatted = "${num.substring(0, 3)}-${num.substring(3)}"
        prefs.edit().putString(LanConstants.KEY_CENTRAL_PAIRING_CODE, formatted).apply()
        return formatted
    }

    @Synchronized
    fun saveCentralPairingCode(code: String) {
        val digits = code.filter { it.isDigit() }
        if (digits.length == 6) {
            val formatted = "${digits.substring(0, 3)}-${digits.substring(3)}"
            prefs.edit().putString(LanConstants.KEY_CENTRAL_PAIRING_CODE, formatted).apply()
        }
    }

    fun getCentralAppliedRevision(): Int =
        prefs.getInt(LanConstants.KEY_CENTRAL_APPLIED_REVISION, 0).coerceAtLeast(0)

    fun saveCentralAppliedRevision(revision: Int) {
        prefs.edit().putInt(LanConstants.KEY_CENTRAL_APPLIED_REVISION, revision.coerceAtLeast(0)).apply()
    }

    /**
     * Tự động đổi sang `deviceId` mới nếu phát hiện 2 TV Box cùng lô phần cứng / clone ROM
     * cắm chung vào 1 Switch mạng đang bị trùng mã `deviceId` từ bản cũ.
     */
    @Synchronized
    fun rotateDeviceIdOnCollision(collidingId: String): AppConfig {
        val current = load()
        if (current.deviceId != collidingId) return current
        val rotatedId = generateFreshRandomDeviceId(excludeId = collidingId)
        prefs.edit().putString(LanConstants.KEY_DEVICE_ID, rotatedId).apply()
        val updated = save(current.copy(deviceId = rotatedId))
        AppStateHub.deviceId = updated.deviceId
        AppStateHub.uniqueMdnsHostname = updated.uniqueFqdn
        AppStateHub.log(
            "WARN",
            "Phát hiện TV Box khác trên cùng Switch trùng mã định danh '$collidingId' -> đã tự tách sang mã mới '${updated.deviceId}'."
        )
        return updated
    }

    fun load(): AppConfig {
        val deviceId = ensurePersistentDeviceId()
        val rawUrl = (prefs.getString(LanConstants.KEY_TARGET_URL, LanConstants.DEFAULT_TARGET_URL)
            ?: LanConstants.DEFAULT_TARGET_URL).trim()
        val normalizedUrl = normalizeTargetUrl(rawUrl)
        val countdown = prefs.getInt(
            LanConstants.KEY_COUNTDOWN_SECONDS,
            LanConstants.DEFAULT_COUNTDOWN_SECONDS
        ).coerceIn(3, 300)

        val storedAutoRoute = prefs.getString(LanConstants.KEY_AUTO_ROUTE, null)
        val migratedAutoRoute = normalizeRouteForDomain(
            targetUrl = normalizedUrl,
            route = when {
                storedAutoRoute != null -> storedAutoRoute.trim()
                prefs.getBoolean(LanConstants.KEY_LEGACY_AUTO_CHECKIN, false) -> "/check-in-out"
                else -> ""
            }
        )

        val resolvedAutoInstall = if (!prefs.getBoolean(LanConstants.KEY_AUTO_INSTALL_V2_DEFAULTED, false)) {
            prefs.edit()
                .putBoolean(LanConstants.KEY_AUTO_INSTALL_UPDATE, true)
                .putBoolean(LanConstants.KEY_AUTO_INSTALL_V2_DEFAULTED, true)
                .apply()
            true
        } else {
            prefs.getBoolean(LanConstants.KEY_AUTO_INSTALL_UPDATE, true)
        }

        return AppConfig(
            username = (prefs.getString(LanConstants.KEY_USERNAME, "") ?: "").trim(),
            password = (prefs.getString(LanConstants.KEY_PASSWORD, "") ?: "").trim(),
            targetUrl = normalizedUrl,
            autoRouteAfterLogin = migratedAutoRoute,
            countdownSeconds = countdown,
            deviceName = (prefs.getString(LanConstants.KEY_DEVICE_NAME, LanConstants.DEFAULT_DEVICE_NAME)
                ?: LanConstants.DEFAULT_DEVICE_NAME).trim().ifEmpty { LanConstants.DEFAULT_DEVICE_NAME },
            adminPin = (prefs.getString(LanConstants.KEY_ADMIN_PIN, "") ?: "").trim(),
            githubRepo = (prefs.getString(LanConstants.KEY_GITHUB_REPO, LanConstants.DEFAULT_GITHUB_REPO)
                ?: LanConstants.DEFAULT_GITHUB_REPO).trim().ifEmpty { LanConstants.DEFAULT_GITHUB_REPO },
            githubToken = (prefs.getString(LanConstants.KEY_GITHUB_TOKEN, "") ?: "").trim(),
            autoCheckUpdate = prefs.getBoolean(LanConstants.KEY_AUTO_CHECK_UPDATE, true),
            autoInstallUpdate = resolvedAutoInstall,
            dismissedUpdateVersion = (prefs.getString(LanConstants.KEY_DISMISSED_UPDATE_VERSION, "") ?: "").trim(),
            deviceId = deviceId,
            mdnsAlias = LanHostIdentity.slugifyDnsPart(prefs.getString(LanConstants.KEY_MDNS_ALIAS, "") ?: ""),
            kioskWatchdogEnabled = prefs.getBoolean(LanConstants.KEY_KIOSK_WATCHDOG_ENABLED, true),
            centralServerUrl = normalizeCentralServerUrl(prefs.getString(LanConstants.KEY_CENTRAL_SERVER_URL, "") ?: ""),
            centralEnrollmentKey = (prefs.getString(LanConstants.KEY_CENTRAL_ENROLLMENT_KEY, "") ?: "").trim(),
            schoolGroup = (prefs.getString(LanConstants.KEY_SCHOOL_GROUP, "") ?: "").trim()
        )
    }

    fun save(config: AppConfig): AppConfig {
        val resolvedDeviceId = LanHostIdentity.normalizeDeviceId(config.deviceId).ifEmpty {
            ensurePersistentDeviceId()
        }
        val sanitizedUrl = normalizeTargetUrl(config.targetUrl)
        val sanitizedAlias = LanHostIdentity.slugifyDnsPart(config.mdnsAlias)
        val sanitized = config.copy(
            username = config.username.trim(),
            password = config.password.trim(),
            targetUrl = sanitizedUrl,
            autoRouteAfterLogin = normalizeRouteForDomain(sanitizedUrl, config.autoRouteAfterLogin),
            countdownSeconds = config.countdownSeconds.coerceIn(3, 300),
            deviceName = config.deviceName.trim().ifEmpty { LanConstants.DEFAULT_DEVICE_NAME },
            adminPin = config.adminPin.trim(),
            githubRepo = config.githubRepo.trim(),
            githubToken = config.githubToken.trim(),
            deviceId = resolvedDeviceId,
            mdnsAlias = sanitizedAlias,
            dismissedUpdateVersion = config.dismissedUpdateVersion.trim(),
            centralServerUrl = normalizeCentralServerUrl(config.centralServerUrl),
            centralEnrollmentKey = config.centralEnrollmentKey.trim(),
            schoolGroup = config.schoolGroup.trim()
        )

        prefs.edit()
            .putString(LanConstants.KEY_USERNAME, sanitized.username)
            .putString(LanConstants.KEY_PASSWORD, sanitized.password)
            .putString(LanConstants.KEY_TARGET_URL, sanitized.targetUrl)
            .putString(LanConstants.KEY_AUTO_ROUTE, sanitized.autoRouteAfterLogin)
            .putBoolean(LanConstants.KEY_LEGACY_AUTO_CHECKIN, sanitized.autoRouteAfterLogin == "/check-in-out")
            .putInt(LanConstants.KEY_COUNTDOWN_SECONDS, sanitized.countdownSeconds)
            .putString(LanConstants.KEY_DEVICE_NAME, sanitized.deviceName)
            .putString(LanConstants.KEY_ADMIN_PIN, sanitized.adminPin)
            .putString(LanConstants.KEY_GITHUB_REPO, sanitized.githubRepo)
            .putString(LanConstants.KEY_GITHUB_TOKEN, sanitized.githubToken)
            .putBoolean(LanConstants.KEY_AUTO_CHECK_UPDATE, sanitized.autoCheckUpdate)
            .putBoolean(LanConstants.KEY_AUTO_INSTALL_UPDATE, sanitized.autoInstallUpdate)
            .putBoolean(LanConstants.KEY_AUTO_INSTALL_V2_DEFAULTED, true)
            .putString(LanConstants.KEY_DISMISSED_UPDATE_VERSION, sanitized.dismissedUpdateVersion)
            .putString(LanConstants.KEY_DEVICE_ID, sanitized.deviceId)
            .putString(LanConstants.KEY_MDNS_ALIAS, sanitized.mdnsAlias)
            .putBoolean(LanConstants.KEY_KIOSK_WATCHDOG_ENABLED, sanitized.kioskWatchdogEnabled)
            .putString(LanConstants.KEY_CENTRAL_SERVER_URL, sanitized.centralServerUrl)
            .putString(LanConstants.KEY_CENTRAL_ENROLLMENT_KEY, sanitized.centralEnrollmentKey)
            .putString(LanConstants.KEY_SCHOOL_GROUP, sanitized.schoolGroup)
            .apply()

        notifyListeners(sanitized)
        return sanitized
    }

    fun loadManualPeerEndpoints(): Set<String> {
        val rawSet = prefs.getStringSet(LanConstants.KEY_MANUAL_PEERS, emptySet()) ?: emptySet()
        return rawSet.mapNotNull { it?.trim()?.takeIf(String::isNotEmpty) }.toSet()
    }

    fun saveManualPeerEndpoints(endpoints: Set<String>) {
        prefs.edit().putStringSet(LanConstants.KEY_MANUAL_PEERS, endpoints.toSet()).apply()
    }
}

/**
 * Trung tâm trạng thái thời gian thực (Thread-safe State Hub) kết nối giữa UI trên TV Box,
 * danh sách các máy TV Box lân cận trong LAN, LAN Portal và GitHub Updater.
 */
object AppStateHub {
    private const val MAX_LOGS = 150
    private const val PEER_STALE_TIMEOUT_MS = 45_000L
    private const val PEER_FORGET_AUTO_MS = 24L * 3_600_000L
    private val startedAtMs: Long = System.currentTimeMillis()

    private val screenRef = AtomicReference(ScreenType.BACKGROUND)
    private val webViewRef = AtomicReference(WebViewSnapshot())
    private val networkRef = AtomicReference(NetworkSnapshot())
    private val updateRef = AtomicReference(UpdateSnapshot())
    private val centralRef = AtomicReference(CentralServerSnapshot())
    private val activeActivityRef = AtomicReference<WeakReference<Activity>?>(null)

    private val remotePeers = ConcurrentHashMap<String, PeerDeviceInfo>()

    @Volatile
    var countdownRemainingSeconds: Int = 0

    @Volatile
    var countdownPaused: Boolean = false

    @Volatile
    var httpPort: Int = LanConstants.DEFAULT_HTTP_PORT

    @Volatile
    var mdnsHostname: String = LanConstants.DEFAULT_MDNS_FQDN

    @Volatile
    var uniqueMdnsHostname: String = ""

    @Volatile
    var deviceId: String = ""

    @Volatile
    var isSharedHostnameCoordinator: Boolean = true

    @Volatile
    var backgroundEnteredAtElapsedMs: Long = 0L

    @Volatile
    var lastForegroundScreen: ScreenType = ScreenType.MAIN

    @Volatile
    var systemFlowPauseUntilElapsedMs: Long = 0L

    @Volatile
    var lastCardActivityElapsedMs: Long = 0L

    @Volatile
    var accessibilityEnabled: Boolean = false
        private set

    @Volatile
    var allMandatoryPermissionsGranted: Boolean = true
        private set

    @Volatile
    var grantedMandatoryPermissions: Int = 0
        private set

    @Volatile
    var totalMandatoryPermissions: Int = 0
        private set

    @Volatile
    var isDeviceOwner: Boolean = false
        private set

    @Volatile
    var isDefaultHomeLauncher: Boolean = false
        private set

    @Volatile
    var tvHomeAliasEnabled: Boolean = false
        private set

    @Volatile
    var batteryOptimizationIgnored: Boolean = false
        private set

    fun setAccessibilityEnabledState(enabled: Boolean, notify: Boolean = true) {
        val prev = accessibilityEnabled
        accessibilityEnabled = enabled
        if (notify && prev != enabled) {
            notifyStateChanged()
        }
    }

    fun setSystemHomeState(defaultHome: Boolean, aliasEnabled: Boolean, notify: Boolean = true) {
        val changed = (isDefaultHomeLauncher != defaultHome) || (tvHomeAliasEnabled != aliasEnabled)
        isDefaultHomeLauncher = defaultHome
        tvHomeAliasEnabled = aliasEnabled
        if (notify && changed) {
            notifyStateChanged()
        }
    }

    fun setBatteryOptimizationState(ignored: Boolean, notify: Boolean = false) {
        val changed = batteryOptimizationIgnored != ignored
        batteryOptimizationIgnored = ignored
        if (notify && changed) {
            notifyStateChanged()
        }
    }

    fun setAllMandatoryPermissionsGrantedState(granted: Boolean, notify: Boolean = true) {
        val prev = allMandatoryPermissionsGranted
        allMandatoryPermissionsGranted = granted
        if (notify && prev != granted) {
            notifyStateChanged()
        }
    }

    fun setMandatoryPermissionsCounts(granted: Int, total: Int, deviceOwner: Boolean) {
        grantedMandatoryPermissions = granted.coerceAtLeast(0)
        totalMandatoryPermissions = total.coerceAtLeast(0)
        isDeviceOwner = deviceOwner
    }

    fun refreshAccessibilityState(context: Context): Boolean {
        val enabled = com.example.cardreader.CardReaderAccessibilityService.isEnabled(context)
        runCatching {
            StartupMandatoryPermissions.evaluate(context)
        }
        setAccessibilityEnabledState(enabled, notify = true)
        return enabled
    }

    fun recordCardActivity(nowElapsedMs: Long = android.os.SystemClock.elapsedRealtime()) {
        lastCardActivityElapsedMs = nowElapsedMs
    }

    fun pauseKioskWatchdogForSystemFlow(durationMs: Long = 90_000L) {
        systemFlowPauseUntilElapsedMs = android.os.SystemClock.elapsedRealtime() + durationMs
    }

    fun buildConfigBackupJson(config: AppConfig, manualPeers: Set<String> = emptySet()): JSONObject {
        val peersArr = JSONArray()
        manualPeers.sorted().forEach { peersArr.put(it) }
        return JSONObject().apply {
            put("app", "CardReader")
            put("backupSchema", 1)
            put("exportedAtMs", System.currentTimeMillis())
            put("versionName", LanConstants.APP_VERSION_NAME)
            put("sourceDeviceId", config.deviceId)
            put(
                "config",
                JSONObject().apply {
                    put("deviceName", config.deviceName)
                    put("schoolGroup", config.schoolGroup)
                    put("username", config.username)
                    put("password", config.password)
                    put("targetUrl", config.targetUrl)
                    put("autoRouteAfterLogin", config.autoRouteAfterLogin)
                    put("countdownSeconds", config.countdownSeconds)
                    put("mdnsAlias", config.mdnsAlias)
                    put("adminPin", config.adminPin)
                    put("githubRepo", config.githubRepo)
                    put("githubToken", config.githubToken)
                    put("autoCheckUpdate", config.autoCheckUpdate)
                    put("autoInstallUpdate", config.autoInstallUpdate)
                    put("kioskWatchdogEnabled", config.kioskWatchdogEnabled)
                    put("centralServerUrl", config.centralServerUrl)
                    put("centralEnrollmentKey", config.centralEnrollmentKey)
                }
            )
            put("manualPeers", peersArr)
        }
    }

    fun mergeConfigFromBackupJson(
        currentConfig: AppConfig,
        root: JSONObject,
        restoreDeviceId: Boolean = false
    ): Pair<AppConfig, Set<String>?> {
        val cfgObj = root.optJSONObject("config") ?: root
        val nextId = if (restoreDeviceId) {
            LanHostIdentity.normalizeDeviceId(root.optString("sourceDeviceId", cfgObj.optString("deviceId", "")))
                .ifEmpty { currentConfig.deviceId }
        } else {
            currentConfig.deviceId
        }
        val incomingPass = cfgObj.optString("password", "")
        val incomingToken = cfgObj.optString("githubToken", "")
        val merged = currentConfig.copy(
            deviceId = nextId,
            deviceName = cfgObj.optString("deviceName", currentConfig.deviceName).trim().ifEmpty { currentConfig.deviceName },
            schoolGroup = cfgObj.optString("schoolGroup", currentConfig.schoolGroup).trim(),
            username = cfgObj.optString("username", currentConfig.username).trim(),
            password = if (incomingPass.isNotEmpty()) incomingPass else currentConfig.password,
            targetUrl = AppConfigStore.normalizeTargetUrl(cfgObj.optString("targetUrl", currentConfig.targetUrl)),
            autoRouteAfterLogin = cfgObj.optString("autoRouteAfterLogin", currentConfig.autoRouteAfterLogin).trim(),
            countdownSeconds = cfgObj.optInt("countdownSeconds", currentConfig.countdownSeconds).coerceIn(3, 300),
            mdnsAlias = LanHostIdentity.slugifyDnsPart(cfgObj.optString("mdnsAlias", currentConfig.mdnsAlias)),
            adminPin = if (cfgObj.has("adminPin")) cfgObj.optString("adminPin", "").trim() else currentConfig.adminPin,
            githubRepo = cfgObj.optString("githubRepo", currentConfig.githubRepo).trim().ifEmpty { currentConfig.githubRepo },
            githubToken = if (incomingToken.isNotEmpty()) incomingToken else currentConfig.githubToken,
            autoCheckUpdate = cfgObj.optBoolean("autoCheckUpdate", currentConfig.autoCheckUpdate),
            autoInstallUpdate = cfgObj.optBoolean("autoInstallUpdate", currentConfig.autoInstallUpdate),
            kioskWatchdogEnabled = cfgObj.optBoolean("kioskWatchdogEnabled", currentConfig.kioskWatchdogEnabled),
            centralServerUrl = AppConfigStore.normalizeCentralServerUrl(cfgObj.optString("centralServerUrl", currentConfig.centralServerUrl)),
            centralEnrollmentKey = cfgObj.optString("centralEnrollmentKey", currentConfig.centralEnrollmentKey).trim()
        )
        val peersArr = root.optJSONArray("manualPeers")
        val manualSet = if (peersArr != null) {
            val out = LinkedHashSet<String>()
            for (i in 0 until peersArr.length()) {
                val p = peersArr.optString(i, "").trim()
                if (p.isNotEmpty()) out.add(p)
            }
            out
        } else {
            null
        }
        return merged to manualSet
    }

    private val logs = ConcurrentLinkedDeque<LogEntry>()
    private val stateListeners = CopyOnWriteArrayList<() -> Unit>()

    fun addStateListener(listener: () -> Unit) {
        stateListeners.addIfAbsent(listener)
    }

    fun removeStateListener(listener: () -> Unit) {
        stateListeners.remove(listener)
    }

    fun notifyExternalStateChanged() {
        notifyStateChanged()
    }

    private fun notifyStateChanged() {
        for (listener in stateListeners) {
            try {
                listener()
            } catch (_: Exception) {
            }
        }
    }

    fun setActiveActivity(activity: Activity?, screenType: ScreenType) {
        if (activity != null) {
            activeActivityRef.set(WeakReference(activity))
            screenRef.set(screenType)
            if (screenType != ScreenType.BACKGROUND) {
                lastForegroundScreen = screenType
            }
            backgroundEnteredAtElapsedMs = 0L
        } else {
            activeActivityRef.set(null)
            screenRef.set(ScreenType.BACKGROUND)
            if (backgroundEnteredAtElapsedMs == 0L) {
                backgroundEnteredAtElapsedMs = android.os.SystemClock.elapsedRealtime()
            }
        }
        notifyStateChanged()
    }

    fun clearActiveActivityIfMatches(activity: Activity) {
        val current = activeActivityRef.get()?.get()
        if (current === activity) {
            activeActivityRef.set(null)
            screenRef.set(ScreenType.BACKGROUND)
            backgroundEnteredAtElapsedMs = android.os.SystemClock.elapsedRealtime()
            notifyStateChanged()
        }
    }

    fun getActiveActivity(): Activity? = activeActivityRef.get()?.get()

    fun getScreenType(): ScreenType = screenRef.get()

    fun updateWebView(transform: (WebViewSnapshot) -> WebViewSnapshot) {
        while (true) {
            val prev = webViewRef.get()
            val next = transform(prev)
            if (webViewRef.compareAndSet(prev, next)) {
                break
            }
        }
        notifyStateChanged()
    }

    fun getWebViewSnapshot(): WebViewSnapshot = webViewRef.get()

    fun updateNetwork(transform: (NetworkSnapshot) -> NetworkSnapshot) {
        while (true) {
            val prev = networkRef.get()
            val next = transform(prev)
            if (networkRef.compareAndSet(prev, next)) {
                break
            }
        }
        notifyStateChanged()
    }

    fun getNetworkSnapshot(): NetworkSnapshot = networkRef.get()

    fun updateGithubState(transform: (UpdateSnapshot) -> UpdateSnapshot) {
        while (true) {
            val prev = updateRef.get()
            val next = transform(prev)
            if (updateRef.compareAndSet(prev, next)) {
                break
            }
        }
        notifyStateChanged()
    }

    fun getUpdateSnapshot(): UpdateSnapshot = updateRef.get()

    fun updateCentralState(transform: (CentralServerSnapshot) -> CentralServerSnapshot) {
        var changed = false
        while (true) {
            val prev = centralRef.get()
            val next = transform(prev)
            if (next == prev) {
                return
            }
            if (centralRef.compareAndSet(prev, next)) {
                changed = true
                break
            }
        }
        if (changed) {
            notifyStateChanged()
        }
    }

    fun getCentralSnapshot(): CentralServerSnapshot = centralRef.get()

    /**
     * Cập nhật hoặc thêm một thiết bị TV Box lân cận vào danh bạ LAN thời gian thực.
     * Tự động khử trùng mã `deviceId` nếu phát hiện nhiều TV Box cùng lô ROM nhà máy có chung `deviceId` cũ
     * cắm vào cùng một Switch, đảm bảo không bao giờ bỏ sót hay ghi đè thiết bị.
     */
    fun upsertPeer(peer: PeerDeviceInfo) {
        val selfId = deviceId
        val selfIps = networkRef.get().lanIps.toSet()
        if (peer.ip.isNotBlank() && peer.ip in selfIps && peer.port == httpPort) {
            return
        }
        if (peer.ip.isBlank() && selfId.isNotEmpty() && peer.deviceId == selfId) {
            return
        }

        val rawPeerId = peer.deviceId.trim().ifEmpty {
            "ip-${peer.ip.replace('.', '-')}-${peer.port}"
        }
        val collidesWithSelf = selfId.isNotEmpty() && rawPeerId.equals(selfId, ignoreCase = true)
        val collidesWithAnotherOnlineBox = peer.ip.isNotBlank() && remotePeers.values.any { existing ->
            existing.deviceId.equals(rawPeerId, ignoreCase = true) &&
                (existing.ip != peer.ip || existing.port != peer.port) &&
                existing.online &&
                (peer.lastSeenMs - existing.lastSeenMs) < PEER_STALE_TIMEOUT_MS
        }

        val effectiveId = if ((collidesWithSelf || collidesWithAnotherOnlineBox) && peer.ip.isNotBlank()) {
            val ipSlug = peer.ip.replace('.', '-')
            if (peer.port == LanConstants.DEFAULT_HTTP_PORT) {
                "$rawPeerId-$ipSlug"
            } else {
                "$rawPeerId-$ipSlug-${peer.port}"
            }
        } else {
            rawPeerId
        }

        // Dọn bản ghi cũ của cùng một endpoint (ip:port) nếu thiết bị vừa chuyển từ khoá tạm sang deviceId mới
        if (peer.ip.isNotBlank()) {
            val staleKeysWithSameEndpoint = remotePeers.entries
                .filter { (key, existing) ->
                    key != effectiveId && existing.ip == peer.ip && existing.port == peer.port
                }
                .map { it.key }
            for (oldKey in staleKeysWithSameEndpoint) {
                remotePeers.remove(oldKey)
            }
        }

        val previous = remotePeers[effectiveId]
        val merged = peer.copy(
            deviceId = effectiveId,
            isSelf = false,
            manualAdded = peer.manualAdded || (previous?.manualAdded == true)
        )
        remotePeers[effectiveId] = merged
        if (previous == null) {
            log("INFO", "Phát hiện TV Box trong LAN: ${merged.deviceName} (${merged.ip}:${merged.port}).")
            notifyStateChanged()
        } else if (previous.online != merged.online || previous.ip != merged.ip || previous.deviceName != merged.deviceName) {
            notifyStateChanged()
        }
    }

    fun markPeerOfflineByEndpoint(ip: String, port: Int) {
        for ((key, existing) in remotePeers.entries) {
            if (existing.ip == ip && existing.port == port && existing.online) {
                remotePeers[key] = existing.copy(online = false)
                notifyStateChanged()
            }
        }
    }

    fun removePeer(targetKey: String): Boolean {
        val clean = targetKey.trim()
        if (clean.isEmpty()) return false
        var removed = remotePeers.remove(clean) != null
        for ((key, peer) in remotePeers.entries) {
            if (peer.endpoint == clean || peer.ip == clean) {
                if (remotePeers.remove(key) != null) {
                    removed = true
                }
            }
        }
        if (removed) notifyStateChanged()
        return removed
    }

    fun clearRemotePeersForTest() {
        remotePeers.clear()
    }

    /**
     * Trả về thông tin của chính máy TV Box hiện tại dưới dạng [PeerDeviceInfo].
     */
    fun buildSelfPeerInfo(config: AppConfig, nowMs: Long = System.currentTimeMillis()): PeerDeviceInfo {
        val net = networkRef.get()
        val web = webViewRef.get()
        val upd = updateRef.get()
        val resolvedId = config.deviceId.ifEmpty { deviceId }.ifEmpty { "localbox" }
        val primaryIp = net.lanIps.firstOrNull().orEmpty()
        val uniqueHost = config.uniqueFqdn
        val uptimeSec = ((nowMs - startedAtMs) / 1000L).coerceAtLeast(0L)

        return PeerDeviceInfo(
            deviceId = resolvedId,
            deviceName = config.deviceName,
            ip = primaryIp,
            port = httpPort,
            uniqueHostname = uniqueHost,
            schoolGroup = config.schoolGroup,
            isSelf = true,
            isCoordinator = isSharedHostnameCoordinator,
            online = true,
            manualAdded = false,
            transport = net.transport,
            internetConnected = net.internetConnected,
            currentScreen = screenRef.get().name,
            loginState = web.loginState.name,
            loggedInUser = web.loggedInUser,
            currentUrl = web.currentUrl,
            autoRouteAfterLogin = config.autoRouteAfterLogin,
            targetUrl = config.targetUrl,
            versionName = upd.currentVersion.ifEmpty { LanConstants.APP_VERSION_NAME },
            pinRequired = config.adminPin.isNotEmpty(),
            uptimeSeconds = uptimeSec,
            lastSeenMs = nowMs
        )
    }

    /**
     * Tính toán danh sách toàn bộ TV Box trong mạng LAN (gồm máy hiện tại + các máy lân cận)
     * và bầu chọn tất định máy giữ tên miền chung `diemdanh.local` để không xảy ra xung đột mDNS.
     */
    fun getPeersSnapshot(config: AppConfig, nowMs: Long = System.currentTimeMillis()): List<PeerDeviceInfo> {
        val activePeers = ArrayList<PeerDeviceInfo>()
        for ((key, peer) in remotePeers.entries) {
            val ageMs = (nowMs - peer.lastSeenMs).coerceAtLeast(0L)
            if (!peer.manualAdded && ageMs > PEER_FORGET_AUTO_MS) {
                remotePeers.remove(key)
                continue
            }
            val isCurrentlyOnline = peer.online && (ageMs <= PEER_STALE_TIMEOUT_MS || peer.manualAdded && ageMs <= 75_000L)
            val updatedPeer = if (peer.online != isCurrentlyOnline) {
                val next = peer.copy(online = isCurrentlyOnline)
                remotePeers[key] = next
                next
            } else {
                peer
            }
            activePeers.add(updatedPeer)
        }

        val selfPeer = buildSelfPeerInfo(config, nowMs)
        val allCandidates = ArrayList<PeerDeviceInfo>(1 + activePeers.size)
        allCandidates.add(selfPeer)
        allCandidates.addAll(activePeers)

        // Bầu chọn máy đại diện duy nhất giữ tên miền chung diemdanh.local trong các máy CardReader đang Online có IP hợp lệ
        val coordinatorDeviceId = allCandidates
            .filter { !it.isPaluzzApp && it.online && it.ip.isNotBlank() }
            .minWithOrNull(
                compareBy<PeerDeviceInfo> { if (it.transport.equals("ETHERNET", ignoreCase = true)) 0 else 1 }
                    .thenBy { NetworkUtils.ipv4SortKey(it.ip) }
                    .thenBy { it.deviceId }
            )?.deviceId ?: selfPeer.deviceId

        isSharedHostnameCoordinator = (coordinatorDeviceId == selfPeer.deviceId)

        return allCandidates
            .map { item -> item.copy(isCoordinator = !item.isPaluzzApp && item.deviceId == coordinatorDeviceId && item.online) }
            .sortedWith(
                compareByDescending<PeerDeviceInfo> { it.isSelf }
                    .thenByDescending { it.online }
                    .thenBy { NetworkUtils.ipv4SortKey(it.ip) }
                    .thenBy { if (it.isPaluzzApp) 1 else 0 }
                    .thenBy { it.deviceName.lowercase(Locale.ROOT) }
            )
    }

    /**
     * Bản tin định danh siêu nhẹ phục vụ UDP Heartbeat và `/api/lan/identity` khi quét mạng LAN.
     * Tuyệt đối không chứa mật khẩu, mã PIN hay GitHub Token.
     */
    fun buildIdentityJson(config: AppConfig): JSONObject {
        val peers = getPeersSnapshot(config)
        val selfInfo = peers.firstOrNull { it.isSelf } ?: buildSelfPeerInfo(config)
        return JSONObject().apply {
            put("ok", true)
            put("app", "CardReader")
            put("appType", "CARDREADER")
            put("softwareKey", selfInfo.resolvedSoftwareKey)
            put("softwareLabel", selfInfo.resolvedSoftwareLabel)
            put("protocol", 2)
            put("deviceId", selfInfo.deviceId)
            put("deviceName", selfInfo.deviceName)
            put("ip", selfInfo.ip)
            put("port", selfInfo.port)
            put("uniqueHostname", selfInfo.uniqueHostname)
            put("schoolGroup", selfInfo.schoolGroup)
            put("sharedHostname", LanConstants.DEFAULT_MDNS_FQDN)
            put("isCoordinator", selfInfo.isCoordinator)
            put("transport", selfInfo.transport)
            put("internetConnected", selfInfo.internetConnected)
            put("currentScreen", selfInfo.currentScreen)
            put("loginState", selfInfo.loginState)
            put("loggedInUser", selfInfo.loggedInUser)
            put("currentUrl", selfInfo.currentUrl)
            put("autoRouteAfterLogin", selfInfo.autoRouteAfterLogin)
            put("targetUrl", selfInfo.targetUrl)
            put("versionName", selfInfo.versionName)
            put("pinRequired", selfInfo.pinRequired)
            put("accessibilityEnabled", accessibilityEnabled)
            put("isDefaultHomeLauncher", isDefaultHomeLauncher)
            put("systemHomeOsEnabled", isDefaultHomeLauncher)
            put("batteryOptimizationIgnored", batteryOptimizationIgnored)
            put("allMandatoryPermissionsGranted", allMandatoryPermissionsGranted)
            put("uptimeSeconds", selfInfo.uptimeSeconds)
        }
    }

    fun log(level: String, message: String) {
        val now = System.currentTimeMillis()
        val formatted = SimpleDateFormat("HH:mm:ss", Locale.US).format(Date(now))
        logs.addFirst(LogEntry(now, formatted, level.uppercase(Locale.US), message))
        while (logs.size > MAX_LOGS) {
            logs.pollLast()
        }
    }

    fun clearLogs() {
        logs.clear()
        log("INFO", "Đã xóa nhật ký hệ thống theo yêu cầu từ LAN.")
    }

    fun getLogs(): List<LogEntry> = logs.toList()

    private val pixelCopyHandler: Handler by lazy {
        val ht = HandlerThread("CardReader-PixelCopy").apply {
            isDaemon = true
            start()
        }
        Handler(ht.looper)
    }

    internal fun computeScaledScreenshotDimensions(srcW: Int, srcH: Int, maxWidth: Int): Pair<Int, Int> {
        val cleanW = srcW.coerceAtLeast(1)
        val cleanH = srcH.coerceAtLeast(1)
        val limitW = maxWidth.coerceAtLeast(160)
        if (cleanW <= limitW) return cleanW to cleanH
        val scale = limitW.toFloat() / cleanW.toFloat()
        val dstW = (cleanW * scale).toInt().coerceAtLeast(1)
        val dstH = (cleanH * scale).toInt().coerceAtLeast(1)
        return dstW to dstH
    }

    internal fun isUniformBlankSamples(samples: IntArray): Boolean {
        if (samples.isEmpty()) return true
        val first = samples[0]
        val allIdentical = samples.all { it == first }
        if (!allIdentical) return false
        val alpha = (first ushr 24) and 0xFF
        val r = (first ushr 16) and 0xFF
        val g = (first ushr 8) and 0xFF
        val b = first and 0xFF
        // Buffer rỗng toàn trong suốt (alpha == 0) hoặc đen tuyền (RGB <= 2) khi Surface chưa gắn xong
        return alpha == 0 || (r <= 2 && g <= 2 && b <= 2)
    }

    private fun isBlankGpuBuffer(bmp: Bitmap): Boolean {
        val w = bmp.width
        val h = bmp.height
        if (w <= 2 || h <= 2) return true
        val xs = intArrayOf(w / 6, w / 2, (w * 5) / 6)
        val ys = intArrayOf(h / 6, h / 3, (h * 2) / 3, (h * 5) / 6)
        val samples = IntArray(xs.size * ys.size)
        var idx = 0
        for (y in ys) {
            for (x in xs) {
                samples[idx++] = bmp.getPixel(x.coerceIn(0, w - 1), y.coerceIn(0, h - 1))
            }
        }
        return isUniformBlankSamples(samples)
    }

    /**
     * Chụp ảnh màn hình hiện tại của TV Box để hiển thị Live Preview trên Web Tổng & Web LAN :8686:
     *  - Tầng 1 (Android 11–15 / API 30+ khi đã bật Trợ năng): `AccessibilityService.takeScreenshot(DEFAULT_DISPLAY)`
     *    chụp trực tiếp đầu ra HDMI (thấy rõ 100% trang GPU WebView `dontrahs.com`, hộp thoại hệ thống và Cài đặt Android TV).
     *  - Tầng 2 (Android 8–15 / API 26+ ngay cả khi chưa bật Trợ năng): `PixelCopy.request(activity.window, ...)`
     *    chụp bề mặt GPU Hardware-Accelerated của Chromium WebView trên luồng `HandlerThread` riêng (0 treo Main Looper).
     *  - Tầng 3 (Dự phòng API 24–25): `rootView.draw(canvas)` trên Main Looper.
     */
    fun captureScreenshotJpeg(maxWidth: Int = 960, quality: Int = 72, timeoutMs: Long = 2500L): ByteArray? {
        val safeMaxW = maxWidth.coerceIn(320, 1920)
        val safeQuality = quality.coerceIn(35, 92)

        // Tầng 1: Chụp toàn màn hình hệ thống qua AccessibilityService (API 30+)
        com.example.cardreader.CardReaderAccessibilityService.instance
            ?.captureSystemScreenshotJpeg(
                maxWidth = safeMaxW,
                quality = safeQuality,
                timeoutMs = (timeoutMs * 2L / 3L).coerceIn(850L, 1_800L),
            )
            ?.takeIf { it.isNotEmpty() }
            ?.let { return it }

        val activity = activeActivityRef.get()?.get() ?: return null
        if (activity.isFinishing || activity.isDestroyed) return null

        // Tầng 2: Chụp bề mặt GPU cửa sổ bằng PixelCopy (API 26+) khi gọi từ luồng nền
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && Looper.myLooper() != Looper.getMainLooper()) {
            val win = activity.window
            val decor = win?.peekDecorView()
            val srcW = decor?.width ?: 0
            val srcH = decor?.height ?: 0
            if (win != null && decor != null && decor.isShown && srcW > 0 && srcH > 0) {
                val (dstW, dstH) = computeScaledScreenshotDimensions(srcW, srcH, safeMaxW)
                val gpuBitmap = runCatching { Bitmap.createBitmap(dstW, dstH, Bitmap.Config.ARGB_8888) }.getOrNull()
                if (gpuBitmap != null) {
                    try {
                        var copyCode = -1
                        val copyLatch = CountDownLatch(1)
                        val requested = runCatching {
                            PixelCopy.request(
                                win,
                                gpuBitmap,
                                { code ->
                                    copyCode = code
                                    copyLatch.countDown()
                                },
                                pixelCopyHandler,
                            )
                            true
                        }.getOrDefault(false)
                        if (requested) {
                            copyLatch.await((timeoutMs / 2L).coerceIn(450L, 1_400L), TimeUnit.MILLISECONDS)
                        }
                        if (copyCode == PixelCopy.SUCCESS && !isBlankGpuBuffer(gpuBitmap)) {
                            val baos = ByteArrayOutputStream(48_000)
                            gpuBitmap.compress(Bitmap.CompressFormat.JPEG, safeQuality, baos)
                            val bytes = baos.toByteArray()
                            if (bytes.isNotEmpty()) return bytes
                        }
                    } catch (_: Throwable) {
                    } finally {
                        runCatching { gpuBitmap.recycle() }
                    }
                }
            }
        }

        // Tầng 3: Dự phòng vẽ View Tree bằng Canvas phần mềm
        var outputBytes: ByteArray? = null
        val latch = CountDownLatch(1)

        val captureTask = Runnable {
            try {
                val rootView = activity.window?.decorView?.rootView
                if (rootView != null && rootView.width > 0 && rootView.height > 0) {
                    val srcW = rootView.width
                    val srcH = rootView.height
                    val (dstW, dstH) = computeScaledScreenshotDimensions(srcW, srcH, safeMaxW)
                    val scale = dstW.toFloat() / srcW.toFloat()

                    val bitmap = Bitmap.createBitmap(dstW, dstH, Bitmap.Config.ARGB_8888)
                    try {
                        val canvas = Canvas(bitmap)
                        canvas.drawColor(Color.rgb(248, 250, 252))
                        canvas.scale(scale, scale)
                        rootView.draw(canvas)

                        val baos = ByteArrayOutputStream(40_000)
                        bitmap.compress(Bitmap.CompressFormat.JPEG, safeQuality, baos)
                        outputBytes = baos.toByteArray().takeIf { it.isNotEmpty() }
                    } finally {
                        runCatching { bitmap.recycle() }
                    }
                }
            } catch (_: Throwable) {
            } finally {
                latch.countDown()
            }
        }

        if (Looper.myLooper() == Looper.getMainLooper()) {
            captureTask.run()
        } else {
            Handler(Looper.getMainLooper()).post(captureTask)
            latch.await(timeoutMs.coerceIn(400L, 2_500L), TimeUnit.MILLISECONDS)
        }
        return outputBytes
    }

    /**
     * Xuất toàn bộ trạng thái hệ thống thành JSON chuẩn cho endpoint `/api/status` (không lộ mật khẩu/PIN/Token).
     */
    fun buildStatusJson(config: AppConfig): JSONObject {
        val net = networkRef.get()
        val web = webViewRef.get()
        val upd = updateRef.get()
        val central = centralRef.get()
        val peers = getPeersSnapshot(config)
        val selfPeer = peers.firstOrNull { it.isSelf } ?: buildSelfPeerInfo(config)
        val onlinePeerCount = peers.count { it.online }
        val primaryIp = net.lanIps.firstOrNull() ?: ""
        val uptimeSec = ((System.currentTimeMillis() - startedAtMs) / 1000L).coerceAtLeast(0L)

        val lanIpsArray = JSONArray()
        net.lanIps.forEach { lanIpsArray.put(it) }

        val logsArray = JSONArray()
        logs.take(80).forEach { entry ->
            logsArray.put(
                JSONObject().apply {
                    put("timestampMs", entry.timestampMs)
                    put("time", entry.timeFormatted)
                    put("level", entry.level)
                    put("message", entry.message)
                }
            )
        }

        val assignedSid = central.shortId.ifEmpty { HardwareBoxIdentity.getAssignedShortId() }
        val uniqueLocalHost = LanHostIdentity.buildShortIdLocalHostname(
            assignedShortId = assignedSid,
            deviceName = config.deviceName.ifBlank { config.schoolGroup },
            fallbackUniqueHost = selfPeer.uniqueHostname
        )

        val rootSnap = SystemRebootAndBootBridge.currentRootStatus
        val isDevOwner = rootSnap.shortLabel.contains("Device Owner", ignoreCase = true)

        return JSONObject().apply {
            put("ok", true)
            put("deviceId", selfPeer.deviceId)
            put("shortId", assignedSid)
            put("isRooted", rootSnap.isRooted)
            put("rootChecked", rootSnap.checked)
            put("isDeviceOwner", isDevOwner)
            put("rootStatusLabel", rootSnap.shortLabel)
            put("accessibilityEnabled", accessibilityEnabled)
            put("isDefaultHomeLauncher", isDefaultHomeLauncher)
            put("systemHomeOsEnabled", isDefaultHomeLauncher)
            put("batteryOptimizationIgnored", batteryOptimizationIgnored)
            put("tvHomeAliasEnabled", tvHomeAliasEnabled)
            put("allMandatoryPermissionsGranted", allMandatoryPermissionsGranted)
            put("grantedMandatoryPermissions", grantedMandatoryPermissions)
            put("totalMandatoryPermissions", totalMandatoryPermissions)
            put("hostname", mdnsHostname)
            put("uniqueHostname", selfPeer.uniqueHostname)
            put("uniqueLocalHost", uniqueLocalHost)
            put("uniqueLocalUrl", "http://$uniqueLocalHost:$httpPort")
            put("isCoordinator", selfPeer.isCoordinator)
            put("onlinePeerCount", onlinePeerCount)
            put("port", httpPort)
            put("lanIps", lanIpsArray)
            put("primaryUrl", "http://$mdnsHostname:$httpPort")
            put("uniqueUrl", "http://${selfPeer.uniqueHostname}:$httpPort")
            put("ipUrl", if (primaryIp.isNotEmpty()) "http://$primaryIp:$httpPort" else "")

            put(
                "network",
                JSONObject().apply {
                    put("lanConnected", net.lanConnected || net.lanIps.isNotEmpty())
                    put("internetConnected", net.internetConnected)
                    put("transport", net.transport)
                    put("mdnsRunning", net.mdnsRunning)
                    put("httpRunning", net.httpRunning)
                }
            )

            put(
                "app",
                JSONObject().apply {
                    put("deviceId", selfPeer.deviceId)
                    put("deviceName", config.deviceName)
                    put("mdnsAlias", config.mdnsAlias)
                    put("uniqueHostname", selfPeer.uniqueHostname)
                    put("isCoordinator", selfPeer.isCoordinator)
                    put("onlinePeerCount", onlinePeerCount)
                    put("currentScreen", screenRef.get().name)
                    put("countdownRemaining", countdownRemainingSeconds)
                    put("countdownPaused", countdownPaused)
                    put("uptimeSeconds", uptimeSec)
                    put("pinRequired", config.adminPin.isNotEmpty())
                    put("isRooted", rootSnap.isRooted)
                    put("rootChecked", rootSnap.checked)
                    put("isDeviceOwner", isDevOwner)
                    put("rootStatusLabel", rootSnap.shortLabel)
                    put("accessibilityEnabled", accessibilityEnabled)
                    put("isDefaultHomeLauncher", isDefaultHomeLauncher)
                    put("systemHomeOsEnabled", isDefaultHomeLauncher)
                    put("tvHomeAliasEnabled", tvHomeAliasEnabled)
                    put("allMandatoryPermissionsGranted", allMandatoryPermissionsGranted)
                    put("grantedMandatoryPermissions", grantedMandatoryPermissions)
                    put("totalMandatoryPermissions", totalMandatoryPermissions)
                    put("versionName", upd.currentVersion.ifEmpty { LanConstants.APP_VERSION_NAME })
                }
            )

            put(
                "config",
                JSONObject().apply {
                    put("deviceId", selfPeer.deviceId)
                    put("username", config.username)
                    put("hasPassword", config.password.isNotEmpty())
                    put("targetUrl", config.targetUrl)
                    put("autoRouteAfterLogin", config.autoRouteAfterLogin)
                    put("countdownSeconds", config.countdownSeconds)
                    put("deviceName", config.deviceName)
                    put("mdnsAlias", config.mdnsAlias)
                    put("hasPin", config.adminPin.isNotEmpty())
                    put("githubRepo", "")
                    put("hasGithubToken", false)
                    put("autoCheckUpdate", config.autoCheckUpdate)
                    put("autoInstallUpdate", config.autoInstallUpdate)
                    put("dismissedUpdateVersion", config.dismissedUpdateVersion)
                    put("kioskWatchdogEnabled", config.kioskWatchdogEnabled)
                    put("centralServerUrl", config.centralServerUrl)
                    put("schoolGroup", config.schoolGroup)
                }
            )

            put(
                "central",
                JSONObject().apply {
                    put("configuredUrl", config.centralServerUrl)
                    put("activeServerUrl", central.activeServerUrl)
                    put("discoveredLanUrl", central.discoveredLanUrl)
                    put("connected", central.connected)
                    put("transportMode", central.transportMode)
                    put("pairingCode", central.pairingCode)
                    put("shortId", central.shortId.ifEmpty { HardwareBoxIdentity.getAssignedShortId() })
                    put("hwBoxId", HardwareBoxIdentity.getCachedOrDefault(selfPeer.deviceId).hwBoxId)
                    put("approved", central.approved)
                    put("appliedRevision", central.appliedRevision)
                    put("lastSyncTime", central.lastSyncTime)
                    put("message", central.message)
                }
            )

            put(
                "webview",
                JSONObject().apply {
                    put("currentUrl", web.currentUrl)
                    put("pageTitle", web.pageTitle)
                    put("isLoading", web.isLoading)
                    put("progress", web.progress)
                    put("loginState", web.loginState.name)
                    put("loggedInUser", web.loggedInUser)
                    put("lastError", web.lastError)
                    put("zoomPercent", web.zoomPercent)
                    put("usbScannersCount", web.usbScannersCount)
                    put("offlinePendingCards", web.offlinePendingCards)
                }
            )

            put(
                "update",
                JSONObject().apply {
                    put("status", upd.status.name)
                    put("currentVersion", upd.currentVersion)
                    put("latestVersion", upd.latestVersion)
                    put("releaseTitle", upd.releaseTitle)
                    put("releaseNotes", upd.releaseNotes)
                    put("publishedAt", upd.publishedAt)
                    put("apkFileName", upd.apkFileName)
                    put("apkDownloadUrl", upd.apkDownloadUrl)
                    put("apkSizeBytes", upd.apkSizeBytes)
                    put("downloadedBytes", upd.downloadedBytes)
                    put("downloadProgress", upd.downloadProgress)
                    val cleanDismissed = config.dismissedUpdateVersion.trim().trimStart('v', 'V')
                    val cleanLatest = upd.latestVersion.trim().trimStart('v', 'V')
                    val isDismissed = cleanDismissed.isNotEmpty() &&
                        cleanLatest.isNotEmpty() &&
                        cleanDismissed.equals(cleanLatest, ignoreCase = true)
                    put("updateAvailable", upd.updateAvailable && !isDismissed)
                    put("rawUpdateAvailable", upd.updateAvailable)
                    put("dismissedByAdmin", isDismissed)
                    put("mandatory", false)
                    put("lastCheckedTime", upd.lastCheckedTime)
                    put("message", upd.message)
                }
            )

            put("logs", logsArray)
        }
    }
}
