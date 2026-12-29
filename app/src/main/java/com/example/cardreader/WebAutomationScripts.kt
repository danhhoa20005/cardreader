package com.example.cardreader

import org.json.JSONObject

/**
 * Kịch bản tự động hóa cho WebView giữ nguyên 100% luồng nghiệp vụ gốc (mở menu góc phải trên -> kiểm tra nội dung popup
 * đăng nhập/đăng ký hoặc thông tin người dùng -> tự đăng nhập / đóng popup nếu trùng user / đăng xuất & đăng nhập lại nếu khác user),
 * đồng thời bổ sung escape an toàn bằng [JSONObject.quote] và cầu nối báo trạng thái lên cổng điều khiển LAN.
 */
object WebAutomationScripts {

    fun buildAutoLoginScript(
        username: String,
        password: String,
        autoRouteAfterLogin: String = ""
    ): String {
        val safeUser = JSONObject.quote(username)
        val safePass = JSONObject.quote(password)
        val safeRoute = JSONObject.quote(autoRouteAfterLogin.trim())

        return """
            (function() {
                const TARGET_USER = $safeUser;
                const TARGET_PASS = $safePass;
                const AUTO_ROUTE = $safeRoute;

                function sleep(ms) {
                    return new Promise(resolve => setTimeout(resolve, ms));
                }

                function notifyBridge(method, a, b) {
                    try {
                        if (window.CardReaderBridge && typeof window.CardReaderBridge[method] === 'function') {
                            if (b !== undefined) {
                                window.CardReaderBridge[method](String(a || ''), String(b || ''));
                            } else {
                                window.CardReaderBridge[method](String(a || ''));
                            }
                        }
                    } catch (_) {}
                }

                function triggerReactClickAt(x, y) {
                    const opts = {
                        bubbles: true,
                        cancelable: true,
                        view: window,
                        clientX: x,
                        clientY: y,
                        screenX: x,
                        screenY: y,
                        button: 0,
                        buttons: 1
                    };
                    const el = document.elementFromPoint(x, y) || document.body;
                    el.dispatchEvent(new PointerEvent('pointerdown', opts));
                    el.dispatchEvent(new MouseEvent('mousedown', opts));
                    el.dispatchEvent(new MouseEvent('click', opts));
                }

                function triggerReactClick(element) {
                    if (!element) return;
                    const rect = element.getBoundingClientRect();
                    if (rect.width > 0 && rect.height > 0) {
                        const x = rect.left + rect.width / 2;
                        const y = rect.top + rect.height / 2;
                        triggerReactClickAt(x, y);
                    } else if (typeof element.click === 'function') {
                        element.click();
                    }
                }

                function setReactInputValue(input, value) {
                    if (!input) return;
                    input.focus();
                    const nativeInputValueSetter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value").set;
                    nativeInputValueSetter.call(input, value);
                    input.dispatchEvent(new Event('input', { bubbles: true }));
                    input.dispatchEvent(new Event('change', { bubbles: true }));
                    input.dispatchEvent(new Event('blur', { bubbles: true }));
                }

                function navigateAfterLoginIfConfigured(isScannerAccount, justSubmittedLogin) {
                    // Tài khoản quẹt thẻ chuyên dụng (laTkQuetThe) chỉ có route duy nhất là /check-in-out
                    if (isScannerAccount) return;
                    if (!AUTO_ROUTE || !AUTO_ROUTE.startsWith('/')) return;
                    const currentPath = window.location.pathname || '/';
                    const isAtEntryOrRoot = currentPath === '/' ||
                        currentPath === '' ||
                        currentPath === '/login' ||
                        currentPath === '/dang-nhap';
                    if ((justSubmittedLogin || isAtEntryOrRoot) && currentPath !== AUTO_ROUTE) {
                        window.location.href = AUTO_ROUTE;
                    }
                }

                function clearStoredAuthQuietly() {
                    try {
                        localStorage.removeItem('session');
                        localStorage.removeItem('accessToken');
                        localStorage.removeItem('user');
                        localStorage.removeItem('log_in_as_user');
                        localStorage.removeItem('phan_hieu');
                        localStorage.removeItem('__cardreader_login_user');
                        sessionStorage.clear();
                    } catch (_) {}
                }

                function rememberBoundLoginUser(userLower) {
                    try {
                        if (userLower) {
                            localStorage.setItem('__cardreader_login_user', userLower);
                        }
                    } catch (_) {}
                }

                /**
                 * Kiểm tra trực tiếp phiên đăng nhập trong localStorage (chuẩn của dontrahs.com, diemdanhhs.com, paluzz.com).
                 * Tách biệt rõ các trường mã đăng nhập (username/email/phone) với tên hiển thị của trường (u.name)
                 * để 1 tài khoản đăng nhập đồng thời trên 2–20+ TV Box cùng cắm chung Switch mạng mà KHÔNG BAO GIỜ
                 * bấm nhầm vào nút "Đăng xuất" hay tự đăng xuất vòng lặp!
                 */
                function inspectActiveStoredSession() {
                    try {
                        const token = (localStorage.getItem('accessToken') || '').trim();
                        const boundUser = (localStorage.getItem('__cardreader_login_user') || '').trim().toLowerCase();
                        const rawUser = localStorage.getItem('user');
                        const rawSession = localStorage.getItem('session');
                        const u = rawUser ? (JSON.parse(rawUser) || {}) : {};
                        const s = rawSession ? (JSON.parse(rawSession) || {}) : {};
                        const su = (s && s.user) ? s.user : {};
                        const effectiveToken = token || (s && s.accessToken ? String(s.accessToken).trim() : '');
                        const loginIds = [
                            u.username, u.userName, u.tai_khoan, u.ten_dang_nhap, u.email, u.phone, u.sdt,
                            su.username, su.userName, su.tai_khoan, su.ten_dang_nhap, su.email, su.phone, su.sdt
                        ]
                            .filter(v => typeof v === 'string' && v.trim().length > 0)
                            .map(v => v.trim().toLowerCase());
                        const displayNames = [u.name, u.ho_ten, su.name, su.ho_ten]
                            .filter(v => typeof v === 'string' && v.trim().length > 0)
                            .map(v => v.trim().toLowerCase());
                        const isScannerAccount = !!(u.laTkQuetThe || su.laTkQuetThe);
                        return {
                            hasToken: effectiveToken.length > 10,
                            boundUser: boundUser,
                            loginIds: loginIds,
                            displayNames: displayNames,
                            isScannerAccount: isScannerAccount
                        };
                    } catch (_) {
                        return {
                            hasToken: false,
                            boundUser: '',
                            loginIds: [],
                            displayNames: [],
                            isScannerAccount: false
                        };
                    }
                }

                function isSessionMatchingTargetUser(session, targetUserLower) {
                    if (!session || !session.hasToken) return false;
                    if (session.boundUser) {
                        return session.boundUser === targetUserLower;
                    }
                    if (session.loginIds.includes(targetUserLower) || session.displayNames.includes(targetUserLower)) {
                        return true;
                    }
                    // Nếu đối tượng user của tài khoản quẹt thẻ chỉ lưu tên trường mà không lưu mã đăng nhập -> giữ nguyên phiên!
                    return session.loginIds.length === 0;
                }

                function isLogoutOrAccountActionElement(el) {
                    if (!el) return false;
                    const node = (el.closest && el.closest('button, a, [role="button"], [role="menuitem"], li')) || el;
                    const txt = ((node.innerText || node.textContent || '') + ' ' +
                        (node.getAttribute ? (node.getAttribute('aria-label') || '') : '') + ' ' +
                        (node.getAttribute ? (node.getAttribute('title') || '') : '')).trim().toLowerCase();
                    return txt.includes('đăng xuất') ||
                        txt.includes('logout') ||
                        txt.includes('sign out') ||
                        txt.includes('thoát') ||
                        txt.includes('đổi mật khẩu') ||
                        txt.includes('xóa tài khoản');
                }

                function hasVisibleLogoutUiOnPage() {
                    const actionNodes = Array.from(document.querySelectorAll('button, a, [role="button"], [role="menuitem"]'));
                    return actionNodes.some(el => {
                        const rect = el.getBoundingClientRect();
                        if (rect.width <= 0 || rect.height <= 0) return false;
                        const txt = (el.innerText || el.textContent || '').trim().toLowerCase();
                        return txt === 'đăng xuất' || txt === 'logout' || txt === 'sign out';
                    });
                }

                function findTopRightMenuOrLoginButton() {
                    // 1. Ưu tiên tìm đúng nút có chữ "Đăng nhập" / "Login"
                    const directLogin = Array.from(document.querySelectorAll('div, button, a, span')).find(el => {
                        const rect = el.getBoundingClientRect();
                        if (rect.width <= 0 || rect.height <= 0 || el.children.length > 2) return false;
                        if (isLogoutOrAccountActionElement(el)) return false;
                        const txt = (el.innerText || '').trim().toLowerCase();
                        return rect.top < 160 && (txt === 'đăng nhập' || txt === 'login');
                    });
                    if (directLogin) return directLogin;

                    // 2. Tìm nút mở menu hamburger (TUYỆT ĐỐI loại trừ nút "Đăng xuất" của giao diện tài khoản quẹt thẻ!)
                    const candidates = [
                        document.querySelector('[aria-label*="menu" i]'),
                        document.querySelector('svg.lucide-menu')?.closest('button'),
                        document.querySelector('header button'),
                        document.querySelector('nav button'),
                        document.querySelector('header svg')?.closest('button')
                    ].filter(Boolean);

                    for (const btn of candidates) {
                        const r = btn.getBoundingClientRect();
                        if (r.width > 0 && r.height > 0 && !isLogoutOrAccountActionElement(btn)) {
                            return btn;
                        }
                    }

                    const buttons = Array.from(document.querySelectorAll('button, div[role="button"], span[role="button"], svg'));
                    return buttons.find(b => {
                        if (isLogoutOrAccountActionElement(b)) return false;
                        const rect = b.getBoundingClientRect();
                        return rect.top < 100 && rect.right > (window.innerWidth - 120) && rect.width > 0 && rect.height > 0;
                    }) || null;
                }

                async function fillAndSubmitLoginForm() {
                    const clickableElements = Array.from(document.querySelectorAll('button, a, div[role="button"], div[role="tab"], span'));
                    const loginTrigger = clickableElements.find(el => {
                        if (isLogoutOrAccountActionElement(el)) return false;
                        const r = el.getBoundingClientRect();
                        if (r.width <= 0 || r.height <= 0) return false;
                        const t = el.innerText ? el.innerText.toLowerCase().trim() : '';
                        return t === 'đăng nhập' || t === 'login' || t.includes('đăng nhập');
                    });

                    if (loginTrigger && !document.querySelector('input[type="password"]')) {
                        triggerReactClick(loginTrigger);
                        await sleep(1500);
                    }

                    let userInput = document.querySelector(
                        'input#email, input#username, input[type="text"]:not([disabled]), input[type="email"]:not([disabled]), input[type="tel"]:not([disabled]), input:not([type]):not([id="password"]):not([disabled]), input[name*="user" i], input[placeholder*="tài khoản" i], input[placeholder*="đăng nhập" i], input[placeholder*="user" i]'
                    );
                    let passInput = document.querySelector('input#password, input[type="password"]');

                    if (userInput && passInput) {
                        setReactInputValue(userInput, TARGET_USER);
                        setReactInputValue(passInput, TARGET_PASS);
                        await sleep(800);

                        const submitBtn = document.querySelector('button[type="submit"]') ||
                                          Array.from(document.querySelectorAll('button')).find(b => {
                                              if (isLogoutOrAccountActionElement(b)) return false;
                                              const t = b.innerText ? b.innerText.toLowerCase() : '';
                                              return t.includes("đăng nhập") || t.includes("login") || t.includes("xác nhận");
                                          });
                        if (submitBtn) {
                            rememberBoundLoginUser(TARGET_USER.trim().toLowerCase());
                            triggerReactClick(submitBtn);
                            await sleep(2200);
                            const afterSession = inspectActiveStoredSession();
                            notifyBridge('onLoginSubmitted', TARGET_USER, window.location.href);
                            navigateAfterLoginIfConfigured(afterSession.isScannerAccount, true);
                        }
                    }
                }

                async function execute() {
                    if (!TARGET_USER || !TARGET_PASS) return;
                    const targetUserLower = TARGET_USER.trim().toLowerCase();

                    // BƯỚC 0 (QUAN TRỌNG NHẤT): Kiểm tra ngay phiên đăng nhập hiện hữu trong localStorage
                    // Nếu đã đăng nhập đúng tài khoản -> Giữ nguyên phiên 100%, KHÔNG BẤM BẤT KỲ NÚT NÀO trên giao diện
                    // để tuyệt đối không bao giờ chạm vào nút "Đăng xuất" ở góc phải trên của bất kỳ loại tài khoản nào!
                    const activeSession = inspectActiveStoredSession();
                    if (activeSession.hasToken) {
                        if (isSessionMatchingTargetUser(activeSession, targetUserLower)) {
                            rememberBoundLoginUser(targetUserLower);
                            notifyBridge('onLoginSubmitted', TARGET_USER, window.location.href);
                            navigateAfterLoginIfConfigured(activeSession.isScannerAccount, false);
                            return;
                        } else {
                            // Quản trị viên chủ động đổi sang tài khoản trường khác -> xóa localStorage êm ái không bật popup confirm!
                            notifyBridge('onAutomationStarted', TARGET_USER);
                            clearStoredAuthQuietly();
                            window.location.replace('/');
                            return;
                        }
                    }

                    notifyBridge('onAutomationStarted', TARGET_USER);
                    await sleep(1600);

                    // Kiểm tra lại lần nữa sau khi React hydrate xong
                    const hydratedSession = inspectActiveStoredSession();
                    if (hydratedSession.hasToken) {
                        if (isSessionMatchingTargetUser(hydratedSession, targetUserLower)) {
                            rememberBoundLoginUser(targetUserLower);
                            notifyBridge('onLoginSubmitted', TARGET_USER, window.location.href);
                            navigateAfterLoginIfConfigured(hydratedSession.isScannerAccount, false);
                            return;
                        } else {
                            clearStoredAuthQuietly();
                            window.location.replace('/');
                            return;
                        }
                    }

                    // Nếu form đăng nhập đã hiện sẵn trên màn hình thì điền luôn
                    if (document.querySelector('input[type="password"]')) {
                        await fillAndSubmitLoginForm();
                        return;
                    }

                    // Nếu giao diện đã hiển thị nút "Đăng xuất" (trang đã ở trạng thái đăng nhập) -> tuyệt đối không bấm mở menu!
                    if (hasVisibleLogoutUiOnPage()) {
                        rememberBoundLoginUser(targetUserLower);
                        notifyBridge('onLoginSubmitted', TARGET_USER, window.location.href);
                        return;
                    }

                    // Bước 1: Mở menu / nút đăng nhập cụ thể (KHÔNG click tọa độ mù và tuyệt đối loại trừ mọi nút Đăng xuất)
                    const menuBtn = findTopRightMenuOrLoginButton();
                    if (menuBtn && !isLogoutOrAccountActionElement(menuBtn)) {
                        triggerReactClick(menuBtn);
                    }

                    // Bước 2: Đợi popup/menu đăng nhập hiển thị
                    await sleep(1500);
                    await fillAndSubmitLoginForm();
                }

                execute();
            })();
        """.trimIndent()
    }

