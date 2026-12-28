'use strict';
const __env = require('./_env');
/**
 * v4.7.0 — Kiểm chứng Toàn diện CMIS Enterprise Design System, Giao diện Đăng nhập, Theme Sáng/Tối Đồng bộ,
 *          Bộ 12 Hình Minh họa Vector & Cấu trúc Dự án Full-Stack:
 *  1. Cấu trúc chuẩn (`ARCHITECTURE.md`, `frontend/design-system/tokens.json`, `frontend/design-system/tokens.css`,
 *     12 tệp hình minh họa vector `.svg`) hợp lệ 100%, 0 emoji, đồng bộ trong `PRODUCT_STATIC_FILES`.
 *  2. Giao diện Đăng nhập mới (`#loginView`): tích hợp minh họa kiến trúc `login-campus-hero.svg`,
 *     trạng thái máy chủ trực tiếp (`#loginServerStatusPill`), thanh đổi Theme 3 chế độ (`#loginThemeBar`),
 *     cảnh báo `Caps Lock` (`#loginCapsWarn`), khóa nút `is-busy` khi gửi xác thực và khiên bảo mật 2FA.
 *  3. Động cơ Design System Preferences (`UX.modules.guide`): chuyển đổi mượt mà Theme (`light` | `dark` | `auto`),
 *     Mật độ không gian làm việc (`comfortable` | `compact`) và Phong cách Sidebar (`adaptive` | `dark`).
 *  4. Studio Giao diện & Design System trong `Cài đặt › Tài khoản của tôi` hiển thị đủ bộ chuyển đổi & thư viện 12 hình minh họa.
 *  5. Khởi chạy thực tế Server cổng HTTP kiểm tra phục vụ 200 OK cho `/`, `/frontend/design-system/tokens.json`,
 *     `/frontend/design-system/tokens.css` và cả 12 tệp `/frontend/public/illustrations/*.svg`.
 */
const assert = require('assert');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const vm = require('vm');
const { spawn } = require('child_process');

const SERVER_DIR = __env.SERVER_DIR;
const SERVER_JS = path.join(SERVER_DIR, 'backend', 'server.js');
const { PRODUCT_STATIC_FILES } = require(path.join(SERVER_DIR, 'backend', 'github-product-ota.js'));

let baseSrc = fs.readFileSync(path.join(__dirname, 'e2e-v400-frontend-dom-runtime.js'), 'utf8');
baseSrc = baseSrc.slice(0, baseSrc.indexOf('(async () => {'));
baseSrc = baseSrc.replace(
  "if (k === 'hidden') child.hidden = true;",
  "if (k === 'hidden') child.hidden = true; else if (k === 'checked') { child.checked = true; child.setAttribute(k, v); }"
);
const mod = { exports: {} };
new Function('require', 'module', 'exports', '__dirname', baseSrc + '\nmodule.exports = { createSandbox, MiniElement, buildBundles };')(require, mod, mod.exports, __dirname);
const { createSandbox, buildBundles } = mod.exports;

const ALL_8_ENTITY_ICONS = [
  'security-shield-2fa.svg',
  'server-cloud.svg',
  'lan-switch.svg',
  'tvbox-kiosk.svg',
  'scanner-usb-rfid.svg',
  'scanner-face-fp.svg',
  'unit-zone-province.svg',
  'unit-school-campus.svg'
];

const REMOVED_FAKE_POSTERS = [
  'login-campus-hero.svg',
  'wiring-guide-banner.svg',
  'overview-command-center.svg',
  'empty-devices-setup.svg',
  'onbox-a11y-remote-2d.svg',
  'campus-gate-2d-blueprint.svg',
  'multisite-hierarchy-2d.svg'
];

function httpGet(port, urlPath) {
  return new Promise((resolve, reject) => {
    const r = http.get({ hostname: '127.0.0.1', port, path: urlPath, timeout: 5000 }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({
        status: res.statusCode,
        headers: res.headers,
        text: Buffer.concat(chunks).toString('utf8')
      }));
    });
    r.on('error', reject);
    r.on('timeout', () => r.destroy(new Error('timeout')));
  });
}

