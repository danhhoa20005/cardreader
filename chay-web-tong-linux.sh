#!/usr/bin/env bash
set -e
cd "$(dirname "$0")"

if ! command -v node >/dev/null 2>&1; then
  echo "======================================================================"
  echo " [CHƯA CÀI NODE.JS] Máy tính Linux này chưa cài Node.js."
  echo " Hãy cài đặt bằng: sudo apt update && sudo apt install -y nodejs"
  echo "======================================================================"
  exit 1
fi

echo "Đang khởi chạy Web Tổng Quản Trị TV Box (cardreader + paluzz) tại http://localhost:9090 ..."
if command -v xdg-open >/dev/null 2>&1; then
  (sleep 1.4 && xdg-open "http://localhost:9090" >/dev/null 2>&1 || true) &
fi
exec node "./cardreader-central-server.js"
