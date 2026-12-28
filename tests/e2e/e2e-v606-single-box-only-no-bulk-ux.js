'use strict';
const __env = require('./_env');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const INDEX_HTML = path.join(__env.SERVER_DIR, 'frontend', 'index.html');
const CORE_JS = path.join(__env.SERVER_DIR, 'frontend', 'core', 'portal-core.js');
const UX_CSS = path.join(__env.SERVER_DIR, 'web', 'styles', 'cmis-ux.css');
const ROUTER_JS = path.join(__env.SERVER_DIR, 'web', 'modules', '01-ia-router.js');

let baseSrc = fs.readFileSync(path.join(__dirname, 'e2e-v400-frontend-dom-runtime.js'), 'utf8');
baseSrc = baseSrc.slice(0, baseSrc.indexOf('(async () => {'));
const mod = { exports: {} };
new Function('require', 'module', 'exports', '__dirname', baseSrc + '\nmodule.exports = { createSandbox, MiniElement, buildBundles };')(require, mod, mod.exports, __dirname);
const { createSandbox, buildBundles } = mod.exports;
const settle = async () => { for (let i = 0; i < 6; i++) await new Promise((r) => setImmediate(r)); };

(async () => {
  console.log('=== CMIS v6.0.6 E2E: Pure Single-Box Setup & Control UX (100% Bulk Controls Hidden) ===');

  const html = fs.readFileSync(INDEX_HTML, 'utf8');
  const coreJs = fs.readFileSync(CORE_JS, 'utf8');
  const uxCss = fs.readFileSync(UX_CSS, 'utf8');
  const routerJs = fs.readFileSync(ROUTER_JS, 'utf8');

  // 1. Verify CSS strictly hides 100% of bulk bars, multi-checkboxes, Excel batch buttons & unit/alert batch strips
  for (const selector of [
    'html.cmis-ux-v4 #cmisContextualBulkBar',
    'html.cmis-ux-v4 #uxListSelRow',
    'html.cmis-ux-v4 #main-tab-batch',
    'html.cmis-ux-v4 #main-tab-fleet .ux-dev-chk-wrap',
    'html.cmis-ux-v4 #main-tab-fleet .ux-tbl-chk-th',
    'html.cmis-ux-v4 #main-tab-fleet .ux-tbl-chk-td',
    'html.cmis-ux-v4 .ux-bulk-only-ctrl',
    'html.cmis-ux-v4 [data-site-act="bulk"]',
    'html.cmis-ux-v4 #btnUxScopeBulkAll',
    'html.cmis-ux-v4 #btnUxDevBarExcel',
    'html.cmis-ux-v4 #btnOpenBulkExcelTop',
    'html.cmis-ux-v4 #btnFleetBulkExcelTop',
    'html.cmis-ux-v4 #btnNocBulkExcel',
    'html.cmis-ux-v4 #btnQsuSwitchExcel',
    'html.cmis-ux-v4 #btnAsgOpenExcel',
    'html.cmis-ux-v4 #btnAsgAutoImport',
    'html.cmis-ux-v4 #btnUnitsAutoFromGroups',
    'html.cmis-ux-v4 #btnUnitsBulkAddBranches',
    'html.cmis-ux-v4 .unit-cmd-strip',
    'html.cmis-ux-v4 [data-mat-batch]',
    'html.cmis-ux-v4 #btnGraphBatchScope',
    'html.cmis-ux-v4 #btnUxAlAutoHeal',
    'html.cmis-ux-v4 [data-ux-grp-fix]'
  ]) {
    assert.ok(uxCss.includes(selector), `cmis-ux.css must hide bulk UI selector: ${selector}`);
  }
  console.log('[PASS] 1/3 CSS strictly hides all 23 bulk, multi-select, Excel import & batch-command selectors');

  // 2. Verify Single-Box clamping in openQuickSetupModal & renderCmisAssignTab
  assert.ok(html.includes('+ Setup 1 Box') && html.includes('Bước 1: Chọn 1 TV Box để kiểm tra &amp; cài đặt'),
    'index.html must clearly guide 1-by-1 single-box selection & setup');
  assert.ok(coreJs.includes('if (targetDevs.length > 1) {\n          targetDevs = [targetDevs[0]];\n        }\n        const isAddNew = Boolean(options.addNew || targetDevs.length === 0);\n        const isMulti = false;'),
    'openQuickSetupModal must strictly clamp targetDevs to 1 single TV Box (isMulti = false)');
  assert.ok(coreJs.includes('const isBulkAssignMode = false;') && !coreJs.includes('id="chkPendPageAll"'),
    'renderCmisAssignTab must enforce single-box assignment mode with zero multi-select checkboxes');
  assert.ok(coreJs.includes('id="btnQsuSwitchExcel" hidden') && coreJs.includes('id="btnAsgOpenExcel" hidden'),
    'Quick Setup modal and Assign tab must hide Excel batch buttons');
  assert.ok(!routerJs.includes('Nhập danh sách hàng loạt từ Excel / CSV') && !routerJs.includes('openBulkHint: true'),
    'Router & Ctrl+K palette must not advertise Excel bulk import or bulk selection toasts');
  console.log('[PASS] 2/3 Single-Box clamping in Quick Setup Modal & Assign Workspace verified');

  // 3. DOM Runtime Verification: Overview, Devices Toolbar, Sidebar & Legacy batch redirect
  const { js } = buildBundles();
  const adm = createSandbox('?ui=v4', 'admin');
  new vm.Script(js, { filename: 'cmis-ux.js' }).runInContext(adm.sandbox);
  const UX = adm.sandbox.window.__CMIS_UX__;
  assert.strictEqual(UX.version, __env.EXPECTED_VERSION);

  UX.navigate('overview');
  await settle();
  const ovHtml = adm.doc.getElementById('uxOverviewCommandDeck').innerHTML;
  assert.ok(!ovHtml.includes('id="btnNocBulkExcel"'), 'Overview must not render Nhập Excel button');
  assert.ok(!ovHtml.includes('Gán hàng loạt'), 'Overview must not show Gán hàng loạt label');

  UX.navigate('devices');
  await settle();
  const qbarHtml = adm.doc.getElementById('uxDevicesQuickToolbar').innerHTML;
  assert.ok(qbarHtml.includes('+ Setup 1 Box'), 'Devices toolbar primary CTA must be + Setup 1 Box');
  assert.ok(qbarHtml.includes('id="btnUxDevBarExcel" hidden') && adm.doc.getElementById('btnUxDevBarExcel').hidden === true,
    'btnUxDevBarExcel must be hidden');

  // Legacy 'batch' route redirects cleanly to single-box CONSOLE without bulk hint toast
  UX.navigate('batch');
  await settle();
  assert.strictEqual(UX.activePillar, 'devices');
  assert.strictEqual(UX.devicesSubView, 'CONSOLE', 'Legacy batch route must redirect to single-box CONSOLE');

  console.log('[PASS] 3/3 DOM runtime verified: + Setup 1 Box, zero Overview bulk buttons & batch -> CONSOLE redirect');
  console.log('\nALL 3/3 CMIS v6.0.6 SINGLE-BOX-ONLY UX CHECKS PASSED 100%!');
})().catch((err) => {
  console.error('[FAIL] e2e-v606 failed:', err && err.stack ? err.stack : err);
  process.exit(1);
});
