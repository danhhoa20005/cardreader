# Feature Specification: CMIS & Dual Android TV Box Unified Ecosystem

**Feature Branch**: `001-cmis-tvbox-ecosystem` (active on `server` / `main`)

**Created**: 2026-12-23

**Status**: Approved & Active (`v3.4.2` Server / `v3.1.4` Android Apps)

**Input**: Rà soát toàn bộ hệ sinh thái Web Tổng CMIS (`cmis.io.vn`) và 2 ứng dụng Android TV Box (`cardreader` Quẹt thẻ USB & `paluzz` Chấm công Khuôn mặt/Vân tay) theo chuẩn GitHub Spec Kit.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Quản lý Trường có nhiều Phân hiệu đa Tỉnh/Thành và đa Phường/Xã (Priority: P1)

Quản trị viên hoặc Kỹ thuật viên khai báo một Trường (hoặc Hệ thống trường liên cấp / Cơ quan) có nhiều Phân hiệu đặt tại nhiều Tỉnh/Thành phố hoặc nhiều Phường/Xã khác nhau, gán TV Box cho từng Phân hiệu và điều phối mà không bị nhân bản nút Trường hay sai lệch thống kê địa bàn.

**Why this priority**: Phản ánh đúng cấu trúc tổ chức thực tế trên toàn quốc; nếu Trường bị khóa cứng dưới 1 Xã thì mọi cây đơn vị, sơ đồ, bộ lọc và phân quyền theo Tỉnh đều sai lệch khi trường có cơ sở liên xã/liên tỉnh.

**Independent Test**: Tạo 1 Trường không cần truyền `wardId` kèm 3 Phân hiệu ở 3 Tỉnh khác nhau qua `POST /api/units/schools`, gán 3 TV Box và xác nhận thống kê toàn Trường = `3 Box`, mỗi Tỉnh = `1 Box`, chuyển Phân hiệu sang Tỉnh thứ 4 không để lại bóng ma ở Tỉnh cũ.

**Acceptance Scenarios**:

1. **Given** danh mục hành chính 34 Tỉnh/Thành và 3.321 Phường/Xã, **When** Quản trị viên tạo Trường với `wardId: ""` và danh sách phân hiệu `"Tên PH | Tỉnh | Xã"`, **Then** hệ thống tạo đúng 1 thực thể Trường duy nhất liên kết các Phân hiệu tại đúng từng Tỉnh/Xã.
2. **Given** một Trường có Phân hiệu ở Bắc Ninh, Hưng Yên và Thanh Hóa, **When** người dùng chuyển giữa trục `Theo Trường (Đa tỉnh/xã)` và `Theo Địa bàn (Tỉnh›Xã›PH)`, **Then** trục Trường gom toàn bộ Phân hiệu dưới 1 nút Trường duy nhất còn trục Địa bàn chỉ hiển thị đúng Phân hiệu đóng tại từng Xã mà không nhân bản nút Trường.
3. **Given** Kỹ thuật viên chỉ được phân quyền Tỉnh Thanh Hóa, **When** đăng nhập Web Tổng, **Then** tài khoản chỉ thấy và điều khiển được các Phân hiệu & TV Box đặt tại Thanh Hóa, mở được Phân hiệu mới tại Thanh Hóa nhưng bị chặn `403` khi can thiệp sang Tỉnh khác.

---

### User Story 2 - Điều khiển song song Localhost 1:1, Điều khiển hợp nhất & Khởi động lại cứng 24/7 (Priority: P1)

Vận hành viên truy cập giao diện Localhost gốc (`:8686` hoặc `:8080`) của từng TV Box trực tiếp qua mạng LAN hoặc từ xa qua đường hầm `/box/:slug/` trên `cmis.io.vn`, gửi lệnh điều khiển đơn lẻ hoặc hàng loạt xuyên cả 2 loại phần mềm, mở khóa toàn quyền 1 chạm và khởi động lại nguồn cứng TV Box vào thẳng ứng dụng.

**Why this priority**: Đảm bảo vận hành hàng nghìn điểm trường từ xa không cần nhân sự kỹ thuật xuống tận nơi cắm chuột hay bấm hộp thoại xác nhận trên TV.

