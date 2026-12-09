package com.example.cardreader

import org.json.JSONArray
import org.json.JSONObject
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.concurrent.atomic.AtomicLong

/**
 * Bản ghi lịch sử mỗi lượt quẹt thẻ RFID (từ dàn nhiều đầu đọc USB/HID phần cứng, API localhost hoặc Web Console).
 */
data class RfidScanRecord(
    val id: Long,
    val timestamp: String,
    val cardId: String,
    val source: String,
    val httpStatus: Int,
    val ok: Boolean,
    val message: String,
    val route: String = "",
    val deviceId: Int = 0,
    val scannerSlot: Int = 0
) {
    fun toJson(): JSONObject = JSONObject().apply {
        put("id", id)
        put("timestamp", timestamp)
        put("cardId", cardId)
        put("source", source)
        put("httpStatus", httpStatus)
        put("ok", ok)
        put("message", message)
        put("route", route)
        put("deviceId", deviceId)
        put("scannerSlot", scannerSlot)
    }
}

/**
 * Kết quả tách kênh hoàn chỉnh một mã thẻ từ một đầu đọc USB cụ thể (Máy quét #1 .. #N).
 */
data class DemuxedCardScan(
    val cardId: String,
    val deviceId: Int,
    val scannerSlot: Int,
    val scannerLabel: String,
    val completedAtMs: Long
)

/**
 * Thông tin trạng thái của từng máy quét thẻ USB đã nhận diện trên TV Box.
 */
data class ScannerSlotSnapshot(
    val deviceId: Int,
    val slotNumber: Int,
    val deviceName: String,
    val scanCount: Int,
    val connected: Boolean
)

/**
 * Bộ tách kênh công nghiệp hỗ trợ nhiều đầu đọc thẻ RFID USB/HID cắm đồng thời qua USB Hub (4–5–10+ máy quét):
 * - Mỗi cổng USB vật lý trên Hub có `KeyEvent.deviceId` riêng biệt -> cô lập bộ đệm tuyệt đối theo từng `deviceId`.
 * - Chống dội thẻ thông minh toàn cục (`globalDuplicateDebounceMs`): ngăn tình huống 1 học sinh lướt thẻ qua 2 đầu đọc
 *   đặt sát nhau ở cổng trường làm phát sinh 2 lệnh Đón + Trả liên tiếp.
 * - Tự động thu hồi các `deviceId` cũ khi rút/cắm lại USB Hub để không rò rỉ bộ nhớ khi chạy 24/7.
 */
