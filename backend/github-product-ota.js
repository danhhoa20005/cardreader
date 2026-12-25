'use strict';
/**
 * ============================================================================
 * CMIS BACKEND — FULL-PRODUCT GITHUB AUTO-UPDATE ENGINE (ZERO DEPENDENCIES)
 * ============================================================================
 * Tự động đồng bộ TOÀN BỘ mã nguồn Product (Backend + Frontend + Bundler + Deploy + Bộ cài)
 * từ GitHub mỗi khi có code mới mà KHÔNG CẦN cài đặt `git` trên máy chủ khách hàng:
 *  - So khớp danh mục SHA-256 `productFiles` trong `server-version.json` HOẶC
 *    cây Git Blob SHA-1 trực tiếp từ GitHub Trees API (`/git/trees/<commitSha>?recursive=1`)
 *    -> Kể cả sửa lẻ 1 file CSS/JS ngay trên web GitHub cũng tự nhận biết & tải về!
 *  - Chỉ tải đúng những file Backend/Frontend thay đổi, kiểm tra cú pháp `vm.Script` trong RAM,
 *    tự build lại bundle nếu sửa file lẻ trong `frontend/` hoặc `web/`, sao lưu `.ota-backup/`,
 *    ghi nguyên tử xuống ổ cứng và giữ nguyên 100% dữ liệu/cấu hình (`.env`, DB, `backups/`).
 * ============================================================================
 */

const crypto = require('node:crypto');
const fs = require('node:fs');
const https = require('node:https');
const http = require('node:http');
const path = require('node:path');
const vm = require('node:vm');
const Module = require('node:module');

const PRODUCT_STATIC_FILES = [
  'cardreader-central-server.js',
  'package.json',
  'README.md',
  'ARCHITECTURE.md',
  '.env.example',
  'server.bat',
  'CAI_DAT_SERVER_24x7_MAC_LINUX.command',
  'CAI_DAT_SERVER_24x7_WINDOWS.bat',
  'backend/server.js',
  'backend/mongodb-store.js',
  'backend/github-product-ota.js',
  'backend/pack-release-zip.js',
  'backend/verify-release.js',
  'frontend/index.html',
  'frontend/design-system/tokens.json',
  'frontend/design-system/tokens.css',
  'frontend/styles/portal-core.css',
  'frontend/styles/cmis-ux.css',
  'frontend/core/portal-core.js',
  'frontend/modules/01-ia-router.js',
  'frontend/modules/02-device-workspace.js',
  'frontend/modules/03-contextual-bulk.js',
  'frontend/modules/04-unified-monitoring.js',
  'frontend/modules/05-alerts-settings.js',
  'frontend/modules/06-guide-theme.js',
  'frontend/modules/07-region-workspace.js',
  'frontend/public/favicon.svg',
  'frontend/public/apple-touch-icon.svg',
  'frontend/public/manifest.webmanifest',
  'frontend/public/illustrations/security-shield-2fa.svg',
  'frontend/public/illustrations/server-cloud.svg',
  'frontend/public/illustrations/lan-switch.svg',
  'frontend/public/illustrations/tvbox-kiosk.svg',
  'frontend/public/illustrations/scanner-usb-rfid.svg',
  'frontend/public/illustrations/scanner-face-fp.svg',
  'frontend/public/illustrations/unit-zone-province.svg',
  'frontend/public/illustrations/unit-school-campus.svg',
  'web/build-bundle.js',
  'web/styles/cmis-ux.css',
  'web/modules/01-ia-router.js',
  'web/modules/02-device-workspace.js',
  'web/modules/03-contextual-bulk.js',
  'web/modules/04-unified-monitoring.js',
  'web/modules/05-alerts-settings.js',
  'web/modules/06-guide-theme.js',
  'web/modules/07-region-workspace.js',
  'deploy/cmis.service',
  'deploy/install-vps-cmis.sh',
  'deploy/nginx-cmis.conf',
  'Cong_Cu_Mo_Khoa_TVBox/Cai_Dat_TVBox_1_Lan_Vinh_Vien.bat',
  'Cong_Cu_Mo_Khoa_TVBox/Cai_Dat_TVBox_1_Lan_Vinh_Vien.command'
];

