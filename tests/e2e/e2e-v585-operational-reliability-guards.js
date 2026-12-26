'use strict';
const __env = require('./_env');

/**
 * v5.8.5 — Kiểm chứng Toàn diện 6 Lớp Bảo vệ Chống Lỗi Vận Hành 24/7:
 *  1. Chặn xếp hàng đợi thao tác bấm màn hình / phím điều hướng mù (`tap`, `dpad_key`, `key`, `home`, `back`) khi TV Box mất kết nối thật (`isDeviceOnline === false`), nhưng vẫn cho phép Box chỉ dùng HTTP-sync đang trực tuyến nhận lệnh bình thường.
 *  2. Lệnh chờ nguy hiểm (`reboot_device`, `stop_attendance`, ...) có TTL tự hủy an toàn (`pruneExpiredPendingCommands`) để không "nổ chậm" lúc học sinh điểm danh sáng hôm sau + API hủy sạch lệnh chờ 1 chạm (`POST /api/admin/devices/:id/clear-pending-commands`).
 *  3. Đồng tồn tại 2 ứng dụng (`CardReader` + `Paluzz`) trên cùng 1 TV Box vật lý (`hwFingerprint` / `mac`): nhận diện chéo `homeOsProvidedBySibling`, `0` báo đỏ giả `ERR_MISSING_SYSTEM_HOME_OS`, `/api/health` `fullyInstalledDevices === 2`.
 *  4. Phát hiện nhân bản nhầm Tài khoản đăng nhập giữa 2 Trường khác nhau (`ERR_DUPLICATE_SCHOOL_ACCOUNT`), đồng thời `0` cảnh báo giả khi nhiều Box thuộc CÙNG 1 Trường dùng chung tài khoản.
 *  5. Chẩn đoán lệch đồng hồ hệ thống TV Box (`ERR_BOX_CLOCK_DRIFT`, kể cả lỗi CMOS reset về năm `1970`) & sắp đầy bộ nhớ trong ROM (`ERR_BOX_LOW_STORAGE` < 180 MB).
 *  6. Frontend UX Guards (`isPeakSchoolGateHour`, `findCrossSchoolAccountConflict`, cảnh báo trùng tài khoản trực tiếp trong Quick Setup / Tab 3, nút `Hủy lệnh chờ` trên thanh tóm tắt, khóa xác nhận Giờ cao điểm cổng trường) + Hợp đồng xuyên repo Android `v3.4.3` (`>= 30403`).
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
  assert.ok(ready, 'Server v5.8.5 không khởi động được:\n' + out.slice(-1200));
  const stop = () => new Promise((resolve) => {
    proc.once('exit', resolve);
    proc.kill('SIGTERM');
    setTimeout(() => { try { proc.kill('SIGKILL'); } catch (_) {} resolve(); }, 1500);
  });
  return { port, stop };
}

(async () => {
  console.log('=== E2E v5.8.5: 24/7 OPERATIONAL RELIABILITY GUARDS ===');

  const pkg = JSON.parse(fs.readFileSync(path.join(__env.SERVER_DIR, 'package.json'), 'utf8'));
  assert.ok(pkg.version >= '5.8.5', `package.json version (${pkg.version}) phải >= 5.8.5`);

  // ── 1. LIVE BACKEND VERIFICATION ──
  console.log('[1/3] Auditing Backend Operational Guards (TTL, Non-Queue Offline Tap, Dual-App Home OS, Cross-School Dup Account, Clock Drift & Storage)...');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cmis-v585-'));
  const ADM_PW = 'ReleaseAdm_V585#2026';
  const srv = await startTempServer(tmpDir, ADM_PW);
  try {
    const loginRes = await httpReq(srv.port, 'POST', '/api/auth/login', { username: 'admin', password: ADM_PW });
    assert.strictEqual(loginRes.status, 200);
    const admTok = loginRes.json.token;

    // 1A. Tạo sẵn 1 Box đang ngoại tuyến thật (lastSeenMs = 0) qua quick-setup
    const preSetup = await httpReq(srv.port, 'POST', '/api/admin/quick-setup', {
      lookupIdentifier: 'AA:BB:85:00:00:99',
      deviceCategory: 'TV_BOX',
      preCreateIfMissing: true,
      requireComplete: true,
      strictFullSetup: true,
      provinceId: 'pr_vn_01',
      wardId: 'wa_vn_00004',
      schoolId: '__NEW__',
      branchId: '__NEW__',
      newSchoolName: 'Trường Tiểu học Chu Văn An',
      newBranchName: 'Cơ sở chính',
      name: 'BOX-HN-CVA-01',
      location: 'Cổng chính',
      notes: 'Thầy Tùng 0912000111',
      contactNote: 'Thầy Tùng 0912000111',
      systemMode: 'DONTRA',
      autoRouteAfterLogin: '/check-in-out',
      username: 'th_chuvanan_chung',
      password: 'PasswordSchool1!'
    }, admTok);
    assert.strictEqual(preSetup.status, 200, 'Quick setup pre-create phải thành công: ' + preSetup.text);
    const offlineId = preSetup.json.device.deviceId;
    const schoolAId = preSetup.json.schoolId || preSetup.json.device.unitSchoolId;
    const branchAId = preSetup.json.branchId || preSetup.json.device.branchId;

    // Lệnh bấm màn hình / phím điều hướng trên Box đang ngoại tuyến thật PHẢI BỊ CHẶN xếp hàng đợi mù
    const blindTapAdmin = await httpReq(srv.port, 'POST', `/api/admin/devices/${encodeURIComponent(offlineId)}/command`, {
      commandType: 'action',
      payload: { action: 'tap', payload: { nx: 0.4, ny: 0.6 } }
    }, admTok);
    assert.strictEqual(blindTapAdmin.status, 400, 'Bấm màn hình mù trên Box ngoại tuyến phải trả 400 thay vì lưu hàng đợi');
    assert.strictEqual(blindTapAdmin.json.queued, false);
    assert.strictEqual(blindTapAdmin.json.device.queuedCmdCount, 0);

    const blindDpadUnified = await httpReq(srv.port, 'POST', `/api/devices/${encodeURIComponent(offlineId)}/commands`, {
      action: 'dpad_key',
      key: 'ENTER'
    }, admTok);
    assert.strictEqual(blindDpadUnified.json.ok, false);
    assert.strictEqual(blindDpadUnified.json.queued, false);

    // 1B. Xếp lệnh nguy hiểm reboot_device với TTL ngắn (120ms) -> quá hạn phải tự hủy, KHÔNG nổ lệnh khi Box lên nguồn!
    const shortReboot = await httpReq(srv.port, 'POST', `/api/admin/devices/${encodeURIComponent(offlineId)}/command`, {
      commandType: 'action',
      payload: { action: 'reboot_device', payload: {} },
      ttlMs: 120
    }, admTok);
    assert.strictEqual(shortReboot.status, 200);
    assert.strictEqual(shortReboot.json.queued, true);
    assert.strictEqual(shortReboot.json.device.queuedCmdCount, 1);

    await new Promise((r) => setTimeout(r, 180));

    // Khi Box cắm mạng lên nguồn sau khi lệnh reboot đã quá TTL -> commands trả về phải RỖNG (0 lệnh nổ chậm!)
    const bootSync = await httpReq(srv.port, 'POST', '/api/device/sync', {
      deviceId: offlineId,
      mac: 'AA:BB:85:00:00:99',
      deviceCategory: 'TV_BOX',
      hardware: {
        accessibilityEnabled: true,
        isDefaultHomeLauncher: true,
        allMandatoryPermissionsGranted: true
      },
      status: {
        deviceName: 'BOX-HN-CVA-01',
        versionName: '3.4.3',
        accessibilityEnabled: true,
        isDefaultHomeLauncher: true,
        allMandatoryPermissionsGranted: true
      }
    });
    assert.strictEqual(bootSync.status, 200);
    assert.ok(!bootSync.json.commands || bootSync.json.commands.length === 0,
      'Lệnh reboot_device quá hạn TTL phải tự hủy trước khi Box đồng bộ lúc lên nguồn');

    // 1C. Kiểm chứng nút/API hủy toàn bộ lệnh chờ 1 chạm (clear-pending-commands)
    const qReload = await httpReq(srv.port, 'POST', `/api/admin/devices/${encodeURIComponent(offlineId)}/command`, {
      commandType: 'action',
      payload: { action: 'reload', payload: {} }
    }, admTok);
    assert.strictEqual(qReload.status, 200);
    assert.strictEqual(qReload.json.queued, true);
    assert.strictEqual(qReload.json.device.queuedCmdCount, 1);

    const clearRes = await httpReq(srv.port, 'POST', `/api/admin/devices/${encodeURIComponent(offlineId)}/clear-pending-commands`, {}, admTok);
    assert.strictEqual(clearRes.status, 200);
    assert.ok(clearRes.json.cancelledCount >= 1);
    assert.strictEqual(clearRes.json.device.queuedCmdCount, 0);

    // 1D. Đồng tồn tại 2 ứng dụng CardReader + Paluzz trên cùng 1 TV Box vật lý (cùng MAC AA:BB:85:11:22:33)
    //     + Kiểm chứng chẩn đoán Lệch đồng hồ 1970 (ERR_BOX_CLOCK_DRIFT) & Đầy bộ nhớ < 180MB (ERR_BOX_LOW_STORAGE)
    await httpReq(srv.port, 'POST', '/api/device/sync', {
      deviceId: 'dual-cr-box',
      deviceToken: 'tok_dual_cardreader_box_001',
      deviceCategory: 'TV_BOX',
      mac: 'AA:BB:85:11:22:33',
      hardware: {
        manufacturer: 'Rockchip',
        model: 'ATV14',
        androidVersion: '14',
        accessibilityEnabled: true,
        isDefaultHomeLauncher: true,
        allMandatoryPermissionsGranted: true
      },
      status: {
        deviceName: 'BOX-HN-CVA-02',
        lanIp: '192.168.1.50',
        versionName: '3.4.3',
        accessibilityEnabled: true,
        isDefaultHomeLauncher: true,
        allMandatoryPermissionsGranted: true,
        deviceEpochMs: Date.now(),
        freeStorageMb: 2048
      }
    });

    // App thứ 2 (Paluzz) cài chung trên cùng TV Box vật lý đó: Android chỉ cho 1 package giữ ROLE_HOME -> Paluzz báo isDefaultHomeLauncher: false
    // Đồng thời giả lập Box thứ 2 báo lệch giờ CMOS 1970 (deviceEpochMs: 60000) & bộ nhớ còn 95 MB
    await httpReq(srv.port, 'POST', '/api/device/sync', {
      deviceId: 'dual-pz-box',
      deviceToken: 'tok_dual_paluzz_box_000002',
      deviceCategory: 'PALUZZ_BOX',
      mac: 'AA:BB:85:11:22:33',
      hardware: {
        manufacturer: 'Rockchip',
        model: 'ATV14',
        androidVersion: '14',
        accessibilityEnabled: true,
        isDefaultHomeLauncher: false,
        allMandatoryPermissionsGranted: false,
        grantedMandatoryPermissions: 1,
        totalMandatoryPermissions: 2
      },
      status: {
        deviceName: 'BOX-PALUZZ-SIBLING',
        lanIp: '192.168.1.50',
        versionName: '3.4.3',
        accessibilityEnabled: true,
        isDefaultHomeLauncher: false,
        allMandatoryPermissionsGranted: true,
        attendanceRunning: true,
        deviceEpochMs: 60000,
        freeStorageMb: 95
      }
    });

    // Gán dual-cr-box vào CÙNG Trường A với cùng tài khoản th_chuvanan_chung -> Hợp lệ 100%, KHÔNG ĐƯỢC sinh ERR_DUPLICATE_SCHOOL_ACCOUNT!
    const sameSchoolSetup = await httpReq(srv.port, 'POST', '/api/admin/quick-setup', {
      deviceKeys: ['dual-cr-box'],
      requireComplete: true,
      strictFullSetup: true,
      provinceId: 'pr_vn_01',
      wardId: 'wa_vn_00004',
      schoolId: schoolAId,
      branchId: branchAId,
      name: 'BOX-HN-CVA-02',
      location: 'Cổng phụ',
      notes: 'Thầy Tùng 0912000111',
      contactNote: 'Thầy Tùng 0912000111',
      systemMode: 'DONTRA',
      autoRouteAfterLogin: '/check-in-out',
      username: 'th_chuvanan_chung',
      password: 'PasswordSchool1!'
    }, admTok);
    assert.strictEqual(sameSchoolSetup.status, 200);

    const ovSameSchool = await httpReq(srv.port, 'GET', '/api/admin/overview', undefined, admTok);
    const pzSanitized = (ovSameSchool.json.devices || []).find((d) => d.deviceId === 'dual-pz-box');
    assert.ok(pzSanitized, 'Phải tìm thấy dual-pz-box');
    assert.strictEqual(pzSanitized.homeOsProvidedBySibling, true, 'Paluzz cài chung Box vật lý với CardReader đang giữ Home OS phải được ghi nhận homeOsProvidedBySibling = true');
    assert.strictEqual(pzSanitized.isDefaultHomeLauncher, true, 'Không được khóa nhầm Trụ cột 2/2 khi app anh em cùng Box đã giữ Giao diện Hệ thống');
    assert.strictEqual(pzSanitized.freeStorageMb, 95);
    assert.ok(typeof pzSanitized.clockDriftSeconds === 'number' && pzSanitized.clockDriftSeconds < -1000000, 'Phải ghi nhận độ lệch giờ CMOS 1970');

    const healthDual = await httpReq(srv.port, 'GET', '/api/health');
    assert.strictEqual(healthDual.json.systemInstallSummary.missingHomeOsDevices, 0, '/api/health không được báo thiếu Home OS cho cặp app cài chung 1 TV Box');

    const diagSameSchool = await httpReq(srv.port, 'GET', '/api/diagnostics', undefined, admTok);
    const items1 = diagSameSchool.json.items || [];
    assert.ok(!items1.some((x) => x.code === 'ERR_MISSING_SYSTEM_HOME_OS' && x.deviceId === 'dual-pz-box'),
      'Tuyệt đối không sinh ERR_MISSING_SYSTEM_HOME_OS giả cho dual-pz-box');
    assert.ok(!items1.some((x) => x.code === 'ERR_DUPLICATE_SCHOOL_ACCOUNT'),
      '2 TV Box thuộc CÙNG 1 trường dùng chung tài khoản là hợp lệ, không được báo ERR_DUPLICATE_SCHOOL_ACCOUNT');
    assert.ok(items1.some((x) => x.code === 'ERR_BOX_CLOCK_DRIFT' && x.deviceId === 'dual-pz-box'),
      'Phải phát hiện ERR_BOX_CLOCK_DRIFT khi đồng hồ TV Box bị reset về 1970');
    assert.ok(items1.some((x) => x.code === 'ERR_BOX_LOW_STORAGE' && x.deviceId === 'dual-pz-box'),
      'Phải phát hiện ERR_BOX_LOW_STORAGE khi bộ nhớ trong TV Box còn < 180 MB');

    // 1E. Gán Box sang Trường B KHÁC Trường A nhưng chép nguyên tài khoản th_chuvanan_chung -> PHẢI BÁO ERR_DUPLICATE_SCHOOL_ACCOUNT!
    const otherSchoolSetup = await httpReq(srv.port, 'POST', '/api/admin/quick-setup', {
      deviceKeys: ['dual-pz-box'],
      requireComplete: true,
      strictFullSetup: true,
      provinceId: 'pr_vn_01',
      wardId: 'wa_vn_00004',
      schoolId: '__NEW__',
      branchId: '__NEW__',
      newSchoolName: 'Trường THCS Nguyễn Trãi',
      newBranchName: 'Cơ sở 1',
      name: 'BOX-HN-NT-01',
      location: 'Phòng bảo vệ',
      notes: 'Cô Hoa 0988111222',
      contactNote: 'Cô Hoa 0988111222',
      systemMode: 'DONTRA',
      username: 'th_chuvanan_chung',
      password: 'PasswordSchool1!'
    }, admTok);
    assert.strictEqual(otherSchoolSetup.status, 200);

    const diagDiffSchool = await httpReq(srv.port, 'GET', '/api/diagnostics', undefined, admTok);
    const dupItems = (diagDiffSchool.json.items || []).filter((x) => x.code === 'ERR_DUPLICATE_SCHOOL_ACCOUNT');
    assert.ok(dupItems.length >= 2, 'Khi 2 trường khác nhau dùng trùng 1 tài khoản hệ thống, phải phát cảnh báo ERR_DUPLICATE_SCHOOL_ACCOUNT cho cả 2 phía');
    assert.ok(dupItems.some((x) => x.detail.includes('Trường Tiểu học Chu Văn An')) && dupItems.some((x) => x.detail.includes('Trường THCS Nguyễn Trãi')),
      'Nội dung cảnh báo trùng tài khoản phải chỉ đích danh tên trường đang bị trùng');
    console.log('   ✓ Backend Operational Reliability Guards PASS');
  } finally {
    await srv.stop();
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch (_) {}
  }

  // ── 2. FRONTEND DOM RUNTIME VERIFICATION ──
  console.log('[2/3] Auditing Frontend Rush-Hour Guard, Cross-School Conflict Banner & 1-Click Pending Command Cancel...');
  const portalCoreSrc = fs.readFileSync(path.join(__env.SERVER_DIR, 'frontend/core/portal-core.js'), 'utf8');
  for (const marker of [
    'function isPeakSchoolGateHour(nowDate)',
    'function findCrossSchoolAccountConflict(',
    'CẢNH BÁO GIỜ CAO ĐIỂM CỔNG TRƯỜNG',
    'id="qsuCrossSchoolAccWarn"',
    'CẢNH BÁO TRÙNG TÀI KHOẢN TRƯỜNG KHÁC',
    'tối đa 15 phút'
  ]) {
    assert.ok(portalCoreSrc.includes(marker), 'portal-core.js thiếu thành phần bảo vệ vận hành: ' + marker);
  }

  const bundles = buildBundles();
  const adm = createSandbox('?ui=v4', 'admin');
  if (!adm.doc.getElementById('mainWorkspace')) {
    const mainWs = new MiniElement('main', 'mainWorkspace', adm.doc);
    const ovSec = adm.doc.getElementById('main-tab-overview');
    if (ovSec && ovSec.parentNode) {
      ovSec.parentNode.insertBefore(mainWs, ovSec);
      mainWs.appendChild(ovSec);
    } else {
      adm.doc.body.appendChild(mainWs);
    }
  }

  // Trích xuất và gắn trực tiếp các hàm bảo vệ vận hành thật từ frontend/core/portal-core.js vào sandbox DOM
  if (!adm.doc.addEventListener) adm.doc.addEventListener = () => {};
  if (!adm.doc.removeEventListener) adm.doc.removeEventListener = () => {};
  const fnStart = portalCoreSrc.indexOf('function isPeakSchoolGateHour(nowDate)');
  const fnEnd = portalCoreSrc.indexOf('function openBoxSystemResetModal(devOrId)');
  assert.ok(fnStart > 0 && fnEnd > fnStart, 'Phải trích xuất được khối hàm bảo vệ vận hành từ portal-core.js');
  const extractedCoreGuards = new Function(
    'state', 'document', '$', 'escHtml', 'stripViAccents', 'setTimeout',
    portalCoreSrc.slice(fnStart, fnEnd) + '\nreturn { isPeakSchoolGateHour, findCrossSchoolAccountConflict, openDangerConfirmModal };'
  )(
    adm.core.state,
    adm.doc,
    (id) => adm.doc.getElementById(id),
    adm.core.escHtml,
    (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[đĐ]/g, 'd').toLowerCase().trim(),
    adm.sandbox.setTimeout
  );
  adm.core.isPeakSchoolGateHour = extractedCoreGuards.isPeakSchoolGateHour;
  adm.core.findCrossSchoolAccountConflict = extractedCoreGuards.findCrossSchoolAccountConflict;
  adm.core.openDangerConfirmModal = extractedCoreGuards.openDangerConfirmModal;

  adm.core.state.overview.cmisUnits = {
    zones: [],
    unzoned: { stats: {} },
    provinces: [{ id: 'p1', code: 'HN', name: 'Hà Nội', displayLabel: 'TP. Hà Nội' }],
    wards: [{ id: 'w1', provinceId: 'p1', name: 'Phường Ba Đình' }],
    schools: [
      { id: 's1', wardId: 'w1', headProvinceId: 'p1', name: 'Trường Tiểu học A' },
      { id: 's2', wardId: 'w1', headProvinceId: 'p1', name: 'Trường THCS B' }
    ],
    branches: [
      { id: 'b1', schoolId: 's1', wardId: 'w1', provinceId: 'p1', code: 'HN-THA', name: 'Cơ sở chính' },
      { id: 'b2', schoolId: 's2', wardId: 'w1', provinceId: 'p1', code: 'HN-THCSB', name: 'Cơ sở chính' }
    ]
  };
  const testDevs = [
    {
      deviceId: 'box-s1', key: 'box-s1', seqNum: 1, shortId: '001', hwBoxId: 'TVB-S1',
      name: 'BOX-HN-THA-01', deviceName: 'BOX-HN-THA-01', deviceCategory: 'TV_BOX',
      online: true, wsConnected: true, status: 'ok',
      provinceId: 'p1', provinceName: 'Hà Nội', wardId: 'w1', wardName: 'Phường Ba Đình',
      unitSchoolId: 's1', schoolName: 'Trường Tiểu học A', branchId: 'b1', branchName: 'Cơ sở chính',
      location: 'Cổng chính', notes: 'Thầy Nam',
      accessibilityKnown: true, accessibilityEnabled: true,
      systemHomeOsKnown: true, isDefaultHomeLauncher: true,
      queuedCmdCount: 2, clockDriftSeconds: -900, freeStorageMb: 110,
      loggedInUser: 'tk_tieuhoc_a', config: { username: 'tk_tieuhoc_a', targetUrl: 'https://dontrahs.com', hasPassword: true }
    },
    {
      deviceId: 'box-s2', key: 'box-s2', seqNum: 2, shortId: '002', hwBoxId: 'TVB-S2',
      name: 'BOX-HN-THCSB-01', deviceName: 'BOX-HN-THCSB-01', deviceCategory: 'TV_BOX',
      online: true, wsConnected: true, status: 'ok',
      provinceId: 'p1', provinceName: 'Hà Nội', wardId: 'w1', wardName: 'Phường Ba Đình',
      unitSchoolId: 's2', schoolName: 'Trường THCS B', branchId: 'b2', branchName: 'Cơ sở chính',
      location: 'Cổng chính', notes: 'Cô Lan',
      accessibilityKnown: true, accessibilityEnabled: true,
      systemHomeOsKnown: true, isDefaultHomeLauncher: true, homeOsProvidedBySibling: true,
      queuedCmdCount: 0,
      loggedInUser: 'tk_tieuhoc_a', config: { username: 'tk_tieuhoc_a', targetUrl: 'https://dontrahs.com', hasPassword: true }
    },
    {
      deviceId: 'box-s1-gate2', key: 'box-s1-gate2', seqNum: 3, shortId: '003', hwBoxId: 'TVB-S1B',
      name: 'BOX-HN-THA-02', deviceName: 'BOX-HN-THA-02', deviceCategory: 'TV_BOX',
      online: true, wsConnected: true, status: 'ok',
      provinceId: 'p1', provinceName: 'Hà Nội', wardId: 'w1', wardName: 'Phường Ba Đình',
      unitSchoolId: 's1', schoolName: 'Trường Tiểu học A', branchId: 'b1', branchName: 'Cơ sở chính',
      location: 'Cổng phụ', notes: 'Thầy Nam',
      accessibilityKnown: true, accessibilityEnabled: true,
      systemHomeOsKnown: true, isDefaultHomeLauncher: true,
      queuedCmdCount: 0,
      loggedInUser: 'tk_rieng_s1', config: { username: 'tk_rieng_s1', targetUrl: 'https://dontrahs.com', hasPassword: true }
    }
  ];
  adm.core.state.overview.devices.splice(0, adm.core.state.overview.devices.length, ...testDevs);
  adm.core.state.selectedDeviceId = 'box-s1';

  new vm.Script(bundles.js, { filename: 'cmis-ux-v585.js' }).runInContext(adm.sandbox);
  const ux = adm.sandbox.window.__CMIS_UX__;
  adm.core.renderAll();
  for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r));

  // Kiểm tra hàm nhận diện giờ cao điểm cổng trường
  assert.strictEqual(adm.core.isPeakSchoolGateHour(new Date(2026, 11, 28, 7, 15, 0)).isPeak, true, '07:15 sáng Thứ Hai phải là giờ cao điểm đón học sinh');
  assert.strictEqual(adm.core.isPeakSchoolGateHour(new Date(2026, 11, 28, 16, 45, 0)).isPeak, true, '16:45 chiều Thứ Hai phải là giờ cao điểm trả học sinh');
  assert.strictEqual(adm.core.isPeakSchoolGateHour(new Date(2026, 11, 28, 10, 30, 0)).isPeak, false, '10:30 trưa không phải giờ cao điểm cổng trường');
  assert.strictEqual(adm.core.isPeakSchoolGateHour(new Date(2026, 11, 27, 7, 15, 0)).isPeak, false, 'Chủ Nhật không bật khóa giờ cao điểm cổng trường');

  // Kiểm tra hàm phát hiện trùng tài khoản trường khác (cùng trường = null, khác trường = báo rõ tên trường!)
  const sameSchConflict = adm.core.findCrossSchoolAccountConflict('tk_tieuhoc_a', 'DONTRA', 's1', 'Trường Tiểu học A', 'box-s1');
  assert.ok(sameSchConflict && sameSchConflict.otherSchools.includes('Trường THCS B'),
    'Box ở Trường A phải thấy Trường THCS B đang dùng trùng tài khoản tk_tieuhoc_a');
  const cleanSameSchoolMultiBox = adm.core.findCrossSchoolAccountConflict('tk_rieng_s1', 'DONTRA', 's1', 'Trường Tiểu học A', 'box-s1');
  assert.strictEqual(cleanSameSchoolMultiBox, null, 'Nhiều Box trong cùng 1 trường dùng chung tài khoản tk_rieng_s1 phải hợp lệ (null)');
  const diffSchoolOnRiengS1 = adm.core.findCrossSchoolAccountConflict('tk_rieng_s1', 'DONTRA', 's2', 'Trường THCS B', 'box-s2');
  assert.ok(diffSchoolOnRiengS1 && diffSchoolOnRiengS1.otherSchools.includes('Trường Tiểu học A'),
    'Trường THCS B nhập tk_rieng_s1 của Trường Tiểu học A phải bị cảnh báo trùng ngay');

  // Kiểm tra Quick Summary Strip hiển thị rõ "2 lệnh" + nút #btnUxStripClearPendingCmds + Lệch giờ + Bộ nhớ còn + bấm Hủy lệnh chờ
  ux.navigate('devices', { devicesSubView: 'CONSOLE' });
  for (let i = 0; i < 4; i++) await new Promise((r) => setImmediate(r));
  const qStrip = adm.doc.getElementById('uxDevQuickSummaryStrip');
  assert.ok(qStrip && qStrip.innerHTML.includes('btnUxStripClearPendingCmds') && qStrip.innerHTML.includes('2 lệnh'),
    'Thanh tóm tắt thiết bị phải hiển thị số lệnh chờ mạng và nút Hủy lệnh chờ (#btnUxStripClearPendingCmds)');
  assert.ok(qStrip.innerHTML.includes('Lệch giờ 15p') && qStrip.innerHTML.includes('Bộ nhớ còn 110 MB'),
    'Thanh tóm tắt thiết bị phải hiển thị nhãn cảnh báo Lệch giờ và Bộ nhớ còn thấp');
  adm.doc.getElementById('btnUxStripClearPendingCmds').click();
  for (let i = 0; i < 3; i++) await new Promise((r) => setImmediate(r));
  assert.ok(adm.calls.api.some((c) => c.method === 'POST' && c.url === '/api/admin/devices/box-s1/clear-pending-commands'),
    'Bấm nút Hủy lệnh chờ phải gọi đúng POST /api/admin/devices/box-s1/clear-pending-commands');

  // Kiểm tra Tab 3 (Cấu hình & OTA) trên box-s2 hiển thị rõ APP CÙNG BOX + cảnh báo trùng tài khoản #uxCfgCrossSchoolAccWarn
  adm.core.state.selectedDeviceId = 'box-s2';
  ux.navigate('devices', { devicesSubView: 'CONSOLE' });
  ux.deviceDetailTab = 'config';
  adm.core.renderAll();
  for (let i = 0; i < 4; i++) await new Promise((r) => setImmediate(r));
  assert.ok(adm.doc.getElementById('uxDevQuickSummaryStrip').innerHTML.includes('ĐÃ CÀI (APP CÙNG BOX)'),
    'Box cài chung 2 app phải hiển thị rõ ĐÃ CÀI (APP CÙNG BOX) ở mục Hệ điều hành TV');
  const inlineWarnEl = adm.doc.getElementById('uxCfgCrossSchoolAccWarn');
  assert.ok(inlineWarnEl && inlineWarnEl.hidden === false && inlineWarnEl.textContent.includes('Trường Tiểu học A'),
    'Tab Cấu hình phải hiển thị ngay cảnh báo trùng tài khoản với Trường Tiểu học A');

  // Kiểm tra hộp thoại nguy hiểm tự chèn khóa xác nhận Giờ cao điểm cổng trường khi rushHourGuard = true
  const dangerPromise = adm.core.openDangerConfirmModal({
    rushHourGuard: true,
    nowDate: new Date(2026, 11, 28, 7, 10, 0),
    title: 'Khởi động lại TV Box cổng chính',
    checks: ['Xác nhận cơ bản']
  });
  const dangerOverlay = adm.doc.getElementById('cmisDangerConfirmOverlay');
  assert.ok(dangerOverlay && dangerOverlay.innerHTML.includes('CẢNH BÁO GIỜ CAO ĐIỂM CỔNG TRƯỜNG'),
    'openDangerConfirmModal phải hiện cảnh báo nổi bật trong giờ cao điểm đón-trả học sinh');
  assert.strictEqual(dangerOverlay.querySelectorAll('[data-danger-chk]').length, 2,
    'Trong giờ cao điểm phải tự động bổ sung ô tích xác nhận thứ 2 chống bấm nhầm');
  adm.doc.getElementById('btnDangerCancelSafe').click();
  const dangerResult = await dangerPromise;
  assert.strictEqual(dangerResult, false);
  console.log('   ✓ Frontend Operational Reliability UX Guards PASS');

  // ── 3. CROSS-REPO ANDROID v3.4.3 VERIFICATION ──
  if (__env.crossRepo('e2e-v585-operational-reliability-guards.js')) {
    console.log('[3/3] Auditing Cross-Repo CardReader v3.4.3 & Paluzz v3.4.3 Operational Hardening...');
    const crVer = fs.readFileSync(path.join(__env.CARDREADER_DIR, 'version.properties'), 'utf8');
    const crCode = Number((crVer.match(/VERSION_CODE=(\d+)/) || [])[1] || 0);
    assert.ok(crCode >= 30403, `CardReader VERSION_CODE (${crCode}) phải >= 30403 (v3.4.3)`);
    const crBridge = fs.readFileSync(path.join(__env.CARDREADER_DIR, 'app/src/main/java/com/example/cardreader/lan/SystemRebootAndBootBridge.kt'), 'utf8');
    const crClient = fs.readFileSync(path.join(__env.CARDREADER_DIR, 'app/src/main/java/com/example/cardreader/lan/CentralServerClient.kt'), 'utf8');
    assert.ok(crBridge.includes('SIBLING_CMIS_HOME_PACKAGE = "com.edusing.chamcongtvbox"') && crBridge.includes('isTrustedCmisHomePackage'),
      'CardReader phải nhận diện gói Home OS anh em com.edusing.chamcongtvbox');
    assert.ok(crClient.includes('"deviceEpochMs"') && crClient.includes('"freeStorageMb"'),
      'CardReader CentralServerClient phải báo cáo deviceEpochMs & freeStorageMb');

    const pzGradle = fs.readFileSync(path.join(__env.PALUZZ_DIR, 'app/build.gradle.kts'), 'utf8');
    const pzCode = Number((pzGradle.match(/versionCode\s*=\s*(\d+)/) || [])[1] || 0);
    assert.ok(pzCode >= 30403, `Paluzz versionCode (${pzCode}) phải >= 30403 (v3.4.3)`);
    const pzQueue = fs.readFileSync(path.join(__env.PALUZZ_DIR, 'app/src/main/java/com/edusing/chamcongtvbox/domain/usecase/PendingCheckInQueue.kt'), 'utf8');
    const pzApi = fs.readFileSync(path.join(__env.PALUZZ_DIR, 'app/src/main/java/com/edusing/chamcongtvbox/data/remote/AttendanceApiClient.kt'), 'utf8');
    const pzHome = fs.readFileSync(path.join(__env.PALUZZ_DIR, 'app/src/main/java/com/edusing/chamcongtvbox/service/TvAutoBootHelper.kt'), 'utf8');
    const pzClient = fs.readFileSync(path.join(__env.PALUZZ_DIR, 'app/src/main/java/com/edusing/chamcongtvbox/service/central/PaluzzCentralClient.kt'), 'utf8');
    assert.ok(pzQueue.includes('MIN_SANE_WALL_CLOCK_MS') && pzQueue.includes('upgradePreNtpTimestampsInDeque'),
      'Paluzz PendingCheckInQueue phải có lớp bảo vệ nhảy đồng hồ RTC 1970 -> NTP');
    assert.ok(pzApi.includes('code == 429 || code == 408'),
      'Paluzz AttendanceApiClient phải giữ lại lượt chấm khi gặp HTTP 429 / 408');
    assert.ok(pzHome.includes('SIBLING_CMIS_HOME_PACKAGE = "com.example.cardreader"') && pzHome.includes('isTrustedCmisHomePackage'),
      'Paluzz TvAutoBootHelper phải nhận diện gói Home OS anh em com.example.cardreader');
    assert.ok(pzClient.includes('"deviceEpochMs"') && pzClient.includes('"freeStorageMb"'),
      'Paluzz PaluzzCentralClient phải báo cáo deviceEpochMs & freeStorageMb');
    console.log('   ✓ Cross-Repo Android v3.4.3 Operational Hardening PASS');
  }

  console.log('\nALL v5.8.5 24/7 OPERATIONAL RELIABILITY GUARD CHECKS PASSED 100%!');
})().catch((err) => {
  console.error('E2E v5.8.5 FAILED:', err);
  process.exit(1);
});
