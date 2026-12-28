'use strict';
const __env = require('./_env');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const CORE_JS = path.join(__env.SERVER_DIR, 'frontend', 'core', 'portal-core.js');
const MON_JS = path.join(__env.SERVER_DIR, 'web', 'modules', '04-unified-monitoring.js');
const UX_CSS = path.join(__env.SERVER_DIR, 'web', 'styles', 'cmis-ux.css');

(async () => {
  console.log('=== CMIS v6.0.8 E2E: Distributed Multi-Tier Branching Tree Diagram & Per-Level Direct Controls ===');

  const coreJs = fs.readFileSync(CORE_JS, 'utf8');
  const monJs = fs.readFileSync(MON_JS, 'utf8');
  const uxCss = fs.readFileSync(UX_CSS, 'utf8');

  // 1. Verify 6-Tier Distributed Tree & 3-Column SVG Fan-Out Architecture in portal-core.js
  for (const marker of [
    'function buildDistributedMultiTierControlTreeHtml(',
    'function bindDistributedMultiTierControlTreeEvents(',
    'const hBez = function (x1, y1, x2, y2)',
    'const vBez = function (x1, y1, x2, y2)',
    'uxTreeTierControlStrip',
    'uxDistributedControlTree',
    'CẤP 0 · GỐC HỆ THỐNG',
    'CẤP 1 · TỈNH / THÀNH',
    'CẤP 2 · XÃ / PHƯỜNG',
    'CẤP 3 · TRƯỜNG',
    'CẤP 4 · PHÂN HIỆU &amp; SWITCH',
    'CẤP 5 · BOX',
    'data-dt-depth="1"',
    'data-dt-depth="5"',
    'data-dt-inline-lan=',
    'data-dt-drawer=',
    'data-dt-console=',
    'data-dt-iphist=',
    'data-dt-ota=',
    'data-dt-reset='
  ]) {
    assert.ok(coreJs.includes(marker), `portal-core.js must contain distributed multi-tier tree marker: ${marker}`);
  }
  console.log('[PASS] 1/3 6-Tier Distributed Branching Control Tree & 3-Column SVG Fan-Out markers verified');

  // 2. Verify CSS Orthogonal Tree Connectors (├─ / └─), Tier Pills, Leaf Fan Grid & Zero Duplicate Map Headers
  for (const cssMarker of [
    'html.cmis-ux-v4 #main-tab-map > .cmis-page-head',
    'html.cmis-ux-v4 #main-tab-map > .cmis-filters-bar',
    'html.cmis-ux-v4 .ux-dtree-trunk::before',
    'html.cmis-ux-v4 .ux-dtree-children::before',
    'html.cmis-ux-v4 .ux-dtree-item::before',
    'html.cmis-ux-v4 .ux-dtree-item:last-child::after',
    'html.cmis-ux-v4 .ux-dtree-box-fan',
    'html.cmis-ux-v4 .ux-tier-pill.is-t1',
    'html.cmis-ux-v4 .ux-tier-pill.is-t5',
    'html.cmis-ux-v4 .ux-gcol-hdr'
  ]) {
    assert.ok(uxCss.includes(cssMarker), `cmis-ux.css must style distributed tree element: ${cssMarker}`);
  }
  assert.ok(monJs.includes('1. Sơ đồ Nhánh Cây Phân Tán (6 Cấp &amp; Bản đồ)') && monJs.includes('syncFromMapState'),
    '04-unified-monitoring.js must expose distributed 6-tier tree tab and two-way filter sync');
  console.log('[PASS] 2/3 CSS orthogonal tree connectors, tier badges & monitoring header sync verified');

  // 3. Functional Execution of buildDistributedMultiTierControlTreeHtml across Depth 1..5
  const fnStart = coreJs.indexOf('function buildDistributedMultiTierControlTreeHtml(');
  const fnEnd = coreJs.indexOf('function bindDistributedMultiTierControlTreeEvents(', fnStart);
  assert.ok(fnStart > 0 && fnEnd > fnStart, 'Must extract buildDistributedMultiTierControlTreeHtml cleanly');

  const mockState = {
    cmisMap: { treeAxis: 'GEO', dtreeDepth: 5, dtreeExp: {}, dtreeLanOpen: {}, issues: false },
    overview: { devices: [] }
  };
  const treeBuilder = vm.runInNewContext(
    '(function(state, stripViAccents, canUserMinRole, getDevShortId, isPaluzzBox, collectUnifiedScannerLeaves, evaluateDeviceReboot3Conditions, escHtml, cmisStatusTag, buildVisualSvgLanTopoHtml, matchesShortIdOrText, cmisIlluImgHtml) {\n' +
      coreJs.slice(fnStart, fnEnd) +
      '\nreturn buildDistributedMultiTierControlTreeHtml;\n})',
    {}
  )(
    mockState,
    (s) => String(s || '').toLowerCase(),
    () => true,
    (d) => d.shortId || '001',
    (d) => d.deviceCategory === 'PALUZZ_BOX',
    (d) => d._leaves || [],
    () => ({ ready: true, doneCount: 3, summaryText: 'Đủ 3/3' }),
    (s) => String(s == null ? '' : s),
    (tone, lbl) => `<span class="tag">${lbl}</span>`,
    () => '<div class="mock-inline-lan-svg">LAN_SVG</div>',
    () => true,
    (name) => `<img src="/frontend/public/illustrations/${name}.svg" alt="">`
  );

  const mockUnits = {
    total: { boxOn: 2, boxTotal: 2, branches: 1, schools: 1 },
    provinces: [{ id: 'p_hn', name: 'Thành phố Hà Nội', stats: { schools: 1, branches: 1, boxOn: 2, boxTotal: 2, status: 'ok' } }],
    wards: [{ id: 'w_bd', provinceId: 'p_hn', name: 'Phường Ba Đình', stats: { schools: 1, branches: 1, boxOn: 2, boxTotal: 2, status: 'ok' } }],
    schools: [{ id: 's_cva', wardId: 'w_bd', name: 'Trường Tiểu học Chu Văn An', stats: { branches: 1, boxOn: 2, boxTotal: 2, status: 'ok' } }],
    branches: [{ id: 'b_main', schoolId: 's_cva', wardId: 'w_bd', provinceId: 'p_hn', wardName: 'Phường Ba Đình', provinceName: 'Thành phố Hà Nội', name: 'Cơ sở chính', stats: { boxOn: 2, boxTotal: 2, status: 'ok' } }]
  };
  const mockDevs = [
    { deviceId: 'd1', key: 'd1', shortId: '001', branchId: 'b_main', name: 'BOX-CVA-01', deviceCategory: 'TV_BOX', online: true, lanIp: '192.168.10.21', switchIp: '192.168.10.1', appVersion: '3.5.4', _leaves: [{ subCode: '001-1', name: 'Đầu đọc USB #1', online: true }] },
    { deviceId: 'd2', key: 'd2', shortId: '002', branchId: 'b_main', name: 'BOX-CVA-02', deviceCategory: 'PALUZZ_BOX', online: true, lanIp: '192.168.10.22', switchIp: '192.168.10.1', appVersion: '3.5.4', _leaves: [{ subCode: '002-1', name: 'Hikvision Face #1', online: true }] }
  ];

  // At Depth 5: all 6 tiers (CẤP 0 -> CẤP 1 -> CẤP 2 -> CẤP 3 -> CẤP 4 -> CẤP 5) must expand into nested .ux-dtree-children & .ux-dtree-box-fan
  const htmlDepth5 = treeBuilder(mockUnits, null, null, null, mockDevs, [], null, () => true);
  assert.ok(htmlDepth5.includes('is-tier-1') && htmlDepth5.includes('is-tier-2') && htmlDepth5.includes('is-tier-3') && htmlDepth5.includes('is-tier-4'),
    'Depth 5 must render nested Tier 1, Tier 2, Tier 3, and Tier 4 branches');
  assert.ok(htmlDepth5.includes('ux-dtree-box-fan') && htmlDepth5.includes('BOX-CVA-01') && htmlDepth5.includes('BOX-CVA-02') && htmlDepth5.includes('Switch LAN: 192.168.10.1'),
    'Depth 5 must fan out distributed TV Box cards with Switch LAN IP and direct controls');

  // At Depth 1: only Tier 1 (Provinces) is shown collapsed without flooding lower tiers
  mockState.cmisMap.dtreeDepth = 1;
  const htmlDepth1 = treeBuilder(mockUnits, null, null, null, mockDevs, [], null, () => true);
  assert.ok(htmlDepth1.includes('is-tier-1') && !htmlDepth1.includes('is-tier-2') && !htmlDepth1.includes('ux-dtree-box-fan'),
    'Depth 1 must cleanly collapse child tiers below Province level');
  console.log('[PASS] 3/3 Runtime execution of 6-tier distributed tree depth 1..5 & Switch/Box fan-out verified');

  console.log('=== ALL CMIS v6.0.8 DISTRIBUTED MULTI-TIER TREE TESTS PASSED ===');
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
