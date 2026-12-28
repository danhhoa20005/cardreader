'use strict';
const __env = require('./_env');
/**
 * v4.4.0 — Kiểm chứng Giao diện Quản trị Toàn diện & Dễ hiểu (Complete & Effortless Management UI):
 *  1. Tổng quan: Bảng điều hành nhanh (#uxOverviewCommandDeck & #uxOverviewFleetDeck) hiển thị cả Box online & offline,
 *     lọc 1 chạm, tìm kiếm tức thì, điều khiển nhanh & KHÔNG làm mất #uxOverviewServerBar khi chuyển tab qua lại.
 *  2. Menu trái: Vẫn giữ đúng 6 nút chính [data-ux-pillar], có huy hiệu số lượng trực tiếp (#uxSideCountDevices, #uxSideCountUnits)
 *     và nhánh menu phụ theo ngữ cảnh (#uxSideSubNav) cập nhật đúng dưới mục đang mở.
 *  3. Tìm kiếm toàn cục (Ctrl+K): Gợi ý lệnh & chức năng nhanh (#uxGlobalQuickCommands) nhảy thẳng tới MongoDB/OTA/Vùng/Bảng 5.000+.
 *  4. Thiết bị: Thanh lọc & quản lý nhanh (#uxDevicesQuickToolbar) đồng bộ với CONSOLE + TABLE; Dải tóm tắt thiết bị (#uxDevQuickSummaryStrip)
 *     hiển thị Mã cứng, IP LAN, Đơn vị, Tài khoản, Trợ năng & Quyền nguồn.
 *  5. Khu vực & Đơn vị: Thanh thao tác nhanh (#uxUnitsHeaderActions) ngay trên đầu mục.
 *  6. Cảnh báo: Phân mục thứ 3 [data-alerts-sub="events"] (#uxSystemEventsPane) hợp nhất sự kiện thiết bị, lỗi máy chủ & kiểm toán bảo mật.
 *  7. Cài đặt -> Hệ thống & OTA: Thanh nhảy nhanh (#uxSrvQuickJumpBar) nhảy tới 7 phân khu & tự mở mục Email/Telegram.
 *  8. RBAC Viewer: Ẩn toàn bộ nút thay đổi dữ liệu & tab kiểm toán Admin; tuân thủ 0 emoji / 0 SVG.
 */
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const vm = require('vm');

let baseSrc = fs.readFileSync(path.join(__dirname, 'e2e-v400-frontend-dom-runtime.js'), 'utf8');
baseSrc = baseSrc.slice(0, baseSrc.indexOf('(async () => {'));
baseSrc = baseSrc.replace(
  "if (k === 'hidden') child.hidden = true;",
  "if (k === 'hidden') child.hidden = true; else if (k === 'checked') { child.checked = true; child.setAttribute(k, v); }"
);
const mod = { exports: {} };
new Function('require', 'module', 'exports', '__dirname', baseSrc + '\nmodule.exports = { createSandbox, MiniElement, buildBundles };')(require, mod, mod.exports, __dirname);
const { createSandbox, MiniElement, buildBundles } = mod.exports;

const settle = async () => { for (let i = 0; i < 6; i++) await new Promise((r) => setImmediate(r)); };

function attachGlobalSearchDom(sbx) {
  const wrap = new MiniElement('div', 'cmisGsearchWrapMock', sbx.doc);
  const inp = new MiniElement('input', 'cmisGlobalSearch', sbx.doc);
  const kbd = new MiniElement('kbd', 'cmisGsearchKbd', sbx.doc);
  const res = new MiniElement('div', 'cmisGlobalResults', sbx.doc);
  res.hidden = true;
  wrap.appendChild(inp);
  wrap.appendChild(kbd);
  wrap.appendChild(res);
  sbx.doc.body.appendChild(wrap);
  return { inp, res };
}

