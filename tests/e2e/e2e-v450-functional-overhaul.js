'use strict';
const __env = require('./_env');
/**
 * v4.5.0 — Kiểm chứng Nâng cấp Toàn diện Giao diện Chống tràn & Chức năng Điều hành:
 *  1. Chống tràn khung ngang 100%: .detail-grid dùng minmax(0, 1.05fr) minmax(0, 0.95fr),
 *     @media (max-width: 1120px) dùng minmax(0, 1fr), .reset-live-banner tự xuống dòng & có nút khắc phục 1 chạm.
 *  2. Khởi động lại thông minh: Cảnh báo trước khi tắt nguồn cứng trên TV Box chưa bật Trợ năng / chưa Root,
 *     cho phép Mở lại nhanh phần mềm (3s) hoặc Bật Trợ năng / Mở khóa quyền nguồn ngay trong hộp thoại.
 *  3. WebSocket /ws/device hardwareRebound trả về rotate_device_id (HARDWARE_ID_REBOUND) thay vì auth_error lặp vô hạn.
 *  4. Chế độ Bảo trì đơn lẻ (/api/admin/devices/:id/maintenance) & hàng loạt (/api/admin/batch maintenance_on / maintenance_off).
 *  5. Động cơ Tự khắc phục từ xa (/api/admin/diagnostics/auto-heal) & Báo cáo Kiểm kê 22 cột (/api/admin/reports/fleet-summary?format=csv).
 *  6. Đồng bộ 6 phân hệ Frontend v4.5.0 (#uxOvSmartHealthStrip, Xem màn TV Lightbox, #uxAlertsAutoHealBar, #uxAlertsSubCount = cmisDiagCount,
 *     #uxMonKpiStrip + bàn giao Điều khiển hàng loạt, Tự tạo Vùng theo Tỉnh & + Tạo Trường/Phân hiệu) + Phân quyền RBAC Viewer.
 */
const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const net = require('net');
const os = require('os');
const path = require('path');
const vm = require('vm');
const { spawn } = require('child_process');

const SERVER_JS = path.join(__env.SERVER_DIR, 'cardreader-central-server.js');

let baseSrc = fs.readFileSync(path.join(__dirname, 'e2e-v400-frontend-dom-runtime.js'), 'utf8');
baseSrc = baseSrc.slice(0, baseSrc.indexOf('(async () => {'));
baseSrc = baseSrc.replace(
  "if (k === 'hidden') child.hidden = true;",
  "if (k === 'hidden') child.hidden = true; else if (k === 'checked') { child.checked = true; child.setAttribute(k, v); }"
);
const mod = { exports: {} };
new Function('require', 'module', 'exports', '__dirname', baseSrc + '\nmodule.exports = { createSandbox, MiniElement, buildBundles };')(require, mod, mod.exports, __dirname);
const { createSandbox, MiniElement, buildBundles } = mod.exports;

const settle = async () => { for (let i = 0; i < 6; i++) await new Promise((r) => setImmediate(r)); };

