#!/usr/bin/env node
'use strict';
/**
 * ============================================================================
 * CMIS FULL-STACK PRODUCT PACKAGER (`backend/pack-release-zip.js`)
 * ============================================================================
 * Đóng gói trọn bộ Product hoàn chỉnh (Backend + Frontend + Web Bundler + Deploy VPS +
 * Công cụ mở khóa TV Box + Bộ cài 1-click Windows/macOS/Linux + Tự cập nhật GitHub 24/7)
 * thành gói ZIP sạch sẽ (0 file rác, 0 database cũ, 0 `.git` / `tests`) và xuất thẳng vào:
 *   1. ~/Downloads/Server_TrungTam.zip  (hoặc đường dẫn chỉ định qua `--out=...`)
 *   2. ../Server_TrungTam.zip
 * ============================================================================
 */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const ROOT_DIR = path.resolve(__dirname, '..');
const WORKSPACE_PARENT = path.resolve(ROOT_DIR, '..');
const DOWNLOADS_DIR = path.join(os.homedir(), 'Downloads');

const { syncIntoServer } = require(path.join(ROOT_DIR, 'web', 'build-bundle.js'));
const { PRODUCT_STATIC_FILES, isExecutableProductPath } = require('./github-product-ota.js');

function copyFileClean(srcAbs, dstAbs, executable = false) {
  if (!fs.existsSync(srcAbs)) return false;
  fs.mkdirSync(path.dirname(dstAbs), { recursive: true });
  fs.copyFileSync(srcAbs, dstAbs);
  try {
    fs.chmodSync(dstAbs, executable ? 0o755 : 0o644);
  } catch (_) {}
  return true;
}

