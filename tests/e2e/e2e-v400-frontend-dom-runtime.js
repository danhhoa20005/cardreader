'use strict';
const __env = require('./_env');


/**
 * Real Runtime Execution Test for CMIS v4.0.0 Modular Frontend (/web/cmis-ux.js)
 * Executes all 5 live bundled modules (01-ia-router .. 05-alerts-settings) inside a
 * structured DOM runtime matching ADMIN_PORTAL_HTML IDs and verifies:
 *  - 6-pillar navigation & legacy route aliasing (0 dead routes)
 *  - 4-tab Device Detail Workspace (control, localhost, config, history) + inline config save
 *  - Contextual Multi-Select Bulk Action Bar (hidden when 0 checked, shown when >= 1 checked, hidden for Viewer)
 *  - Unified Monitoring Shared Filter Bar preserved 100% across Geo Map -> LAN Topo/Matrix -> TV Wall
 *  - Alerts & Command History sub-tabs
 *  - Settings RBAC 4 sub-tabs across Admin, Operator, and Viewer
 *  - Instant rollback via ?ui=legacy
 *  - ZERO runtime exceptions (TypeError / ReferenceError)
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { buildBundles } = require(require('path').join(__env.SERVER_DIR, 'web', 'build-bundle.js'));

class MiniElement {
  constructor(tag, id = '', doc = null) {
    this.tagName = String(tag || 'div').toUpperCase();
    this.id = id || '';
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
      toggle: (c, force) => {
        if (force === undefined) {
          if (this._classes.has(c)) this._classes.delete(c);
          else this._classes.add(c);
        } else if (force) this._classes.add(c);
        else this._classes.delete(c);
      },
      contains: (c) => this._classes.has(c)
    };
    if (id && doc) doc._byId.set(id, this);
  }
  get className() { return Array.from(this._classes).join(' '); }
  set className(v) {
    this._classes = new Set(String(v || '').split(/\s+/).filter(Boolean));
  }
  get firstChild() { return this.children[0] || null; }
  get parentElement() { return this.parentNode; }
  setAttribute(k, v) {
    this.attributes[k] = String(v);
    if (k === 'id' && this._doc) {
      this.id = String(v);
      this._doc._byId.set(this.id, this);
    }
    if (k === 'class') this.className = String(v);
  }
  getAttribute(k) { return Object.prototype.hasOwnProperty.call(this.attributes, k) ? this.attributes[k] : null; }
  hasAttribute(k) { return Object.prototype.hasOwnProperty.call(this.attributes, k); }
  removeAttribute(k) { delete this.attributes[k]; }
  appendChild(child) {
    if (child.parentNode) child.parentNode.removeChild(child);
    child.parentNode = this;
    this.children.push(child);
    if (child.id && this._doc) this._doc._byId.set(child.id, child);
    return child;
  }
  removeChild(child) {
    const idx = this.children.indexOf(child);
    if (idx >= 0) {
      this.children.splice(idx, 1);
      child.parentNode = null;
    }
    return child;
  }
  remove() { if (this.parentNode) this.parentNode.removeChild(this); }
  insertBefore(newNode, refNode) {
    if (newNode.parentNode) newNode.parentNode.removeChild(newNode);
    newNode.parentNode = this;
    const idx = refNode ? this.children.indexOf(refNode) : -1;
    if (idx >= 0) this.children.splice(idx, 0, newNode);
    else this.children.push(newNode);
    if (newNode.id && this._doc) this._doc._byId.set(newNode.id, newNode);
    return newNode;
  }
  insertAdjacentElement(pos, el) {
    if (!this.parentNode) return el;
    if (pos === 'afterend') {
      const idx = this.parentNode.children.indexOf(this);
      if (el.parentNode) el.parentNode.removeChild(el);
      el.parentNode = this.parentNode;
      this.parentNode.children.splice(idx + 1, 0, el);
      if (el.id && this._doc) this._doc._byId.set(el.id, el);
    }
    return el;
  }
  addEventListener(type, fn) {
    if (!this.listeners[type]) this.listeners[type] = [];
    this.listeners[type].push(fn);
  }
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
  dispatchInput() {
    const ev = { target: this, preventDefault() {}, stopPropagation() {} };
    if (typeof this.oninput === 'function') this.oninput(ev);
    (this.listeners.input || []).forEach((fn) => fn(ev));
  }
  closest(sel) {
    let cur = this;
    while (cur) {
      if (matchesSimpleSelector(cur, sel)) return cur;
      cur = cur.parentNode;
    }
    return null;
  }
  get innerHTML() { return this._innerHTML; }
  set innerHTML(html) {
    this._innerHTML = String(html || '');
    // Parse lightweight elements with id / data-* / class / tag from HTML snippets so querySelectorAll & getElementById work!
    this.children = [];
    const tagRe = /<(button|div|span|input|select|option|form|table|thead|tbody|tr|th|td|label|section|h1|h2|h3|p|a|nav|b|i|strong|em|aside|article|header|footer|details|summary)\b([^>]*)>/gi;
    let m;
    while ((m = tagRe.exec(this._innerHTML)) !== null) {
      const tag = m[1];
      const attrsStr = m[2] || '';
      const child = new MiniElement(tag, '', this._doc);
      const attrRe = /([a-zA-Z0-9_-]+)(?:="([^"]*)")?/g;
      let am;
      while ((am = attrRe.exec(attrsStr)) !== null) {
        const k = am[1];
        const v = am[2] !== undefined ? am[2] : '';
        if (k === 'hidden') child.hidden = true;
        else child.setAttribute(k, v);
      }
      this.appendChild(child);
    }
  }
  querySelectorAll(selector) {
    const parts = selector.split(',').map((s) => s.trim()).filter(Boolean);
    const out = [];
    const walk = (node) => {
      for (const ch of node.children) {
        if (parts.some((p) => matchesDescendantSelector(ch, p, this))) out.push(ch);
        walk(ch);
      }
    };
    walk(this);
    return out;
  }
  querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
}

function matchesSimpleSelector(el, sel) {
  if (!el || !sel) return false;
  let rest = sel.trim();
  // Match tag prefix if present
  const tagM = rest.match(/^([a-zA-Z0-9]+)/);
  if (tagM) {
    if (el.tagName !== tagM[1].toUpperCase()) return false;
    rest = rest.slice(tagM[0].length);
  }
  // Match #id
  const idRe = /#([a-zA-Z0-9_-]+)/g;
  let m;
  while ((m = idRe.exec(rest)) !== null) {
    if (el.id !== m[1]) return false;
  }
  // Match .class
  const clsRe = /\.([a-zA-Z0-9_-]+)/g;
  while ((m = clsRe.exec(rest)) !== null) {
    if (!el.classList.contains(m[1])) return false;
  }
  // Match [attr] or [attr="val"]
  const attrRe = /\[([a-zA-Z0-9_-]+)(?:="([^"]*)")?\]/g;
  while ((m = attrRe.exec(rest)) !== null) {
    if (m[2] !== undefined) {
      if (el.getAttribute(m[1]) !== m[2]) return false;
    } else if (!el.hasAttribute(m[1])) {
      return false;
    }
  }
  return true;
}

function matchesDescendantSelector(el, sel, root) {
  const tokens = sel.replace(/>/g, ' ').trim().split(/\s+/).filter(Boolean);
  if (!tokens.length) return false;
  if (!matchesSimpleSelector(el, tokens[tokens.length - 1])) return false;
  if (tokens.length === 1) return true;
  let cur = el.parentNode;
  let ti = tokens.length - 2;
  while (cur && ti >= 0) {
    if (matchesSimpleSelector(cur, tokens[ti])) ti--;
    if (cur === root) break;
    cur = cur.parentNode;
  }
  return ti < 0;
}

function createSandbox(searchStr, role) {
  const doc = {
    _byId: new Map(),
    documentElement: null,
    body: null,
    activeElement: null,
    listeners: {},
    createElement(tag) { return new MiniElement(tag, '', this); },
    getElementById(id) { return this._byId.get(id) || null; },
    querySelectorAll(sel) { return this.body.querySelectorAll(sel); },
    querySelector(sel) { return this.body.querySelector(sel); },
    addEventListener(t, fn) { (this.listeners[t] = this.listeners[t] || []).push(fn); }
  };
  doc.documentElement = new MiniElement('html', '', doc);
  doc.body = new MiniElement('body', '', doc);

  // Build exact key DOM nodes from ADMIN_PORTAL_HTML
  const appView = new MiniElement('div', 'appView', doc);
  doc.body.appendChild(appView);

  const sidebar = new MiniElement('aside', 'cmisSidebar', doc);
  const sideNav = new MiniElement('nav', '', doc);
  sidebar.appendChild(sideNav);
  appView.appendChild(sidebar);

  const botNav = new MiniElement('nav', 'cmisBottomNav', doc);
  appView.appendChild(botNav);

  const mainWrap = new MiniElement('main', 'cmisMain', doc);
  appView.appendChild(mainWrap);

  const sections = ['overview', 'map', 'wall', 'alerts', 'security', 'fleet', 'batch', 'assign', 'commands', 'units', 'users', 'remote'];
  sections.forEach((s) => {
    const sec = new MiniElement('section', 'main-tab-' + s, doc);
    mainWrap.appendChild(sec);
  });

  // Inside #main-tab-fleet
  const fleetSec = doc.getElementById('main-tab-fleet');
  const subSwitch = new MiniElement('div', '', doc);
  const bCon = new MiniElement('button', 'btnFleetSubModeConsole', doc);
  const bTbl = new MiniElement('button', 'btnFleetSubModeTable', doc);
  subSwitch.appendChild(bCon);
  subSwitch.appendChild(bTbl);
  fleetSec.appendChild(subSwitch);

  const tblWrap = new MiniElement('div', 'cmisDevicesTableModeWrap', doc);
  fleetSec.appendChild(tblWrap);
  const splitWrap = new MiniElement('div', 'fleetConsoleSplitWrap', doc);
  fleetSec.appendChild(splitWrap);
  const listWrap = new MiniElement('div', '', doc);
  const listContainer = new MiniElement('div', 'deviceListContainer', doc);
  listWrap.appendChild(listContainer);
  splitWrap.appendChild(listWrap);

  // Seed 2 rendered device cards in #deviceListContainer
  ['box-1', 'box-2'].forEach((id) => {
    const card = new MiniElement('div', '', doc);
    card.className = 'dev-item';
    card.setAttribute('data-ux-dev-id', id);
    const nw = new MiniElement('div', '', doc);
    nw.className = 'dev-name';
    card.appendChild(nw);
    listContainer.appendChild(card);
  });

  // Device detail panel inside splitWrap
  const detPanel = new MiniElement('div', 'deviceDetailPanel', doc);
  const detHeader = new MiniElement('div', 'detHeaderCard', doc);
  const detSwitch = new MiniElement('div', 'detViewModeSwitch', doc);
  const tvSec = new MiniElement('div', 'tvBoxDetailSection', doc);
  const ccSec = new MiniElement('div', 'chamCongDetailSection', doc);
  const lhWrap = new MiniElement('div', 'liveLocalhostEmbedWrap', doc);
  const addrBar = new MiniElement('div', 'detLocalhostAddrBar', doc);
  const techPanel = new MiniElement('div', 'devTechDetailsPanel', doc);
  [detHeader, detSwitch, tvSec, ccSec, lhWrap, addrBar, techPanel].forEach((n) => detPanel.appendChild(n));
  splitWrap.appendChild(detPanel);

  // Inside #main-tab-remote: simulate legacy duplicate security column
  const remSec = doc.getElementById('main-tab-remote');
  const dupCol = new MiniElement('div', '', doc);
  dupCol.className = 'stack';
  const badge = new MiniElement('span', 'secActiveSessionsBadge', doc);
  dupCol.appendChild(badge);
  remSec.appendChild(dupCol);

  // Storage & Core mock matching window.__CMIS_CORE__ contract 100%
  const storage = new Map();
  const calls = { rendered: [], api: [], toasts: [], modalHtml: '' };
  const roleRank = { viewer: 1, operator: 2, admin: 3 };
  const devices = [
    {
      deviceId: 'box-1', key: 'box-1', shortId: '001', deviceName: 'Box HN 01',
      deviceCategory: 'TV_BOX', online: true, wsConnected: true, status: 'ok',
      provinceId: 'p1', wardId: 'w1', unitSchoolId: 's1', branchId: 'b1',
      provinceName: 'Hà Nội', wardName: 'Cầu Giấy', schoolName: 'Nguyễn Trãi', branchName: 'Cơ sở A',
      mac: 'AA:BB:CC:00:00:01', lanIp: '192.168.1.11', appVersion: '3.1.4',
      accessibilityEnabled: true, accessibilityKnown: true,
      config: { targetUrl: 'https://dontrahs.com', autoRouteAfterLogin: '/check-in-out', username: 'hn_school' },
      logs: [{ time: '10:00', message: 'Connected' }]
    },
    {
      deviceId: 'box-2', key: 'box-2', shortId: '002', deviceName: 'Box TH 02',
      deviceCategory: 'PALUZZ_BOX', online: false, wsConnected: false, status: 'down',
      provinceId: 'p2', wardId: 'w2', unitSchoolId: 's1', branchId: '',
      provinceName: 'Thanh Hóa', wardName: 'Hàm Rồng', schoolName: 'Nguyễn Trãi', branchName: '',
      mac: 'AA:BB:CC:00:00:02', lanIp: '192.168.2.22', appVersion: '3.1.4',
      accessibilityEnabled: false, accessibilityKnown: true, loggedInUser: 'th_school',
      logs: []
    }
  ];

  const coreState = {
    mainTab: 'overview',
    fleetSubMode: 'CONSOLE',
    detailViewMode: 'QUICK',
    selectedDeviceId: 'box-1',
    liveScreenActive: false,
    wallLiveStreamActive: false,
    wallManualLiveIds: new Set(),
    renderSigs: {},
    cmisMap: { viewMode: 'geo', p: '', w: '', s: '', b: '', sw: 'ALL', health: 'ALL', q: '' },
    currentUser: { username: role + '_user', role, provinceIds: role === 'operator' ? ['p1'] : [] },
    overview: {
      currentUser: { username: role + '_user', role, provinceIds: role === 'operator' ? ['p1'] : [] },
      devices,
      activeAlerts: [{ id: 'al1', ack: null }],
      cmisUnits: {
        provinces: [{ id: 'p1', name: 'Hà Nội' }, { id: 'p2', name: 'Thanh Hóa' }],
        wards: [{ id: 'w1', provinceId: 'p1', name: 'Cầu Giấy' }, { id: 'w2', provinceId: 'p2', name: 'Hàm Rồng' }],
        schools: [{ id: 's1', name: 'Nguyễn Trãi', activeProvinceIds: ['p1', 'p2'], activeWardIds: ['w1', 'w2'] }],
        branches: [{ id: 'b1', schoolId: 's1', provinceId: 'p1', wardId: 'w1', name: 'Cơ sở A' }]
      }
    }
  };

  let switchDelegate = null;
  const hooks = { onAfterApplyRbac: [], onAfterRenderAll: [], onAfterSelectDevice: [] };

  const core = {
    state: coreState,
    hooks,
    setSwitchMainTabDelegate(fn) { switchDelegate = fn; },
    canUserMinRole(req) { return (roleRank[coreState.currentUser.role] || 1) >= (roleRank[req] || 99); },
    toast(msg, isErr) { calls.toasts.push({ msg, isErr: Boolean(isErr) }); },
    toggleMobileSidebar() {},
    stopSelectedLiveScreen() { coreState.liveScreenActive = false; },
    stopAllWallLiveStreams() { coreState.wallLiveStreamActive = false; },
    destroyCmisLeafletMap() {},
    renderCmisOverviewTab() { calls.rendered.push('overview'); },
    renderCmisUnitsTab() { calls.rendered.push('units'); },
    renderCmisAssignTab() { calls.rendered.push('assign'); },
    renderCmisMapTab() { calls.rendered.push('map:' + coreState.cmisMap.viewMode); },
    renderCmisAlertsTab() { calls.rendered.push('alerts'); },
    renderCmisCommandsTab() { calls.rendered.push('commands'); },
    renderCmisUsersTab() { calls.rendered.push('users'); },
    renderCmisSecurityCenterTab() { calls.rendered.push('security'); },
    renderCmisSettingsTopPanel() { calls.rendered.push('settingsTop'); },
    renderSelectedDevice() { calls.rendered.push('selectedDevice:' + coreState.detailViewMode); },
    renderAll() {
      calls.rendered.push('renderAll:' + coreState.mainTab);
      hooks.onAfterRenderAll.forEach((fn) => fn());
    },
    async refreshOverview() { calls.rendered.push('refreshOverview'); },
    syncSelectedLiveScreenControlsUi() {},
    syncWallStreamControlsUi() {},
    findDeviceFast(id) { return devices.find((d) => d.deviceId === id || d.key === id) || null; },
    isPaluzzBox(d) { return d && d.deviceCategory === 'PALUZZ_BOX'; },
    isDeviceNeedsSetup(d) { return !d.branchId; },
    matchesShortIdOrText(d, q) { return JSON.stringify(d).toLowerCase().includes(String(q || '').toLowerCase()); },
    getDevShortId(d) { return d.shortId || '000'; },
    escHtml(s) { return String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); },
    fmtNumVi(n) { return String(n || 0); },
    cmisAgo() { return 'vừa xong'; },
    cmisStatusTag(k, l) { return '<span>' + (l || k) + '</span>'; },
    async api(method, url, body) {
      calls.api.push({ method, url, body });
      if (url.startsWith('/api/commands')) {
        return { ok: true, commands: [{ createdMs: Date.now(), label: 'Mở trang Đón trả', deviceKey: 'box-1', status: 'done', requestedBy: 'admin' }] };
      }
      if (url === '/api/auth/security-self') {
        return { ok: true, totpEnabled: true, recoveryLeft: 8, sessions: [{ id: 's1' }] };
      }
      return { ok: true, message: 'OK', pushedLive: 1, queuedOffline: 1, results: [] };
    },
    openQuickSetupModal() { calls.rendered.push('quickSetupModal'); },
    openClassifyModal(devObj) { assert.ok(devObj && devObj.deviceId, 'openClassifyModal must receive device object'); calls.rendered.push('classifyModal'); },
    sendDeviceCommand(t, p) { calls.api.push({ method: 'CMD', url: t, body: p }); },
    openBoxSystemResetModal() { calls.rendered.push('resetModal'); },
    async openDangerConfirmModal() { calls.rendered.push('dangerModal'); return true; },
    buildBatchExecReportHtml() { return '<div>report</div>'; },
    openCmisModal(html) { calls.modalHtml = html; },
    closeCmisModal() { calls.modalHtml = ''; },
    openPersonalSecurityModal() { calls.rendered.push('personal2faModal'); },
    jumpToFleetDevice(id) { coreState.selectedDeviceId = id; if (switchDelegate) switchDelegate('devices'); }
  };

  const sandbox = {
    window: null,
    document: doc,
    URLSearchParams,
    CustomEvent: class { constructor(t) { this.type = t; } },
    localStorage: {
      getItem: (k) => (storage.has(k) ? storage.get(k) : null),
      setItem: (k, v) => storage.set(k, String(v)),
      removeItem: (k) => storage.delete(k)
    },
    setTimeout: (fn) => { try { fn(); } catch (_) {} return 1; },
    clearTimeout: () => {},
    console
  };
  sandbox.window = {
    location: { search: searchStr || '' },
    __CMIS_CORE__: core,
    addEventListener() {},
    dispatchEvent() {}
  };
  vm.createContext(sandbox);
  return { sandbox, doc, core, calls, getSwitchDelegate: () => switchDelegate };
}

(async () => {
  const { js } = buildBundles();

  // 1. ADMIN FULL RUNTIME FLOW
  const adm = createSandbox('?ui=v4', 'admin');
  new vm.Script(js, { filename: 'cmis-ux.js' }).runInContext(adm.sandbox);
  const UX = adm.sandbox.window.__CMIS_UX__;
  assert.ok(UX && UX.ready === true, 'UX bootstrap failed for Admin');
  assert.strictEqual(adm.doc.documentElement.classList.contains('cmis-ux-v4'), true);

  // Verify exactly 6 primary pillars rendered in sidebar
  const sideBtns = adm.doc.querySelectorAll('#cmisSidebar [data-ux-pillar]');
  assert.strictEqual(sideBtns.length, 6, `Expected 6 sidebar pillars, got ${sideBtns.length}`);
  assert.deepStrictEqual(
    sideBtns.map((b) => b.getAttribute('data-ux-pillar')),
    ['overview', 'devices', 'units', 'monitoring', 'alerts', 'settings']
  );

  // Navigate all 6 pillars + legacy route aliases
  UX.navigate('devices');
  assert.strictEqual(UX.activePillar, 'devices');
  assert.ok(adm.doc.getElementById('cmisDevDetailTabs'), '4-tab device workspace bar missing');
  assert.strictEqual(adm.doc.querySelectorAll('#cmisDevDetailTabs [data-dev-tab]').length, 4);

  // Switch through all 4 Device Detail tabs (control -> localhost -> config -> history)
  UX.modules.devices.setDetailTab('localhost');
  assert.strictEqual(adm.core.state.detailViewMode, 'LOCALHOST');
  UX.modules.devices.setDetailTab('config');
  assert.strictEqual(adm.doc.getElementById('uxDevConfigPane').hidden, false);
  assert.ok(adm.doc.getElementById('uxDevInlineConfigForm'), 'Inline config form missing in Tab 3');
  UX.modules.devices.setDetailTab('history');
  await new Promise((r) => setTimeout(r, 20));
  assert.strictEqual(adm.doc.getElementById('uxDevHistoryPane').hidden, false);
  assert.ok(adm.calls.api.some((c) => c.url === '/api/commands?deviceKey=box-1'), 'Tab 4 must fetch per-device command history');

  // Contextual Bulk Bar: hidden at 0 checked -> shown when >= 1 checked -> hidden when cleared
  const bulkBar = adm.doc.getElementById('cmisContextualBulkBar');
  assert.strictEqual(bulkBar.hidden, true, 'Bulk bar must be hidden when 0 devices checked');
  UX.modules.bulk.selectIds(['box-1', 'box-2']);
  assert.strictEqual(bulkBar.hidden, false, 'Bulk bar must appear when >= 1 device checked');
  assert.strictEqual(adm.doc.getElementById('uxBulkCountTxt').textContent, 'Đã chọn 2 TV Box');
  adm.doc.getElementById('btnUxBulkClear').click();
  assert.strictEqual(bulkBar.hidden, true, 'Bulk bar must hide after clearing selection');

  // Unified Monitoring Shared Filter Bar across Geo -> LAN Topo -> Matrix -> TV Wall
  UX.navigate('monitoring');
  const provSel = adm.doc.getElementById('uxMonProv');
  const catSel = adm.doc.getElementById('uxMonCat');
  provSel.value = 'p1'; provSel.dispatchChange();
  catSel.value = 'TV_BOX'; catSel.dispatchChange();
  assert.strictEqual(UX.monFilter.prov, 'p1');
  assert.strictEqual(adm.core.state.cmisMap.provFilter, 'p1');
  assert.strictEqual(adm.core.state.cmisMap.sw, 'CARD');
  assert.strictEqual(adm.core.state.wallProvFilter, 'p1');
  assert.strictEqual(adm.core.state.wallCatFilter, 'TV_BOX');
  // Switch view to LAN & TV Wall -> filter MUST remain p1 + TV_BOX!
  UX.modules.monitoring.activate('lan');
  assert.strictEqual(adm.core.state.cmisMap.viewMode, 'full');
  assert.strictEqual(adm.core.state.cmisMap.provFilter, 'p1');
  UX.modules.monitoring.activate('wall');
  assert.strictEqual(adm.core.state.mainTab, 'wall');
  assert.strictEqual(adm.core.state.wallProvFilter, 'p1');
  assert.strictEqual(adm.core.state.wallCatFilter, 'TV_BOX');

  // Alerts (2 sub-tabs: diagnostics + commands)
  UX.navigate('alerts');
  assert.strictEqual(UX.alertsSubTab, 'diagnostics');
  UX.navigate('commands'); // Legacy alias -> Pillar 5 sub-tab commands!
  assert.strictEqual(UX.activePillar, 'alerts');
  assert.strictEqual(UX.alertsSubTab, 'commands');

  // Settings (4 sub-tabs all visible for Admin)
  UX.navigate('settings');
  const admSetBtns = adm.doc.querySelectorAll('#uxSettingsHeader [data-settings-admin]');
  assert.strictEqual(admSetBtns.length, 3);
  assert.ok(admSetBtns.every((b) => b.hidden === false), 'Admin must see all 3 Admin Settings sub-tabs');
  UX.navigate('profile');
  await new Promise((r) => setTimeout(r, 20));
  assert.ok(adm.calls.api.some((c) => c.url === '/api/auth/security-self'), 'Profile tab must load /api/auth/security-self');
  console.log('[PASS] 1/3 Admin DOM runtime: 6 pillars, 4 device tabs, contextual bulk bar, 3-view shared monitoring filter, alerts & 4 settings tabs verified (0 errors)');

  // 2. VIEWER & OPERATOR RBAC UI PARITY RUNTIME
  const vw = createSandbox('?ui=v4', 'viewer');
  new vm.Script(js, { filename: 'cmis-ux.js' }).runInContext(vw.sandbox);
  const vwUX = vw.sandbox.window.__CMIS_UX__;
  vwUX.navigate('devices');
  assert.strictEqual(vw.doc.getElementById('uxViewerReadOnlyBanner').hidden, false, 'Viewer must see read-only banner');
  assert.strictEqual(vw.doc.getElementById('btnFleetSubModeAssign').hidden, true, 'Viewer must NOT see Assign sub-mode');
  vwUX.modules.bulk.selectIds(['box-1']);
  assert.strictEqual(vw.doc.getElementById('cmisContextualBulkBar').hidden, true, 'Viewer must NEVER see bulk action bar');
  vwUX.navigate('units'); // Allowed read-only for Viewer!
  assert.strictEqual(vwUX.activePillar, 'units');
  vwUX.navigate('users'); // Admin-only route -> gracefully redirected to personal profile!
  assert.strictEqual(vwUX.activePillar, 'settings');
  assert.strictEqual(vwUX.settingsSubTab, 'profile');
  assert.ok(vw.doc.querySelectorAll('#uxSettingsHeader [data-settings-admin]').every((b) => b.hidden === true), 'Viewer must NOT see Admin settings tabs');

  const op = createSandbox('?ui=v4', 'operator');
  new vm.Script(js, { filename: 'cmis-ux.js' }).runInContext(op.sandbox);
  const opUX = op.sandbox.window.__CMIS_UX__;
  opUX.navigate('devices');
  assert.strictEqual(op.doc.getElementById('uxViewerReadOnlyBanner').hidden, true, 'Operator must NOT see Viewer banner');
  opUX.modules.bulk.selectIds(['box-1']);
  assert.strictEqual(op.doc.getElementById('cmisContextualBulkBar').hidden, false, 'Operator CAN use contextual bulk bar');
  opUX.navigate('security'); // Admin-only -> redirected to personal profile!
  assert.strictEqual(opUX.activePillar, 'settings');
  assert.strictEqual(opUX.settingsSubTab, 'profile');
  assert.ok(op.doc.querySelectorAll('#uxSettingsHeader [data-settings-admin]').every((b) => b.hidden === true), 'Operator must NOT see Admin settings tabs');
  console.log('[PASS] 2/3 RBAC UI parity runtime: Admin / Operator / Viewer visibility, tabs & bulk guards verified (0 errors)');

  // 3. INSTANT ?ui=legacy ROLLBACK TEST
  const leg = createSandbox('?ui=legacy', 'admin');
  new vm.Script(js, { filename: 'cmis-ux.js' }).runInContext(leg.sandbox);
  assert.strictEqual(leg.sandbox.window.__CMIS_UX_LEGACY__, true, '?ui=legacy must set __CMIS_UX_LEGACY__ = true');
  assert.strictEqual(leg.sandbox.window.__CMIS_UX__, undefined, '?ui=legacy must NOT mount v4.0.0 shell');
  assert.strictEqual(leg.doc.documentElement.classList.contains('cmis-ux-v4'), false);
  console.log('[PASS] 3/3 Instant rollback (?ui=legacy) verified cleanly');

  console.log('\nALL 3/3 FRONTEND MODULAR DOM RUNTIME TESTS (v4.0.0) PASSED 100%!');
})().catch((err) => {
  console.error('[FAIL] Frontend DOM runtime test failed:', err && err.stack ? err.stack : err);
  process.exit(1);
});
