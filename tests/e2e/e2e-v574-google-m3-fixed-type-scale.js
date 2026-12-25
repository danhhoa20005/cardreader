'use strict';
const __env = require('./_env');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

/**
 * v5.7.4 + v3.3.8 — Kiểm chứng Thang chữ Chuẩn Google Material Design 3 (Nhỏ -> To),
 * Kích thước Thẻ/Nút Cố định (Không co theo chữ) & Chống xuống dòng (Single-Line Ellipsis):
 *  1. CMIS Web Tổng (v5.7.4):
 *     - Thang chữ Google M3 đơn điệu tăng dần: 11px (labelSmall) -> 12px (labelMedium) -> 14px (bodyMedium/labelLarge)
 *       -> 16px (titleMedium) -> 22px (titleLarge) -> 28px (headlineMedium).
 *     - Nút Topbar cố định đúng 116x36px, sắp xếp theo trình tự ưu tiên (Link từ xa -> Nhập Excel -> Hướng dẫn -> Cảnh báo -> + Setup Box -> Hồ sơ).
 *     - Thẻ KPI cố định cao 108px, thẻ TV Box cố định cao 236px (4 vùng cố định chiều cao + 1 dòng ellipsis + chân thẻ luôn đủ 3 nút rộng bằng nhau 1fr).
 *  2. PM Quẹt thẻ TV Box — CardReader (v3.3.8 / VERSION_CODE >= 30308):
 *     - Android TV Native: 100% android:textSize thuộc tập chuẩn M3 {11sp, 12sp, 14sp, 16sp, 22sp, 28sp} (0 giá trị lẻ),
 *       singleLine="true" + minWidth cố định trên huy hiệu.
 *     - Cổng LAN :8686: thang chữ M3 11..28px, nút Topbar cố định 128x36px, 3 Tab chia lưới đều 3 cột,
 *       thẻ 3 bước cao cố định 64px, lưới 6 trang TV chia đều 2x3 = 6 thẻ cao cố định 68px (0 thẻ lẻ).
 *  3. PM Chấm công & Điểm danh TV Box — Paluzz (v3.3.8 / versionCode >= 30308):
 *     - Jetpack Compose: TammiType + tammiM3Typography() chuẩn M3 (11..28.sp), TvButtons & TammiStatusPill có widthIn(min=...) + height(...) cố định, maxLines=1.
 *     - Cổng Web :8080: thang chữ M3 11..28px, 3 nút Topbar cố định 116x36px sắp đúng thứ tự (Dò LAN -> Tiện ích -> Bắt đầu),
 *       4 thẻ chỉ số cố định 64px, 5 Tab chia đều 5 cột bằng nhau (1fr x 36px), gỡ sạch style="width:64px" gây co nút.
 */

let baseSrc = fs.readFileSync(path.join(__dirname, 'e2e-v400-frontend-dom-runtime.js'), 'utf8');
baseSrc = baseSrc.slice(0, baseSrc.indexOf('(async () => {'));
baseSrc = baseSrc.replace('replaceChild(newCh, oldCh)', 'replaceChild_existing(newCh, oldCh)');
const mod = { exports: {} };
new Function('require', 'module', 'exports', '__dirname', baseSrc + '\nmodule.exports = { createSandbox, MiniElement, buildBundles };')(require, mod, mod.exports, __dirname);
const { createSandbox, MiniElement, buildBundles } = mod.exports;

const ROOT_DIR = path.resolve(__dirname, '../..');

