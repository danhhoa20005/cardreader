package com.example.cardreader.lan

import android.content.Context
import android.net.nsd.NsdManager
import android.net.nsd.NsdServiceInfo
import android.net.wifi.WifiManager
import java.io.ByteArrayOutputStream
import java.net.DatagramPacket
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.MulticastSocket
import java.net.NetworkInterface
import java.util.Locale
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors
import java.util.concurrent.ScheduledExecutorService
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean

/**
 * Câu hỏi DNS/mDNS đã giải mã từ gói UDP.
 */
data class DnsQuestion(
    val name: String,
    val qType: Int,
    val qClass: Int
) {
    /**
     * Cờ `QU` (Unicast-Response bit 15 trong trường QCLASS theo RFC 6762 Section 5.4).
     */
    val unicastResponseRequested: Boolean
        get() = (qClass and 0x8000) != 0

    /**
     * Lớp bản ghi thực tế sau khi tách cờ `QU` (thông thường `1` = IN).
     */
    val recordClass: Int
        get() = qClass and 0x7FFF
}

/**
 * Gói truy vấn DNS/mDNS đã parse phần Header và danh sách Question.
 */
data class DnsQueryPacket(
    val id: Int,
    val flags: Int,
    val qdCount: Int,
    val anCount: Int,
    val nsCount: Int,
    val arCount: Int,
    val questions: List<DnsQuestion>
) {
    val unicastResponseRequested: Boolean
        get() = questions.any { it.unicastResponseRequested }
}

/**
 * Bộ giải mã và đóng gói bản tin mDNS / DNS-SD thuần Kotlin/Java (RFC 1035, RFC 6762, RFC 6763).
 * Không phụ thuộc Android framework để có thể kiểm thử trực tiếp bằng JUnit trên JVM.
 */
object MdnsPacketCodec {

    const val MDNS_GROUP_IPV4 = "224.0.0.251"
    const val MDNS_PORT = 5353

    const val TYPE_A = 1
    const val TYPE_PTR = 12
    const val TYPE_TXT = 16
    const val TYPE_AAAA = 28
    const val TYPE_SRV = 33
    const val TYPE_NSEC = 47
    const val TYPE_ANY = 255

    const val CLASS_IN = 0x0001
    const val CLASS_FLUSH_FLAG = 0x8000
    const val CLASS_IN_FLUSH = CLASS_IN or CLASS_FLUSH_FLAG

    const val FLAGS_QR_MASK = 0x8000
    const val FLAGS_OPCODE_MASK = 0x7800
    const val FLAGS_AA_RESPONSE = 0x8400

    const val DEFAULT_TTL_SECONDS = 120

    private const val DNS_HEADER_SIZE = 12
    private const val MAX_COMPRESSION_JUMPS = 16
    private const val MAX_DOMAIN_CHAR_LENGTH = 255
    private const val MAX_QUESTIONS_PER_PACKET = 64

    const val SERVICE_META_QUERY_NAME = "_services._dns-sd._udp.local"
    const val HTTP_SERVICE_TYPE_NAME = "_http._tcp.local"
    const val DIEMDANH_SERVICE_TYPE_NAME = LanConstants.DIEMDANH_MDNS_SERVICE_TYPE

    /**
     * Type Bit Maps cho NSEC khẳng định tên miền chỉ có duy nhất bản ghi `A` (RR type = 1):
     * Window 0 (`0x00`), độ dài 4 bytes (`0x04`), byte đầu `0x40` (bit 1 = A), 3 bytes sau `0x00` (bit 28 = AAAA bằng 0).
     */
    private val NSEC_ONLY_IPV4_BITMAP = byteArrayOf(
        0x00,
        0x04,
        0x40,
        0x00,
        0x00,
        0x00
    )

    private data class DnsResourceRecord(
        val name: String,
        val type: Int,
        val recordClass: Int,
        val ttl: Int,
        val rdata: ByteArray
    ) {
        override fun equals(other: Any?): Boolean {
            if (this === other) return true
            if (other !is DnsResourceRecord) return false
            return name == other.name &&
                type == other.type &&
                recordClass == other.recordClass &&
                ttl == other.ttl &&
                rdata.contentEquals(other.rdata)
        }

        override fun hashCode(): Int {
            var result = name.hashCode()
            result = 31 * result + type
            result = 31 * result + recordClass
            result = 31 * result + ttl
            result = 31 * result + rdata.contentHashCode()
            return result
        }
    }

    /**
     * Chuẩn hóa nhãn host mDNS (ví dụ `"DiemDanh.local."` -> `"diemdanh"`).
     */
    fun normalizeHostLabel(rawHostLabel: String): String {
        val cleaned = cleanOptionalHostLabel(rawHostLabel)
        return cleaned.ifEmpty { LanConstants.DEFAULT_MDNS_HOST_LABEL }
    }

    private fun cleanOptionalHostLabel(rawHostLabel: String): String {
        return rawHostLabel
            .trim()
            .trimEnd('.')
            .lowercase(Locale.ROOT)
            .removeSuffix(".local")
            .trim()
    }

    private fun collectResponderLabels(primaryLabel: String, additionalHostLabels: Set<String>): LinkedHashSet<String> {
        val labels = LinkedHashSet<String>()
        labels.add(primaryLabel)
        for (extra in additionalHostLabels) {
            val cleaned = cleanOptionalHostLabel(extra)
            if (cleaned.isNotEmpty()) {
                labels.add(cleaned)
            }
        }
        return labels
    }

    private fun buildServiceTxtEntries(deviceId: String, deviceName: String): List<String> {
        val entries = ArrayList<String>(4)
        entries.add("path=/")
        entries.add("app=CardReader")
        val cleanId = deviceId.trim()
        if (cleanId.isNotEmpty()) {
            entries.add("id=$cleanId")
        }
        val cleanName = deviceName.trim()
        if (cleanName.isNotEmpty()) {
            entries.add("name=${cleanName.take(64)}")
        }
        return entries
    }

