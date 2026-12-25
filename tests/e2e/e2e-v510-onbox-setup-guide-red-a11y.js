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

  // 1. KIỂM CHỨNG TỔNG QUAN BÁO ĐỎ KHI CHƯA BẬT TRỢ NĂNG
  UX.navigate('overview');
  adm.core.renderAll();
  const ovDeckEl = adm.doc.getElementById('uxOverviewCommandDeck');
  const ovDeckHtml = ovDeckEl ? ovDeckEl.innerHTML : '';
  assert.ok(ovDeckHtml.includes('is-a11y-err') && ovDeckHtml.includes('is-err') && ovDeckHtml.includes('Chưa Trợ năng (Bắt buộc)'),
    'Thẻ TV Box trên Tổng quan phải báo ĐỎ (is-a11y-err / is-err / Chưa Trợ năng (Bắt buộc)) khi chưa bật Trợ năng');
  console.log('[PASS] 1/4 Màn hình Tổng quan hiển thị cảnh báo ĐỎ nổi bật cho TV Box chưa bật Trợ năng.');

  // 2. KIỂM CHỨNG HƯỚNG DẪN BẬT TRỰC TIẾP TRÊN BOX & CHECKLIST 6 BƯỚC KHÔNG BỎ SÓT (BÁO ĐỎ)
  UX.navigate('devices', { devicesSubView: 'CONSOLE' });
  const qBarHtml = adm.doc.getElementById('uxDevicesQuickToolbar').innerHTML;
  assert.ok(qBarHtml.includes('has-red-hits'), 'Chip lọc kỹ thuật Thiếu Toàn quyền / Trợ năng phải tô ĐỎ (has-red-hits) khi có máy chưa bật');

  const onBoxBanner = adm.doc.getElementById('uxDevOnBoxSetupGuideBanner');
  assert.ok(onBoxBanner && !onBoxBanner.hidden, 'Phải hiển thị bảng Hướng dẫn bật trực tiếp trên TV Box (#uxDevOnBoxSetupGuideBanner)');
  assert.ok(onBoxBanner.className.includes('is-red-alert'), 'Khi chưa bật Trợ năng, bảng hướng dẫn trên Box phải ở chế độ BÁO ĐỎ (is-red-alert)');
  assert.ok(
    onBoxBanner.innerHTML.includes('Cách 1') &&
    onBoxBanner.innerHTML.includes('Cách 2') &&
    onBoxBanner.innerHTML.includes('Cách 3') &&
    onBoxBanner.innerHTML.includes('Hỗ trợ tiếp cận / Trợ năng'),
    'Bảng hướng dẫn phải chỉ rõ cả 3 cách thao tác trực tiếp trên màn hình TV Box'
  );
  const chkItems = onBoxBanner.querySelectorAll('[data-onbox-chk]');
  assert.strictEqual(chkItems.length, 6, 'Checklist cài đặt không bỏ sót phải có đủ 6 mục kiểm tra');
  assert.ok(chkItems[0].className.includes('is-red') && onBoxBanner.innerHTML.includes('CHƯA BẬT — BÁO ĐỎ BẮT BUỘC'),
    'Mục 1 (Trợ năng TV Box) trong Checklist phải báo ĐỎ rõ ràng');

  // Nút gửi lệnh mở trang Trợ năng trên TV hoạt động
  let sentCmd = null;
  adm.core.sendDeviceCommand = (type, payload) => { sentCmd = { type, payload }; };
  const btnOpenA11y = adm.doc.getElementById('btnUxOnBoxOpenA11y');
  assert.ok(btnOpenA11y, 'Phải có nút đỏ "1. Mở ngay trang Trợ năng trên TV"');
  btnOpenA11y.click();
  assert.strictEqual(sentCmd && sentCmd.payload && sentCmd.payload.action, 'open_accessibility', 'Bấm nút phải gửi đúng lệnh open_accessibility xuống TV Box');

  // Kiểm tra Sơ đồ 3 chặng, Dải tóm tắt & Tab 3 đều báo ĐỎ
  assert.ok(adm.doc.getElementById('uxDevQuickSummaryStrip').innerHTML.includes('var(--err-text)'), 'Dải tóm tắt thiết bị phải tô ĐỎ mục Trợ năng');
  assert.ok(adm.doc.getElementById('uxDevVisualPipeline').innerHTML.includes('CHƯA BẬT TRỢ NĂNG'), 'Sơ đồ 3 chặng phải báo ĐỎ CHƯA BẬT TRỢ NĂNG');
  UX.modules.devices.setDetailTab('config');
  const readyHtml = adm.doc.getElementById('uxDevConfigPane').innerHTML;
  assert.ok(readyHtml.includes('tag-err') && readyHtml.includes('ux-ready-cell is-err'), 'Thanh 4 tiêu chí ở Tab 3 phải chuyển sang ĐỎ (tag-err / is-err) khi chưa bật Trợ năng');
  console.log('[PASS] 2/4 Khung Hướng dẫn bật trực tiếp trên TV Box + Checklist 6 bước + 4 Tab chi tiết báo ĐỎ chính xác 100%.');

  // 3. KHI CHỌN MÁY ĐỦ 6/6 BƯỚC -> THU GỌN XANH & MỞ LẠI ĐƯỢC; MA TRẬN ĐIỂM BÁO ĐỎ ĐÚNG MÁY THIẾU TRỢ NĂNG
  adm.core.state.selectedDeviceId = 'box-green';
  UX.modules.devices.onDeviceSelected(adm.core.state.overview.devices[1]);
  assert.ok(onBoxBanner.className.includes('is-all-ok') && onBoxBanner.innerHTML.includes('6/6 bước chuẩn'),
    'Khi TV Box đã bật Trợ năng và đủ 6/6 mục, khung tự thu gọn thành dải Xanh 6/6 bước chuẩn');
  adm.doc.getElementById('btnUxExpandOnBoxGuide').click();
  assert.strictEqual(onBoxBanner.querySelectorAll('[data-onbox-chk]').length, 6, 'Kỹ thuật viên vẫn có thể bấm mở lại để xem hướng dẫn 3 cách bật trên Box');

  UX.navigate('devices', { devicesSubView: 'SITES' });
  const sitesHtml = adm.doc.getElementById('uxDevicesSitesMatrixWrap').innerHTML;
  assert.ok(sitesHtml.includes('CHƯA BẬT TRỢ NĂNG: 1') && sitesHtml.includes('is-a11y-err'),
    'Ma trận Theo Điểm / Phân hiệu phải gắn nhãn ĐỎ "CHƯA BẬT TRỢ NĂNG" và tô ĐỎ chip của Box thiếu Trợ năng');
  console.log('[PASS] 3/4 Trạng thái thu gọn 6/6 xanh và nhãn ĐỎ trên Ma trận Theo Điểm / Phân hiệu hoạt động chuẩn xác.');

  // 4. KIỂM CHỨNG ĐỒNG BỘ TRÊN 2 TRANG WEB LOCALHOST & MÀN HÌNH 2 APP TV BOX
  if (__env.crossRepo('e2e-v510-onbox-setup-guide-red-a11y.js')) {
    const pzHtml = fs.readFileSync(path.join(__env.PALUZZ_DIR, 'app/src/main/assets/web_console.html'), 'utf8');
    assert.ok(pzHtml.includes('id="pzA11yRedAlertBanner"') && pzHtml.includes('id="pzOnBoxChecklistLine"'),
      'Cổng Localhost :8080 (Paluzz) phải có băng rôn Cảnh báo ĐỎ #pzA11yRedAlertBanner và Checklist không bỏ sót');

    const crHtml = fs.readFileSync(path.join(__env.CARDREADER_DIR, 'app/src/main/assets/lan_portal/index.html'), 'utf8');
    const crJs = fs.readFileSync(path.join(__env.CARDREADER_DIR, 'app/src/main/assets/lan_portal/app.js'), 'utf8');
    assert.ok(crHtml.includes('id="lanA11yRedAlertBanner"') && crJs.includes('lanOnBoxChecklistSummary'),
      'Cổng Localhost :8686 (CardReader) phải có băng rôn Cảnh báo ĐỎ #lanA11yRedAlertBanner và Checklist không bỏ sót');
    console.log('[PASS] 4/4 Cả 2 cổng Localhost (:8080 & :8686) của ứng dụng TV Box đều đồng bộ Cảnh báo ĐỎ và Checklist cài đặt trên Box.');
  }

  console.log('\nALL v5.1.0 ON-BOX DIRECT SETUP GUIDE & RED ACCESSIBILITY ALERT E2E CHECKS PASSED 100%!');
})().catch((err) => {
  console.error('E2E v5.1.0 FAILED:', err);
  process.exit(1);
});
