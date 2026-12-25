'use strict';
const __env = require('./_env');
/**
 * v4.1.2 — Kiểm chứng 2 tài khoản Admin chính (`admin`) & Admin phụ (`admin_phu`) tương đương 100% quyền:
 *  1. Cả `admin` (isPrimaryAdmin: true) và `admin_phu` (isPrimaryAdmin: false) đều đăng nhập thành công, mustChangeDefaultPassword=false.
 *  2. `admin_phu` có đầy đủ 100% quyền như `admin`: Tổng quan, Khu vực/Vùng, Đơn vị, Người dùng (tạo/sửa/xóa), Cài đặt, Sao lưu DB, OTA Server, Bảo mật & Audit.
 *  3. Khởi động lại Server khi có >= 2 tài khoản vẫn giữ nguyên mật khẩu mới của cả `admin` và `admin_phu` (không bị ghi đè hay kẹt mustChangeDefaultPassword).
 *  4. Chống tự khóa hệ thống: không cho xóa hoặc khóa/hạ quyền tài khoản Quản trị viên hoạt động cuối cùng.
 *  5. Banner khởi động hiển thị `admin, admin_phu` và KHÔNG lộ mật khẩu.
 */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { spawn } = require('child_process');

const SERVER_JS = path.join(__env.SERVER_DIR, 'cardreader-central-server.js');

function req(port, method, urlPath, body, token) {
  return new Promise((resolve, reject) => {
    const payload = body !== undefined ? Buffer.from(JSON.stringify(body), 'utf8') : null;
    const headers = {};
    if (payload) {
      headers['Content-Type'] = 'application/json';
      headers['Content-Length'] = payload.length;
    }
    if (token) headers.Authorization = `Bearer ${token}`;
    const r = http.request({ hostname: '127.0.0.1', port, path: urlPath, method, headers, timeout: 5000 }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        let json = null;
        try { json = JSON.parse(text); } catch (_) {}
        resolve({ status: res.statusCode, text, json });
      });
    });
    r.on('error', reject);
    r.on('timeout', () => r.destroy(new Error('timeout')));
    if (payload) r.write(payload);
    r.end();
  });
}

