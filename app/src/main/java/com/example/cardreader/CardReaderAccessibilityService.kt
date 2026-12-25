package com.example.cardreader

import android.accessibilityservice.AccessibilityService
import android.accessibilityservice.GestureDescription
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.graphics.Path
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.provider.Settings
import android.util.DisplayMetrics
import android.view.WindowManager
import android.view.accessibility.AccessibilityEvent
import android.view.accessibility.AccessibilityNodeInfo
import com.example.cardreader.lan.AppStateHub
import java.util.Locale

/**
 * Dịch vụ Trợ năng (`AccessibilityService`) vận hành 24/7 không chạm cho Android TV Box Đón Trả:
 * 1. Tự động bấm xác nhận "Cài đặt / Cập nhật" cho gói OTA chính chủ trong cửa sổ 90 giây sau khi đã kiểm tra SHA-256.
 * 2. Tự động bấm "OK" khi hệ thống Android hỏi quyền truy cập đầu đọc thẻ USB RFID của chính ứng dụng CardReader.
 * 3. Cho phép Web Tổng (:9090) điều khiển phím D-Pad / Back / Home và chạm tọa độ ngay cả khi màn hình đang ở ngoài ứng dụng.
 */
class CardReaderAccessibilityService : AccessibilityService() {

    private val otaPollHandler = Handler(Looper.getMainLooper())
    private val otaPollRunnable = object : Runnable {
        override fun run() {
            if (SystemClock.elapsedRealtime() >= otaArmedUntilElapsedMs) return
            tryAutoConfirmVerifiedSelfOta("")
            if (SystemClock.elapsedRealtime() < otaArmedUntilElapsedMs) {
                otaPollHandler.postDelayed(this, 240L)
            }
        }
    }

    override fun onServiceConnected() {
        super.onServiceConnected()
        instance = this
        AppStateHub.setAccessibilityEnabledState(true, notify = true)
        AppStateHub.log("SUCCESS", "Trợ năng Điều khiển từ xa & Tự cài OTA không chạm đã sẵn sàng.")
        if (SystemClock.elapsedRealtime() < otaArmedUntilElapsedMs) {
            startArmedPolling()
        }
        // Nếu người dùng vừa bấm "Bật Trợ năng (1 bước)" từ trong App và gạt Bật xong, tự động quay thẳng về App ngay lập tức!
        if (com.example.cardreader.lan.SystemRebootAndBootBridge.consumePendingReturnOnAccessibilityConnected()) {
            otaPollHandler.postDelayed({
                runCatching {
                    com.example.cardreader.lan.SystemRebootAndBootBridge.launchTargetActivityNow(applicationContext)
                }
            }, 350L)
            return
        }
        // Kích hoạt sớm ngay khi SystemUI vừa khởi chạy sau khi bật nguồn TV Box (vào thẳng App nhanh hơn BOOT_COMPLETED 15–25s)
        if (SystemClock.elapsedRealtime() < 180_000L ||
            com.example.cardreader.lan.SystemRebootAndBootBridge.hasPendingBootStraightIntoApp(applicationContext)
        ) {
            runCatching {
                if (KioskReliabilityPolicy.isCredentialStorageUnlocked(applicationContext)) {
                    LanControlService.ensureStarted(applicationContext)
                    com.example.cardreader.lan.SystemRebootAndBootBridge.launchTargetActivityNow(applicationContext)
                    com.example.cardreader.lan.SystemRebootAndBootBridge.runPostBootForegroundBurst(applicationContext)
                }
            }
        }
    }

    override fun onAccessibilityEvent(event: AccessibilityEvent?) {
        val pkg = event?.packageName?.toString().orEmpty()
        tryAutoConfirmVerifiedSelfOta(pkg)
        tryAutoConfirmOwnUsbReaderDialog(pkg)
        com.example.cardreader.lan.SystemRebootAndBootBridge.tryAutoClickPowerMenuRebootIfArmed(this)
    }

    override fun onInterrupt() = Unit

    override fun onDestroy() {
        otaPollHandler.removeCallbacksAndMessages(null)
        if (instance === this) {
            instance = null
        }
        AppStateHub.setAccessibilityEnabledState(false, notify = true)
        super.onDestroy()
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

        fun isEnabled(context: Context): Boolean {
            if (instance != null) return true
            return try {
                val expected = ComponentName(context.packageName, CardReaderAccessibilityService::class.java.name).flattenToString()
                val shortExpected = "${context.packageName}/${CardReaderAccessibilityService::class.java.name}"
                val raw = Settings.Secure.getString(context.contentResolver, Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES).orEmpty()
                raw.split(':').any { it.equals(expected, ignoreCase = true) || it.equals(shortExpected, ignoreCase = true) }
            } catch (_: Throwable) {
                false
            }
        }

        fun openSettings(context: Context): Boolean = try {
            val comp = ComponentName(context.packageName, CardReaderAccessibilityService::class.java.name).flattenToString()
            val intent = Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS).apply {
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                putExtra(":settings:fragment_args_key", comp)
                val b = android.os.Bundle().apply { putString(":settings:fragment_args_key", comp) }
                putExtra(":settings:show_fragment_args", b)
            }
            context.startActivity(intent)
            true
        } catch (_: Throwable) {
            try {
                context.startActivity(Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
                true
            } catch (_: Throwable) {
                false
            }
        }
    }
}
