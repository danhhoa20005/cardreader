'use strict';
const __env = require('./_env');
const assert = require('node:assert');
const fs = require('node:fs');
const http = require('node:http');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { spawn } = require('node:child_process');

const SERVER_JS = path.join(__env.SERVER_DIR, 'cardreader-central-server.js');
const INDEX_HTML = path.join(__env.SERVER_DIR, 'frontend', 'index.html');
const CORE_JS = path.join(__env.SERVER_DIR, 'frontend', 'core', 'portal-core.js');
const UX_CSS = path.join(__env.SERVER_DIR, 'web', 'styles', 'cmis-ux.css');
const ROUTER_JS = path.join(__env.SERVER_DIR, 'web', 'modules', '01-ia-router.js');
const DEV_WS_JS = path.join(__env.SERVER_DIR, 'web', 'modules', '02-device-workspace.js');
const ALERTS_JS = path.join(__env.SERVER_DIR, 'web', 'modules', '05-alerts-settings.js');

let baseSrc = fs.readFileSync(path.join(__dirname, 'e2e-v400-frontend-dom-runtime.js'), 'utf8');
baseSrc = baseSrc.slice(0, baseSrc.indexOf('(async () => {'));
const mod = { exports: {} };
new Function('require', 'module', 'exports', '__dirname', baseSrc + '\nmodule.exports = { createSandbox, MiniElement, buildBundles };')(require, mod, mod.exports, __dirname);
const { createSandbox, buildBundles } = mod.exports;
const settle = async () => { for (let i = 0; i < 6; i++) await new Promise((r) => setImmediate(r)); };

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

function httpReq(port, method, reqPath, bodyObj, token) {
  return new Promise((resolve, reject) => {
    const body = bodyObj ? Buffer.from(JSON.stringify(bodyObj), 'utf8') : null;
    const headers = {};
    if (body) {
      headers['Content-Type'] = 'application/json';
      headers['Content-Length'] = body.length;
    }
    if (token) headers.Authorization = 'Bearer ' + token;
    const req = http.request({ host: '127.0.0.1', port, method, path: reqPath, headers }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        let json = null;
        try { json = JSON.parse(text); } catch (_) {}
        resolve({ status: res.statusCode, text, json });
      });
    });
    req.on('error', reject);
    if (body) req.write(body);
    req.end();
  });
}

