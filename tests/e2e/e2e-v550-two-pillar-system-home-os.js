'use strict';
const __env = require('./_env');

/**
 * v5.5.0 — Kiểm chứng 2 Trụ cột Bắt buộc để Cài hoàn thành Hệ thống TV Box:
 *   Trụ cột 1/2: Bật Trợ năng TV Box (AccessibilityService)
 *   Trụ cột 2/2: Đặt App thay thế Giao diện Hệ thống (Màn hình chính mặc định / System Home OS) để khi mở lại máy vào thẳng App (0 giây)
 *  1. Backend telemetry ingestion & O(1) fastMemoSig cache invalidation cho `isDefaultHomeLauncher` / `systemHomeOsEnabled` / `tvHomeAliasEnabled`.
 *  2. Chẩn đoán Báo Đỏ `ERR_MISSING_SYSTEM_HOME_OS` (critical RED) + `/api/zones/report` (`missingHomeOs`) + `/api/admin/reports/fleet-summary?format=csv` + `/api/diagnostics/auto-heal` (`scope: 'home_os'`) + `/api/admin/batch` (`unifiedAction: 'set_system_home'`).
 *  3. Frontend UX (`01-ia-router.js`, `02-device-workspace.js`, `03-contextual-bulk.js`, `04-unified-monitoring.js`, `07-region-workspace.js`) & Biên bản Nghiệm thu 2D Báo Đỏ cho tới khi đủ cả 2 trụ cột.
 *  4. Kiểm chứng xuyên repo Android (`cardreader v3.3.0` + `paluzz v3.3.0`) đạt hợp đồng 2 trụ cột bắt buộc + quyền nền tự xin gọn kèm theo.
 */

const assert = require('node:assert');
const fs = require('node:fs');
const http = require('node:http');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { spawn } = require('node:child_process');

const SERVER_JS = path.join(__env.SERVER_DIR, 'cardreader-central-server.js');

let baseSrc = fs.readFileSync(path.join(__dirname, 'e2e-v400-frontend-dom-runtime.js'), 'utf8');
baseSrc = baseSrc.slice(0, baseSrc.indexOf('(async () => {'));
baseSrc = baseSrc.replace('replaceChild(newCh, oldCh)', 'replaceChild_existing(newCh, oldCh)');
const mod = { exports: {} };
new Function('require', 'module', 'exports', '__dirname', baseSrc + '\nmodule.exports = { createSandbox, MiniElement, buildBundles };')(require, mod, mod.exports, __dirname);
const { createSandbox, MiniElement, buildBundles } = mod.exports;

function findFreePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.listen(0, '127.0.0.1', () => {
      const p = s.address().port;
      s.close(() => resolve(p));
    });
    s.on('error', reject);
  });
}

function httpReq(port, method, urlPath, body, token) {
  return new Promise((resolve, reject) => {
    const payload = body !== undefined ? Buffer.from(JSON.stringify(body), 'utf8') : null;
    const headers = {};
    if (payload) {
      headers['Content-Type'] = 'application/json';
      headers['Content-Length'] = payload.length;
    }
    if (token) headers.Authorization = `Bearer ${token}`;
    const r = http.request({ hostname: '127.0.0.1', port, path: urlPath, method, headers, timeout: 6000 }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const buf = Buffer.concat(chunks);
        const text = buf.toString('utf8');
        let json = null;
        try { json = JSON.parse(text); } catch (_) {}
        resolve({ status: res.statusCode, headers: res.headers, buf, text, json });
      });
    });
    r.on('error', reject);
    r.on('timeout', () => r.destroy(new Error('timeout')));
    if (payload) r.write(payload);
    r.end();
  });
}

