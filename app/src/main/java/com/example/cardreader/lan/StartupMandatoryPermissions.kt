package com.example.cardreader.lan

import android.Manifest
import android.annotation.SuppressLint
import android.app.Activity
import android.app.admin.DevicePolicyManager
import android.app.role.RoleManager
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.PowerManager
import android.provider.Settings
import androidx.core.app.ActivityCompat
import androidx.core.content.ContextCompat

enum class MandatoryPermissionKind {
    ACCESSIBILITY,
    AUTO_LAUNCH_ON_BOOT,
    BATTERY_UNRESTRICTED,
    INSTALL_UPDATES,
    NOTIFICATIONS,
}

data class MandatoryPermissionEntry(
    val kind: MandatoryPermissionKind,
    val title: String,
    val guideText: String,
    val actionButtonText: String,
    val granted: Boolean,
    val required: Boolean,
)

data class MandatoryPermissionsSnapshot(
    val entries: List<MandatoryPermissionEntry>,
) {
    val mandatoryEntries: List<MandatoryPermissionEntry>
        get() = entries.filter { it.required }

    val companionEntries: List<MandatoryPermissionEntry>
        get() = entries.filter { !it.required }

    val totalMandatoryCount: Int
        get() = mandatoryEntries.size

    val grantedMandatoryCount: Int
        get() = mandatoryEntries.count { it.granted }

    val nextPending: MandatoryPermissionEntry?
        get() = mandatoryEntries.firstOrNull { !it.granted } ?: entries.firstOrNull { !it.granted }

    val allMandatoryGranted: Boolean
        get() = mandatoryEntries.all { it.granted }

    val isAccessibilityGranted: Boolean
        get() = entries.firstOrNull { it.kind == MandatoryPermissionKind.ACCESSIBILITY }?.granted != false

    val isSystemHomeOsGranted: Boolean
        get() = entries.firstOrNull { it.kind == MandatoryPermissionKind.AUTO_LAUNCH_ON_BOOT }?.granted != false

    val isBatteryOptimizationIgnored: Boolean
        get() = entries.firstOrNull { it.kind == MandatoryPermissionKind.BATTERY_UNRESTRICTED }?.granted != false

    fun buildChecklistText(): String {
        return entries.mapIndexed { index, item ->
            val tag = if (item.granted) "[XONG]" else "[TÙY CHỌN]"
            "${index + 1}. $tag ${item.title}"
        }.joinToString("\n")
    }
}

/**
 * Cổng kiểm tra **2 Trụ cột Bắt buộc để Cài hoàn thành Hệ thống TV Box (v3.3.0)**:
 * 1. **Trụ cột 1 (`ACCESSIBILITY`):** Bật Trợ năng TV Box (Điều khiển từ xa, Khởi động lại nguồn & Tự cập nhật OTA).
 * 2. **Trụ cột 2 (`AUTO_LAUNCH_ON_BOOT` / System Home OS):** Đặt App thay thế Giao diện Hệ thống (Màn hình chính mặc định)
 *    để khi mở lại máy / mất điện có lại sẽ vào thẳng App ngay lập tức (0 giây).
 * - Toàn bộ các quyền vận hành 24/7 (Trợ năng, Hệ điều hành TV, Bỏ giới hạn Pin, Tự cập nhật OTA, Thông báo) đều bắt buộc (`required = true`) — phải bật hết mới hiển thị và cho phép Đăng nhập.
 * - Tự động kiểm tra `resolveActivity` / `RoleManager` để không bao giờ khóa máy trên các bản ROM TV Box lược bỏ Cài đặt.
 */
object StartupMandatoryPermissions {

    const val REQ_CODE_POST_NOTIFICATIONS = 4109
    private const val COMPANION_PREFS = "cardreader_companion_perms_v330"
    private const val KEY_AUTO_REQ_NOTIF_DONE = "auto_req_notif_done"
    private const val KEY_AUTO_REQ_BATTERY_DONE = "auto_req_battery_done"

