#!/usr/bin/env node
'use strict';
/**
 * ============================================================================
 * CMIS BACKEND ENTRY POINT (`backend/server.js`)
 * ============================================================================
 * Điểm khởi chạy chuẩn của tầng Backend trong kiến trúc Product hoàn chỉnh:
 *   - Chạy máy chủ 24/7 + Watchdog + GitHub Auto-OTA:  `npm start` hoặc `node backend/server.js`
 *   - Kiểm tra trạng thái Product & danh mục file:      `node backend/server.js --product-info`
 *   - Đóng gói ZIP Product hoàn chỉnh ra ~/Downloads:   `npm run pack:zip`
 * ============================================================================
 */

const path = require('node:path');
const ROOT_DIR = path.resolve(__dirname, '..');

if (process.argv.includes('--product-info')) {
  const pkg = require(path.join(ROOT_DIR, 'package.json'));
  const { computeLocalProductManifest } = require('./github-product-ota.js');
  const manifest = computeLocalProductManifest(ROOT_DIR);
  console.log(JSON.stringify({
    ok: true,
    product: pkg.name,
    version: pkg.version,
    trackedFiles: manifest.fileCount,
    productSha256: manifest.productSha256
  }, null, 2));
  process.exit(0);
}

// Uỷ quyền trực tiếp sang Core Runtime Engine (bảo toàn 100% Supervisor Watchdog, Hot-Restart exit 75 & CLI flags)
require(path.join(ROOT_DIR, 'cardreader-central-server.js'));
