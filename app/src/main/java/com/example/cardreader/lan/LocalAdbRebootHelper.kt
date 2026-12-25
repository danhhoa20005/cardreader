package com.example.cardreader.lan

import android.content.Context
import android.os.Build
import android.util.Base64
import java.io.ByteArrayOutputStream
import java.io.EOFException
import java.io.InputStream
import java.math.BigInteger
import java.net.Inet4Address
import java.net.InetSocketAddress
import java.net.NetworkInterface
import java.net.Socket
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.security.KeyFactory
import java.security.KeyPair
import java.security.KeyPairGenerator
import java.security.PrivateKey
import java.security.Signature
import java.security.interfaces.RSAPublicKey
import java.security.spec.PKCS8EncodedKeySpec
import java.security.spec.X509EncodedKeySpec

/**
 * Cầu nối ADB phần cứng cục bộ chuẩn AOSP (`127.0.0.1:5555` / `5556` / LAN IP):
 * 1. Bắt tay đủ 3 bước `ADB_AUTH_TOKEN` -> `ADB_AUTH_SIGNATURE` -> `ADB_AUTH_RSAPUBLICKEY` (cấu trúc 524 byte chuẩn `libcrypto_utils` AOSP).
 * 2. Xuất chuỗi khóa `adbkey.pub` chuẩn Android để tự ủy quyền vào `/data/misc/adb/adb_keys` khi có Root.
 * 3. Thực thi cả `OPEN("reboot:\0")` lẫn `OPEN("shell:<cmd>\0")` để tự chạy toàn bộ kịch bản mở khóa quyền TV Box ngay trong App mà không cần máy tính!
 */
internal object LocalAdbRebootHelper {

    private val CANDIDATE_PORTS = intArrayOf(5555, 5556)
    private const val A_CNXN = 0x4e584e43
    private const val A_AUTH = 0x48545541
    private const val A_OPEN = 0x4e45504f
    private const val A_OKAY = 0x59414b4f
    private const val A_WRTE = 0x45545257
    private const val A_CLSE = 0x45534c43

    private const val ADB_VERSION = 0x01000000
    private const val ADB_MAXDATA = 4096
    private const val ADB_AUTH_TOKEN = 1
    private const val ADB_AUTH_SIGNATURE = 2
    private const val ADB_AUTH_RSAPUBLICKEY = 3

    private const val KEY_PREFS = "cardreader_local_adb_key"
    private const val PREF_PRIV = "rsa_priv_b64"
    private const val PREF_PUB = "rsa_pub_b64"

    private val SHA1_DIGEST_INFO_PREFIX = byteArrayOf(
        0x30, 0x21, 0x30, 0x09, 0x06, 0x05, 0x2b, 0x0e,
        0x03, 0x02, 0x1a, 0x05, 0x00, 0x04, 0x14,
    )

    internal data class AdbPacket(
        val command: Int,
        val arg0: Int,
        val arg1: Int,
        val payload: ByteArray,
    )

    private fun candidateEndpoints(): List<Pair<String, Int>> {
        val hosts = LinkedHashSet<String>()
        hosts.add("127.0.0.1")
        runCatching {
            val ifaces = NetworkInterface.getNetworkInterfaces()
            while (ifaces != null && ifaces.hasMoreElements()) {
                val nif = ifaces.nextElement()
                if (!nif.isUp || nif.isLoopback) continue
                val addrs = nif.inetAddresses
                while (addrs.hasMoreElements()) {
                    val a = addrs.nextElement()
                    if (a is Inet4Address && !a.isLoopbackAddress) {
                        a.hostAddress?.takeIf { it.isNotBlank() }?.let(hosts::add)
                    }
                }
            }
        }
        val list = ArrayList<Pair<String, Int>>(hosts.size * CANDIDATE_PORTS.size)
        for (h in hosts) {
            for (p in CANDIDATE_PORTS) {
                list.add(h to p)
            }
        }
        return list
    }

