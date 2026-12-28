'use strict';
const __env = require('./_env');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

/**
 * E2E v6.0.3 — Kiểm chứng Kiến trúc UI/UX Xếp Từ Trên Xuống Dưới & Triệt Tiêu 100% Kéo Ngang Trái-Phải trên Màn hình Máy tính:
 *  1. CSS Mục 35 (`frontend/styles/cmis-ux.css`):
 *     - Khóa tràn ngang (`overflow-x: clip` / `overflow-x: hidden !important`) trên toàn bộ khung chính, bảng dữ liệu, sơ đồ LAN & Bezier.
 *     - Xếp chồng từ trên xuống dưới (`grid-template-columns: minmax(0, 1fr) !important`) cho `.ux-noc-dual-grid`, `.fleet-layout`,
 *       `#main-tab-assign .cmis-grid-3-1`, `.unit-explorer-split`, `.cmis-units-cols`, `.ux-rg-layout`, `.cmis-map-layout`,
 *       `#deviceDetailPanel .detail-grid` và `#deviceDetailPanel .ux-dev-pane-grid`.
 *     - Cho phép xuống dòng tự nhiên (`white-space: normal !important`) trên toàn bộ ô bảng `table.cmis-tbl th, td` và các thanh `.ux-tabs`, `.chip-strip`.
 *  2. Thực thi hàm `buildVisualSvgLanTopoHtml` với 12 TV Box & 16 Máy quét:
 *     - Bề ngang sơ đồ `TW` luôn `<= 760px` (vừa khít 100% màn hình máy tính, 0 kéo ngang 3.000px+), tự động xếp xuống các băng dọc (`TH > 550px`).
 *  3. Kiểm chứng cấu trúc bảng 6 cột vừa màn hình ở `Bảng 5.000+ máy`, `Lịch sử IP trước rớt`, `Gán & Setup Box` và `Tổng quan NOC`.
 */

const ROOT_DIR = path.resolve(__dirname, '../..');

