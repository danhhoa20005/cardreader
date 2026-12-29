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
  const SAVED_VIEWS_KEY = 'cmis_v5_saved_views';

  const devScope = {
    techFacet: 'ALL',        // ALL | NO_PERM | NO_ACCT | NO_BRANCH | SCAN_ERR | PENDING_SYNC | STOPPED | OLD_APK
    sortOrder: 'default',    // default | priority_err | offline_longest | pending_desc | id_asc | unit_asc | ver_asc
    siteHealthFilter: 'ALL', // ALL | DOWN_ALL | PARTIAL_WARN | HEALTHY_100
    sitePage: 1,
    sitePerPage: 24,
    showSyntaxHelp: false,
    showSavePresetForm: false,
    forceExpandOnBoxGuide: false,
    showSites2dBlueprint: false
  };

  function getPendingRecordsCount(d) {
    if (!d) return 0;
    return (Number(d.pendingCheckInCount) || 0) + (Number(d.offlinePendingCards) || 0) +
      (Number(d.offlinePendingCount) || 0) + (Number(d.pendingLogsCount) || 0) + (d.pendingConfigSync ? 1 : 0);
  }

  function isDeviceMissingPermissions(d) {
    return Boolean(d && d.accessibilityEnabled === false);
  }

  function isDeviceScannerDegraded(d) {
    if (!d || !d.online) return false;
    const isPz = core && core.isPaluzzBox ? core.isPaluzzBox(d) : false;
    const sTot = isPz
      ? (Number(d.fkTerminalsTotal != null ? d.fkTerminalsTotal : d.scanTotal) || 0)
      : (Number(d.scanTotal != null ? d.scanTotal : d.usbScannersCount) || 0);
    const sOk = isPz
      ? (Number(d.fkTerminalsConnected != null ? d.fkTerminalsConnected : d.scanOk) || 0)
      : (Number(d.usbScannersCount != null ? d.usbScannersCount : d.scanOk) || 0);
    return sTot === 0 || sOk === 0 || sOk < sTot;
  }

  function isDeviceAutoRediscovering(d) {
    if (!d || !d.online) return false;
    const rdMin = Number(d.autoRediscoveryIntervalMin) || 0;
    return rdMin > 0 && ((Number(d.recentDisconnectCount30m) || 0) > 0 || isDeviceScannerDegraded(d));
  }

  function matchesTechFacet(d, facetKey) {
    const f = facetKey || devScope.techFacet || 'ALL';
    if (!d || f === 'ALL') return true;
    if (f === 'NO_PERM') return isDeviceMissingPermissions(d);
    if (f === 'NO_ACCT') return !Boolean(d.loggedInUser || (d.config && d.config.username));
    if (f === 'NO_BRANCH') return !d.branchId;
    if (f === 'SCAN_ERR') return isDeviceScannerDegraded(d);
    if (f === 'PENDING_SYNC') return getPendingRecordsCount(d) > 0;
    if (f === 'PIN_LOCKED') return Boolean(d.pinLocked);
    if (f === 'AUTO_REDISCOVER') return isDeviceAutoRediscovering(d);
    if (f === 'STOPPED') return Boolean(d.online && core && core.isPaluzzBox(d) && !d.attendanceRunning);
    if (f === 'OLD_APK') return Boolean(!(core && core.isDeviceV2UpdateLocked && core.isDeviceV2UpdateLocked(d)) && d.updateAvailable);
    return true;
  }

  function compareSemverLoose(va, vb) {
    const pa = String(va || '0.0.0').replace(/^v/i, '').split('.').map(function (x) { return parseInt(x, 10) || 0; });
    const pb = String(vb || '0.0.0').replace(/^v/i, '').split('.').map(function (x) { return parseInt(x, 10) || 0; });
    for (let i = 0; i < 3; i++) {
      if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) - (pb[i] || 0);
    }
    return 0;
  }

  function getDeviceUrgencyScore(d) {
    if (!d) return 99;
    if (d.maintenance) return 80;
    if (!d.online) return 10;
    if (isDeviceScannerDegraded(d)) return 20;
    if (isDeviceMissingPermissions(d)) return 25;
    if (getPendingRecordsCount(d) > 0) return 30;
    if (!d.branchId || !Boolean(d.loggedInUser || (d.config && d.config.username))) return 35;
    if (d.status === 'warn') return 40;
    return 60;
  }

  function compareDevicesByScopeSort(a, b) {
    const ord = devScope.sortOrder || 'default';
    const seqDiff = (Number(a.seqNum) || 999999) - (Number(b.seqNum) || 999999);
    if (ord === 'id_asc') return seqDiff;
    if (ord === 'offline_longest') {
      if (Boolean(a.online) !== Boolean(b.online)) return a.online ? 1 : -1;
      const ta = Number(a.lastSeenMs) || 0;
      const tb = Number(b.lastSeenMs) || 0;
      if (ta !== tb) return ta - tb;
      return seqDiff;
    }
    if (ord === 'pending_desc') {
      const pa = getPendingRecordsCount(a);
      const pb = getPendingRecordsCount(b);
      if (pa !== pb) return pb - pa;
      return seqDiff;
    }
    if (ord === 'unit_asc') {
      const ua = [a.provinceName, a.wardName, a.schoolName || a.schoolGroup, a.branchName, a.deviceName].filter(Boolean).join(' › ');
      const ub = [b.provinceName, b.wardName, b.schoolName || b.schoolGroup, b.branchName, b.deviceName].filter(Boolean).join(' › ');
      const cmp = ua.localeCompare(ub, 'vi');
      return cmp !== 0 ? cmp : seqDiff;
    }
    if (ord === 'ver_asc') {
      const cmpV = compareSemverLoose(a.appVersion || a.versionName, b.appVersion || b.versionName);
      return cmpV !== 0 ? cmpV : seqDiff;
    }
    // priority_err hoặc default trên bảng lớn
    const sa = getDeviceUrgencyScore(a);
    const sb = getDeviceUrgencyScore(b);
    if (sa !== sb) return sa - sb;
    return seqDiff;
  }

  function syncGlobalCoreFilterHooks() {
    window.__CMIS_UX_FILTER_SIG__ = devScope.techFacet + '|' + devScope.sortOrder;
    window.__CMIS_UX_DEVICE_PREDICATE__ = devScope.techFacet === 'ALL'
      ? null
      : function (d) { return matchesTechFacet(d, devScope.techFacet); };
    window.__CMIS_UX_FLAT_SORT_ACTIVE__ = devScope.sortOrder !== 'default';
    window.__CMIS_UX_DEVICE_SORTER__ = devScope.sortOrder === 'default' ? null : compareDevicesByScopeSort;
  }

  function classifyDeviceSetupZoneLocal(d) {
    if (core && typeof core.describeDeviceSetupZone === 'function') {
      return core.describeDeviceSetupZone(d);
    }
    const hasBranch = Boolean(d && d.branchId);
    const isFullySetup = Boolean(d && d.approved !== false && hasBranch);
    return {
      zone: isFullySetup ? 'SETUP_DONE' : 'UNSETUP',
      isFullySetup: isFullySetup,
      isBlankNew: !hasBranch,
      isMissingInfo: !isFullySetup,
      shortBadge: isFullySetup ? 'Máy cũ · Đang vận hành' : 'Máy mới · Chờ gán'
    };
  }

  function mapHealthToTableStatus(h) {
    if (h === 'ONLINE') return 'ok';
    if (h === 'OFFLINE') return 'down';
    if (h === 'UNSETUP') return 'pending';
    if (h === 'SETUP_DONE') return 'setup_done';
    if (h === 'MAINT') return 'maint';
    if (h === 'WARN') return 'warn';
    return '';
  }

  function mapTableStatusToHealth(st) {
    if (st === 'ok') return 'ONLINE';
    if (st === 'down') return 'OFFLINE';
    if (st === 'pending') return 'UNSETUP';
    if (st === 'setup_done') return 'SETUP_DONE';
    if (st === 'maint') return 'MAINT';
    if (st === 'warn') return 'WARN';
    return 'ALL';
  }

  function getUnifiedFilterState() {
    if (!core || !core.state) {
      return { zone: '', prov: '', ward: '', school: '', branch: '', health: 'ALL', cat: 'ALL', q: '', facet: 'ALL', sort: 'default' };
    }
    const s = core.state;
    const T = s.cmisDevicesTable || {};
    const isTbl = UX.devicesSubView === 'TABLE';
    return {
      zone: isTbl ? (T.zone || '') : (s.fleetZoneFilter || ''),
      prov: isTbl ? (T.prov || '') : (s.fleetProvinceFilter || ''),
      ward: isTbl ? (T.ward || '') : (s.fleetWardFilter || ''),
      school: isTbl ? (T.school || '') : (s.schoolFilter || ''),
      branch: isTbl ? (T.branch || '') : (s.fleetBranchFilter || ''),
      health: isTbl ? mapTableStatusToHealth(T.status || '') : (s.healthFilter || 'ALL'),
      cat: isTbl ? (T.cat || 'ALL') : (s.categoryFilter || 'ALL'),
      q: isTbl ? (T.q || '') : (s.searchQuery || ''),
      facet: devScope.techFacet || 'ALL',
      sort: devScope.sortOrder || 'default'
    };
  }

  function writeUnifiedFilterState(patch, opts) {
    if (!core || !core.state) return;
    const cur = Object.assign(getUnifiedFilterState(), patch || {});
    const s = core.state;
    if (!s.cmisDevicesTable) {
      s.cmisDevicesTable = { status: '', zone: '', prov: '', ward: '', school: '', branch: '', cat: 'ALL', q: '', page: 1, perPage: 50 };
    }
    const T = s.cmisDevicesTable;

    s.fleetZoneFilter = cur.zone || '';
    s.fleetProvinceFilter = cur.prov || '';
    s.fleetWardFilter = cur.ward || '';
    s.schoolFilter = cur.school || '';
    s.fleetBranchFilter = cur.branch || '';
    s.healthFilter = cur.health === 'WARN' ? 'ALL' : (cur.health || 'ALL');
    s.categoryFilter = cur.cat || 'ALL';
    s.searchQuery = cur.q || '';
    s.fleetPage = 1;

    T.zone = cur.zone || '';
    T.prov = cur.prov || '';
    T.ward = cur.ward || '';
    T.school = cur.school || '';
    T.branch = cur.branch || '';
    T.status = mapHealthToTableStatus(cur.health);
    T.cat = cur.cat || 'ALL';
    T.q = cur.q || '';
    T.page = 1;

    devScope.techFacet = cur.facet || 'ALL';
    devScope.sortOrder = cur.sort || 'default';
    devScope.sitePage = 1;
    syncGlobalCoreFilterHooks();

    // Đồng bộ ô tìm kiếm cột trái & bảng 5.000+ để không bao giờ lệch trạng thái
    const fInp = document.getElementById('fleetSearchInput');
    if (fInp && document.activeElement !== fInp) fInp.value = cur.q || '';
    const tInp = document.getElementById('cmisDevTblQ');
    if (tInp && document.activeElement !== tInp) tInp.value = cur.q || '';

    s.renderSigs['deviceList'] = '';
    const bar = document.getElementById('uxDevicesQuickToolbar');
    if (bar) bar._sig = '';
    const sWrap = document.getElementById('uxDevicesSitesMatrixWrap');
    if (sWrap) sWrap._sig = '';

    if (!opts || opts.render !== false) {
      core.renderAll();
    }
  }

  function matchesUnifiedLocationAndStatus(d, st, ignoreFacet) {
    if (!d || !core) return false;
    const cat = core.isPaluzzBox(d) ? 'PALUZZ_BOX' : 'TV_BOX';
    if (st.zone && (st.zone === '__none__' ? Boolean(d.zoneId) : d.zoneId !== st.zone)) return false;
    if (st.prov && d.provinceId !== st.prov) return false;
    if (st.ward && d.wardId !== st.ward) return false;
    if (st.school && d.unitSchoolId !== st.school && d.schoolGroup !== st.school && d.schoolName !== st.school) return false;
    if (st.branch && d.branchId !== st.branch) return false;
    if (st.cat && st.cat !== 'ALL' && cat !== st.cat) return false;
    if (st.health === 'ONLINE' && !d.online) return false;
    if (st.health === 'OFFLINE' && d.online) return false;
    if (st.health === 'UNSETUP' && classifyDeviceSetupZoneLocal(d).isFullySetup) return false;
    if (st.health === 'SETUP_DONE' && !classifyDeviceSetupZoneLocal(d).isFullySetup) return false;
    if (st.health === 'MAINT' && !d.maintenance) return false;
    if (st.health === 'WARN' && d.status !== 'warn') return false;
    if (!ignoreFacet && !matchesTechFacet(d, st.facet)) return false;
    if (st.q && !core.matchesShortIdOrText(d, st.q, '')) return false;
    return true;
  }

  function getFilteredDevicesList(ignoreFacet) {
    if (!core || !core.state || !core.state.overview) return [];
    const devs = Array.isArray(core.state.overview.devices) ? core.state.overview.devices : [];
    const st = getUnifiedFilterState();
    const out = devs.filter(function (d) { return matchesUnifiedLocationAndStatus(d, st, Boolean(ignoreFacet)); });
    if (st.sort && st.sort !== 'default') {
      out.sort(compareDevicesByScopeSort);
    } else {
      out.sort(function (a, b) {
        return getDeviceUrgencyScore(a) - getDeviceUrgencyScore(b) || ((Number(a.seqNum) || 999999) - (Number(b.seqNum) || 999999));
      });
    }
    return out;
  }

  function getSavedFilterPresets() {
    try {
      const raw = localStorage.getItem(SAVED_VIEWS_KEY);
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed.slice(0, 16) : [];
    } catch (_) {
      return [];
    }
  }

  function saveFilterPresetsList(arr) {
    try {
      localStorage.setItem(SAVED_VIEWS_KEY, JSON.stringify((arr || []).slice(0, 16)));
    } catch (_) {}
  }

  function saveCurrentFilterPreset(name) {
    const cleanName = String(name || '').trim().slice(0, 48);
    if (!cleanName) return null;
    const cur = getUnifiedFilterState();
    const list = getSavedFilterPresets().filter(function (x) { return x && x.name !== cleanName; });
    const item = {
      id: 'sv_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 6),
      name: cleanName,
      subView: UX.devicesSubView === 'ASSIGN' ? 'CONSOLE' : (UX.devicesSubView || 'CONSOLE'),
      siteHealthFilter: devScope.siteHealthFilter || 'ALL',
      filter: cur
    };
    list.unshift(item);
    saveFilterPresetsList(list);
    return item;
  }

  function deleteSavedFilterPreset(id) {
    const list = getSavedFilterPresets().filter(function (x) { return x && x.id !== id; });
    saveFilterPresetsList(list);
  }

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
        const sitesBtn = document.createElement('button');
        sitesBtn.id = 'btnFleetSubModeSites';
        sitesBtn.type = 'button';
        sitesBtn.className = 'box-mode-btn';
        sitesBtn.innerHTML = 'Theo Điểm / Phân hiệu <span id="uxSitesSubCount" class="ux-tab-pill" hidden>0</span>';
        sitesBtn.addEventListener('click', function () {
          UX.navigate('devices', { devicesSubView: 'SITES' });
        });
        if (oldTableBtn && oldTableBtn.parentNode === switchWrap) {
          switchWrap.insertBefore(sitesBtn, oldTableBtn);
        } else {
          switchWrap.appendChild(sitesBtn);
        }

        const assignBtn = document.createElement('button');
        assignBtn.id = 'btnFleetSubModeAssign';
        assignBtn.type = 'button';
        assignBtn.className = 'box-mode-btn';
        assignBtn.setAttribute('data-min-role', 'operator');
        assignBtn.innerHTML = 'Box chưa cài thông tin <span id="uxAssignSubCount" class="ux-tab-pill" hidden>0</span>';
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

  function ensureDevicesSitesMatrixWrap() {
    const fleetSec = document.getElementById('main-tab-fleet');
    if (!fleetSec || document.getElementById('uxDevicesSitesMatrixWrap')) return;
    const wrap = document.createElement('div');
    wrap.id = 'uxDevicesSitesMatrixWrap';
    wrap.className = 'ux-sites-matrix-wrap';
    wrap.hidden = true;
    const tblWrap = document.getElementById('cmisDevicesTableModeWrap');
    const splitWrap = document.getElementById('fleetConsoleSplitWrap');
    const anchor = tblWrap || splitWrap;
    if (anchor && anchor.parentNode) {
      anchor.parentNode.insertBefore(wrap, anchor);
    } else {
      fleetSec.appendChild(wrap);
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

  function buildScopeOptionsData(devs, st) {
    const U = (core.state.overview && core.state.overview.cmisUnits) || {};
    const zones = Array.isArray(U.zones) ? U.zones : [];
    const provMap = new Map();
    const wardMap = new Map();
    const schoolMap = new Map();
    const branchMap = new Map();

    (Array.isArray(U.provinces) ? U.provinces : []).forEach(function (p) {
      if (p && p.id) provMap.set(p.id, { id: p.id, name: p.name || p.id, zoneId: p.zoneId || '', on: 0, tot: 0 });
    });
    (Array.isArray(U.wards) ? U.wards : []).forEach(function (w) {
      if (w && w.id) wardMap.set(w.id, { id: w.id, name: w.name || w.id, provinceId: w.provinceId || '', zoneId: w.zoneId || '', on: 0, tot: 0 });
    });
    (Array.isArray(U.schools) ? U.schools : []).forEach(function (sc) {
      if (sc && sc.id) schoolMap.set(sc.id, { id: sc.id, name: sc.name || sc.id, provinceIds: new Set(), wardIds: new Set(), zoneIds: new Set(), on: 0, tot: 0 });
    });
    (Array.isArray(U.branches) ? U.branches : []).forEach(function (br) {
      if (!br || !br.id) return;
      branchMap.set(br.id, {
        id: br.id,
        name: (br.schoolName ? (br.schoolName + ' › ') : '') + (br.name || br.id),
        shortName: br.name || br.id,
        schoolId: br.schoolId || '',
        provinceId: br.provinceId || '',
        wardId: br.wardId || '',
        zoneId: br.zoneId || '',
        on: 0,
        tot: 0
      });
      if (br.schoolId && schoolMap.has(br.schoolId)) {
        const scObj = schoolMap.get(br.schoolId);
        if (br.provinceId) scObj.provinceIds.add(br.provinceId);
        if (br.wardId) scObj.wardIds.add(br.wardId);
        if (br.zoneId) scObj.zoneIds.add(br.zoneId);
      }
    });

    devs.forEach(function (d) {
      if (!d) return;
      if (d.provinceId) {
        if (!provMap.has(d.provinceId)) provMap.set(d.provinceId, { id: d.provinceId, name: d.provinceName || d.provinceId, zoneId: d.zoneId || '', on: 0, tot: 0 });
        const p = provMap.get(d.provinceId);
        p.tot++;
        if (d.online) p.on++;
      }
      if (d.wardId) {
        if (!wardMap.has(d.wardId)) wardMap.set(d.wardId, { id: d.wardId, name: d.wardName || d.wardId, provinceId: d.provinceId || '', zoneId: d.zoneId || '', on: 0, tot: 0 });
        const w = wardMap.get(d.wardId);
        w.tot++;
        if (d.online) w.on++;
      }
      const scKey = d.unitSchoolId || d.schoolGroup || '';
      if (scKey) {
        if (!schoolMap.has(scKey)) {
          schoolMap.set(scKey, { id: scKey, name: d.schoolName || d.schoolGroup || scKey, provinceIds: new Set(), wardIds: new Set(), zoneIds: new Set(), on: 0, tot: 0 });
        }
        const sc = schoolMap.get(scKey);
        if (d.provinceId) sc.provinceIds.add(d.provinceId);
        if (d.wardId) sc.wardIds.add(d.wardId);
        if (d.zoneId) sc.zoneIds.add(d.zoneId);
        sc.tot++;
        if (d.online) sc.on++;
      }
      if (d.branchId) {
        if (!branchMap.has(d.branchId)) {
          branchMap.set(d.branchId, {
            id: d.branchId,
            name: (d.schoolName ? (d.schoolName + ' › ') : '') + (d.branchName || d.branchId),
            shortName: d.branchName || d.branchId,
            schoolId: d.unitSchoolId || '',
            provinceId: d.provinceId || '',
            wardId: d.wardId || '',
            zoneId: d.zoneId || '',
            on: 0,
            tot: 0
          });
        }
        const br = branchMap.get(d.branchId);
        br.tot++;
        if (d.online) br.on++;
      }
    });

    const sortByName = function (a, b) { return String(a.name || '').localeCompare(String(b.name || ''), 'vi'); };
    const provList = Array.from(provMap.values()).filter(function (p) {
      if (!st.zone) return true;
      if (st.zone === '__none__') return !p.zoneId;
      return !p.zoneId || p.zoneId === st.zone || p.id === st.prov;
    }).sort(sortByName);

    const wardList = Array.from(wardMap.values()).filter(function (w) {
      if (st.prov && w.provinceId !== st.prov && w.id !== st.ward) return false;
      if (st.zone && st.zone !== '__none__' && w.zoneId && w.zoneId !== st.zone && w.id !== st.ward) return false;
      return true;
    }).sort(sortByName);

    const schoolList = Array.from(schoolMap.values()).filter(function (sc) {
      if (sc.id === st.school) return true;
      if (st.ward && sc.wardIds.size > 0 && !sc.wardIds.has(st.ward)) return false;
      if (st.prov && sc.provinceIds.size > 0 && !sc.provinceIds.has(st.prov)) return false;
      if (st.zone && st.zone !== '__none__' && sc.zoneIds.size > 0 && !sc.zoneIds.has(st.zone)) return false;
      return true;
    }).sort(sortByName);

    const branchList = Array.from(branchMap.values()).filter(function (br) {
      if (br.id === st.branch) return true;
      if (st.school && br.schoolId !== st.school) return false;
      if (st.ward && br.wardId !== st.ward) return false;
      if (st.prov && br.provinceId !== st.prov) return false;
      if (st.zone && (st.zone === '__none__' ? Boolean(br.zoneId) : (br.zoneId && br.zoneId !== st.zone))) return false;
      return true;
    }).sort(sortByName);

    return { zones: zones, provMap: provMap, wardMap: wardMap, schoolMap: schoolMap, branchMap: branchMap, provList: provList, wardList: wardList, schoolList: schoolList, branchList: branchList };
  }

  const TECH_FACET_DEFS = [
    { key: 'ALL', label: 'Mọi tiêu chí kỹ thuật' },
    { key: 'NO_PERM', label: 'Thiếu Toàn quyền / Trợ năng' },
    { key: 'NO_ACCT', label: 'Chưa nạp Tài khoản' },
    { key: 'NO_BRANCH', label: 'Chưa gán Phân hiệu' },
    { key: 'SCAN_ERR', label: 'Rớt / Thiếu Máy quét' },
    { key: 'PENDING_SYNC', label: 'Tồn dữ liệu Offline' },
    { key: 'PIN_LOCKED', label: 'Đang khóa Mã PIN' },
    { key: 'AUTO_REDISCOVER', label: 'Đang tự dò lại máy (1-30p)' },
    { key: 'STOPPED', label: 'Dừng trực 24/7' },
    { key: 'OLD_APK', label: 'Bản APK cũ' }
  ];

  function aggregateSitesForDevices(filteredDevs) {
    const map = new Map();
    const U = (core && core.state.overview && core.state.overview.cmisUnits) || {};
    const zoneNameMap = new Map();
    (Array.isArray(U.zones) ? U.zones : []).forEach(function (z) {
      if (z && z.id) zoneNameMap.set(z.id, z.name || z.id);
    });

    (filteredDevs || []).forEach(function (d) {
      if (!d) return;
      const siteKey = d.branchId
        ? ('br:' + d.branchId)
        : (d.unitSchoolId ? ('sc:' + d.unitSchoolId) : (d.schoolGroup ? ('grp:' + d.schoolGroup) : '__UNASSIGNED_SITE__'));
      if (!map.has(siteKey)) {
        const isUn = siteKey === '__UNASSIGNED_SITE__';
        const title = d.branchId
          ? ([d.schoolName, d.branchName].filter(Boolean).join(' › ') || d.branchName || d.branchId)
          : (d.schoolName || d.schoolGroup || 'Chưa gán Điểm / Phân hiệu');
        const zName = d.zoneName || (d.zoneId ? (zoneNameMap.get(d.zoneId) || '') : '');
        const area = [zName, d.provinceName, d.wardName].filter(Boolean).join(' › ') || (isUn ? 'Thiết bị mới chưa phân bổ địa bàn' : 'Chờ gán địa bàn 4 cấp');
        map.set(siteKey, {
          key: siteKey,
          isUnassigned: isUn,
          branchId: d.branchId || '',
          schoolId: d.unitSchoolId || d.schoolGroup || '',
          wardId: d.wardId || '',
          provinceId: d.provinceId || '',
          zoneId: d.zoneId || '',
          title: title,
          area: area,
          devs: [],
          total: 0,
          online: 0,
          offline: 0,
          maint: 0,
          noA11y: 0,
          noPerm: 0,
          scanErr: 0,
          pendingRecords: 0,
          siteHealth: 'HEALTHY_100'
        });
      }
      const st = map.get(siteKey);
      st.devs.push(d);
      st.total++;
      if (d.online) st.online++;
      else st.offline++;
      if (d.maintenance) st.maint++;
      if (!d.accessibilityEnabled) st.noA11y++;
      if (isDeviceMissingPermissions(d)) st.noPerm++;
      if (isDeviceScannerDegraded(d)) st.scanErr++;
      st.pendingRecords += getPendingRecordsCount(d);
    });

    const counts = { total: 0, downAll: 0, partialWarn: 0, healthy100: 0, maint: 0 };
    const sites = Array.from(map.values());
    sites.forEach(function (st) {
      counts.total++;
      if (st.total > 0 && st.maint === st.total) {
        st.siteHealth = 'MAINT';
        counts.maint++;
      } else if (st.total > 0 && st.online === 0) {
        st.siteHealth = 'DOWN_ALL';
        counts.downAll++;
      } else if (st.online < st.total || st.noPerm > 0 || st.scanErr > 0 || st.pendingRecords > 0 || st.isUnassigned) {
        st.siteHealth = 'PARTIAL_WARN';
        counts.partialWarn++;
      } else {
        st.siteHealth = 'HEALTHY_100';
        counts.healthy100++;
      }
      st.devs.sort(compareDevicesByScopeSort);
    });

    const rankMap = { DOWN_ALL: 0, PARTIAL_WARN: 1, HEALTHY_100: 2, MAINT: 3 };
    sites.sort(function (a, b) {
      const ra = rankMap[a.siteHealth] !== undefined ? rankMap[a.siteHealth] : 4;
      const rb = rankMap[b.siteHealth] !== undefined ? rankMap[b.siteHealth] : 4;
      if (ra !== rb) return ra - rb;
      if (a.offline !== b.offline) return b.offline - a.offline;
      return a.title.localeCompare(b.title, 'vi');
    });

    return { sites: sites, counts: counts };
  }

  function renderDevicesSitesMatrix() {
    if (!core || !core.state || !core.state.overview) return;
    ensureDevicesSitesMatrixWrap();
    const wrap = document.getElementById('uxDevicesSitesMatrixWrap');
    if (!wrap) return;
    if (UX.devicesSubView !== 'SITES') {
      wrap.hidden = true;
      return;
    }
    wrap.hidden = false;

    const filteredDevs = getFilteredDevicesList(false);
    const agg = aggregateSitesForDevices(filteredDevs);
    const allSites = agg.sites;
    const C = agg.counts;
    const curSH = devScope.siteHealthFilter || 'ALL';
    const visibleSites = curSH === 'ALL'
      ? allSites
      : allSites.filter(function (s) { return s.siteHealth === curSH; });

    const per = Math.max(12, Number(devScope.sitePerPage) || 24);
    const totPages = Math.max(1, Math.ceil(visibleSites.length / per));
    if (devScope.sitePage > totPages) devScope.sitePage = totPages;
    if (devScope.sitePage < 1) devScope.sitePage = 1;
    const pageSites = visibleSites.slice((devScope.sitePage - 1) * per, devScope.sitePage * per);

    const canOp = core.canUserMinRole('operator');
    const selectedBulkSet = new Set(
      (UX.modules.bulk && UX.modules.bulk.getSelectedIds) ? UX.modules.bulk.getSelectedIds() : []
    );
    const esc = core.escHtml;
    const num = core.fmtNumVi;

    const curFltSt = getUnifiedFilterState();
    const unsetupInSites = filteredDevs.filter(function (d) { return !classifyDeviceSetupZoneLocal(d).isFullySetup; });
    const blankInSites = unsetupInSites.filter(function (d) { return classifyDeviceSetupZoneLocal(d).isBlankNew; }).length;
    const sitesUnsetupZoneHtml = (curFltSt && curFltSt.health === 'SETUP_DONE')
      ? ''
      : (unsetupInSites.length === 0
          ? ('<div id="uxSitesZonePending" class="ux-ov-zone-panel is-pending is-empty-clean" style="margin-bottom:12px">' +
              '<div class="ux-ov-zone-head">' +
                '<div class="ux-ov-zone-lead"><span class="tag tag-ok">Khu vực 1 · Chưa cài thông tin</span><b>0 Box chưa cài thông tin trong phạm vi này</b></div>' +
              '</div>' +
            '</div>')
          : ('<div id="uxSitesZonePending" class="ux-ov-zone-panel is-pending" style="margin-bottom:12px">' +
              '<div class="ux-ov-zone-head">' +
                '<div class="ux-ov-zone-lead">' +
                  '<span class="tag tag-warn">Khu vực 1 · Chưa cài thông tin</span>' +
                  '<b>Box chưa cài thông tin / chưa hoàn tất (' + num(unsetupInSites.length) + ' máy' + (blankInSites > 0 ? (' · ' + num(blankInSites) + ' máy mới tinh') : '') + ')</b>' +
                  '<span class="panel-sub">Bấm trực tiếp vào từng Box bên dưới để mở bảng cài đặt đầy đủ thông tin.</span>' +
                '</div>' +
              '</div>' +
              '<div class="ux-site-dev-chips">' +
                unsetupInSites.slice(0, 24).map(function (d) {
                  const sid = core.getDevShortId(d);
                  const zInf = classifyDeviceSetupZoneLocal(d);
                  return '<button type="button" class="ux-site-dev-chip ' + (zInf.isBlankNew ? 'is-a11y-err' : 'is-warn') + '" data-site-setup-dev="' + esc(d.deviceId) + '">' +
                    '<span class="ux-site-dot"></span>' +
                    '<b class="mono">ID ' + esc(sid) + '</b>' +
                    '<span class="ux-site-dev-name">' + esc(d.name || d.deviceName || ('Box ' + sid)) + '</span>' +
                    '<span class="ux-chip-a11y-flag">' + esc(zInf.shortBadge) + '</span>' +
                  '</button>';
                }).join('') +
              '</div>' +
            '</div>'));

    wrap.innerHTML =
      '<div class="panel ux-sites-2d-bar">' +
        '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">' +
          '<div style="flex:1 1 260px;min-width:min(100%,230px);overflow:hidden">' +
            '<b style="font-size:0.83rem">Quy chuẩn Phân cấp 5 Tầng &amp; 4 Trạng thái Chẩn đoán Điểm trường</b>' +
            '<span class="panel-sub" style="display:block;font-size:0.74rem">Nhận diện tức thì: Điểm chuẩn 100% (Xanh) · Điểm mất lẻ cổng (Vàng) · Máy Báo Đỏ thiếu quyền hệ thống · Điểm mất điện toàn trường 0% (Đỏ đậm)</span>' +
          '</div>' +
          '<div style="display:flex;gap:6px;flex-wrap:wrap">' +
            '<button type="button" class="dev-mini-btn" id="btnUxToggleSites2dImg">' + (devScope.showSites2dBlueprint ? 'Ẩn quy chuẩn' : 'Hiện quy chuẩn ngay tại đây') + '</button>' +
            '<button type="button" class="btn btn-sm btn-secondary" id="btnUxSitesBatchDossier2d">Biên bản Nghiệm thu (' + num(filteredDevs.length) + ' máy)</button>' +
            '<button type="button" class="btn btn-sm btn-outline" id="btnUxOpenSites2dStudio">Quy chuẩn Đấu nối &amp; Cài đặt</button>' +
          '</div>' +
        '</div>' +
        (devScope.showSites2dBlueprint
          ? ('<div id="uxSites2dInlineBox" class="cmis-kv-grid" style="margin-top:9px">' +
              '<div class="cmis-kv-cell"><div style="display:flex;align-items:center;gap:7px;margin-bottom:3px"><img src="/frontend/public/illustrations/unit-zone-province.svg" alt="" class="cmis-illu is-gnode"><b>Tầng 1–3 · Vùng › Tỉnh › Phường/Xã</b></div><span>Gom địa bàn không trùng lặp, giao rõ Kỹ thuật viên phụ trách từng Vùng</span></div>' +
              '<div class="cmis-kv-cell"><div style="display:flex;align-items:center;gap:7px;margin-bottom:3px"><img src="/frontend/public/illustrations/unit-school-campus.svg" alt="" class="cmis-illu is-gnode"><b>Tầng 4–5 · Trường › Điểm / Phân hiệu</b></div><span>Hỗ trợ 1 Trường có nhiều Phân hiệu liên xã/liên tỉnh trên cùng 1 gốc đơn vị</span></div>' +
              '<div class="cmis-kv-cell"><div style="display:flex;align-items:center;gap:7px;margin-bottom:3px"><img src="/frontend/public/illustrations/tvbox-kiosk.svg" alt="" class="cmis-illu is-gnode"><b>Cổng Đón Trả (:8686) &amp; Chấm Công (:8080)</b></div><span>Bắt buộc đủ 5/5 quyền hệ thống (Trợ năng + Home OS) mới mở khóa Đăng nhập</span></div>' +
              '<div class="cmis-kv-cell"><div style="display:flex;align-items:center;gap:7px;margin-bottom:3px"><img src="/frontend/public/illustrations/lan-switch.svg" alt="" class="cmis-illu is-gnode"><b>Chẩn đoán 4 Mức &amp; Kiểm tra từng Box</b></div><span>Phân biệt mất lẻ 1 cổng với mất điện toàn trường (0%) và bấm mở kiểm tra từng TV Box</span></div>' +
            '</div>')
          : '') +
      '</div>' +
      sitesUnsetupZoneHtml +
      '<div id="uxSitesKpiRow" class="ux-sites-kpi-grid">' +
        '<button type="button" class="ux-site-kpi-card' + (curSH === 'ALL' ? ' is-active' : '') + '" data-ux-site-hflt="ALL">' +
          '<span class="ux-site-kpi-lbl">Tổng số Điểm đang kiểm soát</span>' +
          '<b class="ux-site-kpi-val mono">' + num(C.total) + ' điểm</b>' +
          '<span class="panel-sub">' + num(filteredDevs.length) + ' TV Box trong phạm vi lọc</span>' +
        '</button>' +
        '<button type="button" class="ux-site-kpi-card is-danger' + (curSH === 'DOWN_ALL' ? ' is-active' : '') + '" data-ux-site-hflt="DOWN_ALL">' +
          '<span class="ux-site-kpi-lbl">Điểm mất tín hiệu toàn bộ (0%)</span>' +
          '<b class="ux-site-kpi-val mono">' + num(C.downAll) + ' điểm</b>' +
          '<span class="panel-sub">Nghi mất điện / rớt mạng Internet cả trường</span>' +
        '</button>' +
        '<button type="button" class="ux-site-kpi-card is-warn' + (curSH === 'PARTIAL_WARN' ? ' is-active' : '') + '" data-ux-site-hflt="PARTIAL_WARN">' +
          '<span class="ux-site-kpi-lbl">Điểm mất lẻ / Cảnh báo kỹ thuật</span>' +
          '<b class="ux-site-kpi-val mono">' + num(C.partialWarn) + ' điểm</b>' +
          '<span class="panel-sub">Mất lẻ cổng, thiếu Trợ năng, lỗi quét hoặc tồn Offline</span>' +
        '</button>' +
        '<button type="button" class="ux-site-kpi-card is-ok' + (curSH === 'HEALTHY_100' ? ' is-active' : '') + '" data-ux-site-hflt="HEALTHY_100">' +
          '<span class="ux-site-kpi-lbl">Điểm hoạt động chuẩn 100%</span>' +
          '<b class="ux-site-kpi-val mono">' + num(C.healthy100) + ' điểm</b>' +
          '<span class="panel-sub">Đủ máy trực tuyến, đủ quyền &amp; máy quét thông suốt</span>' +
        '</button>' +
      '</div>' +
      (!pageSites.length
        ? ('<div class="panel" style="text-align:center;padding:24px 16px">' +
            '<b style="display:block;font-size:0.9rem;margin-bottom:4px">Không có Điểm / Phân hiệu nào khớp tiêu chí đang chọn</b>' +
            '<p class="panel-sub" style="margin:0 0 10px">Thử chuyển về Tất cả Điểm hoặc xóa bớt điều kiện lọc địa bàn / từ khóa.</p>' +
            '<button type="button" class="btn btn-sm btn-outline" id="btnUxSiteResetSubFilter">Hiện tất cả Điểm</button>' +
          '</div>')
        : ('<div id="uxSitesCardsGrid" class="ux-sites-grid">' +
            pageSites.map(function (st, sIdx) {
              const pct = st.total ? Math.round((st.online * 100) / st.total) : 0;
              const tagCls = st.siteHealth === 'DOWN_ALL' ? 'tag-err' : (st.siteHealth === 'PARTIAL_WARN' ? 'tag-warn' : (st.siteHealth === 'MAINT' ? 'tag-muted' : 'tag-ok'));
              const tagTxt = st.siteHealth === 'DOWN_ALL'
                ? ('Mất toàn điểm 0/' + st.total)
                : (st.siteHealth === 'PARTIAL_WARN'
                    ? ('Bật ' + st.online + '/' + st.total + ' Box')
                    : (st.siteHealth === 'MAINT' ? ('Bảo trì ' + st.total + ' Box') : ('Chuẩn 100% (' + st.online + '/' + st.total + ')')));
              const allSiteChecked = st.devs.length > 0 && st.devs.every(function (d) { return selectedBulkSet.has(d.deviceId); });

              return '<div class="panel ux-site-card is-' + st.siteHealth.toLowerCase() + '" data-ux-site-card="' + esc(st.key) + '">' +
                '<div class="ux-site-card-head">' +
                  '<div style="flex:1 1 180px;min-width:min(100%,160px);overflow:hidden">' +
                    '<div class="ux-site-area">' + esc(st.area) + '</div>' +
                    '<h3 class="ux-site-title">' + esc(st.title) + '</h3>' +
                  '</div>' +
                  '<span class="tag ' + tagCls + ' mono">' + esc(tagTxt) + '</span>' +
                '</div>' +
                '<div class="cmis-bar" style="height:6px;margin:6px 0 8px"><span style="width:' + pct + '%;background:' + (st.siteHealth === 'DOWN_ALL' ? 'var(--err-text)' : (st.siteHealth === 'PARTIAL_WARN' ? 'var(--warn-text)' : 'var(--ok-text)')) + '"></span></div>' +
                ((st.noA11y > 0 || st.noPerm > 0 || st.scanErr > 0 || st.pendingRecords > 0)
                  ? ('<div class="ux-site-warn-pills">' +
                      (st.noA11y > 0 ? ('<span class="tag tag-err">CHƯA BẬT TRỢ NĂNG: ' + st.noA11y + '</span>') : '') +
                      (st.noPerm > st.noA11y ? ('<span class="tag tag-warn">Thiếu quyền 24/7 khác: ' + (st.noPerm - st.noA11y) + '</span>') : '') +
                      (st.scanErr > 0 ? ('<span class="tag tag-warn">Rớt/Thiếu máy quét: ' + st.scanErr + '</span>') : '') +
                      (st.pendingRecords > 0 ? ('<span class="tag tag-info">Tồn Offline: ' + num(st.pendingRecords) + '</span>') : '') +
                    '</div>')
                  : '') +
                '<div class="ux-site-dev-chips">' +
                  st.devs.slice(0, 10).map(function (d) {
                    const sid = core.getDevShortId(d);
                    const isChk = selectedBulkSet.has(d.deviceId);
                    const chipCls = d.maintenance
                      ? 'is-maint'
                      : (!d.online
                          ? 'is-off'
                          : (!d.accessibilityEnabled
                              ? 'is-a11y-err'
                              : ((isDeviceMissingPermissions(d) || isDeviceScannerDegraded(d)) ? 'is-warn' : 'is-on')));
                    const gateLbl = d.location || d.customTag || d.name || d.deviceName || ('Box ' + sid);
                    return '<button type="button" class="ux-site-dev-chip ' + chipCls + (isChk ? ' is-selected' : '') + '" data-site-open-dev="' + esc(d.deviceId) + '" title="Mở điều khiển chi tiết ID ' + esc(sid) + ' · ' + esc(d.deviceName || '') + (!d.accessibilityEnabled ? ' (CHƯA BẬT TRỢ NĂNG)' : '') + '">' +
                      '<span class="ux-site-dot"></span>' +
                      '<b class="mono">ID ' + esc(sid) + '</b>' +
                      '<span class="ux-site-dev-name">' + esc(gateLbl) + '</span>' +
                      (!d.accessibilityEnabled
                        ? '<span class="ux-chip-a11y-flag">Chưa cài Trợ năng</span>'
                        : ((d.systemHomeOsKnown && !d.isDefaultHomeLauncher)
                            ? '<span class="ux-chip-a11y-flag">Chưa cài Home OS</span>'
                            : '')) +
                    '</button>';
                  }).join('') +
                  (st.devs.length > 10 ? ('<span class="panel-sub" style="font-size:0.72rem;align-self:center">+' + (st.devs.length - 10) + ' máy khác</span>') : '') +
                '</div>' +
                '<div class="ux-site-card-actions">' +
                  (canOp
                    ? ('<button type="button" class="btn btn-sm ' + (allSiteChecked ? 'btn-primary' : 'btn-secondary') + '" data-site-act="bulk" data-site-idx="' + sIdx + '">' +
                        (allSiteChecked ? ('Bỏ chọn điểm (' + st.total + ')') : ('Chọn cả điểm (' + st.total + ' máy)')) +
                      '</button>')
                    : '') +
                  '<button type="button" class="btn btn-sm btn-outline" data-site-act="console" data-site-idx="' + sIdx + '">Điều khiển điểm</button>' +
                  '<button type="button" class="dev-mini-btn" data-site-act="dossier2d" data-site-idx="' + sIdx + '" title="Xuất Hồ sơ Kỹ thuật &amp; Biên bản Nghiệm thu 2D cho điểm trường này">Hồ sơ 2D</button>' +
                  '<button type="button" class="dev-mini-btn" data-site-act="lan" data-site-idx="' + sIdx + '">Sơ đồ LAN</button>' +
                  '<button type="button" class="dev-mini-btn" data-site-act="wall" data-site-idx="' + sIdx + '">TV Wall</button>' +
                '</div>' +
              '</div>';
            }).join('') +
          '</div>' +
          (totPages > 1
            ? ('<div class="panel ux-sites-pager" style="margin-top:12px;display:flex;justify-content:space-between;align-items:center;padding:8px 12px">' +
                '<span class="panel-sub">Trang <b>' + devScope.sitePage + '/' + totPages + '</b> (' + num(visibleSites.length) + ' Điểm / Phân hiệu)</span>' +
                '<div style="display:flex;gap:6px">' +
                  '<button type="button" class="btn btn-sm btn-outline" id="btnUxSitesPrevPg"' + (devScope.sitePage <= 1 ? ' disabled' : '') + '>‹ Trang trước</button>' +
                  '<button type="button" class="btn btn-sm btn-outline" id="btnUxSitesNextPg"' + (devScope.sitePage >= totPages ? ' disabled' : '') + '>Trang sau ›</button>' +
                '</div>' +
              '</div>')
            : '')));

    wrap.querySelectorAll('[data-ux-site-hflt]').forEach(function (btn) {
      btn.onclick = function () {
        devScope.siteHealthFilter = btn.getAttribute('data-ux-site-hflt') || 'ALL';
        devScope.sitePage = 1;
        renderDevicesSitesMatrix();
      };
    });

    const resetSubBtn = document.getElementById('btnUxSiteResetSubFilter');
    if (resetSubBtn) {
      resetSubBtn.onclick = function () {
        devScope.siteHealthFilter = 'ALL';
        writeUnifiedFilterState({ zone: '', prov: '', ward: '', school: '', branch: '', health: 'ALL', cat: 'ALL', facet: 'ALL', q: '' });
      };
    }

    wrap.querySelectorAll('[data-site-open-dev]').forEach(function (btn) {
      btn.onclick = function () {
        const did = btn.getAttribute('data-site-open-dev');
        if (did && core.jumpToFleetDevice) {
          core.jumpToFleetDevice(did);
        }
      };
    });
    wrap.querySelectorAll('[data-site-setup-dev]').forEach(function (btn) {
      btn.onclick = function () {
        const did = btn.getAttribute('data-site-setup-dev');
        const dObj = core.findDeviceFast ? core.findDeviceFast(did) : null;
        if (dObj && canOp && core.openQuickSetupModal) {
          core.openQuickSetupModal({ dev: dObj });
        } else if (did && core.jumpToFleetDevice) {
          core.jumpToFleetDevice(did);
        }
      };
    });

    wrap.querySelectorAll('[data-site-act]').forEach(function (btn) {
      btn.onclick = function () {
        const st = pageSites[Number(btn.getAttribute('data-site-idx'))];
        const act = btn.getAttribute('data-site-act');
        if (!st) return;
        if (act === 'dossier2d') {
          open2dHandoverDossierModal({ site: st });
          return;
        }
        if (act === 'bulk' && UX.modules.bulk) {
          const curIds = new Set(UX.modules.bulk.getSelectedIds());
          const siteIds = st.devs.map(function (d) { return d.deviceId; });
          const allSelected = siteIds.length > 0 && siteIds.every(function (id) { return curIds.has(id); });
          if (allSelected) siteIds.forEach(function (id) { curIds.delete(id); });
          else siteIds.forEach(function (id) { curIds.add(id); });
          UX.modules.bulk.selectIds(Array.from(curIds));
          renderDevicesSitesMatrix();
        } else if (act === 'console') {
          if (st.isUnassigned) {
            writeUnifiedFilterState({ branch: '', school: '', facet: 'NO_BRANCH' }, { render: false });
          } else {
            writeUnifiedFilterState({
              zone: st.zoneId || '',
              prov: st.provinceId || '',
              ward: st.wardId || '',
              school: st.schoolId || '',
              branch: st.branchId || ''
            }, { render: false });
          }
          UX.navigate('devices', { devicesSubView: 'CONSOLE' });
          if (st.devs[0] && core.jumpToFleetDevice) {
            core.jumpToFleetDevice(st.devs[0].deviceId);
          }
        } else if (act === 'lan' || act === 'wall') {
          Object.assign(UX.monFilter, {
            zone: st.zoneId || '',
            prov: st.provinceId || '',
            ward: st.wardId || '',
            school: st.branchId ? (st.schoolId || '') : '',
            branch: st.branchId || '',
            q: (!st.branchId && !st.isUnassigned) ? (st.title || '') : ''
          });
          UX.navigate(act === 'lan' ? 'topo' : 'wall');
        }
      };
    });

    const pBtn = document.getElementById('btnUxSitesPrevPg');
    if (pBtn) pBtn.onclick = function () { devScope.sitePage = Math.max(1, devScope.sitePage - 1); renderDevicesSitesMatrix(); };
    const nBtn = document.getElementById('btnUxSitesNextPg');
    if (nBtn) nBtn.onclick = function () { devScope.sitePage = Math.min(totPages, devScope.sitePage + 1); renderDevicesSitesMatrix(); };
    const btnTog2d = document.getElementById('btnUxToggleSites2dImg');
    if (btnTog2d) {
      btnTog2d.onclick = function () {
        devScope.showSites2dBlueprint = !devScope.showSites2dBlueprint;
        renderDevicesSitesMatrix();
      };
    }
    const btnStu2d = document.getElementById('btnUxOpenSites2dStudio');
    if (btnStu2d) {
      btnStu2d.onclick = function () {
        if (core.openWiringBlueprintModal) core.openWiringBlueprintModal('multisite');
      };
    }
    const btnBatchDos = document.getElementById('btnUxSitesBatchDossier2d');
    if (btnBatchDos) {
      btnBatchDos.onclick = function () {
        open2dHandoverDossierModal({
          devs: filteredDevs,
          title: 'Phạm vi đang kiểm soát (' + num(visibleSites.length) + ' Điểm / Phân hiệu)',
          area: 'Tổng hợp biên bản nghiệm thu lắp đặt 2D đa điểm'
        });
      };
    }
  }

  function renderDevicesQuickToolbar() {
    if (!core || !core.state.overview) return;
    syncGlobalCoreFilterHooks();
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
    const st = getUnifiedFilterState();
    const curHealth = st.health;
    const curCat = st.cat;

    let onCnt = 0, offCnt = 0, unsetupCnt = 0, doneCnt = 0, maintCnt = 0, cardCnt = 0, cardOnCnt = 0, pzCnt = 0, pzOnCnt = 0;
    for (let i = 0; i < devs.length; i++) {
      const d = devs[i];
      if (d.online) onCnt++;
      else offCnt++;
      if (d.maintenance) maintCnt++;
      if (classifyDeviceSetupZoneLocal(d).isFullySetup) doneCnt++;
      else unsetupCnt++;
      if (core.isPaluzzBox(d)) {
        pzCnt++;
        if (d.online) pzOnCnt++;
      } else {
        cardCnt++;
        if (d.online) cardOnCnt++;
      }
    }

    // Đếm trực tiếp từng tiêu chí kỹ thuật chuyên sâu trong phạm vi Địa bàn & Trạng thái hiện tại
    const baseScopedDevs = devs.filter(function (d) { return matchesUnifiedLocationAndStatus(d, st, true); });
    const facetCounts = { ALL: baseScopedDevs.length, NO_PERM: 0, NO_ACCT: 0, NO_BRANCH: 0, SCAN_ERR: 0, PENDING_SYNC: 0, PIN_LOCKED: 0, AUTO_REDISCOVER: 0, STOPPED: 0, OLD_APK: 0 };
    baseScopedDevs.forEach(function (d) {
      if (matchesTechFacet(d, 'NO_PERM')) facetCounts.NO_PERM++;
      if (matchesTechFacet(d, 'NO_ACCT')) facetCounts.NO_ACCT++;
      if (matchesTechFacet(d, 'NO_BRANCH')) facetCounts.NO_BRANCH++;
      if (matchesTechFacet(d, 'SCAN_ERR')) facetCounts.SCAN_ERR++;
      if (matchesTechFacet(d, 'PENDING_SYNC')) facetCounts.PENDING_SYNC++;
      if (matchesTechFacet(d, 'PIN_LOCKED')) facetCounts.PIN_LOCKED++;
      if (matchesTechFacet(d, 'AUTO_REDISCOVER')) facetCounts.AUTO_REDISCOVER++;
      if (matchesTechFacet(d, 'STOPPED')) facetCounts.STOPPED++;
      if (matchesTechFacet(d, 'OLD_APK')) facetCounts.OLD_APK++;
    });

    const finalFiltered = getFilteredDevicesList(false);
    const siteSet = new Set();
    finalFiltered.forEach(function (d) {
      siteSet.add(d.branchId || d.unitSchoolId || d.schoolGroup || '__UNASSIGNED__');
    });
    const allSitesAgg = aggregateSitesForDevices(finalFiltered);
    const sitesSubPill = document.getElementById('uxSitesSubCount');
    if (sitesSubPill) {
      sitesSubPill.hidden = allSitesAgg.counts.total === 0;
      sitesSubPill.textContent = String(allSitesAgg.counts.total);
    }

    const optsData = buildScopeOptionsData(devs, st);
    const savedPresets = getSavedFilterPresets();

    // Không ghi đè DOM khi người dùng đang gõ trong ô tìm kiếm hợp nhất hoặc ô đặt tên bộ lọc
    const activeEl = document.activeElement;
    const isTypingInBar = activeEl && bar.contains && bar.contains(activeEl) && activeEl.tagName === 'INPUT';
    if (isTypingInBar) {
      const liveCntEl = document.getElementById('uxDevActiveMatchSummary');
      if (liveCntEl) {
        liveCntEl.innerHTML = 'Đang kiểm soát <b>' + core.fmtNumVi(finalFiltered.length) + '</b> / ' + core.fmtNumVi(devs.length) +
          ' thiết bị · tại <b>' + core.fmtNumVi(siteSet.size) + '</b> Điểm/Phân hiệu';
      }
      const pillCntEl = document.getElementById('uxDevLiveCountPill');
      if (pillCntEl) {
        pillCntEl.textContent = core.fmtNumVi(finalFiltered.length) + '/' + core.fmtNumVi(devs.length) + ' Box';
      }
      return;
    }

    const sig = JSON.stringify([
      canOp, UX.devicesSubView, st, devScope.showSyntaxHelp, devScope.showSavePresetForm,
      devs.length, onCnt, offCnt, unsetupCnt, doneCnt, maintCnt, cardCnt, pzCnt,
      finalFiltered.length, siteSet.size, facetCounts,
      optsData.zones.length, optsData.provList.length, optsData.wardList.length, optsData.schoolList.length, optsData.branchList.length,
      savedPresets.map(function (p) { return p.id + ':' + p.name; })
    ]);
    if (bar._sig === sig) return;
    bar._sig = sig;

    const num = core.fmtNumVi;
    const esc = core.escHtml;
    const isAllActive = curHealth === 'ALL' && curCat === 'ALL' && st.facet === 'ALL';

    // Tạo danh sách thẻ phạm vi đang bật để gỡ lẻ 1 chạm
    const activePills = [];
    if (st.zone) {
      const zObj = optsData.zones.find(function (z) { return z && z.id === st.zone; });
      activePills.push({ key: 'zone', label: 'Vùng: ' + (st.zone === '__none__' ? 'Chưa gán Vùng' : ((zObj && zObj.name) || st.zone)) });
    }
    if (st.prov) {
      const pObj = optsData.provMap.get(st.prov);
      activePills.push({ key: 'prov', label: 'Tỉnh: ' + ((pObj && pObj.name) || st.prov) });
    }
    if (st.ward) {
      const wObj = optsData.wardMap.get(st.ward);
      activePills.push({ key: 'ward', label: 'Xã/Phường: ' + ((wObj && wObj.name) || st.ward) });
    }
    if (st.school) {
      const scObj = optsData.schoolMap.get(st.school);
      activePills.push({ key: 'school', label: 'Trường: ' + ((scObj && scObj.name) || st.school) });
    }
    if (st.branch) {
      const brObj = optsData.branchMap.get(st.branch);
      activePills.push({ key: 'branch', label: 'Phân hiệu: ' + ((brObj && brObj.shortName) || st.branch) });
    }
    if (st.health && st.health !== 'ALL') {
      const hNames = { ONLINE: 'Đang bật', OFFLINE: 'Mất tín hiệu', UNSETUP: 'Khu vực 1: Chưa cài thông tin', SETUP_DONE: 'Khu vực 2: Đã cài xong hết', MAINT: 'Bảo trì', WARN: 'Cảnh báo' };
      activePills.push({ key: 'health', label: 'Trạng thái: ' + (hNames[st.health] || st.health) });
    }
    if (st.cat && st.cat !== 'ALL') {
      activePills.push({ key: 'cat', label: st.cat === 'PALUZZ_BOX' ? 'PM Chấm công' : 'PM Quẹt thẻ' });
    }
    if (st.facet && st.facet !== 'ALL') {
      const fDef = TECH_FACET_DEFS.find(function (x) { return x.key === st.facet; });
      activePills.push({ key: 'facet', label: 'Kỹ thuật: ' + ((fDef && fDef.label) || st.facet) });
    }
    if (st.q) {
      activePills.push({ key: 'q', label: 'Tìm: "' + st.q + '"' });
    }

    const zoneOptionsHtml = (UX.modules.regions && UX.modules.regions.zoneOptionsHtml)
      ? UX.modules.regions.zoneOptionsHtml(st.zone || '', '1. Tất cả Vùng quản lý')
      : ('<option value="">1. Tất cả Vùng quản lý</option>' + optsData.zones.map(function (z) {
          return '<option value="' + esc(z.id) + '"' + (st.zone === z.id ? ' selected' : '') + '>' + esc(z.name) + '</option>';
        }).join(''));

    const locFilterCount = (st.zone ? 1 : 0) + (st.prov ? 1 : 0) + (st.ward ? 1 : 0) + (st.school ? 1 : 0) + (st.branch ? 1 : 0) + (curCat !== 'ALL' ? 1 : 0) + (curHealth === 'UNSETUP' || curHealth === 'MAINT' ? 1 : 0);
    const techFilterCount = (st.facet !== 'ALL' ? 1 : 0) + (st.sort !== 'default' ? 1 : 0);
    const hasMissingPermHits = (facetCounts.NO_PERM || 0) > 0;

    bar.innerHTML =
      '<div id="uxDevicesDeepScopeBar" class="ux-deep-scope-bar">' +
        '<div id="uxDevicesAppSplitBar" class="ux-app-split-bar" role="tablist" aria-label="Tách rõ 2 ứng dụng: PM Quẹt thẻ và PM Chấm công">' +
          '<div class="ux-app-split-tabs">' +
            '<button type="button" role="tab" class="ux-app-split-btn' + (curCat === 'ALL' ? ' is-active' : '') + '" data-ux-dcat-tab="ALL">Tách riêng 2 ứng dụng <span class="ux-app-split-cnt">' + num(onCnt) + '/' + num(devs.length) + '</span></button>' +
            '<button type="button" role="tab" class="ux-app-split-btn is-cardreader' + (curCat === 'TV_BOX' ? ' is-active' : '') + '" data-ux-dcat-tab="TV_BOX">Ứng dụng 1 · PM Quẹt thẻ (CardReader :8686) <span class="ux-app-split-cnt">' + num(cardOnCnt) + '/' + num(cardCnt) + '</span></button>' +
            '<button type="button" role="tab" class="ux-app-split-btn is-paluzz' + (curCat === 'PALUZZ_BOX' ? ' is-active' : '') + '" data-ux-dcat-tab="PALUZZ_BOX">Ứng dụng 2 · PM Chấm công (Paluzz :8080) <span class="ux-app-split-cnt">' + num(pzOnCnt) + '/' + num(pzCnt) + '</span></button>' +
          '</div>' +
        '</div>' +
        '<div class="ux-dev-qbar-top">' +
          '<div class="ux-dev-qbar-filters" style="flex:1 1 480px;min-width:0">' +
            '<div class="ux-deep-search-wrap" style="flex:1 1 250px;max-width:380px">' +
              '<input id="uxDevUnifiedSearchInp" class="input ux-deep-search-inp" type="search" value="' + esc(st.q) + '" ' +
                'placeholder="Tìm ID (001..), tên Box, trường, IP, Switch, pin:khoa...">' +
              (st.q
                ? '<button type="button" class="dev-mini-btn ux-deep-clear-q" id="btnUxDevClearSearch" title="Xóa từ khóa">Xóa</button>'
                : '<span id="uxDevLiveCountPill" class="ux-live-count-pill mono" title="Số TV Box đang hiển thị">' + num(finalFiltered.length) + '/' + num(devs.length) + ' Box</span>') +
            '</div>' +
            '<button type="button" class="filter-chip' + (isAllActive ? ' is-active' : '') + '" data-ux-dflt="ALL">Tất cả (' + num(devs.length) + ')</button>' +
            '<button type="button" class="filter-chip ux-qchip-unsetup' + (unsetupCnt > 0 ? ' has-items' : '') + (curHealth === 'UNSETUP' ? ' is-active' : '') + '" data-ux-dflt="UNSETUP">Chưa cài thông tin (' + num(unsetupCnt) + ')</button>' +
            '<button type="button" class="filter-chip ux-qchip-done' + (curHealth === 'SETUP_DONE' ? ' is-active' : '') + '" data-ux-dflt="SETUP_DONE">Đã cài xong hết (' + num(doneCnt) + ')</button>' +
            '<button type="button" class="filter-chip' + (curHealth === 'ONLINE' ? ' is-active' : '') + '" data-ux-dflt="ONLINE">Đang bật (' + num(onCnt) + ')</button>' +
            '<button type="button" class="filter-chip' + (curHealth === 'OFFLINE' ? ' is-active' : '') + '" data-ux-dflt="OFFLINE">Mất tín hiệu (' + num(offCnt) + ')</button>' +
            '<button type="button" class="filter-chip' + (st.facet === 'PIN_LOCKED' ? ' is-active' : '') + '" data-ux-dfacet="PIN_LOCKED">Khóa PIN (' + num(facetCounts.PIN_LOCKED) + ')</button>' +

            '<details id="uxDevGeoDrop" class="ux-drop' + (locFilterCount > 0 ? ' has-active' : '') + '">' +
              '<summary class="btn btn-sm btn-outline">Địa bàn &amp; PM' + (locFilterCount > 0 ? (' (' + locFilterCount + ')') : '') + ' ▾</summary>' +
              '<div class="ux-drop-panel">' +
                '<div class="ux-drop-sec">Lọc theo Phần mềm &amp; Trạng thái phụ</div>' +
                '<div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:10px">' +
                  '<button type="button" class="filter-chip' + (curCat === 'TV_BOX' ? ' is-active' : '') + '" data-ux-dcat="TV_BOX">PM Quẹt thẻ (' + num(cardCnt) + ')</button>' +
                  '<button type="button" class="filter-chip' + (curCat === 'PALUZZ_BOX' ? ' is-active' : '') + '" data-ux-dcat="PALUZZ_BOX">PM Chấm công (' + num(pzCnt) + ')</button>' +
                  '<button type="button" class="filter-chip' + (curHealth === 'UNSETUP' ? ' is-active' : '') + '" data-ux-dflt="UNSETUP">Chưa cài thông tin (' + num(unsetupCnt) + ')</button>' +
                  '<button type="button" class="filter-chip' + (curHealth === 'SETUP_DONE' ? ' is-active' : '') + '" data-ux-dflt="SETUP_DONE">Đã cài xong hết (' + num(doneCnt) + ')</button>' +
                  '<button type="button" class="filter-chip' + (curHealth === 'MAINT' ? ' is-active' : '') + '" data-ux-dflt="MAINT">Bảo trì (' + num(maintCnt) + ')</button>' +
                '</div>' +
                '<div class="ux-drop-sec">Lọc địa bàn 5 cấp liên hoàn</div>' +
                '<div class="ux-deep-loc-grid" style="grid-template-columns:repeat(2,minmax(0,1fr))">' +
                  '<select id="uxDevScopeZone" class="input ux-deep-select" aria-label="Lọc cấp 1: Vùng quản lý">' + zoneOptionsHtml + '</select>' +
                  '<select id="uxDevScopeProv" class="input ux-deep-select" aria-label="Lọc cấp 2: Tỉnh/Thành phố">' +
                    '<option value="">2. Tất cả Tỉnh/Thành (' + num(optsData.provList.length) + ')</option>' +
                    optsData.provList.map(function (p) {
                      return '<option value="' + esc(p.id) + '"' + (st.prov === p.id ? ' selected' : '') + '>' + esc(p.name) + ' (' + p.on + '/' + p.tot + ')</option>';
                    }).join('') +
                  '</select>' +
                  '<select id="uxDevScopeWard" class="input ux-deep-select" aria-label="Lọc cấp 3: Phường/Xã">' +
                    '<option value="">3. Tất cả Phường/Xã (' + num(optsData.wardList.length) + ')</option>' +
                    optsData.wardList.map(function (w) {
                      return '<option value="' + esc(w.id) + '"' + (st.ward === w.id ? ' selected' : '') + '>' + esc(w.name) + ' (' + w.on + '/' + w.tot + ')</option>';
                    }).join('') +
                  '</select>' +
                  '<select id="uxDevScopeSchool" class="input ux-deep-select" aria-label="Lọc cấp 4: Trường">' +
                    '<option value="">4. Tất cả Trường (' + num(optsData.schoolList.length) + ')</option>' +
                    optsData.schoolList.map(function (sc) {
                      return '<option value="' + esc(sc.id) + '"' + (st.school === sc.id ? ' selected' : '') + '>' + esc(sc.name) + ' (' + sc.on + '/' + sc.tot + ')</option>';
                    }).join('') +
                  '</select>' +
                  '<select id="uxDevScopeBranch" class="input ux-deep-select" style="grid-column:1 / -1" aria-label="Lọc cấp 5: Điểm / Phân hiệu">' +
                    '<option value="">5. Tất cả Điểm / Phân hiệu (' + num(optsData.branchList.length) + ')</option>' +
                    optsData.branchList.map(function (br) {
                      return '<option value="' + esc(br.id) + '"' + (st.branch === br.id ? ' selected' : '') + '>' + esc(br.name) + ' (' + br.on + '/' + br.tot + ')</option>';
                    }).join('') +
                  '</select>' +
                '</div>' +
              '</div>' +
            '</details>' +

            '<details id="uxDevTechDrop" class="ux-drop' + (techFilterCount > 0 ? ' has-active' : (hasMissingPermHits ? ' has-alert' : '')) + '">' +
              '<summary class="btn btn-sm btn-outline">Lọc kỹ thuật &amp; Sắp xếp' + (techFilterCount > 0 ? (' (' + techFilterCount + ')') : (hasMissingPermHits ? (' · ' + num(facetCounts.NO_PERM) + ' thiếu quyền') : '')) + ' ▾</summary>' +
              '<div class="ux-drop-panel">' +
                '<div class="ux-drop-sec">Tiêu chí kiểm soát kỹ thuật</div>' +
                '<div id="uxDevTechFacetRow" class="ux-tech-facet-row" style="margin-bottom:10px">' +
                  TECH_FACET_DEFS.filter(function (f) {
                    return !(curCat === 'TV_BOX' && f.key === 'STOPPED');
                  }).map(function (f) {
                    const cnt = facetCounts[f.key] || 0;
                    const isAct = st.facet === f.key;
                    const warnTone = f.key === 'NO_PERM' && cnt > 0
                      ? ' has-red-hits'
                      : (f.key !== 'ALL' && cnt > 0 ? ' has-hits' : '');
                    const effLabel = (f.key === 'SCAN_ERR')
                      ? (curCat === 'TV_BOX' ? 'Chưa cắm Đầu đọc thẻ USB' : (curCat === 'PALUZZ_BOX' ? 'Rớt máy Mặt / Vân tay LAN' : f.label))
                      : f.label;
                    return '<button type="button" class="filter-chip ux-facet-chip' + (isAct ? ' is-active' : '') + warnTone + '" data-ux-dfacet="' + f.key + '">' +
                      esc(effLabel) + ' <span class="mono">(' + num(cnt) + ')</span></button>';
                  }).join('') +
                '</div>' +
                '<div class="ux-drop-sec">Thứ tự sắp xếp &amp; Cú pháp tìm chuyên sâu</div>' +
                '<div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">' +
                  '<select id="uxDevSortOrderSel" class="input ux-deep-select" style="flex:1;min-width:210px" aria-label="Thứ tự ưu tiên hiển thị">' +
                    '<option value="default"' + (st.sort === 'default' ? ' selected' : '') + '>Sắp xếp: Mặc định theo nhóm</option>' +
                    '<option value="priority_err"' + (st.sort === 'priority_err' ? ' selected' : '') + '>Ưu tiên: Máy lỗi &amp; Mất mạng lên đầu</option>' +
                    '<option value="offline_longest"' + (st.sort === 'offline_longest' ? ' selected' : '') + '>Mất tín hiệu lâu nhất trước</option>' +
                    '<option value="pending_desc"' + (st.sort === 'pending_desc' ? ' selected' : '') + '>Tồn dữ liệu Offline giảm dần</option>' +
                    '<option value="id_asc"' + (st.sort === 'id_asc' ? ' selected' : '') + '>Mã ID tăng dần (001 -&gt; 5000)</option>' +
                    '<option value="unit_asc"' + (st.sort === 'unit_asc' ? ' selected' : '') + '>Trường › Phân hiệu (A -&gt; Z)</option>' +
                    '<option value="ver_asc"' + (st.sort === 'ver_asc' ? ' selected' : '') + '>Phiên bản APK (Cũ -&gt; Mới)</option>' +
                  '</select>' +
                  '<button type="button" class="dev-mini-btn" id="btnUxDevSearchSyntax">' + (devScope.showSyntaxHelp ? 'Ẩn cú pháp' : 'Cú pháp tìm sâu') + '</button>' +
                  '<button type="button" class="dev-mini-btn" id="btnUxToggleSavePreset">' + (devScope.showSavePresetForm ? 'Đóng lưu lọc' : '+ Lưu bộ lọc') + '</button>' +
                '</div>' +
              '</div>' +
            '</details>' +
          '</div>' +

          '<div class="ux-dev-qbar-actions">' +
            (canOp ? '<button type="button" class="btn btn-sm btn-primary" id="btnUxDevBarQuickSetup">+ Setup 1 Box</button>' : '') +
            '<details id="uxDevToolsDrop" class="ux-drop is-right">' +
              '<summary class="btn btn-sm btn-secondary">Công cụ ▾</summary>' +
              '<div class="ux-drop-menu">' +
                (canOp
                  ? ('<div class="ux-drop-sec">Cài đặt từng máy</div>' +
                     '<button type="button" class="ux-drop-item" id="btnUxDevBarPair">+ Khai báo 1 Box theo Mã 6 số / MAC</button>' +
                     '<button type="button" class="ux-drop-item" id="btnUxDevBarExcel" hidden>Nhập danh sách Excel / CSV</button>' +
                     (finalFiltered.length > 0 ? ('<button type="button" class="ux-drop-item" id="btnUxScopeBulkAll" hidden>Chọn cả ' + num(finalFiltered.length) + ' máy đang lọc</button>') : '') +
                     '<div class="ux-drop-sep"></div>')
                  : '') +
                '<div class="ux-drop-sec">Tiện ích &amp; Báo cáo</div>' +
                '<button type="button" class="ux-drop-item" id="btnUxDevBar2dStudio">Quy chuẩn Đấu nối &amp; Cài đặt</button>' +
                '<button type="button" class="ux-drop-item" id="btnUxDevBarExportCsv">Xuất kiểm kê (.csv)</button>' +
                '<button type="button" class="ux-drop-item" id="btnUxDevBarRefresh">Làm mới dữ liệu</button>' +
              '</div>' +
            '</details>' +
          '</div>' +
        '</div>' +

        (devScope.showSyntaxHelp
          ? ('<div id="uxDevSearchSyntaxBox" class="ux-syntax-help-box">' +
              '<span class="label" style="margin:0 6px 0 0">Bấm thử cú pháp tìm chuyên sâu:</span>' +
              '<button type="button" class="dev-mini-btn" data-ux-syntax-ex="1..100">1..100 (Dải ID)</button>' +
              '<button type="button" class="dev-mini-btn" data-ux-syntax-ex="001, 002, 005">001, 002, 005 (Dán nhiều ID)</button>' +
              '<button type="button" class="dev-mini-btn" data-ux-syntax-ex="quyen:thieu">quyen:thieu (Thiếu Trợ năng)</button>' +
              '<button type="button" class="dev-mini-btn" data-ux-syntax-ex="pin:khoa">pin:khoa (Đang khóa PIN)</button>' +
              '<button type="button" class="dev-mini-btn" data-ux-syntax-ex="tudo:co">tudo:co (Đang tự dò lại máy)</button>' +
              '<button type="button" class="dev-mini-btn" data-ux-syntax-ex="quet:loi">quet:loi (Rớt máy quét)</button>' +
              '<button type="button" class="dev-mini-btn" data-ux-syntax-ex="ton:>0">ton:&gt;0 (Tồn Offline)</button>' +
              '<button type="button" class="dev-mini-btn" data-ux-syntax-ex="tk:thieu">tk:thieu (Chưa nạp TK)</button>' +
              '<button type="button" class="dev-mini-btn" data-ux-syntax-ex="ip:192.168.">ip:192.168. (Theo lớp IP)</button>' +
              '<button type="button" class="dev-mini-btn" data-ux-syntax-ex="switch:192.168.">switch:192.168. (Theo IP Switch)</button>' +
              '<button type="button" class="dev-mini-btn" data-ux-syntax-ex="ota:cu">ota:cu (Cần nâng APK)</button>' +
            '</div>')
          : '') +

        (devScope.showSavePresetForm
          ? ('<div id="uxSavePresetInlineBox" class="ux-save-preset-box">' +
              '<input id="uxSavePresetNameInp" class="input" type="text" maxlength="48" placeholder="Đặt tên bộ lọc thường dùng (VD: Hà Nội - Máy thiếu Trợ năng)" style="max-width:340px;min-height:32px">' +
              '<button type="button" class="btn btn-sm btn-primary" id="btnUxConfirmSavePreset">Lưu lại</button>' +
              '<button type="button" class="btn btn-sm btn-outline" id="btnUxCancelSavePreset">Hủy</button>' +
            '</div>')
          : '') +

        ((activePills.length > 0 || savedPresets.length > 0)
          ? ('<div id="uxDevActiveScopeStrip" class="ux-active-scope-strip">' +
              '<div class="ux-scope-summary-left">' +
                '<span id="uxDevActiveMatchSummary" class="ux-scope-count">Hiển thị <b>' + num(finalFiltered.length) + '</b>/' + num(devs.length) +
                  ' máy · <b>' + num(siteSet.size) + '</b> điểm</span>' +
                activePills.map(function (p) {
                  return '<button type="button" class="ux-scope-pill" data-ux-clear-key="' + p.key + '" title="Bấm để gỡ điều kiện lọc này">' +
                    esc(p.label) + ' <span aria-hidden="true">×</span></button>';
                }).join('') +
                (savedPresets.length > 0
                  ? ('<span id="uxSavedPresetsRow" style="display:inline-flex;align-items:center;gap:5px;flex-wrap:wrap">' +
                      '<span class="ux-facet-lbl">Đã lưu:</span>' +
                      savedPresets.map(function (sv) {
                        return '<span class="ux-saved-preset-chip">' +
                          '<button type="button" class="ux-saved-preset-apply" data-ux-apply-preset="' + esc(sv.id) + '">' + esc(sv.name) + '</button>' +
                          '<button type="button" class="ux-saved-preset-del" data-ux-del-preset="' + esc(sv.id) + '" title="Xóa bộ lọc đã lưu">×</button>' +
                        '</span>';
                      }).join('') +
                    '</span>')
                  : '') +
              '</div>' +
              '<div class="ux-scope-summary-right">' +
                (activePills.length > 0
                  ? '<button type="button" class="dev-mini-btn" id="btnUxClearAllFilters">Xóa tất cả lọc</button>'
                  : '') +
              '</div>' +
            '</div>')
          : ('<span id="uxDevActiveMatchSummary" hidden>' + num(finalFiltered.length) + '/' + num(devs.length) + '</span>')) +
      '</div>';

    const zSelEl = document.getElementById('uxDevScopeZone');
    if (zSelEl) zSelEl.value = st.zone || '';

    bar.querySelectorAll('[data-ux-dflt]').forEach(function (btn) {
      btn.onclick = function () {
        const f = btn.getAttribute('data-ux-dflt');
        if (f === 'ALL') writeUnifiedFilterState({ health: 'ALL', cat: 'ALL', facet: 'ALL' });
        else writeUnifiedFilterState({ health: f });
      };
    });

    bar.querySelectorAll('[data-ux-dcat]').forEach(function (btn) {
      btn.onclick = function () {
        const c = btn.getAttribute('data-ux-dcat');
        writeUnifiedFilterState({ cat: curCat === c ? 'ALL' : c });
      };
    });

    bar.querySelectorAll('[data-ux-dcat-tab]').forEach(function (btn) {
      btn.onclick = function () {
        const nextCat = btn.getAttribute('data-ux-dcat-tab') || 'ALL';
        const nextPatch = { cat: nextCat };
        if (nextCat === 'TV_BOX' && st.facet === 'STOPPED') nextPatch.facet = 'ALL';
        writeUnifiedFilterState(nextPatch);
        if (UX && window.__CMIS_CORE__) {
          const sideSub = document.getElementById('uxSideSubNav');
          if (sideSub) UX.navigate('devices', { devicesSubView: UX.devicesSubView });
        }
      };
    });

    bar.querySelectorAll('[data-ux-setup-cat]').forEach(function (btn) {
      btn.onclick = function () {
        const appCat = btn.getAttribute('data-ux-setup-cat') || 'TV_BOX';
        core.openQuickSetupModal({ addNew: true, deviceCategory: appCat });
      };
    });

    bar.querySelectorAll('[data-ux-dfacet]').forEach(function (btn) {
      btn.onclick = function () {
        const fk = btn.getAttribute('data-ux-dfacet') || 'ALL';
        writeUnifiedFilterState({ facet: (st.facet === fk && fk !== 'ALL') ? 'ALL' : fk });
      };
    });

    const qInp = document.getElementById('uxDevUnifiedSearchInp');
    if (qInp) {
      qInp.oninput = function () {
        writeUnifiedFilterState({ q: qInp.value });
        renderDevicesSitesMatrix();
      };
    }
    const clrQ = document.getElementById('btnUxDevClearSearch');
    if (clrQ) clrQ.onclick = function () { writeUnifiedFilterState({ q: '' }); };

    const synBtn = document.getElementById('btnUxDevSearchSyntax');
    if (synBtn) {
      synBtn.onclick = function () {
        devScope.showSyntaxHelp = !devScope.showSyntaxHelp;
        bar._sig = '';
        renderDevicesQuickToolbar();
      };
    }
    bar.querySelectorAll('[data-ux-syntax-ex]').forEach(function (btn) {
      btn.onclick = function () {
        writeUnifiedFilterState({ q: btn.getAttribute('data-ux-syntax-ex') || '' });
      };
    });

    const sortSel = document.getElementById('uxDevSortOrderSel');
    if (sortSel) {
      sortSel.onchange = function () {
        writeUnifiedFilterState({ sort: sortSel.value || 'default' });
      };
    }

    if (zSelEl) zSelEl.onchange = function () { writeUnifiedFilterState({ zone: zSelEl.value, prov: '', ward: '', school: '', branch: '' }); };
    const pSelEl = document.getElementById('uxDevScopeProv');
    if (pSelEl) pSelEl.onchange = function () { writeUnifiedFilterState({ prov: pSelEl.value, ward: '', school: '', branch: '' }); };
    const wSelEl = document.getElementById('uxDevScopeWard');
    if (wSelEl) wSelEl.onchange = function () { writeUnifiedFilterState({ ward: wSelEl.value, school: '', branch: '' }); };
    const sSelEl = document.getElementById('uxDevScopeSchool');
    if (sSelEl) sSelEl.onchange = function () { writeUnifiedFilterState({ school: sSelEl.value, branch: '' }); };
    const bSelEl = document.getElementById('uxDevScopeBranch');
    if (bSelEl) bSelEl.onchange = function () { writeUnifiedFilterState({ branch: bSelEl.value }); };

    bar.querySelectorAll('[data-ux-clear-key]').forEach(function (btn) {
      btn.onclick = function () {
        const k = btn.getAttribute('data-ux-clear-key');
        if (k === 'zone') writeUnifiedFilterState({ zone: '', prov: '', ward: '', school: '', branch: '' });
        else if (k === 'prov') writeUnifiedFilterState({ prov: '', ward: '', school: '', branch: '' });
        else if (k === 'ward') writeUnifiedFilterState({ ward: '', school: '', branch: '' });
        else if (k === 'school') writeUnifiedFilterState({ school: '', branch: '' });
        else if (k === 'branch') writeUnifiedFilterState({ branch: '' });
        else if (k === 'health') writeUnifiedFilterState({ health: 'ALL' });
        else if (k === 'cat') writeUnifiedFilterState({ cat: 'ALL' });
        else if (k === 'facet') writeUnifiedFilterState({ facet: 'ALL' });
        else if (k === 'q') writeUnifiedFilterState({ q: '' });
      };
    });

    const btnClrAll = document.getElementById('btnUxClearAllFilters');
    if (btnClrAll) {
      btnClrAll.onclick = function () {
        devScope.siteHealthFilter = 'ALL';
        writeUnifiedFilterState({ zone: '', prov: '', ward: '', school: '', branch: '', health: 'ALL', cat: 'ALL', facet: 'ALL', q: '' });
      };
    }

    const btnBulkScope = document.getElementById('btnUxScopeBulkAll');
    if (btnBulkScope) {
      btnBulkScope.onclick = function () {
        if (UX.modules.bulk && UX.modules.bulk.selectIds) {
          UX.modules.bulk.selectIds(finalFiltered.map(function (d) { return d.deviceId; }));
          renderDevicesSitesMatrix();
        }
      };
    }

    const btnToggleSave = document.getElementById('btnUxToggleSavePreset');
    if (btnToggleSave) {
      btnToggleSave.onclick = function () {
        devScope.showSavePresetForm = !devScope.showSavePresetForm;
        bar._sig = '';
        renderDevicesQuickToolbar();
        const inpN = document.getElementById('uxSavePresetNameInp');
        if (inpN && typeof inpN.focus === 'function') inpN.focus();
      };
    }
    const btnCancelSave = document.getElementById('btnUxCancelSavePreset');
    if (btnCancelSave) {
      btnCancelSave.onclick = function () {
        devScope.showSavePresetForm = false;
        bar._sig = '';
        renderDevicesQuickToolbar();
      };
    }
    const btnConfirmSave = document.getElementById('btnUxConfirmSavePreset');
    if (btnConfirmSave) {
      btnConfirmSave.onclick = function () {
        const inpN = document.getElementById('uxSavePresetNameInp');
        const nameVal = inpN ? inpN.value.trim() : '';
        if (!nameVal) {
          core.toast('Vui lòng nhập tên bộ lọc để lưu.', true);
          return;
        }
        saveCurrentFilterPreset(nameVal);
        devScope.showSavePresetForm = false;
        bar._sig = '';
        renderDevicesQuickToolbar();
        core.toast('Đã lưu bộ lọc "' + nameVal + '".');
      };
    }

    bar.querySelectorAll('[data-ux-apply-preset]').forEach(function (btn) {
      btn.onclick = function () {
        const pid = btn.getAttribute('data-ux-apply-preset');
        const found = getSavedFilterPresets().find(function (x) { return x && x.id === pid; });
        if (!found) return;
        devScope.siteHealthFilter = found.siteHealthFilter || 'ALL';
        writeUnifiedFilterState(found.filter || {}, { render: false });
        if (found.subView && found.subView !== UX.devicesSubView) {
          UX.navigate('devices', { devicesSubView: found.subView });
        } else {
          core.renderAll();
        }
      };
    });
    bar.querySelectorAll('[data-ux-del-preset]').forEach(function (btn) {
      btn.onclick = function () {
        deleteSavedFilterPreset(btn.getAttribute('data-ux-del-preset'));
        bar._sig = '';
        renderDevicesQuickToolbar();
      };
    });

    const btnSetup = document.getElementById('btnUxDevBarQuickSetup');
    if (btnSetup) btnSetup.onclick = function () {
      const selDev = getSelectedDeviceObj();
      const firstPend = finalFiltered.find(function (d) { return !d.branchId || !classifyDeviceSetupZoneLocal(d).isFullySetup; }) || null;
      const targetOne = selDev || firstPend;
      if (targetOne) core.openQuickSetupModal({ dev: targetOne });
      else core.openQuickSetupModal({ addNew: true, deviceCategory: curCat !== 'ALL' ? curCat : 'TV_BOX' });
    };
    const btnPair = document.getElementById('btnUxDevBarPair');
    if (btnPair) btnPair.onclick = function () { if (UX.openPairBoxModal) UX.openPairBoxModal(); };
    const btnExcel = document.getElementById('btnUxDevBarExcel');
    if (btnExcel) btnExcel.onclick = function () { core.openBulkExcelSetupModal(); };
    const btn2dBar = document.getElementById('btnUxDevBar2dStudio');
    if (btn2dBar) btn2dBar.onclick = function () { if (core.openWiringBlueprintModal) core.openWiringBlueprintModal('campus'); };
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

  function bindControlFunctionalSubMenus() {
    const detailPanel = document.getElementById('deviceDetailPanel');
    if (!detailPanel || detailPanel._uxFuncMenuBound) return;
    detailPanel._uxFuncMenuBound = true;

    const switchTvFuncMenu = function (menuKey) {
      const target = menuKey || 'live';
      detailPanel.querySelectorAll('[data-tv-fmenu]').forEach(function (b) {
        const act = b.getAttribute('data-tv-fmenu') === target;
        b.classList.toggle('is-active', act);
        b.setAttribute('aria-selected', act ? 'true' : 'false');
      });
      detailPanel.querySelectorAll('[data-tv-fpane]').forEach(function (p) {
        p.hidden = p.getAttribute('data-tv-fpane') !== target;
      });
    };

    const switchCcFuncMenu = function (menuKey) {
      const target = menuKey || 'live';
      detailPanel.querySelectorAll('[data-cc-fmenu]').forEach(function (b) {
        const act = b.getAttribute('data-cc-fmenu') === target;
        b.classList.toggle('is-active', act);
        b.setAttribute('aria-selected', act ? 'true' : 'false');
      });
      detailPanel.querySelectorAll('[data-cc-fpane]').forEach(function (p) {
        p.hidden = p.getAttribute('data-cc-fpane') !== target;
      });
    };

    detailPanel.addEventListener('click', function (ev) {
      const t = ev.target && ev.target.closest ? ev.target : null;
      if (!t) return;
      const tvTab = t.closest('[data-tv-fmenu]');
      if (tvTab) {
        switchTvFuncMenu(tvTab.getAttribute('data-tv-fmenu'));
        return;
      }
      const tvJump = t.closest('[data-tv-fmenu-jump]');
      if (tvJump) {
        switchTvFuncMenu(tvJump.getAttribute('data-tv-fmenu-jump'));
        return;
      }
      const ccTab = t.closest('[data-cc-fmenu]');
      if (ccTab) {
        switchCcFuncMenu(ccTab.getAttribute('data-cc-fmenu'));
        return;
      }
      const ccJump = t.closest('[data-cc-fmenu-jump]');
      if (ccJump) {
        switchCcFuncMenu(ccJump.getAttribute('data-cc-fmenu-jump'));
        return;
      }
      const otaBtn = t.closest('[data-ux-primary-ota]');
      if (otaBtn) {
        const dev = getSelectedDeviceObj();
        if (dev && UX.triggerDirectApkOta) {
          UX.triggerDirectApkOta(dev, otaBtn);
        } else {
          const hdrOta = document.getElementById('btnHeaderQuickOta');
          if (hdrOta) hdrOta.click();
        }
        return;
      }
      const proxyBtn = t.closest('[data-ux-proxy-click]');
      if (proxyBtn) {
        const targetEl = document.getElementById(proxyBtn.getAttribute('data-ux-proxy-click'));
        if (targetEl) targetEl.click();
      }
    });
  }

  function ensureDetailTabsBar() {
    const detailPanel = document.getElementById('deviceDetailPanel');
    const headerCard = document.getElementById('detHeaderCard');
    bindControlFunctionalSubMenus();
    if (!detailPanel || !headerCard || document.getElementById('cmisDevDetailTabs')) return;

    // Ẩn nút chuyển chế độ 2 mục cũ trên header (đã tích hợp vào 4 tab chuẩn của Chi tiết thiết bị)
    const oldSwitch = document.getElementById('detViewModeSwitch');
    if (oldSwitch) oldSwitch.hidden = true;

    const quickStrip = document.createElement('div');
    quickStrip.id = 'uxDevQuickSummaryStrip';
    quickStrip.className = 'ux-dev-qstrip';
    quickStrip.hidden = true;

    const onBoxBanner = document.createElement('div');
    onBoxBanner.id = 'uxDevOnBoxSetupGuideBanner';
    onBoxBanner.className = 'ux-onbox-setup-banner';
    onBoxBanner.hidden = true;

    const tabsBar = document.createElement('div');
    tabsBar.id = 'cmisDevDetailTabs';
    tabsBar.className = 'ux-dev-tabs';
    tabsBar.setAttribute('role', 'tablist');
    tabsBar.setAttribute('aria-label', 'Không gian chi tiết TV Box');
    tabsBar.innerHTML =
      '<div class="ux-dev-tabs-group">' +
        '<button type="button" role="tab" class="ux-dev-tab is-active" data-dev-tab="control" aria-selected="true">1. Điều khiển</button>' +
        '<button type="button" role="tab" class="ux-dev-tab" data-dev-tab="localhost" aria-selected="false">2. Giao diện gốc 1:1</button>' +
        '<button type="button" role="tab" class="ux-dev-tab" data-dev-tab="config" aria-selected="false">3. Cấu hình &amp; Cập nhật</button>' +
        '<button type="button" role="tab" class="ux-dev-tab" data-dev-tab="history" aria-selected="false">4. Lịch sử &amp; Kỹ thuật</button>' +
      '</div>' +
      '<button type="button" class="dev-mini-btn ux-master-fold-btn" id="btnUxToggleAllDetailFolds">Mở rộng tất cả ▾</button>';

    headerCard.insertAdjacentElement('afterend', quickStrip);
    quickStrip.insertAdjacentElement('afterend', onBoxBanner);
    onBoxBanner.insertAdjacentElement('afterend', tabsBar);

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

    const btnMasterFold = tabsBar.querySelector('#btnUxToggleAllDetailFolds');
    if (btnMasterFold) {
      btnMasterFold.addEventListener('click', function () {
        const folds = Array.prototype.slice.call(detailPanel.querySelectorAll('details.ux-sec-fold, details.ux-fold-clean'));
        const visibleFolds = folds.filter(function (f) { return f.offsetParent !== null; });
        const targetList = visibleFolds.length ? visibleFolds : folds;
        const anyClosed = targetList.some(function (f) { return !f.open; });
        devScope.allDetailFoldsExpanded = anyClosed;
        targetList.forEach(function (f) { f.open = anyClosed; });
        btnMasterFold.textContent = anyClosed ? 'Thu gọn bớt ▴' : 'Mở rộng tất cả ▾';
      });
    }

    const btnStep1Toggle = document.getElementById('btnToggleStep1DeviceList');
    const step1Body = document.getElementById('fleetStep1CollapsibleBody');
    if (btnStep1Toggle && step1Body && !btnStep1Toggle._bound) {
      btnStep1Toggle._bound = true;
      btnStep1Toggle.addEventListener('click', function () {
        const willCollapse = !step1Body.hidden;
        step1Body.hidden = willCollapse;
        btnStep1Toggle.setAttribute('aria-expanded', willCollapse ? 'false' : 'true');
        btnStep1Toggle.textContent = willCollapse ? 'Mở rộng danh sách ▾' : 'Thu gọn danh sách ▴';
      });
    }

    const btnStep1AllGroups = document.getElementById('btnToggleStep1AllGroups');
    if (btnStep1AllGroups && !btnStep1AllGroups._bound) {
      btnStep1AllGroups._bound = true;
      btnStep1AllGroups.addEventListener('click', function () {
        const nextExp = !Boolean(core.state.forceExpandAllStep1Groups);
        core.state.forceExpandAllStep1Groups = nextExp;
        core.state.collapsedGroups = {};
        if (core.state.renderSigs) core.state.renderSigs['deviceList'] = '';
        if (step1Body && step1Body.hidden) {
          step1Body.hidden = false;
          if (btnStep1Toggle) {
            btnStep1Toggle.setAttribute('aria-expanded', 'true');
            btnStep1Toggle.textContent = 'Thu gọn danh sách ▴';
          }
        }
        core.renderAll();
        btnStep1AllGroups.textContent = nextExp ? 'Thu gọn các nhóm ▴' : 'Mở rộng các nhóm ▾';
      });
    }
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
    const homeOsKnown = Boolean(dev.systemHomeOsKnown || dev.isDefaultHomeLauncher !== undefined);
    const homeOsOk = homeOsKnown
      ? Boolean(dev.isDefaultHomeLauncher || dev.systemHomeOsEnabled || dev.isDeviceOwner)
      : Boolean(a11yOk && dev.allMandatoryPermissionsGranted !== false);
    const reb3 = core.evaluateDeviceReboot3Conditions
      ? core.evaluateDeviceReboot3Conditions(dev)
      : { ready: Boolean(a11yOk && homeOsOk && dev.batteryOptimizationIgnored), a11yOk: a11yOk, homeOk: homeOsOk, batteryOk: Boolean(dev.batteryOptimizationIgnored), doneCount: (a11yOk ? 1 : 0) + (homeOsOk ? 1 : 0) + (dev.batteryOptimizationIgnored ? 1 : 0), missingLabels: [] };
    const batteryOk = Boolean(reb3.batteryOk);
    const twoPillarsOk = Boolean(a11yOk && homeOsOk);
    const fullPermsOk = twoPillarsOk && dev.allMandatoryPermissionsGranted !== false;
    const donePillars = (a11yOk ? 1 : 0) + (homeOsOk ? 1 : 0);
    const a11yTxt = a11yOk ? 'ĐÃ CÀI' : 'CHƯA CÀI (BẮT BUỘC)';
    const homeOsTxt = homeOsOk ? 'ĐÃ CÀI' : 'CHƯA CÀI (BẮT BUỘC)';
    const batteryTxt = batteryOk ? 'ĐÃ TẮT PIN' : 'CHƯA TẮT PIN (KHÓA RESET)';
    const pwrTxt = dev.rootStatusText || (dev.rooted ? 'Đã Root' : (dev.isDeviceOwner ? 'Device Owner' : 'Tiêu chuẩn'));
    const boxPath = dev.boxConsolePath || ('/box/' + encodeURIComponent(dev.boxSlug || sid) + '/');

    const allDevs = (core.state.overview && Array.isArray(core.state.overview.devices)) ? core.state.overview.devices : [];
    const filteredDevs = getFilteredDevicesList(false);
    const inFiltered = filteredDevs.length > 0 && filteredDevs.some(function (x) { return x.deviceId === dev.deviceId; });
    const navPool = inFiltered ? filteredDevs : allDevs;
    const isScopedPool = inFiltered && filteredDevs.length < allDevs.length;
    const curIdx = navPool.findIndex(function (x) { return x.deviceId === dev.deviceId; });
    const hasNeighbors = navPool.length > 1 && curIdx >= 0;
    const locTxt = dev.location || dev.customTag || '';
    const queuedCnt = Number(dev.queuedCmdCount) || 0;
    const driftSec = typeof dev.clockDriftSeconds === 'number' ? dev.clockDriftSeconds : null;
    const hasClockDrift = Boolean(dev.online && driftSec !== null && Math.abs(driftSec) > 300);
    const freeMb = typeof dev.freeStorageMb === 'number' ? dev.freeStorageMb : null;
    const hasLowStorage = Boolean(dev.online && freeMb !== null && freeMb >= 0 && freeMb < 180);
    const pendOfflineCnt = isPz ? (Number(dev.pendingCheckInCount) || 0) : (Number(dev.offlinePendingCards) || 0);

    const sig = JSON.stringify([
      dev.deviceId, curIdx, navPool.length, isScopedPool, locTxt, canOp, dev.online, dev.wsConnected, Boolean(dev.maintenance), Boolean(dev.pinLocked), dev.pinLockNote || '', Boolean(dev.hasScreenshot), hwCode, lanTxt,
      unitTxt, Boolean(dev.branchId), acctTxt, a11yOk, dev.accessibilityKnown, homeOsKnown, homeOsOk, batteryOk, Boolean(dev.batteryOptimizationKnown), reb3.ready, Boolean(dev.homeOsProvidedBySibling), pwrTxt, boxPath, queuedCnt, pendOfflineCnt, hasClockDrift ? Math.round(driftSec / 60) : 0, hasLowStorage ? freeMb : -1
    ]);
    if (strip._sig === sig) return;
    strip._sig = sig;

    const jumpWindowStart = Math.max(0, (curIdx >= 0 ? curIdx : 0) - 150);
    const jumpSlice = navPool.slice(jumpWindowStart, jumpWindowStart + 300);
    if (curIdx >= 0 && !jumpSlice.some(function (x) { return x.deviceId === dev.deviceId; })) {
      jumpSlice.unshift(dev);
    }

    strip.className = 'ux-dev-qstrip ' + (dev.online ? 'is-box-running' : 'is-box-stopped');
    const detailPanelEl = document.getElementById('deviceDetailPanel');
    if (detailPanelEl && detailPanelEl.classList) {
      detailPanelEl.classList.toggle('is-box-running', Boolean(dev.online));
      detailPanelEl.classList.toggle('is-box-stopped', !dev.online);
    }

    strip.innerHTML =
      '<div class="ux-single-dev-picker">' +
        '<div class="ux-single-dev-picker-nav">' +
          '<span class="id-pill">ID ' + esc(core.getDevShortId(dev)) + '</span>' +
          '<span class="ux-app-kind-pill ' + (isPz ? 'is-paluzz' : 'is-cardreader') + '">' + (isPz ? 'PM Chấm công' : 'PM Quẹt thẻ') + '</span>' +
          '<span class="tag ' + (dev.maintenance ? 'tag-warn' : (dev.online ? 'tag-ok' : 'tag-err')) + '" title="' + (dev.maintenance ? 'Đang bảo trì' : (dev.online ? 'ON · Đang chạy trực tuyến' : 'OFF · Mất tín hiệu')) + '">' + (dev.maintenance ? 'Bảo trì' : (dev.online ? 'ON' : 'OFF')) + '</span>' +
          (dev.pinLocked ? '<span class="tag tag-pin-locked" title="Đã khóa Mã PIN 4 chữ số bảo vệ ổn định">Đã khóa PIN 4 số</span>' : '') +
          (hasNeighbors
            ? '<button type="button" class="dev-mini-btn" id="btnUxStripPrevDev" title="Chuyển sang TV Box trước đó trong danh sách đang lọc">‹ Trước</button>'
            : '') +
          '<select id="uxStripJumpDeviceSel" class="input ux-strip-jump-sel" aria-label="Chọn nhanh từng TV Box để kiểm tra và setup">' +
            jumpSlice.map(function (item, idx) {
              const absPos = jumpWindowStart + idx + 1;
              const iSid = core.getDevShortId(item);
              const iSt = item.maintenance ? 'BẢO TRÌ' : (item.online ? 'ON' : 'OFF');
              const iIp = item.lanIp || item.ip || '';
              const iUnit = item.branchId
                ? ([item.schoolName, item.branchName].filter(Boolean).join(' › '))
                : 'Chưa gán đơn vị';
              return '<option value="' + esc(item.deviceId) + '"' + (item.deviceId === dev.deviceId ? ' selected' : '') + '>' +
                '(' + absPos + '/' + navPool.length + (isScopedPool ? ' lọc' : '') + ') [' + iSt + '] ID ' + esc(iSid) + ' · ' + esc(item.name || item.deviceName || 'TV Box') +
                (iIp ? (' · IP ' + esc(iIp)) : '') + ' · ' + esc(iUnit) +
              '</option>';
            }).join('') +
          '</select>' +
          (hasNeighbors
            ? '<button type="button" class="dev-mini-btn" id="btnUxStripNextDev" title="Chuyển sang TV Box kế tiếp trong danh sách đang lọc">Tiếp ›</button>'
            : '') +
        '</div>' +
        (canOp
          ? ('<div class="ux-single-dev-picker-acts">' +
              '<button type="button" class="btn btn-sm btn-primary" id="btnUxStripPrimarySetup">' + (dev.branchId ? 'Setup máy này' : '+ Gán &amp; Setup máy này') + '</button>' +
              '<button type="button" class="dev-mini-btn" id="btnUxStripNewBoxMac" title="Setup máy mới hoặc khai báo theo MAC / Mã 6 số">+ Máy khác</button>' +
            '</div>')
          : '') +
      '</div>' +
      '<div class="ux-dev-qstrip-facts">' +
        '<span class="ux-qfact"><span>Đơn vị:</span><b>' + esc(unitTxt) + '</b></span>' +
        '<span class="ux-qfact"><span>Mạng LAN:</span><b class="mono">Box ' + esc(dev.lanIp || '—') + (dev.switchIp ? (' · Sw ' + esc(dev.switchIp)) : '') + '</b></span>' +
        '<span class="ux-qfact"><span>Bản APK:</span><b class="mono">v' + esc(dev.appVersion || dev.versionName || '1.0') + '</b></span>' +
        '<span class="tag ' + (reb3.ready ? 'tag-ok' : 'tag-warn') + '" title="' + esc(reb3.summaryText || '') + '">' +
          (reb3.ready ? 'Đủ 2/2 ĐK Reset' : ('ĐK Reset: ' + reb3.doneCount + '/2')) +
        '</span>' +
        (!a11yOk && canOp ? '<button type="button" class="dev-mini-btn" id="btnUxStripEnableA11y" title="Bước 1/2: Bật Trợ năng trên TV Box">1. Trợ năng TV</button>' : '') +
        (!homeOsOk && canOp ? '<button type="button" class="dev-mini-btn" id="btnUxStripSetHomeOs" title="Bước 2/2: Cài làm Màn hình chính TV Box">2. Màn hình chính</button>' : '') +
        (queuedCnt > 0
          ? ('<span class="ux-qfact"><span>Lệnh chờ mạng:</span><b>' + queuedCnt + ' lệnh</b>' +
              (canOp ? ' <button type="button" class="dev-mini-btn" id="btnUxStripClearPendingCmds">Hủy lệnh chờ</button>' : '') +
            '</span>')
          : '') +
        (pendOfflineCnt > 0
          ? ('<span class="tag tag-warn" title="Số lượt dữ liệu đã lưu an toàn dưới bộ nhớ Local của Box khi mất mạng/Server chậm, tự động đẩy lên ngay khi có mạng">Lưu Local chờ đẩy: ' + pendOfflineCnt + '</span>' +
              (canOp && dev.online ? ' <button type="button" class="dev-mini-btn" id="btnUxStripFlushOfflineNow">Đẩy bù ngay</button>' : ''))
          : '') +
        (hasClockDrift ? ('<span class="tag tag-warn">Lệch giờ ' + Math.round(Math.abs(driftSec) / 60) + 'p</span>') : '') +
        (hasLowStorage ? ('<span class="tag tag-warn">Bộ nhớ còn ' + freeMb + ' MB</span>') : '') +
      '</div>' +
      '<div class="ux-dev-qstrip-btns">' +
        (canOp
          ? ('<button type="button" class="dev-mini-btn' + (dev.pinLocked ? ' is-pin-locked-btn' : '') + '" id="btnUxStripPinLockToggle" title="' + (dev.pinLocked ? 'Mở khóa Mã PIN 4 chữ số của TV Box này' : 'Đặt Mã PIN 4 chữ số để khóa bảo vệ TV Box đã hoạt động ổn định') + '">' +
              (dev.pinLocked ? 'Mở khóa PIN' : 'Khóa PIN 4 số') +
            '</button>')
          : '') +
        '<button type="button" class="dev-mini-btn" id="btnUxStripConnHist">Lịch sử IP</button>' +
        (canOp ? '<button type="button" class="dev-mini-btn" id="btnUxStripUpdateApk">Update APK</button>' : '') +
        ((dev.online || dev.hasScreenshot) ? '<button type="button" class="dev-mini-btn" id="btnUxStripViewScreen">Xem màn TV</button>' : '') +
        (canOp
          ? ('<button type="button" class="dev-mini-btn' + (!reb3.ready ? ' is-reboot-locked' : '') + '" id="btnUxStripRebootModal" style="color:' + (reb3.ready ? 'var(--err-text)' : 'var(--warn-text)') + ';border-color:' + (reb3.ready ? 'var(--err-border)' : 'var(--warn-border)') + '" title="' + esc(reb3.summaryText || '') + '">' +
              (reb3.ready ? 'Reset' : ('Reset (Khóa ' + reb3.doneCount + '/2)')) +
            '</button>')
          : '') +
        '<details class="ux-drop is-right">' +
          '<summary class="dev-mini-btn">Chi tiết &amp; Tác vụ ▾</summary>' +
          '<div class="ux-drop-menu" style="min-width:265px">' +
            '<div class="ux-drop-sec">Thông số định danh máy</div>' +
            '<div class="ux-drop-kv"><span>Mã cứng:</span><b class="mono">' + esc(hwCode) + '</b></div>' +
            '<div class="ux-drop-kv"><span>IP LAN:</span><b class="mono">' + esc(lanTxt) + '</b></div>' +
            (dev.switchIp ? ('<div class="ux-drop-kv"><span>IP Switch:</span><b class="mono">' + esc(dev.switchIp) + '</b></div>') : '') +
            (locTxt ? ('<div class="ux-drop-kv"><span>Vị trí:</span><b>' + esc(locTxt) + '</b></div>') : '') +
            '<div class="ux-drop-kv"><span>Tài khoản:</span><b>' + esc(acctTxt) + '</b></div>' +
            '<div class="ux-drop-kv"><span>Quyền nguồn:</span><b>' + esc(pwrTxt) + '</b></div>' +
            '<div class="ux-drop-kv"><span>Hệ điều hành TV:</span><b>' + esc(dev.homeOsProvidedBySibling ? 'ĐÃ CÀI (APP CÙNG BOX)' : homeOsTxt) + '</b></div>' +
            '<div class="ux-drop-sep"></div>' +
            (canOp
              ? ('<button type="button" class="ux-drop-item" id="btnUxStripQuickSetup">' + (dev.branchId ? 'Cấu hình trực tiếp / Đổi đơn vị' : 'Gán đơn vị &amp; Cấu hình trực tiếp') + '</button>' +
                 '<button type="button" class="ux-drop-item" id="btnUxStripRenameUnit">Đổi tên Box &amp; Phân nhóm nhanh</button>' +
                 (isPz ? '<button type="button" class="ux-drop-item" id="btnUxStripEnterKiosk">Bật màn Trực Kiosk 24/7 tối giản trên TV</button>' : '') +
                 (dev.branchId && core.openBranchGpsModal ? '<button type="button" class="ux-drop-item" id="btnUxStripBranchGps">Ghim / Xem vị trí Google Maps</button>' : '') +
                 '<button type="button" class="ux-drop-item" id="btnUxStripToggleMaint">' + (dev.maintenance ? 'Tắt chế độ Bảo trì' : 'Bật chế độ Bảo trì') + '</button>' +
                 ((dev.online && dev.wsConnected && dev.supportsWebConsoleTunnel !== false)
                   ? ('<a class="ux-drop-item" href="' + esc(boxPath) + '" target="_blank" rel="noopener">Mở tab Localhost riêng</a>')
                   : '') +
                 (core.canUserMinRole('admin')
                   ? '<div class="ux-drop-sep"></div><button type="button" class="ux-drop-item is-danger" id="btnUxStripDeleteBox">Xóa Box khỏi hệ thống</button>'
                   : ''))
              : (dev.branchId && core.buildGoogleMapsSearchUrl
                  ? ('<a class="ux-drop-item" href="' + esc(core.buildGoogleMapsSearchUrl({ id: dev.branchId, name: dev.branchName, schoolName: dev.schoolName, wardName: dev.wardName, provinceName: dev.provinceName })) + '" target="_blank" rel="noopener">Mở vị trí trên Google Maps</a>')
                  : '')) +
          '</div>' +
        '</details>' +
      '</div>';

    const btnStripPin = document.getElementById('btnUxStripPinLockToggle');
    if (btnStripPin) {
      btnStripPin.onclick = function () {
        if (core.openDevicePinLockModal) core.openDevicePinLockModal(dev);
      };
    }
    const btnStripHist = document.getElementById('btnUxStripConnHist');
    if (btnStripHist) {
      btnStripHist.onclick = function () {
        if (UX.openConnectionHistory) UX.openConnectionHistory(dev);
      };
    }
    const btnStripOta = document.getElementById('btnUxStripUpdateApk');
    if (btnStripOta) {
      btnStripOta.onclick = function () {
        if (UX.triggerDirectApkOta) UX.triggerDirectApkOta(dev, btnStripOta);
      };
    }

    const btnFlushOff = document.getElementById('btnUxStripFlushOfflineNow');
    if (btnFlushOff) {
      btnFlushOff.onclick = function () {
        core.sendDeviceCommand(isPz ? 'chamcong' : 'action', {
          action: isPz ? 'push_pending' : 'sync_offline_now',
          payload: {}
        });
      };
    }
    const btnClearPend = document.getElementById('btnUxStripClearPendingCmds');
    if (btnClearPend) {
      btnClearPend.onclick = async function () {
        btnClearPend.disabled = true;
        const r = await core.api('POST', '/api/admin/devices/' + encodeURIComponent(dev.deviceId) + '/clear-pending-commands', {});
        btnClearPend.disabled = false;
        if (r) {
          core.toast(r.message || 'Đã hủy toàn bộ lệnh chờ của TV Box.');
          core.refreshOverview();
        }
      };
    }

    const btnStripGps = document.getElementById('btnUxStripBranchGps');
    if (btnStripGps && dev.branchId && core.openBranchGpsModal) {
      btnStripGps.onclick = function () {
        core.openBranchGpsModal(dev.branchId);
      };
    }

    const btnA11y = document.getElementById('btnUxStripEnableA11y');
    if (btnA11y) {
      btnA11y.onclick = function () {
        core.sendDeviceCommand(isPz ? 'chamcong' : 'action', { action: 'open_accessibility', payload: {} });
      };
    }
    const btnHomeOs = document.getElementById('btnUxStripSetHomeOs');
    if (btnHomeOs) {
      btnHomeOs.onclick = function () {
        core.sendDeviceCommand(isPz ? 'chamcong' : 'action', { action: 'set_system_home', payload: { enabled: true, interactive: true } });
      };
    }
    const btnBattOpt = document.getElementById('btnUxStripDisableBatteryOpt');
    if (btnBattOpt) {
      btnBattOpt.onclick = function () {
        core.sendDeviceCommand(isPz ? 'chamcong' : 'action', { action: 'open_battery_settings', payload: {} });
      };
    }
    const btnStripNextPerm = document.getElementById('btnUxStripOpenNextPerm');
    if (btnStripNextPerm) {
      btnStripNextPerm.onclick = function () {
        setDeviceDetailTab('control');
        core.sendDeviceCommand(isPz ? 'chamcong' : 'action', { action: 'open_next_permission', payload: {} });
        const liveBtn = document.getElementById(isPz ? 'btnCcToggleLiveScreen' : 'btnToggleLiveScreen');
        if (liveBtn && core.state && !core.state.liveScreenActive) liveBtn.click();
      };
    }
    const btnStripKiosk = document.getElementById('btnUxStripEnterKiosk');
    if (btnStripKiosk) {
      btnStripKiosk.onclick = function () {
        core.sendDeviceCommand('chamcong', { action: 'enter_kiosk', payload: {} });
      };
    }
    const btnOnBoxG = document.getElementById('btnUxStripOnBoxGuide');
    if (btnOnBoxG) {
      btnOnBoxG.onclick = function () {
        devScope.forceExpandOnBoxGuide = !devScope.forceExpandOnBoxGuide;
        const b = document.getElementById('uxDevOnBoxSetupGuideBanner');
        if (b) b._sig = '';
        renderOnBoxSetupGuideBanner(dev);
      };
    }
    const btnSc = document.getElementById('btnUxStripViewScreen');
    if (btnSc) {
      btnSc.onclick = function () {
        if (UX.openLiveTvLightbox) UX.openLiveTvLightbox(dev);
      };
    }
    const btnStripReb = document.getElementById('btnUxStripRebootModal');
    if (btnStripReb) {
      btnStripReb.onclick = function () {
        if (core.openBoxSystemResetModal) core.openBoxSystemResetModal(dev);
      };
    }
    const btnStripRen = document.getElementById('btnUxStripRenameUnit');
    if (btnStripRen) {
      btnStripRen.onclick = function () {
        if (core.openClassifyModal) core.openClassifyModal(dev);
      };
    }
    const btnStripDel = document.getElementById('btnUxStripDeleteBox');
    if (btnStripDel) {
      btnStripDel.onclick = function () {
        const delBtn = document.getElementById('btnDeleteDevice');
        if (delBtn) delBtn.click();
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
    const btnPrimaryQs = document.getElementById('btnUxStripPrimarySetup');
    if (btnPrimaryQs) {
      btnPrimaryQs.onclick = function () {
        core.openQuickSetupModal({ dev: dev });
      };
    }
    const btnNewBoxMac = document.getElementById('btnUxStripNewBoxMac');
    if (btnNewBoxMac) {
      btnNewBoxMac.onclick = function () {
        core.openQuickSetupModal({ addNew: true });
      };
    }
    const jumpSel = document.getElementById('uxStripJumpDeviceSel');
    if (jumpSel) {
      jumpSel.onchange = function (ev) {
        const nextId = ev.target && ev.target.value;
        if (nextId && nextId !== dev.deviceId && core.jumpToFleetDevice) {
          core.jumpToFleetDevice(nextId);
        }
      };
    }
    const jumpNeighbor = function (delta) {
      if (!hasNeighbors) return;
      const nextIdx = (curIdx + delta + navPool.length) % navPool.length;
      const target = navPool[nextIdx];
      if (target && core.jumpToFleetDevice) core.jumpToFleetDevice(target.deviceId);
    };
    const btnPrev = document.getElementById('btnUxStripPrevDev');
    if (btnPrev) btnPrev.onclick = function () { jumpNeighbor(-1); };
    const btnNext = document.getElementById('btnUxStripNextDev');
    if (btnNext) btnNext.onclick = function () { jumpNeighbor(1); };
  }

  function renderOnBoxSetupGuideBanner() {
    const mount = document.getElementById('uxDevOnBoxSetupGuideBanner');
    if (mount) {
      mount.hidden = true;
      mount.innerHTML = '';
    }
    return;
  }

  function _unusedLegacyOnBoxSetupBanner(dev) {
    const mount = document.getElementById('uxDevOnBoxSetupGuideBanner');
    if (!mount || !core) return;
    if (!dev) {
      mount.hidden = true;
      mount._sig = '';
      return;
    }
    mount.hidden = false;

    const esc = core.escHtml;
    const canOp = core.canUserMinRole('operator');
    const isPz = core.isPaluzzBox(dev);
    const appTitleOnTv = isPz ? 'Chấm Công Điểm Danh' : 'CardReader TV Box (Quẹt Thẻ Đón Trả)';
    const localPort = dev.lanPort || (isPz ? 8080 : 8686);
    const lanPortalTxt = dev.lanIp ? ('http://' + dev.lanIp + ':' + localPort) : ('http://<IP-LAN-TVBox>:' + localPort);

    const a11yOk = Boolean(dev.accessibilityEnabled);
    const homeOsKnown = Boolean(dev.systemHomeOsKnown || dev.isDefaultHomeLauncher !== undefined);
    const homeOsOk = homeOsKnown
      ? Boolean(dev.isDefaultHomeLauncher || dev.systemHomeOsEnabled || dev.isDeviceOwner)
      : Boolean(a11yOk && dev.allMandatoryPermissionsGranted !== false);
    const twoPillarsOk = Boolean(a11yOk && homeOsOk);
    const fullPermsOk = twoPillarsOk && dev.allMandatoryPermissionsGranted !== false;
    const hardPowerOk = Boolean(dev.rooted || dev.isDeviceOwner || a11yOk);
    const unitOk = Boolean(dev.branchId);
    const hasAcct = Boolean(dev.loggedInUser || (dev.config && dev.config.username));
    const usbCnt = Number(dev.usbScannersCount != null ? dev.usbScannersCount : (dev.scanOk || 0)) || 0;
    const termOk = Number(dev.fkTerminalsConnected != null ? dev.fkTerminalsConnected : (dev.scanOk || 0)) || 0;
    const termTot = Number(dev.fkTerminalsTotal != null ? dev.fkTerminalsTotal : (dev.scanTotal || 0)) || 0;
    const scannerOk = isPz ? (termTot > 0 && termOk >= termTot) : (usbCnt > 0);

    const checklist = [
      {
        num: 1,
        key: 'a11y',
        criticalRed: !a11yOk,
        done: a11yOk,
        title: '1. Trợ năng TV Box (1/2)',
        statusTxt: a11yOk ? 'ĐÃ XONG' : 'CHƯA BẬT — BÁO ĐỎ BẮT BUỘC',
        detail: a11yOk ? '' : ('Cài đặt TV › Hỗ trợ tiếp cận / Trợ năng › BẬT "' + appTitleOnTv + '".')
      },
      {
        num: 2,
        key: 'perms247',
        criticalRed: !homeOsOk,
        done: homeOsOk,
        title: '2. Giao diện Hệ thống TV (2/2)',
        statusTxt: homeOsOk ? 'ĐÃ XONG' : 'CHƯA ĐẶT — BÁO ĐỎ BẮT BUỘC',
        detail: homeOsOk ? '' : ('Đặt "' + appTitleOnTv + '" làm Màn hình chính mặc định để mở máy vào thẳng App.')
      },
      {
        num: 3,
        key: 'power',
        criticalRed: !hardPowerOk,
        done: hardPowerOk,
        title: '3. Khởi động nguồn cứng',
        statusTxt: hardPowerOk ? 'ĐÃ XONG' : 'CHỜ TRỢ NĂNG',
        detail: hardPowerOk ? '' : 'Bật Trợ năng ở Mục 1 trên TV Box chưa Root.'
      },
      {
        num: 4,
        key: 'unit',
        criticalRed: false,
        done: unitOk,
        title: '4. Đơn vị 4 cấp & Vị trí cổng',
        statusTxt: unitOk ? 'ĐÃ XONG' : (!dev.branchId ? 'THIẾU PHÂN HIỆU' : 'THIẾU VỊ TRÍ'),
        detail: unitOk ? '' : 'Bấm "Setup trọn gói" điền đủ Tỉnh › Xã › Trường › Phân hiệu, Vị trí cổng & Đầu mối.'
      },
      {
        num: 5,
        key: 'account',
        criticalRed: false,
        done: hasAcct,
        title: '5. Tài khoản trường',
        statusTxt: hasAcct ? 'ĐÃ XONG' : 'CHƯA NẠP TK',
        detail: hasAcct ? '' : ('Nhập Tài khoản & Mật khẩu trường trên Web Tổng hoặc ' + lanPortalTxt + '.')
      },
      {
        num: 6,
        key: 'scanner',
        criticalRed: false,
        done: scannerOk,
        title: isPz ? '6. Máy chấm công LAN' : '6. Đầu đọc thẻ USB',
        statusTxt: scannerOk ? 'ĐÃ XONG' : (isPz ? 'CHƯA NỐI MÁY' : 'CHỜ CẮM USB'),
        detail: scannerOk ? '' : (isPz ? 'Bấm "Dò LAN" hoặc thêm IP máy Khuôn mặt / Vân tay.' : 'Cắm đầu đọc thẻ RFID vào cổng USB TV Box.')
      }
    ];

    const nextBannerDevId = dev.deviceId || dev.key || '';
    if (devScope.lastBannerDevId !== nextBannerDevId) {
      devScope.lastBannerDevId = nextBannerDevId;
      devScope.forceExpandOnBoxGuide = false;
    }
    const doneCount = checklist.filter(function (c) { return c.done; }).length;
    const allSixDone = doneCount === checklist.length;
    // Tự động bung mở toàn bộ khi thiếu 1 trong 2 trụ cột bắt buộc (Trợ năng hoặc Giao diện Hệ thống — báo đỏ!)
    const isExpanded = !twoPillarsOk || Boolean(devScope.forceExpandOnBoxGuide);

    const sig = JSON.stringify([
      dev.deviceId, canOp, isPz, dev.online, a11yOk, homeOsOk, fullPermsOk, hardPowerOk, unitOk, hasAcct, scannerOk,
      doneCount, isExpanded, dev.location || '', dev.lanIp || '', dev.loggedInUser || (dev.config && dev.config.username) || ''
    ]);
    if (mount._sig === sig) return;
    mount._sig = sig;

    mount.className = 'ux-onbox-setup-banner ' + (!twoPillarsOk ? 'is-red-alert' : (allSixDone ? 'is-all-ok' : 'is-pending-setup'));

    if (!isExpanded) {
      mount.innerHTML =
        '<div class="ux-onbox-compact-row">' +
          '<div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;min-width:0">' +
            '<span class="tag ' + (allSixDone ? 'tag-ok' : 'tag-warn') + ' mono">' + doneCount + '/6 bước chuẩn</span>' +
            '<b style="font-size:0.81rem">' +
              (allSixDone
                ? 'Đã cài đặt hoàn chỉnh 6/6 mục.'
                : ('Đã xong ' + doneCount + '/6 · Còn thiếu: ' +
                    checklist.filter(function (c) { return !c.done; }).map(function (c) { return c.title.replace(/^\d+\.\s*/, ''); }).join(', ') + '.')) +
            '</b>' +
          '</div>' +
          '<div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center">' +
            (!allSixDone && canOp && (!unitOk || !hasAcct)
              ? '<button type="button" class="btn btn-sm btn-primary" id="btnUxCompactFinishSetup">Setup đủ thông tin</button>'
              : '') +
            '<button type="button" class="dev-mini-btn" id="btnUxCompactDossier2d">Biên bản 2D</button>' +
            '<button type="button" class="dev-mini-btn" id="btnUxExpandOnBoxGuide">Chi tiết (' + doneCount + '/6)</button>' +
          '</div>' +
        '</div>';
      const cmpFinB = document.getElementById('btnUxCompactFinishSetup');
      if (cmpFinB) {
        cmpFinB.onclick = function () { core.openQuickSetupModal({ dev: dev }); };
      }
      const cmpDosB = document.getElementById('btnUxCompactDossier2d');
      if (cmpDosB) {
        cmpDosB.onclick = function () { open2dHandoverDossierModal({ dev: dev }); };
      }
      const expB = document.getElementById('btnUxExpandOnBoxGuide');
      if (expB) {
        expB.onclick = function () {
          devScope.forceExpandOnBoxGuide = true;
          mount._sig = '';
          renderOnBoxSetupGuideBanner(dev);
        };
      }
      return;
    }

    mount.innerHTML =
      '<div class="ux-onbox-head">' +
        '<div style="flex:1 1 280px;min-width:min(100%,240px);overflow:hidden">' +
          '<div style="display:flex;align-items:center;gap:7px;flex-wrap:wrap;margin-bottom:3px">' +
            '<span class="tag ' + (!twoPillarsOk ? 'tag-err' : (allSixDone ? 'tag-ok' : 'tag-warn')) + '">' +
              (!a11yOk && !homeOsOk
                ? 'CẢNH BÁO ĐỎ · THIẾU CẢ 2 TRỤ CỘT HỆ THỐNG (0/2)'
                : (!a11yOk
                    ? 'CẢNH BÁO ĐỎ (1/2) · CHƯA BẬT TRỢ NĂNG TV'
                    : (!homeOsOk
                        ? 'CẢNH BÁO ĐỎ (2/2) · CHƯA ĐẶT LÀM GIAO DIỆN HỆ THỐNG'
                        : ('TIẾN ĐỘ SETUP TRÊN BOX: ' + doneCount + '/6 MỤC')))) +
            '</span>' +
            '<span class="tag mono">Hoàn tất ' + doneCount + '/6 bước</span>' +
          '</div>' +
          '<b class="ux-onbox-title">' +
            (!a11yOk
              ? 'Trên TV Box chỉ cần bấm OK bật Trợ năng (1 việc duy nhất) — toàn bộ bước còn lại &amp; cài Trường/Tài khoản đều làm từ xa trên cmis.io.vn'
              : (!fullPermsOk
                  ? 'Trợ năng đã BẬT — bấm "Hoàn tất nốt quyền từ xa" bên phải rồi nhấn OK trên Điều khiển từ xa của Web Tổng (0 cần chạm vào Tivi)'
                  : 'Trên TV Box đã xong — mọi cấu hình Trường, Tài khoản, Máy quét &amp; Cập nhật APK đều điều khiển từ xa 100%')) +
          '</b>' +
        '</div>' +
        '<div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center">' +
          (canOp && !a11yOk && dev.online
            ? '<button type="button" class="btn btn-sm btn-danger" id="btnUxOnBoxOpenA11y">1. Mở trang Trợ năng trên TV</button>'
            : '') +
          (canOp && a11yOk && !fullPermsOk && dev.online
            ? '<button type="button" class="btn btn-sm btn-primary" id="btnUxRemoteOpenNextPerm">Hoàn tất nốt quyền từ xa</button>'
            : '') +
          (canOp && !homeOsOk && dev.online
            ? '<button type="button" class="btn btn-sm btn-danger" id="btnUxOnBoxSetHomeOs">2. Mở chọn Hệ điều hành trên TV</button>'
            : '') +
          '<details class="ux-drop is-right">' +
            '<summary class="btn btn-sm btn-outline">Tiện ích cài đặt ▾</summary>' +
            '<div class="ux-drop-menu">' +
              (canOp && (!unitOk || !hasAcct)
                ? '<button type="button" class="ux-drop-item" id="btnUxOnBoxQuickSetup">Setup Đơn vị &amp; Tài khoản</button>'
                : '') +
              '<button type="button" class="ux-drop-item" id="btnUxOnBoxDossier2d">Biên bản Nghiệm thu</button>' +
              '<button type="button" class="ux-drop-item" id="btnUxOnBoxOpen2dStudio">Quy chuẩn Đấu nối &amp; Cài đặt</button>' +
            '</div>' +
          '</details>' +
          (twoPillarsOk
            ? '<button type="button" class="dev-mini-btn" id="btnUxCollapseOnBoxGuide">Thu gọn</button>'
            : '') +
        '</div>' +
      '</div>' +

      '<div class="ux-onbox-checklist-grid" style="margin-top:8px">' +
        checklist.map(function (item) {
          const cls = item.done ? 'is-ok' : (item.criticalRed ? 'is-red' : 'is-todo');
          const tagCls = item.done ? 'tag-ok' : (item.criticalRed ? 'tag-err' : 'tag-warn');
          return '<div class="ux-onbox-chk-item ' + cls + '" data-onbox-chk="' + item.key + '">' +
            '<div class="ux-onbox-chk-top">' +
              '<b>' + esc(item.title) + '</b>' +
              '<span class="tag ' + tagCls + '" style="font-size:0.68rem;padding:1px 7px;flex-shrink:0">' + esc(item.statusTxt) + '</span>' +
            '</div>' +
            (item.detail ? ('<div class="ux-onbox-chk-desc">' + esc(item.detail) + '</div>') : '') +
          '</div>';
        }).join('') +
      '</div>' +

      '<details class="ux-fold-clean" style="margin-top:8px">' +
        '<summary class="ux-fold-summary">' +
          '<b>Sơ đồ 4 khối &amp; 3 cách bật nhanh trên Tivi</b>' +
          '<span class="ux-fold-hint">Xem khi cần ▾</span>' +
        '</summary>' +
        '<div class="ux-fold-body">' +
          '<div id="uxOnBoxLive2dMap" class="ux-live-2d-map" style="margin-bottom:8px">' +
            '<div class="ux-live-2d-node ' + (twoPillarsOk ? 'is-ok' : 'is-red') + '">' +
              '<span class="ux-live-2d-step">KHỐI 1 · QUYỀN &amp; TRỢ NĂNG TV</span>' +
              '<b>' + (!a11yOk ? '1/2 CHƯA BẬT TRỢ NĂNG (ĐỎ)' : (!homeOsOk ? '2/2 CHƯA ĐẶT HOME OS (ĐỎ)' : 'ĐỦ 2/2: ĐÃ XONG')) + '</b>' +
              '<span>' + (homeOsOk ? 'Mở máy vào thẳng App' : 'Đặt Màn hình chính mặc định') + '</span>' +
            '</div>' +
            '<div class="ux-live-2d-wire ' + (twoPillarsOk ? 'is-ok' : 'is-red') + '"><span>Home OS</span><b>──►</b></div>' +
            '<div class="ux-live-2d-node ' + (dev.online ? 'is-ok' : 'is-red') + '">' +
              '<span class="ux-live-2d-step">KHỐI 2 · TV BOX</span>' +
              '<b>ID ' + esc(core.getDevShortId(dev)) + ' · ' + esc(isPz ? 'Chấm công :8080' : 'Quẹt thẻ :8686') + '</b>' +
              '<span class="mono">' + esc(dev.lanIp || dev.ip || 'Chưa có IP') + (hardPowerOk ? ' · Nguồn OK' : ' · Chờ nguồn') + '</span>' +
            '</div>' +
            '<div class="ux-live-2d-wire ' + (scannerOk ? 'is-ok' : 'is-warn') + '"><span>' + (isPz ? 'LAN' : 'USB') + '</span><b>──►</b></div>' +
            '<div class="ux-live-2d-node ' + (scannerOk ? 'is-ok' : 'is-warn') + '">' +
              '<span class="ux-live-2d-step">KHỐI 3 · MÁY QUÉT</span>' +
              '<b>' + (isPz
                ? (termTot > 0 ? ('Máy Mặt/VT: ' + termOk + '/' + termTot) : '0 Máy chấm LAN')
                : (usbCnt > 0 ? ('Đầu đọc USB: ' + usbCnt) : 'Chờ Đầu đọc USB')) + '</b>' +
              '<span>' + (isPz ? 'Cổng :80/:8000 · :5005' : 'Tự nhận USB HID') + '</span>' +
            '</div>' +
            '<div class="ux-live-2d-wire ' + (unitOk && hasAcct ? 'is-ok' : 'is-warn') + '"><span>WS</span><b>──►</b></div>' +
            '<div class="ux-live-2d-node ' + (unitOk && hasAcct ? 'is-ok' : 'is-warn') + '">' +
              '<span class="ux-live-2d-step">KHỐI 4 · ĐƠN VỊ &amp; TK</span>' +
              '<b>' + esc(unitOk ? (dev.branchName || dev.schoolName || 'Đã gán') : 'Thiếu Đơn vị/Vị trí') + '</b>' +
              '<span>' + esc(hasAcct ? ('TK: ' + (dev.loggedInUser || (dev.config && dev.config.username))) : 'Chưa nạp TK') + '</span>' +
            '</div>' +
          '</div>' +
          '<div class="ux-onbox-direct-steps">' +
            '<div class="ux-onbox-how-title">Máy TV Box chưa Root — chọn 1 trong 3 cách bật nhanh trên Tivi:</div>' +
            '<div class="ux-onbox-ways-grid">' +
              '<div class="ux-onbox-way-card">' +
                '<b>Cách 1 · Bấm ngay trên màn hình Tivi</b>' +
                '<span>Dùng Remote chọn mục báo đỏ › Gạt BẬT <b>' + esc(appTitleOnTv) + '</b> và chọn làm <b>Màn hình chính mặc định</b>.</span>' +
              '</div>' +
              '<div class="ux-onbox-way-card">' +
                '<b>Cách 2 · Mở từ Cài đặt Android TV</b>' +
                '<span>Vào <b>Cài đặt › Tùy chọn thiết bị › Hỗ trợ tiếp cận / Trợ năng</b> › BẬT App; vào <b>Ứng dụng mặc định</b> chọn App.</span>' +
              '</div>' +
              '<div class="ux-onbox-way-card">' +
                '<b>Cách 3 · Mở sẵn trang từ Web Tổng</b>' +
                '<span>Bấm nút đỏ <b>1</b> &amp; <b>2</b> ở trên để Tivi nhảy thẳng tới trang cài đặt, sau đó dùng Remote gạt BẬT.</span>' +
              '</div>' +
            '</div>' +
          '</div>' +
        '</div>' +
      '</details>';

    const btnOpenA11y = document.getElementById('btnUxOnBoxOpenA11y');
    if (btnOpenA11y) {
      btnOpenA11y.onclick = function () {
        core.sendDeviceCommand(isPz ? 'chamcong' : 'action', { action: 'open_accessibility', payload: {} });
      };
    }
    const btnSetHomeOs = document.getElementById('btnUxOnBoxSetHomeOs');
    if (btnSetHomeOs) {
      btnSetHomeOs.onclick = function () {
        core.sendDeviceCommand(isPz ? 'chamcong' : 'action', { action: 'set_system_home', payload: { enabled: true, interactive: true } });
      };
    }
    const btnRemNextPerm = document.getElementById('btnUxRemoteOpenNextPerm');
    if (btnRemNextPerm) {
      btnRemNextPerm.onclick = function () {
        setDeviceDetailTab('control');
        core.sendDeviceCommand(isPz ? 'chamcong' : 'action', { action: 'open_next_permission', payload: {} });
        const liveBtn = document.getElementById(isPz ? 'btnCcToggleLiveScreen' : 'btnToggleLiveScreen');
        if (liveBtn && core.state && !core.state.liveScreenActive) liveBtn.click();
      };
    }
    const btnSetup = document.getElementById('btnUxOnBoxQuickSetup');
    if (btnSetup) {
      btnSetup.onclick = function () {
        core.openQuickSetupModal({ dev: dev });
      };
    }
    const btnDos2d = document.getElementById('btnUxOnBoxDossier2d');
    if (btnDos2d) {
      btnDos2d.onclick = function () {
        open2dHandoverDossierModal({ dev: dev });
      };
    }
    const btn2dStu = document.getElementById('btnUxOnBoxOpen2dStudio');
    if (btn2dStu) {
      btn2dStu.onclick = function () {
        if (core.openWiringBlueprintModal) core.openWiringBlueprintModal('onbox');
      };
    }
    const btnCol = document.getElementById('btnUxCollapseOnBoxGuide');
    if (btnCol) {
      btnCol.onclick = function () {
        devScope.forceExpandOnBoxGuide = false;
        mount._sig = '';
        renderOnBoxSetupGuideBanner(dev);
      };
    }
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
    const st2Tone = !dev.online ? 'is-down' : (!dev.branchId ? 'is-warn' : 'is-ok');
    const st3Tone = isPz
      ? (termOk > 0 ? 'is-ok' : (dev.online ? 'is-warn' : 'is-down'))
      : (usbCnt > 0 ? 'is-ok' : (dev.online ? 'is-info' : 'is-down'));

    const pipeHasIssue = !dev.online || (isPz && termOk === 0) || pendCards > 0;
    mount.innerHTML =
      '<details class="ux-fold-clean ux-pipe-fold"' + (pipeHasIssue ? ' open' : '') + '>' +
        '<summary class="ux-fold-summary">' +
          '<div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">' +
            '<b style="font-size:0.8rem">Chuỗi kết nối 3 chặng (Server ⇄ TV Box ⇄ Máy quét)</b>' +
            '<span class="tag ' + (pipeHasIssue ? 'tag-warn' : 'tag-ok') + '" style="font-size:0.68rem">' +
              (pipeHasIssue ? 'Có chặng cần kiểm tra' : '3/3 chặng thông suốt') +
            '</span>' +
          '</div>' +
          '<span class="ux-fold-hint">Chi tiết 3 chặng ▾</span>' +
        '</summary>' +
        '<div class="ux-fold-body ux-pipe-fold-grid">' +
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
              '<span class="ux-pipe-step">2. Trạm Android TV Box &amp; Switch LAN</span>' +
              '<b>ID ' + esc(core.getDevShortId(dev)) + (dev.lanIp ? (' · Box ' + esc(dev.lanIp)) : '') + (dev.switchIp ? (' · Sw ' + esc(dev.switchIp)) : '') + '</b>' +
              '<span>' + (dev.branchId ? 'Đã gán đơn vị vận hành' : 'Máy mới chờ gán đơn vị') + (hasAcct ? (' · TK: ' + esc(dev.loggedInUser || (dev.config && dev.config.username) || '')) : '') + '</span>' +
              '<div class="ux-pipe-btns">' +
                (canOp && !dev.branchId ? '<button type="button" class="dev-mini-btn" id="btnUxPipeQuickSetup">Gán &amp; Setup</button>' : '') +
                '<button type="button" class="dev-mini-btn" id="btnUxPipeConnHist">Lịch sử IP</button>' +
              '</div>' +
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
          '</div>' +
        '</div>' +
      '</details>';

    const qsB = document.getElementById('btnUxPipeQuickSetup');
    if (qsB) qsB.onclick = function () { core.openQuickSetupModal({ dev: dev }); };
    const chB = document.getElementById('btnUxPipeConnHist');
    if (chB) chB.onclick = function () { if (UX.openConnectionHistory) UX.openConnectionHistory(dev); };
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
      '<div class="panel" style="margin-bottom:12px;padding:28px;text-align:center">' +
        '<img src="/frontend/public/illustrations/tvbox-kiosk.svg" alt="TV Box đang ngoại tuyến" class="cmis-illu is-sm" style="margin:0 auto 10px;display:block">' +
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
    const allPermsReady = true;
    const storedHasPass = Boolean((dev.config && dev.config.hasPassword) || dev.loggedInUser);

    mount.innerHTML =
      '<div class="ux-dev-pane-grid">' +
        '<div class="panel">' +
          '<h3 class="panel-title" style="margin-bottom:6px">Cấu hình trực tiếp từ xa (Đơn vị · Tên Box · Tài khoản trường)</h3>' +
          '<div class="cmis-kv-grid" style="margin-bottom:12px">' +
            '<div class="cmis-kv-cell"><span>Mã &amp; Tên Box</span><b>ID ' + core.escHtml(core.getDevShortId(dev)) + ' · ' + core.escHtml(dev.deviceName) + '</b></div>' +
            '<div class="cmis-kv-cell"><span>IP Box · IP Switch</span><b class="mono">' + core.escHtml((dev.lanIp || '—') + ' · ' + (dev.switchIp || '—')) + '</b></div>' +
            '<div class="cmis-kv-cell"><span>Đơn vị 4 cấp</span><b>' + core.escHtml(whereTxt) + '</b></div>' +
            '<div class="cmis-kv-cell"><span>Tài khoản trường</span><b>' + core.escHtml(acctTxt) + '</b></div>' +
          '</div>' +
          (canOp
            ? ('<div class="btn-grid-2" style="margin-bottom:12px">' +
                '<button type="button" class="btn btn-primary btn-sm" id="btnUxCfgFullSetup">Gán &amp; Setup Đơn vị 4 cấp</button>' +
                '<button type="button" class="btn btn-secondary btn-sm" id="btnUxCfgRename">Đổi tên &amp; Nhóm nhanh</button>' +
              '</div>' +
              '<form id="uxDevInlineConfigForm" novalidate style="border-top:1px solid var(--border);padding-top:10px">' +
                '<div class="form-grid-2">' +
                  '<div class="field"><label class="label" for="uxCfgDeviceName">Tên định danh TV Box</label>' +
                    '<input id="uxCfgDeviceName" class="input" type="text" value="' + core.escHtml(dev.deviceName || dev.name || '') + '" placeholder="VD: BOX-HN-CG-01">' +
                  '</div>' +
                  '<div class="field"><label class="label" for="uxCfgInlineLocation">Vị trí lắp đặt</label>' +
                    '<input id="uxCfgInlineLocation" class="input" type="text" value="' + core.escHtml(dev.location || '') + '" placeholder="VD: Cổng chính">' +
                  '</div>' +
                '</div>' +
                '<div class="form-grid-2">' +
                  '<div class="field"><label class="label" for="uxCfgSysDomain">' + (isPz ? 'Chế độ hệ thống' : 'Cổng Web đích') + '</label>' +
                    '<select id="uxCfgSysDomain" class="input">' +
                      '<option value="DONTRA"' + ((isPz ? (dev.appMode === 'DONTRA') : String((dev.config && dev.config.targetUrl) || '').includes('dontrahs')) ? ' selected' : '') + '>Đón Trả (dontrahs.com)</option>' +
                      '<option value="DIEMDANH"' + ((isPz ? (dev.appMode === 'DIEMDANH') : String((dev.config && dev.config.targetUrl) || '').includes('diemdanhhs')) ? ' selected' : '') + '>Điểm Danh (diemdanhhs.com)</option>' +
                      '<option value="PALUZZ"' + ((isPz ? (dev.appMode === 'PALUZZ' || !dev.appMode) : String((dev.config && dev.config.targetUrl) || '').includes('paluzz')) ? ' selected' : '') + '>PALUZZ (paluzz.com)</option>' +
                    '</select>' +
                  '</div>' +
                  '<div class="field"><label class="label" for="uxCfgUsername">Tài khoản trường</label>' +
                    '<input id="uxCfgUsername" class="input" type="text" value="' + core.escHtml(dev.loggedInUser || (dev.config && dev.config.username) || '') + '" placeholder="Nhập tài khoản trường...">' +
                  '</div>' +
                '</div>' +
                '<div class="form-grid-2">' +
                  '<div class="field"><label class="label" for="uxCfgPassword">Mật khẩu trường ' + (storedHasPass ? '(đã lưu — nhập nếu đổi)' : '') + '</label>' +
                    '<input id="uxCfgPassword" class="input" type="password" placeholder="' + (storedHasPass ? 'Đã lưu mật khẩu' : 'Nhập mật khẩu trường...') + '">' +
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
                    : ('<div class="field"><label class="label" for="uxCfgInlineContact">Đầu mối liên hệ (tùy chọn)</label>' +
                        '<input id="uxCfgInlineContact" class="input" type="text" value="' + core.escHtml(dev.notes || '') + '" placeholder="VD: Phụ trách CNTT trường">' +
                      '</div>')) +
                '</div>' +
                (!isPz
                  ? ('<div class="form-grid-2">' +
                      '<div class="field"><label class="label" for="uxCfgInlineContact">Đầu mối liên hệ &amp; Ghi chú</label>' +
                        '<input id="uxCfgInlineContact" class="input" type="text" value="' + core.escHtml(dev.notes || '') + '" placeholder="VD: Phụ trách CNTT / Bảo vệ cổng">' +
                      '</div>' +
                      '<div class="field"><label class="label" for="uxCfgNewPin">Mã PIN khóa cài đặt trên TV</label>' +
                        '<input id="uxCfgNewPin" class="input mono" type="password" inputmode="numeric" maxlength="8" placeholder="Trống = giữ nguyên PIN">' +
                      '</div>' +
                    '</div>' +
                    '<div class="field" style="margin-bottom:8px">' +
                      '<label style="display:inline-flex;align-items:center;gap:6px;font-size:0.79rem;font-weight:700;cursor:pointer">' +
                        '<input id="uxCfgWatchdog" type="checkbox"' + ((dev.config && dev.config.kioskWatchdogEnabled === false) ? '' : ' checked') + '>' +
                        '<span>Tự khôi phục màn hình Kiosk 24/7 khi bị thoát ra ngoài</span>' +
                      '</label>' +
                    '</div>')
                  : '') +
                '<div id="uxCfgCrossSchoolAccWarn" hidden style="padding:8px 11px;border-radius:8px;background:var(--warn-bg);border:1px solid var(--warn-border);color:var(--warn-text);font-size:0.78rem;font-weight:700;margin-bottom:8px;overflow-wrap:anywhere"></div>' +
                '<div id="uxCfgInlineValidationBox" hidden style="padding:8px 11px;border-radius:8px;background:var(--err-bg);border:1px solid var(--err-border);color:var(--err-text);font-size:0.78rem;font-weight:700;margin-bottom:8px"></div>' +
                '<button type="submit" class="btn btn-primary btn-sm" style="width:100%">Đẩy cấu hình trực tiếp xuống TV Box</button>' +
              '</form>')
            : '<div class="ux-viewer-strip" style="margin:0">Chế độ Chỉ xem — không thể thay đổi cấu hình TV Box.</div>') +
        '</div>' +

        '<div class="panel">' +
          '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:8px">' +
            '<h3 class="panel-title">Cập nhật phần mềm (OTA) &amp; Quản trị Box</h3>' +
            '<span class="tag ' + (dev.updateAvailable ? 'tag-warn' : 'tag-ok') + ' mono">v' + core.escHtml(curVer) + (dev.updateAvailable && latestVer ? (' › v' + core.escHtml(latestVer)) : '') + '</span>' +
          '</div>' +
          '<p class="panel-sub" style="margin:0 0 10px">' + core.escHtml(dev.updateMessage || (dev.updateAvailable ? ('Đã có bản mới v' + latestVer + ' sẵn sàng cập nhật tự động OTA.') : 'Ứng dụng trên TV Box đang ở phiên bản mới nhất.')) + '</p>' +
          (canOp
            ? ('<div class="btn-grid-2" style="margin-bottom:10px">' +
                '<button type="button" class="btn btn-secondary btn-sm" id="btnUxCfgCheckOta">Kiểm tra bản mới</button>' +
                '<button type="button" class="btn btn-primary btn-sm" id="btnUxCfgInstallOta">Cập nhật APK ngay</button>' +
                '<button type="button" class="btn btn-outline btn-sm" id="btnUxCfgOpenA11y">1. Bật Trợ năng trên TV</button>' +
                '<button type="button" class="btn btn-outline btn-sm" id="btnUxCfgSetHomeOs">2. Cài Màn hình chính TV</button>' +
                '<button type="button" class="btn btn-outline btn-sm" id="btnUxCfgOpenBattery" style="grid-column:1 / -1">3. Tắt tối ưu hóa Pin trên TV (Chạy nền 24/7)</button>' +
              '</div>' +
              '<div class="ux-pin-cfg-card ' + (dev.pinLocked ? 'is-locked' : '') + '" style="margin-bottom:10px">' +
                '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:4px">' +
                  '<b style="font-size:0.83rem">' + (dev.pinLocked ? 'Đang khóa bảo vệ bằng Mã PIN 4 chữ số' : 'Khóa Mã PIN 4 chữ số (Bảo vệ Box ổn định)') + '</b>' +
                  '<span class="tag ' + (dev.pinLocked ? 'tag-pin-locked' : 'tag-info') + '">' + (dev.pinLocked ? 'Đã khóa PIN' : 'Đang mở') + '</span>' +
                '</div>' +
                '<p class="panel-sub" style="margin:0 0 8px;font-size:0.76rem">' +
                  (dev.pinLocked
                    ? ('Đã khóa chống thao tác nhầm' + (dev.pinLockedBy ? (' bởi ' + core.escHtml(dev.pinLockedBy)) : '') + (dev.pinLockNote ? (' · "' + core.escHtml(dev.pinLockNote) + '"') : '') + '. Bấm bên dưới để mở khóa khi cần bảo trì.')
                    : 'Khi TV Box đã chạy ổn định, hãy khóa bằng Mã PIN 4 chữ số để tránh người khác vô tình sửa cấu hình, bấm điều khiển hoặc Reset nhầm.') +
                '</p>' +
                '<button type="button" class="btn btn-sm ' + (dev.pinLocked ? 'ux-pin-btn is-locked' : 'btn-outline ux-pin-btn') + '" id="btnUxCfgPinLockToggle" style="width:100%">' +
                  (dev.pinLocked ? 'Mở khóa Mã PIN 4 chữ số' : 'Đặt Mã PIN 4 chữ số để khóa Box này') +
                '</button>' +
              '</div>' +
              '<form id="uxDevMaintNotesForm" style="border-top:1px solid var(--border);padding:10px 0;margin-bottom:8px">' +
                '<label style="display:flex;align-items:center;gap:7px;font-size:0.81rem;font-weight:700;cursor:pointer;margin-bottom:8px">' +
                  '<input id="uxCfgMaintChk" type="checkbox"' + (dev.maintenance ? ' checked' : '') + '>' +
                  '<span>Bật chế độ Bảo trì (tạm ngưng cảnh báo mất tín hiệu khi đem sửa / nghỉ hè)</span>' +
                '</label>' +
                '<div class="field"><label class="label" for="uxCfgCustomTag">Nhãn phân loại nhanh (Cổng / Khối lớp)</label>' +
                  '<input id="uxCfgCustomTag" class="input" type="text" value="' + core.escHtml(dev.customTag || '') + '" placeholder="VD: Khối Tiểu học, Cổng phụ">' +
                '</div>' +
                '<button type="submit" class="btn btn-secondary btn-sm" style="width:100%">Lưu chế độ Bảo trì &amp; Nhãn phân loại</button>' +
              '</form>' +
              '<div class="danger-zone-strip">' +
                '<div class="danger-zone-title"><span>Thao tác nguy hiểm trên TV Box</span></div>' +
                '<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:6px">' +
                  '<button type="button" class="btn btn-danger btn-sm" id="btnUxCfgFactoryResetApp">Khôi phục gốc cấu hình</button>' +
                  '<button type="button" class="btn btn-danger btn-sm" id="btnUxCfgReboot">Khởi động lại nguồn cứng</button>' +
                  (canAdm ? '<button type="button" class="btn btn-danger btn-sm" id="btnUxCfgDelete">Xóa Box khỏi hệ thống</button>' : '') +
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
    if (document.getElementById('btnUxCfgLockOpenA11y')) {
      document.getElementById('btnUxCfgLockOpenA11y').onclick = function () {
        core.sendDeviceCommand(isPz ? 'chamcong' : 'action', { action: 'open_accessibility', payload: {} });
      };
    }
    if (document.getElementById('btnUxCfgLockSetHomeOs')) {
      document.getElementById('btnUxCfgLockSetHomeOs').onclick = function () {
        core.sendDeviceCommand(isPz ? 'chamcong' : 'action', { action: 'set_system_home', payload: { enabled: true, interactive: true } });
      };
    }
    if (document.getElementById('uxDevInlineConfigForm')) {
      const refreshInlineConflictWarn = function () {
        const warnBox = document.getElementById('uxCfgCrossSchoolAccWarn');
        if (!warnBox || !core.findCrossSchoolAccountConflict) return;
        const sysEl = document.getElementById('uxCfgSysDomain');
        const usrEl = document.getElementById('uxCfgUsername');
        const sVal = (sysEl && sysEl.value) ? sysEl.value : (isPz ? (dev.appMode || dev.mode || 'PALUZZ') : ((dev.config && dev.config.targetUrl) || 'DONTRA'));
        const uVal = (usrEl && usrEl.value !== '') ? usrEl.value.trim() : String(dev.loggedInUser || (dev.config && dev.config.username) || '').trim();
        const hit = core.findCrossSchoolAccountConflict(uVal, sVal, dev.unitSchoolId || '', dev.schoolName || '', dev.deviceId);
        if (!hit) {
          warnBox.hidden = true;
          warnBox.textContent = '';
        } else {
          warnBox.hidden = false;
          warnBox.textContent = 'CẢNH BÁO TRÙNG TÀI KHOẢN TRƯỜNG KHÁC: Tài khoản "' + hit.username + '" (' + hit.systemCode + ') đang được dùng tại: ' + hit.otherSchools.join(', ') + '. Hãy kiểm tra kỹ để tránh đổ nhầm dữ liệu!';
        }
      };
      refreshInlineConflictWarn();
      if (document.getElementById('uxCfgUsername')) document.getElementById('uxCfgUsername').addEventListener('input', refreshInlineConflictWarn);
      if (document.getElementById('uxCfgSysDomain')) document.getElementById('uxCfgSysDomain').addEventListener('change', refreshInlineConflictWarn);

      document.getElementById('uxDevInlineConfigForm').onsubmit = async function (ev) {
        ev.preventDefault();
        const sysVal = document.getElementById('uxCfgSysDomain').value;
        const dName = (document.getElementById('uxCfgDeviceName') ? document.getElementById('uxCfgDeviceName').value.trim() : '') || dev.deviceName || dev.name || '';
        const locVal = (document.getElementById('uxCfgInlineLocation') ? document.getElementById('uxCfgInlineLocation').value.trim() : '') || dev.location || 'Cổng chính';
        const contactVal = document.getElementById('uxCfgInlineContact') ? document.getElementById('uxCfgInlineContact').value.trim() : '';
        const userVal = document.getElementById('uxCfgUsername').value.trim();
        const passVal = document.getElementById('uxCfgPassword').value;
        const routeVal = document.getElementById('uxCfgAutoRoute') ? document.getElementById('uxCfgAutoRoute').value : '/check-in-out';
        const vBox = document.getElementById('uxCfgInlineValidationBox');
        if (vBox) vBox.hidden = true;

        if (userVal && core.findCrossSchoolAccountConflict) {
          const dupHit = core.findCrossSchoolAccountConflict(userVal, sysVal, dev.unitSchoolId || '', dev.schoolName || '', dev.deviceId);
          if (dupHit && core.openDangerConfirmModal) {
            const okDup = await core.openDangerConfirmModal({
              title: 'Cảnh báo trùng Tài khoản đăng nhập với trường khác',
              targetLabel: dName + ' · Tài khoản: ' + dupHit.username + ' (' + dupHit.systemCode + ')',
              consequences: [
                'Tài khoản "' + dupHit.username + '" hiện đang được gán cho trường khác: ' + dupHit.otherSchools.join(', ') + '.',
                'Nếu 2 trường khác nhau dùng chung 1 tài khoản, dữ liệu điểm danh / đón trả sẽ đổ lẫn sang nhau!'
              ],
              checks: [
                'Tôi đã kiểm tra kỹ và xác nhận vẫn lưu tài khoản này cho TV Box.'
              ],
              confirmLabel: 'Vẫn lưu tài khoản này'
            });
            if (!okDup) return;
          }
        }

        const qBody = {
          deviceKeys: [dev.key || dev.deviceId],
          requireComplete: false,
          strictFullSetup: false,
          skipBranchChange: true,
          name: dName,
          autoName: false,
          location: locVal,
          systemMode: sysVal,
          autoRouteAfterLogin: routeVal,
          username: userVal,
          password: passVal,
          autoStartNow: true
        };
        if (contactVal) {
          qBody.notes = contactVal;
          qBody.contactNote = contactVal;
        }
        const qRes = await core.api('POST', '/api/admin/quick-setup', qBody);
        if (qRes && qRes.ok) {
          const pinVal = document.getElementById('uxCfgNewPin') ? document.getElementById('uxCfgNewPin').value.trim() : '';
          const wdEl = document.getElementById('uxCfgWatchdog');
          if (!isPz && (pinVal || wdEl)) {
            const extraCfg = { keepExistingPassword: true, kioskWatchdogEnabled: wdEl ? Boolean(wdEl.checked) : true };
            if (pinVal) extraCfg.adminPin = pinVal;
            await core.api('POST', '/api/admin/devices/' + encodeURIComponent(dev.deviceId) + '/config', extraCfg);
          }
          if (contactVal) {
            const noteInp = document.getElementById('uxCfgOpsNotes');
            if (noteInp) noteInp.value = contactVal;
          }
          core.toast(qRes.message || 'Đã đẩy cấu hình trực tiếp xuống TV Box!');
          core.refreshOverview();
        }
      };
    }
    if (document.getElementById('btnUxCfgCheckOta')) {
      document.getElementById('btnUxCfgCheckOta').onclick = async function () {
        await core.api('POST', '/api/devices/' + encodeURIComponent(dev.key || dev.deviceId) + '/commands', { action: 'check_update' });
        core.toast('Đã gửi lệnh kiểm tra & tải bản cập nhật APK mới nhất xuống TV Box.');
      };
    }
    if (document.getElementById('btnUxCfgInstallOta')) {
      document.getElementById('btnUxCfgInstallOta').onclick = function () {
        if (UX.triggerDirectApkOta) {
          UX.triggerDirectApkOta(dev, document.getElementById('btnUxCfgInstallOta'));
        } else {
          const b = document.getElementById(isPz ? 'btnCcInstallOta' : 'btnRemoteInstallOta');
          if (b) b.click();
        }
      };
    }
    if (document.getElementById('btnUxCfgOpenA11y')) {
      document.getElementById('btnUxCfgOpenA11y').onclick = function () {
        core.sendDeviceCommand(isPz ? 'chamcong' : 'action', { action: 'open_accessibility', payload: {} });
      };
    }
    if (document.getElementById('btnUxCfgSetHomeOs')) {
      document.getElementById('btnUxCfgSetHomeOs').onclick = function () {
        core.sendDeviceCommand(isPz ? 'chamcong' : 'action', { action: 'set_system_home', payload: { enabled: true, interactive: true } });
      };
    }
    if (document.getElementById('btnUxCfgOpenBattery')) {
      document.getElementById('btnUxCfgOpenBattery').onclick = function () {
        core.sendDeviceCommand(isPz ? 'chamcong' : 'action', { action: 'open_battery_settings', payload: {} });
      };
    }
    if (document.getElementById('btnUxCfgFactoryResetApp')) {
      document.getElementById('btnUxCfgFactoryResetApp').onclick = async function () {
        const ok = await core.openDangerConfirmModal({
          title: 'Khôi phục gốc cấu hình trường trên TV Box',
          targetLabel: 'ID ' + core.getDevShortId(dev) + ' · ' + (dev.deviceName || dev.name || 'TV Box'),
          consequences: [
            'Xóa tài khoản trường và phiên đăng nhập hiện tại trên TV Box để cài lại trường mới sạch 100%.',
            'Kết nối giữa TV Box và Server CMIS Web Tổng vẫn được giữ nguyên để tiếp tục điều khiển từ xa.'
          ],
          confirmLabel: 'Khôi phục gốc cấu hình'
        });
        if (!ok) return;
        const r = await core.api('POST', '/api/devices/' + encodeURIComponent(dev.key || dev.deviceId) + '/commands', { action: 'factory_reset_app' });
        if (r) {
          core.toast(r.message || 'Đã gửi lệnh khôi phục gốc cấu hình trường xuống TV Box.');
          core.refreshOverview();
        }
      };
    }
    if (document.getElementById('btnUxCfgPinLockToggle')) {
      document.getElementById('btnUxCfgPinLockToggle').onclick = function () {
        if (core.openDevicePinLockModal) core.openDevicePinLockModal(dev);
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
        const nextLoc = document.getElementById('uxCfgInlineLocation') ? document.getElementById('uxCfgInlineLocation').value.trim() : (dev.location || '');
        const nextTag = document.getElementById('uxCfgCustomTag') ? document.getElementById('uxCfgCustomTag').value.trim() : '';
        const nextNotes = document.getElementById('uxCfgInlineContact') ? document.getElementById('uxCfgInlineContact').value.trim() : (dev.notes || '');
        const r = await core.api('POST', '/api/admin/devices/' + encodeURIComponent(dev.deviceId) + '/maintenance', {
          maintenance: nextMaint,
          location: nextLoc,
          customTag: nextTag,
          notes: nextNotes
        });
        if (r) {
          core.toast(r.message || 'Đã lưu Bảo trì, Nhãn & Ghi chú vận hành.');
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
            '<div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap">' +
              '<button type="button" class="dev-mini-btn" id="btnUxHistDossier2d">Biên bản Nghiệm thu 2D</button>' +
              '<button type="button" class="dev-mini-btn" id="btnUxHistCopyProfile">Chép hồ sơ kỹ thuật</button>' +
              '<span class="tag mono">ID ' + core.escHtml(core.getDevShortId(dev)) + '</span>' +
            '</div>' +
          '</div>' +
          '<div class="cmis-kv-grid">' +
            '<div class="cmis-kv-cell"><span>MAC / Mã ghép</span><b class="mono">' + core.escHtml(dev.mac || '—') + (dev.pairingCode ? (' · ' + core.escHtml(dev.pairingCode)) : '') + '</b></div>' +
            '<div class="cmis-kv-cell"><span>IP Box / IP WAN</span><b class="mono">' + core.escHtml(dev.lanIp || dev.ip || ((dev.lastDisconnectSnapshot && dev.lastDisconnectSnapshot.boxIp) || '—')) + (dev.lanPort ? (':' + dev.lanPort) : '') + '</b><span>' + core.escHtml(dev.publicIp || '') + '</span></div>' +
            '<div class="cmis-kv-cell"><span>IP Switch / Gateway</span><b class="mono">' + core.escHtml(dev.switchIp || ((dev.lastDisconnectSnapshot && dev.lastDisconnectSnapshot.switchIp) || '—')) + '</b><span>' + core.escHtml(dev.switchMac || (dev.switchIpSource === 'reported' ? 'Định tuyến trực tiếp' : 'Dải LAN (.1)')) + '</span></div>' +
            '<div class="cmis-kv-cell"><span>Quyền nguồn / OTA</span><b>' + core.escHtml(dev.rootStatusText || (dev.rooted ? 'Đã Root' : (dev.isDeviceOwner ? 'Device Owner' : 'Cập nhật từ xa chuẩn'))) + '</b></div>' +
            '<div class="cmis-kv-cell"><span>Địa chỉ Localhost</span><b class="mono">' + core.escHtml(dev.webConsoleUrl || ('/box/' + core.getDevShortId(dev) + '/')) + '</b></div>' +
            '<div class="cmis-kv-cell"><span>Tín hiệu gần nhất</span><b>' + core.escHtml(core.cmisAgo(dev.lastSeenMs)) + '</b></div>' +
          '</div>' +
          '<div style="margin-top:10px;display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">' +
            '<span class="label" style="margin:0">Lịch sử kết nối trước khi mất mạng (IP Box · IP Switch)</span>' +
            '<button type="button" class="btn btn-sm btn-outline" id="btnUxHistOpenConnModal">Xem đầy đủ 60 mốc lịch sử IP</button>' +
          '</div>' +
          '<details class="ux-sec-fold" style="margin-top:12px"' + (devScope.histLogsOpen ? ' open' : '') + ' id="uxHistLogsFold">' +
            '<summary class="ux-sec-fold-sum">' +
              '<span>Nhật ký trực tiếp trên Box (' + logs.length + ' dòng)</span>' +
              '<span class="ux-fold-toggle-pill"><span class="is-closed-lbl">Mở rộng ▾</span><span class="is-open-lbl">Thu gọn ▴</span></span>' +
            '</summary>' +
            '<div style="margin-top:8px">' +
              (core.canUserMinRole('operator') ? '<div style="display:flex;justify-content:flex-end;margin-bottom:6px"><button type="button" class="dev-mini-btn" id="btnUxHistClearLogs">Xóa log</button></div>' : '') +
              '<div class="log-box mono">' +
                (logs.length
                  ? logs.map(function (it) {
                      return '<div class="log-line">[' + core.escHtml(it.time || '--:--') + '] ' + core.escHtml(it.message || '') + '</div>';
                    }).join('')
                  : '<div class="panel-sub">Chưa có dòng nhật ký nào.</div>') +
              '</div>' +
            '</div>' +
          '</details>' +
        '</div>' +

        '<div class="panel">' +
          '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:8px;flex-wrap:wrap">' +
            '<h3 class="panel-title">Lịch sử lệnh đã gửi tới Box này (' + cmds.length + ')</h3>' +
            '<div style="display:flex;gap:6px;align-items:center">' +
              (cmds.length > 8
                ? ('<button type="button" class="dev-mini-btn" id="btnUxHistToggleAllCmds">' + (devScope.histAllCmdsOpen ? 'Thu gọn bớt ▴' : ('Mở rộng đủ ' + cmds.length + ' lệnh ▾')) + '</button>')
                : '') +
              '<button type="button" class="dev-mini-btn" id="btnUxHistRefreshCmds">Làm mới</button>' +
            '</div>' +
          '</div>' +
          (historyCache.loading
            ? '<div class="ux-state-box">Đang tải lịch sử lệnh của TV Box...</div>'
            : (cmds.length
                ? ('<div style="overflow-x:auto"><table class="ux-cmd-mini-tbl"><thead><tr><th>Thời gian</th><th>Lệnh</th><th>Trạng thái</th><th>Người gửi</th></tr></thead><tbody>' +
                    (devScope.histAllCmdsOpen ? cmds : cmds.slice(0, 8)).map(function (c) {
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

    if (document.getElementById('uxHistLogsFold')) {
      document.getElementById('uxHistLogsFold').ontoggle = function (ev) {
        devScope.histLogsOpen = Boolean(ev.target.open);
      };
    }
    if (document.getElementById('btnUxHistToggleAllCmds')) {
      document.getElementById('btnUxHistToggleAllCmds').onclick = function () {
        devScope.histAllCmdsOpen = !devScope.histAllCmdsOpen;
        renderHistoryHtml(dev);
      };
    }

    if (document.getElementById('btnUxHistRefreshCmds')) {
      document.getElementById('btnUxHistRefreshCmds').onclick = function () {
        loadAndRenderDeviceHistory(dev, true);
      };
    }
    if (document.getElementById('btnUxHistOpenConnModal')) {
      document.getElementById('btnUxHistOpenConnModal').onclick = function () {
        if (UX.openConnectionHistory) UX.openConnectionHistory(dev);
      };
    }
    if (document.getElementById('btnUxHistDossier2d')) {
      document.getElementById('btnUxHistDossier2d').onclick = function () {
        open2dHandoverDossierModal({ dev: dev });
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
    renderOnBoxSetupGuideBanner(dev);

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
      if (lhWrap) {
        lhWrap.hidden = !canTunnel;
        if (canTunnel && !document.getElementById('uxLhInlineActionBar')) {
          const actBar = document.createElement('div');
          actBar.id = 'uxLhInlineActionBar';
          actBar.style.cssText = 'display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;padding:7px 12px;background:var(--surface-2);border-bottom:1px solid var(--border);font-size:0.78rem';
          actBar.innerHTML =
            '<span class="panel-sub">Đang kết nối trực tiếp Giao diện Localhost 1:1 của TV Box qua đường hầm bảo mật</span>' +
            '<div style="display:flex;gap:6px;flex-wrap:wrap">' +
              '<button type="button" class="dev-mini-btn" id="btnUxLhReloadInline">Tải lại khung 1:1</button>' +
              '<button type="button" class="dev-mini-btn" id="btnUxLhOpenNewTabInline">Mở tab riêng</button>' +
            '</div>';
          lhWrap.insertBefore(actBar, lhWrap.firstChild);
          document.getElementById('btnUxLhReloadInline').onclick = function () {
            const rb = document.getElementById('btnReloadLocalhostFrame');
            if (rb) rb.click();
          };
          document.getElementById('btnUxLhOpenNewTabInline').onclick = function () {
            const ob = document.getElementById('btnOpenFullPaluzzConsole');
            if (ob) ob.click();
          };
        }
      }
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

  function evaluateBox6Criteria(d) {
    const isPz = Boolean(core && core.isPaluzzBox && core.isPaluzzBox(d));
    const a11yOk = Boolean(d && d.accessibilityEnabled);
    const homeOsKnown = Boolean(d && (d.systemHomeOsKnown || d.isDefaultHomeLauncher !== undefined));
    const homeOsOk = homeOsKnown
      ? Boolean(d.isDefaultHomeLauncher || d.systemHomeOsEnabled || d.isDeviceOwner)
      : Boolean(a11yOk && d && d.allMandatoryPermissionsGranted !== false);
    const twoPillarsOk = Boolean(a11yOk && homeOsOk);
    const fullPermsOk = twoPillarsOk && Boolean(d && d.allMandatoryPermissionsGranted !== false);
    const hardPowerOk = Boolean(d && (d.rooted || d.isDeviceOwner || a11yOk));
    const unitOk = Boolean(d && d.branchId);
    const acct = (d && (d.loggedInUser || (d.config && d.config.username))) || '';
    const hasAcct = Boolean(acct);
    const usbCnt = Number(d && d.usbScannersCount != null ? d.usbScannersCount : (d && d.scanOk || 0)) || 0;
    const termOk = Number(d && d.fkTerminalsConnected != null ? d.fkTerminalsConnected : (d && d.scanOk || 0)) || 0;
    const termTot = Number(d && d.fkTerminalsTotal != null ? d.fkTerminalsTotal : (d && d.scanTotal || 0)) || 0;
    const scannerOk = isPz ? (termTot > 0 && termOk >= termTot) : (usbCnt > 0);
    const passedCount = [a11yOk, homeOsOk, hardPowerOk, unitOk, hasAcct, scannerOk].filter(Boolean).length;
    return {
      isPz: isPz,
      a11yOk: a11yOk,
      homeOsOk: homeOsOk,
      twoPillarsOk: twoPillarsOk,
      fullPermsOk: fullPermsOk,
      hardPowerOk: hardPowerOk,
      unitOk: unitOk,
      acct: acct,
      hasAcct: hasAcct,
      usbCnt: usbCnt,
      termOk: termOk,
      termTot: termTot,
      scannerOk: scannerOk,
      passedCount: passedCount,
      allSixDone: passedCount === 6
    };
  }

  function syncTab1Reboot3ConditionsButtons(dev) {
    if (!core || !dev) return;
    const reb3 = core.evaluateDeviceReboot3Conditions
      ? core.evaluateDeviceReboot3Conditions(dev)
      : { ready: false, doneCount: 0, summaryText: '' };
    ['tvReboot3PillarsBadge', 'ccReboot3PillarsBadge'].forEach(function (bid) {
      const b = document.getElementById(bid);
      if (!b) return;
      b.className = 'tag ' + (reb3.ready ? 'tag-ok' : 'tag-err');
      b.textContent = reb3.ready
        ? 'Đủ 2/2 điều kiện — Đã mở khóa Reset'
        : ('Đang khóa Reset (' + reb3.doneCount + '/2 điều kiện)');
    });
    ['btnTvHardRebootNow', 'btnCcHardRebootNow', 'btnUxCfgReboot', 'btnDirectRebootCurrent'].forEach(function (btnId) {
      const btn = document.getElementById(btnId);
      if (!btn) return;
      btn.classList.toggle('is-reboot-locked', !reb3.ready);
      btn.title = reb3.summaryText || '';
      if (btnId === 'btnTvHardRebootNow' || btnId === 'btnCcHardRebootNow') {
        btn.textContent = reb3.ready ? 'Khởi động lại Box' : ('Khởi động lại Box (Khóa ' + reb3.doneCount + '/2)');
      } else if (btnId === 'btnUxCfgReboot') {
        btn.textContent = reb3.ready ? 'Khởi động lại nguồn cứng' : ('Khởi động lại cứng (Khóa ' + reb3.doneCount + '/2)');
      }
    });
  }

  function close2dHandoverDossierModal() {
    const modal = document.getElementById('ux2dHandoverDossierModal');
    if (modal) {
      modal.hidden = true;
    }
    if (document.body && document.body.classList) {
      document.body.classList.remove('cmis-printing-dossier');
    }
  }

  function open2dHandoverDossierModal(opts) {
    if (!core) return null;
    const o = (typeof opts === 'string') ? { deviceId: opts } : (opts || {});
    const allDevs = (core.state && core.state.overview && Array.isArray(core.state.overview.devices))
      ? core.state.overview.devices
      : [];

    let targetDevs = [];
    let docTitle = 'Hồ sơ Kỹ thuật & Biên bản Nghiệm thu 2D';
    let docArea = 'Hệ thống Quản trị Tập trung TV Box CMIS';
    let slugSeed = 'cmis';

    if (o.site && Array.isArray(o.site.devs)) {
      targetDevs = o.site.devs.slice();
      docTitle = o.site.title || docTitle;
      docArea = o.site.area || docArea;
      slugSeed = o.site.branchId || o.site.key || 'diem-truong';
    } else if (o.branchId) {
      targetDevs = allDevs.filter(function (x) { return x && x.branchId === o.branchId; });
      const first = targetDevs[0];
      if (first) {
        docTitle = [first.schoolName, first.branchName].filter(Boolean).join(' › ') || o.branchId;
        docArea = [first.zoneName, first.provinceName, first.wardName].filter(Boolean).join(' › ') || docArea;
      }
      slugSeed = o.branchId;
    } else if (Array.isArray(o.devs)) {
      targetDevs = o.devs.slice();
      docTitle = o.title || ('Phạm vi ' + targetDevs.length + ' TV Box');
      docArea = o.area || docArea;
      slugSeed = 'danh-sach-' + targetDevs.length + '-box';
    } else {
      const single = o.dev || (o.deviceId
        ? allDevs.find(function (x) { return x && (x.deviceId === o.deviceId || x.key === o.deviceId); })
        : getSelectedDeviceObj());
      if (single) {
        targetDevs = [single];
        const sid = core.getDevShortId(single);
        docTitle = 'ID ' + sid + ' · ' + (single.name || single.deviceName || single.deviceId);
        docArea = single.branchId
          ? [single.zoneName, single.provinceName, single.wardName, single.schoolName, single.branchName].filter(Boolean).join(' › ')
          : (single.schoolGroup || 'Chưa gán Điểm / Phân hiệu 4 cấp');
        slugSeed = 'box-id-' + sid;
      }
    }

    if (!targetDevs.length) {
      core.toast('Không có TV Box nào trong phạm vi này để xuất Biên bản Nghiệm thu 2D.', true);
      return null;
    }

    const esc = core.escHtml;
    const num = core.fmtNumVi;
    let onlineCnt = 0;
    let redA11yCnt = 0;
    let redPillarCnt = 0;
    let missingPermCnt = 0;
    let fullReadyCnt = 0;

    const evaluatedRows = targetDevs.map(function (d) {
      const ev = evaluateBox6Criteria(d);
      if (d.online) onlineCnt++;
      if (!ev.a11yOk) redA11yCnt++;
      if (!ev.twoPillarsOk) redPillarCnt++;
      if (!ev.fullPermsOk) missingPermCnt++;
      if (ev.allSixDone) fullReadyCnt++;
      return { dev: d, ev: ev };
    });

    const overallTone = redPillarCnt > 0 ? 'RED_FAIL' : (fullReadyCnt === targetDevs.length ? 'PASS_100' : 'PENDING_ITEMS');
    const overallBadgeCls = overallTone === 'RED_FAIL' ? 'tag-err' : (overallTone === 'PASS_100' ? 'tag-ok' : 'tag-warn');
    const overallBadgeTxt = overallTone === 'RED_FAIL'
      ? ('CHƯA ĐẠT NGHIỆM THU · ' + redPillarCnt + ' MÁY BÁO ĐỎ THIẾU TRỢ NĂNG / GIAO DIỆN HỆ THỐNG')
      : (overallTone === 'PASS_100'
          ? ('ĐẠT CHUẨN NGHIỆM THU 100% (' + fullReadyCnt + '/' + targetDevs.length + ' TRẠM ĐỦ 6/6 TIÊU CHÍ)')
          : ('CHỜ BỔ SUNG HẠNG MỤC (' + fullReadyCnt + '/' + targetDevs.length + ' TRẠM ĐẠT 6/6)'));

    const nowDateStr = new Date().toLocaleString('vi-VN');
    const originBase = (typeof window !== 'undefined' && window.location && window.location.origin && window.location.origin !== 'null')
      ? window.location.origin
      : '';
    const brandFaviconSrc = originBase + '/favicon.svg';
    const tvboxIconSrc = originBase + '/frontend/public/illustrations/tvbox-kiosk.svg';
    const shieldIconSrc = originBase + '/frontend/public/illustrations/security-shield-2fa.svg';

    let modal = document.getElementById('ux2dHandoverDossierModal');
    if (!modal) {
      modal = document.createElement('div');
      modal.id = 'ux2dHandoverDossierModal';
      modal.className = 'ux-dossier-modal-backdrop';
      modal.setAttribute('role', 'dialog');
      modal.setAttribute('aria-modal', 'true');
      modal.setAttribute('aria-label', 'Hồ sơ Kỹ thuật và Biên bản Nghiệm thu Lắp đặt 2D');
      document.body.appendChild(modal);
      modal.addEventListener('click', function (e) {
        if (e.target === modal) close2dHandoverDossierModal();
      });
      document.addEventListener('keydown', function (e) {
        if (e && e.key === 'Escape' && modal && !modal.hidden) {
          close2dHandoverDossierModal();
        }
      });
    }

    const rowsHtml = evaluatedRows.map(function (row) {
      const d = row.dev;
      const ev = row.ev;
      const sid = core.getDevShortId(d);
      const pwrLbl = d.rootStatusText || (d.rooted ? 'Đã Root' : (d.isDeviceOwner ? 'Device Owner' : (ev.a11yOk ? 'Trợ năng nguồn' : 'CHƯA MỞ')));
      const permRatio = d.totalMandatoryPermissions > 0 ? (' (' + d.grantedMandatoryPermissions + '/' + d.totalMandatoryPermissions + ')') : '';
      const unitAcctTxt = (ev.unitOk ? (d.branchName || d.schoolName || 'Đã gán') : 'CHƯA GÁN ĐƠN VỊ') +
        ' · ' + (ev.hasAcct ? ('TK: ' + ev.acct) : 'CHƯA NẠP TK');
      const scanTxt = ev.isPz
        ? (ev.termTot > 0 ? (ev.termOk + '/' + ev.termTot + ' máy LAN') : '0 máy LAN')
        : (ev.usbCnt > 0 ? (ev.usbCnt + ' đầu đọc USB') : '0 đầu đọc USB');
      const verdictCls = !ev.twoPillarsOk ? 'is-red-cell' : (ev.allSixDone ? 'is-ok-cell' : 'is-warn-cell');
      const verdictTxt = !ev.twoPillarsOk
        ? ('KHÔNG ĐẠT · BÁO ĐỎ (' + ev.passedCount + '/6)')
        : (ev.allSixDone ? 'ĐẠT CHUẨN 6/6' : ('BỔ SUNG (' + ev.passedCount + '/6)'));

      return '<tr data-dossier-dev="' + esc(d.deviceId) + '">' +
        '<td><b class="mono">ID ' + esc(sid) + '</b>' +
          (d.hwBoxId ? ('<div class="mono" style="font-size:0.7rem;color:var(--text-muted)">' + esc(d.hwBoxId) + '</div>') : '') +
          '<div>' + esc(d.location || d.name || d.deviceName || '—') + '</div>' +
        '</td>' +
        '<td><b>' + (ev.isPz ? 'PM Chấm công (:8080)' : 'PM Quẹt thẻ (:8686)') + '</b> · <span class="mono">v' + esc(d.appVersion || d.versionName || '—') + '</span>' +
          '<div class="mono" style="font-size:0.72rem;color:var(--text-muted)">IP: ' + esc(d.lanIp || d.ip || '—') + ' · MAC: ' + esc(d.mac || '—') + '</div>' +
        '</td>' +
        '<td class="' + (ev.a11yOk ? 'is-ok-cell' : 'is-red-cell') + '"><b>' + (ev.a11yOk ? 'ĐÃ BẬT (ON)' : 'CHƯA BẬT (BÁO ĐỎ)') + '</b></td>' +
        '<td class="' + (ev.homeOsOk ? 'is-ok-cell' : 'is-red-cell') + '"><b>' + (ev.homeOsOk ? ('ĐÃ ĐẶT HOME OS' + permRatio) : ('CHƯA ĐẶT (BÁO ĐỎ)' + permRatio)) + '</b></td>' +
        '<td class="' + (ev.hardPowerOk ? 'is-ok-cell' : 'is-red-cell') + '">' + esc(pwrLbl) + '</td>' +
        '<td class="' + (ev.unitOk && ev.hasAcct ? 'is-ok-cell' : 'is-warn-cell') + '">' + esc(unitAcctTxt) + '</td>' +
        '<td class="' + (ev.scannerOk ? 'is-ok-cell' : 'is-warn-cell') + '">' + esc(scanTxt) + '</td>' +
        '<td class="' + verdictCls + '"><b>' + esc(verdictTxt) + '</b></td>' +
      '</tr>';
    }).join('');

    modal.hidden = false;
    modal.innerHTML =
      '<div class="ux-dossier-dialog">' +
        '<div class="ux-dossier-toolbar no-print">' +
          '<div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;min-width:0">' +
            '<b style="font-size:0.88rem">HỒ SƠ KỸ THUẬT &amp; BIÊN BẢN NGHIỆM THU 2D</b>' +
            '<span id="ux2dDossierVerdictTag" class="tag ' + overallBadgeCls + '">' + esc(overallBadgeTxt) + '</span>' +
          '</div>' +
          '<div style="display:flex;gap:6px;flex-wrap:wrap">' +
            '<button type="button" class="btn btn-sm btn-primary" id="btnUxDossierPrint">In Biên bản / Lưu PDF (A4)</button>' +
            '<button type="button" class="btn btn-sm btn-secondary" id="btnUxDossierDownloadHtml">Tải Hồ sơ 2D (.html)</button>' +
            '<button type="button" class="btn btn-sm btn-outline" id="btnUxDossierClose">Đóng</button>' +
          '</div>' +
        '</div>' +

        '<div id="ux2dDossierPrintableSheet" class="ux-dossier-sheet">' +
          '<div class="ux-dossier-doc-head">' +
            '<div style="display:flex;align-items:flex-start;gap:10px">' +
              '<img src="' + esc(brandFaviconSrc) + '" alt="CMIS" class="cmis-illu is-sm" style="margin-top:2px">' +
              '<div>' +
                '<div class="ux-dossier-doc-kicker">HỆ THỐNG QUẢN TRỊ TẬP TRUNG ANDROID TV BOX CMIS (v' + esc(UX.version || '5.5.3') + ')</div>' +
                '<h2 class="ux-dossier-doc-title">BIÊN BẢN NGHIỆM THU LẮP ĐẶT &amp; HỒ SƠ KỸ THUẬT: ' + esc(docTitle) + '</h2>' +
                '<div class="ux-dossier-doc-sub">Địa bàn / Đơn vị: <b>' + esc(docArea) + '</b> · Thời điểm xuất hồ sơ: <span class="mono">' + esc(nowDateStr) + '</span></div>' +
              '</div>' +
            '</div>' +
            '<div class="ux-dossier-kpi-box">' +
              '<div><span>Tổng số trạm</span><b class="mono">' + num(targetDevs.length) + ' Box</b></div>' +
              '<div><span>Đang trực tuyến</span><b class="mono">' + num(onlineCnt) + '/' + num(targetDevs.length) + '</b></div>' +
              '<div><span>Thiếu 2 trụ cột (Đỏ)</span><b class="mono" style="color:' + (redPillarCnt > 0 ? 'var(--err-text)' : 'var(--ok-text)') + '">' + num(redPillarCnt) + ' Box</b></div>' +
              '<div><span>Đạt đủ 6/6 mục</span><b class="mono">' + num(fullReadyCnt) + '/' + num(targetDevs.length) + '</b></div>' +
            '</div>' +
          '</div>' +

          '<div class="ux-dossier-2d-pair">' +
            '<div class="ux-dossier-2d-box">' +
              '<div class="ux-dossier-sec-lbl" style="display:flex;align-items:center;gap:6px"><img src="' + esc(tvboxIconSrc) + '" alt="" class="cmis-illu is-gnode"><span>QUY CHUẨN 1 · ĐẤU NỐI PHẦN CỨNG &amp; MẠNG LAN TẠI ĐIỂM TRƯỜNG</span></div>' +
              '<div style="font-size:0.77rem;line-height:1.5;color:var(--text-muted)">Cổng Đón Trả (:8686) nối Đầu đọc thẻ RFID USB HID; Sảnh Chấm Công (:8080) nối cùng lớp mạng Switch LAN với Máy Khuôn mặt (:80/:8000) &amp; Vân tay (:5005); tự lưu tạm Offline &amp; đẩy bù 100% lên Web Tổng CMIS.</div>' +
            '</div>' +
            '<div class="ux-dossier-2d-box">' +
              '<div class="ux-dossier-sec-lbl" style="display:flex;align-items:center;gap:6px"><img src="' + esc(shieldIconSrc) + '" alt="" class="cmis-illu is-gnode"><span>QUY CHUẨN 2 · ĐỦ 5/5 QUYỀN HỆ THỐNG &amp; HỆ ĐIỀU HÀNH TV (24/7)</span></div>' +
              '<div style="font-size:0.77rem;line-height:1.5;color:var(--text-muted)">(1) Bật Dịch vụ Trợ năng TV Box (ON) + (2) Đặt App làm Màn hình chính mặc định (Hệ điều hành TV) + Bỏ giới hạn Pin + Tự cập nhật APK + Thông báo nền trước khi mở khóa Đăng nhập và bàn giao.</div>' +
            '</div>' +
          '</div>' +

          '<div class="ux-dossier-sec-lbl" style="margin-top:10px">BẢNG KIỂM TRA NGHIỆM THU 6 TIÊU CHÍ BẮT BUỘC TRÊN TỪNG TRẠM TV BOX (' + num(targetDevs.length) + ' TRẠM)</div>' +
          '<div style="overflow-x:auto">' +
            '<table id="ux2dDossierTable" class="ux-dossier-tbl">' +
              '<thead>' +
                '<tr>' +
                  '<th>Mã ID &amp; Vị trí cổng</th>' +
                  '<th>Phần mềm · IP · MAC</th>' +
                  '<th>1. Trợ năng TV</th>' +
                  '<th>2. Giao diện Hệ thống</th>' +
                  '<th>3. Nguồn cứng từ xa</th>' +
                  '<th>4–5. Đơn vị &amp; Tài khoản</th>' +
                  '<th>6. Thiết bị quét cổng</th>' +
                  '<th>Kết luận nghiệm thu</th>' +
                '</tr>' +
              '</thead>' +
              '<tbody>' + rowsHtml + '</tbody>' +
            '</table>' +
          '</div>' +

          '<div class="ux-dossier-note-strip">' +
            '<b>Quy chuẩn nghiệm thu bắt buộc (2 trụ cột hệ thống v3.3.0):</b> Mọi TV Box trước khi bàn giao bắt buộc đạt đủ <b>(1) ĐÃ BẬT TRỢ NĂNG (ON)</b> và <b>(2) ĐẶT APP THAY THẾ GIAO DIỆN HỆ THỐNG (Màn hình chính mặc định)</b> để khi khởi động lại cứng từ xa hoặc mất điện có lại sẽ <b>vào thẳng App trong 0 giây</b> (không còn Báo Đỏ).' +
          '</div>' +

          '<div class="ux-dossier-sign-grid">' +
            '<div class="ux-dossier-sign-cell">' +
              '<b>ĐẠI DIỆN ĐƠN VỊ / NHÀ TRƯỜNG</b>' +
              '<span>(Ký, ghi rõ họ tên &amp; đóng dấu xác nhận vị trí cổng lắp đặt)</span>' +
            '</div>' +
            '<div class="ux-dossier-sign-cell">' +
              '<b>CÁN BỘ KỸ THUẬT LẮP ĐẶT</b>' +
              '<span>(Xác nhận đã bật Trợ năng, Toàn quyền 24/7 &amp; test rút điện bật lại)</span>' +
            '</div>' +
            '<div class="ux-dossier-sign-cell">' +
              '<b>QUẢN TRỊ HỆ THỐNG CMIS</b>' +
              '<span>(Xác nhận đồng bộ WebSocket 2 chiều &amp; gán đúng Phân hiệu 4 cấp)</span>' +
            '</div>' +
          '</div>' +
        '</div>' +
      '</div>';

    const closeB = document.getElementById('btnUxDossierClose');
    if (closeB) closeB.onclick = close2dHandoverDossierModal;

    const printB = document.getElementById('btnUxDossierPrint');
    if (printB) {
      printB.onclick = function () {
        if (document.body && document.body.classList) {
          document.body.classList.add('cmis-printing-dossier');
        }
        try {
          if (typeof window.print === 'function') window.print();
        } finally {
          setTimeout(function () {
            if (document.body && document.body.classList) {
              document.body.classList.remove('cmis-printing-dossier');
            }
          }, 600);
        }
      };
    }

    const dlB = document.getElementById('btnUxDossierDownloadHtml');
    if (dlB) {
      dlB.onclick = function () {
        const sheetEl = document.getElementById('ux2dDossierPrintableSheet');
        const inner = sheetEl ? sheetEl.innerHTML : '';
        const cleanSlug = String(slugSeed || 'cmis').toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '') || 'cmis';
        const standaloneHtml =
          '<!doctype html><html lang="vi"><head><meta charset="utf-8">' +
          '<title>Biên bản Nghiệm thu 2D - ' + esc(docTitle) + '</title>' +
          '<style>' +
            'body{font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;color:#0f172a;background:#fff;margin:18px;line-height:1.45}' +
            '.mono{font-family:ui-monospace,SFMono-Regular,Menlo,monospace}' +
            '.ux-dossier-doc-head{display:flex;justify-content:space-between;gap:16px;align-items:flex-start;border-bottom:2px solid #1d5fe0;padding-bottom:10px;margin-bottom:12px;flex-wrap:wrap}' +
            '.ux-dossier-doc-kicker{font-size:11px;font-weight:800;color:#1d5fe0;letter-spacing:.04em}' +
            '.ux-dossier-doc-title{margin:3px 0;font-size:18px}' +
            '.ux-dossier-doc-sub{font-size:12.5px;color:#334155}' +
            '.ux-dossier-kpi-box{display:grid;grid-template-columns:repeat(4,minmax(78px,auto));gap:8px}' +
            '.ux-dossier-kpi-box>div{border:1px solid #cbd5e1;border-radius:7px;padding:6px 9px;background:#f8fafc}' +
            '.ux-dossier-kpi-box span{display:block;font-size:10.5px;color:#475569}' +
            '.ux-dossier-kpi-box b{font-size:13.5px}' +
            '.ux-dossier-2d-pair{display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-bottom:10px}' +
            '.ux-dossier-2d-box{border:1px solid #cbd5e1;border-radius:8px;padding:8px;background:#f8fafc}' +
            '.ux-dossier-sec-lbl{font-size:11px;font-weight:800;color:#1e293b;margin-bottom:5px;letter-spacing:.02em}' +
            '.cmis-illu{width:26px;height:26px;border-radius:6px;vertical-align:middle;flex-shrink:0}' +
            '.ux-dossier-tbl{width:100%;border-collapse:collapse;font-size:12px;margin-bottom:10px}' +
            '.ux-dossier-tbl th,.ux-dossier-tbl td{border:1px solid #cbd5e1;padding:6px 8px;text-align:left;vertical-align:top}' +
            '.ux-dossier-tbl th{background:#eff6ff;font-weight:800}' +
            '.is-red-cell{background:#fef2f2;color:#b91c1c}' +
            '.is-ok-cell{background:#f0fdf4;color:#15803d}' +
            '.is-warn-cell{background:#fffbeb;color:#b45309}' +
            '.ux-dossier-note-strip{border:1px solid #93c5fd;background:#eff6ff;border-radius:7px;padding:8px 10px;font-size:12px;margin-bottom:14px}' +
            '.ux-dossier-sign-grid{display:grid;grid-template-columns:repeat(3,1fr);gap:14px;margin-top:10px}' +
            '.ux-dossier-sign-cell{border:1px dashed #94a3b8;border-radius:8px;padding:10px 10px 64px;text-align:center}' +
            '.ux-dossier-sign-cell b{display:block;font-size:12px;margin-bottom:3px}' +
            '.ux-dossier-sign-cell span{font-size:11px;color:#475569}' +
            '@media print{body{margin:0}@page{size:A4 landscape;margin:10mm}}' +
          '</style></head><body>' + inner + '</body></html>';
        try {
          const blob = new Blob([standaloneHtml], { type: 'text/html;charset=utf-8' });
          const url = URL.createObjectURL(blob);
          const a = document.createElement('a');
          a.href = url;
          a.download = 'bien_ban_nghiem_thu_2d_' + cleanSlug + '.html';
          document.body.appendChild(a);
          a.click();
          setTimeout(function () { URL.revokeObjectURL(url); a.remove(); }, 400);
          core.toast('Đã tải tệp Hồ sơ & Biên bản Nghiệm thu 2D (.html).');
        } catch (_) {
          core.toast('Đã tạo nội dung Biên bản Nghiệm thu 2D.');
        }
      };
    }

    return {
      totalDevices: targetDevs.length,
      onlineDevices: onlineCnt,
      missingAccessibility: redA11yCnt,
      missingTwoPillars: redPillarCnt,
      missingMandatoryPermissions: missingPermCnt,
      readySixOfSix: fullReadyCnt,
      overallTone: overallTone
    };
  }

  UX.modules.devices = {
    init: function (c) {
      core = c;
      if (core && core.state && !core.state.cmisDevicesTable) {
        core.state.cmisDevicesTable = { status: '', zone: '', prov: '', ward: '', school: '', branch: '', cat: 'ALL', q: '', page: 1, perPage: 50 };
      }
      syncGlobalCoreFilterHooks();
      ensureDevicesModeHeader();
      ensureDevicesQuickToolbar();
      ensureDevicesSitesMatrixWrap();
      ensureDetailTabsBar();
    },

    syncRbac: function () {
      const assignBtn = document.getElementById('btnFleetSubModeAssign');
      if (assignBtn && core) assignBtn.hidden = !core.canUserMinRole('operator');
      const lhTab = document.querySelector('#cmisDevDetailTabs [data-dev-tab="localhost"]');
      if (lhTab && core) lhTab.hidden = !core.canUserMinRole('operator');
      renderDevicesQuickToolbar();
      if (UX.devicesSubView === 'SITES') renderDevicesSitesMatrix();
      const selDev = getSelectedDeviceObj();
      renderDeviceQuickSummaryStrip(selDev);
      renderOnBoxSetupGuideBanner(selDev);
    },

    activate: function (subView) {
      if (!core) return;
      // Trước khi chuyển chế độ con (CONSOLE <-> SITES <-> TABLE), đồng bộ trạng thái lọc hiện hành sang cả 2 kho
      const prevMode = UX.devicesSubView;
      const snap = getUnifiedFilterState();
      ensureDevicesModeHeader();
      ensureDevicesQuickToolbar();
      ensureDevicesSitesMatrixWrap();
      ensureDetailTabsBar();
      const mode = subView || UX.devicesSubView || 'CONSOLE';
      UX.devicesSubView = mode;
      if (document.documentElement) {
        document.documentElement.setAttribute('data-ux-dev-subview', mode);
      }
      if (prevMode && prevMode !== mode && prevMode !== 'ASSIGN' && mode !== 'ASSIGN') {
        writeUnifiedFilterState(snap, { render: false });
      }

      const fleetSec = document.getElementById('main-tab-fleet');
      const assignSec = document.getElementById('main-tab-assign');
      const splitWrap = document.getElementById('fleetConsoleSplitWrap');
      const tableWrap = document.getElementById('cmisDevicesTableModeWrap');
      const sitesWrap = document.getElementById('uxDevicesSitesMatrixWrap');

      if (fleetSec) fleetSec.hidden = false;
      if (document.getElementById('btnFleetSubModeConsole')) {
        document.getElementById('btnFleetSubModeConsole').classList.toggle('is-active', mode === 'CONSOLE');
      }
      if (document.getElementById('btnFleetSubModeSites')) {
        document.getElementById('btnFleetSubModeSites').classList.toggle('is-active', mode === 'SITES');
      }
      if (document.getElementById('btnFleetSubModeTable')) {
        document.getElementById('btnFleetSubModeTable').classList.toggle('is-active', mode === 'TABLE');
      }
      if (document.getElementById('btnFleetSubModeAssign')) {
        document.getElementById('btnFleetSubModeAssign').classList.toggle('is-active', mode === 'ASSIGN');
      }

      if (mode === 'ASSIGN') {
        core.state.mainTab = 'assign';
        UX.activeNavRoute = 'assign';
        document.documentElement.setAttribute('data-ux-route', 'assign');
        if (fleetSec) fleetSec.hidden = true;
        if (splitWrap) splitWrap.hidden = true;
        if (tableWrap) tableWrap.hidden = true;
        if (sitesWrap) sitesWrap.hidden = true;
        if (assignSec) assignSec.hidden = false;
        core.renderCmisAssignTab();
      } else {
        core.state.mainTab = 'fleet';
        UX.activeNavRoute = 'devices';
        document.documentElement.setAttribute('data-ux-route', 'devices');
        core.state.fleetSubMode = mode === 'TABLE' ? 'TABLE' : 'CONSOLE';
        if (fleetSec) fleetSec.hidden = false;
        if (assignSec) assignSec.hidden = true;
        if (splitWrap) splitWrap.hidden = mode !== 'CONSOLE';
        if (sitesWrap) sitesWrap.hidden = mode !== 'SITES';
        if (tableWrap) tableWrap.hidden = mode !== 'TABLE';
        core.renderAll();
        renderDevicesQuickToolbar();
        if (mode === 'SITES') renderDevicesSitesMatrix();
        core.syncSelectedLiveScreenControlsUi();
        if (mode === 'CONSOLE') {
          setDeviceDetailTab(UX.deviceDetailTab);
        }
      }
    },

    onDeviceSelected: function (dev) {
      const nextId = dev ? (dev.deviceId || dev.key || '') : '';
      if (devScope.lastSelectedId !== nextId) {
        devScope.lastSelectedId = nextId;
        devScope.forceExpandOnBoxGuide = false;
      }
      renderDeviceQuickSummaryStrip(dev);
      renderOnBoxSetupGuideBanner(dev);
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
      if (UX.activePillar === 'devices' && UX.devicesSubView === 'SITES') {
        renderDevicesSitesMatrix();
      }
      if (UX.activePillar === 'devices' && UX.devicesSubView === 'CONSOLE') {
        const dev = getSelectedDeviceObj();
        renderDeviceQuickSummaryStrip(dev);
        renderOnBoxSetupGuideBanner(dev);
        syncTab1Reboot3ConditionsButtons(dev);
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

    setDetailTab: setDeviceDetailTab,
    getScope: getUnifiedFilterState,
    getFilteredDevices: function () { return getFilteredDevicesList(false); },
    getSitesSummary: function () { return aggregateSitesForDevices(getFilteredDevicesList(false)); },
    applyQuickPreset: function (preset) {
      const p = preset || {};
      const nextSub = p.subView || (UX.activePillar === 'devices' && UX.devicesSubView !== 'ASSIGN' ? UX.devicesSubView : 'CONSOLE');
      if (p.siteHealthFilter !== undefined) devScope.siteHealthFilter = p.siteHealthFilter || 'ALL';
      const baseReset = p.keepExisting
        ? {}
        : { zone: '', prov: '', ward: '', school: '', branch: '', health: 'ALL', cat: 'ALL', facet: 'ALL', q: '' };
      const patch = Object.assign(baseReset, p);
      delete patch.subView;
      delete patch.keepExisting;
      delete patch.siteHealthFilter;
      writeUnifiedFilterState(patch, { render: false });
      UX.navigate('devices', { devicesSubView: nextSub });
    },
    openSitesWithHealth: function (siteHealthKey) {
      devScope.siteHealthFilter = siteHealthKey || 'ALL';
      writeUnifiedFilterState({ zone: '', prov: '', ward: '', school: '', branch: '', health: 'ALL', cat: 'ALL', facet: 'ALL', q: '' }, { render: false });
      UX.navigate('devices', { devicesSubView: 'SITES' });
    },
    clearAllFilters: function () {
      devScope.siteHealthFilter = 'ALL';
      writeUnifiedFilterState({ zone: '', prov: '', ward: '', school: '', branch: '', health: 'ALL', cat: 'ALL', facet: 'ALL', q: '' });
    },
    saveCurrentFilterPreset: saveCurrentFilterPreset,
    getSavedFilterPresets: getSavedFilterPresets,
    deleteSavedFilterPreset: deleteSavedFilterPreset,
    open2dHandoverDossier: open2dHandoverDossierModal,
    close2dHandoverDossier: close2dHandoverDossierModal
  };
})();
