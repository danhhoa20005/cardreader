'use strict';
const __env = require('./_env');
const assert = require('node:assert');
const fs = require('node:fs');
const http = require('node:http');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { spawn, execFileSync } = require('node:child_process');

/**
 * v5.8.1 + v3.4.0 — Kiểm chứng Setup Đầy đủ 100% Thông tin (0 Bỏ sót mục nào) &
 * Hướng dẫn Tối giản Tự động Báo Xanh (Auto-Green Collapse, 0 Dàn trải chữ):
 *  1. CMIS Web Tổng (v5.8.1):
 *     - API `POST /api/admin/quick-setup` (`strictFullSetup: true`) chặn thiếu `contactNote` (Đầu mối liên hệ)
 *       và thiếu `autoRouteAfterLogin` (Trang mở mặc định trên TV đối với `TV_BOX`), lưu đầy đủ `notes`, `customTag`, `location`.
 *     - Hộp thoại `+ Setup Box` (`openQuickSetupModal`) có `#qsuNotesInp` (*), `#qsuTagInp`, `#qsuAutoRouteSel` (*) và
 *       4 ô trạng thái tự báo Xanh (`Đã xong` / `Đã đủ 4/4 nhóm thông tin`).
 *     - Biểu mẫu Tab 3 (`#uxDevInlineConfigForm`) kiểm tra bắt buộc đủ Tên Box, Vị trí cổng, Đầu mối liên hệ, Hệ thống, Tài khoản, Mật khẩu.
 *     - Hướng dẫn tối giản & tự báo Xanh: `#uxInlineFeatureGuideBar` bỏ đoạn văn mô tả dài và tự chuyển `.is-all-green` (`tag-ok`);
 *       `#uxDevOnBoxSetupGuideBanner` ẩn mô tả dài `.ux-onbox-chk-desc` trên mọi mục đã đạt (`ĐÃ XONG` xanh lá) và thu gọn `is-all-ok`.
 *  2. PM Quẹt thẻ TV Box — CardReader (v3.4.0 / VERSION_CODE >= 30400):
 *     - Cổng LAN `:8686` kiểm tra đủ 6/6 thông tin bắt buộc trong `submitSettings`, hiển thị `#lanSetupCompletenessStrip`
 *       báo Xanh từng mục và thu gọn `#lanStepGuideStrip` thành dải Xanh `#lanAllGreenReadyBar` khi hoàn tất.
 *  3. PM Chấm công & Điểm danh TV Box — Paluzz (v3.4.0 / versionCode >= 30400):
 *     - Cổng Web `:8080` gộp và kiểm tra bắt buộc đủ 5/5 mục trong `remoteLogin()` & `saveCentralCfg()`, hiển thị `#pzSetupCompletenessBar`
 *       báo Xanh từng mục, thu gọn `#startupPermList` và hiện dải Xanh `#pzAllGreenReadyStrip` khi hoàn tất.
 */

const SERVER_JS = path.join(__env.SERVER_DIR, 'cardreader-central-server.js');

let baseSrc = fs.readFileSync(path.join(__dirname, 'e2e-v400-frontend-dom-runtime.js'), 'utf8');
baseSrc = baseSrc.slice(0, baseSrc.indexOf('(async () => {'));
baseSrc = baseSrc.replace('replaceChild(newCh, oldCh)', 'replaceChild_existing(newCh, oldCh)');
const mod = { exports: {} };
new Function('require', 'module', 'exports', '__dirname', baseSrc + '\nmodule.exports = { createSandbox, MiniElement, buildBundles };')(require, mod, mod.exports, __dirname);
const { createSandbox, MiniElement, buildBundles } = mod.exports;

function findFreePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.listen(0, '127.0.0.1', () => {
      const p = s.address().port;
      s.close(() => resolve(p));
    });
    s.on('error', reject);
  });
}

function httpReq(port, method, urlPath, body, token) {
  return new Promise((resolve, reject) => {
    const payload = body !== undefined ? Buffer.from(JSON.stringify(body), 'utf8') : null;
    const headers = {};
    if (payload) {
      headers['Content-Type'] = 'application/json';
      headers['Content-Length'] = payload.length;
    }
    if (token) headers.Authorization = `Bearer ${token}`;
    const r = http.request({ hostname: '127.0.0.1', port, path: urlPath, method, headers, timeout: 6000 }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        let json = null;
        try { json = JSON.parse(text); } catch (_) {}
        resolve({ status: res.statusCode, text, json });
      });
    });
    r.on('error', reject);
    if (payload) r.write(payload);
    r.end();
  });
}

