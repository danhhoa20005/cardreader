#!/usr/bin/env bash
# ==============================================================================
# CÀI ĐẶT TỰ ĐỘNG 1-CHẠM SERVER WEB TỔNG CMIS CHẠY NGẦM 24/24 (macOS & Linux)
# ==============================================================================
# Chỉ cần nhấp đúp file này 1 lần duy nhất:
#  1. Tự tìm hoặc tự tải Node.js 20 LTS chính chủ nếu máy tính chưa cài.
#  2. Cấu hình chống ngủ 24/24 (caffeinate -isu trên macOS / systemd-linger trên Linux).
#  3. Cài đặt Dịch vụ chạy ngầm vĩnh viễn (LaunchAgent KeepAlive / systemd Restart=always)
#     -> Đóng cửa sổ Terminal này Server VẪN CHẠY 24/24, tự phục hồi sau 2s & tự bật cùng máy!
#  4. Tạo biểu tượng mở nhanh ngoài Màn hình chính (Desktop) & tự mở http://localhost:9090.
# ==============================================================================
set -e
cd "$(dirname "$0")"
SERVER_DIR="$(pwd)"
if [ -z "${PORT:-}" ] && [ -f "$SERVER_DIR/.env" ]; then
  ENV_PORT="$(grep -E '^[[:space:]]*(export[[:space:]]+)?PORT[[:space:]]*=' "$SERVER_DIR/.env" | tail -n 1 | sed -E 's/^[^=]*=[[:space:]]*//; s/[[:space:]]+#.*$//; s/^["'\'']|["'\'']$//g; s/[[:space:]]+//g' | tr -d '\r')"
  if [ -n "$ENV_PORT" ]; then
    PORT="$ENV_PORT"
  fi
fi
PORT="${PORT:-9090}"
OS_NAME="$(uname -s)"
ARCH_RAW="$(uname -m)"

export PATH="$SERVER_DIR/bin/node/bin:/opt/homebrew/bin:/usr/local/bin:$HOME/.volta/bin:$HOME/.fnm/current/bin:$PATH"
if [ -d "$HOME/.nvm/versions/node" ]; then
  LATEST_NVM="$(ls -d "$HOME/.nvm/versions/node"/v* 2>/dev/null | tail -n 1 || true)"
  if [ -n "$LATEST_NVM" ] && [ -x "$LATEST_NVM/bin/node" ]; then
    export PATH="$LATEST_NVM/bin:$PATH"
  fi
fi

echo "============================================================================"
echo " 🚀 CÀI ĐẶT TỰ ĐỘNG SERVER WEB TỔNG CMIS — CHẠY NGẦM XUYÊN SUỐT 24/24"
echo "============================================================================"
echo " • Thư mục Server : $SERVER_DIR"
echo " • Hệ điều hành   : $OS_NAME ($ARCH_RAW)"
echo " • Cổng quản trị  : http://localhost:$PORT  |  http://cmis.local:$PORT"
echo "============================================================================"
echo ""

# ==============================================================================
# 1. TỰ ĐỘNG KIỂM TRA HOẶC TẢI NODE.JS 20 LTS PORTABLE (0 CẦN CÀI TAY)
# ==============================================================================
NODE_BIN="$(command -v node 2>/dev/null || true)"
if [ -z "$NODE_BIN" ]; then
  echo "[1/5] Máy tính chưa có Node.js — Đang tự động tải Node.js 20 LTS chính thức..."
  NODE_VER="v20.19.0"
  case "$ARCH_RAW" in
    arm64|aarch64) NODE_ARCH="arm64" ;;
    x86_64|amd64)  NODE_ARCH="x64" ;;
    *)             NODE_ARCH="" ;;
  esac
  case "$OS_NAME" in
    Darwin) NODE_OS="darwin" ;;
    Linux)  NODE_OS="linux" ;;
    *)      NODE_OS="" ;;
  esac

  if [ -z "$NODE_OS" ] || [ -z "$NODE_ARCH" ]; then
    echo "❌ Hệ điều hành/kiến trúc ($OS_NAME/$ARCH_RAW) cần cài Node.js thủ công từ https://nodejs.org"
    exit 1
  fi

  mkdir -p "$SERVER_DIR/bin"
  TAR_NAME="node-${NODE_VER}-${NODE_OS}-${NODE_ARCH}.tar.gz"
  TAR_URL="https://nodejs.org/dist/${NODE_VER}/${TAR_NAME}"
  curl -fL "$TAR_URL" -o "$SERVER_DIR/bin/$TAR_NAME"
  rm -rf "$SERVER_DIR/bin/node" "$SERVER_DIR/bin/node-${NODE_VER}-${NODE_OS}-${NODE_ARCH}"
  tar -xzf "$SERVER_DIR/bin/$TAR_NAME" -C "$SERVER_DIR/bin"
  mv "$SERVER_DIR/bin/node-${NODE_VER}-${NODE_OS}-${NODE_ARCH}" "$SERVER_DIR/bin/node"
  rm -f "$SERVER_DIR/bin/$TAR_NAME"
  NODE_BIN="$SERVER_DIR/bin/node/bin/node"
