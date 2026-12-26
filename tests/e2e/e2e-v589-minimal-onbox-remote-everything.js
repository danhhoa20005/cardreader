'use strict';
const __env = require('./_env');

/**
 * v5.8.9 + Android v3.4.4 — Kiểm chứng Tối giản Thao tác trên TV Box & Cài đặt / Điều khiển 100% Từ Xa:
 *  1. CMIS Web Tổng v5.8.9:
 *     - Hỗ trợ lệnh từ xa `open_next_permission` (mở bước quyền cần bật tiếp theo trên TV Box) và `enter_kiosk` / `exit_kiosk`.
 *     - Trên Chi tiết Thiết bị (`02-device-workspace.js`):
 *       + Khi chưa bật Trợ năng: chỉ yêu cầu 1 thao tác duy nhất tại Tivi ("Trên TV Box chỉ cần bấm OK bật Trợ năng (1 việc duy nhất)").
 *       + Ngay khi Trợ năng đã BẬT (`accessibilityEnabled: true`) nhưng còn thiếu quyền còn lại: hiện nút `#btnUxRemoteOpenNextPerm`
 *         ("Hoàn tất nốt quyền từ xa") & `#btnUxStripOpenNextPerm` để Trung tâm bấm hoàn tất nốt từ xa qua Web Tổng.
 *  2. PM Quẹt thẻ CardReader v3.4.4 (`VERSION_CODE >= 30404`):
 *     - Mặc định trên TV hiển thị thẻ tối giản `layoutRemoteStandbyCard` (`tvRemoteStandbyCode`, `btnSyncRemoteSetupNow`),
 *       ẩn gọn 5 ô nhập thủ công vào `layoutManualLoginFields` (`android:visibility="gone"`).
 *     - `CentralServerClient` + `LanControlService` lưu sẵn cấu hình đẩy từ Web Tổng (`fromCentralServer = true`) không bị rớt
 *       kể cả khi kỹ thuật viên đang bật dở quyền trên TV, và hỗ trợ lệnh `"open_next_permission"`.
 *  3. PM Chấm công Paluzz v3.4.4 (`versionCode >= 30404`):
 *     - Mặc định trên TV hiển thị thẻ chờ cài từ xa tối giản (`showManualFormOnTv = false`, `triggerCentralSyncNow`).
 *     - `PaluzzCentralClient` lưu sẵn tài khoản đẩy từ Web Tổng trước khi bật đủ quyền (tự đăng nhập & quét LAN ngay khi bật xong),
 *       hỗ trợ `"open_next_permission"`, `"enter_kiosk"`, `"exit_kiosk"` và tự chuyển `Kiosk24x7Overlay` tối giản sau 20s trực ổn định.
 */

const assert = require('node:assert');
const fs = require('node:fs');
const http = require('node:http');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { spawn } = require('node:child_process');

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
        const buf = Buffer.concat(chunks);
        const text = buf.toString('utf8');
        let json = null;
        try { json = JSON.parse(text); } catch (_) {}
        resolve({ status: res.statusCode, headers: res.headers, buf, text, json });
      });
    });
    r.on('error', reject);
    r.on('timeout', () => r.destroy(new Error('timeout')));
    if (payload) r.write(payload);
    r.end();
  });
}

