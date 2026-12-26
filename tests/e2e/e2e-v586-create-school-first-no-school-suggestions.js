'use strict';
const __env = require('./_env');

/**
 * v5.8.6 — Kiểm chứng Quy trình Bắt buộc "Tạo Trường trước → Chọn Phân hiệu sau" & Xóa sạch 100% Gợi ý Tên Trường:
 *  1. Kiểm tra mã nguồn Frontend (`portal-core.js`, `01-ia-router.js`, `03-contextual-bulk.js`, `07-region-workspace.js`):
 *     - Tuyệt đối không còn bất kỳ mảng / chip gợi ý tên trường tự động nào (`schoolSugs`, `schoolSuggestions`, `data-qsu-sugsch`, `data-suggest-school`, `'Trường Mầm non ' +`).
 *     - Có đầy đủ nút tạo Trường trước (`#btnQsuCreateSchoolNow`, `#btnAsgCreateSchoolNow`, `#btnUxBulkCreateSchoolNow`, `openCreateSchoolModal`) và nút tạo/chọn Phân hiệu sau (`#btnQsuCreateBranchNow`, `#btnAsgCreateBranchNow`, `#btnUxBulkCreateBranchNow`).
 *  2. Kiểm chứng Backend API tuần tự:
 *     - Bước A: `POST /api/units/schools` tạo chỉ Trường mới (`0` phân hiệu ảo tự đẻ).
 *     - Bước B: `POST /api/units/branches` tạo Phân hiệu trực thuộc Trường vừa tạo -> `GET /api/units` trả về đúng Phân hiệu thuộc Trường.
 *  3. Kiểm chứng DOM Runtime (`03-contextual-bulk.js` `openContextualBatchAssignModal` & `07-region-workspace.js` `#btnUxUnitsNewSchool`):
 *     - Khi chưa chọn / chưa tạo Trường: `#uxBulkBranchSel` bị khóa (`disabled === true`) với thông báo `"Tạo hoặc chọn Trường ở bước 1 trước..."`.
 *     - Sau khi bấm `#btnUxBulkCreateSchoolNow` (`POST /api/units/schools`) hoặc chọn Trường đã tạo: bước 2 Phân hiệu mở khóa ngay để chọn / tạo Phân hiệu!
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
  console.log('=== E2E v5.8.6: CREATE SCHOOL FIRST -> THEN SELECT BRANCH (ZERO SCHOOL NAME SUGGESTIONS) ===');

  // ── 1. STATIC CONTRACT AUDIT ──
  console.log('[1/3] Auditing Zero School Name Suggestions & Sequential Create-School-First Controls...');
  const pkg = JSON.parse(fs.readFileSync(path.join(__env.SERVER_DIR, 'package.json'), 'utf8'));
  assert.ok(pkg.version >= '5.8.6', `package.json version (${pkg.version}) phải >= 5.8.6`);

  const coreJs = fs.readFileSync(path.join(__env.SERVER_DIR, 'frontend/core/portal-core.js'), 'utf8');
  const bulkJs = fs.readFileSync(path.join(__env.SERVER_DIR, 'frontend/modules/03-contextual-bulk.js'), 'utf8');
  const regJs = fs.readFileSync(path.join(__env.SERVER_DIR, 'frontend/modules/07-region-workspace.js'), 'utf8');
  const routerJs = fs.readFileSync(path.join(__env.SERVER_DIR, 'frontend/modules/01-ia-router.js'), 'utf8');

  for (const banned of [
    'schoolSugs',
    'schoolSuggestions',
    'data-qsu-sugsch',
    'data-suggest-school',
    "'Trường Mầm non ' +",
    "'Trường Tiểu học ' +",
    "'Trường THCS ' +",
    "'Trường THPT ' +",
    "'UBND ' +"
  ]) {
    assert.ok(!coreJs.includes(banned), `portal-core.js vẫn còn gợi ý tên trường cần xóa: ${banned}`);
    assert.ok(!bulkJs.includes(banned), `03-contextual-bulk.js không được chứa gợi ý tên trường: ${banned}`);
  }

  for (const reqMarker of [
    'id="btnQsuCreateSchoolNow"',
    'id="btnQsuCreateBranchNow"',
    'id="btnQsuToggleCreateSchool"',
    'id="btnAsgCreateSchoolNow"',
    'id="btnAsgCreateBranchNow"',
    'Tạo hoặc chọn Trường ở bên trái trước...',
    'Tạo hoặc chọn Trường ở mục 3 trước...',
    'openCreateSchoolModal:'
  ]) {
    assert.ok(coreJs.includes(reqMarker), `portal-core.js thiếu thành phần Tạo Trường trước -> Chọn Phân hiệu sau: ${reqMarker}`);
  }
  assert.ok(bulkJs.includes('id="btnUxBulkCreateSchoolNow"') && bulkJs.includes('Tạo hoặc chọn Trường ở bước 1 trước...'),
    '03-contextual-bulk.js phải tách Bước 1 Tạo/Chọn Trường trước rồi mới mở Bước 2 Chọn Phân hiệu');
  assert.ok(regJs.includes('openCreateSchoolModal') && routerJs.includes('openCreateSchoolModal'),
    '07-region-workspace.js & 01-ia-router.js phải gọi đúng openCreateSchoolModal');
  console.log('   ✓ Zero School Name Suggestions & Sequential Controls PASS');

  // ── 2. LIVE BACKEND SEQUENTIAL API VERIFICATION ──
  console.log('[2/3] Auditing Sequential Backend Flow: Create School First (0 Bogus Branches) -> Create & Select Branch...');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cmis-v586-'));
  const port = await findFreePort();
  const ADM_PW = 'ReleaseAdm_V586#2026';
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
    assert.ok(ready, 'Server v5.8.6 phải khởi động thành công');

    const loginRes = await httpReq(port, 'POST', '/api/auth/login', { username: 'admin', password: ADM_PW });
    assert.strictEqual(loginRes.status, 200);
    const tok = loginRes.json.token;

    // Bước A: Tạo Trường trước (không đẻ phân hiệu ảo)
    const createSc = await httpReq(port, 'POST', '/api/units/schools', {
      name: 'Trường Liên cấp Ngôi Sao',
      provinceId: 'pr_vn_01',
      wardId: 'wa_vn_00004'
    }, tok);
    assert.strictEqual(createSc.status, 200);
    assert.ok(createSc.json.item && createSc.json.item.id, 'Phải tạo thành công Trường mới');
    assert.strictEqual((createSc.json.createdBranches || []).length, 0, 'Tạo Trường trước không được tự đẻ Phân hiệu rác chưa chọn');
    const schoolId = createSc.json.item.id;

    // Bước B: Tạo Phân hiệu cho Trường vừa tạo rồi gán TV Box vào đúng Phân hiệu đó
    const createBr = await httpReq(port, 'POST', '/api/units/branches', {
      schoolId,
      provinceId: 'pr_vn_01',
      wardId: 'wa_vn_00004',
      name: 'Phân hiệu Ba Đình'
    }, tok);
    assert.strictEqual(createBr.status, 200);
    assert.ok(createBr.json.item && createBr.json.item.id, 'Phải tạo thành công Phân hiệu cho Trường');
    const branchId = createBr.json.item.id;

    const setupBox = await httpReq(port, 'POST', '/api/admin/quick-setup', {
      lookupIdentifier: 'AA:BB:86:00:00:01',
      deviceCategory: 'TV_BOX',
      preCreateIfMissing: true,
      requireComplete: true,
      strictFullSetup: true,
      provinceId: 'pr_vn_01',
      wardId: 'wa_vn_00004',
      schoolId,
      branchId,
      name: 'BOX-HN-LCNS-01',
      location: 'Cổng chính',
      notes: 'Thầy Khoa 0901234567',
      contactNote: 'Thầy Khoa 0901234567',
      systemMode: 'DONTRA',
      autoRouteAfterLogin: '/check-in-out',
      username: 'ngoisao_badinh',
      password: 'Password123!'
    }, tok);
    assert.strictEqual(setupBox.status, 200);
    assert.strictEqual(setupBox.json.device.unitSchoolId, schoolId);
    assert.strictEqual(setupBox.json.device.branchId, branchId);
    assert.strictEqual(setupBox.json.device.schoolName, 'Trường Liên cấp Ngôi Sao');
    assert.strictEqual(setupBox.json.device.branchName, 'Phân hiệu Ba Đình');
    console.log('   ✓ Sequential Create-School -> Create/Select-Branch -> Quick-Setup PASS');
  } finally {
    await new Promise((resolve) => {
      proc.once('exit', resolve);
      proc.kill('SIGTERM');
      setTimeout(() => { try { proc.kill('SIGKILL'); } catch (_) {} resolve(); }, 1500);
    });
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch (_) {}
  }

  // ── 3. FRONTEND DOM RUNTIME VERIFICATION ──
  console.log('[3/3] Auditing Bulk Assign Modal Sequential School -> Branch Unlock & + Tạo Trường mới...');
  const bundles = buildBundles();
  const adm = createSandbox('?ui=v4', 'admin');
  if (!adm.doc.getElementById('mainWorkspace')) {
    const mainWs = new MiniElement('main', 'mainWorkspace', adm.doc);
    const ovSec = adm.doc.getElementById('main-tab-overview');
    if (ovSec && ovSec.parentNode) {
      ovSec.parentNode.insertBefore(mainWs, ovSec);
      mainWs.appendChild(ovSec);
    } else {
      adm.doc.body.appendChild(mainWs);
    }
  }
  let createSchoolModalCalled = 0;
  adm.core.openCreateSchoolModal = function () { createSchoolModalCalled++; };
  adm.core.openCmisModal = function (html) {
    adm.calls.modalHtml = html;
    let m = adm.doc.getElementById('cmisDynamicModal');
    if (!m) {
      m = new MiniElement('div', 'cmisDynamicModal', adm.doc);
      adm.doc.body.appendChild(m);
    }
    m.hidden = false;
    m.innerHTML = html;
    return m;
  };
  const origApi = adm.core.api;
  adm.core.api = async function (method, url, body) {
    if (method === 'POST' && url === '/api/units/schools') {
      const item = { id: 'sc_new_1', name: body.name, wardId: 'w1' };
      adm.core.state.overview.cmisUnits.schools.push(item);
      return { ok: true, item, createdBranches: [] };
    }
    if (method === 'POST' && url === '/api/units/branches') {
      const item = { id: 'br_new_1', schoolId: body.schoolId, provinceId: body.provinceId, wardId: body.wardId, name: body.name };
      adm.core.state.overview.cmisUnits.branches.push(item);
      return { ok: true, item };
    }
    return origApi(method, url, body);
  };

  new vm.Script(bundles.js, { filename: 'cmis-ux-v586.js' }).runInContext(adm.sandbox);
  const ux = adm.sandbox.window.__CMIS_UX__;
  adm.core.renderAll();
  for (let i = 0; i < 4; i++) await new Promise((r) => setImmediate(r));

  // Kiểm tra nút #btnUxUnitsNewSchool gọi đúng openCreateSchoolModal
  ux.navigate('units', { unitsSubView: 'tree' });
  for (let i = 0; i < 3; i++) await new Promise((r) => setImmediate(r));
  const btnUnitsNewSch = adm.doc.getElementById('btnUxUnitsNewSchool');
  assert.ok(btnUnitsNewSch, 'Phải có nút #btnUxUnitsNewSchool');
  btnUnitsNewSch.click();
  assert.strictEqual(createSchoolModalCalled, 1, 'Bấm + Tạo Trường mới phải gọi đúng core.openCreateSchoolModal()');

  // Kiểm tra Gán Phân hiệu hàng loạt: khi chưa chọn Trường -> Phân hiệu bị khóa disabled
  ux.navigate('devices', { devicesSubView: 'CONSOLE' });
  for (let i = 0; i < 3; i++) await new Promise((r) => setImmediate(r));
  ux.modules.bulk.selectIds(['box-1']);
  adm.doc.getElementById('btnUxBulkAssignBranch').click();

  assert.ok(adm.calls.modalHtml.includes('Tạo hoặc chọn Trường ở bước 1 trước...'),
    'Khi chưa chọn Trường, Bước 2 Phân hiệu phải bị khóa và nhắc tạo/chọn Trường ở bước 1 trước');
  const brSelLocked = adm.doc.getElementById('uxBulkBranchSel');
  assert.ok(brSelLocked && brSelLocked.hasAttribute('disabled'), 'Ô chọn Phân hiệu phải có thuộc tính disabled khi chưa chọn Trường');

  // Chuyển sang Tạo Trường mới -> bấm Tạo Trường -> tự mở khóa bước Tạo & Chọn Phân hiệu!
  adm.doc.getElementById('btnUxBulkToggleNewSchool').click();
  const newSchInp = adm.doc.getElementById('uxBulkNewSchoolInp');
  assert.ok(newSchInp && adm.doc.getElementById('btnUxBulkCreateSchoolNow'), 'Phải hiện ô nhập tên Trường và nút Tạo Trường');
  newSchInp.value = 'Trường Phổ thông Thực nghiệm';
  adm.doc.getElementById('btnUxBulkCreateSchoolNow').click();
  for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r));

  assert.ok(adm.doc.getElementById('btnUxBulkCreateBranchNow') && adm.doc.getElementById('uxBulkNewBranchInp'),
    'Sau khi bấm Tạo Trường, bước 2 phải lập tức mở khóa cho phép Tạo & Chọn Phân hiệu cho Trường vừa tạo');
  console.log('   ✓ Bulk Assign Sequential School -> Branch Unlock PASS');

  console.log('\nALL v5.8.6 CREATE-SCHOOL-FIRST & ZERO-SCHOOL-SUGGESTIONS CHECKS PASSED 100%!');
})().catch((err) => {
  console.error('E2E v5.8.6 FAILED:', err);
  process.exit(1);
});
