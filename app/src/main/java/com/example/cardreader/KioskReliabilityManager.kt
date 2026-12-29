package com.example.cardreader

import android.content.Context
import android.os.Build
import android.os.StatFs
import android.os.UserManager
import com.example.cardreader.lan.ScreenType
import com.example.cardreader.lan.UpdateStatus
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.util.Calendar
import java.util.TimeZone

/**
 * Bản ghi một lượt quẹt thẻ học sinh được ghi nhận bền vững khi mất mạng Internet.
 * Lưu đầy đủ mã định danh hàng đợi ([queueId]), mã thẻ, máy quét và thời điểm quẹt thực tế
 * để tự động đồng bộ bù có xác nhận (ACK) ngay khi có mạng trở lại.
 */
data class PendingOfflineCard(
    val cardId: String,
    val scannerSlot: Int,
    val scannerLabel: String,
    val deviceId: Int,
    val capturedAtEpochMs: Long,
    val queueId: Long = 0L
)

/**
 * Tập hợp các chính sách độ tin cậy phần cứng & vận hành Kiosk 24/7/365 ("Cắm và Chạy Mãi Luôn") trên Android TV Box:
 * 1. Lập lịch làm mới giải phóng RAM & dọn bộ nhớ trong lúc 03:00 sáng mỗi ngày.
 * 2. Bảo vệ chống mất thẻ khi TV Box không có pin CMOS (mất điện bật lại đồng hồ về năm 1970 trước khi đồng bộ NTP).
 * 3. Bảo vệ chống lặp khi khôi phục crash nhân hiển thị WebView (`onRenderProcessGone`) hoặc tiến trình hệ thống.
 * 4. Quyết định thông minh thời điểm Kiosk Watchdog đưa ứng dụng quay lại tiền cảnh.
 */
object KioskReliabilityPolicy {

    const val NIGHTLY_REFRESH_HOUR = 3
    const val NIGHTLY_REFRESH_MINUTE = 0
    const val OFFLINE_CARD_RETENTION_MS = 7L * 24L * 3600_000L // Bảo toàn thẻ ghi nhận ngoại tuyến suốt 7 ngày (kể cả mất mạng xuyên cuối tuần)
    const val OFFLINE_MAX_CAPACITY = 5_000 // Sức chứa tới 5.000 lượt quẹt thẻ trên bộ nhớ Flash khi Server/mạng gián đoạn kéo dài
    const val OFFLINE_DUPLICATE_DEBOUNCE_MS = 10_000L // Chống quẹt lặp sốt ruột trong 10 giây
    const val KIOSK_WATCHDOG_DELAY_MS = 18_000L // 18 giây (nằm trong khoảng 15–20 giây)
    const val SYSTEM_FLOW_GRACE_MS = 90_000L // Tạm nhường 90s khi mở màn hình cấp quyền hệ thống
    const val INSTALL_ABANDONED_TIMEOUT_MS = 120_000L // Tối đa 2 phút nếu hộp thoại cài APK trên TV không có ai bấm xác nhận
    const val SILENT_OTA_SCAN_QUIET_WINDOW_MS = 25_000L // Chờ cổng trường vắng quẹt thẻ >= 25s mới tự cài đè âm thầm

    // Mốc đồng hồ hợp lệ tối thiểu (2023-01-01 00:00:00 UTC).
    // Android TV Box không có pin CMOS nên khi mất điện vừa bật lại lúc chưa có mạng, đồng hồ thường về năm 1970.
    const val MIN_SANE_WALL_CLOCK_MS = 1_672_531_200_000L

    // Ngưỡng dung lượng trống tối thiểu trên bộ nhớ eMMC 8GB/16GB của TV Box (300 MB) trước khi ép dọn cache đĩa WebView
    const val LOW_STORAGE_THRESHOLD_BYTES = 300L * 1024L * 1024L

    fun isWallClockSynchronized(epochMs: Long): Boolean = epochMs >= MIN_SANE_WALL_CLOCK_MS

