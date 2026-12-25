package com.example.cardreader.lan

import android.Manifest
import android.annotation.SuppressLint
import android.app.Activity
import android.app.admin.DevicePolicyManager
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

    val totalMandatoryCount: Int
        get() = mandatoryEntries.size

    val grantedMandatoryCount: Int
        get() = mandatoryEntries.count { it.granted }

    val nextPending: MandatoryPermissionEntry?
        get() = mandatoryEntries.firstOrNull { !it.granted }

    val allMandatoryGranted: Boolean
        get() = mandatoryEntries.all { it.granted }

    val isAccessibilityGranted: Boolean
        get() = mandatoryEntries.firstOrNull { it.kind == MandatoryPermissionKind.ACCESSIBILITY }?.granted != false

    fun buildChecklistText(): String = mandatoryEntries.mapIndexed { index, item ->
        val tag = if (item.granted) "[ĐÃ BẬT]" else if (item.kind == MandatoryPermissionKind.ACCESSIBILITY) "[CHƯA BẬT - BÁO ĐỎ BẮT BUỘC]" else "[CHƯA BẬT - BẮT BUỘC]"
        "${index + 1}. $tag ${item.title}"
    }.joinToString("\n")
}

/**
 * Cổng kiểm tra & bắt buộc cấp đủ **Toàn quyền + Trợ năng TV Box 24/7** trước khi vận hành:
 * - Không cho phép bỏ qua hay bấm Back thoát cổng khi còn bất kỳ quyền bắt buộc nào chưa bật.
 * - Tự động kiểm tra `resolveActivity` để không bao giờ khóa máy trên các bản ROM TV Box đã lược bỏ màn hình Cài đặt tương ứng.
 */
object StartupMandatoryPermissions {

    const val REQ_CODE_POST_NOTIFICATIONS = 4109

