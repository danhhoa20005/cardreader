#!/usr/bin/env bash
# ==============================================================================
# CÀI ĐẶT TV BOX 1 LẦN VĨNH VIỄN (macOS / Linux) — KHÔNG BAO GIỜ PHẢI TỚI TẬN NƠI
# ==============================================================================
# Cắm cáp USB vào TV Box (hoặc bật ADB qua mạng LAN rồi nhập IP TV Box):
# Script tự động cài APK, cấp 100% quyền ngầm (Tự bật khi có điện, Bỏ tối ưu Pin,
# Nguồn không xác định OTA, Thông báo), tự bật Trợ năng điều khiển & tự cài OTA
# không chạm, và tự kích hoạt Device Owner nếu Box sạch chưa đăng nhập Google.
# ==============================================================================
set -e
cd "$(dirname "$0")"

ADB_BIN=""
if command -v adb >/dev/null 2>&1; then
  ADB_BIN="$(command -v adb)"
elif [ -x "$HOME/Library/Android/sdk/platform-tools/adb" ]; then
  ADB_BIN="$HOME/Library/Android/sdk/platform-tools/adb"
elif [ -x "$HOME/Android/Sdk/platform-tools/adb" ]; then
  ADB_BIN="$HOME/Android/Sdk/platform-tools/adb"
fi

if [ -z "$ADB_BIN" ]; then
  echo "❌ Chưa tìm thấy công cụ 'adb' (Android Platform-Tools)."
  echo "👉 Trên macOS cài nhanh bằng lệnh: brew install android-platform-tools"
  exit 1
fi

echo "================================================================"
echo " 🚀 NẠP TV BOX 1 LẦN DÙNG VĨNH VIỄN (TỰ CẬP NHẬT OTA TỪ XA 100%)"
echo "================================================================"
printf "Nhập IP mạng LAN của TV Box (hoặc bấm Enter nếu đã cắm cáp USB): "
read -r BOX_IP
if [ -n "$BOX_IP" ]; then
  case "$BOX_IP" in
    *:*) "$ADB_BIN" connect "$BOX_IP" ;;
    *)   "$ADB_BIN" connect "$BOX_IP:5555" ;;
  esac
fi

"$ADB_BIN" wait-for-device
echo "✅ Đã kết nối TV Box: $("$ADB_BIN" shell getprop ro.product.model | tr -d '\r') (Android $("$ADB_BIN" shell getprop ro.build.version.release | tr -d '\r'))"

echo ""
echo "Chọn loại ứng dụng muốn nạp cho TV Box này:"
echo "  [1] Chỉ App Chấm Công Vân Tay & Khuôn Mặt (paluzz)"
echo "  [2] Chỉ App Quẹt Thẻ Đón Trả USB (cardreader)"
echo "  [3] Cài cả 2 ứng dụng trên cùng TV Box (Mặc định)"
printf "Lựa chọn (1/2/3, Enter = 3): "
read -r MODE_CHOICE
MODE_CHOICE="${MODE_CHOICE:-3}"

PALUZZ_APK="$(ls -t ./ChamCong_DiemDanh_v*.apk ./paluzz-v*.apk ../ChamCong_DiemDanh_v*.apk ../paluzz-v*.apk "$HOME/Downloads"/ChamCong_DiemDanh_v*.apk "$HOME/Downloads"/paluzz-v*.apk 2>/dev/null | head -n 1 || true)"
CARD_APK="$(ls -t ./CardReader_v*.apk ./cardreader-v*.apk ../CardReader_v*.apk ../cardreader-v*.apk "$HOME/Downloads"/CardReader_v*.apk "$HOME/Downloads"/cardreader-v*.apk 2>/dev/null | head -n 1 || true)"

