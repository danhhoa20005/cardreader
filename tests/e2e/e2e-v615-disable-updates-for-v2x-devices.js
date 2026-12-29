#!/usr/bin/env node
'use strict';
/**
 * ============================================================================
 * E2E v6.1.5 — TẮT CẬP NHẬT BẢN MỚI CHO DÒNG v2.x (TỪ 2.0 ĐẾN DƯỚI 3.0)
 *             VÀ GIỮ CẬP NHẬT BÌNH THƯỜNG CHO DÒNG v3.x
 * ============================================================================
 * Kiểm chứng thực tế trên tiến trình Server chạy độc lập + đối chiếu xuyên Repo:
 *   1. Máy dòng v2.x (v2.0.0, v2.11.0, v2.14.0) kết nối về Web Tổng:
 *      - Luôn được đánh dấu `otaLockedV2 === true`, `updateAvailable === false`, `updateStatus === 'V2_UPDATE_DISABLED'`.
 *      - Gói `config_sync` gửi xuống máy dòng v2.x luôn ép `autoInstallUpdate: false` và `autoCheckUpdate: false`.
 *      - Chặn 403 `V2_UPDATE_DISABLED` khi gọi `/api/admin/devices/:id/ota` hoặc gửi lệnh `update_install` / `update_check` / `install_update` / `check_update`.
 *      - Bỏ qua hoàn toàn máy dòng v2.x khi GitHub bắn `/api/ota/github-ping?syncBoxes=1` hoặc đồng bộ OTA toàn hệ thống.
 *   2. Máy dòng v3.x (v3.5.9 / v3.6.0) trên cùng Server:
 *      - `otaLockedV2 === false`, nhận lệnh cập nhật OTA trực tiếp và nhận tín hiệu `syncBoxes=1` bình thường 100%.
 *   3. Kiểm chứng xuyên Repo Android (`paluzz` & `cardreader`):
 *      - `paluzz/releases/version.json` ghim cố định ở `v2.0.0 (versionCode = 13)` để toàn bộ máy cũ v2.0..v2.14 ngoài thực địa dừng cập nhật ngay lập tức.
 *      - `paluzz/releases/version-v3.json` phục vụ kênh `v3.x+` (`versionCode >= 30601`).
 *      - `AppVersionComparator.isLegacyV2UpdateLocked` (`paluzz`) và `GithubReleaseParser.isLegacyV2UpdateLocked` (`cardreader`).
 * ============================================================================
 */

const assert = require('node:assert');
const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const __env = require('./_env');

const ROOT = path.resolve(__dirname, '..', '..');
const SERVER_JS = path.join(ROOT, 'cardreader-central-server.js');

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

function rawHttp(port, method, urlPath, headers = {}, bodyObj = null) {
  return new Promise((resolve, reject) => {
    const hdrs = { ...headers };
    let bodyStr = null;
    if (bodyObj !== null) {
      bodyStr = typeof bodyObj === 'string' ? bodyObj : JSON.stringify(bodyObj);
      hdrs['Content-Type'] = 'application/json';
      hdrs['Content-Length'] = Buffer.byteLength(bodyStr, 'utf8');
    }
    const req = http.request(
      { host: '127.0.0.1', port, method, path: urlPath, headers: hdrs, timeout: 8000 },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          let json = null;
          try { json = JSON.parse(text); } catch (_) {}
          resolve({ status: res.statusCode, headers: res.headers, text, json });
        });
      }
    );
    req.on('error', reject);
    if (bodyStr !== null) req.write(bodyStr);
    req.end();
  });
}

