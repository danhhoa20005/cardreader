'use strict';
const __env = require('./_env');


const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const crypto = require('crypto');
const net = require('net');
const vm = require('vm');
const { spawn } = require('child_process');

const SERVER_JS = require('path').join(__env.SERVER_DIR, 'cardreader-central-server.js');
const PORT = 15840;
const ADMIN_PASS = 'AdminMultiProvArch_v340!';

function httpReq(method, urlPath, body, token) {
  return new Promise((resolve, reject) => {
    const payload = body !== undefined ? Buffer.from(JSON.stringify(body), 'utf8') : null;
    const headers = {};
    if (payload) {
      headers['Content-Type'] = 'application/json';
      headers['Content-Length'] = payload.length;
    }
    if (token) headers['Authorization'] = `Bearer ${token}`;
    const req = http.request({
      hostname: '127.0.0.1',
      port: PORT,
      path: urlPath,
      method,
      headers
    }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        let json = null;
        try { json = JSON.parse(text); } catch (_) {}
        resolve({ status: res.statusCode, headers: res.headers, text, json });
      });
    });
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

function connectDeviceWs(wsPath) {
  return new Promise((resolve, reject) => {
    const key = crypto.randomBytes(16).toString('base64');
    const sock = net.createConnection({ host: '127.0.0.1', port: PORT }, () => {
      sock.write(
        `GET ${wsPath} HTTP/1.1\r\n` +
        `Host: 127.0.0.1:${PORT}\r\n` +
        `Upgrade: websocket\r\n` +
        `Connection: Upgrade\r\n` +
        `Sec-WebSocket-Key: ${key}\r\n` +
        `Sec-WebSocket-Version: 13\r\n\r\n`
      );
    });
    let upgraded = false;
    let buf = Buffer.alloc(0);
    const messages = [];
    const waiters = [];
    const pushMsg = (obj) => {
      if (waiters.length) waiters.shift()(obj);
      else messages.push(obj);
    };
    const sendRawFrame = (opcode, payloadBuf) => {
      const mask = crypto.randomBytes(4);
      const len = payloadBuf.length;
      const head = len < 126 ? Buffer.alloc(6) : Buffer.alloc(8);
      head[0] = 0x80 | opcode;
      if (len < 126) {
        head[1] = 0x80 | len;
        mask.copy(head, 2);
      } else {
        head[1] = 0x80 | 126;
        head.writeUInt16BE(len, 2);
        mask.copy(head, 4);
      }
      const masked = Buffer.from(payloadBuf);
      for (let i = 0; i < masked.length; i++) masked[i] ^= mask[i & 3];
      sock.write(Buffer.concat([head, masked]));
    };
    const parseFrames = () => {
      while (buf.length >= 2) {
        const opcode = buf[0] & 0x0f;
        const masked = (buf[1] & 0x80) !== 0;
        let len = buf[1] & 0x7f;
        let off = 2;
        if (len === 126) {
          if (buf.length < 4) return;
          len = buf.readUInt16BE(2);
          off = 4;
        }
        const mLen = masked ? 4 : 0;
        if (buf.length < off + mLen + len) return;
        let payload = buf.subarray(off + mLen, off + mLen + len);
        if (masked) {
          const m = buf.subarray(off, off + 4);
          payload = Buffer.from(payload);
          for (let i = 0; i < payload.length; i++) payload[i] ^= m[i & 3];
        }
        buf = buf.subarray(off + mLen + len);
        if (opcode === 0x01) {
          try { pushMsg(JSON.parse(payload.toString('utf8'))); } catch (_) {}
        } else if (opcode === 0x09) {
          sendRawFrame(0x0a, payload);
        }
      }
    };
    sock.on('data', (chunk) => {
      buf = Buffer.concat([buf, chunk]);
      if (!upgraded) {
        const idx = buf.indexOf('\r\n\r\n');
        if (idx !== -1) {
          const hdr = buf.subarray(0, idx).toString('utf8');
          if (!hdr.includes('101')) return reject(new Error('WS failed: ' + hdr));
          upgraded = true;
          buf = buf.subarray(idx + 4);
          resolve({
            sendJson(obj) { sendRawFrame(0x01, Buffer.from(JSON.stringify(obj), 'utf8')); },
            nextMatching(pred, timeoutMs = 4000) {
              for (let i = 0; i < messages.length; i++) {
                if (pred(messages[i])) return Promise.resolve(messages.splice(i, 1)[0]);
              }
              return new Promise((resW, rejW) => {
                const t = setTimeout(() => rejW(new Error('WS timeout')), timeoutMs);
                const check = (m) => {
                  if (pred(m)) { clearTimeout(t); resW(m); }
                  else waiters.unshift(check);
                };
                waiters.push(check);
              });
            },
            close() { try { sock.destroy(); } catch (_) {} }
          });
          parseFrames();
        }
      } else {
        parseFrames();
      }
    });
    sock.on('error', reject);
  });
}