    fun isPortOpen(timeoutMs: Int = 180): Boolean {
        for ((h, p) in candidateEndpoints()) {
            val ok = runCatching {
                Socket().use { s ->
                    s.connect(InetSocketAddress(h, p), timeoutMs)
                    true
                }
            }.getOrDefault(false)
            if (ok) return true
        }
        return false
    }

    fun getAndroidAdbPublicKeyLine(context: Context): String? = runCatching {
        val kp = loadOrCreateKeyPair(context)
        val rsaPub = kp.public as? RSAPublicKey ?: return null
        encodeAndroidRsaPublicKeyLine(rsaPub, "cardreader@tvbox")
    }.getOrNull()

    internal fun encodeAndroidRsaPublicKeyBytes(pub: RSAPublicKey): ByteArray {
        val wordCount = 64
        val two32 = BigInteger.ONE.shiftLeft(32)
        val n = pub.modulus
        val n0 = n.mod(two32)
        val n0inv = two32.subtract(n0.modInverse(two32)).mod(two32).toLong() and 0xFFFFFFFFL
        val r = BigInteger.ONE.shiftLeft(2048)
        val rr = r.multiply(r).mod(n)

        val buf = ByteBuffer.allocate(4 + 4 + wordCount * 4 + wordCount * 4 + 4).order(ByteOrder.LITTLE_ENDIAN)
        buf.putInt(wordCount)
        buf.putInt(n0inv.toInt())
        var tmpN = n
        for (i in 0 until wordCount) {
            buf.putInt(tmpN.and(BigInteger.valueOf(0xFFFFFFFFL)).toInt())
            tmpN = tmpN.shiftRight(32)
        }
        var tmpRr = rr
        for (i in 0 until wordCount) {
            buf.putInt(tmpRr.and(BigInteger.valueOf(0xFFFFFFFFL)).toInt())
            tmpRr = tmpRr.shiftRight(32)
        }
        buf.putInt(pub.publicExponent.toInt())
        return buf.array()
    }

    private const val B64_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/"

    private fun encodeBase64NoWrap(bytes: ByteArray): String {
        val androidEncoded = runCatching { Base64.encodeToString(bytes, Base64.NO_WRAP) }.getOrNull()
        if (!androidEncoded.isNullOrEmpty()) return androidEncoded
        val sb = StringBuilder(((bytes.size + 2) / 3) * 4)
        var i = 0
        while (i < bytes.size) {
            val b0 = bytes[i].toInt() and 0xFF
            val b1 = if (i + 1 < bytes.size) bytes[i + 1].toInt() and 0xFF else 0
            val b2 = if (i + 2 < bytes.size) bytes[i + 2].toInt() and 0xFF else 0
            val triple = (b0 shl 16) or (b1 shl 8) or b2
            sb.append(B64_ALPHABET[(triple ushr 18) and 0x3F])
            sb.append(B64_ALPHABET[(triple ushr 12) and 0x3F])
            sb.append(if (i + 1 < bytes.size) B64_ALPHABET[(triple ushr 6) and 0x3F] else '=')
            sb.append(if (i + 2 < bytes.size) B64_ALPHABET[triple and 0x3F] else '=')
            i += 3
        }
        return sb.toString()
    }

    internal fun encodeAndroidRsaPublicKeyLine(pub: RSAPublicKey, comment: String = "cardreader@tvbox"): String {
        val b64 = encodeBase64NoWrap(encodeAndroidRsaPublicKeyBytes(pub))
        return "$b64 $comment"
    }

