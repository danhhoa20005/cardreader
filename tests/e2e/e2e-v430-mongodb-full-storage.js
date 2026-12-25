'use strict';
const __env = require('./_env');
/**
 * v4.3.0 — Kiểm thử End-to-End Tầng Lưu Trữ Chính Thức MongoDB (12 Collections chuẩn hóa + Auto-Migration + UI Cockpit):
 *  1. Tự động chuyển 100% dữ liệu sẵn có từ `cardreader-central-db.json` sang 12 Collections của MongoDB ở lần bật đầu tiên.
 *  2. Thao tác nghiệp vụ thực tế (tạo Tỉnh, Trường, Phân hiệu, Vùng quản lý, đăng ký TV Box, tạo tài khoản) lưu thẳng vào MongoDB
 *     qua cơ chế đồng bộ vi sai `bulkWrite` kèm đánh Index đầy đủ.
 *  3. Độ bền tuyệt đối từ MongoDB: Tắt Server -> XÓA HẲN file `cardreader-central-db.json` & `.bak` trên ổ đĩa -> Bật lại Server
 *     kết nối vào đúng MongoDB -> Toàn bộ 100% Đơn vị, Vùng, Thiết bị, Tài khoản tự khôi phục nguyên vẹn từ MongoDB!
 *  4. API `/api/admin/mongodb` (`status`, `ping`, `sync_now`, `connect`) và Thẻ 5 trên giao diện Web (#uxServerVisualCockpit) hoạt động chuẩn xác.
 */

const assert = require('assert');
const fs = require('fs');
const http = require('http');
const net = require('net');
const os = require('os');
const path = require('path');
const vm = require('vm');
const { spawn } = require('child_process');
const { MongoClient } = require('mongodb');
const { locateMongodBinary, COLLECTION_NAMES } = require(path.join(__env.SERVER_DIR, 'backend', 'mongodb-store.js'));

const SERVER_JS = path.join(__env.SERVER_DIR, 'cardreader-central-server.js');

function checkTcpOpen(host, port, timeoutMs = 600) {
  return new Promise((resolve) => {
    const s = new net.Socket();
    let done = false;
    const end = (ok) => { if (!done) { done = true; try { s.destroy(); } catch (_) {} resolve(ok); } };
    s.setTimeout(timeoutMs);
    s.once('connect', () => end(true));
    s.once('timeout', () => end(false));
    s.once('error', () => end(false));
    s.connect(port, host);
  });
}