const PROTECTED_LOCAL_PREFIXES = [
  '.env',
  '.tai-khoan-admin.local.txt',
  'TAI_KHOAN_ADMIN.local.txt',
  '.server-master.key',
  'cardreader-central-db.json',
  'backups/',
  '.cloudflared/',
  '.git/',
  '.ota-backup/',
  'mongodb-data/',
  'node_modules/'
];

function isSafeProductRelativePath(relPath) {
  const clean = String(relPath || '').replace(/\\/g, '/').replace(/^\/+/, '');
  if (!clean || clean.includes('..') || path.isAbsolute(clean)) return false;
  for (const p of PROTECTED_LOCAL_PREFIXES) {
    if (clean === p || clean.startsWith(p)) return false;
  }
  return (
    PRODUCT_STATIC_FILES.includes(clean) ||
    clean === 'server-version.json' ||
    /^(backend|frontend|web|deploy|Cong_Cu_Mo_Khoa_TVBox)\/[A-Za-z0-9_./-]+$/.test(clean)
  );
}

function isExecutableProductPath(relPath) {
  return /\.(command|sh)$/i.test(relPath) ||
    relPath === 'cardreader-central-server.js' ||
    relPath === 'backend/server.js' ||
    relPath === 'backend/pack-release-zip.js' ||
    relPath === 'backend/verify-release.js' ||
    relPath === 'web/build-bundle.js';
}

function sha256Hex(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex').toLowerCase();
}

function gitBlobSha1(buf) {
  const header = Buffer.from(`blob ${buf.length}\0`, 'utf8');
  return crypto.createHash('sha1').update(header).update(buf).digest('hex').toLowerCase();
}

function computeAggregateProductSha(fileEntries) {
  const sorted = fileEntries
    .slice()
    .sort((a, b) => (a.path < b.path ? -1 : (a.path > b.path ? 1 : 0)));
  const payload = sorted.map((f) => `${f.path}:${f.sha256}`).join('\n');
  return sha256Hex(Buffer.from(payload, 'utf8'));
}

function computeLocalProductManifest(rootDir) {
  const files = [];
  for (const rel of PRODUCT_STATIC_FILES) {
    const abs = path.join(rootDir, rel);
    if (!fs.existsSync(abs)) continue;
    const st = fs.statSync(abs);
    if (!st.isFile()) continue;
    const buf = fs.readFileSync(abs);
    files.push({
      path: rel,
      sha256: sha256Hex(buf),
      gitBlobSha: gitBlobSha1(buf),
      size: buf.length,
      executable: isExecutableProductPath(rel)
    });
  }
  return {
    fileCount: files.length,
    productSha256: computeAggregateProductSha(files),
    files
  };
}

function isDiskSemverHigher(a, b) {
  const pa = String(a || '').replace(/^v/i, '').split('.').map((n) => parseInt(n, 10) || 0);
  const pb = String(b || '').replace(/^v/i, '').split('.').map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < 3; i++) {
    if ((pa[i] || 0) > (pb[i] || 0)) return true;
    if ((pa[i] || 0) < (pb[i] || 0)) return false;
  }
  return false;
}

function hasLocalProductDriftFromManifest(rootDir, remoteManifest) {
  if (!remoteManifest || !Array.isArray(remoteManifest.productFiles) || !remoteManifest.productFiles.length) {
    return false;
  }
  try {
    const pkgPath = path.join(rootDir, 'package.json');
    if (remoteManifest.version && fs.existsSync(pkgPath)) {
      const diskVer = JSON.parse(fs.readFileSync(pkgPath, 'utf8')).version;
      if (diskVer && isDiskSemverHigher(diskVer, remoteManifest.version)) {
        return false;
      }
    }
  } catch (_) {}
  for (const item of remoteManifest.productFiles) {
    if (!item || !isSafeProductRelativePath(item.path) || !item.sha256) continue;
    const abs = path.join(rootDir, item.path);
    if (!fs.existsSync(abs)) return true;
    try {
      const localSha = sha256Hex(fs.readFileSync(abs));
      if (localSha !== String(item.sha256).toLowerCase()) return true;
    } catch (_) {
      return true;
    }
  }
  return false;
}

