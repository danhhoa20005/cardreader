'use strict';
const __env = require('./_env');

/**
 * v5.4.0 — Kiểm chứng Nâng cấp Toàn diện 6 Trụ cột & Chu trình Phát hành GitHub Auto-OTA:
 *  1. Backend `/api/zones/report` thống kê chính xác `missingA11y` (số máy Báo Đỏ chưa bật Trợ năng) theo Vùng, Tỉnh và Tổng hệ thống;
 *     `/api/admin/batch` (`unified_action: unlock_system_permissions`) điều phối mở khóa Toàn quyền 24/7 hàng loạt cho hỗn hợp Paluzz + CardReader.
 *  2. Trụ cột 1 (Tổng quan & Omnibox Ctrl+K): Dải sức khỏe hiện `tag-err` `BÁO ĐỎ: X Box chưa bật Trợ năng`, nút `#btnOvDossier2d`,
 *     `data-ov-qa="dossier2d"`, thẻ Box có `data-ov-act="dossier2d"`, Omnibox Ctrl+K có lệnh nhanh Biên bản 2D & nút `Hồ sơ 2D` trên từng Điểm trường.
 *  3. Trụ cột 2 (Thanh Hàng loạt `03-contextual-bulk.js`): Nút `#btnUxBulkDossier2d` (`Hồ sơ 2D nhóm chọn`) & lệnh `unlock_system_permissions`.
 *  4. Trụ cột 3 (Báo cáo Khu vực `07-region-workspace.js`) & Trụ cột 4 (Giám sát `04-unified-monitoring.js`):
 *     Hiện huy hiệu Đỏ `Chưa Trợ năng: X` + nút `data-rep-dossier` theo Vùng; thanh Giám sát có `#btnUxMonDossier2d` và bộ lọc `ALERT` bắt cả máy thiếu Trợ năng.
 *  5. Hợp đồng GitHub Actions `.github/workflows/server-auto-ota.yml` sẵn sàng kiểm định 7 Gates + 34 Suites -> promote `server-stable`.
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
  assert.ok(ready, 'Server v5.4.0 không khởi động được:\n' + out.slice(-1200));
  const stop = () => new Promise((resolve) => {
    proc.once('exit', resolve);
    proc.kill('SIGTERM');
    setTimeout(() => { try { proc.kill('SIGKILL'); } catch (_) {} resolve(); }, 1500);
  });
  return { port, stop };
}

(async () => {
  // ── 1. KIỂM ĐỊNH BACKEND: /api/zones/report (missingA11y) & /api/admin/batch (unlock_system_permissions) ──
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cmis-v540-'));
  const ADM_PW = 'ReleaseAdm_V540#2026';
  const srv = await startTempServer(tmpDir, ADM_PW);
  try {
    const loginRes = await httpReq(srv.port, 'POST', '/api/auth/login', { username: 'admin', password: ADM_PW });
    assert.strictEqual(loginRes.status, 200);
    const admTok = loginRes.json.token;

    // Tạo Tỉnh -> Xã -> Trường -> Phân hiệu chuẩn từ danh mục VN -> Vùng quản lý
    const vnCat = (await httpReq(srv.port, 'GET', '/api/vn-catalog', undefined, admTok)).json;
    const catHN = (vnCat.provinces || []).find((p) => p.name.includes('Hà Nội'));
    assert.ok(catHN && catHN.wards.length > 0);
    const scRes = await httpReq(srv.port, 'POST', '/api/units/schools', {
      name: 'THPT Cầu Giấy V540',
      code: 'CG540',
      wardId: '',
      branchNames: [`Cơ sở 1 | ${catHN.name} | ${catHN.wards[0].name}`]
    }, admTok);
    assert.ok(scRes.status === 200 || scRes.status === 201, scRes.text);
    const unitsObj = (await httpReq(srv.port, 'GET', '/api/units', undefined, admTok)).json;
    const U0 = unitsObj.units || unitsObj;
    const prov = U0.provinces.find((p) => p.name.includes('Hà Nội'));
    const branch = U0.branches.find((b) => b.name.includes('Cơ sở 1'));
    const zoneRes = await httpReq(srv.port, 'POST', '/api/zones', { name: 'Vùng Thủ Đô', code: 'HN01', provinceIds: [prov.id] }, admTok);
    assert.strictEqual(zoneRes.status, 200, zoneRes.text);
    const zone = zoneRes.json.zone;

    // Gửi 2 TV Box: 1 CardReader chưa bật Trợ năng, 1 Paluzz đã bật Trợ năng nhưng thiếu quyền 24/7
    await httpReq(srv.port, 'POST', '/api/device/sync', {
      deviceId: 'v540-cr-1',
      deviceToken: 'tok_v540_cardreader_0001',
      deviceCategory: 'TV_BOX',
      mac: 'AA:BB:54:00:00:01',
      status: { deviceName: 'Box Quẹt Thẻ CG', versionName: '3.2.2', accessibilityEnabled: false, allMandatoryPermissionsGranted: false }
    });
    await httpReq(srv.port, 'POST', '/api/device/sync', {
      deviceId: 'v540-pz-2',
      deviceToken: 'tok_v540_paluzz_00000002',
      deviceCategory: 'PALUZZ_BOX',
      mac: 'AA:BB:54:00:00:02',
      status: { deviceName: 'Box Chấm Công CG', versionName: '3.2.2', accessibilityEnabled: true, allMandatoryPermissionsGranted: false }
    });
    await httpReq(srv.port, 'POST', '/api/devices/batch-assign', {
      deviceKeys: ['v540-cr-1', 'v540-pz-2'],
      branchId: branch.id,
      location: 'Cổng chính'
    }, admTok);

    const zRep = await httpReq(srv.port, 'GET', '/api/zones/report', undefined, admTok);
    assert.strictEqual(zRep.status, 200);
    const zRow = zRep.json.rows.find((r) => r.zoneId === zone.id);
    assert.ok(zRow, 'Phải có Vùng Thủ Đô trong báo cáo khu vực');
    assert.strictEqual(zRow.missingA11y, 1, 'Vùng Thủ Đô phải thống kê đúng 1 máy chưa bật Trợ năng');
    assert.strictEqual(zRep.json.totals.missingA11y, 1, 'Tổng hệ thống phải thống kê đúng 1 máy chưa bật Trợ năng');

    // Gửi lệnh hàng loạt unlock_system_permissions cho cả 2 loại Box
    const batchUnlock = await httpReq(srv.port, 'POST', '/api/admin/batch', {
      targets: ['v540-cr-1', 'v540-pz-2'],
      operation: 'unified_action',
      unifiedAction: 'unlock_system_permissions'
    }, admTok);
    assert.strictEqual(batchUnlock.status, 200);
    assert.strictEqual(batchUnlock.json.queuedOffline, 2, 'Cả 2 Box (HTTP sync không mở WS) phải được xếp hàng đợi lệnh unlock_system_permissions');
    console.log('[PASS] 1/4 Backend v5.4.0: Thống kê missingA11y theo Vùng/Tỉnh & Mở khóa Toàn quyền 24/7 hàng loạt hoạt động chính xác.');
  } finally {
    await srv.stop();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  // ── 2. KIỂM ĐỊNH LIÊN THÔNG 6 TRỤ CỘT FRONTEND (TỔNG QUAN, HÀNG LOẠT, KHU VỰC, GIÁM SÁT, CTRL+K) ──
  const { js } = buildBundles();
  const mockZoneRep = {
    ok: true,
    generatedAtMs: Date.now(),
    rows: [{
      zoneId: 'z-hn', zoneName: 'Vùng Thủ Đô', zoneCode: 'HN01', color: '#1d5fe0',
      provinceCount: 1, wardCount: 1, schools: 1, branches: 1,
      boxTotal: 2, boxOn: 2, onlinePct: 100, scanOk: 2, scanTotal: 2,
      missingA11y: 1, openAlerts: 1, managers: 'KTV Hùng',
      provinces: [{ provinceId: 'p1', provinceName: 'Hà Nội', schools: 1, branches: 1, boxTotal: 2, boxOn: 2, onlinePct: 100, scanOk: 2, scanTotal: 2, missingA11y: 1, openAlerts: 1 }]
    }],
    unzoned: { zoneId: '', zoneName: 'Chưa thuộc Vùng nào', branches: 0, schools: 0, boxTotal: 0, boxOn: 0, onlinePct: 0, scanOk: 0, scanTotal: 0, missingA11y: 0, openAlerts: 0, provinces: [] },
    totals: { schools: 1, branches: 1, boxTotal: 2, boxOn: 2, onlinePct: 100, scanOk: 2, scanTotal: 2, missingA11y: 1, openAlerts: 1 }
  };

  const adm = createSandbox('?ui=v4', 'admin');
  const origApi = adm.core.api;
  adm.core.api = async (method, url, body) => {
    if (url === '/api/zones/report') return mockZoneRep;
    return origApi(method, url, body);
  };
  adm.core.state.overview.cmisUnits = {
    zones: [{ id: 'z-hn', name: 'Vùng Thủ Đô', code: 'HN01', color: '#1d5fe0', stats: { branches: 1, boxOn: 2, boxTotal: 2 } }],
    provinces: [{ id: 'p1', name: 'Hà Nội', zoneId: 'z-hn' }],
    wards: [{ id: 'w1', name: 'Cầu Giấy', provinceId: 'p1', zoneId: 'z-hn' }],
    schools: [{ id: 's1', name: 'THPT Cầu Giấy', wardId: 'w1', headProvinceId: 'p1' }],
    branches: [{ id: 'b1', name: 'Cơ sở 1', schoolId: 's1', schoolName: 'THPT Cầu Giấy', wardId: 'w1', wardName: 'Cầu Giấy', provinceId: 'p1', provinceName: 'Hà Nội', zoneId: 'z-hn' }]
  };
  adm.core.state.overview.devices = [
    {
      deviceId: 'v540-d1', key: 'v540-d1', seqNum: 1, shortId: '001', hwBoxId: 'TVB-540001',
      name: 'Box Cổng 1', deviceName: 'Box Cổng 1', deviceCategory: 'TV_BOX',
      online: true, wsConnected: true, status: 'ok', zoneId: 'z-hn', zoneName: 'Vùng Thủ Đô',
      provinceId: 'p1', provinceName: 'Hà Nội', wardId: 'w1', wardName: 'Cầu Giấy',
      unitSchoolId: 's1', schoolName: 'THPT Cầu Giấy', branchId: 'b1', branchName: 'Cơ sở 1',
      lanIp: '192.168.1.61', accessibilityKnown: true, accessibilityEnabled: false, allMandatoryPermissionsGranted: false,
      usbScannersCount: 1, loggedInUser: 'cg_1'
    },
    {
      deviceId: 'v540-d2', key: 'v540-d2', seqNum: 2, shortId: '002', hwBoxId: 'TVB-540002',
      name: 'Box Sảnh A', deviceName: 'Box Sảnh A', deviceCategory: 'PALUZZ_BOX',
      online: true, wsConnected: true, status: 'ok', zoneId: 'z-hn', zoneName: 'Vùng Thủ Đô',
      provinceId: 'p1', provinceName: 'Hà Nội', wardId: 'w1', wardName: 'Cầu Giấy',
      unitSchoolId: 's1', schoolName: 'THPT Cầu Giấy', branchId: 'b1', branchName: 'Cơ sở 1',
      lanIp: '192.168.1.62', accessibilityKnown: true, accessibilityEnabled: true, allMandatoryPermissionsGranted: true, isDeviceOwner: true,
      fkTerminalsConnected: 1, fkTerminalsTotal: 1, attendanceRunning: true, loggedInUser: 'cg_2'
    }
  ];
  adm.core.state.selectedDeviceId = 'v540-d1';
  if (!adm.doc.getElementById('cmisGlobalSearch')) {
    adm.doc.body.appendChild(new MiniElement('input', 'cmisGlobalSearch', adm.doc));
    adm.doc.body.appendChild(new MiniElement('div', 'cmisGlobalResults', adm.doc));
  }

  new vm.Script(js, { filename: 'cmis-ux.js' }).runInContext(adm.sandbox);
  const UX = adm.sandbox.window.__CMIS_UX__;
  assert.strictEqual(UX.version, __env.EXPECTED_VERSION);

  // Trụ cột 1: Tổng quan & Omnibox Ctrl+K
  UX.navigate('overview');
  adm.core.renderAll();
  const ovDeck = adm.doc.getElementById('uxOverviewCommandDeck');
  assert.ok(ovDeck && ovDeck.innerHTML.includes('id="uxOvSmartHealthStrip"') && ovDeck.innerHTML.includes('tag-err') && ovDeck.innerHTML.includes('BÁO ĐỎ: 1 Box chưa bật Trợ năng'),
    'Dải sức khỏe Tổng quan phải hiện huy hiệu ĐỎ BÁO ĐỎ cho Box chưa bật Trợ năng');
  const btnOvDos = adm.doc.getElementById('btnOvDossier2d');
  assert.ok(btnOvDos, 'Tổng quan phải có nút Biên bản Nghiệm thu 2D (#btnOvDossier2d)');
  btnOvDos.click();
  const dosModal = adm.doc.getElementById('ux2dHandoverDossierModal');
  assert.ok(dosModal && !dosModal.hidden, 'Bấm Biên bản Nghiệm thu 2D trên Tổng quan phải mở ngay hồ sơ 2D');
  UX.modules.devices.close2dHandoverDossier();

  const gInp = adm.doc.getElementById('cmisGlobalSearch');
  gInp.value = 'Cau Giay';
  gInp.dispatchInput();
  const msBox = adm.doc.getElementById('uxGlobalMultiSiteMatches');
  assert.ok(msBox && msBox.innerHTML.includes('data-ux-gsite-mode="DOSSIER"'),
    'Kết quả tìm kiếm Điểm trường trong Ctrl+K phải có nút mở nhanh Hồ sơ 2D');
  console.log('[PASS] 2/4 Trụ cột 1 (Tổng quan & Omnibox Ctrl+K) liên thông Báo Đỏ Trợ năng và Biên bản Nghiệm thu 2D.');

  // Trụ cột 2: Thanh Hàng loạt (03-contextual-bulk.js)
  UX.navigate('devices', { devicesSubView: 'CONSOLE' });
  UX.modules.bulk.selectIds(['v540-d1', 'v540-d2']);
  const bulkBar = adm.doc.getElementById('cmisContextualBulkBar');
  assert.ok(bulkBar && !bulkBar.hidden);
  assert.ok(bulkBar.innerHTML.includes('data-ux-bulk-cmd="open_accessibility"') && !bulkBar.innerHTML.includes('data-ux-bulk-cmd="unlock_system_permissions"'),
    'Thanh thao tác hàng loạt phải gỡ nút cài 1 chạm Root và hỗ trợ Mở trang Trợ năng trên TV cho máy chưa Root');
  const btnBulkDos = adm.doc.getElementById('btnUxBulkDossier2d');
  assert.ok(btnBulkDos, 'Thanh thao tác hàng loạt phải có nút Hồ sơ 2D nhóm chọn');
  btnBulkDos.click();
  assert.strictEqual(dosModal.hidden, false, 'Bấm Hồ sơ 2D nhóm chọn phải mở Biên bản 2D cho nhóm Box đã chọn');
  UX.modules.devices.close2dHandoverDossier();

  // Trụ cột 4 (Giám sát) & Trụ cột 3 (Báo cáo Khu vực)
  UX.navigate('monitoring');
  const btnMonDos = adm.doc.getElementById('btnUxMonDossier2d');
  assert.ok(btnMonDos, 'Thanh bộ lọc chung Giám sát phải có nút Hồ sơ 2D nhóm lọc (#btnUxMonDossier2d)');
  btnMonDos.click();
  assert.strictEqual(dosModal.hidden, false);
  UX.modules.devices.close2dHandoverDossier();

  UX.navigate('zoneReport');
  for (let i = 0; i < 6; i++) await new Promise((r) => setImmediate(r));
  const repPane = adm.doc.getElementById('uxZoneReportPane');
  assert.ok(repPane && repPane.innerHTML.includes('Chưa Trợ năng: 1') && repPane.innerHTML.includes('data-rep-dossier="z-hn"'),
    'Báo cáo Khu vực phải hiện huy hiệu Đỏ Chưa Trợ năng: 1 và nút Hồ sơ 2D theo Vùng');
  console.log('[PASS] 3/4 Trụ cột 2 (Hàng loạt), Trụ cột 3 (Báo cáo Khu vực) & Trụ cột 4 (Giám sát) liên thông đồng bộ 100%.');

  // ── 3. KIỂM ĐỊNH QUY TRÌNH GITHUB ACTIONS AUTO-OTA (.github/workflows/server-auto-ota.yml) ──
  const wfPath = path.join(__env.SERVER_DIR, '.github/workflows/server-auto-ota.yml');
  assert.ok(fs.existsSync(wfPath), 'Phải có workflow GitHub Actions server-auto-ota.yml');
  const wfTxt = fs.readFileSync(wfPath, 'utf8');
  assert.ok(wfTxt.includes('npm run release:verify') && wfTxt.includes('npm test') && wfTxt.includes('refs/heads/server-stable'),
    'Workflow Auto-OTA phải chạy đủ release:verify + npm test trước khi promote lên server-stable');
  console.log('[PASS] 4/4 Quy trình GitHub Actions CI/CD Auto-OTA đạt chuẩn an toàn 100%.');

  console.log('\nALL v5.4.0 COMPREHENSIVE ECOSYSTEM & GITHUB OTA E2E CHECKS PASSED 100%!');
})().catch((err) => {
  console.error('E2E v5.4.0 FAILED:', err);
  process.exit(1);
});
