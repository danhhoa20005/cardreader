/* ============================================================================
 * MODULE 3: CONTEXTUAL MULTI-SELECT BULK ACTION BAR
 * - Appears ONLY when >= 1 TV Box is checked inside Pillar 2 (Thiết bị)
 * - Works uniformly on BOTH Device List cards and 5,000+ Data Table rows
 * - Strictly hidden for Viewer (RBAC parity)
 * ============================================================================ */
(function () {
  'use strict';
  const UX = window.__CMIS_UX__;
  if (!UX) return;

  let core = null;
  const selectedIds = new Set();

  function getAllDevices() {
    return (core && core.state.overview && Array.isArray(core.state.overview.devices))
      ? core.state.overview.devices
      : [];
  }

  function getSelectedDevices() {
    const map = new Map();
    getAllDevices().forEach(function (d) { map.set(d.deviceId, d); });
    const out = [];
    selectedIds.forEach(function (id) {
      if (map.has(id)) out.push(map.get(id));
    });
    return out;
  }

  function getVisibleFilteredDevices() {
    if (UX.modules.devices && typeof UX.modules.devices.getFilteredDevices === 'function') {
      return UX.modules.devices.getFilteredDevices();
    }
    const all = getAllDevices();
    if (!core) return [];
    const s = core.state;
    if (UX.devicesSubView === 'TABLE') {
      const T = s.cmisDevicesTable || {};
      return all.filter(function (d) {
        if (T.status && d.status !== T.status) return false;
        if (T.zone && (T.zone === '__none__' ? Boolean(d.zoneId) : d.zoneId !== T.zone)) return false;
        if (T.prov && d.provinceId !== T.prov) return false;
        if (T.ward && d.wardId !== T.ward) return false;
        if (T.school && d.unitSchoolId !== T.school) return false;
        if (T.branch && d.branchId !== T.branch) return false;
        const cat = core.isPaluzzBox(d) ? 'PALUZZ_BOX' : 'TV_BOX';
        if (T.cat && T.cat !== 'ALL' && cat !== T.cat) return false;
        if (T.q && !core.matchesShortIdOrText(d, T.q, '')) return false;
        return true;
      });
    }
    return all.filter(function (d) {
      const cat = core.isPaluzzBox(d) ? 'PALUZZ_BOX' : 'TV_BOX';
      if (s.fleetZoneFilter && (s.fleetZoneFilter === '__none__' ? Boolean(d.zoneId) : d.zoneId !== s.fleetZoneFilter)) return false;
      if (s.categoryFilter && s.categoryFilter !== 'ALL' && cat !== s.categoryFilter) return false;
      if (s.healthFilter === 'ONLINE' && !d.online) return false;
      if (s.healthFilter === 'OFFLINE' && d.online) return false;
      if (s.healthFilter === 'UNSETUP' && (core.isDeviceFullySetup ? core.isDeviceFullySetup(d) : !core.isDeviceNeedsSetup(d))) return false;
      if (s.healthFilter === 'SETUP_DONE' && !(core.isDeviceFullySetup ? core.isDeviceFullySetup(d) : !core.isDeviceNeedsSetup(d))) return false;
      if (s.healthFilter === 'MAINT' && !d.maintenance) return false;
      if (s.fleetProvinceFilter && d.provinceId !== s.fleetProvinceFilter) return false;
      if (s.fleetWardFilter && d.wardId !== s.fleetWardFilter) return false;
      if (s.fleetBranchFilter && d.branchId !== s.fleetBranchFilter) return false;
      if (s.schoolFilter && d.unitSchoolId !== s.schoolFilter && d.schoolGroup !== s.schoolFilter) return false;
      if (s.searchQuery && !core.matchesShortIdOrText(d, s.searchQuery, '')) return false;
      return true;
    });
  }

  function ensureBulkBarDom() {
    const fleetSec = document.getElementById('main-tab-fleet');
    if (!fleetSec || document.getElementById('cmisContextualBulkBar')) return;

    const bar = document.createElement('div');
    bar.id = 'cmisContextualBulkBar';
    bar.className = 'ux-bulk-bar';
    bar.hidden = true;
    bar.setAttribute('role', 'region');
    bar.setAttribute('aria-label', 'Điều khiển hàng loạt theo ngữ cảnh');
    bar.innerHTML =
      '<div class="ux-bulk-top">' +
        '<div class="ux-bulk-scope">' +
          '<b id="uxBulkCountTxt">Đã chọn 0 TV Box</b>' +
          '<span id="uxBulkAppKindPill" class="ux-app-kind-pill"></span>' +
          '<span id="uxBulkSplitPill" class="tag tag-info"></span>' +
        '</div>' +
        '<div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center">' +
          '<details class="ux-drop is-right">' +
            '<summary class="dev-mini-btn">Chọn nhanh &amp; Xuất ▾</summary>' +
            '<div class="ux-drop-menu">' +
              '<div class="ux-drop-sec">Thu hẹp / Mở rộng danh sách chọn</div>' +
              '<button type="button" class="ux-drop-item" id="btnUxBulkSelFiltered">Chọn tất cả khớp lọc</button>' +
              '<button type="button" class="ux-drop-item" id="btnUxBulkSelNoPerm">Chọn máy thiếu Quyền/Trợ năng</button>' +
              '<button type="button" class="ux-drop-item" id="btnUxBulkSelOnline">Chỉ giữ máy đang bật</button>' +
              '<div class="ux-drop-sep"></div>' +
              '<div class="ux-drop-sec">Hồ sơ &amp; Báo cáo nhóm chọn</div>' +
              '<button type="button" class="ux-drop-item" id="btnUxBulkDossier2d">Biên bản Nghiệm thu nhóm chọn</button>' +
              '<button type="button" class="ux-drop-item" id="btnUxBulkExportSelectedCsv">Xuất CSV nhóm chọn</button>' +
            '</div>' +
          '</details>' +
          '<button type="button" class="dev-mini-btn" id="btnUxBulkClear">Bỏ chọn</button>' +
        '</div>' +
      '</div>' +
      '<div id="uxBulkMixedAppsNotice" class="ux-app-split-bar" style="margin-bottom:8px;background:var(--warn-bg);border-color:var(--warn-border)" hidden>' +
        '<span id="uxBulkMixedAppsTxt" style="font-size:0.78rem;font-weight:700;color:var(--warn-text)">Đang chọn lẫn 2 ứng dụng khác thể loại — nên tách riêng từng ứng dụng để điều khiển chuẩn:</span>' +
        '<div style="display:flex;gap:6px;flex-wrap:wrap">' +
          '<button type="button" class="btn btn-sm btn-outline" id="btnUxBulkKeepCardOnly">Chỉ giữ Ứng dụng 1: PM Quẹt thẻ</button>' +
          '<button type="button" class="btn btn-sm btn-outline" id="btnUxBulkKeepPaluzzOnly">Chỉ giữ Ứng dụng 2: PM Chấm công</button>' +
        '</div>' +
      '</div>' +
      '<div class="ux-bulk-actions">' +
        '<button type="button" id="btnUxBulkPrimaryAppAct" class="btn btn-sm btn-primary" data-ux-bulk-cmd="start_or_open" data-ux-bulk-lbl="Bật trực / Mở màn hình Đón Trả">Bật trực / Mở TV</button>' +
        '<button type="button" id="btnUxBulkSecondaryAppAct" class="btn btn-sm btn-secondary" data-ux-bulk-cmd="reload_or_scan" data-ux-bulk-lbl="Dò máy LAN / Tải lại trang">Dò LAN / Tải lại</button>' +
        '<button type="button" class="btn btn-sm btn-outline" id="btnUxBulkAssignBranch">Gán Phân hiệu</button>' +
        '<button type="button" class="btn btn-sm btn-outline" id="btnUxBulkEditConfig">Đổi cấu hình</button>' +
        '<details id="uxBulkMoreFold" class="ux-bulk-more">' +
          '<summary class="btn btn-sm btn-outline">Thao tác khác &amp; Nguy hiểm ▾</summary>' +
          '<div class="ux-bulk-more-tray">' +
            '<button type="button" class="btn btn-sm btn-secondary" data-ux-bulk-cmd="screenshot" data-ux-bulk-lbl="Chụp làm mới màn hình TV">Chụp màn TV</button>' +
            '<button type="button" class="btn btn-sm btn-secondary" data-ux-bulk-cmd="sync_offline" data-ux-bulk-lbl="Đẩy bù dữ liệu tồn">Đẩy bù dữ liệu</button>' +
            '<button type="button" class="btn btn-sm btn-outline" data-ux-bulk-cmd="open_accessibility" data-ux-bulk-lbl="Mở trang Cài đặt Trợ năng trên màn hình TV Box (Trụ cột 1/2)">1. Mở trang Trợ năng trên TV</button>' +
            '<button type="button" class="btn btn-sm btn-outline" data-ux-bulk-cmd="set_system_home" data-ux-bulk-lbl="Mở bảng chọn Giao diện Hệ thống trên màn hình TV Box (Trụ cột 2/2)">2. Mở chọn Hệ điều hành trên TV</button>' +
            '<button type="button" class="btn btn-sm btn-outline" data-ux-bulk-cmd="install_update" data-ux-bulk-lbl="Cập nhật APK OTA mới nhất">Cập nhật OTA</button>' +
            '<button type="button" class="btn btn-sm btn-outline" data-ux-bulk-cmd="maintenance_on" data-ux-bulk-lbl="Bật chế độ Bảo trì">Bật Bảo trì</button>' +
            '<button type="button" class="btn btn-sm btn-outline" data-ux-bulk-cmd="maintenance_off" data-ux-bulk-lbl="Tắt chế độ Bảo trì">Tắt Bảo trì</button>' +
            '<span class="ux-bulk-sep" aria-hidden="true"></span>' +
            '<button type="button" class="btn btn-sm btn-danger" data-ux-bulk-cmd="reset_app" data-ux-bulk-lbl="Mở lại phần mềm đồng loạt">Mở lại App</button>' +
            '<button type="button" class="btn btn-sm btn-danger" data-ux-bulk-cmd="reboot_device" data-ux-bulk-lbl="Khởi động lại cứng TV Box">Khởi động lại Box</button>' +
          '</div>' +
        '</details>' +
      '</div>' +
      '<div id="ctxBatchReportMount"></div>';

    const tblWrap = document.getElementById('cmisDevicesTableModeWrap');
    const splitWrap = document.getElementById('fleetConsoleSplitWrap');
    const anchor = tblWrap || splitWrap;
    if (anchor && anchor.parentNode === fleetSec) {
      fleetSec.insertBefore(bar, anchor);
    } else {
      fleetSec.insertBefore(bar, fleetSec.firstChild);
    }

    // Dải chọn nhanh ngay trên danh sách cột trái
    const listContainer = document.getElementById('deviceListContainer');
    if (listContainer && !document.getElementById('uxListSelRow')) {
      const selRow = document.createElement('div');
      selRow.id = 'uxListSelRow';
      selRow.className = 'ux-list-sel-row';
      selRow.setAttribute('data-min-role', 'operator');
      selRow.innerHTML =
        '<label style="display:inline-flex;align-items:center;gap:6px;cursor:pointer;font-weight:700">' +
          '<input id="chkUxSelectPageCards" type="checkbox" class="ux-dev-chk"> Chọn nhiều Box để thao tác hàng loạt' +
        '</label>' +
        '<span id="uxListSelCount" class="mono" style="font-weight:700;color:var(--primary-text)"></span>';
      listContainer.parentNode.insertBefore(selRow, listContainer);

      document.getElementById('chkUxSelectPageCards').addEventListener('change', function (ev) {
        const checked = Boolean(ev.target.checked);
        document.querySelectorAll('#deviceListContainer [data-ux-dev-chk]').forEach(function (inp) {
          const did = inp.getAttribute('data-ux-dev-chk');
          if (did) {
            if (checked) selectedIds.add(did);
            else selectedIds.delete(did);
          }
        });
        syncBar();
        decorateRenderedLists();
      });
    }

    document.getElementById('btnUxBulkSelFiltered').onclick = function () {
      const pool = getVisibleFilteredDevices();
      pool.forEach(function (d) { selectedIds.add(d.deviceId); });
      syncBar();
      decorateRenderedLists();
      if (UX.devicesSubView === 'SITES' && UX.modules.devices && UX.modules.devices.onRenderAll) UX.modules.devices.onRenderAll();
      core.toast('Đã chọn toàn bộ ' + pool.length + ' TV Box khớp bộ lọc hiện tại.');
    };
    document.getElementById('btnUxBulkSelNoPerm').onclick = function () {
      const pool = getVisibleFilteredDevices().filter(function (d) {
        return !d.accessibilityEnabled || (d.systemHomeOsKnown && !d.isDefaultHomeLauncher) || d.allMandatoryPermissionsGranted === false;
      });
      if (!pool.length) {
        core.toast('Không có TV Box nào thiếu Trợ năng / Giao diện Hệ thống trong phạm vi đang lọc.');
        return;
      }
      selectedIds.clear();
      pool.forEach(function (d) { selectedIds.add(d.deviceId); });
      syncBar();
      decorateRenderedLists();
      if (UX.devicesSubView === 'SITES' && UX.modules.devices && UX.modules.devices.onRenderAll) UX.modules.devices.onRenderAll();
      core.toast('Đã chọn ' + pool.length + ' TV Box thiếu Trợ năng / Giao diện Hệ thống.');
    };
    document.getElementById('btnUxBulkSelOnline').onclick = function () {
      const sel = getSelectedDevices().filter(function (d) { return d.online; });
      selectedIds.clear();
      sel.forEach(function (d) { selectedIds.add(d.deviceId); });
      syncBar();
      decorateRenderedLists();
      if (UX.devicesSubView === 'SITES' && UX.modules.devices && UX.modules.devices.onRenderAll) UX.modules.devices.onRenderAll();
    };
    document.getElementById('btnUxBulkDossier2d').onclick = function () {
      const sel = getSelectedDevices();
      if (!sel.length) return;
      if (UX.modules.devices && UX.modules.devices.open2dHandoverDossier) {
        UX.modules.devices.open2dHandoverDossier({
          devs: sel,
          title: 'Nhóm ' + sel.length + ' TV Box đang chọn',
          area: 'Biên bản nghiệm thu 2D nhóm thiết bị đã chọn'
        });
      }
    };
    document.getElementById('btnUxBulkExportSelectedCsv').onclick = function () {
      const sel = getSelectedDevices();
      if (!sel.length) return;
      const escCsv = function (v) {
        const s = String(v == null ? '' : v);
        return /[",\n\r]/.test(s) ? ('"' + s.replace(/"/g, '""') + '"') : s;
      };
      const rows = [[
        'Ma_ID', 'Ma_Cung', 'Ten_TV_Box', 'Phan_Mem', 'Phien_Ban', 'Trang_Thai',
        'Tinh_Thanh', 'Phuong_Xa', 'Truong', 'Phan_Hieu', 'Vi_Tri_Cong',
        'IP_LAN', 'MAC', 'Tro_Nang_Toan_Quyen', 'Tai_Khoan_Truong', 'Ghi_Chu'
      ]];
      sel.forEach(function (d) {
        rows.push([
          core.getDevShortId(d),
          d.hwBoxId || '',
          d.name || d.deviceName || '',
          core.isPaluzzBox(d) ? 'PM Cham cong' : 'PM Quet the',
          d.appVersion || d.versionName || '',
          d.maintenance ? 'Bao tri' : (d.online ? 'Dang bat' : 'Mat tin hieu'),
          d.provinceName || '',
          d.wardName || '',
          d.schoolName || d.schoolGroup || '',
          d.branchName || '',
          d.location || d.customTag || '',
          d.lanIp || d.ip || '',
          d.mac || '',
          (d.accessibilityEnabled && d.allMandatoryPermissionsGranted !== false) ? 'Da bat du' : 'Thieu quyen/Tro nang',
          d.loggedInUser || (d.config && d.config.username) || '',
          d.notes || ''
        ]);
      });
      const csvTxt = '\uFEFF' + rows.map(function (r) { return r.map(escCsv).join(','); }).join('\r\n');
      try {
        const blob = new Blob([csvTxt], { type: 'text/csv;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = 'cmis_nhom_tvbox_da_chon_' + sel.length + '_may.csv';
        if (document.body) document.body.appendChild(a);
        if (typeof a.click === 'function') a.click();
        if (a.parentNode) a.parentNode.removeChild(a);
        setTimeout(function () { URL.revokeObjectURL(url); }, 1500);
      } catch (_) {}
      core.toast('Đã xuất danh sách ' + sel.length + ' TV Box đang chọn (.csv).');
    };
    document.getElementById('btnUxBulkClear').onclick = function () {
      selectedIds.clear();
      syncBar();
      decorateRenderedLists();
      if (UX.devicesSubView === 'SITES' && UX.modules.devices && UX.modules.devices.onRenderAll) UX.modules.devices.onRenderAll();
    };
    const keepCardBtn = document.getElementById('btnUxBulkKeepCardOnly');
    if (keepCardBtn) {
      keepCardBtn.onclick = function () {
        const onlyCard = getSelectedDevices().filter(function (d) { return !core.isPaluzzBox(d); });
        selectedIds.clear();
        onlyCard.forEach(function (d) { selectedIds.add(d.deviceId); });
        syncBar();
        decorateRenderedLists();
        core.toast('Đã lọc chỉ giữ ' + onlyCard.length + ' máy thuộc Ứng dụng 1: PM Quẹt thẻ (CardReader).');
      };
    }
    const keepPzBtn = document.getElementById('btnUxBulkKeepPaluzzOnly');
    if (keepPzBtn) {
      keepPzBtn.onclick = function () {
        const onlyPz = getSelectedDevices().filter(function (d) { return core.isPaluzzBox(d); });
        selectedIds.clear();
        onlyPz.forEach(function (d) { selectedIds.add(d.deviceId); });
        syncBar();
        decorateRenderedLists();
        core.toast('Đã lọc chỉ giữ ' + onlyPz.length + ' máy thuộc Ứng dụng 2: PM Chấm công (Paluzz).');
      };
    }

    bar.querySelectorAll('[data-ux-bulk-cmd]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        executeUnifiedBulkCommand(
          btn.getAttribute('data-ux-bulk-cmd'),
          btn.getAttribute('data-ux-bulk-lbl')
        );
      });
    });

    document.getElementById('btnUxBulkAssignBranch').onclick = openContextualBatchAssignModal;
    document.getElementById('btnUxBulkEditConfig').onclick = openContextualBatchConfigModal;
  }

  async function executeUnifiedBulkCommand(ucmd, label) {
    if (!core || !core.canUserMinRole('operator')) return;
    const devs = getSelectedDevices();
    if (!devs.length) {
      core.toast('Hãy tích chọn ít nhất 1 TV Box trước.', true);
      return;
    }
    const tvIds = devs.filter(function (d) { return !core.isPaluzzBox(d); }).map(function (d) { return d.deviceId; });
    const pzIds = devs.filter(function (d) { return core.isPaluzzBox(d); }).map(function (d) { return d.deviceId; });

    if (ucmd === 'reboot_device' || ucmd === 'reset_app' || ucmd === 'stop_attendance') {
      const isHard = ucmd === 'reboot_device';
      const isStop = ucmd === 'stop_attendance';
      const anyOnline = devs.some(function (d) { return Boolean(d.online); });
      const ok = await core.openDangerConfirmModal({
        rushHourGuard: anyOnline,
        title: (isHard ? 'Khởi động lại cứng đồng loạt ' : (isStop ? 'Tạm dừng trực chấm công đồng loạt ' : 'Mở lại phần mềm đồng loạt ')) + devs.length + ' TV Box',
        targetLabel: devs.length + ' TV Box đang chọn (' + tvIds.length + ' PM Quẹt thẻ · ' + pzIds.length + ' PM Chấm công)',
        consequences: isHard
          ? [
              'Tắt và bật lại nguồn điện trên toàn bộ ' + devs.length + ' TV Box đã chọn (~30-60 giây).',
              'Các máy đang mất mạng chỉ giữ lệnh chờ tối đa 15 phút (tự hủy an toàn nếu tắt nguồn qua đêm).'
            ]
          : (isStop
              ? ['Tạm ngưng thu nhận dữ liệu chấm công trên các TV Box đã chọn cho tới khi bật trực lại.']
              : ['Khởi động lại tiến trình phần mềm trên ' + devs.length + ' TV Box, tạm gián đoạn vài giây.']),
        checks: [
          'Tôi đã kiểm tra đúng ' + devs.length + ' TV Box trong phạm vi chọn.',
          'Tôi xác nhận thực hiện lệnh đồng loạt này.'
        ],
        confirmLabel: isHard ? ('Khởi động lại ' + devs.length + ' Box') : (isStop ? ('Tạm dừng ' + devs.length + ' Box') : ('Mở lại App trên ' + devs.length + ' Box'))
      });
      if (!ok) return;
    }

    const res = await core.api('POST', '/api/admin/batch', {
      targets: devs.map(function (d) { return d.deviceId; }),
      operation: 'unified_action',
      unifiedAction: ucmd
    });
    if (res) {
      const rptMount = document.getElementById('ctxBatchReportMount');
      if (rptMount && core.buildBatchExecReportHtml) {
        rptMount.innerHTML = core.buildBatchExecReportHtml(res, 'btnCloseCtxBatchRpt');
        const closeB = document.getElementById('btnCloseCtxBatchRpt');
        if (closeB) closeB.onclick = function () { rptMount.innerHTML = ''; };
      }
      core.toast(res.message || ('Đã gửi "' + label + '" tới ' + devs.length + ' TV Box.'));
      core.refreshOverview();
    }
  }

  function openContextualBatchAssignModal() {
    const devs = getSelectedDevices();
    if (!devs.length) return;
    const renderBulkModal = function (selSchoolId, selBranchId, createSchoolMode, createBranchMode, draftLoc) {
      const U = (core.state.overview && core.state.overview.cmisUnits) || { schools: [], branches: [], provinces: [], wards: [] };
      const schools = U.schools || [];
      const isNewSch = Boolean(createSchoolMode || !schools.length);
      const curSchool = (!isNewSch && selSchoolId) ? schools.find(function (s) { return s.id === selSchoolId; }) || null : null;
      const branchesOfS = curSchool ? (U.branches || []).filter(function (b) { return b.schoolId === curSchool.id; }) : [];
      const isNewBr = Boolean(curSchool && (createBranchMode || !branchesOfS.length));

      core.openCmisModal(
        '<h2 class="panel-title" style="margin-bottom:6px">Gán Phân hiệu hàng loạt (' + devs.length + ' TV Box)</h2>' +
        '<p class="panel-sub" style="margin-bottom:12px">Thực hiện theo đúng trình tự: <b>1. Tạo hoặc chọn Trường trước</b> › <b>2. Chọn Phân hiệu của Trường đó</b>.</p>' +
        '<form id="uxBulkAssignForm" novalidate>' +
          '<div class="field">' +
            '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:4px">' +
              '<label class="label" style="margin:0" for="uxBulkSchoolSel">1. Trường / Đơn vị đích *</label>' +
              (schools.length
                ? ('<button type="button" class="dev-mini-btn" id="btnUxBulkToggleNewSchool" style="color:var(--primary);font-weight:700">' + (isNewSch ? 'Chọn Trường đã tạo' : '+ Tạo Trường mới') + '</button>')
                : '') +
            '</div>' +
            (!isNewSch
              ? ('<select id="uxBulkSchoolSel" class="input" required>' +
                  '<option value="">-- Chọn Trường đã tạo --</option>' +
                  schools.map(function (s) {
                    const phCnt = (U.branches || []).filter(function (b) { return b.schoolId === s.id; }).length;
                    return '<option value="' + core.escHtml(s.id) + '"' + (s.id === selSchoolId ? ' selected' : '') + '>' + core.escHtml(s.name + ' (' + phCnt + ' PH)') + '</option>';
                  }).join('') +
                  '<option value="__NEW__">+ Tạo Trường mới...</option>' +
                '</select>')
              : ('<div style="display:flex;gap:6px;align-items:center">' +
                  '<input id="uxBulkNewSchoolInp" class="input" type="text" style="flex:1;min-width:0" placeholder="Nhập tên Trường / Đơn vị cần tạo...">' +
                  '<button type="button" class="btn btn-sm btn-primary" id="btnUxBulkCreateSchoolNow" style="flex-shrink:0">Tạo Trường</button>' +
                '</div>' +
                '<div class="panel-sub" style="font-size:0.72rem;margin-top:4px">Bấm <b>Tạo Trường</b> trước để mở khóa danh sách chọn Phân hiệu ở bước 2.</div>')) +
          '</div>' +

          '<div class="field">' +
            '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:4px">' +
              '<label class="label" style="margin:0" for="uxBulkBranchSel">2. Phân hiệu của Trường *</label>' +
              (curSchool && branchesOfS.length
                ? ('<button type="button" class="dev-mini-btn" id="btnUxBulkToggleNewBranch" style="color:var(--primary);font-weight:700">' + (isNewBr ? 'Chọn PH đã có' : '+ Tạo Phân hiệu mới') + '</button>')
                : '') +
            '</div>' +
            (!curSchool
              ? '<select id="uxBulkBranchSel" class="input" disabled><option value="">Tạo hoặc chọn Trường ở bước 1 trước...</option></select>'
              : (!isNewBr
                  ? ('<select id="uxBulkBranchSel" class="input" required>' +
                      '<option value="">-- Chọn Phân hiệu của trường --</option>' +
                      branchesOfS.map(function (b) {
                        const locTxt = [b.wardName, b.provinceName].filter(Boolean).join(', ');
                        return '<option value="' + core.escHtml(b.id) + '"' + (b.id === selBranchId ? ' selected' : '') + '>' + core.escHtml(b.name + (locTxt ? (' [' + locTxt + ']') : '')) + '</option>';
                      }).join('') +
                      '<option value="__NEW__">+ Tạo Phân hiệu mới...</option>' +
                    '</select>')
                  : ('<div class="form-grid-2" style="margin-bottom:6px">' +
                      '<select id="uxBulkBrProvSel" class="input">' +
                        '<option value="">Chọn Tỉnh đặt Phân hiệu...</option>' +
                        (U.provinces || []).map(function (p) { return '<option value="' + core.escHtml(p.id) + '">' + core.escHtml(p.displayLabel || p.name) + '</option>'; }).join('') +
                      '</select>' +
                      '<select id="uxBulkBrWardSel" class="input" disabled><option value="">Chọn Phường/Xã...</option></select>' +
                    '</div>' +
                    '<div style="display:flex;gap:6px;align-items:center">' +
                      '<input id="uxBulkNewBranchInp" class="input" type="text" style="flex:1;min-width:0" value="Cơ sở chính" placeholder="Nhập tên Phân hiệu...">' +
                      '<button type="button" class="btn btn-sm btn-primary" id="btnUxBulkCreateBranchNow" style="flex-shrink:0">Tạo &amp; Chọn PH</button>' +
                    '</div>'))) +
          '</div>' +

          '<div class="field"><label class="label" for="uxBulkLocInp">Vị trí lắp đặt chung (tùy chọn)</label>' +
            '<input id="uxBulkLocInp" class="input" type="text" value="' + core.escHtml(draftLoc || '') + '" placeholder="VD: Cổng chính">' +
          '</div>' +
          '<div class="btn-grid-2" style="margin-top:12px">' +
            '<button type="button" class="btn btn-outline" id="btnUxBulkAssignCancel">Hủy</button>' +
            '<button type="submit" class="btn btn-primary"' + (!curSchool || isNewBr ? ' disabled' : '') + '>Gán ' + devs.length + ' TV Box</button>' +
          '</div>' +
        '</form>'
      );

      const getLoc = function () { return document.getElementById('uxBulkLocInp') ? document.getElementById('uxBulkLocInp').value : (draftLoc || ''); };
      document.getElementById('btnUxBulkAssignCancel').onclick = core.closeCmisModal;

      if (document.getElementById('btnUxBulkToggleNewSchool')) {
        document.getElementById('btnUxBulkToggleNewSchool').onclick = function () {
          renderBulkModal(isNewSch ? (schools[0] ? schools[0].id : '') : '', '', !isNewSch, false, getLoc());
        };
      }
      if (document.getElementById('uxBulkSchoolSel')) {
        document.getElementById('uxBulkSchoolSel').onchange = function (e) {
          const val = e.target.value;
          if (val === '__NEW__') renderBulkModal('', '', true, false, getLoc());
          else renderBulkModal(val, '', false, false, getLoc());
        };
      }
      if (document.getElementById('btnUxBulkCreateSchoolNow')) {
        const doCreateBulkSchool = async function () {
          const inp = document.getElementById('uxBulkNewSchoolInp');
          const title = inp ? inp.value.trim() : '';
          if (!title) {
            core.toast('Vui lòng nhập Tên Trường / Đơn vị cần tạo trước!', true);
            if (inp) inp.focus();
            return;
          }
          const btn = document.getElementById('btnUxBulkCreateSchoolNow');
          if (btn) btn.disabled = true;
          const r = await core.api('POST', '/api/units/schools', { name: title });
          if (btn) btn.disabled = false;
          if (r && r.item) {
            await core.refreshOverview();
            core.toast('Đã tạo Trường "' + r.item.name + '" — bây giờ hãy tạo / chọn Phân hiệu!');
            renderBulkModal(r.item.id, '', false, true, getLoc());
          }
        };
        document.getElementById('btnUxBulkCreateSchoolNow').onclick = doCreateBulkSchool;
        if (document.getElementById('uxBulkNewSchoolInp')) {
          document.getElementById('uxBulkNewSchoolInp').onkeydown = function (ev) {
            if (ev.key === 'Enter') { ev.preventDefault(); doCreateBulkSchool(); }
          };
        }
      }
      if (document.getElementById('btnUxBulkToggleNewBranch') && curSchool) {
        document.getElementById('btnUxBulkToggleNewBranch').onclick = function () {
          renderBulkModal(curSchool.id, '', false, !isNewBr, getLoc());
        };
      }
      if (document.getElementById('uxBulkBranchSel') && curSchool) {
        document.getElementById('uxBulkBranchSel').onchange = function (e) {
          if (e.target.value === '__NEW__') renderBulkModal(curSchool.id, '', false, true, getLoc());
        };
      }
      if (document.getElementById('uxBulkBrProvSel')) {
        document.getElementById('uxBulkBrProvSel').onchange = function (e) {
          const wSel = document.getElementById('uxBulkBrWardSel');
          if (!wSel) return;
          const pId = e.target.value;
          const pWards = pId ? (U.wards || []).filter(function (w) { return w.provinceId === pId; }) : [];
          wSel.disabled = !pId;
          wSel.innerHTML = '<option value="">Chọn Phường/Xã...</option>' + pWards.map(function (w) {
            return '<option value="' + core.escHtml(w.id) + '">' + core.escHtml(w.name) + '</option>';
          }).join('');
        };
      }
      if (document.getElementById('btnUxBulkCreateBranchNow') && curSchool) {
        const doCreateBulkBr = async function () {
          const bName = document.getElementById('uxBulkNewBranchInp') ? document.getElementById('uxBulkNewBranchInp').value.trim() : '';
          const pId = document.getElementById('uxBulkBrProvSel') ? document.getElementById('uxBulkBrProvSel').value : '';
          const wId = document.getElementById('uxBulkBrWardSel') ? document.getElementById('uxBulkBrWardSel').value : '';
          if (!bName) { core.toast('Vui lòng nhập tên Phân hiệu.', true); return; }
          if (!pId || !wId) { core.toast('Vui lòng chọn Tỉnh/Thành và Phường/Xã đặt Phân hiệu.', true); return; }
          const btn = document.getElementById('btnUxBulkCreateBranchNow');
          if (btn) btn.disabled = true;
          const r = await core.api('POST', '/api/units/branches', { schoolId: curSchool.id, provinceId: pId, wardId: wId, name: bName });
          if (btn) btn.disabled = false;
          if (r && r.item) {
            await core.refreshOverview();
            core.toast('Đã tạo & chọn Phân hiệu "' + r.item.name + '"!');
            renderBulkModal(curSchool.id, r.item.id, false, false, getLoc());
          }
        };
        document.getElementById('btnUxBulkCreateBranchNow').onclick = doCreateBulkBr;
      }

      document.getElementById('uxBulkAssignForm').onsubmit = async function (ev) {
        ev.preventDefault();
        if (!curSchool) {
          core.toast('Vui lòng tạo hoặc chọn Trường trước!', true);
          return;
        }
        const bSel = document.getElementById('uxBulkBranchSel');
        const bId = bSel ? bSel.value : '';
        if (!bId || bId === '__NEW__') {
          core.toast('Vui lòng chọn Phân hiệu của Trường trước khi gán!', true);
          return;
        }
        const res = await core.api('POST', '/api/devices/batch-assign', {
          deviceKeys: devs.map(function (d) { return d.key || d.deviceId; }),
          branchId: bId,
          location: getLoc().trim()
        });
        if (res && res.ok) {
          core.closeCmisModal();
          core.toast(res.message || ('Đã gán thành công ' + devs.length + ' TV Box!'));
          selectedIds.clear();
          syncBar();
          await core.refreshOverview();
        }
      };
    };
    renderBulkModal('', '', false, false, '');
  }

  function openContextualBatchConfigModal() {
    const devs = getSelectedDevices();
    if (!devs.length) return;
    const tvIds = devs.filter(function (d) { return !core.isPaluzzBox(d); }).map(function (d) { return d.deviceId; });
    const pzIds = devs.filter(function (d) { return core.isPaluzzBox(d); }).map(function (d) { return d.deviceId; });

    core.openCmisModal(
      '<h2 class="panel-title" style="margin-bottom:6px">Đổi cấu hình hàng loạt (' + devs.length + ' TV Box)</h2>' +
      '<p class="panel-sub" style="margin-bottom:12px">Áp dụng cho ' + tvIds.length + ' Box Quẹt thẻ và ' + pzIds.length + ' Box Chấm công đang chọn. Để trống trường nào sẽ giữ nguyên giá trị cũ.</p>' +
      '<form id="uxBulkCfgForm">' +
        '<div class="form-grid-2">' +
          '<div class="field"><label class="label" for="uxBkSys">Hệ thống áp dụng</label>' +
            '<select id="uxBkSys" class="input">' +
              '<option value="">Giữ nguyên</option>' +
              '<option value="DONTRA">Đón Trả (dontrahs.com)</option>' +
              '<option value="DIEMDANH">Điểm Danh (diemdanhhs.com)</option>' +
              '<option value="PALUZZ">PALUZZ (paluzz.com)</option>' +
            '</select>' +
          '</div>' +
          '<div class="field"><label class="label" for="uxBkRoute">Trang mặc định (PM Quẹt thẻ)</label>' +
            '<select id="uxBkRoute" class="input">' +
              '<option value="">Giữ nguyên</option>' +
              '<option value="/check-in-out">Quẹt thẻ (/check-in-out)</option>' +
              '<option value="/tin-hieu-toan-truong">Tín hiệu toàn trường</option>' +
              '<option value="/tin-hieu-don-tra">Tín hiệu đón trả</option>' +
            '</select>' +
          '</div>' +
        '</div>' +
        '<div class="form-grid-2">' +
          '<div class="field"><label class="label" for="uxBkUser">Tài khoản trường</label><input id="uxBkUser" class="input" type="text" placeholder="Trống = giữ nguyên"></div>' +
          '<div class="field"><label class="label" for="uxBkPass">Mật khẩu trường</label><input id="uxBkPass" class="input" type="password" placeholder="Trống = giữ nguyên"></div>' +
        '</div>' +
        '<div class="btn-grid-2" style="margin-top:12px">' +
          '<button type="button" class="btn btn-outline" id="btnUxBkCfgCancel">Hủy</button>' +
          '<button type="submit" class="btn btn-primary">Áp dụng cho ' + devs.length + ' Box</button>' +
        '</div>' +
      '</form>'
    );

    document.getElementById('btnUxBkCfgCancel').onclick = core.closeCmisModal;
    document.getElementById('uxBulkCfgForm').onsubmit = async function (ev) {
      ev.preventDefault();
      const sys = document.getElementById('uxBkSys').value;
      const route = document.getElementById('uxBkRoute').value;
      const user = document.getElementById('uxBkUser').value.trim();
      const pass = document.getElementById('uxBkPass').value;
      const urlMap = { DONTRA: 'https://dontrahs.com', DIEMDANH: 'https://diemdanhhs.com', PALUZZ: 'https://paluzz.com' };

      if (tvIds.length) {
        const tvPayload = { keepExistingPassword: true, connectNow: true };
        if (sys && urlMap[sys]) tvPayload.targetUrl = urlMap[sys];
        if (route) tvPayload.autoRouteAfterLogin = route;
        if (user) tvPayload.username = user;
        if (pass) tvPayload.password = pass;
        await core.api('POST', '/api/admin/batch', { targets: tvIds, operation: 'config', config: tvPayload });
      }
      if (pzIds.length) {
        const pzPayload = {};
        if (sys) pzPayload.appMode = sys;
        if (user) pzPayload.username = user;
        if (pass) pzPayload.password = pass;
        await core.api('POST', '/api/admin/batch', { targets: pzIds, operation: 'command', commandType: 'chamcong', payload: { action: 'update_config', payload: pzPayload } });
      }
      core.closeCmisModal();
      core.toast('Đã đẩy cấu hình hàng loạt tới ' + devs.length + ' TV Box!');
      await core.refreshOverview();
    };
  }

  function syncBar() {
    const bar = document.getElementById('cmisContextualBulkBar');
    if (!bar || !core) return;
    const canOp = core.canUserMinRole('operator');
    if (!canOp) {
      selectedIds.clear();
      bar.hidden = true;
      return;
    }

    const validMap = new Set(getAllDevices().map(function (d) { return d.deviceId; }));
    Array.from(selectedIds).forEach(function (id) {
      if (!validMap.has(id)) selectedIds.delete(id);
    });

    const devs = getSelectedDevices();
    const shouldShow = UX.activePillar === 'devices' && UX.devicesSubView !== 'ASSIGN' && devs.length > 0;
    bar.hidden = !shouldShow;

    const tvCnt = devs.filter(function (d) { return !core.isPaluzzBox(d); }).length;
    const pzCnt = devs.length - tvCnt;
    const onCnt = devs.filter(function (d) { return d.online; }).length;
    const offCnt = devs.length - onCnt;
    const siteKeys = new Set();
    devs.forEach(function (d) {
      siteKeys.add(d.branchId || d.unitSchoolId || d.schoolGroup || '__UNASSIGNED__');
    });
    const filtCnt = getVisibleFilteredDevices().length;

    if (document.getElementById('uxBulkCountTxt')) {
      document.getElementById('uxBulkCountTxt').textContent = 'Đã chọn ' + devs.length + ' TV Box';
    }
    const appKindEl = document.getElementById('uxBulkAppKindPill');
    if (appKindEl) {
      if (tvCnt > 0 && pzCnt === 0) {
        appKindEl.className = 'ux-app-kind-pill is-cardreader';
        appKindEl.textContent = 'Ứng dụng 1 · PM Quẹt thẻ';
      } else if (pzCnt > 0 && tvCnt === 0) {
        appKindEl.className = 'ux-app-kind-pill is-paluzz';
        appKindEl.textContent = 'Ứng dụng 2 · PM Chấm công';
      } else {
        appKindEl.className = 'tag tag-warn';
        appKindEl.textContent = 'Lẫn 2 ứng dụng khác thể loại';
      }
    }
    if (document.getElementById('uxBulkSplitPill')) {
      document.getElementById('uxBulkSplitPill').textContent =
        'tại ' + siteKeys.size + ' Điểm/Phân hiệu · ' + onCnt + ' Bật / ' + offCnt + ' Tắt · ' + tvCnt + ' PM Quẹt thẻ · ' + pzCnt + ' PM Chấm công';
    }
    const mixedNotice = document.getElementById('uxBulkMixedAppsNotice');
    if (mixedNotice) {
      mixedNotice.hidden = !(tvCnt > 0 && pzCnt > 0);
      const keepC = document.getElementById('btnUxBulkKeepCardOnly');
      const keepP = document.getElementById('btnUxBulkKeepPaluzzOnly');
      if (keepC) keepC.textContent = 'Chỉ giữ Ứng dụng 1: PM Quẹt thẻ (' + tvCnt + ')';
      if (keepP) keepP.textContent = 'Chỉ giữ Ứng dụng 2: PM Chấm công (' + pzCnt + ')';
    }
    const priActBtn = document.getElementById('btnUxBulkPrimaryAppAct');
    const secActBtn = document.getElementById('btnUxBulkSecondaryAppAct');
    if (priActBtn && secActBtn) {
      if (tvCnt > 0 && pzCnt === 0) {
        priActBtn.textContent = 'Mở trang Đón trả TV';
        priActBtn.setAttribute('data-ux-bulk-lbl', 'Mở trang Đón trả trên TV (PM Quẹt thẻ)');
        secActBtn.textContent = 'Tải lại trang Kiosk';
        secActBtn.setAttribute('data-ux-bulk-lbl', 'Tải lại trang Kiosk (PM Quẹt thẻ)');
      } else if (pzCnt > 0 && tvCnt === 0) {
        priActBtn.textContent = 'Bật trực 24/7';
        priActBtn.setAttribute('data-ux-bulk-lbl', 'Bật trực chấm công 24/7 (PM Chấm công)');
        secActBtn.textContent = 'Quét máy Mặt/VT LAN';
        secActBtn.setAttribute('data-ux-bulk-lbl', 'Quét dò máy Khuôn mặt & Vân tay LAN (PM Chấm công)');
      } else {
        priActBtn.textContent = 'Bật trực / Mở TV';
        priActBtn.setAttribute('data-ux-bulk-lbl', 'Bật trực / Mở màn hình Đón Trả');
        secActBtn.textContent = 'Dò LAN / Tải lại';
        secActBtn.setAttribute('data-ux-bulk-lbl', 'Dò máy LAN / Tải lại trang');
      }
    }
    if (document.getElementById('btnUxBulkSelFiltered')) {
      document.getElementById('btnUxBulkSelFiltered').textContent = 'Chọn tất cả khớp lọc (' + filtCnt + ')';
    }
    if (document.getElementById('uxListSelCount')) {
      document.getElementById('uxListSelCount').textContent = devs.length > 0 ? ('Đã chọn ' + devs.length) : '';
    }
  }

  function decorateRenderedLists() {
    if (!core) return;
    const canOp = core.canUserMinRole('operator');

    // 1. Gắn checkbox chọn nhiều lên từng thẻ TV Box trong cột trái (#deviceListContainer)
    document.querySelectorAll('#deviceListContainer .dev-item[data-ux-dev-id]').forEach(function (card) {
      const did = card.getAttribute('data-ux-dev-id');
      let chkWrap = card.querySelector('.ux-dev-chk-wrap');
      if (!canOp) {
        if (chkWrap) {
          if (typeof chkWrap.remove === 'function') chkWrap.remove();
          else if (chkWrap.parentNode) chkWrap.parentNode.removeChild(chkWrap);
        }
        card.classList.remove('is-bulk-checked');
        return;
      }
      if (!chkWrap) {
        const nameWrap = card.querySelector('.dev-name');
        if (nameWrap) {
          chkWrap = document.createElement('label');
          chkWrap.className = 'ux-dev-chk-wrap';
          chkWrap.title = 'Tích chọn để điều khiển hàng loạt';
          const inp = document.createElement('input');
          inp.type = 'checkbox';
          inp.className = 'ux-dev-chk';
          inp.setAttribute('data-ux-dev-chk', did);
          inp.addEventListener('click', function (ev) { ev.stopPropagation(); });
          inp.addEventListener('change', function (ev) {
            ev.stopPropagation();
            if (inp.checked) selectedIds.add(did);
            else selectedIds.delete(did);
            card.classList.toggle('is-bulk-checked', inp.checked);
            syncBar();
          });
          chkWrap.addEventListener('click', function (ev) { ev.stopPropagation(); });
          chkWrap.appendChild(inp);
          nameWrap.insertBefore(chkWrap, nameWrap.firstChild);
        }
      }
      const inp = card.querySelector('.ux-dev-chk');
      const isChk = selectedIds.has(did);
      if (inp) inp.checked = isChk;
      card.classList.toggle('is-bulk-checked', isChk);
    });

    // 2. Gắn checkbox chọn nhiều lên toàn bộ bảng ứng dụng trong chế độ 5.000+ máy (#cmisDevTblMount)
    if (canOp) {
      document.querySelectorAll('#cmisDevTblMount table.cmis-tbl').forEach(function (tbl) {
        const theadTr = tbl.querySelector('thead tr');
        if (theadTr && !theadTr.querySelector('.ux-tbl-chk-th')) {
          const th = document.createElement('th');
          th.className = 'ux-tbl-chk-th';
          th.style.width = '34px';
          const allChk = document.createElement('input');
          allChk.type = 'checkbox';
          allChk.className = 'ux-dev-chk';
          allChk.title = 'Chọn tất cả dòng của ứng dụng này trên trang';
          allChk.addEventListener('change', function () {
            tbl.querySelectorAll('tbody input[data-ux-tbl-chk]').forEach(function (c) {
              const did = c.getAttribute('data-ux-tbl-chk');
              c.checked = allChk.checked;
              if (allChk.checked) selectedIds.add(did);
              else selectedIds.delete(did);
            });
            syncBar();
          });
          th.appendChild(allChk);
          theadTr.insertBefore(th, theadTr.firstChild);
        }
        tbl.querySelectorAll('tbody tr[data-ux-row-dev-id]').forEach(function (tr) {
          const did = tr.getAttribute('data-ux-row-dev-id');
          if (!tr.querySelector('.ux-tbl-chk-td')) {
            const td = document.createElement('td');
            td.className = 'ux-tbl-chk-td';
            td.setAttribute('data-stop-row', '1');
            const inp = document.createElement('input');
            inp.type = 'checkbox';
            inp.className = 'ux-dev-chk';
            inp.setAttribute('data-ux-tbl-chk', did);
            inp.checked = selectedIds.has(did);
            inp.addEventListener('click', function (ev) { ev.stopPropagation(); });
            inp.addEventListener('change', function () {
              if (inp.checked) selectedIds.add(did);
              else selectedIds.delete(did);
              syncBar();
            });
            td.appendChild(inp);
            tr.insertBefore(td, tr.firstChild);
          } else {
            const inp = tr.querySelector('input[data-ux-tbl-chk]');
            if (inp) inp.checked = selectedIds.has(did);
          }
        });
      });
    }
  }

  UX.modules.bulk = {
    init: function (c) {
      core = c;
      ensureBulkBarDom();
    },
    onRenderAll: function () {
      ensureBulkBarDom();
      decorateRenderedLists();
      syncBar();
    },
    syncBar: syncBar,
    getSelectedIds: function () { return Array.from(selectedIds); },
    selectIds: function (ids) {
      selectedIds.clear();
      (ids || []).forEach(function (id) { selectedIds.add(id); });
      decorateRenderedLists();
      syncBar();
    },
    selectIdsAndOpen: function (ids) {
      selectedIds.clear();
      (ids || []).forEach(function (id) { if (id) selectedIds.add(id); });
      UX.navigate('devices', { devicesSubView: 'TABLE' });
      decorateRenderedLists();
      syncBar();
    }
  };
})();
