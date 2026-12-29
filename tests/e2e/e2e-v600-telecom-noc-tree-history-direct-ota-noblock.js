'use strict';
const __env = require('./_env');

/**
 * E2E v6.0.0 + Android v3.5.0 — Telecom NOC Overview, Full Left Sidebar (cmis-web),
 * Connection Tree + Pre-Disconnect IP Box / IP Switch History, Direct Remote Config & APK OTA,
 * Zero Guides, Zero Mandatory Permission Locks & Post-Reset Auto-Launch Reliability.
 */

const assert = require('node:assert');
const fs = require('node:fs');
const http = require('node:http');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');

const SERVER_JS = path.join(__env.SERVER_DIR, 'cardreader-central-server.js');

function findFreePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.listen(0, '127.0.0.1', () => {
      const p = s.address().port;
      s.close(() => resolve(p));
    });
    s.on('error', reject);
  });
}

function httpReq(port, method, urlPath, body, token) {
  return new Promise((resolve, reject) => {
    const payload = body !== undefined && body !== null ? Buffer.from(JSON.stringify(body), 'utf8') : null;
    const headers = {};
    if (payload) {
      headers['Content-Type'] = 'application/json';
      headers['Content-Length'] = payload.length;
    }
    if (token) headers.Authorization = `Bearer ${token}`;
    const r = http.request({ hostname: '127.0.0.1', port, path: urlPath, method, headers, timeout: 8000 }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const buf = Buffer.concat(chunks);
        const text = buf.toString('utf8');
        let json = null;
        try { json = JSON.parse(text); } catch (_) {}
        resolve({ status: res.statusCode, headers: res.headers, buf, text, json });
      });
    });
    r.on('error', reject);
    r.on('timeout', () => r.destroy(new Error('timeout')));
    if (payload) r.write(payload);
    r.end();
  });
}

