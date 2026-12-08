package com.example.cardreader

import org.json.JSONArray
import org.json.JSONObject
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.concurrent.atomic.AtomicLong

/**
 * Bản ghi lịch sử mỗi lượt quẹt thẻ RFID (từ đa đầu đọc USB/HID phần cứng, API localhost hoặc Web Console).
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
 * Kết quả tách kênh hoàn chỉnh một mã thẻ từ một đầu đọc USB cụ thể (Máy quét #1, Máy quét #2, ...).
 */
data class DemuxedCardScan(
    val cardId: String,
    val deviceId: Int,
    val scannerSlot: Int,
    val scannerLabel: String,
    val completedAtMs: Long
)

/**
 * Bộ tách kênh và giải mã luồng phím đa đầu đọc thẻ RFID USB/OTG/Bluetooth HID (Multi-Scanner Demultiplexer).
 *
 * Khi gắn 2 (hoặc nhiều) máy quét thẻ USB vào cùng 1 Android TV Box:
 * - Mỗi máy quét có `KeyEvent.deviceId` phần cứng riêng biệt.
 * - Bộ đệm được cô lập hoàn toàn theo từng `deviceId` (`perDeviceBuffers`), đảm bảo 2 học sinh quẹt thẻ
 *   cùng một tích tắc trên 2 đầu đọc sẽ không bao giờ bị đan xen/trộn ký tự vào nhau.
 * - Hỗ trợ cả đầu đọc gửi phím `Enter`/`Tab` ở cuối lẫn đầu đọc không gửi hậu tố (tự chốt qua `flushIdleDevices`).
 */
class RfidScannerBuffer(
    private val maxGapMs: Long = 300L,
    private val minLength: Int = 4,
    private val maxHistory: Int = 100,
    private val duplicateDebounceMs: Long = 800L
) {
    private class DeviceBufferState(
        val deviceId: Int,
        val slotNumber: Int,
        var deviceName: String
    ) {
        val chars = StringBuilder()
        var lastKeyTimeMs: Long = -1L
        var lastEmittedCard: String = ""
        var lastEmittedAtMs: Long = -1L
        var scanCount: Int = 0
    }

    private val seq = AtomicLong(0L)
    private val perDeviceBuffers = LinkedHashMap<Int, DeviceBufferState>()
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
            if (deviceName.isNotBlank() && existing.deviceName.isBlank()) {
                existing.deviceName = deviceName.trim()
            }
            return existing
        }
        val slot = if (deviceId == DEFAULT_DEVICE_ID) 1 else nextSlotNumber++
        val created = DeviceBufferState(
            deviceId = deviceId,
            slotNumber = slot,
            deviceName = deviceName.trim()
        )
        perDeviceBuffers[deviceId] = created
        return created
    }

    /**
     * Xử lý sự kiện phím gắn với `deviceId` phần cứng riêng của từng máy quét USB.
     * Trả về [DemuxedCardScan] ngay khi máy quét đó gửi `Enter`/`Tab` và mã thẻ hợp lệ.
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
     * Tự động chốt các bộ đệm đã ngừng gõ quá [idleThresholdMs] (hỗ trợ loại đầu đọc USB quên cấu hình hậu tố Enter).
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
        return perDeviceBuffers.keys.count { it != DEFAULT_DEVICE_ID }
    }

    private fun finalizeDeviceBufferLocked(state: DeviceBufferState, eventTimeMs: Long): DemuxedCardScan? {
        val raw = state.chars.toString()
        state.chars.setLength(0)
        val candidate = normalizeCardId(raw)
        if (candidate.length < minLength) return null

        // Chống dội thẻ trùng trên cùng 1 đầu đọc trong khoảng cực ngắn (< duplicateDebounceMs)
        if (duplicateDebounceMs > 0L &&
            candidate == state.lastEmittedCard &&
            state.lastEmittedAtMs > 0L &&
            (eventTimeMs - state.lastEmittedAtMs) in 0 until duplicateDebounceMs
        ) {
            return null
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

    /**
     * Tương thích ngược với API đơn kênh cũ (dùng `DEFAULT_DEVICE_ID`).
     */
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
        const val MAX_CARD_LENGTH = 64
        private val CARD_ID_REGEX = Regex("^[0-9A-Za-z_-]{1,64}$")

        fun isAllowedCardChar(ch: Char): Boolean =
            (ch in '0'..'9') || (ch in 'A'..'Z') || (ch in 'a'..'z') || ch == '_' || ch == '-'

        fun normalizeCardId(raw: String): String {
            val cleaned = raw.trim().replace(Regex("[\\r\\n\\t ]+"), "")
            return if (CARD_ID_REGEX.matches(cleaned)) cleaned else ""
        }

        fun resolveApiBaseUrl(targetOrActiveUrl: String): String {
            return if (targetOrActiveUrl.contains("dontrahs.com", ignoreCase = true)) {
                "https://api.dontrahs.com/api"
            } else {
                "https://api.diemdanhhs.com/api"
            }
        }
    }
}
