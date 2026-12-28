'use strict';
const __env = require('./_env');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

/**
 * E2E v6.0.2 — Kiểm chứng Toàn diện Trải nghiệm Chọn Từng Máy để Kiểm tra & Setup Chuẩn Rõ Ràng:
 *  1. CSS & Bố cục (`frontend/styles/cmis-ux.css` Mục 34):
 *     - Mở rộng cột trái danh sách máy `.fleet-layout` (`384..436px` trên >=1366px, `344..388px` trên 1081..1365px).
 *     - Thẻ chọn từng máy `.dev-item` cao >=92px, 3 tầng thông tin (`.dev-inspect-row`, `.dev-inspect-ip`, `.dev-inspect-unit`),
 *       nút Setup gọn `72px` không ép cụt tên Box `.dev-name-txt`.
 *     - Mở rộng hộp thoại `.modal-card` lên tới `920px`, ô tích chọn `19x19px`, thanh chọn từng máy `.ux-single-dev-picker`,
 *       khung kiểm tra máy trong Setup `.ux-qsu-inspect-card` và lưới thẻ chọn máy 2 cột `.ux-qsu-pick-grid`.
 *  2. Thực thi hàm `buildSingleDeviceCardElement` của `portal-core.js` & kiểm chứng cấu trúc `openQuickSetupModal` (900px),
 *     `#qsuSelectedMachineInspectCard`, `#btnQsuPrevDev`/`#btnQsuNextDev`, `#qsuPendingPickGrid` và `renderCmisAssignTab` (`#btnAsgPrevPending`/`#btnAsgNextPending`).
 *  3. Runtime DOM (`cmis-ux.js` trên `admin` & `viewer`):
 *     - Chuyển từng máy trực tiếp qua `<select id="uxStripJumpDeviceSel">`, `#btnUxStripPrevDev`, `#btnUxStripNextDev`,
 *       bấm `#btnUxStripPrimarySetup` / `#btnUxStripNewBoxMac` gọi đúng `openQuickSetupModal` (ẩn chuẩn RBAC với `viewer`).
 *     - Tại `1. Tổng quan` (`overview`): nhấp trực tiếp vào dòng máy (`[data-ov-dev-row]` / `[data-ov-new-row]`) mở ngay kiểm tra hoặc setup.
 */

let baseSrc = fs.readFileSync(path.join(__dirname, 'e2e-v400-frontend-dom-runtime.js'), 'utf8');
baseSrc = baseSrc.slice(0, baseSrc.indexOf('(async () => {'));
baseSrc = baseSrc.replace('replaceChild(newCh, oldCh)', 'replaceChild_existing(newCh, oldCh)');
const mod = { exports: {} };
new Function('require', 'module', 'exports', '__dirname', baseSrc + '\nmodule.exports = { createSandbox, MiniElement, buildBundles };')(require, mod, mod.exports, __dirname);
const { createSandbox, MiniElement, buildBundles } = mod.exports;

const ROOT_DIR = path.resolve(__dirname, '../..');

function mountMainWorkspace(ctx) {
  if (!ctx.doc.getElementById('mainWorkspace')) {
    const mainWs = new MiniElement('main', 'mainWorkspace', ctx.doc);
    const ovSec = ctx.doc.getElementById('main-tab-overview');
    if (ovSec && ovSec.parentNode) {
      ovSec.parentNode.insertBefore(mainWs, ovSec);
      mainWs.appendChild(ovSec);
    } else {
      ctx.doc.body.appendChild(mainWs);
    }
  }
}

