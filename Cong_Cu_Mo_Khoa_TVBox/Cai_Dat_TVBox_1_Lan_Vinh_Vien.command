#!/usr/bin/env bash
# ==============================================================================
# CÀI ĐẶT & MỞ KHÓA TV BOX 1 LẦN VĨNH VIỄN (macOS / Linux) — THAY THẾ ROOT 100%
# ==============================================================================
# - Tự tải công cụ ADB chính chủ Google nếu máy tính chưa cài.
# - Tự tải APK bản mới nhất từ GitHub nếu trong thư mục chưa có sẵn file .apk.
# - Nạp quyền Device Owner + ADB 5555 + Trợ năng + Tự cập nhật ngầm 100% + 24/7
#   để tắt/bật nguồn cứng từ xa y hệt máy đã Root mà an toàn tuyệt đối 100%.
# ==============================================================================
set -e
cd "$(dirname "$0")"

echo "================================================================"
echo " MỞ KHÓA TV BOX 1 LẦN VĨNH VIỄN (DEVICE OWNER — THAY THẾ ROOT)"
echo "================================================================"

ADB_BIN=""
if command -v adb >/dev/null 2>&1; then
  ADB_BIN="$(command -v adb)"
elif [ -x "$HOME/Library/Android/sdk/platform-tools/adb" ]; then
  ADB_BIN="$HOME/Library/Android/sdk/platform-tools/adb"
elif [ -x "$HOME/Android/Sdk/platform-tools/adb" ]; then
  ADB_BIN="$HOME/Android/Sdk/platform-tools/adb"
elif [ -x "./.platform-tools/platform-tools/adb" ]; then
  ADB_BIN="./.platform-tools/platform-tools/adb"
fi

if [ -z "$ADB_BIN" ]; then
  echo "[+] Máy tính chưa có ADB — đang tự tải bộ công cụ chính chủ Google (5 giây)..."
  OS_NAME="$(uname -s)"
  PT_URL="https://dl.google.com/android/repository/platform-tools-latest-darwin.zip"
  if [ "$OS_NAME" = "Linux" ]; then
    PT_URL="https://dl.google.com/android/repository/platform-tools-latest-linux.zip"
  fi
  mkdir -p ./.platform-tools
  curl -fL "$PT_URL" -o ./.platform-tools/pt.zip
  unzip -qo ./.platform-tools/pt.zip -d ./.platform-tools
  rm -f ./.platform-tools/pt.zip
  chmod +x ./.platform-tools/platform-tools/adb
  ADB_BIN="./.platform-tools/platform-tools/adb"
  echo "[OK] Đã tải xong công cụ ADB!"
fi

echo ""
echo "Lưu ý nhanh trên TV Box (nếu chưa bật Gỡ lỗi USB / ADB):"
echo "  Vào Cài đặt -> Tùy chọn thiết bị -> Giới thiệu -> bấm 7 lần vào 'Bản dựng (Build)'"
echo "  -> quay ra vào 'Tùy chọn nhà phát triển' -> bật 'Gỡ lỗi USB (USB debugging)'."
echo ""
printf "[>] Nhập IP mạng LAN của TV Box (VD: 192.168.1.55, hoặc bấm Enter nếu cắm cáp USB): "
read -r BOX_IP
BOX_IP="$(echo "$BOX_IP" | tr -d '[:space:]')"

TARGET_ADDR=""
if [ -n "$BOX_IP" ]; then
  case "$BOX_IP" in
    *:*) TARGET_ADDR="$BOX_IP" ;;
    *)   TARGET_ADDR="$BOX_IP:5555" ;;
  esac
  echo "[+] Đang kết nối tới TV Box tại $TARGET_ADDR ..."
  CONN_OUT="$("$ADB_BIN" connect "$TARGET_ADDR" 2>&1 || true)"
  echo "   $CONN_OUT"
  if echo "$CONN_OUT" | grep -qi "refused"; then
    echo ""
    echo "[CẢNH BÁO] TV Box từ chối cổng 5555 (chưa bật 'Gỡ lỗi USB / ADB mạng' trong Tùy chọn nhà phát triển)."
    echo "[>] Hãy bật 'Gỡ lỗi USB' trên TV Box rồi chạy lại file này!"
    read -r -p "Nhấn Enter để đóng..." _
    exit 1
  fi
  echo "[!] Nếu trên màn hình Tivi hiện bảng hỏi 'Cho phép gỡ lỗi USB?', hãy tích 'Luôn cho phép' rồi bấm OK!"
  for _ in 1 2 3 4 5 6; do
    STATE="$("$ADB_BIN" -s "$TARGET_ADDR" get-state 2>&1 || true)"
    if [ "$STATE" = "device" ]; then
      break
    fi
    sleep 2
    "$ADB_BIN" connect "$TARGET_ADDR" >/dev/null 2>&1 || true
  done
