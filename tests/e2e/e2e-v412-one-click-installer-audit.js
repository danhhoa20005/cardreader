'use strict';
const __env = require('./_env');
/**
 * v4.1.2 — Kiểm chứng bộ cài 1-file bấm là tự cài + tự chạy hoàn chỉnh (macOS / Linux / Windows):
 *  1. Thư mục gốc Server_TrungTam chỉ còn đúng 1 file cài & chạy Server cho mỗi hệ điều hành
 *     (CAI_DAT_SERVER_24x7_WINDOWS.bat và CAI_DAT_SERVER_24x7_MAC_LINUX.command), không còn 3 file Chay_Web_Tong_* trùng lặp.
 *  2. Cú pháp bash -n chuẩn 100%, có quyền thực thi +x, không lộ/in mật khẩu mặc định admin123.
 *  3. Cờ CLI `--ensure-cloudflared` chạy độc lập thoát mã 0 gọn sạch (không kẹt supervisor).
 *  4. Thực chạy trọn luồng 6 bước của `CAI_DAT_SERVER_24x7_MAC_LINUX.command` trong môi trường HOME cô lập -> `[6/6] THANH CONG!` & `HOAN TAT 100%!`.
 */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { execFileSync, spawn } = require('child_process');

const SERVER_DIR = __env.SERVER_DIR;
const SERVER_JS = path.join(SERVER_DIR, 'cardreader-central-server.js');
const MAC_SCRIPT = path.join(SERVER_DIR, 'CAI_DAT_SERVER_24x7_MAC_LINUX.command');
const WIN_SCRIPT = path.join(SERVER_DIR, 'CAI_DAT_SERVER_24x7_WINDOWS.bat');

function httpGet(port, urlPath) {
  return new Promise((resolve, reject) => {
    const r = http.get({ host: '127.0.0.1', port, path: urlPath, timeout: 3000 }, (res) => {
      let b = '';
      res.on('data', (c) => { b += c; });
      res.on('end', () => resolve({ status: res.statusCode, body: b }));
    });
    r.on('error', reject);
    r.on('timeout', () => r.destroy(new Error('timeout')));
  });
}

