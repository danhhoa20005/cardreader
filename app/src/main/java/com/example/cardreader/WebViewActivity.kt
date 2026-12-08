package com.example.cardreader

import android.annotation.SuppressLint
import android.content.Intent
import android.graphics.Bitmap
import android.hardware.input.InputManager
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
import android.view.InputDevice
import android.view.KeyEvent
import android.view.MotionEvent
import android.view.View
import android.view.WindowManager
import android.webkit.JavascriptInterface
import android.webkit.WebChromeClient
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.ProgressBar
import android.widget.TextView
import android.window.OnBackInvokedDispatcher
import androidx.fragment.app.FragmentActivity
import com.example.cardreader.lan.AppConfig
import com.example.cardreader.lan.AppConfigStore
import com.example.cardreader.lan.AppStateHub
import com.example.cardreader.lan.CommandResult
import com.example.cardreader.lan.ScreenType
import com.example.cardreader.lan.WebLoginState
import org.json.JSONObject

/**
 * Màn hình 2 (`WebViewActivity`):
 * - Giữ nguyên toàn bộ tính năng gốc (tải `http://diemdanhhs.com`, sáng màn hình 24/7, đợi 3s chạy tự động đăng nhập,
 *   rớt mạng Internet lập tức quay về `MainActivity` kèm cảnh báo mạng).
 * - Bổ sung khả năng nhận điều khiển thời gian thực qua mạng LAN (`diemdanh.local:8686`), hỗ trợ đầu đọc thẻ RFID USB HID
 *   và tiếp tục cập nhật GitHub khi được cấp quyền.
 */
class WebViewActivity : FragmentActivity() {

    companion object {
        private const val BRIDGE_NAME = "CardReaderBridge"
        // Lớn hơn 150ms idle timeout của hook useCardScanner trên dontrahs.com để Web luôn chốt dứt điểm
        // từng thẻ một, không bao giờ chạm giới hạn 4 luồng đồng thời kể cả khi 5–10 máy quét quẹt cùng lúc!
        private const val MULTI_SCANNER_QUEUE_GAP_MS = 165L
        private const val SCANNER_IDLE_FLUSH_MS = 140L
        private const val MAX_QUEUED_SCANS = 100
    }

    private data class CachedInputMeta(
        val deviceId: Int,
        val name: String,
        val isVirtual: Boolean,
        val isLikelyUsbKeyboardScanner: Boolean
    )

    private lateinit var webView: WebView
    private lateinit var progressBar: ProgressBar
    private lateinit var tvStatusBanner: TextView
    private lateinit var tvLanOverlayHint: TextView
    private lateinit var configStore: AppConfigStore

    private val mainHandler = Handler(Looper.getMainLooper())
    private val rfidScannerBuffer = RfidScannerBuffer()
    private val cardDispatchQueue = ArrayDeque<DemuxedCardScan>()
    private val cachedInputDevices = java.util.concurrent.ConcurrentHashMap<Int, CachedInputMeta>()
    private var inputManager: InputManager? = null
    private var isDispatchingQueuedCards = false
    private var isIdleFlushScheduled = false
    private var isWebPageReadyForScan = false

    @Volatile
    private var isEditableInputFocusedInWeb = false

    @Volatile
    private var isAutoLoginRunning = false

    private var activeConfig: AppConfig = AppConfig()
    private var currentZoomPercent: Int = 100

    private var connectivityManager: ConnectivityManager? = null
    private var networkCallback: ConnectivityManager.NetworkCallback? = null