fi

echo "[1/5] ✅ Đã sẵn sàng Node.js ($("$NODE_BIN" -v)): $NODE_BIN"

# ==============================================================================
# 2. CÀI ĐẶT CẤU HÌNH DỊCH VỤ CHẠY NGẦM 24/24 & CHỐNG NGỦ HỆ THỐNG
# ==============================================================================
echo "[2/5] 🔧 Đang đăng ký Dịch vụ chạy ngầm 24/24 & Chống ngủ máy tính..."
if [ -f "$SERVER_DIR/.cloudflared/config.yml" ]; then
  mkdir -p "$HOME/.cloudflared"
  cp -f "$SERVER_DIR/.cloudflared/"* "$HOME/.cloudflared/" 2>/dev/null || true
fi
PORT="$PORT" "$NODE_BIN" "$SERVER_DIR/cardreader-central-server.js" --install-autostart

if [ "$OS_NAME" = "Darwin" ]; then
  PLIST_PATH="$HOME/Library/LaunchAgents/com.cardreader.centralserver.plist"
  UID_NUM="$(id -u)"

  # Nếu đang có tiến trình chạy tay ngoài LaunchAgent trên cổng 9090 và chạy chế độ nâng cấp dịch vụ, nạp qua launchctl
  if ! launchctl print "gui/${UID_NUM}/com.cardreader.centralserver" >/dev/null 2>&1; then
    EXIST_PID="$(lsof -tiTCP:"$PORT" -sTCP:LISTEN 2>/dev/null | head -n 1 || true)"
    if [ -n "$EXIST_PID" ]; then
      EXIST_CMD="$(ps -p "$EXIST_PID" -o command= 2>/dev/null || true)"
      if echo "$EXIST_CMD" | grep -q "cardreader-central-server.js"; then
        if [ "${CMIS_KEEP_EXISTING_DAEMON:-0}" != "1" ]; then
          echo "      -> Chuyển tiến trình chạy tay (PID $EXIST_PID) sang Dịch vụ chạy ngầm LaunchAgent 24/24..."
          kill "$EXIST_PID" >/dev/null 2>&1 || true
          sleep 0.8
        fi
      fi
    fi
  fi

  if [ "${CMIS_KEEP_EXISTING_DAEMON:-0}" != "1" ]; then
    launchctl bootout "gui/${UID_NUM}" "$PLIST_PATH" >/dev/null 2>&1 || launchctl unload "$PLIST_PATH" >/dev/null 2>&1 || true
    launchctl bootstrap "gui/${UID_NUM}" "$PLIST_PATH" >/dev/null 2>&1 || launchctl load -w "$PLIST_PATH" >/dev/null 2>&1 || true
    launchctl kickstart -k "gui/${UID_NUM}/com.cardreader.centralserver" >/dev/null 2>&1 || true
  fi

  # Tạo biểu tượng mở nhanh ngoài Desktop trên macOS
  if [ -d "$HOME/Desktop" ]; then
    cat > "$HOME/Desktop/Mo_Web_Tong_CMIS_24x7.webloc" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>URL</key>
  <string>http://localhost:${PORT}</string>
</dict>
</plist>
EOF
  fi
