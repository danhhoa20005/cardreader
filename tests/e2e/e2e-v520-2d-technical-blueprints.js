'use strict';
const __env = require('./_env');

/**
 * v5.2.0 — Kiểm chứng Bộ Bản vẽ Sơ đồ Hình ảnh Kỹ thuật 2D Chuẩn Vector (.svg) & Sơ đồ 2D Phần cứng Trực tiếp:
 *  1. Đủ 3 tệp Bản vẽ Sơ đồ Kỹ thuật 2D mới trong `frontend/public/illustrations/`:
 *     - `onbox-a11y-remote-2d.svg` (Sơ đồ 2D Cổng thân máy, Phím Remote & Bật Trợ năng / Toàn quyền trực tiếp trên TV Box)
 *     - `campus-gate-2d-blueprint.svg` (Bản vẽ Mặt bằng 2D Bố trí Cổng chính, Sảnh hiệu bộ, Tủ mạng Switch LAN & Web Tổng)
 *     - `multisite-hierarchy-2d.svg` (Sơ đồ 2D Phân cấp Đa điểm 5 Tầng & 4 Trạng thái Chẩn đoán Điểm trường)
 *     chuẩn XML SVG, 0 emoji, đã đăng ký vào PRODUCT_STATIC_FILES & tokens.json (`diagrams2d`).
 *  2. Tích hợp trực tiếp vào Khung Hướng dẫn trên Box (#uxOnBoxLive2dMap + #uxOnBox2dImg), Ma trận Theo Điểm (#btnUxToggleSites2dImg),
 *     Thanh công cụ Thiết bị (#btnUxDevBar2dStudio), Giám sát (#btnUxMonOpen2dStudio) và Thư viện 4 Tab Bản vẽ 2D (`openWiringBlueprintModal`).
 *  3. Đồng bộ hình ảnh Sơ đồ 2D trên cả 2 trang Web Localhost của TV Box (:8080 `#pzOnBox2dImg` & :8686 `#lanOnBox2dImg`).
 */

const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const { PRODUCT_STATIC_FILES } = require('../../backend/github-product-ota');

let baseSrc = fs.readFileSync(path.join(__dirname, 'e2e-v400-frontend-dom-runtime.js'), 'utf8');
baseSrc = baseSrc.slice(0, baseSrc.indexOf('(async () => {'));
baseSrc = baseSrc.replace('replaceChild(newCh, oldCh)', 'replaceChild_existing(newCh, oldCh)');
const mod = { exports: {} };
new Function('require', 'module', 'exports', '__dirname', baseSrc + '\nmodule.exports = { createSandbox, MiniElement, buildBundles };')(require, mod, mod.exports, __dirname);
const { createSandbox, buildBundles } = mod.exports;

const NEW_2D_DIAGRAMS = [
  'onbox-a11y-remote-2d.svg',
  'campus-gate-2d-blueprint.svg',
  'multisite-hierarchy-2d.svg'
];