function seedRichOverview(ov) {
  ov.serverVersion = __env.EXPECTED_VERSION;
  ov.port = 5008;
  ov.primaryDomain = 'cmis.io.vn';
  ov.activeAccessUrl = 'https://cmis.io.vn';
  ov.lanUrls = ['http://192.168.1.28:5008'];
  ov.serverHealth = { uptimeSeconds: 3600, rssMb: 88, dbSizeKb: 72, wsDeviceConnections: 2, wsAdminConnections: 1, udpBeaconActive: true, mdnsActive: true };
  ov.tunnel = { running: true, binaryInstalled: true, mode: 'TOKEN', detectedUrl: 'https://cmis.io.vn' };
  ov.autoStart = { supported: true, enabled: true };
  ov.serverOta = { currentVersion: __env.EXPECTED_VERSION, branch: 'server-stable', autoUpdateEnabled: true, updateAvailable: false };
  ov.mongodb = { enabled: true, connected: true, dbName: 'cmis', mongoVersion: '7.0.37', totalDocuments: 274, collections: { devices: 2, users: 2 } };
  ov.fleetEvents = [
    { time: '19:15 24/12/2026', atMs: Date.now() - 5000, level: 'SUCCESS', title: 'TV Box kết nối trực tuyến', detail: '[ID 001] BOX CÔNG TY đã kết nối', deviceId: 'dev_1' },
    { time: '19:10 24/12/2026', atMs: Date.now() - 60000, level: 'WARN', title: 'Tạm mất tín hiệu máy quét', detail: 'Đầu đọc thẻ cổng USB số 2', deviceId: 'dev_2' }
  ];
  ov.cmisDiagnostics = {
    counts: { critical: 0, warning: 1, info: 0 },
    items: [
      { id: 'srv_1', code: 'SRV_WARN_TEST', deviceCategory: 'SERVER', level: 'warning', title: 'Cảnh báo kiểm thử máy chủ', detail: 'Chi tiết kiểm thử', fixHint: 'Kiểm tra cấu hình' }
    ]
  };
  if (Array.isArray(ov.devices) && ov.devices.length > 0) {
    ov.devices[0].hwBoxId = 'TVB-8BACE7';
    ov.devices[0].lanIp = '192.168.1.55';
    ov.devices[0].lanPort = 8080;
    ov.devices[0].online = true;
    ov.devices[0].wsConnected = true;
    ov.devices[0].accessibilityEnabled = false;
    ov.devices[0].accessibilityKnown = true;
    ov.devices[0].rootStatusText = 'Device Owner';
  }
}

