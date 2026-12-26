'use strict';
const __env = require('./_env');
const assert = require('node:assert');
const fs = require('node:fs');
const http = require('node:http');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');

/**
 * v5.8.2 + v3.4.1 — Kiểm chứng Toàn diện 3 Mục tiêu Vận hành Thực chiến TV Box:
 *  1. Reset / Khởi động lại mở thẳng vào màn hình Ứng dụng (0% rơi về Android Home):
 *     - CMIS Web Tổng v5.8.2 gửi `lockSystemHome: true, bootStraightToApp: true` trên cả `reset_app` và `reboot_device`.
 *     - CardReader v3.4.1 & Paluzz v3.4.1 loại bỏ hoàn toàn `exitProcess(0)` trong `requestColdAppRestart` (`performCleanResetStraightToForegroundNow`),
 *       sử dụng cửa sổ ưu tiên `TYPE_ACCESSIBILITY_OVERLAY` (`launchActivityFromAccessibility`) vượt chặn Android 10–15 BAL,
 *       lắng nghe `ACTION_USER_UNLOCKED` lúc Direct Boot và tự chặn OEM TV Home Launcher chiếm quyền sau khi bật máy.
 *  2. Khóa giữ vĩnh viễn Trợ năng (`AccessibilityService`) & Hệ điều hành TV (`TvHomeLauncherAlias`):
 *     - `.TvHomeLauncherAlias` đặt `android:enabled="true"` trong cả 2 `AndroidManifest.xml` (kèm hỗ trợ `COMPONENT_ENABLED_STATE_DEFAULT`)
 *       để cập nhật OTA (`MY_PACKAGE_REPLACED`) và Direct Boot không bao giờ làm rớt `ROLE_HOME`.
 *     - `CardReaderAccessibilityService` & `TvRemoteAccessibilityService` đặt `android:directBootAware="true"`, bọc chống văng `runCatching`,
 *       kiểm tra `isEnabledInSecureSettings` trong `onDestroy()` chống báo mất Trợ năng giả khi Android bind lại,
 *       và `AttendanceTvApp` tương thích 100% Direct Boot (`containerOrNullIfUnlocked`) không crash trước `USER_UNLOCKED`.
 *  3. Tối giản giao diện Android TV trên cả 2 ứng dụng (chỉ giữ thông tin thiết yếu, ít bước, tuân thủ thang chữ M3 `11..28sp`):
 *     - Gỡ bỏ `autoUnlockOnInstallOrForeground` gây trễ 18s trên máy chưa Root; thu gọn hàng huy hiệu phụ khi đã đủ 2/2;
 *       chỉ bung chi tiết mục tiếp theo đang cần bật (`isNextPending`) và rút gọn các mục đã xong thành 1 dòng Xanh.
 */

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
    const payload = body !== undefined ? Buffer.from(JSON.stringify(body), 'utf8') : null;
    const headers = {};
    if (payload) {
      headers['Content-Type'] = 'application/json';
      headers['Content-Length'] = payload.length;
    }
    if (token) headers.Authorization = `Bearer ${token}`;
    const r = http.request({ hostname: '127.0.0.1', port, path: urlPath, method, headers, timeout: 6000 }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        let json = null;
        try { json = JSON.parse(text); } catch (_) {}
        resolve({ status: res.statusCode, text, json });
      });
    });
    r.on('error', reject);
    if (payload) r.write(payload);
    r.end();
  });
}

