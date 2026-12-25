'use strict';
const __env = require('./_env');

/**
 * v4.9.0 — Kiểm chứng Hệ thống Giới thiệu & Hướng dẫn từng chức năng hoàn chỉnh:
 *  1. 4 Tab Trung tâm Hướng dẫn (1. Việc cần làm ngay | 2. Giới thiệu từng chức năng (16) | 3. Chỉ từng nút (6 Tour) | 4. Cẩm nang & Checklist).
 *  2. Đầy đủ 16 Module Giới thiệu chức năng A–Z có hình minh họa Vector (.svg), chi tiết từng nút bấm, các bước thao tác & nút mở trực tiếp 1 chạm.
 *  3. Thanh Giới thiệu & Hướng dẫn trực tiếp theo màn hình (#uxInlineFeatureGuideBar) tự cập nhật khi chuyển qua lại giữa 6 trụ cột & các chế độ con, hỗ trợ mở rộng/thu gọn.
 *  4. Nút mở Danh mục 16 chức năng ngay trên màn hình Đăng nhập (#btnLoginFeatureAtlas).
 *  5. Bảng Giới thiệu & Hướng dẫn từng chức năng trên cả 2 trang Web Localhost của TV Box (:8080 & :8686), tuân thủ 0 emoji / 0 inline SVG.
 */

const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

let baseSrc = fs.readFileSync(path.join(__dirname, 'e2e-v400-frontend-dom-runtime.js'), 'utf8');
baseSrc = baseSrc.slice(0, baseSrc.indexOf('(async () => {'));
baseSrc = baseSrc.replace(
  'replaceChild(newCh, oldCh)',
  'replaceChild_existing(newCh, oldCh)'
);
const mod = { exports: {} };
new Function('require', 'module', 'exports', '__dirname', baseSrc + '\nmodule.exports = { createSandbox, MiniElement, buildBundles };')(require, mod, mod.exports, __dirname);
const { createSandbox, MiniElement, buildBundles } = mod.exports;
if (!MiniElement.prototype.replaceChild) {
  MiniElement.prototype.replaceChild = function (newCh, oldCh) {
    const idx = this.children.indexOf(oldCh);
    if (idx >= 0) {
      this.children[idx] = newCh;
      newCh.parentNode = this;
      oldCh.parentNode = null;
      if (newCh.id && this._doc) this._doc._byId.set(newCh.id, newCh);
    }
    return oldCh;
  };
}
if (!MiniElement.prototype.cloneNode) {
  MiniElement.prototype.cloneNode = function () {
    const c = new MiniElement(this.tagName, '', this._doc);
    c.id = this.id;
    c.className = this.className;
    c.attributes = Object.assign({}, this.attributes);
    c.textContent = this.textContent;
    c.hidden = this.hidden;
    return c;
  };
}