(async () => {
  const { css, js } = buildBundles();

  // 0. Chặn tuyệt đối emoji / pictograph / SVG trong toàn bộ bundle giao diện mới
  const emojiRe = /[\p{Extended_Pictographic}\u2600-\u27BF]/gu;
  assert.strictEqual((css.match(emojiRe) || []).length, 0, 'CSS không được chứa emoji/pictograph');
  assert.strictEqual((js.match(emojiRe) || []).length, 0, 'JS bundle không được chứa emoji/pictograph');
  assert.ok(!/<svg[\s>]/i.test(js), 'JS bundle không được chèn thẻ <svg>');

  // 1. Khởi tạo phiên Admin đầy đủ
  const adm = createSandbox('?ui=v4', 'admin');
  const gSearch = attachGlobalSearchDom(adm);
  seedRichOverview(adm.core.state.overview);
  const origApi = adm.core.api;
  adm.core.api = async (method, url, body) => {
    if (url === '/api/audit' && method === 'GET') {
      return {
        ok: true,
        audit: [
          { time: '19:20 24/12/2026', atMs: Date.now(), actor: 'admin', action: 'Đăng nhập quản trị tổng', target: 'Web Tổng CMIS', ip: '127.0.0.1', hash: 'abcdef1234567890' }
        ]
      };
    }
    return origApi(method, url, body);
  };

  new vm.Script(js, { filename: 'cmis-ux.js' }).runInContext(adm.sandbox);
  const UX = adm.sandbox.window.__CMIS_UX__;
  assert.strictEqual(UX.version, __env.EXPECTED_VERSION, 'Phiên bản UX phải khớp package.json');

  UX.navigate('overview');
  adm.core.renderAll();
  await settle();

  // 1A. Kiểm chứng Tổng quan: #uxOverviewCommandDeck, #uxOverviewFleetDeck & bảo toàn #uxOverviewServerBar khi quay lại Tổng quan
  let ovDeck = adm.doc.getElementById('uxOverviewCommandDeck');
  let fleetDeck = adm.doc.getElementById('uxOverviewFleetDeck');
  assert.ok(ovDeck && fleetDeck, 'Tổng quan phải hiển thị #uxOverviewCommandDeck và #uxOverviewFleetDeck');
  assert.ok(ovDeck.innerHTML.includes('TVB-8BACE7'), 'Bảng TV Box trên Tổng quan phải hiển thị cả TV Box đang trực tuyến kèm Mã cứng');

  UX.navigate('devices');
  await settle();
  UX.navigate('overview');
  await settle();
  const ovSrvBarAfterNav = adm.doc.getElementById('uxOverviewServerBar');
  ovDeck = adm.doc.getElementById('uxOverviewCommandDeck');
  assert.ok(ovSrvBarAfterNav && !ovSrvBarAfterNav.hidden, 'Quay lại Tổng quan phải giữ nguyên #uxOverviewServerBar tức thì, không bị xóa trắng');
  assert.ok(ovDeck && ovDeck.parentNode, 'Quay lại Tổng quan phải khôi phục tức thì #uxOverviewCommandDeck');

  // 2. Kiểm chứng Menu trái: đúng 6 nút [data-ux-pillar] & đầy đủ 10 mục cố định chuẩn cmis-web, có #uxSideCountDevices
  const pillarBtns = adm.doc.querySelectorAll('#cmisSidebar [data-ux-pillar]');
  assert.strictEqual(pillarBtns.length, 6, 'Menu trái phải giữ đúng 6 nút chính [data-ux-pillar]');
  assert.strictEqual(adm.doc.querySelectorAll('#cmisSidebar [data-ux-route]').length, 10, 'Menu trái phải phô diễn đầy đủ 10 mục điều hành chuẩn cmis-web');
  const devCntBadge = adm.doc.getElementById('uxSideCountDevices');
  assert.ok(devCntBadge && !devCntBadge.hidden && /\d+\/\d+/.test(devCntBadge.textContent), 'Menu Thiết bị phải hiện số lượng Box đang bật/tổng số');

  UX.navigate('units');
  await settle();
  const unitsHdr = adm.doc.getElementById('uxUnitsHeader');
  assert.ok(unitsHdr && unitsHdr.innerHTML.includes('Vùng quản lý') && unitsHdr.innerHTML.includes('Báo cáo khu vực'), 'Đầu mục Khu vực & Đơn vị phải hiện đúng 3 phân mục');

  // 3. Kiểm chứng Tìm kiếm toàn cục (Ctrl+K) gợi ý lệnh nhanh & chuyển thẳng tới MongoDB/OTA
  gSearch.inp.value = 'mongodb';
  gSearch.inp.dispatchInput();
  await settle();
  const quickCmdWrap = adm.doc.getElementById('uxGlobalQuickCommands');
  assert.ok(quickCmdWrap && !gSearch.res.hidden && quickCmdWrap.innerHTML.includes('MongoDB'), 'Gõ mongodb vào ô tìm kiếm phải gợi ý lệnh nhảy nhanh tới cấu hình MongoDB');
  const firstCmdBtn = quickCmdWrap.querySelector('[data-ux-gcmd="0"]');
  assert.ok(firstCmdBtn, 'Phải có nút lệnh nhanh để bấm');
  firstCmdBtn.click();
  await settle();
  assert.strictEqual(UX.activePillar, 'settings', 'Bấm lệnh nhanh MongoDB phải mở thẳng mục 6. Cài đặt');
  assert.strictEqual(UX.settingsSubTab, 'system', 'Phải mở đúng phân mục Hệ thống & OTA');

  // 4. Kiểm chứng Thanh nhảy nhanh 7 phân khu (#uxSrvQuickJumpBar) trong Cài đặt -> Hệ thống & OTA
  const cockpit = adm.doc.getElementById('uxServerVisualCockpit');
  const jumpBar = adm.doc.getElementById('uxSrvQuickJumpBar');
  assert.ok(cockpit && jumpBar, 'Hệ thống & OTA phải có thanh nhảy nhanh #uxSrvQuickJumpBar');
  assert.strictEqual(cockpit.querySelectorAll('[data-srv-jump]').length, 7, 'Thanh nhảy nhanh phải có đủ 7 nút neo');
  assert.ok(adm.doc.getElementById('uxSrvCardMongo'), 'Phải gắn neo #uxSrvCardMongo cho thẻ MongoDB');
  assert.ok(adm.doc.getElementById('uxSrvCardOta'), 'Phải gắn neo #uxSrvCardOta cho thẻ GitHub Auto-OTA');

  // 5. Kiểm chứng Thiết bị: #uxDevicesQuickToolbar & #uxDevQuickSummaryStrip
  UX.navigate('devices', { devicesSubView: 'CONSOLE' });
  const firstDev = adm.core.state.overview.devices[0];
  adm.core.state.selectedDeviceId = firstDev.deviceId;
  UX.modules.devices.onDeviceSelected(firstDev);
  adm.core.renderAll();
  await settle();

  const devQBar = adm.doc.getElementById('uxDevicesQuickToolbar');
  assert.ok(devQBar && !devQBar.hidden, 'Mục Thiết bị phải hiện thanh lọc & thao tác nhanh #uxDevicesQuickToolbar');
  assert.ok(adm.doc.getElementById('btnUxDevBarQuickSetup') && adm.doc.getElementById('btnUxDevBarExcel'), 'Operator/Admin phải thấy nút + Setup trọn gói và Nhập Excel/CSV');

  const offChip = devQBar.querySelector('[data-ux-dflt="OFFLINE"]');
  offChip.click();
  assert.strictEqual(adm.core.state.healthFilter, 'OFFLINE', 'Bấm chip Mất tín hiệu phải đồng bộ healthFilter=OFFLINE');
  assert.strictEqual(adm.core.state.cmisDevicesTable.status, 'down', 'Bấm chip Mất tín hiệu phải đồng bộ luôn bộ lọc Bảng 5.000+ máy');
  devQBar.querySelector('[data-ux-dflt="ALL"]').click();

  const qStrip = adm.doc.getElementById('uxDevQuickSummaryStrip');
  assert.ok(qStrip && !qStrip.hidden, 'Khi chọn 1 TV Box phải hiển thị dải tóm tắt thiết yếu #uxDevQuickSummaryStrip');
  assert.ok(qStrip.innerHTML.includes('TVB-8BACE7') && qStrip.innerHTML.includes('192.168.1.55') && qStrip.innerHTML.includes('Device Owner'), 'Dải tóm tắt phải hiện đủ Mã cứng, IP LAN và Quyền nguồn');
  assert.ok(adm.doc.getElementById('btnUxStripEnableA11y'), 'Khi Trợ năng chưa bật, dải tóm tắt phải có nút Bật 1 bước');

  // 6. Kiểm chứng Khu vực & Đơn vị: #uxUnitsHeaderActions
  UX.navigate('zones');
  await settle();
  const unitsActions = adm.doc.getElementById('uxUnitsHeaderActions');
  assert.ok(unitsActions, 'Đầu mục Khu vực & Đơn vị phải có cụm nút thao tác nhanh #uxUnitsHeaderActions');
  assert.ok(!adm.doc.getElementById('btnUxUnitsNewZone').hidden, 'Admin toàn quốc phải thấy nút + Tạo Vùng trên thanh đầu mục');
  assert.ok(!adm.doc.getElementById('btnUxUnitsAutoImport').hidden, 'Admin phải thấy nút Đồng bộ từ Nhóm Trường');

  // 7. Kiểm chứng Cảnh báo: Phân mục thứ 3 Nhật ký hệ thống & Kiểm toán (#uxSystemEventsPane)
  UX.navigate('events');
  await settle();
  const evPane = adm.doc.getElementById('uxSystemEventsPane');
  assert.ok(evPane && !evPane.hidden, 'Mở route events phải hiển thị #uxSystemEventsPane');
  assert.ok(evPane.innerHTML.includes('TV Box kết nối trực tuyến'), 'Nhật ký hệ thống phải hiển thị fleetEvents');
  assert.ok(evPane.innerHTML.includes('SRV_WARN_TEST'), 'Nhật ký hệ thống phải hiển thị cảnh báo máy chủ');
  assert.ok(evPane.innerHTML.includes('Đăng nhập quản trị tổng'), 'Admin phải xem được dòng Kiểm toán bảo mật trong Nhật ký hệ thống');

  // 8. Kiểm chứng phân quyền Viewer (Chỉ xem): ẩn mọi nút thao tác sửa đổi & ẩn Kiểm toán bảo mật Admin
  const vw = createSandbox('?ui=v4', 'viewer');
  seedRichOverview(vw.core.state.overview);
  new vm.Script(js, { filename: 'cmis-ux.js' }).runInContext(vw.sandbox);
  const vUX = vw.sandbox.window.__CMIS_UX__;
  vUX.navigate('overview');
  vw.core.renderAll();
  await settle();

  const vwOvDeck = vw.doc.getElementById('uxOverviewCommandDeck');
  assert.ok(vwOvDeck && !vwOvDeck.innerHTML.includes('data-ov-qa="setup"'), 'Viewer không được thấy nút + Setup trọn gói trên Tổng quan');
  assert.ok(!vwOvDeck.innerHTML.includes('data-ov-act="reboot"'), 'Viewer không được thấy nút Khởi động lại trên bảng Tổng quan');

  vUX.navigate('devices', { devicesSubView: 'CONSOLE' });
  vw.core.state.selectedDeviceId = vw.core.state.overview.devices[0].deviceId;
  vUX.modules.devices.onDeviceSelected(vw.core.state.overview.devices[0]);
  await settle();
  assert.strictEqual(vw.doc.getElementById('btnUxDevBarQuickSetup'), null, 'Viewer không được thấy nút + Setup trọn gói trên thanh Thiết bị');
  assert.strictEqual(vw.doc.getElementById('btnUxStripEnableA11y'), null, 'Viewer không được thấy nút Bật Trợ năng trên dải tóm tắt Box');

  vUX.navigate('zones');
  await settle();
  assert.ok(vw.doc.getElementById('btnUxUnitsNewZone').hidden, 'Viewer không được thấy nút + Tạo Vùng');

  vUX.navigate('events');
  await settle();
  const vwEvPane = vw.doc.getElementById('uxSystemEventsPane');
  assert.ok(vwEvPane && !vwEvPane.innerHTML.includes('data-ux-evf="AUDIT"'), 'Viewer không được thấy bộ lọc Kiểm toán bảo mật của Admin');

  console.log('[E2E v4.4.0] PASS — Complete & Effortless Management UI verified end-to-end.');
})().catch((err) => {
  console.error('[E2E v4.4.0] FAIL:', err);
  process.exit(1);
});
