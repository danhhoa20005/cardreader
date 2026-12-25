#!/usr/bin/env bash
# ==============================================================================
# 1 FILE DUY NHẤT: BẤM ĐỂ CÀI ĐẶT HOÀN CHỈNH & CHẠY SERVER CMIS 24/24 (macOS/Linux)
# ==============================================================================
# Nhấp đúp file này để tự động làm trọn gói A-Z (lần đầu cài đặt hoặc bấm lại để
# nâng cấp / tự sửa lỗi / mở lại giao diện Web Tổng):
#  1. Tự kiểm tra hoặc tự tải Node.js 20 LTS chính thức (không cần cài tay).
#  2. Tự đồng bộ cấu hình tên miền & tải sẵn công cụ Cloudflare Tunnel (cloudflared).
#  3. Bật chống ngủ máy tính 24/24 (caffeinate -isu / systemd-linger) & mở cổng LAN.
#  4. Đăng ký Dịch vụ chạy ngầm vĩnh viễn (LaunchAgent KeepAlive / systemd Restart=always)
#     -> Đóng cửa sổ này Server VẪN CHẠY 24/24, tự bật lại sau 2s & tự chạy khi có điện!
#  5. Kích hoạt sẵn 2 tài khoản Quản trị viên (admin & admin_phu) từ cấu hình đi kèm.
#  6. Kiểm tra /api/health sống 100%, tạo lối tắt ngoài Desktop & mở ngay trình duyệt.
# ==============================================================================
set -e
cd "$(dirname "$0")"
SERVER_DIR="$(pwd)"

if [ ! -f "$SERVER_DIR/.env" ] && [ -f "$SERVER_DIR/.env.example" ]; then
  cp -f "$SERVER_DIR/.env.example" "$SERVER_DIR/.env"
  chmod 600 "$SERVER_DIR/.env" 2>/dev/null || true
fi

read_env_var() {
  local key="$1"
  if [ -f "$SERVER_DIR/.env" ]; then
    grep -E "^[[:space:]]*(export[[:space:]]+)?${key}[[:space:]]*=" "$SERVER_DIR/.env" 2>/dev/null \
      | tail -n 1 \
      | sed -E 's/^[^=]*=[[:space:]]*//; s/[[:space:]]+#.*$//; s/^["'\'']|["'\'']$//g; s/[[:space:]]+//g' \
      | tr -d '\r'
  fi
}

if [ -z "${PORT:-}" ]; then
  ENV_PORT="$(read_env_var PORT)"
  [ -n "$ENV_PORT" ] && PORT="$ENV_PORT"
fi
PORT="${PORT:-5008}"
PRIMARY_DOMAIN="$(read_env_var PRIMARY_DOMAIN)"
PRIMARY_DOMAIN="${PRIMARY_DOMAIN:-cmis.io.vn}"

OS_NAME="$(uname -s)"
ARCH_RAW="$(uname -m)"

export PATH="$SERVER_DIR/bin/node/bin:$SERVER_DIR/bin:/opt/homebrew/bin:/usr/local/bin:$HOME/.volta/bin:$HOME/.fnm/current/bin:$PATH"
if [ -d "$HOME/.nvm/versions/node" ]; then
  LATEST_NVM="$(ls -d "$HOME/.nvm/versions/node"/v* 2>/dev/null | tail -n 1 || true)"
  if [ -n "$LATEST_NVM" ] && [ -x "$LATEST_NVM/bin/node" ]; then
    export PATH="$LATEST_NVM/bin:$PATH"
  fi
fi

echo "============================================================================"
echo "  CAI DAT & KHOI CHAY TRON GOI SERVER WEB TONG CMIS (CHAY NGAM 24/24)"
echo "============================================================================"
echo "  - Thu muc Server : $SERVER_DIR"
echo "  - He dieu hanh   : $OS_NAME ($ARCH_RAW)"
echo "  - Cong quan tri  : http://localhost:$PORT  |  http://cmis.local:$PORT"
echo "  - Ten mien       : https://$PRIMARY_DOMAIN"
echo "============================================================================"
echo ""

# ==============================================================================
# 1. TU DONG KIEM TRA HOAC TAI NODE.JS 20 LTS PORTABLE
# ==============================================================================
NODE_BIN="$(command -v node 2>/dev/null || true)"
if [ -z "$NODE_BIN" ]; then
  echo "[1/6] May tinh chua co Node.js -> Dang tu dong tai Node.js 20 LTS chinh thuc..."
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
    echo "[LOI] He dieu hanh/kien truc ($OS_NAME/$ARCH_RAW) can cai Node.js tu https://nodejs.org"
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
echo "[1/6] OK Node.js ($("$NODE_BIN" -v)): $NODE_BIN"

