package com.example.cardreader

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class AdaptiveDeviceRediscoveryScheduleTest {

    @Test
    fun singleDisconnect_scalesFrom1MinTo30Min_andNeverStops() {
        var now = 2_000_000L
        val sched = AdaptiveDeviceRediscoverySchedule { now }

        val s0 = sched.ensureScheduledOnDisconnect(now)
        assertTrue(s0.active)
        assertEquals(1, s0.intervalMinutes)
        assertFalse(sched.isProbeDue(now + 59_000L))
        assertTrue(sched.isProbeDue(now + 60_000L))

        val expected = listOf(2, 3, 5, 10, 15, 20, 30, 30)
        for (minExpected in expected) {
            now += sched.snapshot(now).intervalMinutes * 60_000L
            assertTrue(sched.isProbeDue(now))
            val next = sched.onProbeCompleted(recoveredAll = false, nowMs = now)
            assertEquals(minExpected, next.intervalMinutes)
        }
    }

    @Test
    fun frequentDisconnectsIn30Min_adaptInitialDelayUpwards_andResetAfterStableUptime() {
        var now = 8_000_000L
        val sched = AdaptiveDeviceRediscoverySchedule { now }

        assertEquals(1, sched.ensureScheduledOnDisconnect(now).intervalMinutes)
        now += 20_000L
        sched.onAllConnectedTick(now)

        now += 20_000L
        assertEquals(2, sched.ensureScheduledOnDisconnect(now).intervalMinutes)
        now += 20_000L
        sched.onAllConnectedTick(now)

        now += 20_000L
        assertEquals(3, sched.ensureScheduledOnDisconnect(now).intervalMinutes)
        now += 20_000L
        sched.onAllConnectedTick(now)

        now += 20_000L
        assertEquals(5, sched.ensureScheduledOnDisconnect(now).intervalMinutes)
        now += 20_000L
        sched.onAllConnectedTick(now)

        now += 20_000L
        assertEquals(10, sched.ensureScheduledOnDisconnect(now).intervalMinutes)

        // Kết nối ổn định >= 10 phút -> xóa phạt tần suất, quay về 1 phút
        now += 5_000L
        sched.onProbeCompleted(recoveredAll = true, nowMs = now)
        now += 10 * 60_000L + 1_000L
        sched.onAllConnectedTick(now)

        now += 25_000L
        assertEquals(1, sched.ensureScheduledOnDisconnect(now).intervalMinutes)
    }
}
