'use strict';
const __env = require('./_env');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

/**
 * v5.8.3 + v3.4.2 — Kiểm chứng Chống Ép Cột Chữ Dọc (1 từ/dòng), Chống Nút Đè Huy Hiệu
 * & Chống Tràn Khung Ngang Trên Mọi Kích Cỡ Màn Hình (Desktop / Tablet / Mobile):
 *  1. CMIS Web Tổng (v5.8.3):
 *     - Lưới `.unit-explorer-split`, `.cmis-units-cols`, `.cmis-topo-scroll` và toàn bộ ô con
 *       khóa chặt `min-width: 0; max-width: 100%` + `minmax(0, 1fr)` (không còn `grid-template-columns: 1fr`
 *       khiến SVG Sơ đồ LAN 680px đẩy nổ khung chi tiết trên điện thoại/máy tính bảng).
 *     - Đầu trang Thanh tra Đơn vị (`#stdUnitInspectorPane`) & Vùng quản lý (`#uxRgDetail`) dùng cấu trúc
 *       `.ut-inspector-head` / `.ut-inspector-lead` (`flex: 1 1 280px; min-width: min(100%, 250px)`) /
 *       `.ut-inspector-copy` (`overflow: hidden`) / `.ut-inspector-actions` (`flex-wrap: wrap`), buộc nhóm nút
 *       tự rớt xuống dòng 2 gọn gàng thay vì bóp tiêu đề thành cột chữ dọc 1 từ/dòng hoặc đè lên `.std-tree-lvl-badge`.
 *     - Container Queries (`@container unitdet`, `@container rgdet`) tự chuyển `.cmis-kpis-4` sang 2 cột / 1 cột
 *       theo bề rộng thực của khung bên phải.
 *  2. PM Quẹt thẻ TV Box — CardReader (v3.4.2 / VERSION_CODE >= 30402):
 *     - Cổng LAN `:8686` áp dụng `flex:1 1 260px;min-width:min(100%,240px);overflow:hidden` và
 *       lớp khiên CSS v3.4.2 `min-width: 0; max-width: 100%` + `minmax(0, 1fr)`.
 *  3. PM Chấm công & Điểm danh TV Box — Paluzz (v3.4.2 / versionCode >= 30402):
 *     - Cổng Web `:8080` áp dụng `flex:1 1 260px;min-width:min(100%,240px);overflow:hidden`,
 *       `min-width:0;max-width:100%` và `@media(max-width:460px)` tự co giãn `.topbar-actions` & `.seg-bar`.
 */

let baseSrc = fs.readFileSync(path.join(__dirname, 'e2e-v400-frontend-dom-runtime.js'), 'utf8');
baseSrc = baseSrc.slice(0, baseSrc.indexOf('(async () => {'));
baseSrc = baseSrc.replace('replaceChild(newCh, oldCh)', 'replaceChild_existing(newCh, oldCh)');
const mod = { exports: {} };
new Function('require', 'module', 'exports', '__dirname', baseSrc + '\nmodule.exports = { createSandbox, MiniElement, buildBundles };')(require, mod, mod.exports, __dirname);
const { createSandbox, MiniElement, buildBundles } = mod.exports;

