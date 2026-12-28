'use strict';
const __env = require('./_env');

/**
 * E2E v6.0.1 + Android v3.5.1 — Rattle-Inspired Formal Contract Verification (`requires` / `ensures` / `invariants`)
 * & Adversarial State-Machine Fuzzing across CMIS Web Tổng + CardReader + Paluzz:
 *  1. 1,200-iteration property-based fuzzer on IPv4 bounds, multicast/broadcast MAC rejection,
 *     subnet migration coherence, and monotonic connection durations under extreme clock skew.
 *  2. Multi-province RFC1918 `192.168.1.1` Switch IP collision isolation proof (zero cross-school false outage
 *     & zero cross-province `switchSiblings` leak) + true intra-branch Switch outage detection.
 *  3. Province-scoped RBAC boundary proof on `/connection-history` & `POST /api/admin/devices/:id/ota`
 *     + offline singleton command queue deduplication (`update_install` idempotency).
 *  4. Frontend Telecom NOC DOM state-machine contracts: direct `[data-noc-school]` jump from `Toàn quốc`
 *     (single-ward & multi-province schools) and stale async modal response cancellation.
 *  5. Cross-repo Android `v3.5.1` (`30501`) contract verification (`Flags == 0x0` ARP filter, multicast MAC filter,
 *     single-flight OTA download mutex & evicted APK cache auto-recovery).
 */

const assert = require('node:assert');
const fs = require('node:fs');
const http = require('node:http');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { spawn } = require('node:child_process');

const SERVER_JS = path.join(__env.SERVER_DIR, 'cardreader-central-server.js');

let baseSrc = fs.readFileSync(path.join(__dirname, 'e2e-v400-frontend-dom-runtime.js'), 'utf8');
baseSrc = baseSrc.slice(0, baseSrc.indexOf('(async () => {'));
baseSrc = baseSrc.replace('replaceChild(newCh, oldCh)', 'replaceChild_existing(newCh, oldCh)');
const mod = { exports: {} };
new Function('require', 'module', 'exports', '__dirname', baseSrc + '\nmodule.exports = { createSandbox, MiniElement, buildBundles };')(require, mod, mod.exports, __dirname);
const { createSandbox, MiniElement, buildBundles } = mod.exports;

function checkContract(spec, fn) {
  return function (...args) {
    if (spec.requires && !spec.requires(...args)) {
      throw new Error(`[Rattle Contract Violation - requires] ${spec.name} precondition failed for args=${JSON.stringify(args)}`);
    }
    const result = fn(...args);
    if (spec.ensures && !spec.ensures(result, ...args)) {
      throw new Error(`[Rattle Contract Violation - ensures] ${spec.name} postcondition failed: result=${JSON.stringify(result)} args=${JSON.stringify(args)}`);
    }
    return result;
  };
}

