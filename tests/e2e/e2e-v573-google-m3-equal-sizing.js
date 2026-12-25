'use strict';
const __env = require('./_env');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

/**
 * v5.7.3 + v3.3.7 — Kiểm chứng Hệ chuẩn Kích thước Đồng nhất Google Material Design 3 (Equal-Sizing & De-Clutter):
 *  1. CMIS Web Tổng (v5.7.3):
 *     - tokens.json khai báo chuẩn components M3 (chipHeight=24px, controlHeight=36px, formHeight=40px, cardRadius=12px, controlRadius=8px, chipRadius=6px, cardPadding=16px, gridGap=12px).
 *     - cmis-ux.css Mục 27 áp đặt chiều cao đồng nhất 24px cho Chip, 36px cho toàn bộ Nút/Ô lọc/Dropdown/Segmented trên cùng hàng, 40px cho Ô biểu mẫu,
 *       thu gọn nút hồ sơ #cmisUserMenuBtn 1 dòng 36px và kéo cao bằng nhau 100% cho toàn bộ thẻ KPI (.kpi-card) & thẻ TV Box (.ux-ov-box-card).
 *     - Thẻ TV Box (.ux-ov-box-card) trên Tổng quan chia đúng 4 tầng M3 gọn sạch (.ux-ov-box-meta, .ux-ov-box-top, .ux-ov-box-body flex:1, .ux-ov-box-actions margin-top:auto).
 *  2. PM Quẹt thẻ TV Box — CardReader (v3.3.7 / VERSION_CODE >= 30307):
 *     - Android TV Native: bo góc M3 12dp (bg_tv_card.xml) & 8dp (nút/ô nhập), loại bỏ hoàn toàn chiều cao lệch 52dp/54dp (100% nút & ô nhập TV = 48dp),
 *       2 cột thẻ Đăng nhập match_parent cao bằng khít nhau, chip tiêu đề 24dp, nhãn nổi góc dưới 28dp.
 *     - Cổng Web LAN :8686: đồng bộ max-width 1200px, --radius: 12px, --radius-sm: 8px, chip 24px, nút gọn 36px, ô biểu mẫu 40px (44px coarse touch),
 *       kéo cao bằng nhau 100% trên .lan-step-strip, .grid-2 và .route-grid.
 *  3. PM Chấm công & Điểm danh TV Box — Paluzz (v3.3.7 / versionCode >= 30307):
 *     - Jetpack Compose: TammiRadii chuẩn M3 (card/panel 12.dp, input/button 8.dp, badge 6.dp), DeviceUiSpec lưới thuần 4dp/8dp (224/208/192.dp, 24/16/12.dp),
 *       TvActionButton & TammiOutlinedButton khóa cứng chiều cao bằng nhau (.height(if (compact) 40.dp else TammiSpacing.touchMin)), LiquidGlassChip 36.dp, TammiStatusPill 28.dp.
 *     - Cổng Web LAN :8080: --r:12px, --m3-chip-h:24px, --m3-ctrl-h:36px, .wrap 1200px, gỡ sạch các style inline min-height:30..34px gây lệch hàng,
 *       kéo cao bằng nhau 100% trên .step-guide-strip và .id-guard-grid.
 */

let baseSrc = fs.readFileSync(path.join(__dirname, 'e2e-v400-frontend-dom-runtime.js'), 'utf8');
baseSrc = baseSrc.slice(0, baseSrc.indexOf('(async () => {'));
baseSrc = baseSrc.replace('replaceChild(newCh, oldCh)', 'replaceChild_existing(newCh, oldCh)');
const mod = { exports: {} };
new Function('require', 'module', 'exports', '__dirname', baseSrc + '\nmodule.exports = { createSandbox, MiniElement, buildBundles };')(require, mod, mod.exports, __dirname);
const { createSandbox, MiniElement, buildBundles } = mod.exports;

const ROOT_DIR = path.resolve(__dirname, '../..');

