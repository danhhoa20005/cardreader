package com.example.cardreader

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.os.SystemClock
import android.provider.Settings
import com.example.cardreader.lan.AppConfigStore
import com.example.cardreader.lan.AppStateHub
import com.example.cardreader.lan.ScreenType

/**
 * Tự động khởi chạy dịch vụ phần cứng LAN (`dontra.local:8686`) và mở thẳng màn hình Đón Trả
 * ngay khi cấp điện cho Android TV Box, sau khi sập nguồn có điện lại, cập nhật OTA hoặc tự hồi sinh tiến trình.
 */
class BootReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val action = intent.action ?: return
        val isSupportedAction = action == Intent.ACTION_BOOT_COMPLETED ||
            action == "android.intent.action.LOCKED_BOOT_COMPLETED" ||
            action == Intent.ACTION_USER_UNLOCKED ||
            action == Intent.ACTION_MY_PACKAGE_REPLACED ||
            action == Intent.ACTION_REBOOT ||
            action == "android.intent.action.QUICKBOOT_POWERON" ||
            action == "com.htc.intent.action.QUICKBOOT_POWERON" ||
            action == "com.intent.action.BOOT" ||
            action == CardReaderApp.ACTION_SELF_HEAL_RESTART

        if (!isSupportedAction) return

        // Nếu bộ nhớ mã hóa người dùng chưa mở khóa (Direct Boot), chờ sự kiện USER_UNLOCKED / BOOT_COMPLETED kế tiếp
        if (!KioskReliabilityPolicy.isCredentialStorageUnlocked(context)) {
            return
        }

        if (AppStateHub.getScreenType() == ScreenType.BACKGROUND && AppStateHub.backgroundEnteredAtElapsedMs <= 0L) {
            AppStateHub.backgroundEnteredAtElapsedMs = SystemClock.elapsedRealtime()
        }

        if (action == Intent.ACTION_MY_PACKAGE_REPLACED) {
            CardReaderAccessibilityService.disarmSelfOtaAutoConfirm()
        }
        com.example.cardreader.lan.SystemRebootAndBootBridge.ensureHomeAliasEnabledForRoleIfAllowed(context)
        com.example.cardreader.lan.SystemRebootAndBootBridge.trySilentEnableAccessibilityFast(context)
        com.example.cardreader.lan.SystemRebootAndBootBridge.armPostResetForegroundGuard(90_000L)

        AppStateHub.log("INFO", "Sự kiện phần cứng ($action) -> khởi chạy dịch vụ Kiosk 24/7 và mở thẳng vào App.")
        LanControlService.ensureStarted(context)
        LanControlService.getUpdater(context).autoProvisionZeroTouchPermissions()

        // Mở thẳng vào màn hình ứng dụng qua cầu nối ưu tiên Trợ năng (vượt chặn BAL trên Android 10–15) + chuỗi kiểm chứng đa sóng
        com.example.cardreader.lan.SystemRebootAndBootBridge.launchTargetActivityNow(context)
        com.example.cardreader.lan.SystemRebootAndBootBridge.runPostBootForegroundBurst(context)
    }
}
