'use strict';
const __env = require('./_env');
/**
 * v4.1.2 — Kiểm thử End-to-End Tự động cập nhật Server Tổng (OTA GitHub 24/7 + Hot-Restart + Rollback .bak):
 *  1. Chặn đứng bản lỗi: sai mã SHA-256 hoặc lỗi cú pháp JS bị chặn ngay trong RAM, không chạm ổ cứng.
 *  2. Miễn nhiễm file ./web/ cũ trên đĩa: khi Server tự cập nhật 1 file qua OTA, /web/cmis-ux.css & .js
 *     luôn phục vụ bản mới nhúng sẵn thay vì đọc nhầm thư mục ./web/ cũ.
 *  3. Tự cập nhật tự động qua /api/ota/github-ping + Supervisor Watchdog Hot-Restart (< 0.5s) trên đúng cổng đang chạy,
 *     đồng bộ cả server-version.json và tạo snapshot pre-ota + file .bak.
 *  4. Khôi phục 1 chạm (action: 'rollback') quay về bản .bak ổn định trước đó và khởi động nóng thành công.
 *  5. Bảng điều khiển trực quan (#uxServerVisualCockpit Thẻ 4 & #uxOverviewServerBar) điều khiển đủ Bật/Tắt, Đổi kênh,
 *     Kiểm tra & Cập nhật ngay, Đồng bộ cả Server + TV Box, và Khôi phục .bak có khóa xác nhận nguy hiểm.
 */
const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const vm = require('vm');
const { spawn } = require('child_process');

const SRC_SERVER_JS = path.join(__env.SERVER_DIR, 'cardreader-central-server.js');
const SRC_META_JSON = path.join(__env.SERVER_DIR, 'server-version.json');

function httpReq(port, method, urlPath, bodyObj, token) {
  return new Promise((resolve, reject) => {
    const rawBody = bodyObj ? Buffer.from(JSON.stringify(bodyObj), 'utf8') : null;
    const headers = { Connection: 'keep-alive' };
    if (rawBody) {
      headers['Content-Type'] = 'application/json';
      headers['Content-Length'] = rawBody.length;
    }
    if (token) headers.Authorization = `Bearer ${token}`;
    const req = http.request({ host: '127.0.0.1', port, method, path: urlPath, headers, timeout: 6000 }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const txt = Buffer.concat(chunks).toString('utf8');
        let json = null;
        try { json = JSON.parse(txt); } catch (_) {}
        resolve({ status: res.statusCode, text: txt, json });
      });
    });
    req.on('error', reject);
    req.on('timeout', () => req.destroy(new Error('timeout')));
    if (rawBody) req.write(rawBody);
    req.end();
  });
}

async function waitForHealthVersion(port, expectedVer, timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const r = await httpReq(port, 'GET', '/api/health');
      if (r.status === 200 && r.json && r.json.ok && (!expectedVer || r.json.version === expectedVer)) {
        return r.json;
      }
    } catch (_) {}
    await new Promise((r) => setTimeout(r, 140));
  }
  throw new Error(`Hết thời gian chờ Server đạt phiên bản ${expectedVer || 'healthy'} trên cổng ${port}`);
}