    /**
     * Đọc và kiểm tra gói truy vấn DNS/mDNS.
     * Trả về `null` nếu gói quá ngắn, là gói phản hồi (`QR=1`), không có Question hoặc dữ liệu tên miền bị hỏng.
     */
    fun parseQuery(queryBytes: ByteArray, queryLength: Int = queryBytes.size): DnsQueryPacket? {
        val limit = queryLength.coerceAtMost(queryBytes.size)
        if (limit < DNS_HEADER_SIZE) return null

        val id = readUInt16(queryBytes, 0)
        val flags = readUInt16(queryBytes, 2)
        // Bỏ qua nếu là gói Response (QR = 1) hoặc Opcode khác Standard Query (0)
        if ((flags and FLAGS_QR_MASK) != 0) return null
        if ((flags and FLAGS_OPCODE_MASK) != 0) return null

        val qdCount = readUInt16(queryBytes, 4)
        if (qdCount <= 0 || qdCount > MAX_QUESTIONS_PER_PACKET) return null

        val anCount = readUInt16(queryBytes, 6)
        val nsCount = readUInt16(queryBytes, 8)
        val arCount = readUInt16(queryBytes, 10)

        val questions = ArrayList<DnsQuestion>(qdCount)
        var cursor = DNS_HEADER_SIZE
        for (i in 0 until qdCount) {
            val parsedName = readDomainName(queryBytes, cursor, limit) ?: return null
            val normalizedName = parsedName.first
            val afterNameOffset = parsedName.second
            if (afterNameOffset + 4 > limit) return null

            val qType = readUInt16(queryBytes, afterNameOffset)
            val qClass = readUInt16(queryBytes, afterNameOffset + 2)
            cursor = afterNameOffset + 4

            questions.add(
                DnsQuestion(
                    name = normalizedName,
                    qType = qType,
                    qClass = qClass
                )
            )
        }

        return DnsQueryPacket(
            id = id,
            flags = flags,
            qdCount = qdCount,
            anCount = anCount,
            nsCount = nsCount,
            arCount = arCount,
            questions = questions
        )
    }

    /**
     * Đọc tên miền từ gói DNS với hỗ trợ con trỏ nén (`0xC0` mask) và giới hạn tối đa [MAX_COMPRESSION_JUMPS] lần nhảy.
     *
     * @return Cặp `(normalizedDomainName, offsetNgaySauTenMien)` hoặc `null` nếu gói lỗi/vòng lặp con trỏ.
     */
    fun readDomainName(data: ByteArray, startOffset: Int, limit: Int = data.size): Pair<String, Int>? {
        val safeLimit = limit.coerceAtMost(data.size)
        if (startOffset < 0 || startOffset >= safeLimit) return null

        val labels = mutableListOf<String>()
        var offset = startOffset
        var nextOffsetAfterName = -1
        var jumped = false
        var jumps = 0
        var totalChars = 0

        while (true) {
            if (offset < 0 || offset >= safeLimit) return null
            val lengthByte = data[offset].toInt() and 0xFF

            when {
                lengthByte == 0 -> {
                    if (!jumped) {
                        nextOffsetAfterName = offset + 1
                    }
                    break
                }

                (lengthByte and 0xC0) == 0xC0 -> {
                    if (offset + 1 >= safeLimit) return null
                    val pointer = ((lengthByte and 0x3F) shl 8) or (data[offset + 1].toInt() and 0xFF)
                    if (pointer < 0 || pointer >= safeLimit || pointer == offset) return null

                    if (!jumped) {
                        nextOffsetAfterName = offset + 2
                        jumped = true
                    }
                    jumps++
                    if (jumps > MAX_COMPRESSION_JUMPS) return null
                    offset = pointer
                }

                (lengthByte and 0xC0) == 0 -> {
                    val labelStart = offset + 1
                    val labelEnd = labelStart + lengthByte
                    if (labelEnd > safeLimit) return null

                    totalChars += lengthByte + 1
                    if (totalChars > MAX_DOMAIN_CHAR_LENGTH) return null

                    val label = String(data, labelStart, lengthByte, Charsets.UTF_8)
                    labels.add(label)
                    offset = labelEnd
                }

                else -> {
                    // Loại nhãn mở rộng không hợp lệ trong chuẩn DNS/mDNS thông dụng
                    return null
                }
            }
        }

        if (nextOffsetAfterName < 0) return null
        val normalized = labels
            .joinToString(".")
            .lowercase(Locale.ROOT)
            .trimEnd('.')
        return normalized to nextOffsetAfterName
    }