# Đảm bảo driver MongoDB (node_modules/mongodb) và tiến trình mongod cục bộ (nếu dùng localhost:27017)
NPM_BIN="$(dirname "$NODE_BIN")/npm"
[ ! -x "$NPM_BIN" ] && NPM_BIN="$(command -v npm 2>/dev/null || true)"
if [ ! -d "$SERVER_DIR/node_modules/mongodb" ] && [ -n "$NPM_BIN" ]; then
  echo "      Dang cai driver MongoDB chinh thuc..."
  "$NPM_BIN" install --omit=dev --no-audit --no-fund >/dev/null 2>&1 || true
fi
MONGO_URI_CFG="$(read_env_var MONGODB_URI)"
MONGO_URI_CFG="${MONGO_URI_CFG:-mongodb://127.0.0.1:27017/cmis}"
if [ "${CMIS_SKIP_MONGODB_INSTALL:-0}" != "1" ] && echo "$MONGO_URI_CFG" | grep -Eq "^mongodb://([^@]+@)?(127\.0\.0\.1|localhost)(:[0-9]+)?(/|$)"; then
  if ! command -v mongod >/dev/null 2>&1 && [ ! -x "/opt/homebrew/bin/mongod" ] && [ ! -x "/usr/local/bin/mongod" ] && [ ! -x "$SERVER_DIR/bin/mongodb/bin/mongod" ]; then
    if [ "$OS_NAME" = "Darwin" ] && command -v brew >/dev/null 2>&1; then
      echo "      Dang tu dong cai dat MongoDB Community 7.0 qua Homebrew..."
      brew tap mongodb/brew >/dev/null 2>&1 || true
      brew install mongodb-community@7.0 || true
    elif [ "$OS_NAME" = "Linux" ] && command -v apt-get >/dev/null 2>&1 && [ "$(id -u)" -eq 0 ]; then
      echo "      Dang tu dong cai dat MongoDB Server..."
      apt-get update -y >/dev/null 2>&1 && (apt-get install -y mongodb-org || apt-get install -y mongodb) || true
    fi
  fi
fi

# ==============================================================================
# 2. DONG BO CAU HINH TEN MIEN & TAI SAN CONG CU CLOUDFLARE TUNNEL
# ==============================================================================
echo "[2/6] Dang dong bo cau hinh ten mien & cong cu ket noi Internet (Cloudflare Tunnel)..."
if [ -d "$SERVER_DIR/.cloudflared" ]; then
  mkdir -p "$HOME/.cloudflared"
  for f in "$SERVER_DIR/.cloudflared/"*; do
    [ -f "$f" ] || continue
    base="$(basename "$f")"
    [ -f "$HOME/.cloudflared/$base" ] || cp -f "$f" "$HOME/.cloudflared/$base" 2>/dev/null || true
  done
fi
if [ "${CMIS_SKIP_CLOUDFLARED:-0}" != "1" ]; then
  "$NODE_BIN" "$SERVER_DIR/cardreader-central-server.js" --ensure-cloudflared || true
fi

# ==============================================================================
# 3. DANG KY DICH VU CHAY NGAM 24/24, CHONG NGU & TUONG LUA MANG LAN
# ==============================================================================
echo "[3/6] Dang dang ky Dich vu chay ngam 24/24 & Chong ngu he thong..."
PORT="$PORT" "$NODE_BIN" "$SERVER_DIR/cardreader-central-server.js" --install-autostart

