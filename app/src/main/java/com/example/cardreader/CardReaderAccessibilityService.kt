package com.example.cardreader

import android.accessibilityservice.AccessibilityService
import android.accessibilityservice.GestureDescription
import android.content.BroadcastReceiver
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.graphics.Bitmap
import android.graphics.PixelFormat
import android.graphics.Path
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.provider.Settings
import android.util.DisplayMetrics
import android.view.Display
import android.view.Gravity
import android.view.View
import android.view.WindowManager
import android.view.accessibility.AccessibilityEvent
import android.view.accessibility.AccessibilityNodeInfo
import com.example.cardreader.lan.AppConfigStore
import com.example.cardreader.lan.AppStateHub
import com.example.cardreader.lan.ScreenType
import java.io.ByteArrayOutputStream
import java.util.Locale
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

/**
 * Dịch vụ Trợ năng (`AccessibilityService`) vận hành 24/7 không chạm cho Android TV Box Đón Trả:
 * 1. Tự động bấm xác nhận "Cài đặt / Cập nhật" cho gói OTA chính chủ trong cửa sổ 90 giây sau khi đã kiểm tra SHA-256.
 * 2. Tự động bấm "OK" khi hệ thống Android hỏi quyền truy cập đầu đọc thẻ USB RFID của chính ứng dụng CardReader.
 * 3. Cho phép Web Tổng điều khiển phím D-Pad / Back / Home và chạm tọa độ ngay cả khi màn hình đang ở ngoài ứng dụng.
 * 4. Đưa thẳng ứng dụng lên tiền cảnh qua cửa sổ `TYPE_ACCESSIBILITY_OVERLAY` hợp chuẩn Android 10–15 (vượt chặn BAL
 *    sau khi Reset / Khởi động lại / OEM TV Launcher chiếm quyền mà không cần Root).
 */
class CardReaderAccessibilityService : AccessibilityService() {

    private val otaPollHandler = Handler(Looper.getMainLooper())
    private var unlockReceiverRegistered = false
    private var lastLauncherInterceptElapsedMs = 0L
    private val screenshotLock = Any()
    private val screenshotExecutor = Executors.newSingleThreadExecutor { r ->
        Thread(r, "CardReader-A11yShot").apply { isDaemon = true }
    }
    @Volatile
    private var cachedScreenshotJpeg: ByteArray? = null
    @Volatile
    private var cachedScreenshotElapsedMs: Long = 0L

    private val otaPollRunnable = object : Runnable {
        override fun run() {
            runCatching {
                if (SystemClock.elapsedRealtime() >= otaArmedUntilElapsedMs) return
                tryAutoConfirmVerifiedSelfOta("")
                if (SystemClock.elapsedRealtime() < otaArmedUntilElapsedMs) {
                    otaPollHandler.postDelayed(this, 240L)
                }
            }
        }
    }

    private val postBootWaveOffsetsMs = longArrayOf(0L, 800L, 2_200L, 4_500L, 8_000L, 14_000L, 22_000L, 35_000L, 50_000L)

    private val userUnlockWaitRunnable = object : Runnable {
        override fun run() {
            runCatching {
                if (KioskReliabilityPolicy.isCredentialStorageUnlocked(applicationContext)) {
                    unregisterUnlockReceiverSafely()
                    triggerPostUnlockBootSequence()
                } else {
                    otaPollHandler.postDelayed(this, 900L)
                }
            }
        }
    }

    private val accessibilityKeepAliveRunnable = object : Runnable {
        override fun run() {
            try {
                AppStateHub.setAccessibilityEnabledState(true, notify = false)
                if (KioskReliabilityPolicy.isCredentialStorageUnlocked(applicationContext)) {
                    com.example.cardreader.lan.SystemRebootAndBootBridge.ensureHomeAliasEnabledForRoleIfAllowed(applicationContext)
                    com.example.cardreader.lan.SystemRebootAndBootBridge.trySilentEnableAccessibilityFast(applicationContext)
                    LanControlService.ensureStarted(applicationContext)
                }
            } catch (_: Throwable) {
            } finally {
                otaPollHandler.postDelayed(this, 25_000L)
            }
        }
    }

