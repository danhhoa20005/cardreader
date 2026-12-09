/**
 * Giao diện Web Điều Khiển TV Box Từ Xa qua mạng LAN (http://dontra.local:8686)
 * Thiết kế trực quan, dễ dùng, dễ hiểu cho nhà trường • 100% hoạt động nội bộ kể cả khi mất Internet.
 */
(function () {
  'use strict';

  const DEFAULT_PORT = 8686;
  const DEFAULT_DOMAIN = 'https://dontrahs.com';
  const THEME_KEY = 'cr_simple_theme';
  const PIN_STORE_KEY = 'cr_simple_pins';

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
    selfDeviceId: '',
    selectedPeerKey: '',
    peers: [],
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
    lastLogSignature: '',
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
    const clean = theme === 'light' ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', clean);
    const label = $('themeLabel');
    if (label) label.textContent = clean === 'dark' ? 'Nền sáng' : 'Nền tối';
    const meta = $('metaThemeColor');
    if (meta) meta.setAttribute('content', clean === 'dark' ? '#0B1120' : '#EEF2F7');
    try {
      localStorage.setItem(THEME_KEY, clean);
    } catch (_) {}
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

  // =========================================================================
  // Hiển thị danh sách màn hình theo từng hệ thống (Đón Trả / Điểm Danh / PALUZZ)
  // =========================================================================

  function renderDomainRoutesAndOptions(targetUrl, currentUrl, autoRoute, isWebViewActive) {
    const presetKey = detectDomainPreset(targetUrl);
    const profile = getActiveDomainProfile(targetUrl);

    const titleEl = $('routeCardTitle');
    if (titleEl) {
      titleEl.textContent = presetKey === 'custom'
        ? ('Chọn Trang Hiển Thị — ' + (targetUrl || DEFAULT_DOMAIN))
        : profile.cardTitle;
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
      txt.textContent = 'LAN bình thường • Đang mất Internet (Vẫn nhận thẻ)';
    } else {
      pill.className = 'status-pill is-online';
      txt.textContent = 'Đang trực tuyến';
    }
  }

  function renderStatus(data) {
    const app = data.app || {};
    const cfg = data.config || {};
    const web = data.webview || {};
    const upd = data.update || {};
    const port = data.port || DEFAULT_PORT;

    state.currentConfig = cfg;
    state.currentUpdate = upd;
    if (!state.selfDeviceId && app.deviceId && !state.selectedPeerKey) {
      state.selfDeviceId = app.deviceId;
    }

    const effectiveTargetUrl = cfg.targetUrl || DEFAULT_DOMAIN;
    const profile = getActiveDomainProfile(effectiveTargetUrl);

    // Thanh đầu trang
    $('headerDeviceName').textContent = app.deviceName || cfg.deviceName || 'TV Box Đón Trả';
    $('headerVersion').textContent = 'v' + (app.versionName || upd.currentVersion || '1.0');
    const ip = Array.isArray(data.lanIps) && data.lanIps.length > 0 ? data.lanIps[0] : '';
    const host = data.hostname || 'dontra.local';
    $('headerAddress').textContent = ip ? (host + ':' + port + ' • IP: ' + ip + ':' + port) : (host + ':' + port);

    $('btnPinUnlock').hidden = !app.pinRequired;

    // Nhắc nhở thân thiện khi máy mới chưa cài tài khoản
    const hasCredentials = !!(cfg.username && cfg.hasPassword);
    const callout = $('firstRunCallout');
    if (callout) {
      callout.hidden = hasCredentials;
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
      scannerBadge.textContent = 'Máy quét USB: ' + scannerCount + ' đầu đọc sẵn sàng';
      scannerBadge.hidden = false;
    } else {
      scannerBadge.hidden = true;
    }

    const offlineBadge = $('tvOfflineQueueBadge');
    const pendingCards = Number(web.offlinePendingCards) || 0;
    if (pendingCards > 0) {
      offlineBadge.textContent = 'Lưu tạm chờ mạng: ' + pendingCards + ' lượt thẻ';
      offlineBadge.hidden = false;
    } else {
      offlineBadge.hidden = true;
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
        const oldUrl = state.lastScreenshotUrl;
        state.lastScreenshotUrl = nextUrl;
        img.src = nextUrl;
        img.hidden = false;
        empty.hidden = true;
        if (oldUrl) URL.revokeObjectURL(oldUrl);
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
      state.peers = Array.isArray(data.peers) ? data.peers : [];
      renderPeersUi();
    } catch (_) {
    } finally {
      state.isFetchingPeers = false;
    }
  }

  function renderPeersUi() {
    const peers = state.peers;
    const multiBar = $('multiBoxBar');
    const chipList = $('deviceChipList');
    const peerList = $('peerList');
    const batchRow = $('batchQuickRow');

    if (peers.length >= 2) {
      multiBar.hidden = false;
      batchRow.hidden = false;
      chipList.textContent = '';
      peers.forEach(function (peer) {
        const key = peer.isSelf ? '' : (peer.deviceId || (peer.ip + ':' + (peer.port || DEFAULT_PORT)));
        const active = state.selectedPeerKey === key;
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'device-chip' + (active ? ' is-active' : '');
        btn.textContent = (peer.deviceName || peer.ip || 'TV Box') + (peer.online === false ? ' (Mất kết nối)' : '');
        btn.addEventListener('click', function () {
          selectPeer(key, peer.deviceName);
        });
        chipList.appendChild(btn);
      });
    } else {
      multiBar.hidden = true;
      batchRow.hidden = true;
    }

    if (!peerList) return;
    peerList.textContent = '';
    if (!peers.length) {
      const empty = document.createElement('p');
      empty.className = 'hint';
      empty.textContent = 'Đang kết nối trực tiếp với TV Box hiện tại. Nếu trường có lắp thêm các TV Box khác cùng mạng LAN, bấm "Dò tìm máy" để hiển thị chung tại đây.';
      peerList.appendChild(empty);
      return;
    }

    peers.forEach(function (peer) {
      const key = peer.isSelf ? '' : (peer.deviceId || (peer.ip + ':' + (peer.port || DEFAULT_PORT)));
      const active = state.selectedPeerKey === key;

      const row = document.createElement('div');
      row.className = 'peer-item' + (active ? ' is-selected' : '');

      const info = document.createElement('div');
      const title = document.createElement('div');
      title.className = 'peer-name';
      title.textContent = (peer.deviceName || 'TV Box') + (peer.isSelf ? ' (Máy đang truy cập)' : '');
      const meta = document.createElement('div');
      meta.className = 'peer-meta';
      meta.textContent = (peer.ip || 'LAN') + ':' + (peer.port || DEFAULT_PORT) +
        (peer.online === false ? ' • Tạm ngắt kết nối' : ' • Đang hoạt động');
      info.appendChild(title);
      info.appendChild(meta);

      const actions = document.createElement('div');
      actions.className = 'peer-actions';

      const pickBtn = document.createElement('button');
      pickBtn.type = 'button';
      pickBtn.className = 'btn btn-sm ' + (active ? 'btn-primary' : 'btn-secondary');
      pickBtn.textContent = active ? 'Đang điều khiển' : 'Điều khiển máy này';
      pickBtn.addEventListener('click', function () {
        selectPeer(key, peer.deviceName);
      });
      actions.appendChild(pickBtn);

      if (peer.manual && !peer.isSelf) {
        const delBtn = document.createElement('button');
        delBtn.type = 'button';
        delBtn.className = 'btn btn-sm btn-outline';
        delBtn.textContent = 'Bỏ';
        delBtn.addEventListener('click', async function () {
          const res = await apiPost('/api/peers/remove', { target: key });
          if (res) {
            if (state.selectedPeerKey === key) state.selectedPeerKey = '';
            fetchPeers();
            fetchStatus();
          }
        });
        actions.appendChild(delBtn);
      }

      row.appendChild(info);
      row.appendChild(actions);
      peerList.appendChild(row);
    });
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

    const btnSetup = $('btnGoSetupAccount');
    if (btnSetup) {
      btnSetup.addEventListener('click', function () {
        switchTab('settings');
        setTimeout(function () {
          $('cfgUsername').focus();
        }, 60);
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

      const ripple = document.createElement('span');
      ripple.className = 'tap-ripple';
      ripple.style.left = (nx * 100) + '%';
      ripple.style.top = (ny * 100) + '%';
      $('previewRippleLayer').appendChild(ripple);
      setTimeout(function () {
        if (ripple.parentNode) ripple.parentNode.removeChild(ripple);
      }, 500);

      await apiPost('/api/action', { action: 'tap', payload: { nx: nx, ny: ny } });
      setTimeout(fetchScreenshot, 480);
    });

    // Các nút hành động trực tiếp [data-action]
    const actionBtns = document.querySelectorAll('[data-action]');
    for (let i = 0; i < actionBtns.length; i++) {
      actionBtns[i].addEventListener('click', function () {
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
      'chkKioskWatchdog'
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
        : (rawTarget || DEFAULT_DOMAIN);
      const payload = {
        username: $('cfgUsername').value.trim(),
        password: $('cfgPassword').value,
        keepExistingPassword: true,
        deviceName: $('cfgDeviceName').value.trim(),
        countdownSeconds: Number($('cfgCountdown').value) || 30,
        targetUrl: chosenTarget,
        autoRouteAfterLogin: $('cfgAutoRoute').value,
        kioskWatchdogEnabled: $('chkKioskWatchdog').checked,
        connectNow: connectNow
      };
      await withButtonBusy(triggerBtn, 'Đang lưu...', async function () {
        const res = await apiPost('/api/config', payload, function () {
          submitSettings(connectNow, triggerBtn);
        });
        if (res) {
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
      submitSettings(true, $('btnSaveAndConnect'));
    });

    $('btnSaveOnly').addEventListener('click', function () {
      submitSettings(false, $('btnSaveOnly'));
    });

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

    $('btnClearPin').addEventListener('click', function () {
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
      const btn = this;
      return withButtonBusy(btn, 'Đang dò tìm...', async function () {
        const res = await apiPost('/api/peers/scan', {});
        if (res) {
          showToast('Đang dò tìm các TV Box trong cùng mạng LAN...', false);
          setTimeout(fetchPeers, 1200);
        }
      });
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

    async function runBatchForAll(actionName) {
      const targets = state.peers
        .filter(function (p) { return p.online !== false; })
        .map(function (p) { return p.deviceId || (p.ip + ':' + (p.port || DEFAULT_PORT)); });
      if (!targets.length) return;
      const res = await apiPost('/api/peers/batch', {
        targets: targets,
        endpoint: '/api/action',
        payload: { action: actionName }
      });
      if (res) {
        showToast(res.message || 'Đã gửi lệnh đồng loạt tới tất cả TV Box.', false);
      }
    }

    $('btnBatchOpenAll').addEventListener('click', function () {
      runBatchForAll('connect_now');
    });

    $('btnBatchReloadAll').addEventListener('click', function () {
      runBatchForAll('reload');
    });

    $('btnClearLogs').addEventListener('click', function () {
      const run = async function () {
        const res = await apiPost('/api/action', { action: 'clear_logs' }, run);
        if (res) fetchStatus();
      };
      run();
    });

    // Modal PIN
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
      savedTheme = localStorage.getItem(THEME_KEY) || '';
    } catch (_) {}
    if (!savedTheme) {
      const prefersLight = window.matchMedia && window.matchMedia('(prefers-color-scheme: light)').matches;
      savedTheme = prefersLight ? 'light' : 'dark';
    }
    applyTheme(savedTheme);
    bindEvents();

    fetchStatus();
    fetchPeers();
    fetchScreenshot();

    state.pollTimer = setInterval(function () {
      fetchStatus();
    }, 2000);

    state.screenTimer = setInterval(function () {
      fetchScreenshot();
    }, 2500);

    setInterval(function () {
      fetchPeers();
    }, 8000);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