    private val inputDeviceListener = object : InputManager.InputDeviceListener {
        override fun onInputDeviceAdded(deviceId: Int) {
            cacheSingleInputDevice(deviceId)
            syncDetectedUsbScannerCount()
        }

        override fun onInputDeviceChanged(deviceId: Int) {
            cacheSingleInputDevice(deviceId)
            syncDetectedUsbScannerCount()
        }

        override fun onInputDeviceRemoved(deviceId: Int) {
            cachedInputDevices.remove(deviceId)
            rfidScannerBuffer.onUsbDeviceRemoved(deviceId)
            syncDetectedUsbScannerCount()
        }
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
        if (!isFinishing && !isDestroyed) {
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

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        // Giữ màn hình luôn sáng 24/7 cho Android TV Box
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        setContentView(R.layout.activity_webview)

        LanControlService.ensureStarted(this)
        configStore = AppConfigStore(this)
        activeConfig = resolveEffectiveConfig(intent)

        webView = findViewById(R.id.webView)
        progressBar = findViewById(R.id.progressBar)
        tvStatusBanner = findViewById(R.id.tvStatusBanner)
        tvLanOverlayHint = findViewById(R.id.tvLanOverlayHint)

        showBriefLanHint()
        setupUsbInputDeviceMonitor()
        setupNetworkMonitoring()
        setupBackNavigation()

        val settings = webView.settings
        settings.javaScriptEnabled = true
        settings.domStorageEnabled = true
        settings.loadWithOverviewMode = true
        settings.useWideViewPort = true
        settings.mixedContentMode = WebSettings.MIXED_CONTENT_ALWAYS_ALLOW

        webView.addJavascriptInterface(WebAutomationBridge(), BRIDGE_NAME)
        webView.setOnKeyListener { _, _, event ->
            if (event != null && shouldInterceptHardwareScannerEvent(event)) {
                if (event.action == KeyEvent.ACTION_DOWN) {
                    handleHardwareScannerKeyDown(event)
                }
                true
            } else {
                false
            }
        }

        webView.webChromeClient = object : WebChromeClient() {
            override fun onProgressChanged(view: WebView?, newProgress: Int) {
                if (isFinishing || isDestroyed) return
                if (newProgress == 100) {
                    progressBar.visibility = View.GONE
                } else {
                    progressBar.visibility = View.VISIBLE
                    progressBar.progress = newProgress
                }
                AppStateHub.updateWebView {
                    it.copy(
                        progress = newProgress,
                        isLoading = newProgress < 100,
                        pageTitle = view?.title.orEmpty()
                    )
                }
            }
        }

        webView.webViewClient = object : WebViewClient() {
            private var pageLoaded = false

            override fun onPageStarted(view: WebView?, url: String?, favicon: Bitmap?) {
                super.onPageStarted(view, url, favicon)
                pageLoaded = false
                isWebPageReadyForScan = false
                mainHandler.removeCallbacks(automationRunnable)
                AppStateHub.updateWebView {
                    it.copy(currentUrl = url.orEmpty(), isLoading = true, progress = 10)
                }
            }

            override fun onPageFinished(view: WebView?, url: String?) {
                super.onPageFinished(view, url)
                val finalUrl = url.orEmpty()
                isEditableInputFocusedInWeb = false
                isWebPageReadyForScan = true
                view?.evaluateJavascript(WebAutomationScripts.buildInputFocusTrackerScript(), null)
                AppStateHub.updateWebView {
                    it.copy(
                        currentUrl = finalUrl,
                        pageTitle = view?.title.orEmpty(),
                        isLoading = false,
                        progress = 100
                    )
                }
                if (!pageLoaded && isTargetDomain(finalUrl)) {
                    pageLoaded = true
                    // Giữ đúng 3 giây chờ React SPA render hoàn tất như bản gốc
                    mainHandler.removeCallbacks(automationRunnable)
                    mainHandler.postDelayed(automationRunnable, 3000L)
                }
            }
        }

        val startupUrl = intent?.getStringExtra("initial_url")?.trim().orEmpty()
            .ifEmpty { activeConfig.targetUrl }

        AppStateHub.updateWebView {
            it.copy(
                currentUrl = startupUrl,
                isLoading = true,
                loginState = if (activeConfig.hasCredentials) WebLoginState.LOGGING_IN else WebLoginState.IDLE,
                lastError = ""
            )
        }
        webView.loadUrl(startupUrl)
        webView.requestFocus()
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        applyNewConfigAndRelogin(resolveEffectiveConfig(intent))
    }

    override fun onResume() {
        super.onResume()
        AppStateHub.setActiveActivity(this, ScreenType.WEBVIEW)
        LanControlService.getUpdater(this).resumePendingInstallIfPermitted()
        webView.onResume()
        webView.requestFocus()
    }

    override fun onPause() {
        super.onPause()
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
        tvLanOverlayHint.visibility = View.VISIBLE
        tvLanOverlayHint.text = "$devLabel | Hub: http://${AppStateHub.mdnsHostname}:${AppStateHub.httpPort}$suffix"
        mainHandler.removeCallbacks(fadeLanHintRunnable)
        mainHandler.postDelayed(fadeLanHintRunnable, 8000L)
    }

    private fun isTargetDomain(url: String): Boolean {
        if (url.isBlank() || url == "about:blank") return false
        val targetHost = try {
            Uri.parse(activeConfig.targetUrl).host?.lowercase().orEmpty()
        } catch (_: Exception) {
            ""
        }
        val currentHost = try {
            Uri.parse(url).host?.lowercase().orEmpty()
        } catch (_: Exception) {
            ""
        }
        return url.contains("dontrahs.com", ignoreCase = true) ||
            (targetHost.isNotEmpty() && currentHost.contains(targetHost))
    }

    private fun setupNetworkMonitoring() {
        connectivityManager = getSystemService(CONNECTIVITY_SERVICE) as ConnectivityManager
        networkCallback = object : ConnectivityManager.NetworkCallback() {
            override fun onAvailable(network: Network) {
                super.onAvailable(network)
            }

            override fun onLost(network: Network) {
                super.onLost(network)
                // Giữ đúng hành vi gốc: mất mạng Internet quay về MainActivity kèm cảnh báo và cờ kết nối lại
                runOnUiThread {
                    if (!isFinishing && !isDestroyed) {
                        AppStateHub.log("WARN", "Mất kết nối mạng khi đang chạy WebView -> quay về màn hình 1.")
                        val mainIntent = Intent(this@WebViewActivity, MainActivity::class.java).apply {
                            putExtra("login_error", "⚠️ Mất kết nối mạng. Vui lòng kiểm tra lại kết nối internet.")
                            putExtra("is_reconnecting", true)
                            addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_NEW_TASK)
                        }
                        startActivity(mainIntent)
                        finish()
                    }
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

    private fun runAutomationScript() {
        if (isFinishing || isDestroyed) return
        val script = WebAutomationScripts.buildAutoLoginScript(
            username = activeConfig.username,
            password = activeConfig.password,
            autoRouteAfterLogin = activeConfig.autoRouteAfterLogin
        )
        webView.evaluateJavascript(script, null)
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
                webView.requestFocus()
            }
        }

        @JavascriptInterface
        fun onEditableFocusChanged(focused: Boolean) {
            isEditableInputFocusedInWeb = focused
        }
    }

    // =========================================================================
    // Hỗ trợ điều khiển từ xa qua mạng LAN (http://diemdanh.local:8686)
    // =========================================================================

    fun applyNewConfigAndRelogin(newConfig: AppConfig) {
        val targetChanged = newConfig.targetUrl != activeConfig.targetUrl
        activeConfig = newConfig
        showBriefLanHint()
        if (targetChanged || !isTargetDomain(webView.url.orEmpty())) {
            webView.loadUrl(activeConfig.targetUrl)
        } else {
            runAutomationScript()
        }
    }

    /**
     * Chuyển nhanh sang giao diện Web được chọn từ cổng điều khiển LAN đa thiết bị.
     */
    fun openSelectedWebInterface(destinationUrl: String, updatedConfig: AppConfig) {
        activeConfig = updatedConfig
        showBriefLanHint()
        AppStateHub.updateWebView {
            it.copy(currentUrl = destinationUrl, isLoading = true)
        }
        webView.loadUrl(destinationUrl)
        AppStateHub.log("INFO", "LAN: Chuyển giao diện Web trên TV sang $destinationUrl")
    }

    fun executeLanWebAction(action: String, payload: JSONObject): CommandResult {
        return when (action) {
            "relogin" -> {
                activeConfig = configStore.load()
                runAutomationScript()
                AppStateHub.log("INFO", "LAN: Chạy lại tự động đăng nhập.")
                CommandResult(ok = true, message = "Đang chạy lại kịch bản tự động đăng nhập trên TV Box.")
            }

            "logout_web" -> {
                webView.evaluateJavascript(WebAutomationScripts.buildLogoutScript(), null)
                AppStateHub.updateWebView {
                    it.copy(loginState = WebLoginState.LOGGED_OUT, loggedInUser = "")
                }
                AppStateHub.log("INFO", "LAN: Đăng xuất tài khoản web.")
                CommandResult(ok = true, message = "Đã đăng xuất tài khoản trên trang điểm danh.")
            }

            "reload" -> {
                webView.reload()
                AppStateHub.log("INFO", "LAN: Tải lại trang hiện tại.")
                CommandResult(ok = true, message = "Đang tải lại trang trên TV Box.")
            }

            "hard_reload" -> {
                activeConfig = configStore.load()
                webView.clearCache(true)
                webView.loadUrl(activeConfig.targetUrl)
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
                webView.loadUrl(destination)
                AppStateHub.log("INFO", "LAN: Điều hướng tới $destination")
                CommandResult(ok = true, message = "Đang mở trang $destination trên TV Box.")
            }

            "back" -> {
                if (webView.canGoBack()) {
                    webView.goBack()
                    CommandResult(ok = true, message = "Đã quay lại trang trước.")
                } else {
                    CommandResult(ok = false, message = "Không còn trang trước trong lịch sử.")
                }
            }

            "forward" -> {
                if (webView.canGoForward()) {
                    webView.goForward()
                    CommandResult(ok = true, message = "Đã tiến tới trang tiếp theo.")
                } else {
                    CommandResult(ok = false, message = "Không có trang tiếp theo trong lịch sử.")
                }
            }

            "scroll" -> {
                val dx = payload.optInt("dx", 0).coerceIn(-2000, 2000)
                val dy = payload.optInt("dy", 320).coerceIn(-2000, 2000)
                webView.evaluateJavascript("window.scrollBy({ left: $dx, top: $dy, behavior: 'smooth' });", null)
                CommandResult(ok = true, message = "Đã cuộn màn hình TV Box.")
            }

            "zoom" -> {
                val zoom = payload.optInt("zoomPercent", 100).coerceIn(50, 200)
                currentZoomPercent = zoom
                webView.settings.textZoom = zoom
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
                    webView.evaluateJavascript(
                        WebAutomationScripts.buildFocusedInputTextScript(text, submit),
                        null
                    )
                    CommandResult(ok = true, message = "Đã gửi nội dung vào ô nhập trên TV Box.")
                }
            }

            else -> CommandResult(ok = false, message = "Hành động không hỗ trợ: $action")
        }
    }

    private fun performTouchAndJsTap(nx: Double, ny: Double) {
        webView.requestFocus()
        if (webView.width > 0 && webView.height > 0) {
            val px = (webView.width * nx).toFloat()
            val py = (webView.height * ny).toFloat()
            val downTime = SystemClock.uptimeMillis()
            val downEvent = MotionEvent.obtain(downTime, downTime, MotionEvent.ACTION_DOWN, px, py, 0)
            val upEvent = MotionEvent.obtain(downTime, downTime + 45L, MotionEvent.ACTION_UP, px, py, 0)
            webView.dispatchTouchEvent(downEvent)
            webView.dispatchTouchEvent(upEvent)
            downEvent.recycle()
            upEvent.recycle()
        }
        webView.evaluateJavascript(WebAutomationScripts.buildNormalizedTapScript(nx, ny), null)
    }

    fun dispatchRemoteKey(keyName: String): CommandResult {
        if (keyName == "BACK" && webView.canGoBack()) {
            webView.goBack()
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
        webView.requestFocus()
        webView.dispatchKeyEvent(KeyEvent(KeyEvent.ACTION_DOWN, keyCode))
        webView.dispatchKeyEvent(KeyEvent(KeyEvent.ACTION_UP, keyCode))
        return CommandResult(ok = true, message = "Đã gửi phím $keyName tới TV Box.")
    }

    fun simulateCardScan(cardCode: String, submit: Boolean): CommandResult {
        webView.requestFocus()
        webView.evaluateJavascript(WebAutomationScripts.buildCardScanScript(cardCode, submit), null)
        val masked = if (cardCode.length > 4) "***${cardCode.takeLast(4)}" else cardCode
        mainHandler.removeCallbacks(hideBannerRunnable)
        tvStatusBanner.text = "💳 Đã nhận mã thẻ từ LAN: $masked"
        tvStatusBanner.setBackgroundColor(0xFF0F766E.toInt())
        tvStatusBanner.visibility = View.VISIBLE
        mainHandler.postDelayed(hideBannerRunnable, 2500L)
        AppStateHub.log("SUCCESS", "Giả lập quẹt mã thẻ từ LAN ($masked).")
        return CommandResult(ok = true, message = "Đã gửi mã thẻ tới màn hình Điểm danh trên TV Box.")
    }

    private fun setupBackNavigation() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            onBackInvokedDispatcher.registerOnBackInvokedCallback(
                OnBackInvokedDispatcher.PRIORITY_DEFAULT
            ) {
                if (webView.canGoBack()) {
                    webView.goBack()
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

    private fun syncDetectedUsbScannerCount() {
        val usbCount = maxOf(
            cachedInputDevices.values.count { it.isLikelyUsbKeyboardScanner },
            rfidScannerBuffer.getDetectedScannerCount()
        )
        AppStateHub.updateWebView { it.copy(usbScannersCount = usbCount) }
    }

    private fun shouldInterceptHardwareScannerEvent(event: KeyEvent): Boolean {
        val devId = event.deviceId
        if (devId <= 0) return false // Bàn phím ảo hoặc sự kiện tổng hợp từ LAN
        if (isEditableInputFocusedInWeb || isAutoLoginRunning) return false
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
        webView.requestFocus()
        webView.evaluateJavascript(WebAutomationScripts.buildCardScanScript(scan.cardId, submit = true), null)

        val masked = if (scan.cardId.length > 4) "***${scan.cardId.takeLast(4)}" else scan.cardId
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
            route = webView.url.orEmpty(),
            deviceId = scan.deviceId,
            scannerSlot = scan.scannerSlot
        )

        mainHandler.removeCallbacks(hideBannerRunnable)
        tvStatusBanner.text = "💳 $readerBadge Nhận thẻ: $masked"
        tvStatusBanner.setBackgroundColor(0xFF0F766E.toInt())
        tvStatusBanner.visibility = View.VISIBLE
        mainHandler.postDelayed(hideBannerRunnable, 2200L)

        AppStateHub.log("SUCCESS", "$readerBadge Quẹt thẻ thành công ($masked).")
    }

    override fun onKeyDown(keyCode: Int, event: KeyEvent?): Boolean {
        if (event != null && shouldInterceptHardwareScannerEvent(event)) {
            handleHardwareScannerKeyDown(event)
            return true
        }
        if (keyCode == KeyEvent.KEYCODE_MENU) {
            showBriefLanHint()
            return true
        }
        if (keyCode == KeyEvent.KEYCODE_BACK && webView.canGoBack()) {
            webView.goBack()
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
        try {
            inputManager?.unregisterInputDeviceListener(inputDeviceListener)
        } catch (_: Exception) {
        }
        AppStateHub.clearActiveActivityIfMatches(this)

        if (connectivityManager != null && networkCallback != null) {
            try {
                connectivityManager?.unregisterNetworkCallback(networkCallback!!)
            } catch (_: Exception) {
            }
        }

        try {
            webView.removeJavascriptInterface(BRIDGE_NAME)
            webView.stopLoading()
            webView.destroy()
        } catch (_: Exception) {
        }
        super.onDestroy()
    }
}