    private fun openAuthenticatedSession(
        context: Context,
        host: String,
        port: Int,
        allowInteractivePrompt: Boolean,
    ): Socket? = runCatching {
        val sock = Socket()
        try {
            sock.tcpNoDelay = true
            sock.soTimeout = if (allowInteractivePrompt) 14_000 else 2_400
            sock.connect(InetSocketAddress(host, port), 450)
            val out = sock.getOutputStream()
            val input = sock.getInputStream()

            out.write(buildAdbMessage(A_CNXN, ADB_VERSION, ADB_MAXDATA, "host::\u0000".toByteArray(Charsets.US_ASCII)))
            out.flush()

            var pkt = readAdbPacket(input) ?: run { sock.close(); return null }
            if (pkt.command == A_AUTH && pkt.arg0 == ADB_AUTH_TOKEN) {
                val kp = loadOrCreateKeyPair(context)
                val sig = signAdbAuthToken(kp.private, pkt.payload)
                out.write(buildAdbMessage(A_AUTH, ADB_AUTH_SIGNATURE, 0, sig))
                out.flush()
                pkt = readAdbPacket(input) ?: run { sock.close(); return null }

                if (pkt.command == A_AUTH && pkt.arg0 == ADB_AUTH_TOKEN) {
                    val rsaPub = kp.public as? RSAPublicKey
                    if (rsaPub != null) {
                        val pubPayload = (encodeAndroidRsaPublicKeyLine(rsaPub) + "\u0000").toByteArray(Charsets.US_ASCII)
                        out.write(buildAdbMessage(A_AUTH, ADB_AUTH_RSAPUBLICKEY, 0, pubPayload))
                        out.flush()
                        sock.soTimeout = if (allowInteractivePrompt) 15_000 else 2_200
                        pkt = readAdbPacket(input) ?: run { sock.close(); return null }
                    }
                }
            }

            if (pkt.command != A_CNXN) {
                sock.close()
                return null
            }
            sock
        } catch (t: Throwable) {
            runCatching { sock.close() }
            throw t
        }
    }.getOrNull()

    fun tryRunShellCommand(
        context: Context,
        shellCommand: String,
        allowInteractivePrompt: Boolean = false,
    ): Pair<Boolean, String> {
        for ((host, port) in candidateEndpoints()) {
            val sock = openAuthenticatedSession(context, host, port, allowInteractivePrompt) ?: continue
            val result = runCatching {
                sock.use { s ->
                    s.soTimeout = 6_000
                    val out = s.getOutputStream()
                    val input = s.getInputStream()
                    out.write(buildAdbMessage(A_OPEN, 1, 0, "shell:$shellCommand\u0000".toByteArray(Charsets.UTF_8)))
                    out.flush()
                    val collected = ByteArrayOutputStream()
                    var remoteId = 0
                    var gotOkay = false
                    var loops = 0
                    while (loops < 32) {
                        loops++
                        val pkt = runCatching { readAdbPacket(input) }.getOrNull() ?: break
                        when (pkt.command) {
                            A_OKAY -> {
                                gotOkay = true
                                remoteId = pkt.arg0
                            }
                            A_WRTE -> {
                                gotOkay = true
                                remoteId = pkt.arg0
                                if (pkt.payload.isNotEmpty() && collected.size() < 16_384) {
                                    collected.write(pkt.payload)
                                }
                                out.write(buildAdbMessage(A_OKAY, 1, remoteId, ByteArray(0)))
                                out.flush()
                            }
                            A_CLSE -> {
                                out.write(buildAdbMessage(A_CLSE, 1, pkt.arg0, ByteArray(0)))
                                out.flush()
                                break
                            }
                        }
                    }
                    gotOkay to collected.toString("UTF-8").trim()
                }
            }.getOrNull()
            if (result != null && result.first) return result
        }
        return false to ""
    }

    fun tryHardwareReboot(context: Context, allowInteractivePrompt: Boolean = false): Boolean {
        for ((host, port) in candidateEndpoints()) {
            val sock = openAuthenticatedSession(context, host, port, allowInteractivePrompt) ?: continue
            val ok = runCatching {
                sock.use { s ->
                    s.soTimeout = 2_500
                    val out = s.getOutputStream()
                    val input = s.getInputStream()
                    out.write(buildAdbMessage(A_OPEN, 1, 0, "reboot:\u0000".toByteArray(Charsets.US_ASCII)))
                    out.flush()
                    val reply = runCatching { readAdbPacket(input) }.getOrNull()
                    reply == null || reply.command == A_OKAY || reply.command == A_CLSE
                }
            }.getOrDefault(false)
            if (ok) {
                runCatching {
                    tryRunShellCommand(
                        context,
                        "/system/bin/sync; setprop sys.powerctl reboot; svc power reboot; /system/bin/toybox reboot -f; reboot",
                        allowInteractivePrompt = false,
                    )
                }
                return true
            }
        }
        return false
    }