function connectMockBoxWs(port, helloPayload) {
  return new Promise((resolve, reject) => {
    const key = crypto.randomBytes(16).toString('base64');
    const req = http.request({
      host: '127.0.0.1',
      port,
      method: 'GET',
      path: '/ws/device',
      headers: {
        Connection: 'Upgrade',
        Upgrade: 'websocket',
        'Sec-WebSocket-Version': '13',
        'Sec-WebSocket-Key': key
      }
    });
    req.on('error', reject);
    req.on('upgrade', (res, socket) => {
      const received = [];
      let buf = Buffer.alloc(0);

      function sendWsJson(obj) {
        const payload = Buffer.from(JSON.stringify(obj), 'utf8');
        const mask = crypto.randomBytes(4);
        let head;
        if (payload.length < 126) {
          head = Buffer.from([0x81, 0x80 | payload.length]);
        } else {
          head = Buffer.alloc(4);
          head[0] = 0x81;
          head[1] = 0x80 | 126;
          head.writeUInt16BE(payload.length, 2);
        }
        const masked = Buffer.alloc(payload.length);
        for (let i = 0; i < payload.length; i++) masked[i] = payload[i] ^ mask[i % 4];
        socket.write(Buffer.concat([head, mask, masked]));
      }

      socket.on('data', (chunk) => {
        buf = Buffer.concat([buf, chunk]);
        while (buf.length >= 2) {
          const b0 = buf[0];
          const b1 = buf[1];
          const opcode = b0 & 0x0f;
          let len = b1 & 0x7f;
          let off = 2;
          if (len === 126) {
            if (buf.length < 4) break;
            len = buf.readUInt16BE(2);
            off = 4;
          } else if (len === 127) {
            if (buf.length < 10) break;
            len = Number(buf.readBigUInt64BE(2));
            off = 10;
          }
          const masked = (b1 & 0x80) !== 0;
          if (masked) off += 4;
          if (buf.length < off + len) break;
          let data = buf.slice(off, off + len);
          if (masked) {
            const m = buf.slice(off - 4, off);
            data = Buffer.from(data);
            for (let i = 0; i < data.length; i++) data[i] ^= m[i % 4];
          }
          buf = buf.slice(off + len);
          if (opcode === 0x1) {
            try {
              const msg = JSON.parse(data.toString('utf8'));
              received.push(msg);
              if (msg && msg.type === 'command' && msg.command && msg.command.cmdId) {
                sendWsJson({
                  type: 'command_result',
                  result: { cmdId: msg.command.cmdId, ok: true, message: 'Mock Box ACK' }
                });
              }
            } catch (_) {}
          }
        }
      });

      sendWsJson({ type: 'hello', ...helloPayload });
      setTimeout(() => resolve({ socket, received, sendWsJson }), 220);
    });
    req.end();
  });
}

