# CMIS (`cmis.io.vn`) — Hệ Thống Server Giám Sát & Điều Khiển Tập Trung TV Box (`v6.0.5`)

Sản phẩm **Full-Stack Server hoàn chỉnh** (`Backend Node.js` + `MongoDB 12 Collections` + `CMIS Enterprise Design System` + `Giao diện Sáng/Tối đồng bộ & Bộ 10 Biểu tượng Vector Chuẩn` + `Tài khoản Demo Sandbox độc lập test/123456 đủ 100 máy` + `Tự động cập nhật GitHub OTA 24/7`), thiết kế chuyên dụng để vận hành **5.000 – 50.000+ Android TV Box** (Phần mềm Quẹt thẻ `CardReader` & Chấm công `Paluzz`) theo mô hình **Vùng quản lý › Tỉnh/Thành › Phường/Xã › Trường › Phân hiệu**.

> Xem tài liệu đặc tả chi tiết cấu trúc dự án & Design System tại `ARCHITECTURE.md`.

---

## 1. Cấu Trúc Sản Phẩm Phát Hành (`v6.0.5`)

```text
Server_TrungTam/
├── ARCHITECTURE.md                       # Đặc tả kiến trúc hệ thống & CMIS Enterprise Design System v6.0.5
├── backend/                              # Tầng Backend, MongoDB Storage, GitHub Auto-OTA & Release Gates
│   ├── server.js                         # Điểm khởi chạy chính (`npm start` / `node backend/server.js`)
│   ├── mongodb-store.js                  # Lưu trữ chính thức MongoDB (12 Collections + Index + Auto-mongod)
│   ├── github-product-ota.js             # Tự động đồng bộ Backend + Frontend từ GitHub (`server-stable`)
│   ├── pack-release-zip.js               # Đóng gói ZIP phát hành sạch (`npm run pack:zip`)
│   └── verify-release.js                 # 7 cổng kiểm định phát hành (`npm run release:verify`)
├── frontend/                             # Tầng Frontend Web Tổng CMIS (mặc định giao diện Sáng, WCAG 2.2 AA)
│   ├── index.html                        # Khung ứng dụng & Màn hình Đăng nhập minh họa chuẩn Enterprise
│   ├── design-system/                    # Hệ thống Token màu/chữ/lưới 4pt (`tokens.json` & `tokens.css`)
│   ├── styles/                           # Bố cục cốt lõi (portal-core.css) & Giao diện 6 trụ cột (cmis-ux.css)
│   ├── core/portal-core.js               # Đồng bộ WebSocket 2 chiều, Localhost 1:1 Proxy, Bản đồ & Sơ đồ LAN
│   ├── modules/01..07-*.js               # 7 Module UX (Điều hướng, Thiết bị, Hàng loạt, Giám sát, Cài đặt/OTA, Hướng dẫn, Khu vực)
│   └── public/                           # Favicon, Apple Touch Icon, PWA Manifest & Bộ 8 Icon Thực thể Vector (.svg)
├── node_modules/                         # Kèm sẵn driver `mongodb` v7 thuần JS (giải nén là chạy ngay)
├── web/build-bundle.js                   # Trình đồng bộ 2 chiều Frontend <-> Backend Runtime & SHA-256 Manifest
├── deploy/                               # Triển khai Production trên VPS Ubuntu 22.04/24.04 (MongoDB 7 + Nginx + systemd + SSL)
├── Cong_Cu_Mo_Khoa_TVBox/                # Công cụ nạp quyền Device Owner 1 lần cho TV Box lúc xuất kho
├── server.bat                            # Bấm đúp chạy ngay Server 24/7 & mở Web Tổng trên Windows
├── CAI_DAT_SERVER_24x7_WINDOWS.bat       # Bộ cài đặt hệ thống trọn gói A–Z chạy ngầm 24/7 trên Windows
└── CAI_DAT_SERVER_24x7_MAC_LINUX.command # Bấm đúp 1 lần cài đặt & chạy ngầm 24/7 trên macOS / Linux
```

---

## 2. Giao Diện Quản Trị 6 Trụ Cột Đầy Đủ & Dễ Vận Hành

1. **`1. Tổng quan`:** Thanh sức khỏe Máy chủ trực tiếp, Trung tâm thao tác nhanh toàn hệ thống, Lộ trình 4 bước triển khai, Dải tình trạng theo Vùng và Bảng điều khiển nhanh danh sách TV Box ngay trên trang đầu.
2. **`2. Thiết bị`:** Hợp nhất 4 chế độ (`Danh sách & Điều khiển`, `Theo Điểm / Phân hiệu`, `Bảng 5.000+ máy`, `Chờ gán phân hiệu`); tìm kiếm đa từ khóa/danh sách ID/toán tử chuyên sâu, bộ lọc địa bàn 5 cấp & tiêu chí kỹ thuật đồng bộ 100%, lưu bộ lọc thường dùng; thanh thao tác hàng loạt đa điểm; không gian chi tiết 1 Box gồm Dải tóm tắt + 4 tab (`1. Điều khiển`, `2. Giao diện gốc 1:1`, `3. Cấu hình & Cập nhật`, `4. Lịch sử & Kỹ thuật`).
3. **`3. Khu vực & Đơn vị`:** Quản lý `1. Vùng quản lý` (gom Tỉnh trọn vẹn hoặc Xã/Phường riêng lẻ không trùng lặp, giao Kỹ thuật viên phụ trách), `2. Cây đơn vị 4 cấp` (hỗ trợ 1 trường có phân hiệu ở nhiều xã/tỉnh khác nhau) và `3. Báo cáo khu vực` xuất Excel (`.csv`).
4. **`4. Giám sát`:** Dùng chung một bộ lọc địa bàn cho `1. Bản đồ vị trí`, `2. Sơ đồ mạng LAN` và `3. Màn hình trực tiếp (TV Wall)` theo cơ chế bật hình theo yêu cầu (on-demand) tiết kiệm băng thông.
5. **`5. Cảnh báo`:** Gồm `1. Cảnh báo & Chẩn đoán`, `2. Lịch sử lệnh & Hoạt động` và `3. Nhật ký hệ thống & Kiểm toán` (hợp nhất sự kiện thiết bị, cảnh báo máy chủ và chuỗi kiểm toán bảo mật SHA-256).
6. **`6. Cài đặt`:** Phân quyền chặt theo vai trò (`Admin`, `Operator`, `Viewer`) với `1. Tài khoản của tôi` (Mật khẩu, 2FA OTP, Sáng/Tối), `2. Hệ thống & OTA` (thanh nhảy nhanh 7 phân khu: Sức khỏe Server, Mạng & Tên miền, Lịch 24/7, Sao lưu, GitHub Auto-OTA, MongoDB 12 Collections, Email/Telegram), `3. Người dùng & Phân quyền` và `4. Bảo mật & Phiên`.
- **Tìm kiếm & Lệnh nhanh (`Ctrl+K` / `Cmd+K`):** Tìm tức thì TV Box theo mã ID/MAC/IP/Trường hoặc nhảy thẳng tới bất kỳ chức năng quản trị nào.

