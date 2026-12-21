package com.example.cardreader

import android.accessibilityservice.AccessibilityService
import android.accessibilityservice.GestureDescription
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.graphics.Path
import android.os.Build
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

    override fun onServiceConnected() {
        super.onServiceConnected()
        instance = this
        AppStateHub.log("SUCCESS", "Trợ năng Điều khiển từ xa & Tự cài OTA không chạm đã sẵn sàng.")
    }

    override fun onAccessibilityEvent(event: AccessibilityEvent?) {
        val pkg = event?.packageName?.toString().orEmpty()
        tryAutoConfirmVerifiedSelfOta(pkg)
        tryAutoConfirmOwnUsbReaderDialog(pkg)
    }

    override fun onInterrupt() = Unit

    override fun onDestroy() {
        if (instance === this) {
            instance = null
        }
        super.onDestroy()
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

    private fun tryAutoConfirmVerifiedSelfOta(activePackage: String) {
        val now = SystemClock.elapsedRealtime()
        if (now >= otaArmedUntilElapsedMs) return
        if (now - lastAutoClickElapsedMs < 1_100L) return

        val root = rootInActiveWindow ?: return
        val pkg = (root.packageName?.toString()?.ifBlank { activePackage } ?: activePackage).lowercase(Locale.ROOT)
        if (!pkg.contains("packageinstaller") && !pkg.contains("apkinstaller")) return

        val appLabelLower = otaExpectedLabel.lowercase(Locale.ROOT)
        val appPkgLower = packageName.lowercase(Locale.ROOT)
        if (!windowContainsAnyText(root, listOf(appLabelLower, appPkgLower, "cardreader", "đón trả"))) return

        val btn = findConfirmButton(root, POSITIVE_INSTALL_LABELS) ?: return
        if (clickNodeOrClickableParent(btn)) {
            lastAutoClickElapsedMs = now
            AppStateHub.log("SUCCESS", "Trợ năng TV Box đã tự động xác nhận cài đặt bản cập nhật OTA không chạm.")
        }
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

    private fun findConfirmButton(root: AccessibilityNodeInfo, positiveLabels: Set<String>): AccessibilityNodeInfo? {
        for (id in CONFIRM_BUTTON_IDS) {
            val matches = runCatching { root.findAccessibilityNodeInfosByViewId(id) }.getOrNull().orEmpty()
            for (node in matches) {
                val label = node.text?.toString()?.trim()?.lowercase(Locale.ROOT).orEmpty()
                if (node.isEnabled && label !in NEGATIVE_LABELS && (label.isEmpty() || positiveLabels.any { label == it || label.startsWith(it) })) {
                    return node
                }
            }
        }
        val queue = ArrayDeque<AccessibilityNodeInfo>()
        queue.add(root)
        var visited = 0
        while (queue.isNotEmpty() && visited < 140) {
            val node = queue.removeFirst()
            visited++
            val cls = node.className?.toString()?.lowercase(Locale.ROOT).orEmpty()
            val label = (node.text?.toString() ?: node.contentDescription?.toString()).orEmpty().trim().lowercase(Locale.ROOT)
            val isButton = cls.contains("button") || node.isClickable
            if (node.isEnabled && isButton && label.isNotEmpty() && label !in NEGATIVE_LABELS && label in positiveLabels) {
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
        while (cur != null && depth < 4) {
            if (cur.isClickable && cur.isEnabled) {
                if (cur.performAction(AccessibilityNodeInfo.ACTION_CLICK)) return true
            }
            cur = cur.parent
            depth++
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

        private val CONFIRM_BUTTON_IDS = listOf(
            "com.android.packageinstaller:id/ok_button",
            "com.google.android.packageinstaller:id/ok_button",
            "android:id/button1",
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
        )

        fun armSelfOtaAutoConfirm(context: Context, durationMs: Long = 90_000L) {
            otaExpectedLabel = runCatching { context.getString(R.string.app_name).trim() }.getOrDefault("CardReader")
            otaArmedUntilElapsedMs = SystemClock.elapsedRealtime() + durationMs.coerceIn(15_000L, 180_000L)
        }

        fun disarmSelfOtaAutoConfirm() {
            otaArmedUntilElapsedMs = 0L
        }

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
            context.startActivity(Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
            true
        } catch (_: Throwable) {
            false
        }
    }
}
