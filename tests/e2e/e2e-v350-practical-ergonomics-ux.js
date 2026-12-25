#!/usr/bin/env node
'use strict';
const __env = require('./_env');


/**
 * E2E v3.5.0 — Practical Ergonomics & Zero-Clutter Progressive Disclosure Audit
 * Verifies across all 3 projects that unused/technical controls are tucked away
 * and everyday operational workflows are clean, direct, and effortless.
 */

const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const os = require('node:os');
const { spawn, execFileSync } = require('node:child_process');

const SERVER_DIR = __env.SERVER_DIR;
const PALUZZ_DIR = __env.PALUZZ_DIR;
const CARDREADER_DIR = __env.CARDREADER_DIR;

function httpGet(url) {
  return new Promise((resolve, reject) => {
    http.get(url, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, body: Buffer.concat(chunks).toString('utf8') }));
    }).on('error', reject);
  });
}

(async () => {
  console.log('[1/3] Auditing Server_TrungTam v3.5.0 Practical Minimalist Ergonomics...');
  const serverScript = path.join(SERVER_DIR, 'cardreader-central-server.js');
  execFileSync(process.execPath, ['--check', serverScript]);

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cmis-v350-'));
  const port = 19500 + Math.floor(Math.random() * 400);
  const proc = spawn(process.execPath, [serverScript], {
    cwd: tmpDir,
    env: {
      ...process.env,
      PORT: String(port),
      DATA_DIR: tmpDir,
      CR_SKIP_AUTOSTART_TUNNEL: '1',
      CR_DISABLE_MDNS: '1',
      CR_DISABLE_UDP_BEACON: '1'
    },
    stdio: 'ignore'
  });

  try {
    let health = null;
    for (let i = 0; i < 125; i++) {
      try {
        const r = await httpGet(`http://127.0.0.1:${port}/api/health`);
        if (r.status === 200) {
          health = JSON.parse(r.body);
          break;
        }
      } catch (_) {}
      await new Promise((r) => setTimeout(r, 120));
    }
    assert.ok(health && health.version >= '3.5.0', `Expected >= v3.5.0, got ${health && health.version}`);

    const res = await httpGet(`http://127.0.0.1:${port}/`);
    assert.strictEqual(res.status, 200);
    const html = res.body;

    // 1a. Topbar WS badge starts hidden when healthy
    assert.ok(html.includes('<span id="wsLiveBadge" class="tag tag-ok" hidden>Trực tuyến</span>'), 'Expected #wsLiveBadge hidden by default');
    // 1b. Localhost addr bar hidden by default in Quick mode
    assert.ok(html.includes('<div id="detLocalhostAddrBar" class="box-lh-addrbar" hidden>'), 'Expected #detLocalhostAddrBar hidden by default');
    // 1c. Wizard collapses to compact bar when all 3 steps complete
    assert.ok(html.includes('const allThreeReady = step1Ok && step2Ok && step3Ok;'), 'Missing auto-collapse 3-step wizard when all 3 steps complete');
    // 1d. Duplicate per-app batch buttons tucked into <details>
    assert.ok(html.includes('Thao tác riêng nâng cao cho PM Quẹt thẻ'), 'Missing collapsible advanced group for PM Quẹt thẻ batch');
    assert.ok(html.includes('Thao tác riêng nâng cao cho PM Chấm công'), 'Missing collapsible advanced group for PM Chấm công batch');
    // 1e. Secondary alert filters tucked into <details>
    assert.ok(html.includes('Bộ lọc nâng cao &amp; Từ khóa nhanh'), 'Missing collapsible secondary filters in Alerts tab');
    // 1f. Simplified 4-option grouping selector
    const grpSelM = html.match(/<select id="groupByModeSelect"[\s\S]*?<\/select>/);
    assert.ok(grpSelM, 'Missing #groupByModeSelect');
    const optCount = (grpSelM[0].match(/<option\b/g) || []).length;
    assert.strictEqual(optCount, 4, `Expected 4 simple grouping options, got ${optCount}`);
    console.log('   PASS: Server_TrungTam v3.5.0 practical zero-clutter layout verified.');
  } finally {
    await new Promise((resolve) => {
      proc.once('exit', resolve);
      proc.kill('SIGTERM');
      setTimeout(() => { try { proc.kill('SIGKILL'); } catch (_) {} resolve(); }, 1500);
    });
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch (_) {}
  }

  if (__env.crossRepo('e2e-v350-practical-ergonomics-ux.js')) {
  console.log('[2/3] Auditing paluzz (:8080 web_console + Native TV) Ergonomics...');
  const wc = fs.readFileSync(path.join(PALUZZ_DIR, 'app/src/main/assets/web_console.html'), 'utf8');
  assert.ok(wc.includes('id="hikAdvFold"'), 'Missing collapsible #hikAdvFold for Hikvision advanced hardware tools');
  assert.ok(wc.includes('Tùy chỉnh màn hình &amp; Phím TV nâng cao'), 'Missing collapsible TV screen advanced controls');
  assert.ok(wc.includes('Cài đặt kỹ thuật, Quyền hệ thống &amp; Sao lưu'), 'Missing consolidated technical settings fold');
  assert.ok(wc.includes("stepStrip.classList.toggle('hide', cCnt > 0 && !!s.isRunning)"), 'Missing auto-hide step strip when running 24/7');
  const hdrKt = fs.readFileSync(
    path.join(PALUZZ_DIR, 'app/src/main/java/com/edusing/chamcongtvbox/presentation/main/MainHeaderAndToolbar.kt'),
    'utf8'
  );
  assert.ok(
    hdrKt.includes('SystemInstallStatusStrip') && hdrKt.includes('Hệ thống 2/2: ĐÃ CÀI'),
    'Expected MainHeaderAndToolbar to explicitly display live 2-pillar installation status (ĐÃ CÀI / CHƯA CÀI)'
  );
  console.log('   PASS: paluzz practical progressive disclosure verified.');

  console.log('[3/3] Auditing cardreader (:8686 lan_portal + Native TV) Ergonomics...');
  const lanHtml = fs.readFileSync(path.join(CARDREADER_DIR, 'app/src/main/assets/lan_portal/index.html'), 'utf8');
  const lanJsPath = path.join(CARDREADER_DIR, 'app/src/main/assets/lan_portal/app.js');
  const lanJs = fs.readFileSync(lanJsPath, 'utf8');
  execFileSync(process.execPath, ['--check', lanJsPath]);
  assert.ok(lanHtml.includes('id="systemTabGrid"'), 'Missing #systemTabGrid for adaptive single-box layout');
  assert.ok(lanHtml.includes('id="lanPeerTreePanel" class="panel" hidden'), 'Expected #lanPeerTreePanel hidden when single box');
  assert.ok(lanHtml.includes('id="btnShowLanPeerTree"'), 'Missing #btnShowLanPeerTree button');
  assert.ok(lanJs.includes('lanStrip.hidden = hasCredentials && isTvRunningWeb'), 'Missing auto-hide #lanStepGuideStrip when running');
  assert.ok(lanJs.includes('sysGrid.style.gridTemplateColumns'), 'Missing adaptive 1-column system tab layout');
  console.log('   PASS: cardreader practical adaptive layout verified.');

  }

  console.log('\nALL v3.5.0 PRACTICAL ERGONOMICS & ZERO-CLUTTER CHECKS PASSED 100%!');
})().catch((err) => {
  console.error('E2E v3.5.0 FAILED:', err);
  process.exit(1);
});
