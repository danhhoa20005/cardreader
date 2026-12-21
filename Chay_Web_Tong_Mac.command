#!/bin/zsh
cd "$(dirname "$0")" || exit 1

export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
if ! command -v node >/dev/null 2>&1; then
  echo "======================================================================"
  echo " [CHƯA CÀI NODE.JS] Máy tính macOS này chưa cài Node.js."
  echo " Hãy tải tại https://nodejs.org hoặc chạy: brew install node"
  echo "======================================================================"
  read -r "?Nhấn Enter để đóng..."
  exit 1
fi

echo "Đang khởi chạy Web Tổng Quản Trị TV Box (cardreader + paluzz) tại http://localhost:9090 ..."
(sleep 1.4 && open "http://localhost:9090" >/dev/null 2>&1) &
exec node "./cardreader-central-server.js"
