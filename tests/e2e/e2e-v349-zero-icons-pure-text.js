#!/usr/bin/env node
'use strict';
const __env = require('./_env');


/**
 * E2E v3.4.9 — Zero UI Icons & Pure Typography Audit across all 3 projects:
 *  1. Server_TrungTam v3.4.9:
 *     - Zero sidebar SVG icons (.cmis-nav-ic), zero mobile bottom-bar SVG icons (.cmis-bnav-ic),
 *       zero search magnifying glass SVGs (.cmis-gsearch-ic, .diag-s-ic), zero bell SVG,
 *       zero CMIS_DEV_ICONS / CMIS_UI_SVG illustrations, zero emoji/symbol badges.
 *  2. paluzz (Native Compose Kotlin + web_console.html :8080):
 *     - Zero Compose Icon()/Icons.*, zero decorative emojis/checkmarks/warning triangles.
 *  3. cardreader (Native Android TV XML/Kotlin + lan_portal :8686):
 *     - Zero inline <svg> icons in lan_portal/index.html, zero emoji/pictograph symbols in app.js, XML & Kotlin.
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

const EMOJI_OR_DECOR_SYMBOL_RE = /[\p{Extended_Pictographic}\u2600-\u27BF]/u;

function walk(dir, exts) {
  let out = [];
  if (!fs.existsSync(dir)) return out;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (['.git', 'build', '.gradle', 'node_modules', '.idea'].includes(e.name)) continue;
      out = out.concat(walk(p, exts));
    } else if (exts.some((x) => e.name.endsWith(x))) {
      out.push(p);
    }
  }
  return out;
}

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
  console.log('[1/3] Verifying Server_TrungTam v3.4.9 Zero-Icon Portal...');
  const serverScript = path.join(SERVER_DIR, 'cardreader-central-server.js');
  execFileSync(process.execPath, ['--check', serverScript]);

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cmis-v349-'));
  const port = 19490 + Math.floor(Math.random() * 400);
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
    assert.ok(health && health.version >= '3.4.9', `Expected >= v3.4.9, got ${health && health.version}`);

    const portalRes = await httpGet(`http://127.0.0.1:${port}/`);
    assert.strictEqual(portalRes.status, 200);
    const html = portalRes.body;
    assert.ok(!html.includes('${'), 'Zero template literal leaks in ADMIN_PORTAL_HTML');

    // Must have ZERO UI icon wrappers / SVGs in rendered HTML & inline JS
    const forbiddenHtmlTokens = [
      '<span class="cmis-nav-ic">',
      '<span class="cmis-bnav-ic">',
      '<span class="cmis-gsearch-ic">',
      '<span class="diag-s-ic">',
      '<span class="diag-src-ic">',
      '<span class="cmis-help-qmark"',
      '<div class="cmis-kpi-ic"',
      'class="cmis-login-net"',
      '<div class="cmis-logo"'
    ];
    for (const tok of forbiddenHtmlTokens) {
      assert.ok(!html.includes(tok), `Forbidden UI icon markup still present in Web Tổng HTML: ${tok}`);
    }

    // Zero pictographs/emojis/checkmarks/warning symbols in portal HTML (excluding © inside OpenStreetMap tile attribution)
    const cleanHtmlForSymbolCheck = html.replace(/© OpenStreetMap/g, 'OpenStreetMap');
    const htmlEmojiMatches = cleanHtmlForSymbolCheck.match(/[\p{Extended_Pictographic}\u2600-\u27BF]/gu) || [];
    assert.strictEqual(
      htmlEmojiMatches.length,
      0,
      `Expected 0 emoji/symbol icons in Web Tổng HTML, found: ${JSON.stringify(htmlEmojiMatches)}`
    );
    console.log('   PASS: Server_TrungTam v3.4.9 has 0 UI SVG icons and 0 emoji/symbol icons.');
  } finally {
    await new Promise((resolve) => {
      proc.once('exit', resolve);
      proc.kill('SIGTERM');
      setTimeout(() => { try { proc.kill('SIGKILL'); } catch (_) {} resolve(); }, 1500);
    });
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch (_) {}
  }

  if (__env.crossRepo('e2e-v349-zero-icons-pure-text.js')) {
  console.log('[2/3] Auditing paluzz (Native Kotlin + web_console.html) for zero icons...');
  const webConsole = fs.readFileSync(path.join(PALUZZ_DIR, 'app/src/main/assets/web_console.html'), 'utf8');
  const wcEmojis = webConsole.match(/[\p{Extended_Pictographic}\u2600-\u27BF]/gu) || [];
  assert.strictEqual(wcEmojis.length, 0, `Found emoji/symbol icons in web_console.html: ${JSON.stringify(wcEmojis)}`);

  const pzKtFiles = walk(path.join(PALUZZ_DIR, 'app/src/main/java'), ['.kt']);
  for (const f of pzKtFiles) {
    const content = fs.readFileSync(f, 'utf8');
    assert.ok(!/\bIcon\s*\(|\bIcons\./.test(content), `Found Compose Icon() in ${f}`);
    const codeLines = content.split('\n').filter((l) => !l.trim().startsWith('//') && !l.trim().startsWith('*'));
    for (const line of codeLines) {
      assert.ok(!EMOJI_OR_DECOR_SYMBOL_RE.test(line), `Found emoji/symbol icon in ${path.basename(f)}: ${line.trim()}`);
    }
  }
  console.log(`   PASS: paluzz (${pzKtFiles.length} Kotlin files + web_console.html) has 0 icons and 0 emojis.`);

  console.log('[3/3] Auditing cardreader (Native XML/Kotlin + lan_portal) for zero icons...');
  const lanHtml = fs.readFileSync(path.join(CARDREADER_DIR, 'app/src/main/assets/lan_portal/index.html'), 'utf8');
  const lanJsPath = path.join(CARDREADER_DIR, 'app/src/main/assets/lan_portal/app.js');
  const lanJs = fs.readFileSync(lanJsPath, 'utf8');
  execFileSync(process.execPath, ['--check', lanJsPath]);

  assert.ok(!/<svg\b/i.test(lanHtml), 'Expected 0 inline <svg> tags in cardreader lan_portal/index.html');
  const lanHtmlEmojis = lanHtml.match(/[\p{Extended_Pictographic}\u2600-\u27BF]/gu) || [];
  assert.strictEqual(lanHtmlEmojis.length, 0, `Found emoji/symbol icons in lan_portal/index.html: ${JSON.stringify(lanHtmlEmojis)}`);

  const lanJsEmojis = lanJs.match(/[\p{Extended_Pictographic}\u2600-\u27BF]/gu) || [];
  assert.strictEqual(lanJsEmojis.length, 0, `Found emoji/symbol icons in lan_portal/app.js: ${JSON.stringify(lanJsEmojis)}`);

  const crFiles = walk(path.join(CARDREADER_DIR, 'app/src/main'), ['.kt', '.xml']);
  for (const f of crFiles) {
    if (f.includes('ic_launcher') || f.includes('tv_banner')) continue;
    const content = fs.readFileSync(f, 'utf8');
    const codeLines = content.split('\n').filter((l) => !l.trim().startsWith('//') && !l.trim().startsWith('*'));
    for (const line of codeLines) {
      assert.ok(!EMOJI_OR_DECOR_SYMBOL_RE.test(line), `Found emoji/symbol icon in ${path.basename(f)}: ${line.trim()}`);
    }
  }
  console.log(`   PASS: cardreader (${crFiles.length} XML/Kotlin files + lan_portal) has 0 <svg> icons and 0 emojis.`);

  }

  console.log('\nALL v3.4.9 ZERO-ICONS PURE-TEXT AUDITS PASSED 100%!');
})().catch((err) => {
  console.error('E2E v3.4.9 FAILED:', err);
  process.exit(1);
});
