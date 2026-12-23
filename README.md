# CMIS (`cmis.io.vn`) — Hệ Thống Web Giám Sát & Điều Khiển Tập Trung (`v4.1.0`)

Phiên bản **`v3.4.2`** hợp nhất hoàn chỉnh dự án **`cmis-web` (`cmis.io.vn`)** với **`Server_TrungTam` (`chamcongBox`)** trong **1 file Node.js thuần độc lập duy nhất** (`cardreader-central-server.js` — `0` thư viện ngoài, không cần `npm install`), được quản trị đặc tả theo chuẩn **GitHub Spec Kit (`specify` v1.4.8 — `.specify/` & `specs/001-cmis-tvbox-ecosystem/`)**.

Hệ thống đồng thời quản lý ở quy mô **`5.000+` thiết bị** và tương thích 100% với cả **3 giao thức thiết bị**:
1. **`cardreader` (`TV_BOX`, `v3.1.4`, cổng LAN `:8686`)**: Android TV Box Quẹt Thẻ USB Đón Trả / Điểm Danh (`WebSocket /ws/device` + `/api/device/sync` + đường hầm Localhost 1:1 `/box/:slug/`).
2. **`paluzz` (`PALUZZ_BOX`, `v3.1.4`, cổng LAN `:8080`)**: Android TV Box Cầu Nối Máy Chấm Công Khuôn Mặt Hikvision & Vân Tay FKAttend (`WebSocket /ws/device` + đường hầm Localhost 1:1 `/box/:slug/` & `/remote-console/:deviceId/`).
3. **`cmis-agent` (`CMIS_HEARTBEAT`)**: Android Box gửi nhịp `POST /api/agent/v1/heartbeat` kèm xác thực Zero-Trust `X-Agent-Key` / `Bearer`.

---

## 1. Bấm chạy 1 lần biến Máy tính bất kỳ thành Server chạy ngầm 24/24 (Khuyên dùng)

Không cần biết câu lệnh hay tự cài đặt phần mềm, chỉ cần chép thư mục `Server_TrungTam` vào máy tính bỏ không (cắm dây mạng LAN) và **nhấp đúp chạy 1 lần duy nhất**:

- **Trên máy tính Windows 10 / 11 (PC hoặc Laptop bỏ không):**
  👉 Nhấp đúp **`CAI_DAT_SERVER_24x7_WINDOWS.bat`**
  *(Tự xin quyền Admin -> Tự tải Node.js 20 LTS nếu máy chưa có -> Tắt Sleep/Hibernate & tắt ngủ khi gập màn hình Laptop + tắt ngủ Card mạng LAN -> Tự mở Tường lửa cổng `9090` / `53541` / `5353` -> Đăng ký dịch vụ chạy ngầm 24/24 tự bật ngay khi có điện kể cả chưa đăng nhập Windows -> Tạo biểu tượng ngoài Desktop & mở sẵn `http://localhost:9090` — đóng cửa sổ Server vẫn chạy mãi mãi!)*

- **Trên máy tính macOS (Mac Mini / iMac / MacBook) hoặc Linux (Ubuntu Mini-PC):**
  👉 Nhấp đúp **`CAI_DAT_SERVER_24x7_MAC_LINUX.command`**
  *(Tự tải Node.js 20 LTS nếu chưa có -> Bật chống ngủ `caffeinate -isu` -> Đăng ký dịch vụ ngầm `LaunchAgent KeepAlive` / `systemd` tự chạy lại sau 2s & tự bật cùng nguồn điện -> Tạo lối tắt ngoài Desktop & mở `http://localhost:9090`!)*

```bash
# Chạy thực tế (tự động nạp file .env nếu có; mặc định cổng 9090 hoặc theo PORT trong .env):
node cardreader-central-server.js

# Hoặc chạy kèm dữ liệu mẫu 6 tỉnh/thành để trải nghiệm Sơ đồ Bezier & Bản đồ OpenStreetMap:
SEED_DEMO=1 node cardreader-central-server.js
```

