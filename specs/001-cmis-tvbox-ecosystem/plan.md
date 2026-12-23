# Implementation Plan: CMIS & Dual Android TV Box Unified Ecosystem

**Branch**: `001-cmis-tvbox-ecosystem` (`server` / `main`) | **Date**: 2026-12-23 | **Spec**: [spec.md](file:///Users/MAC/Developer/chamcongBox/Server_TrungTam/specs/001-cmis-tvbox-ecosystem/spec.md)

**Input**: Feature specification from `/specs/001-cmis-tvbox-ecosystem/spec.md`

## Summary

Kiến trúc hợp nhất toàn bộ hệ sinh thái giám sát & điều khiển tập trung `5.000+` Android TV Box trường học trên toàn quốc, bao gồm:
1. **Máy chủ Trung tâm (`Server_TrungTam/cardreader-central-server.js` `v3.4.2`)**: Runtime Node.js thuần `0` thư viện ngoài, kiến trúc đơn vị 2 trục (`ORG` Trường chủ quản độc lập đa Tỉnh/Xã & `GEO` Tỉnh › Xã › Phân hiệu), bảo mật Zero-Trust AES-256-GCM + TOTP 2FA + RBAC theo Tỉnh, xem màn hình theo yêu cầu (On-Demand Screen `<= 12` luồng), đường hầm Localhost 1:1 `/box/:slug/`, nén tĩnh Brotli/Gzip + chỉ mục `O(1)` và giao diện chuẩn Apple HIG + Google Material 3 + WCAG 2.2 AA.
2. **Ứng dụng Android TV Box 1 (`cardreader` `v3.1.4`)**: Quẹt thẻ đầu đọc USB HID đa luồng, Kiosk WebView 24/7, máy chủ Localhost `:8686` và đồng bộ 2 chiều qua `CentralServerClient.kt`.
3. **Ứng dụng Android TV Box 2 (`paluzz` `v3.1.4`)**: Cầu nối trực tiếp máy chấm công khuôn mặt Hikvision ISAPI (`:80/:443`) và vân tay FKAttend (`:5005`), máy chủ Localhost 5 phân khu `:8080` và đồng bộ 2 chiều qua `PaluzzCentralClient.kt`.

## Technical Context

**Language/Version**: Node.js `>= 18` (JavaScript ES2022, Server & Inline Browser Portal), Kotlin `2.x` / JDK `17` (Android TV Box apps)

**Primary Dependencies**:
- `Server_TrungTam`: `0` external runtime npm packages (uses built-in `http`, `https`, `net`, `dgram`, `crypto`, `zlib`, `vm`, `fs`, `child_process`); Leaflet `1.9.4` progressive CDN enhancement for optional GPS map tiles.
- `cardreader`: Android SDK (`minSdk 23`, `targetSdk 34`), AndroidX AppCompat, AccessibilityService, DevicePolicyManager.
- `paluzz`: Android SDK (`minSdk 24`, `targetSdk 35`), Jetpack Compose, Coroutines/Flow, Hikvision ISAPI & FKAttend socket drivers.

**Storage**: Encrypted atomic JSON database (`cardreader-central-db.json` + `.bak` + `backups/*.json` with AES-256-GCM field encryption & generation-guarded async writer); Android `SharedPreferences` / local JSON queues on TV Boxes.

**Testing**: Node.js multi-process HTTP/WebSocket E2E test suites (`9` suites, `50+` scenarios) + Hot-OTA 3-Layer syntax/template validator + Gradle JUnit (`./gradlew testDebugUnitTest`) on `cardreader` and `paluzz`.

**Target Platform**: Ubuntu 22.04/24.04 VPS (Nginx + systemd), macOS (`LaunchAgent`), Windows (`Scheduled Task` / Service), and Android TV Boxes (`Amlogic` / `Rockchip` / `Allwinner`, Android 6.0–14, RAM 1–2 GB, 16:9 TV + D-Pad).

**Project Type**: Distributed IoT Fleet Management Web Portal + Dual Android TV Box Kiosk Agents.

**Performance Goals**: `5.000` TV Boxes in `< 100 ms` warm `/api/admin/overview`, `< 15 ms` `O(1)` lookup by `ID`/`MAC`, `> 5.000` heartbeats/sec burst handling, `< 220 KB` Brotli initial HTML, `0` background screen streams by default, `< 350 MB` server RSS.

**Constraints**: Zero external Node dependencies; `0` `${` template interpolation inside `ADMIN_PORTAL_HTML`; WCAG 2.2 AA (`>= 4.5:1` contrast), `44pt/48dp` touch targets, `320dp @ 200%` zero horizontal overflow; instant `< 500 ms` screen-stream stop on TV Box; Nginx long-lived WebSocket support on `/ws/`, `/remote-console/`, and `/box/`.

**Scale/Scope**: `34` Provinces, `3.321` Wards, hundreds of Multi-Province/Multi-Ward Schools & Branches, `5.000+` concurrent Android TV Boxes.

## Constitution Check

*GATE: Verified against `.specify/memory/constitution.md` v1.0.0.*

- **Principle I (Zero-Dependency Server & 24/7 Autonomous Boxes)**: PASS — `package.json` has `0` dependencies; both Android apps run independently offline.
- **Principle II (Decoupled Dual-Axis Multi-Province School Model)**: PASS — `CMIS_UNIT_DEFS.schools.parent = null`; `ORG` and `GEO` axes decoupled across API, trees, diagrams, and forms.
- **Principle III (Zero-Trust Security, AES-256-GCM & Province RBAC)**: PASS — All secrets encrypted at rest in DB and backups; RBAC enforced on REST, WS, and `/box/:slug/`.
- **Principle IV (On-Demand Screen & 5,000+ Box Scalability)**: PASS (with Phase 6 Convergence enhancement sending explicit `stop_watch_screen` & `singleShot: true` to both Android clients).
- **Principle V (Apple HIG, Google M3 & WCAG 2.2 AA)**: PASS — 22/22 color token pairs mathematically verified `>= 4.5:1`, `44pt/48dp` targets, iOS `16px` anti-zoom, safe areas, PWA manifest, and mobile bottom bar.
- **Principle VI (Safe Hot-OTA & Cross-Repo Wire Contract Parity)**: PASS (with Phase 6 Convergence aligning `push_pending` in `PaluzzCentralClient.kt`, `unlock_system_permissions` top-level `cmdType` in `CentralServerClient.kt`, `/box/` in `deploy/nginx-cmis.conf`, and `package.json` / setup scripts / docs to `v3.4.2`).
- **Principle VII (Evidence-Backed Verification & Git Discipline)**: PASS — Full E2E + JUnit execution required; no unapproved Git commit/push.

## Project Structure

### Documentation (this feature)

```text
specs/001-cmis-tvbox-ecosystem/
├── spec.md                       # Đặc tả nghiệp vụ & tiêu chí đo lường (FR-001..014, SC-001..007)
├── plan.md                       # Kế hoạch kiến trúc kỹ thuật xuyên 3 kho mã
├── data-model.md                 # Mô hình thực thể & ràng buộc trường dữ liệu chuẩn
├── contracts/
│   └── device-sync-ws.md         # Hợp đồng giao thức WebSocket/HTTP/Proxy giữa Server & 2 App Box
├── checklists/
│   └── release-audit.md          # Danh mục kiểm định chất lượng xuất xưởng Spec Kit
└── tasks.md                      # Danh sách tác vụ truy vết 100% tới FR/SC/Entity.field & Convergence
```

### Source Code (ecosystem layout)

```text
/Users/MAC/Developer/chamcongBox/
├── Server_TrungTam/                              # Máy chủ Trung tâm CMIS & Web Tổng (nhánh server)
│   ├── .specify/                                 # Cấu hình & Hiến pháp GitHub Spec Kit v1.4.8
│   ├── specs/001-cmis-tvbox-ecosystem/           # Hồ sơ đặc tả SDD toàn hệ sinh thái
│   ├── cardreader-central-server.js              # Máy chủ Node.js thuần + Giao diện Portal hợp nhất
│   ├── server-version.json                       # Manifest phiên bản & SHA-256 cho Hot-OTA
│   ├── package.json                              # Metadata dự án Node.js (>=18, 0 dependencies)
│   ├── deploy/
│   │   ├── cmis.service                          # Dịch vụ systemd bảo mật trên VPS Ubuntu
│   │   ├── nginx-cmis.conf                       # Cấu hình Nginx Reverse Proxy (/ws/, /box/, /remote-console/)
│   │   └── install-vps-cmis.sh                   # Script cài đặt VPS Ubuntu 1 lệnh
│   ├── CAI_DAT_SERVER_24x7_MAC_LINUX.command     # Cài đặt dịch vụ Server 24/7 tự động trên macOS/Linux
│   ├── CAI_DAT_SERVER_24x7_WINDOWS.bat           # Cài đặt dịch vụ Server 24/7 tự động trên Windows
│   ├── Cai_Dat_TVBox_1_Lan_Vinh_Vien.command     # Mở khóa Device Owner 1 lần cho TV Box (macOS/Linux)
│   └── Cai_Dat_TVBox_1_Lan_Vinh_Vien.bat         # Mở khóa Device Owner 1 lần cho TV Box (Windows)
├── cardreader/                                   # App Android TV Box 1: PM Quẹt thẻ USB (nhánh main)
│   ├── version.properties                        # Phiên bản APK v3.1.4 (30104)
│   ├── releases/version.json                     # Manifest OTA APK CardReader
│   └── app/src/main/java/com/example/cardreader/
│       ├── LanControlService.kt                  # Điều phối lệnh Localhost :8686 & hệ thống
│       └── lan/
│           ├── CentralServerClient.kt            # Kết nối 2 chiều WS/HTTP/Proxy với Server_TrungTam
│           ├── LanHttpServer.kt                  # Máy chủ Web/WS Localhost :8686 trên TV Box
│           └── SystemRebootAndBootBridge.kt      # Khởi động lại cứng, Kiosk & mở khóa quyền Root/DO
└── paluzz/                                       # App Android TV Box 2: PM Chấm công Mặt/Vân tay (nhánh main)
    ├── app/build.gradle.kts                      # Phiên bản APK v3.1.4 (30104)
    ├── releases/version.json                     # Manifest OTA APK Paluzz
    └── app/src/main/java/com/edusing/chamcongtvbox/
        └── service/
            ├── AttendanceEngine.kt               # Động cơ trực quét Hikvision/FK & hàng đợi đẩy bù
            ├── SystemRebootAndBootBridge.kt      # Khởi động lại cứng, Kiosk & mở khóa quyền Root/DO
            ├── web/LocalWebConsoleServer.kt      # Máy chủ Web/WS Localhost :8080 5 phân khu
            └── central/PaluzzCentralClient.kt    # Kết nối 2 chiều WS/HTTP/Proxy với Server_TrungTam
```

**Structure Decision**: Giữ nguyên kiến trúc 3 kho độc lập nhưng đồng bộ chặt chẽ bằng hợp đồng giao thức tập trung (`specs/001-cmis-tvbox-ecosystem/contracts/device-sync-ws.md`) và kiểm thử tự động hai đầu.
