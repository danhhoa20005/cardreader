package com.example.cardreader.lan

import android.graphics.Bitmap
import com.google.zxing.BarcodeFormat
import com.google.zxing.EncodeHintType
import com.google.zxing.common.BitMatrix
import com.google.zxing.qrcode.QRCodeWriter
import com.google.zxing.qrcode.decoder.ErrorCorrectionLevel

/**
 * Tiện ích sinh ảnh mã QR độ tương phản cao trên màn hình Android TV
 * để điện thoại/máy tính bảng quét mở nhanh địa chỉ điều khiển LAN.
 */
object QrCodeHelper {

    /** Điểm QR màu xanh đen đậm (`#0F172A`) tạo độ tương phản tối đa trên nền sáng. */
    const val DEFAULT_FOREGROUND_COLOR: Int = 0xFF0F172A.toInt()

    /** Nền trắng chuẩn (`#FFFFFF`) giúp camera điện thoại lấy nét và nhận diện nhanh từ xa trên TV. */
    const val DEFAULT_BACKGROUND_COLOR: Int = 0xFFFFFFFF.toInt()

    /**
     * Mã hóa chuỗi `content` thành ma trận điểm [BitMatrix] chuẩn QR Code (ZXing thuần JVM).
     */
    fun encodeQrMatrix(content: String, sizePx: Int = 240): BitMatrix? {
        val trimmed = content.trim()
        if (trimmed.isEmpty()) return null

        val safeSize = sizePx.coerceIn(64, 2048)
        val hints = mapOf<EncodeHintType, Any>(
            EncodeHintType.CHARACTER_SET to "UTF-8",
            EncodeHintType.MARGIN to 1,
            EncodeHintType.ERROR_CORRECTION to ErrorCorrectionLevel.M
        )

        return try {
            QRCodeWriter().encode(trimmed, BarcodeFormat.QR_CODE, safeSize, safeSize, hints)
        } catch (_: Throwable) {
            null
        }
    }

    /**
     * Sinh [Bitmap] mã QR cho chuỗi URL hoặc văn bản UTF-8.
     * Mặc định dùng nền trắng `#FFFFFF` và điểm đậm `#0F172A` để quét nhạy nhất trên màn hình TV nền tối.
     */
    fun generateQrBitmap(
        content: String,
        sizePx: Int = 240,
        foregroundColor: Int = DEFAULT_FOREGROUND_COLOR,
        backgroundColor: Int = DEFAULT_BACKGROUND_COLOR
    ): Bitmap? {
        val matrix = encodeQrMatrix(content, sizePx) ?: return null
        val width = matrix.width
        val height = matrix.height
        if (width <= 0 || height <= 0) return null

        return try {
            val pixels = IntArray(width * height)
            for (y in 0 until height) {
                val rowOffset = y * width
                for (x in 0 until width) {
                    pixels[rowOffset + x] = if (matrix.get(x, y)) foregroundColor else backgroundColor
                }
            }

            val bitmap = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888) ?: return null
            bitmap.setPixels(pixels, 0, width, 0, 0, width, height)
            bitmap
        } catch (_: Throwable) {
            null
        }
    }
}
