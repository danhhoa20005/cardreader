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
import android.graphics.Rect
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
 * 1. **Khởi động lại nguồn phần cứng TV Box từ xa đa tầng** (Device Owner `dpm.reboot` -> Root `su` `/system/bin/sh` + `sys.powerctl`
 *    -> Loopback ADB `127.0.0.1:5555` `reboot:` -> `PowerManager` -> Trợ năng Menu nguồn hệ thống Android TV).
 *    Tuyệt đối không gọi `exitProcess(0)` giả làm khởi động lại nguồn.
 * 2. **Vào thẳng màn hình Đón Trả / Điểm Danh ngay khi vừa lên nguồn**:
 *    - Cờ Direct-Boot Protected Storage + Khóa App làm Màn hình chính hệ thống (`TvHomeLauncherAlias`).
 *    - Tắt màn hình khóa Keyguard + kích hoạt sớm từ `AccessibilityService.onServiceConnected` + 7 đợt gọi tiền cảnh 0s..30s.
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
        "/vendor/xbin/su",
        "/product/bin/su",
        "/system_ext/bin/su",
        "/system_ext/xbin/su",
        "/odm/bin/su",
        "/su/bin/su",
        "/system/su/bin/su",
        "/system/xbin/su0",
        "/system/xbin/daemonsu",
        "/system/bin/.ext/.su",
        "su",
    )

    @Volatile
    private var powerMenuRebootArmedUntilElapsedMs: Long = 0L

    @Volatile
    private var lastPowerMenuClickElapsedMs: Long = 0L

    @Volatile
    private var powerMenuClicksPerformed: Int = 0

    @Volatile
    private var cachedKernelBootId: String = ""

    @Volatile
    private var cachedRootSuConfirmed: Boolean = false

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
                mainHandler?.postDelayed(this, 240L)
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
        "không",
    )

    internal fun isRebootMenuPositiveLabel(rawText: String): Boolean {
        val clean = rawText.trim().lowercase(Locale.ROOT)
        if (clean.isEmpty() || clean.length > 56) return false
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

    internal fun scoreRebootCandidateLabel(
        rawText: String,
        isActionableControl: Boolean,
        isTitleViewId: Boolean,
        windowHasRebootContext: Boolean,
    ): Int {
        if (!isActionableControl || isTitleViewId) return 0
        val clean = rawText.trim().lowercase(Locale.ROOT)
        if (clean.isEmpty() || clean.length > 64) return 0
        if (REBOOT_FORBIDDEN_LABELS.any { clean.contains(it) }) return 0
        if (windowHasRebootContext && clean in REBOOT_CONFIRM_LABELS) return 100
        if (isRebootMenuPositiveLabel(clean)) return 90
        return 0
    }

    fun readOsUptimeSeconds(): Long = runCatching {
        (SystemClock.elapsedRealtime() / 1000L).coerceAtLeast(1L)
    }.getOrDefault(0L)

    fun readKernelBootId(): String {
        if (cachedKernelBootId.isNotEmpty()) return cachedKernelBootId
        val id = runCatching {
            File("/proc/sys/kernel/random/boot_id").takeIf { it.canRead() }?.readText(Charsets.UTF_8)?.trim().orEmpty()
        }.getOrDefault("")
        if (id.isNotEmpty()) cachedKernelBootId = id
        return id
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
                arrayOf(suBin, "0", "/system/bin/sh", "-c", script) to null,
                arrayOf(suBin, "root", "/system/bin/sh", "-c", script) to null,
                arrayOf(suBin, "-c", script) to null,
                arrayOf(suBin, "0", "sh", "-c", script) to null,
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

    private fun runDirectRootExec(directArgs: Array<String>, timeoutSec: Long = 3L): Boolean {
        if (directArgs.isEmpty()) return false
        for (suBin in SU_CANDIDATES) {
            if (suBin.startsWith("/") && !runCatching { File(suBin).exists() }.getOrDefault(false)) continue
            for (prefix in listOf(arrayOf(suBin, "0"), arrayOf(suBin, "root"), arrayOf(suBin))) {
                var proc: Process? = null
                try {
                    proc = Runtime.getRuntime().exec(prefix + directArgs)
                    runCatching { proc.outputStream.close() }
                    val finished = proc.waitFor(timeoutSec, TimeUnit.SECONDS)
                    if (!finished) {
                        proc.destroyForcibly()
                        continue
                    }
                    if (proc.exitValue() == 0) return true
                } catch (_: Throwable) {
                } finally {
                    runCatching { proc?.destroy() }
                }
            }
        }
        return false
    }

    private fun hasRootSu(): Boolean {
        if (cachedRootSuConfirmed) return true
        val ok = runRootCommand("/system/bin/id || id", timeoutSec = 2L, requireToken = "uid=0")
        if (ok) cachedRootSuConfirmed = true
        return ok
    }

    fun detectRebootCapabilityMode(context: Context): String {
        val appCtx = context.applicationContext
        if (isDeviceOwner(appCtx)) return "DEVICE_OWNER_OS_REBOOT"
        if (hasRootSu()) return "ROOT_OS_REBOOT"
        if (LocalAdbRebootHelper.isPortOpen()) return "LOCAL_ADB_OS_REBOOT"
        if (CardReaderAccessibilityService.isEnabled(appCtx)) return "ACCESSIBILITY_POWER_REBOOT"
        return "UNPRIVILEGED"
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
                message = if (enabled) "Đã khóa ứng dụng làm Màn hình chính hệ thống (Device Owner) — bật nguồn sẽ vào thẳng App." else "Đã trả lại Màn hình chính mặc định Android TV."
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
                    append("svc power stayon true >/dev/null 2>&1; settings put global stay_on_while_plugged_in 7 >/dev/null 2>&1; ")
                    append("/system/bin/sync >/dev/null 2>&1")
                }
            } else {
                "pm disable $pkg/$TV_HOME_ALIAS_CLASS >/dev/null 2>&1"
            }
            runRootCommand(script, timeoutSec = 6L)
            return CommandResult(
                ok = true,
                message = if (enabled) "Đã đặt App làm Màn hình chính hệ thống TV Box & tắt khóa màn hình — bật nguồn sẽ vào thẳng App." else "Đã trả lại Màn hình chính gốc của TV Box."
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
            message = if (enabled) "Đã bật cờ ưu tiên tự mở thẳng App ngay khi TV Box lên nguồn." else "Đã tắt chế độ Màn hình chính TV Box."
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
            runCatching { Thread.sleep(delayMs.coerceIn(300L, 4_000L)) }
            executeRebootTierChainNow(appCtx)
        }.apply {
            name = "CardReader-System-Reboot"
            isDaemon = true
            start()
        }

        return when (tier) {
            "DEVICE_OWNER_OS_REBOOT" -> CommandResult(true, "Đang tắt nguồn & khởi động lại TV Box $deviceName (Device Owner) — khi bật lại sẽ vào thẳng App...")
            "ROOT_OS_REBOOT" -> CommandResult(true, "Đang tắt nguồn & khởi động lại TV Box $deviceName (Root Hệ thống) — khi bật lại sẽ vào thẳng App...")
            "LOCAL_ADB_OS_REBOOT" -> CommandResult(true, "Đang tắt nguồn & khởi động lại TV Box $deviceName (Cầu nối phần cứng ADB) — khi bật lại sẽ vào thẳng App...")
            "ACCESSIBILITY_POWER_REBOOT" -> CommandResult(true, "Đang kích hoạt tắt nguồn & khởi động lại TV Box $deviceName qua Menu nguồn hệ thống — khi bật lại sẽ vào thẳng App...")
            else -> CommandResult(false, "TV Box $deviceName chưa mở quyền nguồn hệ thống (cần bật Trợ năng hoặc chạy file Cài Đặt TV Box 1 Lần để khởi động lại nguồn từ xa).")
        }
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
            message = "Đang mở lại nhanh phần mềm trên $deviceName (sau 2 giây)..."
        )
    }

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
        // Tầng 1: Device Owner chuẩn Android Enterprise (API 24+)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N && isDeviceOwner(appCtx)) {
            runCatching {
                val dpm = appCtx.getSystemService(Context.DEVICE_POLICY_SERVICE) as? DevicePolicyManager
                val adminComp = ComponentName(appCtx, CardReaderDeviceAdminReceiver::class.java)
                dpm?.reboot(adminComp)
            }
            runCatching { Thread.sleep(2_500L) }
        }

        // Tầng 2: Root `su` toàn diện cho Android TV Box (Allwinner HL2.0 Z3 / Rockchip / Amlogic)
        runCatching {
            runRootCommand(
                "/system/bin/sync; (/system/bin/svc power reboot >/dev/null 2>&1 &); sleep 1; /system/bin/setprop sys.powerctl reboot >/dev/null 2>&1; /system/bin/reboot >/dev/null 2>&1; reboot",
                timeoutSec = 5L,
            )
            runDirectRootExec(arrayOf("/system/bin/setprop", "sys.powerctl", "reboot"), timeoutSec = 2L)
            runDirectRootExec(arrayOf("/system/bin/reboot"), timeoutSec = 2L)
            runDirectRootExec(arrayOf("/system/bin/svc", "power", "reboot"), timeoutSec = 3L)
        }
        runCatching { Thread.sleep(1_800L) }

        // Tầng 3: Giao thức ADB phần cứng cục bộ `127.0.0.1:5555` (`OPEN("reboot:\0")`)
        if (LocalAdbRebootHelper.tryHardwareReboot(appCtx)) {
            runCatching { Thread.sleep(2_800L) }
        }

        // Tầng 4: PowerManager.reboot (không return sớm vì có ROM nuốt SecurityException)
        runCatching {
            val pm = appCtx.getSystemService(Context.POWER_SERVICE) as? PowerManager
            pm?.reboot(null)
        }
        runCatching { Thread.sleep(1_200L) }

        // Tầng 5: Menu nguồn hệ thống qua AccessibilityService (không gọi exitProcess giả làm reboot)
        val a11ySvc = CardReaderAccessibilityService.getActiveInstance()
        if (a11ySvc != null) {
            armAndTriggerAccessibilityPowerReboot(a11ySvc, appCtx)
        }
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

            val wakeIntent = Intent(appCtx, BootReceiver::class.java).apply {
                setPackage(appCtx.packageName)
                action = CardReaderApp.ACTION_SELF_HEAL_RESTART
            }
            val broadcastPi = PendingIntent.getBroadcast(appCtx, 30902, wakeIntent, flags)
            val triggerBroadcastAt = SystemClock.elapsedRealtime() + 850L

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
            val checkpointsMs = longArrayOf(0L, 2_000L, 2_500L, 3_500L, 5_000L, 7_000L, 10_000L)
            val hasRoot = hasRootSu()
            for (waitMs in checkpointsMs) {
                if (waitMs > 0L) runCatching { Thread.sleep(waitMs) }
                val cfg = AppConfigStore(appCtx).load()
                val desiredScreen = if (cfg.hasCredentials) ScreenType.WEBVIEW else ScreenType.MAIN
                val currentScreen = AppStateHub.getScreenType()
                if (currentScreen == ScreenType.BACKGROUND || currentScreen != desiredScreen) {
                    launchTargetActivityNow(appCtx)
                    if (hasRoot) {
                        runRootCommand(
                            "wm dismiss-keyguard >/dev/null 2>&1; am start -W -n $pkg/com.example.cardreader.MainActivity >/dev/null 2>&1",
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
        powerMenuRebootArmedUntilElapsedMs = SystemClock.elapsedRealtime() + 12_000L
        lastPowerMenuClickElapsedMs = 0L
        powerMenuClicksPerformed = 0
        mainHandler?.removeCallbacks(powerMenuPollRunnable)
        val opened = runCatching {
            service.performGlobalAction(AccessibilityService.GLOBAL_ACTION_POWER_DIALOG)
        }.getOrDefault(false)
        if (opened) {
            mainHandler?.postDelayed(powerMenuPollRunnable, 240L)
            Thread {
                runCatching { Thread.sleep(12_200L) }
                val clicks = powerMenuClicksPerformed
                powerMenuRebootArmedUntilElapsedMs = 0L
                mainHandler?.removeCallbacks(powerMenuPollRunnable)
                if (clicks == 0 || AppStateHub.getScreenType() == ScreenType.BACKGROUND) {
                    runCatching { service.performGlobalAction(AccessibilityService.GLOBAL_ACTION_BACK) }
                    runCatching { Thread.sleep(250L) }
                    launchTargetActivityNow(appCtx)
                }
            }.apply {
                name = "CardReader-PowerDialog-Guard"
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
        if (now - lastPowerMenuClickElapsedMs < 600L) return

        val roots = ArrayList<AccessibilityNodeInfo>(4)
        runCatching { service.windows?.forEach { w -> w.root?.let(roots::add) } }
        service.rootInActiveWindow?.let { r -> if (roots.none { it == r }) roots.add(0, r) }

        for (root in roots) {
            val pkg = root.packageName?.toString()?.lowercase(Locale.ROOT).orEmpty()
            if (pkg == service.packageName.lowercase(Locale.ROOT)) continue
            val allNodes = ArrayList<AccessibilityNodeInfo>(64)
            collectTreeNodes(root, allNodes, 0)
            val windowHasRebootWord = allNodes.any { n ->
                val t = (n.text?.toString().orEmpty() + " " + n.contentDescription?.toString().orEmpty())
                isRebootMenuPositiveLabel(t)
            }

            var bestTarget: AccessibilityNodeInfo? = null
            var bestScore = 0
            for (n in allNodes) {
                val actionable = findActionableSelfOrParent(n) ?: continue
                val viewId = (n.viewIdResourceName.orEmpty() + " " + actionable.viewIdResourceName.orEmpty()).lowercase(Locale.ROOT)
                val isTitle = viewId.contains("alerttitle") || viewId.endsWith(":id/title_template")
                val label = extractNodeOrDirectChildrenLabel(n)
                val score = scoreRebootCandidateLabel(
                    rawText = label,
                    isActionableControl = true,
                    isTitleViewId = isTitle,
                    windowHasRebootContext = windowHasRebootWord,
                )
                if (score > bestScore) {
                    bestScore = score
                    bestTarget = actionable
                }
            }

            if (bestTarget != null && triggerPowerDialogActionNode(service, bestTarget)) {
                lastPowerMenuClickElapsedMs = now
                powerMenuClicksPerformed += 1
                return
            }
        }
    }

    private fun extractNodeOrDirectChildrenLabel(node: AccessibilityNodeInfo): String {
        val own = node.text?.toString()?.trim().orEmpty()
            .ifEmpty { node.contentDescription?.toString()?.trim().orEmpty() }
        if (own.isNotEmpty()) return own
        val sb = StringBuilder()
        for (i in 0 until node.childCount.coerceAtMost(4)) {
            val c = runCatching { node.getChild(i) }.getOrNull() ?: continue
            val ct = c.text?.toString()?.trim().orEmpty()
                .ifEmpty { c.contentDescription?.toString()?.trim().orEmpty() }
            if (ct.isNotEmpty()) {
                if (sb.isNotEmpty()) sb.append(' ')
                sb.append(ct)
            }
        }
        return sb.toString()
    }

    private fun findActionableSelfOrParent(node: AccessibilityNodeInfo): AccessibilityNodeInfo? {
        var cur: AccessibilityNodeInfo? = node
        var hops = 0
        while (cur != null && hops < 5) {
            val cls = cur.className?.toString()?.lowercase(Locale.ROOT).orEmpty()
            val isBtnClass = cls.contains("button")
            if (cur.isEnabled && (cur.isClickable || cur.isFocusable || isBtnClass)) {
                return cur
            }
            cur = runCatching { cur.parent }.getOrNull()
            hops++
        }
        return null
    }

    private fun triggerPowerDialogActionNode(service: AccessibilityService, target: AccessibilityNodeInfo): Boolean {
        runCatching { target.performAction(AccessibilityNodeInfo.ACTION_FOCUS) }
        runCatching { target.performAction(AccessibilityNodeInfo.ACTION_SELECT) }
        if (target.isClickable && runCatching { target.performAction(AccessibilityNodeInfo.ACTION_CLICK) }.getOrDefault(false)) {
            return true
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU && target.isFocused) {
            if (runCatching { service.performGlobalAction(AccessibilityService.GLOBAL_ACTION_DPAD_CENTER) }.getOrDefault(false)) {
                return true
            }
        }
        val crSvc = service as? CardReaderAccessibilityService
        if (crSvc != null) {
            val rect = Rect()
            runCatching { target.getBoundsInScreen(rect) }
            if (rect.width() > 4 && rect.height() > 4) {
                if (crSvc.performSystemTapPixel(rect.exactCenterX(), rect.exactCenterY())) {
                    return true
                }
            }
        }
        return false
    }

    private fun collectTreeNodes(node: AccessibilityNodeInfo?, out: MutableList<AccessibilityNodeInfo>, depth: Int) {
        if (node == null || depth > 14 || out.size >= 180) return
        out.add(node)
        for (i in 0 until node.childCount) {
            collectTreeNodes(runCatching { node.getChild(i) }.getOrNull(), out, depth + 1)
        }
    }
}
