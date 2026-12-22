package com.example.cardreader.lan

import android.accessibilityservice.AccessibilityService
import android.app.Activity
import android.app.AlarmManager
import android.app.KeyguardManager
import android.app.PendingIntent
import android.app.admin.DevicePolicyManager
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import android.os.SystemClock
import android.provider.Settings
import android.view.WindowManager
import android.view.accessibility.AccessibilityNodeInfo
import com.example.cardreader.BootReceiver
import com.example.cardreader.CardReaderAccessibilityService
import com.example.cardreader.CardReaderApp
import com.example.cardreader.CardReaderDeviceAdminReceiver
import com.example.cardreader.MainActivity
import com.example.cardreader.WebViewActivity
import java.io.File
import java.util.Locale
import java.util.concurrent.TimeUnit
import kotlin.system.exitProcess

/**
 * Cầu nối can thiệp hệ thống Android TV Box cho ứng dụng Quẹt Thẻ (`CardReader`):
 * 1. **Reset / Khởi động lại từ xa đa tầng**: Device Owner `dpm.reboot` -> Root `su` -> `PowerManager` -> Trợ năng Power Menu -> Cold Alarm Restart.
 * 2. **Vào thẳng màn hình Đón Trả / Điểm Danh ngay khi vừa lên nguồn**:
 *    - Cờ Direct-Boot Protected Storage (`createDeviceProtectedStorageContext()`).
 *    - Khóa App làm Màn hình chính hệ thống (`TvHomeLauncherAlias` qua `addPersistentPreferredActivity` hoặc `cmd package set-home-activity`).
 *    - Tắt màn hình khóa Keyguard + 5 đợt gọi tiền cảnh liên hoàn (0s..20s) để Launcher TV không bao giờ đè lên App.
 */
object SystemRebootAndBootBridge {

    private const val DIRECT_BOOT_PREFS = "cardreader_direct_boot_guard"
    private const val KEY_FORCE_DIRECT_OPEN = "force_direct_open_after_boot"
    private const val KEY_LOCK_SYSTEM_HOME = "lock_system_home_after_boot"
    private const val KEY_REQUESTED_AT_MS = "requested_at_epoch_ms"
    const val TV_HOME_ALIAS_CLASS = "com.example.cardreader.TvHomeLauncherAlias"

    private val SU_CANDIDATES = listOf(
        "/system/xbin/su",
        "/system/bin/su",
        "/sbin/su",
        "/vendor/bin/su",
        "/product/bin/su",
        "/su/bin/su",
        "/system/su/bin/su",
        "su",
    )

    @Volatile
    private var powerMenuRebootArmedUntilElapsedMs: Long = 0L

    @Volatile
    private var lastPowerMenuClickElapsedMs: Long = 0L

    private val mainHandler: Handler? by lazy {
        runCatching { Looper.getMainLooper()?.let(::Handler) }.getOrNull()
    }

    private val powerMenuPollRunnable = object : Runnable {
        override fun run() {
            if (!isPowerMenuRebootArmed()) return
            val svc = CardReaderAccessibilityService.getActiveInstance()
            if (svc != null) {
                tryAutoClickPowerMenuRebootIfArmed(svc)
            }
            if (isPowerMenuRebootArmed()) {
                mainHandler?.postDelayed(this, 220L)
            }
        }
    }

    private val REBOOT_POSITIVE_LABELS = listOf(
        "khởi động lại",
        "khoi dong lai",
        "restart",
        "reboot",
        "reset",
    )

    private val REBOOT_CONFIRM_LABELS = setOf(
        "ok",
        "đồng ý",
        "dong y",
        "xác nhận",
        "xac nhan",
        "có",
        "yes",
    )

    private val REBOOT_FORBIDDEN_LABELS = listOf(
        "tắt nguồn",
        "tat nguon",
        "power off",
        "shut down",
        "shutdown",
        "khôi phục cài đặt gốc",
        "factory",
        "xóa dữ liệu",
        "wipe",
        "chế độ an toàn",
        "safe mode",
        "huỷ",
        "hủy",
        "cancel",
    )

    internal fun isRebootMenuPositiveLabel(rawText: String): Boolean {
        val clean = rawText.trim().lowercase(Locale.ROOT)
        if (clean.isEmpty() || clean.length > 48) return false
        if (REBOOT_FORBIDDEN_LABELS.any { clean.contains(it) }) return false
        return REBOOT_POSITIVE_LABELS.any { kw ->
            clean == kw || clean.startsWith("$kw ") || clean.endsWith(" $kw") || clean.contains(kw)
        }
    }

