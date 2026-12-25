'use strict';
const __env = require('./_env');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

/**
 * v5.6.1 — Kiểm chứng chuẩn vận hành 100% TV Box chưa Root (Gỡ bỏ toàn bộ nút cài 1 nút / Mở khóa 1 chạm Root,
 * bắt buộc cài đặt và bật trực tiếp trên máy TV Box):
 *  1. CMIS Web Tổng (v5.6.1): Gỡ sạch các nút UI "Mở khóa Toàn quyền 1 chạm" / "Mở khóa Root" / "Mở khóa quyền nguồn 1 chạm"
 *     trên Bảng hướng dẫn trên Box (#uxDevOnBoxSetupGuideBanner), Cổng khóa Tab 3 (#uxDevConfigPermLockGate),
 *     Bảng quản trị OTA (#uxDevConfigPane), Thanh thao tác hàng loạt (#cmisContextualBulkBar) và Bàn điều khiển thiết bị.
 *  2. Hướng dẫn & thông báo khóa đăng nhập nói rõ: "Máy TV Box chưa Root — phải dùng Remote/Chuột cài trực tiếp trên máy".
 *  3. Hợp đồng xuyên repo Android (CardReader v3.3.5 & Paluzz v3.3.5):
 *     - CardReader: gỡ sạch #btnGateUnlockOneClick, #btnUnlockBoxOneClick, #btnLanBannerUnlockAll, #btnSettingsLockUnlockAll.
 *     - Paluzz: gỡ sạch onAutoUnlockAllOneClick / "Mở khóa Toàn quyền 1 chạm" trên StartupPermissionsScreen & cổng :8080,
 *       gỡ nút "Nạp quyền Nguồn/OTA" trong DeviceHealthCard.
 */

let baseSrc = fs.readFileSync(path.join(__dirname, 'e2e-v400-frontend-dom-runtime.js'), 'utf8');
baseSrc = baseSrc.slice(0, baseSrc.indexOf('(async () => {'));
baseSrc = baseSrc.replace('replaceChild(newCh, oldCh)', 'replaceChild_existing(newCh, oldCh)');
const mod = { exports: {} };
new Function('require', 'module', 'exports', '__dirname', baseSrc + '\nmodule.exports = { createSandbox, MiniElement, buildBundles };')(require, mod, mod.exports, __dirname);
const { createSandbox, MiniElement, buildBundles } = mod.exports;

