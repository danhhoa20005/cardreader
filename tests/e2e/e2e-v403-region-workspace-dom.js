'use strict';
const __env = require('./_env');

/**
 * Runtime DOM test cho Module 07 (Khu vực & Đơn vị): chạy bundle thật /web/cmis-ux.js
 * trong DOM giả lập (tái sử dụng hạ tầng của e2e-v400-frontend-dom-runtime.js) và kiểm tra:
 *  1. Pillar 3 có header 3 phân mục, mặc định "Vùng quản lý", điều hướng alias zones/unitsTree/zoneReport
 *  2. Master-detail vùng: danh sách, mục "Chưa thuộc Vùng nào", KPI, địa bàn, người phụ trách, phân hiệu
 *  3. "Xem thiết bị" đặt bộ lọc vùng cho Thiết bị; "Giám sát" đặt vùng cho bộ lọc giám sát chung
 *  4. Tạo vùng: tỉnh thuộc vùng khác bị khóa, xem trước tác động, POST đúng body, chặn khi trống
 *  5. Xóa vùng: bắt buộc qua popup nguy hiểm, hủy popup thì KHÔNG gọi DELETE
 *  6. Báo cáo khu vực: render từ API, sắp xếp, lỗi API / dữ liệu sai dạng -> trạng thái lỗi + nút tải lại (không crash)
 *  7. Phạm vi tài khoản 5 cấp: lưu PUT scope; bỏ hết = Toàn quốc -> bắt buộc xác nhận nguy hiểm
 *  8. Operator & Viewer: không thấy nút tạo/sửa/xóa vùng; Viewer không mở được modal phạm vi
 *  9. Dữ liệu trống (0 vùng) & dữ liệu lớn (300 vùng / 6000 phân hiệu) render không lỗi
 */
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const vm = require('vm');

// --- Tái sử dụng MiniElement / createSandbox từ test v400 (không sửa file gốc) ---
const basePath = path.join(__dirname, 'e2e-v400-frontend-dom-runtime.js');
let baseSrc = fs.readFileSync(basePath, 'utf8');
baseSrc = baseSrc.slice(0, baseSrc.indexOf('(async () => {'));
// Hỗ trợ thuộc tính boolean checked/disabled khi parse innerHTML + bộ chọn :checked
baseSrc = baseSrc.replace(
  "if (k === 'hidden') child.hidden = true;",
  "if (k === 'hidden') child.hidden = true; else if (k === 'checked') { child.checked = true; child.setAttribute(k, v); } else if (k === 'disabled') { child.disabled = true; child.setAttribute(k, v); }"
);
baseSrc = baseSrc.replace(
  'let rest = sel.trim();',
  "let rest = sel.trim(); if (rest.endsWith(':checked')) { if (!el.checked) return false; rest = rest.slice(0, -8); }"
);
const mod = { exports: {} };
new Function('require', 'module', 'exports', '__dirname', baseSrc + '\nmodule.exports = { createSandbox, MiniElement, buildBundles };')(require, mod, mod.exports, __dirname);
const { createSandbox, MiniElement, buildBundles } = mod.exports;

const flush = () => new Promise((r) => setImmediate(r));
async function settle(n = 6) { for (let i = 0; i < n; i++) await flush(); }