---

## 3. Ba Phương Án Triển Khai Phát Hành

### Phương án A — Cài 1 chạm trên Máy chủ Windows / macOS / Linux tại Đơn vị
1. Giải nén `Server_TrungTam.zip`.
2. Trên **Windows**: nhấp đúp `CAI_DAT_SERVER_24x7_WINDOWS.bat`.  
   Trên **macOS / Linux**: nhấp đúp `CAI_DAT_SERVER_24x7_MAC_LINUX.command`.
3. Bộ cài tự động chuẩn bị Node.js 20 LTS, MongoDB, công cụ Cloudflare Tunnel, mở tường lửa LAN (`5008/tcp`, `53541/udp`, `5353/udp`), đăng ký dịch vụ chạy ngầm 24/7 tự bật lại khi có điện và mở trình duyệt tại `http://localhost:5008`.

### Phương án B — Triển khai Production trên VPS Ubuntu 22.04 / 24.04 (`https://cmis.io.vn`)
```bash
sudo bash deploy/install-vps-cmis.sh cmis.io.vn
sudo certbot --nginx -d cmis.io.vn -d www.cmis.io.vn
```
Tự động cài đặt Node.js 20, MongoDB 7.0, dịch vụ `systemd` (`cmis.service` có bảo vệ `ProtectSystem=strict`), sinh mật khẩu khởi tạo ngẫu nhiên và cấu hình Nginx Reverse Proxy hỗ trợ đầy đủ WebSocket 2 chiều (`/ws/`, `/box/`, `/remote-console/`).

### Phương án C — Tự động cập nhật nóng từ GitHub (`Auto-OTA 24/7`)
- Mọi thay đổi đẩy lên nhánh `server` sẽ được GitHub Actions (`.github/workflows/server-auto-ota.yml`) chạy đủ **7 cổng `npm run release:verify`** và **34 bộ kiểm thử E2E (`npm test`)** trên container `mongo:7` thực tế.
- **Chỉ khi đạt 100%**, commit mới được tự động promote sang nhánh `server-stable` để các máy chủ đang vận hành kéo code mới, kiểm tra cú pháp trong RAM, sao lưu `.bak`/`.ota-backup/` và khởi động nóng `< 0.5 giây` (tự động Rollback nếu `/api/health` không phản hồi).

---

## 4. Lệnh Kiểm Định, Kiểm Thử & Đóng Gói Phát Hành

```bash
npm run build            # Đồng bộ 2 chiều frontend/ <-> web/ <-> runtime & cập nhật SHA-256 manifest
npm run release:verify   # Chạy 7 cổng kiểm định phát hành (cú pháp, phiên bản, SHA-256, quét secret, ZIP sạch)
npm test                 # Chạy trọn bộ 35 bài kiểm thử E2E (bao gồm Khóa cứng Bật hết mới hiện & cho Đăng nhập v5.5.2, MongoDB 7.0, Auto-OTA, RBAC, Sơ đồ & Hồ sơ 2D)
npm run pack:zip         # Xuất gói phát hành sạch ra ~/Downloads/Server_TrungTam.zip
npm start                # Khởi chạy Server Full-Stack + MongoDB + Watchdog 24/7
```

---

## 5. Checklist Bảo Mật Trước Khi Đưa Vào Vận Hành Chính Thức

1. **Đổi mật khẩu quản trị & Bật xác thực 2 lớp (2FA):** Đăng nhập Web Tổng → `6. Cài đặt → Tài khoản của tôi` → đổi mật khẩu mạnh và bật mã OTP 2 lớp cho cả `admin` và `admin_phu`.
2. **Không dùng chung 1 Cloudflare Tunnel Token trên nhiều máy:** Chỉ nạp `Cloudflare Tunnel Token` của tên miền chính thức trên **duy nhất 1 máy chủ chính** (các máy thử nghiệm dùng mạng LAN hoặc nút `Link từ xa nhanh` `trycloudflare.com` để không tranh chấp lưu lượng tên miền).
3. **Bật kênh cảnh báo tự động & Sao lưu:** Mở `6. Cài đặt → Hệ thống & OTA` để bật cảnh báo Email/Telegram khi có TV Box mất kết nối và tải định kỳ bản sao lưu mã hóa `AES-256-GCM (.enc.json)` ra ngoài máy chủ.