- **Truy cập mạng nội bộ không lo đổi IP**: `http://cmis.local:9090` (hoặc `http://webtong.local:9090`).
- **Tài khoản quản trị lần đầu**: `admin` / `admin123` (hoặc giá trị `ADMIN_PASSWORD` đặt trong `.env`).

---

## 2. Cách triển khai chuẩn lên VPS Ubuntu cho tên miền chính thức `https://cmis.io.vn`

1. Trỏ 2 bản ghi DNS loại `A` của **`cmis.io.vn`** và **`www.cmis.io.vn`** về IP công cộng của VPS Ubuntu 22.04 / 24.04.
2. Sao chép thư mục này lên VPS và chạy **1 lệnh cài đặt tự động**:

```bash
sudo bash deploy/install-vps-cmis.sh cmis.io.vn
```

Script tự động cài Node.js 20, tạo user hệ thống `cmis`, kích hoạt dịch vụ `systemd` (`deploy/cmis.service`, lưu dữ liệu bền vững tại `/var/lib/cmis`), và cấu hình **Nginx Reverse Proxy** (`deploy/nginx-cmis.conf`) hỗ trợ đầy đủ **HTTP + WebSocket 2 chiều (`/ws/device`, `/ws/admin`, `/remote-console/`)**.

3. Bật chứng chỉ HTTPS miễn phí tự gia hạn với Let's Encrypt:

```bash
sudo certbot --nginx -d cmis.io.vn -d www.cmis.io.vn
```

*(Ngoài ra, nếu không thuê VPS mà đặt máy tính Server cắm dây LAN tại văn phòng/trường, bạn chỉ cần mở mục **🌐 Tên miền cmis.io.vn & Cài đặt** trên giao diện Web và dán **Cloudflare Named Tunnel Token** của tên miền `cmis.io.vn` — hệ thống tự tải `cloudflared` và kết nối `https://cmis.io.vn` về thẳng máy tính LAN không cần mở port modem).*

---

## 3. Các phân mục hợp nhất trên giao diện `cmis.io.vn` (`v3.4.2` — Chuẩn Apple HIG & Google Material 3)

- **Kiến trúc Đơn vị 2 Trục (Trường đa Tỉnh / đa Xã)**: Tách độc lập **Trường chủ quản** khỏi **Địa bàn Phân hiệu (`Tỉnh › Phường/Xã`)** — hỗ trợ đồng thời cây **`Theo Trường (Đa tỉnh/xã)`** và **`Theo Địa bàn (Tỉnh›Xã›PH)`** không nhân bản nút Trường, không lệch thống kê.
- **Giao diện chuẩn Apple HIG, Google Material 3 & WCAG 2.2 AA**: Tương phản màu toán học `>= 4.5:1` trên cả chế độ Sáng/Tối, chữ `SF Pro / Roboto` số thẳng cột, hiệu ứng kính mờ Vibrancy, vùng chạm `44pt/48dp`, chống phóng to Safari `>= 16px`, `safe-area-inset`, Thanh điều hướng đáy di động và PWA Manifest (`/manifest.webmanifest`).
- **Màn hình TV theo yêu cầu (On-Demand Screen)**: Mặc định `0` luồng chạy nền để điều khiển siêu nhẹ 5.000+ Box; chỉ truyền hình ảnh khi bấm **Chụp 1 ảnh** hoặc **Mở trực tiếp (90s · tối đa 12 luồng)** và gửi `stop_watch_screen` dừng tức thì trên Box khi tắt.
- **Bảo mật Zero-Trust & Mã hóa AES-256-GCM**: Mã hóa toàn bộ bí mật trên đĩa và bản sao lưu (`enc:gcm1:`), phiên băm `SHA-256`, xác thực 2 lớp TOTP 2FA + mã khôi phục, chống brute-force đa IP (`429`), tường lửa IP, chống CSRF/CSWSH (`403`), chuỗi băm kiểm toán `SHA-256` và phân quyền RBAC theo Tỉnh.

