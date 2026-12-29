package com.example.cardreader

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class CrashAndRtc1970ReliabilityTest {

    @Test
    fun monotonicCrashRestart_enforcesLimitInSameBootAndResetsOnNewBootId() {
        val c1 = KioskReliabilityPolicy.evaluateMonotonicCrashRestart(
            savedBootId = "boot-a",
            currentBootId = "boot-a",
            lastElapsedMs = 0L,
            nowElapsedMs = 5_000L,
            previousCountInWindow = 0,
        )
        assertTrue(c1.first)
        assertEquals(1, c1.second)

        val c2 = KioskReliabilityPolicy.evaluateMonotonicCrashRestart(
            savedBootId = "boot-a",
            currentBootId = "boot-a",
            lastElapsedMs = 5_000L,
            nowElapsedMs = 15_000L,
            previousCountInWindow = c1.second,
        )
        assertTrue(c2.first)
        assertEquals(2, c2.second)

        val c3 = KioskReliabilityPolicy.evaluateMonotonicCrashRestart(
            savedBootId = "boot-a",
            currentBootId = "boot-a",
            lastElapsedMs = 15_000L,
            nowElapsedMs = 25_000L,
            previousCountInWindow = c2.second,
        )
        assertTrue(c3.first)
        assertEquals(3, c3.second)

        val c4Blocked = KioskReliabilityPolicy.evaluateMonotonicCrashRestart(
            savedBootId = "boot-a",
            currentBootId = "boot-a",
            lastElapsedMs = 25_000L,
            nowElapsedMs = 35_000L,
            previousCountInWindow = c3.second,
        )
        assertFalse("Lần crash thứ 4 liên tiếp trong 60s phải dừng vòng lặp tự mở", c4Blocked.first)
        assertEquals(4, c4Blocked.second)

        // Rút điện bật lại (boot_id mới) -> tự reset về 1
        val afterReboot = KioskReliabilityPolicy.evaluateMonotonicCrashRestart(
            savedBootId = "boot-a",
            currentBootId = "boot-b",
            lastElapsedMs = 35_000L,
            nowElapsedMs = 6_000L,
            previousCountInWindow = c4Blocked.second,
        )
        assertTrue(afterReboot.first)
        assertEquals(1, afterReboot.second)
    }

    @Test
    fun cachedApkExpiration_neverDeletesFreshApkOn1970ClockOrImmediateNtpJump() {
        val maxAge = 6L * 3600_000L
        // 1. Đồng hồ TV Box đang ở năm 1970 (30 giây sau khi bật nguồn), file APK vừa tải ở giây thứ 20
        val on1970Fresh = KioskReliabilityPolicy.evaluateCachedApkExpiration(
            nowWallClockMs = 30_000L,
            fileLastModifiedMs = 20_000L,
            maxAgeMs = maxAge,
        )
        assertFalse("Tuyệt đối không xóa nhầm APK vừa tải khi đồng hồ Box ở 1970", on1970Fresh.first)
        assertFalse(on1970Fresh.second)

        // 2. Ngay khi có mạng, NTP nhảy đồng hồ lên năm 2026 còn mtime file vẫn ở 1970 -> chuẩn hóa mtime thay vì xóa
        val ntpJustSynced = KioskReliabilityPolicy.evaluateCachedApkExpiration(
            nowWallClockMs = 1_798_455_000_000L,
            fileLastModifiedMs = 20_000L,
            maxAgeMs = maxAge,
        )
        assertFalse("Không xóa file vừa tải trước NTP mà phải nâng mốc mtime", ntpJustSynced.first)
        assertTrue("Phải touch lại lastModified lên giờ chuẩn NTP", ntpJustSynced.second)

        // 3. Sau hơn 6 tiếng ở giờ chuẩn NTP -> xóa dọn bộ nhớ bình thường
        val trulyExpired = KioskReliabilityPolicy.evaluateCachedApkExpiration(
            nowWallClockMs = 1_798_455_000_000L + maxAge + 5_000L,
            fileLastModifiedMs = 1_798_455_000_000L,
            maxAgeMs = maxAge,
        )
        assertTrue(trulyExpired.first)
    }

    @Test
    fun rebootTwoPillarsGuardOnTvBox_requiresOnlyAccessibilityAndHomeWithoutBatteryOptimization() {
        val missingAll = com.example.cardreader.lan.SystemRebootAndBootBridge.evaluateThreePillarsForRebootState(
            a11yEnabled = false,
            isHomeLauncher = false,
            batteryOptimizationIgnored = false,
            isDeviceOwner = false,
        )
        assertFalse(missingAll.ready)
        assertEquals(2, missingAll.missingLabels.size)
        assertTrue(missingAll.denialMessage.contains("Bật Trợ năng TV Box"))
        assertTrue(missingAll.denialMessage.contains("Cài làm Màn hình chính"))
        assertFalse("TV Box HL2.0 Z3 không có quyền Tối ưu Pin nên không được chặn vì Pin", missingAll.denialMessage.contains("Pin"))

        val tvBoxReadyWithoutBatteryFlag = com.example.cardreader.lan.SystemRebootAndBootBridge.evaluateThreePillarsForRebootState(
            a11yEnabled = true,
            isHomeLauncher = true,
            batteryOptimizationIgnored = false,
            isDeviceOwner = false,
        )
        assertTrue("TV Box đã bật Trợ năng + Màn hình chính (như ID 005/006 HL2.0 Z3) phải mở khóa Reset ngay", tvBoxReadyWithoutBatteryFlag.ready)
        assertTrue(tvBoxReadyWithoutBatteryFlag.missingLabels.isEmpty())

        val missingHomeOnly = com.example.cardreader.lan.SystemRebootAndBootBridge.evaluateThreePillarsForRebootState(
            a11yEnabled = true,
            isHomeLauncher = false,
            batteryOptimizationIgnored = false,
            isDeviceOwner = false,
        )
        assertFalse(missingHomeOnly.ready)
        assertEquals(listOf("Cài làm Màn hình chính"), missingHomeOnly.missingLabels)

        val deviceOwnerBypass = com.example.cardreader.lan.SystemRebootAndBootBridge.evaluateThreePillarsForRebootState(
            a11yEnabled = false,
            isHomeLauncher = false,
            batteryOptimizationIgnored = false,
            isDeviceOwner = true,
        )
        assertTrue(deviceOwnerBypass.ready)
    }

    @Test
    fun accessibilityAndGpuScreenshotEngine_declaresCanTakeScreenshotAndEnforcesMonotonicRateLimitAndScaling() {
        val xmlCandidates = listOf(
            java.io.File("src/main/res/xml/cardreader_accessibility_service.xml"),
            java.io.File("app/src/main/res/xml/cardreader_accessibility_service.xml"),
        )
        val a11yXmlFile = xmlCandidates.firstOrNull { it.isFile }
        assertTrue("Phải tìm thấy cardreader_accessibility_service.xml", a11yXmlFile != null)
        val xmlText = a11yXmlFile!!.readText(Charsets.UTF_8)
        assertTrue(
            "cardreader_accessibility_service.xml bắt buộc khai báo android:canTakeScreenshot=\"true\" cho Android 11–15",
            xmlText.contains("android:canTakeScreenshot=\"true\""),
        )

        // Kiểm tra bộ giới hạn nhịp chụp ảnh theo elapsedRealtime (không bị lỗi khi đồng hồ RTC 1970 / NTP nhảy)
        assertFalse(
            CardReaderAccessibilityService.shouldReuseCachedA11yScreenshot(
                lastCapturedElapsedMs = 0L,
                nowElapsedMs = 500L,
                windowMs = CardReaderAccessibilityService.MIN_A11Y_SCREENSHOT_INTERVAL_MS,
            ),
        )
        assertTrue(
            "Gọi chụp liên tiếp trong < 950ms phải dùng lại khung hình cache để tránh ERROR_TAKE_SCREENSHOT_INTERVAL_TIME_SHORT",
            CardReaderAccessibilityService.shouldReuseCachedA11yScreenshot(
                lastCapturedElapsedMs = 10_000L,
                nowElapsedMs = 10_600L,
                windowMs = CardReaderAccessibilityService.MIN_A11Y_SCREENSHOT_INTERVAL_MS,
            ),
        )
        assertFalse(
            "Sau >= 950ms phải cho phép chụp khung hình HDMI mới",
            CardReaderAccessibilityService.shouldReuseCachedA11yScreenshot(
                lastCapturedElapsedMs = 10_000L,
                nowElapsedMs = 10_960L,
                windowMs = CardReaderAccessibilityService.MIN_A11Y_SCREENSHOT_INTERVAL_MS,
            ),
        )

        // Kiểm tra tính toán tỷ lệ thu phóng 16:9 chuẩn cho màn hình TV 1080p & 4K
        assertEquals(
            854 to 480,
            com.example.cardreader.lan.AppStateHub.computeScaledScreenshotDimensions(1920, 1080, 854),
        )
        assertEquals(
            960 to 540,
            com.example.cardreader.lan.AppStateHub.computeScaledScreenshotDimensions(3840, 2160, 960),
        )
        assertEquals(
            800 to 480,
            com.example.cardreader.lan.AppStateHub.computeScaledScreenshotDimensions(800, 480, 960),
        )

        // Kiểm tra nhận diện buffer GPU đen tuyền / trong suốt chưa gắn Surface
        assertTrue(com.example.cardreader.lan.AppStateHub.isUniformBlankSamples(IntArray(12) { 0x00000000 }))
        assertTrue(com.example.cardreader.lan.AppStateHub.isUniformBlankSamples(IntArray(12) { 0xFF000000.toInt() }))
        assertFalse(com.example.cardreader.lan.AppStateHub.isUniformBlankSamples(IntArray(12) { 0xFFF8FAFC.toInt() }))
        assertFalse(
            com.example.cardreader.lan.AppStateHub.isUniformBlankSamples(
                intArrayOf(0xFF000000.toInt(), 0xFF2563EB.toInt(), 0xFFFFFFFF.toInt()),
            ),
        )
    }

    @Test
    fun offlineFetchAndXhrGuard_catchesSlowServerTimeoutAnd5xx_andRetains7DaysLocally() {
        val guardJs = WebAutomationScripts.buildOfflineFetchGuardScript()
        assertTrue("Phải có ngưỡng cắt nhanh 6500ms khi Server mất mạng/treo", guardJs.contains("SLOW_SERVER_TIMEOUT_MS = 6500"))
        assertTrue("Phải bắt mọi mã lỗi Server >= 500, 408, 429", guardJs.contains("code >= 500") && guardJs.contains("code === 408"))
        assertTrue("Phải bọc cả XMLHttpRequest lẫn window.fetch", guardJs.contains("XMLHttpRequest") && guardJs.contains("onOnlineScanNetworkFailed"))

        val syncJs = WebAutomationScripts.buildSyncSingleOfflineCardScript(12L, "CARD8899", "https://dontrahs.com")
        assertTrue("Phải giữ lại thẻ khi Server trả 408/429/5xx lúc đẩy bù", syncJs.contains("resp.status === 408 || resp.status === 429"))
        assertTrue("Phải có AbortController chống treo socket khi đẩy bù", syncJs.contains("AbortController"))

        assertEquals(5_000, KioskReliabilityPolicy.OFFLINE_MAX_CAPACITY)
        assertEquals(7L * 24L * 3600_000L, KioskReliabilityPolicy.OFFLINE_CARD_RETENTION_MS)

        var persistedJson = "[]"
        val baseNow = 1_798_500_000_000L
        val q1 = OfflineCardQueue(storageReader = { persistedJson }, storageWriter = { persistedJson = it })
        q1.enqueue(PendingOfflineCard("12345678", 1, "USB #1", 10, baseNow), nowEpochMs = baseNow)
        // Sau 3 ngày mất mạng xuyên cuối tuần (> 24h cũ), khởi tạo lại từ Flash vẫn giữ nguyên 100% thẻ!
        val threeDaysLater = baseNow + 3L * 24L * 3600_000L
        val q2 = OfflineCardQueue(storageReader = { persistedJson }, storageWriter = { persistedJson = it })
        val peeked = q2.peekFirstValidCard(threeDaysLater)
        assertTrue("Thẻ lưu Offline sau 3 ngày mất mạng vẫn phải còn nguyên trên Flash", peeked != null && peeked.cardId == "12345678")
        assertEquals(0, q2.ackCardSynced(peeked!!.queueId, peeked.cardId))
    }
}
