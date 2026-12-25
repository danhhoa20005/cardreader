/* ============================================================================
 * MODULE 2: UNIFIED DEVICE WORKSPACE
 * - Consolidates Fleet Console + 5,000+ Table + Batch Assign under Pillar 2 (Thiết bị)
 * - Adds Top Unified Quick-Filter & Management Toolbar (#uxDevicesQuickToolbar)
 * - Adds Compact Device Quick-Summary & Direct-Action Strip (#uxDevQuickSummaryStrip)
 * - Unifies 100% single-Box actions inside a clean 4-Tab Device Detail Workspace:
 *     1. Điều khiển  2. Giao diện gốc 1:1  3. Cấu hình & Cập nhật  4. Lịch sử & Kỹ thuật
 * ============================================================================ */
(function () {
  'use strict';
  const UX = window.__CMIS_UX__;
  if (!UX) return;

  let core = null;
  let lastHistoryDevKey = '';
  let historyCache = { key: '', items: [], loading: false };

  function ensureDevicesModeHeader() {
    const fleetSec = document.getElementById('main-tab-fleet');
    if (!fleetSec) return;
    const oldConsoleBtn = document.getElementById('btnFleetSubModeConsole');
    const oldTableBtn = document.getElementById('btnFleetSubModeTable');
    if (oldConsoleBtn && !document.getElementById('btnFleetSubModeAssign')) {
      oldConsoleBtn.textContent = 'Danh sách & Điều khiển';
      if (oldTableBtn) oldTableBtn.textContent = 'Bảng 5.000+ máy';
      const switchWrap = oldConsoleBtn.parentElement;
      if (switchWrap) {
        const assignBtn = document.createElement('button');
        assignBtn.id = 'btnFleetSubModeAssign';
        assignBtn.type = 'button';
        assignBtn.className = 'box-mode-btn';
        assignBtn.setAttribute('data-min-role', 'operator');
        assignBtn.innerHTML = 'Chờ gán phân hiệu <span id="uxAssignSubCount" class="ux-tab-pill" hidden>0</span>';
        assignBtn.addEventListener('click', function () {
          UX.navigate('devices', { devicesSubView: 'ASSIGN' });
        });
        switchWrap.appendChild(assignBtn);
      }

      oldConsoleBtn.onclick = function () {
        UX.navigate('devices', { devicesSubView: 'CONSOLE' });
      };
      if (oldTableBtn) {
        oldTableBtn.onclick = function () {
          UX.navigate('devices', { devicesSubView: 'TABLE' });
        };
      }
    }
  }

  function ensureDevicesQuickToolbar() {
    const fleetSec = document.getElementById('main-tab-fleet');
    const tblWrap = document.getElementById('cmisDevicesTableModeWrap');
    const splitWrap = document.getElementById('fleetConsoleSplitWrap');
    const anchor = tblWrap || splitWrap;
    if (!fleetSec || !anchor || document.getElementById('uxDevicesQuickToolbar')) return;

    const bar = document.createElement('div');
    bar.id = 'uxDevicesQuickToolbar';
    bar.className = 'panel ux-dev-qbar';
    const bulkBar = document.getElementById('cmisContextualBulkBar');
    if (bulkBar && bulkBar.parentNode === anchor.parentNode) {
      anchor.parentNode.insertBefore(bar, bulkBar);
    } else {
      anchor.parentNode.insertBefore(bar, anchor);
    }
  }

  function renderDevicesQuickToolbar() {
    if (!core || !core.state.overview) return;
    ensureDevicesQuickToolbar();
    const bar = document.getElementById('uxDevicesQuickToolbar');
    if (!bar) return;

    if (UX.devicesSubView === 'ASSIGN') {
      bar.hidden = true;
      return;
    }
    bar.hidden = false;

    const devs = core.state.overview.devices || [];
    const canOp = core.canUserMinRole('operator');
    const isTable = UX.devicesSubView === 'TABLE';
    const T = core.state.cmisDevicesTable || {};
    const curHealth = isTable ? (T.status || '') : (core.state.healthFilter || 'ALL');
    const curCat = isTable ? (T.cat || 'ALL') : (core.state.categoryFilter || 'ALL');

    let onCnt = 0;
    let offCnt = 0;
    let unsetupCnt = 0;
    let maintCnt = 0;
    let cardCnt = 0;
    let pzCnt = 0;
    for (let i = 0; i < devs.length; i++) {
      const d = devs[i];
      if (d.online) onCnt++;
      else offCnt++;
      if (d.maintenance) maintCnt++;
      if (core.isDeviceNeedsSetup && core.isDeviceNeedsSetup(d)) unsetupCnt++;
      if (core.isPaluzzBox(d)) pzCnt++;
      else cardCnt++;
    }

    const sig = JSON.stringify([canOp, isTable, curHealth, curCat, devs.length, onCnt, offCnt, unsetupCnt, maintCnt, cardCnt, pzCnt]);
    if (bar._sig === sig) return;
    bar._sig = sig;

    const num = core.fmtNumVi;
    const isAllActive = (isTable ? !curHealth : curHealth === 'ALL') && curCat === 'ALL';
    const isOnActive = isTable ? curHealth === 'ok' : curHealth === 'ONLINE';
    const isOffActive = isTable ? curHealth === 'down' : curHealth === 'OFFLINE';
    const isSetupActive = isTable ? curHealth === 'pending' : curHealth === 'UNSETUP';
    const isMaintActive = isTable ? curHealth === 'maint' : curHealth === 'MAINT';

    bar.innerHTML =
      '<div class="ux-dev-qbar-filters">' +
        '<button type="button" class="filter-chip' + (isAllActive ? ' is-active' : '') + '" data-ux-dflt="ALL">Tất cả (' + num(devs.length) + ')</button>' +
        '<button type="button" class="filter-chip' + (isOnActive ? ' is-active' : '') + '" data-ux-dflt="ONLINE">Đang bật (' + num(onCnt) + ')</button>' +
        '<button type="button" class="filter-chip' + (isOffActive ? ' is-active' : '') + '" data-ux-dflt="OFFLINE">Mất tín hiệu (' + num(offCnt) + ')</button>' +
        '<button type="button" class="filter-chip' + (isSetupActive ? ' is-active' : '') + '" data-ux-dflt="UNSETUP">Chưa cài xong (' + num(unsetupCnt) + ')</button>' +
        '<button type="button" class="filter-chip' + (isMaintActive ? ' is-active' : '') + '" data-ux-dflt="MAINT">Bảo trì (' + num(maintCnt) + ')</button>' +
        '<span class="ux-bulk-sep" aria-hidden="true"></span>' +
        '<button type="button" class="filter-chip' + (curCat === 'TV_BOX' ? ' is-active' : '') + '" data-ux-dcat="TV_BOX">PM Quẹt thẻ (' + num(cardCnt) + ')</button>' +
        '<button type="button" class="filter-chip' + (curCat === 'PALUZZ_BOX' ? ' is-active' : '') + '" data-ux-dcat="PALUZZ_BOX">PM Chấm công (' + num(pzCnt) + ')</button>' +
      '</div>' +
      '<div class="ux-dev-qbar-actions">' +
        (canOp
          ? ('<button type="button" class="btn btn-sm btn-primary" id="btnUxDevBarQuickSetup">+ Setup trọn gói</button>' +
             '<button type="button" class="btn btn-sm btn-secondary" id="btnUxDevBarPair">+ Ghép mã 6 số</button>' +
             '<button type="button" class="btn btn-sm btn-secondary" id="btnUxDevBarExcel">Nhập Excel/CSV</button>')
          : '') +
        '<button type="button" class="btn btn-sm btn-outline" id="btnUxDevBarExportCsv">Xuất kiểm kê (.csv)</button>' +
        '<button type="button" class="btn btn-sm btn-outline" id="btnUxDevBarRefresh">Làm mới</button>' +
      '</div>';

    bar.querySelectorAll('[data-ux-dflt]').forEach(function (btn) {
      btn.onclick = function () {
        const f = btn.getAttribute('data-ux-dflt');
        if (f === 'ALL') {
          core.state.healthFilter = 'ALL';
          core.state.categoryFilter = 'ALL';
          if (core.state.cmisDevicesTable) {
            core.state.cmisDevicesTable.status = '';
            core.state.cmisDevicesTable.cat = 'ALL';
            core.state.cmisDevicesTable.page = 1;
          }
        } else if (f === 'ONLINE') {
          core.state.healthFilter = 'ONLINE';
          if (core.state.cmisDevicesTable) { core.state.cmisDevicesTable.status = 'ok'; core.state.cmisDevicesTable.page = 1; }
        } else if (f === 'OFFLINE') {
          core.state.healthFilter = 'OFFLINE';
          if (core.state.cmisDevicesTable) { core.state.cmisDevicesTable.status = 'down'; core.state.cmisDevicesTable.page = 1; }
        } else if (f === 'UNSETUP') {
          core.state.healthFilter = 'UNSETUP';
          if (core.state.cmisDevicesTable) { core.state.cmisDevicesTable.status = 'pending'; core.state.cmisDevicesTable.page = 1; }
        } else if (f === 'MAINT') {
          core.state.healthFilter = 'MAINT';
          if (core.state.cmisDevicesTable) { core.state.cmisDevicesTable.status = 'maint'; core.state.cmisDevicesTable.page = 1; }
        }
        core.state.fleetPage = 1;
        core.state.renderSigs['deviceList'] = '';
        bar._sig = '';
        core.renderAll();
      };
    });

    bar.querySelectorAll('[data-ux-dcat]').forEach(function (btn) {
      btn.onclick = function () {
        const c = btn.getAttribute('data-ux-dcat');
        const nextCat = curCat === c ? 'ALL' : c;
        core.state.categoryFilter = nextCat;
        if (core.state.cmisDevicesTable) {
          core.state.cmisDevicesTable.cat = nextCat;
          core.state.cmisDevicesTable.page = 1;
        }
        core.state.fleetPage = 1;
        core.state.renderSigs['deviceList'] = '';
        bar._sig = '';
        core.renderAll();
      };
    });

    const btnSetup = document.getElementById('btnUxDevBarQuickSetup');
    if (btnSetup) btnSetup.onclick = function () { core.openQuickSetupModal({ addNew: true }); };
    const btnPair = document.getElementById('btnUxDevBarPair');
    if (btnPair) btnPair.onclick = function () { if (UX.openPairBoxModal) UX.openPairBoxModal(); };
    const btnExcel = document.getElementById('btnUxDevBarExcel');
    if (btnExcel) btnExcel.onclick = function () { core.openBulkExcelSetupModal(); };
    const btnCsv = document.getElementById('btnUxDevBarExportCsv');
    if (btnCsv) btnCsv.onclick = function () { if (UX.triggerFleetCsvExport) UX.triggerFleetCsvExport(); };
    const btnRef = document.getElementById('btnUxDevBarRefresh');
    if (btnRef) {
      btnRef.onclick = async function () {
        btnRef.disabled = true;
        await core.refreshOverview();
        btnRef.disabled = false;
        core.toast('Đã làm mới danh sách và trạng thái TV Box.');
      };
    }
  }

  function ensureDetailTabsBar() {
    const detailPanel = document.getElementById('deviceDetailPanel');
    const headerCard = document.getElementById('detHeaderCard');
    if (!detailPanel || !headerCard || document.getElementById('cmisDevDetailTabs')) return;

    // Ẩn nút chuyển chế độ 2 mục cũ trên header (đã tích hợp vào 4 tab chuẩn của Chi tiết thiết bị)
    const oldSwitch = document.getElementById('detViewModeSwitch');
    if (oldSwitch) oldSwitch.hidden = true;

    const quickStrip = document.createElement('div');
    quickStrip.id = 'uxDevQuickSummaryStrip';
    quickStrip.className = 'ux-dev-qstrip';
    quickStrip.hidden = true;

    const tabsBar = document.createElement('div');
    tabsBar.id = 'cmisDevDetailTabs';
    tabsBar.className = 'ux-dev-tabs';
    tabsBar.setAttribute('role', 'tablist');
    tabsBar.setAttribute('aria-label', 'Không gian chi tiết TV Box');
    tabsBar.innerHTML =
      '<button type="button" role="tab" class="ux-dev-tab is-active" data-dev-tab="control" aria-selected="true">1. Điều khiển</button>' +
      '<button type="button" role="tab" class="ux-dev-tab" data-dev-tab="localhost" aria-selected="false">2. Giao diện gốc 1:1</button>' +
      '<button type="button" role="tab" class="ux-dev-tab" data-dev-tab="config" aria-selected="false">3. Cấu hình &amp; Cập nhật</button>' +
      '<button type="button" role="tab" class="ux-dev-tab" data-dev-tab="history" aria-selected="false">4. Lịch sử &amp; Kỹ thuật</button>';

    headerCard.insertAdjacentElement('afterend', quickStrip);
    quickStrip.insertAdjacentElement('afterend', tabsBar);

    // Khung Sơ đồ 3 chặng trực quan (Tab 1), Khung thông báo Tab 2 Localhost khi máy tắt, Tab 3 Cấu hình & Tab 4 Lịch sử
    const pipePane = document.createElement('div');
    pipePane.id = 'uxDevVisualPipeline';
    pipePane.className = 'ux-dev-pipeline';
    pipePane.hidden = true;
    tabsBar.insertAdjacentElement('afterend', pipePane);

    const lhFallback = document.createElement('div');
    lhFallback.id = 'uxDevLocalhostFallback';
    lhFallback.hidden = true;

    const cfgPane = document.createElement('div');
    cfgPane.id = 'uxDevConfigPane';
    cfgPane.hidden = true;

    const histPane = document.createElement('div');
    histPane.id = 'uxDevHistoryPane';
    histPane.hidden = true;

    const embedWrap = document.getElementById('liveLocalhostEmbedWrap');
    if (embedWrap && embedWrap.parentNode) {
      embedWrap.parentNode.insertBefore(lhFallback, embedWrap);
      embedWrap.insertAdjacentElement('afterend', cfgPane);
      cfgPane.insertAdjacentElement('afterend', histPane);
    } else {
      detailPanel.appendChild(lhFallback);
      detailPanel.appendChild(cfgPane);
      detailPanel.appendChild(histPane);
    }

    // Bind các nút chụp ảnh / mở trực tiếp ngay trên khung TV Stage
    detailPanel.querySelectorAll('[data-tv-stage-proxy]').forEach(function (b) {
      b.addEventListener('click', function (ev) {
        ev.stopPropagation();
        const targetBtn = document.getElementById(b.getAttribute('data-tv-stage-proxy'));
        if (targetBtn && typeof targetBtn.click === 'function') targetBtn.click();
      });
    });

    tabsBar.querySelectorAll('[data-dev-tab]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        setDeviceDetailTab(btn.getAttribute('data-dev-tab'));
      });
    });
  }

  function getSelectedDeviceObj() {
    if (!core || !core.state.selectedDeviceId) return null;
    const sid = core.state.selectedDeviceId;
    return core.findDeviceFast(sid) ||
      ((core.state.overview && Array.isArray(core.state.overview.devices))
        ? core.state.overview.devices.find(function (d) { return d.deviceId === sid || d.key === sid; }) || null
        : null);
  }

  function renderDeviceQuickSummaryStrip(dev) {
    const strip = document.getElementById('uxDevQuickSummaryStrip');
    if (!strip || !core) return;
    if (!dev) {
      strip.hidden = true;
      strip._sig = '';
      return;
    }
    strip.hidden = false;

    const canOp = core.canUserMinRole('operator');
    const isPz = core.isPaluzzBox(dev);
    const esc = core.escHtml;
    const sid = core.getDevShortId(dev);
    const hwCode = dev.hwBoxId || dev.mac || '—';
    const lanTxt = (dev.lanIp || dev.ip || '—') + (dev.lanPort ? (':' + dev.lanPort) : '');
    const unitTxt = dev.branchId
      ? [dev.provinceName, dev.wardName, dev.schoolName, dev.branchName].filter(Boolean).join(' › ')
      : (dev.schoolGroup || 'Chưa gán đơn vị 4 cấp');
    const acctTxt = dev.loggedInUser || (dev.config && dev.config.username) || 'Chưa nạp tài khoản';
    const a11yOk = Boolean(dev.accessibilityEnabled);
    const a11yTxt = a11yOk ? 'Đã bật' : (dev.accessibilityKnown ? 'Chưa bật' : 'Chưa báo');
    const pwrTxt = dev.rootStatusText || (dev.rooted ? 'Đã Root' : (dev.isDeviceOwner ? 'Device Owner' : 'Tiêu chuẩn'));
    const boxPath = dev.boxConsolePath || ('/box/' + encodeURIComponent(dev.boxSlug || sid) + '/');

    const allDevs = (core.state.overview && Array.isArray(core.state.overview.devices)) ? core.state.overview.devices : [];
    const curIdx = allDevs.findIndex(function (x) { return x.deviceId === dev.deviceId; });
    const hasNeighbors = allDevs.length > 1 && curIdx >= 0;

    const sig = JSON.stringify([
      dev.deviceId, curIdx, allDevs.length, canOp, dev.online, dev.wsConnected, Boolean(dev.maintenance), Boolean(dev.hasScreenshot), hwCode, lanTxt,
      unitTxt, Boolean(dev.branchId), acctTxt, a11yOk, dev.accessibilityKnown, pwrTxt, boxPath
    ]);
    if (strip._sig === sig) return;
    strip._sig = sig;

    strip.innerHTML =
      '<div class="ux-dev-qstrip-facts">' +
        (hasNeighbors
          ? ('<span class="ux-qfact-nav">' +
              '<button type="button" class="dev-mini-btn" id="btnUxStripPrevDev" title="Chuyển sang TV Box trước đó">‹ Trước</button>' +
              '<span class="mono" style="font-size:0.72rem;font-weight:700;padding:0 3px">' + (curIdx + 1) + '/' + allDevs.length + '</span>' +
              '<button type="button" class="dev-mini-btn" id="btnUxStripNextDev" title="Chuyển sang TV Box kế tiếp">Tiếp ›</button>' +
            '</span>')
          : '') +
        '<span class="ux-qfact"><span>Mã cứng:</span><b class="mono">' + esc(hwCode) + '</b></span>' +
        '<span class="ux-qfact"><span>IP LAN:</span><b class="mono">' + esc(lanTxt) + '</b></span>' +
        '<span class="ux-qfact"><span>Đơn vị:</span><b>' + esc(unitTxt) + '</b></span>' +
        '<span class="ux-qfact"><span>Tài khoản:</span><b>' + esc(acctTxt) + '</b></span>' +
        '<span class="ux-qfact"><span>Trợ năng:</span><b style="color:' + (a11yOk ? 'var(--ok-text)' : 'var(--warn-text)') + '">' + esc(a11yTxt) + '</b>' +
          (!a11yOk && canOp ? ' <button type="button" class="dev-mini-btn" id="btnUxStripEnableA11y">Bật 1 bước</button>' : '') +
        '</span>' +
        '<span class="ux-qfact"><span>Quyền nguồn:</span><b>' + esc(pwrTxt) + '</b></span>' +
        (dev.maintenance ? '<span class="tag tag-warn">Đang bảo trì</span>' : '') +
      '</div>' +
      '<div class="ux-dev-qstrip-btns">' +
        ((dev.online || dev.hasScreenshot) ? '<button type="button" class="dev-mini-btn" id="btnUxStripViewScreen">Xem màn TV</button>' : '') +
        (canOp
          ? ('<button type="button" class="dev-mini-btn" id="btnUxStripToggleMaint">' + (dev.maintenance ? 'Tắt Bảo trì' : 'Bật Bảo trì') + '</button>' +
             '<button type="button" class="dev-mini-btn" id="btnUxStripQuickSetup">' + (dev.branchId ? 'Đổi phân hiệu / TK' : 'Gán phân hiệu &amp; TK') + '</button>' +
             ((dev.online && dev.wsConnected && dev.supportsWebConsoleTunnel !== false)
               ? ('<a class="dev-mini-btn" href="' + esc(boxPath) + '" target="_blank" rel="noopener">Mở tab Localhost riêng</a>')
               : ''))
          : '') +
      '</div>';

    const btnA11y = document.getElementById('btnUxStripEnableA11y');
    if (btnA11y) {
      btnA11y.onclick = function () {
        core.sendDeviceCommand(isPz ? 'chamcong' : 'action', { action: 'open_accessibility', payload: {} });
      };
    }
    const btnSc = document.getElementById('btnUxStripViewScreen');
    if (btnSc) {
      btnSc.onclick = function () {
        if (UX.openLiveTvLightbox) UX.openLiveTvLightbox(dev);
      };
    }
    const btnMt = document.getElementById('btnUxStripToggleMaint');
    if (btnMt) {
      btnMt.onclick = async function () {
        btnMt.disabled = true;
        const r = await core.api('POST', '/api/admin/devices/' + encodeURIComponent(dev.deviceId) + '/maintenance', {
          maintenance: !dev.maintenance
        });
        btnMt.disabled = false;
        if (r) {
          core.toast(r.message || 'Đã cập nhật trạng thái bảo trì TV Box.');
          await core.refreshOverview();
        }
      };
    }
    const btnQs = document.getElementById('btnUxStripQuickSetup');
    if (btnQs) {
      btnQs.onclick = function () {
        core.openQuickSetupModal({ dev: dev });
      };
    }
    const jumpNeighbor = function (delta) {
      if (!hasNeighbors) return;
      const nextIdx = (curIdx + delta + allDevs.length) % allDevs.length;
      const target = allDevs[nextIdx];
      if (target && core.jumpToFleetDevice) core.jumpToFleetDevice(target.deviceId);
    };
    const btnPrev = document.getElementById('btnUxStripPrevDev');
    if (btnPrev) btnPrev.onclick = function () { jumpNeighbor(-1); };
    const btnNext = document.getElementById('btnUxStripNextDev');
    if (btnNext) btnNext.onclick = function () { jumpNeighbor(1); };
  }

  function renderVisualHardwarePipeline(dev) {
    const mount = document.getElementById('uxDevVisualPipeline');
    if (!mount || !core) return;
    if (!dev || UX.deviceDetailTab !== 'control') {
      mount.hidden = true;
      return;
    }
    mount.hidden = false;
    const esc = core.escHtml;
    const num = core.fmtNumVi;
    const isPz = core.isPaluzzBox(dev);
    const canOp = core.canUserMinRole('operator');
    const hasAcct = Boolean(dev.loggedInUser || (dev.config && dev.config.username));
    const a11yOk = Boolean(dev.accessibilityEnabled);
    const usbCnt = Number(dev.usbScannersCount != null ? dev.usbScannersCount : (dev.scanOk || 0)) || 0;
    const termOk = Number(dev.fkTerminalsConnected != null ? dev.fkTerminalsConnected : (dev.scanOk || 0)) || 0;
    const termTot = Number(dev.fkTerminalsTotal != null ? dev.fkTerminalsTotal : (dev.scanTotal || 0)) || 0;
    const pendCards = isPz ? (Number(dev.pendingCheckInCount) || 0) : (Number(dev.offlinePendingCards) || 0);

    const sig = JSON.stringify([
      dev.deviceId, canOp, isPz, dev.online, dev.wsConnected, Boolean(dev.branchId), hasAcct,
      a11yOk, dev.accessibilityKnown, usbCnt, termOk, termTot, pendCards, dev.totalCheckInsToday || 0, dev.lanIp || ''
    ]);
    if (mount._sig === sig) return;
    mount._sig = sig;

    const st1Tone = dev.online ? (dev.wsConnected ? 'is-ok' : 'is-warn') : 'is-down';
    const st2Tone = (!dev.online) ? 'is-down' : ((!dev.branchId || !hasAcct || (dev.accessibilityKnown && !a11yOk)) ? 'is-warn' : 'is-ok');
    const st3Tone = isPz
      ? (termOk > 0 ? 'is-ok' : (dev.online ? 'is-warn' : 'is-down'))
      : (usbCnt > 0 ? 'is-ok' : (dev.online ? 'is-info' : 'is-down'));

    mount.innerHTML =
      '<div class="ux-pipe-stage ' + st1Tone + '">' +
        '<img src="/frontend/public/illustrations/server-cloud.svg" alt="" class="cmis-illu is-sm">' +
        '<div class="ux-pipe-meta">' +
          '<span class="ux-pipe-step">1. Kết nối Server CMIS</span>' +
          '<b>' + (dev.online ? (dev.wsConnected ? 'WebSocket trực tuyến 2 chiều' : 'Trực tuyến (HTTP đồng bộ)') : 'Mất tín hiệu (' + esc(core.cmisAgo(dev.lastSeenMs)) + ')') + '</b>' +
          '<span>' + (dev.online ? 'Nhận lệnh từ xa tức thì (< 0.2s)' : 'Lệnh sẽ lưu hàng đợi, tự chạy khi có mạng') + '</span>' +
        '</div>' +
      '</div>' +
      '<span class="ux-pipe-arrow" aria-hidden="true">→</span>' +
      '<div class="ux-pipe-stage ' + st2Tone + '">' +
        '<img src="/frontend/public/illustrations/tvbox-kiosk.svg" alt="" class="cmis-illu is-sm">' +
        '<div class="ux-pipe-meta">' +
          '<span class="ux-pipe-step">2. Trạm Android TV Box</span>' +
          '<b>ID ' + esc(core.getDevShortId(dev)) + (dev.lanIp ? (' · ' + esc(dev.lanIp)) : '') + '</b>' +
          '<span>' + (dev.branchId && hasAcct ? 'Đã đủ Phân hiệu &amp; Tài khoản' : 'Chưa cài xong Đơn vị / Tài khoản') +
            (dev.accessibilityKnown ? (a11yOk ? ' · Trợ năng: Bật' : ' · Thiếu Trợ năng') : '') + '</span>' +
          (canOp && (!dev.branchId || !hasAcct || (dev.accessibilityKnown && !a11yOk && dev.online))
            ? ('<div class="ux-pipe-btns">' +
                ((!dev.branchId || !hasAcct) ? '<button type="button" class="dev-mini-btn" id="btnUxPipeQuickSetup">Setup ngay</button>' : '') +
                ((dev.accessibilityKnown && !a11yOk && dev.online) ? '<button type="button" class="dev-mini-btn" id="btnUxPipeEnableA11y">Bật Trợ năng 1 bước</button>' : '') +
              '</div>')
            : '') +
        '</div>' +
      '</div>' +
      '<span class="ux-pipe-arrow" aria-hidden="true">→</span>' +
      '<div class="ux-pipe-stage ' + st3Tone + '">' +
        '<img src="' + (isPz ? '/frontend/public/illustrations/scanner-face-fp.svg' : '/frontend/public/illustrations/scanner-usb-rfid.svg') + '" alt="" class="cmis-illu is-sm">' +
        '<div class="ux-pipe-meta">' +
          '<span class="ux-pipe-step">3. Thiết bị quét tại cổng</span>' +
          '<b>' + (isPz
            ? (termTot > 0 ? ('Máy Mặt/Vân tay: ' + num(termOk) + '/' + num(termTot) + ' đang nối') : 'Chưa ghép máy Mặt / Vân tay LAN')
            : (usbCnt > 0 ? ('Đầu đọc thẻ USB: ' + num(usbCnt) + ' sẵn sàng') : 'Chờ cắm đầu đọc thẻ RFID USB')) + '</b>' +
          '<span>' + (isPz ? ('Lượt chấm hôm nay: ' + num(dev.totalCheckInsToday || 0)) : 'Cắm cổng USB TV Box là tự nhận') +
            (pendCards > 0 ? (' · Lưu tạm chờ đẩy: ' + num(pendCards)) : '') + '</span>' +
          (canOp && dev.online && ((isPz && termOk === 0) || pendCards > 0)
            ? ('<div class="ux-pipe-btns">' +
                (isPz && termOk === 0 ? '<button type="button" class="dev-mini-btn" id="btnUxPipeScanLan">Tìm máy LAN</button>' : '') +
                (pendCards > 0 ? '<button type="button" class="dev-mini-btn" id="btnUxPipeFlushOffline">Đẩy bù ngay</button>' : '') +
              '</div>')
            : '') +
        '</div>' +
      '</div>';

    const qsB = document.getElementById('btnUxPipeQuickSetup');
    if (qsB) qsB.onclick = function () { core.openQuickSetupModal({ dev: dev }); };
    const a11yB = document.getElementById('btnUxPipeEnableA11y');
    if (a11yB) a11yB.onclick = function () { core.sendDeviceCommand(isPz ? 'chamcong' : 'action', { action: 'open_accessibility', payload: {} }); };
    const scanB = document.getElementById('btnUxPipeScanLan');
    if (scanB) scanB.onclick = function () { const b = document.getElementById('btnCcScanLan'); if (b) b.click(); };
    const flushB = document.getElementById('btnUxPipeFlushOffline');
    if (flushB) {
      flushB.onclick = function () {
        core.sendDeviceCommand(isPz ? 'chamcong' : 'action', { action: isPz ? 'push_pending' : 'sync_offline_now', payload: {} });
      };
    }
  }

  function renderLocalhostFallback(dev, show) {
    const fb = document.getElementById('uxDevLocalhostFallback');
    if (!fb || !core) return;
    if (!show || !dev) {
      fb.hidden = true;
      return;
    }
    fb.hidden = false;
    const esc = core.escHtml;
    const lanUrl = dev.lanIp ? ('http://' + dev.lanIp + ':' + (dev.lanPort || (core.isPaluzzBox(dev) ? 8080 : 8686))) : '';
    fb.innerHTML =
      '<div class="panel ux-empty-illu-panel" style="margin-bottom:12px;padding:28px;text-align:center">' +
        '<img src="/frontend/public/illustrations/tvbox-kiosk.svg" alt="TV Box đang ngoại tuyến" class="cmis-illu is-xl" style="margin:0 auto 10px;display:block">' +
        '<h3 class="panel-title" style="margin-bottom:5px">Chưa thể mở Giao diện gốc 1:1 trực tiếp lúc này</h3>' +
        '<p class="panel-sub" style="max-width:56ch;margin:0 auto 14px">' +
          (!dev.online
            ? 'TV Box hiện đang tắt nguồn điện hoặc mất kết nối Internet nên đường hầm WebSocket 1:1 tạm nghỉ.'
            : 'TV Box đang đồng bộ qua HTTP và chưa mở kênh WebSocket trực tiếp cho khung Giao diện 1:1.') +
          ' Bạn vẫn có thể <b>cài sẵn Cấu hình chờ ở Tab 3</b> — ngay khi Box có mạng lại, cấu hình sẽ tự động nạp xuống 100%.' +
        '</p>' +
        '<div style="display:flex;justify-content:center;gap:8px;flex-wrap:wrap">' +
          '<button type="button" class="btn btn-sm btn-primary" id="btnUxLhGoConfigTab">Mở Tab 3: Cài sẵn Cấu hình chờ</button>' +
          '<button type="button" class="btn btn-sm btn-secondary" id="btnUxLhRetryRefresh">Kiểm tra lại kết nối</button>' +
          (lanUrl ? ('<a href="' + esc(lanUrl) + '" target="_blank" rel="noopener" class="btn btn-sm btn-outline">Mở thẳng IP mạng LAN (' + esc(lanUrl) + ')</a>') : '') +
        '</div>' +
      '</div>';

    const goCfg = document.getElementById('btnUxLhGoConfigTab');
    if (goCfg) goCfg.onclick = function () { setDeviceDetailTab('config'); };
    const retryB = document.getElementById('btnUxLhRetryRefresh');
    if (retryB) {
      retryB.onclick = async function () {
        retryB.disabled = true;
        await core.refreshOverview();
        retryB.disabled = false;
        setDeviceDetailTab('localhost');
      };
    }
  }

  function renderConfigTab(dev) {
    const mount = document.getElementById('uxDevConfigPane');
    if (!mount || !dev) return;
    const isPz = core.isPaluzzBox(dev);
    const canOp = core.canUserMinRole('operator');
    const canAdm = core.canUserMinRole('admin');
    const whereTxt = dev.branchId
      ? [dev.provinceName, dev.wardName, dev.schoolName, dev.branchName].filter(Boolean).join(' › ')
      : (dev.schoolGroup || 'Chưa gán đơn vị 4 cấp');
    const acctTxt = dev.loggedInUser || (dev.config && dev.config.username) || 'Chưa cài tài khoản';
    const curVer = dev.appVersion || dev.versionName || '—';
    const latestVer = dev.updateLatestVersion || '';

    const hasAcct = Boolean(dev.loggedInUser || (dev.config && dev.config.username));
    const hasHardReboot = Boolean(dev.rooted || dev.isDeviceOwner || dev.accessibilityEnabled);

    mount.innerHTML =
      '<div id="uxDevReadinessBar" class="panel ux-readiness-bar" style="margin-bottom:12px">' +
        '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:8px">' +
          '<b style="font-size:0.84rem">Danh mục kiểm tra chuẩn vận hành TV Box (4 tiêu chí)</b>' +
          '<span class="tag ' + (dev.branchId && hasAcct && dev.accessibilityEnabled ? 'tag-ok' : 'tag-warn') + '">' +
            ([Boolean(dev.branchId), hasAcct, Boolean(dev.accessibilityEnabled), hasHardReboot].filter(Boolean).length) + '/4 tiêu chí hoàn tất' +
          '</span>' +
        '</div>' +
        '<div class="ux-readiness-grid">' +
          '<div class="ux-ready-cell ' + (dev.branchId ? 'is-ok' : 'is-todo') + '"><b>1. Phân hiệu 4 cấp</b><span>' + (dev.branchId ? 'Đã gán đúng đơn vị' : 'Chưa gán phân hiệu') + '</span></div>' +
          '<div class="ux-ready-cell ' + (hasAcct ? 'is-ok' : 'is-todo') + '"><b>2. Tài khoản trường</b><span>' + (hasAcct ? ('Đã nạp: ' + core.escHtml(acctTxt)) : 'Chưa nạp tài khoản') + '</span></div>' +
          '<div class="ux-ready-cell ' + (dev.accessibilityEnabled ? 'is-ok' : 'is-warn') + '"><b>3. Quyền Trợ năng TV</b><span>' + (dev.accessibilityEnabled ? 'Đã bật sẵn sàng' : 'Cần bật 1 bước trên TV') + '</span></div>' +
          '<div class="ux-ready-cell ' + (hasHardReboot ? 'is-ok' : 'is-todo') + '"><b>4. Quyền Nguồn từ xa</b><span>' + (hasHardReboot ? 'Khởi động lại cứng OK' : 'Chưa mở khóa nguồn') + '</span></div>' +
        '</div>' +
      '</div>' +
      '<div class="ux-dev-pane-grid">' +
        '<div class="panel">' +
          '<h3 class="panel-title" style="margin-bottom:6px">Định danh, Phân hiệu &amp; Tài khoản trường</h3>' +
          '<div class="cmis-kv-grid" style="margin-bottom:12px">' +
            '<div class="cmis-kv-cell"><span>Mã định danh &amp; Tên Box</span><b>ID ' + core.escHtml(core.getDevShortId(dev)) + ' · ' + core.escHtml(dev.deviceName) + '</b></div>' +
            '<div class="cmis-kv-cell"><span>Phần mềm</span><b>' + (isPz ? 'PM Chấm công (paluzz)' : 'PM Quẹt thẻ (cardreader)') + '</b></div>' +
            '<div class="cmis-kv-cell"><span>Đơn vị / Phân hiệu</span><b>' + core.escHtml(whereTxt) + '</b></div>' +
            '<div class="cmis-kv-cell"><span>Tài khoản đang lưu</span><b>' + core.escHtml(acctTxt) + '</b></div>' +
          '</div>' +
          (canOp
            ? ('<div class="btn-grid-2" style="margin-bottom:12px">' +
                '<button type="button" class="btn btn-primary btn-sm" id="btnUxCfgFullSetup">Setup trọn gói (4 cấp + Tài khoản)</button>' +
                '<button type="button" class="btn btn-secondary btn-sm" id="btnUxCfgRename">Đổi tên &amp; Nhóm nhanh</button>' +
              '</div>' +
              '<form id="uxDevInlineConfigForm" style="border-top:1px solid var(--border);padding-top:10px">' +
                '<div class="form-grid-2">' +
                  '<div class="field"><label class="label" for="uxCfgSysDomain">' + (isPz ? 'Chế độ hệ thống' : 'Cổng Web đích') + '</label>' +
                    '<select id="uxCfgSysDomain" class="input">' +
                      '<option value="DONTRA"' + ((isPz ? (dev.appMode === 'DONTRA') : String((dev.config && dev.config.targetUrl) || '').includes('dontrahs')) ? ' selected' : '') + '>Đón Trả (dontrahs.com)</option>' +
                      '<option value="DIEMDANH"' + ((isPz ? (dev.appMode === 'DIEMDANH') : String((dev.config && dev.config.targetUrl) || '').includes('diemdanhhs')) ? ' selected' : '') + '>Điểm Danh (diemdanhhs.com)</option>' +
                      '<option value="PALUZZ"' + ((isPz ? (dev.appMode === 'PALUZZ' || !dev.appMode) : String((dev.config && dev.config.targetUrl) || '').includes('paluzz')) ? ' selected' : '') + '>PALUZZ (paluzz.com)</option>' +
                    '</select>' +
                  '</div>' +
                  '<div class="field"><label class="label" for="uxCfgUsername">Tài khoản trường</label>' +
                    '<input id="uxCfgUsername" class="input" type="text" value="' + core.escHtml(dev.loggedInUser || (dev.config && dev.config.username) || '') + '" placeholder="Nhập tài khoản trường">' +
                  '</div>' +
                '</div>' +
                '<div class="form-grid-2">' +
                  '<div class="field"><label class="label" for="uxCfgPassword">Mật khẩu mới (để trống = giữ mật khẩu cũ)</label>' +
                    '<input id="uxCfgPassword" class="input" type="password" placeholder="Giữ nguyên mật khẩu hiện tại">' +
                  '</div>' +
                  (!isPz
                    ? ('<div class="field"><label class="label" for="uxCfgAutoRoute">Trang tự mở trên TV</label>' +
                        '<select id="uxCfgAutoRoute" class="input">' +
                          '<option value="/check-in-out"' + (((dev.config && dev.config.autoRouteAfterLogin) || '/check-in-out') === '/check-in-out' ? ' selected' : '') + '>Quẹt thẻ (/check-in-out)</option>' +
                          '<option value="/tin-hieu-toan-truong"' + ((dev.config && dev.config.autoRouteAfterLogin) === '/tin-hieu-toan-truong' ? ' selected' : '') + '>Tín hiệu toàn trường</option>' +
                          '<option value="/tin-hieu-don-tra"' + ((dev.config && dev.config.autoRouteAfterLogin) === '/tin-hieu-don-tra' ? ' selected' : '') + '>Tín hiệu đón trả</option>' +
                          '<option value="/danh-sach-don-tra"' + ((dev.config && dev.config.autoRouteAfterLogin) === '/danh-sach-don-tra' ? ' selected' : '') + '>Danh sách đón trả</option>' +
                        '</select>' +
                      '</div>')
                    : ('<div class="field"><label class="label" for="uxCfgDeviceName">Tên hiển thị Box</label>' +
                        '<input id="uxCfgDeviceName" class="input" type="text" value="' + core.escHtml(dev.deviceName || '') + '">' +
                      '</div>')) +
                '</div>' +
                '<button type="submit" class="btn btn-primary btn-sm" style="width:100%">Lưu cấu hình &amp; Đồng bộ xuống TV Box</button>' +
              '</form>')
            : '<div class="ux-viewer-strip" style="margin:0">Chế độ Chỉ xem — không thể thay đổi cấu hình TV Box.</div>') +
        '</div>' +

        '<div class="panel">' +
          '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:8px">' +
            '<h3 class="panel-title">Cập nhật phần mềm (OTA) &amp; Quản trị Box</h3>' +
            '<span class="tag ' + (dev.updateAvailable ? 'tag-warn' : 'tag-ok') + ' mono">v' + core.escHtml(curVer) + (dev.updateAvailable && latestVer ? (' › v' + core.escHtml(latestVer)) : '') + '</span>' +
          '</div>' +
          '<p class="panel-sub" style="margin:0 0 10px">' + core.escHtml(dev.updateMessage || (dev.updateAvailable ? ('Đã có bản mới v' + latestVer + ' sẵn sàng cập nhật ngầm từ GitHub.') : 'Ứng dụng trên TV Box đang ở phiên bản mới nhất.')) + '</p>' +
          (canOp
            ? ('<div class="btn-grid-2" style="margin-bottom:10px">' +
                '<button type="button" class="btn btn-secondary btn-sm" id="btnUxCfgCheckOta">Kiểm tra bản mới</button>' +
                '<button type="button" class="btn btn-primary btn-sm" id="btnUxCfgInstallOta">Cập nhật APK ngay</button>' +
                '<button type="button" class="btn btn-outline btn-sm" id="btnUxCfgOpenA11y">Bật Trợ năng (1 bước)</button>' +
                '<button type="button" class="btn btn-outline btn-sm" id="btnUxCfgUnlockRoot">Mở khóa quyền Root/Nguồn</button>' +
              '</div>' +
              '<form id="uxDevMaintNotesForm" style="border-top:1px solid var(--border);padding:10px 0;margin-bottom:8px">' +
                '<label style="display:flex;align-items:center;gap:7px;font-size:0.81rem;font-weight:700;cursor:pointer;margin-bottom:8px">' +
                  '<input id="uxCfgMaintChk" type="checkbox"' + (dev.maintenance ? ' checked' : '') + '>' +
                  '<span>Bật chế độ Bảo trì (tạm ngưng cảnh báo mất tín hiệu khi đem sửa / nghỉ hè)</span>' +
                '</label>' +
                '<div class="form-grid-2">' +
                  '<div class="field"><label class="label" for="uxCfgCustomTag">Nhãn vị trí / Phân loại</label>' +
                    '<input id="uxCfgCustomTag" class="input" type="text" value="' + core.escHtml(dev.customTag || '') + '" placeholder="VD: Cổng chính, Nhà hiệu bộ">' +
                  '</div>' +
                  '<div class="field"><label class="label" for="uxCfgOpsNotes">Ghi chú vận hành</label>' +
                    '<input id="uxCfgOpsNotes" class="input" type="text" value="' + core.escHtml(dev.notes || '') + '" placeholder="VD: Đang thay nguồn 12V">' +
                  '</div>' +
                '</div>' +
                '<button type="submit" class="btn btn-secondary btn-sm" style="width:100%">Lưu trạng thái Bảo trì &amp; Ghi chú</button>' +
              '</form>' +
              '<div class="danger-zone-strip">' +
                '<div class="danger-zone-title"><span>Thao tác nguy hiểm trên TV Box</span></div>' +
                '<div class="btn-grid-2">' +
                  '<button type="button" class="btn btn-danger btn-sm" id="btnUxCfgReboot">Khởi động lại nguồn cứng</button>' +
                  (canAdm ? '<button type="button" class="btn btn-danger btn-sm" id="btnUxCfgDelete">Xóa Box khỏi hệ thống</button>' : '<span></span>') +
                '</div>' +
              '</div>')
            : '') +
        '</div>' +
      '</div>';

    // Tự mở form đổi cấu hình chi tiết ở ngay dưới (tận dụng form sẵn có, 0 nhân bản ID)
    const foldId = isPz ? 'ccAccountConfigFold' : 'tvAccountConfigFold';
    const existingFormFold = document.getElementById(foldId);
    if (existingFormFold) {
      existingFormFold.open = true;
    }

    if (document.getElementById('btnUxCfgFullSetup')) {
      document.getElementById('btnUxCfgFullSetup').onclick = function () {
        core.openQuickSetupModal({ dev: dev });
      };
    }
    if (document.getElementById('btnUxCfgRename')) {
      document.getElementById('btnUxCfgRename').onclick = function () {
        core.openClassifyModal(dev);
      };
    }
    if (document.getElementById('uxDevInlineConfigForm')) {
      document.getElementById('uxDevInlineConfigForm').onsubmit = async function (ev) {
        ev.preventDefault();
        const sysVal = document.getElementById('uxCfgSysDomain').value;
        const userVal = document.getElementById('uxCfgUsername').value.trim();
        const passVal = document.getElementById('uxCfgPassword').value;
        const urlMap = { DONTRA: 'https://dontrahs.com', DIEMDANH: 'https://diemdanhhs.com', PALUZZ: 'https://paluzz.com' };
        if (isPz) {
          const dName = document.getElementById('uxCfgDeviceName') ? document.getElementById('uxCfgDeviceName').value.trim() : '';
          const payload = { appMode: sysVal };
          if (userVal) payload.username = userVal;
          if (passVal) payload.password = passVal;
          const r = await core.api('POST', '/api/admin/devices/' + encodeURIComponent(dev.deviceId) + '/command', {
            commandType: 'chamcong',
            payload: { action: 'update_config', payload: payload }
          });
          if (dName && dName !== dev.deviceName) {
            await core.api('POST', '/api/admin/devices/' + encodeURIComponent(dev.deviceId) + '/classify', {
              deviceName: dName,
              schoolGroup: dev.schoolGroup || '',
              customTag: dev.customTag || '',
              notes: dev.notes || ''
            });
          }
          if (r) {
            core.toast(r.message || 'Đã lưu cấu hình và gửi xuống Box Chấm công.');
            core.refreshOverview();
          }
        } else {
          const routeVal = document.getElementById('uxCfgAutoRoute') ? document.getElementById('uxCfgAutoRoute').value : '/check-in-out';
          const body = {
            targetUrl: urlMap[sysVal] || 'https://dontrahs.com',
            autoRouteAfterLogin: routeVal,
            username: userVal,
            password: passVal,
            keepExistingPassword: !passVal,
            connectNow: true
          };
          const r = await core.api('POST', '/api/admin/devices/' + encodeURIComponent(dev.deviceId) + '/config', body);
          if (r) {
            core.toast(r.message || 'Đã lưu cấu hình và đồng bộ xuống Box Quẹt thẻ.');
            core.refreshOverview();
          }
        }
      };
    }
    if (document.getElementById('btnUxCfgCheckOta')) {
      document.getElementById('btnUxCfgCheckOta').onclick = function () {
        const b = document.getElementById(isPz ? 'btnCcCheckOta' : 'btnRemoteCheckOta');
        if (b) b.click();
      };
    }
    if (document.getElementById('btnUxCfgInstallOta')) {
      document.getElementById('btnUxCfgInstallOta').onclick = function () {
        const b = document.getElementById(isPz ? 'btnCcInstallOta' : 'btnRemoteInstallOta');
        if (b) b.click();
      };
    }
    if (document.getElementById('btnUxCfgOpenA11y')) {
      document.getElementById('btnUxCfgOpenA11y').onclick = function () {
        core.sendDeviceCommand(isPz ? 'chamcong' : 'action', { action: 'open_accessibility', payload: {} });
      };
    }
    if (document.getElementById('btnUxCfgUnlockRoot')) {
      document.getElementById('btnUxCfgUnlockRoot').onclick = function () {
        core.sendDeviceCommand(isPz ? 'chamcong' : 'action', { action: 'unlock_system_permissions', payload: {} });
      };
    }
    if (document.getElementById('btnUxCfgReboot')) {
      document.getElementById('btnUxCfgReboot').onclick = function () {
        core.openBoxSystemResetModal(dev);
      };
    }
    if (document.getElementById('btnUxCfgDelete')) {
      document.getElementById('btnUxCfgDelete').onclick = function () {
        const delBtn = document.getElementById('btnDeleteDevice');
        if (delBtn) delBtn.click();
      };
    }
    if (document.getElementById('uxDevMaintNotesForm')) {
      document.getElementById('uxDevMaintNotesForm').onsubmit = async function (ev) {
        ev.preventDefault();
        const nextMaint = Boolean(document.getElementById('uxCfgMaintChk') && document.getElementById('uxCfgMaintChk').checked);
        const nextTag = document.getElementById('uxCfgCustomTag') ? document.getElementById('uxCfgCustomTag').value.trim() : '';
        const nextNotes = document.getElementById('uxCfgOpsNotes') ? document.getElementById('uxCfgOpsNotes').value.trim() : '';
        const r = await core.api('POST', '/api/admin/devices/' + encodeURIComponent(dev.deviceId) + '/maintenance', {
          maintenance: nextMaint,
          customTag: nextTag,
          notes: nextNotes
        });
        if (r) {
          core.toast(r.message || 'Đã lưu trạng thái Bảo trì & Ghi chú vận hành.');
          await core.refreshOverview();
          renderConfigTab(getSelectedDeviceObj() || dev);
        }
      };
    }
  }

  async function loadAndRenderDeviceHistory(dev, forceReload) {
    const mount = document.getElementById('uxDevHistoryPane');
    if (!mount || !dev) return;
    const devKey = dev.key || dev.deviceId;

    if (forceReload || historyCache.key !== devKey) {
      historyCache = { key: devKey, items: [], loading: true };
      renderHistoryHtml(dev);
      try {
        const r = await core.api('GET', '/api/commands?deviceKey=' + encodeURIComponent(devKey));
        const allCmds = (r && Array.isArray(r.commands)) ? r.commands : [];
        const matched = allCmds.filter(function (c) {
          return c.deviceKey === dev.key || c.deviceKey === dev.deviceId;
        });
        if (historyCache.key === devKey) {
          historyCache = { key: devKey, items: matched.slice(0, 40), loading: false };
          renderHistoryHtml(dev);
        }
      } catch (_) {
        if (historyCache.key === devKey) {
          historyCache.loading = false;
          renderHistoryHtml(dev);
        }
      }
    } else {
      renderHistoryHtml(dev);
    }
  }

  function renderHistoryHtml(dev) {
    const mount = document.getElementById('uxDevHistoryPane');
    if (!mount || !dev) return;
    const isPz = core.isPaluzzBox(dev);
    const logs = Array.isArray(dev.logs) ? dev.logs.slice(0, 40) : [];
    const cmds = historyCache.key === (dev.key || dev.deviceId) ? historyCache.items : [];

    mount.innerHTML =
      '<div class="ux-dev-pane-grid">' +
        '<div class="panel">' +
          '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:8px;flex-wrap:wrap">' +
            '<h3 class="panel-title">Thông số kỹ thuật &amp; Phần cứng</h3>' +
            '<div style="display:flex;gap:6px;align-items:center">' +
              '<button type="button" class="dev-mini-btn" id="btnUxHistCopyProfile">Chép hồ sơ kỹ thuật</button>' +
              '<span class="tag mono">ID ' + core.escHtml(core.getDevShortId(dev)) + '</span>' +
            '</div>' +
          '</div>' +
          '<div class="cmis-kv-grid">' +
            '<div class="cmis-kv-cell"><span>MAC / Mã ghép</span><b class="mono">' + core.escHtml(dev.mac || '—') + (dev.pairingCode ? (' · ' + core.escHtml(dev.pairingCode)) : '') + '</b></div>' +
            '<div class="cmis-kv-cell"><span>IP LAN / WAN</span><b class="mono">' + core.escHtml(dev.lanIp || dev.ip || '—') + (dev.lanPort ? (':' + dev.lanPort) : '') + '</b><span>' + core.escHtml(dev.publicIp || '') + '</span></div>' +
            '<div class="cmis-kv-cell"><span>Trợ năng TV</span><b>' + (dev.accessibilityEnabled ? 'Đã bật sẵn sàng' : (dev.accessibilityKnown ? 'CHƯA BẬT (Bắt buộc)' : 'Chưa báo')) + '</b></div>' +
            '<div class="cmis-kv-cell"><span>Quyền nguồn / Root</span><b>' + core.escHtml(dev.rootStatusText || (dev.rooted ? 'Đã Root' : (dev.isDeviceOwner ? 'Device Owner' : 'Chưa Root'))) + '</b></div>' +
            '<div class="cmis-kv-cell"><span>Địa chỉ Localhost</span><b class="mono">' + core.escHtml(dev.webConsoleUrl || ('/box/' + core.getDevShortId(dev) + '/')) + '</b></div>' +
            '<div class="cmis-kv-cell"><span>Tín hiệu gần nhất</span><b>' + core.escHtml(core.cmisAgo(dev.lastSeenMs)) + '</b></div>' +
          '</div>' +
          '<div style="margin-top:12px;display:flex;justify-content:space-between;align-items:center;margin-bottom:6px">' +
            '<span class="label" style="margin:0">Nhật ký trực tiếp trên Box (' + logs.length + ')</span>' +
            (core.canUserMinRole('operator') ? '<button type="button" class="dev-mini-btn" id="btnUxHistClearLogs">Xóa log</button>' : '') +
          '</div>' +
          '<div class="log-box mono" style="max-height:190px">' +
            (logs.length
              ? logs.map(function (it) {
                  return '<div class="log-line">[' + core.escHtml(it.time || '--:--') + '] ' + core.escHtml(it.message || '') + '</div>';
                }).join('')
              : '<div class="panel-sub">Chưa có dòng nhật ký nào.</div>') +
          '</div>' +
        '</div>' +

        '<div class="panel">' +
          '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:8px">' +
            '<h3 class="panel-title">Lịch sử lệnh đã gửi tới Box này</h3>' +
            '<button type="button" class="dev-mini-btn" id="btnUxHistRefreshCmds">Làm mới</button>' +
          '</div>' +
          (historyCache.loading
            ? '<div class="ux-state-box">Đang tải lịch sử lệnh của TV Box...</div>'
            : (cmds.length
                ? ('<div style="overflow-x:auto;max-height:340px;overflow-y:auto"><table class="ux-cmd-mini-tbl"><thead><tr><th>Thời gian</th><th>Lệnh</th><th>Trạng thái</th><th>Người gửi</th></tr></thead><tbody>' +
                    cmds.map(function (c) {
                      const stKey = c.status === 'done' || c.status === 'ok' ? 'ok' : (c.status === 'failed' || c.status === 'error' ? 'down' : 'warn');
                      const stLbl = c.status === 'queued' ? 'Hàng đợi' : (c.status === 'done' || c.status === 'ok' ? 'Hoàn tất' : (c.status === 'failed' || c.status === 'error' ? 'Thất bại' : c.status));
                      return '<tr>' +
                        '<td class="mono" style="white-space:nowrap">' + core.escHtml(core.cmisAgo(c.createdMs || c.createdAtMs || c.atMs)) + '</td>' +
                        '<td><b>' + core.escHtml(c.label || c.action || c.commandType || 'Lệnh') + '</b>' + (c.message ? ('<div class="panel-sub" style="font-size:0.7rem">' + core.escHtml(c.message) + '</div>') : '') + '</td>' +
                        '<td>' + core.cmisStatusTag(stKey, stLbl) + '</td>' +
                        '<td>' + core.escHtml(c.requestedBy || c.by || 'Hệ thống') + '</td>' +
                      '</tr>';
                    }).join('') +
                  '</tbody></table></div>')
                : '<div class="ux-state-box">Chưa có lệnh điều khiển nào được gửi xuống TV Box này.</div>')) +
        '</div>' +
      '</div>';

    if (document.getElementById('btnUxHistRefreshCmds')) {
      document.getElementById('btnUxHistRefreshCmds').onclick = function () {
        loadAndRenderDeviceHistory(dev, true);
      };
    }
    if (document.getElementById('btnUxHistCopyProfile')) {
      document.getElementById('btnUxHistCopyProfile').onclick = async function () {
        const txt = [
          'ID: ' + core.getDevShortId(dev) + (dev.hwBoxId ? (' (' + dev.hwBoxId + ')') : ''),
          'Tên Box: ' + (dev.name || dev.deviceName || ''),
          'Phần mềm: ' + (isPz ? 'PM Chấm công' : 'PM Quẹt thẻ') + ' v' + (dev.appVersion || ''),
          'Đơn vị: ' + (dev.branchId ? [dev.provinceName, dev.wardName, dev.schoolName, dev.branchName].filter(Boolean).join(' > ') : (dev.schoolGroup || 'Chưa gán')),
          'IP LAN / MAC: ' + (dev.lanIp || '') + ' / ' + (dev.mac || ''),
          'Trợ năng: ' + (dev.accessibilityEnabled ? 'Đã bật' : 'Chưa bật') + ' | Quyền nguồn: ' + (dev.rootStatusText || 'Chưa Root')
        ].join('\n');
        try {
          if (navigator.clipboard && navigator.clipboard.writeText) await navigator.clipboard.writeText(txt);
        } catch (_) {}
        core.toast('Đã sao chép hồ sơ kỹ thuật TV Box.');
      };
    }
    if (document.getElementById('btnUxHistClearLogs')) {
      document.getElementById('btnUxHistClearLogs').onclick = function () {
        const b = document.getElementById(isPz ? 'btnCcClearLogs' : '');
        if (b) b.click();
        else core.sendDeviceCommand('action', { action: 'clear_logs', payload: {} });
      };
    }
  }

  function setDeviceDetailTab(tabName) {
    if (!['control', 'localhost', 'config', 'history'].includes(tabName)) tabName = 'control';
    UX.deviceDetailTab = tabName;

    const dev = getSelectedDeviceObj();
    const isPz = dev ? core.isPaluzzBox(dev) : false;
    renderDeviceQuickSummaryStrip(dev);

    document.querySelectorAll('#cmisDevDetailTabs [data-dev-tab]').forEach(function (btn) {
      const isAct = btn.getAttribute('data-dev-tab') === tabName;
      btn.classList.toggle('is-active', isAct);
      btn.setAttribute('aria-selected', isAct ? 'true' : 'false');
    });

    const tvSec = document.getElementById('tvBoxDetailSection');
    const ccSec = document.getElementById('chamCongDetailSection');
    const lhWrap = document.getElementById('liveLocalhostEmbedWrap');
    const addrBar = document.getElementById('detLocalhostAddrBar');
    const cfgPane = document.getElementById('uxDevConfigPane');
    const histPane = document.getElementById('uxDevHistoryPane');
    const techPanel = document.getElementById('devTechDetailsPanel');

    // Chuyển đồng bộ detailViewMode trong core để giữ 100% logic iframe Localhost 1:1
    if (tabName === 'localhost') {
      if (!core.canUserMinRole('operator')) {
        core.toast('Tài khoản Chỉ xem (Viewer) không được mở giao diện điều khiển gốc Localhost 1:1.', true);
        setDeviceDetailTab('control');
        return;
      }
      core.state.detailViewMode = 'LOCALHOST';
      if (core.state.liveScreenActive) core.stopSelectedLiveScreen(false);
      core.renderSelectedDevice();
      renderVisualHardwarePipeline(null);
      if (tvSec) tvSec.hidden = true;
      if (ccSec) ccSec.hidden = true;
      if (cfgPane) cfgPane.hidden = true;
      if (histPane) histPane.hidden = true;
      if (techPanel) techPanel.hidden = true;
      if (addrBar) addrBar.hidden = false;
      const canTunnel = Boolean(dev && dev.online && dev.wsConnected && dev.supportsWebConsoleTunnel !== false);
      if (lhWrap) lhWrap.hidden = !canTunnel;
      renderLocalhostFallback(dev, !canTunnel);
      return;
    }

    core.state.detailViewMode = 'QUICK';
    if (lhWrap) lhWrap.hidden = true;
    renderLocalhostFallback(dev, false);
    if (addrBar) addrBar.hidden = true;
    const reloadLhBtn = document.getElementById('btnReloadLocalhostFrame');
    if (reloadLhBtn) reloadLhBtn.hidden = true;
    if (techPanel) techPanel.hidden = true;

    if (tabName === 'control') {
      if (cfgPane) cfgPane.hidden = true;
      if (histPane) histPane.hidden = true;
      if (tvSec) tvSec.hidden = !dev || isPz;
      if (ccSec) ccSec.hidden = !dev || !isPz;
      renderVisualHardwarePipeline(dev);
    } else if (tabName === 'config') {
      renderVisualHardwarePipeline(null);
      if (tvSec) tvSec.hidden = true;
      if (ccSec) ccSec.hidden = true;
      if (histPane) histPane.hidden = true;
      if (cfgPane) cfgPane.hidden = false;
      if (dev) renderConfigTab(dev);
    } else if (tabName === 'history') {
      renderVisualHardwarePipeline(null);
      if (tvSec) tvSec.hidden = true;
      if (ccSec) ccSec.hidden = true;
      if (cfgPane) cfgPane.hidden = true;
      if (histPane) histPane.hidden = false;
      if (dev) loadAndRenderDeviceHistory(dev, lastHistoryDevKey !== (dev.key || dev.deviceId));
      lastHistoryDevKey = dev ? (dev.key || dev.deviceId) : '';
    }
  }

  UX.modules.devices = {
    init: function (c) {
      core = c;
      if (core && core.state && !core.state.cmisDevicesTable) {
        core.state.cmisDevicesTable = { status: '', zone: '', prov: '', ward: '', school: '', branch: '', cat: 'ALL', q: '', page: 1, perPage: 50 };
      }
      ensureDevicesModeHeader();
      ensureDevicesQuickToolbar();
      ensureDetailTabsBar();
    },

    syncRbac: function () {
      const assignBtn = document.getElementById('btnFleetSubModeAssign');
      if (assignBtn && core) assignBtn.hidden = !core.canUserMinRole('operator');
      const lhTab = document.querySelector('#cmisDevDetailTabs [data-dev-tab="localhost"]');
      if (lhTab && core) lhTab.hidden = !core.canUserMinRole('operator');
      renderDevicesQuickToolbar();
      renderDeviceQuickSummaryStrip(getSelectedDeviceObj());
    },

    activate: function (subView) {
      if (!core) return;
      ensureDevicesModeHeader();
      ensureDevicesQuickToolbar();
      ensureDetailTabsBar();
      const mode = subView || UX.devicesSubView || 'CONSOLE';
      UX.devicesSubView = mode;

      const fleetSec = document.getElementById('main-tab-fleet');
      const assignSec = document.getElementById('main-tab-assign');
      const splitWrap = document.getElementById('fleetConsoleSplitWrap');
      const tableWrap = document.getElementById('cmisDevicesTableModeWrap');

      if (fleetSec) fleetSec.hidden = false;
      if (document.getElementById('btnFleetSubModeConsole')) {
        document.getElementById('btnFleetSubModeConsole').classList.toggle('is-active', mode === 'CONSOLE');
      }
      if (document.getElementById('btnFleetSubModeTable')) {
        document.getElementById('btnFleetSubModeTable').classList.toggle('is-active', mode === 'TABLE');
      }
      if (document.getElementById('btnFleetSubModeAssign')) {
        document.getElementById('btnFleetSubModeAssign').classList.toggle('is-active', mode === 'ASSIGN');
      }

      if (mode === 'ASSIGN') {
        core.state.mainTab = 'assign';
        if (splitWrap) splitWrap.hidden = true;
        if (tableWrap) tableWrap.hidden = true;
        if (assignSec) assignSec.hidden = false;
        renderDevicesQuickToolbar();
        core.renderCmisAssignTab();
      } else {
        core.state.mainTab = 'fleet';
        core.state.fleetSubMode = mode;
        if (assignSec) assignSec.hidden = true;
        if (splitWrap) splitWrap.hidden = mode !== 'CONSOLE';
        if (tableWrap) tableWrap.hidden = mode !== 'TABLE';
        core.renderAll();
        renderDevicesQuickToolbar();
        core.syncSelectedLiveScreenControlsUi();
        if (mode === 'CONSOLE') {
          setDeviceDetailTab(UX.deviceDetailTab);
        }
      }
    },

    onDeviceSelected: function (dev) {
      renderDeviceQuickSummaryStrip(dev);
      if (UX.activePillar === 'devices' && UX.devicesSubView === 'CONSOLE') {
        if (dev && core.state.detailViewMode === 'LOCALHOST') {
          UX.deviceDetailTab = 'localhost';
        }
        setDeviceDetailTab(UX.deviceDetailTab);
      }
    },

    onRenderAll: function () {
      if (!core || !core.state.overview) return;
      const pendCnt = (core.state.overview.devices || []).filter(function (d) { return !d.branchId; }).length;
      const pill = document.getElementById('uxAssignSubCount');
      if (pill) {
        pill.hidden = pendCnt === 0;
        pill.textContent = String(pendCnt);
      }
      renderDevicesQuickToolbar();
      if (UX.activePillar === 'devices' && UX.devicesSubView === 'CONSOLE') {
        const dev = getSelectedDeviceObj();
        renderDeviceQuickSummaryStrip(dev);
        if (dev && UX.deviceDetailTab === 'control') renderVisualHardwarePipeline(dev);
        if (dev && UX.deviceDetailTab === 'localhost') {
          const canTunnel = Boolean(dev.online && dev.wsConnected && dev.supportsWebConsoleTunnel !== false);
          const lhWrap = document.getElementById('liveLocalhostEmbedWrap');
          if (lhWrap) lhWrap.hidden = !canTunnel;
          renderLocalhostFallback(dev, !canTunnel);
        }
        if (dev && UX.deviceDetailTab === 'config') renderConfigTab(dev);
        if (dev && UX.deviceDetailTab === 'history') renderHistoryHtml(dev);
      }
    },

    setDetailTab: setDeviceDetailTab
  };
})();
