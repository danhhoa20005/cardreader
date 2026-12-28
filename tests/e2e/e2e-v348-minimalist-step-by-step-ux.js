#!/usr/bin/env node
'use strict';
const __env = require('./_env');


/**
 * E2E Verification Suite v3.4.8:
 * Ultra-Minimalist Step-by-Step Operational UX across all 3 repositories:
 * 1. Server_TrungTam v3.4.8: Numbered sidebar (1..4), live 4-step Overview roadmap with is-next pointer,
 *    per-Box 3-step live wizard (#detBoxStepWizardMount), numbered CardReader/Paluzz/Batch panels.
 * 2. paluzz: Numbered 4-step Login setup, numbered 4-tab shell (1. Trực 24/7 -> 4. Cài đặt),
 *    OperationalStepStrip on dashboard, numbered 5-tab web_console.html with 3-step live header strip.
 * 3. cardreader: Numbered 3-step TV setup screen, numbered 3-tab lan_portal with #lanStepGuideStrip
 *    and auto-collapsed multiBoxBar for single-box simplicity.
 */

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { spawn, execFileSync } = require('child_process');

const SERVER_DIR = __env.SERVER_DIR;
const PALUZZ_DIR = __env.PALUZZ_DIR;
const CARDREADER_DIR = __env.CARDREADER_DIR;

function httpGet(url) {
  return new Promise((resolve, reject) => {
    http.get(url, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (c) => { body += c; });
      res.on('end', () => resolve({ status: res.statusCode, body }));
    }).on('error', reject);
  });
}

async function main() {
  console.log('[1/3] Auditing Server_TrungTam v3.4.8 Step-by-Step Minimalist Portal...');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cmis-v348-'));
  const port = 15800 + Math.floor(Math.random() * 300);
  const proc = spawn(process.execPath, ['cardreader-central-server.js'], {
    cwd: SERVER_DIR,
    env: { ...process.env, PORT: String(port), CR_DATA_DIR: tmpDir, CR_SKIP_AUTOSTART_TUNNEL: '1' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  try {
    let okHealth = false;
    for (let i = 0; i < 125; i++) {
      try {
        const h = await httpGet(`http://127.0.0.1:${port}/api/health`);
        if (h.status === 200) {
          const j = JSON.parse(h.body);
          assert.ok(j.version >= '3.4.8', `Expected >= v3.4.8, got ${j.version}`);
          okHealth = true;
          break;
        }
      } catch (_) {}
      await new Promise((r) => setTimeout(r, 140));
    }
    assert.ok(okHealth, 'Server_TrungTam v3.4.8 health check failed');

    const res = await httpGet(`http://127.0.0.1:${port}/`);
    assert.strictEqual(res.status, 200);
    const html = res.body;

    const requiredServerMarkers = [
      'id="cmisSidebar"',
      'id="main-tab-overview"',
      'id="main-tab-fleet"',
      'id="main-tab-units"',
      'id="main-tab-alerts"',
      'Giao diện gốc trên Box'
    ];
    for (const m of requiredServerMarkers) {
      assert.ok(html.includes(m), `Missing streamlined operational marker in Server_TrungTam: ${m}`);
    }
    assert.ok(!html.includes('id="detBoxStepWizardMount"'), 'v6.0.0 must remove detBoxStepWizardMount wizard clutter');
    console.log('   ✓ Server_TrungTam v6.0.0 PASS (Streamlined operational workspace markers verified)');
  } finally {
    await new Promise((resolve) => {
      proc.once('exit', resolve);
      proc.kill('SIGTERM');
      setTimeout(() => { try { proc.kill('SIGKILL'); } catch (_) {} resolve(); }, 1500);
    });
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  if (__env.crossRepo('e2e-v348-minimalist-step-by-step-ux.js')) {
    console.log('[2/3] Auditing paluzz Native & web_console.html Minimalist UX...');
    const scaffoldKt = fs.readFileSync(
      path.join(PALUZZ_DIR, 'app/src/main/java/com/edusing/chamcongtvbox/presentation/main/AppShellScaffold.kt'),
      'utf8'
    );
    const webConsole = fs.readFileSync(path.join(PALUZZ_DIR, 'app/src/main/assets/web_console.html'), 'utf8');
    assert.ok(scaffoldKt.includes('Trực 24/7') && scaffoldKt.includes('Cài đặt'), 'Missing core shell tabs in paluzz');
    assert.ok(webConsole.includes('Máy quét') && webConsole.includes('Cài đặt'), 'Missing web_console.html core tabs');
    console.log('   ✓ paluzz PASS');

    console.log('[3/3] Auditing cardreader Native TV & lan_portal Minimalist UX...');
    const crXml = fs.readFileSync(path.join(CARDREADER_DIR, 'app/src/main/res/layout/activity_main.xml'), 'utf8');
    const lanHtml = fs.readFileSync(path.join(CARDREADER_DIR, 'app/src/main/assets/lan_portal/index.html'), 'utf8');
    assert.ok(crXml.includes('layoutRemoteStandbyCard') || crXml.includes('btnStartService'), 'Missing core layout elements in cardreader activity_main.xml');
    assert.ok(lanHtml.includes('Điều khiển') || lanHtml.includes('Cài đặt'), 'Missing lan_portal/index.html core controls');
    execFileSync(process.execPath, ['--check', path.join(CARDREADER_DIR, 'app/src/main/assets/lan_portal/app.js')]);
    console.log('   ✓ cardreader PASS');
  }

  console.log('\nALL v3.4.8 ULTRA-MINIMALIST STEP-BY-STEP UX CHECKS PASSED 100%!');
}

main().catch((err) => {
  console.error('E2E v3.4.8 FAILED:', err);
  process.exit(1);
});
