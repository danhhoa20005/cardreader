package com.example.cardreader

import android.annotation.SuppressLint
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.graphics.Bitmap
import android.hardware.input.InputManager
import android.hardware.usb.UsbManager
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.net.NetworkRequest
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.view.Gravity
import android.view.InputDevice
import android.view.KeyEvent
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup
import android.view.WindowManager
import android.webkit.JavascriptInterface
import android.webkit.JsPromptResult
import android.webkit.JsResult
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Button
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.TextView
import android.window.OnBackInvokedDispatcher
import androidx.core.content.ContextCompat
import androidx.fragment.app.FragmentActivity
import com.example.cardreader.lan.AppConfig
import com.example.cardreader.lan.AppConfigStore
import com.example.cardreader.lan.AppStateHub
import com.example.cardreader.lan.CommandResult
import com.example.cardreader.lan.ScreenType
import com.example.cardreader.lan.WebLoginState
import org.json.JSONObject
import java.text.SimpleDateFormat
import java.util.Calendar
import java.util.Date
import java.util.Locale

/**
 * Màn hình 2 (`WebViewActivity`):
 * - Duy trì màn hình Đón Trả 24/7 trên Android TV Box (`https://dontrahs.com`), tự động đăng nhập sau 3s.
 * - Hỗ trợ quẹt thẻ & ghi nhận Ngoại tuyến (Offline Store-and-Forward) không gián đoạn:
 *   Khi mất mạng Internet (ngắn hạn hay kéo dài nhiều giờ), vẫn giữ màn hình nhận thẻ từ 1–10+ đầu đọc USB,
 *   ghi nhận bền vững vào bộ nhớ máy kèm hiển thị trực quan trên TV, và tự động đồng bộ bù có xác nhận (ACK)
 *   lên hệ thống ngay khi có mạng trở lại.
 * - Chống trắng màn hình / văng App (`onRenderProcessGone`) và tự dọn RAM lúc 03:00 sáng hàng ngày.
 */
class WebViewActivity : FragmentActivity() {

    companion object {
        private const val BRIDGE_NAME = "CardReaderBridge"
        // Lớn hơn 150ms idle timeout của hook useCardScanner trên dontrahs.com để Web luôn chốt dứt điểm
        // từng thẻ một, không bao giờ chạm giới hạn 4 luồng đồng thời kể cả khi 5–10 máy quét quẹt cùng lúc!
        private const val MULTI_SCANNER_QUEUE_GAP_MS = 165L
        private const val OFFLINE_SYNC_STEP_GAP_MS = 180L
        private const val OFFLINE_WATCHDOG_INTERVAL_MS = 8_000L
        private const val SCANNER_IDLE_FLUSH_MS = 140L
        private const val MAX_QUEUED_SCANS = 100
    }

    private data class CachedInputMeta(
        val deviceId: Int,
        val name: String,
        val isVirtual: Boolean,
        val isLikelyUsbKeyboardScanner: Boolean
    )

    private var webView: WebView? = null
    private lateinit var webViewContainer: FrameLayout
    private lateinit var progressBar: ProgressBar
    private lateinit var tvStatusBanner: TextView
    private lateinit var tvSystemInstallStatusPill: TextView
    private lateinit var tvLanOverlayHint: TextView
    private lateinit var viewOfflineFullBackdrop: View
    private lateinit var cardOfflineRecorder: LinearLayout
    private lateinit var tvOfflineModeTitle: TextView
    private lateinit var tvOfflineModeSubtitle: TextView
    private lateinit var tvOfflineLatestScan: TextView
    private lateinit var tvOfflineQueueSummary: TextView
    private lateinit var tvOfflineRecentList: TextView
    private lateinit var btnOfflineOpenConfigScreen: Button
    private lateinit var layoutWebMandatoryAccessibilityGate: View
    private lateinit var tvWebGateStatusPill: TextView
    private lateinit var tvWebGateTitle: TextView
    private lateinit var tvWebGateGuide: TextView
    private lateinit var btnWebGateEnableAccessibility: Button
    private var webRoleHomeRequestStartedElapsedMs: Long = 0L
    private var isWebViewEngineMissing: Boolean = false
    private var webViewMissingErrorDetail: String = ""

    private val webHubStateListener: () -> Unit = {
        runOnUiThread {
            if (!isFinishing && !isDestroyed && ::tvSystemInstallStatusPill.isInitialized) {
                updateSystemInstallStatusPill()
            }
        }
    }

    private lateinit var configStore: AppConfigStore
    private lateinit var offlineCardQueue: OfflineCardQueue

    private val mainHandler = Handler(Looper.getMainLooper())
    private val rfidScannerBuffer = RfidScannerBuffer()
    private val renderCrashGuard = RenderCrashGuard()
    private val cardDispatchQueue = ArrayDeque<DemuxedCardScan>()
    private val cachedInputDevices = java.util.concurrent.ConcurrentHashMap<Int, CachedInputMeta>()
    private val timeFormatter = SimpleDateFormat("HH:mm:ss", Locale.getDefault())

    private var inputManager: InputManager? = null
    private var isDispatchingQueuedCards = false
    private var isIdleFlushScheduled = false
    private var isWebPageReadyForScan = false
    private var hasMainFrameLoadError = false
    private var isInternetOnline = true
    private var isSyncingOfflineCard = false
    private var totalSyncedInCurrentBatch = 0
    private var lastKnownGoodUrl: String = ""
    private var lastOfflineRecordedSummary: String = ""
    private var lastReloadAttemptElapsedMs: Long = 0L
    private var lastSyncLoginTriggerElapsedMs: Long = 0L
    private var lastSuppressedDialogLogElapsedMs: Long = 0L

    @Volatile
    private var isEditableInputFocusedInWeb = false

    @Volatile
    private var isAutoLoginRunning = false

    @Volatile
    private var isManualLogoutActive = false

    private var activeConfig: AppConfig = AppConfig()
    private var currentZoomPercent: Int = 100

    private var connectivityManager: ConnectivityManager? = null
    private var networkCallback: ConnectivityManager.NetworkCallback? = null

    private val nightlyMaintenanceRunnable = Runnable {
        if (isFinishing || isDestroyed) return@Runnable
        performNightly3AmMaintenance()
        scheduleNextNightly3AmMaintenance()
    }

    private val offlineSyncTimeoutRunnable = Runnable {
        isSyncingOfflineCard = false
    }

    private val syncNextOfflineCardRunnable = Runnable {
        if (!isFinishing && !isDestroyed) {
            syncNextOfflineCardStep()
        }
    }

    /**
     * Bộ canh đồng bộ nền mỗi 8 giây:
     * Xử lý cả trường hợp Router có lại cáp quang Internet mà kết nối Wi-Fi tới TV Box không hề ngắt
     * (khiến `onAvailable` không bắn lại) hoặc trang Web chưa tải xong lúc mở máy mất mạng.
     */
    private val usbRediscoverySchedule = AdaptiveDeviceRediscoverySchedule()

    private val offlineSyncWatchdogRunnable = object : Runnable {
        override fun run() {
            if (isFinishing || isDestroyed) return
            try {
                evaluateAdaptiveUsbScannerRediscoveryTick()
                if (webView == null) {
                    if (tryCreateAndAttachWebView()) {
                        val target = lastKnownGoodUrl.ifEmpty { activeConfig.targetUrl }
                        if (hasRawInternetCapability()) {
                            lastReloadAttemptElapsedMs = SystemClock.elapsedRealtime()
                            webView?.loadUrl(target)
                        }
                        renderOfflineRecorderOverlay()
                    }
                    return
                }
                val rawNet = hasRawInternetCapability()
                val pendingCount = offlineCardQueue.size()
                if (!rawNet) {
                    if (isInternetOnline) {
                        isInternetOnline = false
                        renderOfflineRecorderOverlay()
                    }
                } else {
                    val nowElapsed = SystemClock.elapsedRealtime()
                    if (hasMainFrameLoadError || !isTargetDomain(webView?.url.orEmpty())) {
                        if (nowElapsed - lastReloadAttemptElapsedMs >= 12_000L) {
                            lastReloadAttemptElapsedMs = nowElapsed
                            webView?.loadUrl(lastKnownGoodUrl.ifEmpty { activeConfig.targetUrl })
                        }
                    } else if (pendingCount > 0 && !isSyncingOfflineCard && !isAutoLoginRunning) {
                        scheduleOfflineSync(100L)
                    } else if (!isInternetOnline && !hasMainFrameLoadError && pendingCount == 0) {
                        isInternetOnline = true
                        renderOfflineRecorderOverlay()
                    }
                }
            } catch (_: Throwable) {
            } finally {
                mainHandler.postDelayed(this, OFFLINE_WATCHDOG_INTERVAL_MS)
            }
        }
    }

    private val inputDeviceListener = object : InputManager.InputDeviceListener {
        override fun onInputDeviceAdded(deviceId: Int) {
            val meta = cacheSingleInputDevice(deviceId)
            syncDetectedUsbScannerCount()
            if (meta?.isLikelyUsbKeyboardScanner == true) {
                val snap = usbRediscoverySchedule.onProbeCompleted(recoveredAll = true)
                publishAutoRediscoverToHub(snap)
                AppStateHub.log("INFO", "Phần cứng USB: Đã kết nối đầu đọc '${meta.name}' — tự động sẵn sàng nhận thẻ.")
            }
            scheduleScannerFocusRestore(120L)
        }

        override fun onInputDeviceChanged(deviceId: Int) {
            cacheSingleInputDevice(deviceId)
            syncDetectedUsbScannerCount()
            scheduleScannerFocusRestore(120L)
        }

        override fun onInputDeviceRemoved(deviceId: Int) {
            val removed = cachedInputDevices.remove(deviceId)
            rfidScannerBuffer.onUsbDeviceRemoved(deviceId)
            syncDetectedUsbScannerCount()
            if (removed?.isLikelyUsbKeyboardScanner == true) {
                val snap = usbRediscoverySchedule.ensureScheduledOnDisconnect()
                publishAutoRediscoverToHub(snap)
                AppStateHub.log("WARN", "Phần cứng USB: Đầu đọc '${removed.name}' vừa ngắt kết nối — ${snap.summaryText}.")
            }
            scheduleScannerFocusRestore(120L)
        }
    }

    private val restoreScannerFocusRunnable = Runnable {
        if (!isFinishing && !isDestroyed) {
            val wv = webView
            if (wv != null) {
                wv.requestFocus()
            } else if (::btnOfflineOpenConfigScreen.isInitialized && btnOfflineOpenConfigScreen.visibility == View.VISIBLE) {
                btnOfflineOpenConfigScreen.requestFocus()
            }
        }
    }

    private var isHardwareReceiverRegistered = false

