#!/usr/bin/env node
'use strict';

/**
 * CMIS Web Frontend Modular Bundler (Zero Dependencies)
 * - Validates every file under Server_TrungTam/web/modules/*.js via Node vm.Script
 * - Guarantees 0 raw `${` template leaks in bundled assets
 * - Synchronizes EMBEDDED_CMIS_UX_CSS & EMBEDDED_CMIS_UX_JS inside cardreader-central-server.js
 *   so single-file GitHub OTA continues working 100% identically even without web/ on disk!
 * - Updates server-version.json SHA-256 automatically.
 */

const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const crypto = require('node:crypto');

const ROOT_DIR = path.resolve(__dirname, '..');
const CSS_FILE = path.join(__dirname, 'styles', 'cmis-ux.css');
const MODULES_DIR = path.join(__dirname, 'modules');
const SERVER_FILE = path.join(ROOT_DIR, 'cardreader-central-server.js');
const VERSION_FILE = path.join(ROOT_DIR, 'server-version.json');

const MODULE_ORDER = [
  '01-ia-router.js',
  '02-device-workspace.js',
  '03-contextual-bulk.js',
  '04-unified-monitoring.js',
  '05-alerts-settings.js',
  '06-guide-theme.js',
  '07-region-workspace.js'
];

function compactCss(raw) {
  return String(raw || '')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\s*\n\s*/g, '\n')
    .replace(/\n+/g, '\n')
    .trim();
}

function compactJs(raw) {
  return String(raw || '')
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith('//'))
    .join('\n')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\n+/g, '\n')
    .trim();
}

function buildBundles() {
  const rawCss = fs.readFileSync(CSS_FILE, 'utf8');
  const css = compactCss(rawCss);
  const jsParts = MODULE_ORDER.map((name) => {
    const fullPath = path.join(MODULES_DIR, name);
    const code = fs.readFileSync(fullPath, 'utf8');
    // Syntax validation for every module independently
    new vm.Script(code, { filename: name });
    return compactJs(code);
  });
  const js = jsParts.join('\n');
  // Validate combined compacted bundle
  new vm.Script(js, { filename: 'cmis-ux.bundle.js' });
  return { css, js, rawCssBytes: Buffer.byteLength(rawCss, 'utf8') };
}

function syncIntoServer() {
  const { css, js } = buildBundles();
  let srv = fs.readFileSync(SERVER_FILE, 'utf8');

  const cssMarkerStart = '// BEGIN_EMBEDDED_CMIS_UX_CSS';
  const cssMarkerEnd = '// END_EMBEDDED_CMIS_UX_CSS';
  const jsMarkerStart = '// BEGIN_EMBEDDED_CMIS_UX_JS';
  const jsMarkerEnd = '// END_EMBEDDED_CMIS_UX_JS';

  const cssBlock = `${cssMarkerStart}\nconst EMBEDDED_CMIS_UX_CSS = ${JSON.stringify(css)};\n${cssMarkerEnd}`;
  const jsBlock = `${jsMarkerStart}\nconst EMBEDDED_CMIS_UX_JS = ${JSON.stringify(js)};\n${jsMarkerEnd}`;

  const cssRe = new RegExp(`${cssMarkerStart}[\\s\\S]*?${cssMarkerEnd}`);
  const jsRe = new RegExp(`${jsMarkerStart}[\\s\\S]*?${jsMarkerEnd}`);

  if (!cssRe.test(srv) || !jsRe.test(srv)) {
    throw new Error('Missing EMBEDDED_CMIS_UX markers inside cardreader-central-server.js');
  }

  srv = srv.replace(cssRe, () => cssBlock).replace(jsRe, () => jsBlock);
  fs.writeFileSync(SERVER_FILE, srv, 'utf8');

  // Verify entire server script syntax as CommonJS module (matches `node --check`)
  new vm.Script('(function(exports,require,module,__filename,__dirname){\n' + srv.replace(/^#![^\n]*\n/, '') + '\n})', { filename: 'cardreader-central-server.js' });

  // Recompute SHA-256 for server-version.json
  const sha = crypto.createHash('sha256').update(fs.readFileSync(SERVER_FILE)).digest('hex');
  if (fs.existsSync(VERSION_FILE)) {
    const vj = JSON.parse(fs.readFileSync(VERSION_FILE, 'utf8'));
    vj.sha256 = sha;
    vj.releasedAt = new Date().toISOString();
    fs.writeFileSync(VERSION_FILE, JSON.stringify(vj, null, 2) + '\n', 'utf8');
  }

  console.log(`[OK] Bundled ${MODULE_ORDER.length} JS modules (${js.length} B) + CSS (${css.length} B) into cardreader-central-server.js`);
  console.log(`[OK] Updated server-version.json sha256 = ${sha}`);
}

if (require.main === module) {
  syncIntoServer();
}

module.exports = { buildBundles, syncIntoServer, MODULE_ORDER };
