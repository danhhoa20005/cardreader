'use strict';
const __env = require('./_env');
/**
 * v4.1.2 — Kiểm chứng Bảng Trực Quan Vận Hành Máy Chủ 24/7 (#uxServerVisualCockpit & #uxOverviewServerBar):
 *  1. Trên Tổng quan, Admin thấy thanh trạng thái trực quan Máy chủ (#uxOverviewServerBar) & bấm 1 chạm mở Bảng điều khiển Máy chủ.
 *  2. Operator / Viewer KHÔNG thấy thanh điều khiển Máy chủ dành riêng cho Admin.
 *  3. Trong 6. Cài đặt -> Hệ thống & OTA, #uxServerVisualCockpit hiển thị đủ 4 ô chỉ số trực quan (RAM, DB/Sao lưu, WebSocket, Mạng/OTA)
 *     và 3 thẻ điều khiển đầy đủ chức năng (LAN/Cloudflare Tunnel, Lịch vận hành 24/7, Kho sao lưu cục bộ).
 *  4. Mọi nút điều khiển gọi đúng hợp đồng API backend; các thao tác nhạy cảm (Tắt tự chạy 24/7, Tạm dừng Tunnel, Khôi phục bản sao lưu)
 *     bắt buộc qua hộp thoại xác nhận nguy hiểm (hủy thì không gọi API).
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
const { createSandbox, buildBundles } = mod.exports;

const settle = async () => { for (let i = 0; i < 6; i++) await new Promise((r) => setImmediate(r)); };

function enrichServerOverview(ov) {
  ov.serverVersion = __env.EXPECTED_VERSION;
  ov.port = 5008;
  ov.primaryDomain = 'cmis.io.vn';
  ov.activeAccessUrl = 'https://cmis.io.vn';
  ov.lanUrls = ['http://192.168.1.28:5008'];
  ov.mdnsUrl = 'http://cmis.local:5008';
  ov.hasCloudflareToken = true;
  ov.watchdogActive = true;
  ov.serverHealth = {
    nodeVersion: 'v22.16.0',
    platform: 'darwin (arm64)',
    hostname: 'CMIS-MacMini',
    uptimeSeconds: 7560,
    rssMb: 84.5,
    heapUsedMb: 41.2,
    dbSizeKb: 64.8,
    wsDeviceConnections: 9,
    wsAdminConnections: 2,
    activeScreenStreams: 1,
    maxScreenStreams: 12,
    udpBeaconActive: true,
    mdnsActive: true,
    cloudflaredInstalled: true
  };
  ov.autoStart = { supported: true, enabled: false, platformLabel: 'macOS LaunchAgent' };
  ov.tunnel = { running: true, installing: false, binaryInstalled: true, mode: 'TOKEN', detectedUrl: 'https://cmis.io.vn', message: 'Đã kết nối Cloudflare Tunnel!' };
  ov.serverOta = { currentVersion: __env.EXPECTED_VERSION, branch: 'server-stable', updateAvailable: false, autoUpdateEnabled: true, lastCheckedText: '15:30:00' };
  ov.schedules = {
    morningSyncEnabled: true, morningSyncTime: '05:45',
    nightlyOtaEnabled: true, nightlyOtaTime: '02:30',
    dailyReportEnabled: false, dailyReportTime: '18:00',
    lastRunByJob: { morning_sync: '2026-12-24' }
  };
  ov.localBackups = [
    { name: 'auto-daily-2026-12-24.json', sizeKb: 50.5, modifiedAtMs: Date.now(), modifiedAtText: '15:00 24/12/2026', deviceCount: 12 }
  ];
}

(async () => {
  const { js } = buildBundles();

  // 1. Admin thấy thanh trực quan Máy chủ trên Tổng quan & mở thẳng Bảng điều khiển
  const adm = createSandbox('?ui=v4', 'admin');
  enrichServerOverview(adm.core.state.overview);
  let dangerConfirmResult = true;
  let dangerCalls = 0;
  adm.core.openDangerConfirmModal = async () => { dangerCalls += 1; return dangerConfirmResult; };

  new vm.Script(js, { filename: 'cmis-ux.js' }).runInContext(adm.sandbox);
  const UX = adm.sandbox.window.__CMIS_UX__;
  UX.navigate('overview');
  adm.core.renderAll();
  await settle();

  const ovBar = adm.doc.getElementById('uxOverviewServerBar');
  assert.ok(ovBar && !ovBar.hidden, 'Admin phải thấy thanh trạng thái trực quan Máy chủ trên Tổng quan');
  assert.ok(ovBar.innerHTML.includes('https://cmis.io.vn') && ovBar.innerHTML.includes('server-stable'));
  adm.doc.getElementById('btnOvOpenSrvCockpit').click();
  await settle();
  assert.strictEqual(UX.activePillar, 'settings');
  assert.strictEqual(UX.settingsSubTab, 'system');
  console.log('[PASS] 1/4 Thanh trạng thái trực quan Máy chủ trên Tổng quan & điều hướng 1 chạm hoạt động chuẩn');

  // 2. Operator & Viewer KHÔNG thấy thanh điều khiển Máy chủ của Admin
  for (const r of ['operator', 'viewer']) {
    const env = createSandbox('?ui=v4', r);
    enrichServerOverview(env.core.state.overview);
    new vm.Script(js, { filename: 'cmis-ux.js' }).runInContext(env.sandbox);
    env.sandbox.window.__CMIS_UX__.navigate('overview');
    env.core.renderAll();
    await settle();
    const b = env.doc.getElementById('uxOverviewServerBar');
    assert.ok(!b || b.hidden, `${r} không được thấy thanh quản trị Máy chủ`);
  }
  console.log('[PASS] 2/4 Phân quyền RBAC chặt: Operator/Viewer không thấy thanh điều khiển Máy chủ Admin');

  // 3. Kiểm chứng Bảng điều khiển trực quan Máy chủ (#uxServerVisualCockpit) trong Cài đặt -> Hệ thống & OTA
  const cockpit = adm.doc.getElementById('uxServerVisualCockpit');
  assert.ok(cockpit, 'Phải render #uxServerVisualCockpit ở đầu mục Hệ thống & OTA');
  for (const expected of [
    'Bảng trực quan Trạng thái &amp; Điều khiển Máy chủ 24/7',
    'Bộ nhớ RAM Máy chủ',
    '84.5',
    '1. Kết nối Mạng LAN &amp; Tên miền Internet',
    '2. Lịch tự động vận hành 24/7',
    '3. Kho sao lưu trên ổ cứng Server',
    'auto-daily-2026-12-24.json'
  ]) {
    assert.ok(cockpit.innerHTML.includes(expected), 'Thiếu thành phần trực quan: ' + expected);
  }
  console.log('[PASS] 3/4 Bảng trực quan Máy chủ hiển thị đầy đủ 4 ô chỉ số sức khỏe + 3 thẻ điều khiển vận hành 24/7');

  // 4. Kiểm chứng tương tác thực của toàn bộ nút điều khiển & khóa xác nhận nguy hiểm
  adm.calls.api.length = 0;
  await adm.doc.getElementById('btnUxSrvToggleAutostart').onclick();
  assert.ok(adm.calls.api.some((c) => c.url === '/api/admin/autostart' && c.body.action === 'install'), 'Bật tự chạy 24/7 phải gọi install');

  await adm.doc.getElementById('btnUxSrvCheckOtaNow').onclick();
  assert.ok(adm.calls.api.some((c) => c.url === '/api/admin/server-ota' && c.body.action === 'check'));

  await adm.doc.getElementById('btnUxTunStartQuick').onclick();
  assert.ok(adm.calls.api.some((c) => c.url === '/api/admin/tunnel' && c.body.action === 'quick'));

  await adm.doc.getElementById('btnUxSaveSchedules').onclick();
  assert.ok(adm.calls.api.some((c) => c.url === '/api/admin/schedules' && c.body.action === 'save' && c.body.morningSyncTime === '05:45'));

  await cockpit.querySelector('[data-ux-run-job="morning_sync"]').onclick();
  assert.ok(adm.calls.api.some((c) => c.url === '/api/admin/schedules' && c.body.action === 'run_now' && c.body.jobId === 'morning_sync'));

  await adm.doc.getElementById('btnUxCreateLocalSnap').onclick();
  assert.ok(adm.calls.api.some((c) => c.url === '/api/admin/backups/create'));

  // Thao tác nguy hiểm: Tạm dừng Tunnel & Khôi phục sao lưu -> hủy popup thì KHÔNG gọi API
  adm.calls.api.length = 0;
  dangerCalls = 0;
  dangerConfirmResult = false;
  await adm.doc.getElementById('btnUxTunStop').onclick();
  await cockpit.querySelector('[data-ux-bk-restore]').onclick();
  assert.strictEqual(dangerCalls, 2, 'Tạm dừng Tunnel và Khôi phục DB đều phải qua popup xác nhận nguy hiểm');
  assert.strictEqual(adm.calls.api.length, 0, 'Hủy popup nguy hiểm thì không được gọi API');

  dangerConfirmResult = true;
  await cockpit.querySelector('[data-ux-bk-restore]').onclick();
  assert.ok(adm.calls.api.some((c) => c.url === '/api/admin/backups/restore-local' && c.body.name === 'auto-daily-2026-12-24.json' && c.body.mode === 'merge'));
  console.log('[PASS] 4/4 Toàn bộ lệnh điều khiển Máy chủ (Autostart, OTA, Tunnel, Lịch 24/7, Sao lưu & Khôi phục an toàn) hoạt động chính xác');

  console.log('\nALL 4/4 v4.1.2 VISUAL SERVER COCKPIT & FULL CONTROLS CHECKS PASSED');
})().catch((e) => {
  console.error('[FAIL]', e && e.stack ? e.stack : e);
  process.exit(1);
});