    fun buildLogoutScript(): String = """
        (function() {
            window.__cardReaderAllowExplicitLogout = true;
            try {
                localStorage.removeItem('session');
                localStorage.removeItem('accessToken');
                localStorage.removeItem('user');
                localStorage.removeItem('log_in_as_user');
                localStorage.removeItem('phan_hieu');
                localStorage.removeItem('__cardreader_login_user');
                sessionStorage.clear();
            } catch (_) {}
            window.location.replace('/');
        })();
    """.trimIndent()

    /**
     * Khóa bảo vệ giao diện Kiosk 24/7 trên Android TV Box:
     * 1. Triệt tiêu toàn bộ hộp thoại trình duyệt (`window.confirm`, `window.alert`, `window.prompt`, `beforeunload`, `window.open`)
     *    để không bao giờ hiện popup "Đăng xuất tài khoản quẹt thẻ khỏi máy này?" hay làm treo luồng nhận thẻ RFID.
     * 2. Chống bấm nhầm nút "Đăng xuất" / "Đổi mật khẩu" trên màn hình TV do Remote D-Pad, phím Tab/Enter của máy quét thẻ
     *    hoặc chạm nhầm trên màn hình cổng trường (chỉ đăng xuất khi quản trị viên chủ động ra lệnh từ trang LAN `:8686` hoặc đổi tài khoản).
     */
    fun buildKioskDialogAndLogoutGuardScript(): String = """
        (function() {
            function reportSuppressed(kind, detail) {
                try {
                    if (window.CardReaderBridge && typeof window.CardReaderBridge.onJsDialogSuppressed === 'function') {
                        window.CardReaderBridge.onJsDialogSuppressed(String(kind || ''), String(detail || ''));
                    }
                } catch (_) {}
            }

            window.confirm = function(msg) {
                reportSuppressed('confirm', msg);
                return false;
            };
            window.alert = function(msg) {
                reportSuppressed('alert', msg);
            };
            window.prompt = function(msg) {
                reportSuppressed('prompt', msg);
                return null;
            };
            window.open = function() {
                return null;
            };
            try {
                window.onbeforeunload = null;
            } catch (_) {}

            if (window.__cardReaderKioskGuardInstalled) return;
            window.__cardReaderKioskGuardInstalled = true;

            function findProtectedLogoutNode(target) {
                if (!target || typeof target.closest !== 'function') return null;
                const node = target.closest('button, a, [role="button"], [role="menuitem"], li');
                if (!node) return null;
                if (typeof node.querySelectorAll === 'function' &&
                    node.querySelectorAll('button, a, [role="menuitem"]').length > 1) {
                    return null;
                }
                const raw = ((node.innerText || node.textContent || '') + ' ' +
                    (node.getAttribute ? (node.getAttribute('aria-label') || '') : '') + ' ' +
                    (node.getAttribute ? (node.getAttribute('title') || '') : '')).replace(/\s+/g, ' ').trim().toLowerCase();
                if (!raw || raw.length > 48) return null;
                const isProtected = raw === 'đăng xuất' ||
                    raw === 'logout' ||
                    raw === 'sign out' ||
                    raw.includes('đăng xuất') ||
                    raw.includes('đổi mật khẩu') ||
                    raw.includes('xóa tài khoản');
                return isProtected ? node : null;
            }

            function disarmLogoutFocusability(root) {
                if (!root || typeof root.querySelectorAll !== 'function') return;
                const candidates = root.querySelectorAll('button, a, [role="button"], [role="menuitem"]');
                for (let i = 0; i < candidates.length; i++) {
                    const el = candidates[i];
                    if (findProtectedLogoutNode(el) === el) {
                        if (el.getAttribute('tabindex') !== '-1') {
                            el.setAttribute('tabindex', '-1');
                        }
                        if (document.activeElement === el && typeof el.blur === 'function') {
                            el.blur();
                        }
                    }
                }
            }

            window.addEventListener('beforeunload', function(e) {
                e.stopImmediatePropagation();
            }, true);

            document.addEventListener('focusin', function(e) {
                if (window.__cardReaderAllowExplicitLogout === true) return;
                const node = findProtectedLogoutNode(e.target);
                if (node && typeof node.blur === 'function') {
                    node.setAttribute('tabindex', '-1');
                    node.blur();
                }
            }, true);

            function blockAccidentalLogoutActivation(e) {
                if (window.__cardReaderAllowExplicitLogout === true) return;
                if (e.type === 'keydown' && e.key !== 'Enter' && e.key !== ' ' && e.keyCode !== 13 && e.keyCode !== 32) {
                    return;
                }
                const node = findProtectedLogoutNode(e.target);
                if (!node) return;
                e.preventDefault();
                e.stopPropagation();
                if (typeof e.stopImmediatePropagation === 'function') {
                    e.stopImmediatePropagation();
                }
                reportSuppressed('kiosk_logout_guard', (node.innerText || node.textContent || 'Đăng xuất').trim());
            }

            window.addEventListener('click', blockAccidentalLogoutActivation, true);
            window.addEventListener('auxclick', blockAccidentalLogoutActivation, true);
            window.addEventListener('keydown', blockAccidentalLogoutActivation, true);

            disarmLogoutFocusability(document);
            if (typeof MutationObserver === 'function' && document.documentElement) {
                const obs = new MutationObserver(function() {
                    disarmLogoutFocusability(document);
                });
                obs.observe(document.documentElement, { childList: true, subtree: true });
            }
        })();
    """.trimIndent()