**Independent Test**: Kết nối đồng thời 1 `TV_BOX` (`cardreader`), 1 `PALUZZ_BOX` (`paluzz`) và 1 Box Offline; gửi lệnh hợp nhất `start_or_open`, `sync_offline_now` (`push_pending`), `dpad_key`, `unlock_system_permissions`, `reboot_device` và truy cập `/box/:slug/api/status`.

**Acceptance Scenarios**:

1. **Given** cả Box Quẹt thẻ (`TV_BOX`) và Box Chấm công (`PALUZZ_BOX`) đang kết nối WebSocket `/ws/device`, **When** Quản trị viên phát lệnh hợp nhất hoặc lệnh lẻ (`connect_now`, `start_attendance`, `sync_offline_now` -> `push_pending`, `unlock_system_permissions`, `reboot_device`), **Then** cả 2 ứng dụng Android thực thi đúng nghiệp vụ và phản hồi `ack` thành công (`ok: true`).
2. **Given** Quản trị viên mở đường hầm `/box/:slug/` qua Nginx VPS hoặc Cloudflare Tunnel, **When** giao diện Localhost của TV Box mở kết nối HTTP và WebSocket `/box/:slug/ws`, **Then** đường hầm truyền dữ liệu 2 chiều không chớp trang, không bị Nginx cắt timeout `90s` và tự hủy tức thì (`< 1.5s`, HTTP `504`) nếu TV Box rớt mạng giữa chừng.
3. **Given** TV Box được nạp quyền Device Owner (qua `Cai_Dat_TVBox_1_Lan_Vinh_Vien.*`) hoặc đã Root, **When** có bản APK mới trên GitHub hoặc có lệnh `reboot_device`, **Then** Box tự cập nhật APK ngầm 100% không hiện hộp thoại hỏi trên TV và khởi động lại nguồn cứng (đổi `bootId` / reset `osUptimeSeconds`) vào thẳng màn hình trực 24/7.

---

### User Story 3 - Xem Màn hình TV theo yêu cầu (On-Demand Screen) & Hiệu năng 5.000+ Box (Priority: P2)

Quản trị viên giám sát và điều khiển 5.000+ TV Box mượt mà với mặc định `0` luồng chụp màn hình chạy nền; chỉ khi bấm `"Chụp 1 ảnh"` hoặc `"Mở trực tiếp (90s)"` trên Box cần kiểm tra thì Box đó mới chụp/truyền ảnh và dừng ngay lập tức khi tắt.

**Why this priority**: Ngăn nghẽn băng thông, CPU và RAM trên cả Server lẫn TV Box cấu hình thấp (RAM 1–2 GB) khi triển khai quy mô 5.000+ thiết bị.

**Independent Test**: Kết nối 15 TV Box Online, xác nhận `activeScreenStreams === 0`; bật `"Chụp 1 ảnh"` chỉ sinh 1 lượt chụp đơn không giữ luồng; bật 15 luồng trực tiếp bị giới hạn cứng ở `12` luồng (tự gửi `stop_watch_screen` cho luồng cũ bị thu hồi) và bấm `"Tắt trực tiếp"` gửi `stop_watch_screen` đưa `activeScreenStreams` và `watchScreenUntilMs` trên Box về `0` tức thì.

**Acceptance Scenarios**:

1. **Given** hàng nghìn TV Box đang trực tuyến và Quản trị viên chuyển đổi giữa các Box hoặc gửi lệnh điều khiển, **When** chưa bấm mở màn hình trực tiếp, **Then** `activeScreenStreams` bằng `0` và không có gói chụp màn hình định kỳ nào chạy nền.
2. **Given** một TV Box đang phát màn hình trực tiếp, **When** Quản trị viên bấm `"Tắt trực tiếp"`, chuyển sang Box khác, hết `90s` không tương tác hoặc luồng bị thu hồi do vượt trần `12` luồng, **Then** Server xóa phiên xem và gửi ngay `{ "type": "stop_watch_screen" }` xuống TV Box để Box dừng chụp tức thì (`watchScreenUntilMs = 0`).