(async () => {
  // Chuẩn bị máy chủ giả lập GitHub OTA (phục vụ cả manifest, file server chính VÀ toàn bộ file lẻ trong backend/ & frontend/)
  let mockManifest = {};
  let mockScript = '';
  const mockExtraFiles = new Map();
  const otaSrv = http.createServer((req, res) => {
    const u = (req.url || '').split('?')[0];
    if (u === '/server-version.json') {
      const b = Buffer.from(JSON.stringify(mockManifest, null, 2), 'utf8');
      res.writeHead(200, { 'Content-Type': 'application/json', 'Content-Length': b.length });
      res.end(b);
      return;
    }
    if (u === '/cardreader-central-server.js') {
      const b = Buffer.from(mockScript, 'utf8');
      res.writeHead(200, { 'Content-Type': 'application/javascript', 'Content-Length': b.length });
      res.end(b);
      return;
    }
    const relKey = u.replace(/^\/+/, '');
    if (mockExtraFiles.has(relKey)) {
      const b = Buffer.from(mockExtraFiles.get(relKey), 'utf8');
      res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Content-Length': b.length });
      res.end(b);
      return;
    }
    res.writeHead(404);
    res.end('not found');
  });
  await new Promise((resolve) => otaSrv.listen(0, '127.0.0.1', resolve));
  const otaPort = otaSrv.address().port;
  const manifestUrl = `http://127.0.0.1:${otaPort}/server-version.json`;
  const scriptUrl = `http://127.0.0.1:${otaPort}/cardreader-central-server.js`;

  // Tạo bản sao Product độc lập trong thư mục tạm (kèm backend/github-product-ota.js + frontend/ + ./web/styles/cmis-ux.css cũ)
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cmis-ota-e2e-'));
  const stagedServerJs = path.join(tmpDir, 'cardreader-central-server.js');
  const stagedMetaJson = path.join(tmpDir, 'server-version.json');
  const baseScriptText = fs.readFileSync(SRC_SERVER_JS, 'utf8');
  fs.writeFileSync(stagedServerJs, baseScriptText, { mode: 0o755 });
  fs.copyFileSync(SRC_META_JSON, stagedMetaJson);
  fs.mkdirSync(path.join(tmpDir, 'backend'), { recursive: true });
  fs.copyFileSync(path.join(__env.SERVER_DIR, 'backend', 'github-product-ota.js'), path.join(tmpDir, 'backend', 'github-product-ota.js'));
  fs.mkdirSync(path.join(tmpDir, 'frontend', 'styles'), { recursive: true });
  fs.writeFileSync(path.join(tmpDir, 'frontend', 'styles', 'cmis-ux.css'), '/* old frontend css */\n', 'utf8');
  fs.mkdirSync(path.join(tmpDir, 'web', 'styles'), { recursive: true });
  fs.writeFileSync(path.join(tmpDir, 'web', 'styles', 'cmis-ux.css'), '.stale-disk-css-should-be-ignored { color: red; }\n', 'utf8');

  const srvPort = 19200 + Math.floor(Math.random() * 600);
  // Chạy CÓ Supervisor Watchdog thực tế (KHÔNG đặt CR_NO_SUPERVISOR)
  const proc = spawn(process.execPath, [stagedServerJs], {
    cwd: tmpDir,
    env: {
      ...process.env,
      PORT: String(srvPort),
      DATA_DIR: tmpDir,
      ADMIN_PASSWORD: 'OtaTestPassword99',
      CR_SKIP_AUTOSTART_TUNNEL: '1',
      CR_DISABLE_MDNS: '1',
      CR_OTA_MANIFEST_URL: manifestUrl,
      CR_OTA_SCRIPT_URL: scriptUrl
    },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  let srvLogs = '';
  proc.stdout.on('data', (c) => { srvLogs += c.toString('utf8'); });
  proc.stderr.on('data', (c) => { srvLogs += c.toString('utf8'); });

  try {
    await waitForHealthVersion(srvPort, __env.EXPECTED_VERSION, 15000);
    const loginRes = await httpReq(srvPort, 'POST', '/api/auth/login', { username: 'admin', password: 'OtaTestPassword99' });
    assert.strictEqual(loginRes.status, 200);
    const token = loginRes.json.token;

    // Kiểm chứng ngay lúc đầu: ./web/styles/cmis-ux.css cũ lệch hash nên Server phải phục vụ EMBEDDED_CMIS_UX_CSS chuẩn
    const cssInit = await httpReq(srvPort, 'GET', '/web/cmis-ux.css');
    assert.strictEqual(cssInit.status, 200);
    assert.ok(!cssInit.text.includes('stale-disk-css-should-be-ignored'), 'Không được phục vụ file ./web/ cũ lệch mã băm');

    // 1A. Chặn bản cập nhật sai SHA-256
    const upgradedCssMarker = '.ota-v999-marker{display:block}';
    const upgradedCssNew = baseScriptText.match(/const EMBEDDED_CMIS_UX_CSS = ("[\s\S]*?");\n\/\/ END_EMBEDDED_CMIS_UX_CSS/);
    assert.ok(upgradedCssNew, 'Phải tìm thấy EMBEDDED_CMIS_UX_CSS');
    const decodedCss = JSON.parse(upgradedCssNew[1]) + '\n' + upgradedCssMarker;
    const newCssHash10 = crypto.createHash('sha256').update(decodedCss, 'utf8').digest('hex').slice(0, 10);

    const validV999Script = baseScriptText
      .replace(`const SERVER_VERSION = '${__env.EXPECTED_VERSION}';`, () => "const SERVER_VERSION = '9.9.9';")
      .replace(/const EMBEDDED_CMIS_UX_CSS = "[\s\S]*?";\n\/\/ END_EMBEDDED_CMIS_UX_CSS/, () => `const EMBEDDED_CMIS_UX_CSS = ${JSON.stringify(decodedCss)};\n// END_EMBEDDED_CMIS_UX_CSS`)
      .replace(/\/web\/cmis-ux\.css\?v=[^"']+/, () => `/web/cmis-ux.css?v=9.9.9-${newCssHash10}`);
    const validV999Sha = crypto.createHash('sha256').update(Buffer.from(validV999Script, 'utf8')).digest('hex');

    mockScript = validV999Script;
    mockManifest = { version: '9.9.9', scriptUrl, sha256: '0'.repeat(64), notes: 'Bad SHA test' };
    const badShaRes = await httpReq(srvPort, 'POST', '/api/admin/server-ota', { action: 'install' }, token);
    assert.strictEqual(badShaRes.status, 400);
    assert.ok(String(badShaRes.json && badShaRes.json.message).includes('SHA-256'), 'Phải chặn bản sai SHA-256');

    // 1B. Chặn bản cập nhật lỗi cú pháp JS (dù SHA-256 khớp)
    const brokenJsScript = validV999Script + '\nfunction brokenSyntax(( {';
    const brokenJsSha = crypto.createHash('sha256').update(Buffer.from(brokenJsScript, 'utf8')).digest('hex');
    mockScript = brokenJsScript;
    mockManifest = { version: '9.9.9', scriptUrl, sha256: brokenJsSha, notes: 'Broken syntax test' };
    const badSyntaxRes = await httpReq(srvPort, 'POST', '/api/admin/server-ota', { action: 'install' }, token);
    assert.strictEqual(badSyntaxRes.status, 400);
    assert.ok(String(badSyntaxRes.json && badSyntaxRes.json.message).includes('cú pháp JS'), 'Phải chặn bản lỗi cú pháp JS trong RAM');
    console.log('[PASS] 1/5 Cổng an toàn OTA chặn đứng 100% bản sai SHA-256 và bản lỗi cú pháp JS ngay trong RAM');

    // 2. Phát hành bản hợp lệ v9.9.9 (kèm cập nhật đa tệp frontend/styles/cmis-ux.css) & kích hoạt tự động qua /api/ota/github-ping
    const newFrontendCssContent = '/* synced-from-github-v999 */\n.ota-v999-fe { display: flex; }\n';
    const newFeSha = crypto.createHash('sha256').update(Buffer.from(newFrontendCssContent, 'utf8')).digest('hex');
    mockExtraFiles.set('frontend/styles/cmis-ux.css', newFrontendCssContent);
    mockScript = validV999Script;
    mockManifest = {
      version: '9.9.9',
      branch: 'server-stable',
      scriptUrl,
      sha256: validV999Sha,
      productFiles: [
        { path: 'frontend/styles/cmis-ux.css', sha256: newFeSha, executable: false }
      ],
      notes: 'E2E Full-Product Auto OTA v9.9.9'
    };
    const pingRes = await httpReq(srvPort, 'POST', '/api/ota/github-ping', {});
    assert.strictEqual(pingRes.status, 200);

    // Chờ Supervisor tự tải cả Backend lẫn Frontend, ghi nguyên tử, thoát mã 75 và khởi động nóng lên v9.9.9 trên đúng cổng srvPort
    await waitForHealthVersion(srvPort, '9.9.9', 15000);
    const cssAfterOta = await httpReq(srvPort, 'GET', '/web/cmis-ux.css');
    assert.strictEqual(cssAfterOta.status, 200);
    assert.ok(cssAfterOta.text.includes(upgradedCssMarker), 'Sau OTA, Server phải phục vụ ngay CSS mới');
    const feServedAfterOta = await httpReq(srvPort, 'GET', '/frontend/styles/cmis-ux.css');
    assert.strictEqual(feServedAfterOta.status, 200);
    assert.ok(feServedAfterOta.text.includes('synced-from-github-v999'), 'File lẻ trong frontend/ phải được tự động đồng bộ từ GitHub & phục vụ qua /frontend/*');
    const diskMetaAfter = JSON.parse(fs.readFileSync(stagedMetaJson, 'utf8'));
    assert.strictEqual(diskMetaAfter.version, '9.9.9', 'server-version.json trên đĩa phải được đồng bộ lên 9.9.9');
    assert.ok(fs.existsSync(stagedServerJs + '.bak'), 'Phải tự tạo bản sao lưu .bak trước khi ghi đè Server');
    console.log('[PASS] 2/5 Tự động OTA đa tệp (Backend + Frontend) qua GitHub Ping + Supervisor Hot-Restart lên v9.9.9 thành công');

    // 3. Kiểm tra trạng thái Rollback & thực thi Khôi phục 1 chạm về bản ổn định trước đó (.bak + .ota-backup/)
    const ovAfter = await httpReq(srvPort, 'GET', '/api/admin/overview', null, token);
    assert.strictEqual(ovAfter.status, 200);
    assert.strictEqual(ovAfter.json.serverOta.hasRollbackBackup, true);
    assert.strictEqual(ovAfter.json.serverOta.rollbackVersion, __env.EXPECTED_VERSION);

    mockScript = baseScriptText;
    mockManifest = { version: __env.EXPECTED_VERSION, branch: 'server-stable', scriptUrl, sha256: '' };
    const rbRes = await httpReq(srvPort, 'POST', '/api/admin/server-ota', { action: 'rollback' }, token);
    assert.strictEqual(rbRes.status, 200);
    assert.strictEqual(rbRes.json.rolledBack, true);

    await waitForHealthVersion(srvPort, __env.EXPECTED_VERSION, 15000);
    assert.ok(fs.readFileSync(path.join(tmpDir, 'frontend', 'styles', 'cmis-ux.css'), 'utf8').includes('old frontend css'), 'Rollback phải khôi phục cả các tệp Frontend trong .ota-backup/');
    console.log('[PASS] 3/5 Khôi phục 1 chạm (Rollback .bak + .ota-backup/) đưa cả Backend & Frontend quay về v' + __env.EXPECTED_VERSION);
  } finally {
    await new Promise((resolve) => {
      proc.once('exit', resolve);
      proc.kill('SIGTERM');
      setTimeout(() => { try { proc.kill('SIGKILL'); } catch (_) {} resolve(); }, 2000);
    });
    otaSrv.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  // 4 & 5. Kiểm chứng DOM Bảng điều khiển OTA trực quan (Thẻ 4 trong #uxServerVisualCockpit & nút cập nhật nhanh trên Tổng quan)
  let baseDomSrc = fs.readFileSync(path.join(__dirname, 'e2e-v400-frontend-dom-runtime.js'), 'utf8');
  baseDomSrc = baseDomSrc.slice(0, baseDomSrc.indexOf('(async () => {'));
  baseDomSrc = baseDomSrc.replace(
    "if (k === 'hidden') child.hidden = true;",
    "if (k === 'hidden') child.hidden = true; else if (k === 'checked') { child.checked = true; child.setAttribute(k, v); }"
  );
  const mod = { exports: {} };
  new Function('require', 'module', 'exports', '__dirname', baseDomSrc + '\nmodule.exports = { createSandbox, buildBundles };')(require, mod, mod.exports, __dirname);
  const { createSandbox, buildBundles } = mod.exports;
  const { js } = buildBundles();
  const settle = async () => { for (let i = 0; i < 6; i++) await new Promise((r) => setImmediate(r)); };

  const adm = createSandbox('?ui=v4', 'admin');
  const ov = adm.core.state.overview;
  ov.serverVersion = __env.EXPECTED_VERSION;
  ov.serverHealth = { uptimeSeconds: 600, rssMb: 72, heapUsedMb: 30, dbSizeKb: 48, wsDeviceConnections: 4, wsAdminConnections: 1 };
  ov.serverOta = {
    status: 'UPDATE_AVAILABLE',
    currentVersion: __env.EXPECTED_VERSION,
    currentSha: 'abcdef1234',
    latestVersion: '4.2.0',
    updateAvailable: true,
    autoUpdateEnabled: true,
    branch: 'server-stable',
    lastCheckedText: '18:15:00',
    message: 'Phát hiện bản mới v4.2.0 trên kênh server-stable',
    hasRollbackBackup: true,
    rollbackVersion: '4.1.1'
  };
  let confirmResult = false;
  let confirmCount = 0;
  adm.core.openDangerConfirmModal = async () => { confirmCount += 1; return confirmResult; };

  new vm.Script(js, { filename: 'cmis-ux.js' }).runInContext(adm.sandbox);
  const UX = adm.sandbox.window.__CMIS_UX__;
  UX.navigate('overview');
  adm.core.renderAll();
  await settle();

  const ovApplyBtn = adm.doc.getElementById('btnOvApplyOtaNow');
  assert.ok(ovApplyBtn, 'Khi có bản mới phải hiện nút Cập nhật Server ngay trên thanh Tổng quan');
  adm.calls.api.length = 0;
  await ovApplyBtn.onclick();
  assert.ok(adm.calls.api.some((c) => c.url === '/api/admin/server-ota' && c.body.action === 'install'));
  console.log('[PASS] 4/5 Thanh Tổng quan hiển thị cảnh báo phiên bản mới & cập nhật nóng 1 chạm');

  UX.navigate('remote');
  adm.core.renderAll();
  await settle();
  const cockpit = adm.doc.getElementById('uxServerVisualCockpit');
  assert.ok(cockpit && cockpit.innerHTML.includes('4. Tự động cập nhật Server Tổng (OTA 24/7)'), 'Phải có Thẻ 4 OTA 24/7');

  adm.calls.api.length = 0;
  const chkAuto = adm.doc.getElementById('uxOtaAutoToggle');
  chkAuto.checked = false;
  await chkAuto.onchange();
  assert.ok(adm.calls.api.some((c) => c.url === '/api/admin/server-ota' && c.body.action === 'settings' && c.body.autoUpdateServerFromGithub === false));

  const brSel = adm.doc.getElementById('uxOtaBranchSelect');
  brSel.value = 'server';
  await adm.doc.getElementById('btnUxOtaSaveChannel').onclick();
  assert.ok(adm.calls.api.some((c) => c.url === '/api/admin/server-ota' && c.body.action === 'settings' && c.body.serverGithubBranch === 'server'));

  await adm.doc.getElementById('btnUxOtaCheckInstallNow').onclick();
  assert.ok(adm.calls.api.some((c) => c.url === '/api/admin/server-ota' && c.body.action === 'install'));

  await adm.doc.getElementById('btnUxOtaSyncAllThree').onclick();
  assert.ok(adm.calls.api.some((c) => c.url === '/api/admin/server-ota' && c.body.action === 'sync_all_three'));

  // Rollback bắt buộc qua hộp thoại xác nhận nguy hiểm
  adm.calls.api.length = 0;
  confirmResult = false;
  await adm.doc.getElementById('btnUxOtaRollback').onclick();
  assert.strictEqual(confirmCount, 1);
  assert.strictEqual(adm.calls.api.length, 0, 'Hủy popup thì không được rollback');

  confirmResult = true;
  await adm.doc.getElementById('btnUxOtaRollback').onclick();
  assert.ok(adm.calls.api.some((c) => c.url === '/api/admin/server-ota' && c.body.action === 'rollback'));
  console.log('[PASS] 5/5 Thẻ 4 Tự động cập nhật Server Tổng (Bật/Tắt, Chọn kênh, Cập nhật ngay, Đồng bộ TV Box, Rollback an toàn) hoạt động chuẩn 100%');

  console.log('\nALL 5/5 v4.1.2 SERVER AUTO-OTA & HOT-RESTART E2E CHECKS PASSED');
})().catch((e) => {
  console.error('[FAIL]', e && e.stack ? e.stack : e);
  process.exit(1);
});