(async () => {
  console.log('=== E2E v5.8.3 + v3.4.2: ECOSYSTEM-WIDE RESPONSIVE ANTI-CRUSH, ANTI-OVERLAP & CONTAINER-AWARE GRID SHIELD ===');

  // 1. Kiểm chứng đồng bộ phiên bản & quy tắc CSS chống ép chữ / chống đè nút / chống nổ khung Grid
  console.log('[1/4] Auditing CMIS v5.8.3 CSS Anti-Crush, Anti-Overlap & Container-Query Rules...');
  const pkg = JSON.parse(fs.readFileSync(path.join(__env.SERVER_DIR, 'package.json'), 'utf8'));
  const tokens = JSON.parse(fs.readFileSync(path.join(__env.SERVER_DIR, 'frontend/design-system/tokens.json'), 'utf8'));
  assert.ok(pkg.version >= '5.8.3', `package.json version (${pkg.version}) phải >= 5.8.3`);
  assert.strictEqual(tokens.version, pkg.version, 'tokens.json version phải đồng bộ với package.json');

  const coreCss = fs.readFileSync(path.join(__env.SERVER_DIR, 'frontend/styles/portal-core.css'), 'utf8');
  const uxCss = fs.readFileSync(path.join(__env.SERVER_DIR, 'frontend/styles/cmis-ux.css'), 'utf8');

  assert.ok(
    !coreCss.includes('.unit-explorer-split { grid-template-columns: 1fr; }'),
    'portal-core.css không được dùng bare 1fr trên .unit-explorer-split (gây nổ khung khi chứa SVG 680px)'
  );
  assert.ok(
    coreCss.includes('.unit-explorer-split { grid-template-columns: minmax(0, 1fr); }'),
    'portal-core.css phải dùng minmax(0, 1fr) cho .unit-explorer-split ở màn hình hẹp'
  );

  for (const rule of [
    '.ut-inspector-head',
    '.ut-inspector-lead',
    'min-width: min(100%, 250px);',
    '.ut-inspector-copy',
    '.ut-inspector-title-row',
    '.ut-inspector-actions',
    'container-name: unitdet;',
    '@container unitdet (max-width: 820px)',
    '@container unitdet (max-width: 440px)',
    '@container rgdet (max-width: 820px)',
    '@media (min-width: 1440px)',
    '@media (max-width: 1180px)',
    '.unit-tree-head-row',
    'max-height: none !important;'
  ]) {
    assert.ok(uxCss.includes(rule), 'cmis-ux.css thiếu quy tắc chống ép chữ / chống tràn khung v5.8.3: ' + rule);
  }
  console.log('   ✓ CMIS v5.8.3 CSS Shield PASS');

  // 2. Kiểm chứng Markup portal-core.js (#stdUnitInspectorPane) & DOM Runtime (Vùng quản lý + Thiết bị)
  console.log('[2/4] Auditing portal-core.js Units Tree Inspector & DOM Runtime on Region/Device Workspaces...');
  const portalCoreJs = fs.readFileSync(path.join(__env.SERVER_DIR, 'frontend/core/portal-core.js'), 'utf8');
  const inspectorIdx = portalCoreJs.indexOf('id="stdUnitInspectorPane"');
  assert.ok(inspectorIdx > 0, 'portal-core.js phải chứa #stdUnitInspectorPane');
  const inspectorSlice = portalCoreJs.slice(inspectorIdx, inspectorIdx + 1400);
  for (const cls of ['ut-inspector-head', 'ut-inspector-lead', 'ut-inspector-copy', 'ut-inspector-title-row', 'ut-inspector-actions']) {
    assert.ok(inspectorSlice.includes(cls), '#stdUnitInspectorPane phải sử dụng lớp chống ép cột chữ & chống đè huy hiệu: ' + cls);
  }
  assert.ok(
    !inspectorSlice.includes('min-width:0;flex:1'),
    '#stdUnitInspectorPane không còn dùng inline flex:1;min-width:0 (flex-basis: 0px) gây ép cột chữ bún dọc'
  );
  assert.ok(
    portalCoreJs.includes('repeat(auto-fit,minmax(min(100%,150px),1fr))'),
    'openQuickSetupModal 4-step strip phải tự xuống dòng auto-fit ở màn hình hẹp thay vì ép 4 cột cứng'
  );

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

  adm.core.state.overview.cmisUnits = {
    zones: [{
      id: 'z_hn', name: 'Vùng Thủ đô Hà Nội', code: 'V-HN', color: '#2563eb', note: 'Trọng điểm',
      provinceIds: ['p_hn'], provinceNames: ['Hà Nội'], wardIds: [], wardItems: [],
      managers: [{ id: 'u1', name: 'KTV Hà Nội', username: 'ktv_hn', role: 'operator' }],
      stats: { schools: 1, branches: 1, boxTotal: 1, boxOn: 1, scanTotal: 1, scanOk: 1, down: 0, warn: 0, status: 'ok' }
    }],
    provinces: [{ id: 'p_hn', name: 'Hà Nội', code: 'HN', stats: { schools: 1, branches: 1, boxTotal: 1, boxOn: 1, status: 'ok' } }],
    wards: [{ id: 'w_bd', provinceId: 'p_hn', name: 'Phường Ba Đình', stats: { schools: 1, branches: 1, boxTotal: 1, boxOn: 1, status: 'ok' } }],
    schools: [{ id: 's_cqdd', provinceId: 'p_hn', wardId: 'w_bd', name: 'CƠ QUAN ĐIỂM DANH', code: 'HN-QDIEDAN', stats: { branches: 1, boxTotal: 1, boxOn: 1, status: 'ok' } }],
    branches: [{
      id: 'b_csc', schoolId: 's_cqdd', schoolName: 'CƠ QUAN ĐIỂM DANH', zoneId: 'z_hn', zoneName: 'Vùng Thủ đô Hà Nội',
      provinceId: 'p_hn', provinceName: 'Hà Nội', wardId: 'w_bd', wardName: 'Phường Ba Đình',
      name: 'Cơ sở chính', code: 'HN-QDIEDAN-A', address: 'CƠ QUAN ĐIỂM DANH, Phường Ba Đình, Hà Nội',
      lat: null, lng: null, stats: { boxTotal: 1, boxOn: 1, scanTotal: 1, scanOk: 1, status: 'ok' }
    }],
    unzoned: { stats: { branches: 0, boxTotal: 0, boxOn: 0, schools: 0, status: 'empty', down: 0 } }
  };
  adm.core.state.overview.devices = [
    {
      deviceId: 'box-bd-1', key: 'box-bd-1', seqNum: 1, shortId: '001', hwBoxId: 'TVB-583001',
      name: 'BOX-CQDD-01', deviceName: 'BOX-CQDD-01', deviceCategory: 'TV_BOX',
      online: true, wsConnected: true, status: 'ok', appVersion: '3.4.2',
      provinceId: 'p_hn', provinceName: 'Hà Nội', wardId: 'w_bd', wardName: 'Phường Ba Đình',
      unitSchoolId: 's_cqdd', schoolName: 'CƠ QUAN ĐIỂM DANH', branchId: 'b_csc', branchName: 'Cơ sở chính',
      location: 'Cổng chính', notes: 'Quản trị CNTT',
      accessibilityKnown: true, accessibilityEnabled: false,
      systemHomeOsKnown: true, isDefaultHomeLauncher: false, systemHomeOsEnabled: false,
      usbScannersCount: 1, scanOk: 1, scanTotal: 1
    }
  ];
  adm.core.state.selectedDeviceId = 'box-bd-1';

  new vm.Script(bundles.js, { filename: 'cmis-ux-v583.js' }).runInContext(adm.sandbox);
  const ux = adm.sandbox.window.__CMIS_UX__;
  adm.core.renderAll();
  for (let i = 0; i < 6; i++) await new Promise((r) => setImmediate(r));

  ux.navigate('units', { unitsSubView: 'ZONES' });
  for (let i = 0; i < 6; i++) await new Promise((r) => setImmediate(r));
  const rgDetail = adm.doc.getElementById('uxRgDetail');
  assert.ok(
    rgDetail && rgDetail.innerHTML.includes('ut-inspector-head') && rgDetail.innerHTML.includes('ut-inspector-lead'),
    '#uxRgDetail phải dùng cấu trúc .ut-inspector-head / .ut-inspector-lead chống ép tiêu đề Vùng quản lý'
  );

  ux.navigate('devices', { devicesSubView: 'SITES' });
  for (let i = 0; i < 4; i++) await new Promise((r) => setImmediate(r));
  const sitesMount = adm.doc.getElementById('uxDevicesSitesMatrixWrap');
  assert.ok(
    sitesMount && sitesMount.innerHTML.includes('flex:1 1 180px;min-width:min(100%,160px);overflow:hidden'),
    'Thẻ Điểm lắp đặt (.ux-site-card-head) phải có flex-basis tối thiểu chống đè nhãn trạng thái'
  );

  ux.navigate('devices', { devicesSubView: 'CONSOLE' });
  const onBoxBanner = adm.doc.getElementById('uxDevOnBoxSetupGuideBanner');
  assert.ok(
    onBoxBanner && onBoxBanner.innerHTML.includes('flex:1 1 280px;min-width:min(100%,240px);overflow:hidden'),
    '#uxDevOnBoxSetupGuideBanner phải có flex-basis tối thiểu 280px để không bị nút hành động ép thành cột chữ dọc'
  );
  console.log('   ✓ CMIS DOM Runtime Anti-Crush Markup PASS');

  // 3 & 4. Kiểm chứng xuyên repo PM Quẹt thẻ v3.4.2 (:8686) & PM Chấm công v3.4.2 (:8080)
  if (__env.crossRepo('e2e-v583-responsive-anti-crush-anti-overlap-layout.js')) {
    console.log('[3/4] Auditing CardReader v3.4.2 (:8686 LAN Portal Anti-Crush & Anti-Overlap Shield)...');
    const crVer = fs.readFileSync(path.join(__env.CARDREADER_DIR, 'version.properties'), 'utf8');
    const crCode = Number((crVer.match(/VERSION_CODE=(\d+)/) || [])[1] || 0);
    assert.ok(crCode >= 30402, `CardReader VERSION_CODE (${crCode}) phải >= 30402 (v3.4.2)`);

    const crHtml = fs.readFileSync(path.join(__env.CARDREADER_DIR, 'app/src/main/assets/lan_portal/index.html'), 'utf8');
    const crCss = fs.readFileSync(path.join(__env.CARDREADER_DIR, 'app/src/main/assets/lan_portal/styles.css'), 'utf8');
    assert.ok(
      crHtml.includes('flex:1 1 260px;min-width:min(100%,240px);overflow:hidden'),
      'CardReader lan_portal/index.html phải có flex-basis tối thiểu trên banner cảnh báo đỏ'
    );
    assert.ok(
      crCss.includes('RESPONSIVE ANTI-CRUSH & ANTI-OVERLAP SHIELD (v3.4.2)') &&
      crCss.includes('grid-template-columns: minmax(0, 1fr) !important;'),
      'CardReader lan_portal/styles.css phải có lớp khiên RESPONSIVE ANTI-CRUSH & ANTI-OVERLAP SHIELD (v3.4.2)'
    );
    console.log('   ✓ CardReader v3.4.2 (:8686) PASS');

    console.log('[4/4] Auditing Paluzz v3.4.2 (:8080 Web Console Anti-Crush & Mobile Anti-Overflow Shield)...');
    const pzGradle = fs.readFileSync(path.join(__env.PALUZZ_DIR, 'app/build.gradle.kts'), 'utf8');
    const pzCode = Number((pzGradle.match(/versionCode\s*=\s*(\d+)/) || [])[1] || 0);
    assert.ok(pzCode >= 30402, `Paluzz versionCode (${pzCode}) phải >= 30402 (v3.4.2)`);

    const pzHtml = fs.readFileSync(path.join(__env.PALUZZ_DIR, 'app/src/main/assets/web_console.html'), 'utf8');
    assert.ok(
      pzHtml.includes('flex:1 1 260px;min-width:min(100%,240px);overflow:hidden') &&
      pzHtml.includes('@media(max-width:460px)') &&
      pzHtml.includes('grid-template-columns:repeat(2,minmax(0,1fr))!important'),
      'Paluzz web_console.html phải có flex-basis tối thiểu và quy tắc co giãn @media(max-width:460px) chống tràn màn hình nhỏ'
    );
    console.log('   ✓ Paluzz v3.4.2 (:8080) PASS');
  }

  console.log('\nALL v5.8.3 + v3.4.2 RESPONSIVE ANTI-CRUSH, ANTI-OVERLAP & CONTAINER-AWARE LAYOUT CHECKS PASSED 100%!');
})().catch((err) => {
  console.error('E2E v5.8.3 FAILED:', err);
  process.exit(1);
});