    fun buildInputFocusTrackerScript(): String = """
        (function() {
            if (window.__cardReaderFocusTrackerInstalled) return;
            window.__cardReaderFocusTrackerInstalled = true;
            function checkEditable(el) {
                if (!el) return false;
                const tag = el.tagName;
                if (tag === 'TEXTAREA' || el.isContentEditable) return true;
                if (tag === 'INPUT') {
                    const type = (el.getAttribute('type') || 'text').toLowerCase();
                    return !['button', 'submit', 'checkbox', 'radio', 'hidden', 'range', 'file'].includes(type);
                }
                return false;
            }
            function report() {
                try {
                    const focused = checkEditable(document.activeElement);
                    if (window.CardReaderBridge && typeof window.CardReaderBridge.onEditableFocusChanged === 'function') {
                        window.CardReaderBridge.onEditableFocusChanged(!!focused);
                    }
                } catch (_) {}
            }
            document.addEventListener('focusin', report, true);
            document.addEventListener('focusout', function() { setTimeout(report, 30); }, true);
            report();
        })();
    """.trimIndent()

    /**
     * Bắt ngay mọi tình huống Server mất mạng / quá tải không nhận kịp (> 6.5s) hoặc đứt cáp quang WAN ngầm
     * (Wi-Fi vẫn còn sóng tới Router nên Android chưa báo mất mạng):
     * - Bọc cả `window.fetch` lẫn `XMLHttpRequest` (axios) cho `POST /api/check-in-out/<cardId>`.
     * - Nếu Server lỗi mạng, trả HTTP >= 500 (500/502/503/504/Cloudflare 520-530), 408, 429 hoặc treo > 6.5 giây không phản hồi kịp:
     *   chuyển ngay mã thẻ về `CardReaderBridge.onOnlineScanNetworkFailed(cardId)` để lưu bền vững xuống Local Flash,
     *   TV Box vẫn nhận thẻ bình thường không gián đoạn và tự đẩy bù khi Server/mạng có lại!
     */
    fun buildOfflineFetchGuardScript(): String = """
        (function() {
            if (window.__cardReaderFetchGuardInstalled) return;
            window.__cardReaderFetchGuardInstalled = true;

            const SLOW_SERVER_TIMEOUT_MS = 6500;
            const recentReported = Object.create(null);

            function reportFailedCardOnce(cardId) {
                if (!cardId) return;
                const now = Date.now();
                if (recentReported[cardId] && (now - recentReported[cardId]) < 2500) return;
                recentReported[cardId] = now;
                try {
                    if (window.CardReaderBridge && typeof window.CardReaderBridge.onOnlineScanNetworkFailed === 'function') {
                        window.CardReaderBridge.onOnlineScanNetworkFailed(String(cardId));
                    }
                } catch (_) {}
            }

            function isRetryableServerOutageStatus(status) {
                const code = Number(status || 0);
                return code === 0 || code === 408 || code === 429 || code >= 500;
            }

            function extractCheckInCardIdFromUrlAndMethod(rawUrl, rawMethod) {
                try {
                    const url = String(rawUrl || '');
                    const method = String(rawMethod || 'GET').toUpperCase();
                    if (method !== 'POST') return '';
                    const marker = '/api/check-in-out/';
                    const idx = url.indexOf(marker);
                    if (idx < 0) return '';
                    const tail = url.substring(idx + marker.length).split('?')[0].split('#')[0].replace(/\/+$/, '');
                    if (!tail || tail === 'ma-the') return '';
                    return decodeURIComponent(tail);
                } catch (_) {
                    return '';
                }
            }

            if (typeof window.fetch === 'function') {
                const rawFetch = window.fetch.bind(window);
                window.__cardReaderRawFetch = rawFetch;

                window.fetch = function(input, init) {
                    const url = typeof input === 'string' ? input : (input && input.url ? String(input.url) : '');
                    const method = (init && init.method) || (input && input.method) || 'GET';
                    const cardId = extractCheckInCardIdFromUrlAndMethod(url, method);
                    if (!cardId) return rawFetch(input, init);

                    let settled = false;
                    const slowTimer = setTimeout(function() {
                        if (!settled) {
                            settled = true;
                            reportFailedCardOnce(cardId);
                        }
                    }, SLOW_SERVER_TIMEOUT_MS);

                    return rawFetch(input, init).then(function(resp) {
                        clearTimeout(slowTimer);
                        if (!settled) {
                            settled = true;
                            if (resp && isRetryableServerOutageStatus(resp.status)) {
                                reportFailedCardOnce(cardId);
                            }
                        }
                        return resp;
                    }, function(err) {
                        clearTimeout(slowTimer);
                        if (!settled) {
                            settled = true;
                            reportFailedCardOnce(cardId);
                        }
                        throw err;
                    });
                };
            }

            if (typeof window.XMLHttpRequest === 'function' && !window.__cardReaderXhrGuardInstalled) {
                window.__cardReaderXhrGuardInstalled = true;
                const origOpen = window.XMLHttpRequest.prototype.open;
                const origSend = window.XMLHttpRequest.prototype.send;
                window.XMLHttpRequest.prototype.open = function(method, url) {
                    try {
                        this.__crCardId = extractCheckInCardIdFromUrlAndMethod(url, method);
                    } catch (_) {
                        this.__crCardId = '';
                    }
                    return origOpen.apply(this, arguments);
                };
                window.XMLHttpRequest.prototype.send = function() {
                    const xhr = this;
                    const cid = xhr.__crCardId || '';
                    if (cid) {
                        let done = false;
                        const t = setTimeout(function() {
                            if (!done) {
                                done = true;
                                reportFailedCardOnce(cid);
                            }
                        }, SLOW_SERVER_TIMEOUT_MS);
                        const finish = function() {
                            clearTimeout(t);
                            if (done) return;
                            done = true;
                            if (isRetryableServerOutageStatus(xhr.status)) {
                                reportFailedCardOnce(cid);
                            }
                        };
                        xhr.addEventListener('loadend', finish);
                        xhr.addEventListener('error', function() { clearTimeout(t); done = true; reportFailedCardOnce(cid); });
                        xhr.addEventListener('timeout', function() { clearTimeout(t); done = true; reportFailedCardOnce(cid); });
                    }
                    return origSend.apply(this, arguments);
                };
            }
        })();
    """.trimIndent()

