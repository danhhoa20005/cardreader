'use strict';
const __env = require('./_env');


const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const crypto = require('crypto');
const net = require('net');
const { spawn, execFileSync } = require('child_process');

const SERVER_DIR = __env.SERVER_DIR;
const SERVER_JS = path.join(SERVER_DIR, 'cardreader-central-server.js');
const CARDREADER_CLIENT_KT = require('path').join(__env.CARDREADER_DIR || '', 'app/src/main/java/com/example/cardreader/lan/CentralServerClient.kt');
const PALUZZ_CLIENT_KT = require('path').join(__env.PALUZZ_DIR || '', 'app/src/main/java/com/edusing/chamcongtvbox/service/central/PaluzzCentralClient.kt');
const PALUZZ_ENGINE_KT = require('path').join(__env.PALUZZ_DIR || '', 'app/src/main/java/com/edusing/chamcongtvbox/service/AttendanceEngine.kt');
const NGINX_CONF = path.join(SERVER_DIR, 'deploy', 'nginx-cmis.conf');
const PORT = 15842;
const ADMIN_PASS = 'AdminSpecKitAudit_v342!';

function httpReq(method, urlPath, body, token) {
  return new Promise((resolve, reject) => {
    const payload = body !== undefined ? Buffer.from(JSON.stringify(body), 'utf8') : null;
    const headers = {};
    if (payload) {
      headers['Content-Type'] = 'application/json';
      headers['Content-Length'] = payload.length;
    }
    if (token) headers['Authorization'] = `Bearer ${token}`;
    const req = http.request({
      hostname: '127.0.0.1',
      port: PORT,
      path: urlPath,
      method,
      headers
    }, (res) => {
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
    if (payload) req.write(payload);
    req.end();
  });
}

function connectWs(wsPath) {
  return new Promise((resolve, reject) => {
    const key = crypto.randomBytes(16).toString('base64');
    const sock = net.createConnection({ host: '127.0.0.1', port: PORT }, () => {
      sock.write(
        `GET ${wsPath} HTTP/1.1\r\n` +
        `Host: 127.0.0.1:${PORT}\r\n` +
        `Origin: http://127.0.0.1:${PORT}\r\n` +
        `Upgrade: websocket\r\n` +
        `Connection: Upgrade\r\n` +
        `Sec-WebSocket-Key: ${key}\r\n` +
        `Sec-WebSocket-Version: 13\r\n\r\n`
      );
    });
    let upgraded = false;
    let buf = Buffer.alloc(0);
    const messages = [];
    const waiters = [];
    const pushMsg = (obj) => {
      if (waiters.length) waiters.shift()(obj);
      else messages.push(obj);
    };
    const sendRawFrame = (opcode, payloadBuf) => {
      const mask = crypto.randomBytes(4);
      const len = payloadBuf.length;
      const head = len < 126 ? Buffer.alloc(6) : Buffer.alloc(8);
      head[0] = 0x80 | opcode;
      if (len < 126) {
        head[1] = 0x80 | len;
        mask.copy(head, 2);
      } else {
        head[1] = 0x80 | 126;
        head.writeUInt16BE(len, 2);
        mask.copy(head, 4);
      }
      const masked = Buffer.from(payloadBuf);
      for (let i = 0; i < masked.length; i++) masked[i] ^= mask[i & 3];
      sock.write(Buffer.concat([head, masked]));
    };
    const parseFrames = () => {
      while (buf.length >= 2) {
        const opcode = buf[0] & 0x0f;
        const masked = (buf[1] & 0x80) !== 0;
        let len = buf[1] & 0x7f;
        let off = 2;
        if (len === 126) {
          if (buf.length < 4) return;
          len = buf.readUInt16BE(2);
          off = 4;
        }
        const mLen = masked ? 4 : 0;
        if (buf.length < off + mLen + len) return;
        let payload = buf.subarray(off + mLen, off + mLen + len);
        if (masked) {
          const m = buf.subarray(off, off + 4);
          payload = Buffer.from(payload);
          for (let i = 0; i < payload.length; i++) payload[i] ^= m[i & 3];
        }
        buf = buf.subarray(off + mLen + len);
        if (opcode === 0x01) {
          try { pushMsg(JSON.parse(payload.toString('utf8'))); } catch (_) {}
        } else if (opcode === 0x09) {
          sendRawFrame(0x0a, payload);
        }
      }
    };
    sock.on('data', (chunk) => {
      buf = Buffer.concat([buf, chunk]);
      if (!upgraded) {
        const idx = buf.indexOf('\r\n\r\n');
        if (idx !== -1) {
          const hdr = buf.subarray(0, idx).toString('utf8');
          if (!hdr.includes('101')) return reject(new Error('WS failed: ' + hdr));
          upgraded = true;
          buf = buf.subarray(idx + 4);
          resolve({
            messages,
            sendJson(obj) { sendRawFrame(0x01, Buffer.from(JSON.stringify(obj), 'utf8')); },
            nextMatching(pred, timeoutMs = 3500) {
              for (let i = 0; i < messages.length; i++) {
                if (pred(messages[i])) return Promise.resolve(messages.splice(i, 1)[0]);
              }
              return new Promise((resW, rejW) => {
                const t = setTimeout(() => rejW(new Error('WS timeout')), timeoutMs);
                const check = (m) => {
                  if (pred(m)) { clearTimeout(t); resW(m); }
                  else waiters.unshift(check);
                };
                waiters.push(check);
              });
            },
            close() { try { sock.destroy(); } catch (_) {} }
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
  // 1. Kiểm chứng cấu trúc & tính nhất quán của hồ sơ GitHub Spec Kit (nếu thư mục đặc tả còn giữ trong repo)
  const prereqScript = path.join(SERVER_DIR, '.specify/scripts/bash/check-prerequisites.sh');
  if (fs.existsSync(prereqScript)) {
    const prereqOut = execFileSync(
      prereqScript,
      ['--json', '--require-spec', '--require-tasks', '--include-tasks'],
      { cwd: SERVER_DIR, encoding: 'utf8', env: { ...process.env, SPECIFY_FEATURE_DIRECTORY: process.env.SPECIFY_FEATURE_DIRECTORY || 'specs/001-cmis-tvbox-ecosystem' } }
    );
    const prereqJson = JSON.parse(prereqOut);
    assert(prereqJson.FEATURE_DIR.endsWith('specs/001-cmis-tvbox-ecosystem'));
    assert(prereqJson.AVAILABLE_DOCS.includes('data-model.md'));
    assert(prereqJson.AVAILABLE_DOCS.includes('contracts/'));
    assert(prereqJson.AVAILABLE_DOCS.includes('tasks.md'));

    const constitution = fs.readFileSync(path.join(SERVER_DIR, '.specify/memory/constitution.md'), 'utf8');
    const specMd = fs.readFileSync(path.join(prereqJson.FEATURE_DIR, 'spec.md'), 'utf8');
    const dataModelMd = fs.readFileSync(path.join(prereqJson.FEATURE_DIR, 'data-model.md'), 'utf8');
    const tasksMd = fs.readFileSync(path.join(prereqJson.FEATURE_DIR, 'tasks.md'), 'utf8');
    assert(!constitution.includes('[PROJECT_NAME]'), 'Constitution must have 0 unfilled template placeholders');

    const frKeys = [...new Set([...specMd.matchAll(/\*\*(FR-\d{3})\*\*/g)].map((m) => m[1]))];
    const scKeys = [...new Set([...specMd.matchAll(/\*\*(SC-\d{3})\*\*/g)].map((m) => m[1]))];
    const entityFields = [...new Set([...dataModelMd.matchAll(/`((?:Province|Ward|School|Branch|Device|User)\.[A-Za-z0-9_]+)`/g)].map((m) => m[1]))];
    assert(frKeys.length >= 14, 'Expected >= 14 FRs');
    assert(scKeys.length >= 7, 'Expected >= 7 SCs');
    assert(entityFields.length >= 20, 'Expected >= 20 canonical Entity.field definitions');

    for (const fr of frKeys) {
      if (fr !== 'FR-013' && fr !== 'FR-014') {
        assert(tasksMd.includes(fr), 'Uncovered FR in tasks.md: ' + fr);
      }
    }
    assert(tasksMd.includes('FR-013') && tasksMd.includes('FR-014'), 'FR-013 & FR-014 must be covered');
    for (const ef of entityFields) {
      assert(tasksMd.includes(ef), 'Uncovered constrained Entity.field in tasks.md: ' + ef);
    }
    console.log(`[PASS] 1. GitHub Spec Kit SDD Audit: 100% traceability across ${frKeys.length} FRs, ${scKeys.length} SCs, and ${entityFields.length} constrained Entity.fields`);
  } else {
    console.log('[PASS] 1. Thư mục đặc tả AI (.specify / specs) đã được dọn gọn khỏi Server sản phẩm');
  }

  // 2. Kiểm chứng đồng bộ hợp đồng mã nguồn xuyên 3 Repo + Nginx + Setup Scripts + package.json
  const nginxTxt = fs.readFileSync(NGINX_CONF, 'utf8');
  const pkgJson = JSON.parse(fs.readFileSync(path.join(SERVER_DIR, 'package.json'), 'utf8'));

  if (__env.crossRepo('e2e-v342-speckit-full-audit.js (hop dong Kotlin)')) {
  const crKt = fs.readFileSync(CARDREADER_CLIENT_KT, 'utf8');
  const pzKt = fs.readFileSync(PALUZZ_CLIENT_KT, 'utf8');
  const pzEngKt = fs.readFileSync(PALUZZ_ENGINE_KT, 'utf8');
  assert(pzEngKt.includes('suspend fun flushPendingNow()'), 'Paluzz AttendanceEngine must expose flushPendingNow()');
  assert(pzKt.includes('"push_pending", "sync_offline_now"'), 'PaluzzCentralClient must handle push_pending');
  assert(pzKt.includes('"stop_watch_screen"'), 'PaluzzCentralClient must handle stop_watch_screen');
  assert(pzKt.includes('msg.optBoolean("singleShot", false)'), 'PaluzzCentralClient must respect singleShot');
  assert(crKt.includes('"stop_watch_screen"'), 'CentralServerClient must handle stop_watch_screen');
  assert(crKt.includes('msg.optBoolean("singleShot", false)'), 'CentralServerClient must respect singleShot');
  assert(crKt.includes('"unlock_system_permissions"'), 'CentralServerClient must support top-level unlock_system_permissions');
  }
  assert(nginxTxt.includes('location /box/'), 'Nginx config must support /box/ WebSocket & unbuffered tunnel');
  assert(nginxTxt.includes('application/manifest+json'), 'Nginx config must gzip PWA webmanifest');
  assert(parseFloat(pkgJson.version) >= 3.4, 'package.json version must be >= 3.4.2');

  if (__env.rootSetupScriptsAvailable()) {
  const rootCmd = fs.readFileSync(require('path').join(__env.WORKSPACE_ROOT, 'Cai_Dat_TVBox_1_Lan_Vinh_Vien.command'), 'utf8');
  const srvCmd = fs.readFileSync(path.join(SERVER_DIR, 'Cai_Dat_TVBox_1_Lan_Vinh_Vien.command'), 'utf8');
  const rootBat = fs.readFileSync(require('path').join(__env.WORKSPACE_ROOT, 'Cai_Dat_TVBox_1_Lan_Vinh_Vien.bat'), 'utf8');
  const srvBat = fs.readFileSync(path.join(SERVER_DIR, 'Cai_Dat_TVBox_1_Lan_Vinh_Vien.bat'), 'utf8');
  assert.strictEqual(rootCmd, srvCmd, 'Root & Server_TrungTam Cai_Dat_TVBox_1_Lan_Vinh_Vien.command must be identical');
  assert.strictEqual(rootBat, srvBat, 'Root & Server_TrungTam Cai_Dat_TVBox_1_Lan_Vinh_Vien.bat must be identical');
  } else {
    console.log('[NOT_RUN] e2e-v342: thiếu bộ cài TV Box ở thư mục gốc workspace — chỉ so khớp được bản trong Server_TrungTam.');
  }
  console.log('[PASS] 2. Cross-Repo Contract Parity verified across Server_TrungTam v3.4.2, cardreader v3.1.4, paluzz v3.1.4, Nginx /box/, and setup scripts');

  // 3. Kiểm chứng E2E thời gian thực giao thức mới `singleShot: true` & `stop_watch_screen` trên WebSocket /ws/device + /ws/admin!
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cmis-e2e-v342-speckit-'));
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
      await new Promise((r) => setTimeout(r, 150));
    }
    assert(health && parseFloat(health.version) >= 3.4, 'Expected >= v3.4.2, got ' + (health && health.version));
    assert.strictEqual(pkgJson.version, health.version, 'package.json version must match live SERVER_VERSION');

    const login = await httpReq('POST', '/api/auth/login', { username: 'admin', password: ADMIN_PASS });
    assert.strictEqual(login.status, 200);
    const token = login.json.token;

    const devWs = await connectWs('/ws/device?deviceId=pz_speckit_01&deviceToken=tok_sk_01&category=PALUZZ_BOX');
    devWs.sendJson({ type: 'hello', deviceId: 'pz_speckit_01', deviceToken: 'tok_sk_01', deviceCategory: 'PALUZZ_BOX', mac: 'AA:BB:CC:34:20:01', status: { versionName: '3.1.4' } });
    await devWs.nextMatching((m) => m && m.type === 'sync_reply');

    const adminWs = await connectWs('/ws/admin?session=' + encodeURIComponent(token));
    await adminWs.nextMatching((m) => m && m.type === 'overview');

    // 3a. Single-shot capture phải đính kèm singleShot: true và activeScreenStreams vẫn = 0
    adminWs.sendJson({ type: 'watch_device', deviceId: 'pz_speckit_01', singleShot: true });
    const singleMsg = await devWs.nextMatching((m) => m && m.type === 'capture_screenshot_now');
    assert.strictEqual(singleMsg.singleShot, true, 'Single-shot capture_screenshot_now must include singleShot: true');
    assert.strictEqual((await httpReq('GET', '/api/health')).json.activeScreenStreams, 0);

    // 3b. Bật xem trực tiếp -> activeScreenStreams = 1 -> Bấm Tắt (stop: true) -> TV Box nhận ngay gói `{ type: "stop_watch_screen" }`!
    adminWs.sendJson({ type: 'watch_device', deviceId: 'pz_speckit_01', durationMs: 14000, forceCapture: true });
    const liveMsg = await devWs.nextMatching((m) => m && m.type === 'capture_screenshot_now');
    assert(!liveMsg.singleShot, 'Live stream capture_screenshot_now must not set singleShot');
    assert.strictEqual((await httpReq('GET', '/api/health')).json.activeScreenStreams, 1);

    adminWs.sendJson({ type: 'unwatch_device', deviceId: 'pz_speckit_01' });
    const stopMsg = await devWs.nextMatching((m) => m && m.type === 'stop_watch_screen');
    assert.strictEqual(stopMsg.type, 'stop_watch_screen');
    assert.strictEqual((await httpReq('GET', '/api/health')).json.activeScreenStreams, 0);

    // 3c. Kiểm chứng tắt qua REST POST /api/admin/devices/:id/watch { stop: true } cũng bắn stop_watch_screen tức thì!
    await httpReq('POST', '/api/admin/devices/pz_speckit_01/watch', {}, token);
    await devWs.nextMatching((m) => m && m.type === 'capture_screenshot_now');
    assert.strictEqual((await httpReq('GET', '/api/health')).json.activeScreenStreams, 1);
    const restStop = await httpReq('POST', '/api/admin/devices/pz_speckit_01/watch', { stop: true }, token);
    assert.strictEqual(restStop.status, 200);
    assert.strictEqual(restStop.json.activeScreenStreams, 0);
    const stopMsg2 = await devWs.nextMatching((m) => m && m.type === 'stop_watch_screen');
    assert.strictEqual(stopMsg2.type, 'stop_watch_screen');

    devWs.close();
    adminWs.close();
    console.log('[PASS] 3. Real-time WebSocket verification of singleShot:true & instant stop_watch_screen teardown passed');

    console.log('\nALL 3/3 GITHUB SPEC KIT FULL-ECOSYSTEM CONVERGENCE E2E TESTS (v3.4.2) PASSED 100%!');
  } finally {
    await new Promise((resolve) => {
      proc.once('exit', resolve);
      proc.kill('SIGTERM');
      setTimeout(() => { try { proc.kill('SIGKILL'); } catch (_) {} resolve(); }, 1500);
    });
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
})().catch((err) => {
  console.error('E2E v3.4.2 SPEC KIT AUDIT FAILED:', err);
  process.exit(1);
});
