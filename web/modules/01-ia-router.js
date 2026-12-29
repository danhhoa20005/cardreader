/* ============================================================================
 * MODULE 1: IA ROUTER & TELECOM NOC OVERVIEW (v6.0.0)
 * - Always-Expanded Full Left Sidebar matching cmis-web (GIÁM SÁT / VẬN HÀNH / QUẢN TRỊ)
 * - Telecom NOC Overview:
 *     * 5 Crystal-Clear KPIs (Operating Rate %, New Boxes, Deployed Boxes, Status/Scanners, Active Faults)
 *     * Synchronized Hierarchical Drill-Down: Toàn quốc -> Tỉnh/Thành -> Xã/Phường -> Trường -> Phân hiệu
 *     * Immediate Panels on Overview: DS Máy mới, Cảnh báo & Các lỗi đang xảy ra, DS Máy cũ
 *     * Direct Remote Actions: Điều khiển, Cấu hình trực tiếp, Update APK từ xa, Reset, Lịch sử IP Box/Switch
 * - Zero Guides / Zero Mandatory Permission Locks
 * ============================================================================ */
(function () {
  'use strict';

  function isLegacyRollbackRequested() {
    try {
      const sp = new URLSearchParams(window.location.search || '');
      if (sp.get('ui') === 'legacy') {
        localStorage.setItem('cmis_ui_mode', 'legacy');
        return true;
      }
      if (sp.get('ui') === 'v4') {
        localStorage.removeItem('cmis_ui_mode');
        return false;
      }
      return localStorage.getItem('cmis_ui_mode') === 'legacy';
    } catch (_) {
      return false;
    }
  }

  if (isLegacyRollbackRequested()) {
    window.__CMIS_UX_LEGACY__ = true;
    return;
  }

  document.documentElement.classList.add('cmis-ux-v4');

  const UX = (window.__CMIS_UX__ = {
    version: '6.1.5',
    activePillar: 'overview',
    activeNavRoute: 'overview',
    devicesSubView: 'CONSOLE',    // CONSOLE | SITES | TABLE | ASSIGN
    deviceDetailTab: 'control',   // control | localhost | config | history
    monitoringView: 'geo',        // geo | lan | wall
    monitoringLanSub: 'topo',     // topo | matrix | arch
    alertsSubTab: 'diagnostics',  // diagnostics | commands | events
    settingsSubTab: 'profile',    // profile | system | users | security
    unitsSubView: 'tree',         // zones | tree | report
    ovDrill: {
      provId: '',
      wardId: '',
      schoolId: '',
      branchId: ''
    },
    ovAppFilter: 'ALL',           // ALL | TV_BOX | PALUZZ_BOX
    ovDeckFilter: 'ALL',          // ALL | ONLINE | OFFLINE | ALERT | UNSETUP | SETUP_DONE
    ovDeckViewMode: 'table',
    ovDeckQuery: '',
    monFilter: {
      zone: '',
      prov: '',
      ward: '',
      school: '',
      branch: '',
      cat: 'ALL',
      health: 'ALL',
      q: ''
    },
    modules: {},
    ready: false
  });

  // Thanh menu trái phô diễn đầy đủ 100% không thu gọn, bố cục chuẩn cmis-web (GIÁM SÁT / VẬN HÀNH / QUẢN TRỊ)
  const SIDEBAR_GROUPS = [
    {
      section: 'GIÁM SÁT',
      items: [
        { route: 'overview', pillar: 'overview',   label: 'Tổng quan',          mobileLabel: 'Tổng quan', minRole: 'viewer' },
        { route: 'map',      pillar: 'monitoring', label: 'Sơ đồ kết nối',      mobileLabel: 'Sơ đồ',     minRole: 'viewer' },
        { route: 'wall',     pillar: '',           label: 'Màn hình trực tiếp', mobileLabel: 'Màn TV',    minRole: 'viewer' },
        { route: 'alerts',   pillar: 'alerts',     label: 'Cảnh báo sự cố',     mobileLabel: 'Cảnh báo',  minRole: 'viewer', badgeKind: 'alerts' }
      ]
    },
    {
      section: 'VẬN HÀNH',
      items: [
        { route: 'devices',  pillar: 'devices',    label: 'Quản lý thiết bị',   mobileLabel: 'Thiết bị',  minRole: 'viewer', badgeKind: 'devices' },
        { route: 'assign',   pillar: '',           label: 'Gán & Setup từng Box', mobileLabel: 'Setup 1 Box', minRole: 'operator', badgeKind: 'pending' },
        { route: 'commands', pillar: '',           label: 'Nhật ký lệnh',       mobileLabel: 'Lệnh',      minRole: 'viewer' }
      ]
    },
    {
      section: 'QUẢN TRỊ',
      items: [
        { route: 'units',    pillar: 'units',      label: 'Đơn vị & Khu vực',        mobileLabel: 'Đơn vị',  minRole: 'viewer', badgeKind: 'units' },
        { route: 'users',    pillar: '',           label: 'Người dùng & Phân quyền', mobileLabel: 'Nhân sự', minRole: 'admin' },
        { route: 'settings', pillar: 'settings',   label: 'Cài đặt hệ thống',        mobileLabel: 'Cài đặt', minRole: 'viewer' }
      ]
    }
  ];

  const MOBILE_PILLARS = [
    { id: 'overview',   label: 'Tổng quan' },
    { id: 'monitoring', label: 'Sơ đồ' },
    { id: 'devices',    label: 'Thiết bị' },
    { id: 'alerts',     label: 'Cảnh báo' },
    { id: 'units',      label: 'Đơn vị' },
    { id: 'settings',   label: 'Cài đặt' }
  ];

  const LEGACY_TO_PILLAR = {
    overview:   { pillar: 'overview',   navRoute: 'overview' },
    devices:    { pillar: 'devices',    navRoute: 'devices' },
    fleet:      { pillar: 'devices',    navRoute: 'devices' },
    sites:      { pillar: 'devices',    navRoute: 'devices', devicesSubView: 'SITES' },
    sitesMatrix:{ pillar: 'devices',    navRoute: 'devices', devicesSubView: 'SITES' },
    assign:     { pillar: 'devices',    navRoute: 'assign',  devicesSubView: 'ASSIGN' },
    batch:      { pillar: 'devices',    navRoute: 'devices', devicesSubView: 'CONSOLE' },
    units:      { pillar: 'units',      navRoute: 'units' },
    unitsTree:  { pillar: 'units',      navRoute: 'units',   unitsSubView: 'tree' },
    zones:      { pillar: 'units',      navRoute: 'units',   unitsSubView: 'zones' },
    zoneReport: { pillar: 'units',      navRoute: 'units',   unitsSubView: 'report' },
    monitoring: { pillar: 'monitoring', navRoute: 'map' },
    map:        { pillar: 'monitoring', navRoute: 'map',     monitoringView: 'geo' },
    topo:       { pillar: 'monitoring', navRoute: 'map',     monitoringView: 'lan' },
    wall:       { pillar: 'monitoring', navRoute: 'wall',    monitoringView: 'wall' },
    alerts:     { pillar: 'alerts',     navRoute: 'alerts',  alertsSubTab: 'diagnostics' },
    commands:   { pillar: 'alerts',     navRoute: 'commands',alertsSubTab: 'commands' },
    events:     { pillar: 'alerts',     navRoute: 'alerts',  alertsSubTab: 'events' },
    settings:   { pillar: 'settings',   navRoute: 'settings' },
    profile:    { pillar: 'settings',   navRoute: 'settings',settingsSubTab: 'profile' },
    remote:     { pillar: 'settings',   navRoute: 'settings',settingsSubTab: 'system' },
    users:      { pillar: 'settings',   navRoute: 'users',   settingsSubTab: 'users' },
    security:   { pillar: 'settings',   navRoute: 'settings',settingsSubTab: 'security' }
  };

  function removeNodeSafe(el) {
    if (!el) return;
    if (typeof el.remove === 'function') el.remove();
    else if (el.parentNode && typeof el.parentNode.removeChild === 'function') el.parentNode.removeChild(el);
  }

  function stripAccentsLocal(s) {
    return String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D').toLowerCase();
  }

  function formatDateTimeVi(ms) {
    const n = Number(ms) || 0;
    if (!n) return '—';
    try {
      return new Date(n).toLocaleString('vi-VN', {
        hour12: false,
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit'
      });
    } catch (_) {
      return new Date(n).toISOString();
    }
  }

  function formatDurationVi(secRaw) {
    const s = Math.max(0, Math.round(Number(secRaw) || 0));
    if (!s) return '< 1 phút';
    if (s < 60) return s + ' giây';
    const mins = Math.floor(s / 60);
    if (mins < 60) return mins + ' phút';
    const hrs = Math.floor(mins / 60);
    const remM = mins % 60;
    if (hrs < 24) return hrs + ' giờ' + (remM ? (' ' + remM + 'p') : '');
    const days = Math.floor(hrs / 24);
    const remH = hrs % 24;
    return days + ' ngày' + (remH ? (' ' + remH + 'h') : '');
  }

  function openPairBoxModal(core) {
    const pm = document.getElementById('pairModal');
    if (pm) {
      pm.hidden = false;
      const inp = document.getElementById('pairCodeInput');
      if (inp && typeof inp.focus === 'function') inp.focus();
    } else if (core && core.openQuickSetupModal) {
      core.openQuickSetupModal({ addNew: true });
    }
  }

  function triggerFleetCsvExport(core) {
    try {
      const a = document.createElement('a');
      a.href = '/api/admin/reports/fleet-summary?format=csv';
      a.download = 'cmis_kiem_ke_toan_he_thong.csv';
      if (document.body) document.body.appendChild(a);
      if (typeof a.click === 'function') a.click();
      removeNodeSafe(a);
      if (core && core.toast) core.toast('Đang tải báo cáo kiểm kê toàn hệ thống (.csv)...');
      return;
    } catch (_) {}
    const btn = document.getElementById('btnExportFleetCsv') || document.getElementById('btnFleetExportCsvTop');
    if (btn && typeof btn.click === 'function') btn.click();
  }

  async function runFleetAutoHeal(core, scope, triggerBtn) {
    if (!core || !core.canUserMinRole('operator')) return;
    if (triggerBtn) triggerBtn.disabled = true;
    const res = await core.api('POST', '/api/admin/diagnostics/auto-heal', { scope: scope || 'all' });
    if (triggerBtn) triggerBtn.disabled = false;
    if (res) {
      core.toast(res.message || 'Đã kích hoạt tự khắc phục sự cố từ xa.', res.ok === false);
      await core.refreshOverview();
      renderTelecomNocOverview(core, true);
    }
  }

  async function triggerDirectRemoteApkUpdate(core, dev, triggerBtn) {
    if (!core || !dev || !core.canUserMinRole('operator')) return;
    if (core.isDeviceV2UpdateLocked && core.isDeviceV2UpdateLocked(dev)) {
      core.toast('Thiết bị đang chạy dòng bản v2.x (v' + (dev.appVersion || dev.versionName || '2.0') + ') — đã tắt cập nhật bản mới.', true);
      return;
    }
    const devId = dev.deviceId || dev.key;
    if (triggerBtn) triggerBtn.disabled = true;
    const res = await core.api('POST', '/api/admin/devices/' + encodeURIComponent(devId) + '/ota', {
      forceInstall: false,
      queueIfOffline: true
    });
    if (triggerBtn) triggerBtn.disabled = false;
    if (res) {
      core.toast(res.message || ('Đã gửi lệnh cập nhật phần mềm APK trực tiếp tới ' + (dev.name || dev.deviceName || devId) + '!'), res.ok === false);
      core.refreshOverview();
    }
  }

  function openLiveTvLightboxModal(core, devId) {
    if (!core) return;
    const d = (devId && typeof devId === 'object') ? devId : core.findDeviceFast(devId);
    if (!d) return;
    const esc = core.escHtml;
    const sid = core.getDevShortId(d);
    const isPz = core.isPaluzzBox(d);
    const canOp = core.canUserMinRole('operator');
    const devKey = d.key || d.deviceId;

    core.openCmisModal(
      '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:10px">' +
        '<div style="display:flex;align-items:center;gap:7px;flex-wrap:wrap">' +
          '<span class="id-pill">ID ' + esc(sid) + '</span>' +
          '<span class="sw-pill ' + (isPz ? 'sw-bio' : 'sw-card') + '">' + (isPz ? 'PM Chấm công' : 'PM Quẹt thẻ') + '</span>' +
          '<h2 class="panel-title" style="font-size:1.03rem;margin:0">' + esc(d.name || d.deviceName || 'Màn hình TV Box') + '</h2>' +
        '</div>' +
        (d.online ? core.cmisStatusTag('ok', 'ON · Đang trực tuyến') : core.cmisStatusTag('down', 'OFF · Mất kết nối')) +
      '</div>' +
      '<div class="ux-tv-lightbox-frame" id="uxTvLightboxFrame">' +
        '<img id="uxTvLightboxImg" alt="Ảnh chụp màn hình TV Box" hidden>' +
        '<div id="uxTvLightboxStatus" class="panel-sub" style="color:#cbd5e1;padding:24px;text-align:center">' +
          (d.online
            ? 'Đang chụp và tải khung hình trực tiếp từ TV Box...'
            : (d.hasScreenshot ? 'Đang nạp ảnh chụp lưu tạm gần nhất...' : 'TV Box hiện đang mất tín hiệu và chưa có ảnh chụp lưu tạm.')) +
        '</div>' +
      '</div>' +
      (canOp && d.online
        ? ('<div id="uxTvLbRemoteStrip" class="ux-lb-remote-strip" role="group" aria-label="Điều khiển Remote TV nhanh">' +
            '<span class="ux-lb-remote-lbl">Remote TV:</span>' +
            '<button type="button" class="btn btn-sm btn-secondary" data-lb-rkey="UP">▴ Lên</button>' +
            '<button type="button" class="btn btn-sm btn-secondary" data-lb-rkey="DOWN">▾ Xuống</button>' +
            '<button type="button" class="btn btn-sm btn-secondary" data-lb-rkey="LEFT">◂ Trái</button>' +
            '<button type="button" class="btn btn-sm btn-secondary" data-lb-rkey="RIGHT">Phải ▸</button>' +
            '<button type="button" class="btn btn-sm btn-primary" data-lb-rkey="ENTER">OK</button>' +
            '<button type="button" class="btn btn-sm btn-secondary" data-lb-rkey="BACK">← Back</button>' +
            '<button type="button" class="btn btn-sm btn-outline" data-lb-rscroll="-1">↑ Cuộn lên</button>' +
            '<button type="button" class="btn btn-sm btn-outline" data-lb-rscroll="1">↓ Cuộn xuống</button>' +
          '</div>')
        : '') +
      '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-top:10px">' +
        '<div style="display:flex;gap:6px;flex-wrap:wrap">' +
          (d.online ? '<button type="button" class="btn btn-sm btn-primary" id="btnUxTvLbCapture">Chụp ảnh mới</button>' : '') +
          (canOp && d.online && d.wsConnected ? '<button type="button" class="btn btn-sm btn-secondary" id="btnUxTvLbLocalhost">Giao diện 1:1</button>' : '') +
          '<button type="button" class="btn btn-sm btn-outline" id="btnUxTvLbControl">Điều khiển đầy đủ</button>' +
        '</div>' +
        '<button type="button" class="btn btn-sm btn-outline" id="btnUxTvLbClose">Đóng</button>' +
      '</div>',
      680
    );

    const tryLoadLightboxImage = function () {
      const img = document.getElementById('uxTvLightboxImg');
      const statusEl = document.getElementById('uxTvLightboxStatus');
      if (!img) return false;
      const nextSrc = '/api/devices/' + encodeURIComponent(devKey) + '/screenshot?t=' + Date.now();
      const pre = new Image();
      pre.onload = function () {
        const liveImg = document.getElementById('uxTvLightboxImg');
        const liveSt = document.getElementById('uxTvLightboxStatus');
        if (!liveImg) return;
        liveImg.src = nextSrc;
        liveImg.hidden = false;
        if (liveSt) liveSt.hidden = true;
      };
      pre.onerror = function () {};
      pre.src = nextSrc;
      return true;
    };

    const onWsShotReady = function (ev) {
      if (!document.getElementById('uxTvLightboxImg')) {
        try { window.removeEventListener('cmis:screenshot-ready', onWsShotReady); } catch (_) {}
        return;
      }
      const readyId = ev && ev.detail && ev.detail.deviceId;
      if (!readyId || readyId === d.deviceId || readyId === devKey) {
        tryLoadLightboxImage();
      }
    };
    try { window.addEventListener('cmis:screenshot-ready', onWsShotReady); } catch (_) {}

    if (d.hasScreenshot) {
      tryLoadLightboxImage();
    }

    const requestAndPollLightboxShot = function () {
      if (!d.online) return Promise.resolve();
      return core.api('POST', '/api/admin/devices/' + encodeURIComponent(d.deviceId) + '/watch', { singleShot: true }).then(function () {
        [700, 1600, 3000].forEach(function (delayMs) {
          setTimeout(function () {
            if (document.getElementById('uxTvLightboxImg')) tryLoadLightboxImage();
          }, delayMs);
        });
      }).catch(function () {});
    };

    if (d.online) {
      requestAndPollLightboxShot();
    }

    const capBtn = document.getElementById('btnUxTvLbCapture');
    if (capBtn) {
      capBtn.onclick = async function () {
        capBtn.disabled = true;
        await requestAndPollLightboxShot();
        setTimeout(function () {
          if (capBtn) capBtn.disabled = false;
          core.toast('Đã gửi lệnh chụp làm mới màn hình TV Box.');
        }, 700);
      };
    }
    const sendLbRemote = function (kind, val) {
      if (!d.online || !canOp) return;
      let cmdType = isPz ? 'chamcong' : 'action';
      let payload = null;
      if (kind === 'key') {
        const mappedKey = isPz
          ? ({ UP: 'DPAD_UP', DOWN: 'DPAD_DOWN', LEFT: 'DPAD_LEFT', RIGHT: 'DPAD_RIGHT', ENTER: 'DPAD_CENTER', BACK: 'BACK', HOME: 'HOME' }[val] || val)
          : val;
        payload = { action: 'key', payload: { key: mappedKey } };
      } else if (kind === 'scroll') {
        const dir = Number(val) || 1;
        payload = isPz
          ? { action: 'swipe', payload: dir < 0 ? { nx1: 0.5, ny1: 0.30, nx2: 0.5, ny2: 0.78, durationMs: 250 } : { nx1: 0.5, ny1: 0.78, nx2: 0.5, ny2: 0.30, durationMs: 250 } }
          : { action: 'scroll', payload: { dx: 0, dy: dir < 0 ? -360 : 360 } };
      }
      if (!payload) return;
      const runSend = typeof core.sendCommandToDeviceId === 'function'
        ? core.sendCommandToDeviceId(d.deviceId, cmdType, payload, { silent: true })
        : core.api('POST', '/api/admin/devices/' + encodeURIComponent(d.deviceId) + '/command', { commandType: cmdType, payload: payload });
      Promise.resolve(runSend).then(function () {
        setTimeout(function () {
          if (document.getElementById('uxTvLightboxImg')) requestAndPollLightboxShot();
        }, 320);
      }).catch(function () {});
    };

    const lbStrip = document.getElementById('uxTvLbRemoteStrip');
    if (lbStrip) {
      lbStrip.querySelectorAll('[data-lb-rkey]').forEach(function (btn) {
        btn.onclick = function () { sendLbRemote('key', btn.getAttribute('data-lb-rkey')); };
      });
      lbStrip.querySelectorAll('[data-lb-rscroll]').forEach(function (btn) {
        btn.onclick = function () { sendLbRemote('scroll', btn.getAttribute('data-lb-rscroll')); };
      });
    }

    const cleanupLb = function () {
      try { window.removeEventListener('cmis:screenshot-ready', onWsShotReady); } catch (_) {}
      core.closeCmisModal();
    };
    const lhBtn = document.getElementById('btnUxTvLbLocalhost');
    if (lhBtn) {
      lhBtn.onclick = function () {
        cleanupLb();
        UX.deviceDetailTab = 'localhost';
        core.jumpToFleetDevice(d.deviceId);
        if (UX.modules.devices && UX.modules.devices.setDetailTab) UX.modules.devices.setDetailTab('localhost');
      };
    }
    const ctlBtn = document.getElementById('btnUxTvLbControl');
    if (ctlBtn) {
      ctlBtn.onclick = function () {
        cleanupLb();
        UX.deviceDetailTab = 'control';
        core.jumpToFleetDevice(d.deviceId);
      };
    }
    const clsBtn = document.getElementById('btnUxTvLbClose');
    if (clsBtn) clsBtn.onclick = cleanupLb;
  }

  // ==================== MODAL LỊCH SỬ KẾT NỐI TRƯỚC KHI MẤT KẾT NỐI (IP BOX / IP SWITCH) ====================
  async function openConnectionHistoryModal(core, devOrId) {
    if (!core) return;
    const d = (devOrId && typeof devOrId === 'object') ? devOrId : core.findDeviceFast(devOrId);
    if (!d) return;
    const esc = core.escHtml;
    const devKey = d.key || d.deviceId;
    const sid = core.getDevShortId(d);
    const isPz = core.isPaluzzBox(d);

    let cancelled = false;
    const reqSeq = (openConnectionHistoryModal._reqSeq = (openConnectionHistoryModal._reqSeq || 0) + 1);
    core.openCmisModal(
      '<div id="uxConnHistLoadingMarker" data-req-seq="' + reqSeq + '" style="padding:18px;text-align:center" class="panel-sub">Đang tải lịch sử kết nối IP Box &amp; IP Switch của <b>ID ' + esc(sid) + '</b>...</div>',
      760,
      function () { cancelled = true; }
    );

    const res = await core.api('GET', '/api/devices/' + encodeURIComponent(devKey) + '/connection-history');
    if (cancelled || openConnectionHistoryModal._reqSeq !== reqSeq) return;
    const dynModal = document.getElementById('cmisDynamicModal');
    const stillWaitingMarker = document.getElementById('uxConnHistLoadingMarker');
    if (dynModal && dynModal.hidden) return;
    if (dynModal && !stillWaitingMarker) return;
    const snap = (res && res.lastDisconnectSnapshot) || d.lastDisconnectSnapshot || null;
    const hist = (res && Array.isArray(res.connectionHistory)) ? res.connectionHistory : (Array.isArray(d.connectionHistory) ? d.connectionHistory : []);
    const siblings = (res && Array.isArray(res.switchSiblings)) ? res.switchSiblings : [];
    const curBoxIp = (res && res.boxIp) || d.lanIp || (snap && snap.boxIp) || '—';
    const curSwitchIp = (res && res.switchIp) || d.switchIp || (snap && snap.switchIp) || '—';
    const curSwitchMac = (res && res.switchMac) || d.switchMac || (snap && snap.switchMac) || '';
    const curWanIp = (res && res.publicIp) || d.publicIp || (snap && snap.publicIp) || '—';
    const sibOffCnt = siblings.filter(function (s) { return !s.online; }).length;
    const clusterSuspected = !d.online && sibOffCnt >= 1;

    const eventBadge = function (evType) {
      if (evType === 'CONNECTED') return core.cmisStatusTag('ok', 'KẾT NỐI (ON)');
      if (evType === 'DISCONNECTED') return core.cmisStatusTag('down', 'MẤT KẾT NỐI (OFF)');
      if (evType === 'IP_CHANGED') return core.cmisStatusTag('info', 'ĐỔI IP MẠNG');
      if (evType === 'REBOOT_REQUESTED') return core.cmisStatusTag('warn', 'LỆNH RESET');
      return core.cmisStatusTag('info', evType || 'SỰ KIỆN');
    };

    core.openCmisModal(
      '<div style="display:flex;justify-content:space-between;align-items:flex-start;gap:10px;flex-wrap:wrap;margin-bottom:12px">' +
        '<div style="min-width:220px;flex:1">' +
          '<div style="display:flex;align-items:center;gap:7px;flex-wrap:wrap;margin-bottom:3px">' +
            '<span class="id-pill">ID ' + esc(sid) + '</span>' +
            '<span class="sw-pill ' + (isPz ? 'sw-bio' : 'sw-card') + '">' + (isPz ? 'PM Chấm công' : 'PM Quẹt thẻ') + '</span>' +
            '<h2 class="panel-title" style="font-size:1.06rem;margin:0">' + esc(d.name || d.deviceName || 'TV Box') + '</h2>' +
            (d.online ? core.cmisStatusTag('ok', 'ON · Đang kết nối') : core.cmisStatusTag('down', 'OFF · Đang mất kết nối')) +
          '</div>' +
          '<div class="panel-sub" style="font-size:0.78rem">' +
            esc(d.branchId ? [d.provinceName, d.wardName, d.schoolName, d.branchName].filter(Boolean).join(' › ') : 'Chưa gán đơn vị') +
            ' · MAC Box: <span class="mono">' + esc(d.mac || '—') + '</span>' +
          '</div>' +
        '</div>' +
        '<div style="display:flex;gap:6px;flex-wrap:wrap">' +
          '<button type="button" class="btn btn-sm btn-primary" id="btnChJumpControl">Điều khiển Box</button>' +
          '<button type="button" class="btn btn-sm btn-outline" id="btnChCloseModal">Đóng</button>' +
        '</div>' +
      '</div>' +

      '<div class="ux-pre-disc-grid">' +
        '<div class="ux-pre-disc-card">' +
          '<span class="kpi-label">' + (d.online ? 'IP Box đang hoạt động' : 'IP Box trước khi mất kết nối') + '</span>' +
          '<strong class="mono">' + esc((!d.online && snap && snap.boxIp) ? snap.boxIp : curBoxIp) + '</strong>' +
          '<span class="panel-sub">Cổng dịch vụ :' + esc(String(d.lanPort || (isPz ? 8080 : 8686))) + '</span>' +
        '</div>' +
        '<div class="ux-pre-disc-card">' +
          '<span class="kpi-label">' + (d.online ? 'IP Switch / Gateway LAN' : 'IP Switch trước khi mất kết nối') + '</span>' +
          '<strong class="mono">' + esc((!d.online && snap && snap.switchIp) ? snap.switchIp : curSwitchIp) + '</strong>' +
          '<span class="panel-sub">' + esc(curSwitchMac ? ('MAC Switch: ' + curSwitchMac) : (((res && res.switchIpSource) || d.switchIpSource) === 'reported' ? 'Báo trực tiếp từ bảng định tuyến Box' : 'Suy luận theo dải mạng LAN (.1)')) + '</span>' +
        '</div>' +
        '<div class="ux-pre-disc-card">' +
          '<span class="kpi-label">IP WAN Internet Trường</span>' +
          '<strong class="mono">' + esc((!d.online && snap && snap.publicIp) ? snap.publicIp : curWanIp) + '</strong>' +
          '<span class="panel-sub">Giao thức: ' + esc((snap && snap.transport) || d.transport || 'LAN') + '</span>' +
        '</div>' +
        '<div class="ux-pre-disc-card">' +
          '<span class="kpi-label">Mốc rớt mạng gần nhất</span>' +
          '<strong>' + esc(snap && snap.atMs ? formatDateTimeVi(snap.atMs) : (d.online ? 'Chưa từng rớt mạng' : formatDateTimeVi(d.lastSeenMs))) + '</strong>' +
          '<span class="panel-sub">' +
            (snap && snap.atMs
              ? ('Chạy ổn định ' + formatDurationVi(snap.durationSec) + ' trước khi rớt' + (snap.recoveredAtMs ? (' · Đã có lại sau ' + formatDurationVi(snap.downtimeSec)) : ''))
              : 'Đang giữ kết nối liên tục') +
          '</span>' +
        '</div>' +
      '</div>' +

      (clusterSuspected
        ? ('<div style="margin:10px 0;padding:10px 12px;border-radius:9px;background:var(--err-bg);border:1px solid var(--err-border);color:var(--err-text);font-size:0.8rem;font-weight:700">' +
            'Chẩn đoán cụm Switch LAN (' + esc(curSwitchIp) + '): Phát hiện thêm ' + sibOffCnt + '/' + siblings.length + ' TV Box khác cắm chung Switch này cũng đang OFF — nghi mất nguồn cụm Switch hoặc đứt đường truyền mạng tổng tại điểm!' +
          '</div>')
        : '') +

      (siblings.length > 0
        ? ('<div class="panel" style="padding:10px 12px;margin:10px 0;background:var(--surface-2)">' +
            '<div style="font-size:0.78rem;font-weight:700;margin-bottom:6px">Các TV Box cùng kết nối vào Switch <span class="mono">' + esc(curSwitchIp) + '</span> (' + siblings.length + ' máy khác):</div>' +
            '<div style="display:flex;gap:6px;flex-wrap:wrap">' +
              siblings.map(function (sb) {
                return '<span class="tag ' + (sb.online ? 'tag-ok' : 'tag-err') + ' mono">' +
                  (sb.online ? 'ON' : 'OFF') + ' · ID ' + esc(String(sb.shortId || '')) + ' · ' + esc(sb.name || '') + (sb.boxIp ? (' (' + esc(sb.boxIp) + ')') : '') +
                '</span>';
              }).join('') +
            '</div>' +
          '</div>')
        : '') +

      '<div style="margin-top:10px">' +
        '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;gap:8px;flex-wrap:wrap">' +
          '<b style="font-size:0.85rem">Nhật ký lịch sử kết nối &amp; IP trước khi rớt (' + hist.length + ' mốc gần nhất)</b>' +
          '<span class="panel-sub" style="font-size:0.74rem">Lưu trữ bảo mật tự động 24/7</span>' +
        '</div>' +
        (hist.length === 0
          ? '<div class="ux-state-box">Chưa có biến động mất kết nối nào được ghi nhận cho thiết bị này.</div>'
          : ('<div style="overflow-x:auto"><table class="cmis-tbl"><thead><tr>' +
              '<th>Thời điểm</th><th>Sự kiện</th><th>IP Box</th><th>IP Switch</th><th>IP WAN</th><th>Thời lượng / Ghi chú</th>' +
            '</tr></thead><tbody>' +
              hist.map(function (h) {
                return '<tr>' +
                  '<td class="mono" style="white-space:nowrap;font-size:0.76rem">' + esc(formatDateTimeVi(h.atMs)) + '</td>' +
                  '<td style="white-space:nowrap">' + eventBadge(h.event) + '</td>' +
                  '<td class="mono" style="white-space:nowrap"><b>' + esc(h.boxIp || '—') + '</b>' + (h.prevBoxIp && h.prevBoxIp !== h.boxIp ? ('<div class="panel-sub" style="font-size:0.69rem">Cũ: ' + esc(h.prevBoxIp) + '</div>') : '') + '</td>' +
                  '<td class="mono" style="white-space:nowrap"><b>' + esc(h.switchIp || '—') + '</b>' + (h.switchMac ? ('<div class="panel-sub" style="font-size:0.69rem">' + esc(h.switchMac) + '</div>') : '') + '</td>' +
                  '<td class="mono" style="white-space:nowrap;font-size:0.75rem">' + esc(h.publicIp || '—') + '</td>' +
                  '<td style="font-size:0.77rem">' +
                    (h.event === 'DISCONNECTED' && h.durationSec ? ('<b>Online ' + esc(formatDurationVi(h.durationSec)) + ' trước khi rớt</b> · ') : '') +
                    esc(h.reason || '') +
                  '</td>' +
                '</tr>';
              }).join('') +
            '</tbody></table></div>')) +
      '</div>',
      780
    );

    if (document.getElementById('btnChCloseModal')) {
      document.getElementById('btnChCloseModal').onclick = core.closeCmisModal;
    }
    if (document.getElementById('btnChJumpControl')) {
      document.getElementById('btnChJumpControl').onclick = function () {
        core.closeCmisModal();
        UX.deviceDetailTab = 'control';
        core.jumpToFleetDevice(d.deviceId);
      };
    }
  }

  // ==================== THANH MENU TRÁI PHÔ DIỄN ĐẦY ĐỦ CHUẨN CMIS-WEB (0 THU GỌN) ====================
  function resolveActiveNavRoute() {
    if (UX.activePillar === 'overview') return 'overview';
    if (UX.activePillar === 'monitoring') {
      return UX.monitoringView === 'wall' ? 'wall' : 'map';
    }
    if (UX.activePillar === 'alerts') {
      return UX.alertsSubTab === 'commands' ? 'commands' : 'alerts';
    }
    if (UX.activePillar === 'devices') {
      return UX.devicesSubView === 'ASSIGN' ? 'assign' : 'devices';
    }
    if (UX.activePillar === 'units') return 'units';
    if (UX.activePillar === 'settings') {
      return UX.settingsSubTab === 'users' ? 'users' : 'settings';
    }
    return UX.activeNavRoute || 'overview';
  }

  function syncSidebarCountsAndActiveState(core) {
    const sideNav = document.querySelector('#cmisSidebar nav');
    if (!sideNav) return;

    const ov = core && core.state && core.state.overview;
    if (ov) {
      const sum = ov.summary || {};
      const devs = Array.isArray(ov.devices) ? ov.devices : [];
      const totDev = Number(sum.totalDevices != null ? sum.totalDevices : devs.length) || 0;
      const onDev = Number(sum.onlineDevices != null ? sum.onlineDevices : devs.filter(function (d) { return d.online; }).length) || 0;
      const devCntEl = document.getElementById('uxSideCountDevices');
      if (devCntEl) {
        devCntEl.hidden = false;
        devCntEl.textContent = onDev + '/' + totDev;
      }
      const pendCnt = devs.filter(function (d) { return !d.branchId; }).length;
      const pendEl = document.getElementById('navBadgePending');
      if (pendEl) {
        pendEl.hidden = pendCnt === 0;
        pendEl.textContent = String(pendCnt);
      }
      const alCnt = Number(ov.cmisDiagCount != null ? ov.cmisDiagCount : ov.cmisAlertsCount) || 0;
      const alEl = document.getElementById('navBadgeAlerts');
      if (alEl) {
        alEl.hidden = alCnt === 0;
        alEl.textContent = String(alCnt);
      }
      const brCnt = Number(((ov.cmisUnits || {}).branches || []).length) || 0;
      const unCntEl = document.getElementById('uxSideCountUnits');
      if (unCntEl) {
        unCntEl.hidden = brCnt === 0;
        unCntEl.textContent = String(brCnt);
      }
    }

    const activeRoute = resolveActiveNavRoute();
    UX.activeNavRoute = activeRoute;

    sideNav.querySelectorAll('[data-ux-route]').forEach(function (btn) {
      const isAct = btn.getAttribute('data-ux-route') === activeRoute;
      btn.classList.toggle('is-active', isAct);
      if (isAct) btn.setAttribute('aria-current', 'page');
      else btn.removeAttribute('aria-current');
    });

    const botNav = document.getElementById('cmisBottomNav');
    if (botNav) {
      botNav.querySelectorAll('[data-ux-pillar]').forEach(function (btn) {
        const isAct = btn.getAttribute('data-ux-pillar') === UX.activePillar;
        btn.classList.toggle('is-active', isAct);
        if (isAct) btn.setAttribute('aria-current', 'page');
        else btn.removeAttribute('aria-current');
      });
    }
  }

  function buildFullTelecomSidebarNavigation(core) {
    const sideNav = document.querySelector('#cmisSidebar nav');
    if (sideNav) {
      let html = '';
      SIDEBAR_GROUPS.forEach(function (grp) {
        html += '<div class="cmis-nav-sec">' + grp.section + '</div>';
        grp.items.forEach(function (it) {
          let badgeHtml = '';
          if (it.badgeKind === 'alerts') {
            badgeHtml = '<span id="navBadgeAlerts" class="cmis-badge" hidden>0</span>';
          } else if (it.badgeKind === 'devices') {
            badgeHtml = '<span id="uxSideCountDevices" class="ux-side-count mono">0/0</span>';
          } else if (it.badgeKind === 'pending') {
            badgeHtml = '<span id="navBadgePending" class="cmis-badge is-blue" hidden>0</span>';
          } else if (it.badgeKind === 'units') {
            badgeHtml = '<span id="uxSideCountUnits" class="ux-side-count mono" hidden>0</span>';
          }
          const pillarAttr = it.pillar ? (' data-ux-pillar="' + it.pillar + '"') : '';
          const roleAttr = (it.minRole && it.minRole !== 'viewer') ? (' data-min-role="' + it.minRole + '"') : '';
          const isInitActive = it.route === 'overview';
          html += '<button type="button" class="cmis-nav-btn' + (isInitActive ? ' is-active' : '') + '"' +
            pillarAttr +
            ' data-ux-route="' + it.route + '"' +
            ' data-main-tab="' + it.route + '"' +
            roleAttr +
            (isInitActive ? ' aria-current="page"' : '') + '>' +
            '<span>' + it.label + '</span>' +
            badgeHtml +
          '</button>';
        });
      });
      sideNav.innerHTML = html;

      sideNav.querySelectorAll('[data-ux-route]').forEach(function (btn) {
        btn.addEventListener('click', function () {
          const r = btn.getAttribute('data-ux-route') || 'overview';
          if (r === 'devices' && UX.devicesSubView === 'ASSIGN') {
            UX.devicesSubView = 'CONSOLE';
          }
          UX.navigate(r, { fromNav: true });
        });
      });
    }

    const botNav = document.getElementById('cmisBottomNav');
    if (botNav) {
      botNav.innerHTML = MOBILE_PILLARS.map(function (p, idx) {
        const dot = p.id === 'alerts' ? '<span id="botNavAlertBadge" class="cmis-bnav-dot" hidden>0</span>' : '';
        return '<button type="button" class="cmis-bnav-btn' + (idx === 0 ? ' is-active' : '') + '" data-ux-pillar="' + p.id + '" data-main-tab="' + p.id + '"' + (idx === 0 ? ' aria-current="page"' : '') + '>' +
          '<span>' + p.label + '</span>' + dot +
        '</button>';
      }).join('');

      botNav.querySelectorAll('[data-ux-pillar]').forEach(function (btn) {
        btn.addEventListener('click', function () {
          UX.navigate(btn.getAttribute('data-ux-pillar'), { fromNav: true });
        });
      });
    }

    const dropSecBtn = document.getElementById('btnMenuSelfSecurity') || document.getElementById('btnMenuPersonalSec');
    if (dropSecBtn) {
      dropSecBtn.onclick = function () {
        if (document.getElementById('cmisUserDropdown')) document.getElementById('cmisUserDropdown').hidden = true;
        UX.navigate('profile');
      };
    }
    const dropChgPwBtn = document.getElementById('btnMenuChangePass');
    if (dropChgPwBtn) {
      dropChgPwBtn.addEventListener('click', function (ev) {
        ev.stopImmediatePropagation();
        if (document.getElementById('cmisUserDropdown')) document.getElementById('cmisUserDropdown').hidden = true;
        const modal = document.getElementById('cmisDynamicModal');
        if (modal) modal.hidden = true;
        UX.navigate('profile');
      }, true);
    }

    syncSidebarCountsAndActiveState(core);
  }

  // ==================== TỔNG QUAN ĐIỀU HÀNH VIỄN THÔNG (NOC TELECOM OVERVIEW) ====================
  function renderTelecomNocOverview(core, force) {
    if (!core || UX.activePillar !== 'overview') return;
    const ovSec = document.getElementById('main-tab-overview');
    const ov = core.state.overview;
    if (!ovSec || !ov) return;

    const activeEl = document.activeElement;
    if (!force && activeEl && ovSec.contains && ovSec.contains(activeEl) && activeEl.tagName === 'INPUT') {
      return;
    }

    const keepIds = new Set(['uxOverviewServerBar', 'uxOverviewCommandDeck', 'uxOverviewZoneStrip']);
    const children = Array.prototype.slice.call(ovSec.children || ovSec.childNodes || []);
    for (let i = 0; i < children.length; i++) {
      const ch = children[i];
      if (ch && !keepIds.has(ch.id)) removeNodeSafe(ch);
    }
    ovSec._legacyCleaned = true;
    let ovDeck = document.getElementById('uxOverviewCommandDeck');
    if (!ovDeck) {
      ovDeck = document.createElement('div');
      ovDeck.id = 'uxOverviewCommandDeck';
      ovSec.appendChild(ovDeck);
    }

    const canOp = core.canUserMinRole('operator');
    const canAdm = core.canUserMinRole('admin');
    const esc = core.escHtml;
    const num = core.fmtNumVi;
    const devs = Array.isArray(ov.devices) ? ov.devices : [];
    const U = ov.cmisUnits || { provinces: [], wards: [], schools: [], branches: [], total: {} };
    const diagItems = (ov.cmisDiagnostics && Array.isArray(ov.cmisDiagnostics.items))
      ? ov.cmisDiagnostics.items.filter(function (x) { return !x.ack; })
      : (Array.isArray(ov.cmisAlerts) ? ov.cmisAlerts.filter(function (x) { return !x.ack; }) : []);

    // Xác thực trạng thái drill-down Tỉnh -> Xã/Phường -> Trường -> Phân hiệu (hỗ trợ cả bấm thẳng Trường/Phân hiệu từ bảng Tổng quan & Trường đa tỉnh)
    const dr = UX.ovDrill;
    const curBranch = dr.branchId ? (U.branches || []).find(function (b) { return b.id === dr.branchId; }) : null;
    if (!curBranch && dr.branchId) dr.branchId = '';
    if (curBranch) {
      if (!dr.schoolId && curBranch.schoolId) dr.schoolId = curBranch.schoolId;
      if (!dr.wardId && curBranch.wardId) dr.wardId = curBranch.wardId;
      if (!dr.provId && curBranch.provinceId) dr.provId = curBranch.provinceId;
    }
    const curSchool = dr.schoolId ? (U.schools || []).find(function (s) { return s.id === dr.schoolId; }) : null;
    if (!curSchool && dr.schoolId) { dr.schoolId = ''; dr.branchId = ''; }
    const curProv = dr.provId ? (U.provinces || []).find(function (p) { return p.id === dr.provId; }) : null;
    if (!curProv && dr.provId) { dr.provId = ''; dr.wardId = ''; }
    const curWard = (curProv && dr.wardId) ? (U.wards || []).find(function (w) { return w.id === dr.wardId && w.provinceId === curProv.id; }) : null;
    if (!curWard && dr.wardId) dr.wardId = '';

    // Phân tách rõ ràng: DS Máy mới (chưa gán đơn vị) & DS Máy cũ (đang vận hành tại đơn vị)
    const newDevices = [];
    const oldDevicesAll = [];
    let totalOn = 0, totalOff = 0, totalMaint = 0;
    let cardTot = 0, cardOn = 0, pzTot = 0, pzOn = 0;
    let scanOkTot = 0, scanAllTot = 0;

    for (let i = 0; i < devs.length; i++) {
      const d = devs[i];
      const isPz = core.isPaluzzBox(d);
      if (isPz) { pzTot++; if (d.online) pzOn++; }
      else { cardTot++; if (d.online) cardOn++; }
      if (d.online) totalOn++;
      else if (d.maintenance) totalMaint++;
      else totalOff++;
      scanOkTot += Number(d.scanOk) || 0;
      scanAllTot += Number(d.scanTotal) || 0;

      if (!d.branchId) newDevices.push(d);
      else oldDevicesAll.push(d);
    }

    const activeTotal = Math.max(0, devs.length - totalMaint);
    const globalRatePct = activeTotal > 0 ? Math.round((totalOn / activeTotal) * 1000) / 10 : (devs.length > 0 ? 100 : 0);
    const rateColor = function (pctVal, hasBoxes) {
      if (!hasBoxes) return 'var(--text-muted)';
      return pctVal >= 95 ? '#16A34A' : (pctVal >= 80 ? '#D97706' : '#DC2626');
    };

    // Lọc đồng bộ theo cấp địa bàn đang bấm (Toàn quốc / Tỉnh / Xã / Trường / Phân hiệu)
    const matchesDrillGeo = function (item) {
      if (!item) return false;
      if (dr.branchId && item.branchId !== dr.branchId) return false;
      if (dr.schoolId && item.unitSchoolId !== dr.schoolId && item.schoolId !== dr.schoolId) return false;
      if (dr.wardId && item.wardId !== dr.wardId) return false;
      if (dr.provId && item.provinceId !== dr.provId) return false;
      return true;
    };

    const scopedOldDevices = oldDevicesAll.filter(matchesDrillGeo);
    const scopedFaults = diagItems.filter(function (a) {
      if (!dr.provId && !dr.wardId && !dr.schoolId && !dr.branchId) return true;
      if (a.deviceKey || a.deviceId) {
        const refD = core.findDeviceFast(a.deviceId || a.deviceKey);
        if (refD) return matchesDrillGeo(refD);
      }
      if (dr.branchId && a.branchId !== dr.branchId) return false;
      if (dr.provId && a.provinceId && a.provinceId !== dr.provId) return false;
      return !dr.wardId && !dr.schoolId && !dr.branchId;
    });

    const rawDeckQ = (UX.ovDeckQuery || '').trim();
    const filteredOldDevices = scopedOldDevices.filter(function (d) {
      const dCat = core.isPaluzzBox(d) ? 'PALUZZ_BOX' : 'TV_BOX';
      if (UX.ovAppFilter !== 'ALL' && dCat !== UX.ovAppFilter) return false;
      if (UX.ovDeckFilter === 'ONLINE' && !d.online) return false;
      if (UX.ovDeckFilter === 'OFFLINE' && (d.online || d.maintenance)) return false;
      if (UX.ovDeckFilter === 'ALERT' && d.online && d.status !== 'warn') return false;
      if (UX.ovDeckFilter === 'PIN_LOCKED' && !d.pinLocked) return false;
      if (!rawDeckQ) return true;
      if (typeof core.matchesShortIdOrText === 'function') {
        return core.matchesShortIdOrText(d, rawDeckQ, '');
      }
      const qNorm = stripAccentsLocal(rawDeckQ);
      const snap = d.lastDisconnectSnapshot || {};
      const hay = stripAccentsLocal([
        core.getDevShortId(d), d.hwBoxId, d.name, d.deviceName, d.lanIp, d.switchIp,
        snap.boxIp, snap.switchIp, d.mac, d.provinceName, d.wardName, d.schoolName, d.branchName, d.loggedInUser
      ].filter(Boolean).join(' '));
      return hay.includes(qNorm);
    }).sort(function (a, b) {
      if (Boolean(a.online) !== Boolean(b.online)) return a.online ? 1 : -1;
      return (Number(a.seqNum) || 999999) - (Number(b.seqNum) || 999999);
    });

    const sig = JSON.stringify([
      canOp, canAdm, dr.provId, dr.wardId, dr.schoolId, dr.branchId,
      UX.ovAppFilter, UX.ovDeckFilter, UX.ovDeckQuery,
      devs.length, totalOn, totalOff, totalMaint, newDevices.length, oldDevicesAll.length,
      scanOkTot, scanAllTot, diagItems.length,
      (U.provinces || []).length, (U.wards || []).length, (U.schools || []).length, (U.branches || []).length,
      newDevices.slice(0, 15).map(function (d) { return [d.deviceId, d.online, d.lanIp, d.switchIp, d.appVersion]; }),
      filteredOldDevices.slice(0, 25).map(function (d) { return [d.deviceId, d.online, d.status, d.lanIp, d.switchIp, d.scanOk, d.scanTotal, d.appVersion, d.lastSeenMs]; }),
      scopedFaults.slice(0, 12).map(function (a) { return [a.id, a.level, a.title]; })
    ]);
    if (!force && ovDeck._nocSig === sig) return;
    ovDeck._nocSig = sig;

    // Tính lỗi đang xảy ra cho một tập thiết bị bất kỳ (phục vụ bảng phân cấp Tỉnh -> Xã -> Trường -> Phân hiệu)
    const summarizeNodeHealth = function (nodeDevs) {
      let bTot = 0, bOn = 0, bOff = 0, bMaint = 0, scErr = 0, pzStop = 0;
      for (let i = 0; i < nodeDevs.length; i++) {
        const x = nodeDevs[i];
        bTot++;
        if (x.online) {
          bOn++;
          if ((x.scanTotal || 0) > (x.scanOk || 0)) scErr++;
          if (core.isPaluzzBox(x) && !x.attendanceRunning && x.loginState !== 'LOGGED_OUT') pzStop++;
        } else if (x.maintenance) {
          bMaint++;
        } else {
          bOff++;
        }
      }
      const denom = Math.max(0, bTot - bMaint);
      const pctVal = denom > 0 ? Math.round((bOn / denom) * 1000) / 10 : (bTot > 0 ? 100 : 0);
      const issues = [];
      if (bOff > 0) issues.push('<span class="tag tag-err">Mất kết nối: ' + num(bOff) + '</span>');
      if (scErr > 0) issues.push('<span class="tag tag-warn">Lỗi máy quét: ' + num(scErr) + '</span>');
      if (pzStop > 0) issues.push('<span class="tag tag-warn">Tạm dừng quét: ' + num(pzStop) + '</span>');
      if (bMaint > 0) issues.push('<span class="tag tag-info">Bảo trì: ' + num(bMaint) + '</span>');
      const issueHtml = bTot === 0
        ? '<span class="panel-sub">Chưa gắn Box</span>'
        : (issues.length ? issues.join(' ') : '<span class="tag tag-ok">Ổn định 100%</span>');
      return { bTot: bTot, bOn: bOn, bOff: bOff, pctVal: pctVal, issueHtml: issueHtml };
    };

    // Xây dựng thanh Breadcrumb phân cấp Viễn thông
    const crumbs = [{ label: 'Toàn quốc', provId: '', wardId: '', schoolId: '', branchId: '' }];
    if (curProv) crumbs.push({ label: curProv.name, provId: curProv.id, wardId: '', schoolId: '', branchId: '' });
    if (curWard) crumbs.push({ label: curWard.name, provId: curProv ? curProv.id : '', wardId: curWard.id, schoolId: '', branchId: '' });
    if (curSchool) crumbs.push({ label: curSchool.name, provId: dr.provId, wardId: dr.wardId, schoolId: curSchool.id, branchId: '' });
    if (curBranch) crumbs.push({ label: curBranch.name, provId: dr.provId, wardId: dr.wardId, schoolId: dr.schoolId, branchId: curBranch.id });
    const curScopeLabel = crumbs.map(function (c) { return c.label; }).join(' › ');

    // Xây dựng bảng Drill-down theo đúng cấp hiện tại: Tỉnh -> Xã/Phường -> Trường -> Phân hiệu -> Thiết bị
    let drillTableHtml = '';
    let drillLevelHint = '';
    if (!curProv && !curSchool && !curBranch) {
      drillLevelHint = 'Cấp 1/4 · Danh sách Tỉnh / Thành phố — Bấm vào tên Tỉnh/Thành để mở danh sách Xã/Phường trực thuộc';
      const provList = (U.provinces || []).slice().sort(function (a, b) {
        const da = oldDevicesAll.filter(function (d) { return d.provinceId === a.id; });
        const dbList = oldDevicesAll.filter(function (d) { return d.provinceId === b.id; });
        const offA = da.filter(function (d) { return !d.online && !d.maintenance; }).length;
        const offB = dbList.filter(function (d) { return !d.online && !d.maintenance; }).length;
        if (offA !== offB) return offB - offA;
        if (dbList.length !== da.length) return dbList.length - da.length;
        return String(a.name || '').localeCompare(String(b.name || ''), 'vi');
      });
      if (!provList.length) {
        drillTableHtml = '<div class="ux-state-box">Chưa có Tỉnh / Thành phố nào có đơn vị lắp đặt. Bấm <b>+ Setup Box</b> hoặc <b>Đơn vị &amp; Khu vực</b> để khởi tạo.</div>';
      } else {
        drillTableHtml =
          '<div style="overflow-x:auto"><table class="cmis-tbl ux-noc-drill-tbl"><thead><tr>' +
            '<th>Tỉnh / Thành phố</th><th>Quy mô Hạ tầng</th><th>Thiết bị (ON/Tổng)</th><th>Tỉ lệ hoạt động</th><th>Các lỗi đang xảy ra</th><th style="text-align:right">Đi sâu / Sơ đồ</th>' +
          '</tr></thead><tbody>' +
            provList.map(function (p) {
              const pWards = (U.wards || []).filter(function (w) { return w.provinceId === p.id; });
              const pBrs = (U.branches || []).filter(function (b) { return b.provinceId === p.id; });
              const pSchSet = new Set(pBrs.map(function (b) { return b.schoolId; }).filter(Boolean));
              const pDevs = oldDevicesAll.filter(function (d) { return d.provinceId === p.id; });
              const h = summarizeNodeHealth(pDevs);
              const col = rateColor(h.pctVal, h.bTot > 0);
              return '<tr>' +
                '<td><button type="button" class="ux-drill-link" data-noc-prov="' + esc(p.id) + '">' + esc(p.name) + ' →</button></td>' +
                '<td class="panel-sub">' + num(pWards.length) + ' xã/phường · ' + num(pSchSet.size) + ' trường · ' + num(pBrs.length) + ' phân hiệu</td>' +
                '<td class="mono"><b>' + num(h.bOn) + '</b> / ' + num(h.bTot) + '</td>' +
                '<td style="min-width:150px">' +
                  '<div style="display:flex;align-items:center;gap:8px">' +
                    '<div class="cmis-bar" style="flex:1"><span style="width:' + (h.bTot ? h.pctVal : 0) + '%;background:' + col + '"></span></div>' +
                    '<b class="mono" style="color:' + col + ';min-width:46px;text-align:right">' + (h.bTot ? (h.pctVal + '%') : '—') + '</b>' +
                  '</div>' +
                '</td>' +
                '<td>' + h.issueHtml + '</td>' +
                '<td style="text-align:right;white-space:nowrap">' +
                  '<button type="button" class="btn btn-sm btn-outline" data-noc-prov="' + esc(p.id) + '">Xã / Phường (' + num(pWards.length) + ')</button> ' +
                  '<button type="button" class="dev-mini-btn" data-noc-tree-prov="' + esc(p.id) + '">Sơ đồ cây</button>' +
                '</td>' +
              '</tr>';
            }).join('') +
          '</tbody></table></div>';
      }
    } else if (curProv && !curWard && !curSchool && !curBranch) {
      drillLevelHint = 'Cấp 2/4 · Các Xã / Phường thuộc ' + curProv.name + ' — Bấm vào Xã/Phường để hiện các Trường';
      const wList = (U.wards || []).filter(function (w) { return w.provinceId === curProv.id; }).sort(function (a, b) {
        const da = oldDevicesAll.filter(function (d) { return d.wardId === a.id; });
        const dbList = oldDevicesAll.filter(function (d) { return d.wardId === b.id; });
        if (dbList.length !== da.length) return dbList.length - da.length;
        return String(a.name || '').localeCompare(String(b.name || ''), 'vi');
      });
      if (!wList.length) {
        drillTableHtml = '<div class="ux-state-box">Tỉnh ' + esc(curProv.name) + ' chưa có Xã/Phường nào được gắn Phân hiệu.</div>';
      } else {
        drillTableHtml =
          '<div style="overflow-x:auto"><table class="cmis-tbl ux-noc-drill-tbl"><thead><tr>' +
            '<th>Xã / Phường (' + esc(curProv.name) + ')</th><th>Số Trường · Phân hiệu</th><th>Thiết bị (ON/Tổng)</th><th>Tỉ lệ hoạt động</th><th>Các lỗi đang xảy ra</th><th style="text-align:right">Đi sâu / Sơ đồ</th>' +
          '</tr></thead><tbody>' +
            wList.map(function (w) {
              const wBrs = (U.branches || []).filter(function (b) { return b.wardId === w.id; });
              const wSchSet = new Set(wBrs.map(function (b) { return b.schoolId; }).filter(Boolean));
              const wDevs = oldDevicesAll.filter(function (d) { return d.wardId === w.id; });
              const h = summarizeNodeHealth(wDevs);
              const col = rateColor(h.pctVal, h.bTot > 0);
              return '<tr>' +
                '<td><button type="button" class="ux-drill-link" data-noc-ward="' + esc(w.id) + '">' + esc(w.name) + ' →</button></td>' +
                '<td class="panel-sub">' + num(wSchSet.size) + ' trường · ' + num(wBrs.length) + ' phân hiệu</td>' +
                '<td class="mono"><b>' + num(h.bOn) + '</b> / ' + num(h.bTot) + '</td>' +
                '<td style="min-width:150px">' +
                  '<div style="display:flex;align-items:center;gap:8px">' +
                    '<div class="cmis-bar" style="flex:1"><span style="width:' + (h.bTot ? h.pctVal : 0) + '%;background:' + col + '"></span></div>' +
                    '<b class="mono" style="color:' + col + ';min-width:46px;text-align:right">' + (h.bTot ? (h.pctVal + '%') : '—') + '</b>' +
                  '</div>' +
                '</td>' +
                '<td>' + h.issueHtml + '</td>' +
                '<td style="text-align:right;white-space:nowrap">' +
                  '<button type="button" class="btn btn-sm btn-outline" data-noc-ward="' + esc(w.id) + '">Các Trường (' + num(wSchSet.size) + ')</button> ' +
                  '<button type="button" class="dev-mini-btn" data-noc-tree-ward="' + esc(w.id) + '">Sơ đồ cây</button>' +
                '</td>' +
              '</tr>';
            }).join('') +
          '</tbody></table></div>';
      }
    } else if (curWard && !curSchool && !curBranch) {
      drillLevelHint = 'Cấp 3/4 · Các Trường tại ' + curWard.name + ' (' + curProv.name + ') — Bấm vào Trường để hiện các Phân hiệu';
      const wBrs = (U.branches || []).filter(function (b) { return b.wardId === curWard.id; });
      const schIds = new Set(wBrs.map(function (b) { return b.schoolId; }).filter(Boolean));
      (U.schools || []).forEach(function (s) { if (s.wardId === curWard.id) schIds.add(s.id); });
      const sList = (U.schools || []).filter(function (s) { return schIds.has(s.id); });
      if (!sList.length) {
        drillTableHtml = '<div class="ux-state-box">Chưa có Trường nào tại ' + esc(curWard.name) + '.</div>';
      } else {
        drillTableHtml =
          '<div style="overflow-x:auto"><table class="cmis-tbl ux-noc-drill-tbl"><thead><tr>' +
            '<th>Trường / Đơn vị (' + esc(curWard.name) + ')</th><th>Số Phân hiệu</th><th>Thiết bị (ON/Tổng)</th><th>Tỉ lệ hoạt động</th><th>Các lỗi đang xảy ra</th><th style="text-align:right">Đi sâu / Sơ đồ</th>' +
          '</tr></thead><tbody>' +
            sList.map(function (s) {
              const sBrsInW = (U.branches || []).filter(function (b) { return b.schoolId === s.id && (!curWard || b.wardId === curWard.id || !b.wardId); });
              const sDevs = oldDevicesAll.filter(function (d) { return d.unitSchoolId === s.id && (!curWard || d.wardId === curWard.id); });
              const h = summarizeNodeHealth(sDevs);
              const col = rateColor(h.pctVal, h.bTot > 0);
              return '<tr>' +
                '<td><button type="button" class="ux-drill-link" data-noc-school="' + esc(s.id) + '">' + esc(s.name) + ' →</button></td>' +
                '<td class="panel-sub">' + num(sBrsInW.length) + ' phân hiệu tại xã</td>' +
                '<td class="mono"><b>' + num(h.bOn) + '</b> / ' + num(h.bTot) + '</td>' +
                '<td style="min-width:150px">' +
                  '<div style="display:flex;align-items:center;gap:8px">' +
                    '<div class="cmis-bar" style="flex:1"><span style="width:' + (h.bTot ? h.pctVal : 0) + '%;background:' + col + '"></span></div>' +
                    '<b class="mono" style="color:' + col + ';min-width:46px;text-align:right">' + (h.bTot ? (h.pctVal + '%') : '—') + '</b>' +
                  '</div>' +
                '</td>' +
                '<td>' + h.issueHtml + '</td>' +
                '<td style="text-align:right;white-space:nowrap">' +
                  '<button type="button" class="btn btn-sm btn-outline" data-noc-school="' + esc(s.id) + '">Phân hiệu (' + num(sBrsInW.length) + ')</button> ' +
                  '<button type="button" class="dev-mini-btn" data-noc-tree-school="' + esc(s.id) + '">Sơ đồ cây</button>' +
                  (canOp ? (' <button type="button" class="dev-mini-btn" style="color:var(--err-text);border-color:var(--err-border)" data-noc-del-unit="schools:' + esc(s.id) + ':' + esc(s.name) + '" title="Xóa Trường tạo sai">Xóa</button>') : '') +
                '</td>' +
              '</tr>';
            }).join('') +
          '</tbody></table></div>';
      }
    } else if (curSchool && !curBranch) {
      drillLevelHint = 'Cấp 4/4 · Các Phân hiệu của ' + curSchool.name + ' — Bấm vào Phân hiệu để xem từng TV Box & Sơ đồ Switch LAN';
      const bList = (U.branches || []).filter(function (b) {
        if (b.schoolId !== curSchool.id) return false;
        if (curWard && b.wardId && b.wardId !== curWard.id) return false;
        return true;
      });
      if (!bList.length) {
        drillTableHtml = '<div class="ux-state-box">Trường ' + esc(curSchool.name) + ' chưa có Phân hiệu trong địa bàn này.</div>';
      } else {
        drillTableHtml =
          '<div style="overflow-x:auto"><table class="cmis-tbl ux-noc-drill-tbl"><thead><tr>' +
            '<th>Phân hiệu (' + esc(curSchool.name) + ')</th><th>Địa bàn</th><th>Thiết bị (ON/Tổng)</th><th>Tỉ lệ hoạt động</th><th>Các lỗi đang xảy ra</th><th style="text-align:right">Thao tác</th>' +
          '</tr></thead><tbody>' +
            bList.map(function (b) {
              const bDevs = oldDevicesAll.filter(function (d) { return d.branchId === b.id; });
              const h = summarizeNodeHealth(bDevs);
              const col = rateColor(h.pctVal, h.bTot > 0);
              return '<tr>' +
                '<td><button type="button" class="ux-drill-link" data-noc-branch="' + esc(b.id) + '">' + esc(b.name) + ' →</button></td>' +
                '<td class="panel-sub">' + esc([b.wardName, b.provinceName].filter(Boolean).join(', ') || '—') + '</td>' +
                '<td class="mono"><b>' + num(h.bOn) + '</b> / ' + num(h.bTot) + '</td>' +
                '<td style="min-width:150px">' +
                  '<div style="display:flex;align-items:center;gap:8px">' +
                    '<div class="cmis-bar" style="flex:1"><span style="width:' + (h.bTot ? h.pctVal : 0) + '%;background:' + col + '"></span></div>' +
                    '<b class="mono" style="color:' + col + ';min-width:46px;text-align:right">' + (h.bTot ? (h.pctVal + '%') : '—') + '</b>' +
                  '</div>' +
                '</td>' +
                '<td>' + h.issueHtml + '</td>' +
                '<td style="text-align:right;white-space:nowrap">' +
                  '<button type="button" class="btn btn-sm btn-outline" data-noc-branch="' + esc(b.id) + '">Xem Box (' + num(h.bTot) + ')</button> ' +
                  '<button type="button" class="dev-mini-btn" data-noc-tree-branch="' + esc(b.id) + '">Sơ đồ LAN</button>' +
                  (canOp ? (' <button type="button" class="dev-mini-btn" style="color:var(--err-text);border-color:var(--err-border)" data-noc-del-unit="branches:' + esc(b.id) + ':' + esc(b.name) + '" title="Xóa Phân hiệu tạo sai">Xóa</button>') : '') +
                '</td>' +
              '</tr>';
            }).join('') +
          '</tbody></table></div>';
      }
    } else if (curBranch) {
      drillLevelHint = 'Chi tiết Phân hiệu · ' + [curSchool && curSchool.name, curBranch.name].filter(Boolean).join(' › ');
      const bDevs = oldDevicesAll.filter(function (d) { return d.branchId === curBranch.id; });
      const h = summarizeNodeHealth(bDevs);
      const swSet = Array.from(new Set(bDevs.map(function (d) {
        return (d.lastDisconnectSnapshot && !d.online && d.lastDisconnectSnapshot.switchIp) ? d.lastDisconnectSnapshot.switchIp : (d.switchIp || '');
      }).filter(Boolean)));
      drillTableHtml =
        '<div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;padding:10px 12px;border-radius:10px;background:var(--surface-2);border:1px solid var(--border)">' +
          '<div style="min-width:220px;flex:1">' +
            '<b>' + esc([curSchool && curSchool.name, curBranch.name].filter(Boolean).join(' › ')) + '</b>' +
            '<div class="panel-sub">' +
              esc(curBranch.address || [curBranch.wardName, curBranch.provinceName].filter(Boolean).join(', ')) +
              (swSet.length ? (' · IP Switch LAN: ' + swSet.join(', ')) : '') +
            '</div>' +
          '</div>' +
          '<div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">' +
            '<span>Tỉ lệ hoạt động: <b class="mono" style="color:' + rateColor(h.pctVal, h.bTot > 0) + '">' + (h.bTot ? (h.pctVal + '%') : '—') + '</b> (' + num(h.bOn) + '/' + num(h.bTot) + ' Box)</span>' +
            '<button type="button" class="btn btn-sm btn-secondary" data-noc-tree-branch="' + esc(curBranch.id) + '">Mở Sơ đồ Switch LAN &amp; Lịch sử IP</button>' +
            (canOp ? ('<button type="button" class="btn btn-sm btn-primary" data-noc-add-branch="' + esc(curBranch.id) + '">+ Setup Box vào PH này</button>') : '') +
            (canOp ? ('<button type="button" class="btn btn-sm btn-danger" data-noc-del-unit="branches:' + esc(curBranch.id) + ':' + esc(curBranch.name) + '">Xóa PH này</button>') : '') +
          '</div>' +
        '</div>';
    }

    // Dòng bảng cho DS Máy mới (Chờ gán)
    const newDevicesBodyHtml = newDevices.length === 0
      ? '<div class="ux-noc-clean-bar"><span><b>0 máy mới chờ gán</b> — Toàn bộ TV Box báo về máy chủ đã được phân bổ vào đơn vị vận hành.</span>' +
          (canOp ? '<button type="button" class="dev-mini-btn" id="btnNocPreCreateMac">+ Khai báo trước theo MAC / Mã 6 số</button>' : '') +
        '</div>'
      : ('<div style="overflow-x:auto"><table class="cmis-tbl"><thead><tr>' +
          '<th>Mã ID &amp; Thiết bị mới</th><th>Ứng dụng</th><th>IP Box · IP Switch</th><th>Trạng thái</th><th style="text-align:right">Thao tác từ xa</th>' +
        '</tr></thead><tbody>' +
          newDevices.slice(0, 15).map(function (d) {
            const sid = core.getDevShortId(d);
            const isPz = core.isPaluzzBox(d);
            const snap = d.lastDisconnectSnapshot || null;
            const boxIpTxt = d.online ? (d.lanIp || '—') : ((snap && snap.boxIp) || d.lanIp || '—');
            const swIpTxt = d.online ? (d.switchIp || '—') : ((snap && snap.switchIp) || d.switchIp || '—');
            return '<tr class="is-clickable" data-ov-new-row="' + esc(d.deviceId) + '" title="Nhấp vào dòng máy để mở Kiểm tra &amp; Setup ngay">' +
              '<td><span class="id-pill">ID ' + esc(sid) + '</span> <b>' + esc(d.name || d.deviceName || 'TV Box mới') + '</b>' +
                '<div class="panel-sub mono" style="font-size:0.72rem">MAC: ' + esc(d.mac || '—') + (d.pairingCode ? (' · Ghép: ' + esc(d.pairingCode)) : '') + '</div></td>' +
              '<td><span class="sw-pill ' + (isPz ? 'sw-bio' : 'sw-card') + '">' + (isPz ? 'PM Chấm công' : 'PM Quẹt thẻ') + '</span> <span class="mono panel-sub">v' + esc(d.appVersion || '1.0') + '</span></td>' +
              '<td class="mono" style="font-size:0.76rem"><div>Box: <b>' + esc(boxIpTxt) + '</b></div><div class="panel-sub">Switch: ' + esc(swIpTxt) + '</div></td>' +
              '<td>' + (d.online ? core.cmisStatusTag('ok', 'ON · Mới cắm mạng') : core.cmisStatusTag('down', 'OFF · ' + core.cmisAgo(d.lastSeenMs))) + '</td>' +
              '<td style="text-align:right;white-space:nowrap">' +
                (canOp ? ('<button type="button" class="btn btn-sm btn-primary" data-ov-act="setup" data-dev="' + esc(d.deviceId) + '">Gán &amp; Setup</button> ') : '') +
                (canOp ? ('<button type="button" class="dev-mini-btn" data-ov-act="ota" data-dev="' + esc(d.deviceId) + '">Update APK</button> ') : '') +
                '<button type="button" class="dev-mini-btn" data-ov-act="control" data-dev="' + esc(d.deviceId) + '">Điều khiển</button>' +
              '</td>' +
            '</tr>';
          }).join('') +
        '</tbody></table></div>');

    // Dòng bảng cho Cảnh báo & Các lỗi đang xảy ra (đồng bộ theo địa bàn đang chọn)
    const activeFaultsBodyHtml = scopedFaults.length === 0
      ? '<div class="ux-noc-clean-bar"><span><b>0 lỗi đang xảy ra</b> trong phạm vi <b>' + esc(curScopeLabel) + '</b> — Hệ thống hoạt động thông suốt.</span></div>'
      : ('<div style="overflow-x:auto"><table class="cmis-tbl"><thead><tr>' +
          '<th>Mức độ</th><th>Sự cố / Lỗi đang xảy ra</th><th>Đơn vị / Vị trí</th><th>Thời gian</th><th style="text-align:right">Xử lý</th>' +
        '</tr></thead><tbody>' +
          scopedFaults.slice(0, 12).map(function (a) {
            const stKey = a.level === 'critical' ? 'down' : (a.level === 'warning' ? 'warn' : 'info');
            const stLbl = a.level === 'critical' ? 'Nghiêm trọng' : (a.level === 'warning' ? 'Cảnh báo' : 'Thông tin');
            return '<tr>' +
              '<td style="white-space:nowrap">' + core.cmisStatusTag(stKey, stLbl) + '</td>' +
              '<td><b>' + esc(a.title || '') + '</b>' + (a.detail ? ('<div class="panel-sub" style="font-size:0.73rem">' + esc(a.detail) + '</div>') : '') + '</td>' +
              '<td style="font-size:0.78rem">' + esc(a.where || 'Hệ thống') + '</td>' +
              '<td class="mono" style="white-space:nowrap;font-size:0.75rem">' + esc(core.cmisAgo(a.sinceMs)) + '</td>' +
              '<td style="text-align:right;white-space:nowrap">' +
                (a.deviceId || a.deviceKey
                  ? ('<button type="button" class="dev-mini-btn" data-ov-act="ip_hist" data-dev="' + esc(a.deviceId || a.deviceKey) + '">Lịch sử IP</button> ' +
                     '<button type="button" class="btn btn-sm btn-outline" data-ov-act="control" data-dev="' + esc(a.deviceId || a.deviceKey) + '">Mở Box</button>')
                  : '<button type="button" class="dev-mini-btn" id="btnNocJumpAlerts">Chi tiết</button>') +
              '</td>' +
            '</tr>';
          }).join('') +
        '</tbody></table></div>');

    // Dòng bảng cho DS Máy cũ (Đang vận hành — đồng bộ theo địa bàn đang chọn & tách bạch 2 ứng dụng)
    const renderOldRowFn = function (d) {
      const sid = core.getDevShortId(d);
      const isPz = core.isPaluzzBox(d);
      const snap = d.lastDisconnectSnapshot || null;
      const boxIpTxt = d.online ? (d.lanIp || '—') : ((snap && snap.boxIp) || d.lanIp || '—');
      const swIpTxt = d.online ? (d.switchIp || '—') : ((snap && snap.switchIp) || d.switchIp || '—');
      const stTag = d.maintenance
        ? core.cmisStatusTag('warn', 'Bảo trì')
        : (d.online
            ? core.cmisStatusTag('ok', isPz ? (d.attendanceRunning ? 'ON · Trực 24/7' : 'ON · Tạm dừng') : 'ON · Đang bật')
            : core.cmisStatusTag('down', 'OFF · ' + core.cmisAgo(d.lastSeenMs)));
      const scanTxt = d.scanTotal ? ('Quét ' + (d.scanOk || 0) + '/' + d.scanTotal) : (isPz ? '0 máy LAN' : 'USB sẵn sàng');
      const pendRow = (Number(d.pendingCheckInCount) || 0) + (Number(d.offlinePendingCards) || 0) + (Number(d.offlinePendingCount) || 0);
      const rdRow = Number(d.autoRediscoveryIntervalMin) || 0;
      const showRdRow = Boolean(d.online && rdRow > 0 && ((Number(d.recentDisconnectCount30m) || 0) > 0 || ((Number(d.scanTotal) || 0) > (Number(d.scanOk) || 0))));
      return '<tr class="is-clickable" data-ov-dev-row="' + esc(d.deviceId) + '" title="Nhấp vào dòng máy để mở Kiểm tra &amp; Điều khiển ngay">' +
        '<td>' +
          '<span class="id-pill">ID ' + esc(sid) + '</span> ' +
          '<b>' + esc(d.name || d.deviceName || 'TV Box') + '</b>' +
          (d.pinLocked ? ' <span class="tag tag-pin-locked" title="Đã khóa Mã PIN 4 chữ số bảo vệ ổn định">Khóa PIN</span>' : '') +
          (showRdRow ? (' <span class="tag tag-info" title="Đang tự động dò lại thiết bị ngắt kết nối chu kỳ ' + rdRow + ' phút">Tự dò ' + rdRow + 'p</span>') : '') +
          (pendRow > 0 ? (' <span class="tag tag-warn" title="Đang lưu tạm dữ liệu Offline chờ đẩy bù">Chờ bù ' + num(pendRow) + '</span>') : '') +
          '<div class="panel-sub mono" style="font-size:0.71rem">' + esc([d.hwBoxId, d.mac].filter(Boolean).join(' · ')) + '</div>' +
        '</td>' +
        '<td>' +
          '<span class="sw-pill ' + (isPz ? 'sw-bio' : 'sw-card') + '">' + (isPz ? 'PM Chấm công' : 'PM Quẹt thẻ') + '</span>' +
          '<div class="panel-sub mono" style="font-size:0.72rem">v' + esc(d.appVersion || '1.0') +
            ((core.isDeviceV2UpdateLocked && core.isDeviceV2UpdateLocked(d)) ? ' · Tắt cập nhật' : '') +
            (d.loggedInUser || (d.config && d.config.username) ? (' · TK: ' + esc(d.loggedInUser || d.config.username)) : '') +
          '</div>' +
        '</td>' +
        '<td>' +
          '<div style="font-weight:600">' +
            (d.unitSchoolId ? ('<button type="button" class="ux-inline-unit-link" data-noc-school="' + esc(d.unitSchoolId) + '" data-noc-prov-hint="' + esc(d.provinceId || '') + '" data-noc-ward-hint="' + esc(d.wardId || '') + '">' + esc(d.schoolName || '') + '</button>') : esc(d.schoolName || d.schoolGroup || '—')) +
            (d.branchId ? (' › <button type="button" class="ux-inline-unit-link" data-noc-branch="' + esc(d.branchId) + '">' + esc(d.branchName || '') + '</button>') : '') +
          '</div>' +
          '<div class="panel-sub" style="font-size:0.72rem">' +
            (d.provinceId ? ('<button type="button" class="ux-inline-unit-link is-muted" data-noc-prov="' + esc(d.provinceId) + '">' + esc(d.provinceName || '') + '</button>') : '') +
            (d.wardId ? (' › <button type="button" class="ux-inline-unit-link is-muted" data-noc-ward="' + esc(d.wardId) + '">' + esc(d.wardName || '') + '</button>') : '') +
          '</div>' +
        '</td>' +
        '<td class="mono" style="font-size:0.75rem">' +
          '<div>' + (!d.online ? '<span style="color:var(--err-text);font-weight:700">Trước rớt:</span> ' : 'Box: ') + '<b>' + esc(boxIpTxt) + '</b></div>' +
          '<div class="panel-sub">Switch: <b>' + esc(swIpTxt) + '</b> · <button type="button" class="ux-inline-unit-link" data-ov-act="ip_hist" data-dev="' + esc(d.deviceId) + '">Lịch sử IP</button></div>' +
        '</td>' +
        '<td>' + stTag + '<div class="panel-sub" style="font-size:0.72rem;margin-top:2px">' + esc(scanTxt) + '</div></td>' +
        '<td style="text-align:right">' +
          '<div style="display:inline-flex;gap:5px;align-items:center;justify-content:flex-end;flex-wrap:wrap">' +
            '<button type="button" class="btn btn-sm btn-primary" data-ov-act="control" data-dev="' + esc(d.deviceId) + '">Điều khiển</button>' +
            (canOp ? ('<button type="button" class="dev-mini-btn' + (d.pinLocked ? ' is-pin-locked-btn' : '') + '" data-ov-act="pin_lock" data-dev="' + esc(d.deviceId) + '" title="' + (d.pinLocked ? 'Mở khóa Mã PIN 4 chữ số' : 'Khóa bảo vệ ổn định bằng Mã PIN 4 chữ số') + '">' + (d.pinLocked ? 'Mở PIN' : 'Khóa PIN') + '</button>') : '') +
            (canOp ? ('<button type="button" class="dev-mini-btn" data-ov-act="setup" data-dev="' + esc(d.deviceId) + '">Cấu hình</button>') : '') +
            (canOp ? ((core.isDeviceV2UpdateLocked && core.isDeviceV2UpdateLocked(d))
              ? '<span class="tag tag-info" style="font-size:0.68rem" title="Các bản từ 2.0 (dòng v2.x) đã tắt cập nhật bản mới">Tắt OTA 2.x</span>'
              : ('<button type="button" class="dev-mini-btn" data-ov-act="ota" data-dev="' + esc(d.deviceId) + '">Update</button>')) : '') +
            (canOp ? ('<button type="button" class="dev-mini-btn" style="color:var(--danger);border-color:var(--err-border)" data-ov-act="reboot" data-dev="' + esc(d.deviceId) + '">Reset</button>') : '') +
          '</div>' +
        '</td>' +
      '</tr>';
    };

    const oldCardList = filteredOldDevices.filter(function (d) { return !core.isPaluzzBox(d); });
    const oldPzList = filteredOldDevices.filter(function (d) { return core.isPaluzzBox(d); });
    const buildOldAppLaneTable = function (laneKey, laneTitle, list) {
      if (!list.length) return '';
      return '<div class="ux-noc-app-lane" data-ux-app-lane="' + laneKey + '" style="margin-top:8px">' +
        '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;padding:6px 10px;background:var(--surface-2);border:1px solid var(--border);border-bottom:none;border-radius:8px 8px 0 0;font-size:0.78rem">' +
          '<b>' + esc(laneTitle) + '</b>' +
          '<span class="mono panel-sub">' + num(list.filter(function (x) { return x.online; }).length) + '/' + num(list.length) + ' ON</span>' +
        '</div>' +
        '<div style="overflow-x:auto;border:1px solid var(--border);border-radius:0 0 8px 8px"><table class="cmis-tbl"><thead><tr>' +
          '<th>Mã ID &amp; Tên Box</th><th>Ứng dụng &amp; Bản APK</th><th>Đơn vị (Tỉnh › Xã › Trường › PH)</th><th>Mạng LAN (IP Box · IP Switch)</th><th>Trạng thái</th><th style="text-align:right">Điều khiển / Update / Reset</th>' +
        '</tr></thead><tbody>' + list.slice(0, 25).map(renderOldRowFn).join('') + '</tbody></table></div>' +
      '</div>';
    };
    const completedZoneHtml = '<div id="uxOvZoneCompletedSetup">' +
      (filteredOldDevices.length === 0
        ? '<div class="ux-state-box">Không có TV Box đang vận hành nào khớp bộ lọc trong phạm vi <b>' + esc(curScopeLabel) + '</b>.</div>'
        : (UX.ovAppFilter === 'TV_BOX'
            ? buildOldAppLaneTable('TV_BOX', 'Ứng dụng 1 · Phần mềm Quẹt thẻ học sinh (CardReader)', oldCardList)
            : (UX.ovAppFilter === 'PALUZZ_BOX'
                ? buildOldAppLaneTable('PALUZZ_BOX', 'Ứng dụng 2 · Phần mềm Chấm công điểm danh (Paluzz)', oldPzList)
                : (buildOldAppLaneTable('TV_BOX', 'Ứng dụng 1 · Phần mềm Quẹt thẻ học sinh (CardReader)', oldCardList) +
                   buildOldAppLaneTable('PALUZZ_BOX', 'Ứng dụng 2 · Phần mềm Chấm công điểm danh (Paluzz)', oldPzList))))) +
      (filteredOldDevices.length > 50 ? ('<div class="panel-sub" style="margin-top:8px">Đang hiển thị rút gọn trên Tổng quan — bấm <b>Mở Quản lý thiết bị</b> để kiểm tra và cài đặt chi tiết từng TV Box.</div>') : '') +
    '</div>';

    const u = core.state.currentUser || ov.currentUser || { provinceIds: [] };
    const scopeTxt = (u.provinceIds && u.provinceIds.length) ? (u.provinceIds.length + ' tỉnh/thành được giao') : 'Toàn quốc';
    const hasDrill = Boolean(dr.provId || dr.wardId || dr.schoolId || dr.branchId);

    ovDeck.innerHTML =
      '<div class="cmis-page-head">' +
        '<div style="min-width:240px;flex:1">' +
          '<h1>Tổng quan Điều hành Mạng lưới</h1>' +
          '<p>Phạm vi: <b>' + esc(scopeTxt) + '</b> · Đang quan sát: <b>' + esc(curScopeLabel) + '</b> · Cập nhật thời gian thực</p>' +
        '</div>' +
        '<div style="display:flex;gap:7px;flex-wrap:wrap;align-items:center">' +
          '<button type="button" class="btn btn-sm btn-outline" id="btnNocOpenTree">Sơ đồ kết nối</button>' +
          '<button type="button" class="btn btn-sm btn-outline" id="btnNocExportCsv">Xuất CSV</button>' +
        '</div>' +
      '</div>' +

      // HÀNG 1: 5 CHỈ SỐ NOC VIỄN THÔNG RÕ RÀNG (TỈ LỆ HOẠT ĐỘNG · DS MÁY MỚI · DS MÁY CŨ · TRẠNG THÁI · CẢNH BÁO)
      '<div class="ux-noc-kpis-5" id="uxNocKpiRow">' +
        '<div class="cmis-kpi-box ux-noc-kpi">' +
          '<div class="kpi-label">Tỉ lệ hoạt động toàn mạng</div>' +
          '<div class="cmis-kpi-val mono" style="color:' + rateColor(globalRatePct, devs.length > 0) + '">' + (devs.length ? (globalRatePct + '%') : '—') + '</div>' +
          '<div class="cmis-bar" style="margin:5px 0"><span style="width:' + (devs.length ? globalRatePct : 0) + '%;background:' + rateColor(globalRatePct, devs.length > 0) + '"></span></div>' +
          '<div class="panel-sub">' + num(totalOn) + '/' + num(devs.length) + ' Box đang bật</div>' +
        '</div>' +
        '<div class="cmis-kpi-box ux-noc-kpi is-link" id="kpiCardNewBoxes">' +
          '<div class="kpi-label">DS Máy mới (Chờ gán)</div>' +
          '<div class="cmis-kpi-val mono" style="color:' + (newDevices.length > 0 ? 'var(--primary)' : 'var(--text)') + '">' + num(newDevices.length) + '</div>' +
          '<div class="panel-sub">' + (newDevices.length > 0 ? 'Bấm để gán vào Trường / PH' : '0 máy mới tồn đọng') + '</div>' +
        '</div>' +
        '<div class="cmis-kpi-box ux-noc-kpi is-link" id="kpiCardOldBoxes">' +
          '<div class="kpi-label">DS Máy cũ (Đang vận hành)</div>' +
          '<div class="cmis-kpi-val mono">' + num(oldDevicesAll.length) + '</div>' +
          '<div class="panel-sub">Quẹt thẻ ' + num(cardOn) + '/' + num(cardTot) + ' · Chấm công ' + num(pzOn) + '/' + num(pzTot) + '</div>' +
        '</div>' +
        '<div class="cmis-kpi-box ux-noc-kpi is-link" id="kpiCardStatus">' +
          '<div class="kpi-label">Trạng thái &amp; Máy quét</div>' +
          '<div class="cmis-kpi-val mono"><span style="color:#16A34A">' + num(totalOn) + ' ON</span> <span style="font-size:0.95rem;color:var(--text-muted)">/</span> <span style="color:' + (totalOff > 0 ? '#DC2626' : 'var(--text-muted)') + '">' + num(totalOff) + ' OFF</span></div>' +
          '<div class="panel-sub">Máy quét kết nối: ' + num(scanOkTot) + '/' + num(scanAllTot) + (totalMaint ? (' · Bảo trì ' + num(totalMaint)) : '') + '</div>' +
        '</div>' +
        '<div class="cmis-kpi-box ux-noc-kpi is-link" id="kpiCardAlerts">' +
          '<div class="kpi-label">Cảnh báo &amp; Lỗi đang xảy ra</div>' +
          '<div class="cmis-kpi-val mono" style="color:' + (diagItems.length > 0 ? '#DC2626' : '#16A34A') + '">' + num(diagItems.length) + '</div>' +
          '<div class="panel-sub">' + (diagItems.length > 0 ? 'Bấm để xem &amp; xử lý sự cố' : 'Toàn mạng ổn định') + '</div>' +
        '</div>' +
      '</div>' +

      // HÀNG 2: GIÁM SÁT PHÂN CẤP VIỄN THÔNG (BẤM TỈNH -> XÃ/PHƯỜNG -> TRƯỜNG -> PHÂN HIỆU ĐỒNG BỘ, CÓ NÚT MỞ RỘNG / THU GỌN)
      '<section id="uxNocHierarchyCard" class="panel" style="margin-bottom:14px">' +
        '<div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:' + (UX.ovHierarchyCollapsed ? '0' : '8px') + '">' +
          '<div style="min-width:240px;flex:1">' +
            '<h2 class="panel-title" style="margin:0">Giám sát phân cấp Tỉnh/Thành › Xã/Phường › Trường › Phân hiệu</h2>' +
            '<div class="panel-sub" style="margin-top:2px">' + esc(drillLevelHint) + '</div>' +
          '</div>' +
          '<div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap">' +
            (hasDrill ? '<button type="button" class="btn btn-sm btn-secondary" id="btnNocDrillUp">← Lên 1 cấp</button>' : '') +
            (hasDrill ? '<button type="button" class="dev-mini-btn" id="btnNocDrillReset">Về Toàn quốc</button>' : '') +
            '<button type="button" class="btn btn-sm btn-outline" id="btnNocOpenTreeScoped">Mở Sơ đồ cây tại đây</button>' +
            '<button type="button" class="dev-mini-btn" id="btnNocToggleHierarchy">' + (UX.ovHierarchyCollapsed ? 'Mở rộng ▾' : 'Thu gọn ▴') + '</button>' +
          '</div>' +
        '</div>' +
        (UX.ovHierarchyCollapsed
          ? ''
          : ('<nav id="uxNocDrillCrumbs" class="ux-noc-crumbs" aria-label="Đường dẫn địa bàn đang giám sát">' +
              crumbs.map(function (c, idx) {
                const isLast = idx === crumbs.length - 1;
                return (idx > 0 ? '<span class="ux-noc-crumb-sep">›</span>' : '') +
                  '<button type="button" class="ux-noc-crumb' + (isLast ? ' is-current' : '') + '" data-noc-crumb="' + idx + '">' + esc(c.label) + '</button>';
              }).join('') +
            '</nav>' +
            drillTableHtml)) +
      '</section>' +

      // HÀNG 3: DS MÁY MỚI (CHỜ GÁN) & CẢNH BÁO / LỖI ĐANG XẢY RA NGAY TRÊN TỔNG QUAN (CÓ NÚT MỞ RỘNG / THU GỌN)
      '<div class="ux-noc-dual-grid" style="margin-bottom:14px">' +
        '<section id="uxNocNewDevicesCard" class="panel" style="margin-bottom:0">' +
          '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:' + (UX.ovNewDevsCollapsed ? '0' : '8px') + '">' +
            '<div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">' +
              '<h3 class="panel-title" style="margin:0">Danh sách Máy mới (Chờ gán đơn vị)</h3>' +
              '<span class="tag ' + (newDevices.length > 0 ? 'tag-info' : 'tag-ok') + ' mono">' + num(newDevices.length) + ' máy</span>' +
            '</div>' +
            '<div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap">' +
              (canOp && newDevices.length > 0 ? '<button type="button" class="dev-mini-btn" id="btnNocGoAssignAll">Gán &amp; Setup từng máy →</button>' : '') +
              '<button type="button" class="dev-mini-btn" id="btnNocToggleNewDevices">' + (UX.ovNewDevsCollapsed ? 'Mở rộng ▾' : 'Thu gọn ▴') + '</button>' +
            '</div>' +
          '</div>' +
          (UX.ovNewDevsCollapsed ? '' : newDevicesBodyHtml) +
        '</section>' +

        '<section id="uxNocActiveAlertsCard" class="panel" style="margin-bottom:0">' +
          '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:' + (UX.ovAlertsCollapsed ? '0' : '8px') + '">' +
            '<div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">' +
              '<h3 class="panel-title" style="margin:0">Cảnh báo &amp; Các lỗi đang xảy ra</h3>' +
              '<span class="tag ' + (scopedFaults.length > 0 ? 'tag-err' : 'tag-ok') + ' mono">' + num(scopedFaults.length) + ' lỗi</span>' +
            '</div>' +
            '<div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap">' +
              '<button type="button" class="dev-mini-btn" id="btnNocSeeAllAlerts">Mở Trung tâm Cảnh báo →</button>' +
              '<button type="button" class="dev-mini-btn" id="btnNocToggleAlerts">' + (UX.ovAlertsCollapsed ? 'Mở rộng ▾' : 'Thu gọn ▴') + '</button>' +
            '</div>' +
          '</div>' +
          (UX.ovAlertsCollapsed ? '' : activeFaultsBodyHtml) +
        '</section>' +
      '</div>' +

      // HÀNG 4: TRA CỨU NHANH DS MÁY ĐANG VẬN HÀNH (THU GỌN MẶC ĐỊNH ĐỂ KHÔNG TRÙNG MÀN QUẢN LÝ THIẾT BỊ, TỰ BUNG KHI LỌC/BẤM KPI)
      '<section id="uxOverviewFleetDeck" class="panel">' +
        '<details id="uxOverviewFleetFold" class="ux-ov-fleet-fold"' + ((hasDrill || Boolean(UX.ovDeckQuery) || UX.ovDeckFilter !== 'ALL' || UX.ovAppFilter !== 'ALL' || Boolean(UX.ovFleetExpanded)) ? ' open' : '') + '>' +
          '<summary class="ux-fold-summary" style="padding:2px 0">' +
            '<div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;min-width:220px">' +
              '<h3 class="panel-title" style="margin:0">Tra cứu nhanh Máy đang vận hành (' + num(filteredOldDevices.length) + '/' + num(scopedOldDevices.length) + ')</h3>' +
              '<span class="tag tag-info">Quẹt thẻ ' + num(cardOn) + '/' + num(cardTot) + ' · Chấm công ' + num(pzOn) + '/' + num(pzTot) + '</span>' +
              (hasDrill ? ('<span class="tag tag-info">Phạm vi: ' + esc(curScopeLabel) + '</span>') : '') +
            '</div>' +
            '<div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">' +
              '<span class="ux-fold-hint">Bấm để mở bảng tra cứu nhanh ▾</span>' +
              '<button type="button" class="btn btn-sm btn-outline" id="btnOvOpenFullDevices">Mở Quản lý thiết bị →</button>' +
            '</div>' +
          '</summary>' +
          '<div class="ux-fold-body">' +
            '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:10px">' +
              '<div class="chip-strip" style="margin:0">' +
                '<button type="button" class="filter-chip' + (UX.ovDeckFilter === 'ALL' ? ' is-active' : '') + '" data-ov-flt="ALL">Tất cả (' + num(scopedOldDevices.length) + ')</button>' +
                '<button type="button" class="filter-chip' + (UX.ovDeckFilter === 'ONLINE' ? ' is-active' : '') + '" data-ov-flt="ONLINE">Đang bật · ON (' + num(scopedOldDevices.filter(function (d) { return d.online; }).length) + ')</button>' +
                '<button type="button" class="filter-chip' + (UX.ovDeckFilter === 'OFFLINE' ? ' is-active' : '') + '" data-ov-flt="OFFLINE">Mất kết nối · OFF (' + num(scopedOldDevices.filter(function (d) { return !d.online && !d.maintenance; }).length) + ')</button>' +
                '<button type="button" class="filter-chip' + (UX.ovDeckFilter === 'ALERT' ? ' is-active' : '') + '" data-ov-flt="ALERT">Có lỗi / Cảnh báo</button>' +
                '<button type="button" class="filter-chip' + (UX.ovDeckFilter === 'PIN_LOCKED' ? ' is-active' : '') + '" data-ov-flt="PIN_LOCKED">Đang khóa PIN (' + num(scopedOldDevices.filter(function (d) { return d.pinLocked; }).length) + ')</button>' +
              '</div>' +
              '<div style="display:flex;gap:7px;align-items:center;flex-wrap:wrap">' +
                '<div class="ux-ov-search-box">' +
                  '<input id="uxOvFleetSearch" type="search" class="input" style="min-height:34px;width:255px;font-size:0.8rem" placeholder="Tìm ID, tên Box, IP, Switch, pin:khoa..." value="' + esc(UX.ovDeckQuery) + '">' +
                  (UX.ovDeckQuery ? '<button type="button" class="dev-mini-btn" id="btnOvClearSearch" title="Xóa từ khóa">Xóa</button>' : '') +
                '</div>' +
                '<div id="uxOvAppSplitBar" class="chip-strip" style="margin:0">' +
                  '<button type="button" class="filter-chip' + (UX.ovAppFilter === 'ALL' ? ' is-active' : '') + '" data-ov-app="ALL">Cả 2 phần mềm</button>' +
                  '<button type="button" class="filter-chip' + (UX.ovAppFilter === 'TV_BOX' ? ' is-active' : '') + '" data-ov-app="TV_BOX">PM Quẹt thẻ</button>' +
                  '<button type="button" class="filter-chip' + (UX.ovAppFilter === 'PALUZZ_BOX' ? ' is-active' : '') + '" data-ov-app="PALUZZ_BOX">PM Chấm công</button>' +
                '</div>' +
              '</div>' +
            '</div>' +
            completedZoneHtml +
          '</div>' +
        '</details>' +
      '</section>';

    // Gắn sự kiện tương tác cho Tổng quan NOC
    if (document.getElementById('btnNocQuickSetup')) {
      document.getElementById('btnNocQuickSetup').onclick = function () {
        core.openQuickSetupModal({
          addNew: true,
          prefillProvId: dr.provId,
          prefillWardId: dr.wardId,
          prefillSchoolId: dr.schoolId,
          prefillBranchId: dr.branchId
        });
      };
    }
    if (document.getElementById('btnNocPreCreateMac')) {
      document.getElementById('btnNocPreCreateMac').onclick = function () {
        core.openQuickSetupModal({ addNew: true });
      };
    }
    if (document.getElementById('btnNocBulkExcel')) {
      document.getElementById('btnNocBulkExcel').onclick = function () { core.openBulkExcelSetupModal(); };
    }
    if (document.getElementById('btnNocExportCsv')) {
      document.getElementById('btnNocExportCsv').onclick = function () { triggerFleetCsvExport(core); };
    }
    const openScopedTreeFn = function (opts) {
      const o = opts || {};
      const pId = o.prov !== undefined ? o.prov : dr.provId;
      const wId = o.ward !== undefined ? o.ward : dr.wardId;
      const sId = o.school !== undefined ? o.school : dr.schoolId;
      const bId = o.branch !== undefined ? o.branch : dr.branchId;
      core.state.cmisMap.treeAxis = 'GEO';
      core.state.cmisMap.geoLayoutMode = 'tree_only';
      core.state.cmisMap.p = pId || '';
      core.state.cmisMap.w = wId || '';
      core.state.cmisMap.s = sId || '';
      core.state.cmisMap.b = bId || '';
      if (UX.modules.monitoring && UX.modules.monitoring.setScopeAndOpen) {
        UX.modules.monitoring.setScopeAndOpen({ prov: pId, ward: wId, school: sId, branch: bId, view: 'geo' });
      } else {
        UX.navigate('map');
      }
    };
    if (document.getElementById('btnNocOpenTree')) {
      document.getElementById('btnNocOpenTree').onclick = function () { openScopedTreeFn(); };
    }
    if (document.getElementById('btnNocOpenTreeScoped')) {
      document.getElementById('btnNocOpenTreeScoped').onclick = function () { openScopedTreeFn(); };
    }
    const nocDeckEl = document.getElementById('uxOverviewCommandDeck') || document;
    nocDeckEl.querySelectorAll('[data-noc-del-unit]').forEach(function (btn) {
      btn.onclick = async function (ev) {
        ev.stopPropagation();
        const raw = String(btn.getAttribute('data-noc-del-unit') || '');
        const p1 = raw.indexOf(':');
        const p2 = p1 > 0 ? raw.indexOf(':', p1 + 1) : -1;
        if (p1 < 0 || p2 < 0 || !core.deleteSchoolOrBranch) return;
        const kind = raw.slice(0, p1);
        const uid = raw.slice(p1 + 1, p2);
        const uname = raw.slice(p2 + 1);
        await core.deleteSchoolOrBranch(kind, uid, uname, function () {
          if (kind === 'schools' && UX.ovDrill.schoolId === uid) {
            UX.ovDrill.schoolId = '';
            UX.ovDrill.branchId = '';
          } else if (kind === 'branches' && UX.ovDrill.branchId === uid) {
            UX.ovDrill.branchId = '';
          }
          renderTelecomNocOverview(core, true);
        });
      };
    });
    if (document.getElementById('btnNocToggleHierarchy')) {
      document.getElementById('btnNocToggleHierarchy').onclick = function () {
        UX.ovHierarchyCollapsed = !UX.ovHierarchyCollapsed;
        renderTelecomNocOverview(core, true);
      };
    }
    if (document.getElementById('btnNocToggleNewDevices')) {
      document.getElementById('btnNocToggleNewDevices').onclick = function () {
        UX.ovNewDevsCollapsed = !UX.ovNewDevsCollapsed;
        renderTelecomNocOverview(core, true);
      };
    }
    if (document.getElementById('btnNocToggleAlerts')) {
      document.getElementById('btnNocToggleAlerts').onclick = function () {
        UX.ovAlertsCollapsed = !UX.ovAlertsCollapsed;
        renderTelecomNocOverview(core, true);
      };
    }

    // Click KPI cards
    if (document.getElementById('kpiCardNewBoxes')) {
      document.getElementById('kpiCardNewBoxes').onclick = function () {
        const c = document.getElementById('uxNocNewDevicesCard');
        if (c && c.scrollIntoView) c.scrollIntoView({ behavior: 'smooth', block: 'center' });
      };
    }
    if (document.getElementById('uxOverviewFleetFold')) {
      document.getElementById('uxOverviewFleetFold').ontoggle = function (ev) {
        UX.ovFleetExpanded = Boolean(ev.target.open);
      };
    }
    if (document.getElementById('kpiCardOldBoxes')) {
      document.getElementById('kpiCardOldBoxes').onclick = function () {
        UX.ovDeckFilter = 'ALL';
        UX.ovFleetExpanded = true;
        renderTelecomNocOverview(core, true);
        const c = document.getElementById('uxOverviewFleetDeck');
        if (c && c.scrollIntoView) c.scrollIntoView({ behavior: 'smooth', block: 'start' });
      };
    }
    if (document.getElementById('kpiCardStatus')) {
      document.getElementById('kpiCardStatus').onclick = function () {
        UX.ovDeckFilter = totalOff > 0 ? 'OFFLINE' : 'ONLINE';
        UX.ovFleetExpanded = true;
        renderTelecomNocOverview(core, true);
        const c = document.getElementById('uxOverviewFleetDeck');
        if (c && c.scrollIntoView) c.scrollIntoView({ behavior: 'smooth', block: 'start' });
      };
    }
    if (document.getElementById('kpiCardAlerts')) {
      document.getElementById('kpiCardAlerts').onclick = function () { UX.navigate('alerts'); };
    }

    // Drill-down handlers: Tỉnh -> Xã/Phường -> Trường -> Phân hiệu
    ovSec.querySelectorAll('[data-noc-prov]').forEach(function (btn) {
      btn.onclick = function () {
        Object.assign(UX.ovDrill, { provId: btn.getAttribute('data-noc-prov') || '', wardId: '', schoolId: '', branchId: '' });
        renderTelecomNocOverview(core, true);
      };
    });
    ovSec.querySelectorAll('[data-noc-ward]').forEach(function (btn) {
      btn.onclick = function () {
        const wid = btn.getAttribute('data-noc-ward') || '';
        const wf = (U.wards || []).find(function (w) { return w.id === wid; });
        Object.assign(UX.ovDrill, { provId: wf ? wf.provinceId : dr.provId, wardId: wid, schoolId: '', branchId: '' });
        renderTelecomNocOverview(core, true);
      };
    });
    ovSec.querySelectorAll('[data-noc-school]').forEach(function (btn) {
      btn.onclick = function () {
        const sid = btn.getAttribute('data-noc-school') || '';
        const hintProv = btn.getAttribute('data-noc-prov-hint') || '';
        const hintWard = btn.getAttribute('data-noc-ward-hint') || '';
        const rowEl = btn.closest ? btn.closest('[data-ov-dev-row]') : null;
        const rowDev = rowEl ? core.findDeviceFast(rowEl.getAttribute('data-ov-dev-row')) : null;
        const scObj = (U.schools || []).find(function (s) { return s.id === sid; });
        const scBranches = (U.branches || []).filter(function (b) { return b.schoolId === sid; });
        const uniqProvIds = Array.from(new Set(scBranches.map(function (b) { return b.provinceId; }).filter(Boolean)));
        const uniqWardIds = Array.from(new Set(scBranches.map(function (b) { return b.wardId; }).filter(Boolean)));
        const nextProv = dr.provId || hintProv || (rowDev && rowDev.provinceId) || (uniqProvIds.length === 1 ? uniqProvIds[0] : ((scObj && (scObj.provinceId || scObj.headProvinceId)) || ''));
        const nextWard = dr.wardId || hintWard || (rowDev && rowDev.wardId) || (uniqWardIds.length === 1 ? uniqWardIds[0] : ((scObj && scObj.wardId) || ''));
        Object.assign(UX.ovDrill, {
          provId: nextProv,
          wardId: nextProv ? nextWard : '',
          schoolId: sid,
          branchId: ''
        });
        renderTelecomNocOverview(core, true);
      };
    });
    ovSec.querySelectorAll('[data-noc-branch]').forEach(function (btn) {
      btn.onclick = function () {
        const bid = btn.getAttribute('data-noc-branch') || '';
        const bf = (U.branches || []).find(function (b) { return b.id === bid; });
        Object.assign(UX.ovDrill, {
          provId: (bf && bf.provinceId) || dr.provId,
          wardId: (bf && bf.wardId) || dr.wardId,
          schoolId: (bf && bf.schoolId) || dr.schoolId,
          branchId: bid
        });
        renderTelecomNocOverview(core, true);
      };
    });
    ovSec.querySelectorAll('[data-noc-crumb]').forEach(function (btn) {
      btn.onclick = function () {
        const target = crumbs[Number(btn.getAttribute('data-noc-crumb'))];
        if (target) {
          Object.assign(UX.ovDrill, {
            provId: target.provId,
            wardId: target.wardId,
            schoolId: target.schoolId,
            branchId: target.branchId
          });
          renderTelecomNocOverview(core, true);
        }
      };
    });
    if (document.getElementById('btnNocDrillUp')) {
      document.getElementById('btnNocDrillUp').onclick = function () {
        if (dr.branchId) dr.branchId = '';
        else if (dr.schoolId) dr.schoolId = '';
        else if (dr.wardId) dr.wardId = '';
        else dr.provId = '';
        renderTelecomNocOverview(core, true);
      };
    }
    if (document.getElementById('btnNocDrillReset')) {
      document.getElementById('btnNocDrillReset').onclick = function () {
        Object.assign(UX.ovDrill, { provId: '', wardId: '', schoolId: '', branchId: '' });
        renderTelecomNocOverview(core, true);
      };
    }

    // Jump straight to Connection Tree at clicked node
    ovSec.querySelectorAll('[data-noc-tree-prov]').forEach(function (b) {
      b.onclick = function () { openScopedTreeFn({ prov: b.getAttribute('data-noc-tree-prov'), ward: '', school: '', branch: '' }); };
    });
    ovSec.querySelectorAll('[data-noc-tree-ward]').forEach(function (b) {
      b.onclick = function () {
        const wid = b.getAttribute('data-noc-tree-ward');
        const wf = (U.wards || []).find(function (w) { return w.id === wid; });
        openScopedTreeFn({ prov: wf ? wf.provinceId : dr.provId, ward: wid, school: '', branch: '' });
      };
    });
    ovSec.querySelectorAll('[data-noc-tree-school]').forEach(function (b) {
      b.onclick = function () { openScopedTreeFn({ prov: dr.provId, ward: dr.wardId, school: b.getAttribute('data-noc-tree-school'), branch: '' }); };
    });
    ovSec.querySelectorAll('[data-noc-tree-branch]').forEach(function (b) {
      b.onclick = function () {
        const bid = b.getAttribute('data-noc-tree-branch');
        const bf = (U.branches || []).find(function (x) { return x.id === bid; });
        openScopedTreeFn({
          prov: (bf && bf.provinceId) || dr.provId,
          ward: (bf && bf.wardId) || dr.wardId,
          school: (bf && bf.schoolId) || dr.schoolId,
          branch: bid
        });
      };
    });
    ovSec.querySelectorAll('[data-noc-add-branch]').forEach(function (b) {
      b.onclick = function () {
        core.openQuickSetupModal({ addNew: true, prefillBranchId: b.getAttribute('data-noc-add-branch') });
      };
    });

    if (document.getElementById('btnNocGoAssignAll')) {
      document.getElementById('btnNocGoAssignAll').onclick = function () { UX.navigate('assign'); };
    }
    if (document.getElementById('btnNocSeeAllAlerts')) {
      document.getElementById('btnNocSeeAllAlerts').onclick = function () { UX.navigate('alerts'); };
    }
    if (document.getElementById('btnNocJumpAlerts')) {
      document.getElementById('btnNocJumpAlerts').onclick = function () { UX.navigate('alerts'); };
    }
    if (document.getElementById('btnOvOpenFullDevices')) {
      document.getElementById('btnOvOpenFullDevices').onclick = function () {
        if (UX.modules.devices && UX.modules.devices.applyQuickPreset) {
          UX.modules.devices.applyQuickPreset({
            prov: dr.provId,
            ward: dr.wardId,
            school: dr.schoolId,
            branch: dr.branchId,
            cat: UX.ovAppFilter,
            subView: 'CONSOLE'
          });
        } else {
          UX.navigate('devices', { devicesSubView: 'CONSOLE' });
        }
      };
    }

    ovSec.querySelectorAll('[data-ov-flt]').forEach(function (btn) {
      btn.onclick = function () {
        UX.ovDeckFilter = btn.getAttribute('data-ov-flt') || 'ALL';
        renderTelecomNocOverview(core, true);
      };
    });
    ovSec.querySelectorAll('[data-ov-app]').forEach(function (btn) {
      btn.onclick = function () {
        UX.ovAppFilter = btn.getAttribute('data-ov-app') || 'ALL';
        renderTelecomNocOverview(core, true);
      };
    });

    const sInp = document.getElementById('uxOvFleetSearch');
    if (sInp) {
      sInp.oninput = function () {
        UX.ovDeckQuery = sInp.value || '';
        const pos = sInp.selectionStart;
        renderTelecomNocOverview(core, true);
        const nextInp = document.getElementById('uxOvFleetSearch');
        if (nextInp && typeof nextInp.focus === 'function') {
          nextInp.focus();
          try { nextInp.setSelectionRange(pos, pos); } catch (_) {}
        }
      };
    }
    const btnOvClr = document.getElementById('btnOvClearSearch');
    if (btnOvClr) {
      btnOvClr.onclick = function () {
        UX.ovDeckQuery = '';
        renderTelecomNocOverview(core, true);
      };
    }

    ovSec.querySelectorAll('[data-ov-act]').forEach(function (btn) {
      btn.onclick = async function (ev) {
        ev.stopPropagation();
        const act = btn.getAttribute('data-ov-act');
        const devId = btn.getAttribute('data-dev');
        const d = core.findDeviceFast(devId);
        if (!d) return;
        if (act === 'control') {
          UX.deviceDetailTab = 'control';
          core.jumpToFleetDevice(d.deviceId);
        } else if (act === 'pin_lock') {
          if (core.openDevicePinLockModal) core.openDevicePinLockModal(d);
        } else if (act === 'setup') {
          core.openQuickSetupModal({ dev: d });
        } else if (act === 'ota') {
          await triggerDirectRemoteApkUpdate(core, d, btn);
        } else if (act === 'reboot') {
          core.openBoxSystemResetModal(d);
        } else if (act === 'screen') {
          openLiveTvLightboxModal(core, d);
        } else if (act === 'ip_hist') {
          openConnectionHistoryModal(core, d);
        }
      };
    });

    ovSec.querySelectorAll('[data-ov-new-row]').forEach(function (tr) {
      tr.onclick = function (ev) {
        if (ev && ev.target && ev.target.closest && ev.target.closest('button, a, input, select, label')) return;
        const d = core.findDeviceFast(tr.getAttribute('data-ov-new-row'));
        if (!d) return;
        if (canOp) core.openQuickSetupModal({ dev: d });
        else {
          UX.deviceDetailTab = 'control';
          core.jumpToFleetDevice(d.deviceId);
        }
      };
    });
    ovSec.querySelectorAll('[data-ov-dev-row]').forEach(function (tr) {
      tr.onclick = function (ev) {
        if (ev && ev.target && ev.target.closest && ev.target.closest('button, a, input, select, label')) return;
        const d = core.findDeviceFast(tr.getAttribute('data-ov-dev-row'));
        if (!d) return;
        UX.deviceDetailTab = 'control';
        core.jumpToFleetDevice(d.deviceId);
      };
    });
  }

  // ==================== BẢNG LỆNH NHANH TRONG Ô TÌM KIẾM TOÀN CỤC (CTRL+K / CMD+K) ====================
  function setupGlobalQuickCommands(core) {
    const inp = document.getElementById('cmisGlobalSearch');
    const box = document.getElementById('cmisGlobalResults');
    if (!inp || !box || inp._uxCmdBound) return;
    inp._uxCmdBound = true;

    function getQuickCommands() {
      const canOp = core.canUserMinRole('operator');
      const canAdm = core.canUserMinRole('admin');
      const cmds = [
        { title: 'Tổng quan điều hành mạng lưới (NOC)', sub: 'Tỉ lệ hoạt động, Tỉnh › Xã › Trường › Phân hiệu, DS Máy mới & Máy cũ', kw: 'tong quan overview noc tinh xa truong phan hieu', run: function () { UX.navigate('overview'); } },
        { title: 'Sơ đồ kết nối & Lịch sử IP Box / IP Switch', sub: 'Cây kết nối ON/OFF & tra cứu IP Box / IP Switch trước khi mất kết nối', kw: 'so do ket noi cay lan switch ip lich su mat ket noi', run: function () { UX.navigate('map'); } },
        { title: 'Màn hình trực tiếp (TV Wall)', sub: 'Quan sát đồng thời nhiều màn hình TV Box theo yêu cầu', kw: 'man hinh truc tiep tv wall', run: function () { UX.navigate('wall'); } },
        { title: 'Quản lý thiết bị · Điều khiển / Update / Reset', sub: 'Điều khiển từ xa, cập nhật phần mềm APK & cấu hình trực tiếp', kw: 'quan ly thiet bi dieu khien update apk reset', run: function () { UX.navigate('devices', { devicesSubView: 'CONSOLE' }); } },
        { title: 'Bảng danh sách 5.000+ TV Box', sub: 'Tra cứu đa chiều & chọn từng TV Box để kiểm tra, điều khiển, cài đặt', kw: 'bang 5000 may danh sach table', run: function () { UX.navigate('devices', { devicesSubView: 'TABLE' }); } },
        { title: 'Cảnh báo & Các lỗi đang xảy ra', sub: 'Chẩn đoán mất tín hiệu, sự cố cụm Switch LAN & máy quét', kw: 'canh bao loi su co chan doan alert', run: function () { UX.navigate('alerts'); } },
        { title: 'Nhật ký lệnh điều khiển', sub: 'Tra cứu kết quả thực thi các lệnh từ xa', kw: 'nhat ky lenh command history', run: function () { UX.navigate('commands'); } },
        { title: 'Đơn vị & Khu vực (Tỉnh › Xã › Trường › Phân hiệu)', sub: 'Quản lý cây đơn vị 4 cấp và Vùng kỹ thuật', kw: 'don vi khu vuc vung tinh xa truong phan hieu', run: function () { UX.navigate('units'); } },
        { title: 'Xuất danh sách kiểm kê (.csv)', sub: 'Tải tệp CSV toàn bộ thiết bị mở trên Excel', kw: 'xuat csv excel kiem ke', run: function () { triggerFleetCsvExport(core); } }
      ];
      if (canOp) {
        cmds.unshift(
          { title: '+ Tạo Trường mới (Tạo Trường trước -> Chọn Phân hiệu sau)', sub: 'Khởi tạo Trường học mới trong Tỉnh/Xã trước khi tạo Phân hiệu', kw: 'tao truong moi school create', run: function () { if (core.openCreateSchoolModal) core.openCreateSchoolModal(); else UX.navigate('units'); } },
          { title: '+ Gán & Setup từng TV Box từ xa', sub: 'Chọn từng TV Box để gán đơn vị & đẩy cấu hình trực tiếp xuống máy', kw: 'setup gan box moi cau hinh tu xa tung may', run: function () { core.openQuickSetupModal({ addNew: true }); } }
        );
      }
      if (canAdm) {
        cmds.push(
          { title: 'Người dùng & Phân quyền theo Tỉnh/Vùng', sub: 'Quản lý tài khoản Admin, Kỹ thuật viên và Chỉ xem', kw: 'nguoi dung tai khoan phan quyen users', run: function () { UX.navigate('users'); } },
          { title: 'Cài đặt hệ thống · Lưu trữ MongoDB · Cập nhật OTA', sub: 'Quản lý máy chủ 24/7, lưu trữ & sao lưu bảo mật', kw: 'cai dat he thong server mongodb luu tru ota backup', run: function () { UX.navigate('remote'); } }
        );
      }
      return cmds;
    }

    function matchAllWords(hayRaw, qNorm) {
      if (!qNorm) return true;
      const hay = stripAccentsLocal(hayRaw);
      const words = qNorm.split(/\s+/).filter(Boolean);
      for (let i = 0; i < words.length; i++) {
        if (!hay.includes(words[i])) return false;
      }
      return true;
    }

    function buildMultiSiteMatches(qNorm) {
      if (!qNorm || !core.state || !core.state.overview) return { zones: [], sites: [], alerts: [] };
      const ov = core.state.overview;
      const U = ov.cmisUnits || {};
      const devs = Array.isArray(ov.devices) ? ov.devices : [];

      const zones = (Array.isArray(U.zones) ? U.zones : []).filter(function (z) {
        return z && matchAllWords((z.name || '') + ' ' + (z.code || '') + ' ' + (z.managerName || '') + ' ' + (z.note || ''), qNorm);
      }).slice(0, 4);

      const siteMap = new Map();
      (Array.isArray(U.branches) ? U.branches : []).forEach(function (br) {
        if (!br || !br.id) return;
        siteMap.set(br.id, {
          branchId: br.id,
          schoolId: br.schoolId || '',
          provinceId: br.provinceId || '',
          wardId: br.wardId || '',
          zoneId: br.zoneId || '',
          title: [br.schoolName, br.name].filter(Boolean).join(' › ') || br.name || br.id,
          area: [br.wardName, br.provinceName].filter(Boolean).join(', '),
          address: br.address || '',
          on: 0,
          total: 0
        });
      });
      devs.forEach(function (d) {
        if (!d) return;
        if (d.branchId) {
          if (!siteMap.has(d.branchId)) {
            siteMap.set(d.branchId, {
              branchId: d.branchId,
              schoolId: d.unitSchoolId || '',
              provinceId: d.provinceId || '',
              wardId: d.wardId || '',
              zoneId: d.zoneId || '',
              title: [d.schoolName, d.branchName].filter(Boolean).join(' › ') || d.branchName || d.branchId,
              area: [d.wardName, d.provinceName].filter(Boolean).join(', '),
              address: '',
              on: 0,
              total: 0
            });
          }
          const st = siteMap.get(d.branchId);
          st.total++;
          if (d.online) st.on++;
        } else if (d.schoolGroup) {
          const gk = 'grp:' + d.schoolGroup;
          if (!siteMap.has(gk)) {
            siteMap.set(gk, {
              branchId: '',
              schoolGroup: d.schoolGroup,
              schoolId: d.unitSchoolId || d.schoolGroup,
              provinceId: d.provinceId || '',
              wardId: d.wardId || '',
              zoneId: d.zoneId || '',
              title: d.schoolGroup,
              area: [d.wardName, d.provinceName].filter(Boolean).join(', ') || 'Chờ gán 4 cấp',
              address: '',
              on: 0,
              total: 0
            });
          }
          const stG = siteMap.get(gk);
          stG.total++;
          if (d.online) stG.on++;
        }
      });
      const sites = Array.from(siteMap.values()).filter(function (s) {
        return matchAllWords(s.title + ' ' + s.area + ' ' + s.address, qNorm);
      }).sort(function (a, b) {
        return (b.total - a.total) || a.title.localeCompare(b.title, 'vi');
      }).slice(0, 5);

      const rawAlerts = Array.isArray(ov.alerts) ? ov.alerts : (Array.isArray(ov.activeAlerts) ? ov.activeAlerts : []);
      const alerts = rawAlerts.filter(function (a) {
        return a && !a.resolved && matchAllWords((a.title || a.message || '') + ' ' + (a.deviceName || '') + ' ' + (a.schoolName || ''), qNorm);
      }).slice(0, 3);

      return { zones: zones, sites: sites, alerts: alerts };
    }

    function closeOmnibox() {
      box.hidden = true;
      inp.value = '';
      if (document.getElementById('cmisGsearchKbd')) document.getElementById('cmisGsearchKbd').hidden = false;
    }

    function renderCommandMatches() {
      const raw = (inp.value || '').trim();
      const q = stripAccentsLocal(raw);
      const allCmds = getQuickCommands();
      const matched = q
        ? allCmds.filter(function (c) { return matchAllWords(c.title + ' ' + c.sub + ' ' + c.kw, q); }).slice(0, 6)
        : allCmds.slice(0, 8);

      removeNodeSafe(document.getElementById('uxGlobalQuickFilterChips'));
      removeNodeSafe(document.getElementById('uxGlobalMultiSiteMatches'));
      removeNodeSafe(document.getElementById('uxGlobalQuickCommands'));

      if (!q && core.state && core.state.overview && Array.isArray(core.state.overview.devices)) {
        const gDevs = core.state.overview.devices;
        let gOn = 0, gOff = 0, gNew = 0, gNoA11y = 0, gPin = 0, gPend = 0;
        for (let gi = 0; gi < gDevs.length; gi++) {
          const gd = gDevs[gi];
          if (!gd) continue;
          if (gd.online) gOn++; else gOff++;
          if (!gd.branchId) gNew++;
          if (gd.accessibilityEnabled === false) gNoA11y++;
          if (gd.pinLocked) gPin++;
          if (((Number(gd.pendingCheckInCount) || 0) + (Number(gd.offlinePendingCards) || 0) + (Number(gd.offlinePendingCount) || 0)) > 0) gPend++;
        }
        const chipBar = document.createElement('div');
        chipBar.id = 'uxGlobalQuickFilterChips';
        chipBar.className = 'ux-gsearch-filter-chips';
        chipBar.innerHTML =
          '<div class="ux-gsearch-sec">Lọc nhanh TV Box 1 chạm</div>' +
          '<div class="ux-gsearch-chip-row">' +
            '<button type="button" class="filter-chip" data-ux-gchip="ONLINE">Đang chạy (' + core.fmtNumVi(gOn) + ')</button>' +
            '<button type="button" class="filter-chip" data-ux-gchip="OFFLINE">Mất kết nối (' + core.fmtNumVi(gOff) + ')</button>' +
            '<button type="button" class="filter-chip" data-ux-gchip="UNSETUP">Chờ gán trường (' + core.fmtNumVi(gNew) + ')</button>' +
            '<button type="button" class="filter-chip" data-ux-gchip="FACET:NO_PERM">Thiếu Trợ năng (' + core.fmtNumVi(gNoA11y) + ')</button>' +
            '<button type="button" class="filter-chip" data-ux-gchip="FACET:PIN_LOCKED">Đang khóa PIN (' + core.fmtNumVi(gPin) + ')</button>' +
            (gPend > 0 ? ('<button type="button" class="filter-chip" data-ux-gchip="FACET:PENDING_SYNC">Chờ đẩy bù (' + core.fmtNumVi(gPend) + ')</button>') : '') +
          '</div>';
        chipBar.querySelectorAll('[data-ux-gchip]').forEach(function (cb) {
          cb.addEventListener('click', function () {
            const spec = cb.getAttribute('data-ux-gchip') || 'ALL';
            closeOmnibox();
            if (UX.modules.devices && UX.modules.devices.applyQuickPreset) {
              if (spec.indexOf('FACET:') === 0) {
                UX.modules.devices.applyQuickPreset({ health: 'ALL', facet: spec.slice(6), q: '', subView: 'CONSOLE' });
              } else {
                UX.modules.devices.applyQuickPreset({ health: spec, facet: 'ALL', q: '', subView: 'CONSOLE' });
              }
            } else {
              UX.navigate('devices', { devicesSubView: 'CONSOLE' });
            }
          });
        });
        box.innerHTML = '';
        box.appendChild(chipBar);
      }

      const ms = q ? buildMultiSiteMatches(q) : { zones: [], sites: [], alerts: [] };
      const hasMs = ms.zones.length > 0 || ms.sites.length > 0 || ms.alerts.length > 0;

      if (hasMs) {
        const msWrap = document.createElement('div');
        msWrap.id = 'uxGlobalMultiSiteMatches';
        msWrap.className = 'ux-gsearch-cmds';
        let msHtml = '';

        if (ms.zones.length) {
          msHtml += '<div class="ux-gsearch-sec">Vùng quản lý khớp từ khóa (' + ms.zones.length + ')</div>' +
            ms.zones.map(function (z, idx) {
              const st = z.stats || {};
              return '<button type="button" class="cmis-gres-item ux-gsearch-cmd-btn" data-ux-gzone="' + idx + '">' +
                '<span class="tag tag-info" style="font-size:0.68rem;padding:1px 6px;flex-shrink:0">Vùng</span>' +
                '<div style="min-width:0;flex:1">' +
                  '<b style="display:block;font-size:0.81rem">' + core.escHtml(z.name) + '</b>' +
                  '<span class="panel-sub" style="display:block;font-size:0.72rem">' +
                    core.fmtNumVi(st.branches || 0) + ' phân hiệu · Box bật ' + core.fmtNumVi(st.boxOn || 0) + '/' + core.fmtNumVi(st.boxTotal || 0) +
                  '</span>' +
                '</div>' +
              '</button>';
            }).join('');
        }

        if (ms.sites.length) {
          msHtml += '<div class="ux-gsearch-sec">Trường &amp; Điểm / Phân hiệu khớp từ khóa (' + ms.sites.length + ')</div>' +
            ms.sites.map(function (s, idx) {
              const tagCls = s.total === 0 ? 'tag-muted' : (s.on === 0 ? 'tag-err' : (s.on < s.total ? 'tag-warn' : 'tag-ok'));
              const tagLbl = s.total === 0 ? '0 Box' : (s.on + '/' + s.total + ' bật');
              return '<div class="cmis-gres-item ux-gsearch-site-row">' +
                '<button type="button" class="ux-gsearch-site-main" data-ux-gsite="' + idx + '">' +
                  '<span class="tag ' + tagCls + '" style="font-size:0.68rem;padding:1px 6px;flex-shrink:0">' + core.escHtml(tagLbl) + '</span>' +
                  '<div style="min-width:0;flex:1;text-align:left">' +
                    '<b style="display:block;font-size:0.81rem">' + core.escHtml(s.title) + '</b>' +
                    '<span class="panel-sub" style="display:block;font-size:0.72rem">' + core.escHtml(s.area || 'Điểm lắp đặt') + '</span>' +
                  '</div>' +
                '</button>' +
                '<div class="ux-gsearch-site-acts">' +
                  '<button type="button" class="dev-mini-btn" data-ux-gsite-mode="SITES" data-ux-gsite-idx="' + idx + '" title="Xem trên Ma trận Điểm">Điểm</button>' +
                  '<button type="button" class="dev-mini-btn" data-ux-gsite-mode="DOSSIER" data-ux-gsite-idx="' + idx + '" title="Xuất Hồ sơ &amp; Biên bản Nghiệm thu 2D của điểm này">Hồ sơ 2D</button>' +
                  '<button type="button" class="dev-mini-btn" data-ux-gsite-mode="LAN" data-ux-gsite-idx="' + idx + '" title="Mở Sơ đồ mạng LAN của điểm này">LAN</button>' +
                '</div>' +
              '</div>';
            }).join('');
        }

        if (ms.alerts.length) {
          msHtml += '<div class="ux-gsearch-sec">Cảnh báo &amp; Sự cố đang mở (' + ms.alerts.length + ')</div>' +
            ms.alerts.map(function (a, idx) {
              return '<button type="button" class="cmis-gres-item ux-gsearch-cmd-btn" data-ux-galert="' + idx + '">' +
                '<span class="tag tag-err" style="font-size:0.68rem;padding:1px 6px;flex-shrink:0">Sự cố</span>' +
                '<div style="min-width:0;flex:1">' +
                  '<b style="display:block;font-size:0.81rem">' + core.escHtml(a.title || a.message || 'Cảnh báo thiết bị') + '</b>' +
                  '<span class="panel-sub" style="display:block;font-size:0.72rem">' + core.escHtml([a.deviceName, a.schoolName].filter(Boolean).join(' · ')) + '</span>' +
                '</div>' +
              '</button>';
            }).join('');
        }

        msWrap.innerHTML = msHtml;
        if (box.firstChild) box.insertBefore(msWrap, box.firstChild);
        else box.appendChild(msWrap);
        box.hidden = false;

        msWrap.querySelectorAll('[data-ux-gzone]').forEach(function (btn) {
          btn.addEventListener('click', function () {
            const z = ms.zones[Number(btn.getAttribute('data-ux-gzone'))];
            closeOmnibox();
            if (!z) return;
            if (UX.modules.devices && UX.modules.devices.applyQuickPreset) {
              UX.modules.devices.applyQuickPreset({ zone: z.id, subView: 'SITES' });
            } else {
              core.state.fleetZoneFilter = z.id;
              UX.navigate('devices');
            }
          });
        });

        msWrap.querySelectorAll('[data-ux-gsite]').forEach(function (btn) {
          btn.addEventListener('click', function () {
            const s = ms.sites[Number(btn.getAttribute('data-ux-gsite'))];
            closeOmnibox();
            if (!s) return;
            if (UX.modules.devices && UX.modules.devices.applyQuickPreset) {
              UX.modules.devices.applyQuickPreset({
                zone: s.zoneId || '',
                prov: s.provinceId || '',
                ward: s.wardId || '',
                school: s.schoolId || s.schoolGroup || '',
                branch: s.branchId || '',
                subView: 'CONSOLE'
              });
            } else {
              UX.navigate('devices');
            }
          });
        });

        msWrap.querySelectorAll('[data-ux-gsite-mode]').forEach(function (btn) {
          btn.addEventListener('click', function (ev) {
            ev.stopPropagation();
            const s = ms.sites[Number(btn.getAttribute('data-ux-gsite-idx'))];
            const mode = btn.getAttribute('data-ux-gsite-mode');
            closeOmnibox();
            if (!s) return;
            if (mode === 'DOSSIER') {
              if (UX.modules.devices && UX.modules.devices.open2dHandoverDossier) {
                if (s.branchId) {
                  UX.modules.devices.open2dHandoverDossier({ branchId: s.branchId });
                } else {
                  const grpDevs = ((core.state.overview && core.state.overview.devices) || []).filter(function (d) {
                    return d && d.schoolGroup === s.schoolGroup;
                  });
                  UX.modules.devices.open2dHandoverDossier({ devs: grpDevs, title: s.title, area: s.area });
                }
              }
            } else if (mode === 'LAN') {
              Object.assign(UX.monFilter, {
                zone: s.zoneId || '',
                prov: s.provinceId || '',
                ward: s.wardId || '',
                school: s.schoolId || '',
                branch: s.branchId || '',
                q: s.branchId ? '' : (s.schoolGroup || '')
              });
              UX.navigate('topo');
            } else if (UX.modules.devices && UX.modules.devices.applyQuickPreset) {
              UX.modules.devices.applyQuickPreset({
                zone: s.zoneId || '',
                prov: s.provinceId || '',
                ward: s.wardId || '',
                school: s.schoolId || s.schoolGroup || '',
                branch: s.branchId || '',
                subView: 'SITES'
              });
            }
          });
        });

        msWrap.querySelectorAll('[data-ux-galert]').forEach(function (btn) {
          btn.addEventListener('click', function () {
            closeOmnibox();
            UX.navigate('alerts');
          });
        });
      }

      if (!matched.length) return;

      const wrap = document.createElement('div');
      wrap.id = 'uxGlobalQuickCommands';
      wrap.className = 'ux-gsearch-cmds';
      wrap.innerHTML =
        '<div class="ux-gsearch-sec">' + (q ? 'Chức năng khớp từ khóa' : 'Chuyển nhanh phân hệ &amp; thao tác') + '</div>' +
        matched.map(function (c, idx) {
          return '<button type="button" class="cmis-gres-item ux-gsearch-cmd-btn" data-ux-gcmd="' + idx + '">' +
            '<span class="tag tag-info" style="font-size:0.68rem;padding:1px 6px;flex-shrink:0">Mở</span>' +
            '<div style="min-width:0;flex:1">' +
              '<b style="display:block;font-size:0.81rem">' + core.escHtml(c.title) + '</b>' +
              '<span class="panel-sub" style="display:block;font-size:0.72rem">' + core.escHtml(c.sub) + '</span>' +
            '</div>' +
          '</button>';
        }).join('');

      if (!q) {
        const existingChips = document.getElementById('uxGlobalQuickFilterChips');
        box.innerHTML = '';
        if (existingChips) box.appendChild(existingChips);
        box.appendChild(wrap);
        box.hidden = false;
      } else {
        box.appendChild(wrap);
        box.hidden = false;
      }

      wrap.querySelectorAll('[data-ux-gcmd]').forEach(function (btn) {
        btn.addEventListener('click', function () {
          const item = matched[Number(btn.getAttribute('data-ux-gcmd'))];
          closeOmnibox();
          if (item && typeof item.run === 'function') item.run();
        });
      });
    }

    inp.addEventListener('focus', function () {
      if (!(inp.value || '').trim()) renderCommandMatches();
    });
    inp.addEventListener('input', function () {
      renderCommandMatches();
    });
  }

  function hideAllWorkspaceSections() {
    const rawSections = ['overview', 'map', 'wall', 'alerts', 'security', 'fleet', 'batch', 'assign', 'commands', 'units', 'users', 'remote'];
    rawSections.forEach(function (id) {
      const el = document.getElementById('main-tab-' + id);
      if (el) el.hidden = true;
    });
    ['uxMonitoringHeader', 'uxAlertsHeader', 'uxSettingsHeader', 'uxPersonalProfilePane', 'uxUnitsHeader', 'uxZonesPane', 'uxZoneReportPane', 'uxSystemEventsPane'].forEach(function (id) {
      const el = document.getElementById(id);
      if (el) el.hidden = true;
    });
  }

  UX.enforceUnifiedRbac = function (core) {
    const canOp = core.canUserMinRole('operator');
    const canAdm = core.canUserMinRole('admin');

    document.querySelectorAll('[data-ux-pillar]').forEach(function (el) {
      if (!el.hasAttribute('data-min-role')) el.hidden = false;
    });

    document.querySelectorAll('[data-min-role]').forEach(function (el) {
      const req = el.getAttribute('data-min-role');
      el.hidden = !core.canUserMinRole(req);
    });

    const viewerHiddenSelectors = [
      '#tvBoxDetailSection [data-dev-action]',
      '#tvBoxDetailSection [data-quick-domain]',
      '#tvBoxDetailSection #quickRouteGrid button',
      '#tvBoxDetailSection .danger-zone-strip',
      '#tvBoxDetailSection #remoteConfigForm button[type="submit"]',
      '#tvBoxDetailSection #remoteTextForm',
      '#tvBoxDetailSection .dpad',
      '#tvBoxDetailSection [data-rkey]',
      '#tvBoxDetailSection #btnRemoteCheckOta',
      '#tvBoxDetailSection #btnRemoteInstallOta',
      '#chamCongDetailSection #btnCcScanLan',
      '#chamCongDetailSection #btnCcReconnectAll',
      '#chamCongDetailSection #btnCcPushMembers',
      '#chamCongDetailSection #btnCcStart',
      '#chamCongDetailSection [data-cc-sys]',
      '#chamCongDetailSection .danger-zone-strip',
      '#chamCongDetailSection #ccConfigForm button[type="submit"]',
      '#chamCongDetailSection #ccAddTerminalForm',
      '#chamCongDetailSection .dpad',
      '#chamCongDetailSection #ccRemoteTextForm',
      '#chamCongDetailSection #btnCcCheckOta',
      '#chamCongDetailSection #btnCcInstallOta',
      '#btnToggleLiveScreen',
      '#btnCcToggleLiveScreen',
      '#btnWallToggleLivePage',
      '#btnWallStopAllStreams'
    ];
    viewerHiddenSelectors.forEach(function (sel) {
      document.querySelectorAll(sel).forEach(function (el) {
        if (!canOp) {
          el.setAttribute('data-ux-viewer-hidden', '1');
          el.hidden = true;
        } else if (el.getAttribute('data-ux-viewer-hidden') === '1') {
          el.removeAttribute('data-ux-viewer-hidden');
          el.hidden = false;
        }
      });
    });

    let vStrip = document.getElementById('uxViewerReadOnlyBanner');
    const fleetSec = document.getElementById('main-tab-fleet');
    if (fleetSec) {
      if (!vStrip) {
        vStrip = document.createElement('div');
        vStrip.id = 'uxViewerReadOnlyBanner';
        vStrip.className = 'ux-viewer-strip';
        vStrip.textContent = 'Chế độ Chỉ xem (Viewer) — theo dõi trạng thái, sơ đồ cây, cảnh báo và lịch sử kết nối (không gửi lệnh điều khiển hoặc sửa cấu hình).';
        fleetSec.insertBefore(vStrip, fleetSec.firstChild);
      }
      vStrip.hidden = canOp;
    }

    if (!canAdm && UX.activePillar === 'settings' && UX.settingsSubTab !== 'profile') {
      UX.settingsSubTab = 'profile';
    }
    if (UX.modules.settings) UX.modules.settings.syncTabsVisibility();
    if (UX.modules.devices) UX.modules.devices.syncRbac();
    if (UX.modules.bulk) UX.modules.bulk.syncBar();
    syncSidebarCountsAndActiveState(core);
  };

  UX.navigate = function (rawRoute, opts) {
    const core = window.__CMIS_CORE__;
    if (!core) return;
    const o = opts || {};
    const mapped = LEGACY_TO_PILLAR[rawRoute] || { pillar: 'overview', navRoute: 'overview' };
    const targetPillar = mapped.pillar;

    const canOp = core.canUserMinRole('operator');
    const canAdm = core.canUserMinRole('admin');
    if (mapped.devicesSubView === 'ASSIGN' && !canOp) {
      core.toast('Tài khoản Chỉ xem (Viewer) không có quyền gán TV Box.', true);
      UX.devicesSubView = 'CONSOLE';
    } else if (mapped.devicesSubView) {
      UX.devicesSubView = mapped.devicesSubView;
    } else if ((rawRoute === 'devices' || rawRoute === 'fleet') && !o.devicesSubView && UX.devicesSubView === 'ASSIGN') {
      UX.devicesSubView = 'CONSOLE';
    }
    if (o.devicesSubView) {
      UX.devicesSubView = (o.devicesSubView === 'ASSIGN' && !canOp) ? 'CONSOLE' : o.devicesSubView;
    }

    if (mapped.monitoringView) UX.monitoringView = mapped.monitoringView;
    else if (rawRoute === 'monitoring' && !o.monitoringView && UX.monitoringView === 'wall') UX.monitoringView = 'geo';
    if (o.monitoringView) UX.monitoringView = o.monitoringView;

    if (mapped.unitsSubView) UX.unitsSubView = mapped.unitsSubView;
    else if (rawRoute === 'units' && !o.unitsSubView) UX.unitsSubView = 'tree';
    if (o.unitsSubView) UX.unitsSubView = o.unitsSubView;

    if (mapped.alertsSubTab) UX.alertsSubTab = mapped.alertsSubTab;
    if (o.alertsSubTab) UX.alertsSubTab = o.alertsSubTab;

    if (mapped.settingsSubTab) {
      if (mapped.settingsSubTab !== 'profile' && !canAdm) {
        core.toast('Chỉ Quản trị viên (Admin) được mở phân mục này. Đang mở Tài khoản của tôi.', true);
        UX.settingsSubTab = 'profile';
      } else {
        UX.settingsSubTab = mapped.settingsSubTab;
      }
    } else if (targetPillar === 'settings') {
      if (!canAdm) UX.settingsSubTab = 'profile';
      else if (rawRoute === 'settings' && !o.settingsSubTab && UX.settingsSubTab === 'users') UX.settingsSubTab = 'system';
      else if (!['profile', 'system', 'users', 'security'].includes(UX.settingsSubTab)) UX.settingsSubTab = 'system';
    }
    if (o.settingsSubTab) {
      UX.settingsSubTab = (o.settingsSubTab !== 'profile' && !canAdm) ? 'profile' : o.settingsSubTab;
    }

    if (targetPillar !== 'devices' && core.state.liveScreenActive) {
      core.stopSelectedLiveScreen(false);
    }
    if (targetPillar !== 'monitoring' && (core.state.wallLiveStreamActive || core.state.wallManualLiveIds.size > 0)) {
      core.stopAllWallLiveStreams(false);
    }

    UX.activePillar = targetPillar;
    UX.activeNavRoute = mapped.navRoute || targetPillar;
    document.documentElement.setAttribute('data-ux-pillar', targetPillar);
    document.documentElement.setAttribute('data-ux-route', UX.activeNavRoute);
    core.toggleMobileSidebar(false);
    hideAllWorkspaceSections();
    syncSidebarCountsAndActiveState(core);

    if (targetPillar === 'overview') {
      core.state.mainTab = 'overview';
      const sec = document.getElementById('main-tab-overview');
      if (sec) sec.hidden = false;
      if (UX.modules.settings && UX.modules.settings.onRenderAll) UX.modules.settings.onRenderAll();
      renderTelecomNocOverview(core, true);
    } else if (targetPillar === 'devices') {
      if (UX.modules.devices) UX.modules.devices.activate(UX.devicesSubView, o);
    } else if (targetPillar === 'units') {
      core.state.mainTab = 'units';
      if (UX.modules.regions && UX.modules.regions.activate) {
        UX.modules.regions.activate(UX.unitsSubView);
      } else {
        const sec = document.getElementById('main-tab-units');
        if (sec) sec.hidden = false;
        core.renderCmisUnitsTab();
      }
    } else if (targetPillar === 'monitoring') {
      if (UX.modules.monitoring) UX.modules.monitoring.activate(UX.monitoringView);
    } else if (targetPillar === 'alerts') {
      if (UX.modules.alerts) UX.modules.alerts.activate(UX.alertsSubTab);
    } else if (targetPillar === 'settings') {
      if (UX.modules.settings) UX.modules.settings.activate(UX.settingsSubTab);
    }

    if (UX.modules.guide && UX.modules.guide.onNavigate) UX.modules.guide.onNavigate();
    syncSidebarCountsAndActiveState(core);
    UX.enforceUnifiedRbac(core);
    if (UX.motion && UX.motion.onRouteChanged) UX.motion.onRouteChanged(targetPillar);
  };

  // ==================== HIỆU ỨNG CHUYỂN TRANG GỌN NHẸ (M3 MOTION) ====================
  const motionEngine = (UX.motion = {
    isReducedMotion: function () {
      try {
        if (document.documentElement && document.documentElement.getAttribute('data-motion') === 'reduced') return true;
        return Boolean(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
      } catch (_) {
        return false;
      }
    },
    ensureProgressBar: function () {
      if (typeof document === 'undefined' || !document.body || typeof document.createElement !== 'function') return null;
      let bar = document.getElementById('uxTopRouteProgress');
      if (!bar) {
        bar = document.createElement('div');
        bar.id = 'uxTopRouteProgress';
        bar.setAttribute('aria-hidden', 'true');
        document.body.appendChild(bar);
      }
      return bar;
    },
    triggerRouteProgress: function () {
      if (motionEngine.isReducedMotion()) return;
      const bar = motionEngine.ensureProgressBar();
      if (!bar || !bar.classList) return;
      bar.classList.remove('is-running');
      void bar.offsetWidth;
      bar.classList.add('is-running');
      clearTimeout(bar._uxProgTimer);
      bar._uxProgTimer = setTimeout(function () {
        if (bar && bar.classList) bar.classList.remove('is-running');
      }, 360);
    },
    stampStaggerAndReveal: function (targetPillar) {
      if (motionEngine.isReducedMotion()) return;
      const mapId = {
        overview: 'main-tab-overview',
        devices: 'main-tab-fleet',
        units: 'main-tab-units',
        monitoring: 'main-tab-map',
        alerts: 'main-tab-alerts',
        settings: 'main-tab-remote'
      }[targetPillar || UX.activePillar];
      const el = mapId ? document.getElementById(mapId) : null;
      if (el && el.classList) el.classList.add('is-pane-entering');
    },
    onRouteChanged: function (targetPillar) {
      motionEngine.triggerRouteProgress();
      motionEngine.stampStaggerAndReveal(targetPillar);
    },
    tweenKpiNumbers: function () {},
    spawnPointerRipple: function () {},
    spawnTvTapRadar: function () {},
    previewStudioMotion: function () {
      motionEngine.triggerRouteProgress();
    },
    bindInteractions: function () {
      if (typeof document === 'undefined' || document.__cmisMotionBound) return;
      document.__cmisMotionBound = true;
      motionEngine.ensureProgressBar();
    }
  });

  function setupEnterpriseDropdowns() {
    if (document.__cmisDropBound) return;
    document.__cmisDropBound = true;

    document.addEventListener('click', function (ev) {
      const target = ev && ev.target;
      if (!target || typeof document.querySelectorAll !== 'function') return;
      const openDrops = document.querySelectorAll('details.ux-drop[open]');
      if (!openDrops || !openDrops.length) return;
      for (let i = 0; i < openDrops.length; i++) {
        const d = openDrops[i];
        const inside = d === target || (typeof d.contains === 'function' && d.contains(target));
        if (!inside) {
          d.open = false;
          if (d.removeAttribute) d.removeAttribute('open');
        } else {
          const menu = d.querySelector ? d.querySelector('.ux-drop-menu') : null;
          const isMenuClick = menu && (menu === target || (typeof menu.contains === 'function' && menu.contains(target)));
          const tag = String(target.tagName || '').toUpperCase();
          if (isMenuClick && (tag === 'BUTTON' || tag === 'A') && !(target.getAttribute && target.getAttribute('data-keep-drop') === '1')) {
            setTimeout(function () {
              d.open = false;
              if (d.removeAttribute) d.removeAttribute('open');
            }, 0);
          }
        }
      }
    });

    document.addEventListener('keydown', function (ev) {
      if (ev && ev.key === 'Escape' && typeof document.querySelectorAll === 'function') {
        const openDrops = document.querySelectorAll('details.ux-drop[open]');
        for (let i = 0; i < openDrops.length; i++) {
          openDrops[i].open = false;
          if (openDrops[i].removeAttribute) openDrops[i].removeAttribute('open');
        }
      }
    });
  }

  UX.bootstrap = function () {
    const core = window.__CMIS_CORE__;
    if (!core || UX.ready) return;
    UX.ready = true;

    setupEnterpriseDropdowns();
    motionEngine.bindInteractions();
    buildFullTelecomSidebarNavigation(core);
    setupGlobalQuickCommands(core);

    core.setSwitchMainTabDelegate(function (tabName, opts) {
      UX.navigate(tabName, opts);
    });

    if (UX.modules.devices && UX.modules.devices.init) UX.modules.devices.init(core);
    if (UX.modules.bulk && UX.modules.bulk.init) UX.modules.bulk.init(core);
    if (UX.modules.monitoring && UX.modules.monitoring.init) UX.modules.monitoring.init(core);
    if (UX.modules.alerts && UX.modules.alerts.init) UX.modules.alerts.init(core);
    if (UX.modules.settings && UX.modules.settings.init) UX.modules.settings.init(core);
    if (UX.modules.guide && UX.modules.guide.init) UX.modules.guide.init(core);
    if (UX.modules.regions && UX.modules.regions.init) UX.modules.regions.init(core);

    core.hooks.onAfterApplyRbac.push(function () {
      UX.enforceUnifiedRbac(core);
    });
    core.hooks.onAfterRenderAll.push(function () {
      if (UX.modules.devices && UX.modules.devices.onRenderAll) UX.modules.devices.onRenderAll();
      if (UX.modules.bulk && UX.modules.bulk.onRenderAll) UX.modules.bulk.onRenderAll();
      if (UX.modules.monitoring && UX.modules.monitoring.onRenderAll) UX.modules.monitoring.onRenderAll();
      if (UX.modules.alerts && UX.modules.alerts.onRenderAll) UX.modules.alerts.onRenderAll();
      if (UX.modules.settings && UX.modules.settings.onRenderAll) UX.modules.settings.onRenderAll();
      if (UX.modules.guide && UX.modules.guide.onRenderAll) UX.modules.guide.onRenderAll();
      if (UX.modules.regions && UX.modules.regions.onRenderAll) UX.modules.regions.onRenderAll();
      renderTelecomNocOverview(core, false);
      syncSidebarCountsAndActiveState(core);
      UX.enforceUnifiedRbac(core);
    });
    core.hooks.onAfterSelectDevice.push(function (dev) {
      if (UX.modules.devices && UX.modules.devices.onDeviceSelected) UX.modules.devices.onDeviceSelected(dev);
      UX.enforceUnifiedRbac(core);
    });

    UX.enforceUnifiedRbac(core);
    const appEl = document.getElementById('appView');
    if (appEl && !appEl.hidden) {
      UX.navigate(core.state.mainTab || 'overview');
    }
  };

  UX.registerModule = function (name, mod) {
    UX.modules[name] = mod;
    if (UX.ready && window.__CMIS_CORE__ && mod && typeof mod.init === 'function' && !mod.__uxInited) {
      mod.__uxInited = true;
      mod.init(window.__CMIS_CORE__);
    }
  };

  UX.openPairBoxModal = function () { openPairBoxModal(window.__CMIS_CORE__); };
  UX.triggerFleetCsvExport = function () { triggerFleetCsvExport(window.__CMIS_CORE__); };
  UX.openLiveTvLightbox = function (devId) { openLiveTvLightboxModal(window.__CMIS_CORE__, devId); };
  UX.openConnectionHistory = function (devOrId) { return openConnectionHistoryModal(window.__CMIS_CORE__, devOrId); };
  UX.triggerDirectApkOta = function (dev, btn) { return triggerDirectRemoteApkUpdate(window.__CMIS_CORE__, dev, btn); };
  UX.runFleetAutoHeal = function (scope, btn) { return runFleetAutoHeal(window.__CMIS_CORE__, scope, btn); };

  window.addEventListener('cmis-core-ready', function () {
    if (window.__CMIS_CORE__) UX.bootstrap();
  });
  document.addEventListener('DOMContentLoaded', function () {
    if (window.__CMIS_CORE__) UX.bootstrap();
  });
})();