function zoneUnits(zoneCount, branchPerZone) {
  const zones = [];
  const branches = [];
  for (let i = 0; i < zoneCount; i++) {
    const zid = 'z' + i;
    zones.push({
      id: zid, name: 'Vùng ' + i, code: 'V' + i, color: '#2563eb', note: '',
      provinceIds: ['p' + i], provinceNames: ['Tỉnh ' + i], wardIds: [], wardItems: [],
      managers: i === 0 ? [{ id: 'u-op', name: 'KTV Bắc', username: 'ktv_bac', role: 'operator' }] : [],
      stats: { schools: 1, branches: branchPerZone, boxTotal: branchPerZone * 2, boxOn: branchPerZone, scanTotal: 0, scanOk: 0, down: 1, warn: 0, status: 'down' }
    });
    for (let b = 0; b < branchPerZone; b++) {
      branches.push({ id: zid + '-b' + b, schoolId: 's1', schoolName: 'Trường ' + i, name: 'CS ' + b, provinceId: 'p' + i, provinceName: 'Tỉnh ' + i, wardId: 'w' + i, wardName: 'Xã ' + i, zoneId: zid, zoneName: 'Vùng ' + i, stats: { boxTotal: 2, boxOn: 1, status: b === 0 ? 'down' : 'ok' } });
    }
  }
  branches.push({ id: 'free-b1', schoolId: 's1', schoolName: 'Trường Tự do', name: 'CS lẻ', provinceId: 'p999', provinceName: 'Cà Mau', wardId: 'w999', wardName: 'Xã lẻ', zoneId: '', stats: { boxTotal: 1, boxOn: 0, status: 'down' } });
  return {
    zones, branches,
    unzoned: { stats: { branches: 1, boxTotal: 1, boxOn: 0, schools: 1, status: 'down', down: 1 } },
    provinces: [{ id: 'p0', name: 'Tỉnh 0' }, { id: 'p1', name: 'Tỉnh 1' }],
    wards: [{ id: 'w0', provinceId: 'p0', name: 'Xã 0' }],
    schools: [{ id: 's1', name: 'Trường 0', activeProvinceNames: ['Tỉnh 0'] }]
  };
}

const CATALOG = [
  { id: 'p0', name: 'Tỉnh 0', wards: [{ id: 'w0', name: 'Xã 0' }] },
  { id: 'p1', name: 'Tỉnh 1', wards: [{ id: 'w1', name: 'Xã 1' }] },
  { id: 'p999', name: 'Cà Mau', wards: [{ id: 'w999', name: 'Xã lẻ' }] }
];
const REPORT = {
  ok: true, generatedAtMs: Date.now(),
  rows: [
    { zoneId: 'z0', zoneName: 'Vùng 0', zoneCode: 'V0', color: '#2563eb', provinceCount: 1, wardCount: 0, schools: 1, branches: 2, boxTotal: 4, boxOn: 2, onlinePct: 50, scanTotal: 0, scanOk: 0, openAlerts: 3, managers: ['KTV Bắc'], provinces: [{ provinceId: 'p0', provinceName: 'Tỉnh 0', branches: 2, boxTotal: 4, boxOn: 2, onlinePct: 50, openAlerts: 3 }] },
    { zoneId: 'z1', zoneName: 'Vùng 1', zoneCode: 'V1', color: '#0891b2', provinceCount: 1, wardCount: 0, schools: 1, branches: 2, boxTotal: 4, boxOn: 4, onlinePct: 100, scanTotal: 0, scanOk: 0, openAlerts: 0, managers: [], provinces: [] }
  ],
  unzoned: { zoneId: '__unzoned__', zoneName: 'Chưa thuộc Vùng nào', branches: 1, boxTotal: 1, boxOn: 0, onlinePct: 0, openAlerts: 1, managers: [], provinces: [] },
  totals: { zones: 2, branches: 5, boxTotal: 9, boxOn: 6, onlinePct: 66.7, openAlerts: 4 }
};

function setup(role, units, apiOverride) {
  const env = createSandbox('?ui=v4', role);
  const { core, calls, doc } = env;
  core.state.overview.cmisUnits = units;
  core.state.renderSigs = {};
  core.state.cmisDevicesTable = { zone: undefined };
  if (role !== 'admin') {
    core.state.currentUser.scope = { zoneIds: ['z0'] };
    core.state.currentUser.scopeSummary = '1 vùng: Vùng 0';
  }
  env.modalCard = null;
  env.dangerAnswer = true;
  env.dangerCalls = [];
  core.openCmisModal = (html) => {
    const card = new MiniElement('div', 'cmisDynamicModalCard', doc);
    card.innerHTML = html;
    env.modalCard = card;
    calls.modalHtml = html;
    return card;
  };
  core.closeCmisModal = () => { env.modalCard = null; calls.modalHtml = ''; };
  core.openDangerConfirmModal = async (opts) => { env.dangerCalls.push(opts); return env.dangerAnswer; };
  core.renderCmisUsersTab = () => calls.rendered.push('users');
  core.api = async (method, url, body) => {
    calls.api.push({ method, url, body });
    if (apiOverride) { const r = apiOverride(method, url, body); if (r !== undefined) return r; }
    if (url === '/api/vn-catalog') return { ok: true, provinces: CATALOG };
    if (url === '/api/users') return { ok: true, users: [{ id: 'u-op', name: 'KTV Bắc', username: 'ktv_bac', role: 'operator', active: true, scopeSummary: '1 vùng' }, { id: 'u-adm', name: 'Admin', username: 'admin', role: 'admin', active: true }] };
    if (url === '/api/zones/report') return REPORT;
    if (method === 'POST' && url === '/api/zones') return { ok: true, message: 'Đã tạo vùng', zone: { id: 'z-new' } };
    if (method === 'DELETE') return { ok: true, message: 'Đã xóa' };
    if (method === 'PUT' && url.startsWith('/api/users/')) return { ok: true, user: { scopeSummary: body && body.scope && Object.values(body.scope).some((a) => a.length) ? 'Có giới hạn' : 'Toàn quốc' } };
    return { ok: true };
  };
  return env;
}

