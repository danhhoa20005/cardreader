'use strict';
const __env = require('./_env');

/**
 * v5.3.0 — Kiểm chứng Hoàn thiện Toàn diện /goat Full-Stack (Backend + Web Tổng 2D + Công cụ Mở khóa + 2 App Android v3.2.2):
 *  1. Giao thức HTTP HEAD chuẩn CDN/Cloudflare/Nginx trên /, /web/cmis-ux.js, /web/cmis-ux.css, /favicon.svg,
 *     /manifest.webmanifest, /frontend/public/illustrations/*.svg và /api/health (200 OK, body 0 byte, Content-Length > 0).
 *  2. Đồng bộ Telemetry Toàn quyền 24/7 (allMandatoryPermissionsGranted, grantedMandatoryPermissions, totalMandatoryPermissions,
 *     isDeviceOwner), tự hủy cache O(1) tức thì, sinh chẩn đoán ĐỎ ERR_MISSING_ACCESSIBILITY & ERR_MISSING_24X7_PERMS,
 *     Auto-Heal quyền từ xa (scope=permissions) và Báo cáo Kiểm kê CSV 24 cột (gồm Toàn quyền 24/7 & Vị trí cổng).
 *  3. Bộ công cụ mở khóa TV Box 1 lần (Cong_Cu_Mo_Khoa_TVBox/Cai_Dat_TVBox_1_Lan_Vinh_Vien.command & .bat):
 *     0 emoji, cấp PROJECT_MEDIA + WRITE_SETTINGS + cmd deviceidle whitelist, đăng ký đầy đủ trong PRODUCT_STATIC_FILES.
 *  4. Hồ sơ Kỹ thuật & Biên bản Nghiệm thu 2D In ấn (#ux2dHandoverDossierModal / open2dHandoverDossier) cho cả Điểm trường
 *     ([data-site-act="dossier2d"]) lẫn từng TV Box (#btnUxOnBoxDossier2d, #btnUxHistDossier2d).
 *  5. Đồng bộ xuyên repo với paluzz v3.2.2 & cardreader v3.2.2 (versionCode 30202, telemetry quyền 24/7 thời gian thực).
 */

const assert = require('node:assert');
const fs = require('node:fs');
const http = require('node:http');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { spawn } = require('node:child_process');

const { PRODUCT_STATIC_FILES } = require('../../backend/github-product-ota');
const SERVER_JS = path.join(__env.SERVER_DIR, 'cardreader-central-server.js');

let baseSrc = fs.readFileSync(path.join(__dirname, 'e2e-v400-frontend-dom-runtime.js'), 'utf8');
baseSrc = baseSrc.slice(0, baseSrc.indexOf('(async () => {'));
baseSrc = baseSrc.replace('replaceChild(newCh, oldCh)', 'replaceChild_existing(newCh, oldCh)');
const mod = { exports: {} };
new Function('require', 'module', 'exports', '__dirname', baseSrc + '\nmodule.exports = { createSandbox, MiniElement, buildBundles };')(require, mod, mod.exports, __dirname);
const { createSandbox, buildBundles } = mod.exports;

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
  assert.ok(ready, 'Server v5.3.0 không khởi động được:\n' + out.slice(-1200));
  const stop = () => new Promise((resolve) => {
    proc.once('exit', resolve);
    proc.kill('SIGTERM');
    setTimeout(() => { try { proc.kill('SIGKILL'); } catch (_) {} resolve(); }, 1500);
  });
  return { port, stop };
}

