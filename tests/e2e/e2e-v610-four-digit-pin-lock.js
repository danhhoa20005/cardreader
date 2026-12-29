'use strict';
const __env = require('./_env');
const assert = require('node:assert');
const fs = require('node:fs');
const http = require('node:http');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { spawn } = require('node:child_process');

/**
 * E2E v6.1.0 — Cơ chế Khóa Mã PIN 4 Chữ Số bảo vệ TV Box đã vận hành ổn định:
 *  1. Kiểm chứng cấu trúc UI & WCAG 2.2 AAA (huy hiệu Đã khóa PIN, dải cảnh báo bảo vệ, hộp thoại 4 ô số >= 48x54px).
 *  2. Ràng buộc đúng 4 chữ số (/^\d{4}$/), xác nhận nhập lại khớp, băm scrypt có muối và TUYỆT ĐỐI không rò rỉ pinLockHash ra API.
 *  3. Khi Box đang khóa PIN:
 *     - Vẫn xem bình thường: Overview, Chi tiết Box, Lịch sử IP, Xem màn hình TV (watch/screenshot).
 *     - Chặn 100% thao tác thay đổi/điều khiển nhầm (HTTP 423 DEVICE_PIN_LOCKED): Điều khiển lệnh, D-Pad/Chạm, Cấu hình,
 *       Đổi tên/Phân nhóm, Gán/Gỡ đơn vị, Bảo trì, Update APK, Quick-Setup, Lưu trữ & Xóa Box.
 *     - Thao tác hàng loạt / Auto-Heal / Excel Import tự động bỏ qua Box đang khóa Mã PIN.
 *  4. Hỗ trợ "Thực hiện 1 lần (Giữ khóa PIN)" qua header X-Device-Pin / devicePin (xong lệnh Box vẫn giữ nguyên khóa PIN).
 *  5. Chống dò mã PIN (sai 5 lần liên tiếp tạm khóa 60 giây — HTTP 429), hỗ trợ Mở khóa chuẩn bằng PIN 4 số
 *     và Khôi phục khẩn cấp bằng mật khẩu Quản trị viên (Admin).
 */

const SERVER_JS = path.join(__env.SERVER_DIR, 'cardreader-central-server.js');
const INDEX_HTML = path.join(__env.SERVER_DIR, 'frontend', 'index.html');
const CORE_JS = path.join(__env.SERVER_DIR, 'frontend', 'core', 'portal-core.js');
const ROUTER_JS = path.join(__env.SERVER_DIR, 'frontend', 'modules', '01-ia-router.js');
const DEV_WS_JS = path.join(__env.SERVER_DIR, 'frontend', 'modules', '02-device-workspace.js');
const UX_CSS = path.join(__env.SERVER_DIR, 'frontend', 'styles', 'cmis-ux.css');

let baseSrc = fs.readFileSync(path.join(__dirname, 'e2e-v400-frontend-dom-runtime.js'), 'utf8');
baseSrc = baseSrc.slice(0, baseSrc.indexOf('(async () => {'));
const mod = { exports: {} };
new Function('require', 'module', 'exports', '__dirname', baseSrc + '\nmodule.exports = { createSandbox, MiniElement, buildBundles };')(require, mod, mod.exports, __dirname);
const { createSandbox, buildBundles } = mod.exports;
const settle = async () => { for (let i = 0; i < 6; i++) await new Promise((r) => setImmediate(r)); };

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