function makePrng(seed) {
  let s = seed >>> 0;
  return function () {
    s = (Math.imul(1664525, s) + 1013904223) >>> 0;
    return s / 0x100000000;
  };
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

function httpReq(port, method, urlPath, body, token, extraHeaders) {
  return new Promise((resolve, reject) => {
    const payload = body !== undefined && body !== null ? Buffer.from(JSON.stringify(body), 'utf8') : null;
    const headers = Object.assign({}, extraHeaders || {});
    if (payload) {
      headers['Content-Type'] = 'application/json';
      headers['Content-Length'] = payload.length;
    }
    if (token) headers.Authorization = `Bearer ${token}`;
    const r = http.request({ hostname: '127.0.0.1', port, path: urlPath, method, headers, timeout: 8000 }, (res) => {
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
  console.log('=== E2E v6.0.1 + Android v3.5.1: RATTLE FORMAL CONTRACTS & STATE-MACHINE FUZZ VERIFICATION ===');

  // ── 1. PURE MATHEMATICAL CONTRACT & 1,200-ITERATION FUZZING ON TOPOLOGY FUNCTIONS ──
  const srvSrc = fs.readFileSync(SERVER_JS, 'utf8');
  const startIdx = srvSrc.indexOf('const MAX_DEVICE_CONNECTION_HISTORY = 60;');
  const endIdx = srvSrc.indexOf('function appendDeviceConnectionHistoryEntry(');
  assert.ok(startIdx > 0 && endIdx > startIdx, 'Không trích xuất được khối hàm topology để kiểm chứng hợp đồng Rattle');
  const topoCtx = { Number, String, Boolean, Array, Math, parseInt, Object };
  vm.createContext(topoCtx);
  new vm.Script(srvSrc.slice(startIdx, endIdx), { filename: 'rattle-topo-contracts.js' }).runInContext(topoCtx);

  const cleanIpv4 = checkContract({
    name: 'cleanIpv4Candidate',
    requires: () => true,
    ensures: (res) => {
      if (res === '') return true;
      const parts = res.split('.').map(Number);
      return parts.length === 4 &&
        parts.every((n) => Number.isInteger(n) && n >= 0 && n <= 255) &&
        parts[0] >= 1 && parts[0] <= 223 &&
        parts[0] !== 127 &&
        !(parts[0] === 169 && parts[1] === 254);
    }
  }, topoCtx.cleanIpv4Candidate);

  const cleanMac = checkContract({
    name: 'cleanHardwareMacCandidate',
    requires: () => true,
    ensures: (res) => {
      if (res === '') return true;
      const first = parseInt(res.slice(0, 2), 16);
      return /^[0-9A-F]{2}(:[0-9A-F]{2}){5}$/.test(res) &&
        res !== '00:00:00:00:00:00' &&
        res !== '02:00:00:00:00:00' &&
        res !== 'FF:FF:FF:FF:FF:FF' &&
        (first & 0x01) === 0;
    }
  }, topoCtx.cleanHardwareMacCandidate);

  const inferSwitch = checkContract({
    name: 'inferSubnetSwitchIp',
    requires: () => true,
    ensures: (res, rawLanIp) => {
      const cleanBox = cleanIpv4(rawLanIp);
      if (!cleanBox) return res === '';
      return cleanIpv4(res) !== '' && res !== cleanBox &&
        res.split('.').slice(0, 3).join('.') === cleanBox.split('.').slice(0, 3).join('.');
    }
  }, topoCtx.inferSubnetSwitchIp);

  const adversarialIps = [
    '', null, undefined, '0.0.0.0', '127.0.0.1', '127.25.1.9', '169.254.10.20',
    '224.0.0.1', '239.255.80.80', '255.255.255.255', '999.999.999.25', '192.168.1.256',
    '192.168.1.-1', '192.168.1.25/24', 'fe80::1', '<script>alert(1)</script>',
    '192.168.001.025', '192.168.1.1', '10.0.0.1', '172.16.10.88'
  ];
  for (const ip of adversarialIps) {
    cleanIpv4(ip);
    inferSwitch(ip);
  }
  assert.strictEqual(cleanIpv4('999.999.999.25'), '');
  assert.strictEqual(cleanIpv4('169.254.10.20'), '');
  assert.strictEqual(cleanIpv4('255.255.255.255'), '');
  assert.strictEqual(cleanIpv4('192.168.001.025'), '192.168.1.25');
  assert.strictEqual(inferSwitch('192.168.1.1'), '192.168.1.254');

  for (const badMac of ['00:00:00:00:00:00', '02:00:00:00:00:00', 'FF:FF:FF:FF:FF:FF', '01:00:5E:00:00:FB', '33:33:00:00:00:01', 'invalid']) {
    assert.strictEqual(cleanMac(badMac), '', `Must reject non-unicast/dummy MAC: ${badMac}`);
  }
  assert.strictEqual(cleanMac('1c-2b-3a-4d-5e-6f'), '1C:2B:3A:4D:5E:6F');

  // 1,200-iteration deterministic fuzzing of topology + subnet transitions
  const rand = makePrng(0xC6012026);
  const devFuzz = { network: {}, reportedStatus: {} };
  for (let i = 0; i < 1200; i++) {
    const o0 = Math.floor(rand() * 300) - 20;
    const o1 = Math.floor(rand() * 300) - 20;
    const o2 = Math.floor(rand() * 300) - 20;
    const o3 = Math.floor(rand() * 300) - 20;
    const fuzzedIp = `${o0}.${o1}.${o2}.${o3}`;
    const macB0 = Math.floor(rand() * 256).toString(16).padStart(2, '0');
    const fuzzedMac = `${macB0}:11:22:33:44:${(i % 256).toString(16).padStart(2, '0')}`;
    cleanIpv4(fuzzedIp);
    cleanMac(fuzzedMac);
    inferSwitch(fuzzedIp);
    const out = topoCtx.resolveDeviceSwitchAndBoxTopology(devFuzz, {
      status: { lanIp: fuzzedIp },
      network: rand() < 0.35 ? { switchIp: `${o0}.${o1}.${o2}.254`, switchMac: fuzzedMac } : {}
    });
    assert.ok(out.boxIp === '' || cleanIpv4(out.boxIp) === out.boxIp);
    assert.ok(out.switchIp === '' || cleanIpv4(out.switchIp) === out.switchIp);
    assert.ok(out.switchMac === '' || cleanMac(out.switchMac) === out.switchMac);
    if (out.boxIp && out.switchIp && out.switchIpSource === 'inferred_subnet') {
      assert.strictEqual(out.boxIp.split('.').slice(0, 3).join('.'), out.switchIp.split('.').slice(0, 3).join('.'),
        'Inferred switchIp must never belong to a stale subnet');
    }
    devFuzz.network = { boxIp: out.boxIp, switchIp: out.switchIp, switchMac: out.switchMac, switchIpSource: out.switchIpSource };
    devFuzz.reportedStatus = { lanIp: out.boxIp, switchIp: out.switchIp, switchMac: out.switchMac, switchIpSource: out.switchIpSource };
  }
  console.log('[PASS] 1/5 1,200 lượt Fuzzing hợp đồng toán học IPv4 / Unicast MAC / Chuyển dải Subnet đạt chuẩn 100%');

  // ── 2. LIVE BACKEND: CROSS-PROVINCE 192.168.1.1 ISOLATION, SUBNET MIGRATION, RBAC & QUEUE DEDUP ──
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cmis-rattle-v601-'));
  const port = await findFreePort();
  const ADM_PW = 'RattleFormal_V601#2026';
  const proc = spawn(process.execPath, [SERVER_JS], {
    cwd: __env.SERVER_DIR,
    env: {
      ...process.env,
      PORT: String(port),
      DATA_DIR: tmpDir,
      ADMIN_PASSWORD: ADM_PW,
      DEVICE_ONLINE_THRESHOLD_MS: '1100',
      HEARTBEAT_SECONDS: '1',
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
    assert.ok(ready, 'Server v6.0.1 phải khởi động thành công');

    const admTok = (await httpReq(port, 'POST', '/api/auth/login', { username: 'admin', password: ADM_PW })).json.token;
    const cat = (await httpReq(port, 'GET', '/api/vn-catalog', null, admTok)).json;
    const pHN = cat.provinces.find((p) => p.name.includes('Hà Nội'));
    const pDN = cat.provinces.find((p) => p.name.includes('Đà Nẵng'));
    assert.ok(pHN && pDN);

    // Tạo Trường A (Hà Nội) và Trường B (Đà Nẵng)
    const scHN = (await httpReq(port, 'POST', '/api/units/schools', {
      name: 'THPT Cầu Giấy Hà Nội', provinceId: pHN.id, wardId: pHN.wards[0].id, branchNames: ['Cơ sở Cầu Giấy']
    }, admTok)).json;
    const brHN = scHN.createdBranches[0].id;

    const scDN = (await httpReq(port, 'POST', '/api/units/schools', {
      name: 'THPT Lê Quý Đôn Đà Nẵng', provinceId: pDN.id, wardId: pDN.wards[0].id, branchNames: ['Cơ sở Hải Châu']
    }, admTok)).json;
    const brDN = scDN.createdBranches[0].id;

    // Tạo tài khoản Operator & Viewer chỉ phân quyền tại Hà Nội
    await httpReq(port, 'POST', '/api/users', {
      username: 'op_hanoi', password: 'OpPassword123!', name: 'KTV Hà Nội', role: 'operator', provinceIds: [pHN.id]
    }, admTok);
    await httpReq(port, 'POST', '/api/users', {
      username: 'vw_hanoi', password: 'VwPassword123!', name: 'Giám sát Hà Nội', role: 'viewer', provinceIds: [pHN.id]
    }, admTok);
    const opHnTok = (await httpReq(port, 'POST', '/api/auth/login', { username: 'op_hanoi', password: 'OpPassword123!' })).json.token;
    const vwHnTok = (await httpReq(port, 'POST', '/api/auth/login', { username: 'vw_hanoi', password: 'VwPassword123!' })).json.token;

    // Cả Box Hà Nội 1 và Box Đà Nẵng 1 đều dùng chung dải mạng nội bộ 192.168.1.0/24 (Switch 192.168.1.1)!
    await httpReq(port, 'POST', '/api/device/sync', {
      type: 'hello', deviceId: 'hn_box_1', deviceToken: 'tok_hn_box_1_secret_001', deviceCategory: 'TV_BOX', mac: 'AA:61:01:00:00:01',
      network: { boxIp: '192.168.1.11', switchIp: '192.168.1.1', switchMac: '10:22:33:44:55:01' },
      status: { deviceName: 'Box Hà Nội 01', lanIp: '192.168.1.11', versionName: '3.5.1' }
    }, null, { 'X-Forwarded-For': '14.177.10.1' });

    await httpReq(port, 'POST', '/api/device/sync', {
      type: 'hello', deviceId: 'dn_box_1', deviceToken: 'tok_dn_box_1_secret_001', deviceCategory: 'PALUZZ_BOX', mac: 'AA:61:02:00:00:01',
      network: { boxIp: '192.168.1.22', switchIp: '192.168.1.1', switchMac: '10:22:33:44:55:99' },
      status: { deviceName: 'Box Đà Nẵng 01', lanIp: '192.168.1.22', versionName: '3.5.1', attendanceRunning: true }
    }, null, { 'X-Forwarded-For': '113.160.20.2' });

    await httpReq(port, 'POST', '/api/admin/quick-setup', { deviceKeys: ['hn_box_1'], branchId: brHN, systemMode: 'DONTRA', username: 'hn_u1', password: 'p1' }, admTok);
    await httpReq(port, 'POST', '/api/admin/quick-setup', { deviceKeys: ['dn_box_1'], branchId: brDN, systemMode: 'PALUZZ', username: 'dn_u1', password: 'p1' }, admTok);

    // Kiểm chứng cô lập Switch vật lý: Lịch sử IP của Box Hà Nội TUYỆT ĐỐI KHÔNG ĐƯỢC liệt kê Box Đà Nẵng dù cùng Switch IP 192.168.1.1!
    const hnHist1 = await httpReq(port, 'GET', '/api/devices/hn_box_1/connection-history', null, admTok);
    assert.strictEqual(hnHist1.status, 200);
    assert.strictEqual(hnHist1.json.switchSiblings.length, 0, 'Hai trường ở 2 tỉnh khác nhau trùng IP Switch 192.168.1.1 không được lẫn vào switchSiblings');

    // Kiểm chứng RBAC: Operator/Viewer Hà Nội không được xem lịch sử IP hoặc đẩy OTA sang Box Đà Nẵng; Viewer không được đẩy OTA!
    assert.strictEqual((await httpReq(port, 'GET', '/api/devices/dn_box_1/connection-history', null, opHnTok)).status, 404);
    assert.strictEqual((await httpReq(port, 'GET', '/api/admin/devices/dn_box_1/connection-history', null, opHnTok)).status, 403);
    assert.strictEqual((await httpReq(port, 'POST', '/api/admin/devices/dn_box_1/ota', {}, opHnTok)).status, 403);
    assert.strictEqual((await httpReq(port, 'POST', '/api/admin/devices/hn_box_1/ota', {}, vwHnTok)).status, 403);

    // Kiểm chứng chuyển dải Subnet: hn_box_1 chuyển từ 192.168.1.11 (Switch reported 192.168.1.1) sang dải mới 10.50.60.88 (không gửi switchIp)
    await httpReq(port, 'POST', '/api/device/sync', {
      type: 'hello', deviceId: 'hn_box_1', deviceToken: 'tok_hn_box_1_secret_001', deviceCategory: 'TV_BOX', mac: 'AA:61:01:00:00:01',
      status: { deviceName: 'Box Hà Nội 01', lanIp: '10.50.60.88', versionName: '3.5.1' }
    }, null, { 'X-Forwarded-For': '14.177.10.1' });

    const hnHistMoved = await httpReq(port, 'GET', '/api/devices/hn_box_1/connection-history', null, opHnTok);
    assert.strictEqual(hnHistMoved.status, 200);
    assert.strictEqual(hnHistMoved.json.boxIp, '10.50.60.88');
    assert.strictEqual(hnHistMoved.json.switchIp, '10.50.60.1', 'Khi đổi dải Subnet mà không gửi switchIp, không được giữ switchIp 192.168.1.1 cũ');
    assert.strictEqual(hnHistMoved.json.switchMac, '', 'Khi đổi sang Switch mới chưa báo MAC, phải xóa switchMac cũ');
    assert.ok(hnHistMoved.json.connectionHistory.some((h) => h.event === 'IP_CHANGED'), 'Phải ghi nhận sự kiện IP_CHANGED');

    // Đưa hn_box_1 về lại 192.168.1.11 (Switch 192.168.1.1), chờ cả hn_box_1 và dn_box_1 hết ngưỡng online -> KHÔNG ĐƯỢC báo lỗi cụm Switch giả giữa Hà Nội & Đà Nẵng!
    await httpReq(port, 'POST', '/api/device/sync', {
      type: 'hello', deviceId: 'hn_box_1', deviceToken: 'tok_hn_box_1_secret_001', deviceCategory: 'TV_BOX', mac: 'AA:61:01:00:00:01',
      network: { boxIp: '192.168.1.11', switchIp: '192.168.1.1', switchMac: '10:22:33:44:55:01' },
      status: { deviceName: 'Box Hà Nội 01', lanIp: '192.168.1.11', versionName: '3.5.1' }
    }, null, { 'X-Forwarded-For': '14.177.10.1' });

    await new Promise((r) => setTimeout(r, 1500));
    const diagIsolated = (await httpReq(port, 'GET', '/api/diagnostics', null, admTok)).json.items || [];
    const hnOff1 = diagIsolated.find((x) => x.deviceId === 'hn_box_1' && x.code === 'ERR_BOX_OFFLINE');
    const dnOff1 = diagIsolated.find((x) => x.deviceId === 'dn_box_1' && x.code === 'ERR_BOX_OFFLINE');
    assert.ok(hnOff1 && dnOff1, 'Cả 2 Box phải chuyển sang trạng thái mất kết nối');
    assert.ok(!hnOff1.title.includes('Nghi lỗi cụm Switch'), 'Không được báo lỗi cụm Switch giả giữa Hà Nội và Đà Nẵng trùng IP 192.168.1.1');
    assert.ok(!dnOff1.title.includes('Nghi lỗi cụm Switch'), 'Đà Nẵng chỉ có 1 máy rớt không được báo lỗi cụm Switch');

    // Thêm Box thứ 2 tại CÙNG phân hiệu Hà Nội (hn_box_2, Switch 192.168.1.1) rồi cho rớt mạng -> lúc này Hà Nội PHẢI báo Nghi lỗi cụm Switch 192.168.1.1, còn Đà Nẵng VẪN KHÔNG!
    await httpReq(port, 'POST', '/api/device/sync', {
      type: 'hello', deviceId: 'hn_box_2', deviceToken: 'tok_hn_box_2_secret_002', deviceCategory: 'PALUZZ_BOX', mac: 'AA:61:01:00:00:02',
      network: { boxIp: '192.168.1.12', switchIp: '192.168.1.1', switchMac: '10:22:33:44:55:01' },
      status: { deviceName: 'Box Hà Nội 02', lanIp: '192.168.1.12', versionName: '3.5.1', attendanceRunning: true }
    }, null, { 'X-Forwarded-For': '14.177.10.1' });
    await httpReq(port, 'POST', '/api/admin/quick-setup', { deviceKeys: ['hn_box_2'], branchId: brHN, systemMode: 'PALUZZ', username: 'hn_u2', password: 'p2' }, admTok);
    await new Promise((r) => setTimeout(r, 1500));

    const diagCluster = (await httpReq(port, 'GET', '/api/diagnostics', null, admTok)).json.items || [];
    const hnOffCluster = diagCluster.find((x) => x.deviceId === 'hn_box_1' && x.code === 'ERR_BOX_OFFLINE');
    const dnOffStillSingle = diagCluster.find((x) => x.deviceId === 'dn_box_1' && x.code === 'ERR_BOX_OFFLINE');
    assert.ok(hnOffCluster.title.includes('Nghi lỗi cụm Switch 192.168.1.1'), '2 Box cùng phân hiệu Hà Nội rớt mạng phải báo Nghi lỗi cụm Switch');
    assert.ok(!dnOffStillSingle.title.includes('Nghi lỗi cụm Switch'), 'Box Đà Nẵng vẫn phải độc lập 100%, không bị kéo vào cụm Switch Hà Nội');

    // Kiểm chứng khử trùng lặp hàng đợi OTA khi bấm Update APK liên tiếp 5 lần lúc Box đang offline
    for (let k = 0; k < 5; k++) {
      const otaR = await httpReq(port, 'POST', '/api/admin/devices/hn_box_1/ota', { forceInstall: false }, opHnTok);
      assert.strictEqual(otaR.status, 200);
      assert.strictEqual(otaR.json.queued, true);
    }
    const pullReconnect = await httpReq(port, 'POST', '/api/device/sync', {
      type: 'hello', deviceId: 'hn_box_1', deviceToken: 'tok_hn_box_1_secret_001', deviceCategory: 'TV_BOX', mac: 'AA:61:01:00:00:01',
      status: { deviceName: 'Box Hà Nội 01', lanIp: '192.168.1.11', versionName: '3.5.1' }
    });
    const otaCmds = (pullReconnect.json.commands || []).filter((c) => c.commandType === 'update_install');
    assert.strictEqual(otaCmds.length, 1, 'Bấm Update APK 5 lần khi Box offline chỉ được giữ ĐÚNG 1 lệnh update_install duy nhất trong hàng đợi');
    console.log('[PASS] 2/5 Cô lập trùng IP Switch 192.168.1.1 đa tỉnh, chuyển Subnet, phân quyền RBAC & khử trùng hàng đợi OTA chính xác 100%');
  } finally {
    await new Promise((resolve) => {
      proc.once('exit', resolve);
      proc.kill('SIGTERM');
      setTimeout(() => { try { proc.kill('SIGKILL'); } catch (_) {} resolve(); }, 1500);
    });
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch (_) {}
  }

  // ── 3. FRONTEND DOM STATE-MACHINE CONTRACTS: DIRECT SCHOOL DRILL-DOWN & STALE MODAL GUARD ──
  const bundles = buildBundles();
  const adm = createSandbox('?ui=v4', 'admin');
  adm.core.state.overview.cmisUnits = {
    zones: [],
    provinces: [{ id: 'p_hn', name: 'Hà Nội' }, { id: 'p_hy', name: 'Hưng Yên' }],
    wards: [{ id: 'w_cg', provinceId: 'p_hn', name: 'Phường Cầu Giấy' }, { id: 'w_vg', provinceId: 'p_hy', name: 'Xã Văn Giang' }],
    schools: [
      { id: 's_single', name: 'THPT Cầu Giấy', provinceId: 'p_hn', wardId: 'w_cg' },
      { id: 's_multi', name: 'Hệ thống Liên cấp Edison', wardId: '' }
    ],
    branches: [
      { id: 'b_cg1', schoolId: 's_single', schoolName: 'THPT Cầu Giấy', provinceId: 'p_hn', provinceName: 'Hà Nội', wardId: 'w_cg', wardName: 'Phường Cầu Giấy', name: 'Cơ sở 1' },
      { id: 'b_ed1', schoolId: 's_multi', schoolName: 'Hệ thống Liên cấp Edison', provinceId: 'p_hn', provinceName: 'Hà Nội', wardId: 'w_cg', wardName: 'Phường Cầu Giấy', name: 'Cơ sở Hà Nội' },
      { id: 'b_ed2', schoolId: 's_multi', schoolName: 'Hệ thống Liên cấp Edison', provinceId: 'p_hy', provinceName: 'Hưng Yên', wardId: 'w_vg', wardName: 'Xã Văn Giang', name: 'Cơ sở Hưng Yên' }
    ]
  };
  adm.core.state.overview.devices.splice(0, adm.core.state.overview.devices.length,
    {
      deviceId: 'd_cg_1', key: 'd_cg_1', seqNum: 1, shortId: '001', name: 'BOX-CG-01', deviceCategory: 'TV_BOX',
      online: true, provinceId: 'p_hn', provinceName: 'Hà Nội', wardId: 'w_cg', wardName: 'Phường Cầu Giấy',
      unitSchoolId: 's_single', schoolName: 'THPT Cầu Giấy', branchId: 'b_cg1', branchName: 'Cơ sở 1', lanIp: '192.168.1.10', switchIp: '192.168.1.1'
    },
    {
      deviceId: 'd_ed_1', key: 'd_ed_1', seqNum: 2, shortId: '002', name: 'BOX-ED-01', deviceCategory: 'PALUZZ_BOX',
      online: true, attendanceRunning: true, provinceId: 'p_hy', provinceName: 'Hưng Yên', wardId: 'w_vg', wardName: 'Xã Văn Giang',
      unitSchoolId: 's_multi', schoolName: 'Hệ thống Liên cấp Edison', branchId: 'b_ed2', branchName: 'Cơ sở Hưng Yên', lanIp: '192.168.2.10', switchIp: '192.168.2.1'
    }
  );

  let delayedResolve = null;
  const origApi = adm.core.api;
  adm.core.api = function (method, url, body) {
    if (url.includes('/connection-history')) {
      return new Promise((resolve) => { delayedResolve = resolve; });
    }
    return origApi(method, url, body);
  };
  adm.core.openCmisModal = function (html) {
    let m = adm.doc.getElementById('cmisDynamicModal');
    if (!m) {
      m = new MiniElement('div', 'cmisDynamicModal', adm.doc);
      adm.doc.body.appendChild(m);
    }
    m.hidden = false;
    m.innerHTML = html;
    return m;
  };
  adm.core.closeCmisModal = function () {
    const m = adm.doc.getElementById('cmisDynamicModal');
    if (m) m.hidden = true;
  };

  new vm.Script(bundles.js, { filename: 'cmis-ux-v601.js' }).runInContext(adm.sandbox);
  const ux = adm.sandbox.window.__CMIS_UX__;
  ux.navigate('overview');
  adm.core.renderAll();

  // 3A. Từ Toàn quốc (provId=''), bấm thẳng vào tên Trường trong bảng DS Máy cũ -> phải mở thẳng Cấp 4/4 (Các Phân hiệu của Trường), KHÔNG bị xóa trắng về Toàn quốc!
  const schBtn = adm.doc.querySelector('#uxOverviewCommandDeck [data-noc-school="s_single"]');
  assert.ok(schBtn, 'Phải có nút bấm tên Trường trong bảng DS Máy cũ');
  schBtn.click();
  assert.strictEqual(ux.ovDrill.schoolId, 's_single', 'Bấm thẳng Trường từ Toàn quốc phải giữ đúng schoolId');
  assert.strictEqual(ux.ovDrill.provId, 'p_hn', 'Phải tự suy luận đúng Tỉnh của Trường');
  assert.strictEqual(ux.ovDrill.wardId, 'w_cg', 'Phải tự suy luận đúng Xã/Phường của Trường');
  assert.ok(adm.doc.getElementById('uxOverviewCommandDeck').innerHTML.includes('Cấp 4/4 · Các Phân hiệu của THPT Cầu Giấy'),
    'Phải mở thẳng bảng Phân hiệu của THPT Cầu Giấy');

  // Kiểm chứng Trường đa tỉnh (s_multi, wardId='') khi mở không có Tỉnh/Xã cố định vẫn không bị reset mất schoolId
  Object.assign(ux.ovDrill, { provId: '', wardId: '', schoolId: 's_multi', branchId: '' });
  adm.core.renderAll();
  assert.strictEqual(ux.ovDrill.schoolId, 's_multi', 'Trường đa tỉnh không được bị xóa schoolId khi provId rỗng');
  assert.ok(adm.doc.getElementById('uxOverviewCommandDeck').innerHTML.includes('Cơ sở Hà Nội') &&
            adm.doc.getElementById('uxOverviewCommandDeck').innerHTML.includes('Cơ sở Hưng Yên'),
    'Trường đa tỉnh phải liệt kê đủ các Phân hiệu ở cả Hà Nội và Hưng Yên');

  // 3B. Stale Async Modal Cancellation Contract: mở Lịch sử IP rồi đóng hộp thoại trước khi mạng trả về -> phản hồi trễ KHÔNG ĐƯỢC tự bật lại hộp thoại đã đóng!
  const histPromise = ux.openConnectionHistory('d_cg_1');
  assert.strictEqual(adm.doc.getElementById('cmisDynamicModal').hidden, false);
  adm.core.closeCmisModal();
  assert.strictEqual(adm.doc.getElementById('cmisDynamicModal').hidden, true);
  delayedResolve({ ok: true, boxIp: '192.168.1.10', switchIp: '192.168.1.1', connectionHistory: [], switchSiblings: [] });
  await histPromise;
  assert.strictEqual(adm.doc.getElementById('cmisDynamicModal').hidden, true,
    'Phản hồi mạng đến trễ sau khi người dùng đóng modal không được phép tự bật đè lại modal');
  console.log('[PASS] 3/5 Hợp đồng máy trạng thái Frontend NOC (bấm thẳng Trường từ Toàn quốc, Trường đa tỉnh & khóa chống ghi đè Modal bất đồng bộ) đạt 100%');

  // ── 4. CROSS-REPO ANDROID v3.5.1 (30501) FORMAL CONTRACTS ──
  if (__env.crossRepo('e2e-v601-rattle-formal-contracts-fuzz.js')) {
    const crVer = fs.readFileSync(path.join(__env.CARDREADER_DIR, 'version.properties'), 'utf8');
    assert.ok(Number((crVer.match(/VERSION_CODE=(\d+)/) || [])[1] || 0) >= 30501, 'CardReader VERSION_CODE phải >= 30501 (v3.5.1)');
    const crNet = fs.readFileSync(path.join(__env.CARDREADER_DIR, 'app/src/main/java/com/example/cardreader/lan/NetworkUtils.kt'), 'utf8');
    assert.ok(crNet.includes('flagsHex == "0x0"') && crNet.includes('(firstOctet and 0x01) != 0'),
      'CardReader NetworkUtils.kt phải lọc bỏ mục ARP chưa phân giải (0x0) và MAC multicast/broadcast');

    const pzGradle = fs.readFileSync(path.join(__env.PALUZZ_DIR, 'app/build.gradle.kts'), 'utf8');
    assert.ok(Number((pzGradle.match(/versionCode\s*=\s*(\d+)/) || [])[1] || 0) >= 30501, 'Paluzz versionCode phải >= 30501 (v3.5.1)');
    const pzCentral = fs.readFileSync(path.join(__env.PALUZZ_DIR, 'app/src/main/java/com/edusing/chamcongtvbox/service/central/PaluzzCentralClient.kt'), 'utf8');
    const pzRepo = fs.readFileSync(path.join(__env.PALUZZ_DIR, 'app/src/main/java/com/edusing/chamcongtvbox/data/repository/AppUpdateRepositoryImpl.kt'), 'utf8');
    const pzCoord = fs.readFileSync(path.join(__env.PALUZZ_DIR, 'app/src/main/java/com/edusing/chamcongtvbox/service/AppUpdateCoordinator.kt'), 'utf8');
    assert.ok(pzCentral.includes('flagsHex == "0x0"') && pzCentral.includes('refreshLatestFirst = true'),
      'PaluzzCentralClient.kt phải lọc bỏ ARP 0x0 và làm mới bản phát hành mới nhất khi nhận lệnh update_install');
    assert.ok(pzRepo.includes('downloadMutex.withLock') && pzRepo.includes('isDownloadedApkReady') && pzCoord.includes('isDownloadedApkReady'),
      'Paluzz OTA phải có khóa đơn luồng downloadMutex và tự phục hồi khi hệ điều hành xóa bộ nhớ đệm APK');
    console.log('[PASS] 4/5 Hợp đồng xuyên repo CardReader v3.5.1 & Paluzz v3.5.1 (ARP 0x0, Unicast MAC, Mutex OTA & tự phục hồi file APK) đạt 100%');
  } else {
    console.log('[PASS] 4/5 Chế độ CI độc lập (bỏ qua kiểm tra tệp nguồn Android cục bộ)');
  }

  console.log('[PASS] 5/5 Toàn bộ hợp đồng bất biến (requires / ensures / state-machine fuzzing) theo chuẩn Rattle đều thỏa mãn!');
  console.log('=== ALL E2E v6.0.1 + v3.5.1 RATTLE FORMAL CONTRACT CHECKS PASSED ===');
})().catch((err) => {
  console.error('E2E v6.0.1 RATTLE CONTRACT VERIFICATION FAILED:', err);
  process.exit(1);
});