(async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cmis-e2e-v340-'));
  const proc = spawn(process.execPath, [SERVER_JS], {
    env: {
      ...process.env,
      PORT: String(PORT),
      DATA_DIR: tmpDir,
      ADMIN_PASSWORD: ADMIN_PASS,
      CR_NO_SUPERVISOR: '1',
      CR_SKIP_AUTOSTART_TUNNEL: '1'
    },
    stdio: ['ignore', 'pipe', 'pipe']
  });

  let stderrOut = '';
  proc.stderr.on('data', (d) => { stderrOut += d.toString(); });

  try {
    let health = null;
    for (let i = 0; i < 125; i++) {
      try {
        const r = await httpReq('GET', '/api/health');
        if (r.status === 200 && r.json && r.json.ok) { health = r.json; break; }
      } catch (_) {}
      await new Promise((r) => setTimeout(r, 150));
    }
    assert(health && parseFloat(health.version) >= 3.4, 'Expected >= v3.4.0, got ' + (health && health.version) + ' stderr=' + stderrOut);

    // 1. Kiểm tra kiến trúc UI 2 trục (ORG: Trường ▸ Phân hiệu đa tỉnh/xã | GEO: Tỉnh ▸ Xã ▸ Phân hiệu) & cú pháp JS inline
    const htmlRes = await httpReq('GET', '/');
    assert.strictEqual(htmlRes.status, 200);
    assert(!htmlRes.text.includes('${'), 'Portal HTML must not contain raw template literal leaks');
    const scripts = [...htmlRes.text.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)];
    assert(scripts.length >= 1);
    scripts.forEach((m, idx) => {
      if (m[1].trim()) new vm.Script(m[1], { filename: `portal-v340-${idx}.js` });
    });

    const requiredV340Markers = [
      "treeAxis: 'ORG'",
      "clusterAxis: 'ORG'",
      "localStorage.getItem('cr_group_by_mode') || 'SCHOOL_MULTI_AREA_BRANCH'",
      'stdUnitOrgProvFilter',
      'btnBranchViewWholeSchool',
      'Xem toàn Trường (',
      'Theo Trường (Đa tỉnh/xã)',
      'Theo Địa bàn (Tỉnh›Xã›PH)',
      'Toàn quốc — Mọi Trường đa Tỉnh / đa Xã',
      "{ k: 'schools', title: '3. Trường / Hệ thống Trường', one: 'trường', parent: null"
    ];
    for (const mk of requiredV340Markers) {
      assert(htmlRes.text.includes(mk), 'Missing v3.4.0 architecture UI marker: ' + mk);
    }

    // Xác nhận trong hàm renderCmisUnitsStandardTreeView nhánh GEO không bao giờ nhân bản nút S:<schoolId> cho Trường đã có Phân hiệu!
    const fnStart = htmlRes.text.indexOf('function renderCmisUnitsStandardTreeView(');
    const fnEnd = htmlRes.text.indexOf('const leftTreeHtml =', fnStart);
    assert(fnStart > 0 && fnEnd > fnStart, 'Expected renderCmisUnitsStandardTreeView block');
    const treeFnSrc = htmlRes.text.slice(fnStart, fnEnd);
    const geoElseIdx = treeFnSrc.indexOf('// Chế độ Địa bàn hành chính: Hệ thống Toàn quốc ▸ Tỉnh/Thành ▸ Phường/Xã ▸ Điểm trường/Phân hiệu');
    assert(geoElseIdx > 0, 'Expected GEO branch comment in renderCmisUnitsStandardTreeView');
    const geoLoopSlice = treeFnSrc.slice(geoElseIdx);
    assert(geoLoopSlice.includes('renderBranchNodeHtml(b, true)'), 'GEO tree must render branch nodes directly under Ward with School › Branch title');
    assert(!geoLoopSlice.includes('renderTopSchoolNodeHtml'), 'GEO tree MUST NOT duplicate School parent nodes under Provinces/Wards!');
    console.log('[PASS] 1. Portal v3.4.0 Dual-Axis Architecture (ORG unified School vs GEO non-duplicated Branch) & JS syntax verified');

    // Đăng nhập Admin & lấy danh mục Tỉnh/Xã chuẩn
    const login = await httpReq('POST', '/api/auth/login', { username: 'admin', password: ADMIN_PASS });
    assert.strictEqual(login.status, 200);
    const adminToken = login.json.token;

    const cat = (await httpReq('GET', '/api/vn-catalog', undefined, adminToken)).json;
    const catHN = cat.provinces.find((p) => p.name.includes('Hà Nội'));
    const catHY = cat.provinces.find((p) => p.name.includes('Hưng Yên'));
    const catTH = cat.provinces.find((p) => p.name.includes('Thanh Hóa'));
    const catBN = cat.provinces.find((p) => p.name.includes('Bắc Ninh'));
    const catDN = cat.provinces.find((p) => p.name.includes('Đà Nẵng'));
    const catNA = cat.provinces.find((p) => p.name.includes('Nghệ An'));
    assert(catHN && catHY && catTH && catBN && catDN && catNA, 'Expected all 6 test provinces in catalog');

    const hnW1 = catHN.wards[0];
    const hnW2 = catHN.wards[1];
    const hyW1 = catHY.wards[0];
    const thW1 = catTH.wards[0];
    const thW2 = catTH.wards[1];
    const bnW1 = catBN.wards[0];
    const dnW1 = catDN.wards[0];
    const naW1 = catNA.wards[0];

    // 2. Tạo trực tiếp Trường đa tỉnh/xã KHÔNG CẦN truyền provinceId hay wardId (wardId: '') với 3 Phân hiệu ở 3 Tỉnh khác nhau!
    const createEdison = await httpReq('POST', '/api/units/schools', {
      name: 'Hệ thống Trường Liên cấp Quốc gia Edison',
      code: 'EDISON-VN',
      wardId: '',
      branchNames: [
        `Cơ sở Hà Nội 1 | ${catHN.name} | ${hnW1.name}`,
        `Phân hiệu Hưng Yên | ${catHY.name} | ${hyW1.name}`,
        `Phân hiệu Thanh Hóa | ${catTH.name} | ${thW1.name}`
      ]
    }, adminToken);
    assert.strictEqual(createEdison.status, 200, 'Create multi-province school without wardId failed: ' + createEdison.text);
    const edisonId = createEdison.json.item.id;
    assert(edisonId, 'Expected school id');

    // Thêm Phân hiệu thứ 4 ở XÃ KHÁC trong cùng Hà Nội qua /api/units/branches/bulk mà không truyền wardId cấp trên
    const addBr4 = await httpReq('POST', '/api/units/branches/bulk', {
      schoolId: edisonId,
      branchNames: [`Cơ sở Hà Nội 2 | ${catHN.name} | ${hnW2.name}`]
    }, adminToken);
    assert.strictEqual(addBr4.status, 200, 'Bulk add 4th branch failed: ' + addBr4.text);

    let ov = (await httpReq('GET', '/api/admin/overview', undefined, adminToken)).json;
    assert.strictEqual(ov.cmisUnits.schools.length, 1, 'Must have EXACTLY 1 unified School record across 3 provinces');
    let edison = ov.cmisUnits.schools[0];
    assert.strictEqual(edison.isMultiProvince, true);
    assert.strictEqual(edison.isMultiWard, true);
    assert.strictEqual(edison.activeProvinceIds.length, 3, 'Edison must span 3 active provinces');
    assert.strictEqual(edison.activeWardIds.length, 4, 'Edison must span 4 active wards');
    assert.strictEqual(edison.stats.branches, 4);
    console.log('[PASS] 2. Created unified Multi-Province School directly WITHOUT wardId, spanning 3 Provinces & 4 Wards under 1 single School entity');

    // 3. Tạo Trường rỗng hoàn toàn chưa gán Tỉnh/Xã (0 wardId, 0 branchNames) rồi mở Phân hiệu liên tỉnh qua Quick Setup
    const createVas = await httpReq('POST', '/api/units/schools', {
      name: 'Trường Phổ thông Liên tỉnh Việt Úc'
    }, adminToken);
    assert.strictEqual(createVas.status, 200, 'Empty multi-province school creation must succeed: ' + createVas.text);
    const vasId = createVas.json.item.id;
    assert.strictEqual(createVas.json.item.wardId, '');

    const qsVas1 = await httpReq('POST', '/api/admin/quick-setup', {
      lookupIdentifier: 'AA:BB:CC:34:50:01',
      deviceCategory: 'TV_BOX',
      preCreateIfMissing: true,
      schoolId: vasId,
      branchId: '__NEW__',
      newBranchName: 'Phân hiệu Đà Nẵng',
      provinceName: catDN.name,
      wardName: dnW1.name,
      autoName: true,
      systemMode: 'DONTRA',
      username: 'vas_edu'
    }, adminToken);
    assert.strictEqual(qsVas1.status, 200, 'Quick setup attach Đà Nẵng branch to wardless school failed: ' + qsVas1.text);

    const qsVas2 = await httpReq('POST', '/api/admin/quick-setup', {
      lookupIdentifier: 'AA:BB:CC:34:50:02',
      deviceCategory: 'PALUZZ_BOX',
      preCreateIfMissing: true,
      schoolId: vasId,
      branchId: '__NEW__',
      newBranchName: 'Phân hiệu Nghệ An',
      provinceName: catNA.name,
      wardName: naW1.name,
      autoName: true,
      systemMode: 'PALUZZ',
      username: 'vas_edu'
    }, adminToken);
    assert.strictEqual(qsVas2.status, 200, 'Quick setup attach Nghệ An branch to existing school failed: ' + qsVas2.text);
    assert.strictEqual(qsVas2.json.device.unitSchoolId, vasId);
    console.log('[PASS] 3. Created headquarters-free School (wardId="") and attached Đà Nẵng + Nghệ An branches cleanly via Quick Setup');

    // 4. Gán 4 TV Box vào 4 Phân hiệu của Edison & kiểm chứng Thống kê ORG vs GEO chính xác tuyệt đối (0 nhân bản!)
    ov = (await httpReq('GET', '/api/admin/overview', undefined, adminToken)).json;
    const edBranches = ov.cmisUnits.branches.filter((b) => b.schoolId === edisonId);
    assert.strictEqual(edBranches.length, 4);
    const brHn1 = edBranches.find((b) => b.name.includes('Hà Nội 1'));
    const brHn2 = edBranches.find((b) => b.name.includes('Hà Nội 2'));
    const brHy = edBranches.find((b) => b.name.includes('Hưng Yên'));
    const brTh = edBranches.find((b) => b.name.includes('Thanh Hóa'));

    const boxHn1 = await httpReq('POST', '/api/admin/quick-setup', {
      lookupIdentifier: 'AA:BB:CC:34:01:01', deviceCategory: 'TV_BOX', preCreateIfMissing: true,
      branchId: brHn1.id, autoName: true, systemMode: 'DONTRA', username: 'edison_acc'
    }, adminToken);
    const boxHn2 = await httpReq('POST', '/api/admin/quick-setup', {
      lookupIdentifier: 'AA:BB:CC:34:01:02', deviceCategory: 'PALUZZ_BOX', preCreateIfMissing: true,
      branchId: brHn2.id, autoName: true, systemMode: 'PALUZZ', username: 'edison_acc'
    }, adminToken);
    const boxHy = await httpReq('POST', '/api/admin/quick-setup', {
      lookupIdentifier: 'AA:BB:CC:34:02:01', deviceCategory: 'TV_BOX', preCreateIfMissing: true,
      branchId: brHy.id, autoName: true, systemMode: 'DIEMDANH', username: 'edison_acc'
    }, adminToken);
    const boxTh = await httpReq('POST', '/api/admin/quick-setup', {
      lookupIdentifier: 'AA:BB:CC:34:03:01', deviceCategory: 'PALUZZ_BOX', preCreateIfMissing: true,
      branchId: brTh.id, autoName: true, systemMode: 'PALUZZ', username: 'edison_acc'
    }, adminToken);
    assert(boxHn1.status === 200 && boxHn2.status === 200 && boxHy.status === 200 && boxTh.status === 200);

    ov = (await httpReq('GET', '/api/admin/overview', undefined, adminToken)).json;
    const U = ov.cmisUnits;
    assert.strictEqual(U.schools.length, 2, 'Exact 2 schools total (Edison + Việt Úc)');
    edison = U.schools.find((s) => s.id === edisonId);
    const vas = U.schools.find((s) => s.id === vasId);
    assert.strictEqual(edison.stats.branches, 4);
    assert.strictEqual(edison.stats.boxTotal, 4);
    assert.strictEqual(vas.stats.branches, 2);
    assert.strictEqual(vas.stats.boxTotal, 2);

    const pHN = U.provinces.find((p) => p.name.includes('Hà Nội'));
    const pHY = U.provinces.find((p) => p.name.includes('Hưng Yên'));
    const pTH = U.provinces.find((p) => p.name.includes('Thanh Hóa'));
    const pDN = U.provinces.find((p) => p.name.includes('Đà Nẵng'));
    const pNA = U.provinces.find((p) => p.name.includes('Nghệ An'));
    assert.strictEqual(pHN.stats.branches, 2);
    assert.strictEqual(pHN.stats.boxTotal, 2, 'Hà Nội only counts its 2 local boxes, NOT 4!');
    assert.strictEqual(pHY.stats.branches, 1);
    assert.strictEqual(pHY.stats.boxTotal, 1, 'Hưng Yên only counts its 1 local box, NOT 4!');
    assert.strictEqual(pTH.stats.branches, 1);
    assert.strictEqual(pTH.stats.boxTotal, 1, 'Thanh Hóa only counts its 1 local box, NOT 4!');
    assert.strictEqual(pDN.stats.boxTotal, 1);
    assert.strictEqual(pNA.stats.boxTotal, 1);

    const wHn1 = U.wards.find((w) => w.id === brHn1.wardId);
    const wHn2 = U.wards.find((w) => w.id === brHn2.wardId);
    assert.strictEqual(wHn1.stats.branches, 1);
    assert.strictEqual(wHn1.stats.boxTotal, 1);
    assert.strictEqual(wHn2.stats.branches, 1);
    assert.strictEqual(wHn2.stats.boxTotal, 1);

    const sumProvBoxes = U.provinces.reduce((s, p) => s + p.stats.boxTotal, 0);
    const sumSchoolBoxes = U.schools.reduce((s, sc) => s + sc.stats.boxTotal, 0);
    assert.strictEqual(sumProvBoxes, 6);
    assert.strictEqual(sumSchoolBoxes, 6);
    assert.strictEqual(U.total.boxTotal, 6);
    console.log('[PASS] 4. Zero-duplication ORG vs GEO stats verified across 5 Provinces, 6 Wards, 2 Multi-Province Schools, 6 Branches, 6 Boxes');

    // 5. Di chuyển Phân hiệu khỏi Hà Nội sang Bắc Ninh & Xóa Xã trụ sở cũ -> Khử sạch 100% "bóng ma" ở Hà Nội!
    // Tạo Tỉnh Bắc Ninh + Xã bnW1 trong DB qua /api/units/branches/bulk hoặc chuyển brHn1 sang Bắc Ninh
    const createBnProv = await httpReq('POST', '/api/units/provinces', { name: catBN.name, code: catBN.code }, adminToken);
    assert.strictEqual(createBnProv.status, 200);
    const createBnWard = await httpReq('POST', '/api/units/wards', {
      provinceId: createBnProv.json.item.id,
      name: bnW1.name,
      code: bnW1.code
    }, adminToken);
    assert.strictEqual(createBnWard.status, 200);
    const bnWardDbId = createBnWard.json.item.id;

    // Chuyển Cơ sở Hà Nội 1 (cùng Box của nó) sang Bắc Ninh!
    const moveBr1 = await httpReq('PUT', `/api/units/branches/${encodeURIComponent(brHn1.id)}`, {
      name: 'Cơ sở Bắc Ninh',
      wardId: bnWardDbId
    }, adminToken);
    assert.strictEqual(moveBr1.status, 200, 'Move branch across province failed: ' + moveBr1.text);

    // Gỡ Box khỏi Cơ sở Hà Nội 2 rồi xóa Cơ sở Hà Nội 2 + xóa luôn cả 2 Xã Hà Nội cũ (kể cả Xã đang là wardId tham chiếu cũ của Edison!)
    const unassignHn2Box = await httpReq('DELETE', `/api/admin/devices/${encodeURIComponent(boxHn2.json.device.deviceId)}`, undefined, adminToken);
    assert.strictEqual(unassignHn2Box.status, 200);
    const delBrHn2 = await httpReq('DELETE', `/api/units/branches/${encodeURIComponent(brHn2.id)}`, undefined, adminToken);
    assert.strictEqual(delBrHn2.status, 200);

    const delOldHqWard = await httpReq('DELETE', `/api/units/wards/${encodeURIComponent(brHn1.wardId)}`, undefined, adminToken);
    assert.strictEqual(delOldHqWard.status, 200, 'Deleting old reference wardId MUST NOT be blocked once no branches remain there: ' + delOldHqWard.text);
    const delOldWard2 = await httpReq('DELETE', `/api/units/wards/${encodeURIComponent(brHn2.wardId)}`, undefined, adminToken);
    assert.strictEqual(delOldWard2.status, 200);

    ov = (await httpReq('GET', '/api/admin/overview', undefined, adminToken)).json;
    edison = ov.cmisUnits.schools.find((s) => s.id === edisonId);
    const pHNAfter = ov.cmisUnits.provinces.find((p) => p.name.includes('Hà Nội'));
    assert.strictEqual(pHNAfter.stats.branches, 0);
    assert.strictEqual(pHNAfter.stats.schools, 0, 'Hà Nội must have 0 ghost schools after all branches moved away!');
    assert(!edison.activeProvinceIds.includes(pHNAfter.id), 'Edison activeProvinceIds must NOT retain ghost Hà Nội!');
    assert.strictEqual(edison.activeProvinceIds.length, 3, 'Edison now spans Bắc Ninh, Hưng Yên, Thanh Hóa');
    console.log('[PASS] 5. Cross-province branch relocation & old HQ ward deletion eliminated 100% of ghost province/ward references');

    // 6. Đổi tên Trường liên tỉnh qua PUT /api/units/schools/:id không cần truyền wardId -> Đồng bộ xuống toàn bộ Box ở 3 Tỉnh
    const renameEdison = await httpReq('PUT', `/api/units/schools/${encodeURIComponent(edisonId)}`, {
      name: 'Hệ thống Giáo dục Liên tỉnh Edison Quốc Tế',
      code: 'EDISON-INTL'
    }, adminToken);
    assert.strictEqual(renameEdison.status, 200, 'PUT school without wardId failed: ' + renameEdison.text);

    ov = (await httpReq('GET', '/api/admin/overview', undefined, adminToken)).json;
    const boxBnAfter = ov.devices.find((d) => d.deviceId === boxHn1.json.device.deviceId);
    const boxThAfter = ov.devices.find((d) => d.deviceId === boxTh.json.device.deviceId);
    assert.strictEqual(boxBnAfter.schoolName, 'Hệ thống Giáo dục Liên tỉnh Edison Quốc Tế');
    assert.strictEqual(boxThAfter.schoolName, 'Hệ thống Giáo dục Liên tỉnh Edison Quốc Tế');
    assert(boxBnAfter.provinceName.includes('Bắc Ninh'));
    assert(boxThAfter.provinceName.includes('Thanh Hóa'));
    console.log('[PASS] 6. Updating multi-province School without wardId propagated cleanly to branches & TV Boxes across all 3 Provinces');

    // 7. Kiểm chứng RBAC chặt chẽ theo Tỉnh cho Kỹ thuật viên phụ trách riêng Thanh Hóa
    const pTHCurrent = ov.cmisUnits.provinces.find((p) => p.name.includes('Thanh Hóa'));
    const createOp = await httpReq('POST', '/api/users', {
      username: 'op_thanhhoa_v340',
      name: 'KTV Thanh Hóa v340',
      role: 'operator',
      password: 'OpPassTH_v340!',
      provinceIds: [pTHCurrent.id],
      mustChangePassword: false
    }, adminToken);
    assert.strictEqual(createOp.status, 200);
    const opLogin = await httpReq('POST', '/api/auth/login', { username: 'op_thanhhoa_v340', password: 'OpPassTH_v340!' });
    assert.strictEqual(opLogin.status, 200);
    const opToken = opLogin.json.token;

    const opOv = (await httpReq('GET', '/api/admin/overview', undefined, opToken)).json;
    assert.strictEqual(opOv.cmisUnits.provinces.length, 1);
    assert.strictEqual(opOv.cmisUnits.schools.length, 1, 'Operator sees Edison because Edison has 1 branch in Thanh Hóa');
    assert.strictEqual(opOv.cmisUnits.schools[0].stats.branches, 1, 'Operator only sees 1 branch in Thanh Hóa');
    assert.strictEqual(opOv.cmisUnits.schools[0].stats.boxTotal, 1, 'Operator only sees 1 box in Thanh Hóa');

    // Cố tình tạo Trường không tỉnh hoặc có phân hiệu ngoài Thanh Hóa -> 403
    const opCreateGlobalSc = await httpReq('POST', '/api/units/schools', { name: 'Trường Vượt Quyền' }, opToken);
    assert.strictEqual(opCreateGlobalSc.status, 403, 'Scoped operator must not create global wardless school');
    const opCreateCrossBr = await httpReq('POST', '/api/units/branches/bulk', {
      schoolId: edisonId,
      branchNames: [`Phân hiệu Lậu | ${catBN.name} | ${bnW1.name}`]
    }, opToken);
    assert.strictEqual(opCreateCrossBr.status, 403, 'Scoped operator must not add branch in Bắc Ninh');

    // Cố tình sửa tên Trường liên tỉnh Edison -> 403 (vì Edison có phân hiệu ở Bắc Ninh & Hưng Yên ngoài phạm vi KTV Thanh Hóa)
    const opEditMultiSc = await httpReq('PUT', `/api/units/schools/${encodeURIComponent(edisonId)}`, {
      name: 'KTV Tự Đổi Tên Trường Toàn Quốc'
    }, opToken);
    assert.strictEqual(opEditMultiSc.status, 403, 'Scoped operator must not rename multi-province school spanning outside their province');

    // Nhưng KTV Thanh Hóa được phép mở thêm Phân hiệu mới cho Edison NGAY TRONG TỈNH THANH HÓA!
    const opAddLocalBr = await httpReq('POST', '/api/units/branches/bulk', {
      schoolId: edisonId,
      branchNames: [`Phân hiệu Thanh Hóa 2 | ${catTH.name} | ${thW2.name}`]
    }, opToken);
    assert.strictEqual(opAddLocalBr.status, 200, 'Scoped operator must be allowed to open a branch inside their assigned province: ' + opAddLocalBr.text);
    console.log('[PASS] 7. Province-scoped RBAC on Multi-Province School verified (isolated view, blocked cross-province tampering, allowed local branch addition)');

    // 8. Điều khiển đồng loạt cấp Trường xuyên 3 Tỉnh (Bắc Ninh Online TV_BOX + Thanh Hóa Online PALUZZ_BOX + Hưng Yên Offline TV_BOX)
    const idBn = boxHn1.json.device.deviceId;
    const idHy = boxHy.json.device.deviceId;
    const idTh = boxTh.json.device.deviceId;

    const wsBn = await connectDeviceWs(`/ws/device?deviceId=${encodeURIComponent(idBn)}&deviceToken=tok_bn_340&category=TV_BOX`);
    wsBn.sendJson({ type: 'hello', deviceId: idBn, deviceToken: 'tok_bn_340', deviceCategory: 'TV_BOX', mac: 'AA:BB:CC:34:01:01', status: { versionName: '3.1.4' } });
    await wsBn.nextMatching((m) => Boolean(m));

    const wsTh = await connectDeviceWs(`/ws/device?deviceId=${encodeURIComponent(idTh)}&deviceToken=tok_th_340&category=PALUZZ_BOX`);
    wsTh.sendJson({ type: 'hello', deviceId: idTh, deviceToken: 'tok_th_340', deviceCategory: 'PALUZZ_BOX', mac: 'AA:BB:CC:34:03:01', status: { versionName: '3.1.4' } });
    await wsTh.nextMatching((m) => Boolean(m));

    const cmdsBn = [];
    const cmdsTh = [];
    const pump = async (ws, arr) => {
      while (true) {
        let msg;
        try { msg = await ws.nextMatching((m) => m && m.type === 'command', 5000); } catch (_) { break; }
        arr.push(msg.command);
        ws.sendJson({ type: 'ack', cmdId: msg.command.cmdId, ok: true, message: 'OK v340' });
      }
    };
    pump(wsBn, cmdsBn);
    pump(wsTh, cmdsTh);

    const batchRes = await httpReq('POST', '/api/admin/batch', {
      targets: [idBn, idHy, idTh],
      categoryFilter: 'ALL',
      operation: 'unified_action',
      unifiedAction: 'start_or_open'
    }, adminToken);
    assert.strictEqual(batchRes.status, 200);
    assert.strictEqual(batchRes.json.affected, 3);
    assert.strictEqual(batchRes.json.pushedLive, 2);
    assert.strictEqual(batchRes.json.queuedOffline, 1);
    assert(cmdsBn.some((c) => c.commandType === 'action' && c.payload.action === 'connect_now'));
    assert(cmdsTh.some((c) => c.commandType === 'chamcong' && c.payload.action === 'start_attendance'));

    wsBn.close();
    wsTh.close();
    console.log('[PASS] 8. Unified School-wide Batch Control dispatched across 3 Provinces (Bắc Ninh CardReader + Thanh Hóa Paluzz + Hưng Yên Offline Queue)');

    console.log('\nALL 8/8 MULTI-PROVINCE / MULTI-WARD SCHOOL ARCHITECTURE E2E TESTS (v3.4.0) PASSED 100%!');
  } finally {
    await new Promise((resolve) => {
      proc.once('exit', resolve);
      proc.kill('SIGTERM');
      setTimeout(() => { try { proc.kill('SIGKILL'); } catch (_) {} resolve(); }, 1500);
    });
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
})().catch((err) => {
  console.error('E2E v3.4.0 TEST FAILED:', err);
  process.exit(1);
});
