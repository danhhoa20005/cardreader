'use strict';
const __env = require('./_env');


const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const net = require('net');
const zlib = require('zlib');
const vm = require('vm');
const { spawn } = require('child_process');

const SERVER_DIR = __env.SERVER_DIR;
const SERVER_JS = path.join(SERVER_DIR, 'cardreader-central-server.js');
const SERVER_VER_JSON = path.join(SERVER_DIR, 'server-version.json');
const PORT = 15844;
const ADMIN_PASS = 'AdminMandatoryA11y_v344!';

function httpReq(method, urlPath, body = null, headers = {}) {
  return new Promise((resolve, reject) => {
    const payload = body !== null ? (typeof body === 'string' ? body : JSON.stringify(body)) : null;
    const reqHeaders = { ...headers };
    if (payload !== null && !reqHeaders['Content-Type']) {
      reqHeaders['Content-Type'] = 'application/json';
      reqHeaders['Content-Length'] = Buffer.byteLength(payload);
    }
    const req = http.request({
      hostname: '127.0.0.1',
      port: PORT,
      path: urlPath,
      method,
      headers: reqHeaders
    }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const rawBuf = Buffer.concat(chunks);
        let decoded = rawBuf;
        const enc = res.headers['content-encoding'];
        if (enc === 'br' && rawBuf.length) decoded = zlib.brotliDecompressSync(rawBuf);
        else if (enc === 'gzip' && rawBuf.length) decoded = zlib.gunzipSync(rawBuf);
        const text = decoded.toString('utf8');
        let json = null;
        try { json = JSON.parse(text); } catch (_) {}
        resolve({ status: res.statusCode, headers: res.headers, wireBytes: rawBuf.length, text, json });
      });
    });
    req.on('error', reject);
    if (payload !== null) req.write(payload);
    req.end();
  });
}

function connectWs(urlPath) {
  return new Promise((resolve, reject) => {
    const key = crypto.randomBytes(16).toString('base64');
    const sock = net.connect(PORT, '127.0.0.1', () => {
      sock.write(
        `GET ${urlPath} HTTP/1.1\r\n` +
        `Host: 127.0.0.1:${PORT}\r\n` +
        `Upgrade: websocket\r\n` +
        `Connection: Upgrade\r\n` +
        `Sec-WebSocket-Key: ${key}\r\n` +
        `Sec-WebSocket-Version: 13\r\n\r\n`
      );
    });
    let buf = Buffer.alloc(0);
    let upgraded = false;
    const msgs = [];
    const waiters = [];

    function sendJson(obj) {
      const data = Buffer.from(JSON.stringify(obj), 'utf8');
      const mask = crypto.randomBytes(4);
      let head;
      if (data.length < 126) {
        head = Buffer.from([0x81, 0x80 | data.length]);
      } else {
        head = Buffer.alloc(4);
        head[0] = 0x81;
        head[1] = 0x80 | 126;
        head.writeUInt16BE(data.length, 2);
      }
      const masked = Buffer.alloc(data.length);
      for (let i = 0; i < data.length; i++) masked[i] = data[i] ^ mask[i % 4];
      sock.write(Buffer.concat([head, mask, masked]));
    }

    function parseFrames() {
      while (buf.length >= 2) {
        const opcode = buf[0] & 0x0f;
        let len = buf[1] & 0x7f;
        let offset = 2;
        if (len === 126) {
          if (buf.length < 4) return;
          len = buf.readUInt16BE(2);
          offset = 4;
        } else if (len === 127) {
          if (buf.length < 10) return;
          len = Number(buf.readBigUInt64BE(2));
          offset = 10;
        }
        if (buf.length < offset + len) return;
        const payload = buf.subarray(offset, offset + len);
        buf = buf.subarray(offset + len);
        if (opcode === 0x01) {
          try {
            const parsed = JSON.parse(payload.toString('utf8'));
            if (waiters.length) {
              const idx = waiters.findIndex((w) => w.pred(parsed));
              if (idx >= 0) {
                const w = waiters.splice(idx, 1)[0];
                clearTimeout(w.timer);
                w.resolve(parsed);
                continue;
              }
            }
            msgs.push(parsed);
          } catch (_) {}
        }
      }
    }

    sock.on('data', (chunk) => {
      buf = Buffer.concat([buf, chunk]);
      if (!upgraded) {
        const idx = buf.indexOf('\r\n\r\n');
        if (idx >= 0) {
          const headStr = buf.subarray(0, idx).toString('utf8');
          if (!headStr.includes('101')) return reject(new Error('WS upgrade failed: ' + headStr));
          buf = buf.subarray(idx + 4);
          upgraded = true;
          resolve({
            sendJson,
            close: () => sock.destroy(),
            waitFor: (pred, timeoutMs = 4000) => {
              const existingIdx = msgs.findIndex(pred);
              if (existingIdx >= 0) return Promise.resolve(msgs.splice(existingIdx, 1)[0]);
              return new Promise((res, rej) => {
                const timer = setTimeout(() => rej(new Error('WS waitFor timeout')), timeoutMs);
                waiters.push({ pred, resolve: res, timer });
              });
            }
          });
          parseFrames();
        }
      } else {
        parseFrames();
      }
    });
    sock.on('error', reject);
  });
}