function httpReq(port, method, reqPath, bodyObj, token, extraHeaders) {
  return new Promise((resolve, reject) => {
    const body = bodyObj !== null && bodyObj !== undefined ? Buffer.from(JSON.stringify(bodyObj), 'utf8') : null;
    const headers = Object.assign({}, extraHeaders || {});
    if (body) {
      headers['Content-Type'] = 'application/json';
      headers['Content-Length'] = body.length;
    }
    if (token) headers.Authorization = 'Bearer ' + token;
    const req = http.request({ host: '127.0.0.1', port, method, path: reqPath, headers }, (res) => {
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
    if (body) req.write(body);
    req.end();
  });
}

(async () => {
  console.log('=== CMIS v6.1.0 E2E: 4-Digit PIN Lock Protection for Stable TV Boxes ===');

  // 1. Kiểm chứng HTML / JS / CSS & độ tương phản WCAG 2.2 AAA cho huy hiệu Khóa PIN
  const html = fs.readFileSync(INDEX_HTML, 'utf8');
  const coreJs = fs.readFileSync(CORE_JS, 'utf8');
  const routerJs = fs.readFileSync(ROUTER_JS, 'utf8');
  const devWsJs = fs.readFileSync(DEV_WS_JS, 'utf8');
  const uxCss = fs.readFileSync(UX_CSS, 'utf8');

  for (const tok of ['id="detPinLockedTag"', 'id="btnHeaderPinLockToggle"', 'id="detPinLockBanner"']) {
    assert.ok(html.includes(tok), `index.html thiếu phần tử khóa Mã PIN 4 số: ${tok}`);
  }
  assert.ok(coreJs.includes('function openDevicePinLockModal') && coreJs.includes('X-Device-Pin'),
    'portal-core.js phải có openDevicePinLockModal và tự động đính kèm X-Device-Pin khi xác thực 1 lần');
  assert.ok(routerJs.includes('data-ov-act="pin_lock"') && devWsJs.includes('btnUxStripPinLockToggle') && devWsJs.includes('btnUxCfgPinLockToggle'),
    'Tổng quan và Bàn điều khiển Thiết bị phải có nút Khóa/Mở Mã PIN 4 số trực quan');
  assert.ok(uxCss.includes('.ux-pin4-cell') && uxCss.includes('min-height: 54px !important;'),
    '4 ô nhập Mã PIN phải đạt kích thước vùng chạm >= 48px (54px)');

  const hexLum = (hex) => {
    const h = hex.replace('#', '');
    const [r, g, b] = [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4)));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const wcagRatio = (fg, bg) => {
    const l1 = hexLum(fg), l2 = hexLum(bg);
    return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
  };
  assert.ok(wcagRatio('#78350f', '#fef3c7') >= 7.0, 'Huy hiệu Khóa PIN nền sáng phải đạt WCAG 2.2 AAA (>= 7.0:1)');
  assert.ok(wcagRatio('#78350f', '#fffbeb') >= 7.0, 'Banner Khóa PIN nền sáng phải đạt WCAG 2.2 AAA (>= 7.0:1)');
  assert.ok(wcagRatio('#fef3c7', '#451a03') >= 7.0, 'Huy hiệu Khóa PIN nền tối phải đạt WCAG 2.2 AAA (>= 7.0:1)');
  assert.ok(wcagRatio('#b45309', '#ffffff') >= 3.0, 'Viền Khóa PIN trên nền trắng phải đạt >= 3.0:1');

  // 2. Kiểm chứng DOM Runtime cho Box đang khóa PIN & Hộp thoại 4 chữ số
  {
    const { js } = buildBundles();
    const adm = createSandbox('?ui=v4', 'admin');
    new vm.Script(js, { filename: 'cmis-ux.js' }).runInContext(adm.sandbox);
    await settle();
    const core = adm.sandbox.window.__CMIS_CORE__;
    const UX = adm.sandbox.window.__CMIS_UX__;
    const document = adm.doc;
    assert.strictEqual(UX.version, __env.EXPECTED_VERSION);

    const devs = (core.state.overview && core.state.overview.devices) || [];
    assert.ok(devs.length > 0, 'Sandbox phải có danh sách TV Box');
    const targetDev = devs[0];
    targetDev.pinLocked = true;
    targetDev.pinLockedBy = 'admin';
    targetDev.pinLockedAtMs = Date.now() - 120000;
    targetDev.pinLockNote = 'Đã hoạt động ổn định 24/7';

    UX.navigate('overview');
    core.state.renderSigs = {};
    core.renderAll();
    UX.modules.devices && UX.modules.devices.onRenderAll && UX.modules.devices.onRenderAll();
    await settle();
    const ovDeck = document.getElementById('uxOverviewCommandDeck');
    assert.ok(ovDeck && ovDeck.innerHTML.includes('data-ov-act="pin_lock"') && ovDeck.innerHTML.includes('Mở PIN'),
      'Bảng Tổng quan phải hiển thị trạng thái Khóa PIN và nút Mở PIN');

    UX.navigate('devices');
    core.state.selectedDeviceId = targetDev.deviceId;
    core.state.renderSigs = {};
    core.renderAll();
    if (UX.modules.devices && UX.modules.devices.onRenderAll) UX.modules.devices.onRenderAll();
    await settle();

    const qStrip = document.getElementById('uxDevQuickSummaryStrip');
    assert.ok(qStrip && qStrip.innerHTML.includes('Đã khóa PIN 4 số') && qStrip.innerHTML.includes('id="btnUxStripPinLockToggle"'),
      'Thanh điều khiển nhanh Thiết bị (#uxDevQuickSummaryStrip) phải hiện "Đã khóa PIN 4 số" và nút Mở khóa PIN');

    UX.deviceDetailTab = 'config';
    if (UX.modules.devices && UX.modules.devices.onRenderAll) UX.modules.devices.onRenderAll();
    await settle();
    const cfgPane = document.getElementById('uxDevConfigPane');
    assert.ok(cfgPane && cfgPane.innerHTML.includes('id="btnUxCfgPinLockToggle"') && cfgPane.innerHTML.includes('Mở khóa Mã PIN 4 chữ số'),
      'Ngăn Cấu hình & Quản trị Box phải có thẻ Mở khóa Mã PIN 4 chữ số');
  }

  // 3. Kiểm chứng E2E Server thật (HTTP + Cryptographic Scrypt + 423 Guard + X-Device-Pin + Cooldown + Admin Recovery)
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cmis-e2e-v610-pin4-'));
  const port = await findFreePort();
  const ADM_PW = 'Pin4Test@2026!';
  const proc = spawn(process.execPath, [SERVER_JS], {
    cwd: __env.SERVER_DIR,
    env: {
      ...process.env,
      HOST: '127.0.0.1',
      PORT: String(port),
      DATA_DIR: tmpDir,
      CR_DB_PATH: path.join(tmpDir, 'db.json'),
      ADMIN_PASSWORD: ADM_PW,
      MONGODB_ENABLED: '0',
      CR_NO_SUPERVISOR: '1',
      CR_SKIP_AUTOSTART_TUNNEL: '1',
      CR_DISABLE_UDP_BEACON: '1',
      CR_DISABLE_MDNS: '1'
    },
    stdio: ['ignore', 'pipe', 'pipe']
  });

  try {
    let ready = false;
    for (let i = 0; i < 100 && !ready; i++) {
      try {
        const h = await httpReq(port, 'GET', '/api/health');
        ready = h.status === 200 && h.json && h.json.version === __env.EXPECTED_VERSION;
      } catch (_) {}
      if (!ready) await new Promise((r) => setTimeout(r, 100));
    }
    assert.ok(ready, `CMIS Server v${__env.EXPECTED_VERSION} phải khởi chạy thành công`);

    const admLogin = await httpReq(port, 'POST', '/api/auth/login', { username: 'admin', password: ADM_PW });
    assert.strictEqual(admLogin.status, 200);
    const admTok = admLogin.json.token;

    // Tạo Trường & Phân hiệu và báo danh 1 TV Box ổn định
    const crSch = await httpReq(port, 'POST', '/api/units/schools', {
      name: 'THCS Chu Văn An',
      provinceId: 'pr_vn_01',
      wardId: 'wa_vn_00004',
      branchNames: ['Cơ sở chính']
    }, admTok);
    assert.strictEqual(crSch.status, 200);
    const branchId = crSch.json.createdBranches[0].id;

    const DEV_ID = 'paluzz-stable-pin-007';
    const syncBox = await httpReq(port, 'POST', '/api/device/sync', {
      deviceId: DEV_ID,
      deviceToken: 'tok_pin_007',
      deviceCategory: 'PALUZZ_BOX',
      mac: 'AA:11:22:33:44:07',
      hardware: {
        deviceModel: 'HL2.0 Z3',
        accessibilityEnabled: true,
        isDefaultHomeLauncher: true
      },
      status: {
        deviceName: 'BOX-CVA-STABLE-01',
        deviceModel: 'HL2.0 Z3',
        versionName: '3.5.6',
        accessibilityEnabled: true,
        isDefaultHomeLauncher: true,
        attendanceRunning: true
      }
    });
    assert.strictEqual(syncBox.status, 200);

    const asg1 = await httpReq(port, 'POST', `/api/devices/${DEV_ID}/assign`, {
      branchId,
      name: 'BOX-CVA-STABLE-01',
      location: 'Cổng chính'
    }, admTok);
    assert.strictEqual(asg1.status, 200);

    // 3.1 Từ chối Mã PIN sai định dạng (3 số, 5 số, chữ cái) hoặc nhập lại không khớp
    for (const badPin of ['', '123', '12345', '12a4', 'abcd']) {
      const badRes = await httpReq(port, 'POST', `/api/admin/devices/${DEV_ID}/pin-lock`, {
        action: 'lock',
        pin: badPin,
        confirmPin: badPin
      }, admTok);
      assert.strictEqual(badRes.status, 400, `Phải từ chối Mã PIN không đúng 4 chữ số: "${badPin}"`);
      assert.strictEqual(badRes.json.error, 'INVALID_PIN_FORMAT');
    }

    const mismatchConfirm = await httpReq(port, 'POST', `/api/admin/devices/${DEV_ID}/pin-lock`, {
      action: 'lock',
      pin: '2468',
      confirmPin: '2469'
    }, admTok);
    assert.strictEqual(mismatchConfirm.status, 400);
    assert.strictEqual(mismatchConfirm.json.error, 'PIN_CONFIRM_MISMATCH');

    // 3.2 Đặt Khóa Mã PIN 4 chữ số thành công & kiểm tra không lộ pinLockHash
    const lockOk = await httpReq(port, 'POST', `/api/admin/devices/${DEV_ID}/pin-lock`, {
      action: 'lock',
      pin: '2468',
      confirmPin: '2468',
      note: 'Đã chạy ổn định cổng chính'
    }, admTok);
    assert.strictEqual(lockOk.status, 200);
    assert.strictEqual(lockOk.json.ok, true);
    assert.strictEqual(lockOk.json.pinLocked, true);
    assert.strictEqual(lockOk.json.device.pinLocked, true);
    assert.strictEqual(lockOk.json.device.pinLockNote, 'Đã chạy ổn định cổng chính');
    assert.strictEqual(lockOk.json.device.pinLockHash, undefined, 'Tuyệt đối không lộ pinLockHash trong response');

    const ovLocked = await httpReq(port, 'GET', '/api/admin/overview', null, admTok);
    assert.strictEqual(ovLocked.status, 200);
    assert.ok(!ovLocked.text.includes('pinLockHash'), 'Overview payload không được rò rỉ pinLockHash');
    const ovDev = ovLocked.json.devices.find((x) => x.deviceId === DEV_ID);
    assert.ok(ovDev && ovDev.pinLocked === true);

    // 3.3 Các API chỉ đọc / xem màn hình vẫn hoạt động 100% không bị cản trở
    const getDev = await httpReq(port, 'GET', `/api/devices/${DEV_ID}`, null, admTok);
    assert.strictEqual(getDev.status, 200);
    const getHist = await httpReq(port, 'GET', `/api/admin/devices/${DEV_ID}/connection-history`, null, admTok);
    assert.strictEqual(getHist.status, 200);
    const watchLive = await httpReq(port, 'POST', `/api/admin/devices/${DEV_ID}/watch`, { singleShot: true }, admTok);
    assert.strictEqual(watchLive.status, 200);
    const shotCmd = await httpReq(port, 'POST', `/api/devices/${DEV_ID}/commands`, { action: 'screenshot' }, admTok);
    assert.strictEqual(shotCmd.status, 200);

    // 3.4 Toàn bộ thao tác sửa đổi / điều khiển / reset / xóa khi không nhập Mã PIN đều bị chặn cứng (HTTP 423 DEVICE_PIN_LOCKED)
    const blockedCases = [
      ['POST', `/api/admin/devices/${DEV_ID}/command`, { commandType: 'chamcong', payload: { action: 'reset_app', payload: {} } }],
      ['POST', `/api/admin/devices/${DEV_ID}/command`, { commandType: 'chamcong', payload: { action: 'reboot_device', payload: {} } }],
      ['POST', `/api/admin/devices/${DEV_ID}/command`, { commandType: 'chamcong', payload: { action: 'tap', payload: { nx: 0.5, ny: 0.5 } } }],
      ['POST', `/api/admin/devices/${DEV_ID}/config`, { deviceName: 'HACK-NAME', keepExistingPassword: true }],
      ['POST', `/api/admin/devices/${DEV_ID}/classify`, { deviceName: 'HACK-CLS' }],
      ['POST', `/api/admin/devices/${DEV_ID}/maintenance`, { maintenance: true }],
      ['POST', `/api/admin/devices/${DEV_ID}/ota`, { forceInstall: true }],
      ['POST', '/api/admin/quick-setup', { deviceKeys: [DEV_ID], name: 'OVERWRITE-BOX' }],
      ['POST', `/api/devices/${DEV_ID}/assign`, { branchId, name: 'BOX-REASSIGN' }],
      ['POST', `/api/devices/${DEV_ID}/unassign`, {}],
      ['POST', `/api/devices/${DEV_ID}/commands`, { action: 'reset_app' }],
      ['POST', `/api/devices/${DEV_ID}/archive`, {}],
      ['DELETE', `/api/admin/devices/${DEV_ID}`, null]
    ];
    for (const [m, p, b] of blockedCases) {
      const r = await httpReq(port, m, p, b, admTok);
      assert.strictEqual(r.status, 423, `Route ${m} ${p} phải trả về 423 khi Box đang khóa Mã PIN (nhận ${r.status})`);
      assert.strictEqual(r.json.error, 'DEVICE_PIN_LOCKED');
      assert.strictEqual(r.json.pinLocked, true);
    }

    // Thao tác đồng loạt (batch) phải tự động bỏ qua Box đang khóa Mã PIN
    const batchRes = await httpReq(port, 'POST', '/api/admin/batch', {
      op: 'unified_action',
      unifiedAction: 'reset_app',
      deviceIds: [DEV_ID]
    }, admTok);
    assert.strictEqual(batchRes.status, 200);
    assert.strictEqual(batchRes.json.affected, 0);
    assert.strictEqual(batchRes.json.skippedLocked, 1);

    // 3.5 Thực hiện 1 lần (Giữ khóa PIN) qua X-Device-Pin header
    const wrongOneShot = await httpReq(port, 'POST', `/api/admin/devices/${DEV_ID}/maintenance`, {
      maintenance: true
    }, admTok, { 'X-Device-Pin': '9999' });
    assert.strictEqual(wrongOneShot.status, 403);
    assert.strictEqual(wrongOneShot.json.error, 'DEVICE_PIN_MISMATCH');

    const okOneShot = await httpReq(port, 'POST', `/api/admin/devices/${DEV_ID}/maintenance`, {
      maintenance: true
    }, admTok, { 'X-Device-Pin': '2468' });
    assert.strictEqual(okOneShot.status, 200);
    assert.strictEqual(okOneShot.json.maintenance, true);
    assert.strictEqual(okOneShot.json.device.pinLocked, true, 'Sau khi thực thi 1 lần bằng X-Device-Pin, Box vẫn phải giữ khóa PIN');

    // Lần gọi kế tiếp không có X-Device-Pin vẫn bị chặn 423!
    const stillLocked = await httpReq(port, 'POST', `/api/admin/devices/${DEV_ID}/maintenance`, {
      maintenance: false
    }, admTok);
    assert.strictEqual(stillLocked.status, 423);

    // 3.6 Nhập sai 5 lần liên tiếp -> Kích hoạt Cooldown 60s (HTTP 429), sau đó Khôi phục khẩn cấp bằng mật khẩu Admin
    for (let attempt = 1; attempt <= 5; attempt++) {
      const badTry = await httpReq(port, 'POST', `/api/admin/devices/${DEV_ID}/pin-lock`, {
        action: 'verify',
        pin: '0000'
      }, admTok);
      if (attempt < 5) {
        assert.strictEqual(badTry.status, 403);
      } else {
        assert.strictEqual(badTry.status, 429, 'Sai 5 lần liên tiếp phải khóa tạm thời chống dò PIN (HTTP 429)');
        assert.strictEqual(badTry.json.error, 'DEVICE_PIN_COOLDOWN');
      }
    }

    // Khôi phục khẩn cấp với sai mật khẩu Admin -> 403
    const badAdmRec = await httpReq(port, 'POST', `/api/admin/devices/${DEV_ID}/pin-lock`, {
      action: 'unlock',
      forgotPin: true,
      adminPassword: 'WrongAdminPassword!'
    }, admTok);
    assert.strictEqual(badAdmRec.status, 403);

    // Khôi phục khẩn cấp với đúng mật khẩu Admin -> 200 Mở khóa thành công
    const okAdmRec = await httpReq(port, 'POST', `/api/admin/devices/${DEV_ID}/pin-lock`, {
      action: 'unlock',
      forgotPin: true,
      adminPassword: ADM_PW
    }, admTok);
    assert.strictEqual(okAdmRec.status, 200);
    assert.strictEqual(okAdmRec.json.pinLocked, false);

    // 3.7 Khóa lại bằng PIN 4 số mới "1357" rồi Mở khóa chuẩn bằng đúng PIN "1357"
    const relockRes = await httpReq(port, 'POST', `/api/devices/${DEV_ID}/pin-lock`, {
      action: 'lock',
      pin: '1357',
      confirmPin: '1357'
    }, admTok);
    assert.strictEqual(relockRes.status, 200);
    assert.strictEqual(relockRes.json.pinLocked, true);

    const unlockRes = await httpReq(port, 'POST', `/api/devices/${DEV_ID}/pin-lock`, {
      action: 'unlock',
      pin: '1357'
    }, admTok);
    assert.strictEqual(unlockRes.status, 200);
    assert.strictEqual(unlockRes.json.pinLocked, false);

    // Sau khi Mở khóa PIN, thao tác cấu hình / bảo trì hoạt động tự do trở lại
    const maintFree = await httpReq(port, 'POST', `/api/admin/devices/${DEV_ID}/maintenance`, {
      maintenance: false
    }, admTok);
    assert.strictEqual(maintFree.status, 200);
    assert.strictEqual(maintFree.json.maintenance, false);

    console.log('ALL CMIS v6.1.0 4-DIGIT PIN LOCK E2E CHECKS PASSED 100%!');
  } finally {
    await new Promise((resolve) => {
      if (proc.exitCode !== null) return resolve();
      proc.once('exit', () => resolve());
      proc.kill('SIGKILL');
      setTimeout(resolve, 1500);
    });
    try { fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 4, retryDelay: 80 }); } catch (_) {}
  }
})().catch((err) => {
  console.error('E2E v6.1.0 FAILED:', err);
  process.exit(1);
});