---

### User Story 4 - Bảo mật Zero-Trust, Mã hóa AES-256-GCM & Tự cập nhật Hot-OTA an toàn (Priority: P2)

Hệ thống bảo vệ toàn bộ khóa bí mật, phiên đăng nhập, sao lưu và quá trình tự cập nhật mã nguồn từ GitHub trước các rủi ro rò rỉ dữ liệu, tấn công brute-force, CSRF/CSWSH hoặc lỗi cú pháp khi cập nhật từ xa.

**Why this priority**: Bảo vệ hạ tầng điểm danh trường học quy mô lớn hoạt động liên tục trên Internet công cộng (`https://cmis.io.vn`).

**Independent Test**: Kiểm tra file DB và file `backups/*.json` trên đĩa chỉ chứa bản mã `enc:gcm1:` và hash phiên SHA-256 (`0` plaintext secret, `0` trường tạm `_`); kiểm tra TOTP 2FA, khóa brute-force đa IP (`429`), chặn CSWSH/CSRF (`403`), ngắt WebSocket tức thì khi khóa tài khoản và kiểm tra cổng Hot-OTA 3 lớp.

**Acceptance Scenarios**:

1. **Given** dữ liệu thiết bị, mật khẩu trường, khóa webhook và bản sao lưu cục bộ được ghi xuống đĩa, **When** đọc nội dung thô trên ổ cứng, **Then** mọi trường nhạy cảm đều ở dạng `enc:gcm1:...` và khôi phục lại qua `restore-local` giải mã nguyên vẹn 100%.
2. **Given** một tài khoản vận hành đang mở phiên WebSocket `/ws/admin`, **When** Quản trị viên khóa (`active: false`) hoặc xóa tài khoản đó, **Then** kết nối WebSocket đang mở bị đóng ngay lập tức và mọi request tiếp theo trả về `401`.

---

### User Story 5 - Giao diện chuẩn Apple HIG, Google Material 3 & Trợ năng WCAG 2.2 AA (Priority: P3)

Người dùng thao tác trên máy tính Mac/Windows, iPad, iPhone và điện thoại/máy tính bảng Android với giao diện đạt chuẩn Apple Human Interface Guidelines, Google Material Design 3 và WCAG 2.2 AA.

**Why this priority**: Giảm thao tác nhầm, chống mỏi mắt khi trực vận hành dài giờ và hỗ trợ đầy đủ trên màn hình di động tại hiện trường lắp đặt Box.

**Independent Test**: Kiểm toán tự động `/manifest.webmanifest`, `/apple-touch-icon.svg`, tỷ lệ tương phản 22 cặp token màu Sáng/Tối `>= 4.5:1`, vùng chạm `44pt/48dp`, cỡ chữ input cảm ứng `>= 16px`, `safe-area-inset`, Thanh điều hướng đáy di động và reflow `320dp`.

**Acceptance Scenarios**:

1. **Given** giao diện ở cả chế độ Sáng và Tối, **When** đo độ tương phản theo công thức W3C WCAG 2.2, **Then** chữ chính đạt `>= 12:1 (AAA)` và toàn bộ chữ phụ, nút bấm, nhãn trạng thái đạt `>= 4.5:1 (AA)`.
2. **Given** kỹ thuật viên mở `cmis.io.vn` trên iPhone hoặc điện thoại Android màn hình hẹp `320dp`, **When** chạm vào ô tìm kiếm/nhập liệu và chuyển tab ở Thanh điều hướng đáy, **Then** trình duyệt không bị tự phóng to khung nhìn, không tràn ngang và mọi vùng chạm đạt `>= 48dp`.

---

### Edge Cases

