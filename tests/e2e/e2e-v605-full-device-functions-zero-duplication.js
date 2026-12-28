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

function httpReq(port, method, urlPath, body, token) {
  return new Promise((resolve, reject) => {
    const payload = body !== undefined ? Buffer.from(JSON.stringify(body), 'utf8') : null;
    const headers = {};
    if (payload) {
      headers['Content-Type'] = 'application/json';
      headers['Content-Length'] = payload.length;
    }
    if (token) headers.Authorization = `Bearer ${token}`;
    const r = http.request({ hostname: '127.0.0.1', port, path: urlPath, method, headers, timeout: 8000 }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const buf = Buffer.concat(chunks);
        const text = buf.toString('utf8');
        let json = null;
        try { json = JSON.parse(text); } catch (_) {}
        resolve({ status: res.statusCode, headers: res.headers, text, json, buf });
      });
    });
    r.on('error', reject);
    if (payload) r.write(payload);
    r.end();
  });
}

async function startTempServer(dataDir) {
  const port = await findFreePort();
  const proc = spawn(process.execPath, [SERVER_JS], {
    cwd: __env.SERVER_DIR,
    env: {
      ...process.env,
      PORT: String(port),
      HOST: '127.0.0.1',
      DATA_DIR: dataDir,
      MONGODB_URI: 'off',
      ADMIN_USER: 'admin',
      ADMIN_PASSWORD: 'AdminTestPassword123!',
      CR_SKIP_AUTOSTART_TUNNEL: '1',
      CR_DISABLE_UDP_BEACON: '1',
      CR_DISABLE_MDNS: '1'
    },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  for (let i = 0; i < 40; i++) {
    try {
      const h = await httpReq(port, 'GET', '/api/health');
      if (h.status === 200 && h.json && h.json.ok) return { port, proc };
    } catch (_) {}
    await new Promise((r) => setTimeout(r, 120));
  }
  proc.kill('SIGTERM');
  throw new Error('Server failed to start in time');
}

(async () => {
  console.log('=== CMIS v6.0.5 E2E: Full Device Controls Visibility & Zero Cross-Screen Duplication ===');

  // 1. Static & Template Verification of 100% Device Control Functions + Anti-Duplication Guards
  const html = fs.readFileSync(INDEX_HTML, 'utf8');
  const coreJs = fs.readFileSync(CORE_JS, 'utf8');
  const uxCss = fs.readFileSync(UX_CSS, 'utf8');

  // CardReader (#tvBoxDetailSection) complete controls
  for (const marker of [
    'id="remoteNavigateUrlForm"',
    'id="remoteSimulateCardForm"',
    'data-dev-action="hard_reload"',
    'id="btnRemoteExportOfflineCsv"',
    'data-dev-action="clear_ram_soft"',
    'data-dev-action="reset_peripherals"',
    'data-dev-action="refresh_info"',
    'data-dev-action="open_accessibility"',
    'data-dev-action="set_system_home"',
    'data-dev-action="open_next_permission"',
    'id="btnTvHardRebootNow"',
    'data-rscroll="-360"',
    'data-rscroll="360"',
    'data-rzoom="90"',
    'data-rzoom="100"',
    'data-rzoom="115"',
    'class="ux-remote-pad-live"'
  ]) {
    assert.ok(html.includes(marker), `CardReader detail section missing function marker: ${marker}`);
  }

  // Paluzz (#chamCongDetailSection) complete controls
  for (const marker of [
    'id="ccAddTerminalForm"',
    'id="btnCcReadUsers"',
    'data-cc-mode="PALUZZ"',
    'data-cc-sys="push_pending"',
    'data-cc-sys="enter_kiosk"',
    'data-cc-sys="exit_kiosk"',
    'data-cc-sys="clear_ram_soft"',
    'data-cc-sys="refresh_info"',
    'data-cc-sys="open_accessibility"',
    'data-cc-sys="set_system_home"',
    'data-cc-sys="open_next_permission"',
    'id="btnCcHardRebootNow"'
  ]) {
    assert.ok(html.includes(marker), `Paluzz detail section missing function marker: ${marker}`);
  }

  // Verify closed .ux-remote-pad-fold <details> was replaced by always-visible .ux-remote-pad-live
  assert.ok(!html.includes('ux-remote-pad-fold'), 'Remote D-Pad & controls must NOT be hidden inside closed .ux-remote-pad-fold');

  // Verify Overview double-render guard & Table row quick action dropdown
  assert.ok(
    coreJs.includes('function renderCmisOverviewTab() {\n        if (window.__CMIS_UX__ && !window.__CMIS_UX_LEGACY__) return;'),
    'renderCmisOverviewTab must skip legacy duplicate Overview rendering when v4+ UX shell is active'
  );
  assert.ok(coreJs.includes('data-dtbl-qcmd='), 'Table view must expose quick remote actions dropdown (Tác vụ ▾)');
  assert.ok(coreJs.includes('fleetPerPage: 100'), 'Default fleetPerPage must be >= 100 so 100-device fleets display without hidden pages');

  // Verify CSS anti-clipping & route-scoped anti-duplication selectors
  for (const cssRule of [
    'html.cmis-ux-v4 .ux-tbl-fit:has(details.ux-drop[open])',
    'html.cmis-ux-v4[data-ux-route="devices"] #btnFleetSubModeAssign',
    'html.cmis-ux-v4[data-ux-route="map"] #uxMonitoringHeader [data-mon-view="wall"]',
    'html.cmis-ux-v4[data-ux-route="wall"] #uxMonitoringHeader .ux-subbar .ux-tabs',
    'html.cmis-ux-v4[data-ux-route="alerts"] #uxAlertsHeader [data-alerts-sub="commands"]',
    'html.cmis-ux-v4[data-ux-route="commands"] #uxAlertsHeader .ux-tabs',
    'html.cmis-ux-v4[data-ux-route="settings"] #uxSettingsHeader [data-settings-sub="users"]',
    'html.cmis-ux-v4[data-ux-route="users"] #uxSettingsHeader .ux-tabs',
    'html.cmis-ux-v4 #detHeaderCard > div:first-child'
  ]) {
    assert.ok(uxCss.includes(cssRule), `CSS missing anti-duplication / anti-clipping rule: ${cssRule}`);
  }
  console.log('[PASS] 1/3 Complete CardReader + Paluzz controls, anti-clipping CSS & Overview guard verified');

  // 2. DOM Runtime Verification: Route Transitions, Tab 3 Deduplication & Zero Stuck Subviews
  const { js } = buildBundles();
  const adm = createSandbox('?ui=v4', 'admin');
  new vm.Script(js, { filename: 'cmis-ux.js' }).runInContext(adm.sandbox);
  const UX = adm.sandbox.window.__CMIS_UX__;
  assert.strictEqual(UX.version, __env.EXPECTED_VERSION);

  // Overview: single header, collapsible fleet fold, zero duplicate + Setup Box in overview head
  UX.navigate('overview');
  await settle();
  const ovDeckHtml = adm.doc.getElementById('uxOverviewCommandDeck').innerHTML;
  assert.ok(ovDeckHtml.includes('id="uxOverviewFleetFold"'), 'Overview must render collapsible #uxOverviewFleetFold');
  assert.ok(!ovDeckHtml.includes('id="btnNocQuickSetup"'), 'Overview header must not duplicate Topbar + Setup Box button');

  // Route separation: assign <-> devices never gets stuck on ASSIGN!
  UX.navigate('assign');
  await settle();
  assert.strictEqual(UX.devicesSubView, 'ASSIGN');
  assert.strictEqual(adm.doc.documentElement.getAttribute('data-ux-route'), 'assign');
  assert.strictEqual(adm.doc.getElementById('main-tab-fleet').hidden, true, 'Assign route must hide #main-tab-fleet duplicate header');
  assert.strictEqual(adm.doc.getElementById('main-tab-assign').hidden, false);

  UX.navigate('devices');
  await settle();
  assert.strictEqual(UX.devicesSubView, 'CONSOLE', 'Clicking Quản lý thiết bị after Gán & Setup Box must return to CONSOLE');
  assert.strictEqual(adm.doc.documentElement.getAttribute('data-ux-route'), 'devices');
  assert.strictEqual(adm.doc.getElementById('main-tab-fleet').hidden, false);
  assert.strictEqual(adm.doc.getElementById('main-tab-assign').hidden, true);

  // Unified selected-device header (#uxDevQuickSummaryStrip) & Tab 3 deduplicated config + PIN + Factory Reset
  const stripHtml = adm.doc.getElementById('uxDevQuickSummaryStrip').innerHTML;
  assert.ok(stripHtml.includes('id="btnUxStripRebootModal"'), 'Unified device header must expose direct Reset action');
  assert.ok(stripHtml.includes('id="btnUxStripRenameUnit"'), 'Unified device header menu must expose quick rename/unit');
  adm.doc.querySelector('#cmisDevDetailTabs [data-dev-tab="config"]').click();
  await settle();
  const cfgHtml = adm.doc.getElementById('uxDevConfigPane').innerHTML;
  assert.ok(cfgHtml.includes('id="uxCfgNewPin"') && cfgHtml.includes('id="uxCfgWatchdog"'), 'Tab 3 must expose PIN & Watchdog config');
  assert.ok(cfgHtml.includes('id="btnUxCfgFactoryResetApp"'), 'Tab 3 must expose Factory Reset App config action');
  assert.ok(!cfgHtml.includes('id="uxCfgGateLocation"'), 'Tab 3 must not repeat duplicate Location input twice');

  // Route separation: users <-> settings, commands <-> alerts, wall <-> map
  UX.navigate('users');
  await settle();
  assert.strictEqual(adm.doc.documentElement.getAttribute('data-ux-route'), 'users');
  assert.ok(adm.doc.getElementById('uxSettingsHeader').innerHTML.includes('Người dùng &amp; Phân quyền') ||
            adm.doc.querySelector('#uxSettingsHeader h1').textContent.includes('Người dùng'));
  UX.navigate('settings');
  await settle();
  assert.notStrictEqual(UX.settingsSubTab, 'users', 'Clicking Cài đặt hệ thống after Người dùng must not stay stuck on users');
  assert.strictEqual(adm.doc.documentElement.getAttribute('data-ux-route'), 'settings');

  UX.navigate('commands');
  await settle();
  assert.strictEqual(adm.doc.documentElement.getAttribute('data-ux-route'), 'commands');
  UX.navigate('alerts');
  await settle();
  assert.strictEqual(UX.alertsSubTab, 'diagnostics');
  assert.strictEqual(adm.doc.documentElement.getAttribute('data-ux-route'), 'alerts');

  UX.navigate('wall');
  await settle();
  assert.strictEqual(adm.doc.documentElement.getAttribute('data-ux-route'), 'wall');
  UX.navigate('map');
  await settle();
  assert.strictEqual(UX.monitoringView, 'geo');
  assert.strictEqual(adm.doc.documentElement.getAttribute('data-ux-route'), 'map');
  console.log('[PASS] 2/3 Route separation, unified device header & Tab 3 deduplication verified in DOM runtime');

  // 3. Live HTTP Server Test: Newly Exposed Device Commands Execute End-to-End on Demo Sandbox (test/123456)
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cmis-e2e-v605-'));
  const srv = await startTempServer(tmpDir);
  try {
    const login = await httpReq(srv.port, 'POST', '/api/auth/login', { username: 'test', password: '123456' });
    assert.strictEqual(login.status, 200);
    const token = login.json.token;

    const ov = await httpReq(srv.port, 'GET', '/api/admin/overview', undefined, token);
    assert.strictEqual(ov.status, 200);
    const cardBox = ov.json.devices.find((d) => d.online && d.deviceCategory !== 'PALUZZ_BOX');
    const pzBox = ov.json.devices.find((d) => d.online && d.deviceCategory === 'PALUZZ_BOX');
    assert.ok(cardBox && pzBox, 'Demo sandbox must provide online CardReader & Paluzz boxes');

    // Execute remote card scan, custom URL navigate & hard_reload on CardReader
    const scanRes = await httpReq(srv.port, 'POST', `/api/admin/devices/${encodeURIComponent(cardBox.deviceId)}/command`, {
      commandType: 'action',
      payload: { action: 'card_scan', payload: { cardCode: '0099887766' } }
    }, token);
    assert.strictEqual(scanRes.status, 200);
    assert.strictEqual(scanRes.json.ok, true);

    const navRes = await httpReq(srv.port, 'POST', `/api/admin/devices/${encodeURIComponent(cardBox.deviceId)}/command`, {
      commandType: 'action',
      payload: { action: 'navigate', payload: { url: '/tin-hieu-toan-truong' } }
    }, token);
    assert.strictEqual(navRes.status, 200);
    assert.strictEqual(navRes.json.ok, true);

    const hardReloadRes = await httpReq(srv.port, 'POST', `/api/admin/devices/${encodeURIComponent(cardBox.deviceId)}/command`, {
      commandType: 'action',
      payload: { action: 'hard_reload', payload: {} }
    }, token);
    assert.strictEqual(hardReloadRes.status, 200);
    assert.strictEqual(hardReloadRes.json.ok, true);

    // Execute push_pending & enter_kiosk on Paluzz
    const pushRes = await httpReq(srv.port, 'POST', `/api/admin/devices/${encodeURIComponent(pzBox.deviceId)}/command`, {
      commandType: 'chamcong',
      payload: { action: 'push_pending', payload: {} }
    }, token);
    assert.strictEqual(pushRes.status, 200);
    assert.strictEqual(pushRes.json.ok, true);

    const kioskRes = await httpReq(srv.port, 'POST', `/api/admin/devices/${encodeURIComponent(pzBox.deviceId)}/command`, {
      commandType: 'chamcong',
      payload: { action: 'enter_kiosk', payload: {} }
    }, token);
    assert.strictEqual(kioskRes.status, 200);
    assert.strictEqual(kioskRes.json.ok, true);

    console.log('[PASS] 3/3 Live HTTP command execution (card_scan, navigate, hard_reload, push_pending, enter_kiosk) verified on 100-device sandbox');
  } finally {
    if (srv.proc.exitCode === null) {
      await new Promise((resolve) => {
        srv.proc.once('exit', resolve);
        try { srv.proc.kill('SIGTERM'); } catch (_) { resolve(); }
        setTimeout(resolve, 1500);
      });
    }
    fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 80 });
  }

  console.log('\nALL 3/3 CMIS v6.0.5 FULL DEVICE CONTROLS & ZERO DUPLICATION E2E CHECKS PASSED 100%!');
})().catch((err) => {
  console.error('[FAIL] e2e-v605 failed:', err && err.stack ? err.stack : err);
  process.exit(1);
});
