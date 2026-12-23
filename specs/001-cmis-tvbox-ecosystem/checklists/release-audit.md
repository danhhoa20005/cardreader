# Release & Ecosystem Quality Checklist: CMIS v3.4.2 + Android TV Box v3.1.4

**Purpose**: Cổng kiểm định chất lượng xuất xưởng theo chuẩn GitHub Spec Kit cho toàn bộ hệ sinh thái `Server_TrungTam` + `cardreader` + `paluzz`.
**Created**: 2026-12-23
**Feature**: [spec.md](file:///Users/MAC/Developer/chamcongBox/Server_TrungTam/specs/001-cmis-tvbox-ecosystem/spec.md)

## A. Kiến Trúc Đơn Vị Đa Tỉnh / Đa Xã (`FR-001`..`FR-004`)
- [x] CHK001 `School` được định nghĩa `parent: null` (`School.wardId` tùy chọn), tạo được Trường liên tỉnh không cần chọn Xã trước.
- [x] CHK002 Thống kê `ORG` (toàn Trường) và `GEO` (từng Tỉnh/Xã) khớp tuyệt đối, `0` nhân bản nút Trường, `0` bóng ma khi chuyển/xóa Phân hiệu cũ.
- [x] CHK003 RBAC theo `User.provinceIds` cách ly đúng từng Phân hiệu/Box và đường hầm `/box/:slug/` theo Tỉnh được giao.

## B. Đồng Bộ Giao Thức & Đường Hầm Xuyên 3 Repo (`FR-005`..`FR-008`)
- [x] CHK004 Lệnh `sync_offline_now` -> `push_pending` thực thi thành công trên cả `cardreader` lẫn `paluzz` (`flushPendingNow()`).
- [x] CHK005 Lệnh `unlock_system_permissions`, `reboot_device`, `dpad_key`, `update_install` tương thích 100% ở cả chế độ lệnh lẻ và lệnh hợp nhất hàng loạt.
- [x] CHK006 Màn hình trực tiếp mặc định `0` luồng; bấm tắt hoặc thu hồi luồng gửi `stop_watch_screen` đưa `watchScreenUntilMs` trên cả 2 App Android về `0` ngay lập tức; `singleShot` chỉ chụp đơn không giữ luồng.
- [x] CHK007 `deploy/nginx-cmis.conf` mở đầy đủ WebSocket & `proxy_buffering off` (`3600s`) cho cả `/ws/`, `/box/` và `/remote-console/`.

## C. Bảo Mật Zero-Trust, Hiệu Năng 5.000+ Box & Chuẩn UI Google/Apple (`FR-009`..`FR-012`)
- [x] CHK008 Mọi bí mật trên đĩa và trong `backups/*.json` mã hóa `AES-256-GCM` (`enc:gcm1:`), phiên băm `SHA-256`, khóa tài khoản ngắt ngay WebSocket đang mở.
- [x] CHK009 Benchmark `5.000` TV Box đạt `< 100 ms` Warm Overview, `< 15 ms` tra cứu `O(1)`, trần RAM ảnh `<= 16 MB`, gói HTML Brotli `< 220 KB`.
- [x] CHK010 Đạt chuẩn Apple HIG + Google Material 3 + WCAG 2.2 AA: 22/22 cặp màu Sáng/Tối `>= 4.5:1`, vùng chạm `44pt/48dp`, chống phóng to Safari `>= 16px`, `safe-area-inset`, PWA Manifest và Thanh điều hướng đáy di động.

## D. Toàn Vẹn Hot-OTA, Công Cụ Xuất Kho & Tài Liệu (`FR-013`..`FR-014`)
- [x] CHK011 Cổng Hot-OTA 3 lớp đạt `PASS` (`node --check`, `0` `${` trong `ADMIN_PORTAL_HTML`, `vm.Script` inline JS OK).
- [x] CHK012 Đồng bộ phiên bản `3.4.2` + `sha256` trên `cardreader-central-server.js`, `server-version.json`, `package.json`, tài liệu kiến trúc và đồng bộ cặp script `Cai_Dat_TVBox_1_Lan_Vinh_Vien.*` giữa thư mục gốc và `Server_TrungTam`.
