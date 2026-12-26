'use strict';
const __env = require('./_env');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

/**
 * v5.8.4 — Kiểm chứng Tách Bạch Rõ Ràng 2 Khu Vực:
 *   - Khu vực 1: Các TV Box chưa cài thông tin gì / chưa hoàn tất cài đặt (`UNSETUP`)
 *   - Khu vực 2: Các TV Box đã cài đặt xong hết 100% (`SETUP_DONE`)
 * xuyên suốt:
 *   1. Màn hình Tổng quan (`#uxOvSetupZoneBar`, `#uxOvZonePendingSetup`, `#uxOvZoneCompletedSetup`)
 *   2. Màn hình Thiết bị:
 *      - Thanh lọc nhanh `#uxDevicesQuickToolbar` (`[data-ux-dflt="UNSETUP"]`, `[data-ux-dflt="SETUP_DONE"]`)
 *      - Cột danh sách bên trái `#deviceListContainer` (`#uxFleetZoneUnsetup` tách trên, `#uxFleetZoneCompleted` tách dưới)
 *      - Chế độ Theo Điểm / Phân hiệu (`#uxSitesZonePending` tách riêng Box chưa cài thông tin)
 *      - Bảng 5.000+ máy (`pending` / `setup_done`) & `#groupByModeSelect` (`SETUP_ZONES`)
 *   3. Cây đơn vị (`Khu vực Box chưa cài thông tin đơn vị`).
 */

let baseSrc = fs.readFileSync(path.join(__dirname, 'e2e-v400-frontend-dom-runtime.js'), 'utf8');
baseSrc = baseSrc.slice(0, baseSrc.indexOf('(async () => {'));
baseSrc = baseSrc.replace('replaceChild(newCh, oldCh)', 'replaceChild_existing(newCh, oldCh)');
const mod = { exports: {} };
new Function('require', 'module', 'exports', '__dirname', baseSrc + '\nmodule.exports = { createSandbox, MiniElement, buildBundles };')(require, mod, mod.exports, __dirname);
const { createSandbox, MiniElement, buildBundles } = mod.exports;

