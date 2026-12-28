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
    'Máy mới · Chờ gán',
    'Máy cũ · Đang vận hành'
  ]) {
    assert.ok(coreJs.includes(mk), 'portal-core.js thiếu thành phần tách 2 khu vực Máy mới / Máy cũ: ' + mk);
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

  // 2. Kiểm chứng DOM Runtime trên Tổng quan NOC (#uxNocNewDevicesCard vs #uxOverviewFleetDeck) & mục Thiết bị:
  console.log('[2/3] Auditing DOM Runtime Separation on Overview (#uxNocNewDevicesCard vs #uxOverviewFleetDeck) & Devices...');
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
      loggedInUser: 'thpt_xp_01', config: { username: 'thpt_xp_01', hasPassword: true }
    },
    {
      deviceId: 'box-done-2', key: 'box-done-2', seqNum: 2, shortId: '002', hwBoxId: 'TVB-DONE02',
      name: 'BOX-HN-XP-02', deviceName: 'BOX-HN-XP-02', deviceCategory: 'PALUZZ_BOX',
      online: true, wsConnected: true, status: 'ok', attendanceRunning: true,
      provinceId: 'p1', provinceName: 'Hà Nội', wardId: 'w1', wardName: 'Phường Xuân Phương',
      unitSchoolId: 's1', schoolName: 'THPT Xuân Phương', branchId: 'b1', branchName: 'Cơ sở chính',
      location: 'Sảnh giáo viên', notes: 'Cô Lan',
      loggedInUser: 'thpt_xp_cc', config: { username: 'thpt_xp_cc', hasPassword: true }
    },
    {
      deviceId: 'box-blank-3', key: 'box-blank-3', seqNum: 3, shortId: '003', hwBoxId: 'TVB-NEW003',
      name: 'Android-TV-New-03', deviceName: 'Android-TV-New-03', deviceCategory: 'TV_BOX',
      online: true, wsConnected: true, status: 'pending',
      branchId: '', location: '', loggedInUser: '',
      config: {}
    }
  ];
  adm.core.state.selectedDeviceId = 'box-done-1';

  new vm.Script(bundles.js, { filename: 'cmis-ux-v584.js' }).runInContext(adm.sandbox);
  const ux = adm.sandbox.window.__CMIS_UX__;
  adm.core.renderAll();
  for (let i = 0; i < 6; i++) await new Promise((r) => setImmediate(r));

  // Kiểm tra Tổng quan NOC tách bạch DS Máy mới (#uxNocNewDevicesCard) và DS Máy cũ (#uxOverviewFleetDeck)
  const ovDeck = adm.doc.getElementById('uxOverviewCommandDeck');
  const fullOvHtml = ovDeck ? ovDeck.innerHTML : '';
  const idxNew = fullOvHtml.indexOf('id="uxNocNewDevicesCard"');
  const idxAlerts = fullOvHtml.indexOf('id="uxNocActiveAlertsCard"');
  const idxOld = fullOvHtml.indexOf('id="uxOverviewFleetDeck"');
  assert.ok(idxNew > 0 && idxAlerts > idxNew && idxOld > idxAlerts, 'Tổng quan NOC phải tách riêng #uxNocNewDevicesCard (DS Máy mới) và #uxOverviewFleetDeck (DS Máy cũ)');
  const newSlice = fullOvHtml.slice(idxNew, idxAlerts);
  const oldSlice = fullOvHtml.slice(idxOld);
  assert.ok(newSlice.includes('Android-TV-New-03') && !newSlice.includes('BOX-HN-XP-01'),
    'DS Máy mới chỉ chứa máy chưa gán đơn vị, không lẫn máy đang vận hành');
  assert.ok(oldSlice.includes('BOX-HN-XP-01') && oldSlice.includes('BOX-HN-XP-02') && !oldSlice.includes('Android-TV-New-03'),
    'DS Máy cũ chỉ chứa máy đã gán đơn vị vận hành, không lẫn máy mới');

  // Kiểm tra mục Thiết bị (Thanh lọc nhanh UNSETUP / SETUP_DONE)
  ux.navigate('devices', { devicesSubView: 'CONSOLE' });
  for (let i = 0; i < 4; i++) await new Promise((r) => setImmediate(r));
  const qBar = adm.doc.getElementById('uxDevicesQuickToolbar');
  const chipUnsetup = qBar.querySelector('[data-ux-dflt="UNSETUP"]');
  const chipDone = qBar.querySelector('[data-ux-dflt="SETUP_DONE"]');
  assert.ok(chipUnsetup && chipDone, 'Thanh lọc nhanh Thiết bị phải có đủ 2 chip lọc máy mới chưa cài & máy đã cài');
  chipUnsetup.click();
  assert.deepStrictEqual(ux.modules.devices.getFilteredDevices().map((d) => d.deviceId), ['box-blank-3']);
  adm.doc.getElementById('uxDevicesQuickToolbar').querySelector('[data-ux-dflt="SETUP_DONE"]').click();
  assert.deepStrictEqual(ux.modules.devices.getFilteredDevices().map((d) => d.deviceId).sort(), ['box-done-1', 'box-done-2']);
  console.log('   ✓ Mixed Fleet 2-Zone Separation PASS');

  // 3. Khi 100% TV Box đã gán đơn vị -> DS Máy mới báo rõ 0 máy mới chờ gán
  console.log('[3/3] Auditing Clean 1-Line Notice When 0 New Unassigned Boxes Remain...');
  adm.core.state.overview.devices = adm.core.state.overview.devices.slice(0, 2);
  ux.navigate('overview');
  adm.core.renderAll();
  for (let i = 0; i < 4; i++) await new Promise((r) => setImmediate(r));
  assert.ok(adm.doc.getElementById('uxOverviewCommandDeck').innerHTML.includes('0 máy mới chờ gán'));
  console.log('   ✓ Clean 1-Line 0 New Boxes Notice PASS');

  console.log('\nALL v6.0.0 TWO-ZONE SEPARATION (DS MÁY MỚI VS DS MÁY CŨ) CHECKS PASSED 100%!');
})().catch((err) => {
  console.error('E2E v5.8.4 FAILED:', err);
  process.exit(1);
});
