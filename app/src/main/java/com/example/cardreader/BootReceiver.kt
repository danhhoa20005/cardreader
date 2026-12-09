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

        val cfg = AppConfigStore(context).load()
        AppStateHub.log("INFO", "Sự kiện phần cứng ($action) -> khởi chạy dịch vụ Kiosk 24/7.")
        LanControlService.ensureStarted(context)

        // Khi thiết bị đã cấu hình sẵn tài khoản & quyền hiển thị trên TV Box, vào thẳng màn hình nhận thẻ Đón Trả (0 giây chờ!)
        val openKioskDirectly = cfg.hasCredentials && Settings.canDrawOverlays(context)
        val launchIntent = if (openKioskDirectly) {
            Intent(context, WebViewActivity::class.java).apply {
                putExtra("username", cfg.username)
                putExtra("password", cfg.password)
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP)
            }
        } else {
            Intent(context, MainActivity::class.java).apply {
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP)
            }
        }

        try {
            context.startActivity(launchIntent)
        } catch (e: Exception) {
            // Nếu Android TV Launcher chưa sẵn sàng ở giây đầu tiên sau khi bật nguồn,
            // Kiosk Watchdog trong LanControlService sẽ tự động đưa màn hình Đón Trả nổi lên sau vài giây.
            AppStateHub.log(
                "WARN",
                "Đang chờ hệ thống khởi tạo xong màn hình (${e.javaClass.simpleName}) — Kiosk Watchdog sẽ tự mở màn hình Đón Trả."
            )
        }
    }
}
