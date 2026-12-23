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

  // ==================== PILLAR 5: CẢNH BÁO & LỊCH SỬ ====================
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
        '</div>' +
      '</div>';

    alertsSec.parentNode.insertBefore(hdr, alertsSec);
    hdr.querySelectorAll('[data-alerts-sub]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        activateAlerts(btn.getAttribute('data-alerts-sub'));
      });
    });
  }

  function activateAlerts(subTab) {
    if (!core) return;
    ensureAlertsHeaderDom();
    const t = subTab === 'commands' ? 'commands' : 'diagnostics';
    UX.alertsSubTab = t;

    const hdr = document.getElementById('uxAlertsHeader');
    const alSec = document.getElementById('main-tab-alerts');
    const cmdSec = document.getElementById('main-tab-commands');
    if (hdr) hdr.hidden = false;
    hdr.querySelectorAll('[data-alerts-sub]').forEach(function (b) {
      b.classList.toggle('is-active', b.getAttribute('data-alerts-sub') === t);
    });

    if (t === 'commands') {
      if (alSec) alSec.hidden = true;
      if (cmdSec) cmdSec.hidden = false;
      core.state.mainTab = 'commands';
      core.renderCmisCommandsTab(true);
    } else {
      if (cmdSec) cmdSec.hidden = true;
      if (alSec) alSec.hidden = false;
      core.state.mainTab = 'alerts';
      core.renderCmisAlertsTab(true);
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
      const alCnt = (core.state.overview.activeAlerts || []).filter(function (a) { return !a.ack; }).length;
      const p = document.getElementById('uxAlertsSubCount');
      if (p) {
        p.hidden = alCnt === 0;
        p.textContent = String(alCnt);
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
    const roleLabel = u.role === 'admin' ? 'Quản trị viên (Admin)' : (u.role === 'operator' ? 'Kỹ thuật vận hành (Operator)' : 'Chỉ xem (Viewer)');
    const scopeTxt = (Array.isArray(u.provinceIds) && u.provinceIds.length > 0) ? (u.provinceIds.length + ' Tỉnh/Thành được phân công') : 'Toàn quốc';

    mount.innerHTML = '<div class="ux-state-box">Đang tải thông tin tài khoản và bảo mật cá nhân...</div>';
    const data = await core.api('GET', '/api/auth/security-self');
    const sec = (data && data.ok) ? data : { totpEnabled: false, recoveryLeft: 0, sessions: [] };

    const curThemeMode = (UX.modules.guide && UX.modules.guide.getThemeMode) ? UX.modules.guide.getThemeMode() : 'auto';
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
          '<div class="panel">' +
            '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:8px">' +
              '<h2 class="panel-title">Giao diện Sáng / Tối &amp; Quy ước màu các bước</h2>' +
            '</div>' +
            '<p class="panel-sub" style="margin:0 0 10px">Chọn chế độ màu phù hợp phòng trực 24/7 hoặc văn phòng ban ngày. Hệ màu đạt chuẩn tương phản WCAG 2.2 AA trên cả 2 nền.</p>' +
            '<div class="ux-theme-switcher" role="group" aria-label="Chọn giao diện hiển thị">' +
              '<button type="button" class="ux-theme-opt' + (curThemeMode === 'light' ? ' is-active' : '') + '" data-ux-theme-choice="light">Giao diện Sáng</button>' +
              '<button type="button" class="ux-theme-opt' + (curThemeMode === 'dark' ? ' is-active' : '') + '" data-ux-theme-choice="dark">Giao diện Tối</button>' +
              '<button type="button" class="ux-theme-opt' + (curThemeMode === 'auto' ? ' is-active' : '') + '" data-ux-theme-choice="auto">Theo hệ điều hành</button>' +
            '</div>' +
            '<div class="ux-step-legend">' +
              '<span class="ux-step-legend-pill is-done">Đã xong (Xanh lá dịu)</span>' +
              '<span class="ux-step-legend-pill is-next">Bước làm ngay (Xanh dương)</span>' +
              '<span class="ux-step-legend-pill is-pending">Bước chờ (Trung tính)</span>' +
              '<span class="ux-step-legend-pill is-danger">Cảnh báo / Nguy hiểm (Đỏ)</span>' +
            '</div>' +
          '</div>' +

          '<div class="panel">' +
            '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:8px">' +
              '<h2 class="panel-title">Xác thực 2 lớp (2FA) &amp; Phiên đăng nhập của tôi</h2>' +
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
    } else if (target === 'users') {
      core.state.mainTab = 'users';
      core.renderCmisUsersTab(true);
    } else if (target === 'security') {
      core.state.mainTab = 'security';
      core.renderCmisSecurityCenterTab(true);
    }
  }

  UX.modules.settings = {
    init: function (c) {
      core = c;
      ensureSettingsHeaderDom();
      syncSettingsTabsVisibility();
    },
    syncTabsVisibility: syncSettingsTabsVisibility,
    activate: activateSettings
  };
})();