elif [ "$OS_NAME" = "Linux" ]; then
  if command -v ufw >/dev/null 2>&1 && [ "$(id -u)" -eq 0 ]; then
    ufw allow "${PORT}/tcp" >/dev/null 2>&1 || true
    ufw allow 53541/udp >/dev/null 2>&1 || true
    ufw allow 5353/udp >/dev/null 2>&1 || true
  fi
  if command -v loginctl >/dev/null 2>&1; then
    loginctl enable-linger "$(whoami)" >/dev/null 2>&1 || true
  fi
  if command -v systemctl >/dev/null 2>&1; then
    systemctl --user daemon-reload >/dev/null 2>&1 || true
    systemctl --user enable --now cardreader-central.service >/dev/null 2>&1 || true
  fi
  # Dự phòng nếu máy Linux không chạy systemd --user: khởi chạy nohup ngầm
  if ! curl -fsS "http://127.0.0.1:${PORT}/api/health" >/dev/null 2>&1; then
    nohup "$NODE_BIN" "$SERVER_DIR/cardreader-central-server.js" >> "$SERVER_DIR/cardreader-central-autostart.log" 2>&1 &
  fi
fi

# ==============================================================================
# 3. KIỂM TRA SỨC KHỎE DỊCH VỤ (/api/health) & MỞ GIAO DIỆN QUẢN TRỊ
# ==============================================================================
echo "[3/5] 🩺 Đang kiểm tra phản hồi thực tế của Server tại cổng :$PORT..."
SERVER_OK=0
for _ in $(seq 1 25); do
  if HEALTH_JSON="$(curl -fsS "http://127.0.0.1:${PORT}/api/health" 2>/dev/null)"; then
    if echo "$HEALTH_JSON" | grep -q '"ok":true'; then
      SERVER_OK=1
      break
    fi
  fi
  sleep 0.4
done

LAN_IP="$("$NODE_BIN" -e "const os=require('os');for(const l of Object.values(os.networkInterfaces())){for(const i of (l||[])){if(i.family==='IPv4'&&!i.internal){console.log(i.address);process.exit(0)}}}" 2>/dev/null || true)"

if [ "$SERVER_OK" -eq 1 ]; then
  echo "[4/5] ✅ DỊCH VỤ CMIS SERVER ĐÃ CHẠY NGẦM 24/24 THÀNH CÔNG!"
  echo "[5/5] 🌐 Đang mở giao diện Web Quản Trị trên trình duyệt..."
  if [ "${CMIS_NO_OPEN_BROWSER:-0}" != "1" ]; then
    if [ "$OS_NAME" = "Darwin" ]; then
      open "http://localhost:${PORT}" >/dev/null 2>&1 || true
    elif command -v xdg-open >/dev/null 2>&1; then
      xdg-open "http://localhost:${PORT}" >/dev/null 2>&1 || true
    fi
  fi
else
  echo "⚠️ Chưa nhận được phản hồi từ cổng :$PORT. Xem log tại: $SERVER_DIR/cardreader-central-autostart.log"
fi

echo ""
echo "============================================================================"
echo " 🎉 HOÀN TẤT 100%! MÁY TÍNH NÀY ĐÃ TRỞ THÀNH SERVER CHẠY NGẦM 24/24!"
echo "============================================================================"
echo "  • Mở trên máy tính này    : http://localhost:${PORT}"
echo "  • Mở từ máy khác cùng LAN : http://cmis.local:${PORT}  (hoặc http://${LAN_IP:-127.0.0.1}:${PORT})"
echo "  • Tài khoản đăng nhập đầu : admin  /  admin123"
echo "  • Chạy ngầm vĩnh viễn     : BẠN CÓ THỂ ĐÓNG HẲN CỬA SỔ NÀY — Server vẫn chạy 24/24!"
echo "  • Tự khởi động lại        : Mất điện bật máy hoặc tiến trình bị tắt -> Tự chạy lại sau 2 giây!"
echo "  • Điều khiển từ nhà (4G)  : Mở mục '🌐 Tên miền cmis.io.vn & Cài đặt' dán Cloudflare Tunnel Token."
echo "============================================================================"
