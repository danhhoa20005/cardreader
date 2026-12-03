package com.example.cardreader

import android.app.Application
import com.example.cardreader.lan.AppConfigStore
import com.example.cardreader.lan.AppStateHub
import com.example.cardreader.lan.LanConstants

/**
 * Application khởi tạo sớm trạng thái định danh thiết bị, cấu hình và dịch vụ điều khiển mạng LAN (`diemdanh.local:8888`).
 */
class CardReaderApp : Application() {

    override fun onCreate() {
        super.onCreate()
        val config = AppConfigStore(this).load()
        AppStateHub.deviceId = config.deviceId
        AppStateHub.mdnsHostname = LanConstants.DEFAULT_MDNS_FQDN
        AppStateHub.uniqueMdnsHostname = config.uniqueFqdn
        AppStateHub.httpPort = LanConstants.DEFAULT_HTTP_PORT
        AppStateHub.log(
            "INFO",
            "Khởi động ứng dụng ${config.deviceName} [${config.uniqueFqdn}] (v${LanConstants.APP_VERSION_NAME})."
        )
        LanControlService.ensureStarted(this)
    }
}
