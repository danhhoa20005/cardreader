package com.example.cardreader

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import com.example.cardreader.lan.AppStateHub

/**
 * Tự động khởi chạy dịch vụ LAN (`diemdanh.local:8888`) và giao diện chính ngay khi bật nguồn TV Box hoặc cập nhật APK.
 */
class BootReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val action = intent.action ?: return
        if (action == Intent.ACTION_BOOT_COMPLETED ||
            action == "android.intent.action.LOCKED_BOOT_COMPLETED" ||
            action == Intent.ACTION_MY_PACKAGE_REPLACED ||
            action == "android.intent.action.QUICKBOOT_POWERON" ||
            action == "com.htc.intent.action.QUICKBOOT_POWERON" ||
            action == "com.intent.action.BOOT"
        ) {
            AppStateHub.log("INFO", "Nhận sự kiện hệ thống ($action) -> khởi chạy máy chủ LAN và màn hình chính.")
            LanControlService.ensureStarted(context)

            try {
                val launchIntent = Intent(context, MainActivity::class.java).apply {
                    addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP)
                }
                context.startActivity(launchIntent)
            } catch (e: Exception) {
                AppStateHub.log(
                    "WARN",
                    "Chưa thể mở trực tiếp Activity từ nền (${e.javaClass.simpleName}); cổng LAN diemdanh.local:8888 vẫn sẵn sàng."
                )
            }
        }
    }
}
