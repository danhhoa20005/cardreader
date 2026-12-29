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
 * E2E v6.0.9 + Android TV Box v3.5.5 (Allwinner HL2.0 Z3 Android 15):
 *  1. Giao diện tối giản 2 cột vừa khít màn hình Laptop (Quản lý thiết bị & Gán & Setup từng Box),
 *     tách rõ Menu Chức Năng 3 ngăn (1. Màn hình TV & Vận hành chính | 2. Trang TV / Máy chấm LAN & D-Pad | 3. Quyền TV Box, Tài khoản & Bảo trì),
 *     ẩn triệt để #uxDevicesSitesMatrixWrap ở chế độ CONSOLE và loại bỏ 4 mục tài liệu tĩnh gây nhiễu.
 *  2. Tương phản cao rõ rệt: Máy đang chạy = Viền xanh sáng (.is-box-running #16a34a/#22c55e) · Máy không chạy = Nền tối + Viền đỏ sáng (.is-box-stopped #ff4d4f).
 *  3. Sửa dứt điểm lỗi khung màn hình TV đen trên Web Tổng (bỏ chặn cứng mainTab !== 'fleet', tự chụp singleShot khi chọn Box Online,
 *     hàng đợi _pendingShotRefetch chống mất gói screenshot_ready, Lightbox preload 0 lỗi 404 + cmis:screenshot-ready).
 *  4. Tối ưu chuẩn phần cứng TV Box HL2.0 Z3 (không có quyền Tối ưu Pin): Khóa khởi động lại chỉ kiểm tra 2 điều kiện thực tế (Trợ năng + Màn hình chính).
 *  5. Bổ sung cơ chế Xóa Trường / Xóa Phân hiệu tạo sai (DELETE /api/units/schools|branches/:id?cascade=1) tự động chuyển TV Box về Chờ gán an toàn.
 *  6. Kiểm chứng xuyên repo CardReader & Paluzz v3.5.5 (30505): canTakeScreenshot="true", takeScreenshot API 30+ + PixelCopy GPU Surface.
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

function httpReq(port, method, reqPath, bodyObj, token) {
  return new Promise((resolve, reject) => {
    const body = bodyObj ? Buffer.from(JSON.stringify(bodyObj), 'utf8') : null;
    const headers = {};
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
  console.log('=== CMIS v6.0.9 + TV Box v3.5.5 E2E: 2-Column Functional Menu Cockpit, High-Contrast Borders, Live TV Screen & Unit Delete ===');

  // 1. Kiểm chứng cấu trúc HTML / JS / CSS Mục 40
  const html = fs.readFileSync(INDEX_HTML, 'utf8');
  const coreJs = fs.readFileSync(CORE_JS, 'utf8');
  const routerJs = fs.readFileSync(ROUTER_JS, 'utf8');
  const devWsJs = fs.readFileSync(DEV_WS_JS, 'utf8');
  const uxCss = fs.readFileSync(UX_CSS, 'utf8');

  for (const token of [
    'id="uxTvFuncMenuBar"',
    'id="uxCcFuncMenuBar"',
    'data-tv-fmenu="live"',
    'data-tv-fmenu="remote"',
    'data-tv-fmenu="system"',
    'data-cc-fmenu="live"',
    'data-cc-fmenu="remote"',
    'data-cc-fmenu="system"',
    'class="ux-cockpit-2col"',
    'class="ux-primary-5btns"',
    'id="uxInlineTvRemote"',
    'id="uxInlineCcRemote"',
    'class="ux-remote-dpad-compact"',
    'data-rscroll="-360"',
    'data-cc-rscroll="-1"',
    'data-remote-kbd-scope="tv"'
  ]) {
    assert.ok(html.includes(token), `index.html thiếu cấu trúc Menu Chức Năng 2 cột & Remote TV v6.0.9: ${token}`);
  }
  assert.ok(coreJs.includes('scheduleSilentSingleShotAfterCommand') && coreJs.includes('sendCommandToDeviceId') && routerJs.includes('uxTvLbRemoteStrip'),
    'Remote TV Lên/Xuống phải hỗ trợ cả bàn điều khiển chính, bàn phím máy tính ↑↓←→, popup Xem màn TV và tự chụp làm mới khung hình');

  for (const cssToken of [
    'html.cmis-ux-v4[data-ux-dev-subview="CONSOLE"] #uxDevicesSitesMatrixWrap',
    'html.cmis-ux-v4 #uxDevVisualPipeline',
    'html.cmis-ux-v4 #archDiagShell',
    'html.cmis-ux-v4 .ux-sites-2d-bar',
    'html.cmis-ux-v4 #btnUtOpenWiringIllu',
    'html.cmis-ux-v4 #btnUxSitesBatchDossier2d',
    'grid-template-columns: 300px minmax(0, 1fr) !important;',
    'html.cmis-ux-v4 .dev-item.is-box-running',
    'border: 2px solid #15803d !important;',
    'html.cmis-ux-v4 .dev-item.is-box-stopped',
    'background: linear-gradient(180deg, #fffafa 0%, #ffe4e6 100%) !important;',
    'border: 2px solid #dc2626 !important;'
  ]) {
    assert.ok(uxCss.includes(cssToken), `cmis-ux.css thiếu quy tắc giao diện sáng chuẩn WCAG AAA v6.0.9: ${cssToken}`);
  }
  assert.ok(!uxCss.includes('#1b1721'), 'Giao diện nền sáng không được chứa thẻ màu đen #1b1721 gây chói/lệch nền trắng');

  // Kiểm toán toán học chuẩn WCAG 2.2 AAA (>= 7.0:1 cho chữ thường, >= 3.0:1 cho viền trạng thái & nút bấm) trên giao diện Sáng mặc định
  const hexLum = (hex) => {
    const h = hex.replace('#', '');
    const [r, g, b] = [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4)));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const wcagRatio = (fg, bg) => {
    const l1 = hexLum(fg), l2 = hexLum(bg);
    return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
  };
  const aaaTextPairs = [
    ['--text (#0f172a) trên --surface (#ffffff)', '#0f172a', '#ffffff'],
    ['--text-muted (#334155) trên --surface (#ffffff)', '#334155', '#ffffff'],
    ['--text-muted (#334155) trên --surface-2 (#f1f5f9)', '#334155', '#f1f5f9'],
    ['Chữ trắng (#ffffff) trên --primary AAA (#1a47b8)', '#ffffff', '#1a47b8'],
    ['Chữ trắng (#ffffff) trên --danger AAA (#a81818)', '#ffffff', '#a81818'],
    ['--ok-text (#0f5132) trên --ok-bg (#ecfdf5)', '#0f5132', '#ecfdf5'],
    ['--warn-text (#78350f) trên --warn-bg (#fffbeb)', '#78350f', '#fffbeb'],
    ['--err-text (#881337) trên --err-bg (#fff1f2)', '#881337', '#fff1f2'],
    ['--info-text (#0c4a6e) trên --info-bg (#f0f9ff)', '#0c4a6e', '#f0f9ff'],
    ['Tiêu đề thẻ Box Đang chạy (#0f172a) trên nền #f0fdf4', '#0f172a', '#f0fdf4'],
    ['Phụ đề thẻ Box Đang chạy (#1e293b) trên nền #f0fdf4', '#1e293b', '#f0fdf4'],
    ['Huy hiệu ID Đang chạy (#14532d) trên nền #dcfce7', '#14532d', '#dcfce7'],
    ['Tiêu đề thẻ Box Không chạy (#450a0a) trên nền #ffe4e6', '#450a0a', '#ffe4e6'],
    ['Phụ đề thẻ Box Không chạy (#7f1d1d) trên nền #ffe4e6', '#7f1d1d', '#ffe4e6'],
    ['Huy hiệu ID Không chạy (#7f1d1d) trên nền #fee2e2', '#7f1d1d', '#fee2e2'],
    ['Nhãn PM Quẹt thẻ (#1e3a8a) trên nền #dbeafe', '#1e3a8a', '#dbeafe'],
    ['Nhãn PM Chấm công (#064e3b) trên nền #d1fae5', '#064e3b', '#d1fae5']
  ];
  for (const [lbl, fg, bg] of aaaTextPairs) {
    const r = wcagRatio(fg, bg);
    assert.ok(r >= 7.0, `Vi phạm chuẩn tương phản chữ WCAG 2.2 AAA (>= 7.0:1) tại [${lbl}]: chỉ đạt ${r.toFixed(2)}:1`);
  }
  const aaaBorderPairs = [
    ['Viền thẻ Đang chạy (#15803d) trên nền trắng (#ffffff)', '#15803d', '#ffffff'],
    ['Viền thẻ Không chạy (#dc2626) trên nền trắng (#ffffff)', '#dc2626', '#ffffff'],
    ['Viền nút điều khiển (#64748b) trên nền trắng (#ffffff)', '#64748b', '#ffffff']
  ];
  for (const [lbl, fg, bg] of aaaBorderPairs) {
    const r = wcagRatio(fg, bg);
    assert.ok(r >= 3.0, `Vi phạm chuẩn tương phản viền UI WCAG 2.2 (>= 3.0:1) tại [${lbl}]: chỉ đạt ${r.toFixed(2)}:1`);
  }

  assert.ok(!coreJs.includes("state.mainTab !== 'fleet' || !state.selectedDeviceId"),
    'fetchLiveScreenshot không được chặn cứng state.mainTab !== fleet');
  assert.ok(coreJs.includes('isSelectedPreviewVisibleInDom()') && coreJs.includes('triggerAutoSingleShotOnSelect') && coreJs.includes('cmis:screenshot-ready'),
    'portal-core.js phải tự chụp singleShot khi chọn Box Online và phát sự kiện cmis:screenshot-ready');
  assert.ok(!devWsJs.includes('liveScreenEnabled'),
    '02-device-workspace.js không được còn lỗi gõ nhầm liveScreenEnabled');
  assert.ok(routerJs.includes('[700, 1600, 3000]') && routerJs.includes('tryLoadLightboxImage'),
    'openLiveTvLightboxModal phải preload ảnh chống 404 lúc 0ms và tự poll ở 700/1600/3000ms');
  assert.ok(coreJs.includes('btnAsgDeleteSchool') && coreJs.includes('btnAsgDeleteBranch') && coreJs.includes('btnQsuDeleteSchool') && coreJs.includes('btnQsuDeleteBranch'),
    'Bàn Gán & Setup Box và Popup Setup phải có nút Xóa trường & Xóa PH tạo sai');
  assert.ok(coreJs.includes('      async function deleteCmisSchoolOrBranchWithConfirm(') && coreJs.indexOf('async function deleteCmisSchoolOrBranchWithConfirm(') > coreJs.indexOf("cleanupModal();\n            await refreshOverview();\n            renderCmisUnitsTab(true);\n          }\n        };\n      }"),
    'deleteCmisSchoolOrBranchWithConfirm phải nằm ở phạm vi IIFE cấp cao nhất để window.__CMIS_CORE__ khởi tạo không lỗi ReferenceError');
  console.log('[PASS] 1/4 HTML/CSS/JS Menu Chức Năng, Tương phản Xanh-Đỏ, Sửa màn TV đen & Xóa Trường/PH verified');

  // 2. Kiểm chứng Runtime DOM Sandbox
  const { js } = buildBundles();
  const adm = createSandbox('?ui=v4', 'admin');
  new vm.Script(js, { filename: 'cmis-ux.js' }).runInContext(adm.sandbox);
  const UX = adm.sandbox.window.__CMIS_UX__;
  assert.strictEqual(UX.version, __env.EXPECTED_VERSION);

  UX.navigate('devices');
  await settle();
  assert.strictEqual(adm.doc.documentElement.getAttribute('data-ux-dev-subview'), 'CONSOLE');
  const sitesWrap = adm.doc.getElementById('uxDevicesSitesMatrixWrap');
  assert.strictEqual(sitesWrap.hidden, true, '#uxDevicesSitesMatrixWrap phải ẩn hoàn toàn ở chế độ mặc định CONSOLE');
  const qStrip = adm.doc.getElementById('uxDevQuickSummaryStrip');
  assert.ok(qStrip.className.includes('is-box-running') || qStrip.className.includes('is-box-stopped'),
    'Thanh thiết bị đang chọn phải mang class tương phản trạng thái is-box-running / is-box-stopped');
  console.log('[PASS] 2/4 Runtime DOM Sandbox CONSOLE mode & high-contrast status class verified');

  // 3. Kiểm chứng Backend thật: Xóa Trường / Phân hiệu cascade + Khóa 2 điều kiện HL2.0 Z3
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cmis-v609-'));
  const port = await findFreePort();
  const ADM_PW = 'AdmV609_Test!';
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
    for (let i = 0; i < 100 && !ready; i++) {
      try {
        const h = await httpReq(port, 'GET', '/api/health');
        ready = h.status === 200 && h.json && h.json.version === __env.EXPECTED_VERSION;
      } catch (_) {}
      if (!ready) await new Promise((r) => setTimeout(r, 100));
    }
    assert.ok(ready, 'CMIS Server v6.0.9 must boot cleanly');

    const admLogin = await httpReq(port, 'POST', '/api/auth/login', { username: 'admin', password: ADM_PW });
    assert.strictEqual(admLogin.status, 200);
    const admTok = admLogin.json.token;

    // Tạo 1 Trường bị gõ sai tên kèm 2 Phân hiệu và gán 1 TV Box HL2.0 Z3 vào đó
    const crSch = await httpReq(port, 'POST', '/api/units/schools', {
      name: 'Trường Gõ Sai Tên Cần Xóa',
      provinceId: 'pr_vn_01',
      wardId: 'wa_vn_00004',
      branchNames: ['Cơ sở chính', 'Phân hiệu tạo nhầm']
    }, admTok);
    assert.strictEqual(crSch.status, 200);
    const wrongSchoolId = crSch.json.item.id;
    const wrongBranch1 = crSch.json.createdBranches[0];
    const wrongBranch2 = crSch.json.createdBranches[1];

    // Đồng bộ 1 TV Box HL2.0 Z3 thật (accessibilityEnabled=true, isDefaultHomeLauncher=true, batteryOptimizationIgnored=false)
    const syncZ3 = await httpReq(port, 'POST', '/api/device/sync', {
      deviceId: 'hl20-z3-box-006',
      deviceToken: 'tok_hl20_z3_006',
      deviceCategory: 'TV_BOX',
      mac: 'AA:BB:CC:DD:EE:06',
      hardware: {
        deviceModel: 'HL2.0 Z3',
        accessibilityEnabled: true,
        isDefaultHomeLauncher: true,
        batteryOptimizationIgnored: false
      },
      status: {
        deviceName: 'BOX-HL20-Z3-006',
        deviceModel: 'HL2.0 Z3',
        versionName: '3.5.5',
        accessibilityEnabled: true,
        isDefaultHomeLauncher: true,
        batteryOptimizationIgnored: false
      }
    });
    assert.strictEqual(syncZ3.status, 200);

    // Gán Box vào wrongBranch2
    const asgRes = await httpReq(port, 'POST', '/api/devices/hl20-z3-box-006/assign', {
      branchId: wrongBranch2.id,
      name: 'BOX-WRONG-BR-01',
      location: 'Cổng phụ'
    }, admTok);
    assert.strictEqual(asgRes.status, 200);

    // Kiểm chứng HL2.0 Z3 đủ 2/2 điều kiện (không bị chặn bởi batteryOptimizationIgnored=false)
    const rebZ3 = await httpReq(port, 'POST', '/api/admin/devices/hl20-z3-box-006/command', {
      commandType: 'action',
      payload: { action: 'reboot_device', payload: {} },
      ttlMs: 30000
    }, admTok);
    assert.strictEqual(rebZ3.status, 200, 'TV Box HL2.0 Z3 đã bật Trợ năng + Màn hình chính phải được phép khởi động lại ngay');

    // Xóa riêng Phân hiệu tạo nhầm (đang có Box gắn vào) bằng ?cascade=1 -> Box tự chuyển về Chờ gán an toàn!
    const delBr2 = await httpReq(port, 'DELETE', `/api/units/branches/${encodeURIComponent(wrongBranch2.id)}?cascade=1`, null, admTok);
    assert.strictEqual(delBr2.status, 200);
    assert.strictEqual(delBr2.json.ok, true);
    assert.strictEqual(delBr2.json.unassignedBoxes, 1);

    // Gán Box sang wrongBranch1 rồi xóa luôn cả Trường tạo sai bằng ?cascade=1 -> xóa sạch Trường + Phân hiệu con, Box về Chờ gán!
    await httpReq(port, 'POST', '/api/devices/hl20-z3-box-006/assign', {
      branchId: wrongBranch1.id,
      name: 'BOX-WRONG-SCH-01'
    }, admTok);
    const delSch = await httpReq(port, 'DELETE', `/api/units/schools/${encodeURIComponent(wrongSchoolId)}?cascade=1`, null, admTok);
    assert.strictEqual(delSch.status, 200);
    assert.strictEqual(delSch.json.ok, true);
    assert.strictEqual(delSch.json.deletedBranches, 1);
    assert.strictEqual(delSch.json.unassignedBoxes, 1);

    const ovAfter = await httpReq(port, 'GET', '/api/admin/overview', null, admTok);
    assert.strictEqual(ovAfter.status, 200);
    const schoolsLeft = (ovAfter.json.cmisUnits && ovAfter.json.cmisUnits.schools) || [];
    assert.ok(!schoolsLeft.some((s) => s.id === wrongSchoolId), 'Trường tạo sai phải được xóa sạch khỏi hệ thống');
    const z3After = ovAfter.json.devices.find((d) => d.deviceId === 'hl20-z3-box-006');
    assert.ok(z3After && !z3After.branchId, 'TV Box của trường vừa xóa phải được giữ nguyên và chuyển về Chờ gán');
    console.log('[PASS] 3/4 Cascade delete School/Branch & HL2.0 Z3 2-condition reboot verified');
  } finally {
    await new Promise((resolve) => {
      proc.once('exit', resolve);
      proc.kill('SIGTERM');
      setTimeout(() => { try { proc.kill('SIGKILL'); } catch (_) {} resolve(); }, 1500);
    });
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  // 4. Kiểm chứng xuyên repo CardReader v3.5.5 & Paluzz v3.5.5 (30505)
  if (__env.crossRepo('e2e-v609-minimal-2col-cockpit-live-tv-unit-delete.js')) {
    const crVer = fs.readFileSync(path.join(__env.CARDREADER_DIR, 'version.properties'), 'utf8');
    const crCode = Number((crVer.match(/VERSION_CODE=(\d+)/) || [])[1] || 0);
    assert.ok(crCode >= 30505, `CardReader VERSION_CODE (${crCode}) must be >= 30505`);
    const crA11yXml = fs.readFileSync(path.join(__env.CARDREADER_DIR, 'app/src/main/res/xml/cardreader_accessibility_service.xml'), 'utf8');
    const crA11yKt = fs.readFileSync(path.join(__env.CARDREADER_DIR, 'app/src/main/java/com/example/cardreader/CardReaderAccessibilityService.kt'), 'utf8');
    const crLanKt = fs.readFileSync(path.join(__env.CARDREADER_DIR, 'app/src/main/java/com/example/cardreader/lan/LanContract.kt'), 'utf8');
    assert.ok(crA11yXml.includes('android:canTakeScreenshot="true"'), 'cardreader_accessibility_service.xml phải có android:canTakeScreenshot="true"');
    assert.ok(crA11yKt.includes('takeScreenshot(') && crA11yKt.includes('captureSystemScreenshotJpeg'), 'CardReaderAccessibilityService phải chụp màn hình hệ thống API 30+');
    assert.ok(crLanKt.includes('PixelCopy.request(') && crLanKt.includes('captureSystemScreenshotJpeg'), 'AppStateHub.captureScreenshotJpeg phải tích hợp cả Accessibility takeScreenshot và GPU PixelCopy');

    const pzGradle = fs.readFileSync(path.join(__env.PALUZZ_DIR, 'app/build.gradle.kts'), 'utf8');
    const pzCode = Number((pzGradle.match(/versionCode\s*=\s*(\d+)/) || [])[1] || 0);
    assert.ok(pzCode >= 30506, `Paluzz versionCode (${pzCode}) must be >= 30506 (v3.5.6)`);
    const pzPinger = fs.readFileSync(path.join(__env.PALUZZ_DIR, 'app/src/main/java/com/edusing/chamcongtvbox/data/network/IcmpPinger.kt'), 'utf8');
    const pzAddVm = fs.readFileSync(path.join(__env.PALUZZ_DIR, 'app/src/main/java/com/edusing/chamcongtvbox/presentation/adddevice/AddDeviceViewModel.kt'), 'utf8');
    assert.ok(pzPinger.includes('FORBIDDEN_RAW_TCP_PORTS: Set<Int> = setOf(5005)') && !pzPinger.includes('intArrayOf(5005'),
      'IcmpPinger.kt tuyệt đối không được mở TCP thô vào cổng 5005');
    assert.ok(pzAddVm.includes('protocol = DeviceProtocol.FK'),
      'AddDeviceViewModel.kt phải luôn mặc định DeviceProtocol.FK cổng 5005');
    assert.ok(html.includes('<select id="ccNewTermProto" class="input" hidden>') && html.includes('id="ccNewTermPort" class="input mono" type="number" value="5005"'),
      'ccAddTerminalForm trên Web Tổng phải ẩn chọn Hikvision và mặc định cổng 5005');
    console.log('[PASS] 4/4 Cross-repo CardReader v3.5.5 & Paluzz v3.5.6 (FK 5005 safe scan + Hikvision hidden) verified');
  }

  console.log('=== ALL CMIS v6.0.9 + TV BOX v3.5.5 TESTS PASSED ===');
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
