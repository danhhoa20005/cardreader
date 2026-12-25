package com.example.cardreader.lan

import android.content.Context
import android.media.MediaDrm
import android.os.Build
import java.io.File
import java.net.NetworkInterface
import java.security.MessageDigest
import java.util.Locale
import java.util.UUID

/**
 * Mã định danh phần cứng cố định ("gắn chết" với bo mạch / chip mạng của từng chiếc Android TV Box):
 * - Dạng hiển thị ngắn gọn: `TVB-XXXXXX` (VD: `TVB-8BACE7` khớp 6 ký tự cuối MAC phần cứng).
 * - Đồng nhất 100% thuật toán với PM Chấm công (Paluzz) để khi cả 2 phần mềm chạy trên cùng 1 TV Box
 *   hoặc khi gỡ cài lại / xóa dữ liệu / đổi IP mạng vẫn luôn giữ nguyên 1 mã phần cứng cố định.
 */
data class HardwareBoxIdInfo(
    val hwBoxId: String,
    val hwFingerprint: String,
    val hwSource: String,
    val realMac: String = "",
)

object HardwareBoxIdentity {

    private const val PREFS_NAME = "cardreader_hw_box_identity_v1"
    private const val KEY_HW_BOX_ID = "hw_box_id"
    private const val KEY_HW_FINGERPRINT = "hw_fingerprint"
    private const val KEY_HW_SOURCE = "hw_source"
    private const val KEY_REAL_MAC = "hw_real_mac"
    private const val KEY_ASSIGNED_SHORT_ID = "assigned_short_id"

    private val WIDEVINE_UUID = UUID(-0x121074568629b532L, -0x5c37d8232ae2de13L)
    private val GENERIC_SERIALS = setOf(
        "unknown", "0123456789abcdef", "0123456789", "1234567890", "12345678",
        "0000000000000000", "00000000", "ffffffff", "default", "rockchip",
        "amlogic", "allwinner", "android", "emulator", "null"
    )

    @Volatile
    private var cachedInfo: HardwareBoxIdInfo? = null

    @Volatile
    private var cachedShortId: String = ""

    @Volatile
    private var appContextRef: Context? = null

    fun onServerAssignedShortId(rawShortId: String) {
        val clean = rawShortId.trim().removePrefix("ID").trim()
        if (clean.isEmpty() || !clean.all { it.isDigit() }) return
        val normalized = clean.padStart(3, '0')
        cachedShortId = normalized
        val ctx = appContextRef ?: return
        runCatching {
            ctx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
                .edit()
                .putString(KEY_ASSIGNED_SHORT_ID, normalized)
                .apply()
        }
    }

    fun getAssignedShortId(context: Context? = null): String {
        val ctx = context?.applicationContext ?: appContextRef
        if (ctx != null && appContextRef == null) {
            appContextRef = ctx
        }
        if (cachedShortId.isNotEmpty()) return cachedShortId
        val saved = runCatching {
            ctx?.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
                ?.getString(KEY_ASSIGNED_SHORT_ID, null)
                ?.trim()
                .orEmpty()
        }.getOrDefault("")
        if (saved.isNotEmpty()) {
            cachedShortId = saved
        }
        return cachedShortId
    }

    fun getCachedOrDefault(fallbackSeed: String = ""): HardwareBoxIdInfo {
        cachedInfo?.let { return it }
        readDirectBurnedInMac()?.let { mac ->
            val hex = mac.replace(":", "")
            return HardwareBoxIdInfo("TVB-${hex.takeLast(6)}", "MAC:$hex", "MAC", mac).also { cachedInfo = it }
        }
        readProcCpuSerial()?.let { serial ->
            val code = sha256Hex("SOC:$serial").take(6)
            return HardwareBoxIdInfo("TVB-$code", "SOC:$serial", "SOC", "").also { cachedInfo = it }
        }
        val seed = fallbackSeed.trim().ifEmpty { "cardreader-box" }
        val fallbackHex = sha256Hex("PERSIST:$seed").take(12)
        return HardwareBoxIdInfo("TVB-${fallbackHex.take(6)}", "PERSIST:$fallbackHex", "FALLBACK", "")
    }

    fun getFast(context: Context, fallbackSeed: String = ""): HardwareBoxIdInfo {
        cachedInfo?.let { if (it.hwSource != "FALLBACK") return it }
        val appCtx = context.applicationContext
        appContextRef = appCtx
        getAssignedShortId(appCtx)
        val prefs = runCatching { appCtx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE) }.getOrNull()
        val savedId = prefs?.getString(KEY_HW_BOX_ID, null)?.trim().orEmpty()
        val savedFp = prefs?.getString(KEY_HW_FINGERPRINT, null)?.trim().orEmpty()
        val savedSrc = prefs?.getString(KEY_HW_SOURCE, null)?.trim().orEmpty()
        val savedMac = prefs?.getString(KEY_REAL_MAC, null)?.trim().orEmpty()
        if (savedId.startsWith("TVB-") && savedFp.isNotEmpty() && savedSrc.isNotEmpty() && savedSrc != "FALLBACK") {
            return HardwareBoxIdInfo(savedId, savedFp, savedSrc, savedMac).also { cachedInfo = it }
        }

