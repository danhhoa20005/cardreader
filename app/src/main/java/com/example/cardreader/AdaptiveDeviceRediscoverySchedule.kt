package com.example.cardreader

import kotlin.math.ceil

/**
 * Ảnh chụp trạng thái bộ tự động dò lại thiết bị ngoại vi khi mất kết nối.
 */
data class AutoRediscoverSnapshot(
    val active: Boolean = false,
    val intervalMinutes: Int = 1,
    val nextProbeInSeconds: Long = 0L,
    val consecutiveAttempts: Int = 0,
    val disconnectFrequency30m: Int = 0,
    val summaryText: String = ""
)

/**
 * Bộ lập lịch tự động dò lại thiết bị ngoại vi (Đầu đọc thẻ USB HID / Thiết bị mạng) khi bị ngắt kết nối
 * với chu kỳ thích ứng tăng dần từ **1 phút lên tối đa 30 phút** (`1p -> 2p -> 3p -> 5p -> 10p -> 15p -> 20p -> 30p`)
 * tùy theo tần suất ngắt kết nối trong cửa sổ 30 phút gần nhất.
 */
class AdaptiveDeviceRediscoverySchedule(
    private val clockMs: () -> Long = { System.nanoTime() / 1_000_000L }
) {
    private val lock = Any()
    private val disconnectTimestampsMs = ArrayDeque<Long>()
    private var active: Boolean = false
    private var consecutiveFailedProbes: Int = 0
    private var currentIntervalMinutes: Int = MIN_INTERVAL_MINUTES
    private var nextProbeAtMs: Long = 0L
    private var allConnectedSinceMs: Long = 0L
    private var lastRecordedDisconnectAtMs: Long = 0L

    fun ensureScheduledOnDisconnect(nowMs: Long = clockMs()): AutoRediscoverSnapshot = synchronized(lock) {
        allConnectedSinceMs = 0L
        pruneOldDisconnectsLocked(nowMs)
        if (!active) {
            if (lastRecordedDisconnectAtMs == 0L || (nowMs - lastRecordedDisconnectAtMs) >= DISCONNECT_DEBOUNCE_MS) {
                disconnectTimestampsMs.addLast(nowMs)
                lastRecordedDisconnectAtMs = nowMs
                while (disconnectTimestampsMs.size > MAX_TRACKED_DISCONNECTS) {
                    disconnectTimestampsMs.removeFirst()
                }
            }
            active = true
            consecutiveFailedProbes = 0
            val stepIdx = computeEffectiveStepIndexLocked()
            currentIntervalMinutes = INTERVAL_STEPS_MINUTES[stepIdx]
            nextProbeAtMs = nowMs + currentIntervalMinutes * 60_000L
        }
        buildSnapshotLocked(nowMs)
    }

    fun isProbeDue(nowMs: Long = clockMs()): Boolean = synchronized(lock) {
        active && nowMs >= nextProbeAtMs
    }

    fun onProbeCompleted(recoveredAll: Boolean, nowMs: Long = clockMs()): AutoRediscoverSnapshot = synchronized(lock) {
        pruneOldDisconnectsLocked(nowMs)
        if (recoveredAll) {
            active = false
            consecutiveFailedProbes = 0
            currentIntervalMinutes = MIN_INTERVAL_MINUTES
            nextProbeAtMs = 0L
            if (allConnectedSinceMs == 0L) allConnectedSinceMs = nowMs
        } else {
            active = true
            consecutiveFailedProbes = (consecutiveFailedProbes + 1).coerceAtMost(1_000)
            val stepIdx = computeEffectiveStepIndexLocked()
            currentIntervalMinutes = INTERVAL_STEPS_MINUTES[stepIdx]
            nextProbeAtMs = nowMs + currentIntervalMinutes * 60_000L
        }
        buildSnapshotLocked(nowMs)
    }

    fun onAllConnectedTick(nowMs: Long = clockMs()): AutoRediscoverSnapshot = synchronized(lock) {
        if (active) {
            active = false
            consecutiveFailedProbes = 0
            currentIntervalMinutes = MIN_INTERVAL_MINUTES
            nextProbeAtMs = 0L
        }
        if (allConnectedSinceMs == 0L) {
            allConnectedSinceMs = nowMs
        } else if ((nowMs - allConnectedSinceMs) >= STABLE_UPTIME_CLEAR_MS) {
            disconnectTimestampsMs.clear()
            lastRecordedDisconnectAtMs = 0L
        }
        pruneOldDisconnectsLocked(nowMs)
        buildSnapshotLocked(nowMs)
    }

    fun reset(clearFrequencyHistory: Boolean = true, nowMs: Long = clockMs()): AutoRediscoverSnapshot = synchronized(lock) {
        active = false
        consecutiveFailedProbes = 0
        currentIntervalMinutes = MIN_INTERVAL_MINUTES
        nextProbeAtMs = 0L
        allConnectedSinceMs = 0L
        if (clearFrequencyHistory) {
            disconnectTimestampsMs.clear()
            lastRecordedDisconnectAtMs = 0L
        } else {
            pruneOldDisconnectsLocked(nowMs)
        }
        buildSnapshotLocked(nowMs)
    }

    fun snapshot(nowMs: Long = clockMs()): AutoRediscoverSnapshot = synchronized(lock) {
        pruneOldDisconnectsLocked(nowMs)
        buildSnapshotLocked(nowMs)
    }

    private fun pruneOldDisconnectsLocked(nowMs: Long) {
        while (disconnectTimestampsMs.isNotEmpty() && (nowMs - disconnectTimestampsMs.first()) > FREQUENCY_WINDOW_MS) {
            disconnectTimestampsMs.removeFirst()
        }
    }

    private fun computeEffectiveStepIndexLocked(): Int {
        val penalty = frequencyPenaltySteps(disconnectTimestampsMs.size)
        return (consecutiveFailedProbes + penalty).coerceIn(0, INTERVAL_STEPS_MINUTES.lastIndex)
    }

    private fun buildSnapshotLocked(nowMs: Long): AutoRediscoverSnapshot {
        if (!active) {
            return AutoRediscoverSnapshot(
                active = false,
                intervalMinutes = MIN_INTERVAL_MINUTES,
                nextProbeInSeconds = 0L,
                consecutiveAttempts = 0,
                disconnectFrequency30m = disconnectTimestampsMs.size,
                summaryText = ""
            )
        }
        val remainMs = (nextProbeAtMs - nowMs).coerceAtLeast(0L)
        val remainSec = ceil(remainMs / 1_000.0).toLong()
        val remainLabel = if (remainSec >= 60L) {
            val mins = ceil(remainSec / 60.0).toLong()
            "${mins}p"
        } else {
            "${remainSec}s"
        }
        val freq = disconnectTimestampsMs.size
        val freqHint = if (freq >= 2) " · ngắt ${freq} lần/30p" else ""
        return AutoRediscoverSnapshot(
            active = true,
            intervalMinutes = currentIntervalMinutes,
            nextProbeInSeconds = remainSec,
            consecutiveAttempts = consecutiveFailedProbes,
            disconnectFrequency30m = freq,
            summaryText = "Tự dò lại sau $remainLabel (chu kỳ ${currentIntervalMinutes}p$freqHint)"
        )
    }

    companion object {
        const val MIN_INTERVAL_MINUTES = 1
        const val MAX_INTERVAL_MINUTES = 30
        internal val INTERVAL_STEPS_MINUTES = intArrayOf(1, 2, 3, 5, 10, 15, 20, 30)
        internal const val FREQUENCY_WINDOW_MS = 30 * 60_000L
        internal const val STABLE_UPTIME_CLEAR_MS = 10 * 60_000L
        internal const val DISCONNECT_DEBOUNCE_MS = 15_000L
        private const val MAX_TRACKED_DISCONNECTS = 32

        internal fun frequencyPenaltySteps(disconnectsIn30m: Int): Int = when {
            disconnectsIn30m <= 1 -> 0
            disconnectsIn30m == 2 -> 1
            disconnectsIn30m == 3 -> 2
            disconnectsIn30m == 4 -> 3
            else -> 4
        }
    }
}
