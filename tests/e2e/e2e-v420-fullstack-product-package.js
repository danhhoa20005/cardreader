'use strict';
const __env = require('./_env');
/**
 * v4.2.0 — Kiểm chứng Product Full-Stack Hoàn Chỉnh (Backend + Frontend + Đóng gói ZIP chạy độc lập 100%):
 *  1. Đầy đủ cấu trúc `backend/` + `frontend/` + `web/` + `deploy/`, toàn bộ file JS biên dịch hợp lệ,
 *     `server-version.json` chứa đủ danh mục `productFiles` (>= 30 tệp) khớp 100% SHA-256 thực tế trên đĩa.
 *  2. Tầng HTTP Backend phục vụ trực tiếp toàn bộ tài nguyên `/frontend/*` (index.html, portal-core.css, portal-core.js, modules)
 *     và chặn đứng 100% tấn công leo thư mục (`/frontend/../package.json` -> 404).
 *  3. Đóng gói ZIP qua `backend/pack-release-zip.js`: giải nén gói ZIP ra một thư mục trống hoàn toàn mới,
 *     khởi chạy trực tiếp `node backend/server.js` -> Server lên `200 OK` tại `/`, `/frontend/index.html`, `/api/health`,
 *     đồng thời gói ZIP sạch tuyệt đối (0 chứa `.git/`, `tests/`, `backups/`, `cardreader-central-db.json`, `.server-master.key`).
 */
const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const vm = require('vm');
const { execFileSync, spawn } = require('child_process');

const ROOT = __env.SERVER_DIR;

function httpGet(port, urlPath) {
  return new Promise((resolve, reject) => {
    const req = http.get({ host: '127.0.0.1', port, path: urlPath, timeout: 4000 }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, text: Buffer.concat(chunks).toString('utf8') }));
    });
    req.on('error', reject);
    req.on('timeout', () => req.destroy(new Error('timeout')));
  });
}

