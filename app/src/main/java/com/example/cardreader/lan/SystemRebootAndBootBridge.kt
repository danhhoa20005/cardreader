package com.example.cardreader.lan

import android.accessibilityservice.AccessibilityService
import android.app.Activity
import android.app.AlarmManager
import android.app.KeyguardManager
import android.app.PendingIntent
import android.app.admin.DevicePolicyManager
import android.app.role.RoleManager
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.graphics.Rect
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import android.os.SystemClock
import android.provider.Settings
import android.view.WindowManager
import android.view.accessibility.AccessibilityNodeInfo
import androidx.core.content.ContextCompat
import com.example.cardreader.BootReceiver
import com.example.cardreader.CardReaderAccessibilityService
import com.example.cardreader.CardReaderApp
import com.example.cardreader.CardReaderDeviceAdminReceiver
import com.example.cardreader.MainActivity
import com.example.cardreader.WebViewActivity
import java.io.File
import java.util.Locale
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicReference

/**
 * Cầu nối can thiệp hệ thống Android TV Box toàn diện cho ứng dụng Quẹt Thẻ (`CardReader`):
 * 1. **Mở khóa toàn quyền TV Box 1 chạm (`unlockAllTvBoxPermissionsOneClick`)** ngay trên TV không cần máy tính:
 *    - Xin & kích hoạt Root đa giao thức (`su -c`, `su 0 sh` stdin không cờ `-c`, mở rộng PATH, `setenforce 0`) + Allwinner `SystemMix` + Cầu nối ADB nội bộ `5555` (`ADB_AUTH_RSAPUBLICKEY`).
 *    - Tự cấp `WRITE_SECURE_SETTINGS`, tự bật `AccessibilityService`, tự nâng quyền `Device Owner`, tự ghi khóa RSA vào `/data/misc/adb/adb_keys`,
 *      mở khóa tự cập nhật APK ngầm 100%, tắt chế độ ngủ Wi-Fi/HDMI và ép tự vào thẳng màn hình Đón Trả khi bật nguồn.
 * 2. **Khởi động lại nguồn phần cứng TV Box 7 tầng không thể chặn (`executeRebootTierChainNow`)**:
 *    Device Owner -> Root đa nhân (`setenforce 0` + `sys.powerctl` + `svc power reboot` + `toybox reboot -f` + `/proc/sysrq-trigger`)
 *    -> Allwinner `SystemMix` / Amlogic `SystemControl` -> Loopback ADB `127.0.0.1:5555` -> `PowerManager.reboot`
 *    -> `AccessibilityService` Menu nguồn Android TV -> Dự phòng cuối sau 13.5s tự tắt & khởi động lạnh lại thẳng vào App.
 */
object SystemRebootAndBootBridge {

    private const val DIRECT_BOOT_PREFS = "cardreader_direct_boot_guard"
    private const val KEY_FORCE_DIRECT_OPEN = "force_direct_open_after_boot"
    private const val KEY_LOCK_SYSTEM_HOME = "lock_system_home_after_boot"
    private const val KEY_REQUESTED_AT_MS = "requested_at_epoch_ms"
    private const val KEY_FIRST_INSTALL_A11Y_OPENED = "first_install_a11y_opened_once"
    private const val KEY_ADMIN_DISABLED_HOME_OS = "admin_explicitly_disabled_home_os"
    const val TV_HOME_ALIAS_CLASS = "com.example.cardreader.TvHomeLauncherAlias"
    const val REQ_CODE_ROLE_HOME = 4110
    const val ROLE_HOME_AUTO_CANCEL_THRESHOLD_MS = 2_500L

    private val unlockMutex = Any()

    @Volatile
    private var foregroundAutoUnlockDone: Boolean = false

    private const val ENRICHED_ROOT_PATH =
        "/sbin:/debug_ramdisk:/su/bin:/su/xbin:/data/adb/ksu/bin:/data/adb/ap/bin:/data/adb/magisk:/data/adb:/magisk/.core/bin:/system/xbin:/system/bin:/vendor/xbin:/vendor/bin:/product/bin:/product/xbin:/system_ext/bin:/system_ext/xbin:/odm/bin"

    internal val SU_CANDIDATES = listOf(
        "su",
        "/system/xbin/su",
        "/system/bin/su",
        "/sbin/su",
        "/debug_ramdisk/su",
        "/su/bin/su",
        "/su/xbin/su",
        "/vendor/bin/su",
        "/vendor/xbin/su",
        "/data/adb/ksu/bin/su",
        "/data/adb/ap/bin/su",
        "/data/adb/magisk/su",
        "/data/adb/su",
        "/magisk/.core/bin/su",
        "/product/bin/su",
        "/product/xbin/su",
        "/system_ext/bin/su",
        "/system_ext/xbin/su",
        "/odm/bin/su",
        "/oem/bin/su",
        "/dev/su",
        "/system/xbin/su0",
        "/system/bin/su0",
        "/vendor/xbin/su0",
        "/system/xbin/rootshell",
        "/system/bin/rootshell",
        "/vendor/bin/rootshell",
        "/system/xbin/daemonsu",
        "/system/bin/.ext/.su",
        "/system/xbin/bstk/su",
        "/system/xbin/ku.sud",
    )

    private data class WorkingRootMethod(val suBin: String, val style: Int)

    private val cachedMethodRef = AtomicReference<WorkingRootMethod?>(null)

    @Volatile
    private var powerMenuRebootArmedUntilElapsedMs: Long = 0L

    @Volatile
    private var lastPowerMenuClickElapsedMs: Long = 0L

    @Volatile
    private var powerMenuClicksPerformed: Int = 0

    @Volatile
    private var pendingAutoReturnAfterA11yEnableUntilMs: Long = 0L

    @Volatile
    private var postResetGuardUntilElapsedMs: Long = 0L

    fun armPostResetForegroundGuard(durationMs: Long = 60_000L) {
        val nextUntil = SystemClock.elapsedRealtime() + durationMs.coerceIn(5_000L, 180_000L)
        if (nextUntil > postResetGuardUntilElapsedMs) {
            postResetGuardUntilElapsedMs = nextUntil
        }
    }

    fun isInPostResetGuardWindow(): Boolean =
        SystemClock.elapsedRealtime() < postResetGuardUntilElapsedMs

    fun consumePendingReturnOnAccessibilityConnected(): Boolean {
        val until = pendingAutoReturnAfterA11yEnableUntilMs
        pendingAutoReturnAfterA11yEnableUntilMs = 0L
        return until > 0L && SystemClock.elapsedRealtime() <= until
    }

    @Volatile
    private var cachedKernelBootId: String = ""

    data class RootStatusSnapshot(
        val checked: Boolean = false,
        val isRooted: Boolean = false,
        val shortLabel: String = "Root: Đang kiểm tra...",
        val detailLabel: String = "Đang kiểm tra quyền Root phần cứng (uid=0)...",
    )

    @Volatile
    internal var cachedRootSuConfirmed: Boolean = false