(async () => {
  // 1. Đúng 1 file cài & chạy Server mỗi hệ điều hành (đã dọn sạch 3 file Chay_Web_Tong_* trùng)
  assert.ok(fs.existsSync(MAC_SCRIPT), 'Thiếu CAI_DAT_SERVER_24x7_MAC_LINUX.command');
  assert.ok(fs.existsSync(WIN_SCRIPT), 'Thiếu CAI_DAT_SERVER_24x7_WINDOWS.bat');
  for (const dup of ['Chay_Web_Tong_Mac.command', 'Chay_Web_Tong_Windows.bat', 'chay-web-tong-linux.sh']) {
    assert.ok(!fs.existsSync(path.join(SERVER_DIR, dup)), `File trùng lặp ${dup} phải được loại bỏ để chỉ còn 1 file bấm chạy duy nhất`);
  }
  console.log('[PASS] 1/4 Đã hợp nhất gọn còn đúng 1 file bấm cài & chạy Server cho mỗi hệ điều hành');

  // 2. Kiểm tra cú pháp bash, quyền +x và nội dung an toàn của cả 2 bộ cài
  execFileSync('bash', ['-n', MAC_SCRIPT]);
  if (process.platform !== 'win32') {
    const mode = fs.statSync(MAC_SCRIPT).mode;
    assert.ok((mode & 0o111) !== 0, 'CAI_DAT_SERVER_24x7_MAC_LINUX.command phải có quyền thực thi (+x)');
  }
  const macTxt = fs.readFileSync(MAC_SCRIPT, 'utf8');
  const winTxt = fs.readFileSync(WIN_SCRIPT, 'utf8');
  assert.ok(!macTxt.includes('admin123'), 'Script Mac/Linux không được in mật khẩu mặc định admin123');
  assert.ok(!winTxt.includes('admin123'), 'Script Windows không được in mật khẩu mặc định admin123');
  assert.ok(macTxt.includes('--ensure-cloudflared') && winTxt.includes('--ensure-cloudflared'), 'Bộ cài phải tự chuẩn bị công cụ Cloudflare Tunnel');
  assert.ok(winTxt.includes('cmis-ensure-running.ps1'), 'Bộ cài Windows phải dùng cơ chế chống trùng tiến trình cmis-ensure-running.ps1');
  console.log('[PASS] 2/4 Cú pháp bash -n hợp lệ, quyền +x đầy đủ, 0 in admin123, tích hợp Cloudflare Tunnel & chống trùng tiến trình');

  // 3. Kiểm chứng CLI `--ensure-cloudflared` trong DATA_DIR cô lập (thoát mã 0 ngay, không treo supervisor)
  const tmpData = fs.mkdtempSync(path.join(os.tmpdir(), 'cmis-e2e-cf-cli-'));
  try {
    const cliOut = execFileSync(process.execPath, [SERVER_JS, '--ensure-cloudflared'], {
      cwd: tmpData,
      env: { ...process.env, DATA_DIR: tmpData, CLOUDFLARE_TUNNEL_TOKEN: '' },
      encoding: 'utf8',
      timeout: 8000
    });
    assert.ok(cliOut.includes('[OK]'), 'Cờ --ensure-cloudflared phải trả [OK]: ' + cliOut);
  } finally {
    fs.rmSync(tmpData, { recursive: true, force: true });
  }
  console.log('[PASS] 3/4 Cờ CLI `--ensure-cloudflared` chạy độc lập thoát mã 0 chuẩn xác');

  // 4. Thực chạy trọn 6 bước của `CAI_DAT_SERVER_24x7_MAC_LINUX.command` với HOME cô lập
  if (process.platform !== 'win32') {
    const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'cmis-e2e-1click-home-'));
    const tmpSrvData = fs.mkdtempSync(path.join(os.tmpdir(), 'cmis-e2e-1click-data-'));
    const port = 19510 + Math.floor(Math.random() * 250);
    const proc = spawn(process.execPath, [SERVER_JS], {
      cwd: SERVER_DIR,
      env: {
        ...process.env,
        PORT: String(port),
        DATA_DIR: tmpSrvData,
        CR_NO_SUPERVISOR: '1',
        CR_SKIP_AUTOSTART_TUNNEL: '1'
      },
      stdio: 'ignore'
    });
    try {
      let up = false;
      for (let i = 0; i < 100 && !up; i++) {
        try { up = (await httpGet(port, '/api/health')).status === 200; } catch (_) {}
        if (!up) await new Promise((r) => setTimeout(r, 120));
      }
      assert.ok(up, 'Server test chưa sẵn sàng');

      const runOut = execFileSync('bash', [MAC_SCRIPT], {
        cwd: SERVER_DIR,
        env: {
          ...process.env,
          HOME: tmpHome,
          PORT: String(port),
          DATA_DIR: tmpSrvData,
          CMIS_KEEP_EXISTING_DAEMON: '1',
          CMIS_SKIP_CLOUDFLARED: '1',
          CMIS_NO_OPEN_BROWSER: '1',
          CMIS_NO_DESKTOP_SHORTCUT: '1'
        },
        encoding: 'utf8',
        timeout: 15000
      });
      assert.ok(runOut.includes('[1/6] OK Node.js'), 'Thiếu bước 1/6');
      assert.ok(runOut.includes('[6/6] THANH CONG!'), 'Thiếu bước 6/6: ' + runOut);
      assert.ok(runOut.includes('HOAN TAT 100%!'), 'Thiếu thông báo hoàn tất 100%');
      if (process.platform === 'darwin') {
        const plist = path.join(tmpHome, 'Library', 'LaunchAgents', 'com.cardreader.centralserver.plist');
        assert.ok(fs.existsSync(plist), 'Phải sinh file LaunchAgent plist trong HOME');
        const plistTxt = fs.readFileSync(plist, 'utf8');
        assert.ok(plistTxt.includes(path.join(SERVER_DIR, 'bin')), 'LaunchAgent PATH phải chứa thư mục bin của Server');
      }
      console.log('[PASS] 4/4 Thực chạy 6/6 bước bộ cài 1-file thành công 100% (sinh LaunchAgent chuẩn PATH + xác minh /api/health)');
    } finally {
      await new Promise((resolve) => {
        proc.once('exit', resolve);
        proc.kill('SIGTERM');
        setTimeout(() => { try { proc.kill('SIGKILL'); } catch (_) {} resolve(); }, 1200);
      });
      fs.rmSync(tmpHome, { recursive: true, force: true });
      fs.rmSync(tmpSrvData, { recursive: true, force: true });
    }
  }

  console.log('\nALL 4/4 v4.1.2 ONE-CLICK INSTALLER & SERVER COMPLETENESS CHECKS PASSED');
})().catch((e) => {
  console.error('[FAIL]', e && e.stack ? e.stack : e);
  process.exit(1);
});