(async () => {
  console.log('=== E2E v5.8.4: TWO-ZONE SEPARATION (FULLY CONFIGURED BOXES VS UNCONFIGURED / BLANK BOXES) ===');

  // 1. Kiểm chứng Mã nguồn portal-core.js, index.html & cmis-ux.css
  console.log('[1/3] Auditing portal-core.js, index.html & cmis-ux.css 2-Zone Architecture...');
  const pkg = JSON.parse(fs.readFileSync(path.join(__env.SERVER_DIR, 'package.json'), 'utf8'));
  assert.ok(pkg.version >= '5.8.4', `package.json version (${pkg.version}) phải >= 5.8.4`);

  const feHtml = fs.readFileSync(path.join(__env.SERVER_DIR, 'frontend/index.html'), 'utf8');
  const coreJs = fs.readFileSync(path.join(__env.SERVER_DIR, 'frontend/core/portal-core.js'), 'utf8');
  const uxCss = fs.readFileSync(path.join(__env.SERVER_DIR, 'frontend/styles/cmis-ux.css'), 'utf8');

  assert.ok(feHtml.includes('data-health-filter="SETUP_DONE"') && feHtml.includes('id="healthSetupDoneCountTxt"'), 'index.html phải có chip lọc SETUP_DONE & bộ đếm #healthSetupDoneCountTxt');
  for (const mk of [
    'function describeDeviceSetupZone(d)',
    'function isDeviceFullySetup(d)',
    "pendSec.id = 'uxFleetZoneUnsetup'",
    "compSec.id = 'uxFleetZoneCompleted'",
    'Chưa cài thông tin gì',
    'Đã cài đặt xong hết',
    'Khu vực Box chưa cài thông tin đơn vị'
  ]) {
    assert.ok(coreJs.includes(mk), 'portal-core.js thiếu thành phần tách 2 khu vực cài đặt: ' + mk);
  }
  for (const cssRule of [
    '.ux-setup-zone-switch',
    '.ux-zone-pill-btn',
    '.ux-ov-zone-panel.is-pending',
    '.ux-ov-zone-panel.is-completed',
    '.ux-fleet-zone-sec.is-pending',
    '.ux-fleet-zone-sec.is-completed'
  ]) {
    assert.ok(uxCss.includes(cssRule), 'cmis-ux.css thiếu quy tắc CSS 2 khu vực: ' + cssRule);
  }
  console.log('   ✓ Static 2-Zone Architecture PASS');

  // 2. Kiểm chứng DOM Runtime với 4 TV Box trộn lẫn:
  //    - 2 Box ĐÃ CÀI ĐẶT XONG HẾT (box-done-1, box-done-2)
  //    - 1 Box MỚI TINH CHƯA CÀI THÔNG TIN GÌ (box-blank-3)
  //    - 1 Box ĐANG CÀI DỞ (box-partial-4: có đơn vị nhưng chưa nạp TK & chưa bật Trợ năng)
  console.log('[2/3] Auditing DOM Runtime Separation on Overview (#uxOvZonePendingSetup vs #uxOvZoneCompletedSetup) & Devices...');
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

  adm.core.state.overview.devices = [
    {
      deviceId: 'box-done-1', key: 'box-done-1', seqNum: 1, shortId: '001', hwBoxId: 'TVB-DONE01',
      name: 'BOX-HN-XP-01', deviceName: 'BOX-HN-XP-01', deviceCategory: 'TV_BOX',
      online: true, wsConnected: true, status: 'ok',
      provinceId: 'p1', provinceName: 'Hà Nội', wardId: 'w1', wardName: 'Phường Xuân Phương',
      unitSchoolId: 's1', schoolName: 'THPT Xuân Phương', branchId: 'b1', branchName: 'Cơ sở chính',
      location: 'Cổng chính số 1', notes: 'Thầy Minh CNTT',
      accessibilityKnown: true, accessibilityEnabled: true,
      systemHomeOsKnown: true, isDefaultHomeLauncher: true, systemHomeOsEnabled: true,
      loggedInUser: 'thpt_xp_01', config: { username: 'thpt_xp_01', hasPassword: true }
    },
    {
      deviceId: 'box-done-2', key: 'box-done-2', seqNum: 2, shortId: '002', hwBoxId: 'TVB-DONE02',
      name: 'BOX-HN-XP-02', deviceName: 'BOX-HN-XP-02', deviceCategory: 'PALUZZ_BOX',
      online: true, wsConnected: true, status: 'ok', attendanceRunning: true,
      provinceId: 'p1', provinceName: 'Hà Nội', wardId: 'w1', wardName: 'Phường Xuân Phương',
      unitSchoolId: 's1', schoolName: 'THPT Xuân Phương', branchId: 'b1', branchName: 'Cơ sở chính',
      location: 'Sảnh giáo viên', notes: 'Cô Lan',
      accessibilityKnown: true, accessibilityEnabled: true,
      systemHomeOsKnown: true, isDefaultHomeLauncher: true, systemHomeOsEnabled: true,
      loggedInUser: 'thpt_xp_cc', config: { username: 'thpt_xp_cc', hasPassword: true }
    },
    {
      deviceId: 'box-blank-3', key: 'box-blank-3', seqNum: 3, shortId: '003', hwBoxId: 'TVB-NEW003',
      name: 'Android-TV-New-03', deviceName: 'Android-TV-New-03', deviceCategory: 'TV_BOX',
      online: true, wsConnected: true, status: 'pending',
      branchId: '', location: '', loggedInUser: '',
      accessibilityKnown: true, accessibilityEnabled: false,
      systemHomeOsKnown: true, isDefaultHomeLauncher: false,
      config: {}
    },
    {
      deviceId: 'box-partial-4', key: 'box-partial-4', seqNum: 4, shortId: '004', hwBoxId: 'TVB-PART04',
      name: 'BOX-HN-CG-04', deviceName: 'BOX-HN-CG-04', deviceCategory: 'TV_BOX',
      online: false, wsConnected: false, status: 'warn',
      provinceId: 'p1', provinceName: 'Hà Nội', wardId: 'w2', wardName: 'Phường Cầu Giấy',
      unitSchoolId: 's2', schoolName: 'THCS Cầu Giấy', branchId: 'b2', branchName: 'Cơ sở 1',
      location: 'Cổng phụ', loggedInUser: '',
      accessibilityKnown: true, accessibilityEnabled: false,
      systemHomeOsKnown: true, isDefaultHomeLauncher: false,
      config: {}
    }
  ];
  adm.core.state.selectedDeviceId = 'box-done-1';

  new vm.Script(bundles.js, { filename: 'cmis-ux-v584.js' }).runInContext(adm.sandbox);
  const ux = adm.sandbox.window.__CMIS_UX__;
  adm.core.renderAll();
  for (let i = 0; i < 6; i++) await new Promise((r) => setImmediate(r));

  // Kiểm tra Tổng quan tách 2 khu vực hoàn toàn độc lập
  const ovDeck = adm.doc.getElementById('uxOverviewCommandDeck');
  const zoneBar = adm.doc.getElementById('uxOvSetupZoneBar');
  const pendZone = adm.doc.getElementById('uxOvZonePendingSetup');
  const compZone = adm.doc.getElementById('uxOvZoneCompletedSetup');
  assert.ok(ovDeck && zoneBar && pendZone && compZone, 'Tổng quan phải hiển thị thanh chuyển #uxOvSetupZoneBar và đủ 2 khu vực #uxOvZonePendingSetup + #uxOvZoneCompletedSetup');

  const fullOvHtml = ovDeck.innerHTML;
  const idxPend = fullOvHtml.indexOf('id="uxOvZonePendingSetup"');
  const idxComp = fullOvHtml.indexOf('id="uxOvZoneCompletedSetup"');
  assert.ok(idxPend > 0 && idxComp > idxPend, 'Khu vực 1 (#uxOvZonePendingSetup) phải nằm tách bạch phía trên Khu vực 2 (#uxOvZoneCompletedSetup)');
  const pendSliceHtml = fullOvHtml.slice(idxPend, idxComp);
  const compSliceHtml = fullOvHtml.slice(idxComp);

  assert.ok(
    pendSliceHtml.includes('box-blank-3') &&
    pendSliceHtml.includes('box-partial-4') &&
    pendSliceHtml.includes('Chưa cài thông tin gì') &&
    pendSliceHtml.includes('Cài thông tin') &&
    !pendSliceHtml.includes('box-done-1') &&
    !pendSliceHtml.includes('box-done-2'),
    'Khu vực 1 (#uxOvZonePendingSetup) chỉ được chứa các Box chưa cài thông tin / chưa cài xong, tuyệt đối không lẫn Box đã cài xong'
  );
  assert.ok(
    compSliceHtml.includes('box-done-1') &&
    compSliceHtml.includes('box-done-2') &&
    !compSliceHtml.includes('box-blank-3') &&
    !compSliceHtml.includes('box-partial-4'),
    'Khu vực 2 (#uxOvZoneCompletedSetup) chỉ được chứa các Box đã cài đặt xong hết, tuyệt đối không lẫn Box chưa cài'
  );

  // Lọc riêng từng khu vực trên Tổng quan
  ovDeck.querySelector('[data-ov-flt="UNSETUP"]').click();
  assert.strictEqual(ux.ovDeckFilter, 'UNSETUP');
  assert.ok(ovDeck.innerHTML.includes('id="uxOvZonePendingSetup"') && !ovDeck.innerHTML.includes('id="uxOvZoneCompletedSetup"'), 'Chọn Khu vực 1 chỉ hiển thị Khu vực Box chưa cài thông tin');

  ovDeck.querySelector('[data-ov-flt="SETUP_DONE"]').click();
  assert.strictEqual(ux.ovDeckFilter, 'SETUP_DONE');
  assert.ok(!ovDeck.innerHTML.includes('id="uxOvZonePendingSetup"') && ovDeck.innerHTML.includes('id="uxOvZoneCompletedSetup"'), 'Chọn Khu vực 2 chỉ hiển thị Khu vực Box đã cài đặt xong hết');

  ovDeck.querySelector('[data-ov-flt="ALL"]').click();

  // Kiểm tra mục 2. Thiết bị (Thanh lọc nhanh + Đồng bộ Bảng 5.000+ + Theo Điểm)
  ux.navigate('devices', { devicesSubView: 'CONSOLE' });
  for (let i = 0; i < 4; i++) await new Promise((r) => setImmediate(r));
  const qBar = adm.doc.getElementById('uxDevicesQuickToolbar');
  const chipUnsetup = qBar.querySelector('[data-ux-dflt="UNSETUP"]');
  const chipDone = qBar.querySelector('[data-ux-dflt="SETUP_DONE"]');
  assert.ok(chipUnsetup && chipDone, 'Thanh lọc nhanh Thiết bị phải có đủ 2 chip Chưa cài thông tin (2) & Đã cài xong hết (2)');
  assert.ok(
    qBar.innerHTML.includes('Chưa cài thông tin (2)') && qBar.innerHTML.includes('Đã cài xong hết (2)'),
    'Số đếm 2 khu vực trên thanh lọc Thiết bị phải chính xác (2 chưa cài, 2 đã cài xong)'
  );

  chipUnsetup.click();
  assert.deepStrictEqual(
    ux.modules.devices.getFilteredDevices().map((d) => d.deviceId).sort(),
    ['box-blank-3', 'box-partial-4'],
    'Lọc Chưa cài thông tin phải trả về đúng 2 Box chưa cài xong'
  );
  assert.strictEqual(adm.core.state.cmisDevicesTable.status, 'pending', 'Phải đồng bộ trạng thái pending sang Bảng 5.000+ máy');

  adm.doc.getElementById('uxDevicesQuickToolbar').querySelector('[data-ux-dflt="SETUP_DONE"]').click();
  assert.deepStrictEqual(
    ux.modules.devices.getFilteredDevices().map((d) => d.deviceId).sort(),
    ['box-done-1', 'box-done-2'],
    'Lọc Đã cài xong hết phải trả về đúng 2 Box đã hoàn tất 100%'
  );
  assert.strictEqual(adm.core.state.cmisDevicesTable.status, 'setup_done', 'Phải đồng bộ trạng thái setup_done sang Bảng 5.000+ máy');

  adm.doc.getElementById('uxDevicesQuickToolbar').querySelector('[data-ux-dflt="ALL"]').click();
  ux.navigate('devices', { devicesSubView: 'SITES' });
  for (let i = 0; i < 4; i++) await new Promise((r) => setImmediate(r));
  const sitesWrap = adm.doc.getElementById('uxDevicesSitesMatrixWrap');
  assert.ok(
    sitesWrap && sitesWrap.innerHTML.includes('id="uxSitesZonePending"') && sitesWrap.innerHTML.includes('box-blank-3') && sitesWrap.innerHTML.includes('Chưa cài thông tin gì'),
    'Chế độ Theo Điểm / Phân hiệu phải tách riêng khối #uxSitesZonePending ở đầu trang cho các Box chưa cài thông tin'
  );
  console.log('   ✓ Mixed Fleet 2-Zone Separation PASS');

  // 3. Kiểm chứng khi 100% TV Box đã cài đặt xong hết -> Khu vực 1 thu gọn thành 1 dòng is-empty-clean báo 0 máy
  console.log('[3/3] Auditing Clean 1-Line Collapse of Pending Zone When 100% Boxes Are Configured...');
  adm.core.state.overview.devices = adm.core.state.overview.devices.slice(0, 2);
  ux.navigate('overview');
  adm.core.renderAll();
  for (let i = 0; i < 4; i++) await new Promise((r) => setImmediate(r));
  const pendEmpty = adm.doc.getElementById('uxOvZonePendingSetup');
  const ovCleanHtml = adm.doc.getElementById('uxOverviewCommandDeck').innerHTML;
  assert.ok(
    pendEmpty && pendEmpty.className.includes('is-empty-clean') && ovCleanHtml.includes('0 TV Box chờ cài thông tin'),
    'Khi không còn máy chưa cài, Khu vực 1 phải thu gọn thành 1 dòng báo rõ 0 TV Box chờ cài thông tin'
  );
  assert.ok(
    ovCleanHtml.includes('id="uxOvZoneCompletedSetup"') && ovCleanHtml.includes('box-done-1') && ovCleanHtml.includes('box-done-2'),
    'Khu vực 2 phải hiển thị đầy đủ các Box đã cài đặt xong hết'
  );
  console.log('   ✓ Clean 1-Line Pending Zone Collapse PASS');

  console.log('\nALL v5.8.4 TWO-ZONE SEPARATION (COMPLETED SETUP VS UNCONFIGURED BOXES) CHECKS PASSED 100%!');
})().catch((err) => {
  console.error('E2E v5.8.4 FAILED:', err);
  process.exit(1);
});