(async () => {
  const { js } = buildBundles();
  const adm = createSandbox('?ui=v4', 'admin');

  adm.core.state.overview.devices = [
    {
      deviceId: 'unrooted-box-1', key: 'unrooted-box-1', seqNum: 1, shortId: '001', hwBoxId: 'TVB-561001',
      name: 'Box Cổng Trường Chưa Root', deviceName: 'Box Cổng Trường Chưa Root', deviceCategory: 'TV_BOX',
      online: true, wsConnected: true, status: 'warn', appVersion: '3.3.5',
      rooted: false, isDeviceOwner: false,
      provinceId: 'p1', provinceName: 'Hà Nội', wardId: 'w1', wardName: 'Cầu Giấy',
      unitSchoolId: 's1', schoolName: 'THCS Cầu Giấy', branchId: 'b1', branchName: 'Cơ sở 1',
      lanIp: '192.168.1.88', accessibilityKnown: true, accessibilityEnabled: false,
      systemHomeOsKnown: true, isDefaultHomeLauncher: false,
      allMandatoryPermissionsGranted: false, grantedMandatoryPermissions: 0, totalMandatoryPermissions: 5,
      usbScannersCount: 1, loggedInUser: ''
    }
  ];
  adm.core.state.selectedDeviceId = 'unrooted-box-1';
  if (!adm.doc.getElementById('cmisGlobalSearch')) {
    adm.doc.body.appendChild(new MiniElement('input', 'cmisGlobalSearch', adm.doc));
    adm.doc.body.appendChild(new MiniElement('div', 'cmisGlobalResults', adm.doc));
  }

  new vm.Script(js, { filename: 'cmis-ux.js' }).runInContext(adm.sandbox);
  const UX = adm.sandbox.window.__CMIS_UX__;
  assert.strictEqual(UX.version, __env.EXPECTED_VERSION);

  // 1. Kiểm chứng Chi tiết thiết bị & Tab 3 Cấu hình: 0 còn nút cài 1 nút / Mở khóa 1 chạm Root
  UX.navigate('devices', { devicesSubView: 'CONSOLE' });
  adm.core.renderAll();

  const onBoxBanner = adm.doc.getElementById('uxDevOnBoxSetupGuideBanner');
  assert.ok(onBoxBanner && !onBoxBanner.hidden, 'Phải hiển thị khung hướng dẫn cài trực tiếp trên TV Box');
  assert.strictEqual(adm.doc.getElementById('btnUxOnBoxUnlockAll'), null,
    'Phải gỡ bỏ hoàn toàn nút #btnUxOnBoxUnlockAll (Mở khóa Toàn quyền 1 chạm Root)');
  assert.ok(!onBoxBanner.innerHTML.includes('Mở khóa Toàn quyền 1 chạm') && onBoxBanner.innerHTML.includes('chưa Root'),
    'Khung hướng dẫn trên Box phải nói rõ máy chưa Root cần cài trực tiếp trên máy');

  UX.modules.devices.setDetailTab('config');
  const cfgPane = adm.doc.getElementById('uxDevConfigPane');
  assert.ok(cfgPane, 'Phải có khung Tab 3 Cấu hình');
  assert.strictEqual(adm.doc.getElementById('btnUxCfgLockUnlockAll'), null,
    'Cổng khóa đăng nhập Tab 3 phải gỡ bỏ hoàn toàn nút #btnUxCfgLockUnlockAll');
  assert.strictEqual(adm.doc.getElementById('btnUxCfgUnlockRoot'), null,
    'Khung Quản trị Box ở Tab 3 phải gỡ bỏ hoàn toàn nút #btnUxCfgUnlockRoot (Mở khóa quyền Root)');
  assert.ok(adm.doc.getElementById('btnUxCfgOpenA11y') && adm.doc.getElementById('btnUxCfgSetHomeOs'),
    'Tab 3 phải cung cấp đủ 2 nút hỗ trợ mở trang Cài đặt Trợ năng & Hệ điều hành trên màn hình TV');
  assert.ok(cfgPane.innerHTML.includes('chưa Root'), 'Cổng khóa đăng nhập ở Tab 3 phải ghi rõ máy TV Box chưa Root');

  // 2. Kiểm chứng Thanh Hàng loạt & HTML Portal: 0 còn nút Mở khóa Root / Mở khóa 1 chạm
  UX.modules.bulk.selectIds(['unrooted-box-1']);
  const bulkBar = adm.doc.getElementById('cmisContextualBulkBar');
  assert.ok(bulkBar && !bulkBar.hidden);
  assert.ok(!bulkBar.innerHTML.includes('unlock_system_permissions'),
    'Thanh thao tác hàng loạt phải gỡ bỏ nút cài 1 nút unlock_system_permissions');

  const indexHtml = fs.readFileSync(path.join(__env.SERVER_DIR, 'frontend/index.html'), 'utf8');
  assert.ok(!indexHtml.includes('Mở khóa Root') && !indexHtml.includes('data-reset-fix-unlock'),
    'Giao diện HTML Web Tổng phải gỡ sạch nút Mở khóa Root và nút Mở khóa quyền nguồn 1 chạm');
  console.log('[PASS] 1/2 CMIS Web Tổng v5.6.1 đã gỡ bỏ toàn bộ nút cài 1 nút Root và đồng bộ hướng dẫn cài trực tiếp trên máy.');

  // 3. Hợp đồng xuyên repo Android (CardReader v3.3.5 & Paluzz v3.3.5)
  if (__env.crossRepo('e2e-v561-unrooted-manual-onbox-only.js')) {
    const crVer = fs.readFileSync(path.join(__env.CARDREADER_DIR, 'version.properties'), 'utf8');
    const crCode = Number((crVer.match(/VERSION_CODE=(\d+)/) || [])[1] || 0);
    assert.ok(crCode >= 30305, `CardReader VERSION_CODE (${crCode}) phải >= 30305 (v3.3.5)`);
    const crMainXml = fs.readFileSync(path.join(__env.CARDREADER_DIR, 'app/src/main/res/layout/activity_main.xml'), 'utf8');
    const crMainKt = fs.readFileSync(path.join(__env.CARDREADER_DIR, 'app/src/main/java/com/example/cardreader/MainActivity.kt'), 'utf8');
    const crLanHtml = fs.readFileSync(path.join(__env.CARDREADER_DIR, 'app/src/main/assets/lan_portal/index.html'), 'utf8');
    assert.ok(!crMainXml.includes('btnGateUnlockOneClick') && !crMainXml.includes('btnUnlockBoxOneClick') && !crMainKt.includes('btnGateUnlockOneClick'),
      'CardReader màn hình TV phải gỡ sạch nút btnGateUnlockOneClick và btnUnlockBoxOneClick');
    assert.ok(!crLanHtml.includes('btnLanBannerUnlockAll') && !crLanHtml.includes('btnSettingsLockUnlockAll') && !crLanHtml.includes('Mở khóa Toàn quyền 1 chạm'),
      'CardReader cổng :8686 phải gỡ sạch nút Mở khóa Toàn quyền 1 chạm');

    const pzGradle = fs.readFileSync(path.join(__env.PALUZZ_DIR, 'app/build.gradle.kts'), 'utf8');
    const pzCode = Number((pzGradle.match(/versionCode\s*=\s*(\d+)/) || [])[1] || 0);
    assert.ok(pzCode >= 30305, `Paluzz versionCode (${pzCode}) phải >= 30305 (v3.3.5)`);
    const pzPermScreen = fs.readFileSync(path.join(__env.PALUZZ_DIR, 'app/src/main/java/com/edusing/chamcongtvbox/presentation/permissions/StartupPermissionsScreen.kt'), 'utf8');
    const pzHealthCard = fs.readFileSync(path.join(__env.PALUZZ_DIR, 'app/src/main/java/com/edusing/chamcongtvbox/presentation/settings/DeviceHealthCard.kt'), 'utf8');
    const pzWebHtml = fs.readFileSync(path.join(__env.PALUZZ_DIR, 'app/src/main/assets/web_console.html'), 'utf8');
    assert.ok(!pzPermScreen.includes('onAutoUnlockAllOneClick') && !pzPermScreen.includes('Mở khóa Toàn quyền 1 chạm'),
      'Paluzz màn hình cổng quyền bắt buộc phải gỡ sạch nút Mở khóa Toàn quyền 1 chạm');
    assert.ok(!pzHealthCard.includes('Nạp quyền Nguồn/OTA') && !pzHealthCard.includes('unlockAllTvBoxPermissionsOneClick'),
      'Paluzz DeviceHealthCard phải gỡ bỏ nút Nạp quyền Nguồn/OTA 1 chạm');
    assert.ok(!pzWebHtml.includes('Mở khóa Toàn quyền 1 chạm') && !pzWebHtml.includes("tvSysAction('unlock_system_permissions')"),
      'Paluzz cổng :8080 phải gỡ sạch nút Mở khóa Toàn quyền 1 chạm');
    console.log('[PASS] 2/2 Cả 2 ứng dụng Android TV Box v3.3.5 đã gỡ sạch nút cài 1 nút và hướng dẫn cài trực tiếp trên máy chưa Root.');
  }

  console.log('\nALL v5.6.1 UNROOTED MANUAL ON-BOX SETUP E2E CHECKS PASSED 100%!');
})().catch((err) => {
  console.error('E2E v5.6.1 FAILED:', err);
  process.exit(1);
});