- **2 TV Box bị nhân bản ROM (cùng `deviceId` từ 2 IP khác nhau)**: Server phát hiện xung đột và gửi `rotate_device_id` để Box bản sao tự sinh `deviceId`, `deviceToken` và mã ghép nối 6 số độc lập.
- **TV Box rớt mạng đúng lúc Admin đang mở `/box/:slug/` hoặc đang gửi lệnh chờ phản hồi**: Server hủy tức thì các request chờ (`< 1.5s`, trả `504`) thay vì treo kết nối `25s`.
- **Cookie hoặc đường dẫn URL chứa ký tự `%` lỗi định dạng (`%E0%A4%A`)**: Bộ giải mã URI an toàn xử lý mượt, trả `404`/`503` hợp lệ với `0` lỗi sập `URIError 500`.
- **Di chuyển toàn bộ Phân hiệu của một Trường rời khỏi Tỉnh/Xã ban đầu**: Hệ thống tự động cập nhật `School.wardId` sang phân hiệu còn hoạt động và xóa sạch tham chiếu Tỉnh/Xã cũ (`0` trường bóng ma).
- **Giờ cao điểm 07:00–08:00 sáng hàng nghìn học sinh quẹt thẻ/chấm mặt cùng lúc**: Cơ chế gộp nhịp `RUSH_HOUR_COALESCE_WINDOW_MS` (`2.8s`) trên cả 2 App Android và gộp cảnh báo chống bão trên Server giữ tải CPU/băng thông ổn định.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: Hệ thống MUST cho phép tạo, sửa và truy vấn `School` độc lập với địa giới hành chính (`School.wardId` không bắt buộc), hỗ trợ khai báo nhiều `Branch` thuộc nhiều Tỉnh/Thành và Phường/Xã khác nhau dưới cùng một `School`.
- **FR-002**: Hệ thống MUST tính toán thống kê đơn vị (`computeUnitsTreeForUser`) theo đúng 2 trục độc lập: trục Tổ chức gom toàn bộ Phân hiệu & Box thuộc Trường, trục Địa bàn chỉ tính Phân hiệu & Box đặt thực tế tại Tỉnh/Xã đó (`0` nhân đôi số liệu, `0` bóng ma khi chuyển địa bàn).
- **FR-003**: Giao diện Web Tổng MUST cung cấp đồng bộ 2 trục hiển thị (`ORG`: Trường ▸ Phân hiệu đa tỉnh/xã; `GEO`: Tỉnh ▸ Xã ▸ Phân hiệu) trên Cây đơn vị chuẩn, Bảng 3 cột, Sơ đồ Bezier/GPS, Sơ đồ LAN và mở chọn 2 chiều `Trường ⇄ Phân hiệu ⇄ Tỉnh/Xã` trên mọi biểu mẫu Setup/Gán Box/Bộ lọc.
- **FR-004**: Hệ thống MUST thực thi phân quyền RBAC 3 vai trò (`admin`, `operator`, `viewer`) kết hợp phạm vi `User.provinceIds` xuyên suốt REST API, WebSocket, điều khiển hàng loạt và đường hầm `/box/:slug/`.
- **FR-005**: Hệ thống MUST duy trì kết nối 2 chiều thời gian thực qua WebSocket RFC 6455 (`/ws/device`, `/ws/admin`) kèm cơ chế dự phòng HTTP `/api/device/sync`, tự phát hiện LAN qua mDNS (`cmis.local`, `webtong.local`) và UDP Beacon (`53541`).
- **FR-006**: Đường hầm Reverse-Proxy `/box/:slug/` và `/remote-console/:deviceId/` MUST chuyển tiếp nguyên vẹn cả HTTP lẫn WebSocket Localhost của từng TV Box, được cấu hình không đệm (`proxy_buffering off`) và giữ kết nối dài hạn (`3600s`) trên Nginx VPS, đồng thời hủy tức thì khi Box mất kết nối.
- **FR-007**: Bộ điều phối lệnh từ xa MUST đảm bảo tương thích 100% giữa `Server_TrungTam` và cả 2 ứng dụng Android (`cardreader` & `paluzz`) cho toàn bộ tập lệnh đơn lẻ và hợp nhất, bao gồm lệnh đẩy bù dữ liệu tồn (`sync_offline_now` / `push_pending`), mở khóa quyền hệ thống (`unlock_system_permissions`), khởi động lại cứng (`reboot_device`), điều hướng D-Pad (`dpad_key`) và cập nhật APK (`update_install`).
- **FR-008**: Cơ chế xem màn hình TV (`On-Demand Live Screen`) MUST mặc định tắt (`0` luồng nền), hỗ trợ chụp lẻ 1 khung hình (`singleShot: true` không giữ luồng trên cả Server lẫn TV Box), giới hạn tối đa `12` luồng trực tiếp đồng thời và gửi thông điệp `{ "type": "stop_watch_screen" }` xuống TV Box ngay khi dừng xem hoặc thu hồi luồng.
- **FR-009**: Toàn bộ dữ liệu nhạy cảm trên đĩa (`Device.deviceToken`, `Device.cloneablePassword`, `User.totpSecret`, `User.recoveryCodes`, khóa Webhook) MUST được mã hóa AES-256-GCM trong cả cơ sở dữ liệu chính và các bản sao lưu tự động/cục bộ, kèm chuỗi băm kiểm toán `SHA-256` chống sửa xóa nhật ký.
- **FR-010**: Hệ thống xác thực MUST hỗ trợ TOTP 2FA (mã QR SVG ngoại tuyến + 8 mã khôi phục dùng 1 lần + chống phát lại mã OTP), khóa chống dò mật khẩu xoay IP (`HTTP 429`), tường lửa chặn IP, chặn CSRF/CSWSH (`HTTP 403`) và ngắt tức thì WebSocket khi khóa/xóa tài khoản.
- **FR-011**: Máy chủ MUST tối ưu hiệu năng cho quy mô `5.000+` TV Box bằng nén tĩnh Brotli/Gzip + `ETag 304`, bộ nhớ đệm `overview` theo thế hệ thay đổi, chỉ mục tra cứu `O(1)` (`seqNum`, `MAC`, `pairingCode`, `hwFingerprint`), trần RAM khung hình `<= 16 MB` và ghi đĩa bất đồng bộ có bộ đếm thế hệ chống ghi đè lùi.
- **FR-012**: Giao diện Web Tổng MUST tuân thủ chuẩn Apple HIG, Google Material 3 và WCAG 2.2 AA: tương phản màu `>= 4.5:1` trên cả nền Sáng/Tối, vùng chạm `>= 44pt/48dp`, cỡ chữ input cảm ứng `>= 16px`, `safe-area-inset` + `100dvh`, Thanh điều hướng đáy di động, PWA Manifest (`/manifest.webmanifest`), `skip-link`, `prefers-reduced-motion` và không tràn ngang ở `320dp`.
- **FR-013**: Cơ chế tự động cập nhật GitHub OTA cho cả 3 thành phần (`Server_TrungTam`, `cardreader`, `paluzz`) MUST kiểm tra toàn vẹn `SHA-256`, kiểm tra cú pháp trước khi nạp (Hot-OTA 3-Layer Gate trên Server) và tự cài đặt ngầm không chạm trên TV Box có quyền Device Owner hoặc Root.
- **FR-014**: Bộ công cụ triển khai thực địa (`CAI_DAT_SERVER_24x7_*` và `Cai_Dat_TVBox_1_Lan_Vinh_Vien.*`) cùng tệp cấu hình/tài liệu (`package.json`, `server-version.json`, `deploy/nginx-cmis.conf`, `README.md`, `THIET_KE_HE_THONG.md`) MUST đồng bộ phiên bản và nội dung thống nhất giữa thư mục gốc và `Server_TrungTam`.
- **FR-015**: Giao diện Web Tổng MUST tích hợp Hệ thống Hướng dẫn tương tác 3 tầng không gây phiền (`0%` tải nền): Bảng lộ trình 4 bước tự động theo dõi tiến độ trên Tổng quan (có thể ẩn/hiện lại), Động cơ Spotlight Coach-Mark Tour dẫn đường từng bước trực tiếp trên giao diện và Trung tâm Cẩm nang thực chiến lọc tức thì theo ngữ cảnh màn hình đang mở (mở nhanh bằng nút `? Hướng dẫn` hoặc phím `?` / `F1`).