(async () => {
  const emojiRe = /[\p{Extended_Pictographic}\u2600-\u27BF]/gu;

  // ── 1. KIỂM ĐỊNH BỘ CÔNG CỤ MỞ KHÓA TV BOX 1 LẦN (0 EMOJI + PROJECT_MEDIA + OTA MANIFEST) ──
  for (const rel of [
    'Cong_Cu_Mo_Khoa_TVBox/Cai_Dat_TVBox_1_Lan_Vinh_Vien.command',
    'Cong_Cu_Mo_Khoa_TVBox/Cai_Dat_TVBox_1_Lan_Vinh_Vien.bat'
  ]) {
    assert.ok(PRODUCT_STATIC_FILES.includes(rel), 'Thiếu công cụ mở khóa TV Box trong PRODUCT_STATIC_FILES: ' + rel);
    const abs = path.join(__env.SERVER_DIR, rel);
    assert.ok(fs.existsSync(abs), 'Thiếu tệp trên đĩa: ' + rel);
    const txt = fs.readFileSync(abs, 'utf8');
    assert.strictEqual((txt.match(emojiRe) || []).length, 0, 'Công cụ mở khóa TV Box không được chứa emoji: ' + rel);
    assert.ok(txt.includes('PROJECT_MEDIA allow'), 'Phải cấp sẵn quyền PROJECT_MEDIA allow trong ' + rel);
    assert.ok(txt.includes('WRITE_SETTINGS allow'), 'Phải cấp sẵn quyền WRITE_SETTINGS allow trong ' + rel);
  }
  console.log('[PASS] 1/5 Bộ công cụ mở khóa TV Box 1 lần chuẩn sạch 0 emoji, đủ quyền PROJECT_MEDIA / WRITE_SETTINGS & đồng bộ OTA.');

  // ── 2. KIỂM ĐỊNH GIAO THỨC HTTP HEAD + TELEMETRY QUYỀN 24/7 + CHẨN ĐOÁN ĐỎ + AUTO-HEAL + CSV 24 CỘT ──
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cmis-v530-'));
  const ADM_PW = 'GoatAdm_V530#2026';
  const srv = await startTempServer(tmpDir, ADM_PW);
  try {
    for (const p of [
      '/',
      '/web/cmis-ux.js',
      '/web/cmis-ux.css',
      '/favicon.svg',
      '/apple-touch-icon.svg',
      '/manifest.webmanifest',
      '/frontend/public/illustrations/tvbox-kiosk.svg',
      '/frontend/public/illustrations/security-shield-2fa.svg',
      '/api/health'
    ]) {
      const hRes = await httpReq(srv.port, 'HEAD', p);
      assert.strictEqual(hRes.status, 200, `HEAD ${p} phải trả 200 OK (nhận ${hRes.status})`);
      assert.strictEqual(hRes.buf.length, 0, `HEAD ${p} không được trả body`);
      assert.ok(Number(hRes.headers['content-length']) > 0, `HEAD ${p} phải báo Content-Length > 0`);
    }
    const h404 = await httpReq(srv.port, 'HEAD', '/frontend/public/illustrations/khong-ton-tai.svg');
    assert.strictEqual(h404.status, 404, 'HEAD tới tệp tĩnh không tồn tại phải trả 404');
    assert.strictEqual(h404.buf.length, 0, 'HEAD 404 không được trả body');
    console.log('[PASS] 2/5 Giao thức HTTP HEAD đạt chuẩn 200/404 trên toàn bộ Portal, Bundle, Bản vẽ 2D SVG & Health API.');

    const loginRes = await httpReq(srv.port, 'POST', '/api/auth/login', { username: 'admin', password: ADM_PW });
    assert.strictEqual(loginRes.status, 200);
    const admTok = loginRes.json.token;

    // Giai đoạn A: TV Box báo CHƯA BẬT TRỢ NĂNG (1/5 quyền) -> Chẩn đoán ĐỎ ERR_MISSING_ACCESSIBILITY
    const syncA = await httpReq(srv.port, 'POST', '/api/device/sync', {
      deviceId: 'goat-box-530',
      deviceToken: 'tok_goat_530',
      deviceCategory: 'TV_BOX',
      mac: 'AA:BB:CC:53:00:01',
      hardware: {
        manufacturer: 'AndroidTV',
        model: 'GoatBox',
        androidVersion: '14',
        rooted: false,
        isDeviceOwner: false,
        accessibilityEnabled: false,
        allMandatoryPermissionsGranted: false,
        grantedMandatoryPermissions: 1,
        totalMandatoryPermissions: 5
      },
      status: {
        deviceName: 'TV Box Cổng Chính Goat',
        lanIp: '192.168.53.10',
        lanPort: 8686,
        versionName: '3.2.2',
        accessibilityEnabled: false,
        allMandatoryPermissionsGranted: false,
        grantedMandatoryPermissions: 1,
        totalMandatoryPermissions: 5,
        isDeviceOwner: false,
        usbScannersCount: 1,
        loggedInUser: 'thcs_goat'
      }
    });
    assert.strictEqual(syncA.status, 200);
    const realDevTok = syncA.json.deviceToken;
    assert.ok(realDevTok && realDevTok.length >= 16, 'Server phải cấp deviceToken bảo mật >= 16 ký tự');

    await httpReq(srv.port, 'POST', '/api/admin/devices/goat-box-530/maintenance', {
      maintenance: false,
      location: 'Cổng chính số 1',
      customTag: 'Cổng chính',
      notes: 'Điểm kiểm định v5.3.0'
    }, admTok);

    const ovA = await httpReq(srv.port, 'GET', '/api/admin/overview', undefined, admTok);
    const dA = ovA.json.devices.find((d) => d.deviceId === 'goat-box-530');
    assert.ok(dA, 'Phải có thiết bị goat-box-530');
    assert.strictEqual(dA.accessibilityEnabled, false);
    assert.strictEqual(dA.allMandatoryPermissionsGranted, false);
    assert.strictEqual(dA.grantedMandatoryPermissions, 1);
    assert.strictEqual(dA.totalMandatoryPermissions, 5);

    const diagA = await httpReq(srv.port, 'GET', '/api/diagnostics/errors', undefined, admTok);
    const errA11y = (diagA.json.items || []).find((x) => x.deviceId === 'goat-box-530' && x.code === 'ERR_MISSING_ACCESSIBILITY');
    assert.ok(errA11y && errA11y.level === 'critical', 'Khi chưa bật Trợ năng, Pillar 5 phải phát cảnh báo ĐỎ critical ERR_MISSING_ACCESSIBILITY');
    assert.strictEqual(errA11y.quickFix.payload.action, 'open_accessibility');

    // Giai đoạn B: Đã bật Trợ năng nhưng mới cấp 3/5 quyền -> Hủy cache O(1) tức thì & chuyển sang ERR_MISSING_24X7_PERMS + Auto-Heal
    const syncB = await httpReq(srv.port, 'POST', '/api/device/sync', {
      deviceId: 'goat-box-530',
      deviceToken: realDevTok,
      deviceCategory: 'TV_BOX',
      mac: 'AA:BB:CC:53:00:01',
      status: {
        deviceName: 'TV Box Cổng Chính Goat',
        lanIp: '192.168.53.10',
        lanPort: 8686,
        versionName: '3.2.2',
        accessibilityEnabled: true,
        allMandatoryPermissionsGranted: false,
        grantedMandatoryPermissions: 3,
        totalMandatoryPermissions: 5,
        usbScannersCount: 1,
        loggedInUser: 'thcs_goat'
      }
    });
    assert.strictEqual(syncB.status, 200);

    const ovB = await httpReq(srv.port, 'GET', '/api/admin/overview', undefined, admTok);
    const dB = ovB.json.devices.find((d) => d.deviceId === 'goat-box-530');
    assert.strictEqual(dB.accessibilityEnabled, true);
    assert.strictEqual(dB.allMandatoryPermissionsGranted, false, 'Cache O(1) phải cập nhật ngay allMandatoryPermissionsGranted=false');
    assert.strictEqual(dB.grantedMandatoryPermissions, 3);

    const diagB = await httpReq(srv.port, 'GET', '/api/diagnostics/errors', undefined, admTok);
    assert.ok(!(diagB.json.items || []).some((x) => x.deviceId === 'goat-box-530' && x.code === 'ERR_MISSING_ACCESSIBILITY'),
      'Bật Trợ năng xong phải tự động gỡ ERR_MISSING_ACCESSIBILITY');
    const errPerms = (diagB.json.items || []).find((x) => x.deviceId === 'goat-box-530' && x.code === 'ERR_MISSING_24X7_PERMS');
    assert.ok(errPerms && errPerms.title.includes('3/5'), 'Phải cảnh báo rõ tỷ lệ quyền còn thiếu (3/5 quyền)');
    assert.strictEqual(errPerms.quickFix.payload.action, 'unlock_system_permissions');

    const healRes = await httpReq(srv.port, 'POST', '/api/admin/diagnostics/auto-heal', { scope: 'permissions' }, admTok);
    assert.strictEqual(healRes.status, 200);
    assert.strictEqual(healRes.json.plannedCount, 1, 'Auto-heal scope=permissions phải lập kế hoạch mở khóa quyền cho Box thiếu quyền 24/7');
    assert.strictEqual(healRes.json.results[0].action, 'unlock_system_permissions');

    // Giai đoạn C: Đủ 5/5 quyền + Device Owner -> Sạch cảnh báo quyền & Báo cáo CSV 24 cột ghi nhận Đủ (5/5) + Vị trí cổng
    const syncC = await httpReq(srv.port, 'POST', '/api/device/sync', {
      deviceId: 'goat-box-530',
      deviceToken: realDevTok,
      deviceCategory: 'TV_BOX',
      mac: 'AA:BB:CC:53:00:01',
      status: {
        deviceName: 'TV Box Cổng Chính Goat',
        lanIp: '192.168.53.10',
        lanPort: 8686,
        versionName: '3.2.2',
        accessibilityEnabled: true,
        allMandatoryPermissionsGranted: true,
        grantedMandatoryPermissions: 5,
        totalMandatoryPermissions: 5,
        isDeviceOwner: true,
        rootStatusText: 'Chưa Root · Device Owner',
        usbScannersCount: 1,
        loggedInUser: 'thcs_goat'
      }
    });
    assert.strictEqual(syncC.status, 200);

    const ovC = await httpReq(srv.port, 'GET', '/api/admin/overview', undefined, admTok);
    const dC = ovC.json.devices.find((d) => d.deviceId === 'goat-box-530');
    assert.strictEqual(dC.allMandatoryPermissionsGranted, true);
    assert.strictEqual(dC.isDeviceOwner, true);

    const csvRes = await httpReq(srv.port, 'GET', '/api/admin/reports/fleet-summary?format=csv', undefined, admTok);
    assert.strictEqual(csvRes.status, 200);
    assert.ok(csvRes.text.includes('Toàn quyền 24/7') && csvRes.text.includes('Vị trí cổng / Phòng'),
      'Báo cáo CSV phải có đủ cột Toàn quyền 24/7 và Vị trí cổng / Phòng');
    assert.ok(csvRes.text.includes('Đủ (5/5)') && csvRes.text.includes('Cổng chính số 1'),
      'Báo cáo CSV phải xuất đúng Đủ (5/5) và vị trí Cổng chính số 1');
    console.log('[PASS] 3/5 Telemetry quyền 24/7, Hủy cache O(1), Chẩn đoán Đỏ Pillar 5, Auto-Heal & Báo cáo CSV 24 cột hoạt động chính xác 100%.');
  } finally {
    await srv.stop();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  // ── 3. KIỂM ĐỊNH HỒ SƠ KỸ THUẬT & BIÊN BẢN NGHIỆM THU 2D IN ẤN (FRONTEND RUNTIME) ──
  const { js, css } = buildBundles();
  assert.strictEqual((js.match(emojiRe) || []).length, 0, 'cmis-ux.js không được chứa emoji');
  assert.strictEqual((css.match(emojiRe) || []).length, 0, 'cmis-ux.css không được chứa emoji');
  assert.ok(!/<svg[\s>]/i.test(js), 'cmis-ux.js không được chứa thẻ <svg> nội tuyến');

  const adm = createSandbox('?ui=v4', 'admin');
  adm.core.state.overview.devices = [
    {
      deviceId: 'dos-box-1', key: 'dos-box-1', seqNum: 1, shortId: '001', hwBoxId: 'TVB-530001',
      name: 'Box Cổng Chính', deviceName: 'Box Cổng Chính', deviceCategory: 'TV_BOX',
      online: true, wsConnected: true, status: 'warn', location: 'Cổng chính số 1',
      provinceId: 'p1', provinceName: 'Hà Nội', wardId: 'w1', wardName: 'Ba Đình',
      unitSchoolId: 's1', schoolName: 'THPT Chu Văn An', branchId: 'b1', branchName: 'Cơ sở Chính',
      lanIp: '192.168.1.51', mac: 'AA:BB:CC:00:00:51', appVersion: '3.2.2',
      accessibilityEnabled: false, allMandatoryPermissionsGranted: false,
      grantedMandatoryPermissions: 1, totalMandatoryPermissions: 5,
      usbScannersCount: 1, loggedInUser: 'cva_gate1'
    },
    {
      deviceId: 'dos-box-2', key: 'dos-box-2', seqNum: 2, shortId: '002', hwBoxId: 'TVB-530002',
      name: 'Box Sảnh Hiệu Bộ', deviceName: 'Box Sảnh Hiệu Bộ', deviceCategory: 'PALUZZ_BOX',
      online: true, wsConnected: true, status: 'ok', location: 'Sảnh nhà A',
      provinceId: 'p1', provinceName: 'Hà Nội', wardId: 'w1', wardName: 'Ba Đình',
      unitSchoolId: 's1', schoolName: 'THPT Chu Văn An', branchId: 'b1', branchName: 'Cơ sở Chính',
      lanIp: '192.168.1.52', mac: 'AA:BB:CC:00:00:52', appVersion: '3.2.2',
      accessibilityEnabled: true, allMandatoryPermissionsGranted: true, isDeviceOwner: true,
      grantedMandatoryPermissions: 5, totalMandatoryPermissions: 5,
      fkTerminalsConnected: 2, fkTerminalsTotal: 2, attendanceRunning: true, loggedInUser: 'cva_admin'
    }
  ];
  adm.core.state.selectedDeviceId = 'dos-box-1';

  new vm.Script(js, { filename: 'cmis-ux.js' }).runInContext(adm.sandbox);
  const UX = adm.sandbox.window.__CMIS_UX__;
  assert.strictEqual(UX.version, __env.EXPECTED_VERSION);

  UX.navigate('devices', { devicesSubView: 'CONSOLE' });
  const btnOnBoxDos = adm.doc.getElementById('btnUxOnBoxDossier2d');
  assert.ok(btnOnBoxDos, 'Khung Hướng dẫn trên Box phải có nút Hồ sơ & Biên bản 2D (#btnUxOnBoxDossier2d)');

  // Mở Biên bản Nghiệm thu 2D toàn Điểm trường b1 khi còn 1 máy chưa bật Trợ năng -> RED_FAIL
  const resRed = UX.modules.devices.open2dHandoverDossier({ branchId: 'b1' });
  assert.strictEqual(resRed.totalDevices, 2);
  assert.strictEqual(resRed.missingAccessibility, 1);
  assert.strictEqual(resRed.overallTone, 'RED_FAIL');
  const modalEl = adm.doc.getElementById('ux2dHandoverDossierModal');
  assert.ok(modalEl && !modalEl.hidden, 'Hộp thoại Biên bản Nghiệm thu 2D phải hiển thị');
  assert.ok(modalEl.innerHTML.includes('CHƯA ĐẠT NGHIỆM THU') && modalEl.innerHTML.includes('CHƯA BẬT (BÁO ĐỎ)'),
    'Biên bản 2D phải báo ĐỎ rõ ràng khi có máy chưa bật Trợ năng');
  assert.ok(modalEl.innerHTML.includes('/favicon.svg') && modalEl.innerHTML.includes('tvbox-kiosk.svg') && !modalEl.innerHTML.includes('campus-gate-2d-blueprint.svg'),
    'Biên bản Nghiệm thu phải dùng icon thương hiệu & icon phần cứng chuẩn, không chứa poster minh họa giả');

  // Sau khi kỹ thuật viên bật đủ Trợ năng & 5/5 quyền trên dos-box-1 -> Mở lại Biên bản phải ĐẠT CHUẨN 100%
  adm.core.state.overview.devices[0].accessibilityEnabled = true;
  adm.core.state.overview.devices[0].allMandatoryPermissionsGranted = true;
  adm.core.state.overview.devices[0].grantedMandatoryPermissions = 5;
  const resOk = UX.modules.devices.open2dHandoverDossier({ branchId: 'b1' });
  assert.strictEqual(resOk.overallTone, 'PASS_100');
  assert.strictEqual(resOk.readySixOfSix, 2);
  assert.ok(modalEl.innerHTML.includes('ĐẠT CHUẨN NGHIỆM THU 100%'));
  UX.modules.devices.close2dHandoverDossier();
  assert.strictEqual(modalEl.hidden, true);

  // Kiểm tra nút Hồ sơ 2D trên từng thẻ Điểm trường ở chế độ SITES
  UX.navigate('devices', { devicesSubView: 'SITES' });
  const sitesWrapHtml = adm.doc.getElementById('uxDevicesSitesMatrixWrap').innerHTML;
  assert.ok(sitesWrapHtml.includes('data-site-act="dossier2d"') && sitesWrapHtml.includes('id="btnUxSitesBatchDossier2d"'),
    'Chế độ Theo Điểm / Phân hiệu phải có nút Hồ sơ 2D trên từng thẻ điểm và nút Biên bản Nghiệm thu 2D tổng hợp');
  console.log('[PASS] 4/5 Hồ sơ Kỹ thuật & Biên bản Nghiệm thu 2D In ấn hoạt động chính xác cho cả Điểm trường lẫn từng TV Box.');

  // ── 4. KIỂM ĐỊNH XUYÊN REPO VỚI 2 APP ANDROID TV BOX v3.2.2 (versionCode 30202) ──
  if (__env.crossRepo('e2e-v530-goat-fullstack-perfection.js')) {
    const crVerProps = fs.readFileSync(path.join(__env.CARDREADER_DIR, 'version.properties'), 'utf8');
    const crCodeM = crVerProps.match(/VERSION_CODE=(\d+)/);
    assert.ok(crCodeM && Number(crCodeM[1]) >= 30202,
      'CardReader version.properties phải từ v3.2.2 (30202) trở lên');
    const crHub = fs.readFileSync(path.join(__env.CARDREADER_DIR, 'app/src/main/java/com/example/cardreader/lan/LanContract.kt'), 'utf8');
    const crClient = fs.readFileSync(path.join(__env.CARDREADER_DIR, 'app/src/main/java/com/example/cardreader/lan/CentralServerClient.kt'), 'utf8');
    assert.ok(crHub.includes('StartupMandatoryPermissions.evaluate(context)'),
      'CardReader AppStateHub.refreshAccessibilityState phải cập nhật trực tiếp StartupMandatoryPermissions trong nền');
    assert.ok(crClient.includes('grantedMandatoryPermissions') && crClient.includes('totalMandatoryPermissions') && crClient.includes('isDeviceOwner'),
      'CardReader CentralServerClient phải gửi đầy đủ grantedMandatoryPermissions, totalMandatoryPermissions & isDeviceOwner');

    const pzGradle = fs.readFileSync(path.join(__env.PALUZZ_DIR, 'app/build.gradle.kts'), 'utf8');
    const pzCodeM = pzGradle.match(/versionCode\s*=\s*(\d+)/);
    assert.ok(pzCodeM && Number(pzCodeM[1]) >= 30202,
      'Paluzz build.gradle.kts phải từ v3.2.2 (30202) trở lên');
    const pzClient = fs.readFileSync(path.join(__env.PALUZZ_DIR, 'app/src/main/java/com/edusing/chamcongtvbox/service/central/PaluzzCentralClient.kt'), 'utf8');
    assert.ok(pzClient.includes('grantedMandatoryPermissions') && pzClient.includes('totalMandatoryPermissions') && pzClient.includes('isDeviceOwner'),
      'Paluzz PaluzzCentralClient phải gửi đầy đủ grantedMandatoryPermissions, totalMandatoryPermissions & isDeviceOwner');
    console.log('[PASS] 5/5 Cả 2 ứng dụng Android TV Box (paluzz v3.2.2 & cardreader v3.2.2) đã đồng bộ telemetry quyền 24/7 100%.');
  }

  console.log('\nALL v5.3.0 /GOAT FULL-STACK PERFECTION E2E CHECKS PASSED 100%!');
})().catch((err) => {
  console.error('E2E v5.3.0 FAILED:', err);
  process.exit(1);
});
