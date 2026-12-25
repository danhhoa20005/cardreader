'use strict';
const __env = require('./_env');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { spawn } = require('node:child_process');
const vm = require('node:vm');

/**
 * v5.7.0 — Kiểm chứng Hệ thống Khử nhiễu Cảnh báo theo Nguyên nhân gốc, Gom nhóm Sự cố & Tạm ẩn (Snooze) 1 chạm:
 *  1. Backend Root-Cause Correlation:
 *     - TV Box mất tín hiệu (Offline) chỉ sinh ĐÚNG 1 cảnh báo gốc `ERR_BOX_OFFLINE`, triệt tiêu 100% cảnh báo phụ dây chuyền.
 *     - TV Box mới cắm mạng chưa bật Trợ năng & Hệ điều hành TV chỉ sinh ĐÚNG 1 cảnh báo bước đầu `ERR_MISSING_ACCESSIBILITY`
 *       (không nổ dây chuyền 5 cảnh báo chưa đặt Home OS / chưa đăng nhập / dừng trực / tồn vài thẻ nhỏ lẻ).
 *     - Nhiều dòng log lỗi trên cùng 1 TV Box được gộp thành TỐI ĐA 1 cảnh báo `logerr:<key>` (`occurrences: N`).
 *     - Huy hiệu đỏ `cmisDiagCount` (`actionableUnacked`) chỉ đếm sự cố cần xử lý (`critical` + `warning`), không đếm nhiễu `info`.
 *     - API `/api/diagnostics/ack-bulk` hỗ trợ `snoozeMinutes` (Tạm ẩn có thời hạn `untilMs`) và `unack: true` (Mở lại).
 *  2. Frontend Smart Incident Triage (`#uxSmartAlertsTriageMount`):
 *     - Mặc định lọc `ACTIONABLE` (ẩn ghi chú `info` khỏi màn chính) & chế độ `CODE` (`Gom theo lỗi`) gom hàng chục máy trùng lỗi thành 1 thẻ nhóm.
 *     - Hỗ trợ chuyển sang `SITE` (`Theo Trường`) và `FLAT` (`Danh sách gọn`), sửa cả nhóm 1 chạm (`/api/admin/batch`), xác nhận / tạm ẩn cả nhóm 1 chạm.
 */

let baseSrc = fs.readFileSync(path.join(__dirname, 'e2e-v400-frontend-dom-runtime.js'), 'utf8');
baseSrc = baseSrc.slice(0, baseSrc.indexOf('(async () => {'));
baseSrc = baseSrc.replace('replaceChild(newCh, oldCh)', 'replaceChild_existing(newCh, oldCh)');
const mod = { exports: {} };
new Function('require', 'module', 'exports', '__dirname', baseSrc + '\nmodule.exports = { createSandbox, MiniElement, buildBundles };')(require, mod, mod.exports, __dirname);
const { createSandbox, buildBundles } = mod.exports;

function httpReq(port, method, urlPath, bodyObj, token) {
  return new Promise((resolve, reject) => {
    const bodyStr = bodyObj !== undefined ? JSON.stringify(bodyObj) : '';
    const headers = {};
    if (bodyObj !== undefined) {
      headers['Content-Type'] = 'application/json';
      headers['Content-Length'] = Buffer.byteLength(bodyStr);
    }
    if (token) headers.Authorization = 'Bearer ' + token;
    const req = http.request({ hostname: '127.0.0.1', port, path: urlPath, method, headers }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        let json = null;
        try { json = JSON.parse(text); } catch (_) {}
        resolve({ status: res.statusCode, text, json });
      });
    });
    req.on('error', reject);
    if (bodyStr) req.write(bodyStr);
    req.end();
  });
}

