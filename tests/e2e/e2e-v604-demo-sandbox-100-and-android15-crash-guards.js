'use strict';
const __env = require('./_env');
const assert = require('node:assert');
const fs = require('node:fs');
const http = require('node:http');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');

const SERVER_JS = path.join(__env.SERVER_DIR, 'cardreader-central-server.js');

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

async function startTempServer(dataDir, adminPass) {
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
      ADMIN_PASSWORD: adminPass,
      CR_SKIP_AUTOSTART_TUNNEL: '1',
      CR_DISABLE_UDP_BEACON: '1',
      CR_DISABLE_MDNS: '1'
    },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  for (let i = 0; i < 60; i++) {
    try {
      const h = await httpReq(port, 'GET', '/api/health');
      if (h.status === 200 && h.json && h.json.ok) {
        return {
          port,
          stop: () => new Promise((res) => {
            proc.once('exit', () => res());
            proc.kill('SIGTERM');
            setTimeout(() => { try { proc.kill('SIGKILL'); } catch (_) {} res(); }, 1500);
          })
        };
      }
    } catch (_) {}
    await new Promise((r) => setTimeout(r, 120));
  }
  proc.kill('SIGKILL');
  throw new Error('Server did not start in time');
}

(async () => {
  console.log('=== E2E v6.0.4 + v3.5.3: 100-Device Demo Sandbox (test/123456) & Android 12-15 Crash Guards ===');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cmis-e2e-v604-'));
  const ADMIN_PASS = 'AdminStrong#2026';
  const srv = await startTempServer(tmpDir, ADMIN_PASS);
  try {
    // 1. Đăng nhập tài khoản test / 123456
    const demoLogin = await httpReq(srv.port, 'POST', '/api/auth/login', { username: 'test', password: '123456' });
    assert.strictEqual(demoLogin.status, 200, 'Tài khoản test / 123456 phải đăng nhập thành công ngay');
    assert.strictEqual(demoLogin.json.ok, true);
    assert.strictEqual(demoLogin.json.user.demoSandbox, true);
    assert.strictEqual(demoLogin.json.mustRequire2faSetup, false);
    assert.strictEqual(demoLogin.json.mustChangeDefaultPassword, false);
    const demoTok = demoLogin.json.token;

    // 2. Kiểm tra đủ 100 máy, 4 vùng, 8 tỉnh, 20 xã, 28 trường, 36 phân hiệu có GPS
    const ovRes = await httpReq(srv.port, 'GET', '/api/admin/overview', undefined, demoTok);
    assert.strictEqual(ovRes.status, 200);
    const ov = ovRes.json;
    assert.strictEqual(ov.devices.length, 100, `Phải có đúng 100 máy TV Box demo (nhận được ${ov.devices.length})`);
    const crCount = ov.devices.filter((d) => d.deviceCategory === 'TV_BOX').length;
    const pzCount = ov.devices.filter((d) => d.deviceCategory === 'PALUZZ_BOX').length;
    assert.strictEqual(crCount, 60, 'Phải có 60 máy CardReader Quẹt thẻ');
    assert.strictEqual(pzCount, 40, 'Phải có 40 máy Paluzz Chấm công');
    assert.strictEqual(ov.cmisUnits.zones.length, 4, 'Phải có 4 Vùng quản lý');
    assert.strictEqual(ov.cmisUnits.provinces.length, 8, 'Phải có 8 Tỉnh/Thành phố');
    assert.strictEqual(ov.cmisUnits.schools.length, 28, 'Phải có 28 Trường học');
    assert.strictEqual(ov.cmisUnits.branches.length, 36, 'Phải có 36 Phân hiệu');
    assert.ok(ov.cmisUnits.branches.every((b) => b.hasExactGps), 'Toàn bộ 36 phân hiệu Demo phải có tọa độ GPS chuẩn');
    assert.strictEqual(ov.cmisPendingAssignCount, 5, 'Phải có 5 máy mới chờ Setup');
    assert.ok(ov.cmisAlerts.length >= 10, 'Phải có đầy đủ cảnh báo sự cố thực tế để kiểm thử');

    // 3. Kiểm tra lịch sử IP Box / IP Switch trên máy Offline & Ảnh màn hình trực tiếp trên máy Online
    const offlineBox = ov.devices.find((d) => !d.online && !d.maintenance);
    assert.ok(offlineBox, 'Phải có máy Offline mô phỏng mất mạng');
    const histRes = await httpReq(srv.port, 'GET', `/api/devices/${encodeURIComponent(offlineBox.key)}/connection-history`, undefined, demoTok);
    assert.strictEqual(histRes.status, 200);
    assert.ok(histRes.json.lastDisconnectSnapshot && histRes.json.lastDisconnectSnapshot.boxIp && histRes.json.lastDisconnectSnapshot.switchIp);

    const onlineBox = ov.devices.find((d) => d.online && d.status === 'ok');
    assert.ok(onlineBox && onlineBox.hasScreenshot, 'Máy Online Demo phải báo hasScreenshot = true');
    const shotRes = await httpReq(srv.port, 'GET', `/api/devices/${encodeURIComponent(onlineBox.key)}/screenshot?single=1`, undefined, demoTok);
    assert.strictEqual(shotRes.status, 200);
    assert.ok(String(shotRes.headers['content-type'] || '').includes('image/svg+xml'));
    assert.ok(shotRes.text.includes('CMIS DEMO SANDBOX'));

    // 4. Kiểm tra điều khiển tương tác (xả thẻ ngoại tuyến & cập nhật OTA & gán máy mới)
    const pendingCardsBox = ov.devices.find((d) => (d.offlinePendingCards || 0) > 0 || (d.pendingCheckInCount || 0) > 0);
    assert.ok(pendingCardsBox, 'Phải có máy đang tồn thẻ ngoại tuyến');
    const syncCmd = await httpReq(srv.port, 'POST', `/api/devices/${encodeURIComponent(pendingCardsBox.key)}/commands`, { action: 'sync_offline_now' }, demoTok);
    assert.strictEqual(syncCmd.status, 200);
    assert.strictEqual(syncCmd.json.ok, true);
    const afterSync = await httpReq(srv.port, 'GET', `/api/devices/${encodeURIComponent(pendingCardsBox.key)}`, undefined, demoTok);
    assert.strictEqual(afterSync.json.device.offlinePendingCards, 0);
    assert.strictEqual(afterSync.json.device.pendingCheckInCount, 0);

    // Chặn sửa cấu hình hạ tầng máy chủ thật từ tài khoản test
    const blockedInfra = await httpReq(srv.port, 'POST', '/api/admin/server-settings', { serverTitle: 'HackTitle' }, demoTok);
    assert.strictEqual(blockedInfra.status, 403);

    // 5. Chứng minh cách ly đa khách hàng (Multi-Tenant Isolation): Tài khoản admin thật thấy 0 máy Demo!
    const adminLogin = await httpReq(srv.port, 'POST', '/api/auth/login', { username: 'admin', password: ADMIN_PASS });
    assert.strictEqual(adminLogin.status, 200);
    const adminOv = await httpReq(srv.port, 'GET', '/api/admin/overview', undefined, adminLogin.json.token);
    assert.strictEqual(adminOv.status, 200);
    assert.strictEqual(adminOv.json.devices.length, 0, 'Tài khoản admin thật tuyệt đối không bị lẫn bất kỳ máy Demo nào');
    assert.strictEqual(adminOv.json.cmisUnits.schools.length, 0, 'Tài khoản admin thật không bị lẫn trường Demo');

    const resetDemo = await httpReq(srv.port, 'POST', '/api/demo/reset', {}, demoTok);
    assert.strictEqual(resetDemo.status, 200);
    assert.strictEqual(resetDemo.json.totalDevices, 100);
    console.log('  [PASS] Tài khoản test / 123456 & Demo Sandbox 100 máy cách ly hoàn hảo');
  } finally {
    await srv.stop();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  // 6. Kiểm tra xuyên repo Android v3.5.3 (7 lỗi Crash / Không mở được App trên Android 12–15 targetSdk = 35)
  if (!fs.existsSync(__env.PALUZZ_DIR) || !fs.existsSync(__env.CARDREADER_DIR)) {
    console.log('[NOT_RUN] Bỏ qua kiểm tra mã nguồn Android v3.5.3 vì không có thư mục paluzz/cardreader song song.');
    return;
  }

  const pzManifest = fs.readFileSync(path.join(__env.PALUZZ_DIR, 'app/src/main/AndroidManifest.xml'), 'utf8');
  const pzFgs = fs.readFileSync(path.join(__env.PALUZZ_DIR, 'app/src/main/java/com/edusing/chamcongtvbox/service/AttendanceForegroundService.kt'), 'utf8');
  const pzCrash = fs.readFileSync(path.join(__env.PALUZZ_DIR, 'app/src/main/java/com/edusing/chamcongtvbox/service/CrashRecoveryHandler.kt'), 'utf8');
  const pzMirror = fs.readFileSync(path.join(__env.PALUZZ_DIR, 'app/src/main/java/com/edusing/chamcongtvbox/service/remote/TvScreenMirrorService.kt'), 'utf8');
  assert.ok(pzManifest.includes('android.permission.FOREGROUND_SERVICE_SPECIAL_USE') && pzManifest.includes('android:foregroundServiceType="specialUse"'));
  assert.ok(!pzManifest.includes('android:foregroundServiceType="dataSync"'));
  assert.ok(pzFgs.includes('FOREGROUND_SERVICE_TYPE_SPECIAL_USE') && pzFgs.includes('override fun onTimeout(') && !pzFgs.includes('getForegroundService('));
  assert.ok(!pzCrash.includes('getForegroundService(') && pzCrash.includes('evaluateMonotonicBootRestart'));
  assert.ok(pzMirror.includes('completeEmergencyForegroundContractBeforeStop'));

  const crWebXml = fs.readFileSync(path.join(__env.CARDREADER_DIR, 'app/src/main/res/layout/activity_webview.xml'), 'utf8');
  const crWebKt = fs.readFileSync(path.join(__env.CARDREADER_DIR, 'app/src/main/java/com/example/cardreader/WebViewActivity.kt'), 'utf8');
  const crLanSvc = fs.readFileSync(path.join(__env.CARDREADER_DIR, 'app/src/main/java/com/example/cardreader/LanControlService.kt'), 'utf8');
  const crAppKt = fs.readFileSync(path.join(__env.CARDREADER_DIR, 'app/src/main/java/com/example/cardreader/CardReaderApp.kt'), 'utf8');
  const crRelKt = fs.readFileSync(path.join(__env.CARDREADER_DIR, 'app/src/main/java/com/example/cardreader/KioskReliabilityManager.kt'), 'utf8');
  const crUpdKt = fs.readFileSync(path.join(__env.CARDREADER_DIR, 'app/src/main/java/com/example/cardreader/lan/GithubUpdater.kt'), 'utf8');

  assert.ok(crWebXml.includes('id="@+id/webViewContainer"') && !/<WebView\b/.test(crWebXml), 'activity_webview.xml phải dùng webViewContainer thay vì inflate trực tiếp <WebView>');
  assert.ok(crWebKt.includes('fun tryCreateAndAttachWebView(): Boolean') && crWebKt.includes('AppStateHub.addStateListener(webHubStateListener)'));
  assert.ok(crLanSvc.includes('override fun onTimeout(') && crLanSvc.includes('private fun startForegroundSafely(): Boolean'));
  assert.ok(crAppKt.includes('evaluateMonotonicCrashRestart') && crAppKt.includes('.commit()'));
  assert.ok(crRelKt.includes('fun evaluateCachedApkExpiration('));
  assert.ok(crUpdKt.includes('ACTION_PACKAGE_INSTALL_STATUS'));
  console.log('  [PASS] Mã nguồn Paluzz v3.5.3 & CardReader v3.5.3 đạt đủ 7 lớp chắn chống Crash / Không mở được App');
})();