    /**
     * Đồng bộ bù 1 mã thẻ đã ghi nhận lúc mất mạng trực tiếp lên API tương ứng của hệ thống đang chọn
     * (`api.dontrahs.com`, `api.diemdanhhs.com` hoặc `api.paluzz.com`) bằng đúng `accessToken` phiên hiện tại
     * và báo kết quả xác nhận (ACK) về Android.
     */
    fun buildSyncSingleOfflineCardScript(
        queueId: Long,
        cardId: String,
        targetOrActiveUrl: String = "https://dontrahs.com"
    ): String {
        val safeCardId = JSONObject.quote(cardId)
        val safeFallbackApiBase = JSONObject.quote(RfidScannerBuffer.resolveApiBaseUrl(targetOrActiveUrl))
        return """
            (function() {
                const qId = "$queueId";
                const code = $safeCardId;
                const fallbackApiBase = $safeFallbackApiBase;
                function report(outcome, httpStatus, msg) {
                    try {
                        if (window.CardReaderBridge && typeof window.CardReaderBridge.onOfflineSyncResult === 'function') {
                            window.CardReaderBridge.onOfflineSyncResult(
                                qId,
                                code,
                                String(outcome || ''),
                                Number(httpStatus || 0),
                                String(msg || '')
                            );
                        }
                    } catch (_) {}
                }

                function resolveDomainApiBase() {
                    const host = (window.location && window.location.hostname ? window.location.hostname : '').toLowerCase();
                    if (host.includes('paluzz.com')) return 'https://api.paluzz.com/api';
                    if (host.includes('diemdanhhs.com')) return 'https://api.diemdanhhs.com/api';
                    if (host.includes('dontrahs.com')) return 'https://api.dontrahs.com/api';
                    return fallbackApiBase;
                }

                (async function() {
                    let token = '';
                    try {
                        token = localStorage.getItem('accessToken') || '';
                    } catch (_) {}

                    if (!token) {
                        report('NEED_LOGIN', 401, 'Chưa có phiên đăng nhập');
                        return;
                    }

                    const fetcher = window.__cardReaderRawFetch || window.fetch.bind(window);
                    const endpoint = resolveDomainApiBase().replace(/\/+$/, '') + '/check-in-out/' + encodeURIComponent(code);
                    const ctrl = typeof AbortController === 'function' ? new AbortController() : null;
                    const syncTimer = ctrl ? setTimeout(function() { try { ctrl.abort(); } catch (_) {} }, 7000) : null;
                    try {
                        const fetchOpts = {
                            method: 'POST',
                            headers: {
                                'Content-Type': 'application/json',
                                'Authorization': 'Bearer ' + token
                            }
                        };
                        if (ctrl) fetchOpts.signal = ctrl.signal;
                        const resp = await fetcher(endpoint, fetchOpts);
                        if (syncTimer) clearTimeout(syncTimer);
                        let serverMsg = '';
                        try {
                            const body = await resp.json();
                            if (body) {
                                serverMsg = body.message || body.error || '';
                            }
                        } catch (_) {}

                        if (resp.status === 401 || resp.status === 403) {
                            report('NEED_LOGIN', resp.status, serverMsg);
                        } else if (resp.status >= 500 || resp.status === 408 || resp.status === 429) {
                            report('RETRY_LATER', resp.status, serverMsg);
                        } else {
                            report('SYNCED', resp.status, serverMsg);
                        }
                    } catch (err) {
                        if (syncTimer) clearTimeout(syncTimer);
                        report('NETWORK_ERROR', 0, err && err.message ? err.message : 'Network error');
                    }
                })();
            })();
        """.trimIndent()
    }

