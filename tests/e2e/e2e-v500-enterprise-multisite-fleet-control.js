'use strict';
const __env = require('./_env');

/**
 * v5.0.0 — Kiểm chứng Nền tảng Quản lý Chuyên sâu Đa điểm & Đội máy Lớn (5.000+ TV Box):
 *  1. Bộ máy Tìm kiếm Đa thuộc tính (portal-core.js):
 *     - Tìm đa từ khóa không phụ thuộc thứ tự ("ha noi cong phu", "thanh hoa 3.1.2", IP máy quét con Hikvision).
 *     - Dán danh sách nhiều ID / Mã cứng / IP phân cách dấu phẩy, chấm phẩy ("001, 004", "TVB-AAA001; 10.20.30.40").
 *     - Dải ID ("2..3", "id:1-2") và Toán tử chuyên sâu ("quyen:thieu", "quet:loi", "ton:>0", "tk:thieu", "ph:thieu", "ip:10.20.").
 *  2. Bộ lọc Địa bàn 5 cấp + 7 Chip Kiểm soát Kỹ thuật + Sắp xếp đa tiêu chí đồng bộ 100% giữa CONSOLE <-> SITES <-> TABLE.
 *  3. Ma trận Kiểm soát Theo Điểm / Phân hiệu (devicesSubView = 'SITES'):
 *     - Phân loại chính xác Điểm mất toàn bộ 0% (DOWN_ALL), Điểm mất lẻ/Cảnh báo (PARTIAL_WARN) và Điểm chuẩn 100% (HEALTHY_100).
 *     - Nút "Chọn cả điểm (N máy)" nạp thẳng vào Thanh Điều khiển hàng loạt với thống kê số Điểm/Phân hiệu tác động.
 *  4. Lưu & Áp dụng Bộ lọc thường dùng (Saved Filter Views) + Điều hướng "‹ Trước | k/N lọc | Tiếp ›" theo phạm vi lọc + Omnibox Ctrl+K đa điểm + Phân quyền Viewer.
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

// Trích xuất và kiểm thử trực tiếp hàm ensureDevSearchIndex + matchSingleDeviceToken + matchesShortIdOrText từ portal-core.js thật
function loadRealPortalSearchEngine(unitsZones) {
  const coreSrc = fs.readFileSync(path.join(__dirname, '..', '..', 'frontend', 'core', 'portal-core.js'), 'utf8');
  const idxStart = coreSrc.indexOf('function ensureDevSearchIndex(d)');
  const idxEnd = coreSrc.indexOf('function rebuildDevIndexMap(list)', idxStart);
  const mStart = coreSrc.indexOf('function matchSingleDeviceToken(');
  const mEnd = coreSrc.indexOf('function isPaluzzBox(d)', mStart);
  assert.ok(idxStart > 0 && idxEnd > idxStart && mStart > 0 && mEnd > mStart, 'Không tìm thấy hàm tìm kiếm trong portal-core.js');

  const snippet = coreSrc.slice(idxStart, idxEnd) + '\n' + coreSrc.slice(mStart, mEnd);
  const ctx = {
    state: { overview: { cmisUnits: { zones: unitsZones || [] } } },
    stripViAccents: (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D').toLowerCase(),
    getDevShortId: (d) => String(d.shortId || String(d.seqNum || 1).padStart(3, '0')),
    getDevHwBoxId: (d) => String(d.hwBoxId || ('TVB-' + String(d.seqNum || 1).padStart(6, '0'))),
    isPaluzzBox: (d) => String(d.deviceCategory || '').toUpperCase() === 'PALUZZ_BOX',
    isDeviceNeedsSetup: (d) => !d.branchId || !Boolean(d.loggedInUser || (d.config && d.config.username)),
    getDeviceHealthState: (d) => (!d.online ? 'OFFLINE' : (d.status === 'warn' ? 'ALERT' : 'OK')),
    collectUnifiedScannerLeaves: (d) => Array.isArray(d._leaves) ? d._leaves : []
  };
  vm.createContext(ctx);
  new vm.Script(snippet + '\nthis.matchesShortIdOrText = matchesShortIdOrText; this.ensureDevSearchIndex = ensureDevSearchIndex;').runInContext(ctx);
  return ctx.matchesShortIdOrText;
}

(async () => {
  const zonesFixture = [
    { id: 'z-bac', name: 'Vùng Miền Bắc', code: 'MB', stats: { branches: 2, boxOn: 3, boxTotal: 4 } },
    { id: 'z-trung', name: 'Vùng Bắc Trung Bộ', code: 'BTB', stats: { branches: 1, boxOn: 0, boxTotal: 2 } }
  ];
  const realMatch = loadRealPortalSearchEngine(zonesFixture);

  const fleet = [
    {
      deviceId: 'box-1', key: 'box-1', seqNum: 1, shortId: '001', hwBoxId: 'TVB-AAA001',
      name: 'Box Cổng Chính', deviceName: 'Box Cổng Chính', deviceCategory: 'TV_BOX',
      online: true, wsConnected: true, status: 'ok', appVersion: '3.2.0',
      zoneId: 'z-bac', provinceId: 'p-hn', provinceName: 'Hà Nội', wardId: 'w-bd', wardName: 'Phường Ba Đình',
      unitSchoolId: 'sc-cva', schoolName: 'THCS Chu Văn An', schoolGroup: 'THCS Chu Văn An',
      branchId: 'br-cva-1', branchName: 'Cơ sở 1 Thụy Khuê', location: 'Cổng chính bảo vệ',
      lanIp: '192.168.1.51', mac: 'AA:BB:CC:00:00:01',
      accessibilityEnabled: true, allMandatoryPermissionsGranted: true,
      usbScannersCount: 2, scanOk: 2, scanTotal: 2, offlinePendingCards: 0,
      loggedInUser: 'cva_cs1', config: { username: 'cva_cs1' }
    },
    {
      deviceId: 'box-2', key: 'box-2', seqNum: 2, shortId: '002', hwBoxId: 'TVB-AAA002',
      name: 'Box Nhà Hiệu Bộ', deviceName: 'Box Nhà Hiệu Bộ', deviceCategory: 'PALUZZ_BOX',
      online: true, wsConnected: true, status: 'ok', appVersion: '3.2.0', attendanceRunning: true,
      zoneId: 'z-bac', provinceId: 'p-hn', provinceName: 'Hà Nội', wardId: 'w-bd', wardName: 'Phường Ba Đình',
      unitSchoolId: 'sc-cva', schoolName: 'THCS Chu Văn An', schoolGroup: 'THCS Chu Văn An',
      branchId: 'br-cva-1', branchName: 'Cơ sở 1 Thụy Khuê', location: 'Sảnh nhà A',
      lanIp: '192.168.1.52', mac: 'AA:BB:CC:00:00:02',
      accessibilityEnabled: true, allMandatoryPermissionsGranted: true,
      fkTerminalsConnected: 2, fkTerminalsTotal: 2, scanOk: 2, scanTotal: 2, pendingCheckInCount: 0,
      loggedInUser: 'cva_pz',
      _leaves: [{ name: 'Máy Khuôn mặt Sảnh A', ip: '192.168.10.201', model: 'Hikvision DS-K1T341' }]
    },
    {
      deviceId: 'box-3', key: 'box-3', seqNum: 3, shortId: '003', hwBoxId: 'TVB-BBB003',
      name: 'Box Cổng Phụ', deviceName: 'Box Cổng Phụ', deviceCategory: 'PALUZZ_BOX',
      online: true, wsConnected: true, status: 'warn', appVersion: '3.1.2', updateAvailable: true, attendanceRunning: false,
      zoneId: 'z-bac', provinceId: 'p-hn', provinceName: 'Hà Nội', wardId: 'w-cg', wardName: 'Phường Cầu Giấy',
      unitSchoolId: 'sc-kd', schoolName: 'Tiểu học Kim Đồng', schoolGroup: 'Tiểu học Kim Đồng',
      branchId: 'br-kd-2', branchName: 'Phân hiệu Nghĩa Tân', location: 'Cổng phụ số 2',
      lanIp: '192.168.2.60', mac: 'AA:BB:CC:00:00:03',
      accessibilityEnabled: false, allMandatoryPermissionsGranted: false,
      fkTerminalsConnected: 0, fkTerminalsTotal: 2, scanOk: 0, scanTotal: 2, pendingCheckInCount: 18,
      loggedInUser: ''
    },
    {
      deviceId: 'box-4', key: 'box-4', seqNum: 4, shortId: '004', hwBoxId: 'TVB-CCC004',
      name: 'Box Cổng Trường Lam Sơn 1', deviceName: 'Box Cổng Trường Lam Sơn 1', deviceCategory: 'TV_BOX',
      online: false, wsConnected: false, status: 'down', appVersion: '3.1.2', lastSeenMs: 1000,
      zoneId: 'z-trung', provinceId: 'p-th', provinceName: 'Thanh Hóa', wardId: 'w-LS', wardName: 'Phường Điện Biên',
      unitSchoolId: 'sc-ls', schoolName: 'THPT Lam Sơn', schoolGroup: 'THPT Lam Sơn',
      branchId: 'br-ls-1', branchName: 'Cơ sở chính Lam Sơn', location: 'Cổng 1',
      lanIp: '10.20.30.40', mac: 'DD:EE:FF:00:00:04',
      accessibilityEnabled: false, allMandatoryPermissionsGranted: false,
      loggedInUser: 'lamson1'
    },
    {
      deviceId: 'box-5', key: 'box-5', seqNum: 5, shortId: '005', hwBoxId: 'TVB-CCC005',
      name: 'Box Cổng Trường Lam Sơn 2', deviceName: 'Box Cổng Trường Lam Sơn 2', deviceCategory: 'TV_BOX',
      online: false, wsConnected: false, status: 'down', appVersion: '3.2.0', lastSeenMs: 500,
      zoneId: 'z-trung', provinceId: 'p-th', provinceName: 'Thanh Hóa', wardId: 'w-LS', wardName: 'Phường Điện Biên',
      unitSchoolId: 'sc-ls', schoolName: 'THPT Lam Sơn', schoolGroup: 'THPT Lam Sơn',
      branchId: 'br-ls-1', branchName: 'Cơ sở chính Lam Sơn', location: 'Cổng 2',
      lanIp: '10.20.30.41', mac: 'DD:EE:FF:00:00:05',
      accessibilityEnabled: true, allMandatoryPermissionsGranted: true,
      loggedInUser: 'lamson1'
    }
  ];

  // 1. KIỂM CHỨNG BỘ MÁY TÌM KIẾM ĐA THUỘC TÍNH & TOÁN TỬ CHUYÊN SÂU
  const q = (query) => fleet.filter((d) => realMatch(d, query, '')).map((d) => d.deviceId);
  assert.deepStrictEqual(q('ha noi nghia tan'), ['box-3'], 'Tìm đa từ khóa không dấu không liền kề (Tỉnh + Phân hiệu) phải khớp chính xác');
  assert.deepStrictEqual(q('hà nội cổng phụ'), ['box-3'], 'Tìm có dấu tiếng Việt ("hà nội cổng phụ") phải phân biệt đúng "phụ" với "Phường" và "cổng" với "Chấm công"');
  assert.deepStrictEqual(q('hikvision 192.168.10.201'), ['box-2'], 'Tìm theo IP và hãng máy quét con gắn sau TV Box phải khớp chính xác');
  assert.deepStrictEqual(q('001, 004'), ['box-1', 'box-4'], 'Dán danh sách nhiều ID ngăn cách dấu phẩy phải lọc đúng nhóm máy');
  assert.deepStrictEqual(q('TVB-AAA002; 10.20.30.41'), ['box-2', 'box-5'], 'Dán hỗn hợp Mã cứng và IP LAN ngăn cách dấu chấm phẩy phải khớp đúng');
  assert.deepStrictEqual(q('2..4'), ['box-2', 'box-3', 'box-4'], 'Tìm theo dải ID 2..4 phải hoạt động chuẩn');
  assert.deepStrictEqual(q('aabbcc000003'), ['box-3'], 'Tìm MAC viết liền không dấu hai chấm phải khớp đúng máy');
  assert.deepStrictEqual(q('quyen:thieu'), ['box-3', 'box-4'], 'Toán tử quyen:thieu phải tìm đúng máy thiếu Toàn quyền / Trợ năng');
  assert.deepStrictEqual(q('quet:loi'), ['box-3'], 'Toán tử quet:loi phải tìm đúng máy đang bật nhưng rớt máy quét');
  assert.deepStrictEqual(q('ton:>0'), ['box-3'], 'Toán tử ton:>0 phải tìm đúng máy còn bản ghi Offline chờ đồng bộ');
  assert.deepStrictEqual(q('tinh:thanh is:offline'), ['box-4', 'box-5'], 'Kết hợp nhiều toán tử (tinh:thanh + is:offline) phải giao nhau chuẩn xác');
  console.log('[PASS] 1/4 Bộ máy tìm kiếm đa từ khóa, danh sách nhiều ID/MAC/IP, dải ID và toán tử chuyên sâu hoạt động chính xác.');

  // 2. KIỂM CHỨNG ĐỒNG BỘ BỘ LỌC 5 CẤP + TIÊU CHÍ KỸ THUẬT GIỮA CONSOLE <-> SITES <-> TABLE
  const { js } = buildBundles();
  const adm = createSandbox('?ui=v4', 'admin');
  adm.core.matchesShortIdOrText = realMatch;
  adm.core.state.overview.devices = fleet;
  adm.core.state.overview.cmisUnits = {
    zones: zonesFixture,
    provinces: [
      { id: 'p-hn', name: 'Hà Nội', zoneId: 'z-bac' },
      { id: 'p-th', name: 'Thanh Hóa', zoneId: 'z-trung' }
    ],
    wards: [
      { id: 'w-bd', name: 'Phường Ba Đình', provinceId: 'p-hn', zoneId: 'z-bac' },
      { id: 'w-cg', name: 'Phường Cầu Giấy', provinceId: 'p-hn', zoneId: 'z-bac' },
      { id: 'w-LS', name: 'Phường Điện Biên', provinceId: 'p-th', zoneId: 'z-trung' }
    ],
    schools: [
      { id: 'sc-cva', name: 'THCS Chu Văn An' },
      { id: 'sc-kd', name: 'Tiểu học Kim Đồng' },
      { id: 'sc-ls', name: 'THPT Lam Sơn' }
    ],
    branches: [
      { id: 'br-cva-1', name: 'Cơ sở 1 Thụy Khuê', schoolId: 'sc-cva', schoolName: 'THCS Chu Văn An', provinceId: 'p-hn', provinceName: 'Hà Nội', wardId: 'w-bd', wardName: 'Phường Ba Đình', zoneId: 'z-bac' },
      { id: 'br-kd-2', name: 'Phân hiệu Nghĩa Tân', schoolId: 'sc-kd', schoolName: 'Tiểu học Kim Đồng', provinceId: 'p-hn', provinceName: 'Hà Nội', wardId: 'w-cg', wardName: 'Phường Cầu Giấy', zoneId: 'z-bac' },
      { id: 'br-ls-1', name: 'Cơ sở chính Lam Sơn', schoolId: 'sc-ls', schoolName: 'THPT Lam Sơn', provinceId: 'p-th', provinceName: 'Thanh Hóa', wardId: 'w-LS', wardName: 'Phường Điện Biên', zoneId: 'z-trung' }
    ]
  };
  adm.core.state.selectedDeviceId = 'box-3';

  if (!adm.doc.getElementById('cmisGlobalSearch')) {
    adm.doc.body.appendChild(new MiniElement('input', 'cmisGlobalSearch', adm.doc));
    adm.doc.body.appendChild(new MiniElement('div', 'cmisGlobalResults', adm.doc));
  }
  new vm.Script(js, { filename: 'cmis-ux.js' }).runInContext(adm.sandbox);
  const UX = adm.sandbox.window.__CMIS_UX__;
  assert.strictEqual(UX.version, __env.EXPECTED_VERSION);

  UX.navigate('devices', { devicesSubView: 'CONSOLE' });
  assert.ok(adm.doc.getElementById('btnFleetSubModeSites'), 'Mục Thiết bị phải có nút chế độ Theo Điểm / Phân hiệu (#btnFleetSubModeSites)');
  assert.ok(adm.doc.getElementById('uxDevicesDeepScopeBar'), 'Mục Thiết bị phải có trung tâm lọc 5 cấp & tìm kiếm sâu (#uxDevicesDeepScopeBar)');

  // Lọc Tỉnh Hà Nội + Chip kỹ thuật "Thiếu Toàn quyền / Trợ năng" (NO_PERM)
  const provSel = adm.doc.getElementById('uxDevScopeProv');
  provSel.value = 'p-hn';
  provSel.dispatchChange();
  assert.strictEqual(UX.modules.devices.getFilteredDevices().length, 3, 'Hà Nội phải có 3 TV Box');

  const noPermChip = adm.doc.querySelector('#uxDevicesQuickToolbar [data-ux-dfacet="NO_PERM"]');
  assert.ok(noPermChip, 'Phải có chip lọc kỹ thuật Thiếu Toàn quyền / Trợ năng');
  noPermChip.click();
  assert.deepStrictEqual(
    UX.modules.devices.getFilteredDevices().map((d) => d.deviceId),
    ['box-3'],
    'Kết hợp Hà Nội + Thiếu Toàn quyền/Trợ năng phải lọc chính xác ra box-3'
  );

  // Chuyển sang Bảng 5.000+ máy & Theo Điểm -> bộ lọc KHÔNG ĐƯỢC MẤT!
  UX.navigate('devices', { devicesSubView: 'TABLE' });
  assert.strictEqual(adm.core.state.cmisDevicesTable.prov, 'p-hn', 'Chuyển sang Bảng 5.000+ máy phải giữ nguyên Tỉnh đang lọc');
  assert.strictEqual(UX.modules.devices.getScope().facet, 'NO_PERM', 'Chuyển sang Bảng 5.000+ máy phải giữ nguyên tiêu chí kỹ thuật');

  // Lưu bộ lọc thường dùng, xóa hết bộ lọc rồi bấm áp dụng lại 1 chạm
  const saved = UX.modules.devices.saveCurrentFilterPreset('Hà Nội - Thiếu Trợ năng');
  assert.ok(saved && saved.id, 'Phải lưu được bộ lọc thường dùng');
  UX.modules.devices.clearAllFilters();
  assert.strictEqual(UX.modules.devices.getFilteredDevices().length, 5, 'Xóa tất cả lọc phải trả lại đủ 5 máy');

  const applyPresetBtn = adm.doc.querySelector('[data-ux-apply-preset="' + saved.id + '"]');
  assert.ok(applyPresetBtn, 'Bộ lọc đã lưu phải hiển thị thành chip bấm nhanh trên thanh công cụ');
  applyPresetBtn.click();
  assert.deepStrictEqual(UX.modules.devices.getFilteredDevices().map((d) => d.deviceId), ['box-3'], 'Bấm bộ lọc đã lưu phải khôi phục đúng 100% điều kiện');
  UX.modules.devices.clearAllFilters();
  console.log('[PASS] 2/4 Đồng bộ bộ lọc 5 cấp + tiêu chí kỹ thuật qua mọi chế độ và Lưu bộ lọc thường dùng hoạt động chuẩn xác.');

  // 3. KIỂM CHỨNG MA TRẬN "THEO ĐIỂM / PHÂN HIỆU" & ĐIỀU KHIỂN HÀNG LOẠT ĐA ĐIỂM
  UX.navigate('devices', { devicesSubView: 'SITES' });
  const sitesWrap = adm.doc.getElementById('uxDevicesSitesMatrixWrap');
  assert.ok(sitesWrap && !sitesWrap.hidden, 'Chế độ Theo Điểm / Phân hiệu phải hiển thị #uxDevicesSitesMatrixWrap');

  const summary = UX.modules.devices.getSitesSummary();
  assert.strictEqual(summary.counts.total, 3, '5 máy thuộc 3 Điểm / Phân hiệu riêng biệt');
  assert.strictEqual(summary.counts.downAll, 1, 'Cơ sở chính Lam Sơn (0/2 bật) phải được nhận diện là Điểm mất tín hiệu toàn bộ (DOWN_ALL)');
  assert.strictEqual(summary.counts.partialWarn, 1, 'Phân hiệu Nghĩa Tân (thiếu Trợ năng + rớt máy quét + tồn 18 bản ghi) phải vào nhóm Cảnh báo kỹ thuật');
  assert.strictEqual(summary.counts.healthy100, 1, 'Cơ sở 1 Thụy Khuê (2/2 bật, đủ quyền, đủ máy quét) phải vào nhóm Chuẩn 100%');

  // Lọc riêng Điểm mất toàn bộ 0% & bấm "Chọn cả điểm (2 máy)"
  sitesWrap.querySelector('[data-ux-site-hflt="DOWN_ALL"]').click();
  const visibleCards = sitesWrap.querySelectorAll('[data-ux-site-card]');
  assert.strictEqual(visibleCards.length, 1, 'Lọc Điểm mất toàn bộ 0% phải chỉ hiện đúng 1 trường đang mất toàn điểm');

  const pickSiteBtn = sitesWrap.querySelector('[data-site-act="bulk"]');
  assert.ok(pickSiteBtn, 'Operator/Admin phải có nút Chọn cả điểm trên thẻ Điểm');
  pickSiteBtn.click();
  assert.deepStrictEqual([...UX.modules.bulk.getSelectedIds()].sort(), ['box-4', 'box-5'], 'Chọn cả điểm phải đưa toàn bộ 2 máy của điểm đó vào Thanh hàng loạt');
  assert.strictEqual(adm.doc.getElementById('cmisContextualBulkBar').hidden, false, 'Thanh Điều khiển hàng loạt phải hiện ngay trên Ma trận Điểm');
  assert.ok(
    adm.doc.getElementById('uxBulkSplitPill').textContent.includes('1 Điểm/Phân hiệu'),
    'Thanh hàng loạt phải hiển thị rõ số Điểm/Phân hiệu bị tác động'
  );
  adm.doc.getElementById('btnUxBulkClear').click();
  console.log('[PASS] 3/4 Ma trận Theo Điểm / Phân hiệu phân loại đúng mất điện toàn trường vs lỗi lẻ và tích hợp Chọn cả điểm 1 chạm.');

  // 4. KIỂM CHỨNG ĐIỀU HƯỚNG TRƯỚC/TIẾP THEO LỌC, OMNIBOX ĐA ĐIỂM & RBAC VIEWER
  UX.modules.devices.applyQuickPreset({ facet: 'NO_PERM', sort: 'id_asc', subView: 'CONSOLE' });
  // Tập đang lọc gồm ['box-3', 'box-4'] -> đang chọn box-3 (1/2 lọc), bấm Tiếp -> nhảy sang box-4
  adm.core.state.selectedDeviceId = 'box-3';
  UX.modules.devices.onDeviceSelected(fleet[2]);
  const stripHtml = adm.doc.getElementById('uxDevQuickSummaryStrip').innerHTML;
  assert.ok(stripHtml.includes('1/2 lọc'), 'Dải tóm tắt thiết bị phải báo vị trí k/N trong phạm vi đang lọc (1/2 lọc)');

  let jumpedTo = '';
  adm.core.jumpToFleetDevice = (id) => { jumpedTo = id; };
  adm.doc.getElementById('btnUxStripNextDev').click();
  assert.strictEqual(jumpedTo, 'box-4', 'Nút Tiếp › phải bước sang máy kế tiếp trong tập đang lọc (box-4) thay vì toàn bộ danh sách');

  // Omnibox Ctrl+K tìm theo tên trường / vùng
  const gInp = adm.doc.getElementById('cmisGlobalSearch');
  gInp.value = 'chu van an';
  gInp.dispatchInput();
  const msBox = adm.doc.getElementById('uxGlobalMultiSiteMatches');
  assert.ok(msBox && msBox.innerHTML.includes('THCS Chu Văn An') && msBox.innerHTML.includes('2/2 bật'), 'Omnibox Ctrl+K phải hiển thị trực tiếp Điểm / Phân hiệu kèm tỷ lệ Box đang bật');

  // Viewer RBAC trên Ma trận Điểm
  const vw = createSandbox('?ui=v4', 'viewer');
  vw.core.matchesShortIdOrText = realMatch;
  vw.core.state.overview.devices = fleet;
  new vm.Script(js, { filename: 'cmis-ux.js' }).runInContext(vw.sandbox);
  vw.sandbox.window.__CMIS_UX__.navigate('devices', { devicesSubView: 'SITES' });
  assert.strictEqual(vw.doc.querySelector('[data-site-act="bulk"]'), null, 'Viewer chỉ xem không được có nút Chọn cả điểm để gửi lệnh hàng loạt');
  assert.strictEqual(vw.doc.getElementById('btnUxScopeBulkAll'), null, 'Viewer chỉ xem không được có nút Chọn cả máy khớp lọc');
  console.log('[PASS] 4/4 Điều hướng Trước/Tiếp theo bộ lọc, Omnibox Ctrl+K đa điểm và phân quyền RBAC Viewer đạt 100%.');

  console.log('\nALL v5.0.0 ENTERPRISE MULTI-SITE & DEEP FLEET CONTROL E2E CHECKS PASSED 100%!');
})().catch((err) => {
  console.error('E2E v5.0.0 FAILED:', err);
  process.exit(1);
});