class RfidScannerBuffer(
    private val maxGapMs: Long = 300L,
    private val minLength: Int = 4,
    private val maxHistory: Int = 120,
    private val duplicateDebounceMs: Long = 1200L
) {
    private class DeviceBufferState(
        val deviceId: Int,
        val slotNumber: Int,
        var deviceName: String
    ) {
        val chars = StringBuilder(24)
        var lastKeyTimeMs: Long = -1L
        var lastEmittedCard: String = ""
        var lastEmittedAtMs: Long = -1L
        var scanCount: Int = 0
        var connected: Boolean = true
    }

    private val seq = AtomicLong(0L)
    private val perDeviceBuffers = LinkedHashMap<Int, DeviceBufferState>()
    private val recentGlobalCards = HashMap<String, Long>()
    private var nextSlotNumber = 1

    private val history = ArrayDeque<RfidScanRecord>(maxHistory)
    private val timeFormat = SimpleDateFormat("HH:mm:ss", Locale.getDefault())

    @Volatile
    var totalScans: Int = 0
        private set

    @Volatile
    var successCount: Int = 0
        private set

    @Volatile
    var errorCount: Int = 0
        private set

    private fun getOrCreateDeviceStateLocked(deviceId: Int, deviceName: String): DeviceBufferState {
        val existing = perDeviceBuffers[deviceId]
        if (existing != null) {
            existing.connected = true
            if (deviceName.isNotBlank() && existing.deviceName.isBlank()) {
                existing.deviceName = deviceName.trim()
            }
            return existing
        }

        // Giới hạn an toàn bảng thiết bị nếu USB Hub rút/cắm lại hàng trăm lần trong nhiều tháng
        if (perDeviceBuffers.size >= MAX_TRACKED_DEVICES) {
            val staleKey = perDeviceBuffers.entries
                .firstOrNull { !it.value.connected && it.value.chars.isEmpty() }
                ?.key
                ?: perDeviceBuffers.entries.minByOrNull { it.value.lastKeyTimeMs }?.key
            if (staleKey != null) {
                perDeviceBuffers.remove(staleKey)
            }
        }

        val slot = if (deviceId == DEFAULT_DEVICE_ID) {
            1
        } else {
            allocateStableSlotNumberLocked()
        }
        val created = DeviceBufferState(
            deviceId = deviceId,
            slotNumber = slot,
            deviceName = deviceName.trim()
        )
        perDeviceBuffers[deviceId] = created
        return created
    }

    /**
     * Cấp phát số thứ tự khe máy quét nhỏ nhất đang trống (`#1..#N`) dựa trên các thiết bị đang kết nối thực tế.
     * Đảm bảo khi TV Box chạy nhiều năm liền, dù USB Hub bị sụt áp hay rút/cắm lại hàng nghìn lần
     * thì 4–5 máy quét ở cổng trường vẫn luôn giữ đúng nhãn `#1..#5` thay vì tăng vọt lên `#100+`.
     */
    private fun allocateStableSlotNumberLocked(): Int {
        // Dọn các bản ghi thiết bị đã rút ra từ trước và không còn ký tự treo để tái sử dụng lại slot đẹp #1..#N
        val disconnectedIdleKeys = perDeviceBuffers.entries
            .filter { it.key != DEFAULT_DEVICE_ID && !it.value.connected && it.value.chars.isEmpty() }
            .map { it.key }
        for (k in disconnectedIdleKeys) {
            perDeviceBuffers.remove(k)
        }

        val usedSlots = perDeviceBuffers.values
            .filter { it.deviceId != DEFAULT_DEVICE_ID && it.connected }
            .map { it.slotNumber }
            .toHashSet()
        var candidate = 1
        while (usedSlots.contains(candidate)) {
            candidate++
        }
        nextSlotNumber = maxOf(nextSlotNumber, candidate + 1)
        return candidate
    }

    /**
     * Đồng bộ trạng thái khi một thiết bị USB được cắm vào hoặc rút khỏi USB Hub của TV Box.
     */
    @Synchronized
    fun onUsbDeviceAddedOrUpdated(deviceId: Int, deviceName: String) {
        if (deviceId <= 0) return
        val existing = perDeviceBuffers[deviceId]
        if (existing != null) {
            existing.connected = true
            if (deviceName.isNotBlank()) {
                existing.deviceName = deviceName.trim()
            }
        }
    }

    @Synchronized
    fun onUsbDeviceRemoved(deviceId: Int) {
        val existing = perDeviceBuffers[deviceId] ?: return
        existing.chars.setLength(0)
        existing.connected = false
    }

    /**
     * Nhận từng phím gắn với `deviceId` phần cứng riêng của từng máy quét USB (hỗ trợ 4–10+ máy quét cùng lúc).
     */
    @Synchronized
    fun onDeviceKey(
        deviceId: Int,
        deviceName: String = "",
        keyChar: Char?,
        isTerminator: Boolean,
        isBackspace: Boolean = false,
        eventTimeMs: Long
    ): DemuxedCardScan? {
        val state = getOrCreateDeviceStateLocked(deviceId, deviceName)
        if (state.lastKeyTimeMs > 0L && (eventTimeMs - state.lastKeyTimeMs) > maxGapMs) {
            state.chars.setLength(0)
        }
        state.lastKeyTimeMs = eventTimeMs

        if (isTerminator) {
            return finalizeDeviceBufferLocked(state, eventTimeMs)
        }

        if (isBackspace) {
            if (state.chars.isNotEmpty()) {
                state.chars.deleteCharAt(state.chars.length - 1)
            }
            return null
        }

        if (keyChar != null && isAllowedCardChar(keyChar) && state.chars.length < MAX_CARD_LENGTH) {
            state.chars.append(keyChar)
        }
        return null
    }

    /**
     * Tự động chốt các bộ đệm đã ngừng gõ quá [idleThresholdMs] (hỗ trợ đầu đọc USB quên cấu hình hậu tố Enter).
     */
    @Synchronized
    fun flushIdleDevices(nowEventTimeMs: Long, idleThresholdMs: Long = 140L): List<DemuxedCardScan> {
        val ready = mutableListOf<DemuxedCardScan>()
        for (state in perDeviceBuffers.values) {
            if (state.chars.isNotEmpty() &&
                state.lastKeyTimeMs > 0L &&
                (nowEventTimeMs - state.lastKeyTimeMs) >= idleThresholdMs
            ) {
                val emitted = finalizeDeviceBufferLocked(state, nowEventTimeMs)
                if (emitted != null) {
                    ready.add(emitted)
                }
            }
        }
        return ready
    }

    @Synchronized
    fun hasPendingChars(deviceId: Int): Boolean {
        return perDeviceBuffers[deviceId]?.chars?.isNotEmpty() == true
    }

    @Synchronized
    fun hasAnyPendingChars(): Boolean {
        return perDeviceBuffers.values.any { it.chars.isNotEmpty() }
    }

    @Synchronized
    fun getDetectedScannerCount(): Int {
        return perDeviceBuffers.values.count { it.deviceId != DEFAULT_DEVICE_ID && it.connected }
    }

    @Synchronized
    fun getScannersSnapshot(): List<ScannerSlotSnapshot> {
        return perDeviceBuffers.values
            .filter { it.deviceId != DEFAULT_DEVICE_ID }
            .map {
                ScannerSlotSnapshot(
                    deviceId = it.deviceId,
                    slotNumber = it.slotNumber,
                    deviceName = it.deviceName.ifBlank { "USB RFID #${it.slotNumber}" },
                    scanCount = it.scanCount,
                    connected = it.connected
                )
            }
    }

    private fun finalizeDeviceBufferLocked(state: DeviceBufferState, eventTimeMs: Long): DemuxedCardScan? {
        val raw = state.chars.toString()
        state.chars.setLength(0)
        val candidate = normalizeCardId(raw)
        if (candidate.length < minLength) return null

        // Chống dội trùng cùng 1 mã thẻ toàn cục (kể cả quơ cùng 1 thẻ qua 2 máy quét đặt sát nhau trong < duplicateDebounceMs)
        if (duplicateDebounceMs > 0L) {
            val prevGlobalTime = recentGlobalCards[candidate]
            if (prevGlobalTime != null && (eventTimeMs - prevGlobalTime) in 0 until duplicateDebounceMs) {
                return null
            }
            recentGlobalCards[candidate] = eventTimeMs
            if (recentGlobalCards.size > 128) {
                val cutoff = eventTimeMs - (duplicateDebounceMs * 2)
                val it = recentGlobalCards.entries.iterator()
                while (it.hasNext()) {
                    if (it.next().value < cutoff) it.remove()
                }
            }
        }

        state.lastEmittedCard = candidate
        state.lastEmittedAtMs = eventTimeMs
        state.scanCount += 1

        val label = if (state.deviceName.isNotBlank()) {
            "Máy quét #${state.slotNumber} (${state.deviceName})"
        } else {
            "Máy quét #${state.slotNumber}"
        }
        return DemuxedCardScan(
            cardId = candidate,
            deviceId = state.deviceId,
            scannerSlot = state.slotNumber,
            scannerLabel = label,
            completedAtMs = eventTimeMs
        )
    }

    @Synchronized
    fun onKeyChar(
        keyChar: Char?,
        isEnter: Boolean,
        isBackspace: Boolean = false,
        eventTimeMs: Long
    ): String? {
        return onDeviceKey(
            deviceId = DEFAULT_DEVICE_ID,
            deviceName = "",
            keyChar = keyChar,
            isTerminator = isEnter,
            isBackspace = isBackspace,
            eventTimeMs = eventTimeMs
        )?.cardId
    }

    @Synchronized
    fun resetBuffer() {
        perDeviceBuffers.values.forEach {
            it.chars.setLength(0)
            it.lastKeyTimeMs = -1L
        }
        recentGlobalCards.clear()
    }

    fun recordScan(
        cardId: String,
        source: String,
        httpStatus: Int,
        ok: Boolean,
        message: String,
        route: String = "",
        deviceId: Int = 0,
        scannerSlot: Int = 0
    ): RfidScanRecord {
        val stamp = synchronized(timeFormat) { timeFormat.format(Date()) }
        val record = RfidScanRecord(
            id = seq.incrementAndGet(),
            timestamp = stamp,
            cardId = normalizeCardId(cardId),
            source = source,
            httpStatus = httpStatus,
            ok = ok,
            message = message,
            route = route,
            deviceId = deviceId,
            scannerSlot = scannerSlot
        )
        synchronized(history) {
            totalScans += 1
            if (ok) successCount += 1 else errorCount += 1
            if (history.size >= maxHistory) {
                history.removeLast()
            }
            history.addFirst(record)
        }
        return record
    }

    fun getHistory(limit: Int = maxHistory): List<RfidScanRecord> {
        synchronized(history) {
            return history.take(limit.coerceIn(1, maxHistory))
        }
    }

    fun getLastScan(): RfidScanRecord? {
        synchronized(history) {
            return history.firstOrNull()
        }
    }

    fun historyJsonArray(limit: Int = 30): JSONArray {
        val arr = JSONArray()
        for (item in getHistory(limit)) {
            arr.put(item.toJson())
        }
        return arr
    }

    fun clearHistory() {
        synchronized(history) {
            history.clear()
            totalScans = 0
            successCount = 0
            errorCount = 0
        }
    }

    companion object {
        private const val DEFAULT_DEVICE_ID = -1
        private const val MAX_TRACKED_DEVICES = 64
        const val MAX_CARD_LENGTH = 64
        private val CARD_ID_REGEX = Regex("^[0-9A-Za-z_-]{1,64}$")

        fun isAllowedCardChar(ch: Char): Boolean =
            (ch in '0'..'9') || (ch in 'A'..'Z') || (ch in 'a'..'z') || ch == '_' || ch == '-'

        fun normalizeCardId(raw: String): String {
            val cleaned = raw.trim().replace(Regex("[\\r\\n\\t ]+"), "")
            return if (CARD_ID_REGEX.matches(cleaned)) cleaned else ""
        }

        fun resolveApiBaseUrl(targetOrActiveUrl: String): String {
            val lower = targetOrActiveUrl.lowercase(Locale.ROOT)
            return when {
                lower.contains("paluzz.com") -> "https://api.paluzz.com/api"
                lower.contains("diemdanhhs.com") -> "https://api.diemdanhhs.com/api"
                else -> "https://api.dontrahs.com/api"
            }
        }
    }
}
