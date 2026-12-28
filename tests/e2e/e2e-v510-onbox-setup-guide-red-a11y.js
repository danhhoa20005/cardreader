'use strict';
const __env = require('./_env');

/**
 * v5.1.0 — Kiểm chứng Hướng dẫn Bật trực tiếp trên TV Box, Checklist 6 bước không bỏ sót & Báo ĐỎ toàn diện khi chưa bật Trợ năng:
 *  1. Khung #uxDevOnBoxSetupGuideBanner tự động bung mở ở chế độ BÁO ĐỎ (is-red-alert) khi TV Box chưa bật Trợ năng,
 *     hiển thị đủ 3 cách bật trực tiếp trên màn hình TV Box + Checklist 6 mục (Mục 1 báo Đỏ is-red / tag-err) + nút gửi lệnh mở Trợ năng 1 chạm.
 *  2. Khi TV Box đã bật Trợ năng & hoàn tất đủ 6/6 bước, khung tự thu gọn thành dải xanh gọn (is-all-ok) và vẫn mở lại được qua nút Hướng dẫn/Checklist.
 *  3. Đồng bộ màu ĐỎ (is-err / tag-err / is-a11y-err / has-red-hits / var(--err-text)) trên toàn bộ:
 *     Tổng quan, Chip kỹ thuật, Ma trận Theo Điểm / Phân hiệu, Dải tóm tắt thiết bị, Sơ đồ 3 chặng, Tab 3 Sẵn sàng & Trợ lý hệ thống.
 *  4. Đồng bộ băng rôn Cảnh báo ĐỎ & Checklist không bỏ sót trên cả 2 trang Web Localhost (:8080 Paluzz & :8686 CardReader).
 */

const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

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
      deviceId: 'box-red', key: 'box-red', seqNum: 1, shortId: '001', hwBoxId: 'TVB-RED001',
      name: 'Box Cổng Chính Chưa Bật A11y', deviceName: 'Box Cổng Chính Chưa Bật A11y', deviceCategory: 'PALUZZ_BOX',
      online: true, wsConnected: true, status: 'warn', appVersion: '3.2.1',
      provinceId: 'p1', provinceName: 'Hà Nội', wardId: 'w1', wardName: 'Phường Ba Đình',
      unitSchoolId: 'sc1', schoolName: 'THCS Chu Văn An', schoolGroup: 'THCS Chu Văn An',
      branchId: '', branchName: '',
      lanIp: '192.168.1.55', mac: 'AA:BB:CC:11:22:33',
      accessibilityKnown: true, accessibilityEnabled: false, allMandatoryPermissionsGranted: false,
      fkTerminalsConnected: 0, fkTerminalsTotal: 1, scanOk: 0, scanTotal: 1,
      loggedInUser: ''
    },
    {
      deviceId: 'box-green', key: 'box-green', seqNum: 2, shortId: '002', hwBoxId: 'TVB-OK0002',
      name: 'Box Đủ Chuẩn 6 Bước', deviceName: 'Box Đủ Chuẩn 6 Bước', deviceCategory: 'TV_BOX',
      online: true, wsConnected: true, status: 'ok', appVersion: '3.2.1',
      provinceId: 'p1', provinceName: 'Hà Nội', wardId: 'w1', wardName: 'Phường Ba Đình',
      unitSchoolId: 'sc1', schoolName: 'THCS Chu Văn An', schoolGroup: 'THCS Chu Văn An',
      branchId: 'br1', branchName: 'Cơ sở 1', location: 'Cổng số 1',
      lanIp: '192.168.1.56', mac: 'AA:BB:CC:11:22:44',
      accessibilityKnown: true, accessibilityEnabled: true, allMandatoryPermissionsGranted: true,
      isDeviceOwner: true, usbScannersCount: 2, scanOk: 2, scanTotal: 2,
      loggedInUser: 'cva_user', config: { username: 'cva_user' }
    }
  ];
  adm.core.state.selectedDeviceId = 'box-red';

  new vm.Script(js, { filename: 'cmis-ux.js' }).runInContext(adm.sandbox);
  const UX = adm.sandbox.window.__CMIS_UX__;
  assert.strictEqual(UX.version, __env.EXPECTED_VERSION);

  // v6.0.0: Đã gỡ bỏ hoàn toàn cảnh báo ĐỎ bắt buộc Trợ năng & bảng hướng dẫn trên Box (#uxDevOnBoxSetupGuideBanner)
  UX.navigate('overview');
  adm.core.renderAll();
  const ovDeckEl = adm.doc.getElementById('uxOverviewCommandDeck');
  const ovDeckHtml = ovDeckEl ? ovDeckEl.innerHTML : '';
  assert.ok(!ovDeckHtml.includes('Chưa Trợ năng (Bắt buộc)'),
    'v6.0.0 không được báo ĐỎ bắt buộc Trợ năng trên Tổng quan');
  console.log('[PASS] 1/2 Màn hình Tổng quan v6.0.0 không còn báo ĐỎ bắt buộc quyền Trợ năng.');

  UX.navigate('devices', { devicesSubView: 'CONSOLE' });
  const onBoxBanner = adm.doc.getElementById('uxDevOnBoxSetupGuideBanner');
  assert.ok(!onBoxBanner || onBoxBanner.hidden || onBoxBanner.innerHTML === '',
    'v6.0.0 đã gỡ sạch bảng hướng dẫn trên Box (#uxDevOnBoxSetupGuideBanner)');
  UX.modules.devices.setDetailTab('config');
  assert.strictEqual(adm.doc.getElementById('uxDevInlineConfigForm').hidden, false,
    'Tab 3 Cấu hình luôn mở sẵn cho phép cấu hình trực tiếp từ xa kể cả khi chưa bật Trợ năng');
  console.log('[PASS] 2/2 Không gian Thiết bị v6.0.0 gỡ sạch khung hướng dẫn trên Box và mở khóa cấu hình từ xa 100%.');
})().catch((err) => {
  console.error('E2E v5.1.0 FAILED:', err);
  process.exit(1);
});
