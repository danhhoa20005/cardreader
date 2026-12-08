/**
 * Giao diện Web Điều Khiển TV Box Điểm Danh qua mạng LAN (http://diemdanh.local:8686)
 * Thiết kế tối giản, dễ hiểu, 100% offline-first, chống XSS tuyệt đối.
 */
(function () {
  'use strict';

  const DEFAULT_PORT = 8686;
  const THEME_KEY = 'cr_simple_theme';
  const PIN_STORE_KEY = 'cr_simple_pins';

  const state = {
    activeTab: 'control',
    selfDeviceId: '',
    selectedPeerKey: '', // '' = chính máy đang mở, hoặc deviceId / ip:port của máy khác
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
    }, 3200);
  }

  // =========================================================================
  // Giao diện Sáng / Tối & Chuyển Tab
  // =========================================================================

  function applyTheme(theme) {
    const clean = theme === 'light' ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', clean);
    const label = $('themeLabel');
    if (label) label.textContent = clean === 'dark' ? 'Sáng' : 'Tối';
    const meta = $('metaThemeColor');
    if (meta) meta.setAttribute('content', clean === 'dark' ? '#0F172A' : '#FFFFFF');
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
    pill.className = 'status-pill is-online';
    if (net && net.internetConnected === false) {
      txt.textContent = 'LAN OK • Mất Internet';
    } else {
      txt.textContent = 'Đang kết nối';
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

    // Header
    $('headerDeviceName').textContent = app.deviceName || cfg.deviceName || 'TV Box Điểm Danh';
    $('headerVersion').textContent = 'v' + (app.versionName || upd.currentVersion || '1.0');
    const ip = Array.isArray(data.lanIps) && data.lanIps.length > 0 ? data.lanIps[0] : '';
    const host = data.hostname || 'diemdanh.local';
    $('headerAddress').textContent = ip ? (host + ':' + port + ' • IP: ' + ip + ':' + port) : (host + ':' + port);

    $('btnPinUnlock').hidden = !app.pinRequired;

    // Thông báo có bản cập nhật mới
    const hasNewOta = !!upd.updateAvailable;
    $('btnUpdateNotice').hidden = !hasNewOta;
    $('tabUpdateDot').hidden = !hasNewOta;

    // Trạng thái TV ở Tab 1
    const screenBadge = $('tvScreenBadge');
    if (app.currentScreen === 'WEBVIEW') {
      screenBadge.textContent = 'Màn hình: Điểm danh';
      screenBadge.className = 'tag tag-ok';
    } else if (app.currentScreen === 'MAIN') {
      const rem = Number(app.countdownRemaining) || 0;
      screenBadge.textContent = rem > 0 ? ('Màn hình Cài đặt (' + rem + 's)') : 'Màn hình: Cài đặt';
      screenBadge.className = 'tag tag-warn';
    } else {
      screenBadge.textContent = 'Đang chạy nền';
      screenBadge.className = 'tag';
    }

    const loginBadge = $('tvLoginBadge');
    if (web.loginState === 'LOGGED_IN') {
      loginBadge.textContent = 'Tài khoản: ' + (web.loggedInUser || cfg.username || 'Đã đăng nhập');
      loginBadge.className = 'tag tag-ok';
    } else if (web.loginState === 'LOGGING_IN') {
      loginBadge.textContent = 'Đang tự động đăng nhập...';
      loginBadge.className = 'tag tag-warn';
    } else if (web.loginState === 'LOGIN_ERROR') {
      loginBadge.textContent = 'Lỗi đăng nhập';
      loginBadge.className = 'tag tag-err';
    } else {
      loginBadge.textContent = cfg.username ? ('Tài khoản: ' + cfg.username) : 'Chưa đặt tài khoản';
      loginBadge.className = 'tag';
    }

    const errBox = $('tvErrorBox');
    if (web.lastError) {
      errBox.textContent = web.lastError;
      errBox.hidden = false;
    } else {
      errBox.hidden = true;
    }

    // Đánh dấu hệ thống Điểm danh vs Đón trả & Trang đang mở
    const isDontra = String(cfg.targetUrl || web.currentUrl || '').toLowerCase().indexOf('dontrahs.com') !== -1;
    const sysBtns = document.querySelectorAll('[data-system]');
    for (let i = 0; i < sysBtns.length; i++) {
      const b = sysBtns[i];
      const bDontra = b.getAttribute('data-system').indexOf('dontrahs.com') !== -1;
      b.classList.toggle('is-active', isDontra === bDontra);
    }

    const currentPath = extractPathname(web.currentUrl);
    const routeBtns = document.querySelectorAll('[data-route]');
    for (let i = 0; i < routeBtns.length; i++) {
      const btn = routeBtns[i];
      const r = btn.getAttribute('data-route');
      const isCurrent = app.currentScreen === 'WEBVIEW' && currentPath === r;
      btn.classList.toggle('is-current', isCurrent);
      const tagEl = btn.querySelector('[data-route-tag]');
      if (tagEl) {
        tagEl.textContent = isCurrent ? 'Đang mở' : (cfg.autoRouteAfterLogin === r ? 'Mặc định' : '');
      }
    }

    // Đánh dấu mức cỡ chữ TV
    const zoom = Number(web.zoomPercent) || 100;
    const zoomBtns = document.querySelectorAll('[data-zoom]');
    for (let i = 0; i < zoomBtns.length; i++) {
      const zb = zoomBtns[i];
      const zv = Number(zb.getAttribute('data-zoom'));
      zb.classList.toggle('is-active', Math.abs(zoom - zv) <= 8);
    }

    // Điền form Cài đặt (chỉ khi người dùng không đang sửa)
    if (!state.isSettingsDirty) {
      $('cfgUsername').value = cfg.username || '';
      $('cfgDeviceName').value = cfg.deviceName || '';
      $('cfgCountdown').value = cfg.countdownSeconds || 30;
      $('cfgTargetUrl').value = cfg.targetUrl || 'http://diemdanhhs.com';
      $('cfgAutoRoute').value = cfg.autoRouteAfterLogin || '';
    }
    $('savedPassTag').hidden = !cfg.hasPassword;
    $('cfgPassword').placeholder = cfg.hasPassword
      ? 'Đang có mật khẩu — để trống nếu giữ nguyên'
      : 'Nhập mật khẩu đăng nhập...';
    $('pinHintText').textContent = cfg.hasPin
      ? 'Đang bật khóa Mã PIN bảo vệ trang điều khiển.'
      : 'Hiện không khóa mã PIN.';

    // Khu vực Cập nhật GitHub
    renderUpdateSection(upd, cfg);

    // Nhật ký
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
    $('otaMessage').textContent = upd.message || 'Bấm "Kiểm tra bản mới" để xem phiên bản mới trên GitHub.';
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
      tag.textContent = 'Đang tải...';
      tag.className = 'tag tag-warn';
      installBtn.disabled = true;
      installBtn.textContent = 'Đang tải ' + (upd.downloadProgress || 0) + '%';
    } else if (status === 'READY_TO_INSTALL' || status === 'INSTALLING' || status === 'NEEDS_PERMISSION') {
      tag.textContent = 'Chờ xác nhận trên TV';
      tag.className = 'tag tag-warn';
      installBtn.disabled = false;
      installBtn.textContent = 'Cài đặt ngay';
    } else if (status === 'UP_TO_DATE') {
      tag.textContent = 'Mới nhất';
      tag.className = 'tag tag-ok';
      installBtn.disabled = !upd.apkDownloadUrl;
      installBtn.textContent = upd.apkDownloadUrl ? 'Cài đặt lại bản này' : 'Đã là bản mới nhất';
    } else if (status === 'ERROR') {
      tag.textContent = 'Lỗi';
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
      $('otaFileLabel').textContent = upd.apkFileName || 'Đang tải gói APK...';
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
      empty.textContent = 'Chưa có nhật ký nào.';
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
        $('previewEmptyText').textContent = 'TV Box đang ở chế độ nền. Bấm "Mở Điểm Danh" để bật lên màn hình.';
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

    // Chỉ hiện thanh chọn máy trên đầu trang khi thực sự có từ 2 TV Box trở lên!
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
        btn.textContent = (peer.deviceName || peer.ip || 'TV Box') + (peer.online === false ? ' (Offline)' : '');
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
      empty.textContent = 'Đang kết nối 1 TV Box hiện tại.';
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
      title.textContent = (peer.deviceName || 'TV Box') + (peer.isSelf ? ' (Máy này)' : '');
      const meta = document.createElement('div');
      meta.className = 'peer-meta';
      meta.textContent = (peer.ip || 'LAN') + ':' + (peer.port || DEFAULT_PORT) +
        (peer.online === false ? ' • Mất kết nối' : ' • Trực tuyến');
      info.appendChild(title);
      info.appendChild(meta);

      const actions = document.createElement('div');
      actions.className = 'peer-actions';

      const pickBtn = document.createElement('button');
      pickBtn.type = 'button';
      pickBtn.className = 'btn btn-sm ' + (active ? 'btn-primary' : 'btn-secondary');
      pickBtn.textContent = active ? 'Đang chọn' : 'Chọn máy';
      pickBtn.addEventListener('click', function () {
        selectPeer(key, peer.deviceName);
      });
      actions.appendChild(pickBtn);

      if (peer.manual && !peer.isSelf) {
        const delBtn = document.createElement('button');
        delBtn.type = 'button';
        delBtn.className = 'btn btn-sm btn-ghost';
        delBtn.textContent = 'Xóa';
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
    showToast('Đang điều khiển: ' + (name || 'TV Box đã chọn'), false);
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
    // Đổi giao diện Sáng / Tối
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

    // 3 Tab chính
    const tabBtns = document.querySelectorAll('.nav-tab');
    for (let i = 0; i < tabBtns.length; i++) {
      tabBtns[i].addEventListener('click', function () {
        switchTab(this.getAttribute('data-tab'));
      });
    }

    // Chạm trực tiếp vào ảnh màn hình TV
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
      }, 600);

      await apiPost('/api/action', { action: 'tap', payload: { nx: nx, ny: ny } });
      setTimeout(fetchScreenshot, 480);
    });

    // Các nút hành động trực tiếp [data-action]
    const actionBtns = document.querySelectorAll('[data-action]');
    for (let i = 0; i < actionBtns.length; i++) {
      actionBtns[i].addEventListener('click', function () {
        const act = this.getAttribute('data-action');
        const run = async function () {
          const res = await apiPost('/api/action', { action: act }, run);
          if (res) {
            showToast(res.message || 'Đã thực hiện lệnh trên TV Box.', false);
            setTimeout(fetchStatus, 350);
            setTimeout(fetchScreenshot, 700);
          }
        };
        run();
      });
    }

    // Chuyển hệ thống Điểm danh (diemdanhhs.com) / Đón trả (dontrahs.com)
    const sysBtns = document.querySelectorAll('[data-system]');
    for (let i = 0; i < sysBtns.length; i++) {
      sysBtns[i].addEventListener('click', function () {
        const targetSystem = this.getAttribute('data-system');
        const run = async function () {
          const res = await apiPost('/api/config', {
            targetUrl: targetSystem,
            keepExistingPassword: true,
            connectNow: true
          }, run);
          if (res) {
            showToast('Đã chuyển TV sang ' + targetSystem, false);
            fetchStatus();
            setTimeout(fetchScreenshot, 1200);
          }
        };
        run();
      });
    }

    // Chọn màn hình hiển thị trên TV (tự chuyển ngay + lưu làm trang mở mặc định)
    const routeBtns = document.querySelectorAll('[data-route]');
    for (let i = 0; i < routeBtns.length; i++) {
      routeBtns[i].addEventListener('click', function () {
        const route = this.getAttribute('data-route');
        const run = async function () {
          const res = await apiPost('/api/web/navigate', {
            route: route,
            saveAsDefault: true
          }, run);
          if (res) {
            showToast('Đã mở màn hình ' + route + ' trên TV.', false);
            fetchStatus();
            setTimeout(fetchScreenshot, 900);
          }
        };
        run();
      });
    }

    // Quẹt thẻ từ xa
    $('cardScanForm').addEventListener('submit', function (ev) {
      ev.preventDefault();
      const input = $('cardCodeInput');
      const code = input.value.trim();
      if (!code) {
        input.focus();
        return;
      }
      const run = async function () {
        const res = await apiPost('/api/card-scan', { cardCode: code, submit: true }, run);
        if (res) {
          input.value = '';
          input.focus();
          showToast('Đã gửi mã thẻ lên TV Box.', false);
          setTimeout(fetchScreenshot, 600);
        }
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

    // Tab 2: Tài khoản & Cài đặt
    const dirtyIds = ['cfgUsername', 'cfgPassword', 'cfgDeviceName', 'cfgCountdown', 'cfgTargetUrl', 'cfgAutoRoute'];
    dirtyIds.forEach(function (id) {
      const el = $(id);
      if (el) {
        el.addEventListener('input', function () {
          state.isSettingsDirty = true;
        });
      }
    });

    $('btnTogglePass').addEventListener('click', function () {
      const pw = $('cfgPassword');
      const isPw = pw.type === 'password';
      pw.type = isPw ? 'text' : 'password';
      this.textContent = isPw ? 'Ẩn' : 'Hiện';
    });

    async function submitSettings(connectNow) {
      const payload = {
        username: $('cfgUsername').value.trim(),
        password: $('cfgPassword').value,
        keepExistingPassword: true,
        deviceName: $('cfgDeviceName').value.trim(),
        countdownSeconds: Number($('cfgCountdown').value) || 30,
        targetUrl: $('cfgTargetUrl').value.trim() || 'http://diemdanhhs.com',
        autoRouteAfterLogin: $('cfgAutoRoute').value,
        connectNow: connectNow
      };
      const res = await apiPost('/api/config', payload, function () {
        submitSettings(connectNow);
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
    }

    $('settingsForm').addEventListener('submit', function (ev) {
      ev.preventDefault();
      submitSettings(true);
    });

    $('btnSaveOnly').addEventListener('click', function () {
      submitSettings(false);
    });

    $('btnSetPin').addEventListener('click', function () {
      const newPin = $('cfgNewPin').value.trim();
      if (!newPin) {
        showToast('Hãy nhập mã PIN mới trước khi bấm Đặt PIN.', true);
        return;
      }
      const run = async function () {
        const res = await apiPost('/api/config', { newPin: newPin, keepExistingPassword: true }, run);
        if (res) {
          setActivePin(newPin);
          $('cfgNewPin').value = '';
          showToast('Đã bật khóa Mã PIN thành công.', false);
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
          showToast('Đã gỡ bỏ khóa Mã PIN.', false);
          fetchStatus();
        }
      };
      run();
    });

    // Tab 3: Cập nhật GitHub & Quản lý LAN
    $('otaRepoInput').addEventListener('input', function () {
      state.isOtaRepoDirty = true;
    });

    $('btnCheckUpdate').addEventListener('click', function () {
      const repo = $('otaRepoInput').value.trim();
      const token = $('otaTokenInput').value.trim();
      const run = async function () {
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
          showToast(enabled ? 'Đã bật tự động cập nhật OTA.' : 'Đã tắt tự động cập nhật OTA.', false);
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
          showToast('Đã lưu nguồn cập nhật GitHub.', false);
          fetchStatus();
        }
      };
      run();
    });

    $('btnScanPeers').addEventListener('click', async function () {
      const res = await apiPost('/api/peers/scan', {});
      if (res) {
        showToast('Đang quét tìm TV Box trong mạng LAN...', false);
        setTimeout(fetchPeers, 1200);
      }
    });

    $('addPeerForm').addEventListener('submit', async function (ev) {
      ev.preventDefault();
      const input = $('addPeerInput');
      const addr = input.value.trim();
      if (!addr) return;
      const res = await apiPost('/api/peers/manual', { address: addr });
      if (res) {
        input.value = '';
        showToast(res.message || 'Đã thêm TV Box.', false);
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
        showToast(res.message || 'Đã gửi lệnh cho tất cả TV Box.', false);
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
        showToast('Đã lưu mã PIN cho phiên làm việc này.', false);
      }
    });
  }

  // =========================================================================
  // Khởi động
  // =========================================================================

  function init() {
    let savedTheme = 'dark';
    try {
      savedTheme = localStorage.getItem(THEME_KEY) || 'dark';
    } catch (_) {}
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
