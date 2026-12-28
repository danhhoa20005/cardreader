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

        val appCtx = context.applicationContext
        val pendingResult = runCatching { goAsync() }.getOrNull()

        // Nếu bộ nhớ mã hóa người dùng chưa mở khóa (Direct Boot), hẹn AlarmManager đa sóng tự thử lại (vì Android 7+ không phát manifest broadcast USER_UNLOCKED!)
        if (!KioskReliabilityPolicy.isCredentialStorageUnlocked(appCtx)) {
            CardReaderApp.scheduleBootWakeupAlarms(appCtx, longArrayOf(3_000L, 8_000L, 18_000L))
            runCatching { pendingResult?.finish() }
            return
        }

        if (AppStateHub.getScreenType() == ScreenType.BACKGROUND && AppStateHub.backgroundEnteredAtElapsedMs <= 0L) {
            AppStateHub.backgroundEnteredAtElapsedMs = SystemClock.elapsedRealtime()
        }

        (appCtx as? CardReaderApp)?.completePostUnlockStartup(fromDynamicUnlock = false)

        if (action == Intent.ACTION_MY_PACKAGE_REPLACED) {
            CardReaderAccessibilityService.disarmSelfOtaAutoConfirm()
        }

        val isPrimaryBootOrReset = action != CardReaderApp.ACTION_SELF_HEAL_RESTART
        if (isPrimaryBootOrReset) {
            CardReaderApp.scheduleBootWakeupAlarms(appCtx, longArrayOf(2_500L, 7_500L, 16_000L, 28_000L))
        }

        // Nếu App đã ở tiền cảnh đúng màn hình mục tiêu trong đợt kiểm chứng AlarmManager sau đó -> kết thúc êm, không nháy màn hình
        if (!isPrimaryBootOrReset && AppStateHub.getScreenType() != ScreenType.BACKGROUND) {
            LanControlService.ensureStarted(appCtx)
            runCatching { pendingResult?.finish() }
            return
        }

        com.example.cardreader.lan.SystemRebootAndBootBridge.ensureHomeAliasEnabledForRoleIfAllowed(appCtx)
        com.example.cardreader.lan.SystemRebootAndBootBridge.trySilentEnableAccessibilityFast(appCtx)
        com.example.cardreader.lan.SystemRebootAndBootBridge.armPostResetForegroundGuard(90_000L)

        AppStateHub.log("INFO", "Sự kiện khởi động/reset ($action) -> khởi chạy dịch vụ Kiosk 24/7 và mở thẳng vào App.")
        LanControlService.ensureStarted(appCtx)

        // Vượt chặn BAL trên Android 10–15 bằng cả FullScreenIntent + Trợ năng + Chuỗi kiểm chứng đa sóng (0 gọi su làm nghẽn lúc boot!)
        com.example.cardreader.lan.SystemRebootAndBootBridge.fireBootFullScreenWakeupNotification(appCtx)
        com.example.cardreader.lan.SystemRebootAndBootBridge.launchTargetActivityNow(appCtx)
        if (isPrimaryBootOrReset) {
            com.example.cardreader.lan.SystemRebootAndBootBridge.runPostBootForegroundBurst(appCtx)
        }
        Thread({
            runCatching { Thread.sleep(450L) }
            runCatching { pendingResult?.finish() }
        }, "CR-BootReceiver-Finish").apply { isDaemon = true }.start()
    }
}
