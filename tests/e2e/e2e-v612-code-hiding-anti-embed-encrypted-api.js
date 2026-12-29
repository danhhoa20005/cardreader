#!/usr/bin/env node
'use strict';
/**
 * ============================================================================
 * E2E v6.1.2 — ẨN MÃ NGUỒN / REPO, CHỐNG NHÚNG IFRAME TUYỆT ĐỐI & MÃ HOÁ API 2048-BIT DH
 * ============================================================================
 * Kiểm chứng thực tế trên tiến trình Server chạy độc lập:
 *   1. Chống nhúng trang tuyệt đối: X-Frame-Options: DENY, CSP frame-ancestors 'none',
 *      CORP/COOP same-origin, chặn Sec-Fetch-Dest: iframe (403) & Sec-Fetch-Site: cross-site (403),
 *      và frame-buster đồng bộ ngay đầu <head>.
 *   2. Ẩn mã nguồn & tệp nội bộ: chặn 404 mọi truy vấn /.env, /.git, /backend/*, /tests/*,
 *      /package.json, /server-version.json, /cardreader-central-server.js, /*.bat, /*.command, /*.md;
 *      chặn 403 khi gõ trực tiếp URL file .js trên trình duyệt (Sec-Fetch-Dest: document);
 *      xóa sạch HTML/JS comment & ẩn hoàn toàn repo GitHub danhhoa20005/* khỏi giao diện và API.
 *   3. Ẩn thông tin hạ tầng trên /api/health đối với truy cập công khai từ Internet (chỉ trả {ok:true,status:'online'}).
 *   4. Mã hoá API đầu-cuối CMIS-ENC-v1 (RFC 3526 2048-bit Diffie-Hellman + SHA256-CTR + HMAC-SHA256):
 *      - Chặn 403 ENCRYPTED_API_REQUIRED khi gọi API dạng rõ từ ngoài Internet.
 *      - Mã hoá 2 chiều toàn bộ Login & Overview (0 lộ mật khẩu / JSON trên đường truyền).
 *      - Chặn phát lại gói tin (401 API_REPLAY_DETECTED) & chặn sửa dữ liệu mã hoá (401 API_CIPHER_INTEGRITY_FAILED).
 *      - Cấp tín hiệu 419 X-CMIS-Cipher-Reset: 1 để trình duyệt tự bắt tay khóa mới khi Server khởi động nóng.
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

const ROOT = path.resolve(__dirname, '..', '..');
const SERVER_JS = path.join(ROOT, 'cardreader-central-server.js');

const DH_PRIME_2048 = BigInt('0x' +
  'FFFFFFFFFFFFFFFFC90FDAA22168C234C4C6628B80DC1CD1' +
  '29024E088A67CC74020BBEA63B139B22514A08798E3404DD' +
  'EF9519B3CD3A431B302B0A6DF25F14374FE1356D6D51C245' +
  'E485B576625E7EC6F44C42E9A637ED6B0BFF5CB6F406B7ED' +
  'EE386BFB5A899FA5AE9F24117C4B1FE649286651ECE45B3D' +
  'C2007CB8A163BF0598DA48361C55D39A69163FA8FD24CF5F' +
  '83655D23DCA3AD961C62F356208552BB9ED529077096966D' +
  '670C354E4ABC9804F1746C08CA18217C32905E462E36CE3B' +
  'E39E772C180E86039B2783A2EC07A28FB5C55DF06F4C52C9' +
  'DE2BCBF6955817183995497CEA956AE515D2261898FA0510' +
  '15728E5A8AACAA68FFFFFFFFFFFFFFFF');

function modPow(base, exp, mod) {
  let res = 1n;
  let b = base % mod;
  let e = exp;
  while (e > 0n) {
    if (e & 1n) res = (res * b) % mod;
    e >>= 1n;
    b = (b * b) % mod;
  }
  return res;
}

function xorCtr(encKeyBuf, ivBuf, dataBuf) {
  const out = Buffer.allocUnsafe(dataBuf.length);
  const blockIn = Buffer.allocUnsafe(52);
  encKeyBuf.copy(blockIn, 0, 0, 32);
  ivBuf.copy(blockIn, 32, 0, 16);
  let ctr = 0;
  for (let off = 0; off < dataBuf.length; off += 32) {
    blockIn.writeUInt32BE(ctr >>> 0, 48);
    ctr = (ctr + 1) >>> 0;
    const ks = crypto.createHash('sha256').update(blockIn).digest();
    const end = Math.min(32, dataBuf.length - off);
    for (let j = 0; j < end; j++) out[off + j] = dataBuf[off + j] ^ ks[j];
  }
  return out;
}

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

function rawHttp(port, method, urlPath, headers = {}, bodyStr = null) {
  return new Promise((resolve, reject) => {
    const hdrs = { ...headers };
    if (bodyStr !== null) {
      hdrs['Content-Length'] = Buffer.byteLength(bodyStr, 'utf8');
      if (!hdrs['Content-Type']) hdrs['Content-Type'] = 'application/json';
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

(async () => {
  console.log('=== CMIS v6.1.2 E2E: Code Hiding, Anti-Embed & 2048-bit DH Encrypted API ===');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cmis-e2e-v612-'));
  const port = await findFreePort();
  let proc = null;

  try {
    proc = spawn(process.execPath, [SERVER_JS], {
      cwd: ROOT,
      env: {
        ...process.env,
        PORT: String(port),
        HOST: '127.0.0.1',
        DATA_DIR: tmpDir,
        MONGODB_ENABLED: '0',
        TRUST_PROXY: '1',
        ADMIN_PASSWORD: 'SecureTestAdmin123',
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

    // 1. KIỂM CHỨNG CHỐNG NHÚNG IFRAME TUYỆT ĐỐI
    const rootRes = await rawHttp(port, 'GET', '/');
    assert.strictEqual(rootRes.status, 200);
    assert.strictEqual(rootRes.headers['x-frame-options'], 'DENY', 'Trang chủ phải đặt X-Frame-Options: DENY');
    assert.ok(String(rootRes.headers['content-security-policy'] || '').includes("frame-ancestors 'none'"), 'CSP phải khóa frame-ancestors none');
    assert.strictEqual(rootRes.headers['cross-origin-resource-policy'], 'same-origin');
    assert.strictEqual(rootRes.headers['cross-origin-opener-policy'], 'same-origin');
    assert.strictEqual(rootRes.headers['referrer-policy'], 'no-referrer');
    assert.ok(rootRes.text.includes('CMIS_EMBED_DENIED'), 'HTML phải nhúng sẵn frame-buster ngay đầu <head>');
    assert.ok(!rootRes.text.includes('<!--'), 'HTML trả về trình duyệt phải xóa sạch toàn bộ HTML comments');
    assert.ok(!rootRes.text.includes('danhhoa20005/'), 'HTML trả về trình duyệt không được lộ repo GitHub nội bộ');

    const iframeAttempt = await rawHttp(port, 'GET', '/', { 'Sec-Fetch-Dest': 'iframe' });
    assert.strictEqual(iframeAttempt.status, 403, 'Phải chặn 403 ngay khi có website cố nhúng / vào <iframe>');

    const crossSiteAttempt = await rawHttp(port, 'GET', '/web/cmis-ux.js', { 'Sec-Fetch-Site': 'cross-site' });
    assert.strictEqual(crossSiteAttempt.status, 403, 'Phải chặn 403 khi trang ngoài nhúng chéo tài nguyên JS');
    console.log('[PASS] 1/4 Chống nhúng Iframe / Cross-Site (X-Frame-Options: DENY + CSP frame-ancestors none + Frame-Buster)');

    // 2. KIỂM CHỨNG ẨN MÃ NGUỒN, TỆP HỆ THỐNG & REDACT /api/health CÔNG KHAI
    const sensitivePaths = [
      '/.env',
      '/.git/HEAD',
      '/backend/server.js',
      '/backend/mongodb-store.js',
      '/tests/run-all.js',
      '/package.json',
      '/server-version.json',
      '/cardreader-central-server.js',
      '/README.md',
      '/ARCHITECTURE.md',
      '/server.bat',
      '/CAI_DAT_SERVER_24x7_MAC_LINUX.command',
      '/.server-master.key',
      '/cardreader-central-db.json'
    ];
    for (const p of sensitivePaths) {
      const r = await rawHttp(port, 'GET', p);
      assert.strictEqual(r.status, 404, `Đường dẫn nhạy cảm ${p} phải bị ẩn hoàn toàn (404), nhận được ${r.status}`);
    }

    const directJsNav = await rawHttp(port, 'GET', '/frontend/core/portal-core.js', {
      'Sec-Fetch-Dest': 'document',
      'Sec-Fetch-Mode': 'navigate'
    });
    assert.strictEqual(directJsNav.status, 403, 'Mở trực tiếp URL mã nguồn .js trên thanh địa chỉ trình duyệt phải bị chặn 403');

    const directBundleNav = await rawHttp(port, 'GET', '/web/cmis-ux.js', {
      'Sec-Fetch-Dest': 'document',
      'Sec-Fetch-Mode': 'navigate'
    });
    assert.strictEqual(directBundleNav.status, 403, 'Mở trực tiếp URL /web/cmis-ux.js trên thanh địa chỉ phải bị chặn 403');

    const bundleAsScript = await rawHttp(port, 'GET', '/web/cmis-ux.js', {
      'Sec-Fetch-Dest': 'script',
      'X-Forwarded-For': '203.0.113.88'
    });
    assert.strictEqual(bundleAsScript.status, 200);
    assert.strictEqual(bundleAsScript.headers['x-cmis-asset-source'], undefined, 'Không được lộ header x-cmis-asset-source ra Internet công khai');
    assert.ok(!bundleAsScript.text.includes('danhhoa20005/'), 'Bundle UX JS không được lộ tên repo GitHub nội bộ');

    const pubHealth = await rawHttp(port, 'GET', '/api/health', { 'X-Forwarded-For': '203.0.113.88' });
    assert.strictEqual(pubHealth.status, 200);
    assert.deepStrictEqual(pubHealth.json, { ok: true, status: 'online' }, '/api/health công khai từ Internet không được lộ version, port, DB hay số lượng thiết bị');
    console.log('[PASS] 2/4 Ẩn 100% mã nguồn, tệp hệ thống, comment, tên repo & che thông tin hạ tầng /api/health công khai');

    // 3. CHẶN GỌI API DẠNG RÕ TỪ INTERNET (BẮT BUỘC MÃ HOÁ CMIS-ENC-v1)
    const plainWanLogin = await rawHttp(
      port,
      'POST',
      '/api/auth/login',
      { 'X-Forwarded-For': '203.0.113.88' },
      JSON.stringify({ username: 'admin', password: 'SecureTestAdmin123' })
    );
    assert.strictEqual(plainWanLogin.status, 403);
    assert.strictEqual(plainWanLogin.json && plainWanLogin.json.error, 'ENCRYPTED_API_REQUIRED');
    console.log('[PASS] 3/4 Chặn 100% truy vấn API không mã hoá từ bên ngoài Internet (403 ENCRYPTED_API_REQUIRED)');

    // 4. KIỂM CHỨNG BẮT TAY 2048-BIT DIFFIE-HELLMAN, MÃ HOÁ 2 CHIỀU, CHỐNG SỬA & CHỐNG REPLAY
    const privA = BigInt('0x' + crypto.randomBytes(32).toString('hex'));
    const pubAHex = modPow(2n, privA, DH_PRIME_2048).toString(16).padStart(512, '0');
    const hsRes = await rawHttp(
      port,
      'POST',
      '/api/auth/handshake',
      { 'X-Forwarded-For': '203.0.113.88' },
      JSON.stringify({ v: 1, clientPub: pubAHex })
    );
    assert.strictEqual(hsRes.status, 200);
    assert.ok(hsRes.json && hsRes.json.ok && hsRes.json.kid && hsRes.json.serverPub);

    const kid = hsRes.json.kid;
    const sharedHex = modPow(BigInt('0x' + hsRes.json.serverPub), privA, DH_PRIME_2048).toString(16).padStart(512, '0');
    const baseKey = crypto.createHash('sha256').update(`CMIS-DH-2048-v1|${kid}|${sharedHex}`, 'utf8').digest();

    function buildEncryptedCall(method, canonPath, bodyObj, bearer = '', customNonce = null) {
      const reqKey = crypto.createHmac('sha256', baseKey).update(`CMIS-REQ-KEY|${bearer}`, 'utf8').digest();
      const ts = Date.now();
      const nonce = customNonce || crypto.randomBytes(12).toString('hex');
      const sig = crypto.createHmac('sha256', reqKey).update(`${method}|${canonPath}|${ts}|${nonce}`, 'utf8').digest('hex');
      const headers = {
        'X-Forwarded-For': '203.0.113.88',
        'X-CMIS-Cipher': 'v1',
        'X-CMIS-Kid': kid,
        'X-CMIS-Ts': String(ts),
        'X-CMIS-Nonce': nonce,
        'X-CMIS-Sig': sig
      };
      if (bearer) headers['Authorization'] = `Bearer ${bearer}`;
      let wireBody = null;
      if (bodyObj !== null) {
        const ivBuf = crypto.randomBytes(16);
        const ivHex = ivBuf.toString('hex');
        const encKey = crypto.createHmac('sha256', reqKey).update(`c2s-enc|${ivHex}`, 'utf8').digest();
        const macKey = crypto.createHmac('sha256', reqKey).update(`c2s-mac|${ivHex}`, 'utf8').digest();
        const ctB64 = xorCtr(encKey, ivBuf, Buffer.from(JSON.stringify(bodyObj), 'utf8')).toString('base64');
        const tag = crypto.createHmac('sha256', macKey)
          .update(`REQ|${method}|${canonPath}|${ts}|${nonce}|${ivHex}|${ctB64}`, 'utf8')
          .digest('hex');
        wireBody = JSON.stringify({ _cmisEnc: 'v1', iv: ivHex, ts, nonce, ct: ctB64, tag });
      }
      return { headers, wireBody, reqKey, ts, nonce };
    }

    function decryptServerEnvelope(resp, method, canonPath, reqKey) {
      assert.strictEqual(resp.headers['x-cmis-cipher'], 'v1', 'Phản hồi từ Server phải bật cờ mã hoá X-CMIS-Cipher: v1');
      assert.strictEqual(resp.json && resp.json._cmisEnc, 'v1', 'Body trên đường truyền phải là bản mã _cmisEnc=v1');
      const env = resp.json;
      const macKey = crypto.createHmac('sha256', reqKey).update(`s2c-mac|${env.iv}`, 'utf8').digest();
      const expTag = crypto.createHmac('sha256', macKey)
        .update(`RESP|${method}|${canonPath}|${env.ts}|${env.iv}|${env.ct}`, 'utf8')
        .digest('hex');
      assert.strictEqual(env.tag, expTag, 'Chữ ký HMAC-SHA256 phản hồi từ Server phải khớp tuyệt đối');
      const encKey = crypto.createHmac('sha256', reqKey).update(`s2c-enc|${env.iv}`, 'utf8').digest();
      const plain = xorCtr(encKey, Buffer.from(env.iv, 'hex'), Buffer.from(env.ct, 'base64')).toString('utf8');
      return JSON.parse(plain);
    }

    // 4A. Đăng nhập mã hoá 2 chiều (mật khẩu không xuất hiện trong gói tin trên mạng)
    const loginCall = buildEncryptedCall('POST', '/api/auth/login', {
      username: 'admin',
      password: 'SecureTestAdmin123'
    });
    assert.ok(!loginCall.wireBody.includes('SecureTestAdmin123'), 'Mật khẩu tuyệt đối không được nằm dạng rõ trên đường truyền');
    const encLoginRes = await rawHttp(port, 'POST', '/api/auth/login', loginCall.headers, loginCall.wireBody);
    assert.strictEqual(encLoginRes.status, 200);
    assert.ok(!encLoginRes.text.includes('"token"'), 'Token phiên tuyệt đối không được nằm dạng rõ trong phản hồi HTTP');
    const loginPlain = decryptServerEnvelope(encLoginRes, 'POST', '/api/auth/login', loginCall.reqKey);
    assert.strictEqual(loginPlain.ok, true);
    assert.ok(loginPlain.token && loginPlain.token.length >= 32);

    // 4B. Chống tấn công phát lại (Replay Attack) cùng gói tin đã bắt được
    const replayRes = await rawHttp(port, 'POST', '/api/auth/login', loginCall.headers, loginCall.wireBody);
    assert.strictEqual(replayRes.status, 401);

    // 4C. Chống sửa đổi bản mã trên đường truyền (Tamper Detection)
    const tamperCall = buildEncryptedCall('POST', '/api/auth/login', { username: 'admin', password: 'SecureTestAdmin123' });
    const parsedEnv = JSON.parse(tamperCall.wireBody);
    parsedEnv.ct = (parsedEnv.ct[0] === 'A' ? 'B' : 'A') + parsedEnv.ct.slice(1);
    const tamperRes = await rawHttp(port, 'POST', '/api/auth/login', tamperCall.headers, JSON.stringify(parsedEnv));
    assert.strictEqual(tamperRes.status, 401);

    // 4D. Gọi /api/admin/overview mã hoá 2 chiều + xác nhận đã ẩn sạch tên repo GitHub trong dữ liệu giải mã
    const ovCall = buildEncryptedCall('GET', '/api/admin/overview', null, loginPlain.token);
    const encOvRes = await rawHttp(port, 'GET', '/api/admin/overview', ovCall.headers);
    assert.strictEqual(encOvRes.status, 200);
    const ovPlain = decryptServerEnvelope(encOvRes, 'GET', '/api/admin/overview', ovCall.reqKey);
    assert.strictEqual(ovPlain.ok, true);
    assert.strictEqual(ovPlain.serverOta.repo, '', 'Không được trả tên repo GitHub ra JSON overview');
    assert.strictEqual(ovPlain.serverOta.currentSha, '', 'Không được trả mã SHA mã nguồn ra JSON overview');

    // 4E. Gửi kid hết hạn -> Server trả 419 + X-CMIS-Cipher-Reset: 1
    const staleRes = await rawHttp(port, 'GET', '/api/admin/overview', {
      ...ovCall.headers,
      'X-CMIS-Kid': 'expired_unknown_kid_001'
    });
    assert.strictEqual(staleRes.status, 419);
    assert.strictEqual(staleRes.headers['x-cmis-cipher-reset'], '1');
    console.log('[PASS] 4/4 Mã hoá API 2 chiều 2048-bit DH (Login + Overview + Chống Replay + Chống Tamper + Tự đồng bộ lại khóa 419)');

    console.log('=== ALL CMIS v6.1.2 SECURITY & ENCRYPTED API TESTS PASSED ===');
  } finally {
    if (proc) {
      await new Promise((resolve) => {
        proc.once('exit', resolve);
        proc.kill('SIGTERM');
        setTimeout(() => { try { proc.kill('SIGKILL'); } catch (_) {} resolve(); }, 1500);
      });
    }
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
})().catch((err) => {
  console.error('[FAIL]', err && err.stack ? err.stack : err);
  process.exit(1);
});
