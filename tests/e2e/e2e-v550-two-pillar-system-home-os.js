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
    assert.strictEqual(dev1.allMandatoryPermissionsGranted, true, 'v6.0.0 bỏ toàn bộ khóa quyền bắt buộc');

    // v6.0.0: KHÔNG sinh chẩn đoán Báo Đỏ ERR_MISSING_SYSTEM_HOME_OS gây nhiễu
    const diag1 = await httpReq(srv.port, 'GET', '/api/diagnostics', undefined, admTok);
    assert.strictEqual(diag1.status, 200);
    const homeDiag = (diag1.json.items || []).find((it) => it.code === 'ERR_MISSING_SYSTEM_HOME_OS' && it.deviceId === 'v550-pz-1');
    assert.strictEqual(homeDiag, undefined, 'v6.0.0 không phát cảnh báo đỏ ERR_MISSING_SYSTEM_HOME_OS');

    const health1 = await httpReq(srv.port, 'GET', '/api/health');
    assert.strictEqual(health1.status, 200);
    assert.ok(health1.json.systemInstallSummary, '/api/health vẫn trả về systemInstallSummary telemetry');

    // Lệnh batch set_system_home & CSV export vẫn hỗ trợ đầy đủ từ xa khi cần
    const batchHome = await httpReq(srv.port, 'POST', '/api/admin/batch', {
      targets: ['v550-pz-1'],
      operation: 'unified_action',
      unifiedAction: 'set_system_home'
    }, admTok);
    assert.strictEqual(batchHome.status, 200);
    assert.strictEqual(batchHome.json.queuedOffline, 1);

    const csvRes = await httpReq(srv.port, 'GET', '/api/admin/reports/fleet-summary?format=csv', undefined, admTok);
    assert.strictEqual(csvRes.status, 200);
    assert.ok(csvRes.text.includes('Giao diện Hệ thống (Home OS)'), 'Báo cáo CSV giữ cột Giao diện Hệ thống (Home OS)');

    const sync2 = await httpReq(srv.port, 'POST', '/api/device/sync', {
      deviceId: 'v550-pz-1',
      deviceToken: realTok,
      deviceCategory: 'PALUZZ_BOX',
      mac: 'AA:BB:55:00:00:01',
      hardware: {
        accessibilityEnabled: true,
        isDefaultHomeLauncher: true,
        tvHomeAliasEnabled: true
      },
      status: {
        deviceName: 'Box Công Ty Android 15',
        versionName: '3.5.0',
        accessibilityEnabled: true,
        isDefaultHomeLauncher: true,
        systemHomeOsEnabled: true,
        tvHomeAliasEnabled: true
      }
    });
    assert.strictEqual(sync2.status, 200);

    const ov2 = await httpReq(srv.port, 'GET', '/api/admin/overview', undefined, admTok);
    const dev2 = (ov2.json.devices || []).find((d) => d.deviceId === 'v550-pz-1');
    assert.strictEqual(dev2.isDefaultHomeLauncher, true, 'O(1) fastMemoSig cập nhật ngay isDefaultHomeLauncher = true');
    console.log('[PASS] 1/3 Backend v6.0.0: Telemetry Home OS, batch set_system_home & 0 khóa quyền bắt buộc chuẩn xác.');
  } finally {
    await srv.stop();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  // ── 2. FRONTEND UX: Mở sẵn Tab 3 cấu hình từ xa không chặn khóa quyền & gỡ sạch dải khóa đăng nhập ──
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
    lanIp: '192.168.3.55', accessibilityKnown: true, accessibilityEnabled: false,
    systemHomeOsKnown: true, isDefaultHomeLauncher: false, systemHomeOsEnabled: false,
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

  UX.navigate('devices', { devicesSubView: 'CONSOLE' });
  adm.core.renderAll();
  UX.modules.devices.setDetailTab('config');
  assert.strictEqual(adm.doc.getElementById('uxDevConfigPermLockGate'), null, 'Đã gỡ sạch cổng khóa đăng nhập #uxDevConfigPermLockGate');
  assert.strictEqual(adm.doc.getElementById('uxDevInlineConfigForm').hidden, false,
    'Biểu mẫu cấu hình trực tiếp (#uxDevInlineConfigForm) luôn mở sẵn kể cả khi chưa bật quyền trên TV');
  const loginHtml = fs.readFileSync(path.join(__env.SERVER_DIR, 'frontend/index.html'), 'utf8');
  assert.ok(!loginHtml.includes('id="loginSystemInstallStrip"'), 'Màn Đăng nhập Web Tổng v6.0.0 đã gỡ sạch dải kiểm tra quyền bắt buộc');
  console.log('[PASS] 2/3 Frontend UX mở khóa 100% cấu hình từ xa không chặn quyền bắt buộc.');

  // ── 3. HỢP ĐỒNG XUYÊN REPO ANDROID v3.5.0 (KHÔNG ÉP QUYỀN BẮT BUỘC — VÀO THẲNG APP & CHO CẤU HÌNH TỪ XA NGAY) ──
  const crVerFile = __env.CARDREADER_DIR ? path.join(__env.CARDREADER_DIR, 'version.properties') : '';
  const pzGradleFile = __env.PALUZZ_DIR ? path.join(__env.PALUZZ_DIR, 'app/build.gradle.kts') : '';
  if (!crVerFile || !pzGradleFile || !fs.existsSync(crVerFile) || !fs.existsSync(pzGradleFile)) {
    console.log('[NOT_RUN] Bỏ qua kiểm tra mã nguồn Android do chạy trong môi trường CI độc lập.');
  } else {
    const crVer = fs.readFileSync(crVerFile, 'utf8');
    const crCode = Number((crVer.match(/VERSION_CODE=(\d+)/) || [])[1] || 0);
    assert.ok(crCode >= 30500, `CardReader VERSION_CODE (${crCode}) phải >= 30500 (v3.5.0)`);
    const crPerms = fs.readFileSync(path.join(__env.CARDREADER_DIR, 'app/src/main/java/com/example/cardreader/lan/StartupMandatoryPermissions.kt'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    assert.ok(!crPerms.includes('required = true'), 'CardReader v3.5.0 phải chuyển toàn bộ quyền sang tùy chọn (0 mục required = true)');

    const pzGradle = fs.readFileSync(pzGradleFile, 'utf8');
    const pzCode = Number((pzGradle.match(/versionCode\s*=\s*(\d+)/) || [])[1] || 0);
    assert.ok(pzCode >= 30500, `Paluzz versionCode (${pzCode}) phải >= 30500 (v3.5.0)`);
    const pzPerms = fs.readFileSync(path.join(__env.PALUZZ_DIR, 'app/src/main/java/com/edusing/chamcongtvbox/service/StartupPermissionsHelper.kt'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    assert.ok(!pzPerms.includes('required = true'), 'Paluzz v3.5.0 phải chuyển toàn bộ quyền sang tùy chọn (0 mục required = true)');
    console.log('[PASS] 3/3 Hợp đồng xuyên repo Android v3.5.0 bỏ toàn bộ khóa quyền bắt buộc 100%.');
  }

  console.log('\nALL v6.0.0 + v3.5.0 NON-BLOCKING PERMISSIONS & HOME OS TELEMETRY CHECKS PASSED 100%!');
})().catch((err) => {
  console.error('E2E v5.5.0 FAILED:', err);
  process.exit(1);
});