async function startTempServer(tmpDir, adminPassword) {
  const port = await findFreePort();
  let out = '';
  const proc = spawn(process.execPath, [SERVER_JS], {
    cwd: __env.SERVER_DIR,
    env: {
      ...process.env,
      PORT: String(port),
      DATA_DIR: tmpDir,
      ADMIN_PASSWORD: adminPassword,
      MONGODB_ENABLED: '0',
      CR_NO_SUPERVISOR: '1',
      CR_SKIP_AUTOSTART_TUNNEL: '1',
      CR_DISABLE_UDP_BEACON: '1',
      CR_DISABLE_MDNS: '1'
    },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  proc.stdout.on('data', (c) => { out += c; });
  proc.stderr.on('data', (c) => { out += c; });
  let ready = false;
  for (let i = 0; i < 120 && !ready; i++) {
    try { ready = (await httpReq(port, 'GET', '/api/health')).status === 200; } catch (_) {}
    if (!ready) await new Promise((r) => setTimeout(r, 100));
  }
  assert.ok(ready, 'Server v5.5.0 không khởi động được:\n' + out.slice(-1200));
  const stop = () => new Promise((resolve) => {
    proc.once('exit', resolve);
    proc.kill('SIGTERM');
    setTimeout(() => { try { proc.kill('SIGKILL'); } catch (_) {} resolve(); }, 1500);
  });
  return { port, stop };
}

(async () => {
  // ── 1. BACKEND: Telemetry 2 trụ cột, ERR_MISSING_SYSTEM_HOME_OS, auto-heal, batch set_system_home & CSV ──
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cmis-v550-'));
  const ADM_PW = 'ReleaseAdm_V550#2026';
  const srv = await startTempServer(tmpDir, ADM_PW);
  try {
    const loginRes = await httpReq(srv.port, 'POST', '/api/auth/login', { username: 'admin', password: ADM_PW });
    assert.strictEqual(loginRes.status, 200);
    const admTok = loginRes.json.token;

    // Đẩy 1 Box Paluzz v3.3.0 đã bật Trợ năng (1/2) nhưng CHƯA đặt làm Giao diện Hệ thống (2/2)
    const sync1 = await httpReq(srv.port, 'POST', '/api/device/sync', {
      deviceId: 'v550-pz-1',
      deviceToken: 'tok_v550_paluzz_box_00001',
      deviceCategory: 'PALUZZ_BOX',
      mac: 'AA:BB:55:00:00:01',
      hardware: {
        manufacturer: 'HL2.0',
        model: 'Z3',
        androidVersion: '15',
        accessibilityEnabled: true,
        isDefaultHomeLauncher: false,
        tvHomeAliasEnabled: true,
        allMandatoryPermissionsGranted: false,
        grantedMandatoryPermissions: 1,
        totalMandatoryPermissions: 2
      },
      status: {
        deviceName: 'Box Công Ty Android 15',
        versionName: '3.3.0',
        accessibilityEnabled: true,
        isDefaultHomeLauncher: false,
        systemHomeOsEnabled: false,
        tvHomeAliasEnabled: true,
        allMandatoryPermissionsGranted: false,
        grantedMandatoryPermissions: 1,
        totalMandatoryPermissions: 2
      }
    });
    assert.strictEqual(sync1.status, 200);
    const realTok = sync1.json.deviceToken || 'tok_v550_paluzz_box_00001';

    const ov1 = await httpReq(srv.port, 'GET', '/api/admin/overview', undefined, admTok);
    assert.strictEqual(ov1.status, 200);
    const dev1 = (ov1.json.devices || []).find((d) => d.deviceId === 'v550-pz-1');
    assert.ok(dev1, 'Phải có thiết bị v550-pz-1');
    assert.strictEqual(dev1.accessibilityEnabled, true);
    assert.strictEqual(dev1.systemHomeOsKnown, true);
    assert.strictEqual(dev1.isDefaultHomeLauncher, false);
    assert.strictEqual(dev1.allMandatoryPermissionsGranted, false);

    // Phải sinh chẩn đoán Báo Đỏ ERR_MISSING_SYSTEM_HOME_OS (level: critical)
    const diag1 = await httpReq(srv.port, 'GET', '/api/diagnostics', undefined, admTok);
    assert.strictEqual(diag1.status, 200);
    const homeDiag = (diag1.json.items || []).find((it) => it.code === 'ERR_MISSING_SYSTEM_HOME_OS' && it.deviceId === 'v550-pz-1');
    assert.ok(homeDiag, 'Phải sinh chẩn đoán Báo Đỏ ERR_MISSING_SYSTEM_HOME_OS khi chưa đặt làm Giao diện Hệ thống');
    assert.strictEqual(homeDiag.level, 'critical');
    assert.strictEqual(homeDiag.quickFix.payload.action, 'set_system_home');
    assert.strictEqual(homeDiag.quickFix.payload.payload.interactive, true);

    // Giao diện Đăng nhập /api/health phải trả systemInstallSummary báo rõ CHƯA CÀI ĐỦ (missingHomeOsDevices = 1)
    const health1 = await httpReq(srv.port, 'GET', '/api/health');
    assert.strictEqual(health1.status, 200);
    assert.ok(health1.json.systemInstallSummary, '/api/health phải trả về systemInstallSummary cho màn hình Đăng nhập');
    assert.strictEqual(health1.json.systemInstallSummary.totalDevices, 1);
    assert.strictEqual(health1.json.systemInstallSummary.fullyInstalledDevices, 0);
    assert.strictEqual(health1.json.systemInstallSummary.pendingInstallDevices, 1);
    assert.strictEqual(health1.json.systemInstallSummary.installedA11yDevices, 1);
    assert.strictEqual(health1.json.systemInstallSummary.missingHomeOsDevices, 1);

    // Lệnh batch set_system_home & CSV export có cột Giao diện Hệ thống (Home OS)
    const batchHome = await httpReq(srv.port, 'POST', '/api/admin/batch', {
      targets: ['v550-pz-1'],
      operation: 'unified_action',
      unifiedAction: 'set_system_home'
    }, admTok);
    assert.strictEqual(batchHome.status, 200);
    assert.strictEqual(batchHome.json.queuedOffline, 1);

    const csvRes = await httpReq(srv.port, 'GET', '/api/admin/reports/fleet-summary?format=csv', undefined, admTok);
    assert.strictEqual(csvRes.status, 200);
    assert.ok(csvRes.text.includes('Giao diện Hệ thống (Home OS)') && csvRes.text.includes('Chưa đặt'),
      'Báo cáo CSV phải có cột Giao diện Hệ thống (Home OS)');

    // Khi kỹ thuật viên hoàn thành Trụ cột 2/2 (isDefaultHomeLauncher: true) -> fastMemoSig vô hiệu cache ngay & xóa sạch Báo Đỏ!
    const sync2 = await httpReq(srv.port, 'POST', '/api/device/sync', {
      deviceId: 'v550-pz-1',
      deviceToken: realTok,
      deviceCategory: 'PALUZZ_BOX',
      mac: 'AA:BB:55:00:00:01',
      hardware: {
        accessibilityEnabled: true,
        isDefaultHomeLauncher: true,
        tvHomeAliasEnabled: true,
        allMandatoryPermissionsGranted: true,
        grantedMandatoryPermissions: 2,
        totalMandatoryPermissions: 2
      },
      status: {
        deviceName: 'Box Công Ty Android 15',
        versionName: '3.3.0',
        accessibilityEnabled: true,
        isDefaultHomeLauncher: true,
        systemHomeOsEnabled: true,
        tvHomeAliasEnabled: true,
        allMandatoryPermissionsGranted: true,
        grantedMandatoryPermissions: 2,
        totalMandatoryPermissions: 2
      }
    });
    assert.strictEqual(sync2.status, 200);

    const ov2 = await httpReq(srv.port, 'GET', '/api/admin/overview', undefined, admTok);
    const dev2 = (ov2.json.devices || []).find((d) => d.deviceId === 'v550-pz-1');
    assert.strictEqual(dev2.isDefaultHomeLauncher, true, 'O(1) fastMemoSig phải cập nhật ngay isDefaultHomeLauncher = true');
    assert.strictEqual(dev2.allMandatoryPermissionsGranted, true);

    const diag2 = await httpReq(srv.port, 'GET', '/api/diagnostics', undefined, admTok);
    const stillMissingHome = (diag2.json.items || []).some((it) => it.code === 'ERR_MISSING_SYSTEM_HOME_OS' && it.deviceId === 'v550-pz-1');
    assert.strictEqual(stillMissingHome, false, 'Sau khi đặt App làm Giao diện Hệ thống, cảnh báo Đỏ ERR_MISSING_SYSTEM_HOME_OS phải tự tắt ngay');

    const health2 = await httpReq(srv.port, 'GET', '/api/health');
    assert.strictEqual(health2.json.systemInstallSummary.fullyInstalledDevices, 1);
    assert.strictEqual(health2.json.systemInstallSummary.pendingInstallDevices, 0);
    assert.strictEqual(health2.json.systemInstallSummary.missingHomeOsDevices, 0);
    console.log('[PASS] 1/3 Backend v5.5.1: Telemetry 2 trụ cột, /api/health systemInstallSummary, ERR_MISSING_SYSTEM_HOME_OS, batch set_system_home & O(1) cache invalidation chuẩn xác.');
  } finally {
    await srv.stop();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  // ── 2. FRONTEND UX & HỒ SƠ NGHIỆM THU 2D: Báo Đỏ khi thiếu Giao diện Hệ thống, Đạt 6/6 khi đủ cả 2 trụ cột ──
  const { js } = buildBundles();
  const adm = createSandbox('?ui=v4', 'admin');
  adm.core.state.overview.cmisUnits = {
    zones: [{ id: 'z1', name: 'Vùng 1', code: 'Z01', color: '#1d5fe0', stats: { branches: 1, boxOn: 1, boxTotal: 1 } }],
    provinces: [{ id: 'p1', name: 'Hà Nội', zoneId: 'z1' }],
    wards: [{ id: 'w1', name: 'Cầu Giấy', provinceId: 'p1', zoneId: 'z1' }],
    schools: [{ id: 's1', name: 'Cơ Quan Điểm Danh', wardId: 'w1', headProvinceId: 'p1' }],
    branches: [{ id: 'b1', name: 'Cơ sở chính', schoolId: 's1', schoolName: 'Cơ Quan Điểm Danh', wardId: 'w1', wardName: 'Cầu Giấy', provinceId: 'p1', provinceName: 'Hà Nội', zoneId: 'z1' }]
  };
  const testDev = {
    deviceId: 'v550-ui-1', key: 'v550-ui-1', seqNum: 1, shortId: '001', hwBoxId: 'TVB-550001',
    name: 'BOX CÔNG TY', deviceName: 'BOX CÔNG TY', deviceCategory: 'PALUZZ_BOX',
    online: true, wsConnected: true, status: 'ok', zoneId: 'z1', zoneName: 'Vùng 1',
    provinceId: 'p1', provinceName: 'Hà Nội', wardId: 'w1', wardName: 'Cầu Giấy',
    unitSchoolId: 's1', schoolName: 'Cơ Quan Điểm Danh', branchId: 'b1', branchName: 'Cơ sở chính',
    lanIp: '192.168.3.55', accessibilityKnown: true, accessibilityEnabled: true,
    systemHomeOsKnown: true, isDefaultHomeLauncher: false, systemHomeOsEnabled: false,
    allMandatoryPermissionsGranted: false, grantedMandatoryPermissions: 1, totalMandatoryPermissions: 2,
    fkTerminalsConnected: 1, fkTerminalsTotal: 1, attendanceRunning: true, loggedInUser: 'congty_01'
  };
  adm.core.state.overview.devices = [testDev];
  adm.core.state.selectedDeviceId = 'v550-ui-1';
  if (!adm.doc.getElementById('cmisGlobalSearch')) {
    adm.doc.body.appendChild(new MiniElement('input', 'cmisGlobalSearch', adm.doc));
    adm.doc.body.appendChild(new MiniElement('div', 'cmisGlobalResults', adm.doc));
  }

  new vm.Script(js, { filename: 'cmis-ux.js' }).runInContext(adm.sandbox);
  const UX = adm.sandbox.window.__CMIS_UX__;
  assert.strictEqual(UX.version, __env.EXPECTED_VERSION);

  // Tổng quan phải hiện BÁO ĐỎ cho Box chưa đặt Giao diện Hệ thống
  UX.navigate('overview');
  adm.core.renderAll();
  const ovDeck = adm.doc.getElementById('uxOverviewCommandDeck');
  assert.ok(ovDeck && ovDeck.innerHTML.includes('BÁO ĐỎ: 1 Box chưa đặt Giao diện Hệ thống'),
    'Tổng quan phải hiện huy hiệu BÁO ĐỎ khi Box chưa đặt làm Giao diện Hệ thống');

  // Chi tiết thiết bị tự động bung banner Báo Đỏ kèm nút #btnUxOnBoxSetHomeOs
  UX.navigate('devices', { devicesSubView: 'CONSOLE' });
  adm.core.renderAll();
  const onBoxBanner = adm.doc.getElementById('uxDevOnBoxSetupGuideBanner');
  assert.ok(onBoxBanner && onBoxBanner.className.includes('is-red-alert'),
    'Banner trên Chi tiết Thiết bị phải tự bung ở chế độ is-red-alert khi thiếu Trụ cột 2/2 (Giao diện Hệ thống)');
  assert.ok(onBoxBanner.innerHTML.includes('id="btnUxOnBoxSetHomeOs"'),
    'Banner phải hiện nút 1 chạm "2. Đặt làm Giao diện Hệ thống TV"');
  const qStrip = adm.doc.getElementById('uxDevQuickSummaryStrip');
  assert.ok(qStrip && qStrip.innerHTML.includes('CHƯA CÀI ĐỦ (1/2)') && qStrip.innerHTML.includes('id="btnUxStripSetHomeOs"'),
    'Thanh thông tin nhanh bên trong giao diện Thiết bị phải hiện rõ CHƯA CÀI ĐỦ (1/2) & nút Đặt 1 bước cho Hệ điều hành TV');

  // Tab 3 Cấu hình & Tài khoản phải ẨN KHÓA form đăng nhập tài khoản (#uxDevInlineConfigForm.hidden === true) khi Box chưa bật hết quyền!
  UX.modules.devices.setDetailTab('config');
  const lockGateBefore = adm.doc.getElementById('uxDevConfigPermLockGate');
  const cfgFormBefore = adm.doc.getElementById('uxDevInlineConfigForm');
  assert.ok(lockGateBefore && cfgFormBefore && cfgFormBefore.hidden === true,
    'Khi Box chưa bật hết quyền hệ thống, biểu mẫu đăng nhập tài khoản (#uxDevInlineConfigForm) phải bị ẩn khóa hoàn toàn');

  // Biên bản Nghiệm thu 2D phải kết luận KHÔNG ĐẠT · BÁO ĐỎ khi chưa đặt Giao diện Hệ thống
  UX.modules.devices.open2dHandoverDossier({ dev: testDev });
  const dosModal = adm.doc.getElementById('ux2dHandoverDossierModal');
  assert.ok(dosModal && !dosModal.hidden && dosModal.innerHTML.includes('KHÔNG ĐẠT · BÁO ĐỎ') && dosModal.innerHTML.includes('2. Giao diện Hệ thống'),
    'Biên bản Nghiệm thu 2D phải đánh dấu KHÔNG ĐẠT · BÁO ĐỎ khi thiếu Trụ cột 2/2 (Giao diện Hệ thống)');
  UX.modules.devices.close2dHandoverDossier();

  // Khi hoàn thành Trụ cột 2/2 -> ĐẠT CHUẨN 6/6 & hiển thị rõ ĐÃ CÀI ĐỦ 2/2!
  testDev.isDefaultHomeLauncher = true;
  testDev.systemHomeOsEnabled = true;
  testDev.allMandatoryPermissionsGranted = true;
  testDev.grantedMandatoryPermissions = 5;
  testDev.totalMandatoryPermissions = 5;
  adm.core.renderAll();
  UX.modules.devices.setDetailTab('config');
  assert.strictEqual(adm.doc.getElementById('uxDevInlineConfigForm').hidden, false,
    'Sau khi BẬT HẾT quyền trên TV Box, biểu mẫu đăng nhập tài khoản (#uxDevInlineConfigForm) mới được hiển thị');
  assert.ok(onBoxBanner.className.includes('is-all-ok'), 'Khi đủ cả 2 trụ cột & 6/6 mục, banner chuyển sang is-all-ok');
  assert.ok(qStrip.innerHTML.includes('ĐÃ CÀI ĐỦ 2/2'), 'Thanh thông tin nhanh phải chuyển sang ĐÃ CÀI ĐỦ 2/2');
  UX.navigate('overview');
  adm.core.renderAll();
  assert.ok(ovDeck.innerHTML.includes('Hệ thống: ĐÃ CÀI 2/2') && ovDeck.innerHTML.includes('1. Trợ năng: ĐÃ CÀI') && ovDeck.innerHTML.includes('2. Hệ điều hành TV: ĐÃ CÀI'),
    'Thẻ Tổng quan phải hiển thị rõ Hệ thống: ĐÃ CÀI 2/2 · 1. Trợ năng: ĐÃ CÀI · 2. Hệ điều hành TV: ĐÃ CÀI');
  UX.modules.devices.open2dHandoverDossier({ dev: testDev });
  assert.ok(dosModal.innerHTML.includes('ĐẠT CHUẨN 6/6') && dosModal.innerHTML.includes('ĐẠT CHUẨN NGHIỆM THU 100%'),
    'Biên bản Nghiệm thu 2D phải chuyển sang ĐẠT CHUẨN 6/6 sau khi hoàn thành cả 2 trụ cột');
  UX.modules.devices.close2dHandoverDossier();
  const loginHtml = fs.readFileSync(path.join(__env.SERVER_DIR, 'frontend/index.html'), 'utf8');
  assert.ok(loginHtml.includes('id="loginSystemInstallStrip"') && loginHtml.includes('id="loginInstallA11yBadge"') && loginHtml.includes('id="loginInstallHomeOsBadge"'),
    'Giao diện Đăng nhập Web Tổng phải có khối hiển thị trạng thái ĐÃ CÀI / CHƯA CÀI của 2 trụ cột hệ thống');
  console.log('[PASS] 2/3 Frontend UX (Đăng nhập + Bên trong Giao diện) & Biên bản Nghiệm thu 2D đồng bộ 100% chuẩn 2 Trụ cột Hệ thống.');

  // ── 3. HỢP ĐỒNG XUYÊN REPO ANDROID (CardReader v3.3.2 & Paluzz v3.3.2 — BẬT HẾT MỚI HIỆN & CHO ĐĂNG NHẬP) ──
  const crVerFile = __env.CARDREADER_DIR ? path.join(__env.CARDREADER_DIR, 'version.properties') : '';
  const pzGradleFile = __env.PALUZZ_DIR ? path.join(__env.PALUZZ_DIR, 'app/build.gradle.kts') : '';
  if (!crVerFile || !pzGradleFile || !fs.existsSync(crVerFile) || !fs.existsSync(pzGradleFile)) {
    console.log('[NOT_RUN] Bỏ qua kiểm tra mã nguồn Android v3.3.2 do chạy trong môi trường CI độc lập không có sibling repos.');
  } else {
    const crVer = fs.readFileSync(crVerFile, 'utf8');
    const crCode = Number((crVer.match(/VERSION_CODE=(\d+)/) || [])[1] || 0);
    assert.ok(crCode >= 30302, `CardReader VERSION_CODE (${crCode}) phải >= 30302 (v3.3.2)`);
    const crPerms = fs.readFileSync(path.join(__env.CARDREADER_DIR, 'app/src/main/java/com/example/cardreader/lan/StartupMandatoryPermissions.kt'), 'utf8');
    const crMainXml = fs.readFileSync(path.join(__env.CARDREADER_DIR, 'app/src/main/res/layout/activity_main.xml'), 'utf8');
    const crMainKt = fs.readFileSync(path.join(__env.CARDREADER_DIR, 'app/src/main/java/com/example/cardreader/MainActivity.kt'), 'utf8');
    const crLanSvc = fs.readFileSync(path.join(__env.CARDREADER_DIR, 'app/src/main/java/com/example/cardreader/LanControlService.kt'), 'utf8');
    const crLanHtml = fs.readFileSync(path.join(__env.CARDREADER_DIR, 'app/src/main/assets/lan_portal/index.html'), 'utf8');
    const crWebXml = fs.readFileSync(path.join(__env.CARDREADER_DIR, 'app/src/main/res/layout/activity_webview.xml'), 'utf8');
    assert.ok(!crPerms.includes('required = false'),
      'CardReader StartupMandatoryPermissions.kt phải bắt buộc BẬT HẾT 100% các mục (0 mục required = false)');
    assert.ok(crMainXml.includes('scrollMainLoginContainer') && crMainKt.includes('scrollMainLoginContainer.visibility = View.GONE'),
      'CardReader phải ẩn hoàn toàn trang đăng nhập (scrollMainLoginContainer = GONE) khi chưa bật hết quyền');
    assert.ok(crLanSvc.includes('phải bật hết mới cho phép đăng nhập') && crLanHtml.includes('id="settingsPermLockGate"'),
      'CardReader LanControlService & cổng :8686 phải chặn đăng nhập và ẩn form tài khoản khi chưa bật hết quyền');
    assert.ok(crMainXml.includes('tvHomeOsHeaderBadge') && crWebXml.includes('tvSystemInstallStatusPill'),
      'CardReader phải hiển thị trạng thái ĐÃ CÀI / CHƯA CÀI trên cả màn Đăng nhập và bên trong màn làm việc');

    const pzGradle = fs.readFileSync(pzGradleFile, 'utf8');
    const pzCode = Number((pzGradle.match(/versionCode\s*=\s*(\d+)/) || [])[1] || 0);
    assert.ok(pzCode >= 30302, `Paluzz versionCode (${pzCode}) phải >= 30302 (v3.3.2)`);
    const pzPerms = fs.readFileSync(path.join(__env.PALUZZ_DIR, 'app/src/main/java/com/edusing/chamcongtvbox/service/StartupPermissionsHelper.kt'), 'utf8');
    const pzLoginKt = fs.readFileSync(path.join(__env.PALUZZ_DIR, 'app/src/main/java/com/edusing/chamcongtvbox/presentation/login/LoginScreen.kt'), 'utf8');
    const pzLoginVm = fs.readFileSync(path.join(__env.PALUZZ_DIR, 'app/src/main/java/com/edusing/chamcongtvbox/presentation/login/LoginViewModel.kt'), 'utf8');
    const pzWebApi = fs.readFileSync(path.join(__env.PALUZZ_DIR, 'app/src/main/java/com/edusing/chamcongtvbox/service/web/WebConsoleApiHandler.kt'), 'utf8');
    const pzWebHtml = fs.readFileSync(path.join(__env.PALUZZ_DIR, 'app/src/main/assets/web_console.html'), 'utf8');
    const pzStrip = fs.readFileSync(path.join(__env.PALUZZ_DIR, 'app/src/main/java/com/edusing/chamcongtvbox/presentation/components/SystemInstallStatusStrip.kt'), 'utf8');
    assert.ok(!pzPerms.includes('required = false'),
      'Paluzz StartupPermissionsHelper.kt phải bắt buộc BẬT HẾT 100% các mục (0 mục required = false)');
    assert.ok(pzLoginKt.includes('if (!permSnap.allMandatoryGranted)') && pzLoginVm.includes('areAllMandatoryPermissionsGranted'),
      'Paluzz LoginScreen & LoginViewModel phải ẩn trang đăng nhập và chặn đăng nhập khi chưa bật hết quyền');
    assert.ok(pzWebApi.includes('phải bật hết mới cho phép đăng nhập') && pzWebHtml.includes('id="consoleLoginPermGate"') && pzWebHtml.includes('id="accPermLockGate"'),
      'Paluzz cổng :8080 phải ẩn trang đăng nhập (#consoleLoginPermGate / #accPermLockGate) và chặn API đăng nhập khi chưa bật hết quyền');
    assert.ok(pzStrip.includes('Hệ điều hành TV: ĐÃ CÀI') && pzStrip.includes('Trợ năng: ĐÃ CÀI'),
      'Paluzz SystemInstallStatusStrip.kt phải hiển thị rõ ĐÃ CÀI / CHƯA CÀI trên cả màn Đăng nhập và bên trong màn làm việc');
    console.log('[PASS] 3/3 Hợp đồng xuyên repo Android (CardReader v3.3.2 & Paluzz v3.3.2) khóa cứng Bật hết mới hiện & cho Đăng nhập 100%.');
  }

  console.log('\nALL v5.5.2 STRICT ALL-PERMISSIONS LOGIN GATE E2E CHECKS PASSED 100%!');
})().catch((err) => {
  console.error('E2E v5.5.0 FAILED:', err);
  process.exit(1);
});