        readDirectBurnedInMac()?.let { mac ->
            val hex = mac.replace(":", "")
            return persistAndCache(appCtx, HardwareBoxIdInfo("TVB-${hex.takeLast(6)}", "MAC:$hex", "MAC", mac))
        }
        readProcCpuSerial()?.let { serial ->
            val code = sha256Hex("SOC:$serial").take(6)
            return persistAndCache(appCtx, HardwareBoxIdInfo("TVB-$code", "SOC:$serial", "SOC", ""))
        }

        if (savedId.startsWith("TVB-") && savedFp.isNotEmpty()) {
            return HardwareBoxIdInfo(savedId, savedFp, savedSrc.ifEmpty { "PERSISTED" }, savedMac).also { cachedInfo = it }
        }

        val seed = fallbackSeed.trim().ifEmpty { UUID.randomUUID().toString() }
        val fallbackHex = sha256Hex("PERSIST:$seed").take(12)
        return HardwareBoxIdInfo("TVB-${fallbackHex.take(6)}", "PERSIST:$fallbackHex", "FALLBACK", "")
    }

    fun warmUpAsync(context: Context, fallbackSeed: String = "") {
        val appCtx = context.applicationContext
        appContextRef = appCtx
        getAssignedShortId(appCtx)
        Thread({
            runCatching {
                resolveDeepBlocking(appCtx, fallbackSeed)
            }
        }, "CardReader-HwBoxIdentity").apply { isDaemon = true }.start()
    }

    fun resolveDeepBlocking(context: Context, fallbackSeed: String = ""): HardwareBoxIdInfo {
        cachedInfo?.let { if (it.hwSource in setOf("MAC", "SOC", "DRM")) return it }
        val appCtx = context.applicationContext
        appContextRef = appCtx
        getAssignedShortId(appCtx)

        val directOrRootMac = readDirectBurnedInMac() ?: readRootBurnedInMac()
        if (!directOrRootMac.isNullOrEmpty()) {
            val hex = directOrRootMac.replace(":", "")
            return persistAndCache(appCtx, HardwareBoxIdInfo("TVB-${hex.takeLast(6)}", "MAC:$hex", "MAC", directOrRootMac))
        }

        val socSerial = readProcCpuSerial() ?: readSystemBootSerial()
        if (!socSerial.isNullOrEmpty()) {
            val code = sha256Hex("SOC:$socSerial").take(6)
            return persistAndCache(appCtx, HardwareBoxIdInfo("TVB-$code", "SOC:$socSerial", "SOC", ""))
        }

        val drmHex = readWidevineHardwareIdHex()
        if (!drmHex.isNullOrEmpty()) {
            return persistAndCache(appCtx, HardwareBoxIdInfo("TVB-${drmHex.take(6)}", "DRM:${drmHex.take(24)}", "DRM", ""))
        }

        val fast = getFast(appCtx, fallbackSeed)
        if (fast.hwSource == "FALLBACK") {
            return persistAndCache(appCtx, fast.copy(hwSource = "PERSISTED"))
        }
        return fast
    }

    private fun persistAndCache(context: Context, info: HardwareBoxIdInfo): HardwareBoxIdInfo {
        cachedInfo = info
        runCatching {
            context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE).edit()
                .putString(KEY_HW_BOX_ID, info.hwBoxId)
                .putString(KEY_HW_FINGERPRINT, info.hwFingerprint)
                .putString(KEY_HW_SOURCE, info.hwSource)
                .putString(KEY_REAL_MAC, info.realMac)
                .commit()
        }
        return info
    }

    internal fun normalizeGlobalBurnedInMac(raw: String): String? {
        val clean = raw.trim().uppercase(Locale.ROOT).replace('-', ':')
        if (!clean.matches(Regex("^[0-9A-F]{2}(:[0-9A-F]{2}){5}$"))) return null
        if (clean == "00:00:00:00:00:00" || clean == "FF:FF:FF:FF:FF:FF" || clean == "02:00:00:00:00:00") return null
        if (clean.startsWith("02:FA:") || clean.startsWith("02:C5:")) return null
        val firstOctet = clean.substring(0, 2).toIntOrNull(16) ?: return null
        if ((firstOctet and 0x02) != 0) return null
        return clean
    }

    private fun readDirectBurnedInMac(): String? {
        for (path in listOf("/sys/class/net/eth0/address", "/sys/class/net/wlan0/address")) {
            val m = runCatching {
                val f = File(path)
                if (f.isFile && f.canRead()) normalizeGlobalBurnedInMac(f.readText().lineSequence().firstOrNull().orEmpty()) else null
            }.getOrNull()
            if (!m.isNullOrEmpty()) return m
        }
        val nifMac = runCatching {
            val nifs = NetworkInterface.getNetworkInterfaces()?.toList().orEmpty()
            val list = mutableListOf<Pair<Int, String>>()
            for (nif in nifs) {
                val name = nif.name.orEmpty().lowercase(Locale.ROOT)
                if (name.startsWith("lo") || name.startsWith("tun") || name.startsWith("dummy") || name.startsWith("p2p")) continue
                val hw = runCatching { nif.hardwareAddress }.getOrNull() ?: continue
                if (hw.size != 6) continue
                val valid = normalizeGlobalBurnedInMac(hw.joinToString(":") { "%02X".format(it) }) ?: continue
                val rank = when {
                    name.startsWith("eth") || name.startsWith("en") -> 0
                    name.startsWith("wlan") -> 1
                    else -> 2
                }
                list.add(rank to valid)
            }
            list.minByOrNull { it.first }?.second
        }.getOrNull()
        if (!nifMac.isNullOrEmpty()) return nifMac
        return normalizeGlobalBurnedInMac(NetworkUtils.getHardwareMacAddress(""))
    }

    private fun readRootBurnedInMac(): String? {
        val suBins = listOf("/system/xbin/su", "/system/bin/su", "/sbin/su", "/vendor/bin/su", "/su/bin/su")
        if (suBins.none { runCatching { File(it).exists() }.getOrDefault(false) }) return null
        val script = "cat /sys/class/net/eth0/address 2>/dev/null; cat /sys/class/net/wlan0/address 2>/dev/null"
        for (suBin in suBins) {
            if (!runCatching { File(suBin).exists() }.getOrDefault(false)) continue
            for (cmd in listOf(arrayOf(suBin, "0", "sh", "-c", script), arrayOf(suBin, "-c", script))) {
                var proc: Process? = null
                try {
                    proc = Runtime.getRuntime().exec(cmd)
                    runCatching { proc.outputStream.close() }
                    if (!SystemRebootAndBootBridge.waitForProcessCompat(proc, 2_000L)) {
                        SystemRebootAndBootBridge.destroyProcessCompat(proc)
                        continue
                    }
                    val lines = proc.inputStream.bufferedReader(Charsets.UTF_8).readLines()
                    for (line in lines) {
                        normalizeGlobalBurnedInMac(line)?.let { return it }
                    }
                } catch (_: Throwable) {
                    SystemRebootAndBootBridge.destroyProcessCompat(proc)
                }
            }
        }
        return null
    }

    private fun normalizeValidSerial(raw: String?): String? {
        val clean = raw?.trim()?.uppercase(Locale.ROOT)?.replace(Regex("[^0-9A-Z]"), "").orEmpty()
        if (clean.length < 7) return null
        if (clean.lowercase(Locale.ROOT) in GENERIC_SERIALS) return null
        if (clean.toSet().size <= 2) return null
        return clean
    }

    private fun readProcCpuSerial(): String? = runCatching {
        val f = File("/proc/cpuinfo")
        if (!f.isFile || !f.canRead()) return@runCatching null
        f.useLines { lines ->
            for (line in lines) {
                if (line.contains("Serial", ignoreCase = true) && line.contains(':')) {
                    val v = line.substringAfter(':').trim()
                    normalizeValidSerial(v)?.let { return@useLines it }
                }
            }
            null
        }
    }.getOrNull()

    private fun readSystemBootSerial(): String? = runCatching {
        val sp = Class.forName("android.os.SystemProperties")
        val get = sp.getMethod("get", String::class.java, String::class.java)
        for (prop in listOf("ro.boot.serialno", "ro.serialno", "ro.boot.cpuid")) {
            val v = get.invoke(null, prop, "") as? String
            normalizeValidSerial(v)?.let { return@runCatching it }
        }
        @Suppress("DEPRECATION")
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
            normalizeValidSerial(Build.SERIAL)?.let { return@runCatching it }
        }
        null
    }.getOrNull()

    private fun readWidevineHardwareIdHex(): String? {
        var drm: MediaDrm? = null
        return try {
            drm = MediaDrm(WIDEVINE_UUID)
            val bytes = drm.getPropertyByteArray(MediaDrm.PROPERTY_DEVICE_UNIQUE_ID)
            if (bytes != null && bytes.size >= 8) {
                MessageDigest.getInstance("SHA-256").digest(bytes).joinToString("") { "%02X".format(it) }
            } else null
        } catch (_: Throwable) {
            null
        } finally {
            runCatching {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) drm?.close()
                else @Suppress("DEPRECATION") drm?.release()
            }
        }
    }

    private fun sha256Hex(input: String): String =
        MessageDigest.getInstance("SHA-256")
            .digest(input.toByteArray(Charsets.UTF_8))
            .joinToString("") { "%02X".format(it) }
}