    fun buildCardScanScript(cardCode: String, submit: Boolean): String {
        val safeCode = JSONObject.quote(cardCode)
        val submitLiteral = if (submit) "true" else "false"
        return """
            (function() {
                const code = $safeCode;
                const shouldSubmit = $submitLiteral;

                // Giải phóng focus khỏi INPUT/SELECT/TEXTAREA (nếu không phải modal đăng nhập)
                // vì hook useCardScanner của diemdanhhs.com bỏ qua keydown khi target là INPUT!
                const active = document.activeElement;
                if (active && (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA' || active.tagName === 'SELECT')) {
                    const isPasswordModal = active.getAttribute('type') === 'password' || !!active.closest('.ant-modal, [role="dialog"]');
                    if (!isPasswordModal && typeof active.blur === 'function') {
                        active.blur();
                    }
                }

                const target = document.body || document.documentElement || window;
                for (let i = 0; i < code.length; i++) {
                    const ch = code[i];
                    const kc = ch.toUpperCase().charCodeAt(0);
                    const keyCodeName = (ch >= '0' && ch <= '9') ? ('Digit' + ch) : ('Key' + ch.toUpperCase());
                    const evInit = {
                        key: ch,
                        code: keyCodeName,
                        keyCode: kc,
                        which: kc,
                        bubbles: true,
                        cancelable: true
                    };
                    target.dispatchEvent(new KeyboardEvent('keydown', evInit));
                    target.dispatchEvent(new KeyboardEvent('keyup', evInit));
                }

                if (shouldSubmit) {
                    const enterInit = {
                        key: 'Enter',
                        code: 'Enter',
                        keyCode: 13,
                        which: 13,
                        bubbles: true,
                        cancelable: true
                    };
                    target.dispatchEvent(new KeyboardEvent('keydown', enterInit));
                    target.dispatchEvent(new KeyboardEvent('keyup', enterInit));
                }
                return 'DISPATCHED_TO_WINDOW_SCANNER';
            })();
        """.trimIndent()
    }

