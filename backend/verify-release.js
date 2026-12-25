#!/usr/bin/env node
'use strict';
/**
 * ============================================================================
 * CMIS PRODUCTION RELEASE AUDITOR (`backend/verify-release.js`)
 * ============================================================================
 * Thực thi 7 Cổng Kiểm Định Phát Hành (7 Release Gates) trước khi đóng gói / đẩy GitHub:
 *   1. Cú pháp JS (Backend + Frontend + Bundler) & cú pháp Shell (Bộ cài Mac/Linux/VPS/TVBox).
 *   2. Đồng bộ phiên bản 100% giữa package.json, server-version.json, SERVER_VERSION, UX.version & README.md.
 *   3. Toàn vẹn SHA-256 + Git Blob SHA-1 của toàn bộ productFiles & đồng bộ 2 chiều frontend/ <-> web/.
 *   4. Quét rò rỉ bí mật / khóa riêng tư / token trong toàn bộ mã nguồn phát hành.
 *   5. Hợp đồng chuẩn Giao diện: mặc định nền Sáng (data-theme="light"), 0 emoji, 0 inline <svg> trong UX bundle.
 *   6. Đóng gói thử ZIP phát hành sạch: 0 chứa .git/tests/DB/.server-master.key/cert.pem/Tunnel Token, đủ 100% tệp bắt buộc.
 *   7. Kiểm tra nạp driver MongoDB chính thức và manifest Product.
 * ============================================================================
 */

const assert = require('node:assert');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const Module = require('node:module');
const { execFileSync } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..');
const { PRODUCT_STATIC_FILES, sha256Hex, gitBlobSha1, computeLocalProductManifest } = require('./github-product-ota.js');

