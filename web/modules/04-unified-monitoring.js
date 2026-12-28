/* ============================================================================
 * MODULE 4: UNIFIED MONITORING WORKSPACE (PILLAR 4: GIÁM SÁT)
 * - 1 Single Shared Filter Bar synced across ALL 3 Views:
 *     1. Bản đồ & Sơ đồ cây (Bezier Tree + Leaflet GPS Map)
 *     2. Sơ đồ LAN & Ma trận (LAN SVG Topology + 5,000+ Matrix + Architecture)
 *     3. Màn hình trực tiếp (On-Demand TV Wall)
 * - Switching views NEVER loses active Province/Ward/School/Branch/Software/Status/Query filters!
 * ============================================================================ */
(function () {
  'use strict';
  const UX = window.__CMIS_UX__;
  if (!UX) return;

  let core = null;
  let queryDebounceTimer = null;

  function ensureMonitoringHeaderDom() {
    const mapSec = document.getElementById('main-tab-map');
    if (!mapSec || document.getElementById('uxMonitoringHeader')) return;

    const wrap = document.createElement('div');
    wrap.id = 'uxMonitoringHeader';
    wrap.hidden = true;
    wrap.innerHTML =
      '<div class="ux-subbar">' +
        '<div class="ux-subbar-title">' +
          '<h1>Giám sát hệ thống</h1>' +
          '<div class="ux-tabs" role="tablist" aria-label="Chế độ xem Giám sát">' +
            '<button type="button" role="tab" class="ux-tab-btn is-active" data-mon-view="geo">1. Sơ đồ Nhánh Cây Phân Tán (6 Cấp &amp; Bản đồ)</button>' +
            '<button type="button" role="tab" class="ux-tab-btn" data-mon-view="lan">2. Sơ đồ Đấu nối Switch LAN &amp; Ma trận</button>' +
            '<button type="button" role="tab" class="ux-tab-btn" data-mon-view="wall">Màn hình trực tiếp (TV Wall)</button>' +
          '</div>' +
        '</div>' +
        '<div id="uxMonLanSubWrap" class="ux-tabs" hidden>' +
          '<button type="button" class="ux-tab-btn is-active" data-mon-lansub="topo">Sơ đồ dây LAN</button>' +
          '<button type="button" class="ux-tab-btn" data-mon-lansub="matrix">Ma trận 5.000+ Box</button>' +
          '<button type="button" class="ux-tab-btn" data-mon-lansub="arch">Kiến trúc luồng</button>' +
        '</div>' +
      '</div>' +

      '<div id="cmisMonFilterBar" class="ux-mon-bar" aria-label="Bộ lọc chung toàn khu vực Giám sát">' +
        '<div id="uxMonAppSplitBar" class="ux-app-split-bar" style="margin-bottom:8px" role="tablist" aria-label="Tách riêng 2 ứng dụng trong Giám sát">' +
          '<div class="ux-app-split-tabs">' +
            '<button type="button" role="tab" class="ux-app-split-btn is-active" data-mon-app="ALL">Tách riêng 2 ứng dụng <span class="ux-app-split-cnt" id="uxMonAppCntAll">0</span></button>' +
            '<button type="button" role="tab" class="ux-app-split-btn is-cardreader" data-mon-app="TV_BOX">Ứng dụng 1 · PM Quẹt thẻ (CardReader) <span class="ux-app-split-cnt" id="uxMonAppCntCard">0</span></button>' +
            '<button type="button" role="tab" class="ux-app-split-btn is-paluzz" data-mon-app="PALUZZ_BOX">Ứng dụng 2 · PM Chấm công (Paluzz) <span class="ux-app-split-cnt" id="uxMonAppCntPz">0</span></button>' +
          '</div>' +
        '</div>' +
        '<div style="display:flex;align-items:center;gap:7px;flex-wrap:wrap;justify-content:space-between">' +
          '<div style="display:flex;align-items:center;gap:7px;flex-wrap:wrap;flex:1 1 480px;min-width:0">' +
            '<input id="uxMonQuery" class="input" type="search" style="min-height:34px;flex:1 1 190px;max-width:280px;font-size:0.79rem;padding:4px 9px" placeholder="Tìm ID (001..), tên Box, IP...">' +
            '<select id="uxMonZone" class="input" style="min-height:34px;width:auto;max-width:190px;font-size:0.79rem;padding:4px 9px" aria-label="Lọc theo Vùng quản lý"><option value="">Tất cả Vùng</option></select>' +
            '<select id="uxMonHealth" class="input" style="min-height:34px;width:auto;max-width:175px;font-size:0.79rem;padding:4px 9px" aria-label="Lọc theo trạng thái">' +
              '<option value="ALL">Mọi trạng thái</option>' +
              '<option value="ONLINE">Đang bật (Trực tuyến)</option>' +
              '<option value="OFFLINE">Đang tắt (Mất tín hiệu)</option>' +
              '<option value="ALERT">Có cảnh báo / Lỗi</option>' +
            '</select>' +
            '<details class="ux-drop" id="uxMonGeoDrop">' +
              '<summary class="btn btn-sm btn-outline" id="btnUxMonToggleGeo">Địa bàn &amp; Trường ▾</summary>' +
              '<div id="uxMonGeoRow" class="ux-drop-panel">' +
                '<div class="ux-drop-sec">Lọc theo Trường &amp; Phần mềm</div>' +
                '<div style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:7px;margin-bottom:8px">' +
                  '<select id="uxMonSchool" class="input" style="min-height:34px;font-size:0.79rem" aria-label="Lọc theo Trường"><option value="">Tất cả Trường</option></select>' +
                  '<select id="uxMonCat" class="input" style="min-height:34px;font-size:0.79rem" aria-label="Lọc theo phần mềm">' +
                    '<option value="ALL">Tất cả phần mềm</option>' +
                    '<option value="TV_BOX">PM Quẹt thẻ</option>' +
                    '<option value="PALUZZ_BOX">PM Chấm công</option>' +
                  '</select>' +
                '</div>' +
                '<div class="ux-drop-sec">Lọc theo Tỉnh › Xã › Phân hiệu</div>' +
                '<div style="display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:7px">' +
                  '<select id="uxMonProv" class="input" style="min-height:34px;font-size:0.79rem" aria-label="Lọc theo Tỉnh/Thành phố"><option value="">Tất cả Tỉnh / Thành phố</option></select>' +
                  '<select id="uxMonWard" class="input" style="min-height:34px;font-size:0.79rem" aria-label="Lọc theo Xã/Phường"><option value="">Tất cả Xã / Phường</option></select>' +
                  '<select id="uxMonBranch" class="input" style="min-height:34px;font-size:0.79rem" aria-label="Lọc theo Phân hiệu"><option value="">Tất cả Phân hiệu</option></select>' +
                '</div>' +
              '</div>' +
            '</details>' +
            '<span id="uxMonKpiStrip" class="ux-mon-kpis"></span>' +
          '</div>' +
          '<div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap">' +
            '<span id="uxMonMatchSummary" class="panel-sub" style="font-weight:700;font-size:0.75rem">Đồng bộ 3 chế độ</span>' +
            '<button type="button" class="dev-mini-btn" id="btnUxMonClearFilter" hidden>Xóa lọc</button>' +
            '<details class="ux-drop is-right">' +
              '<summary class="btn btn-sm btn-secondary">Tác vụ nhóm lọc ▾</summary>' +
              '<div class="ux-drop-menu">' +
                '<button type="button" class="ux-drop-item" id="btnUxMonBulkFiltered" data-min-role="operator">Điều khiển hàng loạt nhóm này</button>' +
                '<button type="button" class="ux-drop-item" id="btnUxMonOpenDevices">Mở trong mục 2. Thiết bị</button>' +
                '<div class="ux-drop-sep"></div>' +
                '<button type="button" class="ux-drop-item" id="btnUxMonDossier2d">Biên bản Nghiệm thu nhóm lọc</button>' +
                '<button type="button" class="ux-drop-item" id="btnUxMonOpen2dStudio">Quy chuẩn Đấu nối &amp; Cài đặt</button>' +
              '</div>' +
            '</details>' +
          '</div>' +
        '</div>' +
      '</div>';

    mapSec.parentNode.insertBefore(wrap, mapSec);

    wrap.querySelectorAll('[data-mon-view]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        activateView(btn.getAttribute('data-mon-view'));
      });
    });
    wrap.querySelectorAll('[data-mon-lansub]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        UX.monitoringLanSub = btn.getAttribute('data-mon-lansub');
        activateView('lan');
      });
    });
    wrap.querySelectorAll('[data-mon-app]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        UX.monFilter.cat = btn.getAttribute('data-mon-app') || 'ALL';
        applySharedFiltersAndRender();
      });
    });

    document.getElementById('uxMonZone').addEventListener('change', function (e) {
      UX.monFilter.zone = e.target.value || '';
      UX.monFilter.prov = '';
      UX.monFilter.ward = '';
      UX.monFilter.branch = '';
      applySharedFiltersAndRender();
    });
    document.getElementById('uxMonProv').addEventListener('change', function (e) {
      UX.monFilter.prov = e.target.value || '';
      UX.monFilter.ward = '';
      UX.monFilter.branch = '';
      applySharedFiltersAndRender();
    });
    document.getElementById('uxMonWard').addEventListener('change', function (e) {
      UX.monFilter.ward = e.target.value || '';
      UX.monFilter.branch = '';
      applySharedFiltersAndRender();
    });
    document.getElementById('uxMonSchool').addEventListener('change', function (e) {
      UX.monFilter.school = e.target.value || '';
      UX.monFilter.branch = '';
      applySharedFiltersAndRender();
    });
    document.getElementById('uxMonBranch').addEventListener('change', function (e) {
      UX.monFilter.branch = e.target.value || '';
      applySharedFiltersAndRender();
    });
    document.getElementById('uxMonCat').addEventListener('change', function (e) {
      UX.monFilter.cat = e.target.value || 'ALL';
      applySharedFiltersAndRender();
    });
    document.getElementById('uxMonHealth').addEventListener('change', function (e) {
      UX.monFilter.health = e.target.value || 'ALL';
      applySharedFiltersAndRender();
    });
    document.getElementById('uxMonQuery').addEventListener('input', function (e) {
      UX.monFilter.q = e.target.value || '';
      if (queryDebounceTimer) clearTimeout(queryDebounceTimer);
      queryDebounceTimer = setTimeout(applySharedFiltersAndRender, 120);
    });
    document.getElementById('btnUxMonClearFilter').addEventListener('click', function () {
      Object.assign(UX.monFilter, { zone: '', prov: '', ward: '', school: '', branch: '', cat: 'ALL', health: 'ALL', q: '' });
      applySharedFiltersAndRender();
    });
    const btnMon2d = document.getElementById('btnUxMonOpen2dStudio');
    if (btnMon2d) {
      btnMon2d.addEventListener('click', function () {
        if (core && core.openWiringBlueprintModal) core.openWiringBlueprintModal('campus');
      });
    }
    const btnMonDos = document.getElementById('btnUxMonDossier2d');
    if (btnMonDos) {
      btnMonDos.addEventListener('click', function () {
        if (!core || !core.state || !core.state.overview) return;
        const f = UX.monFilter;
        const list = (core.state.overview.devices || []).filter(function (d) {
          if (f.zone && (f.zone === '__none__' ? Boolean(d.zoneId) : d.zoneId !== f.zone)) return false;
          if (f.prov && d.provinceId !== f.prov) return false;
          if (f.ward && d.wardId !== f.ward) return false;
          if (f.school && d.unitSchoolId !== f.school) return false;
          if (f.branch && d.branchId !== f.branch) return false;
          const cat = core.isPaluzzBox(d) ? 'PALUZZ_BOX' : 'TV_BOX';
          if (f.cat && f.cat !== 'ALL' && cat !== f.cat) return false;
          if (f.health === 'ONLINE' && !d.online) return false;
          if (f.health === 'OFFLINE' && d.online) return false;
          if (f.health === 'ALERT' && d.status !== 'down' && d.status !== 'warn' && d.accessibilityEnabled && !(d.systemHomeOsKnown && !d.isDefaultHomeLauncher) && d.allMandatoryPermissionsGranted !== false) return false;
          if (f.q && !core.matchesShortIdOrText(d, f.q, '')) return false;
          return true;
        });
        if (UX.modules.devices && UX.modules.devices.open2dHandoverDossier) {
          UX.modules.devices.open2dHandoverDossier({
            devs: list,
            title: 'Phạm vi Giám sát (' + list.length + ' TV Box)',
            area: 'Biên bản nghiệm thu 2D từ bộ lọc Giám sát hợp nhất'
          });
        }
      });
    }
    document.getElementById('btnUxMonOpenDevices').addEventListener('click', function () {
      const f = UX.monFilter;
      const mappedHealth = f.health === 'ALERT' ? 'WARN' : (f.health || 'ALL');
      if (UX.modules.devices && UX.modules.devices.applyQuickPreset) {
        UX.modules.devices.applyQuickPreset({
          zone: f.zone || '',
          prov: f.prov || '',
          ward: f.ward || '',
          school: f.school || '',
          branch: f.branch || '',
          cat: f.cat || 'ALL',
          health: mappedHealth,
          q: f.q || '',
          subView: 'CONSOLE'
        });
        return;
      }
      core.state.fleetZoneFilter = f.zone || '';
      core.state.fleetProvinceFilter = f.prov || '';
      core.state.fleetWardFilter = f.ward || '';
      core.state.schoolFilter = f.school || '';
      core.state.fleetBranchFilter = f.branch || '';
      core.state.categoryFilter = f.cat || 'ALL';
      core.state.healthFilter = mappedHealth;
      core.state.searchQuery = f.q || '';
      UX.navigate('devices', { devicesSubView: 'CONSOLE' });
    });

    // Đánh dấu hàng bộ lọc cũ của TV Wall để ẩn gọn khi bộ lọc chung đang hoạt động
    const wallSec = document.getElementById('main-tab-wall');
    if (wallSec) {
      const firstFlex = wallSec.querySelector('.panel > div:first-child');
      if (firstFlex) firstFlex.classList.add('wall-legacy-filter-row');
    }
  }

  function populateFilterSelects() {
    if (!core || !core.state.overview) return;
    const U = core.state.overview.cmisUnits || { provinces: [], wards: [], schools: [], branches: [] };
    const f = UX.monFilter;

    const fillSel = function (id, placeholder, list, current) {
      const sel = document.getElementById(id);
      if (!sel) return;
      const html = '<option value="">' + placeholder + '</option>' + list.map(function (x) {
        return '<option value="' + core.escHtml(x.id) + '">' + core.escHtml(x.name) + '</option>';
      }).join('');
      if (sel._lastOptHtml !== html) {
        sel._lastOptHtml = html;
        sel.innerHTML = html;
      }
      sel.value = list.some(function (x) { return x.id === current; }) ? current : '';
    };

    const wardsList = (U.wards || []).filter(function (w) { return !f.prov || w.provinceId === f.prov; });
    const schoolsList = (U.schools || []).filter(function (sc) {
      if (f.ward) {
        return sc.wardId === f.ward || (Array.isArray(sc.activeWardIds) && sc.activeWardIds.includes(f.ward));
      }
      if (f.prov) {
        return sc.headProvinceId === f.prov || (Array.isArray(sc.activeProvinceIds) && sc.activeProvinceIds.includes(f.prov));
      }
      return true;
    });
    const branchesList = (U.branches || []).filter(function (b) {
      if (f.school && b.schoolId !== f.school) return false;
      if (f.ward && b.wardId !== f.ward) return false;
      if (f.prov && b.provinceId !== f.prov) return false;
      return true;
    });

    fillSel('uxMonProv', 'Tất cả Tỉnh / Thành phố', U.provinces || [], f.prov);
    const zSel = document.getElementById('uxMonZone');
    if (zSel) {
      const zHtml = (UX.modules.regions && UX.modules.regions.zoneOptionsHtml) ? UX.modules.regions.zoneOptionsHtml(f.zone || '', 'Tất cả Vùng') : '<option value="">Tất cả Vùng</option>';
      if (zSel._lastOptHtml !== zHtml) { zSel._lastOptHtml = zHtml; zSel.innerHTML = zHtml; }
      zSel.value = f.zone || '';
      zSel.hidden = !(U.zones && U.zones.length) && !f.zone;
    }
    fillSel('uxMonWard', 'Tất cả Xã / Phường', wardsList, f.ward);
    fillSel('uxMonSchool', 'Tất cả Trường', schoolsList, f.school);
    fillSel('uxMonBranch', 'Tất cả Phân hiệu', branchesList, f.branch);

    if (document.getElementById('uxMonCat')) document.getElementById('uxMonCat').value = f.cat || 'ALL';
    if (document.getElementById('uxMonHealth')) document.getElementById('uxMonHealth').value = f.health || 'ALL';
    if (document.getElementById('uxMonQuery') && document.activeElement !== document.getElementById('uxMonQuery')) {
      document.getElementById('uxMonQuery').value = f.q || '';
    }

    const allDevs = core.state.overview.devices || [];
    let monCardTot = 0, monCardOn = 0, monPzTot = 0, monPzOn = 0;
    for (let ai = 0; ai < allDevs.length; ai++) {
      const ad = allDevs[ai];
      if (core.isPaluzzBox(ad)) { monPzTot++; if (ad.online) monPzOn++; }
      else { monCardTot++; if (ad.online) monCardOn++; }
    }
    if (document.getElementById('uxMonAppCntAll')) document.getElementById('uxMonAppCntAll').textContent = (monCardOn + monPzOn) + '/' + allDevs.length;
    if (document.getElementById('uxMonAppCntCard')) document.getElementById('uxMonAppCntCard').textContent = monCardOn + '/' + monCardTot;
    if (document.getElementById('uxMonAppCntPz')) document.getElementById('uxMonAppCntPz').textContent = monPzOn + '/' + monPzTot;
    document.querySelectorAll('[data-mon-app]').forEach(function (btn) {
      btn.classList.toggle('is-active', (btn.getAttribute('data-mon-app') || 'ALL') === (f.cat || 'ALL'));
    });
    const matched = allDevs.filter(function (d) {
      if (f.zone && (f.zone === '__none__' ? Boolean(d.zoneId) : d.zoneId !== f.zone)) return false;
      if (f.prov && d.provinceId !== f.prov) return false;
      if (f.ward && d.wardId !== f.ward) return false;
      if (f.school && d.unitSchoolId !== f.school) return false;
      if (f.branch && d.branchId !== f.branch) return false;
      const cat = core.isPaluzzBox(d) ? 'PALUZZ_BOX' : 'TV_BOX';
      if (f.cat && f.cat !== 'ALL' && cat !== f.cat) return false;
      if (f.health === 'ONLINE' && !d.online) return false;
      if (f.health === 'OFFLINE' && d.online) return false;
      if (f.health === 'ALERT' && d.status !== 'down' && d.status !== 'warn' && d.accessibilityEnabled && !(d.systemHomeOsKnown && !d.isDefaultHomeLauncher) && d.allMandatoryPermissionsGranted !== false) return false;
      if (f.q && !core.matchesShortIdOrText(d, f.q, '')) return false;
      return true;
    });

    const hasGeoFilter = Boolean(f.prov || f.ward || f.branch);
    const geoRow = document.getElementById('uxMonGeoRow');
    const geoBtn = document.getElementById('btnUxMonToggleGeo');
    if (hasGeoFilter && geoRow && geoRow.hidden) {
      geoRow.hidden = false;
      if (geoBtn) geoBtn.setAttribute('aria-expanded', 'true');
    }
    if (geoBtn) {
      geoBtn.textContent = hasGeoFilter ? 'Địa bàn (Đang lọc) ▾' : 'Địa bàn ▾';
    }
    const hasFilter = Boolean(f.zone || f.prov || f.ward || f.school || f.branch || (f.cat && f.cat !== 'ALL') || (f.health && f.health !== 'ALL') || f.q);
    if (document.getElementById('btnUxMonClearFilter')) document.getElementById('btnUxMonClearFilter').hidden = !hasFilter;
    if (document.getElementById('uxMonMatchSummary')) {
      document.getElementById('uxMonMatchSummary').textContent =
        'Đang giám sát ' + core.fmtNumVi(matched.length) + ' / ' + core.fmtNumVi(allDevs.length) + ' TV Box (bộ lọc dùng chung cả 3 chế độ)';
    }
    let mOn = 0;
    let mOff = 0;
    let mWarn = 0;
    let mScanOk = 0;
    let mScanTot = 0;
    for (let i = 0; i < matched.length; i++) {
      const md = matched[i];
      if (md.online) mOn++;
      else mOff++;
      if (md.status === 'down' || md.status === 'warn') mWarn++;
      mScanOk += Number(md.scanOk) || 0;
      mScanTot += Number(md.scanTotal) || 0;
    }
    const kpiEl = document.getElementById('uxMonKpiStrip');
    if (kpiEl) {
      const curH = f.health || 'ALL';
      kpiEl.innerHTML =
        '<button type="button" class="ux-mon-kpi-chip is-ok' + (curH === 'ONLINE' ? ' is-active' : '') + '" data-mon-qhealth="ONLINE" title="Bấm để lọc riêng TV Box đang bật">Bật: ' + core.fmtNumVi(mOn) + '</button>' +
        '<button type="button" class="ux-mon-kpi-chip ' + (mOff > 0 ? 'is-err' : '') + (curH === 'OFFLINE' ? ' is-active' : '') + '" data-mon-qhealth="OFFLINE" title="Bấm để lọc riêng TV Box đang tắt / mất tín hiệu">Tắt: ' + core.fmtNumVi(mOff) + '</button>' +
        (mWarn > 0 || curH === 'ALERT'
          ? '<button type="button" class="ux-mon-kpi-chip is-warn' + (curH === 'ALERT' ? ' is-active' : '') + '" data-mon-qhealth="ALERT" title="Bấm để lọc riêng TV Box có cảnh báo">Cảnh báo: ' + core.fmtNumVi(mWarn) + '</button>'
          : '') +
        (mScanTot > 0 ? '<span class="tag tag-info">Máy quét: ' + core.fmtNumVi(mScanOk) + '/' + core.fmtNumVi(mScanTot) + '</span>' : '');
      kpiEl.querySelectorAll('[data-mon-qhealth]').forEach(function (chip) {
        chip.onclick = function () {
          const targetH = chip.getAttribute('data-mon-qhealth') || 'ALL';
          UX.monFilter.health = (UX.monFilter.health === targetH) ? 'ALL' : targetH;
          applySharedFiltersAndRender();
        };
      });
    }
    const bulkBtn = document.getElementById('btnUxMonBulkFiltered');
    if (bulkBtn) {
      bulkBtn.hidden = !core.canUserMinRole('operator') || matched.length === 0;
      bulkBtn.onclick = function () {
        const ids = matched.map(function (d) { return d.deviceId; });
        if (UX.modules.bulk && UX.modules.bulk.selectIdsAndOpen) {
          UX.modules.bulk.selectIdsAndOpen(ids);
          core.toast('Đã chuyển ' + ids.length + ' TV Box đang giám sát sang Điều khiển hàng loạt.');
        }
      };
    }
  }

  function syncSharedFilterIntoCoreState() {
    if (!core) return;
    const f = UX.monFilter;
    const cm = core.state.cmisMap;
    cm.zoneFilter = f.zone || '';
    cm.p = f.prov || '';
    cm.w = f.ward || '';
    cm.s = f.school || '';
    cm.b = f.branch || '';
    cm.provFilter = f.prov || '';
    cm.wardFilter = f.ward || '';
    cm.schoolFilter = f.school || '';
    cm.branchFilter = f.branch || '';
    cm.sw = f.cat === 'TV_BOX' ? 'CARD' : (f.cat === 'PALUZZ_BOX' ? 'BIO' : 'ALL');
    cm.health = f.health === 'ONLINE' ? 'ONLINE' : (f.health === 'OFFLINE' ? 'OFFLINE' : (f.health === 'ALERT' ? 'ISSUE' : 'ALL'));
    cm.issues = f.health === 'ALERT' || f.health === 'OFFLINE';
    cm.q = f.q || '';

    core.state.wallZoneFilter = f.zone || '';
    core.state.wallProvFilter = f.prov || '';
    core.state.wallWardFilter = f.ward || '';
    core.state.wallSchoolIdFilter = f.school || '';
    core.state.wallBranchFilter = f.branch || '';
    core.state.wallCatFilter = f.cat || 'ALL';
    core.state.wallHealthFilter = f.health || 'ALL';
    core.state.wallOnlyOnline = f.health === 'ONLINE';
    core.state.wallSearchQuery = f.q || '';
    core.state.wallGroupFilter = '';
    core.state.wallPage = 1;
  }

  function applySharedFiltersAndRender() {
    populateFilterSelects();
    syncSharedFilterIntoCoreState();
    if (UX.activePillar !== 'monitoring') return;
    if (UX.monitoringView === 'wall') {
      core.state.renderSigs['tvWallGrid'] = '';
      core.renderAll();
    } else {
      core.renderCmisMapTab();
    }
  }

  function activateView(viewMode) {
    if (!core) return;
    ensureMonitoringHeaderDom();
    const v = ['geo', 'lan', 'wall'].includes(viewMode) ? viewMode : 'geo';
    UX.monitoringView = v;
    UX.activeNavRoute = v === 'wall' ? 'wall' : 'map';
    document.documentElement.setAttribute('data-ux-route', UX.activeNavRoute);

    const hdr = document.getElementById('uxMonitoringHeader');
    const mapSec = document.getElementById('main-tab-map');
    const wallSec = document.getElementById('main-tab-wall');
    const lanSubWrap = document.getElementById('uxMonLanSubWrap');

    if (hdr) {
      hdr.hidden = false;
      const h1 = hdr.querySelector('.ux-subbar-title h1');
      if (h1) h1.textContent = v === 'wall' ? 'Màn hình trực tiếp (TV Wall)' : 'Sơ đồ kết nối & Hạ tầng mạng';
    }
    if (lanSubWrap) lanSubWrap.hidden = v !== 'lan';

    document.querySelectorAll('#uxMonitoringHeader [data-mon-view]').forEach(function (btn) {
      btn.classList.toggle('is-active', btn.getAttribute('data-mon-view') === v);
    });
    document.querySelectorAll('#uxMonLanSubWrap [data-mon-lansub]').forEach(function (btn) {
      btn.classList.toggle('is-active', btn.getAttribute('data-mon-lansub') === UX.monitoringLanSub);
    });

    populateFilterSelects();
    syncSharedFilterIntoCoreState();

    if (v === 'wall') {
      if (mapSec) mapSec.hidden = true;
      if (wallSec) wallSec.hidden = false;
      core.state.mainTab = 'wall';
      core.state.renderSigs['tvWallGrid'] = '';
      core.renderAll();
      core.syncWallStreamControlsUi();
    } else {
      if (core.state.wallLiveStreamActive || core.state.wallManualLiveIds.size > 0) {
        core.stopAllWallLiveStreams(false);
      }
      if (wallSec) wallSec.hidden = true;
      if (mapSec) mapSec.hidden = false;
      core.state.mainTab = 'map';
      const targetMapMode = (v === 'geo') ? 'geo' : (UX.monitoringLanSub === 'matrix' ? 'matrix' : (UX.monitoringLanSub === 'arch' ? 'arch' : 'full'));
      if (core.state.cmisMap.viewMode !== targetMapMode) {
        core.state.cmisMap.viewMode = targetMapMode;
        if (core.destroyCmisLeafletMap) core.destroyCmisLeafletMap();
        if (mapSec) mapSec.innerHTML = '';
      }
      core.renderCmisMapTab();
      if (v === 'geo') {
        setTimeout(function () {
          if (core.state.cmisMap.leaflet) core.state.cmisMap.leaflet.invalidateSize();
        }, 90);
      }
    }
  }

  UX.modules.monitoring = {
    init: function (c) {
      core = c;
      ensureMonitoringHeaderDom();
    },
    activate: activateView,
    setScopeAndOpen: function (scope) {
      const sc = scope || {};
      UX.monFilter.zone = sc.zone !== undefined ? sc.zone : '';
      UX.monFilter.prov = sc.prov !== undefined ? sc.prov : '';
      UX.monFilter.ward = sc.ward !== undefined ? sc.ward : '';
      UX.monFilter.school = sc.school !== undefined ? sc.school : '';
      UX.monFilter.branch = sc.branch !== undefined ? sc.branch : '';
      if (sc.cat !== undefined) UX.monFilter.cat = sc.cat;
      if (sc.health !== undefined) UX.monFilter.health = sc.health;
      if (sc.q !== undefined) UX.monFilter.q = sc.q;
      UX.navigate('monitoring', { monitoringView: sc.view || 'geo' });
    },
    syncFromMapState: function () {
      if (!core || !core.state || !core.state.cmisMap) return;
      const cm = core.state.cmisMap;
      UX.monFilter.zone = cm.zoneFilter || '';
      UX.monFilter.prov = cm.p || '';
      UX.monFilter.ward = cm.w || '';
      UX.monFilter.school = cm.s || '';
      UX.monFilter.branch = (cm.b && cm.b !== '__UNASSIGNED__') ? cm.b : '';
      populateFilterSelects();
    },
    onRenderAll: function () {
      if (UX.activePillar === 'monitoring') {
        populateFilterSelects();
      }
    }
  };
})();
