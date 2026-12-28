/* ============================================================================
 * MODULE 6: PURE THEME & DESIGN SYSTEM MANAGER (v6.0.0 — ZERO GUIDE CLUTTER)
 * - Synchronizes Light (default) / Dark / System-Auto theme cleanly across Portal & Localhost iframes
 * - Defaults Sidebar style to Telecom NOC Dark Navy (#0B1220) matching cmis-web
 * - All tutorials, spotlight tours, inline guide banners & onboarding popups removed
 * ============================================================================ */
(function () {
  'use strict';
  const UX = window.__CMIS_UX__;
  if (!UX) return;

  const THEME_MODE_KEY = 'cr_central_theme_mode'; // 'light' | 'dark' | 'auto' (default: 'light')
  const THEME_VALUE_KEY = 'cr_central_theme';
  const DENSITY_MODE_KEY = 'cmis_ds_density'; // 'comfortable' | 'compact'
  const SIDEBAR_STYLE_KEY = 'cmis_ds_sidebar_style_v6'; // 'dark' (default) | 'adaptive'
  const MOTION_MODE_KEY = 'cmis_ds_motion'; // 'full' | 'reduced'
  const DEFAULT_LIGHT_MIGRATED_KEY = 'cmis_default_light_v2';

  function getSystemPrefersDark() {
    try {
      return Boolean(window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches);
    } catch (_) {
      return false;
    }
  }

  function getStoredThemeMode() {
    try {
      const m = localStorage.getItem(THEME_MODE_KEY);
      if (m === 'light' || m === 'dark' || m === 'auto') return m;
      const legacy = localStorage.getItem(THEME_VALUE_KEY);
      if (legacy === 'light' || legacy === 'dark') return legacy;
    } catch (_) {}
    return 'light';
  }

  function getStoredDensityMode() {
    try {
      const d = localStorage.getItem(DENSITY_MODE_KEY);
      if (d === 'compact' || d === 'comfortable') return d;
    } catch (_) {}
    return 'comfortable';
  }

  function applyDensityMode(mode) {
    const clean = mode === 'compact' ? 'compact' : 'comfortable';
    document.documentElement.setAttribute('data-density', clean);
    try { localStorage.setItem(DENSITY_MODE_KEY, clean); } catch (_) {}
    document.querySelectorAll('[data-ux-density-choice]').forEach(function (el) {
      el.classList.toggle('is-active', el.getAttribute('data-ux-density-choice') === clean);
    });
    return clean;
  }

  function getStoredSidebarStyle() {
    try {
      const s = localStorage.getItem(SIDEBAR_STYLE_KEY);
      if (s === 'adaptive' || s === 'dark') return s;
    } catch (_) {}
    return 'dark';
  }

  function applySidebarStyle(style) {
    const clean = style === 'adaptive' ? 'adaptive' : 'dark';
    document.documentElement.setAttribute('data-sidebar-style', clean);
    try { localStorage.setItem(SIDEBAR_STYLE_KEY, clean); } catch (_) {}
    document.querySelectorAll('[data-ux-sidebar-choice]').forEach(function (el) {
      el.classList.toggle('is-active', el.getAttribute('data-ux-sidebar-choice') === clean);
    });
    return clean;
  }

  function getStoredMotionMode() {
    try {
      const m = localStorage.getItem(MOTION_MODE_KEY);
      if (m === 'reduced' || m === 'full') return m;
      if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
        return 'reduced';
      }
    } catch (_) {}
    return 'full';
  }

  function applyMotionMode(mode) {
    const clean = mode === 'reduced' ? 'reduced' : 'full';
    document.documentElement.setAttribute('data-motion', clean);
    try { localStorage.setItem(MOTION_MODE_KEY, clean); } catch (_) {}
    document.querySelectorAll('[data-ux-motion-choice]').forEach(function (el) {
      el.classList.toggle('is-active', el.getAttribute('data-ux-motion-choice') === clean);
    });
    return clean;
  }

  function applyThemeMode(mode) {
    const cleanMode = (mode === 'light' || mode === 'dark' || mode === 'auto') ? mode : 'light';
    const resolved = cleanMode === 'auto' ? (getSystemPrefersDark() ? 'dark' : 'light') : cleanMode;
    document.documentElement.setAttribute('data-theme', resolved);
    document.documentElement.setAttribute('data-theme-mode', cleanMode);
    const metaTc = document.getElementById('metaThemeColor');
    if (metaTc) metaTc.setAttribute('content', resolved === 'dark' ? '#090d16' : '#f4f6fb');
    try {
      localStorage.setItem(THEME_MODE_KEY, cleanMode);
      localStorage.setItem(THEME_VALUE_KEY, resolved);
      localStorage.setItem('cr_simple_theme', resolved);
    } catch (_) {}

    const btn = document.getElementById('btnTheme');
    if (btn) {
      btn.textContent = resolved === 'light' ? 'Nền: Sáng' : 'Nền: Tối';
      btn.setAttribute('aria-label', 'Đổi giao diện nền (đang ' + (resolved === 'light' ? 'Sáng' : 'Tối') + ')');
      btn.setAttribute('aria-pressed', resolved === 'dark' ? 'true' : 'false');
    }
    const loginThemeBtn = document.getElementById('btnLoginThemeToggle');
    if (loginThemeBtn) {
      loginThemeBtn.textContent = resolved === 'light' ? 'Giao diện: Sáng' : 'Giao diện: Tối';
    }
    try {
      const fr = document.getElementById('liveBoxLocalhostFrame');
      if (fr && fr.contentDocument && fr.contentDocument.documentElement) {
        fr.contentDocument.documentElement.setAttribute('data-theme', resolved);
      }
    } catch (_) {}

    document.querySelectorAll('[data-ux-theme-choice]').forEach(function (el) {
      el.classList.toggle('is-active', el.getAttribute('data-ux-theme-choice') === cleanMode);
    });
    document.querySelectorAll('[data-login-theme]').forEach(function (el) {
      el.classList.toggle('is-active', el.getAttribute('data-login-theme') === cleanMode);
    });
    return resolved;
  }

  function ensureLoginThemeToggle() {
    document.querySelectorAll('[data-login-theme]').forEach(function (btn) {
      if (btn.getAttribute('data-ds-bound') === '1') return;
      btn.setAttribute('data-ds-bound', '1');
      btn.addEventListener('click', function () {
        applyThemeMode(btn.getAttribute('data-login-theme') || 'light');
      });
    });

    const existingBtn = document.getElementById('btnLoginThemeToggle');
    if (existingBtn && existingBtn.getAttribute('data-ds-bound') !== '1') {
      existingBtn.setAttribute('data-ds-bound', '1');
      existingBtn.addEventListener('click', function () {
        const next = document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
        applyThemeMode(next);
      });
    }
  }

  function removeLegacyGuideElements() {
    ['btnOpenGuideCenter', 'btnMenuOpenGuide', 'btnLoginFeatureAtlas', 'uxInlineFeatureGuideBar', 'cmisQuickStartBanner', 'cmisGuideModal', 'cmisGuideTourCard', 'loginSystemInstallStrip', 'detBoxStepWizardMount'].forEach(function (id) {
      const el = document.getElementById(id);
      if (el && el.parentNode) el.parentNode.removeChild(el);
    });
  }

  function bindThemeListeners() {
    try {
      if (localStorage.getItem(DEFAULT_LIGHT_MIGRATED_KEY) !== '1') {
        localStorage.setItem(DEFAULT_LIGHT_MIGRATED_KEY, '1');
        localStorage.setItem('cmis_default_light_v1', '1');
        localStorage.setItem(THEME_MODE_KEY, 'light');
        localStorage.setItem(THEME_VALUE_KEY, 'light');
        localStorage.setItem('cr_simple_theme', 'light');
      }
    } catch (_) {}
    ensureLoginThemeToggle();
    applyThemeMode(getStoredThemeMode());
    applyDensityMode(getStoredDensityMode());
    applySidebarStyle(getStoredSidebarStyle());
    applyMotionMode(getStoredMotionMode());
    removeLegacyGuideElements();
    try {
      const mq = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)');
      if (mq && typeof mq.addEventListener === 'function' && !mq.__cmisBound) {
        mq.__cmisBound = true;
        mq.addEventListener('change', function () {
          if (getStoredThemeMode() === 'auto') applyThemeMode('auto');
        });
      }
    } catch (_) {}
  }

  UX.modules.guide = {
    init: function () {
      bindThemeListeners();
      const btnTheme = document.getElementById('btnTheme');
      if (btnTheme && !btnTheme.getAttribute('data-v6-theme-bound')) {
        btnTheme.setAttribute('data-v6-theme-bound', '1');
        btnTheme.onclick = function () {
          const cur = document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light';
          applyThemeMode(cur === 'dark' ? 'light' : 'dark');
        };
      }
    },
    onNavigate: function () {
      removeLegacyGuideElements();
    },
    onRenderAll: function () {
      removeLegacyGuideElements();
    },
    openGuide: function () {},
    openFeatureGuide: function () {},
    closeGuide: function () {},
    setGuideTab: function () {},
    toggleInlineFeatureBar: function () { return false; },
    startTour: function () {},
    stopTour: function () {},
    getThemeMode: getStoredThemeMode,
    setThemeMode: applyThemeMode,
    getDensityMode: getStoredDensityMode,
    setDensityMode: applyDensityMode,
    getSidebarStyle: getStoredSidebarStyle,
    setSidebarStyle: applySidebarStyle,
    getMotionMode: getStoredMotionMode,
    setMotionMode: applyMotionMode,
    getDesignSystemState: function () {
      return {
        themeMode: getStoredThemeMode(),
        resolvedTheme: document.documentElement.getAttribute('data-theme') || 'light',
        density: getStoredDensityMode(),
        sidebarStyle: getStoredSidebarStyle(),
        motion: getStoredMotionMode()
      };
    },
    getCompletedTours: function () { return []; },
    getTours: function () { return []; },
    getPlaybooks: function () { return []; },
    getContexts: function () { return []; },
    getFeatureGuides: function () { return []; }
  };

  if (typeof document !== 'undefined' && document.documentElement) {
    bindThemeListeners();
  }
})();
