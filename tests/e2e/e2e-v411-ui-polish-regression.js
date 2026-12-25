'use strict';
const __env = require('./_env');
/**
 * v4.1.1 — Hồi quy các lỗi giao diện phát hiện khi rà soát trực quan bản demo:
 *  1. Thanh phân mục Cài đặt luôn nằm NGAY TRÊN phân mục đang mở (trước đây rơi xuống cuối trang ở Người dùng / Bảo mật)
 *  2. <html data-ux-pillar> phản ánh menu đang mở (dùng để ẩn ô thống kê ngoài mục Thiết bị)
 *  3. Rời tab "Giao diện gốc 1:1" thì nút "Tải lại" trên đầu thiết bị phải ẩn
 *  4. Nút nền hiển thị trạng thái hiện tại ("Nền: Sáng" / "Nền: Tối")
 *  5. CSS: container query khung chi tiết, chống bẻ chữ thẻ/tab, nút Hiện mật khẩu không bị ghi đè vị trí,
 *     Localhost Box quá hạn trả trang HTML thân thiện (không còn JSON thô trong khung nhúng)
 */
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const vm = require('vm');

let baseSrc = fs.readFileSync(path.join(__dirname, 'e2e-v400-frontend-dom-runtime.js'), 'utf8');
baseSrc = baseSrc.slice(0, baseSrc.indexOf('(async () => {'));
const mod = { exports: {} };
new Function('require', 'module', 'exports', '__dirname', baseSrc + '\nmodule.exports = { createSandbox, MiniElement, buildBundles };')(require, mod, mod.exports, __dirname);
const { createSandbox, MiniElement, buildBundles } = mod.exports;
const settle = async () => { for (let i = 0; i < 6; i++) await new Promise((r) => setImmediate(r)); };

(async () => {
  const { js, css } = buildBundles();
  const env = createSandbox('?ui=v4', 'admin');
  const doc = env.doc;
  // Bổ sung nút Tải lại Localhost trên đầu thiết bị như ADMIN_PORTAL_HTML
  const reloadBtn = new MiniElement('button', 'btnReloadLocalhostFrame', doc);
  doc.getElementById('detHeaderCard').appendChild(reloadBtn);
  new vm.Script(js, { filename: 'cmis-ux.js' }).runInContext(env.sandbox);
  const UX = env.sandbox.window.__CMIS_UX__;
  assert.ok(UX && UX.ready);

  // 1 + 2
  const idx = (el) => el.parentNode.children.indexOf(el);
  for (const [route, secId] of [['users', 'main-tab-users'], ['security', 'main-tab-security'], ['remote', 'main-tab-remote'], ['profile', 'main-tab-remote']]) {
    UX.navigate(route);
    await settle();
    const hdr = doc.getElementById('uxSettingsHeader');
    const sec = doc.getElementById(secId);
    assert.strictEqual(hdr.hidden, false);
    assert.strictEqual(hdr.parentNode, sec.parentNode, 'Thanh Cài đặt phải cùng cấp với phân mục');
    assert.ok(idx(hdr) < idx(sec), `Thanh Cài đặt phải nằm trước ${secId} (route ${route})`);
    const prof = doc.getElementById('uxPersonalProfilePane');
    assert.ok(idx(prof) > idx(hdr) && idx(prof) < idx(sec), 'Khung Tài khoản phải nằm giữa thanh phân mục và phân mục');
    assert.strictEqual(doc.documentElement.getAttribute('data-ux-pillar'), 'settings');
  }
  console.log('[PASS] 1/5 Thanh phân mục Cài đặt luôn ở trên cùng của Người dùng / Bảo mật / Hệ thống / Tài khoản');
  UX.navigate('zones'); await settle();
  assert.strictEqual(doc.documentElement.getAttribute('data-ux-pillar'), 'units');
  UX.navigate('devices'); await settle();
  assert.strictEqual(doc.documentElement.getAttribute('data-ux-pillar'), 'devices');
  console.log('[PASS] 2/5 <html data-ux-pillar> theo menu đang mở');

  // 3
  reloadBtn.hidden = false;
  doc.querySelector('#cmisDevDetailTabs [data-dev-tab="config"]').click();
  assert.strictEqual(reloadBtn.hidden, true, 'Rời tab Localhost thì nút Tải lại phải ẩn');
  console.log('[PASS] 3/5 Nút "Tải lại" không còn kẹt trên đầu thiết bị khi rời tab Giao diện gốc');

  // 4
  const btnTheme = new MiniElement('button', 'btnTheme', doc);
  doc.body.appendChild(btnTheme);
  UX.modules.guide.setThemeMode('light');
  assert.strictEqual(btnTheme.textContent, 'Nền: Sáng');
  UX.modules.guide.setThemeMode('dark');
  assert.strictEqual(btnTheme.textContent, 'Nền: Tối');
  assert.ok(String(btnTheme.getAttribute('aria-label')).includes('đang Tối'));
  console.log('[PASS] 4/5 Nút nền hiển thị đúng trạng thái hiện tại');

  // 5
  const server = fs.readFileSync(path.join(__env.SERVER_DIR, 'cardreader-central-server.js'), 'utf8');
  assert.ok(/@container devdet \(max-width: 860px\)/.test(css), 'Thiếu container query cho khung chi tiết thiết bị');
  assert.ok(/@container rgdet/.test(css), 'Thiếu container query cho chi tiết Vùng');
  assert.ok(/html\.cmis-ux-v4 \.tag,[\s\S]*white-space: nowrap/.test(css), 'Thẻ trạng thái phải không bẻ chữ');
  assert.ok(css.includes('html.cmis-ux-v4[data-ux-pillar]:not([data-ux-pillar="devices"]) #fleetHardwareKpiBar'), 'Ô thống kê chỉ hiện ở Thiết bị');
  assert.ok(!/\.pw-eye-btn,\s*\n\s*\.dev-mini-btn \{\s*\n\s*position: relative;/.test(server), 'Nút Hiện mật khẩu không được bị ghi đè position');
  assert.ok(server.includes('Giao diện gốc của Box chưa phản hồi'), 'Thiếu trang HTML thân thiện khi Box quá hạn');
  assert.ok(server.includes('class="panel ops-wf-bar"') && css.includes('.ops-wf-bar'), 'Thanh 3 bước cũ phải có class để ẩn trong v4');
  const h10 = (s) => require('crypto').createHash('sha256').update(s, 'utf8').digest('hex').slice(0, 10);
  assert.ok(server.includes(`/web/cmis-ux.css?v=${__env.EXPECTED_VERSION}-${h10(css)}"`), 'Link CSS phải cache-bust theo mã băm nội dung (chạy npm run build)');
  assert.ok(server.includes(`/web/cmis-ux.js?v=${__env.EXPECTED_VERSION}-${h10(js)}"`), 'Script JS phải cache-bust theo mã băm nội dung (chạy npm run build)');
  console.log('[PASS] 5/5 CSS chống bóp cột / bẻ chữ, nút Hiện mật khẩu, trang lỗi Localhost thân thiện, cache-bust theo nội dung');
  console.log('\nALL 5/5 v4.1.1 UI POLISH REGRESSION CHECKS PASSED');
})().catch((e) => { console.error('[FAIL]', e && e.stack ? e.stack : e); process.exit(1); });