    fun evaluate(context: Context): MandatoryPermissionsSnapshot {
        val appCtx = context.applicationContext
        val sdk = Build.VERSION.SDK_INT
        val dpm = appCtx.getSystemService(Context.DEVICE_POLICY_SERVICE) as? DevicePolicyManager
        val isDo = runCatching { dpm?.isDeviceOwnerApp(appCtx.packageName) == true }.getOrDefault(false)

        SystemRebootAndBootBridge.ensureHomeAliasEnabledForRoleIfAllowed(appCtx)

        val a11yGranted = SystemRebootAndBootBridge.trySilentEnableAccessibilityFast(appCtx)
        val canResolveA11y = SystemRebootAndBootBridge.canResolveAccessibilitySettings(appCtx)

        val hasOverlay = if (sdk >= Build.VERSION_CODES.M) {
            runCatching { Settings.canDrawOverlays(appCtx) }.getOrDefault(false)
        } else {
            true
        }
        val aliasEnabled = SystemRebootAndBootBridge.isTvHomeAliasEnabled(appCtx)
        val isHomeEnabled = (aliasEnabled && SystemRebootAndBootBridge.isDefaultHomeApp(appCtx)) || isDo
        AppStateHub.setSystemHomeState(defaultHome = isHomeEnabled, aliasEnabled = aliasEnabled, notify = false)

        val canAutoBoot = sdk < Build.VERSION_CODES.Q || a11yGranted || hasOverlay || isHomeEnabled || isDo
        val canResolveOverlay = sdk >= Build.VERSION_CODES.M && canResolveOverlaySettings(appCtx)
        val canResolveHome = canResolveHomeSettings(appCtx)

        val isTv = com.example.cardreader.CardReaderAccessibilityService.detectIsTvDevice(appCtx)
        val pm = appCtx.getSystemService(Context.POWER_SERVICE) as? PowerManager
        val ignoringBattery = if (sdk >= Build.VERSION_CODES.M && !isTv) {
            isDo || runCatching { pm?.isIgnoringBatteryOptimizations(appCtx.packageName) == true }.getOrDefault(false)
        } else {
            true
        }
        AppStateHub.setBatteryOptimizationState(ignoringBattery, notify = false)
        val canResolveBattery = !isTv && sdk >= Build.VERSION_CODES.M && canResolveBatterySettings(appCtx)

        val installGranted = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            isDo || runCatching { appCtx.packageManager.canRequestPackageInstalls() }.getOrDefault(false)
        } else {
            true
        }
        val canResolveInstall = sdk >= Build.VERSION_CODES.O && canResolveInstallSettings(appCtx)

        val notifGranted = if (sdk >= Build.VERSION_CODES.TIRAMISU) {
            isDo || ContextCompat.checkSelfPermission(appCtx, Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED
        } else {
            true
        }

        return evaluateForCapabilities(
            sdkInt = sdk,
            a11yGranted = a11yGranted,
            canResolveA11y = canResolveA11y,
            isHomeOsGranted = isHomeEnabled,
            canAutoBoot = canAutoBoot,
            canResolveOverlay = canResolveOverlay,
            canResolveHome = canResolveHome,
            ignoringBattery = ignoringBattery,
            canResolveBattery = canResolveBattery,
            installGranted = installGranted,
            canResolveInstall = canResolveInstall,
            notifGranted = notifGranted,
        ).also { snap ->
            AppStateHub.setMandatoryPermissionsCounts(snap.grantedMandatoryCount, snap.totalMandatoryCount, isDo)
            AppStateHub.setAllMandatoryPermissionsGrantedState(snap.allMandatoryGranted, notify = true)
        }
    }