    @Volatile
    var currentRootStatus: RootStatusSnapshot = RootStatusSnapshot()
        private set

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
        "khởi động lại ngay",
        "khoi dong lai ngay",
        "khởi động lại",
        "khoi dong lai",
        "system reboot",
        "restart now",
        "reboot now",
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
        val state = context.packageManager.getComponentEnabledSetting(comp)
        state == PackageManager.COMPONENT_ENABLED_STATE_ENABLED ||
            state == PackageManager.COMPONENT_ENABLED_STATE_DEFAULT
    }.getOrDefault(true)

    fun isAdminExplicitlyDisabledHomeOs(context: Context): Boolean = runCatching {
        protectedContext(context)
            .getSharedPreferences(DIRECT_BOOT_PREFS, Context.MODE_PRIVATE)
            .getBoolean(KEY_ADMIN_DISABLED_HOME_OS, false)
    }.getOrDefault(false)

    fun ensureHomeAliasEnabledForRoleIfAllowed(context: Context) {
        val appCtx = context.applicationContext
        if (isAdminExplicitlyDisabledHomeOs(appCtx)) return
        if (!isTvHomeAliasEnabled(appCtx)) {
            runCatching {
                val homeComp = ComponentName(appCtx.packageName, TV_HOME_ALIAS_CLASS)
                appCtx.packageManager.setComponentEnabledSetting(
                    homeComp,
                    PackageManager.COMPONENT_ENABLED_STATE_ENABLED,
                    PackageManager.DONT_KILL_APP,
                )
            }
        }
    }

    private const val SIBLING_CMIS_HOME_PACKAGE = "com.edusing.chamcongtvbox"

    internal fun isTrustedCmisHomePackage(ownPackage: String, resolvedHomePackage: String?): Boolean {
        val pkg = resolvedHomePackage?.trim().orEmpty()
        return pkg.isNotEmpty() && (pkg == ownPackage || pkg == SIBLING_CMIS_HOME_PACKAGE)
    }

    fun readInternalFreeStorageMb(): Long = runCatching {
        val dataPath = android.os.Environment.getDataDirectory()?.path
        if (dataPath.isNullOrBlank()) -1L
        else (android.os.StatFs(dataPath).availableBytes / (1024L * 1024L)).coerceAtLeast(0L)
    }.getOrDefault(-1L)

    fun isOwnPackageDefaultHomeApp(context: Context): Boolean {
        val appCtx = context.applicationContext
        if (isDeviceOwner(appCtx)) return true
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            val heldViaRole = runCatching {
                val rm = appCtx.getSystemService(RoleManager::class.java)
                rm != null && rm.isRoleHeld(RoleManager.ROLE_HOME)
            }.getOrDefault(false)
            if (heldViaRole) return true
        }
        return runCatching {
            val homeIntent = Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_HOME)
            val resolved = appCtx.packageManager.resolveActivity(homeIntent, PackageManager.MATCH_DEFAULT_ONLY)
            resolved?.activityInfo?.packageName == appCtx.packageName
        }.getOrDefault(false)
    }

    fun isDefaultHomeApp(context: Context): Boolean {
        val appCtx = context.applicationContext
        if (isOwnPackageDefaultHomeApp(appCtx)) return true
        return runCatching {
            val homeIntent = Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_HOME)
            val resolved = appCtx.packageManager.resolveActivity(homeIntent, PackageManager.MATCH_DEFAULT_ONLY)
            isTrustedCmisHomePackage(appCtx.packageName, resolved?.activityInfo?.packageName)
        }.getOrDefault(false)
    }

    fun openAndroidSystemSettings(context: Context): CommandResult {
        AppStateHub.pauseKioskWatchdogForSystemFlow(240_000L)
        val launchCtx: Context = CardReaderAccessibilityService.unwrapHostActivity(context) ?: context
        val pm = launchCtx.packageManager
        val candidates = ArrayList<Intent>(5).apply {
            add(Intent(Settings.ACTION_SETTINGS))
            add(Intent().setComponent(ComponentName("com.android.tv.settings", "com.android.tv.settings.MainSettings")))
            runCatching { pm.getLaunchIntentForPackage("com.android.tv.settings") }.getOrNull()?.let(::add)
            runCatching { pm.getLaunchIntentForPackage("com.android.settings") }.getOrNull()?.let(::add)
        }
        for (candidate in candidates) {
            if (!CardReaderAccessibilityService.isRealResolvableActivity(pm, candidate)) continue
            val toStart = Intent(candidate).apply {
                if (launchCtx !is Activity) addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            if (runCatching { launchCtx.startActivity(toStart); true }.getOrDefault(false)) {
                return CommandResult(true, "Đã mở Cài đặt Hệ thống Android (Wi-Fi / Mạng / Thiết bị) trên TV Box.")
            }
        }
        return CommandResult(false, "Không mở được màn hình Cài đặt Android trên ROM này.")
    }

    /**
     * Mở thẳng màn hình Thông tin ứng dụng (`ACTION_APPLICATION_DETAILS_SETTINGS`) để gỡ khóa
     * "Cài đặt bị hạn chế (Restricted Settings)" trên Android 13–15 khi cài APK bằng USB.
     */
    fun openAppDetailsForRestrictedSettings(context: Context): CommandResult {
        AppStateHub.pauseKioskWatchdogForSystemFlow(240_000L)
        pendingAutoReturnAfterA11yEnableUntilMs = SystemClock.elapsedRealtime() + 300_000L
        val launchCtx: Context = CardReaderAccessibilityService.unwrapHostActivity(context) ?: context
        val pm = launchCtx.packageManager
        val pkgUri = android.net.Uri.parse("package:${launchCtx.packageName}")
        val candidates = listOf(
            Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, pkgUri),
            Intent(Settings.ACTION_MANAGE_ALL_APPLICATIONS_SETTINGS),
            Intent(Settings.ACTION_APPLICATION_SETTINGS),
        )
        for (candidate in candidates) {
            if (!CardReaderAccessibilityService.isRealResolvableActivity(pm, candidate)) continue
            val toStart = Intent(candidate).apply {
                if (launchCtx !is Activity) addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            if (runCatching { launchCtx.startActivity(toStart); true }.getOrDefault(false)) {
                return CommandResult(
                    true,
                    "Đã mở Thông tin ứng dụng — chọn 'Cho phép cài đặt bị hạn chế' (hoặc dấu 3 chấm góc trên) rồi bấm Back quay lại Bật Trợ năng."
                )
            }
        }
        val sysRes = openAndroidSystemSettings(launchCtx)
        return if (sysRes.ok) {
            CommandResult(true, "Đã mở Cài đặt TV — vào Ứng dụng › Quẹt Thẻ Đón Trả › Cho phép cài đặt bị hạn chế.")
        } else {
            CommandResult(false, "Không mở được trang Thông tin ứng dụng trên ROM TV Box này.")
        }
    }

    data class RebootThreePillarsReadiness(
        val ready: Boolean,
        val a11yOk: Boolean,
        val homeOk: Boolean,
        val batteryOk: Boolean,
        val missingLabels: List<String>,
        val denialMessage: String,
    )

    internal fun evaluateThreePillarsForRebootState(
        a11yEnabled: Boolean,
        isHomeLauncher: Boolean,
        @Suppress("UNUSED_PARAMETER")
        batteryOptimizationIgnored: Boolean = true,
        isDeviceOwner: Boolean = false,
    ): RebootThreePillarsReadiness {
        val a11yOk = a11yEnabled || isDeviceOwner
        val homeOk = isHomeLauncher || isDeviceOwner
        // TV Box (Allwinner HL2.0 Z3 Android 15) dùng nguồn điện trực tiếp 24/7 và không có màn hình Tối ưu hóa Pin trên Android TV
        val batteryOk = true
        val missing = buildList {
            if (!a11yOk) add("Bật Trợ năng TV Box")
            if (!homeOk) add("Cài làm Màn hình chính")
        }
        val ready = missing.isEmpty()
        val msg = if (ready) {
            ""
        } else {
            "Chưa cho phép khởi động lại TV Box — cần bật đủ 2 điều kiện trước: ${missing.joinToString(", ")}."
        }
        return RebootThreePillarsReadiness(
            ready = ready,
            a11yOk = a11yOk,
            homeOk = homeOk,
            batteryOk = batteryOk,
            missingLabels = missing,
            denialMessage = msg,
        )
    }

    fun hasSiblingCmisHomeLauncher(context: Context): Boolean {
        val pm = context.packageManager
        val homeIntent = Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_HOME)
        val resolvedPkg = runCatching {
            pm.resolveActivity(homeIntent, PackageManager.MATCH_DEFAULT_ONLY)?.activityInfo?.packageName.orEmpty()
        }.getOrDefault("")
        return resolvedPkg == "com.edusing.chamcongtvbox"
    }

    fun isBatteryOptimizationIgnored(context: Context): Boolean {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) return true
        val appCtx = context.applicationContext
        if (isDeviceOwner(appCtx) || CardReaderAccessibilityService.detectIsTvDevice(appCtx)) {
            AppStateHub.setBatteryOptimizationState(true, notify = false)
            return true
        }
        val pm = appCtx.getSystemService(Context.POWER_SERVICE) as? PowerManager
        val ignored = runCatching { pm?.isIgnoringBatteryOptimizations(appCtx.packageName) == true }.getOrDefault(false)
        AppStateHub.setBatteryOptimizationState(ignored, notify = false)
        return ignored
    }

    fun evaluateThreePillarsForReboot(context: Context): RebootThreePillarsReadiness {
        val appCtx = context.applicationContext
        val isDo = isDeviceOwner(appCtx)
        val a11y = trySilentEnableAccessibilityFast(appCtx)
        val aliasEnabled = isTvHomeAliasEnabled(appCtx)
        val home = ((aliasEnabled || isDefaultHomeApp(appCtx)) && isDefaultHomeApp(appCtx)) ||
            hasSiblingCmisHomeLauncher(appCtx) ||
            isDo
        AppStateHub.setSystemHomeState(defaultHome = home, aliasEnabled = aliasEnabled, notify = false)
        val batt = isBatteryOptimizationIgnored(appCtx)
        return evaluateThreePillarsForRebootState(
            a11yEnabled = a11y,
            isHomeLauncher = home,
            batteryOptimizationIgnored = batt,
            isDeviceOwner = isDo,
        )
    }

    @android.annotation.SuppressLint("BatteryLife")
    fun openBatteryOptimizationSettings(context: Context): CommandResult {
        val appCtx = context.applicationContext
        if (isBatteryOptimizationIgnored(appCtx)) {
            return CommandResult(true, "TV Box đã tắt tối ưu hóa Pin (Không hạn chế chạy nền 24/7)!")
        }
        AppStateHub.pauseKioskWatchdogForSystemFlow(240_000L)
        pendingAutoReturnAfterA11yEnableUntilMs = SystemClock.elapsedRealtime() + 300_000L
        val launchCtx: Context = CardReaderAccessibilityService.unwrapHostActivity(context) ?: context
        val pm = launchCtx.packageManager
        val pkgUri = android.net.Uri.parse("package:${launchCtx.packageName}")
        val candidates = buildList {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                add(Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, pkgUri))
                add(Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS))
            }
            add(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, pkgUri))
        }
        for (candidate in candidates) {
            if (!CardReaderAccessibilityService.isRealResolvableActivity(pm, candidate)) continue
            val toStart = Intent(candidate).apply {
                if (launchCtx !is Activity) addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            if (runCatching { launchCtx.startActivity(toStart); true }.getOrDefault(false)) {
                return CommandResult(
                    true,
                    "Đã mở bảng Tắt tối ưu hóa Pin trên TV — hãy chọn 'Cho phép / Không hạn chế' cho ứng dụng Quẹt Thẻ Đón Trả!",
                )
            }
        }
        return openAppDetailsForRestrictedSettings(launchCtx)
    }

    /**
     * Chuyển thẳng sang mở quyền `SYSTEM_ALERT_WINDOW` (`ACTION_MANAGE_OVERLAY_PERMISSION`) khi ROM TV Box
     * từ chối hoặc tự hủy ngầm `RoleManager.ROLE_HOME`.
     */
    fun openOverlayPermissionFallback(context: Context): CommandResult {
        AppStateHub.pauseKioskWatchdogForSystemFlow(240_000L)
        val launchCtx: Context = CardReaderAccessibilityService.unwrapHostActivity(context) ?: context
        val pm = launchCtx.packageManager
        val pkgUri = android.net.Uri.parse("package:${launchCtx.packageName}")
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            val overlayCandidates = listOf(
                Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION, pkgUri),
                Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION),
            )
            for (candidate in overlayCandidates) {
                if (!CardReaderAccessibilityService.isRealResolvableActivity(pm, candidate)) continue
                val toStart = Intent(candidate).apply {
                    if (launchCtx !is Activity) addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                }
                if (runCatching { launchCtx.startActivity(toStart); true }.getOrDefault(false)) {
                    return CommandResult(
                        true,
                        "ROM TV Box khóa đổi Launcher mặc định — hãy gạt BẬT 'Hiển thị trên ứng dụng khác' (hoặc Trợ năng) để tự mở thẳng vào App khi bật máy."
                    )
                }
            }
        }
        return launchHomeSettingsOrChooserFallback(launchCtx)
    }

    @Suppress("DEPRECATION")
    internal fun buildCreatorBalActivityOptionsBundle(): android.os.Bundle? {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.UPSIDE_DOWN_CAKE) return null
        return runCatching {
            android.app.ActivityOptions.makeBasic()
                .setPendingIntentCreatorBackgroundActivityStartMode(
                    android.app.ActivityOptions.MODE_BACKGROUND_ACTIVITY_START_ALLOWED
                )
                .toBundle()
        }.getOrNull()
    }

    @Suppress("DEPRECATION")
    internal fun buildSenderBalActivityOptionsBundle(): android.os.Bundle? {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.UPSIDE_DOWN_CAKE) return null
        return runCatching {
            android.app.ActivityOptions.makeBasic()
                .setPendingIntentBackgroundActivityStartMode(
                    android.app.ActivityOptions.MODE_BACKGROUND_ACTIVITY_START_ALLOWED
                )
                .toBundle()
        }.getOrNull()
    }

    private fun isDeviceOwner(context: Context): Boolean = runCatching {
        val dpm = context.getSystemService(Context.DEVICE_POLICY_SERVICE) as? DevicePolicyManager
        dpm?.isDeviceOwnerApp(context.packageName) == true
    }.getOrDefault(false)

    private fun hasWriteSecureSettingsPermission(context: Context): Boolean = runCatching {
        ContextCompat.checkSelfPermission(context, android.Manifest.permission.WRITE_SECURE_SETTINGS) == PackageManager.PERMISSION_GRANTED
    }.getOrDefault(false)

    fun tryEnableSelfAccessibilityViaSecureSettings(context: Context): Boolean = runCatching {
        val appCtx = context.applicationContext
        if (CardReaderAccessibilityService.isEnabled(appCtx)) return true
        if (!hasWriteSecureSettingsPermission(appCtx)) return false
        val ownSvc = "${appCtx.packageName}/com.example.cardreader.CardReaderAccessibilityService"
        val cur = Settings.Secure.getString(appCtx.contentResolver, Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES).orEmpty()
        val parts = cur.split(':').map { it.trim() }.filter { it.isNotEmpty() }.toMutableList()
        if (parts.none { it.equals(ownSvc, ignoreCase = true) }) {
            parts.add(ownSvc)
        }
        val wroteList = Settings.Secure.putString(
            appCtx.contentResolver,
            Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES,
            parts.joinToString(":"),
        )
        val wroteOn = Settings.Secure.putInt(appCtx.contentResolver, Settings.Secure.ACCESSIBILITY_ENABLED, 1)
        wroteList || wroteOn || CardReaderAccessibilityService.isEnabled(appCtx)
    }.getOrDefault(false)

    private fun shSingleQuote(s: String): String = "'" + s.replace("'", "'\\''") + "'"

    private fun buildInvocationForStyle(suBin: String, style: Int, script: String): Pair<Array<String>, String?> = when (style) {
        0 -> arrayOf(suBin, "-c", script) to null
        1 -> arrayOf(suBin, "0", "/system/bin/sh") to "export PATH=$ENRICHED_ROOT_PATH:\$PATH\n$script\nexit \$?\n"
        2 -> arrayOf(suBin, "root", "/system/bin/sh") to "export PATH=$ENRICHED_ROOT_PATH:\$PATH\n$script\nexit \$?\n"
        3 -> arrayOf(
            "/system/bin/sh",
            "-c",
            "export PATH=$ENRICHED_ROOT_PATH:\$PATH; ${if (suBin == "su") "su" else shSingleQuote(suBin)} -c ${shSingleQuote(script)}",
        ) to null
        4 -> arrayOf(suBin) to "export PATH=$ENRICHED_ROOT_PATH:\$PATH\n$script\nexit \$?\n"
        else -> arrayOf(suBin, "0", "/system/bin/sh", "-c", script) to null
    }

    private fun execSingleAttempt(
        cmdArr: Array<String>,
        stdinPayload: String?,
        timeoutMs: Long,
        requireToken: String?,
    ): Pair<Boolean, Boolean> {
        var proc: Process? = null
        try {
            proc = ProcessBuilder(*cmdArr).redirectErrorStream(true).start()
            if (stdinPayload != null) {
                runCatching {
                    proc.outputStream.use { out ->
                        out.write(stdinPayload.toByteArray(Charsets.UTF_8))
                        out.flush()
                    }
                }
            } else {
                runCatching { proc.outputStream.close() }
            }

            val outBuf = StringBuilder()
            val readerThread = Thread({
                runCatching {
                    proc.inputStream.bufferedReader(Charsets.UTF_8).use { r ->
                        val ch = CharArray(512)
                        while (true) {
                            val n = r.read(ch)
                            if (n <= 0) break
                            if (outBuf.length < 16_384) {
                                outBuf.append(ch, 0, n)
                            }
                        }
                    }
                }
            }, "CR-Root-Stdout-Drain").apply {
                isDaemon = true
                start()
            }

            val finished = waitForProcessCompat(proc, timeoutMs)
            if (!finished) {
                destroyProcessCompat(proc)
                return false to true
            }
            runCatching { readerThread.join(350L) }
            val code = proc.exitValue()
            val text = outBuf.toString()
            if (requireToken != null) {
                return text.contains(requireToken) to false
            }
            return (code == 0) to false
        } catch (_: Throwable) {
            destroyProcessCompat(proc)
            return false to false
        } finally {
            runCatching { proc?.destroy() }
        }
    }

    internal fun waitForProcessCompat(proc: Process, timeoutMs: Long): Boolean {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            return proc.waitFor(timeoutMs, TimeUnit.MILLISECONDS)
        }
        val deadlineMs = (System.nanoTime() / 1_000_000L) + timeoutMs.coerceAtLeast(1L)
        while (true) {
            try {
                proc.exitValue()
                return true
            } catch (_: IllegalThreadStateException) {
                if ((System.nanoTime() / 1_000_000L) >= deadlineMs) return false
                runCatching { Thread.sleep(25L) }
            }
        }
    }

    internal fun destroyProcessCompat(proc: Process?) {
        if (proc == null) return
        runCatching {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                proc.destroyForcibly()
            } else {
                proc.destroy()
            }
        }
    }

    internal fun runRootCommand(script: String, timeoutSec: Long = 8L, requireToken: String? = null): Boolean {
        val timeoutMs = (timeoutSec.coerceAtLeast(1L)) * 1_000L
        val cached = cachedMethodRef.get()
        if (cached != null) {
            val (cmdArr, stdin) = buildInvocationForStyle(cached.suBin, cached.style, script)
            if (execSingleAttempt(cmdArr, stdin, timeoutMs, requireToken).first) {
                cachedRootSuConfirmed = true
                return true
            }
        }

        val stylesToTry = intArrayOf(0, 1, 2, 3, 4, 5)
        var hangCount = 0
        for (suBin in SU_CANDIDATES) {
            for (style in stylesToTry) {
                if (style == 3 && suBin != "su") continue
                val (cmdArr, stdin) = buildInvocationForStyle(suBin, style, script)
                val perAttemptMs = if (suBin == "su" || suBin == "/system/xbin/su" || suBin == "/system/bin/su" || suBin == "/sbin/su" || suBin == "/debug_ramdisk/su") {
                    timeoutMs
                } else {
                    timeoutMs.coerceAtMost(2_500L)
                }
                val (ok, timedOut) = execSingleAttempt(cmdArr, stdin, perAttemptMs, requireToken)
                if (ok) {
                    cachedMethodRef.set(WorkingRootMethod(suBin, style))
                    cachedRootSuConfirmed = true
                    return true
                }
                if (timedOut) {
                    hangCount++
                    if (timeoutSec <= 5L && hangCount >= 2) return false
                    break
                }
            }
        }
        return false
    }

    private fun runDirectRootExec(directArgs: Array<String>, timeoutSec: Long = 3L): Boolean {
        if (directArgs.isEmpty()) return false
        val timeoutMs = (timeoutSec.coerceAtLeast(1L)) * 1_000L
        val cached = cachedMethodRef.get()
        val orderedBins = if (cached != null) {
            listOf(cached.suBin) + SU_CANDIDATES.filter { it != cached.suBin }
        } else {
            SU_CANDIDATES
        }
        val cmdLine = directArgs.joinToString(" ") { shSingleQuote(it) }
        for (suBin in orderedBins) {
            val attempts = listOf(
                arrayOf(suBin, "-c", cmdLine),
                arrayOf(suBin, "0") + directArgs,
                arrayOf(suBin, "root") + directArgs,
                arrayOf(suBin) + directArgs,
            )
            for (arr in attempts) {
                val (ok, timedOut) = execSingleAttempt(arr, null, timeoutMs.coerceAtMost(2_500L), null)
                if (ok) {
                    cachedRootSuConfirmed = true
                    return true
                }
                if (timedOut) break
            }
        }
        return false
    }

    internal fun hasVendorRootService(): Boolean = runCatching {
        val smClass = Class.forName("android.os.ServiceManager")
        val getSvc = smClass.getMethod("getService", String::class.java)
        val mixBinder = getSvc.invoke(null, "systemmix")
        if (mixBinder != null) return true
        Class.forName("com.softwinner.SystemMix")
        true
    }.getOrDefault(false)

    internal fun tryVendorRootShell(command: String): Boolean {
        val viaClass = runCatching {
            val cls = Class.forName("com.softwinner.SystemMix")
            val m = cls.methods.firstOrNull {
                (it.name.equals("runShell", ignoreCase = true) || it.name.equals("execCommand", ignoreCase = true)) &&
                    it.parameterTypes.size == 1 && it.parameterTypes[0] == String::class.java
            }
            if (m != null) {
                val target = if (java.lang.reflect.Modifier.isStatic(m.modifiers)) null else runCatching { cls.getDeclaredConstructor().newInstance() }.getOrNull()
                m.invoke(target, command)
                return@runCatching true
            }
            false
        }.getOrDefault(false)
        if (viaClass) return true

        return runCatching {
            val smClass = Class.forName("android.os.ServiceManager")
            val binder = smClass.getMethod("getService", String::class.java).invoke(null, "systemmix") as? IBinder ?: return false
            val stubCls = Class.forName("com.softwinner.ISystemMixService\$Stub")
            val iface = stubCls.getMethod("asInterface", IBinder::class.java).invoke(null, binder) ?: return false
            val m = iface.javaClass.methods.firstOrNull {
                (it.name.equals("runShell", ignoreCase = true) || it.name.equals("execCommand", ignoreCase = true)) &&
                    it.parameterTypes.size >= 1 && it.parameterTypes[0] == String::class.java
            } ?: return false
            if (m.parameterTypes.size == 1) {
                m.invoke(iface, command)
            } else if (m.parameterTypes.size == 2 && m.parameterTypes[1] == Boolean::class.javaPrimitiveType) {
                m.invoke(iface, command, true)
            } else {
                return false
            }
            true
        }.getOrDefault(false)
    }

    private fun tryVendorHardwareReboot(): Boolean {
        var triggered = false
        val rebootShell = "/system/bin/sync; setenforce 0; setprop sys.powerctl reboot; /system/bin/toybox reboot -f; reboot; echo b > /proc/sysrq-trigger"
        if (tryVendorRootShell(rebootShell)) triggered = true

        runCatching {
            val cls = Class.forName("com.softwinner.SystemMix")
            val m = cls.methods.firstOrNull { it.name == "setProperty" && it.parameterTypes.size == 2 }
            if (m != null) {
                val target = if (java.lang.reflect.Modifier.isStatic(m.modifiers)) null else runCatching { cls.getDeclaredConstructor().newInstance() }.getOrNull()
                m.invoke(target, "sys.powerctl", "reboot")
                triggered = true
            }
        }
        runCatching {
            val smClass = Class.forName("android.os.ServiceManager")
            val binder = smClass.getMethod("getService", String::class.java).invoke(null, "systemmix") as? IBinder
            if (binder != null) {
                val stubCls = Class.forName("com.softwinner.ISystemMixService\$Stub")
                val iface = stubCls.getMethod("asInterface", IBinder::class.java).invoke(null, binder)
                if (iface != null) {
                    runCatching {
                        iface.javaClass.getMethod("setProperty", String::class.java, String::class.java)
                            .invoke(iface, "sys.powerctl", "reboot")
                        triggered = true
                    }
                    runCatching {
                        iface.javaClass.methods.firstOrNull { it.name.equals("reboot", ignoreCase = true) && it.parameterTypes.isEmpty() }
                            ?.invoke(iface)
                        triggered = true
                    }
                }
            }
        }
        runCatching {
            val cls = Class.forName("com.droidlogic.app.SystemControlManager")
            val inst = cls.methods.firstOrNull { it.name == "getInstance" && it.parameterTypes.isEmpty() }?.invoke(null)
            if (inst != null) {
                cls.getMethod("setProperty", String::class.java, String::class.java).invoke(inst, "sys.powerctl", "reboot")
                triggered = true
            }
        }
        runCatching {
            val sp = Class.forName("android.os.SystemProperties")
            sp.getMethod("set", String::class.java, String::class.java).invoke(null, "sys.powerctl", "reboot")
        }
        runCatching {
            val smClass = Class.forName("android.os.ServiceManager")
            val pBinder = smClass.getMethod("getService", String::class.java).invoke(null, Context.POWER_SERVICE) as? IBinder
            if (pBinder != null) {
                val stub = Class.forName("android.os.IPowerManager\$Stub")
                val ipm = stub.getMethod("asInterface", IBinder::class.java).invoke(null, pBinder)
                ipm?.javaClass?.getMethod(
                    "reboot",
                    Boolean::class.javaPrimitiveType,
                    String::class.java,
                    Boolean::class.javaPrimitiveType,
                )?.invoke(ipm, false, null, false)
                triggered = true
            }
        }
        return triggered
    }

    internal fun describeActiveRootSource(): String {
        val m = cachedMethodRef.get()
        if (m != null) return m.suBin
        if (hasVendorRootService()) return "SystemMix"
        return "su"
    }

    internal fun buildRootStatusSnapshot(
        isRooted: Boolean,
        isDevOwner: Boolean,
        isTestKeysRom: Boolean,
        rootSource: String,
    ): RootStatusSnapshot {
        return if (isRooted) {
            val src = rootSource.ifBlank { "su" }
            RootStatusSnapshot(
                checked = true,
                isRooted = true,
                shortLabel = "Root: ĐÃ ROOT (uid=0)",
                detailLabel = "Đã Root thật (uid=0 · $src)",
            )
        } else {
            RootStatusSnapshot(
                checked = true,
                isRooted = false,
                shortLabel = if (isDevOwner) "Root: CHƯA ROOT · Device Owner" else "Root: CHƯA ROOT",
                detailLabel = when {
                    isDevOwner -> "Chưa Root (Đã mở quyền Device Owner tương đương Root)"
                    isTestKeysRom -> "Chưa Root (ROM test-keys, không có quyền su uid=0)"
                    else -> "Chưa Root (Không có quyền su uid=0)"
                },
            )
        }
    }

    private fun updateRootStatusFromKnownProbe(context: Context): RootStatusSnapshot {
        val appCtx = context.applicationContext
        val rooted = cachedRootSuConfirmed || hasVendorRootService()
        val snap = buildRootStatusSnapshot(
            isRooted = rooted,
            isDevOwner = isDeviceOwner(appCtx),
            isTestKeysRom = Build.TAGS?.contains("test-keys", ignoreCase = true) == true,
            rootSource = describeActiveRootSource(),
        )
        currentRootStatus = snap
        AppStateHub.notifyExternalStateChanged()
        return snap
    }

    fun refreshRootStatusNow(
        context: Context,
        allowInteractiveGrant: Boolean = false,
    ): RootStatusSnapshot {
        val appCtx = context.applicationContext
        val rooted = hasRootSu(allowInteractiveGrant = allowInteractiveGrant)
        val snap = buildRootStatusSnapshot(
            isRooted = rooted,
            isDevOwner = isDeviceOwner(appCtx),
            isTestKeysRom = Build.TAGS?.contains("test-keys", ignoreCase = true) == true,
            rootSource = describeActiveRootSource(),
        )
        currentRootStatus = snap
        AppStateHub.notifyExternalStateChanged()
        return snap
    }

    internal fun hasRootSu(allowInteractiveGrant: Boolean = false): Boolean {
        if (cachedRootSuConfirmed) return true
        val waitSec = if (allowInteractiveGrant) 18L else 4L
        val ok = runRootCommand("/system/bin/id || id", timeoutSec = waitSec, requireToken = "uid=0")
        if (ok) {
            cachedRootSuConfirmed = true
            return true
        }
        if (hasVendorRootService()) {
            cachedRootSuConfirmed = true
            return true
        }
        return false
    }

    fun isFullRemotePowerAndOtaUnlocked(context: Context): Boolean {
        val appCtx = context.applicationContext
        if (isDeviceOwner(appCtx)) return true
        if (cachedRootSuConfirmed) return true
        if (CardReaderAccessibilityService.isEnabled(appCtx)) return true
        if (hasWriteSecureSettingsPermission(appCtx) && tryEnableSelfAccessibilityViaSecureSettings(appCtx)) return true
        if (LocalAdbRebootHelper.isPortOpen(timeoutMs = 120)) return true
        return false
    }

    fun detectRebootCapabilityMode(context: Context): String {
        val appCtx = context.applicationContext
        tryEnableSelfAccessibilityViaSecureSettings(appCtx)
        if (isDeviceOwner(appCtx)) return "DEVICE_OWNER_OS_REBOOT"
        if (hasRootSu(allowInteractiveGrant = false)) return "ROOT_OS_REBOOT"
        if (LocalAdbRebootHelper.isPortOpen()) return "LOCAL_ADB_OS_REBOOT"
        if (CardReaderAccessibilityService.isEnabled(appCtx)) return "ACCESSIBILITY_POWER_REBOOT"
        return "UNPRIVILEGED"
    }

    internal fun buildFullTvBoxUnlockShellScript(context: Context): String {
        val appCtx = context.applicationContext
        val pkg = appCtx.packageName
        val ownA11y = "$pkg/com.example.cardreader.CardReaderAccessibilityService"
        val siblingPkg = "com.edusing.chamcongtvbox"
        val siblingInstalled = runCatching { appCtx.packageManager.getPackageInfo(siblingPkg, 0) != null }.getOrDefault(false)
        val siblingA11y = "$siblingPkg/com.edusing.chamcongtvbox.service.remote.TvRemoteAccessibilityService"
        val curServices = runCatching {
            Settings.Secure.getString(appCtx.contentResolver, Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES).orEmpty()
        }.getOrDefault("")
        val adbPubLine = LocalAdbRebootHelper.getAndroidAdbPublicKeyLine(appCtx)
        return composeTvBoxUnlockShellScript(
            pkg = pkg,
            ownA11y = ownA11y,
            deviceAdminClass = ".CardReaderDeviceAdminReceiver",
            homeAliasClass = TV_HOME_ALIAS_CLASS,
            siblingPkg = if (siblingInstalled) siblingPkg else null,
            siblingA11y = if (siblingInstalled) siblingA11y else null,
            currentServices = curServices,
            adbPubLine = adbPubLine,
            sdkInt = Build.VERSION.SDK_INT,
        )
    }

    internal fun composeTvBoxUnlockShellScript(
        pkg: String,
        ownA11y: String,
        deviceAdminClass: String,
        homeAliasClass: String,
        siblingPkg: String?,
        siblingA11y: String?,
        currentServices: String,
        adbPubLine: String?,
        sdkInt: Int,
    ): String {
        val parts = currentServices.split(':').map { it.trim() }.filter { it.isNotEmpty() }.toMutableList()
        if (parts.none { it.equals(ownA11y, ignoreCase = true) }) parts.add(ownA11y)
        if (!siblingPkg.isNullOrBlank() && !siblingA11y.isNullOrBlank() && parts.none { it.equals(siblingA11y, ignoreCase = true) }) {
            parts.add(siblingA11y)
        }
        val nextServices = parts.joinToString(":")
        val safeAdbPubLine = adbPubLine?.replace("'", "")

        return buildString {
            append("setenforce 0 >/dev/null 2>&1; echo 0 > /sys/fs/selinux/enforce 2>/dev/null; ")
            if (!safeAdbPubLine.isNullOrBlank()) {
                val keyToken = safeAdbPubLine.take(64)
                append("mkdir -p /data/misc/adb >/dev/null 2>&1; touch /data/misc/adb/adb_keys >/dev/null 2>&1; ")
                append("(grep -q '$keyToken' /data/misc/adb/adb_keys 2>/dev/null || echo '$safeAdbPubLine' >> /data/misc/adb/adb_keys) >/dev/null 2>&1; ")
                append("chmod 700 /data/misc/adb >/dev/null 2>&1; chmod 640 /data/misc/adb/adb_keys >/dev/null 2>&1; chown 1000:2000 /data/misc/adb/adb_keys >/dev/null 2>&1; ")
            }
            append("setprop persist.adb.tcp.port 5555 >/dev/null 2>&1; setprop service.adb.tcp.port 5555 >/dev/null 2>&1; ")
            append("pm grant $pkg android.permission.WRITE_SECURE_SETTINGS >/dev/null 2>&1; ")
            if (sdkInt >= Build.VERSION_CODES.TIRAMISU) {
                append("pm grant $pkg android.permission.POST_NOTIFICATIONS >/dev/null 2>&1; ")
            }
            append("dpm set-device-owner $pkg/$deviceAdminClass >/dev/null 2>&1; ")
            append("dumpsys deviceidle whitelist +$pkg >/dev/null 2>&1; ")
            append("appops set $pkg SYSTEM_ALERT_WINDOW allow >/dev/null 2>&1; ")
            append("appops set $pkg REQUEST_INSTALL_PACKAGES allow >/dev/null 2>&1; ")
            append("appops set $pkg RUN_IN_BACKGROUND allow >/dev/null 2>&1; ")
            if (!siblingPkg.isNullOrBlank()) {
                append("pm grant $siblingPkg android.permission.WRITE_SECURE_SETTINGS >/dev/null 2>&1; ")
                append("dumpsys deviceidle whitelist +$siblingPkg >/dev/null 2>&1; ")
                append("appops set $siblingPkg SYSTEM_ALERT_WINDOW allow >/dev/null 2>&1; ")
                append("appops set $siblingPkg REQUEST_INSTALL_PACKAGES allow >/dev/null 2>&1; ")
                append("appops set $siblingPkg RUN_IN_BACKGROUND allow >/dev/null 2>&1; ")
            }
            append("settings put secure enabled_accessibility_services '$nextServices' >/dev/null 2>&1; ")
            append("settings put secure accessibility_enabled 1 >/dev/null 2>&1; ")
            append("pm enable $pkg/$homeAliasClass >/dev/null 2>&1; ")
            append("(cmd package set-home-activity $pkg/$homeAliasClass || pm set-home-activity $pkg/$homeAliasClass) >/dev/null 2>&1; ")
            append("svc power stayon true >/dev/null 2>&1; ")
            append("settings put global stay_on_while_plugged_in 7 >/dev/null 2>&1; ")
            append("settings put secure screensaver_enabled 0 >/dev/null 2>&1; ")
            append("settings put global hdmi_control_auto_device_off_enabled 0 >/dev/null 2>&1; ")
            append("settings put global wifi_sleep_policy 2 >/dev/null 2>&1; ")
            append("settings put global auto_time 1 >/dev/null 2>&1; ")
            append("settings put global auto_time_zone 1 >/dev/null 2>&1; ")
            append("settings put global window_animation_scale 0 >/dev/null 2>&1; ")
            append("settings put global transition_animation_scale 0 >/dev/null 2>&1; ")
            append("settings put global animator_duration_scale 0 >/dev/null 2>&1; ")
            append("locksettings set-disabled true >/dev/null 2>&1; wm dismiss-keyguard >/dev/null 2>&1; ")
            append("/system/bin/sync >/dev/null 2>&1")
        }
    }

    /**
     * Tự động kích hoạt mở khóa toàn quyền 100% ngay khi vừa cài đặt / cập nhật OTA / mở màn hình App:
     * - Không cần bấm bất kỳ nút nào trên TV Box.
     * - Chạy sau 650ms khi Activity đã lên Foreground để nếu Box dùng Magisk/SuperSU hoặc ADB có bảng hỏi quyền lần đầu,
     *   hệ thống Android hiển thị bảng xác nhận ngay lập tức (chờ 18s).
     * - Chỉ tự mở trang Trợ năng đúng 1 lần duy nhất lúc mới cài đặt (chưa lưu tài khoản trường) trên máy hoàn toàn chưa Root & tắt ADB.
     */
    fun autoUnlockOnInstallOrForegroundAsync(
        context: Context,
        isFirstInstallUnconfigured: Boolean,
    ) {
        val appCtx = context.applicationContext
        if (isFullRemotePowerAndOtaUnlocked(appCtx) || foregroundAutoUnlockDone) return
        Thread({
            runCatching {
                Thread.sleep(650L)
                if (isFullRemotePowerAndOtaUnlocked(appCtx) || foregroundAutoUnlockDone) return@Thread
                foregroundAutoUnlockDone = true

                val prefs = protectedContext(appCtx).getSharedPreferences(DIRECT_BOOT_PREFS, Context.MODE_PRIVATE)
                val alreadyOpenedA11yOnce = prefs.getBoolean(KEY_FIRST_INSTALL_A11Y_OPENED, false)
                val shouldOpenA11yIfNoRootOrAdb = isFirstInstallUnconfigured && !alreadyOpenedA11yOnce

                val res = unlockAllTvBoxPermissionsOneClick(
                    context = appCtx,
                    interactiveOnTv = true,
                    openAccessibilityOnFail = shouldOpenA11yIfNoRootOrAdb,
                )
                if (!res.ok && shouldOpenA11yIfNoRootOrAdb) {
                    prefs.edit().putBoolean(KEY_FIRST_INSTALL_A11Y_OPENED, true).apply()
                }
                if (res.ok) {
                    AppStateHub.log("SUCCESS", res.message)
                }
            }
        }, "CR-AutoForegroundUnlock").apply { isDaemon = true }.start()
    }

    /**
     * Thực thi trọn gói mọi quyền của file `Cai_Dat_TVBox_1_Lan_Vinh_Vien` ngay bên trong TV Box qua Root / SystemMix / ADB 5555 / SecureSettings.
     */
    fun unlockAllTvBoxPermissionsOneClick(
        context: Context,
        interactiveOnTv: Boolean = true,
        openAccessibilityOnFail: Boolean = interactiveOnTv,
    ): CommandResult = synchronized(unlockMutex) {
        val appCtx = context.applicationContext
        try {
            val script = buildFullTvBoxUnlockShellScript(appCtx)
            val waitRootSec = if (interactiveOnTv) 18L else 5L
            val rootOk = runRootCommand(script, timeoutSec = waitRootSec) ||
                hasRootSu(allowInteractiveGrant = interactiveOnTv).also { if (it) runRootCommand(script, timeoutSec = 8L) } ||
                tryVendorRootShell(script)

            tryEnableSelfAccessibilityViaSecureSettings(appCtx)

            if (rootOk || isDeviceOwner(appCtx)) {
                val modeName = if (isDeviceOwner(appCtx)) "Device Owner + Root" else "Root Hệ thống"
                return@synchronized CommandResult(
                    ok = true,
                    message = "Đã tự động mở khóa vĩnh viễn toàn quyền TV Box ($modeName): Khởi động lại nguồn từ xa + Tự cập nhật ngầm 100% + Vào thẳng App 24/7!",
                )
            }

            val (adbOk, _) = LocalAdbRebootHelper.tryRunShellCommand(
                context = appCtx,
                shellCommand = script,
                allowInteractivePrompt = interactiveOnTv,
            )
            tryEnableSelfAccessibilityViaSecureSettings(appCtx)

            if (adbOk || LocalAdbRebootHelper.isPortOpen()) {
                return@synchronized CommandResult(
                    ok = true,
                    message = "Đã tự động mở khóa toàn quyền TV Box qua Cầu nối ADB nội bộ: Khởi động lại nguồn từ xa + Tự cập nhật ngầm + 24/7!",
                )
            }

            if (CardReaderAccessibilityService.isEnabled(appCtx)) {
                return@synchronized CommandResult(
                    ok = true,
                    message = "Đã bật quyền Trợ năng điều khiển nguồn & Tự cập nhật không chạm!",
                )
            }

            if (openAccessibilityOnFail) {
                val launchCtx: Context = CardReaderAccessibilityService.unwrapHostActivity(context) ?: context
                CardReaderAccessibilityService.openSettings(launchCtx)
                return@synchronized CommandResult(
                    ok = false,
                    message = "Không phát hiện Root/ADB — đã mở thẳng trang Trợ năng: hãy chọn 'Quẹt Thẻ Đón Trả' rồi gạt Bật (ON)!",
                )
            }

            return@synchronized CommandResult(false, "Chưa mở được quyền hệ thống tự động trên Box này.")
        } finally {
            updateRootStatusFromKnownProbe(appCtx)
        }
    }

    /**
     * Tự gạt BẬT Trợ năng ngay lập tức (< 2ms, 0 gọi su/Root) nếu TV Box đã từng được cấp WRITE_SECURE_SETTINGS / Device Owner.
     */
    fun trySilentEnableAccessibilityFast(context: Context): Boolean {
        val appCtx = context.applicationContext
        if (CardReaderAccessibilityService.isEnabled(appCtx)) {
            AppStateHub.setAccessibilityEnabledState(true)
            return true
        }
        if (tryEnableSelfAccessibilityViaSecureSettings(appCtx) && CardReaderAccessibilityService.isEnabled(appCtx)) {
            AppStateHub.setAccessibilityEnabledState(true)
            return true
        }
        AppStateHub.setAccessibilityEnabledState(false)
        return false
    }

    fun canResolveAccessibilitySettings(context: Context): Boolean =
        CardReaderAccessibilityService.canResolveAccessibilityOrTvSettings(context)

    /**
     * Bật hoặc mở thẳng mục Trợ năng trong 1 bước duy nhất (0 gọi su/Root, 0 chờ 18s):
     * - Nếu máy đã có quyền WRITE_SECURE_SETTINGS / Device Owner -> tự gạt BẬT Trợ năng ngay lập tức.
     * - Nếu là máy thường chưa cấp quyền -> giữ nguyên Activity đang hiển thị để mở thẳng Trợ năng trên Android TV 11–15 (Allwinner HL2.0 Z3).
     */
    fun openOrEnableAccessibilityOneStep(context: Context): CommandResult {
        val appCtx = context.applicationContext
        if (trySilentEnableAccessibilityFast(appCtx)) {
            return CommandResult(true, "Trợ năng TV Box đã BẬT sẵn sàng!")
        }
        AppStateHub.pauseKioskWatchdogForSystemFlow(240_000L)
        pendingAutoReturnAfterA11yEnableUntilMs = SystemClock.elapsedRealtime() + 300_000L
        val launchCtx: Context = CardReaderAccessibilityService.unwrapHostActivity(context) ?: context
        val opened = CardReaderAccessibilityService.openSettings(launchCtx)
        return if (opened) {
            CommandResult(
                true,
                "Đã mở mục Trợ năng trên TV — chọn 'CardReader TV Box' rồi gạt BẬT (ON)! (Nếu dòng bị mờ trên Android 15: bấm Mở Thông tin App -> Cho phép cài đặt bị hạn chế)"
            )
        } else {
            pendingAutoReturnAfterA11yEnableUntilMs = 0L
            CommandResult(
                false,
                "Không mở được trang Trợ năng tự động — hãy bấm 'Mở Thông tin App' hoặc vào Cài đặt TV › Hỗ trợ tiếp cận › Dịch vụ đã tải xuống."
            )
        }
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
        activity: Activity? = null,
        skipRoleManager: Boolean = false,
    ): CommandResult {
        val appCtx = context.applicationContext
        val pkg = appCtx.packageName
        val homeComp = ComponentName(pkg, TV_HOME_ALIAS_CLASS)
        val adminComp = ComponentName(pkg, CardReaderDeviceAdminReceiver::class.java.name)

        runCatching {
            protectedContext(appCtx)
                .getSharedPreferences(DIRECT_BOOT_PREFS, Context.MODE_PRIVATE)
                .edit()
                .putBoolean(KEY_ADMIN_DISABLED_HOME_OS, !enabled)
                .apply()
        }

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
            StartupMandatoryPermissions.evaluate(appCtx)
            return CommandResult(
                ok = true,
                message = if (enabled) "Đã khóa ứng dụng làm Giao diện Hệ thống TV Box (Device Owner) — mở lại máy sẽ vào thẳng App." else "Đã trả lại Màn hình chính mặc định Android TV.",
            )
        }

        if (hasRootSu(allowInteractiveGrant = false)) {
            val script = if (enabled) {
                buildFullTvBoxUnlockShellScript(appCtx)
            } else {
                "setenforce 0 >/dev/null 2>&1; pm disable $pkg/$TV_HOME_ALIAS_CLASS >/dev/null 2>&1"
            }
            runRootCommand(script, timeoutSec = 6L)
            tryEnableSelfAccessibilityViaSecureSettings(appCtx)
            StartupMandatoryPermissions.evaluate(appCtx)
            return CommandResult(
                ok = true,
                message = if (enabled) "Đã đặt App thay thế Giao diện Hệ thống TV Box (Root) — mở lại máy sẽ vào thẳng App." else "Đã trả lại Màn hình chính gốc của TV Box.",
            )
        }

        if (LocalAdbRebootHelper.isPortOpen(timeoutMs = 120)) {
            val adbCmd = if (enabled) {
                "pm enable $pkg/$TV_HOME_ALIAS_CLASS >/dev/null 2>&1; (cmd package set-home-activity $pkg/$TV_HOME_ALIAS_CLASS || pm set-home-activity $pkg/$TV_HOME_ALIAS_CLASS) >/dev/null 2>&1"
            } else {
                "pm disable $pkg/$TV_HOME_ALIAS_CLASS >/dev/null 2>&1"
            }
            val (adbOk, _) = LocalAdbRebootHelper.tryRunShellCommand(
                context = appCtx,
                shellCommand = adbCmd,
                allowInteractivePrompt = false,
            )
            if (adbOk && (!enabled || isDefaultHomeApp(appCtx))) {
                StartupMandatoryPermissions.evaluate(appCtx)
                return CommandResult(
                    ok = true,
                    message = if (enabled) "Đã đặt App thay thế Giao diện Hệ thống TV Box qua Cầu nối ADB — mở lại máy sẽ vào thẳng App." else "Đã trả lại Màn hình chính gốc của TV Box.",
                )
            }
        }

        if (enabled && isDefaultHomeApp(appCtx)) {
            StartupMandatoryPermissions.evaluate(appCtx)
            return CommandResult(ok = true, message = "Ứng dụng đã là Giao diện Hệ thống (Màn hình chính mặc định) của TV Box!")
        }

        if (enabled && allowInteractivePrompt) {
            AppStateHub.pauseKioskWatchdogForSystemFlow(240_000L)
            val hostActivity = activity ?: AppStateHub.getActiveActivity()
            if (!skipRoleManager && Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q && hostActivity != null && !hostActivity.isFinishing) {
                val roleLaunched = runCatching {
                    val rm = appCtx.getSystemService(RoleManager::class.java)
                    if (rm != null && rm.isRoleAvailable(RoleManager.ROLE_HOME) && !rm.isRoleHeld(RoleManager.ROLE_HOME)) {
                        val roleIntent = rm.createRequestRoleIntent(RoleManager.ROLE_HOME)
                        if (Looper.myLooper() == Looper.getMainLooper()) {
                            hostActivity.startActivityForResult(roleIntent, REQ_CODE_ROLE_HOME)
                        } else {
                            mainHandler?.post {
                                runCatching { hostActivity.startActivityForResult(roleIntent, REQ_CODE_ROLE_HOME) }
                            }
                        }
                        true
                    } else {
                        false
                    }
                }.getOrDefault(false)
                if (roleLaunched) {
                    return CommandResult(
                        ok = true,
                        message = "Đã mở bảng chọn Giao diện Hệ thống trên TV — hãy chọn 'Quẹt Thẻ Đón Trả' rồi bấm 'Đặt làm mặc định / Luôn chọn'!",
                    )
                }
            }
            return launchHomeSettingsOrChooserFallback(hostActivity ?: appCtx)
        }
        StartupMandatoryPermissions.evaluate(appCtx)
        return CommandResult(
            ok = true,
            message = if (enabled) "Đã bật chế độ Giao diện Hệ thống ưu tiên vào thẳng App khi TV Box lên nguồn." else "Đã tắt chế độ Giao diện Hệ thống TV Box.",
        )
    }

    fun launchHomeSettingsOrChooserFallback(context: Context): CommandResult {
        AppStateHub.pauseKioskWatchdogForSystemFlow(240_000L)
        val launchCtx: Context = CardReaderAccessibilityService.unwrapHostActivity(context) ?: context
        val pm = launchCtx.packageManager
        val launchOnUi: (Intent) -> Boolean = { rawIntent ->
            runCatching {
                val intent = Intent(rawIntent).apply {
                    if (launchCtx !is Activity) addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                }
                if (Looper.myLooper() == Looper.getMainLooper()) {
                    launchCtx.startActivity(intent)
                } else {
                    mainHandler?.post {
                        runCatching {
                            val target = CardReaderAccessibilityService.unwrapHostActivity(launchCtx) ?: launchCtx
                            if (target !is Activity) intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                            target.startActivity(intent)
                        }
                    }
                }
                true
            }.getOrDefault(false)
        }

        val homeSettingsIntent = Intent(Settings.ACTION_HOME_SETTINGS)
        if (CardReaderAccessibilityService.isRealResolvableActivity(pm, homeSettingsIntent) &&
            launchOnUi(homeSettingsIntent)
        ) {
            return CommandResult(
                ok = true,
                message = "Đã mở cài đặt Ứng dụng Màn hình chính trên TV — hãy chọn 'Quẹt Thẻ Đón Trả' để thay thế Giao diện Hệ thống!",
            )
        }

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
            val defaultAppsIntent = Intent(Settings.ACTION_MANAGE_DEFAULT_APPS_SETTINGS)
            if (CardReaderAccessibilityService.isRealResolvableActivity(pm, defaultAppsIntent) &&
                launchOnUi(defaultAppsIntent)
            ) {
                return CommandResult(
                    ok = true,
                    message = "Đã mở trang Ứng dụng mặc định — hãy chọn mục 'Ứng dụng Màn hình chính' › Chọn 'Quẹt Thẻ Đón Trả'!",
                )
            }
        }

        val realHomeCount = runCatching {
            val homeIntent = Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_HOME)
            pm.queryIntentActivities(homeIntent, PackageManager.MATCH_DEFAULT_ONLY)
                .count { info ->
                    info.activityInfo?.enabled == true &&
                        !CardReaderAccessibilityService.isStubSettingsActivityName(info.activityInfo?.name)
                }
        }.getOrDefault(0)
        if (realHomeCount >= 2) {
            val homeChooser = Intent(Intent.ACTION_MAIN).apply {
                addCategory(Intent.CATEGORY_HOME)
            }
            if (launchOnUi(homeChooser)) {
                return CommandResult(
                    ok = true,
                    message = "Đã kích hoạt bảng chọn Màn hình chính — hãy chọn 'Quẹt Thẻ Đón Trả' và bấm 'Luôn chọn (Always)'!",
                )
            }
        }

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            val pkgUri = android.net.Uri.parse("package:${launchCtx.packageName}")
            val overlayCandidates = listOf(
                Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION, pkgUri),
                Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION),
            )
            for (candidate in overlayCandidates) {
                if (CardReaderAccessibilityService.isRealResolvableActivity(pm, candidate) && launchOnUi(candidate)) {
                    return CommandResult(
                        ok = true,
                        message = "ROM TV Box khóa đổi Launcher mặc định — hãy gạt BẬT 'Hiển thị trên ứng dụng khác' (hoặc Trợ năng) để tự mở thẳng vào App khi bật máy.",
                    )
                }
            }
        }

        return CommandResult(
            ok = false,
            message = "ROM TV Box khóa đổi Launcher mặc định — chỉ cần bật Trợ năng TV Box là tự mở thẳng vào App 100% khi bật máy!",
        )
    }

    fun requestRemoteSystemReboot(
        context: Context,
        deviceName: String,
        lockSystemHome: Boolean = true,
        delayMs: Long = 650L,
    ): CommandResult {
        val appCtx = context.applicationContext
        val readiness = evaluateThreePillarsForReboot(appCtx)
        if (!readiness.ready) {
            return CommandResult(ok = false, message = readiness.denialMessage)
        }
        markPendingBootStraightIntoApp(appCtx, lockSystemHome)
        if (lockSystemHome) {
            setSystemHomeKioskMode(appCtx, enabled = true, allowInteractivePrompt = false)
        }
        var tier = detectRebootCapabilityMode(appCtx)
        if (tier == "UNPRIVILEGED" && hasVendorRootService()) {
            tier = "ROOT_OS_REBOOT"
        }

        Thread {
            runCatching { Thread.sleep(delayMs.coerceIn(250L, 3_000L)) }
            executeRebootTierChainNow(appCtx)
        }.apply {
            name = "CardReader-System-Reboot"
            isDaemon = true
            start()
        }

        return when (tier) {
            "DEVICE_OWNER_OS_REBOOT" -> CommandResult(true, "Đang tắt nguồn & khởi động lại TV Box $deviceName (Device Owner) — khi bật lại sẽ vào thẳng App...")
            "ROOT_OS_REBOOT" -> CommandResult(true, "Đang tắt nguồn & khởi động lại TV Box $deviceName (Root Hệ thống / Kernel) — khi bật lại sẽ vào thẳng App...")
            "LOCAL_ADB_OS_REBOOT" -> CommandResult(true, "Đang tắt nguồn & khởi động lại TV Box $deviceName (Cầu nối phần cứng ADB) — khi bật lại sẽ vào thẳng App...")
            "ACCESSIBILITY_POWER_REBOOT" -> CommandResult(true, "Đang kích hoạt tắt nguồn & khởi động lại TV Box $deviceName qua Menu nguồn hệ thống — khi bật lại sẽ vào thẳng App...")
            else -> CommandResult(true, "Đang cưỡng bức khởi động lại nguồn TV Box $deviceName đa tầng (Root / Kernel / SystemMix / ADB) — nếu trên TV hiện hỏi quyền Root lần đầu hãy bấm Cho phép...")
        }
    }

    fun requestColdAppRestart(context: Context, deviceName: String, delayMs: Long = 350L): CommandResult {
        val appCtx = context.applicationContext
        markPendingBootStraightIntoApp(appCtx, lockSystemHome = true)
        armPostResetForegroundGuard(60_000L)
        ensureHomeAliasEnabledForRoleIfAllowed(appCtx)
        trySilentEnableAccessibilityFast(appCtx)
        Thread {
            runCatching { Thread.sleep(delayMs.coerceIn(120L, 2_000L)) }
            performCleanResetStraightToForegroundNow(appCtx)
        }.apply {
            name = "CardReader-Clean-Reset"
            isDaemon = true
            start()
        }
        return CommandResult(
            ok = true,
            message = "Đang làm mới & mở thẳng lại màn hình ứng dụng trên $deviceName (giữ nguyên Trợ năng & Hệ điều hành TV)...",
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
        runCatching {
            val unlockScript = buildFullTvBoxUnlockShellScript(appCtx)
            if (runRootCommand(unlockScript, timeoutSec = 12L) || tryVendorRootShell(unlockScript)) {
                tryEnableSelfAccessibilityViaSecureSettings(appCtx)
            }
        }

        // Tầng 1: Device Owner chuẩn Android Enterprise (API 24+)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N && isDeviceOwner(appCtx)) {
            runCatching {
                val dpm = appCtx.getSystemService(Context.DEVICE_POLICY_SERVICE) as? DevicePolicyManager
                val adminComp = ComponentName(appCtx, CardReaderDeviceAdminReceiver::class.java)
                dpm?.reboot(adminComp)
            }
            runCatching { Thread.sleep(2_200L) }
        }

        // Tầng 2: Root đa nhân toàn diện (`setenforce 0` + `sys.powerctl` + `svc power` + Direct Kernel `toybox reboot -f` + Magic SysRq `/proc/sysrq-trigger`)
        runCatching {
            val kernelRootRebootScript = buildString {
                append("/system/bin/sync; ")
                append("setenforce 0 >/dev/null 2>&1; echo 0 > /sys/fs/selinux/enforce 2>/dev/null; ")
                append("/system/bin/setprop sys.powerctl reboot >/dev/null 2>&1; ")
                append("(/system/bin/svc power reboot >/dev/null 2>&1 &); ")
                append("(/system/bin/am broadcast -a android.intent.action.REBOOT --ez nowait true >/dev/null 2>&1 &); ")
                append("/system/bin/reboot >/dev/null 2>&1; reboot >/dev/null 2>&1; ")
                append("sleep 1; ")
                append("/system/bin/toybox reboot -f >/dev/null 2>&1; toybox reboot -f >/dev/null 2>&1; ")
                append("/system/xbin/busybox reboot -f >/dev/null 2>&1; busybox reboot -f >/dev/null 2>&1; ")
                append("sleep 1; ")
                append("echo 1 > /proc/sys/kernel/sysrq 2>/dev/null; ")
                append("echo s > /proc/sysrq-trigger 2>/dev/null; ")
                append("echo u > /proc/sysrq-trigger 2>/dev/null; ")
                append("echo b > /proc/sysrq-trigger 2>/dev/null")
            }
            runRootCommand(kernelRootRebootScript, timeoutSec = 10L)
            runDirectRootExec(arrayOf("/system/bin/setenforce", "0"), timeoutSec = 2L)
            runDirectRootExec(arrayOf("/system/bin/setprop", "sys.powerctl", "reboot"), timeoutSec = 2L)
            runDirectRootExec(arrayOf("/system/bin/toybox", "reboot", "-f"), timeoutSec = 2L)
            runDirectRootExec(arrayOf("/system/bin/reboot"), timeoutSec = 2L)
            runDirectRootExec(arrayOf("/system/bin/svc", "power", "reboot"), timeoutSec = 3L)
        }
        runCatching { Thread.sleep(1_600L) }

        // Tầng 3: Dịch vụ phần cứng nhà sản xuất chip (Allwinner HL2.0 Z3 `SystemMix` / Amlogic `SystemControl` / `IPowerManager`)
        if (tryVendorHardwareReboot()) {
            runCatching { Thread.sleep(2_000L) }
        }

        // Tầng 4: Giao thức ADB phần cứng cục bộ `127.0.0.1:5555` / LAN IP (kèm bắt tay 3 bước `ADB_AUTH_RSAPUBLICKEY`)
        if (LocalAdbRebootHelper.tryHardwareReboot(appCtx, allowInteractivePrompt = true)) {
            runCatching { Thread.sleep(2_600L) }
        }

        // Tầng 5: PowerManager.reboot (trên ROM OEM cài trong /system/priv-app có cấp sẵn quyền hệ thống)
        runCatching {
            val pm = appCtx.getSystemService(Context.POWER_SERVICE) as? PowerManager
            pm?.javaClass?.getMethod("reboot", String::class.java)?.invoke(pm, null)
        }
        runCatching { Thread.sleep(1_000L) }

        // Tầng 6: Menu nguồn hệ thống qua AccessibilityService
        tryEnableSelfAccessibilityViaSecureSettings(appCtx)
        val a11ySvc = CardReaderAccessibilityService.getActiveInstance()
        if (a11ySvc != null) {
            if (armAndTriggerAccessibilityPowerReboot(a11ySvc, appCtx)) {
                runCatching { Thread.sleep(14_000L) }
            }
        }

        // Tầng 7: Dự phòng cuối cùng nếu sau 16s máy chưa sập nguồn — làm mới sạch và mở thẳng vào màn hình App (tuyệt đối không exitProcess làm văng về Home hay rớt Trợ năng)
        performCleanResetStraightToForegroundNow(appCtx)
    }

    private fun buildTargetActivityIntent(appCtx: Context): Intent {
        val cfg = AppConfigStore(appCtx).load()
        return if (cfg.hasCredentials) {
            Intent(appCtx, WebViewActivity::class.java).apply {
                putExtra("username", cfg.username)
                putExtra("password", cfg.password)
                putExtra("from_boot_or_reset", true)
                addFlags(
                    Intent.FLAG_ACTIVITY_NEW_TASK or
                        Intent.FLAG_ACTIVITY_CLEAR_TOP or
                        Intent.FLAG_ACTIVITY_SINGLE_TOP or
                        Intent.FLAG_ACTIVITY_REORDER_TO_FRONT or
                        Intent.FLAG_ACTIVITY_NO_ANIMATION
                )
            }
        } else {
            Intent(appCtx, MainActivity::class.java).apply {
                putExtra("from_boot_or_reset", true)
                addFlags(
                    Intent.FLAG_ACTIVITY_NEW_TASK or
                        Intent.FLAG_ACTIVITY_CLEAR_TOP or
                        Intent.FLAG_ACTIVITY_SINGLE_TOP or
                        Intent.FLAG_ACTIVITY_REORDER_TO_FRONT or
                        Intent.FLAG_ACTIVITY_NO_ANIMATION
                )
            }
        }
    }

    private const val BOOT_FULLSCREEN_CHANNEL_ID = "cardreader_boot_wakeup_fsi"
    private const val BOOT_FULLSCREEN_NOTIF_ID = 8699

    fun fireBootFullScreenWakeupNotification(context: Context) {
        runCatching {
            val appCtx = context.applicationContext
            if (AppStateHub.getScreenType() != ScreenType.BACKGROUND) return
            val nm = appCtx.getSystemService(Context.NOTIFICATION_SERVICE) as? android.app.NotificationManager ?: return
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                val ch = android.app.NotificationChannel(
                    BOOT_FULLSCREEN_CHANNEL_ID,
                    "Tự mở ứng dụng sau khi khởi động lại",
                    android.app.NotificationManager.IMPORTANCE_HIGH,
                ).apply {
                    setSound(null, null)
                    enableVibration(false)
                    setShowBadge(false)
                }
                nm.createNotificationChannel(ch)
            }
            val targetIntent = buildTargetActivityIntent(appCtx)
            val creatorBalOpts = buildCreatorBalActivityOptionsBundle()
            val pi = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE && creatorBalOpts != null) {
                PendingIntent.getActivity(
                    appCtx,
                    BOOT_FULLSCREEN_NOTIF_ID,
                    targetIntent,
                    PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
                    creatorBalOpts,
                )
            } else {
                PendingIntent.getActivity(
                    appCtx,
                    BOOT_FULLSCREEN_NOTIF_ID,
                    targetIntent,
                    PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
                )
            }
            val notif = androidx.core.app.NotificationCompat.Builder(appCtx, BOOT_FULLSCREEN_CHANNEL_ID)
                .setSmallIcon(com.example.cardreader.R.mipmap.ic_launcher)
                .setContentTitle("PM Quẹt Thẻ Đón Trả")
                .setContentText("Đang mở thẳng vào màn hình trực 24/7...")
                .setPriority(androidx.core.app.NotificationCompat.PRIORITY_HIGH)
                .setCategory(androidx.core.app.NotificationCompat.CATEGORY_CALL)
                .setSilent(true)
                .setAutoCancel(true)
                .setTimeoutAfter(12_000L)
                .setFullScreenIntent(pi, true)
                .setContentIntent(pi)
                .build()
            nm.notify(BOOT_FULLSCREEN_NOTIF_ID, notif)

            val hasOverlay = Build.VERSION.SDK_INT < Build.VERSION_CODES.M ||
                runCatching { Settings.canDrawOverlays(appCtx) }.getOrDefault(false)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE &&
                (hasOverlay || isDefaultHomeApp(appCtx) || isDeviceOwner(appCtx))
            ) {
                val senderBalOpts = buildSenderBalActivityOptionsBundle()
                runCatching { pi.send(appCtx, 0, null, null, null, null, senderBalOpts) }
            }
        }
    }

    fun cancelBootFullScreenWakeupNotification(context: Context) {
        runCatching {
            val nm = context.applicationContext.getSystemService(Context.NOTIFICATION_SERVICE) as? android.app.NotificationManager
            nm?.cancel(BOOT_FULLSCREEN_NOTIF_ID)
        }
    }

    /**
     * Làm mới sạch trạng thái ứng dụng và đưa thẳng màn hình App lên tiền cảnh mà không giết tiến trình nền:
     * - Bảo toàn 100% kết nối Binder của `CardReaderAccessibilityService` (không bao giờ bị hệ thống unbind hoặc rơi về Android Home).
     * - Kèm hẹn `AlarmManager` 2 nhịp dự phòng (+1.8s & +5.0s) để chắc chắn 100% tự mở lại App sau Reset.
     */
    internal fun performCleanResetStraightToForegroundNow(appCtx: Context) {
        armPostResetForegroundGuard(60_000L)
        ensureHomeAliasEnabledForRoleIfAllowed(appCtx)
        trySilentEnableAccessibilityFast(appCtx)
        com.example.cardreader.LanControlService.ensureStarted(appCtx)
        CardReaderApp.scheduleBootWakeupAlarms(appCtx, longArrayOf(1_800L, 5_000L, 11_000L))
        fireBootFullScreenWakeupNotification(appCtx)

        mainHandler?.post {
            runCatching {
                val active = AppStateHub.getActiveActivity()
                if (active is WebViewActivity && !active.isFinishing) {
                    active.executeLanWebAction("clear_ram_soft", org.json.JSONObject())
                }
                launchTargetActivityNow(appCtx)
                if (active != null && !active.isFinishing) {
                    val cfg = AppConfigStore(appCtx).load()
                    val wantWeb = cfg.hasCredentials
                    if ((wantWeb && active is MainActivity) || (!wantWeb && active is WebViewActivity)) {
                        active.finish()
                    } else if (active is WebViewActivity && wantWeb) {
                        active.applyNewConfigAndRelogin(cfg)
                    }
                }
            }
        }

        CardReaderAccessibilityService.getActiveInstance()
            ?.scheduleForegroundLaunchWaves(longArrayOf(350L, 1_100L, 2_400L, 4_500L, 7_500L))
            ?: runPostBootForegroundBurst(appCtx)
    }

    fun launchTargetActivityNow(context: Context) {
        val appCtx = context.applicationContext
        val targetIntent = buildTargetActivityIntent(appCtx)
        val a11y = (context as? CardReaderAccessibilityService) ?: CardReaderAccessibilityService.getActiveInstance()
        if (a11y != null && a11y.launchActivityFromAccessibility(targetIntent)) {
            return
        }
        val activeAct = CardReaderAccessibilityService.unwrapHostActivity(context)
        if (activeAct != null && runCatching { activeAct.startActivity(targetIntent); true }.getOrDefault(false)) {
            return
        }
        val balOpts = buildCreatorBalActivityOptionsBundle()
        runCatching {
            if (balOpts != null) appCtx.startActivity(targetIntent, balOpts) else appCtx.startActivity(targetIntent)
        }
    }

    fun runPostBootForegroundBurst(context: Context) {
        val appCtx = context.applicationContext
        val pkg = appCtx.packageName
        armPostResetForegroundGuard(75_000L)
        Thread {
            // Khoảng nghỉ giữa từng đợt kiểm chứng (t=0s, 0.9s, 2.2s, 4.2s, 7.0s, 11.0s, 17.0s, 26.0s) — tuyệt đối KHÔNG gọi hasRootSu() đồng bộ lúc t=0s tránh nghẽn CPU lúc boot!
            val stepDelaysMs = longArrayOf(0L, 900L, 1_300L, 2_000L, 2_800L, 4_000L, 6_000L, 9_000L)
            var probedRootLate = false
            for ((idx, waitMs) in stepDelaysMs.withIndex()) {
                if (waitMs > 0L) runCatching { Thread.sleep(waitMs) }
                if (SystemClock.elapsedRealtime() < AppStateHub.systemFlowPauseUntilElapsedMs) continue
                ensureHomeAliasEnabledForRoleIfAllowed(appCtx)
                trySilentEnableAccessibilityFast(appCtx)
                val cfg = AppConfigStore(appCtx).load()
                val desiredScreen = if (cfg.hasCredentials) ScreenType.WEBVIEW else ScreenType.MAIN
                val targetActivityClass = if (desiredScreen == ScreenType.WEBVIEW) {
                    "com.example.cardreader.WebViewActivity"
                } else {
                    "com.example.cardreader.MainActivity"
                }
                val currentScreen = AppStateHub.getScreenType()
                if (currentScreen == ScreenType.BACKGROUND || currentScreen != desiredScreen) {
                    fireBootFullScreenWakeupNotification(appCtx)
                    launchTargetActivityNow(appCtx)
                    if (!probedRootLate && idx >= 4) {
                        probedRootLate = true
                        hasRootSu(allowInteractiveGrant = false)
                    }
                    if (cachedRootSuConfirmed) {
                        runRootCommand(
                            "setenforce 0 >/dev/null 2>&1; wm dismiss-keyguard >/dev/null 2>&1; am start -W -n $pkg/$targetActivityClass >/dev/null 2>&1",
                            timeoutSec = 3L,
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
        powerMenuRebootArmedUntilElapsedMs = SystemClock.elapsedRealtime() + 13_500L
        lastPowerMenuClickElapsedMs = 0L
        powerMenuClicksPerformed = 0
        mainHandler?.removeCallbacks(powerMenuPollRunnable)
        val opened = runCatching {
            service.performGlobalAction(AccessibilityService.GLOBAL_ACTION_POWER_DIALOG)
        }.getOrDefault(false)
        if (opened) {
            mainHandler?.postDelayed(powerMenuPollRunnable, 220L)
            Thread {
                runCatching { Thread.sleep(13_600L) }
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