(async () => {
  const { js } = buildBundles();
  const results = [];
  const pass = (m) => { results.push(m); console.log('[PASS] ' + m); };
  const errors = [];
  process.on('unhandledRejection', (e) => errors.push(e));

  // ===== 1-6: ADMIN =====
  const adm = setup('admin', zoneUnits(2, 2));
  new vm.Script(js, { filename: 'cmis-ux.js' }).runInContext(adm.sandbox);
  const UX = adm.sandbox.window.__CMIS_UX__;
  assert.ok(UX && UX.ready && UX.modules.regions, 'Module regions phải được nạp');
  const d = adm.doc;

  UX.navigate('units', { fromNav: true });
  await settle();
  assert.strictEqual(UX.activePillar, 'units');
  assert.strictEqual(UX.unitsSubView, 'tree', 'Mặc định Đơn vị & Khu vực v6.0.0 mở Cây đơn vị 4 cấp (Tỉnh › Xã › Trường › PH)');
  const hdr = d.getElementById('uxUnitsHeader');
  assert.ok(hdr && hdr.hidden === false, 'Header 3 phân mục phải hiện');
  assert.strictEqual(hdr.querySelectorAll('[data-units-sub]').length, 3);
  UX.navigate('zones');
  await settle();
  assert.strictEqual(UX.unitsSubView, 'zones');
  assert.strictEqual(d.getElementById('uxZonesPane').hidden, false);
  assert.strictEqual(d.getElementById('main-tab-units').hidden, true);
  UX.navigate('unitsTree');
  await settle();
  assert.strictEqual(UX.unitsSubView, 'tree');
  assert.strictEqual(d.getElementById('main-tab-units').hidden, false);
  assert.ok(adm.calls.rendered.includes('units'), 'Cây đơn vị phải gọi renderCmisUnitsTab');
  UX.navigate('zones');
  await settle();
  assert.strictEqual(UX.unitsSubView, 'zones');
  pass('1/9 Pillar 3: 3 phân mục, Cây đơn vị & Vùng quản lý, alias zones/unitsTree hoạt động');

  const zp = d.getElementById('uxZonesPane');
  assert.ok(zp.innerHTML.includes('Vùng quản lý (2)'));
  assert.ok(zp.innerHTML.includes('Chưa thuộc Vùng nào'), 'Phải có mục phân hiệu chưa thuộc vùng');
  const det = d.getElementById('uxRgDetail');
  assert.ok(det.innerHTML.includes('Vùng 0') && det.innerHTML.includes('Địa bàn trong vùng') && det.innerHTML.includes('KTV Bắc'));
  assert.ok(det.innerHTML.includes('Phân hiệu trong vùng (2)'));
  assert.ok(d.getElementById('btnRgEdit') && d.getElementById('btnRgDelete') && d.getElementById('btnRgCreate'), 'Admin phải thấy Tạo/Sửa/Xóa');
  zp.querySelector('[data-rg-zone="__unzoned__"]').click();
  await settle();
  assert.ok(d.getElementById('uxRgDetail').innerHTML.includes('Các phân hiệu đặt tại Tỉnh/Xã chưa được gán'));
  assert.ok(d.getElementById('btnRgCreateFromUnz'), 'Mục chưa thuộc vùng phải có nút tạo vùng nhanh');
  pass('2/9 Master-detail vùng: danh sách, mục chưa thuộc vùng, KPI, địa bàn, người phụ trách, phân hiệu');

  zp.querySelector('[data-rg-zone="z1"]').click();
  await settle();
  d.getElementById('btnRgOpenDevices').click();
  await settle();
  assert.strictEqual(adm.core.state.fleetZoneFilter, 'z1', '"Xem thiết bị" phải lọc theo vùng');
  assert.strictEqual(UX.activePillar, 'devices');
  UX.navigate('zones'); await settle();
  d.getElementById('btnRgOpenMonitor').click();
  await settle();
  assert.strictEqual(UX.activePillar, 'monitoring');
  assert.strictEqual(UX.monFilter.zone, 'z1', 'Giám sát phải nhận vùng vào bộ lọc chung');
  pass('3/9 Liên kết vùng -> Thiết bị (fleetZoneFilter) và -> Giám sát (bộ lọc chung)');

  UX.navigate('zones'); await settle();
  adm.calls.api.length = 0;
  await UX.modules.regions.openZoneModal(null);
  await settle();
  const card = adm.modalCard;
  assert.ok(card, 'Modal tạo vùng phải mở');
  const lockedP0 = card.querySelector('[data-zn-prov="p0"]');
  assert.ok(lockedP0 && lockedP0.disabled, 'Tỉnh đã thuộc vùng khác phải bị khóa');
  const freeProv = card.querySelector('[data-zn-prov="p999"]');
  assert.ok(freeProv && !freeProv.disabled);
  // Chặn khi chưa chọn địa bàn
  card.querySelector('#uxZnName').value = 'Cụm Cà Mau';
  await card.querySelector('#uxZoneForm').onsubmit({ preventDefault() {} });
  assert.ok(!adm.calls.api.some((c) => c.method === 'POST'), 'Không được POST khi vùng trống địa bàn');
  assert.ok(adm.calls.toasts.some((t) => t.isErr && t.msg.includes('ít nhất 1 Tỉnh')));
  freeProv.checked = true; freeProv.dispatchChange();
  assert.ok(card.querySelector('#uxZnPreview').innerHTML.includes('1 phân hiệu'), 'Xem trước phải tính phân hiệu bị ảnh hưởng');
  card.querySelector('#uxZnCode').value = 'CM';
  card.querySelector('#uxZnNote').value = '';
  card.querySelector('[data-zn-mgr="u-op"]').checked = true;
  await card.querySelector('#uxZoneForm').onsubmit({ preventDefault() {} });
  await settle();
  const post = adm.calls.api.find((c) => c.method === 'POST' && c.url === '/api/zones');
  assert.ok(post, 'Phải POST /api/zones');
  assert.strictEqual(JSON.stringify(post.body.provinceIds), JSON.stringify(['p999']));
  assert.strictEqual(JSON.stringify(post.body.managerUserIds), JSON.stringify(['u-op']));
  assert.strictEqual(post.body.name, 'Cụm Cà Mau');
  assert.ok(!card.innerHTML.includes('data-zn-mgr="u-adm"'), 'Admin không được nằm trong danh sách người phụ trách');
  pass('4/9 Tạo vùng: khóa chồng chéo, chặn trống, xem trước tác động, POST đúng dữ liệu');

  UX.modules.regions.selectZone('z0');
  UX.navigate('zones'); await settle();
  adm.dangerAnswer = false;
  adm.calls.api.length = 0;
  await d.getElementById('btnRgDelete').onclick();
  assert.strictEqual(adm.dangerCalls.length, 1, 'Xóa vùng phải qua popup nguy hiểm');
  assert.ok(!adm.calls.api.some((c) => c.method === 'DELETE'), 'Hủy popup -> không gọi DELETE');
  adm.dangerAnswer = true;
  await d.getElementById('btnRgDelete').onclick();
  await settle();
  assert.ok(adm.calls.api.some((c) => c.method === 'DELETE' && c.url === '/api/zones/z0'));
  pass('5/9 Xóa vùng bắt buộc xác nhận nguy hiểm; hủy thì không xóa');

  UX.navigate('zoneReport'); await settle();
  assert.strictEqual(UX.unitsSubView, 'report');
  const rp = d.getElementById('uxZoneReportPane');
  assert.strictEqual(rp.hidden, false);
  assert.ok(rp.innerHTML.includes('Vùng 0') && rp.innerHTML.includes('Vùng 1') && rp.innerHTML.includes('Chưa thuộc Vùng nào'));
  assert.ok(rp.innerHTML.indexOf('Vùng 0') < rp.innerHTML.indexOf('Vùng 1'), 'Mặc định sắp xếp % trực tuyến thấp lên đầu');
  pass('6a/9 Báo cáo khu vực render từ API, sắp xếp ưu tiên vùng yếu');

  // Lỗi API & dữ liệu sai dạng
  for (const bad of [{ ok: false, error: 'HTTP 500' }, { ok: true }, null]) {
    const env = setup('admin', zoneUnits(1, 1), (m, u) => (u === '/api/zones/report' ? bad : undefined));
    new vm.Script(js, { filename: 'cmis-ux.js' }).runInContext(env.sandbox);
    env.sandbox.window.__CMIS_UX__.navigate('zoneReport');
    await settle();
    const pane = env.doc.getElementById('uxZoneReportPane');
    assert.ok(pane.innerHTML.includes('Chưa tải được báo cáo khu vực'), 'Lỗi API phải hiện trạng thái lỗi');
    assert.ok(env.doc.getElementById('btnRepRetry'), 'Phải có nút Tải lại');
  }
  {
    const env = setup('admin', zoneUnits(1, 1), (m, u) => { if (u === '/api/zones/report') throw new Error('network down'); });
    new vm.Script(js, { filename: 'cmis-ux.js' }).runInContext(env.sandbox);
    env.sandbox.window.__CMIS_UX__.navigate('zoneReport');
    await settle();
    assert.ok(env.doc.getElementById('uxZoneReportPane').innerHTML.includes('Chưa tải được báo cáo'));
  }
  pass('6b/9 Báo cáo: lỗi HTTP / thiếu rows / null / mất mạng -> trạng thái lỗi + Tải lại, không crash');

  // ===== 7: Phạm vi tài khoản =====
  adm.calls.api.length = 0;
  adm.dangerCalls.length = 0;
  const opUser = { id: 'u-op', name: 'KTV Bắc', username: 'ktv_bac', role: 'operator', scope: { zoneIds: ['z0'] } };
  await UX.modules.regions.openUserScopeModal(opUser);
  let sc = adm.modalCard;
  assert.strictEqual(sc.querySelectorAll('[data-sc-tab]').length, 5, 'Modal phạm vi phải có 5 cấp');
  assert.ok(sc.querySelector('#uxScSummary').innerHTML.includes('1 vùng'));
  sc.querySelector('[data-sc-tab="provinceIds"]').click();
  const p1 = sc.querySelector('[data-sc-item="p1"]');
  p1.checked = true; p1.dispatchChange();
  await sc.querySelector('#btnScSave').onclick();
  await settle();
  let put = adm.calls.api.find((c) => c.method === 'PUT');
  assert.strictEqual(JSON.stringify(put.body.scope.zoneIds), JSON.stringify(['z0']));
  assert.strictEqual(JSON.stringify(put.body.scope.provinceIds), JSON.stringify(['p1']));
  assert.strictEqual(adm.dangerCalls.length, 0, 'Phạm vi có giới hạn không cần popup nguy hiểm');
  // Bỏ hết = Toàn quốc -> bắt buộc xác nhận
  adm.calls.api.length = 0;
  await UX.modules.regions.openUserScopeModal(opUser);
  sc = adm.modalCard;
  sc.querySelector('#btnScClearAll').click();
  assert.ok(sc.querySelector('#uxScSummary').innerHTML.includes('Toàn quốc'));
  adm.dangerAnswer = false;
  await sc.querySelector('#btnScSave').onclick();
  assert.strictEqual(adm.dangerCalls.length, 1, 'Cấp Toàn quốc phải qua popup nguy hiểm');
  assert.ok(!adm.calls.api.some((c) => c.method === 'PUT'), 'Hủy popup -> không lưu Toàn quốc');
  adm.dangerAnswer = true;
  await sc.querySelector('#btnScSave').onclick();
  await settle();
  put = adm.calls.api.find((c) => c.method === 'PUT');
  assert.ok(put && Object.values(put.body.scope).every((a) => a.length === 0));
  pass('7/9 Phạm vi 5 cấp: lưu đúng; Toàn quốc bắt buộc xác nhận, hủy thì không lưu');

  // ===== 8: Operator & Viewer =====
  for (const role of ['operator', 'viewer']) {
    const env = setup(role, zoneUnits(1, 2));
    new vm.Script(js, { filename: 'cmis-ux.js' }).runInContext(env.sandbox);
    const ux = env.sandbox.window.__CMIS_UX__;
    ux.navigate('zones');
    await settle();
    assert.strictEqual(ux.activePillar, 'units', role + ' được xem Khu vực');
    assert.ok(!env.doc.getElementById('uxZonesPane').innerHTML.includes('btnRgCreate'), role + ' không thấy Tạo vùng');
    assert.ok(!env.doc.getElementById('uxRgDetail').innerHTML.includes('btnRgDelete'), role + ' không thấy Xóa vùng');
    assert.ok(!env.doc.getElementById('uxRgDetail').innerHTML.includes('btnRgEdit'), role + ' không thấy Sửa vùng');
    assert.ok(env.doc.getElementById('uxUnitsScopeNote').textContent.includes('1 vùng'), role + ' phải thấy phạm vi của mình');
    env.calls.api.length = 0;
    await ux.modules.regions.openZoneModal(null);
    assert.ok(!env.modalCard, role + ' không mở được modal vùng');
    assert.ok(env.calls.toasts.some((t) => t.isErr));
    await ux.modules.regions.openUserScopeModal({ id: 'x', username: 'x', role: 'viewer' });
    assert.ok(!env.modalCard, role + ' không mở được modal phạm vi');
  }
  pass('8/9 RBAC giao diện: Operator/Viewer chỉ xem, không có Tạo/Sửa/Xóa vùng, không đổi phạm vi');

  // ===== 9: Dữ liệu trống & dữ liệu lớn =====
  {
    const env = setup('admin', { zones: [], unzoned: { stats: {} }, branches: [], provinces: [], wards: [], schools: [] });
    new vm.Script(js, { filename: 'cmis-ux.js' }).runInContext(env.sandbox);
    env.sandbox.window.__CMIS_UX__.navigate('zones');
    await settle();
    assert.ok(env.doc.getElementById('uxZonesPane').innerHTML.includes('Chưa có Vùng quản lý nào'));
    assert.ok(env.doc.getElementById('btnRgCreateFirst'));
  }
  {
    const env = setup('admin', zoneUnits(300, 20));
    new vm.Script(js, { filename: 'cmis-ux.js' }).runInContext(env.sandbox);
    const t0 = Date.now();
    env.sandbox.window.__CMIS_UX__.navigate('zones');
    await settle();
    const ms = Date.now() - t0;
    const pane = env.doc.getElementById('uxZonesPane');
    assert.ok(pane.innerHTML.includes('Vùng quản lý (300)'));
    assert.ok(env.doc.getElementById('uxRgDetail').innerHTML.includes('Phân hiệu trong vùng (20)'));
    assert.ok(ms < 3000, 'Render 300 vùng / 6000 phân hiệu phải < 3s, đo được ' + ms + 'ms');
    pass('9/9 Dữ liệu trống -> hướng dẫn tạo vùng đầu tiên; 300 vùng / 6001 phân hiệu render trong ' + ms + 'ms');
  }

  await settle();
  assert.strictEqual(errors.length, 0, 'Có lỗi runtime chưa bắt: ' + errors.map(String).join(' | '));
  console.log('\nALL ' + results.length + ' REGION WORKSPACE DOM RUNTIME CHECKS PASSED (0 unhandled errors)');
})().catch((e) => { console.error('[FAIL]', e && e.stack ? e.stack : e); process.exit(1); });