    /**
     * Kiểm tra an toàn trạng thái đã mở khóa bộ nhớ người dùng (tránh crash Direct Boot trên Android 7+ TV Box).
     */
    fun isCredentialStorageUnlocked(context: Context): Boolean {
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
            try {
                val um = context.getSystemService(Context.USER_SERVICE) as? UserManager
                um?.isUserUnlocked ?: true
            } catch (_: Throwable) {
                true
            }
        } else {
            true
        }
    }

    /**
     * Đánh giá quyết định tự hồi sinh sau crash dựa trên đồng hồ đơn điệu (`elapsedRealtime`) và `boot_id` của Kernel:
     * - Miễn nhiễm 100% với lỗi nhảy giờ RTC (`1970-01-01` -> `2026+`) trên TV Box không có pin CMOS.
     * - Tự xóa bộ đếm crash cũ khi TV Box khởi động lại nguồn phần cứng (`boot_id` mới hoặc `nowElapsedMs < lastElapsedMs`).
     */
    fun evaluateMonotonicCrashRestart(
        savedBootId: String,
        currentBootId: String,
        lastElapsedMs: Long,
        nowElapsedMs: Long,
        previousCountInWindow: Int,
        windowMs: Long = 60_000L,
        maxRestartsInWindow: Int = 3,
    ): Pair<Boolean, Int> {
        val bootChanged = savedBootId.isNotEmpty() && currentBootId.isNotEmpty() && savedBootId != currentBootId
        val clockReset = lastElapsedMs > 0L && nowElapsedMs < lastElapsedMs
        if (bootChanged || clockReset || lastElapsedMs <= 0L) {
            return true to 1
        }
        val delta = nowElapsedMs - lastElapsedMs
        val nextCount = if (delta in 0L..windowMs) {
            previousCountInWindow.coerceAtLeast(0) + 1
        } else {
            1
        }
        return (nextCount <= maxRestartsInWindow) to nextCount
    }

    /**
     * Kiểm tra gói APK tạm trong cache đã thực sự quá hạn [maxAgeMs] hay chưa (an toàn 100% khi đồng hồ Box ở năm 1970).
     * Trả về `Pair<shouldDelete, shouldTouchToNow>`.
     */
    fun evaluateCachedApkExpiration(
        nowWallClockMs: Long,
        fileLastModifiedMs: Long,
        maxAgeMs: Long = 6L * 3600_000L,
    ): Pair<Boolean, Boolean> {
        if (fileLastModifiedMs <= 0L) return false to false
        val nowSynced = isWallClockSynchronized(nowWallClockMs)
        val fileSynced = isWallClockSynchronized(fileLastModifiedMs)
        // Gói APK vừa tải lúc mới bật máy (đồng hồ 1970) ngay trước khi NTP nhảy lên 2026+ -> chuẩn hóa mốc giờ thay vì xóa nhầm!
        if (nowSynced && !fileSynced) {
            return false to true
        }
        if (nowSynced != fileSynced) {
            return false to false
        }
        val ageMs = nowWallClockMs - fileLastModifiedMs
        return (ageMs >= maxAgeMs) to false
    }

    /**
     * Dọn các file APK / .part cập nhật OTA tạm thời đã cũ trong các thư mục cache (`cacheDir` & `externalCacheDir`)
     * để bộ nhớ 8GB của TV Box không bị đầy theo năm tháng, đồng thời bảo toàn gói APK đã tải sẵn khi đang chờ cài (`preserveReadyApk`).
     */
    fun cleanupStaleCachedApks(cacheDir: File, maxAgeMs: Long = 6L * 3600_000L): Int {
        return cleanupStaleCachedApks(listOf(cacheDir), maxAgeMs, preserveReadyApk = false)
    }

    fun cleanupStaleCachedApks(
        cacheDirs: List<File>,
        maxAgeMs: Long = 6L * 3600_000L,
        preserveReadyApk: Boolean = false
    ): Int {
        var deletedCount = 0
        try {
            val candidates = LinkedHashSet<File>()
            for (baseDir in cacheDirs.distinct()) {
                for (subName in listOf("updates", "ota_updates")) {
                    val sub = File(baseDir, subName)
                    if (sub.isDirectory) {
                        sub.listFiles()?.forEach { f ->
                            if (f.isFile && (f.name.endsWith(".apk", true) || f.name.endsWith(".part", true))) {
                                candidates.add(f)
                            }
                        }
                    }
                }
                baseDir.listFiles()?.forEach { f ->
                    if (f.isFile && (f.name.endsWith(".apk", true) || f.name.endsWith(".apk.part", true))) {
                        candidates.add(f)
                    }
                }
            }
            val now = System.currentTimeMillis()
            for (file in candidates) {
                if (preserveReadyApk && file.name.equals("cardreader-github-update.apk", ignoreCase = true)) {
                    continue
                }
                val (shouldDelete, shouldTouch) = evaluateCachedApkExpiration(
                    nowWallClockMs = now,
                    fileLastModifiedMs = file.lastModified(),
                    maxAgeMs = maxAgeMs,
                )
                if (shouldTouch) {
                    runCatching { file.setLastModified(now) }
                    continue
                }
                if (file.isFile && shouldDelete && file.delete()) {
                    deletedCount++
                }
            }
        } catch (_: Throwable) {
        }
        return deletedCount
    }

    /**
     * Kiểm tra bộ nhớ trong của TV Box có đang xuống thấp dưới ngưỡng an toàn (300 MB) hay không.
     */
    fun isInternalStorageLow(targetDir: File, thresholdBytes: Long = LOW_STORAGE_THRESHOLD_BYTES): Boolean {
        return try {
            val stat = StatFs(targetDir.absolutePath)
            stat.availableBytes < thresholdBytes
        } catch (_: Throwable) {
            false
        }
    }

    /**
     * Tính khoảng thời gian chờ (ms) từ [nowWallClockMs] đến 03:00:00 sáng gần nhất tiếp theo.
     */
    fun computeDelayUntilNextNightlyRefreshMs(
        nowWallClockMs: Long,
        targetHour: Int = NIGHTLY_REFRESH_HOUR,
        targetMinute: Int = NIGHTLY_REFRESH_MINUTE,
        timeZone: TimeZone = TimeZone.getDefault()
    ): Long {
        // Nếu TV Box vừa bật sau mất điện mà chưa đồng bộ được giờ NTP (đồng hồ đang ở 1970),
        // hẹn kiểm tra lại sau 30 phút thay vì làm mới nhầm vào giữa giờ học buổi sáng.
        if (!isWallClockSynchronized(nowWallClockMs)) {
            return 30L * 60_000L
        }
        val target = Calendar.getInstance(timeZone).apply {
            timeInMillis = nowWallClockMs
            set(Calendar.HOUR_OF_DAY, targetHour)
            set(Calendar.MINUTE, targetMinute)
            set(Calendar.SECOND, 0)
            set(Calendar.MILLISECOND, 0)
        }
        if (target.timeInMillis <= nowWallClockMs + 5_000L) {
            target.add(Calendar.DAY_OF_YEAR, 1)
        }
        return (target.timeInMillis - nowWallClockMs).coerceAtLeast(60_000L)
    }

    /**
     * Kiểm tra điều kiện an toàn để Kiosk Watchdog tự động đưa màn hình Đón Trả nổi lên lại
     * khi có người vô tình bấm nhầm nút Home trên Remote TV hoặc khi Launcher hệ thống đè lên lúc vừa bật nguồn.
     */
    fun shouldTriggerKioskReturnToForeground(
        watchdogEnabled: Boolean,
        currentScreen: ScreenType,
        backgroundDurationMs: Long,
        updateStatus: UpdateStatus,
        systemFlowPauseUntilElapsedMs: Long,
        nowElapsedMs: Long,
        minBackgroundDelayMs: Long = KIOSK_WATCHDOG_DELAY_MS
    ): Boolean {
        if (!watchdogEnabled) return false
        if (currentScreen != ScreenType.BACKGROUND) return false
        if (backgroundDurationMs < minBackgroundDelayMs) return false

        // Không can thiệp khi đang mở hộp thoại cài đặt cập nhật OTA hoặc xin quyền hệ thống,
        // NHƯNG nếu quá 120 giây không có người cầm Remote TV bấm xác nhận thì tự động kéo màn hình Đón Trả quay lại để không treo cổng trường!
        if ((updateStatus == UpdateStatus.INSTALLING || updateStatus == UpdateStatus.NEEDS_PERMISSION) &&
            backgroundDurationMs < INSTALL_ABANDONED_TIMEOUT_MS
        ) {
            return false
        }
        if (nowElapsedMs < systemFlowPauseUntilElapsedMs && backgroundDurationMs < INSTALL_ABANDONED_TIMEOUT_MS) {
            return false
        }
        return true
    }
}