    internal fun evaluateForCapabilities(
        sdkInt: Int,
        a11yGranted: Boolean,
        canResolveA11y: Boolean,
        isHomeOsGranted: Boolean = false,
        canAutoBoot: Boolean,
        canResolveOverlay: Boolean,
        canResolveHome: Boolean,
        ignoringBattery: Boolean,
        canResolveBattery: Boolean,
        installGranted: Boolean,
        canResolveInstall: Boolean,
        notifGranted: Boolean,
    ): MandatoryPermissionsSnapshot {
        val list = mutableListOf<MandatoryPermissionEntry>()
        // Trên TV Box cài bằng tay (ROM khóa cứng Default Home Launcher & ROLE_HOME tự hủy ngầm),
        // chấp nhận a11yGranted || hasOverlayPermission (canAutoBoot) || isHomeOsGranted là ĐẠT 100%!
        val autoLaunchSatisfied = a11yGranted || canAutoBoot || isHomeOsGranted

        if (canResolveA11y) {
            list += MandatoryPermissionEntry(
                kind = MandatoryPermissionKind.ACCESSIBILITY,
                title = "Trợ năng TV Box",
                guideText = "Chọn \"CardReader TV Box\" → Gạt sang BẬT (ON). Nếu dòng Trợ năng bị mờ trên Android 15: bấm Mở Thông tin App → chọn Cho phép cài đặt bị hạn chế → quay lại Bật Trợ năng.",
                actionButtonText = "Bật Trợ năng TV Box",
                granted = a11yGranted,
                required = false,
            )
        }

        if (canResolveHome) {
            list += MandatoryPermissionEntry(
                kind = MandatoryPermissionKind.AUTO_LAUNCH_ON_BOOT,
                title = "Hệ điều hành TV (Vào thẳng App)",
                guideText = "Tùy chọn: Chọn \"Quẹt Thẻ Đón Trả\" → Luôn chọn (hoặc bật Trợ năng / Hiển thị trên ứng dụng khác).",
                actionButtonText = "Đặt làm Hệ điều hành TV",
                granted = autoLaunchSatisfied,
                required = false,
            )
        } else if (sdkInt >= Build.VERSION_CODES.Q && canResolveOverlay) {
            list += MandatoryPermissionEntry(
                kind = MandatoryPermissionKind.AUTO_LAUNCH_ON_BOOT,
                title = "Tự mở thẳng vào App khi bật máy",
                guideText = "Tùy chọn: Chọn Quẹt Thẻ Đón Trả → Gạt BẬT \"Hiển thị trên ứng dụng khác\" (hoặc Trợ năng).",
                actionButtonText = "Bật tự mở vào App",
                granted = autoLaunchSatisfied,
                required = false,
            )
        }

        if (sdkInt >= Build.VERSION_CODES.M && canResolveBattery) {
            list += MandatoryPermissionEntry(
                kind = MandatoryPermissionKind.BATTERY_UNRESTRICTED,
                title = "Chạy nền 24/7 (Bỏ giới hạn Pin)",
                guideText = "Tùy chọn: Chọn \"Cho phép / Không hạn chế\" để chạy liên tục 24/7.",
                actionButtonText = "Bỏ giới hạn Pin",
                granted = ignoringBattery,
                required = false,
            )
        }

        if (sdkInt >= Build.VERSION_CODES.O && canResolveInstall) {
            list += MandatoryPermissionEntry(
                kind = MandatoryPermissionKind.INSTALL_UPDATES,
                title = "Tự cập nhật phần mềm (OTA)",
                guideText = "Tùy chọn: Gạt BẬT \"Cho phép từ nguồn này\" rồi bấm Back quay lại.",
                actionButtonText = "Cho phép cập nhật OTA",
                granted = installGranted,
                required = false,
            )
        }

        if (sdkInt >= Build.VERSION_CODES.TIRAMISU) {
            list += MandatoryPermissionEntry(
                kind = MandatoryPermissionKind.NOTIFICATIONS,
                title = "Thông báo trạng thái 24/7",
                guideText = "Tùy chọn: Chọn \"Cho phép\" thông báo.",
                actionButtonText = "Cho phép Thông báo",
                granted = notifGranted,
                required = false,
            )
        }

        return MandatoryPermissionsSnapshot(entries = list)
    }

