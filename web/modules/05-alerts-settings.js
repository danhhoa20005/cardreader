/* ============================================================================
 * MODULE 5: UNIFIED ALERTS + ACTIVITY (PILLAR 5) & RBAC SETTINGS (PILLAR 6)
 * - Pillar 5 (Cảnh báo): [1. Cảnh báo & Chẩn đoán] | [2. Lịch sử lệnh & Hoạt động]
 * - Pillar 6 (Cài đặt):  [1. Tài khoản của tôi (V/O/A)] | [2. Hệ thống & OTA (Admin)]
 *                        | [3. Người dùng & Phân quyền (Admin)] | [4. Bảo mật & Phiên (Admin)]
 * ============================================================================ */
(function () {
  'use strict';
  const UX = window.__CMIS_UX__;
  if (!UX) return;

  let core = null;

  // ==================== PILLAR 5: CẢNH BÁO, LỊCH SỬ LỆNH & NHẬT KÝ HỆ THỐNG ====================
  const evState = {
    filter: 'ALL',     // ALL | ERROR | WARN | OK | AUDIT
    query: '',
    auditItems: [],
    auditLoaded: false,
    auditLoading: false
  };

  function stripAccentsEv(s) {
    return String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D').toLowerCase();
  }

  function ensureAlertsHeaderDom() {
    const alertsSec = document.getElementById('main-tab-alerts');
    if (!alertsSec || document.getElementById('uxAlertsHeader')) return;

    const hdr = document.createElement('div');
    hdr.id = 'uxAlertsHeader';
    hdr.className = 'ux-subbar';
    hdr.hidden = true;
    hdr.innerHTML =
      '<div class="ux-subbar-title">' +
        '<h1>Cảnh báo &amp; Lịch sử hoạt động</h1>' +
        '<div class="ux-tabs" role="tablist" aria-label="Phân mục Cảnh báo">' +
          '<button type="button" role="tab" class="ux-tab-btn is-active" data-alerts-sub="diagnostics">Cảnh báo &amp; Chẩn đoán <span id="uxAlertsSubCount" class="ux-tab-pill is-danger" hidden>0</span></button>' +
          '<button type="button" role="tab" class="ux-tab-btn" data-alerts-sub="commands">Lịch sử lệnh &amp; Hoạt động</button>' +
          '<button type="button" role="tab" class="ux-tab-btn" data-alerts-sub="events">Nhật ký hệ thống &amp; Kiểm toán <span id="uxEventsSubCount" class="ux-tab-pill" hidden>0</span></button>' +
        '</div>' +
      '</div>';

    const evPane = document.createElement('section');
    evPane.id = 'uxSystemEventsPane';
    evPane.hidden = true;

    alertsSec.parentNode.insertBefore(hdr, alertsSec);
    alertsSec.parentNode.insertBefore(evPane, alertsSec);
    hdr.querySelectorAll('[data-alerts-sub]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        activateAlerts(btn.getAttribute('data-alerts-sub'));
      });
    });
  }

  async function loadAuditLogsIfAdmin(force) {
    if (!core || !core.canUserMinRole('admin')) return;
    if (evState.auditLoading || (evState.auditLoaded && !force)) return;
    evState.auditLoading = true;
    try {
      const r = await core.api('GET', '/api/audit');
      if (r && Array.isArray(r.audit)) {
        evState.auditItems = r.audit;
        evState.auditLoaded = true;
      }
    } catch (_) {}
    evState.auditLoading = false;
    if (UX.activePillar === 'alerts' && UX.alertsSubTab === 'events') {
      renderSystemEventsPane(true);
    }
  }

  function collectUnifiedSystemEvents() {
    if (!core || !core.state.overview) return [];
    const ov = core.state.overview;
    const isAdm = core.canUserMinRole('admin');
    const out = [];

    const fEvents = Array.isArray(ov.fleetEvents) ? ov.fleetEvents : [];
    for (let i = 0; i < fEvents.length; i++) {
      const e = fEvents[i];
      const lvl = String(e.level || 'INFO').toUpperCase();
      const tone = (lvl === 'ERROR' || lvl === 'CRITICAL') ? 'ERROR' : (lvl === 'WARN' || lvl === 'WARNING' ? 'WARN' : 'OK');
      out.push({
        source: 'Sự kiện thiết bị',
        tone: tone,
        badgeLabel: tone === 'ERROR' ? 'Sự cố' : (tone === 'WARN' ? 'Cảnh báo' : 'Hoạt động'),
        timeText: e.time || (e.atMs ? core.cmisAgo(e.atMs) : '—'),
        sortMs: Number(e.atMs || 0) || (Date.now() - i * 1000),
        title: e.title || 'Sự kiện hệ thống',
        detail: e.detail || e.message || '',
        actor: 'Hệ thống',
        deviceId: e.deviceId || ''
      });
    }

    const diagItems = (ov.cmisDiagnostics && Array.isArray(ov.cmisDiagnostics.items)) ? ov.cmisDiagnostics.items : [];
    for (let j = 0; j < diagItems.length; j++) {
      const d = diagItems[j];
      if (d.deviceCategory === 'SERVER') {
        const isCrit = d.level === 'critical';
        out.push({
          source: 'Máy chủ CMIS',
          tone: isCrit ? 'ERROR' : 'WARN',
          badgeLabel: isCrit ? 'Lỗi Server' : 'Cảnh báo Server',
          timeText: d.timeText || (d.atMs ? core.cmisAgo(d.atMs) : 'Gần đây'),
          sortMs: Number(d.atMs || 0) || (Date.now() - j * 500),
          title: (d.code ? ('[' + d.code + '] ') : '') + (d.title || 'Cảnh báo máy chủ'),
          detail: [d.detail, d.fixHint ? ('Khuyến nghị: ' + d.fixHint) : ''].filter(Boolean).join(' — '),
          actor: d.sourceLabel || 'Server',
          deviceId: ''
        });
      }
    }

    if (isAdm && Array.isArray(evState.auditItems)) {
      for (let k = 0; k < evState.auditItems.length; k++) {
        const a = evState.auditItems[k];
        out.push({
          source: 'Kiểm toán bảo mật',
          tone: 'AUDIT',
          badgeLabel: 'Kiểm toán',
          timeText: a.time || (a.atMs ? core.cmisAgo(a.atMs) : '—'),
          sortMs: Number(a.atMs || a.ts || 0) || (Date.now() - k * 800),
          title: a.action || 'Thao tác quản trị',
          detail: [a.target, a.ip ? ('IP: ' + a.ip) : '', a.hash ? ('SHA: ' + String(a.hash).slice(0, 10)) : ''].filter(Boolean).join(' · '),
          actor: a.actor || a.user || 'admin',
          deviceId: ''
        });
      }
    }

    out.sort(function (a, b) { return b.sortMs - a.sortMs; });
    return out;
  }

  function exportSystemEventsCsv(rows) {
    if (!rows || !rows.length) {
      core.toast('Chưa có dòng nhật ký nào để xuất CSV.', true);
      return;
    }
    const escCsv = function (v) {
      const s = String(v == null ? '' : v).replace(/"/g, '""');
      return '"' + s + '"';
    };
    const lines = ['"Thời gian","Phân loại","Nguồn","Nội dung","Chi tiết","Người thực hiện"'];
    rows.forEach(function (r) {
      lines.push([r.timeText, r.badgeLabel, r.source, r.title, r.detail, r.actor].map(escCsv).join(','));
    });
    try {
      const blob = new Blob(['\uFEFF' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'cmis_nhat_ky_he_thong.csv';
      document.body.appendChild(a);
      a.click();
      setTimeout(function () { URL.revokeObjectURL(url); a.remove(); }, 400);
      core.toast('Đã xuất tệp CSV nhật ký hệ thống (' + rows.length + ' dòng).');
    } catch (_) {
      core.toast('Đã chuẩn bị dữ liệu nhật ký CSV.');
    }
  }

  function renderSystemEventsPane(force) {
    const mount = document.getElementById('uxSystemEventsPane');
    if (!mount || !core) return;
    const activeEl = document.activeElement;
    if (!force && activeEl && mount.contains && mount.contains(activeEl) && activeEl.tagName === 'INPUT') {
      return;
    }

    const isAdm = core.canUserMinRole('admin');
    if (isAdm && !evState.auditLoaded && !evState.auditLoading) {
      loadAuditLogsIfAdmin(false);
    }

    const allRows = collectUnifiedSystemEvents();
    let errCnt = 0, warnCnt = 0, okCnt = 0, audCnt = 0;
    allRows.forEach(function (r) {
      if (r.tone === 'ERROR') errCnt++;
      else if (r.tone === 'WARN') warnCnt++;
      else if (r.tone === 'AUDIT') audCnt++;
      else okCnt++;
    });

    const qNorm = stripAccentsEv(evState.query.trim());
    const filtered = allRows.filter(function (r) {
      if (evState.filter !== 'ALL' && r.tone !== evState.filter) return false;
      if (!qNorm) return true;
      return stripAccentsEv(r.source + ' ' + r.title + ' ' + r.detail + ' ' + r.actor + ' ' + r.timeText).includes(qNorm);
    });

    const esc = core.escHtml;
    const num = core.fmtNumVi;
    mount.innerHTML =
      '<div class="panel ux-events-bar">' +
        '<div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">' +
          '<button type="button" class="filter-chip' + (evState.filter === 'ALL' ? ' is-active' : '') + '" data-ux-evf="ALL">Tất cả (' + num(allRows.length) + ')</button>' +
          '<button type="button" class="filter-chip' + (evState.filter === 'ERROR' ? ' is-active' : '') + '" data-ux-evf="ERROR">Sự cố &amp; Lỗi (' + num(errCnt) + ')</button>' +
          '<button type="button" class="filter-chip' + (evState.filter === 'WARN' ? ' is-active' : '') + '" data-ux-evf="WARN">Cảnh báo (' + num(warnCnt) + ')</button>' +
          '<button type="button" class="filter-chip' + (evState.filter === 'OK' ? ' is-active' : '') + '" data-ux-evf="OK">Hoạt động (' + num(okCnt) + ')</button>' +
          (isAdm ? ('<button type="button" class="filter-chip' + (evState.filter === 'AUDIT' ? ' is-active' : '') + '" data-ux-evf="AUDIT">Kiểm toán bảo mật (' + num(audCnt) + ')</button>') : '') +
        '</div>' +
        '<div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">' +
          '<input id="uxSysEvSearch" type="search" class="input" style="min-height:33px;width:230px;padding:4px 10px;font-size:0.79rem" placeholder="Tìm sự kiện, tài khoản, IP, Box..." value="' + esc(evState.query) + '">' +
          '<button type="button" class="btn btn-sm btn-outline" id="btnUxSysEvExportCsv">Xuất nhật ký (.csv)</button>' +
          '<button type="button" class="btn btn-sm btn-secondary" id="btnUxSysEvRefresh">Làm mới</button>' +
        '</div>' +
      '</div>' +

      '<div class="panel">' +
        (filtered.length > 25
          ? ('<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:8px">' +
              '<span class="panel-sub">Đang hiển thị <b>' + num(evState.expandedAll ? Math.min(filtered.length, 150) : Math.min(filtered.length, 25)) + '/' + num(filtered.length) + '</b> sự kiện (trải dài tự nhiên không dùng cuộn lồng)</span>' +
              '<button type="button" class="dev-mini-btn" id="btnUxSysEvToggleExpand">' + (evState.expandedAll ? 'Thu gọn bớt ▴' : ('Mở rộng xem thêm (' + num(Math.min(filtered.length, 150)) + ') ▾')) + '</button>' +
            '</div>')
          : '') +
        (filtered.length === 0
          ? '<div class="ux-state-box">Không có dòng nhật ký nào khớp bộ lọc hiện tại.</div>'
          : ('<div style="overflow-x:auto"><table class="cmis-tbl"><thead><tr><th>Thời gian</th><th>Mức độ</th><th>Nguồn</th><th>Sự kiện / Hành động</th><th>Thực hiện</th><th style="text-align:right">Liên kết</th></tr></thead><tbody>' +
              filtered.slice(0, evState.expandedAll ? 150 : 25).map(function (r) {
                const stKey = r.tone === 'ERROR' ? 'down' : (r.tone === 'WARN' ? 'warn' : (r.tone === 'AUDIT' ? 'info' : 'ok'));
                return '<tr>' +
                  '<td class="mono" style="white-space:nowrap;font-size:0.76rem">' + esc(r.timeText) + '</td>' +
                  '<td>' + core.cmisStatusTag(stKey, r.badgeLabel) + '</td>' +
                  '<td style="white-space:nowrap;font-weight:600">' + esc(r.source) + '</td>' +
                  '<td><b>' + esc(r.title) + '</b>' + (r.detail ? ('<div class="panel-sub" style="font-size:0.74rem;margin-top:2px">' + esc(r.detail) + '</div>') : '') + '</td>' +
                  '<td class="mono" style="font-size:0.76rem">' + esc(r.actor) + '</td>' +
                  '<td style="text-align:right;white-space:nowrap">' +
                    (r.deviceId ? ('<button type="button" class="dev-mini-btn" data-ux-ev-dev="' + esc(r.deviceId) + '">Mở Box</button>') : '<span class="panel-sub">—</span>') +
                  '</td>' +
                '</tr>';
              }).join('') +
            '</tbody></table></div>')) +
      '</div>';

    const btnEvExp = document.getElementById('btnUxSysEvToggleExpand');
    if (btnEvExp) {
      btnEvExp.onclick = function () {
        evState.expandedAll = !evState.expandedAll;
        renderSystemEventsPane(true);
      };
    }

    mount.querySelectorAll('[data-ux-evf]').forEach(function (btn) {
      btn.onclick = function () {
        evState.filter = btn.getAttribute('data-ux-evf') || 'ALL';
        renderSystemEventsPane(true);
      };
    });

    const sInp = document.getElementById('uxSysEvSearch');
    if (sInp) {
      sInp.oninput = function () {
        evState.query = sInp.value || '';
        const pos = sInp.selectionStart;
        renderSystemEventsPane(true);
        const nxt = document.getElementById('uxSysEvSearch');
        if (nxt && typeof nxt.focus === 'function') {
          nxt.focus();
          try { nxt.setSelectionRange(pos, pos); } catch (_) {}
        }
      };
    }

    const expBtn = document.getElementById('btnUxSysEvExportCsv');
    if (expBtn) expBtn.onclick = function () { exportSystemEventsCsv(filtered); };
    const refBtn = document.getElementById('btnUxSysEvRefresh');
    if (refBtn) {
      refBtn.onclick = async function () {
        refBtn.disabled = true;
        await core.refreshOverview();
        if (isAdm) await loadAuditLogsIfAdmin(true);
        refBtn.disabled = false;
        renderSystemEventsPane(true);
        core.toast('Đã làm mới nhật ký hệ thống & kiểm toán.');
      };
    }
    mount.querySelectorAll('[data-ux-ev-dev]').forEach(function (btn) {
      btn.onclick = function () {
        core.jumpToFleetDevice(btn.getAttribute('data-ux-ev-dev'));
      };
    });
  }

  const alTriage = {
    levelFilter: 'ACTIONABLE', // ACTIONABLE | critical | warning | info | ACKED
    groupMode: 'CODE',         // CODE | SITE | FLAT
    source: '',
    category: '',
    provinceId: '',
    query: '',
    items: [],
    counts: null,
    checkedAtMs: 0,
    loading: false,
    loadedAll: false,
    openGroups: {}
  };

  const ISSUE_GROUP_META = {
    ERR_BOX_OFFLINE: {
      title: 'TV Box mất tín hiệu kết nối (Mất điện / Đứt mạng trường)',
      hint: 'Kiểm tra nguồn điện & dây LAN tại cổng trường; có thể đặt sẵn Cấu hình chờ hoặc Tạm ẩn khi trường đang cúp điện.',
      batchCmd: '',
      batchLbl: ''
    },
    ERR_MISSING_ACCESSIBILITY: {
      title: 'Chưa bật Trợ năng TV Box (Trụ cột bắt buộc 1/2 — Máy chưa Root)',
      hint: 'Gửi lệnh mở sẵn trang Trợ năng lên màn hình Tivi để người tại trường dùng Remote gạt BẬT (ON) trực tiếp trên máy.',
      batchCmd: 'open_accessibility',
      batchLbl: 'Mở trang Trợ năng trên TV'
    },
    ERR_MISSING_SYSTEM_HOME_OS: {
      title: 'Chưa đặt App làm Giao diện Hệ thống TV (Trụ cột bắt buộc 2/2)',
      hint: 'Gửi lệnh mở bảng chọn Màn hình chính trên Tivi rồi dùng Remote chọn ứng dụng làm mặc định (Luôn chọn).',
      batchCmd: 'set_system_home',
      batchLbl: 'Mở chọn Hệ điều hành trên TV'
    },
    ERR_MISSING_24X7_PERMS: {
      title: 'Chưa bật đủ quyền chạy nền 24/7 (Bỏ tối ưu Pin / Tự cập nhật OTA)',
      hint: 'Máy TV Box chưa Root: dùng Remote/Chuột bật nốt các mục còn thiếu ngay trên cổng khởi động của màn hình Tivi.',
      batchCmd: '',
      batchLbl: ''
    },
    ERR_SCANNER_OFFLINE: {
      title: 'Máy quét Khuôn mặt / Vân tay mất phản hồi trong mạng LAN',
      hint: 'Mở kiểm tra từng TV Box và bấm Tìm máy LAN / Kết nối lại máy quét để dò IP mới của máy Hikvision / FKAttend trong trường.',
      batchCmd: 'reload_or_scan',
      batchLbl: 'Quét & Nối lại LAN cả nhóm'
    },
    ERR_PALUZZ_STOPPED: {
      title: 'TV Box đang tạm dừng chế độ trực chấm công 24/7',
      hint: 'Mở kiểm tra từng TV Box và bấm Bắt đầu trực 24/7 để kích hoạt thu nhận chấm công trở lại.',
      batchCmd: 'start_or_open',
      batchLbl: 'Bật trực 24/7 cả nhóm'
    },
    ERR_BOX_LOGGED_OUT: {
      title: 'TV Box chưa đăng nhập tài khoản đơn vị',
      hint: 'Mở từng TV Box để nạp tài khoản trường học và đăng nhập lại từ xa.',
      batchCmd: '',
      batchLbl: ''
    },
    ERR_BOX_NO_ACCOUNT: {
      title: 'TV Box mới chưa lưu tài khoản trường tự động đăng nhập',
      hint: 'Nạp tài khoản trường cho Box trong mục Thiết bị › Cấu hình để máy tự đăng nhập 24/7.',
      batchCmd: '',
      batchLbl: ''
    },
    ERR_USB_READER_NONE: {
      title: 'TV Box Quẹt thẻ không nhận thấy đầu đọc RFID USB (0 đầu đọc)',
      hint: 'Cắm chặt lại cáp USB đầu đọc thẻ vào cổng USB chính trên thân TV Box.',
      batchCmd: '',
      batchLbl: ''
    },
    ERR_PENDING_CARDS: {
      title: 'Tồn đọng dữ liệu quẹt thẻ / chấm công lưu tạm vượt ngưỡng',
      hint: 'Mở kiểm tra từng TV Box và bấm Đẩy bù dữ liệu Offline để đồng bộ lượt lưu tạm lên Web.',
      batchCmd: 'sync_offline',
      batchLbl: 'Đẩy bù dữ liệu cả nhóm'
    },
    ERR_DUP_MAC: {
      title: 'Xung đột trùng địa chỉ MAC giữa các bản ghi thiết bị',
      hint: 'Mở mục Gán & Setup từng Box để thay thế bản ghi Box cũ.',
      batchCmd: '',
      batchLbl: ''
    },
    ERR_BOX_OTA_FAIL: {
      title: 'Tải / cập nhật APK OTA thất bại giữa chừng',
      hint: 'Mở từng TV Box và bấm Cập nhật APK lại khi đường truyền mạng tại trường đã ổn định.',
      batchCmd: 'install_update',
      batchLbl: 'Thử cập nhật OTA cả nhóm'
    },
    ERR_UNASSIGNED_24H: {
      title: 'TV Box mới chờ gán vào Phân hiệu quá 24 giờ',
      hint: 'Gán Box vào Tỉnh › Phường/Xã › Trường › Phân hiệu để quản lý theo địa bàn.',
      batchCmd: '',
      batchLbl: ''
    },
    ERR_DEVICE_LOG: {
      title: 'Nhật ký ứng dụng trên TV Box ghi nhận lỗi gần đây (đã gộp theo máy)',
      hint: 'Đã tự động gộp nhiều dòng log lỗi của cùng 1 TV Box thành 1 mục duy nhất; bấm Đã xử lý nếu máy đã chạy ổn định.',
      batchCmd: '',
      batchLbl: ''
    },
    ERR_CMD_FAILED: {
      title: 'Lệnh điều khiển từ xa chưa thực thi được',
      hint: 'Lệnh sẽ tự đóng khi lệnh mới hơn thành công; có thể bấm gửi lại hoặc xác nhận bỏ qua.',
      batchCmd: '',
      batchLbl: ''
    },
    ERR_CMD_EXPIRED: {
      title: 'Lệnh điều khiển chờ quá hạn 30 phút',
      hint: 'TV Box mất mạng quá 30 phút lúc gửi lệnh; xác nhận bỏ qua hoặc gửi lại khi máy trực tuyến.',
      batchCmd: '',
      batchLbl: ''
    },
    ERR_SERVER_OTA: {
      title: 'Máy chủ chưa kiểm tra được kênh cập nhật GitHub OTA',
      hint: 'Tự động đóng ngay khi lần kiểm tra kế tiếp thành công.',
      batchCmd: '__RETRY_SRV_OTA__',
      batchLbl: 'Kiểm tra lại OTA Server'
    },
    ERR_TUNNEL_DOWN: {
      title: 'Đường hầm tên miền Cloudflare Tunnel đang ngắt kết nối',
      hint: 'Kiểm tra mạng máy chủ hoặc bấm bật lại kết nối Tunnel.',
      batchCmd: '__RESTART_TUNNEL__',
      batchLbl: 'Bật lại Tunnel'
    }
  };

  function isDiagItemAcked(it) {
    return Boolean(it && (it.ack || it.acked));
  }

  function getActiveDiagDataset() {
    const ov = (core && core.state && core.state.overview) || {};
    const ovItems = (ov.cmisDiagnostics && Array.isArray(ov.cmisDiagnostics.items)) ? ov.cmisDiagnostics.items : [];
    const sList = (core && core.state && core.state.cmisAlerts && Array.isArray(core.state.cmisAlerts.list)) ? core.state.cmisAlerts.list : [];
    if (alTriage.loadedAll && Array.isArray(alTriage.items) && alTriage.items.length >= ovItems.length) {
      return alTriage.items;
    }
    if (sList.length > ovItems.length) return sList;
    if (ovItems.length > 0) return ovItems;
    return alTriage.items || [];
  }

  async function fetchFullDiagnosticsForTriage(force) {
    if (!core || alTriage.loading) return;
    if (!force && alTriage.loadedAll && (Date.now() - alTriage.checkedAtMs) < 5000) {
      renderSmartAlertsTriage(false);
      return;
    }
    alTriage.loading = true;
    renderSmartAlertsTriage(false);
    try {
      const r = await core.api('GET', '/api/diagnostics/errors?showAck=1');
      if (r && Array.isArray(r.items)) {
        alTriage.items = r.items;
        alTriage.counts = r.counts || null;
        alTriage.checkedAtMs = r.checkedAtMs || Date.now();
        alTriage.loadedAll = true;
        if (core.state && core.state.cmisAlerts) {
          core.state.cmisAlerts.list = r.items;
          core.state.cmisAlerts.counts = r.counts || null;
          core.state.cmisAlerts.checkedAtMs = alTriage.checkedAtMs;
        }
      }
    } catch (_) {}
    alTriage.loading = false;
    ensureAlertsAutoHealBar();
    renderSmartAlertsTriage(true);
  }

  async function ackOrSnoozeAlertIds(ids, snoozeMinutes) {
    if (!core || !Array.isArray(ids) || !ids.length) return;
    const r = await core.api('POST', '/api/diagnostics/ack-bulk', {
      ids: ids,
      snoozeMinutes: Number(snoozeMinutes) || 0
    });
    if (r && r.ok) {
      core.toast(r.message || 'Đã cập nhật trạng thái cảnh báo.');
      await core.refreshOverview();
      await fetchFullDiagnosticsForTriage(true);
    }
  }

  async function runGroupBatchAction(batchCmd, devIds, sampleItem, btnEl) {
    if (!core || !batchCmd) return;
    if (batchCmd === '__RETRY_SRV_OTA__') {
      if (btnEl) btnEl.disabled = true;
      const r = await core.api('POST', '/api/admin/server-ota', { action: 'check', autoApply: false });
      if (btnEl) btnEl.disabled = false;
      if (r) { core.toast(r.message || 'Đã kiểm tra lại GitHub OTA.'); await core.refreshOverview(); await fetchFullDiagnosticsForTriage(true); }
      return;
    }
    if (batchCmd === '__RESTART_TUNNEL__') {
      if (btnEl) btnEl.disabled = true;
      const mode = (core.state.overview && core.state.overview.hasCloudflareToken) ? 'start' : 'quick';
      const r = await core.api('POST', '/api/admin/tunnel', { action: mode });
      if (btnEl) btnEl.disabled = false;
      if (r) { core.toast(r.message || 'Đang bật lại Cloudflare Tunnel...'); setTimeout(function () { core.refreshOverview(); fetchFullDiagnosticsForTriage(true); }, 1500); }
      return;
    }
    const cleanIds = Array.from(new Set((devIds || []).filter(Boolean)));
    if (!cleanIds.length) {
      if (sampleItem) runSingleDiagFix(sampleItem, btnEl);
      return;
    }
    if (btnEl) btnEl.disabled = true;
    const r = await core.api('POST', '/api/admin/batch', {
      targets: cleanIds,
      operation: 'unified_action',
      unifiedAction: batchCmd
    });
    if (btnEl) btnEl.disabled = false;
    if (r && r.ok) {
      core.toast(r.message || ('Đã gửi lệnh xử lý đồng loạt tới ' + cleanIds.length + ' TV Box.'));
      setTimeout(function () { core.refreshOverview(); fetchFullDiagnosticsForTriage(true); }, 900);
    }
  }

  async function runSingleDiagFix(item, btnEl) {
    if (!core || !item) return;
    const qf = item.quickFix;
    if (!qf || qf.type === 'open_box') {
      if (item.deviceId || item.deviceKey) core.jumpToFleetDevice(item.deviceId || item.deviceKey);
      return;
    }
    if (qf.type === 'open_assign') {
      UX.navigate('devices', { devicesSubView: 'ASSIGN' });
      return;
    }
    if (qf.type === 'change_pass') {
      UX.navigate('profile');
      return;
    }
    if (qf.type === 'retry_ota') {
      await runGroupBatchAction('__RETRY_SRV_OTA__', [], item, btnEl);
      return;
    }
    if (qf.type === 'restart_tunnel') {
      await runGroupBatchAction('__RESTART_TUNNEL__', [], item, btnEl);
      return;
    }
    if (btnEl) btnEl.disabled = true;
    if (qf.type === 'cmis_cmd' && (item.deviceKey || item.deviceId)) {
      const r = await core.api('POST', '/api/devices/' + encodeURIComponent(item.deviceKey || item.deviceId) + '/commands', { action: qf.action });
      if (r) core.toast((r.command && r.command.message) || r.message || 'Đã gửi lệnh khắc phục.');
    } else if (qf.type === 'box_cmd' && item.deviceId) {
      const r = await core.api('POST', '/api/admin/devices/' + encodeURIComponent(item.deviceId) + '/command', {
        commandType: qf.commandType || 'action',
        payload: qf.payload || {}
      });
      if (r) core.toast(r.message || 'Đã gửi lệnh xuống TV Box.');
    }
    if (btnEl) btnEl.disabled = false;
    setTimeout(function () { core.refreshOverview(); fetchFullDiagnosticsForTriage(true); }, 900);
  }

  function activateAlerts(subTab) {
    if (!core) return;
    ensureAlertsHeaderDom();
    const t = (subTab === 'commands' || subTab === 'events') ? subTab : 'diagnostics';
    UX.alertsSubTab = t;
    UX.activeNavRoute = t === 'commands' ? 'commands' : 'alerts';
    document.documentElement.setAttribute('data-ux-route', UX.activeNavRoute);

    const hdr = document.getElementById('uxAlertsHeader');
    const alSec = document.getElementById('main-tab-alerts');
    const cmdSec = document.getElementById('main-tab-commands');
    const evPane = document.getElementById('uxSystemEventsPane');
    if (hdr) {
      hdr.hidden = false;
      const h1 = hdr.querySelector('.ux-subbar-title h1');
      if (h1) h1.textContent = t === 'commands' ? 'Nhật ký lệnh điều khiển từ xa' : 'Trung tâm Cảnh báo & Chẩn đoán';
    }
    hdr.querySelectorAll('[data-alerts-sub]').forEach(function (b) {
      b.classList.toggle('is-active', b.getAttribute('data-alerts-sub') === t);
    });

    if (t === 'commands') {
      if (alSec) alSec.hidden = true;
      if (evPane) evPane.hidden = true;
      if (cmdSec) cmdSec.hidden = false;
      core.state.mainTab = 'commands';
      core.renderCmisCommandsTab(true);
    } else if (t === 'events') {
      if (alSec) alSec.hidden = true;
      if (cmdSec) cmdSec.hidden = true;
      if (evPane) evPane.hidden = false;
      core.state.mainTab = 'alerts';
      renderSystemEventsPane(true);
    } else {
      if (cmdSec) cmdSec.hidden = true;
      if (evPane) evPane.hidden = true;
      if (alSec) alSec.hidden = false;
      core.state.mainTab = 'alerts';
      ensureAlertsAutoHealBar();
      renderSmartAlertsTriage(true);
      fetchFullDiagnosticsForTriage(false);
    }
  }

  function ensureAlertsAutoHealBar() {
    if (!core) return;
    const alSec = document.getElementById('main-tab-alerts');
    if (!alSec) return;
    let bar = document.getElementById('uxAlertsAutoHealBar');
    if (!bar) {
      bar = document.createElement('div');
      bar.id = 'uxAlertsAutoHealBar';
      bar.className = 'panel ux-alerts-healbar';
      alSec.insertBefore(bar, alSec.firstChild);
    }
    const canOp = core.canUserMinRole('operator');
    const allItems = getActiveDiagDataset();
    const unacked = allItems.filter(function (x) { return !isDiagItemAcked(x); });
    const actionable = unacked.filter(function (x) { return x.level === 'critical' || x.level === 'warning'; });
    const infoIds = unacked.filter(function (x) { return x.level === 'info'; }).map(function (x) { return x.id; });
    const groupSet = new Set(actionable.map(function (x) { return x.code || 'OTHER'; }));
    const devSet = new Set(actionable.map(function (x) { return x.deviceId || x.deviceKey || x.id; }));
    const sig = [canOp, allItems.length, actionable.length, groupSet.size, devSet.size, infoIds.length].join('|');
    if (bar._sig === sig) return;
    bar._sig = sig;

    const num = core.fmtNumVi;
    bar.innerHTML =
      '<div style="min-width:0;flex:1 1 280px">' +
        '<b style="font-size:0.86rem">' +
          (actionable.length > 0
            ? ('Bàn phân loại sự cố thông minh — ' + num(groupSet.size) + ' nhóm lỗi cần xử lý (' + num(devSet.size) + ' thiết bị / mục)')
            : 'Hệ thống ổn định — 0 cảnh báo nghiêm trọng hay cảnh báo vận hành cần xử lý') +
        '</b>' +
        '<div class="panel-sub" style="font-size:0.75rem">Đã tự động khử nhiễu dây chuyền (1 máy mất mạng = 1 mục gốc), gom nhóm theo loại lỗi / điểm trường để mở kiểm tra từng TV Box chính xác.</div>' +
      '</div>' +
      '<div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center">' +
        (canOp ? '<button type="button" class="btn btn-sm btn-primary" id="btnUxAlAutoHeal">Tự khắc phục sự cố từ xa</button>' : '') +
        (canOp && infoIds.length > 0 ? '<button type="button" class="btn btn-sm btn-secondary" id="btnUxAlAckInfo">Ẩn nhanh mục thông tin (' + num(infoIds.length) + ')</button>' : '') +
      '</div>';

    const healBtn = document.getElementById('btnUxAlAutoHeal');
    if (healBtn) {
      healBtn.onclick = function () {
        if (UX.runFleetAutoHeal) UX.runFleetAutoHeal('all', healBtn);
      };
    }
    const ackBtn = document.getElementById('btnUxAlAckInfo');
    if (ackBtn) {
      ackBtn.onclick = async function () {
        ackBtn.disabled = true;
        await ackOrSnoozeAlertIds(infoIds, 0);
        ackBtn.disabled = false;
      };
    }
  }

  function renderSmartAlertsTriage(force) {
    if (!core) return;
    const alSec = document.getElementById('main-tab-alerts');
    if (!alSec) return;
    let mount = document.getElementById('uxSmartAlertsTriageMount');
    if (!mount) {
      mount = document.createElement('div');
      mount.id = 'uxSmartAlertsTriageMount';
      mount.className = 'ux-smart-triage-wrap';
      const healBar = document.getElementById('uxAlertsAutoHealBar');
      if (healBar && healBar.nextSibling) alSec.insertBefore(mount, healBar.nextSibling);
      else alSec.appendChild(mount);
    }

    const activeEl = document.activeElement;
    if (!force && activeEl && mount.contains && mount.contains(activeEl) && (activeEl.tagName === 'INPUT' || activeEl.tagName === 'SELECT')) {
      return;
    }

    const esc = core.escHtml;
    const num = core.fmtNumVi;
    const canOp = core.canUserMinRole('operator');
    const canAdm = core.canUserMinRole('admin');
    const ov = core.state.overview || {};
    const U = ov.cmisUnits || { provinces: [] };
    const allItems = getActiveDiagDataset();

    let critCnt = 0, warnCnt = 0, infoCnt = 0, ackedCnt = 0;
    allItems.forEach(function (it) {
      if (isDiagItemAcked(it)) {
        ackedCnt++;
      } else if (it.level === 'critical') {
        critCnt++;
      } else if (it.level === 'warning') {
        warnCnt++;
      } else {
        infoCnt++;
      }
    });
    const actionableCnt = critCnt + warnCnt;

    const qNorm = stripAccentsEv(alTriage.query.trim());
    const filtered = allItems.filter(function (it) {
      const acked = isDiagItemAcked(it);
      if (alTriage.levelFilter === 'ACKED') {
        if (!acked) return false;
      } else {
        if (acked) return false;
        if (alTriage.levelFilter === 'ACTIONABLE' && it.level !== 'critical' && it.level !== 'warning') return false;
        if (alTriage.levelFilter === 'critical' && it.level !== 'critical') return false;
        if (alTriage.levelFilter === 'warning' && it.level !== 'warning') return false;
        if (alTriage.levelFilter === 'info' && it.level !== 'info') return false;
      }
      if (alTriage.source) {
        if (alTriage.source === 'SYNC_AND_CMD') {
          if (it.source !== 'SYNC_QUEUE' && it.source !== 'COMMAND_FAIL') return false;
        } else if (it.source !== alTriage.source) {
          return false;
        }
      }
      if (alTriage.category && it.deviceCategory !== alTriage.category) return false;
      if (alTriage.provinceId && it.provinceId !== alTriage.provinceId) return false;
      if (qNorm) {
        const hay = stripAccentsEv([
          it.code, it.title, it.detail, it.deviceName, it.where, it.provinceName, it.lanIp, it.mac
        ].join(' '));
        if (!hay.includes(qNorm)) return false;
      }
      return true;
    });

    const unackedFilteredIds = filtered.filter(function (x) { return !isDiagItemAcked(x); }).map(function (x) { return x.id; });
    const ackedFilteredIds = filtered.filter(function (x) { return isDiagItemAcked(x); }).map(function (x) { return x.id; });
    const hasScopeFilter = Boolean(alTriage.source || alTriage.category || alTriage.provinceId);
    let alCardCnt = 0, alPzCnt = 0, alSrvCnt = 0;
    allItems.forEach(function (it) {
      const acked = isDiagItemAcked(it);
      if (alTriage.levelFilter === 'ACKED' ? !acked : acked) return;
      if (alTriage.levelFilter === 'ACTIONABLE' && it.level !== 'critical' && it.level !== 'warning') return;
      if (alTriage.levelFilter === 'critical' && it.level !== 'critical') return;
      if (alTriage.levelFilter === 'warning' && it.level !== 'warning') return;
      if (alTriage.levelFilter === 'info' && it.level !== 'info') return;
      if (it.deviceCategory === 'PALUZZ_BOX') alPzCnt++;
      else if (it.deviceCategory === 'SERVER') alSrvCnt++;
      else alCardCnt++;
    });

    const lvlRank = { critical: 0, warning: 1, info: 2 };
    const lvlBadge = function (lv) {
      if (lv === 'critical') return core.cmisStatusTag('down', 'Nghiêm trọng');
      if (lv === 'warning') return core.cmisStatusTag('warn', 'Cảnh báo');
      return core.cmisStatusTag('info', 'Thông tin');
    };

    let bodyHtml = '';
    if (filtered.length === 0) {
      bodyHtml =
        '<div class="panel ux-triage-empty">' +
          '<b>' +
            (alTriage.levelFilter === 'ACTIONABLE' && actionableCnt === 0
              ? 'Không có cảnh báo Nghiêm trọng hay Cảnh báo nào cần xử lý!'
              : 'Không có mục nào khớp bộ lọc đang chọn.') +
          '</b>' +
          '<div class="panel-sub" style="margin-top:4px">' +
            (alTriage.levelFilter === 'ACTIONABLE' && infoCnt > 0
              ? ('Hệ thống đã ẩn gọn ' + num(infoCnt) + ' ghi chú mức Thông tin để không gây rối mắt (bấm chip "Thông tin" nếu muốn xem).')
              : (ackedCnt > 0 && alTriage.levelFilter !== 'ACKED'
                  ? ('Đang có ' + num(ackedCnt) + ' mục đã xử lý / đang tạm ẩn.')
                  : 'Toàn bộ 6 tầng Máy chủ, Tín hiệu TV Box, Quyền hệ thống và Máy quét đều thông suốt.')) +
          '</div>' +
          ((hasScopeFilter || alTriage.query)
            ? '<div style="margin-top:10px"><button type="button" class="btn btn-sm btn-outline" id="btnUxAlResetEmpty">Xóa bộ lọc tìm kiếm</button></div>'
            : '') +
        '</div>';
    } else if (alTriage.groupMode === 'FLAT') {
      bodyHtml =
        '<div class="panel" style="padding:0;overflow:hidden">' +
          '<div style="overflow-x:auto"><table class="cmis-tbl ux-inc-tbl">' +
            '<thead><tr><th>Mức độ</th><th>Sự cố / Thiết bị</th><th>Đơn vị · Địa bàn</th><th>Thời gian</th><th style="text-align:right">Thao tác nhanh</th></tr></thead>' +
            '<tbody>' +
              filtered.slice(0, 120).map(function (it, idx) {
                const acked = isDiagItemAcked(it);
                const ackMeta = it.ack;
                return '<tr' + (acked ? ' style="opacity:0.72"' : '') + '>' +
                  '<td style="white-space:nowrap">' + lvlBadge(it.level) + '</td>' +
                  '<td>' +
                    '<b>' + esc(it.title || it.code) + '</b>' +
                    (it.detail ? ('<div class="panel-sub" style="font-size:0.73rem;margin-top:2px">' + esc(it.detail) + '</div>') : '') +
                    (ackMeta && ackMeta.untilMs
                      ? ('<div class="panel-sub" style="font-size:0.71rem;color:var(--primary-text)">Đang tạm ẩn bởi ' + esc(ackMeta.by || 'admin') + '</div>')
                      : '') +
                  '</td>' +
                  '<td style="font-size:0.78rem">' +
                    '<b>' + esc(it.where || 'Máy chủ CMIS') + '</b>' +
                    (it.lanIp ? ('<div class="panel-sub mono" style="font-size:0.72rem">' + esc(it.lanIp) + '</div>') : '') +
                  '</td>' +
                  '<td class="mono" style="white-space:nowrap;font-size:0.75rem">' + esc(core.cmisAgo(it.sinceMs)) + '</td>' +
                  '<td style="text-align:right;white-space:nowrap">' +
                    '<div style="display:inline-flex;gap:5px;align-items:center">' +
                      (it.quickFix && (canOp || it.quickFix.type === 'open_box')
                        ? ('<button type="button" class="btn btn-sm btn-primary" data-ux-al-fix="' + idx + '">' + esc(it.quickFix.label) + '</button>')
                        : '') +
                      ((it.deviceId || it.deviceKey) && it.deviceCategory !== 'SERVER' && (!it.quickFix || it.quickFix.type !== 'open_box')
                        ? ('<button type="button" class="dev-mini-btn" data-ux-al-box="' + esc(it.deviceId || it.deviceKey) + '">Mở Box</button>')
                        : '') +
                      (!acked && canOp
                        ? ('<button type="button" class="dev-mini-btn" data-ux-al-ack1="' + esc(it.id) + '">Đã xử lý</button>')
                        : (acked && canOp
                            ? ('<button type="button" class="dev-mini-btn" data-ux-al-unack1="' + esc(it.id) + '">Mở lại</button>')
                            : '')) +
                    '</div>' +
                  '</td>' +
                '</tr>';
              }).join('') +
            '</tbody>' +
          '</table></div>' +
        '</div>';
    } else {
      // GOM NHÓM THÔNG MINH THEO LOẠI LỖI (CODE) HOẶC THEO TRƯỜNG / ĐIỂM (SITE)
      const groupsMap = new Map();
      filtered.forEach(function (it, fIdx) {
        const gKey = alTriage.groupMode === 'SITE'
          ? ('site::' + (it.branchId || it.where || 'SERVER'))
          : ('code::' + (it.code || 'OTHER'));
        let g = groupsMap.get(gKey);
        if (!g) {
          const meta = ISSUE_GROUP_META[it.code] || null;
          g = {
            key: gKey,
            code: it.code || 'OTHER',
            topLevel: it.level || 'warning',
            title: alTriage.groupMode === 'SITE'
              ? (it.where || 'Máy chủ CMIS')
              : ((meta && meta.title) || it.title || it.code),
            hint: alTriage.groupMode === 'SITE'
              ? (it.provinceName ? ('Địa bàn: ' + it.provinceName + ' — Gom toàn bộ cảnh báo tại cùng điểm trường để xử lý tập trung.') : 'Gom toàn bộ cảnh báo tại cùng vị trí.')
              : ((meta && meta.hint) || it.fixHint || it.causeHint || ''),
            batchCmd: alTriage.groupMode === 'CODE' && meta ? meta.batchCmd : '',
            batchLbl: alTriage.groupMode === 'CODE' && meta ? meta.batchLbl : '',
            items: [],
            fIndices: [],
            devIds: new Set(),
            onlineDevIds: new Set(),
            sites: new Set(),
            codes: new Set(),
            latestMs: 0
          };
          groupsMap.set(gKey, g);
        }
        g.items.push(it);
        g.fIndices.push(fIdx);
        if ((lvlRank[it.level] ?? 9) < (lvlRank[g.topLevel] ?? 9)) g.topLevel = it.level;
        if ((it.sinceMs || 0) > g.latestMs) g.latestMs = it.sinceMs || 0;
        if (it.deviceId) {
          g.devIds.add(it.deviceId);
          const liveDev = core.findDeviceFast ? core.findDeviceFast(it.deviceId) : null;
          if (!liveDev || liveDev.online) g.onlineDevIds.add(it.deviceId);
        }
        if (it.where) g.sites.add(it.where);
        if (it.code) g.codes.add(it.code);
      });

      const groups = Array.from(groupsMap.values()).sort(function (a, b) {
        const rd = (lvlRank[a.topLevel] ?? 9) - (lvlRank[b.topLevel] ?? 9);
        if (rd !== 0) return rd;
        if (b.items.length !== a.items.length) return b.items.length - a.items.length;
        return b.latestMs - a.latestMs;
      });

      bodyHtml = '<div class="ux-inc-groups">' + groups.map(function (g, gIdx) {
        const unackedGrpIds = g.items.filter(function (x) { return !isDiagItemAcked(x); }).map(function (x) { return x.id; });
        const ackedGrpIds = g.items.filter(function (x) { return isDiagItemAcked(x); }).map(function (x) { return x.id; });
        const devIdArr = Array.from(g.devIds);
        const onlineDevArr = Array.from(g.onlineDevIds);
        const batchTargets = (g.batchCmd === 'open_accessibility' || g.batchCmd === 'set_system_home') ? onlineDevArr : devIdArr;
        const canRunGroupFix = canOp && g.batchCmd && (g.batchCmd.startsWith('__') || batchTargets.length > 0);
        const isOpen = alTriage.openGroups[g.key] !== undefined
          ? Boolean(alTriage.openGroups[g.key])
          : (gIdx === 0 && g.items.length <= 6);

        return '<article class="panel ux-inc-group is-' + esc(g.topLevel) + '" data-ux-inc-gkey="' + esc(g.key) + '">' +
          '<div class="ux-inc-head">' +
            '<div class="ux-inc-title-col">' +
              '<div class="ux-inc-badges">' +
                lvlBadge(g.topLevel) +
                '<span class="tag"><b>' + num(g.items.length) + '</b> mục</span>' +
                (alTriage.groupMode === 'CODE' && g.sites.size > 0
                  ? ('<span class="tag tag-info">' + num(g.sites.size) + ' điểm/trường</span>')
                  : '') +
                (alTriage.groupMode === 'SITE' && g.codes.size > 0
                  ? ('<span class="tag tag-info">' + num(g.codes.size) + ' loại sự cố</span>')
                  : '') +
                '<span class="panel-sub mono" style="font-size:0.73rem">Mới nhất: ' + esc(core.cmisAgo(g.latestMs)) + '</span>' +
              '</div>' +
              '<h3 class="ux-inc-title">' + esc(g.title) + '</h3>' +
              (g.hint ? ('<div class="ux-inc-hint">' + esc(g.hint) + '</div>') : '') +
            '</div>' +
            '<div class="ux-inc-actions">' +
              (canRunGroupFix
                ? ('<button type="button" class="btn btn-sm btn-primary" data-ux-grp-fix="' + gIdx + '">' +
                    esc(g.batchLbl) + (!g.batchCmd.startsWith('__') ? (' (' + num(batchTargets.length) + ')') : '') +
                  '</button>')
                : '') +
              (canOp && devIdArr.length > 0
                ? ('<button type="button" class="btn btn-sm btn-secondary" data-ux-grp-sel="' + gIdx + '">' +
                    (devIdArr.length === 1 ? 'Mở Box' : 'Kiểm tra từng máy') +
                  '</button>')
                : '') +
              (canOp && unackedGrpIds.length > 0
                ? ('<button type="button" class="btn btn-sm btn-outline" data-ux-grp-ack="' + gIdx + '">Đã xử lý (' + num(unackedGrpIds.length) + ')</button>' +
                   '<details class="ux-drop is-right">' +
                     '<summary class="dev-mini-btn">Tạm ẩn ▾</summary>' +
                     '<div class="ux-drop-menu">' +
                       '<div class="ux-drop-sec">Tạm ẩn cả nhóm (' + num(unackedGrpIds.length) + ' mục)</div>' +
                       '<button type="button" class="ux-drop-item" data-ux-grp-snooze="' + gIdx + '" data-mins="60">Tạm ẩn 1 giờ</button>' +
                       '<button type="button" class="ux-drop-item" data-ux-grp-snooze="' + gIdx + '" data-mins="240">Tạm ẩn 4 giờ</button>' +
                       '<button type="button" class="ux-drop-item" data-ux-grp-snooze="' + gIdx + '" data-mins="1440">Tạm ẩn 24 giờ</button>' +
                     '</div>' +
                   '</details>')
                : (canOp && ackedGrpIds.length > 0
                    ? ('<button type="button" class="btn btn-sm btn-outline" data-ux-grp-unack="' + gIdx + '">Mở lại (' + num(ackedGrpIds.length) + ')</button>')
                    : '')) +
            '</div>' +
          '</div>' +

          '<details class="ux-fold-clean ux-inc-fold" data-ux-grp-fold="' + esc(g.key) + '"' + (isOpen ? ' open' : '') + '>' +
            '<summary class="ux-fold-summary">' +
              '<span>Chi tiết ' + num(g.items.length) + ' mục trong nhóm (' +
                esc(g.items.slice(0, 3).map(function (x) { return x.deviceName || x.where || x.code; }).join(', ')) +
                (g.items.length > 3 ? (', +' + num(g.items.length - 3) + ' mục khác') : '') +
              ')</span>' +
              '<span class="ux-fold-hint">Xem danh sách ▾</span>' +
            '</summary>' +
            '<div class="ux-fold-body" style="padding-top:6px">' +
              '<div style="overflow-x:auto"><table class="cmis-tbl ux-inc-tbl">' +
                '<thead><tr><th>Thiết bị / Nguồn</th><th>Đơn vị · IP LAN</th><th>Chi tiết sự cố</th><th>Thời gian</th><th style="text-align:right">Thao tác</th></tr></thead>' +
                '<tbody>' +
                  g.items.slice(0, 60).map(function (it, localI) {
                    const fIdx = g.fIndices[localI];
                    const acked = isDiagItemAcked(it);
                    return '<tr>' +
                      '<td style="font-weight:700;white-space:nowrap">' + esc(it.deviceName || 'Máy chủ CMIS') + '</td>' +
                      '<td style="font-size:0.76rem">' + esc(it.where || '—') + (it.lanIp ? (' <span class="mono panel-sub">· ' + esc(it.lanIp) + '</span>') : '') + '</td>' +
                      '<td style="font-size:0.76rem">' +
                        esc(alTriage.groupMode === 'SITE' ? (it.title || it.detail || it.code) : (it.detail || it.title || '')) +
                      '</td>' +
                      '<td class="mono" style="white-space:nowrap;font-size:0.74rem">' + esc(core.cmisAgo(it.sinceMs)) + '</td>' +
                      '<td style="text-align:right;white-space:nowrap">' +
                        '<div style="display:inline-flex;gap:4px;align-items:center">' +
                          (it.quickFix && (canOp || it.quickFix.type === 'open_box')
                            ? ('<button type="button" class="dev-mini-btn" data-ux-al-fix="' + fIdx + '">' + esc(it.quickFix.label) + '</button>')
                            : '') +
                          ((it.deviceId || it.deviceKey) && it.deviceCategory !== 'SERVER' && (!it.quickFix || it.quickFix.type !== 'open_box')
                            ? ('<button type="button" class="dev-mini-btn" data-ux-al-box="' + esc(it.deviceId || it.deviceKey) + '">Mở Box</button>')
                            : '') +
                          (!acked && canOp
                            ? ('<button type="button" class="dev-mini-btn" data-ux-al-ack1="' + esc(it.id) + '">Đã xử lý</button>')
                            : '') +
                        '</div>' +
                      '</td>' +
                    '</tr>';
                  }).join('') +
                '</tbody>' +
              '</table></div>' +
              (g.items.length > 60 ? ('<div class="panel-sub" style="margin-top:6px;font-size:0.74rem">Đang hiển thị 60/' + num(g.items.length) + ' mục — dùng ô tìm kiếm hoặc nút xử lý cả nhóm ở trên để thao tác nhanh toàn bộ.</div>') : '') +
            '</div>' +
          '</details>' +
        '</article>';
      }).join('') + '</div>';

      mount._renderedGroups = groups;
    }

    mount.innerHTML =
      '<div id="uxAlertsTriageBar" class="panel ux-triage-bar">' +
        '<div id="uxAlAppSplitRow" class="ux-app-split-bar" style="width:100%;margin-bottom:8px" role="tablist" aria-label="Tách riêng cảnh báo theo từng ứng dụng">' +
          '<div class="ux-app-split-tabs">' +
            '<button type="button" role="tab" class="ux-app-split-btn' + (!alTriage.category ? ' is-active' : '') + '" data-ux-al-app="">Tất cả nguồn <span class="ux-app-split-cnt">' + num(alCardCnt + alPzCnt + alSrvCnt) + '</span></button>' +
            '<button type="button" role="tab" class="ux-app-split-btn is-cardreader' + (alTriage.category === 'TV_BOX' ? ' is-active' : '') + '" data-ux-al-app="TV_BOX">Ứng dụng 1 · PM Quẹt thẻ <span class="ux-app-split-cnt">' + num(alCardCnt) + '</span></button>' +
            '<button type="button" role="tab" class="ux-app-split-btn is-paluzz' + (alTriage.category === 'PALUZZ_BOX' ? ' is-active' : '') + '" data-ux-al-app="PALUZZ_BOX">Ứng dụng 2 · PM Chấm công <span class="ux-app-split-cnt">' + num(alPzCnt) + '</span></button>' +
            '<button type="button" role="tab" class="ux-app-split-btn' + (alTriage.category === 'SERVER' ? ' is-active' : '') + '" data-ux-al-app="SERVER">Máy chủ CMIS <span class="ux-app-split-cnt">' + num(alSrvCnt) + '</span></button>' +
          '</div>' +
        '</div>' +
        '<div class="ux-triage-left">' +
          '<input id="uxAlSearchInp" type="search" class="input" style="min-height:33px;width:210px;padding:4px 10px;font-size:0.79rem" placeholder="Tìm Box, trường, IP, mã lỗi..." value="' + esc(alTriage.query) + '">' +
          '<div class="ux-triage-chips" role="group" aria-label="Lọc mức độ ưu tiên cảnh báo">' +
            '<button type="button" class="filter-chip' + (alTriage.levelFilter === 'ACTIONABLE' ? ' is-active' : '') + '" data-ux-al-lv="ACTIONABLE">Cần xử lý (' + num(actionableCnt) + ')</button>' +
            '<button type="button" class="filter-chip' + (alTriage.levelFilter === 'critical' ? ' is-active' : '') + (critCnt > 0 ? ' has-red-hits' : '') + '" data-ux-al-lv="critical">Nghiêm trọng (' + num(critCnt) + ')</button>' +
            '<button type="button" class="filter-chip' + (alTriage.levelFilter === 'warning' ? ' is-active' : '') + '" data-ux-al-lv="warning">Cảnh báo (' + num(warnCnt) + ')</button>' +
            '<button type="button" class="filter-chip' + (alTriage.levelFilter === 'info' ? ' is-active' : '') + '" data-ux-al-lv="info">Thông tin (' + num(infoCnt) + ')</button>' +
            '<button type="button" class="filter-chip' + (alTriage.levelFilter === 'ACKED' ? ' is-active' : '') + '" data-ux-al-lv="ACKED">Đã ẩn / Đã xử lý (' + num(ackedCnt) + ')</button>' +
          '</div>' +
        '</div>' +
        '<div class="ux-triage-right">' +
          '<div class="ux-tabs" role="group" aria-label="Chế độ gom nhóm cảnh báo">' +
            '<button type="button" class="ux-tab-btn' + (alTriage.groupMode === 'CODE' ? ' is-active' : '') + '" data-ux-al-mode="CODE">Gom theo lỗi</button>' +
            '<button type="button" class="ux-tab-btn' + (alTriage.groupMode === 'SITE' ? ' is-active' : '') + '" data-ux-al-mode="SITE">Theo Trường</button>' +
            '<button type="button" class="ux-tab-btn' + (alTriage.groupMode === 'FLAT' ? ' is-active' : '') + '" data-ux-al-mode="FLAT">Danh sách gọn</button>' +
          '</div>' +
          '<details id="uxAlScopeDrop" class="ux-drop is-right' + (hasScopeFilter ? ' has-active' : '') + '">' +
            '<summary class="btn btn-sm btn-outline">Nguồn &amp; Tỉnh' + (hasScopeFilter ? ' (Đang lọc)' : '') + ' ▾</summary>' +
            '<div class="ux-drop-panel" style="min-width:270px">' +
              '<div class="ux-drop-sec">Khoanh vùng nguồn &amp; địa bàn</div>' +
              '<div class="stack" style="gap:7px">' +
                '<select id="uxAlSrcSel" class="input" style="min-height:33px;font-size:0.78rem">' +
                  '<option value=""' + (alTriage.source === '' ? ' selected' : '') + '>Mọi tầng nguồn sự cố</option>' +
                  '<option value="BOX_OFFLINE"' + (alTriage.source === 'BOX_OFFLINE' ? ' selected' : '') + '>Mất tín hiệu TV Box</option>' +
                  '<option value="SCANNER_HW"' + (alTriage.source === 'SCANNER_HW' ? ' selected' : '') + '>Quyền hệ thống &amp; Máy quét</option>' +
                  '<option value="SYNC_AND_CMD"' + (alTriage.source === 'SYNC_AND_CMD' ? ' selected' : '') + '>Đồng bộ &amp; Lệnh từ xa</option>' +
                  '<option value="DEVICE_LOG"' + (alTriage.source === 'DEVICE_LOG' ? ' selected' : '') + '>Nhật ký lỗi ứng dụng Box</option>' +
                  '<option value="SERVER"' + (alTriage.source === 'SERVER' ? ' selected' : '') + '>Máy chủ Server CMIS</option>' +
                '</select>' +
                '<select id="uxAlCatSel" class="input" style="min-height:33px;font-size:0.78rem">' +
                  '<option value=""' + (alTriage.category === '' ? ' selected' : '') + '>Mọi thành phần phần mềm</option>' +
                  '<option value="PALUZZ_BOX"' + (alTriage.category === 'PALUZZ_BOX' ? ' selected' : '') + '>PM Chấm công (Paluzz)</option>' +
                  '<option value="TV_BOX"' + (alTriage.category === 'TV_BOX' ? ' selected' : '') + '>PM Quẹt thẻ (CardReader)</option>' +
                  '<option value="SERVER"' + (alTriage.category === 'SERVER' ? ' selected' : '') + '>Máy chủ CMIS</option>' +
                '</select>' +
                '<select id="uxAlProvSel" class="input" style="min-height:33px;font-size:0.78rem">' +
                  '<option value="">Tất cả Tỉnh / Thành phố</option>' +
                  (U.provinces || []).map(function (p) {
                    return '<option value="' + esc(p.id) + '"' + (alTriage.provinceId === p.id ? ' selected' : '') + '>' + esc(p.name) + '</option>';
                  }).join('') +
                '</select>' +
                (hasScopeFilter ? '<button type="button" class="btn btn-sm btn-secondary" id="btnUxAlClearScope">Đặt lại nguồn &amp; tỉnh</button>' : '') +
              '</div>' +
            '</div>' +
          '</details>' +
          '<details id="uxAlQuickCleanDrop" class="ux-drop is-right">' +
            '<summary class="btn btn-sm btn-secondary">Dọn nhanh ▾</summary>' +
            '<div class="ux-drop-menu" style="min-width:245px">' +
              (canOp && unackedFilteredIds.length > 0
                ? ('<div class="ux-drop-sec">Xử lý / Tạm ẩn danh sách đang lọc (' + num(unackedFilteredIds.length) + ')</div>' +
                   '<button type="button" class="ux-drop-item" id="btnUxAlAckFiltered">Đánh dấu Đã xử lý tất cả (' + num(unackedFilteredIds.length) + ')</button>' +
                   '<button type="button" class="ux-drop-item" data-ux-al-snooze-all="60">Tạm ẩn 1 giờ danh sách này</button>' +
                   '<button type="button" class="ux-drop-item" data-ux-al-snooze-all="240">Tạm ẩn 4 giờ danh sách này</button>' +
                   '<button type="button" class="ux-drop-item" data-ux-al-snooze-all="1440">Tạm ẩn 24 giờ danh sách này</button>' +
                   '<div class="ux-drop-sep"></div>')
                : '') +
              (canOp && alTriage.levelFilter === 'ACKED' && ackedFilteredIds.length > 0
                ? ('<button type="button" class="ux-drop-item" id="btnUxAlUnackFiltered">Mở lại toàn bộ mục đang lọc (' + num(ackedFilteredIds.length) + ')</button>' +
                   '<div class="ux-drop-sep"></div>')
                : '') +
              '<div class="ux-drop-sec">Báo cáo &amp; Bảo trì cảnh báo</div>' +
              '<button type="button" class="ux-drop-item" id="btnUxAlRefreshDiag">' + (alTriage.loading ? 'Đang quét...' : 'Quét chẩn đoán lại ngay') + '</button>' +
              '<button type="button" class="ux-drop-item" id="btnUxAlExportDiagCsv">Xuất báo cáo chẩn đoán (.csv)</button>' +
              '<button type="button" class="ux-drop-item" id="btnUxAlExportInventory">Xuất kiểm kê thiết bị (.csv)</button>' +
              (canAdm
                ? ('<div class="ux-drop-sep"></div>' +
                   '<button type="button" class="ux-drop-item is-danger" id="btnUxAlClearSrvLogs">Xóa lịch sử log lỗi cũ trên Server</button>')
                : '') +
            '</div>' +
          '</details>' +
        '</div>' +
      '</div>' +
      bodyHtml;

    const sInp = document.getElementById('uxAlSearchInp');
    if (sInp) {
      sInp.oninput = function () {
        alTriage.query = sInp.value || '';
        const pos = sInp.selectionStart;
        renderSmartAlertsTriage(true);
        const nxt = document.getElementById('uxAlSearchInp');
        if (nxt && typeof nxt.focus === 'function') {
          nxt.focus();
          try { nxt.setSelectionRange(pos, pos); } catch (_) {}
        }
      };
    }

    mount.querySelectorAll('[data-ux-al-lv]').forEach(function (btn) {
      btn.onclick = function () {
        alTriage.levelFilter = btn.getAttribute('data-ux-al-lv') || 'ACTIONABLE';
        if (alTriage.levelFilter === 'ACKED' && !alTriage.loadedAll) {
          fetchFullDiagnosticsForTriage(true);
        } else {
          renderSmartAlertsTriage(true);
        }
      };
    });

    mount.querySelectorAll('[data-ux-al-mode]').forEach(function (btn) {
      btn.onclick = function () {
        alTriage.groupMode = btn.getAttribute('data-ux-al-mode') || 'CODE';
        renderSmartAlertsTriage(true);
      };
    });
    mount.querySelectorAll('[data-ux-al-app]').forEach(function (btn) {
      btn.onclick = function () {
        alTriage.category = btn.getAttribute('data-ux-al-app') || '';
        renderSmartAlertsTriage(true);
      };
    });

    const srcSel = document.getElementById('uxAlSrcSel');
    if (srcSel) srcSel.onchange = function () { alTriage.source = srcSel.value || ''; renderSmartAlertsTriage(true); };
    const catSel = document.getElementById('uxAlCatSel');
    if (catSel) catSel.onchange = function () { alTriage.category = catSel.value || ''; renderSmartAlertsTriage(true); };
    const prvSel = document.getElementById('uxAlProvSel');
    if (prvSel) prvSel.onchange = function () { alTriage.provinceId = prvSel.value || ''; renderSmartAlertsTriage(true); };
    const clrScope = document.getElementById('btnUxAlClearScope');
    if (clrScope) {
      clrScope.onclick = function () {
        alTriage.source = '';
        alTriage.category = '';
        alTriage.provinceId = '';
        renderSmartAlertsTriage(true);
      };
    }
    const rstEmpty = document.getElementById('btnUxAlResetEmpty');
    if (rstEmpty) {
      rstEmpty.onclick = function () {
        alTriage.query = '';
        alTriage.source = '';
        alTriage.category = '';
        alTriage.provinceId = '';
        renderSmartAlertsTriage(true);
      };
    }

    mount.querySelectorAll('[data-ux-grp-fold]').forEach(function (dt) {
      dt.addEventListener('toggle', function () {
        alTriage.openGroups[dt.getAttribute('data-ux-grp-fold')] = Boolean(dt.open);
      });
    });

    mount.querySelectorAll('[data-ux-grp-fix]').forEach(function (btn) {
      btn.onclick = function () {
        const g = (mount._renderedGroups || [])[Number(btn.getAttribute('data-ux-grp-fix'))];
        if (!g) return;
        const targets = (g.batchCmd === 'open_accessibility' || g.batchCmd === 'set_system_home')
          ? Array.from(g.onlineDevIds)
          : Array.from(g.devIds);
        runGroupBatchAction(g.batchCmd, targets, g.items[0], btn);
      };
    });

    mount.querySelectorAll('[data-ux-grp-sel]').forEach(function (btn) {
      btn.onclick = function () {
        const g = (mount._renderedGroups || [])[Number(btn.getAttribute('data-ux-grp-sel'))];
        if (!g) return;
        const ids = Array.from(g.devIds);
        if (ids.length >= 1) {
          core.jumpToFleetDevice(ids[0]);
        }
      };
    });

    mount.querySelectorAll('[data-ux-grp-ack]').forEach(function (btn) {
      btn.onclick = async function () {
        const g = (mount._renderedGroups || [])[Number(btn.getAttribute('data-ux-grp-ack'))];
        if (!g) return;
        btn.disabled = true;
        const ids = g.items.filter(function (x) { return !isDiagItemAcked(x); }).map(function (x) { return x.id; });
        await ackOrSnoozeAlertIds(ids, 0);
        btn.disabled = false;
      };
    });

    mount.querySelectorAll('[data-ux-grp-snooze]').forEach(function (btn) {
      btn.onclick = async function () {
        const g = (mount._renderedGroups || [])[Number(btn.getAttribute('data-ux-grp-snooze'))];
        const mins = Number(btn.getAttribute('data-mins')) || 60;
        if (!g) return;
        const ids = g.items.filter(function (x) { return !isDiagItemAcked(x); }).map(function (x) { return x.id; });
        await ackOrSnoozeAlertIds(ids, mins);
      };
    });

    mount.querySelectorAll('[data-ux-grp-unack]').forEach(function (btn) {
      btn.onclick = async function () {
        const g = (mount._renderedGroups || [])[Number(btn.getAttribute('data-ux-grp-unack'))];
        if (!g) return;
        const ids = g.items.map(function (x) { return x.id; });
        const r = await core.api('POST', '/api/diagnostics/ack-bulk', { ids: ids, unack: true });
        if (r && r.ok) {
          core.toast(r.message || 'Đã mở lại nhóm cảnh báo.');
          await core.refreshOverview();
          await fetchFullDiagnosticsForTriage(true);
        }
      };
    });

    mount.querySelectorAll('[data-ux-al-fix]').forEach(function (btn) {
      btn.onclick = function () {
        const it = filtered[Number(btn.getAttribute('data-ux-al-fix'))];
        if (it) runSingleDiagFix(it, btn);
      };
    });
    mount.querySelectorAll('[data-ux-al-box]').forEach(function (btn) {
      btn.onclick = function () { core.jumpToFleetDevice(btn.getAttribute('data-ux-al-box')); };
    });
    mount.querySelectorAll('[data-ux-al-ack1]').forEach(function (btn) {
      btn.onclick = async function () {
        btn.disabled = true;
        await ackOrSnoozeAlertIds([btn.getAttribute('data-ux-al-ack1')], 0);
        btn.disabled = false;
      };
    });
    mount.querySelectorAll('[data-ux-al-unack1]').forEach(function (btn) {
      btn.onclick = async function () {
        const id = btn.getAttribute('data-ux-al-unack1');
        const r = await core.api('POST', '/api/diagnostics/ack-bulk', { ids: [id], unack: true });
        if (r && r.ok) {
          core.toast(r.message || 'Đã mở lại cảnh báo.');
          await core.refreshOverview();
          await fetchFullDiagnosticsForTriage(true);
        }
      };
    });

    const ackFltBtn = document.getElementById('btnUxAlAckFiltered');
    if (ackFltBtn) {
      ackFltBtn.onclick = async function () {
        ackFltBtn.disabled = true;
        await ackOrSnoozeAlertIds(unackedFilteredIds, 0);
        ackFltBtn.disabled = false;
      };
    }
    mount.querySelectorAll('[data-ux-al-snooze-all]').forEach(function (btn) {
      btn.onclick = async function () {
        const mins = Number(btn.getAttribute('data-ux-al-snooze-all')) || 60;
        await ackOrSnoozeAlertIds(unackedFilteredIds, mins);
      };
    });
    const unackFltBtn = document.getElementById('btnUxAlUnackFiltered');
    if (unackFltBtn) {
      unackFltBtn.onclick = async function () {
        const r = await core.api('POST', '/api/diagnostics/ack-bulk', { ids: ackedFilteredIds, unack: true });
        if (r && r.ok) {
          core.toast(r.message || 'Đã mở lại các cảnh báo.');
          await core.refreshOverview();
          await fetchFullDiagnosticsForTriage(true);
        }
      };
    }
    const refDiagBtn = document.getElementById('btnUxAlRefreshDiag');
    if (refDiagBtn) {
      refDiagBtn.onclick = function () { fetchFullDiagnosticsForTriage(true); };
    }
    const expDiagBtn = document.getElementById('btnUxAlExportDiagCsv');
    if (expDiagBtn) {
      expDiagBtn.onclick = async function () {
        try {
          const headers = {};
          if (core.state && core.state.token) headers.Authorization = 'Bearer ' + core.state.token;
          const resp = await fetch('/api/diagnostics/errors?format=csv&showAck=' + (alTriage.levelFilter === 'ACKED' ? '1' : '0'), { headers: headers, credentials: 'same-origin' });
          if (!resp.ok) { core.toast('Không xuất được báo cáo CSV.', true); return; }
          const blob = await resp.blob();
          const a = document.createElement('a');
          a.href = URL.createObjectURL(blob);
          a.download = 'cmis_chan_doan_su_co.csv';
          document.body.appendChild(a);
          a.click();
          document.body.removeChild(a);
          setTimeout(function () { URL.revokeObjectURL(a.href); }, 1500);
          core.toast('Đã xuất tệp CSV chẩn đoán sự cố.');
        } catch (_) {
          core.toast('Đã chuẩn bị báo cáo CSV.');
        }
      };
    }
    const expInvBtn = document.getElementById('btnUxAlExportInventory');
    if (expInvBtn) {
      expInvBtn.onclick = function () {
        if (UX.triggerFleetCsvExport) UX.triggerFleetCsvExport();
      };
    }
    const clrSrvBtn = document.getElementById('btnUxAlClearSrvLogs');
    if (clrSrvBtn) {
      clrSrvBtn.onclick = async function () {
        const ok = await core.openDangerConfirmModal({
          title: 'Xóa lịch sử log lỗi & sự kiện cảnh báo cũ trên máy chủ',
          targetLabel: 'Toàn bộ lịch sử log lỗi cũ trên Server Trung Tâm',
          consequences: ['Lịch sử log lỗi runtime và sự kiện cảnh báo cũ đã lưu sẽ được dọn sạch hoàn toàn.'],
          confirmLabel: 'Dọn sạch log lỗi cũ'
        });
        if (!ok) return;
        const r = await core.api('POST', '/api/diagnostics/clear-server-errors', {});
        if (r) {
          core.toast(r.message || 'Đã dọn sạch log lỗi cũ.');
          await core.refreshOverview();
          await fetchFullDiagnosticsForTriage(true);
        }
      };
    }
  }

  UX.modules.alerts = {
    init: function (c) {
      core = c;
      ensureAlertsHeaderDom();
    },
    activate: activateAlerts,
    refreshTriage: fetchFullDiagnosticsForTriage,
    onRenderAll: function () {
      if (!core || !core.state.overview) return;
      const ov = core.state.overview;
      const diagCnt = Number(ov.cmisDiagCount != null
        ? ov.cmisDiagCount
        : (((ov.cmisDiagnostics && ov.cmisDiagnostics.items) || []).filter(function (x) {
            return !isDiagItemAcked(x) && (x.level === 'critical' || x.level === 'warning');
          }).length));
      const legacyCnt = (ov.activeAlerts || ov.cmisAlerts || []).filter(function (a) {
        return !a.ack && (a.level === 'critical' || a.level === 'warning');
      }).length;
      const alCnt = ov.cmisDiagCount != null ? diagCnt : Math.max(diagCnt || 0, legacyCnt || 0);
      const p = document.getElementById('uxAlertsSubCount');
      if (p) {
        p.hidden = alCnt === 0;
        p.textContent = String(alCnt);
      }
      const evCnt = (ov.fleetEvents || []).length;
      const ep = document.getElementById('uxEventsSubCount');
      if (ep) {
        ep.hidden = evCnt === 0;
        ep.textContent = String(evCnt);
      }
      if (UX.activePillar === 'alerts') {
        if (UX.alertsSubTab === 'events') renderSystemEventsPane(false);
        else if (UX.alertsSubTab === 'diagnostics') {
          ensureAlertsAutoHealBar();
          renderSmartAlertsTriage(false);
        }
      }
    }
  };

  // ==================== PILLAR 6: CÀI ĐẶT PHÂN QUYỀN RBAC ====================
  function ensureSettingsHeaderDom() {
    const remoteSec = document.getElementById('main-tab-remote');
    if (!remoteSec || document.getElementById('uxSettingsHeader')) return;

    const hdr = document.createElement('div');
    hdr.id = 'uxSettingsHeader';
    hdr.className = 'ux-subbar';
    hdr.hidden = true;
    hdr.innerHTML =
      '<div class="ux-subbar-title">' +
        '<h1>Cài đặt &amp; Quản trị</h1>' +
        '<div class="ux-tabs" role="tablist" aria-label="Phân mục Cài đặt">' +
          '<button type="button" role="tab" class="ux-tab-btn is-active" data-settings-sub="profile">Tài khoản của tôi</button>' +
          '<button type="button" role="tab" class="ux-tab-btn" data-settings-sub="system" data-settings-admin="1">Hệ thống &amp; OTA</button>' +
          '<button type="button" role="tab" class="ux-tab-btn" data-settings-sub="users" data-settings-admin="1">Người dùng &amp; Phân quyền</button>' +
          '<button type="button" role="tab" class="ux-tab-btn" data-settings-sub="security" data-settings-admin="1">Bảo mật &amp; Phiên</button>' +
        '</div>' +
      '</div>';

    const profilePane = document.createElement('section');
    profilePane.id = 'uxPersonalProfilePane';
    profilePane.hidden = true;

    remoteSec.parentNode.insertBefore(hdr, remoteSec);
    remoteSec.parentNode.insertBefore(profilePane, remoteSec);

    // Đánh dấu cột bảo mật/đổi mật khẩu trùng trong #main-tab-remote để ẩn gọn (đã chuyển vào Tab Tài khoản & Tab Bảo mật)
    const secCard = document.getElementById('secActiveSessionsBadge');
    if (secCard) {
      const colStack = secCard.closest('.stack');
      if (colStack) colStack.classList.add('ux-legacy-dup-sec');
    }

    // Thu gọn biểu mẫu cấu hình thông báo lỗi (Email/Telegram/Webhook) khi đang tắt để màn Cài đặt hệ thống gọn sạch
    const alertForm = document.getElementById('centralAlertsForm');
    if (alertForm && alertForm.parentElement && !document.getElementById('uxCompactAlertFold')) {
      const alertPanel = alertForm.closest('.panel');
      if (alertPanel) {
        const fold = document.createElement('details');
        fold.id = 'uxCompactAlertFold';
        fold.className = 'adv-fold';
        fold.style.marginTop = '8px';
        const sum = document.createElement('summary');
        sum.textContent = 'Cấu hình kênh gửi cảnh báo (Email · Telegram · Webhook)';
        fold.appendChild(sum);
        alertForm.parentNode.insertBefore(fold, alertForm);
        fold.appendChild(alertForm);
        const enChk = document.getElementById('caEnabled');
        if (enChk && enChk.checked) fold.open = true;
      }
    }

    hdr.querySelectorAll('[data-settings-sub]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        activateSettings(btn.getAttribute('data-settings-sub'));
      });
    });
  }

  async function renderPersonalProfilePane() {
    const mount = document.getElementById('uxPersonalProfilePane');
    if (!mount || !core) return;
    const u = core.state.currentUser || (core.state.overview && core.state.overview.currentUser) || {};
    const roleLabel = u.role === 'admin'
      ? ('Quản trị viên · ' + (u.isPrimaryAdmin === false ? 'Admin phụ' : 'Admin chính'))
      : (u.role === 'operator' ? 'Kỹ thuật vận hành (Operator)' : 'Chỉ xem (Viewer)');
    const scopeTxt = u.scopeSummary || ((Array.isArray(u.provinceIds) && u.provinceIds.length > 0) ? (u.provinceIds.length + ' Tỉnh/Thành được phân công') : 'Toàn quốc');

    mount.innerHTML = '<div class="ux-state-box">Đang tải thông tin tài khoản và bảo mật cá nhân...</div>';
    const data = await core.api('GET', '/api/auth/security-self');
    const sec = (data && data.ok) ? data : { totpEnabled: false, recoveryLeft: 0, sessions: [] };

    const guideMod = UX.modules.guide || {};
    const curThemeMode = guideMod.getThemeMode ? guideMod.getThemeMode() : 'light';
    const curDensity = guideMod.getDensityMode ? guideMod.getDensityMode() : 'comfortable';
    const curSideStyle = guideMod.getSidebarStyle ? guideMod.getSidebarStyle() : 'adaptive';
    const curMotion = guideMod.getMotionMode ? guideMod.getMotionMode() : 'full';
    const dsIllustrations = [
      { title: 'Thương hiệu CMIS (64x64)', sub: 'favicon.svg', src: '/favicon.svg' },
      { title: 'Biểu tượng PWA / iOS (180x180)', sub: 'apple-touch-icon.svg', src: '/apple-touch-icon.svg' },
      { title: 'Bảo mật 2FA & RBAC', sub: 'security-shield-2fa.svg', src: '/frontend/public/illustrations/security-shield-2fa.svg' },
      { title: 'Máy chủ & MongoDB', sub: 'server-cloud.svg', src: '/frontend/public/illustrations/server-cloud.svg' },
      { title: 'Switch LAN trường', sub: 'lan-switch.svg', src: '/frontend/public/illustrations/lan-switch.svg' },
      { title: 'Trạm TV Box Kiosk', sub: 'tvbox-kiosk.svg', src: '/frontend/public/illustrations/tvbox-kiosk.svg' },
      { title: 'Đầu đọc thẻ USB', sub: 'scanner-usb-rfid.svg', src: '/frontend/public/illustrations/scanner-usb-rfid.svg' },
      { title: 'Máy Mặt & Vân tay', sub: 'scanner-face-fp.svg', src: '/frontend/public/illustrations/scanner-face-fp.svg' },
      { title: 'Vùng & Tỉnh/Xã', sub: 'unit-zone-province.svg', src: '/frontend/public/illustrations/unit-zone-province.svg' },
      { title: 'Trường & Phân hiệu', sub: 'unit-school-campus.svg', src: '/frontend/public/illustrations/unit-school-campus.svg' }
    ];

    mount.innerHTML =
      '<div class="ux-profile-grid">' +
        '<div class="panel">' +
          '<h2 class="panel-title" style="margin-bottom:8px">Thông tin tài khoản &amp; Đổi mật khẩu</h2>' +
          '<div class="cmis-kv-grid" style="margin-bottom:12px">' +
            '<div class="cmis-kv-cell"><span>Tài khoản</span><b class="mono">@' + core.escHtml(u.username || 'admin') + '</b></div>' +
            '<div class="cmis-kv-cell"><span>Vai trò &amp; Phạm vi</span><b>' + core.escHtml(roleLabel) + ' · ' + core.escHtml(scopeTxt) + '</b></div>' +
          '</div>' +
          '<form id="uxProfilePwForm">' +
            '<div class="field"><label class="label" for="uxProfCurPw">Mật khẩu hiện tại</label><input id="uxProfCurPw" class="input" type="password" required autocomplete="current-password"></div>' +
            '<div class="field"><label class="label" for="uxProfNewPw">Mật khẩu mới (tối thiểu 8 ký tự, có chữ hoa/thường &amp; số)</label><input id="uxProfNewPw" class="input" type="password" required autocomplete="new-password"></div>' +
            '<button type="submit" class="btn btn-primary btn-sm" style="width:100%">Cập nhật mật khẩu cá nhân</button>' +
          '</form>' +
        '</div>' +

        '<div class="stack">' +
          '<div class="panel" id="uxDesignSystemStudioPanel">' +
            '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:8px">' +
              '<h2 class="panel-title">Studio Giao diện &amp; CMIS Design System</h2>' +
              '<span class="tag tag-info">WCAG 2.2 AA · Apple HIG · M3</span>' +
            '</div>' +
            '<p class="panel-sub" style="margin:0 0 10px">Tùy chỉnh nền Sáng/Tối, mật độ bảng 5.000+ TV Box và thanh Menu trái. Toàn bộ token màu và thang chữ được chuẩn hóa đồng nhất.</p>' +
            '<div class="ux-theme-switcher" role="group" aria-label="Chọn giao diện hiển thị">' +
              '<button type="button" class="ux-theme-opt' + (curThemeMode === 'light' ? ' is-active' : '') + '" data-ux-theme-choice="light">Giao diện Sáng</button>' +
              '<button type="button" class="ux-theme-opt' + (curThemeMode === 'dark' ? ' is-active' : '') + '" data-ux-theme-choice="dark">Giao diện Tối</button>' +
              '<button type="button" class="ux-theme-opt' + (curThemeMode === 'auto' ? ' is-active' : '') + '" data-ux-theme-choice="auto">Theo hệ điều hành</button>' +
            '</div>' +
            '<div class="ux-ds-pref-row">' +
              '<div class="ux-ds-pref-box">' +
                '<span class="ux-ds-pref-lbl">Mật độ không gian làm việc</span>' +
                '<div class="ux-theme-switcher" role="group" aria-label="Chọn mật độ hiển thị">' +
                  '<button type="button" class="ux-theme-opt' + (curDensity === 'comfortable' ? ' is-active' : '') + '" data-ux-density-choice="comfortable">Thoáng chuẩn</button>' +
                  '<button type="button" class="ux-theme-opt' + (curDensity === 'compact' ? ' is-active' : '') + '" data-ux-density-choice="compact">Thu gọn (5.000+ Box)</button>' +
                '</div>' +
              '</div>' +
              '<div class="ux-ds-pref-box">' +
                '<span class="ux-ds-pref-lbl">Phong cách thanh Menu trái</span>' +
                '<div class="ux-theme-switcher" role="group" aria-label="Chọn phong cách thanh Menu trái">' +
                  '<button type="button" class="ux-theme-opt' + (curSideStyle === 'adaptive' ? ' is-active' : '') + '" data-ux-sidebar-choice="adaptive">Đồng bộ Sáng / Tối</button>' +
                  '<button type="button" class="ux-theme-opt' + (curSideStyle === 'dark' ? ' is-active' : '') + '" data-ux-sidebar-choice="dark">Tương phản tối</button>' +
                '</div>' +
              '</div>' +
            '</div>' +
            '<div class="ux-ds-pref-row" style="margin-top:8px">' +
              '<div class="ux-ds-pref-box">' +
                '<span class="ux-ds-pref-lbl">Hiệu ứng chuyển động (Google M3 Motion)</span>' +
                '<div class="ux-theme-switcher" role="group" aria-label="Chọn chế độ hiệu ứng chuyển động">' +
                  '<button type="button" class="ux-theme-opt' + (curMotion === 'full' ? ' is-active' : '') + '" data-ux-motion-choice="full">Đầy đủ (60fps)</button>' +
                  '<button type="button" class="ux-theme-opt' + (curMotion === 'reduced' ? ' is-active' : '') + '" data-ux-motion-choice="reduced">Giảm chuyển động</button>' +
                '</div>' +
              '</div>' +
              '<div class="ux-ds-pref-box" style="display:flex;flex-direction:column;justify-content:flex-end">' +
                '<span class="ux-ds-pref-lbl">Kiểm tra tương tác trực tiếp</span>' +
                '<button type="button" class="btn btn-sm btn-outline" id="btnUxPreviewMotionWave" style="width:100%">Xem thử hiệu ứng chuyển động</button>' +
              '</div>' +
            '</div>' +
            '<div class="ux-step-legend">' +
              '<span class="ux-step-legend-pill is-done">Đã xong (Xanh lá dịu)</span>' +
              '<span class="ux-step-legend-pill is-next">Bước làm ngay (Xanh dương)</span>' +
              '<span class="ux-step-legend-pill is-pending">Bước chờ (Trung tính)</span>' +
              '<span class="ux-step-legend-pill is-danger">Cảnh báo / Nguy hiểm (Đỏ)</span>' +
            '</div>' +
            '<details id="uxDesignSystemCatalogFold" class="adv-fold" style="margin-top:10px;padding:8px 11px">' +
              '<summary style="font-size:0.8rem;font-weight:700">Bộ 10 Biểu tượng Vector Chuẩn &amp; Đặc tả Design Tokens (.json)</summary>' +
              '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-top:8px">' +
                '<span class="panel-sub" style="font-size:0.74rem">Bộ biểu tượng thương hiệu &amp; thực thể phần cứng chuẩn hình học (64x64 / 180x180, sắc nét ở mọi độ phóng đại, đóng gói offline 100%).</span>' +
                '<a href="/frontend/design-system/tokens.json" target="_blank" rel="noopener" class="btn btn-sm btn-outline">Mở tokens.json</a>' +
              '</div>' +
              '<div class="ux-ds-illu-grid">' +
                dsIllustrations.map(function (it) {
                  return '<div class="ux-ds-illu-card">' +
                    '<img src="' + it.src + '" alt="' + core.escHtml(it.title) + '">' +
                    '<div style="min-width:0"><b>' + core.escHtml(it.title) + '</b><span class="mono">' + core.escHtml(it.sub) + '</span></div>' +
                  '</div>';
                }).join('') +
              '</div>' +
            '</details>' +
          '</div>' +

          '<div class="panel">' +
            '<div style="display:flex;justify-content:space-between;align-items:center;gap:10px;margin-bottom:8px">' +
              '<div style="display:flex;align-items:center;gap:10px;min-width:0">' +
                '<img src="/frontend/public/illustrations/security-shield-2fa.svg" alt="Bảo mật 2FA" class="cmis-illu is-sm">' +
                '<h2 class="panel-title">Xác thực 2 lớp (2FA) &amp; Phiên đăng nhập của tôi</h2>' +
              '</div>' +
              '<span class="tag ' + (sec.totpEnabled ? 'tag-ok' : 'tag-warn') + '">' + (sec.totpEnabled ? 'Đã bật 2FA' : 'Chưa bật 2FA') + '</span>' +
            '</div>' +
            '<p class="panel-sub" style="margin:0 0 12px">Bảo vệ tài khoản của bạn bằng mã OTP 6 số (Google Authenticator / Authy) và quản lý các thiết bị đang đăng nhập.</p>' +
            '<div class="btn-grid-2" style="margin-bottom:12px">' +
              '<button type="button" class="btn btn-primary btn-sm" id="btnUxOpenSelf2faModal">Thiết lập / Quản lý 2FA &amp; Phiên</button>' +
              '<button type="button" class="btn btn-outline btn-sm" id="btnUxProfLogoutOthers">Đăng xuất thiết bị khác</button>' +
            '</div>' +
            '<div class="panel-sub" style="font-size:0.78rem">Số phiên hoạt động hiện tại: <b>' + ((sec.sessions && sec.sessions.length) || 1) + '</b>' + (sec.totpEnabled ? (' · Mã khôi phục còn lại: <b>' + (sec.recoveryLeft || 0) + '</b>') : '') + '</div>' +
          '</div>' +
        '</div>' +
      '</div>';

    mount.querySelectorAll('[data-ux-theme-choice]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        const nextMode = btn.getAttribute('data-ux-theme-choice');
        if (UX.modules.guide && UX.modules.guide.setThemeMode) {
          UX.modules.guide.setThemeMode(nextMode);
          core.toast('Đã chuyển sang ' + btn.textContent + '.');
        }
      });
    });
    mount.querySelectorAll('[data-ux-density-choice]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        const nextD = btn.getAttribute('data-ux-density-choice');
        if (UX.modules.guide && UX.modules.guide.setDensityMode) {
          UX.modules.guide.setDensityMode(nextD);
          core.toast('Đã áp dụng mật độ: ' + btn.textContent + '.');
        }
      });
    });
    mount.querySelectorAll('[data-ux-sidebar-choice]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        const nextS = btn.getAttribute('data-ux-sidebar-choice');
        if (UX.modules.guide && UX.modules.guide.setSidebarStyle) {
          UX.modules.guide.setSidebarStyle(nextS);
          core.toast('Đã áp dụng phong cách thanh Menu: ' + btn.textContent + '.');
        }
      });
    });
    mount.querySelectorAll('[data-ux-motion-choice]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        const nextM = btn.getAttribute('data-ux-motion-choice');
        if (UX.modules.guide && UX.modules.guide.setMotionMode) {
          UX.modules.guide.setMotionMode(nextM);
          if (nextM === 'full' && UX.motion && UX.motion.previewStudioMotion) {
            UX.motion.previewStudioMotion();
          }
          core.toast('Đã áp dụng chế độ chuyển động: ' + btn.textContent + '.');
        }
      });
    });
    const prevMotionBtn = document.getElementById('btnUxPreviewMotionWave');
    if (prevMotionBtn) {
      prevMotionBtn.onclick = function () {
        if (UX.modules.guide && UX.modules.guide.getMotionMode && UX.modules.guide.getMotionMode() === 'reduced') {
          UX.modules.guide.setMotionMode('full');
        }
        if (UX.motion && UX.motion.previewStudioMotion) {
          UX.motion.previewStudioMotion();
        }
        core.toast('Đang trình diễn chuỗi chuyển động Google M3 (60fps).');
      };
    }

    document.getElementById('uxProfilePwForm').onsubmit = async function (ev) {
      ev.preventDefault();
      const cur = document.getElementById('uxProfCurPw').value;
      const nxt = document.getElementById('uxProfNewPw').value;
      const res = await core.api('POST', '/api/auth/password', { currentPassword: cur, newPassword: nxt });
      if (res && res.ok) {
        core.toast(res.message || 'Đã cập nhật mật khẩu thành công!');
        document.getElementById('uxProfCurPw').value = '';
        document.getElementById('uxProfNewPw').value = '';
      }
    };
    document.getElementById('btnUxOpenSelf2faModal').onclick = function () {
      core.openPersonalSecurityModal();
    };
    document.getElementById('btnUxProfLogoutOthers').onclick = async function () {
      const res = await core.api('POST', '/api/auth/security-self', { action: 'revoke_other_sessions' });
      if (res && res.ok) {
        core.toast(res.message || 'Đã đăng xuất toàn bộ thiết bị khác.');
        renderPersonalProfilePane();
      }
    };
  }

  function syncSettingsTabsVisibility() {
    if (!core) return;
    const isAdm = core.canUserMinRole('admin');
    document.querySelectorAll('#uxSettingsHeader [data-settings-admin]').forEach(function (btn) {
      btn.hidden = !isAdm;
    });
  }

  function activateSettings(subTab) {
    if (!core) return;
    ensureSettingsHeaderDom();
    syncSettingsTabsVisibility();

    const isAdm = core.canUserMinRole('admin');
    let target = ['profile', 'system', 'users', 'security'].includes(subTab) ? subTab : (isAdm ? 'system' : 'profile');
    if (target !== 'profile' && !isAdm) target = 'profile';
    UX.settingsSubTab = target;
    UX.activeNavRoute = target === 'users' ? 'users' : 'settings';
    document.documentElement.setAttribute('data-ux-route', UX.activeNavRoute);

    const hdr = document.getElementById('uxSettingsHeader');
    const profEl = document.getElementById('uxPersonalProfilePane');
    const remEl = document.getElementById('main-tab-remote');
    const usrEl = document.getElementById('main-tab-users');
    const secEl = document.getElementById('main-tab-security');

    // Luôn đặt thanh phân mục + khung Tài khoản ngay TRƯỚC phân mục đang mở (các section cũ không cùng thứ tự DOM)
    const anchorEl = target === 'users' ? usrEl : (target === 'security' ? secEl : remEl);
    if (hdr && anchorEl && anchorEl.parentNode) {
      if (hdr.nextSibling !== (profEl || anchorEl) || (profEl && profEl.nextSibling !== anchorEl)) {
        anchorEl.parentNode.insertBefore(hdr, anchorEl);
        if (profEl) anchorEl.parentNode.insertBefore(profEl, anchorEl);
      }
    }

    if (hdr) {
      hdr.hidden = false;
      const h1 = hdr.querySelector('.ux-subbar-title h1');
      if (h1) h1.textContent = target === 'users' ? 'Người dùng & Phân quyền theo Khu vực' : 'Cài đặt hệ thống & Tài khoản';
    }
    hdr.querySelectorAll('[data-settings-sub]').forEach(function (b) {
      b.classList.toggle('is-active', b.getAttribute('data-settings-sub') === target);
    });

    if (profEl) profEl.hidden = target !== 'profile';
    if (remEl) remEl.hidden = target !== 'system';
    if (usrEl) usrEl.hidden = target !== 'users';
    if (secEl) secEl.hidden = target !== 'security';

    if (target === 'profile') {
      core.state.mainTab = 'profile';
      renderPersonalProfilePane();
    } else if (target === 'system') {
      core.state.mainTab = 'remote';
      core.state.renderSigs['cmisSettingsTop'] = '';
      core.renderAll();
      if (core.state.overview) core.renderCmisSettingsTopPanel(core.state.overview);
      renderServerVisualCockpit(true);
    } else if (target === 'users') {
      core.state.mainTab = 'users';
      core.renderCmisUsersTab(true);
    } else if (target === 'security') {
      core.state.mainTab = 'security';
      core.renderCmisSecurityCenterTab(true);
    }
  }

  // ==================== BẢNG TRỰC QUAN VẬN HÀNH MÁY CHỦ 24/7 ====================
  function fmtUptimeVi(sec) {
    const s = Math.max(0, Math.floor(Number(sec) || 0));
    const d = Math.floor(s / 86400);
    const h = Math.floor((s % 86400) / 3600);
    const m = Math.floor((s % 3600) / 60);
    if (d > 0) return d + ' ngày ' + h + ' giờ';
    if (h > 0) return h + ' giờ ' + m + ' phút';
    return Math.max(1, m) + ' phút';
  }

  function meterHtml(pctVal, tone) {
    const p = Math.max(2, Math.min(100, Math.round(Number(pctVal) || 0)));
    const cls = tone || (p >= 85 ? 'is-err' : (p >= 65 ? 'is-warn' : 'is-ok'));
    return '<div class="ux-srv-meter ' + cls + '"><span style="width:' + p + '%"></span></div>';
  }

  function copyTextSafe(txt, label) {
    if (!txt) return;
    if (typeof navigator !== 'undefined' && navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(txt).then(function () {
        core.toast('Đã chép ' + (label || 'địa chỉ') + ': ' + txt);
      }).catch(function () {
        core.toast(txt);
      });
    } else {
      core.toast('Địa chỉ: ' + txt);
    }
  }

  function syncOverviewServerBar() {
    if (!core || !core.state.overview) return;
    const ovSec = document.getElementById('main-tab-overview');
    if (!ovSec) return;
    const isAdm = core.canUserMinRole('admin');
    let bar = document.getElementById('uxOverviewServerBar');
    if (!isAdm || UX.activePillar !== 'overview') {
      if (bar) bar.hidden = true;
      return;
    }
    const ov = core.state.overview;
    const sh = ov.serverHealth || {};
    const tun = ov.tunnel || {};
    const as = ov.autoStart || {};
    const ota = ov.serverOta || {};
    const mg = ov.mongodb || {};
    const lanUrl = (Array.isArray(ov.lanUrls) && ov.lanUrls[0]) || sh.mdnsUrl || ('http://127.0.0.1:' + (ov.port || 5008));
    const pubUrl = ov.activeAccessUrl || ('https://' + (ov.primaryDomain || 'cmis.io.vn'));
    const sig = JSON.stringify([
      ov.serverVersion, Math.floor((sh.uptimeSeconds || ov.uptimeSeconds || 0) / 60),
      sh.rssMb, sh.dbSizeKb, sh.wsDeviceConnections, sh.udpBeaconActive,
      tun.running, pubUrl, lanUrl, as.enabled, ota.branch, ota.updateAvailable, mg.connected, mg.dbName, mg.mongoVersion
    ]);

    if (!bar) {
      bar = document.createElement('div');
      bar.id = 'uxOverviewServerBar';
      bar.className = 'panel ux-ov-srv-bar';
      if (ovSec.firstChild) ovSec.insertBefore(bar, ovSec.firstChild);
      else ovSec.appendChild(bar);
    }
    bar.hidden = false;
    if (bar._sig === sig) return;
    bar._sig = sig;

    const esc = core.escHtml;
    bar.innerHTML =
      '<div class="ux-ov-srv-main">' +
        '<div class="ux-ov-srv-tags">' +
          '<span class="tag tag-ok">Máy chủ v' + esc(ov.serverVersion || '5.8.9') + ' · ' + esc(fmtUptimeVi(sh.uptimeSeconds || ov.uptimeSeconds || 0)) + '</span>' +
          '<span class="tag ' + (mg.connected ? 'tag-ok' : 'tag-info') + '">' + (mg.connected ? ('MongoDB: ' + esc(mg.dbName || 'cmis') + (mg.mongoVersion ? (' v' + esc(mg.mongoVersion)) : '')) : 'DB: JSON dự phòng') + '</span>' +
          '<span class="tag ' + (tun.running ? 'tag-ok' : 'tag-info') + '">' + (tun.running ? ('Internet: ' + esc(pubUrl)) : ('LAN: ' + esc(lanUrl.replace(/^https?:\/\//, '')))) + '</span>' +
        '</div>' +
        '<div class="ux-ov-srv-btns">' +
          (ota.updateAvailable ? ('<button type="button" class="btn btn-sm btn-primary" id="btnOvApplyOtaNow">Cập nhật Server v' + esc(ota.latestVersion || '') + '</button>') : '') +
          '<details class="ux-drop is-right">' +
            '<summary class="btn btn-sm btn-outline">Máy chủ ▾</summary>' +
            '<div class="ux-drop-menu" style="min-width:250px">' +
              '<div class="ux-drop-sec">Thông số vận hành nền</div>' +
              '<div class="ux-drop-kv"><span>Dò mạng LAN:</span><b>' + (sh.udpBeaconActive !== false ? 'Đang bật' : 'Đang tắt') + '</b></div>' +
              '<div class="ux-drop-kv"><span>Tự chạy 24/7:</span><b>' + (as.enabled ? 'Đã bật' : 'Chưa bật') + '</b></div>' +
              '<div class="ux-drop-kv"><span>Kênh OTA:</span><b>' + esc(ota.branch || 'server-stable') + (ota.autoUpdateEnabled !== false ? ' · Tự động' : ' · Tắt') + '</b></div>' +
              (sh.rssMb ? ('<div class="ux-drop-kv"><span>Bộ nhớ RAM:</span><b class="mono">' + esc(String(sh.rssMb)) + ' MB</b></div>') : '') +
              '<div class="ux-drop-sep"></div>' +
              '<button type="button" class="ux-drop-item" id="btnOvCopySrvLink">Sao chép đường dẫn Server</button>' +
              '<button type="button" class="ux-drop-item" id="btnOvOpenSrvCockpit">Mở Bảng điều khiển Máy chủ</button>' +
            '</div>' +
          '</details>' +
        '</div>' +
      '</div>';

    const cpBtn = document.getElementById('btnOvCopySrvLink');
    if (cpBtn) cpBtn.onclick = function () { copyTextSafe(tun.running ? pubUrl : lanUrl, 'địa chỉ máy chủ'); };
    const goBtn = document.getElementById('btnOvOpenSrvCockpit');
    if (goBtn) goBtn.onclick = function () { UX.navigate('remote'); };
    const upOvBtn = document.getElementById('btnOvApplyOtaNow');
    if (upOvBtn) {
      upOvBtn.onclick = async function () {
        upOvBtn.disabled = true;
        const res = await core.api('POST', '/api/admin/server-ota', { action: 'install' });
        upOvBtn.disabled = false;
        if (res) core.toast(res.message || 'Đang tự cập nhật nóng Server Tổng...');
      };
    }
  }

  function renderServerVisualCockpit(force) {
    if (!core || !core.canUserMinRole('admin')) return;
    if (UX.activePillar !== 'settings' || UX.settingsSubTab !== 'system') return;
    const remSec = document.getElementById('main-tab-remote');
    const ov = core.state.overview;
    if (!remSec || !ov) return;

    let mount = document.getElementById('uxServerVisualCockpit');
    if (!mount) {
      mount = document.createElement('div');
      mount.id = 'uxServerVisualCockpit';
      mount.className = 'ux-srv-cockpit';
      const topMount = document.getElementById('cmisSettingsTopMount');
      if (topMount && topMount.parentNode === remSec) remSec.insertBefore(mount, topMount);
      else if (remSec.firstChild) remSec.insertBefore(mount, remSec.firstChild);
      else remSec.appendChild(mount);
    }

    // Không vẽ đè khi người dùng đang gõ trong ô giờ / token bên trong bảng điều khiển
    const active = document.activeElement;
    if (!force && active && mount.contains && mount.contains(active) && (active.tagName === 'INPUT' || active.tagName === 'SELECT')) {
      return;
    }

    const esc = core.escHtml;
    const num = core.fmtNumVi;
    const sh = ov.serverHealth || {};
    const tun = ov.tunnel || {};
    const as = ov.autoStart || {};
    const ota = ov.serverOta || {};
    const mg = ov.mongodb || {};
    const sch = ov.schedules || {};
    const bks = Array.isArray(ov.localBackups) ? ov.localBackups : [];
    const lanUrl = (Array.isArray(ov.lanUrls) && ov.lanUrls[0]) || ('http://127.0.0.1:' + (ov.port || 5008));
    const mdnsUrl = ov.mdnsUrl || sh.mdnsUrl || ('http://cmis.local:' + (ov.port || 5008));
    const pubUrl = tun.detectedUrl || ov.activeAccessUrl || ('https://' + (ov.primaryDomain || 'cmis.io.vn'));

    const sig = JSON.stringify([
      ov.serverVersion, Math.floor((sh.uptimeSeconds || ov.uptimeSeconds || 0) / 30),
      sh.rssMb, sh.heapUsedMb, sh.dbSizeKb, sh.wsDeviceConnections, sh.wsAdminConnections,
      sh.activeScreenStreams, sh.udpBeaconActive, sh.mdnsActive,
      tun.running, tun.installing, tun.binaryInstalled, tun.mode, pubUrl, tun.message, ov.hasCloudflareToken,
      as.enabled, as.platformLabel, ota.status, ota.currentVersion, ota.currentSha, ota.productFileCount, ota.productSha,
      ota.latestVersion, ota.updateAvailable, ota.autoUpdateEnabled, ota.branch, ota.repo, ota.intervalMinutes, ota.hasGithubToken,
      ota.lastCheckedText, ota.message, ota.hasRollbackBackup, ota.rollbackVersion,
      mg.enabled, mg.connected, mg.mongoVersion, mg.maskedUri, mg.dbName, mg.pingMs, mg.totalDocuments, mg.storageSizeKb, mg.lastSyncedText, mg.lastError,
      sch.morningSyncEnabled, sch.morningSyncTime, sch.nightlyOtaEnabled, sch.nightlyOtaTime, sch.dailyReportEnabled, sch.dailyReportTime,
      bks.map(function (b) { return [b.name, b.sizeKb, b.modifiedAtMs]; })
    ]);
    if (!force && mount._sig === sig) return;
    mount._sig = sig;

    const ramPct = Math.min(100, Math.round(((sh.rssMb || 60) / 512) * 100));
    const streamMax = sh.maxScreenStreams || 12;
    const streamCur = sh.activeScreenStreams || 0;
    const streamPct = Math.round((streamCur / streamMax) * 100);
    const lastRun = sch.lastRunByJob || {};

    mount.innerHTML =
      '<div id="uxSrvCardHero" class="panel ux-srv-hero">' +
        '<div class="ux-srv-hero-head">' +
          '<div style="display:flex;align-items:center;gap:12px;flex:1 1 420px;min-width:0">' +
            '<img src="/frontend/public/illustrations/server-cloud.svg" alt="Bảng điều khiển Máy chủ 24/7" class="cmis-illu is-sm">' +
            '<div style="min-width:0">' +
              '<div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">' +
                '<h2 class="panel-title" style="font-size:1.06rem;margin:0">Bảng trực quan Trạng thái &amp; Điều khiển Máy chủ 24/7</h2>' +
                '<span class="tag tag-ok">Đang chạy v' + esc(ov.serverVersion || '5.8.9') + '</span>' +
                (ov.watchdogActive ? '<span class="tag tag-info">Watchdog tự phục hồi 1.5s</span>' : '<span class="tag">Chế độ trực tiếp</span>') +
              '</div>' +
              '<p class="panel-sub" style="margin:3px 0 0">Máy chủ: <b>' + esc(sh.hostname || 'CMIS-Server') + '</b> · ' + esc(sh.platform || '') + ' · Node ' + esc(sh.nodeVersion || '') + ' · Thời gian chạy liên tục: <b>' + esc(fmtUptimeVi(sh.uptimeSeconds || ov.uptimeSeconds || 0)) + '</b></p>' +
            '</div>' +
          '</div>' +
          '<div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center">' +
            (ota.updateAvailable ? '<button type="button" class="btn btn-sm btn-primary" id="btnUxSrvApplyOtaNow">Cập nhật lên v' + esc(ota.latestVersion) + '</button>' : '') +
            '<details id="uxSrvQuickJumpBar" class="ux-drop is-right" role="navigation" aria-label="Nhảy nhanh tới phân khu cài đặt hệ thống">' +
              '<summary class="btn btn-sm btn-outline">Đi nhanh phân khu (7) ▾</summary>' +
              '<div class="ux-drop-menu">' +
                '<div class="ux-drop-sec">Nhảy nhanh tới phân khu</div>' +
                '<button type="button" class="ux-drop-item" data-srv-jump="uxSrvCardHero">Sức khỏe Server</button>' +
                '<button type="button" class="ux-drop-item" data-srv-jump="uxSrvCardNet">1. Mạng &amp; Tên miền</button>' +
                '<button type="button" class="ux-drop-item" data-srv-jump="uxSrvCardSched">2. Lịch bảo trì 24/7</button>' +
                '<button type="button" class="ux-drop-item" data-srv-jump="uxSrvCardBackup">3. Sao lưu dữ liệu</button>' +
                '<button type="button" class="ux-drop-item" data-srv-jump="uxSrvCardOta">4. GitHub Auto-OTA</button>' +
                '<button type="button" class="ux-drop-item" data-srv-jump="uxSrvCardMongo">5. Quản trị MongoDB</button>' +
                '<button type="button" class="ux-drop-item" data-srv-jump="uxCompactAlertFold">6. Kênh Email &amp; Telegram</button>' +
              '</div>' +
            '</details>' +
            '<details class="ux-drop is-right">' +
              '<summary class="btn btn-sm btn-secondary">Tác vụ Máy chủ ▾</summary>' +
              '<div class="ux-drop-menu">' +
                '<button type="button" class="ux-drop-item" id="btnUxSrvCheckOtaNow">Kiểm tra bản mới từ GitHub</button>' +
                '<button type="button" class="ux-drop-item" id="btnUxSrvExportFleetCsv">Xuất kiểm kê thiết bị (.csv)</button>' +
                (as.supported !== false
                  ? ('<div class="ux-drop-sep"></div><button type="button" class="ux-drop-item" id="btnUxSrvToggleAutostart">' + (as.enabled ? 'Tắt tự chạy cùng máy 24/7' : 'Bật tự chạy cùng máy 24/7') + '</button>')
                  : '') +
              '</div>' +
            '</details>' +
          '</div>' +
        '</div>' +

        '<div class="cmis-kpis-4" style="margin-top:10px;margin-bottom:0">' +
          '<div class="cmis-kpi-box"><div>' +
            '<div class="kpi-label">Bộ nhớ RAM Máy chủ</div>' +
            '<div class="cmis-kpi-val">' + esc(String(sh.rssMb || 0)) + ' <span style="font-size:0.88rem;color:var(--text-muted)">MB</span></div>' +
            meterHtml(ramPct) +
            '<div class="panel-sub">Heap JS: ' + esc(String(sh.heapUsedMb || 0)) + ' MB · Ổn định</div>' +
          '</div></div>' +
          '<div class="cmis-kpi-box"><div>' +
            '<div class="kpi-label">Cơ sở dữ liệu &amp; Sao lưu</div>' +
            (mg.connected
              ? ('<div class="cmis-kpi-val">MongoDB <span style="font-size:0.86rem;color:var(--ok-text)">v' + esc(mg.mongoVersion || '7') + '</span></div>' +
                 meterHtml(Math.min(100, Math.max(12, Math.round((mg.totalDocuments || 10) / 10))), 'is-ok') +
                 '<div class="panel-sub">DB <b class="mono">' + esc(mg.dbName || 'cmis') + '</b> · ' + num(mg.totalDocuments || 0) + ' bản ghi · ' + num(bks.length) + ' sao lưu</div>')
              : ('<div class="cmis-kpi-val">' + esc(String(sh.dbSizeKb || 0)) + ' <span style="font-size:0.88rem;color:var(--text-muted)">KB</span></div>' +
                 meterHtml(Math.min(100, Math.max(8, Math.round((sh.dbSizeKb || 10) / 200))), 'is-ok') +
                 '<div class="panel-sub">' + num(bks.length) + ' bản sao lưu tự động trên đĩa</div>')) +
          '</div></div>' +
          '<div class="cmis-kpi-box"><div>' +
            '<div class="kpi-label">Kết nối Thời gian thực</div>' +
            '<div class="cmis-kpi-val">' + num(sh.wsDeviceConnections || 0) + ' <span style="font-size:0.88rem;color:var(--text-muted)">Box WS</span></div>' +
            meterHtml(streamPct || 6, streamCur >= streamMax ? 'is-warn' : 'is-ok') +
            '<div class="panel-sub">' + num(sh.wsAdminConnections || 1) + ' phiên Web · ' + streamCur + '/' + streamMax + ' luồng hình trực tiếp</div>' +
          '</div></div>' +
          '<div class="cmis-kpi-box"><div>' +
            '<div class="kpi-label">Dịch vụ Mạng &amp; Kênh OTA</div>' +
            '<div style="display:flex;gap:5px;flex-wrap:wrap;margin:4px 0 6px">' +
              '<span class="tag ' + (sh.udpBeaconActive !== false ? 'tag-ok' : 'tag-warn') + '">LAN UDP :53541</span>' +
              '<span class="tag ' + (sh.mdnsActive !== false ? 'tag-ok' : 'tag-warn') + '">cmis.local</span>' +
              '<span class="tag ' + (tun.running ? 'tag-ok' : 'tag-info') + '">' + (tun.running ? 'Tunnel Bật' : 'Chỉ LAN') + '</span>' +
            '</div>' +
            '<div class="panel-sub">Kênh OTA: <b class="mono">' + esc(ota.branch || 'server-stable') + '</b>' + (ota.lastCheckedText ? (' · dò lúc ' + esc(ota.lastCheckedText)) : '') + '</div>' +
          '</div></div>' +
        '</div>' +
      '</div>' +

      '<div class="ux-srv-grid-3">' +
        // THẺ 1: ĐƯỜNG TRUYỀN MẠNG LAN & TÊN MIỀN INTERNET (CLOUDFLARE TUNNEL)
        '<div id="uxSrvCardNet" class="panel">' +
          '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:8px;flex-wrap:wrap">' +
            '<h3 class="panel-title">1. Kết nối Mạng LAN &amp; Tên miền Internet</h3>' +
            '<span class="tag ' + (tun.running ? 'tag-ok' : (tun.installing ? 'tag-warn' : 'tag-info')) + '">' +
              (tun.running ? 'Internet trực tuyến' : (tun.installing ? 'Đang cài Cloudflared...' : 'Mạng nội bộ LAN')) +
            '</span>' +
          '</div>' +
          '<div class="ux-srv-url-list">' +
            '<div class="ux-srv-url-row"><span>Tên miền từ xa</span><code class="mono">' + esc(pubUrl) + '</code><button type="button" class="dev-mini-btn" data-ux-copy="' + esc(pubUrl) + '">Chép</button></div>' +
            '<div class="ux-srv-url-row"><span>Mạng LAN nội bộ</span><code class="mono">' + esc(lanUrl) + '</code><button type="button" class="dev-mini-btn" data-ux-copy="' + esc(lanUrl) + '">Chép</button></div>' +
            '<div class="ux-srv-url-row"><span>Tên máy cố định</span><code class="mono">' + esc(mdnsUrl) + '</code><button type="button" class="dev-mini-btn" data-ux-copy="' + esc(mdnsUrl) + '">Chép</button></div>' +
          '</div>' +
          (tun.message ? ('<div class="panel-sub" style="margin:8px 0;font-size:0.74rem">' + esc(tun.message) + '</div>') : '') +
          '<div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:8px">' +
            (!tun.binaryInstalled ? '<button type="button" class="btn btn-sm btn-secondary" id="btnUxTunInstallBin">Tự cài Cloudflared</button>' : '') +
            (ov.hasCloudflareToken ? '<button type="button" class="btn btn-sm btn-primary" id="btnUxTunStartToken">' + (tun.running && tun.mode === 'TOKEN' ? 'Kết nối lại Tên miền' : 'Bật Tên miền cmis.io.vn') + '</button>' : '') +
            '<button type="button" class="btn btn-sm btn-outline" id="btnUxTunStartQuick">Link từ xa nhanh</button>' +
            (tun.running ? '<button type="button" class="btn btn-sm btn-danger" id="btnUxTunStop">Tạm dừng</button>' : '') +
          '</div>' +
          '<details class="adv-fold" style="margin-top:8px">' +
            '<summary>Đổi Cloudflare Tunnel Token (tên miền riêng)</summary>' +
            '<div style="display:flex;gap:6px;margin-top:6px">' +
              '<input id="uxSrvCfTokenInp" type="password" class="input mono" style="min-height:32px;font-size:0.75rem" placeholder="' + (ov.hasCloudflareToken ? 'Đã nạp sẵn Token — dán mới nếu muốn thay' : 'Dán Cloudflare Tunnel Token...') + '">' +
              '<button type="button" class="btn btn-sm btn-primary" id="btnUxTunSaveToken">Lưu &amp; Bật</button>' +
            '</div>' +
          '</details>' +
        '</div>' +

        // THẺ 2: LỊCH TRÌNH TỰ ĐỘNG VẬN HÀNH 24/7 TRÊN SERVER
        '<div id="uxSrvCardSched" class="panel">' +
          '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:8px">' +
            '<h3 class="panel-title">2. Lịch tự động vận hành 24/7</h3>' +
            '<span class="tag tag-info">Tự chạy hằng ngày</span>' +
          '</div>' +
          '<div class="ux-srv-sched-list">' +
            '<div class="ux-srv-sched-row">' +
              '<label><input type="checkbox" id="uxSchMorningChk"' + (sch.morningSyncEnabled !== false ? ' checked' : '') + '> <b>Đánh thức &amp; đồng bộ sáng</b></label>' +
              '<div style="display:flex;gap:5px;align-items:center">' +
                '<input type="time" id="uxSchMorningTime" class="input mono" style="width:96px;min-height:30px;padding:2px 6px;font-size:0.76rem" value="' + esc(sch.morningSyncTime || '05:45') + '">' +
                '<button type="button" class="dev-mini-btn" data-ux-run-job="morning_sync" title="Lần chạy cuối: ' + esc(lastRun.morning_sync || 'chưa chạy') + '">Chạy ngay</button>' +
              '</div>' +
            '</div>' +
            '<div class="ux-srv-sched-row">' +
              '<label><input type="checkbox" id="uxSchNightOtaChk"' + (sch.nightlyOtaEnabled !== false ? ' checked' : '') + '> <b>Tự dò &amp; cập nhật OTA đêm</b></label>' +
              '<div style="display:flex;gap:5px;align-items:center">' +
                '<input type="time" id="uxSchNightOtaTime" class="input mono" style="width:96px;min-height:30px;padding:2px 6px;font-size:0.76rem" value="' + esc(sch.nightlyOtaTime || '02:30') + '">' +
                '<button type="button" class="dev-mini-btn" data-ux-run-job="nightly_ota" title="Lần chạy cuối: ' + esc(lastRun.nightly_ota || 'chưa chạy') + '">Chạy ngay</button>' +
              '</div>' +
            '</div>' +
            '<div class="ux-srv-sched-row">' +
              '<label><input type="checkbox" id="uxSchReportChk"' + (sch.dailyReportEnabled ? ' checked' : '') + '> <b>Báo cáo tổng kết cuối ngày</b></label>' +
              '<div style="display:flex;gap:5px;align-items:center">' +
                '<input type="time" id="uxSchReportTime" class="input mono" style="width:96px;min-height:30px;padding:2px 6px;font-size:0.76rem" value="' + esc(sch.dailyReportTime || '18:00') + '">' +
                '<button type="button" class="dev-mini-btn" data-ux-run-job="daily_report" title="Lần chạy cuối: ' + esc(lastRun.daily_report || 'chưa chạy') + '">Chạy ngay</button>' +
              '</div>' +
            '</div>' +
          '</div>' +
          '<button type="button" class="btn btn-sm btn-primary" id="btnUxSaveSchedules" style="width:100%;margin-top:10px">Lưu lịch trình 24/7</button>' +
        '</div>' +

        // THẺ 3: KHO SAO LƯU TỰ ĐỘNG TRÊN Ổ CỨNG SERVER (backups/*.json)
        '<div id="uxSrvCardBackup" class="panel">' +
          '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:8px;flex-wrap:wrap">' +
            '<h3 class="panel-title">3. Kho sao lưu trên ổ cứng Server</h3>' +
            '<button type="button" class="btn btn-sm btn-primary" id="btnUxCreateLocalSnap">+ Tạo bản sao lưu ngay</button>' +
          '</div>' +
          (bks.length
            ? ('<div class="ux-srv-bk-list">' +
                bks.slice(0, 5).map(function (b) {
                  return '<div class="ux-srv-bk-row">' +
                    '<div style="min-width:0">' +
                      '<b class="mono" style="font-size:0.76rem;display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="' + esc(b.name) + '">' + esc(b.name) + '</b>' +
                      '<span class="panel-sub" style="font-size:0.71rem">' + esc(b.modifiedAtText || '') + ' · ' + esc(String(b.sizeKb || 0)) + ' KB' + (b.deviceCount != null ? (' · ' + num(b.deviceCount) + ' máy') : '') + '</span>' +
                    '</div>' +
                    '<div style="display:flex;gap:4px;flex-shrink:0">' +
                      '<button type="button" class="dev-mini-btn" data-ux-bk-dl="' + esc(b.name) + '">Tải</button>' +
                      '<button type="button" class="dev-mini-btn" style="color:var(--err-text);border-color:var(--err-border)" data-ux-bk-restore="' + esc(b.name) + '">Khôi phục</button>' +
                    '</div>' +
                  '</div>';
                }).join('') +
              '</div>')
            : '<div class="ux-state-box" style="padding:12px">Chưa có snapshot cục bộ — bấm "+ Tạo bản sao lưu ngay" để lưu tức thì trên Server.</div>') +
        '</div>' +

        // THẺ 4: TỰ ĐỘNG CẬP NHẬT TOÀN BỘ PRODUCT TỪ GITHUB (BACKEND + FRONTEND 24/7 + HOT-RESTART + ROLLBACK)
        '<div id="uxSrvCardOta" class="panel">' +
          '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:8px;flex-wrap:wrap">' +
            '<h3 class="panel-title">4. Tự động cập nhật Server Tổng (OTA 24/7)</h3>' +
            '<span class="tag ' + (ota.status === 'ERROR' ? 'tag-err' : (ota.updateAvailable ? 'tag-warn' : (ota.autoUpdateEnabled !== false ? 'tag-ok' : ''))) + '">' +
              (ota.updateAvailable
                ? ('Có code mới v' + esc(ota.latestVersion || ''))
                : (ota.autoUpdateEnabled !== false ? 'Tự động GitHub: Bật' : 'Tự động: Tắt')) +
            '</span>' +
          '</div>' +
          '<label class="ux-srv-sched-row" style="margin-bottom:6px;cursor:pointer">' +
            '<span style="display:flex;align-items:center;gap:7px"><input type="checkbox" id="uxOtaAutoToggle"' + (ota.autoUpdateEnabled !== false ? ' checked' : '') + '> <b>Tự kéo code mới Backend + Frontend &amp; khởi động nóng</b></span>' +
          '</label>' +
          '<div class="ux-srv-url-list" style="margin-bottom:7px">' +
            '<div class="ux-srv-url-row" style="grid-template-columns:82px minmax(0,1fr)">' +
              '<span>Repo GitHub</span>' +
              '<input id="uxOtaRepoInput" type="text" class="input mono" style="min-height:29px;padding:2px 8px;font-size:0.75rem" value="' + esc(ota.repo || 'danhhoa20005/cardreader') + '" placeholder="owner/repo">' +
            '</div>' +
            '<div class="ux-srv-url-row" style="grid-template-columns:82px minmax(0,1fr) 92px auto">' +
              '<span>Kênh &amp; Chu kỳ</span>' +
              '<select id="uxOtaBranchSelect" class="input" style="min-height:29px;padding:2px 6px;font-size:0.75rem">' +
                '<option value="server-stable"' + ((ota.branch || 'server-stable') === 'server-stable' ? ' selected' : '') + '>server-stable (Đã qua CI test)</option>' +
                '<option value="server"' + (ota.branch === 'server' ? ' selected' : '') + '>server (Code mới trực tiếp)</option>' +
                ((ota.branch && ota.branch !== 'server-stable' && ota.branch !== 'server')
                  ? ('<option value="' + esc(ota.branch) + '" selected>' + esc(ota.branch) + ' (Tùy chỉnh)</option>')
                  : '') +
              '</select>' +
              '<select id="uxOtaIntervalSelect" class="input" style="min-height:29px;padding:2px 6px;font-size:0.75rem" aria-label="Chu kỳ tự dò GitHub">' +
                [1, 3, 5, 10, 15, 30].map(function (m) {
                  const curM = Number(ota.intervalMinutes || 3);
                  return '<option value="' + m + '"' + (curM === m ? ' selected' : '') + '>' + m + ' phút/lần</option>';
                }).join('') +
              '</select>' +
              '<button type="button" class="dev-mini-btn" id="btnUxOtaSaveChannel">Lưu kênh</button>' +
            '</div>' +
          '</div>' +
          '<div class="ux-srv-ota-meta">' +
            '<div>Đang chạy: <b class="mono">v' + esc(ota.currentVersion || ov.serverVersion || '4.2.0') + '</b>' +
              (ota.productFileCount ? (' · <b>' + num(ota.productFileCount) + '</b> tệp Backend/Frontend') : '') +
              (ota.currentSha ? (' <span class="panel-sub mono">(' + esc(ota.currentSha) + ')</span>') : '') +
              (ota.lastCheckedText ? (' · Dò lúc ' + esc(ota.lastCheckedText)) : '') +
            '</div>' +
            (ota.message ? ('<div class="panel-sub" style="margin-top:3px;color:' + (ota.status === 'ERROR' ? 'var(--err-text)' : 'var(--text-muted)') + '">' + esc(ota.message) + '</div>') : '') +
          '</div>' +
          '<details class="adv-fold" style="margin-top:7px">' +
            '<summary>GitHub Token (tùy chọn cho Repo Private / 5.000 lượt dò/giờ)</summary>' +
            '<div style="display:flex;gap:6px;margin-top:6px">' +
              '<input id="uxOtaGhTokenInp" type="password" class="input mono" style="min-height:30px;font-size:0.75rem" placeholder="' + (ota.hasGithubToken ? 'Đã lưu GitHub Token — nhập mới nếu muốn đổi' : 'ghp_... (để trống nếu dùng Repo Public)') + '">' +
              '<button type="button" class="btn btn-sm btn-secondary" id="btnUxOtaSaveGhToken">Lưu Token</button>' +
            '</div>' +
          '</details>' +
          '<div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:9px">' +
            '<button type="button" class="btn btn-sm btn-primary" id="btnUxOtaCheckInstallNow">Kiểm tra &amp; Cập nhật ngay</button>' +
            '<button type="button" class="btn btn-sm btn-secondary" id="btnUxOtaSyncAllThree">Đồng bộ cả Server + TV Box</button>' +
            (ota.hasRollbackBackup
              ? ('<button type="button" class="btn btn-sm btn-outline" id="btnUxOtaRollback" style="color:var(--err-text);border-color:var(--err-border)">Quay về bản trước' + (ota.rollbackVersion ? (' (v' + esc(ota.rollbackVersion) + ')') : '') + '</button>')
              : '') +
          '</div>' +
        '</div>' +

        // THẺ 5: CƠ SỞ DỮ LIỆU CHÍNH THỨC MONGODB (12 COLLECTIONS CHUẨN HÓA + AUTO-MONGOD / ATLAS CLOUD)
        '<div id="uxSrvCardMongo" class="panel ux-srv-span-2">' +
          '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:8px;flex-wrap:wrap">' +
            '<div>' +
              '<h3 class="panel-title">5. Cơ sở dữ liệu MongoDB (12 Collections chuẩn hóa 24/7)</h3>' +
              '<div class="panel-sub">Lưu trữ chính thức trên MongoDB (Local mongod hoặc MongoDB Atlas Cloud) + tự giữ bản sao dự phòng JSON cục bộ chống mất dữ liệu.</div>' +
            '</div>' +
            '<div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap">' +
              '<span class="tag ' + (mg.connected ? 'tag-ok' : (mg.lastError ? 'tag-warn' : 'tag-info')) + '">' +
                (mg.connected
                  ? ('Đã kết nối MongoDB' + (mg.mongoVersion ? (' v' + esc(mg.mongoVersion)) : '') + ' · ' + esc(String(mg.pingMs || 1)) + 'ms')
                  : (mg.enabled ? 'Chưa kết nối (Đang chạy dự phòng JSON)' : 'Đang tắt MongoDB')) +
              '</span>' +
              (mg.localMongodManaged ? '<span class="tag tag-info">Tự quản lý mongod nền</span>' : '') +
            '</div>' +
          '</div>' +

          '<div class="ux-dev-pane-grid" style="margin-bottom:8px">' +
            '<div class="ux-srv-url-list">' +
              '<div class="ux-srv-url-row" style="grid-template-columns:92px minmax(0,1fr)">' +
                '<span>MongoDB URI</span>' +
                '<input id="uxMongoUriInput" type="text" class="input mono" style="min-height:31px;padding:3px 8px;font-size:0.76rem" value="' + esc(mg.editableUri || '') + '" placeholder="' + esc(mg.hasCredentialsInUri ? (mg.maskedUri + ' (nhập mới nếu muốn thay)') : 'mongodb://127.0.0.1:27017/cmis hoặc mongodb+srv://...') + '">' +
              '</div>' +
              '<div class="ux-srv-url-row" style="grid-template-columns:92px minmax(0,1fr) auto">' +
                '<span>Tên Database</span>' +
                '<input id="uxMongoDbInput" type="text" class="input mono" style="min-height:31px;padding:3px 8px;font-size:0.76rem" value="' + esc(mg.dbName || 'cmis') + '" placeholder="cmis">' +
                '<label style="display:inline-flex;align-items:center;gap:5px;font-size:0.76rem;cursor:pointer;padding:0 4px"><input id="uxMongoEnabledChk" type="checkbox"' + (mg.enabled !== false ? ' checked' : '') + '> Bật 24/7</label>' +
              '</div>' +
              '<div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:4px">' +
                '<button type="button" class="btn btn-sm btn-secondary" id="btnUxMongoPing">Kiểm tra kết nối</button>' +
                '<button type="button" class="btn btn-sm btn-primary" id="btnUxMongoConnect">Lưu &amp; Kết nối MongoDB</button>' +
                '<button type="button" class="btn btn-sm btn-outline" id="btnUxMongoSyncNow">Đồng bộ toàn bộ ngay</button>' +
                '<button type="button" class="btn btn-sm btn-outline" id="btnUxMongoImportLegacy">Gộp dữ liệu JSON &amp; Sao lưu cũ</button>' +
              '</div>' +
            '</div>' +

            '<div class="ux-srv-ota-meta">' +
              '<div style="margin-bottom:5px">Trạng thái: <b>' + (mg.connected ? ('Hoạt động (' + esc(mg.maskedUri || 'mongodb://127.0.0.1:27017/cmis') + ')') : esc(mg.lastError || 'Chưa kết nối')) + '</b>' +
                (mg.lastSyncedText ? (' · Đồng bộ lúc <span class="mono">' + esc(mg.lastSyncedText) + '</span>') : '') +
              '</div>' +
              '<div style="display:flex;gap:5px;flex-wrap:wrap">' +
                ['devices', 'users', 'zones', 'provinces', 'wards', 'schools', 'branches', 'sessions', 'commands', 'audit_logs', 'system_events', 'system_meta'].map(function (col) {
                  const cnt = (mg.collections && mg.collections[col] != null) ? mg.collections[col] : 0;
                  return '<span class="tag mono" style="font-size:0.7rem">' + esc(col) + ': ' + num(cnt) + '</span>';
                }).join('') +
              '</div>' +
            '</div>' +
          '</div>' +
        '</div>' +
      '</div>';

    // Gắn sự kiện nhảy nhanh tới thẻ cài đặt & điều khiển trực tiếp
    mount.querySelectorAll('[data-srv-jump]').forEach(function (btn) {
      btn.onclick = function () {
        const targetId = btn.getAttribute('data-srv-jump');
        const targetEl = document.getElementById(targetId);
        if (targetEl) {
          if (targetEl.tagName === 'DETAILS') targetEl.open = true;
          if (typeof targetEl.scrollIntoView === 'function') {
            targetEl.scrollIntoView({ behavior: 'smooth', block: 'start' });
          }
        }
      };
    });

    mount.querySelectorAll('[data-ux-copy]').forEach(function (btn) {
      btn.onclick = function () { copyTextSafe(btn.getAttribute('data-ux-copy'), 'địa chỉ'); };
    });

    const btnAuto = document.getElementById('btnUxSrvToggleAutostart');
    if (btnAuto) {
      btnAuto.onclick = async function () {
        if (as.enabled) {
          const ok = await core.openDangerConfirmModal({
            title: 'Tắt chế độ Tự khởi động Server 24/7 cùng máy tính',
            targetLabel: as.platformLabel || 'Dịch vụ tự khởi động hệ điều hành',
            consequences: ['Khi máy tính mất điện bật lại hoặc khởi động lại hệ điều hành, Server sẽ KHÔNG tự bật ngầm cho đến khi mở lại.'],
            confirmLabel: 'Tắt tự khởi động'
          });
          if (!ok) return;
        }
        const res = await core.api('POST', '/api/admin/autostart', { action: as.enabled ? 'uninstall' : 'install' });
        if (res && res.ok) {
          core.toast(res.message || 'Đã cập nhật cấu hình tự khởi động 24/7.');
          await core.refreshOverview();
          renderServerVisualCockpit(true);
        }
      };
    }

    const btnChkOta = document.getElementById('btnUxSrvCheckOtaNow');
    const expSrvCsvBtn = document.getElementById('btnUxSrvExportFleetCsv');
    if (expSrvCsvBtn) {
      expSrvCsvBtn.onclick = function () {
        if (UX.triggerFleetCsvExport) UX.triggerFleetCsvExport();
      };
    }
    if (btnChkOta) {
      btnChkOta.onclick = async function () {
        btnChkOta.disabled = true;
        btnChkOta.textContent = 'Đang kiểm tra...';
        const res = await core.api('POST', '/api/admin/server-ota', { action: 'check', autoApply: false });
        btnChkOta.disabled = false;
        btnChkOta.textContent = 'Kiểm tra bản mới';
        if (res) {
          core.toast(res.message || 'Đã kiểm tra kênh server-stable.');
          await core.refreshOverview();
          renderServerVisualCockpit(true);
        }
      };
    }

    const btnAppOta = document.getElementById('btnUxSrvApplyOtaNow');
    if (btnAppOta) {
      btnAppOta.onclick = async function () {
        const res = await core.api('POST', '/api/admin/server-ota', { action: 'install' });
        if (res) core.toast(res.message || 'Đang áp dụng bản cập nhật...');
      };
    }

    const chkOtaAuto = document.getElementById('uxOtaAutoToggle');
    if (chkOtaAuto) {
      chkOtaAuto.onchange = async function () {
        const res = await core.api('POST', '/api/admin/server-ota', {
          action: 'settings',
          autoUpdateServerFromGithub: Boolean(chkOtaAuto.checked)
        });
        if (res) {
          core.toast(res.message || 'Đã lưu chế độ tự cập nhật Server Tổng.');
          await core.refreshOverview();
          renderServerVisualCockpit(true);
        }
      };
    }

    const btnOtaSaveCh = document.getElementById('btnUxOtaSaveChannel');
    if (btnOtaSaveCh) {
      btnOtaSaveCh.onclick = async function () {
        const sel = document.getElementById('uxOtaBranchSelect');
        const repoInp = document.getElementById('uxOtaRepoInput');
        const intSel = document.getElementById('uxOtaIntervalSelect');
        const br = (sel && sel.value) ? sel.value : 'server-stable';
        const repoVal = (repoInp && repoInp.value) ? repoInp.value.trim() : 'danhhoa20005/cardreader';
        const minsVal = (intSel && intSel.value) ? Number(intSel.value) : 3;
        const res = await core.api('POST', '/api/admin/server-ota', {
          action: 'settings',
          autoUpdateServerFromGithub: Boolean((document.getElementById('uxOtaAutoToggle') || {}).checked),
          serverGithubRepo: repoVal,
          serverGithubBranch: br,
          serverOtaIntervalMinutes: minsVal
        });
        if (res) {
          core.toast(res.message || ('Đã lưu nguồn GitHub ' + repoVal + ' @ ' + br + '.'));
          await core.refreshOverview();
          renderServerVisualCockpit(true);
        }
      };
    }

    const btnOtaSaveTok = document.getElementById('btnUxOtaSaveGhToken');
    if (btnOtaSaveTok) {
      btnOtaSaveTok.onclick = async function () {
        const tokVal = ((document.getElementById('uxOtaGhTokenInp') || {}).value || '').trim();
        const res = await core.api('POST', '/api/admin/server-ota', {
          action: 'settings',
          serverGithubToken: tokVal,
          clearGithubToken: tokVal === ''
        });
        if (res) {
          core.toast(tokVal ? 'Đã mã hóa & lưu GitHub Token trên Server!' : 'Đã xóa GitHub Token (dùng chế độ Repo Public).');
          await core.refreshOverview();
          renderServerVisualCockpit(true);
        }
      };
    }

    const btnOtaCheckInstall = document.getElementById('btnUxOtaCheckInstallNow');
    if (btnOtaCheckInstall) {
      btnOtaCheckInstall.onclick = async function () {
        btnOtaCheckInstall.disabled = true;
        btnOtaCheckInstall.textContent = 'Đang dò & cập nhật...';
        const res = await core.api('POST', '/api/admin/server-ota', { action: 'install' });
        btnOtaCheckInstall.disabled = false;
        btnOtaCheckInstall.textContent = 'Kiểm tra & Cập nhật ngay';
        if (res) {
          core.toast(res.message || 'Đã kiểm tra & đồng bộ bản mới nhất từ GitHub.');
          if (!res.updated) {
            await core.refreshOverview();
            renderServerVisualCockpit(true);
          }
        }
      };
    }

    const btnOtaSyncAll = document.getElementById('btnUxOtaSyncAllThree');
    if (btnOtaSyncAll) {
      btnOtaSyncAll.onclick = async function () {
        btnOtaSyncAll.disabled = true;
        const res = await core.api('POST', '/api/admin/server-ota', { action: 'sync_all_three' });
        btnOtaSyncAll.disabled = false;
        if (res) {
          core.toast(res.message || 'Đã kích hoạt đồng bộ OTA cho cả Server Tổng & toàn bộ TV Box.');
          await core.refreshOverview();
          renderServerVisualCockpit(true);
        }
      };
    }

    const btnOtaRollback = document.getElementById('btnUxOtaRollback');
    if (btnOtaRollback) {
      btnOtaRollback.onclick = async function () {
        const ok = await core.openDangerConfirmModal({
          title: 'Khôi phục Server Tổng về phiên bản trước (.bak)',
          targetLabel: 'Bản sao lưu Server ổn định ' + (ota.rollbackVersion ? ('v' + ota.rollbackVersion) : '.bak'),
          consequences: [
            'Hệ thống sẽ tự tạo snapshot dữ liệu pre-rollback, khôi phục file Server về bản .bak trước đó và khởi động nóng trong 0.5 giây.',
            'Toàn bộ cơ sở dữ liệu Trường, Phân hiệu, Vùng và TV Box được giữ nguyên 100%.'
          ],
          confirmLabel: 'Khôi phục & Khởi động nóng'
        });
        if (!ok) return;
        btnOtaRollback.disabled = true;
        const res = await core.api('POST', '/api/admin/server-ota', { action: 'rollback' });
        btnOtaRollback.disabled = false;
        if (res) core.toast(res.message || 'Đang khôi phục Server về bản trước...');
      };
    }

    const btnMgPing = document.getElementById('btnUxMongoPing');
    if (btnMgPing) {
      btnMgPing.onclick = async function () {
        btnMgPing.disabled = true;
        const uVal = ((document.getElementById('uxMongoUriInput') || {}).value || '').trim();
        const dVal = ((document.getElementById('uxMongoDbInput') || {}).value || '').trim() || 'cmis';
        const res = await core.api('POST', '/api/admin/mongodb', { action: 'ping', uri: uVal, dbName: dVal });
        btnMgPing.disabled = false;
        if (res) core.toast(res.message || 'Đã kiểm tra kết nối MongoDB.', !res.ok);
      };
    }

    const btnMgConn = document.getElementById('btnUxMongoConnect');
    if (btnMgConn) {
      btnMgConn.onclick = async function () {
        btnMgConn.disabled = true;
        const uVal = ((document.getElementById('uxMongoUriInput') || {}).value || '').trim();
        const dVal = ((document.getElementById('uxMongoDbInput') || {}).value || '').trim() || 'cmis';
        const enVal = Boolean((document.getElementById('uxMongoEnabledChk') || {}).checked);
        const res = await core.api('POST', '/api/admin/mongodb', {
          action: 'connect',
          enabled: enVal,
          uri: uVal,
          dbName: dVal
        });
        btnMgConn.disabled = false;
        if (res) {
          core.toast(res.message || 'Đã cập nhật cấu hình MongoDB.', !res.ok);
          await core.refreshOverview();
          renderServerVisualCockpit(true);
        }
      };
    }

    const btnMgSync = document.getElementById('btnUxMongoSyncNow');
    if (btnMgSync) {
      btnMgSync.onclick = async function () {
        btnMgSync.disabled = true;
        const res = await core.api('POST', '/api/admin/mongodb', { action: 'sync_now' });
        btnMgSync.disabled = false;
        if (res) {
          core.toast(res.message || 'Đã đồng bộ dữ liệu lên MongoDB.', !res.ok);
          await core.refreshOverview();
          renderServerVisualCockpit(true);
        }
      };
    }

    const btnMgImp = document.getElementById('btnUxMongoImportLegacy');
    if (btnMgImp) {
      btnMgImp.onclick = async function () {
        btnMgImp.disabled = true;
        const res = await core.api('POST', '/api/admin/mongodb', { action: 'import_legacy' });
        btnMgImp.disabled = false;
        if (res) {
          core.toast(res.message || 'Đã gộp toàn bộ dữ liệu cũ vào MongoDB.', !res.ok);
          await core.refreshOverview();
          renderServerVisualCockpit(true);
        }
      };
    }

    const btnTunBin = document.getElementById('btnUxTunInstallBin');
    if (btnTunBin) {
      btnTunBin.onclick = async function () {
        btnTunBin.disabled = true;
        const res = await core.api('POST', '/api/admin/tunnel', { action: 'install_binary' });
        btnTunBin.disabled = false;
        if (res) { core.toast(res.message || 'Đã cài đặt Cloudflared.'); await core.refreshOverview(); renderServerVisualCockpit(true); }
      };
    }

    const btnTunTok = document.getElementById('btnUxTunStartToken');
    if (btnTunTok) {
      btnTunTok.onclick = async function () {
        const res = await core.api('POST', '/api/admin/tunnel', { action: 'start' });
        if (res) { core.toast(res.message || 'Đang kết nối Tên miền...'); await core.refreshOverview(); renderServerVisualCockpit(true); }
      };
    }

    const btnTunQuick = document.getElementById('btnUxTunStartQuick');
    if (btnTunQuick) {
      btnTunQuick.onclick = async function () {
        const res = await core.api('POST', '/api/admin/tunnel', { action: 'quick' });
        if (res) { core.toast(res.message || 'Đang khởi tạo link từ xa nhanh...'); await core.refreshOverview(); renderServerVisualCockpit(true); }
      };
    }

    const btnTunStop = document.getElementById('btnUxTunStop');
    if (btnTunStop) {
      btnTunStop.onclick = async function () {
        const ok = await core.openDangerConfirmModal({
          title: 'Tạm dừng kết nối Cloudflare Tunnel ra Internet',
          targetLabel: pubUrl,
          consequences: ['Các TV Box ở khác mạng LAN (ngoài Internet/4G) và quản trị từ xa qua tên miền sẽ tạm dừng kết nối cho đến khi bật lại.'],
          confirmLabel: 'Tạm dừng Tunnel'
        });
        if (!ok) return;
        const res = await core.api('POST', '/api/admin/tunnel', { action: 'stop' });
        if (res) { core.toast(res.message || 'Đã tạm dừng Tunnel.'); await core.refreshOverview(); renderServerVisualCockpit(true); }
      };
    }

    const btnTunSave = document.getElementById('btnUxTunSaveToken');
    if (btnTunSave) {
      btnTunSave.onclick = async function () {
        const tok = ((document.getElementById('uxSrvCfTokenInp') || {}).value || '').trim();
        if (!tok) { core.toast('Hãy dán Cloudflare Tunnel Token trước khi lưu.', true); return; }
        const res = await core.api('POST', '/api/admin/tunnel', { action: 'start', token: tok });
        if (res && res.ok) {
          core.toast(res.message || 'Đã lưu Token và bật kết nối Tên miền!');
          await core.refreshOverview();
          renderServerVisualCockpit(true);
        }
      };
    }

    const btnSaveSch = document.getElementById('btnUxSaveSchedules');
    if (btnSaveSch) {
      btnSaveSch.onclick = async function () {
        const res = await core.api('POST', '/api/admin/schedules', {
          action: 'save',
          morningSyncEnabled: Boolean((document.getElementById('uxSchMorningChk') || {}).checked),
          morningSyncTime: (document.getElementById('uxSchMorningTime') || {}).value || '05:45',
          nightlyOtaEnabled: Boolean((document.getElementById('uxSchNightOtaChk') || {}).checked),
          nightlyOtaTime: (document.getElementById('uxSchNightOtaTime') || {}).value || '02:30',
          dailyReportEnabled: Boolean((document.getElementById('uxSchReportChk') || {}).checked),
          dailyReportTime: (document.getElementById('uxSchReportTime') || {}).value || '18:00'
        });
        if (res && res.ok) {
          core.toast(res.message || 'Đã lưu lịch trình tự động 24/7!');
          await core.refreshOverview();
        }
      };
    }

    mount.querySelectorAll('[data-ux-run-job]').forEach(function (btn) {
      btn.onclick = async function () {
        const jobId = btn.getAttribute('data-ux-run-job');
        btn.disabled = true;
        const res = await core.api('POST', '/api/admin/schedules', { action: 'run_now', jobId: jobId });
        btn.disabled = false;
        if (res) { core.toast(res.message || 'Đã thực thi tác vụ lập lịch.'); await core.refreshOverview(); renderServerVisualCockpit(true); }
      };
    });

    const btnSnap = document.getElementById('btnUxCreateLocalSnap');
    if (btnSnap) {
      btnSnap.onclick = async function () {
        btnSnap.disabled = true;
        const res = await core.api('POST', '/api/admin/backups/create', {});
        btnSnap.disabled = false;
        if (res && res.ok) {
          core.toast(res.message || 'Đã tạo bản sao lưu trực tiếp trên ổ cứng Server!');
          await core.refreshOverview();
          renderServerVisualCockpit(true);
        }
      };
    }

    mount.querySelectorAll('[data-ux-bk-dl]').forEach(function (btn) {
      btn.onclick = async function () {
        const name = btn.getAttribute('data-ux-bk-dl');
        try {
          const headers = {};
          if (core.state.token) headers.Authorization = 'Bearer ' + core.state.token;
          const resp = await fetch('/api/admin/backups/download?name=' + encodeURIComponent(name), { credentials: 'same-origin', headers: headers });
          if (!resp.ok) throw new Error('HTTP ' + resp.status);
          const blob = await resp.blob();
          const url = URL.createObjectURL(blob);
          const a = document.createElement('a');
          a.href = url;
          a.download = name;
          document.body.appendChild(a);
          a.click();
          setTimeout(function () { URL.revokeObjectURL(url); a.remove(); }, 400);
          core.toast('Đã tải bản sao lưu ' + name);
        } catch (e) {
          core.toast('Không tải được bản sao lưu: ' + (e && e.message ? e.message : 'lỗi mạng'), true);
        }
      };
    });

    mount.querySelectorAll('[data-ux-bk-restore]').forEach(function (btn) {
      btn.onclick = async function () {
        const name = btn.getAttribute('data-ux-bk-restore');
        const ok = await core.openDangerConfirmModal({
          title: 'Khôi phục dữ liệu từ bản sao lưu "' + name + '"',
          targetLabel: name,
          consequences: [
            'Hệ thống sẽ tự động chụp 1 bản sao lưu an toàn trạng thái hiện tại (pre-restore) trước khi khôi phục.',
            'Dữ liệu đơn vị, khu vực và cấu hình thiết bị từ bản sao lưu sẽ được gộp an toàn vào Server.'
          ],
          checks: ['Tôi xác nhận khôi phục bản sao lưu "' + name + '" này.'],
          confirmLabel: 'Khôi phục an toàn'
        });
        if (!ok) return;
        const res = await core.api('POST', '/api/admin/backups/restore-local', { name: name, mode: 'merge' });
        if (res && res.ok) {
          core.toast(res.message || ('Đã khôi phục bản sao lưu ' + name));
          await core.refreshOverview();
          renderServerVisualCockpit(true);
        }
      };
    });
  }

  UX.modules.settings = {
    init: function (c) {
      core = c;
      ensureSettingsHeaderDom();
      syncSettingsTabsVisibility();
    },
    onRenderAll: function () {
      syncOverviewServerBar();
      renderServerVisualCockpit(false);
    },
    syncTabsVisibility: syncSettingsTabsVisibility,
    activate: activateSettings
  };
})();
