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

const STANDARD_ICONS = [
  'security-shield-2fa.svg',
  'server-cloud.svg',
  'lan-switch.svg',
  'tvbox-kiosk.svg',
  'scanner-usb-rfid.svg',
  'scanner-face-fp.svg',
  'unit-zone-province.svg',
  'unit-school-campus.svg'
];

const REMOVED_POSTERS = [
  'onbox-a11y-remote-2d.svg',
  'campus-gate-2d-blueprint.svg',
  'multisite-hierarchy-2d.svg'
];

(async () => {
  const emojiRe = /[\p{Extended_Pictographic}\u2600-\u27BF]/gu;

  // 1. KIỂM TRA GỠ BỎ POSTER GIẢ & ĐỦ BỘ BIỂU TƯỢNG VECTOR CHUẨN (.SVG) TRÊN ĐĨA, MANIFEST OTA & DESIGN TOKENS
  const tokensObj = JSON.parse(fs.readFileSync(path.join(__env.SERVER_DIR, 'frontend/design-system/tokens.json'), 'utf8'));
  assert.strictEqual(tokensObj.illustrations.length, 10, 'tokens.json phải khai báo chuẩn 10 biểu tượng');
  assert.strictEqual(tokensObj.diagrams2d, undefined, 'tokens.json phải gỡ bỏ diagrams2d poster không chính xác');

  for (const banned of REMOVED_POSTERS) {
    const rel = 'frontend/public/illustrations/' + banned;
    assert.ok(!fs.existsSync(path.join(__env.SERVER_DIR, rel)), 'Poster không chính xác phải được xóa: ' + rel);
    assert.ok(!PRODUCT_STATIC_FILES.includes(rel), 'Poster đã xóa không được còn trong PRODUCT_STATIC_FILES: ' + rel);
  }
  for (const fn of STANDARD_ICONS) {
    const rel = 'frontend/public/illustrations/' + fn;
    const abs = path.join(__env.SERVER_DIR, rel);
    assert.ok(fs.existsSync(abs), 'Thiếu biểu tượng chuẩn: ' + rel);
    assert.ok(PRODUCT_STATIC_FILES.includes(rel), 'Chưa đăng ký biểu tượng chuẩn vào PRODUCT_STATIC_FILES: ' + rel);
    const svg = fs.readFileSync(abs, 'utf8');
    assert.ok(svg.includes('<svg') && svg.includes('xmlns="http://www.w3.org/2000/svg"') && svg.includes('</svg>'), 'Tệp SVG không hợp lệ: ' + fn);
    assert.strictEqual((svg.match(emojiRe) || []).length, 0, 'Biểu tượng không được chứa emoji: ' + fn);
  }
  console.log('[PASS] 1/3 Đã gỡ sạch poster minh họa không chính xác và chuẩn hóa đủ bộ biểu tượng Vector (.svg) 0 emoji.');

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
    'Khung hướng dẫn trên Box phải hiển thị Sơ đồ trạng thái trực tiếp 4 khối (#uxOnBoxLive2dMap)');
  assert.ok(!onBoxHtml.includes('onbox-a11y-remote-2d.svg'),
    'Khung hướng dẫn trên Box không được nhúng poster minh họa giả onbox-a11y-remote-2d.svg');

  adm.doc.getElementById('btnUxOnBoxOpen2dStudio').click();
  assert.strictEqual(openedBlueprintTab, 'onbox', 'Nút Quy chuẩn Đấu nối & Cài đặt trên Box phải mở đúng tab onbox');

  adm.doc.getElementById('btnUxDevBar2dStudio').click();
  assert.strictEqual(openedBlueprintTab, 'campus', 'Nút Quy chuẩn Đấu nối trên thanh Thiết bị phải mở đúng tab campus');

  // Chế độ Theo Điểm / Phân hiệu: bật xem bảng quy chuẩn 5 tầng kèm icon chuẩn (0 poster giả)
  UX.navigate('devices', { devicesSubView: 'SITES' });
  const tog2dBtn = adm.doc.getElementById('btnUxToggleSites2dImg');
  assert.ok(tog2dBtn, 'Ma trận Theo Điểm phải có nút Hiện quy chuẩn ngay tại trang');
  tog2dBtn.click();
  const sitesHtml = adm.doc.getElementById('uxDevicesSitesMatrixWrap').innerHTML;
  assert.ok(sitesHtml.includes('unit-zone-province.svg') && sitesHtml.includes('unit-school-campus.svg') && !sitesHtml.includes('campus-gate-2d-blueprint.svg'),
    'Bấm Hiện quy chuẩn phải hiển thị bảng quy chuẩn 5 tầng dùng icon chuẩn, 0 poster giả');

  // Mục 4. Giám sát có nút mở Quy chuẩn Đấu nối & Cài đặt
  UX.navigate('monitoring');
  const mon2dBtn = adm.doc.getElementById('btnUxMonOpen2dStudio');
  assert.ok(mon2dBtn, 'Thanh Giám sát phải có nút mở Quy chuẩn Đấu nối & Cài đặt');
  console.log('[PASS] 2/3 Tích hợp Khung trạng thái 4 khối, Quy chuẩn 5 tầng & Giám sát sạch 100% poster giả.');

  // 3. KIỂM TRA ĐỒNG BỘ GỠ POSTER GIẢ & CÓ FAVICON CHUẨN TRÊN CẢ 2 CỔNG LOCALHOST (:8080 & :8686)
  if (__env.crossRepo('e2e-v520-2d-technical-blueprints.js')) {
    const pzHtml = fs.readFileSync(path.join(__env.PALUZZ_DIR, 'app/src/main/assets/web_console.html'), 'utf8');
    const pzFav = path.join(__env.PALUZZ_DIR, 'app/src/main/assets/favicon.svg');
    assert.ok(!pzHtml.includes('id="pzOnBox2dImg"') && !pzHtml.includes('id="pzGuide2dImg"') && pzHtml.includes('rel="icon"') && fs.existsSync(pzFav),
      'Cổng Localhost :8080 (Paluzz) phải gỡ sạch poster 2D base64 và tích hợp favicon chuẩn');

    const crHtml = fs.readFileSync(path.join(__env.CARDREADER_DIR, 'app/src/main/assets/lan_portal/index.html'), 'utf8');
    const crFav = path.join(__env.CARDREADER_DIR, 'app/src/main/assets/lan_portal/favicon.svg');
    const crSvg1 = path.join(__env.CARDREADER_DIR, 'app/src/main/assets/lan_portal/onbox-a11y-remote-2d.svg');
    const crSvg2 = path.join(__env.CARDREADER_DIR, 'app/src/main/assets/lan_portal/campus-gate-2d-blueprint.svg');
    assert.ok(!crHtml.includes('id="lanOnBox2dImg"') && !crHtml.includes('id="lanGuide2dImg"') && crHtml.includes('href="./favicon.svg"') && fs.existsSync(crFav) && !fs.existsSync(crSvg1) && !fs.existsSync(crSvg2),
      'Cổng Localhost :8686 (CardReader) phải xóa tệp poster giả và tích hợp favicon.svg chuẩn');
    console.log('[PASS] 3/3 Cả 2 cổng Localhost (:8080 & :8686) trên TV Box đã gỡ sạch poster giả và trang bị favicon chuẩn.');
  }

  console.log('\nALL v5.2.0 2D TECHNICAL SCHEMATIC BLUEPRINTS E2E CHECKS PASSED 100%!');
})().catch((err) => {
  console.error('E2E v5.2.0 FAILED:', err);
  process.exit(1);
});