/**
 * Bộ gác cổng tần suất tái tạo WebView / tiến trình khi gặp crash liên tiếp, tránh vòng lặp vô hạn.
 */
class RenderCrashGuard(
    private val maxRecoveriesInWindow: Int = 4,
    private val windowMs: Long = 60_000L
) {
    private val crashTimes = ArrayDeque<Long>()

    @Synchronized
    fun recordCrashAndAllowInPlaceRebuild(nowElapsedMs: Long): Boolean {
        val cutoff = nowElapsedMs - windowMs
        while (crashTimes.isNotEmpty() && crashTimes.first() < cutoff) {
            crashTimes.removeFirst()
        }
        crashTimes.addLast(nowElapsedMs)
        return crashTimes.size <= maxRecoveriesInWindow
    }
}

/**
 * Kho ghi nhận mã thẻ học sinh ngoại tuyến bền vững (RAM + JSON Storage):
 * - Vẫn nhận và lưu thẻ bình thường kể cả khi trường mất mạng Internet nhiều giờ liền hoặc tắt/bật nguồn TV Box.
 * - Miễn nhiễm hoàn toàn với lỗi nhảy đồng hồ RTC (`1970-01-01` -> `2026+` khi TV Box mất điện bật lại chưa có pin CMOS):
 *   tự động nâng cấp mốc giờ các thẻ quẹt trước NTP khi đồng hồ hệ thống đồng bộ xong, không bao giờ xóa nhầm thẻ!
 * - Đồng bộ theo cơ chế Transaction ACK (`peekFirstValidCard` -> Server nhận xong mới `ackCardSynced`).
 */