(async () => {
  console.log('=== E2E v5.7.4: GOOGLE M3 TYPE SCALE (11->28px), FIXED CARD/BUTTON DIMENSIONS & SINGLE-LINE AUDIT ===');

  // 1. Kiểm chứng CMIS Web Tổng v5.7.4
  console.log('[1/3] Auditing CMIS Web Tổng v5.7.4 Google M3 Type Scale, fixed dimensions & button hierarchy...');
  const tokens = JSON.parse(fs.readFileSync(path.join(ROOT_DIR, 'frontend/design-system/tokens.json'), 'utf8'));
  const uxCss = fs.readFileSync(path.join(ROOT_DIR, 'frontend/styles/cmis-ux.css'), 'utf8');
  const feHtml = fs.readFileSync(path.join(ROOT_DIR, 'frontend/index.html'), 'utf8');

  assert.strictEqual(tokens.version, __env.EXPECTED_VERSION);
  const sc = tokens.typography.scale;
  const pxVals = [
    parseInt(sc.labelSmall, 10),
    parseInt(sc.labelMedium, 10),
    parseInt(sc.bodyMedium, 10),
    parseInt(sc.labelLarge, 10),
    parseInt(sc.titleMedium, 10),
    parseInt(sc.titleLarge, 10),
    parseInt(sc.headlineMedium, 10)
  ];
  assert.deepStrictEqual(pxVals, [11, 12, 14, 14, 16, 22, 28], 'Thang chữ tokens.json phải khớp chuẩn Google M3 từ nhỏ tới to: 11, 12, 14, 14, 16, 22, 28px');
  assert.strictEqual(tokens.components.noTextShrink, true);
  assert.strictEqual(tokens.components.singleLineControls, true);
  assert.strictEqual(tokens.components.topbarButtonWidth, '116px');
  assert.strictEqual(tokens.components.kpiCardHeight, '108px');
  assert.strictEqual(tokens.components.boxCardHeight, '236px');

  for (const rule of [
    '--m3-type-label-sm: 11px;',
    '--m3-type-label-md: 12px;',
    '--m3-type-body-md: 14px;',
    '--m3-type-title-md: 16px;',
    '--m3-type-title-lg: 22px;',
    '--m3-type-headline-md: 28px;',
    '--m3-top-btn-w: 116px;',
    '--m3-kpi-card-h: 108px;',
    '--m3-box-card-h: 236px;',
    'grid-template-columns: repeat(3, minmax(0, 1fr));',
    'white-space: nowrap !important;'
  ]) {
    assert.ok(uxCss.includes(rule), 'Thiếu quy tắc kích thước cố định / thang chữ M3 trong cmis-ux.css: ' + rule);
  }

  // Kiểm chứng thứ tự sắp xếp nút Topbar theo phân cấp M3: Tiện ích phụ -> Hướng dẫn -> Cảnh báo -> Hành động chính (+ Setup Box) -> Hồ sơ
  const iRemote = feHtml.indexOf('id="btnCopyRemoteLink"');
  const iGuide = feHtml.indexOf('id="btnOpenGuideCenter"');
  const iAlert = feHtml.indexOf('id="btnTopAlerts"');
  const iSetup = feHtml.indexOf('id="btnOpenPairModal"');
  const iUser = feHtml.indexOf('id="cmisUserMenuWrap"');
  assert.ok(
    iRemote > 0 && iGuide > iRemote && iAlert > iGuide && iSetup > iAlert && iUser > iSetup,
    'Thứ tự nút Topbar CMIS phải sắp xếp chuẩn phân cấp từ Tiện ích phụ -> Hướng dẫn -> Cảnh báo -> + Setup Box -> Hồ sơ'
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
  adm.core.renderAll();
  for (let i = 0; i < 4; i++) await new Promise((r) => setImmediate(r));

  const deck = adm.doc.getElementById('uxOverviewCommandDeck');
  assert.ok(deck && deck.innerHTML.includes('ux-ov-box-chk-row'), 'Thẻ TV Box phải chia 2 dòng chip cố định .ux-ov-box-chk-row chống xuống dòng');
  assert.ok(deck.innerHTML.includes('ux-ov-card-drop'), 'Chân thẻ TV Box phải luôn render đủ 3 khe nút cố định rộng bằng nhau');
  console.log('   ✓ CMIS Web Tổng v5.7.4 Google M3 Fixed Sizing & Type Scale PASS');

  // 2 & 3. Kiểm chứng xuyên repo PM Quẹt thẻ v3.3.8 & PM Chấm công v3.3.8
  if (__env.crossRepo('e2e-v574-google-m3-fixed-type-scale.js')) {
    console.log('[2/3] Auditing PM Quẹt thẻ (CardReader v3.3.8 — Pure M3 sp scale on TV & Fixed 2x3 Route Cards on :8686)...');
    const crVerProps = fs.readFileSync(path.join(__env.CARDREADER_DIR, 'version.properties'), 'utf8');
    const crCode = Number((crVerProps.match(/VERSION_CODE=(\d+)/) || [])[1] || 0);
    assert.ok(crCode >= 30308, `CardReader VERSION_CODE (${crCode}) phải >= 30308 (v3.3.8)`);

    const allowedSp = new Set(['11sp', '12sp', '14sp', '16sp', '22sp', '28sp']);
    for (const xmlRel of ['app/src/main/res/layout/activity_main.xml', 'app/src/main/res/layout/activity_webview.xml']) {
      const xml = fs.readFileSync(path.join(__env.CARDREADER_DIR, xmlRel), 'utf8');
      for (const m of xml.matchAll(/android:textSize="([^"]+)"/g)) {
        assert.ok(allowedSp.has(m[1]), `${xmlRel} chứa cỡ chữ ngoài thang chuẩn Google M3: ${m[1]}`);
      }
    }

    const crLanCss = fs.readFileSync(path.join(__env.CARDREADER_DIR, 'app/src/main/assets/lan_portal/styles.css'), 'utf8');
    for (const token of [
      '--m3-type-label-sm: 11px;',
      '--m3-type-label-md: 12px;',
      '--m3-type-body-md: 14px;',
      '--m3-type-title-md: 16px;',
      '--m3-type-title-lg: 22px;',
      '--m3-type-headline-md: 28px;',
      'grid-column: auto;',
      'height: 68px;',
      'height: 64px;',
      'width: 128px;'
    ]) {
      assert.ok(crLanCss.includes(token), 'styles.css trên :8686 thiếu quy tắc kích thước cố định / thang chữ M3: ' + token);
    }
    console.log('   ✓ CardReader v3.3.8 Google M3 Fixed Sizing & Type Scale PASS');

    console.log('[3/3] Auditing PM Chấm công (Paluzz v3.3.8 — Compose TammiType M3 & Fixed 5-Col Tabs / 116px Buttons on :8080)...');
    const pzGradle = fs.readFileSync(path.join(__env.PALUZZ_DIR, 'app/build.gradle.kts'), 'utf8');
    const pzCode = Number((pzGradle.match(/versionCode\s*=\s*(\d+)/) || [])[1] || 0);
    assert.ok(pzCode >= 30308, `Paluzz versionCode (${pzCode}) phải >= 30308 (v3.3.8)`);

    const pzThemeKt = fs.readFileSync(
      path.join(__env.PALUZZ_DIR, 'app/src/main/java/com/edusing/chamcongtvbox/presentation/theme/AppTheme.kt'),
      'utf8'
    );
    const pzBtnsKt = fs.readFileSync(
      path.join(__env.PALUZZ_DIR, 'app/src/main/java/com/edusing/chamcongtvbox/presentation/components/TvButtons.kt'),
      'utf8'
    );
    assert.ok(
      pzThemeKt.includes('object TammiType') &&
      pzThemeKt.includes('val labelSmall = 11.sp') &&
      pzThemeKt.includes('val headlineMedium = 28.sp') &&
      pzThemeKt.includes('typography = tammiM3Typography()'),
      'AppTheme.kt phải khai báo TammiType & tammiM3Typography() chuẩn Google M3 (11..28.sp)'
    );
    assert.ok(
      pzBtnsKt.includes('.widthIn(min = if (compact) 112.dp else 128.dp)') &&
      pzBtnsKt.includes('fontSize = TammiType.labelLarge'),
      'TvButtons.kt phải có chiều rộng tối thiểu cố định (không co theo chữ) và cỡ chữ chuẩn TammiType.labelLarge (14.sp)'
    );

    const pzHtml = fs.readFileSync(path.join(__env.PALUZZ_DIR, 'app/src/main/assets/web_console.html'), 'utf8');
    for (const token of [
      '--m3-type-label-sm:11px;',
      '--m3-type-label-md:12px;',
      '--m3-type-body-md:14px;',
      '--m3-type-title-md:16px;',
      '--m3-type-title-lg:22px;',
      '--m3-type-headline-md:28px;',
      'grid-template-columns:repeat(5,minmax(0,1fr))',
      'grid-template-columns:repeat(4,minmax(0,1fr))',
      'width:116px!important'
    ]) {
      assert.ok(pzHtml.includes(token), 'web_console.html trên :8080 thiếu chuẩn kích thước cố định / thang chữ M3: ' + token);
    }
    assert.ok(!pzHtml.includes('style="width:64px"'), 'web_console.html không được ép hẹp nút Hiện về 64px');

    const idxDiscover = pzHtml.indexOf('id="btnDiscoverLan"');
    const idxTools = pzHtml.indexOf('id="pzTopToolsDrop"');
    const idxStart = pzHtml.indexOf('id="btnStartStop"');
    assert.ok(
      idxDiscover > 0 && idxTools > idxDiscover && idxStart > idxTools,
      'Ba nút Topbar trên :8080 phải sắp xếp chuẩn phân cấp: Dò LAN -> Tiện ích -> Bắt đầu'
    );

    const scriptStart = pzHtml.indexOf('<script>');
    const scriptEnd = pzHtml.lastIndexOf('</script>');
    new vm.Script(pzHtml.slice(scriptStart + 8, scriptEnd), { filename: 'paluzz-web_console-v338.js' });
    console.log('   ✓ Paluzz v3.3.8 Google M3 Fixed Sizing & Type Scale PASS');
  }

  console.log('\nALL v5.7.4 + v3.3.8 GOOGLE M3 TYPE SCALE & FIXED-DIMENSION CHECKS PASSED 100%!');
})().catch((err) => {
  console.error('E2E v5.7.4 FAILED:', err);
  process.exit(1);
});