(async () => {
  console.log('=== E2E v6.0.2: ERGONOMIC SINGLE-DEVICE PICKER, LIVE INSPECTION & QUICK SETUP ===');

  // 1. Kiểm chứng CSS Mục 34
  console.log('[1/4] Auditing cmis-ux.css Section 34 spacious picker & inspection rules...');
  const uxCss = fs.readFileSync(path.join(ROOT_DIR, 'frontend/styles/cmis-ux.css'), 'utf8');
  for (const rule of [
    'max-width: min(920px, calc(100vw - 24px));',
    'minmax(384px, 436px) minmax(0, 1fr)',
    'minmax(344px, 388px) minmax(0, 1fr)',
    '.dev-inspect-row',
    '.dev-inspect-ip',
    '.ux-single-dev-picker',
    '.ux-strip-jump-sel',
    '#btnUxStripPrimarySetup',
    '.ux-qsu-machine-bar',
    '.ux-qsu-inspect-card',
    '.ux-qsu-inspect-grid',
    '.ux-qsu-pick-grid',
    '.ux-qsu-pick-card'
  ]) {
    assert.ok(uxCss.includes(rule), 'cmis-ux.css thiếu quy tắc chọn từng máy v6.0.2: ' + rule);
  }
  console.log('   ✓ cmis-ux.css Section 34 PASS');

  // 2. Thực thi trực tiếp buildSingleDeviceCardElement & kiểm chứng portal-core.js (900px Quick Setup + Assign Stepper)
  console.log('[2/4] Executing portal-core.js buildSingleDeviceCardElement & auditing 900px Quick Setup / Assign stepper...');
  const coreJs = fs.readFileSync(path.join(ROOT_DIR, 'frontend/core/portal-core.js'), 'utf8');
  new vm.Script(coreJs, { filename: 'frontend/core/portal-core.js' });

  for (const token of [
    'qsuSelectedMachineInspectCard',
    'btnQsuJumpInspectDetail',
    'btnQsuPrevDev',
    'btnQsuNextDev',
    'switchQsuToPickedDevice',
    'qsuPendingPickGrid',
    'ux-qsu-pick-card',
    '</form>\',\n          900',
    'btnAsgPrevPending',
    'btnAsgNextPending',
    'stepPendingDevice',
    'ĐANG CHỌN'
  ]) {
    assert.ok(coreJs.includes(token), 'portal-core.js thiếu thành phần chọn & kiểm tra từng máy v6.0.2: ' + token);
  }

  // Trích xuất và chạy thực tế buildSingleDeviceCardElement với MiniElement
  const fnStart = coreJs.indexOf('function buildSingleDeviceCardElement(d)');
  const fnEnd = coreJs.indexOf('function extractLanSubnetLabel(', fnStart);
  assert.ok(fnStart > 0 && fnEnd > fnStart, 'Phải tìm thấy hàm buildSingleDeviceCardElement trong portal-core.js');
  const fnCode = coreJs.slice(fnStart, fnEnd);

  const testDoc = createSandbox('?ui=v4', 'admin').doc;
  let openedSetupTarget = null;
  let selectedCardId = null;
  const cardBuilder = vm.runInNewContext(
    '(function(document, state, describeBoxHardware, getDevShortId, describeDeviceSetupZone, canUserMinRole, openQuickSetupModal, selectDevice) {\n' +
      fnCode + '\nreturn buildSingleDeviceCardElement;\n})',
    {}
  )(
    testDoc,
    { selectedDeviceId: 'box-on-1' },
    (d) => ({ isPaluzz: d.deviceCategory === 'PALUZZ_BOX', swClass: 'sw-pill sw-card', swLabel: 'PM Quẹt thẻ' }),
    (d) => d.shortId || '001',
    (d) => ({ isFullySetup: Boolean(d.branchId), isBlankNew: !d.branchId, badgeCls: 'tag-warn', shortBadge: 'Chưa cài', detailLabel: 'Chưa cài', stage: 'BLANK' }),
    () => true,
    (opts) => { openedSetupTarget = opts; },
    (id) => { selectedCardId = id; }
  );

  const cardOn = cardBuilder({
    deviceId: 'box-on-1', shortId: '001', deviceName: 'BOX-HN-CAUGIAY-01', deviceCategory: 'TV_BOX',
    online: true, accessibilityEnabled: true, lanIp: '192.168.10.25',
    branchId: 'b1', schoolName: 'THPT Cầu Giấy', branchName: 'Cơ sở 1'
  });
  const inspectOn = cardOn.children[2];
  assert.ok(inspectOn && inspectOn.className === 'dev-inspect-row', 'Thẻ .dev-item phải có dòng thứ 3 .dev-inspect-row');
  assert.strictEqual(inspectOn.children[0].textContent, 'ON · IP 192.168.10.25', 'Thẻ máy Online phải hiện rõ ON · IP Box');
  assert.strictEqual(inspectOn.children[1].textContent, 'THPT Cầu Giấy › Cơ sở 1', 'Thẻ máy đã gán phải hiện rõ Trường › Phân hiệu');

  const cardOff = cardBuilder({
    deviceId: 'box-off-2', shortId: '002', deviceName: 'TV-BOX-MOI-02', deviceCategory: 'TV_BOX',
    online: false, accessibilityEnabled: false, pairingCode: '482915',
    lastDisconnectSnapshot: { boxIp: '10.0.8.55' }, branchId: ''
  });
  const inspectOff = cardOff.children[2];
  assert.strictEqual(inspectOff.children[0].textContent, 'OFF · Trước rớt 10.0.8.55', 'Thẻ máy Offline phải hiện rõ IP trước khi mất kết nối');
  assert.ok(inspectOff.children[1].textContent.includes('Ghép 482915'), 'Thẻ máy mới chưa gán phải hiện mã ghép 6 số để đối chiếu nhanh');
  cardOff.click();
  assert.strictEqual(selectedCardId, 'box-off-2', 'Nhấp vào thẻ .dev-item phải chọn ngay TV Box đó');
  cardOff.children[0].children[1].children[0].click();
  assert.strictEqual(openedSetupTarget.dev.deviceId, 'box-off-2', 'Nhấp nút + Cài ngay trên thẻ phải mở thẳng Setup cho đúng máy đó');
  console.log('   ✓ buildSingleDeviceCardElement 3-row card & portal-core.js contracts PASS');

  // 3. Kiểm chứng Runtime DOM trên Bàn điều khiển Thiết bị (#uxStripJumpDeviceSel, #btnUxStripPrimarySetup & RBAC)
  console.log('[3/4] Verifying #uxDevQuickSummaryStrip machine jumper, primary Setup CTA & Viewer RBAC...');
  const bundles = buildBundles();
  const adm = createSandbox('?ui=v4', 'admin');
  mountMainWorkspace(adm);
  let lastQuickSetupCall = null;
  adm.core.openQuickSetupModal = function (opts) {
    lastQuickSetupCall = opts || {};
  };

  // Thêm 1 máy mới chưa gán + 2 máy đã gán để test đủ cả Tổng quan & Thiết bị
  adm.core.state.overview.devices.splice(0, adm.core.state.overview.devices.length,
    {
      deviceId: 'box-1', key: 'box-1', shortId: '001', name: 'BOX-HN-01', deviceName: 'BOX-HN-01',
      deviceCategory: 'TV_BOX', online: true, wsConnected: true, status: 'ok',
      provinceId: 'p1', wardId: 'w1', unitSchoolId: 's1', branchId: 'b1',
      provinceName: 'Hà Nội', wardName: 'Cầu Giấy', schoolName: 'Nguyễn Trãi', branchName: 'Cơ sở A',
      mac: 'AA:BB:CC:00:00:01', lanIp: '192.168.1.11', switchIp: '192.168.1.1', appVersion: '3.5.2',
      accessibilityEnabled: true, accessibilityKnown: true,
      config: { username: 'hn_school', hasPassword: true }, loggedInUser: 'hn_school', logs: []
    },
    {
      deviceId: 'box-2', key: 'box-2', shortId: '002', name: 'BOX-HN-02', deviceName: 'BOX-HN-02',
      deviceCategory: 'PALUZZ_BOX', online: true, wsConnected: true, status: 'ok', attendanceRunning: true,
      provinceId: 'p1', wardId: 'w1', unitSchoolId: 's1', branchId: 'b1',
      provinceName: 'Hà Nội', wardName: 'Cầu Giấy', schoolName: 'Nguyễn Trãi', branchName: 'Cơ sở A',
      mac: 'AA:BB:CC:00:00:02', lanIp: '192.168.1.12', switchIp: '192.168.1.1', appVersion: '3.5.2',
      accessibilityEnabled: true, accessibilityKnown: true,
      config: { username: 'hn_cc', hasPassword: true }, loggedInUser: 'hn_cc', logs: []
    },
    {
      deviceId: 'box-new-3', key: 'box-new-3', shortId: '003', name: 'TV-BOX-NEW-03', deviceName: 'TV-BOX-NEW-03',
      deviceCategory: 'TV_BOX', online: true, wsConnected: true, status: 'pending',
      branchId: '', mac: 'AA:BB:CC:00:00:03', lanIp: '192.168.1.99', pairingCode: '519204',
      accessibilityEnabled: true, accessibilityKnown: true, config: {}, logs: []
    }
  );
  adm.core.state.selectedDeviceId = 'box-1';

  new vm.Script(bundles.js, { filename: 'cmis-ux.js' }).runInContext(adm.sandbox);
  for (let i = 0; i < 4; i++) await new Promise((r) => setImmediate(r));

  const ux = adm.sandbox.window.__CMIS_UX__;
  ux.navigate('devices', { devicesSubView: 'CONSOLE' });
  adm.core.renderAll();
  for (let i = 0; i < 3; i++) await new Promise((r) => setImmediate(r));

  const qStrip = adm.doc.getElementById('uxDevQuickSummaryStrip');
  assert.ok(qStrip && !qStrip.hidden && qStrip.innerHTML.includes('ux-single-dev-picker'),
    'Phải hiển thị thanh .ux-single-dev-picker đầu khung kiểm tra máy');
  const jumpSel = adm.doc.getElementById('uxStripJumpDeviceSel');
  const btnPrimarySetup = adm.doc.getElementById('btnUxStripPrimarySetup');
  const btnNewBoxMac = adm.doc.getElementById('btnUxStripNewBoxMac');
  assert.ok(jumpSel && btnPrimarySetup && btnNewBoxMac,
    'Admin/Operator phải thấy đủ dropdown #uxStripJumpDeviceSel, #btnUxStripPrimarySetup và #btnUxStripNewBoxMac');

  jumpSel.value = 'box-new-3';
  jumpSel.onchange({ target: jumpSel });
  assert.strictEqual(adm.core.state.selectedDeviceId, 'box-new-3',
    'Chọn máy trên #uxStripJumpDeviceSel phải chuyển ngay sang kiểm tra đúng TV Box đó');

  adm.core.renderAll();
  const btnPrimaryUnassigned = adm.doc.getElementById('btnUxStripPrimarySetup');
  assert.ok(btnPrimaryUnassigned && adm.doc.getElementById('uxDevQuickSummaryStrip').innerHTML.includes('+ Gán &amp; Setup máy này'),
    'Khi chọn máy chưa gán đơn vị, nút chính phải đổi nhãn rõ thành "+ Gán & Setup máy này"');
  btnPrimaryUnassigned.click();
  assert.ok(lastQuickSetupCall && lastQuickSetupCall.dev && lastQuickSetupCall.dev.deviceId === 'box-new-3',
    'Bấm #btnUxStripPrimarySetup phải mở Setup đúng máy đang kiểm tra');

  adm.doc.getElementById('btnUxStripNewBoxMac').click();
  assert.ok(lastQuickSetupCall && lastQuickSetupCall.addNew === true,
    'Bấm #btnUxStripNewBoxMac phải mở hộp thoại + Setup máy mới / theo MAC');

  // Kiểm chứng RBAC cho Viewer
  const vw = createSandbox('?ui=v4', 'viewer');
  mountMainWorkspace(vw);
  new vm.Script(bundles.js, { filename: 'cmis-ux.js' }).runInContext(vw.sandbox);
  for (let i = 0; i < 4; i++) await new Promise((r) => setImmediate(r));
  vw.sandbox.window.__CMIS_UX__.navigate('devices', { devicesSubView: 'CONSOLE' });
  vw.core.renderAll();
  assert.ok(vw.doc.getElementById('uxStripJumpDeviceSel'), 'Viewer vẫn phải có dropdown #uxStripJumpDeviceSel để chọn từng máy kiểm tra');
  assert.strictEqual(vw.doc.getElementById('btnUxStripPrimarySetup'), null, 'Viewer không được hiện nút #btnUxStripPrimarySetup');
  assert.strictEqual(vw.doc.getElementById('btnUxStripNewBoxMac'), null, 'Viewer không được hiện nút #btnUxStripNewBoxMac');
  console.log('   ✓ #uxStripJumpDeviceSel, #btnUxStripPrimarySetup & RBAC PASS');

  // 4. Kiểm chứng Tổng quan NOC: nhấp trực tiếp dòng Máy mới mở Setup, nhấp dòng Máy cũ mở Kiểm tra & Điều khiển
  console.log('[4/4] Verifying Overview full-row click on DS Máy mới & DS Máy cũ...');
  ux.navigate('overview');
  adm.core.renderAll();
  for (let i = 0; i < 3; i++) await new Promise((r) => setImmediate(r));

  const newRow = adm.doc.querySelector('#uxOverviewCommandDeck [data-ov-new-row="box-new-3"]');
  assert.ok(newRow, 'Bảng DS Máy mới trên Tổng quan phải gắn data-ov-new-row cho từng dòng máy mới');
  lastQuickSetupCall = null;
  newRow.click();
  assert.ok(lastQuickSetupCall && lastQuickSetupCall.dev && lastQuickSetupCall.dev.deviceId === 'box-new-3',
    'Nhấp vào dòng máy mới trên Tổng quan phải mở ngay hộp thoại Gán & Setup cho máy đó');

  const oldRow = adm.doc.querySelector('#uxOverviewCommandDeck [data-ov-dev-row="box-2"]');
  assert.ok(oldRow, 'Bảng DS Máy cũ trên Tổng quan phải gắn data-ov-dev-row cho từng dòng máy đang vận hành');
  oldRow.click();
  assert.strictEqual(adm.core.state.selectedDeviceId, 'box-2',
    'Nhấp vào dòng máy cũ trên Tổng quan phải chuyển ngay sang kiểm tra & điều khiển đúng máy đó');
  console.log('   ✓ Overview full-row machine click PASS');

  console.log('=== ALL E2E v6.0.2 CHECKS PASSED (100%) ===');
})().catch((err) => {
  console.error('[FAIL] E2E v6.0.2:', err);
  process.exit(1);
});