(async () => {
  console.log('=== E2E v5.8.1 + v3.4.0: 100% COMPLETE MANDATORY SETUP & ULTRA-CONCISE AUTO-GREEN GUIDES ===');

  // 1. Kiểm chứng Backend strictFullSetup trên API /api/admin/quick-setup
  console.log('[1/4] Auditing CMIS Backend strictFullSetup validation (contactNote, autoRoute, customTag)...');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cmis-v581-setup-'));
  const port = await findFreePort();
  const ADM_PW = 'AdminStrictSetup_581!';
  const proc = spawn(process.execPath, [SERVER_JS], {
    cwd: __env.SERVER_DIR,
    env: {
      ...process.env,
      PORT: String(port),
      DATA_DIR: tmpDir,
      ADMIN_PASSWORD: ADM_PW,
      MONGODB_ENABLED: '0',
      CR_NO_SUPERVISOR: '1',
      CR_SKIP_AUTOSTART_TUNNEL: '1',
      CR_DISABLE_UDP_BEACON: '1',
      CR_DISABLE_MDNS: '1'
    },
    stdio: ['ignore', 'pipe', 'pipe']
  });

  try {
    let ready = false;
    for (let i = 0; i < 100 && !ready; i++) {
      try { ready = (await httpReq(port, 'GET', '/api/health')).status === 200; } catch (_) {}
      if (!ready) await new Promise((r) => setTimeout(r, 100));
    }
    assert.ok(ready, 'Server v5.8.1 phải khởi động thành công');

    const loginRes = await httpReq(port, 'POST', '/api/auth/login', { username: 'admin', password: ADM_PW });
    assert.strictEqual(loginRes.status, 200);
    const tok = loginRes.json.token;

    const baseStrict = {
      lookupIdentifier: 'A8:5E:45:58:10:01',
      deviceCategory: 'TV_BOX',
      preCreateIfMissing: true,
      requireComplete: true,
      strictFullSetup: true,
      provinceId: 'Hà Nội',
      wardId: 'Phường Cầu Giấy',
      schoolId: '__NEW__',
      branchId: '__NEW__',
      newSchoolName: 'THPT Cầu Giấy',
      newBranchName: 'Cơ sở 1',
      name: 'BOX-HN-CG-01',
      autoName: false,
      location: 'Cổng chính số 1',
      systemMode: 'DONTRA',
      username: 'thpt_caugiay',
      password: 'Password123!'
    };

    // Thiếu contactNote -> chặn HTTP 400
    const rMissContact = await httpReq(port, 'POST', '/api/admin/quick-setup', {
      ...baseStrict,
      contactNote: '',
      autoRouteAfterLogin: '/check-in-out'
    }, tok);
    assert.strictEqual(rMissContact.status, 400);
    assert.strictEqual(rMissContact.json.missingField, 'contactNote');

    // Thiếu autoRouteAfterLogin trên TV_BOX -> chặn HTTP 400
    const rMissRoute = await httpReq(port, 'POST', '/api/admin/quick-setup', {
      ...baseStrict,
      contactNote: 'Thầy Hùng CNTT 0912345678',
      autoRouteAfterLogin: ''
    }, tok);
    assert.strictEqual(rMissRoute.status, 400);
    assert.strictEqual(rMissRoute.json.missingField, 'autoRoute');

    // Đủ 100% thông tin -> HTTP 200 và lưu đủ notes + customTag + location + autoRouteAfterLogin
    const rOk = await httpReq(port, 'POST', '/api/admin/quick-setup', {
      ...baseStrict,
      contactNote: 'Thầy Hùng CNTT 0912345678',
      customTag: 'Khối THPT - Cổng 1',
      autoRouteAfterLogin: '/check-in-out'
    }, tok);
    assert.strictEqual(rOk.status, 200);
    assert.strictEqual(rOk.json.ok, true);
    assert.strictEqual(rOk.json.device.location, 'Cổng chính số 1');
    assert.strictEqual(rOk.json.device.notes, 'Thầy Hùng CNTT 0912345678');
    assert.strictEqual(rOk.json.device.customTag, 'Khối THPT - Cổng 1');
    console.log('   ✓ CMIS Backend strictFullSetup PASS');
  } finally {
    await new Promise((resolve) => {
      proc.once('exit', resolve);
      proc.kill('SIGTERM');
      setTimeout(() => { try { proc.kill('SIGKILL'); } catch (_) {} resolve(); }, 1500);
    });
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  // 2. Kiểm chứng Frontend CMIS Web Tổng: hướng dẫn tối giản & tự báo Xanh khi hoàn tất
  console.log('[2/4] Auditing CMIS Frontend Auto-Green Collapsible Guides & Tab 3 Strict Inline Validation...');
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
  adm.core.state.overview.devices = [
    {
      deviceId: 'box-done-1', key: 'box-done-1', seqNum: 1, shortId: '001', hwBoxId: 'TVB-581001',
      name: 'BOX-HN-CG-01', deviceName: 'BOX-HN-CG-01', deviceCategory: 'TV_BOX',
      online: true, wsConnected: true, status: 'ok', appVersion: '3.4.0',
      provinceId: 'p1', provinceName: 'Hà Nội', wardId: 'w1', wardName: 'Phường Cầu Giấy',
      unitSchoolId: 's1', schoolName: 'THPT Cầu Giấy', branchId: 'b1', branchName: 'Cơ sở 1',
      location: 'Cổng chính số 1', notes: 'Thầy Hùng CNTT',
      accessibilityKnown: true, accessibilityEnabled: true,
      systemHomeOsKnown: true, isDefaultHomeLauncher: true, systemHomeOsEnabled: true,
      allMandatoryPermissionsGranted: true, grantedMandatoryPermissions: 5, totalMandatoryPermissions: 5,
      usbScannersCount: 1, scanOk: 1, scanTotal: 1,
      loggedInUser: 'thpt_caugiay', config: { username: 'thpt_caugiay', hasPassword: true, targetUrl: 'https://dontrahs.com', autoRouteAfterLogin: '/check-in-out' }
    }
  ];
  adm.core.state.selectedDeviceId = 'box-done-1';

  new vm.Script(bundles.js, { filename: 'cmis-ux.js' }).runInContext(adm.sandbox);
  const ux = adm.sandbox.window.__CMIS_UX__;
  adm.core.renderAll();
  for (let i = 0; i < 4; i++) await new Promise((r) => setImmediate(r));

  const inlineBar = adm.doc.getElementById('uxInlineFeatureGuideBar');
  assert.ok(inlineBar && inlineBar.classList.contains('is-all-green'), 'Khi toàn bộ TV Box đã cài đủ, thanh hướng dẫn đầu trang phải chuyển sang Xanh (.is-all-green)');
  assert.ok(!inlineBar.innerHTML.includes('ux-inline-fguide-sub'), 'Thanh hướng dẫn mặc định không được hiện đoạn văn mô tả dài tràn lan');

  ux.navigate('devices', { devicesSubView: 'CONSOLE' });
  const onBoxBanner = adm.doc.getElementById('uxDevOnBoxSetupGuideBanner');
  assert.ok(onBoxBanner && onBoxBanner.className.includes('is-all-ok'), 'Box đạt đủ 6/6 bước phải thu gọn thành dải Xanh is-all-ok');
  adm.doc.getElementById('btnUxExpandOnBoxGuide').click();
  assert.ok(!onBoxBanner.innerHTML.includes('ux-onbox-chk-desc'), 'Khi mở chi tiết, các mục ĐÃ XONG không được hiện đoạn văn giải thích thừa (.ux-onbox-chk-desc)');

  ux.modules.devices.setDetailTab('config');
  const cfgPane = adm.doc.getElementById('uxDevConfigPane');
  assert.ok(
    cfgPane.innerHTML.includes('id="uxCfgInlineLocation"') &&
    cfgPane.innerHTML.includes('id="uxCfgInlineContact"') &&
    cfgPane.innerHTML.includes('id="uxCfgInlineValidationBox"'),
    'Biểu mẫu Tab 3 phải có đủ ô Vị trí cổng (*), Đầu mối liên hệ (*) và khung cảnh báo thiếu trường'
  );
  console.log('   ✓ CMIS Frontend Auto-Green Collapsible Guides & Tab 3 Validation PASS');

  // 3 & 4. Kiểm chứng xuyên repo PM Quẹt thẻ v3.4.0 (:8686) & PM Chấm công v3.4.0 (:8080)
  if (__env.crossRepo('e2e-v581-complete-setup-concise-green-guides.js')) {
    console.log('[3/4] Auditing CardReader v3.4.0 (:8686 6-field strict setup & auto-green ready strip)...');
    const crVer = fs.readFileSync(path.join(__env.CARDREADER_DIR, 'version.properties'), 'utf8');
    const crCode = Number((crVer.match(/VERSION_CODE=(\d+)/) || [])[1] || 0);
    assert.ok(crCode >= 30400, `CardReader VERSION_CODE (${crCode}) phải >= 30400 (v3.4.0)`);

    const crHtml = fs.readFileSync(path.join(__env.CARDREADER_DIR, 'app/src/main/assets/lan_portal/index.html'), 'utf8');
    const crJsPath = path.join(__env.CARDREADER_DIR, 'app/src/main/assets/lan_portal/app.js');
    const crJs = fs.readFileSync(crJsPath, 'utf8');

    for (const mk of [
      'id="lanAllGreenReadyBar"',
      'id="lanSetupCompletenessStrip"',
      'id="lanSettingsValidationBox"',
      'id="lanBannerA11yDonePill"',
      'id="lanBannerHomeDonePill"'
    ]) {
      assert.ok(crHtml.includes(mk), 'lan_portal/index.html thiếu thành phần Setup đầy đủ / Báo xanh: ' + mk);
    }
    assert.ok(
      crJs.includes('Đã đủ 6/6 thông tin') && crJs.includes('Vui lòng nhập đầy đủ thông tin bắt buộc còn thiếu:'),
      'lan_portal/app.js phải kiểm tra đủ 6/6 thông tin bắt buộc và hiển thị chip báo Xanh khi hoàn tất'
    );
    execFileSync(process.execPath, ['--check', crJsPath]);
    console.log('   ✓ CardReader v3.4.0 (:8686) PASS');

    console.log('[4/4] Auditing Paluzz v3.4.0 (:8080 5-field unified setup & auto-green ready strip)...');
    const pzGradle = fs.readFileSync(path.join(__env.PALUZZ_DIR, 'app/build.gradle.kts'), 'utf8');
    const pzCode = Number((pzGradle.match(/versionCode\s*=\s*(\d+)/) || [])[1] || 0);
    assert.ok(pzCode >= 30400, `Paluzz versionCode (${pzCode}) phải >= 30400 (v3.4.0)`);

    const pzHtml = fs.readFileSync(path.join(__env.PALUZZ_DIR, 'app/src/main/assets/web_console.html'), 'utf8');
    for (const mk of [
      'id="pzAllGreenReadyStrip"',
      'id="pzSetupCompletenessBar"',
      'id="pzSetupValidationBox"',
      'id="pzBannerA11yDonePill"',
      'id="pzBannerHomeDonePill"',
      'Đã đủ 5/5 mục',
      'Đã bật đầy đủ 100% quyền hệ thống trên TV Box'
    ]) {
      assert.ok(pzHtml.includes(mk), 'paluzz web_console.html thiếu thành phần Setup đầy đủ / Báo xanh: ' + mk);
    }
    const scriptStart = pzHtml.indexOf('<script>');
    const scriptEnd = pzHtml.lastIndexOf('</script>');
    new vm.Script(pzHtml.slice(scriptStart + 8, scriptEnd), { filename: 'paluzz-web_console-v340.js' });
    console.log('   ✓ Paluzz v3.4.0 (:8080) PASS');
  }

  console.log('\nALL v5.8.1 + v3.4.0 COMPLETE SETUP & ULTRA-CONCISE AUTO-GREEN GUIDE CHECKS PASSED 100%!');
})().catch((err) => {
  console.error('E2E v5.8.1 FAILED:', err);
  process.exit(1);
});
