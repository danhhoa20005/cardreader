/* ============================================================================
 * MODULE 1: IA ROUTER — 6-Pillar Navigation, Contextual Sub-Menu, Command Search,
 *                       Overview Live Fleet Control Deck, Unified RBAC & Rollback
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
    version: '5.8.9',
    activePillar: 'overview',
    devicesSubView: 'CONSOLE',    // CONSOLE | SITES | TABLE | ASSIGN
    deviceDetailTab: 'control',   // control | localhost | config | history
    monitoringView: 'geo',        // geo | lan | wall
    monitoringLanSub: 'topo',     // topo | matrix | arch
    alertsSubTab: 'diagnostics',  // diagnostics | commands | events
    settingsSubTab: 'profile',    // profile | system | users | security
    unitsSubView: 'zones',        // zones | tree | report
    ovAppFilter: 'ALL',           // ALL | TV_BOX | PALUZZ_BOX
    ovDeckFilter: 'ALL',          // ALL | UNSETUP | SETUP_DONE | ONLINE | OFFLINE | MAINT
    ovDeckViewMode: (function () {
      try {
        const m = localStorage.getItem('cmis_ov_deck_view');
        if (m === 'cards' || m === 'table') return m;
      } catch (_) {}
      return 'cards';
    })(),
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

  const PILLARS = [
    { id: 'overview',   label: 'Tổng quan',        mobileLabel: 'Tổng quan', minRole: 'viewer' },
    { id: 'devices',    label: 'Thiết bị',         mobileLabel: 'Thiết bị',  minRole: 'viewer', badgeId: 'uxNavBadgeDevices' },
    { id: 'units',      label: 'Khu vực & Đơn vị', mobileLabel: 'Khu vực',   minRole: 'viewer', badgeId: 'uxNavBadgeUnits' },
    { id: 'monitoring', label: 'Giám sát',         mobileLabel: 'Giám sát',  minRole: 'viewer' },
    { id: 'alerts',     label: 'Cảnh báo',         mobileLabel: 'Cảnh báo',  minRole: 'viewer', badgeId: 'uxNavBadgeAlerts' },
    { id: 'settings',   label: 'Cài đặt',          mobileLabel: 'Cài đặt',   minRole: 'viewer' }
  ];

  // Ánh xạ 100% route cũ -> (Pillar mới, sub-mode tương ứng) để 0 có liên kết chết
  const LEGACY_TO_PILLAR = {
    overview:   { pillar: 'overview' },
    devices:    { pillar: 'devices' },
    fleet:      { pillar: 'devices' },
    sites:      { pillar: 'devices', devicesSubView: 'SITES' },
    sitesMatrix:{ pillar: 'devices', devicesSubView: 'SITES' },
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
    events:     { pillar: 'alerts', alertsSubTab: 'events' },
    settings:   { pillar: 'settings' },
    profile:    { pillar: 'settings', settingsSubTab: 'profile' },
    remote:     { pillar: 'settings', settingsSubTab: 'system' },
    users:      { pillar: 'settings', settingsSubTab: 'users' },
    security:   { pillar: 'settings', settingsSubTab: 'security' }
  };

  function removeNodeSafe(el) {
    if (!el) return;
    if (typeof el.remove === 'function') el.remove();
    else if (el.parentNode && typeof el.parentNode.removeChild === 'function') el.parentNode.removeChild(el);
  }

  function stripAccentsLocal(s) {
    return String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D').toLowerCase();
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
    if (btn && typeof btn.click === 'function') {
      btn.click();
    } else if (core) {
      core.toast('Đang chuẩn bị tệp CSV danh sách TV Box...');
    }
  }

  async function runFleetAutoHeal(core, scope, triggerBtn) {
    if (!core || !core.canUserMinRole('operator')) return;
    if (triggerBtn) triggerBtn.disabled = true;
    const res = await core.api('POST', '/api/admin/diagnostics/auto-heal', { scope: scope || 'all' });
    if (triggerBtn) triggerBtn.disabled = false;
    if (res) {
      core.toast(res.message || 'Đã kích hoạt tự khắc phục sự cố từ xa.', res.ok === false);
      await core.refreshOverview();
      renderOverviewCommandDeck(core, true);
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
    const stamp = Date.now();

    core.openCmisModal(
      '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:10px">' +
        '<div style="display:flex;align-items:center;gap:7px;flex-wrap:wrap">' +
          '<span class="id-pill">ID ' + esc(sid) + '</span>' +
          '<span class="sw-pill ' + (isPz ? 'sw-bio' : 'sw-card') + '">' + (isPz ? 'PM Chấm công' : 'PM Quẹt thẻ') + '</span>' +
          '<h2 class="panel-title" style="font-size:1.03rem;margin:0">' + esc(d.name || d.deviceName || 'Màn hình TV Box') + '</h2>' +
        '</div>' +
        (d.online ? core.cmisStatusTag('ok', 'Đang trực tuyến') : core.cmisStatusTag('down', 'Mất tín hiệu')) +
      '</div>' +
      '<div class="ux-tv-lightbox-frame" id="uxTvLightboxFrame">' +
        (d.online || d.hasScreenshot
          ? ('<img id="uxTvLightboxImg" alt="Ảnh chụp màn hình TV Box" src="/api/devices/' + encodeURIComponent(devKey) + '/screenshot?t=' + stamp + '">')
          : '<div class="panel-sub" style="color:#cbd5e1;padding:20px;text-align:center">TV Box hiện đang mất tín hiệu và chưa có ảnh chụp lưu tạm.</div>') +
      '</div>' +
      '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-top:12px">' +
        '<div style="display:flex;gap:6px;flex-wrap:wrap">' +
          (d.online ? '<button type="button" class="btn btn-sm btn-primary" id="btnUxTvLbCapture">Chụp ảnh mới ngay</button>' : '') +
          (canOp && d.online && d.wsConnected ? '<button type="button" class="btn btn-sm btn-secondary" id="btnUxTvLbLocalhost">Mở Giao diện 1:1</button>' : '') +
          '<button type="button" class="btn btn-sm btn-outline" id="btnUxTvLbControl">Mở Điều khiển đầy đủ</button>' +
        '</div>' +
        '<button type="button" class="btn btn-sm btn-outline" id="btnUxTvLbClose">Đóng</button>' +
      '</div>',
      680
    );

    if (d.online) {
      core.api('POST', '/api/admin/devices/' + encodeURIComponent(d.deviceId) + '/watch', { singleShot: true }).then(function () {
        setTimeout(function () {
          const img = document.getElementById('uxTvLightboxImg');
          if (img) img.src = '/api/devices/' + encodeURIComponent(devKey) + '/screenshot?t=' + Date.now();
        }, 700);
      }).catch(function () {});
    }

    const capBtn = document.getElementById('btnUxTvLbCapture');
    if (capBtn) {
      capBtn.onclick = async function () {
        capBtn.disabled = true;
        await core.api('POST', '/api/admin/devices/' + encodeURIComponent(d.deviceId) + '/watch', { singleShot: true });
        setTimeout(function () {
          const img = document.getElementById('uxTvLightboxImg');
          if (img) img.src = '/api/devices/' + encodeURIComponent(devKey) + '/screenshot?t=' + Date.now();
          capBtn.disabled = false;
          core.toast('Đã chụp làm mới ảnh màn hình TV Box.');
        }, 750);
      };
    }
    const lhBtn = document.getElementById('btnUxTvLbLocalhost');
    if (lhBtn) {
      lhBtn.onclick = function () {
        core.closeCmisModal();
        UX.deviceDetailTab = 'localhost';
        core.jumpToFleetDevice(d.deviceId);
        if (UX.modules.devices && UX.modules.devices.setDetailTab) UX.modules.devices.setDetailTab('localhost');
      };
    }
    const ctlBtn = document.getElementById('btnUxTvLbControl');
    if (ctlBtn) {
      ctlBtn.onclick = function () {
        core.closeCmisModal();
        UX.deviceDetailTab = 'control';
        core.jumpToFleetDevice(d.deviceId);
      };
    }
    const clsBtn = document.getElementById('btnUxTvLbClose');
    if (clsBtn) clsBtn.onclick = core.closeCmisModal;
  }

  // ==================== DANH MỤC MENU PHỤ THEO NGỮ CẢNH MỤC ĐANG MỞ ====================
  function getPillarSubItems(pillar, core) {
    const canOp = core ? core.canUserMinRole('operator') : false;
    const canAdm = core ? core.canUserMinRole('admin') : false;
    if (pillar === 'overview') {
      const items = [
        { key: 'ov-main', label: 'Bảng điều hành chung', active: true, run: function () { UX.navigate('overview'); } },
        { key: 'ov-deck', label: 'Danh sách TV Box nhanh', active: false, run: function () {
          UX.navigate('overview');
          const deck = document.getElementById('uxOverviewFleetDeck');
          if (deck && typeof deck.scrollIntoView === 'function') deck.scrollIntoView({ behavior: 'smooth', block: 'start' });
        } }
      ];
      if (canOp) {
        items.push({ key: 'ov-setup', label: '+ Setup trọn gói Box', active: false, run: function () { core.openQuickSetupModal({ addNew: true }); } });
      }
      items.push({ key: 'ov-guide', label: 'Hướng dẫn vận hành', active: false, run: function () {
        const gBtn = document.getElementById('btnOpenGuideCenter') || document.getElementById('btnOvOpenGuideHub');
        if (gBtn) gBtn.click();
      } });
      return items;
    }
    if (pillar === 'devices') {
      const ov = core && core.state && core.state.overview;
      const sum = (ov && ov.summary) || {};
      const curCat = (UX.modules.devices && UX.modules.devices.getScope)
        ? (UX.modules.devices.getScope().cat || 'ALL')
        : ((core && core.state && core.state.categoryFilter) || 'ALL');
      const crCntTxt = (sum.tvBoxOnline || 0) + '/' + (sum.tvBoxTotal || 0);
      const pzCntTxt = (sum.paluzzBoxOnline || 0) + '/' + (sum.paluzzBoxTotal || 0);
      const items = [
        { key: 'dev-console', label: 'Tách cả 2 ứng dụng', active: UX.devicesSubView === 'CONSOLE' && curCat === 'ALL', run: function () {
          if (UX.modules.devices && UX.modules.devices.applyQuickPreset) UX.modules.devices.applyQuickPreset({ cat: 'ALL', subView: 'CONSOLE', keepExisting: true });
          else UX.navigate('devices', { devicesSubView: 'CONSOLE' });
        } },
        { key: 'dev-app-card', label: '1. PM Quẹt thẻ (' + crCntTxt + ')', active: UX.devicesSubView === 'CONSOLE' && curCat === 'TV_BOX', run: function () {
          if (UX.modules.devices && UX.modules.devices.applyQuickPreset) UX.modules.devices.applyQuickPreset({ cat: 'TV_BOX', subView: 'CONSOLE', keepExisting: true });
          else UX.navigate('devices', { devicesSubView: 'CONSOLE' });
        } },
        { key: 'dev-app-paluzz', label: '2. PM Chấm công (' + pzCntTxt + ')', active: UX.devicesSubView === 'CONSOLE' && curCat === 'PALUZZ_BOX', run: function () {
          if (UX.modules.devices && UX.modules.devices.applyQuickPreset) UX.modules.devices.applyQuickPreset({ cat: 'PALUZZ_BOX', subView: 'CONSOLE', keepExisting: true });
          else UX.navigate('devices', { devicesSubView: 'CONSOLE' });
        } },
        { key: 'dev-sites', label: 'Theo Điểm / Phân hiệu', active: UX.devicesSubView === 'SITES', run: function () { UX.navigate('devices', { devicesSubView: 'SITES' }); } },
        { key: 'dev-table', label: 'Bảng 5.000+ máy', active: UX.devicesSubView === 'TABLE', run: function () { UX.navigate('devices', { devicesSubView: 'TABLE' }); } }
      ];
      if (canOp) {
        items.push({ key: 'dev-assign', label: 'Chờ gán phân hiệu', active: UX.devicesSubView === 'ASSIGN', run: function () { UX.navigate('devices', { devicesSubView: 'ASSIGN' }); } });
        items.push({ key: 'dev-excel', label: 'Nhập hàng loạt Excel', active: false, run: function () { core.openBulkExcelSetupModal(); } });
      }
      return items;
    }
    if (pillar === 'units') {
      return [
        { key: 'un-zones', label: '1. Vùng quản lý', active: UX.unitsSubView === 'zones', run: function () { UX.navigate('zones'); } },
        { key: 'un-tree', label: '2. Cây đơn vị 4 cấp', active: UX.unitsSubView === 'tree', run: function () { UX.navigate('unitsTree'); } },
        { key: 'un-report', label: '3. Báo cáo khu vực', active: UX.unitsSubView === 'report', run: function () { UX.navigate('zoneReport'); } }
      ];
    }
    if (pillar === 'monitoring') {
      return [
        { key: 'mon-geo', label: '1. Bản đồ vị trí', active: UX.monitoringView === 'geo', run: function () { UX.navigate('map'); } },
        { key: 'mon-lan', label: '2. Sơ đồ mạng LAN', active: UX.monitoringView === 'lan', run: function () { UX.navigate('topo'); } },
        { key: 'mon-wall', label: '3. Màn hình TV Wall', active: UX.monitoringView === 'wall', run: function () { UX.navigate('wall'); } }
      ];
    }
    if (pillar === 'alerts') {
      return [
        { key: 'al-diag', label: '1. Cảnh báo & Chẩn đoán', active: UX.alertsSubTab === 'diagnostics', run: function () { UX.navigate('alerts'); } },
        { key: 'al-cmd', label: '2. Lịch sử lệnh', active: UX.alertsSubTab === 'commands', run: function () { UX.navigate('commands'); } },
        { key: 'al-ev', label: '3. Nhật ký hệ thống', active: UX.alertsSubTab === 'events', run: function () { UX.navigate('events'); } }
      ];
    }
    if (pillar === 'settings') {
      const items = [
        { key: 'set-prof', label: '1. Tài khoản của tôi', active: UX.settingsSubTab === 'profile', run: function () { UX.navigate('profile'); } }
      ];
      if (canAdm) {
        items.push({ key: 'set-sys', label: '2. Hệ thống, MongoDB & OTA', active: UX.settingsSubTab === 'system', run: function () { UX.navigate('remote'); } });
        items.push({ key: 'set-usr', label: '3. Người dùng & Phân quyền', active: UX.settingsSubTab === 'users', run: function () { UX.navigate('users'); } });
        items.push({ key: 'set-sec', label: '4. Bảo mật & Phiên', active: UX.settingsSubTab === 'security', run: function () { UX.navigate('security'); } });
      }
      return items;
    }
    return [];
  }

  function syncSidebarCountsAndSubNav(core) {
    const sideNav = document.querySelector('#cmisSidebar nav');
    if (!sideNav) return;

    // 1. Cập nhật số liệu trực tiếp trên menu bên trái
    const ov = core && core.state && core.state.overview;
    if (ov) {
      const sum = ov.summary || {};
      const totDev = Number(sum.totalDevices != null ? sum.totalDevices : (ov.devices || []).length) || 0;
      const onDev = Number(sum.onlineDevices != null ? sum.onlineDevices : (ov.devices || []).filter(function (d) { return d.online; }).length) || 0;
      const devCntEl = document.getElementById('uxSideCountDevices');
      if (devCntEl) {
        devCntEl.hidden = totDev === 0;
        devCntEl.textContent = onDev + '/' + totDev;
      }
      const brCnt = Number(((ov.cmisUnits || {}).branches || []).length) || 0;
      const unCntEl = document.getElementById('uxSideCountUnits');
      if (unCntEl) {
        unCntEl.hidden = brCnt === 0;
        unCntEl.textContent = String(brCnt);
      }
    }

    // 2. Gắn nhánh menu phụ ngay bên dưới Mục chính đang mở
    const oldSub = document.getElementById('uxSideSubNav');
    removeNodeSafe(oldSub);

    const activeBtn = sideNav.querySelector('[data-ux-pillar="' + UX.activePillar + '"]');
    if (!activeBtn) return;
    const subItems = getPillarSubItems(UX.activePillar, core);
    if (!subItems.length) return;

    const subWrap = document.createElement('div');
    subWrap.id = 'uxSideSubNav';
    subWrap.className = 'ux-side-subnav';
    subWrap.setAttribute('role', 'group');
    subWrap.setAttribute('aria-label', 'Phân mục con');
    subWrap.innerHTML = subItems.map(function (it, idx) {
      return '<button type="button" class="ux-side-subbtn' + (it.active ? ' is-active' : '') + '" data-ux-subidx="' + idx + '" data-ux-subkey="' + it.key + '">' +
        '<span>' + it.label + '</span>' +
      '</button>';
    }).join('');

    activeBtn.insertAdjacentElement('afterend', subWrap);
    subWrap.querySelectorAll('[data-ux-subidx]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        const item = subItems[Number(btn.getAttribute('data-ux-subidx'))];
        if (item && typeof item.run === 'function') item.run();
      });
    });
  }

  function buildSixPillarNavigation(core) {
    const sideNav = document.querySelector('#cmisSidebar nav');
    if (sideNav) {
      sideNav.innerHTML =
        '<div class="cmis-nav-sec">ĐIỀU HƯỚNG CHÍNH</div>' +
        PILLARS.map(function (p, idx) {
          let badgeHtml = '';
          if (p.badgeId === 'uxNavBadgeAlerts') {
            badgeHtml = '<span id="navBadgeAlerts" class="cmis-badge" hidden>0</span>';
          } else if (p.badgeId === 'uxNavBadgeDevices') {
            badgeHtml = '<span style="display:inline-flex;align-items:center;gap:4px">' +
              '<span id="uxSideCountDevices" class="ux-side-count mono" hidden>0/0</span>' +
              '<span id="navBadgePending" class="cmis-badge is-blue" hidden>0</span>' +
            '</span>';
          } else if (p.badgeId === 'uxNavBadgeUnits') {
            badgeHtml = '<span id="uxSideCountUnits" class="ux-side-count mono" hidden>0</span>';
          }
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

    const dropSecBtn = document.getElementById('btnMenuPersonalSec');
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

    syncSidebarCountsAndSubNav(core);
  }

  // ==================== BẢNG ĐIỀU HÀNH NHANH & DANH SÁCH TV BOX TRÊN TỔNG QUAN ====================
  function renderOverviewCommandDeck(core, force) {
    if (!core || UX.activePillar !== 'overview') return;
    const ovSec = document.getElementById('main-tab-overview');
    const ov = core.state.overview;
    if (!ovSec || !ov) return;

    // Không vẽ đè nếu đang gõ ô tìm nhanh trong bảng Tổng quan
    let deck = document.getElementById('uxOverviewCommandDeck');
    const activeEl = document.activeElement;
    if (!force && deck && activeEl && deck.contains && deck.contains(activeEl) && activeEl.tagName === 'INPUT') {
      return;
    }

    const canOp = core.canUserMinRole('operator');
    const canAdm = core.canUserMinRole('admin');
    const esc = core.escHtml;
    const num = core.fmtNumVi;
    const devs = Array.isArray(ov.devices) ? ov.devices : [];

    let onCnt = 0;
    let offCnt = 0;
    let unsetupCnt = 0;
    let doneCnt = 0;
    let blankCnt = 0;
    let maintCnt = 0;
    let cardTot = 0;
    let cardOn = 0;
    let pzTot = 0;
    let pzOn = 0;
    let missingA11yOn = 0;
    let missingHomeOsOn = 0;
    let stoppedPzOn = 0;
    let pendingSyncOn = 0;

    const classifySetupZone = function (d) {
      if (core && typeof core.describeDeviceSetupZone === 'function') {
        return core.describeDeviceSetupZone(d);
      }
      const hasBranch = Boolean(d && d.branchId);
      const rawLoc = String((d && (d.location || d.customTag)) || '').trim();
      const hasLoc = d && d.location === undefined ? hasBranch : Boolean(rawLoc);
      const hasAcc = Boolean(d && (d.loginState === 'LOGGED_IN' || (d.loggedInUser && String(d.loggedInUser).trim()) || (d.config && d.config.username && String(d.config.username).trim())));
      const a11yKnown = Boolean(d && (d.accessibilityKnown || d.accessibilityEnabled !== undefined));
      const a11yOk = a11yKnown ? Boolean(d.accessibilityEnabled) : true;
      const homeKnown = Boolean(d && (d.systemHomeOsKnown || d.isDefaultHomeLauncher !== undefined));
      const homeOk = homeKnown
        ? Boolean(d.isDefaultHomeLauncher || d.systemHomeOsEnabled || d.isDeviceOwner)
        : Boolean(a11yOk && (!d || d.allMandatoryPermissionsGranted !== false));
      const missingInfo = [];
      if (!d || d.approved === false) missingInfo.push('Chờ duyệt Box');
      if (!hasBranch) missingInfo.push('Đơn vị 4 cấp');
      if (!hasLoc) missingInfo.push('Vị trí cổng');
      if (!hasAcc) missingInfo.push('Tài khoản trường');
      const missingPerms = [];
      if (a11yKnown && !a11yOk) missingPerms.push('Trợ năng TV');
      if (homeKnown && !homeOk) missingPerms.push('Hệ điều hành TV');
      const isBlankNew = Boolean(d && !hasBranch && !hasAcc && !rawLoc);
      const isMissingInfo = missingInfo.length > 0;
      const isFullySetup = Boolean(d && !isMissingInfo && missingPerms.length === 0);
      return {
        zone: isFullySetup ? 'SETUP_DONE' : 'UNSETUP',
        stage: isFullySetup ? 'DONE' : (isBlankNew ? 'BLANK' : (isMissingInfo ? 'MISSING_INFO' : 'MISSING_PERMS')),
        isFullySetup: isFullySetup,
        isBlankNew: isBlankNew,
        isMissingInfo: isMissingInfo,
        hasBranch: hasBranch,
        hasLoc: hasLoc,
        hasAcc: hasAcc,
        a11yOk: a11yOk,
        homeOk: homeOk,
        shortBadge: isFullySetup ? 'Đã cài xong hết' : (isBlankNew ? 'Chưa cài thông tin gì' : (!hasBranch ? 'Chưa gán đơn vị' : (!hasAcc ? 'Chưa cài Tài khoản' : (isMissingInfo ? 'Thiếu thông tin' : 'Chờ bật quyền TV')))),
        detailLabel: isFullySetup ? 'Đủ thông tin & 2/2 quyền TV Box' : (isBlankNew ? 'Mới cắm mạng · Chưa nhập Đơn vị, Vị trí & Tài khoản' : ('Thiếu: ' + missingInfo.concat(missingPerms).join(', ')))
      };
    };

    for (let i = 0; i < devs.length; i++) {
      const di = devs[i];
      const diIsPz = core.isPaluzzBox(di);
      if (diIsPz) {
        pzTot++;
        if (di.online) pzOn++;
      } else {
        cardTot++;
        if (di.online) cardOn++;
      }
      if (di.online) onCnt++;
      else offCnt++;
      if (di.maintenance) maintCnt++;
      const zInf = classifySetupZone(di);
      if (zInf.isFullySetup) doneCnt++;
      else {
        unsetupCnt++;
        if (zInf.isBlankNew) blankCnt++;
      }
      if (di.online && !di.maintenance) {
        if (di.accessibilityKnown && !di.accessibilityEnabled) missingA11yOn++;
        if (di.systemHomeOsKnown && !di.isDefaultHomeLauncher) missingHomeOsOn++;
        const hasAcct = Boolean(di.loggedInUser || (di.config && di.config.username));
        if (core.isPaluzzBox(di) && !di.attendanceRunning && hasAcct) stoppedPzOn++;
        const pCnt = core.isPaluzzBox(di) ? (di.pendingCheckInCount || 0) : (di.offlinePendingCards || 0);
        if (pCnt > 0) pendingSyncOn++;
      }
    }
    const diagCount = Number(ov.cmisDiagCount != null ? ov.cmisDiagCount : 0) || 0;
    const healableTotal = missingA11yOn + missingHomeOsOn + stoppedPzOn + pendingSyncOn;

    const qNorm = stripAccentsLocal(UX.ovDeckQuery.trim());
    const filtered = devs.filter(function (d) {
      const dAppCat = core.isPaluzzBox(d) ? 'PALUZZ_BOX' : 'TV_BOX';
      if (UX.ovAppFilter && UX.ovAppFilter !== 'ALL' && dAppCat !== UX.ovAppFilter) return false;
      const zInf = classifySetupZone(d);
      if (UX.ovDeckFilter === 'ONLINE' && !d.online) return false;
      if (UX.ovDeckFilter === 'OFFLINE' && d.online) return false;
      if (UX.ovDeckFilter === 'UNSETUP' && zInf.isFullySetup) return false;
      if (UX.ovDeckFilter === 'SETUP_DONE' && !zInf.isFullySetup) return false;
      if (UX.ovDeckFilter === 'MAINT' && !d.maintenance) return false;
      if (!qNorm) return true;
      const hay = stripAccentsLocal([
        core.getDevShortId(d), d.hwBoxId, d.name, d.deviceName, d.lanIp, d.mac,
        d.provinceName, d.wardName, d.schoolName, d.branchName, d.schoolGroup, d.loggedInUser, d.notes
      ].filter(Boolean).join(' '));
      return hay.includes(qNorm);
    });

    // Ưu tiên máy mới chưa cài thông tin gì -> máy mất tín hiệu -> theo ID
    const sorted = filtered.slice().sort(function (a, b) {
      const za = classifySetupZone(a);
      const zb = classifySetupZone(b);
      if (za.isFullySetup !== zb.isFullySetup) return za.isFullySetup ? 1 : -1;
      if (za.isBlankNew !== zb.isBlankNew) return za.isBlankNew ? -1 : 1;
      if (Boolean(a.online) !== Boolean(b.online)) return a.online ? 1 : -1;
      return String(core.getDevShortId(a)).localeCompare(String(core.getDevShortId(b)), 'vi', { numeric: true });
    });

    const pendingSorted = sorted.filter(function (d) { return !classifySetupZone(d).isFullySetup; });
    const completedSorted = sorted.filter(function (d) { return classifySetupZone(d).isFullySetup; });

    const sig = JSON.stringify([
      canOp, canAdm, UX.ovAppFilter, UX.ovDeckFilter, UX.ovDeckViewMode, UX.ovDeckQuery,
      devs.length, onCnt, offCnt, cardTot, cardOn, pzTot, pzOn, unsetupCnt, doneCnt, blankCnt, maintCnt, healableTotal, diagCount,
      sorted.slice(0, 16).map(function (d) {
        return [d.deviceId, d.deviceCategory, d.online, d.wsConnected, d.maintenance, d.hasScreenshot, d.name, d.deviceName, d.branchId, d.location, d.schoolGroup, d.lanIp, d.loggedInUser, d.attendanceRunning, d.accessibilityEnabled, d.isDefaultHomeLauncher, d.scanOk, d.scanTotal];
      })
    ]);

    const zoneStrip = document.getElementById('uxOverviewZoneStrip');
    const kpiRow = ovSec.querySelector('.cmis-kpis-4');
    const anchor = zoneStrip || kpiRow;

    if (!deck || deck.parentNode !== ovSec) {
      deck = document.createElement('div');
      deck.id = 'uxOverviewCommandDeck';
      deck.className = 'ux-ov-deck';
      if (anchor) anchor.insertAdjacentElement('afterend', deck);
      else ovSec.appendChild(deck);
    } else if (!force && deck._sig === sig) {
      return;
    }
    deck._sig = sig;

    const buildOvRowsHtml = function (list) {
      return list.slice(0, 12).map(function (d) {
        const sid = core.getDevShortId(d);
        const isPz = core.isPaluzzBox(d);
        const zInf = classifySetupZone(d);
        const unitTxt = d.branchId
          ? [d.schoolName, d.branchName].filter(Boolean).join(' › ')
          : (zInf.isBlankNew ? 'Chưa cài thông tin gì' : (d.schoolGroup || 'Chưa gán phân hiệu'));
        const areaTxt = [d.wardName, d.provinceName].filter(Boolean).join(', ');
        const acctTxt = d.loggedInUser || (d.config && d.config.username) || 'Chưa nạp TK';
        const stHtml = d.maintenance
          ? core.cmisStatusTag('warn', 'Đang bảo trì')
          : (d.online
              ? core.cmisStatusTag('ok', isPz ? (d.attendanceRunning ? 'Đang trực 24/7' : 'Tạm dừng trực') : 'Đang bật')
              : core.cmisStatusTag('down', 'Mất tín hiệu ' + core.cmisAgo(d.lastSeenMs)));
        return '<tr data-ov-dev-row="' + esc(d.deviceId) + '">' +
          '<td style="white-space:nowrap">' +
            '<span class="id-pill">ID ' + esc(sid) + '</span>' +
            (d.hwBoxId ? (' <span class="hw-id-pill">' + esc(d.hwBoxId) + '</span>') : '') +
          '</td>' +
          '<td>' +
            '<div style="display:flex;align-items:center;gap:8px">' +
              '<img src="' + (isPz ? '/frontend/public/illustrations/scanner-face-fp.svg' : '/frontend/public/illustrations/tvbox-kiosk.svg') + '" alt="" class="cmis-illu is-gnode">' +
              '<div style="min-width:0">' +
                '<div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">' +
                  '<b>' + esc(d.name || d.deviceName || 'TV Box') + '</b>' +
                  '<span class="sw-pill ' + (isPz ? 'sw-bio' : 'sw-card') + '">' + (isPz ? 'PM Chấm công' : 'PM Quẹt thẻ') + '</span>' +
                  '<span class="tag ' + (zInf.isFullySetup ? 'tag-ok' : (zInf.isBlankNew ? 'tag-err' : 'tag-warn')) + '">' + esc(zInf.shortBadge) + '</span>' +
                '</div>' +
                '<div class="panel-sub mono" style="font-size:0.72rem">' + esc(d.lanIp || d.mac || '—') + (d.appVersion ? (' · v' + esc(d.appVersion)) : '') + (d.scanTotal ? (' · Quét ' + (d.scanOk || 0) + '/' + d.scanTotal) : '') + '</div>' +
              '</div>' +
            '</div>' +
          '</td>' +
          '<td>' +
            '<div style="font-weight:600">' + esc(unitTxt) + '</div>' +
            (areaTxt ? ('<div class="panel-sub" style="font-size:0.72rem">' + esc(areaTxt) + '</div>') : ('<div class="panel-sub" style="font-size:0.72rem">' + esc(zInf.detailLabel) + '</div>')) +
          '</td>' +
          '<td>' +
            '<div>' + esc(acctTxt) + '</div>' +
            (!d.accessibilityEnabled
              ? (canOp && d.online
                  ? '<button type="button" class="dev-mini-btn ux-a11y-red-btn" style="margin-top:3px" data-ov-act="a11y" data-dev="' + esc(d.deviceId) + '">1. Trợ năng: CHƯA CÀI · Cài ngay</button>'
                  : '<span class="tag tag-err" style="font-size:0.68rem;padding:1px 6px;margin-top:3px;display:inline-block">1. Trợ năng: CHƯA CÀI</span>')
              : ((d.systemHomeOsKnown && !d.isDefaultHomeLauncher)
                  ? (canOp && d.online
                      ? '<button type="button" class="dev-mini-btn ux-a11y-red-btn" style="margin-top:3px" data-ov-act="home_os" data-dev="' + esc(d.deviceId) + '">2. Hệ điều hành TV: CHƯA CÀI · Đặt ngay</button>'
                      : '<span class="tag tag-err" style="font-size:0.68rem;padding:1px 6px;margin-top:3px;display:inline-block">2. Hệ điều hành TV: CHƯA CÀI</span>')
                  : '<span class="tag tag-ok" style="font-size:0.68rem;padding:1px 6px;margin-top:3px;display:inline-block">Hệ thống 2/2: ĐÃ CÀI</span>')) +
          '</td>' +
          '<td>' + stHtml + '</td>' +
          '<td style="text-align:right;white-space:nowrap">' +
            '<div style="display:inline-flex;gap:5px;align-items:center;justify-content:flex-end">' +
              (canOp && !zInf.isFullySetup && zInf.isMissingInfo
                ? ('<button type="button" class="btn btn-sm btn-primary" data-ov-act="setup" data-dev="' + esc(d.deviceId) + '">Cài thông tin</button>')
                : ('<button type="button" class="btn btn-sm btn-primary" data-ov-act="control" data-dev="' + esc(d.deviceId) + '">Điều khiển</button>')) +
              ((d.online || d.hasScreenshot) ? ('<button type="button" class="dev-mini-btn" data-ov-act="screen" data-dev="' + esc(d.deviceId) + '">Xem màn TV</button>') : '') +
              '<details class="ux-drop is-right">' +
                '<summary class="dev-mini-btn">Thao tác ▾</summary>' +
                '<div class="ux-drop-menu">' +
                  '<button type="button" class="ux-drop-item" data-ov-act="control" data-dev="' + esc(d.deviceId) + '">Mở Điều khiển chi tiết</button>' +
                  (canOp && d.online && d.wsConnected ? ('<button type="button" class="ux-drop-item" data-ov-act="localhost" data-dev="' + esc(d.deviceId) + '">Mở Giao diện gốc 1:1</button>') : '') +
                  (canOp && d.online && !d.maintenance
                    ? ('<button type="button" class="ux-drop-item" data-ov-act="run_now" data-dev="' + esc(d.deviceId) + '">' + (isPz ? (d.attendanceRunning ? 'Dừng trực chấm công' : 'Bật trực chấm công') : 'Mở đón trả trên TV') + '</button>')
                    : '') +
                  '<button type="button" class="ux-drop-item" data-ov-act="dossier2d" data-dev="' + esc(d.deviceId) + '">Biên bản Nghiệm thu</button>' +
                  (canOp ? ('<button type="button" class="ux-drop-item" data-ov-act="setup" data-dev="' + esc(d.deviceId) + '">Setup Đơn vị &amp; Tài khoản</button>') : '') +
                  (canOp ? ('<div class="ux-drop-sep"></div><button type="button" class="ux-drop-item is-danger" data-ov-act="reboot" data-dev="' + esc(d.deviceId) + '">Khởi động lại TV Box</button>') : '') +
                '</div>' +
              '</details>' +
            '</div>' +
          '</td>' +
        '</tr>';
      }).join('');
    };

    const buildOvCardsHtml = function (list) {
      return list.slice(0, 12).map(function (d) {
        const sid = core.getDevShortId(d);
        const isPz = core.isPaluzzBox(d);
        const zInf = classifySetupZone(d);
        const unitTxt = d.branchId
          ? [d.schoolName, d.branchName].filter(Boolean).join(' › ')
          : (zInf.isBlankNew ? 'Chưa cài thông tin gì' : (d.schoolGroup || 'Chưa gán phân hiệu'));
        const areaTxt = [d.wardName, d.provinceName].filter(Boolean).join(', ');
        const hasAcct = Boolean(d.loggedInUser || (d.config && d.config.username));
        const acctTxt = d.loggedInUser || (d.config && d.config.username) || 'Chưa nạp TK';
        const a11yOk = Boolean(d.accessibilityEnabled);
        const homeKnown = Boolean(d.systemHomeOsKnown || d.isDefaultHomeLauncher !== undefined);
        const homeOk = homeKnown
          ? Boolean(d.isDefaultHomeLauncher || d.systemHomeOsEnabled || d.isDeviceOwner)
          : Boolean(a11yOk && d.allMandatoryPermissionsGranted !== false);
        const twoPillarsOk = Boolean(a11yOk && homeOk);
        const stHtml = d.maintenance
          ? core.cmisStatusTag('warn', 'Đang bảo trì')
          : (d.online
              ? core.cmisStatusTag('ok', isPz ? (d.attendanceRunning ? 'Đang trực 24/7' : 'Tạm dừng trực') : 'Đang bật')
              : core.cmisStatusTag('down', 'Mất tín hiệu ' + core.cmisAgo(d.lastSeenMs)));
        const illuSrc = d.hasScreenshot
          ? ('/api/devices/' + encodeURIComponent(d.key || d.deviceId) + '/screenshot')
          : (isPz ? '/frontend/public/illustrations/scanner-face-fp.svg' : '/frontend/public/illustrations/tvbox-kiosk.svg');
        return '<div class="ux-ov-box-card' + (d.online ? '' : ' is-off') + (!twoPillarsOk ? ' is-a11y-err' : '') + (!zInf.isFullySetup ? ' is-unconfigured' : ' is-fully-setup') + '" data-ov-dev-row="' + esc(d.deviceId) + '">' +
          '<div class="ux-ov-box-meta">' +
            '<div class="ux-ov-box-badges">' +
              '<span class="id-pill">ID ' + esc(sid) + '</span>' +
              (d.hwBoxId ? ('<span class="hw-id-pill" hidden>' + esc(d.hwBoxId) + '</span>') : '') +
              '<span class="sw-pill ' + (isPz ? 'sw-bio' : 'sw-card') + '">' + (isPz ? 'PM Chấm công' : 'PM Quẹt thẻ') + '</span>' +
            '</div>' +
            stHtml +
          '</div>' +
          '<div class="ux-ov-box-top">' +
            '<img src="' + illuSrc + '" alt="" class="cmis-illu is-node' + (d.hasScreenshot ? ' is-shot' : '') + '">' +
            '<div class="ux-ov-box-head-copy">' +
              '<b class="ux-ov-box-title" title="' + esc((d.name || d.deviceName || 'TV Box') + (d.hwBoxId ? (' · ' + d.hwBoxId) : '')) + '">' + esc(d.name || d.deviceName || 'TV Box') + '</b>' +
              '<div class="ux-ov-box-unit" title="' + esc(unitTxt + (areaTxt ? (' · ' + areaTxt) : (' · ' + zInf.detailLabel))) + '"><b>' + esc(unitTxt) + '</b>' + (areaTxt ? ('<span> · ' + esc(areaTxt) + '</span>') : '') + '</div>' +
            '</div>' +
          '</div>' +
          '<div class="ux-ov-box-body">' +
            '<div class="ux-ov-box-chk-row">' +
              (twoPillarsOk
                ? '<span class="ux-chk-pill is-ok" title="1. Trợ năng: ĐÃ CÀI · 2. Hệ điều hành TV: ĐÃ CÀI">Hệ thống: ĐÃ CÀI 2/2</span>'
                : ('<span class="ux-chk-pill ' + (a11yOk ? 'is-ok' : 'is-err') + '" title="1. Trợ năng: ' + (a11yOk ? 'ĐÃ CÀI' : 'CHƯA CÀI') + '">' + (a11yOk ? '1. Trợ năng: ĐÃ CÀI' : '1. Chưa Trợ năng (Bắt buộc)') + '</span>' +
                   (!homeOk ? '<span class="ux-chk-pill is-err" title="2. Hệ điều hành TV: CHƯA CÀI">2. Hệ điều hành: CHƯA CÀI</span>' : ''))) +
            '</div>' +
            '<div class="ux-ov-box-chk-row">' +
              '<span class="ux-chk-pill ' + (zInf.isFullySetup ? 'is-ok' : (zInf.isBlankNew ? 'is-err' : 'is-todo')) + '" title="' + esc(zInf.detailLabel) + '">' + esc(zInf.isFullySetup ? ('Đã cài xong · TK: ' + acctTxt) : (zInf.isBlankNew ? 'Chưa cài thông tin gì' : ('TK: ' + acctTxt))) + '</span>' +
              '<span class="ux-chk-pill mono">' + esc(d.lanIp || d.mac || '—') + '</span>' +
            '</div>' +
          '</div>' +
          '<div class="ux-ov-box-actions">' +
            '<button type="button" class="btn btn-sm btn-primary" data-ov-act="control" data-dev="' + esc(d.deviceId) + '">Điều khiển</button>' +
            (canOp && zInf.isMissingInfo
              ? ('<button type="button" class="dev-mini-btn" style="color:var(--primary);font-weight:700" data-ov-act="setup" data-dev="' + esc(d.deviceId) + '">Cài thông tin</button>')
              : (canOp && !a11yOk && d.online
                  ? ('<button type="button" class="dev-mini-btn ux-a11y-red-btn" data-ov-act="a11y" data-dev="' + esc(d.deviceId) + '">1. Bật Trợ năng</button>')
                  : ((d.online || d.hasScreenshot)
                      ? ('<button type="button" class="dev-mini-btn" data-ov-act="screen" data-dev="' + esc(d.deviceId) + '">Xem màn TV</button>')
                      : ('<button type="button" class="dev-mini-btn" data-ov-act="' + (canOp ? 'setup' : 'dossier2d') + '" data-dev="' + esc(d.deviceId) + '">' + (canOp ? 'Cài đặt Box' : 'Nghiệm thu') + '</button>')))) +
            '<details class="ux-drop is-right ux-ov-card-drop">' +
              '<summary class="dev-mini-btn">Thao tác ▾</summary>' +
              '<div class="ux-drop-menu">' +
                ((d.online || d.hasScreenshot) ? ('<button type="button" class="ux-drop-item" data-ov-act="screen" data-dev="' + esc(d.deviceId) + '">Xem màn TV</button>') : '') +
                (canOp && d.online && d.wsConnected ? ('<button type="button" class="ux-drop-item" data-ov-act="localhost" data-dev="' + esc(d.deviceId) + '">Mở Giao diện gốc 1:1</button>') : '') +
                (canOp && d.online && !d.maintenance
                  ? ('<button type="button" class="ux-drop-item" data-ov-act="run_now" data-dev="' + esc(d.deviceId) + '">' + (isPz ? (d.attendanceRunning ? 'Dừng trực 24/7' : 'Bật trực 24/7') : 'Mở đón trả trên TV') + '</button>')
                  : '') +
                (canOp && !a11yOk && d.online
                  ? ('<button type="button" class="ux-drop-item is-danger" data-ov-act="a11y" data-dev="' + esc(d.deviceId) + '">1. Mở trang Trợ năng trên TV</button>')
                  : '') +
                (canOp && d.systemHomeOsKnown && !d.isDefaultHomeLauncher && d.online
                  ? ('<button type="button" class="ux-drop-item is-danger" data-ov-act="home_os" data-dev="' + esc(d.deviceId) + '">2. Đặt làm Hệ điều hành TV</button>')
                  : '') +
                '<button type="button" class="ux-drop-item" data-ov-act="dossier2d" data-dev="' + esc(d.deviceId) + '">Biên bản Nghiệm thu</button>' +
                (canOp ? ('<button type="button" class="ux-drop-item" data-ov-act="setup" data-dev="' + esc(d.deviceId) + '">Setup Đơn vị &amp; Tài khoản</button>') : '') +
                (canOp ? ('<div class="ux-drop-sep"></div><button type="button" class="ux-drop-item is-danger" data-ov-act="reboot" data-dev="' + esc(d.deviceId) + '">Khởi động lại TV Box</button>') : '') +
              '</div>' +
            '</details>' +
          '</div>' +
        '</div>';
      }).join('');
    };

    const buildSingleAppLaneHtml = function (appCat, appItems) {
      const isPzLane = appCat === 'PALUZZ_BOX';
      const appOnCnt = appItems.filter(function (d) { return Boolean(d.online); }).length;
      const appKindClass = isPzLane ? 'is-paluzz' : 'is-cardreader';
      const appBadgeTxt = isPzLane ? 'Ứng dụng 2 · PM Chấm công (Paluzz)' : 'Ứng dụng 1 · PM Quẹt thẻ (CardReader)';
      const appRoleSub = isPzLane
        ? 'Cầu nối LAN Máy Khuôn mặt &amp; Vân tay 24/7 (cổng :8080)'
        : 'Màn hình Kiosk Đón trả &amp; Đầu đọc thẻ từ/RFID USB (cổng :8686)';
      const tblColTitle = isPzLane ? 'Box PM Chấm công &amp; Máy LAN' : 'Box PM Quẹt thẻ &amp; Đầu đọc USB';
      const bodyInnerHtml = appItems.length === 0
        ? '<div class="panel-sub" style="padding:14px 8px;text-align:center">Chưa có thiết bị thuộc <b>' + (isPzLane ? 'Ứng dụng 2 (PM Chấm công)' : 'Ứng dụng 1 (PM Quẹt thẻ)') + '</b> trong khu vực này.</div>'
        : (UX.ovDeckViewMode !== 'table'
            ? ('<div class="ux-ov-cards-grid">' + buildOvCardsHtml(appItems) + '</div>')
            : ('<div style="overflow-x:auto"><table class="cmis-tbl"><thead><tr><th>Mã định danh</th><th>' + tblColTitle + '</th><th>Trường › Phân hiệu</th><th>Tài khoản &amp; Quyền TV</th><th>Trạng thái</th><th style="text-align:right">Thao tác nhanh</th></tr></thead><tbody>' +
                buildOvRowsHtml(appItems) +
              '</tbody></table></div>'));
      return '<div class="ux-app-lane-box ' + appKindClass + '" data-ux-app-lane="' + appCat + '">' +
        '<div class="ux-app-lane-head">' +
          '<div class="ux-app-lane-title">' +
            '<div class="ux-app-lane-title-row">' +
              '<span class="ux-app-kind-pill ' + appKindClass + '">' + appBadgeTxt + '</span>' +
              '<b>' + num(appOnCnt) + '/' + num(appItems.length) + ' đang bật</b>' +
            '</div>' +
            '<span class="panel-sub">' + appRoleSub + '</span>' +
          '</div>' +
          '<div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap">' +
            (canOp ? ('<button type="button" class="dev-mini-btn" data-ov-setup-app="' + appCat + '">+ Setup ' + (isPzLane ? 'PM Chấm công' : 'PM Quẹt thẻ') + '</button>') : '') +
            '<button type="button" class="dev-mini-btn" data-ov-jump-app="' + appCat + '">Mở riêng ứng dụng</button>' +
          '</div>' +
        '</div>' +
        bodyInnerHtml +
      '</div>';
    };

    const renderZoneBodyHtml = function (list) {
      const cardItems = list.filter(function (d) { return !core.isPaluzzBox(d); });
      const pzItems = list.filter(function (d) { return core.isPaluzzBox(d); });
      if (UX.ovAppFilter === 'TV_BOX') {
        return '<div class="ux-app-lanes-grid">' + buildSingleAppLaneHtml('TV_BOX', cardItems) + '</div>';
      }
      if (UX.ovAppFilter === 'PALUZZ_BOX') {
        return '<div class="ux-app-lanes-grid">' + buildSingleAppLaneHtml('PALUZZ_BOX', pzItems) + '</div>';
      }
      const lanes = [];
      if (cardItems.length > 0 || pzItems.length === 0) lanes.push(buildSingleAppLaneHtml('TV_BOX', cardItems));
      if (pzItems.length > 0) lanes.push(buildSingleAppLaneHtml('PALUZZ_BOX', pzItems));
      return '<div class="ux-app-lanes-grid' + (lanes.length === 2 ? ' is-dual' : '') + '">' + lanes.join('') + '</div>';
    };

    const hasHealthTodos = healableTotal > 0 || unsetupCnt > 0 || diagCount > 0;
    const smartHealthHtml = devs.length > 0
      ? ('<div id="uxOvSmartHealthStrip" class="ux-smart-health-strip' + (hasHealthTodos ? '' : ' is-clean') + '">' +
          '<div style="display:flex;align-items:center;gap:11px;min-width:0;flex:1 1 320px">' +
            '<img src="' + (hasHealthTodos ? '/frontend/public/illustrations/server-cloud.svg' : '/frontend/public/illustrations/security-shield-2fa.svg') + '" alt="" class="cmis-illu is-sm">' +
            '<div style="min-width:0">' +
              '<b style="font-size:0.85rem;display:block">' +
                (hasHealthTodos
                  ? 'Trợ lý Giám sát — Phát hiện hạng mục cần xử lý'
                  : 'Toàn bộ TV Box đang kết nối đạt chuẩn vận hành (Trợ năng · Hệ điều hành TV · Cấu hình)') +
              '</b>' +
              (hasHealthTodos
                ? ('<div class="ux-smart-health-pills">' +
                    (missingA11yOn > 0 ? '<span class="tag tag-err">BÁO ĐỎ: ' + num(missingA11yOn) + ' Box chưa bật Trợ năng</span>' : '') +
                    (missingHomeOsOn > 0 ? '<span class="tag tag-err">BÁO ĐỎ: ' + num(missingHomeOsOn) + ' Box chưa đặt Giao diện Hệ thống</span>' : '') +
                    (stoppedPzOn > 0 ? '<span class="tag tag-warn">' + num(stoppedPzOn) + ' Box tạm dừng trực</span>' : '') +
                    (pendingSyncOn > 0 ? '<span class="tag tag-info">' + num(pendingSyncOn) + ' Box chờ đẩy bù</span>' : '') +
                    (unsetupCnt > 0 ? '<span class="tag tag-info">' + num(unsetupCnt) + ' Box chưa cài xong</span>' : '') +
                    (diagCount > 0 ? '<span class="tag tag-err">' + num(diagCount) + ' cảnh báo</span>' : '') +
                  '</div>')
                : '') +
            '</div>' +
          '</div>' +
          '<div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center">' +
            (canOp && healableTotal > 0 ? '<button type="button" class="btn btn-sm btn-primary" id="btnOvRunAutoHeal">Tự khắc phục (' + num(healableTotal) + ')</button>' : '') +
            (unsetupCnt > 0 ? '<button type="button" class="btn btn-sm btn-secondary" id="btnOvFilterUnsetup">Máy chưa cài (' + num(unsetupCnt) + ')</button>' : '') +
            (diagCount > 0 ? '<button type="button" class="btn btn-sm btn-outline" id="btnOvGoDiagnostics">Chẩn đoán (' + num(diagCount) + ')</button>' : '') +
            '<button type="button" class="dev-mini-btn" id="btnOvDossier2d">Biên bản Nghiệm thu</button>' +
          '</div>' +
        '</div>')
      : '';

    const ovFltLabels = {
      ALL: 'Tất cả (' + num(devs.length) + ')',
      UNSETUP: 'Chưa cài thông tin (' + num(unsetupCnt) + ')',
      SETUP_DONE: 'Đã cài xong hết (' + num(doneCnt) + ')',
      ONLINE: 'Đang bật (' + num(onCnt) + ')',
      OFFLINE: 'Mất tín hiệu (' + num(offCnt) + ')',
      MAINT: 'Đang bảo trì (' + num(maintCnt) + ')'
    };

    const blankInPending = pendingSorted.filter(function (d) { return classifySetupZone(d).isBlankNew; }).length;
    const appSplitBarHtml =
      '<div id="uxOvAppSplitBar" class="ux-app-split-bar" role="tablist" aria-label="Phân tách rõ 2 ứng dụng độc lập: PM Quẹt thẻ và PM Chấm công">' +
        '<div class="ux-app-split-tabs">' +
          '<button type="button" role="tab" class="ux-app-split-btn' + (UX.ovAppFilter === 'ALL' ? ' is-active' : '') + '" data-ov-app="ALL">Tách riêng 2 ứng dụng <span class="ux-app-split-cnt">' + num(onCnt) + '/' + num(devs.length) + '</span></button>' +
          '<button type="button" role="tab" class="ux-app-split-btn is-cardreader' + (UX.ovAppFilter === 'TV_BOX' ? ' is-active' : '') + '" data-ov-app="TV_BOX">Ứng dụng 1 · PM Quẹt thẻ (CardReader) <span class="ux-app-split-cnt">' + num(cardOn) + '/' + num(cardTot) + '</span></button>' +
          '<button type="button" role="tab" class="ux-app-split-btn is-paluzz' + (UX.ovAppFilter === 'PALUZZ_BOX' ? ' is-active' : '') + '" data-ov-app="PALUZZ_BOX">Ứng dụng 2 · PM Chấm công (Paluzz) <span class="ux-app-split-cnt">' + num(pzOn) + '/' + num(pzTot) + '</span></button>' +
        '</div>' +
        (canOp
          ? ('<div style="display:flex;gap:6px;flex-wrap:wrap">' +
              '<button type="button" class="btn btn-sm btn-outline" data-ov-setup-app="TV_BOX">+ Setup PM Quẹt thẻ</button>' +
              '<button type="button" class="btn btn-sm btn-outline" data-ov-setup-app="PALUZZ_BOX">+ Setup PM Chấm công</button>' +
            '</div>')
          : '') +
      '</div>';
    const zoneSwitchHtml = devs.length > 0
      ? (appSplitBarHtml +
        '<div id="uxOvSetupZoneBar" class="ux-setup-zone-switch" role="group" aria-label="Phân tách khu vực Box chưa cài và Box đã cài đặt xong hết">' +
          '<button type="button" class="ux-zone-pill-btn' + (UX.ovDeckFilter === 'ALL' ? ' is-active' : '') + '" data-ov-flt="ALL">Tất cả · 2 khu vực (' + num(devs.length) + ')</button>' +
          '<button type="button" class="ux-zone-pill-btn is-pending' + (unsetupCnt > 0 ? ' has-items' : '') + (UX.ovDeckFilter === 'UNSETUP' ? ' is-active' : '') + '" data-ov-flt="UNSETUP">Khu vực 1: Chưa cài thông tin (' + num(unsetupCnt) + ')</button>' +
          '<button type="button" class="ux-zone-pill-btn is-completed' + (UX.ovDeckFilter === 'SETUP_DONE' ? ' is-active' : '') + '" data-ov-flt="SETUP_DONE">Khu vực 2: Đã cài đặt xong hết (' + num(doneCnt) + ')</button>' +
        '</div>')
      : appSplitBarHtml;

    const pendingZoneHtml = (UX.ovDeckFilter === 'SETUP_DONE')
      ? ''
      : (pendingSorted.length === 0
          ? ('<section id="uxOvZonePendingSetup" class="ux-ov-zone-panel is-pending is-empty-clean">' +
              '<div class="ux-ov-zone-head">' +
                '<div class="ux-ov-zone-lead">' +
                  '<span class="tag tag-ok">Khu vực 1 · Chưa cài thông tin</span>' +
                  '<b>0 TV Box chờ cài thông tin</b>' +
                  '<span class="panel-sub">Không có Box mới nào tồn đọng chưa nhập thông tin đơn vị / tài khoản.</span>' +
                '</div>' +
                (canOp ? '<button type="button" class="dev-mini-btn" data-ov-qa="setup">+ Khai báo Box mới</button>' : '') +
              '</div>' +
            '</section>')
          : ('<section id="uxOvZonePendingSetup" class="ux-ov-zone-panel is-pending">' +
              '<div class="ux-ov-zone-head">' +
                '<div class="ux-ov-zone-lead">' +
                  '<span class="tag tag-warn">Khu vực 1 · Chưa cài thông tin</span>' +
                  '<b>Box chưa cài thông tin / chưa hoàn tất (' + num(pendingSorted.length) + ' máy)</b>' +
                  '<span class="panel-sub">' +
                    (blankInPending > 0
                      ? (num(blankInPending) + ' Box mới chưa cài thông tin gì · bấm "Cài thông tin" để gán Trường/Phân hiệu, Vị trí &amp; Tài khoản.')
                      : 'Các Box còn thiếu thông tin đơn vị, tài khoản hoặc chưa bật đủ 2 quyền trên TV Box.') +
                  '</span>' +
                '</div>' +
                (canOp
                  ? ('<div style="display:flex;gap:6px;flex-wrap:wrap">' +
                      '<button type="button" class="btn btn-sm btn-primary" data-ov-qa="setup">+ Setup trọn gói Box</button>' +
                      '<button type="button" class="dev-mini-btn" id="btnOvOpenAssignWorkspace">Mở khu gán hàng loạt</button>' +
                    '</div>')
                  : '') +
              '</div>' +
              renderZoneBodyHtml(pendingSorted) +
              (pendingSorted.length > 12 ? ('<div class="panel-sub" style="margin-top:8px">Đang hiển thị 12/' + num(pendingSorted.length) + ' máy chưa cài — bấm <b>Mở khu gán hàng loạt</b> hoặc mở mục <b>2. Thiết bị</b> để xử lý toàn bộ.</div>') : '') +
            '</section>'));

    const completedZoneHtml = (UX.ovDeckFilter === 'UNSETUP')
      ? ''
      : ('<section id="uxOvZoneCompletedSetup" class="ux-ov-zone-panel is-completed">' +
          '<div class="ux-ov-zone-head">' +
            '<div class="ux-ov-zone-lead">' +
              '<span class="tag tag-ok">Khu vực 2 · Đã cài đặt xong hết</span>' +
              '<b>Box đã cài đặt xong hết (' + num(completedSorted.length) + ' máy)</b>' +
              '<span class="panel-sub">Đã đủ 100% Đơn vị 4 cấp, Vị trí cổng, Tài khoản trường &amp; 2/2 quyền hệ thống trên TV Box.</span>' +
            '</div>' +
          '</div>' +
          (completedSorted.length > 0
            ? (renderZoneBodyHtml(completedSorted) +
               (completedSorted.length > 12 ? ('<div class="panel-sub" style="margin-top:8px">Đang hiển thị 12/' + num(completedSorted.length) + ' máy đã cài xong — mở mục <b>2. Thiết bị</b> để điều khiển toàn bộ ' + num(doneCnt) + ' máy.</div>') : ''))
            : '<div class="ux-state-box">Chưa có TV Box nào hoàn tất 100% cài đặt trong bộ lọc này.</div>') +
        '</section>');

    deck.innerHTML =
      smartHealthHtml +
      '<div id="uxOverviewFleetDeck" class="panel ux-ov-fleet-card">' +
        '<div class="ux-ov-fleet-head">' +
          '<div class="ux-ov-fleet-head-left">' +
            '<h3 class="panel-title">Danh sách TV Box (' + num(filtered.length) + '/' + num(devs.length) + ')</h3>' +
            '<details class="ux-drop ux-ov-flt-drop' + (UX.ovDeckFilter !== 'ALL' ? ' has-active' : '') + '">' +
              '<summary class="btn btn-sm btn-outline">Lọc: ' + esc(ovFltLabels[UX.ovDeckFilter] || ovFltLabels.ALL) + ' ▾</summary>' +
              '<div class="ux-drop-menu">' +
                '<div class="ux-drop-sec">Lọc theo Khu vực cài đặt &amp; Trạng thái</div>' +
                '<button type="button" class="ux-drop-item' + (UX.ovDeckFilter === 'ALL' ? ' is-active' : '') + '" data-ov-flt="ALL">Tất cả (' + num(devs.length) + ')</button>' +
                '<button type="button" class="ux-drop-item' + (UX.ovDeckFilter === 'UNSETUP' ? ' is-active' : '') + '" data-ov-flt="UNSETUP">Khu vực 1: Chưa cài thông tin (' + num(unsetupCnt) + ')</button>' +
                '<button type="button" class="ux-drop-item' + (UX.ovDeckFilter === 'SETUP_DONE' ? ' is-active' : '') + '" data-ov-flt="SETUP_DONE">Khu vực 2: Đã cài xong hết (' + num(doneCnt) + ')</button>' +
                '<div class="ux-drop-sep"></div>' +
                '<button type="button" class="ux-drop-item' + (UX.ovDeckFilter === 'ONLINE' ? ' is-active' : '') + '" data-ov-flt="ONLINE">Đang bật (' + num(onCnt) + ')</button>' +
                '<button type="button" class="ux-drop-item' + (UX.ovDeckFilter === 'OFFLINE' ? ' is-active' : '') + '" data-ov-flt="OFFLINE">Mất tín hiệu (' + num(offCnt) + ')</button>' +
                (maintCnt > 0 || UX.ovDeckFilter === 'MAINT' ? ('<button type="button" class="ux-drop-item' + (UX.ovDeckFilter === 'MAINT' ? ' is-active' : '') + '" data-ov-flt="MAINT">Đang bảo trì (' + num(maintCnt) + ')</button>') : '') +
              '</div>' +
            '</details>' +
          '</div>' +
          '<div class="ux-ov-fleet-head-right">' +
            '<input id="uxOvFleetSearch" type="search" class="input" placeholder="Tìm ID, tên Box, trường, IP..." value="' + esc(UX.ovDeckQuery) + '">' +
            '<div class="ux-tabs" role="group" aria-label="Kiểu hiển thị danh sách TV Box trên Tổng quan">' +
              '<button type="button" class="ux-tab-btn' + (UX.ovDeckViewMode !== 'table' ? ' is-active' : '') + '" data-ov-viewmode="cards">Thẻ</button>' +
              '<button type="button" class="ux-tab-btn' + (UX.ovDeckViewMode === 'table' ? ' is-active' : '') + '" data-ov-viewmode="table">Bảng gọn</button>' +
            '</div>' +
            '<details id="uxOvQuickActionsDrop" class="ux-drop is-right">' +
              '<summary class="btn btn-sm btn-secondary">Tác vụ &amp; Công cụ ▾</summary>' +
              '<div class="ux-drop-menu">' +
                (canOp
                  ? ('<div class="ux-drop-sec">Triển khai &amp; Khắc phục</div>' +
                     '<button type="button" class="ux-drop-item" data-ov-qa="setup">+ Setup trọn gói Box</button>' +
                     '<button type="button" class="ux-drop-item" data-ov-qa="pair">+ Ghép nối mã 6 số</button>' +
                     '<button type="button" class="ux-drop-item" data-ov-qa="excel">Nhập danh sách Excel / CSV</button>' +
                     '<button type="button" class="ux-drop-item" data-ov-qa="autoheal">Tự khắc phục sự cố từ xa</button>' +
                     '<div class="ux-drop-sep"></div>')
                  : '') +
                '<div class="ux-drop-sec">Không gian &amp; Giám sát</div>' +
                '<button type="button" class="ux-drop-item" data-ov-qa="sites">Theo Điểm / Phân hiệu</button>' +
                '<button type="button" class="ux-drop-item" data-ov-qa="table">Bảng danh sách 5.000+ máy</button>' +
                '<button type="button" class="ux-drop-item" data-ov-qa="tree">Cây đơn vị 4 cấp</button>' +
                '<button type="button" class="ux-drop-item" data-ov-qa="topo">Sơ đồ mạng LAN</button>' +
                '<button type="button" class="ux-drop-item" data-ov-qa="wall">Màn hình trực tiếp (TV Wall)</button>' +
                '<button type="button" class="ux-drop-item" data-ov-qa="events">Nhật ký hệ thống</button>' +
                '<div class="ux-drop-sep"></div>' +
                '<div class="ux-drop-sec">Báo cáo &amp; Hệ thống</div>' +
                '<button type="button" class="ux-drop-item" data-ov-qa="dossier2d">Biên bản Nghiệm thu 2D</button>' +
                '<button type="button" class="ux-drop-item" data-ov-qa="csv">Xuất kiểm kê (.csv)</button>' +
                (canAdm
                  ? ('<button type="button" class="ux-drop-item" data-ov-qa="newzone">+ Tạo Vùng quản lý mới</button>' +
                     '<button type="button" class="ux-drop-item" data-ov-qa="backup">Sao lưu dữ liệu Server ngay</button>' +
                     '<button type="button" class="ux-drop-item" data-ov-qa="mongo">MongoDB &amp; Tự cập nhật OTA</button>')
                  : '') +
              '</div>' +
            '</details>' +
            '<button type="button" class="btn btn-sm btn-outline" id="btnOvOpenFullDevices">Mở mục Thiết bị</button>' +
          '</div>' +
        '</div>' +
        zoneSwitchHtml +
        (devs.length === 0
          ? '<div class="ux-state-box">Chưa có TV Box nào kết nối vào Server. Bấm <b>+ Setup trọn gói Box</b> hoặc <b>+ Ghép mã 6 số</b> để bắt đầu.</div>'
          : (sorted.length === 0 && UX.ovDeckFilter !== 'ALL'
              ? (pendingZoneHtml || completedZoneHtml || '<div class="ux-state-box">Không có TV Box nào khớp bộ lọc hiện tại.</div>')
              : (sorted.length === 0
                  ? '<div class="ux-state-box">Không có TV Box nào khớp từ khóa tìm kiếm hiện tại.</div>'
                  : ('<div class="ux-ov-two-zones-wrap">' + pendingZoneHtml + completedZoneHtml + '</div>')))) +
      '</div>';

    deck.querySelectorAll('[data-ov-qa]').forEach(function (btn) {
      btn.onclick = async function () {
        const act = btn.getAttribute('data-ov-qa');
        if (act === 'setup') core.openQuickSetupModal({ addNew: true });
        else if (act === 'pair') openPairBoxModal(core);
        else if (act === 'excel') core.openBulkExcelSetupModal();
        else if (act === 'autoheal') await runFleetAutoHeal(core, 'all', btn);
        else if (act === 'sites') UX.navigate('devices', { devicesSubView: 'SITES' });
        else if (act === 'dossier2d') {
          if (UX.modules.devices && UX.modules.devices.open2dHandoverDossier) {
            UX.modules.devices.open2dHandoverDossier({ devs: devs, title: 'Toàn hệ thống CMIS (' + num(devs.length) + ' TV Box)', area: 'Biên bản nghiệm thu tổng hợp toàn mạng lưới' });
          }
        }
        else if (act === 'table') UX.navigate('devices', { devicesSubView: 'TABLE' });
        else if (act === 'csv') triggerFleetCsvExport(core);
        else if (act === 'newzone') {
          UX.navigate('zones');
          if (UX.modules.regions && UX.modules.regions.openZoneModal) UX.modules.regions.openZoneModal(null);
        } else if (act === 'tree') UX.navigate('unitsTree');
        else if (act === 'topo') UX.navigate('topo');
        else if (act === 'wall') UX.navigate('wall');
        else if (act === 'events') UX.navigate('events');
        else if (act === 'mongo') UX.navigate('remote');
        else if (act === 'backup') {
          btn.disabled = true;
          const res = await core.api('POST', '/api/admin/backups/create', {});
          btn.disabled = false;
          if (res && res.ok) {
            core.toast(res.message || 'Đã tạo bản sao lưu trực tiếp trên ổ cứng Server!');
            core.refreshOverview();
          }
        }
      };
    });

    deck.querySelectorAll('[data-ov-flt]').forEach(function (btn) {
      btn.onclick = function () {
        UX.ovDeckFilter = btn.getAttribute('data-ov-flt') || 'ALL';
        renderOverviewCommandDeck(core, true);
      };
    });
    deck.querySelectorAll('[data-ov-app]').forEach(function (btn) {
      btn.onclick = function () {
        UX.ovAppFilter = btn.getAttribute('data-ov-app') || 'ALL';
        renderOverviewCommandDeck(core, true);
      };
    });
    deck.querySelectorAll('[data-ov-setup-app]').forEach(function (btn) {
      btn.onclick = function () {
        const appCat = btn.getAttribute('data-ov-setup-app') || 'TV_BOX';
        core.openQuickSetupModal({ addNew: true, deviceCategory: appCat });
      };
    });
    deck.querySelectorAll('[data-ov-jump-app]').forEach(function (btn) {
      btn.onclick = function () {
        const appCat = btn.getAttribute('data-ov-jump-app') || 'ALL';
        if (UX.modules.devices && UX.modules.devices.applyQuickPreset) {
          UX.modules.devices.applyQuickPreset({ cat: appCat, subView: 'CONSOLE' });
        } else {
          UX.navigate('devices', { devicesSubView: 'CONSOLE' });
        }
      };
    });
    deck.querySelectorAll('[data-ov-viewmode]').forEach(function (btn) {
      btn.onclick = function () {
        const nextM = btn.getAttribute('data-ov-viewmode') === 'table' ? 'table' : 'cards';
        UX.ovDeckViewMode = nextM;
        try { localStorage.setItem('cmis_ov_deck_view', nextM); } catch (_) {}
        renderOverviewCommandDeck(core, true);
      };
    });

    const sInp = document.getElementById('uxOvFleetSearch');
    if (sInp) {
      sInp.oninput = function () {
        UX.ovDeckQuery = sInp.value || '';
        const pos = sInp.selectionStart;
        renderOverviewCommandDeck(core, true);
        const nextInp = document.getElementById('uxOvFleetSearch');
        if (nextInp && typeof nextInp.focus === 'function') {
          nextInp.focus();
          try { nextInp.setSelectionRange(pos, pos); } catch (_) {}
        }
      };
    }

    const fullBtn = document.getElementById('btnOvOpenFullDevices');
    if (fullBtn) {
      fullBtn.onclick = function () { UX.navigate('devices', { devicesSubView: 'CONSOLE' }); };
    }
    const healBtn = document.getElementById('btnOvRunAutoHeal');
    if (healBtn) {
      healBtn.onclick = function () { runFleetAutoHeal(core, 'all', healBtn); };
    }
    const unsetupBtn = document.getElementById('btnOvFilterUnsetup');
    if (unsetupBtn) {
      unsetupBtn.onclick = function () {
        UX.ovDeckFilter = 'UNSETUP';
        renderOverviewCommandDeck(core, true);
      };
    }
    const openAssignWsBtn = document.getElementById('btnOvOpenAssignWorkspace');
    if (openAssignWsBtn) {
      openAssignWsBtn.onclick = function () {
        UX.navigate('devices', { devicesSubView: 'ASSIGN' });
      };
    }
    const ovDosBtn = document.getElementById('btnOvDossier2d');
    if (ovDosBtn) {
      ovDosBtn.onclick = function () {
        if (UX.modules.devices && UX.modules.devices.open2dHandoverDossier) {
          UX.modules.devices.open2dHandoverDossier({ devs: devs, title: 'Toàn hệ thống CMIS (' + num(devs.length) + ' TV Box)', area: 'Biên bản nghiệm thu tổng hợp toàn mạng lưới' });
        }
      };
    }
    const diagBtn = document.getElementById('btnOvGoDiagnostics');
    if (diagBtn) {
      diagBtn.onclick = function () { UX.navigate('alerts'); };
    }

    deck.querySelectorAll('[data-ov-act]').forEach(function (btn) {
      btn.onclick = async function (ev) {
        ev.stopPropagation();
        const act = btn.getAttribute('data-ov-act');
        const devId = btn.getAttribute('data-dev');
        const d = core.findDeviceFast(devId);
        if (!d) return;
        const isPz = core.isPaluzzBox(d);
        if (act === 'control') {
          UX.deviceDetailTab = 'control';
          core.jumpToFleetDevice(d.deviceId);
        } else if (act === 'localhost') {
          UX.deviceDetailTab = 'localhost';
          core.jumpToFleetDevice(d.deviceId);
          if (UX.modules.devices && UX.modules.devices.setDetailTab) {
            UX.modules.devices.setDetailTab('localhost');
          }
        } else if (act === 'screen') {
          openLiveTvLightboxModal(core, d);
        } else if (act === 'a11y') {
          btn.disabled = true;
          const r = await core.api('POST', '/api/admin/devices/' + encodeURIComponent(d.deviceId) + '/command', {
            commandType: isPz ? 'chamcong' : 'action',
            payload: { action: 'open_accessibility', payload: {} }
          });
          btn.disabled = false;
          if (r) core.toast(r.message || 'Đã mở trang Trợ năng trên màn hình TV Box.');
        } else if (act === 'home_os') {
          btn.disabled = true;
          const r = await core.api('POST', '/api/admin/devices/' + encodeURIComponent(d.deviceId) + '/command', {
            commandType: isPz ? 'chamcong' : 'action',
            payload: { action: 'set_system_home', payload: { enabled: true, interactive: true } }
          });
          btn.disabled = false;
          if (r) core.toast(r.message || 'Đã gửi lệnh đặt App làm Giao diện Hệ thống trên TV Box.');
        } else if (act === 'run_now') {
          btn.disabled = true;
          const cmdBody = isPz
            ? { commandType: 'chamcong', payload: { action: d.attendanceRunning ? 'stop_attendance' : 'start_attendance', payload: {} } }
            : { commandType: 'action', payload: { action: 'connect_now', payload: {} } };
          const r = await core.api('POST', '/api/admin/devices/' + encodeURIComponent(d.deviceId) + '/command', cmdBody);
          btn.disabled = false;
          if (r) {
            core.toast(r.message || 'Đã gửi lệnh điều khiển trực tiếp xuống TV Box.');
            core.refreshOverview();
          }
        } else if (act === 'dossier2d') {
          if (UX.modules.devices && UX.modules.devices.open2dHandoverDossier) {
            UX.modules.devices.open2dHandoverDossier({ dev: d });
          }
        } else if (act === 'setup') {
          core.openQuickSetupModal({ dev: d });
        } else if (act === 'reboot') {
          core.openBoxSystemResetModal(d);
        }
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
        { title: '1. Tổng quan vận hành', sub: 'Bảng tổng quan, lộ trình 4 bước & danh sách Box nhanh', kw: 'tong quan overview trang chu', run: function () { UX.navigate('overview'); } },
        { title: '2. Thiết bị › Danh sách & Điều khiển', sub: 'Điều khiển từ xa, màn hình trực tiếp, Localhost 1:1, cấu hình', kw: 'thiet bi danh sach dieu khien tv box', run: function () { UX.navigate('devices', { devicesSubView: 'CONSOLE' }); } },
        { title: '2. Thiết bị › Theo Điểm / Phân hiệu', sub: 'Ma trận kiểm soát hàng trăm trường/phân hiệu, nhận diện mất điện toàn điểm & chọn cả điểm 1 chạm', kw: 'theo diem phan hieu truong co so ma tran da diem sites campus', run: function () { UX.navigate('devices', { devicesSubView: 'SITES' }); } },
        { title: '2. Thiết bị › Bảng 5.000+ máy', sub: 'Quản lý bảng lớn, lọc nhiều tiêu chí & thao tác hàng loạt', kw: 'bang 5000 may hang loat table batch', run: function () { UX.navigate('devices', { devicesSubView: 'TABLE' }); } },
        { title: 'Lọc chuyên sâu › Máy thiếu Toàn quyền / Trợ năng', sub: 'Tìm tất cả TV Box chưa bật Trợ năng hoặc thiếu quyền bắt buộc 24/7', kw: 'loc thieu quyen tro nang a11y quyen:thieu', run: function () { if (UX.modules.devices && UX.modules.devices.applyQuickPreset) UX.modules.devices.applyQuickPreset({ facet: 'NO_PERM' }); else UX.navigate('devices'); } },
        { title: 'Lọc chuyên sâu › Điểm mất tín hiệu toàn bộ (0%)', sub: 'Kiểm tra các trường/phân hiệu mất kết nối 100% TV Box (nghi mất điện/mạng trường)', kw: 'diem mat tin hieu toan bo mat dien mang truong 0%', run: function () { if (UX.modules.devices && UX.modules.devices.openSitesWithHealth) UX.modules.devices.openSitesWithHealth('DOWN_ALL'); else UX.navigate('devices', { devicesSubView: 'SITES' }); } },
        { title: 'Lọc chuyên sâu › Máy rớt / thiếu Máy quét', sub: 'Tìm các TV Box đang bật nhưng mất kết nối đầu đọc thẻ USB hoặc máy Khuôn mặt/Vân tay', kw: 'rot thieu may quet dau doc hikvision fkattend quet:loi', run: function () { if (UX.modules.devices && UX.modules.devices.applyQuickPreset) UX.modules.devices.applyQuickPreset({ facet: 'SCAN_ERR' }); else UX.navigate('devices'); } },
        { title: 'Lọc chuyên sâu › Máy tồn dữ liệu Offline chờ đẩy', sub: 'Tìm các TV Box còn bản ghi chấm công/quẹt thẻ lưu tạm chưa đồng bộ hết', kw: 'ton du lieu offline cho day bu sync ton:>0', run: function () { if (UX.modules.devices && UX.modules.devices.applyQuickPreset) UX.modules.devices.applyQuickPreset({ facet: 'PENDING_SYNC' }); else UX.navigate('devices'); } },
        { title: '3. Khu vực › Vùng quản lý', sub: 'Phân chia cụm Tỉnh/Xã, giao Kỹ thuật viên phụ trách', kw: 'vung quan ly khu vuc mien tinh xa', run: function () { UX.navigate('zones'); } },
        { title: '3. Khu vực › Cây đơn vị 4 cấp', sub: 'Tỉnh/Thành › Xã/Phường › Trường › Phân hiệu', kw: 'cay don vi truong phan hieu co so', run: function () { UX.navigate('unitsTree'); } },
        { title: '3. Khu vực › Báo cáo khu vực', sub: 'So sánh tỷ lệ trực tuyến theo Vùng & xuất CSV', kw: 'bao cao khu vuc thong ke xuat csv', run: function () { UX.navigate('zoneReport'); } },
        { title: '4. Giám sát › Bản đồ vị trí', sub: 'Theo dõi phân hiệu trực quan trên bản đồ', kw: 'ban do vi tri map', run: function () { UX.navigate('map'); } },
        { title: '4. Giám sát › Sơ đồ mạng LAN', sub: 'Cây kết nối Server — Switch LAN — TV Box — Máy quét', kw: 'so do mang lan topology switch may quet', run: function () { UX.navigate('topo'); } },
        { title: 'Thư viện 4 Bản vẽ Sơ đồ Kỹ thuật 2D Chuẩn (.svg)', sub: 'Bản vẽ 2D bật Trợ năng trên Box, Mặt bằng Cổng trường & Kiến trúc Đa điểm 5 cấp', kw: 'so do 2d ban ve hinh anh ky thuat tro nang mat bang cong truong blueprint svg', run: function () { if (core.openWiringBlueprintModal) core.openWiringBlueprintModal('onbox'); } },
        { title: 'Xuất Hồ sơ & Biên bản Nghiệm thu 2D (In A4 / PDF / .html)', sub: 'Bảng kiểm tra 6 tiêu chí lắp đặt, Báo Đỏ máy thiếu 2 trụ cột (Trợ năng & Giao diện Hệ thống) kèm 2 sơ đồ 2D', kw: 'ho so bien ban nghiem thu 2d in a4 pdf ban giao lap dat he dieu hanh', run: function () { const list = (core.state && core.state.overview && core.state.overview.devices) || []; if (UX.modules.devices && UX.modules.devices.open2dHandoverDossier) UX.modules.devices.open2dHandoverDossier({ devs: list, title: 'Toàn hệ thống CMIS (' + list.length + ' TV Box)', area: 'Hồ sơ nghiệm thu lắp đặt 2D toàn mạng' }); } },
        { title: '4. Giám sát › Màn hình trực tiếp (TV Wall)', sub: 'Xem đồng thời nhiều màn hình TV Box theo yêu cầu', kw: 'tv wall man hinh truc tiep', run: function () { UX.navigate('wall'); } },
        { title: '5. Cảnh báo & Chẩn đoán sự cố', sub: 'Danh sách cảnh báo mất mạng, đầu đọc thẻ, máy chấm công', kw: 'canh bao loi su co chan doan alert', run: function () { UX.navigate('alerts'); } },
        { title: '5. Lịch sử lệnh điều khiển', sub: 'Tra cứu trạng thái các lệnh đã gửi xuống TV Box', kw: 'lich su lenh command queue', run: function () { UX.navigate('commands'); } },
        { title: '5. Nhật ký hệ thống & Kiểm toán', sub: 'Sự kiện hệ thống, nhật ký máy chủ & kiểm toán bảo mật', kw: 'nhat ky he thong audit log su kien', run: function () { UX.navigate('events'); } },
        { title: '6. Tài khoản của tôi · Đổi mật khẩu · 2FA · Sáng/Tối', sub: 'Bảo mật cá nhân, mã OTP 2 lớp & giao diện hiển thị', kw: 'tai khoan mat khau 2fa otp giao dien sang toi profile', run: function () { UX.navigate('profile'); } },
        { title: 'Xuất danh sách TV Box (.csv)', sub: 'Tải bảng kiểm kê thiết bị mở bằng Excel', kw: 'xuat excel csv danh sach thiet bi', run: function () { triggerFleetCsvExport(core); } }
      ];
      if (canOp) {
        cmds.unshift(
          { title: '+ Setup trọn gói TV Box (4 cấp + Tài khoản)', sub: 'Gán trường/phân hiệu và nạp tài khoản đăng nhập cho Box', kw: 'setup tron goi cai dat them box moi', run: function () { core.openQuickSetupModal({ addNew: true }); } },
          { title: '+ Ghép TV Box bằng Mã 6 số', sub: 'Nhập mã 6 số đang hiện trên màn hình TV tại trường', kw: 'ghep ma 6 so pair them tv box', run: function () { openPairBoxModal(core); } },
          { title: 'Nhập hàng loạt từ Excel / CSV', sub: 'Dán bảng Excel 10 cột để tạo đơn vị & nạp cấu hình hàng loạt', kw: 'nhap excel csv bulk import hang loat', run: function () { core.openBulkExcelSetupModal(); } },
          { title: 'Tự khắc phục sự cố từ xa (Auto-Heal)', sub: 'Tự động bật Trợ năng, bật lại trực 24/7 và đẩy bù dữ liệu tồn cho các Box đang bật', kw: 'auto heal tu khac phuc su co tu chua loi tro nang', run: function () { runFleetAutoHeal(core, 'all', null); } },
          { title: '+ Tạo Trường mới', sub: 'Tạo Trường / Đơn vị trước rồi mới thêm và chọn các Phân hiệu trực thuộc', kw: 'tao truong moi don vi phan hieu co so', run: function () { if (core.openCreateSchoolModal) core.openCreateSchoolModal(); else UX.navigate('unitsTree'); } }
        );
      }
      if (canAdm) {
        cmds.push(
          { title: '6. Hệ thống · MongoDB · Tự cập nhật GitHub OTA · Sao lưu', sub: 'Bảng trực quan Máy chủ 24/7, Tên miền cmis.io.vn, MongoDB & Sao lưu', kw: 'he thong server mongodb database github ota tu cap nhat sao luu backup tunnel cmis.io.vn', run: function () { UX.navigate('remote'); } },
          { title: '6. Người dùng & Phân quyền theo Khu vực', sub: 'Tạo tài khoản Admin, Kỹ thuật vận hành, Chỉ xem & giao Vùng/Tỉnh', kw: 'nguoi dung tai khoan phan quyen admin operator viewer user', run: function () { UX.navigate('users'); } },
          { title: '6. Trung tâm Bảo mật & Phiên đăng nhập', sub: 'Kiểm tra chuỗi băm Audit, khóa IP, quản lý phiên & duyệt Box mới', kw: 'bao mat phien dang nhap ip audit security', run: function () { UX.navigate('security'); } }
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

      // 1. Vùng quản lý khớp từ khóa
      const zones = (Array.isArray(U.zones) ? U.zones : []).filter(function (z) {
        return z && matchAllWords((z.name || '') + ' ' + (z.code || '') + ' ' + (z.managerName || '') + ' ' + (z.note || ''), qNorm);
      }).slice(0, 4);

      // 2. Điểm / Trường & Phân hiệu khớp từ khóa (tổng hợp số Box bật / tổng trực tiếp)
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

      // 3. Sự cố / Cảnh báo đang mở khớp từ khóa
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
        ? allCmds.filter(function (c) {
            return matchAllWords(c.title + ' ' + c.sub + ' ' + c.kw, q);
          }).slice(0, 6)
        : allCmds.slice(0, 8);

      removeNodeSafe(document.getElementById('uxGlobalMultiSiteMatches'));
      removeNodeSafe(document.getElementById('uxGlobalQuickCommands'));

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
            const a = ms.alerts[Number(btn.getAttribute('data-ux-galert'))];
            closeOmnibox();
            if (a && a.deviceId && core.jumpToFleetDevice) {
              core.jumpToFleetDevice(a.deviceId);
            } else {
              UX.navigate('alerts');
            }
          });
        });
      }

      if (!matched.length) return;

      const wrap = document.createElement('div');
      wrap.id = 'uxGlobalQuickCommands';
      wrap.className = 'ux-gsearch-cmds';
      wrap.innerHTML =
        '<div class="ux-gsearch-sec">' + (q ? 'Chức năng &amp; Bộ lọc thông minh khớp từ khóa' : 'Chuyển nhanh chức năng &amp; Bộ lọc chuyên sâu (Gõ từ khóa, ID, IP hoặc chọn ngay)') + '</div>' +
        matched.map(function (c, idx) {
          return '<button type="button" class="cmis-gres-item ux-gsearch-cmd-btn" data-ux-gcmd="' + idx + '">' +
            '<span class="tag tag-info" style="font-size:0.68rem;padding:1px 6px;flex-shrink:0">Lệnh nhanh</span>' +
            '<div style="min-width:0;flex:1">' +
              '<b style="display:block;font-size:0.81rem">' + core.escHtml(c.title) + '</b>' +
              '<span class="panel-sub" style="display:block;font-size:0.72rem">' + core.escHtml(c.sub) + '</span>' +
            '</div>' +
          '</button>';
        }).join('');

      if (!q) {
        box.innerHTML = '';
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
      if (!(inp.value || '').trim()) {
        renderCommandMatches();
      }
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

  function syncPillarActiveButtons(pillar) {
    document.querySelectorAll('[data-ux-pillar]').forEach(function (btn) {
      const isAct = btn.getAttribute('data-ux-pillar') === pillar;
      btn.classList.toggle('is-active', isAct);
      if (isAct) btn.setAttribute('aria-current', 'page');
      else btn.removeAttribute('aria-current');
    });
    if (window.__CMIS_CORE__) {
      syncSidebarCountsAndSubNav(window.__CMIS_CORE__);
    }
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
    syncSidebarCountsAndSubNav(core);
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
    document.documentElement.setAttribute('data-ux-pillar', targetPillar);
    core.toggleMobileSidebar(false);
    hideAllWorkspaceSections();
    syncPillarActiveButtons(targetPillar);

    if (targetPillar === 'overview') {
      core.state.mainTab = 'overview';
      const sec = document.getElementById('main-tab-overview');
      if (sec) sec.hidden = false;
      core.state.renderSigs['cmisOverviewTab'] = '';
      core.renderCmisOverviewTab();
      // Khôi phục tức thì Thanh trạng thái Server, Dải Vùng quản lý & Bảng điều hành nhanh TV Box (0 nhấp nháy)
      if (UX.modules.settings && UX.modules.settings.onRenderAll) UX.modules.settings.onRenderAll();
      if (UX.modules.regions && UX.modules.regions.onRenderAll) UX.modules.regions.onRenderAll();
      renderOverviewCommandDeck(core, true);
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
    if (UX.modules.guide && UX.modules.guide.onNavigate) UX.modules.guide.onNavigate();
    syncSidebarCountsAndSubNav(core);
    UX.enforceUnifiedRbac(core);
    if (UX.motion && UX.motion.onRouteChanged) UX.motion.onRouteChanged(targetPillar);
  };

  // ==================== GOOGLE M3 EXPRESSIVE MOTION ENGINE (v5.8.0) ====================
  const motionEngine = (UX.motion = {
    isReducedMotion: function () {
      try {
        if (document.documentElement && document.documentElement.getAttribute('data-motion') === 'reduced') {
          return true;
        }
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
      }, 480);
    },
    stampStaggerAndReveal: function (scopeEl, replayPane) {
      if (typeof document === 'undefined' || typeof document.querySelectorAll !== 'function') return;
      if (motionEngine.isReducedMotion()) return;
      const root = scopeEl || document;
      if (replayPane && scopeEl && scopeEl.classList) {
        scopeEl.classList.remove('is-pane-entering');
        void scopeEl.offsetWidth;
        scopeEl.classList.add('is-pane-entering');
      }
      if (!root || typeof root.querySelectorAll !== 'function') return;
      const cards = root.querySelectorAll(
        '.cmis-kpi-box, .kpi-card, .ux-site-kpi-card, .ux-ov-box-card, .ux-ov-zone-card, .ux-site-card, .wall-card, .ux-feat-card, .cmis-guide-tour-btn'
      );
      let visibleIdx = 0;
      for (let i = 0; i < cards.length && visibleIdx < 14; i++) {
        const c = cards[i];
        if (!c || c.hidden || (c.offsetParent === null && typeof window !== 'undefined')) continue;
        if (c.style && typeof c.style.setProperty === 'function') {
          c.style.setProperty('--stagger-idx', String(visibleIdx));
        }
        if (c.classList && !c.getAttribute('data-ux-staggered')) {
          c.setAttribute('data-ux-staggered', '1');
          c.classList.add('is-stagger-card');
        } else if (replayPane && c.classList) {
          c.classList.remove('is-stagger-card');
          void c.offsetWidth;
          c.classList.add('is-stagger-card');
        }
        visibleIdx++;
      }
    },
    resolveActivePaneElement: function (pillar) {
      if (typeof document === 'undefined') return null;
      const p = pillar || UX.activePillar;
      const candidates = p === 'overview'
        ? ['main-tab-overview']
        : (p === 'devices'
          ? ['main-tab-fleet', 'main-tab-assign']
          : (p === 'units'
            ? ['uxZonesPane', 'main-tab-units', 'uxZoneReportPane']
            : (p === 'monitoring'
              ? ['main-tab-map', 'main-tab-wall']
              : (p === 'alerts'
                ? ['main-tab-alerts', 'main-tab-commands', 'uxSystemEventsPane']
                : ['uxPersonalProfilePane', 'main-tab-remote', 'main-tab-users', 'main-tab-security']))));
      for (let i = 0; i < candidates.length; i++) {
        const el = document.getElementById(candidates[i]);
        if (el && !el.hidden) return el;
      }
      return null;
    },
    onRouteChanged: function (pillar) {
      motionEngine.triggerRouteProgress();
      const pane = motionEngine.resolveActivePaneElement(pillar);
      motionEngine.stampStaggerAndReveal(pane || document, true);
    },
    tweenKpiNumbers: function () {
      if (typeof document === 'undefined' || typeof document.querySelectorAll !== 'function') return;
      const els = document.querySelectorAll('.cmis-kpi-val, .kpi-value, .ux-site-kpi-val');
      const reduced = motionEngine.isReducedMotion() || (typeof document.hidden === 'boolean' && document.hidden);
      const raf = (typeof window !== 'undefined' && window.requestAnimationFrame) ? window.requestAnimationFrame : null;
      for (let i = 0; i < els.length; i++) {
        const el = els[i];
        if (!el) continue;
        const rawTxt = String(el.textContent || '').trim();
        if (!/^\d[\d.,]*$/.test(rawTxt)) continue;
        const nextVal = Number(rawTxt.replace(/[.,]/g, ''));
        if (!Number.isFinite(nextVal)) continue;
        const prevAttr = el.getAttribute ? el.getAttribute('data-ux-kpi-num') : null;
        if (el.setAttribute) el.setAttribute('data-ux-kpi-num', String(nextVal));
        if (prevAttr === null) continue;
        const prevVal = Number(prevAttr);
        if (!Number.isFinite(prevVal) || prevVal === nextVal) continue;
        const box = el.closest ? (el.closest('.cmis-kpi-box, .kpi-card, .ux-site-kpi-card') || el) : el;
        if (box && box.classList && !reduced) {
          box.classList.remove('is-kpi-updated');
          void box.offsetWidth;
          box.classList.add('is-kpi-updated');
        }
        if (reduced || !raf) continue;
        const useFmt = rawTxt.indexOf('.') >= 0 || rawTxt.indexOf(',') >= 0 || nextVal >= 1000;
        const startTs = (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();
        const dur = 340;
        (function animateCell(node, fromN, toN, formatted, t0) {
          function step(nowTs) {
            const cur = (typeof nowTs === 'number' && nowTs >= t0) ? nowTs : Date.now();
            const p = Math.min(1, Math.max(0, (cur - t0) / dur));
            const eased = 1 - Math.pow(1 - p, 3);
            const val = Math.round(fromN + (toN - fromN) * eased);
            if (p < 1 && node.getAttribute && node.getAttribute('data-ux-kpi-num') === String(toN)) {
              node.textContent = formatted ? val.toLocaleString('vi-VN') : String(val);
              raf(step);
            } else if (node.getAttribute && node.getAttribute('data-ux-kpi-num') === String(toN)) {
              node.textContent = formatted ? toN.toLocaleString('vi-VN') : String(toN);
            }
          }
          raf(step);
        })(el, prevVal, nextVal, useFmt, startTs);
      }
    },
    spawnPointerRipple: function (target, clientX, clientY) {
      if (!target || motionEngine.isReducedMotion() || typeof document.createElement !== 'function') return;
      if (target.disabled || (target.classList && target.classList.contains('is-busy'))) return;
      if (typeof target.getBoundingClientRect !== 'function') return;
      const rect = target.getBoundingClientRect();
      if (!rect || rect.width <= 0 || rect.height <= 0) return;
      const wave = document.createElement('span');
      wave.className = 'm3-ripple-wave';
      const size = Math.max(rect.width, rect.height) * 1.15;
      const x = (typeof clientX === 'number' && clientX > 0) ? (clientX - rect.left) : (rect.width / 2);
      const y = (typeof clientY === 'number' && clientY > 0) ? (clientY - rect.top) : (rect.height / 2);
      wave.style.width = Math.round(size) + 'px';
      wave.style.height = Math.round(size) + 'px';
      wave.style.left = Math.round(x) + 'px';
      wave.style.top = Math.round(y) + 'px';
      target.appendChild(wave);
      setTimeout(function () { removeNodeSafe(wave); }, 520);
    },
    spawnTvTapRadar: function (frameEl, clientX, clientY) {
      if (!frameEl || motionEngine.isReducedMotion() || typeof document.createElement !== 'function') return;
      if (typeof frameEl.getBoundingClientRect !== 'function') return;
      const rect = frameEl.getBoundingClientRect();
      if (!rect || rect.width <= 0 || rect.height <= 0) return;
      const ring = document.createElement('span');
      ring.className = 'ux-tv-tap-ripple';
      ring.style.left = Math.round(clientX - rect.left) + 'px';
      ring.style.top = Math.round(clientY - rect.top) + 'px';
      frameEl.appendChild(ring);
      setTimeout(function () { removeNodeSafe(ring); }, 540);
    },
    previewStudioMotion: function () {
      motionEngine.triggerRouteProgress();
      const panel = typeof document !== 'undefined' ? document.getElementById('uxDesignSystemStudioPanel') : null;
      motionEngine.stampStaggerAndReveal(panel || document, true);
      if (panel && typeof panel.querySelectorAll === 'function') {
        panel.querySelectorAll('.ux-step-legend-pill, .ux-ds-illu-card').forEach(function (el, idx) {
          if (el.style && typeof el.style.setProperty === 'function') el.style.setProperty('--stagger-idx', String(idx));
          if (el.classList) {
            el.classList.remove('is-stagger-card');
            void el.offsetWidth;
            el.classList.add('is-stagger-card');
          }
        });
      }
    },
    bindInteractions: function () {
      if (typeof document === 'undefined' || document.__cmisMotionBound) return;
      document.__cmisMotionBound = true;
      motionEngine.ensureProgressBar();

      document.addEventListener('pointerdown', function (ev) {
        if (!ev || (typeof ev.button === 'number' && ev.button !== 0)) return;
        const t = ev.target;
        if (!t || typeof t.closest !== 'function') return;
        const tvFrame = t.closest('#uxTvLightboxFrame, #liveScreenWrap, #ccLiveScreenWrap');
        if (tvFrame && !t.closest('button, a, input, select')) {
          motionEngine.spawnTvTapRadar(tvFrame, ev.clientX, ev.clientY);
        }
        const btn = t.closest(
          '.btn, .dev-mini-btn, .cmis-nav-btn, .ux-side-sub-btn, .ux-tab-btn, .ux-dev-tab, .ux-theme-opt, details.ux-drop > summary, .cmis-kpi-box.is-link, .ux-ov-zone-card'
        );
        if (btn) {
          motionEngine.spawnPointerRipple(btn, ev.clientX, ev.clientY);
        }
      }, { passive: true });

      document.addEventListener('click', function (ev) {
        const t = ev && ev.target;
        if (!t || typeof t.closest !== 'function') return;
        const subTabBtn = t.closest('.ux-tab-btn, .ux-dev-tab, .ux-ov-view-seg button, [data-guide-tab]');
        if (subTabBtn) {
          setTimeout(function () {
            const pane = motionEngine.resolveActivePaneElement(UX.activePillar);
            motionEngine.stampStaggerAndReveal(pane || document, false);
          }, 16);
        }
      });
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
          // Nếu bấm vào 1 mục lệnh trong .ux-drop-menu (không phải summary hay ô nhập), tự đóng gọn menu sau khi xử lý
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
    buildSixPillarNavigation(core);
    setupGlobalQuickCommands(core);

    // Chuyển mọi lời gọi switchMainTab(...) trong lõi sang router 6 mục mới
    core.setSwitchMainTabDelegate(function (tabName, opts) {
      UX.navigate(tabName, opts);
    });

    // Khởi tạo các module chức năng theo đúng thứ tự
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
      if (UX.modules.settings && UX.modules.settings.onRenderAll) UX.modules.settings.onRenderAll();
      if (UX.modules.guide && UX.modules.guide.onRenderAll) UX.modules.guide.onRenderAll();
      if (UX.modules.regions && UX.modules.regions.onRenderAll) UX.modules.regions.onRenderAll();
      renderOverviewCommandDeck(core, false);
      syncSidebarCountsAndSubNav(core);
      UX.enforceUnifiedRbac(core);
      motionEngine.stampStaggerAndReveal(motionEngine.resolveActivePaneElement(UX.activePillar) || document, false);
      motionEngine.tweenKpiNumbers();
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

  UX.openPairBoxModal = function () { openPairBoxModal(window.__CMIS_CORE__); };
  UX.triggerFleetCsvExport = function () { triggerFleetCsvExport(window.__CMIS_CORE__); };
  UX.openLiveTvLightbox = function (devId) { openLiveTvLightboxModal(window.__CMIS_CORE__, devId); };
  UX.runFleetAutoHeal = function (scope, btn) { return runFleetAutoHeal(window.__CMIS_CORE__, scope, btn); };

  window.addEventListener('cmis-core-ready', function () {
    if (window.__CMIS_CORE__) UX.bootstrap();
  });
  document.addEventListener('DOMContentLoaded', function () {
    if (window.__CMIS_CORE__) UX.bootstrap();
  });
})();
