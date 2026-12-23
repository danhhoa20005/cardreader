'use strict';
const __env = require('./_env');
/**
 * v4.1.0 — Kênh tự cập nhật an toàn + cảnh báo bảo mật khi khởi động
 *  1. DB cũ đang theo nhánh `server` -> tự chuyển 1 lần sang `server-stable` (lưu xuống đĩa)
 *  2. Nhánh tuỳ chỉnh (VD `my-branch`) được giữ nguyên; đã chuyển rồi thì không ép lại (Admin có thể cố ý chọn `server`)
 *  3. DB mới tạo mặc định `server-stable`
 *  4. Banner khởi động KHÔNG in mật khẩu mặc định, có cảnh báo đổi mật khẩu & bật 2FA
 *  5. Workflow GitHub Actions: chỉ đẩy `server-stable` sau khi job test đạt; manifest/phiên bản đồng bộ
 */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { spawn } = require('child_process');

const SERVER_JS = path.join(__env.SERVER_DIR, 'cardreader-central-server.js');

function httpGet(port, p) {
  return new Promise((resolve, reject) => {
    const req = http.get({ host: '127.0.0.1', port, path: p, timeout: 3000 }, (res) => {
      let b = '';
      res.on('data', (c) => { b += c; });
      res.on('end', () => resolve({ status: res.statusCode, body: b }));
    });
    req.on('error', reject);
    req.on('timeout', () => req.destroy(new Error('timeout')));
  });
}

async function bootWithDb(label, seedDb, extraEnv) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cmis-v410-' + label + '-'));
  if (seedDb) fs.writeFileSync(path.join(tmpDir, 'cardreader-central-db.json'), JSON.stringify(seedDb), 'utf8');
  const port = 19100 + Math.floor(Math.random() * 700);
  let out = '';
  const proc = spawn(process.execPath, [SERVER_JS], {
    cwd: __env.SERVER_DIR,
    env: { ...process.env, PORT: String(port), DATA_DIR: tmpDir, CR_NO_SUPERVISOR: '1', CR_SKIP_AUTOSTART_TUNNEL: '1', ADMIN_PASSWORD: '', ...(extraEnv || {}) },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  proc.stdout.on('data', (c) => { out += c; });
  proc.stderr.on('data', (c) => { out += c; });
  let ok = false;
  for (let i = 0; i < 125 && !ok; i++) {
    try { const r = await httpGet(port, '/api/health'); ok = r.status === 200; } catch (_) {}
    if (!ok) await new Promise((r) => setTimeout(r, 120));
  }
  for (let i = 0; i < 40 && !out.includes('SẴN SÀNG 24/7'); i++) await new Promise((r) => setTimeout(r, 50));
  await new Promise((r) => setTimeout(r, 200));
  const dbOnDisk = JSON.parse(fs.readFileSync(path.join(tmpDir, 'cardreader-central-db.json'), 'utf8'));
  await new Promise((resolve) => {
    proc.once('exit', resolve);
    proc.kill('SIGTERM');
    setTimeout(() => { try { proc.kill('SIGKILL'); } catch (_) {} resolve(); }, 1500);
  });
  try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch (_) {}
  assert.ok(ok, label + ': server không khởi động. Log:\n' + out.slice(-1500));
  return { out, settings: dbOnDisk.settings || {} };
}

(async () => {
  // 1. DB cũ theo nhánh `server`
  const legacy = await bootWithDb('legacy', { schemaVersion: 2, settings: { serverGithubBranch: 'server', autoUpdateServerFromGithub: true } });
  assert.strictEqual(legacy.settings.serverGithubBranch, 'server-stable', 'DB cũ phải tự chuyển sang server-stable');
  assert.strictEqual(legacy.settings.otaStableChannelMigrated, true);
  console.log('[PASS] 1/5 DB cũ nhánh `server` -> tự chuyển sang `server-stable` và lưu xuống đĩa');

  // 2. Nhánh tuỳ chỉnh & đã chuyển rồi
  const custom = await bootWithDb('custom', { schemaVersion: 2, settings: { serverGithubBranch: 'my-branch' } });
  assert.strictEqual(custom.settings.serverGithubBranch, 'my-branch', 'Nhánh tuỳ chỉnh phải giữ nguyên');
  const chosen = await bootWithDb('chosen', { schemaVersion: 2, settings: { serverGithubBranch: 'server', otaStableChannelMigrated: true } });
  assert.strictEqual(chosen.settings.serverGithubBranch, 'server', 'Đã chuyển 1 lần rồi thì không ép lại lựa chọn của Admin');
  console.log('[PASS] 2/5 Nhánh tuỳ chỉnh được giữ; chỉ chuyển kênh đúng 1 lần');

  // 3. DB mới
  const fresh = await bootWithDb('fresh', null);
  assert.strictEqual(fresh.settings.serverGithubBranch, 'server-stable');
  console.log('[PASS] 3/5 DB mới mặc định kênh `server-stable`');

  // 4. Banner
  assert.ok(fresh.out.includes('SẴN SÀNG 24/7'), 'Thiếu banner khởi động');
  assert.ok(!fresh.out.includes('admin123'), 'Banner KHÔNG được in mật khẩu mặc định');
  assert.ok(fresh.out.includes('Đang dùng mật khẩu khởi tạo'), 'Thiếu cảnh báo đổi mật khẩu khởi tạo');
  assert.ok(fresh.out.includes('chưa bật xác thực 2 lớp (2FA)'), 'Thiếu cảnh báo bật 2FA');
  console.log('[PASS] 4/5 Banner không lộ mật khẩu, có cảnh báo đổi mật khẩu + bật 2FA');

  // 5. Workflow & manifest
  const wf = fs.readFileSync(path.join(__env.SERVER_DIR, '.github', 'workflows', 'server-auto-ota.yml'), 'utf8');
  assert.ok(/promote:[\s\S]*needs:\s*test/.test(wf), 'Job promote phải phụ thuộc job test');
  assert.ok(wf.includes('npm test'), 'Workflow phải chạy npm test');
  assert.ok(wf.includes('refs/heads/server-stable'), 'Workflow phải đẩy server-stable');
  assert.ok(!/push\s+(-f|--force)/.test(wf) && !wf.includes(':+refs') && !wf.includes('"+${'), 'Workflow không được ép ghi đè lịch sử');
  const src = fs.readFileSync(SERVER_JS, 'utf8');
  const ver = (src.match(/const SERVER_VERSION = '([^']+)'/) || [])[1];
  const meta = JSON.parse(fs.readFileSync(path.join(__env.SERVER_DIR, 'server-version.json'), 'utf8'));
  assert.strictEqual(ver, __env.EXPECTED_VERSION, 'SERVER_VERSION phải khớp package.json');
  assert.strictEqual(meta.version, ver, 'server-version.json phải khớp SERVER_VERSION');
  assert.strictEqual(meta.sha256, require('crypto').createHash('sha256').update(fs.readFileSync(SERVER_JS)).digest('hex'), 'SHA-256 manifest phải khớp (chạy npm run build)');
  assert.ok(src.includes('/web/cmis-ux.js?v=' + ver) && src.includes('/web/cmis-ux.css?v=' + ver), 'Thẻ cache-bust phải theo phiên bản');
  console.log('[PASS] 5/5 Workflow chặn bản lỗi (test -> server-stable) & manifest v' + ver + ' đồng bộ');

  console.log('\nALL 5/5 v4.1.0 SAFE-OTA CHANNEL & STARTUP SECURITY CHECKS PASSED');
})().catch((e) => { console.error('[FAIL]', e && e.stack ? e.stack : e); process.exit(1); });