grant_permanent_permissions() {
  PKG="$1"
  echo "🔧 Đang cấp vĩnh viễn toàn bộ quyền chạy 24/7 & tự cập nhật OTA cho $PKG..."
  "$ADB_BIN" shell dumpsys deviceidle whitelist "+$PKG" >/dev/null 2>&1 || true
  "$ADB_BIN" shell cmd appops set "$PKG" SYSTEM_ALERT_WINDOW allow >/dev/null 2>&1 || true
  "$ADB_BIN" shell cmd appops set "$PKG" REQUEST_INSTALL_PACKAGES allow >/dev/null 2>&1 || true
  "$ADB_BIN" shell cmd appops set "$PKG" RUN_IN_BACKGROUND allow >/dev/null 2>&1 || true
  "$ADB_BIN" shell cmd appops set "$PKG" RUN_ANY_IN_BACKGROUND allow >/dev/null 2>&1 || true
  "$ADB_BIN" shell pm grant "$PKG" android.permission.POST_NOTIFICATIONS >/dev/null 2>&1 || true
  "$ADB_BIN" shell pm grant "$PKG" android.permission.WRITE_SECURE_SETTINGS >/dev/null 2>&1 || true
}

enable_accessibility_service() {
  SVC="$1"
  CUR="$("$ADB_BIN" shell settings get secure enabled_accessibility_services | tr -d '\r')"
  if [ "$CUR" = "null" ] || [ -z "$CUR" ]; then
    NEW_VAL="$SVC"
  elif echo ":$CUR:" | grep -qi ":$SVC:"; then
    NEW_VAL="$CUR"
  else
    NEW_VAL="$CUR:$SVC"
  fi
  "$ADB_BIN" shell settings put secure enabled_accessibility_services "$NEW_VAL"
  "$ADB_BIN" shell settings put secure accessibility_enabled 1
}

if [ "$MODE_CHOICE" = "1" ] || [ "$MODE_CHOICE" = "3" ]; then
  if [ -n "$PALUZZ_APK" ] && [ -f "$PALUZZ_APK" ]; then
    echo "📦 Đang cài đặt Paluzz từ: $PALUZZ_APK"
    "$ADB_BIN" install -r -g -i com.edusing.chamcongtvbox "$PALUZZ_APK" || "$ADB_BIN" install -r -g "$PALUZZ_APK"
  fi
  grant_permanent_permissions "com.edusing.chamcongtvbox"
  enable_accessibility_service "com.edusing.chamcongtvbox/com.edusing.chamcongtvbox.service.remote.TvRemoteAccessibilityService"
fi

if [ "$MODE_CHOICE" = "2" ] || [ "$MODE_CHOICE" = "3" ]; then
  if [ -n "$CARD_APK" ] && [ -f "$CARD_APK" ]; then
    echo "📦 Đang cài đặt CardReader từ: $CARD_APK"
    "$ADB_BIN" install -r -g -i com.example.cardreader "$CARD_APK" || "$ADB_BIN" install -r -g "$CARD_APK"
  fi
  grant_permanent_permissions "com.example.cardreader"
  enable_accessibility_service "com.example.cardreader/com.example.cardreader.CardReaderAccessibilityService"
fi

# Thử kích hoạt Device Owner (tự cài đè OTA âm thầm 100% chuẩn Google nếu Box chưa đăng nhập tài khoản Google)
if [ "$MODE_CHOICE" = "2" ]; then
  "$ADB_BIN" shell dpm set-device-owner com.example.cardreader/.CardReaderDeviceAdminReceiver >/dev/null 2>&1 && \
    echo "🛡️ Đã kích hoạt Device Owner cho CardReader (tự cài OTA âm thầm 100%)!" || \
    echo "ℹ️ Đã bật Trợ năng Tự cài OTA không chạm cho CardReader (Box đã có tài khoản nên dùng chế độ Trợ năng 4 tầng)."
else
  "$ADB_BIN" shell dpm set-device-owner com.edusing.chamcongtvbox/.service.TvDeviceAdminReceiver >/dev/null 2>&1 && \
    echo "🛡️ Đã kích hoạt Device Owner cho Paluzz (tự cài OTA âm thầm 100%)!" || \
    echo "ℹ️ Đã bật Trợ năng Tự cài OTA không chạm (Box dùng chế độ Trợ năng & Android 12+ 4 tầng)."
