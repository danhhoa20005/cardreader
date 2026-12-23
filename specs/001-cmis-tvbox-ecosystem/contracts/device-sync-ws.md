# Wire Protocol Contract: Central Server ⇄ Dual Android TV Box Apps

Áp dụng thống nhất giữa:
- **Server**: `Server_TrungTam/cardreader-central-server.js` (`v3.4.2+`)
- **Client 1 (`TV_BOX`)**: `cardreader/.../lan/CentralServerClient.kt` (`v3.1.4+`)
- **Client 2 (`PALUZZ_BOX`)**: `paluzz/.../service/central/PaluzzCentralClient.kt` (`v3.1.4+`)

## 1. Kênh Kết Nối & Phát Hiện Tự Động

1. **LAN Zero-Touch Discovery**:
   - Server phát UDP Multicast/Broadcast Beacon trên cổng `53541` (`239.255.80.80`) và mDNS responder cho `cmis.local`, `webtong.local`, `serverchamcong.local`.
   - Khi chưa cấu hình URL riêng, cả 2 App ưu tiên Server LAN (`0 ms`) -> tự chuyển về `https://cmis.io.vn`.
2. **Primary Transport**: WebSocket RFC 6455 tại `/ws/device?deviceId=<id>&deviceToken=<tok>&category=<TV_BOX|PALUZZ_BOX>` (kèm `X-Agent-Key` / `enrollmentKey` khi bật cổng Zero-Trust).
3. **Fallback Transport**: HTTP `POST /api/device/sync` với chu kỳ thích ứng `12s..48s` (`heartbeatSeconds` do Server điều phối) và gộp bão giờ cao điểm `2.8s` (`RUSH_HOUR_COALESCE_WINDOW_MS`).

## 2. Gói Tin Server ➔ TV Box (WebSocket `/ws/device`)

| `type` | Payload Fields | Hành vi bắt buộc trên cả `cardreader` và `paluzz` |
|---|---|---|
| `sync_reply` | `approved`, `heartbeatSeconds`, `watchScreen`, `publicServerUrl`, `desiredConfig`, `commands` | Cập nhật chu kỳ heartbeat; nếu `watchScreen == true` mở cửa sổ truyền ảnh `13s`, nếu `watchScreen == false` **reset ngay `watchScreenUntilMs = 0L`**; áp dụng `desiredConfig` và thực thi `commands`. |
| `desired_config` | `desiredConfig` (`revision`, `deviceName`, `schoolGroup`, `username`, `password`, `targetUrl`/`appMode`, `autoInstallUpdate`) | Áp dụng cấu hình mới, lưu `appliedRevision = revision` và gửi lại gói `sync` xác nhận. |
| `command` | `command: { cmdId, commandType, payload }` | Thực thi lệnh, gửi ngay `{ "type": "ack", "cmdId": "...", "ok": true/false, "message": "..." }` rồi đẩy trạng thái mới sau `400-450ms`. |
| `capture_screenshot_now` | `watchDurationMs` (`number`), `singleShot` (`boolean`, optional) | Chụp & gửi ngay 1 khung hình JPEG. Nếu `singleShot == true` hoặc `watchDurationMs <= 0`: **không kéo dài `watchScreenUntilMs`** (chỉ gửi đúng 1 ảnh). Nếu đang xem trực tiếp: gia hạn `watchScreenUntilMs = now + watchDurationMs`. |
| `stop_watch_screen` | *(none)* | **Đặt ngay `watchScreenUntilMs = 0L`** để dừng tức thì vòng lặp chụp màn hình trên TV Box (tiết kiệm CPU/RAM/băng thông ngay khi Admin tắt xem hoặc khi luồng bị thu hồi). |
| `web_proxy_req` | `reqId`, `method`, `path`, `query`, `headers`, `bodyBase64` | Chuyển tiếp vào máy chủ Localhost nội bộ (`127.0.0.1:8686` hoặc `127.0.0.1:8080`) và trả về `web_proxy_res`. |
| `rotate_device_id` | `newDeviceId` | Xoay sang `deviceId`, `deviceToken` và `pairingCode` mới khi phát hiện 2 TV Box nhân bản ROM trùng mã. |
| `ping` | `ts` | Phản hồi `{ "type": "pong", "ts": ... }`. |

## 3. Bảng Ánh Xạ Lệnh Nghiệp Vụ Chuẩn Hóa (`Server ➔ TV_BOX / PALUZZ_BOX`)

| Thao tác trên Web Tổng | Lệnh gửi tới `TV_BOX` (`cardreader`) | Lệnh gửi tới `PALUZZ_BOX` (`paluzz`) |
|---|---|---|
| Mở đón trả / Bật trực (`start_or_open`) | `action` -> `{ action: "connect_now" }` | `chamcong` -> `{ action: "start_attendance" }` |
| Tạm dừng trực (`stop_attendance`) | *(N/A)* | `chamcong` -> `{ action: "stop_attendance" }` |
| Tải lại / Dò máy LAN (`reload_or_scan`) | `action` -> `{ action: "reload" }` | `chamcong` -> `{ action: "scan_lan" }` / `{ action: "reconnect_all" }` |
| Đẩy bù dữ liệu tồn (`sync_offline_now` / `sync_offline`) | `action` -> `{ action: "sync_offline_now" }` | `chamcong` -> `{ action: "push_pending" }` (gọi `flushPendingNow()` + kết nối lại máy chấm) |
| Mở khóa toàn quyền 1 chạm (`unlock_system_permissions`) | `action` / top-level `unlock_system_permissions` | `chamcong` / top-level `unlock_system_permissions` |
| Khởi động lại phần mềm (`reset_app`) | `action` -> `{ action: "reset_app" }` | `chamcong` -> `{ action: "reset_app" }` |
| Khởi động lại cứng TV Box (`reboot_device`) | `action` -> `{ action: "reboot_device", payload: { lockSystemHome: true } }` | `chamcong` -> `{ action: "reboot_device", payload: { lockSystemHome: true } }` |
| Dọn RAM / Xóa log mềm (`clear_ram_soft`) | `action` -> `{ action: "clear_ram_soft" }` | `chamcong` -> `{ action: "clear_logs" }` (hỗ trợ cả `"clear_ram_soft"`) |
| Điều hướng phím TV (`dpad_key`) | `action` -> `{ action: "key", payload: { key: "UP\|DOWN\|LEFT\|RIGHT\|ENTER\|BACK\|HOME" } }` | `chamcong` -> `{ action: "key", payload: { key: "DPAD_UP\|DPAD_DOWN\|DPAD_LEFT\|DPAD_RIGHT\|DPAD_CENTER\|BACK\|HOME" } }` |
| Cập nhật APK GitHub (`install_update`) | `update_install` -> `{ forceInstall: true }` | `update_install` -> `{ forceInstall: true }` |

## 4. Hợp Đồng Hạ Tầng Nginx VPS (`deploy/nginx-cmis.conf`)

Để đường hầm Localhost 1:1 và WebSocket 2 chiều hoạt động ổn định 24/7 sau Nginx:
- `location /ws/`: `proxy_http_version 1.1`, `Upgrade`, `Connection $connection_upgrade`, `proxy_buffering off`, `proxy_read_timeout 3600s`.
- `location /box/` **và** `location /remote-console/`: BẮT BUỘC có cùng cấu hình `Upgrade`, `Connection $connection_upgrade`, `proxy_buffering off`, `proxy_read_timeout 3600s` để WebSocket Localhost (`/box/:slug/ws`) không bị cắt sau `90s`.
