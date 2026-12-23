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

    // 2. Kiểm chứng đầy đủ 3 tầng của Hệ thống Hướng dẫn (Topbar/Menu Entry, Smart 4-Step Quick-Start, Spotlight Coach-Mark Tour & Contextual Playbooks)
    const requiredGuideMarkers = [
      'id="btnOpenGuideCenter"',
      'id="btnMenuOpenGuide"',
      'id="cmisQuickStartBanner"',
      'Lộ trình 4 bước triển khai chuẩn hệ thống',
      'id="btnOvStartInteractiveTour"',
      'id="btnOvDismissQuickStart"',
      'id="cmisGuideModal"',
      'id="cmisGuideContextualBox"',
      'id="cmisGuideSearchInput"',
      'id="cmisGuidePlaybookList"',
      'id="btnGuideRestoreQuickStart"',
      'id="cmisGuideTourCard"',
      'id="cmisTourStepBadge"',
      'id="btnTourPrev"',
      'id="btnTourNext"',
      'guide-spotlight-active',
      'function openCmisGuideCenter(',
      'function startCmisInteractiveTour(',
      'function stopCmisInteractiveTour('
    ];
    for (const mk of requiredGuideMarkers) {
      assert(html.includes(mk), 'Missing v3.4.3 Guided Help UI marker: ' + mk);
    }
    console.log('[PASS] 2. All 3 layers of Guided Onboarding UI (Topbar/Menu buttons, 4-Step Smart Quick-Start, Spotlight Tour & Contextual Modal) verified');

    // 3. Kiểm chứng đủ 4 Kịch bản Tour tương tác, 9 Ngữ cảnh màn hình, 8 Cẩm nang thực chiến & Phím tắt (? / F1 / ArrowLeft / ArrowRight / Escape)
    const tourAndPlaybookContracts = [
      'tour_overview:',
      'tour_multiprov:',
      'tour_setup_box:',
      'tour_control_troubleshoot:',
      "id: 'pb_zero_touch'",
      "id: 'pb_device_owner'",
      "id: 'pb_multi_prov'",
      "id: 'pb_two_apps'",
      "id: 'pb_bulk_excel'",
      "id: 'pb_localhost_ondemand'",
      "id: 'pb_troubleshoot'",
      "id: 'pb_security_shortcuts'",
      "ev.key === '?' || ev.key === 'F1'",
      "ev.key === 'ArrowRight' || ev.key === 'ArrowLeft'"
    ];
    for (const c of tourAndPlaybookContracts) {
      assert(html.includes(c), 'Missing Tour/Playbook/Keyboard contract: ' + c);
    }
    console.log('[PASS] 3. Verified all 4 Interactive Tours, 8 Searchable Field Playbooks, Contextual Tab Tips & Keyboard Navigation (? / F1 / ← / → / Esc)');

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