(async () => {
  // 1. Kiểm tra kiến trúc Backend + Frontend + Manifest `productFiles`
  const requiredFiles = [
    'backend/server.js',
    'backend/github-product-ota.js',
    'backend/pack-release-zip.js',
    'frontend/index.html',
    'frontend/styles/portal-core.css',
    'frontend/styles/cmis-ux.css',
    'frontend/core/portal-core.js',
    'frontend/modules/01-ia-router.js',
    'frontend/modules/05-alerts-settings.js',
    'frontend/modules/06-guide-theme.js',
    'frontend/modules/07-region-workspace.js',
    'frontend/public/favicon.svg',
    'frontend/public/manifest.webmanifest',
    'deploy/cmis.service',
    'deploy/install-vps-cmis.sh',
    'deploy/nginx-cmis.conf'
  ];
  for (const rel of requiredFiles) {
    assert.ok(fs.existsSync(path.join(ROOT, rel)), 'Thiếu tệp kiến trúc Full-Stack: ' + rel);
  }
  const coreJs = fs.readFileSync(path.join(ROOT, 'frontend', 'core', 'portal-core.js'), 'utf8');
  new vm.Script(coreJs, { filename: 'frontend/core/portal-core.js' });

  const meta = JSON.parse(fs.readFileSync(path.join(ROOT, 'server-version.json'), 'utf8'));
  assert.strictEqual(meta.version, __env.EXPECTED_VERSION);
  assert.ok(Array.isArray(meta.productFiles) && meta.productFiles.length >= 30, 'server-version.json phải chứa danh mục productFiles >= 30 tệp');
  for (const item of meta.productFiles) {
    const abs = path.join(ROOT, item.path);
    assert.ok(fs.existsSync(abs), 'Tệp trong productFiles phải tồn tại: ' + item.path);
    const actualSha = crypto.createHash('sha256').update(fs.readFileSync(abs)).digest('hex');
    assert.strictEqual(actualSha, item.sha256, 'SHA-256 trong productFiles không khớp: ' + item.path);
  }
  console.log(`[PASS] 1/3 Kiến trúc Full-Stack (${meta.productFiles.length} tệp Backend + Frontend) đồng bộ 100% SHA-256 trong server-version.json`);

  // 2 & 3. Đóng gói ZIP sạch -> giải nén sang thư mục mới tinh -> khởi chạy `node backend/server.js` từ bản giải nén
  const tmpWork = fs.mkdtempSync(path.join(os.tmpdir(), 'cmis-product-zip-e2e-'));
  const zipOut = path.join(tmpWork, 'CMIS_Product_Test.zip');
  const extractDir = path.join(tmpWork, 'extracted');
  fs.mkdirSync(extractDir, { recursive: true });

  let proc = null;
  try {
    execFileSync(process.execPath, [path.join(ROOT, 'backend', 'pack-release-zip.js'), `--out=${zipOut}`, '--public-template-only'], {
      cwd: ROOT,
      encoding: 'utf8',
      timeout: 30000
    });
    assert.ok(fs.existsSync(zipOut) && fs.statSync(zipOut).size > 400 * 1024, 'File ZIP đóng gói không hợp lệ');

    const zipList = execFileSync('unzip', ['-l', zipOut], { encoding: 'utf8' });
    for (const forbidden of ['.git/', 'tests/e2e/', 'cardreader-central-db.json', '.server-master.key', 'backups/', 'mongodb-data/']) {
      assert.ok(!zipList.includes(forbidden), 'Gói ZIP sản phẩm KHÔNG được chứa dữ liệu cục bộ/file dev: ' + forbidden);
    }
    for (const mustHave of [
      'Server_TrungTam/backend/server.js',
      'Server_TrungTam/backend/mongodb-store.js',
      'Server_TrungTam/backend/github-product-ota.js',
      'Server_TrungTam/node_modules/mongodb/package.json',
      'Server_TrungTam/frontend/index.html',
      'Server_TrungTam/frontend/core/portal-core.js',
      'Server_TrungTam/frontend/styles/portal-core.css',
      'Server_TrungTam/CAI_DAT_SERVER_24x7_WINDOWS.bat',
      'Server_TrungTam/CAI_DAT_SERVER_24x7_MAC_LINUX.command',
      'Server_TrungTam/Cong_Cu_Mo_Khoa_TVBox/Cai_Dat_TVBox_1_Lan_Vinh_Vien.bat'
    ]) {
      assert.ok(zipList.includes(mustHave), 'Gói ZIP thiếu tệp sản phẩm bắt buộc: ' + mustHave);
    }
    console.log('[PASS] 2/3 Gói ZIP chứa đầy đủ Backend + Frontend + Bộ cài 1-click + Công cụ TV Box và sạch 100% file rác/DB cũ');

    execFileSync('unzip', ['-q', zipOut, '-d', extractDir]);
    const unpackedRoot = path.join(extractDir, 'Server_TrungTam');
    const port = 19400 + Math.floor(Math.random() * 400);
    proc = spawn(process.execPath, [path.join(unpackedRoot, 'backend', 'server.js')], {
      cwd: unpackedRoot,
      env: {
        ...process.env,
        PORT: String(port),
        DATA_DIR: unpackedRoot,
        CR_NO_SUPERVISOR: '1',
        CR_SKIP_AUTOSTART_TUNNEL: '1',
        CR_DISABLE_MDNS: '1'
      },
      stdio: 'ignore'
    });

    let up = false;
    for (let i = 0; i < 120 && !up; i++) {
      try {
        const h = await httpGet(port, '/api/health');
        if (h.status === 200 && JSON.parse(h.text).version === __env.EXPECTED_VERSION) up = true;
      } catch (_) {}
      if (!up) await new Promise((r) => setTimeout(r, 120));
    }
    assert.ok(up, 'Server giải nén từ ZIP không khởi động được qua backend/server.js');

    const rootRes = await httpGet(port, '/');
    assert.strictEqual(rootRes.status, 200);
    assert.ok(rootRes.text.includes('data-theme="light"'), 'Trang chủ phải mặc định giao diện Sáng');

    const feHtml = await httpGet(port, '/frontend/index.html');
    assert.strictEqual(feHtml.status, 200);
    assert.ok(feHtml.text.includes('/frontend/styles/portal-core.css') && feHtml.text.includes('/frontend/core/portal-core.js'));

    const feCore = await httpGet(port, '/frontend/core/portal-core.js');
    assert.strictEqual(feCore.status, 200);
    assert.ok(feCore.text.length > 100000);

    // Chặn leo thư mục (Path Traversal)
    const trav = await httpGet(port, '/frontend/..%2Fpackage.json');
    assert.strictEqual(trav.status, 404, 'Phải chặn truy cập leo thư mục ra ngoài frontend/');
    console.log('[PASS] 3/3 Giải nén ZIP sang thư mục mới & chạy `node backend/server.js` hoạt động hoàn hảo 100% (/, /frontend/*, /api/health)');
  } finally {
    if (proc) {
      await new Promise((resolve) => {
        proc.once('exit', resolve);
        proc.kill('SIGTERM');
        setTimeout(() => { try { proc.kill('SIGKILL'); } catch (_) {} resolve(); }, 1500);
      });
    }
    fs.rmSync(tmpWork, { recursive: true, force: true });
  }

  console.log('\nALL 3/3 v4.2.0 FULL-STACK PRODUCT & ZIP DEPLOYMENT E2E CHECKS PASSED');
})().catch((e) => {
  console.error('[FAIL]', e && e.stack ? e.stack : e);
  process.exit(1);
});
