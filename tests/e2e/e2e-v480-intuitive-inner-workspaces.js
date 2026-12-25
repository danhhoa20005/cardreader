'use strict';
const __env = require('./_env');
/**
 * v4.8.0 — Kiểm chứng Nâng cấp Trực quan & Tối ưu Thao tác Bên trong Các Chức năng:
 *  1. Tổng quan (#uxOverviewFleetDeck): mặc định hiển thị Lưới Thẻ TV Box Trực quan (.ux-ov-cards-grid)
 *     kèm 3 huy hiệu kiểm tra (Đơn vị · Tài khoản · Trợ năng) và chuyển đổi mượt sang Bảng gọn ([data-ov-viewmode="table"]).
 *  2. Chi tiết Thiết bị (Pillar 2):
 *     - Dải tóm tắt có nút chuyển nhanh TV Box ‹ Trước / Tiếp › (#btnUxStripPrevDev, #btnUxStripNextDev).
 *     - Tab 1 (Điều khiển) có Sơ đồ Trực quan 3 Chặng Kết nối (#uxDevVisualPipeline) kèm nút khắc phục 1 chạm,
 *       khung Màn hình TV có 2 nút to trực tiếp ([data-tv-stage-proxy]) và loại bỏ khung đổi tài khoản trùng lặp.
 *     - Tab 2 (Giao diện 1:1) khi TV Box tắt nguồn hiển thị khung hướng dẫn minh họa (#uxDevLocalhostFallback)
 *       kèm nút chuyển thẳng sang Tab 3 cài Cấu hình chờ (#btnUxLhGoConfigTab).
 *     - Tab 3 (Cấu hình & Cập nhật) có Thanh kiểm tra 4 tiêu chí chuẩn vận hành (#uxDevReadinessBar).
 *  3. Giám sát (#uxMonKpiStrip): các huy hiệu Bật / Tắt / Cảnh báo là nút lọc nhanh 1 chạm ([data-mon-qhealth]).
 *  4. Khu vực & Đơn vị (#uxRgDetail): mỗi dòng Phân hiệu trong Vùng có 3 nút đi nhanh 1 chạm (Thiết bị · Sơ đồ LAN · Màn TV).
 *  5. Người dùng & Setup (portal-core.js): 3 thẻ minh họa vai trò RBAC (#uxUsersRoleSummaryStrip), tìm nhanh tài khoản (#cmisUsersSearchInp)
 *     và tiến độ trực quan 3 bước trong Modal Setup trọn gói.
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const SERVER_DIR = __env.SERVER_DIR;

let baseSrc = fs.readFileSync(path.join(__dirname, 'e2e-v400-frontend-dom-runtime.js'), 'utf8');
baseSrc = baseSrc.slice(0, baseSrc.indexOf('(async () => {'));
baseSrc = baseSrc.replace(
  "if (k === 'hidden') child.hidden = true;",
  "if (k === 'hidden') child.hidden = true; else if (k === 'checked') { child.checked = true; child.setAttribute(k, v); }"
);
const mod = { exports: {} };
new Function('require', 'module', 'exports', '__dirname', baseSrc + '\nmodule.exports = { createSandbox, MiniElement, buildBundles };')(require, mod, mod.exports, __dirname);
const { createSandbox, buildBundles } = mod.exports;

(async () => {
  const emojiRe = /[\p{Extended_Pictographic}\u2600-\u27BF]/gu;
  const { css, js } = buildBundles();
  assert.strictEqual((css.match(emojiRe) || []).length, 0);
  assert.strictEqual((js.match(emojiRe) || []).length, 0);
  assert.ok(!/<svg[\s>]/i.test(js), 'Module UX không được chứa thẻ <svg> nội tuyến');

  const adm = createSandbox('?ui=v4', 'admin');
  if (!adm.core.state.overview.cmisUnits) {
    adm.core.state.overview.cmisUnits = { provinces: [], wards: [], schools: [], branches: [] };
  }
  adm.core.state.overview.cmisUnits.zones = [
    {
      id: 'zn_north',
      name: 'Vùng Đông Bắc',
      code: 'DB',
      color: '#2563eb',
      provinceIds: ['p_hn'],
      provinceNames: ['Hà Nội'],
      wardIds: [],
      managers: [],
      stats: { schools: 1, branches: 1, boxTotal: 2, boxOn: 1, scanTotal: 2, scanOk: 1, status: 'warn' }
    }
  ];
  adm.core.state.overview.cmisUnits.branches = [
    {
      id: 'br_1',
      schoolId: 'sc_1',
      schoolName: 'Trường Tiểu học Chu Văn An',
      name: 'Cơ sở chính',
      wardId: 'w_1',
      wardName: 'Phường Thụy Khuê',
      provinceId: 'p_hn',
      provinceName: 'Hà Nội',
      zoneId: 'zn_north',
      stats: { boxOn: 1, boxTotal: 2, scanOk: 1, scanTotal: 2, status: 'warn' }
    }
  ];
  adm.core.state.overview.devices = [
    {
      deviceId: 'box_on_1',
      key: 'box_on_1',
      name: 'Cổng Chính 01',
      deviceName: 'Cổng Chính 01',
      hwBoxId: 'TVB-8BACE7',
      online: true,
      wsConnected: true,
      branchId: 'br_1',
      schoolName: 'Trường Tiểu học Chu Văn An',
      branchName: 'Cơ sở chính',
      provinceName: 'Hà Nội',
      lanIp: '192.168.1.50',
      loggedInUser: 'th_chuvanan',
      accessibilityKnown: true,
      accessibilityEnabled: false,
      usbScannersCount: 1,
      scanOk: 1,
      scanTotal: 1
    },
    {
      deviceId: 'box_off_2',
      key: 'box_off_2',
      name: 'Cổng Phụ 02',
      deviceName: 'Cổng Phụ 02',
      hwBoxId: 'TVB-99CC11',
      deviceCategory: 'PALUZZ_BOX',
      online: false,
      wsConnected: false,
      branchId: '',
      lanIp: '192.168.1.51',
      accessibilityKnown: true,
      accessibilityEnabled: true,
      fkTerminalsConnected: 0,
      fkTerminalsTotal: 1,
      lastSeenMs: Date.now() - 120000
    }
  ];

  new vm.Script(js, { filename: 'cmis-ux.js' }).runInContext(adm.sandbox);
  const UX = adm.sandbox.window.__CMIS_UX__;
  assert.strictEqual(UX.version, __env.EXPECTED_VERSION);

  // 1. Kiểm tra Tổng quan: Thẻ TV Box trực quan <-> Bảng gọn
  UX.navigate('overview');
  adm.core.renderAll();
  const ovDeck = adm.doc.getElementById('uxOverviewCommandDeck');
  assert.ok(ovDeck && ovDeck.innerHTML.includes('ux-ov-cards-grid') && ovDeck.innerHTML.includes('ux-ov-box-card'), 'Mặc định Tổng quan phải hiển thị lưới Thẻ TV Box trực quan');
  assert.ok(ovDeck.innerHTML.includes('Chưa Trợ năng') && ovDeck.innerHTML.includes('Bật Trợ năng'), 'Thẻ TV Box trực quan phải hiển thị rõ huy hiệu thiếu Trợ năng & nút bật 1 chạm');

  const tblModeBtn = ovDeck.querySelector('[data-ov-viewmode="table"]');
  assert.ok(tblModeBtn, 'Phải có nút chuyển sang Bảng gọn trên Tổng quan');
  tblModeBtn.click();
  assert.strictEqual(UX.ovDeckViewMode, 'table');
  assert.ok(adm.doc.getElementById('uxOverviewCommandDeck').innerHTML.includes('<table class="cmis-tbl">'), 'Chuyển sang Bảng gọn phải render bảng cmis-tbl');

  // 2. Kiểm tra Không gian Chi tiết Thiết bị (Sơ đồ 3 chặng, Trước/Tiếp, Tab 2 Offline Fallback, Tab 3 Checklist 4 mục)
  UX.navigate('devices', { devicesSubView: 'CONSOLE' });
  adm.core.state.selectedDeviceId = 'box_on_1';
  UX.modules.devices.onDeviceSelected(adm.core.state.overview.devices[0]);

  const qStrip = adm.doc.getElementById('uxDevQuickSummaryStrip');
  assert.ok(qStrip && adm.doc.getElementById('btnUxStripPrevDev') && adm.doc.getElementById('btnUxStripNextDev'), 'Thanh tóm tắt thiết bị phải có nút ‹ Trước / Tiếp › khi có từ 2 Box trở lên');

  const pipe = adm.doc.getElementById('uxDevVisualPipeline');
  assert.ok(pipe && !pipe.hidden && pipe.innerHTML.includes('1. Kết nối Server CMIS') && pipe.innerHTML.includes('2. Trạm Android TV Box') && pipe.innerHTML.includes('3. Thiết bị quét tại cổng'), 'Tab 1 Điều khiển phải hiển thị Sơ đồ 3 chặng kết nối phần cứng');
  assert.ok(pipe.innerHTML.includes('btnUxPipeEnableA11y'), 'Sơ đồ 3 chặng phải gắn nút Bật Trợ năng 1 bước ngay tại chặng 2 khi Box thiếu Trợ năng');

  // Chuyển sang máy đang ngoại tuyến -> mở Tab 2 (Giao diện gốc 1:1) -> phải hiện khung hướng dẫn thay thế & nhảy sang Tab 3
  adm.core.state.selectedDeviceId = 'box_off_2';
  UX.modules.devices.onDeviceSelected(adm.core.state.overview.devices[1]);
  UX.modules.devices.setDetailTab('localhost');
  const lhFb = adm.doc.getElementById('uxDevLocalhostFallback');
  assert.ok(lhFb && !lhFb.hidden && lhFb.innerHTML.includes('Chưa thể mở Giao diện gốc 1:1 trực tiếp lúc này'), 'Tab 2 Localhost khi máy ngoại tuyến phải hiện khung hướng dẫn minh họa rõ ràng');
  const goCfgBtn = adm.doc.getElementById('btnUxLhGoConfigTab');
  assert.ok(goCfgBtn, 'Khung hướng dẫn Tab 2 phải có nút chuyển sang Tab 3 cài Cấu hình chờ');
  goCfgBtn.click();
  assert.strictEqual(UX.deviceDetailTab, 'config', 'Bấm nút Cài sẵn Cấu hình chờ phải chuyển thẳng sang Tab 3');

  const cfgPane = adm.doc.getElementById('uxDevConfigPane');
  assert.ok(cfgPane && !cfgPane.hidden && cfgPane.innerHTML.includes('uxDevReadinessBar') && cfgPane.innerHTML.includes('Danh mục kiểm tra chuẩn vận hành TV Box (4 tiêu chí)'), 'Tab 3 phải hiển thị danh mục kiểm tra 4 tiêu chí chuẩn vận hành');

  // 3. Kiểm tra Giám sát: Chip KPI lọc nhanh 1 chạm
  UX.navigate('topo');
  adm.core.renderAll();
  const monKpi = adm.doc.getElementById('uxMonKpiStrip');
  const offChip = monKpi && monKpi.querySelector('[data-mon-qhealth="OFFLINE"]');
  assert.ok(offChip, 'Giám sát phải có chip KPI lọc nhanh 1 chạm cho máy đang Tắt');
  offChip.click();
  assert.strictEqual(UX.monFilter.health, 'OFFLINE', 'Bấm chip Tắt phải lọc ngay trạng thái OFFLINE');
  const offChipAfter = adm.doc.getElementById('uxMonKpiStrip').querySelector('[data-mon-qhealth="OFFLINE"]');
  offChipAfter.click();
  assert.strictEqual(UX.monFilter.health, 'ALL', 'Bấm lại chip đang bật phải gỡ lọc về ALL');

  // 4. Kiểm tra Khu vực & Đơn vị: 3 nút đi nhanh 1 chạm trên từng dòng Phân hiệu
  UX.navigate('zones');
  adm.core.renderAll();
  const rgDet = adm.doc.getElementById('uxRgDetail');
  assert.ok(rgDet && rgDet.innerHTML.includes('data-rg-br-act="lan"') && rgDet.innerHTML.includes('data-rg-br-act="wall"') && rgDet.innerHTML.includes('data-rg-br-act="devices"'), 'Bảng Phân hiệu trong Vùng phải có 3 nút đi nhanh 1 chạm Thiết bị · Sơ đồ LAN · Màn TV');

  // 5. Kiểm tra mã nguồn HTML & portal-core.js cho Khung TV Stage 1 chạm & 3 thẻ phân quyền Người dùng
  const idxHtml = fs.readFileSync(path.join(SERVER_DIR, 'frontend', 'index.html'), 'utf8');
  const coreJs = fs.readFileSync(path.join(SERVER_DIR, 'frontend', 'core', 'portal-core.js'), 'utf8');
  assert.ok(idxHtml.includes('data-tv-stage-proxy="btnForceShot"') && idxHtml.includes('data-tv-stage-proxy="btnToggleLiveScreen"'), 'Khung màn hình TV phải có 2 nút thao tác trực tiếp ngay giữa màn hình');
  assert.ok(coreJs.includes('uxUsersRoleSummaryStrip') && coreJs.includes('cmisUsersSearchInp'), 'Mục Người dùng phải có 3 thẻ minh họa vai trò RBAC và ô tìm kiếm nhanh tài khoản');

  console.log('[PASS] e2e-v480-intuitive-inner-workspaces: Toàn bộ nâng cấp trực quan bên trong 6 phân hệ đạt chuẩn 100%!');
})().catch((err) => {
  console.error('E2E v4.8.0 FAILED:', err);
  process.exit(1);
});
