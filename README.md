# Web Tổng — Server Trung Tâm (`cardreader-central-server.js` — `v1.0.28`)

Nhánh **`server`** chứa trọn bộ mã nguồn **Web Tổng (Server Trung Tâm)** độc lập (`0` thư viện ngoài, không cần `npm install`), quản lý tập trung **2 ứng dụng Android TV Box tách biệt** qua **WebSocket thời gian thực 2 chiều**:

1. **`cardreader` (`TV_BOX`, nhánh `main` kho `danhhoa20005/cardreader`, `v1.0.28`)**: App Android TV Box Quẹt Thẻ USB (`:8686`).
2. **`paluzz` (`PALUZZ_BOX`, nhánh `main` kho `danhhoa20005/paluzz`, `v2.18.0`)**: App Android TV Box Cầu Nối Máy Chấm Công Hikvision & FKAttend (`:8080`).

## 1. Tải riêng nhánh `server` & Chạy ngay (1 dòng lệnh)

```bash
git clone -b server --single-branch https://github.com/danhhoa20005/paluzz.git Server_TrungTam
cd Server_TrungTam
node cardreader-central-server.js
```
*(Hoặc bấm đúp trực tiếp file chạy 1-Click theo hệ điều hành: `Chay_Web_Tong_Windows.bat` trên Windows, `Chay_Web_Tong_Mac.command` trên macOS, hoặc `./chay-web-tong-linux.sh` trên Linux).*

## 2. Truy cập & Vận hành

- Mở trình duyệt tại: `http://localhost:9090` (hoặc `http://<IP-LAN>:9090`).
- Tài khoản Quản trị viên lần đầu: `admin` / `admin123` (đổi mật khẩu ngay trong ngăn **Hệ Thống & Cập Nhật GitHub**).
- **Cùng mạng LAN**: Mọi TV Box chạy `cardreader` hoặc `paluzz` tự động bắt sóng UDP `53541` và kết nối WebSocket `/ws/device` sau vài giây (`0` cần nhập IP).
- **Nhánh Cây 3 tầng (`Mạng LAN ▸ Máy TV Box (IP) ▸ Phần mềm`)**: Tự gom nhóm nhiều máy và nhiều phần mềm chạy chung 1 mạng LAN (hoặc 1 TV Box cài song song cả `CardReader :8686` lẫn `Paluzz :8080`) kèm ô tích chọn phân cấp.
- **Điều khiển song song 2 chiều (`Localhost ⇄ Web Tổng`)**:
  - Vẫn giữ nguyên điều khiển qua Localhost LAN của từng Box (`:8686` và `:8080`), tự động đồng bộ WebSocket 2 chiều với Web Tổng.
  - Có sẵn nút **`🏠 Localhost LAN`** và **`🌐 Mở Giao Diện Localhost Từ Xa`** (`/remote-console/:deviceId/`) để mở nguyên giao diện Localhost gốc của cả `cardreader` và `paluzz` xuyên qua Internet.
- **Tự động cập nhật từ GitHub cho cả 3**: Web Tổng tự kiểm tra nhánh `server` mỗi 15 phút (`server-version.json`), xác minh `SHA-256` + cú pháp CommonJS trong RAM, sao lưu `.bak` và Hot-Restart `0.25s` kèm tự Rollback; đồng thời cho phép bật/tắt hoặc kích hoạt kiểm tra cập nhật GitHub từ xa cho toàn bộ TV Box `cardreader` và `paluzz`.
- **Chống sập 24/7**: Nếu Web Tổng tắt hoặc mất mạng, toàn bộ TV Box vẫn hoạt động độc lập 100% bình thường; Web Tổng bật lại tự kết nối lại ngay.