    internal fun isRebootConfirmDialogLabel(rawText: String, windowHasRebootContext: Boolean): Boolean {
        if (!windowHasRebootContext) return false
        val clean = rawText.trim().lowercase(Locale.ROOT)
        if (clean.isEmpty() || REBOOT_FORBIDDEN_LABELS.any { clean.contains(it) }) return false
        return clean in REBOOT_CONFIRM_LABELS || isRebootMenuPositiveLabel(clean)
    }

    private fun protectedContext(context: Context): Context {
        val appCtx = context.applicationContext
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
            runCatching { appCtx.createDeviceProtectedStorageContext() }.getOrNull() ?: appCtx
        } else {
            appCtx
        }
    }

    fun markPendingBootStraightIntoApp(context: Context, lockSystemHome: Boolean) {
        runCatching {
            protectedContext(context)
                .getSharedPreferences(DIRECT_BOOT_PREFS, Context.MODE_PRIVATE)
                .edit()
                .putBoolean(KEY_FORCE_DIRECT_OPEN, true)
                .putBoolean(KEY_LOCK_SYSTEM_HOME, lockSystemHome)
                .putLong(KEY_REQUESTED_AT_MS, System.currentTimeMillis())
                .commit()
        }
    }

    fun hasPendingBootStraightIntoApp(context: Context): Boolean = runCatching {
        protectedContext(context)
            .getSharedPreferences(DIRECT_BOOT_PREFS, Context.MODE_PRIVATE)
            .getBoolean(KEY_FORCE_DIRECT_OPEN, false)
    }.getOrDefault(false)

    fun consumePendingBootStraightIntoApp(context: Context): Boolean = runCatching {
        val prefs = protectedContext(context).getSharedPreferences(DIRECT_BOOT_PREFS, Context.MODE_PRIVATE)
        val wasSet = prefs.getBoolean(KEY_FORCE_DIRECT_OPEN, false)
        if (wasSet) {
            prefs.edit().putBoolean(KEY_FORCE_DIRECT_OPEN, false).apply()
        }
        wasSet
    }.getOrDefault(false)

    fun isTvHomeAliasEnabled(context: Context): Boolean = runCatching {
        val comp = ComponentName(context.packageName, TV_HOME_ALIAS_CLASS)
        context.packageManager.getComponentEnabledSetting(comp) == PackageManager.COMPONENT_ENABLED_STATE_ENABLED
    }.getOrDefault(false)

    private fun isDeviceOwner(context: Context): Boolean = runCatching {
        val dpm = context.getSystemService(Context.DEVICE_POLICY_SERVICE) as? DevicePolicyManager
        dpm?.isDeviceOwnerApp(context.packageName) == true
    }.getOrDefault(false)

    private fun runRootCommand(script: String, timeoutSec: Long = 5L, requireToken: String? = null): Boolean {
        for (suBin in SU_CANDIDATES) {
            if (suBin.startsWith("/") && !runCatching { File(suBin).exists() }.getOrDefault(false)) continue
            val invocations = listOf<Pair<Array<String>, String?>>(
                arrayOf(suBin, "0", "sh", "-c", script) to null,
                arrayOf(suBin, "-c", script) to null,
                arrayOf(suBin) to "$script\nexit\n",
            )
            for ((cmdArr, stdinPayload) in invocations) {
                var proc: Process? = null
                try {
                    proc = Runtime.getRuntime().exec(cmdArr)
                    if (stdinPayload != null) {
                        proc.outputStream.use { out ->
                            out.write(stdinPayload.toByteArray(Charsets.UTF_8))
                            out.flush()
                        }
                    } else {
                        runCatching { proc.outputStream.close() }
                    }
                    val finished = proc.waitFor(timeoutSec, TimeUnit.SECONDS)
                    if (!finished) {
                        proc.destroyForcibly()
                        continue
                    }
                    if (proc.exitValue() == 0) {
                        if (requireToken == null) return true
                        val stdout = runCatching { proc.inputStream.bufferedReader(Charsets.UTF_8).readText() }.getOrDefault("")
                        if (stdout.contains(requireToken)) return true
                    }
                } catch (_: Throwable) {
                } finally {
                    runCatching { proc?.destroy() }
                }
            }
        }
        return false
    }

    private fun hasRootSu(): Boolean = runRootCommand("id", timeoutSec = 2L, requireToken = "uid=0")

    fun detectRebootCapabilityMode(context: Context): String {
        val appCtx = context.applicationContext
        if (isDeviceOwner(appCtx)) return "DEVICE_OWNER_OS_REBOOT"
        if (hasRootSu()) return "ROOT_OS_REBOOT"
        if (CardReaderAccessibilityService.isEnabled(appCtx)) return "ACCESSIBILITY_POWER_REBOOT"
        return "APP_COLD_RESTART"
    }

    fun applyWakeAndDismissKeyguard(activity: Activity) {
        runCatching {
            activity.window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O_MR1) {
                activity.setShowWhenLocked(true)
                activity.setTurnScreenOn(true)
            } else {
                @Suppress("DEPRECATION")
                activity.window.addFlags(
                    WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED or
                        WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON or
                        WindowManager.LayoutParams.FLAG_DISMISS_KEYGUARD
                )
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                val km = activity.getSystemService(Context.KEYGUARD_SERVICE) as? KeyguardManager
                km?.requestDismissKeyguard(activity, null)
            }
        }
    }

    fun setSystemHomeKioskMode(
        context: Context,
        enabled: Boolean,
        allowInteractivePrompt: Boolean = false,
    ): CommandResult {
        val appCtx = context.applicationContext
        val pkg = appCtx.packageName
        val homeComp = ComponentName(pkg, TV_HOME_ALIAS_CLASS)
        val adminComp = ComponentName(pkg, CardReaderDeviceAdminReceiver::class.java.name)

        runCatching {
            val state = if (enabled) PackageManager.COMPONENT_ENABLED_STATE_ENABLED else PackageManager.COMPONENT_ENABLED_STATE_DISABLED
            appCtx.packageManager.setComponentEnabledSetting(homeComp, state, PackageManager.DONT_KILL_APP)
        }

        if (isDeviceOwner(appCtx)) {
            runCatching {
                val dpm = appCtx.getSystemService(Context.DEVICE_POLICY_SERVICE) as? DevicePolicyManager
                if (dpm != null) {
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                        dpm.setKeyguardDisabled(adminComp, true)
                    }
                    dpm.clearPackagePersistentPreferredActivities(adminComp, pkg)
                    if (enabled) {
                        val filter = IntentFilter(Intent.ACTION_MAIN).apply {
                            addCategory(Intent.CATEGORY_HOME)
                            addCategory(Intent.CATEGORY_DEFAULT)
                        }
                        dpm.addPersistentPreferredActivity(adminComp, filter, homeComp)
                        dpm.setGlobalSetting(adminComp, Settings.Global.STAY_ON_WHILE_PLUGGED_IN, "7")
                    }
                }
            }
            return CommandResult(
                ok = true,
                message = if (enabled) "Đã khóa ứng dụng làm Màn hình chính hệ thống (Device Owner) — khởi động máy sẽ vào thẳng App." else "Đã mở khóa Màn hình chính hệ thống về mặc định Android TV."
            )
        }

        if (hasRootSu()) {
            val script = if (enabled) {
                buildString {
                    append("pm enable $pkg/$TV_HOME_ALIAS_CLASS >/dev/null 2>&1; ")
                    append("(cmd package set-home-activity $pkg/$TV_HOME_ALIAS_CLASS || pm set-home-activity $pkg/$TV_HOME_ALIAS_CLASS) >/dev/null 2>&1; ")
                    append("locksettings set-disabled true >/dev/null 2>&1; wm dismiss-keyguard >/dev/null 2>&1; ")
                    append("appops set $pkg SYSTEM_ALERT_WINDOW allow >/dev/null 2>&1; ")
                    append("dumpsys deviceidle whitelist +$pkg >/dev/null 2>&1; ")
                    append("svc power stayon true >/dev/null 2>&1; settings put global stay_on_while_plugged_in 7 >/dev/null 2>&1")
                }
            } else {
                "pm disable $pkg/$TV_HOME_ALIAS_CLASS >/dev/null 2>&1"
            }
            runRootCommand(script, timeoutSec = 6L)
            return CommandResult(
                ok = true,
                message = if (enabled) "Đã can thiệp hệ thống (Root) đặt App làm Màn hình chính TV Box & tắt khóa màn hình — khởi động lại sẽ vào thẳng App." else "Đã gỡ chế độ Màn hình chính hệ thống, trả lại Launcher gốc của TV Box."
            )
        }

        if (enabled && allowInteractivePrompt) {
            runCatching {
                appCtx.startActivity(Intent(Settings.ACTION_HOME_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
            }
            return CommandResult(ok = true, message = "Đã bật chế độ Màn hình chính TV Box và mở bảng chọn trên TV.")
        }
        return CommandResult(
            ok = true,
            message = if (enabled) "Đã bật cờ Màn hình chính TV Box để ưu tiên tự mở thẳng App sau khi khởi động." else "Đã tắt chế độ Màn hình chính TV Box."
        )
    }

    fun requestRemoteSystemReboot(
        context: Context,
        deviceName: String,
        lockSystemHome: Boolean = true,
        delayMs: Long = 850L,
    ): CommandResult {
        val appCtx = context.applicationContext
        markPendingBootStraightIntoApp(appCtx, lockSystemHome)
        if (lockSystemHome) {
            setSystemHomeKioskMode(appCtx, enabled = true, allowInteractivePrompt = false)
        }
        val tier = detectRebootCapabilityMode(appCtx)

        Thread {
            runCatching { Thread.sleep(delayMs.coerceIn(250L, 4_000L)) }
            executeRebootTierChainNow(appCtx)
        }.apply {
            name = "CardReader-System-Reboot"
            isDaemon = true
            start()
        }

        val homeNote = if (lockSystemHome) " & khóa vào thẳng App" else " & tự mở thẳng App"
        val msg = when (tier) {
            "DEVICE_OWNER_OS_REBOOT" -> "Đang khởi động lại cứng hệ điều hành TV Box $deviceName (Device Owner)$homeNote..."
            "ROOT_OS_REBOOT" -> "Đang khởi động lại cứng hệ điều hành TV Box $deviceName (Root Hệ thống)$homeNote..."
            "ACCESSIBILITY_POWER_REBOOT" -> "Đang kích hoạt khởi động lại hệ thống TV Box $deviceName qua Trợ năng$homeNote..."
            else -> "TV Box $deviceName không có Root/Device Owner — đang Cold-Reset toàn bộ tiến trình & mở thẳng lại màn hình Đón Trả..."
        }
        return CommandResult(ok = true, message = msg)
    }

    fun requestColdAppRestart(context: Context, deviceName: String, delayMs: Long = 650L): CommandResult {
        val appCtx = context.applicationContext
        markPendingBootStraightIntoApp(appCtx, lockSystemHome = false)
        Thread {
            runCatching { Thread.sleep(delayMs.coerceIn(200L, 3_000L)) }
            scheduleExactColdRestartNow(appCtx, waitBeforeKillMs = 250L)
        }.apply {
            name = "CardReader-Cold-Restart"
            isDaemon = true
            start()
        }
        return CommandResult(
            ok = true,
            message = "Đang Reset sạch tiến trình ứng dụng trên $deviceName & mở thẳng lại màn hình Đón Trả (sau 2 giây)..."
        )
    }

    /**
     * Tạo cấu hình khôi phục gốc trên TV Box (xóa tài khoản trường cũ để chuyển trường/điểm mới)
     * nhưng BẢO TOÀN 100% định danh phần cứng (`deviceId`, `deviceName`, `mdnsAlias`) và kết nối `centralServerUrl` về Web Tổng.
     */
    internal fun buildFactoryResetPreservingCentralConfig(current: AppConfig): AppConfig = current.copy(
        username = "",
        password = "",
        targetUrl = LanConstants.DEFAULT_TARGET_URL,
        autoRouteAfterLogin = "",
        schoolGroup = "",
        adminPin = "",
        kioskWatchdogEnabled = true,
    )

    private fun executeRebootTierChainNow(appCtx: Context) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N && isDeviceOwner(appCtx)) {
            val ok = runCatching {
                val dpm = appCtx.getSystemService(Context.DEVICE_POLICY_SERVICE) as? DevicePolicyManager
                val adminComp = ComponentName(appCtx, CardReaderDeviceAdminReceiver::class.java)
                dpm?.reboot(adminComp)
                true
            }.getOrDefault(false)
            if (ok) return
        }

        if (
            runRootCommand(
                "sync; svc power reboot || setprop sys.powerctl reboot || /system/bin/reboot || reboot || am broadcast -a android.intent.action.REBOOT",
                timeoutSec = 5L,
            )
        ) {
            return
        }

        val pmRebooted = runCatching {
            val pm = appCtx.getSystemService(Context.POWER_SERVICE) as? PowerManager
            pm?.reboot(null)
            true
        }.getOrDefault(false)
        if (pmRebooted) return

        val a11ySvc = CardReaderAccessibilityService.getActiveInstance()
        if (a11ySvc != null && armAndTriggerAccessibilityPowerReboot(a11ySvc, appCtx)) {
            return
        }

        scheduleExactColdRestartNow(appCtx, waitBeforeKillMs = 350L)
    }

    private fun buildTargetActivityIntent(appCtx: Context): Intent {
        val cfg = AppConfigStore(appCtx).load()
        return if (cfg.hasCredentials) {
            Intent(appCtx, WebViewActivity::class.java).apply {
                putExtra("username", cfg.username)
                putExtra("password", cfg.password)
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP)
            }
        } else {
            Intent(appCtx, MainActivity::class.java).apply {
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP)
            }
        }
    }

    private fun scheduleExactColdRestartNow(appCtx: Context, waitBeforeKillMs: Long) {
        runCatching {
            val am = appCtx.getSystemService(Context.ALARM_SERVICE) as? AlarmManager
            val flags = PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE

            // Kênh 1: Đánh thức BootReceiver khởi chạy dịch vụ nền Kiosk + mở giao diện
            val wakeIntent = Intent(appCtx, BootReceiver::class.java).apply {
                setPackage(appCtx.packageName)
                action = CardReaderApp.ACTION_SELF_HEAL_RESTART
            }
            val broadcastPi = PendingIntent.getBroadcast(appCtx, 30902, wakeIntent, flags)
            val triggerBroadcastAt = SystemClock.elapsedRealtime() + 850L

            // Kênh 2: PendingIntent.getActivity qua AlarmManager được Android 10–14 cấp đặc quyền mở thẳng lên tiền cảnh
            val activityPi = PendingIntent.getActivity(appCtx, 30903, buildTargetActivityIntent(appCtx), flags)
            val triggerActivityAt = SystemClock.elapsedRealtime() + 1_150L

            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                am?.setExactAndAllowWhileIdle(AlarmManager.ELAPSED_REALTIME_WAKEUP, triggerBroadcastAt, broadcastPi)
                am?.setExactAndAllowWhileIdle(AlarmManager.ELAPSED_REALTIME_WAKEUP, triggerActivityAt, activityPi)
            } else {
                am?.setExact(AlarmManager.ELAPSED_REALTIME_WAKEUP, triggerBroadcastAt, broadcastPi)
                am?.setExact(AlarmManager.ELAPSED_REALTIME_WAKEUP, triggerActivityAt, activityPi)
            }
        }
        launchTargetActivityNow(appCtx)
        runCatching { Thread.sleep(waitBeforeKillMs) }
        exitProcess(0)
    }

    fun launchTargetActivityNow(context: Context) {
        val appCtx = context.applicationContext
        runCatching { appCtx.startActivity(buildTargetActivityIntent(appCtx)) }
    }

    fun runPostBootForegroundBurst(context: Context) {
        val appCtx = context.applicationContext
        val pkg = appCtx.packageName
        Thread {
            val checkpointsMs = longArrayOf(0L, 2_500L, 3_500L, 6_000L, 8_000L)
            val hasRoot = hasRootSu()
            for (waitMs in checkpointsMs) {
                if (waitMs > 0L) runCatching { Thread.sleep(waitMs) }
                val cfg = AppConfigStore(appCtx).load()
                val desiredScreen = if (cfg.hasCredentials) ScreenType.WEBVIEW else ScreenType.MAIN
                val currentScreen = AppStateHub.getScreenType()
                if (currentScreen == ScreenType.BACKGROUND || (hasPendingBootStraightIntoApp(appCtx) && currentScreen != desiredScreen)) {
                    launchTargetActivityNow(appCtx)
                    if (hasRoot) {
                        val targetComponent = if (cfg.hasCredentials) {
                            "$pkg/com.example.cardreader.MainActivity"
                        } else {
                            "$pkg/com.example.cardreader.MainActivity"
                        }
                        runRootCommand(
                            "wm dismiss-keyguard >/dev/null 2>&1; am start -W -n $targetComponent >/dev/null 2>&1",
                            timeoutSec = 4L,
                        )
                    }
                }
            }
            consumePendingBootStraightIntoApp(appCtx)
        }.apply {
            name = "CardReader-PostBoot-Burst"
            isDaemon = true
            start()
        }
    }

    private fun isPowerMenuRebootArmed(): Boolean =
        SystemClock.elapsedRealtime() < powerMenuRebootArmedUntilElapsedMs

    private fun armAndTriggerAccessibilityPowerReboot(service: AccessibilityService, appCtx: Context): Boolean {
        powerMenuRebootArmedUntilElapsedMs = SystemClock.elapsedRealtime() + 6_500L
        lastPowerMenuClickElapsedMs = 0L
        mainHandler?.removeCallbacks(powerMenuPollRunnable)
        val opened = runCatching {
            service.performGlobalAction(AccessibilityService.GLOBAL_ACTION_POWER_DIALOG)
        }.getOrDefault(false)
        if (opened) {
            mainHandler?.postDelayed(powerMenuPollRunnable, 220L)
            // Watchdog bảo hiểm 6.5s: nếu ROM TV Box không có nút "Khởi động lại" trên bảng nguồn,
            // tự đóng bảng nguồn (BACK) để không bị treo che màn hình TV và chuyển sang Cold-Reset sạch tiến trình!
            Thread {
                runCatching { Thread.sleep(6_500L) }
                powerMenuRebootArmedUntilElapsedMs = 0L
                mainHandler?.removeCallbacks(powerMenuPollRunnable)
                runCatching { service.performGlobalAction(AccessibilityService.GLOBAL_ACTION_BACK) }
                runCatching { Thread.sleep(250L) }
                scheduleExactColdRestartNow(appCtx, waitBeforeKillMs = 300L)
            }.apply {
                name = "CardReader-PowerDialog-Watchdog"
                isDaemon = true
                start()
            }
        } else {
            powerMenuRebootArmedUntilElapsedMs = 0L
        }
        return opened
    }

    fun tryAutoClickPowerMenuRebootIfArmed(service: AccessibilityService) {
        val now = SystemClock.elapsedRealtime()
        if (now >= powerMenuRebootArmedUntilElapsedMs) return
        if (now - lastPowerMenuClickElapsedMs < 550L) return

        val roots = ArrayList<AccessibilityNodeInfo>(4)
        runCatching { service.windows?.forEach { w -> w.root?.let(roots::add) } }
        service.rootInActiveWindow?.let { r -> if (roots.none { it == r }) roots.add(0, r) }

        for (root in roots) {
            val pkg = root.packageName?.toString()?.lowercase(Locale.ROOT).orEmpty()
            if (pkg == service.packageName.lowercase(Locale.ROOT)) continue
            val allNodes = ArrayList<AccessibilityNodeInfo>(48)
            collectTreeNodes(root, allNodes, 0)
            val windowHasRebootWord = allNodes.any { n ->
                val t = (n.text?.toString().orEmpty() + " " + n.contentDescription?.toString().orEmpty())
                isRebootMenuPositiveLabel(t)
            }
            val directHit = allNodes.firstOrNull { n ->
                val txt = n.text?.toString()?.trim().orEmpty().ifEmpty { n.contentDescription?.toString()?.trim().orEmpty() }
                isRebootMenuPositiveLabel(txt)
            } ?: allNodes.firstOrNull { n ->
                val txt = n.text?.toString()?.trim().orEmpty().ifEmpty { n.contentDescription?.toString()?.trim().orEmpty() }
                n.isClickable && isRebootConfirmDialogLabel(txt, windowHasRebootWord)
            }
            if (directHit != null && clickNodeOrParent(directHit)) {
                lastPowerMenuClickElapsedMs = now
                return
            }
        }
    }

    private fun collectTreeNodes(node: AccessibilityNodeInfo?, out: MutableList<AccessibilityNodeInfo>, depth: Int) {
        if (node == null || depth > 14 || out.size >= 160) return
        out.add(node)
        for (i in 0 until node.childCount) {
            collectTreeNodes(runCatching { node.getChild(i) }.getOrNull(), out, depth + 1)
        }
    }

    private fun clickNodeOrParent(node: AccessibilityNodeInfo): Boolean {
        var cur: AccessibilityNodeInfo? = node
        var hops = 0
        while (cur != null && hops < 5) {
            if (cur.isClickable && cur.isEnabled) {
                if (runCatching { cur.performAction(AccessibilityNodeInfo.ACTION_CLICK) }.getOrDefault(false)) {
                    return true
                }
            }
            cur = runCatching { cur.parent }.getOrNull()
            hops++
        }
        return false
    }
}