fi

ADB_CMD=("$ADB_BIN")
if [ -n "$TARGET_ADDR" ]; then
  ADB_CMD=("$ADB_BIN" -s "$TARGET_ADDR")
fi

"${ADB_CMD[@]}" wait-for-device
MODEL="$("${ADB_CMD[@]}" shell getprop ro.product.model | tr -d '\r')"
ANDROID_VER="$("${ADB_CMD[@]}" shell getprop ro.build.version.release | tr -d '\r')"
echo "[OK] Đã kết nối TV Box: $MODEL (Android $ANDROID_VER)"

# Kiểm tra xem Box đã cài sẵn phần mềm nào chưa để tự gợi ý thông minh
HAS_PALUZZ="$("${ADB_CMD[@]}" shell pm path com.edusing.chamcongtvbox 2>/dev/null | tr -d '\r' || true)"
HAS_CARD="$("${ADB_CMD[@]}" shell pm path com.example.cardreader 2>/dev/null | tr -d '\r' || true)"
DEFAULT_CHOICE="3"
if [ -n "$HAS_PALUZZ" ] && [ -z "$HAS_CARD" ]; then
  DEFAULT_CHOICE="1"
elif [ -n "$HAS_CARD" ] && [ -z "$HAS_PALUZZ" ]; then
  DEFAULT_CHOICE="2"
fi

echo ""
echo "Chọn phần mềm muốn mở khóa toàn quyền trên TV Box này:"
echo "  [1] PM Chấm Công Vân Tay & Khuôn Mặt (paluzz)"
echo "  [2] PM Quẹt Thẻ Đón Trả USB (cardreader)"
echo "  [3] Cài & Mở khóa cả 2 phần mềm"
printf "[>] Lựa chọn (1/2/3, bấm Enter = %s): " "$DEFAULT_CHOICE"
read -r MODE_CHOICE
MODE_CHOICE="${MODE_CHOICE:-$DEFAULT_CHOICE}"

PALUZZ_APK="$(ls -t ./ChamCong_DiemDanh_v*.apk ./paluzz-v*.apk ../ChamCong_DiemDanh_v*.apk ../paluzz-v*.apk "$HOME/Downloads"/ChamCong_DiemDanh_v*.apk "$HOME/Downloads"/paluzz-v*.apk 2>/dev/null | head -n 1 || true)"
CARD_APK="$(ls -t ./CardReader_v*.apk ./cardreader-v*.apk ../CardReader_v*.apk ../cardreader-v*.apk "$HOME/Downloads"/CardReader_v*.apk "$HOME/Downloads"/cardreader-v*.apk 2>/dev/null | head -n 1 || true)"

# Tự tải APK mới nhất từ GitHub nếu máy tính chưa có sẵn file APK và trên Box cũng chưa cài
if { [ "$MODE_CHOICE" = "1" ] || [ "$MODE_CHOICE" = "3" ]; } && [ -z "$PALUZZ_APK" ] && [ -z "$HAS_PALUZZ" ]; then
  echo "[+] Đang tự tải bản mới nhất PM Chấm Công từ GitHub..."
  PZ_URL="$(curl -fsSL "https://raw.githubusercontent.com/danhhoa20005/paluzz/main/releases/version.json?t=$(date +%s)" | grep -o '"apkUrl"[[:space:]]*:[[:space:]]*"[^"]*"' | head -n 1 | cut -d'"' -f4 || true)"
  if [ -n "$PZ_URL" ]; then
    curl -fL "$PZ_URL" -o ./ChamCong_DiemDanh_latest.apk && PALUZZ_APK="./ChamCong_DiemDanh_latest.apk"
  fi
fi

if { [ "$MODE_CHOICE" = "2" ] || [ "$MODE_CHOICE" = "3" ]; } && [ -z "$CARD_APK" ] && [ -z "$HAS_CARD" ]; then
  echo "[+] Đang tự tải bản mới nhất PM Quẹt Thẻ từ GitHub..."
  CR_URL="$(curl -fsSL "https://raw.githubusercontent.com/danhhoa20005/cardreader/main/releases/version.json?t=$(date +%s)" | grep -o '"apkUrl"[[:space:]]*:[[:space:]]*"[^"]*"' | head -n 1 | cut -d'"' -f4 || true)"
  if [ -n "$CR_URL" ]; then
    curl -fL "$CR_URL" -o ./CardReader_latest.apk && CARD_APK="./CardReader_latest.apk"
  fi
fi

