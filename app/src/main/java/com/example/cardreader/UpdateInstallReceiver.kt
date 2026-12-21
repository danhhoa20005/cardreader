package com.example.cardreader

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageInstaller
import android.os.Build
import com.example.cardreader.lan.AppStateHub
import com.example.cardreader.lan.UpdateStatus

/**
 * Nhận phản hồi từ `PackageInstaller` khi cài đặt bản cập nhật APK tải về từ GitHub.
 */
class UpdateInstallReceiver : BroadcastReceiver() {

    override fun onReceive(context: Context, intent: Intent) {
        val status = intent.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE)
        val statusMsg = intent.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE).orEmpty()

        when (status) {
            PackageInstaller.STATUS_PENDING_USER_ACTION -> {
                val confirmIntent = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                    intent.getParcelableExtra(Intent.EXTRA_INTENT, Intent::class.java)
                } else {
                    @Suppress("DEPRECATION")
                    intent.getParcelableExtra(Intent.EXTRA_INTENT)
                }
                if (confirmIntent != null) {
                    CardReaderAccessibilityService.armSelfOtaAutoConfirm(context, durationMs = 90_000L)
                    confirmIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                    try {
                        context.startActivity(confirmIntent)
                        val autoNote = if (CardReaderAccessibilityService.isEnabled(context)) {
                            "Trợ năng TV Box đang tự động bấm xác nhận cài đặt không chạm..."
                        } else {
                            "Hộp thoại xác nhận cập nhật đã hiển thị trên TV Box. Hãy chọn 'Cập nhật / Cài đặt'."
                        }
                        AppStateHub.updateGithubState {
                            it.copy(
                                status = UpdateStatus.INSTALLING,
                                message = autoNote
                            )
                        }
                        AppStateHub.log("INFO", autoNote)
                    } catch (e: Exception) {
                        val err = "Không thể mở hộp thoại xác nhận cài đặt: ${e.javaClass.simpleName}"
                        AppStateHub.updateGithubState { it.copy(status = UpdateStatus.ERROR, message = err) }
                        AppStateHub.log("ERROR", err)
                    }
                }
            }

            PackageInstaller.STATUS_SUCCESS -> {
                CardReaderAccessibilityService.disarmSelfOtaAutoConfirm()
                val msg = "Cập nhật phiên bản mới thành công!"
                AppStateHub.updateGithubState {
                    it.copy(status = UpdateStatus.UP_TO_DATE, updateAvailable = false, message = msg)
                }
                AppStateHub.log("SUCCESS", msg)
            }

            PackageInstaller.STATUS_FAILURE_ABORTED -> {
                CardReaderAccessibilityService.disarmSelfOtaAutoConfirm()
                val msg = "Người dùng đã hủy hộp thoại cài đặt bản cập nhật."
                AppStateHub.updateGithubState {
                    it.copy(status = UpdateStatus.READY_TO_INSTALL, message = msg)
                }
                AppStateHub.log("WARN", msg)
            }

            else -> {
                CardReaderAccessibilityService.disarmSelfOtaAutoConfirm()
                val msg = "Cài đặt gói APK thất bại (mã $status: $statusMsg)."
                AppStateHub.updateGithubState {
                    it.copy(status = UpdateStatus.ERROR, message = msg)
                }
                AppStateHub.log("ERROR", msg)
            }
        }
    }
}