    internal fun buildAdbMessage(command: Int, arg0: Int, arg1: Int, payload: ByteArray): ByteArray {
        var checksum = 0
        for (b in payload) {
            checksum += (b.toInt() and 0xFF)
        }
        val buf = ByteBuffer.allocate(24 + payload.size).order(ByteOrder.LITTLE_ENDIAN)
        buf.putInt(command)
        buf.putInt(arg0)
        buf.putInt(arg1)
        buf.putInt(payload.size)
        buf.putInt(checksum)
        buf.putInt(command.inv())
        if (payload.isNotEmpty()) {
            buf.put(payload)
        }
        return buf.array()
    }

    internal fun readAdbPacket(input: InputStream): AdbPacket? {
        val header = readExact(input, 24) ?: return null
        val bb = ByteBuffer.wrap(header).order(ByteOrder.LITTLE_ENDIAN)
        val cmd = bb.int
        val arg0 = bb.int
        val arg1 = bb.int
        val len = bb.int
        bb.int
        val magic = bb.int
        if (magic != cmd.inv() || len < 0 || len > 262_144) return null
        val payload = if (len > 0) (readExact(input, len) ?: return null) else ByteArray(0)
        return AdbPacket(cmd, arg0, arg1, payload)
    }

    internal fun signAdbAuthToken(privateKey: PrivateKey, token20: ByteArray): ByteArray {
        val toSign = ByteArray(SHA1_DIGEST_INFO_PREFIX.size + token20.size)
        System.arraycopy(SHA1_DIGEST_INFO_PREFIX, 0, toSign, 0, SHA1_DIGEST_INFO_PREFIX.size)
        System.arraycopy(token20, 0, toSign, SHA1_DIGEST_INFO_PREFIX.size, token20.size)
        val sig = Signature.getInstance("NONEwithRSA")
        sig.initSign(privateKey)
        sig.update(toSign)
        return sig.sign()
    }

    private fun readExact(input: InputStream, count: Int): ByteArray? {
        val out = ByteArray(count)
        var off = 0
        while (off < count) {
            val r = input.read(out, off, count - off)
            if (r < 0) {
                if (off == 0) return null
                throw EOFException("Unexpected EOF reading ADB packet")
            }
            off += r
        }
        return out
    }

    private fun loadOrCreateKeyPair(context: Context): KeyPair {
        val storageCtx = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
            runCatching { context.applicationContext.createDeviceProtectedStorageContext() }.getOrNull() ?: context.applicationContext
        } else {
            context.applicationContext
        }
        val prefs = storageCtx.getSharedPreferences(KEY_PREFS, Context.MODE_PRIVATE)
        val privB64 = prefs.getString(PREF_PRIV, null)
        val pubB64 = prefs.getString(PREF_PUB, null)
        if (!privB64.isNullOrBlank() && !pubB64.isNullOrBlank()) {
            runCatching {
                val kf = KeyFactory.getInstance("RSA")
                val priv = kf.generatePrivate(PKCS8EncodedKeySpec(Base64.decode(privB64, Base64.DEFAULT)))
                val pub = kf.generatePublic(X509EncodedKeySpec(Base64.decode(pubB64, Base64.DEFAULT)))
                return KeyPair(pub, priv)
            }
        }
        val kpg = KeyPairGenerator.getInstance("RSA").apply { initialize(2048) }
        val generated = kpg.generateKeyPair()
        runCatching {
            prefs.edit()
                .putString(PREF_PRIV, Base64.encodeToString(generated.private.encoded, Base64.NO_WRAP))
                .putString(PREF_PUB, Base64.encodeToString(generated.public.encoded, Base64.NO_WRAP))
                .apply()
        }
        return generated
    }
}
