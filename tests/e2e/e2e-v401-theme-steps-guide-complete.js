'use strict';
const __env = require('./_env');


/**
 * E2E Verification Suite: Theme, Step-Progress Colors & Complete v4.0.0 Guided Help
 *  1. Mathematical WCAG 2.2 AA (>= 4.5:1) contrast audit on ALL new --primary-text & --step-* tokens in BOTH Light & Dark themes
 *  2. Zero hardcoded broken/legacy references (no green Paluzz label, no bell icon copy, 0 emojis)
 *  3. Real DOM runtime execution of Theme Switcher (light/dark/auto), 11 Contextual Guides,
 *     5 Interactive Spotlight Tours (with progress % & step dots), 10 Categorized Playbooks,
 *     and 5-step Pre-flight Deployment Checklist
 */

const assert = require('assert');
const fs = require('fs');
const vm = require('vm');
const { buildBundles } = require(require('path').join(__env.SERVER_DIR, 'web', 'build-bundle.js'));

const SERVER_JS = require('path').join(__env.SERVER_DIR, 'cardreader-central-server.js');

function parseCssColor(raw, backdropRgb = [255, 255, 255]) {
  const s = String(raw || '').trim();
  const hexM = s.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i);
  if (hexM) {
    let h = hexM[1];
    if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
    return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
  }
  const rgbaM = s.match(/^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?\s*\)$/i);
  if (rgbaM) {
    const a = rgbaM[4] !== undefined ? Number(rgbaM[4]) : 1;
    return [
      Math.round(Number(rgbaM[1]) * a + backdropRgb[0] * (1 - a)),
      Math.round(Number(rgbaM[2]) * a + backdropRgb[1] * (1 - a)),
      Math.round(Number(rgbaM[3]) * a + backdropRgb[2] * (1 - a))
    ];
  }
  throw new Error('Unsupported color: ' + s);
}
function relLum([r, g, b]) {
  const f = (v) => { const c = v / 255; return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); };
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
}
function ratio(fg, bg) {
  const l1 = relLum(fg), l2 = relLum(bg);
  return Math.round(((Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05)) * 100) / 100;
}
function extractVars(block) {
  const out = {};
  for (const m of block.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) out[m[1]] = m[2].trim();
  return out;
}

// 1. WCAG 2.2 AA MATHEMATICAL AUDIT ON NEW STEP & THEME TOKENS
const srvSrc = fs.readFileSync(SERVER_JS, 'utf8');
const htmlStart = srvSrc.indexOf('const ADMIN_PORTAL_HTML = `');
const htmlEnd = srvSrc.indexOf('</html>`;', htmlStart);
const html = srvSrc.slice(htmlStart, htmlEnd);

const darkM = html.match(/:root\s*\{([\s\S]*?)\}\s*html\[data-theme="light"\]/);
const lightM = html.match(/html\[data-theme="light"\]\s*\{([\s\S]*?)\}/);
assert(darkM && lightM, 'Missing :root or light theme token blocks');

const darkV = extractVars(darkM[1]);
const lightV = extractVars(lightM[1]);
const white = [255, 255, 255];

for (const [name, v] of [['Dark', darkV], ['Light', lightV]]) {
  const surface = parseCssColor(v['--surface']);
  const surface2 = parseCssColor(v['--surface-2']);
  const priText = parseCssColor(v['--primary-text']);
  const activeBg = parseCssColor(v['--step-active-bg'], surface);
  const doneBg = parseCssColor(v['--step-done-bg'], surface);
  const doneNumBg = parseCssColor(v['--step-done-num-bg']);
  const activeNumBg = parseCssColor(v['--step-active-num-bg']);
  const pendNumBg = parseCssColor(v['--step-pending-num-bg']);
  const pendNumTxt = parseCssColor(v['--step-pending-num-text']);
  const okTxt = parseCssColor(v['--ok-text']);

  const checks = [
    ['--primary-text on --surface', ratio(priText, surface)],
    ['--primary-text on --surface-2', ratio(priText, surface2)],
    ['--primary-text on --step-active-bg', ratio(priText, activeBg)],
    ['#fff on --step-done-num-bg', ratio(white, doneNumBg)],
    ['#fff on --step-active-num-bg', ratio(white, activeNumBg)],
    ['--step-pending-num-text on --step-pending-num-bg', ratio(pendNumTxt, pendNumBg)],
    ['--ok-text on --step-done-bg', ratio(okTxt, doneBg)]
  ];
  for (const [label, r] of checks) {
    assert(r >= 4.5, `${name} theme contrast failed WCAG AA (>=4.5:1): ${label} = ${r}:1`);
  }
}
console.log('[PASS] 1/3 WCAG 2.2 AA contrast audit passed >= 4.5:1 across all 14 new Theme & Step Progress token pairs (Light & Dark)');

