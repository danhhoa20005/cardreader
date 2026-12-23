'use strict';
const __env = require('./_env');


const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const zlib = require('zlib');
const vm = require('vm');
const { spawn } = require('child_process');

const SERVER_JS = require('path').join(__env.SERVER_DIR, 'cardreader-central-server.js');
const PORT = 15841;
const ADMIN_PASS = 'AdminGoogleAppleUI_v341!';

function httpRaw(method, urlPath, headers = {}) {
  return new Promise((resolve, reject) => {
    const t0 = performance.now();
    const req = http.request({
      hostname: '127.0.0.1',
      port: PORT,
      path: urlPath,
      method,
      headers
    }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const elapsedMs = Math.round((performance.now() - t0) * 100) / 100;
        const rawBuf = Buffer.concat(chunks);
        let decoded = rawBuf;
        const enc = res.headers['content-encoding'];
        if (enc === 'br' && rawBuf.length) decoded = zlib.brotliDecompressSync(rawBuf);
        else if (enc === 'gzip' && rawBuf.length) decoded = zlib.gunzipSync(rawBuf);
        const text = decoded.toString('utf8');
        let json = null;
        try { json = JSON.parse(text); } catch (_) {}
        resolve({ status: res.statusCode, headers: res.headers, wireBytes: rawBuf.length, text, json, elapsedMs });
      });
    });
    req.on('error', reject);
    req.end();
  });
}

// Tính độ tương phản chuẩn W3C WCAG 2.2 (hỗ trợ cả #RRGGBB và rgba(...) pha trên nền surface)
function parseCssColor(raw, backdropRgb = [255, 255, 255]) {
  const s = String(raw || '').trim();
  const hexM = s.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i);
  if (hexM) {
    let h = hexM[1];
    if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
    return [
      parseInt(h.slice(0, 2), 16),
      parseInt(h.slice(2, 4), 16),
      parseInt(h.slice(4, 6), 16)
    ];
  }
  const rgbaM = s.match(/^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?\s*\)$/i);
  if (rgbaM) {
    const r = Number(rgbaM[1]);
    const g = Number(rgbaM[2]);
    const b = Number(rgbaM[3]);
    const a = rgbaM[4] !== undefined ? Number(rgbaM[4]) : 1;
    return [
      Math.round(r * a + backdropRgb[0] * (1 - a)),
      Math.round(g * a + backdropRgb[1] * (1 - a)),
      Math.round(b * a + backdropRgb[2] * (1 - a))
    ];
  }
  throw new Error('Unsupported CSS color format: ' + s);
}

function relativeLuminance([r, g, b]) {
  const lin = [r, g, b].map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2];
}

function contrastRatio(fgRgb, bgRgb) {
  const l1 = relativeLuminance(fgRgb);
  const l2 = relativeLuminance(bgRgb);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return Math.round(((lighter + 0.05) / (darker + 0.05)) * 100) / 100;
}

function extractCssVars(blockText) {
  const vars = {};
  for (const m of blockText.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) {
    vars[m[1]] = m[2].trim();
  }
  return vars;
}