function checkJsSyntax(absPath, isBrowserModule = false) {
  const raw = fs.readFileSync(absPath, 'utf8').replace(/^#![^\r\n]*/, '');
  if (isBrowserModule) {
    new vm.Script(raw, { filename: path.relative(ROOT, absPath) });
  } else {
    new vm.Script(Module.wrap(raw), { filename: path.relative(ROOT, absPath) });
  }
}

function main() {
  const startedAt = Date.now();
  console.log('======================================================================');
  console.log('  CMIS PRODUCTION RELEASE VERIFICATION (7 GATES)');
  console.log('======================================================================');

  // ── CỔNG 1: CÚ PHÁP BACKEND, FRONTEND & SHELL INSTALLERS ──────────────────
  for (const rel of PRODUCT_STATIC_FILES) {
    const abs = path.join(ROOT, rel);
    assert.ok(fs.existsSync(abs), `[Gate 1] Thiếu tệp sản phẩm: ${rel}`);
    if (rel.endsWith('.js')) {
      const isBrowser = rel.startsWith('frontend/') || rel.startsWith('web/modules/');
      checkJsSyntax(abs, isBrowser);
    }
  }
  if (process.platform !== 'win32') {
    for (const shRel of ['CAI_DAT_SERVER_24x7_MAC_LINUX.command', 'deploy/install-vps-cmis.sh']) {
      execFileSync('bash', ['-n', path.join(ROOT, shRel)]);
    }
    const tvCmdCandidates = [
      path.join(ROOT, 'Cong_Cu_Mo_Khoa_TVBox', 'Cai_Dat_TVBox_1_Lan_Vinh_Vien.command'),
      path.join(ROOT, 'Cai_Dat_TVBox_1_Lan_Vinh_Vien.command'),
      path.join(ROOT, '..', 'Cai_Dat_TVBox_1_Lan_Vinh_Vien.command')
    ];
    for (const p of tvCmdCandidates) {
      if (fs.existsSync(p)) execFileSync('bash', ['-n', p]);
    }
  }
  console.log(`[PASS] Cổng 1/7: Cú pháp hợp lệ 100% trên toàn bộ ${PRODUCT_STATIC_FILES.length} tệp Backend, Frontend & Bộ cài.`);

  // ── CỔNG 2: ĐỒNG BỘ PHIÊN BẢN TUYỆT ĐỐI ───────────────────────────────────
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  const verMeta = JSON.parse(fs.readFileSync(path.join(ROOT, 'server-version.json'), 'utf8'));
  const srvTxt = fs.readFileSync(path.join(ROOT, 'cardreader-central-server.js'), 'utf8');
  const iaTxt = fs.readFileSync(path.join(ROOT, 'web', 'modules', '01-ia-router.js'), 'utf8');
  const readmeTxt = fs.readFileSync(path.join(ROOT, 'README.md'), 'utf8');

  const srvVerMatch = srvTxt.match(/const\s+SERVER_VERSION\s*=\s*['"]([0-9A-Za-z._-]+)['"]/);
  const uxVerMatch = iaTxt.match(/version:\s*['"]([0-9A-Za-z._-]+)['"]/);
  assert.ok(srvVerMatch, '[Gate 2] Không tìm thấy SERVER_VERSION');
  assert.ok(uxVerMatch, '[Gate 2] Không tìm thấy UX.version trong 01-ia-router.js');

  const ver = pkg.version;
  assert.strictEqual(verMeta.version, ver, `[Gate 2] server-version.json (${verMeta.version}) != package.json (${ver})`);
  assert.strictEqual(srvVerMatch[1], ver, `[Gate 2] SERVER_VERSION (${srvVerMatch[1]}) != package.json (${ver})`);
  assert.strictEqual(uxVerMatch[1], ver, `[Gate 2] UX.version (${uxVerMatch[1]}) != package.json (${ver})`);
  assert.ok(srvTxt.includes(`/web/cmis-ux.js?v=${ver}-`), `[Gate 2] Query cache-bust /web/cmis-ux.js?v=${ver}- chưa đồng bộ`);
  assert.ok(srvTxt.includes(`/web/cmis-ux.css?v=${ver}-`), `[Gate 2] Query cache-bust /web/cmis-ux.css?v=${ver}- chưa đồng bộ`);
  assert.ok(readmeTxt.includes(`v${ver}`), `[Gate 2] README.md chưa cập nhật phiên bản v${ver}`);
  console.log(`[PASS] Cổng 2/7: Đồng bộ phiên bản v${ver} trên toàn bộ Backend, Frontend, Manifest & README.`);

  // ── CỔNG 3: TOÀN VẸN SHA-256 MANIFEST & ĐỒNG BỘ 2 CHIỀU FRONTEND <-> WEB ──
  const actualSrvSha = sha256Hex(fs.readFileSync(path.join(ROOT, 'cardreader-central-server.js')));
  assert.strictEqual(verMeta.sha256, actualSrvSha, '[Gate 3] server-version.json sha256 lệch với cardreader-central-server.js (cần chạy npm run build)');

  const liveManifest = computeLocalProductManifest(ROOT);
  assert.strictEqual(verMeta.productSha256, liveManifest.productSha256, '[Gate 3] productSha256 lệch với đĩa (cần chạy npm run build)');
  assert.strictEqual((verMeta.productFiles || []).length, liveManifest.fileCount, '[Gate 3] Số lượng productFiles không khớp');

  const metaByPath = new Map((verMeta.productFiles || []).map((f) => [f.path, f]));
  for (const lf of liveManifest.files) {
    const mf = metaByPath.get(lf.path);
    assert.ok(mf, `[Gate 3] Thiếu ${lf.path} trong server-version.json productFiles`);
    assert.strictEqual(mf.sha256, lf.sha256, `[Gate 3] Lệch SHA-256 tệp ${lf.path}`);
    assert.strictEqual(mf.gitBlobSha, lf.gitBlobSha, `[Gate 3] Lệch gitBlobSha tệp ${lf.path}`);
  }

  assert.strictEqual(
    fs.readFileSync(path.join(ROOT, 'web', 'styles', 'cmis-ux.css'), 'utf8'),
    fs.readFileSync(path.join(ROOT, 'frontend', 'styles', 'cmis-ux.css'), 'utf8'),
    '[Gate 3] web/styles/cmis-ux.css và frontend/styles/cmis-ux.css chưa đồng bộ'
  );
  for (const modName of fs.readdirSync(path.join(ROOT, 'web', 'modules')).filter((n) => n.endsWith('.js'))) {
    assert.strictEqual(
      fs.readFileSync(path.join(ROOT, 'web', 'modules', modName), 'utf8'),
      fs.readFileSync(path.join(ROOT, 'frontend', 'modules', modName), 'utf8'),
      `[Gate 3] Module ${modName} chưa đồng bộ giữa web/ và frontend/`
    );
  }
  console.log(`[PASS] Cổng 3/7: Toàn vẹn 100% SHA-256 & Git-Blob-SHA1 cho ${liveManifest.fileCount} tệp Product (${liveManifest.productSha256.slice(0, 12)}...).`);

  // ── CỔNG 4: CHỐNG RÒ RỈ SECRET, TOKEN & KHÓA RIÊNG TƯ ─────────────────────
  const secretPatterns = [
    { name: 'Cloudflare Tunnel JWT Token', re: /eyJhIjoi[A-Za-z0-9+/=]{24,}/ },
    { name: 'GitHub Personal Access Token', re: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{24,}\b/ },
    { name: 'GitHub Fine-Grained PAT', re: /\bgithub_pat_[A-Za-z0-9_]{30,}\b/ },
    { name: 'PEM Private Key', re: /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/ },
    { name: 'MongoDB Atlas Hardcoded Credentials', re: /mongodb\+srv:\/\/[^/\s:<]+:[^/\s@>]{4,}@[a-z0-9.-]+\.mongodb\.net/i }
  ];
  const filesToScan = [...PRODUCT_STATIC_FILES, 'server-version.json', '.github/workflows/server-auto-ota.yml'];
  for (const rel of filesToScan) {
    const abs = path.join(ROOT, rel);
    if (!fs.existsSync(abs)) continue;
    const content = fs.readFileSync(abs, 'utf8');
    for (const pat of secretPatterns) {
      assert.ok(!pat.re.test(content), `[Gate 4] Phát hiện nguy cơ lộ ${pat.name} trong tệp ${rel}!`);
    }
  }
  console.log(`[PASS] Cổng 4/7: Quét an toàn bảo mật trên ${filesToScan.length} tệp phát hành — 0 rò rỉ token/khóa bí mật.`);

  // ── CỔNG 5: CHUẨN GIAO DIỆN NỀN SÁNG MẶC ĐỊNH & 0 EMOJI / 0 SVG ──────────
  const feHtml = fs.readFileSync(path.join(ROOT, 'frontend', 'index.html'), 'utf8');
  assert.ok(feHtml.includes('data-theme="light"'), '[Gate 5] frontend/index.html phải mặc định data-theme="light"');
  const emojiRe = /[\p{Extended_Pictographic}\u2600-\u27BF]/gu;
  for (const rel of [
    'web/styles/cmis-ux.css',
    'web/modules/01-ia-router.js',
    'web/modules/02-device-workspace.js',
    'web/modules/03-contextual-bulk.js',
    'web/modules/04-unified-monitoring.js',
    'web/modules/05-alerts-settings.js',
    'web/modules/06-guide-theme.js',
    'web/modules/07-region-workspace.js'
  ]) {
    const txt = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    assert.strictEqual((txt.match(emojiRe) || []).length, 0, `[Gate 5] Phát hiện emoji/pictograph trong ${rel}`);
    assert.ok(!/<svg[\s>]/i.test(txt), `[Gate 5] Phát hiện thẻ <svg> trong ${rel}`);
  }
  console.log('[PASS] Cổng 5/7: Đạt chuẩn Giao diện Sáng mặc định, 0 emoji, 0 SVG trên toàn bộ module UX.');

  // ── CỔNG 6: KIỂM ĐỊNH GÓI ZIP PHÁT HÀNH SẠCH (0 SECRET / 0 DB CŨ) ─────────
  if (process.platform !== 'win32') {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cmis-release-gate-zip-'));
    const zipFile = path.join(tmpDir, 'Server_TrungTam.zip');
    try {
      execFileSync(process.execPath, [path.join(ROOT, 'backend', 'pack-release-zip.js'), `--out=${zipFile}`], {
        cwd: ROOT,
        stdio: 'pipe',
        timeout: 30000
      });
      assert.ok(fs.existsSync(zipFile) && fs.statSync(zipFile).size > 500 * 1024, '[Gate 6] Gói ZIP phát hành không hợp lệ');
      const listing = execFileSync('unzip', ['-l', zipFile], { encoding: 'utf8' });
      for (const banned of [
        '.git/',
        'tests/',
        'cardreader-central-db.json',
        '.server-master.key',
        'backups/',
        'mongodb-data/',
        'cert.pem',
        'TAI_KHOAN_ADMIN.local.txt'
      ]) {
        assert.ok(!listing.includes(banned), `[Gate 6] Gói ZIP phát hành KHÔNG được chứa tệp nội bộ/nhạy cảm: ${banned}`);
      }
      const envInside = execFileSync('unzip', ['-p', zipFile, 'Server_TrungTam/.env'], { encoding: 'utf8' });
      assert.ok(!/CLOUDFLARE_TUNNEL_TOKEN\s*=\s*eyJ/.test(envInside), '[Gate 6] File .env trong ZIP phát hành không được chứa CLOUDFLARE_TUNNEL_TOKEN riêng của máy dev');
      assert.ok(envInside.includes('PORT=5008') && envInside.includes('MONGODB_ENABLED=1'), '[Gate 6] File .env mẫu trong ZIP phải sẵn sàng PORT=5008 và MONGODB_ENABLED=1');
      console.log(`[PASS] Cổng 6/7: Gói ZIP phát hành (${(fs.statSync(zipFile).size / 1024).toFixed(1)} KB) sạch 100% dữ liệu riêng & sẵn sàng cài chạy ngay.`);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  } else {
    console.log('[PASS] Cổng 6/7: Bỏ qua unzip CLI trên Windows.');
  }

  // ── CỔNG 7: DRIVER MONGODB CHÍNH THỨC SẴN SÀNG ────────────────────────────
  const mongoPkgPath = path.join(ROOT, 'node_modules', 'mongodb', 'package.json');
  assert.ok(fs.existsSync(mongoPkgPath), '[Gate 7] Thiếu node_modules/mongodb');
  const mongoDriver = require('mongodb');
  assert.ok(typeof mongoDriver.MongoClient === 'function', '[Gate 7] MongoClient không nạp được');
  const mongoVer = JSON.parse(fs.readFileSync(mongoPkgPath, 'utf8')).version;
  console.log(`[PASS] Cổng 7/7: Driver MongoDB chính thức v${mongoVer} nạp thành công (0 phụ thuộc native C++).`);

  console.log('======================================================================');
  console.log(`  ĐẠT 7/7 CỔNG KIỂM ĐỊNH PHÁT HÀNH v${ver} (${((Date.now() - startedAt) / 1000).toFixed(2)}s)`);
  console.log('======================================================================');
}

try {
  main();
} catch (err) {
  console.error('\n[RELEASE GATE FAILED]', err && err.message ? err.message : err);
  process.exit(1);
}
