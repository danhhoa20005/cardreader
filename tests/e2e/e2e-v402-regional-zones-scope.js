'use strict';
const __env = require('./_env');


/**
 * E2E v4.0.2 — Khu vực quản lý (Vùng/Cụm) & Phạm vi phân quyền nhiều cấp
 *  1. CRUD Vùng + chống chồng chéo Tỉnh/Xã + RBAC ghi (chỉ Admin toàn quốc)
 *  2. Quy tắc Xã ưu tiên Tỉnh, thống kê Vùng không nhân đôi, zoneId trên Box & Phân hiệu
 *  3. Phạm vi tài khoản theo Vùng / Xã / Trường / Phân hiệu: xem, điều khiển, sửa đơn vị
 *  4. Người phụ trách Vùng đồng bộ vào phạm vi tài khoản + chặn vô tình nâng quyền Toàn quốc
 *  5. Báo cáo khu vực JSON + CSV (BOM UTF-8)
 */

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { spawn } = require('child_process');

const SERVER_JS = require('path').join(__env.SERVER_DIR, 'cardreader-central-server.js');
const PORT = 15862;
const ADMIN_PASS = 'AdminZones_v402!';

function req(method, urlPath, body, token) {
  return new Promise((resolve, reject) => {
    const payload = body !== undefined ? Buffer.from(JSON.stringify(body), 'utf8') : null;
    const headers = {};
    if (payload) { headers['Content-Type'] = 'application/json'; headers['Content-Length'] = payload.length; }
    if (token) headers.Authorization = `Bearer ${token}`;
    const r = http.request({ hostname: '127.0.0.1', port: PORT, path: urlPath, method, headers }, (res) => {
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
    if (payload) r.write(payload);
    r.end();
  });
}

(async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cmis-e2e-v402-'));
  const proc = spawn(process.execPath, [SERVER_JS], {
    env: { ...process.env, PORT: String(PORT), DATA_DIR: tmpDir, ADMIN_PASSWORD: ADMIN_PASS, CR_NO_SUPERVISOR: '1', CR_SKIP_AUTOSTART_TUNNEL: '1' },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  let stderr = '';
  proc.stderr.on('data', (d) => { stderr += d.toString(); });
  try {
    let ok = false;
    for (let i = 0; i < 60 && !ok; i++) {
      try { const h = await req('GET', '/api/health'); ok = h.status === 200; } catch (_) {}
      if (!ok) await new Promise((r) => setTimeout(r, 150));
    }
    assert(ok, 'server not healthy: ' + stderr);

    const admin = (await req('POST', '/api/auth/login', { username: 'admin', password: ADMIN_PASS })).json.token;
    const cat = (await req('GET', '/api/vn-catalog', undefined, admin)).json;
    const pick = (needle) => cat.provinces.find((p) => p.name.includes(needle));
    const cHN = pick('Hà Nội');
    const cTH = pick('Thanh Hóa');
    const cDN = pick('Đà Nẵng');
    const cHY = pick('Hưng Yên');
    assert(cHN && cTH && cDN && cHY, 'catalog provinces missing');

    // ---------- Seed: School A (HN w0, HN w1, TH w0) + School B (DN w0) + 4 Boxes ----------
    const scA = await req('POST', '/api/units/schools', {
      name: 'Trường Liên cấp Khu vực A', code: 'KVA', wardId: '',
      branchNames: [
        `PH Hà Nội 1 | ${cHN.name} | ${cHN.wards[0].name}`,
        `PH Hà Nội 2 | ${cHN.name} | ${cHN.wards[1].name}`,
        `PH Thanh Hóa | ${cTH.name} | ${cTH.wards[0].name}`
      ]
    }, admin);
    assert.strictEqual(scA.status, 200, scA.text);
    const scB = await req('POST', '/api/units/schools', {
      name: 'Trường Miền Trung B', code: 'MTB', wardId: '',
      branchNames: [`PH Đà Nẵng | ${cDN.name} | ${cDN.wards[0].name}`]
    }, admin);
    assert.strictEqual(scB.status, 200, scB.text);

    let units = (await req('GET', '/api/units', undefined, admin)).json;
    const br = (n) => units.branches.find((b) => b.name === n);
    const brHN1 = br('PH Hà Nội 1');
    const brHN2 = br('PH Hà Nội 2');
    const brTH = br('PH Thanh Hóa');
    const brDN = br('PH Đà Nẵng');
    assert(brHN1 && brHN2 && brTH && brDN, 'branches missing');
    const schoolAId = brHN1.schoolId;
    const schoolBId = brDN.schoolId;

    const macs = { [brHN1.id]: 'AA:10:00:00:00:01', [brHN2.id]: 'AA:10:00:00:00:02', [brTH.id]: 'AA:10:00:00:00:03', [brDN.id]: 'AA:10:00:00:00:04' };
    const devIdByBranch = {};
    for (const [bid, mac] of Object.entries(macs)) {
      const qs = await req('POST', '/api/admin/quick-setup', {
        lookupIdentifier: mac, deviceCategory: 'TV_BOX', preCreateIfMissing: true,
        branchId: bid, autoName: true, systemMode: 'DONTRA', username: 'kv_acc'
      }, admin);
      assert.strictEqual(qs.status, 200, qs.text);
      devIdByBranch[bid] = qs.json.device.deviceId;
    }
    console.log('[PASS] 0/5 Seeded 2 schools · 4 branches across HN, TH, DN · 4 TV Boxes');

    // ---------- 1. Zone CRUD + validation + RBAC ----------
    const zNorth = await req('POST', '/api/zones', { name: 'Miền Bắc', code: 'MB', provinceIds: [cHN.id], wardIds: [cTH.wards[0].id], color: '#2563eb' }, admin);
    assert.strictEqual(zNorth.status, 200, zNorth.text);
    const zCentral = await req('POST', '/api/zones', { name: 'Cụm Miền Trung', code: 'MT', provinceIds: [cDN.id] }, admin);
    assert.strictEqual(zCentral.status, 200, zCentral.text);
    const northId = zNorth.json.zone.id;
    const centralId = zCentral.json.zone.id;

    assert.strictEqual((await req('POST', '/api/zones', { name: 'Trùng Hà Nội', provinceIds: [cHN.id] }, admin)).status, 409, 'province overlap must be rejected');
    assert.strictEqual((await req('POST', '/api/zones', { name: 'Trùng xã TH', wardIds: [cTH.wards[0].id] }, admin)).status, 409, 'ward overlap must be rejected');
    assert.strictEqual((await req('POST', '/api/zones', { name: 'mien bac', provinceIds: [cHY.id] }, admin)).status, 409, 'duplicate name (accent-insensitive) must be rejected');
    assert.strictEqual((await req('POST', '/api/zones', { name: 'Vùng rỗng' }, admin)).status, 400, 'empty zone must be rejected');
    assert.strictEqual((await req('POST', '/api/zones', { name: 'X', provinceIds: [cHY.id] }, admin)).status, 400, 'short name must be rejected');
    assert.strictEqual((await req('POST', '/api/zones', { name: 'Trùng mã', code: 'MB', provinceIds: [cHY.id] }, admin)).status, 409, 'duplicate code must be rejected');

    // Ward-level exception beats province membership: HN ward[1] -> "Cụm Hà Nội 2"
    const zHN2 = await req('POST', '/api/zones', { name: 'Cụm Hà Nội 2', provinceIds: [], wardIds: [cHN.wards[1].id] }, admin);
    assert.strictEqual(zHN2.status, 200, zHN2.text);
    const hn2Id = zHN2.json.zone.id;
    console.log('[PASS] 1/5 Zone CRUD with overlap / duplicate / empty validation');

    // ---------- 2. Zone resolution & stats ----------
    const zl = (await req('GET', '/api/zones', undefined, admin)).json;
    const zs = (id) => zl.zones.find((z) => z.id === id);
    assert.strictEqual(zs(northId).stats.branches, 2, 'Miền Bắc = HN1 + TH (HN2 overridden by ward zone)');
    assert.strictEqual(zs(hn2Id).stats.branches, 1);
    assert.strictEqual(zs(centralId).stats.branches, 1);
    assert.strictEqual(zs(northId).stats.boxTotal, 2);
    assert.strictEqual(zl.unzoned.stats.branches, 0);
    assert.strictEqual(zl.canManage, true);
    const ovA = (await req('GET', '/api/admin/overview', undefined, admin)).json;
    const devZone = (bid) => ovA.devices.find((d) => d.deviceId === devIdByBranch[bid]).zoneId;
    assert.strictEqual(devZone(brHN1.id), northId);
    assert.strictEqual(devZone(brHN2.id), hn2Id);
    assert.strictEqual(devZone(brTH.id), northId);
    assert.strictEqual(devZone(brDN.id), centralId);
    assert(ovA.cmisUnits.zones.length === 3, 'overview cmisUnits.zones must list 3 zones');
    console.log('[PASS] 2/5 Ward-over-province rule, zero double counting, zoneId on Boxes & overview');

    // ---------- 3. Multi-level scoped accounts ----------
    const mkUser = async (username, role, scope) => {
      const r = await req('POST', '/api/users', { username, name: username, role, password: 'ScopePass#2026x', mustChangePassword: false, scope }, admin);
      assert.strictEqual(r.status, 200, r.text);
      const tok = (await req('POST', '/api/auth/login', { username, password: 'ScopePass#2026x' })).json.token;
      assert(tok, 'login failed for ' + username);
      return { id: r.json.user.id, tok, user: r.json.user };
    };
    const opZone = await mkUser('op.zone.north', 'operator', { zoneIds: [northId] });
    const opWard = await mkUser('op.ward.dn', 'operator', { wardIds: [cDN.wards[0].id] });
    const opSchool = await mkUser('op.school.b', 'operator', { schoolIds: [schoolBId] });
    const opBranch = await mkUser('op.branch.hn1', 'operator', { branchIds: [brHN1.id] });
    const vwZone = await mkUser('vw.zone.central', 'viewer', { zoneIds: [centralId] });
    assert.strictEqual(opZone.user.scopeSummary, 'Vùng Miền Bắc');

    const visibleIds = async (tok) => (await req('GET', '/api/admin/overview', undefined, tok)).json.devices.map((d) => d.deviceId).sort();
    assert.deepStrictEqual(await visibleIds(opZone.tok), [devIdByBranch[brHN1.id], devIdByBranch[brTH.id]].sort(), 'zone operator visibility');
    assert.deepStrictEqual(await visibleIds(opWard.tok), [devIdByBranch[brDN.id]], 'ward operator visibility');
    assert.deepStrictEqual(await visibleIds(opSchool.tok), [devIdByBranch[brDN.id]], 'school operator visibility');
    assert.deepStrictEqual(await visibleIds(opBranch.tok), [devIdByBranch[brHN1.id]], 'branch operator visibility');
    assert.deepStrictEqual(await visibleIds(vwZone.tok), [devIdByBranch[brDN.id]], 'zone viewer visibility');

    const cmd = (tok, bid) => req('POST', `/api/admin/devices/${encodeURIComponent(devIdByBranch[bid])}/command`, { commandType: 'action', payload: { action: 'connect_now' } }, tok);
    assert.strictEqual((await cmd(opZone.tok, brTH.id)).status, 200, 'zone operator controls TH box (ward in zone)');
    assert.strictEqual((await cmd(opZone.tok, brHN2.id)).status, 403, 'zone operator blocked on HN2 (ward moved to other zone)');
    assert.strictEqual((await cmd(opBranch.tok, brHN2.id)).status, 403, 'branch operator blocked on sibling branch');
    assert.strictEqual((await cmd(vwZone.tok, brDN.id)).status, 403, 'viewer can never control');

    // Units writes
    assert.strictEqual((await req('POST', '/api/units/schools', { name: 'Trường lậu', wardId: '' }, opBranch.tok)).status, 403, 'branch operator cannot create schools');
    assert.strictEqual((await req('PUT', `/api/units/branches/${brHN1.id}`, { name: 'PH Hà Nội 1 (Cổng chính)' }, opBranch.tok)).status, 200, 'branch operator can rename own branch');
    assert.strictEqual((await req('PUT', `/api/units/schools/${schoolAId}`, { name: 'Đổi tên trái phép' }, opBranch.tok)).status, 403, 'branch operator cannot rename school');
    const addBrSchool = await req('POST', '/api/units/branches/bulk', { schoolId: schoolBId, branchNames: [`PH Hưng Yên | ${cHY.name} | ${cHY.wards[0].name}`] }, opSchool.tok);
    assert.strictEqual(addBrSchool.status, 200, 'school operator can expand own school: ' + addBrSchool.text);
    assert.strictEqual((await req('POST', '/api/units/branches/bulk', { schoolId: schoolAId, branchNames: [`PH lậu | ${cHY.name} | ${cHY.wards[1].name}`] }, opWard.tok)).status, 403, 'ward operator cannot add branch outside ward');
    assert.strictEqual((await req('POST', '/api/units/branches/bulk', { schoolId: schoolAId, branchNames: [`PH Bắc mới | ${cHN.name} | ${cHN.wards[2].name}`] }, opZone.tok)).status, 200, 'zone operator can add branch inside zone province');

    // Zones visibility & write RBAC
    const vwZones = (await req('GET', '/api/zones', undefined, vwZone.tok)).json;
    assert.deepStrictEqual(vwZones.zones.map((z) => z.id), [centralId], 'viewer only sees own zone');
    assert.strictEqual(vwZones.canManage, false);
    assert.strictEqual((await req('POST', '/api/zones', { name: 'Op tạo vùng', provinceIds: [cHY.id] }, opZone.tok)).status, 403);
    assert.strictEqual((await req('PUT', `/api/zones/${northId}`, { name: 'Viewer sửa' }, vwZone.tok)).status, 403);

    // vn-catalog trimmed for ward-scoped account
    const wardCat = (await req('GET', '/api/vn-catalog', undefined, opWard.tok)).json;
    assert.strictEqual(wardCat.provinces.length, 1, 'ward account sees exactly 1 province');
    assert.strictEqual(wardCat.provinces[0].wards.length, 1, 'ward account sees exactly 1 ward');
    console.log('[PASS] 3/5 Zone / Ward / School / Branch scoped accounts: visibility, control, unit writes, catalog trimming');

    // ---------- 4. Zone managers sync + privilege-escalation guard ----------
    const viewerX = await mkUser('vw.manager.x', 'viewer', { branchIds: [brDN.id] });
    // Replace viewerX scope with ONLY Miền Trung through zone managers
    await req('PUT', `/api/users/${viewerX.id}`, { scope: {} }, admin); // becomes global briefly (explicit admin action)
    const setMgr = await req('PUT', `/api/zones/${centralId}`, { managerUserIds: [viewerX.id, vwZone.id] }, admin);
    assert.strictEqual(setMgr.status, 200, setMgr.text);
    const mgrNames = setMgr.json.zone.managers.map((m) => m.username).sort();
    assert.deepStrictEqual(mgrNames, ['vw.manager.x', 'vw.zone.central']);
    const usersList = (await req('GET', '/api/users', undefined, admin)).json.users;
    assert.strictEqual(usersList.find((u) => u.id === viewerX.id).scopeSummary, 'Vùng Cụm Miền Trung');

    assert.strictEqual((await req('DELETE', `/api/zones/${centralId}`, undefined, admin)).status, 409, 'delete must be blocked while users are solely scoped by zone');
    assert.strictEqual((await req('PUT', `/api/zones/${centralId}`, { managerUserIds: [] }, admin)).status, 409, 'removing sole-scope managers must be blocked');
    assert.strictEqual((await req('PUT', `/api/zones/${centralId}`, { managerUserIds: [opZone.id, admin] }, admin)).status, 400, 'invalid manager ids rejected');

    // Give both managers an alternative scope, then deletion succeeds and zone removed from their scope
    await req('PUT', `/api/users/${viewerX.id}`, { scope: { zoneIds: [centralId], provinceIds: [cHY.id] } }, admin);
    await req('PUT', `/api/users/${vwZone.id}`, { scope: { zoneIds: [centralId], wardIds: [cDN.wards[0].id] } }, admin);
    const del = await req('DELETE', `/api/zones/${centralId}`, undefined, admin);
    assert.strictEqual(del.status, 200, del.text);
    const usersAfter = (await req('GET', '/api/users', undefined, admin)).json.users;
    const vx = usersAfter.find((u) => u.id === viewerX.id);
    assert.deepStrictEqual(vx.scope.zoneIds, [], 'deleted zone removed from user scope');
    assert.strictEqual(vx.scope.provinceIds.length, 1, 'other scope preserved');
    assert.notStrictEqual(vx.scopeSummary, 'Toàn quốc', 'user never escalated to nationwide');
    const vzAfter = await visibleIds(vwZone.tok);
    assert.deepStrictEqual(vzAfter, [devIdByBranch[brDN.id]], 'viewer keeps ward-level visibility after zone deletion');
    console.log('[PASS] 4/5 Zone managers synced into account scope; deletion/removal blocked against nationwide escalation');

    // ---------- 5. Regional report ----------
    const rep = (await req('GET', '/api/zones/report', undefined, admin)).json;
    assert(rep.ok && Array.isArray(rep.rows));
    const repNorth = rep.rows.find((r) => r.zoneId === northId);
    assert.strictEqual(repNorth.branches, 3, 'Miền Bắc now has HN1 + TH + new HN branch');
    assert.strictEqual(repNorth.boxTotal, 2);
    assert(repNorth.provinces.some((p) => p.provinceName === cTH.name) && repNorth.provinces.some((p) => p.provinceName === cHN.name));
    assert.strictEqual(rep.unzoned.branches, 2, 'DN + HY branches now unzoned after deleting Miền Trung');
    assert.strictEqual(rep.totals.branches, 6);
    const csv = await req('GET', '/api/zones/report?format=csv', undefined, admin);
    assert.strictEqual(csv.status, 200);
    assert(String(csv.headers['content-type']).includes('text/csv'));
    assert.strictEqual(csv.buf[0], 0xEF, 'CSV must start with UTF-8 BOM for Excel');
    assert(csv.text.includes('Miền Bắc') && csv.text.includes('Tỷ lệ trực tuyến') === false && csv.text.includes('Tỉ lệ trực tuyến (%)'));
    const opRep = (await req('GET', '/api/zones/report', undefined, opBranch.tok)).json;
    assert.strictEqual(opRep.totals.branches, 1, 'branch operator report limited to own branch');
    console.log('[PASS] 5/5 Regional report JSON + Excel-ready CSV, scoped per account');

    console.log('\nALL 5/5 REGIONAL ZONES & MULTI-LEVEL SCOPE (v4.0.2) E2E TESTS PASSED 100%!');
  } finally {
    proc.kill('SIGTERM');
    await new Promise((r) => setTimeout(r, 300));
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
})().catch((err) => {
  console.error('[FAIL] E2E v4.0.2 zones:', err && err.stack ? err.stack : err);
  process.exit(1);
});