function req(port, method, urlPath, body, token) {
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

function sendWsTextFrame(sock, str) {
  const payload = Buffer.from(str, 'utf8');
  const mask = crypto.randomBytes(4);
  let header;
  if (payload.length < 126) {
    header = Buffer.alloc(6);
    header[0] = 0x81;
    header[1] = 0x80 | payload.length;
    mask.copy(header, 2);
  } else {
    header = Buffer.alloc(8);
    header[0] = 0x81;
    header[1] = 0x80 | 126;
    header.writeUInt16BE(payload.length, 2);
    mask.copy(header, 4);
  }
  const masked = Buffer.alloc(payload.length);
  for (let i = 0; i < payload.length; i++) masked[i] = payload[i] ^ mask[i % 4];
  sock.write(Buffer.concat([header, masked]));
}

function wsSendAndReadFirstJson(port, wsPath, helloObj) {
  return new Promise((resolve, reject) => {
    const sock = net.connect(port, '127.0.0.1');
    const key = crypto.randomBytes(16).toString('base64');
    let upgraded = false;
    let buf = Buffer.alloc(0);
    const timer = setTimeout(() => {
      sock.destroy();
      reject(new Error('WS timeout'));
    }, 5000);

    sock.on('connect', () => {
      sock.write(
        `GET ${wsPath} HTTP/1.1\r\n` +
        `Host: 127.0.0.1:${port}\r\n` +
        `Upgrade: websocket\r\n` +
        `Connection: Upgrade\r\n` +
        `Sec-WebSocket-Key: ${key}\r\n` +
        `Sec-WebSocket-Version: 13\r\n\r\n`
      );
    });
    sock.on('data', (chunk) => {
      buf = Buffer.concat([buf, chunk]);
      if (!upgraded) {
        const idx = buf.indexOf('\r\n\r\n');
        if (idx === -1) return;
        const head = buf.slice(0, idx).toString('utf8');
        if (!head.includes('101')) {
          clearTimeout(timer);
          sock.destroy();
          reject(new Error('WS upgrade failed: ' + head));
          return;
        }
        upgraded = true;
        buf = buf.slice(idx + 4);
        sendWsTextFrame(sock, JSON.stringify(helloObj));
      }
      if (upgraded && buf.length >= 2) {
        const opcode = buf[0] & 0x0f;
        let len = buf[1] & 0x7f;
        let offset = 2;
        if (len === 126) {
          if (buf.length < 4) return;
          len = buf.readUInt16BE(2);
          offset = 4;
        }
        if (buf.length < offset + len) return;
        if (opcode === 0x1) {
          const msgTxt = buf.slice(offset, offset + len).toString('utf8');
          clearTimeout(timer);
          sock.destroy();
          resolve(JSON.parse(msgTxt));
        }
      }
    });
    sock.on('error', (e) => {
      clearTimeout(timer);
      reject(e);
    });
  });
}

async function startServer(tmpDir, testAdminPw) {
  const port = 19100 + Math.floor(Math.random() * 700);
  let out = '';
  const proc = spawn(process.execPath, [SERVER_JS], {
    cwd: __env.SERVER_DIR,
    env: {
      ...process.env,
      PORT: String(port),
      DATA_DIR: tmpDir,
      ADMIN_PASSWORD: testAdminPw,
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
  let ok = false;
  for (let i = 0; i < 120 && !ok; i++) {
    try { ok = (await req(port, 'GET', '/api/health')).status === 200; } catch (_) {}
    if (!ok) await new Promise((r) => setTimeout(r, 100));
  }
  assert.ok(ok, 'Server v4.5.0 không khởi động được:\n' + out.slice(-1200));
  const stop = () => new Promise((resolve) => {
    proc.once('exit', resolve);
    proc.kill('SIGTERM');
    setTimeout(() => { try { proc.kill('SIGKILL'); } catch (_) {} resolve(); }, 1500);
  });
  return { port, stop };
}

(async () => {
  // ── PHẦN 1: KIỂM ĐỊNH CSS CHỐNG TRÀN NGANG & MÃ NGUỒN KHỞI ĐỘNG LẠI THÔNG MINH ──
  const coreCss = fs.readFileSync(path.join(__env.SERVER_DIR, 'frontend', 'styles', 'portal-core.css'), 'utf8');
  const coreJs = fs.readFileSync(path.join(__env.SERVER_DIR, 'frontend', 'core', 'portal-core.js'), 'utf8');
  const { css, js } = buildBundles();

  const emojiRe = /[\p{Extended_Pictographic}\u2600-\u27BF]/gu;
  assert.strictEqual((css.match(emojiRe) || []).length, 0, 'cmis-ux.css không được chứa emoji/pictograph');
  assert.strictEqual((js.match(emojiRe) || []).length, 0, 'cmis-ux.js không được chứa emoji/pictograph');
  assert.ok(!/<svg[\s>]/i.test(js), 'cmis-ux.js không được chèn <svg>');

  assert.ok(coreCss.includes('minmax(0, 1.05fr) minmax(0, 0.95fr)'), 'portal-core.css .detail-grid phải dùng minmax(0, ...) chống tràn ngang');
  assert.ok(coreCss.includes('grid-template-columns: minmax(0, 1fr);'), 'portal-core.css @media <=1120px phải dùng minmax(0, 1fr)');
  assert.ok(css.includes('overflow-wrap: anywhere') && css.includes('#detLiveResetTrackerMount'), 'cmis-ux.css phải ép chống tràn cho .reset-live-banner');
  assert.ok(coreJs.includes('data-reset-fix-a11y') && coreJs.includes('btnModalEnableA11yFirst'), 'portal-core.js phải có nút khắc phục 1 chạm khi Box chưa mở quyền nguồn');

  // ── PHẦN 2: KIỂM ĐỊNH BACKEND API & WEBSOCKET HARDWARE REBOUND THỰC TẾ ──
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cmis-v450-'));
  const TEST_ADM_PW = 'TestAdm_V450#2026';
  const srv = await startServer(tmpDir, TEST_ADM_PW);
  try {
    const loginAdm = await req(srv.port, 'POST', '/api/auth/login', { username: 'admin', password: TEST_ADM_PW });
    assert.strictEqual(loginAdm.status, 200, 'Đăng nhập admin thất bại');
    const admTok = loginAdm.json.token;

    // Tạo tài khoản Viewer để kiểm tra RBAC
    const mkViewer = await req(srv.port, 'POST', '/api/users', {
      username: 'viewer_v450',
      name: 'Viewer Kiểm Thử',
      password: 'Viewer@12345',
      role: 'viewer'
    }, admTok);
    assert.strictEqual(mkViewer.status, 200, 'Tạo tài khoản viewer thất bại');
    const loginVw = await req(srv.port, 'POST', '/api/auth/login', { username: 'viewer_v450', password: 'Viewer@12345' });
    const vwTok = loginVw.json.token;

    // 2A. Kết nối TV Box lần 1 với hwFingerprint cố định -> cài lại App sinh deviceId mới -> kết nối WS phải nhận rotate_device_id!
    const firstHello = await wsSendAndReadFirstJson(srv.port, '/ws/device', {
      type: 'hello',
      deviceId: 'paluzz_orig_001',
      deviceToken: 'tok_orig_secret_123456',
      deviceCategory: 'PALUZZ_BOX',
      hwBoxId: 'TVB-8BACE7',
      hwFingerprint: 'HW-V450-FINGERPRINT-ABC123',
      hwSource: 'DRM',
      mac: 'AA:BB:CC:11:22:33',
      hardware: { manufacturer: 'HL2.0', model: 'Z3', androidVersion: '15', rooted: false },
      status: {
        deviceName: 'TV Box Cổng Chính',
        lanIp: '192.168.3.55',
        lanPort: 8080,
        versionName: '3.1.4',
        accessibilityEnabled: false,
        rebootCapability: 'ACCESSIBILITY_POWER_REBOOT',
        attendanceRunning: false,
        username: 'truong_th_test',
        pendingCheckInCount: 4
      }
    });
    assert.strictEqual(firstHello.type, 'sync_reply', 'Lần kết nối đầu tiên phải nhận sync_reply');

    await new Promise((r) => setTimeout(r, 3650));
    const reboundReply = await wsSendAndReadFirstJson(srv.port, '/ws/device', {
      type: 'hello',
      deviceId: 'paluzz_reinstalled_999',
      deviceToken: 'tok_new_reinstall_999',
      deviceCategory: 'PALUZZ_BOX',
      hwBoxId: 'TVB-8BACE7',
      hwFingerprint: 'HW-V450-FINGERPRINT-ABC123',
      hwSource: 'DRM',
      mac: 'AA:BB:CC:11:22:33',
      status: { deviceName: 'TV Box Cổng Chính', versionName: '3.1.4' }
    });
    assert.strictEqual(reboundReply.type, 'rotate_device_id', 'Khi cài lại App cùng mã cứng, WS phải gửi rotate_device_id thay vì auth_error');
    assert.strictEqual(reboundReply.newDeviceId, 'paluzz_orig_001', 'Phải khôi phục đúng về deviceId gốc');
    assert.strictEqual(reboundReply.reason, 'HARDWARE_ID_REBOUND');

    // TV Box tự xoay về paluzz_orig_001 và gửi sync trở lại -> trực tuyến!
    const postReboundSync = await req(srv.port, 'POST', '/api/device/sync', {
      deviceId: 'paluzz_orig_001',
      deviceToken: 'tok_new_reinstall_999',
      deviceCategory: 'PALUZZ_BOX',
      hwBoxId: 'TVB-8BACE7',
      hwFingerprint: 'HW-V450-FINGERPRINT-ABC123',
      hwSource: 'DRM',
      mac: 'AA:BB:CC:11:22:33',
      status: {
        deviceName: 'TV Box Cổng Chính',
        lanIp: '192.168.3.55',
        lanPort: 8080,
        versionName: '3.1.4',
        accessibilityEnabled: false,
        rebootCapability: 'ACCESSIBILITY_POWER_REBOOT',
        attendanceRunning: false,
        username: 'truong_th_test',
        pendingCheckInCount: 4
      }
    });
    assert.strictEqual(postReboundSync.status, 200, 'TV Box sau khi xoay về ID gốc phải đồng bộ 200 OK');

    // Kiểm tra rebootCapability đã tự hạ xuống UNPRIVILEGED khi accessibilityEnabled=false
    const ov1 = await req(srv.port, 'GET', '/api/admin/overview', undefined, admTok);
    const dev1 = (ov1.json.devices || []).find((d) => d.deviceId === 'paluzz_orig_001');
    assert.ok(dev1, 'Phải tìm thấy thiết bị paluzz_orig_001');
    assert.strictEqual(dev1.rebootCapability, 'UNPRIVILEGED', 'Không được giữ ACCESSIBILITY_POWER_REBOOT cũ khi Trợ năng đang tắt');

    // 2B. Auto-Heal: thiết bị đang online, thiếu Trợ năng + dừng trực + tồn 4 lượt chờ đồng bộ
    const vwHeal = await req(srv.port, 'POST', '/api/admin/diagnostics/auto-heal', { scope: 'all' }, vwTok);
    assert.strictEqual(vwHeal.status, 403, 'Viewer không được phép gọi auto-heal');

    const admHeal = await req(srv.port, 'POST', '/api/admin/diagnostics/auto-heal', { scope: 'all' }, admTok);
    assert.strictEqual(admHeal.status, 200);
    assert.ok(admHeal.json.ok && admHeal.json.plannedCount >= 1, 'Auto-Heal phải lập kế hoạch Bật trực & Đẩy bù dữ liệu (0 ép Trợ năng)');

    // 2C. Chế độ Bảo trì đơn lẻ & hàng loạt
    const vwMaint = await req(srv.port, 'POST', '/api/admin/devices/paluzz_orig_001/maintenance', { maintenance: true }, vwTok);
    assert.strictEqual(vwMaint.status, 403, 'Viewer không được bật/tắt Bảo trì');

    const onMaint = await req(srv.port, 'POST', '/api/admin/devices/paluzz_orig_001/maintenance', {
      maintenance: true,
      customTag: 'Cổng số 1',
      notes: 'Đang kiểm tra nguồn 12V'
    }, admTok);
    assert.strictEqual(onMaint.status, 200);
    assert.strictEqual(onMaint.json.maintenance, true);
    assert.strictEqual(onMaint.json.device.notes, 'Đang kiểm tra nguồn 12V');

    const batchOffMaint = await req(srv.port, 'POST', '/api/admin/batch', {
      targets: ['paluzz_orig_001'],
      operation: 'unified_action',
      unifiedAction: 'maintenance_off'
    }, admTok);
    assert.strictEqual(batchOffMaint.status, 200);
    assert.strictEqual(batchOffMaint.json.pushedLive, 1);

    // 2D. Báo cáo kiểm kê toàn hệ thống (JSON & CSV 22 cột, cả Viewer và Admin đều tải được)
    const rptJson = await req(srv.port, 'GET', '/api/admin/reports/fleet-summary', undefined, vwTok);
    assert.strictEqual(rptJson.status, 200, 'Viewer phải xem được báo cáo kiểm kê trong phạm vi');
    assert.strictEqual(rptJson.json.summary.totalDevices, 1);

    const rptCsv = await req(srv.port, 'GET', '/api/admin/reports/fleet-summary?format=csv', undefined, admTok);
    assert.strictEqual(rptCsv.status, 200);
    assert.ok(String(rptCsv.headers['content-type'] || '').includes('text/csv'));
    assert.ok(rptCsv.text.includes('Chế độ Bảo trì') && rptCsv.text.includes('TV Box Cổng Chính') && rptCsv.text.includes('Đang kiểm tra nguồn 12V'));
  } finally {
    await srv.stop();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  // ── PHẦN 3: KIỂM ĐỊNH GIAO DIỆN FRONTEND 6 TRỤ CỘT v4.5.0 ──
  const adm = createSandbox('?ui=v4', 'admin');
  const ov = adm.core.state.overview;
  ov.serverVersion = __env.EXPECTED_VERSION;
  ov.cmisDiagCount = 5;
  ov.cmisAlerts = [];
  ov.cmisDiagnostics = {
    counts: { critical: 0, warning: 2, info: 3 },
    items: [
      { id: 'd1', level: 'info', acked: false, title: 'Log thông tin 1' },
      { id: 'd2', level: 'warning', acked: false, title: 'Cảnh báo 2' }
    ]
  };
  if (ov.devices && ov.devices[0]) {
    ov.devices[0].online = true;
    ov.devices[0].wsConnected = true;
    ov.devices[0].accessibilityKnown = true;
    ov.devices[0].accessibilityEnabled = false;
    ov.devices[0].hasScreenshot = true;
  }

  new vm.Script(js, { filename: 'cmis-ux.js' }).runInContext(adm.sandbox);
  const UX = adm.sandbox.window.__CMIS_UX__;
  assert.strictEqual(UX.version, __env.EXPECTED_VERSION);

  UX.navigate('overview');
  adm.core.renderAll();
  await settle();

  const ovDeck = adm.doc.getElementById('uxOverviewCommandDeck');
  assert.ok(ovDeck && ovDeck.innerHTML.includes('uxNocHierarchyCard'), 'Tổng quan NOC phải hiển thị bảng phân cấp Tỉnh › Xã › Trường › Phân hiệu');
  assert.ok(ovDeck.innerHTML.includes('uxOverviewFleetDeck'), 'Tổng quan NOC phải hiển thị bảng Danh sách Máy cũ đang vận hành');

  // Mở Xem màn TV Lightbox
  UX.openLiveTvLightbox(ov.devices[0].deviceId);
  assert.ok(adm.calls.modalHtml && adm.calls.modalHtml.includes('uxTvLightboxFrame'), 'Lightbox Xem màn TV phải mở ngay ảnh chụp màn hình');

  // Kiểm tra huy hiệu Cảnh báo đồng bộ với cmisDiagCount = 5 (kể cả khi cmisAlerts rỗng) & thanh Auto-Heal
  UX.navigate('alerts');
  adm.core.renderAll();
  await settle();
  const alBadge = adm.doc.getElementById('uxAlertsSubCount');
  assert.ok(alBadge && !alBadge.hidden && alBadge.textContent === '5', 'Huy hiệu Cảnh báo phải đồng bộ chính xác với cmisDiagCount (5)');
  const alHealBar = adm.doc.getElementById('uxAlertsAutoHealBar');
  assert.ok(alHealBar && alHealBar.innerHTML.includes('btnUxAlAutoHeal') && alHealBar.innerHTML.includes('btnUxAlAckInfo'), 'Cảnh báo phải có thanh Tự khắc phục & Xác nhận nhanh log thông tin');

  // Kiểm tra Giám sát: KPI trực tiếp + nút bàn giao Điều khiển hàng loạt
  UX.navigate('topo');
  adm.core.renderAll();
  await settle();
  const monKpi = adm.doc.getElementById('uxMonKpiStrip');
  const monBulkBtn = adm.doc.getElementById('btnUxMonBulkFiltered');
  assert.ok(monKpi && monKpi.innerHTML.includes('Bật:'), 'Giám sát phải hiển thị KPI trực tiếp theo bộ lọc');
  assert.ok(monBulkBtn && !monBulkBtn.hidden, 'Giám sát phải có nút chuyển nhóm đang lọc sang Điều khiển hàng loạt');

  // Kiểm tra Khu vực & Đơn vị: nút + Tạo Trường & Phân hiệu
  UX.navigate('zones');
  adm.core.renderAll();
  await settle();
  const newSchoolBtn = adm.doc.getElementById('btnUxUnitsNewSchool');
  assert.ok(newSchoolBtn && !newSchoolBtn.hidden, 'Khu vực & Đơn vị phải có nút + Tạo Trường & Phân hiệu');

  console.log('[PASS] e2e-v450-functional-overhaul: Hoàn tất kiểm chứng toàn diện Backend + Frontend v4.5.0');
})().catch((err) => {
  console.error('[FAIL] e2e-v450-functional-overhaul:', err);
  process.exit(1);
});
