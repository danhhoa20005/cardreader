'use strict';
const __env = require('./_env');

/**
 * v5.8.7 — Kiểm chứng Định vị Bản đồ Vị trí Chuẩn & Tích hợp Google Maps Toàn diện:
 *  1. Kiểm tra mã nguồn Frontend & Backend:
 *     - Google Maps tile layers (`mt{s}.google.com/vt/lyrs=m&hl=vi&gl=VN` & `lyrs=y&hl=vi&gl=VN`),
 *       Google Maps Embed (`output=embed`), Mở Google Maps (`maps/search/?api=1&query=`),
 *       Chỉ đường (`maps/dir/?api=1&destination=`), Bản đồ Tổng quan đa điểm (`cmisOverviewGeoMapCard` / `cmisOverviewLeafMap`),
 *       Modal ghim chuẩn (`openBranchGpsModal`), nút truy cập nhanh ở Chi tiết Box (`btnUxStripBranchGps`),
 *       và bảo toàn `btnQuickPinBranchProvGps`.
 *     - Header `Permissions-Policy` mở `geolocation=(self)` cho nút lấy GPS hiện tại tại cổng trường.
 *  2. Kiểm chứng Backend API chính xác tọa độ & Bộ giải mã Google Maps (`POST /api/admin/geo/resolve`):
 *     - Tạo Phân hiệu chưa ghim tọa độ KHÔNG tự nhồi tâm Tỉnh giả vào `lat/lng` (`lat: null, lng: null, hasExactGps: false, gpsPrecision: 'unpinned'`, vẫn cấp `approxLat/approxLng`).
 *     - `POST /api/admin/geo/resolve` ưu tiên tọa độ ghim thực `!3d<lat>!4d<lng>` hơn tâm khung nhìn `@lat,lng`, giải mã DMS `21°01'42.6"N 105°51'15.1"E`, và tự đảo cặp `(Kinh độ, Vĩ độ)` bị ngược tại Việt Nam.
 *     - `PUT /api/units/branches/:id` phân biệt rõ `province_approx` vs `exact`, tự sửa tọa độ bị ngược `(lng, lat)` và cho phép xóa ghim về `unpinned`.
 *     - Phân quyền RBAC: `viewer` bị chặn `403`, `operator` & `admin` được phép `200` trên `POST /api/admin/geo/resolve`.
 *  3. Kiểm chứng Runtime các hàm Google Maps phía Client trích xuất trực tiếp từ `portal-core.js`.
 */

const assert = require('node:assert');
const fs = require('node:fs');
const http = require('node:http');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');

const SERVER_JS = path.join(__env.SERVER_DIR, 'cardreader-central-server.js');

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

function httpReq(port, method, urlPath, body, token) {
  return new Promise((resolve, reject) => {
    const payload = body !== undefined ? Buffer.from(JSON.stringify(body), 'utf8') : null;
    const headers = {};
    if (payload) {
      headers['Content-Type'] = 'application/json';
      headers['Content-Length'] = payload.length;
    }
    if (token) headers.Authorization = `Bearer ${token}`;
    const r = http.request({ hostname: '127.0.0.1', port, path: urlPath, method, headers, timeout: 6000 }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const buf = Buffer.concat(chunks);
        const text = buf.toString('utf8');
        let json = null;
        try { json = JSON.parse(text); } catch (_) {}
        resolve({ status: res.statusCode, headers: res.headers, buf, text, json });
      });
    });
    r.on('error', reject);
    r.on('timeout', () => r.destroy(new Error('timeout')));
    if (payload) r.write(payload);
    r.end();
  });
}

