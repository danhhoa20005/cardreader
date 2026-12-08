package com.example.cardreader

import android.Manifest
import android.app.Activity
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.net.ConnectivityManager
import android.net.LinkProperties
import android.net.Network
import android.net.NetworkCapabilities
import android.net.NetworkRequest
import android.net.Uri
import android.net.wifi.WifiManager
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.view.KeyEvent
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat
import com.example.cardreader.lan.AppConfig
import com.example.cardreader.lan.AppConfigStore
import com.example.cardreader.lan.AppStateHub
import com.example.cardreader.lan.CommandResult
import com.example.cardreader.lan.GithubUpdater
import com.example.cardreader.lan.LanCommandDispatcher
import com.example.cardreader.lan.LanConstants
import com.example.cardreader.lan.LanHostIdentity
import com.example.cardreader.lan.LanHttpServer
import com.example.cardreader.lan.LanPeerDiscovery
import com.example.cardreader.lan.MdnsResponder
import com.example.cardreader.lan.NetworkUtils
import org.json.JSONObject
import java.util.Locale
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

/**
 * Dịch vụ chạy nền 24/7 trên Android TV Box:
 * - Duy trì máy chủ HTTP nội bộ tại cổng `8686`, mDNS riêng cho từng máy (`diemdanh-<box>.local:8686`)
 *   và bầu chọn máy đại diện cho cổng chung `diemdanh.local:8686` không xung đột.
 * - Tự động dò tìm toàn bộ TV Box đã cài thiết bị trong mạng LAN và hỗ trợ Reverse Proxy xuyên thiết bị.
 * - Điều phối chọn giao diện Web hiển thị trên TV Box và quản lý cập nhật OTA qua GitHub Releases.
 */
class LanControlService : Service(), LanCommandDispatcher {

    companion object {
        private const val CHANNEL_ID = "lan_control_server_channel"
        private const val NOTIFICATION_ID = 8686
        private const val PERIODIC_OTA_CHECK_MS = 6L * 60L * 60L * 1000L // Kiểm tra ngầm mỗi 6 giờ (không bắt buộc cài)

        @Volatile
        private var sharedUpdater: GithubUpdater? = null

        fun getUpdater(context: Context): GithubUpdater {
            val existing = sharedUpdater
            if (existing != null) return existing
            synchronized(this) {
                val again = sharedUpdater
                if (again != null) return again
                val created = GithubUpdater(context.applicationContext, AppConfigStore(context.applicationContext))
                sharedUpdater = created
                return created
            }
        }

        fun ensureStarted(context: Context) {
            val appContext = context.applicationContext
            val intent = Intent(appContext, LanControlService::class.java)
            try {
                ContextCompat.startForegroundService(appContext, intent)
            } catch (_: Exception) {
                try {
                    appContext.startService(intent)
                } catch (_: Exception) {
                }
            }
        }
    }

    private val mainHandler = Handler(Looper.getMainLooper())
    private lateinit var configStore: AppConfigStore
    private lateinit var githubUpdater: GithubUpdater
    private var httpServer: LanHttpServer? = null
    private var mdnsResponder: MdnsResponder? = null
    private var peerDiscovery: LanPeerDiscovery? = null
    private var connectivityManager: ConnectivityManager? = null
    private var networkCallback: ConnectivityManager.NetworkCallback? = null
    private var wifiLock: WifiManager.WifiLock? = null
    private var hasAutoCheckedUpdateOnBoot = false

    private val periodicUpdateCheckRunnable = object : Runnable {
        override fun run() {
            val cfg = configStore.load()
            if (cfg.autoCheckUpdate && cfg.githubRepo.isNotBlank()) {
                val net = AppStateHub.getNetworkSnapshot()
                if (net.internetConnected) {
                    githubUpdater.triggerCheckAsync(backgroundAutoCheck = true)
                }
            }
            mainHandler.postDelayed(this, PERIODIC_OTA_CHECK_MS)
        }
    }