class OfflineCardQueue(
    private val storageReader: () -> String,
    private val storageWriter: (String) -> Unit,
    private val maxCapacity: Int = KioskReliabilityPolicy.OFFLINE_MAX_CAPACITY,
    private val duplicateWindowMs: Long = KioskReliabilityPolicy.OFFLINE_DUPLICATE_DEBOUNCE_MS,
    private val retentionMs: Long = KioskReliabilityPolicy.OFFLINE_CARD_RETENTION_MS
) {
    private val queue = ArrayDeque<PendingOfflineCard>()
    private var nextQueueId: Long = 1L

    init {
        loadFromStorageLocked()
    }

    @Synchronized
    private fun loadFromStorageLocked() {
        queue.clear()
        var maxId = 0L
        val raw = try {
            storageReader()
        } catch (_: Throwable) {
            "[]"
        }
        if (raw.isBlank()) return
        try {
            val arr = JSONArray(raw)
            for (i in 0 until arr.length()) {
                val obj = arr.optJSONObject(i) ?: continue
                val code = RfidScannerBuffer.normalizeCardId(obj.optString("cardId", ""))
                if (code.length < 4) continue
                val rawId = obj.optLong("queueId", 0L)
                val assignedId = if (rawId > maxId) rawId else (maxId + 1L)
                maxId = maxOf(maxId, assignedId)
                queue.addLast(
                    PendingOfflineCard(
                        cardId = code,
                        scannerSlot = obj.optInt("scannerSlot", 1),
                        scannerLabel = obj.optString("scannerLabel", "Máy quét USB"),
                        deviceId = obj.optInt("deviceId", 0),
                        capturedAtEpochMs = obj.optLong("capturedAtEpochMs", 0L),
                        queueId = assignedId
                    )
                )
            }
        } catch (_: Throwable) {
        }
        nextQueueId = maxId + 1L
    }

    @Synchronized
    private fun persistToStorageLocked() {
        val arr = JSONArray()
        for (item in queue) {
            arr.put(
                JSONObject().apply {
                    put("queueId", item.queueId)
                    put("cardId", item.cardId)
                    put("scannerSlot", item.scannerSlot)
                    put("scannerLabel", item.scannerLabel)
                    put("deviceId", item.deviceId)
                    put("capturedAtEpochMs", item.capturedAtEpochMs)
                }
            )
        }
        try {
            storageWriter(arr.toString())
        } catch (_: Throwable) {
        }
    }

    /**
     * Dọn thẻ quá hạn 24 giờ một cách an toàn với TV Box không có pin CMOS:
     * - Nếu đồng hồ hiện tại chưa đồng bộ NTP (`nowEpochMs < 2024`), tuyệt đối KHÔNG xóa nhầm thẻ nào.
     * - Nếu đồng hồ hiện tại đã đồng bộ NTP (`>= 2024`), các thẻ vừa quẹt vài phút trước lúc đồng hồ còn ở `1970`
     *   sẽ được gắn mốc giờ hợp lệ [nowEpochMs] thay vì bị tưởng nhầm là thẻ từ 50 năm trước!
     */
    @Synchronized
    private fun normalizeRtcAndPruneExpiredLocked(nowEpochMs: Long): Boolean {
        if (!KioskReliabilityPolicy.isWallClockSynchronized(nowEpochMs)) {
            // Đồng hồ TV Box chưa đồng bộ NTP (vừa bật nguồn khi mất mạng) -> bảo toàn 100% thẻ trong hàng đợi
            return false
        }

        val cutoff = nowEpochMs - retentionMs
        var changed = false
        val updated = ArrayList<PendingOfflineCard>(queue.size)
        for (item in queue) {
            if (item.capturedAtEpochMs <= 0L) {
                changed = true
                continue
            }
            if (!KioskReliabilityPolicy.isWallClockSynchronized(item.capturedAtEpochMs)) {
                // Thẻ được quẹt ngay sau khi bật nguồn lúc đồng hồ TV Box còn ở 1970 -> nâng lên mốc giờ chuẩn NTP
                updated.add(item.copy(capturedAtEpochMs = nowEpochMs))
                changed = true
            } else if (item.capturedAtEpochMs < cutoff) {
                changed = true
            } else {
                updated.add(item)
            }
        }
        if (changed) {
            queue.clear()
            queue.addAll(updated)
        }
        return changed
    }

    @Synchronized
    fun onSystemClockSynced(nowEpochMs: Long = System.currentTimeMillis()) {
        if (normalizeRtcAndPruneExpiredLocked(nowEpochMs)) {
            persistToStorageLocked()
        }
    }

    /**
     * Ghi nhận một lượt thẻ vừa quẹt khi đang mất mạng.
     */
    @Synchronized
    fun enqueue(card: PendingOfflineCard, nowEpochMs: Long = card.capturedAtEpochMs): Int {
        normalizeRtcAndPruneExpiredLocked(nowEpochMs)
        val cleanId = RfidScannerBuffer.normalizeCardId(card.cardId)
        if (cleanId.length < 4) return queue.size

        val safeTimestamp = if (nowEpochMs > 0L) nowEpochMs else 1L
        val nowSynced = KioskReliabilityPolicy.isWallClockSynchronized(safeTimestamp)

        val isRecentDuplicate = queue.any { existing ->
            val existingSynced = KioskReliabilityPolicy.isWallClockSynchronized(existing.capturedAtEpochMs)
            existing.cardId == cleanId &&
                nowSynced == existingSynced &&
                (safeTimestamp - existing.capturedAtEpochMs) in 0 until duplicateWindowMs
        }
        if (isRecentDuplicate) {
            return queue.size
        }

        if (queue.size >= maxCapacity) {
            queue.removeFirstOrNull()
        }
        val assignedId = if (card.queueId > 0L && queue.none { it.queueId == card.queueId }) {
            nextQueueId = maxOf(nextQueueId, card.queueId + 1L)
            card.queueId
        } else {
            nextQueueId++
        }
        queue.addLast(
            card.copy(
                cardId = cleanId,
                capturedAtEpochMs = safeTimestamp,
                queueId = assignedId
            )
        )
        persistToStorageLocked()
        return queue.size
    }

    @Synchronized
    fun peekFirstValidCard(nowEpochMs: Long = System.currentTimeMillis()): PendingOfflineCard? {
        if (normalizeRtcAndPruneExpiredLocked(nowEpochMs)) {
            persistToStorageLocked()
        }
        return queue.firstOrNull()
    }

    @Synchronized
    fun ackCardSynced(queueId: Long, cardId: String = ""): Int {
        val cleanId = RfidScannerBuffer.normalizeCardId(cardId)
        val it = queue.iterator()
        var removed = false
        while (it.hasNext()) {
            val item = it.next()
            val matches = if (queueId > 0L) {
                item.queueId == queueId
            } else {
                cleanId.isNotEmpty() && item.cardId == cleanId
            }
            if (matches) {
                it.remove()
                removed = true
                break
            }
        }
        if (removed) {
            persistToStorageLocked()
        }
        return queue.size
    }

    @Synchronized
    fun recentCards(limit: Int = 6, nowEpochMs: Long = System.currentTimeMillis()): List<PendingOfflineCard> {
        if (normalizeRtcAndPruneExpiredLocked(nowEpochMs)) {
            persistToStorageLocked()
        }
        if (queue.isEmpty() || limit <= 0) return emptyList()
        val list = queue.toList()
        val result = ArrayList<PendingOfflineCard>(minOf(limit, list.size))
        for (i in list.indices.reversed()) {
            result.add(list[i])
            if (result.size >= limit) break
        }
        return result
    }

    @Synchronized
    fun snapshotAllCards(nowEpochMs: Long = System.currentTimeMillis()): List<PendingOfflineCard> {
        if (normalizeRtcAndPruneExpiredLocked(nowEpochMs)) {
            persistToStorageLocked()
        }
        return queue.toList()
    }

    @Synchronized
    fun drainValidCards(nowEpochMs: Long = System.currentTimeMillis()): List<PendingOfflineCard> {
        normalizeRtcAndPruneExpiredLocked(nowEpochMs)
        if (queue.isEmpty()) {
            persistToStorageLocked()
            return emptyList()
        }
        val drained = queue.toList()
        queue.clear()
        persistToStorageLocked()
        return drained
    }

    @Synchronized
    fun size(nowEpochMs: Long = System.currentTimeMillis()): Int {
        if (normalizeRtcAndPruneExpiredLocked(nowEpochMs)) {
            persistToStorageLocked()
        }
        return queue.size
    }

    companion object {
        private const val PREFS_OFFLINE_QUEUE = "CardReaderOfflineQueue"
        private const val KEY_PENDING_CARDS_JSON = "pending_cards_json"

        @Volatile
        private var sharedInstance: OfflineCardQueue? = null

        fun getInstance(context: Context): OfflineCardQueue {
            val existing = sharedInstance
            if (existing != null) return existing
            synchronized(this) {
                val again = sharedInstance
                if (again != null) return again
                val appCtx = context.applicationContext
                val created = OfflineCardQueue(
                    storageReader = {
                        appCtx.getSharedPreferences(PREFS_OFFLINE_QUEUE, Context.MODE_PRIVATE)
                            .getString(KEY_PENDING_CARDS_JSON, "[]") ?: "[]"
                    },
                    storageWriter = { json ->
                        appCtx.getSharedPreferences(PREFS_OFFLINE_QUEUE, Context.MODE_PRIVATE)
                            .edit()
                            .putString(KEY_PENDING_CARDS_JSON, json)
                            .apply()
                    }
                )
                sharedInstance = created
                return created
            }
        }
    }
}