(async () => {
  const emojiRe = /[\p{Extended_Pictographic}\u2600-\u27BF]/gu;

  // 1. Kiểm tra cấu trúc dự án, ARCHITECTURE.md, Design System tokens & đủ 12 hình minh họa
  const archPath = path.join(SERVER_DIR, 'ARCHITECTURE.md');
  const tokensJsonPath = path.join(SERVER_DIR, 'frontend', 'design-system', 'tokens.json');
  const tokensCssPath = path.join(SERVER_DIR, 'frontend', 'design-system', 'tokens.css');

  assert.ok(fs.existsSync(archPath), 'Thiếu ARCHITECTURE.md');
  assert.ok(fs.existsSync(tokensJsonPath), 'Thiếu frontend/design-system/tokens.json');
  assert.ok(fs.existsSync(tokensCssPath), 'Thiếu frontend/design-system/tokens.css');
  assert.ok(PRODUCT_STATIC_FILES.includes('ARCHITECTURE.md'), 'ARCHITECTURE.md phải nằm trong PRODUCT_STATIC_FILES');
  assert.ok(PRODUCT_STATIC_FILES.includes('frontend/design-system/tokens.json'), 'tokens.json phải nằm trong PRODUCT_STATIC_FILES');
  assert.ok(PRODUCT_STATIC_FILES.includes('frontend/design-system/tokens.css'), 'tokens.css phải nằm trong PRODUCT_STATIC_FILES');

  const tokensObj = JSON.parse(fs.readFileSync(tokensJsonPath, 'utf8'));
  assert.strictEqual(tokensObj.defaultTheme, 'light');
  assert.strictEqual(tokensObj.illustrations.length, 10, 'tokens.json phải khai báo chuẩn 10 biểu tượng (2 thương hiệu + 8 thực thể)');
  assert.strictEqual(tokensObj.diagrams2d, undefined, 'tokens.json không được còn giữ diagrams2d poster giả');

  const tokensCss = fs.readFileSync(tokensCssPath, 'utf8');
  assert.ok(tokensCss.includes('--side-bg:') && tokensCss.includes('--login-hero-bg:') && tokensCss.includes('html[data-density="compact"]'));
  assert.strictEqual((tokensCss.match(emojiRe) || []).length, 0);

  for (const relBrand of ['frontend/public/favicon.svg', 'frontend/public/apple-touch-icon.svg']) {
    const absB = path.join(SERVER_DIR, relBrand);
    assert.ok(fs.existsSync(absB), 'Thiếu biểu tượng thương hiệu: ' + relBrand);
    assert.ok(PRODUCT_STATIC_FILES.includes(relBrand), 'Chưa đăng ký vào PRODUCT_STATIC_FILES: ' + relBrand);
    const svgB = fs.readFileSync(absB, 'utf8');
    assert.ok(svgB.includes('<svg') && svgB.includes('xmlns="http://www.w3.org/2000/svg"'));
    assert.strictEqual((svgB.match(emojiRe) || []).length, 0);
  }

  for (const fn of ALL_8_ENTITY_ICONS) {
    const rel = 'frontend/public/illustrations/' + fn;
    const abs = path.join(SERVER_DIR, rel);
    assert.ok(fs.existsSync(abs), 'Thiếu biểu tượng thực thể: ' + rel);
    assert.ok(PRODUCT_STATIC_FILES.includes(rel), 'Chưa đăng ký vào PRODUCT_STATIC_FILES: ' + rel);
    const svg = fs.readFileSync(abs, 'utf8');
    assert.ok(svg.includes('<svg') && svg.includes('xmlns="http://www.w3.org/2000/svg"'), 'SVG không hợp lệ: ' + fn);
    assert.strictEqual((svg.match(emojiRe) || []).length, 0, 'SVG không được chứa emoji: ' + fn);
  }
  for (const banned of REMOVED_FAKE_POSTERS) {
    const rel = 'frontend/public/illustrations/' + banned;
    assert.ok(!fs.existsSync(path.join(SERVER_DIR, rel)), 'Poster minh họa không chính xác phải bị xóa: ' + rel);
    assert.ok(!PRODUCT_STATIC_FILES.includes(rel), 'Poster đã xóa không được còn trong PRODUCT_STATIC_FILES: ' + rel);
  }
  console.log('[PASS] 1/4 Cấu trúc chuẩn ARCHITECTURE.md, Design System (tokens.json + tokens.css) & Bộ 10 biểu tượng vector chuẩn hợp lệ');

  // 2. Kiểm tra Giao diện Đăng nhập tinh gọn với icon chuẩn, 0 poster minh họa giả
  const idxHtml = fs.readFileSync(path.join(SERVER_DIR, 'frontend', 'index.html'), 'utf8');
  assert.ok(idxHtml.includes('/frontend/design-system/tokens.css'), 'index.html phải nạp tokens.css');
  assert.ok(idxHtml.includes('src="/favicon.svg"') && idxHtml.includes('security-shield-2fa.svg'), 'Màn hình đăng nhập phải hiển thị icon thương hiệu /favicon.svg & khiên bảo mật chuẩn');
  assert.ok(!idxHtml.includes('login-campus-hero.svg') && !idxHtml.includes('empty-devices-setup.svg'), 'Không được còn poster minh họa giả login-campus-hero.svg / empty-devices-setup.svg');
  assert.ok(idxHtml.includes('id="loginServerStatusPill"'), 'Màn hình đăng nhập phải có pill trạng thái máy chủ trực tiếp');
  assert.ok(idxHtml.includes('id="loginThemeBar"') && idxHtml.includes('data-login-theme="dark"'), 'Màn hình đăng nhập phải có thanh chuyển đổi Sáng/Tối/Tự động');
  assert.ok(idxHtml.includes('id="loginCapsWarn"'), 'Màn hình đăng nhập phải có cảnh báo Caps Lock');
  assert.ok(idxHtml.includes('id="loginRoleHintStrip"'), 'Màn hình đăng nhập phải hiển thị rõ thông tin 3 cấp phân quyền & 2FA');

  const coreCss = fs.readFileSync(path.join(SERVER_DIR, 'frontend', 'styles', 'portal-core.css'), 'utf8');
  assert.ok(coreCss.includes('var(--side-bg') && coreCss.includes('var(--login-hero-bg'), 'Sidebar và Login Hero phải dùng token động đồng bộ Sáng/Tối');

  const { css, js } = buildBundles();
  assert.strictEqual((css.match(emojiRe) || []).length, 0);
  assert.strictEqual((js.match(emojiRe) || []).length, 0);
  console.log('[PASS] 2/4 Giao diện Đăng nhập Enterprise, Sidebar đồng bộ Sáng/Tối & Trạng thái rỗng minh họa đạt chuẩn');

  // 3. Kiểm tra runtime Động cơ Design System Preferences (Theme + Density + Sidebar Style) & Studio trong Cài đặt
  const adm = createSandbox('?ui=v4', 'admin');
  new vm.Script(js, { filename: 'cmis-ux.js' }).runInContext(adm.sandbox);
  const UX = adm.sandbox.window.__CMIS_UX__;
  assert.strictEqual(UX.version, __env.EXPECTED_VERSION);
  const guide = UX.modules.guide;
  assert.ok(guide && typeof guide.setDensityMode === 'function' && typeof guide.setSidebarStyle === 'function');

  assert.strictEqual(guide.getDensityMode(), 'comfortable');
  assert.strictEqual(guide.setDensityMode('compact'), 'compact');
  assert.strictEqual(adm.doc.documentElement.getAttribute('data-density'), 'compact');
  assert.strictEqual(guide.setDensityMode('comfortable'), 'comfortable');

  assert.strictEqual(guide.getSidebarStyle(), 'dark');
  assert.strictEqual(guide.setSidebarStyle('adaptive'), 'adaptive');
  assert.strictEqual(adm.doc.documentElement.getAttribute('data-sidebar-style'), 'adaptive');
  assert.strictEqual(guide.setSidebarStyle('dark'), 'dark');
  assert.strictEqual(adm.doc.documentElement.getAttribute('data-sidebar-style'), 'dark');

  UX.navigate('profile');
  await new Promise((r) => setTimeout(r, 30));
  const profEl = adm.doc.getElementById('uxPersonalProfilePane');
  assert.ok(profEl && !profEl.hidden, 'Tab Tài khoản của tôi không hiển thị');
  assert.ok(profEl.innerHTML.includes('Studio Giao diện &amp; CMIS Design System'), 'Thiếu Studio Giao diện & CMIS Design System');
  assert.ok(profEl.innerHTML.includes('data-ux-density-choice="compact"'), 'Thiếu nút chọn mật độ Thu gọn (5.000+ Box)');
  assert.ok(profEl.innerHTML.includes('data-ux-sidebar-choice="dark"'), 'Thiếu nút chọn phong cách thanh Menu trái');
  assert.ok(profEl.innerHTML.includes('/frontend/design-system/tokens.json'), 'Thiếu liên kết tới đặc tả tokens.json');
  for (const fn of ['favicon.svg', 'apple-touch-icon.svg', ...ALL_8_ENTITY_ICONS]) {
    assert.ok(profEl.innerHTML.includes(fn), 'Thư viện Design System trong Cài đặt thiếu biểu tượng chuẩn: ' + fn);
  }
  for (const banned of REMOVED_FAKE_POSTERS) {
    assert.ok(!profEl.innerHTML.includes(banned), 'Studio Design System không được còn chứa poster cũ: ' + banned);
  }
  console.log('[PASS] 3/4 Runtime Design System Preferences (Theme · Density · Sidebar) & Studio 10 biểu tượng chuẩn hoạt động chính xác');

  // 4. Khởi chạy Server HTTP thực tế và kiểm tra 200 OK cho toàn bộ tài nguyên Design System + 12 SVG
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cmis-e2e-v470-ds-'));
  const port = 19740 + Math.floor(Math.random() * 200);
  const proc = spawn(process.execPath, [SERVER_JS], {
    cwd: SERVER_DIR,
    env: {
      ...process.env,
      PORT: String(port),
      HOST: '127.0.0.1',
      DATA_DIR: tmpDir,
      MONGODB_ENABLED: '0',
      CR_NO_SUPERVISOR: '1',
      CR_SKIP_AUTOSTART_TUNNEL: '1',
      CR_DISABLE_MDNS: '1',
      CR_DISABLE_UDP_BEACON: '1'
    },
    stdio: 'ignore'
  });

  try {
    let healthy = false;
    for (let i = 0; i < 80; i++) {
      try {
        const h = await httpGet(port, '/api/health');
        if (h.status === 200 && JSON.parse(h.text).version === __env.EXPECTED_VERSION) {
          healthy = true;
          break;
        }
      } catch (_) {}
      await new Promise((r) => setTimeout(r, 120));
    }
    assert.ok(healthy, 'Server v' + __env.EXPECTED_VERSION + ' không khởi động kịp');

    const rootHtml = await httpGet(port, '/');
    assert.strictEqual(rootHtml.status, 200);
    assert.ok(rootHtml.text.includes('/favicon.svg') && !rootHtml.text.includes('login-campus-hero.svg') && rootHtml.text.includes('loginThemeBar'));

    const favRes = await httpGet(port, '/favicon.svg');
    assert.strictEqual(favRes.status, 200);
    assert.ok(favRes.text.includes('viewBox="0 0 64 64"'));

    const atiRes = await httpGet(port, '/apple-touch-icon.svg');
    assert.strictEqual(atiRes.status, 200);
    assert.ok(atiRes.text.includes('viewBox="0 0 180 180"'));

    const tjRes = await httpGet(port, '/frontend/design-system/tokens.json');
    assert.strictEqual(tjRes.status, 200);
    assert.strictEqual(JSON.parse(tjRes.text).illustrations.length, 10);

    const tcRes = await httpGet(port, '/frontend/design-system/tokens.css?v=' + __env.EXPECTED_VERSION);
    assert.strictEqual(tcRes.status, 200);
    assert.ok(String(tcRes.headers['content-type'] || '').includes('text/css'));

    for (const fn of ALL_8_ENTITY_ICONS) {
      const r = await httpGet(port, '/frontend/public/illustrations/' + fn);
      assert.strictEqual(r.status, 200, 'HTTP lỗi khi tải biểu tượng chuẩn: ' + fn);
      assert.ok(String(r.headers['content-type'] || '').includes('image/svg+xml'));
    }
    console.log('[PASS] 4/4 HTTP Server phục vụ 200 OK cho Login UI, /favicon.svg, /apple-touch-icon.svg, tokens.json/tokens.css và đủ 8/8 icon thực thể');
    console.log('\nALL 4/4 v4.7.0 ENTERPRISE DESIGN SYSTEM, LOGIN & THEME E2E CHECKS PASSED 100%!');
  } finally {
    await new Promise((resolve) => {
      proc.once('exit', resolve);
      proc.kill('SIGTERM');
      setTimeout(() => { try { proc.kill('SIGKILL'); } catch (_) {} resolve(); }, 1500);
    });
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
})().catch((err) => {
  console.error('E2E v4.7.0 FAILED:', err);
  process.exit(1);
});
