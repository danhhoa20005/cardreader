# Tasks: CMIS & Dual Android TV Box Unified Ecosystem

**Input**: Design documents from `/specs/001-cmis-tvbox-ecosystem/`
**Prerequisites**: `plan.md`, `spec.md`, `data-model.md`, `contracts/device-sync-ws.md`

## Phase 1: Foundational Multi-Province Data Model & RBAC (`US1`)

- [x] T001 Decouple `School` from `Ward` (`parent: null`) and enforce canonical constraints in `data-model.md` for `Province.id`, `Province.name`, `Province.code`, `Ward.id`, `Ward.provinceId`, `Ward.name`, `School.id`, `School.name`, `School.code`, `School.wardId`, `Branch.id`, `Branch.schoolId`, `Branch.wardId`, `Branch.name`, `Branch.lat`, and `Branch.lng` in `Server_TrungTam/cardreader-central-server.js` (`FR-001`, `FR-002`)
- [x] T002 Implement dual-axis unit aggregation (`computeUnitsTreeForUser`) with ghost-ward elimination on branch relocation/deletion and province-scoped RBAC checks (`data-model.md`: `User.username`, `User.role`, `User.provinceIds`) in `Server_TrungTam/cardreader-central-server.js` (`FR-002`, `FR-004`)
- [x] T003 Synchronize dual-axis UI views (`ORG` unified School tree vs `GEO` non-duplicated Ward->Branch tree), national 3-column manager, Bezier/GPS & LAN diagrams, and bidirectional `School ⇄ Branch ⇄ Province/Ward` selectors in `Server_TrungTam/cardreader-central-server.js` (`FR-003`)

## Phase 2: Real-Time Sync, 1:1 Localhost Tunnel & Unified Remote Control (`US2`)

- [x] T004 Implement RFC 6455 WebSocket `/ws/device` + HTTP `/api/device/sync` + LAN mDNS/UDP discovery and secondary `O(1)` device indexing (`data-model.md`: `Device.deviceId`, `Device.seqNum`, `Device.deviceCategory`, `Device.branchId`) in `Server_TrungTam/cardreader-central-server.js` (`FR-005`, `SC-002`)
- [x] T005 Implement 1:1 `/box/:slug/` and `/remote-console/:deviceId/` HTTP+WS reverse-proxy bridge with `< 1.5s` fast-abort on device disconnect (`504`) in `Server_TrungTam/cardreader-central-server.js` (`FR-006`, `SC-006`)
- [x] T006 Implement unified single & batch command dispatcher (`start_or_open`, `reload_or_scan`, `sync_offline`, `unlock_system_permissions`, `reboot_device`, `dpad_key`, `install_update`) across `Server_TrungTam`, `cardreader`, and `paluzz` (`FR-007`, `FR-013`)

## Phase 3: On-Demand Live Screen & 5,000+ Box Scalability (`US3`)

- [x] T007 Implement default-OFF On-Demand Live Screen with 12-stream governor (`MAX_CONCURRENT_WATCHED_SCREENS = 12`), 90s idle auto-off, and 16 MB screenshot RAM byte-budget in `Server_TrungTam/cardreader-central-server.js` (`FR-008`, `FR-011`, `SC-001`, `SC-005`)
- [x] T008 Implement pre-compressed Brotli/Gzip static serving with `ETag 304`, memoized overview snapshots, and generation-guarded async DB persistence in `Server_TrungTam/cardreader-central-server.js` (`FR-011`, `SC-001`, `SC-003`)

## Phase 4: Zero-Trust Security & Encryption at Rest (`US4`)

- [x] T009 Implement AES-256-GCM encryption at rest (`data-model.md`: `Device.deviceToken`, `User.totpSecret`) across both primary DB and local/exported `backups/*.json`, SHA-256 hashed sessions, and tamper-evident SHA-256 audit chain in `Server_TrungTam/cardreader-central-server.js` (`FR-009`)
- [x] T010 Implement TOTP 2FA + recovery codes, rotating-IP brute-force lockout (`429`), IP firewall, CSRF/CSWSH origin enforcement (`403`), safe URI/Cookie decoding, and instant `/ws/admin` revocation on user disable/delete in `Server_TrungTam/cardreader-central-server.js` (`FR-010`)

## Phase 5: Apple HIG, Google Material 3 & WCAG 2.2 AA Experience (`US5`)

- [x] T011 Implement Apple HIG & Google M3 design token system (22/22 Light & Dark color pairs `>= 4.5:1`), SF Pro/Roboto typography, Vibrancy blur, elevated-pill Segmented Controls, `44pt/48dp` touch targets, iOS `16px` anti-zoom, `safe-area-inset` + `100dvh`, and `320dp` reflow in `Server_TrungTam/cardreader-central-server.js` (`FR-012`, `SC-004`)
- [x] T012 Implement Google PWA Web App Manifest (`/manifest.webmanifest`), `/apple-touch-icon.svg`, Mobile Bottom Navigation Bar (`cmisBottomNav`), `skip-link`, ARIA landmarks, `prefers-reduced-motion`, and `⌘K`/`Ctrl+K`/`Esc` shortcuts in `Server_TrungTam/cardreader-central-server.js` (`FR-012`, `SC-003`)

## Phase 6: Convergence (Spec Kit Cross-Repo Audit Remediations)

- [x] T013 Expose `flushPendingNow()` in `paluzz/.../service/AttendanceEngine.kt` and handle `"push_pending"` + `"clear_ram_soft"` in `paluzz/.../service/central/PaluzzCentralClient.kt`, plus top-level `"unlock_system_permissions"` in `cardreader/.../lan/CentralServerClient.kt` per `FR-007` and `Constitution VI` (`partial` -> `converged`)
- [x] T014 Emit `{ "type": "stop_watch_screen" }` on stream stop/eviction and `singleShot: true` on 1-frame capture in `Server_TrungTam/cardreader-central-server.js`, and reset `watchScreenUntilMs = 0L` immediately on `"stop_watch_screen"` or `watchScreen == false` in both `CentralServerClient.kt` and `PaluzzCentralClient.kt` per `FR-008` and `SC-005` (`partial` -> `converged`)
- [x] T015 Add `/box/` WebSocket upgrade + `proxy_buffering off` + `3600s` timeout and `application/manifest+json` gzip support in `Server_TrungTam/deploy/nginx-cmis.conf` per `FR-006` (`partial` -> `converged`)
- [x] T016 Synchronize root `Cai_Dat_TVBox_1_Lan_Vinh_Vien.{command,bat}` with `Server_TrungTam/`, align `package.json`, `server-version.json`, `README.md`, and `THIET_KE_HE_THONG.md` to `v3.4.2` / `v3.1.4`, and verify all JUnit + 9 Server E2E suites pass `100%` per `FR-013`, `FR-014`, and `SC-007` (`partial` -> `converged`)
- [x] T017 Implement 3-layer Guided Onboarding & Contextual Help System (`#btnOpenGuideCenter`, `#cmisQuickStartBanner` 4-step live checklist, 4 interactive Spotlight Coach-Mark Tours `CMIS_TOURS`, 9 contextual tab guides `CMIS_CONTEXT_GUIDES`, 8 searchable field playbooks `CMIS_PLAYBOOKS`, and `?`/`F1`/`←`/`→`/`Esc` keyboard navigation) in `Server_TrungTam/cardreader-central-server.js` per `FR-015` (`v3.4.3`)