    fun buildNormalizedTapScript(nx: Double, ny: Double): String {
        val clampedX = nx.coerceIn(0.0, 1.0)
        val clampedY = ny.coerceIn(0.0, 1.0)
        return """
            (function() {
                const x = Math.round(window.innerWidth * $clampedX);
                const y = Math.round(window.innerHeight * $clampedY);
                const el = document.elementFromPoint(x, y) || document.body;
                if (el && typeof el.focus === 'function') {
                    el.focus();
                }
                const opts = {
                    bubbles: true,
                    cancelable: true,
                    view: window,
                    clientX: x,
                    clientY: y,
                    screenX: x,
                    screenY: y,
                    button: 0,
                    buttons: 1
                };
                el.dispatchEvent(new PointerEvent('pointerdown', opts));
                el.dispatchEvent(new MouseEvent('mousedown', opts));
                el.dispatchEvent(new PointerEvent('pointerup', opts));
                el.dispatchEvent(new MouseEvent('mouseup', opts));
                el.dispatchEvent(new MouseEvent('click', opts));
                return (el && el.tagName ? el.tagName : 'BODY') + '@' + x + ',' + y;
            })();
        """.trimIndent()
    }

    fun buildFocusedInputTextScript(text: String, submit: Boolean): String {
        val safeText = JSONObject.quote(text)
        val submitLiteral = if (submit) "true" else "false"
        return """
            (function() {
                const val = $safeText;
                const shouldSubmit = $submitLiteral;
                let el = document.activeElement;
                if (!el || (el.tagName !== 'INPUT' && el.tagName !== 'TEXTAREA')) {
                    el = document.querySelector('input:not([type="hidden"]):not([disabled]), textarea:not([disabled])');
                }
                if (!el) return 'NO_INPUT';
                el.focus();
                const proto = el.tagName === 'TEXTAREA' ? window.HTMLTextAreaElement.prototype : window.HTMLInputElement.prototype;
                const descriptor = Object.getOwnPropertyDescriptor(proto, 'value');
                if (descriptor && descriptor.set) {
                    descriptor.set.call(el, val);
                } else {
                    el.value = val;
                }
                el.dispatchEvent(new Event('input', { bubbles: true }));
                el.dispatchEvent(new Event('change', { bubbles: true }));
                if (shouldSubmit) {
                    const enterInit = { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true, cancelable: true };
                    el.dispatchEvent(new KeyboardEvent('keydown', enterInit));
                    el.dispatchEvent(new KeyboardEvent('keyup', enterInit));
                    const form = el.closest('form');
                    if (form) {
                        form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
                    }
                }
                return 'OK';
            })();
        """.trimIndent()
    }

    /**
     * Tắt toàn bộ CSS Animation / Transition / Blur nặng GPU bên trong WebView TV Box để tiết kiệm tối đa CPU/RAM
     * khi chạy xuyên suốt 24/7 nhiều tuần liên tục, vẫn giữ 0.001ms để các sự kiện transitionend/animationend của React không bị treo.
     */
    fun buildZeroAnimationLiteModeScript(): String {
        return """
            (function() {
                try {
                    if (document.getElementById('__cr_zero_anim_lite')) return 'ALREADY_APPLIED';
                    const st = document.createElement('style');
                    st.id = '__cr_zero_anim_lite';
                    st.textContent = '*,*::before,*::after{animation-duration:0.001ms !important;animation-iteration-count:1 !important;transition-duration:0.001ms !important;scroll-behavior:auto !important;-webkit-backdrop-filter:none !important;backdrop-filter:none !important;}';
                    (document.head || document.documentElement).appendChild(st);
                    return 'APPLIED';
                } catch (_) {
                    return 'ERR';
                }
            })();
        """.trimIndent()
    }
}
