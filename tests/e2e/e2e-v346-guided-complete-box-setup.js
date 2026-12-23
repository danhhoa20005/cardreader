'use strict';
const __env = require('./_env');


const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const zlib = require('zlib');
const vm = require('vm');
const { spawn } = require('child_process');

const SERVER_DIR = __env.SERVER_DIR;
const SERVER_JS = path.join(SERVER_DIR, 'cardreader-central-server.js');
const SERVER_VER_JSON = path.join(SERVER_DIR, 'server-version.json');
const PORT = 15846;
const ADMIN_PASS = 'AdminCompleteSetup_v346!';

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
        resolve({ status: res.statusCode, headers: res.headers, text, json });
      });
    });
    req.on('error', reject);
    if (payload !== null) req.write(payload);
    req.end();
  });
}

(async () => {
  // 1. Hot-OTA Manifest v3.4.6 & SHA-256 check
  const verManifest = JSON.parse(fs.readFileSync(SERVER_VER_JSON, 'utf8'));
  const actualSha = crypto.createHash('sha256').update(fs.readFileSync(SERVER_JS)).digest('hex');
  assert.ok(verManifest.version >= '3.4.6', 'Expected server-version.json version >= 3.4.6');
  assert.strictEqual(verManifest.sha256, actualSha, 'server-version.json sha256 must match cardreader-central-server.js');
  console.log('[PASS] 1. Hot-OTA Manifest v' + verManifest.version + ' & SHA-256 integrity verified');

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cmis-e2e-v346-setup-'));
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
    assert(health && health.version >= '3.4.6', 'Expected running server >= v3.4.6, got ' + (health && health.version));

    // 2. Portal HTML zero ${ leak + inline vm.Script compilation + Guided Setup markers
    const portalRes = await httpReq('GET', '/', null, { 'Accept-Encoding': 'br, gzip' });
    assert.strictEqual(portalRes.status, 200);
    assert(!portalRes.text.includes('${'), 'Zero template literal leaks in ADMIN_PORTAL_HTML');
    const scripts = [...portalRes.text.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)];
    scripts.forEach((m, idx) => {
      if (m[1].trim()) new vm.Script(m[1], { filename: `portal-v346-${idx}.js` });
    });

    const requiredMarkers = [
      'id="qsuStepByStepGuide"',
      'Quy trình đầy đủ khi mới lắp đặt 1 TV Box:',
      'Bước 1 · Chọn đủ Địa bàn &amp; Đơn vị lắp đặt',
      'Bước 2 · Đặt Tên định danh &amp; Vị trí lắp đặt TV Box',
      'Bước 3 · Chọn Hệ thống phần mềm &amp; Tài khoản trường',
      'id="qsuValidationBox"',
      '1. Quy trình chuẩn 4 bước khi mới cài đặt 1 TV Box (Bắt buộc nhập đầy đủ thông tin)'
    ];
    for (const marker of requiredMarkers) {
      assert(portalRes.text.includes(marker), 'Missing v3.4.6 marker: ' + marker);
    }
    console.log('[PASS] 2. Hot-OTA 3-Layer Gate & Portal v3.4.6 Step-by-Step Setup UI markers verified');

    // 3. Login & enforce mandatory complete fields in POST /api/admin/quick-setup (requireComplete: true)
    const loginRes = await httpReq('POST', '/api/auth/login', { username: 'admin', password: ADMIN_PASS });
    assert.strictEqual(loginRes.status, 200);
    const authHeaders = { Authorization: 'Bearer ' + loginRes.json.token };

    const mac = 'A8:5E:45:34:60:01';
    const basePayload = {
      lookupIdentifier: mac,
      deviceCategory: 'TV_BOX',
      preCreateIfMissing: true,
      requireComplete: true
    };

    // 3a. Missing 4-tier unit
    const rMissingUnit = await httpReq('POST', '/api/admin/quick-setup', {
      ...basePayload,
      skipBranchChange: true,
      name: 'BOX-HN-KD-01',
      location: 'Cổng chính',
      systemMode: 'DONTRA',
      username: 'th_kimdong',
      password: 'Password123!'
    }, authHeaders);
    assert.strictEqual(rMissingUnit.status, 400);
    assert.strictEqual(rMissingUnit.json.missingField, 'unit');

    // 3b. Missing location
    const rMissingLoc = await httpReq('POST', '/api/admin/quick-setup', {
      ...basePayload,
      provinceId: 'Hà Nội',
      wardId: 'Phường Cầu Giấy',
      schoolId: '__NEW__',
      branchId: '__NEW__',
      newSchoolName: 'Trường Tiểu học Kim Đồng',
      newBranchName: 'Cơ sở chính',
      name: 'BOX-HN-KD-01',
      location: '',
      systemMode: 'DONTRA',
      username: 'th_kimdong',
      password: 'Password123!'
    }, authHeaders);
    assert.strictEqual(rMissingLoc.status, 400);
    assert.strictEqual(rMissingLoc.json.missingField, 'location');

    // 3c. Missing systemMode
    const rMissingSys = await httpReq('POST', '/api/admin/quick-setup', {
      ...basePayload,
      provinceId: 'Hà Nội',
      wardId: 'Phường Cầu Giấy',
      schoolId: '__NEW__',
      branchId: '__NEW__',
      newSchoolName: 'Trường Tiểu học Kim Đồng',
      newBranchName: 'Cơ sở chính',
      name: 'BOX-HN-KD-01',
      location: 'Cổng chính',
      systemMode: '',
      username: 'th_kimdong',
      password: 'Password123!'
    }, authHeaders);
    assert.strictEqual(rMissingSys.status, 400);
    assert.strictEqual(rMissingSys.json.missingField, 'systemMode');

    // 3d. Missing username
    const rMissingUser = await httpReq('POST', '/api/admin/quick-setup', {
      ...basePayload,
      provinceId: 'Hà Nội',
      wardId: 'Phường Cầu Giấy',
      schoolId: '__NEW__',
      branchId: '__NEW__',
      newSchoolName: 'Trường Tiểu học Kim Đồng',
      newBranchName: 'Cơ sở chính',
      name: 'BOX-HN-KD-01',
      location: 'Cổng chính',
      systemMode: 'DONTRA',
      username: '',
      password: 'Password123!'
    }, authHeaders);
    assert.strictEqual(rMissingUser.status, 400);
    assert.strictEqual(rMissingUser.json.missingField, 'username');

    // 3e. Missing password on brand-new box
    const rMissingPass = await httpReq('POST', '/api/admin/quick-setup', {
      ...basePayload,
      provinceId: 'Hà Nội',
      wardId: 'Phường Cầu Giấy',
      schoolId: '__NEW__',
      branchId: '__NEW__',
      newSchoolName: 'Trường Tiểu học Kim Đồng',
      newBranchName: 'Cơ sở chính',
      name: 'BOX-HN-KD-01',
      location: 'Cổng chính',
      systemMode: 'DONTRA',
      username: 'th_kimdong',
      password: ''
    }, authHeaders);
    assert.strictEqual(rMissingPass.status, 400);
    assert.strictEqual(rMissingPass.json.missingField, 'password');
    console.log('[PASS] 3. Mandatory validation rejects incomplete unit, location, systemMode, username, and password');

    // 4. Complete payload succeeds & subsequent edit preserves stored password
    const rComplete = await httpReq('POST', '/api/admin/quick-setup', {
      ...basePayload,
      provinceId: 'Hà Nội',
      wardId: 'Phường Cầu Giấy',
      schoolId: '__NEW__',
      branchId: '__NEW__',
      newSchoolName: 'Trường Tiểu học Kim Đồng',
      newBranchName: 'Cơ sở chính',
      name: 'BOX-HN-KD-01',
      autoName: false,
      location: 'Cổng chính',
      systemMode: 'DONTRA',
      username: 'th_kimdong',
      password: 'Password123!'
    }, authHeaders);
    assert.strictEqual(rComplete.status, 200);
    assert.strictEqual(rComplete.json.ok, true);
    assert.strictEqual(rComplete.json.device.name, 'BOX-HN-KD-01');
    assert.strictEqual(rComplete.json.device.location, 'Cổng chính');
    assert.strictEqual(rComplete.json.device.config.username, 'th_kimdong');
    assert.strictEqual(rComplete.json.device.config.hasPassword, true);

    // Subsequent update on existing device with stored password succeeds without re-typing password
    const rEdit = await httpReq('POST', '/api/admin/quick-setup', {
      deviceKeys: [rComplete.json.device.deviceId],
      requireComplete: true,
      skipBranchChange: true,
      name: 'BOX-HN-KD-01',
      autoName: false,
      location: 'Cổng phụ',
      systemMode: 'DONTRA',
      username: 'th_kimdong',
      password: ''
    }, authHeaders);
    assert.strictEqual(rEdit.status, 200);
    assert.strictEqual(rEdit.json.device.location, 'Cổng phụ');
    assert.strictEqual(rEdit.json.device.config.hasPassword, true);
    console.log('[PASS] 4. Complete setup saves 100% identity & credentials and preserves stored password on later edits');

    console.log('ALL E2E v3.4.6 GUIDED COMPLETE BOX SETUP TESTS PASSED (4/4)!');
  } finally {
    await new Promise((resolve) => {
      proc.once('exit', resolve);
      proc.kill('SIGTERM');
      setTimeout(resolve, 1500);
    });
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
})().catch((err) => {
  console.error('E2E v3.4.6 FAILED:', err);
  process.exit(1);
});
