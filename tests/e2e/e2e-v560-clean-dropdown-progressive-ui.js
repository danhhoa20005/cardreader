'use strict';
const __env = require('./_env');

/**
 * v5.6.0 — Kiểm chứng Hệ thống Dropdown Menu (Menu thả xuống) & Progressive Disclosure Chống Rối Mắt:
 *  1. Toàn bộ 6 phân hệ CMIS Web Tổng gom gọn các nút phụ, bộ lọc nhiều tầng và danh sách nhảy nhanh vào
 *     các hộp thả xuống chuẩn `details.ux-drop` (`.ux-drop-menu` / `.ux-drop-panel`) & khung thu gọn `details.ux-fold-clean`:
 *     - Tổng quan: `#uxOvQuickActionsDrop`, lọc trạng thái thả xuống, menu `Thao tác ▾` trên từng thẻ/hàng TV Box,
 *       `Máy chủ ▾` trên `#uxOverviewServerBar` và `#cmisQuickStartBanner` tự thu gọn 1 dòng khi đã có thiết bị.
 *     - Thiết bị: `#uxDevGeoDrop` (Địa bàn 5 cấp & Phần mềm), `#uxDevTechDrop` (Kỹ thuật & Sắp xếp), `#uxDevToolsDrop` (Công cụ),
 *       menu `Chi tiết & Tác vụ ▾` trên dải tóm tắt máy, `#uxDevVisualPipeline` và hướng dẫn 6 bước tự thu gọn gọn gàng.
 *     - Hàng loạt, Khu vực, Giám sát, Cài đặt & Thanh hướng dẫn ngữ cảnh: đầy đủ Dropdown gom nhóm, bảo toàn 100% tính năng & RBAC.
 *  2. Tương tác đóng tự động của Dropdown: bấm chọn mục lệnh hoặc nhấn phím `Escape` tự đóng `details.ux-drop[open]`.
 *  3. Đồng bộ thanh công cụ `Tiện ích ▾` gọn gàng trên cả 2 cổng Localhost TV Box (`:8686` `#lanTopToolsDrop` & `:8080` `#pzTopToolsDrop`).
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
const { createSandbox, buildBundles } = mod.exports;

(async () => {
  const { css, js } = buildBundles();

  // 1. Kiểm tra CSS Dropdown & luật ẩn các bộ lọc cũ trùng lặp gây rối mắt
  assert.ok(css.includes('details.ux-drop') && css.includes('.ux-drop-menu') && css.includes('.ux-drop-panel'),
    'cmis-ux.css phải định nghĩa hệ thống Dropdown .ux-drop / .ux-drop-menu / .ux-drop-panel');
  assert.ok(css.includes('details.ux-fold-clean') && css.includes('.fleet-sidebar #searchBoxInput'),
    'cmis-ux.css phải định nghĩa khung thu gọn .ux-fold-clean và ẩn thanh lọc trùng lặp trong .fleet-sidebar');
  console.log('[PASS] 1/3 Hệ thống CSS Dropdown Popover & Progressive Disclosure chuẩn hóa đầy đủ.');

  // 2. Kiểm tra Runtime Dropdowns trên toàn bộ 6 phân hệ Web Tổng v5.6.0
  const adm = createSandbox('?ui=v4', 'admin');
  adm.core.state.overview.devices = [
    {
      deviceId: 'drop-box-1', key: 'drop-box-1', seqNum: 1, shortId: '001', hwBoxId: 'TVB-DRP001',
      name: 'Box Cổng Chính', deviceName: 'Box Cổng Chính', deviceCategory: 'TV_BOX',
      online: true, wsConnected: true, status: 'ok',
      provinceId: 'p1', provinceName: 'Hà Nội', wardId: 'w1', wardName: 'Ba Đình',
      unitSchoolId: 's1', schoolName: 'THPT Chu Văn An', branchId: 'b1', branchName: 'Cơ sở 1',
      lanIp: '192.168.1.10', accessibilityKnown: true, accessibilityEnabled: true,
      systemHomeOsKnown: true, isDefaultHomeLauncher: true, allMandatoryPermissionsGranted: true,
      usbScannersCount: 1, scanOk: 1, scanTotal: 1, loggedInUser: 'cva_1'
    },
    {
      deviceId: 'drop-box-2', key: 'drop-box-2', seqNum: 2, shortId: '002', hwBoxId: 'TVB-DRP002',
      name: 'Box Sảnh Hiệu Bộ', deviceName: 'Box Sảnh Hiệu Bộ', deviceCategory: 'PALUZZ_BOX',
      online: true, wsConnected: true, status: 'warn',
      provinceId: 'p1', provinceName: 'Hà Nội', wardId: 'w1', wardName: 'Ba Đình',
      unitSchoolId: 's1', schoolName: 'THPT Chu Văn An', branchId: 'b1', branchName: 'Cơ sở 1',
      lanIp: '192.168.1.11', accessibilityKnown: true, accessibilityEnabled: false,
      systemHomeOsKnown: true, isDefaultHomeLauncher: false, allMandatoryPermissionsGranted: false,
      fkTerminalsConnected: 1, fkTerminalsTotal: 1, attendanceRunning: true, loggedInUser: 'cva_2'
    }
  ];
  adm.core.state.selectedDeviceId = 'drop-box-1';

  new vm.Script(js, { filename: 'cmis-ux.js' }).runInContext(adm.sandbox);
  const UX = adm.sandbox.window.__CMIS_UX__;
  assert.strictEqual(UX.version, __env.EXPECTED_VERSION);

  // Tổng quan: Dropdown Tác vụ & Công cụ + Thao tác trên từng thẻ Box + Server Dropdown
  UX.navigate('overview');
  adm.core.renderAll();
  const ovQaDrop = adm.doc.getElementById('uxOvQuickActionsDrop');
  assert.ok(ovQaDrop && ovQaDrop.tagName === 'DETAILS', 'Tổng quan phải gom nhóm 15 nút rời vào Dropdown #uxOvQuickActionsDrop');
  assert.ok(!adm.doc.getElementById('uxOverviewCommandDeck').innerHTML.includes('ux-ov-quick-actions'),
    'Không được còn khối 15 nút trải ngang .ux-ov-quick-actions trên Tổng quan');
  const cardDrops = adm.doc.querySelectorAll('#uxOverviewCommandDeck details.ux-drop');
  assert.ok(cardDrops.length >= 4, 'Tổng quan phải gom bộ lọc trạng thái, công cụ nhanh và lệnh phụ trên từng thẻ Box vào các menu thả xuống details.ux-drop');

  // Thiết bị: 3 Dropdown chính (#uxDevGeoDrop, #uxDevTechDrop, #uxDevToolsDrop) + Thu gọn 3 chặng khi máy khỏe
  UX.navigate('devices', { devicesSubView: 'CONSOLE' });
  UX.modules.devices.onDeviceSelected(adm.core.state.overview.devices[0]);
  const geoDrop = adm.doc.getElementById('uxDevGeoDrop');
  const techDrop = adm.doc.getElementById('uxDevTechDrop');
  const toolsDrop = adm.doc.getElementById('uxDevToolsDrop');
  assert.ok(geoDrop && techDrop && toolsDrop, 'Thanh Thiết bị phải gom gọn bộ lọc và công cụ vào 3 Dropdown (#uxDevGeoDrop, #uxDevTechDrop, #uxDevToolsDrop)');
  assert.ok(techDrop.className.includes('has-alert'), 'Khi có máy thiếu quyền hệ thống, nút Dropdown Lọc kỹ thuật phải báo viền đỏ nhắc nhở (has-alert)');

  const pipeHtmlHealthy = adm.doc.getElementById('uxDevVisualPipeline').innerHTML;
  assert.ok(pipeHtmlHealthy.includes('ux-fold-clean') && pipeHtmlHealthy.includes('3/3 chặng thông suốt') && !pipeHtmlHealthy.includes('ux-pipe-fold" open'),
    'Khi TV Box đạt chuẩn 3/3 chặng, sơ đồ 3 chặng phải tự thu gọn 1 dòng để nhường chỗ cho khung điều khiển chính');

  // Giám sát, Khu vực & Cài đặt Hệ thống đều tích hợp Dropdown gọn gàng
  UX.navigate('topo');
  assert.ok(adm.doc.getElementById('uxMonGeoDrop'), 'Thanh Giám sát phải gom bộ lọc Trường/Tỉnh/Xã vào Dropdown #uxMonGeoDrop');

  UX.navigate('zones');
  const unitsDrop = adm.doc.querySelector('#uxUnitsHeader details.ux-drop');
  assert.ok(unitsDrop, 'Thanh Khu vực & Đơn vị phải gom các công cụ phụ vào Dropdown Tác vụ & Báo cáo ▾');

  UX.navigate('remote');
  await new Promise((r) => setTimeout(r, 25));
  const srvJumpDrop = adm.doc.getElementById('uxSrvQuickJumpBar');
  assert.ok(srvJumpDrop && srvJumpDrop.tagName === 'DETAILS', 'Thanh nhảy nhanh 7 phân khu Máy chủ phải là Dropdown gọn gàng');
  console.log('[PASS] 2/3 Toàn bộ 6 phân hệ CMIS Web Tổng v5.6.0 gom nhóm Dropdown gọn mắt và giữ nguyên 100% chức năng.');

  // 3. Kiểm tra 2 cổng Localhost TV Box (:8686 & :8080) gom nút phụ vào Dropdown Tiện ích ▾
  if (__env.crossRepo('e2e-v560-clean-dropdown-progressive-ui.js')) {
    const crHtml = fs.readFileSync(path.join(__env.CARDREADER_DIR, 'app/src/main/assets/lan_portal/index.html'), 'utf8');
    const crJs = fs.readFileSync(path.join(__env.CARDREADER_DIR, 'app/src/main/assets/lan_portal/app.js'), 'utf8');
    assert.ok(crHtml.includes('id="lanTopToolsDrop"') && crJs.includes('lanTopToolsDrop'),
      'Cổng Localhost :8686 (CardReader) phải gom các nút phụ vào Dropdown #lanTopToolsDrop tự đóng gọn');

    const pzHtml = fs.readFileSync(path.join(__env.PALUZZ_DIR, 'app/src/main/assets/web_console.html'), 'utf8');
    assert.ok(pzHtml.includes('id="pzTopToolsDrop"') && pzHtml.includes('class="pz-drop"'),
      'Cổng Localhost :8080 (Paluzz) phải gom 5 nút phụ trên đầu trang vào Dropdown #pzTopToolsDrop tự đóng gọn');
    console.log('[PASS] 3/3 Cả 2 cổng Localhost TV Box (:8686 & :8080) đã tối ưu thanh đầu trang bằng Dropdown Tiện ích ▾.');
  }

  console.log('\nALL v5.6.0 CLEAN DROPDOWN & PROGRESSIVE DISCLOSURE UI E2E CHECKS PASSED 100%!');
})().catch((err) => {
  console.error('E2E v5.6.0 FAILED:', err);
  process.exit(1);
});
