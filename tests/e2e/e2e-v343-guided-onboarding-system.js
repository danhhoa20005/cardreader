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
const PORT = 15843;
const ADMIN_PASS = 'AdminGuidedHelp_v343!';

function httpRaw(method, urlPath, headers = {}) {
  return new Promise((resolve, reject) => {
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
        const rawBuf = Buffer.concat(chunks);
        let decoded = rawBuf;
        const enc = res.headers['content-encoding'];
        if (enc === 'br' && rawBuf.length) decoded = zlib.brotliDecompressSync(rawBuf);
        else if (enc === 'gzip' && rawBuf.length) decoded = zlib.gunzipSync(rawBuf);
        const text = decoded.toString('utf8');
        let json = null;
        try { json = JSON.parse(text); } catch (_) {}
        resolve({ status: res.statusCode, headers: res.headers, wireBytes: rawBuf.length, text, json });
      });
    });
    req.on('error', reject);
    req.end();
  });
}

(async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cmis-e2e-v343-guide-'));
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
    assert(health && parseFloat(health.version) >= 3.4, 'Expected >= v3.4.3, got ' + (health && health.version));

    // 1. Tải Portal nén Brotli & kiểm chứng cú pháp JS + dung lượng siêu gọn (< 220 KB)
    const portalRes = await httpRaw('GET', '/', { 'Accept-Encoding': 'br, gzip' });
    assert.strictEqual(portalRes.status, 200);
    assert.strictEqual(portalRes.headers['content-encoding'], 'br');
    assert(portalRes.wireBytes < 220000, 'Portal Brotli bundle must remain < 220 KB, got ' + portalRes.wireBytes);
    const html = portalRes.text;
    assert(!html.includes('${'), 'Zero template literal leaks in ADMIN_PORTAL_HTML');

    const scripts = [...html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)];
    scripts.forEach((m, idx) => {
      if (m[1].trim()) new vm.Script(m[1], { filename: `portal-v343-${idx}.js` });
    });
    console.log(`[PASS] 1. Portal v3.4.3 inline JS compiled cleanly & Brotli bundle remains ultra-lean (${Math.round(portalRes.wireBytes / 1024)} KB)`);

    // 2. v6.0.0: Kiểm chứng đã gỡ bỏ hoàn toàn các hướng dẫn/tour rườm rà, giữ giao diện điều hành tinh gọn 100%
    const removedGuideMarkers = [
      'id="btnOpenGuideCenter"',
      'id="btnMenuOpenGuide"',
      'id="cmisQuickStartBanner"',
      'id="cmisGuideModal"',
      'id="cmisGuideTourCard"',
      'id="loginSystemInstallStrip"',
      'id="detBoxStepWizardMount"'
    ];
    for (const mk of removedGuideMarkers) {
      assert(!html.includes(mk), 'v6.0.0 must remove legacy guide UI clutter: ' + mk);
    }
    assert(html.includes('id="cmisSidebar"') && html.includes('data-theme="light"'), 'Portal shell & light default theme must remain intact');
    console.log('[PASS] 2. Legacy guided tours, popups & quick-start banners cleanly removed for streamlined v6.0.0 NOC UX');

    // 3. Kiểm chứng bundle JS/CSS modular nạp đúng từ Portal HTML
    assert(html.includes('/web/cmis-ux.css') && html.includes('/web/cmis-ux.js'), 'Expected modular cmis-ux CSS/JS assets');
    console.log('[PASS] 3. Verified modular cmis-ux assets and ultra-clean operational shell');

    console.log('\nALL 3/3 GUIDED ONBOARDING & CONTEXTUAL HELP E2E TESTS (v3.4.3) PASSED 100%!');
  } finally {
    await new Promise((resolve) => {
      proc.once('exit', resolve);
      proc.kill('SIGTERM');
      setTimeout(() => { try { proc.kill('SIGKILL'); } catch (_) {} resolve(); }, 1500);
    });
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
})().catch((err) => {
  console.error('E2E v3.4.3 GUIDED HELP TEST FAILED:', err);
  process.exit(1);
});
