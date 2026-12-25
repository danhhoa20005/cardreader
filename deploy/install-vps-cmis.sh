#!/usr/bin/env bash
# ==============================================================================
# CÀI ĐẶT TỰ ĐỘNG 1 LỆNH TRÊN VPS UBUNTU 22.04 / 24.04 CHO TÊN MIỀN cmis.io.vn
# Cách chạy:
#   sudo bash deploy/install-vps-cmis.sh cmis.io.vn
# ==============================================================================
set -euo pipefail

DOMAIN="${1:-cmis.io.vn}"
APP_DIR="/opt/cmis"
DATA_DIR="/var/lib/cmis"
SRC_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

if [[ "$(id -u)" -ne 0 ]]; then
  echo "Vui lòng chạy bằng quyền sudo: sudo bash deploy/install-vps-cmis.sh ${DOMAIN}"
  exit 1
fi

echo "[1/6] Cài đặt Node.js 20, Nginx và Certbot..."
if ! command -v node >/dev/null 2>&1; then
  curl -fsSL https://deb.nodesource.com/setup_20.x | bash -
  apt-get install -y nodejs
fi
apt-get update -y
apt-get install -y nginx certbot python3-certbot-nginx gnupg curl
if ! command -v mongod >/dev/null 2>&1; then
  echo "  -> Đang cài đặt MongoDB Community Server 7.0..."
  curl -fsSL https://www.mongodb.org/static/pgp/server-7.0.asc | gpg --dearmor -o /usr/share/keyrings/mongodb-server-7.0.gpg || true
  CODENAME="$(. /etc/os-release && echo "${VERSION_CODENAME:-jammy}")"
  [[ "$CODENAME" != "jammy" && "$CODENAME" != "noble" ]] && CODENAME="jammy"
  echo "deb [ arch=amd64,arm64 signed-by=/usr/share/keyrings/mongodb-server-7.0.gpg ] https://repo.mongodb.org/apt/ubuntu ${CODENAME}/mongodb-org/7.0 multiverse" > /etc/apt/sources.list.d/mongodb-org-7.0.list
  apt-get update -y && (apt-get install -y mongodb-org || apt-get install -y mongodb || true)
  systemctl enable --now mongod 2>/dev/null || systemctl enable --now mongodb 2>/dev/null || true
fi

echo "[2/6] Tạo tài khoản hệ thống 'cmis' và thư mục lưu trữ bền vững..."
if ! id -u cmis >/dev/null 2>&1; then
  useradd --system --home "${APP_DIR}" --shell /usr/sbin/nologin cmis
fi
mkdir -p "${APP_DIR}/deploy" "${DATA_DIR}"

echo "[3/6] Sao chép mã nguồn CMIS hợp nhất vào ${APP_DIR}..."
if [[ -f "${SRC_DIR}/cardreader-central-server.js" ]]; then
  cp -f "${SRC_DIR}/cardreader-central-server.js" "${APP_DIR}/cardreader-central-server.js"
elif [[ -f "${SRC_DIR}/server/server.js" ]]; then
  cp -f "${SRC_DIR}/server/server.js" "${APP_DIR}/cardreader-central-server.js"
else
  echo "Không tìm thấy cardreader-central-server.js hoặc server/server.js trong ${SRC_DIR}"
  exit 1
fi
mkdir -p "${APP_DIR}/server"
ln -sf "${APP_DIR}/cardreader-central-server.js" "${APP_DIR}/server/server.js"
for d in backend frontend web node_modules; do
  if [[ -d "${SRC_DIR}/${d}" ]]; then
    rm -rf "${APP_DIR}/${d}"
    cp -R "${SRC_DIR}/${d}" "${APP_DIR}/${d}"
  fi
done
if [[ ! -d "${APP_DIR}/node_modules/mongodb" ]] && command -v npm >/dev/null 2>&1; then
  (cd "${APP_DIR}" && npm install --omit=dev --no-audit --no-fund)
fi
for f in package.json server-version.json README.md .env.example CAI_DAT_SERVER_24x7_MAC_LINUX.command CAI_DAT_SERVER_24x7_WINDOWS.bat; do
  [[ -f "${SRC_DIR}/${f}" ]] && cp -f "${SRC_DIR}/${f}" "${APP_DIR}/${f}"
done
cp -f "${SRC_DIR}/deploy/cmis.service" "${APP_DIR}/deploy/cmis.service"
cp -f "${SRC_DIR}/deploy/nginx-cmis.conf" "${APP_DIR}/deploy/nginx-cmis.conf"
chmod 755 "${APP_DIR}/cardreader-central-server.js"
chown -R cmis:cmis "${APP_DIR}" "${DATA_DIR}"

echo "[4/6] Cài đặt và kích hoạt dịch vụ systemd (cmis.service)..."
sed "s|cmis.io.vn|${DOMAIN}|g" "${APP_DIR}/deploy/cmis.service" > /etc/systemd/system/cmis.service
if grep -q "ADMIN_PASSWORD=DOI_MAT_KHAU_NAY" /etc/systemd/system/cmis.service; then
  INIT_PW="$(head -c 12 /dev/urandom | base64 | tr -dc 'A-Za-z0-9' | head -c 12)"
  sed -i "s|ADMIN_PASSWORD=DOI_MAT_KHAU_NAY|ADMIN_PASSWORD=${INIT_PW}|g" /etc/systemd/system/cmis.service
  echo "  -> Đã sinh mật khẩu khởi tạo ngẫu nhiên cho tài khoản 'admin': ${INIT_PW}"
fi
systemctl daemon-reload
systemctl enable --now cmis

echo "[5/6] Cấu hình Nginx Reverse Proxy (HTTP + WebSocket 2 chiều) cho ${DOMAIN}..."
sed "s|cmis.io.vn|${DOMAIN}|g" "${APP_DIR}/deploy/nginx-cmis.conf" > /etc/nginx/sites-available/cmis
ln -sf /etc/nginx/sites-available/cmis /etc/nginx/sites-enabled/cmis
rm -f /etc/nginx/sites-enabled/default
nginx -t
systemctl reload nginx

if command -v ufw >/dev/null 2>&1; then
  ufw allow 'Nginx Full' >/dev/null 2>&1 || true
fi

echo "[6/6] Kiểm tra cấp chứng chỉ HTTPS Let's Encrypt cho ${DOMAIN}..."
echo "  (Nếu đã trỏ DNS bản ghi A của ${DOMAIN} về IP VPS này, chạy lệnh sau để bật HTTPS tự động):"
echo "  sudo certbot --nginx -d ${DOMAIN} -d www.${DOMAIN}"
echo "=============================================================================="
echo " HOÀN TẤT! Dịch vụ CMIS đang chạy tại http://127.0.0.1:8080 -> http://${DOMAIN}"
echo " Xem nhật ký trực tiếp: sudo journalctl -u cmis -f"
echo "=============================================================================="