(async () => {
  console.log('=== E2E v5.8.7: ACCURATE GPS COORDINATES & GOOGLE MAPS INTEGRATION ===');

  // ── 1. STATIC CONTRACT AUDIT ──
  console.log('[1/3] Auditing Google Maps Tile/Embed/Modal Markers & Geolocation Policy...');
  const pkg = JSON.parse(fs.readFileSync(path.join(__env.SERVER_DIR, 'package.json'), 'utf8'));
  assert.ok(pkg.version >= '5.8.7', `package.json version (${pkg.version}) phải >= 5.8.7`);

  const coreJs = fs.readFileSync(path.join(__env.SERVER_DIR, 'frontend/core/portal-core.js'), 'utf8');
  const devWsJs = fs.readFileSync(path.join(__env.SERVER_DIR, 'frontend/modules/02-device-workspace.js'), 'utf8');
  const coreCss = fs.readFileSync(path.join(__env.SERVER_DIR, 'frontend/styles/portal-core.css'), 'utf8');
  const serverSrc = fs.readFileSync(SERVER_JS, 'utf8');

  for (const marker of [
    'https://mt{s}.google.com/vt/lyrs=m&hl=vi&gl=VN&x={x}&y={y}&z={z}',
    'https://mt{s}.google.com/vt/lyrs=y&hl=vi&gl=VN&x={x}&y={y}&z={z}',
    'https://maps.google.com/maps?q=',
    '&output=embed',
    'https://www.google.com/maps/search/?api=1&query=',
    'https://www.google.com/maps/dir/?api=1&destination=',
    'cmisOverviewGeoMapCard',
    'cmisOverviewLeafMap',
    'function openBranchGpsModal(',
    'function parseGoogleMapsLocationClient(',
    'btnQuickPinBranchProvGps'
  ]) {
    assert.ok(coreJs.includes(marker), `portal-core.js thiếu thành phần Google Maps / GPS chuẩn: ${marker}`);
  }
  assert.ok(devWsJs.includes('btnUxStripBranchGps'), '02-device-workspace.js thiếu nút Ghim / Xem vị trí Google Maps (btnUxStripBranchGps)');
  assert.ok(coreCss.includes('#cmisOverviewLeafMap') && coreCss.includes('.cmis-gmap-iframe'), 'portal-core.css thiếu style cho bản đồ tổng quan & khung Google Maps');
  assert.ok(serverSrc.includes('geolocation=(self)'), 'cardreader-central-server.js phải cho phép geolocation=(self) trong Permissions-Policy');
  assert.ok(serverSrc.includes("pathname === '/api/admin/geo/resolve'"), 'cardreader-central-server.js thiếu API /api/admin/geo/resolve');
  console.log('   ✓ Static Google Maps & Geolocation Contract PASS');

  // ── 2. LIVE BACKEND GPS PRECISION & GOOGLE MAPS RESOLVER VERIFICATION ──
  console.log('[2/3] Auditing Backend Unpinned vs Approx vs Exact GPS & POST /api/admin/geo/resolve...');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cmis-v587-'));
  const port = await findFreePort();
  const ADM_PW = 'ReleaseAdm_V587#2026';
  const proc = spawn(process.execPath, [SERVER_JS], {
    cwd: __env.SERVER_DIR,
    env: {
      ...process.env,
      PORT: String(port),
      DATA_DIR: tmpDir,
      ADMIN_PASSWORD: ADM_PW,
      MONGODB_ENABLED: '0',
      CR_NO_SUPERVISOR: '1',
      CR_SKIP_AUTOSTART_TUNNEL: '1',
      CR_DISABLE_UDP_BEACON: '1',
      CR_DISABLE_MDNS: '1'
    },
    stdio: ['ignore', 'pipe', 'pipe']
  });

  try {
    let ready = false;
    for (let i = 0; i < 120 && !ready; i++) {
      try { ready = (await httpReq(port, 'GET', '/api/health')).status === 200; } catch (_) {}
      if (!ready) await new Promise((r) => setTimeout(r, 100));
    }
    assert.ok(ready, 'Server v5.8.7 phải khởi động thành công');

    const health = await httpReq(port, 'GET', '/api/health');
    assert.ok(String(health.headers['permissions-policy'] || '').includes('geolocation=(self)'),
      'Header Permissions-Policy thực tế phải bật geolocation=(self)');

    const loginAdm = await httpReq(port, 'POST', '/api/auth/login', { username: 'admin', password: ADM_PW });
    assert.strictEqual(loginAdm.status, 200);
    const admTok = loginAdm.json.token;

    // Tạo tài khoản Operator & Viewer để kiểm chứng RBAC
    const mkOp = await httpReq(port, 'POST', '/api/users', {
      username: 'op_geo_v587',
      name: 'Kỹ thuật Định vị',
      password: 'OperatorGeo@2026',
      role: 'operator'
    }, admTok);
    assert.strictEqual(mkOp.status, 200);
    const opTok = (await httpReq(port, 'POST', '/api/auth/login', { username: 'op_geo_v587', password: 'OperatorGeo@2026' })).json.token;

    const mkVw = await httpReq(port, 'POST', '/api/users', {
      username: 'vw_geo_v587',
      name: 'Chỉ xem Bản đồ',
      password: 'ViewerGeo@2026',
      role: 'viewer'
    }, admTok);
    assert.strictEqual(mkVw.status, 200);
    const vwTok = (await httpReq(port, 'POST', '/api/auth/login', { username: 'vw_geo_v587', password: 'ViewerGeo@2026' })).json.token;

    // 2A. Tạo Trường & Phân hiệu chưa nhập lat/lng -> tuyệt đối KHÔNG nhồi tọa độ tâm Tỉnh giả
    const scRes = await httpReq(port, 'POST', '/api/units/schools', {
      name: 'Trường Tiểu học Chu Văn An',
      provinceId: 'pr_vn_01',
      wardId: 'wa_vn_00004'
    }, admTok);
    assert.strictEqual(scRes.status, 200);
    const schoolId = scRes.json.item.id;

    const brRes = await httpReq(port, 'POST', '/api/units/branches', {
      schoolId,
      provinceId: 'pr_vn_01',
      wardId: 'wa_vn_00004',
      name: 'Cơ sở Thụy Khuê',
      address: '260 Thụy Khuê, Phường Ba Đình, Hà Nội'
    }, admTok);
    assert.strictEqual(brRes.status, 200);
    assert.strictEqual(brRes.json.item.lat, null, 'Phân hiệu mới chưa ghim không được lưu lat tâm tỉnh giả');
    assert.strictEqual(brRes.json.item.lng, null, 'Phân hiệu mới chưa ghim không được lưu lng tâm tỉnh giả');
    const branchId = brRes.json.item.id;

    const unitsUnpinned = await httpReq(port, 'GET', '/api/units', undefined, admTok);
    assert.strictEqual(unitsUnpinned.status, 200);
    const brUnpinned = unitsUnpinned.json.branches.find((b) => b.id === branchId);
    assert.ok(brUnpinned, 'Phải tìm thấy phân hiệu vừa tạo trong GET /api/units');
    assert.strictEqual(brUnpinned.lat, null);
    assert.strictEqual(brUnpinned.lng, null);
    assert.strictEqual(brUnpinned.hasExactGps, false);
    assert.strictEqual(brUnpinned.gpsPrecision, 'unpinned');
    assert.strictEqual(typeof brUnpinned.approxLat, 'number', 'Phải cung cấp approxLat của Tỉnh để hiển thị vị trí tạm thời');
    assert.strictEqual(typeof brUnpinned.approxLng, 'number', 'Phải cung cấp approxLng của Tỉnh để hiển thị vị trí tạm thời');

    // 2B. Giải mã URL Google Maps đầy đủ có cả @camera lẫn !3d!4d ghim cổng trường
    const gmapFullUrl = 'https://www.google.com/maps/place/Tr%C6%B0%E1%BB%9Dng+Ti%E1%BB%83u+H%E1%BB%8Dc+Chu+V%C4%83n+An/@21.039100,105.820000,15z/data=!4m6!3m5!1s0x3135ab!8m2!3d21.042618!4d105.827941!16s%2Fg%2F11b';
    const resPlacePin = await httpReq(port, 'POST', '/api/admin/geo/resolve', { query: gmapFullUrl }, opTok);
    assert.strictEqual(resPlacePin.status, 200, 'Operator phải được phép gọi /api/admin/geo/resolve');
    assert.strictEqual(resPlacePin.json.ok, true);
    assert.strictEqual(resPlacePin.json.source, 'google_place_pin', 'Phải ưu tiên !3d!4d hơn @viewport');
    assert.strictEqual(resPlacePin.json.lat, 21.042618);
    assert.strictEqual(resPlacePin.json.lng, 105.827941);

    // Giải mã tọa độ DMS độ-phút-giây
    const resDms = await httpReq(port, 'POST', '/api/admin/geo/resolve', {
      query: '21°01\'42.6"N 105°51\'15.1"E'
    }, admTok);
    assert.strictEqual(resDms.status, 200);
    assert.strictEqual(resDms.json.source, 'dms_coords');
    assert.ok(Math.abs(resDms.json.lat - 21.0285) < 0.001);
    assert.ok(Math.abs(resDms.json.lng - 105.854194) < 0.001);

    // Giải mã cặp tọa độ bị dán ngược (lng, lat) tại Việt Nam
    const resSwapped = await httpReq(port, 'POST', '/api/admin/geo/resolve', {
      query: '105.827941, 21.042618'
    }, admTok);
    assert.strictEqual(resSwapped.status, 200);
    assert.strictEqual(resSwapped.json.lat, 21.042618);
    assert.strictEqual(resSwapped.json.lng, 105.827941);
    assert.strictEqual(resSwapped.json.swapped, true);

    // Viewer gọi /api/admin/geo/resolve phải bị chặn 403
    const resViewer = await httpReq(port, 'POST', '/api/admin/geo/resolve', { query: '21.042618, 105.827941' }, vwTok);
    assert.strictEqual(resViewer.status, 403, 'Viewer không được phép gọi /api/admin/geo/resolve');

    // 2C. Ghim tạm theo tâm tỉnh (isProvinceQuickApprox: true) -> gpsPrecision = 'province_approx', hasExactGps = false
    const putApprox = await httpReq(port, 'PUT', `/api/units/branches/${branchId}`, {
      name: 'Cơ sở Thụy Khuê',
      wardId: 'wa_vn_00004',
      address: '260 Thụy Khuê, Phường Ba Đình, Hà Nội',
      lat: brUnpinned.approxLat,
      lng: brUnpinned.approxLng,
      isProvinceQuickApprox: true
    }, admTok);
    assert.strictEqual(putApprox.status, 200);
    const brApprox = (await httpReq(port, 'GET', '/api/units', undefined, admTok)).json.branches.find((b) => b.id === branchId);
    assert.strictEqual(brApprox.hasExactGps, false, 'Ghim tạm theo tỉnh không được đánh dấu là GPS chuẩn');
    assert.strictEqual(brApprox.gpsPrecision, 'province_approx');

    // 2D. Lưu tọa độ ghim chuẩn (kể cả khi truyền ngược lng/lat) -> tự đảo chuẩn & gpsPrecision = 'exact', hasExactGps = true
    const putExact = await httpReq(port, 'PUT', `/api/units/branches/${branchId}`, {
      name: 'Cơ sở Thụy Khuê',
      wardId: 'wa_vn_00004',
      address: '260 Thụy Khuê, Phường Ba Đình, Hà Nội',
      lat: 105.827941,
      lng: 21.042618
    }, opTok);
    assert.strictEqual(putExact.status, 200);
    const brExact = (await httpReq(port, 'GET', '/api/units', undefined, admTok)).json.branches.find((b) => b.id === branchId);
    assert.strictEqual(brExact.lat, 21.042618);
    assert.strictEqual(brExact.lng, 105.827941);
    assert.strictEqual(brExact.hasExactGps, true);
    assert.strictEqual(brExact.gpsPrecision, 'exact');

    // 2E. Xóa ghim tọa độ (lat: null, lng: null) -> quay về 'unpinned'
    const putClear = await httpReq(port, 'PUT', `/api/units/branches/${branchId}`, {
      name: 'Cơ sở Thụy Khuê',
      wardId: 'wa_vn_00004',
      address: '260 Thụy Khuê, Phường Ba Đình, Hà Nội',
      lat: null,
      lng: null
    }, admTok);
    assert.strictEqual(putClear.status, 200);
    const brCleared = (await httpReq(port, 'GET', '/api/units', undefined, admTok)).json.branches.find((b) => b.id === branchId);
    assert.strictEqual(brCleared.lat, null);
    assert.strictEqual(brCleared.lng, null);
    assert.strictEqual(brCleared.hasExactGps, false);
    assert.strictEqual(brCleared.gpsPrecision, 'unpinned');
    console.log('   ✓ Backend GPS Precision & Google Maps Resolver PASS');
  } finally {
    await new Promise((resolve) => {
      proc.once('exit', resolve);
      proc.kill('SIGTERM');
      setTimeout(() => { try { proc.kill('SIGKILL'); } catch (_) {} resolve(); }, 1500);
    });
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch (_) {}
  }

  // ── 3. CLIENT GOOGLE MAPS HELPER RUNTIME VERIFICATION ──
  console.log('[3/3] Auditing Client Google Maps URL Parsers & Embed/Search/Directions Builders...');
  const startIdx = coreJs.indexOf('function normalizeVietnamLatLngClient(');
  const endIdx = coreJs.indexOf('function destroyCmisLeafletMap(');
  assert.ok(startIdx > 0 && endIdx > startIdx, 'Phải trích xuất được khối hàm Google Maps Client từ portal-core.js');
  const helperBlock = coreJs.slice(startIdx, endIdx);
  const clientHelpers = new Function(
    'state',
    'window',
    'localStorage',
    helperBlock + '\nreturn { normalizeVietnamLatLngClient, parseGoogleMapsLocationClient, hasBranchExactGps, buildBranchGoogleMapsQuery, buildGoogleMapsSearchUrl, buildGoogleMapsDirectionsUrl, buildGoogleMapsEmbedUrl };'
  )({ overview: { cmisUnits: { branches: [] } } }, {}, { getItem: () => null, setItem: () => {} });

  const parsedClient = clientHelpers.parseGoogleMapsLocationClient(
    'https://www.google.com/maps/place/Test/@10.770000,106.690000,16z/data=!3m1!4b1!4m5!3m4!1s0x0:0x1!8m2!3d10.776889!4d106.700806'
  );
  assert.ok(parsedClient, 'Client parser phải đọc được URL Google Maps đầy đủ');
  assert.strictEqual(parsedClient.source, 'google_place_pin');
  assert.strictEqual(parsedClient.lat, 10.776889);
  assert.strictEqual(parsedClient.lng, 106.700806);

  const unpinnedBrObj = {
    id: 'br_test_1',
    name: 'Cơ sở Thụy Khuê',
    schoolName: 'Trường Tiểu học Chu Văn An',
    address: '260 Thụy Khuê',
    wardName: 'Phường Ba Đình',
    provinceName: 'Hà Nội',
    lat: 21.0285,
    lng: 105.8542,
    hasExactGps: false,
    gpsPrecision: 'province_approx'
  };
  assert.strictEqual(clientHelpers.hasBranchExactGps(unpinnedBrObj), false);
  const approxEmbed = clientHelpers.buildGoogleMapsEmbedUrl(unpinnedBrObj);
  assert.ok(approxEmbed.includes('output=embed') && approxEmbed.includes('z=14'), 'Phân hiệu chưa ghim chuẩn phải nhúng Google Maps theo địa chỉ với z=14');
  assert.ok(!approxEmbed.includes('21.028500'), 'Phân hiệu chưa ghim chuẩn không được nhúng tọa độ tâm tỉnh giả vào Google Maps');

  const exactBrObj = Object.assign({}, unpinnedBrObj, { lat: 21.042618, lng: 105.827941, hasExactGps: true, gpsPrecision: 'exact' });
  assert.strictEqual(clientHelpers.hasBranchExactGps(exactBrObj), true);
  assert.ok(clientHelpers.buildGoogleMapsEmbedUrl(exactBrObj).includes('21.042618%2C105.827941') && clientHelpers.buildGoogleMapsEmbedUrl(exactBrObj).includes('z=17'));
  assert.ok(clientHelpers.buildGoogleMapsSearchUrl(exactBrObj).includes('maps/search/?api=1&query=21.042618%2C105.827941'));
  assert.ok(clientHelpers.buildGoogleMapsDirectionsUrl(exactBrObj).includes('maps/dir/?api=1&destination=21.042618%2C105.827941'));
  console.log('   ✓ Client Google Maps Helpers PASS');

  console.log('=== ALL v5.8.7 ACCURATE GPS & GOOGLE MAPS E2E CHECKS PASSED ===');
})().catch((err) => {
  console.error('E2E v5.8.7 FAILED:', err);
  process.exit(1);
});