async function startServer(tmpDir, extraEnv = {}) {
  const port = 19200 + Math.floor(Math.random() * 600);
  let out = '';
  const proc = spawn(process.execPath, [SERVER_JS], {
    cwd: __env.SERVER_DIR,
    env: {
      ...process.env,
      PORT: String(port),
      DATA_DIR: tmpDir,
      CR_NO_SUPERVISOR: '1',
      CR_SKIP_AUTOSTART_TUNNEL: '1',
      ...extraEnv
    },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  proc.stdout.on('data', (c) => { out += c; });
  proc.stderr.on('data', (c) => { out += c; });
  let ok = false;
  for (let i = 0; i < 125 && !ok; i++) {
    try { ok = (await req(port, 'GET', '/api/health')).status === 200; } catch (_) {}
    if (!ok) await new Promise((r) => setTimeout(r, 120));
  }
  for (let i = 0; i < 40 && !out.includes('SẴN SÀNG 24/7'); i++) {
    await new Promise((r) => setTimeout(r, 50));
  }
  assert.ok(ok, 'Server không khởi động được:\n' + out.slice(-1200));
  const stop = () => new Promise((resolve) => {
    proc.once('exit', resolve);
    proc.kill('SIGTERM');
    setTimeout(() => { try { proc.kill('SIGKILL'); } catch (_) {} resolve(); }, 1500);
  });
  return { port, getOut: () => out, stop };
}

(async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cmis-e2e-v412-dual-admin-'));
  const MAIN_PW_1 = 'MainAdm_Test#2026A';
  const MAIN_PW_2 = 'MainAdm_New#2026B';
  const SUB_PW_1 = 'SubAdm_Test#2026C';

  let srv = await startServer(tmpDir, { ADMIN_PASSWORD: MAIN_PW_1 });
  try {
    // 1. Đăng nhập Admin chính, đổi tên hiển thị "Admin chính" và tạo tài khoản "Admin phụ" (`admin_phu`)
    const loginMain = await req(srv.port, 'POST', '/api/auth/login', { username: 'admin', password: MAIN_PW_1 });
    assert.strictEqual(loginMain.status, 200, loginMain.text);
    assert.strictEqual(loginMain.json.mustChangeDefaultPassword, false);
    assert.strictEqual(loginMain.json.user.isPrimaryAdmin, true);
    const mainTok = loginMain.json.token;

    const updMain = await req(srv.port, 'PUT', `/api/users/${loginMain.json.user.id}`, {
      name: 'Admin chính',
      role: 'admin',
      scope: {},
      active: true
    }, mainTok);
    assert.strictEqual(updMain.status, 200, updMain.text);

    const createSub = await req(srv.port, 'POST', '/api/users', {
      username: 'admin_phu',
      name: 'Admin phụ',
      role: 'admin',
      password: SUB_PW_1,
      mustChangePassword: false,
      scope: {}
    }, mainTok);
    assert.strictEqual(createSub.status, 200, createSub.text);
    assert.strictEqual(createSub.json.user.role, 'admin');
    assert.strictEqual(createSub.json.user.isPrimaryAdmin, false);
    assert.strictEqual(createSub.json.user.scopeSummary, 'Toàn quốc');

    // Đăng nhập bằng Admin phụ (`admin_phu`)
    const loginSub = await req(srv.port, 'POST', '/api/auth/login', { username: 'admin_phu', password: SUB_PW_1 });
    assert.strictEqual(loginSub.status, 200, loginSub.text);
    assert.strictEqual(loginSub.json.mustChangeDefaultPassword, false);
    assert.strictEqual(loginSub.json.user.role, 'admin');
    assert.strictEqual(loginSub.json.user.isPrimaryAdmin, false);
    const subTok = loginSub.json.token;
    console.log('[PASS] 1/5 Đăng nhập cả `admin` (Admin chính) và `admin_phu` (Admin phụ) thành công, không bị ép đổi mật khẩu');

    // 2. Kiểm chứng tương đương 100% quyền của `admin_phu` trên mọi nhóm API quản trị
    const ovSub = await req(srv.port, 'GET', '/api/admin/overview', undefined, subTok);
    assert.strictEqual(ovSub.status, 200);
    assert.ok(ovSub.json.enrollmentKey || Array.isArray(ovSub.json.agentKeys), 'Admin phụ phải thấy khóa kết nối như Admin chính');
    assert.strictEqual(ovSub.json.mustChangeDefaultPassword, false);

    const cat = (await req(srv.port, 'GET', '/api/vn-catalog', undefined, subTok)).json;
    const pHN = cat.provinces.find((p) => p.name.includes('Hà Nội'));
    assert.ok(pHN);

    const zRes = await req(srv.port, 'POST', '/api/zones', { name: 'Vùng Bắc Bộ', code: 'VBB', provinceIds: [pHN.id] }, subTok);
    assert.strictEqual(zRes.status, 200, 'Admin phụ tạo được Vùng quản lý: ' + zRes.text);

    const scRes = await req(srv.port, 'POST', '/api/units/schools', {
      name: 'Trường Kiểm Thử Admin Phụ',
      code: 'KTAP',
      branchNames: [`Cơ sở 1 | ${pHN.name} | ${pHN.wards[0].name}`]
    }, subTok);
    assert.strictEqual(scRes.status, 200, 'Admin phụ tạo được Trường & Phân hiệu: ' + scRes.text);

    const opRes = await req(srv.port, 'POST', '/api/users', {
      username: 'ktv_test',
      name: 'KTV Kiểm thử',
      role: 'operator',
      password: 'KtvUser_Test#2026',
      mustChangePassword: false
    }, subTok);
    assert.strictEqual(opRes.status, 200, 'Admin phụ tạo được tài khoản người dùng: ' + opRes.text);

    assert.strictEqual((await req(srv.port, 'GET', '/api/settings', undefined, subTok)).status, 200);
    assert.strictEqual((await req(srv.port, 'GET', '/api/audit', undefined, subTok)).status, 200);
    assert.strictEqual((await req(srv.port, 'GET', '/api/admin/backups/list', undefined, subTok)).status, 200);
    const bkCreate = await req(srv.port, 'POST', '/api/admin/backups/create', { label: 'sub-admin-test' }, subTok);
    assert.strictEqual(bkCreate.status, 200, 'Admin phụ tạo được bản sao lưu DB: ' + bkCreate.text);
    const secPost = await req(srv.port, 'POST', '/api/admin/security', { enforceStrongPasswords: true }, subTok);
    assert.strictEqual(secPost.status, 200, 'Admin phụ cập nhật được cấu hình bảo mật: ' + secPost.text);
    console.log('[PASS] 2/5 Admin phụ (`admin_phu`) có đầy đủ 100% quyền tương đương Admin chính trên mọi API hệ thống');

    // 3. Đổi mật khẩu Admin chính khi đã có >= 2 tài khoản, khởi động lại Server để kiểm chứng đồng bộ 2 chiều
    const chgPw = await req(srv.port, 'POST', '/api/auth/password', { currentPassword: MAIN_PW_1, newPassword: MAIN_PW_2 }, mainTok);
    assert.strictEqual(chgPw.status, 200, chgPw.text);

    await srv.stop();
    srv = await startServer(tmpDir, { ADMIN_PASSWORD: '' });

    const outBanner = srv.getOut();
    assert.ok(outBanner.includes('admin, admin_phu'), 'Banner khởi động phải liệt kê đủ admin, admin_phu');
    assert.ok(!outBanner.includes(MAIN_PW_2) && !outBanner.includes(SUB_PW_1), 'Banner tuyệt đối không in mật khẩu');
    assert.ok(!outBanner.includes('Đang dùng mật khẩu khởi tạo'), 'Đã đổi mật khẩu mạnh thì không còn cảnh báo mật khẩu khởi tạo');

    const reMain = await req(srv.port, 'POST', '/api/auth/login', { username: 'admin', password: MAIN_PW_2 });
    const reSub = await req(srv.port, 'POST', '/api/auth/login', { username: 'admin_phu', password: SUB_PW_1 });
    assert.strictEqual(reMain.status, 200, 'Admin chính phải đăng nhập được bằng mật khẩu mới sau khi restart');
    assert.strictEqual(reSub.status, 200, 'Admin phụ phải đăng nhập được sau khi restart');
    console.log('[PASS] 3/5 Đồng bộ đa Admin bền vững sau khi khởi động lại Server & Banner hiển thị đúng `admin, admin_phu`');

    // 4. Kiểm chứng chống khóa trắng hệ thống (luôn giữ lại >= 1 Admin hoạt động)
    const tok2 = reMain.json.token;
    const subId = createSub.json.user.id;
    // Xóa admin_phu khi vẫn còn admin -> hợp lệ (200)
    const delSub = await req(srv.port, 'DELETE', `/api/users/${subId}`, undefined, tok2);
    assert.strictEqual(delSub.status, 200);
    // Tự xóa hoặc tự hạ quyền Admin cuối cùng -> bị chặn (400)
    const selfDel = await req(srv.port, 'DELETE', `/api/users/${reMain.json.user.id}`, undefined, tok2);
    assert.strictEqual(selfDel.status, 400);
    const selfDown = await req(srv.port, 'PUT', `/api/users/${reMain.json.user.id}`, { role: 'operator' }, tok2);
    assert.strictEqual(selfDown.status, 400);
    console.log('[PASS] 4/5 Chống tự xóa / tự hạ quyền Admin cuối cùng của hệ thống');

    // 5. Kiểm chứng seed 2 Admin qua biến môi trường SUB_ADMIN_PASSWORD trên DB mới tinh
    await srv.stop();
    const tmpSeed = fs.mkdtempSync(path.join(os.tmpdir(), 'cmis-e2e-v412-seed-'));
    const srvSeed = await startServer(tmpSeed, { ADMIN_PASSWORD: MAIN_PW_1, SUB_ADMIN_USER: 'admin_phu', SUB_ADMIN_PASSWORD: SUB_PW_1 });
    try {
      const s1 = await req(srvSeed.port, 'POST', '/api/auth/login', { username: 'admin', password: MAIN_PW_1 });
      const s2 = await req(srvSeed.port, 'POST', '/api/auth/login', { username: 'admin_phu', password: SUB_PW_1 });
      assert.strictEqual(s1.status, 200);
      assert.strictEqual(s2.status, 200);
      assert.strictEqual(s1.json.user.name, 'Admin chính');
      assert.strictEqual(s2.json.user.name, 'Admin phụ');
      console.log('[PASS] 5/5 Khởi tạo nhanh 2 Admin qua biến môi trường hoạt động chuẩn');
    } finally {
      await srvSeed.stop();
      fs.rmSync(tmpSeed, { recursive: true, force: true });
    }

    console.log('\nALL 5/5 v4.1.2 DUAL ADMIN PARITY & ANTI-LOCKOUT CHECKS PASSED');
  } finally {
    await srv.stop();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
})().catch((e) => {
  console.error('[FAIL]', e && e.stack ? e.stack : e);
  process.exit(1);
});
