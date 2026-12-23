/* ============================================================================
 * MODULE 2: UNIFIED DEVICE WORKSPACE
 * - Consolidates Fleet Console + 5,000+ Table + Batch Assign under Pillar 2 (Thiết bị)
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

  function ensureDetailTabsBar() {
    const detailPanel = document.getElementById('deviceDetailPanel');
    const headerCard = document.getElementById('detHeaderCard');
    if (!detailPanel || !headerCard || document.getElementById('cmisDevDetailTabs')) return;

    // Ẩn nút chuyển chế độ 2 mục cũ trên header (đã tích hợp vào 4 tab chuẩn của Chi tiết thiết bị)
    const oldSwitch = document.getElementById('detViewModeSwitch');
    if (oldSwitch) oldSwitch.hidden = true;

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

    headerCard.insertAdjacentElement('afterend', tabsBar);

    // Khung Tab 3 (Cấu hình & Cập nhật tổng hợp) và Tab 4 (Lịch sử lệnh & Kỹ thuật)
    const cfgPane = document.createElement('div');
    cfgPane.id = 'uxDevConfigPane';
    cfgPane.hidden = true;

    const histPane = document.createElement('div');
    histPane.id = 'uxDevHistoryPane';
    histPane.hidden = true;

    const embedWrap = document.getElementById('liveLocalhostEmbedWrap');
    if (embedWrap) {
      embedWrap.insertAdjacentElement('afterend', cfgPane);
      cfgPane.insertAdjacentElement('afterend', histPane);
    } else {
      detailPanel.appendChild(cfgPane);
      detailPanel.appendChild(histPane);
    }

    tabsBar.querySelectorAll('[data-dev-tab]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        setDeviceDetailTab(btn.getAttribute('data-dev-tab'));
      });
    });
  }

  function getSelectedDeviceObj() {
    if (!core || !core.state.selectedDeviceId) return null;
    return core.findDeviceFast(core.state.selectedDeviceId);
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

    mount.innerHTML =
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
            '<span class="tag ' + (dev.updateAvailable ? 'tag-warn' : 'tag-ok') + ' mono">v' + core.escHtml(curVer) + (dev.updateAvailable && latestVer ? (' → v' + core.escHtml(latestVer)) : '') + '</span>' +
          '</div>' +
          '<p class="panel-sub" style="margin:0 0 10px">' + core.escHtml(dev.updateMessage || (dev.updateAvailable ? ('Đã có bản mới v' + latestVer + ' sẵn sàng cập nhật ngầm từ GitHub.') : 'Ứng dụng trên TV Box đang ở phiên bản mới nhất.')) + '</p>' +
          (canOp
            ? ('<div class="btn-grid-2" style="margin-bottom:10px">' +
                '<button type="button" class="btn btn-secondary btn-sm" id="btnUxCfgCheckOta">Kiểm tra bản mới</button>' +
                '<button type="button" class="btn btn-primary btn-sm" id="btnUxCfgInstallOta">Cập nhật APK ngay</button>' +
                '<button type="button" class="btn btn-outline btn-sm" id="btnUxCfgOpenA11y">Bật Trợ năng (1 bước)</button>' +
                '<button type="button" class="btn btn-outline btn-sm" id="btnUxCfgUnlockRoot">Mở khóa quyền Root/Nguồn</button>' +
              '</div>' +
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
          '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:8px">' +
            '<h3 class="panel-title">Thông số kỹ thuật &amp; Phần cứng</h3>' +
            '<span class="tag mono">ID ' + core.escHtml(core.getDevShortId(dev)) + '</span>' +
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
      if (tvSec) tvSec.hidden = true;
      if (ccSec) ccSec.hidden = true;
      if (cfgPane) cfgPane.hidden = true;
      if (histPane) histPane.hidden = true;
      if (techPanel) techPanel.hidden = true;
      if (addrBar) addrBar.hidden = false;
      if (lhWrap) lhWrap.hidden = !(dev && dev.online && dev.wsConnected && dev.supportsWebConsoleTunnel !== false);
      return;
    }

    core.state.detailViewMode = 'QUICK';
    if (lhWrap) lhWrap.hidden = true;
    if (addrBar) addrBar.hidden = true;
    if (techPanel) techPanel.hidden = true;

    if (tabName === 'control') {
      if (cfgPane) cfgPane.hidden = true;
      if (histPane) histPane.hidden = true;
      if (tvSec) tvSec.hidden = !dev || isPz;
      if (ccSec) ccSec.hidden = !dev || !isPz;
    } else if (tabName === 'config') {
      if (tvSec) tvSec.hidden = true;
      if (ccSec) ccSec.hidden = true;
      if (histPane) histPane.hidden = true;
      if (cfgPane) cfgPane.hidden = false;
      if (dev) renderConfigTab(dev);
    } else if (tabName === 'history') {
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
      ensureDevicesModeHeader();
      ensureDetailTabsBar();
    },

    syncRbac: function () {
      const assignBtn = document.getElementById('btnFleetSubModeAssign');
      if (assignBtn && core) assignBtn.hidden = !core.canUserMinRole('operator');
      const lhTab = document.querySelector('#cmisDevDetailTabs [data-dev-tab="localhost"]');
      if (lhTab && core) lhTab.hidden = !core.canUserMinRole('operator');
    },

    activate: function (subView) {
      if (!core) return;
      ensureDevicesModeHeader();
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
        core.renderCmisAssignTab();
      } else {
        core.state.mainTab = 'fleet';
        core.state.fleetSubMode = mode;
        if (assignSec) assignSec.hidden = true;
        if (splitWrap) splitWrap.hidden = mode !== 'CONSOLE';
        if (tableWrap) tableWrap.hidden = mode !== 'TABLE';
        core.renderAll();
        core.syncSelectedLiveScreenControlsUi();
        if (mode === 'CONSOLE') {
          setDeviceDetailTab(UX.deviceDetailTab);
        }
      }
    },

    onDeviceSelected: function (dev) {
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
      if (UX.activePillar === 'devices' && UX.devicesSubView === 'CONSOLE') {
        const dev = getSelectedDeviceObj();
        if (dev && UX.deviceDetailTab === 'config') renderConfigTab(dev);
        if (dev && UX.deviceDetailTab === 'history') renderHistoryHtml(dev);
      }
    },

    setDetailTab: setDeviceDetailTab
  };
})();