    /**
     * Xây dựng gói phản hồi DNS/mDNS nếu gói truy vấn hỏi về một trong các hostname được gán
     * hoặc dịch vụ DNS-SD (`_http._tcp.local`, `_diemdanh._tcp.local`) của TV Box.
     * Trả về `null` nếu truy vấn không khớp.
     */
    fun buildResponseIfMatching(
        queryBytes: ByteArray,
        queryLength: Int = queryBytes.size,
        hostLabel: String = LanConstants.DEFAULT_MDNS_HOST_LABEL,
        httpPort: Int = LanConstants.DEFAULT_HTTP_PORT,
        ipv4Address: ByteArray,
        sourcePort: Int = MDNS_PORT,
        additionalHostLabels: Set<String> = emptySet(),
        deviceId: String = "",
        deviceName: String = ""
    ): ByteArray? {
        if (ipv4Address.size != 4) return null
        val query = parseQuery(queryBytes, queryLength) ?: return null

        val primaryLabel = normalizeHostLabel(hostLabel)
        val allHostLabels = collectResponderLabels(primaryLabel, additionalHostLabels)
        val matchingFqdns = allHostLabels.mapTo(LinkedHashSet()) { "$it.local" }

        val primaryFqdn = "$primaryLabel.local"
        val primaryARecord = createARecord(primaryFqdn, ipv4Address)
        val txtEntries = buildServiceTxtEntries(deviceId, deviceName)

        val httpInstanceName = "$primaryLabel.$HTTP_SERVICE_TYPE_NAME"
        val diemdanhInstanceName = "$primaryLabel.$DIEMDANH_SERVICE_TYPE_NAME"

        val metaHttpPtr = createPtrRecord(SERVICE_META_QUERY_NAME, HTTP_SERVICE_TYPE_NAME)
        val metaDiemdanhPtr = createPtrRecord(SERVICE_META_QUERY_NAME, DIEMDANH_SERVICE_TYPE_NAME)

        val httpPtrRecord = createPtrRecord(HTTP_SERVICE_TYPE_NAME, httpInstanceName)
        val httpSrvRecord = createSrvRecord(httpInstanceName, httpPort, primaryFqdn)
        val httpTxtRecord = createTxtRecord(httpInstanceName, txtEntries)

        val diemdanhPtrRecord = createPtrRecord(DIEMDANH_SERVICE_TYPE_NAME, diemdanhInstanceName)
        val diemdanhSrvRecord = createSrvRecord(diemdanhInstanceName, httpPort, primaryFqdn)
        val diemdanhTxtRecord = createTxtRecord(diemdanhInstanceName, txtEntries)

        val answers = mutableListOf<DnsResourceRecord>()
        val additionals = mutableListOf<DnsResourceRecord>()

        for (question in query.questions) {
            val qClass = question.recordClass
            if (qClass != CLASS_IN && qClass != TYPE_ANY) continue

            val qName = question.name
            val qType = question.qType

            when {
                qName in matchingFqdns -> {
                    val fqdnARecord = createARecord(qName, ipv4Address)
                    val fqdnNsecRecord = createNsecOnlyIpv4Record(qName)
                    when (qType) {
                        TYPE_A, TYPE_ANY -> {
                            answers.add(fqdnARecord)
                            additionals.add(fqdnNsecRecord)
                        }
                        TYPE_AAAA -> {
                            // Khẳng định dứt khoát không có IPv6 bằng NSEC và đính kèm luôn IPv4 trong Additional
                            answers.add(fqdnNsecRecord)
                            additionals.add(fqdnARecord)
                        }
                    }
                }

                qName == SERVICE_META_QUERY_NAME -> {
                    if (qType == TYPE_PTR || qType == TYPE_ANY) {
                        answers.add(metaHttpPtr)
                        answers.add(metaDiemdanhPtr)
                    }
                }

                qName == HTTP_SERVICE_TYPE_NAME -> {
                    if (qType == TYPE_PTR || qType == TYPE_ANY) {
                        answers.add(httpPtrRecord)
                        additionals.add(httpSrvRecord)
                        additionals.add(httpTxtRecord)
                        additionals.add(primaryARecord)
                    }
                }

                qName == DIEMDANH_SERVICE_TYPE_NAME -> {
                    if (qType == TYPE_PTR || qType == TYPE_ANY) {
                        answers.add(diemdanhPtrRecord)
                        additionals.add(diemdanhSrvRecord)
                        additionals.add(diemdanhTxtRecord)
                        additionals.add(primaryARecord)
                    }
                }

                qName == httpInstanceName -> {
                    appendServiceInstanceRecords(
                        qType = qType,
                        srvRecord = httpSrvRecord,
                        txtRecord = httpTxtRecord,
                        hostARecord = primaryARecord,
                        answers = answers,
                        additionals = additionals
                    )
                }

                qName == diemdanhInstanceName -> {
                    appendServiceInstanceRecords(
                        qType = qType,
                        srvRecord = diemdanhSrvRecord,
                        txtRecord = diemdanhTxtRecord,
                        hostARecord = primaryARecord,
                        answers = answers,
                        additionals = additionals
                    )
                }

                qName.endsWith(".$HTTP_SERVICE_TYPE_NAME") -> {
                    val instancePrefix = qName.removeSuffix(".$HTTP_SERVICE_TYPE_NAME")
                    if (instancePrefix in allHostLabels) {
                        val targetFqdn = "$instancePrefix.local"
                        appendServiceInstanceRecords(
                            qType = qType,
                            srvRecord = createSrvRecord(qName, httpPort, targetFqdn),
                            txtRecord = createTxtRecord(qName, txtEntries),
                            hostARecord = createARecord(targetFqdn, ipv4Address),
                            answers = answers,
                            additionals = additionals
                        )
                    }
                }

                qName.endsWith(".$DIEMDANH_SERVICE_TYPE_NAME") -> {
                    val instancePrefix = qName.removeSuffix(".$DIEMDANH_SERVICE_TYPE_NAME")
                    if (instancePrefix in allHostLabels) {
                        val targetFqdn = "$instancePrefix.local"
                        appendServiceInstanceRecords(
                            qType = qType,
                            srvRecord = createSrvRecord(qName, httpPort, targetFqdn),
                            txtRecord = createTxtRecord(qName, txtEntries),
                            hostARecord = createARecord(targetFqdn, ipv4Address),
                            answers = answers,
                            additionals = additionals
                        )
                    }
                }
            }
        }

        val uniqueAnswers = answers.distinct()
        if (uniqueAnswers.isEmpty()) return null

        val uniqueAdditionals = additionals
            .distinct()
            .filterNot { candidate -> uniqueAnswers.contains(candidate) }

        val isLegacyUnicast = sourcePort != MDNS_PORT
        val responseId = if (isLegacyUnicast) query.id else 0
        val echoedQuestions = if (isLegacyUnicast) query.questions else emptyList()

        return serializeDnsMessage(
            id = responseId,
            flags = FLAGS_AA_RESPONSE,
            questions = echoedQuestions,
            answers = uniqueAnswers,
            additionals = uniqueAdditionals
        )
    }

    private fun appendServiceInstanceRecords(
        qType: Int,
        srvRecord: DnsResourceRecord,
        txtRecord: DnsResourceRecord,
        hostARecord: DnsResourceRecord,
        answers: MutableList<DnsResourceRecord>,
        additionals: MutableList<DnsResourceRecord>
    ) {
        when (qType) {
            TYPE_SRV -> {
                answers.add(srvRecord)
                additionals.add(txtRecord)
                additionals.add(hostARecord)
            }
            TYPE_TXT -> {
                answers.add(txtRecord)
                additionals.add(srvRecord)
                additionals.add(hostARecord)
            }
            TYPE_ANY -> {
                answers.add(srvRecord)
                answers.add(txtRecord)
                additionals.add(hostARecord)
            }
        }
    }

