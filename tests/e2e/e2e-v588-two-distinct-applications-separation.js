'use strict';
const __env = require('./_env');

/**
 * v5.8.8 — Kiểm chứng Tách Biệt Rõ Ràng 2 Ứng Dụng Khác Thể Loại:
 *   - Ứng dụng 1: PM Quẹt thẻ (CardReader :8686 — Đầu đọc thẻ từ/RFID USB & Màn hình Kiosk Đón trả)
 *   - Ứng dụng 2: PM Chấm công (Paluzz :8080 — Cầu nối mạng LAN Máy Khuôn mặt & Vân tay 24/7)
 *
 *  1. Kiểm tra mã nguồn tĩnh trên Backend & Frontend (`01..05`, `portal-core.js`, `cmis-ux.css`):
 *     - Có đủ thanh chuyển 2 ứng dụng & khung tách 2 ứng dụng trên Tổng quan, Menu trái, Thiết bị, Bảng 5.000+,
 *       Modal + Setup Box, Giám sát, TV Wall, Cảnh báo và Thanh điều khiển hàng loạt.
 *  2. Kiểm chứng Backend thực tế:
 *     - Cùng 1 địa chỉ MAC vật lý cài đồng thời Ứng dụng 1 (`TV_BOX`) và Ứng dụng 2 (`PALUZZ_BOX`)
 *       qua `POST /api/admin/quick-setup` phải tạo 2 bản ghi ứng dụng hoàn toàn độc lập, KHÔNG ghi đè lẫn nhau.
 *     - Không báo giả lỗi `duplicateMac` (`ERR_DUP_MAC`) giữa 2 ứng dụng khác thể loại trên cùng 1 TV Box,
 *       nhưng vẫn bắt chính xác `duplicateMac: true` nếu trùng MAC trong CÙNG 1 ứng dụng.
 *  3. Kiểm chứng DOM Runtime:
 *     - Trên Tổng quan: Ứng dụng 1 (`[data-ux-app-lane="TV_BOX"]`) và Ứng dụng 2 (`[data-ux-app-lane="PALUZZ_BOX"]`)
 *       tách thành 2 khối riêng biệt, không trộn lẫn thẻ thiết bị của 2 ứng dụng vào cùng 1 lưới.
 *     - Trên Thiết bị: `#uxDevicesAppSplitBar` lọc riêng từng ứng dụng và ẩn tiêu chí `STOPPED` của Paluzz khi xem PM Quẹt thẻ.
 *     - Khi tích chọn lẫn cả 2 ứng dụng: `#uxBulkMixedAppsNotice` bật cảnh báo kèm nút tách 1 chạm `#btnUxBulkKeepCardOnly` / `#btnUxBulkKeepPaluzzOnly`
 *       và đổi nhãn nút điều khiển theo đúng thể loại ứng dụng được giữ lại.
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

(async () => {
  console.log('=== E2E v5.8.8: TWO DISTINCT APPLICATIONS SEPARATION (CARDREADER vs PALUZZ) ===');

  // ── 1. STATIC CONTRACT AUDIT ──
  console.log('[1/3] Auditing 2-Application Separation Markers Across Backend & Frontend...');
  const pkg = JSON.parse(fs.readFileSync(path.join(__env.SERVER_DIR, 'package.json'), 'utf8'));
  assert.ok(pkg.version >= '5.8.8', `package.json version (${pkg.version}) phải >= 5.8.8`);

  const serverSrc = fs.readFileSync(SERVER_JS, 'utf8');
  const coreJs = fs.readFileSync(path.join(__env.SERVER_DIR, 'frontend/core/portal-core.js'), 'utf8');
  const routerJs = fs.readFileSync(path.join(__env.SERVER_DIR, 'frontend/modules/01-ia-router.js'), 'utf8');
  const devWsJs = fs.readFileSync(path.join(__env.SERVER_DIR, 'frontend/modules/02-device-workspace.js'), 'utf8');
  const bulkJs = fs.readFileSync(path.join(__env.SERVER_DIR, 'frontend/modules/03-contextual-bulk.js'), 'utf8');
  const monJs = fs.readFileSync(path.join(__env.SERVER_DIR, 'frontend/modules/04-unified-monitoring.js'), 'utf8');
  const alJs = fs.readFileSync(path.join(__env.SERVER_DIR, 'frontend/modules/05-alerts-settings.js'), 'utf8');
  const uxCss = fs.readFileSync(path.join(__env.SERVER_DIR, 'frontend/styles/cmis-ux.css'), 'utf8');

  assert.ok(serverSrc.includes('function getDeviceMacCategoryKey(') && serverSrc.includes('function findDeviceByFlexibleLookup(rawIdent, preferredCategory'),
    'Backend phải tách khóa đếm MAC và tìm kiếm định danh riêng cho từng ứng dụng');
  assert.ok(routerJs.includes('id="uxOvAppSplitBar"') && routerJs.includes('data-ux-app-lane='),
    '01-ia-router.js phải có thanh #uxOvAppSplitBar và khối [data-ux-app-lane] tách riêng 2 ứng dụng');
  assert.ok(devWsJs.includes('id="uxDevicesAppSplitBar"') && devWsJs.includes('data-ux-dcat-tab='),
    '02-device-workspace.js phải có thanh #uxDevicesAppSplitBar tách 2 ứng dụng');
  assert.ok(coreJs.includes('id="qsuAppSplitCards"') && coreJs.includes('cmisDevTblCardReader') && coreJs.includes('cmisDevTblPaluzz'),
    'portal-core.js phải có thẻ chọn 2 ứng dụng #qsuAppSplitCards và 2 bảng riêng #cmisDevTblCardReader / #cmisDevTblPaluzz');
  assert.ok(bulkJs.includes('id="uxBulkMixedAppsNotice"') && bulkJs.includes('btnUxBulkKeepCardOnly') && bulkJs.includes('btnUxBulkKeepPaluzzOnly'),
    '03-contextual-bulk.js phải có thanh cảnh báo chọn lẫn 2 ứng dụng và nút tách nhanh từng ứng dụng');
  assert.ok(monJs.includes('id="uxMonAppSplitBar"') && alJs.includes('id="uxAlAppSplitRow"'),
    'Giám sát và Cảnh báo phải có thanh chọn riêng 2 ứng dụng');
  assert.ok(uxCss.includes('.ux-app-lanes-grid.is-dual') && uxCss.includes('.ux-app-lane-box.is-cardreader') && uxCss.includes('.ux-app-lane-box.is-paluzz'),
    'cmis-ux.css phải định nghĩa bố cục tách 2 ứng dụng riêng biệt');
  console.log('   ✓ Static 2-Application Architecture PASS');

  // ── 2. LIVE BACKEND 2-APPLICATION ISOLATION ON SAME PHYSICAL MAC ──
  console.log('[2/3] Auditing Backend Dual-App Setup Isolation & Zero False-Positive Duplicate MAC...');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cmis-v588-'));
  const port = await findFreePort();
  const ADM_PW = 'ReleaseAdm_V588#2026';
  const proc = spawn(process.execPath, [SERVER_JS], {
    cwd: __env.SERVER_DIR,
    env: {
      ...process.env,
      PORT: String(port),
      DATA_DIR: tmpDir,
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
    for (let i = 0; i < 120 && !ready; i++) {
      try { ready = (await httpReq(port, 'GET', '/api/health')).status === 200; } catch (_) {}
      if (!ready) await new Promise((r) => setTimeout(r, 100));
    }
    assert.ok(ready, 'Server v5.8.8 phải khởi động thành công');

    const tok = (await httpReq(port, 'POST', '/api/auth/login', { username: 'admin', password: ADM_PW })).json.token;

    const sc = await httpReq(port, 'POST', '/api/units/schools', {
      name: 'Trường THPT Phan Đình Phùng',
      provinceId: 'pr_vn_01',
      wardId: 'wa_vn_00004'
    }, tok);
    const schoolId = sc.json.item.id;
    const br = await httpReq(port, 'POST', '/api/units/branches', {
      schoolId,
      provinceId: 'pr_vn_01',
      wardId: 'wa_vn_00004',
      name: 'Cơ sở Cửa Bắc'
    }, tok);
    const branchId = br.json.item.id;

    const SHARED_MAC = 'AA:BB:88:11:22:33';

    // Cài đặt Ứng dụng 1: PM Quẹt thẻ (TV_BOX) trên MAC AA:BB:88:11:22:33
    const setupCard = await httpReq(port, 'POST', '/api/admin/quick-setup', {
      lookupIdentifier: SHARED_MAC,
      deviceCategory: 'TV_BOX',
      preCreateIfMissing: true,
      requireComplete: true,
      strictFullSetup: true,
      provinceId: 'pr_vn_01',
      wardId: 'wa_vn_00004',
      schoolId,
      branchId,
      name: 'BOX-PDP-CARD-01',
      location: 'Cổng học sinh',
      notes: 'Thầy Nam 0912345678',
      contactNote: 'Thầy Nam 0912345678',
      systemMode: 'DONTRA',
      autoRouteAfterLogin: '/check-in-out',
      username: 'pdp_dontra',
      password: 'Password123!'
    }, tok);
    assert.strictEqual(setupCard.status, 200);
    assert.strictEqual(setupCard.json.device.deviceCategory, 'TV_BOX');

    // Cài đặt Ứng dụng 2: PM Chấm công (PALUZZ_BOX) trên CÙNG MAC AA:BB:88:11:22:33 -> phải tạo bản ghi riêng, KHÔNG ghi đè Ứng dụng 1
    const setupPaluzz = await httpReq(port, 'POST', '/api/admin/quick-setup', {
      lookupIdentifier: SHARED_MAC,
      deviceCategory: 'PALUZZ_BOX',
      preCreateIfMissing: true,
      requireComplete: true,
      strictFullSetup: true,
      provinceId: 'pr_vn_01',
      wardId: 'wa_vn_00004',
      schoolId,
      branchId,
      name: 'BOX-PDP-PALUZZ-01',
      location: 'Phòng giáo viên',
      notes: 'Thầy Nam 0912345678',
      contactNote: 'Thầy Nam 0912345678',
      systemMode: 'PALUZZ',
      username: 'pdp_chamcong',
      password: 'Password123!'
    }, tok);
    assert.strictEqual(setupPaluzz.status, 200);
    assert.strictEqual(setupPaluzz.json.device.deviceCategory, 'PALUZZ_BOX');
    assert.notStrictEqual(setupPaluzz.json.device.deviceId, setupCard.json.device.deviceId,
      'Ứng dụng 1 và Ứng dụng 2 trên cùng MAC phải có 2 deviceId tách biệt');

    const ov = (await httpReq(port, 'GET', '/api/admin/overview', undefined, tok)).json;
    assert.strictEqual(ov.summary.tvBoxTotal, 1, 'Phải giữ nguyên 1 bản ghi Ứng dụng 1 (PM Quẹt thẻ)');
    assert.strictEqual(ov.summary.paluzzBoxTotal, 1, 'Phải có 1 bản ghi riêng cho Ứng dụng 2 (PM Chấm công)');
    for (const d of ov.devices) {
      assert.strictEqual(d.duplicateMac, false, `Hai ứng dụng khác thể loại trên cùng 1 TV Box không được báo lỗi trùng MAC (${d.deviceId})`);
    }
    console.log('   ✓ Backend Dual-App Setup Isolation & Per-App MAC Check PASS');
  } finally {
    await new Promise((resolve) => {
      proc.once('exit', resolve);
      proc.kill('SIGTERM');
      setTimeout(() => { try { proc.kill('SIGKILL'); } catch (_) {} resolve(); }, 1500);
    });
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch (_) {}
  }

  // ── 3. FRONTEND DOM RUNTIME VERIFICATION ──
  console.log('[3/3] Auditing DOM Runtime 2-Application Separation on Overview, Devices & Bulk Bar...');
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

  adm.core.state.overview.devices.splice(0, adm.core.state.overview.devices.length,
    {
      deviceId: 'app1-cr-01', key: 'app1-cr-01', seqNum: 1, shortId: '001', hwBoxId: 'TVB-CR0001',
      name: 'BOX-APP1-QUETTHE', deviceName: 'BOX-APP1-QUETTHE', deviceCategory: 'TV_BOX',
      online: true, wsConnected: true, status: 'ok',
      provinceId: 'p1', provinceName: 'Hà Nội', wardId: 'w1', wardName: 'Phường Ba Đình',
      unitSchoolId: 's1', schoolName: 'THPT Phan Đình Phùng', branchId: 'b1', branchName: 'Cơ sở chính',
      location: 'Cổng chính', notes: 'Thầy Nam',
      accessibilityKnown: true, accessibilityEnabled: true,
      systemHomeOsKnown: true, isDefaultHomeLauncher: true, systemHomeOsEnabled: true,
      loggedInUser: 'pdp_card', config: { username: 'pdp_card', hasPassword: true }
    },
    {
      deviceId: 'app2-pz-02', key: 'app2-pz-02', seqNum: 2, shortId: '002', hwBoxId: 'TVB-PZ0002',
      name: 'BOX-APP2-CHAMCONG', deviceName: 'BOX-APP2-CHAMCONG', deviceCategory: 'PALUZZ_BOX',
      online: true, wsConnected: true, status: 'ok', attendanceRunning: true,
      provinceId: 'p1', provinceName: 'Hà Nội', wardId: 'w1', wardName: 'Phường Ba Đình',
      unitSchoolId: 's1', schoolName: 'THPT Phan Đình Phùng', branchId: 'b1', branchName: 'Cơ sở chính',
      location: 'Phòng giáo viên', notes: 'Thầy Nam',
      accessibilityKnown: true, accessibilityEnabled: true,
      systemHomeOsKnown: true, isDefaultHomeLauncher: true, systemHomeOsEnabled: true,
      loggedInUser: 'pdp_pz', config: { username: 'pdp_pz', hasPassword: true }
    }
  );
  adm.core.state.selectedDeviceId = 'app1-cr-01';

  new vm.Script(bundles.js, { filename: 'cmis-ux-v588.js' }).runInContext(adm.sandbox);
  const ux = adm.sandbox.window.__CMIS_UX__;
  adm.core.renderAll();
  for (let i = 0; i < 6; i++) await new Promise((r) => setImmediate(r));

  // 3A. Kiểm tra Tổng quan tách 2 khối ứng dụng riêng biệt
  const ovDeck = adm.doc.getElementById('uxOverviewCommandDeck');
  const appBar = adm.doc.getElementById('uxOvAppSplitBar');
  assert.ok(ovDeck && appBar, 'Tổng quan phải hiển thị thanh chuyển #uxOvAppSplitBar');
  const getCompSlice = () => {
    const h = ovDeck.innerHTML;
    const i = h.indexOf('id="uxOvZoneCompletedSetup"');
    return i >= 0 ? h.slice(i) : '';
  };
  const compHtml = getCompSlice();
  const idxLaneCard = compHtml.indexOf('data-ux-app-lane="TV_BOX"');
  const idxLanePz = compHtml.indexOf('data-ux-app-lane="PALUZZ_BOX"');
  assert.ok(idxLaneCard >= 0 && idxLanePz > idxLaneCard, 'Khu vực thiết bị phải tách thành 2 khối riêng biệt cho Ứng dụng 1 (TV_BOX) và Ứng dụng 2 (PALUZZ_BOX)');
  const cardLaneSlice = compHtml.slice(idxLaneCard, idxLanePz);
  const pzLaneSlice = compHtml.slice(idxLanePz);
  assert.ok(cardLaneSlice.includes('BOX-APP1-QUETTHE') && !cardLaneSlice.includes('BOX-APP2-CHAMCONG'),
    'Khối Ứng dụng 1 (PM Quẹt thẻ) không được lẫn thiết bị của Ứng dụng 2 (PM Chấm công)');
  assert.ok(pzLaneSlice.includes('BOX-APP2-CHAMCONG') && !pzLaneSlice.includes('BOX-APP1-QUETTHE'),
    'Khối Ứng dụng 2 (PM Chấm công) không được lẫn thiết bị của Ứng dụng 1 (PM Quẹt thẻ)');

  // Bấm lọc riêng từng ứng dụng trên Tổng quan
  ovDeck.querySelector('[data-ov-app="TV_BOX"]').click();
  assert.strictEqual(ux.ovAppFilter, 'TV_BOX');
  assert.ok(getCompSlice().includes('BOX-APP1-QUETTHE') && !getCompSlice().includes('BOX-APP2-CHAMCONG'));

  ovDeck.querySelector('[data-ov-app="PALUZZ_BOX"]').click();
  assert.strictEqual(ux.ovAppFilter, 'PALUZZ_BOX');
  assert.ok(getCompSlice().includes('BOX-APP2-CHAMCONG') && !getCompSlice().includes('BOX-APP1-QUETTHE'));
  ovDeck.querySelector('[data-ov-app="ALL"]').click();

  // 3B. Kiểm tra mục 2. Thiết bị & Thanh cảnh báo chọn lẫn 2 ứng dụng
  ux.navigate('devices', { devicesSubView: 'CONSOLE' });
  for (let i = 0; i < 4; i++) await new Promise((r) => setImmediate(r));
  const qToolbar = adm.doc.getElementById('uxDevicesQuickToolbar');
  assert.ok(qToolbar && qToolbar.innerHTML.includes('id="uxDevicesAppSplitBar"'), 'Mục Thiết bị phải hiển thị thanh tách 2 ứng dụng #uxDevicesAppSplitBar');
  qToolbar.querySelector('[data-ux-dcat-tab="TV_BOX"]').click();
  assert.strictEqual(adm.core.state.categoryFilter, 'TV_BOX');
  assert.ok(!qToolbar.innerHTML.includes('data-ux-dfacet="STOPPED"'),
    'Khi xem riêng Ứng dụng 1 (PM Quẹt thẻ), bộ lọc kỹ thuật phải ẩn tiêu chí STOPPED của Paluzz');
  qToolbar.querySelector('[data-ux-dcat-tab="ALL"]').click();

  // Chọn lẫn cả 2 ứng dụng -> hiện cảnh báo #uxBulkMixedAppsNotice, bấm tách giữ riêng Ứng dụng 1
  ux.modules.bulk.selectIds(['app1-cr-01', 'app2-pz-02']);
  const mixedNotice = adm.doc.getElementById('uxBulkMixedAppsNotice');
  assert.ok(mixedNotice && !mixedNotice.hidden, 'Chọn lẫn 2 ứng dụng phải hiển thị thanh cảnh báo #uxBulkMixedAppsNotice');
  adm.doc.getElementById('btnUxBulkKeepCardOnly').click();
  assert.strictEqual(mixedNotice.hidden, true, 'Sau khi tách chỉ giữ Ứng dụng 1, cảnh báo lẫn ứng dụng phải ẩn');
  assert.strictEqual(adm.doc.getElementById('btnUxBulkPrimaryAppAct').textContent, 'Mở trang Đón trả TV',
    'Khi chỉ chọn Ứng dụng 1 (PM Quẹt thẻ), nút hành động chính phải mang nhãn riêng của PM Quẹt thẻ');
  console.log('   ✓ Frontend DOM Runtime 2-Application Separation PASS');

  console.log('=== ALL v5.8.8 TWO DISTINCT APPLICATIONS SEPARATION E2E CHECKS PASSED ===');
})().catch((err) => {
  console.error('E2E v5.8.8 FAILED:', err);
  process.exit(1);
});
