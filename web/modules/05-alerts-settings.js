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
        (filtered.length === 0
          ? '<div class="ux-state-box">Không có dòng nhật ký nào khớp bộ lọc hiện tại.</div>'
          : ('<div style="overflow-x:auto;max-height:560px;overflow-y:auto"><table class="cmis-tbl"><thead><tr><th>Thời gian</th><th>Mức độ</th><th>Nguồn</th><th>Sự kiện / Hành động</th><th>Thực hiện</th><th style="text-align:right">Liên kết</th></tr></thead><tbody>' +
              filtered.slice(0, 150).map(function (r) {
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

  function activateAlerts(subTab) {
    if (!core) return;
    ensureAlertsHeaderDom();
    const t = (subTab === 'commands' || subTab === 'events') ? subTab : 'diagnostics';
    UX.alertsSubTab = t;

    const hdr = document.getElementById('uxAlertsHeader');
    const alSec = document.getElementById('main-tab-alerts');
    const cmdSec = document.getElementById('main-tab-commands');
    const evPane = document.getElementById('uxSystemEventsPane');
    if (hdr) hdr.hidden = false;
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
      core.renderCmisAlertsTab(true);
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
    const ov = core.state.overview || {};
    const canOp = core.canUserMinRole('operator');
    const items = (ov.cmisDiagnostics && Array.isArray(ov.cmisDiagnostics.items)) ? ov.cmisDiagnostics.items : [];
    const infoIds = items.filter(function (x) { return !x.acked && x.level === 'info'; }).map(function (x) { return x.id; });
    const sig = [canOp, items.length, infoIds.length].join('|');
    if (bar._sig === sig) return;
    bar._sig = sig;

    bar.innerHTML =
      '<div style="min-width:0;flex:1 1 280px">' +
        '<b style="font-size:0.85rem">Trung tâm Phản ứng &amp; Tự khắc phục sự cố từ xa</b>' +
        '<div class="panel-sub" style="font-size:0.75rem">Tự động mở Trợ năng, kích hoạt lại trực 24/7, kết nối lại máy quét LAN và đẩy bù dữ liệu trên toàn bộ TV Box trực tuyến.</div>' +
      '</div>' +
      '<div style="display:flex;gap:6px;flex-wrap:wrap">' +
        (canOp ? '<button type="button" class="btn btn-sm btn-primary" id="btnUxAlAutoHeal">Tự khắc phục sự cố từ xa</button>' : '') +
        (canOp && infoIds.length > 0 ? '<button type="button" class="btn btn-sm btn-secondary" id="btnUxAlAckInfo">Xác nhận nhanh log thông tin (' + core.fmtNumVi(infoIds.length) + ')</button>' : '') +
        '<button type="button" class="btn btn-sm btn-outline" id="btnUxAlExportInventory">Xuất kiểm kê (.csv)</button>' +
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
        const r = await core.api('POST', '/api/diagnostics/ack-bulk', { ids: infoIds });
        ackBtn.disabled = false;
        if (r) {
          core.toast(r.message || 'Đã xác nhận các mục thông tin.');
          await core.refreshOverview();
          bar._sig = '';
          ensureAlertsAutoHealBar();
          core.renderCmisAlertsTab(true);
        }
      };
    }
    const expBtn = document.getElementById('btnUxAlExportInventory');
    if (expBtn) {
      expBtn.onclick = function () {
        if (UX.triggerFleetCsvExport) UX.triggerFleetCsvExport();
      };
    }
  }

  UX.modules.alerts = {
    init: function (c) {
      core = c;
      ensureAlertsHeaderDom();
    },
    activate: activateAlerts,
    onRenderAll: function () {
      if (!core || !core.state.overview) return;
      const ov = core.state.overview;
      const diagCnt = Number(ov.cmisDiagCount != null
        ? ov.cmisDiagCount
        : (((ov.cmisDiagnostics && ov.cmisDiagnostics.items) || []).filter(function (x) { return !x.acked; }).length));
      const legacyCnt = (ov.activeAlerts || ov.cmisAlerts || []).filter(function (a) { return !a.ack; }).length;
      const alCnt = Math.max(diagCnt || 0, legacyCnt || 0);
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
        else if (UX.alertsSubTab === 'diagnostics') ensureAlertsAutoHealBar();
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

    if (hdr) hdr.hidden = false;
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
          '<span class="tag tag-ok">Máy chủ v' + esc(ov.serverVersion || '5.6.0') + ' · ' + esc(fmtUptimeVi(sh.uptimeSeconds || ov.uptimeSeconds || 0)) + '</span>' +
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
                '<span class="tag tag-ok">Đang chạy v' + esc(ov.serverVersion || '5.6.0') + '</span>' +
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