(async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cmis-e2e-v341-ui-'));
  const proc = spawn(process.execPath, [SERVER_JS], {
    env: {
      ...process.env,
      PORT: String(PORT),
      DATA_DIR: tmpDir,
      ADMIN_PASSWORD: ADMIN_PASS,
      CR_NO_SUPERVISOR: '1',
      CR_SKIP_AUTOSTART_TUNNEL: '1'
    },
    stdio: ['ignore', 'pipe', 'pipe']
  });

  try {
    let health = null;
    for (let i = 0; i < 125; i++) {
      try {
        const r = await httpRaw('GET', '/api/health');
        if (r.status === 200 && r.json && r.json.ok) { health = r.json; break; }
      } catch (_) {}
      await new Promise((r) => setTimeout(r, 150));
    }
    assert(health && parseFloat(health.version) >= 3.4, 'Expected >= v3.4.1, got ' + (health && health.version));

    // 1. Kiểm định chuẩn Google PWA Manifest & Apple iOS Home-Screen Web App
    const manifestRes = await httpRaw('GET', '/manifest.webmanifest');
    assert.strictEqual(manifestRes.status, 200);
    assert(String(manifestRes.headers['content-type'] || '').includes('application/manifest+json'));
    assert.strictEqual(manifestRes.json.display, 'standalone');
    assert.strictEqual(manifestRes.json.lang, 'vi');
    assert(Array.isArray(manifestRes.json.icons) && manifestRes.json.icons.length >= 2);
    assert(manifestRes.json.icons.some((ic) => String(ic.purpose || '').includes('maskable')));

    const appleTouchRes = await httpRaw('GET', '/apple-touch-icon.svg', { 'Accept-Encoding': 'gzip' });
    assert.strictEqual(appleTouchRes.status, 200);
    assert(String(appleTouchRes.headers['content-type'] || '').includes('image/svg+xml'));
    const appleTouch304 = await httpRaw('GET', '/apple-touch-icon.svg', { 'If-None-Match': appleTouchRes.headers['etag'] });
    assert.strictEqual(appleTouch304.status, 304);
    console.log('[PASS] 1. Google PWA Web App Manifest (/manifest.webmanifest) & Apple Touch Icon (/apple-touch-icon.svg + ETag 304) verified');

    // 2. Tải Portal HTML qua Brotli (Core Web Vitals) & kiểm định Metadata Apple/Google
    const portalRes = await httpRaw('GET', '/', { 'Accept-Encoding': 'br, gzip' });
    assert.strictEqual(portalRes.status, 200);
    assert.strictEqual(portalRes.headers['content-encoding'], 'br');
    assert(portalRes.wireBytes < 220000, 'Portal Brotli bundle must remain ultra-lean (< 220 KB), got ' + portalRes.wireBytes);
    const html = portalRes.text;
    assert(!html.includes('${'), 'Zero template literal leaks in ADMIN_PORTAL_HTML');

    const scripts = [...html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)];
    scripts.forEach((m, idx) => {
      if (m[1].trim()) new vm.Script(m[1], { filename: `portal-v341-${idx}.js` });
    });

    const headChecks = [
      'viewport-fit=cover',
      'id="metaThemeColor" name="theme-color"',
      'name="color-scheme" content="light dark"',
      'name="apple-mobile-web-app-capable" content="yes"',
      'name="mobile-web-app-capable" content="yes"',
      'rel="manifest" href="/manifest.webmanifest"',
      'rel="apple-touch-icon" href="/apple-touch-icon.svg"'
    ];
    for (const hc of headChecks) {
      assert(html.includes(hc), 'Missing Apple/Google head metadata: ' + hc);
    }
    console.log(`[PASS] 2. Core Web Vitals Brotli payload (${Math.round(portalRes.wireBytes / 1024)} KB) & Apple/Google Web-App <head> metadata verified`);

    // 3. Kiểm toán toán học Độ tương phản màu WCAG 2.2 AA (>= 4.5:1) trên CẢ 2 giao diện Sáng (Light) & Tối (Dark)!
    const darkBlockM = html.match(/:root\s*\{([\s\S]*?)\}\s*html\[data-theme="light"\]/);
    const lightBlockM = html.match(/html\[data-theme="light"\]\s*\{([\s\S]*?)\}/);
    assert(darkBlockM && lightBlockM, 'Expected :root and html[data-theme="light"] token blocks');
    const darkVars = extractCssVars(darkBlockM[1]);
    const lightVars = extractCssVars(lightBlockM[1]);

    for (const [themeName, v] of [['Dark (Apple Midnight / M3 Dark)', darkVars], ['Light (Apple Grouped / M3 Light)', lightVars]]) {
      const bg = parseCssColor(v['--bg']);
      const surface = parseCssColor(v['--surface']);
      const surface2 = parseCssColor(v['--surface-2']);
      const text = parseCssColor(v['--text']);
      const muted = parseCssColor(v['--text-muted']);
      const primary = parseCssColor(v['--primary']);
      const accent = parseCssColor(v['--accent']);
      const danger = parseCssColor(v['--danger']);
      const white = [255, 255, 255];

      const cTextBg = contrastRatio(text, bg);
      const cTextSurf = contrastRatio(text, surface);
      const cMutedSurf = contrastRatio(muted, surface);
      const cMutedSurf2 = contrastRatio(muted, surface2);
      const cPrimaryBtn = contrastRatio(white, primary);
      const cAccentBtn = contrastRatio(white, accent);
      const cDangerBtn = contrastRatio(white, danger);

      assert(cTextBg >= 12.0, `${themeName}: --text on --bg expected >= 12:1 (AAA), got ${cTextBg}`);
      assert(cTextSurf >= 12.0, `${themeName}: --text on --surface expected >= 12:1 (AAA), got ${cTextSurf}`);
      assert(cMutedSurf >= 4.5, `${themeName}: --text-muted on --surface expected >= 4.5:1 (AA), got ${cMutedSurf}`);
      assert(cMutedSurf2 >= 4.5, `${themeName}: --text-muted on --surface-2 expected >= 4.5:1 (AA), got ${cMutedSurf2}`);
      assert(cPrimaryBtn >= 4.5, `${themeName}: #fff on --primary expected >= 4.5:1 (AA), got ${cPrimaryBtn}`);
      assert(cAccentBtn >= 4.5, `${themeName}: #fff on --accent expected >= 4.5:1 (AA), got ${cAccentBtn}`);
      assert(cDangerBtn >= 4.5, `${themeName}: #fff on --danger expected >= 4.5:1 (AA), got ${cDangerBtn}`);

      for (const sem of ['ok', 'warn', 'err', 'info']) {
        const semBg = parseCssColor(v[`--${sem}-bg`], surface);
        const semTxt = parseCssColor(v[`--${sem}-text`], semBg);
        const ratio = contrastRatio(semTxt, semBg);
        assert(ratio >= 4.5, `${themeName}: --${sem}-text on --${sem}-bg expected >= 4.5:1 (AA), got ${ratio}`);
      }
    }
    console.log('[PASS] 3. Mathematical WCAG 2.2 AA/AAA Color Contrast Audit passed >= 4.5:1 across all 22 token pairs in BOTH Light & Dark themes');

    // 4. Kiểm định Apple HIG & Google Material 3: Vùng chạm 44pt/48dp, Chống phóng to iOS Safari (>=16px), Safe Areas, Frosted Glass & Reduced Motion
    const higM3Contracts = [
      '--touch-min: 44px',
      '--touch-coarse: 48px',
      '--backdrop-blur: saturate(180%) blur(20px)',
      '--ease-standard: cubic-bezier(0.2, 0, 0, 1)',
      '"SF Pro Text"',
      '"Roboto"',
      'min-height: 100dvh',
      '@media (pointer: coarse)',
      'font-size: max(16px, 1rem) !important',
      'env(safe-area-inset-top',
      'env(safe-area-inset-bottom',
      '@media (prefers-reduced-motion: reduce)',
      'var(--seg-pill)',
      'var(--seg-pill-shadow)'
    ];
    for (const rule of higM3Contracts) {
      assert(html.includes(rule), 'Missing Apple HIG / Google M3 CSS contract: ' + rule);
    }
    console.log('[PASS] 4. Apple HIG & Google M3 Ergonomics verified (44pt/48dp touch targets, iOS 16px anti-zoom, safe-area-inset, 100dvh, Vibrancy blur, Segmented Pill, prefers-reduced-motion)');

    // 5. Kiểm định WCAG 2.2 AA Landmarks, ARIA Semantics, Bottom Navigation Bar & Phím tắt đa nền tảng (⌘K / Ctrl+K / Escape)
    const a11yContracts = [
      'class="skip-link"',
      'href="#mainWorkspace"',
      'id="mainWorkspace" class="workspace" tabindex="-1"',
      'id="cmisBottomNav" class="cmis-bottom-nav"',
      'id="botNavAlertBadge"',
      'id="btnBottomOpenMenu"',
      'role="status" aria-live="polite"',
      'id="loginErr" role="alert"',
      'role="dialog" aria-modal="true"',
      'aria-current="page"',
      'prefers-color-scheme: dark',
      "isApplePlat ? '⌘K' : 'Ctrl+K'"
    ];
    for (const ac of a11yContracts) {
      assert(html.includes(ac), 'Missing WCAG 2.2 AA / Mobile Navigation contract: ' + ac);
    }
    console.log('[PASS] 5. WCAG 2.2 AA Landmarks (skip-link, main, dialogs, live regions, aria-current), Mobile Bottom Tab Bar, OS dark-mode detection & ⌘K/Ctrl+K verified');

    console.log('\nALL 5/5 GOOGLE MATERIAL 3 + APPLE HIG + WCAG 2.2 AA DESIGN STANDARDS E2E TESTS (v3.4.1) PASSED 100%!');
  } finally {
    await new Promise((resolve) => {
      proc.once('exit', resolve);
      proc.kill('SIGTERM');
      setTimeout(() => { try { proc.kill('SIGKILL'); } catch (_) {} resolve(); }, 1500);
    });
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
})().catch((err) => {
  console.error('E2E v3.4.1 UI DESIGN STANDARDS FAILED:', err);
  process.exit(1);
});
