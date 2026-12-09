package com.example.cardreader

import android.app.AlarmManager
import android.app.Application
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.os.SystemClock
import com.example.cardreader.lan.AppConfigStore
import com.example.cardreader.lan.AppStateHub
import com.example.cardreader.lan.LanConstants
import com.example.cardreader.lan.ScreenType
import kotlin.system.exitProcess

/**
 * Application khởi tạo sớm trạng thái định danh thiết bị, cấu hình và dịch vụ điều khiển mạng LAN (`dontra.local:8686`).
 * Gia cố chế độ "Cắm và Chạy Mãi Luôn" (Unattended Appliance 24/7/365):
 * - Tương thích Direct Boot trên Android TV Box (không bị crash trước khi mở khóa bộ nhớ người dùng).
 * - Tự hẹn lịch hồi sinh ứng dụng sau 2.5 giây nếu gặp sự cố tiến trình bất khả kháng sau nhiều tuần chạy liên tục.
 */
class CardReaderApp : Application() {

    override fun onCreate() {
        super.onCreate()
        installUnattendedCrashSelfRecovery()

        if (AppStateHub.getScreenType() == ScreenType.BACKGROUND && AppStateHub.backgroundEnteredAtElapsedMs <= 0L) {
            AppStateHub.backgroundEnteredAtElapsedMs = SystemClock.elapsedRealtime()
        }

        if (!KioskReliabilityPolicy.isCredentialStorageUnlocked(this)) {
            return
        }

        val config = AppConfigStore(this).load()
        AppStateHub.deviceId = config.deviceId
        AppStateHub.mdnsHostname = LanConstants.DEFAULT_MDNS_FQDN
        AppStateHub.uniqueMdnsHostname = config.uniqueFqdn
        AppStateHub.httpPort = LanConstants.DEFAULT_HTTP_PORT
        AppStateHub.log(
            "INFO",
            "Khởi động thiết bị ${config.deviceName} [${config.uniqueFqdn}] (v${LanConstants.APP_VERSION_NAME})."
        )
        LanControlService.ensureStarted(this)
    }

    private fun installUnattendedCrashSelfRecovery() {
        val defaultHandler = Thread.getDefaultUncaughtExceptionHandler()
        Thread.setDefaultUncaughtExceptionHandler { thread, throwable ->
            try {
                if (shouldScheduleCrashRestart()) {
                    scheduleSelfHealBroadcast(this, delayMs = 2_500L)
                }
            } catch (_: Throwable) {
            } finally {
                if (defaultHandler != null) {
                    defaultHandler.uncaughtException(thread, throwable)
                } else {
                    exitProcess(2)
                }
            }
        }
    }

    private fun shouldScheduleCrashRestart(): Boolean {
        if (!KioskReliabilityPolicy.isCredentialStorageUnlocked(this)) return false
        val prefs = getSharedPreferences("CardReaderCrashGuard", Context.MODE_PRIVATE)
        val now = System.currentTimeMillis()
        val lastCrash = prefs.getLong("last_crash_epoch_ms", 0L)
        val recentCount = if (now > 0L && lastCrash > 0L && (now - lastCrash) in 0..60_000L) {
            prefs.getInt("crash_count_window", 0) + 1
        } else {
            1
        }
        prefs.edit()
            .putLong("last_crash_epoch_ms", now)
            .putInt("crash_count_window", recentCount)
            .apply()
        return recentCount <= 3
    }

    companion object {
        const val ACTION_SELF_HEAL_RESTART = "com.example.cardreader.ACTION_SELF_HEAL_RESTART"

        fun scheduleSelfHealBroadcast(context: Context, delayMs: Long = 2_500L) {
            val appCtx = context.applicationContext
            val alarmManager = appCtx.getSystemService(Context.ALARM_SERVICE) as? AlarmManager ?: return
            val restartIntent = Intent(appCtx, BootReceiver::class.java).apply {
                action = ACTION_SELF_HEAL_RESTART
            }
            val pendingIntent = PendingIntent.getBroadcast(
                appCtx,
                8687,
                restartIntent,
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
            )
            alarmManager.set(
                AlarmManager.ELAPSED_REALTIME_WAKEUP,
                SystemClock.elapsedRealtime() + delayMs.coerceAtLeast(1_000L),
                pendingIntent
            )
        }
    }
}
