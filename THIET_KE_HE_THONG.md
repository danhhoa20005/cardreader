# Thiết Kế Hệ Thống Chuẩn Chỉnh — `chamcongBox` (2 Ứng Dụng Android TV Box + Web Tổng)

Hệ thống **`chamcongBox`** bao gồm **2 ứng dụng cài trên Android TV Box (`.apk`)** hoạt động độc lập 24/7 tại các cổng trường / cơ quan (không dùng phần mềm cài trên PC tại điểm chấm), kết hợp cơ chế điều khiển song song qua **Localhost mạng LAN** và **Web Tổng (`Server_TrungTam`)**:

1. **`cardreader/` (`CardReader_v3.1.4_LAN_8686.apk` — `com.example.cardreader`)**: **App Android TV Box Quẹt Thẻ USB** (`dontrahs.com` / `diemdanhhs.com` / `paluzz.com`), cổng Localhost LAN + WebSocket `:8686` (bảo mật khóa IP chống dò PIN + chặn CSRF/CSWSH), tự cài OTA ngầm trên Device Owner / Root `su`, tích hợp chứng chỉ Let's Encrypt `ISRG Root X1` & TLS SNI/IPv4 cho TV Box Android 6.0+.
2. **`paluzz/` (`ChamCong_DiemDanh_v3.1.4.apk` — `com.edusing.chamcongtvbox`)**: **App Android TV Box Cầu Nối Máy Chấm Công 24/7** (nối trực tiếp máy khuôn mặt Hikvision ISAPI/SADP `:80/:443` & máy vân tay/thẻ FKAttend `:5005`, tự bắt đầu trực chấm công ngay khi nối máy, đẩy bù hàng đợi `push_pending`), cổng Localhost LAN + WebSocket `:8080`.
3. **`Server_TrungTam/` (`cardreader-central-server.js` — `v3.4.2`)**: **Web Tổng Quản Trị Tập Trung (`cmis.io.vn` / `:9090` / `http://cmis.local:9090`)** quản lý `5.000+` Android TV Box theo kiến trúc **2 trục Trường đa Tỉnh/Xã (`ORG` & `GEO`)**, giao diện chuẩn **Apple HIG + Google Material 3 + WCAG 2.2 AA**, bảo mật **Zero-Trust AES-256-GCM + TOTP 2FA + RBAC theo Tỉnh**, **Màn hình trực tiếp theo yêu cầu (On-Demand `<= 12` luồng + `stop_watch_screen`)**, đường hầm Localhost 1:1 `/box/:slug/` và tự cập nhật Hot-OTA từ GitHub có kiểm định 3 lớp.

---

## 1. Sơ Đồ Kiến Trúc 2 App Android TV Box & Web Tổng

```mermaid
flowchart TB
    subgraph Central["Tầng Điều Hành Tập Trung — Web Tổng (:9090)"]
        Admin["Trình duyệt Quản trị<br/>(Xem & điều khiển từ xa)"]
        Tunnel["Cloudflare Tunnel (Tùy chọn Internet)"]
        WebTong["Server_TrungTam / cardreader-central-server.js<br/>HTTP + WebSocket :9090 • Phát sóng LAN UDP :53541"]
        Admin <-->|"HTTPS / WSS"| Tunnel
        Tunnel <--> WebTong
        Admin <-->|"Mạng nội bộ :9090"| WebTong
    end

    subgraph Box1["App Android TV Box 1 — cardreader (v1.0.28 .apk)"]
        CR["Android TV Box cài cardreader.apk<br/>Giao diện TV 16:9 + Remote D-Pad<br/>Localhost LAN :8686 (diemdanh.local:8686)"]
        USB["4–5 Đầu đọc thẻ USB HID cắm trực tiếp vào Box"]
        WebEdu["dontrahs.com / diemdanhhs.com / paluzz.com"]
        LanUser1["Điều khiển qua Localhost LAN (:8686)"]
        USB -->|"Đa luồng + Lưu tạm khi mất mạng"| CR
        CR <-->|"WebView Kiosk 24/7 + Làm mới 03:00 sáng"| WebEdu
        LanUser1 <--> CR
    end

    subgraph Box2["App Android TV Box 2 — paluzz (v2.18.0 .apk)"]
        PZ["Android TV Box cài paluzz.apk<br/>Giao diện TV 16:9 60fps + Remote D-Pad<br/>Localhost LAN 5 Phân Khu :8080"]
        Hik["Máy khuôn mặt Hikvision (:80 / :443)"]
        FK["Máy vân tay / thẻ FKAttend (:5005)"]
        ApiEdu["Cloud API (PALUZZ / DIEMDANH / DONTRA)"]
        LanUser2["Điều khiển qua Localhost LAN (:8080)"]
        Hik <--> PZ
        FK <--> PZ
        PZ -->|"Trực quét 24/7 + Queue chờ bù"| ApiEdu
        LanUser2 <--> PZ
    end

    WebTong <-->|"Đồng bộ 2 chiều + Đường hầm /remote-console/:id/"| CR
    WebTong <-->|"Đồng bộ 2 chiều + Đường hầm /remote-console/:id/"| PZ
```

