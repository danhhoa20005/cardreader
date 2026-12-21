package com.example.cardreader.lan

import android.os.Build
import java.io.ByteArrayInputStream
import java.io.IOException
import java.net.HttpURLConnection
import java.net.Inet4Address
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.Socket
import java.security.KeyStore
import java.security.SecureRandom
import java.security.cert.CertificateException
import java.security.cert.CertificateFactory
import java.security.cert.X509Certificate
import javax.net.ssl.HttpsURLConnection
import javax.net.ssl.SNIHostName
import javax.net.ssl.SSLContext
import javax.net.ssl.SSLPeerUnverifiedException
import javax.net.ssl.SSLSocket
import javax.net.ssl.SSLSocketFactory
import javax.net.ssl.TrustManager
import javax.net.ssl.TrustManagerFactory
import javax.net.ssl.X509TrustManager

/**
 * Tiện ích tương thích TLS / HTTPS / WSS toàn diện cho mọi dòng Android TV Box (từ Android 6.0 API 23 đến Android 15):
 * 1. Bổ sung chứng chỉ gốc chính thức Let's Encrypt `ISRG Root X1` kết hợp với System CA Store,
 *    khắc phục triệt để lỗi SSL trên các dòng Android TV Box 6.0–7.1.1 (TX3 Mini, X96 Mini, MXQ Pro) khi gọi
 *    `dontrahs.com`, `diemdanhhs.com`, `paluzz.com` và Cloudflare Tunnel.
 * 2. Bật đầy đủ TLS SNI (`SNIHostName` + Conscrypt `setHostname`) và xác minh tên miền HTTPS chuẩn RFC
 *    trên kết nối `SSLSocket` WebSocket (`wss://`) — bắt buộc khi đi qua Cloudflare Tunnel.
 * 3. Ưu tiên kết nối TCP theo địa chỉ IPv4 trước IPv6 để không bị treo 4 giây trên các Router nhà mạng cấp IPv6 lỗi.
 */
object TlsCompatHelper {

