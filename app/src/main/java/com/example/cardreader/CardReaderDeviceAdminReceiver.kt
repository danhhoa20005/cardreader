package com.example.cardreader

import android.app.admin.DeviceAdminReceiver

/**
 * Receiver Device Owner giúp Android TV Box tự động cài đè bản cập nhật OTA 100% âm thầm.
 * Kích hoạt 1 lần qua ADB khi chuẩn bị Box:
 * `adb shell dpm set-device-owner com.example.cardreader/.CardReaderDeviceAdminReceiver`
 */
class CardReaderDeviceAdminReceiver : DeviceAdminReceiver()