function fetchBufferSimple(rawUrl, headers = {}, timeoutMs = 18000, redirectsLeft = 5) {
  return new Promise((resolve, reject) => {
    let parsed;
    try {
      parsed = new URL(rawUrl);
    } catch (_) {
      reject(new Error('URL không hợp lệ: ' + rawUrl));
      return;
    }
    const client = parsed.protocol === 'https:' ? https : http;
    const req = client.get(parsed, {
      timeout: timeoutMs,
      headers: {
        'User-Agent': 'CMIS-Product-OTA/4.2',
        'Accept': '*/*',
        'Cache-Control': 'no-cache',
        ...headers
      }
    }, (res) => {
      const code = res.statusCode || 0;
      if (code >= 301 && code <= 308 && res.headers.location) {
        res.resume();
        if (redirectsLeft <= 0) {
          reject(new Error('Quá nhiều lần chuyển hướng HTTP'));
          return;
        }
        const nextUrl = new URL(res.headers.location, parsed).toString();
        fetchBufferSimple(nextUrl, headers, timeoutMs, redirectsLeft - 1).then(resolve, reject);
        return;
      }
      if (code < 200 || code >= 300) {
        res.resume();
        reject(new Error(`HTTP ${code} (${rawUrl})`));
        return;
      }
      const chunks = [];
      let total = 0;
      res.on('data', (c) => {
        total += c.length;
        if (total > 20 * 1024 * 1024) {
          req.destroy(new Error('Tệp vượt quá giới hạn 20MB'));
          return;
        }
        chunks.push(c);
      });
      res.on('end', () => resolve(Buffer.concat(chunks)));
    });
    req.on('timeout', () => req.destroy(new Error('Hết thời gian chờ tải tệp OTA')));
    req.on('error', reject);
  });
}

async function fetchGithubCommitTreeIfAvailable(repoSlug, commitSha, githubToken = '') {
  if (!repoSlug || !commitSha || !/^[0-9a-f]{40}$/i.test(commitSha)) return null;
  const headers = { Accept: 'application/vnd.github+json' };
  if (githubToken) headers.Authorization = `Bearer ${githubToken}`;
  try {
    const buf = await fetchBufferSimple(`https://api.github.com/repos/${repoSlug}/git/trees/${commitSha}?recursive=1`, headers, 10000);
    const obj = JSON.parse(buf.toString('utf8'));
    if (!obj || !Array.isArray(obj.tree)) return null;
    return obj.tree.filter((t) => t && t.type === 'blob' && isSafeProductRelativePath(t.path));
  } catch (_) {
    return null;
  }
}

