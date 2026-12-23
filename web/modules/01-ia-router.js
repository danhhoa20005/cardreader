/* ============================================================================
 * MODULE 1: IA ROUTER — 6-Pillar Navigation, Legacy Aliases, Unified RBAC & Rollback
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
    version: '4.1.0',
    activePillar: 'overview',
    devicesSubView: 'CONSOLE',    // CONSOLE | TABLE | ASSIGN
    deviceDetailTab: 'control',   // control | localhost | config | history
    monitoringView: 'geo',        // geo | lan | wall
    monitoringLanSub: 'topo',     // topo | matrix | arch
    alertsSubTab: 'diagnostics',  // diagnostics | commands
    settingsSubTab: 'profile',    // profile | system | users | security
    unitsSubView: 'zones',        // zones | tree | report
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

  const PILLARS = [
    { id: 'overview',   label: 'Tổng quan',  mobileLabel: 'Tổng quan', minRole: 'viewer' },
    { id: 'devices',    label: 'Thiết bị',   mobileLabel: 'Thiết bị',  minRole: 'viewer', badgeId: 'uxNavBadgeDevices' },
    { id: 'units',      label: 'Khu vực & Đơn vị', mobileLabel: 'Khu vực', minRole: 'viewer' },
    { id: 'monitoring', label: 'Giám sát',   mobileLabel: 'Giám sát',  minRole: 'viewer' },
    { id: 'alerts',     label: 'Cảnh báo',   mobileLabel: 'Cảnh báo',  minRole: 'viewer', badgeId: 'uxNavBadgeAlerts' },
    { id: 'settings',   label: 'Cài đặt',    mobileLabel: 'Cài đặt',   minRole: 'viewer' }
  ];

  // Ánh xạ 100% route cũ -> (Pillar mới, sub-mode tương ứng) để 0 có liên kết chết
  const LEGACY_TO_PILLAR = {
    overview:   { pillar: 'overview' },
    devices:    { pillar: 'devices' },
    fleet:      { pillar: 'devices' },
    assign:     { pillar: 'devices', devicesSubView: 'ASSIGN' },
    batch:      { pillar: 'devices', devicesSubView: 'TABLE', openBulkHint: true },
    units:      { pillar: 'units' },
    unitsTree:  { pillar: 'units', unitsSubView: 'tree' },
    zones:      { pillar: 'units', unitsSubView: 'zones' },
    zoneReport: { pillar: 'units', unitsSubView: 'report' },
    monitoring: { pillar: 'monitoring' },
    map:        { pillar: 'monitoring', monitoringView: 'geo' },
    topo:       { pillar: 'monitoring', monitoringView: 'lan' },
    wall:       { pillar: 'monitoring', monitoringView: 'wall' },
    alerts:     { pillar: 'alerts', alertsSubTab: 'diagnostics' },
    commands:   { pillar: 'alerts', alertsSubTab: 'commands' },
    settings:   { pillar: 'settings' },
    profile:    { pillar: 'settings', settingsSubTab: 'profile' },
    remote:     { pillar: 'settings', settingsSubTab: 'system' },
    users:      { pillar: 'settings', settingsSubTab: 'users' },
    security:   { pillar: 'settings', settingsSubTab: 'security' }
  };

  function buildSixPillarNavigation(core) {
    const sideNav = document.querySelector('#cmisSidebar nav');
    if (sideNav) {
      sideNav.innerHTML =
        '<div class="cmis-nav-sec">ĐIỀU HƯỚNG CHÍNH</div>' +
        PILLARS.map(function (p, idx) {
          const badgeHtml = p.badgeId === 'uxNavBadgeAlerts'
            ? '<span id="navBadgeAlerts" class="cmis-badge" hidden>0</span>'
            : (p.badgeId === 'uxNavBadgeDevices'
                ? '<span id="navBadgePending" class="cmis-badge is-blue" hidden>0</span>'
                : '');
          return '<button type="button" class="cmis-nav-btn' + (idx === 0 ? ' is-active' : '') + '" data-ux-pillar="' + p.id + '" data-main-tab="' + p.id + '"' + (idx === 0 ? ' aria-current="page"' : '') + '>' +
            '<span>' + (idx + 1) + '. ' + p.label + '</span>' +
            badgeHtml +
          '</button>';
        }).join('');

      sideNav.querySelectorAll('[data-ux-pillar]').forEach(function (btn) {
        btn.addEventListener('click', function () {
          const pId = btn.getAttribute('data-ux-pillar');
          if (pId === 'devices' && UX.devicesSubView === 'ASSIGN') {
            UX.devicesSubView = 'CONSOLE';
          }
          UX.navigate(pId, { fromNav: true });
        });
      });
    }

    const botNav = document.getElementById('cmisBottomNav');
    if (botNav) {
      botNav.innerHTML = PILLARS.map(function (p, idx) {
        const dot = p.id === 'alerts' ? '<span id="botNavAlertBadge" class="cmis-bnav-dot" hidden>0</span>' : '';
        return '<button type="button" class="cmis-bnav-btn' + (idx === 0 ? ' is-active' : '') + '" data-ux-pillar="' + p.id + '" data-main-tab="' + p.id + '"' + (idx === 0 ? ' aria-current="page"' : '') + '>' +
          '<span>' + p.mobileLabel + '</span>' + dot +
        '</button>';
      }).join('') +
      '<button id="btnBottomOpenMenu" type="button" class="cmis-bnav-btn" aria-label="Mở menu" hidden><span>Menu</span></button>';

      botNav.querySelectorAll('[data-ux-pillar]').forEach(function (btn) {
        btn.addEventListener('click', function () {
          UX.navigate(btn.getAttribute('data-ux-pillar'), { fromNav: true });
        });
      });
    }

    // Gỡ bỏ nút cũ mở dropdown bảo mật tách rời -> trỏ thẳng sang 6. Cài đặt -> Tài khoản của tôi
    const dropSecBtn = document.getElementById('btnMenuPersonalSec');
    if (dropSecBtn) {
      dropSecBtn.onclick = function () {
        if (document.getElementById('cmisUserDropdown')) document.getElementById('cmisUserDropdown').hidden = true;
        UX.navigate('profile');
      };
    }
    const dropUsersBtn = document.getElementById('btnMenuUsers');
    if (dropUsersBtn) {
      dropUsersBtn.onclick = function () {
        if (document.getElementById('cmisUserDropdown')) document.getElementById('cmisUserDropdown').hidden = true;
        UX.navigate('users');
      };
    }
    const dropSysBtn = document.getElementById('btnMenuSettings');
    if (dropSysBtn) {
      dropSysBtn.onclick = function () {
        if (document.getElementById('cmisUserDropdown')) document.getElementById('cmisUserDropdown').hidden = true;
        UX.navigate('remote');
      };
    }
  }

  function hideAllWorkspaceSections() {
    const rawSections = ['overview', 'map', 'wall', 'alerts', 'security', 'fleet', 'batch', 'assign', 'commands', 'units', 'users', 'remote'];
    rawSections.forEach(function (id) {
      const el = document.getElementById('main-tab-' + id);
      if (el) el.hidden = true;
    });
    ['uxMonitoringHeader', 'uxAlertsHeader', 'uxSettingsHeader', 'uxPersonalProfilePane', 'uxUnitsHeader', 'uxZonesPane', 'uxZoneReportPane'].forEach(function (id) {
      const el = document.getElementById(id);
      if (el) el.hidden = true;
    });
  }

  function syncPillarActiveButtons(pillar) {
    document.querySelectorAll('[data-ux-pillar]').forEach(function (btn) {
      const isAct = btn.getAttribute('data-ux-pillar') === pillar;
      btn.classList.toggle('is-active', isAct);
      if (isAct) btn.setAttribute('aria-current', 'page');
      else btn.removeAttribute('aria-current');
    });
  }

  UX.enforceUnifiedRbac = function (core) {
    const canOp = core.canUserMinRole('operator');
    const canAdm = core.canUserMinRole('admin');

    // Cho phép Viewer mở toàn bộ 6 mục (ở chế độ Chỉ xem với quyền chuẩn)
    document.querySelectorAll('[data-ux-pillar]').forEach(function (el) {
      el.hidden = false;
    });

    // Áp dụng chặt data-min-role cho mọi nút thao tác / tạo / sửa / xóa trên trang
    document.querySelectorAll('[data-min-role]').forEach(function (el) {
      if (el.hasAttribute('data-ux-pillar')) return;
      const req = el.getAttribute('data-min-role');
      el.hidden = !core.canUserMinRole(req);
    });

    // Chặn nút mutation trên thanh công cụ Chi tiết Box đối với Viewer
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

    // Thông báo chế độ Chỉ xem cho Viewer trên màn Thiết bị
    let vStrip = document.getElementById('uxViewerReadOnlyBanner');
    const fleetSec = document.getElementById('main-tab-fleet');
    if (fleetSec) {
      if (!vStrip) {
        vStrip = document.createElement('div');
        vStrip.id = 'uxViewerReadOnlyBanner';
        vStrip.className = 'ux-viewer-strip';
        vStrip.textContent = 'Bạn đang đăng nhập bằng tài khoản Chỉ xem (Viewer) — có thể theo dõi trạng thái, sơ đồ, cảnh báo và lịch sử, nhưng không thể gửi lệnh điều khiển hay thay đổi cấu hình.';
        fleetSec.insertBefore(vStrip, fleetSec.firstChild);
      }
      vStrip.hidden = canOp;
    }

    // Nếu không phải Admin mà đang đứng ở tab Cài đặt Admin -> tự đưa về Tài khoản của tôi
    if (!canAdm && UX.activePillar === 'settings' && UX.settingsSubTab !== 'profile') {
      UX.settingsSubTab = 'profile';
    }
    if (UX.modules.settings) UX.modules.settings.syncTabsVisibility();
    if (UX.modules.devices) UX.modules.devices.syncRbac();
    if (UX.modules.bulk) UX.modules.bulk.syncBar();
  };

  UX.navigate = function (rawRoute, opts) {
    const core = window.__CMIS_CORE__;
    if (!core) return;
    const o = opts || {};
    const mapped = LEGACY_TO_PILLAR[rawRoute] || { pillar: 'overview' };
    const targetPillar = mapped.pillar;

    // Kiểm soát RBAC chặt tại điểm điều hướng
    const canOp = core.canUserMinRole('operator');
    const canAdm = core.canUserMinRole('admin');
    if (mapped.devicesSubView === 'ASSIGN' && !canOp) {
      core.toast('Tài khoản Chỉ xem (Viewer) không có quyền gán TV Box.', true);
      UX.devicesSubView = 'CONSOLE';
    } else if (mapped.devicesSubView) {
      UX.devicesSubView = mapped.devicesSubView;
    }
    if (o.devicesSubView) {
      UX.devicesSubView = (o.devicesSubView === 'ASSIGN' && !canOp) ? 'CONSOLE' : o.devicesSubView;
    }

    if (mapped.monitoringView) UX.monitoringView = mapped.monitoringView;
    if (o.monitoringView) UX.monitoringView = o.monitoringView;

    if (mapped.unitsSubView) UX.unitsSubView = mapped.unitsSubView;
    else if (rawRoute === 'units' && !o.fromNav && !o.unitsSubView) UX.unitsSubView = 'tree';
    if (o.unitsSubView) UX.unitsSubView = o.unitsSubView;

    if (mapped.alertsSubTab) UX.alertsSubTab = mapped.alertsSubTab;
    if (o.alertsSubTab) UX.alertsSubTab = o.alertsSubTab;

    if (mapped.settingsSubTab) {
      if (mapped.settingsSubTab !== 'profile' && !canAdm) {
        core.toast('Chỉ Quản trị viên (Admin) được mở phân mục cài đặt hệ thống này. Đang mở Tài khoản của tôi.', true);
        UX.settingsSubTab = 'profile';
      } else {
        UX.settingsSubTab = mapped.settingsSubTab;
      }
    } else if (targetPillar === 'settings') {
      if (!canAdm) UX.settingsSubTab = 'profile';
      else if (!['profile', 'system', 'users', 'security'].includes(UX.settingsSubTab)) UX.settingsSubTab = 'system';
    }
    if (o.settingsSubTab) {
      UX.settingsSubTab = (o.settingsSubTab !== 'profile' && !canAdm) ? 'profile' : o.settingsSubTab;
    }

    // Dừng luồng màn hình trực tiếp khi rời không gian tương ứng để tiết kiệm CPU/băng thông
    if (targetPillar !== 'devices' && core.state.liveScreenActive) {
      core.stopSelectedLiveScreen(false);
    }
    if (targetPillar !== 'monitoring' && (core.state.wallLiveStreamActive || core.state.wallManualLiveIds.size > 0)) {
      core.stopAllWallLiveStreams(false);
    }

    UX.activePillar = targetPillar;
    core.toggleMobileSidebar(false);
    hideAllWorkspaceSections();
    syncPillarActiveButtons(targetPillar);

    if (targetPillar === 'overview') {
      core.state.mainTab = 'overview';
      const sec = document.getElementById('main-tab-overview');
      if (sec) sec.hidden = false;
      core.state.renderSigs['cmisOverviewTab'] = '';
      core.renderCmisOverviewTab();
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

    if (mapped.openBulkHint && canOp) {
      core.toast('Tích chọn trực tiếp các TV Box trên danh sách để hiện Thanh Điều khiển hàng loạt.');
    }
    UX.enforceUnifiedRbac(core);
  };

  UX.bootstrap = function () {
    const core = window.__CMIS_CORE__;
    if (!core || UX.ready) return;
    UX.ready = true;

    buildSixPillarNavigation(core);

    // Chuyển mọi lời gọi switchMainTab(...) trong lõi sang router 6 mục mới
    core.setSwitchMainTabDelegate(function (tabName, opts) {
      UX.navigate(tabName, opts);
    });

    // Khởi tạo 5 module chức năng theo đúng thứ tự
    if (UX.modules.devices && UX.modules.devices.init) UX.modules.devices.init(core);
    if (UX.modules.bulk && UX.modules.bulk.init) UX.modules.bulk.init(core);
    if (UX.modules.monitoring && UX.modules.monitoring.init) UX.modules.monitoring.init(core);
    if (UX.modules.alerts && UX.modules.alerts.init) UX.modules.alerts.init(core);
    if (UX.modules.settings && UX.modules.settings.init) UX.modules.settings.init(core);
    if (UX.modules.guide && UX.modules.guide.init) UX.modules.guide.init(core);
    if (UX.modules.regions && UX.modules.regions.init) UX.modules.regions.init(core);

    // Đăng ký hook phản ứng đồng bộ sau mỗi chu kỳ render/overview/RBAC
    core.hooks.onAfterApplyRbac.push(function () {
      UX.enforceUnifiedRbac(core);
    });
    core.hooks.onAfterRenderAll.push(function () {
      if (UX.modules.devices && UX.modules.devices.onRenderAll) UX.modules.devices.onRenderAll();
      if (UX.modules.bulk && UX.modules.bulk.onRenderAll) UX.modules.bulk.onRenderAll();
      if (UX.modules.monitoring && UX.modules.monitoring.onRenderAll) UX.modules.monitoring.onRenderAll();
      if (UX.modules.alerts && UX.modules.alerts.onRenderAll) UX.modules.alerts.onRenderAll();
      if (UX.modules.guide && UX.modules.guide.onRenderAll) UX.modules.guide.onRenderAll();
      if (UX.modules.regions && UX.modules.regions.onRenderAll) UX.modules.regions.onRenderAll();
      UX.enforceUnifiedRbac(core);
    });
    core.hooks.onAfterSelectDevice.push(function (dev) {
      if (UX.modules.devices && UX.modules.devices.onDeviceSelected) UX.modules.devices.onDeviceSelected(dev);
      UX.enforceUnifiedRbac(core);
    });

    // Đồng bộ lần đầu (bao gồm trường hợp /api/auth/me đã xong trước khi cmis-ux.js defer nạp xong)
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

  window.addEventListener('cmis-core-ready', function () {
    if (window.__CMIS_CORE__) UX.bootstrap();
  });
  document.addEventListener('DOMContentLoaded', function () {
    if (window.__CMIS_CORE__) UX.bootstrap();
  });
})();
