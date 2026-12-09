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

                function navigateAfterLoginIfConfigured() {
                    if (AUTO_ROUTE && AUTO_ROUTE.startsWith('/') && window.location.pathname !== AUTO_ROUTE) {
                        window.location.href = AUTO_ROUTE;
                    }
                }

                function findTopRightMenuOrLoginButton() {
                    // Hỗ trợ cả nút chữ "Đăng nhập" trên màn hình rộng TV lẫn nút menu hamburger góc phải trên
                    const directLogin = Array.from(document.querySelectorAll('div, button, a, span')).find(el => {
                        const rect = el.getBoundingClientRect();
                        if (rect.width <= 0 || rect.height <= 0 || el.children.length > 1) return false;
                        const txt = (el.innerText || '').trim().toLowerCase();
                        return rect.top < 140 && (txt === 'đăng nhập' || txt === 'login');
                    });
                    if (directLogin) return directLogin;

                    let menuBtn = document.querySelector('header button') ||
                                  document.querySelector('nav button') ||
                                  document.querySelector('[aria-label*="menu" i]') ||
                                  document.querySelector('svg.lucide-menu')?.closest('button') ||
                                  document.querySelector('header svg')?.closest('button');

                    if (!menuBtn) {
                        const buttons = Array.from(document.querySelectorAll('button, div[role="button"], span[role="button"], svg'));
                        menuBtn = buttons.find(b => {
                            const rect = b.getBoundingClientRect();
                            return rect.top < 100 && rect.right > (window.innerWidth - 100) && rect.width > 0 && rect.height > 0;
                        });
                    }
                    return menuBtn;
                }

                async function fillAndSubmitLoginForm() {
                    const clickableElements = Array.from(document.querySelectorAll('button, a, div[role="button"], div[role="tab"], span'));
                    const loginTrigger = clickableElements.find(el => {
                        const r = el.getBoundingClientRect();
                        if (r.width <= 0 || r.height <= 0) return false;
                        const t = el.innerText ? el.innerText.toLowerCase().trim() : '';
                        return t === 'đăng nhập' || t === 'login' || t.includes('đăng nhập');
                    });

                    if (loginTrigger && !document.querySelector('input[type="password"]')) {
                        triggerReactClick(loginTrigger);
                        await sleep(1500);
                    }

                    let userInput = document.querySelector('input#email, input[type="text"], input[name*="user"], input[placeholder*="tài khoản" i], input[placeholder*="đăng nhập" i], input[placeholder*="user" i]');
                    let passInput = document.querySelector('input#password, input[type="password"]');

                    if (userInput && passInput) {
                        setReactInputValue(userInput, TARGET_USER);
                        setReactInputValue(passInput, TARGET_PASS);
                        await sleep(800);

                        const submitBtn = document.querySelector('button[type="submit"]') ||
                                          Array.from(document.querySelectorAll('button')).find(b => {
                                              const t = b.innerText ? b.innerText.toLowerCase() : '';
                                              return t.includes("đăng nhập") || t.includes("login") || t.includes("xác nhận");
                                          });
                        if (submitBtn) {
                            triggerReactClick(submitBtn);
                            await sleep(2000);
                            notifyBridge('onLoginSubmitted', TARGET_USER, window.location.href);
                            navigateAfterLoginIfConfigured();
                        }
                    }
                }

                async function execute() {
                    if (!TARGET_USER || !TARGET_PASS) return;
                    notifyBridge('onAutomationStarted', TARGET_USER);
                    await sleep(2000);

                    // Bước 1: Mở menu / nút đăng nhập ở góc trên bên phải
                    const menuBtn = findTopRightMenuOrLoginButton();
                    if (menuBtn) {
                        triggerReactClick(menuBtn);
                    } else {
                        triggerReactClickAt(window.innerWidth - 40, 35);
                    }

                    // Bước 2: Đợi popup/menu hiển thị đầy đủ
                    await sleep(1500);

                    // Bước 3: Kiểm tra nội dung popup (giữ đúng 100% logic gốc)
                    let popup = document.querySelector('.ant-modal') ||
                                document.querySelector('[role="dialog"]') ||
                                document.querySelector('.modal') ||
                                document.querySelector('.popup') ||
                                document.querySelector('.drawer') ||
                                document.querySelector('div[class*="fixed"][class*="inset"]') ||
                                document.querySelector('div[class*="modal"]') ||
                                document.querySelector('div[class*="popup"]');

                    const popupText = popup ? popup.innerText.toLowerCase() : document.body.innerText.toLowerCase();

                    const hasLoginOrRegisterTab = popupText.includes("đăng nhập") ||
                                                   popupText.includes("đăng ký") ||
                                                   popupText.includes("login") ||
                                                   popupText.includes("register") ||
                                                   document.querySelector('input[type="password"]') !== null;

                    const targetUserLower = TARGET_USER.toLowerCase();

                    if (hasLoginOrRegisterTab) {
                        await fillAndSubmitLoginForm();
                    } else {
                        if (popupText.includes(targetUserLower)) {
                            let closeBtn = document.querySelector('button[aria-label*="close" i]') ||
                                           document.querySelector('.ant-modal-close') ||
                                           document.querySelector('.close-btn') ||
                                           document.querySelector('svg.lucide-x')?.closest('button') ||
                                           Array.from(document.querySelectorAll('button')).find(b => b.innerText.includes('×') || b.innerText.includes('✕'));
                            if (closeBtn) {
                                triggerReactClick(closeBtn);
                            } else {
                                triggerReactClickAt(50, 50);
                            }
                            notifyBridge('onLoginSubmitted', TARGET_USER, window.location.href);
                            navigateAfterLoginIfConfigured();
                        } else {
                            const clickableElements = Array.from(document.querySelectorAll('button, a, div[role="button"], span'));
                            const logoutBtn = clickableElements.find(el => {
                                const t = el.innerText ? el.innerText.toLowerCase().trim() : '';
                                return t === 'đăng xuất' || t === 'logout' || t.includes('đăng xuất');
                            });

                            if (logoutBtn) {
                                triggerReactClick(logoutBtn);
                                await sleep(2000);

                                const reopenBtn = findTopRightMenuOrLoginButton();
                                if (reopenBtn) {
                                    triggerReactClick(reopenBtn);
                                } else {
                                    triggerReactClickAt(window.innerWidth - 40, 35);
                                }
                                await sleep(1500);
                                await fillAndSubmitLoginForm();
                            } else {
                                // Dự phòng nếu giao diện web đổi vị trí nút Đăng xuất: xóa session localStorage và tải lại
                                try {
                                    if (localStorage.getItem('session') || localStorage.getItem('accessToken')) {
                                        localStorage.removeItem('session');
                                        localStorage.removeItem('accessToken');
                                        localStorage.removeItem('user');
                                        localStorage.removeItem('log_in_as_user');
                                        window.location.reload();
                                    }
                                } catch (_) {}
                            }
                        }
                    }
                }

                execute();
            })();
        """.trimIndent()
    }

    fun buildLogoutScript(): String = """
        (function() {
            try {
                localStorage.removeItem('session');
                localStorage.removeItem('accessToken');
                localStorage.removeItem('user');
                localStorage.removeItem('log_in_as_user');
            } catch (_) {}
            window.location.replace('/');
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
     * Bắt ngay tình huống mạng Internet vừa đứt ngầm (Wi-Fi vẫn còn sóng tới Router nhưng đứt cáp quang WAN
     * nên Android chưa kịp báo mất mạng): nếu lệnh `POST /api/check-in-out/<cardId>` của trang Web bị lỗi mạng
     * hoặc lỗi máy chủ 502/503/504, chuyển ngay mã thẻ đó về `CardReaderBridge.onOnlineScanNetworkFailed(cardId)`
     * để ghi nhận vào kho Offline, đảm bảo không mất dù chỉ 1 lượt quẹt đầu tiên!
     */
    fun buildOfflineFetchGuardScript(): String = """
        (function() {
            if (window.__cardReaderFetchGuardInstalled || typeof window.fetch !== 'function') return;
            window.__cardReaderFetchGuardInstalled = true;
            const rawFetch = window.fetch.bind(window);
            window.__cardReaderRawFetch = rawFetch;

            function extractCheckInCardId(input, init) {
                try {
                    const url = typeof input === 'string' ? input : (input && input.url ? String(input.url) : '');
                    const method = ((init && init.method) || (input && input.method) || 'GET').toUpperCase();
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

            window.fetch = function(input, init) {
                const cardId = extractCheckInCardId(input, init);
                const promise = rawFetch(input, init);
                if (!cardId) return promise;

                return promise.then(function(resp) {
                    if (resp && (resp.status === 502 || resp.status === 503 || resp.status === 504)) {
                        try {
                            if (window.CardReaderBridge && typeof window.CardReaderBridge.onOnlineScanNetworkFailed === 'function') {
                                window.CardReaderBridge.onOnlineScanNetworkFailed(cardId);
                            }
                        } catch (_) {}
                    }
                    return resp;
                }, function(err) {
                    try {
                        if (window.CardReaderBridge && typeof window.CardReaderBridge.onOnlineScanNetworkFailed === 'function') {
                            window.CardReaderBridge.onOnlineScanNetworkFailed(cardId);
                        }
                    } catch (_) {}
                    throw err;
                });
            };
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
                    try {
                        const resp = await fetcher(endpoint, {
                            method: 'POST',
                            headers: {
                                'Content-Type': 'application/json',
                                'Authorization': 'Bearer ' + token
                            }
                        });
                        let serverMsg = '';
                        try {
                            const body = await resp.json();
                            if (body) {
                                serverMsg = body.message || body.error || '';
                            }
                        } catch (_) {}

                        if (resp.status === 401 || resp.status === 403) {
                            report('NEED_LOGIN', resp.status, serverMsg);
                        } else if (resp.status >= 500) {
                            report('RETRY_LATER', resp.status, serverMsg);
                        } else {
                            report('SYNCED', resp.status, serverMsg);
                        }
                    } catch (err) {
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
}