    private const val ISRG_ROOT_X1_PEM =
        "-----BEGIN CERTIFICATE-----\n" +
            "MIIFazCCA1OgAwIBAgIRAIIQz7DSQONZRGPgu2OCiwAwDQYJKoZIhvcNAQELBQAw\n" +
            "TzELMAkGA1UEBhMCVVMxKTAnBgNVBAoTIEludGVybmV0IFNlY3VyaXR5IFJlc2Vh\n" +
            "cmNoIEdyb3VwMRUwEwYDVQQDEwxJU1JHIFJvb3QgWDEwHhcNMTUwNjA0MTEwNDM4\n" +
            "WhcNMzUwNjA0MTEwNDM4WjBPMQswCQYDVQQGEwJVUzEpMCcGA1UEChMgSW50ZXJu\n" +
            "ZXQgU2VjdXJpdHkgUmVzZWFyY2ggR3JvdXAxFTATBgNVBAMTDElTUkcgUm9vdCBY\n" +
            "MTCCAiIwDQYJKoZIhvcNAQEBBQADggIPADCCAgoCggIBAK3oJHP0FDfzm54rVygc\n" +
            "h77ct984kIxuPOZXoHj3dcKi/vVqbvYATyjb3miGbESTtrFj/RQSa78f0uoxmyF+\n" +
            "0TM8ukj13Xnfs7j/EvEhmkvBioZxaUpmZmyPfjxwv60pIgbz5MDmgK7iS4+3mX6U\n" +
            "A5/TR5d8mUgjU+g4rk8Kb4Mu0UlXjIB0ttov0DiNewNwIRt18jA8+o+u3dpjq+sW\n" +
            "T8KOEUt+zwvo/7V3LvSye0rgTBIlDHCNAymg4VMk7BPZ7hm/ELNKjD+Jo2FR3qyH\n" +
            "B5T0Y3HsLuJvW5iB4YlcNHlsdu87kGJ55tukmi8mxdAQ4Q7e2RCOFvu396j3x+UC\n" +
            "B5iPNgiV5+I3lg02dZ77DnKxHZu8A/lJBdiB3QW0KtZB6awBdpUKD9jf1b0SHzUv\n" +
            "KBds0pjBqAlkd25HN7rOrFleaJ1/ctaJxQZBKT5ZPt0m9STJEadao0xAH0ahmbWn\n" +
            "OlFuhjuefXKnEgV4We0+UXgVCwOPjdAvBbI+e0ocS3MFEvzG6uBQE3xDk3SzynTn\n" +
            "jh8BCNAw1FtxNrQHusEwMFxIt4I7mKZ9YIqioymCzLq9gwQbooMDQaHWBfEbwrbw\n" +
            "qHyGO0aoSCqI3Haadr8faqU9GY/rOPNk3sgrDQoo//fb4hVC1CLQJ13hef4Y53CI\n" +
            "rU7m2Ys6xt0nUW7/vGT1M0NPAgMBAAGjQjBAMA4GA1UdDwEB/wQEAwIBBjAPBgNV\n" +
            "HRMBAf8EBTADAQH/MB0GA1UdDgQWBBR5tFnme7bl5AFzgAiIyBpY9umbbjANBgkq\n" +
            "hkiG9w0BAQsFAAOCAgEAVR9YqbyyqFDQDLHYGmkgJykIrGF1XIpu+ILlaS/V9lZL\n" +
            "ubhzEFnTIZd+50xx+7LSYK05qAvqFyFWhfFQDlnrzuBZ6brJFe+GnY+EgPbk6ZGQ\n" +
            "3BebYhtF8GaV0nxvwuo77x/Py9auJ/GpsMiu/X1+mvoiBOv/2X/qkSsisRcOj/KK\n" +
            "NFtY2PwByVS5uCbMiogziUwthDyC3+6WVwW6LLv3xLfHTjuCvjHIInNzktHCgKQ5\n" +
            "ORAzI4JMPJ+GslWYHb4phowim57iaztXOoJwTdwJx4nLCgdNbOhdjsnvzqvHu7Ur\n" +
            "TkXWStAmzOVyyghqpZXjFaH3pO3JLF+l+/+sKAIuvtd7u+Nxe5AW0wdeRlN8NwdC\n" +
            "jNPElpzVmbUq4JUagEiuTDkHzsxHpFKVK7q4+63SM1N95R1NbdWhscdCb+ZAJzVc\n" +
            "oyi3B43njTOQ5yOf+1CceWxG1bQVs5ZufpsMljq4Ui0/1lvh+wjChP4kqKOJ2qxq\n" +
            "4RgqsahDYVvTH9w7jXbyLeiNdd8XM2w9U/t7y0Ff/9yi0GE44Za4rF2LN9d11TPA\n" +
            "mRGunUHBcnWEvgJBQl9nJEiU0Zsnvgc/ubhPgXRR4Xq37Z0j4r7g1SgEEzwxA57d\n" +
            "emyPxgcYxn/eR44/KJ4EBs+lVDR3veyJm+kXQ99b21/+jh5Xos1AnX5iItreGCc=\n" +
            "-----END CERTIFICATE-----"

    private val ipv4LiteralRegex = Regex("^\\d{1,3}(?:\\.\\d{1,3}){3}$")

    private val compositeSslBundle: Pair<SSLSocketFactory, X509TrustManager>? by lazy {
        try {
            val defaultTmf = TrustManagerFactory.getInstance(TrustManagerFactory.getDefaultAlgorithm()).apply {
                init(null as KeyStore?)
            }
            val systemTm = defaultTmf.trustManagers.filterIsInstance<X509TrustManager>().firstOrNull()
                ?: return@lazy null

            val cf = CertificateFactory.getInstance("X.509")
            val isrgCert = ByteArrayInputStream(ISRG_ROOT_X1_PEM.toByteArray(Charsets.US_ASCII)).use {
                cf.generateCertificate(it) as X509Certificate
            }
            val extraKs = KeyStore.getInstance(KeyStore.getDefaultType()).apply {
                load(null, null)
                setCertificateEntry("isrg_root_x1", isrgCert)
            }
            val extraTmf = TrustManagerFactory.getInstance(TrustManagerFactory.getDefaultAlgorithm()).apply {
                init(extraKs)
            }
            val extraTm = extraTmf.trustManagers.filterIsInstance<X509TrustManager>().firstOrNull()

            val mergedTm = object : X509TrustManager {
                override fun checkClientTrusted(chain: Array<out X509Certificate>?, authType: String?) {
                    systemTm.checkClientTrusted(chain, authType)
                }

                override fun checkServerTrusted(chain: Array<out X509Certificate>?, authType: String?) {
                    try {
                        systemTm.checkServerTrusted(chain, authType)
                    } catch (primaryErr: CertificateException) {
                        if (extraTm != null) {
                            extraTm.checkServerTrusted(chain, authType)
                        } else {
                            throw primaryErr
                        }
                    }
                }

                override fun getAcceptedIssuers(): Array<X509Certificate> {
                    val sys = systemTm.acceptedIssuers ?: emptyArray()
                    val ext = extraTm?.acceptedIssuers ?: emptyArray()
                    return sys + ext
                }
            }

            val ctx = try {
                SSLContext.getInstance("TLSv1.2")
            } catch (_: Throwable) {
                SSLContext.getInstance("TLS")
            }
            ctx.init(null, arrayOf<TrustManager>(mergedTm), SecureRandom())
            ctx.socketFactory to mergedTm
        } catch (_: Throwable) {
            null
        }
    }

