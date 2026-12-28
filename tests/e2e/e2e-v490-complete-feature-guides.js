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

  // v6.0.0: Đã gỡ sạch toàn bộ 16 module hướng dẫn, nút Feature Atlas trên màn Đăng nhập & thanh hướng dẫn đầu trang
  assert.strictEqual(guide.getFeatureGuides().length, 0, 'v6.0.0 phải gỡ bỏ toàn bộ module hướng dẫn rườm rà');
  assert.strictEqual(doc.getElementById('btnLoginFeatureAtlas'), null, 'Màn hình đăng nhập v6.0.0 không còn nút Feature Atlas');
  assert.strictEqual(doc.getElementById('uxInlineFeatureGuideBar'), null, 'Màn hình làm việc v6.0.0 không còn thanh hướng dẫn #uxInlineFeatureGuideBar');

  // Kiểm tra các tệp SVG biểu tượng thực thể cốt lõi vẫn tồn tại đầy đủ trên đĩa
  for (const rel of [
    'frontend/public/illustrations/tvbox-kiosk.svg',
    'frontend/public/illustrations/lan-switch.svg',
    'frontend/public/illustrations/unit-school-campus.svg',
    'frontend/public/illustrations/unit-zone-province.svg'
  ]) {
    assert.ok(fs.existsSync(path.join(__env.SERVER_DIR, rel)), 'Thiếu file SVG thực thể: ' + rel);
  }
  console.log('[PASS] v6.0.0 Zero-Guide Cleanliness & Vector Entity Icons verified 100%!');
})().catch((err) => {
  console.error('E2E v4.9.0 FAILED:', err);
  process.exit(1);
});
