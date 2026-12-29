#!/usr/bin/env node
'use strict';

/**
 * CMIS Full-Stack Frontend <-> Backend Builder & Product Manifest Synchronizer (Zero Dependencies)
 * 1. Đồng bộ hai chiều giữa `frontend/` (cấu trúc Frontend chuẩn: index.html, styles/, core/, modules/, public/)
 *    và `web/` + `cardreader-central-server.js` (runtime nhúng sẵn Brotli tốc độ cao).
 * 2. Kiểm tra cú pháp `vm.Script` cho từng module Frontend và toàn bộ file Backend Server.
 * 3. Gắn mã băm nội dung 10 ký tự (`?v=<version>-<10hex>`) để chống kẹt cache trình duyệt.
 * 4. Tính toán danh mục SHA-256 + Git Blob SHA-1 của TOÀN BỘ file Backend & Frontend vào `server-version.json`
 *    để tính năng Tự cập nhật từ GitHub đồng bộ đầy đủ cả dự án khi có bất kỳ code mới nào.
 */

const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const crypto = require('node:crypto');

const ROOT_DIR = path.resolve(__dirname, '..');
const FRONTEND_DIR = path.join(ROOT_DIR, 'frontend');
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

const CORE_STYLE_PLACEHOLDER = '<!-- CMIS_PORTAL_CORE_STYLE_LINK -->';
const CORE_SCRIPT_PLACEHOLDER = '<!-- CMIS_PORTAL_CORE_SCRIPT_LINK -->';

function sha256Text(s) {
  return crypto.createHash('sha256').update(String(s || ''), 'utf8').digest('hex');
}

function syncTwoWayFile(fileA, fileB) {
  const hasA = fs.existsSync(fileA);
  const hasB = fs.existsSync(fileB);
  if (hasA && !hasB) {
    fs.mkdirSync(path.dirname(fileB), { recursive: true });
    fs.copyFileSync(fileA, fileB);
    return;
  }
  if (!hasA && hasB) {
    fs.mkdirSync(path.dirname(fileA), { recursive: true });
    fs.copyFileSync(fileB, fileA);
    return;
  }
  if (!hasA && !hasB) return;
  const txtA = fs.readFileSync(fileA, 'utf8');
  const txtB = fs.readFileSync(fileB, 'utf8');
  if (txtA === txtB) return;
  const stA = fs.statSync(fileA);
  const stB = fs.statSync(fileB);
  if (stB.mtimeMs > stA.mtimeMs + 5) {
    fs.writeFileSync(fileA, txtB, 'utf8');
  } else {
    fs.writeFileSync(fileB, txtA, 'utf8');
  }
}

function syncFrontendModularFiles() {
  fs.mkdirSync(path.join(FRONTEND_DIR, 'styles'), { recursive: true });
  fs.mkdirSync(path.join(FRONTEND_DIR, 'modules'), { recursive: true });
  fs.mkdirSync(path.join(FRONTEND_DIR, 'core'), { recursive: true });
  fs.mkdirSync(path.join(FRONTEND_DIR, 'public'), { recursive: true });

  syncTwoWayFile(CSS_FILE, path.join(FRONTEND_DIR, 'styles', 'cmis-ux.css'));
  for (const modName of MODULE_ORDER) {
    syncTwoWayFile(path.join(MODULES_DIR, modName), path.join(FRONTEND_DIR, 'modules', modName));
  }
}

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
  syncFrontendModularFiles();
  const rawCss = fs.readFileSync(CSS_FILE, 'utf8');
  const css = compactCss(rawCss);
  const jsParts = MODULE_ORDER.map((name) => {
    const fullPath = path.join(MODULES_DIR, name);
    const code = fs.readFileSync(fullPath, 'utf8');
    new vm.Script(code, { filename: name });
    return compactJs(code);
  });
  const js = jsParts.join('\n');
  new vm.Script(js, { filename: 'cmis-ux.bundle.js' });
  return { css, js, rawCssBytes: Buffer.byteLength(rawCss, 'utf8') };
}