// 2. CLEAN COPY & ZERO LEGACY CONTRADICTIONS
const { css, js } = buildBundles();
assert(!html.includes('nhãn Xanh lá'), 'Found outdated green Paluzz label in portal HTML');
assert(!html.includes('biểu tượng Chuông cảnh báo'), 'Found outdated bell icon reference in portal HTML');
assert(!/[\p{Extended_Pictographic}\u2600-\u27BF]/gu.test(css), 'CSS must have 0 emojis');
assert(!/[\p{Extended_Pictographic}\u2600-\u27BF]/gu.test(js), 'JS bundle must have 0 emojis');
assert(html.includes('cmis-qs-progress') && html.includes('cmis-step-state-pill'), 'Missing progress bar & state pills in step guides');
console.log('[PASS] 2/3 Zero emojis, unified 3-state step CSS grammar, and updated v4.0.0 copy verified');

// 3. REAL DOM RUNTIME EXECUTION OF 06-guide-theme.js (THEME SWITCHER + 11 CONTEXTS + 5 TOURS + 10 PLAYBOOKS + CHECKLIST)
// Load MiniElement sandbox from e2e-v400-frontend-dom-runtime pattern cleanly
class El {
  constructor(tag, id = '', doc = null) {
    this.tagName = String(tag || 'div').toUpperCase();
    this.id = id;
    this._doc = doc;
    this.children = [];
    this.parentNode = null;
    this.attributes = {};
    this.hidden = false;
    this.value = '';
    this.checked = false;
    this.textContent = '';
    this._innerHTML = '';
    this.style = {};
    this.listeners = {};
    this._classes = new Set();
    this.classList = {
      add: (...cs) => cs.forEach((c) => this._classes.add(c)),
      remove: (...cs) => cs.forEach((c) => this._classes.delete(c)),
      toggle: (c, f) => { if (f === undefined) { this._classes.has(c) ? this._classes.delete(c) : this._classes.add(c); } else if (f) this._classes.add(c); else this._classes.delete(c); },
      contains: (c) => this._classes.has(c)
    };
    if (id && doc) doc._byId.set(id, this);
  }
  get className() { return Array.from(this._classes).join(' '); }
  set className(v) { this._classes = new Set(String(v || '').split(/\s+/).filter(Boolean)); }
  get firstChild() { return this.children[0] || null; }
  get parentElement() { return this.parentNode; }
  setAttribute(k, v) {
    this.attributes[k] = String(v);
    if (k === 'id' && this._doc) { this.id = String(v); this._doc._byId.set(this.id, this); }
    if (k === 'class') this.className = String(v);
  }
  getAttribute(k) { return Object.prototype.hasOwnProperty.call(this.attributes, k) ? this.attributes[k] : null; }
  hasAttribute(k) { return Object.prototype.hasOwnProperty.call(this.attributes, k); }
  removeAttribute(k) { delete this.attributes[k]; }
  cloneNode() {
    const c = new El(this.tagName, '', this._doc);
    c.id = this.id;
    c.className = this.className;
    c.attributes = Object.assign({}, this.attributes);
    c.textContent = this.textContent;
    c.hidden = this.hidden;
    return c;
  }
  replaceChild(newCh, oldCh) {
    const idx = this.children.indexOf(oldCh);
    if (idx >= 0) {
      this.children[idx] = newCh;
      newCh.parentNode = this;
      oldCh.parentNode = null;
      if (newCh.id && this._doc) this._doc._byId.set(newCh.id, newCh);
    }
    return oldCh;
  }
  appendChild(ch) {
    if (ch.parentNode) ch.parentNode.removeChild(ch);
    ch.parentNode = this;
    this.children.push(ch);
    if (ch.id && this._doc) this._doc._byId.set(ch.id, ch);
    return ch;
  }
  removeChild(ch) { const i = this.children.indexOf(ch); if (i >= 0) { this.children.splice(i, 1); ch.parentNode = null; } return ch; }
  insertBefore(n, ref) {
    if (n.parentNode) n.parentNode.removeChild(n);
    n.parentNode = this;
    const i = ref ? this.children.indexOf(ref) : -1;
    if (i >= 0) this.children.splice(i, 0, n); else this.children.push(n);
    if (n.id && this._doc) this._doc._byId.set(n.id, n);
    return n;
  }
  insertAdjacentElement(pos, el) {
    if (this.parentNode && pos === 'afterend') {
      const i = this.parentNode.children.indexOf(this);
      el.parentNode = this.parentNode;
      this.parentNode.children.splice(i + 1, 0, el);
      if (el.id && this._doc) this._doc._byId.set(el.id, el);
    }
    return el;
  }
  addEventListener(t, fn) { (this.listeners[t] = this.listeners[t] || []).push(fn); }
  click() {
    const ev = { target: this, preventDefault() {}, stopPropagation() {} };
    if (typeof this.onclick === 'function') this.onclick(ev);
    (this.listeners.click || []).forEach((fn) => fn(ev));
  }
  dispatchChange() {
    const ev = { target: this, preventDefault() {}, stopPropagation() {} };
    if (typeof this.onchange === 'function') this.onchange(ev);
    (this.listeners.change || []).forEach((fn) => fn(ev));
  }
  get innerHTML() { return this._innerHTML; }
  set innerHTML(h) {
    this._innerHTML = String(h || '');
    this.children = [];
    const re = /<(button|div|span|input|select|option|form|details|summary|label|section|h1|h2|h3|p|a|nav|b|ul|li|aside)\b([^>]*)>/gi;
    let m;
    while ((m = re.exec(this._innerHTML)) !== null) {
      const ch = new El(m[1], '', this._doc);
      const are = /([a-zA-Z0-9_-]+)(?:="([^"]*)")?/g;
      let am;
      while ((am = are.exec(m[2] || '')) !== null) {
        if (am[1] === 'hidden') ch.hidden = true;
        else ch.setAttribute(am[1], am[2] !== undefined ? am[2] : '');
      }
      this.appendChild(ch);
    }
  }
  closest() { return null; }
  querySelectorAll(sel) {
    const parts = sel.split(',').map((s) => s.trim()).filter(Boolean);
    const out = [];
    const walk = (n) => {
      for (const ch of n.children) {
        if (parts.some((p) => matchSel(ch, p))) out.push(ch);
        walk(ch);
      }
    };
    walk(this);
    return out;
  }
  querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
}
function matchSimple(el, sel) {
  let r = sel.trim();
  const tm = r.match(/^([a-zA-Z0-9]+)/);
  if (tm) { if (el.tagName !== tm[1].toUpperCase()) return false; r = r.slice(tm[0].length); }
  for (const m of r.matchAll(/#([a-zA-Z0-9_-]+)/g)) if (el.id !== m[1]) return false;
  for (const m of r.matchAll(/\.([a-zA-Z0-9_-]+)/g)) if (!el.classList.contains(m[1])) return false;
  for (const m of r.matchAll(/\[([a-zA-Z0-9_-]+)(?:="([^"]*)")?\]/g)) {
    if (m[2] !== undefined) { if (el.getAttribute(m[1]) !== m[2]) return false; }
    else if (!el.hasAttribute(m[1])) return false;
  }
  return true;
}
function matchSel(el, sel) {
  const toks = sel.replace(/>/g, ' ').trim().split(/\s+/).filter(Boolean);
  if (!toks.length || !matchSimple(el, toks[toks.length - 1])) return false;
  let cur = el.parentNode, i = toks.length - 2;
  while (cur && i >= 0) { if (matchSimple(cur, toks[i])) i--; cur = cur.parentNode; }
  return i < 0;
}

const doc = {
  _byId: new Map(),
  listeners: {},
  createElement(t) { return new El(t, '', this); },
  getElementById(id) { return this._byId.get(id) || null; },
  querySelectorAll(s) { return this.body.querySelectorAll(s); },
  querySelector(s) { return this.body.querySelector(s); },
  addEventListener(t, fn) { (this.listeners[t] = this.listeners[t] || []).push(fn); }
};
doc.documentElement = new El('html', '', doc);
doc.body = new El('body', '', doc);

// Required DOM nodes
const metaTc = new El('meta', 'metaThemeColor', doc); doc.body.appendChild(metaTc);
const btnTheme = new El('button', 'btnTheme', doc); doc.body.appendChild(btnTheme);
const appView = new El('div', 'appView', doc); doc.body.appendChild(appView);
const sidebar = new El('aside', 'cmisSidebar', doc);
sidebar.appendChild(new El('nav', '', doc));
appView.appendChild(sidebar);
appView.appendChild(new El('nav', 'cmisBottomNav', doc));
const gsearch = new El('input', 'cmisGlobalSearch', doc); appView.appendChild(gsearch);
const btnOpenGuide = new El('button', 'btnOpenGuideCenter', doc); appView.appendChild(btnOpenGuide);
const btnPair = new El('button', 'btnOpenPairModal', doc); appView.appendChild(btnPair);

['overview', 'map', 'wall', 'alerts', 'security', 'fleet', 'batch', 'assign', 'commands', 'units', 'users', 'remote'].forEach((s) => {
  appView.appendChild(new El('section', 'main-tab-' + s, doc));
});

// Guide modal + Tour card skeleton
const gModal = new El('div', 'cmisGuideModal', doc); gModal.hidden = true;
const gCtx = new El('div', 'cmisGuideContextualBox', doc);
const gTours = new El('div', '', doc); gTours.className = 'cmis-guide-tours-grid';
const gSearchWrap = new El('div', '', doc);
const gSearch = new El('input', 'cmisGuideSearchInput', doc);
gSearchWrap.appendChild(gSearch);
const gCount = new El('span', 'cmisGuideMatchCount', doc);
const gPbList = new El('div', 'cmisGuidePlaybookList', doc);
const gClose = new El('button', 'btnCloseGuideModal', doc);
const gCloseBot = new El('button', 'btnGuideCloseBottom', doc);
[gCtx, gTours, gCount, gSearchWrap, gPbList, gClose, gCloseBot].forEach((n) => gModal.appendChild(n));
doc.body.appendChild(gModal);

const tCard = new El('aside', 'cmisGuideTourCard', doc); tCard.hidden = true;
const tBadge = new El('span', 'cmisTourStepBadge', doc);
const tTitle = new El('h3', 'cmisTourStepTitle', doc);
const tBody = new El('p', 'cmisTourStepBody', doc);
const tDots = new El('div', 'cmisTourDots', doc);
const tPrev = new El('button', 'btnTourPrev', doc);
const tNext = new El('button', 'btnTourNext', doc);
const tClose = new El('button', 'btnTourClose', doc);
[tBadge, tTitle, tBody, tDots, tPrev, tNext, tClose].forEach((n) => tCard.appendChild(n));
doc.body.appendChild(tCard);

const storage = new Map();
const core = {
  state: {
    mainTab: 'overview', fleetSubMode: 'CONSOLE', detailViewMode: 'QUICK', selectedDeviceId: '',
    liveScreenActive: false, wallLiveStreamActive: false, wallManualLiveIds: new Set(),
    renderSigs: {}, cmisMap: { viewMode: 'geo' }, guideQuickStartHidden: false,
    currentUser: { username: 'admin', role: 'admin', provinceIds: [] },
    overview: {
      currentUser: { username: 'admin', role: 'admin', provinceIds: [] },
      devices: [
        { deviceId: 'b1', online: true, accessibilityKnown: true, accessibilityEnabled: false, branchId: '' },
        { deviceId: 'b2', online: false, accessibilityKnown: true, accessibilityEnabled: true, branchId: 'br1' }
      ],
      activeAlerts: [],
      cmisUnits: { provinces: [], wards: [], schools: [], branches: [] }
    }
  },
  hooks: { onAfterApplyRbac: [], onAfterRenderAll: [], onAfterSelectDevice: [] },
  setSwitchMainTabDelegate() {},
  canUserMinRole() { return true; },
  toast() {},
  toggleMobileSidebar() {},
  stopSelectedLiveScreen() {},
  stopAllWallLiveStreams() {},
  destroyCmisLeafletMap() {},
  renderCmisOverviewTab() {},
  renderCmisUnitsTab() {},
  renderCmisAssignTab() {},
  renderCmisMapTab() {},
  renderCmisAlertsTab() {},
  renderCmisCommandsTab() {},
  renderCmisUsersTab() {},
  renderCmisSecurityCenterTab() {},
  renderCmisSettingsTopPanel() {},
  renderSelectedDevice() {},
  renderAll() {},
  async refreshOverview() {},
  syncSelectedLiveScreenControlsUi() {},
  syncWallStreamControlsUi() {},
  findDeviceFast() { return null; },
  isPaluzzBox() { return false; },
  isDeviceNeedsSetup() { return false; },
  matchesShortIdOrText() { return true; },
  getDevShortId() { return '001'; },
  escHtml(s) { return String(s || ''); },
  fmtNumVi(n) { return String(n || 0); },
  cmisAgo() { return 'vừa xong'; },
  cmisStatusTag(k, l) { return String(l || k); },
  async api() { return { ok: true, totpEnabled: false, sessions: [] }; },
  openQuickSetupModal() {},
  openBulkExcelSetupModal() {},
  openClassifyModal() {},
  sendDeviceCommand() {},
  openBoxSystemResetModal() {},
  async openDangerConfirmModal() { return true; },
  buildBatchExecReportHtml() { return ''; },
  openCmisModal() {},
  closeCmisModal() {},
  openPersonalSecurityModal() {},
  jumpToFleetDevice() {}
};

const sandbox = {
  window: {
    location: { search: '?ui=v4' },
    __CMIS_CORE__: core,
    innerWidth: 1280,
    innerHeight: 800,
    matchMedia: () => ({ matches: true, addEventListener() {} }),
    addEventListener() {},
    dispatchEvent() {}
  },
  document: doc,
  URLSearchParams,
  CustomEvent: class { constructor(t) { this.type = t; } },
  localStorage: {
    getItem: (k) => (storage.has(k) ? storage.get(k) : null),
    setItem: (k, v) => storage.set(k, String(v)),
    removeItem: (k) => storage.delete(k)
  },
  setTimeout: (fn) => { fn(); return 1; },
  clearTimeout: () => {},
  console
};
vm.createContext(sandbox);
new vm.Script(js, { filename: 'cmis-ux.js' }).runInContext(sandbox);

const UX = sandbox.window.__CMIS_UX__;
const guide = UX.modules.guide;
assert(guide, 'Module 06 guide-theme did not register');

// Default theme MUST be 'light' on boot even when OS prefers-color-scheme: dark is true!
assert.strictEqual(guide.getThemeMode(), 'light', 'Default theme mode must be light');
assert.strictEqual(doc.documentElement.getAttribute('data-theme'), 'light', 'Default data-theme must be light');
assert.strictEqual(doc.documentElement.getAttribute('data-theme-mode'), 'light', 'Default data-theme-mode must be light');
assert.strictEqual(btnTheme.textContent, 'Nền: Sáng');

// Test Theme 3 modes: light -> dark -> auto (prefers-color-scheme: dark in mock)
assert.strictEqual(guide.setThemeMode('light'), 'light');
assert.strictEqual(doc.documentElement.getAttribute('data-theme'), 'light');
assert.strictEqual(metaTc.getAttribute('content'), '#f4f6fb');
assert.strictEqual(btnTheme.textContent, 'Nền: Sáng');

assert.strictEqual(guide.setThemeMode('dark'), 'dark');
assert.strictEqual(doc.documentElement.getAttribute('data-theme'), 'dark');
assert.strictEqual(metaTc.getAttribute('content'), '#090d16');
assert.strictEqual(btnTheme.textContent, 'Nền: Tối');

assert.strictEqual(guide.setThemeMode('auto'), 'dark');
assert.strictEqual(doc.documentElement.getAttribute('data-theme-mode'), 'auto');

// Test Guide Modal opens in 3-Tab Assistant mode with Live Health Advisor 1-click actions, 4 Goal Cards, 5 Tours & 10 Playbooks
guide.openGuide();
assert.strictEqual(gModal.hidden, false);
assert(doc.getElementById('uxGuideTabsBar'), 'Missing 3-tab Guide Assistant bar');
assert.strictEqual(doc.getElementById('uxGuidePaneNow').hidden, false, 'Tab 1 (now) must be active by default');
assert.strictEqual(doc.getElementById('uxGuidePaneTours').hidden, true);
assert.strictEqual(doc.getElementById('uxGuidePanePlaybooks').hidden, true);
assert(doc.getElementById('btnAdvGoUnits'), 'Missing 1-click Advisor action for empty schools');
assert(doc.getElementById('btnAdvGoA11y'), 'Missing 1-click Advisor action for missing accessibility');
assert(doc.getElementById('btnAdvGoAssign'), 'Missing 1-click Advisor action for unassigned box');
assert(doc.getElementById('btnAdvGoOffline'), 'Missing 1-click Advisor action for offline box');
assert(doc.getElementById('uxGuideGoalBox'), 'Missing 4 Goal Wizard cards');
assert(gCtx.innerHTML.includes('1 Box chưa bật Trợ năng TV'), 'Contextual guide must show live smart hint for missing accessibility');
assert(gCtx.innerHTML.includes('1 Box chưa gán phân hiệu'), 'Contextual guide must show live smart hint for unassigned box');
assert(gCtx.innerHTML.includes('1 Box đang mất tín hiệu'), 'Contextual guide must show live smart hint for offline box');
assert.strictEqual(Object.keys(guide.getContexts()).length, 14, 'Expected 14 contextual guides covering all 6 pillars & sub-tabs');
assert.strictEqual(Object.keys(guide.getTours()).length, 6, 'Expected 6 interactive v4.0.0 tours');
assert.strictEqual(guide.getPlaybooks().length, 11, 'Expected 11 categorized playbooks');
assert.strictEqual(gCount.textContent, '11/11 chuyên đề');

// Switch to Tab 3 (Playbooks & Checklist) and filter playbooks by category 'v4ux'
guide.setGuideTab('playbooks');
assert.strictEqual(doc.getElementById('uxGuidePanePlaybooks').hidden, false);
const v4CatBtn = doc.querySelector('#uxGuideCatBar [data-guide-cat="v4ux"]');
assert(v4CatBtn, 'Missing v4ux category button');
v4CatBtn.click();
assert.strictEqual(gCount.textContent, '3/11 chuyên đề');

// Test Checklist interaction & persistence
const ck1 = doc.querySelector('#uxGuideChecklistBody [data-ux-ck="ck_units"]');
assert(ck1, 'Missing checklist item ck_units');
ck1.checked = true;
ck1.dispatchChange();
assert.strictEqual(doc.getElementById('uxGuideChecklistBadge').textContent, '1/5');

// Step through ALL 5 Interactive Tours from start to finish & verify completed tour persistence
for (const tourId of Object.keys(guide.getTours())) {
  const totalSteps = guide.getTours()[tourId].length;
  guide.startTour(tourId);
  assert.strictEqual(tCard.hidden, false, `Tour ${tourId} did not open`);
  assert.strictEqual(tBadge.textContent, `Bước 1 / ${totalSteps}`);
  for (let s = 1; s < totalSteps; s++) {
    doc.getElementById('btnTourNext').click();
    assert.strictEqual(tBadge.textContent, `Bước ${s + 1} / ${totalSteps}`);
  }
  assert.strictEqual(doc.getElementById('uxTourProgressFill').style.width, '100%');
  doc.getElementById('btnTourNext').click(); // finish tour
  assert.strictEqual(tCard.hidden, true, `Tour ${tourId} did not close on final click`);
}
assert.strictEqual(Object.keys(guide.getCompletedTours()).length, 6, 'All 6 completed tours must persist');

// Verify compacted Bulk Bar, Compact Monitoring Bar & CSS virtualization markers
assert(js.includes('uxBulkMoreFold'), 'Missing compacted overflow fold in Contextual Bulk Bar');
assert(js.includes('btnUxMonToggleGeo') && js.includes('uxMonGeoRow'), 'Missing compacted Geo toggle in Unified Monitoring Bar');
assert(css.includes('content-visibility: auto'), 'Missing CSS content-visibility virtualization');

console.log('[PASS] 3/3 Runtime execution: 3-Tab Guide Assistant, Live 1-Click Advisor, 4 Goals, 6 Tours (+completed state), 11 Playbooks, Checklist & Compact UI verified (0 errors)');
console.log('\nALL 3/3 THEME, STEP COLORS & COMPLETE GUIDE (v4.0.0) VERIFICATIONS PASSED 100%!');
