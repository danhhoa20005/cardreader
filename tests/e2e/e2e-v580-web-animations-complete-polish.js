'use strict';
const __env = require('./_env');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { execFileSync } = require('node:child_process');

/**
 * v5.8.0 + v3.3.9 — Kiểm chứng Hệ thống Google Material Design 3 Expressive Motion & Hoàn thiện Tương tác 3 Web UI:
 *  1. CMIS Web Tổng (v5.8.0):
 *     - Gỡ bỏ hoàn toàn khóa cứng `animation: none !important` trên `*` trong `portal-core.css`, khôi phục `.tab-animated`.
 *     - `tokens.json` khai báo `supportedMotionModes: ["full", "reduced"]` và đặc tả `motion` chuẩn M3 (60fps GPU-composited, 0 CLS).
 *     - `cmis-ux.css` có đầy đủ M3 motion tokens, 14+ `@keyframes` (`cmisPaneReveal`, `cmisCardCascade`, `cmisDropdownPop`,
 *       `cmisModalZoomIn`, `cmisToastSlideIn`, `cmisLivePulse`, `cmisRippleExpand`, `cmisTvTapRadar`, `cmisRouteSweep`, `cmisShimmer`,
 *       `cmisHeroAurora`, `cmisKpiFlash`, `cmisWireSignal`, `cmisSpotlightPulse`), `.m3-ripple-wave`, `.ux-tv-tap-ripple`, `#uxTopRouteProgress`.
 *     - Runtime `UX.motion` & Studio Giao diện hỗ trợ chuyển đổi `full` / `reduced` (`data-motion="full" | "reduced"`) và tôn trọng `@media (prefers-reduced-motion: reduce)`.
 *     - Bảo toàn 100% kích thước cố định Thẻ/Nút & thang chữ M3 từ `v5.7.4`.
 *  2. PM Quẹt thẻ TV Box — CardReader (v3.3.9 / VERSION_CODE >= 30309):
 *     - Gỡ bỏ `animation: none !important; transition: none !important;` trên `*` trong `lan_portal/styles.css`.
 *     - Khôi phục vòng sóng chạm màn hình TV `.tap-ripple` (`lanTapRadar`), bổ sung `lanPaneReveal`, `lanCardCascade`,
 *       `lanDropdownPop`, `lanModalZoomIn`, `lanToastSlideIn`, `lanLivePulse`, `lanRippleExpand`, `#lanTopProgressBar`, `.m3-ripple-wave` và `@media (prefers-reduced-motion: reduce)`.
 *  3. PM Chấm công & Điểm danh TV Box — Paluzz (v3.3.9 / versionCode >= 30309):
 *     - Gỡ bỏ `*,*::before,*::after{animation:none!important;transition:none!important}` và `.tv-ripple{display:none!important}` trong `web_console.html`.
 *     - Khôi phục `.tv-ripple` / `.tv-ripple.hold` (`pzTvRadar`), `.tab-pane` (`pzPaneReveal`), `pzCardCascade`, `pzDropdownPop`,
 *       `pzModalZoomIn`, `pzToastPop`, `pzLivePulse`, `pzRippleExpand`, `#pzTopProgressBar`, `.m3-ripple-wave`, đếm số mượt `#sToday` và `@media(prefers-reduced-motion:reduce)`.
 */

let baseSrc = fs.readFileSync(path.join(__dirname, 'e2e-v400-frontend-dom-runtime.js'), 'utf8');
baseSrc = baseSrc.slice(0, baseSrc.indexOf('(async () => {'));
baseSrc = baseSrc.replace('replaceChild(newCh, oldCh)', 'replaceChild_existing(newCh, oldCh)');
const mod = { exports: {} };
new Function('require', 'module', 'exports', '__dirname', baseSrc + '\nmodule.exports = { createSandbox, MiniElement, buildBundles };')(require, mod, mod.exports, __dirname);
const { createSandbox, MiniElement, buildBundles } = mod.exports;

const ROOT_DIR = path.resolve(__dirname, '../..');