---

## 2. Thiết Kế Chuẩn Chỉnh Cho Phần Cứng Android TV Box (TV 16:9, Remote D-Pad & RAM 1–2GB)

Vì cả `cardreader` và `paluzz` đều chạy trực tiếp trên **Android TV Box** (thường dùng chip Amlogic / Allwinner / Rockchip, RAM 1–2GB, điều khiển bằng **Remote TV D-Pad** hoặc cắm chạy ngầm 24/7 không màn hình), giao diện trên TV Box được thiết kế tối ưu riêng cho phần cứng Box:

- **Bố cục TV 16:9 chống tràn viền (Overscan-Safe & 720p/1080p Adaptive)**:
  - Trên `cardreader` (`activity_main.xml`): Chia 2 cột tỷ lệ co giãn tự động (`layout_weight="1.32" : "1"`, lề an toàn `22dp`) hiển thị vừa khít trên cả TV Box HD `720p` (`960dp`) lẫn Full HD `1080p` / `4K`, tích hợp sẵn ô nhập **Tên riêng TV Box** & **Nhóm phân loại / Trường** ngay trên màn hình TV.
  - Trên `paluzz` (`DeviceUiSpec.kt`, `CentralServerCard.kt`): Tự nhận diện Android TV Box (kể cả Box AOSP không chuẩn Leanback), hiển thị thanh điều hướng bên trái + lưới 2 cột cân đối.
- **Điều hướng Remote TV D-Pad rõ nét từ khoảng cách 2–3m**:
  - Toàn bộ ô nhập và nút bấm trên cả 2 App TV Box đều có **viền sáng Focus Ring nổi bật (`#38BDF8` / `tvFocusRing` dày `2.5dp–2.8dp`)** và luồng phím `Lên / Xuống / Trái / Phải / OK` liền mạch, không bị kẹt con trỏ Remote.
- **Độ mượt 60 FPS trên TV Box cấu hình thấp & Vận hành 24/7**:
  - Trên `paluzz` (`LiquidGlassSurface.kt`): Tự động rút gọn bóng đổ nặng và bỏ 4 lớp vẽ đè shader khi chạy trên GPU của TV Box (`ui.isTvDevice`), giảm 75% tải GPU để cuộn Remote mượt 60 FPS.
  - Trên `cardreader`: Tự phục hồi nhân WebView nếu tràn RAM (`onRenderProcessGone`), tự làm mới nhẹ lúc `03:00` sáng, Kiosk Watchdog `18s` tự bật lại khi bị bấm nhầm nút Home trên Remote TV, và lưu thẻ ngoại tuyến khi rớt mạng.

---

## 3. Điều Khiển Song Song & Đồng Bộ 2 Chiều (`Localhost LAN ⇄ Web Tổng`)