function packProductZip() {
  // 1. Đồng bộ toàn bộ Frontend <-> Backend & cập nhật manifest SHA-256 trong server-version.json
  syncIntoServer();

  const tmpStage = fs.mkdtempSync(path.join(os.tmpdir(), 'cmis-full-product-zip-'));
  const pkgRoot = path.join(tmpStage, 'Server_TrungTam');
  fs.mkdirSync(pkgRoot, { recursive: true });

  let copiedCount = 0;
  try {
    // 2. Sao chép đầy đủ toàn bộ file Backend + Frontend + Web + Deploy + Bộ cài 1-click
    const allProductFiles = [...PRODUCT_STATIC_FILES, 'server-version.json'];
    for (const rel of allProductFiles) {
      const src = path.join(ROOT_DIR, rel);
      const dst = path.join(pkgRoot, rel);
      if (copyFileClean(src, dst, isExecutableProductPath(rel))) {
        copiedCount += 1;
      }
    }

    // 3. Sao chép bộ Công cụ mở khóa TV Box 1 lần vĩnh viễn (Windows + macOS)
    for (const [name, execFlag] of [
      ['Cai_Dat_TVBox_1_Lan_Vinh_Vien.bat', false],
      ['Cai_Dat_TVBox_1_Lan_Vinh_Vien.command', true]
    ]) {
      const candidates = [
        path.join(ROOT_DIR, 'Cong_Cu_Mo_Khoa_TVBox', name),
        path.join(ROOT_DIR, name),
        path.join(WORKSPACE_PARENT, name)
      ];
      const dstTool = path.join(pkgRoot, 'Cong_Cu_Mo_Khoa_TVBox', name);
      if (!fs.existsSync(dstTool)) {
        const found = candidates.find((p) => fs.existsSync(p));
        if (found && copyFileClean(found, dstTool, execFlag)) {
          copiedCount += 1;
        }
      }
    }

    // 3B. Đóng gói sẵn driver `mongodb` thuần JS (node_modules/) để giải nén trên bất kỳ máy nào cũng chạy MongoDB ngay 0 cần npm install
    const nmSrc = path.join(ROOT_DIR, 'node_modules');
    if (fs.existsSync(nmSrc)) {
      fs.cpSync(nmSrc, path.join(pkgRoot, 'node_modules'), {
        recursive: true,
        filter: (src) => !path.basename(src).startsWith('.DS_Store')
      });
    }

    // 4. Nạp cấu hình phát hành chuẩn:
    //    - Mặc định KHÔNG đóng gói khóa bí mật/Cloudflare Tunnel Token của máy dev vào bản ZIP phân phối
    //      để tránh lộ chứng chỉ gốc (.cloudflared/cert.pem) và tránh nhiều máy cài thử cùng chiếm tên miền cmis.io.vn gây lỗi 502!
    //    - Nếu muốn xuất gói backup cấu hình riêng cho chính máy chủ gốc, truyền cờ `--with-local-secrets`.
    const includeLocalSecrets = process.argv.includes('--with-local-secrets') && !process.argv.includes('--public-template-only');
    if (includeLocalSecrets) {
      const envPath = path.join(ROOT_DIR, '.env');
      if (fs.existsSync(envPath)) {
        copyFileClean(envPath, path.join(pkgRoot, '.env'), false);
        try { fs.chmodSync(path.join(pkgRoot, '.env'), 0o600); } catch (_) {}
        copiedCount += 1;
      }
      const notePath = path.join(ROOT_DIR, '.tai-khoan-admin.local.txt');
      if (fs.existsSync(notePath)) {
        copyFileClean(notePath, path.join(pkgRoot, 'TAI_KHOAN_ADMIN.local.txt'), false);
        try { fs.chmodSync(path.join(pkgRoot, 'TAI_KHOAN_ADMIN.local.txt'), 0o600); } catch (_) {}
        copiedCount += 1;
      }
      const cfCfg = path.join(ROOT_DIR, '.cloudflared', 'config.yml');
      if (fs.existsSync(cfCfg)) {
        copyFileClean(cfCfg, path.join(pkgRoot, '.cloudflared', 'config.yml'), false);
        copiedCount += 1;
      }
      // Sao chép đúng file credential <tunnelUuid>.json của CLOUDFLARE_TUNNEL_TOKEN đang dùng (KHÔNG bao giờ chép cert.pem gốc)
      if (fs.existsSync(envPath)) {
        try {
          const envTxt = fs.readFileSync(envPath, 'utf8');
          const tokM = envTxt.match(/^CLOUDFLARE_TUNNEL_TOKEN=(.+)$/m);
          const rawTok = tokM ? tokM[1].trim().replace(/^['"]|['"]$/g, '') : '';
          if (rawTok) {
            const dec = JSON.parse(Buffer.from(rawTok, 'base64').toString('utf8'));
            if (dec && typeof dec.t === 'string' && /^[0-9a-f-]{32,40}$/i.test(dec.t)) {
              const credSrc = path.join(ROOT_DIR, '.cloudflared', `${dec.t}.json`);
              if (fs.existsSync(credSrc)) {
                const credDst = path.join(pkgRoot, '.cloudflared', `${dec.t}.json`);
                copyFileClean(credSrc, credDst, false);
                try { fs.chmodSync(credDst, 0o600); } catch (_) {}
                copiedCount += 1;
              }
            }
          }
        } catch (_) {}
      }
    } else if (!process.argv.includes('--public-template-only')) {
      // Bản phát hành chạy ngay (Turnkey Release): tạo sẵn .env sạch từ .env.example (0 chứa Token riêng của máy dev)
      const envExPath = path.join(ROOT_DIR, '.env.example');
      if (fs.existsSync(envExPath)) {
        copyFileClean(envExPath, path.join(pkgRoot, '.env'), false);
        try { fs.chmodSync(path.join(pkgRoot, '.env'), 0o600); } catch (_) {}
        copiedCount += 1;
      }
    }

    // 5. Nén ZIP chuẩn đa nền tảng (0 kèm .DS_Store / __MACOSX)
    const builtZip = path.join(tmpStage, 'Server_TrungTam.zip');
    execFileSync('zip', ['-rqX', builtZip, 'Server_TrungTam'], { cwd: tmpStage });

    const customOutArg = process.argv.find((a) => a.startsWith('--out='));
    const targets = customOutArg
      ? [path.resolve(customOutArg.slice('--out='.length))]
      : [
          path.join(DOWNLOADS_DIR, 'Server_TrungTam.zip'),
          path.join(WORKSPACE_PARENT, 'Server_TrungTam.zip')
        ];

    const sizeBytes = fs.statSync(builtZip).size;
    for (const outZip of targets) {
      fs.mkdirSync(path.dirname(outZip), { recursive: true });
      const tmpOut = `${outZip}.tmp.${process.pid}`;
      fs.copyFileSync(builtZip, tmpOut);
      fs.renameSync(tmpOut, outZip);
      console.log(`[OK] Packed Full Product (${copiedCount} files, ${(sizeBytes / 1024).toFixed(1)} KB) -> ${outZip}`);
    }
    return { ok: true, copiedCount, sizeBytes, targets };
  } finally {
    fs.rmSync(tmpStage, { recursive: true, force: true });
  }
}

if (require.main === module) {
  packProductZip();
}

module.exports = { packProductZip };