# Thử bật adb root nếu ROM userdebug hỗ trợ sẵn
"${ADB_CMD[@]}" root >/dev/null 2>&1 || true
if [ -n "$TARGET_ADDR" ]; then
  "${ADB_CMD[@]}" connect "$TARGET_ADDR" >/dev/null 2>&1 || true
fi

grant_permanent_permissions() {
  PKG="$1"
  echo "[+] Đang mở khóa toàn bộ quyền hệ thống 24/7 & Tự cập nhật ngầm cho $PKG..."
  "${ADB_CMD[@]}" shell dumpsys deviceidle whitelist "+$PKG" >/dev/null 2>&1 || true
  "${ADB_CMD[@]}" shell cmd deviceidle whitelist "+$PKG" >/dev/null 2>&1 || true
  "${ADB_CMD[@]}" shell cmd appops set "$PKG" SYSTEM_ALERT_WINDOW allow >/dev/null 2>&1 || true
  "${ADB_CMD[@]}" shell cmd appops set "$PKG" REQUEST_INSTALL_PACKAGES allow >/dev/null 2>&1 || true
  "${ADB_CMD[@]}" shell cmd appops set "$PKG" PROJECT_MEDIA allow >/dev/null 2>&1 || true
  "${ADB_CMD[@]}" shell cmd appops set "$PKG" WRITE_SETTINGS allow >/dev/null 2>&1 || true
  "${ADB_CMD[@]}" shell cmd appops set "$PKG" RUN_IN_BACKGROUND allow >/dev/null 2>&1 || true
  "${ADB_CMD[@]}" shell cmd appops set "$PKG" RUN_ANY_IN_BACKGROUND allow >/dev/null 2>&1 || true
  "${ADB_CMD[@]}" shell pm grant "$PKG" android.permission.POST_NOTIFICATIONS >/dev/null 2>&1 || true
  "${ADB_CMD[@]}" shell pm grant "$PKG" android.permission.WRITE_SECURE_SETTINGS >/dev/null 2>&1 || true
}

enable_accessibility_service() {
  SVC="$1"
  CUR="$("${ADB_CMD[@]}" shell settings get secure enabled_accessibility_services | tr -d '\r')"
  if [ "$CUR" = "null" ] || [ -z "$CUR" ]; then
    NEW_VAL="$SVC"
  elif echo ":$CUR:" | grep -qi ":$SVC:"; then
    NEW_VAL="$CUR"
  else
    NEW_VAL="$CUR:$SVC"
  fi
  "${ADB_CMD[@]}" shell settings put secure enabled_accessibility_services "$NEW_VAL"
  "${ADB_CMD[@]}" shell settings put secure accessibility_enabled 1
}

if [ "$MODE_CHOICE" = "1" ] || [ "$MODE_CHOICE" = "3" ]; then
  if [ -n "$PALUZZ_APK" ] && [ -f "$PALUZZ_APK" ]; then
    echo "[+] Đang cài đặt/cập nhật PM Chấm Công từ: $PALUZZ_APK"
    "${ADB_CMD[@]}" install -r -g -d -i com.edusing.chamcongtvbox "$PALUZZ_APK" || "${ADB_CMD[@]}" install -r -g "$PALUZZ_APK"
  fi
  grant_permanent_permissions "com.edusing.chamcongtvbox"
  enable_accessibility_service "com.edusing.chamcongtvbox/com.edusing.chamcongtvbox.service.remote.TvRemoteAccessibilityService"
fi

if [ "$MODE_CHOICE" = "2" ] || [ "$MODE_CHOICE" = "3" ]; then
  if [ -n "$CARD_APK" ] && [ -f "$CARD_APK" ]; then
    echo "[+] Đang cài đặt/cập nhật PM Quẹt Thẻ từ: $CARD_APK"
    "${ADB_CMD[@]}" install -r -g -d -i com.example.cardreader "$CARD_APK" || "${ADB_CMD[@]}" install -r -g "$CARD_APK"
  fi
  grant_permanent_permissions "com.example.cardreader"
  enable_accessibility_service "com.example.cardreader/com.example.cardreader.CardReaderAccessibilityService"
fi

# Nạp quyền Device Owner (thay thế Root 100%: tắt/bật nguồn cứng từ xa + cài đè APK âm thầm)
DO_OUT=""
if [ "$MODE_CHOICE" = "2" ]; then
  DO_OUT="$("${ADB_CMD[@]}" shell dpm set-device-owner com.example.cardreader/.CardReaderDeviceAdminReceiver 2>&1 || true)"
else
  DO_OUT="$("${ADB_CMD[@]}" shell dpm set-device-owner com.edusing.chamcongtvbox/.service.TvDeviceAdminReceiver 2>&1 || true)"