(async () => {
  console.log('=== E2E v5.8.0: GOOGLE M3 EXPRESSIVE MOTION & COMPLETE INTERACTIVE POLISH ACROSS 3 WEB UIS ===');

  // 1. Kiểm chứng CMIS Web Tổng v5.8.0
  console.log('[1/3] Auditing CMIS Web Tổng v5.8.0 M3 Motion tokens, CSS keyframes & UX.motion runtime...');
  const tokens = JSON.parse(fs.readFileSync(path.join(ROOT_DIR, 'frontend/design-system/tokens.json'), 'utf8'));
  const coreCss = fs.readFileSync(path.join(ROOT_DIR, 'frontend/styles/portal-core.css'), 'utf8');
  const uxCss = fs.readFileSync(path.join(ROOT_DIR, 'frontend/styles/cmis-ux.css'), 'utf8');

  assert.strictEqual(tokens.version, __env.EXPECTED_VERSION);
  assert.deepStrictEqual(tokens.supportedMotionModes, ['full', 'reduced']);
  assert.ok(tokens.motion && tokens.motion.respectsPrefersReducedMotion === true, 'tokens.json phải khai báo motion.respectsPrefersReducedMotion');
  assert.ok(tokens.motion.easings && tokens.motion.easings.spring, 'tokens.json thiếu đường cong đàn hồi M3 spring');

  assert.ok(
    !/\*,\s*\*::before,\s*\*::after\s*\{[^}]*animation\s*:\s*none\s*!important/i.test(coreCss),
    'portal-core.css không được khóa cứng animation: none !important trên bộ chọn toàn cục *'
  );
  assert.ok(!/\.tab-animated\s*\{\s*animation\s*:\s*none\s*;?\s*\}/i.test(coreCss), '.tab-animated phải có hiệu ứng chuyển cảnh');
  assert.ok(coreCss.includes('@media (prefers-reduced-motion: reduce)'), 'portal-core.css phải giữ @media (prefers-reduced-motion: reduce)');
  assert.ok(coreCss.includes('html[data-motion="reduced"]'), 'portal-core.css phải hỗ trợ html[data-motion="reduced"]');

  for (const kf of [
    '--m3-ease-standard:',
    '--m3-ease-decel:',
    '--m3-ease-spring:',
    '@keyframes cmisPaneReveal',
    '@keyframes cmisCardCascade',
    '@keyframes cmisDropdownPop',
    '@keyframes cmisModalZoomIn',
    '@keyframes cmisToastSlideIn',
    '@keyframes cmisLivePulse',
    '@keyframes cmisRippleExpand',
    '@keyframes cmisTvTapRadar',
    '@keyframes cmisRouteSweep',
    '@keyframes cmisShimmer',
    '@keyframes cmisHeroAurora',
    '@keyframes cmisKpiFlash',
    '@keyframes cmisWireSignal',
    '#uxTopRouteProgress',
    '.m3-ripple-wave',
    '.ux-tv-tap-ripple'
  ]) {
    assert.ok(uxCss.includes(kf), 'cmis-ux.css thiếu quy tắc chuyển động Google M3: ' + kf);
  }

  // Runtime DOM Sandbox kiểm chứng UX.motion & Studio Motion Toggle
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

  const ux = adm.sandbox.window.__CMIS_UX__;
  assert.ok(ux && ux.motion, 'Thiếu runtime UX.motion trên window.__CMIS_UX__');
  assert.strictEqual(typeof ux.motion.triggerRouteProgress, 'function');
  assert.strictEqual(typeof ux.motion.stampStaggerAndReveal, 'function');
  assert.strictEqual(typeof ux.motion.tweenKpiNumbers, 'function');
  assert.strictEqual(typeof ux.motion.spawnPointerRipple, 'function');
  assert.strictEqual(typeof ux.motion.spawnTvTapRadar, 'function');

  // Kiểm chứng chuyển đổi chế độ Chuyển động Đầy đủ <-> Giảm chuyển động
  assert.strictEqual(ux.modules.guide.getMotionMode(), 'full');
  ux.modules.guide.setMotionMode('reduced');
  assert.strictEqual(adm.doc.documentElement.getAttribute('data-motion'), 'reduced');
  assert.strictEqual(ux.motion.isReducedMotion(), true);
  ux.modules.guide.setMotionMode('full');
  assert.strictEqual(adm.doc.documentElement.getAttribute('data-motion'), 'full');
  assert.strictEqual(ux.motion.isReducedMotion(), false);

  // Kiểm chứng điều hướng 6 trụ cột sinh #uxTopRouteProgress & gắn .is-pane-entering + render nút Motion trong Studio Giao diện
  ux.navigate('devices');
  const progBar = adm.doc.getElementById('uxTopRouteProgress');
  assert.ok(progBar, 'UX.navigate phải khởi tạo thanh tiến trình #uxTopRouteProgress');
  const fleetSec = adm.doc.getElementById('main-tab-fleet');
  assert.ok(fleetSec && fleetSec.classList.contains('is-pane-entering'), 'Khung Thiết bị phải được gắn lớp chuyển cảnh .is-pane-entering');

  ux.navigate('profile');
  for (let i = 0; i < 4; i++) await new Promise((r) => setImmediate(r));
  const profPane = adm.doc.getElementById('uxPersonalProfilePane');
  assert.ok(
    profPane && profPane.innerHTML.includes('data-ux-motion-choice="full"') && profPane.innerHTML.includes('btnUxPreviewMotionWave'),
    'Studio Giao diện trong Tài khoản của tôi phải có bộ chọn chế độ chuyển động M3 và nút Xem thử hiệu ứng'
  );
  console.log('   ✓ CMIS Web Tổng v5.8.0 Expressive Motion & Studio Toggle PASS');

  // 2 & 3. Kiểm chứng xuyên repo PM Quẹt thẻ v3.3.9 (:8686) & PM Chấm công v3.3.9 (:8080)
  if (__env.crossRepo('e2e-v580-web-animations-complete-polish.js')) {
    console.log('[2/3] Auditing PM Quẹt thẻ (CardReader v3.3.9 — LAN Web Portal :8686 Animations & Tap Radar)...');
    const crVerProps = fs.readFileSync(path.join(__env.CARDREADER_DIR, 'version.properties'), 'utf8');
    const crCode = Number((crVerProps.match(/VERSION_CODE=(\d+)/) || [])[1] || 0);
    assert.ok(crCode >= 30309, `CardReader VERSION_CODE (${crCode}) phải >= 30309 (v3.3.9)`);

    const crCss = fs.readFileSync(path.join(__env.CARDREADER_DIR, 'app/src/main/assets/lan_portal/styles.css'), 'utf8');
    const crJsPath = path.join(__env.CARDREADER_DIR, 'app/src/main/assets/lan_portal/app.js');
    const crJs = fs.readFileSync(crJsPath, 'utf8');

    assert.ok(
      !/\*,\s*\*::before,\s*\*::after\s*\{[^}]*animation\s*:\s*none\s*!important/i.test(crCss),
      'lan_portal/styles.css không được khóa cứng animation: none !important trên *'
    );
    assert.ok(
      !/\.tap-ripple\s*\{\s*display\s*:\s*none\s*;?\s*\}/i.test(crCss),
      'lan_portal/styles.css phải bật lại vòng sóng chạm màn hình TV .tap-ripple'
    );
    for (const rule of [
      '@keyframes lanPaneReveal',
      '@keyframes lanCardCascade',
      '@keyframes lanDropdownPop',
      '@keyframes lanModalZoomIn',
      '@keyframes lanToastSlideIn',
      '@keyframes lanLivePulse',
      '@keyframes lanRippleExpand',
      '@keyframes lanTapRadar',
      '#lanTopProgressBar',
      '.m3-ripple-wave',
      '@media (prefers-reduced-motion: reduce)'
    ]) {
      assert.ok(crCss.includes(rule), 'lan_portal/styles.css thiếu quy tắc chuyển động M3: ' + rule);
    }
    assert.ok(
      crJs.includes('triggerLanProgressSweep') && crJs.includes('stampLanCardsCascade') && crJs.includes("dot.className = 'tap-ripple'"),
      'lan_portal/app.js phải tích hợp thanh tiến trình, xếp tầng thẻ và vòng sóng chạm TV .tap-ripple'
    );
    execFileSync(process.execPath, ['--check', crJsPath]);
    console.log('   ✓ CardReader v3.3.9 LAN Web Portal :8686 Animations PASS');

    console.log('[3/3] Auditing PM Chấm công (Paluzz v3.3.9 — Web Console :8080 Animations, TV Radar & Counter Tween)...');
    const pzGradle = fs.readFileSync(path.join(__env.PALUZZ_DIR, 'app/build.gradle.kts'), 'utf8');
    const pzCode = Number((pzGradle.match(/versionCode\s*=\s*(\d+)/) || [])[1] || 0);
    assert.ok(pzCode >= 30309, `Paluzz versionCode (${pzCode}) phải >= 30309 (v3.3.9)`);

    const pzHtml = fs.readFileSync(path.join(__env.PALUZZ_DIR, 'app/src/main/assets/web_console.html'), 'utf8');
    assert.ok(
      !pzHtml.includes('*,*::before,*::after{animation:none!important;transition:none!important}'),
      'web_console.html không được khóa cứng animation:none!important trên *'
    );
    assert.ok(
      !/^\s*\.tv-ripple\s*\{\s*display\s*:\s*none/m.test(pzHtml) && pzHtml.includes('.tv-ripple{position:absolute;'),
      'web_console.html phải khôi phục vòng sóng chạm .tv-ripple trên màn hình TV trực tiếp'
    );
    for (const rule of [
      '@keyframes pzPaneReveal',
      '@keyframes pzCardCascade',
      '@keyframes pzDropdownPop',
      '@keyframes pzModalZoomIn',
      '@keyframes pzToastPop',
      '@keyframes pzLivePulse',
      '@keyframes pzRippleExpand',
      '@keyframes pzTvRadar',
      '@keyframes pzKpiFlash',
      '#pzTopProgressBar',
      '.m3-ripple-wave',
      '@media(prefers-reduced-motion:reduce)',
      'triggerPzProgressSweep',
      'stampPzCascade'
    ]) {
      assert.ok(pzHtml.includes(rule), 'web_console.html trên :8080 thiếu quy tắc chuyển động M3: ' + rule);
    }

    const pzScripts = [...pzHtml.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
    assert.ok(pzScripts.length > 0);
    for (const sc of pzScripts) {
      new vm.Script(sc, { filename: 'paluzz-web_console-v339.js' });
    }
    console.log('   ✓ Paluzz v3.3.9 Web Console :8080 Animations PASS');
  }

  console.log('\nALL v5.8.0 + v3.3.9 WEB ANIMATIONS & COMPLETE INTERACTIVE POLISH CHECKS PASSED 100%!');
})().catch((err) => {
  console.error('E2E v5.8.0 FAILED:', err);
  process.exit(1);
});