- **📊 Tổng quan vận hành**: KPI 4 cấp hành chính + 2 dòng Box (`CardReader` & `Paluzz`), tỷ lệ Box bật theo từng Tỉnh/Thành phố, cảnh báo mới, danh sách Box mất tín hiệu và phân bố phiên bản App.
- **🗺 Sơ đồ kết nối & Bản đồ**: Lọc 4 cấp `Tỉnh/Thành › Phường/Xã › Trường › Phân hiệu`, **Sơ đồ cây đường nối Bezier SVG**, **Bản đồ OpenStreetMap (Leaflet)**, **Sơ đồ mạng LAN tại điểm (`Modem › Switch › Android Box › Máy quét Hikvision / FK / USB`)**, kèm nút nhảy thẳng sang Điều khiển sâu, Web riêng từ xa, Bảo trì và Reset Box.
- **📺 Tường màn hình (TV Wall)**: Quan sát trực tiếp màn hình của hàng chục TV Box các trường cùng lúc theo thời gian thực.
- **🔔 Cảnh báo sự cố**: Tự phát hiện Box mất tín hiệu, máy chấm công LAN mất kết nối, trùng MAC, tồn thẻ chờ bù; hỗ trợ xác nhận **Đã nắm thông tin** + gửi tin báo động **Telegram / Webhook**.
- **🎛 Điều khiển từng TV Box & ☑ Điều khiển nhiều máy**: Xem & chạm click trực tiếp màn hình TV, phím D-Pad, gõ chữ từ xa, mở nguyên vẹn giao diện Localhost 5 phân khu từ xa, cấu hình chờ khi Box tắt điện.
- **🔗 Gán Box cho phân hiệu & 🏫 Đơn vị 4 cấp**: Quy trình gán Box theo MAC (tự đẩy tên `BOX-...` xuống TV Box qua WebSocket), chấm tọa độ GPS trực tiếp trên bản đồ, và nút **1-chạm tự tạo Đơn vị 4 cấp từ Nhóm Trường hiện có**.
- **👥 Người dùng & Phân quyền (RBAC)**: 3 vai trò (`Quản trị viên`, `Kỹ thuật vận hành`, `Chỉ xem`), giới hạn phạm vi quản lý theo từng Tỉnh/Thành phố + bảng **Nhật ký thao tác (`Audit Log`)**.
- **🌐 Tên miền `cmis.io.vn` & Hệ thống**: Quản lý Mã kết nối Box (`cmis-...`), tự động OTA GitHub cho cả 3, Lịch trình vận hành tự động 24/7 (`05:45` / `02:30` / `18:00`), và Sao lưu tự động xoay vòng 14 bản kèm khôi phục 1-chạm.

## Kiểm thử & kênh tự cập nhật an toàn (`v4.1.0`)

- Chạy toàn bộ kiểm thử: `npm test` (15 bộ E2E trong `tests/e2e`). Lọc theo tên: `npm test -- v402 v403`.
- Sau khi sửa `web/modules/*` hoặc `web/styles/*`: chạy `npm run build` để đóng gói vào `cardreader-central-server.js` và cập nhật SHA-256 trong `server-version.json`.
- Kiểm tra xuyên repo Android (paluzz, cardreader) chỉ chạy khi 2 repo nằm cạnh `Server_TrungTam` (hoặc đặt `CMIS_WORKSPACE_ROOT`). Nếu thiếu sẽ báo `NOT_RUN`, không tính là PASS.
- Quy trình phát hành: push nhánh `server` → GitHub Actions chạy `npm test` → **chỉ khi đạt** mới đẩy commit sang nhánh `server-stable` → máy chủ tự cập nhật từ `server-stable` (dò mỗi 3 phút hoặc nhận ping tức thì). Bản lỗi bị chặn ở nhánh `server`.
- Máy chủ cũ đang theo nhánh `server` được tự chuyển sang `server-stable` một lần khi lên v4.1.0.
