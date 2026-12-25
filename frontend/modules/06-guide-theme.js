/* ============================================================================
 * MODULE 6: THEME MANAGER (LIGHT / DARK / AUTO) & COMPLETE v4.0.0 GUIDED HELP
 * - Synchronizes Light / Dark / System-Auto theme cleanly across Portal + Localhost iframes
 * - Aligns 100% of Contextual Guides, 5 Interactive Spotlight Tours, Categorized Playbooks,
 *   and Interactive Pre-flight Checklist with the 6-Pillar CMIS v4.0.0 Architecture
 * - Enforces WCAG 2.2 AA contrast & RBAC awareness (Viewer / Operator / Admin)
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
  const DEFAULT_LIGHT_MIGRATED_KEY = 'cmis_default_light_v2';
  const CHECKLIST_KEY = 'cmis_v4_deploy_checklist';
  const COMPLETED_TOURS_KEY = 'cmis_v4_completed_tours';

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
    const loginPane = document.querySelector('#loginView .cmis-login-pane');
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

  // ==================== 2. COMPLETE v4.0.0 CONTEXTUAL GUIDES ====================
  const V4_CONTEXT_GUIDES = {
    overview: {
      title: '1. Tổng quan vận hành',
      tips: [
        'Theo dõi Lộ trình 4 bước trên đầu trang: màu Xanh lá là Đã xong, màu Xanh dương là Bước cần làm ngay, màu Xám là Bước chờ.',
        'Nhấp vào 4 thẻ số liệu hoặc tên Tỉnh/Thành để mở thẳng danh sách Thiết bị, Giám sát hoặc Cảnh báo tương ứng.',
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
        'Giao Người phụ trách ngay trong Vùng: tài khoản được chọn chỉ thấy và điều khiển TV Box thuộc vùng đó.'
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
        'Thanh bộ lọc chung phía trên (Tỉnh, Xã, Trường, Phân hiệu, Phần mềm, Trạng thái, Từ khóa) tự giữ nguyên khi chuyển giữa Bản đồ, Sơ đồ LAN/Ma trận và TV Wall.',
        'Màn hình trực tiếp (TV Wall) mặc định TẮT luồng ngầm để tối ưu hiệu năng 5.000+ Box — chỉ bật theo yêu cầu (Chụp 1 ảnh hoặc Trực tiếp 90s).',
        'Bấm "Mở trong mục Thiết bị" ngay trên thanh lọc để chuyển nguyên tập Box đang lọc sang thao tác điều khiển.'
      ],
      ctaLabel: 'Chạy Tour Giám sát & Xử lý sự cố',
      ctaTour: 'tour_control_troubleshoot'
    },
    alerts: {
      title: '5. Cảnh báo & Lịch sử hoạt động',
      tips: [
        'Tab "Cảnh báo & Chẩn đoán" tự phát hiện 6 nhóm lỗi kèm nguyên nhân, cách khắc phục và nút mở thẳng Chi tiết Box hoặc Sơ đồ LAN.',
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
        'Chọn chế độ giao diện Sáng / Tối / Tự động theo máy để làm việc thoải mái cả ban ngày lẫn phòng trực 24/7.',
        'Nhấp vào bảng màu quy ước trạng thái bước để nắm nhanh ý nghĩa màu sắc trên toàn hệ thống.'
      ],
      ctaLabel: 'Chạy Tour 6 menu chuẩn',
      ctaTour: 'tour_overview'
    },
    system: {
      title: '6. Cài đặt › Hệ thống & OTA (Quản trị viên)',
      tips: [
        'Quản lý tên miền truy cập từ xa, cấu hình thông báo cảnh báo (Email/Telegram/Webhook), sao lưu dữ liệu và tự động cập nhật Server từ GitHub.',
        'Các cài đặt mật khẩu cá nhân đã được tách gọn sang tab "Tài khoản của tôi" để tránh trùng lặp.',
        'Mọi thao tác nguy hiểm trên hệ thống đều có hộp thoại cảnh báo đỏ yêu cầu xác nhận rõ ràng.'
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

  // ==================== 3. 5 ACCURATE v4.0.0 INTERACTIVE SPOTLIGHT TOURS ====================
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
        title: 'Tìm và mở bất kỳ TV Box nào trong ≤ 3 thao tác (Ctrl+K)',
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
        body: 'Tab 1 (Điều khiển nhanh & Màn hình theo yêu cầu), Tab 2 (Giao diện gốc Localhost 1:1), Tab 3 (Sửa cấu hình giữ mật khẩu + Cập nhật APK OTA), Tab 4 (Thông số & Lịch sử lệnh riêng Box).'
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
        body: 'Bấm "+ Tạo Trường mới" và nhập mỗi dòng 1 phân hiệu theo mẫu: "Tên Phân hiệu | Tỉnh/Thành | Phường/Xã". Hệ thống tự tạo đủ danh mục Tỉnh/Xã tương ứng.'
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
        title: 'Bước 3: Bật Trợ năng (1 bước) & Nạp quyền cập nhật ngầm',
        body: 'Mở Tab "3. Cấu hình & Cập nhật" để bấm "Bật Trợ năng (1 bước)" hoặc chạy file Cai_Dat_TVBox_1_Lan_Vinh_Vien khi xuất kho (cấp Device Owner không cần Root).'
      },
      {
        pillar: 'overview',
        target: '#main-tab-overview',
        title: 'Bước 4: Cắm điện tại trường là tự trực 24/7',
        body: 'Ngay khi TV Box tại trường có mạng, cấu hình chờ tự động đồng bộ xuống máy và chuyển trạng thái Xanh trực tuyến trên bảng Tổng quan.'
      }
    ],
    tour_control_troubleshoot: [
      {
        pillar: 'monitoring',
        monitoringView: 'geo',
        target: '#cmisMonFilterBar',
        title: 'Bước 1: Lọc phạm vi một lần trên Thanh lọc chung Giám sát',
        body: 'Chọn Tỉnh, Xã, Trường, Phân hiệu hoặc trạng thái "Có cảnh báo / Đang tắt" để khoanh vùng nhanh giữa hàng nghìn TV Box.'
      },
      {
        pillar: 'monitoring',
        monitoringView: 'lan',
        target: '#uxMonLanSubWrap',
        title: 'Bước 2: Xem Sơ đồ dây LAN, Ma trận 5.000+ Box & Kiến trúc',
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
        title: 'Bước 4: Chẩn đoán sự cố & Xử lý trực tiếp từ Cảnh báo',
        body: 'Vào 5. Cảnh báo để xem nguyên nhân lỗi, bấm "Điều khiển Box" mở thẳng máy bị lỗi hoặc chuyển sang "Lịch sử lệnh & Hoạt động" để đối soát.'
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

  // ==================== 4. CATEGORIZED PLAYBOOKS (10 CHUYÊN ĐỀ CHUẨN v4.0.0) ====================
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
      tag: 'Mới · Chuẩn v4.0.0',
      keywords: '6 menu v4.0.0 chi tiet thiet bi 4 tab dieu khien hang loat ngu canh bo loc chung giam sat quay lui legacy',
      title: '0. Cách sử dụng 6 Menu mới, Chi tiết 4 Tab & Điều khiển hàng loạt theo ngữ cảnh',
      html:
        '<ol>' +
          '<li><b>6 Menu phẳng cố định:</b> <code>1. Tổng quan</code> → <code>2. Thiết bị</code> → <code>3. Đơn vị</code> → <code>4. Giám sát</code> → <code>5. Cảnh báo</code> → <code>6. Cài đặt</code>. Không còn các tab phụ trùng lặp.</li>' +
          '<li><b>1 Không gian Chi tiết thiết bị 4 tab:</b> Chọn Box ở bất kỳ đâu cũng mở chung 4 tab: <b>1. Điều khiển</b> (lệnh nhanh + màn hình theo yêu cầu) · <b>2. Giao diện gốc 1:1</b> (<code>/box/001/</code>) · <b>3. Cấu hình &amp; Cập nhật</b> (sửa tài khoản giữ mật khẩu cũ + cập nhật APK OTA) · <b>4. Lịch sử &amp; Kỹ thuật</b> (thông số mạng, quyền nguồn và lịch sử lệnh riêng Box).</li>' +
          '<li><b>Điều khiển hàng loạt theo ngữ cảnh:</b> Vào <b>2. Thiết bị</b>, tích chọn từ 1 Box trở lên ở cột trái hoặc Bảng 5.000+ máy → <b>Thanh Điều khiển hàng loạt</b> tự ghim phía trên. Bỏ chọn là tự ẩn gọn.</li>' +
          '<li><b>Giám sát 1 bộ lọc chung:</b> Trong <b>4. Giám sát</b>, chọn Tỉnh/Xã/Trường/Phân hiệu/Trạng thái 1 lần rồi chuyển tự do giữa Bản đồ GPS, Sơ đồ LAN/Ma trận và TV Wall mà không cần lọc lại.</li>' +
        '</ol>',
      actionLbl: 'Chạy Tour 6 menu mới',
      actionFn: function () { closeGuideModal(); startV4Tour('tour_v4_workflow'); }
    },
    {
      id: 'pb_accessibility_1step',
      cat: 'setup',
      tag: 'Bắt buộc · 1 bước',
      keywords: 'bat tro nang 1 buoc accessibility khong can root bat buoc remote tv',
      title: '1. Bật Trợ năng TV Box trong 1 bước (Bắt buộc — Không cần Root)',
      html:
        '<ol>' +
          '<li><b>Ngay trên TV Box:</b> Khi chưa bật Trợ năng, ứng dụng hiện rõ cảnh báo bắt buộc. Bấm <b>OK</b> trên Remote vào nút <b>Bật Trợ năng ngay (1 bước)</b> rồi gạt sang <b>BẬT (ON)</b> — ứng dụng tự mở lại ngay.</li>' +
          '<li><b>Hoặc gửi lệnh từ Web Tổng:</b> Mở Box trong <b>2. Thiết bị → Tab 3. Cấu hình &amp; Cập nhật</b> → bấm <b>Bật Trợ năng (1 bước)</b> để màn hình TV tại trường mở sẵn đúng mục Trợ năng.</li>' +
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
          '<li><b>Bước 1 — Tạo Trường &amp; Phân hiệu:</b> Vào <b>3. Đơn vị</b> tạo Trường (hỗ trợ nhiều phân hiệu khác Tỉnh/Xã).</li>' +
          '<li><b>Bước 2 — Cắm mạng &amp; Bật Trợ năng TV:</b> Cắm điện, mạng LAN/Wi-Fi và gạt BẬT Trợ năng trên TV Box (hoặc chạy bộ mở khóa Device Owner khi xuất kho).</li>' +
          '<li><b>Bước 3 — Setup đầy đủ thông tin:</b> Bấm <b>+ Setup Box</b> trên thanh đỉnh, điền đủ 4 cấp đơn vị, tên Box, vị trí lắp đặt, hệ thống (Đón Trả / Điểm Danh / PALUZZ), tài khoản &amp; mật khẩu trường.</li>' +
          '<li><b>Bước 4 — Vận hành 24/7:</b> Cắm đầu đọc thẻ USB hoặc kết nối máy Khuôn mặt/Vân tay cùng mạng LAN; kiểm tra trạng thái Xanh trực tuyến trên <b>1. Tổng quan</b>.</li>' +
        '</ol>',
      actionLbl: 'Mở + Setup Box ngay',
      actionFn: function () { closeGuideModal(); if (core.canUserMinRole('operator')) core.openQuickSetupModal({ addNew: true }); }
    },
    {
      id: 'pb_device_owner',
      cat: 'setup',
      tag: 'Thay Root 100%',
      keywords: 'root device owner mo khoa 1 lan vinh vien cap nhat ngam khong hoi hop thoai tat bat nguon khoi dong lai cung',
      title: '3. Mở khóa Device Owner 1 lần (Tự cập nhật APK ngầm & Khởi động lại cứng)',
      html:
        '<p>Không cần up ROM Root rủi ro treo logo khi triển khai số lượng lớn:</p>' +
        '<ul>' +
          '<li>Chạy 1 lần file <code>Cai_Dat_TVBox_1_Lan_Vinh_Vien</code> (.bat trên Windows / .command trên Mac) trong thư mục <code>Server_TrungTam</code> khi xuất kho để cấp quyền <b>Device Owner chính chủ Google</b>.</li>' +
          '<li><b>Lợi ích vĩnh viễn:</b> Tự cập nhật APK mới ngầm 100% không hiện bảng hỏi Cập nhật/Hủy; tắt bật nguồn cứng từ xa tự vào thẳng phần mềm; trạng thái báo <code>Chưa Root · Device Owner</code>.</li>' +
          '<li>Với Box đã Root sẵn, bấm <b>Mở khóa quyền Root/Nguồn</b> trong <b>Tab 3. Cấu hình &amp; Cập nhật</b> của Chi tiết thiết bị.</li>' +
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
          '<li>Vào <b>3. Đơn vị</b> → bấm <b>+ Tạo Trường mới</b>. Có thể để trống xã trụ sở và nhập nhiều phân hiệu theo mẫu: <code>Cơ sở Cầu Giấy | Hà Nội | Phường Cầu Giấy</code>, mỗi cơ sở một dòng.</li>' +
          '<li><b>Trục Theo Trường:</b> Gom toàn bộ cơ sở liên tỉnh về đúng 1 nút Trường để theo dõi tổng và phát lệnh toàn trường.</li>' +
          '<li><b>Trục Theo Địa bàn:</b> Mỗi Xã chỉ hiển thị đúng phân hiệu đóng tại Xã đó — không nhân bản nút Trường, không lệch số liệu.</li>' +
        '</ul>',
      actionLbl: 'Mở mục 3. Đơn vị',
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
          '<li><b>PM Quẹt thẻ (CardReader · cổng <code>:8686</code> · nhãn Xanh dương sáng):</b> Dành cho TV Box cắm trực tiếp 1–5 <b>Đầu đọc thẻ từ/RFID USB</b> tại cổng trường (Đón Trả / Điểm Danh / PALUZZ Web).</li>' +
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
          '<li>Dán trực tiếp các cột từ Excel (<code>MAC / Mã Box</code>, <code>Tỉnh</code>, <code>Xã</code>, <code>Tên Trường</code>, <code>Phân hiệu</code>, <code>Vị trí</code>, <code>Hệ thống</code>, <code>Tài khoản</code>, <code>Mật khẩu</code>).</li>' +
          '<li>Các dòng cùng Tên Trường nhưng khác Tỉnh/Xã được tự động gom chung vào 1 Trường chủ quản.</li>' +
          '<li>Luôn bấm <b>Kiểm tra thử</b> trước khi Áp dụng để rà soát lỗi chính tả tên Xã/Tỉnh.</li>' +
        '</ul>',
      actionLbl: 'Mở Nhập Excel / CSV',
      actionFn: function () { closeGuideModal(); if (core.canUserMinRole('operator') && core.openBulkExcelSetupModal) core.openBulkExcelSetupModal(); }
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
          '<li><b>Ứng dụng treo sau nhiều ngày chạy liên tục:</b> Ưu tiên <b>Mở lại App</b> (3 giây); nếu cần làm mới phần cứng hãy bấm <b>Khởi động lại nguồn cứng</b> (35–50 giây, có hộp thoại xác nhận đỏ).</li>' +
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
          '<li><b>Phân quyền đồng nhất:</b> <b>Admin</b> (toàn quyền) · <b>Operator</b> (điều khiển &amp; cài đặt trong phạm vi Tỉnh được giao) · <b>Viewer</b> (chỉ xem toàn bộ trạng thái, đơn vị, sơ đồ, cảnh báo, lịch sử — không thể thay đổi).</li>' +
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
          '<li><b>Lọc & Báo cáo:</b> bộ lọc Vùng có sẵn ở Thiết bị, Bảng 5.000+ máy và Giám sát; <b>Báo cáo khu vực</b> xuất được Excel (CSV).</li>' +
        '</ol>',
      actionLbl: 'Mở Vùng quản lý',
      actionFn: function () { closeGuideModal(); UX.navigate('zones'); }
    }
  ];

  const DEPLOY_CHECKLIST_ITEMS = [
    { id: 'ck_units', label: '1. Đã tạo Trường và đủ các Phân hiệu trong mục 3. Đơn vị' },
    { id: 'ck_unlock', label: '2. Đã bật Trợ năng 1 bước (hoặc nạp quyền Device Owner 10 giây khi xuất kho)' },
    { id: 'ck_setup', label: '3. Đã điền đủ 4 cấp Đơn vị, Vị trí, Hệ thống và Tài khoản trường cho TV Box' },
    { id: 'ck_scanner', label: '4. Đã kiểm tra đầu đọc USB / máy Khuôn mặt / Vân tay báo Xanh trong 2. Thiết bị' },
    { id: 'ck_2fa', label: '5. Đã đổi mật khẩu mặc định và bật Xác thực 2 lớp (2FA) trong 6. Cài đặt' }
  ];

  // ==================== 5. GUIDE MODAL 3-TAB ASSISTANT & TOUR ENGINE ====================
  let activeGuideTab = 'now'; // 'now' | 'tours' | 'playbooks'
  let activeGuideCat = 'ALL';
  let activeV4Tour = null;
  let activeSpotlightEl = null;
  let guideSearchTimer = null;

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

  function buildLiveSystemSmartHint() {
    if (!core || !core.state.overview) return '';
    const ov = core.state.overview;
    const devs = ov.devices || [];
    const noA11y = devs.filter(function (d) { return d.online && d.accessibilityKnown && !d.accessibilityEnabled; }).length;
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
    const noA11y = devs.filter(function (d) { return d.online && d.accessibilityKnown && !d.accessibilityEnabled; });
    const unassigned = devs.filter(function (d) { return !d.branchId; });
    const offline = devs.filter(function (d) { return !d.online; });

    const items = [];
    if (!schools.length && canOp) {
      items.push({ cls: 'is-warn', text: 'Chưa có Trường / Phân hiệu nào trong hệ thống.', btnId: 'btnAdvGoUnits', btnLbl: 'Tạo Trường ngay' });
    }
    if (noA11y.length > 0) {
      items.push({ cls: 'is-warn', text: 'Có ' + noA11y.length + ' TV Box đang bật nhưng chưa bật Trợ năng (bắt buộc).', btnId: 'btnAdvGoA11y', btnLbl: 'Mở Box để bật 1 bước' });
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
      return '<div class="ux-advisor-item ' + it.cls + '"><span>' + core.escHtml(it.text) + '</span>' +
        '<button type="button" class="btn btn-sm btn-primary" id="' + it.btnId + '">' + core.escHtml(it.btnLbl) + '</button></div>';
    }).join('') + '</div>';
  }

  function setGuideModalTab(tabName) {
    activeGuideTab = ['now', 'tours', 'playbooks'].includes(tabName) ? tabName : 'now';
    document.querySelectorAll('#uxGuideTabsBar [data-ux-gtab]').forEach(function (btn) {
      const isAct = btn.getAttribute('data-ux-gtab') === activeGuideTab;
      btn.classList.toggle('is-active', isAct);
      btn.setAttribute('aria-selected', isAct ? 'true' : 'false');
    });
    const pNow = document.getElementById('uxGuidePaneNow');
    const pTours = document.getElementById('uxGuidePaneTours');
    const pPbs = document.getElementById('uxGuidePanePlaybooks');
    if (pNow) pNow.hidden = activeGuideTab !== 'now';
    if (pTours) pTours.hidden = activeGuideTab !== 'tours';
    if (pPbs) pPbs.hidden = activeGuideTab !== 'playbooks';
  }

  function renderTourGridCards() {
    const toursGrid = document.querySelector('#cmisGuideModal .cmis-guide-tours-grid');
    if (!toursGrid) return;
    const doneMap = loadCompletedTours();
    const specs = [
      { id: 'tour_overview', title: 'Tour 1: Toàn cảnh 6 Menu mới (60 giây)', steps: '6 bước', tagCls: 'tag-info', desc: 'Làm quen nhanh 6 phân hệ phẳng, tìm kiếm Ctrl+K, Chi tiết 4 tab, Giám sát & Cài đặt RBAC.' },
      { id: 'tour_v4_workflow', title: 'Tour 2: Chi tiết 4 Tab & Lệnh hàng loạt', steps: '4 bước', tagCls: 'tag-info', desc: 'Cách thao tác 4 tab của 1 Box và tích chọn nhiều Box để bật Thanh Điều khiển hàng loạt.' },
      { id: 'tour_multiprov', title: 'Tour 3: Trường có Phân hiệu đa Tỉnh / Xã', steps: '4 bước', tagCls: 'tag-ok', desc: 'Tạo 1 Trường liên tỉnh không trùng lặp trên cây 2 trục và gán Box 2 chiều chuẩn xác.' },
      { id: 'tour_setup_box', title: 'Tour 4: Cài mới 4 bước & Mở khóa không Root', steps: '4 bước', tagCls: 'tag-warn', desc: 'Quy trình xuất kho, bật Trợ năng 1 bước, nạp Device Owner và setup trọn gói theo MAC / Mã 6 số.' },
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

    const ctxBox = document.getElementById('cmisGuideContextualBox');
    const toursGrid = modal.querySelector('.cmis-guide-tours-grid');
    const searchInput = document.getElementById('cmisGuideSearchInput');
    const pbList = document.getElementById('cmisGuidePlaybookList');

    // Tạo thanh 3 Tab gọn cho Trung tâm Hướng dẫn (Việc cần làm ngay | Chỉ từng nút | Cẩm nang & Checklist)
    if (ctxBox && !document.getElementById('uxGuideTabsBar')) {
      const tabsBar = document.createElement('div');
      tabsBar.id = 'uxGuideTabsBar';
      tabsBar.className = 'ux-guide-tabs';
      tabsBar.setAttribute('role', 'tablist');
      tabsBar.innerHTML =
        '<button type="button" role="tab" class="ux-guide-tab is-active" data-ux-gtab="now" aria-selected="true">1. Việc cần làm ngay</button>' +
        '<button type="button" role="tab" class="ux-guide-tab" data-ux-gtab="tours" aria-selected="false">2. Chỉ từng nút (6 Tour)</button>' +
        '<button type="button" role="tab" class="ux-guide-tab" data-ux-gtab="playbooks" aria-selected="false">3. Cẩm nang &amp; Checklist</button>';
      ctxBox.parentNode.insertBefore(tabsBar, ctxBox);

      const paneNow = document.createElement('div');
      paneNow.id = 'uxGuidePaneNow';
      const paneTours = document.createElement('div');
      paneTours.id = 'uxGuidePaneTours';
      paneTours.hidden = true;
      const panePlaybooks = document.createElement('div');
      panePlaybooks.id = 'uxGuidePanePlaybooks';
      panePlaybooks.hidden = true;

      tabsBar.insertAdjacentElement('afterend', paneNow);
      paneNow.insertAdjacentElement('afterend', paneTours);
      paneTours.insertAdjacentElement('afterend', panePlaybooks);

      // Di chuyển các khu vực sẵn có vào đúng 3 pane (0 mất ID gốc, 0 phá tương thích)
      paneNow.appendChild(ctxBox);
      const goalBox = document.createElement('div');
      goalBox.id = 'uxGuideGoalBox';
      goalBox.innerHTML =
        '<b style="font-size:0.84rem;display:block;margin-bottom:4px">Bạn đang muốn làm gì ngay bây giờ?</b>' +
        '<div class="ux-goal-grid">' +
          '<button type="button" class="ux-goal-card" data-ux-goal="setup"><b>Lắp mới 1 TV Box từ đầu</b><span>Mở quy trình 4 bước &amp; Setup Box</span></button>' +
          '<button type="button" class="ux-goal-card" data-ux-goal="multiprov"><b>Tạo Trường nhiều Phân hiệu đa Tỉnh/Xã</b><span>Xem cách gộp 1 Trường không trùng lặp</span></button>' +
          '<button type="button" class="ux-goal-card" data-ux-goal="bulk"><b>Điều khiển nhiều Box cùng lúc</b><span>Hướng dẫn chọn nhiều &amp; Thanh hàng loạt</span></button>' +
          '<button type="button" class="ux-goal-card" data-ux-goal="fix"><b>Xử lý Box mất mạng / rớt máy quét</b><span>Mở quy trình chẩn đoán &amp; khắc phục nhanh</span></button>' +
        '</div>';
      paneNow.appendChild(goalBox);
      const wiringCard = document.createElement('div');
      wiringCard.id = 'uxGuideWiringBanner';
      wiringCard.className = 'ux-wiring-banner-card';
      wiringCard.style.marginTop = '12px';
      wiringCard.innerHTML =
        '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:6px">' +
          '<b style="font-size:0.83rem">Sơ đồ minh họa đấu nối vật lý chuẩn tại cổng trường &amp; đồng bộ Web Tổng</b>' +
          '<span class="tag tag-info">4 tầng chuẩn CMIS</span>' +
        '</div>' +
        '<img src="/frontend/public/illustrations/wiring-guide-banner.svg" alt="Sơ đồ đấu nối vật lý chuẩn CMIS" style="width:100%;height:auto;display:block;border-radius:9px;border:1px solid var(--border)">';
      paneNow.appendChild(wiringCard);
      goalBox.querySelectorAll('[data-ux-goal]').forEach(function (btn) {
        btn.addEventListener('click', function () {
          const g = btn.getAttribute('data-ux-goal');
          if (g === 'setup') startV4Tour('tour_setup_box');
          else if (g === 'multiprov') startV4Tour('tour_multiprov');
          else if (g === 'bulk') startV4Tour('tour_v4_workflow');
          else if (g === 'fix') startV4Tour('tour_control_troubleshoot');
        });
      });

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

    // Thêm thanh lọc chủ đề cẩm nang + bảng Checklist triển khai trong Tab 3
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

    // Gắn lại sự kiện các nút mở hướng dẫn & nút Tour để luôn dùng phiên bản v4.0.0 chuẩn xác
    const rebindBtn = function (id, fn) {
      const el = document.getElementById(id);
      if (!el) return;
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
        '<span>' + core.escHtml(it.label) + '</span>' +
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
    if (!mount || !core) return;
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
          '<span>' + core.escHtml(pb.title) + '</span>' +
          '<span class="tag tag-info" style="font-size:0.68rem;flex-shrink:0">' + core.escHtml(pb.tag) + '</span>' +
        '</summary>' +
        '<div class="cmis-playbook-body">' +
          pb.html +
          (pb.actionLbl
            ? ('<div style="margin-top:9px"><button type="button" class="btn btn-sm btn-primary" data-v4-pb-act="' + core.escHtml(pb.id) + '">' + core.escHtml(pb.actionLbl) + '</button></div>')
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

  function openGuideModal(initialSearch) {
    upgradeGuideModalStructure();
    stopV4Tour();
    const modal = document.getElementById('cmisGuideModal');
    if (!modal || !core) return;
    const ctxKey = resolveCurrentContextKey();
    const ctx = V4_CONTEXT_GUIDES[ctxKey] || V4_CONTEXT_GUIDES.overview;
    const ctxBox = document.getElementById('cmisGuideContextualBox');
    const smartHint = buildLiveSystemSmartHint();

    if (ctxBox) {
      ctxBox.innerHTML =
        '<div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:6px">' +
          '<b class="ux-guide-ctx-title">Đang xem: ' + core.escHtml(ctx.title) + '</b>' +
          (ctx.ctaTour ? ('<button type="button" class="btn btn-sm btn-primary" id="btnV4GuideCtxTour">' + core.escHtml(ctx.ctaLabel) + '</button>') : '') +
        '</div>' +
        (smartHint ? ('<div class="ux-guide-live-hint">' + core.escHtml(smartHint) + '</div>') : '') +
        buildAdvisorActionsHtml() +
        '<ul style="margin:6px 0 0;padding-left:18px;font-size:0.81rem;line-height:1.54">' +
          ctx.tips.map(function (t) { return '<li>' + core.escHtml(t) + '</li>'; }).join('') +
        '</ul>';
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
          core.state.healthFilter = 'ALERT';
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
          core.state.healthFilter = 'OFFLINE';
          UX.navigate('devices', { devicesSubView: 'CONSOLE' });
        };
      }
    }

    const inp = document.getElementById('cmisGuideSearchInput');
    const qInit = typeof initialSearch === 'string' ? initialSearch.trim() : '';
    if (inp) inp.value = qInit;
    if (qInit) activeGuideCat = 'ALL';
    document.querySelectorAll('#uxGuideCatBar [data-guide-cat]').forEach(function (b) {
      b.classList.toggle('is-active', b.getAttribute('data-guide-cat') === activeGuideCat);
    });
    renderTourGridCards();
    renderV4Playbooks(qInit);
    renderChecklist();
    setGuideModalTab(qInit ? 'playbooks' : 'now');

    const restoreBtn = document.getElementById('btnGuideRestoreQuickStart');
    if (restoreBtn) restoreBtn.hidden = !core.state.guideQuickStartHidden;
    modal.hidden = false;
    if (inp && qInit) inp.focus();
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

  // Rebind Overview Quick-Start tour button whenever Overview renders
  function syncOverviewGuideButtons() {
    const tBtn = document.getElementById('btnOvStartInteractiveTour');
    if (tBtn && !tBtn.getAttribute('data-v4-bound')) {
      tBtn.setAttribute('data-v4-bound', '1');
      tBtn.onclick = function () { startV4Tour('tour_overview'); };
    }
    const hBtn = document.getElementById('btnOvOpenGuideHub');
    if (hBtn && !hBtn.getAttribute('data-v4-bound')) {
      hBtn.setAttribute('data-v4-bound', '1');
      hBtn.onclick = function () { openGuideModal(); };
    }
  }

  UX.modules.guide = {
    init: function (c) {
      core = c;
      bindThemeListeners();
      upgradeGuideModalStructure();
      syncOverviewGuideButtons();
      // Bind keyboard navigation for v4 Tour (ArrowLeft/ArrowRight/Escape) & Guide shortcut (? / F1)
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
    onRenderAll: function () {
      syncOverviewGuideButtons();
    },
    openGuide: openGuideModal,
    closeGuide: closeGuideModal,
    setGuideTab: setGuideModalTab,
    startTour: startV4Tour,
    stopTour: stopV4Tour,
    getThemeMode: getStoredThemeMode,
    setThemeMode: applyThemeMode,
    getDensityMode: getStoredDensityMode,
    setDensityMode: applyDensityMode,
    getSidebarStyle: getStoredSidebarStyle,
    setSidebarStyle: applySidebarStyle,
    getDesignSystemState: function () {
      return {
        themeMode: getStoredThemeMode(),
        resolvedTheme: document.documentElement.getAttribute('data-theme') || 'light',
        density: getStoredDensityMode(),
        sidebarStyle: getStoredSidebarStyle()
      };
    },
    getCompletedTours: loadCompletedTours,
    getTours: function () { return V4_TOURS; },
    getPlaybooks: function () { return V4_PLAYBOOKS; },
    getContexts: function () { return V4_CONTEXT_GUIDES; }
  };

  if (typeof document !== 'undefined' && document.documentElement) {
    bindThemeListeners();
  }
})();