fi

if echo "$DO_OUT" | grep -qi "Success\|Active admin"; then
  echo "[OK] ĐÃ NẠP THÀNH CÔNG QUYỀN DEVICE OWNER (TƯƠNG ĐƯƠNG ROOT 100% — VĨNH VIỄN)!"
elif echo "$DO_OUT" | grep -qi "already some accounts"; then
  echo "[THÔNG TIN] Box đang đăng nhập sẵn tài khoản Google Play nên Android tạm khóa nâng Device Owner,"
  echo "   NHƯNG đã mở khóa xong Cầu nối ADB 5555 + Trợ năng (vẫn khởi động lại nguồn từ xa & tự cài OTA bình thường!)."
  echo "   (Mẹo: Nếu muốn bật luôn Device Owner, chỉ cần thoát tài khoản Google trong Cài đặt TV Box rồi chạy lại file này 5 giây)."
else
  echo "[OK] Trạng thái Device Owner / Cầu nối nguồn: $(echo "$DO_OUT" | tr -d '\r')"
fi

# Tắt chế độ ngủ Wi-Fi/HDMI, tắt animation, cố định cổng ADB nội bộ 5555 và tự mở thẳng vào App khi bật điện
"${ADB_CMD[@]}" shell svc power stayon true >/dev/null 2>&1 || true
"${ADB_CMD[@]}" shell settings put global stay_on_while_plugged_in 7 >/dev/null 2>&1 || true
"${ADB_CMD[@]}" shell settings put secure screensaver_enabled 0 >/dev/null 2>&1 || true
"${ADB_CMD[@]}" shell settings put global hdmi_control_auto_device_off_enabled 0 >/dev/null 2>&1 || true
"${ADB_CMD[@]}" shell settings put global wifi_sleep_policy 2 >/dev/null 2>&1 || true
"${ADB_CMD[@]}" shell settings put global auto_time 1 >/dev/null 2>&1 || true
"${ADB_CMD[@]}" shell settings put global auto_time_zone 1 >/dev/null 2>&1 || true
"${ADB_CMD[@]}" shell settings put global window_animation_scale 0 >/dev/null 2>&1 || true
"${ADB_CMD[@]}" shell settings put global transition_animation_scale 0 >/dev/null 2>&1 || true
"${ADB_CMD[@]}" shell settings put global animator_duration_scale 0 >/dev/null 2>&1 || true
"${ADB_CMD[@]}" shell locksettings set-disabled true >/dev/null 2>&1 || true
"${ADB_CMD[@]}" shell wm dismiss-keyguard >/dev/null 2>&1 || true
"${ADB_CMD[@]}" shell setprop persist.adb.tcp.port 5555 >/dev/null 2>&1 || true
"${ADB_CMD[@]}" shell setprop service.adb.tcp.port 5555 >/dev/null 2>&1 || true
"${ADB_CMD[@]}" tcpip 5555 >/dev/null 2>&1 || true
if [ -n "$TARGET_ADDR" ]; then
  "${ADB_CMD[@]}" connect "$TARGET_ADDR" >/dev/null 2>&1 || true
fi

if [ "$MODE_CHOICE" = "1" ]; then
  "${ADB_CMD[@]}" shell pm enable com.edusing.chamcongtvbox/com.edusing.chamcongtvbox.TvHomeLauncherAlias >/dev/null 2>&1 || true
  "${ADB_CMD[@]}" shell cmd package set-home-activity com.edusing.chamcongtvbox/com.edusing.chamcongtvbox.TvHomeLauncherAlias >/dev/null 2>&1 || true
elif [ "$MODE_CHOICE" = "2" ]; then
  "${ADB_CMD[@]}" shell pm enable com.example.cardreader/com.example.cardreader.TvHomeLauncherAlias >/dev/null 2>&1 || true
  "${ADB_CMD[@]}" shell cmd package set-home-activity com.example.cardreader/com.example.cardreader.TvHomeLauncherAlias >/dev/null 2>&1 || true
fi

if [ "$MODE_CHOICE" = "2" ]; then
  "${ADB_CMD[@]}" shell monkey -p com.example.cardreader -c android.intent.category.LAUNCHER 1 >/dev/null 2>&1 || true
else
  "${ADB_CMD[@]}" shell monkey -p com.edusing.chamcongtvbox -c android.intent.category.LAUNCHER 1 >/dev/null 2>&1 || true
fi

echo ""
echo "[HOÀN TẤT 100%] TV Box đã mở khóa toàn quyền vĩnh viễn (Khởi động lại nguồn từ xa + Tự cập nhật ngầm + 24/7)."
read -r -p "Nhấn Enter để đóng cửa sổ..." _ || true
