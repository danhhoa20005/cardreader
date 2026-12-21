# Web Tổng — Server Trung Tâm (`cardreader-central-server.js`)

Nhánh **`server`** chứa trọn bộ mã nguồn **Web Tổng (Server Trung Tâm)** độc lập (`0` thư viện ngoài, không cần `npm install`), quản lý tập trung **2 ứng dụng Android TV Box tách biệt**:

1. **`cardreader` (`TV_BOX`, nhánh `main` kho `danhhoa20005/cardreader`)**: App Android TV Box Quẹt Thẻ USB (`:8686`).
2. **`paluzz` (`PALUZZ_BOX`, nhánh `main` kho `danhhoa20005/paluzz`)**: App Android TV Box Cầu Nối Máy Chấm Công Hikvision & FKAttend (`:8080`).

## 1. Tải riêng nhánh `server` & Chạy ngay (1 dòng lệnh)

```bash
git clone -b server --single-branch https://github.com/danhhoa20005/paluzz.git Server_TrungTam
cd Server_TrungTam
node cardreader-central-server.js
```
*(Hoặc tải từ nhánh `server` của kho `https://github.com/danhhoa20005/cardreader.git` — cả hai đều đồng bộ 100%).*

## 2. Truy cập & Vận hành

- Mở trình duyệt tại: `http://localhost:9090` (hoặc `http://<IP-LAN>:9090`).
- Tài khoản Quản trị viên lần đầu: `admin` / `admin123` (đổi mật khẩu ngay trong ngăn **Truy Cập Từ Nhà & Bảo Mật**).
- **Cùng mạng LAN**: Mọi TV Box chạy `cardreader` hoặc `paluzz` tự động bắt sóng UDP `53541` và hiện lên sau vài giây (`0` cần nhập IP).
- **Điều khiển song song 2 chiều (`Localhost ⇄ Web Tổng`)**:
  - Vẫn giữ nguyên điều khiển qua Localhost LAN của từng Box (`:8686` và `:8080`), tự động đồng bộ 2 chiều với Web Tổng.
  - Có sẵn nút **`🏠 Localhost LAN`** và **`🌐 Mở Giao Diện Localhost Từ Xa`** (`/remote-console/:deviceId/`) để mở nguyên giao diện Localhost gốc của cả `cardreader` và `paluzz` xuyên qua Internet.
  - **Chống sập 24/7**: Nếu Web Tổng tắt hoặc mất mạng, toàn bộ TV Box vẫn hoạt động độc lập 100% bình thường; Web Tổng bật lại tự kết nối lại ngay.