(async () => {
  const { css, js } = buildBundles();
  assert.ok(!/[\p{Extended_Pictographic}\u2600-\u27BF]/gu.test(js), 'Bundle JS không được chứa emoji');
  assert.ok(!/[\p{Extended_Pictographic}\u2600-\u27BF]/gu.test(css), 'Bundle CSS không được chứa emoji');
  assert.ok(!/<svg[\s>]/i.test(js), 'Bundle JS không được nhúng trực tiếp <svg>');

  const adm = createSandbox('?ui=v4', 'admin');
  const doc = adm.doc;

  // Attach #loginView .cmis-login-pane, #mainWorkspace, #cmisGuideModal, #cmisGuideTourCard if not already present
  if (!doc.getElementById('loginView')) {
    const loginView = new MiniElement('div', 'loginView', doc);
    const loginPane = new MiniElement('div', '', doc);
    loginPane.className = 'cmis-login-pane';
    loginPane.appendChild(new MiniElement('input', 'loginUser', doc));
    loginView.appendChild(loginPane);
    doc.body.appendChild(loginView);
  } else if (!doc.querySelector('#loginView .cmis-login-pane')) {
    const loginPane = new MiniElement('div', '', doc);
    loginPane.className = 'cmis-login-pane';
    doc.getElementById('loginView').appendChild(loginPane);
  }

  if (!doc.getElementById('mainWorkspace')) {
    const mainWs = new MiniElement('main', 'mainWorkspace', doc);
    const ovSec = doc.getElementById('main-tab-overview');
    if (ovSec && ovSec.parentNode) {
      ovSec.parentNode.insertBefore(mainWs, ovSec);
      mainWs.appendChild(ovSec);
    } else {
      doc.body.appendChild(mainWs);
    }
  }

  if (!doc.getElementById('cmisGuideModal')) {
    const gModal = new MiniElement('div', 'cmisGuideModal', doc);
    gModal.hidden = true;
    const gCard = new MiniElement('div', '', doc);
    gCard.className = 'modal-card';
    const gCtx = new MiniElement('div', 'cmisGuideContextualBox', doc);
    const gTours = new MiniElement('div', '', doc);
    gTours.className = 'cmis-guide-tours-grid';
    const gSearchWrap = new MiniElement('div', '', doc);
    gSearchWrap.appendChild(new MiniElement('input', 'cmisGuideSearchInput', doc));
    const gCount = new MiniElement('span', 'cmisGuideMatchCount', doc);
    const gPbList = new MiniElement('div', 'cmisGuidePlaybookList', doc);
    const gClose = new MiniElement('button', 'btnCloseGuideModal', doc);
    const gCloseBot = new MiniElement('button', 'btnGuideCloseBottom', doc);
    [gCtx, gTours, gCount, gSearchWrap, gPbList, gClose, gCloseBot].forEach((n) => gCard.appendChild(n));
    gModal.appendChild(gCard);
    doc.body.appendChild(gModal);
  }

  if (!doc.getElementById('cmisGuideTourCard')) {
    const tCard = new MiniElement('aside', 'cmisGuideTourCard', doc);
    tCard.hidden = true;
    ['cmisTourStepBadge', 'cmisTourStepTitle', 'cmisTourStepBody', 'cmisTourDots', 'btnTourPrev', 'btnTourNext', 'btnTourClose'].forEach((id) => {
      tCard.appendChild(new MiniElement(id.startsWith('btn') ? 'button' : 'div', id, doc));
    });
    doc.body.appendChild(tCard);
  }

  new vm.Script(js, { filename: 'cmis-ux.js' }).runInContext(adm.sandbox);

  const UX = adm.sandbox.window.__CMIS_UX__;
  const guide = UX.modules.guide;
  assert.strictEqual(UX.version, __env.EXPECTED_VERSION);

  // 1. Verify 16 illustrated feature modules exist and every SVG file exists on disk
  const features = guide.getFeatureGuides();
  assert.strictEqual(features.length, 16, 'Phải có đủ 16 module giới thiệu từng chức năng A-Z');
  for (const f of features) {
    assert.ok(f.title && f.summary && f.controls.length >= 3 && f.steps.length >= 3, 'Thiếu nội dung chi tiết ở ' + f.id);
    const svgDiskPath = path.join(__env.SERVER_DIR, f.illu.replace(/^\//, ''));
    assert.ok(fs.existsSync(svgDiskPath), 'Thiếu file hình minh họa cho ' + f.id + ': ' + svgDiskPath);
  }
  console.log('[PASS] 1/4 Đủ 16 module giới thiệu chức năng A–Z kèm hình minh họa Vector hợp lệ trên đĩa.');

  // 2. Verify Login Screen Feature Atlas button & 4-Tab Guide Modal
  const loginAtlasBtn = doc.getElementById('btnLoginFeatureAtlas');
  assert.ok(loginAtlasBtn, 'Màn hình đăng nhập phải có nút mở Giới thiệu 16 chức năng');
  loginAtlasBtn.click();
  const gModal = doc.getElementById('cmisGuideModal');
  assert.strictEqual(gModal.hidden, false);
  assert.strictEqual(doc.getElementById('uxGuidePaneFeatures').hidden, false, 'Bấm từ Login phải mở thẳng Tab 2 (Giới thiệu từng chức năng)');
  assert.strictEqual(doc.getElementById('uxFeatureMatchCount').textContent, 'Hiển thị 16/16 chức năng');

  // Filter Feature Atlas by category 'tvbox' and 'monitoring'
  const tvCatBtn = doc.querySelector('#uxGuidePaneFeatures [data-feat-cat="tvbox"]');
  assert.ok(tvCatBtn, 'Phải có nút lọc nhóm 7. App trên TV Box');
  tvCatBtn.click();
  assert.strictEqual(doc.getElementById('uxFeatureMatchCount').textContent, 'Hiển thị 1/16 chức năng');
  assert.ok(doc.getElementById('uxFeatureAtlasList').innerHTML.includes('v3.2.0'), 'Phải giới thiệu rõ cơ chế Toàn quyền & Vào thẳng App v3.2.0');

  const monCatBtn = doc.querySelector('#uxGuidePaneFeatures [data-feat-cat="monitoring"]');
  monCatBtn.click();
  assert.strictEqual(doc.getElementById('uxFeatureMatchCount').textContent, 'Hiển thị 3/16 chức năng');
  console.log('[PASS] 2/4 Tab Giới thiệu từng chức năng lọc nhóm, tìm kiếm và mở từ màn hình Đăng nhập hoạt động chuẩn xác.');

  // 3. Verify Inline Contextual Feature Guide Bar updates dynamically across Pillars & expands/collapses
  const inlineBar = doc.getElementById('uxInlineFeatureGuideBar');
  assert.ok(inlineBar, 'Mỗi màn hình làm việc phải có Thanh giới thiệu chức năng (#uxInlineFeatureGuideBar)');
  assert.ok(inlineBar.innerHTML.includes('1. Tổng quan điều hành toàn hệ thống'));

  UX.navigate('topo');
  assert.ok(inlineBar.innerHTML.includes('4.2 Giám sát'), 'Chuyển sang Sơ đồ LAN phải tự đổi sang giới thiệu Sơ đồ mạng LAN');
  assert.strictEqual(inlineBar.querySelector('#uxInlineFeatureGuideDetail'), null, 'Mặc định thu gọn 1 dòng để tiết kiệm không gian');

  doc.getElementById('btnUxInlineToggleDetail').click();
  assert.ok(inlineBar.querySelector('#uxInlineFeatureGuideDetail'), 'Bấm Hướng dẫn màn hình này phải bung chi tiết từng nút bấm & các bước');
  assert.ok(inlineBar.innerHTML.includes('lan-switch.svg') && !inlineBar.innerHTML.includes('wiring-guide-banner.svg'));

  UX.navigate('zones');
  assert.ok(inlineBar.innerHTML.includes('3.1 Khu vực'), 'Khi đang bung, chuyển sang Vùng quản lý phải cập nhật ngay nội dung Vùng quản lý');
  guide.toggleInlineFeatureBar(false);
  assert.strictEqual(inlineBar.querySelector('#uxInlineFeatureGuideDetail'), null);
  console.log('[PASS] 3/4 Thanh giới thiệu chức năng trực tiếp trên từng màn hình tự đồng bộ theo điều hướng và đóng/mở mượt mà.');

  // 4. Verify Localhost Portals (:8080 & :8686) have Feature Guides without breaking zero-icon rules
  if (__env.crossRepo('e2e-v490-complete-feature-guides.js')) {
    const pzHtml = fs.readFileSync(path.join(__env.PALUZZ_DIR, 'app/src/main/assets/web_console.html'), 'utf8');
    assert.ok(pzHtml.includes('id="btnTogglePzGuide"') && pzHtml.includes('id="pzFeatureGuideDrawer"'), 'Thiếu bảng hướng dẫn 5 phân khu trên paluzz web_console.html');

    const crHtml = fs.readFileSync(path.join(__env.CARDREADER_DIR, 'app/src/main/assets/lan_portal/index.html'), 'utf8');
    const crJs = fs.readFileSync(path.join(__env.CARDREADER_DIR, 'app/src/main/assets/lan_portal/app.js'), 'utf8');
    assert.ok(crHtml.includes('id="btnLanToggleGuide"') && crHtml.includes('id="lanFeatureGuideBox"'), 'Thiếu bảng hướng dẫn 3 ngăn trên cardreader lan_portal');
    assert.ok(crJs.includes('showFeatureGuide'), 'Thiếu logic đóng/mở hướng dẫn trong cardreader lan_portal/app.js');
    console.log('[PASS] 4/4 Web Localhost của cả 2 ứng dụng TV Box (:8080 & :8686) đã tích hợp đầy đủ bảng hướng dẫn từng chức năng.');
  }

  console.log('\nALL v4.9.0 COMPLETE FEATURE-BY-FEATURE GUIDE E2E CHECKS PASSED 100%!');
})().catch((err) => {
  console.error('E2E v4.9.0 FAILED:', err);
  process.exit(1);
});