(async () => {
  console.log('=== E2E v5.8.9 + v3.4.4: MINIMAL ON-BOX ACTIONS & 100% REMOTE SETUP ARCHITECTURE ===');

  // ── 1. CMIS WEB TỔNG v5.8.9 BACKEND & DOM RUNTIME AUDIT ──
  console.log('[1/3] Auditing CMIS v5.8.9 Remote Permission Assist & Kiosk Commands...');
  const pkg = JSON.parse(fs.readFileSync(path.join(__env.SERVER_DIR, 'package.json'), 'utf8'));
  assert.ok(pkg.version >= '5.8.9', `package.json version (${pkg.version}) phải >= 5.8.9`);

  const serverSrc = fs.readFileSync(SERVER_JS, 'utf8');
  const devWsJs = fs.readFileSync(path.join(__env.SERVER_DIR, 'frontend/modules/02-device-workspace.js'), 'utf8');
  assert.ok(serverSrc.includes("open_next_permission:") && serverSrc.includes("uAct === 'open_next_permission'") && serverSrc.includes("enter_kiosk:"),
    'Server phải đăng ký đầy đủ lệnh từ xa open_next_permission và enter_kiosk');
  assert.ok(devWsJs.includes('btnUxRemoteOpenNextPerm') && devWsJs.includes('btnUxStripOpenNextPerm') && devWsJs.includes('btnUxStripEnterKiosk'),
    '02-device-workspace.js phải có nút Hoàn tất nốt quyền từ xa và Bật màn Trực Kiosk 24/7 tối giản');

  // Kiểm chứng Backend hàng đợi lệnh open_next_permission qua POST /api/admin/batch
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cmis-v589-'));
  const port = await findFreePort();
  const ADM_PW = 'ReleaseAdm_V589#2026';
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
    for (let i = 0; i < 120 && !ready; i++) {
      try { ready = (await httpReq(port, 'GET', '/api/health')).status === 200; } catch (_) {}
      if (!ready) await new Promise((r) => setTimeout(r, 100));
    }
    assert.ok(ready, 'Server v5.8.9 phải khởi động thành công');
    const tok = (await httpReq(port, 'POST', '/api/auth/login', { username: 'admin', password: ADM_PW })).json.token;

    const firstSync = await httpReq(port, 'POST', '/api/device/sync', {
      type: 'hello',
      deviceId: 'cr_min_box_01',
      deviceToken: 'tok_cr_min_box_01_secret',
      deviceCategory: 'TV_BOX',
      mac: 'AA:BB:89:00:00:01',
      status: {
        deviceName: 'Box Quẹt Thẻ Tối Giản',
        accessibilityKnown: true,
        accessibilityEnabled: true,
        systemHomeOsKnown: true,
        isDefaultHomeLauncher: false,
        allMandatoryPermissionsGranted: false,
        grantedMandatoryPermissions: 1,
        totalMandatoryPermissions: 5
      }
    });
    assert.strictEqual(firstSync.status, 200);
    const devTok = firstSync.json.deviceToken || 'tok_cr_min_box_01_secret';

    const batchRes = await httpReq(port, 'POST', '/api/admin/batch', {
      targets: ['cr_min_box_01'],
      operation: 'unified_action',
      unifiedAction: 'open_next_permission'
    }, tok);
    assert.strictEqual(batchRes.status, 200);
    assert.strictEqual(batchRes.json.ok, true);

    const syncPull = await httpReq(port, 'POST', '/api/device/sync', {
      type: 'hello',
      deviceId: 'cr_min_box_01',
      deviceToken: devTok,
      deviceCategory: 'TV_BOX',
      mac: 'AA:BB:89:00:00:01',
      status: { deviceName: 'Box Quẹt Thẻ Tối Giản', accessibilityEnabled: true }
    });
    assert.strictEqual(syncPull.status, 200);
    const cmds = syncPull.json.commands || [];
    assert.ok(cmds.some((c) => c.payload && c.payload.action === 'open_next_permission'),
      'Box phải nhận được lệnh open_next_permission từ Web Tổng');
  } finally {
    await new Promise((resolve) => {
      proc.once('exit', resolve);
      proc.kill('SIGTERM');
      setTimeout(() => { try { proc.kill('SIGKILL'); } catch (_) {} resolve(); }, 1500);
    });
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch (_) {}
  }

  // Kiểm chứng DOM Runtime: khi Trợ năng = false -> chỉ yêu cầu bật Trợ năng; khi Trợ năng = true & thiếu quyền còn lại -> hiện #btnUxRemoteOpenNextPerm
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
  const boxObj = {
    deviceId: 'pz-min-01', key: 'pz-min-01', seqNum: 1, shortId: '001', hwBoxId: 'TVB-MIN001',
    name: 'BOX-MINIMAL-01', deviceName: 'BOX-MINIMAL-01', deviceCategory: 'PALUZZ_BOX',
    online: true, wsConnected: true, status: 'warn',
    accessibilityKnown: true, accessibilityEnabled: false,
    systemHomeOsKnown: true, isDefaultHomeLauncher: false,
    allMandatoryPermissionsGranted: false,
    config: {}
  };
  adm.core.state.overview.devices.splice(0, adm.core.state.overview.devices.length, boxObj);
  adm.core.state.selectedDeviceId = 'pz-min-01';

  new vm.Script(bundles.js, { filename: 'cmis-ux-v589.js' }).runInContext(adm.sandbox);
  const ux = adm.sandbox.window.__CMIS_UX__;
  ux.navigate('devices', { devicesSubView: 'CONSOLE' });
  ux.modules.devices.onDeviceSelected(boxObj);
  adm.core.renderAll();
  for (let i = 0; i < 4; i++) await new Promise((r) => setImmediate(r));

  const guideBanner = adm.doc.getElementById('uxDevOnBoxSetupGuideBanner');
  assert.ok(guideBanner.innerHTML.includes('1 việc duy nhất') && !guideBanner.innerHTML.includes('btnUxRemoteOpenNextPerm'),
    'Khi chưa bật Trợ năng, banner phải nhấn mạnh chỉ cần 1 việc duy nhất trên Tivi là bật Trợ năng');

  boxObj.accessibilityEnabled = true;
  guideBanner._sig = '';
  ux.modules.devices.onDeviceSelected(boxObj);
  for (let i = 0; i < 4; i++) await new Promise((r) => setImmediate(r));
  assert.ok(guideBanner.innerHTML.includes('id="btnUxRemoteOpenNextPerm"'),
    'Ngay khi Trợ năng đã BẬT, phải hiện nút #btnUxRemoteOpenNextPerm để hoàn tất nốt quyền từ xa');
  console.log('   ✓ CMIS Web Tổng v5.8.9 Remote Permission Assist PASS');

  // ── 2 & 3. HỢP ĐỒNG XUYÊN REPO ANDROID (CARDREADER v3.4.4 & PALUZZ v3.4.4) ──
  if (__env.crossRepo('e2e-v589-minimal-onbox-remote-everything.js')) {
    console.log('[2/3] Auditing CardReader v3.4.4 Minimal Remote-Standby TV UI & Zero-Drop Remote Staging...');
    const crVer = fs.readFileSync(path.join(__env.CARDREADER_DIR, 'version.properties'), 'utf8');
    const crCode = Number((crVer.match(/VERSION_CODE=(\d+)/) || [])[1] || 0);
    assert.ok(crCode >= 30404, `CardReader VERSION_CODE (${crCode}) phải >= 30404 (v3.4.4)`);

    const crMainXml = fs.readFileSync(path.join(__env.CARDREADER_DIR, 'app/src/main/res/layout/activity_main.xml'), 'utf8');
    const crMainKt = fs.readFileSync(path.join(__env.CARDREADER_DIR, 'app/src/main/java/com/example/cardreader/MainActivity.kt'), 'utf8');
    const crLanSvc = fs.readFileSync(path.join(__env.CARDREADER_DIR, 'app/src/main/java/com/example/cardreader/LanControlService.kt'), 'utf8');
    const crCentral = fs.readFileSync(path.join(__env.CARDREADER_DIR, 'app/src/main/java/com/example/cardreader/lan/CentralServerClient.kt'), 'utf8');

    assert.ok(
      crMainXml.includes('id="@+id/layoutRemoteStandbyCard"') &&
      crMainXml.includes('id="@+id/btnSyncRemoteSetupNow"') &&
      crMainXml.includes('id="@+id/layoutManualLoginFields"') &&
      crMainKt.includes('syncRemoteStandbyVsManualUi'),
      'CardReader v3.4.4 phải mặc định hiển thị thẻ Chờ cài từ xa tối giản (layoutRemoteStandbyCard) và thu gọn form nhập tay (layoutManualLoginFields)'
    );
    assert.ok(
      crCentral.includes('fromCentralServer = true') &&
      crCentral.includes('"open_next_permission"') &&
      crLanSvc.includes('if (fromCentralServer && !permSnap.allMandatoryGranted)') &&
      crLanSvc.includes('"open_next_permission" ->'),
      'CardReader v3.4.4 phải lưu sẵn cấu hình từ xa không bị rớt khi đang bật quyền và hỗ trợ open_next_permission'
    );
    console.log('   ✓ CardReader v3.4.4 PASS');

    console.log('[3/3] Auditing Paluzz v3.4.4 Minimal Remote-Standby TV UI, Zero-Drop Staging & Auto-Kiosk 24/7...');
    const pzGradle = fs.readFileSync(path.join(__env.PALUZZ_DIR, 'app/build.gradle.kts'), 'utf8');
    const pzCode = Number((pzGradle.match(/versionCode\s*=\s*(\d+)/) || [])[1] || 0);
    assert.ok(pzCode >= 30404, `Paluzz versionCode (${pzCode}) phải >= 30404 (v3.4.4)`);

    const pzLoginKt = fs.readFileSync(path.join(__env.PALUZZ_DIR, 'app/src/main/java/com/edusing/chamcongtvbox/presentation/login/LoginScreen.kt'), 'utf8');
    const pzLoginVm = fs.readFileSync(path.join(__env.PALUZZ_DIR, 'app/src/main/java/com/edusing/chamcongtvbox/presentation/login/LoginViewModel.kt'), 'utf8');
    const pzCentral = fs.readFileSync(path.join(__env.PALUZZ_DIR, 'app/src/main/java/com/edusing/chamcongtvbox/service/central/PaluzzCentralClient.kt'), 'utf8');
    const pzShell = fs.readFileSync(path.join(__env.PALUZZ_DIR, 'app/src/main/java/com/edusing/chamcongtvbox/presentation/main/AppShellScaffold.kt'), 'utf8');

    assert.ok(
      pzLoginKt.includes('showManualFormOnTv') &&
      pzLoginKt.includes('Trên TV đã xong — Chờ cài từ xa qua Web Tổng') &&
      pzLoginVm.includes('fun triggerCentralSyncNow()'),
      'Paluzz v3.4.4 LoginScreen phải mặc định ở chế độ Chờ cài từ xa tối giản trên TV'
    );
    assert.ok(
      pzCentral.includes('if (!permsReadyNow && needLogin && effectivePass.isNotEmpty())') &&
      pzCentral.includes('"open_next_permission" ->') &&
      pzCentral.includes('"enter_kiosk" ->') &&
      pzShell.includes('kioskModeRequestFlow'),
      'Paluzz v3.4.4 phải lưu sẵn tài khoản từ xa trước khi bật đủ quyền, hỗ trợ open_next_permission và tự chuyển Kiosk 24/7 tối giản'
    );
    console.log('   ✓ Paluzz v3.4.4 PASS');
  }

  console.log('=== ALL v5.8.9 + v3.4.4 MINIMAL ON-BOX & REMOTE EVERYTHING E2E CHECKS PASSED ===');
})().catch((err) => {
  console.error('E2E v5.8.9 FAILED:', err);
  process.exit(1);
});