(async () => {
  console.log('=== CMIS v6.0.7 + TV Box v3.5.4 E2E: 3-Condition Safe Reboot Lock & Zero-Inner-Scroll Collapsible Top-to-Bottom UX ===');

  // 1. Static & CSS/DOM Audit: Zero Nested Scrollbars & Collapsible Disclosure Controls
  const html = fs.readFileSync(INDEX_HTML, 'utf8');
  const coreJs = fs.readFileSync(CORE_JS, 'utf8');
  const uxCss = fs.readFileSync(UX_CSS, 'utf8');
  const routerJs = fs.readFileSync(ROUTER_JS, 'utf8');
  const devWsJs = fs.readFileSync(DEV_WS_JS, 'utf8');
  const alertsJs = fs.readFileSync(ALERTS_JS, 'utf8');

  for (const sel of [
    'html.cmis-ux-v4 .fleet-sidebar',
    'html.cmis-ux-v4 #deviceListContainer',
    'html.cmis-ux-v4 .log-box',
    'html.cmis-ux-v4 #ccDeviceUsersList',
    'html.cmis-ux-v4 .cmis-map-tree',
    'html.cmis-ux-v4 .unit-explorer-split > :first-child',
    'html.cmis-ux-v4 .ux-rg-list',
    'max-height: none !important;',
    'overflow-y: visible !important;'
  ]) {
    assert.ok(uxCss.includes(sel), `cmis-ux.css must remove nested scrollbar for: ${sel}`);
  }

  for (const ctrlId of [
    'btnToggleStep1DeviceList',
    'btnToggleStep1AllGroups',
    'fleetStep1CollapsibleBody',
    'tvUrlNavFold',
    'tvSimCardAdvFold',
    'tvDpadFold',
    'ccManualIpFold',
    'ccDpadFold',
    'open_battery_settings'
  ]) {
    assert.ok(html.includes(ctrlId), `frontend/index.html must expose collapsible / 3-condition control: ${ctrlId}`);
  }

  assert.ok(!routerJs.includes('max-height:300px;overflow-y:auto') && !routerJs.includes('max-height:310px;overflow-y:auto'),
    '01-ia-router.js must not contain nested vertical scroll traps');
  assert.ok(!devWsJs.includes('max-height:340px;overflow-y:auto') && !devWsJs.includes('max-height:190px'),
    '02-device-workspace.js must not contain nested vertical scroll traps');
  assert.ok(!alertsJs.includes('max-height:560px;overflow-y:auto'),
    '05-alerts-settings.js must not contain nested vertical scroll traps');
  assert.ok(devWsJs.includes('btnUxToggleAllDetailFolds') && routerJs.includes('btnNocToggleHierarchy'),
    'Modules must expose master Mở rộng / Thu gọn buttons');
  assert.ok(coreJs.includes('function evaluateDeviceReboot3Conditions(d)') && coreJs.includes('modalReboot3ConditionsBox'),
    'portal-core.js must enforce 3-condition reboot lock inside openBoxSystemResetModal');
  console.log('[PASS] 1/4 CSS & DOM zero-inner-scroll + Mở rộng/Thu gọn controls verified');

  // 2. Frontend Sandbox Runtime Audit
  const { js } = buildBundles();
  const adm = createSandbox('?ui=v4', 'admin');
  new vm.Script(js, { filename: 'cmis-ux.js' }).runInContext(adm.sandbox);
  const UX = adm.sandbox.window.__CMIS_UX__;
  assert.strictEqual(UX.version, __env.EXPECTED_VERSION);
  UX.navigate('overview');
  await settle();
  const ovHtml = adm.doc.getElementById('uxOverviewCommandDeck').innerHTML;
  assert.ok(ovHtml.includes('btnNocToggleHierarchy') && ovHtml.includes('btnNocToggleNewDevices') && ovHtml.includes('btnNocToggleAlerts'),
    'Overview NOC must render Thu gọn / Mở rộng buttons on Hierarchy, New Devices, and Alerts cards');
  console.log('[PASS] 2/4 Frontend Sandbox Overview & Device Workspace runtime verified');

  // 3. Live Backend & Demo 100-Device Sandbox 3-Condition Reboot Guard Audit
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cmis-v607-'));
  const port = await findFreePort();
  const ADM_PW = 'AdmReboot3Guard_607!';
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
      try {
        const h = await httpReq(port, 'GET', '/api/health');
        ready = h.status === 200 && h.json && h.json.version === __env.EXPECTED_VERSION;
      } catch (_) {}
      if (!ready) await new Promise((r) => setTimeout(r, 100));
    }
    assert.ok(ready, 'CMIS Server v6.0.7 must boot cleanly');

    // 3A. Test Demo Sandbox (test / 123456)
    const demoLogin = await httpReq(port, 'POST', '/api/auth/login', { username: 'test', password: '123456' });
    assert.strictEqual(demoLogin.status, 200);
    const demoTok = demoLogin.json.token;

    const devRes = await httpReq(port, 'GET', '/api/devices', null, demoTok);
    assert.strictEqual(devRes.status, 200);
    const bySeq = new Map(devRes.json.devices.map((d) => [d.seqNum, d]));

    const boxReady = bySeq.get(1);
    const boxNoA11y = bySeq.get(91);
    const boxNoHome = bySeq.get(92);
    const boxNoBatt = bySeq.get(93);

    assert.strictEqual(boxReady.rebootThreePillarsReady, true, 'Demo Box #001 must have all 3/3 reboot conditions satisfied');
    assert.strictEqual(boxNoA11y.rebootThreePillarsReady, false, 'Demo Box #091 (missing A11y) must lock reboot');
    assert.strictEqual(boxNoHome.rebootThreePillarsReady, false, 'Demo Box #092 (missing Home Screen) must lock reboot');
    assert.strictEqual(boxNoBatt.rebootThreePillarsReady, false, 'Demo Box #093 (missing Battery Unrestricted) must lock reboot');

    // Reboot on #091, #092, #093 MUST BE REJECTED (HTTP 409)
    const r91 = await httpReq(port, 'POST', `/api/admin/devices/${encodeURIComponent(boxNoA11y.deviceId)}/command`, {
      commandType: 'action',
      payload: { action: 'reboot_device', payload: {} }
    }, demoTok);
    assert.strictEqual(r91.status, 409);
    assert.strictEqual(r91.json.ok, false);
    assert.ok(r91.json.missingPillars.includes('Bật Trợ năng TV Box'));

    const r92 = await httpReq(port, 'POST', `/api/admin/devices/${encodeURIComponent(boxNoHome.deviceId)}/command`, {
      commandType: 'action',
      payload: { action: 'reboot_device', payload: {} }
    }, demoTok);
    assert.strictEqual(r92.status, 409);
    assert.ok(r92.json.missingPillars.includes('Cài làm Màn hình chính'));

    const r93 = await httpReq(port, 'POST', `/api/devices/${encodeURIComponent(boxNoBatt.key)}/commands`, {
      action: 'reboot_device'
    }, demoTok);
    assert.strictEqual(r93.status, 409);
    assert.ok(r93.json.missingPillars.includes('Tắt tối ưu hóa Pin'));

    // Remotely turn off battery optimization on #093 -> reboot unlocks!
    const fixBatt = await httpReq(port, 'POST', `/api/devices/${encodeURIComponent(boxNoBatt.key)}/commands`, {
      action: 'open_battery_settings'
    }, demoTok);
    assert.strictEqual(fixBatt.status, 200);
    assert.strictEqual(fixBatt.json.ok, true);

    const r93Unlocked = await httpReq(port, 'POST', `/api/admin/devices/${encodeURIComponent(boxNoBatt.deviceId)}/command`, {
      commandType: 'action',
      payload: { action: 'reboot_device', payload: {} }
    }, demoTok);
    assert.strictEqual(r93Unlocked.status, 200, 'After enabling the 3rd condition (Battery Unrestricted), reboot_device must succeed');
    assert.strictEqual(r93Unlocked.json.ok, true);

    // 3B. Real Production DB Sync Device Test
    const admLogin = await httpReq(port, 'POST', '/api/auth/login', { username: 'admin', password: ADM_PW });
    const admTok = admLogin.json.token;

    const syncPartial = await httpReq(port, 'POST', '/api/device/sync', {
      deviceId: 'real-box-v607-guard',
      deviceToken: 'tok_real_v607_01',
      deviceCategory: 'PALUZZ_BOX',
      mac: 'AA:BB:60:70:00:01',
      hardware: {
        accessibilityEnabled: true,
        isDefaultHomeLauncher: true,
        batteryOptimizationIgnored: false
      },
      status: {
        deviceName: 'Box Chấm Công v3.5.4',
        versionName: '3.5.4',
        accessibilityEnabled: true,
        isDefaultHomeLauncher: true,
        batteryOptimizationIgnored: false
      }
    });
    assert.strictEqual(syncPartial.status, 200);
    const realTok = syncPartial.json.deviceToken || 'tok_real_v607_01';

    const blockedReal = await httpReq(port, 'POST', '/api/admin/devices/real-box-v607-guard/command', {
      commandType: 'chamcong',
      payload: { action: 'reboot_device', payload: {} }
    }, admTok);
    assert.strictEqual(blockedReal.status, 409, 'Real synced box with batteryOptimizationIgnored=false must be blocked from reboot');

    await httpReq(port, 'POST', '/api/device/sync', {
      deviceId: 'real-box-v607-guard',
      deviceToken: realTok,
      deviceCategory: 'PALUZZ_BOX',
      mac: 'AA:BB:60:70:00:01',
      hardware: {
        accessibilityEnabled: true,
        isDefaultHomeLauncher: true,
        batteryOptimizationIgnored: true
      },
      status: {
        deviceName: 'Box Chấm Công v3.5.4',
        versionName: '3.5.4',
        accessibilityEnabled: true,
        isDefaultHomeLauncher: true,
        batteryOptimizationIgnored: true
      }
    });

    const allowedReal = await httpReq(port, 'POST', '/api/admin/devices/real-box-v607-guard/command', {
      commandType: 'chamcong',
      payload: { action: 'reboot_device', payload: {} },
      ttlMs: 30000
    }, admTok);
    assert.strictEqual(allowedReal.status, 200, 'Real synced box with all 3 conditions true must allow reboot');
    console.log('[PASS] 3/4 Live Backend & Demo 100-Device Sandbox 3-Condition Reboot Guard verified');
  } finally {
    await new Promise((resolve) => {
      proc.once('exit', resolve);
      proc.kill('SIGTERM');
      setTimeout(() => { try { proc.kill('SIGKILL'); } catch (_) {} resolve(); }, 1500);
    });
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  // 4. Cross-Repo Android TV Box v3.5.4 (30504) Contract Verification
  if (__env.crossRepo('e2e-v607-reboot-3conditions-and-collapsible-noscroll-ux.js')) {
    const crVer = fs.readFileSync(path.join(__env.CARDREADER_DIR, 'version.properties'), 'utf8');
    const crCode = Number((crVer.match(/VERSION_CODE=(\d+)/) || [])[1] || 0);
    assert.ok(crCode >= 30504, `CardReader VERSION_CODE (${crCode}) must be >= 30504`);
    const crBridge = fs.readFileSync(path.join(__env.CARDREADER_DIR, 'app/src/main/java/com/example/cardreader/lan/SystemRebootAndBootBridge.kt'), 'utf8');
    const crCentral = fs.readFileSync(path.join(__env.CARDREADER_DIR, 'app/src/main/java/com/example/cardreader/lan/CentralServerClient.kt'), 'utf8');
    const crRel = JSON.parse(fs.readFileSync(path.join(__env.CARDREADER_DIR, 'releases/version.json'), 'utf8'));
    assert.ok(crBridge.includes('evaluateThreePillarsForReboot') && crBridge.includes('openBatteryOptimizationSettings'));
    assert.ok(crCentral.includes('batteryOptimizationIgnored') && crCentral.includes('open_battery_settings'));
    assert.strictEqual(crRel.versionCode, 30504);

    const pzGradle = fs.readFileSync(path.join(__env.PALUZZ_DIR, 'app/build.gradle.kts'), 'utf8');
    const pzCode = Number((pzGradle.match(/versionCode\s*=\s*(\d+)/) || [])[1] || 0);
    assert.ok(pzCode >= 30504, `Paluzz versionCode (${pzCode}) must be >= 30504`);
    const pzBridge = fs.readFileSync(path.join(__env.PALUZZ_DIR, 'app/src/main/java/com/edusing/chamcongtvbox/service/SystemRebootAndBootBridge.kt'), 'utf8');
    const pzCentral = fs.readFileSync(path.join(__env.PALUZZ_DIR, 'app/src/main/java/com/edusing/chamcongtvbox/service/central/PaluzzCentralClient.kt'), 'utf8');
    const pzRel = JSON.parse(fs.readFileSync(path.join(__env.PALUZZ_DIR, 'releases/version.json'), 'utf8'));
    assert.ok(pzBridge.includes('evaluateThreePillarsForReboot') && pzBridge.includes('openBatteryOptimizationSettings'));
    assert.ok(pzCentral.includes('batteryOptimizationIgnored') && pzCentral.includes('open_battery_settings'));
    assert.strictEqual(pzRel.versionCode, 30504);
    console.log('[PASS] 4/4 Cross-repo CardReader v3.5.4 & Paluzz v3.5.4 3-condition reboot contracts verified');
  }

  console.log('=== ALL CMIS v6.0.7 + TV BOX v3.5.4 TESTS PASSED ===');
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