function escapeTemplateLiteral(str) {
  return String(str)
    .replace(/\\/g, '\\\\')
    .replace(/`/g, '\\`')
    .replace(/\$\{/g, '\\${');
}

function syncPortalCoreAndFrontendShell(srvText, versionStr, cssRef, jsRef) {
  const startToken = 'const ADMIN_PORTAL_HTML = `';
  const endToken = '</html>`;';
  const hStart = srvText.indexOf(startToken);
  const hEnd = srvText.indexOf(endToken, hStart);
  if (hStart < 0 || hEnd < hStart) {
    throw new Error('Missing ADMIN_PORTAL_HTML block in cardreader-central-server.js');
  }

  const feIndexFile = path.join(FRONTEND_DIR, 'index.html');
  const feCoreCssFile = path.join(FRONTEND_DIR, 'styles', 'portal-core.css');
  const feCoreJsFile = path.join(FRONTEND_DIR, 'core', 'portal-core.js');
  const feFaviconFile = path.join(FRONTEND_DIR, 'public', 'favicon.svg');
  const feManifestFile = path.join(FRONTEND_DIR, 'public', 'manifest.webmanifest');
  const srvMtime = fs.statSync(SERVER_FILE).mtimeMs;

  const rawTpl = srvText.slice(hStart + startToken.length, hEnd + '</html>'.length);
  let evaluatedHtml = vm.runInNewContext('`' + rawTpl + '`', { SERVER_VERSION: versionStr }, { timeout: 2000 });

  // Nếu người dùng sửa trực tiếp file trong `frontend/index.html`, `portal-core.css` hoặc `portal-core.js` mới hơn file Server,
  // tự động gộp ngược vào `ADMIN_PORTAL_HTML` để cả 2 chiều luôn đồng nhất 100%!
  const feCoreExists = fs.existsSync(feIndexFile) && fs.existsSync(feCoreCssFile) && fs.existsSync(feCoreJsFile);
  const feEditedNewer = feCoreExists && (
    process.argv.includes('--from-frontend') ||
    fs.statSync(feIndexFile).mtimeMs > srvMtime + 50 ||
    fs.statSync(feCoreCssFile).mtimeMs > srvMtime + 50 ||
    fs.statSync(feCoreJsFile).mtimeMs > srvMtime + 50
  );

  let updatedSrvText = srvText;
  if (feEditedNewer) {
    const idxHtml = fs.readFileSync(feIndexFile, 'utf8');
    const coreCss = fs.readFileSync(feCoreCssFile, 'utf8');
    const coreJs = fs.readFileSync(feCoreJsFile, 'utf8');
    new vm.Script(coreJs, { filename: 'frontend/core/portal-core.js' });

    if (idxHtml.includes('href="/frontend/styles/portal-core.css') && idxHtml.includes('src="/frontend/core/portal-core.js')) {
      evaluatedHtml = idxHtml
        .replace(/<link rel="stylesheet" href="\/frontend\/styles\/portal-core\.css[^"]*">/, () => `<style>${coreCss}</style>`)
        .replace(/<script src="\/frontend\/core\/portal-core\.js[^"]*" defer><\/script>/, () => `<script>${coreJs}</script>`);
      evaluatedHtml = evaluatedHtml
        .replace(/\/web\/cmis-ux\.css\?v=[0-9A-Za-z._-]+"/g, cssRef + '"')
        .replace(/\/web\/cmis-ux\.js\?v=[0-9A-Za-z._-]+"/g, jsRef + '"');
      const reEscaped = escapeTemplateLiteral(evaluatedHtml);
      updatedSrvText = srvText.slice(0, hStart + startToken.length) + reEscaped + srvText.slice(hEnd + '</html>'.length);
    }
  }

  // Xuất bộ `frontend/` tách lớp sạch sẽ (HTML + CSS + Core JS + Public Assets) từ `evaluatedHtml` đã cập nhật cache-bust
  const syncedHtml = evaluatedHtml
    .replace(/\/frontend\/design-system\/tokens\.css(?:\?v=[0-9A-Za-z._-]+)?"/g, `/frontend/design-system/tokens.css?v=${versionStr}"`)
    .replace(/\/web\/cmis-ux\.css\?v=[0-9A-Za-z._-]+"/g, cssRef + '"')
    .replace(/\/web\/cmis-ux\.js\?v=[0-9A-Za-z._-]+"/g, jsRef + '"');
  const st1 = syncedHtml.indexOf('<style>');
  const st2 = syncedHtml.indexOf('</style>', st1);
  const sc1 = syncedHtml.indexOf('<script>');
  const sc2 = syncedHtml.indexOf('</script>', sc1);

  if (st1 > 0 && st2 > st1 && sc1 > st2 && sc2 > sc1) {
    const coreCssOut = syncedHtml.slice(st1 + '<style>'.length, st2);
    const coreJsOut = syncedHtml.slice(sc1 + '<script>'.length, sc2);
    new vm.Script(coreJsOut, { filename: 'portal-core.js' });

    const coreCssHash = sha256Text(coreCssOut).slice(0, 10);
    const coreJsHash = sha256Text(coreJsOut).slice(0, 10);
    const standaloneIndexHtml =
      syncedHtml.slice(0, st1) +
      `<link rel="stylesheet" href="/frontend/styles/portal-core.css?v=${versionStr}-${coreCssHash}">` +
      syncedHtml.slice(st2 + '</style>'.length, sc1) +
      `<script src="/frontend/core/portal-core.js?v=${versionStr}-${coreJsHash}" defer></script>` +
      syncedHtml.slice(sc2 + '</script>'.length);

    const writeIfChanged = (fp, content) => {
      if (!fs.existsSync(fp) || fs.readFileSync(fp, 'utf8') !== content) {
        fs.writeFileSync(fp, content, 'utf8');
      }
    };
    writeIfChanged(feCoreCssFile, coreCssOut);
    writeIfChanged(feCoreJsFile, coreJsOut);
    writeIfChanged(feIndexFile, standaloneIndexHtml);
  }

  const favMatch = srvText.match(/const CMIS_FAVICON_SVG = '([^']+)';/);
  if (favMatch && favMatch[1]) {
    if (!fs.existsSync(feFaviconFile) || fs.readFileSync(feFaviconFile, 'utf8') !== favMatch[1]) {
      fs.writeFileSync(feFaviconFile, favMatch[1], 'utf8');
    }
  }
  const webManifestObj = {
    name: 'CMIS · Trung Tâm Giám Sát & Điều Khiển TV Box',
    short_name: 'CMIS',
    description: 'Hệ thống giám sát & điều khiển tập trung Android TV Box trường học chuẩn toàn quốc',
    lang: 'vi',
    dir: 'ltr',
    start_url: '/',
    scope: '/',
    display: 'standalone',
    orientation: 'any',
    background_color: '#f4f6fb',
    theme_color: '#f4f6fb',
    icons: [
      { src: '/favicon.svg', sizes: '64x64', type: 'image/svg+xml', purpose: 'any' },
      { src: '/apple-touch-icon.svg', sizes: '180x180', type: 'image/svg+xml', purpose: 'maskable' }
    ]
  };
  const manifestJsonStr = JSON.stringify(webManifestObj, null, 2) + '\n';
  if (!fs.existsSync(feManifestFile) || fs.readFileSync(feManifestFile, 'utf8') !== manifestJsonStr) {
    fs.writeFileSync(feManifestFile, manifestJsonStr, 'utf8');
  }

  const feTokensJsonFile = path.join(FRONTEND_DIR, 'design-system', 'tokens.json');
  if (fs.existsSync(feTokensJsonFile)) {
    try {
      const tkObj = JSON.parse(fs.readFileSync(feTokensJsonFile, 'utf8'));
      if (tkObj && tkObj.version !== versionStr) {
        tkObj.version = versionStr;
        fs.writeFileSync(feTokensJsonFile, JSON.stringify(tkObj, null, 2) + '\n', 'utf8');
      }
    } catch (_) {}
  }

  return updatedSrvText;
}

function syncIntoServer(options = {}) {
  const quiet = Boolean(options.quiet);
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

  const verMatch = srv.match(/const SERVER_VERSION = '([0-9A-Za-z._-]+)';/);
  if (!verMatch) throw new Error('Missing SERVER_VERSION');
  const versionStr = verMatch[1];
  const shortHash = (s) => crypto.createHash('sha256').update(s, 'utf8').digest('hex').slice(0, 10);
  const cssRef = `/web/cmis-ux.css?v=${versionStr}-${shortHash(css)}`;
  const jsRef = `/web/cmis-ux.js?v=${versionStr}-${shortHash(js)}`;
  const cssLinkRe = /\/web\/cmis-ux\.css\?v=[0-9A-Za-z._-]+"/g;
  const jsLinkRe = /\/web\/cmis-ux\.js\?v=[0-9A-Za-z._-]+"/g;
  if ((srv.match(cssLinkRe) || []).length !== 1 || (srv.match(jsLinkRe) || []).length !== 1) {
    throw new Error('Expected exactly 1 <link> cmis-ux.css and 1 <script> cmis-ux.js reference in ADMIN_PORTAL_HTML');
  }
  srv = srv.replace(cssLinkRe, cssRef + '"').replace(jsLinkRe, jsRef + '"');
  srv = syncPortalCoreAndFrontendShell(srv, versionStr, cssRef, jsRef);
  fs.writeFileSync(SERVER_FILE, srv, 'utf8');

  // Kiểm tra biên dịch cú pháp toàn bộ Backend Server
  new vm.Script('(function(exports,require,module,__filename,__dirname){\n' + srv.replace(/^#![^\n]*\n/, '') + '\n})', { filename: 'cardreader-central-server.js' });

  // Cập nhật SHA-256 của file Server + Danh mục `productFiles` toàn bộ Backend & Frontend vào server-version.json (bảo toàn tính tất định / idempotent)
  const sha = crypto.createHash('sha256').update(fs.readFileSync(SERVER_FILE)).digest('hex');
  if (fs.existsSync(VERSION_FILE)) {
    const vj = JSON.parse(fs.readFileSync(VERSION_FILE, 'utf8'));
    const prevSig = `${vj.version || ''}|${vj.sha256 || ''}|${vj.productSha256 || ''}`;
    vj.version = versionStr;
    vj.sha256 = sha;
    try {
      const otaHelperPath = path.join(ROOT_DIR, 'backend', 'github-product-ota.js');
      if (fs.existsSync(otaHelperPath)) {
        const { computeLocalProductManifest } = require(otaHelperPath);
        const pm = computeLocalProductManifest(ROOT_DIR);
        vj.productFileCount = pm.fileCount;
        vj.productSha256 = pm.productSha256;
        vj.productFiles = pm.files;
      }
    } catch (_) {}
    const nextSig = `${vj.version || ''}|${vj.sha256 || ''}|${vj.productSha256 || ''}`;
    if (!vj.releasedAt || prevSig !== nextSig) {
      vj.releasedAt = new Date().toISOString();
    }
    fs.writeFileSync(VERSION_FILE, JSON.stringify(vj, null, 2) + '\n', 'utf8');
  }

  if (!quiet) {
    console.log(`[OK] Synced Full-Stack Frontend (frontend/ + web/) & Backend (${js.length} B JS + ${css.length} B CSS)`);
    console.log(`[OK] Updated server-version.json v${versionStr} sha256 = ${sha}`);
  }
}

if (require.main === module) {
  syncIntoServer();
}

module.exports = { buildBundles, syncIntoServer, MODULE_ORDER };
