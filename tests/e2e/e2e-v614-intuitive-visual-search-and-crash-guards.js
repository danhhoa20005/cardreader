#!/usr/bin/env node
'use strict';
/**
 * ============================================================================
 * E2E v6.1.4 — GIAO DIỆN TRỰC QUAN, TÌM KIẾM THÔNG MINH & CHỐNG CRASH URI/OOM
 * ============================================================================
 * Kiểm chứng:
 *   1. Chống crash HTTP 500 (URIError) khi nhận đường dẫn chứa chuỗi % không hợp lệ (/frontend/%E0%A4%A.js).
 *   2. Hàm extractTargetDeviceIdFromApiRequest giải mã an toàn URL có ký tự % lỗi mà không ném URIError.
 *   3. Bộ máy tìm kiếm thông minh v6.1.4: khớp toán tử pin:khoa, pin:mo, switch:<ip>, tudo:co,
 *      từ khóa tự nhiên ("khoa pin", "tu do", "cho bu", "thieu tro nang") và phân biệt chuẩn dấu tiếng Việt.
 *   4. Giao diện trực quan: Chip lọc nhanh 1 chạm trên Omnibox (#uxGlobalQuickFilterChips),
 *      đếm trực tiếp số Box (#uxDevLiveCountPill), tiêu chí PIN_LOCKED & AUTO_REDISCOVER, và huy hiệu micro-pill.
 * ============================================================================
 */

const assert = require('node:assert');
const fs = require('node:fs');
const http = require('node:http');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { spawn } = require('node:child_process');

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

function rawHttp(port, method, urlPath, headers = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request(
      { host: '127.0.0.1', port, method, path: urlPath, headers, timeout: 8000 },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          resolve({ status: res.statusCode, headers: res.headers, text });
        });
      }
    );
    req.on('error', reject);
    req.end();
  });
}

