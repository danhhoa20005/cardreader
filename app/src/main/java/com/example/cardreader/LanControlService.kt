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
import android.os.PowerManager
import android.os.SystemClock
import android.provider.Settings
import android.view.KeyEvent
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat
import com.example.cardreader.lan.AppConfig
import com.example.cardreader.lan.AppConfigStore
import com.example.cardreader.lan.AppStateHub
import com.example.cardreader.lan.CentralServerClient
import com.example.cardreader.lan.CommandResult
import com.example.cardreader.lan.GithubUpdater
import com.example.cardreader.lan.LanCommandDispatcher
import com.example.cardreader.lan.LanConstants
import com.example.cardreader.lan.LanHostIdentity
import com.example.cardreader.lan.LanHttpServer
import com.example.cardreader.lan.LanPeerDiscovery
import com.example.cardreader.lan.MdnsResponder
import com.example.cardreader.lan.NetworkUtils
import com.example.cardreader.lan.ScreenType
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
        private const val PERIODIC_OTA_CHECK_MS = 20L * 60L * 1000L // Tự động kiểm tra bản mới trên GitHub mỗi 20 phút

        @Volatile
        private var sharedUpdater: GithubUpdater? = null

        @Volatile
        private var activeInstance: LanControlService? = null

        fun triggerImmediateCentralSync(context: Context): Boolean {
            ensureStarted(context)
            val inst = activeInstance
            if (inst?.centralClient != null) {
                inst.centralClient?.notifyConfigOrNetworkChanged()
                return true
            }
            return false
        }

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
            if (!KioskReliabilityPolicy.isCredentialStorageUnlocked(appContext)) {
                CardReaderApp.scheduleBootWakeupAlarms(appContext, longArrayOf(3_000L, 8_000L, 18_000L))
                return
            }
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
    private var centralClient: CentralServerClient? = null
    private var connectivityManager: ConnectivityManager? = null
    private var networkCallback: ConnectivityManager.NetworkCallback? = null
    private var wifiLock: WifiManager.WifiLock? = null
    private var cpuWakeLock: PowerManager.WakeLock? = null
    private var hasAutoCheckedUpdateOnBoot = false
    private var selfHealTickCounter = 0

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

    /**
     * Kiosk Watchdog (18 giây): Nếu bảo vệ hoặc học sinh vô tình bấm nhầm nút Home trên Remote TV làm ứng dụng bị ẩn xuống nền,
     * tự động đưa màn hình Đón Trả nổi trở lại toàn màn hình (không can thiệp khi đang mở Cài đặt quyền hệ thống hoặc cài đặt APK).
     */
    private val kioskWatchdogRunnable = object : Runnable {
        override fun run() {
            try {
                checkAndRestoreKioskForegroundIfNeeded()
            } catch (_: Throwable) {
            } finally {
                mainHandler.postDelayed(this, 4_000L)
            }
        }
    }

    /**
     * Bộ tự phục hồi phần cứng 30 giây/lần ("Cắm và Chạy Mãi Luôn"):
     * - Duy trì khóa thức CPU (`PARTIAL_WAKE_LOCK`) và khóa Wi-Fi độ trễ thấp kể cả khi tắt màn hình Tivi ban đêm.
     * - Tự động mở lại cổng HTTP `:8686`, mDNS và UDP Discovery nếu driver mạng LAN/Wi-Fi trên Box bị reset.
     * - Tự dọn các file APK cập nhật cũ trong bộ nhớ tạm để bộ nhớ 8GB của TV Box không bao giờ bị đầy.
     */
    private val hardwareSelfHealRunnable = object : Runnable {
        override fun run() {
            try {
                performHardwareAndDaemonSelfHeal()
            } catch (_: Throwable) {
            } finally {
                mainHandler.postDelayed(this, 30_000L)
            }
        }
    }

    @Volatile
    private var initializedAfterUnlock = false

    override fun onCreate() {
        super.onCreate()
        if (!startForegroundSafely()) {
            return
        }
        if (!KioskReliabilityPolicy.isCredentialStorageUnlocked(applicationContext)) {
            CardReaderApp.scheduleBootWakeupAlarms(applicationContext, longArrayOf(3_000L, 8_000L, 18_000L))
            stopForegroundCompatRemove()
            stopSelf()
            return
        }
        ensureDaemonInitializedOnce()
    }

    private fun ensureDaemonInitializedOnce() {
        if (initializedAfterUnlock) return
        initializedAfterUnlock = true
        activeInstance = this
        configStore = AppConfigStore(this)
        githubUpdater = getUpdater(this)
        AppStateHub.refreshAccessibilityState(this)
        if (AppStateHub.getScreenType() == ScreenType.BACKGROUND && AppStateHub.backgroundEnteredAtElapsedMs <= 0L) {
            AppStateHub.backgroundEnteredAtElapsedMs = SystemClock.elapsedRealtime()
        }
        acquireHardwareKeepAliveLocks()
        // Lùi tự dò quyền Root/ADB ngầm sau 25 giây để lúc TV Box vừa bật nguồn mở thẳng vào App 0 độ trễ
        mainHandler.postDelayed({ githubUpdater.autoProvisionZeroTouchPermissions() }, 25_000L)
        startServers()
        registerLanNetworkMonitor()
        scheduleInitialUpdateCheckIfConfigured()
        mainHandler.postDelayed(periodicUpdateCheckRunnable, PERIODIC_OTA_CHECK_MS)
        mainHandler.postDelayed(kioskWatchdogRunnable, 6_000L)
        mainHandler.postDelayed(hardwareSelfHealRunnable, 30_000L)
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (!startForegroundSafely()) {
            return START_NOT_STICKY
        }
        if (!KioskReliabilityPolicy.isCredentialStorageUnlocked(applicationContext)) {
            CardReaderApp.scheduleBootWakeupAlarms(applicationContext, longArrayOf(3_000L, 8_000L, 18_000L))
            stopForegroundCompatRemove()
            stopSelf()
            return START_NOT_STICKY
        }
        ensureDaemonInitializedOnce()
        acquireHardwareKeepAliveLocks()
        if (httpServer?.isRunning() != true ||
            mdnsResponder?.isRunning() != true ||
            peerDiscovery?.isRunning() != true ||
            centralClient?.isRunning() != true
        ) {
            startServers()
        } else {
            refreshNetworkStateAndAnnounce()
        }
        return START_STICKY
    }

    override fun onTimeout(startId: Int) {
        handleForegroundTimeoutSafe()
    }

    override fun onTimeout(startId: Int, fgsType: Int) {
        handleForegroundTimeoutSafe()
    }

    private fun handleForegroundTimeoutSafe() {
        runCatching {
            CardReaderApp.scheduleSelfHealBroadcast(this, delayMs = 2_500L)
            stopForegroundCompatRemove()
            stopSelf()
        }
    }

    private fun stopForegroundCompatRemove() {
        runCatching {
            androidx.core.app.ServiceCompat.stopForeground(
                this,
                androidx.core.app.ServiceCompat.STOP_FOREGROUND_REMOVE,
            )
        }
    }

    override fun onTaskRemoved(rootIntent: Intent?) {
        super.onTaskRemoved(rootIntent)
        // Nếu ai đó mở danh sách đa nhiệm trên Android Box và vuốt đóng ứng dụng, tự hẹn lịch bật lại sau 2 giây
        CardReaderApp.scheduleSelfHealBroadcast(this, delayMs = 2_000L)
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

    private fun startForegroundSafely(): Boolean {
        val notification = try {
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
            buildServiceNotification()
        } catch (_: Throwable) {
            NotificationCompat.Builder(this, CHANNEL_ID)
                .setSmallIcon(R.mipmap.ic_launcher)
                .setContentTitle("PM Quẹt Thẻ Đón Trả")
                .setContentText("Đang khởi chạy dịch vụ LAN...")
                .setOngoing(true)
                .build()
        }

        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
                startForeground(
                    NOTIFICATION_ID,
                    notification,
                    ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE
                )
            } else {
                startForeground(NOTIFICATION_ID, notification)
            }
            return true
        } catch (e: Throwable) {
            val fallbackOk = runCatching {
                startForeground(NOTIFICATION_ID, notification)
                true
            }.getOrDefault(false)
            if (fallbackOk) return true
            AppStateHub.log("WARN", "Tạm hoãn startForeground (${e.javaClass.simpleName}) — hẹn tự phục hồi dịch vụ LAN.")
            runCatching {
                CardReaderApp.scheduleSelfHealBroadcast(this, delayMs = 3_500L)
                stopSelf()
            }
            return false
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

    private fun acquireHardwareKeepAliveLocks() {
        try {
            val pm = applicationContext.getSystemService(POWER_SERVICE) as? PowerManager
            if (pm != null) {
                val wl = cpuWakeLock ?: pm.newWakeLock(
                    PowerManager.PARTIAL_WAKE_LOCK,
                    "CardReader:HardwareAlwaysOnWakeLock"
                ).apply {
                    setReferenceCounted(false)
                    cpuWakeLock = this
                }
                // Gia hạn 10 phút mỗi chu kỳ 30 giây để giữ CPU & cổng USB luôn thức kể cả khi tắt màn hình Tivi ban đêm
                wl.acquire(10L * 60L * 1000L)
            }
        } catch (_: Exception) {
        }

        try {
            val wm = applicationContext.getSystemService(WIFI_SERVICE) as? WifiManager ?: return
            if (wifiLock?.isHeld == true) return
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

    private fun performHardwareAndDaemonSelfHeal() {
        acquireHardwareKeepAliveLocks()

        if (httpServer?.isRunning() != true ||
            mdnsResponder?.isRunning() != true ||
            peerDiscovery?.isRunning() != true ||
            centralClient?.isRunning() != true
        ) {
            AppStateHub.log("WARN", "Phát hiện dịch vụ mạng nội bộ bị gián đoạn — đang tự động khởi tạo lại...")
            startServers()
        }

        // Mỗi ~1 giờ (120 chu kỳ * 30s) kiểm tra và dọn file APK/part tạm đã cũ trên cả cacheDir & externalCacheDir để bộ nhớ 8GB không bao giờ đầy
        selfHealTickCounter++
        if (selfHealTickCounter == 1 || selfHealTickCounter % 120 == 0) {
            val updateStatus = AppStateHub.getUpdateSnapshot().status
            if (updateStatus != com.example.cardreader.lan.UpdateStatus.DOWNLOADING &&
                updateStatus != com.example.cardreader.lan.UpdateStatus.INSTALLING
            ) {
                val preserveReady = updateStatus == com.example.cardreader.lan.UpdateStatus.READY_TO_INSTALL ||
                    updateStatus == com.example.cardreader.lan.UpdateStatus.NEEDS_PERMISSION
                KioskReliabilityPolicy.cleanupStaleCachedApks(
                    cacheDirs = listOfNotNull(cacheDir, externalCacheDir),
                    preserveReadyApk = preserveReady
                )
            }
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
        val assignedSid = AppStateHub.getCentralSnapshot().shortId.ifEmpty { com.example.cardreader.lan.HardwareBoxIdentity.getAssignedShortId() }
        val initialLabels = LanHostIdentity.buildResponderHostLabels(
            deviceName = cfg.deviceName,
            deviceId = cfg.deviceId,
            mdnsAlias = cfg.mdnsAlias,
            claimSharedHost = AppStateHub.isSharedHostnameCoordinator,
            assignedShortId = assignedSid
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

        if (centralClient == null) {
            centralClient = CentralServerClient(
                configStore = configStore,
                dispatcher = this,
                rebootCapabilityProvider = {
                    com.example.cardreader.lan.SystemRebootAndBootBridge.detectRebootCapabilityMode(applicationContext)
                },
                accessibilityEnabledProvider = {
                    CardReaderAccessibilityService.isEnabled(applicationContext).also {
                        AppStateHub.setAccessibilityEnabledState(it, notify = false)
                    }
                }
            )
        }
        if (centralClient?.isRunning() != true) {
            centralClient?.start()
        } else {
            centralClient?.notifyConfigOrNetworkChanged()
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
        val assignedSid = AppStateHub.getCentralSnapshot().shortId.ifEmpty { com.example.cardreader.lan.HardwareBoxIdentity.getAssignedShortId() }
        val labels = LanHostIdentity.buildResponderHostLabels(
            deviceName = cfg.deviceName,
            deviceId = cfg.deviceId,
            mdnsAlias = cfg.mdnsAlias,
            claimSharedHost = AppStateHub.isSharedHostnameCoordinator,
            assignedShortId = assignedSid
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
        val prevSnap = AppStateHub.getNetworkSnapshot()
        val prevIps = prevSnap.lanIps
        val prevInternet = prevSnap.internetConnected
        val updated = NetworkUtils.inspectConnectivity(
            context = this,
            mdnsRunning = mdnsOk,
            httpRunning = httpOk
        )
        AppStateHub.updateNetwork { updated }
        if (!prevInternet && updated.internetConnected) {
            mainHandler.postDelayed({ githubUpdater.triggerAutoCheckIfDue() }, 3_000L)
        }
        val ipChanged = updated.lanIps != prevIps && updated.lanIps.isNotEmpty()
        if (ipChanged) {
            AppStateHub.log(
                "INFO",
                "Cập nhật địa chỉ LAN: ${updated.lanIps.joinToString(", ")} -> http://${AppStateHub.mdnsHostname}:${AppStateHub.httpPort}"
            )
        }
        syncMdnsHostLabels()
        mdnsResponder?.refreshInterfacesAndAnnounce()
        peerDiscovery?.announceNow()
        if (ipChanged) {
            peerDiscovery?.triggerLanScanAsync()
        }
        centralClient?.notifyConfigOrNetworkChanged()
        updateNotificationSilently()
    }

    override fun onConfigUpdated(newConfig: AppConfig, connectNow: Boolean): CommandResult =
        onConfigUpdated(newConfig, connectNow, fromCentralServer = false)

    override fun onConfigUpdated(newConfig: AppConfig, connectNow: Boolean, fromCentralServer: Boolean): CommandResult {
        val currentCfg = configStore.load()
        val isChangingLoginCreds = (newConfig.username.isNotBlank() && newConfig.username != currentCfg.username) ||
            (newConfig.password.isNotBlank() && newConfig.password != currentCfg.password)
        val permSnap = com.example.cardreader.lan.StartupMandatoryPermissions.evaluate(this)
        if (!fromCentralServer && (connectNow || isChangingLoginCreds) && !permSnap.allMandatoryGranted) {
            return CommandResult(
                ok = false,
                message = "Chưa bật hết ${permSnap.grantedMandatoryCount}/${permSnap.totalMandatoryCount} yêu cầu hệ thống bắt buộc trên TV Box — phải bật hết mới cho phép đăng nhập!"
            )
        }
        if (connectNow && !fromCentralServer && (newConfig.username.isBlank() || newConfig.password.isBlank())) {
            return CommandResult(
                ok = false,
                message = "Vui lòng nhập đầy đủ Tên đăng nhập và Mật khẩu trước khi kết nối."
            )
        }

        val saved = configStore.save(newConfig)
        syncMdnsHostLabels()
        peerDiscovery?.announceNow()
        centralClient?.notifyConfigOrNetworkChanged()
        updateNotificationSilently()

        if (fromCentralServer && !permSnap.allMandatoryGranted) {
            AppStateHub.log(
                "INFO",
                "Đã nhận sẵn cấu hình từ Web Tổng (${saved.deviceName}) — sẽ tự mở màn Đón Trả ngay khi bật xong quyền trên TV."
            )
            return CommandResult(
                ok = true,
                message = "Đã lưu sẵn cấu hình từ xa trên TV Box (${saved.deviceName}) — tự mở Đón Trả ngay khi bật đủ quyền hệ thống."
            )
        }

        AppStateHub.log(
            "INFO",
            "Cập nhật cấu hình (${if (fromCentralServer) "từ Web Tổng" else "từ LAN"}: ${saved.deviceName}, tài khoản: ${saved.username.ifEmpty { "chưa đặt" }})."
        )

        if (connectNow && saved.hasCredentials && permSnap.allMandatoryGranted) {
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
        var rest = repoOverride
        var safeBg = false
        var forceAutoInstall: Boolean? = null
        while (true) {
            when {
                rest == "__SAFE_BG__" -> {
                    safeBg = true
                    rest = ""
                }
                rest.startsWith("__SAFE_BG__|") -> {
                    safeBg = true
                    rest = rest.removePrefix("__SAFE_BG__|")
                }
                rest == "__AUTO_INSTALL_TRUE__" -> {
                    forceAutoInstall = true
                    rest = ""
                }
                rest.startsWith("__AUTO_INSTALL_TRUE__|") -> {
                    forceAutoInstall = true
                    rest = rest.removePrefix("__AUTO_INSTALL_TRUE__|")
                }
                rest == "__AUTO_INSTALL_FALSE__" -> {
                    forceAutoInstall = false
                    rest = ""
                }
                rest.startsWith("__AUTO_INSTALL_FALSE__|") -> {
                    forceAutoInstall = false
                    rest = rest.removePrefix("__AUTO_INSTALL_FALSE__|")
                }
                else -> break
            }
        }
        return githubUpdater.triggerCheckAsync(
            repoOverride = rest,
            backgroundAutoCheck = safeBg,
            forceAutoInstall = forceAutoInstall
        )
    }

    override fun onUpdateInstallRequested(forceInstall: Boolean, directApkUrl: String): CommandResult {
        return githubUpdater.triggerDownloadAndInstallAsync(forceInstall, directApkUrl)
    }

    override fun onActionRequested(action: String, payload: JSONObject): CommandResult {
        val normalizedAction = action.trim().lowercase(Locale.ROOT)
        return when (normalizedAction) {
            "connect_now" -> {
                val permSnap = com.example.cardreader.lan.StartupMandatoryPermissions.evaluate(this)
                if (!permSnap.allMandatoryGranted) {
                    return CommandResult(
                        ok = false,
                        message = "Chưa bật hết ${permSnap.grantedMandatoryCount}/${permSnap.totalMandatoryCount} yêu cầu hệ thống bắt buộc trên TV Box — phải bật hết mới cho phép đăng nhập!"
                    )
                }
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
                    addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_NO_ANIMATION)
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
                    if (keyName == "HOME") {
                        AppStateHub.pauseKioskWatchdogForSystemFlow()
                        val sysHome = CardReaderAccessibilityService.instance?.performSystemKey("HOME") == true
                        if (sysHome) {
                            return@runOnMainSync CommandResult(ok = true, message = "Đã gửi phím HOME về màn hình chính TV Box.")
                        }
                        return@runOnMainSync try {
                            val homeIntent = Intent(Intent.ACTION_MAIN).apply {
                                addCategory(Intent.CATEGORY_HOME)
                                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                            }
                            startActivity(homeIntent)
                            CommandResult(ok = true, message = "Đã chuyển TV Box về màn hình chính (HOME).")
                        } catch (_: Throwable) {
                            CommandResult(ok = false, message = "Không thể mở màn hình chính TV Box.")
                        }
                    }
                    val active = AppStateHub.getActiveActivity()
                    if (active == null || active.isFinishing) {
                        val sysOk = CardReaderAccessibilityService.instance?.performSystemKey(keyName) == true
                        if (sysOk) {
                            CommandResult(ok = true, message = "Đã gửi phím hệ thống '$keyName' qua Trợ năng TV Box.")
                        } else {
                            CommandResult(ok = false, message = "Ứng dụng trên TV Box hiện đang ở chế độ nền (bật Trợ năng để bấm xuyên hệ thống).")
                        }
                    } else if (active is WebViewActivity) {
                        active.dispatchRemoteKey(keyName)
                    } else {
                        dispatchKeyToActivity(active, keyName)
                    }
                }
            }

            "ping", "refresh_info" -> {
                schedulePeerAnnounceSoon()
                CommandResult(ok = true, message = "TV Box đang kết nối thông suốt và đã đồng bộ trạng thái mới nhất.")
            }

            "restart_app" -> {
                val cfg = configStore.load()
                AppStateHub.log("INFO", "Nhận lệnh làm mới & mở thẳng lại màn hình ứng dụng trên ${cfg.deviceName}.")
                com.example.cardreader.lan.SystemRebootAndBootBridge.requestColdAppRestart(
                    context = this,
                    deviceName = cfg.deviceName,
                    delayMs = 250L
                )
            }

            "reset_app" -> {
                val cfg = configStore.load()
                if (!cfg.kioskWatchdogEnabled) {
                    configStore.save(cfg.copy(kioskWatchdogEnabled = true))
                }
                AppStateHub.log("WARN", "Nhận lệnh Reset sạch tiến trình App & mở thẳng lại màn hình Đón Trả trên ${cfg.deviceName}.")
                com.example.cardreader.lan.SystemRebootAndBootBridge.requestColdAppRestart(
                    context = this,
                    deviceName = cfg.deviceName,
                    delayMs = 650L
                )
            }

            "reboot_device" -> {
                val cfg = configStore.load()
                if (!cfg.kioskWatchdogEnabled) {
                    configStore.save(cfg.copy(kioskWatchdogEnabled = true))
                }
                val lockHome = payload.optBoolean("lockSystemHome", true)
                AppStateHub.log("WARN", "Nhận lệnh khởi động lại hệ thống TV Box & vào thẳng App trên ${cfg.deviceName}.")
                com.example.cardreader.lan.SystemRebootAndBootBridge.requestRemoteSystemReboot(
                    context = this,
                    deviceName = cfg.deviceName,
                    lockSystemHome = lockHome,
                    delayMs = 850L
                )
            }

            "set_system_home" -> {
                val enable = payload.optBoolean("enabled", true)
                val interactive = payload.optBoolean("interactive", true)
                val res = com.example.cardreader.lan.SystemRebootAndBootBridge.setSystemHomeKioskMode(
                    context = this,
                    enabled = enable,
                    allowInteractivePrompt = interactive,
                    activity = AppStateHub.getActiveActivity()
                )
                schedulePeerAnnounceSoon()
                AppStateHub.log("INFO", res.message)
                res
            }

            "open_android_settings" -> {
                val res = com.example.cardreader.lan.SystemRebootAndBootBridge.openAndroidSystemSettings(
                    AppStateHub.getActiveActivity() ?: this
                )
                AppStateHub.log("INFO", res.message)
                res
            }

            "open_accessibility" -> {
                val res = com.example.cardreader.lan.SystemRebootAndBootBridge.openOrEnableAccessibilityOneStep(
                    AppStateHub.getActiveActivity() ?: this
                )
                schedulePeerAnnounceSoon()
                AppStateHub.log("INFO", res.message)
                res
            }

            "open_battery_settings" -> {
                val res = com.example.cardreader.lan.SystemRebootAndBootBridge.openBatteryOptimizationSettings(
                    AppStateHub.getActiveActivity() ?: this
                )
                schedulePeerAnnounceSoon()
                AppStateHub.log("INFO", res.message)
                res
            }

            "open_app_info" -> {
                val res = com.example.cardreader.lan.SystemRebootAndBootBridge.openAppDetailsForRestrictedSettings(
                    AppStateHub.getActiveActivity() ?: this
                )
                AppStateHub.log("INFO", res.message)
                res
            }

            "open_next_permission" -> runOnMainSync {
                val snap = com.example.cardreader.lan.StartupMandatoryPermissions.evaluate(this)
                val next = snap.nextPending
                if (next == null) {
                    CommandResult(true, "TV Box đã bật đủ 100% quyền hệ thống — sẵn sàng cài Trường & Tài khoản từ xa!")
                } else {
                    var act = AppStateHub.getActiveActivity()
                    if (act == null || act.isFinishing || act.isDestroyed) {
                        runCatching {
                            val mainIntent = Intent(this, MainActivity::class.java).apply {
                                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP)
                            }
                            startActivity(mainIntent)
                        }
                        act = AppStateHub.getActiveActivity()
                    }
                    val res = if (act != null && !act.isFinishing) {
                        com.example.cardreader.lan.StartupMandatoryPermissions.requestPermission(act, next.kind)
                    } else if (next.kind == com.example.cardreader.lan.MandatoryPermissionKind.ACCESSIBILITY) {
                        com.example.cardreader.lan.SystemRebootAndBootBridge.openOrEnableAccessibilityOneStep(this)
                    } else if (next.kind == com.example.cardreader.lan.MandatoryPermissionKind.AUTO_LAUNCH_ON_BOOT) {
                        com.example.cardreader.lan.SystemRebootAndBootBridge.setSystemHomeKioskMode(this, enabled = true, allowInteractivePrompt = true)
                    } else {
                        CommandResult(true, "Đã mở màn hình TV Box tại bước: ${next.title} — hãy bấm OK trên Điều khiển từ xa.")
                    }
                    schedulePeerAnnounceSoon()
                    AppStateHub.log("INFO", "Mở bước quyền tiếp theo từ xa (${next.title}): ${res.message}")
                    res
                }
            }

            "unlock_system_permissions" -> {
                val res = com.example.cardreader.lan.SystemRebootAndBootBridge.unlockAllTvBoxPermissionsOneClick(
                    context = this,
                    interactiveOnTv = true,
                )
                AppStateHub.log("INFO", res.message)
                res
            }

            "reset_peripherals" -> runOnMainSync {
                val cfg = configStore.load()
                val usbReaderNames = runCatching {
                    val found = mutableListOf<String>()
                    for (id in android.view.InputDevice.getDeviceIds()) {
                        val dev = android.view.InputDevice.getDevice(id) ?: continue
                        if (dev.isVirtual) continue
                        val src = dev.sources
                        val isKbd = (src and android.view.InputDevice.SOURCE_KEYBOARD) == android.view.InputDevice.SOURCE_KEYBOARD
                        if (isKbd && dev.keyboardType != android.view.InputDevice.KEYBOARD_TYPE_NONE) {
                            found.add(dev.name)
                        }
                    }
                    found.toList()
                }.getOrDefault(emptyList())
                AppStateHub.updateWebView { it.copy(usbScannersCount = usbReaderNames.size) }
                val readerNote = if (usbReaderNames.isNotEmpty()) {
                    "Đã làm mới ${usbReaderNames.size} đầu đọc USB (${usbReaderNames.take(2).joinToString(", ")})"
                } else {
                    "Đã quét cổng USB HID (chưa thấy đầu đọc cắm vào)"
                }
                val webActivity = AppStateHub.getActiveActivity() as? WebViewActivity
                if (webActivity != null && !webActivity.isFinishing) {
                    webActivity.executeLanWebAction("clear_ram_soft", JSONObject())
                    webActivity.executeLanWebAction("hard_reload", JSONObject())
                    webActivity.executeLanWebAction("relogin", JSONObject())
                    schedulePeerAnnounceSoon()
                    AppStateHub.log("INFO", "Reset ngoại vi & phiên Web trên ${cfg.deviceName}: $readerNote.")
                    CommandResult(ok = true, message = "$readerNote, xóa cache tạm và đăng nhập lại phiên Đón Trả thành công.")
                } else if (cfg.hasCredentials) {
                    launchOrUpdateWebView(cfg)
                    schedulePeerAnnounceSoon()
                    AppStateHub.log("INFO", "Reset ngoại vi & mở thẳng màn hình Đón Trả trên ${cfg.deviceName}: $readerNote.")
                    CommandResult(ok = true, message = "$readerNote và mở thẳng lại màn hình Đón Trả.")
                } else {
                    schedulePeerAnnounceSoon()
                    CommandResult(ok = true, message = "$readerNote. TV Box chưa nạp tài khoản trường.")
                }
            }

            "factory_reset_app" -> runOnMainSync {
                val cur = configStore.load()
                val resetCfg = com.example.cardreader.lan.SystemRebootAndBootBridge.buildFactoryResetPreservingCentralConfig(cur)
                configStore.save(resetCfg)
                runCatching {
                    android.webkit.CookieManager.getInstance().removeAllCookies(null)
                    android.webkit.CookieManager.getInstance().flush()
                    android.webkit.WebStorage.getInstance().deleteAllData()
                }
                AppStateHub.updateWebView {
                    it.copy(
                        currentUrl = "",
                        pageTitle = "",
                        loginState = com.example.cardreader.lan.WebLoginState.IDLE,
                        loggedInUser = "",
                        lastError = ""
                    )
                }
                runCatching { (AppStateHub.getActiveActivity() as? WebViewActivity)?.finish() }
                com.example.cardreader.lan.SystemRebootAndBootBridge.performCleanResetStraightToForegroundNow(applicationContext)
                schedulePeerAnnounceSoon()
                AppStateHub.log("WARN", "Đã khôi phục gốc cấu hình trường trên ${resetCfg.deviceName} (giữ nguyên kết nối Web Tổng).")
                CommandResult(
                    ok = true,
                    message = "Đã xóa sạch tài khoản trường cũ & phiên Web trên ${resetCfg.deviceName} (vẫn giữ nguyên kết nối Web Tổng để nạp trường mới)."
                )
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

            "export_offline_cards" -> {
                val cards = OfflineCardQueue.getInstance(this).snapshotAllCards()
                val arr = org.json.JSONArray()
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
                val data = JSONObject().apply {
                    put("count", cards.size)
                    put("cards", arr)
                }
                CommandResult(
                    ok = true,
                    message = if (cards.isEmpty()) "Không có thẻ ngoại tuyến nào đang chờ đồng bộ." else "Đang lưu an toàn ${cards.size} lượt thẻ ngoại tuyến.",
                    data = data
                )
            }

            "sync_offline_now" -> runOnMainSync {
                val webActivity = AppStateHub.getActiveActivity() as? WebViewActivity
                val pending = OfflineCardQueue.getInstance(this).size()
                if (pending <= 0) {
                    CommandResult(ok = true, message = "Không có thẻ ngoại tuyến nào đang chờ đồng bộ (0 thẻ).")
                } else if (webActivity != null && !webActivity.isFinishing) {
                    val res = webActivity.executeLanWebAction("sync_offline_now", payload)
                    schedulePeerAnnounceSoon()
                    res
                } else {
                    val cfg = configStore.load()
                    if (cfg.hasCredentials) {
                        launchOrUpdateWebView(cfg)
                        schedulePeerAnnounceSoon()
                        CommandResult(ok = true, message = "Đã mở màn hình Đón Trả để tự động đồng bộ bù $pending thẻ ngoại tuyến.")
                    } else {
                        CommandResult(ok = false, message = "Đang có $pending thẻ chờ đồng bộ nhưng TV Box chưa cấu hình tài khoản đăng nhập.")
                    }
                }
            }

            "relogin",
            "logout_web",
            "reload",
            "hard_reload",
            "clear_ram_soft",
            "back",
            "forward",
            "scroll",
            "zoom",
            "tap",
            "input_text" -> runOnMainSync {
                val webActivity = AppStateHub.getActiveActivity() as? WebViewActivity
                if (webActivity == null || webActivity.isFinishing) {
                    if (normalizedAction in listOf("relogin", "reload", "hard_reload")) {
                        val cfg = configStore.load()
                        if (cfg.hasCredentials) {
                            launchOrUpdateWebView(cfg)
                            schedulePeerAnnounceSoon()
                            return@runOnMainSync CommandResult(
                                ok = true,
                                message = "Đã mở màn hình Đón Trả và tự động đăng nhập trên ${cfg.deviceName}."
                            )
                        }
                    }
                    if (normalizedAction == "tap") {
                        val nx = payload.optDouble("nx", payload.optDouble("x", -1.0)).toFloat()
                        val ny = payload.optDouble("ny", payload.optDouble("y", -1.0)).toFloat()
                        if (nx in 0f..1f && ny in 0f..1f && CardReaderAccessibilityService.instance?.performSystemTap(nx, ny) == true) {
                            return@runOnMainSync CommandResult(ok = true, message = "Đã chạm màn hình hệ thống qua Trợ năng TV Box.")
                        }
                    }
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
                    addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_NO_ANIMATION)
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
        mainHandler.postDelayed({
            peerDiscovery?.announceNow()
            centralClient?.notifyConfigOrNetworkChanged()
        }, 650L)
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
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_NO_ANIMATION)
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

    private fun checkAndRestoreKioskForegroundIfNeeded() {
        val bgStart = AppStateHub.backgroundEnteredAtElapsedMs
        if (bgStart <= 0L) return

        val nowElapsed = SystemClock.elapsedRealtime()
        val bgDuration = nowElapsed - bgStart
        val cfg = configStore.load()
        val updateSnap = AppStateHub.getUpdateSnapshot()

        val shouldRestore = KioskReliabilityPolicy.shouldTriggerKioskReturnToForeground(
            watchdogEnabled = cfg.kioskWatchdogEnabled,
            currentScreen = AppStateHub.getScreenType(),
            backgroundDurationMs = bgDuration,
            updateStatus = updateSnap.status,
            systemFlowPauseUntilElapsedMs = AppStateHub.systemFlowPauseUntilElapsedMs,
            nowElapsedMs = nowElapsed
        )
        if (!shouldRestore) return

        val canBypassBalOnAndroid10Plus = Build.VERSION.SDK_INT < Build.VERSION_CODES.Q ||
            CardReaderAccessibilityService.getActiveInstance() != null ||
            Settings.canDrawOverlays(this) ||
            com.example.cardreader.lan.SystemRebootAndBootBridge.isDefaultHomeApp(this) ||
            githubUpdater.isDeviceOwner()
        if (!canBypassBalOnAndroid10Plus) return

        // Nếu hộp thoại cài đặt / xin quyền trên TV bị bỏ quên > 2 phút không ai bấm, trả trạng thái OTA về READY_TO_INSTALL trước khi đưa màn hình Đón Trả lên lại
        if (updateSnap.status == com.example.cardreader.lan.UpdateStatus.INSTALLING ||
            updateSnap.status == com.example.cardreader.lan.UpdateStatus.NEEDS_PERMISSION
        ) {
            AppStateHub.updateGithubState {
                it.copy(
                    status = com.example.cardreader.lan.UpdateStatus.READY_TO_INSTALL,
                    message = "Hộp thoại cài đặt trên TV không có người xác nhận sau 2 phút — đã tự khôi phục màn hình Đón Trả để nhận thẻ."
                )
            }
            AppStateHub.log(
                "WARN",
                "Kiosk Watchdog: Hộp thoại cài đặt trên TV quá 2 phút không ai bấm -> tự động trả về màn hình Đón Trả bảo vệ cổng trường."
            )
        }

        // Đặt lại mốc chờ để tránh gọi lặp liên tiếp trong lúc Activity đang khởi tạo
        AppStateHub.backgroundEnteredAtElapsedMs = nowElapsed

        // Mở thẳng về màn hình ứng dụng qua cửa sổ ưu tiên của Trợ năng (hoạt động 100% trên Android 10–15 không cần Root)
        com.example.cardreader.lan.SystemRebootAndBootBridge.launchTargetActivityNow(this)
        AppStateHub.log(
            "INFO",
            "Kiosk Watchdog: Ứng dụng bị ẩn ra nền — đã tự động đưa màn hình ứng dụng nổi trở lại toàn màn hình."
        )
    }

    override fun onDestroy() {
        if (activeInstance === this) activeInstance = null
        super.onDestroy()
        mainHandler.removeCallbacks(periodicUpdateCheckRunnable)
        mainHandler.removeCallbacks(kioskWatchdogRunnable)
        mainHandler.removeCallbacks(hardwareSelfHealRunnable)
        connectivityManager?.let { cm ->
            networkCallback?.let { cb ->
                try {
                    cm.unregisterNetworkCallback(cb)
                } catch (_: Exception) {
                }
            }
        }
        centralClient?.stop()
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
        try {
            if (cpuWakeLock?.isHeld == true) {
                cpuWakeLock?.release()
            }
        } catch (_: Exception) {
        }
    }
}
