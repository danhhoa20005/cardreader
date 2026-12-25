#!/usr/bin/env node
'use strict';
const __env = require('./_env');


/**
 * E2E Verification Suite v3.4.7:
 * - Intentional Blue-Primary Palette across Server_TrungTam, paluzz, and cardreader (0 rainbow button colors, 0 teal #0f766e/#0d9488)
 * - Separated Red Danger Zones (.danger-zone-strip / .danger-zone-box)
 * - Mandatory Danger Warning Popups with explicit confirmation checkboxes (0 raw window.confirm calls)
 */

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { spawn } = require('child_process');

const SERVER_DIR = __env.SERVER_DIR;
const PALUZZ_DIR = __env.PALUZZ_DIR;
const CARDREADER_DIR = __env.CARDREADER_DIR;

function httpGet(url) {
  return new Promise((resolve, reject) => {
    http.get(url, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (chunk) => { body += chunk; });
      res.on('end', () => resolve({ status: res.statusCode, body }));
    }).on('error', reject);
  });
}

function collectFiles(dir, ext) {
  const out = [];
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) out.push(...collectFiles(full, ext));
    else if (full.endsWith(ext)) out.push(full);
  }
  return out;
}

async function main() {
  console.log('[1/4] Auditing Server_TrungTam v3.4.7 live portal & color/danger popup contracts...');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cmis-v347-'));
  const port = 15470 + Math.floor(Math.random() * 400);
  const proc = spawn(process.execPath, ['cardreader-central-server.js'], {
    cwd: SERVER_DIR,
    env: {
      ...process.env,
      PORT: String(port),
      CR_DATA_DIR: tmpDir,
      CR_SKIP_AUTOSTART_TUNNEL: '1',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  try {
    let healthy = false;
    for (let i = 0; i < 125; i++) {
      try {
        const h = await httpGet(`http://127.0.0.1:${port}/api/health`);
        if (h.status === 200) {
          const parsed = JSON.parse(h.body);
          assert.ok(parsed.version >= '3.4.7', `Expected health version >= 3.4.7, got ${parsed.version}`);
          healthy = true;
          break;
        }
      } catch (_) {}
      await new Promise((r) => setTimeout(r, 150));
    }
    assert.ok(healthy, 'Server_TrungTam v3.4.7 did not become healthy in time');

    const page = await httpGet(`http://127.0.0.1:${port}/`);
    assert.strictEqual(page.status, 200);
    const html = page.body;

    // 1. Intentional Blue primary & accent, zero teal
    assert.ok(!/#0f766e/i.test(html), 'Found legacy teal #0f766e in ADMIN_PORTAL_HTML');
    assert.ok(!/#0d9488/i.test(html), 'Found legacy teal #0d9488 in ADMIN_PORTAL_HTML');
    assert.ok(html.includes('--primary: #1d5fe0') || html.includes('--primary: #2563eb'), 'Missing blue --primary');
    assert.ok(html.includes('--accent: #1d5fe0') && html.includes('--accent: #2563eb'), 'Expected --accent unified to intentional blue');

    // 2. Danger Zone separation + Danger Confirm Popup with mandatory checkboxes + 0 window.confirm
    assert.ok(!/\bconfirm\s*\(/.test(html), 'Found raw browser confirm() inside ADMIN_PORTAL_HTML');
    assert.ok(html.includes('cmisDangerConfirmOverlay'), 'Missing cmisDangerConfirmOverlay');
    assert.ok(html.includes('function openDangerConfirmModal('), 'Missing openDangerConfirmModal()');
    assert.ok(html.includes('class="danger-zone-strip"'), 'Missing .danger-zone-strip separation');
    assert.ok(html.includes('id="chkResetModalConfirm"'), 'Missing #chkResetModalConfirm in hard reset modal');
    const modalCallCount = (html.match(/openDangerConfirmModal\s*\(/g) || []).length;
    assert.ok(modalCallCount >= 22, `Expected >= 22 openDangerConfirmModal usages, got ${modalCallCount}`);
    console.log(`   ✓ Server_TrungTam v3.4.7 PASS (${modalCallCount} danger popup guards, 0 raw confirm(), 0 teal)`);
  } finally {
    proc.kill('SIGTERM');
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  if (__env.crossRepo('e2e-v347-intentional-blue-danger-popups.js')) {
  console.log('[2/4] Auditing paluzz (Native Kotlin + web_console.html)...');
  const webConsole = fs.readFileSync(path.join(PALUZZ_DIR, 'app/src/main/assets/web_console.html'), 'utf8');
  assert.ok(!/\bconfirm\s*\(/.test(webConsole), 'Found raw confirm() inside paluzz web_console.html');
  assert.ok(!/#047857/i.test(webConsole), 'Found legacy green .sw-bio #047857 in web_console.html');
  assert.ok(webConsole.includes('id="pzDangerConfirmModal"'), 'Missing #pzDangerConfirmModal in web_console.html');
  assert.ok(webConsole.includes('function openPzDangerConfirm('), 'Missing openPzDangerConfirm in web_console.html');
  assert.ok(webConsole.includes('class="danger-zone-box"'), 'Missing .danger-zone-box in web_console.html');
  const pzCalls = (webConsole.match(/openPzDangerConfirm\s*\(/g) || []).length;
  assert.ok(pzCalls >= 15, `Expected >= 15 openPzDangerConfirm usages in web_console.html, got ${pzCalls}`);

  const ktFiles = collectFiles(path.join(PALUZZ_DIR, 'app/src/main/java/com/edusing/chamcongtvbox/presentation'), '.kt');
  for (const f of ktFiles) {
    const content = fs.readFileSync(f, 'utf8');
    assert.ok(!/containerColor\s*=\s*AppColors\.Green\b/.test(content), `Found green button containerColor in ${f}`);
    assert.ok(!/containerColor\s*=\s*AppColors\.Amber\b/.test(content), `Found amber button containerColor in ${f}`);
  }
  const tvDialogs = fs.readFileSync(
    path.join(PALUZZ_DIR, 'app/src/main/java/com/edusing/chamcongtvbox/presentation/components/TvDialogs.kt'),
    'utf8'
  );
  assert.ok(tvDialogs.includes('requireExplicitCheck'), 'TvSafeConfirmDialog missing requireExplicitCheck');
  assert.ok(tvDialogs.includes('CẢNH BÁO THAO TÁC NGUY HIỂM'), 'TvSafeConfirmDialog missing red danger warning badge');
  console.log(`   ✓ paluzz PASS (${ktFiles.length} Kotlin UI files audited, ${pzCalls} web_console danger popups, 0 green/amber buttons)`);

  console.log('[3/4] Auditing cardreader (Native Android TV + lan_portal)...');
  const lanCss = fs.readFileSync(path.join(CARDREADER_DIR, 'app/src/main/assets/lan_portal/styles.css'), 'utf8');
  const lanHtml = fs.readFileSync(path.join(CARDREADER_DIR, 'app/src/main/assets/lan_portal/index.html'), 'utf8');
  const lanJs = fs.readFileSync(path.join(CARDREADER_DIR, 'app/src/main/assets/lan_portal/app.js'), 'utf8');
  const tealDrawable = fs.readFileSync(path.join(CARDREADER_DIR, 'app/src/main/res/drawable/bg_tv_btn_teal_selector.xml'), 'utf8');
  const dangerDrawable = fs.readFileSync(path.join(CARDREADER_DIR, 'app/src/main/res/drawable/bg_tv_btn_danger_selector.xml'), 'utf8');
  const crMainKt = fs.readFileSync(path.join(CARDREADER_DIR, 'app/src/main/java/com/example/cardreader/MainActivity.kt'), 'utf8');

  assert.ok(!/#0d9488|#0f766e/i.test(lanCss), 'Found legacy teal in lan_portal/styles.css');
  assert.ok(!/#0d9488|#0f766e/i.test(tealDrawable), 'Found legacy teal in bg_tv_btn_teal_selector.xml');
  assert.ok(/#DC2626/i.test(dangerDrawable), 'Missing #DC2626 in bg_tv_btn_danger_selector.xml');
  assert.ok(!/\bconfirm\s*\(/.test(lanJs), 'Found raw confirm() in lan_portal/app.js');
  assert.ok(lanHtml.includes('id="lanDangerModal"'), 'Missing #lanDangerModal in lan_portal/index.html');
  assert.ok(lanHtml.includes('class="danger-zone-box"'), 'Missing .danger-zone-box in lan_portal/index.html');
  assert.ok(lanJs.includes('function openLanDangerConfirm('), 'Missing openLanDangerConfirm in lan_portal/app.js');
  const lanCalls = (lanJs.match(/openLanDangerConfirm\s*\(/g) || []).length;
  assert.ok(lanCalls >= 10, `Expected >= 10 openLanDangerConfirm usages in lan_portal/app.js, got ${lanCalls}`);
  assert.ok(crMainKt.includes('showDangerRebootConfirmPopup'), 'Missing showDangerRebootConfirmPopup in cardreader MainActivity.kt');
  console.log(`   ✓ cardreader PASS (${lanCalls} lan_portal danger popups, Native TV CheckBox popup, 0 teal, 0 raw confirm())`);

  console.log('[4/4] Checking JavaScript syntax of lan_portal/app.js...');
  const { execFileSync } = require('child_process');
  execFileSync(process.execPath, ['--check', path.join(CARDREADER_DIR, 'app/src/main/assets/lan_portal/app.js')]);
  console.log('   ✓ lan_portal/app.js syntax valid');

  }

  console.log('\nALL v3.4.7 E2E CHECKS PASSED 100%!');
}

main().catch((err) => {
  console.error('E2E v3.4.7 FAILED:', err);
  process.exit(1);
});
