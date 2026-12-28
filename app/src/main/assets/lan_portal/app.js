/**
 * Giao diện Web Điều Khiển TV Box Từ Xa qua mạng LAN (http://dontra.local:8686)
 * Thiết kế trực quan, dễ dùng, dễ hiểu cho nhà trường • 100% hoạt động nội bộ kể cả khi mất Internet.
 */
(function () {
  'use strict';

  const DEFAULT_PORT = 8686;
  const DEFAULT_DOMAIN = 'https://dontrahs.com';
  const THEME_KEY = 'cr_central_theme';
  const LEGACY_THEME_KEY = 'cr_simple_theme';
  const PIN_STORE_KEY = 'cr_simple_pins';
  if (window.__CENTRAL_PROXY_BOX__ || window.__CENTRAL_EMBEDDED_BOX__) {
    document.documentElement.classList.add('is-central-proxy');
  }

  const DOMAIN_PROFILES = {
    'https://dontrahs.com': {
      shortName: 'Đón Trả',
      hostLabel: 'dontrahs.com',
      openButtonLabel: 'Mở màn hình Đón Trả',
      cardTitle: 'Chọn Trang Hiển Thị — Đón Trả (dontrahs.com)',
      routes: [
        { path: '/check-in-out', label: 'Quẹt thẻ Đón / Trả', desc: 'Màn hình chính chờ học sinh quẹt thẻ ở cổng', main: true },
        { path: '/tin-hieu-toan-truong', label: 'Tín hiệu toàn trường', desc: 'Bảng hiển thị trực tiếp học sinh toàn trường', main: false },
        { path: '/tin-hieu-don-tra', label: 'Tín hiệu đón trả', desc: 'Theo dõi thông báo đón trả theo lớp', main: false },
        { path: '/danh-sach-don-tra', label: 'Danh sách đón trả', desc: 'Danh sách học sinh đã quẹt thẻ hôm nay', main: false },
        { path: '/trang-thai-don-tra', label: 'Trạng thái đón trả', desc: 'Tổng hợp sĩ số đã đến / đã về', main: false },
        { path: '/', label: 'Trang chủ', desc: 'Giao diện trang chủ gốc của hệ thống', main: false }
      ]
    },
    'https://diemdanhhs.com': {
      shortName: 'Điểm Danh',
      hostLabel: 'diemdanhhs.com',
      openButtonLabel: 'Mở màn hình Điểm Danh',
      cardTitle: 'Chọn Trang Hiển Thị — Điểm Danh (diemdanhhs.com)',
      routes: [
        { path: '/check-in-out', label: 'Quẹt thẻ Điểm danh', desc: 'Màn hình chính chờ học sinh quẹt thẻ ở cổng', main: true },
        { path: '/tin-hieu-toan-truong', label: 'Tín hiệu toàn trường', desc: 'Bảng hiển thị trực tiếp học sinh toàn trường', main: false },
        { path: '/tin-hieu-diem-danh', label: 'Tín hiệu điểm danh', desc: 'Theo dõi tín hiệu điểm danh theo lớp', main: false },
        { path: '/danh-sach-diem-danh', label: 'Danh sách điểm danh', desc: 'Danh sách học sinh đã điểm danh hôm nay', main: false },
        { path: '/trang-thai-diem-danh', label: 'Trạng thái điểm danh', desc: 'Tổng hợp sĩ số có mặt / vắng', main: false },
        { path: '/', label: 'Trang chủ', desc: 'Giao diện trang chủ gốc của hệ thống', main: false }
      ]
    },
    'https://paluzz.com': {
      shortName: 'PALUZZ',
      hostLabel: 'paluzz.com',
      openButtonLabel: 'Mở màn hình PALUZZ',
      cardTitle: 'Chọn Trang Hiển Thị — PALUZZ (paluzz.com)',
      routes: [
        { path: '/check-in-out', label: 'Quẹt thẻ PALUZZ', desc: 'Màn hình chính chờ quẹt thẻ điểm danh', main: true },
        { path: '/tin-hieu-toan-don-vi', label: 'Tín hiệu toàn đơn vị', desc: 'Bảng hiển thị trực tiếp toàn trường / đơn vị', main: false },
        { path: '/tin-hieu-diem-danh', label: 'Tín hiệu điểm danh', desc: 'Theo dõi tín hiệu điểm danh theo lớp / nhóm', main: false },
        { path: '/danh-sach-diem-danh', label: 'Danh sách điểm danh', desc: 'Danh sách đã quẹt thẻ trong ngày', main: false },
        { path: '/trang-thai-diem-danh', label: 'Trạng thái điểm danh', desc: 'Tổng hợp trạng thái chuyên cần', main: false },
        { path: '/', label: 'Trang chủ', desc: 'Giao diện trang chủ gốc PALUZZ', main: false }
      ]
    }
  };

  const state = {
    activeTab: 'control',
    showTechDetails: false,
    selfDeviceId: '',
    selectedPeerKey: '',
    peers: [],
    lanGroupFilter: 'ALL',
    lanTreeMode: 'HOST_SOFTWARE',
    collapsedTreeNodes: {},
    lanPeerSearch: '',
    checkedPeerTargets: {},
    hasInitializedPeerChecks: false,
    isScanningPeers: false,
    pinsByDevice: loadStoredPins(),
    pendingRetryAfterPin: null,
    isFetchingStatus: false,
    isFetchingPeers: false,
    isFetchingScreen: false,
    lastScreenshotUrl: '',
    isSettingsDirty: false,
    isOtaRepoDirty: false,
    currentConfig: null,
    currentUpdate: null,
    currentStatus: null,
    pendingQueryDevice: '',
    lastLogSignature: '',
    lastPeersSignature: '',
    ws: null,
    wsConnected: false,
    wsReqSeq: 1,
    wsPendingReqs: {},
    pollTimer: null,
    screenTimer: null
  };

  function $(id) {
    return document.getElementById(id);
  }

  function detectDomainPreset(rawUrl) {
    const lower = String(rawUrl || '').trim().toLowerCase();
    if (!lower || lower.indexOf('dontrahs.com') >= 0) return 'https://dontrahs.com';
    if (lower.indexOf('diemdanhhs.com') >= 0) return 'https://diemdanhhs.com';
    if (lower.indexOf('paluzz.com') >= 0) return 'https://paluzz.com';
    return 'custom';
  }

  function getActiveDomainProfile(targetUrl) {
    const key = detectDomainPreset(targetUrl);
    return DOMAIN_PROFILES[key] || DOMAIN_PROFILES[DEFAULT_DOMAIN];
  }

  function loadStoredPins() {
    try {
      const raw = sessionStorage.getItem(PIN_STORE_KEY);
      return raw ? JSON.parse(raw) : {};
    } catch (_) {
      return {};
    }
  }

  function saveStoredPins() {
    try {
      sessionStorage.setItem(PIN_STORE_KEY, JSON.stringify(state.pinsByDevice));
    } catch (_) {}
  }

  function activeDevicePinKey() {
    return state.selectedPeerKey || state.selfDeviceId || 'self';
  }

  function getActivePin() {
    return state.pinsByDevice[activeDevicePinKey()] || '';
  }

  function setActivePin(pin) {
    const key = activeDevicePinKey();
    if (pin) {
      state.pinsByDevice[key] = pin;
    } else {
      delete state.pinsByDevice[key];
    }
    saveStoredPins();
  }

  function showToast(message, isError) {
    const box = $('toastBox');
    if (!box || !message) return;
    const item = document.createElement('div');
    item.className = 'toast ' + (isError ? 'is-err' : 'is-ok');
    item.textContent = message;
    box.appendChild(item);
    setTimeout(function () {
      if (item.parentNode) item.parentNode.removeChild(item);
    }, 3400);
  }

  let _lanDangerResolver = null;
  function closeLanDangerConfirm(accepted) {
    const ov = $('lanDangerModal');
    if (ov) ov.hidden = true;
    const fn = _lanDangerResolver;
    _lanDangerResolver = null;
    if (fn) fn(!!accepted);
  }

  function openLanDangerConfirm(opts) {
    return new Promise(function (resolve) {
      const ov = $('lanDangerModal');
      if (!ov) { resolve(false); return; }
      if (_lanDangerResolver) closeLanDangerConfirm(false);
      _lanDangerResolver = resolve;
      const o = opts || {};
      $('lanDangerTitle').textContent = o.title || 'Xác nhận thao tác nguy hiểm';
      const tgtEl = $('lanDangerTarget');
      if (o.targetLabel) {
        tgtEl.textContent = 'Thiết bị: ' + o.targetLabel;
        tgtEl.hidden = false;
      } else {
        tgtEl.hidden = true;
      }
      const listEl = $('lanDangerList');
      listEl.textContent = '';
      const conseqs = Array.isArray(o.consequences) && o.consequences.length
        ? o.consequences
        : ['Thao tác này ảnh hưởng trực tiếp tới phiên vận hành của TV Box.'];
      conseqs.forEach(function (txt) {
        const li = document.createElement('li');
        li.textContent = txt;
        listEl.appendChild(li);
      });

      const goBtn = $('btnLanDangerGo');
      goBtn.textContent = o.confirmLabel || 'Xác nhận thực hiện';
      goBtn.disabled = true;

      const checksWrap = $('lanDangerChecks');
      checksWrap.textContent = '';
      const checks = Array.isArray(o.checks) && o.checks.length
        ? o.checks
        : ['Tôi đã kiểm tra kỹ và xác nhận thực hiện thao tác nguy hiểm này.'];
      const inputs = [];
      function syncGoState() {
        inputs.forEach(function (inp) {
          const row = inp.parentNode;
          if (row && row.classList) row.classList.toggle('is-checked', inp.checked);
        });
        goBtn.disabled = !inputs.length || !inputs.every(function (inp) { return inp.checked; });
      }
      checks.forEach(function (chkText) {
        const lbl = document.createElement('label');
        lbl.className = 'danger-check-row';
        const inp = document.createElement('input');
        inp.type = 'checkbox';
        inp.addEventListener('change', syncGoState);
        const sp = document.createElement('span');
        sp.textContent = chkText;
        lbl.appendChild(inp);
        lbl.appendChild(sp);
        checksWrap.appendChild(lbl);
        inputs.push(inp);
      });

      const cancelBtn = $('btnLanDangerCancel');
      cancelBtn.onclick = function () { closeLanDangerConfirm(false); };
      goBtn.onclick = function () { if (!goBtn.disabled) closeLanDangerConfirm(true); };
      ov.onclick = function (ev) { if (ev.target === ov) closeLanDangerConfirm(false); };
      ov.hidden = false;
      setTimeout(function () { cancelBtn.focus(); }, 30);
    });
  }

  async function withButtonBusy(buttonEl, busyText, asyncTask) {
    if (!buttonEl) return asyncTask();
    const originalDisabled = buttonEl.disabled;
    const textTarget = buttonEl.querySelector('span:last-child') || buttonEl;
    const originalText = textTarget.textContent;
    buttonEl.disabled = true;
    if (busyText) textTarget.textContent = busyText;
    try {
      return await asyncTask();
    } finally {
      buttonEl.disabled = originalDisabled;
      if (busyText) textTarget.textContent = originalText;
    }
  }

  // =========================================================================
  // Giao diện Sáng / Tối & Chuyển Ngăn (Tab)
  // =========================================================================

  function applyTheme(theme) {
    const clean = theme === 'dark' ? 'dark' : 'light';
    document.documentElement.setAttribute('data-theme', clean);
    const label = $('themeLabel');
    if (label) label.textContent = clean === 'dark' ? 'Nền sáng' : 'Nền tối';
    const meta = $('metaThemeColor');
    if (meta) meta.setAttribute('content', clean === 'dark' ? '#070D19' : '#F3F6FB');
    try {
      localStorage.setItem(THEME_KEY, clean);
      localStorage.setItem(LEGACY_THEME_KEY, clean);
    } catch (_) {}
  }

  function isLanReducedMotion() {
    try {
      return Boolean(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
    } catch (_) {
      return false;
    }
  }

  function triggerLanProgressSweep() {
    if (isLanReducedMotion() || !document.body) return;
    let bar = $('lanTopProgressBar');
    if (!bar) {
      bar = document.createElement('div');
      bar.id = 'lanTopProgressBar';
      bar.setAttribute('aria-hidden', 'true');
      document.body.appendChild(bar);
    }
    bar.classList.remove('is-running');
    void bar.offsetWidth;
    bar.classList.add('is-running');
    clearTimeout(bar._lanProgTimer);
    bar._lanProgTimer = setTimeout(function () {
      if (bar && bar.classList) bar.classList.remove('is-running');
    }, 470);
  }

  function stampLanCardsCascade(scopeEl) {
    if (isLanReducedMotion()) return;
    const root = scopeEl || document;
    const cards = root.querySelectorAll('.lan-step-card, .route-btn, .seg-btn, .version-compare, .panel');
    let idx = 0;
    for (let i = 0; i < cards.length && idx < 12; i++) {
      const c = cards[i];
      if (!c || c.hidden || c.offsetParent === null) continue;
      c.style.setProperty('--stagger-idx', String(idx));
      c.classList.remove('is-stagger-card');
      void c.offsetWidth;
      c.classList.add('is-stagger-card');
      idx++;
    }
  }

  function switchTab(tabName) {
    state.activeTab = tabName;
    const buttons = document.querySelectorAll('.nav-tab');
    for (let i = 0; i < buttons.length; i++) {
      const btn = buttons[i];
      const active = btn.getAttribute('data-tab') === tabName;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-selected', active ? 'true' : 'false');
    }
    const map = {
      control: $('tab-control'),
      settings: $('tab-settings'),
      system: $('tab-system')
    };
    Object.keys(map).forEach(function (key) {
      if (map[key]) map[key].hidden = key !== tabName;
    });

    triggerLanProgressSweep();
    if (map[tabName]) stampLanCardsCascade(map[tabName]);

    if (tabName === 'control') {
      fetchScreenshot();
    } else if (tabName === 'system') {
      fetchPeers();
    }
  }

  // =========================================================================
  // Gọi HTTP API (Tự gắn X-Target-Peer và X-Admin-Pin)
  // =========================================================================

  function buildHeaders(includeJson) {
    const headers = {};
    if (includeJson) {
      headers['Content-Type'] = 'application/json';
    }
    const pin = getActivePin();
    if (pin) {
      headers['X-Admin-Pin'] = pin;
    }
    if (state.selectedPeerKey && state.selectedPeerKey !== state.selfDeviceId) {
      headers['X-Target-Peer'] = state.selectedPeerKey;
    }
    return headers;
  }

  async function apiPost(path, payload, retryFn) {
    const isTargetingSelf = !state.selectedPeerKey || state.selectedPeerKey === state.selfDeviceId;
    if (
      isTargetingSelf &&
      state.ws &&
      state.wsConnected &&
      state.ws.readyState === 1 &&
      path !== '/api/peers/batch'
    ) {
      const wsResult = await sendWsApiRequest(path, payload || {});
      if (wsResult !== undefined) {
        if (wsResult && wsResult.__statusCode === 401) {
          openPinModal(retryFn || null);
          return null;
        }
        if (!wsResult || wsResult.ok === false) {
          showToast((wsResult && wsResult.message) || 'Yêu cầu không thành công.', true);
          return null;
        }
        return wsResult;
      }
    }

    try {
      const resp = await fetch(path, {
        method: 'POST',
        headers: buildHeaders(true),
        body: JSON.stringify(payload || {})
      });
      if (resp.status === 401) {
        openPinModal(retryFn || null);
        return null;
      }
      const data = await resp.json().catch(function () {
        return { ok: false, message: 'Phản hồi không hợp lệ từ TV Box.' };
      });
      if (!resp.ok || data.ok === false) {
        showToast(data.message || ('Lỗi HTTP ' + resp.status), true);
        return null;
      }
      return data;
    } catch (_) {
      showToast('Không kết nối được tới TV Box trong mạng LAN.', true);
      return null;
    }
  }

  function sendWsApiRequest(path, payload) {
    return new Promise(function (resolve) {
      if (!state.ws || state.ws.readyState !== 1) {
        resolve(undefined);
        return;
      }
      const reqId = 'lan_ws_' + (state.wsReqSeq++) + '_' + Date.now();
      const timer = setTimeout(function () {
        delete state.wsPendingReqs[reqId];
        resolve(undefined);
      }, 4500);
      state.wsPendingReqs[reqId] = { resolve: resolve, timer: timer };
      try {
        state.ws.send(JSON.stringify({
          type: 'api_req',
          reqId: reqId,
          path: path,
          payload: payload,
          pin: getActivePin()
        }));
      } catch (_) {
        clearTimeout(timer);
        delete state.wsPendingReqs[reqId];
        resolve(undefined);
      }
    });
  }

  function connectLocalWebSocket() {
    if (typeof WebSocket === 'undefined') return;
    if (state.ws) {
      try { state.ws.close(); } catch (_) {}
      state.ws = null;
    }
    const proto = location.protocol === 'https:' ? 'wss://' : 'ws://';
    let wsUrl = proto + location.host + '/ws';
    try {
      const ws = new WebSocket(wsUrl);
      state.ws = ws;
      ws.onopen = function () {
        state.wsConnected = true;
        if (!state.selectedPeerKey || state.selectedPeerKey === state.selfDeviceId) {
          setOnlineUi(true, state.currentNetwork || null);
        }
      };
      ws.onmessage = function (ev) {
        try {
          const msg = JSON.parse(ev.data);
          if (msg.type === 'api_res' && msg.reqId && state.wsPendingReqs[msg.reqId]) {
            const waiter = state.wsPendingReqs[msg.reqId];
            clearTimeout(waiter.timer);
            delete state.wsPendingReqs[msg.reqId];
            const out = msg.data || {};
            out.__statusCode = msg.statusCode || 200;
            waiter.resolve(out);
            return;
          }
          if (msg.type === 'hello' || msg.type === 'live_push') {
            if (msg.peers && Array.isArray(msg.peers.peers)) {
              if (msg.peers.selfDeviceId) state.selfDeviceId = msg.peers.selfDeviceId;
              state.isScanningPeers = !!msg.peers.scanning;
              state.peers = msg.peers.peers;
              renderPeersUi();
            }
            if (msg.status && (!state.selectedPeerKey || state.selectedPeerKey === state.selfDeviceId)) {
              state.currentNetwork = msg.status.network || null;
              renderStatus(msg.status);
              setOnlineUi(true, msg.status.network);
            }
          } else if (msg.type === 'status' && msg.data) {
            if (!state.selectedPeerKey || state.selectedPeerKey === state.selfDeviceId) {
              state.currentNetwork = msg.data.network || null;
              renderStatus(msg.data);
              setOnlineUi(true, msg.data.network);
            }
          } else if (msg.type === 'peers' && msg.data && Array.isArray(msg.data.peers)) {
            if (msg.data.selfDeviceId) state.selfDeviceId = msg.data.selfDeviceId;
            state.isScanningPeers = !!msg.data.scanning;
            state.peers = msg.data.peers;
            renderPeersUi();
          }
        } catch (_) {}
      };
      ws.onclose = function () {
        state.wsConnected = false;
        Object.keys(state.wsPendingReqs).forEach(function (k) {
          clearTimeout(state.wsPendingReqs[k].timer);
          state.wsPendingReqs[k].resolve(undefined);
        });
        state.wsPendingReqs = {};
        setTimeout(connectLocalWebSocket, 2600);
      };
    } catch (_) {
      state.wsConnected = false;
      setTimeout(connectLocalWebSocket, 3500);
    }
  }

  // =========================================================================
  // Hiển thị danh sách màn hình theo từng hệ thống (Đón Trả / Điểm Danh / PALUZZ)
  // =========================================================================

  function renderDomainRoutesAndOptions(targetUrl, currentUrl, autoRoute, isWebViewActive) {
    const presetKey = detectDomainPreset(targetUrl);
    const profile = getActiveDomainProfile(targetUrl);

    const titleEl = $('routeCardTitle');
    if (titleEl) {
      titleEl.textContent = presetKey === 'custom'
        ? ('Bước 1: Chọn Trang Hiển Thị — ' + (targetUrl || DEFAULT_DOMAIN))
        : ('Bước 1: ' + profile.cardTitle);
    }

    const openLabelEl = $('btnPrimaryOpenTvLabel');
    if (openLabelEl) {
      openLabelEl.textContent = presetKey === 'custom' ? 'Mở màn hình Web' : profile.openButtonLabel;
    }

    const sysBadge = $('tvSystemBadge');
    if (sysBadge) {
      sysBadge.textContent = presetKey === 'custom'
        ? ('Web: ' + (targetUrl || DEFAULT_DOMAIN))
        : ('Hệ thống: ' + profile.shortName + ' (' + profile.hostLabel + ')');
    }

    const domainBtns = document.querySelectorAll('[data-domain]');
    for (let i = 0; i < domainBtns.length; i++) {
      const db = domainBtns[i];
      db.classList.toggle('is-active', db.getAttribute('data-domain') === presetKey);
    }

    const grid = $('routeGrid');
    if (grid && grid.getAttribute('data-rendered-domain') !== presetKey) {
      grid.setAttribute('data-rendered-domain', presetKey);
      grid.textContent = '';
      profile.routes.forEach(function (item) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'route-btn' + (item.main ? ' route-btn-main' : '');
        btn.setAttribute('data-route', item.path);

        const copyWrap = document.createElement('div');
        copyWrap.className = 'route-copy';

        const spanTitle = document.createElement('span');
        spanTitle.className = 'route-title';
        spanTitle.textContent = item.label;

        const spanDesc = document.createElement('span');
        spanDesc.className = 'route-desc';
        spanDesc.textContent = item.desc;

        copyWrap.appendChild(spanTitle);
        copyWrap.appendChild(spanDesc);

        const spanState = document.createElement('span');
        spanState.className = 'route-state';
        spanState.setAttribute('data-route-tag', item.path);

        btn.appendChild(copyWrap);
        btn.appendChild(spanState);
        grid.appendChild(btn);
      });
    }

    const currentPath = extractPathname(currentUrl);
    const routeBtns = document.querySelectorAll('[data-route]');
    for (let i = 0; i < routeBtns.length; i++) {
      const btn = routeBtns[i];
      const r = btn.getAttribute('data-route');
      const isCurrent = isWebViewActive && currentPath === r;
      btn.classList.toggle('is-current', isCurrent);
      const tagEl = btn.querySelector('[data-route-tag]');
      if (tagEl) {
        tagEl.textContent = isCurrent ? 'Đang mở trên TV' : (autoRoute === r ? 'Mở mặc định' : '');
      }
    }
  }

  function syncAutoRouteSelectOptions(targetUrl, selectedRoute) {
    const sel = $('cfgAutoRoute');
    if (!sel) return;
    const presetKey = detectDomainPreset(targetUrl);
    const profile = getActiveDomainProfile(targetUrl);
    if (sel.getAttribute('data-rendered-domain') !== presetKey) {
      sel.setAttribute('data-rendered-domain', presetKey);
      sel.textContent = '';
      const defOpt = document.createElement('option');
      defOpt.value = '';
      defOpt.textContent = 'Trang mặc định của hệ thống';
      sel.appendChild(defOpt);
      profile.routes.forEach(function (item) {
        const opt = document.createElement('option');
        opt.value = item.path;
        opt.textContent = item.label + ' (' + item.path + ')';
        sel.appendChild(opt);
      });
    }
    sel.value = selectedRoute || '';
  }

  // =========================================================================
  // Đồng bộ Trạng thái (/api/status) & Ảnh màn hình (/api/screenshot)
  // =========================================================================

  async function fetchStatus() {
    if (state.isFetchingStatus) return;
    state.isFetchingStatus = true;
    try {
      const resp = await fetch('/api/status?t=' + Date.now(), {
        method: 'GET',
        headers: buildHeaders(false),
        cache: 'no-store'
      });
      if (!resp.ok) throw new Error('HTTP ' + resp.status);
      const data = await resp.json();
      renderStatus(data);
      setOnlineUi(true, data.network);
    } catch (_) {
      setOnlineUi(false, null);
    } finally {
      state.isFetchingStatus = false;
    }
  }

  function setOnlineUi(online, net) {
    const banner = $('offlineBanner');
    const pill = $('netStatusBadge');
    const txt = $('netStatusText');
    if (banner) banner.hidden = online;
    if (!pill || !txt) return;

    if (!online) {
      pill.className = 'status-pill is-offline';
      txt.textContent = 'Mất kết nối LAN';
      return;
    }
    if (net && net.internetConnected === false) {
      pill.className = 'status-pill is-warn';
      txt.textContent = 'LAN bình thường · Mất Internet (Vẫn nhận thẻ)';
    } else {
      pill.className = 'status-pill is-online';
      txt.textContent = 'Trực tuyến';
    }
  }

  function renderStatus(data) {
    const app = data.app || {};
    const cfg = data.config || {};
    const web = data.webview || {};
    const upd = data.update || {};
    const central = data.central || {};
    const port = data.port || DEFAULT_PORT;

    state.currentStatus = data;
    state.currentConfig = cfg;
    state.currentUpdate = upd;
    if (!state.selfDeviceId && app.deviceId && !state.selectedPeerKey) {
      state.selfDeviceId = app.deviceId;
    }

    const effectiveTargetUrl = cfg.targetUrl || DEFAULT_DOMAIN;
    const profile = getActiveDomainProfile(effectiveTargetUrl);

    // Thanh đầu trang + Định danh Localhost cố định theo từng TV Box
    const isRemotePeer = !!(state.selectedPeerKey && state.selectedPeerKey !== state.selfDeviceId);
    const rawDevName = (app.deviceName || cfg.deviceName || 'TV Box Đón Trả').trim();
    const rawSchoolGrp = (cfg.schoolGroup || '').trim();
    const fullBoxTitle = (rawSchoolGrp && rawDevName.toLowerCase().indexOf(rawSchoolGrp.toLowerCase()) < 0)
      ? (rawDevName + ' — ' + rawSchoolGrp)
      : rawDevName;
    $('headerDeviceName').textContent = fullBoxTitle;
    $('headerVersion').textContent = 'v' + (app.versionName || upd.currentVersion || '3.0.5');
    const shortIdRaw = (central && central.shortId) || (app && app.shortId) || data.shortId || '';
    const sidEl = $('headerShortId');
    if (sidEl) {
      sidEl.textContent = shortIdRaw ? ('ID ' + shortIdRaw) : 'ID ---';
      if (!sidEl._copyBound) {
        sidEl._copyBound = true;
        sidEl.addEventListener('click', function () {
          const code = sidEl.textContent || '';
          if (code !== 'ID ---' && navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(code).then(function () {
              showToast('Đã sao chép ' + code, false);
            });
          }
        });
      }
    }
    const rootEl = $('headerRootBadge');
    const isDevOwnerEarly = !!(data.isDeviceOwner || app.isDeviceOwner || /device\s*owner/i.test(String(data.rootStatusLabel || app.rootStatusLabel || '')));
    const a11yNow = !!(data.accessibilityEnabled || app.accessibilityEnabled);
    const homeKnown = (data.isDefaultHomeLauncher !== undefined) || (app.isDefaultHomeLauncher !== undefined) || (data.systemHomeOsEnabled !== undefined);
    const homeOsNow = homeKnown ? !!(data.isDefaultHomeLauncher || app.isDefaultHomeLauncher || data.systemHomeOsEnabled || isDevOwnerEarly) : true;
    const allPermsNow = (data.allMandatoryPermissionsGranted !== false) && (app.allMandatoryPermissionsGranted !== false) && a11yNow && homeOsNow;
    state.allMandatoryPermsGranted = allPermsNow;
    const grantedCntNow = Number(data.grantedMandatoryPermissions != null ? data.grantedMandatoryPermissions : app.grantedMandatoryPermissions) || 0;
    const totalCntNow = Number(data.totalMandatoryPermissions != null ? data.totalMandatoryPermissions : app.totalMandatoryPermissions) || 0;
    const lockGateEl = $('settingsPermLockGate');
    const settingsFormEl = $('settingsForm');
    if (lockGateEl && settingsFormEl) {
      lockGateEl.hidden = allPermsNow;
      settingsFormEl.hidden = !allPermsNow;
      const lockTitleEl = $('settingsPermLockTitle');
      if (lockTitleEl && !allPermsNow) {
        const progTxt = totalCntNow > 0 ? (' (' + grantedCntNow + '/' + totalCntNow + ' ĐÃ BẬT)') : '';
        lockTitleEl.textContent = 'ĐÃ KHÓA TRANG ĐĂNG NHẬP' + progTxt + ': BẮT BUỘC BẬT HẾT TOÀN BỘ YÊU CẦU TRÊN TV BOX MỚI HIỂN THỊ & CHO ĐĂNG NHẬP';
      }
      const bLockA11y = $('btnSettingsLockOpenA11y');
      if (bLockA11y && !bLockA11y._bound) {
        bLockA11y._bound = true;
        bLockA11y.addEventListener('click', async function () {
          await apiPost('/api/action', { action: 'open_accessibility', payload: {} });
          showToast('Đã gửi lệnh mở cài đặt Trợ năng trên TV Box.', false);
        });
      }
      const bLockHome = $('btnSettingsLockSetHomeOs');
      if (bLockHome && !bLockHome._bound) {
        bLockHome._bound = true;
        bLockHome.addEventListener('click', async function () {
          const res = await apiPost('/api/action', { action: 'set_system_home', payload: { enabled: true, interactive: true } });
          showToast((res && res.message) || 'Đã mở bảng chọn Hệ điều hành trên màn hình TV Box — hãy dùng Remote chọn trên máy.', false);
        });
      }
    }
    const headerA11yEl = $('headerA11yBadge');
    if (headerA11yEl) {
      headerA11yEl.hidden = false;
      headerA11yEl.textContent = a11yNow ? 'Trợ năng: Đã cài' : 'Trợ năng: CHƯA CÀI';
      headerA11yEl.className = a11yNow ? 'tag tag-ok' : 'tag tag-err';
      if (!headerA11yEl._bound) {
        headerA11yEl._bound = true;
        headerA11yEl.addEventListener('click', async function () {
          await apiPost('/api/action', { action: 'open_accessibility', payload: {} });
          showToast('Đã gửi lệnh mở cài đặt Trợ năng trên TV Box.', false);
        });
      }
    }
    const headerHomeEl = $('headerHomeOsBadge');
    if (headerHomeEl) {
      headerHomeEl.hidden = false;
      headerHomeEl.textContent = homeOsNow ? 'Hệ điều hành TV: Đã cài' : 'Hệ điều hành TV: CHƯA CÀI';
      headerHomeEl.className = homeOsNow ? 'tag tag-ok' : 'tag tag-err';
      if (!headerHomeEl._bound) {
        headerHomeEl._bound = true;
        headerHomeEl.addEventListener('click', async function () {
          const res = await apiPost('/api/action', { action: 'set_system_home', payload: { enabled: true, interactive: true } });
          showToast((res && res.message) || 'Đã mở bảng chọn đặt App làm Hệ điều hành TV.', false);
        });
      }
    }
    const pinInstallEl = $('pinModalInstallStatus');
    if (pinInstallEl) {
      const doneCnt = (a11yNow ? 1 : 0) + (homeOsNow ? 1 : 0);
      if (a11yNow && homeOsNow) {
        pinInstallEl.style.background = '#ecfdf5';
        pinInstallEl.style.borderColor = '#86efac';
        pinInstallEl.style.color = '#166534';
        pinInstallEl.textContent = 'Hệ thống 2/2: ĐÃ CÀI HOÀN CHỈNH (Trợ năng: Đã cài · Hệ điều hành TV: Đã cài)';
      } else {
        pinInstallEl.style.background = '#fef2f2';
        pinInstallEl.style.borderColor = '#fca5a5';
        pinInstallEl.style.color = '#b91c1c';
        pinInstallEl.textContent = 'CHƯA CÀI ĐỦ (' + doneCnt + '/2): Trợ năng [' + (a11yNow ? 'Đã cài' : 'CHƯA CÀI') + '] · Hệ điều hành TV [' + (homeOsNow ? 'Đã cài' : 'CHƯA CÀI') + ']';
      }
    }
    const redBan = $('lanA11yRedAlertBanner');
    if (redBan) {
      const missingTwoPillars = !a11yNow || !homeOsNow;
      redBan.hidden = !missingTwoPillars;
      const alertTitle = $('lanA11yRedAlertTitle');
      if (alertTitle) {
        if (!a11yNow && !homeOsNow) {
          alertTitle.textContent = 'CẢNH BÁO ĐỎ: THIẾU 2 YÊU CẦU TRÊN TV BOX (MÁY CHƯA ROOT) — BẬT TRỰC TIẾP TRÊN TIVI';
        } else if (!a11yNow) {
          alertTitle.textContent = 'CẢNH BÁO ĐỎ (1/2): CHƯA BẬT TRỢ NĂNG TV BOX — DÙNG REMOTE BẬT TRÊN TIVI';
        } else if (!homeOsNow) {
          alertTitle.textContent = 'CẢNH BÁO ĐỎ (2/2): CHƯA ĐẶT APP LÀM MÀN HÌNH CHÍNH TV BOX';
        }
      }
      if ($('btnLanBannerOpenA11y')) $('btnLanBannerOpenA11y').hidden = a11yNow;
      if ($('lanBannerA11yDonePill')) $('lanBannerA11yDonePill').hidden = !a11yNow;
      if ($('btnLanBannerSetHomeOs')) $('btnLanBannerSetHomeOs').hidden = homeOsNow;
      if ($('lanBannerHomeDonePill')) $('lanBannerHomeDonePill').hidden = !homeOsNow;
      if (missingTwoPillars) {
        const chkSum = $('lanOnBoxChecklistSummary');
        if (chkSum) {
          const pending = [];
          if (!a11yNow) pending.push('1. Bật Trợ năng TV');
          if (!homeOsNow) pending.push('2. Đặt Màn hình chính mặc định');
          chkSum.textContent = 'Cần bật trên máy: ' + pending.join(' · ');
        }
      }
      const btnA11yB = $('btnLanBannerOpenA11y');
      if (btnA11yB && !btnA11yB._bound) {
        btnA11yB._bound = true;
        btnA11yB.addEventListener('click', async function () {
          await apiPost('/api/action', { action: 'open_accessibility', payload: {} });
          showToast('Đã gửi lệnh mở màn hình Cài đặt Trợ năng lên TV Box.', false);
        });
      }
      const btnHomeB = $('btnLanBannerSetHomeOs');
      if (btnHomeB && !btnHomeB._bound) {
        btnHomeB._bound = true;
        btnHomeB.addEventListener('click', async function () {
          const res = await apiPost('/api/action', { action: 'set_system_home', payload: { enabled: true, interactive: true } });
          showToast((res && res.message) || 'Đã mở bảng chọn đặt App làm Giao diện Hệ thống trên TV Box — hãy dùng Remote chọn trên máy.', false);
        });
      }
    }
    const isRootedNow = !!(data.isRooted || app.isRooted || (window.__CENTRAL_BOX_IDENTITY__ && window.__CENTRAL_BOX_IDENTITY__.isRooted));
    const isDevOwnerNow = !!(data.isDeviceOwner || app.isDeviceOwner || /device\s*owner/i.test(String(data.rootStatusLabel || app.rootStatusLabel || '')));
    const rootCheckedNow = !!(data.rootChecked || app.rootChecked || isRootedNow || isDevOwnerNow);
    if (rootEl) {
      rootEl.hidden = !rootCheckedNow;
      if (isRootedNow) {
        rootEl.textContent = 'Đã Root';
        rootEl.className = 'tag tag-ok';
      } else if (isDevOwnerNow) {
        rootEl.textContent = 'Device Owner';
        rootEl.className = 'tag tag-info';
      } else {
        rootEl.textContent = 'Chưa Root';
        rootEl.className = 'tag';
      }
      rootEl.title = data.rootStatusLabel || app.rootStatusLabel || rootEl.textContent;
    }
    const ip = Array.isArray(data.lanIps) && data.lanIps.length > 0 ? data.lanIps[0] : '';
    const host = data.uniqueLocalHost || data.uniqueHostname || data.hostname || 'dontra.local';
    const localUrlStr = 'http://' + host + ':' + port;
    document.title = (shortIdRaw ? ('[ID ' + shortIdRaw + '] ') : '') + fullBoxTitle + ' • ' + host + ':' + port;
    const lhChip = $('headerLocalhostChip');
    if (lhChip) {
      lhChip.textContent = localUrlStr;
      if (!lhChip._copyBound) {
        lhChip._copyBound = true;
        lhChip.addEventListener('click', function () {
          const u = lhChip.textContent || '';
          if (u && navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(u).then(function () {
              showToast('Đã sao chép địa chỉ ' + u, false);
            });
          }
        });
      }
    }
    if ($('settingsBoxIdentityText')) {
      $('settingsBoxIdentityText').textContent =
        (shortIdRaw ? ('[ID ' + shortIdRaw + '] ') : '') +
        fullBoxTitle +
        ' (' + host + ':' + port + ')' +
        (cfg.username ? (' • TK hiện tại: ' + cfg.username) : '');
    }
    if (isRemotePeer) {
      $('headerAddress').textContent = ip
        ? ('Đang điều khiển máy từ xa: ' + ip + ':' + port + ' (qua Hub LAN)')
        : ('Đang điều khiển máy từ xa (' + state.selectedPeerKey + ')');
    } else {
      $('headerAddress').textContent = ip ? (host + ':' + port + ' • IP: ' + ip + ':' + port) : (host + ':' + port);
    }

    function syncLanTechDetailsUi() {
      const show = !!state.showTechDetails;
      if ($('headerVersion')) $('headerVersion').hidden = !show;
      if ($('headerAddress')) $('headerAddress').hidden = !show;
      if ($('centralTopBadge')) $('centralTopBadge').hidden = !show;
      if ($('lanTechStatusBar')) $('lanTechStatusBar').hidden = !show;
      const btnDet = $('btnLanToggleDetails');
      if (btnDet) {
        btnDet.textContent = show ? 'Ẩn chi tiết' : 'Xem chi tiết';
        btnDet.className = 'btn btn-sm ' + (show ? 'btn-secondary' : 'btn-outline');
      }
      const drawer = $('lanFullDetailsDrawer');
      if (drawer) {
        drawer.hidden = !show;
        if (show) {
          const hwBoxId = (app && app.hwBoxId) || (central && central.hwBoxId) || 'TVB-000000';
          const hwSrc = (app && app.hwSource) || '';
          const scanCnt = Number(web.usbScannersCount) || 0;
          const subIds = [];
          if (scanCnt > 0 && shortIdRaw) {
            for (let ui = 1; ui <= Math.min(scanCnt, 4); ui++) subIds.push(shortIdRaw + '-' + ui);
          }
          const rows = [
            ['Mã ID hiển thị', shortIdRaw ? ('ID ' + shortIdRaw) : 'ID ---'],
            ['Mã định danh cứng (lưu ngầm)', hwBoxId + (hwSrc ? (' · ' + hwSrc) : '')],
            ['Quyền hệ thống TV Box', isRootedNow ? 'Đã Root (uid=0)' : (isDevOwnerNow ? 'Chưa Root · Device Owner' : 'Chưa Root')],
            ['Đầu đọc thẻ USB', scanCnt > 0 ? (scanCnt + ' máy' + (subIds.length ? (' (' + subIds.join(', ') + ')') : '')) : '0 máy'],
            ['Địa chỉ LAN & Tên nội bộ', (ip ? (ip + ':' + port + ' · ') : '') + host + ':' + port],
            ['Mã ghép nối 6 số', central.pairingCode || '---'],
            ['Phiên bản & Web Tổng', 'v' + (app.versionName || upd.currentVersion || '3.0.4') + ' · ' + (central.connected ? 'Đã nối Web Tổng' : 'Chế độ LAN')]
          ];
          drawer.textContent = '';
          const grid = document.createElement('div');
          grid.style.display = 'grid';
          grid.style.gridTemplateColumns = 'repeat(auto-fit, minmax(220px, 1fr))';
          grid.style.gap = '8px';
          rows.forEach(function (pair) {
            const cell = document.createElement('div');
            cell.style.padding = '8px 10px';
            cell.style.borderRadius = '8px';
            cell.style.border = '1px solid var(--border)';
            const k = document.createElement('div');
            k.style.fontSize = '0.73rem';
            k.style.opacity = '0.75';
            k.textContent = pair[0];
            const v = document.createElement('div');
            v.style.fontWeight = '700';
            v.style.fontSize = '0.83rem';
            v.style.fontFamily = 'ui-monospace, SFMono-Regular, Menlo, monospace';
            v.textContent = pair[1];
            cell.appendChild(k);
            cell.appendChild(v);
            grid.appendChild(cell);
          });
          drawer.appendChild(grid);
        }
      }
    }
    const btnLanDet = $('btnLanToggleDetails');
    if (btnLanDet && !btnLanDet._bound) {
      btnLanDet._bound = true;
      btnLanDet.addEventListener('click', function () {
        state.showTechDetails = !state.showTechDetails;
        syncLanTechDetailsUi();
      });
    }
    const syncLanGuideUi = function () {
      const box = $('lanFeatureGuideBox');
      const btnG = $('btnLanToggleGuide');
      if (box) box.hidden = !state.showFeatureGuide;
      if (btnG) {
        btnG.textContent = state.showFeatureGuide ? 'Ẩn hướng dẫn' : 'Hướng dẫn';
        btnG.className = 'btn btn-sm ' + (state.showFeatureGuide ? 'btn-secondary' : 'btn-outline');
      }
    };
    const btnLanGuide = $('btnLanToggleGuide');
    if (btnLanGuide && !btnLanGuide._bound) {
      btnLanGuide._bound = true;
      btnLanGuide.addEventListener('click', function () {
        state.showFeatureGuide = !state.showFeatureGuide;
        syncLanGuideUi();
      });
    }
    const btnLanCloseGuide = $('btnLanCloseGuide');
    if (btnLanCloseGuide && !btnLanCloseGuide._bound) {
      btnLanCloseGuide._bound = true;
      btnLanCloseGuide.addEventListener('click', function () {
        state.showFeatureGuide = false;
        syncLanGuideUi();
      });
    }
    syncLanTechDetailsUi();
    syncLanGuideUi();

    $('btnPinUnlock').hidden = !app.pinRequired || !!window.__CENTRAL_PROXY_BOX__;

    // Kiểm tra đủ 6/6 thông tin Setup bắt buộc + tự thu gọn sang dải Xanh khi hoàn tất 100%
    const isGenericBoxTitle = function (s) {
      const n = String(s || '').trim().toLowerCase();
      return !n || n === 'tv box' || n === 'tv box đón trả' || n === 'tv box don tra' || n === 'tv box điểm danh';
    };
    const hasCredentials = !!(cfg.username && cfg.hasPassword);
    const hasSchoolGroup = !!rawSchoolGrp;
    const hasCustomBoxName = !isGenericBoxTitle(cfg.deviceName);
    const hasAutoRoute = !!(cfg.autoRouteAfterLogin || '/check-in-out');
    const isFullSetupDone = hasCredentials && hasSchoolGroup && hasCustomBoxName && hasAutoRoute;
    const callout = $('firstRunCallout');
    if (callout) {
      // Tránh hiện trùng 2 bảng nhắc nhở gây rối mắt (đã có thanh 3 bước bên trên)
      callout.hidden = true;
    }
    if ($('cfgPassReqStar')) $('cfgPassReqStar').hidden = !!cfg.hasPassword;
    const compStrip = $('lanSetupCompletenessStrip');
    if (compStrip) {
      const items6 = [
        ['1. Hệ thống', !!cfg.targetUrl],
        ['2. Trường/Đơn vị', hasSchoolGroup],
        ['3. Vị trí Box', hasCustomBoxName],
        ['4. Tài khoản', !!cfg.username],
        ['5. Mật khẩu', !!cfg.hasPassword],
        ['6. Trang mở', hasAutoRoute]
      ];
      const cnt6 = items6.filter(function (x) { return x[1]; }).length;
      compStrip.innerHTML =
        '<span class="tag ' + (cnt6 === 6 ? 'tag-ok' : 'tag-warn') + '">' + (cnt6 === 6 ? 'Đã đủ 6/6 thông tin' : ('Đã điền ' + cnt6 + '/6 mục bắt buộc')) + '</span>' +
        items6.map(function (it) {
          return '<span class="tag ' + (it[1] ? 'tag-ok' : '') + '">' + it[0] + ': ' + (it[1] ? 'Đã xong' : 'Thiếu') + '</span>';
        }).join('');
    }
    const isTvRunningWeb = (app.currentScreen === 'WEBVIEW') || (app.activeScreen === 'WEBVIEW');
    const allThreeStepsGreen = a11yNow && homeOsNow && isFullSetupDone && isTvRunningWeb;
    const lanStrip = $('lanStepGuideStrip');
    if (lanStrip) {
      lanStrip.hidden = hasCredentials && isTvRunningWeb;
      if (!allThreeStepsGreen) lanStrip.hidden = false;
    }
    const greenBar = $('lanAllGreenReadyBar');
    if (greenBar) {
      greenBar.hidden = !allThreeStepsGreen;
      const gTxt = $('lanAllGreenReadyText');
      if (gTxt && allThreeStepsGreen) {
        gTxt.textContent = fullBoxTitle + ' · ' + rawSchoolGrp + ' · TK ' + cfg.username + ' đang trực 24/7.';
      }
      const gBtn = $('btnLanEditSetupQuick');
      if (gBtn && !gBtn._bound) {
        gBtn._bound = true;
        gBtn.addEventListener('click', function () { switchTab('settings'); });
      }
    }
    if ($('lanStep1Btn')) {
      $('lanStep1Btn').className = 'lan-step-card' + (isFullSetupDone ? ' is-done' : ' is-next');
      if ($('lanStep1Num')) $('lanStep1Num').textContent = '1';
      if ($('lanStep1Sub')) {
        $('lanStep1Sub').textContent = isFullSetupDone
          ? 'Đã xong (6/6 mục)'
          : (!hasSchoolGroup || !hasCustomBoxName ? 'Thiếu Trường / Vị trí Box' : 'Điền đủ 6 thông tin trường');
      }
    }
    if ($('lanStep2Btn')) {
      $('lanStep2Btn').className = 'lan-step-card' + (isFullSetupDone ? ' is-done' : '');
      if ($('lanStep2Num')) $('lanStep2Num').textContent = '2';
      if ($('lanStep2Sub')) {
        $('lanStep2Sub').textContent = isFullSetupDone
          ? ('Đã xong · ' + profile.shortName)
          : (profile.shortName + ' (' + (cfg.autoRouteAfterLogin || '/check-in-out') + ')');
      }
    }
    if ($('lanStep3Btn')) {
      $('lanStep3Btn').className = 'lan-step-card' + (isTvRunningWeb && isFullSetupDone ? ' is-done' : (isFullSetupDone ? ' is-next' : ''));
      if ($('lanStep3Num')) $('lanStep3Num').textContent = '3';
      if ($('lanStep3Sub')) {
        $('lanStep3Sub').textContent = (isTvRunningWeb && isFullSetupDone)
          ? 'Đã xong · Đang trực 24/7'
          : (isFullSetupDone ? 'Bấm để mở lên TV' : 'Chờ xong Bước 1');
      }
    }

    // Thông báo bản cập nhật mới
    const hasNewOta = !!upd.updateAvailable;
    $('btnUpdateNotice').hidden = !hasNewOta;
    $('tabUpdateDot').hidden = !hasNewOta;

    // Trạng thái TV ở Ngăn 1
    const screenBadge = $('tvScreenBadge');
    if (app.currentScreen === 'WEBVIEW') {
      screenBadge.textContent = 'TV đang mở: ' + profile.shortName;
      screenBadge.className = 'tag tag-ok';
    } else if (app.currentScreen === 'MAIN') {
      const rem = Number(app.countdownRemaining) || 0;
      screenBadge.textContent = rem > 0 ? ('TV ở màn Cài đặt (tự mở sau ' + rem + 's)') : 'TV ở màn Cài đặt';
      screenBadge.className = 'tag tag-warn';
    } else {
      screenBadge.textContent = 'Ứng dụng đang ở nền';
      screenBadge.className = 'tag';
    }

    const loginBadge = $('tvLoginBadge');
    if (web.loginState === 'LOGGED_IN') {
      loginBadge.textContent = 'Đã đăng nhập: ' + (web.loggedInUser || cfg.username || 'Thành công');
      loginBadge.className = 'tag tag-ok';
    } else if (web.loginState === 'LOGGING_IN') {
      loginBadge.textContent = 'Đang tự động đăng nhập...';
      loginBadge.className = 'tag tag-warn';
    } else if (web.loginState === 'LOGIN_ERROR') {
      loginBadge.textContent = 'Sai thông tin đăng nhập';
      loginBadge.className = 'tag tag-err';
    } else {
      loginBadge.textContent = cfg.username ? ('Tài khoản cài đặt: ' + cfg.username) : 'Chưa cài tài khoản';
      loginBadge.className = 'tag';
    }

    const scannerBadge = $('tvScannerBadge');
    const scannerCount = Number(web.usbScannersCount) || 0;
    if (scannerCount > 0) {
      if (shortIdRaw) {
        const subCodes = [];
        for (let si = 1; si <= Math.min(scannerCount, 3); si++) subCodes.push(shortIdRaw + '-' + si);
        const subTxt = scannerCount <= 3 ? subCodes.join(', ') : (shortIdRaw + '-1..' + shortIdRaw + '-' + scannerCount);
        scannerBadge.textContent = 'Thẻ USB: ' + scannerCount + ' (' + subTxt + ')';
      } else {
        scannerBadge.textContent = 'Thẻ USB: ' + scannerCount + ' đầu đọc sẵn sàng';
      }
      scannerBadge.hidden = false;
    } else {
      scannerBadge.hidden = true;
    }

    const offlineBadge = $('tvOfflineQueueBadge');
    const pendingCards = Number(web.offlinePendingCards) || 0;
    if (offlineBadge) {
      if (pendingCards > 0) {
        offlineBadge.textContent = 'Lưu tạm chờ mạng: ' + pendingCards + ' lượt thẻ';
        offlineBadge.hidden = false;
      } else {
        offlineBadge.hidden = true;
      }
    }
    const maintTag = $('maintOfflineTag');
    if (maintTag) {
      maintTag.textContent = pendingCards > 0 ? (pendingCards + ' thẻ chờ bù') : '0 thẻ chờ';
      maintTag.className = pendingCards > 0 ? 'tag tag-warn' : 'tag tag-ok';
    }

    const errBox = $('tvErrorBox');
    if (web.lastError) {
      errBox.textContent = web.lastError;
      errBox.hidden = false;
    } else {
      errBox.hidden = true;
    }

    // Đồng bộ 3 hệ thống & danh sách màn hình
    renderDomainRoutesAndOptions(
      effectiveTargetUrl,
      web.currentUrl,
      cfg.autoRouteAfterLogin || '',
      app.currentScreen === 'WEBVIEW'
    );

    // Đánh dấu cỡ chữ TV
    const zoom = Number(web.zoomPercent) || 100;
    const zoomBtns = document.querySelectorAll('[data-zoom]');
    for (let i = 0; i < zoomBtns.length; i++) {
      const zb = zoomBtns[i];
      const zv = Number(zb.getAttribute('data-zoom'));
      zb.classList.toggle('is-active', Math.abs(zoom - zv) <= 8);
    }

    // Điền form Cài đặt ở Ngăn 2 (không ghi đè khi người dùng đang gõ)
    if (!state.isSettingsDirty) {
      $('cfgUsername').value = cfg.username || '';
      $('cfgDeviceName').value = cfg.deviceName || '';
      $('cfgCountdown').value = cfg.countdownSeconds || 30;
      $('cfgTargetUrl').value = effectiveTargetUrl;
      const presetSelect = $('cfgDomainPreset');
      if (presetSelect) {
        presetSelect.value = detectDomainPreset(effectiveTargetUrl);
      }
      syncAutoRouteSelectOptions(effectiveTargetUrl, cfg.autoRouteAfterLogin || '');
      $('chkKioskWatchdog').checked = cfg.kioskWatchdogEnabled !== false;
      if ($('cfgCentralServerUrl')) $('cfgCentralServerUrl').value = cfg.centralServerUrl || '';
      if ($('cfgSchoolGroup')) $('cfgSchoolGroup').value = cfg.schoolGroup || '';
    }
    if ($('centralStatusHint')) {
      const codeStr = central.pairingCode ? ('Mã ghép nối 6 số: ' + central.pairingCode) : 'Mã ghép nối: ---';
      const stStr = central.connected
        ? (' • Đã kết nối Server Trung Tâm (' + (central.activeServerUrl || '') + ')')
        : ' • Tự nhận nếu cắm cùng mạng LAN với máy tính Server';
      $('centralStatusHint').textContent = codeStr + stStr;
    }
    if ($('centralTopText') && $('centralTopBadge')) {
      if (central.connected) {
        $('centralTopText').textContent = 'Web Tổng: Đã nối' + (central.pairingCode ? (' · Mã ' + central.pairingCode) : '');
        $('centralTopBadge').className = 'btn btn-sm btn-secondary';
      } else {
        $('centralTopText').textContent = 'Mạng LAN' + (central.pairingCode ? (' · Mã ' + central.pairingCode) : '');
        $('centralTopBadge').className = 'btn btn-sm btn-outline';
      }
    }
    $('savedPassTag').hidden = !cfg.hasPassword;
    $('cfgPassword').placeholder = cfg.hasPassword
      ? 'Đang lưu mật khẩu — bỏ trống nếu không muốn đổi'
      : 'Nhập mật khẩu đăng nhập...';
    $('pinHintText').textContent = cfg.hasPin
      ? 'Đang bật khóa Mã PIN bảo vệ trang điều khiển này.'
      : 'Hiện không đặt khóa mã PIN.';

    renderUpdateSection(upd, cfg);
    renderLogs(data.logs || []);
    if (!state.peers.length) {
      renderPeersUi();
    }
  }

  function extractPathname(urlStr) {
    if (!urlStr) return '';
    try {
      const u = new URL(urlStr);
      return u.pathname.replace(/\/+$/, '') || '/';
    } catch (_) {
      return '';
    }
  }

  function renderUpdateSection(upd, cfg) {
    $('otaCurrentVer').textContent = 'v' + (upd.currentVersion || '1.0');
    $('otaLatestVer').textContent = upd.latestVersion || '—';
    $('otaMessage').textContent = upd.message || 'Bấm "Kiểm tra bản mới" để xem phiên bản mới nhất trên GitHub.';
    $('chkAutoInstallOta').checked = !!cfg.autoInstallUpdate;

    if (!state.isOtaRepoDirty) {
      $('otaRepoInput').value = cfg.githubRepo || '';
    }

    const status = upd.status || 'IDLE';
    const tag = $('otaStatusTag');
    const installBtn = $('btnInstallUpdate');
    const checkBtn = $('btnCheckUpdate');

    checkBtn.disabled = status === 'CHECKING' || status === 'DOWNLOADING';

    if (status === 'UPDATE_AVAILABLE') {
      tag.textContent = 'Có bản mới';
      tag.className = 'tag tag-ok';
      installBtn.disabled = false;
      installBtn.textContent = 'Tải & Cập nhật (' + (upd.latestVersion || '') + ')';
    } else if (status === 'DOWNLOADING') {
      tag.textContent = 'Đang tải về...';
      tag.className = 'tag tag-warn';
      installBtn.disabled = true;
      installBtn.textContent = 'Đang tải ' + (upd.downloadProgress || 0) + '%';
    } else if (status === 'READY_TO_INSTALL' || status === 'INSTALLING' || status === 'NEEDS_PERMISSION') {
      tag.textContent = 'Đang cài trên TV';
      tag.className = 'tag tag-warn';
      installBtn.disabled = false;
      installBtn.textContent = 'Xác nhận cài đặt';
    } else if (status === 'UP_TO_DATE') {
      tag.textContent = 'Đã mới nhất';
      tag.className = 'tag tag-ok';
      installBtn.disabled = !upd.apkDownloadUrl;
      installBtn.textContent = upd.apkDownloadUrl ? 'Cài đặt lại bản này' : 'Đang ở bản mới nhất';
    } else if (status === 'ERROR') {
      tag.textContent = 'Cần kiểm tra lại';
      tag.className = 'tag tag-err';
      installBtn.disabled = !upd.apkDownloadUrl;
      installBtn.textContent = 'Tải & Cập nhật ngay';
    } else {
      tag.textContent = status === 'CHECKING' ? 'Đang kiểm tra...' : 'Sẵn sàng';
      tag.className = 'tag';
      installBtn.disabled = !upd.updateAvailable && !upd.apkDownloadUrl;
      installBtn.textContent = 'Tải & Cập nhật ngay';
    }

    const progWrap = $('otaProgressWrap');
    if (status === 'DOWNLOADING' || status === 'READY_TO_INSTALL') {
      progWrap.hidden = false;
      const pct = Math.max(0, Math.min(100, Number(upd.downloadProgress) || 0));
      $('otaProgressFill').style.width = pct + '%';
      $('otaPercentLabel').textContent = pct + '%';
      $('otaFileLabel').textContent = upd.apkFileName || 'Đang tải gói cài đặt APK...';
    } else {
      progWrap.hidden = true;
    }

    const notesBox = $('otaNotesBox');
    if (upd.releaseNotes) {
      notesBox.textContent = upd.releaseNotes;
      notesBox.hidden = false;
    } else {
      notesBox.hidden = true;
    }
  }

  function renderLogs(logs) {
    const sig = logs.length > 0 ? (logs[0].timestampMs + ':' + logs.length) : 'empty';
    if (sig === state.lastLogSignature) return;
    state.lastLogSignature = sig;

    const list = $('logList');
    if (!list) return;
    list.textContent = '';

    if (!logs.length) {
      const empty = document.createElement('div');
      empty.className = 'hint';
      empty.textContent = 'Chưa có nhật ký hoạt động nào trong phiên hiện tại.';
      list.appendChild(empty);
      return;
    }

    const max = Math.min(logs.length, 40);
    for (let i = 0; i < max; i++) {
      const item = logs[i];
      const row = document.createElement('div');
      row.className = 'log-row';
      const time = document.createElement('span');
      time.className = 'log-time';
      time.textContent = '[' + (item.time || '') + ']';
      const msg = document.createElement('span');
      msg.textContent = item.message || '';
      row.appendChild(time);
      row.appendChild(msg);
      list.appendChild(row);
    }
  }

  async function fetchScreenshot() {
    if (state.isFetchingScreen || document.hidden || state.activeTab !== 'control') return;
    state.isFetchingScreen = true;
    try {
      const resp = await fetch('/api/screenshot?t=' + Date.now(), {
        method: 'GET',
        headers: buildHeaders(false),
        cache: 'no-store'
      });
      const img = $('previewImg');
      const empty = $('previewPlaceholder');
      if (resp.status === 200) {
        const blob = await resp.blob();
        const nextUrl = URL.createObjectURL(blob);
        const pre = new Image();
        pre.src = nextUrl;
        if (typeof pre.decode === 'function') {
          await pre.decode().catch(function () {});
        }
        const oldUrl = state.lastScreenshotUrl;
        state.lastScreenshotUrl = nextUrl;
        img.src = nextUrl;
        img.hidden = false;
        empty.hidden = true;
        if (oldUrl) setTimeout(function () { URL.revokeObjectURL(oldUrl); }, 120);
      } else {
        img.hidden = true;
        empty.hidden = false;
        const prof = getActiveDomainProfile((state.currentConfig || {}).targetUrl);
        $('previewEmptyText').textContent =
          'Ứng dụng trên TV Box đang chạy nền. Bấm "' + prof.openButtonLabel + '" bên dưới để hiển thị toàn màn hình trên TV.';
      }
    } catch (_) {
    } finally {
      state.isFetchingScreen = false;
    }
  }

  // =========================================================================
  // Quản lý Nhiều TV Box trong mạng LAN (/api/peers)
  // =========================================================================

  function getPeerRoutingKey(peer) {
    if (!peer || peer.isSelf) return '';
    if (peer.endpoint) return peer.endpoint;
    if (peer.ip) return peer.ip + ':' + (peer.port || DEFAULT_PORT);
    return peer.deviceId || '';
  }

  function getPeerBatchTargetKey(peer) {
    if (!peer || peer.isSelf) return 'self';
    return getPeerRoutingKey(peer) || peer.deviceId || 'self';
  }

  function inferGroupFromDeviceName(rawName) {
    const s = String(rawName || '').trim();
    if (!s) return '';
    const m = s.match(/^([^|\-/:–—]{2,36}?)\s*(?:\||\/|:|\s[-–—]\s)\s*(.+)$/);
    if (!m) return '';
    const candidate = m[1].trim();
    if (/^(tv\s*box|box|máy|may|thiết\s*bị|thiet\s*bi)$/i.test(candidate)) return '';
    return candidate;
  }

  function resolvePeerGroup(peer) {
    const explicit = String((peer && peer.schoolGroup) || '').trim();
    if (explicit) return explicit;
    const inferred = inferGroupFromDeviceName(peer && peer.deviceName);
    if (inferred) return inferred;
    return 'Chưa phân nhóm';
  }

  function isPaluzzPeer(peer) {
    if (!peer) return false;
    return String(peer.appType || '').toUpperCase() === 'PALUZZ' || peer.controllableInline === false;
  }

  function isControllableCardReaderPeer(peer) {
    return !!(peer && !isPaluzzPeer(peer));
  }

  function resolvePeerLanSubnet(peer) {
    if (peer && peer.lanSubnet) return peer.lanSubnet;
    const ip = String((peer && peer.ip) || '').trim();
    const parts = ip.split('.');
    if (parts.length === 4) {
      return parts[0] + '.' + parts[1] + '.' + parts[2] + '.0/24';
    }
    return 'Mạng LAN nội bộ';
  }

  function resolvePeerHostKey(peer) {
    const ip = String((peer && peer.ip) || '').trim();
    if (ip) return ip;
    return (peer && (peer.hostNodeKey || peer.deviceId)) || 'local-box';
  }

  function resolvePeerSoftwareMeta(peer) {
    if (isPaluzzPeer(peer)) {
      const lbl = String(peer.softwareLabel || '').trim() || 'PM Chấm công (Mặt & Vân tay)';
      return {
        key: String(peer.softwareKey || 'PALUZZ_ATTENDANCE'),
        family: 'PALUZZ',
        icon: '',
        badgeText: 'PM Chấm công :' + (peer.port || 8080),
        branchTitle: 'PM Chấm công (:' + (peer.port || 8080) + ')',
        leafTitle: lbl
      };
    }
    const target = String((peer && peer.targetUrl) || DEFAULT_DOMAIN);
    const preset = detectDomainPreset(target);
    const port = (peer && peer.port) || DEFAULT_PORT;
    if (preset === 'https://diemdanhhs.com') {
      return {
        key: 'CR_DIEMDANH',
        family: 'CARDREADER',
        icon: '',
        badgeText: 'PM Quẹt thẻ :' + port,
        branchTitle: 'PM Quẹt thẻ · Điểm Danh (:' + port + ')',
        leafTitle: 'PM Quẹt thẻ · Điểm Danh'
      };
    }
    if (preset === 'https://paluzz.com') {
      return {
        key: 'CR_PALUZZ_WEB',
        family: 'CARDREADER',
        icon: '',
        badgeText: 'PM Quẹt thẻ :' + port,
        branchTitle: 'PM Quẹt thẻ · PALUZZ (:' + port + ')',
        leafTitle: 'PM Quẹt thẻ · PALUZZ'
      };
    }
    return {
      key: 'CR_DONTRA',
      family: 'CARDREADER',
      icon: '',
      badgeText: 'PM Quẹt thẻ :' + port,
      branchTitle: 'PM Quẹt thẻ · Đón Trả (:' + port + ')',
      leafTitle: 'PM Quẹt thẻ · Đón Trả'
    };
  }

  function formatShortPeerChipLabel(peer, duplicateNameCount, hasMultipleGroups) {
    const sw = resolvePeerSoftwareMeta(peer);
    const baseName = peer.deviceName || (isPaluzzPeer(peer) ? 'Box Chấm Công' : 'TV Box');
    const explicitGroup = String((peer && peer.schoolGroup) || '').trim();
    const groupPrefix = (hasMultipleGroups && explicitGroup && baseName.toLowerCase().indexOf(explicitGroup.toLowerCase()) < 0)
      ? ('[' + explicitGroup + '] ')
      : '';
    const ip = peer.ip || '';
    const lastOctet = ip.indexOf('.') >= 0 ? ('.' + ip.split('.').pop()) : ip;
    const portNote = (peer.port && peer.port !== DEFAULT_PORT) ? (':' + peer.port) : '';
    const needIpTag = duplicateNameCount > 1 || !peer.deviceName || !peer.isSelf || isPaluzzPeer(peer);
    const ipSuffix = (needIpTag && lastOctet) ? (' (' + lastOctet + portNote + ')') : '';
    const roleSuffix = peer.isSelf ? ' • Máy này' : (peer.online === false ? ' • Tạm ngắt' : '');
    return groupPrefix + baseName + ipSuffix + roleSuffix;
  }

  async function fetchPeers() {
    if (state.isFetchingPeers) return;
    state.isFetchingPeers = true;
    try {
      const resp = await fetch('/api/peers?t=' + Date.now(), { cache: 'no-store' });
      if (!resp.ok) return;
      const data = await resp.json();
      if (data.selfDeviceId) {
        state.selfDeviceId = data.selfDeviceId;
      }
      state.isScanningPeers = !!data.scanning;
      state.peers = Array.isArray(data.peers) ? data.peers : [];
      renderPeersUi();
      if (state.isScanningPeers) {
        setTimeout(fetchPeers, 1400);
      }
    } catch (_) {
    } finally {
      state.isFetchingPeers = false;
    }
  }

  async function triggerActiveLanScan(triggerBtn) {
    return withButtonBusy(triggerBtn, 'Đang dò...', async function () {
      const res = await apiPost('/api/peers/scan', {});
      if (res) {
        state.isScanningPeers = true;
        renderPeersUi();
        showToast('Đang quét toàn bộ Switch / mạng LAN để tìm các TV Box...', false);
        setTimeout(fetchPeers, 800);
        setTimeout(fetchPeers, 1900);
        setTimeout(fetchPeers, 3400);
      }
    });
  }

  function applyCascadingCheckboxState(chkEl, crPeersInNode) {
    const onlineCr = crPeersInNode.filter(function (p) {
      return p.online !== false && isControllableCardReaderPeer(p);
    });
    if (!onlineCr.length) {
      chkEl.checked = false;
      chkEl.indeterminate = false;
      chkEl.disabled = true;
      return;
    }
    chkEl.disabled = false;
    let checkedCount = 0;
    onlineCr.forEach(function (p) {
      if (state.checkedPeerTargets[getPeerBatchTargetKey(p)]) checkedCount++;
    });
    chkEl.checked = checkedCount === onlineCr.length;
    chkEl.indeterminate = checkedCount > 0 && checkedCount < onlineCr.length;
  }

  function getEffectivePeersList() {
    if (state.peers && state.peers.length > 0) return state.peers;
    const st = state.currentStatus;
    if (!st) return [];
    const app = st.app || {};
    const cfg = st.config || {};
    const net = st.network || {};
    const web = st.webview || {};
    const ip = Array.isArray(st.lanIps) && st.lanIps.length > 0 ? st.lanIps[0] : '';
    return [{
      deviceId: app.deviceId || state.selfDeviceId || 'self',
      deviceName: app.deviceName || cfg.deviceName || 'TV Box Đón Trả',
      schoolGroup: cfg.schoolGroup || '',
      ip: ip,
      port: st.port || DEFAULT_PORT,
      appType: 'CARDREADER',
      controllableInline: true,
      targetUrl: cfg.targetUrl || DEFAULT_DOMAIN,
      loggedInUser: web.loggedInUser || cfg.username || '',
      versionName: app.versionName || '1.0',
      transport: net.transport || 'LAN',
      online: true,
      isSelf: true
    }];
  }

  function renderPeersUi() {
    const peers = getEffectivePeersList();
    if (state.pendingQueryDevice && state.peers.length > 0) {
      const qDev = state.pendingQueryDevice.toLowerCase();
      state.pendingQueryDevice = '';
      const matched = state.peers.find(function (p) {
        return !isPaluzzPeer(p) && (
          String(p.deviceId || '').toLowerCase() === qDev ||
          String(p.ip || '').toLowerCase() === qDev ||
          String(getPeerRoutingKey(p)).toLowerCase() === qDev
        );
      });
      if (matched && !matched.isSelf) {
        state.selectedPeerKey = getPeerRoutingKey(matched);
        fetchStatus();
        fetchScreenshot();
      }
    }
    const chipList = $('deviceChipList');
    const peerList = $('peerList');
    const batchRow = $('batchQuickRow');
    const fleetCountLabel = $('fleetCountLabel');
    const fleetScanDot = $('fleetScanDot');
    const tabPeerCount = $('tabPeerCount');
    const applyAllRow = $('applyAllBoxesRow');
    const applyAllLabel = $('applyAllBoxesLabel');

    const onlineSoftwareCount = peers.filter(function (p) { return p.online !== false; }).length || 1;
    const onlineCardReaderPeers = peers.filter(function (p) {
      return p.online !== false && isControllableCardReaderPeer(p);
    });
    const onlineHostSet = {};
    peers.forEach(function (p) {
      if (p.online !== false) {
        onlineHostSet[resolvePeerHostKey(p)] = true;
      }
    });
    const onlineHostCount = Math.max(Object.keys(onlineHostSet).length, 1);

    const multiBar = $('multiBoxBar');
    if (multiBar) {
      multiBar.hidden = peers.length <= 1 && !state.isScanningPeers && !state.selectedPeerKey;
    }
    const peerPanel = $('lanPeerTreePanel');
    const sysGrid = $('systemTabGrid');
    const showMultiTree = peers.length > 1 || !!state.isScanningPeers || !!state.forceShowPeerTree;
    if (peerPanel) {
      peerPanel.hidden = !showMultiTree;
    }
    if (sysGrid) {
      sysGrid.style.gridTemplateColumns = showMultiTree ? '' : 'minmax(0, 680px)';
      sysGrid.style.justifyContent = showMultiTree ? '' : 'center';
    }
    if (tabPeerCount) {
      tabPeerCount.hidden = onlineSoftwareCount <= 1;
      tabPeerCount.textContent = String(onlineSoftwareCount);
    }
    if (fleetScanDot) {
      fleetScanDot.classList.toggle('is-scanning', !!state.isScanningPeers);
    }
    if (fleetCountLabel) {
      const treeSummary = onlineHostCount + ' máy • ' + onlineSoftwareCount + ' phần mềm';
      if (state.isScanningPeers) {
        fleetCountLabel.textContent = 'Đang dò LAN (' + treeSummary + ')...';
      } else {
        fleetCountLabel.textContent = 'Cây LAN: ' + treeSummary;
      }
    }

    if (batchRow) {
      batchRow.hidden = onlineCardReaderPeers.length < 2;
    }
    if (applyAllRow) {
      applyAllRow.hidden = onlineCardReaderPeers.length < 2;
      if (applyAllLabel && onlineCardReaderPeers.length >= 2) {
        applyAllLabel.textContent =
          'Áp dụng cùng Tài khoản & Hệ thống Web này cho toàn bộ ' +
          onlineCardReaderPeers.length +
          ' phần mềm CardReader đang trực tuyến trong mạng LAN (giữ nguyên tên riêng từng máy)';
      }
    }

    const modeBtns = document.querySelectorAll('[data-tree-mode]');
    for (let i = 0; i < modeBtns.length; i++) {
      const mb = modeBtns[i];
      mb.classList.toggle('is-active', mb.getAttribute('data-tree-mode') === state.lanTreeMode);
    }

    // Đếm tên trùng & tổng hợp nhóm phân loại / dòng phần mềm
    const nameCounts = {};
    const groupCounts = {};
    let crFamilyCount = 0;
    let pzFamilyCount = 0;
    peers.forEach(function (p) {
      const n = (p.deviceName || 'TV Box').trim().toLowerCase();
      nameCounts[n] = (nameCounts[n] || 0) + 1;
      const g = resolvePeerGroup(p);
      groupCounts[g] = (groupCounts[g] || 0) + 1;
      if (isPaluzzPeer(p)) pzFamilyCount++;
      else crFamilyCount++;
      if (isControllableCardReaderPeer(p)) {
        const bKey = getPeerBatchTargetKey(p);
        if (!state.hasInitializedPeerChecks && p.online !== false) {
          state.checkedPeerTargets[bKey] = true;
        } else if (!(bKey in state.checkedPeerTargets) && !state.hasInitializedPeerChecks) {
          state.checkedPeerTargets[bKey] = false;
        }
      }
    });
    if (peers.length > 0 && !state.hasInitializedPeerChecks) {
      state.hasInitializedPeerChecks = true;
    }

    const distinctGroups = Object.keys(groupCounts);
    const hasMultipleGroups = distinctGroups.length > 1 || (distinctGroups.length === 1 && distinctGroups[0] !== 'Chưa phân nhóm');
    if (
      state.lanGroupFilter !== 'ALL' &&
      state.lanGroupFilter !== '__APP_CR__' &&
      state.lanGroupFilter !== '__APP_PZ__' &&
      !groupCounts[state.lanGroupFilter]
    ) {
      state.lanGroupFilter = 'ALL';
    }

    if (chipList) {
      chipList.textContent = '';
      if (!peers.length) {
        const selfChip = document.createElement('button');
        selfChip.type = 'button';
        selfChip.className = 'device-chip is-active';
        const dot = document.createElement('span');
        dot.className = 'chip-dot';
        const txt = document.createElement('span');
        txt.textContent = ($('headerDeviceName').textContent || 'TV Box') + ' · Máy này';
        selfChip.appendChild(dot);
        selfChip.appendChild(txt);
        chipList.appendChild(selfChip);
      } else {
        peers.forEach(function (peer) {
          const isPz = isPaluzzPeer(peer);
          const key = getPeerRoutingKey(peer);
          const active = !isPz && state.selectedPeerKey === key;
          const nKey = (peer.deviceName || 'TV Box').trim().toLowerCase();
          const pGroup = resolvePeerGroup(peer);
          const swMeta = resolvePeerSoftwareMeta(peer);
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'device-chip' + (active ? ' is-active' : '');
          btn.title = swMeta.leafTitle + ' trên ' + (peer.deviceName || 'TV Box') +
            (pGroup !== 'Chưa phân nhóm' ? (' [' + pGroup + ']') : '') +
            ' — ' + (peer.ip || 'LAN') + ':' + (peer.port || (isPz ? 8080 : DEFAULT_PORT));

          const dot = document.createElement('span');
          dot.className = 'chip-dot' + (peer.online === false ? ' is-off' : '');
          const labelSpan = document.createElement('span');
          labelSpan.textContent = formatShortPeerChipLabel(peer, nameCounts[nKey] || 1, hasMultipleGroups);

          btn.appendChild(dot);
          btn.appendChild(labelSpan);
          btn.addEventListener('click', function () {
            if (isPz) {
              const directUrl = peer.directIpUrl || (peer.ip ? ('http://' + peer.ip + ':' + (peer.port || 8080)) : '');
              if (directUrl) {
                window.open(directUrl, '_blank', 'noopener');
                showToast('Đang mở phần mềm Paluzz Chấm Công tại ' + directUrl, false);
              }
              return;
            }
            selectPeer(key, peer.deviceName || peer.ip);
          });
          chipList.appendChild(btn);
        });
      }
    }

    const groupChipRow = $('peerGroupChipRow');
    if (groupChipRow) {
      groupChipRow.textContent = '';
      if (peers.length >= 2 || pzFamilyCount > 0 || hasMultipleGroups) {
        const makeChip = function (label, val) {
          const c = document.createElement('button');
          c.type = 'button';
          c.className = 'peer-group-chip' + (state.lanGroupFilter === val ? ' is-active' : '');
          c.textContent = label;
          c.addEventListener('click', function () {
            state.lanGroupFilter = val;
            renderPeersUi();
          });
          groupChipRow.appendChild(c);
        };
        makeChip('Tất cả (' + peers.length + ')', 'ALL');
        if (crFamilyCount > 0 && pzFamilyCount > 0) {
          makeChip('PM Quẹt thẻ (' + crFamilyCount + ')', '__APP_CR__');
          makeChip('PM Chấm công (' + pzFamilyCount + ')', '__APP_PZ__');
        }
        distinctGroups.sort(function (a, b) {
          if (a === 'Chưa phân nhóm') return 1;
          if (b === 'Chưa phân nhóm') return -1;
          return a.localeCompare(b, 'vi');
        }).forEach(function (gName) {
          if (distinctGroups.length > 1 || gName !== 'Chưa phân nhóm') {
            makeChip(gName + ' (' + groupCounts[gName] + ')', gName);
          }
        });
      }
    }

    updateLanBatchSelectionSummary();

    if (!peerList) return;
    const peersSig = JSON.stringify([
      state.selectedPeerKey,
      state.lanGroupFilter,
      state.lanTreeMode,
      state.collapsedTreeNodes,
      state.lanPeerSearch,
      state.checkedPeerTargets,
      peers.map(function (p) {
        return [
          p.deviceId, p.deviceName, p.schoolGroup, p.ip, p.port, p.online,
          p.versionName, p.loggedInUser, p.isSelf, p.appType, p.softwareKey,
          p.softwareLabel, p.targetUrl, p.attendanceRunning, p.terminalsConnected, p.terminalsTotal
        ];
      })
    ]);
    if (state.lastPeersSignature === peersSig) return;
    state.lastPeersSignature = peersSig;
    const prevPeerScroll = peerList.scrollTop;
    peerList.textContent = '';

    if (!peers.length) {
      const empty = document.createElement('p');
      empty.className = 'hint';
      empty.textContent = 'Đang dựng nhánh cây mạng LAN của TV Box hiện tại. Bấm "Dò mạng LAN" hoặc nhập địa chỉ IP nếu trường có nhiều máy và phần mềm.';
      peerList.appendChild(empty);
      return;
    }

    const q = (state.lanPeerSearch || '').trim().toLowerCase();
    const filteredPeers = peers.filter(function (peer) {
      const g = resolvePeerGroup(peer);
      if (state.lanGroupFilter === '__APP_CR__' && isPaluzzPeer(peer)) return false;
      if (state.lanGroupFilter === '__APP_PZ__' && !isPaluzzPeer(peer)) return false;
      if (
        state.lanGroupFilter !== 'ALL' &&
        state.lanGroupFilter !== '__APP_CR__' &&
        state.lanGroupFilter !== '__APP_PZ__' &&
        g !== state.lanGroupFilter
      ) {
        return false;
      }
      if (q) {
        const sw = resolvePeerSoftwareMeta(peer);
        const hay = [
          peer.deviceName, g, peer.ip, peer.port, peer.loggedInUser,
          peer.deviceId, sw.leafTitle, sw.badgeText, resolvePeerLanSubnet(peer)
        ].join(' ').toLowerCase();
        if (hay.indexOf(q) < 0) return false;
      }
      return true;
    });

    if (!filteredPeers.length) {
      const noMatch = document.createElement('p');
      noMatch.className = 'hint';
      noMatch.textContent = 'Không có nhánh máy hay phần mềm nào khớp với bộ lọc đang chọn.';
      peerList.appendChild(noMatch);
      return;
    }

    // Tầng 1 của Cây: Gom theo Mạng LAN (Subnet /24 + Nhóm nếu có nhiều nhóm)
    const lanRootsMap = {};
    filteredPeers.forEach(function (p) {
      const subnet = resolvePeerLanSubnet(p);
      const grp = resolvePeerGroup(p);
      const rootKey = hasMultipleGroups ? (subnet + '::' + grp) : subnet;
      if (!lanRootsMap[rootKey]) {
        lanRootsMap[rootKey] = {
          key: 'lan:' + rootKey,
          subnet: subnet,
          groupName: grp,
          title: hasMultipleGroups && grp !== 'Chưa phân nhóm'
            ? ('Mạng ' + subnet + ' · ' + grp)
            : ('Mạng LAN ' + subnet),
          peers: []
        };
      }
      lanRootsMap[rootKey].peers.push(p);
    });

    const lanRoots = Object.keys(lanRootsMap).map(function (k) { return lanRootsMap[k]; }).sort(function (a, b) {
      return a.title.localeCompare(b.title, 'vi');
    });

    lanRoots.forEach(function (lanRoot) {
      const rootPeers = lanRoot.peers;
      const rootHostsSet = {};
      const rootSwSet = {};
      rootPeers.forEach(function (rp) {
        rootHostsSet[resolvePeerHostKey(rp)] = true;
        rootSwSet[resolvePeerSoftwareMeta(rp).key] = true;
      });
      const rootHostCount = Object.keys(rootHostsSet).length;
      const rootOnlineCount = rootPeers.filter(function (rp) { return rp.online !== false; }).length;
      const isRootOpen = !state.collapsedTreeNodes[lanRoot.key];

      const rootEl = document.createElement('div');
      rootEl.className = 'tree-lan-node' + (isRootOpen ? ' is-open' : '');
      rootEl.setAttribute('role', 'treeitem');
      rootEl.setAttribute('aria-expanded', isRootOpen ? 'true' : 'false');

      const rootHdr = document.createElement('div');
      rootHdr.className = 'tree-lan-header';

      const rootLeft = document.createElement('div');
      rootLeft.className = 'tree-header-left';

      const rootCaret = document.createElement('span');
      rootCaret.className = 'tree-caret';
      rootCaret.textContent = isRootOpen ? '▾' : '▸';
      rootLeft.appendChild(rootCaret);

      if (onlineCardReaderPeers.length >= 2) {
        const rootChk = document.createElement('input');
        rootChk.type = 'checkbox';
        rootChk.className = 'tree-chk';
        rootChk.title = 'Tích chọn / bỏ chọn toàn bộ nhánh mạng LAN này';
        applyCascadingCheckboxState(rootChk, rootPeers);
        rootChk.addEventListener('click', function (ev) {
          ev.stopPropagation();
        });
        rootChk.addEventListener('change', function () {
          rootPeers.forEach(function (rp) {
            if (rp.online !== false && isControllableCardReaderPeer(rp)) {
              state.checkedPeerTargets[getPeerBatchTargetKey(rp)] = rootChk.checked;
            }
          });
          state.lastPeersSignature = '';
          renderPeersUi();
        });
        rootLeft.appendChild(rootChk);
      }

      const rootTitleWrap = document.createElement('div');
      const rootTitle = document.createElement('div');
      rootTitle.className = 'tree-node-title';
      rootTitle.textContent = lanRoot.title;
      const rootSub = document.createElement('div');
      rootSub.className = 'tree-node-sub';
      rootSub.textContent = rootHostCount + ' máy TV Box • ' +
        rootPeers.length + ' tiến trình (' + Object.keys(rootSwSet).length + ' loại phần mềm) • ' +
        rootOnlineCount + '/' + rootPeers.length + ' trực tuyến';
      rootTitleWrap.appendChild(rootTitle);
      rootTitleWrap.appendChild(rootSub);
      rootLeft.appendChild(rootTitleWrap);

      const rootRight = document.createElement('span');
      rootRight.className = 'tree-count-pill';
      rootRight.textContent = rootHostCount + ' máy • ' + rootPeers.length + ' PM';

      rootHdr.appendChild(rootLeft);
      rootHdr.appendChild(rootRight);
      rootHdr.addEventListener('click', function () {
        state.collapsedTreeNodes[lanRoot.key] = isRootOpen;
        renderPeersUi();
      });
      rootEl.appendChild(rootHdr);

      if (isRootOpen) {
        const childrenWrap = document.createElement('div');
        childrenWrap.className = 'tree-children';

        // Tầng 2 của Cây: Theo Máy (IP) -> Phần mềm, HOẶC theo Phần mềm -> Máy (IP)
        const branches = [];
        if (state.lanTreeMode === 'SOFTWARE_HOST') {
          const swMap = {};
          rootPeers.forEach(function (rp) {
            const sw = resolvePeerSoftwareMeta(rp);
            if (!swMap[sw.key]) {
              swMap[sw.key] = {
                key: lanRoot.key + '|sw:' + sw.key,
                title: sw.branchTitle,
                sub: sw.family === 'PALUZZ'
                  ? 'Cầu nối máy chấm công khuôn mặt Hikvision & vân tay FK'
                  : 'Ứng dụng quẹt thẻ USB hiển thị trực tiếp trên TV Box',
                badge: '',
                peers: []
              };
            }
            swMap[sw.key].peers.push(rp);
          });
          Object.keys(swMap).sort().forEach(function (sk) {
            const b = swMap[sk];
            b.badge = b.peers.length + ' máy';
            branches.push(b);
          });
        } else {
          const hostMap = {};
          rootPeers.forEach(function (rp) {
            const hKey = resolvePeerHostKey(rp);
            if (!hostMap[hKey]) {
              hostMap[hKey] = {
                key: lanRoot.key + '|host:' + hKey,
                ip: rp.ip || 'LAN',
                hasSelf: false,
                primaryName: '',
                transport: rp.transport || 'LAN',
                peers: []
              };
            }
            if (rp.isSelf) hostMap[hKey].hasSelf = true;
            if (!hostMap[hKey].primaryName && rp.deviceName) {
              hostMap[hKey].primaryName = rp.deviceName;
            }
            if (!isPaluzzPeer(rp) && rp.deviceName) {
              hostMap[hKey].primaryName = rp.deviceName;
            }
            hostMap[hKey].peers.push(rp);
          });
          Object.keys(hostMap).sort(function (a, b) {
            if (hostMap[a].hasSelf !== hostMap[b].hasSelf) return hostMap[a].hasSelf ? -1 : 1;
            return a.localeCompare(b, 'vi');
          }).forEach(function (hk) {
            const h = hostMap[hk];
            const anyOnline = h.peers.some(function (x) { return x.online !== false; });
            branches.push({
              key: h.key,
              title: 'Máy ' + (h.primaryName || h.ip) + (h.ip ? (' (' + h.ip + ')') : ''),
              sub: (h.hasSelf ? 'Máy đang mở trực tiếp • ' : '') +
                (anyOnline ? 'Đang kết nối LAN' : 'Tạm ngắt kết nối') +
                ' • Cài ' + h.peers.length + ' phần mềm',
              badge: h.peers.length + ' phần mềm',
              hasSelf: h.hasSelf,
              peers: h.peers
            });
          });
        }

        branches.forEach(function (branch) {
          const isBranchOpen = !state.collapsedTreeNodes[branch.key];
          const branchItem = document.createElement('div');
          branchItem.className = 'tree-branch-item';

          const branchCard = document.createElement('div');
          branchCard.className = 'tree-branch-card' + (isBranchOpen ? ' is-open' : '');

          const branchHdr = document.createElement('div');
          branchHdr.className = 'tree-branch-header';

          const bLeft = document.createElement('div');
          bLeft.className = 'tree-header-left';

          const bCaret = document.createElement('span');
          bCaret.className = 'tree-caret';
          bCaret.textContent = isBranchOpen ? '▾' : '▸';
          bLeft.appendChild(bCaret);

          if (onlineCardReaderPeers.length >= 2) {
            const bChk = document.createElement('input');
            bChk.type = 'checkbox';
            bChk.className = 'tree-chk';
            bChk.title = 'Tích chọn / bỏ chọn nhánh này';
            applyCascadingCheckboxState(bChk, branch.peers);
            bChk.addEventListener('click', function (ev) {
              ev.stopPropagation();
            });
            bChk.addEventListener('change', function () {
              branch.peers.forEach(function (bp) {
                if (bp.online !== false && isControllableCardReaderPeer(bp)) {
                  state.checkedPeerTargets[getPeerBatchTargetKey(bp)] = bChk.checked;
                }
              });
              state.lastPeersSignature = '';
              renderPeersUi();
            });
            bLeft.appendChild(bChk);
          }

          const bTitleBox = document.createElement('div');
          const bTitle = document.createElement('div');
          bTitle.className = 'tree-node-title';
          bTitle.textContent = branch.title;
          if (branch.hasSelf) {
            const selfTag = document.createElement('span');
            selfTag.className = 'sw-badge is-self';
            selfTag.style.marginLeft = '6px';
            selfTag.textContent = 'Máy này';
            bTitle.appendChild(selfTag);
          }
          const bSub = document.createElement('div');
          bSub.className = 'tree-node-sub';
          bSub.textContent = branch.sub;
          bTitleBox.appendChild(bTitle);
          bTitleBox.appendChild(bSub);
          bLeft.appendChild(bTitleBox);

          const bBadge = document.createElement('span');
          bBadge.className = 'tree-count-pill';
          bBadge.textContent = branch.badge;

          branchHdr.appendChild(bLeft);
          branchHdr.appendChild(bBadge);
          branchHdr.addEventListener('click', function () {
            state.collapsedTreeNodes[branch.key] = isBranchOpen;
            renderPeersUi();
          });
          branchCard.appendChild(branchHdr);

          if (isBranchOpen) {
            const leavesWrap = document.createElement('div');
            leavesWrap.className = 'tree-leaves';

            branch.peers.forEach(function (peer) {
              const isPz = isPaluzzPeer(peer);
              const sw = resolvePeerSoftwareMeta(peer);
              const key = getPeerRoutingKey(peer);
              const batchKey = getPeerBatchTargetKey(peer);
              const active = !isPz && state.selectedPeerKey === key;
              const pGroup = resolvePeerGroup(peer);

              const leaf = document.createElement('div');
              leaf.className = 'tree-leaf' + (active ? ' is-selected' : '') + (isPz ? ' is-paluzz' : '');

              const leftWrap = document.createElement('div');
              leftWrap.className = 'peer-check-wrap';

              if (onlineCardReaderPeers.length >= 2 && !isPz) {
                const chk = document.createElement('input');
                chk.type = 'checkbox';
                chk.checked = !!state.checkedPeerTargets[batchKey];
                chk.disabled = peer.online === false;
                chk.title = 'Tích chọn ' + (peer.deviceName || 'TV Box') + ' (' + sw.leafTitle + ')';
                chk.addEventListener('change', function () {
                  state.checkedPeerTargets[batchKey] = chk.checked;
                  state.lastPeersSignature = '';
                  renderPeersUi();
                });
                leftWrap.appendChild(chk);
              }

              const info = document.createElement('div');
              const title = document.createElement('div');
              title.className = 'peer-name';

              const swBadge = document.createElement('span');
              swBadge.className = 'sw-badge ' + (isPz ? 'is-pz' : 'is-cr');
              swBadge.style.marginRight = '6px';
              swBadge.textContent = sw.badgeText;
              title.appendChild(swBadge);

              const mainLabel = document.createElement('span');
              mainLabel.textContent = state.lanTreeMode === 'SOFTWARE_HOST'
                ? ((peer.deviceName || 'TV Box') + (peer.isSelf ? ' (Máy đang mở)' : ''))
                : sw.leafTitle;
              title.appendChild(mainLabel);

              if (pGroup !== 'Chưa phân nhóm' && !hasMultipleGroups) {
                const gBadge = document.createElement('span');
                gBadge.className = 'peer-group-tag';
                gBadge.textContent = pGroup;
                title.appendChild(gBadge);
              }

              const meta = document.createElement('div');
              meta.className = 'peer-meta';
              const endpointTxt = (peer.ip || 'LAN') + ':' + (peer.port || (isPz ? 8080 : DEFAULT_PORT));
              const verText = peer.versionName ? (' • v' + peer.versionName) : '';
              const userText = peer.loggedInUser ? (' • TK: ' + peer.loggedInUser) : '';
              if (isPz) {
                const runTxt = peer.online === false
                  ? ' • Tạm ngắt'
                  : (peer.attendanceRunning ? ' • TRỰC 24/7' : ' • Đang chờ trực');
                const termTxt = ' • Máy chấm: ' + (peer.terminalsConnected || 0) + '/' + (peer.terminalsTotal || 0);
                meta.textContent = endpointTxt + runTxt + termTxt + verText + userText;
              } else {
                const hostExtra = state.lanTreeMode === 'HOST_SOFTWARE' && peer.deviceName
                  ? (' • Tên: ' + peer.deviceName)
                  : '';
                meta.textContent = endpointTxt +
                  (peer.online === false ? ' • Tạm ngắt kết nối' : ' • Trực tuyến') +
                  hostExtra + verText + userText;
              }

              info.appendChild(title);
              info.appendChild(meta);
              leftWrap.appendChild(info);

              const actions = document.createElement('div');
              actions.className = 'peer-actions';

              if (isPz) {
                const openPzBtn = document.createElement('button');
                openPzBtn.type = 'button';
                openPzBtn.className = 'btn btn-sm btn-accent';
                openPzBtn.textContent = 'Mở phần mềm :' + (peer.port || 8080);
                openPzBtn.addEventListener('click', function () {
                  const url = peer.directIpUrl || (peer.ip ? ('http://' + peer.ip + ':' + (peer.port || 8080)) : '');
                  if (url) {
                    window.open(url, '_blank', 'noopener');
                  } else {
                    showToast('Chưa xác định được IP LAN của phần mềm Paluzz này.', true);
                  }
                });
                actions.appendChild(openPzBtn);
              } else {
                const pickBtn = document.createElement('button');
                pickBtn.type = 'button';
                pickBtn.className = 'btn btn-sm ' + (active ? 'btn-primary' : 'btn-secondary');
                pickBtn.textContent = active ? 'Đang điều khiển' : 'Điều khiển nhánh này';
                pickBtn.addEventListener('click', function () {
                  selectPeer(key, (peer.deviceName || peer.ip) + ' (' + sw.leafTitle + ')');
                  if (state.activeTab === 'system') {
                    switchTab('control');
                  }
                });
                actions.appendChild(pickBtn);
              }

              if (!peer.isSelf && (peer.manualAdded || peer.manual || peer.online === false)) {
                const delBtn = document.createElement('button');
                delBtn.type = 'button';
                delBtn.className = 'btn btn-sm btn-danger';
                delBtn.textContent = 'Xoá';
                delBtn.addEventListener('click', async function () {
                  const ok = await openLanDangerConfirm({
                    title: 'Xoá thiết bị khỏi danh sách mạng LAN?',
                    targetLabel: (peer.deviceName || peer.ip || 'TV Box') + (peer.ip ? (' (' + peer.ip + ')') : ''),
                    consequences: ['Thiết bị này sẽ bị gỡ khỏi danh sách nhánh cây LAN đang lưu thủ công.'],
                    checks: ['Tôi xác nhận gỡ thiết bị này khỏi danh sách mạng LAN.'],
                    confirmLabel: 'Xoá khỏi danh sách'
                  });
                  if (!ok) return;
                  const res = await apiPost('/api/peers/remove', { target: key || peer.deviceId });
                  if (res) {
                    if (state.selectedPeerKey === key) state.selectedPeerKey = '';
                    delete state.checkedPeerTargets[batchKey];
                    fetchPeers();
                    fetchStatus();
                  }
                });
                actions.appendChild(delBtn);
              }

              leaf.appendChild(leftWrap);
              leaf.appendChild(actions);
              leavesWrap.appendChild(leaf);
            });

            branchCard.appendChild(leavesWrap);
          }

          branchItem.appendChild(branchCard);
          childrenWrap.appendChild(branchItem);
        });

        rootEl.appendChild(childrenWrap);
      }

      peerList.appendChild(rootEl);
    });
    peerList.scrollTop = prevPeerScroll;
  }

  function getCheckedLanPeers() {
    return state.peers.filter(function (p) {
      return p.online !== false && isControllableCardReaderPeer(p) && !!state.checkedPeerTargets[getPeerBatchTargetKey(p)];
    });
  }

  function updateLanBatchSelectionSummary() {
    const summaryEl = $('lanBatchSelectedSummary');
    if (!summaryEl) return;
    const chosen = getCheckedLanPeers();
    if (!chosen.length) {
      summaryEl.textContent = 'Chưa tích chọn máy nào — Hãy tích chọn thiết bị theo tên ở danh sách trên';
      return;
    }
    const names = chosen.map(function (p) { return p.deviceName || p.ip || 'TV Box'; });
    const preview = names.slice(0, 4).join(', ') + (names.length > 4 ? (' (+' + (names.length - 4) + ' máy)') : '');
    summaryEl.textContent = 'Đang tích chọn ' + chosen.length + ' máy: ' + preview;
  }

  function selectPeer(peerKey, name) {
    state.selectedPeerKey = peerKey;
    state.isSettingsDirty = false;
    state.isOtaRepoDirty = false;
    renderPeersUi();
    fetchStatus();
    fetchScreenshot();
    showToast('Đã chuyển sang điều khiển: ' + (name || 'TV Box đã chọn'), false);
  }

  // =========================================================================
  // Modal Nhập Mã PIN Khi Nhận 401
  // =========================================================================

  function openPinModal(retryCallback) {
    state.pendingRetryAfterPin = retryCallback || null;
    $('pinModalInput').value = '';
    $('pinModalError').hidden = true;
    $('pinModal').hidden = false;
    setTimeout(function () {
      $('pinModalInput').focus();
    }, 50);
  }

  function closePinModal() {
    $('pinModal').hidden = true;
    state.pendingRetryAfterPin = null;
  }

  // =========================================================================
  // Gắn Sự Kiện Tương Tác
  // =========================================================================

  function bindEvents() {
    $('btnThemeToggle').addEventListener('click', function () {
      const cur = document.documentElement.getAttribute('data-theme');
      applyTheme(cur === 'light' ? 'dark' : 'light');
    });

    $('btnUpdateNotice').addEventListener('click', function () {
      switchTab('system');
    });

    $('btnPinUnlock').addEventListener('click', function () {
      openPinModal(null);
    });

    const btnFleetJump = $('btnFleetJump');
    if (btnFleetJump) {
      btnFleetJump.addEventListener('click', function () {
        switchTab('system');
      });
    }

    const btnTopScan = $('btnTopScanPeers');
    if (btnTopScan) {
      btnTopScan.addEventListener('click', function () {
        triggerActiveLanScan(this);
      });
    }

    const btnTopAdd = $('btnTopAddPeer');
    if (btnTopAdd) {
      btnTopAdd.addEventListener('click', function () {
        switchTab('system');
        setTimeout(function () {
          const inp = $('addPeerInput');
          if (inp) inp.focus();
        }, 60);
      });
    }

    const btnSetup = $('btnGoSetupAccount');
    if (btnSetup) {
      btnSetup.addEventListener('click', function () {
        switchTab('settings');
        setTimeout(function () {
          $('cfgUsername').focus();
        }, 60);
      });
    }

    if ($('lanStep1Btn')) {
      $('lanStep1Btn').addEventListener('click', function () {
        switchTab('settings');
        setTimeout(function () {
          if ($('cfgUsername')) $('cfgUsername').focus();
        }, 60);
      });
    }
    if ($('lanStep2Btn')) {
      $('lanStep2Btn').addEventListener('click', function () {
        switchTab('control');
        const rg = $('routeGrid');
        if (rg && rg.scrollIntoView) rg.scrollIntoView({ behavior: 'auto', block: 'nearest' });
      });
    }
    if ($('lanStep3Btn')) {
      $('lanStep3Btn').addEventListener('click', function () {
        const cfg = state.currentConfig || {};
        if (!cfg.username || !cfg.hasPassword) {
          switchTab('settings');
          setTimeout(function () { if ($('cfgUsername')) $('cfgUsername').focus(); }, 60);
          return;
        }
        switchTab('control');
        if ($('btnPrimaryOpenTv')) $('btnPrimaryOpenTv').click();
      });
    }

    const tabBtns = document.querySelectorAll('.nav-tab');
    for (let i = 0; i < tabBtns.length; i++) {
      tabBtns[i].addEventListener('click', function () {
        switchTab(this.getAttribute('data-tab'));
      });
    }

    // Chạm trực tiếp vào khung hình TV
    const chkTap = $('chkTapToClick');
    const previewBox = $('previewBox');
    chkTap.addEventListener('change', function () {
      previewBox.classList.toggle('is-touchable', chkTap.checked);
    });

    $('btnRefreshScreen').addEventListener('click', function () {
      fetchScreenshot();
    });

    previewBox.addEventListener('click', async function (ev) {
      if (!chkTap.checked) return;
      const img = $('previewImg');
      if (img.hidden) return;
      const rect = img.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;

      const nx = Math.max(0, Math.min(1, (ev.clientX - rect.left) / rect.width));
      const ny = Math.max(0, Math.min(1, (ev.clientY - rect.top) / rect.height));

      const rippleHost = $('previewRippleLayer') || previewBox;
      if (rippleHost && !isLanReducedMotion()) {
        const boxRect = rippleHost.getBoundingClientRect();
        const dot = document.createElement('span');
        dot.className = 'tap-ripple';
        dot.style.left = Math.round(ev.clientX - boxRect.left) + 'px';
        dot.style.top = Math.round(ev.clientY - boxRect.top) + 'px';
        rippleHost.appendChild(dot);
        setTimeout(function () {
          if (dot.parentNode) dot.parentNode.removeChild(dot);
        }, 520);
      }

      await apiPost('/api/action', { action: 'tap', payload: { nx: nx, ny: ny } });
      setTimeout(fetchScreenshot, 480);
    });

    // Các nút hành động trực tiếp [data-action]
    const actionBtns = document.querySelectorAll('[data-action]');
    for (let i = 0; i < actionBtns.length; i++) {
      actionBtns[i].addEventListener('click', async function () {
        const btnEl = this;
        const act = btnEl.getAttribute('data-action');
        if (act === 'connect_now') {
          const cfg = state.currentConfig || {};
          if (!cfg.username || !cfg.hasPassword) {
            switchTab('settings');
            setTimeout(function () { $('cfgUsername').focus(); }, 60);
            showToast('Hãy nhập Tên đăng nhập và Mật khẩu trước khi mở màn hình TV.', false);
            return;
          }
        }
        const boxTitle = ($('headerDeviceName') && $('headerDeviceName').textContent) || 'TV Box này';
        if (act === 'relogin') {
          const ok = await openLanDangerConfirm({
            title: 'Đăng nhập lại (xoá phiên Web hiện tại)?',
            targetLabel: boxTitle,
            consequences: ['Phiên đăng nhập Web hiện tại trên TV Box sẽ bị xoá để đăng nhập lại từ đầu (gián đoạn quẹt thẻ vài giây).'],
            checks: ['Tôi xác nhận xoá phiên hiện tại và đăng nhập lại trên ' + boxTitle + '.'],
            confirmLabel: 'Đăng nhập lại'
          });
          if (!ok) return;
        } else if (act === 'hard_reload') {
          const ok = await openLanDangerConfirm({
            title: 'Xoá bộ nhớ tạm & Tải lại Web trên TV Box?',
            targetLabel: boxTitle,
            consequences: ['Xoá toàn bộ cache trình duyệt WebView trên TV Box và tải lại trang từ máy chủ.'],
            checks: ['Tôi xác nhận xoá bộ nhớ tạm và tải lại Web trên ' + boxTitle + '.'],
            confirmLabel: 'Xoá cache & Tải lại'
          });
          if (!ok) return;
        } else if (act === 'logout_web') {
          const ok = await openLanDangerConfirm({
            title: 'Đăng xuất tài khoản trường trên TV Box?',
            targetLabel: boxTitle,
            consequences: ['TV Box sẽ thoát khỏi tài khoản trường đang mở trên màn hình Đón Trả và dừng nhận quẹt thẻ trực tuyến cho tới khi đăng nhập lại.'],
            checks: ['Tôi xác nhận đăng xuất tài khoản trường trên ' + boxTitle + '.'],
            confirmLabel: 'Đăng xuất ngay'
          });
          if (!ok) return;
        }
        const run = function () {
          return withButtonBusy(btnEl, 'Đang xử lý...', async function () {
            const res = await apiPost('/api/action', { action: act }, run);
            if (res) {
              showToast(res.message || 'Đã gửi lệnh tới TV Box.', false);
              setTimeout(fetchStatus, 350);
              setTimeout(fetchScreenshot, 700);
            }
          });
        };
        run();
      });
    }

    // Chuyển nhanh giữa 3 hệ thống Web (Đón Trả mặc định / Điểm Danh / PALUZZ) trên Ngăn 1
    const domainBtns = document.querySelectorAll('[data-domain]');
    for (let i = 0; i < domainBtns.length; i++) {
      domainBtns[i].addEventListener('click', function () {
        const nextDomain = this.getAttribute('data-domain') || DEFAULT_DOMAIN;
        const cfg = state.currentConfig || {};
        const hasCreds = !!(cfg.username && cfg.hasPassword);
        const run = async function () {
          const res = await apiPost('/api/config', {
            targetUrl: nextDomain,
            keepExistingPassword: true,
            connectNow: hasCreds
          }, run);
          if (res) {
            const prof = DOMAIN_PROFILES[nextDomain] || DOMAIN_PROFILES[DEFAULT_DOMAIN];
            showToast(
              hasCreds
                ? ('Đã chuyển TV Box sang hệ thống ' + prof.shortName + ' (' + prof.hostLabel + ').')
                : ('Đã chọn hệ thống ' + prof.shortName + ' — hãy nhập tài khoản để đăng nhập.'),
              false
            );
            state.isSettingsDirty = false;
            fetchStatus();
            setTimeout(fetchScreenshot, 1100);
          }
        };
        run();
      });
    }

    // Chọn trang hiển thị trên TV
    const routeGrid = $('routeGrid');
    if (routeGrid) {
      routeGrid.addEventListener('click', function (ev) {
        const btn = ev.target && ev.target.closest ? ev.target.closest('[data-route]') : null;
        if (!btn) return;
        const route = btn.getAttribute('data-route');
        const titleEl = btn.querySelector('.route-title');
        const friendlyName = titleEl ? titleEl.textContent : route;
        const run = async function () {
          const res = await apiPost('/api/web/navigate', {
            route: route,
            saveAsDefault: true
          }, run);
          if (res) {
            showToast('Đã mở "' + friendlyName + '" trên màn hình TV.', false);
            fetchStatus();
            setTimeout(fetchScreenshot, 900);
          }
        };
        run();
      });
    }

    // Quẹt thẻ kiểm tra từ xa
    $('cardScanForm').addEventListener('submit', function (ev) {
      ev.preventDefault();
      const input = $('cardCodeInput');
      const code = input.value.trim();
      if (!code) {
        input.focus();
        return;
      }
      const sendBtn = $('btnSendCard');
      const run = function () {
        return withButtonBusy(sendBtn, 'Đang gửi...', async function () {
          const res = await apiPost('/api/card-scan', { cardCode: code, submit: true }, run);
          if (res) {
            input.value = '';
            input.focus();
            showToast(res.message || 'Đã gửi mã thẻ tới TV Box.', false);
            setTimeout(fetchScreenshot, 600);
          }
        });
      };
      run();
    });

    // Cụm phím D-Pad, Cuộn & Thu phóng
    const keyBtns = document.querySelectorAll('[data-key]');
    for (let i = 0; i < keyBtns.length; i++) {
      keyBtns[i].addEventListener('click', function () {
        const k = this.getAttribute('data-key');
        const run = async function () {
          await apiPost('/api/action', { action: 'key', payload: { key: k } }, run);
          setTimeout(fetchScreenshot, 450);
        };
        run();
      });
    }

    const scrollBtns = document.querySelectorAll('[data-scroll]');
    for (let i = 0; i < scrollBtns.length; i++) {
      scrollBtns[i].addEventListener('click', function () {
        const dy = Number(this.getAttribute('data-scroll')) || 300;
        const run = async function () {
          await apiPost('/api/action', { action: 'scroll', payload: { dx: 0, dy: dy } }, run);
          setTimeout(fetchScreenshot, 450);
        };
        run();
      });
    }

    const zoomBtns = document.querySelectorAll('[data-zoom]');
    for (let i = 0; i < zoomBtns.length; i++) {
      zoomBtns[i].addEventListener('click', function () {
        const z = Number(this.getAttribute('data-zoom')) || 100;
        const run = async function () {
          const res = await apiPost('/api/action', { action: 'zoom', payload: { zoomPercent: z } }, run);
          if (res) {
            fetchStatus();
            setTimeout(fetchScreenshot, 500);
          }
        };
        run();
      });
    }

    // Ngăn 2: Tài khoản & Cài đặt
    const dirtyIds = [
      'cfgDomainPreset',
      'cfgUsername',
      'cfgPassword',
      'cfgDeviceName',
      'cfgCountdown',
      'cfgTargetUrl',
      'cfgAutoRoute',
      'chkKioskWatchdog',
      'cfgCentralServerUrl',
      'cfgSchoolGroup'
    ];
    dirtyIds.forEach(function (id) {
      const el = $(id);
      if (el) {
        el.addEventListener('input', function () {
          state.isSettingsDirty = true;
        });
        el.addEventListener('change', function () {
          state.isSettingsDirty = true;
        });
      }
    });

    const presetSelect = $('cfgDomainPreset');
    if (presetSelect) {
      presetSelect.addEventListener('change', function () {
        if (this.value !== 'custom') {
          $('cfgTargetUrl').value = this.value;
          syncAutoRouteSelectOptions(this.value, $('cfgAutoRoute').value);
        }
      });
    }

    $('cfgTargetUrl').addEventListener('input', function () {
      const detected = detectDomainPreset(this.value);
      if (presetSelect) {
        presetSelect.value = detected;
      }
      syncAutoRouteSelectOptions(this.value, $('cfgAutoRoute').value);
    });

    $('btnTogglePass').addEventListener('click', function () {
      const pw = $('cfgPassword');
      const isPw = pw.type === 'password';
      pw.type = isPw ? 'text' : 'password';
      this.textContent = isPw ? 'Ẩn' : 'Hiện';
    });

    async function submitSettings(connectNow, triggerBtn) {
      const presetVal = $('cfgDomainPreset') ? $('cfgDomainPreset').value : '';
      const rawTarget = $('cfgTargetUrl').value.trim();
      const chosenTarget = (presetVal && presetVal !== 'custom')
        ? presetVal
        : (rawTarget || '');
      const cleanSchool = $('cfgSchoolGroup') ? $('cfgSchoolGroup').value.trim() : '';
      const cleanDevName = $('cfgDeviceName').value.trim();
      const cleanUser = $('cfgUsername').value.trim();
      const rawPass = $('cfgPassword').value;
      const cleanRoute = ($('cfgAutoRoute').value || '').trim();
      const hasSavedPass = !!(state.currentConfig && state.currentConfig.hasPassword);
      const valBox = $('lanSettingsValidationBox');
      if (valBox) valBox.hidden = true;

      const missing = [];
      let focusEl = null;
      const pushMiss = function (lbl, el) {
        missing.push(lbl);
        if (!focusEl && el) focusEl = el;
      };
      if (!/^https?:\/\/.+/i.test(chosenTarget)) {
        pushMiss('1. Hệ thống Web của trường', $('cfgDomainPreset'));
      }
      if (!cleanSchool) {
        pushMiss('2. Trường / Đơn vị & Phân hiệu', $('cfgSchoolGroup'));
      }
      const normDev = cleanDevName.toLowerCase();
      if (!cleanDevName || normDev === 'tv box' || normDev === 'tv box đón trả' || normDev === 'tv box don tra') {
        pushMiss('3. Tên riêng & Vị trí cổng TV Box', $('cfgDeviceName'));
      }
      if (!cleanUser) {
        pushMiss('4. Tài khoản đăng nhập trường', $('cfgUsername'));
      }
      if (!rawPass.trim() && !hasSavedPass) {
        pushMiss('5. Mật khẩu trường', $('cfgPassword'));
      }
      if (!cleanRoute) {
        pushMiss('6. Màn hình tự mở trên TV', $('cfgAutoRoute'));
      }
      if (missing.length > 0) {
        const msg = 'Vui lòng nhập đầy đủ thông tin bắt buộc còn thiếu: ' + missing.join(', ') + '.';
        if (valBox) {
          valBox.textContent = msg;
          valBox.hidden = false;
        }
        showToast(msg, true);
        if (focusEl && typeof focusEl.focus === 'function') focusEl.focus();
        return;
      }

      const payload = {
        username: cleanUser,
        password: rawPass,
        keepExistingPassword: true,
        deviceName: cleanDevName,
        countdownSeconds: Number($('cfgCountdown').value) || 30,
        targetUrl: chosenTarget,
        autoRouteAfterLogin: cleanRoute,
        kioskWatchdogEnabled: $('chkKioskWatchdog').checked,
        centralServerUrl: $('cfgCentralServerUrl') ? $('cfgCentralServerUrl').value.trim() : '',
        schoolGroup: cleanSchool,
        connectNow: connectNow
      };
      const applyToAllBoxes = !!(
        $('chkApplyConfigAllPeers') &&
        !$('applyAllBoxesRow').hidden &&
        $('chkApplyConfigAllPeers').checked
      );
      if (applyToAllBoxes) {
        const ok = await openLanDangerConfirm({
          title: 'Ghi đè Tài khoản & Hệ thống cho TẤT CẢ TV Box trong mạng LAN?',
          targetLabel: 'Toàn bộ TV Box PM Quẹt thẻ đang trực tuyến trong mạng LAN',
          consequences: [
            'Áp dụng Hệ thống (' + chosenTarget + ') và Tài khoản (' + (payload.username || 'giữ nguyên') + ') sang toàn bộ các TV Box khác cùng mạng LAN.',
            'Tên vị trí riêng của từng TV Box vẫn được giữ nguyên.'
          ],
          checks: [
            'Tôi đã kiểm tra các TV Box trong mạng LAN đều thuộc cùng trường/đơn vị này.',
            'Tôi xác nhận đồng bộ tài khoản hàng loạt qua mạng LAN.'
          ],
          confirmLabel: 'Áp dụng cho tất cả Box'
        });
        if (!ok) return;
      }
      await withButtonBusy(triggerBtn, 'Đang lưu...', async function () {
        const res = await apiPost('/api/config', payload, function () {
          submitSettings(connectNow, triggerBtn);
        });
        if (res) {
          if (applyToAllBoxes) {
            const otherTargets = state.peers
              .filter(function (p) {
                return p.online !== false && isControllableCardReaderPeer(p) && getPeerRoutingKey(p) !== state.selectedPeerKey;
              })
              .map(function (p) {
                return p.isSelf ? 'self' : getPeerRoutingKey(p);
              });
            if (otherTargets.length > 0) {
              const sharedPayload = {
                username: payload.username,
                password: payload.password,
                keepExistingPassword: true,
                targetUrl: payload.targetUrl,
                autoRouteAfterLogin: payload.autoRouteAfterLogin,
                kioskWatchdogEnabled: payload.kioskWatchdogEnabled,
                centralServerUrl: payload.centralServerUrl,
                schoolGroup: payload.schoolGroup,
                connectNow: connectNow
              };
              const batchRes = await apiPost('/api/peers/batch', {
                targets: otherTargets,
                endpoint: '/api/config',
                payload: sharedPayload,
                pins: state.pinsByDevice
              });
              if (batchRes) {
                showToast('Đã đồng bộ tài khoản sang thêm ' + (batchRes.successCount || 0) + ' TV Box trong mạng LAN.', false);
              }
            }
          }
          $('cfgPassword').value = '';
          state.isSettingsDirty = false;
          showToast(res.message || 'Đã lưu cài đặt thành công.', false);
          fetchStatus();
          fetchPeers();
          if (connectNow) {
            switchTab('control');
          }
        }
      });
    }

    $('settingsForm').addEventListener('submit', function (ev) {
      ev.preventDefault();
      if (state.allMandatoryPermsGranted === false) {
        showToast('Phải bật hết toàn bộ quyền hệ thống trên TV Box mới cho phép đăng nhập!', true);
        return;
      }
      submitSettings(true, $('btnSaveAndConnect'));
    });

    $('btnSaveOnly').addEventListener('click', function () {
      if (state.allMandatoryPermsGranted === false) {
        showToast('Phải bật hết toàn bộ quyền hệ thống trên TV Box mới cho phép lưu tài khoản!', true);
        return;
      }
      submitSettings(false, $('btnSaveOnly'));
    });

    const centralPresetBtns = document.querySelectorAll('[data-central-preset]');
    for (let i = 0; i < centralPresetBtns.length; i++) {
      centralPresetBtns[i].addEventListener('click', function () {
        const inp = $('cfgCentralServerUrl');
        if (!inp) return;
        inp.value = this.getAttribute('data-central-preset') || '';
        state.isSettingsDirty = true;
        inp.focus();
      });
    }

    $('btnSetPin').addEventListener('click', function () {
      const newPin = $('cfgNewPin').value.trim();
      if (!newPin) {
        showToast('Hãy nhập mã PIN muốn đặt vào ô trước khi bấm Đặt PIN.', true);
        return;
      }
      const run = async function () {
        const res = await apiPost('/api/config', { newPin: newPin, keepExistingPassword: true }, run);
        if (res) {
          setActivePin(newPin);
          $('cfgNewPin').value = '';
          showToast('Đã bật khóa Mã PIN bảo vệ.', false);
          fetchStatus();
        }
      };
      run();
    });

    $('btnClearPin').addEventListener('click', async function () {
      const boxTitle = ($('headerDeviceName') && $('headerDeviceName').textContent) || 'TV Box này';
      const ok = await openLanDangerConfirm({
        title: 'Gỡ bỏ khóa Mã PIN bảo vệ trang điều khiển LAN?',
        targetLabel: boxTitle,
        consequences: ['Sau khi bỏ khóa PIN, mọi máy tính/điện thoại kết nối chung mạng LAN với trường đều có thể mở trang điều khiển của TV Box này mà không cần nhập PIN.'],
        checks: ['Tôi hiểu rủi ro bảo mật nội bộ và xác nhận gỡ khóa Mã PIN.'],
        confirmLabel: 'Bỏ khóa Mã PIN'
      });
      if (!ok) return;
      const run = async function () {
        const res = await apiPost('/api/config', { newPin: '', keepExistingPassword: true }, run);
        if (res) {
          setActivePin('');
          $('cfgNewPin').value = '';
          showToast('Đã gỡ khóa Mã PIN.', false);
          fetchStatus();
        }
      };
      run();
    });

    // Ngăn 3: Cập nhật GitHub & Quản lý LAN
    $('otaRepoInput').addEventListener('input', function () {
      state.isOtaRepoDirty = true;
    });

    $('btnCheckUpdate').addEventListener('click', function () {
      const btn = this;
      const repo = $('otaRepoInput').value.trim();
      const token = $('otaTokenInput').value.trim();
      const run = function () {
        return withButtonBusy(btn, 'Đang kiểm tra...', async function () {
          const res = await apiPost('/api/update/check', {
            githubRepo: repo,
            githubToken: token,
            keepExistingGithubToken: true
          }, run);
          if (res) {
            state.isOtaRepoDirty = false;
            $('otaTokenInput').value = '';
            showToast(res.message || 'Đang kiểm tra bản mới trên GitHub...', false);
            setTimeout(fetchStatus, 900);
          }
        });
      };
      run();
    });

    $('btnInstallUpdate').addEventListener('click', function () {
      const upd = state.currentUpdate || {};
      const force = !upd.updateAvailable && !!upd.apkDownloadUrl;
      const run = async function () {
        const res = await apiPost('/api/update/install', { forceInstall: force, apkUrl: '' }, run);
        if (res) {
          showToast(res.message || 'Đang tải gói cập nhật về TV Box...', false);
          setTimeout(fetchStatus, 600);
        }
      };
      run();
    });

    $('chkAutoInstallOta').addEventListener('change', function () {
      const enabled = this.checked;
      const run = async function () {
        const res = await apiPost('/api/config', {
          autoInstallUpdate: enabled,
          autoCheckUpdate: true,
          keepExistingPassword: true
        }, run);
        if (res) {
          showToast(enabled ? 'Đã bật tự động cập nhật từ GitHub.' : 'Đã tắt tự động cập nhật.', false);
        }
      };
      run();
    });

    $('btnSaveOtaRepo').addEventListener('click', function () {
      const repo = $('otaRepoInput').value.trim();
      const token = $('otaTokenInput').value.trim();
      const run = async function () {
        const res = await apiPost('/api/config', {
          githubRepo: repo,
          githubToken: token,
          keepExistingGithubToken: true,
          keepExistingPassword: true
        }, run);
        if (res) {
          state.isOtaRepoDirty = false;
          $('otaTokenInput').value = '';
          showToast('Đã lưu địa chỉ kho nguồn GitHub.', false);
          fetchStatus();
        }
      };
      run();
    });

    $('btnScanPeers').addEventListener('click', function () {
      triggerActiveLanScan(this);
    });

    $('addPeerForm').addEventListener('submit', async function (ev) {
      ev.preventDefault();
      const input = $('addPeerInput');
      const addr = input.value.trim();
      if (!addr) return;
      const res = await apiPost('/api/peers/manual', { address: addr });
      if (res) {
        input.value = '';
        showToast(res.message || 'Đã thêm TV Box vào danh sách.', false);
        fetchPeers();
      }
    });

    const treeModeBtns = document.querySelectorAll('[data-tree-mode]');
    for (let i = 0; i < treeModeBtns.length; i++) {
      treeModeBtns[i].addEventListener('click', function () {
        state.lanTreeMode = this.getAttribute('data-tree-mode') || 'HOST_SOFTWARE';
        renderPeersUi();
      });
    }

    const btnTreeExpandAll = $('btnTreeExpandAll');
    if (btnTreeExpandAll) {
      btnTreeExpandAll.addEventListener('click', function () {
        state.collapsedTreeNodes = {};
        renderPeersUi();
      });
    }

    const btnTreeCollapseAll = $('btnTreeCollapseAll');
    if (btnTreeCollapseAll) {
      btnTreeCollapseAll.addEventListener('click', function () {
        const nextCollapsed = {};
        const list = getEffectivePeersList();
        const grpMap = {};
        list.forEach(function (p) { grpMap[resolvePeerGroup(p)] = true; });
        const grpKeys = Object.keys(grpMap);
        const multiGrp = grpKeys.length > 1 || (grpKeys.length === 1 && grpKeys[0] !== 'Chưa phân nhóm');
        list.forEach(function (p) {
          const subnet = resolvePeerLanSubnet(p);
          const grp = resolvePeerGroup(p);
          const rk = 'lan:' + (multiGrp ? (subnet + '::' + grp) : subnet);
          nextCollapsed[rk + '|host:' + resolvePeerHostKey(p)] = true;
          nextCollapsed[rk + '|sw:' + resolvePeerSoftwareMeta(p).key] = true;
        });
        state.collapsedTreeNodes = nextCollapsed;
        renderPeersUi();
      });
    }

    const peerSearchEl = $('peerSearchInput');
    if (peerSearchEl) {
      peerSearchEl.addEventListener('input', function () {
        state.lanPeerSearch = peerSearchEl.value || '';
        renderPeersUi();
      });
    }

    const btnLanSelectAll = $('btnLanSelectAll');
    if (btnLanSelectAll) {
      btnLanSelectAll.addEventListener('click', function () {
        state.peers.forEach(function (p) {
          if (p.online !== false && isControllableCardReaderPeer(p)) {
            const g = resolvePeerGroup(p);
            if (
              state.lanGroupFilter === 'ALL' ||
              state.lanGroupFilter === '__APP_CR__' ||
              g === state.lanGroupFilter
            ) {
              state.checkedPeerTargets[getPeerBatchTargetKey(p)] = true;
            }
          }
        });
        state.lastPeersSignature = '';
        renderPeersUi();
      });
    }

    const btnLanClearSelect = $('btnLanClearSelect');
    if (btnLanClearSelect) {
      btnLanClearSelect.addEventListener('click', function () {
        state.checkedPeerTargets = {};
        renderPeersUi();
      });
    }

    async function runBatchForSelected(actionName, actionPayload) {
      const chosen = getCheckedLanPeers();
      if (!chosen.length) {
        showToast('Hãy tích chọn ít nhất 1 TV Box trong danh sách trước khi gửi lệnh.', true);
        return;
      }
      const targets = chosen.map(function (p) { return getPeerBatchTargetKey(p); });
      const res = await apiPost('/api/peers/batch', {
        targets: targets,
        endpoint: '/api/action',
        payload: { action: actionName, payload: actionPayload || {} },
        pins: state.pinsByDevice
      });
      if (res) {
        showToast(res.message || ('Đã gửi lệnh tới ' + targets.length + ' TV Box đã chọn.'), false);
        setTimeout(fetchPeers, 800);
      }
    }

    $('btnBatchOpenAll').addEventListener('click', function () {
      runBatchForSelected('connect_now');
    });

    $('btnBatchReloadAll').addEventListener('click', function () {
      runBatchForSelected('reload');
    });

    const btnBatchSyncDomain = $('btnBatchSyncDomain');
    if (btnBatchSyncDomain) {
      btnBatchSyncDomain.addEventListener('click', async function () {
        const cfg = state.currentConfig || {};
        const chosen = getCheckedLanPeers();
        if (!chosen.length) {
          showToast('Hãy tích chọn ít nhất 1 TV Box trong danh sách trước khi đồng bộ.', true);
          return;
        }
        const ok = await openLanDangerConfirm({
          title: 'Ghi đè Hệ thống & Trang hiển thị sang ' + chosen.length + ' TV Box đã chọn?',
          targetLabel: chosen.length + ' TV Box PM Quẹt thẻ trong mạng LAN',
          consequences: [
            'Áp dụng Hệ thống (' + (cfg.targetUrl || DEFAULT_DOMAIN) + ') và Trang mở mặc định (' + (cfg.autoRouteAfterLogin || '/check-in-out') + ') cho ' + chosen.length + ' TV Box.',
            'Các TV Box đã chọn sẽ chuyển sang trang mới ngay lập tức.'
          ],
          checks: ['Tôi đã kiểm tra danh sách ' + chosen.length + ' TV Box và xác nhận đồng bộ.'],
          confirmLabel: 'Đồng bộ ' + chosen.length + ' máy'
        });
        if (!ok) return;
        const targets = chosen.map(function (p) { return getPeerBatchTargetKey(p); });
        const res = await apiPost('/api/peers/batch', {
          targets: targets,
          endpoint: '/api/config',
          payload: {
            targetUrl: cfg.targetUrl || DEFAULT_DOMAIN,
            autoRouteAfterLogin: cfg.autoRouteAfterLogin || '/check-in-out',
            keepExistingPassword: true,
            connectNow: true
          },
          pins: state.pinsByDevice
        });
        if (res) {
          showToast(res.message || ('Đã đồng bộ hệ thống & trang hiển thị cho ' + targets.length + ' TV Box đã chọn.'), false);
          setTimeout(fetchPeers, 900);
        }
      });
    }

    $('btnClearLogs').addEventListener('click', async function () {
      const boxTitle = ($('headerDeviceName') && $('headerDeviceName').textContent) || 'TV Box này';
      const ok = await openLanDangerConfirm({
        title: 'Xóa nhật ký hoạt động trên TV Box?',
        targetLabel: boxTitle,
        consequences: ['Toàn bộ nhật ký chẩn đoán đang lưu tạm trong bộ nhớ TV Box sẽ bị xóa sạch.'],
        checks: ['Tôi xác nhận xóa danh sách nhật ký hoạt động trên ' + boxTitle + '.'],
        confirmLabel: 'Xóa nhật ký'
      });
      if (!ok) return;
      const run = async function () {
        const res = await apiPost('/api/action', { action: 'clear_logs' }, run);
        if (res) fetchStatus();
      };
      run();
    });

    function buildAuthenticatedGetUrl(basePath) {
      const params = [];
      const pin = getActivePin();
      if (pin) params.push('pin=' + encodeURIComponent(pin));
      if (state.selectedPeerKey && state.selectedPeerKey !== state.selfDeviceId) {
        params.push('peer=' + encodeURIComponent(state.selectedPeerKey));
      }
      params.push('t=' + Date.now());
      return basePath + '?' + params.join('&');
    }

    if ($('btnSyncOfflineNow')) {
      $('btnSyncOfflineNow').addEventListener('click', function () {
        const btn = this;
        const run = function () {
          return withButtonBusy(btn, 'Đang đẩy bù...', async function () {
            const res = await apiPost('/api/action', { action: 'sync_offline_now' }, run);
            if (res) {
              showToast(res.message || 'Đã gửi lệnh đồng bộ thẻ ngoại tuyến.', false);
              setTimeout(fetchStatus, 700);
            }
          });
        };
        run();
      });
    }

    if ($('btnClearRamSoft')) {
      $('btnClearRamSoft').addEventListener('click', function () {
        const btn = this;
        const run = function () {
          return withButtonBusy(btn, 'Đang dọn RAM...', async function () {
            const res = await apiPost('/api/action', { action: 'clear_ram_soft' }, run);
            if (res) {
              showToast(res.message || 'Đã dọn RAM trình duyệt trên TV Box.', false);
              setTimeout(fetchStatus, 600);
            }
          });
        };
        run();
      });
    }

    if ($('btnExportOfflineCsv')) {
      $('btnExportOfflineCsv').addEventListener('click', async function () {
        const url = buildAuthenticatedGetUrl('/api/offline-cards/csv');
        try {
          const resp = await fetch(url, { headers: buildHeaders(false) });
          if (resp.status === 401) {
            openPinModal(function () { $('btnExportOfflineCsv').click(); });
            return;
          }
          if (!resp.ok) {
            showToast('Không tải được danh sách thẻ ngoại tuyến (HTTP ' + resp.status + ').', true);
            return;
          }
          const blob = await resp.blob();
          const a = document.createElement('a');
          a.href = URL.createObjectURL(blob);
          a.download = 'the_ngoai_tuyen_' + (state.selfDeviceId || 'tvbox') + '.csv';
          document.body.appendChild(a);
          a.click();
          document.body.removeChild(a);
          setTimeout(function () { URL.revokeObjectURL(a.href); }, 3000);
          showToast('Đã tải tệp CSV danh sách thẻ ngoại tuyến.', false);
        } catch (_) {
          showToast('Không kết nối được tới TV Box.', true);
        }
      });
    }

    if ($('btnExportBoxBackup')) {
      $('btnExportBoxBackup').addEventListener('click', async function () {
        const url = buildAuthenticatedGetUrl('/api/backup/export');
        try {
          const resp = await fetch(url, { headers: buildHeaders(false) });
          if (resp.status === 401) {
            openPinModal(function () { $('btnExportBoxBackup').click(); });
            return;
          }
          if (!resp.ok) {
            showToast('Không xuất được bản sao lưu (HTTP ' + resp.status + ').', true);
            return;
          }
          const blob = await resp.blob();
          const a = document.createElement('a');
          a.href = URL.createObjectURL(blob);
          a.download = 'cardreader_backup_' + (state.selectedPeerKey || state.selfDeviceId || 'tvbox') + '.json';
          document.body.appendChild(a);
          a.click();
          document.body.removeChild(a);
          setTimeout(function () { URL.revokeObjectURL(a.href); }, 3000);
          showToast('Đã tải tệp sao lưu cấu hình TV Box.', false);
        } catch (_) {
          showToast('Không kết nối được tới TV Box.', true);
        }
      });
    }

    if ($('btnImportBoxBackup') && $('boxBackupFileInput')) {
      $('btnImportBoxBackup').addEventListener('click', function () {
        $('boxBackupFileInput').value = '';
        $('boxBackupFileInput').click();
      });
      $('boxBackupFileInput').addEventListener('change', function () {
        const file = this.files && this.files[0];
        if (!file) return;
        const reader = new FileReader();
        reader.onload = function () {
          let parsed = null;
          try {
            parsed = JSON.parse(String(reader.result || ''));
          } catch (_) {
            showToast('Tệp JSON không hợp lệ.', true);
            return;
          }
          const boxTitle = ($('headerDeviceName') && $('headerDeviceName').textContent) || 'TV Box này';
          openLanDangerConfirm({
            title: 'Khôi phục & ghi đè cấu hình TV Box từ tệp sao lưu?',
            targetLabel: boxTitle + ' ← ' + file.name,
            consequences: ['Toàn bộ cài đặt hệ thống, tài khoản trường và trang mặc định hiện tại trên TV Box sẽ bị ghi đè theo tệp sao lưu JSON này.'],
            checks: [
              'Tôi đã kiểm tra đúng tệp sao lưu của trường/đơn vị.',
              'Tôi xác nhận ghi đè cấu hình từ tệp sao lưu lên ' + boxTitle + '.'
            ],
            confirmLabel: 'Khôi phục & Ghi đè'
          }).then(function (ok) {
            if (!ok) return;
            const run = async function () {
              const res = await apiPost('/api/backup/import', {
                backup: parsed,
                restoreDeviceId: false,
                connectNow: false
              }, run);
              if (res) {
                state.isSettingsDirty = false;
                showToast(res.message || 'Đã khôi phục cấu hình TV Box thành công!', false);
                fetchStatus();
                fetchPeers();
              }
            };
            run();
          });
        };
        reader.readAsText(file, 'utf-8');
      });
    }

    if ($('btnColdRestartApp')) {
      $('btnColdRestartApp').addEventListener('click', async function () {
        const boxTitle = ($('headerDeviceName') && $('headerDeviceName').textContent) || 'TV Box này';
        const ok = await openLanDangerConfirm({
          title: 'Mở lại toàn bộ tiến trình ứng dụng Đón Trả?',
          targetLabel: boxTitle,
          consequences: ['Ứng dụng trên TV Box sẽ đóng hoàn toàn tiến trình hiện tại và tự mở thẳng lại màn hình Đón Trả sau khoảng 2–3 giây.'],
          checks: ['Tôi xác nhận mở lại tiến trình ứng dụng trên ' + boxTitle + '.'],
          confirmLabel: 'Mở lại tiến trình App'
        });
        if (!ok) return;
        const run = async function () {
          const res = await apiPost('/api/action', { action: 'reset_app', payload: {} }, run);
          if (res) showToast(res.message || 'Đang mở lại tiến trình ứng dụng...', false);
        };
        run();
      });
    }

    if ($('btnResetPeripherals')) {
      $('btnResetPeripherals').addEventListener('click', function () {
        const run = async function () {
          const res = await apiPost('/api/action', { action: 'reset_peripherals', payload: {} }, run);
          if (res) showToast(res.message || 'Đã làm mới đầu đọc USB & đăng nhập lại phiên Web.', false);
        };
        run();
      });
    }

    if ($('btnFactoryResetApp')) {
      $('btnFactoryResetApp').addEventListener('click', async function () {
        const boxTitle = ($('headerDeviceName') && $('headerDeviceName').textContent) || 'TV Box này';
        const ok = await openLanDangerConfirm({
          title: 'KHÔI PHỤC GỐC — Xóa sạch tài khoản trường trên TV Box?',
          targetLabel: boxTitle,
          consequences: [
            'Xóa sạch tài khoản trường cũ và toàn bộ phiên đăng nhập Web trên TV Box.',
            'Vẫn giữ nguyên Mã định danh cứng của Box và kết nối Web Tổng để kỹ thuật viên nạp trường mới.'
          ],
          checks: [
            'Tôi hiểu thao tác này sẽ xóa tài khoản trường hiện tại trên TV Box.',
            'Tôi xác nhận thực hiện Khôi phục gốc cấu hình trường trên ' + boxTitle + '.'
          ],
          confirmLabel: 'Khôi phục gốc xóa TK'
        });
        if (!ok) return;
        const run = async function () {
          const res = await apiPost('/api/action', { action: 'factory_reset_app', payload: {} }, run);
          if (res) {
            showToast(res.message || 'Đã khôi phục gốc cấu hình App.', false);
            fetchStatus(false);
          }
        };
        run();
      });
    }

    if ($('btnToggleSystemHome')) {
      $('btnToggleSystemHome').addEventListener('click', function () {
        const run = async function () {
          const res = await apiPost('/api/action', { action: 'set_system_home', payload: { enabled: true, interactive: true } }, run);
          if (res) showToast(res.message || 'Đã cập nhật chế độ Giao diện Hệ thống TV Box.', false);
        };
        run();
      });
    }

    if ($('btnOpenAndroidOsSettings')) {
      $('btnOpenAndroidOsSettings').addEventListener('click', function () {
        const run = async function () {
          const res = await apiPost('/api/action', { action: 'open_android_settings', payload: {} }, run);
          if (res) showToast(res.message || 'Đã mở Cài đặt Hệ thống Android trên TV Box.', false);
        };
        run();
      });
    }

    if ($('btnRebootBoxSystem')) {
      $('btnRebootBoxSystem').addEventListener('click', async function () {
        const stNow = (state && state.status) || {};
        const isDoNow = Boolean(stNow.isDeviceOwner || (stNow.app && stNow.app.isDeviceOwner));
        const a11yOkNow = isDoNow || Boolean(stNow.accessibilityEnabled || (stNow.app && stNow.app.accessibilityEnabled));
        const homeOkNow = isDoNow || Boolean(stNow.isDefaultHomeLauncher || stNow.systemHomeOsEnabled || (stNow.app && stNow.app.isDefaultHomeLauncher));
        const battKnown = stNow.batteryOptimizationIgnored !== undefined || (stNow.app && stNow.app.batteryOptimizationIgnored !== undefined);
        const battOkNow = isDoNow || (battKnown ? Boolean(stNow.batteryOptimizationIgnored || (stNow.app && stNow.app.batteryOptimizationIgnored)) : true);
        if (!a11yOkNow || !homeOkNow || !battOkNow) {
          const miss = [];
          if (!a11yOkNow) miss.push('Bật Trợ năng TV Box');
          if (!homeOkNow) miss.push('Cài làm Màn hình chính');
          if (!battOkNow) miss.push('Tắt tối ưu hóa Pin');
          showToast('Chưa cho phép khởi động lại TV Box — cần bật đủ 3 điều kiện trước: ' + miss.join(', ') + '.', true);
          return;
        }
        const boxTitle = ($('headerDeviceName') && $('headerDeviceName').textContent) || 'TV Box này';
        const ok = await openLanDangerConfirm({
          title: 'Khởi động lại nguồn cứng TV Box?',
          targetLabel: boxTitle,
          consequences: [
            'TV Box sẽ tắt nguồn khởi động lại toàn bộ phần cứng Android (gián đoạn quẹt thẻ khoảng 45–60 giây).',
            'Khi có điện trở lại, máy tự mở khóa và vào thẳng màn hình Đón Trả 24/7.'
          ],
          checks: [
            'Tôi đã kiểm tra đúng thiết bị ' + boxTitle + ' cần khởi động lại.',
            'Tôi xác nhận tắt/bật khởi động lại nguồn cứng TV Box.'
          ],
          confirmLabel: 'Khởi động lại nguồn Box'
        });
        if (!ok) return;
        const run = async function () {
          const res = await apiPost('/api/action', { action: 'reboot_device', payload: { lockSystemHome: true } }, run);
          if (res) showToast(res.message || 'Đang tắt nguồn & khởi động lại TV Box...', res.ok === false);
        };
        run();
      });
    }

    if ($('centralTopBadge')) {
      $('centralTopBadge').addEventListener('click', function () {
        switchTab('settings');
        const fold = $('cfgCentralServerUrl') && $('cfgCentralServerUrl').closest('details');
        if (fold) fold.open = true;
        setTimeout(function () {
          if ($('cfgCentralServerUrl')) $('cfgCentralServerUrl').focus();
        }, 60);
      });
    }

    document.addEventListener('keydown', function (ev) {
      if (ev.key === 'Escape') {
        if (_lanDangerResolver) {
          closeLanDangerConfirm(false);
          return;
        }
        if ($('pinModal') && !$('pinModal').hidden) {
          closePinModal();
        }
      }
    });
    if ($('btnShowLanPeerTree')) {
      $('btnShowLanPeerTree').addEventListener('click', function () {
        state.forceShowPeerTree = true;
        renderPeersUi();
        triggerPeerScan();
      });
    }
    $('btnCancelPinModal').addEventListener('click', closePinModal);
    $('pinModalForm').addEventListener('submit', function (ev) {
      ev.preventDefault();
      const pinVal = $('pinModalInput').value.trim();
      if (!pinVal) {
        $('pinModalError').hidden = false;
        return;
      }
      setActivePin(pinVal);
      const retry = state.pendingRetryAfterPin;
      closePinModal();
      if (typeof retry === 'function') {
        retry();
      } else {
        showToast('Đã mở khóa Mã PIN cho phiên điều khiển này.', false);
      }
    });
  }

  // =========================================================================
  // Khởi động
  // =========================================================================

  function init() {
    let savedTheme = '';
    try {
      savedTheme = localStorage.getItem(THEME_KEY) || localStorage.getItem(LEGACY_THEME_KEY) || '';
    } catch (_) {}
    if (savedTheme !== 'dark' && savedTheme !== 'light') {
      savedTheme = 'light';
    }
    window.addEventListener('storage', function (ev) {
      if ((ev.key === THEME_KEY || ev.key === LEGACY_THEME_KEY) && (ev.newValue === 'light' || ev.newValue === 'dark')) {
        applyTheme(ev.newValue);
      }
    });
    try {
      const sp = new URLSearchParams(location.search || '');
      const qd = (sp.get('device') || '').trim();
      if (qd) state.pendingQueryDevice = qd;
    } catch (_) {}
    applyTheme(savedTheme);
    bindEvents();
    stampLanCardsCascade(document);

    document.addEventListener('pointerdown', function (ev) {
      if (!ev || (typeof ev.button === 'number' && ev.button !== 0) || isLanReducedMotion()) return;
      const t = ev.target;
      if (!t || typeof t.closest !== 'function') return;
      const btn = t.closest('.btn, .nav-tab, .lan-step-card, .route-btn, .seg-btn, .fleet-pill, details.lan-drop > summary');
      if (!btn || btn.disabled) return;
      const rect = btn.getBoundingClientRect();
      if (!rect || rect.width <= 0 || rect.height <= 0) return;
      const wave = document.createElement('span');
      wave.className = 'm3-ripple-wave';
      const size = Math.max(rect.width, rect.height) * 1.15;
      wave.style.width = Math.round(size) + 'px';
      wave.style.height = Math.round(size) + 'px';
      wave.style.left = Math.round(ev.clientX - rect.left) + 'px';
      wave.style.top = Math.round(ev.clientY - rect.top) + 'px';
      btn.appendChild(wave);
      setTimeout(function () {
        if (wave.parentNode) wave.parentNode.removeChild(wave);
      }, 480);
    }, { passive: true });

    connectLocalWebSocket();
    fetchStatus();
    fetchPeers();
    fetchScreenshot();
    setTimeout(fetchPeers, 1500);
    setTimeout(fetchPeers, 3500);

    state.pollTimer = setInterval(function () {
      if (document.hidden) return;
      // Khi WebSocket đang kết nối trực tiếp tới máy này, chỉ giữ nhịp dự phòng thưa; khi điều khiển máy lân cận qua Proxy thì giữ nhịp nhanh
      const isRemotePeer = !!(state.selectedPeerKey && state.selectedPeerKey !== state.selfDeviceId);
      if (!state.wsConnected || isRemotePeer) {
        fetchStatus();
      }
    }, 2200);

    state.screenTimer = setInterval(function () {
      if (document.hidden) return;
      fetchScreenshot();
    }, 2500);

    setInterval(function () {
      if (document.hidden) return;
      if (!state.wsConnected) {
        fetchPeers();
      }
    }, 5000);

    document.addEventListener('visibilitychange', function () {
      if (!document.hidden) {
        fetchStatus();
        fetchScreenshot();
      }
    });

    document.addEventListener('click', function (ev) {
      const drop = document.getElementById('lanTopToolsDrop');
      if (!drop || !drop.open) return;
      if (!drop.contains(ev.target)) {
        drop.open = false;
      } else if (ev.target && ev.target.closest && ev.target.closest('.lan-drop-menu button')) {
        setTimeout(function () { drop.open = false; }, 0);
      }
    });
    document.addEventListener('keydown', function (ev) {
      if (ev && ev.key === 'Escape') {
        const drop = document.getElementById('lanTopToolsDrop');
        if (drop && drop.open) drop.open = false;
      }
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
