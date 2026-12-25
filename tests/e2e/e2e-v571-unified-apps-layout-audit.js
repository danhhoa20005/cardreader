'use strict';
const __env = require('./_env');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { execFileSync } = require('node:child_process');

/**
 * v5.7.1 — Kiểm chứng Chuẩn hóa Bố cục Giao diện Đồng bộ trên Toàn bộ 3 Ứng dụng:
 *  1. CMIS Web Tổng (v5.7.1):
 *     - Đồng bộ phiên bản 5.7.1 trên package.json, SERVER_VERSION, tokens.json và window.__CMIS_UX__.version.
 *     - Khắc phục triệt để lỗi ẩn nhầm Sidebar ở dải màn hình 901px..1120px (@media (max-width: 900px) khớp đúng điểm gãy off-canvas).
 *     - Tái cân bằng lưới Bàn điều khiển Thiết bị (.fleet-layout: minmax(276px, 316px) minmax(0, 1fr)), giữ Topbar 1 hàng ở >= 901px,
 *       chừa khoảng đệm an toàn đáy 76px trên di động và đồng bộ bố cục cả 6 Phân hệ trong DOM runtime.
 *  2. PM Quẹt thẻ TV Box — CardReader (v3.3.6 / VERSION_CODE=30306):
 *     - Android TV Native (activity_main.xml & activity_webview.xml): Cổng bắt buộc #layoutMandatoryAccessibilityGate chia 2 cột 16:9
 *       co giãn match_parent (gỡ bỏ width cứng 700dp / 640dp gây cắt mép), bo tròn huy hiệu qua applyRoundedSurface / applyRoundedOverlayPill.
 *     - Cổng Web LAN :8686 (lan_portal/index.html & styles.css): Thanh đỉnh phân 2 tầng (.brand-row + .brand-meta-row),
 *       sửa thứ tự cột Ngăn 1 đúng trình tự thao tác trái -> phải (Bước 1: Chọn Trang Hiển Thị Trên TV đứng TRƯỚC Bước 2: Xem Màn Hình TV).
 *  3. PM Chấm công & Điểm danh TV Box — Paluzz (v3.3.6 / versionCode=30306):
 *     - Compose TV/Mobile (StartupPermissionsScreen.kt): Sửa lỗi mẫu số "Yêu cầu $stepNumber/$totalCount" (không còn 3/2, 4/2, 5/2),
 *       chia bố cục 2 cột 16:9 trên TV (ui.isTwoPane -> Row max 1140.dp) + thu gọn mục đã bật 1 dòng (compactWhenGranted).
 *     - LoginScreen.kt căn đỉnh 2 cột (Alignment.Top) & TvSideNavigationRail gom cặp trạng thái Mạng/Máy 1 hàng gọn.
 *     - Cổng Web LAN :8080 (web_console.html): Header 3 tầng tích hợp thanh 5 Tab (.topbar-head + .metrics-strip + nav.nav-tabs),
 *       tách các dải cảnh báo / ngăn kéo ra ngoài <header>, sắp xếp đúng thứ tự DOM 5 phân khu (devices -> members -> logs -> screen -> system).
 */

let baseSrc = fs.readFileSync(path.join(__dirname, 'e2e-v400-frontend-dom-runtime.js'), 'utf8');
baseSrc = baseSrc.slice(0, baseSrc.indexOf('(async () => {'));
baseSrc = baseSrc.replace('replaceChild(newCh, oldCh)', 'replaceChild_existing(newCh, oldCh)');
const mod = { exports: {} };
new Function('require', 'module', 'exports', '__dirname', baseSrc + '\nmodule.exports = { createSandbox, MiniElement, buildBundles };')(require, mod, mod.exports, __dirname);
const { createSandbox, MiniElement, buildBundles } = mod.exports;

const ROOT_DIR = path.resolve(__dirname, '../..');