async function startTempServer() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cmis-v570-'));
  const port = 19570 + Math.floor(Math.random() * 300);
  const adminPass = 'Admin570Strong#9';
  const child = spawn(process.execPath, [path.join(__env.SERVER_DIR, 'cardreader-central-server.js')], {
    cwd: tmpDir,
    env: {
      ...process.env,
      PORT: String(port),
      DATA_DIR: tmpDir,
      ADMIN_PASSWORD: adminPass,
      MONGODB_ENABLED: '0',
      CR_NO_SUPERVISOR: '1',
      CR_SKIP_AUTOSTART_TUNNEL: '1',
      CR_DISABLE_MDNS: '1',
      CR_DISABLE_UDP_BEACON: '1'
    },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  for (let i = 0; i < 90; i++) {
    try {
      const h = await httpReq(port, 'GET', '/api/health');
      if (h.status === 200 && h.json && h.json.ok) break;
    } catch (_) {}
    await new Promise((r) => setTimeout(r, 120));
  }
  const login = await httpReq(port, 'POST', '/api/auth/login', { username: 'admin', password: adminPass });
  assert.strictEqual(login.status, 200, 'Đăng nhập Admin thất bại');
  return {
    port,
    tmpDir,
    token: login.json.token,
    stop: () => new Promise((resolve) => {
      child.once('exit', () => resolve());
      child.kill('SIGTERM');
      setTimeout(() => { try { child.kill('SIGKILL'); } catch (_) {} resolve(); }, 1500);
    })
  };
}

(async () => {
  // ── 1. KIỂM CHỨNG BACKEND: KHỬ NHIỄU NGUYÊN NHÂN GỐC, GỘP LOG, LỌC INFO & SNOOZE ──
  const srv = await startTempServer();
  try {
    // Thiết bị 1: Box mới cắm mạng (Online) nhưng thiếu cả Trợ năng + Home OS + chưa đăng nhập + dừng trực + 4 thẻ chờ (< 30)
    const syncNew = await httpReq(srv.port, 'POST', '/api/device/sync', {
      deviceId: 'v570-new-box',
      deviceCategory: 'PALUZZ_BOX',
      mac: 'AA:BB:57:00:00:01',
      hardware: {
        accessibilityKnown: true,
        accessibilityEnabled: false,
        systemHomeOsKnown: true,
        isDefaultHomeLauncher: false,
        allMandatoryPermissionsGranted: false,
        grantedMandatoryPermissions: 0,
        totalMandatoryPermissions: 5
      },
      status: {
        deviceName: 'Box Mới Lắp Cổng 1',
        lanIp: '192.168.57.11',
        accessibilityEnabled: false,
        isDefaultHomeLauncher: false,
        allMandatoryPermissionsGranted: false,
        attendanceRunning: false,
        loginState: 'LOGGED_OUT',
        pendingCheckInCount: 4,
        logs: [
          { level: 'ERROR', time: '08:00:01', message: 'Lỗi kết nối thử lần 1' },
          { level: 'ERROR', time: '08:00:05', message: 'Lỗi kết nối thử lần 2' }
        ]
      }
    });
    assert.strictEqual(syncNew.status, 200);

    // Thiết bị 2: Box đã cài đủ quyền (Online) nhưng có 4 dòng log ERROR khác nhau + 5 thẻ lưu tạm (< 30 ngưỡng)
    const syncReady = await httpReq(srv.port, 'POST', '/api/device/sync', {
      deviceId: 'v570-ready-box',
      deviceCategory: 'TV_BOX',
      mac: 'AA:BB:57:00:00:02',
      hardware: {
        accessibilityKnown: true,
        accessibilityEnabled: true,
        systemHomeOsKnown: true,
        isDefaultHomeLauncher: true,
        allMandatoryPermissionsGranted: true,
        grantedMandatoryPermissions: 5,
        totalMandatoryPermissions: 5
      },
      status: {
        deviceName: 'Box Đón Trả Cổng 2',
        lanIp: '192.168.57.12',
        accessibilityEnabled: true,
        isDefaultHomeLauncher: true,
        allMandatoryPermissionsGranted: true,
        usbScannersCount: 1,
        offlinePendingCards: 5,
        logs: [
          { level: 'ERROR', time: '08:10:01', timestampMs: Date.now() - 60000, message: 'Exception timeout lần 1' },
          { level: 'ERROR', time: '08:10:02', timestampMs: Date.now() - 50000, message: 'Exception timeout lần 2' },
          { level: 'ERROR', time: '08:10:03', timestampMs: Date.now() - 40000, message: 'Exception timeout lần 3' },
          { level: 'WARN', time: '08:10:04', timestampMs: Date.now() - 30000, message: 'Cảnh báo nhẹ tự thử lại' }
        ]
      }
    });
    assert.strictEqual(syncReady.status, 200);

    // Thiết bị 3: Box đã cài đủ quyền hệ thống nhưng chưa điền tài khoản trường -> chỉ sinh 1 mục mức info (ERR_BOX_NO_ACCOUNT)
    const syncInfo = await httpReq(srv.port, 'POST', '/api/device/sync', {
      deviceId: 'v570-info-box',
      deviceCategory: 'TV_BOX',
      mac: 'AA:BB:57:00:00:03',
      hardware: {
        accessibilityKnown: true,
        accessibilityEnabled: true,
        systemHomeOsKnown: true,
        isDefaultHomeLauncher: true,
        allMandatoryPermissionsGranted: true,
        grantedMandatoryPermissions: 5,
        totalMandatoryPermissions: 5
      },
      status: {
        deviceName: 'Box Chờ Tài Khoản Cổng 3',
        lanIp: '192.168.57.13',
        accessibilityEnabled: true,
        isDefaultHomeLauncher: true,
        allMandatoryPermissionsGranted: true,
        usbScannersCount: 1,
        loginState: 'LOGGED_OUT'
      }
    });
    assert.strictEqual(syncInfo.status, 200);

    const diagRes = await httpReq(srv.port, 'GET', '/api/diagnostics/errors', undefined, srv.token);
    assert.strictEqual(diagRes.status, 200);
    const items = diagRes.json.items || [];

    const newBoxAlerts = items.filter((it) => it.deviceId === 'v570-new-box');
    assert.strictEqual(newBoxAlerts.length, 1,
      `Box mới chưa cài Trợ năng chỉ được sinh ĐÚNG 1 cảnh báo gốc, thực tế sinh ${newBoxAlerts.length}: ${newBoxAlerts.map((x) => x.code).join(',')}`);
    assert.strictEqual(newBoxAlerts[0].code, 'ERR_MISSING_ACCESSIBILITY');

    const readyBoxAlerts = items.filter((it) => it.deviceId === 'v570-ready-box');
    assert.strictEqual(readyBoxAlerts.length, 1,
      `Box có 3 log ERROR + 1 log WARN + 5 thẻ lưu tạm (<30) chỉ được gộp thành ĐÚNG 1 cảnh báo log, thực tế: ${readyBoxAlerts.map((x) => x.code).join(',')}`);
    assert.strictEqual(readyBoxAlerts[0].code, 'ERR_DEVICE_LOG');
    assert.strictEqual(readyBoxAlerts[0].id, 'logerr:' + readyBoxAlerts[0].deviceKey);
    assert.strictEqual(readyBoxAlerts[0].occurrences, 3, 'Phải gộp đúng 3 dòng ERROR và bỏ qua dòng WARN nhẹ');

    // Huy hiệu đỏ cmisDiagCount chỉ đếm critical + warning (không đếm ERR_BOX_NO_ACCOUNT level=info)
    const ovRes = await httpReq(srv.port, 'GET', '/api/admin/overview', undefined, srv.token);
    assert.strictEqual(ovRes.status, 200);
    const infoItems = items.filter((it) => it.level === 'info');
    assert.ok(infoItems.length >= 1, 'Phải có ít nhất 1 mục mức info (ERR_BOX_NO_ACCOUNT)');
    assert.strictEqual(ovRes.json.cmisDiagCount, items.filter((it) => it.level === 'critical' || it.level === 'warning').length,
      'Huy hiệu đỏ cmisDiagCount chỉ được đếm critical + warning, tuyệt đối không đếm mục info gây nhiễu');

    // Kiểm tra Tạm ẩn (Snooze 120 phút) & Mở lại (unack)
    const snoozeRes = await httpReq(srv.port, 'POST', '/api/diagnostics/ack-bulk', {
      ids: [newBoxAlerts[0].id, readyBoxAlerts[0].id],
      snoozeMinutes: 120
    }, srv.token);
    assert.strictEqual(snoozeRes.status, 200);
    assert.strictEqual(snoozeRes.json.snoozeMinutes, 120);

    const ovAfterSnooze = await httpReq(srv.port, 'GET', '/api/admin/overview', undefined, srv.token);
    assert.strictEqual(ovAfterSnooze.json.cmisDiagCount, 0, 'Sau khi tạm ẩn 2 sự cố actionable, huy hiệu đỏ phải về 0');

    const diagWithAck = await httpReq(srv.port, 'GET', '/api/diagnostics/errors?showAck=1', undefined, srv.token);
    const snoozedA11y = (diagWithAck.json.items || []).find((it) => it.id === newBoxAlerts[0].id);
    assert.ok(snoozedA11y && snoozedA11y.ack && snoozedA11y.ack.untilMs > Date.now(), 'Mục tạm ẩn phải lưu rõ mốc thời gian untilMs');

    const unackRes = await httpReq(srv.port, 'POST', '/api/diagnostics/ack-bulk', {
      ids: [newBoxAlerts[0].id],
      unack: true
    }, srv.token);
    assert.strictEqual(unackRes.status, 200);
    const ovAfterUnack = await httpReq(srv.port, 'GET', '/api/admin/overview', undefined, srv.token);
    assert.strictEqual(ovAfterUnack.json.cmisDiagCount, 1, 'Mở lại 1 cảnh báo critical phải cập nhật lại huy hiệu đỏ = 1');
    console.log('[PASS] 1/2 Backend v5.7.0: Khử nhiễu nguyên nhân gốc, gộp log 1 thẻ/máy, lọc nhiễu info & Tạm ẩn (Snooze) chuẩn xác.');
  } finally {
    await srv.stop();
    fs.rmSync(srv.tmpDir, { recursive: true, force: true });
  }

  // ── 2. KIỂM CHỨNG FRONTEND: GOM NHÓM SỰ CỐ 1 CHẠM (THEO MÃ LỖI / THEO TRƯỜNG / DANH SÁCH GỌN) ──
  const { js } = buildBundles();
  const adm = createSandbox('?ui=v4', 'admin');

  const mockDiagItems = [];
  for (let i = 1; i <= 6; i++) {
    mockDiagItems.push({
      id: 'stopped:pz-' + i,
      code: 'ERR_PALUZZ_STOPPED',
      source: 'SCANNER_HW',
      level: 'warning',
      title: 'Box Chấm công ' + i + ' đang tạm dừng trực',
      detail: 'Tạm dừng quét LAN',
      deviceId: 'pz-' + i,
      deviceKey: 'pz-' + i,
      deviceName: 'Box Chấm công ' + i,
      deviceCategory: 'PALUZZ_BOX',
      branchId: i <= 3 ? 'b1' : 'b2',
      where: i <= 3 ? 'THPT Cầu Giấy › Cơ sở 1' : 'THPT Cầu Giấy › Cơ sở 2',
      provinceId: 'p1',
      provinceName: 'Hà Nội',
      lanIp: '192.168.1.' + (20 + i),
      sinceMs: Date.now() - i * 60000,
      ack: null
    });
  }
  for (let j = 1; j <= 4; j++) {
    mockDiagItems.push({
      id: 'offline:cr-' + j,
      code: 'ERR_BOX_OFFLINE',
      source: 'BOX_OFFLINE',
      level: 'critical',
      title: 'Box Quẹt thẻ ' + j + ' mất tín hiệu',
      detail: 'Mất kết nối 15 phút',
      deviceId: 'cr-' + j,
      deviceKey: 'cr-' + j,
      deviceName: 'Box Quẹt thẻ ' + j,
      deviceCategory: 'TV_BOX',
      branchId: 'b1',
      where: 'THPT Cầu Giấy › Cơ sở 1',
      provinceId: 'p1',
      provinceName: 'Hà Nội',
      lanIp: '192.168.1.' + (50 + j),
      sinceMs: Date.now() - j * 120000,
      ack: null
    });
  }
  // Thêm 3 mục mức info để kiểm chứng mặc định ẩn khỏi màn Cần xử lý
  for (let k = 1; k <= 3; k++) {
    mockDiagItems.push({
      id: 'pending:info-' + k,
      code: 'ERR_UNASSIGNED_24H',
      source: 'SYNC_QUEUE',
      level: 'info',
      title: 'Box chờ gán ' + k,
      detail: 'Chờ gán > 24h',
      deviceId: 'inf-' + k,
      deviceKey: 'inf-' + k,
      deviceName: 'Box Mới ' + k,
      deviceCategory: 'TV_BOX',
      where: 'Chưa gán phân hiệu',
      sinceMs: Date.now() - 90000000,
      ack: null
    });
  }

  adm.core.state.overview.cmisDiagCount = 10;
  adm.core.state.overview.cmisDiagnostics = { items: mockDiagItems };
  const origApi = adm.core.api;
  adm.core.api = async (method, url, body) => {
    adm.calls.api.push({ method, url, body });
    if (url.startsWith('/api/diagnostics/errors')) {
      return { ok: true, items: mockDiagItems, checkedAtMs: Date.now() };
    }
    if (url === '/api/admin/batch' || url === '/api/diagnostics/ack-bulk') {
      return { ok: true, message: 'OK' };
    }
    return origApi(method, url, body);
  };

  new vm.Script(js, { filename: 'cmis-ux.js' }).runInContext(adm.sandbox);
  const UX = adm.sandbox.window.__CMIS_UX__;
  assert.strictEqual(UX.version, __env.EXPECTED_VERSION);

  UX.navigate('alerts');
  adm.core.renderAll();
  for (let i = 0; i < 4; i++) await new Promise((r) => setImmediate(r));

  const triageMount = adm.doc.getElementById('uxSmartAlertsTriageMount');
  assert.ok(triageMount, 'Phải hiển thị Bàn phân loại & gom nhóm cảnh báo thông minh (#uxSmartAlertsTriageMount)');

  // 10 cảnh báo actionable (4 critical + 6 warning) + 3 info được gom gọn thành ĐÚNG 2 thẻ nhóm lỗi trên màn chính!
  const codeGroups = triageMount.querySelectorAll('[data-ux-inc-gkey]');
  assert.strictEqual(codeGroups.length, 2,
    `13 cảnh báo rời phải được lọc nhiễu info và gom gọn còn ĐÚNG 2 nhóm lỗi cần xử lý, thực tế: ${codeGroups.length}`);

  // Bấm nút xử lý cả nhóm 1 chạm (Bật trực 24/7 cả nhóm 6 máy)
  adm.calls.api.length = 0;
  const fixBtns = triageMount.querySelectorAll('[data-ux-grp-fix]');
  assert.strictEqual(fixBtns.length, 1, 'Nhóm ERR_PALUZZ_STOPPED phải có nút Bật trực 24/7 cả nhóm 1 chạm');
  fixBtns[0].click();
  for (let i = 0; i < 4; i++) await new Promise((r) => setImmediate(r));
  const batchCall = adm.calls.api.find((c) => c.url === '/api/admin/batch');
  assert.ok(batchCall && batchCall.body.unifiedAction === 'start_or_open' && batchCall.body.targets.length === 6,
    'Bấm nút khắc phục nhóm phải gửi 1 lệnh batch duy nhất tới cả 6 TV Box bị dừng trực');

  // Chuyển sang chế độ gom Theo Trường / Điểm -> 10 cảnh báo ở Cơ sở 1 & Cơ sở 2 gom thành ĐÚNG 2 điểm trường
  const siteModeBtn = triageMount.querySelectorAll('[data-ux-al-mode]').find((b) => b.getAttribute('data-ux-al-mode') === 'SITE');
  assert.ok(siteModeBtn, 'Phải có tab chuyển sang chế độ gom Theo Trường');
  siteModeBtn.click();
  const siteGroups = triageMount.querySelectorAll('[data-ux-inc-gkey]');
  assert.strictEqual(siteGroups.length, 2, 'Chế độ Theo Trường phải gom 10 cảnh báo về đúng 2 phân hiệu (Cơ sở 1 & Cơ sở 2)');

  // Bấm Tạm ẩn 4 giờ cả nhóm Cơ sở 1 (7 cảnh báo) trong 1 chạm
  adm.calls.api.length = 0;
  const snooze4hBtn = triageMount.querySelectorAll('[data-ux-grp-snooze]').find((b) => b.getAttribute('data-ux-grp-snooze') === '0' && b.getAttribute('data-mins') === '240');
  assert.ok(snooze4hBtn, 'Mỗi nhóm sự cố phải có menu Tạm ẩn 4 giờ (240 phút)');
  await snooze4hBtn.onclick();
  const snoozeCall = adm.calls.api.find((c) => c.url === '/api/diagnostics/ack-bulk');
  assert.ok(snoozeCall && snoozeCall.body.snoozeMinutes === 240 && snoozeCall.body.ids.length === 7,
    'Tạm ẩn 4 giờ nhóm Cơ sở 1 phải gửi đúng 7 cảnh báo với snoozeMinutes = 240');

  console.log('[PASS] 2/2 Frontend v5.7.0: Bàn gom nhóm cảnh báo (2 nhóm thay cho 13 thẻ rời), sửa cả nhóm & tạm ẩn 4h 1 chạm hoạt động hoàn hảo.');
  console.log('\nALL v5.7.0 SMART ALERT DEDUPLICATION & GROUPED TRIAGE E2E CHECKS PASSED 100%!');
})().catch((err) => {
  console.error('E2E v5.7.0 FAILED:', err);
  process.exit(1);
});