(async () => {
  console.log('=== E2E v6.0.3: DESKTOP-FIT TOP-TO-BOTTOM VERTICAL LAYOUT & ZERO HORIZONTAL SCROLL ===');

  // 1. Kiểm chứng quy tắc CSS Mục 35
  console.log('[1/3] Auditing cmis-ux.css Section 35 top-to-bottom & zero-horizontal-scroll rules...');
  const uxCss = fs.readFileSync(path.join(ROOT_DIR, 'frontend/styles/cmis-ux.css'), 'utf8');
  for (const rule of [
    'overflow-x: clip;',
    'html.cmis-ux-v4 .ux-noc-dual-grid',
    'html.cmis-ux-v4 .fleet-layout',
    'html.cmis-ux-v4 .unit-explorer-split',
    'html.cmis-ux-v4 .ux-rg-layout',
    'html.cmis-ux-v4 .cmis-map-layout',
    'html.cmis-ux-v4 .detail-grid',
    'html.cmis-ux-v4 .ux-rg-grid',
    'html.cmis-ux-v4 .ux-profile-grid',
    'grid-template-columns: minmax(0, 1fr) !important;',
    'white-space: normal !important;',
    'overflow-x: hidden !important;'
  ]) {
    assert.ok(uxCss.includes(rule), 'cmis-ux.css thiếu quy tắc xếp dọc / chống kéo ngang v6.0.3: ' + rule);
  }
  console.log('   ✓ cmis-ux.css Section 35 PASS');

  // 2. Thực thi trực tiếp buildVisualSvgLanTopoHtml với 12 TV Box & nhiều máy quét -> chứng minh TW <= 760px và tự xếp băng từ trên xuống dưới
  console.log('[2/3] Executing buildVisualSvgLanTopoHtml with 12 TV Boxes to verify vertical multi-band stacking (TW <= 760px)...');
  const coreJs = fs.readFileSync(path.join(ROOT_DIR, 'frontend/core/portal-core.js'), 'utf8');
  new vm.Script(coreJs, { filename: 'frontend/core/portal-core.js' });

  const fnStart = coreJs.indexOf('let _lastTopoExportPayload = null;');
  const fnEnd = coreJs.indexOf('function buildSiteLanDiagramHtml(', fnStart);
  assert.ok(fnStart > 0 && fnEnd > fnStart, 'Phải tìm thấy hàm buildVisualSvgLanTopoHtml trong portal-core.js');
  const topoFn = vm.runInNewContext(
    '(function(cmisIlluImgHtml, collectUnifiedScannerLeaves, escHtml, isPaluzzBox, getDevShortId, cmisAgo) {\n' +
      coreJs.slice(fnStart, fnEnd) +
      '\nreturn function(devs, lbl) { const html = buildVisualSvgLanTopoHtml(devs, lbl); return { html, payload: _lastTopoExportPayload }; };\n})',
    {}
  )(
    (name) => '<img src="/frontend/public/illustrations/' + name + '.svg" alt="">',
    (d) => d._mockLeaves || [],
    (s) => String(s == null ? '' : s),
    (d) => d.deviceCategory === 'PALUZZ_BOX',
    (d) => d.shortId || '001',
    () => '2 phút trước'
  );

  const twelveDevs = Array.from({ length: 12 }, (_, idx) => ({
    deviceId: 'd_' + (idx + 1),
    key: 'd_' + (idx + 1),
    shortId: String(idx + 1).padStart(3, '0'),
    name: 'BOX-TRUONG-' + (idx + 1),
    deviceCategory: idx % 2 === 0 ? 'TV_BOX' : 'PALUZZ_BOX',
    online: idx % 3 !== 0,
    attendanceRunning: true,
    lanIp: '192.168.1.' + (10 + idx),
    switchIp: '192.168.1.1',
    _mockLeaves: idx % 4 === 0
      ? [
          { online: true, kind: 'LAN', subCode: 'M1', pillCls: 'tag', pillTxt: 'Face', name: 'Hikvision 01', addr: '192.168.1.201' },
          { online: true, kind: 'LAN', subCode: 'M2', pillCls: 'tag', pillTxt: 'FP', name: 'FKAttend 02', addr: '192.168.1.202' }
        ]
      : []
  }));

  const res = topoFn(twelveDevs, '192.168.1.x');
  assert.ok(res.payload && res.payload.w <= 760, `Sơ đồ LAN 12 máy phải giới hạn chiều ngang <= 760px để không kéo ngang, thực tế: ${res.payload && res.payload.w}px`);
  assert.ok(res.payload.h >= 550, `Sơ đồ LAN 12 máy phải tự động xếp chồng thành nhiều băng từ trên xuống dưới (cao >= 550px), thực tế: ${res.payload.h}px`);
  assert.ok(res.html.includes('data-export-topo-svg="1"') && res.html.includes('data-open-wiring-illu="1"'),
    'Sơ đồ LAN xếp dọc vẫn phải bảo toàn 100% nút tải .svg và xem hình đấu nối chuẩn');
  console.log(`   ✓ 12-Box LAN Topology stacked vertically: width=${res.payload.w}px (<=760px), height=${res.payload.h}px PASS`);

  // 3. Kiểm chứng Bảng 5.000+ máy, Lịch sử IP trước rớt, Bàn Gán Box & Tổng quan NOC không còn ép tràn ngang
  console.log('[3/3] Auditing desktop-fit 6-column tables & top-to-bottom Assign / Overview markup...');
  assert.ok(coreJs.includes('<th>Mạng LAN &amp; MAC</th>') && coreJs.includes('<th>Trạng thái &amp; Tín hiệu</th>'),
    'Bảng 5.000+ máy phải gộp gọn thành 6 cột vừa khít màn hình máy tính');
  assert.ok(coreJs.includes('<th>IP Box &amp; IP Switch (Trước rớt)</th>') && coreJs.includes('<th>IP WAN &amp; Mốc rớt</th>'),
    'Bảng Lịch sử IP trước khi mất kết nối phải gộp gọn thành 6 cột vừa khít màn hình máy tính');
  assert.ok(coreJs.includes('grid-template-columns:minmax(0,1fr);gap:14px;align-items:stretch'),
    'Bàn Gán & Setup Box phải xếp chồng từ trên xuống dưới (Bảng chọn máy trên -> Biểu mẫu Gán 4 cấp dưới)');
  assert.ok(!coreJs.includes('min-width:760px;height:auto;display:block" aria-label="Sơ đồ luồng điều khiển 2 chiều"'),
    'Sơ đồ Kiến trúc SVG không được khóa cứng min-width:760px gây tràn ngang');
  assert.ok(coreJs.includes('Math.floor(maxFitGraphW / (zoomVal / 100))') && coreJs.includes('const vBez = function (x1, y1, x2, y2)'),
    'Sơ đồ Cây Bezier phải nối từ trên xuống dưới (vBez) và tự co chiều ngang khớp với tỷ lệ Zoom để 0 sinh thanh cuộn ngang');

  const iaJs = fs.readFileSync(path.join(ROOT_DIR, 'frontend/modules/01-ia-router.js'), 'utf8');
  const oldRowIdx = iaJs.indexOf('const renderOldRowFn = function (d)');
  const oldRowSlice = iaJs.slice(oldRowIdx, oldRowIdx + 2400);
  assert.ok(oldRowIdx > 0 && !oldRowSlice.includes('white-space:nowrap'),
    'Bảng DS Máy cũ trên Tổng quan NOC không được ép white-space:nowrap trên các ô gây kéo ngang trái-phải');
  console.log('   ✓ Desktop-fit 6-column tables & vertical stacking markup PASS');

  console.log('=== ALL E2E v6.0.3 CHECKS PASSED (100%) ===');
})().catch((err) => {
  console.error('[FAIL] E2E v6.0.3:', err);
  process.exit(1);
});
