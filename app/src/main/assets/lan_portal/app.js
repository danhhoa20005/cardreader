/**
 * Trung Tâm Điều Khiển Nhiều TV Box Điểm Danh qua LAN & Cập Nhật GitHub OTA (app.js)
 * - Quản lý đa thiết bị Android TV Box trên cùng 1 cổng Hub (http://diemdanh.local:8888).
 * - Điều khiển xuyên thiết bị qua Transparent Proxy header X-Target-Peer.
 * - Hoạt động 100% Offline nội bộ (không nạp tài nguyên CDN ngoài).
 * - Chống XSS tuyệt đối: chỉ sử dụng createElement, createElementNS, textContent, setAttribute.
 */
(function () {
  'use strict';

  const LEGACY_SESSION_PIN_KEY = 'cardreader_lan_admin_pin';
  const PIN_MAP_STORAGE_KEY = 'cardreader_lan_pins_v2';
  const THEME_STORAGE_KEY = 'cardreader_lan_theme';
  const LAYOUT_STORAGE_KEY = 'cardreader_lan_layout_mode';
  const SAVE_DEFAULT_ROUTE_KEY = 'cardreader_lan_save_web_default';
  const AUTO_OPEN_FLEET_KEY = 'cardreader_lan_auto_open_fleet';
  const CUSTOM_ROUTES_STORAGE_KEY = 'cardreader_lan_custom_interfaces_v1';

  const STATUS_POLL_MS = 2200;
  const PEERS_POLL_MS = 3500;
  const FAST_OTA_POLL_MS = 900;
  const SCREENSHOT_POLL_MS = 2200;
  const REQUEST_TIMEOUT_MS = 5500;

  const TAB_ORDER = ['interface', 'fleet', 'remote', 'config', 'system'];

  const STANDARD_WEB_ROUTES = [
    { route: '/check-in-out', shortLabel: 'Quẹt thẻ', fullLabel: 'Quẹt thẻ Check-in / Check-out (/check-in-out)' },
    { route: '/tin-hieu-toan-truong', shortLabel: 'Toàn trường', fullLabel: 'Tín hiệu điểm danh toàn trường (/tin-hieu-toan-truong)' },
    { route: '/tin-hieu-diem-danh', shortLabel: 'Luồng tín hiệu', fullLabel: 'Tín hiệu điểm danh theo luồng (/tin-hieu-diem-danh)' },
    { route: '/', shortLabel: 'Trang chủ', fullLabel: 'Trang chủ hệ thống điểm danh (/)' },
    { route: '/danh-sach-diem-danh', shortLabel: 'DS điểm danh', fullLabel: 'Danh sách lượt điểm danh (/danh-sach-diem-danh)' },
    { route: '/trang-thai-diem-danh', shortLabel: 'Trạng thái sĩ số', fullLabel: 'Trạng thái sĩ số điểm danh (/trang-thai-diem-danh)' },
    { route: '/danh-sach-hoc-sinh', shortLabel: 'Hồ sơ HS', fullLabel: 'Danh sách hồ sơ học sinh (/danh-sach-hoc-sinh)' }
  ];

  // Trạng thái điều phối phía trình duyệt
  const state = {
    theme: 'dark', // 'dark' | 'light'
    layoutMode: 'tabs', // 'tabs' | 'console'
    activeTab: 'interface',

    // Cụm thiết bị TV Box trong LAN
    hubHostname: 'diemdanh.local',
    hubPort: 8888,
    selfDeviceId: '',
    peersScanning: false,
    peers: [],
    selectedPeerId: 'self',
    peerSelectionEpoch: 0,
    requestedQueryDevice: '',
    hasAppliedInitialQueryDevice: false,
    hasInitialFleetCheckDone: false,
    batchSelectedTargets: {}, // map { targetKey: true }
    hasInitializedBatchSelection: false,
    fleetSearchQuery: '',

    // Kết nối & đồng bộ máy đang chọn
    lanOnline: false,
    isFetchingPeers: false,
    isFetchingStatus: false,
    isFetchingScreenshot: false,
    statusAbortController: null,
    screenshotAbortController: null,
    hasLoadedInitialConfig: false,
    hasLoadedInitialOtaConfig: false,
    isConfigDirty: false,
    isOtaConfigDirty: false,

    // Trạng thái WebView & Bảo mật của máy đang chọn
    activeScreen: 'BACKGROUND',
    activeCurrentUrl: '',
    activeAutoRoute: '',
    activeDeviceId: '',
    activeDevicePort: 8888,
    lastChosenInterface: '/check-in-out',
    customRoutes: [],

    pinRequired: false,
    hasSavedPin: false,
    hasSavedPassword: false,
    hasSavedGithubToken: false,
    pinEditMode: 'keep', // 'keep' | 'change' | 'clear'
    latestConfigSnapshot: null,
    pinModalTargetPeer: null,
    pendingPinRetryFn: null,

    // OTA, Zoom, RFID & Logs
    updateStatus: 'IDLE',
    latestVersionRaw: '',
    fastOtaPollTimer: null,
    currentZoom: 100,
    logFilter: 'ALL', // 'ALL' | 'ISSUES'
    lastLogRenderSignature: '',
    lastDeviceStripSignature: '',
    lastFleetListSignature: '',
    currentScreenshotObjectUrl: null,
    recentCards: [],
    tapRefreshTimer: null,
    lastTapHideTimer: null
  };

  // Tham chiếu toàn bộ phần tử DOM (đối chiếu 1-1 với index.html)
  const dom = {
    metaThemeColor: document.getElementById('metaThemeColor'),
    offlineBanner: document.getElementById('offlineBanner'),
    offlineBannerText: document.getElementById('offlineBannerText'),

    // Header & Thanh công cụ đỉnh
    headerPortalTitle: document.getElementById('headerPortalTitle'),
    headerVersion: document.getElementById('headerVersion'),
    headerHostInfo: document.getElementById('headerHostInfo'),
    headerDeviceName: document.getElementById('headerDeviceName'),
    headerIpInfo: document.getElementById('headerIpInfo'),
    headerUptime: document.getElementById('headerUptime'),
    lanBadge: document.getElementById('lanBadge'),
    lanBadgeText: document.getElementById('lanBadgeText'),
    wanBadge: document.getElementById('wanBadge'),
    wanBadgeText: document.getElementById('wanBadgeText'),
    headerUpdateBadge: document.getElementById('headerUpdateBadge'),
    headerUpdateBadgeText: document.getElementById('headerUpdateBadgeText'),
    btnHeaderScanLan: document.getElementById('btnHeaderScanLan'),
    headerScanIcon: document.getElementById('headerScanIcon'),
    headerScanText: document.getElementById('headerScanText'),
    headerPinBtn: document.getElementById('headerPinBtn'),
    headerPinBtnText: document.getElementById('headerPinBtnText'),
    btnToggleLayoutMode: document.getElementById('btnToggleLayoutMode'),
    layoutModeLabel: document.getElementById('layoutModeLabel'),
    btnToggleTheme: document.getElementById('btnToggleTheme'),
    themeIconDark: document.getElementById('themeIconDark'),
    themeIconLight: document.getElementById('themeIconLight'),
    themeModeLabel: document.getElementById('themeModeLabel'),

    // Thanh chọn nhanh TV Box trên Header
    btnFleetSummaryJump: document.getElementById('btnFleetSummaryJump'),
    deviceStripSummary: document.getElementById('deviceStripSummary'),
    deviceChipList: document.getElementById('deviceChipList'),
    btnQuickAddPeer: document.getElementById('btnQuickAddPeer'),
    quickAddPeerBar: document.getElementById('quickAddPeerBar'),
    quickAddPeerForm: document.getElementById('quickAddPeerForm'),
    quickAddPeerInput: document.getElementById('quickAddPeerInput'),
    btnSubmitQuickAdd: document.getElementById('btnSubmitQuickAdd'),
    btnCancelQuickAdd: document.getElementById('btnCancelQuickAdd'),

    // Thanh 5 Tab chức năng & Panes
    workspaceTabList: document.getElementById('workspaceTabList'),
    tabBtnInterface: document.getElementById('tabBtnInterface'),
    tabBtnFleet: document.getElementById('tabBtnFleet'),
    tabFleetCountBadge: document.getElementById('tabFleetCountBadge'),
    tabBtnRemote: document.getElementById('tabBtnRemote'),
    tabBtnConfig: document.getElementById('tabBtnConfig'),
    tabBtnSystem: document.getElementById('tabBtnSystem'),
    tabUpdateDot: document.getElementById('tabUpdateDot'),

    paneInterface: document.getElementById('pane-interface'),
    paneFleet: document.getElementById('pane-fleet'),
    paneRemote: document.getElementById('pane-remote'),
    paneConfig: document.getElementById('pane-config'),
    paneSystem: document.getElementById('pane-system'),

    // Banner phát hiện nhiều TV Box
    multiPeerBanner: document.getElementById('multiPeerBanner'),
    multiPeerBannerText: document.getElementById('multiPeerBannerText'),
    chkAutoOpenFleet: document.getElementById('chkAutoOpenFleet'),
    btnGoFleetTab: document.getElementById('btnGoFleetTab'),

    // Tab 1 Cột Trái: Màn hình trực tiếp TV Box
    secPreview: document.getElementById('sec-preview'),
    previewTargetBadge: document.getElementById('previewTargetBadge'),
    btnCaptureNow: document.getElementById('btnCaptureNow'),
    toggleAutoRefresh: document.getElementById('toggleAutoRefresh'),
    toggleTapToClick: document.getElementById('toggleTapToClick'),
    previewStage: document.getElementById('previewStage'),
    webviewProgressWrap: document.getElementById('webviewProgressWrap'),
    webviewProgressBar: document.getElementById('webviewProgressBar'),
    previewImage: document.getElementById('previewImage'),
    previewRippleLayer: document.getElementById('previewRippleLayer'),
    touchModeIndicator: document.getElementById('touchModeIndicator'),
    lastTapBadge: document.getElementById('lastTapBadge'),
    previewEmptyState: document.getElementById('previewEmptyState'),
    previewPlaceholderTitle: document.getElementById('previewPlaceholderTitle'),
    previewPlaceholderSub: document.getElementById('previewPlaceholderSub'),
    btnWakeFromPreview: document.getElementById('btnWakeFromPreview'),
    statusCurrentScreen: document.getElementById('statusCurrentScreen'),
    statusCountdownNote: document.getElementById('statusCountdownNote'),
    statusLoginState: document.getElementById('statusLoginState'),
    statusZoomLabel: document.getElementById('statusZoomLabel'),
    statusCurrentUrl: document.getElementById('statusCurrentUrl'),
    statusPageTitle: document.getElementById('statusPageTitle'),
    webviewErrorBanner: document.getElementById('webviewErrorBanner'),
    webviewErrorText: document.getElementById('webviewErrorText'),

    // Tab 1 Cột Phải: Chọn Giao Diện Web hiển thị trên TV
    secActions: document.getElementById('sec-actions'),
    btnApplyInterfaceToMany: document.getElementById('btnApplyInterfaceToMany'),
    toggleSaveWebDefault: document.getElementById('toggleSaveWebDefault'),
    savedCustomRoutesWrap: document.getElementById('savedCustomRoutesWrap'),
    savedCustomRoutesList: document.getElementById('savedCustomRoutesList'),
    customNavForm: document.getElementById('customNavForm'),
    customNavLabelInput: document.getElementById('customNavLabelInput'),
    customNavInput: document.getElementById('customNavInput'),
    btnOpenCustomNav: document.getElementById('btnOpenCustomNav'),
    btnSaveCustomNav: document.getElementById('btnSaveCustomNav'),

    // Tab 2: Dàn Máy LAN & Điều khiển đồng loạt
    secFleet: document.getElementById('sec-fleet'),
    fleetOnlineSummary: document.getElementById('fleetOnlineSummary'),
    btnScanLanFleet: document.getElementById('btnScanLanFleet'),
    fleetScanIcon: document.getElementById('fleetScanIcon'),
    fleetScanBtnLabel: document.getElementById('fleetScanBtnLabel'),
    fleetSearchInput: document.getElementById('fleetSearchInput'),
    manualPeerForm: document.getElementById('manualPeerForm'),
    manualPeerInput: document.getElementById('manualPeerInput'),
    btnAddManualPeer: document.getElementById('btnAddManualPeer'),
    fleetBatchBar: document.getElementById('fleetBatchBar'),
    btnSelectAllPeers: document.getElementById('btnSelectAllPeers'),
    btnDeselectAllPeers: document.getElementById('btnDeselectAllPeers'),
    batchSelectedCount: document.getElementById('batchSelectedCount'),
    btnBatchConnectNow: document.getElementById('btnBatchConnectNow'),
    btnBatchReload: document.getElementById('btnBatchReload'),
    btnBatchCheckUpdate: document.getElementById('btnBatchCheckUpdate'),
    btnBatchInstallUpdate: document.getElementById('btnBatchInstallUpdate'),
    batchRouteSelect: document.getElementById('batchRouteSelect'),
    batchSaveDefault: document.getElementById('batchSaveDefault'),
    btnBatchApplyInterface: document.getElementById('btnBatchApplyInterface'),
    batchResultBox: document.getElementById('batchResultBox'),
    batchResultSummary: document.getElementById('batchResultSummary'),
    btnCloseBatchResult: document.getElementById('btnCloseBatchResult'),
    batchResultList: document.getElementById('batchResultList'),
    fleetEmptyState: document.getElementById('fleetEmptyState'),
    fleetDeviceList: document.getElementById('fleetDeviceList'),

    // Tab 3: Quẹt thẻ RFID & Remote TV ảo
    secRfid: document.getElementById('sec-rfid'),
    remoteTargetBadge: document.getElementById('remoteTargetBadge'),
    rfidForm: document.getElementById('rfidForm'),
    rfidInput: document.getElementById('rfidInput'),
    btnSendCard: document.getElementById('btnSendCard'),
    rfidAutoClear: document.getElementById('rfidAutoClear'),
    rfidAutoSubmit: document.getElementById('rfidAutoSubmit'),
    recentCardsRow: document.getElementById('recentCardsRow'),
    recentCardsList: document.getElementById('recentCardsList'),
    zoomCurrentBadge: document.getElementById('zoomCurrentBadge'),
    zoomRangeInput: document.getElementById('zoomRangeInput'),
    btnZoomOut: document.getElementById('btnZoomOut'),
    btnZoomIn: document.getElementById('btnZoomIn'),
    inputTextForm: document.getElementById('inputTextForm'),
    remoteTextInput: document.getElementById('remoteTextInput'),
    remoteTextSubmit: document.getElementById('remoteTextSubmit'),

    // Tab 4: Cấu hình máy đang chọn
    secConfig: document.getElementById('sec-config'),
    btnResetConfigDraft: document.getElementById('btnResetConfigDraft'),
    configTargetBanner: document.getElementById('configTargetBanner'),
    configTargetName: document.getElementById('configTargetName'),
    configTargetEndpoint: document.getElementById('configTargetEndpoint'),
    btnSwitchPeerFromConfig: document.getElementById('btnSwitchPeerFromConfig'),
    configDirtyNotice: document.getElementById('configDirtyNotice'),
    configForm: document.getElementById('configForm'),
    cfgUsername: document.getElementById('cfgUsername'),
    cfgPassword: document.getElementById('cfgPassword'),
    btnToggleCfgPassword: document.getElementById('btnToggleCfgPassword'),
    savedPasswordBadge: document.getElementById('savedPasswordBadge'),
    cfgPasswordHint: document.getElementById('cfgPasswordHint'),
    cfgTargetUrl: document.getElementById('cfgTargetUrl'),
    cfgAutoRoute: document.getElementById('cfgAutoRoute'),
    cfgDeviceName: document.getElementById('cfgDeviceName'),
    cfgMdnsAlias: document.getElementById('cfgMdnsAlias'),
    cfgMdnsPreview: document.getElementById('cfgMdnsPreview'),
    cfgCountdown: document.getElementById('cfgCountdown'),
    cfgPinStatusText: document.getElementById('cfgPinStatusText'),
    cfgPinBadge: document.getElementById('cfgPinBadge'),
    btnSelectClearPin: document.getElementById('btnSelectClearPin'),
    newPinFieldWrap: document.getElementById('newPinFieldWrap'),
    cfgNewPin: document.getElementById('cfgNewPin'),
    btnToggleNewPin: document.getElementById('btnToggleNewPin'),
    btnApplyNewPinNow: document.getElementById('btnApplyNewPinNow'),
    clearPinConfirmWrap: document.getElementById('clearPinConfirmWrap'),
    btnApplyClearPinNow: document.getElementById('btnApplyClearPinNow'),
    btnSaveOnly: document.getElementById('btnSaveOnly'),
    btnSaveAndConnect: document.getElementById('btnSaveAndConnect'),

    // Tab 5: Cập nhật GitHub OTA & Nhật ký hệ thống
    secUpdate: document.getElementById('sec-update'),
    otaTargetBadge: document.getElementById('otaTargetBadge'),
    otaStatusBadge: document.getElementById('otaStatusBadge'),
    otaLastChecked: document.getElementById('otaLastChecked'),
    otaCurrentVersion: document.getElementById('otaCurrentVersion'),
    otaLatestCard: document.getElementById('otaLatestCard'),
    otaLatestVersion: document.getElementById('otaLatestVersion'),
    otaMessageText: document.getElementById('otaMessageText'),
    otaProgressBox: document.getElementById('otaProgressBox'),
    otaProgressLabel: document.getElementById('otaProgressLabel'),
    otaProgressPercent: document.getElementById('otaProgressPercent'),
    otaProgressBarAria: document.getElementById('otaProgressBarAria'),
    otaProgressBarFill: document.getElementById('otaProgressBarFill'),
    otaProgressFileName: document.getElementById('otaProgressFileName'),
    otaProgressBytes: document.getElementById('otaProgressBytes'),
    otaTvGuideBanner: document.getElementById('otaTvGuideBanner'),
    otaTvGuideTitle: document.getElementById('otaTvGuideTitle'),
    otaTvGuideDesc: document.getElementById('otaTvGuideDesc'),
    btnFocusPreviewForInstall: document.getElementById('btnFocusPreviewForInstall'),
    otaReleaseBox: document.getElementById('otaReleaseBox'),
    otaReleaseTitle: document.getElementById('otaReleaseTitle'),
    otaApkBadge: document.getElementById('otaApkBadge'),
    otaPublishedAt: document.getElementById('otaPublishedAt'),
    otaReleaseNotes: document.getElementById('otaReleaseNotes'),
    updGithubRepo: document.getElementById('updGithubRepo'),
    otaTokenDetails: document.getElementById('otaTokenDetails'),
    savedGithubTokenBadge: document.getElementById('savedGithubTokenBadge'),
    updGithubToken: document.getElementById('updGithubToken'),
    btnToggleGithubToken: document.getElementById('btnToggleGithubToken'),
    updGithubTokenHint: document.getElementById('updGithubTokenHint'),
    clearGithubTokenWrap: document.getElementById('clearGithubTokenWrap'),
    updClearGithubToken: document.getElementById('updClearGithubToken'),
    updAutoCheck: document.getElementById('updAutoCheck'),
    updAutoInstall: document.getElementById('updAutoInstall'),
    btnCheckUpdate: document.getElementById('btnCheckUpdate'),
    btnCheckUpdateLabel: document.getElementById('btnCheckUpdateLabel'),
    btnInstallUpdate: document.getElementById('btnInstallUpdate'),
    btnInstallUpdateLabel: document.getElementById('btnInstallUpdateLabel'),
    btnSaveOtaConfig: document.getElementById('btnSaveOtaConfig'),
    btnDismissUpdate: document.getElementById('btnDismissUpdate'),
    btnForceReinstall: document.getElementById('btnForceReinstall'),

    secLogs: document.getElementById('sec-logs'),
    logCountBadge: document.getElementById('logCountBadge'),
    btnClearLogs: document.getElementById('btnClearLogs'),
    logContainer: document.getElementById('logContainer'),
    logEmptyState: document.getElementById('logEmptyState'),
    logList: document.getElementById('logList'),

    // Modal Mã PIN & Toast
    pinModalBackdrop: document.getElementById('pinModalBackdrop'),
    pinModalTitle: document.getElementById('pinModalTitle'),
    pinModalDesc: document.getElementById('pinModalDesc'),
    btnClosePinModal: document.getElementById('btnClosePinModal'),
    btnCancelPinModal: document.getElementById('btnCancelPinModal'),
    btnClearSessionPin: document.getElementById('btnClearSessionPin'),
    pinUnlockForm: document.getElementById('pinUnlockForm'),
    sessionPinInput: document.getElementById('sessionPinInput'),
    pinApplyAllCheckbox: document.getElementById('pinApplyAllCheckbox'),
    toastStack: document.getElementById('toastStack')
  };

  /* ========================================================================
     Hàm tiện ích chung, SVG an toàn (createElementNS) & Lưu trữ trình duyệt
     ======================================================================== */

  function clamp(num, min, max) {
    return Math.min(max, Math.max(min, num));
  }

  function safeLocalGet(key, fallbackVal) {
    try {
      const val = localStorage.getItem(key);
      return val === null ? fallbackVal : val;
    } catch (_err) {
      return fallbackVal;
    }
  }

  function safeLocalSet(key, val) {
    try {
      localStorage.setItem(key, String(val));
    } catch (_err) {
      // Bỏ qua khi trình duyệt chặn lưu trữ cục bộ
    }
  }

  function createSvgIcon(shapes, extraClass) {
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('class', extraClass ? ('icon ' + extraClass) : 'icon');

    shapes.forEach(function (spec) {
      const child = document.createElementNS(ns, spec.tag);
      Object.keys(spec.attrs).forEach(function (attrName) {
        child.setAttribute(attrName, spec.attrs[attrName]);
      });
      svg.appendChild(child);
    });
    return svg;
  }

  function clearChildren(el) {
    if (!el) return;
    while (el.firstChild) {
      el.removeChild(el.firstChild);
    }
  }

  function formatUptime(totalSeconds) {
    const safeSec = Math.max(0, Math.floor(Number(totalSeconds) || 0));
    const hours = Math.floor(safeSec / 3600);
    const minutes = Math.floor((safeSec % 3600) / 60);
    const seconds = safeSec % 60;
    return (
      String(hours).padStart(2, '0') + 'g ' +
      String(minutes).padStart(2, '0') + 'p ' +
      String(seconds).padStart(2, '0') + 's'
    );
  }

  function formatVersionTag(verStr) {
    const clean = String(verStr || '').trim();
    if (!clean) return '';
    return /^v/i.test(clean) ? clean : ('v' + clean);
  }

  function formatBytesMb(bytesValue) {
    const bytes = Math.max(0, Number(bytesValue) || 0);
    if (bytes === 0) return '0.00 MB';
    const mb = bytes / (1024 * 1024);
    if (mb < 0.1) {
      return Math.max(1, Math.round(bytes / 1024)) + ' KB';
    }
    return mb.toFixed(2) + ' MB';
  }

  function formatPublishedDate(rawIso) {
    const text = String(rawIso || '').trim();
    if (!text) return '';
    const parsed = new Date(text);
    if (Number.isNaN(parsed.getTime())) {
      return text;
    }
    const dd = String(parsed.getDate()).padStart(2, '0');
    const mm = String(parsed.getMonth() + 1).padStart(2, '0');
    const yyyy = parsed.getFullYear();
    const hh = String(parsed.getHours()).padStart(2, '0');
    const min = String(parsed.getMinutes()).padStart(2, '0');
    return 'Phát hành: ' + dd + '/' + mm + '/' + yyyy + ' ' + hh + ':' + min;
  }

  function slugifyDnsPart(raw) {
    const str = String(raw || '').trim();
    if (!str) return '';
    const deaccented = str
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/đ/g, 'd')
      .replace(/Đ/g, 'd')
      .toLowerCase();

    return deaccented
      .replace(/[^a-z0-9-]+/g, '-')
      .replace(/-{2,}/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 44)
      .replace(/^-+|-+$/g, '');
  }

  function buildUniqueHostPreview(deviceName, deviceId, mdnsAlias) {
    const cleanId = String(deviceId || '').toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 6) || 'box1';
    const cleanAlias = slugifyDnsPart(String(mdnsAlias || '').replace(/\.local$/i, ''));
    if (cleanAlias && cleanAlias !== 'diemdanh') {
      const label = cleanAlias.startsWith('diemdanh-') ? cleanAlias : ('diemdanh-' + cleanAlias);
      return label.slice(0, 60).replace(/-+$/g, '') + '.local';
    }

    const nameSlug = slugifyDnsPart(deviceName)
      .replace(/^(tv-box-|tvbox-|diem-danh-|diemdanh-)/, '')
      .replace(/^-+|-+$/g, '');

    if (nameSlug && nameSlug !== 'diem-danh' && nameSlug !== 'tv-box') {
      return ('diemdanh-' + nameSlug + '-' + cleanId).slice(0, 60).replace(/-+$/g, '') + '.local';
    }
    return 'diemdanh-' + cleanId + '.local';
  }

  function extractRoutePath(urlStr) {
    const clean = String(urlStr || '').trim();
    if (!clean) return '';
    if (clean.startsWith('/')) {
      return clean.split('?')[0].split('#')[0] || '/';
    }
    try {
      const parsed = new URL(clean);
      return parsed.pathname || '/';
    } catch (_err) {
      return '';
    }
  }

  function describePeerInterface(peer) {
    if (!peer || !peer.online) {
      return 'Ngoại tuyến';
    }
    const screen = String(peer.currentScreen || '').toUpperCase();
    if (screen === 'MAIN') {
      return 'Cài đặt TV';
    }
    if (screen === 'BACKGROUND' && !peer.currentUrl) {
      return 'Chạy nền';
    }

    const currentUrl = String(peer.currentUrl || '').trim();
    const path = extractRoutePath(currentUrl);
    for (let i = 0; i < STANDARD_WEB_ROUTES.length; i += 1) {
      if (STANDARD_WEB_ROUTES[i].route === path) {
        return STANDARD_WEB_ROUTES[i].shortLabel;
      }
    }

    for (let j = 0; j < state.customRoutes.length; j += 1) {
      const item = state.customRoutes[j];
      if (item.value === currentUrl || (path && item.value === path)) {
        return item.label;
      }
    }

    if (path && path !== '/') {
      return path.length > 18 ? (path.slice(0, 16) + '...') : path;
    }
    if (currentUrl) {
      return 'Trang Web';
    }
    return screen === 'WEBVIEW' ? 'Màn hình Web' : 'Chờ kết nối';
  }

  /* ========================================================================
     Giao diện Sáng / Tối & Chế độ Bố cục (Chia ngăn gọn vs Bàn điều khiển rộng)
     ======================================================================== */

  function applyTheme(nextTheme, persist) {
    const normalized = nextTheme === 'light' ? 'light' : 'dark';
    state.theme = normalized;
    document.documentElement.setAttribute('data-theme', normalized);

    if (dom.metaThemeColor) {
      dom.metaThemeColor.setAttribute('content', normalized === 'light' ? '#EEF3F8' : '#0B1120');
    }

    const isDark = normalized === 'dark';
    dom.themeIconDark.hidden = !isDark;
    dom.themeIconLight.hidden = isDark;
    dom.themeModeLabel.textContent = isDark ? 'Giao diện Sáng' : 'Giao diện Tối';

    if (persist) {
      safeLocalSet(THEME_STORAGE_KEY, normalized);
    }
  }

  function applyLayoutMode(nextMode, persist) {
    const normalized = nextMode === 'console' ? 'console' : 'tabs';
    state.layoutMode = normalized;
    document.documentElement.setAttribute('data-layout', normalized);

    dom.layoutModeLabel.textContent = normalized === 'console'
      ? 'Tất cả trên 1 trang'
      : 'Chia ngăn gọn';

    if (persist) {
      safeLocalSet(LAYOUT_STORAGE_KEY, normalized);
    }
  }

  function switchWorkspaceTab(tabName, options) {
    const opts = options || {};
    const validTab = TAB_ORDER.indexOf(tabName) !== -1 ? tabName : 'interface';
    state.activeTab = validTab;

    const tabButtons = [
      { key: 'interface', btn: dom.tabBtnInterface, pane: dom.paneInterface },
      { key: 'fleet', btn: dom.tabBtnFleet, pane: dom.paneFleet },
      { key: 'remote', btn: dom.tabBtnRemote, pane: dom.paneRemote },
      { key: 'config', btn: dom.tabBtnConfig, pane: dom.paneConfig },
      { key: 'system', btn: dom.tabBtnSystem, pane: dom.paneSystem }
    ];

    tabButtons.forEach(function (entry) {
      const active = entry.key === validTab;
      entry.btn.classList.toggle('is-active', active);
      entry.btn.setAttribute('aria-selected', active ? 'true' : 'false');
      entry.pane.classList.toggle('is-active', active);
      entry.pane.hidden = !active;
    });

    if (state.layoutMode === 'console' && opts.scrollInConsole !== false) {
      const targetEntry = tabButtons.find(function (item) {
        return item.key === validTab;
      });
      if (targetEntry && targetEntry.pane) {
        targetEntry.pane.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    } else if (opts.scrollTop) {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  }

  /* ========================================================================
     Quản lý Mã PIN phiên theo từng thiết bị (sessionStorage JSON Map)
     ======================================================================== */

  function loadSessionPinMap() {
    try {
      const raw = sessionStorage.getItem(PIN_MAP_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') {
          return parsed;
        }
      }
      const legacyPin = (sessionStorage.getItem(LEGACY_SESSION_PIN_KEY) || '').trim();
      if (legacyPin) {
        const migrated = { _default: legacyPin };
        sessionStorage.setItem(PIN_MAP_STORAGE_KEY, JSON.stringify(migrated));
        return migrated;
      }
    } catch (_err) {
      // Bỏ qua lỗi đọc sessionStorage
    }
    return {};
  }

  function saveSessionPinMap(mapObj) {
    try {
      sessionStorage.setItem(PIN_MAP_STORAGE_KEY, JSON.stringify(mapObj || {}));
    } catch (_err) {
      // Bỏ qua lỗi ghi sessionStorage
    }
  }

  function getPeerKey(peer) {
    if (!peer) return 'self';
    if (peer.isSelf) return peer.deviceId || 'self';
    return peer.deviceId || peer.endpoint || 'self';
  }

  function getPeerBatchTarget(peer) {
    if (!peer || peer.isSelf) return 'self';
    return peer.endpoint || peer.deviceId || '';
  }

  function getSelectedPeer() {
    if (state.peers.length === 0) {
      return {
        deviceId: state.selfDeviceId || 'self',
        deviceName: dom.headerDeviceName.textContent || 'TV Box Điểm Danh',
        ip: '',
        port: state.hubPort || 8888,
        endpoint: '',
        isSelf: true,
        online: state.lanOnline,
        pinRequired: state.pinRequired
      };
    }

    const found = state.peers.find(function (p) {
      return (
        p.deviceId === state.selectedPeerId ||
        p.endpoint === state.selectedPeerId ||
        (state.selectedPeerId === 'self' && p.isSelf)
      );
    });
    if (found) return found;

    const selfPeer = state.peers.find(function (p) {
      return p.isSelf;
    });
    return selfPeer || state.peers[0];
  }

  function getPinForPeer(peer) {
    const map = loadSessionPinMap();
    if (peer) {
      if (peer.deviceId && map[peer.deviceId]) {
        return String(map[peer.deviceId]).trim();
      }
      if (peer.endpoint && map[peer.endpoint]) {
        return String(map[peer.endpoint]).trim();
      }
      if (peer.isSelf && map.self) {
        return String(map.self).trim();
      }
    }
    return String(map._default || '').trim();
  }

  function setPinForPeer(peer, pinValue, applyAsDefault) {
    const cleanPin = String(pinValue || '').trim();
    const map = loadSessionPinMap();
    const targetPeer = peer || getSelectedPeer();

    if (cleanPin.length > 0) {
      if (targetPeer.deviceId) {
        map[targetPeer.deviceId] = cleanPin;
      }
      if (targetPeer.endpoint) {
        map[targetPeer.endpoint] = cleanPin;
      }
      if (targetPeer.isSelf) {
        map.self = cleanPin;
      }
      if (applyAsDefault) {
        map._default = cleanPin;
      }
    } else {
      if (targetPeer.deviceId) {
        delete map[targetPeer.deviceId];
      }
      if (targetPeer.endpoint) {
        delete map[targetPeer.endpoint];
      }
      if (targetPeer.isSelf) {
        delete map.self;
      }
      if (applyAsDefault) {
        delete map._default;
      }
    }

    saveSessionPinMap(map);
    updateHeaderPinBadge();
  }

  function buildBatchPinsMap(targets) {
    const map = loadSessionPinMap();
    const pinsPayload = {};
    if (map._default) {
      pinsPayload._default = String(map._default);
    }

    state.peers.forEach(function (peer) {
      const pin = getPinForPeer(peer);
      if (!pin) return;
      if (peer.deviceId) {
        pinsPayload[peer.deviceId] = pin;
      }
      if (peer.endpoint) {
        pinsPayload[peer.endpoint] = pin;
      }
      if (peer.isSelf) {
        pinsPayload.self = pin;
      }
    });

    targets.forEach(function (t) {
      if (!pinsPayload[t] && map._default) {
        pinsPayload[t] = String(map._default);
      }
    });
    return pinsPayload;
  }

  /* ========================================================================
     Xây dựng HTTP Headers (Direct Hub vs X-Target-Peer Transparent Proxy)
     ======================================================================== */

  function buildHubDirectHeaders(includeJsonContentType) {
    const headers = {};
    if (includeJsonContentType) {
      headers['Content-Type'] = 'application/json';
    }
    const selfPeer = state.peers.find(function (p) { return p.isSelf; }) || null;
    const hubPin = getPinForPeer(selfPeer);
    if (hubPin.length > 0) {
      headers['X-Admin-Pin'] = hubPin;
    }
    return headers;
  }

  function buildTargetedHeaders(includeJsonContentType, overridePeer) {
    const headers = {};
    if (includeJsonContentType) {
      headers['Content-Type'] = 'application/json';
    }

    const peer = overridePeer || getSelectedPeer();
    if (!peer || peer.isSelf) {
      headers['X-Target-Peer'] = 'self';
    } else if (peer.endpoint) {
      headers['X-Target-Peer'] = peer.endpoint;
    } else if (peer.deviceId) {
      headers['X-Target-Peer'] = peer.deviceId;
    }

    const pin = getPinForPeer(peer);
    if (pin.length > 0) {
      headers['X-Admin-Pin'] = pin;
    }
    return headers;
  }

  function fetchWithTimeout(url, options, timeoutMs, externalAbortController) {
    const controller = externalAbortController || new AbortController();
    const timerId = window.setTimeout(function () {
      controller.abort();
    }, timeoutMs || REQUEST_TIMEOUT_MS);

    const mergedOptions = Object.assign({}, options || {}, {
      signal: controller.signal,
      cache: 'no-store'
    });

    return fetch(url, mergedOptions).finally(function () {
      window.clearTimeout(timerId);
    });
  }

  /* ========================================================================
     Thông báo Toast góc màn hình (100% DOM API, viền 1px + chấm ngữ nghĩa)
     ======================================================================== */

  function showToast(message, type) {
    if (!dom.toastStack || !message) return;
    const variant = type || 'info'; // 'success' | 'error' | 'warn' | 'info'

    const item = document.createElement('div');
    item.className = 'toast-item toast-' + variant;
    item.setAttribute('role', variant === 'error' ? 'alert' : 'status');

    const dot = document.createElement('span');
    dot.className = 'toast-dot';
    dot.setAttribute('aria-hidden', 'true');

    const msgSpan = document.createElement('span');
    msgSpan.className = 'toast-msg';
    msgSpan.textContent = String(message);

    item.appendChild(dot);
    item.appendChild(msgSpan);
    dom.toastStack.appendChild(item);

    while (dom.toastStack.children.length > 4) {
      dom.toastStack.removeChild(dom.toastStack.firstElementChild);
    }

    window.setTimeout(function () {
      if (item.parentNode === dom.toastStack) {
        dom.toastStack.removeChild(item);
      }
    }, 3600);
  }

  /* ========================================================================
     Modal Mã PIN Quản Trị (hỗ trợ lưu riêng từng máy & áp dụng cho cả dàn)
     ======================================================================== */

  function updateHeaderPinBadge() {
    const activePeer = getSelectedPeer();
    const requiresPin = Boolean(state.pinRequired || (activePeer && activePeer.pinRequired));
    dom.headerPinBtn.hidden = !requiresPin;
    if (!requiresPin) return;

    const hasSessionPin = getPinForPeer(activePeer).length > 0;
    dom.headerPinBtn.classList.toggle('is-unlocked', hasSessionPin);
    dom.headerPinBtnText.textContent = hasSessionPin ? 'PIN: Đã mở khóa' : 'Nhập mã PIN';
  }

  function openPinModal(retryCallback, overridePeer) {
    const targetPeer = overridePeer || getSelectedPeer();
    state.pinModalTargetPeer = targetPeer;
    state.pendingPinRetryFn = typeof retryCallback === 'function' ? retryCallback : null;

    const peerLabel = targetPeer && targetPeer.deviceName
      ? (targetPeer.deviceName + (targetPeer.endpoint ? (' (' + targetPeer.endpoint + ')') : ''))
      : 'TV Box đang chọn';

    dom.pinModalTitle.textContent = 'Xác Thực Mã PIN Quản Trị';
    dom.pinModalDesc.textContent =
      'Thiết bị "' + peerLabel + '" đang bật bảo vệ bằng Mã PIN. Vui lòng nhập mã PIN để thực hiện thao tác điều khiển.';

    dom.sessionPinInput.value = getPinForPeer(targetPeer);
    dom.pinModalBackdrop.hidden = false;

    window.setTimeout(function () {
      dom.sessionPinInput.focus();
      dom.sessionPinInput.select();
    }, 40);
  }

  function closePinModal() {
    dom.pinModalBackdrop.hidden = true;
    state.pinModalTargetPeer = null;
    state.pendingPinRetryFn = null;
  }

  /* ========================================================================
     Giao tiếp POST API tới TV Box đang chọn (kèm X-Target-Peer) & tới Hub
     ======================================================================== */

  async function postTargetedJson(endpoint, payload, options) {
    const opts = options || {};
    const targetPeer = opts.overridePeer || getSelectedPeer();

    try {
      const res = await fetchWithTimeout(
        endpoint,
        {
          method: 'POST',
          headers: buildTargetedHeaders(true, targetPeer),
          body: JSON.stringify(payload || {})
        },
        opts.timeoutMs || 7000
      );

      let data = {};
      try {
        data = await res.json();
      } catch (_parseErr) {
        data = {};
      }

      if (res.status === 401) {
        state.pinRequired = true;
        updateHeaderPinBadge();
        showToast(data.message || 'Thiết bị yêu cầu nhập Mã PIN quản trị hợp lệ.', 'warn');
        openPinModal(function () {
          postTargetedJson(endpoint, payload, opts);
        }, targetPeer);
        return { ok: false, unauthorized: true, status: 401, data: data };
      }

      if (!res.ok || data.ok === false) {
        const errMsg = data.message || ('Yêu cầu thất bại (Mã HTTP ' + res.status + ').');
        if (!opts.silentError) {
          showToast(errMsg, 'error');
        }
        return { ok: false, status: res.status, message: errMsg, data: data };
      }

      if (!opts.silentSuccess) {
        showToast(data.message || opts.successMessage || 'Đã thực hiện lệnh thành công.', 'success');
      }

      fetchStatus();
      if (opts.refreshPeers) {
        fetchPeers();
      }
      if (opts.refreshPreviewAfterMs && opts.refreshPreviewAfterMs > 0) {
        scheduleScreenshotRefresh(opts.refreshPreviewAfterMs);
      }

      return { ok: true, status: res.status, data: data };
    } catch (err) {
      const netMsg = err && err.name === 'AbortError'
        ? 'Quá thời gian phản hồi từ TV Box qua mạng LAN.'
        : 'Không thể gửi lệnh tới TV Box đang chọn. Hãy kiểm tra kết nối LAN.';
      if (!opts.silentError) {
        showToast(netMsg, 'error');
      }
      return { ok: false, networkError: true, message: netMsg };
    }
  }

  async function postHubDirectJson(endpoint, payload, options) {
    const opts = options || {};
    const selfPeer = state.peers.find(function (p) { return p.isSelf; }) || null;

    try {
      const res = await fetchWithTimeout(
        endpoint,
        {
          method: 'POST',
          headers: buildHubDirectHeaders(true),
          body: JSON.stringify(payload || {})
        },
        opts.timeoutMs || 12000
      );

      let data = {};
      try {
        data = await res.json();
      } catch (_parseErr) {
        data = {};
      }

      if (res.status === 401) {
        showToast(data.message || 'Máy Hub yêu cầu nhập Mã PIN quản trị.', 'warn');
        openPinModal(function () {
          postHubDirectJson(endpoint, payload, opts);
        }, selfPeer);
        return { ok: false, unauthorized: true };
      }

      if (!res.ok || data.ok === false) {
        const errMsg = data.message || ('Thao tác trên Hub thất bại (HTTP ' + res.status + ').');
        if (!opts.silentError) {
          showToast(errMsg, 'error');
        }
        return { ok: false, message: errMsg, data: data };
      }

      if (!opts.silentSuccess && (data.message || opts.successMessage)) {
        showToast(data.message || opts.successMessage, 'success');
      }
      return { ok: true, data: data };
    } catch (err) {
      const netMsg = err && err.name === 'AbortError'
        ? 'Quá thời gian phản hồi khi thực hiện lệnh LAN hàng loạt.'
        : 'Không thể kết nối tới cổng Hub hiện tại.';
      if (!opts.silentError) {
        showToast(netMsg, 'error');
      }
      return { ok: false, networkError: true, message: netMsg };
    }
  }

  function sendAction(actionName, payloadObj, options) {
    return postTargetedJson(
      '/api/action',
      {
        action: actionName,
        payload: payloadObj || {}
      },
      Object.assign({ refreshPreviewAfterMs: 500 }, options || {})
    );
  }

  /* ========================================================================
     Quản lý Danh sách Thiết bị LAN (/api/peers) & Chuyển đổi TV Box
     ======================================================================== */

  function parseInitialQueryDevice() {
    try {
      const params = new URLSearchParams(window.location.search);
      const rawDevice = (params.get('device') || '').trim();
      if (rawDevice) {
        state.requestedQueryDevice = rawDevice;
      }
    } catch (_err) {
      state.requestedQueryDevice = '';
    }
  }

  function syncUrlDeviceQueryParam(peer) {
    if (!peer || !window.history || typeof window.history.replaceState !== 'function') return;
    try {
      const url = new URL(window.location.href);
      if (peer.isSelf) {
        url.searchParams.delete('device');
      } else if (peer.deviceId) {
        url.searchParams.set('device', peer.deviceId);
      }
      window.history.replaceState(null, '', url.pathname + url.search + url.hash);
    } catch (_err) {
      // Bỏ qua nếu trình duyệt hạn chế replaceState
    }
  }

  function selectActivePeer(peerOrKey, options) {
    const opts = options || {};
    let nextPeer = null;

    if (peerOrKey && typeof peerOrKey === 'object') {
      nextPeer = peerOrKey;
    } else {
      const keyStr = String(peerOrKey || '').trim().toLowerCase();
      nextPeer = state.peers.find(function (p) {
        return (
          String(p.deviceId || '').toLowerCase() === keyStr ||
          String(p.endpoint || '').toLowerCase() === keyStr ||
          String(p.ip || '').toLowerCase() === keyStr ||
          String(p.uniqueHostname || '').toLowerCase() === keyStr ||
          (keyStr === 'self' && p.isSelf)
        );
      }) || null;
    }

    if (!nextPeer && state.peers.length > 0) {
      nextPeer = state.peers.find(function (p) { return p.isSelf; }) || state.peers[0];
    }

    const nextId = nextPeer ? (nextPeer.isSelf ? (nextPeer.deviceId || 'self') : getPeerKey(nextPeer)) : 'self';
    const currentPeer = getSelectedPeer();
    const isSamePeer = Boolean(
      nextPeer &&
      currentPeer &&
      nextPeer.deviceId === currentPeer.deviceId &&
      nextPeer.endpoint === currentPeer.endpoint &&
      !opts.forceReload
    );

    state.selectedPeerId = nextId;
    syncUrlDeviceQueryParam(nextPeer);

    if (opts.switchTab) {
      switchWorkspaceTab(opts.switchTab, { scrollTop: false });
    }

    if (isSamePeer) {
      renderPeerDependentBadges();
      return;
    }

    // Tăng bộ đếm phiên chọn máy và hủy các request cũ đang chờ để cập nhật ngay lập tức
    state.peerSelectionEpoch += 1;
    if (state.statusAbortController) {
      state.statusAbortController.abort();
      state.statusAbortController = null;
    }
    if (state.screenshotAbortController) {
      state.screenshotAbortController.abort();
      state.screenshotAbortController = null;
    }
    state.isFetchingStatus = false;
    state.isFetchingScreenshot = false;

    // Đặt lại trạng thái nháp cấu hình an toàn để nạp cấu hình của máy mới
    state.hasLoadedInitialConfig = false;
    state.hasLoadedInitialOtaConfig = false;
    setConfigDirty(false);
    state.isOtaConfigDirty = false;
    setPinEditMode('keep');
    state.lastLogRenderSignature = '';
    state.lastDeviceStripSignature = '';
    state.lastFleetListSignature = '';

    // Đặt lại khung ảnh chụp để không hiển thị nhầm ảnh của máy trước đó
    dom.previewImage.hidden = true;
    dom.previewEmptyState.hidden = false;
    dom.previewPlaceholderTitle.textContent = nextPeer
      ? ('Đang kết nối tới ' + nextPeer.deviceName + '...')
      : 'Đang tải hình ảnh màn hình TV Box...';
    dom.previewPlaceholderSub.textContent = nextPeer && nextPeer.endpoint
      ? ('Địa chỉ nội bộ: ' + nextPeer.endpoint)
      : 'Đang tải khung hình trực tiếp qua mạng LAN';
    dom.btnWakeFromPreview.hidden = true;

    renderDeviceStrip();
    renderFleetList();
    renderPeerDependentBadges();
    updateHeaderPinBadge();

    if (!opts.silentToast && nextPeer) {
      showToast('Đang điều khiển: ' + nextPeer.deviceName + (nextPeer.ip ? (' (' + nextPeer.ip + ')') : ''), 'info');
    }

    fetchStatus();
    if (dom.toggleAutoRefresh.checked) {
      refreshScreenshot(false);
    }
  }

  function renderScanningVisualState() {
    const scanning = Boolean(state.peersScanning);
    dom.headerScanIcon.classList.toggle('is-spinning', scanning);
    dom.fleetScanIcon.classList.toggle('is-spinning', scanning);
    dom.headerScanText.textContent = scanning ? 'Đang quét...' : 'Quét LAN';
    dom.fleetScanBtnLabel.textContent = scanning ? 'Đang quét mạng LAN...' : 'Quét lại toàn mạng LAN';
    dom.btnHeaderScanLan.disabled = scanning;
    dom.btnScanLanFleet.disabled = scanning;
  }

  function renderPeerDependentBadges() {
    const peer = getSelectedPeer();
    const label = peer
      ? (peer.deviceName + (peer.ip ? (' • ' + peer.ip) : (peer.isSelf ? ' • Máy này' : '')))
      : 'Máy hiện tại';

    dom.previewTargetBadge.textContent = label;
    dom.remoteTargetBadge.textContent = label;
    dom.otaTargetBadge.textContent = label;

    dom.configTargetName.textContent = peer ? peer.deviceName : 'TV Box Điểm Danh';
    dom.configTargetEndpoint.textContent = peer && peer.endpoint
      ? ('(' + peer.endpoint + (peer.isSelf ? ' — Máy đang mở trang này' : '') + ')')
      : '(Máy đang mở trang này)';
  }

  async function fetchPeers() {
    if (state.isFetchingPeers) return;
    state.isFetchingPeers = true;

    try {
      const res = await fetchWithTimeout(
        '/api/peers',
        { method: 'GET', headers: buildHubDirectHeaders(false) },
        4800
      );

      if (!res.ok) {
        throw new Error('HTTP ' + res.status);
      }

      const data = await res.json();
      applyPeersPayload(data);
    } catch (_err) {
      // Dự phòng tương thích ngược nếu máy chạy bản cũ chưa có /api/peers
      if (state.peers.length === 0 && state.lanOnline) {
        state.peers = [
          {
            deviceId: state.activeDeviceId || 'self',
            deviceName: dom.headerDeviceName.textContent || 'TV Box Điểm Danh',
            ip: '',
            port: state.activeDevicePort || 8888,
            endpoint: '',
            uniqueHostname: '',
            isSelf: true,
            isCoordinator: true,
            online: true,
            manualAdded: false,
            transport: 'LAN',
            internetConnected: true,
            currentScreen: state.activeScreen,
            currentUrl: state.activeCurrentUrl,
            autoRouteAfterLogin: state.activeAutoRoute,
            pinRequired: state.pinRequired
          }
        ];
        renderDeviceStrip();
        renderFleetList();
      }
    } finally {
      state.isFetchingPeers = false;
    }
  }

  function applyPeersPayload(data) {
    if (!data || typeof data !== 'object') return;

    state.hubHostname = data.hubHostname || state.hubHostname || 'diemdanh.local';
    state.hubPort = Number(data.hubPort) || state.hubPort || 8888;
    state.selfDeviceId = data.selfDeviceId || state.selfDeviceId || '';
    state.peersScanning = Boolean(data.scanning);

    dom.headerHostInfo.textContent = state.hubHostname + ':' + state.hubPort;
    renderScanningVisualState();

    const incomingPeers = Array.isArray(data.peers) ? data.peers : [];
    state.peers = incomingPeers;

    // Lần đầu tiên: tự chọn tất cả máy Online vào danh sách tick chọn đồng loạt để sẵn sàng thao tác nhanh
    if (!state.hasInitializedBatchSelection && incomingPeers.length > 0) {
      state.hasInitializedBatchSelection = true;
      incomingPeers.forEach(function (peer) {
        if (peer.online) {
          const targetKey = getPeerBatchTarget(peer);
          if (targetKey) {
            state.batchSelectedTargets[targetKey] = true;
          }
        }
      });
    }

    // Dọn các khóa batch không còn tồn tại trong danh sách
    const validTargets = {};
    incomingPeers.forEach(function (peer) {
      const k = getPeerBatchTarget(peer);
      if (k && state.batchSelectedTargets[k]) {
        validTargets[k] = true;
      }
    });
    state.batchSelectedTargets = validTargets;

    // Hỗ trợ tự động chọn đúng TV Box khi quét mã QR có ?device=<deviceId>
    if (!state.hasAppliedInitialQueryDevice && state.requestedQueryDevice && incomingPeers.length > 0) {
      state.hasAppliedInitialQueryDevice = true;
      const needle = state.requestedQueryDevice.toLowerCase();
      const matched = incomingPeers.find(function (p) {
        return (
          String(p.deviceId || '').toLowerCase() === needle ||
          String(p.endpoint || '').toLowerCase() === needle ||
          String(p.ip || '').toLowerCase() === needle ||
          String(p.uniqueHostname || '').toLowerCase() === needle
        );
      });
      if (matched) {
        selectActivePeer(matched, { silentToast: false, switchTab: 'interface' });
      }
    }

    // Đảm bảo selectedPeerId luôn trỏ tới thiết bị hợp lệ
    const activeStillExists = incomingPeers.some(function (p) {
      return (
        p.deviceId === state.selectedPeerId ||
        p.endpoint === state.selectedPeerId ||
        (state.selectedPeerId === 'self' && p.isSelf)
      );
    });
    if (!activeStillExists && incomingPeers.length > 0) {
      const fallbackSelf = incomingPeers.find(function (p) { return p.isSelf; }) || incomingPeers[0];
      state.selectedPeerId = fallbackSelf.deviceId || 'self';
    }

    // Nếu phát hiện >= 2 máy và người dùng đã bật chế độ mở thẳng Dàn Máy LAN (khi không có ?device=)
    if (!state.hasInitialFleetCheckDone && incomingPeers.length > 0) {
      state.hasInitialFleetCheckDone = true;
      if (incomingPeers.length >= 2 && !state.requestedQueryDevice && dom.chkAutoOpenFleet.checked) {
        switchWorkspaceTab('fleet', { scrollInConsole: false });
      }
    }

    const totalCount = Number(data.totalCount) || incomingPeers.length || 1;
    const onlineCount = data.onlineCount !== undefined
      ? Number(data.onlineCount)
      : incomingPeers.filter(function (p) { return p.online; }).length;

    dom.deviceStripSummary.textContent = onlineCount + '/' + totalCount + ' TV Box Online';
    dom.tabFleetCountBadge.textContent = String(totalCount);
    dom.fleetOnlineSummary.textContent = onlineCount + ' Online / ' + totalCount + ' Thiết bị';

    if (totalCount >= 2) {
      const current = getSelectedPeer();
      dom.multiPeerBanner.hidden = state.activeTab === 'fleet' && state.layoutMode === 'tabs';
      dom.multiPeerBannerText.textContent =
        'Đang có ' + onlineCount + '/' + totalCount + ' máy TV Box hoạt động trong mạng LAN — đang điều khiển "' +
        (current ? current.deviceName : 'TV Box hiện tại') + '".';
    } else {
      dom.multiPeerBanner.hidden = true;
    }

    renderDeviceStrip();
    renderFleetList();
    renderBatchSelectionCounter();
    renderPeerDependentBadges();
  }

  function renderDeviceStrip() {
    const selected = getSelectedPeer();
    const selectedKey = getPeerKey(selected);

    const sigParts = state.peers.map(function (p) {
      return [
        getPeerKey(p),
        p.deviceName,
        p.ip,
        p.online ? '1' : '0',
        p.pinRequired ? 'P' : '',
        describePeerInterface(p)
      ].join(':');
    });
    const signature = selectedKey + '|' + sigParts.join('||');
    if (signature === state.lastDeviceStripSignature) {
      return;
    }
    state.lastDeviceStripSignature = signature;

    clearChildren(dom.deviceChipList);
    const fragment = document.createDocumentFragment();

    state.peers.forEach(function (peer) {
      const peerKey = getPeerKey(peer);
      const isSelected = Boolean(
        selected &&
        peer.deviceId === selected.deviceId &&
        peer.endpoint === selected.endpoint
      );

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'device-chip' +
        (isSelected ? ' is-selected' : '') +
        (!peer.online ? ' is-offline' : '');
      btn.setAttribute('role', 'option');
      btn.setAttribute('aria-selected', isSelected ? 'true' : 'false');

      const dot = document.createElement('span');
      dot.className = 'status-dot ' + (peer.online ? 'dot-online' : 'dot-offline');
      dot.setAttribute('aria-hidden', 'true');
      btn.appendChild(dot);

      const mainWrap = document.createElement('span');
      mainWrap.className = 'device-chip-main';

      const nameSpan = document.createElement('span');
      nameSpan.className = 'device-chip-name';
      nameSpan.textContent = peer.deviceName + (peer.isSelf ? ' (Máy này)' : '');
      mainWrap.appendChild(nameSpan);

      const metaSpan = document.createElement('span');
      metaSpan.className = 'device-chip-meta';

      const ipSpan = document.createElement('span');
      ipSpan.className = 'device-chip-ip';
      ipSpan.textContent = peer.ip || 'Đang cấp IP';
      metaSpan.appendChild(ipSpan);

      mainWrap.appendChild(metaSpan);
      btn.appendChild(mainWrap);

      const routeBadge = document.createElement('span');
      routeBadge.className = 'device-chip-route';
      routeBadge.textContent = describePeerInterface(peer);
      btn.appendChild(routeBadge);

      if (peer.pinRequired) {
        btn.appendChild(
          createSvgIcon(
            [
              { tag: 'rect', attrs: { x: '3', y: '11', width: '18', height: '11', rx: '2', ry: '2' } },
              { tag: 'path', attrs: { d: 'M7 11V7a5 5 0 0 1 10 0v4' } }
            ],
            'icon-sm'
          )
        );
      }

      btn.addEventListener('click', function () {
        selectActivePeer(peerKey);
      });

      fragment.appendChild(btn);
    });

    dom.deviceChipList.appendChild(fragment);
  }

  function renderBatchSelectionCounter() {
    const count = Object.keys(state.batchSelectedTargets).filter(function (k) {
      return Boolean(state.batchSelectedTargets[k]);
    }).length;
    dom.batchSelectedCount.textContent = 'Đã chọn: ' + count + ' máy';
  }

  function renderFleetList() {
    const selected = getSelectedPeer();
    const selectedKey = getPeerKey(selected);
    const checkedKeys = Object.keys(state.batchSelectedTargets).sort().join(',');

    const sigParts = state.peers.map(function (p) {
      return [
        getPeerKey(p),
        p.deviceName,
        p.endpoint,
        p.uniqueHostname,
        p.online ? '1' : '0',
        p.isCoordinator ? 'C' : '',
        p.transport,
        p.internetConnected ? 'W' : '',
        p.loggedInUser,
        p.loginState,
        p.currentScreen,
        p.currentUrl,
        p.autoRouteAfterLogin,
        p.pinRequired ? 'P' : '',
        p.manualAdded ? 'M' : ''
      ].join(':');
    });
    const signature = selectedKey + '|' + checkedKeys + '|' + state.fleetSearchQuery + '|' + sigParts.join('||');
    if (signature === state.lastFleetListSignature) {
      return;
    }
    state.lastFleetListSignature = signature;

    clearChildren(dom.fleetDeviceList);

    const needle = String(state.fleetSearchQuery || '').trim().toLowerCase();
    const visiblePeers = needle
      ? state.peers.filter(function (p) {
          const hay = [
            p.deviceName || '',
            p.ip || '',
            p.endpoint || '',
            p.uniqueHostname || '',
            p.loggedInUser || '',
            p.currentUrl || '',
            p.deviceId || ''
          ].join(' ').toLowerCase();
          return hay.indexOf(needle) >= 0;
        })
      : state.peers;

    if (visiblePeers.length === 0) {
      dom.fleetEmptyState.hidden = false;
      dom.fleetEmptyState.textContent = needle
        ? ('Không tìm thấy TV Box nào khớp từ khóa "' + state.fleetSearchQuery + '".')
        : 'Chưa phát hiện thiết bị nào. Hãy bấm "Quét lại toàn mạng LAN" để dò tìm các TV Box.';
      return;
    }
    dom.fleetEmptyState.hidden = true;

    const fragment = document.createDocumentFragment();

    visiblePeers.forEach(function (peer) {
      const peerKey = getPeerKey(peer);
      const batchTarget = getPeerBatchTarget(peer);
      const isSelectedPeer = Boolean(
        selected &&
        peer.deviceId === selected.deviceId &&
        peer.endpoint === selected.endpoint
      );

      const row = document.createElement('div');
      row.className = 'fleet-row' + (isSelectedPeer ? ' is-selected-peer' : '');

      // Hàng đầu: Checkbox chọn hàng loạt + Tên máy + Các nhãn vai trò
      const topBar = document.createElement('div');
      topBar.className = 'fleet-row-top';

      const identityWrap = document.createElement('div');
      identityWrap.className = 'fleet-identity';

      const checkLabel = document.createElement('label');
      checkLabel.className = 'fleet-check-label';
      checkLabel.setAttribute('title', 'Chọn máy này để gửi lệnh đồng loạt');

      const checkbox = document.createElement('input');
      checkbox.type = 'checkbox';
      checkbox.checked = Boolean(batchTarget && state.batchSelectedTargets[batchTarget]);
      checkbox.setAttribute('aria-label', 'Chọn ' + peer.deviceName);
      checkbox.addEventListener('change', function () {
        if (!batchTarget) return;
        if (checkbox.checked) {
          state.batchSelectedTargets[batchTarget] = true;
        } else {
          delete state.batchSelectedTargets[batchTarget];
        }
        renderBatchSelectionCounter();
      });
      checkLabel.appendChild(checkbox);
      identityWrap.appendChild(checkLabel);

      const titleBlock = document.createElement('div');
      titleBlock.className = 'fleet-title-block';

      const nameLine = document.createElement('div');
      nameLine.className = 'fleet-name-line';

      const dot = document.createElement('span');
      dot.className = 'status-dot ' + (peer.online ? 'dot-online' : 'dot-offline');
      dot.setAttribute('aria-hidden', 'true');
      nameLine.appendChild(dot);

      const nameStrong = document.createElement('strong');
      nameStrong.className = 'fleet-device-name';
      nameStrong.textContent = peer.deviceName || 'TV Box';
      nameLine.appendChild(nameStrong);

      if (peer.versionName) {
        const verTag = document.createElement('span');
        verTag.className = 'version-tag';
        verTag.textContent = formatVersionTag(peer.versionName);
        nameLine.appendChild(verTag);
      }

      const onlinePill = document.createElement('span');
      onlinePill.className = 'status-pill ' + (peer.online ? 'pill-success' : 'pill-danger');
      onlinePill.textContent = peer.online ? 'Online' : 'Ngoại tuyến';
      nameLine.appendChild(onlinePill);

      if (peer.isSelf) {
        const selfPill = document.createElement('span');
        selfPill.className = 'status-pill pill-info';
        selfPill.textContent = 'Máy đang mở trang này';
        nameLine.appendChild(selfPill);
      }

      if (peer.isCoordinator) {
        const coordPill = document.createElement('span');
        coordPill.className = 'status-pill pill-teal';
        coordPill.textContent = 'Giữ tên miền diemdanh.local';
        nameLine.appendChild(coordPill);
      }

      if (peer.pinRequired) {
        const pinPill = document.createElement('span');
        pinPill.className = 'status-pill pill-warn';
        pinPill.textContent = 'Có mã PIN';
        nameLine.appendChild(pinPill);
      }

      titleBlock.appendChild(nameLine);
      identityWrap.appendChild(titleBlock);
      topBar.appendChild(identityWrap);
      row.appendChild(topBar);

      // Lưới thông tin chi tiết của thiết bị
      const detailsGrid = document.createElement('div');
      detailsGrid.className = 'fleet-details-grid';

      // Cột 1: Địa chỉ IP & Kết nối mạng
      const netPair = document.createElement('div');
      netPair.className = 'fleet-detail-pair';
      const netKey = document.createElement('span');
      netKey.className = 'fleet-detail-key';
      netKey.textContent = 'Địa chỉ IP & Kết nối';
      const netVal = document.createElement('span');
      netVal.className = 'fleet-detail-val fleet-mono';
      const transportVi = formatTransportLabel(peer.transport) || 'LAN';
      const wanNote = peer.online ? (peer.internetConnected ? ' • Có WAN' : ' • Không WAN') : '';
      netVal.textContent = (peer.endpoint || peer.ip || 'Chưa rõ IP') + ' (' + transportVi + wanNote + ')';
      netPair.appendChild(netKey);
      netPair.appendChild(netVal);
      detailsGrid.appendChild(netPair);

      // Cột 2: Tên miền mDNS riêng (kèm nút Sao chép & Mở tab riêng)
      const hostPair = document.createElement('div');
      hostPair.className = 'fleet-detail-pair';
      const hostKey = document.createElement('span');
      hostKey.className = 'fleet-detail-key';
      hostKey.textContent = 'Địa chỉ truy cập riêng';
      const hostInline = document.createElement('div');
      hostInline.className = 'fleet-host-inline';

      const uniqueHostPort = peer.uniqueHostname
        ? (peer.uniqueHostname + ':' + (peer.port || 8888))
        : (peer.endpoint || '');
      const fullUniqueUrl = peer.uniqueUrl || peer.directIpUrl || (uniqueHostPort ? ('http://' + uniqueHostPort) : '');

      const hostSpan = document.createElement('span');
      hostSpan.className = 'fleet-detail-val fleet-mono';
      hostSpan.textContent = uniqueHostPort || 'Đang khởi tạo';
      hostInline.appendChild(hostSpan);

      if (fullUniqueUrl) {
        const copyBtn = document.createElement('button');
        copyBtn.type = 'button';
        copyBtn.className = 'btn-inline-link';
        copyBtn.textContent = 'Sao chép';
        copyBtn.addEventListener('click', function () {
          copyTextToClipboard(fullUniqueUrl);
        });
        hostInline.appendChild(copyBtn);

        const openLink = document.createElement('a');
        openLink.className = 'btn-inline-link';
        openLink.href = fullUniqueUrl;
        openLink.target = '_blank';
        openLink.rel = 'noopener noreferrer';
        openLink.textContent = 'Mở riêng';
        hostInline.appendChild(openLink);
      }
      hostPair.appendChild(hostKey);
      hostPair.appendChild(hostInline);
      detailsGrid.appendChild(hostPair);

      // Cột 3: Tài khoản đăng nhập
      const userPair = document.createElement('div');
      userPair.className = 'fleet-detail-pair';
      const userKey = document.createElement('span');
      userKey.className = 'fleet-detail-key';
      userKey.textContent = 'Tài khoản Web';
      const userVal = document.createElement('span');
      userVal.className = 'fleet-detail-val';
      if (peer.loggedInUser) {
        userVal.textContent = 'Đã đăng nhập: ' + peer.loggedInUser;
      } else if (String(peer.loginState || '').toUpperCase() === 'LOGGED_IN') {
        userVal.textContent = 'Đã đăng nhập';
      } else if (String(peer.loginState || '').toUpperCase() === 'LOGGING_IN') {
        userVal.textContent = 'Đang tự động đăng nhập...';
      } else {
        userVal.textContent = 'Chưa đăng nhập phiên Web';
      }
      userPair.appendChild(userKey);
      userPair.appendChild(userVal);
      detailsGrid.appendChild(userPair);

      // Cột 4: Giao diện Web đang chạy & Mặc định khi bật máy
      const uiPair = document.createElement('div');
      uiPair.className = 'fleet-detail-pair';
      const uiKey = document.createElement('span');
      uiKey.className = 'fleet-detail-key';
      uiKey.textContent = 'Giao diện Web hiển thị';
      const uiVal = document.createElement('span');
      uiVal.className = 'fleet-detail-val';
      const currentDesc = describePeerInterface(peer);
      const defaultRoute = peer.autoRouteAfterLogin ? (' • Mặc định bật máy: ' + peer.autoRouteAfterLogin) : '';
      uiVal.textContent = currentDesc + defaultRoute;
      uiPair.appendChild(uiKey);
      uiPair.appendChild(uiVal);
      detailsGrid.appendChild(uiPair);

      row.appendChild(detailsGrid);

      // Hàng nút hành động trên từng máy
      const actionsRow = document.createElement('div');
      actionsRow.className = 'fleet-actions-row';

      const btnSelect = document.createElement('button');
      btnSelect.type = 'button';
      btnSelect.className = isSelectedPeer ? 'btn btn-accent-soft' : 'btn btn-primary';
      btnSelect.textContent = isSelectedPeer ? 'Đang điều khiển máy này' : 'Chọn điều khiển';
      btnSelect.addEventListener('click', function () {
        selectActivePeer(peerKey);
      });
      actionsRow.appendChild(btnSelect);

      const btnPreview = document.createElement('button');
      btnPreview.type = 'button';
      btnPreview.className = 'btn btn-secondary';
      btnPreview.textContent = 'Xem màn hình TV';
      btnPreview.addEventListener('click', function () {
        selectActivePeer(peerKey, { switchTab: 'interface' });
        refreshScreenshot(false);
      });
      actionsRow.appendChild(btnPreview);

      const btnPickUi = document.createElement('button');
      btnPickUi.type = 'button';
      btnPickUi.className = 'btn btn-secondary';
      btnPickUi.textContent = 'Đổi giao diện Web';
      btnPickUi.addEventListener('click', function () {
        selectActivePeer(peerKey, { switchTab: 'interface' });
        window.setTimeout(function () {
          if (dom.secActions) {
            dom.secActions.scrollIntoView({ behavior: 'smooth', block: 'start' });
          }
        }, 80);
      });
      actionsRow.appendChild(btnPickUi);

      if (peer.pinRequired) {
        const btnPin = document.createElement('button');
        btnPin.type = 'button';
        btnPin.className = 'btn btn-ghost';
        btnPin.textContent = getPinForPeer(peer) ? 'Đổi PIN phiên' : 'Nhập mã PIN';
        btnPin.addEventListener('click', function () {
          openPinModal(null, peer);
        });
        actionsRow.appendChild(btnPin);
      }

      if (!peer.isSelf && (peer.manualAdded || !peer.online)) {
        const btnRemove = document.createElement('button');
        btnRemove.type = 'button';
        btnRemove.className = 'btn btn-danger-outline';
        btnRemove.textContent = 'Gỡ khỏi danh sách';
        btnRemove.addEventListener('click', function () {
          removePeerFromList(peer);
        });
        actionsRow.appendChild(btnRemove);
      }

      row.appendChild(actionsRow);
      fragment.appendChild(row);
    });

    dom.fleetDeviceList.appendChild(fragment);
  }

  function copyTextToClipboard(text) {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      navigator.clipboard.writeText(text).then(
        function () {
          showToast('Đã sao chép địa chỉ: ' + text, 'success');
        },
        function () {
          fallbackCopyText(text);
        }
      );
    } else {
      fallbackCopyText(text);
    }
  }

  function fallbackCopyText(text) {
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', 'readonly');
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.appendChild(area);
    area.select();
    try {
      document.execCommand('copy');
      showToast('Đã sao chép địa chỉ: ' + text, 'success');
    } catch (_err) {
      showToast('Địa chỉ: ' + text, 'info');
    }
    document.body.removeChild(area);
  }

  async function triggerActiveLanScan() {
    state.peersScanning = true;
    renderScanningVisualState();

    const res = await postHubDirectJson(
      '/api/peers/scan',
      {},
      {
        silentSuccess: true
      }
    );

    if (res.ok && res.data) {
      showToast(res.data.message || 'Đang quét tìm các máy TV Box trong mạng LAN...', 'info');
      if (Array.isArray(res.data.peers)) {
        applyPeersPayload(res.data);
      }
      window.setTimeout(fetchPeers, 1500);
      window.setTimeout(fetchPeers, 3200);
    } else {
      state.peersScanning = false;
      renderScanningVisualState();
    }
  }

  async function addManualPeerByAddress(rawAddress, inputToClear, closeQuickBar) {
    const cleanAddr = String(rawAddress || '').trim();
    if (!cleanAddr) {
      showToast('Vui lòng nhập địa chỉ IP của TV Box (VD: 192.168.1.120).', 'warn');
      if (inputToClear) inputToClear.focus();
      return;
    }

    const res = await postHubDirectJson(
      '/api/peers/manual',
      { address: cleanAddr },
      {
        successMessage: 'Đã thêm TV Box vào danh sách theo dõi LAN.'
      }
    );

    if (res.ok) {
      if (inputToClear) {
        inputToClear.value = '';
      }
      if (closeQuickBar) {
        dom.quickAddPeerBar.hidden = true;
      }
      await fetchPeers();
    }
  }

  async function removePeerFromList(peer) {
    if (!peer) return;
    const targetKey = peer.deviceId || peer.endpoint;
    if (!targetKey) return;

    const res = await postHubDirectJson(
      '/api/peers/remove',
      { target: targetKey },
      {
        successMessage: 'Đã gỡ thiết bị khỏi danh sách theo dõi.'
      }
    );

    if (res.ok) {
      const batchKey = getPeerBatchTarget(peer);
      if (batchKey) {
        delete state.batchSelectedTargets[batchKey];
      }
      const current = getSelectedPeer();
      if (current && current.deviceId === peer.deviceId && current.endpoint === peer.endpoint) {
        selectActivePeer('self', { silentToast: true });
      }
      fetchPeers();
    }
  }

  async function executeBatchCommand(endpoint, payload, actionSummary) {
    const targets = Object.keys(state.batchSelectedTargets).filter(function (k) {
      return Boolean(state.batchSelectedTargets[k]);
    });

    if (targets.length === 0) {
      showToast('Hãy tick chọn ít nhất 1 máy TV Box trong danh sách trước khi gửi lệnh đồng loạt.', 'warn');
      return;
    }

    dom.btnBatchApplyInterface.disabled = true;
    dom.btnBatchConnectNow.disabled = true;
    dom.btnBatchReload.disabled = true;
    dom.btnBatchCheckUpdate.disabled = true;

    const res = await postHubDirectJson(
      '/api/peers/batch',
      {
        targets: targets,
        endpoint: endpoint,
        payload: payload,
        pins: buildBatchPinsMap(targets)
      },
      {
        silentSuccess: true,
        timeoutMs: Math.min(240000, Math.max(15000, targets.length * 600))
      }
    );

    dom.btnBatchApplyInterface.disabled = false;
    dom.btnBatchConnectNow.disabled = false;
    dom.btnBatchReload.disabled = false;
    dom.btnBatchCheckUpdate.disabled = false;

    if (res.ok && res.data) {
      const d = res.data;
      const okCount = Number(d.successCount) || 0;
      const total = Number(d.totalCount) || targets.length;
      const toastType = okCount === total ? 'success' : (okCount > 0 ? 'warn' : 'error');
      showToast(
        d.message || (actionSummary + ': Thành công ' + okCount + '/' + total + ' máy TV Box.'),
        toastType
      );
      renderBatchResults(d, endpoint, payload, actionSummary);
      fetchPeers();
      fetchStatus();
      scheduleScreenshotRefresh(700);
    }
  }

  function renderBatchResults(batchData, retryEndpoint, retryPayload, actionSummary) {
    const results = Array.isArray(batchData.results) ? batchData.results : [];
    dom.batchResultBox.hidden = results.length === 0;
    if (results.length === 0) return;

    const okCount = Number(batchData.successCount) || 0;
    const total = Number(batchData.totalCount) || results.length;
    dom.batchResultSummary.textContent =
      (actionSummary || 'Kết quả đồng loạt') + ' — Thành công ' + okCount + '/' + total + ' thiết bị';

    clearChildren(dom.batchResultList);
    const fragment = document.createDocumentFragment();

    results.forEach(function (item) {
      const row = document.createElement('div');
      row.className = 'batch-result-item';

      const left = document.createElement('span');
      const statusBadge = document.createElement('span');
      statusBadge.className = 'status-pill ' + (item.ok ? 'pill-success' : 'pill-danger');
      statusBadge.textContent = item.ok ? 'Thành công' : ('Lỗi ' + (item.statusCode || ''));

      const textSpan = document.createElement('span');
      textSpan.textContent = ' ' + (item.deviceName || item.target || 'TV Box') + ' — ' + (item.message || '');

      left.appendChild(statusBadge);
      left.appendChild(textSpan);
      row.appendChild(left);

      if (!item.ok && Number(item.statusCode) === 401) {
        const matchedPeer = state.peers.find(function (p) {
          return getPeerBatchTarget(p) === item.target || p.deviceId === item.target || p.endpoint === item.target;
        });
        const unlockBtn = document.createElement('button');
        unlockBtn.type = 'button';
        unlockBtn.className = 'btn btn-pin-trigger btn-compact';
        unlockBtn.textContent = 'Nhập PIN & Thử lại';
        unlockBtn.addEventListener('click', function () {
          openPinModal(function () {
            executeBatchCommand(retryEndpoint, retryPayload, actionSummary);
          }, matchedPeer || { deviceName: item.deviceName || item.target, endpoint: item.target });
        });
        row.appendChild(unlockBtn);
      }

      fragment.appendChild(row);
    });

    dom.batchResultList.appendChild(fragment);
  }

  /* ========================================================================
     Bộ Tự Chọn Giao Diện Web Hiển Thị Trên TV Box (select_web_interface)
     ======================================================================== */

  function parseInterfaceTarget(rawInput) {
    const clean = String(rawInput || '').trim();
    if (!clean) {
      return { route: '', url: '', valid: false };
    }
    if (/^https?:\/\//i.test(clean)) {
      return { route: '', url: clean, valid: true };
    }
    if (clean.startsWith('/')) {
      return { route: clean, url: '', valid: true };
    }
    if (clean.includes('.') && !clean.includes(' ')) {
      return { route: '', url: 'http://' + clean, valid: true };
    }
    return { route: '/' + clean, url: '', valid: true };
  }

  async function applyWebInterfaceOnSelectedPeer(rawTarget, friendlyName) {
    const parsed = parseInterfaceTarget(rawTarget);
    if (!parsed.valid) {
      showToast('Vui lòng nhập đường dẫn hợp lệ (VD: /check-in-out hoặc https://...).', 'warn');
      return;
    }

    state.lastChosenInterface = parsed.url || parsed.route;
    syncBatchSelectWithLastInterface();

    const saveAsDefault = Boolean(dom.toggleSaveWebDefault.checked);
    const displayLabel = friendlyName || parsed.route || parsed.url;

    const result = await postTargetedJson(
      '/api/action',
      {
        action: 'select_web_interface',
        payload: {
          route: parsed.route,
          url: parsed.url,
          saveAsDefault: saveAsDefault,
          autoLaunch: true
        }
      },
      {
        silentError: true,
        successMessage: saveAsDefault
          ? ('Đã mở "' + displayLabel + '" trên TV và lưu làm mặc định khi khởi động.')
          : ('Đã chuyển màn hình TV sang "' + displayLabel + '".'),
        refreshPeers: true,
        refreshPreviewAfterMs: 650
      }
    );

    if (result.ok) {
      if (saveAsDefault && parsed.route) {
        state.activeAutoRoute = parsed.route;
        ensureAutoRouteOptionExists(parsed.route);
        if (!isUserEditingConfig()) {
          dom.cfgAutoRoute.value = parsed.route;
        }
        renderWebInterfaceStates();
      }
      return;
    }

    // Nếu bị chặn 401 hoặc đứt mạng thì postTargetedJson đã xử lý thông báo / mở Modal PIN
    if (result.unauthorized || result.networkError) {
      if (result.networkError) {
        showToast(result.message, 'error');
      }
      return;
    }

    // Dự phòng tự động sang lệnh navigate truyền thống nếu TV Box đang chạy firmware cũ v2.0
    const fallbackPayload = parsed.url ? { url: parsed.url } : { route: parsed.route };
    await sendAction(
      'navigate',
      fallbackPayload,
      {
        successMessage: 'Đã chuyển màn hình TV sang "' + displayLabel + '".',
        refreshPeers: true,
        refreshPreviewAfterMs: 650
      }
    );
  }

  function loadSavedCustomRoutes() {
    try {
      const raw = safeLocalGet(CUSTOM_ROUTES_STORAGE_KEY, '[]');
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        state.customRoutes = parsed
          .filter(function (item) {
            return item && typeof item.value === 'string' && item.value.trim().length > 0;
          })
          .map(function (item) {
            return {
              id: String(item.id || Date.now() + '-' + Math.random()),
              label: String(item.label || item.value).trim(),
              value: String(item.value).trim()
            };
          });
      }
    } catch (_err) {
      state.customRoutes = [];
    }
    renderSavedCustomRoutes();
    syncBatchSelectOptions();
  }

  function persistSavedCustomRoutes() {
    safeLocalSet(CUSTOM_ROUTES_STORAGE_KEY, JSON.stringify(state.customRoutes));
    renderSavedCustomRoutes();
    syncBatchSelectOptions();
  }

  function addCustomSavedRoute(rawLabel, rawValue) {
    const parsed = parseInterfaceTarget(rawValue);
    if (!parsed.valid) {
      showToast('Hãy nhập đường dẫn con (VD: /lich-truc) hoặc URL đầy đủ trước khi lưu nút.', 'warn');
      dom.customNavInput.focus();
      return;
    }

    const canonicalValue = parsed.url || parsed.route;
    const cleanLabel = String(rawLabel || '').trim() || canonicalValue;

    const existingIdx = state.customRoutes.findIndex(function (r) {
      return r.value === canonicalValue;
    });
    if (existingIdx !== -1) {
      state.customRoutes[existingIdx].label = cleanLabel;
    } else {
      state.customRoutes.push({
        id: 'custom-' + Date.now(),
        label: cleanLabel,
        value: canonicalValue
      });
    }

    persistSavedCustomRoutes();
    dom.customNavLabelInput.value = '';
    dom.customNavInput.value = '';
    showToast('Đã lưu nút giao diện riêng: ' + cleanLabel, 'success');
  }

  function deleteCustomSavedRoute(routeId) {
    state.customRoutes = state.customRoutes.filter(function (item) {
      return item.id !== routeId;
    });
    persistSavedCustomRoutes();
    showToast('Đã xóa nút giao diện tùy chỉnh.', 'info');
  }

  function renderSavedCustomRoutes() {
    clearChildren(dom.savedCustomRoutesList);
    if (state.customRoutes.length === 0) {
      dom.savedCustomRoutesWrap.hidden = true;
      return;
    }

    dom.savedCustomRoutesWrap.hidden = false;
    const fragment = document.createDocumentFragment();

    state.customRoutes.forEach(function (item) {
      const row = document.createElement('div');
      row.className = 'saved-route-row';

      const mainBtn = document.createElement('button');
      mainBtn.type = 'button';
      mainBtn.className = 'interface-item';
      mainBtn.setAttribute('data-web-route', item.value);

      const iconWrap = document.createElement('span');
      iconWrap.className = 'interface-icon-wrap';
      iconWrap.setAttribute('aria-hidden', 'true');
      iconWrap.appendChild(
        createSvgIcon([
          { tag: 'circle', attrs: { cx: '12', cy: '12', r: '10' } },
          { tag: 'line', attrs: { x1: '2', y1: '12', x2: '22', y2: '12' } },
          { tag: 'path', attrs: { d: 'M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z' } }
        ])
      );
      mainBtn.appendChild(iconWrap);

      const copyWrap = document.createElement('span');
      copyWrap.className = 'interface-copy';

      const nameSpan = document.createElement('span');
      nameSpan.className = 'interface-name';
      nameSpan.textContent = item.label;

      const pathSpan = document.createElement('span');
      pathSpan.className = 'interface-path';
      pathSpan.textContent = item.value;

      copyWrap.appendChild(nameSpan);
      copyWrap.appendChild(pathSpan);
      mainBtn.appendChild(copyWrap);

      const badgesWrap = document.createElement('span');
      badgesWrap.className = 'interface-badges';
      badgesWrap.setAttribute('data-route-badges', item.value);
      mainBtn.appendChild(badgesWrap);

      mainBtn.addEventListener('click', function () {
        applyWebInterfaceOnSelectedPeer(item.value, item.label);
      });

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'btn-delete-saved-route';
      delBtn.setAttribute('aria-label', 'Xóa nút giao diện ' + item.label);
      delBtn.setAttribute('title', 'Xóa nút giao diện đã lưu');
      delBtn.appendChild(
        createSvgIcon(
          [
            { tag: 'polyline', attrs: { points: '3 6 5 6 21 6' } },
            { tag: 'path', attrs: { d: 'M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2' } }
          ],
          'icon-sm'
        )
      );
      delBtn.addEventListener('click', function () {
        deleteCustomSavedRoute(item.id);
      });

      row.appendChild(mainBtn);
      row.appendChild(delBtn);
      fragment.appendChild(row);
    });

    dom.savedCustomRoutesList.appendChild(fragment);
    renderWebInterfaceStates();
  }

  function syncBatchSelectOptions() {
    const previousVal = dom.batchRouteSelect.value;
    clearChildren(dom.batchRouteSelect);

    STANDARD_WEB_ROUTES.forEach(function (item) {
      const opt = document.createElement('option');
      opt.value = item.route;
      opt.textContent = item.fullLabel;
      dom.batchRouteSelect.appendChild(opt);
    });

    state.customRoutes.forEach(function (item) {
      const opt = document.createElement('option');
      opt.value = item.value;
      opt.textContent = item.label + ' (' + item.value + ')';
      dom.batchRouteSelect.appendChild(opt);
    });

    const hasPrev = Array.from(dom.batchRouteSelect.options).some(function (o) {
      return o.value === previousVal;
    });
    if (hasPrev) {
      dom.batchRouteSelect.value = previousVal;
    }
  }

  function syncBatchSelectWithLastInterface() {
    const candidate = state.lastChosenInterface || state.activeAutoRoute || extractRoutePath(state.activeCurrentUrl);
    if (!candidate) return;

    const exists = Array.from(dom.batchRouteSelect.options).some(function (o) {
      return o.value === candidate;
    });
    if (!exists) {
      const customOpt = document.createElement('option');
      customOpt.value = candidate;
      customOpt.textContent = 'Giao diện tùy chọn (' + candidate + ')';
      dom.batchRouteSelect.appendChild(customOpt);
    }
    dom.batchRouteSelect.value = candidate;
  }

  function renderWebInterfaceStates() {
    const activePath = extractRoutePath(state.activeCurrentUrl);
    const isWebViewOpen = String(state.activeScreen || '').toUpperCase() === 'WEBVIEW';
    const defaultRoute = String(state.activeAutoRoute || '').trim();

    document.querySelectorAll('[data-web-route]').forEach(function (btn) {
      const targetVal = btn.getAttribute('data-web-route') || '';
      const isLiveMatch = Boolean(
        isWebViewOpen &&
        (
          (targetVal.startsWith('/') && activePath === targetVal) ||
          (/^https?:\/\//i.test(targetVal) && state.activeCurrentUrl === targetVal)
        )
      );
      const isDefaultMatch = Boolean(defaultRoute && targetVal === defaultRoute);

      btn.classList.toggle('is-current-route', isLiveMatch);

      const badgeHost = btn.querySelector('[data-route-badges]');
      if (badgeHost) {
        clearChildren(badgeHost);
        if (isLiveMatch) {
          const livePill = document.createElement('span');
          livePill.className = 'route-state-pill route-pill-live';
          livePill.textContent = 'Đang hiển thị trên TV';
          badgeHost.appendChild(livePill);
        }
        if (isDefaultMatch) {
          const defPill = document.createElement('span');
          defPill.className = 'route-state-pill route-pill-default';
          defPill.textContent = 'Mặc định khi bật máy';
          badgeHost.appendChild(defPill);
        }
      }
    });
  }

  /* ========================================================================
     Polling GET /api/status của máy đang chọn (chống chồng request & race epoch)
     ======================================================================== */

  function syncFastOtaPolling(shouldFastPoll) {
    if (shouldFastPoll) {
      if (!state.fastOtaPollTimer) {
        state.fastOtaPollTimer = window.setInterval(function () {
          if (!document.hidden && state.lanOnline) {
            fetchStatus();
          }
        }, FAST_OTA_POLL_MS);
      }
    } else if (state.fastOtaPollTimer) {
      window.clearInterval(state.fastOtaPollTimer);
      state.fastOtaPollTimer = null;
    }
  }

  async function fetchStatus() {
    if (state.isFetchingStatus) return;
    state.isFetchingStatus = true;

    const requestEpoch = state.peerSelectionEpoch;
    const controller = new AbortController();
    state.statusAbortController = controller;

    try {
      const res = await fetchWithTimeout(
        '/api/status',
        {
          method: 'GET',
          headers: buildTargetedHeaders(false)
        },
        4800,
        controller
      );

      if (requestEpoch !== state.peerSelectionEpoch) {
        return;
      }

      if (!res.ok) {
        throw new Error('HTTP ' + res.status);
      }

      const data = await res.json();
      if (requestEpoch !== state.peerSelectionEpoch) {
        return;
      }

      const wasOffline = !state.lanOnline;
      state.lanOnline = true;
      dom.offlineBanner.hidden = true;

      renderHeaderAndNetwork(data);
      renderTelemetry(data);
      renderConfigSection(data.config || {}, data.app || {}, data.port || 8888);
      renderUpdateSection(data.update || {}, data.config || {}, data.app || {});
      renderLogs(Array.isArray(data.logs) ? data.logs : []);
      renderWebInterfaceStates();

      if (wasOffline && dom.toggleAutoRefresh.checked) {
        refreshScreenshot(false);
      }
    } catch (err) {
      if (err && err.name === 'AbortError' && requestEpoch !== state.peerSelectionEpoch) {
        return;
      }
      if (requestEpoch !== state.peerSelectionEpoch) {
        return;
      }
      state.lanOnline = false;
      syncFastOtaPolling(false);
      renderOfflineState();
    } finally {
      if (state.statusAbortController === controller) {
        state.statusAbortController = null;
      }
      if (requestEpoch === state.peerSelectionEpoch) {
        state.isFetchingStatus = false;
      }
    }
  }

  function renderOfflineState() {
    const peer = getSelectedPeer();
    const peerName = peer ? peer.deviceName : 'TV Box';

    dom.offlineBanner.hidden = false;
    dom.offlineBannerText.textContent =
      'Không phản hồi từ "' + peerName + '" qua mạng LAN. Hệ thống đang tự động thử kết nối lại — hoặc bạn có thể chọn máy TV Box khác trên thanh thiết bị.';

    dom.lanBadge.className = 'status-badge badge-offline';
    dom.lanBadgeText.textContent = 'Mất kết nối máy này';

    dom.wanBadge.className = 'status-badge badge-neutral';
    dom.wanBadgeText.textContent = 'Không rõ WAN';

    if (dom.previewImage.hidden) {
      dom.previewEmptyState.hidden = false;
      dom.previewPlaceholderTitle.textContent = 'Không kết nối được tới ' + peerName;
      dom.previewPlaceholderSub.textContent = 'Kiểm tra nguồn điện/dây mạng của TV Box này hoặc chuyển sang máy khác trong LAN.';
      dom.btnWakeFromPreview.hidden = true;
    }
  }

  function formatTransportLabel(transport) {
    const t = String(transport || '').toUpperCase();
    if (t === 'ETHERNET') return 'Mạng dây';
    if (t === 'WIFI') return 'Wi-Fi';
    if (t === 'CELLULAR') return '4G/5G';
    return '';
  }

  function renderHeaderAndNetwork(data) {
    const appInfo = data.app || {};
    const netInfo = data.network || {};

    state.activeDeviceId = appInfo.deviceId || data.deviceId || state.activeDeviceId || '';
    state.activeDevicePort = Number(data.port) || 8888;

    const devName = appInfo.deviceName || 'TV Box Điểm Danh';
    dom.headerDeviceName.textContent = devName;
    dom.headerVersion.textContent = formatVersionTag(appInfo.versionName || '1.0.10');

    const ips = Array.isArray(data.lanIps) ? data.lanIps.filter(Boolean) : [];
    dom.headerIpInfo.textContent = ips.length > 0 ? ('(' + ips[0] + ')') : '(Đang cấp IP)';
    dom.headerUptime.textContent = formatUptime(appInfo.uptimeSeconds);

    const transportVi = formatTransportLabel(netInfo.transport);
    dom.lanBadge.className = 'status-badge badge-online';
    dom.lanBadgeText.textContent = transportVi
      ? ('Online (' + transportVi + ')')
      : 'Online LAN';

    if (netInfo.internetConnected) {
      dom.wanBadge.className = 'status-badge badge-wan-ok';
      dom.wanBadgeText.textContent = 'Internet ổn định';
    } else {
      dom.wanBadge.className = 'status-badge badge-wan-warn';
      dom.wanBadgeText.textContent = 'Mất Internet WAN';
    }

    state.pinRequired = Boolean(appInfo.pinRequired);
    updateHeaderPinBadge();
    renderPeerDependentBadges();
  }

  function renderTelemetry(data) {
    const appInfo = data.app || {};
    const webInfo = data.webview || {};

    const screen = String(appInfo.currentScreen || 'BACKGROUND').toUpperCase();
    state.activeScreen = screen;
    dom.statusCountdownNote.textContent = '';

    if (screen === 'WEBVIEW') {
      dom.statusCurrentScreen.className = 'status-pill pill-teal';
      dom.statusCurrentScreen.textContent = 'Màn hình Điểm danh';
    } else if (screen === 'MAIN') {
      dom.statusCurrentScreen.className = 'status-pill pill-info';
      dom.statusCurrentScreen.textContent = 'Màn hình Cài đặt TV';
      if (appInfo.countdownPaused) {
        dom.statusCountdownNote.textContent = '(Đang tạm dừng đếm ngược)';
      } else if (Number(appInfo.countdownRemaining) > 0) {
        dom.statusCountdownNote.textContent = '(Tự mở sau ' + Number(appInfo.countdownRemaining) + 's)';
      }
    } else {
      dom.statusCurrentScreen.className = 'status-pill pill-warn';
      dom.statusCurrentScreen.textContent = 'Đang chạy nền';
    }

    const loginState = String(webInfo.loginState || 'IDLE').toUpperCase();
    const loggedUser = String(webInfo.loggedInUser || '').trim();

    if (loginState === 'LOGGED_IN') {
      dom.statusLoginState.className = 'status-pill pill-success';
      dom.statusLoginState.textContent = loggedUser
        ? ('Đã đăng nhập: ' + loggedUser)
        : 'Đã đăng nhập';
    } else if (loginState === 'LOGGING_IN') {
      dom.statusLoginState.className = 'status-pill pill-info';
      dom.statusLoginState.textContent = 'Đang tự động đăng nhập...';
    } else if (loginState === 'LOGGED_OUT') {
      dom.statusLoginState.className = 'status-pill pill-warn';
      dom.statusLoginState.textContent = 'Chưa đăng nhập';
    } else if (loginState === 'LOGIN_ERROR') {
      dom.statusLoginState.className = 'status-pill pill-danger';
      dom.statusLoginState.textContent = 'Lỗi đăng nhập';
    } else {
      dom.statusLoginState.className = 'status-pill pill-neutral';
      dom.statusLoginState.textContent = 'Chưa kích hoạt phiên Web';
    }

    if (webInfo.isLoading) {
      dom.webviewProgressWrap.hidden = false;
      const pct = clamp(Number(webInfo.progress) || 15, 6, 100);
      dom.webviewProgressBar.style.width = pct + '%';
    } else {
      dom.webviewProgressWrap.hidden = true;
      dom.webviewProgressBar.style.width = '0%';
    }

    const currentUrl = String(webInfo.currentUrl || '').trim();
    state.activeCurrentUrl = currentUrl;
    dom.statusCurrentUrl.textContent = currentUrl || 'Chưa mở giao diện web nào';

    const pageTitle = String(webInfo.pageTitle || '').trim();
    if (pageTitle.length > 0) {
      dom.statusPageTitle.hidden = false;
      dom.statusPageTitle.textContent = 'Tiêu đề trang: ' + pageTitle;
    } else {
      dom.statusPageTitle.hidden = true;
      dom.statusPageTitle.textContent = '';
    }

    const zoomVal = clamp(Number(webInfo.zoomPercent) || 100, 60, 180);
    state.currentZoom = zoomVal;
    dom.statusZoomLabel.textContent = 'Thu phóng: ' + zoomVal + '%';
    dom.zoomCurrentBadge.textContent = zoomVal + '%';

    if (document.activeElement !== dom.zoomRangeInput) {
      dom.zoomRangeInput.value = String(zoomVal);
    }

    document.querySelectorAll('[data-zoom]').forEach(function (btn) {
      const targetZoom = Number(btn.getAttribute('data-zoom'));
      btn.classList.toggle('is-active', targetZoom === zoomVal);
    });

    const lastError = String(webInfo.lastError || '').trim();
    if (lastError.length > 0) {
      dom.webviewErrorBanner.hidden = false;
      dom.webviewErrorText.textContent = lastError;
    } else {
      dom.webviewErrorBanner.hidden = true;
      dom.webviewErrorText.textContent = '';
    }
  }

  /* ========================================================================
     Màn Hình Trực Tiếp (/api/screenshot) & Chạm Từ Xa
     ======================================================================== */

  function scheduleScreenshotRefresh(delayMs) {
    if (state.tapRefreshTimer) {
      window.clearTimeout(state.tapRefreshTimer);
    }
    state.tapRefreshTimer = window.setTimeout(function () {
      state.tapRefreshTimer = null;
      refreshScreenshot(false);
    }, delayMs || 500);
  }

  async function refreshScreenshot(isManualTrigger) {
    if (state.isFetchingScreenshot) return;
    state.isFetchingScreenshot = true;

    const requestEpoch = state.peerSelectionEpoch;
    const controller = new AbortController();
    state.screenshotAbortController = controller;

    if (isManualTrigger) {
      dom.btnCaptureNow.disabled = true;
    }

    try {
      const res = await fetchWithTimeout(
        '/api/screenshot?t=' + Date.now(),
        {
          method: 'GET',
          headers: buildTargetedHeaders(false)
        },
        4800,
        controller
      );

      if (requestEpoch !== state.peerSelectionEpoch) {
        return;
      }

      if (res.status === 204) {
        dom.previewImage.hidden = true;
        dom.previewEmptyState.hidden = false;
        dom.previewPlaceholderTitle.textContent = 'Ứng dụng đang chạy nền trên TV Box';
        dom.previewPlaceholderSub.textContent = 'TV Box hiện không mở giao diện Điểm danh trên màn hình chính.';
        dom.btnWakeFromPreview.hidden = false;
        if (isManualTrigger) {
          showToast('Ứng dụng đang chạy nền trên TV Box (204 No Content).', 'info');
        }
        return;
      }

      if (!res.ok) {
        throw new Error('HTTP ' + res.status);
      }

      const blob = await res.blob();
      if (!blob || blob.size === 0) {
        throw new Error('Empty image');
      }
      if (requestEpoch !== state.peerSelectionEpoch) {
        return;
      }

      const nextObjectUrl = URL.createObjectURL(blob);
      const prevObjectUrl = state.currentScreenshotObjectUrl;

      await new Promise(function (resolve, reject) {
        dom.previewImage.onload = function () {
          resolve();
        };
        dom.previewImage.onerror = function () {
          reject(new Error('Image decode error'));
        };
        dom.previewImage.src = nextObjectUrl;
      });

      if (requestEpoch !== state.peerSelectionEpoch) {
        URL.revokeObjectURL(nextObjectUrl);
        return;
      }

      state.currentScreenshotObjectUrl = nextObjectUrl;
      if (prevObjectUrl) {
        URL.revokeObjectURL(prevObjectUrl);
      }

      dom.previewImage.hidden = false;
      dom.previewEmptyState.hidden = true;

      if (isManualTrigger) {
        showToast('Đã cập nhật ảnh màn hình TV Box mới nhất.', 'info');
      }
    } catch (err) {
      if (err && err.name === 'AbortError' && requestEpoch !== state.peerSelectionEpoch) {
        return;
      }
      if (requestEpoch !== state.peerSelectionEpoch) {
        return;
      }
      if (dom.previewImage.hidden) {
        dom.previewEmptyState.hidden = false;
        dom.previewPlaceholderTitle.textContent = 'Chưa nhận được hình ảnh màn hình TV Box';
        dom.previewPlaceholderSub.textContent = 'Đang chờ kết nối mạng nội bộ tới dịch vụ chụp khung hình...';
        dom.btnWakeFromPreview.hidden = true;
      }
      if (isManualTrigger) {
        showToast('Không thể chụp màn hình TV Box lúc này.', 'error');
      }
    } finally {
      if (state.screenshotAbortController === controller) {
        state.screenshotAbortController = null;
      }
      if (requestEpoch === state.peerSelectionEpoch) {
        state.isFetchingScreenshot = false;
        if (isManualTrigger) {
          dom.btnCaptureNow.disabled = false;
        }
      }
    }
  }

  function spawnTapRipple(stageX, stageY) {
    const ripple = document.createElement('span');
    ripple.className = 'tap-ripple';
    ripple.style.left = stageX + 'px';
    ripple.style.top = stageY + 'px';
    dom.previewRippleLayer.appendChild(ripple);

    window.setTimeout(function () {
      if (ripple.parentNode === dom.previewRippleLayer) {
        dom.previewRippleLayer.removeChild(ripple);
      }
    }, 580);
  }

  function showLastTapCoordinates(nx, ny) {
    const pctX = Math.round(nx * 100);
    const pctY = Math.round(ny * 100);
    dom.lastTapBadge.textContent = 'Đã chạm TV: ' + pctX + '% × ' + pctY + '%';
    dom.lastTapBadge.hidden = false;

    if (state.lastTapHideTimer) {
      window.clearTimeout(state.lastTapHideTimer);
    }
    state.lastTapHideTimer = window.setTimeout(function () {
      dom.lastTapBadge.hidden = true;
    }, 2200);
  }

  function handlePreviewStageTap(event) {
    if (!dom.toggleTapToClick.checked) return;
    if (dom.previewImage.hidden) {
      showToast('Chưa có hình ảnh màn hình TV để chạm.', 'warn');
      return;
    }

    const imgWidth = dom.previewImage.clientWidth;
    const imgHeight = dom.previewImage.clientHeight;
    if (imgWidth <= 0 || imgHeight <= 0) return;

    const imgRect = dom.previewImage.getBoundingClientRect();
    const offsetX = event.clientX - imgRect.left;
    const offsetY = event.clientY - imgRect.top;

    if (offsetX < 0 || offsetY < 0 || offsetX > imgWidth || offsetY > imgHeight) {
      return;
    }

    const nx = Number(clamp(offsetX / imgWidth, 0, 1).toFixed(4));
    const ny = Number(clamp(offsetY / imgHeight, 0, 1).toFixed(4));

    const stageRect = dom.previewStage.getBoundingClientRect();
    spawnTapRipple(event.clientX - stageRect.left, event.clientY - stageRect.top);
    showLastTapCoordinates(nx, ny);

    sendAction(
      'tap',
      { nx: nx, ny: ny },
      {
        silentSuccess: true,
        refreshPreviewAfterMs: 500
      }
    );
  }

  /* ========================================================================
     Tab 3: Giả lập Quẹt Thẻ Học Sinh RFID
     ======================================================================== */

  function addRecentCardChip(cardCode) {
    const existingIdx = state.recentCards.indexOf(cardCode);
    if (existingIdx !== -1) {
      state.recentCards.splice(existingIdx, 1);
    }
    state.recentCards.unshift(cardCode);
    if (state.recentCards.length > 6) {
      state.recentCards.pop();
    }
    renderRecentCardChips();
  }

  function renderRecentCardChips() {
    clearChildren(dom.recentCardsList);
    if (state.recentCards.length === 0) {
      dom.recentCardsRow.hidden = true;
      return;
    }

    dom.recentCardsRow.hidden = false;
    state.recentCards.forEach(function (code) {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'recent-chip-btn';
      chip.title = 'Bấm để quẹt lại mã thẻ ' + code;
      chip.textContent = code;
      chip.addEventListener('click', function () {
        submitRfidCard(code);
      });
      dom.recentCardsList.appendChild(chip);
    });
  }

  async function submitRfidCard(overrideCode) {
    const code = String(overrideCode !== undefined ? overrideCode : dom.rfidInput.value).trim();
    if (!code) {
      showToast('Vui lòng nhập mã thẻ học sinh RFID trước khi gửi.', 'warn');
      dom.rfidInput.focus();
      return;
    }

    const shouldSubmit = Boolean(dom.rfidAutoSubmit.checked);
    dom.btnSendCard.disabled = true;

    const result = await postTargetedJson(
      '/api/card-scan',
      {
        cardCode: code,
        submit: shouldSubmit
      },
      {
        successMessage: 'Đã gửi mã thẻ RFID: ' + code,
        refreshPreviewAfterMs: 500
      }
    );

    dom.btnSendCard.disabled = false;

    if (result.ok) {
      addRecentCardChip(code);
      if (overrideCode === undefined && dom.rfidAutoClear.checked) {
        dom.rfidInput.value = '';
      }
      dom.rfidInput.focus();
    }
  }

  /* ========================================================================
     Tab 4: Cấu Hình Tài Khoản, Định Danh LAN (mdnsAlias) & Mã PIN
     ======================================================================== */

  function isUserEditingConfig() {
    if (state.isConfigDirty) return true;
    if (state.pinEditMode !== 'keep') return true;
    const active = document.activeElement;
    return Boolean(active && dom.configForm && dom.configForm.contains(active));
  }

  function isUserEditingOtaConfig() {
    if (state.isOtaConfigDirty) return true;
    const active = document.activeElement;
    return Boolean(
      active &&
      (active === dom.updGithubRepo ||
       active === dom.updGithubToken ||
       active === dom.updClearGithubToken ||
       active === dom.updAutoCheck ||
       active === dom.updAutoInstall)
    );
  }

  function setConfigDirty(dirty) {
    state.isConfigDirty = Boolean(dirty);
    dom.btnResetConfigDraft.hidden = !state.isConfigDirty && state.pinEditMode === 'keep';
    dom.configDirtyNotice.hidden = !state.isConfigDirty && state.pinEditMode === 'keep';
  }

  function ensureAutoRouteOptionExists(routeVal) {
    const cleanVal = String(routeVal || '');
    const exists = Array.from(dom.cfgAutoRoute.options).some(function (opt) {
      return opt.value === cleanVal;
    });

    if (!exists) {
      const customOpt = document.createElement('option');
      customOpt.value = cleanVal;
      customOpt.textContent = 'Đường dẫn tùy chọn (' + cleanVal + ')';
      dom.cfgAutoRoute.appendChild(customOpt);
    }
  }

  function refreshMdnsPreviewText() {
    const devName = dom.cfgDeviceName.value.trim() || 'TV Box Điểm Danh';
    const alias = dom.cfgMdnsAlias.value.trim();
    const fqdn = buildUniqueHostPreview(devName, state.activeDeviceId, alias);
    const port = state.activeDevicePort || 8888;
    dom.cfgMdnsPreview.textContent = 'Địa chỉ riêng: http://' + fqdn + ':' + port;
  }

  function applyConfigValuesToForm(cfg) {
    dom.cfgUsername.value = cfg.username || '';
    dom.cfgPassword.value = '';
    dom.cfgTargetUrl.value = cfg.targetUrl || 'http://diemdanhhs.com';

    const autoRoute = cfg.autoRouteAfterLogin || '';
    ensureAutoRouteOptionExists(autoRoute);
    dom.cfgAutoRoute.value = autoRoute;

    const countdown = clamp(Number(cfg.countdownSeconds) || 30, 3, 300);
    dom.cfgCountdown.value = String(countdown);
    dom.cfgDeviceName.value = cfg.deviceName || 'TV Box Điểm Danh';
    dom.cfgMdnsAlias.value = cfg.mdnsAlias || '';
    refreshMdnsPreviewText();
  }

  function applyOtaConfigValuesToForm(cfg) {
    dom.updGithubRepo.value = cfg.githubRepo || '';
    dom.updGithubToken.value = '';
    dom.updClearGithubToken.checked = false;
    dom.updAutoCheck.checked = cfg.autoCheckUpdate !== undefined ? Boolean(cfg.autoCheckUpdate) : true;
    dom.updAutoInstall.checked = Boolean(cfg.autoInstallUpdate);
  }

  function renderConfigSection(cfg, appInfo, port) {
    state.latestConfigSnapshot = cfg;
    state.activeAutoRoute = cfg.autoRouteAfterLogin || '';
    state.activeDeviceId = cfg.deviceId || appInfo.deviceId || state.activeDeviceId || '';
    state.activeDevicePort = Number(port) || 8888;
    const activeTargetSystem = String(cfg.targetUrl || 'http://diemdanhhs.com').toLowerCase();
    document.querySelectorAll('[data-target-system]').forEach(function (btn) {
      const sysUrl = String(btn.getAttribute('data-target-system') || '').toLowerCase();
      const isDontra = activeTargetSystem.indexOf('dontrahs.com') >= 0;
      const btnDontra = sysUrl.indexOf('dontrahs.com') >= 0;
      btn.classList.toggle('is-active', isDontra === btnDontra);
    });

    state.hasSavedPassword = Boolean(cfg.hasPassword);
    state.hasSavedPin = Boolean(cfg.hasPin);
    state.hasSavedGithubToken = Boolean(cfg.hasGithubToken);

    dom.savedPasswordBadge.hidden = !state.hasSavedPassword;
    dom.cfgPasswordHint.textContent = state.hasSavedPassword
      ? 'Đang có mật khẩu đã lưu — để trống nếu muốn giữ nguyên.'
      : 'Chưa lưu mật khẩu trên TV Box — hãy nhập mật khẩu để tự động đăng nhập.';

    if (state.hasSavedPin) {
      dom.cfgPinBadge.className = 'mini-badge badge-saved';
      dom.cfgPinBadge.textContent = 'Đang bật PIN';
      dom.cfgPinStatusText.textContent = 'Máy TV Box này đang được bảo vệ bằng Mã PIN quản trị.';
      dom.btnSelectClearPin.disabled = false;
    } else {
      dom.cfgPinBadge.className = 'mini-badge';
      dom.cfgPinBadge.textContent = 'Không đặt PIN';
      dom.cfgPinStatusText.textContent = 'Hiện chưa đặt mã PIN — chọn "Đổi / Đặt PIN mới" nếu muốn khóa bảo vệ.';
      dom.btnSelectClearPin.disabled = state.pinEditMode !== 'clear';
    }

    dom.savedGithubTokenBadge.hidden = !state.hasSavedGithubToken;
    dom.clearGithubTokenWrap.hidden = !state.hasSavedGithubToken;
    dom.updGithubTokenHint.textContent = state.hasSavedGithubToken
      ? 'Đang có GitHub Token đã lưu trên TV Box — để trống nếu muốn giữ nguyên.'
      : 'Chỉ cần nhập Personal Access Token nếu kho mã nguồn ở chế độ Riêng tư (Private).';

    if (!state.hasLoadedInitialConfig || !isUserEditingConfig()) {
      applyConfigValuesToForm(cfg);
      state.hasLoadedInitialConfig = true;
    }

    if (!state.hasLoadedInitialOtaConfig || !isUserEditingOtaConfig()) {
      applyOtaConfigValuesToForm(cfg);
      state.hasLoadedInitialOtaConfig = true;
    }
  }

  function setPinEditMode(mode) {
    state.pinEditMode = mode;

    document.querySelectorAll('[data-pin-mode]').forEach(function (btn) {
      btn.classList.toggle('is-active', btn.getAttribute('data-pin-mode') === mode);
    });

    dom.newPinFieldWrap.hidden = mode !== 'change';
    dom.clearPinConfirmWrap.hidden = mode !== 'clear';

    if (mode !== 'change') {
      dom.cfgNewPin.value = '';
    }

    dom.btnResetConfigDraft.hidden = !state.isConfigDirty && mode === 'keep';
    dom.configDirtyNotice.hidden = !state.isConfigDirty && mode === 'keep';

    if (mode === 'change') {
      dom.cfgNewPin.focus();
    }
  }

  function buildOtaConfigFields() {
    const rawRepo = dom.updGithubRepo.value.trim();
    const rawToken = dom.updGithubToken.value.trim();
    const clearSavedToken = Boolean(dom.updClearGithubToken.checked);
    return {
      githubRepo: rawRepo,
      githubToken: clearSavedToken ? '' : rawToken,
      keepExistingGithubToken: !clearSavedToken && rawToken.length === 0,
      autoCheckUpdate: Boolean(dom.updAutoCheck.checked),
      autoInstallUpdate: Boolean(dom.updAutoInstall.checked)
    };
  }

  async function saveSystemConfig(connectNow, overridePinAction, customSuccessMsg) {
    const rawUsername = dom.cfgUsername.value.trim();
    const rawPassword = dom.cfgPassword.value.trim();
    const rawTargetUrl = dom.cfgTargetUrl.value.trim() || 'http://diemdanhhs.com';
    const rawAutoRoute = dom.cfgAutoRoute.value;
    const rawCountdown = clamp(parseInt(dom.cfgCountdown.value, 10) || 30, 3, 300);
    const rawDeviceName = dom.cfgDeviceName.value.trim() || 'TV Box Điểm Danh';
    const rawMdnsAlias = slugifyDnsPart(dom.cfgMdnsAlias.value.trim().replace(/\.local$/i, ''));
    const otaCfg = buildOtaConfigFields();

    const payload = {
      username: rawUsername,
      password: rawPassword,
      keepExistingPassword: rawPassword.length === 0,
      targetUrl: rawTargetUrl,
      autoRouteAfterLogin: rawAutoRoute,
      countdownSeconds: rawCountdown,
      deviceName: rawDeviceName,
      mdnsAlias: rawMdnsAlias,
      githubRepo: otaCfg.githubRepo,
      githubToken: otaCfg.githubToken,
      keepExistingGithubToken: otaCfg.keepExistingGithubToken,
      autoCheckUpdate: otaCfg.autoCheckUpdate,
      autoInstallUpdate: otaCfg.autoInstallUpdate,
      connectNow: Boolean(connectNow)
    };

    const activePinAction = overridePinAction || state.pinEditMode;
    let nextSessionPinAfterSave = null;

    if (activePinAction === 'change') {
      const nextPin = dom.cfgNewPin.value.trim();
      if (!nextPin) {
        showToast('Vui lòng nhập Mã PIN mới hoặc chuyển về "Giữ nguyên PIN".', 'warn');
        dom.cfgNewPin.focus();
        return;
      }
      payload.newPin = nextPin;
      nextSessionPinAfterSave = nextPin;
    } else if (activePinAction === 'clear') {
      payload.newPin = '';
      nextSessionPinAfterSave = '';
    }

    dom.btnSaveOnly.disabled = true;
    dom.btnSaveAndConnect.disabled = true;
    dom.btnSaveOtaConfig.disabled = true;

    const targetPeerSnapshot = getSelectedPeer();
    const result = await postTargetedJson(
      '/api/config',
      payload,
      {
        successMessage: customSuccessMsg || (
          connectNow
            ? 'Đã lưu cấu hình và mở màn hình Điểm danh trên TV Box.'
            : 'Đã lưu cấu hình hệ thống thành công.'
        ),
        refreshPeers: true,
        refreshPreviewAfterMs: connectNow ? 750 : 0
      }
    );

    dom.btnSaveOnly.disabled = false;
    dom.btnSaveAndConnect.disabled = false;
    dom.btnSaveOtaConfig.disabled = false;

    if (result.ok) {
      dom.cfgPassword.value = '';
      dom.updGithubToken.value = '';
      dom.updClearGithubToken.checked = false;
      dom.cfgMdnsAlias.value = rawMdnsAlias;
      refreshMdnsPreviewText();

      if (nextSessionPinAfterSave !== null) {
        setPinForPeer(targetPeerSnapshot, nextSessionPinAfterSave, false);
      }
      setConfigDirty(false);
      state.isOtaConfigDirty = false;
      setPinEditMode('keep');
    }
  }

  /* ========================================================================
     Tab 5: Cập Nhật Phần Mềm Qua GitHub (OTA) & Nhật Ký Hoạt Động
     ======================================================================== */

  function mapUpdateStatusMeta(status, updateAvailable) {
    switch (status) {
      case 'CHECKING':
        return { pillClass: 'status-pill pill-info', label: 'Đang kiểm tra...' };
      case 'UP_TO_DATE':
        return { pillClass: 'status-pill pill-success', label: 'Đang dùng bản mới nhất' };
      case 'UPDATE_AVAILABLE':
        return { pillClass: 'status-pill pill-teal', label: 'Có bản cập nhật mới' };
      case 'DOWNLOADING':
        return { pillClass: 'status-pill pill-info', label: 'Đang tải gói APK...' };
      case 'READY_TO_INSTALL':
        return { pillClass: 'status-pill pill-teal', label: 'Sẵn sàng cài đặt' };
      case 'NEEDS_PERMISSION':
        return { pillClass: 'status-pill pill-warn', label: 'Chờ cấp quyền cài đặt trên TV' };
      case 'INSTALLING':
        return { pillClass: 'status-pill pill-warn', label: 'Đang cài đặt trên TV...' };
      case 'ERROR':
        return { pillClass: 'status-pill pill-danger', label: 'Lỗi cập nhật' };
      default:
        if (updateAvailable) {
          return { pillClass: 'status-pill pill-teal', label: 'Có bản cập nhật mới' };
        }
        return { pillClass: 'status-pill pill-neutral', label: 'Chưa kiểm tra' };
    }
  }

  function renderUpdateSection(upd, _cfg, appInfo) {
    const status = String(upd.status || 'IDLE').toUpperCase();
    state.updateStatus = status;

    const isBusyActive = (
      status === 'CHECKING' ||
      status === 'DOWNLOADING' ||
      status === 'INSTALLING' ||
      status === 'NEEDS_PERMISSION'
    );
    syncFastOtaPolling(isBusyActive);

    const currentVer = formatVersionTag(upd.currentVersion || appInfo.versionName || '1.0.10');
    const latestVerRaw = String(upd.latestVersion || '').trim();
    state.latestVersionRaw = latestVerRaw;
    const latestVer = formatVersionTag(latestVerRaw);
    const updateAvail = Boolean(upd.updateAvailable);
    const hasApkUrl = Boolean(String(upd.apkDownloadUrl || '').trim());

    if (updateAvail) {
      dom.headerUpdateBadge.hidden = false;
      dom.headerUpdateBadgeText.textContent = latestVer
        ? ('Có bản mới ' + latestVer)
        : 'Có bản mới';
      dom.tabUpdateDot.hidden = false;
      dom.tabUpdateDot.textContent = latestVer || 'Mới';
      dom.secUpdate.classList.add('has-update-available');
    } else {
      dom.headerUpdateBadge.hidden = true;
      dom.tabUpdateDot.hidden = true;
      dom.secUpdate.classList.remove('has-update-available');
    }

    const statusMeta = mapUpdateStatusMeta(status, updateAvail);
    dom.otaStatusBadge.className = statusMeta.pillClass;
    dom.otaStatusBadge.textContent = statusMeta.label;

    const lastChecked = String(upd.lastCheckedTime || '').trim();
    dom.otaLastChecked.textContent = lastChecked
      ? ('Kiểm tra lúc: ' + lastChecked)
      : 'Chưa kiểm tra phiên này';

    dom.otaCurrentVersion.textContent = currentVer;

    if (latestVer) {
      dom.otaLatestVersion.textContent = latestVer;
      dom.otaLatestVersion.classList.remove('ota-version-muted');
      dom.otaLatestCard.classList.toggle('is-highlight', updateAvail);
    } else {
      dom.otaLatestVersion.textContent = status === 'CHECKING' ? 'Đang tra cứu...' : 'Chưa có dữ liệu';
      dom.otaLatestVersion.classList.add('ota-version-muted');
      dom.otaLatestCard.classList.remove('is-highlight');
    }

    const messageText = String(upd.message || '').trim();
    dom.otaMessageText.textContent = messageText || (
      'Nhập địa chỉ GitHub Repository (hoặc đường dẫn trực tiếp tới file .apk) rồi bấm "Kiểm tra cập nhật".'
    );
    dom.otaMessageText.classList.toggle('is-error', status === 'ERROR');
    dom.otaMessageText.classList.toggle('is-avail', updateAvail && status !== 'ERROR');

    const pct = clamp(Math.round(Number(upd.downloadProgress) || 0), 0, 100);
    const apkSize = Math.max(0, Number(upd.apkSizeBytes) || 0);
    const downloadedBytes = Math.max(0, Number(upd.downloadedBytes) || 0);
    const showProgress = (
      status === 'DOWNLOADING' ||
      (status === 'READY_TO_INSTALL' && (pct > 0 || apkSize > 0))
    );

    if (showProgress) {
      dom.otaProgressBox.hidden = false;
      dom.otaProgressLabel.textContent = status === 'READY_TO_INSTALL'
        ? 'Đã tải hoàn tất gói cài đặt APK'
        : 'Đang tải gói cài đặt APK về TV Box...';
      dom.otaProgressPercent.textContent = pct + '%';
      dom.otaProgressBarFill.style.width = pct + '%';
      dom.otaProgressBarAria.setAttribute('aria-valuenow', String(pct));
      dom.otaProgressFileName.textContent = String(upd.apkFileName || 'CardReader-update.apk');

      if (apkSize > 0) {
        dom.otaProgressBytes.textContent = formatBytesMb(downloadedBytes) + ' / ' + formatBytesMb(apkSize);
      } else if (downloadedBytes > 0) {
        dom.otaProgressBytes.textContent = 'Đã tải ' + formatBytesMb(downloadedBytes);
      } else {
        dom.otaProgressBytes.textContent = 'Đang kết nối máy chủ phát hành...';
      }
    } else {
      dom.otaProgressBox.hidden = true;
    }

    if (status === 'NEEDS_PERMISSION') {
      dom.otaTvGuideBanner.hidden = false;
      dom.otaTvGuideTitle.textContent = 'TV Box cần cấp quyền "Cài đặt ứng dụng không rõ nguồn gốc"';
      dom.otaTvGuideDesc.textContent = 'Màn hình cấp quyền đã mở trên TV. Bấm nút bên dưới để chuyển sang khung Màn hình TV và bật Chạm từ xa gạt công tắc cho phép.';
    } else if (status === 'INSTALLING') {
      dom.otaTvGuideBanner.hidden = false;
      dom.otaTvGuideTitle.textContent = 'Hộp thoại cài đặt Android đang hiển thị trên TV Box';
      dom.otaTvGuideDesc.textContent = 'Bấm nút bên dưới để mở khung Màn hình TV trực tiếp và chạm xác nhận "Cài đặt / Cập nhật" trên TV.';
    } else {
      dom.otaTvGuideBanner.hidden = true;
    }

    const releaseTitle = String(upd.releaseTitle || '').trim();
    const releaseNotes = String(upd.releaseNotes || '').trim();
    const apkFileName = String(upd.apkFileName || '').trim();
    const publishedAt = formatPublishedDate(upd.publishedAt);

    if (releaseTitle || releaseNotes || apkFileName) {
      dom.otaReleaseBox.hidden = false;
      dom.otaReleaseTitle.textContent = releaseTitle || (
        latestVer ? ('Bản phát hành ' + latestVer) : 'Thông tin gói phát hành APK'
      );

      let apkSummary = apkFileName;
      if (apkSize > 0) {
        apkSummary = (apkFileName ? (apkFileName + '  |  ') : '') + formatBytesMb(apkSize);
      }
      dom.otaApkBadge.textContent = apkSummary;
      dom.otaPublishedAt.textContent = publishedAt;
      dom.otaReleaseNotes.textContent = releaseNotes || 'Không có ghi chú phát hành chi tiết cho phiên bản này.';
    } else {
      dom.otaReleaseBox.hidden = true;
    }

    const isBusy = status === 'CHECKING' || status === 'DOWNLOADING';
    dom.btnCheckUpdate.disabled = isBusy;
    dom.btnCheckUpdateLabel.textContent = status === 'CHECKING'
      ? 'Đang kiểm tra...'
      : 'Kiểm tra cập nhật';

    const canInstallNormal = (
      updateAvail ||
      status === 'READY_TO_INSTALL' ||
      status === 'NEEDS_PERMISSION'
    ) && !isBusy;

    dom.btnInstallUpdate.disabled = !canInstallNormal;
    if (status === 'DOWNLOADING') {
      dom.btnInstallUpdateLabel.textContent = 'Đang tải APK (' + pct + '%)';
    } else if (status === 'READY_TO_INSTALL') {
      dom.btnInstallUpdateLabel.textContent = 'Mở Cài đặt APK ngay';
    } else if (status === 'NEEDS_PERMISSION') {
      dom.btnInstallUpdateLabel.textContent = 'Cài đặt sau khi cấp quyền';
    } else {
      dom.btnInstallUpdateLabel.textContent = 'Tải & Cập nhật ngay';
    }

    if (dom.btnDismissUpdate) {
      dom.btnDismissUpdate.hidden = !(updateAvail && !isBusy);
    }
    dom.btnForceReinstall.hidden = !(hasApkUrl && !updateAvail && !isBusy);
  }

  async function requestUpdateCheck() {
    const otaCfg = buildOtaConfigFields();
    if (!otaCfg.githubRepo) {
      showToast('Vui lòng nhập GitHub Repository (VD: owner/repo) hoặc URL file .apk trước khi kiểm tra.', 'warn');
      dom.updGithubRepo.focus();
      return;
    }

    dom.btnCheckUpdate.disabled = true;
    dom.btnCheckUpdateLabel.textContent = 'Đang kiểm tra...';

    const result = await postTargetedJson(
      '/api/update/check',
      {
        githubRepo: otaCfg.githubRepo,
        githubToken: otaCfg.githubToken,
        keepExistingGithubToken: otaCfg.keepExistingGithubToken,
        autoCheckUpdate: otaCfg.autoCheckUpdate,
        autoInstallUpdate: otaCfg.autoInstallUpdate
      },
      {
        successMessage: 'Đang kiểm tra phiên bản mới trên GitHub...'
      }
    );

    if (result.ok) {
      dom.updGithubToken.value = '';
      dom.updClearGithubToken.checked = false;
      state.isOtaConfigDirty = false;
      syncFastOtaPolling(true);
    } else {
      dom.btnCheckUpdate.disabled = false;
      dom.btnCheckUpdateLabel.textContent = 'Kiểm tra cập nhật';
    }
  }

  async function requestUpdateInstall(forceInstall) {
    dom.btnInstallUpdate.disabled = true;
    dom.btnForceReinstall.disabled = true;

    const result = await postTargetedJson(
      '/api/update/install',
      {
        forceInstall: Boolean(forceInstall),
        apkUrl: ''
      },
      {
        successMessage: forceInstall
          ? 'Đã gửi lệnh tải và cài đặt lại bản mới nhất trên TV Box.'
          : 'Đã bắt đầu tải và cập nhật phần mềm trên TV Box.',
        refreshPreviewAfterMs: 900
      }
    );

    dom.btnForceReinstall.disabled = false;
    if (result.ok) {
      syncFastOtaPolling(true);
    } else {
      fetchStatus();
    }
  }

  function normalizeLogLevel(level) {
    const lv = String(level || 'INFO').toUpperCase();
    if (lv === 'ERROR' || lv === 'WARN' || lv === 'SUCCESS' || lv === 'INFO') {
      return lv;
    }
    if (lv === 'WARNING') return 'WARN';
    return 'INFO';
  }

  function renderLogs(logsArray) {
    dom.logCountBadge.textContent = String(logsArray.length);

    const filtered = state.logFilter === 'ISSUES'
      ? logsArray.filter(function (entry) {
          const lv = normalizeLogLevel(entry && entry.level);
          return lv === 'WARN' || lv === 'ERROR';
        })
      : logsArray;

    const newestTs = filtered.length > 0 ? (filtered[0].timestampMs || filtered[0].time || '') : 'empty';
    const oldestTs = filtered.length > 0 ? (filtered[filtered.length - 1].timestampMs || '') : '';
    const signature = state.selectedPeerId + '|' + state.logFilter + '|' + filtered.length + '|' + newestTs + '|' + oldestTs;

    if (signature === state.lastLogRenderSignature) {
      return;
    }
    state.lastLogRenderSignature = signature;

    clearChildren(dom.logList);

    if (filtered.length === 0) {
      dom.logEmptyState.hidden = false;
      dom.logEmptyState.textContent = state.logFilter === 'ISSUES'
        ? 'Không có cảnh báo hoặc lỗi nào trong nhật ký hiện tại.'
        : 'Chưa có bản ghi nhật ký nào từ TV Box.';
      return;
    }

    dom.logEmptyState.hidden = true;
    const fragment = document.createDocumentFragment();

    filtered.forEach(function (entry) {
      const row = document.createElement('div');
      row.className = 'log-row';

      const timeEl = document.createElement('span');
      timeEl.className = 'log-time';
      timeEl.textContent = String((entry && entry.time) || '--:--:--');

      const normLevel = normalizeLogLevel(entry && entry.level);
      const badgeEl = document.createElement('span');
      badgeEl.className = 'log-level level-' + normLevel;
      badgeEl.textContent = normLevel;

      const msgEl = document.createElement('span');
      msgEl.className = 'log-msg';
      msgEl.textContent = String((entry && entry.message) || '');

      row.appendChild(timeEl);
      row.appendChild(badgeEl);
      row.appendChild(msgEl);
      fragment.appendChild(row);
    });

    dom.logList.appendChild(fragment);
  }

  /* ========================================================================
     Gắn kết toàn bộ sự kiện người dùng & Phím tắt điều hướng (Alt + 1..5)
     ======================================================================== */

  function togglePasswordVisibility(inputEl) {
    if (!inputEl) return;
    inputEl.type = inputEl.type === 'password' ? 'text' : 'password';
  }

  function bindEvents() {
    // 1. Nút Giao diện Sáng/Tối & Chế độ Bố cục & Quét LAN trên Header
    dom.btnToggleTheme.addEventListener('click', function () {
      const next = state.theme === 'dark' ? 'light' : 'dark';
      applyTheme(next, true);
    });

    dom.btnToggleLayoutMode.addEventListener('click', function () {
      const next = state.layoutMode === 'tabs' ? 'console' : 'tabs';
      applyLayoutMode(next, true);
      showToast(
        next === 'console'
          ? 'Đã bật chế độ hiện đầy đủ tất cả khu vực trên 1 trang.'
          : 'Đã bật chế độ Chia ngăn gọn theo từng Tab chức năng.',
        'info'
      );
    });

    dom.btnHeaderScanLan.addEventListener('click', function () {
      triggerActiveLanScan();
    });

    dom.btnScanLanFleet.addEventListener('click', function () {
      triggerActiveLanScan();
    });

    dom.headerUpdateBadge.addEventListener('click', function () {
      switchWorkspaceTab('system');
      window.setTimeout(function () {
        if (dom.secUpdate) {
          dom.secUpdate.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }
      }, 60);
    });

    // 2. Thanh thiết bị TV Box & Thêm IP nhanh
    dom.btnFleetSummaryJump.addEventListener('click', function () {
      switchWorkspaceTab('fleet');
    });

    dom.btnGoFleetTab.addEventListener('click', function () {
      switchWorkspaceTab('fleet');
    });

    dom.chkAutoOpenFleet.addEventListener('change', function () {
      safeLocalSet(AUTO_OPEN_FLEET_KEY, dom.chkAutoOpenFleet.checked ? '1' : '0');
    });

    dom.btnQuickAddPeer.addEventListener('click', function () {
      const nextHidden = !dom.quickAddPeerBar.hidden;
      dom.quickAddPeerBar.hidden = nextHidden;
      if (!nextHidden) {
        dom.quickAddPeerInput.focus();
      }
    });

    dom.btnCancelQuickAdd.addEventListener('click', function () {
      dom.quickAddPeerBar.hidden = true;
    });

    dom.quickAddPeerForm.addEventListener('submit', function (e) {
      e.preventDefault();
      addManualPeerByAddress(dom.quickAddPeerInput.value, dom.quickAddPeerInput, true);
    });

    // 3. Chuyển đổi 5 Tab chức năng (Click + Mũi tên Trái/Phải + Alt+1..5)
    document.querySelectorAll('[data-tab]').forEach(function (tabBtn) {
      tabBtn.addEventListener('click', function () {
        const targetTab = tabBtn.getAttribute('data-tab') || 'interface';
        switchWorkspaceTab(targetTab);
        if (state.peers.length >= 2) {
          dom.multiPeerBanner.hidden = targetTab === 'fleet' && state.layoutMode === 'tabs';
        }
      });
    });

    dom.workspaceTabList.addEventListener('keydown', function (e) {
      if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
      e.preventDefault();
      const idx = TAB_ORDER.indexOf(state.activeTab);
      const nextIdx = e.key === 'ArrowRight'
        ? (idx + 1) % TAB_ORDER.length
        : (idx - 1 + TAB_ORDER.length) % TAB_ORDER.length;
      const nextTab = TAB_ORDER[nextIdx];
      switchWorkspaceTab(nextTab);
      const activeBtn = dom.workspaceTabList.querySelector('[data-tab="' + nextTab + '"]');
      if (activeBtn) activeBtn.focus();
    });

    // 4. Tab 1 Cột Trái: Live Preview & Chạm từ xa
    dom.btnCaptureNow.addEventListener('click', function () {
      refreshScreenshot(true);
    });

    dom.toggleAutoRefresh.addEventListener('change', function () {
      if (dom.toggleAutoRefresh.checked) {
        refreshScreenshot(false);
      }
    });

    dom.toggleTapToClick.addEventListener('change', function () {
      const active = dom.toggleTapToClick.checked;
      dom.previewStage.classList.toggle('is-touch-enabled', active);
      dom.touchModeIndicator.hidden = !active;
    });

    dom.previewStage.addEventListener('click', function (e) {
      if (e.target && e.target.closest('button')) return;
      handlePreviewStageTap(e);
    });

    dom.btnWakeFromPreview.addEventListener('click', function () {
      sendAction('connect_now', {}, { refreshPreviewAfterMs: 700 });
    });

    // Các nút tác vụ phiên data-action
    document.querySelectorAll('[data-action]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        const actionName = btn.getAttribute('data-action');
        if (!actionName) return;
        sendAction(actionName, {}, { refreshPeers: true });
      });
    });

    // 5. Tab 1 Cột Phải: Bộ Tự Chọn Giao Diện Web hiển thị trên TV
    dom.toggleSaveWebDefault.addEventListener('change', function () {
      safeLocalSet(SAVE_DEFAULT_ROUTE_KEY, dom.toggleSaveWebDefault.checked ? '1' : '0');
    });

    document.querySelectorAll('[data-target-system]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        const sysUrl = btn.getAttribute('data-target-system');
        if (!sysUrl) return;
        dom.cfgTargetUrl.value = sysUrl;
        applyWebInterfaceOnSelectedPeer(sysUrl, sysUrl.indexOf('dontrahs.com') >= 0 ? 'Hệ thống Đón trả (dontrahs.com)' : 'Hệ thống Điểm danh (diemdanhhs.com)');
      });
    });

    document.querySelectorAll('#sec-actions [data-web-route]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        const targetRoute = btn.getAttribute('data-web-route');
        if (!targetRoute) return;
        const nameEl = btn.querySelector('.interface-name');
        const label = nameEl ? nameEl.textContent : targetRoute;
        applyWebInterfaceOnSelectedPeer(targetRoute, label);
      });
    });

    dom.btnApplyInterfaceToMany.addEventListener('click', function () {
      syncBatchSelectWithLastInterface();
      dom.batchSaveDefault.checked = dom.toggleSaveWebDefault.checked;
      switchWorkspaceTab('fleet');
      window.setTimeout(function () {
        dom.batchRouteSelect.focus();
      }, 80);
    });

    dom.customNavForm.addEventListener('submit', function (e) {
      e.preventDefault();
      const rawVal = dom.customNavInput.value.trim();
      const rawLabel = dom.customNavLabelInput.value.trim();
      applyWebInterfaceOnSelectedPeer(rawVal, rawLabel || rawVal);
    });

    dom.btnSaveCustomNav.addEventListener('click', function () {
      addCustomSavedRoute(dom.customNavLabelInput.value, dom.customNavInput.value);
    });

    // 6. Tab 2: Dàn Máy LAN & Điều khiển đồng loạt
    if (dom.fleetSearchInput) {
      dom.fleetSearchInput.addEventListener('input', function () {
        state.fleetSearchQuery = dom.fleetSearchInput.value || '';
        renderFleetList();
      });
    }

    dom.manualPeerForm.addEventListener('submit', function (e) {
      e.preventDefault();
      addManualPeerByAddress(dom.manualPeerInput.value, dom.manualPeerInput, false);
    });

    dom.btnSelectAllPeers.addEventListener('click', function () {
      state.peers.forEach(function (peer) {
        if (peer.online) {
          const k = getPeerBatchTarget(peer);
          if (k) state.batchSelectedTargets[k] = true;
        }
      });
      state.lastFleetListSignature = '';
      renderFleetList();
      renderBatchSelectionCounter();
    });

    dom.btnDeselectAllPeers.addEventListener('click', function () {
      state.batchSelectedTargets = {};
      state.lastFleetListSignature = '';
      renderFleetList();
      renderBatchSelectionCounter();
    });

    dom.btnBatchApplyInterface.addEventListener('click', function () {
      const rawSelected = dom.batchRouteSelect.value;
      const parsed = parseInterfaceTarget(rawSelected);
      if (!parsed.valid) return;
      executeBatchCommand(
        '/api/action',
        {
          action: 'select_web_interface',
          payload: {
            route: parsed.route,
            url: parsed.url,
            saveAsDefault: Boolean(dom.batchSaveDefault.checked),
            autoLaunch: true
          }
        },
        'Đổi giao diện đồng loạt (' + rawSelected + ')'
      );
    });

    dom.btnBatchConnectNow.addEventListener('click', function () {
      executeBatchCommand(
        '/api/action',
        { action: 'connect_now', payload: {} },
        'Mở Điểm Danh hàng loạt'
      );
    });

    dom.btnBatchReload.addEventListener('click', function () {
      executeBatchCommand(
        '/api/action',
        { action: 'reload', payload: {} },
        'Tải lại trang hàng loạt'
      );
    });

    dom.btnBatchCheckUpdate.addEventListener('click', function () {
      executeBatchCommand(
        '/api/update/check',
        {},
        'Kiểm tra cập nhật hàng loạt'
      );
    });

    if (dom.btnBatchInstallUpdate) {
      dom.btnBatchInstallUpdate.addEventListener('click', function () {
        executeBatchCommand(
          '/api/update/install',
          { forceInstall: false, apkUrl: '' },
          'Cập nhật OTA cho các TV Box đã chọn'
        );
      });
    }

    dom.btnCloseBatchResult.addEventListener('click', function () {
      dom.batchResultBox.hidden = true;
    });

    // 7. Tab 3: Quẹt thẻ RFID & Remote TV ảo
    dom.rfidForm.addEventListener('submit', function (e) {
      e.preventDefault();
      submitRfidCard();
    });

    document.querySelectorAll('[data-key]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        const keyName = btn.getAttribute('data-key');
        if (!keyName) return;
        sendAction(
          'key',
          { key: keyName },
          { silentSuccess: true, refreshPreviewAfterMs: 450 }
        );
      });
    });

    document.querySelectorAll('[data-scroll-dy]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        const dy = parseInt(btn.getAttribute('data-scroll-dy'), 10) || 0;
        sendAction(
          'scroll',
          { dx: 0, dy: dy },
          { silentSuccess: true, refreshPreviewAfterMs: 450 }
        );
      });
    });

    function applyTvZoom(nextZoom) {
      const bounded = clamp(Math.round(Number(nextZoom) || 100), 60, 180);
      state.currentZoom = bounded;
      dom.zoomCurrentBadge.textContent = bounded + '%';
      dom.zoomRangeInput.value = String(bounded);
      sendAction('zoom', { zoomPercent: bounded }, { refreshPreviewAfterMs: 500 });
    }

    document.querySelectorAll('[data-zoom]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        applyTvZoom(Number(btn.getAttribute('data-zoom')));
      });
    });

    dom.btnZoomOut.addEventListener('click', function () {
      applyTvZoom(state.currentZoom - 10);
    });

    dom.btnZoomIn.addEventListener('click', function () {
      applyTvZoom(state.currentZoom + 10);
    });

    dom.zoomRangeInput.addEventListener('input', function () {
      dom.zoomCurrentBadge.textContent = dom.zoomRangeInput.value + '%';
    });

    dom.zoomRangeInput.addEventListener('change', function () {
      applyTvZoom(Number(dom.zoomRangeInput.value));
    });

    dom.inputTextForm.addEventListener('submit', function (e) {
      e.preventDefault();
      const textVal = dom.remoteTextInput.value;
      if (!textVal) {
        showToast('Vui lòng nhập nội dung văn bản cần gửi lên TV.', 'warn');
        dom.remoteTextInput.focus();
        return;
      }
      sendAction(
        'input_text',
        {
          text: textVal,
          submit: Boolean(dom.remoteTextSubmit.checked)
        },
        {
          successMessage: 'Đã gửi văn bản vào ô đang chọn trên TV.'
        }
      ).then(function (res) {
        if (res && res.ok) {
          dom.remoteTextInput.value = '';
        }
      });
    });

    // 8. Tab 4: Cấu hình máy & Mã PIN
    dom.btnSwitchPeerFromConfig.addEventListener('click', function () {
      switchWorkspaceTab('fleet');
    });

    const configInputs = [
      dom.cfgUsername,
      dom.cfgPassword,
      dom.cfgTargetUrl,
      dom.cfgAutoRoute,
      dom.cfgCountdown,
      dom.cfgDeviceName,
      dom.cfgMdnsAlias
    ];

    configInputs.forEach(function (el) {
      el.addEventListener('input', function () {
        setConfigDirty(true);
        if (el === dom.cfgDeviceName || el === dom.cfgMdnsAlias) {
          refreshMdnsPreviewText();
        }
      });
      el.addEventListener('change', function () {
        setConfigDirty(true);
      });
    });

    dom.btnResetConfigDraft.addEventListener('click', function () {
      if (state.latestConfigSnapshot) {
        applyConfigValuesToForm(state.latestConfigSnapshot);
        applyOtaConfigValuesToForm(state.latestConfigSnapshot);
      }
      setConfigDirty(false);
      state.isOtaConfigDirty = false;
      setPinEditMode('keep');
      showToast('Đã khôi phục biểu mẫu về cấu hình đang chạy trên TV Box.', 'info');
    });

    dom.btnToggleCfgPassword.addEventListener('click', function () {
      togglePasswordVisibility(dom.cfgPassword);
    });

    dom.btnToggleNewPin.addEventListener('click', function () {
      togglePasswordVisibility(dom.cfgNewPin);
    });

    document.querySelectorAll('[data-pin-mode]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        const mode = btn.getAttribute('data-pin-mode') || 'keep';
        setPinEditMode(mode);
      });
    });

    dom.btnApplyNewPinNow.addEventListener('click', function () {
      saveSystemConfig(false, 'change');
    });

    dom.btnApplyClearPinNow.addEventListener('click', function () {
      saveSystemConfig(false, 'clear');
    });

    dom.btnSaveOnly.addEventListener('click', function () {
      saveSystemConfig(false);
    });

    dom.configForm.addEventListener('submit', function (e) {
      e.preventDefault();
      saveSystemConfig(true);
    });

    // 9. Tab 5: Cập nhật GitHub OTA & Nhật ký hệ thống
    [dom.updGithubRepo, dom.updGithubToken, dom.updClearGithubToken, dom.updAutoCheck, dom.updAutoInstall].forEach(function (el) {
      if (!el) return;
      el.addEventListener('input', function () {
        state.isOtaConfigDirty = true;
      });
      el.addEventListener('change', function () {
        state.isOtaConfigDirty = true;
      });
    });

    dom.updGithubRepo.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') {
        e.preventDefault();
        requestUpdateCheck();
      }
    });

    dom.btnToggleGithubToken.addEventListener('click', function () {
      togglePasswordVisibility(dom.updGithubToken);
    });

    dom.btnCheckUpdate.addEventListener('click', function () {
      requestUpdateCheck();
    });

    dom.btnInstallUpdate.addEventListener('click', function () {
      requestUpdateInstall(false);
    });

    dom.btnForceReinstall.addEventListener('click', function () {
      requestUpdateInstall(true);
    });

    dom.btnSaveOtaConfig.addEventListener('click', function () {
      saveSystemConfig(false, null, 'Đã lưu cài đặt nguồn cập nhật GitHub trên TV Box.');
    });

    if (dom.btnDismissUpdate) {
      dom.btnDismissUpdate.addEventListener('click', function () {
        sendAction(
          'dismiss_update',
          { version: state.latestVersionRaw || '' },
          {
            successMessage: 'Đã bỏ qua bản cập nhật này — thiết bị giữ nguyên phiên bản hiện tại bình thường.',
            refreshPeers: true
          }
        );
      });
    }

    dom.btnFocusPreviewForInstall.addEventListener('click', function () {
      switchWorkspaceTab('interface');
      dom.toggleAutoRefresh.checked = true;
      dom.toggleTapToClick.checked = true;
      dom.previewStage.classList.add('is-touch-enabled');
      dom.touchModeIndicator.hidden = false;
      refreshScreenshot(true);
      window.setTimeout(function () {
        if (dom.secPreview) {
          dom.secPreview.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }
      }, 60);
    });

    document.querySelectorAll('[data-log-filter]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        const nextFilter = btn.getAttribute('data-log-filter') || 'ALL';
        state.logFilter = nextFilter;
        document.querySelectorAll('[data-log-filter]').forEach(function (b) {
          b.classList.toggle('is-active', b === btn);
        });
        fetchStatus();
      });
    });

    dom.btnClearLogs.addEventListener('click', function () {
      sendAction('clear_logs', {}, { refreshPreviewAfterMs: 0 });
    });

    // 10. Modal Mã PIN phiên
    dom.headerPinBtn.addEventListener('click', function () {
      openPinModal(null, getSelectedPeer());
    });

    dom.btnClosePinModal.addEventListener('click', closePinModal);
    dom.btnCancelPinModal.addEventListener('click', closePinModal);

    dom.pinModalBackdrop.addEventListener('click', function (e) {
      if (e.target === dom.pinModalBackdrop) {
        closePinModal();
      }
    });

    dom.btnClearSessionPin.addEventListener('click', function () {
      setPinForPeer(state.pinModalTargetPeer || getSelectedPeer(), '', dom.pinApplyAllCheckbox.checked);
      dom.sessionPinInput.value = '';
      state.lastFleetListSignature = '';
      renderFleetList();
      showToast('Đã xóa mã PIN lưu tạm trong phiên này.', 'info');
      closePinModal();
    });

    dom.pinUnlockForm.addEventListener('submit', function (e) {
      e.preventDefault();
      const enteredPin = dom.sessionPinInput.value.trim();
      if (!enteredPin) {
        showToast('Vui lòng nhập Mã PIN quản trị.', 'warn');
        dom.sessionPinInput.focus();
        return;
      }

      setPinForPeer(
        state.pinModalTargetPeer || getSelectedPeer(),
        enteredPin,
        Boolean(dom.pinApplyAllCheckbox.checked)
      );
      const retryFn = state.pendingPinRetryFn;
      closePinModal();
      state.lastFleetListSignature = '';
      renderFleetList();
      showToast('Đã lưu Mã PIN cho phiên điều khiển.', 'success');

      if (typeof retryFn === 'function') {
        retryFn();
      }
    });

    // 11. Phím tắt toàn cục: Escape đóng hộp thoại & Alt + 1..5 chuyển nhanh phân khu
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') {
        if (!dom.pinModalBackdrop.hidden) {
          closePinModal();
        } else if (!dom.quickAddPeerBar.hidden) {
          dom.quickAddPeerBar.hidden = true;
        }
        return;
      }

      if (e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey) {
        const idx = parseInt(e.key, 10) - 1;
        if (idx >= 0 && idx < TAB_ORDER.length) {
          e.preventDefault();
          switchWorkspaceTab(TAB_ORDER[idx]);
        }
      }
    });

    document.addEventListener('visibilitychange', function () {
      if (!document.hidden) {
        fetchPeers();
        fetchStatus();
        if (dom.toggleAutoRefresh.checked) {
          refreshScreenshot(false);
        }
      }
    });
  }

  /* ========================================================================
     Khởi chạy Portal & Vòng lặp đồng bộ thời gian thực
     ======================================================================== */

  function restorePreferences() {
    const savedTheme = safeLocalGet(THEME_STORAGE_KEY, 'dark');
    applyTheme(savedTheme, false);

    const savedLayout = safeLocalGet(LAYOUT_STORAGE_KEY, 'tabs');
    applyLayoutMode(savedLayout, false);

    const savedSaveDefault = safeLocalGet(SAVE_DEFAULT_ROUTE_KEY, '1');
    dom.toggleSaveWebDefault.checked = savedSaveDefault !== '0';

    const savedAutoFleet = safeLocalGet(AUTO_OPEN_FLEET_KEY, '0');
    dom.chkAutoOpenFleet.checked = savedAutoFleet === '1';

    loadSavedCustomRoutes();
    parseInitialQueryDevice();
  }

  function startPortal() {
    restorePreferences();
    bindEvents();
    updateHeaderPinBadge();

    fetchPeers();
    fetchStatus();
    if (dom.toggleAutoRefresh.checked) {
      refreshScreenshot(false);
    }

    window.setInterval(function () {
      if (!document.hidden) {
        fetchPeers();
      }
    }, PEERS_POLL_MS);

    window.setInterval(function () {
      if (!document.hidden) {
        fetchStatus();
      }
    }, STATUS_POLL_MS);

    window.setInterval(function () {
      if (!document.hidden && dom.toggleAutoRefresh.checked && state.lanOnline) {
        refreshScreenshot(false);
      }
    }, SCREENSHOT_POLL_MS);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', startPortal);
  } else {
    startPortal();
  }
})();
