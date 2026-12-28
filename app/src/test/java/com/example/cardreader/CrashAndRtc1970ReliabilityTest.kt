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
    fun rebootThreePillarsGuard_blocksRebootUntilAccessibilityHomeAndBatteryAreAllEnabled() {
        val missingAll = com.example.cardreader.lan.SystemRebootAndBootBridge.evaluateThreePillarsForRebootState(
            a11yEnabled = false,
            isHomeLauncher = false,
            batteryOptimizationIgnored = false,
            isDeviceOwner = false,
        )
        assertFalse(missingAll.ready)
        assertEquals(3, missingAll.missingLabels.size)
        assertTrue(missingAll.denialMessage.contains("Bật Trợ năng TV Box"))
        assertTrue(missingAll.denialMessage.contains("Cài làm Màn hình chính"))
        assertTrue(missingAll.denialMessage.contains("Tắt tối ưu hóa Pin"))

        val missingBatteryOnly = com.example.cardreader.lan.SystemRebootAndBootBridge.evaluateThreePillarsForRebootState(
            a11yEnabled = true,
            isHomeLauncher = true,
            batteryOptimizationIgnored = false,
            isDeviceOwner = false,
        )
        assertFalse(missingBatteryOnly.ready)
        assertEquals(listOf("Tắt tối ưu hóa Pin"), missingBatteryOnly.missingLabels)

        val missingHomeOnly = com.example.cardreader.lan.SystemRebootAndBootBridge.evaluateThreePillarsForRebootState(
            a11yEnabled = true,
            isHomeLauncher = false,
            batteryOptimizationIgnored = true,
            isDeviceOwner = false,
        )
        assertFalse(missingHomeOnly.ready)
        assertEquals(listOf("Cài làm Màn hình chính"), missingHomeOnly.missingLabels)

        val allThreeReady = com.example.cardreader.lan.SystemRebootAndBootBridge.evaluateThreePillarsForRebootState(
            a11yEnabled = true,
            isHomeLauncher = true,
            batteryOptimizationIgnored = true,
            isDeviceOwner = false,
        )
        assertTrue(allThreeReady.ready)
        assertTrue(allThreeReady.missingLabels.isEmpty())
        assertEquals("", allThreeReady.denialMessage)

        val deviceOwnerBypass = com.example.cardreader.lan.SystemRebootAndBootBridge.evaluateThreePillarsForRebootState(
            a11yEnabled = false,
            isHomeLauncher = false,
            batteryOptimizationIgnored = false,
            isDeviceOwner = true,
        )
        assertTrue(deviceOwnerBypass.ready)
    }
}
