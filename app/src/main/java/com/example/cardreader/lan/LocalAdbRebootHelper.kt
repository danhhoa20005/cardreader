package com.example.cardreader.lan

import android.content.Context
import android.os.Build
import android.util.Base64
import java.io.EOFException
import java.io.InputStream
import java.net.InetSocketAddress
import java.net.Socket
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.security.KeyFactory
import java.security.KeyPair
import java.security.KeyPairGenerator
import java.security.PrivateKey
import java.security.Signature
import java.security.spec.PKCS8EncodedKeySpec
import java.security.spec.X509EncodedKeySpec

/**
 * Giao thức ADB cục bộ chuẩn AOSP (`127.0.0.1:5555` -> `OPEN("reboot:\0")`):
 * Cho phép khởi động lại nguồn phần cứng thật 100% trên các dòng Android TV Box mở sẵn Network ADB
 * (`ro.adb.secure=0` trên Allwinner HL2.0 Z3 / Rockchip / Amlogic hoặc đã bật qua script cài đặt 1 lần).
 */
internal object LocalAdbRebootHelper {

    private const val ADB_PORT = 5555
    private const val A_CNXN = 0x4e584e43
    private const val A_AUTH = 0x48545541
    private const val A_OPEN = 0x4e45504f
    private const val A_OKAY = 0x59414b4f
    private const val A_CLSE = 0x45534c43

    private const val ADB_VERSION = 0x01000000
    private const val ADB_MAXDATA = 4096
    private const val ADB_AUTH_TOKEN = 1
    private const val ADB_AUTH_SIGNATURE = 2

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

    fun isPortOpen(host: String = "127.0.0.1", port: Int = ADB_PORT, timeoutMs: Int = 220): Boolean = runCatching {
        Socket().use { s ->
            s.connect(InetSocketAddress(host, port), timeoutMs)
            true
        }
    }.getOrDefault(false)

    fun tryHardwareReboot(context: Context, host: String = "127.0.0.1", port: Int = ADB_PORT): Boolean = runCatching {
        Socket().use { sock ->
            sock.tcpNoDelay = true
            sock.soTimeout = 2_200
            sock.connect(InetSocketAddress(host, port), 450)
            val out = sock.getOutputStream()
            val input = sock.getInputStream()

            out.write(buildAdbMessage(A_CNXN, ADB_VERSION, ADB_MAXDATA, "host::\u0000".toByteArray(Charsets.US_ASCII)))
            out.flush()

            var pkt = readAdbPacket(input) ?: return false
            if (pkt.command == A_AUTH && pkt.arg0 == ADB_AUTH_TOKEN) {
                val kp = loadOrCreateKeyPair(context)
                val sig = signAdbAuthToken(kp.private, pkt.payload)
                out.write(buildAdbMessage(A_AUTH, ADB_AUTH_SIGNATURE, 0, sig))
                out.flush()
                pkt = readAdbPacket(input) ?: return false
            }

            if (pkt.command != A_CNXN) {
                return false
            }

            out.write(buildAdbMessage(A_OPEN, 1, 0, "reboot:\u0000".toByteArray(Charsets.US_ASCII)))
            out.flush()
            val reply = runCatching { readAdbPacket(input) }.getOrNull()
            reply == null || reply.command == A_OKAY || reply.command == A_CLSE
        }
    }.getOrDefault(false)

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