### Key Entities

- **Province (`provinces`)**: Tỉnh / Thành phố thuộc danh mục hành chính chuẩn Việt Nam (34 tỉnh/thành) hoặc tùy chỉnh.
- **Ward (`wards`)**: Phường / Xã / Đặc khu trực thuộc một `Province` (3.321 đơn vị chuẩn).
- **School (`schools`)**: Đơn vị chủ quản độc lập địa giới (Trường học / Hệ thống liên cấp / Cơ quan), có thể sở hữu nhiều `Branch` ở nhiều `Ward` và nhiều `Province`.
- **Branch (`branches`)**: Phân hiệu / Điểm trường / Cơ sở vật lý trực thuộc một `School` và đặt tại một `Ward` xác định, chứa tọa độ GPS và danh sách TV Box.
- **Device (`devices`)**: Thiết bị Android TV Box (`TV_BOX` chạy `cardreader` hoặc `PALUZZ_BOX` chạy `paluzz`), gắn mã số thứ tự cố định `ID 001..5000` (`seqNum`), định danh phần cứng (`hwFingerprint`, `mac`), trạng thái trực tuyến/phần cứng/Root/Device Owner và cấu hình mong muốn (`desiredConfig`).
- **User (`users`)**: Tài khoản quản trị/vận hành với vai trò RBAC (`admin`, `operator`, `viewer`), phạm vi `provinceIds`, cấu hình 2FA TOTP và phiên đăng nhập băm `SHA-256`.
- **Command (`commands`)**: Lệnh điều khiển từ xa gửi xuống TV Box theo thời gian thực qua WebSocket hoặc xếp hàng chờ Offline với vòng đời `pending` -> `queued` / `done` / `failed`.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: `GET /api/admin/overview` với quy mô `5.000` TV Box phản hồi `< 250 ms` (Cold) và `< 100 ms` (Warm Memoized + Gzip), tổng bộ nhớ RSS của tiến trình máy chủ `< 350 MB` và trần bộ đệm ảnh chụp màn hình `<= 16.384 KB`.
- **SC-002**: Tra cứu thiết bị theo số thứ tự `ID 0001..5000` hoặc địa chỉ `MAC` giữa `5.000` TV Box đạt độ phức tạp `O(1)` với thời gian phản hồi `< 15 ms`, xử lý `200` nhịp đồng bộ song song trong `< 200 ms`.
- **SC-003**: Gói giao diện Portal nén tĩnh Brotli đạt dung lượng truyền tải `< 220 KB` và phản hồi `HTTP 304 Not Modified` (`0 B`) trong `< 5 ms`.
- **SC-004**: `100%` (22/22) cặp token màu văn bản và nút hành động trên cả 2 chế độ Sáng & Tối đạt tỷ lệ tương phản W3C WCAG 2.2 `>= 4.5:1` (`>= 12:1` cho văn bản chính).
- **SC-005**: Mặc định `0` luồng chụp màn hình chạy nền khi giám sát/điều khiển; khi bấm tắt xem trực tiếp, cả `activeScreenStreams` trên Server và `watchScreenUntilMs` trên TV Box dừng về `0` trong `< 500 ms`.
- **SC-006**: Khi TV Box đứt kết nối giữa phiên truy cập `/box/:slug/`, yêu cầu proxy đang chờ được giải phóng với mã `504` trong `< 1.500 ms` (không treo `25.000 ms`).
- **SC-007**: `100%` cổng kiểm định Hot-OTA 3 lớp, các bộ kiểm thử E2E của `Server_TrungTam` và bộ kiểm thử `JUnit` (`testDebugUnitTest`) của cả `cardreader` lẫn `paluzz` đạt `PASS`.

## Assumptions

- Máy chủ trung tâm chạy Node.js `>= 18` trên macOS, Windows hoặc Ubuntu Linux (`22.04/24.04`), kết nối ra Internet qua Nginx Reverse Proxy hoặc Cloudflare Tunnel cho tên miền `cmis.io.vn`.
- Android TV Box chạy Android `6.0+` (`cardreader`) hoặc `7.0+` (`paluzz`), được cấp quyền Device Owner một lần qua script `Cai_Dat_TVBox_1_Lan_Vinh_Vien` khi xuất kho (hoặc máy đã có quyền Root) để có toàn quyền khởi động lại nguồn cứng và tự cập nhật APK ngầm 100%.