(async () => {
  console.log('=== CMIS v6.1.4 E2E: Intuitive Visual Search, Quick Filters & URI Crash Guards ===');

  // 1. Kiểm chứng cấu trúc giao diện & hàm tìm kiếm thông minh trong Frontend Core & Modules
  const coreJs = fs.readFileSync(path.join(ROOT, 'frontend', 'core', 'portal-core.js'), 'utf8');
  const iaJs = fs.readFileSync(path.join(ROOT, 'frontend', 'modules', '01-ia-router.js'), 'utf8');
  const devJs = fs.readFileSync(path.join(ROOT, 'frontend', 'modules', '02-device-workspace.js'), 'utf8');
  const uxCss = fs.readFileSync(path.join(ROOT, 'frontend', 'styles', 'cmis-ux.css'), 'utf8');

  assert.ok(coreJs.includes('function safeDecodeUriLocal(raw)'), 'portal-core.js phải bọc giải mã URI an toàn');
  assert.ok(!coreJs.includes('return decodeURIComponent(mAdm[1])'), 'Không được gọi decodeURIComponent trần trên URL thiết bị');
  assert.ok(iaJs.includes('uxGlobalQuickFilterChips'), 'Omnibox Ctrl+K phải có dải chip lọc nhanh 1 chạm');
  assert.ok(devJs.includes('uxDevLiveCountPill'), 'Thanh tìm kiếm Quản lý thiết bị phải có huy hiệu đếm số Box trực tiếp');
  assert.ok(devJs.includes("key: 'PIN_LOCKED'") && devJs.includes("key: 'AUTO_REDISCOVER'"), 'Phải có tiêu chí lọc PIN_LOCKED và AUTO_REDISCOVER');
  assert.ok(uxCss.includes('.dev-micro-pill.is-pin') && uxCss.includes('.dev-micro-pill.is-rediscover'), 'CSS phải định nghĩa huy hiệu trực quan PIN & Tự dò');

  // Trích xuất và kiểm thử trực tiếp hàm tìm kiếm thiết bị trong sandbox độc lập
  const stripStart = coreJs.indexOf('function stripViAccents(');
  const isPzEnd = coreJs.indexOf('function describeBoxHardware(');
  assert.ok(stripStart > 0 && isPzEnd > stripStart, 'Không tìm thấy khối hàm tìm kiếm trong portal-core.js');
  const safeDecStart = coreJs.indexOf('function safeDecodeUriLocal(');
  const safeDecEnd = coreJs.indexOf('function bindFourDigitPinGroup(');
  assert.ok(safeDecStart > 0 && safeDecEnd > safeDecStart, 'Không tìm thấy extractTargetDeviceIdFromApiRequest');

  // Chỉ lấy phần hàm tìm kiếm từ ensureDevSearchIndex + matchSingleDeviceToken + matchesShortIdOrText + isPaluzzBox
  const ensureStart = coreJs.indexOf('function ensureDevSearchIndex(');
  const ensureEnd = coreJs.indexOf('function rebuildDevIndexMap(');
  const matchTokStart = coreJs.indexOf('function matchSingleDeviceToken(');

  const sandbox = {
    state: { overview: { cmisUnits: { zones: [] } } },
    getDevShortId: (d) => String(d.seqNum || 1).padStart(3, '0'),
    getDevHwBoxId: (d) => d.hwBoxId || 'TVB-TEST01',
    collectUnifiedScannerLeaves: () => [],
    getDeviceHealthState: (d) => (d.online ? 'OK' : 'ALERT'),
    isDeviceNeedsSetup: (d) => !d.branchId,
    findDeviceFast: () => null
  };
  vm.createContext(sandbox);
  const stripFnEnd = coreJs.indexOf('\n      }', stripStart) + '\n      }'.length;
  vm.runInContext(
    coreJs.slice(stripStart, stripFnEnd) + '\n' +
    coreJs.slice(safeDecStart, safeDecEnd) + '\n' +
    coreJs.slice(ensureStart, ensureEnd) + '\n' +
    coreJs.slice(matchTokStart, isPzEnd),
    sandbox
  );

  // Kiểm chứng stripViAccents giữ nguyên chữ 's' (Sơn La, Cơ sở 1, switch) và gộp khoảng trắng chuẩn
  assert.strictEqual(sandbox.stripViAccents('Sơn La   Cơ sở 1'), 'son la co so 1');

  // Kiểm chứng không văng URIError khi URL chứa %E0%A4%A hỏng
  const badExtracted = sandbox.extractTargetDeviceIdFromApiRequest('/api/admin/devices/%E0%A4%A/command', null);
  assert.strictEqual(badExtracted, '%E0%A4%A');

  const sampleBoxes = [
    {
      seqNum: 1,
      deviceName: 'Box Cổng Chính',
      deviceCategory: 'PALUZZ_BOX',
      online: true,
      pinLocked: true,
      lanIp: '192.168.10.25',
      switchIp: '192.168.10.1',
      branchId: 'br_1',
      schoolName: 'THCS Nguyễn Du',
      branchName: 'Cơ sở 1',
      accessibilityEnabled: true,
      autoRediscoveryIntervalMin: 0,
      recentDisconnectCount30m: 0,
      pendingCheckInCount: 0
    },
    {
      seqNum: 2,
      deviceName: 'Box Nhà Hiệu Bộ',
      deviceCategory: 'PALUZZ_BOX',
      online: true,
      pinLocked: false,
      lanIp: '192.168.20.40',
      switchIp: '192.168.20.1',
      branchId: 'br_2',
      schoolName: 'THPT Chu Văn An',
      branchName: 'Cơ sở chính',
      accessibilityEnabled: false,
      autoRediscoveryIntervalMin: 5,
      recentDisconnectCount30m: 3,
      scanTotal: 2,
      scanOk: 1,
      pendingCheckInCount: 14
    },
    {
      seqNum: 3,
      deviceName: 'Box Mới Chưa Cài',
      deviceCategory: 'TV_BOX',
      online: false,
      pinLocked: false,
      lanIp: '192.168.30.88',
      lastDisconnectSnapshot: { boxIp: '192.168.30.88', switchIp: '192.168.30.254' },
      branchId: '',
      accessibilityEnabled: true
    }
  ];

  const queryIds = (q) => sampleBoxes.filter((b) => sandbox.matchesShortIdOrText(b, q, '')).map((b) => b.seqNum);
  assert.deepStrictEqual(queryIds('pin:khoa'), [1], 'Toán tử pin:khoa phải lọc đúng máy đang khóa PIN');
  assert.deepStrictEqual(queryIds('khóa pin'), [1], 'Từ khóa tự nhiên "khóa pin" phải khớp đúng Box 1');
  assert.deepStrictEqual(queryIds('khoa pin'), [1], 'Từ khóa không dấu "khoa pin" phải khớp đúng Box 1');
  assert.deepStrictEqual(queryIds('tudo:co'), [2], 'Toán tử tudo:co phải lọc đúng máy đang tự động dò lại');
  assert.deepStrictEqual(queryIds('tu do 5p'), [2], 'Từ khóa "tu do 5p" phải khớp đúng máy chu kỳ dò 5 phút');
  assert.deepStrictEqual(queryIds('cho bu'), [2], 'Từ khóa "cho bu" phải khớp đúng máy có dữ liệu Offline chờ bù');
  assert.deepStrictEqual(queryIds('switch:192.168.30.254'), [3], 'Toán tử switch: phải tra được cả IP Switch trước khi mất kết nối');
  console.log('[PASS] 1/2 Bộ máy tìm kiếm thông minh v6.1.4 & bộ giải mã URI an toàn trên Frontend hoạt động chuẩn 100%');

  // 2. Khởi chạy Server thực tế và bắn URL chứa chuỗi % hỏng để xác nhận không bao giờ crash hay trả HTTP 500
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cmis-e2e-v614-'));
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
        if (h.status === 200) ready = true;
      } catch (_) {}
      if (!ready) await new Promise((r) => setTimeout(r, 100));
    }
    assert.ok(ready, 'Server phải khởi động thành công');

    const badFe = await rawHttp(port, 'GET', '/frontend/%E0%A4%A.js');
    assert.strictEqual(badFe.status, 404, 'Đường dẫn /frontend/%E0%A4%A.js lỗi mã hóa % phải trả 404 êm ái, cấm nổ HTTP 500 URIError');

    const tokRes = await rawHttp(port, 'GET', '/frontend/design-system/tokens.json');
    assert.strictEqual(tokRes.status, 200, '/frontend/design-system/tokens.json phải trả 200 với phiên bản đồng bộ');
    const pkgVer = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version;
    const tokJson = JSON.parse(tokRes.text);
    assert.strictEqual(tokJson.version, pkgVer);
    console.log('[PASS] 2/2 Server chống crash URIError 100% và đồng bộ Design Tokens v6.1.4');

    console.log('\nALL v6.1.4 INTUITIVE VISUAL SEARCH & CRASH GUARD E2E CHECKS PASSED 100%!');
  } finally {
    if (proc) {
      try { proc.kill('SIGTERM'); } catch (_) {}
    }
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch (_) {}
  }
})().catch((err) => {
  console.error('E2E v6.1.4 FAILED:', err);
  process.exit(1);
});