| Phương thức | Hoạt động trên `cardreader` (App TV Box 1) | Hoạt động trên `paluzz` (App TV Box 2) |
| :--- | :--- | :--- |
| **1. Trực tiếp trên TV Box (Remote TV)** | Cài hệ thống Web, tài khoản, đặt Tên riêng & Nhóm phân loại, xem mã QR LAN & mã ghép nối 6 số | Chuyển 3 chế độ, quản lý máy Hikvision/FK, đặt Tên riêng & Nhóm phân loại, bật Kiosk 24/7 |
| **2. Qua Localhost LAN (Độc lập 100%)** | `http://dontra.local:8686` hoặc `http://<IP-Box>:8686` (tự gom nhóm & chọn nhiều Box trong LAN) | `http://<IP-Box>:8080` — giao diện 5 phân khu đầy đủ (Màn hình TV, Máy chấm, Nhân sự, Nhật ký, Hệ thống) |
| **3. Qua Web Tổng (`:9090` / Internet)** | Xem ảnh TV mượt (`Image.decode()`), chạm click TV, quẹt thẻ thử, đổi cấu hình chờ, mở giao diện `:8686` gốc từ xa | Xem ảnh TV mượt, chạm click TV, quét/nối Hikvision & FK, đẩy nhân sự, mở full giao diện `:8080` gốc từ xa |
| **4. Đồng bộ 2 chiều & Chống sập** | Sửa ở Localhost `:8686` hoặc trên TV → tự cập nhật ngược lên Web Tổng; Web Tổng tắt thì Box vẫn chạy 24/7 | Sửa ở Localhost `:8080` hoặc trên TV → tự cập nhật ngược lên Web Tổng; Web Tổng tắt thì Box vẫn chấm 24/7 |

---

## 4. Quy Trình WebSocket 2 Chiều Khép Kín Toàn Hệ Thống (4 Kênh Thời Gian Thực + Dự Phòng HTTP)

Toàn bộ luồng sự kiện (quẹt thẻ USB, chấm khuôn mặt Hikvision, chấm vân tay FK, chạm điều khiển TV, đổi cấu hình) vận hành xuyên suốt bằng **4 kênh WebSocket RFC 6455 hai chiều** với độ trễ `< 150ms` (tự động chuyển sang HTTP nếu mạng trung gian chặn WS):

1. **`ws://<IP-Box>:8686/ws` (trên App TV Box `cardreader`)**: Máy chủ WebSocket nhúng trực tiếp trong `LanHttpServer.kt` đẩy tức thì `live_push` (`status` + `peers`) ngay khi có thẻ quẹt hoặc đổi trạng thái, đồng thời nhận lệnh 2 chiều `api_req` ⇄ `api_res`.
2. **`ws://<IP-Box>:8080/ws` (trên App TV Box `paluzz`)**: Máy chủ WebSocket nhúng trực tiếp trong `LocalWebConsoleServer.kt` xác thực token, đẩy tức thì lượt chấm công mới và nhận lệnh RPC `api_req` ⇄ `api_res`.
3. **`ws://<Web-Tổng>:9090/ws/device` (từ cả 2 App TV Box về Web Tổng)**: Kết nối WebSocket bền vững có Ping/Pong 15s, đẩy tức thì trạng thái mới ngay khi phát sinh sự kiện phần cứng trên Box (debounce `150–240ms`), truyền khung hình TV trực tiếp và nhận lệnh từ xa.
4. **`ws://<Web-Tổng>:9090/ws/admin` & `/remote-console/:deviceId/ws` (từ Trình duyệt Quản trị tới Web Tổng & xuyên vào Localhost Box)**: Thực thi lệnh điều khiển 2 chiều `admin_cmd` ⇄ `admin_cmd_res` không cần mở kết nối HTTP mới, đồng thời nối thông WebSocket của giao diện Localhost gốc khi mở từ xa qua đường hầm `/remote-console/:deviceId/`.

---

## 5. Cấu Trúc Nhánh Cây Đa Tầng (`Mạng LAN ▸ Máy TV Box (IP) ▸ Nhiều Phần Mềm`)

- **Dò tìm đa phần mềm trên cùng 1 IP và toàn mạng LAN**: `CardReader` (`:8686`) tự động dò đồng thời cả các cổng `CardReader` (`8686`, `8888`, `8386`, `18080`) lẫn cổng `Paluzz Chấm Công` (`:8080` qua `/api/lan/identity`) trên cả các máy lân cận và chính chiếc TV Box hiện tại (trường hợp 1 TV Box cài song song cả 2 phần mềm).
- **Hiển thị Nhánh Cây 3 tầng trực quan (trên cả `CardReader` Localhost `:8686` và `Web Tổng` `:9090`)**:
  - **Chế độ 1 (`Mạng LAN ▸ Máy IP ▸ Phần mềm`)**: Tách rõ từng mạng LAN (`/24` / Nhóm trường) → từng máy TV Box theo IP → từng phần mềm đang chạy trên máy đó (`CardReader • Đón Trả / Điểm Danh / PALUZZ Web` hoặc `Paluzz • Cầu nối Máy chấm công`).
  - **Chế độ 2 (`Mạng LAN ▸ Phần mềm ▸ Các máy`)**: Tách nhánh theo từng loại phần mềm trong mạng LAN → liệt kê các máy đang chạy phần mềm đó, hỗ trợ tích chọn `☑` ngay ở nhánh cha để điều khiển hàng loạt.

