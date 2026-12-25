# Kiến Trúc Hệ Thống & Design System CMIS Web Tổng (`v5.6.1`)

Tài liệu đặc tả cấu trúc Full-Stack, Design System, quy trình tự cập nhật GitHub OTA và cơ chế vận hành quy mô **5.000+ Android TV Box** cho hệ thống **CMIS Web Tổng**.

---

## 1. Cấu Trúc Thư Mục Chuẩn (Clean Full-Stack Product Structure)

```text
Server_TrungTam/
├── ARCHITECTURE.md                       # Đặc tả kiến trúc hệ thống & Design System v5.6.1
├── README.md                             # Hướng dẫn cài đặt, vận hành & phát hành nhanh
├── package.json                          # Cấu hình Product, scripts kiểm định & driver MongoDB
├── server-version.json                   # Manifest SHA-256 + Git-Blob-SHA1 cho toàn bộ tệp Product
├── server.bat                            # Trình khởi chạy thông minh 1 chạm trên Windows
├── CAI_DAT_SERVER_24x7_WINDOWS.bat       # Bộ cài dịch vụ chạy ngầm 24/7 trên Windows
├── CAI_DAT_SERVER_24x7_MAC_LINUX.command # Bộ cài launchd / systemd 24/7 trên macOS & Linux
├── cardreader-central-server.js          # Hạt nhân HTTP/WebSocket + Embedded Brotli Fallback
│
├── backend/                              # Tầng Backend & Công cụ Phát hành
│   ├── server.js                         # Điểm vào chính thức (khởi chạy Supervisor + MongoDB + Core)
│   ├── mongodb-store.js                  # Tầng lưu trữ MongoDB 12 Collections + tự nhập dữ liệu cũ
│   ├── github-product-ota.js             # Động cơ tự cập nhật toàn bộ Product từ GitHub (0 cần git CLI)
│   ├── pack-release-zip.js               # Đóng gói Server_TrungTam.zip sạch 100% dữ liệu nhạy cảm
│   └── verify-release.js                 # 7 cổng kiểm định chất lượng trước khi phát hành / đẩy GitHub
│
├── frontend/                             # Tầng Giao diện Người dùng (Modular Frontend)
│   ├── index.html                        # Khung HTML5 chuẩn PWA / Apple HIG / WCAG 2.2 AA
│   ├── design-system/                    # Hệ thống Thiết kế (CMIS Enterprise Design System)
│   │   ├── tokens.json                   # Đặc tả token máy đọc (Màu, Chữ, Lưới 4pt, Tương phản, Minh họa)
│   │   └── tokens.css                    # Biến CSS ngữ nghĩa Sáng/Tối, Sidebar đồng bộ & Mật độ hiển thị
│   ├── styles/
│   │   ├── portal-core.css               # Bố cục cốt lõi, bảng, biểu mẫu, hộp thoại xác nhận nguy hiểm
│   │   └── cmis-ux.css                   # Kiến trúc 6 phân hệ, sơ đồ minh họa, cây đơn vị & responsive
│   ├── core/
│   │   └── portal-core.js                # Động cơ trạng thái WebSocket, Sơ đồ LAN/Bezier, Bản đồ & API client
│   ├── modules/                          # 7 Module Kiến trúc Thông tin Tác vụ (Task-Based UX)
│   │   ├── 01-ia-router.js               # Bộ định tuyến 6 menu phẳng, Ctrl+K & Bảng điều hành Tổng quan
│   │   ├── 02-device-workspace.js        # Không gian Thiết bị & Chi tiết TV Box 4 Tab hợp nhất
│   │   ├── 03-contextual-bulk.js         # Thanh điều khiển hàng loạt xuất hiện theo ngữ cảnh chọn máy
│   │   ├── 04-unified-monitoring.js      # Giám sát hợp nhất (Bản đồ GPS + Sơ đồ LAN/Cây + TV Wall)
│   │   ├── 05-alerts-settings.js         # Cảnh báo chẩn đoán, Nhật ký kiểm toán & Cài đặt Theme/Design System
│   │   ├── 06-guide-theme.js             # Quản lý Theme (Sáng/Tối/Tự động), Mật độ & Trung tâm Hướng dẫn
│   │   └── 07-region-workspace.js        # Vùng quản lý đa Tỉnh/Xã, Phân quyền kỹ thuật vùng & Báo cáo CSV
│   └── public/
│       ├── favicon.svg
│       ├── apple-touch-icon.svg
│       ├── manifest.webmanifest
│       └── illustrations/                # Bộ 8 biểu tượng thực thể phần cứng & đơn vị chuẩn Vector 64x64
│
├── web/                                  # Bộ đồng bộ 2 chiều Frontend <-> Embedded Brotli Bundle
│   ├── build-bundle.js                   # Biên dịch, kiểm tra cú pháp vm.Script & ký SHA-256 manifest
│   ├── styles/cmis-ux.css
│   └── modules/01..07-*.js
│
├── deploy/                               # Cấu hình triển khai máy chủ Linux VPS / Nginx / Systemd
│   ├── cmis.service
│   ├── install-vps-cmis.sh
│   └── nginx-cmis.conf
│
└── tests/                                # Hệ thống 34 bộ kiểm thử tự động End-to-End (E2E)
    ├── run-all.js
    └── e2e/
```

---

## 2. Kiến Trúc Thông Tin 6 Phân Hệ (6-Pillar Task-Based IA)