    fun getSocketFactory(): SSLSocketFactory {
        return compositeSslBundle?.first ?: (SSLSocketFactory.getDefault() as SSLSocketFactory)
    }

    fun configureHttpsConnection(conn: HttpURLConnection) {
        if (conn is HttpsURLConnection) {
            compositeSslBundle?.first?.let { factory ->
                conn.sslSocketFactory = factory
            }
        }
    }

    /**
     * Phân giải DNS ưu tiên IPv4 trước IPv6 và mở kết nối TCP nhanh gọn.
     */
    fun resolveAddressesIpv4First(host: String): List<InetAddress> {
        val clean = host.trim()
        if (clean.isEmpty()) return emptyList()
        return InetAddress.getAllByName(clean).sortedBy { addr ->
            if (addr is Inet4Address) 0 else 1
        }
    }

    fun connectIpv4FirstTcpSocket(host: String, port: Int, connectTimeoutMs: Int): Socket {
        val addresses = try {
            resolveAddressesIpv4First(host)
        } catch (_: Throwable) {
            emptyList()
        }
        if (addresses.isEmpty()) {
            return Socket().apply {
                tcpNoDelay = true
                keepAlive = true
                connect(InetSocketAddress(host, port), connectTimeoutMs)
            }
        }
        var lastErr: Throwable? = null
        val perAddrTimeout = if (addresses.size > 1) {
            (connectTimeoutMs / 2).coerceAtLeast(1_600)
        } else {
            connectTimeoutMs
        }
        for (addr in addresses) {
            val candidate = Socket()
            try {
                candidate.tcpNoDelay = true
                candidate.keepAlive = true
                candidate.connect(InetSocketAddress(addr, port), perAddrTimeout)
                return candidate
            } catch (err: Throwable) {
                lastErr = err
                try {
                    candidate.close()
                } catch (_: Throwable) {
                }
            }
        }
        throw (lastErr ?: IOException("Không thể kết nối TCP tới $host:$port"))
    }

    /**
     * Nâng cấp Socket TCP đang mở lên TLS (`wss://`) có gắn đầy đủ SNI + kiểm tra khớp tên miền chứng chỉ.
     */
    fun upgradeToVerifiedTlsSocket(
        rawSocket: Socket,
        host: String,
        port: Int,
        readTimeoutMs: Int
    ): SSLSocket {
        val factory = getSocketFactory()
        val sslSocket = (factory.createSocket(rawSocket, host, port, true) as SSLSocket).apply {
            soTimeout = readTimeoutMs
            val supported = supportedProtocols ?: emptyArray()
            val modern = supported.filter { it == "TLSv1.3" || it == "TLSv1.2" }
            if (modern.isNotEmpty()) {
                enabledProtocols = modern.toTypedArray()
            }
            val isDomainName = host.isNotBlank() && !ipv4LiteralRegex.matches(host) && !host.contains(':')
            if (isDomainName) {
                try {
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
                        val params = sslParameters
                        params.serverNames = listOf(SNIHostName(host))
                        params.endpointIdentificationAlgorithm = "HTTPS"
                        sslParameters = params
                    }
                } catch (_: Throwable) {
                }
                // Tương thích thêm cho Conscrypt trên Android 6.0 (API 23)
                try {
                    javaClass.getMethod("setHostname", String::class.java).invoke(this, host)
                } catch (_: Throwable) {
                }
            }
            startHandshake()
        }

        if (!HttpsURLConnection.getDefaultHostnameVerifier().verify(host, sslSocket.session)) {
            try {
                sslSocket.close()
            } catch (_: Throwable) {
            }
            throw SSLPeerUnverifiedException("Chứng chỉ TLS không khớp tên miền máy chủ: $host")
        }
        return sslSocket
    }
}