    override fun onCreate() {
        super.onCreate()
        configStore = AppConfigStore(this)
        githubUpdater = getUpdater(this)
        startForegroundSafely()
        acquireWifiHighPerfLock()
        startServers()
        registerLanNetworkMonitor()
        scheduleInitialUpdateCheckIfConfigured()
        mainHandler.postDelayed(periodicUpdateCheckRunnable, PERIODIC_OTA_CHECK_MS)
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        startForegroundSafely()
        if (httpServer?.isRunning() != true ||
            mdnsResponder?.isRunning() != true ||
            peerDiscovery?.isRunning() != true
        ) {
            startServers()
        } else {
            refreshNetworkStateAndAnnounce()
        }
        return START_STICKY
    }

    override fun onBind(intent: Intent?): IBinder? = null

    private fun scheduleInitialUpdateCheckIfConfigured() {
        if (hasAutoCheckedUpdateOnBoot) return
        val cfg = configStore.load()
        if (cfg.autoCheckUpdate && cfg.githubRepo.isNotBlank()) {
            hasAutoCheckedUpdateOnBoot = true
            mainHandler.postDelayed({
                val net = AppStateHub.getNetworkSnapshot()
                if (net.internetConnected) {
                    githubUpdater.triggerCheckAsync(backgroundAutoCheck = true)
                }
            }, 5000L)
        }
    }