    /**
     * Xây dựng gói mDNS Gratuitous Announcement (`id = 0`, `flags = 0x8400`, `qdCount = 0`)
     * chứa đầy đủ bản ghi `A`, `PTR`, `SRV`, `TXT` cho các nhãn host được cấp và dịch vụ DNS-SD
     * để phát chủ động lên `224.0.0.251:5353`.
     */
    fun buildAnnouncementPacket(
        hostLabel: String = LanConstants.DEFAULT_MDNS_HOST_LABEL,
        httpPort: Int = LanConstants.DEFAULT_HTTP_PORT,
        ipv4Address: ByteArray,
        additionalHostLabels: Set<String> = emptySet(),
        deviceId: String = "",
        deviceName: String = ""
    ): ByteArray {
        require(ipv4Address.size == 4) { "ipv4Address phải gồm đúng 4 bytes." }

        val primaryLabel = normalizeHostLabel(hostLabel)
        val allHostLabels = collectResponderLabels(primaryLabel, additionalHostLabels)
        val primaryFqdn = "$primaryLabel.local"
        val txtEntries = buildServiceTxtEntries(deviceId, deviceName)

        val httpInstanceName = "$primaryLabel.$HTTP_SERVICE_TYPE_NAME"
        val diemdanhInstanceName = "$primaryLabel.$DIEMDANH_SERVICE_TYPE_NAME"

        val answers = ArrayList<DnsResourceRecord>(allHostLabels.size + 6)
        for (label in allHostLabels) {
            answers.add(createARecord("$label.local", ipv4Address))
        }

        answers.add(createPtrRecord(HTTP_SERVICE_TYPE_NAME, httpInstanceName))
        answers.add(createSrvRecord(httpInstanceName, httpPort, primaryFqdn))
        answers.add(createTxtRecord(httpInstanceName, txtEntries))

        answers.add(createPtrRecord(DIEMDANH_SERVICE_TYPE_NAME, diemdanhInstanceName))
        answers.add(createSrvRecord(diemdanhInstanceName, httpPort, primaryFqdn))
        answers.add(createTxtRecord(diemdanhInstanceName, txtEntries))

        return serializeDnsMessage(
            id = 0,
            flags = FLAGS_AA_RESPONSE,
            questions = emptyList(),
            answers = answers.distinct(),
            additionals = emptyList()
        )
    }

    /**
     * Mã hóa tên miền sang định dạng nhãn DNS không nén (kết thúc bằng byte `0x00`).
     */
    fun encodeDomainName(domain: String): ByteArray {
        val clean = domain.trim().trim('.')
        if (clean.isEmpty()) return byteArrayOf(0)

        val out = ByteArrayOutputStream(clean.length + 2)
        val labels = clean.split('.')
        for (label in labels) {
            if (label.isEmpty()) continue
            val bytes = label.toByteArray(Charsets.UTF_8)
            val len = bytes.size.coerceAtMost(63)
            out.write(len)
            out.write(bytes, 0, len)
        }
        out.write(0)
        return out.toByteArray()
    }

    private fun createARecord(fqdn: String, ipv4Address: ByteArray): DnsResourceRecord {
        return DnsResourceRecord(
            name = fqdn,
            type = TYPE_A,
            recordClass = CLASS_IN_FLUSH,
            ttl = DEFAULT_TTL_SECONDS,
            rdata = ipv4Address.copyOf(4)
        )
    }

    private fun createNsecOnlyIpv4Record(fqdn: String): DnsResourceRecord {
        val nextDomainBytes = encodeDomainName(fqdn)
        val out = ByteArrayOutputStream(nextDomainBytes.size + NSEC_ONLY_IPV4_BITMAP.size)
        out.write(nextDomainBytes)
        out.write(NSEC_ONLY_IPV4_BITMAP)
        return DnsResourceRecord(
            name = fqdn,
            type = TYPE_NSEC,
            recordClass = CLASS_IN_FLUSH,
            ttl = DEFAULT_TTL_SECONDS,
            rdata = out.toByteArray()
        )
    }

    private fun createPtrRecord(serviceName: String, targetName: String): DnsResourceRecord {
        return DnsResourceRecord(
            name = serviceName,
            type = TYPE_PTR,
            // Bản ghi PTR cho dịch vụ dùng chung không bật cờ Cache-Flush (RFC 6762 Section 10.2)
            recordClass = CLASS_IN,
            ttl = DEFAULT_TTL_SECONDS,
            rdata = encodeDomainName(targetName)
        )
    }

    private fun createSrvRecord(instanceName: String, port: Int, targetHostFqdn: String): DnsResourceRecord {
        val targetBytes = encodeDomainName(targetHostFqdn)
        val out = ByteArrayOutputStream(6 + targetBytes.size)
        writeUInt16(out, 0) // Priority = 0
        writeUInt16(out, 0) // Weight = 0
        writeUInt16(out, port.coerceIn(1, 65535))
        out.write(targetBytes)
        return DnsResourceRecord(
            name = instanceName,
            type = TYPE_SRV,
            recordClass = CLASS_IN_FLUSH,
            ttl = DEFAULT_TTL_SECONDS,
            rdata = out.toByteArray()
        )
    }

    private fun createTxtRecord(instanceName: String, entries: List<String>): DnsResourceRecord {
        val out = ByteArrayOutputStream()
        if (entries.isEmpty()) {
            out.write(0)
        } else {
            for (entry in entries) {
                val bytes = entry.toByteArray(Charsets.UTF_8)
                val len = bytes.size.coerceAtMost(255)
                out.write(len)
                out.write(bytes, 0, len)
            }
        }
        return DnsResourceRecord(
            name = instanceName,
            type = TYPE_TXT,
            recordClass = CLASS_IN_FLUSH,
            ttl = DEFAULT_TTL_SECONDS,
            rdata = out.toByteArray()
        )
    }