    fun evaluate(context: Context): MandatoryPermissionsSnapshot {
        val appCtx = context.applicationContext
        val sdk = Build.VERSION.SDK_INT
        val dpm = appCtx.getSystemService(Context.DEVICE_POLICY_SERVICE) as? DevicePolicyManager
        val isDo = runCatching { dpm?.isDeviceOwnerApp(appCtx.packageName) == true }.getOrDefault(false)

        val a11yGranted = SystemRebootAndBootBridge.trySilentEnableAccessibilityFast(appCtx)
        val canResolveA11y = SystemRebootAndBootBridge.canResolveAccessibilitySettings(appCtx)

        val hasOverlay = if (sdk >= Build.VERSION_CODES.M) {
            runCatching { Settings.canDrawOverlays(appCtx) }.getOrDefault(false)
        } else {
            true
        }
        val isHomeEnabled = SystemRebootAndBootBridge.isTvHomeAliasEnabled(appCtx) && isDefaultHomeApp(appCtx)
        val canAutoBoot = sdk < Build.VERSION_CODES.Q || hasOverlay || isHomeEnabled || isDo
        val canResolveOverlay = sdk >= Build.VERSION_CODES.M && canResolveOverlaySettings(appCtx)
        val canResolveHome = canResolveHomeSettings(appCtx)

        val pm = appCtx.getSystemService(Context.POWER_SERVICE) as? PowerManager
        val ignoringBattery = if (sdk >= Build.VERSION_CODES.M) {
            isDo || runCatching { pm?.isIgnoringBatteryOptimizations(appCtx.packageName) == true }.getOrDefault(false)
        } else {
            true
        }
        val canResolveBattery = sdk >= Build.VERSION_CODES.M && canResolveBatterySettings(appCtx)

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

        if (canResolveA11y) {
            list += MandatoryPermissionEntry(
                kind = MandatoryPermissionKind.ACCESSIBILITY,
                title = "Trợ năng TV Box (Điều khiển, Nguồn & Tự cập nhật)",
                guideText = "Bấm nút ĐỎ bên dưới → Chọn mục \"CardReader TV Box (Điều khiển & Tự cập nhật)\" → Gạt sang BẬT (ON) → Bấm OK. (Nếu ROM ẩn trang nhanh: Mở Cài đặt TV › Tùy chọn thiết bị › Hỗ trợ tiếp cận / Trợ năng › Dịch vụ đã tải xuống › BẬT App).",
                actionButtonText = "Bật Trợ năng TV Box (1 bước)",
                granted = a11yGranted,
                required = true,
            )
        }

        if (sdkInt >= Build.VERSION_CODES.Q && (canResolveOverlay || canResolveHome)) {
            list += MandatoryPermissionEntry(
                kind = MandatoryPermissionKind.AUTO_LAUNCH_ON_BOOT,
                title = "Tự mở thẳng vào App khi bật nguồn / khởi động lại",
                guideText = if (canResolveOverlay) {
                    "Bấm nút xanh bên dưới → Chọn ứng dụng Quẹt Thẻ Đón Trả → Gạt BẬT \"Hiển thị trên ứng dụng khác\" rồi bấm Back quay lại."
                } else {
                    "Bấm nút xanh bên dưới → Chọn Quẹt Thẻ Đón Trả làm Màn hình chính TV Box để bật nguồn là vào thẳng App."
                },
                actionButtonText = if (canResolveOverlay) "Cấp quyền tự mở thẳng App" else "Đặt làm Màn hình chính TV",
                granted = canAutoBoot,
                required = true,
            )
        }

        if (sdkInt >= Build.VERSION_CODES.M && canResolveBattery) {
            list += MandatoryPermissionEntry(
                kind = MandatoryPermissionKind.BATTERY_UNRESTRICTED,
                title = "Chạy nền 24/7 không tắt ngầm (Bỏ giới hạn Pin)",
                guideText = "Bấm nút xanh bên dưới → Chọn \"Cho phép / Không hạn chế\" để hệ thống không tắt ngầm ứng dụng khi trực 24/7.",
                actionButtonText = "Bỏ giới hạn Pin 24/7",
                granted = ignoringBattery,
                required = true,
            )
        }

        if (sdkInt >= Build.VERSION_CODES.O && canResolveInstall) {
            list += MandatoryPermissionEntry(
                kind = MandatoryPermissionKind.INSTALL_UPDATES,
                title = "Tự động cập nhật phần mềm mới (OTA)",
                guideText = "Bấm nút xanh bên dưới → Gạt BẬT \"Cho phép từ nguồn này\" rồi bấm Back quay lại.",
                actionButtonText = "Cho phép tự cập nhật OTA",
                granted = installGranted,
                required = true,
            )
        }

        if (sdkInt >= Build.VERSION_CODES.TIRAMISU) {
            list += MandatoryPermissionEntry(
                kind = MandatoryPermissionKind.NOTIFICATIONS,
                title = "Thông báo dịch vụ trực 24/7",
                guideText = "Bấm nút xanh bên dưới → Chọn \"Cho phép\" thông báo để duy trì dịch vụ trạm trực 24/7.",
                actionButtonText = "Cho phép Thông báo 24/7",
                granted = notifGranted,
                required = true,
            )
        }

        return MandatoryPermissionsSnapshot(entries = list)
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
                val opened = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M && canResolveOverlaySettings(activity)) {
                    startSafe(activity, Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION, pkgUri)) ||
                        startSafe(activity, Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION))
                } else {
                    SystemRebootAndBootBridge.setSystemHomeKioskMode(activity, enabled = true, allowInteractivePrompt = true).ok
                }
                if (opened) {
                    CommandResult(true, "Đã mở trang cấp quyền Tự mở thẳng App khi khởi động lại — hãy gạt BẬT rồi bấm Back quay lại.")
                } else {
                    CommandResult(false, "Không mở được trang quyền Hiển thị trên ứng dụng khác trên ROM này.")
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
                    startSafe(activity, Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, pkgUri))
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

    private fun isDefaultHomeApp(context: Context): Boolean = runCatching {
        val homeIntent = Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_HOME)
        val resolved = context.packageManager.resolveActivity(homeIntent, PackageManager.MATCH_DEFAULT_ONLY)
        resolved?.activityInfo?.packageName == context.packageName
    }.getOrDefault(false)

    private fun canResolveOverlaySettings(context: Context): Boolean =
        Build.VERSION.SDK_INT >= Build.VERSION_CODES.M && (
            canResolve(context, Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION, Uri.parse("package:${context.packageName}"))) ||
                canResolve(context, Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION))
            )

    private fun canResolveHomeSettings(context: Context): Boolean =
        canResolve(context, Intent(Settings.ACTION_HOME_SETTINGS))

    @SuppressLint("BatteryLife")
    private fun canResolveBatterySettings(context: Context): Boolean =
        Build.VERSION.SDK_INT >= Build.VERSION_CODES.M && (
            canResolve(context, Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse("package:${context.packageName}"))) ||
                canResolve(context, Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS))
            )

    private fun canResolveInstallSettings(context: Context): Boolean =
        Build.VERSION.SDK_INT >= Build.VERSION_CODES.O &&
            canResolve(context, Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:${context.packageName}")))

    private fun canResolve(context: Context, intent: Intent): Boolean = runCatching {
        intent.resolveActivity(context.packageManager) != null
    }.getOrDefault(false)

    private fun startSafe(context: Context, intent: Intent): Boolean = runCatching {
        if (context !is Activity) {
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }
        context.startActivity(intent)
        true
    }.getOrDefault(false)
}
