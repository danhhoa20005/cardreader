/* ============================================================================
 * MODULE 6: THEME MANAGER (LIGHT / DARK / AUTO) & COMPLETE FEATURE-BY-FEATURE GUIDE
 * - Synchronizes Light / Dark / System-Auto theme cleanly across Portal + Localhost iframes
 * - Provides 4-Tab Interactive Help Center:
 *     1. Việc cần làm ngay (Live System Advisor + Quick Goals + Physical Wiring Diagram)
 *     2. Giới thiệu từng chức năng (16 Illustrated Feature Modules covering 100% of Web Tổng & 2 TV Box Apps)
 *     3. Chỉ từng nút (6 Interactive Spotlight Coach-Mark Tours)
 *     4. Cẩm nang & Checklist (11 Field Playbooks + 5-Step Handover Checklist)
 * - Injects Inline Contextual Feature Introduction Bar (#uxInlineFeatureGuideBar) on every workspace
 *   + Pre-login Feature Atlas entry button (#btnLoginFeatureAtlas) on #loginView
 * - Enforces WCAG 2.2 AA contrast, Zero-Emoji/Zero-Inline-SVG policy & RBAC awareness
 * ============================================================================ */
(function () {
  'use strict';
  const UX = window.__CMIS_UX__;
  if (!UX) return;

  let core = null;
  const THEME_MODE_KEY = 'cr_central_theme_mode'; // 'light' | 'dark' | 'auto' (default: 'light')
  const THEME_VALUE_KEY = 'cr_central_theme';
  const DENSITY_MODE_KEY = 'cmis_ds_density'; // 'comfortable' | 'compact'
  const SIDEBAR_STYLE_KEY = 'cmis_ds_sidebar_style'; // 'adaptive' | 'dark'
  const MOTION_MODE_KEY = 'cmis_ds_motion'; // 'full' | 'reduced'
  const DEFAULT_LIGHT_MIGRATED_KEY = 'cmis_default_light_v2';
  const CHECKLIST_KEY = 'cmis_v4_deploy_checklist';
  const COMPLETED_TOURS_KEY = 'cmis_v4_completed_tours';
  const INLINE_GUIDE_EXPANDED_KEY = 'cmis_v49_inline_guide_open';

  // ==================== 1. DESIGN SYSTEM PREFERENCES (THEME / DENSITY / SIDEBAR) ====================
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
      if (s === 'dark' || s === 'adaptive') return s;
    } catch (_) {}
    return 'adaptive';
  }

  function applySidebarStyle(style) {
    const clean = style === 'dark' ? 'dark' : 'adaptive';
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
      btn.title = 'Đang dùng giao diện ' + (resolved === 'dark' ? 'Tối' : 'Sáng') +
        (cleanMode === 'auto' ? ' (Theo hệ điều hành)' : '') + ' — Bấm để chuyển đổi';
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

    const loginPane = document.querySelector('#loginView .cmis-login-pane');
    if (loginPane && !document.getElementById('btnLoginFeatureAtlas')) {
      const atlasWrap = document.createElement('div');
      atlasWrap.className = 'ux-login-guide-entry';
      atlasWrap.innerHTML =
        '<button id="btnLoginFeatureAtlas" type="button" class="btn btn-sm btn-outline" style="width:100%;justify-content:center">' +
          'Giới thiệu &amp; Hướng dẫn chi tiết 16 chức năng hệ thống (?)' +
        '</button>';
      loginPane.appendChild(atlasWrap);
      const atlasBtn = document.getElementById('btnLoginFeatureAtlas');
      if (atlasBtn) {
        atlasBtn.addEventListener('click', function () {
          openFeatureGuide('ALL');
        });
      }
    }

    const existingBtn = document.getElementById('btnLoginThemeToggle');
    if (existingBtn) {
      if (existingBtn.getAttribute('data-ds-bound') !== '1') {
        existingBtn.setAttribute('data-ds-bound', '1');
        existingBtn.addEventListener('click', function () {
          const next = document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
          applyThemeMode(next);
        });
      }
      return;
    }
    if (!loginPane) return;
    if (loginPane.style) loginPane.style.position = 'relative';
    const b = document.createElement('button');
    b.id = 'btnLoginThemeToggle';
    b.type = 'button';
    b.className = 'btn btn-sm btn-outline ux-login-theme-btn';
    b.setAttribute('data-ds-bound', '1');
    const cur = document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light';
    b.textContent = cur === 'light' ? 'Giao diện: Sáng' : 'Giao diện: Tối';
    b.addEventListener('click', function () {
      const next = document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
      applyThemeMode(next);
    });
    loginPane.appendChild(b);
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

  // ==================== 2. COMPLETE 16-MODULE FEATURE-BY-FEATURE ATLAS ====================
  const FEATURE_CATS = [
    { id: 'ALL', label: 'Tất cả (16)' },
    { id: 'overview', label: '1. Tổng quan' },
    { id: 'devices', label: '2. Thiết bị & 4 Tab' },
    { id: 'units', label: '3. Khu vực & Đơn vị' },
    { id: 'monitoring', label: '4. Giám sát' },
    { id: 'alerts', label: '5. Cảnh báo & Nhật ký' },
    { id: 'settings', label: '6. Cài đặt & Bảo mật' },
    { id: 'tvbox', label: '7. App trên TV Box' }
  ];

  const V4_FEATURE_GUIDES = [
    {
      id: 'ft_overview',
      cat: 'overview',
      contextKeys: ['overview'],
      badge: 'Menu 1 · Bảng điều hành',
      roleLabel: 'Mọi vai trò',
      illu: '/frontend/public/illustrations/server-cloud.svg',
      title: '1. Tổng quan điều hành toàn hệ thống',
      summary: 'Nắm trọn sức khỏe Server, tiến độ triển khai, tình trạng từng Vùng quản lý và điều khiển nhanh các TV Box ngay tại một màn hình duy nhất.',
      controls: [
        'Thanh Sức khỏe Máy chủ & MongoDB: hiển thị phiên bản Server, kết nối CSDL MongoDB 12 Collections, tên miền từ xa và luồng hình đang mở.',
        '4 Thẻ số liệu KPI: Tổng TV Box trực tuyến, PM Quẹt thẻ, PM Chấm công và Cảnh báo cần xử lý — bấm trực tiếp vào thẻ để lọc thẳng danh sách.',
        'Lộ trình 4 bước triển khai chuẩn: tự động tô Xanh lá bước đã hoàn tất và tô Xanh dương đúng bước tiếp theo bạn cần thực hiện.',
        'Trợ lý Giám sát & Tự khắc phục 1 chạm: tự phát hiện máy mất mạng, chưa bật Toàn quyền/Trợ năng hoặc chưa gán trường để xử lý ngay.',
        'Bảng TV Box chế độ kép (Thẻ trực quan / Bảng gọn): tìm nhanh trên trang, mở Lightbox "Xem màn TV" 1 chạm hoặc nhảy thẳng vào Chi tiết Box.'
      ],
      steps: [
        'Bước 1: Nhìn dải KPI và Trợ lý Giám sát ở đầu trang để biết ngay có bao nhiêu máy đang tắt hoặc cần bật Toàn quyền/Trợ năng.',
        'Bước 2: Bấm vào thẻ Vùng quản lý hoặc nút lọc trên Bảng điều hành để khoanh vùng nhóm máy cần kiểm tra.',
        'Bước 3: Bấm "Xem màn TV" để xem ảnh màn hình tức thì hoặc bấm Ctrl+K / ⌘K để nhảy tới bất kỳ TV Box nào trong 2 giây.'
      ],
      navTarget: 'overview',
      navOpts: {},
      navLabel: 'Mở 1. Tổng quan',
      tourId: 'tour_overview',
      tourLabel: 'Chỉ từng nút Tổng quan'
    },
    {
      id: 'ft_devices_list',
      cat: 'devices',
      contextKeys: ['devices'],
      badge: 'Menu 2 · Quản lý đội máy',
      roleLabel: 'Xem: Mọi vai trò · Lệnh: Kỹ thuật & Admin',
      illu: '/frontend/public/illustrations/unit-school-campus.svg',
      title: '2.1 Quản lý Chuyên sâu Đa điểm, Tìm kiếm Đa toán tử & Bảng 5.000+ máy',
      summary: 'Kiểm soát rõ ràng hàng trăm Trường/Phân hiệu và 5.000+ TV Box với 4 chế độ đồng bộ, tìm kiếm đa từ khóa/danh sách ID, lọc 5 cấp & lưu bộ lọc.',
      controls: [
        '4 Chế độ làm việc đồng bộ 100% bộ lọc: "Danh sách & Điều khiển", "Theo Điểm / Phân hiệu" (nhận diện ngay trường mất điện toàn điểm 0% hay mất lẻ từng cổng & chọn cả điểm 1 chạm), "Bảng 5.000+ máy" và "Chờ gán phân hiệu".',
        'Tìm kiếm chuyên sâu đa thuộc tính: gõ nhiều từ khóa không cần đúng thứ tự (VD: "ha noi cong chinh"), dán danh sách nhiều ID/MAC/IP ("001, 008, 019"), dải ID ("1..200") hoặc toán tử chuyên sâu ("quyen:thieu", "quet:loi", "ton:>0", "ip:192.168.").',
        'Bộ lọc địa bàn 5 cấp liên hoàn (Vùng › Tỉnh › Phường/Xã › Trường › Phân hiệu) + 7 Chip kiểm soát kỹ thuật (Thiếu Toàn quyền/Trợ năng, Chưa nạp TK, Rớt máy quét, Tồn Offline...) + Lưu bộ lọc thường dùng.',
        'Thanh Điều khiển hàng loạt đa điểm: hiển thị rõ số TV Box và số Điểm/Phân hiệu bị tác động trước khi gửi lệnh đồng loạt hoặc xuất CSV nhóm đang chọn.'
      ],
      steps: [
        'Bước 1: Chọn chip lọc trạng thái (VD: Mất tín hiệu hoặc Chưa cài xong) hoặc lọc theo Vùng / Tỉnh / Trường ở cột trái.',
        'Bước 2: Nhấp vào 1 dòng TV Box để mở Không gian Chi tiết 4 Tab bên phải.',
        'Bước 3: Muốn thao tác nhiều máy cùng lúc, tích ô vuông đầu dòng rồi bấm lệnh trên Thanh Điều khiển hàng loạt ghim phía trên.'
      ],
      navTarget: 'devices',
      navOpts: { devicesSubView: 'CONSOLE' },
      navLabel: 'Mở Danh sách Thiết bị',
      tourId: 'tour_v4_workflow',
      tourLabel: 'Tour Thiết bị & Hàng loạt'
    },
    {
      id: 'ft_device_tab1',
      cat: 'devices',
      contextKeys: [],
      badge: 'Chi tiết Box · Tab 1/4',
      roleLabel: 'Kỹ thuật & Admin (Viewer chỉ xem)',
      illu: '/frontend/public/illustrations/tvbox-kiosk.svg',
      title: '2.2 Chi tiết TV Box › Tab 1: Điều khiển trực tiếp & Màn hình TV',
      summary: 'Xem màn hình thật của TV Box theo yêu cầu, chạm chuột điều khiển từ xa như đứng trước Tivi và gửi các lệnh vận hành hằng ngày.',
      controls: [
        'Dải tóm tắt nhanh & Nút chuyển "Box trước / Box tiếp": đổi nhanh giữa các máy trong danh sách đang lọc mà không cần quay lại bảng.',
        'Sơ đồ 3 chặng phần cứng trực tiếp: hiển thị rõ trạng thái từng chặng [1. TV Box & Nguồn] → [2. Đầu đọc USB / Máy Khuôn mặt / Vân tay LAN] → [3. Kết nối Web Tổng & Cloud].',
        'Khung Màn hình TV theo yêu cầu: bấm "Chụp 1 ảnh" hoặc "Mở trực tiếp (90s)", nhấp trực tiếp lên khung hình để chạm cảm ứng từ xa hoặc bấm cụm phím D-Pad (Lên/Xuống/Trái/Phải/OK/Back/Home).',
        'Bảng lệnh vận hành nhanh: Mở màn Đón Trả / Điểm Danh, Tải lại trang, Bắt đầu trực chấm công 24/7, Dò máy chấm LAN, Đẩy bù dữ liệu Offline và Dọn RAM.'
      ],
      steps: [
        'Bước 1: Chọn chiếc TV Box cần hỗ trợ ở danh sách bên trái để mở Tab "1. Điều khiển".',
        'Bước 2: Bấm "Chụp 1 ảnh" (kiểm tra nhanh, siêu nhẹ) hoặc "Mở trực tiếp (90s)" khi cần thao tác trực quan trên màn hình TV.',
        'Bước 3: Bấm các nút lệnh nghiệp vụ hoặc dùng chuột chạm trực tiếp lên ảnh màn hình TV để thao tác hộ nhà trường.'
      ],
      navTarget: 'devices',
      navOpts: { devicesSubView: 'CONSOLE', deviceDetailTab: 'control' },
      navLabel: 'Mở Tab 1. Điều khiển',
      tourId: 'tour_v4_workflow',
      tourLabel: 'Chỉ từng nút 4 Tab Box'
    },
    {
      id: 'ft_device_tab2',
      cat: 'devices',
      contextKeys: [],
      badge: 'Chi tiết Box · Tab 2/4',
      roleLabel: 'Kỹ thuật & Admin',
      illu: '/frontend/public/illustrations/lan-switch.svg',
      title: '2.3 Chi tiết TV Box › Tab 2: Giao diện gốc Localhost 1:1 (/box/001/)',
      summary: 'Mở nguyên bản 100% trang quản trị cục bộ (:8080 hoặc :8686) đang chạy bên trong chiếc TV Box thông qua đường hầm WebSocket cô lập riêng từng máy.',
      controls: [
        'Đường dẫn định danh riêng biệt (/box/001/, /box/002/...): khóa cứng phiên làm việc vào đúng 1 chiếc TV Box, tuyệt đối không bao giờ đẩy nhầm danh sách nhân sự sang trường khác.',
        'Toàn quyền quản trị chuyên sâu của Box: thêm/sửa IP máy chấm Khuôn mặt Hikvision & Vân tay FK, tải & đồng bộ danh sách nhân sự/khuôn mặt, xem log quẹt thẻ thời gian thực.',
        'Nút "Mở tab riêng": tách giao diện gốc 1:1 của Box ra một cửa sổ trình duyệt độc lập để kỹ thuật viên làm việc toàn màn hình.',
        'Thẻ dự phòng thông minh khi Box mất mạng: tự động hướng dẫn và chuyển 1 chạm sang Tab Cấu hình chờ Offline thay vì hiện trang trắng lỗi kết nối.'
      ],
      steps: [
        'Bước 1: Đảm bảo TV Box đang ở trạng thái Đang bật (Trực tuyến).',
        'Bước 2: Chọn Tab "2. Giao diện gốc 1:1" để thao tác mọi tính năng chuyên sâu y hệt như đang cắm máy tính cùng mạng LAN tại trường.',
        'Bước 3: Nếu cần đối chiếu nhiều máy cùng lúc, bấm "Mở tab riêng" ở góc phải.'
      ],
      navTarget: 'devices',
      navOpts: { devicesSubView: 'CONSOLE', deviceDetailTab: 'localhost' },
      navLabel: 'Mở Tab 2. Giao diện 1:1',
      tourId: 'tour_v4_workflow',
      tourLabel: 'Tour Không gian 4 Tab'
    },
    {
      id: 'ft_device_tab3_4',
      cat: 'devices',
      contextKeys: [],
      badge: 'Chi tiết Box · Tab 3 & 4',
      roleLabel: 'Kỹ thuật & Admin',
      illu: '/frontend/public/illustrations/security-shield-2fa.svg',
      title: '2.4 Chi tiết TV Box › Tab 3 (Cấu hình & OTA) & Tab 4 (Lịch sử & Kỹ thuật)',
      summary: 'Kiểm tra 4 tiêu chí chuẩn vận hành, sửa tài khoản trường (kể cả khi máy tắt), cập nhật APK OTA, khởi động lại cứng vào thẳng App và tra cứu hồ sơ phần cứng.',
      controls: [
        'Thanh 4 Tiêu chí sẵn sàng (Tab 3): tự chấm điểm [1. Phân hiệu 4 cấp] · [2. Tài khoản trường] · [3. Toàn quyền & Trợ năng TV] · [4. Khởi động lại & Vào thẳng App].',
        'Biểu mẫu Cấu hình & Tài khoản trường: đổi chế độ (Đón Trả / Điểm Danh / PALUZZ), tên vị trí, tài khoản trường (để trống ô mật khẩu = giữ nguyên mật khẩu đang lưu; máy đang tắt vẫn lưu vào hàng đợi chờ tự nạp).',
        'Cập nhật APK OTA & Quyền hệ thống: đẩy bản APK mới nhất từ GitHub, gửi lệnh "Bật Trợ năng (1 bước)", "Mở khóa nguồn 1 chạm", bật/tắt "Chế độ Bảo trì".',
        'Khu vực Thao tác nguy hiểm (Đỏ): "Mở lại nhanh phần mềm (3s)" và "Khởi động lại cứng nguồn TV Box & Vào thẳng App" (bắt buộc tích ô xác nhận chống bấm nhầm).',
        'Tab 4 (Lịch sử & Kỹ thuật): tra cứu Mã cứng vĩnh viễn (TVB-xxxxxx), MAC, IP LAN/WAN, phiên bản Android, Root / Device Owner, Uptime và toàn bộ lịch sử lệnh riêng của Box.'
      ],
      steps: [
        'Bước 1: Mở Tab "3. Cấu hình & Cập nhật" và kiểm tra thanh 4 tiêu chí ở đầu trang đã báo Xanh đủ 4/4 hay chưa.',
        'Bước 2: Cập nhật tài khoản trường hoặc bấm "Cập nhật APK mới nhất" nếu máy báo có phiên bản mới.',
        'Bước 3: Mở Tab "4. Lịch sử & Kỹ thuật" khi cần kiểm tra thời điểm khởi động lại, IP mạng hoặc kết quả phản hồi của các lệnh trước đó.'
      ],
      navTarget: 'devices',
      navOpts: { devicesSubView: 'CONSOLE', deviceDetailTab: 'config' },
      navLabel: 'Mở Tab 3. Cấu hình & OTA',
      tourId: 'tour_setup_box',
      tourLabel: 'Tour Cài đặt chuẩn TV Box'
    },
    {
      id: 'ft_assign_setup_excel',
      cat: 'devices',
      contextKeys: ['assign'],
      badge: 'Triển khai nhanh · 1 máy & Hàng trăm máy',
      roleLabel: 'Kỹ thuật & Admin',
      illu: '/frontend/public/illustrations/scanner-usb-rfid.svg',
      title: '2.5 Setup trọn gói (+ Setup Box), Chờ gán phân hiệu & Nhập Excel/CSV',
      summary: 'Chuẩn hóa thông tin lắp đặt đầy đủ 100% cho 1 TV Box mới hoặc nhập sẵn danh sách hàng trăm TV Box từ bảng Excel trước khi gửi về các trường.',
      controls: [
        'Hộp thoại "+ Setup Box" (3 bước bắt buộc): kiểm tra đủ Địa bàn 4 cấp → Tên định danh & Vị trí lắp đặt → Hệ thống phần mềm & Tài khoản/Mật khẩu trường (tìm theo Mã 6 số trên TV hoặc tạo chờ theo MAC).',
        'Màn hình "Chờ gán phân hiệu": tự động gom mọi TV Box mới cắm mạng chưa có đơn vị; hỗ trợ chọn Trường trước (kể cả trường đa tỉnh) hoặc lọc Tỉnh › Xã để gán hàng loạt.',
        'Hộp thoại "Nhập Excel / CSV": dán trực tiếp 10 cột từ Excel, tự động gom các cơ sở cùng tên Trường ở khác Tỉnh/Xã về 1 Trường chủ quản, có nút "Kiểm tra thử" báo lỗi trước khi lưu.'
      ],
      steps: [
        'Bước 1: Với 1 máy lẻ, bấm "+ Setup Box" trên thanh đỉnh, nhập Mã ghép 6 số (hoặc MAC) và điền đủ 3 bước.',
        'Bước 2: Với lô nhiều máy xuất kho, bấm "Nhập Excel/CSV", dán bảng danh sách → bấm "Kiểm tra thử" → bấm "Áp dụng".',
        'Bước 3: Với máy đã cắm điện tại trường nhưng chưa gán, mở "2. Thiết bị › Chờ gán phân hiệu", tích chọn các máy và gán vào Phân hiệu trong 1 nhấp.'
      ],
      navTarget: 'devices',
      navOpts: { devicesSubView: 'ASSIGN' },
      navLabel: 'Mở Chờ gán phân hiệu',
      tourId: 'tour_setup_box',
      tourLabel: 'Tour Setup Box 4 bước'
    },
    {
      id: 'ft_units_zones',
      cat: 'units',
      contextKeys: ['zones'],
      badge: 'Menu 3.1 · Chia vùng vận hành',
      roleLabel: 'Xem: Mọi vai trò · Sửa Vùng: Admin',
      illu: '/frontend/public/illustrations/unit-zone-province.svg',
      title: '3.1 Khu vực & Đơn vị › Vùng quản lý & Phân công Kỹ thuật viên',
      summary: 'Tổ chức địa bàn thành các Vùng/Cụm thực tế (gồm nhiều Tỉnh trọn vẹn hoặc từng Xã/Phường lẻ không trùng lặp) và giao rõ Kỹ thuật viên phụ trách.',
      controls: [
        'Danh sách Vùng bên trái: hiển thị màu nhận diện, tổng số phân hiệu, thanh phần trăm Box trực tuyến và thẻ "Chưa thuộc Vùng nào" để phát hiện địa bàn bị bỏ sót.',
        'Sơ đồ luồng trực quan bên phải: minh họa rõ [Vùng quản lý] → [Tỉnh / Xã thuộc Vùng] → [Các Phân hiệu] → [Đội TV Box] kèm danh sách nhân sự đang phụ trách.',
        'Bảng Phân hiệu trong Vùng có 3 nút nhảy 1 chạm: bấm "Thiết bị", "Sơ đồ LAN" hoặc "Màn TV" ở bất kỳ dòng phân hiệu nào để mở thẳng đúng không gian của phân hiệu đó.',
        'Quy tắc chống chồng chéo thông minh: mỗi Tỉnh/Xã chỉ thuộc tối đa 1 Vùng; nếu tách riêng một vài Xã sang Cụm khác, các Xã đó tự được ưu tiên mà không làm nhân đôi số liệu.'
      ],
      steps: [
        'Bước 1: Mở "3. Khu vực & Đơn vị › 1. Vùng quản lý" và bấm "+ Tạo vùng".',
        'Bước 2: Đặt tên Vùng, tick chọn các Tỉnh và/hoặc Xã/Phường (xem ngay số Phân hiệu & TV Box được tính thử ở khung Xem trước).',
        'Bước 3: Tick chọn tài khoản Kỹ thuật viên phụ trách Vùng rồi bấm Lưu.'
      ],
      navTarget: 'zones',
      navOpts: {},
      navLabel: 'Mở 1. Vùng quản lý',
      tourId: 'tour_regions',
      tourLabel: 'Tour Khu vực & Phân quyền'
    },
    {
      id: 'ft_units_tree_report',
      cat: 'units',
      contextKeys: ['units', 'zoneReport'],
      badge: 'Menu 3.2 & 3.3 · Cây 4 cấp & Báo cáo',
      roleLabel: 'Xem & Xuất CSV: Mọi vai trò · Sửa Đơn vị: Kỹ thuật & Admin',
      illu: '/frontend/public/illustrations/unit-school-campus.svg',
      title: '3.2 Cây đơn vị 4 cấp (Hỗ trợ Trường đa Tỉnh/Xã) & Báo cáo khu vực',
      summary: 'Quản lý chuẩn xác mô hình Trường có nhiều Phân hiệu đóng ở các Xã hoặc Tỉnh khác nhau trên Cây 2 trục và xuất báo cáo Excel theo Vùng.',
      controls: [
        'Trục "Theo Trường (Đa tỉnh/xã)": gom tất cả Phân hiệu ở Hà Nội, Hưng Yên, Thanh Hóa... của cùng một hệ thống giáo dục về đúng 1 nút Trường duy nhất.',
        'Trục "Theo Địa bàn (Tỉnh › Xã › Phân hiệu)": hiển thị đúng các Phân hiệu đặt tại từng Phường/Xã kèm số Box thực tế trên địa bàn đó, không nhân bản nút Trường.',
        'Hộp thoại "+ Tạo Trường & Phân hiệu": khai báo 1 Trường kèm nhiều Phân hiệu liên tỉnh chỉ trong một biểu mẫu (mỗi dòng 1 cơ sở).',
        'Tab "3. Báo cáo khu vực": tổng hợp số Trường, Phân hiệu, Box bật/tổng, tỉ lệ % trực tuyến, máy quét và cảnh báo theo từng Vùng/Tỉnh; ưu tiên xếp khu vực yếu nhất lên đầu và hỗ trợ "Xuất Excel (.csv)".'
      ],
      steps: [
        'Bước 1: Mở "2. Cây đơn vị 4 cấp", bấm "+ Tạo Trường & Phân hiệu" để khai báo danh mục đơn vị chuẩn.',
        'Bước 2: Chuyển qua lại giữa 2 trục "Theo Trường" và "Theo Địa bàn" để tra cứu hoặc bấm vào tên Box để mở thẳng Chi tiết 4 Tab.',
        'Bước 3: Mở "3. Báo cáo khu vực" và bấm "Xuất Excel (CSV)" để gửi báo cáo vận hành tuần/tháng.'
      ],
      navTarget: 'unitsTree',
      navOpts: {},
      navLabel: 'Mở 2. Cây đơn vị 4 cấp',
      tourId: 'tour_multiprov',
      tourLabel: 'Tour Trường Đa Tỉnh/Xã'
    },
    {
      id: 'ft_mon_geo',
      cat: 'monitoring',
      contextKeys: ['monitoring'],
      badge: 'Menu 4.1 · Bản đồ địa lý',
      roleLabel: 'Mọi vai trò',
      illu: '/frontend/public/illustrations/unit-zone-province.svg',
      title: '4.1 Giám sát › Bản đồ vị trí GPS & Thanh bộ lọc chung',
      summary: 'Định vị trực quan các Phân hiệu và trạng thái hoạt động của đội TV Box trên bản đồ số với một thanh bộ lọc giữ nguyên xuyên suốt 3 chế độ giám sát.',
      controls: [
        'Thanh Bộ lọc chung Giám sát: chọn Vùng, Tỉnh, Xã, Trường, Phân hiệu, Phần mềm hoặc bấm các Chip KPI (Đang bật / Mất tín hiệu / Có cảnh báo) — bộ lọc được giữ nguyên khi chuyển sang Sơ đồ LAN hoặc TV Wall.',
        'Điểm ghim Phân hiệu theo màu sức khỏe: Xanh lá (100% Box trực tuyến), Vàng (có cảnh báo / một phần mất mạng), Đỏ (mất tín hiệu toàn điểm).',
        'Ghim tọa độ GPS nhanh: hỗ trợ nhập tọa độ thực tế hoặc bấm nút lấy nhanh tọa độ trung tâm Tỉnh/Thành trong 1 chạm.',
        'Nút "Đưa nhóm đang lọc sang Điều khiển hàng loạt": chuyển nguyên danh sách máy vừa lọc trên Giám sát sang mục Thiết bị để gửi lệnh đồng loạt.'
      ],
      steps: [
        'Bước 1: Mở "4. Giám sát › 1. Bản đồ vị trí" và chọn Vùng hoặc Tỉnh cần theo dõi trên thanh lọc đầu trang.',
        'Bước 2: Nhấp vào ghim màu của Phân hiệu trên bản đồ để xem nhanh tình trạng từng TV Box tại cơ sở đó.',
        'Bước 3: Bấm trực tiếp vào tên TV Box trong popup bản đồ để mở Không gian Chi tiết 4 Tab.'
      ],
      navTarget: 'map',
      navOpts: {},
      navLabel: 'Mở 1. Bản đồ vị trí',
      tourId: 'tour_control_troubleshoot',
      tourLabel: 'Tour Giám sát 3 chế độ'
    },
    {
      id: 'ft_mon_lan',
      cat: 'monitoring',
      contextKeys: [],
      badge: 'Menu 4.2 · Sơ đồ kỹ thuật & Xuất .SVG',
      roleLabel: 'Mọi vai trò',
      illu: '/frontend/public/illustrations/lan-switch.svg',
      title: '4.2 Giám sát › Sơ đồ mạng LAN, Cây kiến trúc Bezier & Ma trận 5.000+ Box',
      summary: 'Trực quan hóa toàn bộ cấu trúc kết nối từ Server Tổng tới từng TV Box và từng đầu đọc thẻ USB / máy Khuôn mặt / Vân tay, hỗ trợ xuất file Vector .SVG.',
      controls: [
        'Chế độ 1 — Sơ đồ nhánh LAN: vẽ chi tiết từng TV Box cùng các thiết bị ngoại vi cắm vào nó (Đầu đọc RFID USB, Máy Khuôn mặt Hikvision, Máy Vân tay FKAttend) và trạng thái cổng mạng.',
        'Chế độ 2 — Ma trận 5.000+ Box: hiển thị hàng nghìn máy dưới dạng lưới ô trạng thái siêu gọn để phát hiện cụm mất điện/rớt mạng chỉ trong 1 ánh nhìn.',
        'Chế độ 3 — Cây kiến trúc Bezier & Sơ đồ đấu nối chuẩn: vẽ cây phân cấp đường cong mượt theo trục Vùng / Địa bàn / Trường kèm bản vẽ hướng dẫn đấu nối vật lý tại cổng trường.',
        'Xuất hồ sơ kỹ thuật: nút "Tải sơ đồ (.svg)" xuất trọn vẹn sơ đồ đang xem ra tệp ảnh Vector sắc nét để đính kèm biên bản nghiệm thu bàn giao trường.'
      ],
      steps: [
        'Bước 1: Mở "4. Giám sát › 2. Sơ đồ mạng LAN" (bộ lọc địa bàn từ Bản đồ vẫn được giữ nguyên).',
        'Bước 2: Chuyển giữa 3 nút con "Sơ đồ nhánh LAN" · "Ma trận 5.000+ máy" · "Cây kiến trúc Bezier" tùy mục đích kiểm tra.',
        'Bước 3: Nhấp vào bất kỳ nút TV Box nào trên sơ đồ để điều khiển ngay, hoặc bấm "Tải sơ đồ (.svg)" để lưu file.'
      ],
      navTarget: 'topo',
      navOpts: {},
      navLabel: 'Mở 2. Sơ đồ mạng LAN',
      tourId: 'tour_control_troubleshoot',
      tourLabel: 'Tour Sơ đồ & Giám sát'
    },
    {
      id: 'ft_mon_wall',
      cat: 'monitoring',
      contextKeys: [],
      badge: 'Menu 4.3 · Màn hình trực tiếp On-Demand',
      roleLabel: 'Xem: Mọi vai trò · Bật luồng: Kỹ thuật & Admin',
      illu: '/frontend/public/illustrations/tvbox-kiosk.svg',
      title: '4.3 Giám sát › Màn hình trực tiếp (TV Wall tiết kiệm băng thông)',
      summary: 'Quan sát cùng lúc màn hình thực tế của nhiều TV Box theo cơ chế On-Demand (chỉ truyền hình khi mở xem, tự tắt sau 90 giây để không bao giờ quá tải Server).',
      controls: [
        'Mặc định 0 tải nền: khi không ai mở TV Wall, các TV Box hoàn toàn không gửi ảnh màn hình lên Server, giúp máy chủ chạy nhẹ nhàng với 5.000+ Box.',
        'Nút "Chụp 1 ảnh trang này": lấy đồng loạt 1 khung hình tĩnh mới nhất của các Box đang lọc — cực nhanh và hầu như không tốn băng thông.',
        'Nút "Bật trực tiếp (90s)": phát luồng màn hình thời gian thực cho tối đa 12 máy cùng lúc, có đồng hồ đếm ngược 90 giây và tự động ngắt ngay khi bạn rời sang menu khác.'
      ],
      steps: [
        'Bước 1: Mở "4. Giám sát › 3. Màn hình TV Wall" và lọc theo Trường hoặc Vùng cần kiểm tra trực quan.',
        'Bước 2: Bấm "Chụp 1 ảnh trang này" để rà soát nhanh màn hình các cổng trường đang hiển thị đúng giao diện Đón Trả / Chấm công hay chưa.',
        'Bước 3: Khi cần theo dõi thao tác sống, bấm bật trực tiếp trên ô máy cần xem hoặc nhấp vào tên máy để mở điều khiển từ xa.'
      ],
      navTarget: 'wall',
      navOpts: {},
      navLabel: 'Mở 3. Màn hình TV Wall',
      tourId: 'tour_control_troubleshoot',
      tourLabel: 'Tour TV Wall & Sự cố'
    },
    {
      id: 'ft_alerts_diag',
      cat: 'alerts',
      contextKeys: ['alerts'],
      badge: 'Menu 5.1 · Chẩn đoán thông minh',
      roleLabel: 'Xem: Mọi vai trò · Xử lý: Kỹ thuật & Admin',
      illu: '/frontend/public/illustrations/server-cloud.svg',
      title: '5.1 Cảnh báo › Chẩn đoán sự cố tự động & Tự khắc phục 1 chạm',
      summary: 'Tự động phân tích tín hiệu toàn mạng để chỉ rõ nguyên nhân gốc của 6 nhóm lỗi thường gặp và cung cấp nút tự động sửa lỗi từ xa chỉ với 1 nhấp.',
      controls: [
        'Ma trận 6 nhóm chẩn đoán: Mất tín hiệu mạng/nguồn · Chưa bật Toàn quyền & Trợ năng TV · Máy chấm Khuôn mặt/Vân tay rớt LAN · Tồn thẻ/lượt chấm Offline · Chưa đăng nhập tài khoản trường · Phiên bản APK cũ.',
        'Thanh "Tự khắc phục 1 chạm" (#uxAlertsAutoHealBar): tự động phát lệnh kết nối lại máy quét, đẩy bù dữ liệu Offline và kiểm tra cập nhật cho toàn bộ các Box đang gặp sự cố nhẹ.',
        'Liên kết xử lý trực tiếp trên từng thẻ lỗi: mỗi cảnh báo đều ghi rõ nguyên nhân, hướng khắc phục và có nút nhảy thẳng vào đúng chiếc TV Box đó.',
        'Xác nhận ca trực ("Đã xử lý"): đánh dấu cảnh báo đã được kỹ thuật viên tiếp nhận kèm tên người xử lý và thời gian.'
      ],
      steps: [
        'Bước 1: Nhấp vào huy hiệu Cảnh báo trên thanh menu khi có số thông báo mới.',
        'Bước 2: Bấm "Tự khắc phục sự cố nhẹ" trên đầu trang để hệ thống tự xử lý hàng loạt các lỗi kết nối/tồn hàng đợi.',
        'Bước 3: Với các máy đứt nguồn/mạng vật lý hoặc chưa bật Trợ năng, bấm nút mở Chi tiết Box trên thẻ cảnh báo để xử lý dứt điểm rồi bấm "Đã xử lý".'
      ],
      navTarget: 'alerts',
      navOpts: {},
      navLabel: 'Mở Cảnh báo & Chẩn đoán',
      tourId: 'tour_control_troubleshoot',
      tourLabel: 'Tour Chẩn đoán & Xử lý lỗi'
    },
    {
      id: 'ft_alerts_logs',
      cat: 'alerts',
      contextKeys: ['commands', 'events'],
      badge: 'Menu 5.2 & 5.3 · Đối soát & Kiểm toán',
      roleLabel: 'Mọi vai trò',
      illu: '/frontend/public/illustrations/server-cloud.svg',
      title: '5.2 Lịch sử lệnh điều khiển & Nhật ký hệ thống kiểm toán SHA-256',
      summary: 'Theo dõi minh bạch kết quả thực thi của mọi lệnh điều khiển từ xa và đối soát nhật ký vận hành, bảo mật chống chỉnh sửa.',
      controls: [
        'Tab "2. Lịch sử lệnh & Hoạt động": lưu đầy đủ người gửi lệnh, tên TV Box, loại lệnh, thời điểm gửi, trạng thái (Chờ gửi / Đã gửi / Hoàn tất / Thất bại) và câu thông báo phản hồi từ TV Box.',
        'Tab "3. Nhật ký hệ thống & Kiểm toán": hợp nhất 3 luồng dữ liệu tại một nơi (Sự kiện kết nối/khởi động lại của Box + Cảnh báo Server + Nhật ký kiểm toán thao tác Admin ký chuỗi băm SHA-256).',
        'Bộ lọc mức độ 1 chạm & Xuất báo cáo: lọc nhanh theo Sự cố, Cảnh báo, Hoạt động hoặc Kiểm toán bảo mật, tìm theo từ khóa và bấm "Xuất nhật ký (.csv)".'
      ],
      steps: [
        'Bước 1: Sau khi gửi lệnh hàng loạt hoặc lệnh chờ Offline, mở "5. Cảnh báo › 2. Lịch sử lệnh" để kiểm tra máy đã nhận và hoàn tất hay chưa.',
        'Bước 2: Nhấp vào tên TV Box ở bất kỳ dòng lịch sử nào nếu muốn nhảy thẳng tới giao diện điều khiển của máy đó.',
        'Bước 3: Mở "3. Nhật ký hệ thống" khi cần rà soát bảo mật hoặc xuất file CSV lưu trữ định kỳ.'
      ],
      navTarget: 'commands',
      navOpts: {},
      navLabel: 'Mở Lịch sử lệnh & Nhật ký',
      tourId: 'tour_overview',
      tourLabel: 'Tour 6 Menu chuẩn'
    },
    {
      id: 'ft_settings_profile',
      cat: 'settings',
      contextKeys: ['profile'],
      badge: 'Menu 6.1 · Cá nhân & Giao diện',
      roleLabel: 'Mọi vai trò (Admin, Operator, Viewer)',
      illu: '/frontend/public/illustrations/security-shield-2fa.svg',
      title: '6.1 Cài đặt › Tài khoản của tôi, Xác thực 2 lớp (2FA) & Giao diện Sáng/Tối',
      summary: 'Quản lý mật khẩu riêng, bật bảo mật 2FA OTP và tùy chỉnh chủ đề Sáng / Tối / Mật độ hiển thị theo thói quen làm việc của từng cá nhân.',
      controls: [
        'Đổi mật khẩu & Phiên cá nhân: cập nhật mật khẩu đăng nhập mạnh và đăng xuất từ xa các trình duyệt cũ của chính bạn.',
        'Xác thực 2 lớp (2FA TOTP): quét mã QR bằng Google Authenticator / Authy để bảo vệ tài khoản bằng mã 6 số đổi mỗi 30 giây.',
        'Tùy chỉnh Giao diện & Design System Studio: chọn nền Sáng (mặc định rõ nét ban ngày), Tối (dịu mắt trực đêm 24/7) hoặc Tự động theo hệ điều hành; chọn mật độ Thoáng / Gọn và kiểu Thanh bên.',
        'Bảng quy ước ngữ nghĩa màu sắc: tra cứu nhanh ý nghĩa đồng nhất của các màu Xanh dương (Thao tác chính), Xanh lá (Hoàn tất / Online), Vàng (Chờ / Cảnh báo), Đỏ (Nguy hiểm / Mất kết nối).'
      ],
      steps: [
        'Bước 1: Ngay lần đăng nhập đầu tiên, mở "6. Cài đặt › 1. Tài khoản của tôi" để đổi mật khẩu mặc định.',
        'Bước 2: Bấm bật "Xác thực 2 lớp (2FA)" và lưu lại mã dự phòng.',
        'Bước 3: Chọn chế độ giao diện Sáng / Tối và mật độ hiển thị phù hợp nhất với màn hình máy tính của bạn.'
      ],
      navTarget: 'profile',
      navOpts: {},
      navLabel: 'Mở Tài khoản & Giao diện',
      tourId: 'tour_overview',
      tourLabel: 'Tour Tổng quan & Cài đặt'
    },
    {
      id: 'ft_settings_admin',
      cat: 'settings',
      contextKeys: ['system', 'users', 'security'],
      badge: 'Menu 6.2 – 6.4 · Quản trị cấp cao',
      roleLabel: 'Chỉ Quản trị viên (Admin)',
      illu: '/frontend/public/illustrations/server-cloud.svg',
      title: '6.2 Hệ thống, MongoDB, GitHub Auto-OTA, Phân quyền 5 cấp & Bảo mật',
      summary: 'Vận hành hạ tầng máy chủ 24/7, tự động cập nhật phần mềm Server từ GitHub, phân quyền nhân sự theo địa bàn và kiểm soát an ninh tập trung.',
      controls: [
        'Tab 2 — Hệ thống, MongoDB & OTA (7 phân khu nhảy nhanh): Sức khỏe CPU/RAM Server · Tên miền & Cloudflare Tunnel · Bảo trì tự động · Sao lưu mã hóa AES-256-GCM · Tự cập nhật Server từ GitHub (server-stable) · Quản trị MongoDB 12 Collections · Kênh cảnh báo Email/Telegram/Webhook.',
        'Tab 3 — Người dùng & Phân quyền 5 cấp: 3 thẻ vai trò trực quan (Admin toàn quyền · Kỹ thuật vận hành Operator · Chỉ xem Viewer); khóa phạm vi tài khoản theo Vùng, Tỉnh, Xã/Phường, Trường hoặc từng Phân hiệu; chặn tự động mọi thao tác xóa vùng gây hở quyền.',
        'Tab 4 — Bảo mật & Phiên: bật bắt buộc 2FA, chế độ phê duyệt TV Box mới, khóa kết nối Agent Key, thu hồi phiên đăng nhập nghi vấn và xác minh chuỗi băm Audit Log.'
      ],
      steps: [
        'Bước 1: Kiểm tra trạng thái MongoDB, bật Sao lưu tự động và cấu hình Telegram/Email nhận cảnh báo tại Tab "2. Hệ thống, MongoDB & OTA".',
        'Bước 2: Tạo tài khoản cho kỹ thuật viên từng khu vực và bấm "Phạm vi" để gán đúng Vùng/Tỉnh phụ trách tại Tab "3. Người dùng & Phân quyền".',
        'Bước 3: Rà soát các phiên đăng nhập và chính sách an ninh tại Tab "4. Bảo mật & Phiên".'
      ],
      navTarget: 'remote',
      navOpts: {},
      navLabel: 'Mở Hệ thống, Phân quyền & Bảo mật',
      tourId: 'tour_regions',
      tourLabel: 'Tour Phân quyền Khu vực'
    },
    {
      id: 'ft_tvbox_apps',
      cat: 'tvbox',
      contextKeys: [],
      badge: 'Trên Android TV Box · Bản mới v3.2.0 / v3.3.3',
      roleLabel: 'Kỹ thuật lắp đặt & Nhà trường',
      illu: '/frontend/public/illustrations/tvbox-kiosk.svg',
      title: '7. Hướng dẫn Cài đặt trực tiếp trên TV Box chưa Root (5/5 Quyền Bắt buộc + Hệ điều hành TV)',
      summary: 'Toàn bộ TV Box đều chưa Root — cảnh báo ĐỎ khi thiếu quyền, hướng dẫn cầm Remote/Chuột cài trực tiếp từng mục trên máy và Khởi động lại cứng tự vào thẳng App 24/7.',
      controls: [
        'Cảnh báo ĐỎ toàn diện khi chưa bật Trợ năng: cả màn hình TV Box, trang Localhost (:8080 / :8686) và Web Tổng đều báo ĐỎ nổi bật cho tới khi Dịch vụ Trợ năng được gạt sang BẬT (ON) trực tiếp trên máy.',
        'Hướng dẫn bật trực tiếp trên TV Box chưa Root: (1) Dùng Remote/Chuột bấm từng mục trên cổng khởi động bắt buộc của màn hình App; (2) Vào Cài đặt TV › Tùy chọn thiết bị › Hỗ trợ tiếp cận / Trợ năng › Dịch vụ đã tải xuống › Bật App; (3) Từ Web Tổng có thể bấm Mở trang Trợ năng trên TV để Tivi nhảy sẵn tới đúng mục cho kỹ thuật tại chỗ gạt BẬT trên máy.',
        'Checklist 6 bước cài đặt không bỏ sót: (1) Bật Trợ năng TV Box · (2) Đặt làm Giao diện Hệ thống TV + cấp đủ quyền chạy nền 24/7 (Bỏ giới hạn Pin + Tự cập nhật APK + Thông báo) · (3) Quyền nguồn qua Trợ năng · (4) Gán Phân hiệu 4 cấp & Vị trí cổng · (5) Nạp Tài khoản trường · (6) Kiểm tra Đầu đọc thẻ USB / Máy Khuôn mặt - Vân tay LAN.',
        'Khởi động lại cứng & Vào thẳng App (0 giây chờ): khi mất điện có lại hoặc nhận lệnh Khởi động lại cứng từ xa, máy tắt/bật nguồn thật và tự mở thẳng màn hình Đón Trả (:8686) hoặc Trạm trực Chấm công (:8080).'
      ],
      steps: [
        'Bước 1: Cắm điện và dây mạng LAN cho TV Box → dùng Remote/Chuột trên TV Box bật trực tiếp đủ 5/5 mục quyền bắt buộc (Trợ năng, Giao diện Hệ thống TV, Pin 24/7, OTA & Thông báo).',
        'Bước 2: Điền đủ Tên đơn vị, Vị trí Box, Tài khoản & Mật khẩu (hoặc đọc Mã ghép 6 số hiển thị ở cuối màn hình để Admin nạp từ Web Tổng).',
        'Bước 3: Cắm đầu đọc thẻ USB (PM Quẹt thẻ) hoặc cắm chung mạng LAN với máy Khuôn mặt/Vân tay (PM Chấm công) — từ lần sau rút điện cắm lại hay khởi động lại từ xa máy đều tự vào thẳng màn hình trực 24/7.'
      ],
      navTarget: 'devices',
      navOpts: { devicesSubView: 'CONSOLE' },
      navLabel: 'Xem danh sách TV Box',
      tourId: 'tour_setup_box',
      tourLabel: 'Tour Lắp đặt TV Box mới'
    }
  ];

  // Map every contextKey to its primary Feature Guide entry for 1-click inline display
  const CONTEXT_TO_FEATURE_ID = {
    overview: 'ft_overview',
    devices: 'ft_devices_list',
    assign: 'ft_assign_setup_excel',
    zones: 'ft_units_zones',
    units: 'ft_units_tree_report',
    zoneReport: 'ft_units_tree_report',
    monitoring: 'ft_mon_geo',
    alerts: 'ft_alerts_diag',
    commands: 'ft_alerts_logs',
    events: 'ft_alerts_logs',
    profile: 'ft_settings_profile',
    system: 'ft_settings_admin',
    users: 'ft_settings_admin',
    security: 'ft_settings_admin'
  };

  // ==================== 3. COMPLETE v4.0.0 CONTEXTUAL GUIDES (14 CONTEXTS) ====================
  const V4_CONTEXT_GUIDES = {
    overview: {
      title: '1. Tổng quan vận hành',
      tips: [
        'Theo dõi Lộ trình 4 bước trên đầu trang: màu Xanh lá là Đã xong, màu Xanh dương là Bước cần làm ngay, màu Xám là Bước chờ.',
        'Nhấp vào 4 thẻ số liệu, dải Trợ lý tự khắc phục hoặc thẻ Vùng quản lý để mở thẳng danh sách Thiết bị, Giám sát hoặc Cảnh báo tương ứng.',
        'Bấm phím tắt Ctrl+K / ⌘K để tìm theo mã ID (001..5000), tên Trường, Phân hiệu, MAC hoặc IP LAN và mở Chi tiết Box chỉ trong 2 thao tác.'
      ],
      ctaLabel: 'Chạy Tour 6 menu chuẩn (60s)',
      ctaTour: 'tour_overview'
    },
    devices: {
      title: '2. Thiết bị & Không gian Chi tiết 4 tab',
      tips: [
        'Chuyển linh hoạt giữa 3 chế độ: Danh sách & Điều khiển (chia 2 cột), Bảng 5.000+ máy (lọc sâu) và Chờ gán phân hiệu.',
        'Mọi thao tác cho 1 TV Box nằm gọn trong 4 tab Chi tiết: 1. Điều khiển | 2. Giao diện gốc 1:1 | 3. Cấu hình & Cập nhật | 4. Lịch sử & Kỹ thuật.',
        'Tích chọn ô vuông ở cột trái hoặc trên bảng để hiện Thanh Điều khiển hàng loạt theo ngữ cảnh (tự ẩn khi bỏ chọn).'
      ],
      ctaLabel: 'Chạy Tour Thiết bị & Lệnh hàng loạt',
      ctaTour: 'tour_v4_workflow'
    },
    assign: {
      title: '2. Thiết bị › Chờ gán phân hiệu',
      tips: [
        'Hỗ trợ chọn 2 chiều: chọn Trường trước (kể cả Trường liên tỉnh) để xem đủ Phân hiệu, hoặc lọc theo Tỉnh › Phường/Xã.',
        'Tích nhiều TV Box cùng lúc để gán hàng loạt và tự sinh mã tên chuẩn theo phân hiệu.',
        'Cũng có thể tích chọn trực tiếp trong Danh sách Thiết bị rồi bấm "Gán Phân hiệu" trên Thanh Điều khiển hàng loạt.'
      ],
      ctaLabel: 'Chạy Tour Trường Đa Tỉnh/Xã',
      ctaTour: 'tour_multiprov'
    },
    units: {
      title: '3. Khu vực & Đơn vị › Cây đơn vị (2 trục)',
      tips: [
        'Trục "Theo Trường (Đa tỉnh/xã)" gom toàn bộ phân hiệu ở nhiều Tỉnh/Xã về đúng 1 nút Trường duy nhất, không bị trùng lặp.',
        'Trục "Theo Địa bàn (Tỉnh › Xã › PH)" hiển thị đúng các phân hiệu nằm tại từng xã cùng số liệu Box thực tế.',
        'Nhấp vào bất kỳ TV Box nào trong cây đơn vị để mở thẳng Không gian Chi tiết thiết bị 4 tab.'
      ],
      ctaLabel: 'Chạy Tour Trường Đa Tỉnh/Xã',
      ctaTour: 'tour_multiprov'
    },
    zones: {
      title: '3. Khu vực & Đơn vị › Vùng quản lý',
      tips: [
        'Vùng tự đặt tên (VD: Miền Bắc, Cụm Thanh Hóa 1), gồm nhiều Tỉnh trọn vẹn và/hoặc từng Xã/Phường riêng lẻ.',
        'Mỗi Tỉnh và mỗi Xã chỉ thuộc tối đa 1 Vùng; Xã/Phường được gán riêng luôn ưu tiên hơn Tỉnh chứa nó — số liệu không bao giờ bị nhân đôi.',
        'Giao Người phụ trách ngay trong Vùng và dùng 3 nút nhảy 1 chạm (Thiết bị · Sơ đồ LAN · Màn TV) trên từng dòng Phân hiệu.'
      ],
      ctaLabel: 'Chạy Tour Khu vực & Phân quyền',
      ctaTour: 'tour_regions'
    },
    zoneReport: {
      title: '3. Khu vực & Đơn vị › Báo cáo khu vực',
      tips: [
        'Bảng tổng hợp theo Vùng và từng Tỉnh trong Vùng: số trường, phân hiệu, TV Box bật/tổng, tỉ lệ trực tuyến, máy quét và cảnh báo chưa xử lý.',
        'Sắp xếp theo tỉ lệ trực tuyến thấp nhất để ưu tiên xử lý khu vực đang gặp sự cố.',
        'Bấm "Xuất Excel (CSV)" để gửi báo cáo định kỳ — dữ liệu luôn theo đúng phạm vi tài khoản của bạn.'
      ],
      ctaLabel: 'Chạy Tour Khu vực & Phân quyền',
      ctaTour: 'tour_regions'
    },
    monitoring: {
      title: '4. Giám sát hợp nhất (1 Bộ lọc chung cho 3 chế độ)',
      tips: [
        'Thanh bộ lọc chung phía trên (Vùng, Tỉnh, Xã, Trường, Phân hiệu, Phần mềm, Chip KPI trạng thái) tự giữ nguyên khi chuyển giữa Bản đồ, Sơ đồ LAN/Ma trận và TV Wall.',
        'Màn hình trực tiếp (TV Wall) mặc định TẮT luồng ngầm để tối ưu hiệu năng 5.000+ Box — chỉ bật theo yêu cầu (Chụp 1 ảnh hoặc Trực tiếp 90s).',
        'Trong Sơ đồ LAN / Cây kiến trúc Bezier có thể tải sơ đồ Vector (.svg) chất lượng cao phục vụ hồ sơ bàn giao.'
      ],
      ctaLabel: 'Chạy Tour Giám sát & Xử lý sự cố',
      ctaTour: 'tour_control_troubleshoot'
    },
    alerts: {
      title: '5. Cảnh báo & Lịch sử hoạt động',
      tips: [
        'Tab "Cảnh báo & Chẩn đoán" tự phát hiện 6 nhóm lỗi kèm nút Tự khắc phục 1 chạm và nút mở thẳng Chi tiết Box hoặc Sơ đồ LAN.',
        'Tab "Lịch sử lệnh & Hoạt động" lưu toàn bộ lệnh gửi từ Web Tổng; nhấp trực tiếp vào tên Box để mở Không gian Chi tiết của máy đó.',
        'Sau khi xử lý xong sự cố, bấm "Đã xử lý" để xác nhận và làm sạch hàng đợi cảnh báo.'
      ],
      ctaLabel: 'Chạy Tour Giám sát & Xử lý sự cố',
      ctaTour: 'tour_control_troubleshoot'
    },
    commands: {
      title: '5. Cảnh báo › Lịch sử lệnh & Hoạt động',
      tips: [
        'Tra cứu toàn bộ lệnh đã gửi qua WebSocket / Hàng đợi Offline kèm thời gian, người thực hiện và kết quả phản hồi từ Box.',
        'Nhấp trực tiếp vào tên TV Box ở bất kỳ dòng lệnh nào để mở ngay Không gian Chi tiết của Box đó.',
        'Muốn xem lịch sử riêng của 1 TV Box, mở Tab "4. Lịch sử & Kỹ thuật" trong Chi tiết thiết bị.'
      ],
      ctaLabel: 'Chạy Tour 6 menu chuẩn',
      ctaTour: 'tour_overview'
    },
    events: {
      title: '5. Cảnh báo › Nhật ký hệ thống & Kiểm toán',
      tips: [
        'Hợp nhất toàn bộ sự kiện thiết bị (kết nối, khởi động lại, cập nhật), cảnh báo máy chủ và nhật ký kiểm toán bảo mật của Admin tại một nơi duy nhất.',
        'Lọc nhanh 1 chạm theo mức độ (Sự cố & Lỗi, Cảnh báo, Hoạt động, Kiểm toán bảo mật) hoặc gõ từ khóa để tra cứu theo tên Box, IP, tài khoản.',
        'Bấm "Xuất nhật ký (.csv)" để tải bảng đối soát mở trực tiếp bằng Excel.'
      ],
      ctaLabel: 'Chạy Tour Giám sát & Xử lý sự cố',
      ctaTour: 'tour_control_troubleshoot'
    },
    profile: {
      title: '6. Cài đặt › Tài khoản của tôi & Giao diện',
      tips: [
        'Mọi vai trò (Admin, Operator, Viewer) đều có thể đổi mật khẩu cá nhân, bật Xác thực 2 lớp (2FA) và đăng xuất thiết bị khác tại đây.',
        'Chọn chế độ giao diện Sáng / Tối / Tự động theo máy và mật độ Thoáng / Gọn để làm việc thoải mái cả ban ngày lẫn phòng trực 24/7.',
        'Nhấp vào bảng màu quy ước trạng thái bước để nắm nhanh ý nghĩa màu sắc trên toàn hệ thống.'
      ],
      ctaLabel: 'Chạy Tour 6 menu chuẩn',
      ctaTour: 'tour_overview'
    },
    system: {
      title: '6. Cài đặt › Hệ thống, MongoDB & OTA (Quản trị viên)',
      tips: [
        'Dùng thanh nhảy nhanh 7 phân khu để quản lý Sức khỏe Server, Tên miền/Tunnel, Sao lưu AES-256-GCM, MongoDB 12 Collections, Email/Telegram và Tự cập nhật GitHub OTA.',
        'Các cài đặt mật khẩu cá nhân đã được tách gọn sang tab "Tài khoản của tôi" để tránh trùng lặp.',
        'Mọi thao tác nguy hiểm trên hệ thống đều có hộp thoại cảnh báo đỏ yêu cầu tích xác nhận rõ ràng.'
      ],
      ctaLabel: 'Chạy Tour 6 menu chuẩn',
      ctaTour: 'tour_overview'
    },
    users: {
      title: '6. Cài đặt › Người dùng & Phân quyền khu vực (Quản trị viên)',
      tips: [
        'Hệ thống có 3 vai trò đồng nhất từ giao diện tới API: Quản trị viên (Admin), Kỹ thuật vận hành (Operator) và Chỉ xem (Viewer).',
        'Bấm nút "Phạm vi" ở từng tài khoản để giao theo Vùng, Tỉnh, Xã/Phường, Trường hoặc từng Phân hiệu — tài khoản chỉ thấy đúng dữ liệu trong phạm vi được giao.',
        'Hệ thống tự chặn mọi thao tác (xóa Vùng, gỡ người phụ trách) có thể vô tình biến tài khoản thành Toàn quốc.'
      ],
      ctaLabel: 'Chạy Tour Khu vực & Phân quyền',
      ctaTour: 'tour_regions'
    },
    security: {
      title: '6. Cài đặt › Bảo mật & Phiên (Quản trị viên)',
      tips: [
        'Bật bắt buộc 2FA, duyệt TV Box mới, khóa mật khẩu mạnh và quản lý mã kết nối Agent Key.',
        'Thu hồi phiên đăng nhập nghi vấn từ xa và kiểm tra chuỗi băm Nhật ký kiểm toán (SHA-256).',
        'Toàn bộ mật khẩu trường và bản sao lưu tự động đều được mã hóa AES-256-GCM.'
      ],
      ctaLabel: 'Chạy Tour 6 menu chuẩn',
      ctaTour: 'tour_overview'
    }
  };

  // ==================== 4. 6 INTERACTIVE SPOTLIGHT TOURS ====================
  const V4_TOURS = {
    tour_overview: [
      {
        pillar: 'overview',
        target: '#cmisSidebar nav',
        title: 'Hệ thống 6 Menu phẳng chuẩn tác vụ',
        body: 'Toàn bộ nghiệp vụ được gom rõ vào 6 mục: 1. Tổng quan, 2. Thiết bị, 3. Khu vực & Đơn vị, 4. Giám sát, 5. Cảnh báo và 6. Cài đặt — không chồng chéo, tìm đúng chức năng trong 1 nhấp.'
      },
      {
        pillar: 'overview',
        target: '#cmisGlobalSearch',
        title: 'Tìm và mở bất kỳ TV Box nào trong <= 3 thao tác (Ctrl+K)',
        body: 'Gõ mã ID (001..5000), tên Trường, Phân hiệu, địa chỉ MAC hoặc IP LAN để nhảy thẳng vào Không gian Chi tiết 4 tab của chiếc Box đó.'
      },
      {
        pillar: 'devices',
        target: '#fleetConsoleSplitWrap',
        title: '2. Thiết bị — Mọi thao tác đơn máy & hàng loạt tại 1 chỗ',
        body: 'Cột trái chọn Box (có ô tích chọn nhiều để bật Thanh Điều khiển hàng loạt theo ngữ cảnh). Cột phải là Không gian Chi tiết 4 tab: Điều khiển, Localhost 1:1, Cấu hình & OTA, Lịch sử.'
      },
      {
        pillar: 'units',
        unitsSubView: 'zones',
        target: '#uxUnitsHeader',
        title: '3. Khu vực & Đơn vị — Vùng quản lý, Cây đơn vị, Báo cáo',
        body: 'Gom nhiều Tỉnh/Xã thành Vùng có người phụ trách, quản lý Trường đa Tỉnh trên Cây 2 trục và xem Báo cáo tỉ lệ trực tuyến theo từng khu vực.'
      },
      {
        pillar: 'monitoring',
        target: '#cmisMonFilterBar',
        title: '4. Giám sát — 1 Bộ lọc chung xuyên suốt 3 chế độ xem',
        body: 'Chọn Tỉnh/Xã/Trường/Phân hiệu/Phần mềm một lần trên thanh lọc chung rồi chuyển tự do giữa Bản đồ GPS, Sơ đồ LAN & Ma trận và TV Wall mà không bị mất bộ lọc.'
      },
      {
        pillar: 'alerts',
        target: '#uxAlertsHeader',
        title: '5. Cảnh báo & 6. Cài đặt phân quyền đồng nhất',
        body: 'Cảnh báo liên kết thẳng tới Chi tiết Box và Lịch sử lệnh. Mục 6. Cài đặt tự phân quyền 4 tab: ai cũng đổi được mật khẩu & Theme Sáng/Tối ở Tài khoản của tôi; quản trị hệ thống dành riêng cho Admin.'
      }
    ],
    tour_v4_workflow: [
      {
        pillar: 'devices',
        devicesSubView: 'CONSOLE',
        target: '#btnFleetSubModeConsole',
        title: 'Bước 1: Chuyển nhanh 3 chế độ danh sách Thiết bị',
        body: 'Dùng "Danh sách & Điều khiển" cho thao tác thường ngày, "Bảng 5.000+ máy" khi lọc quy mô lớn và "Chờ gán phân hiệu" cho các Box mới cắm mạng.'
      },
      {
        pillar: 'devices',
        devicesSubView: 'CONSOLE',
        target: '#cmisDevDetailTabs',
        title: 'Bước 2: Không gian Chi tiết 4 tab cho từng TV Box',
        body: 'Tab 1 (Điều khiển nhanh & Màn hình theo yêu cầu), Tab 2 (Giao diện gốc Localhost 1:1), Tab 3 (4 Tiêu chí sẵn sàng + Tài khoản + Cập nhật APK OTA), Tab 4 (Thông số & Lịch sử lệnh riêng Box).'
      },
      {
        pillar: 'devices',
        devicesSubView: 'CONSOLE',
        target: '#uxListSelRow',
        title: 'Bước 3: Tích chọn nhiều Box để mở Thanh Điều khiển hàng loạt',
        body: 'Chỉ cần tích từ 1 TV Box trở lên, Thanh Điều khiển hàng loạt sẽ tự hiện ghim trên đầu để Bật trực, Dò LAN, Đẩy bù, Cập nhật OTA, Gán Phân hiệu hoặc Khởi động lại đồng loạt.'
      },
      {
        pillar: 'devices',
        devicesSubView: 'CONSOLE',
        target: '#detBoxStepWizardMount',
        title: 'Bước 4: Đọc màu 3 bước vận hành của từng Box',
        body: 'Màu Xanh lá = Đã xong · Màu Xanh dương = Bước cần làm ngay (bấm nút xanh bên phải) · Màu Xám = Bước tiếp theo. Khi đủ 3/3 bước, dải sẽ tự thu gọn thành 1 dòng xanh gọn gàng.'
      }
    ],
    tour_multiprov: [
      {
        pillar: 'units',
        unitsSubView: 'tree',
        target: '[data-ut-axis="ORG"]',
        title: 'Bước 1: Chọn trục "Theo Trường (Đa tỉnh/xã)"',
        body: 'Trường là đơn vị chủ quản độc lập, không bị khóa vào 1 Xã duy nhất. Mọi phân hiệu ở Hà Nội, Thanh Hóa hay TP.HCM đều nằm dưới 1 nút Trường thống nhất.'
      },
      {
        pillar: 'units',
        unitsSubView: 'tree',
        target: '.unit-explorer-split',
        title: 'Bước 2: Tạo Trường & Khai báo nhiều Phân hiệu liên tỉnh',
        body: 'Bấm "+ Tạo Trường & Phân hiệu" và nhập mỗi dòng 1 phân hiệu theo mẫu: "Tên Phân hiệu | Tỉnh/Thành | Phường/Xã". Hệ thống tự tạo đủ danh mục Tỉnh/Xã tương ứng.'
      },
      {
        pillar: 'units',
        unitsSubView: 'tree',
        target: '[data-ut-axis="GEO"]',
        title: 'Bước 3: Đối chiếu theo Địa bàn hành chính (Tỉnh › Xã › PH)',
        body: 'Mỗi Xã chỉ liệt kê đúng các Phân hiệu đóng trên địa bàn xã đó kèm số Box thực tế, có nút mở toàn Trường 1 chạm.'
      },
      {
        pillar: 'devices',
        devicesSubView: 'ASSIGN',
        target: '#main-tab-assign',
        title: 'Bước 4: Gán Box vào Phân hiệu ngay trong mục Thiết bị',
        body: 'Mở tab con "Chờ gán phân hiệu" trong 2. Thiết bị (hoặc tích nhiều Box rồi bấm "Gán Phân hiệu") để gán nhanh hàng loạt theo Trường hoặc Địa bàn.'
      }
    ],
    tour_setup_box: [
      {
        pillar: 'overview',
        target: '#cmisQuickStartBanner',
        title: 'Bước 1: Theo dõi Lộ trình 4 bước trên Tổng quan',
        body: 'Bảng 4 bước tự đánh dấu xanh những bước hệ thống đã hoàn tất và tô xanh dương đúng bước tiếp theo bạn cần bấm.'
      },
      {
        pillar: 'overview',
        target: '#btnOpenPairModal',
        title: 'Bước 2: Setup trọn gói TV Box (+ Setup Box)',
        body: 'Nhập Mã 6 số trên TV hoặc tạo trước theo địa chỉ MAC dưới đáy máy, điền đủ 4 cấp Đơn vị, Vị trí lắp đặt, Hệ thống và Tài khoản trường.'
      },
      {
        pillar: 'devices',
        devicesSubView: 'CONSOLE',
        target: '#cmisDevDetailTabs',
        title: 'Bước 3: Cài trực tiếp quyền bắt buộc trên TV Box chưa Root',
        body: 'Toàn bộ TV Box đều chưa Root: dùng Remote/Chuột bật trực tiếp từng mục bắt buộc ngay trên màn hình TV Box (Trợ năng, Giao diện Hệ thống TV, Bỏ giới hạn Pin & OTA) để mở khóa đăng nhập và tự vào thẳng App.'
      },
      {
        pillar: 'overview',
        target: '#main-tab-overview',
        title: 'Bước 4: Cắm điện tại trường là tự vào thẳng App 24/7',
        body: 'Ngay khi TV Box tại trường có điện và mạng, máy tự mở thẳng màn hình Đón Trả / Chấm công và chuyển trạng thái Xanh trực tuyến trên bảng Tổng quan.'
      }
    ],
    tour_control_troubleshoot: [
      {
        pillar: 'monitoring',
        monitoringView: 'geo',
        target: '#cmisMonFilterBar',
        title: 'Bước 1: Lọc phạm vi một lần trên Thanh lọc chung Giám sát',
        body: 'Chọn Vùng, Tỉnh, Xã, Trường, Phân hiệu hoặc chip KPI "Có cảnh báo / Đang tắt" để khoanh vùng nhanh giữa hàng nghìn TV Box.'
      },
      {
        pillar: 'monitoring',
        monitoringView: 'lan',
        target: '#uxMonLanSubWrap',
        title: 'Bước 2: Xem Sơ đồ dây LAN, Ma trận 5.000+ Box & Xuất .SVG',
        body: 'Kiểm tra trực quan từng đầu đọc USB, máy Khuôn mặt Hikvision và máy Vân tay FK; nhấp vào bất kỳ máy nào sẽ mở thẳng Chi tiết 4 tab.'
      },
      {
        pillar: 'monitoring',
        monitoringView: 'wall',
        target: '#main-tab-wall',
        title: 'Bước 3: Màn hình trực tiếp (TV Wall) theo yêu cầu — 0 tải nền',
        body: 'Chụp nhanh 1 ảnh cho cả trang hoặc bật trực tiếp tối đa 12 máy trong 90 giây (tự tắt khi chuyển mục khác để tiết kiệm băng thông).'
      },
      {
        pillar: 'alerts',
        alertsSubTab: 'diagnostics',
        target: '#uxAlertsHeader',
        title: 'Bước 4: Chẩn đoán sự cố & Tự khắc phục từ Cảnh báo',
        body: 'Vào 5. Cảnh báo để bấm Tự khắc phục 1 chạm, bấm mở thẳng máy bị lỗi hoặc chuyển sang "Lịch sử lệnh & Hoạt động" để đối soát.'
      }
    ],
    tour_regions: [
      {
        pillar: 'units',
        unitsSubView: 'zones',
        target: '#uxZonesPane',
        title: 'Bước 1: Vùng quản lý — danh sách bên trái, chi tiết bên phải',
        body: 'Mỗi Vùng hiển thị phạm vi địa bàn, số phân hiệu, thanh tỉ lệ trực tuyến và người phụ trách. Mục "Chưa thuộc Vùng nào" gom các địa bàn cần gán.'
      },
      {
        pillar: 'units',
        unitsSubView: 'zones',
        target: '#btnRgCreate, #btnRgCreateFirst, #btnUxUnitsNewZone',
        title: 'Bước 2: Tạo Vùng từ Tỉnh trọn vẹn hoặc từng Xã/Phường',
        body: 'Đặt tên, chọn màu nhận diện, tick Tỉnh và/hoặc Xã. Địa bàn đã thuộc Vùng khác bị khóa, và ô "Xem trước" cho biết số phân hiệu / TV Box sẽ thuộc Vùng trước khi lưu.'
      },
      {
        pillar: 'settings',
        settingsSubTab: 'users',
        target: '#main-tab-users',
        title: 'Bước 3: Giao phạm vi cho tài khoản theo 5 cấp',
        body: 'Bấm "Phạm vi" ở từng tài khoản để giao theo Vùng, Tỉnh, Xã/Phường, Trường hoặc Phân hiệu. Tài khoản chỉ thấy và điều khiển đúng phần được giao — kiểm soát đồng nhất từ giao diện tới API.'
      },
      {
        pillar: 'units',
        unitsSubView: 'report',
        target: '#uxZoneReportPane',
        title: 'Bước 4: Báo cáo khu vực & Xuất Excel',
        body: 'So sánh tỉ lệ trực tuyến, máy quét và cảnh báo giữa các Vùng / Tỉnh, sắp xếp khu vực yếu nhất lên đầu và xuất CSV mở bằng Excel.'
      }
    ]
  };

  // ==================== 5. CATEGORIZED PLAYBOOKS (11 CHUYÊN ĐỀ THỰC CHIẾN) ====================
  const PLAYBOOK_CATS = [
    { id: 'ALL', label: 'Tất cả' },
    { id: 'setup', label: 'Lắp đặt mới' },
    { id: 'v4ux', label: '6 Menu v4.0.0' },
    { id: 'ops', label: 'Vận hành & Sự cố' },
    { id: 'sec', label: 'Bảo mật & Giao diện' }
  ];

  const V4_PLAYBOOKS = [
    {
      id: 'pb_v4_architecture',
      cat: 'v4ux',
      tag: 'Mới · Chuẩn 6 Menu',
      keywords: '6 menu v4.0.0 chi tiet thiet bi 4 tab dieu khien hang loat ngu canh bo loc chung giam sat quay lui legacy',
      title: '0. Cách sử dụng 6 Menu mới, Chi tiết 4 Tab & Điều khiển hàng loạt theo ngữ cảnh',
      html:
        '<ol>' +
          '<li><b>6 Menu phẳng cố định:</b> <code>1. Tổng quan</code> → <code>2. Thiết bị</code> → <code>3. Khu vực &amp; Đơn vị</code> → <code>4. Giám sát</code> → <code>5. Cảnh báo</code> → <code>6. Cài đặt</code>. Không còn các tab phụ trùng lặp.</li>' +
          '<li><b>1 Không gian Chi tiết thiết bị 4 tab:</b> Chọn Box ở bất kỳ đâu cũng mở chung 4 tab: <b>1. Điều khiển</b> (sơ đồ 3 chặng + màn hình theo yêu cầu) · <b>2. Giao diện gốc 1:1</b> (<code>/box/001/</code>) · <b>3. Cấu hình &amp; Cập nhật</b> (4 tiêu chí sẵn sàng + sửa tài khoản giữ mật khẩu cũ + APK OTA) · <b>4. Lịch sử &amp; Kỹ thuật</b>.</li>' +
          '<li><b>Điều khiển hàng loạt theo ngữ cảnh:</b> Vào <b>2. Thiết bị</b>, tích chọn từ 1 Box trở lên ở cột trái hoặc Bảng 5.000+ máy → <b>Thanh Điều khiển hàng loạt</b> tự ghim phía trên. Bỏ chọn là tự ẩn gọn.</li>' +
          '<li><b>Giám sát 1 bộ lọc chung:</b> Trong <b>4. Giám sát</b>, chọn Vùng/Tỉnh/Xã/Trường/Phân hiệu/Trạng thái 1 lần rồi chuyển tự do giữa Bản đồ GPS, Sơ đồ LAN/Ma trận và TV Wall mà không cần lọc lại.</li>' +
        '</ol>',
      actionLbl: 'Chạy Tour 6 menu mới',
      actionFn: function () { closeGuideModal(); startV4Tour('tour_v4_workflow'); }
    },
    {
      id: 'pb_accessibility_1step',
      cat: 'setup',
      tag: 'Bắt buộc · Toàn quyền & Trợ năng',
      keywords: 'bat tro nang 1 buoc toan quyen accessibility khong can root bat buoc remote tv vao thang app',
      title: '1. Cài đặt Quyền bắt buộc trực tiếp trên TV Box chưa Root (Trợ năng & Hệ điều hành TV)',
      html:
        '<ol>' +
          '<li><b>Thao tác trực tiếp trên máy TV Box (bắt buộc vì máy chưa Root):</b> Khi mở App, màn chắn bắt buộc yêu cầu dùng Remote/Chuột bật lần lượt đủ <b>1. Trợ năng TV Box</b>, <b>2. Đặt làm Giao diện Hệ thống TV (vào thẳng App khi bật nguồn)</b>, <b>Bỏ giới hạn Pin 24/7</b>, <b>Tự cập nhật OTA</b> và <b>Thông báo</b>. Phải bật đủ 100% trên máy thì mới mở trang Đăng nhập.</li>' +
          '<li><b>Hỗ trợ mở sẵn trang cài đặt từ Web Tổng:</b> Mở Box trong <b>2. Thiết bị → Tab 3. Cấu hình &amp; Cập nhật</b> → bấm <b>1. Mở Cài đặt Trợ năng trên TV</b> hoặc <b>2. Mở chọn Hệ điều hành trên TV</b> để Tivi nhảy tới đúng mục cho kỹ thuật viên tại trường gạt BẬT trên máy.</li>' +
        '</ol>',
      actionLbl: 'Mở mục 2. Thiết bị',
      actionFn: function () { closeGuideModal(); UX.navigate('devices'); }
    },
    {
      id: 'pb_zero_touch',
      cat: 'setup',
      tag: 'Lắp mới 4 bước',
      keywords: 'xuat kho lap dat moi quy trinh 4 buoc day du thong tin cam dien dung luon setup box',
      title: '2. Quy trình chuẩn 4 bước khi cài đặt mới 1 TV Box (Đủ 100% thông tin)',
      html:
        '<ol>' +
          '<li><b>Bước 1 — Tạo Trường &amp; Phân hiệu:</b> Vào <b>3. Khu vực &amp; Đơn vị</b> tạo Trường (hỗ trợ nhiều phân hiệu khác Tỉnh/Xã).</li>' +
          '<li><b>Bước 2 — Cắm mạng &amp; Bật Toàn quyền + Trợ năng TV:</b> Cắm điện, mạng LAN/Wi-Fi và bấm OK hoàn tất cổng Toàn quyền &amp; Trợ năng trên TV Box (hoặc chạy bộ mở khóa Device Owner 10 giây khi xuất kho).</li>' +
          '<li><b>Bước 3 — Setup đầy đủ thông tin:</b> Bấm <b>+ Setup Box</b> trên thanh đỉnh, điền đủ 4 cấp đơn vị, tên Box, vị trí lắp đặt, hệ thống (Đón Trả / Điểm Danh / PALUZZ), tài khoản &amp; mật khẩu trường.</li>' +
          '<li><b>Bước 4 — Vận hành &amp; Khởi động lại vào thẳng App:</b> Cắm đầu đọc thẻ USB hoặc nối LAN máy Khuôn mặt/Vân tay; từ lúc này mất điện có lại hay khởi động lại từ xa máy đều tự vào thẳng màn hình làm việc 24/7.</li>' +
        '</ol>',
      actionLbl: 'Mở + Setup Box ngay',
      actionFn: function () { closeGuideModal(); if (core && core.canUserMinRole('operator')) core.openQuickSetupModal({ addNew: true }); }
    },
    {
      id: 'pb_device_owner',
      cat: 'setup',
      tag: 'Thay Root 100%',
      keywords: 'root device owner mo khoa 1 lan vinh vien cap nhat ngam khong hoi hop thoai tat bat nguon khoi dong lai cung',
      title: '3. Lưu ý vận hành TV Box chưa Root (Cài trực tiếp trên máy, không dùng nút cài 1 chạm)',
      html:
        '<p>Toàn bộ TV Box triển khai thực tế đều là <b>máy nguyên bản chưa Root</b> để đảm bảo ổn định Wi-Fi/LAN và không lỗi treo logo:</p>' +
        '<ul>' +
          '<li>Không sử dụng cơ chế Root hay nút cài tự động 1 chạm — kỹ thuật viên thực hiện bật đủ 5/5 quyền bắt buộc <b>trực tiếp trên máy TV Box</b> bằng Remote hoặc Chuột trong lần lắp đặt đầu tiên.</li>' +
          '<li>Sau khi đã gạt BẬT <b>Trợ năng</b> và chọn App làm <b>Ứng dụng Màn hình chính mặc định (Giao diện Hệ thống TV)</b> trên máy, TV Box sẽ giữ cấu hình bền vững: tự vào thẳng App mỗi khi mất điện có lại và hỗ trợ điều khiển / cập nhật từ xa 24/7.</li>' +
        '</ul>'
    },
    {
      id: 'pb_multi_prov',
      cat: 'v4ux',
      tag: 'Đa Tỉnh / Đa Xã',
      keywords: 'truong nhieu phan hieu tinh khac nhau xa khac nhau lien tinh da xa cay don vi 2 truc org geo',
      title: '4. Quản lý 1 Trường có nhiều Phân hiệu ở nhiều Tỉnh/Thành hoặc Phường/Xã',
      html:
        '<ul>' +
          '<li>Vào <b>3. Khu vực &amp; Đơn vị → Cây đơn vị</b> → bấm <b>+ Tạo Trường &amp; Phân hiệu</b>. Có thể để trống xã trụ sở và nhập nhiều phân hiệu theo mẫu: <code>Cơ sở Cầu Giấy | Hà Nội | Phường Cầu Giấy</code>, mỗi cơ sở một dòng.</li>' +
          '<li><b>Trục Theo Trường:</b> Gom toàn bộ cơ sở liên tỉnh về đúng 1 nút Trường để theo dõi tổng và phát lệnh toàn trường.</li>' +
          '<li><b>Trục Theo Địa bàn:</b> Mỗi Xã chỉ hiển thị đúng phân hiệu đóng tại Xã đó — không nhân bản nút Trường, không lệch số liệu.</li>' +
        '</ul>',
      actionLbl: 'Mở Cây đơn vị 4 cấp',
      actionFn: function () { closeGuideModal(); UX.navigate('unitsTree'); }
    },
    {
      id: 'pb_two_apps',
      cat: 'ops',
      tag: '2 Phần mềm & 3 Máy',
      keywords: 'phan biet 2 phan mem quet the usb cham cong khuon mat hikvision van tay fk 8686 8080',
      title: '5. Phân biệt 2 Phần mềm TV Box & 3 Loại máy quét đầu cuối',
      html:
        '<ul>' +
          '<li><b>PM Quẹt thẻ (CardReader · cổng <code>:8686</code> · nhãn Xanh dương sáng):</b> Dành cho TV Box cắm trực tiếp 1–10 <b>Đầu đọc thẻ từ/RFID USB</b> tại cổng trường (Đón Trả / Điểm Danh / PALUZZ Web), hỗ trợ quẹt thẻ Ngoại tuyến tự đẩy bù.</li>' +
          '<li><b>PM Chấm công (Paluzz · cổng <code>:8080</code> · nhãn Xanh lam đậm):</b> Dành cho TV Box làm cầu nối LAN 24/7 đọc dữ liệu từ <b>Máy Khuôn mặt Hikvision (cổng 80/443)</b> và <b>Máy Vân tay FKAttend (cổng 5005)</b>.</li>' +
        '</ul>'
    },
    {
      id: 'pb_bulk_excel',
      cat: 'setup',
      tag: 'Hàng trăm Box / 10s',
      keywords: 'nhap excel csv hang loat mac gop truong da tinh truoc khi cam dien',
      title: '6. Nhập bảng Excel / CSV cài sẵn hàng trăm TV Box trước khi gửi trường',
      html:
        '<ul>' +
          '<li>Dán trực tiếp các cột từ Excel (<code>MAC / Mã Box</code>, <code>Tỉnh</code>, <code>Xã</code>, <code>Tên Trường</code>, <code>Phân hiệu</code>, <code>Tên Box</code>, <code>Vị trí</code>, <code>Hệ thống</code>, <code>Tài khoản</code>, <code>Mật khẩu</code>).</li>' +
          '<li>Các dòng cùng Tên Trường nhưng khác Tỉnh/Xã được tự động gom chung vào 1 Trường chủ quản.</li>' +
          '<li>Luôn bấm <b>Kiểm tra thử</b> trước khi Áp dụng để rà soát lỗi chính tả tên Xã/Tỉnh.</li>' +
        '</ul>',
      actionLbl: 'Mở Nhập Excel / CSV',
      actionFn: function () { closeGuideModal(); if (core && core.canUserMinRole('operator') && core.openBulkExcelSetupModal) core.openBulkExcelSetupModal(); }
    },
    {
      id: 'pb_localhost_ondemand',
      cat: 'ops',
      tag: 'Tối ưu 5.000+ Box',
      keywords: 'localhost 1:1 /box/001 man hinh truc tiep theo yeu cau 90s 12 luong tiet kiem tai server tv wall',
      title: '7. Localhost 1:1 từng máy & Màn hình trực tiếp theo yêu cầu (0 tải nền)',
      html:
        '<ul>' +
          '<li>Mở <b>2. Thiết bị → Tab 2. Giao diện gốc 1:1</b> để truy cập đường hầm riêng của đúng chiếc Box đó (<code>/box/001/</code>), loại bỏ hoàn toàn nhầm lẫn đồng bộ nhân sự giữa các trường.</li>' +
          '<li>Màn hình trực tiếp (cả trong Chi tiết Box lẫn <b>4. Giám sát → TV Wall</b>) mặc định TẮT (0 luồng nền) để máy chủ vận hành mượt 5.000+ Box; chỉ bấm <b>Chụp 1 ảnh</b> hoặc <b>Mở trực tiếp (90s)</b> khi cần xem.</li>' +
        '</ul>',
      actionLbl: 'Mở mục 4. Giám sát',
      actionFn: function () { closeGuideModal(); UX.navigate('monitoring'); }
    },
    {
      id: 'pb_troubleshoot',
      cat: 'ops',
      tag: 'Xử lý sự cố nhanh',
      keywords: 'mat tin hieu offline day bu the luu tam treo do quet lan khoi dong lai canh bao',
      title: '8. Xử lý nhanh 4 tình huống sự cố thường gặp tại trường học',
      html:
        '<ul>' +
          '<li><b>Box mất tín hiệu (Đỏ):</b> Vẫn có thể chỉnh cấu hình ở <b>Tab 3. Cấu hình &amp; Cập nhật</b> — lệnh sẽ xếp hàng đợi Offline và tự nạp xuống ngay khi trường có điện/mạng lại.</li>' +
          '<li><b>Tồn thẻ / lượt chấm lưu tạm:</b> Dùng nút <b>Đẩy bù dữ liệu</b> (đơn lẻ hoặc trên Thanh Điều khiển hàng loạt) để xả hàng đợi lên Cloud.</li>' +
          '<li><b>Máy khuôn mặt / vân tay rớt mạng LAN:</b> Bấm <b>Dò LAN / Kết nối lại máy quét</b>; quá trình dò có nút dừng tức thì, không gây đơ ứng dụng.</li>' +
          '<li><b>Làm mới phần cứng từ xa:</b> Bấm <b>Mở lại nhanh phần mềm (3s)</b> hoặc <b>Khởi động lại cứng &amp; Vào thẳng App</b> (45–60 giây, có hộp thoại xác nhận đỏ; khi máy bật lên sẽ tự vào thẳng màn hình làm việc).</li>' +
        '</ul>',
      actionLbl: 'Mở mục 5. Cảnh báo',
      actionFn: function () { closeGuideModal(); UX.navigate('alerts'); }
    },
    {
      id: 'pb_security_shortcuts',
      cat: 'sec',
      tag: 'RBAC, Theme & Phím tắt',
      keywords: 'bao mat 2fa otp phan quyen ktv theo tinh theme sang toi mau sac phim tat ctrl k cmd k esc',
      title: '9. Phân quyền 3 vai trò, Quy ước màu & Theme Sáng/Tối và Phím tắt nhanh',
      html:
        '<ul>' +
          '<li><b>Phân quyền đồng nhất:</b> <b>Admin</b> (toàn quyền, hỗ trợ Admin chính &amp; Admin phụ) · <b>Operator</b> (điều khiển &amp; cài đặt trong phạm vi địa bàn được giao) · <b>Viewer</b> (chỉ xem toàn bộ trạng thái, sơ đồ, cảnh báo, lịch sử — không thể thay đổi).</li>' +
          '<li><b>Quy ước màu sắc trạng thái bước:</b> Xanh lá dịu = <b>Đã xong</b> · Xanh dương chủ đạo = <b>Bước cần làm ngay / Thao tác chính</b> · Xám trung tính = <b>Bước chờ sau</b> · Đỏ cảnh báo = <b>Lỗi mất kết nối / Thao tác nguy hiểm</b>.</li>' +
          '<li><b>Giao diện Sáng / Tối / Tự động:</b> Đổi nhanh bằng nút <b>Nền: Sáng / Nền: Tối</b> trên thanh đỉnh hoặc chọn chi tiết trong <b>6. Cài đặt → Tài khoản của tôi</b>.</li>' +
          '<li><b>Phím tắt bàn phím:</b> <code>Ctrl+K / ⌘K</code> Tìm toàn cục · <code>/</code> Tìm tại trang · <code>?</code> hoặc <code>F1</code> Mở Hướng dẫn · <code>← / →</code> Chuyển bước Tour · <code>Esc</code> Đóng hộp thoại.</li>' +
        '</ul>',
      actionLbl: 'Mở 6. Cài đặt › Tài khoản & Giao diện',
      actionFn: function () { closeGuideModal(); UX.navigate('profile'); }
    },
    {
      id: 'pb_regions',
      cat: 'v4ux',
      tag: 'Khu vực · Phân quyền 5 cấp',
      keywords: 'vung cum khu vuc mien bac phan quyen pham vi nguoi phu trach bao cao khu vuc xa phuong truong phan hieu',
      title: '10. Phân chia khu vực: Vùng quản lý, Người phụ trách & Phạm vi tài khoản',
      html:
        '<ol>' +
          '<li><b>Tạo Vùng:</b> Vào <b>3. Khu vực &amp; Đơn vị → Vùng quản lý</b> → <b>+ Tạo vùng</b>. Chọn Tỉnh trọn vẹn và/hoặc từng Xã/Phường (VD: <code>Cụm Thanh Hóa 1</code> = 12 xã phía Bắc tỉnh).</li>' +
          '<li><b>Quy tắc chống chồng chéo:</b> mỗi Tỉnh / mỗi Xã chỉ thuộc 1 Vùng; Xã được gán riêng luôn ưu tiên hơn Tỉnh chứa nó; phân hiệu thuộc Vùng theo đúng Xã đặt phân hiệu.</li>' +
          '<li><b>Giao người phụ trách:</b> chọn tài khoản Kỹ thuật vận hành / Chỉ xem ngay trong hộp thoại Vùng, hoặc bấm <b>Phạm vi</b> tại <b>6. Cài đặt → Người dùng</b> để giao chi tiết theo Vùng, Tỉnh, Xã, Trường hoặc Phân hiệu.</li>' +
          '<li><b>An toàn phân quyền:</b> hệ thống tự chặn xóa Vùng / gỡ người phụ trách nếu việc đó khiến tài khoản vô tình thành Toàn quốc.</li>' +
          '<li><b>Lọc &amp; Báo cáo:</b> bộ lọc Vùng có sẵn ở Thiết bị, Bảng 5.000+ máy và Giám sát; <b>Báo cáo khu vực</b> xuất được Excel (CSV).</li>' +
        '</ol>',
      actionLbl: 'Mở Vùng quản lý',
      actionFn: function () { closeGuideModal(); UX.navigate('zones'); }
    }
  ];

  const DEPLOY_CHECKLIST_ITEMS = [
    { id: 'ck_units', label: '1. Đã tạo Trường và đủ các Phân hiệu trong mục 3. Khu vực & Đơn vị' },
    { id: 'ck_unlock', label: '2. Đã bật đủ Toàn quyền & Trợ năng trên TV Box (hoặc nạp Device Owner 10 giây khi xuất kho)' },
    { id: 'ck_setup', label: '3. Đã điền đủ 4 cấp Đơn vị, Vị trí, Hệ thống và Tài khoản trường cho TV Box' },
    { id: 'ck_scanner', label: '4. Đã kiểm tra đầu đọc USB / máy Khuôn mặt / Vân tay báo Xanh và thử Khởi động lại vào thẳng App' },
    { id: 'ck_2fa', label: '5. Đã đổi mật khẩu mặc định và bật Xác thực 2 lớp (2FA) trong 6. Cài đặt' }
  ];

  // ==================== 6. GUIDE MODAL 4-TAB ASSISTANT, INLINE FEATURE BAR & TOUR ENGINE ====================
  let activeGuideTab = 'now'; // 'now' | 'features' | 'tours' | 'playbooks'
  let activeGuideCat = 'ALL';
  let activeFeatureCat = 'ALL';
  let highlightedFeatureId = '';
  let activeV4Tour = null;
  let activeSpotlightEl = null;
  let guideSearchTimer = null;
  let featureSearchTimer = null;

  function esc(s) {
    if (core && typeof core.escHtml === 'function') return core.escHtml(s);
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function isUserLoggedIn() {
    const appEl = document.getElementById('appView');
    if (appEl && !appEl.hidden) return true;
    return Boolean(core && core.state && core.state.currentUser && core.state.currentUser.username);
  }

  function loadCompletedTours() {
    try { return JSON.parse(localStorage.getItem(COMPLETED_TOURS_KEY) || '{}') || {}; }
    catch (_) { return {}; }
  }
  function markTourCompleted(tourId) {
    const cur = loadCompletedTours();
    cur[tourId] = Date.now();
    try { localStorage.setItem(COMPLETED_TOURS_KEY, JSON.stringify(cur)); } catch (_) {}
  }

  function loadChecklistState() {
    try {
      return JSON.parse(localStorage.getItem(CHECKLIST_KEY) || '{}') || {};
    } catch (_) {
      return {};
    }
  }
  function saveChecklistState(obj) {
    try { localStorage.setItem(CHECKLIST_KEY, JSON.stringify(obj || {})); } catch (_) {}
  }

  function isInlineGuideExpanded() {
    try { return localStorage.getItem(INLINE_GUIDE_EXPANDED_KEY) === '1'; }
    catch (_) { return false; }
  }
  function setInlineGuideExpanded(open) {
    try { localStorage.setItem(INLINE_GUIDE_EXPANDED_KEY, open ? '1' : '0'); }
    catch (_) {}
  }

  function resolveCurrentContextKey() {
    if (UX.activePillar === 'devices') {
      return UX.devicesSubView === 'ASSIGN' ? 'assign' : 'devices';
    }
    if (UX.activePillar === 'monitoring') return 'monitoring';
    if (UX.activePillar === 'alerts') {
      return UX.alertsSubTab === 'commands' ? 'commands' : (UX.alertsSubTab === 'events' ? 'events' : 'alerts');
    }
    if (UX.activePillar === 'settings') {
      return UX.settingsSubTab || 'profile';
    }
    if (UX.activePillar === 'units') {
      return UX.unitsSubView === 'zones' ? 'zones' : (UX.unitsSubView === 'report' ? 'zoneReport' : 'units');
    }
    return UX.activePillar || 'overview';
  }

  function resolveCurrentFeatureEntry() {
    if (UX.activePillar === 'monitoring') {
      if (UX.monitoringView === 'lan') return V4_FEATURE_GUIDES.find(function (f) { return f.id === 'ft_mon_lan'; });
      if (UX.monitoringView === 'wall') return V4_FEATURE_GUIDES.find(function (f) { return f.id === 'ft_mon_wall'; });
      return V4_FEATURE_GUIDES.find(function (f) { return f.id === 'ft_mon_geo'; });
    }
    const ctxKey = resolveCurrentContextKey();
    const fid = CONTEXT_TO_FEATURE_ID[ctxKey] || 'ft_overview';
    return V4_FEATURE_GUIDES.find(function (f) { return f.id === fid; }) || V4_FEATURE_GUIDES[0];
  }

  function buildLiveSystemSmartHint() {
    if (!core || !core.state.overview) return '';
    const ov = core.state.overview;
    const devs = ov.devices || [];
    const noA11y = devs.filter(function (d) { return !d.accessibilityEnabled; }).length;
    const unassigned = devs.filter(function (d) { return !d.branchId; }).length;
    const offline = devs.filter(function (d) { return !d.online; }).length;
    const parts = [];
    if (noA11y > 0) parts.push(noA11y + ' Box chưa bật Trợ năng TV');
    if (unassigned > 0) parts.push(unassigned + ' Box chưa gán phân hiệu');
    if (offline > 0) parts.push(offline + ' Box đang mất tín hiệu');
    if (!parts.length) {
      return devs.length > 0
        ? 'Trạng thái hiện tại: toàn bộ ' + core.fmtNumVi(devs.length) + ' TV Box đang sẵn sàng hoạt động ổn định.'
        : 'Hệ thống mới chưa có TV Box — hãy bắt đầu từ Bước 1 (Tạo Trường & Phân hiệu) hoặc bấm "+ Setup Box".';
    }
    return 'Gợi ý cần xử lý ngay trên hệ thống: ' + parts.join(' · ') + '.';
  }

  function buildAdvisorActionsHtml() {
    if (!core || !core.state.overview) return '';
    const ov = core.state.overview;
    const devs = ov.devices || [];
    const schools = (ov.cmisUnits && ov.cmisUnits.schools) || [];
    const canOp = core.canUserMinRole('operator');
    const noA11y = devs.filter(function (d) { return !d.accessibilityEnabled; });
    const unassigned = devs.filter(function (d) { return !d.branchId; });
    const offline = devs.filter(function (d) { return !d.online; });

    const items = [];
    if (!schools.length && canOp) {
      items.push({ cls: 'is-warn', text: 'Chưa có Trường / Phân hiệu nào trong hệ thống.', btnId: 'btnAdvGoUnits', btnLbl: 'Tạo Trường ngay' });
    }
    if (noA11y.length > 0) {
      items.push({ cls: 'is-err', text: 'CẢNH BÁO ĐỎ: Có ' + noA11y.length + ' TV Box chưa bật Trợ năng (bắt buộc phải bật trên Box để không lỗi điều khiển & khởi động lại).', btnId: 'btnAdvGoA11y', btnLbl: 'Xem hướng dẫn & Bật ngay' });
    }
    if (unassigned.length > 0 && canOp) {
      items.push({ cls: 'is-warn', text: 'Có ' + unassigned.length + ' TV Box mới chưa gán vào Trường / Phân hiệu.', btnId: 'btnAdvGoAssign', btnLbl: 'Gán phân hiệu ngay' });
    }
    if (offline.length > 0) {
      items.push({ cls: '', text: 'Có ' + offline.length + ' TV Box đang mất tín hiệu hoặc tắt nguồn.', btnId: 'btnAdvGoOffline', btnLbl: 'Xem máy mất tín hiệu' });
    }
    if (!items.length) {
      return '<div class="ux-advisor-list"><div class="ux-advisor-item is-ok"><b>Hệ thống sẵn sàng: toàn bộ ' + core.fmtNumVi(devs.length) + ' TV Box đang ổn định, không có việc tồn đọng.</b></div></div>';
    }
    return '<div class="ux-advisor-list">' + items.map(function (it) {
      return '<div class="ux-advisor-item ' + it.cls + '"><span>' + esc(it.text) + '</span>' +
        '<button type="button" class="btn btn-sm btn-primary" id="' + it.btnId + '">' + esc(it.btnLbl) + '</button></div>';
    }).join('') + '</div>';
  }

  function setGuideModalTab(tabName) {
    activeGuideTab = ['now', 'features', 'tours', 'playbooks'].includes(tabName) ? tabName : 'now';
    document.querySelectorAll('#uxGuideTabsBar [data-ux-gtab]').forEach(function (btn) {
      const isAct = btn.getAttribute('data-ux-gtab') === activeGuideTab;
      btn.classList.toggle('is-active', isAct);
      btn.setAttribute('aria-selected', isAct ? 'true' : 'false');
    });
    const pNow = document.getElementById('uxGuidePaneNow');
    const pFeat = document.getElementById('uxGuidePaneFeatures');
    const pTours = document.getElementById('uxGuidePaneTours');
    const pPbs = document.getElementById('uxGuidePanePlaybooks');
    if (pNow) pNow.hidden = activeGuideTab !== 'now';
    if (pFeat) pFeat.hidden = activeGuideTab !== 'features';
    if (pTours) pTours.hidden = activeGuideTab !== 'tours';
    if (pPbs) pPbs.hidden = activeGuideTab !== 'playbooks';
  }

  function renderFeatureAtlasCards(queryRaw) {
    const listEl = document.getElementById('uxFeatureAtlasList');
    const cntEl = document.getElementById('uxFeatureMatchCount');
    if (!listEl) return;

    const q = String(queryRaw || '').trim().toLowerCase();
    const matched = V4_FEATURE_GUIDES.filter(function (f) {
      if (activeFeatureCat !== 'ALL' && f.cat !== activeFeatureCat) return false;
      if (!q) return true;
      const hay = (
        f.title + ' ' +
        f.badge + ' ' +
        f.roleLabel + ' ' +
        f.summary + ' ' +
        f.controls.join(' ') + ' ' +
        f.steps.join(' ')
      ).toLowerCase();
      return hay.includes(q);
    });

    if (cntEl) {
      cntEl.textContent = 'Hiển thị ' + matched.length + '/' + V4_FEATURE_GUIDES.length + ' chức năng';
    }

    if (!matched.length) {
      listEl.innerHTML = '<div class="ux-state-box">Không tìm thấy chức năng khớp từ khóa — thử gõ: <b>tổng quan</b>, <b>4 tab</b>, <b>localhost</b>, <b>vùng quản lý</b>, <b>sơ đồ lan</b>, <b>tv wall</b>, <b>2fa</b> hoặc <b>toàn quyền</b>.</div>';
      return;
    }

    const loggedIn = isUserLoggedIn();
    const curFeat = resolveCurrentFeatureEntry();
    const curId = highlightedFeatureId || (curFeat && curFeat.id) || '';

    listEl.innerHTML = matched.map(function (f) {
      const isCurrent = loggedIn && f.id === curId;
      return '<div class="ux-feat-card' + (isCurrent ? ' is-current-feat' : '') + '" data-feat-card="' + esc(f.id) + '">' +
        '<div class="ux-feat-card-top">' +
          '<img src="' + esc(f.illu) + '" alt="" class="cmis-illu is-sm">' +
          '<div class="ux-feat-head-meta">' +
            '<div class="ux-feat-pills">' +
              '<span class="tag tag-info">' + esc(f.badge) + '</span>' +
              '<span class="tag">' + esc(f.roleLabel) + '</span>' +
              (isCurrent ? '<span class="tag tag-ok">Màn hình đang mở</span>' : '') +
            '</div>' +
            '<h3 class="ux-feat-title">' + esc(f.title) + '</h3>' +
            '<p class="ux-feat-summary">' + esc(f.summary) + '</p>' +
          '</div>' +
        '</div>' +
        '<div class="ux-feat-cols">' +
          '<div class="ux-feat-col">' +
            '<b class="ux-feat-col-h">Chi tiết từng khu vực &amp; nút bấm</b>' +
            '<ul class="ux-feat-ul">' +
              f.controls.map(function (c) { return '<li>' + esc(c) + '</li>'; }).join('') +
            '</ul>' +
          '</div>' +
          '<div class="ux-feat-col ux-feat-col-steps">' +
            '<b class="ux-feat-col-h">Trình tự thao tác chuẩn từng bước</b>' +
            '<ul class="ux-feat-steps">' +
              f.steps.map(function (s) { return '<li>' + esc(s) + '</li>'; }).join('') +
            '</ul>' +
          '</div>' +
        '</div>' +
        '<div class="ux-feat-actions">' +
          '<button type="button" class="btn btn-sm btn-primary" data-feat-open="' + esc(f.id) + '">' +
            esc(loggedIn ? f.navLabel : ('Đăng nhập để ' + f.navLabel.toLowerCase())) +
          '</button>' +
          (loggedIn && f.tourId
            ? ('<button type="button" class="btn btn-sm btn-secondary" data-feat-tour="' + esc(f.tourId) + '">' + esc(f.tourLabel || 'Chỉ từng nút') + '</button>')
            : '') +
        '</div>' +
      '</div>';
    }).join('');

    listEl.querySelectorAll('[data-feat-open]').forEach(function (btn) {
      btn.onclick = function () {
        const fid = btn.getAttribute('data-feat-open');
        const found = V4_FEATURE_GUIDES.find(function (x) { return x.id === fid; });
        if (!found) return;
        closeGuideModal();
        if (!isUserLoggedIn()) {
          const uInp = document.getElementById('loginUser');
          if (uInp && typeof uInp.focus === 'function') uInp.focus();
          if (core && typeof core.toast === 'function') core.toast('Vui lòng đăng nhập để mở trực tiếp chức năng "' + found.title + '".');
          return;
        }
        UX.navigate(found.navTarget, found.navOpts || {});
        if (found.navOpts && found.navOpts.deviceDetailTab && UX.modules.devices && typeof UX.modules.devices.switchDetailTab === 'function') {
          UX.modules.devices.switchDetailTab(found.navOpts.deviceDetailTab);
        } else if (found.navOpts && found.navOpts.deviceDetailTab) {
          const tabBtn = document.querySelector('#cmisDevDetailTabs [data-dev-tab="' + found.navOpts.deviceDetailTab + '"]');
          if (tabBtn) tabBtn.click();
        }
      };
    });

    listEl.querySelectorAll('[data-feat-tour]').forEach(function (btn) {
      btn.onclick = function () {
        if (!isUserLoggedIn()) return;
        startV4Tour(btn.getAttribute('data-feat-tour'));
      };
    });
  }

  // ==================== 7. INLINE CONTEXTUAL FEATURE GUIDE BAR ON EVERY WORKSPACE ====================
  function syncInlineFeatureGuideBar(forceReRender) {
    const mainWs = document.getElementById('mainWorkspace');
    if (!mainWs) return;
    let bar = document.getElementById('uxInlineFeatureGuideBar');
    if (!bar) {
      bar = document.createElement('div');
      bar.id = 'uxInlineFeatureGuideBar';
      bar.className = 'panel ux-inline-fguide';
      const firstSec = document.getElementById('main-tab-overview') || mainWs.firstChild;
      if (firstSec && firstSec.parentNode === mainWs) {
        mainWs.insertBefore(bar, firstSec);
      } else {
        mainWs.appendChild(bar);
      }
    }

    const feat = resolveCurrentFeatureEntry();
    if (!feat) return;
    const expanded = isInlineGuideExpanded();
    const ov = core && core.state ? core.state.overview : null;
    const devs = (ov && Array.isArray(ov.devices)) ? ov.devices : [];
    const totalDevs = devs.length;
    let readyDevs = 0;
    for (let i = 0; i < totalDevs; i++) {
      const d = devs[i];
      const hasAcc = Boolean(d.loggedInUser || (d.config && d.config.username));
      const homeOk = (d.systemHomeOsKnown || d.isDefaultHomeLauncher !== undefined)
        ? Boolean(d.isDefaultHomeLauncher || d.systemHomeOsEnabled || d.isDeviceOwner)
        : Boolean(d.accessibilityEnabled && d.allMandatoryPermissionsGranted !== false);
      if (d.branchId && d.location && hasAcc && d.accessibilityEnabled && homeOk) readyDevs++;
    }
    const allSetupGreen = totalDevs > 0 && readyDevs === totalDevs;
    const statusBadgeTxt = totalDevs === 0
      ? 'Chờ thêm Box'
      : (allSetupGreen ? ('Đã cài đủ ' + readyDevs + '/' + totalDevs + ' Box') : ('Đã cài đủ ' + readyDevs + '/' + totalDevs + ' Box'));
    const sig = feat.id + '|' + (expanded ? '1' : '0') + '|' + readyDevs + '/' + totalDevs;
    if (!forceReRender && bar._sig === sig) return;
    bar._sig = sig;
    bar.classList.toggle('is-all-green', allSetupGreen);

    bar.innerHTML =
      '<div class="ux-inline-fguide-bar">' +
        '<div class="ux-inline-fguide-lead">' +
          '<span class="tag ' + (allSetupGreen ? 'tag-ok' : 'tag-info') + '" style="font-size:0.68rem;padding:1px 7px">' + esc(statusBadgeTxt) + '</span>' +
          '<b class="ux-inline-fguide-title">' + esc(feat.title) + '</b>' +
        '</div>' +
        '<div class="ux-inline-fguide-btns">' +
          (expanded
            ? '<button type="button" class="dev-mini-btn" id="btnUxInlineCollapseDirect">Thu gọn</button>'
            : '') +
          '<details class="ux-drop is-right">' +
            '<summary class="dev-mini-btn">Hướng dẫn ▾</summary>' +
            '<div class="ux-drop-menu">' +
              '<button type="button" class="ux-drop-item" id="btnUxInlineToggleDetail" aria-expanded="' + (expanded ? 'true' : 'false') + '">' +
                (expanded ? 'Thu gọn hướng dẫn' : 'Xem tóm tắt nhanh') +
              '</button>' +
              (feat.tourId
                ? '<button type="button" class="ux-drop-item" id="btnUxInlineRunTour">Chỉ từng nút (Tour)</button>'
                : '') +
              '<div class="ux-drop-sep"></div>' +
              '<button type="button" class="ux-drop-item" id="btnUxInlineOpenAtlas">Danh mục 16 chức năng</button>' +
            '</div>' +
          '</details>' +
        '</div>' +
      '</div>' +
      (expanded
        ? ('<div id="uxInlineFeatureGuideDetail" class="ux-inline-fguide-detail">' +
            '<div class="ux-feat-col">' +
              '<div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;margin-bottom:6px">' +
                '<div style="display:flex;align-items:center;gap:7px"><img src="' + esc(feat.illu) + '" alt="" class="cmis-illu is-gnode"><b class="ux-feat-col-h" style="margin:0">Tóm tắt nhanh</b></div>' +
                '<span class="panel-sub" style="font-size:0.72rem">' + esc(feat.roleLabel) + '</span>' +
              '</div>' +
              '<ul class="ux-feat-ul">' +
                feat.controls.slice(0, 3).map(function (c) { return '<li>' + esc(c) + '</li>'; }).join('') +
              '</ul>' +
            '</div>' +
            '<div class="ux-feat-col ux-feat-col-steps">' +
              '<b class="ux-feat-col-h">Các bước chính</b>' +
              '<ul class="ux-feat-steps">' +
                feat.steps.map(function (s) { return '<li>' + esc(s) + '</li>'; }).join('') +
              '</ul>' +
            '</div>' +
          '</div>')
        : '');

    const toggleBtn = document.getElementById('btnUxInlineToggleDetail');
    if (toggleBtn) {
      toggleBtn.onclick = function () {
        setInlineGuideExpanded(!isInlineGuideExpanded());
        syncInlineFeatureGuideBar(true);
      };
    }
    const collapseDirectBtn = document.getElementById('btnUxInlineCollapseDirect');
    if (collapseDirectBtn) {
      collapseDirectBtn.onclick = function () {
        setInlineGuideExpanded(false);
        syncInlineFeatureGuideBar(true);
      };
    }
    const tourBtn = document.getElementById('btnUxInlineRunTour');
    if (tourBtn && feat.tourId) {
      tourBtn.onclick = function () {
        startV4Tour(feat.tourId);
      };
    }
    const atlasBtn = document.getElementById('btnUxInlineOpenAtlas');
    if (atlasBtn) {
      atlasBtn.onclick = function () {
        openFeatureGuide(feat.id);
      };
    }
  }

  function renderTourGridCards() {
    const toursGrid = document.querySelector('#cmisGuideModal .cmis-guide-tours-grid');
    if (!toursGrid) return;
    const doneMap = loadCompletedTours();
    const specs = [
      { id: 'tour_overview', title: 'Tour 1: Toàn cảnh 6 Menu mới (60 giây)', steps: '6 bước', tagCls: 'tag-info', desc: 'Làm quen nhanh 6 phân hệ phẳng, tìm kiếm Ctrl+K, Chi tiết 4 tab, Giám sát & Cài đặt RBAC.' },
      { id: 'tour_v4_workflow', title: 'Tour 2: Chi tiết 4 Tab & Lệnh hàng loạt', steps: '4 bước', tagCls: 'tag-info', desc: 'Cách thao tác 4 tab của 1 Box và tích chọn nhiều Box để bật Thanh Điều khiển hàng loạt.' },
      { id: 'tour_multiprov', title: 'Tour 3: Trường có Phân hiệu đa Tỉnh / Xã', steps: '4 bước', tagCls: 'tag-ok', desc: 'Tạo 1 Trường liên tỉnh không trùng lặp trên cây 2 trục và gán Box 2 chiều chuẩn xác.' },
      { id: 'tour_setup_box', title: 'Tour 4: Cài mới 4 bước & Toàn quyền TV Box', steps: '4 bước', tagCls: 'tag-warn', desc: 'Quy trình xuất kho, bật Toàn quyền & Trợ năng, nạp Device Owner và setup trọn gói theo MAC / Mã 6 số.' },
      { id: 'tour_control_troubleshoot', title: 'Tour 5: Giám sát 1 Bộ lọc chung, TV Wall 90s & Xử lý sự cố', steps: '4 bước', tagCls: '', desc: 'Lọc 1 lần xem cả Bản đồ, Sơ đồ LAN/Ma trận, Màn hình TV Wall tiết kiệm tải và xử lý lỗi từ Cảnh báo.' },
      { id: 'tour_regions', title: 'Tour 6: Phân chia khu vực & Phân quyền 5 cấp', steps: '4 bước', tagCls: 'tag-info', desc: 'Tạo Vùng quản lý, giao người phụ trách, phạm vi tài khoản theo Vùng/Tỉnh/Xã/Trường/Phân hiệu và Báo cáo khu vực.' }
    ];
    toursGrid.innerHTML = specs.map(function (t) {
      const done = Boolean(doneMap[t.id]);
      return '<button type="button" class="cmis-guide-tour-btn' + (t.span2 ? ' ux-tour-btn-span2' : '') + '" data-v4-tour="' + t.id + '">' +
        '<div class="ux-tour-btn-head"><b>' + t.title + '</b>' +
          '<span class="tag ' + (done ? 'tag-ok' : t.tagCls) + '">' + (done ? 'Đã xem xong' : t.steps) + '</span>' +
        '</div>' +
        '<span class="panel-sub">' + t.desc + '</span>' +
      '</button>';
    }).join('');
    toursGrid.querySelectorAll('[data-v4-tour]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        startV4Tour(btn.getAttribute('data-v4-tour'));
      });
    });
  }

  function upgradeGuideModalStructure() {
    const modal = document.getElementById('cmisGuideModal');
    if (!modal || modal.getAttribute('data-ux-v4-guide') === '1') return;
    modal.setAttribute('data-ux-v4-guide', '1');

    const mCard = modal.querySelector('.modal-card');
    if (mCard && mCard.style) {
      mCard.style.maxWidth = '920px';
    }

    const ctxBox = document.getElementById('cmisGuideContextualBox');
    const toursGrid = modal.querySelector('.cmis-guide-tours-grid');
    const searchInput = document.getElementById('cmisGuideSearchInput');
    const pbList = document.getElementById('cmisGuidePlaybookList');

    // Tạo thanh 4 Tab rõ ràng cho Trung tâm Hướng dẫn (Việc cần làm | Giới thiệu từng chức năng | Chỉ từng nút | Cẩm nang & Checklist)
    if (ctxBox && !document.getElementById('uxGuideTabsBar')) {
      const tabsBar = document.createElement('div');
      tabsBar.id = 'uxGuideTabsBar';
      tabsBar.className = 'ux-guide-tabs';
      tabsBar.setAttribute('role', 'tablist');
      tabsBar.innerHTML =
        '<button type="button" role="tab" class="ux-guide-tab is-active" data-ux-gtab="now" aria-selected="true">1. Việc cần làm ngay</button>' +
        '<button type="button" role="tab" class="ux-guide-tab" data-ux-gtab="features" aria-selected="false">2. Giới thiệu từng chức năng (16)</button>' +
        '<button type="button" role="tab" class="ux-guide-tab" data-ux-gtab="tours" aria-selected="false">3. Chỉ từng nút (6 Tour)</button>' +
        '<button type="button" role="tab" class="ux-guide-tab" data-ux-gtab="playbooks" aria-selected="false">4. Cẩm nang &amp; Checklist</button>';
      ctxBox.parentNode.insertBefore(tabsBar, ctxBox);

      const paneNow = document.createElement('div');
      paneNow.id = 'uxGuidePaneNow';
      const paneFeatures = document.createElement('div');
      paneFeatures.id = 'uxGuidePaneFeatures';
      paneFeatures.hidden = true;
      const paneTours = document.createElement('div');
      paneTours.id = 'uxGuidePaneTours';
      paneTours.hidden = true;
      const panePlaybooks = document.createElement('div');
      panePlaybooks.id = 'uxGuidePanePlaybooks';
      panePlaybooks.hidden = true;

      tabsBar.insertAdjacentElement('afterend', paneNow);
      paneNow.insertAdjacentElement('afterend', paneFeatures);
      paneFeatures.insertAdjacentElement('afterend', paneTours);
      paneTours.insertAdjacentElement('afterend', panePlaybooks);

      // Tab 1: Việc cần làm ngay + Mục tiêu thao tác + Nút mở Danh mục 16 chức năng + Sơ đồ đấu nối vật lý
      paneNow.appendChild(ctxBox);
      const goalBox = document.createElement('div');
      goalBox.id = 'uxGuideGoalBox';
      goalBox.innerHTML =
        '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:6px">' +
          '<b style="font-size:0.84rem">Bạn đang muốn tìm hiểu hoặc thực hiện tác vụ nào?</b>' +
          '<button type="button" class="btn btn-sm btn-secondary" id="btnUxNowJumpFeatures">Xem đầy đủ giới thiệu 16 chức năng A–Z</button>' +
        '</div>' +
        '<div class="ux-goal-grid">' +
          '<button type="button" class="ux-goal-card" data-ux-goal="setup"><b>Lắp mới 1 TV Box &amp; Toàn quyền 24/7</b><span>Quy trình 4 bước, bật Trợ năng &amp; Vào thẳng App</span></button>' +
          '<button type="button" class="ux-goal-card" data-ux-goal="multiprov"><b>Tạo Trường nhiều Phân hiệu đa Tỉnh/Xã</b><span>Xem cách gộp 1 Trường không trùng lặp</span></button>' +
          '<button type="button" class="ux-goal-card" data-ux-goal="bulk"><b>Điều khiển đơn lẻ 4 Tab &amp; Hàng loạt</b><span>Chi tiết từng Tab Box &amp; Thanh lệnh hàng loạt</span></button>' +
          '<button type="button" class="ux-goal-card" data-ux-goal="fix"><b>Giám sát Sơ đồ LAN, TV Wall &amp; Sự cố</b><span>Lọc 1 lần xem 3 chế độ &amp; Tự khắc phục lỗi</span></button>' +
        '</div>';
      paneNow.appendChild(goalBox);

      const wiringCard = document.createElement('div');
      wiringCard.id = 'uxGuideWiringBanner';
      wiringCard.className = 'ux-wiring-banner-card';
      wiringCard.style.marginTop = '12px';
      wiringCard.style.padding = '10px 12px';
      wiringCard.style.border = '1px solid var(--border)';
      wiringCard.innerHTML =
        '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:8px">' +
          '<b style="font-size:0.83rem">Chuỗi đấu nối chuẩn 4 tầng tại cổng trường &amp; đồng bộ Web Tổng</b>' +
          '<span class="tag tag-info">4 tầng chuẩn CMIS</span>' +
        '</div>' +
        '<div class="ux-rg-flow-strip" style="margin:0;padding:0;background:transparent">' +
          '<div class="ux-rg-flow-step"><img class="cmis-illu is-gnode" src="/frontend/public/illustrations/scanner-usb-rfid.svg" alt=""><div><b>1. Thiết bị quét cổng</b><span>Thẻ RFID USB / Mặt &amp; Vân tay LAN</span></div></div>' +
          '<span class="ux-rg-flow-arrow" aria-hidden="true">→</span>' +
          '<div class="ux-rg-flow-step"><img class="cmis-illu is-gnode" src="/frontend/public/illustrations/tvbox-kiosk.svg" alt=""><div><b>2. Trạm Android TV Box</b><span>Đủ 5/5 quyền &amp; Hệ điều hành TV</span></div></div>' +
          '<span class="ux-rg-flow-arrow" aria-hidden="true">→</span>' +
          '<div class="ux-rg-flow-step"><img class="cmis-illu is-gnode" src="/frontend/public/illustrations/lan-switch.svg" alt=""><div><b>3. Switch LAN &amp; Internet</b><span>Tự lưu tạm &amp; đẩy bù khi rớt mạng</span></div></div>' +
          '<span class="ux-rg-flow-arrow" aria-hidden="true">→</span>' +
          '<div class="ux-rg-flow-step"><img class="cmis-illu is-gnode" src="/frontend/public/illustrations/server-cloud.svg" alt=""><div><b>4. Web Tổng CMIS</b><span>WebSocket 2 chiều &amp; MongoDB</span></div></div>' +
        '</div>';
      paneNow.appendChild(wiringCard);

      const btnJumpFeat = document.getElementById('btnUxNowJumpFeatures');
      if (btnJumpFeat) {
        btnJumpFeat.onclick = function () {
          activeFeatureCat = 'ALL';
          syncFeatureFilterButtons();
          renderFeatureAtlasCards('');
          setGuideModalTab('features');
        };
      }
      goalBox.querySelectorAll('[data-ux-goal]').forEach(function (btn) {
        btn.addEventListener('click', function () {
          const g = btn.getAttribute('data-ux-goal');
          if (g === 'setup') startV4Tour('tour_setup_box');
          else if (g === 'multiprov') startV4Tour('tour_multiprov');
          else if (g === 'bulk') startV4Tour('tour_v4_workflow');
          else if (g === 'fix') startV4Tour('tour_control_troubleshoot');
        });
      });

      // Tab 2: Giới thiệu từng chức năng A–Z (16 Module có hình minh họa + chi tiết nút bấm + các bước thao tác)
      paneFeatures.innerHTML =
        '<div class="ux-feat-toolbar">' +
          '<div id="uxFeatureFilterBar" class="ux-guide-cat-bar" role="tablist" aria-label="Lọc nhóm chức năng">' +
            FEATURE_CATS.map(function (c, i) {
              return '<button type="button" role="tab" class="ux-guide-cat-btn' + (i === 0 ? ' is-active' : '') + '" data-feat-cat="' + c.id + '">' + esc(c.label) + '</button>';
            }).join('') +
          '</div>' +
          '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:8px">' +
            '<input id="uxFeatureSearchInput" class="input" type="search" style="flex:1;min-width:240px" placeholder="Tìm nhanh chức năng, nút bấm hoặc nghiệp vụ: localhost 1:1, 4 tab, vùng quản lý, sơ đồ lan, tv wall, 2fa, toàn quyền..." aria-label="Tìm kiếm chức năng">' +
            '<span id="uxFeatureMatchCount" class="panel-sub" style="font-size:0.75rem;font-weight:700">Hiển thị 16/16 chức năng</span>' +
          '</div>' +
        '</div>' +
        '<div id="uxFeatureAtlasList" class="ux-feat-atlas-list"></div>';

      const featSearchInp = document.getElementById('uxFeatureSearchInput');
      paneFeatures.querySelectorAll('[data-feat-cat]').forEach(function (btn) {
        btn.addEventListener('click', function () {
          activeFeatureCat = btn.getAttribute('data-feat-cat') || 'ALL';
          highlightedFeatureId = '';
          syncFeatureFilterButtons();
          renderFeatureAtlasCards(featSearchInp ? featSearchInp.value : '');
        });
      });
      if (featSearchInp) {
        featSearchInp.oninput = function () {
          if (featureSearchTimer) clearTimeout(featureSearchTimer);
          featureSearchTimer = setTimeout(function () {
            renderFeatureAtlasCards(featSearchInp.value);
          }, 90);
        };
      }

      if (toursGrid) {
        paneTours.appendChild(toursGrid);
      }
      if (searchInput && searchInput.parentNode) {
        panePlaybooks.appendChild(searchInput.parentNode);
      }
      if (pbList) {
        panePlaybooks.appendChild(pbList);
      }

      tabsBar.querySelectorAll('[data-ux-gtab]').forEach(function (btn) {
        btn.addEventListener('click', function () {
          setGuideModalTab(btn.getAttribute('data-ux-gtab'));
        });
      });
    }

    renderTourGridCards();
    renderFeatureAtlasCards('');

    // Thêm thanh lọc chủ đề cẩm nang + bảng Checklist triển khai trong Tab 4
    if (searchInput && !document.getElementById('uxGuideCatBar')) {
      const catBar = document.createElement('div');
      catBar.id = 'uxGuideCatBar';
      catBar.className = 'ux-guide-cat-bar';
      catBar.setAttribute('role', 'tablist');
      catBar.setAttribute('aria-label', 'Nhóm chuyên đề hướng dẫn');
      catBar.innerHTML = PLAYBOOK_CATS.map(function (c, i) {
        return '<button type="button" role="tab" class="ux-guide-cat-btn' + (i === 0 ? ' is-active' : '') + '" data-guide-cat="' + c.id + '">' + c.label + '</button>';
      }).join('');
      searchInput.parentNode.insertBefore(catBar, searchInput);

      catBar.querySelectorAll('[data-guide-cat]').forEach(function (btn) {
        btn.addEventListener('click', function () {
          activeGuideCat = btn.getAttribute('data-guide-cat') || 'ALL';
          catBar.querySelectorAll('[data-guide-cat]').forEach(function (b) {
            b.classList.toggle('is-active', b.getAttribute('data-guide-cat') === activeGuideCat);
          });
          renderV4Playbooks(searchInput.value);
        });
      });

      searchInput.oninput = function () {
        if (guideSearchTimer) clearTimeout(guideSearchTimer);
        guideSearchTimer = setTimeout(function () {
          renderV4Playbooks(searchInput.value);
        }, 100);
      };
    }

    if (pbList && !document.getElementById('uxGuideChecklistWrap')) {
      const ckWrap = document.createElement('details');
      ckWrap.id = 'uxGuideChecklistWrap';
      ckWrap.className = 'cmis-playbook-item ux-guide-checklist';
      ckWrap.innerHTML =
        '<summary>' +
          '<span>Danh sách tự kiểm tra trước khi bàn giao trường (Checklist 5 bước)</span>' +
          '<span id="uxGuideChecklistBadge" class="tag tag-info">0/5</span>' +
        '</summary>' +
        '<div id="uxGuideChecklistBody" class="ux-checklist-body"></div>';
      pbList.insertAdjacentElement('afterend', ckWrap);
    }

    // Thêm thanh tiến độ % vào Thẻ Spotlight Tour (#cmisGuideTourCard)
    const tourCard = document.getElementById('cmisGuideTourCard');
    if (tourCard && !document.getElementById('uxTourProgressTrack')) {
      const progTrack = document.createElement('div');
      progTrack.id = 'uxTourProgressTrack';
      progTrack.className = 'ux-tour-progress-track';
      progTrack.innerHTML = '<div id="uxTourProgressFill" class="ux-tour-progress-fill" style="width:0%"></div>';
      const titleEl = document.getElementById('cmisTourStepTitle');
      if (titleEl && titleEl.parentNode) {
        titleEl.parentNode.insertBefore(progTrack, titleEl);
      }
    }

    const rebindBtn = function (id, fn) {
      const el = document.getElementById(id);
      if (!el || !el.parentNode) return;
      const clone = el.cloneNode(true);
      el.parentNode.replaceChild(clone, el);
      clone.addEventListener('click', fn);
    };
    rebindBtn('btnOpenGuideCenter', function () { openGuideModal(); });
    rebindBtn('btnMenuOpenGuide', function () {
      const dd = document.getElementById('cmisUserDropdown');
      if (dd) dd.hidden = true;
      openGuideModal();
    });
    rebindBtn('btnCloseGuideModal', closeGuideModal);
    rebindBtn('btnGuideCloseBottom', closeGuideModal);
    rebindBtn('btnTourClose', stopV4Tour);
    rebindBtn('btnTourPrev', function () {
      if (activeV4Tour && activeV4Tour.idx > 0) {
        activeV4Tour.idx--;
        renderV4TourStep();
      }
    });
    rebindBtn('btnTourNext', function () {
      if (!activeV4Tour) return;
      const steps = V4_TOURS[activeV4Tour.id] || [];
      if (activeV4Tour.idx < steps.length - 1) {
        activeV4Tour.idx++;
        renderV4TourStep();
      } else {
        markTourCompleted(activeV4Tour.id);
        renderTourGridCards();
        stopV4Tour();
        if (core) core.toast('Đã hoàn thành Tour hướng dẫn! Bạn có thể bấm phím ? bất kỳ lúc nào để mở lại.');
      }
    });
  }

  function syncFeatureFilterButtons() {
    document.querySelectorAll('#uxGuidePaneFeatures [data-feat-cat]').forEach(function (b) {
      b.classList.toggle('is-active', b.getAttribute('data-feat-cat') === activeFeatureCat);
    });
  }

  function renderChecklist() {
    const body = document.getElementById('uxGuideChecklistBody');
    const badge = document.getElementById('uxGuideChecklistBadge');
    if (!body) return;
    const saved = loadChecklistState();
    let doneCnt = 0;
    body.innerHTML = DEPLOY_CHECKLIST_ITEMS.map(function (it) {
      const isCk = Boolean(saved[it.id]);
      if (isCk) doneCnt++;
      return '<label class="ux-check-row' + (isCk ? ' is-checked' : '') + '">' +
        '<input type="checkbox" class="ux-dev-chk" data-ux-ck="' + it.id + '"' + (isCk ? ' checked' : '') + '>' +
        '<span>' + esc(it.label) + '</span>' +
      '</label>';
    }).join('') +
    '<div style="display:flex;justify-content:space-between;align-items:center;margin-top:8px;padding-top:6px;border-top:1px solid var(--border)">' +
      '<span class="panel-sub" style="font-size:0.74rem">Tiến độ tự lưu trên trình duyệt này</span>' +
      '<button type="button" class="dev-mini-btn" id="btnUxResetChecklist">Đặt lại</button>' +
    '</div>';

    if (badge) {
      badge.textContent = doneCnt + '/' + DEPLOY_CHECKLIST_ITEMS.length;
      badge.className = 'tag ' + (doneCnt === DEPLOY_CHECKLIST_ITEMS.length ? 'tag-ok' : 'tag-info');
    }

    body.querySelectorAll('[data-ux-ck]').forEach(function (inp) {
      inp.addEventListener('change', function () {
        const cur = loadChecklistState();
        cur[inp.getAttribute('data-ux-ck')] = Boolean(inp.checked);
        saveChecklistState(cur);
        renderChecklist();
      });
    });
    const resetBtn = document.getElementById('btnUxResetChecklist');
    if (resetBtn) {
      resetBtn.onclick = function () {
        saveChecklistState({});
        renderChecklist();
      };
    }
  }

  function renderV4Playbooks(queryRaw) {
    const mount = document.getElementById('cmisGuidePlaybookList');
    if (!mount) return;
    const q = String(queryRaw || '').trim().toLowerCase();
    const matched = V4_PLAYBOOKS.filter(function (pb) {
      if (activeGuideCat !== 'ALL' && pb.cat !== activeGuideCat) return false;
      if (!q) return true;
      const hay = (pb.title + ' ' + pb.tag + ' ' + pb.keywords + ' ' + pb.html.replace(/<[^>]+>/g, ' ')).toLowerCase();
      return hay.includes(q);
    });
    const cntEl = document.getElementById('cmisGuideMatchCount');
    if (cntEl) cntEl.textContent = matched.length + '/' + V4_PLAYBOOKS.length + ' chuyên đề';

    if (!matched.length) {
      mount.innerHTML = '<div class="ux-state-box">Không có mục hướng dẫn khớp từ khóa — thử gõ: <b>6 menu</b>, <b>trợ năng</b>, <b>đa tỉnh</b>, <b>device owner</b>, <b>theme</b> hoặc <b>mất tín hiệu</b>.</div>';
      return;
    }

    mount.innerHTML = matched.map(function (pb, idx) {
      const shouldOpen = Boolean(q) || idx === 0;
      return '<details class="cmis-playbook-item"' + (shouldOpen ? ' open' : '') + '>' +
        '<summary>' +
          '<span>' + esc(pb.title) + '</span>' +
          '<span class="tag tag-info" style="font-size:0.68rem;flex-shrink:0">' + esc(pb.tag) + '</span>' +
        '</summary>' +
        '<div class="cmis-playbook-body">' +
          pb.html +
          (pb.actionLbl
            ? ('<div style="margin-top:9px"><button type="button" class="btn btn-sm btn-primary" data-v4-pb-act="' + esc(pb.id) + '">' + esc(pb.actionLbl) + '</button></div>')
            : '') +
        '</div>' +
      '</details>';
    }).join('');

    mount.querySelectorAll('[data-v4-pb-act]').forEach(function (btn) {
      btn.onclick = function () {
        const found = V4_PLAYBOOKS.find(function (x) { return x.id === btn.getAttribute('data-v4-pb-act'); });
        if (found && typeof found.actionFn === 'function') found.actionFn();
      };
    });
  }

  function openGuideModal(initialArg) {
    upgradeGuideModalStructure();
    stopV4Tour();
    const modal = document.getElementById('cmisGuideModal');
    if (!modal) return;

    const isOpts = Boolean(initialArg && typeof initialArg === 'object');
    const qInit = typeof initialArg === 'string' ? initialArg.trim() : (isOpts && initialArg.search ? String(initialArg.search).trim() : '');
    const requestedTab = isOpts && initialArg.tab ? initialArg.tab : (qInit ? 'playbooks' : 'now');

    const ctxKey = resolveCurrentContextKey();
    const ctx = V4_CONTEXT_GUIDES[ctxKey] || V4_CONTEXT_GUIDES.overview;
    const ctxBox = document.getElementById('cmisGuideContextualBox');
    const smartHint = buildLiveSystemSmartHint();
    const curFeat = resolveCurrentFeatureEntry();

    if (ctxBox) {
      ctxBox.innerHTML =
        '<div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:6px">' +
          '<b class="ux-guide-ctx-title">Đang xem: ' + esc(ctx.title) + '</b>' +
          '<div style="display:flex;gap:6px;flex-wrap:wrap">' +
            (curFeat ? ('<button type="button" class="btn btn-sm btn-secondary" id="btnV4GuideCtxFeature">Giới thiệu chi tiết màn hình này</button>') : '') +
            (ctx.ctaTour && isUserLoggedIn() ? ('<button type="button" class="btn btn-sm btn-primary" id="btnV4GuideCtxTour">' + esc(ctx.ctaLabel) + '</button>') : '') +
          '</div>' +
        '</div>' +
        (smartHint ? ('<div class="ux-guide-live-hint">' + esc(smartHint) + '</div>') : '') +
        buildAdvisorActionsHtml() +
        '<ul style="margin:6px 0 0;padding-left:18px;font-size:0.81rem;line-height:1.54">' +
          ctx.tips.map(function (t) { return '<li>' + esc(t) + '</li>'; }).join('') +
        '</ul>';
      const featBtn = document.getElementById('btnV4GuideCtxFeature');
      if (featBtn && curFeat) {
        featBtn.onclick = function () {
          openFeatureGuide(curFeat.id);
        };
      }
      const ctaBtn = document.getElementById('btnV4GuideCtxTour');
      if (ctaBtn) {
        ctaBtn.onclick = function () { startV4Tour(ctx.ctaTour); };
      }
      if (document.getElementById('btnAdvGoUnits')) {
        document.getElementById('btnAdvGoUnits').onclick = function () { closeGuideModal(); UX.navigate('unitsTree'); };
      }
      if (document.getElementById('btnAdvGoA11y')) {
        document.getElementById('btnAdvGoA11y').onclick = function () {
          closeGuideModal();
          if (core) core.state.healthFilter = 'ALERT';
          UX.navigate('devices', { devicesSubView: 'CONSOLE' });
        };
      }
      if (document.getElementById('btnAdvGoAssign')) {
        document.getElementById('btnAdvGoAssign').onclick = function () {
          closeGuideModal();
          UX.navigate('devices', { devicesSubView: 'ASSIGN' });
        };
      }
      if (document.getElementById('btnAdvGoOffline')) {
        document.getElementById('btnAdvGoOffline').onclick = function () {
          closeGuideModal();
          if (core) core.state.healthFilter = 'OFFLINE';
          UX.navigate('devices', { devicesSubView: 'CONSOLE' });
        };
      }
    }

    const inp = document.getElementById('cmisGuideSearchInput');
    if (inp) inp.value = qInit;
    if (qInit) activeGuideCat = 'ALL';
    document.querySelectorAll('#uxGuideCatBar [data-guide-cat]').forEach(function (b) {
      b.classList.toggle('is-active', b.getAttribute('data-guide-cat') === activeGuideCat);
    });

    if (isOpts && initialArg.featureCat) {
      activeFeatureCat = initialArg.featureCat;
    } else if (requestedTab !== 'features') {
      activeFeatureCat = 'ALL';
    }
    highlightedFeatureId = (isOpts && initialArg.featureId) ? String(initialArg.featureId) : '';
    syncFeatureFilterButtons();

    const featSearchInp = document.getElementById('uxFeatureSearchInput');
    const fq = (isOpts && initialArg.featureSearch) ? String(initialArg.featureSearch) : '';
    if (featSearchInp) featSearchInp.value = fq;

    renderTourGridCards();
    renderFeatureAtlasCards(fq);
    renderV4Playbooks(qInit);
    renderChecklist();
    setGuideModalTab(requestedTab);

    const restoreBtn = document.getElementById('btnGuideRestoreQuickStart');
    if (restoreBtn) restoreBtn.hidden = !(core && core.state && core.state.guideQuickStartHidden);
    modal.hidden = false;

    if (requestedTab === 'features' && highlightedFeatureId) {
      const cardEl = document.querySelector('#uxGuidePaneFeatures [data-feat-card="' + highlightedFeatureId + '"]');
      if (cardEl && typeof cardEl.scrollIntoView === 'function') {
        try { cardEl.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); } catch (_) {}
      }
    } else if (inp && qInit) {
      inp.focus();
    }
  }

  function openFeatureGuide(targetIdOrCat) {
    const raw = String(targetIdOrCat || '').trim();
    const byId = V4_FEATURE_GUIDES.find(function (f) { return f.id === raw; });
    if (byId) {
      openGuideModal({ tab: 'features', featureCat: byId.cat, featureId: byId.id });
      return;
    }
    const byCat = FEATURE_CATS.find(function (c) { return c.id === raw; });
    if (byCat) {
      openGuideModal({ tab: 'features', featureCat: byCat.id });
      return;
    }
    openGuideModal({ tab: 'features', featureCat: 'ALL' });
  }

  function closeGuideModal() {
    const modal = document.getElementById('cmisGuideModal');
    if (modal) modal.hidden = true;
  }

  function clearSpotlight() {
    if (activeSpotlightEl) {
      activeSpotlightEl.classList.remove('guide-spotlight-active');
      activeSpotlightEl = null;
    }
  }

  function positionTourCard(targetEl) {
    const card = document.getElementById('cmisGuideTourCard');
    if (!card || card.hidden) return;
    const vw = window.innerWidth || 1024;
    const vh = window.innerHeight || 768;
    const cr = card.getBoundingClientRect ? card.getBoundingClientRect() : { width: 376, height: 220 };
    const cw = cr.width || Math.min(376, vw - 24);
    const ch = cr.height || 220;

    if (!targetEl || vw <= 640 || !targetEl.getBoundingClientRect) {
      card.style.left = Math.max(12, Math.round((vw - cw) / 2)) + 'px';
      card.style.top = Math.max(12, vh - ch - (vw <= 900 ? 78 : 20)) + 'px';
      return;
    }
    const r = targetEl.getBoundingClientRect();
    if (r.width <= 0 && r.height <= 0) {
      card.style.left = Math.max(12, Math.round((vw - cw) / 2)) + 'px';
      card.style.top = Math.max(16, Math.round((vh - ch) / 2)) + 'px';
      return;
    }
    let top = r.bottom + 14;
    if (top + ch > vh - 16) top = r.top - ch - 14;
    if (top < 14) top = Math.max(14, Math.min(vh - ch - 16, 76));
    let left = r.left;
    if (left + cw > vw - 14) left = vw - cw - 14;
    if (left < 14) left = 14;
    card.style.left = Math.round(left) + 'px';
    card.style.top = Math.round(top) + 'px';
  }

  function renderV4TourStep() {
    const card = document.getElementById('cmisGuideTourCard');
    clearSpotlight();
    if (!activeV4Tour || !card || !core) return;
    const steps = V4_TOURS[activeV4Tour.id] || [];
    if (!steps.length || activeV4Tour.idx < 0 || activeV4Tour.idx >= steps.length) {
      stopV4Tour();
      return;
    }
    const step = steps[activeV4Tour.idx];
    const navOpts = {};
    if (step.devicesSubView) navOpts.devicesSubView = step.devicesSubView;
    if (step.monitoringView) navOpts.monitoringView = step.monitoringView;
    if (step.alertsSubTab) navOpts.alertsSubTab = step.alertsSubTab;
    if (step.unitsSubView) navOpts.unitsSubView = step.unitsSubView;
    if (step.settingsSubTab) navOpts.settingsSubTab = step.settingsSubTab;
    if (step.pillar) UX.navigate(step.pillar, navOpts);

    const pct = Math.round(((activeV4Tour.idx + 1) / steps.length) * 100);
    const badgeEl = document.getElementById('cmisTourStepBadge');
    const titleEl = document.getElementById('cmisTourStepTitle');
    const bodyEl = document.getElementById('cmisTourStepBody');
    const dotsEl = document.getElementById('cmisTourDots');
    const fillEl = document.getElementById('uxTourProgressFill');
    const prevBtn = document.getElementById('btnTourPrev');
    const nextBtn = document.getElementById('btnTourNext');

    if (badgeEl) badgeEl.textContent = 'Bước ' + (activeV4Tour.idx + 1) + ' / ' + steps.length;
    if (titleEl) titleEl.textContent = step.title;
    if (bodyEl) bodyEl.textContent = step.body;
    if (fillEl) fillEl.style.width = pct + '%';
    if (dotsEl) {
      dotsEl.innerHTML = steps.map(function (_, i) {
        const cls = i < activeV4Tour.idx ? 'is-done' : (i === activeV4Tour.idx ? 'is-on' : '');
        return '<span class="cmis-tour-dot ' + cls + '"></span>';
      }).join('');
    }
    if (prevBtn) prevBtn.disabled = activeV4Tour.idx === 0;
    if (nextBtn) nextBtn.textContent = (activeV4Tour.idx === steps.length - 1) ? 'Hoàn tất' : 'Tiếp theo';

    card.hidden = false;
    setTimeout(function () {
      if (!activeV4Tour) return;
      let targetEl = step.target ? document.querySelector(step.target) : null;
      if (targetEl && targetEl.hidden) targetEl = null;
      if (targetEl) {
        activeSpotlightEl = targetEl;
        targetEl.classList.add('guide-spotlight-active');
        try { targetEl.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'smooth' }); } catch (_) {}
      }
      positionTourCard(targetEl);
    }, 60);
  }

  function startV4Tour(tourId) {
    upgradeGuideModalStructure();
    closeGuideModal();
    const id = V4_TOURS[tourId] ? tourId : 'tour_overview';
    if (id === 'tour_setup_box' && core && core.state.guideQuickStartHidden) {
      core.state.guideQuickStartHidden = false;
      try { localStorage.removeItem('cmis_hide_quickstart'); } catch (_) {}
      core.state.renderSigs['cmisOverviewTab'] = '';
      core.renderCmisOverviewTab();
    }
    activeV4Tour = { id: id, idx: 0 };
    renderV4TourStep();
  }

  function stopV4Tour() {
    activeV4Tour = null;
    clearSpotlight();
    const card = document.getElementById('cmisGuideTourCard');
    if (card) card.hidden = true;
  }

  function syncOverviewGuideButtons() {
    const tBtn = document.getElementById('btnOvStartInteractiveTour');
    if (tBtn && !tBtn.getAttribute('data-v4-bound')) {
      tBtn.setAttribute('data-v4-bound', '1');
      tBtn.onclick = function () { startV4Tour('tour_overview'); };
    }
    const hBtn = document.getElementById('btnOvOpenGuideHub');
    if (hBtn && !hBtn.getAttribute('data-v4-bound')) {
      hBtn.setAttribute('data-v4-bound', '1');
      hBtn.onclick = function () { openFeatureGuide('ALL'); };
    }
  }

  UX.modules.guide = {
    init: function (c) {
      core = c;
      bindThemeListeners();
      upgradeGuideModalStructure();
      syncOverviewGuideButtons();
      syncInlineFeatureGuideBar(true);
      document.addEventListener('keydown', function (ev) {
        const tag = ev.target && ev.target.tagName ? ev.target.tagName.toLowerCase() : '';
        const inField = tag === 'input' || tag === 'textarea' || tag === 'select';
        if (activeV4Tour) {
          if (ev.key === 'ArrowRight') {
            ev.preventDefault();
            const b = document.getElementById('btnTourNext');
            if (b) b.click();
          } else if (ev.key === 'ArrowLeft') {
            ev.preventDefault();
            const b = document.getElementById('btnTourPrev');
            if (b) b.click();
          } else if (ev.key === 'Escape') {
            stopV4Tour();
          }
          return;
        }
        if (!inField && (ev.key === '?' || ev.key === 'F1')) {
          ev.preventDefault();
          openGuideModal();
        }
      });
    },
    onNavigate: function () {
      syncOverviewGuideButtons();
      syncInlineFeatureGuideBar(false);
    },
    onRenderAll: function () {
      syncOverviewGuideButtons();
      syncInlineFeatureGuideBar(false);
    },
    openGuide: openGuideModal,
    openFeatureGuide: openFeatureGuide,
    closeGuide: closeGuideModal,
    setGuideTab: setGuideModalTab,
    toggleInlineFeatureBar: function (forceExpand) {
      const next = typeof forceExpand === 'boolean' ? forceExpand : !isInlineGuideExpanded();
      setInlineGuideExpanded(next);
      syncInlineFeatureGuideBar(true);
      return next;
    },
    startTour: startV4Tour,
    stopTour: stopV4Tour,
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
    getCompletedTours: loadCompletedTours,
    getTours: function () { return V4_TOURS; },
    getPlaybooks: function () { return V4_PLAYBOOKS; },
    getContexts: function () { return V4_CONTEXT_GUIDES; },
    getFeatureGuides: function () { return V4_FEATURE_GUIDES; }
  };

  if (typeof document !== 'undefined' && document.documentElement) {
    bindThemeListeners();
  }
})();