    private val userUnlockReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context?, intent: Intent?) {
            runCatching {
                if (KioskReliabilityPolicy.isCredentialStorageUnlocked(applicationContext)) {
                    otaPollHandler.removeCallbacks(userUnlockWaitRunnable)
                    unregisterUnlockReceiverSafely()
                    triggerPostUnlockBootSequence()
                }
            }
        }
    }

    override fun onServiceConnected() {
        super.onServiceConnected()
        runCatching {
            instance = this
            AppStateHub.setAccessibilityEnabledState(true, notify = true)
            AppStateHub.log("SUCCESS", "Trợ năng Điều khiển từ xa & Tự vào thẳng App 24/7 đã sẵn sàng.")
            otaPollHandler.removeCallbacks(accessibilityKeepAliveRunnable)
            otaPollHandler.postDelayed(accessibilityKeepAliveRunnable, 25_000L)

            if (SystemClock.elapsedRealtime() < otaArmedUntilElapsedMs) {
                startArmedPolling()
            }
            // Nếu người dùng vừa bấm "Bật Trợ năng (1 bước)" từ trong App và gạt Bật xong, tự động quay thẳng về App ngay lập tức!
            if (com.example.cardreader.lan.SystemRebootAndBootBridge.consumePendingReturnOnAccessibilityConnected()) {
                otaPollHandler.postDelayed({
                    runCatching {
                        com.example.cardreader.lan.SystemRebootAndBootBridge.launchTargetActivityNow(this@CardReaderAccessibilityService)
                    }
                }, 300L)
                return
            }

            val earlyBootOrPending = SystemClock.elapsedRealtime() < 240_000L ||
                com.example.cardreader.lan.SystemRebootAndBootBridge.hasPendingBootStraightIntoApp(applicationContext) ||
                com.example.cardreader.lan.SystemRebootAndBootBridge.isInPostResetGuardWindow()

            if (!KioskReliabilityPolicy.isCredentialStorageUnlocked(applicationContext)) {
                registerUnlockReceiverSafely()
                otaPollHandler.removeCallbacks(userUnlockWaitRunnable)
                otaPollHandler.postDelayed(userUnlockWaitRunnable, 600L)
                return
            }

            LanControlService.ensureStarted(applicationContext)
            com.example.cardreader.lan.SystemRebootAndBootBridge.ensureHomeAliasEnabledForRoleIfAllowed(applicationContext)
            if (earlyBootOrPending) {
                triggerPostUnlockBootSequence()
            }
        }
    }

    private fun registerUnlockReceiverSafely() {
        if (unlockReceiverRegistered) return
        runCatching {
            val filter = IntentFilter().apply {
                addAction(Intent.ACTION_USER_UNLOCKED)
                addAction(Intent.ACTION_BOOT_COMPLETED)
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                registerReceiver(userUnlockReceiver, filter, Context.RECEIVER_NOT_EXPORTED)
            } else {
                registerReceiver(userUnlockReceiver, filter)
            }
            unlockReceiverRegistered = true
        }
    }

    private fun unregisterUnlockReceiverSafely() {
        if (!unlockReceiverRegistered) return
        unlockReceiverRegistered = false
        runCatching { unregisterReceiver(userUnlockReceiver) }
    }

    private fun triggerPostUnlockBootSequence() {
        runCatching {
            if (!KioskReliabilityPolicy.isCredentialStorageUnlocked(applicationContext)) return
            com.example.cardreader.lan.SystemRebootAndBootBridge.armPostResetForegroundGuard(90_000L)
            com.example.cardreader.lan.SystemRebootAndBootBridge.ensureHomeAliasEnabledForRoleIfAllowed(applicationContext)
            LanControlService.ensureStarted(applicationContext)
            com.example.cardreader.lan.SystemRebootAndBootBridge.fireBootFullScreenWakeupNotification(applicationContext)
            com.example.cardreader.lan.SystemRebootAndBootBridge.launchTargetActivityNow(this@CardReaderAccessibilityService)
            scheduleForegroundLaunchWaves()
            com.example.cardreader.lan.SystemRebootAndBootBridge.runPostBootForegroundBurst(applicationContext)
        }
    }

    internal fun scheduleForegroundLaunchWaves(customOffsetsMs: LongArray = postBootWaveOffsetsMs) {
        for (offsetMs in customOffsetsMs) {
            otaPollHandler.postDelayed({
                runCatching {
                    if (!KioskReliabilityPolicy.isCredentialStorageUnlocked(applicationContext)) return@runCatching
                    val nowElapsed = SystemClock.elapsedRealtime()
                    if (nowElapsed < AppStateHub.systemFlowPauseUntilElapsedMs) return@runCatching
                    val cfg = AppConfigStore(applicationContext).load()
                    val allPerms = com.example.cardreader.lan.StartupMandatoryPermissions.evaluate(applicationContext).allMandatoryGranted
                    val desired = if (cfg.hasCredentials && allPerms) ScreenType.WEBVIEW else ScreenType.MAIN
                    val cur = AppStateHub.getScreenType()
                    if (cur == ScreenType.BACKGROUND || cur != desired) {
                        com.example.cardreader.lan.SystemRebootAndBootBridge.launchTargetActivityNow(this@CardReaderAccessibilityService)
                    }
                }
            }, offsetMs)
        }
    }

    /**
     * Mở Activity lên tiền cảnh từ ngữ cảnh `AccessibilityService` kèm cửa sổ trong suốt 1x1 `TYPE_ACCESSIBILITY_OVERLAY` (450ms).
     * Giúp Android 10–15 (`API 29–35`) cấp quyền hiển thị tiền cảnh chính thống 100% sau khi Reset / Khởi động lại mà không bị chặn BAL.
     */
    fun launchActivityFromAccessibility(targetIntent: Intent): Boolean {
        val safeIntent = Intent(targetIntent).apply {
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP)
        }
        val balOpts = com.example.cardreader.lan.SystemRebootAndBootBridge.buildCreatorBalActivityOptionsBundle()
        val launchTask: () -> Boolean = {
            var wm: WindowManager? = null
            var anchorView: View? = null
            try {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    wm = getSystemService(Context.WINDOW_SERVICE) as? WindowManager
                    if (wm != null) {
                        val lp = WindowManager.LayoutParams(
                            1,
                            1,
                            WindowManager.LayoutParams.TYPE_ACCESSIBILITY_OVERLAY,
                            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or
                                WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE or
                                WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN,
                            PixelFormat.TRANSLUCENT,
                        ).apply {
                            gravity = Gravity.TOP or Gravity.START
                        }
                        val v = View(this)
                        runCatching {
                            wm.addView(v, lp)
                            anchorView = v
                            v.post {
                                if (AppStateHub.getScreenType() == ScreenType.BACKGROUND) {
                                    runCatching {
                                        if (balOpts != null) startActivity(safeIntent, balOpts) else startActivity(safeIntent)
                                    }
                                }
                            }
                        }
                    }
                }
                if (balOpts != null) startActivity(safeIntent, balOpts) else startActivity(safeIntent)
                true
            } catch (_: Throwable) {
                runCatching {
                    if (balOpts != null) applicationContext.startActivity(safeIntent, balOpts) else applicationContext.startActivity(safeIntent)
                    true
                }.getOrDefault(false)
            } finally {
                val added = anchorView
                val manager = wm
                if (added != null && manager != null) {
                    otaPollHandler.postDelayed({
                        runCatching { manager.removeViewImmediate(added) }
                    }, 450L)
                }
            }
        }

        return if (Looper.myLooper() == Looper.getMainLooper()) {
            launchTask()
        } else {
            otaPollHandler.post { launchTask() }
            true
        }
    }

    override fun onAccessibilityEvent(event: AccessibilityEvent?) {
        runCatching {
            val pkg = event?.packageName?.toString().orEmpty()
            tryAutoConfirmVerifiedSelfOta(pkg)
            tryAutoConfirmOwnUsbReaderDialog(pkg)
            com.example.cardreader.lan.SystemRebootAndBootBridge.tryAutoClickPowerMenuRebootIfArmed(this)
            if (event?.eventType == AccessibilityEvent.TYPE_WINDOW_STATE_CHANGED && pkg.isNotBlank()) {
                tryInterceptExternalHomeLauncherIfNeeded(pkg)
            }
        }
    }

    private fun tryInterceptExternalHomeLauncherIfNeeded(activePkgRaw: String) {
        val pkg = activePkgRaw.trim().lowercase(Locale.ROOT)
        if (pkg.isEmpty() || pkg == packageName.lowercase(Locale.ROOT)) return
        if (!isLikelyExternalHomeLauncherPackage(pkg)) return
        if (!KioskReliabilityPolicy.isCredentialStorageUnlocked(applicationContext)) return

        val nowElapsed = SystemClock.elapsedRealtime()
        if (nowElapsed < AppStateHub.systemFlowPauseUntilElapsedMs) return
        if (nowElapsed - lastLauncherInterceptElapsedMs < 900L) return

        val inBootOrResetGuard = nowElapsed < 150_000L ||
            com.example.cardreader.lan.SystemRebootAndBootBridge.hasPendingBootStraightIntoApp(applicationContext) ||
            com.example.cardreader.lan.SystemRebootAndBootBridge.isInPostResetGuardWindow()
        val cfg = AppConfigStore(applicationContext).load()
        val watchdogActive = cfg.kioskWatchdogEnabled && (com.example.cardreader.lan.SystemRebootAndBootBridge.isDefaultHomeApp(applicationContext) || cfg.hasCredentials)

        if (inBootOrResetGuard || watchdogActive) {
            lastLauncherInterceptElapsedMs = nowElapsed
            otaPollHandler.postDelayed({
                runCatching {
                    if (SystemClock.elapsedRealtime() >= AppStateHub.systemFlowPauseUntilElapsedMs) {
                        com.example.cardreader.lan.SystemRebootAndBootBridge.launchTargetActivityNow(this@CardReaderAccessibilityService)
                    }
                }
            }, 120L)
        }
    }

    override fun onInterrupt() = Unit

    override fun onDestroy() {
        runCatching {
            unregisterUnlockReceiverSafely()
            otaPollHandler.removeCallbacksAndMessages(null)
            if (instance === this) {
                instance = null
            }
            // Chỉ báo tắt nếu người dùng thực sự gạt TẮT trong Settings.Secure (chống báo mất Trợ năng giả khi Android bind lại dịch vụ)
            val stillEnabledInOs = isEnabledInSecureSettings(applicationContext)
            AppStateHub.setAccessibilityEnabledState(stillEnabledInOs, notify = true)
            runCatching { screenshotExecutor.shutdownNow() }
        }
        super.onDestroy()
    }

    /**
     * Chụp toàn bộ khung hình HDMI của Android TV Box (API 30+ / Android 11–15, bao gồm cả nhân GPU WebView `dontrahs.com`
     * và màn hình Cài đặt hệ thống Android TV khi App đang ở nền).
     * Tích hợp giới hạn nhịp đơn điệu `elapsedRealtime >= 950ms` để không bao giờ bị hệ điều hành từ chối bởi
     * `ERROR_TAKE_SCREENSHOT_INTERVAL_TIME_SHORT` và không phụ thuộc đồng hồ RTC năm 1970.
     */
    fun captureSystemScreenshotJpeg(
        maxWidth: Int = 960,
        quality: Int = 72,
        timeoutMs: Long = 1_600L,
    ): ByteArray? {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) return null
        val safeMaxW = maxWidth.coerceIn(320, 1920)
        val safeQuality = quality.coerceIn(35, 92)
        val nowElapsed = SystemClock.elapsedRealtime()
        val fastCached = cachedScreenshotJpeg
        if (fastCached != null && shouldReuseCachedA11yScreenshot(cachedScreenshotElapsedMs, nowElapsed, MIN_A11Y_SCREENSHOT_INTERVAL_MS)) {
            return fastCached
        }

        synchronized(screenshotLock) {
            val recheckNow = SystemClock.elapsedRealtime()
            val lockedCached = cachedScreenshotJpeg
            if (lockedCached != null && shouldReuseCachedA11yScreenshot(cachedScreenshotElapsedMs, recheckNow, MIN_A11Y_SCREENSHOT_INTERVAL_MS)) {
                return lockedCached
            }

            var capturedBytes: ByteArray? = null
            val latch = CountDownLatch(1)
            val invoked = runCatching {
                takeScreenshot(
                    Display.DEFAULT_DISPLAY,
                    screenshotExecutor,
                    object : TakeScreenshotCallback {
                        override fun onSuccess(screenshot: ScreenshotResult) {
                            try {
                                capturedBytes = encodeHardwareScreenshotToJpeg(screenshot, safeMaxW, safeQuality)
                            } finally {
                                latch.countDown()
                            }
                        }

                        override fun onFailure(errorCode: Int) {
                            latch.countDown()
                        }
                    },
                )
                true
            }.getOrDefault(false)

            if (invoked) {
                runCatching { latch.await(timeoutMs.coerceIn(500L, 3_000L), TimeUnit.MILLISECONDS) }
            }
            val fresh = capturedBytes
            if (fresh != null && fresh.isNotEmpty()) {
                cachedScreenshotJpeg = fresh
                cachedScreenshotElapsedMs = SystemClock.elapsedRealtime()
                return fresh
            }
            val fallbackCached = cachedScreenshotJpeg
            val afterElapsed = SystemClock.elapsedRealtime()
            return if (fallbackCached != null &&
                shouldReuseCachedA11yScreenshot(cachedScreenshotElapsedMs, afterElapsed, MAX_CACHED_SCREENSHOT_STALE_MS)
            ) {
                fallbackCached
            } else {
                null
            }
        }
    }

    private fun encodeHardwareScreenshotToJpeg(
        screenshot: ScreenshotResult,
        maxWidth: Int,
        jpegQuality: Int,
    ): ByteArray? {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) return null
        val hwBuffer = screenshot.hardwareBuffer
        var hwBmp: Bitmap? = null
        var swBmp: Bitmap? = null
        var scaledBmp: Bitmap? = null
        return try {
            hwBmp = Bitmap.wrapHardwareBuffer(hwBuffer, screenshot.colorSpace) ?: return null
            val srcW = hwBmp.width.takeIf { it > 0 } ?: return null
            val srcH = hwBmp.height.takeIf { it > 0 } ?: return null
            swBmp = hwBmp.copy(Bitmap.Config.ARGB_8888, false) ?: return null
            val (outW, outH) = AppStateHub.computeScaledScreenshotDimensions(srcW, srcH, maxWidth)
            val targetBmp = if (outW != srcW || outH != srcH) {
                Bitmap.createScaledBitmap(swBmp, outW, outH, true).also { scaledBmp = it }
            } else {
                swBmp
            }
            val out = ByteArrayOutputStream(48_000)
            targetBmp.compress(Bitmap.CompressFormat.JPEG, jpegQuality, out)
            out.toByteArray().takeIf { it.isNotEmpty() }
        } catch (_: Throwable) {
            null
        } finally {
            runCatching { scaledBmp?.recycle() }
            runCatching { swBmp?.recycle() }
            runCatching { hwBmp?.recycle() }
            runCatching { hwBuffer.close() }
        }
    }

    internal fun startArmedPolling() {
        otaPollHandler.removeCallbacks(otaPollRunnable)
        otaPollHandler.postDelayed(otaPollRunnable, 200L)
    }

    internal fun stopArmedPolling() {
        otaPollHandler.removeCallbacks(otaPollRunnable)
    }

    fun performSystemKey(rawKeyName: String): Boolean {
        val key = rawKeyName.trim().uppercase(Locale.ROOT)
        when (key) {
            "BACK" -> return performGlobalAction(GLOBAL_ACTION_BACK)
            "HOME" -> return performGlobalAction(GLOBAL_ACTION_HOME)
            "RECENTS" -> return performGlobalAction(GLOBAL_ACTION_RECENTS)
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            val globalDpad = when (key) {
                "UP", "DPAD_UP" -> GLOBAL_ACTION_DPAD_UP
                "DOWN", "DPAD_DOWN" -> GLOBAL_ACTION_DPAD_DOWN
                "LEFT", "DPAD_LEFT" -> GLOBAL_ACTION_DPAD_LEFT
                "RIGHT", "DPAD_RIGHT" -> GLOBAL_ACTION_DPAD_RIGHT
                "ENTER", "OK", "DPAD_CENTER" -> GLOBAL_ACTION_DPAD_CENTER
                else -> -1
            }
            if (globalDpad != -1 && performGlobalAction(globalDpad)) return true
        }
        if (key == "ENTER" || key == "OK" || key == "DPAD_CENTER") {
            val focused = rootInActiveWindow?.findFocus(AccessibilityNodeInfo.FOCUS_INPUT)
                ?: rootInActiveWindow?.findFocus(AccessibilityNodeInfo.FOCUS_ACCESSIBILITY)
            if (focused != null && clickNodeOrClickableParent(focused)) return true
        }
        return false
    }

    fun performSystemTapPixel(px: Float, py: Float): Boolean {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.N) return false
        val (w, h) = readDisplaySize()
        val safeX = px.coerceIn(1f, (w - 1).coerceAtLeast(1).toFloat())
        val safeY = py.coerceIn(1f, (h - 1).coerceAtLeast(1).toFloat())
        val path = Path().apply { moveTo(safeX, safeY) }
        val gesture = GestureDescription.Builder()
            .addStroke(GestureDescription.StrokeDescription(path, 0L, 50L))
            .build()
        return try {
            dispatchGesture(gesture, null, null)
        } catch (_: Throwable) {
            false
        }
    }

    fun performSystemTap(normX: Float, normY: Float): Boolean {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.N) return false
        val (w, h) = readDisplaySize()
        val x = (normX.coerceIn(0f, 1f) * w).coerceIn(1f, (w - 1).coerceAtLeast(1).toFloat())
        val y = (normY.coerceIn(0f, 1f) * h).coerceIn(1f, (h - 1).coerceAtLeast(1).toFloat())
        val path = Path().apply { moveTo(x, y) }
        val gesture = GestureDescription.Builder()
            .addStroke(GestureDescription.StrokeDescription(path, 0L, 50L))
            .build()
        return try {
            dispatchGesture(gesture, null, null)
        } catch (_: Throwable) {
            false
        }
    }

    private fun readDisplaySize(): Pair<Int, Int> {
        val wm = getSystemService(Context.WINDOW_SERVICE) as? WindowManager
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R && wm != null) {
            val b = wm.maximumWindowMetrics.bounds
            if (b.width() > 0 && b.height() > 0) return b.width() to b.height()
        }
        val dm = resources.displayMetrics
        @Suppress("DEPRECATION")
        val real = DisplayMetrics().also { wm?.defaultDisplay?.getRealMetrics(it) }
        val w = if (real.widthPixels > 0) real.widthPixels else dm.widthPixels.coerceAtLeast(1280)
        val h = if (real.heightPixels > 0) real.heightPixels else dm.heightPixels.coerceAtLeast(720)
        return w to h
    }

    private fun collectCandidateRoots(): List<AccessibilityNodeInfo> {
        val roots = ArrayList<AccessibilityNodeInfo>(4)
        runCatching {
            windows?.forEach { win ->
                win.root?.let { roots.add(it) }
            }
        }
        rootInActiveWindow?.let { active ->
            if (roots.none { it == active }) roots.add(0, active)
        }
        return roots
    }

    private fun tryAutoConfirmVerifiedSelfOta(activePackage: String) {
        val now = SystemClock.elapsedRealtime()
        if (now >= otaArmedUntilElapsedMs) return
        if (now - lastAutoClickElapsedMs < 750L) return

        val appLabelLower = otaExpectedLabel.lowercase(Locale.ROOT)
        val appPkgLower = packageName.lowercase(Locale.ROOT)

        for (root in collectCandidateRoots()) {
            val pkg = (root.packageName?.toString()?.ifBlank { activePackage } ?: activePackage).lowercase(Locale.ROOT)
            val isInstallerPkg = INSTALLER_PKG_HINTS.any { pkg.contains(it) }
            val isSettingsUnknownSource = pkg.contains("settings") &&
                windowContainsAnyText(root, listOf(appLabelLower, appPkgLower, "cardreader", "không rõ nguồn", "unknown apps", "nguồn này", "this source"))

            if (!isInstallerPkg && !isSettingsUnknownSource) continue

            if (isSettingsUnknownSource) {
                if (toggleAllowUnknownSourceSwitchIfPresent(root)) {
                    lastAutoClickElapsedMs = now
                    performGlobalAction(GLOBAL_ACTION_BACK)
                    AppStateHub.log("SUCCESS", "Trợ năng TV Box đã tự động bật quyền cài đặt cập nhật và quay lại cài ngay.")
                    return
                }
                continue
            }

            // Trên Android TV (Leanback PackageInstaller), đôi khi hộp thoại con chỉ hiển thị câu hỏi "Bạn có muốn cập nhật ứng dụng này?" kèm nút Cập nhật / Hủy
            val mentionsSelfOrUpdatePrompt = windowContainsAnyText(
                root,
                listOf(
                    appLabelLower,
                    appPkgLower,
                    "cardreader",
                    "đón trả",
                    "chấm công",
                    "điểm danh",
                    "paluzz",
                    "cập nhật ứng dụng",
                    "cài đặt ứng dụng",
                    "update this app",
                    "install this app",
                    "bản cập nhật"
                )
            )
            if (!mentionsSelfOrUpdatePrompt) continue

            val btn = findConfirmButton(root, POSITIVE_INSTALL_LABELS) ?: continue
            if (clickOrDpadConfirmNode(btn)) {
                lastAutoClickElapsedMs = now
                AppStateHub.log("SUCCESS", "Trợ năng TV Box đã tự động bấm 'Cập nhật' bỏ qua hộp thoại cài đặt không cần Remote.")
                return
            }
        }
    }

    private fun toggleAllowUnknownSourceSwitchIfPresent(root: AccessibilityNodeInfo): Boolean {
        val queue = ArrayDeque<AccessibilityNodeInfo>()
        queue.add(root)
        var visited = 0
        while (queue.isNotEmpty() && visited < 100) {
            val node = queue.removeFirst()
            visited++
            val cls = node.className?.toString()?.lowercase(Locale.ROOT).orEmpty()
            if ((cls.contains("switch") || cls.contains("checkbox") || node.isCheckable) && !node.isChecked && node.isEnabled) {
                if (clickNodeOrClickableParent(node)) return true
            }
            for (i in 0 until node.childCount) {
                node.getChild(i)?.let(queue::add)
            }
        }
        return false
    }

    private fun tryAutoConfirmOwnUsbReaderDialog(activePackage: String) {
        val now = SystemClock.elapsedRealtime()
        if (now - lastAutoClickElapsedMs < 1_500L) return
        val root = rootInActiveWindow ?: return
        val pkg = (root.packageName?.toString()?.ifBlank { activePackage } ?: activePackage).lowercase(Locale.ROOT)
        if (!pkg.contains("systemui")) return

        val appLabelLower = runCatching { getString(R.string.app_name).lowercase(Locale.ROOT) }.getOrDefault("cardreader")
        val hasOwnApp = windowContainsAnyText(root, listOf(appLabelLower, packageName.lowercase(Locale.ROOT), "cardreader"))
        val hasUsbKeyword = windowContainsAnyText(root, listOf("usb", "hid", "rfid", "reader"))
        if (!hasOwnApp || !hasUsbKeyword) return

        // Tích sẵn ô "Luôn mở / Always" nếu có trên hộp thoại cấp quyền USB
        checkAlwaysCheckboxIfPresent(root)
        val okBtn = findConfirmButton(root, setOf("ok", "đồng ý", "cho phép", "allow")) ?: return
        if (clickNodeOrClickableParent(okBtn)) {
            lastAutoClickElapsedMs = now
            AppStateHub.log("INFO", "Đã tự động xác nhận quyền kết nối đầu đọc thẻ USB cho CardReader.")
        }
    }

    private fun checkAlwaysCheckboxIfPresent(root: AccessibilityNodeInfo) {
        val queue = ArrayDeque<AccessibilityNodeInfo>()
        queue.add(root)
        var visited = 0
        while (queue.isNotEmpty() && visited < 80) {
            val node = queue.removeFirst()
            visited++
            val cls = node.className?.toString()?.lowercase(Locale.ROOT).orEmpty()
            if (cls.contains("checkbox") && !node.isChecked && node.isClickable && node.isEnabled) {
                node.performAction(AccessibilityNodeInfo.ACTION_CLICK)
                return
            }
            for (i in 0 until node.childCount) {
                node.getChild(i)?.let(queue::add)
            }
        }
    }

    private fun windowContainsAnyText(root: AccessibilityNodeInfo, keywordsLower: List<String>): Boolean {
        val validKeywords = keywordsLower.filter { it.isNotBlank() }
        if (validKeywords.isEmpty()) return false
        val queue = ArrayDeque<AccessibilityNodeInfo>()
        queue.add(root)
        var visited = 0
        while (queue.isNotEmpty() && visited < 120) {
            val node = queue.removeFirst()
            visited++
            val txt = node.text?.toString()?.lowercase(Locale.ROOT).orEmpty()
            val desc = node.contentDescription?.toString()?.lowercase(Locale.ROOT).orEmpty()
            if (validKeywords.any { txt.contains(it) || desc.contains(it) }) return true
            for (i in 0 until node.childCount) {
                node.getChild(i)?.let(queue::add)
            }
        }
        return false
    }

    private fun extractDirectOrChildLabel(node: AccessibilityNodeInfo, maxDepth: Int = 2): String {
        val direct = (node.text?.toString() ?: node.contentDescription?.toString()).orEmpty().trim()
        if (direct.isNotEmpty()) return direct
        if (maxDepth <= 0) return ""
        for (i in 0 until node.childCount) {
            val child = node.getChild(i) ?: continue
            val sub = extractDirectOrChildLabel(child, maxDepth - 1)
            if (sub.isNotEmpty()) return sub
        }
        return ""
    }

    private fun hasClickableOrFocusableAncestor(node: AccessibilityNodeInfo): Boolean {
        var cur: AccessibilityNodeInfo? = node
        var depth = 0
        while (cur != null && depth < 6) {
            if (cur.isEnabled && (cur.isClickable || cur.isFocusable)) return true
            cur = cur.parent
            depth++
        }
        return false
    }

    private fun findConfirmButton(root: AccessibilityNodeInfo, positiveLabels: Set<String>): AccessibilityNodeInfo? {
        for (id in CONFIRM_BUTTON_IDS) {
            val matches = runCatching { root.findAccessibilityNodeInfosByViewId(id) }.getOrNull().orEmpty()
            for (node in matches) {
                val label = extractDirectOrChildLabel(node).lowercase(Locale.ROOT)
                if (node.isEnabled && label !in NEGATIVE_LABELS && (label.isEmpty() || isPositiveLabelMatch(label, positiveLabels))) {
                    return node
                }
            }
        }
        val queue = ArrayDeque<AccessibilityNodeInfo>()
        queue.add(root)
        var visited = 0
        while (queue.isNotEmpty() && visited < 180) {
            val node = queue.removeFirst()
            visited++
            // Hỗ trợ cả Button chuẩn lẫn dòng GuidedAction của Android TV Leanback (LinearLayout clickable chứa TextView "Cập nhật" con bên trong)
            val ownLabel = (node.text?.toString() ?: node.contentDescription?.toString()).orEmpty().trim().lowercase(Locale.ROOT)
            if (node.isEnabled && ownLabel.isNotEmpty() && ownLabel !in NEGATIVE_LABELS &&
                isPositiveLabelMatch(ownLabel, positiveLabels) && hasClickableOrFocusableAncestor(node)
            ) {
                return node
            }
            for (i in 0 until node.childCount) {
                node.getChild(i)?.let(queue::add)
            }
        }
        return null
    }

    private fun clickNodeOrClickableParent(node: AccessibilityNodeInfo): Boolean {
        var cur: AccessibilityNodeInfo? = node
        var depth = 0
        while (cur != null && depth < 6) {
            if (cur.isClickable && cur.isEnabled) {
                if (cur.performAction(AccessibilityNodeInfo.ACTION_CLICK)) return true
            }
            cur = cur.parent
            depth++
        }
        return false
    }

    private fun clickOrDpadConfirmNode(node: AccessibilityNodeInfo): Boolean {
        if (clickNodeOrClickableParent(node)) return true
        var cur: AccessibilityNodeInfo? = node
        var depth = 0
        while (cur != null && depth < 6) {
            if (cur.isEnabled && cur.isFocusable) {
                cur.performAction(AccessibilityNodeInfo.ACTION_FOCUS)
                cur.performAction(AccessibilityNodeInfo.ACTION_ACCESSIBILITY_FOCUS)
                if (cur.performAction(AccessibilityNodeInfo.ACTION_CLICK)) return true
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU && performGlobalAction(GLOBAL_ACTION_DPAD_CENTER)) {
                    return true
                }
            }
            cur = cur.parent
            depth++
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
            val rect = android.graphics.Rect()
            node.getBoundsInScreen(rect)
            if (rect.width() > 4 && rect.height() > 4) {
                val (w, h) = readDisplaySize()
                if (w > 0 && h > 0 && performSystemTap(rect.exactCenterX() / w.toFloat(), rect.exactCenterY() / h.toFloat())) {
                    return true
                }
            }
        }
        return false
    }

    companion object {
        @Volatile
        var instance: CardReaderAccessibilityService? = null
            private set

        internal const val MIN_A11Y_SCREENSHOT_INTERVAL_MS = 950L
        internal const val MAX_CACHED_SCREENSHOT_STALE_MS = 3_500L

        internal fun shouldReuseCachedA11yScreenshot(
            lastCapturedElapsedMs: Long,
            nowElapsedMs: Long,
            windowMs: Long,
        ): Boolean {
            if (lastCapturedElapsedMs <= 0L || nowElapsedMs < lastCapturedElapsedMs) return false
            return (nowElapsedMs - lastCapturedElapsedMs) < windowMs
        }

        @Volatile
        private var otaArmedUntilElapsedMs: Long = 0L

        @Volatile
        private var otaExpectedLabel: String = "CardReader"

        @Volatile
        private var lastAutoClickElapsedMs: Long = 0L

        private val INSTALLER_PKG_HINTS = listOf(
            "packageinstaller",
            "apkinstaller",
            "permissioncontroller",
            "appinstaller",
            "installer",
        )

        private val CONFIRM_BUTTON_IDS = listOf(
            "com.android.packageinstaller:id/ok_button",
            "com.google.android.packageinstaller:id/ok_button",
            "com.android.permissioncontroller:id/continue_button",
            "com.google.android.permissioncontroller:id/continue_button",
            "android:id/button1",
            "com.android.packageinstaller:id/guidedactions_item_content",
            "com.google.android.packageinstaller:id/guidedactions_item_content",
            "com.miui.packageinstaller:id/install_btn",
        )

        private val POSITIVE_INSTALL_LABELS = setOf(
            "cài đặt",
            "cập nhật",
            "install",
            "update",
            "tiếp tục",
            "continue",
            "cài đặt ngay",
            "install anyway",
            "cài đặt bất chấp",
            "mở",
            "open",
            "cho phép",
            "allow",
            "đồng ý",
        )

        private val NEGATIVE_LABELS = setOf(
            "huỷ",
            "hủy",
            "cancel",
            "gỡ cài đặt",
            "uninstall",
            "dừng",
            "từ chối",
            "deny",
            "xong",
            "done",
        )

        internal fun isPositiveLabelMatch(rawLabel: String, positiveLabels: Set<String> = POSITIVE_INSTALL_LABELS): Boolean {
            val clean = rawLabel.trim().lowercase(Locale.ROOT)
            if (clean.isEmpty() || clean in NEGATIVE_LABELS) return false
            if (clean in positiveLabels) return true
            return positiveLabels.any { pos ->
                pos.length >= 4 && (clean == pos || clean.startsWith("$pos ") || clean.endsWith(" $pos"))
            }
        }

        fun armSelfOtaAutoConfirm(context: Context, durationMs: Long = 90_000L) {
            otaExpectedLabel = runCatching { context.getString(R.string.app_name).trim() }.getOrDefault("CardReader")
            otaArmedUntilElapsedMs = SystemClock.elapsedRealtime() + durationMs.coerceIn(15_000L, 180_000L)
            instance?.startArmedPolling()
        }

        fun disarmSelfOtaAutoConfirm() {
            otaArmedUntilElapsedMs = 0L
            instance?.stopArmedPolling()
        }

        fun getActiveInstance(): CardReaderAccessibilityService? = instance

        private val SYSTEM_SAFE_NON_LAUNCHER_HINTS = listOf(
            "settings",
            "permissioncontroller",
            "packageinstaller",
            "apkinstaller",
            "appinstaller",
            "systemui",
            "inputmethod",
            "keyboard",
            "latinime",
            "gboard",
            "webview",
            "com.edusing.chamcongtvbox",
        )

        private val EXTERNAL_HOME_LAUNCHER_HINTS = listOf(
            "tvlauncher",
            "leanbacklauncher",
            "launcherx",
            "mboxlauncher",
            "tvdlauncher",
            "atvlauncher",
            "homelauncher",
            "launcher2",
            "launcher3",
            "trebuchet",
            "quickstep",
            "miui.home",
            "oppo.launcher",
            "coloros.launcher",
            "rockchips.mediacenter",
            "droidlogic",
            ".launcher",
            "launcher.",
        )

        internal fun isLikelyExternalHomeLauncherPackage(rawPkg: String): Boolean {
            val clean = rawPkg.trim().lowercase(Locale.ROOT)
            if (clean.isEmpty()) return false
            if (SYSTEM_SAFE_NON_LAUNCHER_HINTS.any { clean.contains(it) }) return false
            return EXTERNAL_HOME_LAUNCHER_HINTS.any { clean.contains(it) } || clean.endsWith("launcher")
        }

        internal fun matchesAccessibilityComponentList(
            packageName: String,
            serviceClassName: String,
            enabledServicesRaw: String,
            accessibilityEnabledInt: Int = 1,
        ): Boolean {
            if (accessibilityEnabledInt == 0) return false
            if (enabledServicesRaw.isBlank()) return false
            val full = "$packageName/$serviceClassName"
            val shortRel = if (serviceClassName.startsWith("$packageName.")) {
                "$packageName/${serviceClassName.removePrefix(packageName)}"
            } else {
                full
            }
            return enabledServicesRaw.split(':')
                .map { it.trim() }
                .filter { it.isNotEmpty() }
                .any { token ->
                    token.equals(full, ignoreCase = true) ||
                        token.equals(shortRel, ignoreCase = true) ||
                        (token.startsWith("$packageName/", ignoreCase = true) &&
                            token.endsWith(serviceClassName.substringAfterLast('.'), ignoreCase = true))
                }
        }

        fun isEnabledInSecureSettings(context: Context): Boolean = try {
            val raw = Settings.Secure.getString(context.contentResolver, Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES).orEmpty()
            val masterOn = runCatching {
                Settings.Secure.getInt(context.contentResolver, Settings.Secure.ACCESSIBILITY_ENABLED, 1)
            }.getOrDefault(1)
            matchesAccessibilityComponentList(
                packageName = context.packageName,
                serviceClassName = CardReaderAccessibilityService::class.java.name,
                enabledServicesRaw = raw,
                accessibilityEnabledInt = masterOn,
            )
        } catch (_: Throwable) {
            false
        }

        fun isEnabled(context: Context): Boolean {
            if (instance != null) return true
            return isEnabledInSecureSettings(context)
        }

        internal fun isStubSettingsActivityName(className: String?): Boolean {
            val clean = className?.trim().orEmpty()
            return clean.isEmpty() || clean.contains("Stub", ignoreCase = true)
        }

        internal fun isRealResolvableActivity(pm: android.content.pm.PackageManager, intent: Intent): Boolean = runCatching {
            val resolved = pm.resolveActivity(intent, android.content.pm.PackageManager.MATCH_DEFAULT_ONLY)
                ?: pm.resolveActivity(intent, 0)
                ?: return@runCatching false
            val info = resolved.activityInfo ?: return@runCatching false
            info.enabled && !isStubSettingsActivityName(info.name)
        }.getOrDefault(false)

        internal fun detectIsTvDevice(context: Context): Boolean = runCatching {
            val pm = context.packageManager
            val uiMode = context.resources.configuration.uiMode and android.content.res.Configuration.UI_MODE_TYPE_MASK
            uiMode == android.content.res.Configuration.UI_MODE_TYPE_TELEVISION ||
                pm.hasSystemFeature(android.content.pm.PackageManager.FEATURE_LEANBACK) ||
                pm.hasSystemFeature("android.software.leanback_only")
        }.getOrDefault(false)

        internal fun unwrapHostActivity(context: Context?): android.app.Activity? {
            var cur = context
            var hops = 0
            while (cur != null && hops < 12) {
                if (cur is android.app.Activity) {
                    return cur.takeIf { !it.isFinishing && !it.isDestroyed }
                }
                cur = (cur as? android.content.ContextWrapper)?.baseContext
                hops++
            }
            return AppStateHub.getActiveActivity()?.takeIf { !it.isFinishing && !it.isDestroyed }
        }

        internal data class SettingsTargetSpec(
            val action: String? = null,
            val targetPackage: String? = null,
            val targetClass: String? = null,
            val fragmentArgComponent: String? = null,
        )

        internal fun buildAccessibilitySettingsTargetSpecs(
            packageName: String,
            serviceClassName: String,
            isTvDevice: Boolean,
        ): List<SettingsTargetSpec> {
            val specs = ArrayList<SettingsTargetSpec>(5)
            if (!isTvDevice) {
                specs += SettingsTargetSpec(
                    action = Settings.ACTION_ACCESSIBILITY_SETTINGS,
                    fragmentArgComponent = "$packageName/$serviceClassName",
                )
            }
            // Trên TV Box (FEATURE_LEANBACK / Allwinner HL2.0 Z3 Android 15): TUYỆT ĐỐI KHÔNG đính kèm :settings:fragment_args_key
            // ở lần gọi đầu vì com.android.tv.settings mở lên rồi tự finish() đóng ngay trong 0ms mà không ném Exception!
            specs += SettingsTargetSpec(action = Settings.ACTION_ACCESSIBILITY_SETTINGS)
            specs += SettingsTargetSpec(
                targetPackage = "com.android.tv.settings",
                targetClass = "com.android.tv.settings.accessibility.AccessibilityActivity",
            )
            specs += SettingsTargetSpec(
                action = Settings.ACTION_ACCESSIBILITY_SETTINGS,
                targetPackage = "com.android.tv.settings",
            )
            specs += SettingsTargetSpec(
                targetPackage = "com.android.tv.settings",
                targetClass = "com.android.tv.settings.MainSettings",
            )
            return specs
        }

        internal fun buildAccessibilitySettingsFallbackIntents(
            packageName: String,
            serviceClassName: String,
            isTvDevice: Boolean,
        ): List<Intent> = buildAccessibilitySettingsTargetSpecs(packageName, serviceClassName, isTvDevice).map { spec ->
            val intent = if (spec.action != null) Intent(spec.action) else Intent()
            if (spec.targetPackage != null && spec.targetClass != null) {
                intent.component = ComponentName(spec.targetPackage, spec.targetClass)
            } else if (spec.targetPackage != null) {
                intent.setPackage(spec.targetPackage)
            }
            if (spec.fragmentArgComponent != null) {
                intent.putExtra(":settings:fragment_args_key", spec.fragmentArgComponent)
                val b = android.os.Bundle().apply { putString(":settings:fragment_args_key", spec.fragmentArgComponent) }
                intent.putExtra(":settings:show_fragment_args", b)
            }
            intent
        }

        fun canResolveAccessibilityOrTvSettings(context: Context): Boolean {
            val pm = context.packageManager
            val isTv = detectIsTvDevice(context)
            val candidates = buildAccessibilitySettingsFallbackIntents(
                packageName = context.packageName,
                serviceClassName = CardReaderAccessibilityService::class.java.name,
                isTvDevice = isTv,
            )
            if (candidates.any { isRealResolvableActivity(pm, it) }) return true
            val tvLaunch = runCatching { pm.getLaunchIntentForPackage("com.android.tv.settings") }.getOrNull()
            if (tvLaunch != null && isRealResolvableActivity(pm, tvLaunch)) return true
            val aospLaunch = runCatching { pm.getLaunchIntentForPackage("com.android.settings") }.getOrNull()
            return aospLaunch != null && isRealResolvableActivity(pm, aospLaunch)
        }

        fun openSettings(context: Context): Boolean {
            val pm = context.packageManager
            val hostAct = unwrapHostActivity(context)
            val launchCtx: Context = hostAct ?: context
            val isTv = detectIsTvDevice(launchCtx)
            val candidates = ArrayList<Intent>(8).apply {
                addAll(
                    buildAccessibilitySettingsFallbackIntents(
                        packageName = launchCtx.packageName,
                        serviceClassName = CardReaderAccessibilityService::class.java.name,
                        isTvDevice = isTv,
                    )
                )
                runCatching { pm.getLaunchIntentForPackage("com.android.tv.settings") }.getOrNull()?.let(::add)
                runCatching { pm.getLaunchIntentForPackage("com.android.settings") }.getOrNull()?.let(::add)
                add(Intent(Settings.ACTION_SETTINGS))
            }
            for (candidate in candidates) {
                if (!isRealResolvableActivity(pm, candidate)) continue
                val toStart = Intent(candidate).apply {
                    if (launchCtx !is android.app.Activity) {
                        addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                    }
                }
                if (runCatching { launchCtx.startActivity(toStart); true }.getOrDefault(false)) {
                    return true
                }
            }
            return false
        }
    }
}
