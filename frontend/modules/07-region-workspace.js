/* ============================================================================
 * MODULE 7: KHU VỰC & ĐƠN VỊ (REGION WORKSPACE)
 * - Pillar 3 gồm 3 phân mục: [1. Vùng quản lý] | [2. Cây đơn vị] | [3. Báo cáo khu vực]
 * - Vùng quản lý: danh sách bên trái + chi tiết bên phải (KPI, địa bàn, phân hiệu, người phụ trách)
 * - Tạo / Sửa Vùng: Tỉnh trọn vẹn + Xã/Phường riêng lẻ, chống chồng chéo, xem trước tác động
 * - Phạm vi tài khoản nhiều cấp: Vùng · Tỉnh · Xã/Phường · Trường · Phân hiệu
 * - Bộ lọc Vùng cho mục Thiết bị + dải tóm tắt Vùng trên Tổng quan
 * ============================================================================ */
(function () {
  'use strict';
  const UX = window.__CMIS_UX__;
  if (!UX) return;

  let core = null;
  const R = {
    selectedZoneId: '',
    zoneQuery: '',
    report: null,
    reportLoading: false,
    reportSort: 'online_asc',
    expandedReportZones: {},
    catalog: null,
    catalogLoading: null,
    usersCache: null
  };
  const UNZONED_ID = '__unzoned__';
  const PALETTE = [
    ['#2563eb', 'Xanh dương'], ['#0891b2', 'Xanh ngọc'], ['#7c3aed', 'Tím'], ['#db2777', 'Hồng'],
    ['#ea580c', 'Cam'], ['#ca8a04', 'Vàng đất'], ['#16a34a', 'Xanh lá'], ['#475569', 'Xám đá']
  ];

  // ==================== DỮ LIỆU DÙNG CHUNG ====================
  function getUnits() {
    return (core && core.state.overview && core.state.overview.cmisUnits) || { zones: [], unzoned: { stats: {} }, provinces: [], wards: [], schools: [], branches: [], total: {} };
  }
  function getZones() { return getUnits().zones || []; }
  function getCurrentUser() { return (core && (core.state.currentUser || (core.state.overview && core.state.overview.currentUser))) || {}; }
  function isGlobalUser() {
    const u = getCurrentUser();
    const sc = u.scope || {};
    const keys = ['zoneIds', 'provinceIds', 'wardIds', 'schoolIds', 'branchIds'];
    const hasScope = keys.some(function (k) { return Array.isArray(sc[k]) && sc[k].length > 0; }) || (Array.isArray(u.provinceIds) && u.provinceIds.length > 0);
    return !hasScope;
  }
  function canManageZones() { return Boolean(core && core.canUserMinRole('admin') && isGlobalUser()); }
  function pct(on, tot) { return tot > 0 ? Math.round((on / tot) * 1000) / 10 : 0; }
  function esc(s) { return core.escHtml(s); }
  function num(n) { return core.fmtNumVi(n || 0); }
  function stripAcc(s) {
    return String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D').toLowerCase();
  }
  function statusTag(st) {
    const map = { ok: ['ok', 'Ổn định'], warn: ['warn', 'Có cảnh báo'], down: ['down', 'Có máy mất kết nối'], maint: ['maint', 'Bảo trì'], empty: ['maint', 'Chưa có Box'] };
    const m = map[st] || map.empty;
    return core.cmisStatusTag(m[0], m[1]);
  }
  function onlineBarHtml(on, tot) {
    const p = pct(on, tot);
    const cls = !tot ? 'is-empty' : (p >= 98 ? 'is-good' : (p >= 90 ? 'is-mid' : 'is-low'));
    return '<div class="ux-rg-bar ' + cls + '" title="' + p + '% trực tuyến"><span style="width:' + (tot ? p : 0) + '%"></span></div>';
  }

  function loadCatalog() {
    if (R.catalog) return Promise.resolve(R.catalog);
    if (R.catalogLoading) return R.catalogLoading;
    R.catalogLoading = core.api('GET', '/api/vn-catalog').then(function (r) {
      R.catalog = (r && Array.isArray(r.provinces)) ? r.provinces : [];
      R.catalogLoading = null;
      return R.catalog;
    }).catch(function () { R.catalogLoading = null; return []; });
    return R.catalogLoading;
  }
  function loadUsers(force) {
    if (R.usersCache && !force) return Promise.resolve(R.usersCache);
    return core.api('GET', '/api/users').then(function (r) {
      R.usersCache = (r && Array.isArray(r.users)) ? r.users : [];
      return R.usersCache;
    }).catch(function () { return []; });
  }

  // ==================== KHUNG PILLAR 3 (3 PHÂN MỤC) ====================
  function ensureUnitsHeader() {
    const unitsSec = document.getElementById('main-tab-units');
    if (!unitsSec || document.getElementById('uxUnitsHeader')) return;
    const hdr = document.createElement('div');
    hdr.id = 'uxUnitsHeader';
    hdr.className = 'ux-subbar';
    hdr.hidden = true;
    hdr.innerHTML =
      '<div class="ux-subbar-title">' +
        '<h1>Khu vực &amp; Đơn vị</h1>' +
        '<div class="ux-tabs" role="tablist" aria-label="Phân mục Khu vực & Đơn vị">' +
          '<button type="button" role="tab" class="ux-tab-btn is-active" data-units-sub="zones">1. Vùng quản lý</button>' +
          '<button type="button" role="tab" class="ux-tab-btn" data-units-sub="tree">2. Cây đơn vị</button>' +
          '<button type="button" role="tab" class="ux-tab-btn" data-units-sub="report">3. Báo cáo khu vực</button>' +
        '</div>' +
      '</div>' +
      '<div class="ux-units-hdr-right">' +
        '<span id="uxUnitsScopeNote" class="panel-sub" style="font-weight:600"></span>' +
        '<div id="uxUnitsHeaderActions" class="ux-units-hdr-btns">' +
          '<button type="button" class="btn btn-sm btn-primary" id="btnUxUnitsNewZone" hidden>+ Tạo Vùng</button>' +
          '<details class="ux-drop is-right">' +
            '<summary class="btn btn-sm btn-secondary">Tác vụ &amp; Báo cáo ▾</summary>' +
            '<div class="ux-drop-menu">' +
              '<button type="button" class="ux-drop-item" id="btnUxUnitsNewSchool" hidden>+ Tạo Trường mới</button>' +
              '<button type="button" class="ux-drop-item" id="btnUxUnitsManageTree">Mở Cây đơn vị 4 cấp</button>' +
              '<button type="button" class="ux-drop-item" id="btnUxUnitsAutoImport" hidden>Đồng bộ từ Nhóm Trường</button>' +
              '<div class="ux-drop-sep"></div>' +
              '<button type="button" class="ux-drop-item" id="btnUxUnitsExportCsv">Xuất báo cáo khu vực (.csv)</button>' +
            '</div>' +
          '</details>' +
        '</div>' +
      '</div>';
    unitsSec.parentNode.insertBefore(hdr, unitsSec);

    const zonesPane = document.createElement('section');
    zonesPane.id = 'uxZonesPane';
    zonesPane.hidden = true;
    const reportPane = document.createElement('section');
    reportPane.id = 'uxZoneReportPane';
    reportPane.hidden = true;
    unitsSec.parentNode.insertBefore(zonesPane, unitsSec);
    unitsSec.parentNode.insertBefore(reportPane, unitsSec);

    hdr.querySelectorAll('[data-units-sub]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        activate(btn.getAttribute('data-units-sub'));
      });
    });

    const btnNz = document.getElementById('btnUxUnitsNewZone');
    if (btnNz) btnNz.onclick = function () { openZoneModal(null); };
    const btnNs = document.getElementById('btnUxUnitsNewSchool');
    if (btnNs) {
      btnNs.onclick = function () {
        if (core && core.openCreateSchoolModal) core.openCreateSchoolModal();
        else activate('tree');
      };
    }
    const btnTree = document.getElementById('btnUxUnitsManageTree');
    if (btnTree) btnTree.onclick = function () { activate('tree'); };
    const btnAuto = document.getElementById('btnUxUnitsAutoImport');
    if (btnAuto) {
      btnAuto.onclick = async function () {
        btnAuto.disabled = true;
        const res = await core.api('POST', '/api/units/auto-import-groups', { autoAssign: true });
        btnAuto.disabled = false;
        if (res) {
          core.toast(res.message || 'Đã tự động đồng bộ Trường & Phân hiệu từ Nhóm Trường hiện có.');
          await core.refreshOverview();
          activate(UX.unitsSubView || 'tree');
        }
      };
    }
    const btnCsv = document.getElementById('btnUxUnitsExportCsv');
    if (btnCsv) btnCsv.onclick = function () { downloadReportCsv(); };
  }

  function syncUnitsHeaderActions() {
    if (!core) return;
    const isAdm = core.canUserMinRole('admin');
    const canOp = core.canUserMinRole('operator');
    const canZn = canManageZones();
    const btnNz = document.getElementById('btnUxUnitsNewZone');
    if (btnNz) btnNz.hidden = !canZn;
    const btnNs = document.getElementById('btnUxUnitsNewSchool');
    if (btnNs) btnNs.hidden = !canOp;
    const btnAuto = document.getElementById('btnUxUnitsAutoImport');
    if (btnAuto) btnAuto.hidden = !isAdm;
    const btnTree = document.getElementById('btnUxUnitsManageTree');
    if (btnTree) btnTree.hidden = UX.unitsSubView === 'tree';
  }

  function activate(sub) {
    if (!core) return;
    ensureUnitsHeader();
    const s = ['zones', 'tree', 'report'].includes(sub) ? sub : 'zones';
    UX.unitsSubView = s;
    syncUnitsHeaderActions();
    const hdr = document.getElementById('uxUnitsHeader');
    const zPane = document.getElementById('uxZonesPane');
    const rPane = document.getElementById('uxZoneReportPane');
    const tree = document.getElementById('main-tab-units');
    if (hdr) {
      hdr.hidden = false;
      hdr.querySelectorAll('[data-units-sub]').forEach(function (b) {
        const on = b.getAttribute('data-units-sub') === s;
        b.classList.toggle('is-active', on);
        b.setAttribute('aria-selected', on ? 'true' : 'false');
      });
    }
    const note = document.getElementById('uxUnitsScopeNote');
    if (note) {
      const u = getCurrentUser();
      note.textContent = 'Phạm vi của bạn: ' + (u.scopeSummary || 'Toàn quốc');
    }
    if (zPane) zPane.hidden = s !== 'zones';
    if (rPane) rPane.hidden = s !== 'report';
    if (tree) tree.hidden = s !== 'tree';
    core.state.mainTab = 'units';
    if (s === 'tree') {
      core.renderCmisUnitsTab();
    } else if (s === 'zones') {
      renderZonesPane();
    } else {
      renderReportPane(true);
    }
  }

  // ==================== 1. VÙNG QUẢN LÝ (MASTER-DETAIL) ====================
  function zoneCoverageText(z) {
    const parts = [];
    if (z.provinceIds && z.provinceIds.length) parts.push(z.provinceIds.length + ' tỉnh trọn vẹn');
    if (z.wardIds && z.wardIds.length) parts.push(z.wardIds.length + ' xã/phường riêng');
    return parts.join(' · ') || 'Chưa có địa bàn';
  }

  function renderZonesPane() {
    const mount = document.getElementById('uxZonesPane');
    if (!mount || !core) return;
    const zones = getZones();
    const U = getUnits();
    const unz = (U.unzoned && U.unzoned.stats) || {};
    const canManage = canManageZones();
    const q = stripAcc(R.zoneQuery);

    if (!zones.length) {
      mount.innerHTML =
        '<div class="panel ux-rg-empty">' +
          '<img src="/frontend/public/illustrations/unit-zone-province.svg" alt="Khởi tạo Vùng quản lý" class="cmis-illu is-sm" style="margin:0 auto 10px;display:block">' +
          '<h2 class="panel-title" style="font-size:1.08rem;margin-bottom:6px">Chưa có Vùng quản lý nào — Khởi tạo trong 10 giây</h2>' +
          '<p class="panel-sub" style="max-width:66ch;margin:0 auto 12px">Vùng quản lý giúp gom nhiều Tỉnh/Thành hoặc từng Xã/Phường thành một khu vực có tên riêng (VD: <b>Miền Bắc</b>, <b>Cụm Thanh Hóa 1</b>) để theo dõi số liệu, giao Kỹ thuật viên phụ trách và lọc nhanh Thiết bị / Giám sát theo khu vực.</p>' +
          '<div class="ux-rg-rules">' +
            '<div><b>Quy tắc 1:</b> Mỗi Tỉnh và mỗi Xã/Phường chỉ thuộc tối đa 1 Vùng.</div>' +
            '<div><b>Quy tắc 2:</b> Xã/Phường được gán riêng luôn ưu tiên hơn Tỉnh chứa nó.</div>' +
            '<div><b>Quy tắc 3:</b> Phân hiệu thuộc Vùng theo đúng Xã/Phường đặt phân hiệu — không nhân đôi số liệu.</div>' +
          '</div>' +
          '<div style="display:flex;gap:8px;justify-content:center;flex-wrap:wrap;margin-top:14px">' +
            (canManage ? '<button type="button" class="btn btn-primary btn-sm" id="btnRgCreateFirst">Tạo Vùng đầu tiên</button>' : '') +
            (canManage && (U.provinces || []).length > 0 ? '<button type="button" class="btn btn-secondary btn-sm" id="btnRgAutoGenProvinces">Tự tạo Vùng theo Tỉnh đang có (' + (U.provinces || []).length + ')</button>' : '') +
            '<button type="button" class="btn btn-outline btn-sm" id="btnRgGoTree">Mở Cây đơn vị</button>' +
          '</div>' +
          (unz.branches ? ('<p class="panel-sub" style="margin-top:12px">Hiện có <b>' + num(unz.branches) + '</b> phân hiệu · <b>' + num(unz.boxTotal) + '</b> TV Box chưa thuộc Vùng nào.</p>') : '') +
        '</div>';
      const cf = document.getElementById('btnRgCreateFirst');
      if (cf) cf.onclick = function () { openZoneModal(null); };
      const ag = document.getElementById('btnRgAutoGenProvinces');
      if (ag) {
        ag.onclick = async function () {
          const provs = (U.provinces || []).filter(function (p) { return p && p.id && p.name; });
          if (!provs.length) return;
          ag.disabled = true;
          let created = 0;
          const colors = ['#2563eb', '#0891b2', '#059669', '#7c3aed', '#d97706', '#dc2626'];
          for (let i = 0; i < provs.length; i++) {
            const p = provs[i];
            const res = await core.api('POST', '/api/zones', {
              name: 'Vùng ' + p.name,
              code: ('V' + (i + 1)),
              color: colors[i % colors.length],
              provinceIds: [p.id],
              wardIds: [],
              note: 'Khởi tạo tự động theo Tỉnh/Thành đang có Phân hiệu & TV Box'
            });
            if (res && res.ok) created++;
          }
          ag.disabled = false;
          if (created > 0) {
            core.toast('Đã tự động khởi tạo ' + created + ' Vùng quản lý theo Tỉnh/Thành!');
            await core.refreshOverview();
            renderZonesPane();
          }
        };
      }
      document.getElementById('btnRgGoTree').onclick = function () { activate('tree'); };
      return;
    }

    if (!R.selectedZoneId || (R.selectedZoneId !== UNZONED_ID && !zones.some(function (z) { return z.id === R.selectedZoneId; }))) {
      R.selectedZoneId = zones[0].id;
    }
    if (R.selectedZoneId === UNZONED_ID && !unz.branches) R.selectedZoneId = zones[0].id;

    const listHtml = zones
      .filter(function (z) { return !q || stripAcc(z.name + ' ' + (z.code || '') + ' ' + (z.provinceNames || []).join(' ')).includes(q); })
      .map(function (z) {
        const st = z.stats || {};
        const isSel = z.id === R.selectedZoneId;
        return '<button type="button" class="ux-rg-item' + (isSel ? ' is-selected' : '') + '" data-rg-zone="' + esc(z.id) + '" style="--zone-color:' + esc(z.color || '#2563eb') + '">' +
          '<div class="ux-rg-item-head">' +
            '<b>' + esc(z.name) + '</b>' +
            (z.code ? '<span class="tag mono">' + esc(z.code) + '</span>' : '') +
          '</div>' +
          '<span class="panel-sub">' + esc(zoneCoverageText(z)) + ' · ' + num(st.branches) + ' phân hiệu</span>' +
          '<div class="ux-rg-item-foot">' +
            onlineBarHtml(st.boxOn || 0, st.boxTotal || 0) +
            '<span class="mono">' + num(st.boxOn) + '/' + num(st.boxTotal) + '</span>' +
          '</div>' +
        '</button>';
      }).join('');

    const unzItemHtml = unz.branches
      ? ('<button type="button" class="ux-rg-item is-unzoned' + (R.selectedZoneId === UNZONED_ID ? ' is-selected' : '') + '" data-rg-zone="' + UNZONED_ID + '">' +
          '<div class="ux-rg-item-head"><b>Chưa thuộc Vùng nào</b><span class="tag tag-warn">Cần gán</span></div>' +
          '<span class="panel-sub">' + num(unz.branches) + ' phân hiệu · ' + num(unz.boxTotal) + ' TV Box</span>' +
        '</button>')
      : '';

    mount.innerHTML =
      '<div class="ux-rg-layout">' +
        '<aside class="panel ux-rg-list">' +
          '<div class="ux-rg-list-head">' +
            '<h2 class="panel-title">Vùng quản lý (' + zones.length + ')</h2>' +
            (canManage ? '<button type="button" class="btn btn-sm btn-primary" id="btnRgCreate">+ Tạo vùng</button>' : '') +
          '</div>' +
          '<input id="uxRgSearch" class="input" type="search" placeholder="Tìm tên vùng, mã, tỉnh..." value="' + esc(R.zoneQuery) + '">' +
          '<div class="ux-rg-items">' + (listHtml || '<div class="panel-sub" style="padding:10px">Không có vùng khớp từ khóa.</div>') + unzItemHtml + '</div>' +
        '</aside>' +
        '<div id="uxRgDetail" class="ux-rg-detail"></div>' +
      '</div>';

    const cBtn = document.getElementById('btnRgCreate');
    if (cBtn) cBtn.onclick = function () { openZoneModal(null); };
    const sInp = document.getElementById('uxRgSearch');
    if (sInp) {
      sInp.oninput = function () {
        R.zoneQuery = sInp.value || '';
        const pos = sInp.selectionStart;
        renderZonesPane();
        const again = document.getElementById('uxRgSearch');
        if (again) { again.focus(); try { again.setSelectionRange(pos, pos); } catch (_) {} }
      };
    }
    mount.querySelectorAll('[data-rg-zone]').forEach(function (btn) {
      btn.onclick = function () {
        R.selectedZoneId = btn.getAttribute('data-rg-zone');
        renderZonesPane();
      };
    });
    renderZoneDetail();
  }

  function branchesOfZone(zid) {
    return (getUnits().branches || []).filter(function (b) {
      return zid === UNZONED_ID ? !b.zoneId : b.zoneId === zid;
    });
  }

  function sumBranchStats(list) {
    const s = { branches: 0, boxTotal: 0, boxOn: 0, scanTotal: 0, scanOk: 0 };
    list.forEach(function (b) {
      const t = b.stats || {};
      s.branches += 1;
      s.boxTotal += t.boxTotal || 0;
      s.boxOn += t.boxOn || 0;
      s.scanTotal += t.scanTotal || 0;
      s.scanOk += t.scanOk || 0;
    });
    return s;
  }

  function renderZoneDetail() {
    const mount = document.getElementById('uxRgDetail');
    if (!mount) return;
    const zid = R.selectedZoneId;
    const isUnz = zid === UNZONED_ID;
    const z = isUnz ? null : getZones().find(function (x) { return x.id === zid; });
    if (!isUnz && !z) { mount.innerHTML = ''; return; }
    const canManage = canManageZones();
    const brs = branchesOfZone(zid);
    const st = isUnz ? ((getUnits().unzoned || {}).stats || {}) : (z.stats || {});
    const rank = { down: 0, warn: 1, maint: 2, ok: 3, empty: 4 };
    const sortedBrs = brs.slice().sort(function (a, b) {
      const ra = rank[(a.stats && a.stats.status) || 'empty'];
      const rb = rank[(b.stats && b.stats.status) || 'empty'];
      if (ra !== rb) return ra - rb;
      return String(a.schoolName + a.name).localeCompare(String(b.schoolName + b.name), 'vi');
    });

    // Bảng địa bàn: Tỉnh trọn vẹn + Xã/Phường riêng (thống kê theo phân hiệu thực tế trong Vùng)
    let coverageRows = '';
    if (!isUnz) {
      coverageRows += (z.provinceIds || []).map(function (pid, i) {
        const sub = sumBranchStats(brs.filter(function (b) { return b.provinceId === pid; }));
        return '<tr><td><span class="tag tag-info">Trọn tỉnh</span></td><td><b>' + esc((z.provinceNames || [])[i] || pid) + '</b></td>' +
          '<td class="mono">' + num(sub.branches) + '</td><td class="mono">' + num(sub.boxOn) + '/' + num(sub.boxTotal) + '</td><td>' + onlineBarHtml(sub.boxOn, sub.boxTotal) + '</td></tr>';
      }).join('');
      coverageRows += (z.wardItems || []).map(function (w) {
        const sub = sumBranchStats(brs.filter(function (b) { return b.wardId === w.id; }));
        return '<tr><td><span class="tag">Xã/Phường riêng</span></td><td><b>' + esc(w.name) + '</b><div class="panel-sub" style="font-size:0.72rem">' + esc(w.provinceName || '') + '</div></td>' +
          '<td class="mono">' + num(sub.branches) + '</td><td class="mono">' + num(sub.boxOn) + '/' + num(sub.boxTotal) + '</td><td>' + onlineBarHtml(sub.boxOn, sub.boxTotal) + '</td></tr>';
      }).join('');
    }

    const brRows = sortedBrs.slice(0, 60).map(function (b) {
      const t = b.stats || {};
      return '<tr class="is-clickable" data-rg-branch="' + esc(b.id) + '">' +
        '<td><b>' + esc(b.schoolName || '') + '</b> › ' + esc(b.name) + '</td>' +
        '<td>' + esc([b.wardName, b.provinceName].filter(Boolean).join(', ')) + '</td>' +
        '<td class="mono">' + num(t.boxOn) + '/' + num(t.boxTotal) + '</td>' +
        '<td>' + statusTag(t.status || 'empty') + '</td>' +
        '<td style="text-align:right;white-space:nowrap">' +
          '<div style="display:inline-flex;gap:4px;flex-wrap:wrap;justify-content:flex-end">' +
            '<button type="button" class="dev-mini-btn" data-rg-br-act="devices" data-br="' + esc(b.id) + '">Thiết bị</button>' +
            '<button type="button" class="dev-mini-btn" data-rg-br-act="lan" data-br="' + esc(b.id) + '">Sơ đồ LAN</button>' +
            '<button type="button" class="dev-mini-btn" data-rg-br-act="wall" data-br="' + esc(b.id) + '">Màn TV</button>' +
          '</div>' +
        '</td></tr>';
    }).join('');

    const managers = isUnz ? [] : (z.managers || []);
    const roleLbl = { operator: 'Kỹ thuật vận hành', viewer: 'Chỉ xem', admin: 'Quản trị viên' };
    const schoolCountInZone = new Set(brs.map(function (b) { return b.schoolId; }).filter(Boolean)).size;

    const visualFlowHtml =
      '<details class="ux-fold-clean" style="margin-bottom:12px">' +
        '<summary class="ux-fold-summary">' +
          '<span style="font-size:0.8rem"><b>Chuỗi phân cấp 4 tầng trong Vùng:</b> ' + esc(isUnz ? 'Chưa gán Vùng' : z.name) + ' → ' + num(schoolCountInZone) + ' Trường / ' + num(brs.length) + ' PH → ' + num(st.boxOn || 0) + '/' + num(st.boxTotal || 0) + ' Box</span>' +
          '<span class="ux-fold-hint">Xem sơ đồ luồng ▾</span>' +
        '</summary>' +
        '<div id="uxRgVisualFlowCard" class="ux-fold-body ux-rg-flow-strip" style="margin:6px 0 0">' +
          '<div class="ux-rg-flow-step">' +
            '<img class="cmis-illu is-sm" src="/frontend/public/illustrations/unit-zone-province.svg" alt="">' +
            '<div><span class="panel-sub">1. Vùng &amp; Địa bàn</span><b>' + esc(isUnz ? 'Chưa gán Vùng' : z.name) + '</b><span>' + esc(isUnz ? 'Cần gom Tỉnh/Xã' : zoneCoverageText(z)) + '</span></div>' +
          '</div>' +
          '<span class="ux-rg-flow-arrow" aria-hidden="true">→</span>' +
          '<div class="ux-rg-flow-step">' +
            '<img class="cmis-illu is-sm" src="/frontend/public/illustrations/unit-school-campus.svg" alt="">' +
            '<div><span class="panel-sub">2. Trường &amp; Phân hiệu</span><b>' + num(schoolCountInZone) + ' Trường · ' + num(brs.length) + ' PH</b><span>Đặt đúng tại Xã/Phường thực tế</span></div>' +
          '</div>' +
          '<span class="ux-rg-flow-arrow" aria-hidden="true">→</span>' +
          '<div class="ux-rg-flow-step">' +
            '<img class="cmis-illu is-sm" src="/frontend/public/illustrations/tvbox-kiosk.svg" alt="">' +
            '<div><span class="panel-sub">3. Trạm Android TV Box</span><b>' + num(st.boxOn || 0) + ' / ' + num(st.boxTotal || 0) + ' Box đang bật</b><span>Điều khiển từ xa &amp; Localhost 1:1</span></div>' +
          '</div>' +
          '<span class="ux-rg-flow-arrow" aria-hidden="true">→</span>' +
          '<div class="ux-rg-flow-step">' +
            '<img class="cmis-illu is-sm" src="/frontend/public/illustrations/scanner-face-fp.svg" alt="">' +
            '<div><span class="panel-sub">4. Máy quét &amp; Phụ trách</span><b>' + num(st.scanOk || 0) + ' / ' + num(st.scanTotal || 0) + ' máy quét</b><span>' + (managers.length ? (num(managers.length) + ' nhân sự phụ trách') : 'Quản trị toàn quốc') + '</span></div>' +
          '</div>' +
        '</div>' +
      '</details>';

    mount.innerHTML =
      '<div class="panel ux-rg-detail-head" style="--zone-color:' + esc(isUnz ? '#94a3b8' : (z.color || '#2563eb')) + '">' +
        '<div class="ut-inspector-head">' +
          '<div class="ut-inspector-lead">' +
            '<img class="cmis-illu is-sm" src="/frontend/public/illustrations/unit-zone-province.svg" alt="">' +
            '<div class="ut-inspector-copy">' +
              '<div class="ut-inspector-title-row">' +
                '<h2 class="panel-title" style="font-size:1.12rem;margin:0">' + esc(isUnz ? 'Chưa thuộc Vùng nào' : z.name) + '</h2>' +
                (!isUnz && z.code ? '<span class="tag mono">' + esc(z.code) + '</span>' : '') +
                statusTag(st.status || 'empty') +
              '</div>' +
              '<p class="panel-sub" style="margin:4px 0 0">' + esc(isUnz ? 'Các phân hiệu đặt tại Tỉnh/Xã chưa được gán vào Vùng quản lý nào.' : (zoneCoverageText(z) + (z.note ? (' · ' + z.note) : ''))) + '</p>' +
            '</div>' +
          '</div>' +
          '<div class="ut-inspector-actions">' +
            '<button type="button" class="btn btn-sm btn-secondary" id="btnRgOpenDevices">Xem thiết bị</button>' +
            '<button type="button" class="btn btn-sm btn-outline" id="btnRgOpenMonitor">Giám sát</button>' +
            (!isUnz && canManage ? '<button type="button" class="btn btn-sm btn-primary" id="btnRgEdit">Sửa vùng</button>' : '') +
            (isUnz && canManage ? '<button type="button" class="btn btn-sm btn-primary" id="btnRgCreateFromUnz">Tạo vùng từ các tỉnh này</button>' : '') +
            (!isUnz && canManage ? '<button type="button" class="btn btn-sm btn-danger" id="btnRgDelete">Xóa</button>' : '') +
          '</div>' +
        '</div>' +
      '</div>' +
      visualFlowHtml +

      '<div class="cmis-kpis-4" style="margin-bottom:12px">' +
        '<div class="cmis-kpi-box"><div><div class="kpi-label">Trường · Phân hiệu</div><div class="cmis-kpi-val">' + num(st.schools) + ' · ' + num(st.branches) + '</div><div class="panel-sub">trong khu vực</div></div></div>' +
        '<div class="cmis-kpi-box"><div><div class="kpi-label">TV Box đang bật</div><div class="cmis-kpi-val">' + num(st.boxOn) + '<span style="font-size:1rem;color:var(--text-muted)">/' + num(st.boxTotal) + '</span></div><div class="panel-sub">' + pct(st.boxOn || 0, st.boxTotal || 0) + '% trực tuyến</div></div></div>' +
        '<div class="cmis-kpi-box"><div><div class="kpi-label">Máy quét hoạt động</div><div class="cmis-kpi-val">' + num(st.scanOk) + '<span style="font-size:1rem;color:var(--text-muted)">/' + num(st.scanTotal) + '</span></div><div class="panel-sub">Thẻ USB · Mặt · Vân tay</div></div></div>' +
        '<div class="cmis-kpi-box"><div><div class="kpi-label">Điểm cần xử lý</div><div class="cmis-kpi-val" style="color:' + ((st.down || st.warn) ? 'var(--err-text)' : 'var(--ok-text)') + '">' + num((st.down || 0) + (st.warn || 0)) + '</div><div class="panel-sub">' + num(st.down) + ' mất kết nối · ' + num(st.warn) + ' cảnh báo</div></div></div>' +
      '</div>' +

      '<div class="ux-rg-grid">' +
        (!isUnz
          ? ('<div class="panel">' +
              '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;flex-wrap:wrap;gap:6px"><h3 class="panel-title">Địa bàn trong vùng</h3><span class="panel-sub">Xã/Phường riêng ưu tiên hơn Tỉnh</span></div>' +
              '<div style="overflow-x:auto"><table class="cmis-tbl"><thead><tr><th>Loại</th><th>Địa bàn</th><th>Phân hiệu</th><th>TV Box</th><th>Trực tuyến</th></tr></thead><tbody>' +
                (coverageRows || '<tr><td colspan="5" class="panel-sub">Chưa có địa bàn.</td></tr>') +
              '</tbody></table></div>' +
            '</div>')
          : '') +
        '<div class="panel">' +
          '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;flex-wrap:wrap;gap:6px"><h3 class="panel-title">Người phụ trách</h3>' +
            (!isUnz && canManage ? '<button type="button" class="dev-mini-btn" id="btnRgManagers">Giao người phụ trách</button>' : '') +
          '</div>' +
          (isUnz
            ? '<div class="ux-state-box">Khu vực chưa được tạo Vùng nên chưa có người phụ trách riêng.</div>'
            : (managers.length
                ? ('<div class="ux-rg-mgr-list">' + managers.map(function (m) {
                    return '<div class="ux-rg-mgr"><b>' + esc(m.name) + '</b><span class="panel-sub mono">@' + esc(m.username) + ' · ' + esc(roleLbl[m.role] || m.role) + '</span></div>';
                  }).join('') + '</div>')
                : '<div class="ux-state-box">Chưa giao Kỹ thuật viên phụ trách vùng này.</div>')) +
        '</div>' +
      '</div>' +

      '<div class="panel" style="margin-top:12px">' +
        '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;flex-wrap:wrap;gap:6px"><h3 class="panel-title">Phân hiệu trong vùng (' + num(brs.length) + ')</h3><span class="panel-sub">Ưu tiên điểm đang lỗi lên đầu · bấm nhanh Thiết bị, Sơ đồ LAN hoặc Màn TV</span></div>' +
        (brRows
          ? ('<div style="overflow-x:auto"><table class="cmis-tbl"><thead><tr><th>Trường › Phân hiệu</th><th>Xã/Phường · Tỉnh</th><th>TV Box</th><th>Trạng thái</th><th style="text-align:right">Đi nhanh 1 chạm</th></tr></thead><tbody>' + brRows + '</tbody></table></div>' +
             (brs.length > 60 ? '<div class="panel-sub" style="margin-top:6px">Đang hiển thị 60/' + num(brs.length) + ' phân hiệu — dùng nút "Xem thiết bị" để xem đầy đủ.</div>' : ''))
          : '<div class="ux-state-box">Chưa có phân hiệu nào trong vùng.</div>') +
      '</div>';

    const openDev = document.getElementById('btnRgOpenDevices');
    if (openDev) {
      openDev.onclick = function () {
        core.state.fleetZoneFilter = isUnz ? '__none__' : z.id;
        core.state.fleetProvinceFilter = '';
        core.state.fleetWardFilter = '';
        core.state.schoolFilter = '';
        core.state.fleetBranchFilter = '';
        core.state.fleetPage = 1;
        core.state.renderSigs['deviceList'] = '';
        UX.navigate('devices', { devicesSubView: 'CONSOLE' });
      };
    }
    const openMon = document.getElementById('btnRgOpenMonitor');
    if (openMon) {
      openMon.onclick = function () {
        if (UX.modules.monitoring && UX.modules.monitoring.setScopeAndOpen) {
          UX.modules.monitoring.setScopeAndOpen({ view: 'lan', zone: isUnz ? '__none__' : z.id });
        }
      };
    }
    const eBtn = document.getElementById('btnRgEdit');
    if (eBtn) eBtn.onclick = function () { openZoneModal(z); };
    const mBtn = document.getElementById('btnRgManagers');
    if (mBtn) mBtn.onclick = function () { openZoneModal(z, { focusManagers: true }); };
    const dBtn = document.getElementById('btnRgDelete');
    if (dBtn) {
      dBtn.onclick = async function () {
        const ok = await core.openDangerConfirmModal({
          title: 'Xóa Vùng quản lý "' + z.name + '"',
          targetLabel: z.name + ' · ' + zoneCoverageText(z),
          consequences: [
            num(st.branches) + ' phân hiệu và ' + num(st.boxTotal) + ' TV Box sẽ chuyển sang "Chưa thuộc Vùng nào" (không mất dữ liệu đơn vị hay thiết bị).',
            'Tài khoản đang phụ trách vùng này sẽ bị gỡ vùng khỏi phạm vi. Hệ thống tự chặn nếu việc gỡ làm tài khoản trở thành Toàn quốc.'
          ],
          checks: ['Tôi đã kiểm tra đúng vùng cần xóa.'],
          confirmLabel: 'Xóa vùng'
        });
        if (!ok) return;
        const res = await core.api('DELETE', '/api/zones/' + encodeURIComponent(z.id));
        if (res && res.ok) {
          core.toast(res.message || 'Đã xóa vùng.');
          R.selectedZoneId = '';
          await core.refreshOverview();
          renderZonesPane();
        }
      };
    }
    const cuBtn = document.getElementById('btnRgCreateFromUnz');
    if (cuBtn) {
      cuBtn.onclick = function () {
        const provIds = Array.from(new Set(brs.map(function (b) { return b.provinceId; }).filter(Boolean)));
        openZoneModal(null, { prefillProvinceIds: provIds });
      };
    }
    mount.querySelectorAll('[data-rg-br-act]').forEach(function (btn) {
      btn.onclick = function (ev) {
        ev.stopPropagation();
        const act = btn.getAttribute('data-rg-br-act');
        const bId = btn.getAttribute('data-br') || '';
        if (!bId) return;
        if (act === 'devices') {
          core.state.fleetZoneFilter = '';
          core.state.fleetProvinceFilter = '';
          core.state.fleetWardFilter = '';
          core.state.schoolFilter = '';
          core.state.fleetBranchFilter = bId;
          core.state.fleetPage = 1;
          core.state.renderSigs['deviceList'] = '';
          UX.navigate('devices', { devicesSubView: 'CONSOLE' });
        } else if (UX.modules.monitoring && UX.modules.monitoring.setScopeAndOpen) {
          UX.modules.monitoring.setScopeAndOpen({ view: act === 'wall' ? 'wall' : 'lan', branch: bId });
        }
      };
    });
    mount.querySelectorAll('[data-rg-branch]').forEach(function (tr) {
      tr.onclick = function () {
        if (UX.modules.monitoring && UX.modules.monitoring.setScopeAndOpen) {
          UX.modules.monitoring.setScopeAndOpen({ view: 'geo', branch: tr.getAttribute('data-rg-branch') });
        }
      };
    });
  }

  // ==================== TẠO / SỬA VÙNG (CHỐNG CHỒNG CHÉO + XEM TRƯỚC) ====================
  async function openZoneModal(zone, opts) {
    if (!canManageZones()) {
      core.toast('Chỉ Quản trị viên toàn quốc được tạo hoặc sửa Vùng quản lý.', true);
      return;
    }
    const o = opts || {};
    const isNew = !zone;
    const catalog = await loadCatalog();
    const users = await loadUsers(true);
    const zones = getZones();
    const otherZones = zones.filter(function (z) { return !zone || z.id !== zone.id; });
    const provOwner = new Map();
    const wardOwner = new Map();
    otherZones.forEach(function (z) {
      (z.provinceIds || []).forEach(function (pid) { provOwner.set(pid, z.name); });
      (z.wardIds || []).forEach(function (wid) { wardOwner.set(wid, z.name); });
    });
    const selProv = new Set(zone ? zone.provinceIds : (o.prefillProvinceIds || []).filter(function (pid) { return !provOwner.has(pid); }));
    const selWard = new Set(zone ? zone.wardIds : []);
    const selMgr = new Set(zone ? (zone.managers || []).map(function (m) { return m.id; }) : []);
    let color = zone ? zone.color : PALETTE[zones.length % PALETTE.length][0];
    let wardProvId = catalog.length ? catalog[0].id : '';
    const wardNameById = new Map();
    const wardProvById = new Map();
    catalog.forEach(function (p) {
      (p.wards || []).forEach(function (w) { wardNameById.set(w.id, w.name); wardProvById.set(w.id, p.name); });
    });
    if (zone) (zone.wardItems || []).forEach(function (w) { if (!wardNameById.has(w.id)) { wardNameById.set(w.id, w.name); wardProvById.set(w.id, w.provinceName); } });
    const eligibleUsers = users.filter(function (u) { return u.role !== 'admin' && u.active !== false; });

    const card = core.openCmisModal(
      '<h2 class="panel-title" style="margin-bottom:4px">' + (isNew ? 'Tạo Vùng quản lý mới' : ('Sửa Vùng: ' + esc(zone.name))) + '</h2>' +
      '<p class="panel-sub" style="margin:0 0 12px">Chọn Tỉnh trọn vẹn và/hoặc từng Xã/Phường. Địa bàn đã thuộc vùng khác sẽ bị khóa để tránh chồng chéo.</p>' +
      '<form id="uxZoneForm">' +
        '<div class="form-grid-2">' +
          '<div class="field"><label class="label" for="uxZnName">Tên vùng *</label><input id="uxZnName" class="input" required maxlength="80" value="' + esc(zone ? zone.name : '') + '" placeholder="VD: Miền Bắc, Cụm Thanh Hóa 1"></div>' +
          '<div class="field"><label class="label" for="uxZnCode">Mã vùng (tuỳ chọn)</label><input id="uxZnCode" class="input mono" maxlength="20" value="' + esc(zone ? zone.code : '') + '" placeholder="VD: MB, TH1"></div>' +
        '</div>' +
        '<div class="field"><span class="label">Màu nhận diện</span><div class="ux-zn-swatches" role="radiogroup" aria-label="Màu nhận diện vùng">' +
          PALETTE.map(function (p) {
            return '<button type="button" class="ux-zn-swatch' + (p[0] === color ? ' is-active' : '') + '" data-zn-color="' + p[0] + '" style="background:' + p[0] + '" role="radio" aria-checked="' + (p[0] === color ? 'true' : 'false') + '" aria-label="' + p[1] + '" title="' + p[1] + '"></button>';
          }).join('') +
        '</div></div>' +

        '<div class="ux-zn-sections">' +
          '<div class="ux-zn-sec">' +
            '<div class="ux-zn-sec-head"><b>Tỉnh / Thành phố trọn vẹn</b><span id="uxZnProvCount" class="tag tag-info">0</span></div>' +
            '<input id="uxZnProvSearch" class="input" type="search" placeholder="Tìm tỉnh/thành...">' +
            '<div id="uxZnProvList" class="ux-zn-checklist"></div>' +
          '</div>' +
          '<div class="ux-zn-sec">' +
            '<div class="ux-zn-sec-head"><b>Xã / Phường riêng lẻ</b><span id="uxZnWardCount" class="tag tag-info">0</span></div>' +
            '<div style="display:grid;grid-template-columns:1fr 1fr;gap:6px">' +
              '<select id="uxZnWardProv" class="input" aria-label="Chọn tỉnh để chọn xã">' + catalog.map(function (p) { return '<option value="' + esc(p.id) + '">' + esc(p.name) + '</option>'; }).join('') + '</select>' +
              '<input id="uxZnWardSearch" class="input" type="search" placeholder="Tìm xã/phường...">' +
            '</div>' +
            '<div id="uxZnWardList" class="ux-zn-checklist"></div>' +
            '<div id="uxZnWardChips" class="ux-zn-chips"></div>' +
          '</div>' +
        '</div>' +

        '<div class="ux-zn-sec" id="uxZnMgrSec" style="margin-top:10px">' +
          '<div class="ux-zn-sec-head"><b>Người phụ trách vùng</b><span id="uxZnMgrCount" class="tag">0</span></div>' +
          '<p class="panel-sub" style="margin:0 0 6px;font-size:0.75rem">Tài khoản được chọn sẽ được thêm vùng này vào phạm vi quản lý (chỉ Kỹ thuật vận hành / Chỉ xem).</p>' +
          '<div id="uxZnMgrList" class="ux-zn-checklist" style="max-height:130px">' +
            (eligibleUsers.length
              ? eligibleUsers.map(function (u) {
                  return '<label class="ux-zn-check"><input type="checkbox" class="ux-dev-chk" data-zn-mgr="' + esc(u.id) + '"' + (selMgr.has(u.id) ? ' checked' : '') + '><span><b>' + esc(u.name) + '</b> <span class="panel-sub mono">@' + esc(u.username) + ' · ' + esc(u.scopeSummary || 'Toàn quốc') + '</span></span></label>';
                }).join('')
              : '<div class="panel-sub" style="padding:6px">Chưa có tài khoản Kỹ thuật vận hành / Chỉ xem.</div>') +
          '</div>' +
        '</div>' +

        '<div class="field" style="margin-top:10px"><label class="label" for="uxZnNote">Ghi chú</label><input id="uxZnNote" class="input" maxlength="300" value="' + esc(zone ? zone.note : '') + '" placeholder="VD: Đội kỹ thuật số 2 phụ trách"></div>' +
        '<div id="uxZnPreview" class="ux-zn-preview"></div>' +
        '<div style="display:flex;justify-content:flex-end;gap:8px;margin-top:12px">' +
          '<button type="button" class="btn btn-outline" id="btnZnCancel">Hủy</button>' +
          '<button type="submit" class="btn btn-primary">' + (isNew ? 'Tạo vùng' : 'Lưu thay đổi') + '</button>' +
        '</div>' +
      '</form>',
      780
    );
    const root = card || document;

    const renderProv = function () {
      const box = root.querySelector('#uxZnProvList');
      if (!box) return;
      const qv = stripAcc((root.querySelector('#uxZnProvSearch') || {}).value || '');
      box.innerHTML = catalog.filter(function (p) { return !qv || stripAcc(p.name).includes(qv) || selProv.has(p.id); }).map(function (p) {
        const owner = provOwner.get(p.id);
        return '<label class="ux-zn-check' + (owner ? ' is-locked' : '') + '"><input type="checkbox" class="ux-dev-chk" data-zn-prov="' + esc(p.id) + '"' + (selProv.has(p.id) ? ' checked' : '') + (owner ? ' disabled' : '') + '><span>' + esc(p.name) + (owner ? ' <span class="panel-sub">(thuộc ' + esc(owner) + ')</span>' : '') + '</span></label>';
      }).join('');
      box.querySelectorAll('[data-zn-prov]').forEach(function (inp) {
        inp.addEventListener('change', function () {
          const pid = inp.getAttribute('data-zn-prov');
          if (inp.checked) selProv.add(pid); else selProv.delete(pid);
          refreshCounts();
        });
      });
    };
    const renderWards = function () {
      const box = root.querySelector('#uxZnWardList');
      if (!box) return;
      const p = catalog.find(function (x) { return x.id === wardProvId; });
      const qv = stripAcc((root.querySelector('#uxZnWardSearch') || {}).value || '');
      const list = p ? (p.wards || []).filter(function (w) { return !qv || stripAcc(w.name).includes(qv); }).slice(0, 250) : [];
      box.innerHTML = list.length ? list.map(function (w) {
        const owner = wardOwner.get(w.id);
        return '<label class="ux-zn-check' + (owner ? ' is-locked' : '') + '"><input type="checkbox" class="ux-dev-chk" data-zn-ward="' + esc(w.id) + '"' + (selWard.has(w.id) ? ' checked' : '') + (owner ? ' disabled' : '') + '><span>' + esc(w.name) + (owner ? ' <span class="panel-sub">(thuộc ' + esc(owner) + ')</span>' : '') + '</span></label>';
      }).join('') : '<div class="panel-sub" style="padding:6px">Không có xã/phường khớp.</div>';
      box.querySelectorAll('[data-zn-ward]').forEach(function (inp) {
        inp.addEventListener('change', function () {
          const wid = inp.getAttribute('data-zn-ward');
          if (inp.checked) selWard.add(wid); else selWard.delete(wid);
          refreshCounts();
        });
      });
    };
    const refreshCounts = function () {
      const pc = root.querySelector('#uxZnProvCount');
      const wc = root.querySelector('#uxZnWardCount');
      const mc = root.querySelector('#uxZnMgrCount');
      if (pc) pc.textContent = String(selProv.size);
      if (wc) wc.textContent = String(selWard.size);
      if (mc) mc.textContent = String(root.querySelectorAll('[data-zn-mgr]:checked').length);
      const chips = root.querySelector('#uxZnWardChips');
      if (chips) {
        chips.innerHTML = Array.from(selWard).slice(0, 80).map(function (wid) {
          return '<span class="ux-zn-chip">' + esc(wardNameById.get(wid) || wid) + ' <span class="panel-sub">' + esc(wardProvById.get(wid) || '') + '</span> <button type="button" class="dev-mini-btn" data-zn-unward="' + esc(wid) + '">Bỏ</button></span>';
        }).join('');
        chips.querySelectorAll('[data-zn-unward]').forEach(function (b) {
          b.onclick = function () { selWard.delete(b.getAttribute('data-zn-unward')); renderWards(); refreshCounts(); };
        });
      }
      // Xem trước tác động theo dữ liệu phân hiệu hiện có (Xã riêng ưu tiên Tỉnh)
      const otherWardOwnerIds = new Set(Array.from(wardOwner.keys()));
      const affected = (getUnits().branches || []).filter(function (b) {
        if (selWard.has(b.wardId)) return true;
        return selProv.has(b.provinceId) && !otherWardOwnerIds.has(b.wardId);
      });
      const sub = sumBranchStats(affected);
      const movedFrom = new Set(affected.filter(function (b) { return b.zoneId && (!zone || b.zoneId !== zone.id); }).map(function (b) { return b.zoneName; }));
      const prev = root.querySelector('#uxZnPreview');
      if (prev) {
        prev.innerHTML = (selProv.size || selWard.size)
          ? ('<b>Xem trước:</b> vùng sẽ gồm ' + selProv.size + ' tỉnh · ' + selWard.size + ' xã/phường riêng → ' + num(sub.branches) + ' phân hiệu, ' + num(sub.boxTotal) + ' TV Box (' + num(sub.boxOn) + ' đang bật).' +
             (movedFrom.size ? (' <span style="color:var(--warn-text)">Một số phân hiệu sẽ chuyển từ: ' + esc(Array.from(movedFrom).join(', ')) + '.</span>') : ''))
          : '<span style="color:var(--warn-text)">Vùng cần ít nhất 1 Tỉnh hoặc 1 Xã/Phường.</span>';
      }
    };

    root.querySelectorAll('[data-zn-color]').forEach(function (btn) {
      btn.onclick = function () {
        color = btn.getAttribute('data-zn-color');
        root.querySelectorAll('[data-zn-color]').forEach(function (b) {
          const on = b === btn;
          b.classList.toggle('is-active', on);
          b.setAttribute('aria-checked', on ? 'true' : 'false');
        });
      };
    });
    const ps = root.querySelector('#uxZnProvSearch');
    if (ps) ps.oninput = renderProv;
    const wp = root.querySelector('#uxZnWardProv');
    if (wp) {
      const firstSelWard = Array.from(selWard)[0];
      if (firstSelWard) {
        const owningProv = catalog.find(function (p) { return (p.wards || []).some(function (w) { return w.id === firstSelWard; }); });
        if (owningProv) wardProvId = owningProv.id;
      }
      wp.value = wardProvId;
      wp.onchange = function () { wardProvId = wp.value; renderWards(); };
    }
    const wsI = root.querySelector('#uxZnWardSearch');
    if (wsI) wsI.oninput = renderWards;
    root.querySelectorAll('[data-zn-mgr]').forEach(function (inp) { inp.addEventListener('change', refreshCounts); });
    const cancel = root.querySelector('#btnZnCancel');
    if (cancel) cancel.onclick = core.closeCmisModal;
    renderProv();
    renderWards();
    refreshCounts();
    if (o.focusManagers) {
      const ms = root.querySelector('#uxZnMgrSec');
      if (ms && ms.scrollIntoView) { try { ms.scrollIntoView({ block: 'center' }); } catch (_) {} }
    }

    const form = root.querySelector('#uxZoneForm');
    if (form) {
      form.onsubmit = async function (ev) {
        ev.preventDefault();
        const body = {
          name: (root.querySelector('#uxZnName').value || '').trim(),
          code: (root.querySelector('#uxZnCode').value || '').trim(),
          color: color,
          note: (root.querySelector('#uxZnNote').value || '').trim(),
          provinceIds: Array.from(selProv),
          wardIds: Array.from(selWard),
          managerUserIds: Array.from(root.querySelectorAll('[data-zn-mgr]:checked')).map(function (i) { return i.getAttribute('data-zn-mgr'); })
        };
        if (!body.provinceIds.length && !body.wardIds.length) {
          core.toast('Vùng cần ít nhất 1 Tỉnh hoặc 1 Xã/Phường.', true);
          return;
        }
        const res = isNew
          ? await core.api('POST', '/api/zones', body)
          : await core.api('PUT', '/api/zones/' + encodeURIComponent(zone.id), body);
        if (res && res.ok) {
          core.closeCmisModal();
          core.toast(res.message || 'Đã lưu vùng.');
          if (res.zone && res.zone.id) R.selectedZoneId = res.zone.id;
          R.usersCache = null;
          await core.refreshOverview();
          if (UX.activePillar === 'units') activate('zones');
        }
      };
    }
  }

  // ==================== 3. BÁO CÁO KHU VỰC ====================
  async function renderReportPane(fetchFresh) {
    const mount = document.getElementById('uxZoneReportPane');
    if (!mount || !core) return;
    if (fetchFresh || !R.report) {
      R.reportLoading = true;
      mount.innerHTML = '<div class="ux-state-box">Đang tổng hợp báo cáo theo khu vực...</div>';
      let r = null;
      try { r = await core.api('GET', '/api/zones/report'); } catch (e) { r = null; }
      R.reportLoading = false;
      if (r && r.ok && Array.isArray(r.rows)) R.report = r;
      else if (fetchFresh) R.report = null;
    }
    const rep = R.report;
    if (!rep || !Array.isArray(rep.rows)) {
      mount.innerHTML = '<div class="ux-state-box">Chưa tải được báo cáo khu vực. Kiểm tra kết nối hoặc quyền truy cập rồi thử lại.' +
        '<div style="margin-top:10px"><button type="button" class="btn" id="btnRepRetry">Tải lại</button></div></div>';
      const retry = document.getElementById('btnRepRetry');
      if (retry) retry.onclick = function () { renderReportPane(true); };
      return;
    }
    const rows = rep.rows.slice();
    if (rep.unzoned && rep.unzoned.branches) rows.push(rep.unzoned);
    const sorters = {
      online_asc: function (a, b) { return (a.boxTotal ? a.onlinePct : 101) - (b.boxTotal ? b.onlinePct : 101); },
      alerts_desc: function (a, b) { return b.openAlerts - a.openAlerts; },
      boxes_desc: function (a, b) { return b.boxTotal - a.boxTotal; },
      name_asc: function (a, b) { return String(a.zoneName).localeCompare(String(b.zoneName), 'vi'); }
    };
    rows.sort(sorters[R.reportSort] || sorters.online_asc);
    const t = rep.totals || {};
    const dt = new Date(rep.generatedAtMs || Date.now());

    mount.innerHTML =
      '<div class="panel" style="margin-bottom:12px">' +
        '<div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap">' +
          '<div><h2 class="panel-title" style="margin:0">Báo cáo tình trạng theo khu vực</h2><span class="panel-sub">Cập nhật lúc ' + dt.toLocaleTimeString('vi-VN', { hour12: false }) + ' · theo phạm vi tài khoản của bạn</span></div>' +
          '<div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap">' +
            '<select id="uxRepSort" class="input" style="min-height:34px;width:auto;font-size:0.8rem" aria-label="Sắp xếp báo cáo">' +
              '<option value="online_asc">Tỉ lệ trực tuyến thấp nhất</option>' +
              '<option value="alerts_desc">Nhiều cảnh báo nhất</option>' +
              '<option value="boxes_desc">Nhiều TV Box nhất</option>' +
              '<option value="name_asc">Tên vùng A → Z</option>' +
            '</select>' +
            '<button type="button" class="btn btn-sm btn-outline" id="btnRepRefresh">Làm mới</button>' +
            '<button type="button" class="btn btn-sm btn-primary" id="btnRepCsv">Xuất Excel (CSV)</button>' +
          '</div>' +
        '</div>' +
      '</div>' +
      '<div class="cmis-kpis-4" style="margin-bottom:12px">' +
        '<div class="cmis-kpi-box"><div><div class="kpi-label">Vùng quản lý</div><div class="cmis-kpi-val">' + num(rep.rows.length) + '</div><div class="panel-sub">' + num(rep.unzoned ? rep.unzoned.branches : 0) + ' phân hiệu chưa thuộc vùng</div></div></div>' +
        '<div class="cmis-kpi-box"><div><div class="kpi-label">Trường · Phân hiệu</div><div class="cmis-kpi-val">' + num(t.schools) + ' · ' + num(t.branches) + '</div><div class="panel-sub">toàn phạm vi</div></div></div>' +
        '<div class="cmis-kpi-box"><div><div class="kpi-label">TV Box trực tuyến</div><div class="cmis-kpi-val">' + (t.onlinePct || 0) + '%</div><div class="panel-sub">' + num(t.boxOn) + '/' + num(t.boxTotal) + ' đang bật</div></div></div>' +
        '<div class="cmis-kpi-box"><div><div class="kpi-label">Cảnh báo chưa xử lý</div><div class="cmis-kpi-val" style="color:' + (t.openAlerts ? 'var(--err-text)' : 'var(--ok-text)') + '">' + num(t.openAlerts) + '</div><div class="panel-sub">máy quét ' + num(t.scanOk) + '/' + num(t.scanTotal) + '</div></div></div>' +
      '</div>' +
      '<div class="panel" style="padding:0;overflow:hidden">' +
        '<div style="overflow-x:auto"><table class="cmis-tbl ux-rep-tbl"><thead><tr>' +
          '<th>Vùng</th><th>Địa bàn</th><th>Trường</th><th>Phân hiệu</th><th>TV Box bật/tổng</th><th>Trực tuyến</th><th>Máy quét</th><th>Cảnh báo</th><th>Người phụ trách</th><th></th>' +
        '</tr></thead><tbody>' +
          (rows.length ? rows.map(function (r) {
            const key = r.zoneId || UNZONED_ID;
            const open = Boolean(R.expandedReportZones[key]);
            const main = '<tr class="ux-rep-zone" style="--zone-color:' + esc(r.color || '#94a3b8') + '">' +
              '<td><button type="button" class="ux-rep-zone-link" data-rep-open="' + esc(key) + '">' + esc(r.zoneName) + '</button>' + (r.zoneCode ? ' <span class="tag mono">' + esc(r.zoneCode) + '</span>' : '') + '</td>' +
              '<td class="panel-sub">' + (r.zoneId ? (num(r.provinceCount) + ' tỉnh · ' + num(r.wardCount) + ' xã') : '—') + '</td>' +
              '<td class="mono">' + num(r.schools) + '</td>' +
              '<td class="mono">' + num(r.branches) + '</td>' +
              '<td class="mono">' + num(r.boxOn) + '/' + num(r.boxTotal) + '</td>' +
              '<td style="min-width:120px"><div style="display:flex;align-items:center;gap:6px">' + onlineBarHtml(r.boxOn, r.boxTotal) + '<b class="mono">' + (r.boxTotal ? r.onlinePct + '%' : '—') + '</b></div></td>' +
              '<td class="mono">' + num(r.scanOk) + '/' + num(r.scanTotal) + '</td>' +
              '<td>' +
                (r.openAlerts ? core.cmisStatusTag('down', num(r.openAlerts)) : core.cmisStatusTag('ok', '0')) +
                (r.missingA11y > 0 ? (' <span class="tag tag-err" style="font-size:0.68rem">Chưa Trợ năng: ' + num(r.missingA11y) + '</span>') : '') +
                (r.missingHomeOs > 0 ? (' <span class="tag tag-err" style="font-size:0.68rem">Chưa Home OS: ' + num(r.missingHomeOs) + '</span>') : '') +
              '</td>' +
              '<td>' + esc(r.managers || (r.zoneId ? 'Chưa giao' : '—')) + '</td>' +
              '<td style="text-align:right;white-space:nowrap">' +
                (r.boxTotal > 0 ? ('<button type="button" class="dev-mini-btn" data-rep-dossier="' + esc(key) + '" style="margin-right:4px">Hồ sơ 2D</button>') : '') +
                (r.provinces && r.provinces.length ? ('<button type="button" class="dev-mini-btn" data-rep-toggle="' + esc(key) + '">' + (open ? 'Thu gọn' : 'Chi tiết tỉnh') + '</button>') : '') +
              '</td>' +
            '</tr>';
            const sub = open ? (r.provinces || []).map(function (p) {
              return '<tr class="ux-rep-prov"><td></td><td><b>' + esc(p.provinceName) + '</b></td>' +
                '<td class="mono">' + num(p.schools) + '</td><td class="mono">' + num(p.branches) + '</td>' +
                '<td class="mono">' + num(p.boxOn) + '/' + num(p.boxTotal) + '</td>' +
                '<td><div style="display:flex;align-items:center;gap:6px">' + onlineBarHtml(p.boxOn, p.boxTotal) + '<span class="mono">' + (p.boxTotal ? p.onlinePct + '%' : '—') + '</span></div></td>' +
                '<td class="mono">' + num(p.scanOk) + '/' + num(p.scanTotal) + '</td>' +
                '<td class="mono">' + num(p.openAlerts) + '</td><td></td><td></td></tr>';
            }).join('') : '';
            return main + sub;
          }).join('') : '<tr><td colspan="10" class="panel-sub" style="padding:18px;text-align:center">Chưa có dữ liệu khu vực.</td></tr>') +
        '</tbody></table></div>' +
      '</div>';

    const sortSel = document.getElementById('uxRepSort');
    if (sortSel) {
      sortSel.value = R.reportSort;
      sortSel.onchange = function () { R.reportSort = sortSel.value; renderReportPane(false); };
    }
    document.getElementById('btnRepRefresh').onclick = function () { renderReportPane(true); };
    document.getElementById('btnRepCsv').onclick = downloadReportCsv;
    mount.querySelectorAll('[data-rep-toggle]').forEach(function (b) {
      b.onclick = function () {
        const k = b.getAttribute('data-rep-toggle');
        R.expandedReportZones[k] = !R.expandedReportZones[k];
        renderReportPane(false);
      };
    });
    mount.querySelectorAll('[data-rep-open]').forEach(function (b) {
      b.onclick = function () {
        R.selectedZoneId = b.getAttribute('data-rep-open');
        activate('zones');
      };
    });
    mount.querySelectorAll('[data-rep-dossier]').forEach(function (b) {
      b.onclick = function () {
        const zKey = b.getAttribute('data-rep-dossier');
        const allDevs = (core.state && core.state.overview && core.state.overview.devices) || [];
        const zDevs = allDevs.filter(function (d) {
          return zKey === UNZONED_ID ? !d.zoneId : d.zoneId === zKey;
        });
        const zRow = rows.find(function (x) { return (x.zoneId || UNZONED_ID) === zKey; });
        if (UX.modules.devices && UX.modules.devices.open2dHandoverDossier) {
          UX.modules.devices.open2dHandoverDossier({
            devs: zDevs,
            title: (zRow && zRow.zoneName) || 'Vùng quản lý',
            area: 'Báo cáo nghiệm thu kỹ thuật 2D cấp Vùng quản lý'
          });
        }
      };
    });
  }

  async function downloadReportCsv() {
    try {
      const headers = {};
      if (core.state.token) headers.Authorization = 'Bearer ' + core.state.token;
      const resp = await fetch('/api/zones/report?format=csv', { credentials: 'same-origin', headers: headers });
      if (!resp.ok) throw new Error('HTTP ' + resp.status);
      const blob = await resp.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      const d = new Date();
      a.href = url;
      a.download = 'cmis_bao_cao_khu_vuc_' + d.getFullYear() + String(d.getMonth() + 1).padStart(2, '0') + String(d.getDate()).padStart(2, '0') + '.csv';
      document.body.appendChild(a);
      a.click();
      setTimeout(function () { URL.revokeObjectURL(url); a.remove(); }, 400);
      core.toast('Đã xuất báo cáo khu vực (mở được bằng Excel).');
    } catch (e) {
      core.toast('Không xuất được báo cáo: ' + (e && e.message ? e.message : 'lỗi mạng'), true);
    }
  }

  // ==================== PHẠM VI TÀI KHOẢN NHIỀU CẤP ====================
  async function openUserScopeModal(user) {
    if (!core || !user) return;
    if (!core.canUserMinRole('admin')) {
      core.toast('Chỉ Quản trị viên được thay đổi phạm vi tài khoản.', true);
      return;
    }
    const catalog = await loadCatalog();
    const U = getUnits();
    const sc = user.scope || {};
    const sel = {
      zoneIds: new Set(sc.zoneIds || []),
      provinceIds: new Set((sc.provinceIds && sc.provinceIds.length ? sc.provinceIds : (user.provinceIds || []))),
      wardIds: new Set(sc.wardIds || []),
      schoolIds: new Set(sc.schoolIds || []),
      branchIds: new Set(sc.branchIds || [])
    };
    const wardName = new Map();
    catalog.forEach(function (p) { (p.wards || []).forEach(function (w) { wardName.set(w.id, w.name + ' (' + p.name + ')'); }); });
    (U.wards || []).forEach(function (w) { if (!wardName.has(w.id)) wardName.set(w.id, w.name); });
    let activeTab = 'zoneIds';
    let wardProv = catalog.length ? catalog[0].id : '';

    const card = core.openCmisModal(
      '<h2 class="panel-title" style="margin-bottom:4px">Phạm vi phụ trách: ' + esc(user.name || user.username) + '</h2>' +
      '<p class="panel-sub" style="margin:0 0 10px">Tài khoản chỉ thấy và điều khiển dữ liệu nằm trong <b>bất kỳ</b> mục nào được chọn dưới đây. Để trống toàn bộ = <b>Toàn quốc</b>.</p>' +
      (user.role === 'admin' ? '<div class="ux-viewer-strip">Quản trị viên thường để Toàn quốc. Giới hạn phạm vi Admin chỉ nên dùng cho Admin cấp Tỉnh/Vùng.</div>' : '') +
      '<div id="uxScSummary" class="ux-zn-preview" style="margin:0 0 10px"></div>' +
      '<div class="ux-tabs" role="tablist" id="uxScTabs" style="margin-bottom:8px">' +
        [['zoneIds', 'Vùng'], ['provinceIds', 'Tỉnh/Thành'], ['wardIds', 'Xã/Phường'], ['schoolIds', 'Trường'], ['branchIds', 'Phân hiệu']].map(function (t, i) {
          return '<button type="button" role="tab" class="ux-tab-btn' + (i === 0 ? ' is-active' : '') + '" data-sc-tab="' + t[0] + '">' + t[1] + ' <span class="ux-tab-pill" data-sc-cnt="' + t[0] + '">0</span></button>';
        }).join('') +
      '</div>' +
      '<div id="uxScToolbar" style="display:grid;grid-template-columns:1fr;gap:6px;margin-bottom:6px"></div>' +
      '<div id="uxScList" class="ux-zn-checklist" style="max-height:300px"></div>' +
      '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-top:12px;flex-wrap:wrap">' +
        '<button type="button" class="btn btn-sm btn-outline" id="btnScClearAll">Bỏ chọn tất cả (Toàn quốc)</button>' +
        '<div style="display:flex;gap:8px">' +
          '<button type="button" class="btn btn-outline" id="btnScCancel">Hủy</button>' +
          '<button type="button" class="btn btn-primary" id="btnScSave">Lưu phạm vi</button>' +
        '</div>' +
      '</div>',
      720
    );
    const root = card || document;

    const summarize = function () {
      const parts = [];
      if (sel.zoneIds.size) parts.push(sel.zoneIds.size + ' vùng');
      if (sel.provinceIds.size) parts.push(sel.provinceIds.size + ' tỉnh');
      if (sel.wardIds.size) parts.push(sel.wardIds.size + ' xã/phường');
      if (sel.schoolIds.size) parts.push(sel.schoolIds.size + ' trường');
      if (sel.branchIds.size) parts.push(sel.branchIds.size + ' phân hiệu');
      const box = root.querySelector('#uxScSummary');
      if (box) {
        box.innerHTML = parts.length
          ? ('<b>Phạm vi hiệu lực:</b> ' + esc(parts.join(' · ')))
          : '<span style="color:var(--warn-text)"><b>Toàn quốc:</b> tài khoản sẽ thấy toàn bộ dữ liệu của hệ thống.</span>';
      }
      root.querySelectorAll('[data-sc-cnt]').forEach(function (el) {
        el.textContent = String(sel[el.getAttribute('data-sc-cnt')].size);
      });
    };

    const itemsFor = function (tab) {
      if (tab === 'zoneIds') return getZones().map(function (z) { return { id: z.id, label: z.name + (z.code ? ' (' + z.code + ')' : ''), sub: zoneCoverageText(z) }; });
      if (tab === 'provinceIds') return catalog.map(function (p) { return { id: p.id, label: p.name, sub: '' }; });
      if (tab === 'wardIds') {
        const p = catalog.find(function (x) { return x.id === wardProv; });
        return p ? (p.wards || []).map(function (w) { return { id: w.id, label: w.name, sub: p.name }; }) : [];
      }
      if (tab === 'schoolIds') return (U.schools || []).map(function (s) { return { id: s.id, label: s.name, sub: (s.activeProvinceNames || []).join(', ') }; });
      return (U.branches || []).map(function (b) { return { id: b.id, label: (b.schoolName || '') + ' › ' + b.name, sub: [b.wardName, b.provinceName].filter(Boolean).join(', ') }; });
    };

    const renderList = function () {
      const tb = root.querySelector('#uxScToolbar');
      if (tb) {
        tb.style.gridTemplateColumns = activeTab === 'wardIds' ? '1fr 1fr' : '1fr';
        tb.innerHTML = (activeTab === 'wardIds'
          ? '<select id="uxScWardProv" class="input" aria-label="Chọn tỉnh">' + catalog.map(function (p) { return '<option value="' + esc(p.id) + '"' + (p.id === wardProv ? ' selected' : '') + '>' + esc(p.name) + '</option>'; }).join('') + '</select>'
          : '') + '<input id="uxScSearch" class="input" type="search" placeholder="Tìm nhanh...">';
        const wps = root.querySelector('#uxScWardProv');
        if (wps) wps.onchange = function () { wardProv = wps.value; drawItems(); };
        const ss = root.querySelector('#uxScSearch');
        if (ss) ss.oninput = drawItems;
      }
      drawItems();
    };
    const drawItems = function () {
      const box = root.querySelector('#uxScList');
      if (!box) return;
      const qv = stripAcc((root.querySelector('#uxScSearch') || {}).value || '');
      const items = itemsFor(activeTab).filter(function (it) { return !qv || stripAcc(it.label + ' ' + it.sub).includes(qv) || sel[activeTab].has(it.id); }).slice(0, 400);
      const extraSelectedWards = activeTab === 'wardIds'
        ? Array.from(sel.wardIds).filter(function (wid) { return !items.some(function (it) { return it.id === wid; }); })
        : [];
      box.innerHTML = (items.length || extraSelectedWards.length)
        ? (extraSelectedWards.map(function (wid) {
            return '<label class="ux-zn-check"><input type="checkbox" class="ux-dev-chk" data-sc-item="' + esc(wid) + '" checked><span>' + esc(wardName.get(wid) || wid) + ' <span class="panel-sub">(đã chọn ở tỉnh khác)</span></span></label>';
          }).join('') +
          items.map(function (it) {
            return '<label class="ux-zn-check"><input type="checkbox" class="ux-dev-chk" data-sc-item="' + esc(it.id) + '"' + (sel[activeTab].has(it.id) ? ' checked' : '') + '><span>' + esc(it.label) + (it.sub ? ' <span class="panel-sub">' + esc(it.sub) + '</span>' : '') + '</span></label>';
          }).join(''))
        : '<div class="panel-sub" style="padding:8px">' + (activeTab === 'zoneIds' ? 'Chưa có Vùng quản lý — tạo vùng ở mục 3. Khu vực & Đơn vị.' : 'Không có mục khớp.') + '</div>';
      box.querySelectorAll('[data-sc-item]').forEach(function (inp) {
        inp.addEventListener('change', function () {
          const id = inp.getAttribute('data-sc-item');
          if (inp.checked) sel[activeTab].add(id); else sel[activeTab].delete(id);
          summarize();
        });
      });
    };

    root.querySelectorAll('[data-sc-tab]').forEach(function (btn) {
      btn.onclick = function () {
        activeTab = btn.getAttribute('data-sc-tab');
        root.querySelectorAll('[data-sc-tab]').forEach(function (b) { b.classList.toggle('is-active', b === btn); });
        renderList();
      };
    });
    root.querySelector('#btnScCancel').onclick = core.closeCmisModal;
    root.querySelector('#btnScClearAll').onclick = function () {
      Object.keys(sel).forEach(function (k) { sel[k].clear(); });
      renderList();
      summarize();
    };
    root.querySelector('#btnScSave').onclick = async function () {
      const scopeBody = {};
      Object.keys(sel).forEach(function (k) { scopeBody[k] = Array.from(sel[k]); });
      const isNationwide = Object.keys(scopeBody).every(function (k) { return !scopeBody[k].length; });
      if (isNationwide && user.role !== 'admin') {
        const ok = await core.openDangerConfirmModal({
          title: 'Mở quyền Toàn quốc cho tài khoản "' + user.username + '"',
          targetLabel: user.name + ' (' + user.username + ')',
          consequences: ['Tài khoản sẽ thấy và (nếu là Kỹ thuật vận hành) điều khiển được toàn bộ TV Box của mọi Vùng/Tỉnh.'],
          checks: ['Tôi xác nhận cấp phạm vi Toàn quốc cho tài khoản này.'],
          confirmLabel: 'Cấp Toàn quốc'
        });
        if (!ok) return;
      }
      const res = await core.api('PUT', '/api/users/' + encodeURIComponent(user.id), { scope: scopeBody });
      if (res && res.ok) {
        core.closeCmisModal();
        core.toast('Đã cập nhật phạm vi: ' + ((res.user && res.user.scopeSummary) || 'Toàn quốc'));
        R.usersCache = null;
        core.renderCmisUsersTab(true);
        core.refreshOverview();
      }
    };
    renderList();
    summarize();
  }

  // ==================== BỘ LỌC VÙNG (THIẾT BỊ) & DẢI VÙNG (TỔNG QUAN) ====================
  function zoneOptionsHtml(current, allLabel) {
    const zones = getZones();
    const hasUnz = Boolean(((getUnits().unzoned || {}).stats || {}).branches);
    return '<option value="">' + esc(allLabel) + '</option>' +
      zones.map(function (z) { return '<option value="' + esc(z.id) + '"' + (z.id === current ? ' selected' : '') + '>' + esc(z.name) + '</option>'; }).join('') +
      (hasUnz ? '<option value="__none__"' + (current === '__none__' ? ' selected' : '') + '>Chưa thuộc Vùng nào</option>' : '');
  }

  function syncFleetZoneSelect() {
    const row = document.getElementById('fleetGeoQuickFilterRow');
    if (!row || !core) return;
    const zones = getZones();
    let sel = document.getElementById('fleetZoneSelect');
    if (!sel) {
      sel = document.createElement('select');
      sel.id = 'fleetZoneSelect';
      sel.className = 'input';
      sel.setAttribute('aria-label', 'Lọc theo Vùng quản lý');
      sel.style.cssText = 'min-height:32px;font-size:0.75rem;padding:3px 7px;grid-column:1 / -1';
      row.insertBefore(sel, row.firstChild);
      sel.addEventListener('change', function () {
        core.state.fleetZoneFilter = sel.value || '';
        core.state.fleetPage = 1;
        core.state.renderSigs['deviceList'] = '';
        core.renderAll();
      });
    }
    const cur = core.state.fleetZoneFilter || '';
    const html = zoneOptionsHtml(cur, 'Tất cả Vùng quản lý');
    if (sel._lastHtml !== html) { sel._lastHtml = html; sel.innerHTML = html; }
    sel.value = cur;
    sel.hidden = !zones.length && !cur;
    const fold = document.getElementById('fleetAdvFilterFold');
    if (fold && cur) fold.open = true;
  }

  function syncOverviewZoneStrip() {
    if (!core || UX.activePillar !== 'overview') return;
    const ovSec = document.getElementById('main-tab-overview');
    if (!ovSec) return;
    const zones = getZones();
    let strip = document.getElementById('uxOverviewZoneStrip');
    if (!zones.length) { if (strip) strip.remove(); return; }
    const anchor = ovSec.querySelector('#uxNocKpiRow') || ovSec.querySelector('.cmis-kpis-4');
    if (!anchor || !anchor.parentNode) return;
    if (!strip || strip.parentNode !== anchor.parentNode || strip.previousElementSibling !== anchor) {
      if (!strip) {
        strip = document.createElement('div');
        strip.id = 'uxOverviewZoneStrip';
        strip.className = 'panel ux-ov-zone-strip';
      }
      anchor.insertAdjacentElement('afterend', strip);
    }
    const sorted = zones.slice().sort(function (a, b) {
      const pa = (a.stats && a.stats.boxTotal) ? pct(a.stats.boxOn, a.stats.boxTotal) : 101;
      const pb = (b.stats && b.stats.boxTotal) ? pct(b.stats.boxOn, b.stats.boxTotal) : 101;
      return pa - pb;
    });
    const sig = JSON.stringify(sorted.map(function (z) { return [z.id, z.name, z.color, z.stats && z.stats.boxOn, z.stats && z.stats.boxTotal, z.stats && z.stats.status]; }));
    if (strip._sig === sig) return;
    strip._sig = sig;
    strip.innerHTML =
      '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:8px;flex-wrap:wrap">' +
        '<h3 class="panel-title">Tình trạng theo Vùng quản lý</h3>' +
        '<button type="button" class="dev-mini-btn" id="btnOvZoneReport">Báo cáo khu vực</button>' +
      '</div>' +
      '<div class="ux-ov-zone-grid">' +
        sorted.slice(0, 12).map(function (z) {
          const st = z.stats || {};
          return '<button type="button" class="ux-ov-zone-card" data-ov-zone="' + esc(z.id) + '" style="--zone-color:' + esc(z.color || '#2563eb') + '">' +
            '<div style="display:flex;justify-content:space-between;gap:6px;align-items:center"><b>' + esc(z.name) + '</b><span class="mono">' + (st.boxTotal ? pct(st.boxOn, st.boxTotal) + '%' : '—') + '</span></div>' +
            onlineBarHtml(st.boxOn || 0, st.boxTotal || 0) +
            '<span class="panel-sub">' + num(st.branches) + ' phân hiệu · Box ' + num(st.boxOn) + '/' + num(st.boxTotal) + '</span>' +
          '</button>';
        }).join('') +
      '</div>';
    const rb = document.getElementById('btnOvZoneReport');
    if (rb) rb.onclick = function () { UX.navigate('zoneReport'); };
    strip.querySelectorAll('[data-ov-zone]').forEach(function (b) {
      b.onclick = function () {
        R.selectedZoneId = b.getAttribute('data-ov-zone');
        UX.navigate('zones');
      };
    });
  }

  UX.modules.regions = {
    init: function (c) {
      core = c;
      if (!core.state.fleetZoneFilter) core.state.fleetZoneFilter = '';
      if (core.state.cmisDevicesTable && core.state.cmisDevicesTable.zone === undefined) core.state.cmisDevicesTable.zone = '';
      ensureUnitsHeader();
    },
    activate: activate,
    onRenderAll: function () {
      syncFleetZoneSelect();
      syncOverviewZoneStrip();
      syncUnitsHeaderActions();
      if (UX.activePillar === 'units' && UX.unitsSubView === 'zones') {
        const zPane = document.getElementById('uxZonesPane');
        const active = document.activeElement;
        const typing = active && zPane && zPane.contains(active) && active.tagName === 'INPUT';
        if (zPane && !zPane.hidden && !typing) {
          const sig = JSON.stringify(getZones().map(function (z) { return [z.id, z.name, z.stats]; })) + '|' + JSON.stringify(((getUnits().unzoned || {}).stats) || {});
          if (zPane._sig !== sig) { zPane._sig = sig; renderZonesPane(); }
        }
      }
    },
    openZoneModal: openZoneModal,
    openUserScopeModal: openUserScopeModal,
    zoneOptionsHtml: function (cur, lbl) { return core ? zoneOptionsHtml(cur, lbl) : ''; },
    selectZone: function (zid) { R.selectedZoneId = zid || ''; }
  };

  if (window.__CMIS_CORE__ && typeof UX.bootstrap === 'function') {
    UX.bootstrap();
  }
})();