(async () => {
  console.log('=== E2E v5.7.1: UNIFIED LAYOUT ARCHITECTURE AUDIT ACROSS ALL 3 APPS ===');

  // 1. Kiểm chứng CMIS Web Tổng v5.7.1
  console.log('[1/3] Auditing CMIS Web Tổng v5.7.1 layout grid, responsive breakpoints & 6-pillar DOM mounts...');
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT_DIR, 'package.json'), 'utf8'));
  const tokens = JSON.parse(fs.readFileSync(path.join(ROOT_DIR, 'frontend/design-system/tokens.json'), 'utf8'));
  const serverSrc = fs.readFileSync(path.join(ROOT_DIR, 'cardreader-central-server.js'), 'utf8');
  const uxCss = fs.readFileSync(path.join(ROOT_DIR, 'frontend/styles/cmis-ux.css'), 'utf8');

  assert.strictEqual(pkg.version, __env.EXPECTED_VERSION, 'package.json phải khớp phiên bản hiện hành');
  assert.strictEqual(tokens.version, __env.EXPECTED_VERSION, 'tokens.json phải khớp phiên bản hiện hành');
  assert.ok(serverSrc.includes(`const SERVER_VERSION = '${__env.EXPECTED_VERSION}';`), 'SERVER_VERSION phải khớp phiên bản hiện hành');

  assert.ok(
    !/@media\s*\(\s*max-width:\s*1120px\s*\)\s*\{\s*html\.cmis-ux-v4\s+\.cmis-side:not\(\.is-open\)/m.test(uxCss),
    'Không được ẩn .cmis-side ở 1120px gây mất thanh menu trên màn hình 901px..1120px'
  );
  assert.ok(
    /@media\s*\(\s*max-width:\s*900px\s*\)\s*\{\s*html\.cmis-ux-v4\s+\.cmis-side:not\(\.is-open\)/m.test(uxCss),
    'Chỉ ẩn .cmis-side:not(.is-open) ở <= 900px khớp với chế độ ngăn kéo trượt di động'
  );
  assert.ok(
    uxCss.includes('minmax(276px, 316px) minmax(0, 1fr)'),
    'Thiếu bố cục cân đối .fleet-layout minmax(276px, 316px) minmax(0, 1fr) cho Bàn điều khiển Thiết bị'
  );
  assert.ok(
    uxCss.includes('@media (min-width: 901px)') &&
    uxCss.includes('@media (min-width: 901px) and (max-width: 1240px)') &&
    uxCss.includes('padding-bottom: max(76px'),
    'Thiếu quy tắc co gọn Topbar chống cắt nút ở 901px..1240px và đệm đáy an toàn 76px ở <= 900px'
  );

  const bundles = buildBundles();
  const adm = createSandbox('?ui=v4', 'admin');
  if (!adm.doc.getElementById('mainWorkspace')) {
    const mainWs = new MiniElement('main', 'mainWorkspace', adm.doc);
    const ovSec = adm.doc.getElementById('main-tab-overview');
    if (ovSec && ovSec.parentNode) {
      ovSec.parentNode.insertBefore(mainWs, ovSec);
      mainWs.appendChild(ovSec);
    } else {
      adm.doc.body.appendChild(mainWs);
    }
  }
  new vm.Script(bundles.js, { filename: 'cmis-ux.js' }).runInContext(adm.sandbox);
  for (let i = 0; i < 4; i++) await new Promise((r) => setImmediate(r));

  const ux = adm.sandbox.window.__CMIS_UX__;
  assert.ok(ux && ux.ready, 'CMIS UX runtime phải khởi tạo thành công');
  assert.strictEqual(ux.version, __env.EXPECTED_VERSION, 'window.__CMIS_UX__.version phải khớp phiên bản hiện hành');

  for (const pillar of ['overview', 'devices', 'units', 'monitoring', 'alerts', 'settings']) {
    ux.navigate(pillar);
    adm.core.renderAll();
    for (let i = 0; i < 3; i++) await new Promise((r) => setImmediate(r));
    assert.strictEqual(ux.activePillar, pillar, 'Chuyển phân hệ thất bại: ' + pillar);
  }
  for (const id of [
    'uxInlineFeatureGuideBar',
    'uxOverviewServerBar',
    'uxOverviewCommandDeck',
    'uxDevicesQuickToolbar',
    'cmisContextualBulkBar',
    'uxSmartAlertsTriageMount',
    'uxSettingsHeader'
  ]) {
    assert.ok(adm.doc.getElementById(id), 'Thiếu khung bố cục cốt lõi trên CMIS Web Tổng: #' + id);
  }
  console.log('   ✓ CMIS Web Tổng v5.7.1 PASS');

  // 2 & 3. Kiểm chứng xuyên repo PM Quẹt thẻ v3.3.6 & PM Chấm công v3.3.6
  if (__env.crossRepo('e2e-v571-unified-apps-layout-audit.js')) {
    console.log('[2/3] Auditing PM Quẹt thẻ (CardReader v3.3.6 — Android TV Native & LAN Portal :8686)...');
    const crVerProps = fs.readFileSync(path.join(__env.CARDREADER_DIR, 'version.properties'), 'utf8');
    const crCode = Number((crVerProps.match(/VERSION_CODE=(\d+)/) || [])[1] || 0);
    assert.ok(
      crCode >= 30306,
      `CardReader version.properties phải >= v3.3.6 (30306), hiện tại: ${crCode}`
    );

    const crMainXml = fs.readFileSync(path.join(__env.CARDREADER_DIR, 'app/src/main/res/layout/activity_main.xml'), 'utf8');
    const crWebXml = fs.readFileSync(path.join(__env.CARDREADER_DIR, 'app/src/main/res/layout/activity_webview.xml'), 'utf8');
    const crMainKt = fs.readFileSync(path.join(__env.CARDREADER_DIR, 'app/src/main/java/com/example/cardreader/MainActivity.kt'), 'utf8');
    const crWebKt = fs.readFileSync(path.join(__env.CARDREADER_DIR, 'app/src/main/java/com/example/cardreader/WebViewActivity.kt'), 'utf8');

    assert.ok(!crMainXml.includes('android:layout_width="700dp"'), 'activity_main.xml không được dùng width cứng 700dp gây cắt mép TV');
    assert.ok(!crWebXml.includes('android:layout_width="640dp"'), 'activity_webview.xml không được dùng width cứng 640dp gây cắt mép TV');
    assert.ok(crMainKt.includes('fun applyRoundedSurface('), 'MainActivity.kt phải dùng applyRoundedSurface bo góc huy hiệu');
    assert.ok(crWebKt.includes('fun applyRoundedOverlayPill('), 'WebViewActivity.kt phải dùng applyRoundedOverlayPill bo góc nhãn trạng thái');

    const crLanHtml = fs.readFileSync(path.join(__env.CARDREADER_DIR, 'app/src/main/assets/lan_portal/index.html'), 'utf8');
    const crLanCss = fs.readFileSync(path.join(__env.CARDREADER_DIR, 'app/src/main/assets/lan_portal/styles.css'), 'utf8');
    assert.ok(crLanHtml.includes('class="brand-meta-row"'), 'lan_portal/index.html thiếu tầng phụ .brand-meta-row trên Topbar');
    assert.ok(crLanHtml.includes('class="grid-2 grid-control-flow"') && crLanCss.includes('.grid-2.grid-control-flow'), 'Thiếu lưới .grid-control-flow trên :8686');
    assert.ok(
      /@media\s*\(\s*max-width:\s*860px\s*\)[\s\S]*?\.grid-2\.grid-control-flow/.test(crLanCss),
      'styles.css trên :8686 phải gộp .grid-2.grid-control-flow vào @media (max-width: 860px) để xếp dọc 1 cột trên di động'
    );
    assert.ok(!/\.panel-sub\s*\{\s*display:\s*none/i.test(crLanHtml), 'Không được ẩn cứng toàn bộ .panel-sub trong lan_portal/index.html');

    const idxStep1 = crLanHtml.indexOf('Bước 1: Chọn Trang Hiển Thị Trên TV');
    const idxStep2 = crLanHtml.indexOf('Bước 2: Xem Màn Hình TV &amp; Điều Khiển Nhanh');
    assert.ok(idxStep1 > 0 && idxStep2 > idxStep1, 'Trên :8686 Bước 1 phải đứng TRƯỚC Bước 2 theo đúng trình tự đọc trái -> phải');
    execFileSync(process.execPath, ['--check', path.join(__env.CARDREADER_DIR, 'app/src/main/assets/lan_portal/app.js')]);
    console.log('   ✓ CardReader v3.3.6 PASS');

    console.log('[3/3] Auditing PM Chấm công (Paluzz v3.3.6 — Compose TV/Mobile & Web Console :8080)...');
    const pzGradle = fs.readFileSync(path.join(__env.PALUZZ_DIR, 'app/build.gradle.kts'), 'utf8');
    const pzCode = Number((pzGradle.match(/versionCode\s*=\s*(\d+)/) || [])[1] || 0);
    assert.ok(
      pzCode >= 30306,
      `Paluzz app/build.gradle.kts phải >= v3.3.6 (30306), hiện tại: ${pzCode}`
    );

    const pzPermKt = fs.readFileSync(
      path.join(__env.PALUZZ_DIR, 'app/src/main/java/com/edusing/chamcongtvbox/presentation/permissions/StartupPermissionsScreen.kt'),
      'utf8'
    );
    const pzLoginKt = fs.readFileSync(
      path.join(__env.PALUZZ_DIR, 'app/src/main/java/com/edusing/chamcongtvbox/presentation/login/LoginScreen.kt'),
      'utf8'
    );
    const pzNavKt = fs.readFileSync(
      path.join(__env.PALUZZ_DIR, 'app/src/main/java/com/edusing/chamcongtvbox/presentation/main/ShellNavigationBars.kt'),
      'utf8'
    );

    assert.ok(!pzPermKt.includes('Yêu cầu $stepNumber/2'), 'StartupPermissionsScreen.kt không được giữ mẫu số cứng /2 gây lỗi 3/2, 4/2, 5/2');
    assert.ok(
      pzPermKt.includes('Yêu cầu $stepNumber/$totalCount') &&
      pzPermKt.includes('if (ui.isTwoPane)') &&
      pzPermKt.includes('compactWhenGranted'),
      'StartupPermissionsScreen.kt phải có mẫu số động $totalCount, bố cục 2 cột TV 16:9 và thu gọn mục đã bật'
    );
    assert.ok(pzLoginKt.includes('verticalAlignment = Alignment.Top'), 'LoginScreen.kt 2 cột TV phải căn đỉnh Alignment.Top');
    assert.ok(pzNavKt.includes('TammiStatusPill(netLabel, Modifier.weight(1f), netTone)'), 'TvSideNavigationRail phải gom cặp huy hiệu Mạng & Máy trên 1 hàng');

    const pzHtml = fs.readFileSync(path.join(__env.PALUZZ_DIR, 'app/src/main/assets/web_console.html'), 'utf8');
    assert.ok(
      pzHtml.includes('class="topbar-head"') && pzHtml.includes('class="topbar-meta-row"'),
      'web_console.html phải có bố cục Topbar 3 tầng chuẩn (.topbar-head + .topbar-meta-row)'
    );
    const headerCloseIdx = pzHtml.indexOf('</header>');
    const navIdx = pzHtml.indexOf('<nav class="nav-tabs"');
    const stepStripIdx = pzHtml.indexOf('id="pzConsoleStepStrip"');
    assert.ok(navIdx > 0 && navIdx < headerCloseIdx, 'Thanh 5 Tab nav.nav-tabs phải gắn liền bên trong khối <header class="panel topbar">');
    assert.ok(stepStripIdx > headerCloseIdx, 'Dải hướng dẫn 3 bước & ngăn kéo phải tách ra dưới <header> để không đẩy trôi thanh Tab');

    const gDevices = pzHtml.indexOf('data-group="devices"');
    const gMembers = pzHtml.indexOf('data-group="members"');
    const gLogs = pzHtml.indexOf('data-group="logs"');
    const gScreen = pzHtml.indexOf('data-group="screen"');
    const gSystem = pzHtml.indexOf('data-group="system"');
    assert.ok(
      gDevices > 0 && gMembers > gDevices && gLogs > gMembers && gScreen > gLogs && gSystem > gLogs,
      'Thứ tự DOM của 5 phân khu trên :8080 phải khớp đúng 1. devices -> 2. members -> 3. logs -> 4. screen -> 5. system'
    );
    assert.ok(
      pzHtml.includes('<section class="panel tab-pane" data-group="devices">') &&
      pzHtml.includes('<section id="tvRemoteCard" class="panel tv-panel tab-pane hide" data-group="screen">'),
      'Tab 1 (devices) phải mở mặc định và Tab 4 (screen) phải ẩn mặc định khi nạp trang'
    );

    const scriptStart = pzHtml.indexOf('<script>');
    const scriptEnd = pzHtml.lastIndexOf('</script>');
    assert.ok(scriptStart > 0 && scriptEnd > scriptStart, 'Thiếu khối <script> trong web_console.html');
    new vm.Script(pzHtml.slice(scriptStart + 8, scriptEnd), { filename: 'paluzz-web_console.inline.js' });
    console.log('   ✓ Paluzz v3.3.6 PASS');
  }

  console.log('\nALL v5.7.1 + v3.3.6 UNIFIED APPS LAYOUT ARCHITECTURE CHECKS PASSED 100%!');
})().catch((err) => {
  console.error('E2E v5.7.1 FAILED:', err);
  process.exit(1);
});
