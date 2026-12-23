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

    const requiredServerStepMarkers = [
      '1. Đơn vị &amp; phân hiệu',
      '2. Thiết bị &amp; điều khiển',
      '3. Điều khiển đồng loạt',
      '4. Cảnh báo sự cố',
      'Bước 1: Chọn TV Box',
      'id="detBoxStepWizardMount"',
      'Giao diện gốc trên Box',
      'Bước 1: Chọn Hệ thống &amp; Trang mở trên TV',
      'Bước 2: Điều khiển vận hành hàng ngày',
      'Bước 1: Kết nối Máy chấm công &amp; Đồng bộ nhân sự',
      'Bước 2: Chạy trực chấm công 24/7',
      'Bước 1: Lọc &amp; Chọn các TV Box cần điều khiển',
      'Bước 2: Chọn lệnh vận hành chung cho các máy đã chọn',
      'Bước 3: Kiểm tra danh sách máy đã chọn theo từng phần mềm',
      'Bước 1: Trợ năng TV',
      'Bước 2: Trường &amp; Tài khoản',
      'Bước 3: Vận hành 24/7'
    ];
    for (const m of requiredServerStepMarkers) {
      assert.ok(html.includes(m), `Missing v3.4.8 step-by-step marker in Server_TrungTam: ${m}`);
    }
    console.log('   ✓ Server_TrungTam v3.4.8 PASS (17 step-by-step workflow markers verified)');
  } finally {
    proc.kill('SIGTERM');
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  if (__env.crossRepo('e2e-v348-minimalist-step-by-step-ux.js')) {
  console.log('[2/3] Auditing paluzz Native & web_console.html Step-by-Step UX...');
  const scaffoldKt = fs.readFileSync(
    path.join(PALUZZ_DIR, 'app/src/main/java/com/edusing/chamcongtvbox/presentation/main/AppShellScaffold.kt'),
    'utf8'
  );
  const mainScreenKt = fs.readFileSync(
    path.join(PALUZZ_DIR, 'app/src/main/java/com/edusing/chamcongtvbox/presentation/main/MainScreen.kt'),
    'utf8'
  );
  const loginFormKt = fs.readFileSync(
    path.join(PALUZZ_DIR, 'app/src/main/java/com/edusing/chamcongtvbox/presentation/login/LoginFormCard.kt'),
    'utf8'
  );
  const webConsole = fs.readFileSync(path.join(PALUZZ_DIR, 'app/src/main/assets/web_console.html'), 'utf8');

  assert.ok(scaffoldKt.includes('"1. Trực 24/7", "2. Đồng bộ", "3. Trên máy", "4. Cài đặt"'), 'Missing numbered shell tabs in paluzz');
  assert.ok(mainScreenKt.includes('OperationalStepStrip'), 'Missing OperationalStepStrip in MainScreen.kt');
  assert.ok(loginFormKt.includes('Bước 3: Điền 4 thông tin bắt buộc (*)'), 'Missing numbered login step header');
  assert.ok(loginFormKt.includes('Bước 4: Hoàn tất & Bắt đầu vận hành →'), 'Missing numbered login submit button');
  for (const m of ['1. Máy quét', '2. Đồng bộ nhân sự', '3. Nhật ký trực', '4. Xem màn hình TV', '5. Cài đặt', 'id="pzConsoleStepStrip"']) {
    assert.ok(webConsole.includes(m), `Missing web_console.html step marker: ${m}`);
  }
  console.log('   ✓ paluzz PASS (Native 4-step setup + OperationalStepStrip + numbered 5-tab web_console verified)');

  console.log('[3/3] Auditing cardreader Native TV & lan_portal Step-by-Step UX...');
  const crXml = fs.readFileSync(path.join(CARDREADER_DIR, 'app/src/main/res/layout/activity_main.xml'), 'utf8');
  const lanHtml = fs.readFileSync(path.join(CARDREADER_DIR, 'app/src/main/assets/lan_portal/index.html'), 'utf8');
  const lanJs = fs.readFileSync(path.join(CARDREADER_DIR, 'app/src/main/assets/lan_portal/app.js'), 'utf8');

  assert.ok(crXml.includes('Bước 2: Điền 5 thông tin của Trường (*)'), 'Missing Bước 2 title in cardreader activity_main.xml');
  assert.ok(crXml.includes('Trình tự lắp đặt &amp; vận hành (3 bước)'), 'Missing 3-step guide title in cardreader activity_main.xml');
  for (const m of ['1. Chọn trang &amp; Điều khiển TV', '2. Cài đặt Tài khoản', '3. Bảo trì &amp; Cập nhật', 'id="lanStepGuideStrip"']) {
    assert.ok(lanHtml.includes(m), `Missing lan_portal/index.html step marker: ${m}`);
  }
  execFileSync(process.execPath, ['--check', path.join(CARDREADER_DIR, 'app/src/main/assets/lan_portal/app.js')]);
  assert.ok(lanJs.includes('lanStep1Btn') && lanJs.includes('multiBar.hidden'), 'Missing live step strip or auto-hide multiBoxBar in lan_portal/app.js');
  console.log('   ✓ cardreader PASS (Native TV 3-step layout + numbered 3-tab lan_portal + live step strip verified)');

  }

  console.log('\nALL v3.4.8 ULTRA-MINIMALIST STEP-BY-STEP UX CHECKS PASSED 100%!');
}

main().catch((err) => {
  console.error('E2E v3.4.8 FAILED:', err);
  process.exit(1);
});