    /**
     * Lắng nghe các sự kiện phần cứng thực tế của Android TV Box khi cắm chạy 24/7:
     * - Bật lại màn hình Tivi qua HDMI buổi sáng (`ACTION_SCREEN_ON` / `ACTION_USER_PRESENT`) -> lấy lại focus nhận thẻ ngay.
     * - Rút/cắm USB Hub hoặc sụt áp nguồn 5V cổng USB (`USB_DEVICE_ATTACHED` / `DETACHED`) -> quét lại dàn máy quét & giữ focus.
     * - Đồng bộ được giờ chuẩn NTP sau khi mất điện không có pin CMOS (`ACTION_TIME_CHANGED`) -> chuẩn hóa mốc giờ thẻ Offline & lịch 03:00 sáng.
     */
    private val hardwareEnvironmentReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context?, intent: Intent?) {
            if (isFinishing || isDestroyed) return
            when (intent?.action) {
                Intent.ACTION_SCREEN_ON,
                Intent.ACTION_USER_PRESENT -> {
                    webView?.onResume()
                    scheduleScannerFocusRestore(80L)
                    scheduleScannerFocusRestore(350L)
                    if (hasRawInternetCapability() && (hasMainFrameLoadError || offlineCardQueue.size() > 0)) {
                        handleNetworkRecoveredSignal()
                    }
                }

                Intent.ACTION_TIME_CHANGED,
                Intent.ACTION_TIMEZONE_CHANGED -> {
                    offlineCardQueue.onSystemClockSynced(System.currentTimeMillis())
                    scheduleNextNightly3AmMaintenance()
                    renderOfflineRecorderOverlay()
                }

                UsbManager.ACTION_USB_DEVICE_ATTACHED,
                UsbManager.ACTION_USB_DEVICE_DETACHED -> {
                    inputManager?.inputDeviceIds?.forEach { id -> cacheSingleInputDevice(id) }
                    syncDetectedUsbScannerCount()
                    scheduleScannerFocusRestore(150L)
                }
            }
        }
    }

    private fun scheduleScannerFocusRestore(delayMs: Long = 100L) {
        mainHandler.removeCallbacks(restoreScannerFocusRunnable)
        mainHandler.postDelayed(restoreScannerFocusRunnable, delayMs)
    }

    private val idleScannerFlushRunnable = object : Runnable {
        override fun run() {
            isIdleFlushScheduled = false
            if (isFinishing || isDestroyed) return
            val flushed = rfidScannerBuffer.flushIdleDevices(
                nowEventTimeMs = SystemClock.uptimeMillis(),
                idleThresholdMs = SCANNER_IDLE_FLUSH_MS
            )
            for (scan in flushed) {
                enqueueDemuxedCardScan(scan)
            }
            if (rfidScannerBuffer.hasAnyPendingChars()) {
                isIdleFlushScheduled = true
                mainHandler.postDelayed(this, SCANNER_IDLE_FLUSH_MS)
            }
        }
    }

    private val dispatchNextQueuedCardRunnable = object : Runnable {
        override fun run() {
            if (isFinishing || isDestroyed) {
                cardDispatchQueue.clear()
                isDispatchingQueuedCards = false
                return
            }
            // Nếu đang mất mạng, thiếu nhân WebView hoặc trang Web đang lỗi kết nối, chuyển ngay toàn bộ thẻ sang kho Offline bền vững
            if (!isInternetOnline || hasMainFrameLoadError || webView == null) {
                while (cardDispatchQueue.isNotEmpty()) {
                    val item = cardDispatchQueue.removeFirst()
                    storeCardToOfflineBuffer(item)
                }
                isDispatchingQueuedCards = false
                return
            }
            // Nếu trang Web đang chuyển trang/reload dở, giữ nguyên các thẻ trong hàng đợi chờ tải xong mới bơm
            if (!isWebPageReadyForScan) {
                mainHandler.postDelayed(this, 200L)
                return
            }
            val next = cardDispatchQueue.removeFirstOrNull()
            if (next == null) {
                isDispatchingQueuedCards = false
                return
            }
            deliverDemuxedScanToWebView(next)
            if (cardDispatchQueue.isNotEmpty()) {
                mainHandler.postDelayed(this, MULTI_SCANNER_QUEUE_GAP_MS)
            } else {
                isDispatchingQueuedCards = false
            }
        }
    }

    private val automationRunnable = Runnable {
        if (!isFinishing && !isDestroyed && !hasMainFrameLoadError) {
            runAutomationScript()
        }
    }

    private val hideBannerRunnable = Runnable {
        if (!isFinishing && !isDestroyed) {
            tvStatusBanner.visibility = View.GONE
        }
    }

    private val fadeLanHintRunnable = Runnable {
        if (!isFinishing && !isDestroyed) {
            tvLanOverlayHint.visibility = View.GONE
        }
    }

    override fun onTrimMemory(level: Int) {
        super.onTrimMemory(level)
        if (level >= TRIM_MEMORY_RUNNING_LOW && !isFinishing && !isDestroyed) {
            try {
                // Giải phóng cache ảnh giải mã trên RAM mà không xóa ổ đĩa / phiên đăng nhập
                webView?.clearCache(false)
            } catch (_: Throwable) {
            }
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        // Giữ màn hình luôn sáng 24/7 & tự hiển thị đè qua màn hình khóa chờ/screensaver của Android TV Box
        com.example.cardreader.lan.SystemRebootAndBootBridge.applyWakeAndDismissKeyguard(this)
        @Suppress("DEPRECATION")
        overridePendingTransition(0, 0)
        setContentView(R.layout.activity_webview)

        LanControlService.ensureStarted(this)
        configStore = AppConfigStore(this)
        offlineCardQueue = OfflineCardQueue.getInstance(this)
        activeConfig = resolveEffectiveConfig(intent)

        webViewContainer = findViewById(R.id.webViewContainer)
        progressBar = findViewById(R.id.progressBar)
        tvStatusBanner = findViewById(R.id.tvStatusBanner)
        tvSystemInstallStatusPill = findViewById(R.id.tvSystemInstallStatusPill)
        tvLanOverlayHint = findViewById(R.id.tvLanOverlayHint)
        viewOfflineFullBackdrop = findViewById(R.id.viewOfflineFullBackdrop)
        cardOfflineRecorder = findViewById(R.id.cardOfflineRecorder)
        tvOfflineModeTitle = findViewById(R.id.tvOfflineModeTitle)
        tvOfflineModeSubtitle = findViewById(R.id.tvOfflineModeSubtitle)
        tvOfflineLatestScan = findViewById(R.id.tvOfflineLatestScan)
        tvOfflineQueueSummary = findViewById(R.id.tvOfflineQueueSummary)
        tvOfflineRecentList = findViewById(R.id.tvOfflineRecentList)
        btnOfflineOpenConfigScreen = findViewById(R.id.btnOfflineOpenConfigScreen)
        layoutWebMandatoryAccessibilityGate = findViewById(R.id.layoutWebMandatoryAccessibilityGate)
        tvWebGateStatusPill = findViewById(R.id.tvWebGateStatusPill)
        tvWebGateTitle = findViewById(R.id.tvWebGateTitle)
        tvWebGateGuide = findViewById(R.id.tvWebGateGuide)
        btnWebGateEnableAccessibility = findViewById(R.id.btnWebGateEnableAccessibility)
        btnOfflineOpenConfigScreen.setOnClickListener {
            val cfgIntent = Intent(this, MainActivity::class.java).apply {
                putExtra("pause_auto_countdown", true)
                addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP)
            }
            startActivity(cfgIntent)
            finish()
        }
        tvSystemInstallStatusPill.setOnClickListener {
            val snap = com.example.cardreader.lan.StartupMandatoryPermissions.evaluate(this)
            if (!snap.isAccessibilityGranted) {
                com.example.cardreader.lan.SystemRebootAndBootBridge.openOrEnableAccessibilityOneStep(this)
            } else if (!snap.isSystemHomeOsGranted) {
                webRoleHomeRequestStartedElapsedMs = SystemClock.elapsedRealtime()
                com.example.cardreader.lan.SystemRebootAndBootBridge.setSystemHomeKioskMode(
                    context = this,
                    enabled = true,
                    allowInteractivePrompt = true,
                    activity = this,
                )
            } else {
                showBriefLanHint()
            }
            updateSystemInstallStatusPill()
            if (layoutWebMandatoryAccessibilityGate.visibility != View.VISIBLE) {
                scheduleScannerFocusRestore(60L)
            }
        }
        btnWebGateEnableAccessibility.setOnClickListener {
            val snap = com.example.cardreader.lan.StartupMandatoryPermissions.evaluate(this)
            val next = snap.nextPending
            val res = if (next != null) {
                if (next.kind == com.example.cardreader.lan.MandatoryPermissionKind.AUTO_LAUNCH_ON_BOOT) {
                    webRoleHomeRequestStartedElapsedMs = SystemClock.elapsedRealtime()
                }
                com.example.cardreader.lan.StartupMandatoryPermissions.requestPermission(this, next.kind)
            } else {
                com.example.cardreader.lan.SystemRebootAndBootBridge.openOrEnableAccessibilityOneStep(this)
            }
            if (!res.ok) {
                tvWebGateGuide.text = res.message
            }
            syncWebMandatoryAccessibilityGate()
        }
        AppStateHub.addStateListener(webHubStateListener)
        updateSystemInstallStatusPill()

        isInternetOnline = hasRawInternetCapability()
        if (!isInternetOnline) {
            hasMainFrameLoadError = true
        }
        syncOfflinePendingCountToHub()
        renderOfflineRecorderOverlay()

        showBriefLanHint()
        setupUsbInputDeviceMonitor()
        registerHardwareEnvironmentMonitor()
        setupNetworkMonitoring()
        setupBackNavigation()
        scheduleNextNightly3AmMaintenance()
        mainHandler.postDelayed(offlineSyncWatchdogRunnable, OFFLINE_WATCHDOG_INTERVAL_MS)

        val startupUrl = intent?.getStringExtra("initial_url")?.trim().orEmpty()
            .ifEmpty { activeConfig.targetUrl }
        lastKnownGoodUrl = startupUrl

        val attachedOk = tryCreateAndAttachWebView()
        renderOfflineRecorderOverlay()

        AppStateHub.updateWebView {
            it.copy(
                currentUrl = startupUrl,
                isLoading = isInternetOnline && attachedOk,
                loginState = if (activeConfig.hasCredentials && isInternetOnline && attachedOk) WebLoginState.LOGGING_IN else WebLoginState.IDLE,
                lastError = if (attachedOk) "" else webViewMissingErrorDetail
            )
        }
        if (isInternetOnline && attachedOk) {
            lastReloadAttemptElapsedMs = SystemClock.elapsedRealtime()
            webView?.loadUrl(startupUrl)
        }
        if (!syncWebMandatoryAccessibilityGate()) {
            if (attachedOk) {
                webView?.requestFocus()
            } else if (btnOfflineOpenConfigScreen.visibility == View.VISIBLE) {
                btnOfflineOpenConfigScreen.requestFocus()
            }
        }
    }

    /**
     * Khởi tạo nhân `WebView` có lớp chắn `try/catch (Throwable)`:
     * - Chống văng App (`MissingWebViewPackageException` / `NameNotFoundException` / `UnsatisfiedLinkError`)
     *   trên các ROM Android TV Box khi gói `com.google.android.webview` đang tự cập nhật ngầm hoặc bị tắt.
     * - Khi chưa có nhân WebView, ứng dụng vẫn giữ sống màn hình Ghi Nhận Thẻ Ngoại Tuyến 100% và tự động thử gắn lại mỗi 8 giây.
     */
    private fun tryCreateAndAttachWebView(): Boolean {
        if (webView != null) return true
        if (!::webViewContainer.isInitialized) return false
        return try {
            webViewContainer.removeAllViews()
            val created = WebView(this).apply {
                layoutParams = FrameLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT,
                    ViewGroup.LayoutParams.MATCH_PARENT
                )
                isFocusable = true
                isFocusableInTouchMode = true
            }
            configureWebViewInstance(created)
            webViewContainer.addView(created)
            webView = created
            if (isWebViewEngineMissing) {
                isWebViewEngineMissing = false
                webViewMissingErrorDetail = ""
                hasMainFrameLoadError = !isInternetOnline
                AppStateHub.log("SUCCESS", "Nhân Android System WebView đã sẵn sàng — khôi phục màn hình Đón Trả trực tuyến.")
            }
            true
        } catch (t: Throwable) {
            webView = null
            isWebViewEngineMissing = true
            isWebPageReadyForScan = false
            hasMainFrameLoadError = true
            webViewMissingErrorDetail = "${t.javaClass.simpleName}: ${t.message.orEmpty().take(120)}"
            AppStateHub.log(
                "ERROR",
                "ROM TV Box chưa sẵn sàng nhân Android System WebView ($webViewMissingErrorDetail) — giữ chế độ Ghi Nhận Thẻ Dự Phòng an toàn (không văng App)."
            )
            false
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun configureWebViewInstance(targetWebView: WebView) {
        val settings = targetWebView.settings
        settings.javaScriptEnabled = true
        settings.domStorageEnabled = true
        settings.loadWithOverviewMode = true
        settings.useWideViewPort = true
        settings.mixedContentMode = WebSettings.MIXED_CONTENT_ALWAYS_ALLOW
        settings.textZoom = currentZoomPercent
        settings.setSupportMultipleWindows(false)
        settings.javaScriptCanOpenWindowsAutomatically = false
        targetWebView.overScrollMode = View.OVER_SCROLL_NEVER
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            targetWebView.setRendererPriorityPolicy(WebView.RENDERER_PRIORITY_IMPORTANT, true)
        }

        targetWebView.addJavascriptInterface(WebAutomationBridge(), BRIDGE_NAME)
        targetWebView.setOnKeyListener { _, _, event ->
            if (event != null && shouldInterceptHardwareScannerEvent(event)) {
                if (event.action == KeyEvent.ACTION_DOWN) {
                    handleHardwareScannerKeyDown(event)
                }
                true
            } else {
                false
            }
        }

        targetWebView.webChromeClient = object : WebChromeClient() {
            override fun onProgressChanged(view: WebView?, newProgress: Int) {
                if (isFinishing || isDestroyed) return
                if (newProgress == 100 || hasMainFrameLoadError) {
                    progressBar.visibility = View.GONE
                } else {
                    progressBar.visibility = View.VISIBLE
                    progressBar.progress = newProgress
                }
                AppStateHub.updateWebView {
                    it.copy(
                        progress = newProgress,
                        isLoading = newProgress < 100 && !hasMainFrameLoadError,
                        pageTitle = view?.title.orEmpty()
                    )
                }
            }

            override fun onJsConfirm(
                view: WebView?,
                url: String?,
                message: String?,
                result: JsResult?
            ): Boolean {
                val msg = message.orEmpty().trim()
                // Tự động nhấn HỦY hộp thoại "Đăng xuất tài khoản quẹt thẻ khỏi máy này?" trên Kiosk TV Box
                // để không bao giờ treo màn hình chờ chuột/remote hoặc bị phím Enter của lần quẹt thẻ kế tiếp bấm nhầm OK đăng xuất!
                result?.cancel()
                if (msg.isNotEmpty()) {
                    AppStateHub.log(
                        "INFO",
                        "Đã tự động chặn hộp thoại hỏi xác nhận trên Kiosk (\"$msg\") — giữ nguyên phiên đăng nhập."
                    )
                }
                return true
            }

            override fun onJsAlert(
                view: WebView?,
                url: String?,
                message: String?,
                result: JsResult?
            ): Boolean {
                val msg = message.orEmpty().trim()
                result?.confirm()
                if (msg.isNotEmpty()) {
                    AppStateHub.log("INFO", "Đã tự đóng hộp thoại thông báo trên Kiosk: $msg")
                }
                return true
            }

            override fun onJsPrompt(
                view: WebView?,
                url: String?,
                message: String?,
                defaultValue: String?,
                result: JsPromptResult?
            ): Boolean {
                result?.cancel()
                return true
            }

            override fun onJsBeforeUnload(
                view: WebView?,
                url: String?,
                message: String?,
                result: JsResult?
            ): Boolean {
                // Luôn cho phép tải lại / chuyển trang êm ái (ví dụ bảo trì 03:00 sáng hoặc điều khiển từ LAN) không kẹt popup hỏi xác nhận
                result?.confirm()
                return true
            }
        }

        targetWebView.webViewClient = object : WebViewClient() {
            private var pageLoaded = false

            override fun onPageStarted(view: WebView?, url: String?, favicon: Bitmap?) {
                super.onPageStarted(view, url, favicon)
                pageLoaded = false
                hasMainFrameLoadError = false
                isWebPageReadyForScan = false
                mainHandler.removeCallbacks(automationRunnable)
                view?.evaluateJavascript(WebAutomationScripts.buildZeroAnimationLiteModeScript(), null)
                view?.evaluateJavascript(WebAutomationScripts.buildKioskDialogAndLogoutGuardScript(), null)
                AppStateHub.updateWebView {
                    it.copy(currentUrl = url.orEmpty(), isLoading = true, progress = 10)
                }
            }

            override fun onReceivedError(
                view: WebView?,
                request: WebResourceRequest?,
                error: WebResourceError?
            ) {
                super.onReceivedError(view, request, error)
                if (request?.isForMainFrame == true) {
                    hasMainFrameLoadError = true
                    isWebPageReadyForScan = false
                    if (!hasRawInternetCapability()) {
                        isInternetOnline = false
                    }
                    progressBar.visibility = View.GONE
                    renderOfflineRecorderOverlay()
                }
            }

            override fun onPageFinished(view: WebView?, url: String?) {
                super.onPageFinished(view, url)
                val finalUrl = url.orEmpty()
                if (hasMainFrameLoadError) {
                    isWebPageReadyForScan = false
                    AppStateHub.updateWebView {
                        it.copy(isLoading = false, progress = 100)
                    }
                    renderOfflineRecorderOverlay()
                    return
                }

                if (isTargetDomain(finalUrl)) {
                    lastKnownGoodUrl = finalUrl
                    if (hasRawInternetCapability()) {
                        isInternetOnline = true
                    }
                }
                isEditableInputFocusedInWeb = false
                isWebPageReadyForScan = true
                view?.evaluateJavascript(WebAutomationScripts.buildZeroAnimationLiteModeScript(), null)
                view?.evaluateJavascript(WebAutomationScripts.buildKioskDialogAndLogoutGuardScript(), null)
                view?.evaluateJavascript(WebAutomationScripts.buildInputFocusTrackerScript(), null)
                view?.evaluateJavascript(WebAutomationScripts.buildOfflineFetchGuardScript(), null)
                AppStateHub.updateWebView {
                    it.copy(
                        currentUrl = finalUrl,
                        pageTitle = view?.title.orEmpty(),
                        isLoading = false,
                        progress = 100
                    )
                }
                renderOfflineRecorderOverlay()

                if (!pageLoaded && isTargetDomain(finalUrl)) {
                    pageLoaded = true
                    if (!isManualLogoutActive) {
                        // Giữ đúng 3 giây chờ React SPA render hoàn tất như bản gốc
                        mainHandler.removeCallbacks(automationRunnable)
                        mainHandler.postDelayed(automationRunnable, 3000L)
                    }
                    // Nếu có thẻ ghi nhận lúc mất mạng trước đó, tự động đồng bộ bù sau khi trang đã ổn định
                    if (isInternetOnline && !isManualLogoutActive && offlineCardQueue.size() > 0) {
                        scheduleOfflineSync(4500L)
                    }
                }
            }

            override fun onReceivedSslError(
                view: WebView?,
                handler: android.webkit.SslErrorHandler?,
                error: android.net.http.SslError?
            ) {
                if (handler == null || error == null) {
                    super.onReceivedSslError(view, handler, error)
                    return
                }
                val errUrl = error.url.orEmpty()
                val recoverableCode = error.primaryError == android.net.http.SslError.SSL_UNTRUSTED ||
                    error.primaryError == android.net.http.SslError.SSL_DATE_INVALID ||
                    error.primaryError == android.net.http.SslError.SSL_NOTYETVALID
                if (!recoverableCode || !isTargetDomain(errUrl)) {
                    handler.cancel()
                    return
                }
                Thread {
                    val verified = try {
                        val uri = java.net.URI(errUrl)
                        val host = uri.host.orEmpty()
                        val port = if (uri.port > 0) uri.port else 443
                        com.example.cardreader.lan.TlsCompatHelper.verifyLiveHostTlsForWebView(host, port, error.certificate)
                    } catch (_: Throwable) {
                        false
                    }
                    mainHandler.post {
                        if (isFinishing || isDestroyed) {
                            handler.cancel()
                        } else if (verified) {
                            AppStateHub.log("INFO", "Đã xác thực chứng chỉ TLS Let's Encrypt ISRG Root X1 an toàn cho $errUrl.")
                            handler.proceed()
                        } else {
                            AppStateHub.log("ERROR", "Từ chối chứng chỉ SSL không hợp lệ tại $errUrl (code=${error.primaryError}).")
                            handler.cancel()
                        }
                    }
                }.start()
            }

            override fun onRenderProcessGone(view: WebView?, detail: RenderProcessGoneDetail?): Boolean {
                if (isFinishing || isDestroyed) return true
                if (view != null && view === webView) {
                    recoverFromWebViewRenderCrash(view, detail)
                }
                // Bắt buộc trả về true để hệ điều hành không force-close văng App!
                return true
            }
        }
    }

    /**
     * Tái tạo nhân hiển thị WebView ngay tại chỗ khi Android TV Box thiếu RAM thu hồi tiến trình Chromium,
     * chống trắng màn hình và chống văng App khi chạy 24/7 nhiều ngày liên tục.
     */
    private fun recoverFromWebViewRenderCrash(crashedWebView: WebView, detail: RenderProcessGoneDetail?) {
        val didCrash = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            detail?.didCrash() == true
        } else {
            false
        }
        AppStateHub.log(
            "WARN",
            "Phát hiện nhân WebView bị dừng ngầm (didCrash=$didCrash) — đang tự động tái tạo màn hình Đón Trả..."
        )
        isWebPageReadyForScan = false
        isSyncingOfflineCard = false

        val allowInPlace = renderCrashGuard.recordCrashAndAllowInPlaceRebuild(SystemClock.elapsedRealtime())
        val parentGroup = crashedWebView.parent as? ViewGroup
        if (!allowInPlace || parentGroup == null) {
            mainHandler.postDelayed({
                if (!isFinishing && !isDestroyed) recreate()
            }, 2500L)
            return
        }

        val childIndex = parentGroup.indexOfChild(crashedWebView).coerceAtLeast(0)
        val savedLayoutParams = crashedWebView.layoutParams
        val restoreUrl = lastKnownGoodUrl.ifEmpty { activeConfig.targetUrl }

        try {
            parentGroup.removeView(crashedWebView)
            crashedWebView.removeJavascriptInterface(BRIDGE_NAME)
            crashedWebView.destroy()
        } catch (_: Throwable) {
        }
        webView = null

        val freshWebView = try {
            WebView(this).apply {
                layoutParams = savedLayoutParams
                isFocusable = true
                isFocusableInTouchMode = true
            }
        } catch (t: Throwable) {
            isWebViewEngineMissing = true
            hasMainFrameLoadError = true
            webViewMissingErrorDetail = "${t.javaClass.simpleName}: ${t.message.orEmpty().take(120)}"
            renderOfflineRecorderOverlay()
            return
        }
        parentGroup.addView(freshWebView, childIndex)
        webView = freshWebView
        configureWebViewInstance(freshWebView)
        if (hasRawInternetCapability()) {
            freshWebView.loadUrl(restoreUrl)
        } else {
            hasMainFrameLoadError = true
            renderOfflineRecorderOverlay()
        }
        freshWebView.requestFocus()

        mainHandler.removeCallbacks(hideBannerRunnable)
        tvStatusBanner.text = "Đã tự động khôi phục bộ nhớ màn hình Đón Trả"
        tvStatusBanner.setBackgroundColor(0xFF1E40AF.toInt())
        tvStatusBanner.visibility = View.VISIBLE
        mainHandler.postDelayed(hideBannerRunnable, 3500L)
    }

    private fun scheduleNextNightly3AmMaintenance() {
        mainHandler.removeCallbacks(nightlyMaintenanceRunnable)
        val delayMs = KioskReliabilityPolicy.computeDelayUntilNextNightlyRefreshMs(System.currentTimeMillis())
        mainHandler.postDelayed(nightlyMaintenanceRunnable, delayMs)
    }

    private fun performNightly3AmMaintenance() {
        if (!isInternetOnline || isSyncingOfflineCard || cardDispatchQueue.isNotEmpty() || offlineCardQueue.size() > 0) {
            return
        }
        val updStatus = AppStateHub.getUpdateSnapshot().status
        KioskReliabilityPolicy.cleanupStaleCachedApks(
            cacheDirs = listOfNotNull(cacheDir, externalCacheDir),
            preserveReadyApk = updStatus == com.example.cardreader.lan.UpdateStatus.READY_TO_INSTALL ||
                updStatus == com.example.cardreader.lan.UpdateStatus.NEEDS_PERMISSION
        )
        val isSunday = Calendar.getInstance().get(Calendar.DAY_OF_WEEK) == Calendar.SUNDAY
        val isLowDisk = KioskReliabilityPolicy.isInternalStorageLow(filesDir)
        val clearDiskHttpCache = isSunday || isLowDisk

        AppStateHub.log(
            "INFO",
            "Bảo trì định kỳ 03:00 sáng: Giải phóng RAM${if (clearDiskHttpCache) " + bộ nhớ đĩa tạm" else ""} và làm mới phiên Đón Trả."
        )
        try {
            // clearCache vẫn giữ nguyên hoàn toàn localStorage (accessToken đăng nhập của trường)!
            webView?.clearCache(clearDiskHttpCache)
            webView?.reload()
        } catch (_: Throwable) {
        }
    }

    private fun registerHardwareEnvironmentMonitor() {
        if (isHardwareReceiverRegistered) return
        val filter = IntentFilter().apply {
            addAction(Intent.ACTION_SCREEN_ON)
            addAction(Intent.ACTION_USER_PRESENT)
            addAction(Intent.ACTION_TIME_CHANGED)
            addAction(Intent.ACTION_TIMEZONE_CHANGED)
            addAction(UsbManager.ACTION_USB_DEVICE_ATTACHED)
            addAction(UsbManager.ACTION_USB_DEVICE_DETACHED)
        }
        try {
            ContextCompat.registerReceiver(
                this,
                hardwareEnvironmentReceiver,
                filter,
                ContextCompat.RECEIVER_NOT_EXPORTED
            )
            isHardwareReceiverRegistered = true
        } catch (_: Exception) {
        }
    }

    private val webAccessibilityWatchRunnable = object : Runnable {
        override fun run() {
            if (isFinishing || isDestroyed) return
            if (syncWebMandatoryAccessibilityGate()) {
                mainHandler.postDelayed(this, 1000L)
            }
        }
    }

    private fun applyRoundedOverlayPill(view: TextView, bgColor: Int, textColor: Int, borderColor: Int) {
        val density = resources.displayMetrics.density
        view.background = android.graphics.drawable.GradientDrawable().apply {
            shape = android.graphics.drawable.GradientDrawable.RECTANGLE
            cornerRadius = 999f * density
            setColor(bgColor)
            setStroke((1f * density).toInt().coerceAtLeast(1), borderColor)
        }
        view.setTextColor(textColor)
    }

    private fun updateSystemInstallStatusPill() {
        // Không hiển thị dải cảnh báo quyền đè lên giao diện Quẹt thẻ của trường học
        tvSystemInstallStatusPill.visibility = View.GONE
    }

    private fun syncWebMandatoryAccessibilityGate(): Boolean {
        val snap = com.example.cardreader.lan.StartupMandatoryPermissions.evaluate(this)
        updateSystemInstallStatusPill()
        val mustBlock = !snap.allMandatoryGranted
        if (mustBlock) {
            val done = snap.grantedMandatoryCount
            val total = snap.totalMandatoryCount.coerceAtLeast(1)
            tvWebGateStatusPill.text = "CẦN BẬT ĐỦ QUYỀN HỆ THỐNG ($done/$total)"
            applyRoundedOverlayPill(tvWebGateStatusPill, 0xFFFEE2E2.toInt(), 0xFFB91C1C.toInt(), 0xFFFCA5A5.toInt())
            tvWebGateTitle.text = when {
                !snap.isAccessibilityGranted -> "Cần bật lại Trợ năng TV Box"
                !snap.isSystemHomeOsGranted -> "Cần đặt lại Hệ điều hành TV (Vào thẳng App)"
                else -> "Cần bật đủ quyền hệ thống ($done/$total)"
            }
            val next = snap.nextPending
            if (next != null) {
                tvWebGateGuide.text = next.guideText + "\n\n" + snap.buildChecklistText()
                btnWebGateEnableAccessibility.text = "Bấm OK (${done + 1}/$total): ${next.actionButtonText}"
            }
            if (layoutWebMandatoryAccessibilityGate.visibility != View.VISIBLE) {
                layoutWebMandatoryAccessibilityGate.visibility = View.VISIBLE
                btnWebGateEnableAccessibility.post {
                    if (!isFinishing && !isDestroyed && layoutWebMandatoryAccessibilityGate.visibility == View.VISIBLE) {
                        btnWebGateEnableAccessibility.requestFocus()
                    }
                }
            }
            mainHandler.removeCallbacks(webAccessibilityWatchRunnable)
            mainHandler.postDelayed(webAccessibilityWatchRunnable, 850L)
            return true
        } else {
            mainHandler.removeCallbacks(webAccessibilityWatchRunnable)
            if (layoutWebMandatoryAccessibilityGate.visibility == View.VISIBLE) {
                layoutWebMandatoryAccessibilityGate.visibility = View.GONE
                webView?.requestFocus()
            }
            return false
        }
    }

    override fun onWindowFocusChanged(hasFocus: Boolean) {
        super.onWindowFocusChanged(hasFocus)
        if (hasFocus) {
            if (!syncWebMandatoryAccessibilityGate()) {
                // Đảm bảo mỗi khi Tivi bật lại hoặc hệ thống hiện thông báo xong, focus luôn quay về WebView để nhận thẻ USB
                scheduleScannerFocusRestore(60L)
            }
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        syncOfflinePendingCountToHub()
        renderOfflineRecorderOverlay()
        if (intent.getBooleanExtra("kiosk_watchdog_restore", false)) {
            activeConfig = resolveEffectiveConfig(intent)
            if (webView == null) {
                tryCreateAndAttachWebView()
            }
            if (hasRawInternetCapability() && (hasMainFrameLoadError || !isTargetDomain(webView?.url.orEmpty()))) {
                webView?.loadUrl(lastKnownGoodUrl.ifEmpty { activeConfig.targetUrl })
            }
            webView?.requestFocus()
            return
        }
        applyNewConfigAndRelogin(resolveEffectiveConfig(intent))
    }

    override fun onResume() {
        super.onResume()
        AppStateHub.setActiveActivity(this, ScreenType.WEBVIEW)
        AppStateHub.addStateListener(webHubStateListener)
        com.example.cardreader.lan.SystemRebootAndBootBridge.cancelBootFullScreenWakeupNotification(this)
        LanControlService.getUpdater(this).resumePendingInstallIfPermitted()
        com.example.cardreader.lan.SystemRebootAndBootBridge.autoUnlockOnInstallOrForegroundAsync(
            context = applicationContext,
            isFirstInstallUnconfigured = false,
        )
        if (webView == null) {
            val nowAttached = tryCreateAndAttachWebView()
            if (nowAttached && hasRawInternetCapability()) {
                webView?.loadUrl(lastKnownGoodUrl.ifEmpty { activeConfig.targetUrl })
            }
        }
        syncOfflinePendingCountToHub()
        updateSystemInstallStatusPill()
        renderOfflineRecorderOverlay()
        webView?.onResume()
        if (!syncWebMandatoryAccessibilityGate()) {
            val wv = webView
            if (wv != null) {
                wv.requestFocus()
            } else if (btnOfflineOpenConfigScreen.visibility == View.VISIBLE) {
                btnOfflineOpenConfigScreen.requestFocus()
            }
        }
    }

    override fun onPause() {
        super.onPause()
        AppStateHub.removeStateListener(webHubStateListener)
        AppStateHub.clearActiveActivityIfMatches(this)
    }

    private fun resolveEffectiveConfig(incomingIntent: Intent?): AppConfig {
        val stored = configStore.load()
        val intentUser = incomingIntent?.getStringExtra("username")?.trim().orEmpty()
        val intentPass = incomingIntent?.getStringExtra("password")?.trim().orEmpty()
        return if (intentUser.isNotEmpty() && intentPass.isNotEmpty()) {
            stored.copy(username = intentUser, password = intentPass)
        } else {
            stored
        }
    }

    private fun showBriefLanHint() {
        val ip = AppStateHub.getNetworkSnapshot().lanIps.firstOrNull()
        val suffix = if (!ip.isNullOrEmpty()) " • IP: $ip:${AppStateHub.httpPort}" else ""
        val devLabel = activeConfig.deviceName.ifEmpty { "TV Box" }
        val accText = if (AppStateHub.refreshAccessibilityState(this)) "Trợ năng: ĐÃ CÀI" else "Trợ năng: CHƯA CÀI"
        val homeText = if (AppStateHub.isDefaultHomeLauncher) "Hệ điều hành TV: ĐÃ CÀI" else "Hệ điều hành TV: CHƯA CÀI"
        updateSystemInstallStatusPill()
        tvLanOverlayHint.visibility = View.VISIBLE
        tvLanOverlayHint.text = "$devLabel | $accText | $homeText | Hub: http://${AppStateHub.mdnsHostname}:${AppStateHub.httpPort}$suffix"
        mainHandler.removeCallbacks(fadeLanHintRunnable)
        mainHandler.postDelayed(fadeLanHintRunnable, 8000L)
    }

    @Deprecated("Deprecated in Java")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        @Suppress("DEPRECATION")
        super.onActivityResult(requestCode, resultCode, data)
        if (requestCode == com.example.cardreader.lan.SystemRebootAndBootBridge.REQ_CODE_ROLE_HOME) {
            val elapsedMs = SystemClock.elapsedRealtime() - webRoleHomeRequestStartedElapsedMs
            val nowDefaultHome = com.example.cardreader.lan.SystemRebootAndBootBridge.isDefaultHomeApp(this)
            com.example.cardreader.lan.StartupMandatoryPermissions.evaluate(this)
            if (!nowDefaultHome &&
                resultCode != RESULT_OK &&
                elapsedMs in 0L..com.example.cardreader.lan.SystemRebootAndBootBridge.ROLE_HOME_AUTO_CANCEL_THRESHOLD_MS
            ) {
                val fb = com.example.cardreader.lan.SystemRebootAndBootBridge.openOverlayPermissionFallback(this)
                tvWebGateGuide.text = fb.message
            }
            if (!syncWebMandatoryAccessibilityGate()) {
                scheduleScannerFocusRestore(60L)
            }
        }
    }

    private fun isTargetDomain(url: String): Boolean {
        if (url.isBlank() || url == "about:blank") return false
        val targetHost = try {
            Uri.parse(activeConfig.targetUrl).host?.lowercase(Locale.ROOT)?.removePrefix("www.").orEmpty()
        } catch (_: Exception) {
            ""
        }
        val currentHost = try {
            Uri.parse(url).host?.lowercase(Locale.ROOT)?.removePrefix("www.").orEmpty()
        } catch (_: Exception) {
            ""
        }
        if (targetHost.isNotEmpty()) {
            return currentHost == targetHost || currentHost.endsWith(".$targetHost")
        }
        return currentHost.contains("dontrahs.com") ||
            currentHost.contains("diemdanhhs.com") ||
            currentHost.contains("paluzz.com")
    }

    private fun hasRawInternetCapability(): Boolean {
        val cm = getSystemService(CONNECTIVITY_SERVICE) as? ConnectivityManager ?: return false
        val network = cm.activeNetwork ?: return false
        val caps = cm.getNetworkCapabilities(network) ?: return false
        return caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
    }

    private fun maskCardId(cardId: String): String {
        return if (cardId.length > 4) "***${cardId.takeLast(4)}" else cardId
    }

    private fun formatEpochTime(epochMs: Long): String {
        if (epochMs <= 0L) return "--:--:--"
        return synchronized(timeFormatter) { timeFormatter.format(Date(epochMs)) }
    }

    private fun dpToPx(dp: Int): Int {
        return (dp * resources.displayMetrics.density).toInt()
    }

    private fun syncOfflinePendingCountToHub() {
        val count = offlineCardQueue.size()
        AppStateHub.updateWebView { it.copy(offlinePendingCards = count) }
    }

    /**
     * Hiển thị trực quan Bảng Ghi Nhận Ngoại Tuyến trên TV khi mất mạng hoặc đang đồng bộ bù:
     * - Nếu trang Web chưa thể tải (mở máy lúc mất mạng), che kín trang lỗi trắng bằng giao diện tối toàn màn hình.
     * - Nếu trang Web đã tải sẵn từ trước, hiển thị thẻ nổi gọn gàng ở góc trên bên phải để vừa thấy trang Đón Trả
     *   vừa thấy xác nhận từng lượt thẻ được ghi nhận.
     */
    private fun renderOfflineRecorderOverlay(syncProgressNote: String = "") {
        val pendingCount = offlineCardQueue.size()
        val missingEngine = isWebViewEngineMissing || webView == null
        val showFullBackdrop = missingEngine || (hasMainFrameLoadError && (!isInternetOnline || pendingCount > 0 || !isWebPageReadyForScan))
        val showCard = missingEngine || !isInternetOnline || pendingCount > 0 || showFullBackdrop

        viewOfflineFullBackdrop.visibility = if (showFullBackdrop) View.VISIBLE else View.GONE
        btnOfflineOpenConfigScreen.visibility = if (missingEngine) View.VISIBLE else View.GONE
        if (!showCard) {
            cardOfflineRecorder.visibility = View.GONE
            return
        }

        val screenWidth = resources.displayMetrics.widthPixels.coerceAtLeast(dpToPx(320))
        val targetWidth = minOf((screenWidth * 0.92f).toInt(), dpToPx(if (showFullBackdrop) 640 else 500))
        val lp = (cardOfflineRecorder.layoutParams as? FrameLayout.LayoutParams)
            ?: FrameLayout.LayoutParams(targetWidth, ViewGroup.LayoutParams.WRAP_CONTENT)
        lp.width = targetWidth
        if (showFullBackdrop) {
            lp.gravity = Gravity.CENTER
            lp.topMargin = dpToPx(16)
            lp.marginEnd = dpToPx(16)
            lp.marginStart = dpToPx(16)
        } else {
            lp.gravity = Gravity.TOP or Gravity.END
            lp.topMargin = dpToPx(52)
            lp.marginEnd = dpToPx(16)
            lp.marginStart = dpToPx(16)
        }
        cardOfflineRecorder.layoutParams = lp
        cardOfflineRecorder.visibility = View.VISIBLE

        if (missingEngine) {
            val usbCount = maxOf(
                cachedInputDevices.values.count { it.isLikelyUsbKeyboardScanner },
                rfidScannerBuffer.getDetectedScannerCount()
            )
            val readerInfo = if (usbCount > 0) "Đang sẵn sàng $usbCount máy quét thẻ USB." else "Sẵn sàng nhận quẹt thẻ USB."
            tvOfflineModeTitle.text = "CHẾ ĐỘ GHI NHẬN THẺ DỰ PHÒNG (ĐANG CHỜ NHÂN WEBVIEW HỆ THỐNG)"
            tvOfflineModeTitle.setTextColor(0xFFB45309.toInt())
            tvOfflineModeSubtitle.text = "$readerInfo ROM TV Box đang cập nhật hoặc thiếu gói Android System WebView — ứng dụng vẫn lưu an toàn mọi lượt thẻ và tự kết nối lại ngay khi WebView sẵn sàng."
        } else if (isInternetOnline && pendingCount > 0) {
            tvOfflineModeTitle.text = "ĐÃ CÓ INTERNET — ĐANG CẬP NHẬT THẺ LÊN HỆ THỐNG"
            tvOfflineModeTitle.setTextColor(0xFF15803D.toInt())
            tvOfflineModeSubtitle.text = syncProgressNote.ifBlank {
                "Đang lần lượt đồng bộ bù các lượt thẻ đã ghi nhận lúc mất mạng lên hệ thống Đón Trả..."
            }
        } else {
            val usbCount = maxOf(
                cachedInputDevices.values.count { it.isLikelyUsbKeyboardScanner },
                rfidScannerBuffer.getDetectedScannerCount()
            )
            val readerInfo = if (usbCount > 0) "Đang sẵn sàng $usbCount máy quét thẻ USB." else "Sẵn sàng nhận quẹt thẻ USB."
            tvOfflineModeTitle.text = "CHẾ ĐỘ QUẸT THẺ NGOẠI TUYẾN (MẤT MẠNG)"
            tvOfflineModeTitle.setTextColor(0xFFB45309.toInt())
            tvOfflineModeSubtitle.text = "$readerInfo Mọi lượt quẹt vẫn được ghi nhận bình thường và tự cập nhật lên Web ngay khi có mạng."
        }

        val recent = offlineCardQueue.recentCards(limit = 5)
        if (lastOfflineRecordedSummary.isNotBlank()) {
            tvOfflineLatestScan.text = lastOfflineRecordedSummary
            tvOfflineLatestScan.setTextColor(0xFF15803D.toInt())
        } else if (recent.isNotEmpty()) {
            val latest = recent.first()
            tvOfflineLatestScan.text = "Gần nhất: Thẻ ${maskCardId(latest.cardId)} · Lúc ${formatEpochTime(latest.capturedAtEpochMs)} (${latest.scannerLabel})"
            tvOfflineLatestScan.setTextColor(0xFF15803D.toInt())
        } else {
            tvOfflineLatestScan.text = "Quẹt thẻ bình thường tại đầu đọc — Hệ thống sẽ ghi nhận ngay lập tức."
            tvOfflineLatestScan.setTextColor(0xFF1D4ED8.toInt())
        }

        tvOfflineQueueSummary.text = if (pendingCount > 0) {
            "Đang ghi nhận chờ cập nhật lên Web: $pendingCount lượt thẻ"
        } else {
            "Chưa có lượt thẻ nào đang chờ đồng bộ"
        }

        if (recent.isNotEmpty()) {
            tvOfflineRecentList.visibility = View.VISIBLE
            tvOfflineRecentList.text = recent.joinToString("\n") { item ->
                "• ${formatEpochTime(item.capturedAtEpochMs)} — Thẻ ${maskCardId(item.cardId)} (${item.scannerLabel})"
            }
        } else {
            tvOfflineRecentList.visibility = View.GONE
        }
    }

    private fun storeCardToOfflineBuffer(scan: DemuxedCardScan) {
        AppStateHub.recordCardActivity()
        val nowEpoch = System.currentTimeMillis()
        val beforeCount = offlineCardQueue.size(nowEpoch)
        val pendingCount = offlineCardQueue.enqueue(
            PendingOfflineCard(
                cardId = scan.cardId,
                scannerSlot = scan.scannerSlot,
                scannerLabel = scan.scannerLabel,
                deviceId = scan.deviceId,
                capturedAtEpochMs = nowEpoch
            ),
            nowEpochMs = nowEpoch
        )
        syncOfflinePendingCountToHub()
        val masked = maskCardId(scan.cardId)
        val timeStr = formatEpochTime(nowEpoch)
        val wasAdded = pendingCount > beforeCount

        lastOfflineRecordedSummary = if (wasAdded) {
            "ĐÃ GHI NHẬN THẺ: $masked\nLúc $timeStr • ${scan.scannerLabel}"
        } else {
            "THẺ $masked ĐÃ ĐƯỢC GHI NHẬN TRƯỚC ĐÓ ($timeStr)"
        }
        renderOfflineRecorderOverlay()

        if (wasAdded) {
            rfidScannerBuffer.recordScan(
                cardId = scan.cardId,
                source = "${scan.scannerLabel} [Offline]",
                httpStatus = 202,
                ok = true,
                message = "Đã ghi nhận ngoại tuyến lúc $timeStr (chờ mạng để cập nhật)",
                route = "offline-queue",
                deviceId = scan.deviceId,
                scannerSlot = scan.scannerSlot
            )
        }

        mainHandler.removeCallbacks(hideBannerRunnable)
        tvStatusBanner.text = "Đã ghi nhận ngoại tuyến thẻ $masked ($timeStr) — Tổng chờ cập nhật: $pendingCount thẻ"
        tvStatusBanner.setBackgroundColor(0xFFB45309.toInt())
        tvStatusBanner.visibility = View.VISIBLE

        AppStateHub.log(
            "WARN",
            "${scan.scannerLabel}: Ghi nhận thẻ $masked lúc mất mạng ($timeStr) — tổng chờ đồng bộ: $pendingCount thẻ."
        )
    }

    private fun scheduleOfflineSync(delayMs: Long = 300L) {
        mainHandler.removeCallbacks(syncNextOfflineCardRunnable)
        mainHandler.postDelayed(syncNextOfflineCardRunnable, delayMs)
    }

    /**
     * Đồng bộ tuần tự từng thẻ từ kho Offline lên `https://api.dontrahs.com/api/check-in-out/<cardId>`:
     * Chỉ khi nhận được phản hồi xác nhận (`SYNCED`) từ Server mới xóa thẻ đó khỏi bộ nhớ máy.
     */
    private fun syncNextOfflineCardStep() {
        if (isFinishing || isDestroyed) return
        if (isSyncingOfflineCard || isAutoLoginRunning) return
        if (!hasRawInternetCapability()) {
            isInternetOnline = false
            renderOfflineRecorderOverlay()
            return
        }

        val nextCard = offlineCardQueue.peekFirstValidCard()
        syncOfflinePendingCountToHub()
        if (nextCard == null) {
            renderOfflineRecorderOverlay()
            return
        }

        val wv = webView
        if (wv == null) {
            if (tryCreateAndAttachWebView()) {
                webView?.loadUrl(lastKnownGoodUrl.ifEmpty { activeConfig.targetUrl })
            }
            renderOfflineRecorderOverlay()
            return
        }

        if (hasMainFrameLoadError || !isWebPageReadyForScan || !isTargetDomain(wv.url.orEmpty())) {
            val nowElapsed = SystemClock.elapsedRealtime()
            if (nowElapsed - lastReloadAttemptElapsedMs >= 8_000L) {
                lastReloadAttemptElapsedMs = nowElapsed
                wv.loadUrl(lastKnownGoodUrl.ifEmpty { activeConfig.targetUrl })
            }
            return
        }

        val pendingCount = offlineCardQueue.size()
        isSyncingOfflineCard = true
        mainHandler.removeCallbacks(offlineSyncTimeoutRunnable)
        mainHandler.postDelayed(offlineSyncTimeoutRunnable, 10_000L)

        renderOfflineRecorderOverlay(
            syncProgressNote = "Đang cập nhật thẻ ${maskCardId(nextCard.cardId)} (quẹt lúc ${formatEpochTime(nextCard.capturedAtEpochMs)}) — còn $pendingCount lượt..."
        )
        wv.evaluateJavascript(
            WebAutomationScripts.buildSyncSingleOfflineCardScript(
                queueId = nextCard.queueId,
                cardId = nextCard.cardId,
                targetOrActiveUrl = wv.url?.takeIf { it.isNotBlank() } ?: activeConfig.targetUrl
            ),
            null
        )
    }

    private fun handleOfflineSyncCallback(
        queueId: Long,
        cardId: String,
        outcome: String,
        httpStatus: Int,
        serverMessage: String
    ) {
        mainHandler.removeCallbacks(offlineSyncTimeoutRunnable)
        isSyncingOfflineCard = false
        if (isFinishing || isDestroyed) return

        when (outcome) {
            "SYNCED" -> {
                AppStateHub.recordCardActivity()
                isInternetOnline = true
                totalSyncedInCurrentBatch += 1
                val remaining = offlineCardQueue.ackCardSynced(queueId, cardId)
                syncOfflinePendingCountToHub()

                val masked = maskCardId(cardId)
                val cleanMsg = serverMessage.trim().ifBlank { "HTTP $httpStatus" }
                rfidScannerBuffer.recordScan(
                    cardId = cardId,
                    source = "Đồng bộ bù Offline",
                    httpStatus = httpStatus,
                    ok = httpStatus in 200..299,
                    message = "Đã cập nhật lên Web ($cleanMsg)",
                    route = webView?.url.orEmpty()
                )

                if (remaining > 0) {
                    mainHandler.removeCallbacks(hideBannerRunnable)
                    tvStatusBanner.text = "Đang cập nhật thẻ lưu tạm lên Web: vừa gửi $masked ($cleanMsg) — còn $remaining thẻ..."
                    tvStatusBanner.setBackgroundColor(0xFF065F46.toInt())
                    tvStatusBanner.visibility = View.VISIBLE
                    renderOfflineRecorderOverlay()
                    scheduleOfflineSync(OFFLINE_SYNC_STEP_GAP_MS)
                } else {
                    val syncedTotal = totalSyncedInCurrentBatch.coerceAtLeast(1)
                    totalSyncedInCurrentBatch = 0
                    lastOfflineRecordedSummary = ""
                    renderOfflineRecorderOverlay()

                    // Kích hoạt sự kiện focus trên cửa sổ để React Query trên dontrahs.com làm mới danh sách ngay
                    webView?.evaluateJavascript("window.dispatchEvent(new Event('focus'));", null)

                    mainHandler.removeCallbacks(hideBannerRunnable)
                    tvStatusBanner.text = "Đã cập nhật hoàn tất $syncedTotal lượt thẻ quẹt lúc mất mạng lên hệ thống!"
                    tvStatusBanner.setBackgroundColor(0xFF065F46.toInt())
                    tvStatusBanner.visibility = View.VISIBLE
                    mainHandler.postDelayed(hideBannerRunnable, 5000L)

                    AppStateHub.log(
                        "SUCCESS",
                        "Đồng bộ bù hoàn tất: Đã cập nhật toàn bộ $syncedTotal lượt thẻ Offline lên dontrahs.com."
                    )
                }
            }

            "NEED_LOGIN" -> {
                val nowElapsed = SystemClock.elapsedRealtime()
                if (activeConfig.hasCredentials &&
                    !isAutoLoginRunning &&
                    (nowElapsed - lastSyncLoginTriggerElapsedMs) >= 15_000L
                ) {
                    lastSyncLoginTriggerElapsedMs = nowElapsed
                    AppStateHub.log("INFO", "Phiên Web cần đăng nhập trước khi đồng bộ thẻ Offline — đang tự động đăng nhập...")
                    runAutomationScript()
                }
                renderOfflineRecorderOverlay("Đang xác thực phiên đăng nhập để cập nhật ${offlineCardQueue.size()} thẻ đã lưu...")
            }

            else -> {
                // NETWORK_ERROR hoặc RETRY_LATER (5xx): giữ nguyên toàn bộ thẻ còn lại trong bộ nhớ máy!
                if (outcome == "NETWORK_ERROR") {
                    isInternetOnline = false
                }
                renderOfflineRecorderOverlay()
                AppStateHub.log(
                    "WARN",
                    "Tạm hoãn đồng bộ thẻ Offline ($outcome / HTTP $httpStatus) — bảo toàn ${offlineCardQueue.size()} thẻ chờ mạng ổn định."
                )
            }
        }
    }

    private fun setupNetworkMonitoring() {
        connectivityManager = getSystemService(CONNECTIVITY_SERVICE) as ConnectivityManager
        networkCallback = object : ConnectivityManager.NetworkCallback() {
            override fun onAvailable(network: Network) {
                super.onAvailable(network)
                runOnUiThread {
                    if (isFinishing || isDestroyed) return@runOnUiThread
                    handleNetworkRecoveredSignal()
                }
            }

            override fun onCapabilitiesChanged(network: Network, networkCapabilities: NetworkCapabilities) {
                super.onCapabilitiesChanged(network, networkCapabilities)
                val validated = networkCapabilities.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET) &&
                    networkCapabilities.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED)
                if (validated) {
                    runOnUiThread {
                        if (isFinishing || isDestroyed) return@runOnUiThread
                        if (!isInternetOnline || hasMainFrameLoadError || offlineCardQueue.size() > 0) {
                            handleNetworkRecoveredSignal()
                        }
                    }
                }
            }

            override fun onLost(network: Network) {
                super.onLost(network)
                runOnUiThread {
                    if (isFinishing || isDestroyed) return@runOnUiThread
                    if (hasRawInternetCapability()) return@runOnUiThread

                    isInternetOnline = false
                    isSyncingOfflineCard = false
                    val pending = offlineCardQueue.size()
                    renderOfflineRecorderOverlay()

                    mainHandler.removeCallbacks(hideBannerRunnable)
                    tvStatusBanner.text = if (pending > 0) {
                        "Mất kết nối mạng — Vẫn nhận quẹt thẻ bình thường (đang lưu $pending thẻ chờ cập nhật)"
                    } else {
                        "Mất kết nối mạng — Vẫn quẹt thẻ & ghi nhận bình thường, tự cập nhật khi có mạng"
                    }
                    tvStatusBanner.setBackgroundColor(0xFFB45309.toInt())
                    tvStatusBanner.visibility = View.VISIBLE

                    AppStateHub.log(
                        "WARN",
                        "Mất Internet: Chuyển sang chế độ Ghi Nhận Quẹt Thẻ Ngoại Tuyến (không làm gián đoạn cổng trường)."
                    )
                }
            }
        }

        val request = NetworkRequest.Builder()
            .addCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
            .build()
        try {
            connectivityManager?.registerNetworkCallback(request, networkCallback!!)
        } catch (_: Exception) {
        }
    }

    private fun handleNetworkRecoveredSignal() {
        val wasOffline = !isInternetOnline || hasMainFrameLoadError
        isInternetOnline = true
        val pending = offlineCardQueue.size()
        if (webView == null) {
            tryCreateAndAttachWebView()
        }
        val wv = webView
        if (wv == null) {
            renderOfflineRecorderOverlay()
            return
        }

        if (hasMainFrameLoadError || !isTargetDomain(wv.url.orEmpty())) {
            lastReloadAttemptElapsedMs = SystemClock.elapsedRealtime()
            wv.loadUrl(lastKnownGoodUrl.ifEmpty { activeConfig.targetUrl })
            renderOfflineRecorderOverlay("Đã có mạng trở lại — đang mở trang Đón Trả để cập nhật $pending thẻ...")
        } else if (pending > 0) {
            renderOfflineRecorderOverlay()
            scheduleOfflineSync(600L)
        } else if (wasOffline) {
            renderOfflineRecorderOverlay()
            mainHandler.removeCallbacks(hideBannerRunnable)
            tvStatusBanner.text = "Kết nối Internet đã ổn định trở lại"
            tvStatusBanner.setBackgroundColor(0xFF065F46.toInt())
            tvStatusBanner.visibility = View.VISIBLE
            mainHandler.postDelayed(hideBannerRunnable, 3000L)
        }
    }

    private fun runAutomationScript() {
        if (isFinishing || isDestroyed || hasMainFrameLoadError) return
        val wv = webView ?: return
        val script = WebAutomationScripts.buildAutoLoginScript(
            username = activeConfig.username,
            password = activeConfig.password,
            autoRouteAfterLogin = activeConfig.autoRouteAfterLogin
        )
        wv.evaluateJavascript(script, null)
    }

    inner class WebAutomationBridge {
        @JavascriptInterface
        fun onAutomationStarted(targetUser: String) {
            isAutoLoginRunning = true
            mainHandler.post {
                AppStateHub.updateWebView {
                    it.copy(loginState = WebLoginState.LOGGING_IN)
                }
            }
        }

        @JavascriptInterface
        fun onLoginSubmitted(loggedUser: String, currentUrl: String) {
            isAutoLoginRunning = false
            isEditableInputFocusedInWeb = false
            mainHandler.post {
                AppStateHub.updateWebView {
                    it.copy(
                        currentUrl = currentUrl.ifBlank { it.currentUrl },
                        loginState = WebLoginState.LOGGED_IN,
                        loggedInUser = loggedUser,
                        lastError = ""
                    )
                }
                AppStateHub.log("SUCCESS", "Hoàn tất tự động đăng nhập tài khoản '$loggedUser'.")
                webView?.requestFocus()
                if (isInternetOnline && offlineCardQueue.size() > 0) {
                    scheduleOfflineSync(1500L)
                }
            }
        }

        @JavascriptInterface
        fun onEditableFocusChanged(focused: Boolean) {
            isEditableInputFocusedInWeb = focused
        }

        @JavascriptInterface
        fun onJsDialogSuppressed(kind: String, detail: String) {
            val cleanDetail = detail.trim()
            val nowElapsed = SystemClock.elapsedRealtime()
            if (nowElapsed - lastSuppressedDialogLogElapsedMs < 2_500L) return
            lastSuppressedDialogLogElapsedMs = nowElapsed
            mainHandler.post {
                val desc = if (cleanDetail.isNotEmpty()) " (\"$cleanDetail\")" else ""
                AppStateHub.log(
                    "INFO",
                    "Kiosk Guard: Đã chặn thao tác/hộp thoại '$kind'$desc — bảo toàn phiên đăng nhập trên TV Box."
                )
            }
        }

        /**
         * Được gọi ngay lập tức từ `window.fetch` của WebView nếu mạng cáp quang vừa đứt ngầm
         * làm lượt quẹt trực tuyến không gửi được tới `api.dontrahs.com` -> bắt giữ ngay mã thẻ vào kho Offline!
         */
        @JavascriptInterface
        fun onOnlineScanNetworkFailed(failedCardId: String) {
            val clean = RfidScannerBuffer.normalizeCardId(failedCardId)
            if (clean.length < 4) return
            mainHandler.post {
                if (isFinishing || isDestroyed) return@post
                isInternetOnline = false
                storeCardToOfflineBuffer(
                    DemuxedCardScan(
                        cardId = clean,
                        deviceId = 0,
                        scannerSlot = 1,
                        scannerLabel = "Tự bắt khi rớt mạng",
                        completedAtMs = SystemClock.uptimeMillis()
                    )
                )
            }
        }

        @JavascriptInterface
        fun onOfflineSyncResult(
            queueIdStr: String,
            cardId: String,
            outcome: String,
            httpStatus: Int,
            serverMessage: String
        ) {
            val qId = queueIdStr.toLongOrNull() ?: 0L
            mainHandler.post {
                handleOfflineSyncCallback(
                    queueId = qId,
                    cardId = cardId,
                    outcome = outcome,
                    httpStatus = httpStatus,
                    serverMessage = serverMessage
                )
            }
        }
    }

    // =========================================================================
    // Hỗ trợ điều khiển từ xa qua mạng LAN (http://dontra.local:8686)
    // =========================================================================

    fun applyNewConfigAndRelogin(newConfig: AppConfig) {
        isManualLogoutActive = false
        val targetChanged = newConfig.targetUrl != activeConfig.targetUrl
        val accountChanged = activeConfig.username.isNotBlank() &&
            newConfig.username.isNotBlank() &&
            !newConfig.username.trim().equals(activeConfig.username.trim(), ignoreCase = true)
        activeConfig = newConfig
        if (targetChanged) {
            lastKnownGoodUrl = activeConfig.targetUrl
        }
        showBriefLanHint()
        if (!hasRawInternetCapability()) {
            isInternetOnline = false
            hasMainFrameLoadError = true
            renderOfflineRecorderOverlay()
            return
        }
        if (webView == null) {
            tryCreateAndAttachWebView()
        }
        val wv = webView
        if (wv == null) {
            renderOfflineRecorderOverlay()
            return
        }
        if (targetChanged || hasMainFrameLoadError || !isTargetDomain(wv.url.orEmpty())) {
            wv.loadUrl(activeConfig.targetUrl)
        } else if (accountChanged) {
            // Đổi sang tài khoản khác: xóa localStorage êm ái không bấm nút Đăng xuất, trang tự về '/' rồi auto-login tài khoản mới
            wv.evaluateJavascript(WebAutomationScripts.buildLogoutScript(), null)
        } else {
            runAutomationScript()
        }
    }

    /**
     * Chuyển nhanh sang giao diện Web được chọn từ cổng điều khiển LAN đa thiết bị.
     */
    fun openSelectedWebInterface(destinationUrl: String, updatedConfig: AppConfig) {
        activeConfig = updatedConfig
        lastKnownGoodUrl = destinationUrl
        showBriefLanHint()
        if (webView == null) {
            tryCreateAndAttachWebView()
        }
        val wv = webView
        AppStateHub.updateWebView {
            it.copy(currentUrl = destinationUrl, isLoading = hasRawInternetCapability() && wv != null)
        }
        if (hasRawInternetCapability() && wv != null) {
            wv.loadUrl(destinationUrl)
        } else {
            hasMainFrameLoadError = true
            renderOfflineRecorderOverlay()
        }
        AppStateHub.log("INFO", "LAN: Chuyển giao diện Web trên TV sang $destinationUrl")
    }

    fun executeLanWebAction(action: String, payload: JSONObject): CommandResult {
        if (webView == null && action != "sync_offline_now") {
            tryCreateAndAttachWebView()
        }
        val wv = webView
        if (wv == null && action != "sync_offline_now" && action != "clear_ram_soft") {
            return CommandResult(
                ok = false,
                message = "ROM TV Box đang chờ nhân Android System WebView — hiện chỉ hoạt động ở chế độ Ghi Nhận Thẻ Ngoại Tuyến."
            )
        }
        return when (action) {
            "relogin" -> {
                isManualLogoutActive = false
                activeConfig = configStore.load()
                runAutomationScript()
                AppStateHub.log("INFO", "LAN: Chạy lại tự động đăng nhập.")
                CommandResult(ok = true, message = "Đang chạy lại kịch bản tự động đăng nhập trên TV Box.")
            }

            "logout_web" -> {
                isManualLogoutActive = true
                mainHandler.removeCallbacks(automationRunnable)
                wv?.evaluateJavascript(WebAutomationScripts.buildLogoutScript(), null)
                AppStateHub.updateWebView {
                    it.copy(loginState = WebLoginState.LOGGED_OUT, loggedInUser = "")
                }
                AppStateHub.log("INFO", "LAN: Đăng xuất tài khoản web.")
                CommandResult(ok = true, message = "Đã đăng xuất tài khoản trên trang Đón Trả.")
            }

            "reload" -> {
                if (hasRawInternetCapability() && wv != null) {
                    if (hasMainFrameLoadError || !isTargetDomain(wv.url.orEmpty())) {
                        wv.loadUrl(lastKnownGoodUrl.ifEmpty { activeConfig.targetUrl })
                    } else {
                        wv.reload()
                    }
                }
                AppStateHub.log("INFO", "LAN: Tải lại trang hiện tại.")
                CommandResult(ok = true, message = "Đang tải lại trang trên TV Box.")
            }

            "hard_reload" -> {
                activeConfig = configStore.load()
                wv?.clearCache(true)
                if (hasRawInternetCapability()) {
                    wv?.loadUrl(activeConfig.targetUrl)
                }
                AppStateHub.log("INFO", "LAN: Xóa cache và tải lại từ đầu.")
                CommandResult(ok = true, message = "Đã xóa cache và tải lại ${activeConfig.targetUrl}.")
            }

            "navigate" -> {
                val rawUrl = payload.optString("url", "").trim()
                val rawRoute = payload.optString("route", "").trim()
                val destination = when {
                    rawUrl.startsWith("http://", ignoreCase = true) ||
                        rawUrl.startsWith("https://", ignoreCase = true) -> rawUrl
                    rawRoute.isNotEmpty() -> {
                        val base = activeConfig.targetUrl.trimEnd('/')
                        val path = if (rawRoute.startsWith("/")) rawRoute else "/$rawRoute"
                        "$base$path"
                    }
                    rawUrl.isNotEmpty() -> {
                        val base = activeConfig.targetUrl.trimEnd('/')
                        val path = if (rawUrl.startsWith("/")) rawUrl else "/$rawUrl"
                        "$base$path"
                    }
                    else -> return CommandResult(ok = false, message = "Thiếu đường dẫn cần chuyển tới.")
                }
                lastKnownGoodUrl = destination
                if (hasRawInternetCapability()) {
                    wv?.loadUrl(destination)
                }
                AppStateHub.log("INFO", "LAN: Điều hướng tới $destination")
                CommandResult(ok = true, message = "Đang mở trang $destination trên TV Box.")
            }

            "back" -> {
                if (wv != null && wv.canGoBack()) {
                    wv.goBack()
                    CommandResult(ok = true, message = "Đã quay lại trang trước.")
                } else {
                    CommandResult(ok = false, message = "Không còn trang trước trong lịch sử.")
                }
            }

            "forward" -> {
                if (wv != null && wv.canGoForward()) {
                    wv.goForward()
                    CommandResult(ok = true, message = "Đã tiến tới trang tiếp theo.")
                } else {
                    CommandResult(ok = false, message = "Không có trang tiếp theo trong lịch sử.")
                }
            }

            "scroll" -> {
                val dx = payload.optInt("dx", 0).coerceIn(-2000, 2000)
                val dy = payload.optInt("dy", 320).coerceIn(-2000, 2000)
                wv?.evaluateJavascript("window.scrollBy({ left: $dx, top: $dy, behavior: 'smooth' });", null)
                CommandResult(ok = true, message = "Đã cuộn màn hình TV Box.")
            }

            "zoom" -> {
                val zoom = payload.optInt("zoomPercent", 100).coerceIn(50, 200)
                currentZoomPercent = zoom
                wv?.settings?.textZoom = zoom
                AppStateHub.updateWebView { it.copy(zoomPercent = zoom) }
                CommandResult(ok = true, message = "Đã đặt thu phóng hiển thị $zoom%.")
            }

            "tap" -> {
                val nx = payload.optDouble("nx", 0.5).coerceIn(0.0, 1.0)
                val ny = payload.optDouble("ny", 0.5).coerceIn(0.0, 1.0)
                performTouchAndJsTap(nx, ny)
                CommandResult(ok = true, message = "Đã gửi thao tác chạm tới màn hình TV Box.")
            }

            "input_text" -> {
                val text = payload.optString("text", "")
                val submit = payload.optBoolean("submit", false)
                if (text.isEmpty()) {
                    CommandResult(ok = false, message = "Nội dung văn bản cần gửi đang trống.")
                } else {
                    wv?.evaluateJavascript(
                        WebAutomationScripts.buildFocusedInputTextScript(text, submit),
                        null
                    )
                    CommandResult(ok = true, message = "Đã gửi nội dung vào ô nhập trên TV Box.")
                }
            }

            "sync_offline_now" -> {
                val pending = offlineCardQueue.size()
                syncOfflinePendingCountToHub()
                if (pending <= 0) {
                    renderOfflineRecorderOverlay()
                    CommandResult(ok = true, message = "Kho ngoại tuyến hiện trống (0 thẻ tồn đọng).")
                } else if (!hasRawInternetCapability()) {
                    isInternetOnline = false
                    renderOfflineRecorderOverlay()
                    CommandResult(ok = false, message = "TV Box hiện chưa có kết nối Internet — đang bảo toàn an toàn $pending thẻ chờ có mạng.")
                } else {
                    handleNetworkRecoveredSignal()
                    scheduleOfflineSync(80L)
                    AppStateHub.log("INFO", "LAN/Web Tổng: Kích hoạt đồng bộ bù ngay $pending lượt thẻ ngoại tuyến.")
                    CommandResult(ok = true, message = "Đang đẩy bù ngay $pending lượt thẻ ngoại tuyến lên hệ thống...")
                }
            }

            "clear_ram_soft" -> {
                try {
                    wv?.clearCache(false)
                    if (wv != null && hasRawInternetCapability() && !hasMainFrameLoadError && isTargetDomain(wv.url.orEmpty())) {
                        wv.reload()
                    }
                } catch (_: Throwable) {
                }
                AppStateHub.log("INFO", "Bảo trì từ xa: Đã giải phóng RAM trình duyệt WebView (giữ nguyên phiên đăng nhập).")
                CommandResult(ok = true, message = "Đã giải phóng RAM trình duyệt trên TV Box (giữ nguyên phiên đăng nhập).")
            }

            else -> CommandResult(ok = false, message = "Hành động không hỗ trợ: $action")
        }
    }

    private fun performTouchAndJsTap(nx: Double, ny: Double) {
        val wv = webView ?: return
        wv.requestFocus()
        if (wv.width > 0 && wv.height > 0) {
            val px = (wv.width * nx).toFloat()
            val py = (wv.height * ny).toFloat()
            val downTime = SystemClock.uptimeMillis()
            val downEvent = MotionEvent.obtain(downTime, downTime, MotionEvent.ACTION_DOWN, px, py, 0)
            val upEvent = MotionEvent.obtain(downTime, downTime + 45L, MotionEvent.ACTION_UP, px, py, 0)
            wv.dispatchTouchEvent(downEvent)
            wv.dispatchTouchEvent(upEvent)
            downEvent.recycle()
            upEvent.recycle()
        }
        wv.evaluateJavascript(WebAutomationScripts.buildNormalizedTapScript(nx, ny), null)
    }

    fun dispatchRemoteKey(keyName: String): CommandResult {
        val wv = webView ?: return CommandResult(ok = false, message = "Nhân WebView chưa sẵn sàng.")
        if (keyName == "BACK" && wv.canGoBack()) {
            wv.goBack()
            return CommandResult(ok = true, message = "Đã lùi trang WebView.")
        }
        val keyCode = when (keyName) {
            "UP" -> KeyEvent.KEYCODE_DPAD_UP
            "DOWN" -> KeyEvent.KEYCODE_DPAD_DOWN
            "LEFT" -> KeyEvent.KEYCODE_DPAD_LEFT
            "RIGHT" -> KeyEvent.KEYCODE_DPAD_RIGHT
            "ENTER", "OK" -> KeyEvent.KEYCODE_ENTER
            "BACK" -> KeyEvent.KEYCODE_BACK
            "ESCAPE" -> KeyEvent.KEYCODE_ESCAPE
            "TAB" -> KeyEvent.KEYCODE_TAB
            else -> return CommandResult(ok = false, message = "Phím không hợp lệ: $keyName")
        }
        wv.requestFocus()
        wv.dispatchKeyEvent(KeyEvent(KeyEvent.ACTION_DOWN, keyCode))
        wv.dispatchKeyEvent(KeyEvent(KeyEvent.ACTION_UP, keyCode))
        return CommandResult(ok = true, message = "Đã gửi phím $keyName tới TV Box.")
    }

    fun simulateCardScan(cardCode: String, submit: Boolean): CommandResult {
        AppStateHub.recordCardActivity()
        val wv = webView
        if (!isInternetOnline || hasMainFrameLoadError || !isWebPageReadyForScan || wv == null) {
            storeCardToOfflineBuffer(
                DemuxedCardScan(
                    cardId = cardCode,
                    deviceId = 0,
                    scannerSlot = 0,
                    scannerLabel = "Quẹt từ LAN",
                    completedAtMs = SystemClock.uptimeMillis()
                )
            )
            return CommandResult(
                ok = true,
                message = "TV Box đang mất mạng — đã ghi nhận thẻ ngoại tuyến và sẽ tự cập nhật ngay khi có mạng."
            )
        }
        wv.requestFocus()
        wv.evaluateJavascript(WebAutomationScripts.buildCardScanScript(cardCode, submit), null)
        rfidScannerBuffer.recordScan(
            cardId = cardCode,
            source = "Điều khiển từ xa (LAN / Web Tổng)",
            httpStatus = 200,
            ok = true,
            message = "Đã gửi mã thẻ thử từ xa xuống màn hình Đón Trả",
            route = wv.url.orEmpty()
        )
        val masked = maskCardId(cardCode)
        mainHandler.removeCallbacks(hideBannerRunnable)
        tvStatusBanner.text = "Đã nhận mã thẻ từ LAN: $masked"
        tvStatusBanner.setBackgroundColor(0xFF1D4ED8.toInt())
        tvStatusBanner.visibility = View.VISIBLE
        mainHandler.postDelayed(hideBannerRunnable, 2500L)
        AppStateHub.log("SUCCESS", "Giả lập quẹt mã thẻ từ LAN ($masked).")
        return CommandResult(ok = true, message = "Đã gửi mã thẻ tới màn hình Đón Trả trên TV Box.")
    }

    private fun setupBackNavigation() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            onBackInvokedDispatcher.registerOnBackInvokedCallback(
                OnBackInvokedDispatcher.PRIORITY_DEFAULT
            ) {
                val wv = webView
                if (layoutWebMandatoryAccessibilityGate.visibility == View.VISIBLE) {
                    btnWebGateEnableAccessibility.requestFocus()
                } else if (!hasMainFrameLoadError && wv != null && wv.canGoBack()) {
                    wv.goBack()
                } else {
                    finish()
                }
            }
        }
    }

    private fun setupUsbInputDeviceMonitor() {
        val im = getSystemService(INPUT_SERVICE) as? InputManager ?: return
        inputManager = im
        for (id in im.inputDeviceIds) {
            cacheSingleInputDevice(id)
        }
        syncDetectedUsbScannerCount()
        im.registerInputDeviceListener(inputDeviceListener, mainHandler)
    }

    private fun cacheSingleInputDevice(deviceId: Int): CachedInputMeta? {
        if (deviceId <= 0) return null
        val dev = InputDevice.getDevice(deviceId) ?: return null
        val name = dev.name.orEmpty()
        val lower = name.lowercase()
        val isBuiltInTvControl = lower.contains("gpio") ||
            lower.contains("cec") ||
            lower.contains("hdmi") ||
            lower.contains("ir_") ||
            lower.contains("infrared") ||
            lower.contains("remote") ||
            lower.contains("virtual")
        val hasKeyboard = (dev.sources and InputDevice.SOURCE_KEYBOARD) == InputDevice.SOURCE_KEYBOARD
        val isAlphaKeyboard = dev.keyboardType == InputDevice.KEYBOARD_TYPE_ALPHABETIC
        val likelyUsbScanner = !dev.isVirtual && hasKeyboard && isAlphaKeyboard && !isBuiltInTvControl

        val meta = CachedInputMeta(
            deviceId = deviceId,
            name = name,
            isVirtual = dev.isVirtual,
            isLikelyUsbKeyboardScanner = likelyUsbScanner
        )
        cachedInputDevices[deviceId] = meta
        rfidScannerBuffer.onUsbDeviceAddedOrUpdated(deviceId, name)
        return meta
    }

    private fun publishAutoRediscoverToHub(snap: AutoRediscoverSnapshot) {
        AppStateHub.updateWebView {
            it.copy(
                autoRediscoverActive = snap.active,
                autoRediscoverIntervalMin = snap.intervalMinutes,
                autoRediscoverNextSec = snap.nextProbeInSeconds,
                autoRediscoverAttempts = snap.consecutiveAttempts,
                disconnectFreq30m = snap.disconnectFrequency30m,
                autoRediscoverSummary = snap.summaryText
            )
        }
    }

    /**
     * Tự động dò lại đầu đọc thẻ USB HID bị ngắt kết nối / treo cổng Hub theo chu kỳ thích ứng 1p -> 30p tùy tần suất:
     * - Khi đã có đầu đọc USB ổn định: duy trì onAllConnectedTick (sau 10p ổn định xóa phạt tần suất).
     * - Khi thiếu đầu đọc USB (usbScannersCount == 0): lên lịch tự dò lại từ 1 phút tăng dần tới 30 phút,
     *   quét lại toàn bộ InputManager.inputDeviceIds để bắt lại thiết bị USB HID bị nhân Android đánh rơi sự kiện.
     */
    private fun evaluateAdaptiveUsbScannerRediscoveryTick() {
        val currentCount = maxOf(
            cachedInputDevices.values.count { it.isLikelyUsbKeyboardScanner },
            rfidScannerBuffer.getDetectedScannerCount()
        )
        if (currentCount > 0) {
            publishAutoRediscoverToHub(usbRediscoverySchedule.onAllConnectedTick())
            return
        }
        val scheduled = usbRediscoverySchedule.ensureScheduledOnDisconnect()
        publishAutoRediscoverToHub(scheduled)
        if (!usbRediscoverySchedule.isProbeDue()) return

        val im = inputManager ?: (getSystemService(INPUT_SERVICE) as? InputManager)?.also { inputManager = it }
        cachedInputDevices.clear()
        if (im != null) {
            for (id in im.inputDeviceIds) {
                cacheSingleInputDevice(id)
            }
        }
        syncDetectedUsbScannerCount()
        val afterCount = maxOf(
            cachedInputDevices.values.count { it.isLikelyUsbKeyboardScanner },
            rfidScannerBuffer.getDetectedScannerCount()
        )
        val afterSnap = usbRediscoverySchedule.onProbeCompleted(recoveredAll = afterCount > 0)
        publishAutoRediscoverToHub(afterSnap)
        if (afterCount > 0) {
            scheduleScannerFocusRestore(80L)
            AppStateHub.log("INFO", "Tự dò thiết bị USB: Đã tự động nhận lại $afterCount đầu đọc thẻ USB.")
        } else {
            AppStateHub.log(
                "WARN",
                "Tự dò thiết bị USB: Chưa thấy đầu đọc phản hồi — hẹn tự dò lại sau ${afterSnap.intervalMinutes} phút (tối đa 30 phút)."
            )
        }
    }

    private fun syncDetectedUsbScannerCount() {
        val usbCount = maxOf(
            cachedInputDevices.values.count { it.isLikelyUsbKeyboardScanner },
            rfidScannerBuffer.getDetectedScannerCount()
        )
        AppStateHub.updateWebView { it.copy(usbScannersCount = usbCount) }
        if (!isInternetOnline || hasMainFrameLoadError) {
            renderOfflineRecorderOverlay()
        }
    }

    private fun shouldInterceptHardwareScannerEvent(event: KeyEvent): Boolean {
        val devId = event.deviceId
        if (devId <= 0) return false // Bàn phím ảo hoặc sự kiện tổng hợp từ LAN
        if (!hasMainFrameLoadError && (isEditableInputFocusedInWeb || isAutoLoginRunning)) return false
        if (event.isCtrlPressed || event.isAltPressed || event.isMetaPressed) return false

        val meta = cachedInputDevices[devId] ?: cacheSingleInputDevice(devId)
        if (meta?.isVirtual == true) return false

        val keyCode = event.keyCode
        // Không bao giờ chặn các phím điều hướng Remote TV
        when (keyCode) {
            KeyEvent.KEYCODE_DPAD_UP,
            KeyEvent.KEYCODE_DPAD_DOWN,
            KeyEvent.KEYCODE_DPAD_LEFT,
            KeyEvent.KEYCODE_DPAD_RIGHT,
            KeyEvent.KEYCODE_DPAD_CENTER,
            KeyEvent.KEYCODE_BACK,
            KeyEvent.KEYCODE_MENU,
            KeyEvent.KEYCODE_HOME,
            KeyEvent.KEYCODE_VOLUME_UP,
            KeyEvent.KEYCODE_VOLUME_DOWN,
            KeyEvent.KEYCODE_VOLUME_MUTE -> return false
        }

        val isTerminator = keyCode == KeyEvent.KEYCODE_ENTER ||
            keyCode == KeyEvent.KEYCODE_NUMPAD_ENTER ||
            keyCode == KeyEvent.KEYCODE_TAB
        if (isTerminator) {
            return rfidScannerBuffer.hasPendingChars(devId)
        }

        if (keyCode == KeyEvent.KEYCODE_DEL) {
            return rfidScannerBuffer.hasPendingChars(devId)
        }

        if (keyCode == KeyEvent.KEYCODE_SHIFT_LEFT ||
            keyCode == KeyEvent.KEYCODE_SHIFT_RIGHT ||
            keyCode == KeyEvent.KEYCODE_CAPS_LOCK
        ) {
            return true
        }

        val unicode = event.unicodeChar
        val ch = if (unicode > 0) unicode.toChar() else null
        return ch != null && RfidScannerBuffer.isAllowedCardChar(ch)
    }

    private fun handleHardwareScannerKeyDown(event: KeyEvent) {
        val devId = event.deviceId
        val keyCode = event.keyCode
        val isTerminator = keyCode == KeyEvent.KEYCODE_ENTER ||
            keyCode == KeyEvent.KEYCODE_NUMPAD_ENTER ||
            keyCode == KeyEvent.KEYCODE_TAB
        val isBackspace = keyCode == KeyEvent.KEYCODE_DEL
        val unicode = event.unicodeChar
        val keyChar = if (unicode > 0) unicode.toChar() else null
        val devName = cachedInputDevices[devId]?.name.orEmpty()

        val completedScan = rfidScannerBuffer.onDeviceKey(
            deviceId = devId,
            deviceName = devName,
            keyChar = keyChar,
            isTerminator = isTerminator,
            isBackspace = isBackspace,
            eventTimeMs = event.eventTime
        )

        if (completedScan != null) {
            enqueueDemuxedCardScan(completedScan)
            syncDetectedUsbScannerCount()
        }
        if (!isIdleFlushScheduled && rfidScannerBuffer.hasAnyPendingChars()) {
            isIdleFlushScheduled = true
            mainHandler.postDelayed(idleScannerFlushRunnable, SCANNER_IDLE_FLUSH_MS + 15L)
        }
    }

    private fun enqueueDemuxedCardScan(scan: DemuxedCardScan) {
        if (!isInternetOnline || hasMainFrameLoadError || webView == null) {
            storeCardToOfflineBuffer(scan)
            return
        }
        if (cardDispatchQueue.size >= MAX_QUEUED_SCANS) {
            cardDispatchQueue.removeFirstOrNull()
        }
        cardDispatchQueue.addLast(scan)
        if (!isDispatchingQueuedCards) {
            isDispatchingQueuedCards = true
            mainHandler.post(dispatchNextQueuedCardRunnable)
        }
    }

    private fun deliverDemuxedScanToWebView(scan: DemuxedCardScan) {
        val wv = webView
        if (wv == null) {
            storeCardToOfflineBuffer(scan)
            return
        }
        AppStateHub.recordCardActivity()
        wv.requestFocus()
        wv.evaluateJavascript(WebAutomationScripts.buildCardScanScript(scan.cardId, submit = true), null)

        val masked = maskCardId(scan.cardId)
        val totalReaders = maxOf(
            cachedInputDevices.values.count { it.isLikelyUsbKeyboardScanner },
            rfidScannerBuffer.getDetectedScannerCount()
        )
        val readerBadge = if (totalReaders > 1) "[Máy quét #${scan.scannerSlot}/$totalReaders]" else "[Máy quét #${scan.scannerSlot}]"

        rfidScannerBuffer.recordScan(
            cardId = scan.cardId,
            source = scan.scannerLabel,
            httpStatus = 200,
            ok = true,
            message = "Đã tách kênh & chuyển mã thẻ xuống Web",
            route = wv.url.orEmpty(),
            deviceId = scan.deviceId,
            scannerSlot = scan.scannerSlot
        )

        mainHandler.removeCallbacks(hideBannerRunnable)
        tvStatusBanner.text = "$readerBadge Nhận thẻ: $masked"
        tvStatusBanner.setBackgroundColor(0xFF0F766E.toInt())
        tvStatusBanner.visibility = View.VISIBLE
        mainHandler.postDelayed(hideBannerRunnable, 2200L)

        AppStateHub.log("SUCCESS", "$readerBadge Quẹt thẻ thành công ($masked).")
    }

    override fun onKeyDown(keyCode: Int, event: KeyEvent?): Boolean {
        if (layoutWebMandatoryAccessibilityGate.visibility == View.VISIBLE) {
            if (keyCode == KeyEvent.KEYCODE_BACK) {
                btnWebGateEnableAccessibility.requestFocus()
                return true
            }
            return super.onKeyDown(keyCode, event)
        }
        if (event != null && shouldInterceptHardwareScannerEvent(event)) {
            handleHardwareScannerKeyDown(event)
            return true
        }
        if (keyCode == KeyEvent.KEYCODE_MENU) {
            showBriefLanHint()
            return true
        }
        val wv = webView
        if (keyCode == KeyEvent.KEYCODE_BACK && !hasMainFrameLoadError && wv != null && wv.canGoBack()) {
            wv.goBack()
            return true
        }
        return super.onKeyDown(keyCode, event)
    }

    override fun onKeyUp(keyCode: Int, event: KeyEvent?): Boolean {
        if (event != null && shouldInterceptHardwareScannerEvent(event)) {
            return true
        }
        return super.onKeyUp(keyCode, event)
    }

    override fun onDestroy() {
        mainHandler.removeCallbacksAndMessages(null)
        if (isHardwareReceiverRegistered) {
            try {
                unregisterReceiver(hardwareEnvironmentReceiver)
            } catch (_: Exception) {
            }
            isHardwareReceiverRegistered = false
        }
        try {
            inputManager?.unregisterInputDeviceListener(inputDeviceListener)
        } catch (_: Exception) {
        }
        AppStateHub.removeStateListener(webHubStateListener)
        AppStateHub.clearActiveActivityIfMatches(this)

        if (connectivityManager != null && networkCallback != null) {
            try {
                connectivityManager?.unregisterNetworkCallback(networkCallback!!)
            } catch (_: Exception) {
            }
        }

        try {
            val wv = webView
            webView = null
            if (wv != null) {
                wv.removeJavascriptInterface(BRIDGE_NAME)
                wv.stopLoading()
                wv.destroy()
            }
        } catch (_: Exception) {
        }
        super.onDestroy()
    }
}