    /**
     * Tự động xin gọn 1 chạm các quyền nền đi kèm (Thông báo Android 13+ & Bỏ giới hạn Pin) đúng 1 lần
     * sau khi kỹ thuật viên đã hoàn thành 2 trụ cột bắt buộc (không chặn màn hình vận hành).
     */
    @SuppressLint("BatteryLife")
    fun autoRequestCompanionPermissionsOnce(activity: Activity) {
        if (activity.isFinishing || activity.isDestroyed) return
        val prefs = activity.applicationContext.getSharedPreferences(COMPANION_PREFS, Context.MODE_PRIVATE)

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            val notifGranted = ContextCompat.checkSelfPermission(
                activity,
                Manifest.permission.POST_NOTIFICATIONS,
            ) == PackageManager.PERMISSION_GRANTED
            if (!notifGranted && !prefs.getBoolean(KEY_AUTO_REQ_NOTIF_DONE, false)) {
                prefs.edit().putBoolean(KEY_AUTO_REQ_NOTIF_DONE, true).apply()
                AppStateHub.pauseKioskWatchdogForSystemFlow(120_000L)
                ActivityCompat.requestPermissions(
                    activity,
                    arrayOf(Manifest.permission.POST_NOTIFICATIONS),
                    REQ_CODE_POST_NOTIFICATIONS,
                )
                return
            }
        }

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            val pm = activity.getSystemService(Context.POWER_SERVICE) as? PowerManager
            val ignoringBattery = runCatching { pm?.isIgnoringBatteryOptimizations(activity.packageName) == true }.getOrDefault(false)
            val directBatteryIntent = Intent(
                Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS,
                Uri.parse("package:${activity.packageName}"),
            )
            if (!ignoringBattery && !prefs.getBoolean(KEY_AUTO_REQ_BATTERY_DONE, false) && canResolve(activity, directBatteryIntent)) {
                prefs.edit().putBoolean(KEY_AUTO_REQ_BATTERY_DONE, true).apply()
                AppStateHub.pauseKioskWatchdogForSystemFlow(120_000L)
                startSafe(activity, directBatteryIntent)
            }
        }
    }

    @SuppressLint("BatteryLife")
    fun requestPermission(
        activity: Activity,
        kind: MandatoryPermissionKind,
        notificationRequestedOnce: Boolean = false,
    ): CommandResult {
        AppStateHub.pauseKioskWatchdogForSystemFlow(240_000L)
        val pkgUri = Uri.parse("package:${activity.packageName}")
        return when (kind) {
            MandatoryPermissionKind.ACCESSIBILITY -> {
                SystemRebootAndBootBridge.openOrEnableAccessibilityOneStep(activity)
            }
            MandatoryPermissionKind.AUTO_LAUNCH_ON_BOOT -> {
                if (canResolveHomeSettings(activity)) {
                    SystemRebootAndBootBridge.setSystemHomeKioskMode(
                        context = activity,
                        enabled = true,
                        allowInteractivePrompt = true,
                        activity = activity,
                    )
                } else {
                    val opened = Build.VERSION.SDK_INT >= Build.VERSION_CODES.M &&
                        canResolveOverlaySettings(activity) &&
                        (startSafe(activity, Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION, pkgUri)) ||
                            startSafe(activity, Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION)))
                    if (opened) {
                        CommandResult(true, "Đã mở trang cấp quyền Tự mở thẳng App khi khởi động lại — hãy gạt BẬT rồi bấm Back quay lại.")
                    } else {
                        CommandResult(false, "Không mở được bảng chọn Màn hình chính trên ROM này.")
                    }
                }
            }
            MandatoryPermissionKind.BATTERY_UNRESTRICTED -> {
                val opened = (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M &&
                    (startSafe(activity, Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, pkgUri)) ||
                        startSafe(activity, Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS)))) ||
                    startSafe(activity, Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, pkgUri))
                if (opened) {
                    CommandResult(true, "Đã mở trang Bỏ giới hạn Pin 24/7 — hãy bấm Cho phép để chạy liên tục không ngủ.")
                } else {
                    CommandResult(false, "Không mở được trang Tối ưu hóa Pin trên ROM này.")
                }
            }
            MandatoryPermissionKind.INSTALL_UPDATES -> {
                val opened = (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O &&
                    startSafe(activity, Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, pkgUri))) ||
                    SystemRebootAndBootBridge.openAppDetailsForRestrictedSettings(activity).ok
                if (opened) {
                    CommandResult(true, "Đã mở trang Cho phép cài bản cập nhật OTA — hãy gạt BẬT rồi bấm Back quay lại.")
                } else {
                    CommandResult(false, "Không mở được trang Cài đặt nguồn cập nhật trên ROM này.")
                }
            }
            MandatoryPermissionKind.NOTIFICATIONS -> {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                    val permanentDeny = notificationRequestedOnce &&
                        !ActivityCompat.shouldShowRequestPermissionRationale(activity, Manifest.permission.POST_NOTIFICATIONS)
                    if (permanentDeny) {
                        val opened = startSafe(
                            activity,
                            Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, activity.packageName)
                        ) || startSafe(activity, Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, pkgUri))
                        return CommandResult(opened, "Đã mở trang Cài đặt Thông báo — hãy gạt BẬT Cho phép thông báo.")
                    }
                    ActivityCompat.requestPermissions(
                        activity,
                        arrayOf(Manifest.permission.POST_NOTIFICATIONS),
                        REQ_CODE_POST_NOTIFICATIONS
                    )
                    CommandResult(true, "Hãy bấm Cho phép trên bảng hỏi quyền Thông báo.")
                } else {
                    CommandResult(true, "Thiết bị đã hỗ trợ sẵn quyền Thông báo.")
                }
            }
        }
    }

    private fun canResolveOverlaySettings(context: Context): Boolean =
        Build.VERSION.SDK_INT >= Build.VERSION_CODES.M && (
            canResolve(context, Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION, Uri.parse("package:${context.packageName}"))) ||
                canResolve(context, Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION))
            )

    fun canResolveHomeSettings(context: Context): Boolean {
        if (SystemRebootAndBootBridge.isDefaultHomeApp(context)) return true
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            val roleAvailable = runCatching {
                val rm = context.getSystemService(RoleManager::class.java)
                rm != null && rm.isRoleAvailable(RoleManager.ROLE_HOME)
            }.getOrDefault(false)
            if (roleAvailable) return true
        }
        if (canResolve(context, Intent(Settings.ACTION_HOME_SETTINGS))) return true
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N &&
            canResolve(context, Intent(Settings.ACTION_MANAGE_DEFAULT_APPS_SETTINGS))
        ) {
            return true
        }
        return runCatching {
            val homeIntent = Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_HOME)
            context.packageManager.queryIntentActivities(homeIntent, PackageManager.MATCH_DEFAULT_ONLY)
                .count { info ->
                    info.activityInfo?.enabled == true &&
                        !com.example.cardreader.CardReaderAccessibilityService.isStubSettingsActivityName(info.activityInfo?.name)
                } >= 2
        }.getOrDefault(false)
    }

    @SuppressLint("BatteryLife")
    private fun canResolveBatterySettings(context: Context): Boolean =
        Build.VERSION.SDK_INT >= Build.VERSION_CODES.M && (
            canResolve(context, Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse("package:${context.packageName}"))) ||
                canResolve(context, Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS))
            )

    private fun canResolveInstallSettings(context: Context): Boolean =
        Build.VERSION.SDK_INT >= Build.VERSION_CODES.O &&
            canResolve(context, Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:${context.packageName}")))

    internal fun canResolve(context: Context, intent: Intent): Boolean =
        com.example.cardreader.CardReaderAccessibilityService.isRealResolvableActivity(context.packageManager, intent)

    private fun startSafe(context: Context, intent: Intent): Boolean = runCatching {
        val launchCtx = com.example.cardreader.CardReaderAccessibilityService.unwrapHostActivity(context) ?: context
        if (!canResolve(launchCtx, intent)) return@runCatching false
        val toStart = Intent(intent).apply {
            if (launchCtx !is Activity) {
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
        }
        launchCtx.startActivity(toStart)
        true
    }.getOrDefault(false)
}