    private fun serializeDnsMessage(
        id: Int,
        flags: Int,
        questions: List<DnsQuestion>,
        answers: List<DnsResourceRecord>,
        additionals: List<DnsResourceRecord>
    ): ByteArray {
        val out = ByteArrayOutputStream(256)
        writeUInt16(out, id)
        writeUInt16(out, flags)
        writeUInt16(out, questions.size)
        writeUInt16(out, answers.size)
        writeUInt16(out, 0) // nsCount
        writeUInt16(out, additionals.size)

        for (q in questions) {
            out.write(encodeDomainName(q.name))
            writeUInt16(out, q.qType)
            writeUInt16(out, q.qClass)
        }

        for (rr in answers) {
            writeResourceRecord(out, rr)
        }

        for (rr in additionals) {
            writeResourceRecord(out, rr)
        }

        return out.toByteArray()
    }

    private fun writeResourceRecord(out: ByteArrayOutputStream, rr: DnsResourceRecord) {
        out.write(encodeDomainName(rr.name))
        writeUInt16(out, rr.type)
        writeUInt16(out, rr.recordClass)
        writeUInt32(out, rr.ttl.toLong())
        writeUInt16(out, rr.rdata.size)
        out.write(rr.rdata)
    }

    private fun readUInt16(data: ByteArray, offset: Int): Int {
        return ((data[offset].toInt() and 0xFF) shl 8) or
            (data[offset + 1].toInt() and 0xFF)
    }

    private fun writeUInt16(out: ByteArrayOutputStream, value: Int) {
        out.write((value ushr 8) and 0xFF)
        out.write(value and 0xFF)
    }

    private fun writeUInt32(out: ByteArrayOutputStream, value: Long) {
        out.write(((value ushr 24) and 0xFF).toInt())
        out.write(((value ushr 16) and 0xFF).toInt())
        out.write(((value ushr 8) and 0xFF).toInt())
        out.write((value and 0xFF).toInt())
    }
}

/**
 * Bộ phản hồi mDNS đa nhãn (vừa phản hồi hostname riêng `diemdanh-<box>.local` cho từng TV Box,
 * vừa phản hồi `diemdanh.local` trên máy Coordinator được bầu chọn để chống xung đột)
 * kết hợp giữa UDP MulticastSocket cổng `5353` và Android [NsdManager].
 */