---

## 6. Cơ Chế Tự Động Cập Nhật Từ GitHub Cho Cả 3 Thành Phần (`cardreader` + `paluzz` + `Server_TrungTam`)

- **`cardreader` (`v1.0.28`)**: Bật mặc định tự động tải & cài đặt (`autoInstallUpdate = true`), đọc song song `releases/version.json` và GitHub Releases API mỗi **20 phút** + ngay khi có mạng trở lại, xác minh `SHA-256` & `packageName`; tự cài đè âm thầm trên TV Box có **Device Owner / Root `su`** khi cổng trường vắng quẹt thẻ `>= 25s`, còn trên TV Box thường chỉ tải sẵn ở nền (`READY_TO_INSTALL`) để không cướp màn hình quẹt thẻ USB (kèm cứu hộ Kiosk Watchdog sau 120s và tự dọn rác cache bảo toàn APK chờ cài).
- **`paluzz` (`v2.18.0`)**: Gộp đối chiếu cả `releases/version.json` lẫn GitHub Releases API mỗi **20 phút** + ngay khi mạng khôi phục, xác minh `SHA-256`, tự cài âm thầm trên **Device Owner / Root `su`**, trên TV Box thường tự thu gọn về thanh thông báo sau 18s để không che bảng trực 24/7 và luôn tự khởi chạy lại dịch vụ nền sau khi cập nhật gói.
- **`Server_TrungTam` (`v1.0.28` — nhánh `server`)**: Tự động theo dõi `server-version.json` và `cardreader-central-server.js` trên nhánh `server` mỗi **15 phút**; kiểm tra `SHA-256` và biên dịch thử cú pháp bằng `vm.Script(Module.wrap(...))` trong bộ nhớ trước khi sao lưu `.bak`, ghi nguyên tử và kích hoạt **Watchdog Hot-Restart (`0.25s`)** giữ nguyên phiên đăng nhập Admin kèm cơ chế tự động Rollback chống lỗi 100%.

---

## 7. Phòng Vệ Toàn Diện Các Trường Hợp Thực Tế (`Production Edge-Case Matrix`)

1. **Chống treo cổng trường do hộp thoại OTA trên TV Box không Root / Device Owner**: Tự tải sẵn ở nền không cướp focus đầu đọc thẻ USB; nếu mở hộp thoại cài đặt quá 120 giây không có người bấm Remote, Kiosk Watchdog tự đưa màn hình Đón Trả nổi lên lại.
2. **Chống xung đột 2 TV Box nhân bản (Clone ROM / TWRP / cùng `ANDROID_ID`)**: Sinh định danh bằng mật mã ngẫu nhiên độc lập; nếu 2 Box trùng `deviceId` cùng kết nối Web Tổng từ 2 IP khác nhau, Web Tổng tự gửi lệnh `rotate_device_id` để bản sao xoay sang mã định danh & mã ghép nối độc lập.
3. **Mất mạng Internet kéo dài / mất điện không pin CMOS (lùi giờ 1970)**: Bảo toàn tối đa 2.000 thẻ Offline không xóa nhầm thẻ trước NTP, hỗ trợ **Đẩy bù ngay 1 chạm** (`sync_offline_now`) và **Tải tệp CSV thẻ ngoại tuyến** (`/api/offline-cards/csv`) ngay qua mạng LAN.
4. **Sao lưu, Khôi phục & Xuất báo cáo Excel toàn hệ thống**: Web Tổng hỗ trợ xuất/khôi phục `.json` (Gộp hoặc Thay thế kèm `.pre-restore.bak`) và xuất bảng kiểm kê `.csv` mở bằng Excel; `paluzz` có sao lưu mã hóa AES-256 + cảnh báo Telegram/Webhook; `cardreader` có sao lưu cấu hình bảo toàn `deviceId` riêng của máy đích.