fi

# Chống tắt TV Box theo màn hình Tivi (HDMI-CEC), chống ngủ Wi-Fi, tự đồng bộ giờ NTP & tắt 100% animation OS để chạy 24/7 siêu nhẹ
"$ADB_BIN" shell svc power stayon true >/dev/null 2>&1 || true
"$ADB_BIN" shell settings put global stay_on_while_plugged_in 7 >/dev/null 2>&1 || true
"$ADB_BIN" shell settings put secure screensaver_enabled 0 >/dev/null 2>&1 || true
"$ADB_BIN" shell settings put global hdmi_control_auto_device_off_enabled 0 >/dev/null 2>&1 || true
"$ADB_BIN" shell settings put global wifi_sleep_policy 2 >/dev/null 2>&1 || true
"$ADB_BIN" shell settings put global auto_time 1 >/dev/null 2>&1 || true
"$ADB_BIN" shell settings put global auto_time_zone 1 >/dev/null 2>&1 || true
"$ADB_BIN" shell settings put global window_animation_scale 0 >/dev/null 2>&1 || true
"$ADB_BIN" shell settings put global transition_animation_scale 0 >/dev/null 2>&1 || true
"$ADB_BIN" shell settings put global animator_duration_scale 0 >/dev/null 2>&1 || true
"$ADB_BIN" shell locksettings set-disabled true >/dev/null 2>&1 || true
"$ADB_BIN" shell wm dismiss-keyguard >/dev/null 2>&1 || true
"$ADB_BIN" shell setprop persist.adb.tcp.port 5555 >/dev/null 2>&1 || true
"$ADB_BIN" shell setprop service.adb.tcp.port 5555 >/dev/null 2>&1 || true
"$ADB_BIN" tcpip 5555 >/dev/null 2>&1 || true
if [ -n "$BOX_IP" ]; then
  case "$BOX_IP" in
    *:*) "$ADB_BIN" connect "$BOX_IP" >/dev/null 2>&1 || true ;;
    *)   "$ADB_BIN" connect "$BOX_IP:5555" >/dev/null 2>&1 || true ;;
  esac
fi

# Khóa chế độ tự mở thẳng App làm Màn hình chính hệ thống khi khởi động lại TV Box (1=Paluzz, 2=CardReader)
if [ "$MODE_CHOICE" = "1" ]; then
  "$ADB_BIN" shell pm enable com.edusing.chamcongtvbox/com.edusing.chamcongtvbox.TvHomeLauncherAlias >/dev/null 2>&1 || true
  "$ADB_BIN" shell cmd package set-home-activity com.edusing.chamcongtvbox/com.edusing.chamcongtvbox.TvHomeLauncherAlias >/dev/null 2>&1 || true
elif [ "$MODE_CHOICE" = "2" ]; then
  "$ADB_BIN" shell pm enable com.example.cardreader/com.example.cardreader.TvHomeLauncherAlias >/dev/null 2>&1 || true
  "$ADB_BIN" shell cmd package set-home-activity com.example.cardreader/com.example.cardreader.TvHomeLauncherAlias >/dev/null 2>&1 || true
fi

# Tự động mở thẳng ứng dụng ngay sau khi nạp xong (0 cần cầm Remote bấm mở)
if [ "$MODE_CHOICE" = "2" ]; then
  "$ADB_BIN" shell monkey -p com.example.cardreader -c android.intent.category.LAUNCHER 1 >/dev/null 2>&1 || true
else
  "$ADB_BIN" shell monkey -p com.edusing.chamcongtvbox -c android.intent.category.LAUNCHER 1 >/dev/null 2>&1 || true
fi

echo ""
echo "🎉 HOÀN TẤT 100%! TV Box đã sẵn sàng đem lắp đặt cố định vĩnh viễn."
echo "👉 Từ nay mọi bản sửa lỗi / nâng cấp đẩy lên GitHub sẽ tự tải & tự cài đặt từ xa mà KHÔNG cần tới tận nơi!"
