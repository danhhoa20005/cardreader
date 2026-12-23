# CMIS & ChamCongBox Ecosystem Constitution

## Core Principles

### I. Zero-Dependency Single-File Server & Autonomous 24/7 TV Box Operation (NON-NEGOTIABLE)
- `Server_TrungTam/cardreader-central-server.js` MUST remain a self-contained pure Node.js (>= 18) runtime with zero external `npm` runtime dependencies so any Windows/macOS/Linux PC or Ubuntu VPS can run 24/7 without dependency breakage.
- Both Android TV Box applications (`cardreader` on LAN `:8686` and `paluzz` on LAN `:8080`) MUST operate autonomously 24/7 during Internet or Central Server outages, queuing offline card scans and biometric check-ins locally and synchronizing automatically upon reconnection.

### II. Decoupled Dual-Axis Multi-Province / Multi-Ward Organization Model (NON-NEGOTIABLE)
- `School` MUST be modeled as a top-level organizational owner (`parent: null`) independent of geographic hierarchy so a single school or institution can operate branches across multiple Provinces and multiple Wards without node duplication or double-counted statistics.
- `Branch` MUST carry its physical administrative location (`wardId` -> `provinceId`).
- All trees, diagrams, filters, and setup forms MUST support both the Organizational axis (`Toàn quốc ▸ Trường ▸ Các Phân hiệu [Xã, Tỉnh] ▸ TV Box`) and the Geographic axis (`Toàn quốc ▸ Tỉnh ▸ Xã ▸ Phân hiệu tại xã ▸ TV Box`) with zero duplicated `School` nodes and zero ghost references after branch relocation.

### III. Zero-Trust Security, Encryption at Rest & Province-Scoped RBAC (NON-NEGOTIABLE)
- Secrets (`deviceToken`, `cloneablePassword`, `totpSecret`, `webhookSecret`, `recoveryCodes`) MUST be encrypted at rest using AES-256-GCM (`.server-master.key` `0600`) in both primary storage (`cardreader-central-db.json`) and local/exported backups (`backups/*.json`).
- Sessions MUST be stored as SHA-256 hashes, protected against CSRF and Cross-Site WebSocket Hijacking (CSWSH), and revoked immediately across live WebSockets when an account is disabled or deleted.
- Province-scoped RBAC (`admin`, `operator`, `viewer` + `provinceIds`) MUST be enforced consistently across REST endpoints, WebSocket channels, batch commands, and `/box/:slug/` or `/remote-console/:id/` proxy tunnels.
- No secrets, `.env`, `.key`, runtime databases, or PII may ever be committed to Git.

### IV. On-Demand Resource Efficiency & 5,000+ Box Scalability (NON-NEGOTIABLE)
- Live TV screen streaming MUST default to OFF (`0` active streams when browsing or controlling boxes) and activate strictly on demand (`singleShot` 1-frame capture or 90-second auto-expiring live watch), capped by a server-side governor (`MAX_CONCURRENT_WATCHED_SCREENS = 12`) with instant `stop_watch_screen` teardown sent to the TV Box on stop or eviction.
- Static assets (`GET /`, `/api/vn-catalog`, `/favicon.svg`, `/apple-touch-icon.svg`) MUST use pre-compressed Brotli/Gzip buffers with `ETag` `304 Not Modified`, secondary `O(1)` lookup indexes (`seqNum`, `MAC`, `pairingCode`, `hwFingerprint`), and bounded screenshot RAM (`<= 16 MB`).

### V. Apple Human Interface Guidelines (HIG), Google Material Design 3 (M3) & WCAG 2.2 AA
- All web interfaces MUST satisfy WCAG 2.2 AA contrast (`>= 4.5:1` for text/controls, `>= 12:1` primary text) in both Light and Dark themes, respect `prefers-color-scheme` and `prefers-reduced-motion`, and maintain `0` idle looping animations.
- Interactive controls MUST provide `>= 44pt` (`44px`) desktop / `>= 48dp` (`48px`) coarse-pointer touch targets, prevent iOS Safari input auto-zoom (`font-size >= 16px` on touch), honor `env(safe-area-inset-*)` + `100dvh`, and reflow cleanly at `320dp @ 200%` without horizontal overflow.

### VI. Safe Hot-OTA & Cross-Repo Wire Contract Parity (NON-NEGOTIABLE)
- `ADMIN_PORTAL_HTML` inside `cardreader-central-server.js` MUST contain `0` raw `${...}` template interpolations and pass inline JavaScript compilation (`new vm.Script(...)`) before any release.
- `SERVER_VERSION`, `PORTAL_UI_VERSION`, `server-version.json` (`version` + `sha256`), and `package.json` MUST match identically.
- Every command dispatched by `Server_TrungTam` (`connect_now`, `start_attendance`, `push_pending`, `sync_offline_now`, `unlock_system_permissions`, `reboot_device`, `update_install`, `dpad_key`, `capture_screenshot_now`, `stop_watch_screen`, `web_proxy_req`) MUST have a verified, tested handler in both `cardreader` and `paluzz`.

### VII. Evidence-Backed Verification & Git Discipline
- No feature or fix may be reported complete without executed verification commands (`JUnit` unit tests for Android apps, `Hot-OTA 3-Layer Gate` + `E2E` suites for Central Server).
- Destructive Git commands (`git reset --hard`, `git clean -fdx`, `push --force`) are strictly forbidden; `git commit`, `git push`, and releases require explicit user approval.

## Technical & Operational Constraints

- **Central Server**: Node.js >= 18 (`Server_TrungTam/cardreader-central-server.js`), primary domain `https://cmis.io.vn` (Nginx Reverse Proxy or Cloudflare Named Tunnel) + LAN mDNS (`cmis.local`, `webtong.local`) + UDP Beacon (`53541`).
- **Android TV Box App 1 (`cardreader`)**: Kotlin Android (`minSdk 23+`), USB HID RFID multi-scanner kiosk, embedded LAN HTTP/WS server `:8686`, silent OTA via Device Owner / Root `su` + Accessibility fallback.
- **Android TV Box App 2 (`paluzz`)**: Kotlin Jetpack Compose Android (`minSdk 24+`), Hikvision ISAPI (`:80/:443`) + FKAttend (`:5005`) 24/7 attendance bridge, embedded LAN HTTP/WS 5-zone console `:8080`, silent OTA via Device Owner / Root `su`.

## Quality Gates

1. **Gate 1 — Hot-OTA 3-Layer Check**: `node --check cardreader-central-server.js`, `0` `${` in `ADMIN_PORTAL_HTML`, `vm.Script` compile of inline portal scripts, and `SHA-256` manifest parity.
2. **Gate 2 — Cross-Artifact Spec Kit Audit**: `/speckit-analyze` & `/speckit-converge` zero CRITICAL/HIGH gaps across `spec.md`, `plan.md`, `data-model.md`, `contracts/`, and `tasks.md`.
3. **Gate 3 — Full E2E & Cross-Repo Test Matrix**: Server E2E suites (Multi-Province, Apple/Google UI & WCAG AA, Security, 5,000-Box Performance, On-Demand Screen, Hidden-Bug Audit) + Android `testDebugUnitTest` on `cardreader` and `paluzz`.

## Governance

This Constitution supersedes ad-hoc conventions across `Server_TrungTam`, `cardreader`, and `paluzz`. Any architectural or wire-protocol amendment MUST update `.specify/memory/constitution.md`, the active `specs/` contracts, and automated E2E/JUnit tests in lockstep.

**Version**: 1.0.0 | **Ratified**: 2026-12-23 | **Last Amended**: 2026-12-23