function validateJsFileInRam(relPath, contentUtf8) {
  if (!/\.js$/i.test(relPath)) return;
  const stripped = String(contentUtf8 || '').replace(/^#![^\r\n]*/, '');
  if (relPath.startsWith('frontend/') || relPath.startsWith('web/modules/')) {
    new vm.Script(stripped, { filename: relPath });
  } else {
    new vm.Script(Module.wrap(stripped), { filename: relPath });
  }
}

/**
 * Đồng bộ toàn bộ các file Backend + Frontend thay đổi từ GitHub (hoặc Custom OTA Base URL)
 */
async function syncProductFilesFromRemote(opts) {
  const {
    rootDir,
    repoSlug = '',
    branchName = 'server-stable',
    commitSha = '',
    githubToken = '',
    remoteManifest = null,
    customBaseUrl = ''
  } = opts || {};

  const toDownload = []; // { path, expectedSha256, expectedGitBlobSha, executable }
  const seen = new Set();

  // 1. Ưu tiên danh mục `productFiles` trong `server-version.json`
  if (remoteManifest && Array.isArray(remoteManifest.productFiles)) {
    for (const f of remoteManifest.productFiles) {
      if (!f || !isSafeProductRelativePath(f.path) || f.path === 'cardreader-central-server.js') continue;
      const abs = path.join(rootDir, f.path);
      let needsSync = !fs.existsSync(abs);
      if (!needsSync && f.sha256) {
        try {
          const curSha = sha256Hex(fs.readFileSync(abs));
          needsSync = curSha !== String(f.sha256).toLowerCase();
        } catch (_) {
          needsSync = true;
        }
      }
      if (needsSync && !seen.has(f.path)) {
        seen.add(f.path);
        toDownload.push({
          path: f.path,
          expectedSha256: f.sha256 ? String(f.sha256).toLowerCase() : '',
          expectedGitBlobSha: f.gitBlobSha ? String(f.gitBlobSha).toLowerCase() : '',
          executable: Boolean(f.executable || isExecutableProductPath(f.path))
        });
      }
    }
  }

  // 2. Nếu có Commit SHA trên GitHub, kiểm tra thêm GitHub Git Tree để bắt được cả những commit sửa lẻ trên web GitHub
  if (!customBaseUrl && repoSlug && commitSha && /^[0-9a-f]{40}$/i.test(commitSha)) {
    const treeBlobs = await fetchGithubCommitTreeIfAvailable(repoSlug, commitSha, githubToken);
    if (Array.isArray(treeBlobs)) {
      for (const blob of treeBlobs) {
        if (!blob.path || blob.path === 'cardreader-central-server.js' || blob.path === 'server-version.json' || seen.has(blob.path)) continue;
        const abs = path.join(rootDir, blob.path);
        let needsSync = !fs.existsSync(abs);
        if (!needsSync && blob.sha) {
          try {
            const localBlobSha = gitBlobSha1(fs.readFileSync(abs));
            needsSync = localBlobSha !== String(blob.sha).toLowerCase();
          } catch (_) {
            needsSync = true;
          }
        }
        if (needsSync) {
          seen.add(blob.path);
          toDownload.push({
            path: blob.path,
            expectedSha256: '',
            expectedGitBlobSha: blob.sha ? String(blob.sha).toLowerCase() : '',
            executable: isExecutableProductPath(blob.path)
          });
        }
      }
    }
  }

  const pruneObsoleteIllustrations = () => {
    if (!remoteManifest || !Array.isArray(remoteManifest.productFiles) || !remoteManifest.productFiles.length) return;
    const allowedRel = new Set(remoteManifest.productFiles.map((f) => f && f.path).filter(Boolean));
    const illuDir = path.join(rootDir, 'frontend', 'public', 'illustrations');
    if (!fs.existsSync(illuDir)) return;
    for (const fn of fs.readdirSync(illuDir)) {
      if (!fn.endsWith('.svg')) continue;
      const rel = `frontend/public/illustrations/${fn}`;
      if (!allowedRel.has(rel)) {
        try { fs.unlinkSync(path.join(illuDir, fn)); } catch (_) {}
      }
    }
  };

  if (!toDownload.length) {
    pruneObsoleteIllustrations();
    return { ok: true, updatedFiles: [], rebuiltFrontendBundle: false };
  }

  // 3. Tải toàn bộ file thay đổi vào RAM & kiểm tra toàn vẹn + cú pháp JS trước khi ghi đĩa
  const authHeaders = {};
  if (githubToken && !customBaseUrl) authHeaders.Authorization = `Bearer ${githubToken}`;
  const refSegment = commitSha && /^[0-9a-f]{40}$/i.test(commitSha) ? commitSha : encodeURIComponent(branchName);
  const bust = commitSha ? '' : `?cb=${Date.now()}`;

  const downloadedPayloads = [];
  for (const item of toDownload) {
    const fileUrl = customBaseUrl
      ? `${customBaseUrl.replace(/\/+$/, '')}/${item.path}${bust}`
      : `https://raw.githubusercontent.com/${repoSlug}/${refSegment}/${item.path}${bust}`;
    const buf = await fetchBufferSimple(fileUrl, authHeaders, 18000);
    if (item.expectedSha256 && sha256Hex(buf) !== item.expectedSha256) {
      throw new Error(`Tệp ${item.path} sai mã SHA-256 — đã hủy cập nhật để bảo vệ hệ thống.`);
    }
    if (!item.expectedSha256 && item.expectedGitBlobSha && gitBlobSha1(buf) !== item.expectedGitBlobSha) {
      throw new Error(`Tệp ${item.path} sai mã Git Blob SHA — đã hủy cập nhật.`);
    }
    validateJsFileInRam(item.path, buf.toString('utf8'));
    downloadedPayloads.push({ ...item, buf });
  }

  // 4. Sao lưu các file cũ vào `.ota-backup/` và ghi đè nguyên tử
  const backupRoot = path.join(rootDir, '.ota-backup');
  const backupManifest = [];
  for (const item of downloadedPayloads) {
    const dstAbs = path.join(rootDir, item.path);
    const bakAbs = path.join(backupRoot, item.path);
    if (fs.existsSync(dstAbs)) {
      fs.mkdirSync(path.dirname(bakAbs), { recursive: true });
      fs.copyFileSync(dstAbs, bakAbs);
      backupManifest.push({ path: item.path, existed: true, executable: item.executable });
    } else {
      backupManifest.push({ path: item.path, existed: false, executable: item.executable });
    }
  }
  fs.mkdirSync(backupRoot, { recursive: true });
  fs.writeFileSync(path.join(backupRoot, 'ota-files-backup.json'), JSON.stringify({ backedUpAt: new Date().toISOString(), files: backupManifest }, null, 2), 'utf8');

  const updatedFiles = [];
  for (const item of downloadedPayloads) {
    const dstAbs = path.join(rootDir, item.path);
    fs.mkdirSync(path.dirname(dstAbs), { recursive: true });
    const tmpAbs = `${dstAbs}.ota.tmp.${process.pid}`;
    const mode = item.executable ? 0o755 : 0o644;
    const fd = fs.openSync(tmpAbs, 'w', mode);
    try {
      fs.writeFileSync(fd, item.buf);
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    fs.renameSync(tmpAbs, dstAbs);
    updatedFiles.push(item.path);
  }
  pruneObsoleteIllustrations();

  return {
    ok: true,
    updatedFiles
  };
}

function rollbackProductFilesBackup(rootDir) {
  const backupRoot = path.join(rootDir, '.ota-backup');
  const metaFile = path.join(backupRoot, 'ota-files-backup.json');
  if (!fs.existsSync(metaFile)) return [];
  const restored = [];
  try {
    const meta = JSON.parse(fs.readFileSync(metaFile, 'utf8'));
    for (const item of (meta.files || [])) {
      if (!item || !isSafeProductRelativePath(item.path)) continue;
      const dstAbs = path.join(rootDir, item.path);
      const bakAbs = path.join(backupRoot, item.path);
      if (item.existed && fs.existsSync(bakAbs)) {
        fs.mkdirSync(path.dirname(dstAbs), { recursive: true });
        const tmpAbs = `${dstAbs}.rb.tmp.${process.pid}`;
        fs.copyFileSync(bakAbs, tmpAbs);
        if (item.executable) {
          try { fs.chmodSync(tmpAbs, 0o755); } catch (_) {}
        }
        fs.renameSync(tmpAbs, dstAbs);
        restored.push(item.path);
      }
    }
  } catch (_) {}
  return restored;
}

module.exports = {
  PRODUCT_STATIC_FILES,
  isSafeProductRelativePath,
  isExecutableProductPath,
  sha256Hex,
  gitBlobSha1,
  computeLocalProductManifest,
  hasLocalProductDriftFromManifest,
  fetchGithubCommitTreeIfAvailable,
  syncProductFilesFromRemote,
  rollbackProductFilesBackup
};