1. **Tổng quan (`overview`):** Lộ trình 4 bước, Trợ lý tự khắc phục sự cố 1 chạm, Dải Vùng quản lý, 4 KPI thời gian thực và Bảng điều hành nhanh TV Box.
2. **Thiết bị (`devices`):** Gộp *Danh sách & Điều khiển*, *Bảng 5.000+ máy* và *Chờ gán phân hiệu*. Toàn bộ thao tác 1 TV Box gói gọn trong **4 Tab Chi tiết** (*1. Điều khiển · 2. Giao diện gốc 1:1 · 3. Cấu hình & Cập nhật · 4. Lịch sử & Kỹ thuật*). Tích chọn nhiều Box sẽ mở **Thanh Điều khiển hàng loạt theo ngữ cảnh**.
3. **Khu vực & Đơn vị (`units`):** Quản lý *Vùng quản lý* (gộp linh hoạt nhiều Tỉnh và/hoặc Xã/Phường lẻ không nhân đôi số liệu), *Cây đơn vị 4 cấp* (hỗ trợ Trường đa tỉnh/xã) và *Báo cáo khu vực*.
4. **Giám sát (`monitoring`):** Dùng chung **1 bộ lọc địa bàn & trạng thái** xuyên suốt 3 chế độ: *Bản đồ GPS*, *Sơ đồ mạng LAN 4 tầng / Cây Bezier 3 trục / Kiến trúc* (xuất `.svg` 1 chạm) và *Màn hình trực tiếp TV Wall* (chỉ bật luồng khi cần xem để bảo vệ hiệu năng 5.000+ Box).
5. **Cảnh báo (`alerts`):** Chẩn đoán tự động 6 nhóm sự cố kèm nút sửa nhanh, *Lịch sử lệnh* và *Nhật ký kiểm toán bảo mật*.
6. **Cài đặt (`settings`):** *Tài khoản, 2FA & Studio Giao diện / Design System* (mọi vai trò), *Hệ thống, MongoDB & GitHub OTA*, *Người dùng & Phân quyền Vùng*, *Bảo mật nâng cao* (Admin).

---

## 3. Quy Tắc CMIS Enterprise Design System

- **Màu sắc có chủ đích (Intentional Color Grammar):**
  - **Mặc định Nền Sáng (`data-theme="light"`):** Đồng bộ xuyên suốt từ Màn hình Đăng nhập, Thanh Menu trái (Sidebar), Thanh công cụ trên (Topbar) tới Không gian làm việc và Sơ đồ.
  - **Xanh dương chủ đạo (`#1d5fe0` / `#2563eb`):** Hành động chính, bước đang thực hiện và mục đang chọn.
  - **Xanh lá dịu (`#15803d` / `#10b981`):** Thiết bị trực tuyến, bước hoàn tất, hệ thống an toàn.
  - **Vàng hổ phách (`#b45309` / `#f59e0b`):** Thiết bị bảo trì, thiếu Trợ năng hoặc chờ đồng bộ.
  - **Đỏ tách biệt (`#dc2626`):** Vùng nguy hiểm (`.danger-zone-strip`) kèm hộp thoại xác nhận tích chọn rõ ràng (`openDangerConfirmModal`), tuyệt đối không dùng `window.confirm`.
- **Thuần chữ & Biểu tượng thực thể chuẩn xác:**
  - `0` hình minh họa poster giả lập không đúng thực tế, `0` icon trang trí nhỏ gây nhiễu trên menu/nút bấm, `0` emoji; chỉ sử dụng **10 biểu tượng Vector hình học chuẩn xác (`.svg`)** tại đúng vị trí nhận diện thương hiệu (`favicon.svg`, `apple-touch-icon.svg`) và nút thực thể phần cứng / đơn vị (`64x64`).
- **Tương phản & Khả năng tiếp cận:**
  - Đạt chuẩn toán học **WCAG 2.2 AA (`>= 4.5:1`)** và **AAA (`>= 12:1` cho chữ chính)** trên cả hai nền Sáng và Tối.
  - Vùng chạm tối thiểu `44px` (`48px` trên màn cảm ứng), hỗ trợ hai mật độ hiển thị (`Thoáng chuẩn` và `Thu gọn 5.000+ Box`) cùng hai phong cách thanh Menu trái (`Đồng bộ nền Sáng/Tối` và `Tương phản tối`).

---

## 4. Chu Trình Phát Hành & Tự Cập Nhật GitHub OTA An Toàn

1. `npm run build` (`node web/build-bundle.js --from-frontend`): Đồng bộ 2 chiều `frontend/` <-> `web/` <-> `cardreader-central-server.js` và ký SHA-256 + Git-Blob-SHA1 cho toàn bộ tệp Product vào `server-version.json`.
2. `npm run release:verify`: Chạy **7 Cổng Kiểm Định Phát Hành** (cú pháp, đồng bộ phiên bản, toàn vẹn SHA-256, quét rò rỉ bí mật, hợp đồng giao diện Sáng/0-emoji, đóng gói thử ZIP sạch, kiểm tra MongoDB driver).
3. `npm test`: Thực thi toàn bộ **34 bộ kiểm thử E2E**.
4. Đẩy nhánh `server` lên GitHub -> GitHub Actions kiểm định trên môi trường Ubuntu + MongoDB 7 sạch -> tự động phát hành sang nhánh `server-stable` -> các máy chủ cài từ file ZIP tự động nhận bản mới mà không làm gián đoạn kết nối TV Box 24/7.