echo "[4/6] Dang kich hoat / khoi dong lai Dich vu ngam voi cau hinh moi nhat..."
if [ "$OS_NAME" = "Darwin" ]; then
  PLIST_PATH="$HOME/Library/LaunchAgents/com.cardreader.centralserver.plist"
  UID_NUM="$(id -u)"

  if [ "${CMIS_KEEP_EXISTING_DAEMON:-0}" != "1" ]; then
    launchctl bootout "gui/${UID_NUM}" "$PLIST_PATH" >/dev/null 2>&1 || launchctl unload "$PLIST_PATH" >/dev/null 2>&1 || true
    EXIST_PIDS="$(lsof -tiTCP:"$PORT" -sTCP:LISTEN 2>/dev/null || true)"
    if [ -n "$EXIST_PIDS" ]; then
      for pid in $EXIST_PIDS; do
        EXIST_CMD="$(ps -p "$pid" -o command= 2>/dev/null || true)"
        if echo "$EXIST_CMD" | grep -Eq "cardreader-central-server\.js|backend/server\.js"; then
          kill "$pid" >/dev/null 2>&1 || true
        fi
      done
      sleep 0.8
    fi
    launchctl bootstrap "gui/${UID_NUM}" "$PLIST_PATH" >/dev/null 2>&1 || launchctl load -w "$PLIST_PATH" >/dev/null 2>&1 || true
    launchctl kickstart -k "gui/${UID_NUM}/com.cardreader.centralserver" >/dev/null 2>&1 || true
  fi

  if [ -d "$HOME/Desktop" ] && [ "${CMIS_NO_DESKTOP_SHORTCUT:-0}" != "1" ]; then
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
  if [ "${CMIS_KEEP_EXISTING_DAEMON:-0}" != "1" ]; then
    if command -v systemctl >/dev/null 2>&1; then
      systemctl --user daemon-reload >/dev/null 2>&1 || true
      systemctl --user enable cardreader-central.service >/dev/null 2>&1 || true
      systemctl --user restart cardreader-central.service >/dev/null 2>&1 || true
    fi
    sleep 1
    if ! curl -fsS "http://127.0.0.1:${PORT}/api/health" >/dev/null 2>&1; then
      nohup "$NODE_BIN" "$SERVER_DIR/cardreader-central-server.js" >> "$SERVER_DIR/cardreader-central-autostart.log" 2>&1 &
    fi
  fi
fi

# ==============================================================================
# 4. KIEM TRA SUC KHOE THUC TE (/api/health) & MO GIAO DIEN WEB QUAN TRI
# ==============================================================================
echo "[5/6] Dang kiem tra phan hoi thuc te cua Server tai cong :$PORT..."
SERVER_OK=0
SRV_VER=""
for _ in $(seq 1 30); do
  if HEALTH_JSON="$(curl -fsS "http://127.0.0.1:${PORT}/api/health" 2>/dev/null)"; then
    if echo "$HEALTH_JSON" | grep -q '"ok":true'; then
      SERVER_OK=1
      SRV_VER="$("$NODE_BIN" -e "try{const j=JSON.parse(process.argv[1]);console.log(j.version||'')}catch(_){}" "$HEALTH_JSON" 2>/dev/null || true)"
      break
    fi
  fi
  sleep 0.4
done

LAN_IP="$("$NODE_BIN" -e "const os=require('os');for(const l of Object.values(os.networkInterfaces())){for(const i of (l||[])){if(i.family==='IPv4'&&!i.internal){console.log(i.address);process.exit(0)}}}" 2>/dev/null || true)"

if [ "$SERVER_OK" -eq 1 ]; then
  echo "[6/6] THANH CONG! Server CMIS v${SRV_VER:-4.4.0} da chay ngam 24/24 — Dang mo Web Quan Tri..."
  if [ "${CMIS_NO_OPEN_BROWSER:-0}" != "1" ]; then
    if [ "$OS_NAME" = "Darwin" ]; then
      open "http://localhost:${PORT}" >/dev/null 2>&1 || true
    elif command -v xdg-open >/dev/null 2>&1; then
      xdg-open "http://localhost:${PORT}" >/dev/null 2>&1 || true
    fi
  fi
else
  echo "[CANH BAO] Chua nhan duoc phan hoi tu cong :$PORT. Xem log tai: $SERVER_DIR/cardreader-central-autostart.log"
  exit 1
fi

CRED_HINT="admin & admin_phu (xem mat khau trong file TAI_KHOAN_ADMIN.local.txt)"
if [ ! -f "$SERVER_DIR/TAI_KHOAN_ADMIN.local.txt" ] && [ ! -f "$SERVER_DIR/.tai-khoan-admin.local.txt" ]; then
  CRED_HINT="admin (theo ADMIN_PASSWORD trong .env hoac mat khau da doi)"
fi

echo ""
echo "============================================================================"
echo "  HOAN TAT 100%! MAY TINH NAY DA CAI DAT & CHAY SERVER CMIS 24/24!"
echo "============================================================================"
echo "  - Mo tren may tinh nay    : http://localhost:${PORT}"
echo "  - Mo tu may khac cung LAN : http://${LAN_IP:-127.0.0.1}:${PORT}  (hoac http://cmis.local:${PORT})"
echo "  - Truy cap tu xa Internet : https://${PRIMARY_DOMAIN}"
echo "  - Tai khoan Quan tri vien : ${CRED_HINT}"
echo "  - Chay ngam vinh vien     : BAN CO THE DONG HAN CUA SO NAY — Server van chay 24/24!"
echo "  - Tu phuc hoi 24/7        : Mat dien co lai hoac bi tat -> Tu dong chay lai sau 2 giay!"
echo "============================================================================"