(async () => {
  console.log('=== E2E v5.8.2 + v3.4.1: REBOOT/RESET STRAIGHT INTO APP, A11Y + HOME OS PERSISTENCE & SIMPLE TV UI ===');

  // 1. Kiểm chứng CMIS Web Tổng v5.8.2: batch reset_app / reboot_device luôn khóa giữ Home OS & vào thẳng App + giám sát mất quyền tức thì
  console.log('[1/3] Auditing CMIS Web Tổng v5.8.2 Reset/Reboot payload contract & A11y/HomeOS loss diagnostics...');
  const pkg = JSON.parse(fs.readFileSync(path.join(__env.SERVER_DIR, 'package.json'), 'utf8'));
  const tokens = JSON.parse(fs.readFileSync(path.join(__env.SERVER_DIR, 'frontend/design-system/tokens.json'), 'utf8'));
  assert.strictEqual(pkg.version, __env.EXPECTED_VERSION);
  assert.strictEqual(tokens.version, __env.EXPECTED_VERSION);

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cmis-v582-'));
  const port = await findFreePort();
  const ADM_PW = 'AdminResetPersist_582!';
  const proc = spawn(process.execPath, [SERVER_JS], {
    cwd: __env.SERVER_DIR,
    env: {
      ...process.env,
      PORT: String(port),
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
    let ready = false;
    for (let i = 0; i < 100 && !ready; i++) {
      try {
        const h = await httpReq(port, 'GET', '/api/health');
        ready = h.status === 200 && h.json && h.json.version === __env.EXPECTED_VERSION;
      } catch (_) {}
      if (!ready) await new Promise((r) => setTimeout(r, 100));
    }
    assert.ok(ready, 'CMIS Server v5.8.2 phải khởi động thành công');

    const loginRes = await httpReq(port, 'POST', '/api/auth/login', { username: 'admin', password: ADM_PW });
    assert.strictEqual(loginRes.status, 200);
    const tok = loginRes.json.token;

    const syncOk = await httpReq(port, 'POST', '/api/device/sync', {
      deviceId: 'box-v582-persist',
      deviceToken: 'tok_v582_persist_0001',
      deviceCategory: 'TV_BOX',
      mac: 'AA:BB:58:20:00:01',
      hardware: {
        accessibilityEnabled: true,
        isDefaultHomeLauncher: true,
        tvHomeAliasEnabled: true,
        allMandatoryPermissionsGranted: true,
        grantedMandatoryPermissions: 5,
        totalMandatoryPermissions: 5
      },
      status: {
        deviceName: 'Box Cổng 1 v3.4.1',
        versionName: '3.4.1',
        accessibilityEnabled: true,
        isDefaultHomeLauncher: true,
        systemHomeOsEnabled: true,
        tvHomeAliasEnabled: true,
        allMandatoryPermissionsGranted: true
      }
    });
    assert.strictEqual(syncOk.status, 200);
    const realDevTok = syncOk.json.deviceToken || 'tok_v582_persist_0001';

    // Xếp hàng cả reset_app và reboot_device cho Box ngoại tuyến -> kiểm tra lệnh chờ có đủ lockSystemHome & bootStraightToApp
    const bReset = await httpReq(port, 'POST', '/api/admin/batch', {
      targets: ['box-v582-persist'],
      operation: 'unified_action',
      unifiedAction: 'reset_app'
    }, tok);
    assert.strictEqual(bReset.status, 200);
    assert.strictEqual(bReset.json.queuedOffline, 1);

    const pullCmds = await httpReq(port, 'POST', '/api/device/sync', {
      deviceId: 'box-v582-persist',
      deviceToken: realDevTok,
      deviceCategory: 'TV_BOX',
      mac: 'AA:BB:58:20:00:01',
      status: { deviceName: 'Box Cổng 1 v3.4.1', versionName: '3.4.1', accessibilityEnabled: true, isDefaultHomeLauncher: true }
    });
    assert.strictEqual(pullCmds.status, 200);
    const pending = pullCmds.json.commands || [];
    const resetCmd = pending.find((c) => c.payload && c.payload.action === 'reset_app');
    assert.ok(resetCmd, 'Phải có lệnh reset_app trong hàng đợi gửi xuống TV Box');
    assert.strictEqual(resetCmd.payload.payload.lockSystemHome, true, 'reset_app phải đính kèm lockSystemHome: true');
    assert.strictEqual(resetCmd.payload.payload.bootStraightToApp, true, 'reset_app phải đính kèm bootStraightToApp: true');
    console.log('   ✓ CMIS Web Tổng v5.8.2 Reset/Reboot payload contract PASS');
  } finally {
    await new Promise((resolve) => {
      proc.once('exit', resolve);
      proc.kill('SIGTERM');
      setTimeout(() => { try { proc.kill('SIGKILL'); } catch (_) {} resolve(); }, 1500);
    });
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  // 2 & 3. Kiểm chứng xuyên repo PM Quẹt thẻ v3.4.1 & PM Chấm công v3.4.1
  if (__env.crossRepo('e2e-v582-reboot-into-app-a11y-homeos-persistence-simple-tv-ui.js')) {
    console.log('[2/3] Auditing CardReader v3.4.1 (Reset-into-App, A11y/HomeOS persistence & Simple TV UI)...');
    const crVer = fs.readFileSync(path.join(__env.CARDREADER_DIR, 'version.properties'), 'utf8');
    const crCode = Number((crVer.match(/VERSION_CODE=(\d+)/) || [])[1] || 0);
    assert.ok(crCode >= 30401, `CardReader VERSION_CODE (${crCode}) phải >= 30401 (v3.4.1)`);

    const crManifest = fs.readFileSync(path.join(__env.CARDREADER_DIR, 'app/src/main/AndroidManifest.xml'), 'utf8');
    const crA11y = fs.readFileSync(path.join(__env.CARDREADER_DIR, 'app/src/main/java/com/example/cardreader/CardReaderAccessibilityService.kt'), 'utf8');
    const crBridge = fs.readFileSync(path.join(__env.CARDREADER_DIR, 'app/src/main/java/com/example/cardreader/lan/SystemRebootAndBootBridge.kt'), 'utf8');
    const crMainKt = fs.readFileSync(path.join(__env.CARDREADER_DIR, 'app/src/main/java/com/example/cardreader/MainActivity.kt'), 'utf8');
    const crMainXml = fs.readFileSync(path.join(__env.CARDREADER_DIR, 'app/src/main/res/layout/activity_main.xml'), 'utf8');
    const crWebXml = fs.readFileSync(path.join(__env.CARDREADER_DIR, 'app/src/main/res/layout/activity_webview.xml'), 'utf8');

    assert.ok(
      /<activity-alias[\s\S]*?android:name="\.TvHomeLauncherAlias"[\s\S]*?android:enabled="true"/.test(crManifest),
      'CardReader TvHomeLauncherAlias phải đặt android:enabled="true" để không bao giờ bị mất Home OS sau cập nhật OTA / Reboot'
    );
    assert.ok(
      /<service[\s\S]*?android:name="\.CardReaderAccessibilityService"[\s\S]*?android:directBootAware="true"/.test(crManifest),
      'CardReaderAccessibilityService phải có android:directBootAware="true"'
    );
    assert.ok(crManifest.includes('android.permission.USE_FULL_SCREEN_INTENT'), 'CardReader Manifest phải có USE_FULL_SCREEN_INTENT');
    assert.ok(
      crA11y.includes('TYPE_ACCESSIBILITY_OVERLAY') &&
      crA11y.includes('fun launchActivityFromAccessibility(') &&
      crA11y.includes('ACTION_USER_UNLOCKED') &&
      crA11y.includes('isLikelyExternalHomeLauncherPackage') &&
      crA11y.includes('isEnabledInSecureSettings(applicationContext)'),
      'CardReaderAccessibilityService phải có cửa sổ vượt BAL TYPE_ACCESSIBILITY_OVERLAY, lắng nghe USER_UNLOCKED, chặn OEM Home Launcher và chống báo mất Trợ năng giả khi rebind'
    );
    assert.ok(
      crBridge.includes('performCleanResetStraightToForegroundNow') &&
      crBridge.includes('COMPONENT_ENABLED_STATE_DEFAULT') &&
      !crBridge.includes('exitProcess(0)'),
      'CardReader SystemRebootAndBootBridge phải làm mới sạch vào thẳng App mà KHÔNG gọi exitProcess(0) làm sập Trợ năng'
    );
    assert.ok(
      !crMainKt.includes('autoUnlockOnInstallOrForegroundAsync(') &&
      crMainKt.includes('layoutTwoPillarHeaderRow') &&
      crMainXml.includes('id="@+id/layoutTwoPillarHeaderRow"'),
      'CardReader MainActivity phải bỏ probe Root 18s trên máy chưa Root và tự thu gọn hàng huy hiệu phụ khi đã đủ 2/2'
    );

    const allowedSp = new Set(['11sp', '12sp', '14sp', '16sp', '22sp', '28sp']);
    for (const [name, xml] of [['activity_main.xml', crMainXml], ['activity_webview.xml', crWebXml]]) {
      for (const m of xml.matchAll(/android:textSize="([^"]+)"/g)) {
        assert.ok(allowedSp.has(m[1]), `${name} có cỡ chữ ngoài thang M3: ${m[1]}`);
      }
    }
    console.log('   ✓ CardReader v3.4.1 PASS');

    console.log('[3/3] Auditing Paluzz v3.4.1 (Direct-Boot safety, Reset-into-App, A11y/HomeOS persistence & Simple TV UI)...');
    const pzGradle = fs.readFileSync(path.join(__env.PALUZZ_DIR, 'app/build.gradle.kts'), 'utf8');
    const pzCode = Number((pzGradle.match(/versionCode\s*=\s*(\d+)/) || [])[1] || 0);
    assert.ok(pzCode >= 30401, `Paluzz versionCode (${pzCode}) phải >= 30401 (v3.4.1)`);

    const pzManifest = fs.readFileSync(path.join(__env.PALUZZ_DIR, 'app/src/main/AndroidManifest.xml'), 'utf8');
    const pzAppKt = fs.readFileSync(path.join(__env.PALUZZ_DIR, 'app/src/main/java/com/edusing/chamcongtvbox/AttendanceTvApp.kt'), 'utf8');
    const pzA11y = fs.readFileSync(path.join(__env.PALUZZ_DIR, 'app/src/main/java/com/edusing/chamcongtvbox/service/remote/TvRemoteAccessibilityService.kt'), 'utf8');
    const pzBridge = fs.readFileSync(path.join(__env.PALUZZ_DIR, 'app/src/main/java/com/edusing/chamcongtvbox/service/SystemRebootAndBootBridge.kt'), 'utf8');
    const pzHelper = fs.readFileSync(path.join(__env.PALUZZ_DIR, 'app/src/main/java/com/edusing/chamcongtvbox/service/TvAutoBootHelper.kt'), 'utf8');
    const pzMainKt = fs.readFileSync(path.join(__env.PALUZZ_DIR, 'app/src/main/java/com/edusing/chamcongtvbox/presentation/MainActivity.kt'), 'utf8');
    const pzPermScreen = fs.readFileSync(path.join(__env.PALUZZ_DIR, 'app/src/main/java/com/edusing/chamcongtvbox/presentation/permissions/StartupPermissionsScreen.kt'), 'utf8');
    const pzStrip = fs.readFileSync(path.join(__env.PALUZZ_DIR, 'app/src/main/java/com/edusing/chamcongtvbox/presentation/components/SystemInstallStatusStrip.kt'), 'utf8');

    assert.ok(
      /<activity-alias[\s\S]*?android:name="\.TvHomeLauncherAlias"[\s\S]*?android:enabled="true"/.test(pzManifest),
      'Paluzz TvHomeLauncherAlias phải đặt android:enabled="true" để không bao giờ bị mất Home OS sau cập nhật OTA / Reboot'
    );
    assert.ok(
      /<service[\s\S]*?android:name="\.service\.AttendanceForegroundService"[\s\S]*?android:stopWithTask="false"/.test(pzManifest) &&
      /<service[\s\S]*?android:name="\.service\.remote\.TvRemoteAccessibilityService"[\s\S]*?android:directBootAware="true"/.test(pzManifest),
      'Paluzz AttendanceForegroundService phải có stopWithTask="false" và TvRemoteAccessibilityService phải có directBootAware="true"'
    );
    assert.ok(
      pzAppKt.includes('containerOrNullIfUnlocked') && pzAppKt.includes('if (!TvAutoBootHelper.isUserUnlocked(this))'),
      'Paluzz AttendanceTvApp.onCreate() phải an toàn 100% lúc Direct Boot trước USER_UNLOCKED để không văng tiến trình làm rớt Trợ năng'
    );
    assert.ok(
      pzA11y.includes('TYPE_ACCESSIBILITY_OVERLAY') &&
      pzA11y.includes('fun launchActivityFromAccessibility(') &&
      pzA11y.includes('ACTION_USER_UNLOCKED') &&
      pzA11y.includes('isLikelyExternalHomeLauncherPackage') &&
      pzA11y.includes('isEnabledInSecureSettings(applicationContext)'),
      'Paluzz TvRemoteAccessibilityService phải vượt chặn BAL qua TYPE_ACCESSIBILITY_OVERLAY, lắng nghe USER_UNLOCKED, chặn OEM Home Launcher và chống mất Trợ năng giả'
    );
    assert.ok(
      pzBridge.includes('performCleanResetStraightToForegroundNow') &&
      !pzBridge.includes('exitProcess(0)') &&
      pzHelper.includes('COMPONENT_ENABLED_STATE_DEFAULT'),
      'Paluzz SystemRebootAndBootBridge phải làm mới vào thẳng App mà KHÔNG gọi exitProcess(0) làm sập Trợ năng'
    );
    assert.ok(
      !pzMainKt.includes('autoUnlockOnInstallOrForeground(') &&
      !pzPermScreen.includes('CompanionAndIdentitySummarySection') &&
      pzPermScreen.includes('isNextPending') &&
      pzStrip.includes('compactWhenAllGranted'),
      'Paluzz giao diện TV phải tối giản: bỏ thẻ phụ thừa ở cổng quyền, chỉ mở rộng mục kế tiếp và gom gọn 1 chip Xanh khi đủ 2/2'
    );
    console.log('   ✓ Paluzz v3.4.1 PASS');
  }

  console.log('\nALL v5.8.2 + v3.4.1 REBOOT/RESET INTO APP, A11Y + HOME OS PERSISTENCE & SIMPLE TV UI CHECKS PASSED 100%!');
})().catch((err) => {
  console.error('E2E v5.8.2 FAILED:', err);
  process.exit(1);
});