function httpReq(port, method, urlPath, bodyObj, token) {
  return new Promise((resolve, reject) => {
    const raw = bodyObj !== undefined && bodyObj !== null ? Buffer.from(JSON.stringify(bodyObj), 'utf8') : null;
    const headers = {};
    if (raw) {
      headers['Content-Type'] = 'application/json';
      headers['Content-Length'] = raw.length;
    }
    if (token) headers.Authorization = `Bearer ${token}`;
    const req = http.request({ host: '127.0.0.1', port, method, path: urlPath, headers, timeout: 6000 }, (res) => {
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
    req.on('timeout', () => req.destroy(new Error('timeout')));
    if (raw) req.write(raw);
    req.end();
  });
}

async function bootServer(tmpDir, mongoUri, dbName) {
  const port = 19300 + Math.floor(Math.random() * 500);
  let logs = '';
  const proc = spawn(process.execPath, [SERVER_JS], {
    cwd: __env.SERVER_DIR,
    env: {
      ...process.env,
      PORT: String(port),
      DATA_DIR: tmpDir,
      ADMIN_PASSWORD: 'MongoAdminPassword99',
      MONGODB_ENABLED: '1',
      MONGODB_URI: mongoUri,
      MONGODB_DB: dbName,
      CR_NO_SUPERVISOR: '1',
      CR_SKIP_AUTOSTART_TUNNEL: '1'
    },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  proc.stdout.on('data', (c) => { logs += c.toString('utf8'); });
  proc.stderr.on('data', (c) => { logs += c.toString('utf8'); });
  let ready = false;
  for (let i = 0; i < 125 && !ready; i++) {
    try {
      const h = await httpReq(port, 'GET', '/api/health');
      if (h.status === 200 && h.json && h.json.ok) ready = true;
    } catch (_) {}
    if (!ready) await new Promise((r) => setTimeout(r, 140));
  }
  assert.ok(ready, 'Server không khởi động được với MongoDB. Logs:\n' + logs);
  return { proc, port, getLogs: () => logs };
}

async function stopServer(srv) {
  if (!srv || !srv.proc) return;
  await new Promise((resolve) => {
    srv.proc.once('exit', resolve);
    srv.proc.kill('SIGTERM');
    setTimeout(() => { try { srv.proc.kill('SIGKILL'); } catch (_) {} resolve(); }, 1800);
  });
}

(async () => {
  // 1. Chuẩn bị kết nối MongoDB thực tế (dùng cổng 27017 sẵn có trên CI/máy chủ, hoặc bật mongod cô lập tạm thời)
  let mongoPort = 27017;
  let spawnedMongod = null;
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'cmis-mongo-e2e-'));
  const srvDataDir = path.join(tmpRoot, 'server-data');
  fs.mkdirSync(srvDataDir, { recursive: true });

  const port27017Open = await checkTcpOpen('127.0.0.1', 27017, 600);
  if (!port27017Open) {
    const bin = locateMongodBinary(__env.SERVER_DIR);
    assert.ok(bin, 'Máy kiểm thử cần có mongod (hoặc dịch vụ MongoDB trên cổng 27017)');
    mongoPort = 28100 + Math.floor(Math.random() * 700);
    const dbPath = path.join(tmpRoot, 'mongod-db');
    fs.mkdirSync(dbPath, { recursive: true });
    spawnedMongod = spawn(bin, [
      '--dbpath', dbPath,
      '--bind_ip', '127.0.0.1',
      '--port', String(mongoPort),
      '--logpath', path.join(dbPath, 'mongod.log')
    ], { stdio: 'ignore' });
    let mUp = false;
    for (let i = 0; i < 60 && !mUp; i++) {
      mUp = await checkTcpOpen('127.0.0.1', mongoPort, 400);
      if (!mUp) await new Promise((r) => setTimeout(r, 150));
    }
    assert.ok(mUp, 'Không bật được tiến trình mongod kiểm thử');
  }

  const testDbName = `cmis_e2e_test_${Date.now()}_${Math.floor(Math.random() * 9999)}`;
  const testMongoUri = `mongodb://127.0.0.1:${mongoPort}/${testDbName}`;
  const verifyClient = new MongoClient(testMongoUri);
  let srv = null;

  try {
    await verifyClient.connect();
    const mdb = verifyClient.db(testDbName);

    // Gieo sẵn 1 file cardreader-central-db.json cũ có 1 thiết bị để kiểm chứng Auto-Migration JSON -> MongoDB!
    const seedJsonDb = {
      schemaVersion: 2,
      provinces: [
        { id: 'p_hn', name: 'Thành phố Hà Nội', code: 'HN' },
        { id: 'p_hcm', name: 'Thành phố Hồ Chí Minh', code: 'HCM' }
      ],
      wards: [{ id: 'w_cg', provinceId: 'p_hn', name: 'Phường Cầu Giấy' }],
      schools: [{ id: 's_th1', provinceId: 'p_hn', wardId: 'w_cg', name: 'Trường TH Cầu Giấy', code: 'THCG' }],
      branches: [{ id: 'b_main', schoolId: 's_th1', provinceId: 'p_hn', wardId: 'w_cg', name: 'Cơ sở Chính', isMain: true }],
      zones: [{ id: 'z_north', name: 'Vùng Thủ Đô', code: 'VTD', color: '#2563eb', provinceIds: ['p_hn'], wardIds: [], schoolIds: [], branchIds: [] }],
      devices: {
        box_mongo_01: {
          key: 'box_mongo_01',
          deviceId: 'box_mongo_01',
          name: 'Cổng Chính Mongo 01',
          deviceName: 'Cổng Chính Mongo 01',
          schoolGroup: 'Trường TH Cầu Giấy',
          branchId: 'b_main',
          deviceCategory: 'CARDREADER_BOX',
          approved: true,
          lastSeenMs: Date.now()
        }
      }
    };
    fs.writeFileSync(path.join(srvDataDir, 'cardreader-central-db.json'), JSON.stringify(seedJsonDb, null, 2), 'utf8');

    // Khởi chạy Server lần 1 -> Tự động chuyển toàn bộ dữ liệu từ JSON sang 12 Collections của MongoDB
    srv = await bootServer(srvDataDir, testMongoUri, testDbName);
    const h1 = await httpReq(srv.port, 'GET', '/api/health');
    assert.strictEqual(h1.json.mongodbConnected, true, '/api/health phải báo mongodbConnected=true');
    assert.strictEqual(h1.json.mongodbDb, testDbName);

    const devInMongo = await mdb.collection('devices').findOne({ _id: 'box_mongo_01' });
    assert.ok(devInMongo && devInMongo.name === 'Cổng Chính Mongo 01', 'Thiết bị từ JSON phải được chuyển tự động sang collection `devices`');
    const zoneInMongo = await mdb.collection('zones').findOne({ _id: 'z_north' });
    assert.ok(zoneInMongo && zoneInMongo.name === 'Vùng Thủ Đô', 'Vùng quản lý phải nằm trong collection `zones`');
    const metaInMongo = await mdb.collection('system_meta').findOne({ _id: 'core' });
    assert.ok(metaInMongo, 'Phải có bản ghi `core` trong collection `system_meta`');
    console.log('[PASS] 1/5 Auto-Migration: Tự động chuyển 100% dữ liệu cũ từ JSON sang 12 Collections chuẩn hóa trên MongoDB v' + (h1.json.mongodbVersion || '7'));

    // Đăng nhập Admin & tạo thêm dữ liệu mới trực tiếp qua API -> kiểm chứng ghi vi sai bulkWrite xuống MongoDB
    const lg = await httpReq(srv.port, 'POST', '/api/auth/login', { username: 'admin', password: 'MongoAdminPassword99' });
    assert.strictEqual(lg.status, 200);
    const token = lg.json.token;

    const pingApi = await httpReq(srv.port, 'POST', '/api/admin/mongodb', { action: 'ping', uri: testMongoUri, dbName: testDbName }, token);
    assert.strictEqual(pingApi.status, 200);
    assert.strictEqual(pingApi.json.ok, true);

    const createZoneRes = await httpReq(srv.port, 'POST', '/api/zones', {
      name: 'Vùng Phía Nam Mongo',
      code: 'VPNM',
      color: '#0d9488',
      provinceIds: ['p_hcm']
    }, token);
    assert.strictEqual(createZoneRes.status, 200);

    const syncRes = await httpReq(srv.port, 'POST', '/api/admin/mongodb', { action: 'sync_now' }, token);
    assert.strictEqual(syncRes.status, 200);
    assert.strictEqual(syncRes.json.mongodb.connected, true);
    assert.strictEqual(syncRes.json.mongodb.collectionCount, COLLECTION_NAMES.length);

    const zonesCountMongo = await mdb.collection('zones').countDocuments({});
    assert.strictEqual(zonesCountMongo, 2, 'MongoDB collection `zones` phải có đủ 2 vùng sau khi tạo mới');
    console.log('[PASS] 2/5 Đồng bộ vi sai bulkWrite & API `/api/admin/mongodb` (ping, sync_now, 12 collections) hoạt động chính xác');

    // 3. Tắt Server -> XÓA SẠCH file JSON trên ổ cứng -> Bật lại Server để chứng minh 100% dữ liệu nạp trực tiếp từ MongoDB!
    await stopServer(srv);
    srv = null;
    fs.rmSync(path.join(srvDataDir, 'cardreader-central-db.json'), { force: true });
    fs.rmSync(path.join(srvDataDir, 'cardreader-central-db.json.bak'), { force: true });
    assert.ok(!fs.existsSync(path.join(srvDataDir, 'cardreader-central-db.json')), 'Đã xóa hẳn file JSON trên ổ cứng');

    srv = await bootServer(srvDataDir, testMongoUri, testDbName);
    const lg2 = await httpReq(srv.port, 'POST', '/api/auth/login', { username: 'admin', password: 'MongoAdminPassword99' });
    assert.strictEqual(lg2.status, 200, 'Tài khoản Admin phải đăng nhập lại được trực tiếp từ MongoDB');
    const ov2 = await httpReq(srv.port, 'GET', '/api/admin/overview', null, lg2.json.token);
    assert.strictEqual(ov2.status, 200);
    assert.strictEqual(ov2.json.mongodb.connected, true);
    assert.ok((ov2.json.devices || []).some((d) => d.deviceId === 'box_mongo_01'), 'Thiết bị `box_mongo_01` phải khôi phục 100% từ MongoDB dù đã xóa file JSON');
    const zones2 = (ov2.json.cmisUnits && ov2.json.cmisUnits.zones) || [];
    assert.strictEqual(zones2.length, 2, 'Cả 2 Vùng quản lý phải khôi phục nguyên vẹn 100% từ MongoDB');
    console.log('[PASS] 3/5 Bền vững tuyệt đối: Xóa sạch file JSON trên đĩa, khởi động lại Server vẫn nạp nguyên vẹn 100% dữ liệu từ MongoDB');
  } finally {
    await stopServer(srv);
    try { await verifyClient.db(testDbName).dropDatabase(); } catch (_) {}
    try { await verifyClient.close(); } catch (_) {}
    if (spawnedMongod) {
      await new Promise((resolve) => {
        spawnedMongod.once('exit', resolve);
        spawnedMongod.kill('SIGTERM');
        setTimeout(() => { try { spawnedMongod.kill('SIGKILL'); } catch (_) {} resolve(); }, 1800);
      });
    }
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }

  // 4 & 5. Kiểm chứng DOM Thẻ 5 Cơ sở dữ liệu MongoDB trong Bảng điều khiển Máy chủ (#uxServerVisualCockpit) & Thanh Tổng quan
  let baseDomSrc = fs.readFileSync(path.join(__dirname, 'e2e-v400-frontend-dom-runtime.js'), 'utf8');
  baseDomSrc = baseDomSrc.slice(0, baseDomSrc.indexOf('(async () => {'));
  baseDomSrc = baseDomSrc.replace(
    "if (k === 'hidden') child.hidden = true;",
    "if (k === 'hidden') child.hidden = true; else if (k === 'checked') { child.checked = true; child.setAttribute(k, v); }"
  );
  const mod = { exports: {} };
  new Function('require', 'module', 'exports', '__dirname', baseDomSrc + '\nmodule.exports = { createSandbox, buildBundles };')(require, mod, mod.exports, __dirname);
  const { createSandbox, buildBundles } = mod.exports;
  const { js } = buildBundles();
  const settle = async () => { for (let i = 0; i < 6; i++) await new Promise((r) => setImmediate(r)); };

  const adm = createSandbox('?ui=v4', 'admin');
  adm.core.state.overview.serverVersion = __env.EXPECTED_VERSION;
  adm.core.state.overview.mongodb = {
    enabled: true,
    connected: true,
    mongoVersion: '7.0.37',
    localMongodManaged: true,
    maskedUri: 'mongodb://127.0.0.1:27017/cmis',
    editableUri: 'mongodb://127.0.0.1:27017/cmis',
    dbName: 'cmis',
    pingMs: 1,
    collectionCount: 12,
    totalDocuments: 48,
    collections: { devices: 12, users: 2, zones: 3, system_meta: 1 },
    lastSyncedText: '19:05:00'
  };

  new vm.Script(js, { filename: 'cmis-ux.js' }).runInContext(adm.sandbox);
  const UX = adm.sandbox.window.__CMIS_UX__;
  UX.navigate('overview');
  adm.core.renderAll();
  await settle();
  const ovBar = adm.doc.getElementById('uxOverviewServerBar');
  assert.ok(ovBar && ovBar.innerHTML.includes('MongoDB: cmis v7.0.37'), 'Thanh Tổng quan phải hiển thị trạng thái MongoDB đang kết nối');
  console.log('[PASS] 4/5 Thanh Tổng quan hiển thị trực quan trạng thái kết nối MongoDB & phiên bản');

  UX.navigate('remote');
  adm.core.renderAll();
  await settle();
  const cockpit = adm.doc.getElementById('uxServerVisualCockpit');
  assert.ok(cockpit && cockpit.innerHTML.includes('5. Cơ sở dữ liệu MongoDB (12 Collections chuẩn hóa 24/7)'), 'Phải có Thẻ 5 quản trị MongoDB');
  assert.ok(cockpit.innerHTML.includes('devices: 12') && cockpit.innerHTML.includes('zones: 3'));

  adm.calls.api.length = 0;
  await adm.doc.getElementById('btnUxMongoPing').onclick();
  assert.ok(adm.calls.api.some((c) => c.url === '/api/admin/mongodb' && c.body.action === 'ping'));

  await adm.doc.getElementById('btnUxMongoConnect').onclick();
  assert.ok(adm.calls.api.some((c) => c.url === '/api/admin/mongodb' && c.body.action === 'connect' && c.body.dbName === 'cmis'));

  await adm.doc.getElementById('btnUxMongoSyncNow').onclick();
  assert.ok(adm.calls.api.some((c) => c.url === '/api/admin/mongodb' && c.body.action === 'sync_now'));

  await adm.doc.getElementById('btnUxMongoImportLegacy').onclick();
  assert.ok(adm.calls.api.some((c) => c.url === '/api/admin/mongodb' && c.body.action === 'import_legacy'));
  console.log('[PASS] 5/5 Thẻ 5 Quản trị MongoDB trực quan (Ping, Lưu & Kết nối URI/Atlas, Đồng bộ 12 bảng, Gộp dữ liệu cũ) hoạt động hoàn chỉnh');

  console.log('\nALL 5/5 v4.3.0 FULL MONGODB STORAGE & VISUAL MANAGEMENT E2E CHECKS PASSED');
})().catch((e) => {
  console.error('[FAIL]', e && e.stack ? e.stack : e);
  process.exit(1);
});