(async () => {
  const emojiRe = /[\p{Extended_Pictographic}\u2600-\u27BF]/gu;

  // 1. KIỂM TRA 3 TỆP BẢN VẼ SƠ ĐỒ KỸ THUẬT 2D (.SVG) TRÊN ĐĨA, MANIFEST OTA & DESIGN TOKENS
  const tokensObj = JSON.parse(fs.readFileSync(path.join(__env.SERVER_DIR, 'frontend/design-system/tokens.json'), 'utf8'));
  assert.ok(Array.isArray(tokensObj.diagrams2d) && tokensObj.diagrams2d.length === 3, 'tokens.json phải khai báo đủ 3 bản vẽ diagrams2d');

  for (const fn of NEW_2D_DIAGRAMS) {
    const rel = 'frontend/public/illustrations/' + fn;
    const abs = path.join(__env.SERVER_DIR, rel);
    assert.ok(fs.existsSync(abs), 'Thiếu bản vẽ 2D: ' + rel);
    assert.ok(PRODUCT_STATIC_FILES.includes(rel), 'Chưa đăng ký bản vẽ 2D vào PRODUCT_STATIC_FILES: ' + rel);
    const svg = fs.readFileSync(abs, 'utf8');
    assert.ok(svg.includes('<svg') && svg.includes('xmlns="http://www.w3.org/2000/svg"') && svg.includes('</svg>'), 'Tệp SVG 2D không hợp lệ: ' + fn);
    assert.strictEqual((svg.match(emojiRe) || []).length, 0, 'Bản vẽ 2D không được chứa emoji: ' + fn);
  }
  console.log('[PASS] 1/3 Đủ 3 tệp bản vẽ kỹ thuật 2D chuẩn Vector (.svg), 0 emoji, đã đăng ký đầy đủ vào OTA Manifest & Design System.');

  // 2. KIỂM TRA HIỂN THỊ SƠ ĐỒ 2D TRỰC TIẾP TRONG CHI TIẾT BOX, MA TRẬN ĐIỂM & GIÁM SÁT
  const { js } = buildBundles();
  const adm = createSandbox('?ui=v4', 'admin');
  let openedBlueprintTab = '';
  adm.core.openWiringBlueprintModal = (tabKey) => { openedBlueprintTab = tabKey || 'onbox'; };
  adm.core.state.overview.devices = [
    {
      deviceId: 'box-2d-1', key: 'box-2d-1', seqNum: 1, shortId: '001', hwBoxId: 'TVB-2D0001',
      name: 'Box Cổng Chính', deviceName: 'Box Cổng Chính', deviceCategory: 'TV_BOX',
      online: true, wsConnected: true, status: 'warn',
      provinceId: 'p1', provinceName: 'Hà Nội', wardId: 'w1', wardName: 'Ba Đình',
      unitSchoolId: 's1', schoolName: 'THCS Chu Văn An', branchId: 'b1', branchName: 'Cơ sở 1',
      lanIp: '192.168.1.50', accessibilityEnabled: false, allMandatoryPermissionsGranted: false,
      usbScannersCount: 1, loggedInUser: 'cva'
    }
  ];
  adm.core.state.selectedDeviceId = 'box-2d-1';

  new vm.Script(js, { filename: 'cmis-ux.js' }).runInContext(adm.sandbox);
  const UX = adm.sandbox.window.__CMIS_UX__;
  assert.strictEqual(UX.version, __env.EXPECTED_VERSION);

  UX.navigate('devices', { devicesSubView: 'CONSOLE' });
  const onBoxHtml = adm.doc.getElementById('uxDevOnBoxSetupGuideBanner').innerHTML;
  assert.ok(onBoxHtml.includes('id="uxOnBoxLive2dMap"') && onBoxHtml.includes('KHỐI 1 · QUYỀN &amp; TRỢ NĂNG TV'),
    'Khung hướng dẫn trên Box phải vẽ Sơ đồ 2D Phần cứng & Trợ năng trực tiếp 4 khối (#uxOnBoxLive2dMap)');
  assert.ok(onBoxHtml.includes('onbox-a11y-remote-2d.svg'),
    'Khung hướng dẫn trên Box phải nhúng trực tiếp bản vẽ 2D onbox-a11y-remote-2d.svg');

  adm.doc.getElementById('btnUxOnBoxOpen2dStudio').click();
  assert.strictEqual(openedBlueprintTab, 'onbox', 'Nút Phóng to Bộ 4 Sơ đồ 2D phải mở đúng tab onbox');

  adm.doc.getElementById('btnUxDevBar2dStudio').click();
  assert.strictEqual(openedBlueprintTab, 'campus', 'Nút Sơ đồ 2D chuẩn trên thanh Thiết bị phải mở bản vẽ Mặt bằng 2D Cổng trường');

  // Chế độ Theo Điểm / Phân hiệu: bật xem trực tiếp 2 sơ đồ 2D
  UX.navigate('devices', { devicesSubView: 'SITES' });
  const tog2dBtn = adm.doc.getElementById('btnUxToggleSites2dImg');
  assert.ok(tog2dBtn, 'Ma trận Theo Điểm phải có nút Hiện sơ đồ 2D ngay tại trang');
  tog2dBtn.click();
  const sitesHtml = adm.doc.getElementById('uxDevicesSitesMatrixWrap').innerHTML;
  assert.ok(sitesHtml.includes('multisite-hierarchy-2d.svg') && sitesHtml.includes('campus-gate-2d-blueprint.svg'),
    'Bấm Hiện sơ đồ 2D phải hiển thị trực tiếp cả 2 bản vẽ Đa điểm 5 cấp & Mặt bằng Cổng trường');

  // Mục 4. Giám sát có nút mở Bản vẽ Sơ đồ 2D
  UX.navigate('monitoring');
  const mon2dBtn = adm.doc.getElementById('btnUxMonOpen2dStudio');
  assert.ok(mon2dBtn, 'Thanh Giám sát phải có nút mở Bản vẽ Sơ đồ 2D (.svg)');
  console.log('[PASS] 2/3 Tích hợp Sơ đồ 2D vào Chi tiết TV Box, Ma trận Theo Điểm, Giám sát và Thư viện 4 Tab 2D đạt chuẩn 100%.');

  // 3. KIỂM TRA ĐỒNG BỘ SƠ ĐỒ 2D TRÊN CẢ 2 CỔNG LOCALHOST (:8080 & :8686)
  if (__env.crossRepo('e2e-v520-2d-technical-blueprints.js')) {
    const pzHtml = fs.readFileSync(path.join(__env.PALUZZ_DIR, 'app/src/main/assets/web_console.html'), 'utf8');
    assert.ok(pzHtml.includes('id="pzOnBox2dImg"') && pzHtml.includes('id="pzGuide2dImg"'),
      'Cổng Localhost :8080 (Paluzz) phải nhúng sẵn hình Sơ đồ 2D bật Trợ năng trên Box');

    const crHtml = fs.readFileSync(path.join(__env.CARDREADER_DIR, 'app/src/main/assets/lan_portal/index.html'), 'utf8');
    const crSvg1 = path.join(__env.CARDREADER_DIR, 'app/src/main/assets/lan_portal/onbox-a11y-remote-2d.svg');
    const crSvg2 = path.join(__env.CARDREADER_DIR, 'app/src/main/assets/lan_portal/campus-gate-2d-blueprint.svg');
    assert.ok(crHtml.includes('id="lanOnBox2dImg"') && fs.existsSync(crSvg1) && fs.existsSync(crSvg2),
      'Cổng Localhost :8686 (CardReader) phải kèm sẵn tệp SVG Sơ đồ 2D và hiển thị trực tiếp');
    console.log('[PASS] 3/3 Cả 2 cổng Localhost (:8080 & :8686) trên TV Box đều nhúng đầy đủ Bản vẽ Sơ đồ 2D.');
  }

  console.log('\nALL v5.2.0 2D TECHNICAL SCHEMATIC BLUEPRINTS E2E CHECKS PASSED 100%!');
})().catch((err) => {
  console.error('E2E v5.2.0 FAILED:', err);
  process.exit(1);
});