(async () => {
  console.log('=== E2E v6.0.0 + Android v3.5.0: TELECOM NOC, CONNECTION TREE & PRE-DISCONNECT IP HISTORY ===');

  // ── 1. STATIC & UI CONTRACT AUDIT (0 GUIDES, FULL LEFT SIDEBAR, 0 PERMISSION LOCKS) ──
  const pkg = JSON.parse(fs.readFileSync(path.join(__env.SERVER_DIR, 'package.json'), 'utf8'));
  assert.ok(pkg.version >= '6.0.0', 'package.json phải ở phiên bản >= 6.0.0');

  const indexHtml = fs.readFileSync(path.join(__env.SERVER_DIR, 'frontend/index.html'), 'utf8');
  const iaRouterJs = fs.readFileSync(path.join(__env.SERVER_DIR, 'frontend/modules/01-ia-router.js'), 'utf8');
  const devWsJs = fs.readFileSync(path.join(__env.SERVER_DIR, 'frontend/modules/02-device-workspace.js'), 'utf8');
  const guideThemeJs = fs.readFileSync(path.join(__env.SERVER_DIR, 'frontend/modules/06-guide-theme.js'), 'utf8');

  assert.ok(indexHtml.includes('data-theme="light"') && indexHtml.includes('data-sidebar-style="dark"'),
    'index.html phải mặc định nền Sáng kèm thanh menu trái màu tối chuẩn cmis-web');
  for (const bannedId of ['id="btnOpenGuideCenter"', 'id="btnMenuOpenGuide"', 'id="cmisGuideModal"', 'id="cmisGuideTourCard"', 'id="loginSystemInstallStrip"', 'id="btnToggleCompactNav"', 'id="detBoxStepWizardMount"']) {
    assert.ok(!indexHtml.includes(bannedId), `index.html phải gỡ sạch phần tử hướng dẫn / thu gọn cũ: ${bannedId}`);
  }
  assert.ok(iaRouterJs.includes("section: 'GIÁM SÁT'") && iaRouterJs.includes("section: 'VẬN HÀNH'") && iaRouterJs.includes("section: 'QUẢN TRỊ'"),
    '01-ia-router.js phải phô diễn đầy đủ 3 nhóm menu trái GIÁM SÁT / VẬN HÀNH / QUẢN TRỊ chuẩn cmis-web');
  assert.ok(iaRouterJs.includes('uxNocHierarchyCard') && iaRouterJs.includes('uxNocNewDevicesCard') && iaRouterJs.includes('uxNocActiveAlertsCard'),
    '01-ia-router.js phải có đầy đủ bảng phân cấp Tỉnh -> Xã -> Trường -> Phân hiệu, DS Máy mới, Cảnh báo & DS Máy cũ trên Tổng quan');
  assert.ok(!devWsJs.includes('id="uxDevConfigPermLockGate"'),
    '02-device-workspace.js phải gỡ bỏ cổng khóa quyền bắt buộc chặn cấu hình từ xa');
  assert.ok(guideThemeJs.length < 15000, '06-guide-theme.js phải tinh gọn chỉ giữ quản lý Theme Sáng/Tối (0 chứa hướng dẫn/tour rườm rà)');
  console.log('[PASS] 1/4 Giao diện tinh gọn 0 hướng dẫn, menu trái đầy đủ chuẩn cmis-web & 0 khóa quyền bắt buộc');

  // ── 2. LIVE BACKEND E2E: PRE-DISCONNECT IP BOX / IP SWITCH HISTORY, CLUSTER SWITCH OUTAGE & DIRECT OTA/CONFIG ──
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cmis-v600-'));
  const port = await findFreePort();
  const ADM_PW = 'TelecomNoc_V600#2026';
  const proc = spawn(process.execPath, [SERVER_JS], {
    cwd: __env.SERVER_DIR,
    env: {
      ...process.env,
      PORT: String(port),
      DATA_DIR: tmpDir,
      ADMIN_PASSWORD: ADM_PW,
      DEVICE_ONLINE_THRESHOLD_MS: '1200',
      HEARTBEAT_SECONDS: '1',
      MONGODB_ENABLED: '0',
      CR_NO_SUPERVISOR: '1',
      CR_SKIP_AUTOSTART_TUNNEL: '1',
      CR_DISABLE_UDP_BEACON: '1',
      CR_DISABLE_MDNS: '1'
    },
    stdio: ['ignore', 'pipe', 'pipe']
  });

  try {
    let ready = false;
    for (let i = 0; i < 120 && !ready; i++) {
      try { ready = (await httpReq(port, 'GET', '/api/health')).status === 200; } catch (_) {}
      if (!ready) await new Promise((r) => setTimeout(r, 100));
    }
    assert.ok(ready, 'Server v6.0.0 phải khởi động thành công');
    const health = await httpReq(port, 'GET', '/api/health');
    assert.strictEqual(health.json.version, pkg.version);

    const loginRes = await httpReq(port, 'POST', '/api/auth/login', { username: 'admin', password: ADM_PW });
    assert.strictEqual(loginRes.status, 200);
    const tok = loginRes.json.token;

    // Tạo Trường + Phân hiệu chuẩn
    const schRes = await httpReq(port, 'POST', '/api/units/schools', {
      name: 'Trường THPT Viễn Thông Hà Nội',
      provinceId: 'pr_vn_01',
      wardId: 'wa_vn_00004',
      branchNames: ['Cơ sở chính']
    }, tok);
    assert.strictEqual(schRes.status, 200);
    const schoolId = schRes.json.item.id;
    const branchId = schRes.json.createdBranches[0].id;

    // Sync 2 Box cùng cắm chung Switch 192.168.50.1 (với quyền Trợ năng & Home OS đều TẮT để chứng minh 0 bị báo đỏ quyền!)
    const syncBox1 = await httpReq(port, 'POST', '/api/device/sync', {
      type: 'hello',
      deviceId: 'noc_box_sw50_01',
      deviceToken: 'tok_noc_box_sw50_01_secret',
      deviceCategory: 'TV_BOX',
      mac: 'AA:BB:60:50:00:01',
      network: {
        lanIps: ['192.168.50.11'],
        boxIp: '192.168.50.11',
        switchIp: '192.168.50.1',
        gatewayIp: '192.168.50.1',
        switchMac: 'CC:DD:EE:50:00:01',
        transport: 'LAN'
      },
      status: {
        deviceName: 'Box Cổng 1',
        lanIp: '192.168.50.11',
        versionName: '3.5.0',
        accessibilityKnown: true,
        accessibilityEnabled: false,
        systemHomeOsKnown: true,
        isDefaultHomeLauncher: false,
        allMandatoryPermissionsGranted: false
      }
    });
    assert.strictEqual(syncBox1.status, 200);

    const syncBox2 = await httpReq(port, 'POST', '/api/device/sync', {
      type: 'hello',
      deviceId: 'noc_box_sw50_02',
      deviceToken: 'tok_noc_box_sw50_02_secret',
      deviceCategory: 'PALUZZ_BOX',
      mac: 'AA:BB:60:50:00:02',
      network: {
        lanIps: ['192.168.50.12'],
        boxIp: '192.168.50.12',
        switchIp: '192.168.50.1',
        switchMac: 'CC:DD:EE:50:00:01'
      },
      status: {
        deviceName: 'Box Chấm Công Cổng 2',
        lanIp: '192.168.50.12',
        versionName: '3.5.0',
        attendanceRunning: true,
        accessibilityKnown: true,
        accessibilityEnabled: false,
        isDefaultHomeLauncher: false
      }
    });
    assert.strictEqual(syncBox2.status, 200);

    // Sync Box 3 mới chưa gán (chỉ gửi lanIp -> tự suy luận IP Switch .1)
    const syncBox3 = await httpReq(port, 'POST', '/api/device/sync', {
      type: 'hello',
      deviceId: 'noc_box_new_03',
      deviceToken: 'tok_noc_box_new_03_secret',
      deviceCategory: 'TV_BOX',
      mac: 'AA:BB:60:99:00:03',
      status: {
        deviceName: 'Box Mới Cắm Mạng',
        lanIp: '10.20.30.88',
        versionName: '3.5.0'
      }
    });
    assert.strictEqual(syncBox3.status, 200);

    // Kiểm tra: 0 có bất kỳ cảnh báo đỏ ERR_MISSING_ACCESSIBILITY / ERR_MISSING_SYSTEM_HOME_OS nào!
    const diagBefore = await httpReq(port, 'GET', '/api/diagnostics', null, tok);
    assert.strictEqual(diagBefore.status, 200);
    const permErrs = (diagBefore.json.items || []).filter((x) =>
      x.code === 'ERR_MISSING_ACCESSIBILITY' || x.code === 'ERR_MISSING_SYSTEM_HOME_OS' || x.code === 'ERR_MISSING_24X7_PERMS'
    );
    assert.strictEqual(permErrs.length, 0, 'Phải loại bỏ 100% cảnh báo khóa quyền bắt buộc trên TV Box');

    // Gán & Cấu hình trực tiếp từ xa cho Box 1 & Box 2 (không cần nhập SĐT đầu mối hay bật quyền trên TV!)
    const qs1 = await httpReq(port, 'POST', '/api/admin/quick-setup', {
      deviceKeys: ['noc_box_sw50_01'],
      provinceId: 'pr_vn_01',
      wardId: 'wa_vn_00004',
      schoolId,
      branchId,
      systemMode: 'DONTRA',
      username: 'thpt_vienthong_hn',
      password: 'SchoolPass123'
    }, tok);
    assert.strictEqual(qs1.status, 200, 'Cấu hình trực tiếp từ xa phải thành công dễ dàng không bị chặn bởi trường phụ');

    const qs2 = await httpReq(port, 'POST', '/api/admin/quick-setup', {
      deviceKeys: ['noc_box_sw50_02'],
      provinceId: 'pr_vn_01',
      wardId: 'wa_vn_00004',
      schoolId,
      branchId,
      systemMode: 'PALUZZ'
    }, tok);
    assert.strictEqual(qs2.status, 200);

    // Đẩy cập nhật phần mềm APK trực tiếp từ xa cho Box 1 qua POST /api/admin/devices/:id/ota
    const otaRes = await httpReq(port, 'POST', '/api/admin/devices/noc_box_sw50_01/ota', { forceInstall: false }, tok);
    assert.strictEqual(otaRes.status, 200);
    assert.strictEqual(otaRes.json.ok, true);

    // Kiểm tra Box 1 kéo lệnh update_install ở nhịp sync kế tiếp & đồng thời đổi IP Box 192.168.50.11 -> 192.168.50.25
    const pullOtaSync = await httpReq(port, 'POST', '/api/device/sync', {
      type: 'sync',
      deviceId: 'noc_box_sw50_01',
      deviceToken: syncBox1.json.deviceToken,
      deviceCategory: 'TV_BOX',
      network: {
        boxIp: '192.168.50.25',
        switchIp: '192.168.50.1',
        switchMac: 'CC:DD:EE:50:00:01'
      },
      status: {
        lanIp: '192.168.50.25',
        versionName: '3.5.0'
      }
    });
    assert.strictEqual(pullOtaSync.status, 200);
    assert.ok(Array.isArray(pullOtaSync.json.commands) && pullOtaSync.json.commands.some((c) => c.commandType === 'update_install'),
      'TV Box phải nhận trực tiếp lệnh update_install từ xa');
    assert.ok(pullOtaSync.json.desiredConfig && pullOtaSync.json.desiredConfig.username === 'thpt_vienthong_hn',
      'TV Box phải nhận trực tiếp cấu hình tài khoản trường từ xa');

    // Kiểm tra Box 3 (máy mới chưa gán) tự suy luận switchIp = 10.20.30.1
    const chBox3 = await httpReq(port, 'GET', '/api/devices/noc_box_new_03/connection-history', null, tok);
    assert.strictEqual(chBox3.status, 200);
    assert.strictEqual(chBox3.json.boxIp, '10.20.30.88');
    assert.strictEqual(chBox3.json.switchIp, '10.20.30.1');
    assert.strictEqual(chBox3.json.switchIpSource, 'inferred_subnet');

    console.log('[PASS] 2/4 Cấu hình & Update APK trực tiếp từ xa + ghi nhận IP Box / IP Switch / IP_CHANGED hoạt động chuẩn xác');

    // ── 3. KIỂM TRA MẤT KẾT NỐI ĐỒNG THỜI -> LƯU VẾT IP TRƯỚC RỚT & CHẨN ĐOÁN SỰ CỐ CỤM SWITCH ──
    // Sửa trực tiếp mốc lastSeenMs trên ổ đĩa hoặc chờ quá ngưỡng online threshold? Không — ngưỡng online tối thiểu là max(DEVICE_ONLINE_THRESHOLD_MS, effHb*2+15) = 25s nếu HEARTBEAT_SECONDS tối thiểu 5s.
    // Tắt server, lùi lastSeenMs của Box 1 & Box 2 về 10 phút trước trong file DB, rồi bật lại hoặc kiểm tra khôi phục bền vững!
    proc.kill('SIGTERM');
    await new Promise((r) => proc.once('exit', r));

    const dbPath = path.join(tmpDir, 'cardreader-central-db.json');
    const rawDb = JSON.parse(fs.readFileSync(dbPath, 'utf8'));
    const tenMinsAgo = Date.now() - 10 * 60 * 1000;
    rawDb.devices.noc_box_sw50_01.lastSeenMs = tenMinsAgo;
    rawDb.devices.noc_box_sw50_01._lastObservedOnline = true;
    rawDb.devices.noc_box_sw50_02.lastSeenMs = tenMinsAgo;
    rawDb.devices.noc_box_sw50_02._lastObservedOnline = true;
    fs.writeFileSync(dbPath, JSON.stringify(rawDb, null, 2));

    const port2 = await findFreePort();
    const proc2 = spawn(process.execPath, [SERVER_JS], {
      cwd: __env.SERVER_DIR,
      env: {
        ...process.env,
        PORT: String(port2),
        DATA_DIR: tmpDir,
        ADMIN_PASSWORD: ADM_PW,
        MONGODB_ENABLED: '0',
        CR_NO_SUPERVISOR: '1',
        CR_SKIP_AUTOSTART_TUNNEL: '1',
        CR_DISABLE_UDP_BEACON: '1',
        CR_DISABLE_MDNS: '1'
      },
      stdio: ['ignore', 'pipe', 'pipe']
    });
    try {
      let ready2 = false;
      for (let i = 0; i < 120 && !ready2; i++) {
        try { ready2 = (await httpReq(port2, 'GET', '/api/health')).status === 200; } catch (_) {}
        if (!ready2) await new Promise((r) => setTimeout(r, 100));
      }
      assert.ok(ready2);
      const tok2 = (await httpReq(port2, 'POST', '/api/auth/login', { username: 'admin', password: ADM_PW })).json.token;

      const chAfterOff = await httpReq(port2, 'GET', '/api/devices/noc_box_sw50_01/connection-history', null, tok2);
      assert.strictEqual(chAfterOff.status, 200);
      assert.strictEqual(chAfterOff.json.online, false);
      assert.ok(chAfterOff.json.lastDisconnectSnapshot, 'Phải lưu nguyên vẹn lastDisconnectSnapshot khi Box rớt mạng');
      assert.strictEqual(chAfterOff.json.lastDisconnectSnapshot.boxIp, '192.168.50.25', 'Phải giữ đúng IP Box ngay trước khi mất kết nối');
      assert.strictEqual(chAfterOff.json.lastDisconnectSnapshot.switchIp, '192.168.50.1', 'Phải giữ đúng IP Switch ngay trước khi mất kết nối');
      assert.strictEqual(chAfterOff.json.lastDisconnectSnapshot.switchMac, 'CC:DD:EE:50:00:01');
      assert.ok(chAfterOff.json.connectionHistory.some((e) => e.event === 'DISCONNECTED' && e.boxIp === '192.168.50.25' && e.switchIp === '192.168.50.1'));
      assert.ok(chAfterOff.json.connectionHistory.some((e) => e.event === 'IP_CHANGED' && e.prevBoxIp === '192.168.50.11' && e.boxIp === '192.168.50.25'));
      assert.strictEqual(chAfterOff.json.switchSiblings.length, 1, 'Phải liệt kê đúng Box anh em cắm cùng Switch 192.168.50.1');

      const diagOff = await httpReq(port2, 'GET', '/api/diagnostics', null, tok2);
      const offItem = (diagOff.json.items || []).find((x) => x.id === 'offline:noc_box_sw50_01');
      assert.ok(offItem, 'Phải có cảnh báo mất kết nối cho Box 1');
      assert.ok(offItem.title.includes('192.168.50.1') && offItem.detail.includes('192.168.50.25'),
        'Cảnh báo mất kết nối phải chỉ rõ IP Box trước khi rớt & nghi sự cố cụm Switch 192.168.50.1');
      console.log('[PASS] 3/4 Lịch sử kết nối trước khi mất mạng (IP Box 192.168.50.25 · IP Switch 192.168.50.1) & tương quan sự cố cụm Switch chính xác 100%');
    } finally {
      if (proc2 && proc2.exitCode === null) {
        await new Promise((r) => {
          proc2.once('exit', r);
          proc2.kill('SIGTERM');
        });
      }
    }
  } finally {
    if (proc && proc.exitCode === null) {
      await new Promise((r) => {
        proc.once('exit', r);
        proc.kill('SIGTERM');
      });
    }
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch (_) {}
  }

  // ── 4. CROSS-REPO ANDROID v3.5.0 AUDIT (0 MANDATORY LOCKS + POST-RESET MULTI-WAVE BOOT + SWITCH IP + SILENT OTA) ──
  if (__env.crossRepo('E2E v6.0.0 + Android v3.5.0')) {
    const crVer = JSON.parse(fs.readFileSync(path.join(__env.CARDREADER_DIR, 'releases/version.json'), 'utf8'));
    const pzV3Path = path.join(__env.PALUZZ_DIR, 'releases/version-v3.json');
    const pzVer = JSON.parse(fs.readFileSync(fs.existsSync(pzV3Path) ? pzV3Path : path.join(__env.PALUZZ_DIR, 'releases/version.json'), 'utf8'));
    assert.ok(crVer.versionCode >= 30500);
    assert.ok(crVer.versionName >= '3.5.0');
    assert.match(crVer.sha256, /^[0-9a-f]{64}$/);
    assert.ok(pzVer.versionCode >= 30500);
    assert.ok(pzVer.versionName >= '3.5.0');
    assert.match(pzVer.sha256, /^[0-9a-f]{64}$/);

    const crPerms = fs.readFileSync(path.join(__env.CARDREADER_DIR, 'app/src/main/java/com/example/cardreader/lan/StartupMandatoryPermissions.kt'), 'utf8');
    const pzPerms = fs.readFileSync(path.join(__env.PALUZZ_DIR, 'app/src/main/java/com/edusing/chamcongtvbox/service/StartupPermissionsHelper.kt'), 'utf8');
    const stripKtComments = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
    assert.ok(!stripKtComments(crPerms).includes('required = true'), 'CardReader v3.5.0 không được còn bất kỳ quyền required = true nào chặn khởi động');
    assert.ok(!stripKtComments(pzPerms).includes('required = true'), 'Paluzz v3.5.0 không được còn bất kỳ quyền required = true nào chặn khởi động');

    const crBoot = fs.readFileSync(path.join(__env.CARDREADER_DIR, 'app/src/main/java/com/example/cardreader/BootReceiver.kt'), 'utf8');
    const crApp = fs.readFileSync(path.join(__env.CARDREADER_DIR, 'app/src/main/java/com/example/cardreader/CardReaderApp.kt'), 'utf8');
    const pzBoot = fs.readFileSync(path.join(__env.PALUZZ_DIR, 'app/src/main/java/com/edusing/chamcongtvbox/service/BootReceiver.kt'), 'utf8');
    const pzApp = fs.readFileSync(path.join(__env.PALUZZ_DIR, 'app/src/main/java/com/edusing/chamcongtvbox/AttendanceTvApp.kt'), 'utf8');
    assert.ok(crBoot.includes('goAsync()') && crBoot.includes('scheduleBootWakeupAlarms') && crApp.includes('ACTION_USER_UNLOCKED'),
      'CardReader v3.5.0 phải có goAsync() + AlarmManager đa đợt + dynamic ACTION_USER_UNLOCKED chống kẹt sau Reset');
    assert.ok(pzBoot.includes('goAsync()') && pzBoot.includes('scheduleBootWakeupAlarms') && pzApp.includes('ACTION_USER_UNLOCKED'),
      'Paluzz v3.5.0 phải có goAsync() + AlarmManager đa đợt + dynamic ACTION_USER_UNLOCKED chống kẹt sau Reset');

    const crNet = fs.readFileSync(path.join(__env.CARDREADER_DIR, 'app/src/main/java/com/example/cardreader/lan/NetworkUtils.kt'), 'utf8');
    const pzCentral = fs.readFileSync(path.join(__env.PALUZZ_DIR, 'app/src/main/java/com/edusing/chamcongtvbox/service/central/PaluzzCentralClient.kt'), 'utf8');
    assert.ok(crNet.includes('parseProcNetRouteDefaultGateway') && pzCentral.includes('parseProcNetRouteDefaultGateway'),
      'Cả 2 App Android v3.5.0 phải trích xuất IP Switch / Default Gateway từ /proc/net/route gửi lên CMIS');

    const crUpd = fs.readFileSync(path.join(__env.CARDREADER_DIR, 'app/src/main/java/com/example/cardreader/lan/GithubUpdater.kt'), 'utf8');
    const pzUpd = fs.readFileSync(path.join(__env.PALUZZ_DIR, 'app/src/main/java/com/edusing/chamcongtvbox/data/local/AndroidApkInstaller.kt'), 'utf8');
    assert.ok(crUpd.includes('trySilentInstallViaLocalAdb') && pzUpd.includes('installViaLocalAdb'),
      'Cả 2 App Android v3.5.0 phải hỗ trợ tầng cài đặt APK ngầm qua Local ADB 5555');
    console.log('[PASS] 4/4 Xác thực xuyên repo CardReader v3.5.0 & Paluzz v3.5.0 (0 khóa quyền, tự bật sau Reset, IP Switch, OTA ngầm)');
  }

  console.log('=== ALL E2E v6.0.0 + v3.5.0 CHECKS PASSED ===');
})().catch((err) => {
  console.error('E2E v6.0.0 FAILED:', err);
  process.exit(1);
});