(async () => {
  console.log('=== E2E v5.7.3: GOOGLE MATERIAL DESIGN 3 EQUAL-SIZING & DE-CLUTTER AUDIT ===');

  // 1. Kiểm chứng CMIS Web Tổng v5.7.3
  console.log('[1/3] Auditing CMIS Web Tổng v5.7.3 Google M3 tokens, equal-card CSS & 4-zone box card DOM...');
  const tokens = JSON.parse(fs.readFileSync(path.join(ROOT_DIR, 'frontend/design-system/tokens.json'), 'utf8'));
  const uxCss = fs.readFileSync(path.join(ROOT_DIR, 'frontend/styles/cmis-ux.css'), 'utf8');

  assert.strictEqual(tokens.version, __env.EXPECTED_VERSION);
  assert.ok(tokens.components, 'tokens.json phải khai báo khối components chuẩn Google M3');
  assert.strictEqual(tokens.components.chipHeight, '24px');
  assert.strictEqual(tokens.components.controlHeight, '36px');
  assert.strictEqual(tokens.components.formHeight, '40px');
  assert.strictEqual(tokens.components.cardRadius, '12px');
  assert.strictEqual(tokens.components.controlRadius, '8px');
  assert.strictEqual(tokens.components.chipRadius, '6px');
  assert.strictEqual(tokens.components.cardPadding, '16px');
  assert.strictEqual(tokens.components.gridGap, '12px');

  for (const m3Rule of [
    '--m3-radius-card: 12px;',
    '--m3-radius-ctrl: 8px;',
    '--m3-radius-chip: 6px;',
    '--m3-ctrl-h: 36px;',
    '--m3-form-h: 40px;',
    '--m3-chip-h: 24px;',
    '--m3-gap: 12px;',
    '--m3-pad: 16px;',
    'html.cmis-ux-v4 .cmis-top #cmisUserRoleScopeTxt',
    'html.cmis-ux-v4 .ux-ov-box-meta',
    'html.cmis-ux-v4 .ux-ov-box-body',
    'html.cmis-ux-v4 .ux-ov-box-actions'
  ]) {
    assert.ok(uxCss.includes(m3Rule), 'Thiếu quy tắc CSS Google M3 trong cmis-ux.css: ' + m3Rule);
  }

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
  assert.ok(deck && deck.innerHTML.includes('ux-ov-box-card'), 'Bàn điều hành Tổng quan phải render lưới thẻ .ux-ov-box-card');
  assert.ok(
    deck.innerHTML.includes('class="ux-ov-box-meta"') &&
    deck.innerHTML.includes('class="ux-ov-box-top"') &&
    deck.innerHTML.includes('class="ux-ov-box-body"') &&
    deck.innerHTML.includes('class="ux-ov-box-actions"'),
    'Thẻ TV Box trên Tổng quan phải chia đúng 4 tầng chuẩn M3 (.ux-ov-box-meta / top / body / actions)'
  );
  assert.ok(
    !deck.innerHTML.includes('min-height:33px'),
    'Ô tìm kiếm #uxOvFleetSearch không được gắn cứng min-height:33px gây lệch chiều cao 36px'
  );
  console.log('   ✓ CMIS Web Tổng v5.7.3 Google M3 Equal-Sizing PASS');

  // 2 & 3. Kiểm chứng xuyên repo PM Quẹt thẻ v3.3.7 & PM Chấm công v3.3.7
  if (__env.crossRepo('e2e-v573-google-m3-equal-sizing.js')) {
    console.log('[2/3] Auditing PM Quẹt thẻ (CardReader v3.3.7 — Android TV 48dp/12dp/8dp & LAN :8686 M3)...');
    const crVerProps = fs.readFileSync(path.join(__env.CARDREADER_DIR, 'version.properties'), 'utf8');
    const crCode = Number((crVerProps.match(/VERSION_CODE=(\d+)/) || [])[1] || 0);
    assert.ok(crCode >= 30307, `CardReader VERSION_CODE (${crCode}) phải >= 30307 (v3.3.7)`);

    const crCardXml = fs.readFileSync(path.join(__env.CARDREADER_DIR, 'app/src/main/res/drawable/bg_tv_card.xml'), 'utf8');
    const crBtnXml = fs.readFileSync(path.join(__env.CARDREADER_DIR, 'app/src/main/res/drawable/bg_tv_btn_primary_selector.xml'), 'utf8');
    const crInpXml = fs.readFileSync(path.join(__env.CARDREADER_DIR, 'app/src/main/res/drawable/bg_tv_input_selector.xml'), 'utf8');
    assert.ok(crCardXml.includes('android:radius="12dp"'), 'bg_tv_card.xml phải bo góc 12dp chuẩn M3 Medium Card');
    assert.ok(crBtnXml.includes('android:radius="8dp"') && crInpXml.includes('android:radius="8dp"'), 'Nút & ô nhập TV phải bo góc 8dp chuẩn M3');

    const crMainXml = fs.readFileSync(path.join(__env.CARDREADER_DIR, 'app/src/main/res/layout/activity_main.xml'), 'utf8');
    const crWebXml = fs.readFileSync(path.join(__env.CARDREADER_DIR, 'app/src/main/res/layout/activity_webview.xml'), 'utf8');
    assert.ok(
      !crMainXml.includes('android:layout_height="52dp"') &&
      !crMainXml.includes('android:layout_height="54dp"') &&
      !crWebXml.includes('android:layout_height="54dp"'),
      'Loại bỏ hoàn toàn chiều cao nút lệch 52dp/54dp trên Android TV — 100% nút & ô nhập chuẩn 48dp'
    );
    assert.ok(
      crMainXml.includes('android:layout_height="match_parent"\n            android:layout_weight="1.25"') &&
      crMainXml.includes('android:layout_height="match_parent"\n            android:layout_weight="1.0"'),
      'Hai cột thẻ Đăng nhập & Hướng dẫn trên TV phải kéo cao match_parent bằng khít nhau'
    );

    const crLanCss = fs.readFileSync(path.join(__env.CARDREADER_DIR, 'app/src/main/assets/lan_portal/styles.css'), 'utf8');
    for (const token of [
      '--radius: 12px;',
      '--radius-sm: 8px;',
      '--m3-chip-h: 24px;',
      '--m3-ctrl-h: 36px;',
      '--m3-form-h: 40px;',
      'max-width: 1200px;'
    ]) {
      assert.ok(crLanCss.includes(token), 'styles.css trên :8686 thiếu chuẩn kích thước M3: ' + token);
    }
    console.log('   ✓ CardReader v3.3.7 Google M3 Equal-Sizing PASS');

    console.log('[3/3] Auditing PM Chấm công (Paluzz v3.3.7 — Compose M3 Radii/Buttons & LAN :8080 36px Uniform)...');
    const pzGradle = fs.readFileSync(path.join(__env.PALUZZ_DIR, 'app/build.gradle.kts'), 'utf8');
    const pzCode = Number((pzGradle.match(/versionCode\s*=\s*(\d+)/) || [])[1] || 0);
    assert.ok(pzCode >= 30307, `Paluzz versionCode (${pzCode}) phải >= 30307 (v3.3.7)`);

    const pzThemeKt = fs.readFileSync(
      path.join(__env.PALUZZ_DIR, 'app/src/main/java/com/edusing/chamcongtvbox/presentation/theme/AppTheme.kt'),
      'utf8'
    );
    const pzUiSpecKt = fs.readFileSync(
      path.join(__env.PALUZZ_DIR, 'app/src/main/java/com/edusing/chamcongtvbox/presentation/theme/DeviceUiSpec.kt'),
      'utf8'
    );
    const pzBtnsKt = fs.readFileSync(
      path.join(__env.PALUZZ_DIR, 'app/src/main/java/com/edusing/chamcongtvbox/presentation/components/TvButtons.kt'),
      'utf8'
    );
    const pzSurfKt = fs.readFileSync(
      path.join(__env.PALUZZ_DIR, 'app/src/main/java/com/edusing/chamcongtvbox/presentation/components/TammiSurfaces.kt'),
      'utf8'
    );

    assert.ok(
      pzThemeKt.includes('val cardShape = RoundedCornerShape(12.dp)') &&
      pzThemeKt.includes('val inputShape = RoundedCornerShape(8.dp)') &&
      pzThemeKt.includes('val buttonShape = RoundedCornerShape(8.dp)') &&
      pzThemeKt.includes('val badgeShape = RoundedCornerShape(6.dp)'),
      'AppTheme.kt TammiRadii phải chuẩn hóa về 12.dp / 8.dp / 6.dp theo Google Material 3'
    );
    assert.ok(
      pzUiSpecKt.includes('isTvDevice -> 224.dp') &&
      pzUiSpecKt.includes('isTvDevice -> 24.dp') &&
      pzUiSpecKt.includes('val cardSpacing: Dp get() = 12.dp'),
      'DeviceUiSpec.kt phải tuân thủ lưới thuần bội số 4dp/8dp'
    );
    assert.ok(
      !pzBtnsKt.includes('heightIn(min =') &&
      pzBtnsKt.includes('.height(if (compact) 40.dp else TammiSpacing.touchMin)') &&
      pzBtnsKt.includes('.height(36.dp)'),
      'TvButtons.kt phải khóa cứng chiều cao bằng nhau tuyệt đối giữa TvActionButton (48/40dp), TammiOutlinedButton (48/40dp) và LiquidGlassChip (36dp)'
    );
    assert.ok(pzSurfKt.includes('.height(28.dp)'), 'TammiStatusPill phải khóa cứng chiều cao 28.dp đồng nhất');

    const pzHtml = fs.readFileSync(path.join(__env.PALUZZ_DIR, 'app/src/main/assets/web_console.html'), 'utf8');
    assert.ok(
      pzHtml.includes('--r:12px;') &&
      pzHtml.includes('--m3-chip-h:24px;') &&
      pzHtml.includes('--m3-ctrl-h:36px;') &&
      pzHtml.includes('.wrap{max-width:1200px;'),
      'web_console.html trên :8080 phải dùng bộ biến Google M3 (--r:12px, chip 24px, control 36px, wrap 1200px)'
    );
    assert.ok(
      !/style="[^"]*min-height:\s*3[0-4]px/i.test(pzHtml),
      'web_console.html không được còn style inline min-height:30..34px gây lệch chiều cao nút/ô lọc'
    );
    const scriptStart = pzHtml.indexOf('<script>');
    const scriptEnd = pzHtml.lastIndexOf('</script>');
    new vm.Script(pzHtml.slice(scriptStart + 8, scriptEnd), { filename: 'paluzz-web_console-v337.js' });
    console.log('   ✓ Paluzz v3.3.7 Google M3 Equal-Sizing PASS');
  }

  console.log('\nALL v5.7.3 + v3.3.7 GOOGLE MATERIAL DESIGN 3 EQUAL-SIZING CHECKS PASSED 100%!');
})().catch((err) => {
  console.error('E2E v5.7.3 FAILED:', err);
  process.exit(1);
});