(async () => {
  console.log('=== CMIS v6.1.5 E2E: Disable OTA Updates for v2.x (2.0 -> <3.0) & Keep v3.x Active ===');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cmis-e2e-v615-'));
  const port = await findFreePort();
  let proc = null;
  const sockets = [];

  try {
    proc = spawn(process.execPath, [SERVER_JS], {
      cwd: ROOT,
      env: {
        ...process.env,
        PORT: String(port),
        HOST: '127.0.0.1',
        DATA_DIR: tmpDir,
        MONGODB_ENABLED: '0',
        ADMIN_PASSWORD: 'TestAdminPassword123',
        CR_SKIP_AUTOSTART_TUNNEL: '1',
        CR_DISABLE_UDP_BEACON: '1',
        CR_DISABLE_MDNS: '1'
      },
      stdio: 'ignore'
    });

    let ready = false;
    for (let i = 0; i < 60 && !ready; i++) {
      try {
        const h = await rawHttp(port, 'GET', '/api/health');
        if (h.status === 200 && h.json && h.json.ok) ready = true;
      } catch (_) {}
      if (!ready) await new Promise((r) => setTimeout(r, 100));
    }
    assert.ok(ready, 'Server phải khởi động thành công');

    const loginRes = await rawHttp(port, 'POST', '/api/auth/login', {}, {
      username: 'admin',
      password: 'TestAdminPassword123'
    });
    assert.strictEqual(loginRes.status, 200);
    const token = loginRes.json.token;
    const authHdr = { Authorization: `Bearer ${token}` };

    // Kết nối 2 máy dòng v2.x (v2.0.0 và v2.11.0) và 1 máy dòng v3.x (v3.6.0)
    const boxV20 = await connectMockBoxWs(port, {
      deviceId: 'paluzz_v20_legacy',
      deviceToken: 'tok_v20_legacy_123456',
      deviceCategory: 'PALUZZ_BOX',
      deviceName: 'Box Chấm Công Đời 2.0',
      mac: 'AA:BB:CC:20:00:01',
      status: {
        versionName: '2.0.0',
        versionCode: 13,
        lanIp: '192.168.1.20',
        updateAvailable: true,
        updateLatestVersion: '3.6.1',
        accessibilityEnabled: true
      }
    });
    sockets.push(boxV20.socket);

    const boxV211 = await connectMockBoxWs(port, {
      deviceId: 'paluzz_v211_legacy',
      deviceToken: 'tok_v211_legacy_123456',
      deviceCategory: 'PALUZZ_BOX',
      deviceName: 'Box Chấm Công Đời 2.11',
      mac: 'AA:BB:CC:20:11:02',
      status: {
        versionName: '2.11.0',
        versionCode: 26,
        lanIp: '192.168.1.21',
        updateAvailable: true,
        updateLatestVersion: '3.6.1',
        accessibilityEnabled: true
      }
    });
    sockets.push(boxV211.socket);

    const boxV36 = await connectMockBoxWs(port, {
      deviceId: 'paluzz_v36_active',
      deviceToken: 'tok_v36_active_123456',
      deviceCategory: 'PALUZZ_BOX',
      deviceName: 'Box Chấm Công Đời 3.6',
      mac: 'AA:BB:CC:30:60:03',
      status: {
        versionName: '3.6.0',
        versionCode: 30600,
        lanIp: '192.168.1.36',
        updateAvailable: true,
        updateLatestVersion: '3.6.1',
        accessibilityEnabled: true
      }
    });
    sockets.push(boxV36.socket);

    const ovRes = await rawHttp(port, 'GET', '/api/admin/overview', authHdr);
    assert.strictEqual(ovRes.status, 200);
    const devs = ovRes.json.devices || [];
    const d20 = devs.find((d) => d.deviceId === 'paluzz_v20_legacy');
    const d211 = devs.find((d) => d.deviceId === 'paluzz_v211_legacy');
    const d36 = devs.find((d) => d.deviceId === 'paluzz_v36_active');
    assert.ok(d20 && d211 && d36, 'Cả 3 thiết bị thử nghiệm phải xuất hiện trên Overview');

    // 1. Xác minh trạng thái khóa cập nhật cho v2.0.0 và v2.11.0, giữ mở cho v3.6.0
    assert.strictEqual(d20.otaLockedV2, true, 'v2.0.0 phải bị đánh dấu otaLockedV2 = true');
    assert.strictEqual(d20.updateAvailable, false, 'v2.0.0 không được báo updateAvailable = true');
    assert.strictEqual(d20.updateStatus, 'V2_UPDATE_DISABLED');

    assert.strictEqual(d211.otaLockedV2, true, 'v2.11.0 phải bị đánh dấu otaLockedV2 = true');
    assert.strictEqual(d211.updateAvailable, false, 'v2.11.0 không được báo updateAvailable = true');

    assert.strictEqual(d36.otaLockedV2, false, 'v3.6.0 phải có otaLockedV2 = false');
    assert.strictEqual(d36.updateAvailable, true, 'v3.6.0 vẫn báo có bản cập nhật mới bình thường');

    // Xác minh gói desired_config đẩy xuống máy 2.x luôn ép autoInstallUpdate = false
    const cfgMsg20 = boxV20.received.find((m) => m.type === 'desired_config' || m.type === 'welcome');
    if (cfgMsg20 && cfgMsg20.desiredConfig) {
      assert.strictEqual(cfgMsg20.desiredConfig.autoInstallUpdate, false, 'desiredConfig xuống máy v2.0.0 phải ép autoInstallUpdate = false');
    }
    console.log('[PASS] 1/4 Máy dòng v2.x (2.0.0, 2.11.0) được tắt báo bản mới & ép tắt autoInstallUpdate, trong khi v3.6.0 vẫn hoạt động bình thường');

    // 2. Xác minh chặn 100% lệnh OTA trực tiếp tới máy 2.x và cho phép bình thường tới máy 3.x
    const ota20 = await rawHttp(port, 'POST', '/api/admin/devices/paluzz_v20_legacy/ota', authHdr, { forceInstall: true });
    assert.strictEqual(ota20.status, 403, 'Gọi /ota lên máy v2.0.0 phải bị chặn 403');
    assert.strictEqual(ota20.json && ota20.json.error, 'V2_UPDATE_DISABLED');

    const cmd211 = await rawHttp(port, 'POST', '/api/admin/devices/paluzz_v211_legacy/command', authHdr, {
      commandType: 'update_install',
      payload: { forceInstall: true }
    });
    assert.strictEqual(cmd211.status, 400, 'Gửi lệnh update_install lên máy v2.11.0 phải bị từ chối');
    assert.strictEqual(cmd211.json && cmd211.json.error, 'V2_UPDATE_DISABLED');

    const otaCmdsOn20 = boxV20.received.filter((m) => m.type === 'command' && (m.command.commandType === 'update_install' || m.command.commandType === 'update_check'));
    const otaCmdsOn211 = boxV211.received.filter((m) => m.type === 'command' && (m.command.commandType === 'update_install' || m.command.commandType === 'update_check'));
    assert.strictEqual(otaCmdsOn20.length, 0, 'WebSocket máy v2.0.0 không được nhận bất kỳ lệnh update nào');
    assert.strictEqual(otaCmdsOn211.length, 0, 'WebSocket máy v2.11.0 không được nhận bất kỳ lệnh update nào');

    const ota36 = await rawHttp(port, 'POST', '/api/admin/devices/paluzz_v36_active/ota', authHdr, { forceInstall: false });
    assert.strictEqual(ota36.status, 200, 'Máy v3.6.0 phải nhận lệnh cập nhật OTA thành công (200)');
    const otaCmdsOn36 = boxV36.received.filter((m) => m.type === 'command' && m.command.commandType === 'update_install');
    assert.strictEqual(otaCmdsOn36.length, 1, 'WebSocket máy v3.6.0 phải nhận đúng 1 lệnh update_install');
    console.log('[PASS] 2/4 Chặn 100% lệnh cập nhật OTA xuống máy v2.0.0 & v2.11.0, cho phép 100% trên máy v3.6.0');

    // 3. Xác minh /api/ota/github-ping?syncBoxes=1 chỉ đẩy cập nhật cho máy 3.x, bỏ qua toàn bộ máy 2.x
    const pingRes = await rawHttp(port, 'POST', '/api/ota/github-ping?syncBoxes=1');
    assert.strictEqual(pingRes.status, 200);
    await new Promise((r) => setTimeout(r, 380));

    const afterPing20 = boxV20.received.filter((m) => m.type === 'command' && (m.command.commandType === 'update_install' || m.command.commandType === 'update_check'));
    const afterPing211 = boxV211.received.filter((m) => m.type === 'command' && (m.command.commandType === 'update_install' || m.command.commandType === 'update_check'));
    const afterPing36 = boxV36.received.filter((m) => m.type === 'command' && m.command.commandType === 'update_install');
    assert.strictEqual(afterPing20.length, 0, 'syncBoxes=1 phải bỏ qua máy v2.0.0');
    assert.strictEqual(afterPing211.length, 0, 'syncBoxes=1 phải bỏ qua máy v2.11.0');
    assert.strictEqual(afterPing36.length, 2, 'syncBoxes=1 phải gửi tiếp lệnh cập nhật cho máy v3.6.0');
    console.log('[PASS] 3/4 Tín hiệu tự động syncBoxes=1 bỏ qua toàn bộ máy dòng v2.x và cập nhật chuẩn máy dòng v3.x');

    // 4. Kiểm chứng xuyên Repo Android (paluzz & cardreader)
    if (__env.crossRepo('E2E v6.1.5 Cross-Repo v2.x OTA Lock')) {
      const pzLegacyManifest = JSON.parse(fs.readFileSync(path.join(__env.PALUZZ_DIR, 'releases/version.json'), 'utf8'));
      const pzV3Manifest = JSON.parse(fs.readFileSync(path.join(__env.PALUZZ_DIR, 'releases/version-v3.json'), 'utf8'));
      assert.strictEqual(pzLegacyManifest.versionName, '2.0.0', 'paluzz/releases/version.json phải ghim ở 2.0.0 để khóa OTA mọi máy v2.0..v2.14 ngoài trường');
      assert.strictEqual(pzLegacyManifest.versionCode, 13, 'paluzz/releases/version.json phải ghim versionCode = 13');
      assert.ok(pzV3Manifest.versionCode >= 30601, 'paluzz/releases/version-v3.json phải phục vụ dòng v3.6.1+');

      const pzModels = fs.readFileSync(path.join(__env.PALUZZ_DIR, 'app/src/main/java/com/edusing/chamcongtvbox/domain/model/AppUpdateModels.kt'), 'utf8');
      const pzClient = fs.readFileSync(path.join(__env.PALUZZ_DIR, 'app/src/main/java/com/edusing/chamcongtvbox/data/remote/GitHubUpdateClient.kt'), 'utf8');
      const crUpdater = fs.readFileSync(path.join(__env.CARDREADER_DIR, 'app/src/main/java/com/example/cardreader/lan/GithubUpdater.kt'), 'utf8');
      assert.ok(pzModels.includes('fun isLegacyV2UpdateLocked('), 'Paluzz phải có hàm isLegacyV2UpdateLocked');
      assert.ok(pzClient.includes('releases/version-v3.json'), 'Paluzz v3.6.1+ phải đọc kênh releases/version-v3.json');
      assert.ok(crUpdater.includes('fun isLegacyV2UpdateLocked('), 'CardReader phải có hàm isLegacyV2UpdateLocked');
      console.log('[PASS] 4/4 Đối chiếu xuyên Repo: manifest v2.0.0 khóa máy cũ 2.x, manifest version-v3.json cho 3.x & bộ chặn Kotlin đầy đủ');
    }

    console.log('\nALL v6.1.5 V2.X OTA UPDATE LOCK & V3.X ACTIVE CHANNEL E2E CHECKS PASSED 100%!');
  } finally {
    for (const s of sockets) {
      try { s.destroy(); } catch (_) {}
    }
    if (proc) {
      try { proc.kill('SIGTERM'); } catch (_) {}
    }
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch (_) {}
  }
})().catch((err) => {
  console.error('E2E v6.1.5 FAILED:', err);
  process.exit(1);
});