    private fun startForegroundSafely() {
        try {
            val nm = getSystemService(NOTIFICATION_SERVICE) as NotificationManager
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                val channel = NotificationChannel(
                    CHANNEL_ID,
                    getString(R.string.lan_service_channel_name),
                    NotificationManager.IMPORTANCE_LOW
                ).apply {
                    description = getString(R.string.lan_service_notification_text)
                    setShowBadge(false)
                }
                nm.createNotificationChannel(channel)
            }

            val notification = buildServiceNotification()
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
                startForeground(
                    NOTIFICATION_ID,
                    notification,
                    ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE
                )
            } else {
                startForeground(NOTIFICATION_ID, notification)
            }
        } catch (e: Exception) {
            AppStateHub.log("WARN", "Chạy dịch vụ LAN ở chế độ nền tiêu chuẩn (${e.javaClass.simpleName}).")
        }
    }

    private fun buildServiceNotification(): Notification {
        val openIntent = Intent(this, MainActivity::class.java).apply {
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
        }
        val pendingIntent = PendingIntent.getActivity(
            this,
            0,
            openIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
        val snap = AppStateHub.getNetworkSnapshot()
        val ipHint = snap.lanIps.firstOrNull()?.let { " (IP: http://$it:${AppStateHub.httpPort})" } ?: ""
        val contentText = "Hub LAN: http://${AppStateHub.mdnsHostname}:${AppStateHub.httpPort}$ipHint"

        return NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(R.mipmap.ic_launcher)
            .setContentTitle(getString(R.string.lan_service_notification_title))
            .setContentText(contentText)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setContentIntent(pendingIntent)
            .build()
    }

    private fun updateNotificationSilently() {
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
                ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
            ) {
                return
            }
            val nm = getSystemService(NOTIFICATION_SERVICE) as NotificationManager
            nm.notify(NOTIFICATION_ID, buildServiceNotification())
        } catch (_: Exception) {
        }
    }

    private fun acquireWifiHighPerfLock() {
        try {
            val wm = applicationContext.getSystemService(WIFI_SERVICE) as? WifiManager ?: return
            val mode = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                WifiManager.WIFI_MODE_FULL_LOW_LATENCY
            } else {
                @Suppress("DEPRECATION")
                WifiManager.WIFI_MODE_FULL_HIGH_PERF
            }
            wifiLock = wm.createWifiLock(mode, "CardReader:LanControlWifiLock").apply {
                setReferenceCounted(false)
                acquire()
            }
        } catch (_: Exception) {
        }
    }

    private fun startServers() {
        val cfg = configStore.load()
        AppStateHub.deviceId = cfg.deviceId
        AppStateHub.uniqueMdnsHostname = cfg.uniqueFqdn

        if (peerDiscovery == null) {
            peerDiscovery = LanPeerDiscovery(
                context = this,
                configStore = configStore,
                onCoordinatorRoleMayChange = ::syncMdnsHostLabels
            )
        }
        val discovery = peerDiscovery!!

        var httpOk = httpServer?.isRunning() == true
        if (!httpOk) {
            for (candidatePort in LanConstants.FALLBACK_HTTP_PORTS) {
                val candidateServer = LanHttpServer(
                    context = this,
                    configStore = configStore,
                    dispatcher = this,
                    port = candidatePort,
                    peerController = discovery
                )
                if (candidateServer.start()) {
                    httpServer = candidateServer
                    httpOk = true
                    break
                }
            }
        }
        val actualPort = httpServer?.boundPort ?: LanConstants.DEFAULT_HTTP_PORT
        AppStateHub.httpPort = actualPort

        AppStateHub.getPeersSnapshot(cfg)
        val initialLabels = LanHostIdentity.buildResponderHostLabels(
            deviceName = cfg.deviceName,
            deviceId = cfg.deviceId,
            mdnsAlias = cfg.mdnsAlias,
            claimSharedHost = AppStateHub.isSharedHostnameCoordinator
        )

        if (mdnsResponder == null) {
            mdnsResponder = MdnsResponder(
                context = this,
                hostLabel = cfg.uniqueHostLabel,
                httpPort = actualPort,
                responderLabels = initialLabels,
                deviceId = cfg.deviceId,
                deviceName = cfg.deviceName
            )
        } else {
            mdnsResponder?.updateHostConfiguration(
                uniqueHostLabel = cfg.uniqueHostLabel,
                responderLabels = initialLabels,
                deviceId = cfg.deviceId,
                deviceName = cfg.deviceName
            )
        }
        val mdnsOk = if (mdnsResponder?.isRunning() == true) true else (mdnsResponder?.start() == true)

        if (!discovery.isRunning()) {
            discovery.start()
        } else {
            discovery.announceNow()
        }

        val snapshot = NetworkUtils.inspectConnectivity(
            context = this,
            mdnsRunning = mdnsOk,
            httpRunning = httpOk
        )
        AppStateHub.updateNetwork { snapshot }
        syncMdnsHostLabels()
        updateNotificationSilently()

        val ipDesc = snapshot.lanIps.joinToString(", ").ifEmpty { "đang chờ cấp IP LAN" }
        if (httpOk) {
            AppStateHub.log(
                "SUCCESS",
                "Hub điều khiển LAN sẵn sàng tại http://${AppStateHub.mdnsHostname}:$actualPort • Riêng: http://${cfg.uniqueFqdn}:$actualPort ($ipDesc)."
            )
        } else {
            AppStateHub.log("ERROR", "Không thể mở cổng HTTP $actualPort. Vui lòng kiểm tra xung đột cổng.")
        }
    }

    private fun syncMdnsHostLabels() {
        val cfg = configStore.load()
        AppStateHub.getPeersSnapshot(cfg)
        val labels = LanHostIdentity.buildResponderHostLabels(
            deviceName = cfg.deviceName,
            deviceId = cfg.deviceId,
            mdnsAlias = cfg.mdnsAlias,
            claimSharedHost = AppStateHub.isSharedHostnameCoordinator
        )
        mdnsResponder?.updateHostConfiguration(
            uniqueHostLabel = cfg.uniqueHostLabel,
            responderLabels = labels,
            deviceId = cfg.deviceId,
            deviceName = cfg.deviceName
        )
    }

    private fun registerLanNetworkMonitor() {
        val cm = getSystemService(CONNECTIVITY_SERVICE) as? ConnectivityManager ?: return
        connectivityManager = cm

        val callback = object : ConnectivityManager.NetworkCallback() {
            override fun onAvailable(network: Network) {
                refreshNetworkStateAndAnnounce()
                scheduleInitialUpdateCheckIfConfigured()
            }

            override fun onLinkPropertiesChanged(network: Network, linkProperties: LinkProperties) {
                refreshNetworkStateAndAnnounce()
            }

            override fun onCapabilitiesChanged(network: Network, networkCapabilities: NetworkCapabilities) {
                refreshNetworkStateAndAnnounce()
            }

            override fun onLost(network: Network) {
                mainHandler.postDelayed({ refreshNetworkStateAndAnnounce() }, 400L)
            }
        }
        networkCallback = callback

        try {
            val request = NetworkRequest.Builder().build()
            cm.registerNetworkCallback(request, callback)
        } catch (_: Exception) {
        }
    }

    private fun refreshNetworkStateAndAnnounce() {
        val httpOk = httpServer?.isRunning() == true
        val mdnsOk = mdnsResponder?.isRunning() == true
        val prevIps = AppStateHub.getNetworkSnapshot().lanIps
        val updated = NetworkUtils.inspectConnectivity(
            context = this,
            mdnsRunning = mdnsOk,
            httpRunning = httpOk
        )
        AppStateHub.updateNetwork { updated }
        if (updated.lanIps != prevIps && updated.lanIps.isNotEmpty()) {
            AppStateHub.log(
                "INFO",
                "Cập nhật địa chỉ LAN: ${updated.lanIps.joinToString(", ")} -> http://${AppStateHub.mdnsHostname}:${AppStateHub.httpPort}"
            )
        }
        syncMdnsHostLabels()
        mdnsResponder?.refreshInterfacesAndAnnounce()
        peerDiscovery?.announceNow()
        updateNotificationSilently()
    }

    override fun onConfigUpdated(newConfig: AppConfig, connectNow: Boolean): CommandResult {
        if (connectNow && (newConfig.username.isBlank() || newConfig.password.isBlank())) {
            return CommandResult(
                ok = false,
                message = "Vui lòng nhập đầy đủ Tên đăng nhập và Mật khẩu trước khi kết nối."
            )
        }

        val saved = configStore.save(newConfig)
        syncMdnsHostLabels()
        peerDiscovery?.announceNow()
        updateNotificationSilently()

        AppStateHub.log(
            "INFO",
            "Cập nhật cấu hình từ LAN (tên máy: ${saved.deviceName}, tài khoản: ${saved.username.ifEmpty { "chưa đặt" }})."
        )

        if (connectNow) {
            return runOnMainSync {
                launchOrUpdateWebView(saved)
                schedulePeerAnnounceSoon()
                CommandResult(
                    ok = true,
                    message = "Đã lưu cấu hình và kích hoạt kết nối ngay trên ${saved.deviceName}."
                )
            }
        }

        return CommandResult(
            ok = true,
            message = "Đã lưu cấu hình mới trên ${saved.deviceName} (${saved.uniqueFqdn})."
        )
    }

    override fun onUpdateCheckRequested(repoOverride: String): CommandResult {
        return githubUpdater.triggerCheckAsync(repoOverride)
    }

    override fun onUpdateInstallRequested(forceInstall: Boolean, directApkUrl: String): CommandResult {
        return githubUpdater.triggerDownloadAndInstallAsync(forceInstall, directApkUrl)
    }

    override fun onActionRequested(action: String, payload: JSONObject): CommandResult {
        val normalizedAction = action.trim().lowercase(Locale.ROOT)
        return when (normalizedAction) {
            "connect_now" -> {
                val cfg = configStore.load()
                if (!cfg.hasCredentials) {
                    CommandResult(
                        ok = false,
                        message = "TV Box (${cfg.deviceName}) chưa có tài khoản đăng nhập. Hãy nhập tài khoản ở mục Cấu hình trước."
                    )
                } else {
                    runOnMainSync {
                        launchOrUpdateWebView(cfg)
                        schedulePeerAnnounceSoon()
                        CommandResult(ok = true, message = "Đã mở màn hình Điểm danh & bắt đầu đăng nhập trên ${cfg.deviceName}.")
                    }
                }
            }

            "select_web_interface" -> handleSelectWebInterfaceAction(payload)

            "open_settings" -> runOnMainSync {
                AppStateHub.log("INFO", "Nhận lệnh từ LAN: Chuyển TV Box về màn hình Cài đặt.")
                val intent = Intent(this, MainActivity::class.java).apply {
                    putExtra("pause_auto_countdown", true)
                    addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP)
                }
                startActivity(intent)
                (AppStateHub.getActiveActivity() as? WebViewActivity)?.finish()
                schedulePeerAnnounceSoon()
                CommandResult(ok = true, message = "Đã chuyển TV Box về màn hình Cài đặt.")
            }

            "clear_logs" -> {
                AppStateHub.clearLogs()
                CommandResult(ok = true, message = "Đã xóa nhật ký hoạt động.")
            }

            "dismiss_update" -> {
                val verToDismiss = payload.optString("version", "").trim()
                    .ifEmpty { AppStateHub.getUpdateSnapshot().latestVersion.trim() }
                val cfg = configStore.load()
                configStore.save(cfg.copy(dismissedUpdateVersion = verToDismiss))
                if (verToDismiss.isNotEmpty()) {
                    AppStateHub.updateGithubState {
                        it.copy(
                            status = com.example.cardreader.lan.UpdateStatus.UP_TO_DATE,
                            updateAvailable = false,
                            message = "Đã bỏ qua bản cập nhật $verToDismiss (thiết bị giữ nguyên phiên bản đang dùng)."
                        )
                    }
                    CommandResult(ok = true, message = "Đã bỏ qua bản cập nhật $verToDismiss cho ${cfg.deviceName}.")
                } else {
                    CommandResult(ok = true, message = "Đã đặt lại trạng thái bỏ qua cập nhật.")
                }
            }

            "key" -> {
                val keyName = payload.optString("key", "").trim().uppercase(Locale.ROOT)
                runOnMainSync {
                    val active = AppStateHub.getActiveActivity()
                    if (active == null || active.isFinishing) {
                        CommandResult(ok = false, message = "Ứng dụng trên TV Box hiện đang ở chế độ nền.")
                    } else if (active is WebViewActivity) {
                        active.dispatchRemoteKey(keyName)
                    } else {
                        dispatchKeyToActivity(active, keyName)
                    }
                }
            }

            "navigate" -> {
                val autoLaunch = payload.optBoolean("autoLaunch", true)
                val webActivity = AppStateHub.getActiveActivity() as? WebViewActivity
                if ((webActivity == null || webActivity.isFinishing) && autoLaunch) {
                    handleSelectWebInterfaceAction(payload)
                } else {
                    runOnMainSync {
                        val activeWeb = AppStateHub.getActiveActivity() as? WebViewActivity
                        if (activeWeb == null || activeWeb.isFinishing) {
                            CommandResult(
                                ok = false,
                                message = "TV Box chưa mở màn hình Điểm danh WebView. Hãy bấm 'Mở Điểm Danh & Auto-Login' trước."
                            )
                        } else {
                            val res = activeWeb.executeLanWebAction("navigate", payload)
                            schedulePeerAnnounceSoon()
                            res
                        }
                    }
                }
            }

            "relogin",
            "logout_web",
            "reload",
            "hard_reload",
            "back",
            "forward",
            "scroll",
            "zoom",
            "tap",
            "input_text" -> runOnMainSync {
                val webActivity = AppStateHub.getActiveActivity() as? WebViewActivity
                if (webActivity == null || webActivity.isFinishing) {
                    CommandResult(
                        ok = false,
                        message = "TV Box chưa mở màn hình Điểm danh WebView. Hãy bấm 'Mở Điểm Danh & Auto-Login' trước."
                    )
                } else {
                    val res = webActivity.executeLanWebAction(normalizedAction, payload)
                    schedulePeerAnnounceSoon()
                    res
                }
            }

            else -> CommandResult(ok = false, message = "Lệnh điều khiển không hợp lệ: $action")
        }
    }

    /**
     * Xử lý chọn giao diện Web hiển thị trên TV Box (hỗ trợ mở ngay cả khi TV đang ở màn Cài đặt
     * và tùy chọn lưu làm giao diện mặc định tự mở sau khi đăng nhập).
     */
    private fun handleSelectWebInterfaceAction(payload: JSONObject): CommandResult {
        var cfg = configStore.load()
        val rawUrl = payload.optString("url", "").trim()
        val rawRoute = payload.optString("route", "").trim()
        val saveAsDefault = payload.optBoolean("saveAsDefault", false)
        val autoLaunch = payload.optBoolean("autoLaunch", true)

        val destinationUrl: String
        val labelDesc: String

        if (rawUrl.startsWith("http://", ignoreCase = true) || rawUrl.startsWith("https://", ignoreCase = true)) {
            destinationUrl = rawUrl
            labelDesc = rawUrl
            if (saveAsDefault) {
                val targetHost = try { Uri.parse(cfg.targetUrl).host?.lowercase(Locale.ROOT).orEmpty() } catch (_: Throwable) { "" }
                val destUri = try { Uri.parse(rawUrl) } catch (_: Throwable) { null }
                val destHost = destUri?.host?.lowercase(Locale.ROOT).orEmpty()
                cfg = if (targetHost.isNotEmpty() && destHost == targetHost) {
                    val pathPart = destUri?.path?.ifEmpty { "/" } ?: "/"
                    configStore.save(cfg.copy(autoRouteAfterLogin = pathPart))
                } else {
                    configStore.save(cfg.copy(targetUrl = rawUrl, autoRouteAfterLogin = ""))
                }
            }
        } else {
            val normalizedRoute = when {
                rawRoute.isEmpty() && rawUrl.isEmpty() -> ""
                rawRoute.isNotEmpty() -> if (rawRoute.startsWith("/")) rawRoute else "/$rawRoute"
                else -> if (rawUrl.startsWith("/")) rawUrl else "/$rawUrl"
            }
            val base = cfg.targetUrl.trimEnd('/')
            destinationUrl = if (normalizedRoute.isEmpty() || normalizedRoute == "/") {
                "$base/"
            } else {
                "$base$normalizedRoute"
            }
            labelDesc = normalizedRoute.ifEmpty { "/" }
            if (saveAsDefault) {
                val routeToStore = if (normalizedRoute == "/") "/" else normalizedRoute
                cfg = configStore.save(cfg.copy(autoRouteAfterLogin = routeToStore))
            }
        }

        val finalConfig = cfg
        return runOnMainSync {
            val active = AppStateHub.getActiveActivity()
            if (active is WebViewActivity && !active.isFinishing) {
                active.openSelectedWebInterface(destinationUrl, finalConfig)
                schedulePeerAnnounceSoon()
                val savedNote = if (saveAsDefault) " (đã lưu làm giao diện mặc định)" else ""
                CommandResult(
                    ok = true,
                    message = "Đã chuyển ${finalConfig.deviceName} sang giao diện '$labelDesc'$savedNote."
                )
            } else if (autoLaunch) {
                val intent = Intent(this, WebViewActivity::class.java).apply {
                    putExtra("username", finalConfig.username)
                    putExtra("password", finalConfig.password)
                    putExtra("initial_url", destinationUrl)
                    addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP)
                }
                startActivity(intent)
                if (active is MainActivity && !active.isFinishing) {
                    active.finish()
                }
                schedulePeerAnnounceSoon()
                val savedNote = if (saveAsDefault) " và lưu làm mặc định" else ""
                CommandResult(
                    ok = true,
                    message = "Đã mở giao diện '$labelDesc' trên ${finalConfig.deviceName}$savedNote."
                )
            } else {
                peerDiscovery?.announceNow()
                CommandResult(
                    ok = true,
                    message = "Đã lưu giao diện mặc định '$labelDesc' cho ${finalConfig.deviceName}."
                )
            }
        }
    }

    private fun schedulePeerAnnounceSoon() {
        mainHandler.postDelayed({ peerDiscovery?.announceNow() }, 650L)
    }

    override fun onCardScanRequested(cardCode: String, submit: Boolean): CommandResult {
        val cleanCode = cardCode.trim()
        if (cleanCode.isEmpty()) {
            return CommandResult(ok = false, message = "Mã thẻ không được để trống.")
        }
        return runOnMainSync {
            val webActivity = AppStateHub.getActiveActivity() as? WebViewActivity
            if (webActivity == null || webActivity.isFinishing) {
                CommandResult(
                    ok = false,
                    message = "TV Box đang ở ngoài màn hình Điểm danh. Hãy mở màn hình Điểm danh trước khi quẹt thẻ."
                )
            } else {
                webActivity.simulateCardScan(cleanCode, submit)
            }
        }
    }

    private fun launchOrUpdateWebView(config: AppConfig) {
        val active = AppStateHub.getActiveActivity()
        if (active is WebViewActivity && !active.isFinishing) {
            active.applyNewConfigAndRelogin(config)
        } else {
            val intent = Intent(this, WebViewActivity::class.java).apply {
                putExtra("username", config.username)
                putExtra("password", config.password)
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP)
            }
            startActivity(intent)
            if (active is MainActivity && !active.isFinishing) {
                active.finish()
            }
        }
    }

    private fun dispatchKeyToActivity(activity: Activity, keyName: String): CommandResult {
        val keyCode = when (keyName) {
            "UP" -> KeyEvent.KEYCODE_DPAD_UP
            "DOWN" -> KeyEvent.KEYCODE_DPAD_DOWN
            "LEFT" -> KeyEvent.KEYCODE_DPAD_LEFT
            "RIGHT" -> KeyEvent.KEYCODE_DPAD_RIGHT
            "ENTER", "OK" -> KeyEvent.KEYCODE_DPAD_CENTER
            "BACK" -> KeyEvent.KEYCODE_BACK
            "ESCAPE" -> KeyEvent.KEYCODE_ESCAPE
            "TAB" -> KeyEvent.KEYCODE_TAB
            else -> return CommandResult(ok = false, message = "Phím điều khiển không hỗ trợ: $keyName")
        }
        activity.dispatchKeyEvent(KeyEvent(KeyEvent.ACTION_DOWN, keyCode))
        activity.dispatchKeyEvent(KeyEvent(KeyEvent.ACTION_UP, keyCode))
        AppStateHub.log("INFO", "Đã gửi phím điều khiển '$keyName' tới màn hình TV Box.")
        return CommandResult(ok = true, message = "Đã gửi phím $keyName.")
    }

    private fun <T> runOnMainSync(timeoutMs: Long = 3000L, block: () -> T): T {
        if (Looper.myLooper() == Looper.getMainLooper()) {
            return block()
        }
        var result: T? = null
        var thrown: Throwable? = null
        val latch = CountDownLatch(1)
        mainHandler.post {
            try {
                result = block()
            } catch (t: Throwable) {
                thrown = t
            } finally {
                latch.countDown()
            }
        }
        val completed = latch.await(timeoutMs, TimeUnit.MILLISECONDS)
        if (!completed) {
            throw IllegalStateException("Quá thời gian chờ phản hồi từ luồng giao diện TV Box.")
        }
        thrown?.let { throw it }
        @Suppress("UNCHECKED_CAST")
        return result as T
    }

    override fun onDestroy() {
        super.onDestroy()
        mainHandler.removeCallbacks(periodicUpdateCheckRunnable)
        connectivityManager?.let { cm ->
            networkCallback?.let { cb ->
                try {
                    cm.unregisterNetworkCallback(cb)
                } catch (_: Exception) {
                }
            }
        }
        peerDiscovery?.stop()
        mdnsResponder?.stop()
        httpServer?.stop()
        AppStateHub.updateNetwork { it.copy(mdnsRunning = false, httpRunning = false) }
        try {
            if (wifiLock?.isHeld == true) {
                wifiLock?.release()
            }
        } catch (_: Exception) {
        }
    }
}
