package com.example.cardreader

import android.app.AlarmManager
import android.app.Application
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.os.Build
import android.os.SystemClock
import com.example.cardreader.lan.AppConfigStore
import com.example.cardreader.lan.AppStateHub
import com.example.cardreader.lan.LanConstants
import com.example.cardreader.lan.ScreenType
import java.util.concurrent.atomic.AtomicBoolean

/**
 * Application khởi tạo sớm trạng thái định danh thiết bị, cấu hình và dịch vụ điều khiển mạng LAN (`dontra.local:8686`).
 * Gia cố chế độ "Cắm và Chạy Mãi Luôn" (Unattended Appliance 24/7/365):
 * - Tương thích Direct Boot trên Android TV Box + tự bắt sự kiện động `ACTION_USER_UNLOCKED` (vì Android 7+ không phát manifest broadcast này).
 * - Đa sóng `AlarmManager` bền vững đảm bảo 100% tự bật lại App sau khi Reset / Mất điện có lại, kể cả khi Launcher gốc của TV Box khởi động chậm đè lên.
 */
class CardReaderApp : Application() {

    private val postUnlockDone = AtomicBoolean(false)

    override fun onCreate() {
        super.onCreate()
        installUnattendedCrashSelfRecovery()

        if (AppStateHub.getScreenType() == ScreenType.BACKGROUND && AppStateHub.backgroundEnteredAtElapsedMs <= 0L) {
            AppStateHub.backgroundEnteredAtElapsedMs = SystemClock.elapsedRealtime()
        }

        if (!KioskReliabilityPolicy.isCredentialStorageUnlocked(this)) {
            registerDynamicUserUnlockedReceiver()
            scheduleBootWakeupAlarms(this, longArrayOf(3_000L, 8_000L, 18_000L))
            return
        }

        completePostUnlockStartup(fromDynamicUnlock = false)
    }

    private fun registerDynamicUserUnlockedReceiver() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.N) return
        runCatching {
            val receiver = object : BroadcastReceiver() {
                override fun onReceive(ctx: Context?, intent: Intent?) {
                    if (intent?.action == Intent.ACTION_USER_UNLOCKED &&
                        KioskReliabilityPolicy.isCredentialStorageUnlocked(this@CardReaderApp)
                    ) {
                        runCatching { unregisterReceiver(this) }
                        completePostUnlockStartup(fromDynamicUnlock = true)
                    }
                }
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                registerReceiver(receiver, IntentFilter(Intent.ACTION_USER_UNLOCKED), Context.RECEIVER_NOT_EXPORTED)
            } else {
                registerReceiver(receiver, IntentFilter(Intent.ACTION_USER_UNLOCKED))
            }
        }
    }

    internal fun completePostUnlockStartup(fromDynamicUnlock: Boolean) {
        if (!KioskReliabilityPolicy.isCredentialStorageUnlocked(this)) return
        if (!postUnlockDone.compareAndSet(false, true)) {
            LanControlService.ensureStarted(this)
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
        if (fromDynamicUnlock || SystemClock.elapsedRealtime() < 240_000L) {
            com.example.cardreader.lan.SystemRebootAndBootBridge.armPostResetForegroundGuard(90_000L)
            com.example.cardreader.lan.SystemRebootAndBootBridge.fireBootFullScreenWakeupNotification(this)
            com.example.cardreader.lan.SystemRebootAndBootBridge.launchTargetActivityNow(this)
            com.example.cardreader.lan.SystemRebootAndBootBridge.runPostBootForegroundBurst(this)
        }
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
                defaultHandler?.uncaughtException(thread, throwable)
            }
        }
    }

    private fun protectedCrashPrefsContext(): Context {
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
            runCatching { createDeviceProtectedStorageContext() }.getOrNull() ?: this
        } else {
            this
        }
    }

    private fun shouldScheduleCrashRestart(): Boolean = runCatching {
        val prefs = protectedCrashPrefsContext().getSharedPreferences("CardReaderCrashGuard", Context.MODE_PRIVATE)
        val nowElapsed = SystemClock.elapsedRealtime().coerceAtLeast(1L)
        val currentBootId = com.example.cardreader.lan.SystemRebootAndBootBridge.readKernelBootId()
        val savedBootId = prefs.getString("last_boot_id", "").orEmpty()
        val lastElapsed = prefs.getLong("last_crash_elapsed_ms", 0L)
        val prevCount = prefs.getInt("crash_count_window", 0)
        val (allowRestart, nextCount) = KioskReliabilityPolicy.evaluateMonotonicCrashRestart(
            savedBootId = savedBootId,
            currentBootId = currentBootId,
            lastElapsedMs = lastElapsed,
            nowElapsedMs = nowElapsed,
            previousCountInWindow = prevCount,
            windowMs = 60_000L,
            maxRestartsInWindow = 3,
        )
        // Bắt buộc dùng .commit() đồng bộ trên DeviceProtectedStorage để kịp lưu xuống flash trước khi tiến trình dừng
        prefs.edit()
            .putString("last_boot_id", currentBootId)
            .putLong("last_crash_elapsed_ms", nowElapsed)
            .putLong("last_crash_epoch_ms", System.currentTimeMillis())
            .putInt("crash_count_window", nextCount)
            .commit()
        allowRestart
    }.getOrDefault(false)

    companion object {
        const val ACTION_SELF_HEAL_RESTART = "com.example.cardreader.ACTION_SELF_HEAL_RESTART"

        fun scheduleSelfHealBroadcast(context: Context, delayMs: Long = 2_500L) {
            scheduleBootWakeupAlarms(context, longArrayOf(delayMs))
        }

        fun scheduleBootWakeupAlarms(
            context: Context,
            delaysMs: LongArray = longArrayOf(2_500L, 7_500L, 16_000L, 28_000L)
        ) {
            val appCtx = context.applicationContext
            val alarmManager = appCtx.getSystemService(Context.ALARM_SERVICE) as? AlarmManager ?: return
            val baseElapsed = SystemClock.elapsedRealtime()
            delaysMs.forEachIndexed { idx, rawDelay ->
                runCatching {
                    val restartIntent = Intent(appCtx, BootReceiver::class.java).apply {
                        setPackage(appCtx.packageName)
                        action = ACTION_SELF_HEAL_RESTART
                        putExtra("wave_index", idx)
                    }
                    val pendingIntent = PendingIntent.getBroadcast(
                        appCtx,
                        8687 + idx,
                        restartIntent,
                        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
                    )
                    val triggerAt = baseElapsed + rawDelay.coerceAtLeast(800L)
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                        alarmManager.setAndAllowWhileIdle(AlarmManager.ELAPSED_REALTIME_WAKEUP, triggerAt, pendingIntent)
                    } else {
                        alarmManager.set(AlarmManager.ELAPSED_REALTIME_WAKEUP, triggerAt, pendingIntent)
                    }
                }
            }
        }
    }
}
