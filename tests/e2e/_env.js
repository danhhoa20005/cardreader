'use strict';
/**
 * Môi trường dùng chung cho bộ E2E của Server_TrungTam.
 * - SERVER_DIR: thư mục gốc repo (nhánh `server`).
 * - WORKSPACE_ROOT: thư mục chứa 2 repo Android `paluzz/` và `cardreader/` (mặc định: thư mục cha).
 *   Đặt CMIS_WORKSPACE_ROOT để trỏ tới vị trí khác.
 * - Các kiểm tra xuyên repo Android chỉ chạy khi có đủ mã nguồn; nếu thiếu sẽ in [NOT_RUN] rõ ràng
 *   (không tính là PASS). Đặt CMIS_REQUIRE_CROSS_REPO=1 để bắt buộc (thiếu => FAIL).
 */
const fs = require('fs');
const path = require('path');

// Cô lập hoàn toàn máy chủ kiểm thử E2E trên loopback 127.0.0.1 (0 phát sóng UDP/mDNS ra mạng LAN làm ảnh hưởng TV Box thật)
if (!process.env.HOST) process.env.HOST = '127.0.0.1';
if (!process.env.CR_DISABLE_UDP_BEACON) process.env.CR_DISABLE_UDP_BEACON = '1';
if (!process.env.CR_DISABLE_MDNS) process.env.CR_DISABLE_MDNS = '1';

const SERVER_DIR = path.resolve(__dirname, '..', '..');
const WORKSPACE_ROOT = process.env.CMIS_WORKSPACE_ROOT
  ? path.resolve(process.env.CMIS_WORKSPACE_ROOT)
  : path.resolve(SERVER_DIR, '..');

function detectAndroidRepo(name) {
  const d = path.join(WORKSPACE_ROOT, name);
  return fs.existsSync(path.join(d, 'app', 'src', 'main')) ? d : null;
}

const PALUZZ_DIR = detectAndroidRepo('paluzz');
const CARDREADER_DIR = detectAndroidRepo('cardreader');
const EXPECTED_VERSION = JSON.parse(fs.readFileSync(path.join(SERVER_DIR, 'package.json'), 'utf8')).version;

function crossRepo(label) {
  if (PALUZZ_DIR && CARDREADER_DIR) return true;
  const msg = `${label}: thiếu mã nguồn Android paluzz/cardreader tại ${WORKSPACE_ROOT}`;
  if (process.env.CMIS_REQUIRE_CROSS_REPO === '1') throw new Error('[FAIL] ' + msg);
  console.log(`[NOT_RUN] ${msg} — phần kiểm tra xuyên repo Android KHÔNG được chạy (đặt CMIS_WORKSPACE_ROOT để chạy đủ).`);
  return false;
}

function rootSetupScriptsAvailable() {
  return fs.existsSync(path.join(WORKSPACE_ROOT, 'Cai_Dat_TVBox_1_Lan_Vinh_Vien.command'))
    && fs.existsSync(path.join(WORKSPACE_ROOT, 'Cai_Dat_TVBox_1_Lan_Vinh_Vien.bat'));
}

module.exports = { SERVER_DIR, WORKSPACE_ROOT, PALUZZ_DIR, CARDREADER_DIR, EXPECTED_VERSION, crossRepo, rootSetupScriptsAvailable };