class MdnsResponder(
    context: Context,
    hostLabel: String = LanConstants.DEFAULT_MDNS_HOST_LABEL,
    private val httpPort: Int = LanConstants.DEFAULT_HTTP_PORT,
    responderLabels: Set<String> = emptySet(),
    deviceId: String = "",
    deviceName: String = ""
) {
    private val appContext: Context = context.applicationContext

    @Volatile
    private var currentUniqueHostLabel: String

    @Volatile
    private var currentResponderLabels: Set<String>

    @Volatile
    private var currentDeviceId: String

    @Volatile
    private var currentDeviceName: String

    @Volatile
    private var registeredNsdName: String = ""

    private val running = AtomicBoolean(false)
    private val nsdHttpRegistered = AtomicBoolean(false)
    private val nsdDiemdanhRegistered = AtomicBoolean(false)
    private val socketSendLock = Any()
    private val joinedInterfaceNames: MutableSet<String> =
        java.util.Collections.newSetFromMap(ConcurrentHashMap<String, Boolean>())

    @Volatile
    private var defaultGroupJoined: Boolean = false

    @Volatile
    private var multicastLock: WifiManager.MulticastLock? = null

    @Volatile
    private var multicastSocket: MulticastSocket? = null

    @Volatile
    private var receiverThread: Thread? = null

    @Volatile
    private var announceScheduler: ScheduledExecutorService? = null

    @Volatile
    private var nsdHttpRegistrationListener: NsdManager.RegistrationListener? = null

    @Volatile
    private var nsdDiemdanhRegistrationListener: NsdManager.RegistrationListener? = null

    init {
        val cleanUnique = MdnsPacketCodec.normalizeHostLabel(hostLabel)
        currentUniqueHostLabel = cleanUnique
        currentResponderLabels = normalizeResponderSet(cleanUnique, responderLabels)
        currentDeviceId = deviceId.trim()
        currentDeviceName = deviceName.trim()
    }

    companion object {
        private const val MULTICAST_LOCK_TAG = "CardReaderMdnsLock"
        private const val ANNOUNCE_INTERVAL_SECONDS = 45L
        private const val UDP_BUFFER_SIZE = 4096
    }

    /**
     * Cập nhật tập nhãn mDNS động (ví dụ khi đổi tên TV Box hoặc khi vai trò Coordinator `diemdanh.local` thay đổi)
     * mà không cần đóng/mở lại cổng UDP 5353.
     */
    @Synchronized
    fun updateHostConfiguration(
        uniqueHostLabel: String,
        responderLabels: Set<String>,
        deviceId: String = "",
        deviceName: String = ""
    ) {
        val cleanUnique = MdnsPacketCodec.normalizeHostLabel(uniqueHostLabel)
        val normalizedLabels = normalizeResponderSet(cleanUnique, responderLabels)

        currentUniqueHostLabel = cleanUnique
        currentResponderLabels = normalizedLabels
        if (deviceId.isNotBlank()) {
            currentDeviceId = deviceId.trim()
            AppStateHub.deviceId = currentDeviceId
        }
        if (deviceName.isNotBlank()) {
            currentDeviceName = deviceName.trim()
        }

        AppStateHub.uniqueMdnsHostname = "$cleanUnique.local"
        AppStateHub.mdnsHostname = LanConstants.DEFAULT_MDNS_FQDN

        if (!running.get()) return

        val desiredNsdName = computeDistinctNsdServiceName()
        if (desiredNsdName != registeredNsdName) {
            unregisterNsdServiceSafe()
            registerNsdServiceSafe()
        }

        refreshInterfacesAndAnnounce()
    }

    /**
     * Khởi chạy bộ lắng nghe mDNS UDP 5353, phát bản tin quảng bá chủ động và đăng ký song song với [NsdManager].
     */
    @Synchronized
    fun start(): Boolean {
        if (running.get()) return true

        AppStateHub.uniqueMdnsHostname = "$currentUniqueHostLabel.local"
        AppStateHub.mdnsHostname = LanConstants.DEFAULT_MDNS_FQDN
        if (currentDeviceId.isNotBlank()) {
            AppStateHub.deviceId = currentDeviceId
        }

        acquireMulticastLockSafe()
        joinedInterfaceNames.clear()
        defaultGroupJoined = false

        var rawSocketBound = false
        try {
            val socket = MulticastSocket(null).apply {
                reuseAddress = true
                bind(InetSocketAddress(MdnsPacketCodec.MDNS_PORT))
                try {
                    timeToLive = 255
                } catch (_: Throwable) {
                }
            }
            multicastSocket = socket
            rawSocketBound = true
        } catch (e: Throwable) {
            multicastSocket = null
            AppStateHub.log(
                "WARN",
                "Không thể mở cổng UDP 5353 trực tiếp (${e.javaClass.simpleName}), chuyển sang chế độ NsdManager dự phòng."
            )
        }

        val nsdStarted = registerNsdServiceSafe()

        if (!rawSocketBound && !nsdStarted) {
            releaseMulticastLockSafe()
            AppStateHub.updateNetwork { it.copy(mdnsRunning = false) }
            AppStateHub.log("ERROR", "Không thể khởi chạy mDNS Responder lẫn NsdManager.")
            return false
        }

        running.set(true)
        AppStateHub.updateNetwork { it.copy(mdnsRunning = true) }

        if (rawSocketBound) {
            val worker = Thread(
                { runReceiveLoop() },
                "CardReader-mDNS-Receiver"
            ).apply {
                isDaemon = true
            }
            receiverThread = worker
            worker.start()

            val scheduler = Executors.newSingleThreadScheduledExecutor { runnable ->
                Thread(runnable, "CardReader-mDNS-Announcer").apply { isDaemon = true }
            }
            announceScheduler = scheduler

            // Phát Gratuitous Announcement ngay lúc khởi động, nhắc lại sau 2 giây và định kỳ mỗi 45 giây
            scheduler.execute { performJoinAndAnnounceInternal() }
            scheduler.schedule({ performJoinAndAnnounceInternal() }, 2L, TimeUnit.SECONDS)
            scheduler.scheduleWithFixedDelay(
                { performJoinAndAnnounceInternal() },
                ANNOUNCE_INTERVAL_SECONDS,
                ANNOUNCE_INTERVAL_SECONDS,
                TimeUnit.SECONDS
            )
        }

        val activeHostsDesc = currentResponderLabels.joinToString(", ") { "$it.local" }
        AppStateHub.log("INFO", "Đã bật mDNS ($activeHostsDesc) trên cổng $httpPort")
        return true
    }

    /**
     * Dừng hoàn toàn mDNS Responder, giải phóng socket UDP, luồng nền, [NsdManager] và [WifiManager.MulticastLock].
     */
    @Synchronized
    fun stop() {
        val wasRunning = running.getAndSet(false)

        try {
            announceScheduler?.shutdownNow()
        } catch (_: Throwable) {
        }
        announceScheduler = null

        try {
            multicastSocket?.close()
        } catch (_: Throwable) {
        }
        multicastSocket = null

        try {
            receiverThread?.interrupt()
        } catch (_: Throwable) {
        }
        receiverThread = null

        joinedInterfaceNames.clear()
        defaultGroupJoined = false

        unregisterNsdServiceSafe()
        releaseMulticastLockSafe()

        AppStateHub.updateNetwork { it.copy(mdnsRunning = false) }
        if (wasRunning) {
            AppStateHub.log("INFO", "Đã dừng dịch vụ mDNS ($currentUniqueHostLabel.local).")
        }
    }

    /**
     * Kiểm tra mDNS Responder có đang hoạt động hay không.
     */
    fun isRunning(): Boolean {
        if (!running.get()) return false
        val socketAlive = multicastSocket?.let { !it.isClosed } == true
        return socketAlive || nsdHttpRegistered.get() || nsdDiemdanhRegistered.get()
    }

    /**
     * Cập nhật lại danh sách giao diện mạng Multicast và phát bản tin mDNS Announcement chủ động.
     * An toàn khi gọi từ bất kỳ luồng nào (kể cả Main Thread trong Connectivity Callback).
     */
    fun refreshInterfacesAndAnnounce() {
        if (!running.get()) return
        val scheduler = announceScheduler
        if (scheduler != null && !scheduler.isShutdown) {
            try {
                scheduler.execute { performJoinAndAnnounceInternal() }
            } catch (_: Throwable) {
            }
        }
    }

    private fun normalizeResponderSet(cleanUnique: String, rawLabels: Set<String>): Set<String> {
        val result = LinkedHashSet<String>()
        result.add(cleanUnique)
        for (raw in rawLabels) {
            val cleaned = raw.trim().trimEnd('.').lowercase(Locale.ROOT).removeSuffix(".local").trim()
            if (cleaned.isNotEmpty()) {
                result.add(cleaned)
            }
        }
        return result
    }

    private fun computeDistinctNsdServiceName(): String {
        val unique = currentUniqueHostLabel
        if (unique != LanConstants.DEFAULT_MDNS_HOST_LABEL) {
            return unique
        }
        val fallbackId = currentDeviceId.ifBlank { AppStateHub.deviceId }
        val shortId = LanHostIdentity.normalizeDeviceId(fallbackId).take(6)
        return if (shortId.isNotEmpty()) {
            "diemdanh-$shortId"
        } else {
            unique
        }
    }

    private fun runReceiveLoop() {
        val buffer = ByteArray(UDP_BUFFER_SIZE)
        while (running.get() && !Thread.currentThread().isInterrupted) {
            val socket = multicastSocket ?: break
            if (socket.isClosed) break

            val packet = DatagramPacket(buffer, buffer.size)
            try {
                socket.receive(packet)
            } catch (_: Throwable) {
                if (!running.get() || socket.isClosed) break
                continue
            }

            try {
                handleIncomingDatagram(socket, packet)
            } catch (_: Throwable) {
            }
        }
    }

    private fun handleIncomingDatagram(socket: MulticastSocket, packet: DatagramPacket) {
        val senderAddress = packet.address ?: return
        val senderPort = packet.port
        if (packet.length < 12) return

        val parsedQuery = MdnsPacketCodec.parseQuery(packet.data, packet.length) ?: return
        val ipv4Bytes = NetworkUtils.selectBestIpv4BytesForPeer(senderAddress) ?: return

        val primaryLabel = currentUniqueHostLabel
        val extraLabels = currentResponderLabels
        val devId = currentDeviceId
        val devName = currentDeviceName

        val responseBytes = MdnsPacketCodec.buildResponseIfMatching(
            queryBytes = packet.data,
            queryLength = packet.length,
            hostLabel = primaryLabel,
            httpPort = httpPort,
            ipv4Address = ipv4Bytes,
            sourcePort = senderPort,
            additionalHostLabels = extraLabels,
            deviceId = devId,
            deviceName = devName
        ) ?: return

        // Gửi phản hồi unicast trực tiếp nếu truy vấn từ cổng legacy (!= 5353) hoặc có bật cờ QU
        if (senderPort != MdnsPacketCodec.MDNS_PORT || parsedQuery.unicastResponseRequested) {
            sendUnicastSafe(socket, responseBytes, senderAddress, senderPort)
        }

        // Với truy vấn mDNS tiêu chuẩn trên cổng 5353, luôn phát phản hồi multicast tới 224.0.0.251:5353
        if (senderPort == MdnsPacketCodec.MDNS_PORT) {
            sendMulticastResponseAcrossInterfaces(
                socket = socket,
                queryPacket = packet,
                parsedQuery = parsedQuery,
                primaryLabel = primaryLabel,
                extraLabels = extraLabels,
                devId = devId,
                devName = devName
            )
        }
    }

    private fun sendMulticastResponseAcrossInterfaces(
        socket: MulticastSocket,
        queryPacket: DatagramPacket,
        parsedQuery: DnsQueryPacket,
        primaryLabel: String,
        extraLabels: Set<String>,
        devId: String,
        devName: String
    ) {
        val groupAddress = try {
            InetAddress.getByName(MdnsPacketCodec.MDNS_GROUP_IPV4)
        } catch (_: Throwable) {
            return
        }

        val activeInterfaces = NetworkUtils.getActiveNetworkInterfacesForMulticast()
        var sentOnAnyInterface = false

        for (nif in activeInterfaces) {
            val ifaceIp = NetworkUtils.getPrimaryIpv4BytesOfInterface(nif) ?: continue
            val payload = MdnsPacketCodec.buildResponseIfMatching(
                queryBytes = queryPacket.data,
                queryLength = queryPacket.length,
                hostLabel = primaryLabel,
                httpPort = httpPort,
                ipv4Address = ifaceIp,
                sourcePort = MdnsPacketCodec.MDNS_PORT,
                additionalHostLabels = extraLabels,
                deviceId = devId,
                deviceName = devName
            ) ?: continue

            val outPacket = DatagramPacket(payload, payload.size, groupAddress, MdnsPacketCodec.MDNS_PORT)
            if (sendOnInterfaceSafe(socket, nif, outPacket)) {
                sentOnAnyInterface = true
            }
        }

        if (!sentOnAnyInterface && parsedQuery.questions.isNotEmpty()) {
            val fallbackIp = NetworkUtils.selectBestIpv4BytesForPeer(queryPacket.address) ?: return
            val payload = MdnsPacketCodec.buildResponseIfMatching(
                queryBytes = queryPacket.data,
                queryLength = queryPacket.length,
                hostLabel = primaryLabel,
                httpPort = httpPort,
                ipv4Address = fallbackIp,
                sourcePort = MdnsPacketCodec.MDNS_PORT,
                additionalHostLabels = extraLabels,
                deviceId = devId,
                deviceName = devName
            ) ?: return
            val outPacket = DatagramPacket(payload, payload.size, groupAddress, MdnsPacketCodec.MDNS_PORT)
            synchronized(socketSendLock) {
                try {
                    socket.send(outPacket)
                } catch (_: Throwable) {
                }
            }
        }
    }

    private fun performJoinAndAnnounceInternal() {
        if (!running.get()) return
        val socket = multicastSocket ?: return
        if (socket.isClosed) return

        val groupAddress = try {
            InetAddress.getByName(MdnsPacketCodec.MDNS_GROUP_IPV4)
        } catch (_: Throwable) {
            return
        }
        val groupSocketAddr = InetSocketAddress(groupAddress, MdnsPacketCodec.MDNS_PORT)
        val activeInterfaces = NetworkUtils.getActiveNetworkInterfacesForMulticast()

        if (activeInterfaces.isNotEmpty()) {
            for (nif in activeInterfaces) {
                val ifaceName = nif.name.orEmpty()
                if (ifaceName.isNotEmpty() && !joinedInterfaceNames.contains(ifaceName)) {
                    try {
                        socket.joinGroup(groupSocketAddr, nif)
                        joinedInterfaceNames.add(ifaceName)
                    } catch (_: Throwable) {
                    }
                }
            }
        } else if (!defaultGroupJoined) {
            try {
                @Suppress("DEPRECATION")
                socket.joinGroup(groupAddress)
                defaultGroupJoined = true
            } catch (_: Throwable) {
            }
        }

        val primaryLabel = currentUniqueHostLabel
        val extraLabels = currentResponderLabels
        val devId = currentDeviceId
        val devName = currentDeviceName

        // Phát bản tin Gratuitous Announcement trên từng giao diện LAN đang hoạt động
        var announced = false
        for (nif in activeInterfaces) {
            val ipv4 = NetworkUtils.getPrimaryIpv4BytesOfInterface(nif) ?: continue
            val announcement = MdnsPacketCodec.buildAnnouncementPacket(
                hostLabel = primaryLabel,
                httpPort = httpPort,
                ipv4Address = ipv4,
                additionalHostLabels = extraLabels,
                deviceId = devId,
                deviceName = devName
            )
            val packet = DatagramPacket(announcement, announcement.size, groupAddress, MdnsPacketCodec.MDNS_PORT)
            if (sendOnInterfaceSafe(socket, nif, packet)) {
                announced = true
            }
        }

        if (!announced) {
            val firstIpStr = NetworkUtils.getLanIpv4Addresses().firstOrNull() ?: return
            val ipv4 = NetworkUtils.ipv4StringToBytes(firstIpStr) ?: return
            val announcement = MdnsPacketCodec.buildAnnouncementPacket(
                hostLabel = primaryLabel,
                httpPort = httpPort,
                ipv4Address = ipv4,
                additionalHostLabels = extraLabels,
                deviceId = devId,
                deviceName = devName
            )
            val packet = DatagramPacket(announcement, announcement.size, groupAddress, MdnsPacketCodec.MDNS_PORT)
            synchronized(socketSendLock) {
                try {
                    socket.send(packet)
                } catch (_: Throwable) {
                }
            }
        }
    }

    private fun sendOnInterfaceSafe(
        socket: MulticastSocket,
        nif: NetworkInterface,
        packet: DatagramPacket
    ): Boolean {
        synchronized(socketSendLock) {
            return try {
                try {
                    socket.networkInterface = nif
                } catch (_: Throwable) {
                }
                socket.send(packet)
                true
            } catch (_: Throwable) {
                false
            }
        }
    }

    private fun sendUnicastSafe(
        socket: MulticastSocket,
        payload: ByteArray,
        targetAddress: InetAddress,
        targetPort: Int
    ) {
        val packet = DatagramPacket(payload, payload.size, targetAddress, targetPort)
        synchronized(socketSendLock) {
            try {
                socket.send(packet)
            } catch (_: Throwable) {
            }
        }
    }

    private fun acquireMulticastLockSafe() {
        try {
            val wifiManager = appContext.getSystemService(Context.WIFI_SERVICE) as? WifiManager ?: return
            val lock = multicastLock ?: wifiManager.createMulticastLock(MULTICAST_LOCK_TAG).apply {
                setReferenceCounted(false)
            }
            if (!lock.isHeld) {
                lock.acquire()
            }
            multicastLock = lock
        } catch (_: Throwable) {
        }
    }

    private fun releaseMulticastLockSafe() {
        try {
            val lock = multicastLock
            if (lock != null && lock.isHeld) {
                lock.release()
            }
        } catch (_: Throwable) {
        } finally {
            multicastLock = null
        }
    }

    private fun registerNsdServiceSafe(): Boolean {
        val nsdManager = try {
            appContext.getSystemService(Context.NSD_SERVICE) as? NsdManager
        } catch (_: Throwable) {
            null
        } ?: return false

        val distinctServiceName = computeDistinctNsdServiceName()
        registeredNsdName = distinctServiceName
        val devId = currentDeviceId.ifBlank { AppStateHub.deviceId }

        var anyRegistered = false

        // 1. Đăng ký _http._tcp. với tên riêng từng TV Box để không xung đột trên NsdManager
        try {
            val httpInfo = NsdServiceInfo().apply {
                serviceName = distinctServiceName
                serviceType = "_http._tcp."
                port = httpPort
                attachTxtAttributesSafe(this, devId)
            }
            val httpListener = createRegistrationListener(nsdHttpRegistered)
            nsdHttpRegistrationListener = httpListener
            nsdManager.registerService(httpInfo, NsdManager.PROTOCOL_DNS_SD, httpListener)
            nsdHttpRegistered.set(true)
            anyRegistered = true
        } catch (_: Throwable) {
            nsdHttpRegistrationListener = null
            nsdHttpRegistered.set(false)
        }

        // 2. Đăng ký song song _diemdanh._tcp. để các TV Box lân cận lọc tức thì dịch vụ CardReader
        try {
            val diemdanhInfo = NsdServiceInfo().apply {
                serviceName = distinctServiceName
                serviceType = "_diemdanh._tcp."
                port = httpPort
                attachTxtAttributesSafe(this, devId)
            }
            val diemdanhListener = createRegistrationListener(nsdDiemdanhRegistered)
            nsdDiemdanhRegistrationListener = diemdanhListener
            nsdManager.registerService(diemdanhInfo, NsdManager.PROTOCOL_DNS_SD, diemdanhListener)
            nsdDiemdanhRegistered.set(true)
            anyRegistered = true
        } catch (_: Throwable) {
            nsdDiemdanhRegistrationListener = null
            nsdDiemdanhRegistered.set(false)
        }

        return anyRegistered
    }

    private fun attachTxtAttributesSafe(serviceInfo: NsdServiceInfo, devId: String) {
        try {
            serviceInfo.setAttribute("path", "/")
            serviceInfo.setAttribute("app", "CardReader")
            if (devId.isNotBlank()) {
                serviceInfo.setAttribute("id", devId.trim())
            }
        } catch (_: Throwable) {
        }
    }

    private fun createRegistrationListener(flag: AtomicBoolean): NsdManager.RegistrationListener {
        return object : NsdManager.RegistrationListener {
            override fun onServiceRegistered(info: NsdServiceInfo?) {
                flag.set(true)
            }

            override fun onRegistrationFailed(info: NsdServiceInfo?, errorCode: Int) {
                flag.set(false)
            }

            override fun onServiceUnregistered(info: NsdServiceInfo?) {
                flag.set(false)
            }

            override fun onUnregistrationFailed(info: NsdServiceInfo?, errorCode: Int) {
            }
        }
    }

    private fun unregisterNsdServiceSafe() {
        val nsdManager = try {
            appContext.getSystemService(Context.NSD_SERVICE) as? NsdManager
        } catch (_: Throwable) {
            null
        }

        val httpListener = nsdHttpRegistrationListener
        nsdHttpRegistrationListener = null
        nsdHttpRegistered.set(false)
        if (httpListener != null) {
            try {
                nsdManager?.unregisterService(httpListener)
            } catch (_: Throwable) {
            }
        }

        val diemdanhListener = nsdDiemdanhRegistrationListener
        nsdDiemdanhRegistrationListener = null
        nsdDiemdanhRegistered.set(false)
        if (diemdanhListener != null) {
            try {
                nsdManager?.unregisterService(diemdanhListener)
            } catch (_: Throwable) {
            }
        }

        registeredNsdName = ""
    }
}