(async () => {
  // Layer 1: Manifest & SHA-256 sync check
  const verManifest = JSON.parse(fs.readFileSync(SERVER_VER_JSON, 'utf8'));
  const actualSha = crypto.createHash('sha256').update(fs.readFileSync(SERVER_JS)).digest('hex');
  assert(parseFloat(verManifest.version) >= 3.4, 'Expected >= 3.4.4');
  assert.strictEqual(verManifest.sha256, actualSha, 'server-version.json sha256 must match cardreader-central-server.js');
  console.log('[PASS] 1. Hot-OTA Manifest v' + verManifest.version + ' & SHA-256 match verified');

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cmis-e2e-v344-a11y-'));
  const proc = spawn(process.execPath, [SERVER_JS], {
    env: {
      ...process.env,
      PORT: String(PORT),
      DATA_DIR: tmpDir,
      ADMIN_PASSWORD: ADMIN_PASS,
      CR_NO_SUPERVISOR: '1',
      CR_SKIP_AUTOSTART_TUNNEL: '1'
    },
    stdio: ['ignore', 'pipe', 'pipe']
  });

  try {
    let health = null;
    for (let i = 0; i < 125; i++) {
      try {
        const r = await httpReq('GET', '/api/health');
        if (r.status === 200 && r.json && r.json.ok) { health = r.json; break; }
      } catch (_) {}
      await new Promise((r) => setTimeout(r, 140));
    }
    assert(health && parseFloat(health.version) >= 3.4, 'Expected >= v3.4.4, got ' + (health && health.version));

    // Layer 2 & 3: Portal HTML zero ${ leak + inline vm.Script compilation + UI markers
    const portalRes = await httpReq('GET', '/', { 'Accept-Encoding': 'br, gzip' });
    assert.strictEqual(portalRes.status, 200);
    assert(!portalRes.text.includes('${'), 'Zero template literal leaks in ADMIN_PORTAL_HTML');
    const scripts = [...portalRes.text.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)];
    scripts.forEach((m, idx) => {
      if (m[1].trim()) new vm.Script(m[1], { filename: `portal-v344-${idx}.js` });
    });
    const requiredMarkers = [
      'id="detAccessibilityTag"',
      'function describeDeviceAccessibilityBadge(',
      'data-dev-action="open_accessibility"',
      'data-cc-sys="open_accessibility"',
      'data-batch-ucmd="open_accessibility"',
      'pb_accessibility_1step',
      'Mở trang Trợ năng trên TV'
    ];
    for (const marker of requiredMarkers) {
      assert(portalRes.text.includes(marker), 'Missing v3.4.4 marker: ' + marker);
    }
    console.log('[PASS] 2. Hot-OTA 3-Layer Gate & Portal v3.4.4 Accessibility UI markers verified');

    // Login as Admin via /api/auth/login
    const loginRes = await httpReq('POST', '/api/auth/login', { username: 'admin', password: ADMIN_PASS });
    assert.strictEqual(loginRes.status, 200);
    const authHeaders = { Authorization: 'Bearer ' + loginRes.json.token };

    // Connect 1 CardReader TV Box & 1 Paluzz TV Box with accessibilityEnabled = false initially
    const crWs = await connectWs('/ws/device');
    crWs.sendJson({
      type: 'hello',
      deviceId: 'cr-box-a11y-01',
      deviceToken: 'tok-cr-a11y-01-secure',
      pairingCode: '112233',
      mac: 'AA:BB:CC:11:22:33',
      deviceName: 'Cổng Chính Quẹt Thẻ',
      hardware: { manufacturer: 'Allwinner', model: 'TVBox-H618', rooted: false, rootChecked: true, accessibilityEnabled: false },
      status: { versionName: '3.0.5', lanIp: '192.168.1.51', lanPort: 8686, accessibilityEnabled: false }
    });
    await crWs.waitFor((m) => m.type === 'sync_reply');

    const pzWs = await connectWs('/ws/device');
    pzWs.sendJson({
      type: 'hello',
      deviceId: 'paluzz-box-a11y-02',
      deviceToken: 'tok-pz-a11y-02-secure',
      pairingCode: '445566',
      mac: 'AA:BB:CC:44:55:66',
      deviceCategory: 'PALUZZ_BOX',
      deviceName: 'Trạm Chấm Công Khuôn Mặt',
      hardware: { manufacturer: 'Amlogic', model: 'X96Max', rooted: false, rootChecked: true, accessibilityEnabled: false },
      status: { versionName: '2.21.0', lanIp: '192.168.1.52', lanPort: 8080, accessibilityEnabled: false }
    });
    await pzWs.waitFor((m) => m.type === 'sync_reply');

    // Verify Admin API reports accessibilityKnown=true & accessibilityEnabled=false
    let listRes = await httpReq('GET', '/api/admin/overview?compact=1', null, authHeaders);
    assert.strictEqual(listRes.status, 200);
    const crDev0 = listRes.json.devices.find((d) => d.deviceId === 'cr-box-a11y-01');
    const pzDev0 = listRes.json.devices.find((d) => d.deviceId === 'paluzz-box-a11y-02');
    assert(crDev0 && crDev0.accessibilityKnown === true && crDev0.accessibilityEnabled === false, 'CardReader initial a11y must be false');
    assert(pzDev0 && pzDev0.accessibilityKnown === true && pzDev0.accessibilityEnabled === false, 'Paluzz initial a11y must be false');
    console.log('[PASS] 3. Both CardReader & Paluzz report accessibilityEnabled=false clearly to Web Tổng');

    // Trigger 1-step open_accessibility via Unified Batch Command across BOTH software types simultaneously
    const crCmdPromise = crWs.waitFor((m) => m.type === 'command');
    const pzCmdPromise = pzWs.waitFor((m) => m.type === 'command');

    const batchPromise = httpReq('POST', '/api/admin/batch', {
      targets: ['cr-box-a11y-01', 'paluzz-box-a11y-02'],
      categoryFilter: 'ALL',
      operation: 'unified_action',
      unifiedAction: 'open_accessibility'
    }, authHeaders);

    const [crCmdMsg, pzCmdMsg] = await Promise.all([crCmdPromise, pzCmdPromise]);
    assert.strictEqual(crCmdMsg.command.commandType, 'action');
    assert.strictEqual(crCmdMsg.command.payload.action, 'open_accessibility');
    assert.strictEqual(pzCmdMsg.command.commandType, 'chamcong');
    assert.strictEqual(pzCmdMsg.command.payload.action, 'open_accessibility');

    // Devices acknowledge 1-step open_accessibility AND flip accessibilityEnabled -> true
    crWs.sendJson({
      type: 'sync',
      deviceId: 'cr-box-a11y-01',
      deviceToken: 'tok-cr-a11y-01-secure',
      commandAcks: [{ cmdId: crCmdMsg.command.cmdId, ok: true, message: 'Đã mở thẳng Trợ năng trên TV (1 bước)' }],
      hardware: { rooted: false, rootChecked: true, accessibilityEnabled: true },
      status: { versionName: '3.0.5', lanIp: '192.168.1.51', lanPort: 8686, accessibilityEnabled: true }
    });
    pzWs.sendJson({
      type: 'sync',
      deviceId: 'paluzz-box-a11y-02',
      deviceToken: 'tok-pz-a11y-02-secure',
      commandAcks: [{ cmdId: pzCmdMsg.command.cmdId, ok: true, message: 'Đã mở thẳng Trợ năng trên TV (1 bước)' }],
      hardware: { rooted: false, rootChecked: true, accessibilityEnabled: true },
      status: { versionName: '2.21.0', lanIp: '192.168.1.52', lanPort: 8080, accessibilityEnabled: true }
    });

    const batchRes = await batchPromise;
    assert.strictEqual(batchRes.status, 200);
    assert.strictEqual(batchRes.json.pushedLive, 2);

    // Verify O(1) compact memoization invalidated immediately and now reports accessibilityEnabled=true!
    listRes = await httpReq('GET', '/api/admin/overview?compact=1', null, authHeaders);
    const crDev1 = listRes.json.devices.find((d) => d.deviceId === 'cr-box-a11y-01');
    const pzDev1 = listRes.json.devices.find((d) => d.deviceId === 'paluzz-box-a11y-02');
    assert(crDev1 && crDev1.accessibilityEnabled === true, 'CardReader compact view must update accessibilityEnabled=true immediately');
    assert(pzDev1 && pzDev1.accessibilityEnabled === true, 'Paluzz compact view must update accessibilityEnabled=true immediately');
    console.log('[PASS] 4. 1-step open_accessibility command & instant O(1) live state flip verified across both software types');

    crWs.close();
    pzWs.close();
    console.log('ALL E2E v3.4.4 MANDATORY ACCESSIBILITY TESTS PASSED (4/4)!');
  } finally {
    await new Promise((resolve) => {
      proc.once('exit', resolve);
      proc.kill('SIGTERM');
      setTimeout(resolve, 1500);
    });
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
})().catch((err) => {
  console.error('E2E v3.4.4 FAILED:', err);
  process.exit(1);
});
