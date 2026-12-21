#!/usr/bin/env node
/**
 * ============================================================================
 * CARDREADER CENTRAL SERVER — MÁY CHỦ ĐIỀU KHIỂN TẬP TRUNG ĐA TRƯỜNG (1 FILE)
 * ============================================================================
 * - 100% Độc lập trong 1 file duy nhất (0 thư viện ngoài, không cần npm install).
 * - Cắm máy tính vào dây mạng LAN chạy ngay trên Windows / macOS / Linux:
 *     node cardreader-central-server.js
 * - Chức năng:
 *   1. Quản lý không giới hạn TV Box (Client) ở nhiều trường, nhiều tỉnh/thành.
 *   2. Điều khiển từ xa 100% như Localhost (:8686): Xem trực tiếp màn hình TV,
 *      chạm hình click TV, phím Remote D-Pad, đổi tài khoản, đổi hệ thống Web
 *      (dontrahs.com / diemdanhhs.com / paluzz.com), chọn trang hiển thị,
 *      quẹt thẻ thử từ xa, xem số máy quét USB, thẻ lưu ngoại tuyến, nhật ký,
 *      và cập nhật APK từ GitHub cho 1 máy / 1 trường / toàn bộ hệ thống.
 *   3. Lưu cấu hình chờ (Desired State): Đổi cấu hình ngay cả khi Box ở trường
 *      đang tắt điện — khi trường có điện/mạng lại, Box tự đồng bộ áp dụng ngay.
 *   4. Tự phát sóng UDP LAN để các Box cắm cùng mạng LAN tự nhận Server 0 thao tác,
 *      tự động truyền địa chỉ Internet (Public URL) xuống Box để mang đi lắp tỉnh xa.
 *   5. Hỗ trợ Truy cập từ nhà qua Internet (tích hợp sẵn quản lý Cloudflare Tunnel
 *      miễn phí ngay trên giao diện Web Quản Trị + bảo mật tài khoản Admin scrypt).
 * ============================================================================
 */
'use strict';

const http = require('node:http');
const https = require('node:https');
const vm = require('node:vm');
const Module = require('node:module');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const dgram = require('node:dgram');
const { spawn } = require('node:child_process');

const SERVER_VERSION = '1.0.29';
const OTA_RESTART_EXIT_CODE = 75;
const DEFAULT_PORT = Number(process.env.PORT || 9090);
const BIND_HOST = process.env.HOST || '0.0.0.0';
const DATA_DIR = process.env.CARDREADER_DATA_DIR || __dirname;
const DB_FILE = path.join(DATA_DIR, 'cardreader-central-db.json');
const UDP_BEACON_PORT = 53541;
const UDP_MULTICAST_GROUP = '239.255.80.80';
const DEVICE_ONLINE_THRESHOLD_MS = 38000;
const SESSION_TTL_MS = 30 * 24 * 3600 * 1000;
const MAX_BODY_BYTES = 10 * 1024 * 1024;
const MAX_SCREENSHOT_BYTES = 2 * 1024 * 1024;
const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const SCRIPT_ABS_PATH = path.resolve(__filename);
const SCRIPT_WORK_DIR = path.dirname(SCRIPT_ABS_PATH);

// ============================================================================
// 0. TỰ KHỞI ĐỘNG CÙNG MÁY TÍNH (OS AUTO-START) & WATCHDOG CHỐNG SẬP 24/7
// ============================================================================

function escapeXml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function resolveAutoStartDescriptor() {
  const platform = process.platform;
  if (platform === 'win32') {
    const appData = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
    const startupDir = path.join(appData, 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup');
    return {
      supported: true,
      platform: 'win32',
      platformLabel: 'Windows Startup',
      targetPath: path.join(startupDir, 'CardReaderCentralServer.vbs')
    };
  }
  if (platform === 'darwin') {
    return {
      supported: true,
      platform: 'darwin',
      platformLabel: 'macOS LaunchAgent',
      targetPath: path.join(os.homedir(), 'Library', 'LaunchAgents', 'com.cardreader.centralserver.plist')
    };
  }
  if (platform === 'linux') {
    return {
      supported: true,
      platform: 'linux',
      platformLabel: 'Linux systemd / XDG Autostart',
      targetPath: path.join(os.homedir(), '.config', 'systemd', 'user', 'cardreader-central.service'),
      desktopPath: path.join(os.homedir(), '.config', 'autostart', 'cardreader-central.desktop')
    };
  }
  return {
    supported: false,
    platform,
    platformLabel: platform,
    targetPath: ''
  };
}

function getAutoStartStatus() {
  const desc = resolveAutoStartDescriptor();
  if (!desc.supported) {
    return {
      supported: false,
      enabled: false,
      platform: desc.platform,
      platformLabel: desc.platformLabel,
      targetPath: ''
    };
  }
  const existsMain = Boolean(desc.targetPath && fs.existsSync(desc.targetPath));
  const existsDesktop = Boolean(desc.desktopPath && fs.existsSync(desc.desktopPath));
  return {
    supported: true,
    enabled: existsMain || existsDesktop,
    platform: desc.platform,
    platformLabel: desc.platformLabel,
    targetPath: desc.targetPath
  };
}

function installOsAutoStart() {
  const desc = resolveAutoStartDescriptor();
  if (!desc.supported) {
    return { ok: false, message: `Hệ điều hành ${desc.platform} chưa hỗ trợ cài tự động 1-click.` };
  }
  try {
    const nodeBin = process.execPath;
    if (desc.platform === 'win32') {
      fs.mkdirSync(path.dirname(desc.targetPath), { recursive: true });
      const vbsEscape = (s) => String(s).replace(/"/g, '""');
      const vbsContent = [
        'Set WshShell = CreateObject("WScript.Shell")',
        `WshShell.CurrentDirectory = "${vbsEscape(SCRIPT_WORK_DIR)}"`,
        `WshShell.Run """${vbsEscape(nodeBin)}"" ""${vbsEscape(SCRIPT_ABS_PATH)}""", 0, False`,
        ''
      ].join('\r\n');
      fs.writeFileSync(desc.targetPath, vbsContent, 'utf8');
    } else if (desc.platform === 'darwin') {
      fs.mkdirSync(path.dirname(desc.targetPath), { recursive: true });
      fs.mkdirSync(DATA_DIR, { recursive: true });
      const logFile = path.join(DATA_DIR, 'cardreader-central-autostart.log');
      const plist = [
        '<?xml version="1.0" encoding="UTF-8"?>',
        '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">',
        '<plist version="1.0">',
        '<dict>',
        '  <key>Label</key>',
        '  <string>com.cardreader.centralserver</string>',
        '  <key>ProgramArguments</key>',
        '  <array>',
        `    <string>${escapeXml(nodeBin)}</string>`,
        `    <string>${escapeXml(SCRIPT_ABS_PATH)}</string>`,
        '  </array>',
        '  <key>WorkingDirectory</key>',
        `  <string>${escapeXml(SCRIPT_WORK_DIR)}</string>`,
        '  <key>EnvironmentVariables</key>',
        '  <dict>',
        '    <key>PORT</key>',
        `    <string>${escapeXml(String(DEFAULT_PORT))}</string>`,
        '    <key>CARDREADER_DATA_DIR</key>',
        `    <string>${escapeXml(path.resolve(DATA_DIR))}</string>`,
        '  </dict>',
        '  <key>RunAtLoad</key>',
        '  <true/>',
        '  <key>KeepAlive</key>',
        '  <true/>',
        '  <key>StandardOutPath</key>',
        `  <string>${escapeXml(logFile)}</string>`,
        '  <key>StandardErrorPath</key>',
        `  <string>${escapeXml(logFile)}</string>`,
        '</dict>',
        '</plist>',
        ''
      ].join('\n');
      fs.writeFileSync(desc.targetPath, plist, 'utf8');
    } else if (desc.platform === 'linux') {
      fs.mkdirSync(path.dirname(desc.targetPath), { recursive: true });
      const serviceContent = [
        '[Unit]',
        'Description=CardReader Central Server (TV Box Remote Control)',
        'After=network-online.target',
        '',
        '[Service]',
        'Type=simple',
        `WorkingDirectory=${SCRIPT_WORK_DIR}`,
        `Environment=PORT=${DEFAULT_PORT}`,
        `Environment=CARDREADER_DATA_DIR=${path.resolve(DATA_DIR)}`,
        `ExecStart="${nodeBin}" "${SCRIPT_ABS_PATH}"`,
        'Restart=always',
        'RestartSec=2',
        '',
        '[Install]',
        'WantedBy=default.target',
        ''
      ].join('\n');
      fs.writeFileSync(desc.targetPath, serviceContent, 'utf8');

      if (desc.desktopPath) {
        fs.mkdirSync(path.dirname(desc.desktopPath), { recursive: true });
        const desktopContent = [
          '[Desktop Entry]',
          'Type=Application',
          'Name=CardReader Central Server',
          `Exec="${nodeBin}" "${SCRIPT_ABS_PATH}"`,
          `Path=${SCRIPT_WORK_DIR}`,
          'Terminal=false',
          'X-GNOME-Autostart-enabled=true',
          ''
        ].join('\n');
        fs.writeFileSync(desc.desktopPath, desktopContent, 'utf8');
      }
      try {
        const ctl = spawn('systemctl', ['--user', 'enable', 'cardreader-central.service'], { stdio: 'ignore' });
        ctl.on('error', () => {});
      } catch (_) {}
    }
    return {
      ok: true,
      message: `Đã bật Tự khởi động cùng máy tính (${desc.platformLabel})! Khi máy tính mất điện rồi có lại, Server sẽ tự chạy ngầm.`,
      autoStart: getAutoStartStatus()
    };
  } catch (err) {
    return { ok: false, message: `Không thể ghi cấu hình tự khởi động: ${err.message}` };
  }
}

function uninstallOsAutoStart() {
  const desc = resolveAutoStartDescriptor();
  if (!desc.supported) {
    return { ok: false, message: 'Hệ điều hành không hỗ trợ.' };
  }
  try {
    if (desc.targetPath && fs.existsSync(desc.targetPath)) {
      fs.unlinkSync(desc.targetPath);
    }
    if (desc.desktopPath && fs.existsSync(desc.desktopPath)) {
      fs.unlinkSync(desc.desktopPath);
    }
    return {
      ok: true,
      message: 'Đã tắt chế độ Tự khởi động cùng máy tính.',
      autoStart: getAutoStartStatus()
    };
  } catch (err) {
    return { ok: false, message: `Lỗi xóa file tự khởi động: ${err.message}` };
  }
}

if (process.argv.includes('--install-autostart')) {
  const res = installOsAutoStart();
  console.log(res.message);
  process.exit(res.ok ? 0 : 1);
}
if (process.argv.includes('--uninstall-autostart')) {
  const res = uninstallOsAutoStart();
  console.log(res.message);
  process.exit(res.ok ? 0 : 1);
}

// Watchdog Supervisor tự động phục hồi tiến trình sau 1.5 giây nếu Server gặp sự cố bất ngờ + hỗ trợ Hot-Restart & Auto-Rollback khi tự cập nhật OTA từ GitHub
if (process.env.CR_WORKER !== '1' && process.env.CR_NO_SUPERVISOR !== '1') {
  let stoppingSupervisor = false;
  let activeWorker = null;
  let lastOtaRestartAtMs = 0;

  const spawnWorker = () => {
    if (stoppingSupervisor) return;
    const child = spawn(process.execPath, [SCRIPT_ABS_PATH, ...process.argv.slice(2)], {
      env: { ...process.env, CR_WORKER: '1' },
      stdio: 'inherit'
    });
    activeWorker = child;

    child.on('exit', (code, signal) => {
      activeWorker = null;
      if (code === OTA_RESTART_EXIT_CODE && !stoppingSupervisor) {
        lastOtaRestartAtMs = Date.now();
        console.log('[OTA GitHub] Đã nạp bản cập nhật Server Trung Tâm mới từ GitHub — Tự khởi động nóng trong 0.25 giây...');
        setTimeout(spawnWorker, 250);
        return;
      }
      if (stoppingSupervisor || code === 0) {
        process.exit(code || 0);
        return;
      }
      if (lastOtaRestartAtMs > 0 && (Date.now() - lastOtaRestartAtMs) < 5000) {
        const bakFile = `${SCRIPT_ABS_PATH}.bak`;
        try {
          if (fs.existsSync(bakFile) && fs.statSync(bakFile).size > 40000) {
            fs.copyFileSync(bakFile, SCRIPT_ABS_PATH);
            console.error('[Watchdog Rollback] Bản cập nhật mới thoát sớm — Đã tự động khôi phục 100% bản ổn định (.bak)!');
          }
        } catch (_) {}
        lastOtaRestartAtMs = 0;
      }
      console.error(`[Watchdog] Tiến trình Server bị ngắt bất ngờ (code=${code}, signal=${signal || 'none'}) — Tự động bật lại sau 1.5 giây...`);
      setTimeout(spawnWorker, 1500);
    });
  };

  const forwardStop = (sig) => {
    stoppingSupervisor = true;
    if (activeWorker) {
      try {
        activeWorker.kill(sig);
      } catch (_) {}
    } else {
      process.exit(0);
    }
  };

  process.on('SIGINT', () => forwardStop('SIGINT'));
  process.on('SIGTERM', () => forwardStop('SIGTERM'));
  spawnWorker();
  return;
}

// ============================================================================
// 1. TIỆN ÍCH MẬT MÃ, MẠNG LAN & LƯU TRỮ BỀN VỮNG (ATOMIC JSON DB)
// ============================================================================

function hashPasswordScrypt(plainPassword, existingSaltHex) {
  const salt = existingSaltHex || crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(String(plainPassword), salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

function verifyPasswordScrypt(plainPassword, storedHash) {
  if (!storedHash || typeof storedHash !== 'string' || !storedHash.includes(':')) return false;
  const [salt, expectedHex] = storedHash.split(':');
  if (!salt || !expectedHex) return false;
  const actualHex = crypto.scryptSync(String(plainPassword), salt, 64).toString('hex');
  const a = Buffer.from(actualHex, 'hex');
  const b = Buffer.from(expectedHex, 'hex');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function safeTimingEqual(strA, strB) {
  const a = Buffer.from(String(strA || ''), 'utf8');
  const b = Buffer.from(String(strB || ''), 'utf8');
  if (a.length === 0 || a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function randomToken(bytes = 24) {
  return crypto.randomBytes(bytes).toString('hex');
}

function normalizePairingCode(raw) {
  const digits = String(raw || '').replace(/[^0-9]/g, '');
  if (digits.length !== 6) return '';
  return `${digits.slice(0, 3)}-${digits.slice(3)}`;
}

function generatePairingCodeFromSeed(seed) {
  const hash = crypto.createHash('sha256').update(String(seed || randomToken(8))).digest();
  const num = (hash.readUInt32BE(0) % 900000) + 100000;
  const s = String(num);
  return `${s.slice(0, 3)}-${s.slice(3)}`;
}

function normalizeServerUrl(rawUrl) {
  const trimmed = String(rawUrl || '').trim().replace(/\/+$/, '');
  if (!trimmed) return '';
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  return `http://${trimmed}`;
}

function normalizeTargetDomainUrl(rawUrl) {
  const trimmed = String(rawUrl || '').trim().replace(/\/+$/, '');
  if (!trimmed) return 'https://dontrahs.com';
  const lower = trimmed.toLowerCase();
  if (lower.includes('dontrahs.com')) return 'https://dontrahs.com';
  if (lower.includes('diemdanhhs.com')) return 'https://diemdanhhs.com';
  if (lower.includes('paluzz.com')) return 'https://paluzz.com';
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  return `https://${trimmed}`;
}

function normalizeRouteForDomain(targetUrl, route) {
  const clean = String(route || '').trim();
  if (!clean) return '';
  const lower = String(targetUrl || '').toLowerCase();
  if (lower.includes('dontrahs.com')) {
    if (clean === '/tin-hieu-diem-danh') return '/tin-hieu-don-tra';
    if (clean === '/danh-sach-diem-danh') return '/danh-sach-don-tra';
    if (clean === '/trang-thai-diem-danh') return '/trang-thai-don-tra';
    if (clean === '/tin-hieu-toan-don-vi') return '/tin-hieu-toan-truong';
  } else if (lower.includes('paluzz.com')) {
    if (clean === '/tin-hieu-toan-truong') return '/tin-hieu-toan-don-vi';
  } else if (lower.includes('diemdanhhs.com')) {
    if (clean === '/tin-hieu-toan-don-vi') return '/tin-hieu-toan-truong';
  }
  return clean;
}

function getLocalLanIpv4List() {
  const nets = os.networkInterfaces();
  const list = [];
  for (const [name, addrs] of Object.entries(nets)) {
    if (!Array.isArray(addrs)) continue;
    const lower = name.toLowerCase();
    if (lower.startsWith('lo') || lower.startsWith('tun') || lower.startsWith('tap') || lower.startsWith('docker') || lower.startsWith('veth')) {
      continue;
    }
    const isEthernet = lower.startsWith('eth') || lower.startsWith('en') || lower.includes('ethernet');
    for (const addr of addrs) {
      if ((addr.family === 'IPv4' || addr.family === 4) && !addr.internal) {
        if (!addr.address.startsWith('169.254.')) {
          list.push({ ip: addr.address, netmask: addr.netmask || '255.255.255.0', isEthernet, name });
        }
      }
    }
  }
  list.sort((a, b) => (a.isEthernet === b.isEthernet ? 0 : a.isEthernet ? -1 : 1));
  return list;
}

function computeBroadcastAddress(ip, netmask) {
  try {
    const ipParts = ip.split('.').map(Number);
    const maskParts = (netmask || '255.255.255.0').split('.').map(Number);
    if (ipParts.length !== 4 || maskParts.length !== 4) return '255.255.255.255';
    return ipParts.map((octet, idx) => (octet | (~maskParts[idx] & 255))).join('.');
  } catch (_) {
    return '255.255.255.255';
  }
}

function createDefaultDb() {
  const initialAdminUser = process.env.ADMIN_USER || 'admin';
  const initialAdminPass = process.env.ADMIN_PASSWORD || 'admin123';
  return {
    schemaVersion: 1,
    createdAtMs: Date.now(),
    admin: {
      username: initialAdminUser,
      passwordHash: hashPasswordScrypt(initialAdminPass),
      mustChangeDefaultPassword: initialAdminPass === 'admin123',
      updatedAtMs: Date.now()
    },
    settings: {
      serverTitle: 'Trung Tâm Điều Khiển TV Box Từ Xa',
      publicServerUrl: normalizeServerUrl(process.env.PUBLIC_SERVER_URL || ''),
      cloudflareTunnelToken: process.env.CLOUDFLARE_TUNNEL_TOKEN || '',
      autoStartTunnel: Boolean(process.env.CLOUDFLARE_TUNNEL_TOKEN),
      tunnelMode: process.env.CLOUDFLARE_TUNNEL_TOKEN ? 'TOKEN' : 'NONE',
      enrollmentKey: randomToken(10),
      autoApproveAllBoxes: true,
      autoUpdateServerFromGithub: true,
      serverGithubRepo: 'danhhoa20005/cardreader',
      serverGithubFallbackRepo: 'danhhoa20005/paluzz',
      serverGithubBranch: 'server',
      alerts: {
        enabled: false,
        telegramBotToken: '',
        telegramChatId: '',
        webhookUrl: '',
        offlineThresholdMin: 5,
        pendingCardsThreshold: 30,
        notifyOnRecovery: true
      }
    },
    sessions: {},
    fleetEvents: [],
    devices: {}
  };
}

let db = createDefaultDb();
let saveTimer = null;

function tryReadAndParseJson(filePath) {
  if (!fs.existsSync(filePath)) return null;
  try {
    const raw = fs.readFileSync(filePath, 'utf8');
    if (!raw || !raw.trim()) return null;
    const parsed = JSON.parse(raw);
    return (parsed && typeof parsed === 'object') ? parsed : null;
  } catch (_) {
    return null;
  }
}

function loadDatabase() {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    const backupFile = `${DB_FILE}.bak`;
    let parsed = tryReadAndParseJson(DB_FILE);
    let recoveredFromBackup = false;

    if (!parsed && fs.existsSync(backupFile)) {
      parsed = tryReadAndParseJson(backupFile);
      if (parsed) {
        recoveredFromBackup = true;
        console.warn('[DB] File dữ liệu chính bị lỗi do sập nguồn đột ngột — Đã tự động khôi phục 100% từ bản sao dự phòng (.bak)!');
      }
    }

    if (parsed) {
      const loadedDevices = parsed.devices && typeof parsed.devices === 'object' ? parsed.devices : {};
      for (const dev of Object.values(loadedDevices)) {
        if (dev && typeof dev === 'object' && !Array.isArray(dev.pendingCommands)) {
          dev.pendingCommands = [];
        }
      }
      db = {
        ...db,
        ...parsed,
        admin: { ...db.admin, ...(parsed.admin || {}) },
        settings: {
          ...db.settings,
          ...(parsed.settings || {}),
          alerts: { ...(db.settings.alerts || {}), ...((parsed.settings && parsed.settings.alerts) || {}) }
        },
        sessions: (parsed.sessions && typeof parsed.sessions === 'object') ? parsed.sessions : {},
        fleetEvents: Array.isArray(parsed.fleetEvents) ? parsed.fleetEvents.slice(0, 120) : [],
        devices: loadedDevices
      };
      // Phục hồi phiên đăng nhập Admin còn hạn để không bị văng đăng nhập khi Web Tổng tự cập nhật nóng (Hot-OTA 0.25s) hoặc mất điện bật lại
      adminSessions.clear();
      const nowLoad = Date.now();
      for (const [tok, sess] of Object.entries(db.sessions || {})) {
        if (tok && sess && typeof sess === 'object' && Number(sess.expiresAtMs) > nowLoad) {
          adminSessions.set(tok, {
            username: String(sess.username || db.admin.username),
            expiresAtMs: Number(sess.expiresAtMs)
          });
        }
      }
      syncPersistedSessionsToDb();
      if (recoveredFromBackup) {
        saveDatabaseNow();
      }
    } else if (!fs.existsSync(DB_FILE)) {
      saveDatabaseNow();
    }
  } catch (err) {
    console.error('[DB] Không thể đọc file dữ liệu cũ, sử dụng bản sao an toàn:', err.message);
  }
}

function saveDatabaseNow() {
  if (saveTimer) {
    clearTimeout(saveTimer);
    saveTimer = null;
  }
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    const serialized = JSON.stringify(db, null, 2);
    const tmpFile = `${DB_FILE}.tmp.${process.pid}`;
    const fd = fs.openSync(tmpFile, 'w');
    try {
      fs.writeFileSync(fd, serialized, 'utf8');
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    if (fs.existsSync(DB_FILE)) {
      try {
        if (fs.statSync(DB_FILE).size > 24) {
          fs.copyFileSync(DB_FILE, `${DB_FILE}.bak`);
        }
      } catch (_) {}
    }
    fs.renameSync(tmpFile, DB_FILE);
  } catch (err) {
    console.error('[DB] Lỗi ghi dữ liệu:', err.message);
  }
}

function scheduleSaveDatabase() {
  if (saveTimer) return;
  saveTimer = setTimeout(saveDatabaseNow, 350);
}

// ============================================================================
// 2. BỘ LƯU PHIÊN ĐĂNG NHẬP ADMIN, KẾT NỐI WEBSOCKET & SCREENSHOT RAM CACHE
// ============================================================================

const adminSessions = new Map(); // token -> { username, expiresAtMs }
const loginRateLimit = new Map(); // ip -> { count, resetAtMs }
const deviceSockets = new Map(); // deviceId -> wsConn
const adminSockets = new Set(); // Set<wsConn>
const screenshotCache = new Map(); // deviceId -> { jpegBuffer, capturedAtMs }
const watchScreenUntil = new Map(); // deviceId -> epochMs
const pendingCommandWaiters = new Map(); // cmdId -> { resolve, timer }
const pendingWebProxyWaiters = new Map(); // reqId -> { resolve, timer }

function syncPersistedSessionsToDb() {
  const out = {};
  const now = Date.now();
  for (const [tok, sess] of adminSessions.entries()) {
    if (sess && sess.expiresAtMs > now) {
      out[tok] = { username: sess.username, expiresAtMs: sess.expiresAtMs };
    }
  }
  db.sessions = out;
}

function cleanExpiredSessions() {
  const now = Date.now();
  let removedSession = false;
  for (const [token, sess] of adminSessions.entries()) {
    if (sess.expiresAtMs <= now) {
      adminSessions.delete(token);
      removedSession = true;
    }
  }
  if (removedSession) {
    syncPersistedSessionsToDb();
    scheduleSaveDatabase();
  }
  for (const [ip, rl] of loginRateLimit.entries()) {
    if (rl.resetAtMs <= now) loginRateLimit.delete(ip);
  }
  for (const [devId, until] of watchScreenUntil.entries()) {
    if (until <= now) watchScreenUntil.delete(devId);
  }
  // Giải phóng ảnh chụp JPEG trong RAM cho các thiết bị đã ngừng mở xem quá 15 phút (giữ RAM Server nhẹ < 60MB suốt cả năm)
  for (const [devId, shot] of screenshotCache.entries()) {
    if ((now - (shot.capturedAtMs || 0)) > 15 * 60 * 1000 && !isScreenWatched(devId, now)) {
      screenshotCache.delete(devId);
    }
  }
}
setInterval(cleanExpiredSessions, 60000).unref();

function parseCookies(cookieHeader) {
  const out = {};
  if (!cookieHeader) return out;
  const parts = String(cookieHeader).split(';');
  for (const part of parts) {
    const idx = part.indexOf('=');
    if (idx > 0) {
      const k = part.slice(0, idx).trim();
      const v = part.slice(idx + 1).trim();
      out[k] = decodeURIComponent(v);
    }
  }
  return out;
}

function extractAdminSession(req) {
  const authHeader = String(req.headers['authorization'] || '');
  let token = '';
  if (authHeader.toLowerCase().startsWith('bearer ')) {
    token = authHeader.slice(7).trim();
  }
  if (!token) {
    const cookies = parseCookies(req.headers['cookie']);
    token = cookies['cr_central_session'] || '';
  }
  if (!token) {
    try {
      const u = new URL(req.url, 'http://localhost');
      token = u.searchParams.get('session') || '';
    } catch (_) {}
  }
  if (!token) return null;
  const sess = adminSessions.get(token);
  if (!sess) return null;
  if (sess.expiresAtMs <= Date.now()) {
    adminSessions.delete(token);
    return null;
  }
  return { token, username: sess.username };
}

// ============================================================================
// 3. RFC 6455 WEBSOCKET SERVER THUẦN NODE.JS (KHÔNG CẦN THƯ VIỆN NGOÀI)
// ============================================================================

class RawWebSocketConnection {
  constructor(socket, role) {
    this.socket = socket;
    this.role = role;
    this.deviceId = '';
    this.clientIp = '';
    this.reportedLanIp = '';
    this.lastFrameAtMs = Date.now();
    this.isAlive = true;
    this.closed = false;
    this.recvBuffer = Buffer.alloc(0);
    this.onMessage = null;
    this.onClose = null;

    socket.setNoDelay(true);
    socket.setKeepAlive(true, 15000);
    socket.on('data', (chunk) => this._onData(chunk));
    socket.on('close', () => this._handleClose());
    socket.on('end', () => this._handleClose());
    socket.on('error', () => this._handleClose());
  }

  sendJson(obj) {
    if (this.closed) return false;
    try {
      const payload = Buffer.from(JSON.stringify(obj), 'utf8');
      this._sendFrame(0x01, payload);
      return true;
    } catch (_) {
      return false;
    }
  }

  ping() {
    if (this.closed) return;
    this._sendFrame(0x09, Buffer.alloc(0));
  }

  close() {
    if (this.closed) return;
    try {
      this._sendFrame(0x08, Buffer.alloc(0));
    } catch (_) {}
    this._handleClose();
  }

  _sendFrame(opcode, payloadBuf) {
    if (this.closed || !this.socket.writable) return;
    const len = payloadBuf.length;
    let header;
    if (len < 126) {
      header = Buffer.alloc(2);
      header[0] = 0x80 | (opcode & 0x0f);
      header[1] = len;
    } else if (len < 65536) {
      header = Buffer.alloc(4);
      header[0] = 0x80 | (opcode & 0x0f);
      header[1] = 126;
      header.writeUInt16BE(len, 2);
    } else {
      header = Buffer.alloc(10);
      header[0] = 0x80 | (opcode & 0x0f);
      header[1] = 127;
      header.writeBigUInt64BE(BigInt(len), 2);
    }
    this.socket.write(Buffer.concat([header, payloadBuf]));
  }

  _onData(chunk) {
    if (this.closed) return;
    this.recvBuffer = Buffer.concat([this.recvBuffer, chunk]);
    if (this.recvBuffer.length > MAX_BODY_BYTES) {
      this.close();
      return;
    }

    while (this.recvBuffer.length >= 2) {
      const b0 = this.recvBuffer[0];
      const b1 = this.recvBuffer[1];
      const opcode = b0 & 0x0f;
      const masked = (b1 & 0x80) !== 0;
      let payloadLen = b1 & 0x7f;
      let offset = 2;

      if (payloadLen === 126) {
        if (this.recvBuffer.length < 4) return;
        payloadLen = this.recvBuffer.readUInt16BE(2);
        offset = 4;
      } else if (payloadLen === 127) {
        if (this.recvBuffer.length < 10) return;
        const bigLen = this.recvBuffer.readBigUInt64BE(2);
        if (bigLen > BigInt(MAX_BODY_BYTES)) {
          this.close();
          return;
        }
        payloadLen = Number(bigLen);
        offset = 10;
      }

      const maskBytesLen = masked ? 4 : 0;
      const totalFrameLen = offset + maskBytesLen + payloadLen;
      if (this.recvBuffer.length < totalFrameLen) return;

      const maskKey = masked ? this.recvBuffer.subarray(offset, offset + 4) : null;
      const dataStart = offset + maskBytesLen;
      const payload = Buffer.from(this.recvBuffer.subarray(dataStart, dataStart + payloadLen));
      this.recvBuffer = this.recvBuffer.subarray(totalFrameLen);

      if (masked && maskKey) {
        for (let i = 0; i < payload.length; i++) {
          payload[i] ^= maskKey[i & 3];
        }
      }

      this.isAlive = true;
      this.lastFrameAtMs = Date.now();
      if (opcode === 0x08) {
        this.close();
        return;
      } else if (opcode === 0x09) {
        this._sendFrame(0x0a, payload);
      } else if (opcode === 0x0a) {
        // Pong received
      } else if (opcode === 0x01 || opcode === 0x02) {
        if (typeof this.onMessage === 'function') {
          try {
            this.onMessage(opcode === 0x01 ? payload.toString('utf8') : payload, opcode);
          } catch (_) {}
        }
      }
    }
  }

  _handleClose() {
    if (this.closed) return;
    this.closed = true;
    try {
      this.socket.destroy();
    } catch (_) {}
    if (typeof this.onClose === 'function') {
      try {
        this.onClose();
      } catch (_) {}
    }
  }
}

function acceptWebSocketUpgrade(req, socket, role) {
  const key = req.headers['sec-websocket-key'];
  if (!key) {
    socket.destroy();
    return null;
  }
  const accept = crypto.createHash('sha1').update(key + WS_GUID).digest('base64');
  const headers = [
    'HTTP/1.1 101 Switching Protocols',
    'Upgrade: websocket',
    'Connection: Upgrade',
    `Sec-WebSocket-Accept: ${accept}`,
    '\r\n'
  ].join('\r\n');
  socket.write(headers);
  return new RawWebSocketConnection(socket, role);
}

// Giữ kết nối WebSocket sống xuyên qua mọi Router / NAT / Cloudflare Tunnel (15s khớp timeout 28s trên Android)
setInterval(() => {
  for (const ws of deviceSockets.values()) {
    if (!ws.isAlive) {
      ws.close();
    } else {
      ws.isAlive = false;
      ws.ping();
    }
  }
  for (const ws of adminSockets) {
    if (!ws.isAlive) {
      ws.close();
    } else {
      ws.isAlive = false;
      ws.ping();
    }
  }
  for (const clientSet of remoteConsoleWsClients.values()) {
    for (const cws of clientSet) {
      if (!cws.isAlive) {
        cws.close();
      } else {
        cws.isAlive = false;
        cws.ping();
      }
    }
  }
}, 15000).unref();

// ============================================================================
// 4. QUẢN LÝ CLOUDFLARE TUNNEL TỰ ĐỘNG & TỰ NỐI LẠI SAU KHI SẬP MẠNG / SẬP SERVER
// ============================================================================

const tunnelState = {
  running: false,
  mode: 'NONE', // 'NONE' | 'QUICK' | 'TOKEN'
  lastRequestedMode: 'NONE',
  manualStop: false,
  reconnectTimer: null,
  detectedUrl: '',
  lastMessage: 'Chưa bật đường hầm Internet (đang hoạt động trong mạng LAN).',
  proc: null
};

function detectEffectivePublicUrl() {
  if (db.settings.publicServerUrl) return db.settings.publicServerUrl;
  if (tunnelState.detectedUrl) return tunnelState.detectedUrl;
  return '';
}

function clearTunnelReconnectTimer() {
  if (tunnelState.reconnectTimer) {
    clearTimeout(tunnelState.reconnectTimer);
    tunnelState.reconnectTimer = null;
  }
}

function stopCloudflareTunnel(isManual = true) {
  clearTunnelReconnectTimer();
  tunnelState.manualStop = isManual;
  if (tunnelState.proc) {
    const oldProc = tunnelState.proc;
    tunnelState.proc = null;
    try {
      oldProc.kill('SIGTERM');
    } catch (_) {}
  }
  tunnelState.running = false;
  if (isManual) {
    tunnelState.mode = 'NONE';
    tunnelState.detectedUrl = '';
    tunnelState.lastMessage = 'Đã dừng Cloudflare Tunnel.';
    broadcastAdminOverview();
  }
}

function startCloudflareTunnel(mode, customToken) {
  stopCloudflareTunnel(false);
  tunnelState.manualStop = false;
  const token = String(customToken !== undefined ? customToken : (db.settings.cloudflareTunnelToken || '')).trim();
  const useToken = mode === 'TOKEN' || (mode !== 'QUICK' && token.length > 20);
  if (mode === 'TOKEN' && token.length < 15) {
    tunnelState.lastMessage = 'Chưa có Cloudflare Tunnel Token hợp lệ. Hãy dán Token hoặc chọn "Bật Link Test Nhanh".';
    broadcastAdminOverview();
    return { ok: false, message: tunnelState.lastMessage };
  }
  const effectiveMode = useToken ? 'TOKEN' : 'QUICK';
  tunnelState.lastRequestedMode = effectiveMode;

  const args = useToken
    ? ['tunnel', '--no-autoupdate', 'run', '--token', token]
    : ['tunnel', '--no-autoupdate', '--url', `http://127.0.0.1:${activeBoundPort}`];

  try {
    const child = spawn('cloudflared', args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let binaryMissing = false;
    tunnelState.proc = child;
    tunnelState.running = true;
    tunnelState.mode = effectiveMode;
    tunnelState.lastMessage = useToken
      ? 'Đang kết nối Cloudflare Named Tunnel (tên miền cố định)...'
      : 'Đang khởi tạo link truy cập từ xa miễn phí (trycloudflare.com)...';

    const inspectLog = (buf) => {
      const line = buf.toString('utf8');
      const match = line.match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/i);
      if (match && match[0]) {
        tunnelState.detectedUrl = match[0];
        tunnelState.lastMessage = `Đã sẵn sàng truy cập từ xa tại: ${match[0]}`;
        pushPublicUrlToConnectedDevices();
        broadcastAdminOverview();
      } else if (line.includes('Registered tunnel connection') || (line.includes('Connection ') && line.includes('registered'))) {
        tunnelState.lastMessage = 'Đã kết nối thành công Cloudflare Tunnel lên Internet!';
        pushPublicUrlToConnectedDevices();
        broadcastAdminOverview();
      }
    };

    child.stdout.on('data', inspectLog);
    child.stderr.on('data', inspectLog);
    child.on('error', (err) => {
      tunnelState.running = false;
      tunnelState.proc = null;
      if (err.code === 'ENOENT') {
        binaryMissing = true;
        tunnelState.lastMessage = 'Máy tính này chưa cài công cụ "cloudflared". Xem hướng dẫn cài 1 dòng lệnh ở mục Truy cập từ nhà.';
      } else {
        tunnelState.lastMessage = `Lỗi chạy cloudflared: ${err.message}`;
      }
      broadcastAdminOverview();
    });
    child.on('exit', (code) => {
      if (tunnelState.proc === child) {
        tunnelState.running = false;
        tunnelState.proc = null;
        if (!tunnelState.manualStop && !binaryMissing && db.settings.autoStartTunnel) {
          tunnelState.lastMessage = `Đường truyền Internet / Cloudflare Tunnel vừa gián đoạn (mã ${code ?? 0}) — Đang tự động kết nối lại sau 5 giây...`;
          clearTunnelReconnectTimer();
          tunnelState.reconnectTimer = setTimeout(() => {
            if (!tunnelState.manualStop && db.settings.autoStartTunnel) {
              startCloudflareTunnel(effectiveMode);
            }
          }, 5000);
          if (tunnelState.reconnectTimer.unref) tunnelState.reconnectTimer.unref();
        } else if (code !== 0 && code !== null) {
          tunnelState.lastMessage = `Cloudflare Tunnel đã dừng (mã ${code}).`;
        }
        broadcastAdminOverview();
      }
    });
    broadcastAdminOverview();
    return { ok: true, message: tunnelState.lastMessage };
  } catch (err) {
    tunnelState.running = false;
    tunnelState.lastMessage = `Không thể chạy cloudflared: ${err.message}`;
    return { ok: false, message: tunnelState.lastMessage };
  }
}

// ============================================================================
// 5. NGHIỆP VỤ QUẢN LÝ ĐỘI NGŨ TV BOX ĐA ĐỊA ĐIỂM & DESIRED-STATE SYNC
// ============================================================================

function isDeviceOnline(dev, nowMs = Date.now()) {
  if (!dev) return false;
  const ws = deviceSockets.get(dev.deviceId);
  if (ws && !ws.closed) return true;
  return (nowMs - (dev.lastSeenMs || 0)) <= DEVICE_ONLINE_THRESHOLD_MS;
}

function isScreenWatched(deviceId, nowMs = Date.now()) {
  const until = watchScreenUntil.get(deviceId) || 0;
  return until > nowMs;
}

function ensureUniquePairingCode(preferredCode, deviceId) {
  let code = normalizePairingCode(preferredCode) || generatePairingCodeFromSeed(deviceId);
  const usedByOther = (candidate) => Object.values(db.devices).some(
    (d) => d.deviceId !== deviceId && d.pairingCode === candidate
  );
  let attempts = 0;
  while (usedByOther(code) && attempts < 20) {
    code = generatePairingCodeFromSeed(`${deviceId}:${attempts}:${Date.now()}`);
    attempts++;
  }
  return code;
}

function normalizeDeviceCategory(rawCategory, deviceId) {
  const s = String(rawCategory || '').trim().toUpperCase();
  if (s === 'PALUZZ_BOX' || s === 'CHAM_CONG_BOX') return 'PALUZZ_BOX';
  if (s === 'TV_BOX' || s === 'CARDREADER_BOX') return 'TV_BOX';
  const idLower = String(deviceId || '').toLowerCase();
  if (idLower.startsWith('paluzz_')) return 'PALUZZ_BOX';
  return 'TV_BOX';
}

function isPaluzzCategory(cat) {
  return normalizeDeviceCategory(cat, '') === 'PALUZZ_BOX';
}

const GENERIC_DEFAULT_GROUP_NAMES = new Set([
  '',
  'chưa phân nhóm trường',
  'chưa đặt nhóm phân loại',
  'paluzz cơ quan',
  'điểm danh hs',
  'đón trả hs'
]);

function inferGroupFromDeviceName(rawName) {
  const name = String(rawName || '').trim();
  if (!name) return '';
  const lower = name.toLowerCase();
  if (lower.startsWith('tv box máy chấm công') || lower.startsWith('tv box quẹt thẻ') || lower === 'tv box đón trả') {
    return '';
  }
  const sepMatch = name.match(/^([^|\-/:]{2,40}?)\s*(?:-|–|—|\||\/|:)\s*(.+)$/);
  if (sepMatch && sepMatch[1]) {
    return sepMatch[1].trim();
  }
  return '';
}

function resolveEffectiveGroup(dev) {
  if (!dev) return 'Chưa đặt nhóm phân loại';
  const desired = dev.desiredConfig || {};
  const reported = dev.reportedStatus || {};
  const explicitGroup = String(dev.schoolGroup || '').trim();
  const orgFromLogin = String(reported.orgName || reported.schoolName || '').trim();
  const effName = String(desired.deviceName || reported.deviceName || dev.deviceName || '').trim();
  const inferredFromName = inferGroupFromDeviceName(effName);

  if (explicitGroup && !GENERIC_DEFAULT_GROUP_NAMES.has(explicitGroup.toLowerCase())) {
    return explicitGroup;
  }
  if (orgFromLogin) {
    return orgFromLogin;
  }
  if (inferredFromName) {
    return inferredFromName;
  }
  if (explicitGroup && explicitGroup.toLowerCase() !== 'chưa phân nhóm trường') {
    return explicitGroup;
  }
  return 'Chưa đặt nhóm phân loại';
}

function sanitizeDeviceForAdmin(dev) {
  const now = Date.now();
  const online = isDeviceOnline(dev, now);
  const wsConnected = Boolean(deviceSockets.get(dev.deviceId) && !deviceSockets.get(dev.deviceId).closed);
  const desired = dev.desiredConfig || {};
  const reported = dev.reportedStatus || {};
  const pendingConfigSync = (dev.desiredRevision || 0) > (dev.appliedRevision || 0);
  const queuedCmdCount = Array.isArray(dev.pendingCommands) ? dev.pendingCommands.length : 0;
  const shot = screenshotCache.get(dev.deviceId);
  const deviceCategory = normalizeDeviceCategory(dev.deviceCategory || reported.deviceCategory, dev.deviceId);
  const isPaluzz = deviceCategory === 'PALUZZ_BOX';
  const defaultTitle = isPaluzz ? 'TV Box Máy Chấm Công (paluzz)' : 'TV Box Quẹt Thẻ (cardreader)';
  const effectiveGroup = resolveEffectiveGroup(dev);

  return {
    deviceId: dev.deviceId,
    deviceCategory,
    pairingCode: dev.pairingCode || '',
    approved: dev.approved !== false,
    schoolGroup: effectiveGroup,
    rawSchoolGroup: String(dev.schoolGroup || ''),
    customTag: String(dev.customTag || ''),
    deviceName: desired.deviceName || reported.deviceName || dev.deviceName || defaultTitle,
    notes: dev.notes || '',
    online,
    wsConnected,
    lastSeenMs: dev.lastSeenMs || 0,
    firstSeenMs: dev.firstSeenMs || 0,
    publicIp: dev.publicIp || '',
    lanIp: reported.lanIp || '',
    lanPort: reported.lanPort !== undefined ? Number(reported.lanPort) : (isPaluzz ? 8080 : 8686),
    webConsoleUrl: String(reported.webConsoleUrl || ''),
    supportsWebConsoleTunnel: Boolean(reported.supportsWebConsoleTunnel !== false),
    transport: reported.transport || 'LAN',
    internetConnected: reported.internetConnected !== false,
    versionName: reported.versionName || '1.0',
    currentScreen: reported.currentScreen || (isPaluzz ? 'ATTENDANCE_STOPPED' : 'WEBVIEW'),
    loginState: reported.loginState || 'IDLE',
    loggedInUser: reported.loggedInUser || '',
    currentUrl: reported.currentUrl || '',
    zoomPercent: reported.zoomPercent || 100,
    usbScannersCount: Number(reported.usbScannersCount) || 0,
    offlinePendingCards: Number(reported.offlinePendingCards) || 0,
    uptimeSeconds: Number(reported.uptimeSeconds) || 0,
    updateStatus: reported.updateStatus || 'IDLE',
    updateLatestVersion: reported.updateLatestVersion || '',
    updateAvailable: Boolean(reported.updateAvailable),
    updateProgress: Number(reported.updateProgress) || 0,
    updateMessage: reported.updateMessage || '',
    pinRequiredOnLan: Boolean(reported.pinRequired),
    // Thông tin chuyên biệt cho Phân loại 2: TV Box Máy Chấm Công (paluzz — Hikvision & FKAttend)
    mode: String(desired.appMode || reported.mode || 'PALUZZ'),
    modeLabel: String(reported.modeLabel || ''),
    appBrand: String(reported.appBrand || ''),
    appEditionLabel: String(reported.appEditionLabel || ''),
    apiDomain: String(reported.apiDomain || ''),
    deviceModel: String(reported.deviceModel || ''),
    schoolId: String(reported.schoolId || ''),
    schoolName: String(reported.orgName || reported.schoolName || ''),
    attendanceRunning: Boolean(reported.attendanceRunning),
    busyScanningOrConnecting: Boolean(reported.busyScanningOrConnecting),
    statusHint: String(reported.statusHint || ''),
    totalCheckInsToday: Number(reported.totalCheckInsToday) || 0,
    pendingCheckInCount: Number(reported.pendingCheckInCount || reported.offlinePendingCards) || 0,
    lastAutoPushText: String(reported.lastAutoPushText || ''),
    nextAutoPushText: String(reported.nextAutoPushText || ''),
    hasSavedHikAuth: Boolean(reported.hasSavedHikAuth),
    savedHikUser: String(reported.savedHikUser || 'admin'),
    fkTerminalsTotal: Number(reported.fkTerminalsTotal) || 0,
    fkTerminalsConnected: Number(reported.fkTerminalsConnected) || 0,
    fkTerminals: Array.isArray(reported.fkTerminals) ? reported.fkTerminals.slice(0, 64) : [],
    lastPushSummary: String(reported.lastPushSummary || ''),
    cachedDeviceUsers: reported.cachedDeviceUsers || null,
    pendingConfigSync,
    desiredRevision: dev.desiredRevision || 0,
    appliedRevision: dev.appliedRevision || 0,
    queuedCmdCount,
    hasScreenshot: Boolean(shot && shot.jpegBuffer),
    screenshotCapturedAtMs: shot ? shot.capturedAtMs : 0,
    config: {
      username: desired.username !== undefined ? desired.username : (reported.username || ''),
      hasPassword: Boolean(desired.password || reported.hasPassword),
      appMode: desired.appMode || reported.mode || 'PALUZZ',
      targetUrl: desired.targetUrl || reported.targetUrl || (isPaluzz ? 'https://paluzz.com' : 'https://dontrahs.com'),
      autoRouteAfterLogin: desired.autoRouteAfterLogin !== undefined
        ? desired.autoRouteAfterLogin
        : (reported.autoRouteAfterLogin || ''),
      deviceName: desired.deviceName || reported.deviceName || defaultTitle,
      schoolGroup: dev.schoolGroup || '',
      countdownSeconds: Number(desired.countdownSeconds || reported.countdownSeconds || 30),
      kioskWatchdogEnabled: desired.kioskWatchdogEnabled !== undefined
        ? Boolean(desired.kioskWatchdogEnabled)
        : (reported.kioskWatchdogEnabled !== false),
      githubRepo: desired.githubRepo || reported.githubRepo || (isPaluzz ? 'danhhoa20005/paluzz' : 'danhhoa20005/cardreader'),
      autoInstallUpdate: Boolean(desired.autoInstallUpdate ?? reported.autoInstallUpdate),
      hasAdminPin: Boolean(desired.adminPin !== undefined ? desired.adminPin : reported.pinRequired)
    },
    logs: Array.isArray(reported.logs) ? reported.logs.slice(0, 40) : []
  };
}

function buildDesiredConfigPayloadForDevice(dev) {
  const d = dev.desiredConfig || {};
  const permanentPublicUrl = db.settings.publicServerUrl || '';
  const payload = {
    revision: dev.desiredRevision || 0,
    deviceName: d.deviceName || dev.deviceName || '',
    schoolGroup: dev.schoolGroup || '',
    appMode: d.appMode || undefined,
    targetUrl: d.targetUrl || '',
    autoRouteAfterLogin: d.autoRouteAfterLogin !== undefined ? d.autoRouteAfterLogin : undefined,
    username: d.username !== undefined ? d.username : undefined,
    password: d.password !== undefined ? d.password : undefined,
    keepExistingPassword: d.password === undefined || d.password === '',
    countdownSeconds: d.countdownSeconds || undefined,
    kioskWatchdogEnabled: d.kioskWatchdogEnabled,
    githubRepo: d.githubRepo || undefined,
    autoInstallUpdate: d.autoInstallUpdate,
    newPin: d.adminPin !== undefined ? d.adminPin : undefined,
    connectNow: Boolean(d.connectNowOnSync)
  };
  if (permanentPublicUrl) {
    payload.centralServerUrl = permanentPublicUrl;
  }
  return payload;
}

function detectCloneCollisionWithLiveSocket(rawId, incomingLanIp, incomingClientIp, currentWs, rawCategory) {
  const liveWs = deviceSockets.get(rawId);
  if (!liveWs || liveWs.closed || liveWs === currentWs) return null;
  const ageMs = Date.now() - (liveWs.lastFrameAtMs || 0);
  if (ageMs > 22000) return null;

  const cleanInLan = String(incomingLanIp || '').trim();
  const cleanLiveLan = String(liveWs.reportedLanIp || '').trim();
  const cleanInWan = String(incomingClientIp || '').trim();
  const cleanLiveWan = String(liveWs.clientIp || '').trim();

  const differentLanOnSameOrDifferentWan = Boolean(cleanInLan && cleanLiveLan && cleanInLan !== cleanLiveLan);
  const differentWanWithoutLanMatch = Boolean(!cleanInLan && cleanInWan && cleanLiveWan && cleanInWan !== cleanLiveWan);

  if (!differentLanOnSameOrDifferentWan && !differentWanWithoutLanMatch) {
    return null;
  }

  const isPaluzz = isPaluzzCategory(rawCategory || (db.devices[rawId] && db.devices[rawId].deviceCategory));
  let newDeviceId = '';
  for (let i = 0; i < 10; i++) {
    const cand = isPaluzz ? ('paluzz_' + randomToken(6)) : randomToken(3);
    if (!db.devices[cand] && cand !== rawId) {
      newDeviceId = cand;
      break;
    }
  }
  if (!newDeviceId) {
    newDeviceId = isPaluzz ? ('paluzz_' + randomToken(6)) : ('bx' + randomToken(2));
  }
  console.warn(
    `[Clone Guard] Phát hiện 2 TV Box đang chạy đồng thời cùng mã '${rawId}' ` +
    `(${cleanInLan || cleanInWan} vs ${cleanLiveLan || cleanLiveWan}) -> Tự tách bản sao sang mã mới '${newDeviceId}'!`
  );
  appendFleetEvent(
    'WARN',
    'Tự tách TV Box nhân bản trùng ID',
    `Hai thiết bị đang dùng chung mã '${rawId}' (${cleanInLan || cleanInWan} vs ${cleanLiveLan || cleanLiveWan}) -> đã tự tách bản sao sang mã mới '${newDeviceId}'.`,
    rawId
  );
  return newDeviceId;
}

function ingestDeviceSyncPayload(body, clientIp, sourceWs = null) {
  const rawId = String(body.deviceId || '').trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 48);
  if (!rawId || rawId.length < 4) {
    return { status: 400, json: { ok: false, error: 'INVALID_DEVICE_ID', message: 'Thiếu mã định danh thiết bị hợp lệ.' } };
  }

  const incomingLanIp = String((body.status && body.status.lanIp) || body.lanIp || '').trim();
  const incomingCategoryHint = body.deviceCategory || (body.status && body.status.deviceCategory);
  const reassignedCloneId = detectCloneCollisionWithLiveSocket(rawId, incomingLanIp, clientIp, sourceWs, incomingCategoryHint);
  if (reassignedCloneId) {
    return {
      status: 200,
      cloneCollision: true,
      reassignedDeviceId: reassignedCloneId,
      json: {
        ok: true,
        reassignedDeviceId: reassignedCloneId,
        reason: 'CLONE_COLLISION_DETECTED',
        message: `Phát hiện xung đột mã thiết bị nhân bản (${rawId}) — tự động tách sang ${reassignedCloneId}.`
      }
    };
  }

  let dev = db.devices[rawId];
  const suppliedToken = String(body.deviceToken || '').trim();
  const suppliedEnrollKey = String(body.enrollmentKey || '').trim();
  const now = Date.now();
  const incomingCategory = normalizeDeviceCategory(body.deviceCategory || (body.status && body.status.deviceCategory), rawId);
  const incomingIsPaluzz = isPaluzzCategory(incomingCategory);
  const defaultTitle = incomingIsPaluzz ? 'TV Box Máy Chấm Công (paluzz)' : 'TV Box Quẹt Thẻ (cardreader)';

  if (!dev) {
    const enrollMatches = suppliedEnrollKey && safeTimingEqual(suppliedEnrollKey, db.settings.enrollmentKey);
    const issuedToken = suppliedToken.length >= 16 ? suppliedToken : randomToken(24);
    const pairingCode = ensureUniquePairingCode(body.pairingCode, rawId);
    const rep = body.status || {};
    dev = {
      deviceId: rawId,
      deviceCategory: incomingCategory,
      deviceToken: issuedToken,
      pairingCode,
      approved: Boolean(db.settings.autoApproveAllBoxes || enrollMatches),
      schoolGroup: String(body.schoolGroup || rep.schoolGroup || '').trim(),
      customTag: String(body.customTag || rep.customTag || '').trim().slice(0, 60),
      deviceName: String(rep.deviceName || body.deviceName || defaultTitle).trim(),
      notes: '',
      firstSeenMs: now,
      lastSeenMs: now,
      publicIp: clientIp,
      desiredRevision: 0,
      appliedRevision: 0,
      desiredConfig: {
        deviceName: String(rep.deviceName || defaultTitle).trim(),
        username: String(rep.username || '').trim(),
        appMode: incomingIsPaluzz ? String(rep.mode || 'PALUZZ') : undefined,
        targetUrl: normalizeTargetDomainUrl(rep.targetUrl || (incomingIsPaluzz ? 'https://paluzz.com' : 'https://dontrahs.com')),
        autoRouteAfterLogin: String(rep.autoRouteAfterLogin || ''),
        countdownSeconds: Number(rep.countdownSeconds) || 30,
        kioskWatchdogEnabled: rep.kioskWatchdogEnabled !== false,
        autoInstallUpdate: rep.autoInstallUpdate !== false,
        githubRepo: String(rep.githubRepo || (incomingIsPaluzz ? 'danhhoa20005/paluzz' : 'danhhoa20005/cardreader'))
      },
      pendingCommands: [],
      reportedStatus: {}
    };
    db.devices[rawId] = dev;
    appendFleetEvent(
      'SUCCESS',
      'Tiếp nhận TV Box mới vào Web Tổng',
      `${dev.deviceName} (${incomingIsPaluzz ? 'paluzz' : 'cardreader'} • Mã ghép nối ${pairingCode}${incomingLanIp ? ' • LAN ' + incomingLanIp : ''}) vừa kết nối lần đầu.`,
      rawId
    );
  } else {
    // Xác thực deviceToken (hoặc tự đồng bộ êm nếu vừa khôi phục DB .bak cũ và Box khớp mã ghép nối 6 số)
    if (dev.deviceToken && !dev.allowTokenRebind) {
      const enrollMatches = suppliedEnrollKey && safeTimingEqual(suppliedEnrollKey, db.settings.enrollmentKey);
      const pairingMatchesAutoApprove =
        db.settings.autoApproveAllBoxes !== false &&
        Boolean(dev.pairingCode) &&
        normalizePairingCode(body.pairingCode) === dev.pairingCode &&
        suppliedToken.length >= 16;
      if (!safeTimingEqual(suppliedToken, dev.deviceToken) && !enrollMatches && !pairingMatchesAutoApprove) {
        return {
          status: 401,
          json: { ok: false, error: 'INVALID_DEVICE_TOKEN', message: 'Sai khóa xác thực thiết bị (deviceToken).' }
        };
      }
      if ((enrollMatches || pairingMatchesAutoApprove) && suppliedToken.length >= 16) {
        dev.deviceToken = suppliedToken;
      }
    } else {
      dev.deviceToken = suppliedToken.length >= 16 ? suppliedToken : randomToken(24);
      dev.allowTokenRebind = false;
    }
    if (!Array.isArray(dev.pendingCommands)) {
      dev.pendingCommands = [];
    }
  }

  dev.deviceCategory = normalizeDeviceCategory(body.deviceCategory || (body.status && body.status.deviceCategory) || dev.deviceCategory, rawId);
  dev.lastSeenMs = now;
  dev.publicIp = clientIp || dev.publicIp || '';
  if (!dev.pairingCode) {
    dev.pairingCode = ensureUniquePairingCode(body.pairingCode, rawId);
  }

  if (typeof body.appliedRevision === 'number' && body.appliedRevision >= 0) {
    dev.appliedRevision = Math.min(body.appliedRevision, dev.desiredRevision || 0);
    if (dev.desiredConfig && dev.appliedRevision >= (dev.desiredRevision || 0)) {
      dev.desiredConfig.connectNowOnSync = false;
      // Khi Box đã nhận xong mật khẩu đẩy từ Web Tổng, xóa bản rõ khỏi desiredConfig để không ghi đè ngược mật khẩu đổi ở Localhost
      if (dev.desiredConfig.password) {
        dev.desiredConfig.password = '';
      }
    }
  }

  const rep = body.status && typeof body.status === 'object' ? body.status : null;
  if (rep) {
    const prevCachedUsers = dev.reportedStatus && dev.reportedStatus.cachedDeviceUsers ? dev.reportedStatus.cachedDeviceUsers : null;
    const isPaluzz = isPaluzzCategory(dev.deviceCategory);
    dev.reportedStatus = {
      deviceCategory: dev.deviceCategory,
      deviceName: String(rep.deviceName || dev.deviceName || defaultTitle),
      lanIp: String(rep.lanIp || ''),
      lanPort: rep.lanPort !== undefined ? Number(rep.lanPort) : (isPaluzz ? 8080 : 8686),
      webConsoleUrl: String(rep.webConsoleUrl || ''),
      supportsWebConsoleTunnel: Boolean(rep.supportsWebConsoleTunnel !== false),
      transport: String(rep.transport || 'LAN'),
      internetConnected: rep.internetConnected !== false,
      versionName: String(rep.versionName || '1.0'),
      currentScreen: String(rep.currentScreen || (isPaluzz ? 'ATTENDANCE_STOPPED' : 'WEBVIEW')),
      loginState: String(rep.loginState || 'IDLE'),
      loggedInUser: String(rep.loggedInUser || ''),
      currentUrl: String(rep.currentUrl || ''),
      zoomPercent: Number(rep.zoomPercent) || 100,
      usbScannersCount: Number(rep.usbScannersCount) || 0,
      offlinePendingCards: Number(rep.offlinePendingCards) || 0,
      uptimeSeconds: Number(rep.uptimeSeconds) || 0,
      username: String(rep.username || ''),
      hasPassword: Boolean(rep.hasPassword),
      targetUrl: String(rep.targetUrl || (isPaluzz ? 'https://paluzz.com' : 'https://dontrahs.com')),
      autoRouteAfterLogin: String(rep.autoRouteAfterLogin || ''),
      countdownSeconds: Number(rep.countdownSeconds) || 30,
      kioskWatchdogEnabled: rep.kioskWatchdogEnabled !== false,
      githubRepo: String(rep.githubRepo || (isPaluzz ? 'danhhoa20005/paluzz' : 'danhhoa20005/cardreader')),
      autoInstallUpdate: Boolean(rep.autoInstallUpdate),
      pinRequired: Boolean(rep.pinRequired),
      updateStatus: String(rep.updateStatus || 'IDLE'),
      updateLatestVersion: String(rep.updateLatestVersion || ''),
      updateAvailable: Boolean(rep.updateAvailable),
      updateProgress: Number(rep.updateProgress) || 0,
      updateMessage: String(rep.updateMessage || ''),
      // Trường dữ liệu Phân loại 2: TV Box Máy Chấm Công (paluzz)
      mode: String(rep.mode || 'PALUZZ'),
      modeLabel: String(rep.modeLabel || ''),
      appBrand: String(rep.appBrand || ''),
      appEditionLabel: String(rep.appEditionLabel || ''),
      apiDomain: String(rep.apiDomain || ''),
      deviceModel: String(rep.deviceModel || ''),
      schoolId: String(rep.schoolId || ''),
      orgName: String(rep.orgName || rep.schoolName || ''),
      schoolName: String(rep.orgName || rep.schoolName || ''),
      attendanceRunning: Boolean(rep.attendanceRunning),
      busyScanningOrConnecting: Boolean(rep.busyScanningOrConnecting),
      statusHint: String(rep.statusHint || ''),
      totalCheckInsToday: Number(rep.totalCheckInsToday) || 0,
      pendingCheckInCount: Number(rep.pendingCheckInCount || rep.offlinePendingCards) || 0,
      lastAutoPushText: String(rep.lastAutoPushText || ''),
      nextAutoPushText: String(rep.nextAutoPushText || ''),
      hasSavedHikAuth: Boolean(rep.hasSavedHikAuth),
      savedHikUser: String(rep.savedHikUser || 'admin'),
      fkTerminalsTotal: Number(rep.fkTerminalsTotal) || 0,
      fkTerminalsConnected: Number(rep.fkTerminalsConnected) || 0,
      fkTerminals: Array.isArray(rep.fkTerminals) ? rep.fkTerminals.slice(0, 64) : [],
      lastPushSummary: String(rep.lastPushSummary || ''),
      cachedDeviceUsers: (rep.cachedDeviceUsers && typeof rep.cachedDeviceUsers === 'object') ? rep.cachedDeviceUsers : prevCachedUsers,
      logs: Array.isArray(rep.logs) ? rep.logs.slice(0, 40) : []
    };

    // Đồng bộ 2 chiều Localhost (:8686 / :8080 / màn hình TV) ⇄ Web Tổng (:9090):
    // Hễ không còn cấu hình chờ chưa áp dụng từ Web Tổng (appliedRevision >= desiredRevision),
    // mọi thay đổi người dùng chỉnh trực tiếp qua Localhost trên Box đều được cập nhật ngược ngay lên Web Tổng!
    const hasPendingServerConfig = (dev.desiredRevision || 0) > (dev.appliedRevision || 0);
    if (!hasPendingServerConfig) {
      dev.deviceName = dev.reportedStatus.deviceName;
      const incomingGroupRaw =
        typeof rep.schoolGroup === 'string'
          ? rep.schoolGroup
          : (typeof body.schoolGroup === 'string' ? body.schoolGroup : undefined);
      if (incomingGroupRaw !== undefined) {
        const trimmedGrp = incomingGroupRaw.trim();
        if (trimmedGrp || (dev.desiredRevision || 0) > 0) {
          dev.schoolGroup = trimmedGrp;
        }
      }
      dev.desiredConfig = {
        ...dev.desiredConfig,
        deviceName: dev.reportedStatus.deviceName,
        username: dev.reportedStatus.username,
        appMode: isPaluzz ? dev.reportedStatus.mode : undefined,
        targetUrl: normalizeTargetDomainUrl(dev.reportedStatus.targetUrl),
        autoRouteAfterLogin: dev.reportedStatus.autoRouteAfterLogin,
        countdownSeconds: dev.reportedStatus.countdownSeconds,
        kioskWatchdogEnabled: dev.reportedStatus.kioskWatchdogEnabled,
        githubRepo: dev.reportedStatus.githubRepo,
        autoInstallUpdate: dev.reportedStatus.autoInstallUpdate
      };
    }
  }

  // Nhận kèm ảnh chụp màn hình base64 nếu thiết bị gửi gộp
  if (typeof body.screenshotBase64 === 'string' && body.screenshotBase64.length > 64) {
    try {
      const buf = Buffer.from(body.screenshotBase64, 'base64');
      if (buf.length > 0 && buf.length <= MAX_SCREENSHOT_BYTES) {
        storeDeviceScreenshot(rawId, buf);
      }
    } catch (_) {}
  }

  // Xử lý ACK kết quả lệnh nếu Box gửi kèm
  if (Array.isArray(body.commandAcks)) {
    for (const ack of body.commandAcks) {
      resolveCommandAck(ack);
    }
  }

  scheduleSaveDatabase();

  const responsePayload = {
    ok: true,
    deviceId: dev.deviceId,
    deviceToken: dev.deviceToken,
    pairingCode: dev.pairingCode,
    approved: dev.approved !== false,
    watchScreen: isScreenWatched(dev.deviceId, now),
    publicServerUrl: detectEffectivePublicUrl()
  };

  if (dev.approved !== false) {
    if ((dev.desiredRevision || 0) > (dev.appliedRevision || 0)) {
      responsePayload.desiredConfig = buildDesiredConfigPayloadForDevice(dev);
    }
    if (Array.isArray(dev.pendingCommands) && dev.pendingCommands.length > 0) {
      responsePayload.commands = dev.pendingCommands.splice(0, dev.pendingCommands.length);
      scheduleSaveDatabase();
    }
  }

  broadcastDeviceUpdateToAdmins(dev);
  return { status: 200, json: responsePayload, device: dev };
}

function storeDeviceScreenshot(deviceId, jpegBuffer) {
  const now = Date.now();
  screenshotCache.set(deviceId, { jpegBuffer, capturedAtMs: now });
  for (const adminWs of adminSockets) {
    adminWs.sendJson({
      type: 'screenshot_ready',
      deviceId,
      capturedAtMs: now
    });
  }
}

function resolveCommandAck(ack) {
  if (!ack || !ack.cmdId) return;
  const waiter = pendingCommandWaiters.get(ack.cmdId);
  if (waiter) {
    clearTimeout(waiter.timer);
    pendingCommandWaiters.delete(ack.cmdId);
    waiter.resolve({
      ok: ack.ok !== false,
      queued: false,
      message: String(ack.message || (ack.ok !== false ? 'Đã thực thi trên TV Box.' : 'Lệnh thất bại trên TV Box.'))
    });
  }
}

function dispatchCommandToDevice(dev, commandType, payload, options = {}) {
  const waitMs = Number(options.waitMs || 4500);
  const queueIfOffline = options.queueIfOffline !== false;
  const cmd = {
    cmdId: `cmd_${Date.now()}_${randomToken(4)}`,
    commandType,
    payload: payload || {},
    createdAtMs: Date.now()
  };

  const ws = deviceSockets.get(dev.deviceId);
  if (ws && !ws.closed) {
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        pendingCommandWaiters.delete(cmd.cmdId);
        resolve({
          ok: true,
          queued: false,
          message: `Đã đẩy lệnh trực tiếp xuống "${dev.deviceName || dev.deviceId}".`
        });
      }, waitMs);
      pendingCommandWaiters.set(cmd.cmdId, { resolve, timer });
      ws.sendJson({ type: 'command', command: cmd });
    });
  }

  if (!queueIfOffline) {
    return Promise.resolve({
      ok: false,
      queued: false,
      message: `TV Box "${dev.deviceName || dev.deviceId}" hiện đang mất kết nối Internet.`
    });
  }

  if (!Array.isArray(dev.pendingCommands)) {
    dev.pendingCommands = [];
  }
  const list = dev.pendingCommands;
  // Giữ tối đa 30 lệnh chờ bền vững trên đĩa mỗi Box (Server sập bật lại vẫn không mất lệnh chờ)
  const deduplicable = [
    'action:reload',
    'action:relogin',
    'action:connect_now',
    'chamcong:start_attendance',
    'chamcong:stop_attendance',
    'chamcong:scan_lan',
    'chamcong:reconnect_all'
  ];
  const sig = (commandType === 'action' || commandType === 'chamcong')
    ? `${commandType}:${(payload && payload.action) || ''}`
    : commandType;
  if (deduplicable.includes(sig)) {
    for (let i = list.length - 1; i >= 0; i--) {
      const itemSig = list[i].commandType === 'action' ? `action:${(list[i].payload && list[i].payload.action) || ''}` : list[i].commandType;
      if (itemSig === sig) list.splice(i, 1);
    }
  }
  list.push(cmd);
  while (list.length > 30) list.shift();
  scheduleSaveDatabase();
  broadcastDeviceUpdateToAdmins(dev);

  const onlineByPoll = isDeviceOnline(dev);
  return Promise.resolve({
    ok: true,
    queued: true,
    message: onlineByPoll
      ? `Đã gửi lệnh tới "${dev.deviceName || dev.deviceId}" (Box sẽ thực thi ở nhịp đồng bộ kế tiếp < 5s).`
      : `Box "${dev.deviceName || dev.deviceId}" đang tắt/mất mạng — Đã lưu lệnh vào hàng đợi, tự chạy ngay khi Box có mạng!`
  });
}

function pushDesiredConfigToDeviceNow(dev) {
  const ws = deviceSockets.get(dev.deviceId);
  if (ws && !ws.closed && dev.approved !== false) {
    ws.sendJson({
      type: 'desired_config',
      desiredConfig: buildDesiredConfigPayloadForDevice(dev)
    });
    return true;
  }
  return false;
}

function pushPublicUrlToConnectedDevices() {
  const publicUrl = detectEffectivePublicUrl();
  if (!publicUrl) return;
  for (const [deviceId, ws] of deviceSockets.entries()) {
    const dev = db.devices[deviceId];
    if (ws && !ws.closed && dev) {
      ws.sendJson({
        type: 'server_endpoint_update',
        publicServerUrl: publicUrl
      });
    }
  }
}

function buildAdminOverviewPayload() {
  const lanList = getLocalLanIpv4List();
  const lanUrls = lanList.map((item) => `http://${item.ip}:${activeBoundPort}`);
  const devicesArr = Object.values(db.devices)
    .map(sanitizeDeviceForAdmin)
    .sort((a, b) => {
      if (a.online !== b.online) return a.online ? -1 : 1;
      const g = a.schoolGroup.localeCompare(b.schoolGroup, 'vi');
      if (g !== 0) return g;
      return a.deviceName.localeCompare(b.deviceName, 'vi');
    });

  return {
    ok: true,
    serverVersion: SERVER_VERSION,
    serverTitle: db.settings.serverTitle,
    port: activeBoundPort,
    lanIps: lanList.map((i) => i.ip),
    lanUrls,
    publicServerUrl: db.settings.publicServerUrl || '',
    effectivePublicUrl: detectEffectivePublicUrl(),
    enrollmentKey: db.settings.enrollmentKey,
    autoApproveAllBoxes: db.settings.autoApproveAllBoxes !== false,
    hasCloudflareToken: Boolean(db.settings.cloudflareTunnelToken),
    mustChangeDefaultPassword: Boolean(db.admin.mustChangeDefaultPassword),
    watchdogActive: process.env.CR_WORKER === '1',
    uptimeSeconds: Math.floor(process.uptime()),
    autoStart: getAutoStartStatus(),
    serverOta: getServerOtaPublicSnapshot(),
    alerts: getSanitizedAlertsConfig(),
    fleetEvents: Array.isArray(db.fleetEvents) ? db.fleetEvents.slice(0, 60) : [],
    tunnel: {
      running: tunnelState.running,
      mode: tunnelState.mode,
      detectedUrl: tunnelState.detectedUrl,
      message: tunnelState.lastMessage
    },
    summary: (function () {
      const tvBoxes = devicesArr.filter((d) => !isPaluzzCategory(d.deviceCategory));
      const paluzzBoxes = devicesArr.filter((d) => isPaluzzCategory(d.deviceCategory));
      const groupMap = new Map();
      const tagSet = new Set();
      for (const d of devicesArr) {
        const gName = d.schoolGroup || 'Chưa đặt nhóm phân loại';
        if (!groupMap.has(gName)) {
          groupMap.set(gName, { name: gName, total: 0, online: 0, tvBoxTotal: 0, paluzzBoxTotal: 0 });
        }
        const gItem = groupMap.get(gName);
        gItem.total += 1;
        if (d.online) gItem.online += 1;
        if (isPaluzzCategory(d.deviceCategory)) gItem.paluzzBoxTotal += 1;
        else gItem.tvBoxTotal += 1;
        if (d.customTag) tagSet.add(d.customTag);
      }
      const groupsSummary = Array.from(groupMap.values()).sort((a, b) => {
        if (a.name === 'Chưa đặt nhóm phân loại') return 1;
        if (b.name === 'Chưa đặt nhóm phân loại') return -1;
        return a.name.localeCompare(b.name, 'vi');
      });
      return {
        totalDevices: devicesArr.length,
        onlineDevices: devicesArr.filter((d) => d.online).length,
        offlineDevices: devicesArr.filter((d) => !d.online).length,
        tvBoxTotal: tvBoxes.length,
        tvBoxOnline: tvBoxes.filter((d) => d.online).length,
        paluzzBoxTotal: paluzzBoxes.length,
        paluzzBoxOnline: paluzzBoxes.filter((d) => d.online).length,
        chamCongRunningCount: paluzzBoxes.filter((d) => d.online && d.attendanceRunning).length,
        totalCheckInsToday: paluzzBoxes.reduce((acc, d) => acc + (d.totalCheckInsToday || 0), 0),
        totalUsbScanners: tvBoxes.reduce((acc, d) => acc + (d.online ? d.usbScannersCount : 0), 0),
        totalFkTerminalsConnected: paluzzBoxes.reduce((acc, d) => acc + (d.online ? d.fkTerminalsConnected : 0), 0),
        totalFkTerminals: paluzzBoxes.reduce((acc, d) => acc + d.fkTerminalsTotal, 0),
        totalOfflinePendingCards: tvBoxes.reduce((acc, d) => acc + d.offlinePendingCards, 0) +
          paluzzBoxes.reduce((acc, d) => acc + (d.pendingCheckInCount || 0), 0),
        groupsSummary,
        customTags: Array.from(tagSet).sort((a, b) => a.localeCompare(b, 'vi'))
      };
    })(),
    devices: devicesArr
  };
}

function broadcastAdminOverview() {
  if (adminSockets.size === 0) return;
  const overview = buildAdminOverviewPayload();
  for (const ws of adminSockets) {
    ws.sendJson({ type: 'overview', data: overview });
  }
}

function broadcastDeviceUpdateToAdmins(dev) {
  if (!dev) return;
  if (adminSockets.size > 0) {
    const sanitized = sanitizeDeviceForAdmin(dev);
    for (const ws of adminSockets) {
      ws.sendJson({ type: 'device_updated', device: sanitized });
    }
  }
  pushLiveUpdateToRemoteConsoleSockets(dev.deviceId);
}

const remoteConsoleWsClients = new Map(); // deviceId -> Set<RawWebSocketConnection>

async function sendProxyBinaryToDevice(deviceId, method, subPath, queryStr, bodyBuf, extraHeaders) {
  const ws = deviceSockets.get(deviceId);
  if (!ws || ws.closed) return null;
  const reqId = `prx_${Date.now()}_${randomToken(5)}`;
  const safeBuf = Buffer.isBuffer(bodyBuf) ? bodyBuf : Buffer.alloc(0);
  const mergedHeaders = { ...(extraHeaders && typeof extraHeaders === 'object' ? extraHeaders : {}) };
  if (safeBuf.length > 0 && !mergedHeaders['content-type']) {
    mergedHeaders['content-type'] = 'application/json; charset=utf-8';
  }
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      pendingWebProxyWaiters.delete(reqId);
      resolve(null);
    }, 12000);
    pendingWebProxyWaiters.set(reqId, { resolve, timer });
    ws.sendJson({
      type: 'web_proxy_req',
      reqId,
      method,
      path: subPath,
      query: queryStr || '',
      headers: mergedHeaders,
      bodyBase64: safeBuf.length > 0 ? safeBuf.toString('base64') : ''
    });
  });
}

async function sendProxyJsonToDevice(deviceId, method, subPath, queryStr, bodyObj, extraHeaders) {
  const bodyBuf = bodyObj ? Buffer.from(JSON.stringify(bodyObj), 'utf8') : Buffer.alloc(0);
  const reply = await sendProxyBinaryToDevice(deviceId, method, subPath, queryStr, bodyBuf, extraHeaders);
  if (!reply) return null;
  let parsed = null;
  try {
    parsed = JSON.parse(reply.bodyBuf.toString('utf8'));
  } catch (_) {}
  return { statusCode: Number(reply.statusCode) || 200, json: parsed };
}

async function pushLiveUpdateToRemoteConsoleSockets(deviceId) {
  const clients = remoteConsoleWsClients.get(deviceId);
  if (!clients || clients.size === 0) return;
  const dev = db.devices[deviceId];
  if (!dev) return;
  const isPaluzz = isPaluzzCategory(dev.deviceCategory);
  const stRes = await sendProxyJsonToDevice(deviceId, 'GET', '/api/status', '', null);
  if (!stRes || !stRes.json) return;
  if (isPaluzz) {
    for (const cws of clients) {
      if (!cws.closed) cws.sendJson({ type: 'status', data: stRes.json });
    }
  } else {
    const prRes = await sendProxyJsonToDevice(deviceId, 'GET', '/api/peers', '', null);
    for (const cws of clients) {
      if (!cws.closed) {
        cws.sendJson({
          type: 'live_push',
          status: stRes.json,
          peers: (prRes && prRes.json) ? prRes.json : undefined
        });
      }
    }
  }
}

// ============================================================================
// 6. PHÁT SÓNG UDP LAN BEACON (CẮM BOX CÙNG MẠNG LAN TỰ NHẬN SERVER 0 THAO TÁC)
// ============================================================================

let udpBeaconSocket = null;
let activeBoundPort = DEFAULT_PORT;

function startUdpLanBeacon() {
  try {
    const sock = dgram.createSocket({ type: 'udp4', reuseAddr: true });
    sock.on('error', () => {});
    sock.on('message', (msg, rinfo) => {
      try {
        const parsed = JSON.parse(msg.toString('utf8'));
        if (parsed && parsed.type === 'DISCOVER_CENTRAL_SERVER') {
          const reply = buildBeaconPayloadForPeer(rinfo.address);
          const buf = Buffer.from(JSON.stringify(reply), 'utf8');
          sock.send(buf, rinfo.port, rinfo.address, () => {});
        }
      } catch (_) {}
    });

    sock.bind(UDP_BEACON_PORT, () => {
      try {
        sock.setBroadcast(true);
        sock.setMulticastTTL(16);
        sock.addMembership(UDP_MULTICAST_GROUP);
      } catch (_) {}
    });

    udpBeaconSocket = sock;
    setInterval(() => {
      broadcastLanBeaconPackets();
    }, 5000).unref();
    // Phát sóng burst ngay khi Server vừa bật lại sau khi sập để mọi TV Box trong LAN tự kết nối về tức thì (< 0.5s)
    setTimeout(broadcastLanBeaconPackets, 250).unref();
    setTimeout(broadcastLanBeaconPackets, 1500).unref();
    setTimeout(broadcastLanBeaconPackets, 3500).unref();
  } catch (_) {}
}

function buildBeaconPayloadForPeer(peerIp) {
  const lanList = getLocalLanIpv4List();
  let best = lanList[0];
  if (peerIp && lanList.length > 1) {
    const prefix = peerIp.split('.').slice(0, 3).join('.');
    const matched = lanList.find((item) => item.ip.startsWith(prefix + '.'));
    if (matched) best = matched;
  }
  const lanUrl = best ? `http://${best.ip}:${activeBoundPort}` : '';
  return {
    type: 'CARDREADER_CENTRAL_SERVER_BEACON',
    version: SERVER_VERSION,
    port: activeBoundPort,
    lanServerUrl: lanUrl,
    publicServerUrl: detectEffectivePublicUrl(),
    enrollmentKey: db.settings.autoApproveAllBoxes !== false ? db.settings.enrollmentKey : ''
  };
}

function broadcastLanBeaconPackets() {
  if (!udpBeaconSocket) return;
  const lanList = getLocalLanIpv4List();
  for (const iface of lanList) {
    const payload = Buffer.from(JSON.stringify({
      type: 'CARDREADER_CENTRAL_SERVER_BEACON',
      version: SERVER_VERSION,
      port: activeBoundPort,
      lanServerUrl: `http://${iface.ip}:${activeBoundPort}`,
      publicServerUrl: detectEffectivePublicUrl(),
      enrollmentKey: db.settings.autoApproveAllBoxes !== false ? db.settings.enrollmentKey : ''
    }), 'utf8');
    try {
      udpBeaconSocket.send(payload, UDP_BEACON_PORT, UDP_MULTICAST_GROUP, () => {});
    } catch (_) {}
    try {
      const bcast = computeBroadcastAddress(iface.ip, iface.netmask);
      udpBeaconSocket.send(payload, UDP_BEACON_PORT, bcast, () => {});
    } catch (_) {}
  }
}

// ============================================================================
// 7. XỬ LÝ HTTP REST API & WEBSOCKET HANDLERS
// ============================================================================

function getClientIp(req) {
  const cfIp = req.headers['cf-connecting-ip'];
  if (cfIp) return String(cfIp).trim();
  const xff = req.headers['x-forwarded-for'];
  if (xff) return String(xff).split(',')[0].trim();
  return String(req.socket.remoteAddress || '').replace(/^::ffff:/, '');
}

function sendJson(res, statusCode, obj, extraHeaders = {}) {
  const body = Buffer.from(JSON.stringify(obj), 'utf8');
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': body.length,
    'Cache-Control': 'no-store',
    ...extraHeaders
  });
  res.end(body);
}

function readRawBody(req, maxBytes = MAX_BODY_BYTES) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(new Error('PAYLOAD_TOO_LARGE'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

async function readJsonBody(req, res) {
  try {
    const buf = await readRawBody(req);
    if (buf.length === 0) return {};
    return JSON.parse(buf.toString('utf8'));
  } catch (err) {
    const code = err.message === 'PAYLOAD_TOO_LARGE' ? 413 : 400;
    sendJson(res, code, { ok: false, error: 'INVALID_BODY', message: 'Dữ liệu JSON gửi lên không hợp lệ.' });
    return null;
  }
}

function applyDesiredConfigModification(dev, body) {
  const desired = dev.desiredConfig || {};

  if (typeof body.schoolGroup === 'string') {
    dev.schoolGroup = body.schoolGroup.trim();
  }
  if (typeof body.customTag === 'string') {
    dev.customTag = body.customTag.trim().slice(0, 60);
  }
  if (typeof body.notes === 'string') {
    dev.notes = body.notes.trim();
  }
  if (typeof body.deviceName === 'string' && body.deviceName.trim()) {
    dev.deviceName = body.deviceName.trim();
    desired.deviceName = dev.deviceName;
  }
  if (typeof body.appMode === 'string' && body.appMode.trim()) {
    const m = body.appMode.trim().toUpperCase();
    if (m === 'PALUZZ' || m === 'DIEMDANH' || m === 'DONTRA') {
      desired.appMode = m;
    }
  }
  if (typeof body.targetUrl === 'string' && body.targetUrl.trim()) {
    desired.targetUrl = normalizeTargetDomainUrl(body.targetUrl);
  }
  if (typeof body.autoRouteAfterLogin === 'string') {
    const effTarget = desired.targetUrl || 'https://dontrahs.com';
    desired.autoRouteAfterLogin = normalizeRouteForDomain(effTarget, body.autoRouteAfterLogin.trim());
  }
  if (typeof body.username === 'string') {
    desired.username = body.username.trim();
  }
  if (typeof body.password === 'string') {
    if (body.password.length > 0) {
      desired.password = body.password;
    } else if (!body.keepExistingPassword) {
      desired.password = '';
    }
  }
  if (body.countdownSeconds !== undefined) {
    desired.countdownSeconds = Math.max(3, Math.min(300, Number(body.countdownSeconds) || 30));
  }
  if (typeof body.kioskWatchdogEnabled === 'boolean') {
    desired.kioskWatchdogEnabled = body.kioskWatchdogEnabled;
  }
  if (typeof body.githubRepo === 'string' && body.githubRepo.trim()) {
    desired.githubRepo = body.githubRepo.trim();
  }
  if (typeof body.autoInstallUpdate === 'boolean') {
    desired.autoInstallUpdate = body.autoInstallUpdate;
  }
  if (typeof body.newPin === 'string') {
    desired.adminPin = body.newPin.trim();
  }
  if (body.connectNow !== undefined) {
    desired.connectNowOnSync = Boolean(body.connectNow);
  }

  dev.desiredConfig = desired;
  dev.desiredRevision = (dev.desiredRevision || 0) + 1;
}

async function handleHttpRequest(req, res) {
  const parsedUrl = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const pathname = parsedUrl.pathname.replace(/\/+$/, '') || '/';
  const method = req.method.toUpperCase();
  const clientIp = getClientIp(req);

  // 1. Giao diện Web Quản Trị Trung Tâm & Health Check
  if (method === 'GET' && (pathname === '/' || pathname === '/admin')) {
    const htmlBuf = Buffer.from(ADMIN_PORTAL_HTML, 'utf8');
    res.writeHead(200, {
      'Content-Type': 'text/html; charset=utf-8',
      'Content-Length': htmlBuf.length,
      'Cache-Control': 'no-store'
    });
    res.end(htmlBuf);
    return;
  }

  if (method === 'GET' && pathname === '/api/health') {
    sendJson(res, 200, {
      ok: true,
      app: 'CardReaderCentralServer',
      version: SERVER_VERSION,
      port: activeBoundPort
    });
    return;
  }

  // 2. API Xác thực Quản Trị Viên
  if (method === 'POST' && pathname === '/api/auth/login') {
    const rl = loginRateLimit.get(clientIp) || { count: 0, resetAtMs: Date.now() + 5 * 60000 };
    if (Date.now() > rl.resetAtMs) {
      rl.count = 0;
      rl.resetAtMs = Date.now() + 5 * 60000;
    }
    if (rl.count >= 12) {
      sendJson(res, 429, { ok: false, message: 'Thử sai quá nhiều lần. Vui lòng đợi 5 phút.' });
      return;
    }

    const body = await readJsonBody(req, res);
    if (!body) return;
    const user = String(body.username || '').trim();
    const pass = String(body.password || '');

    if (user.toLowerCase() === db.admin.username.toLowerCase() && verifyPasswordScrypt(pass, db.admin.passwordHash)) {
      loginRateLimit.delete(clientIp);
      const sessionToken = randomToken(32);
      adminSessions.set(sessionToken, {
        username: db.admin.username,
        expiresAtMs: Date.now() + SESSION_TTL_MS
      });
      syncPersistedSessionsToDb();
      scheduleSaveDatabase();
      const cookie = `cr_central_session=${encodeURIComponent(sessionToken)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${Math.floor(SESSION_TTL_MS / 1000)}`;
      sendJson(
        res,
        200,
        {
          ok: true,
          token: sessionToken,
          username: db.admin.username,
          mustChangeDefaultPassword: Boolean(db.admin.mustChangeDefaultPassword)
        },
        { 'Set-Cookie': cookie }
      );
    } else {
      rl.count += 1;
      loginRateLimit.set(clientIp, rl);
      sendJson(res, 401, { ok: false, message: 'Sai tài khoản hoặc mật khẩu Quản trị viên.' });
    }
    return;
  }

  if (method === 'POST' && pathname === '/api/auth/logout') {
    const sess = extractAdminSession(req);
    if (sess) {
      adminSessions.delete(sess.token);
      syncPersistedSessionsToDb();
      scheduleSaveDatabase();
    }
    sendJson(
      res,
      200,
      { ok: true },
      { 'Set-Cookie': 'cr_central_session=; Path=/; HttpOnly; Max-Age=0' }
    );
    return;
  }

  if (method === 'GET' && pathname === '/api/auth/me') {
    const sess = extractAdminSession(req);
    if (!sess) {
      sendJson(res, 401, { ok: false, authenticated: false });
      return;
    }
    sendJson(res, 200, {
      ok: true,
      authenticated: true,
      username: sess.username,
      mustChangeDefaultPassword: Boolean(db.admin.mustChangeDefaultPassword)
    });
    return;
  }

  // 3. API Dành Cho TV Box (Client ở các trường gửi lên)
  if (method === 'POST' && pathname === '/api/device/sync') {
    const body = await readJsonBody(req, res);
    if (!body) return;
    const outcome = ingestDeviceSyncPayload(body, clientIp);
    sendJson(res, outcome.status, outcome.json);
    return;
  }

  if (method === 'POST' && pathname === '/api/device/screenshot') {
    const deviceId = String(req.headers['x-device-id'] || parsedUrl.searchParams.get('deviceId') || '').trim();
    const deviceToken = String(req.headers['x-device-token'] || '').trim();
    const dev = db.devices[deviceId];
    if (!dev || !safeTimingEqual(deviceToken, dev.deviceToken)) {
      sendJson(res, 401, { ok: false, message: 'Unauthorized device' });
      return;
    }
    try {
      const buf = await readRawBody(req, MAX_SCREENSHOT_BYTES);
      if (buf.length > 0) {
        dev.lastSeenMs = Date.now();
        storeDeviceScreenshot(deviceId, buf);
      }
      sendJson(res, 200, { ok: true, watchScreen: isScreenWatched(deviceId) });
    } catch (_) {
      sendJson(res, 413, { ok: false, message: 'Ảnh vượt kích thước tối đa' });
    }
    return;
  }

  if (method === 'POST' && pathname === '/api/device/ack') {
    const body = await readJsonBody(req, res);
    if (!body) return;
    const dev = db.devices[String(body.deviceId || '')];
    if (!dev || !safeTimingEqual(body.deviceToken, dev.deviceToken)) {
      sendJson(res, 401, { ok: false });
      return;
    }
    resolveCommandAck(body);
    sendJson(res, 200, { ok: true });
    return;
  }

  // 4. Toàn bộ API Quản Trị (/api/admin/* & /api/auth/change-password) — BẮT BUỘC XÁC THỰC ADMIN
  if (pathname.startsWith('/api/admin') || pathname === '/api/auth/change-password') {
    const adminSess = extractAdminSession(req);
    if (!adminSess) {
      sendJson(res, 401, { ok: false, error: 'AUTH_REQUIRED', message: 'Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.' });
      return;
    }

    if (method === 'POST' && pathname === '/api/auth/change-password') {
      const body = await readJsonBody(req, res);
      if (!body) return;
      const currentPassword = String(body.currentPassword || '');
      const newPassword = String(body.newPassword || '');
      const newUsername = String(body.newUsername || db.admin.username).trim();
      if (!verifyPasswordScrypt(currentPassword, db.admin.passwordHash)) {
        sendJson(res, 400, { ok: false, message: 'Mật khẩu hiện tại không đúng.' });
        return;
      }
      if (newPassword.length < 6) {
        sendJson(res, 400, { ok: false, message: 'Mật khẩu mới phải có ít nhất 6 ký tự.' });
        return;
      }
      db.admin.username = newUsername || db.admin.username;
      db.admin.passwordHash = hashPasswordScrypt(newPassword);
      db.admin.mustChangeDefaultPassword = false;
      db.admin.updatedAtMs = Date.now();
      saveDatabaseNow();
      sendJson(res, 200, { ok: true, message: 'Đã cập nhật mật khẩu Quản trị viên thành công.' });
      return;
    }

    if (method === 'GET' && pathname === '/api/admin/overview') {
      sendJson(res, 200, buildAdminOverviewPayload());
      return;
    }

    if (method === 'GET' && pathname === '/api/admin/backup/export') {
      const stamp = new Date().toISOString().slice(0, 10).replace(/-/g, '');
      const snapshot = {
        app: 'CardReaderCentralServer',
        backupVersion: 1,
        serverVersion: SERVER_VERSION,
        exportedAtMs: Date.now(),
        settings: db.settings,
        fleetEvents: Array.isArray(db.fleetEvents) ? db.fleetEvents.slice(0, 120) : [],
        devices: db.devices
      };
      const buf = Buffer.from(JSON.stringify(snapshot, null, 2), 'utf8');
      res.writeHead(200, {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Length': buf.length,
        'Cache-Control': 'no-store',
        'Content-Disposition': `attachment; filename="chamcongbox_webtong_backup_${stamp}.json"`
      });
      res.end(buf);
      return;
    }

    if (method === 'POST' && pathname === '/api/admin/backup/import') {
      const body = await readJsonBody(req, res);
      if (!body) return;
      const incoming = (body.backup && typeof body.backup === 'object') ? body.backup : body;
      const incomingDevs = (incoming.devices && typeof incoming.devices === 'object') ? incoming.devices : null;
      const incomingSettings = (incoming.settings && typeof incoming.settings === 'object') ? incoming.settings : null;
      if (!incomingDevs && !incomingSettings) {
        sendJson(res, 400, { ok: false, message: 'Tệp sao lưu Web Tổng không hợp lệ (thiếu danh sách devices/settings).' });
        return;
      }
      try {
        if (fs.existsSync(DB_FILE)) {
          fs.copyFileSync(DB_FILE, `${DB_FILE}.pre-restore.bak`);
        }
      } catch (_) {}

      const mode = String(body.mode || 'merge').toLowerCase();
      let importedCount = 0;
      if (incomingSettings && body.restoreSettings !== false) {
        db.settings = {
          ...db.settings,
          ...incomingSettings,
          alerts: {
            ...(db.settings.alerts || {}),
            ...((incomingSettings && incomingSettings.alerts) || {})
          }
        };
      }
      if (incomingDevs) {
        if (mode === 'replace') {
          db.devices = {};
        }
        for (const [rawId, rawDev] of Object.entries(incomingDevs)) {
          const cleanId = String(rawId || '').trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 48);
          if (!cleanId || cleanId.length < 4 || !rawDev || typeof rawDev !== 'object') continue;
          const existing = db.devices[cleanId];
          if (!existing || mode === 'replace') {
            db.devices[cleanId] = {
              ...rawDev,
              deviceId: cleanId,
              pendingCommands: Array.isArray(rawDev.pendingCommands) ? rawDev.pendingCommands.slice(0, 30) : []
            };
          } else {
            db.devices[cleanId] = {
              ...existing,
              schoolGroup: rawDev.schoolGroup || existing.schoolGroup || '',
              customTag: rawDev.customTag || existing.customTag || '',
              notes: rawDev.notes || existing.notes || '',
              deviceName: rawDev.deviceName || existing.deviceName,
              desiredConfig: {
                ...(rawDev.desiredConfig || {}),
                ...(existing.desiredConfig || {})
              }
            };
          }
          importedCount++;
        }
      }
      saveDatabaseNow();
      broadcastAdminOverview();
      sendJson(res, 200, {
        ok: true,
        importedCount,
        message: `Đã khôi phục thành công ${importedCount} thiết bị vào Web Tổng (đã tự tạo bản an toàn .pre-restore.bak).`,
        overview: buildAdminOverviewPayload()
      });
      return;
    }

    if (method === 'GET' && pathname === '/api/admin/devices/export-csv') {
      const stamp = new Date().toISOString().slice(0, 10).replace(/-/g, '');
      const list = buildAdminOverviewPayload().devices || [];
      const csvEsc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
      const lines = [
        '\uFEFFSTT,Phan_Loai,Ten_Thiet_Bi,Nhom_Truong_Co_Quan,Nhan_Vi_Tri,Trang_Thai,IP_LAN,Cong_LAN,IP_WAN,Ma_Ghep_Noi,Tai_Khoan,He_Thong_Che_Do,Phien_Ban,Phan_Cung_Ket_Noi,Cho_Dong_Bo,Ghi_Chu'
      ];
      list.forEach((d, idx) => {
        const isPz = isPaluzzCategory(d.deviceCategory);
        const catLbl = isPz ? 'paluzz (May Cham Cong)' : 'cardreader (Quet The USB)';
        const sysLbl = isPz ? (d.modeLabel || d.mode || 'PALUZZ') : ((d.config && d.config.targetUrl) || '');
        const hwLbl = isPz ? `${d.fkTerminalsConnected || 0}/${d.fkTerminalsTotal || 0} may cham` : `${d.usbScannersCount || 0} dau doc USB`;
        const pend = isPz ? (d.pendingCheckInCount || 0) : (d.offlinePendingCards || 0);
        lines.push([
          idx + 1,
          csvEsc(catLbl),
          csvEsc(d.deviceName),
          csvEsc(d.schoolGroup),
          csvEsc(d.customTag),
          csvEsc(d.online ? 'Truc tuyen' : 'Ngoai tuyen'),
          csvEsc(d.lanIp),
          d.lanPort || (isPz ? 8080 : 8686),
          csvEsc(d.publicIp),
          csvEsc(d.pairingCode),
          csvEsc((d.config && d.config.username) || d.loggedInUser || ''),
          csvEsc(sysLbl),
          csvEsc(d.versionName),
          csvEsc(hwLbl),
          pend,
          csvEsc(d.notes)
        ].join(','));
      });
      const csvBuf = Buffer.from(lines.join('\r\n') + '\r\n', 'utf8');
      res.writeHead(200, {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Length': csvBuf.length,
        'Cache-Control': 'no-store',
        'Content-Disposition': `attachment; filename="danh_sach_tvbox_${stamp}.csv"`
      });
      res.end(csvBuf);
      return;
    }

    if (method === 'POST' && pathname === '/api/admin/pair') {
      const body = await readJsonBody(req, res);
      if (!body) return;
      const code = normalizePairingCode(body.pairingCode);
      if (!code) {
        sendJson(res, 400, { ok: false, message: 'Vui lòng nhập đúng Mã ghép nối 6 chữ số hiển thị trên TV Box (VD: 482-915).' });
        return;
      }
      const matched = Object.values(db.devices).find((d) => d.pairingCode === code);
      if (!matched) {
        sendJson(res, 404, {
          ok: false,
          message: `Chưa tìm thấy TV Box mang mã ${code}. Hãy kiểm tra TV Box đã có mạng và nhập đúng địa chỉ Server này chưa.`
        });
      } else {
        matched.approved = true;
        applyDesiredConfigModification(matched, body);
        scheduleSaveDatabase();
        pushDesiredConfigToDeviceNow(matched);
        broadcastAdminOverview();
        sendJson(res, 200, {
          ok: true,
          message: `Đã ghép nối và lưu cấu hình cho "${matched.deviceName}"!`,
          device: sanitizeDeviceForAdmin(matched)
        });
      }
      return;
    }

    if (method === 'POST' && pathname === '/api/admin/server-settings') {
      const body = await readJsonBody(req, res);
      if (!body) return;
      if (typeof body.serverTitle === 'string' && body.serverTitle.trim()) {
        db.settings.serverTitle = body.serverTitle.trim();
      }
      if (typeof body.publicServerUrl === 'string') {
        db.settings.publicServerUrl = normalizeServerUrl(body.publicServerUrl);
      }
      if (typeof body.autoApproveAllBoxes === 'boolean') {
        db.settings.autoApproveAllBoxes = body.autoApproveAllBoxes;
      }
      if (typeof body.cloudflareTunnelToken === 'string' && body.cloudflareTunnelToken.trim()) {
        db.settings.cloudflareTunnelToken = body.cloudflareTunnelToken.trim();
      }
      if (body.clearCloudflareToken === true) {
        db.settings.cloudflareTunnelToken = '';
      }
      if (body.regenerateEnrollmentKey === true) {
        db.settings.enrollmentKey = randomToken(10);
      }
      saveDatabaseNow();
      pushPublicUrlToConnectedDevices();
      broadcastAdminOverview();
      sendJson(res, 200, {
        ok: true,
        message: 'Đã lưu cấu hình Server Trung Tâm và đồng bộ xuống các TV Box đang trực tuyến.',
        overview: buildAdminOverviewPayload()
      });
      return;
    }

    if (method === 'POST' && pathname === '/api/admin/tunnel') {
      const body = await readJsonBody(req, res);
      if (!body) return;
      const act = String(body.action || '').toLowerCase();
      if (act === 'stop') {
        db.settings.autoStartTunnel = false;
        saveDatabaseNow();
        stopCloudflareTunnel();
        sendJson(res, 200, { ok: true, message: 'Đã tắt Cloudflare Tunnel.' });
        return;
      }
      if (typeof body.token === 'string' && body.token.trim()) {
        db.settings.cloudflareTunnelToken = body.token.trim();
      }
      const mode = act === 'quick' ? 'QUICK' : 'TOKEN';
      db.settings.autoStartTunnel = true;
      db.settings.tunnelMode = mode;
      saveDatabaseNow();
      const result = startCloudflareTunnel(mode);
      sendJson(res, result.ok ? 200 : 400, result);
      return;
    }

    if (method === 'POST' && pathname === '/api/admin/autostart') {
      const body = await readJsonBody(req, res);
      if (!body) return;
      const act = String(body.action || '').toLowerCase();
      const outcome = act === 'uninstall' ? uninstallOsAutoStart() : installOsAutoStart();
      broadcastAdminOverview();
      sendJson(res, outcome.ok ? 200 : 400, outcome);
      return;
    }

    if (method === 'POST' && pathname === '/api/admin/server-ota') {
      const body = await readJsonBody(req, res);
      if (!body) return;
      const act = String(body.action || 'check').toLowerCase();
      if (act === 'settings') {
        if (typeof body.autoUpdateServerFromGithub === 'boolean') {
          db.settings.autoUpdateServerFromGithub = body.autoUpdateServerFromGithub;
        }
        if (typeof body.serverGithubRepo === 'string' && body.serverGithubRepo.trim()) {
          db.settings.serverGithubRepo = sanitizeGithubRepoSlug(body.serverGithubRepo);
        }
        if (typeof body.serverGithubBranch === 'string' && body.serverGithubBranch.trim()) {
          db.settings.serverGithubBranch = body.serverGithubBranch.trim().replace(/[^A-Za-z0-9_./-]/g, '') || 'server';
        }
        saveDatabaseNow();
        broadcastAdminOverview();
        sendJson(res, 200, {
          ok: true,
          message: db.settings.autoUpdateServerFromGithub !== false
            ? 'Đã bật Tự động cập nhật Web Tổng khi GitHub nhánh server có bản mới!'
            : 'Đã lưu cấu hình nguồn GitHub của Web Tổng.',
          serverOta: getServerOtaPublicSnapshot()
        });
        return;
      }
      if (act === 'sync_all_three') {
        // Kích hoạt đồng thời kiểm tra/cập nhật cho cả 3 thành phần: Server Trung Tâm + Toàn bộ Box cardreader + Toàn bộ Box paluzz
        const devs = Object.values(db.devices);
        let liveBoxes = 0;
        let queuedBoxes = 0;
        await Promise.all(
          devs.map(async (dev) => {
            applyDesiredConfigModification(dev, { autoInstallUpdate: true, keepExistingPassword: true, connectNow: false });
            pushDesiredConfigToDeviceNow(dev);
            const r = await dispatchCommandToDevice(
              dev,
              'update_check',
              { autoInstall: true, safeBackground: true },
              { waitMs: 2200, queueIfOffline: true }
            );
            if (r.queued) queuedBoxes++;
            else if (r.ok) liveBoxes++;
          })
        );
        saveDatabaseNow();
        const srvOutcome = await checkAndApplyServerGithubUpdate({ autoApply: true, manual: true });
        broadcastAdminOverview();
        sendJson(res, 200, {
          ok: true,
          message: `Đã bật Tự động OTA & kiểm tra GitHub cho cả 3: Web Tổng (${srvOutcome.message}) + ${devs.length} TV Box (${liveBoxes} máy kiểm tra ngay, ${queuedBoxes} máy chờ mạng).`,
          serverOta: getServerOtaPublicSnapshot()
        });
        return;
      }
      if (act === 'install') {
        const outcome = await checkAndApplyServerGithubUpdate({ autoApply: true, manual: true, forceReinstall: Boolean(body.force) });
        sendJson(res, outcome.ok ? 200 : 400, { ...outcome, serverOta: getServerOtaPublicSnapshot() });
        return;
      }
      const outcome = await checkAndApplyServerGithubUpdate({ autoApply: Boolean(body.autoApply), manual: true });
      sendJson(res, outcome.ok ? 200 : 400, { ...outcome, serverOta: getServerOtaPublicSnapshot() });
      return;
    }

    if (method === 'POST' && pathname === '/api/admin/alerts') {
      const body = await readJsonBody(req, res);
      if (!body) return;
      const curAlerts = db.settings.alerts || {};
      const act = String(body.action || 'save').toLowerCase();
      if (typeof body.enabled === 'boolean') curAlerts.enabled = body.enabled;
      if (typeof body.telegramBotToken === 'string') {
        const tok = body.telegramBotToken.trim();
        if (tok.length > 0) curAlerts.telegramBotToken = tok;
        else if (body.clearTelegramToken === true) curAlerts.telegramBotToken = '';
      }
      if (typeof body.telegramChatId === 'string') curAlerts.telegramChatId = body.telegramChatId.trim();
      if (typeof body.webhookUrl === 'string') curAlerts.webhookUrl = body.webhookUrl.trim();
      if (body.offlineThresholdMin !== undefined) {
        curAlerts.offlineThresholdMin = Math.max(1, Math.min(240, Number(body.offlineThresholdMin) || 5));
      }
      if (body.pendingCardsThreshold !== undefined) {
        curAlerts.pendingCardsThreshold = Math.max(5, Math.min(2000, Number(body.pendingCardsThreshold) || 30));
      }
      if (typeof body.notifyOnRecovery === 'boolean') {
        curAlerts.notifyOnRecovery = body.notifyOnRecovery;
      }
      db.settings.alerts = curAlerts;
      saveDatabaseNow();
      broadcastAdminOverview();

      if (act === 'test') {
        const testRes = await dispatchExternalAlertNotification({
          level: 'INFO',
          title: 'Kiểm tra Cảnh báo Web Tổng chamcongBox',
          detail: `Kết nối cảnh báo từ "${db.settings.serverTitle}" (v${SERVER_VERSION}) đang hoạt động tốt! Tổng quản lý: ${Object.keys(db.devices).length} TV Box.`,
          forceSendEvenIfDisabled: true
        });
        appendFleetEvent(
          testRes.ok ? 'INFO' : 'WARN',
          'Gửi thử tin nhắn cảnh báo Telegram / Webhook',
          testRes.message
        );
        broadcastAdminOverview();
        sendJson(res, testRes.ok ? 200 : 400, {
          ok: testRes.ok,
          message: testRes.message,
          alerts: getSanitizedAlertsConfig()
        });
        return;
      }

      sendJson(res, 200, {
        ok: true,
        message: curAlerts.enabled
          ? 'Đã bật & lưu cấu hình Cảnh báo sự cố toàn hệ thống (Telegram / Webhook)!'
          : 'Đã lưu cấu hình Cảnh báo sự cố.',
        alerts: getSanitizedAlertsConfig()
      });
      return;
    }

    if (method === 'POST' && pathname === '/api/admin/events/clear') {
      db.fleetEvents = [];
      scheduleSaveDatabase();
      broadcastAdminOverview();
      sendJson(res, 200, { ok: true, message: 'Đã xóa nhật ký sự kiện toàn hệ thống.' });
      return;
    }

    if (method === 'POST' && pathname === '/api/admin/batch') {
      const body = await readJsonBody(req, res);
      if (!body) return;
      const targetIds = Array.isArray(body.targets) ? body.targets.map((s) => String(s).trim()).filter(Boolean) : [];
      const schoolFilter = String(body.schoolGroup || '').trim();
      const categoryFilter = String(body.categoryFilter || 'ALL').trim().toUpperCase();
      let targetDevices = [];

      const op = String(body.operation || 'command'); // 'config' | 'command' | 'classify'
      if (targetIds.includes('ALL')) {
        targetDevices = Object.values(db.devices);
      } else if (targetIds.length > 0) {
        targetDevices = targetIds.map((id) => db.devices[id]).filter(Boolean);
      } else if (schoolFilter && op !== 'classify') {
        targetDevices = Object.values(db.devices).filter((d) => resolveEffectiveGroup(d) === schoolFilter || (d.schoolGroup || '') === schoolFilter);
      }

      if (categoryFilter === 'TV_BOX' || categoryFilter === 'PALUZZ_BOX') {
        const wantedCat = categoryFilter === 'TV_BOX' ? 'TV_BOX' : 'PALUZZ_BOX';
        targetDevices = targetDevices.filter(
          (d) => normalizeDeviceCategory(d.deviceCategory || (d.reportedStatus && d.reportedStatus.deviceCategory), d.deviceId) === wantedCat
        );
      }

      if (targetDevices.length === 0) {
        sendJson(res, 400, { ok: false, message: 'Chưa có thiết bị nào được tích chọn hoặc khớp phân loại.' });
        return;
      }

      let pushedLive = 0;
      let queuedOffline = 0;

      if (op === 'classify') {
        const clsSrc = (body.payload && typeof body.payload === 'object') ? { ...body.payload, ...body } : body;
        const nextGroup = typeof clsSrc.schoolGroup === 'string' ? clsSrc.schoolGroup.trim() : undefined;
        const nextTag = typeof clsSrc.customTag === 'string' ? clsSrc.customTag.trim().slice(0, 60) : undefined;
        for (const dev of targetDevices) {
          const mod = { connectNow: false, keepExistingPassword: true };
          if (nextGroup !== undefined) mod.schoolGroup = nextGroup;
          if (nextTag !== undefined) mod.customTag = nextTag;
          applyDesiredConfigModification(dev, mod);
          if (pushDesiredConfigToDeviceNow(dev)) pushedLive++;
          else queuedOffline++;
        }
        scheduleSaveDatabase();
        broadcastAdminOverview();
        sendJson(res, 200, {
          ok: true,
          affected: targetDevices.length,
          message: `Đã gán phân loại cho ${targetDevices.length} thiết bị đã chọn (${pushedLive} máy đồng bộ ngay, ${queuedOffline} máy chờ mở điện).`
        });
        return;
      }

      if (op === 'config') {
        const cfgMod = body.config || {};
        // Không ghi đè deviceName riêng của từng máy khi chạy batch!
        const safeBatchCfg = { ...cfgMod };
        delete safeBatchCfg.deviceName;
        for (const dev of targetDevices) {
          applyDesiredConfigModification(dev, safeBatchCfg);
          if (pushDesiredConfigToDeviceNow(dev)) {
            pushedLive++;
          } else {
            queuedOffline++;
          }
        }
        scheduleSaveDatabase();
        broadcastAdminOverview();
        sendJson(res, 200, {
          ok: true,
          affected: targetDevices.length,
          message: `Đã áp dụng cấu hình cho ${targetDevices.length} TV Box (${pushedLive} máy nhận ngay, ${queuedOffline} máy lưu chờ mở điện).`
        });
        return;
      }

      const commandType = String(body.commandType || 'action');
      const cmdPayload = body.payload || {};
      await Promise.all(
        targetDevices.map(async (dev) => {
          const r = await dispatchCommandToDevice(dev, commandType, cmdPayload, { waitMs: 2500, queueIfOffline: true });
          if (r.queued) queuedOffline++;
          else if (r.ok) pushedLive++;
        })
      );
      broadcastAdminOverview();
      sendJson(res, 200, {
        ok: true,
        affected: targetDevices.length,
        message: `Đã gửi lệnh đồng loạt tới ${targetDevices.length} TV Box (${pushedLive} thực thi ngay, ${queuedOffline} xếp hàng chờ mạng).`
      });
      return;
    }

    // Các route thao tác trên 1 TV Box cụ thể: /api/admin/devices/:id[/...]
    const devMatch = pathname.match(/^\/api\/admin\/devices\/([^/]+)(?:\/([a-z0-9-]+))?$/i);
    if (devMatch) {
      const deviceId = decodeURIComponent(devMatch[1]);
      const subAction = (devMatch[2] || '').toLowerCase();
      const dev = db.devices[deviceId];
      if (!dev) {
        sendJson(res, 404, { ok: false, message: `Không tìm thấy TV Box (${deviceId}).` });
        return;
      }

      if (method === 'GET' && subAction === 'offline-cards-csv') {
        const ws = deviceSockets.get(deviceId);
        if (!ws || ws.closed) {
          sendJson(res, 503, { ok: false, message: 'TV Box hiện đang ngoại tuyến, không thể kéo tệp CSV trực tiếp.' });
          return;
        }
        const reply = await sendProxyBinaryToDevice(deviceId, 'GET', '/api/offline-cards/csv', '', null, {});
        if (!reply || !reply.bodyBuf) {
          sendJson(res, 504, { ok: false, message: 'TV Box không phản hồi kịp khi tải danh sách thẻ ngoại tuyến.' });
          return;
        }
        const slug = String(dev.deviceName || deviceId).replace(/[^a-zA-Z0-9_-]+/g, '_').replace(/^_+|_+$/g, '') || 'tvbox';
        const cd = (reply.headers && (reply.headers['Content-Disposition'] || reply.headers['content-disposition']))
          || `attachment; filename="the_ngoai_tuyen_${slug}.csv"`;
        res.writeHead(Number(reply.statusCode) || 200, {
          'Content-Type': String(reply.contentType || 'text/csv; charset=utf-8'),
          'Content-Length': reply.bodyBuf.length,
          'Cache-Control': 'no-store',
          'Content-Disposition': String(cd)
        });
        res.end(reply.bodyBuf);
        return;
      }

      if (method === 'GET' && !subAction) {
        sendJson(res, 200, { ok: true, device: sanitizeDeviceForAdmin(dev) });
        return;
      }

      if (method === 'DELETE' && !subAction) {
        const ws = deviceSockets.get(deviceId);
        if (ws) ws.close();
        deviceSockets.delete(deviceId);
        screenshotCache.delete(deviceId);
        delete db.devices[deviceId];
        saveDatabaseNow();
        broadcastAdminOverview();
        sendJson(res, 200, { ok: true, message: 'Đã xóa thiết bị khỏi danh sách quản lý.' });
        return;
      }

      if (method === 'GET' && subAction === 'screenshot') {
        // Gia hạn theo dõi màn hình 12 giây cho Box đang được Admin mở xem (tiết kiệm 99% băng thông khi không xem!)
        watchScreenUntil.set(deviceId, Date.now() + 12000);
        const ws = deviceSockets.get(deviceId);
        const cached = screenshotCache.get(deviceId);
        if (ws && !ws.closed && (!cached || Date.now() - cached.capturedAtMs > 1800)) {
          ws.sendJson({ type: 'capture_screenshot_now', watchDurationMs: 12000 });
        }
        if (cached && cached.jpegBuffer) {
          res.writeHead(200, {
            'Content-Type': 'image/jpeg',
            'Content-Length': cached.jpegBuffer.length,
            'Cache-Control': 'no-store',
            'X-Captured-At': String(cached.capturedAtMs)
          });
          res.end(cached.jpegBuffer);
        } else {
          res.writeHead(204, { 'Cache-Control': 'no-store' });
          res.end();
        }
        return;
      }

      if (method === 'POST' && subAction === 'watch') {
        watchScreenUntil.set(deviceId, Date.now() + 14000);
        const ws = deviceSockets.get(deviceId);
        if (ws && !ws.closed) {
          ws.sendJson({ type: 'capture_screenshot_now', watchDurationMs: 14000 });
        }
        sendJson(res, 200, { ok: true });
        return;
      }

      if (method === 'POST' && subAction === 'classify') {
        const body = await readJsonBody(req, res);
        if (!body) return;
        dev.approved = true;
        applyDesiredConfigModification(dev, {
          deviceName: typeof body.deviceName === 'string' ? body.deviceName : dev.deviceName,
          schoolGroup: typeof body.schoolGroup === 'string' ? body.schoolGroup : dev.schoolGroup,
          customTag: typeof body.customTag === 'string' ? body.customTag : (dev.customTag || ''),
          notes: typeof body.notes === 'string' ? body.notes : (dev.notes || ''),
          keepExistingPassword: true,
          connectNow: false
        });
        scheduleSaveDatabase();
        const pushedNow = pushDesiredConfigToDeviceNow(dev);
        broadcastAdminOverview();
        sendJson(res, 200, {
          ok: true,
          pushedLive: pushedNow,
          message: `Đã cập nhật Tên & Phân loại cho "${dev.deviceName}"!`,
          device: sanitizeDeviceForAdmin(dev)
        });
        return;
      }

      if (method === 'POST' && subAction === 'config') {
        const body = await readJsonBody(req, res);
        if (!body) return;
        dev.approved = true;
        applyDesiredConfigModification(dev, body);
        scheduleSaveDatabase();
        const pushedNow = pushDesiredConfigToDeviceNow(dev);
        broadcastDeviceUpdateToAdmins(dev);
        sendJson(res, 200, {
          ok: true,
          pushedLive: pushedNow,
          message: pushedNow
            ? `Đã cập nhật và đẩy ngay cấu hình xuống "${dev.deviceName}"!`
            : `Đã lưu cấu hình cho "${dev.deviceName}" — Box sẽ tự động nhận ngay khi có mạng/bật điện.`,
          device: sanitizeDeviceForAdmin(dev)
        });
        return;
      }

      if (method === 'POST' && subAction === 'command') {
        const body = await readJsonBody(req, res);
        if (!body) return;
        const cmdType = String(body.commandType || 'action');
        const payload = body.payload || {};
        const result = await dispatchCommandToDevice(dev, cmdType, payload, {
          waitMs: 4800,
          queueIfOffline: body.queueIfOffline !== false
        });
        if (wsConnectedFor(deviceId)) {
          const ws = deviceSockets.get(deviceId);
          setTimeout(() => {
            if (ws && !ws.closed && isScreenWatched(deviceId)) {
              ws.sendJson({ type: 'capture_screenshot_now', watchDurationMs: 12000 });
            }
          }, 650);
        }
        sendJson(res, result.ok ? 200 : 400, result);
        return;
      }
    }
  }

  // 5. Đường hầm WebSocket Reverse-Proxy mở nguyên vẹn giao diện 5 phân khu gốc của Box Chấm Công (paluzz) xuyên Internet
  const remoteConsoleMatch = parsedUrl.pathname.match(/^\/remote-console\/([^/]+)(\/.*)?$/i);
  if (remoteConsoleMatch) {
    const adminSess = extractAdminSession(req);
    if (!adminSess) {
      res.writeHead(302, { Location: '/' });
      res.end();
      return;
    }
    const deviceId = decodeURIComponent(remoteConsoleMatch[1]);
    const subPath = remoteConsoleMatch[2] || '/';
    if (!parsedUrl.pathname.endsWith('/') && subPath === '/' && method === 'GET') {
      res.writeHead(302, { Location: `/remote-console/${encodeURIComponent(deviceId)}/` });
      res.end();
      return;
    }
    const dev = db.devices[deviceId];
    const ws = deviceSockets.get(deviceId);
    if (!dev || !ws || ws.closed) {
      const appTitle = (dev && isPaluzzCategory(dev.deviceCategory)) ? 'TV Box Máy Chấm Công (paluzz)' : 'TV Box Quẹt Thẻ (cardreader)';
      if (subPath.startsWith('/api/')) {
        sendJson(res, 503, { ok: false, error: `${appTitle} hiện đang tắt hoặc mất kết nối WebSocket với Server Trung Tâm.` });
      } else {
        const offHtml = Buffer.from(
          `<!doctype html><html lang="vi"><head><meta charset="utf-8"><title>Thiết Bị Ngoại Tuyến</title></head>` +
          `<body style="font-family:sans-serif;background:#0b1120;color:#f1f5f9;padding:40px;text-align:center">` +
          `<h2>${escapeXml(appTitle)} (${escapeXml(dev ? dev.deviceName : deviceId)}) hiện đang ngoại tuyến</h2>` +
          `<p>Khi Box bật nguồn / có Internet trở lại, kết nối sẽ tự khôi phục trong vài giây. Bạn vẫn có thể đặt sẵn Cấu hình chờ trên Server Trung Tâm.</p>` +
          `<p><a href="/" style="color:#60a5fa;font-weight:bold">← Quay về Server Trung Tâm</a></p></body></html>`,
          'utf8'
        );
        res.writeHead(503, { 'Content-Type': 'text/html; charset=utf-8', 'Content-Length': offHtml.length });
        res.end(offHtml);
      }
      return;
    }

    let reqBodyBuf = Buffer.alloc(0);
    if (method !== 'GET' && method !== 'HEAD') {
      try {
        reqBodyBuf = await readRawBody(req, MAX_BODY_BYTES);
      } catch (_) {
        sendJson(res, 413, { ok: false, error: 'Dữ liệu tải lên quá lớn' });
        return;
      }
    }

    const reqId = `prx_${Date.now()}_${randomToken(5)}`;
    const queryStr = parsedUrl.search ? parsedUrl.search.replace(/^\?/, '') : '';
    const fwdHeaders = {};
    for (const hName of ['content-type', 'x-target-peer', 'x-admin-pin', 'x-console-token']) {
      if (req.headers[hName]) fwdHeaders[hName] = String(req.headers[hName]);
    }
    const proxyReply = await new Promise((resolve) => {
      const timer = setTimeout(() => {
        pendingWebProxyWaiters.delete(reqId);
        resolve(null);
      }, 25000);
      pendingWebProxyWaiters.set(reqId, { resolve, timer });
      ws.sendJson({
        type: 'web_proxy_req',
        reqId,
        method,
        path: subPath,
        query: queryStr,
        headers: fwdHeaders,
        bodyBase64: reqBodyBuf.length > 0 ? reqBodyBuf.toString('base64') : ''
      });
    });

    if (!proxyReply) {
      sendJson(res, 504, { ok: false, error: 'TV Box không phản hồi kịp thời gian (Timeout 25s).' });
      return;
    }

    let outBuf = proxyReply.bodyBuf;
    const contentType = String(proxyReply.contentType || 'application/octet-stream');
    if ((subPath === '/' || subPath === '/index.html') && contentType.toLowerCase().includes('text/html')) {
      const basePrefix = `/remote-console/${encodeURIComponent(deviceId)}`;
      const boxTitleSafe = escapeXml(dev.deviceName || deviceId);
      const bridgeScript =
        `<script>(function(){` +
        `var BASE=${JSON.stringify(basePrefix)};` +
        `try{localStorage.setItem('cc_console_token','central_proxy_trusted');}catch(_){}` +
        `function rw(u){return (typeof u==='string'&&u.indexOf('/api/')===0)?(BASE+u):u;}` +
        `function rwIn(i){if(typeof i==='string')return rw(i);if(i&&typeof i.url==='string'){try{var u=new URL(i.url,location.href);if(u.origin===location.origin&&u.pathname.indexOf('/api/')===0)return new Request(BASE+u.pathname+u.search,i);}catch(_){}}return i;}` +
        `var of=window.fetch;window.fetch=function(i,init){return of.call(this,rwIn(i),init);};` +
        `var oo=window.open;window.open=function(u,t,f){return oo.call(this,rw(u),t,f);};` +
        `if(window.WebSocket){var OWS=window.WebSocket;window.WebSocket=function(url,pr){` +
        `try{var s=String(url||'');var u=new URL(s,location.href);if(u.pathname==='/ws'||u.pathname==='/api/ws'){u.pathname=BASE+'/ws';s=u.toString();}}catch(_){}` +
        `return pr!==undefined?new OWS(s,pr):new OWS(s);};window.WebSocket.prototype=OWS.prototype;` +
        `window.WebSocket.CONNECTING=0;window.WebSocket.OPEN=1;window.WebSocket.CLOSING=2;window.WebSocket.CLOSED=3;}` +
        `var d=Object.getOwnPropertyDescriptor(HTMLImageElement.prototype,'src');` +
        `if(d&&d.set){Object.defineProperty(HTMLImageElement.prototype,'src',{get:d.get,set:function(v){d.set.call(this,rw(v));}});}` +
        `document.addEventListener('click',function(e){var a=e.target&&e.target.closest?e.target.closest('a[href]'):null;if(a){var h=a.getAttribute('href')||'';if(h.indexOf('/api/')===0)a.setAttribute('href',BASE+h);}},true);` +
        `document.addEventListener('DOMContentLoaded',function(){` +
        `var b=document.createElement('div');` +
        `b.style.cssText='max-width:1100px;margin:0 auto 10px;padding:9px 14px;border-radius:12px;background:#091e3a;color:#fff;display:flex;justify-content:space-between;align-items:center;gap:10px;font-size:13px;font-weight:600;flex-wrap:wrap';` +
        `b.innerHTML='<span>🌐 Điều khiển trực tiếp từ xa qua Server Trung Tâm: <b>${boxTitleSafe}</b></span><a href="/" style="color:#93c5fd;text-decoration:none;padding:4px 10px;border:1px solid #60a5fa;border-radius:8px">← Về Server Trung Tâm</a>';` +
        `document.body.insertBefore(b,document.body.firstChild);` +
        `});` +
        `})();</script>`;
      const htmlStr = outBuf.toString('utf8');
      const injected = htmlStr.includes('<head>')
        ? htmlStr.replace('<head>', '<head>' + bridgeScript)
        : (bridgeScript + htmlStr);
      outBuf = Buffer.from(injected, 'utf8');
    }

    const respHeaders = {
      'Content-Type': contentType,
      'Content-Length': outBuf.length,
      'Cache-Control': 'no-store'
    };
    if (proxyReply.headers && typeof proxyReply.headers === 'object') {
      for (const [hk, hv] of Object.entries(proxyReply.headers)) {
        if (hk && hv !== undefined && !['content-length', 'content-type', 'connection', 'transfer-encoding'].includes(hk.toLowerCase())) {
          respHeaders[hk] = String(hv);
        }
      }
    }
    res.writeHead(Number(proxyReply.statusCode) || 200, respHeaders);
    res.end(outBuf);
    return;
  }

  sendJson(res, 404, { ok: false, error: 'NOT_FOUND', message: 'Không tìm thấy đường dẫn API.' });
}

function wsConnectedFor(deviceId) {
  const ws = deviceSockets.get(deviceId);
  return Boolean(ws && !ws.closed);
}

function handleWebSocketUpgrade(req, socket) {
  const parsedUrl = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const pathname = parsedUrl.pathname.replace(/\/+$/, '');
  const clientIp = getClientIp(req);

  if (pathname === '/ws/admin') {
    const sess = extractAdminSession(req);
    if (!sess) {
      socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
      socket.destroy();
      return;
    }
    const ws = acceptWebSocketUpgrade(req, socket, 'admin');
    if (!ws) return;
    adminSockets.add(ws);
    ws.sendJson({ type: 'overview', data: buildAdminOverviewPayload() });

    ws.onMessage = async (raw) => {
      if (typeof raw !== 'string') return;
      try {
        const msg = JSON.parse(raw);
        if (msg.type === 'ping') {
          ws.sendJson({ type: 'pong', ts: Date.now() });
        } else if (msg.type === 'watch_device' && msg.deviceId) {
          const id = String(msg.deviceId);
          watchScreenUntil.set(id, Date.now() + 14000);
          const devWs = deviceSockets.get(id);
          if (devWs && !devWs.closed) {
            devWs.sendJson({ type: 'capture_screenshot_now', watchDurationMs: 14000 });
          }
        } else if (msg.type === 'unwatch_device' && msg.deviceId) {
          watchScreenUntil.delete(String(msg.deviceId));
        } else if (msg.type === 'admin_cmd' && msg.deviceId && msg.reqId) {
          // Thực thi lệnh điều khiển 2 chiều trực tiếp qua WebSocket (/ws/admin -> /ws/device -> TV Box -> ACK)
          const id = String(msg.deviceId);
          const dev = db.devices[id];
          if (!dev) {
            ws.sendJson({ type: 'admin_cmd_res', reqId: msg.reqId, result: { ok: false, message: 'Không tìm thấy thiết bị.' } });
            return;
          }
          const cmdType = String(msg.commandType || 'action');
          const payload = msg.payload || {};
          const result = await dispatchCommandToDevice(dev, cmdType, payload, {
            waitMs: 4800,
            queueIfOffline: msg.queueIfOffline !== false
          });
          if (wsConnectedFor(id)) {
            const devWs = deviceSockets.get(id);
            setTimeout(() => {
              if (devWs && !devWs.closed && isScreenWatched(id)) {
                devWs.sendJson({ type: 'capture_screenshot_now', watchDurationMs: 12000 });
              }
            }, 600);
          }
          ws.sendJson({ type: 'admin_cmd_res', reqId: msg.reqId, result });
        }
      } catch (_) {}
    };
    ws.onClose = () => {
      adminSockets.delete(ws);
    };
    return;
  }

  // Cầu nối WebSocket trực tiếp xuyên Internet khi mở Giao Diện Localhost Từ Xa (/remote-console/:deviceId/ws)
  const remoteWsMatch = pathname.match(/^\/remote-console\/([^/]+)\/ws$/i);
  if (remoteWsMatch) {
    const sess = extractAdminSession(req);
    if (!sess) {
      socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
      socket.destroy();
      return;
    }
    const deviceId = decodeURIComponent(remoteWsMatch[1]);
    const dev = db.devices[deviceId];
    if (!dev || !wsConnectedFor(deviceId)) {
      socket.write('HTTP/1.1 503 Service Unavailable\r\n\r\n');
      socket.destroy();
      return;
    }
    const ws = acceptWebSocketUpgrade(req, socket, 'remote_console');
    if (!ws) return;
    if (!remoteConsoleWsClients.has(deviceId)) remoteConsoleWsClients.set(deviceId, new Set());
    remoteConsoleWsClients.get(deviceId).add(ws);

    // Đẩy ngay bản chụp trạng thái đầu tiên qua đường hầm WebSocket
    pushLiveUpdateToRemoteConsoleSockets(deviceId).catch(() => {});

    ws.onMessage = async (raw) => {
      if (typeof raw !== 'string') return;
      try {
        const msg = JSON.parse(raw);
        if (msg.type === 'ping') {
          ws.sendJson({ type: 'pong', ts: Date.now() });
        } else if (msg.type === 'refresh') {
          await pushLiveUpdateToRemoteConsoleSockets(deviceId);
        } else if (msg.type === 'api_req' && msg.reqId && msg.path) {
          const method = String(msg.method || 'POST').toUpperCase();
          const bodyObj = msg.payload !== undefined ? msg.payload : (msg.body !== undefined ? msg.body : {});
          const extraHdrs = msg.pin ? { 'x-admin-pin': String(msg.pin) } : {};
          const rawRpcPath = String(msg.path);
          const qIdx = rawRpcPath.indexOf('?');
          const cleanRpcPath = qIdx >= 0 ? rawRpcPath.slice(0, qIdx) : rawRpcPath;
          const inlineQuery = qIdx >= 0 ? rawRpcPath.slice(qIdx + 1) : '';
          const mergedQuery = [inlineQuery, String(msg.query || '')].filter(Boolean).join('&');
          const reply = await sendProxyJsonToDevice(deviceId, method, cleanRpcPath, mergedQuery, method === 'GET' ? null : bodyObj, extraHdrs);
          ws.sendJson({
            type: 'api_res',
            reqId: msg.reqId,
            statusCode: reply ? reply.statusCode : 504,
            data: (reply && reply.json) ? reply.json : { ok: false, message: 'TV Box không phản hồi kịp.' }
          });
          if (method === 'POST') {
            setTimeout(() => { pushLiveUpdateToRemoteConsoleSockets(deviceId).catch(() => {}); }, 250);
          }
        }
      } catch (_) {}
    };
    ws.onClose = () => {
      const set = remoteConsoleWsClients.get(deviceId);
      if (set) {
        set.delete(ws);
        if (set.size === 0) remoteConsoleWsClients.delete(deviceId);
      }
    };
    return;
  }

  if (pathname === '/ws/device') {
    const ws = acceptWebSocketUpgrade(req, socket, 'device');
    if (!ws) return;

    ws.onMessage = (raw) => {
      if (typeof raw !== 'string') return;
      try {
        const msg = JSON.parse(raw);
        if (msg.type === 'hello' || msg.type === 'sync') {
          const outcome = ingestDeviceSyncPayload(msg, clientIp, ws);
          if (outcome.cloneCollision && outcome.reassignedDeviceId) {
            ws.sendJson({
              type: 'rotate_device_id',
              newDeviceId: outcome.reassignedDeviceId,
              reason: 'CLONE_COLLISION_DETECTED'
            });
            setTimeout(() => ws.close(), 120);
            return;
          }
          if (outcome.status !== 200 || !outcome.device) {
            ws.sendJson({ type: 'auth_error', ...(outcome.json || {}) });
            ws.close();
            return;
          }
          const dev = outcome.device;
          const prevWs = deviceSockets.get(dev.deviceId);
          if (prevWs && prevWs !== ws) {
            prevWs.onClose = null;
            prevWs.close();
          }
          ws.deviceId = dev.deviceId;
          ws.clientIp = clientIp;
          ws.reportedLanIp = String((msg.status && msg.status.lanIp) || '').trim();
          deviceSockets.set(dev.deviceId, ws);
          ws.sendJson({ type: 'sync_reply', ...outcome.json });
          broadcastDeviceUpdateToAdmins(dev);
        } else if (msg.type === 'ack' && ws.deviceId) {
          resolveCommandAck(msg);
        } else if (msg.type === 'web_proxy_res' && ws.deviceId && msg.reqId) {
          const waiter = pendingWebProxyWaiters.get(msg.reqId);
          if (waiter) {
            clearTimeout(waiter.timer);
            pendingWebProxyWaiters.delete(msg.reqId);
            waiter.resolve({
              statusCode: Number(msg.statusCode) || 200,
              contentType: String(msg.contentType || 'application/octet-stream'),
              headers: (msg.headers && typeof msg.headers === 'object') ? msg.headers : {},
              bodyBuf: Buffer.from(String(msg.bodyBase64 || ''), 'base64')
            });
          }
        } else if (msg.type === 'screenshot' && ws.deviceId && typeof msg.jpegBase64 === 'string') {
          const dev = db.devices[ws.deviceId];
          if (dev) dev.lastSeenMs = Date.now();
          const buf = Buffer.from(msg.jpegBase64, 'base64');
          if (buf.length > 0 && buf.length <= MAX_SCREENSHOT_BYTES) {
            storeDeviceScreenshot(ws.deviceId, buf);
          }
        }
      } catch (_) {}
    };

    ws.onClose = () => {
      if (ws.deviceId && deviceSockets.get(ws.deviceId) === ws) {
        deviceSockets.delete(ws.deviceId);
        const dev = db.devices[ws.deviceId];
        if (dev) {
          dev.lastSeenMs = Date.now();
          broadcastDeviceUpdateToAdmins(dev);
        }
      }
    };
    return;
  }

  socket.write('HTTP/1.1 404 Not Found\r\n\r\n');
  socket.destroy();
}

// ============================================================================
// 8. GIAO DIỆN WEB QUẢN TRỊ TRUNG TÂM (ĐẦY ĐỦ 100% TÍNH NĂNG NHƯ LOCALHOST + ĐA TRƯỜNG)
// ============================================================================

const ADMIN_PORTAL_HTML = `<!DOCTYPE html>
<html lang="vi" data-theme="dark">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover">
  <title>Trung Tâm Điều Khiển TV Box Từ Xa</title>
  <style>
    :root {
      --bg: #070d19;
      --bg-accent: radial-gradient(1200px 420px at 15% -10%, rgba(29, 78, 216, 0.16), transparent 60%), radial-gradient(900px 380px at 88% -12%, rgba(13, 148, 136, 0.12), transparent 58%);
      --surface: #10192b;
      --surface-glass: rgba(16, 25, 43, 0.86);
      --surface-2: #162238;
      --surface-hover: #1e2e4a;
      --border: #263754;
      --border-strong: #3d5680;
      --text: #f1f5f9;
      --text-muted: #9eb0ca;
      --primary: #2563eb;
      --primary-hover: #1d4ed8;
      --primary-soft: rgba(37, 99, 235, 0.18);
      --accent: #0d9488;
      --accent-hover: #0f766e;
      --danger: #dc2626;
      --ok-bg: rgba(16, 185, 129, 0.15);
      --ok-border: rgba(52, 211, 153, 0.38);
      --ok-text: #6ee7b7;
      --warn-bg: rgba(245, 158, 11, 0.15);
      --warn-border: rgba(251, 191, 36, 0.38);
      --warn-text: #fcd34d;
      --err-bg: rgba(239, 68, 68, 0.15);
      --err-border: rgba(248, 113, 113, 0.42);
      --err-text: #fca5a5;
      --info-bg: rgba(56, 189, 248, 0.14);
      --info-border: rgba(56, 189, 248, 0.36);
      --info-text: #7dd3fc;
      --shadow-card: 0 8px 24px rgba(2, 6, 23, 0.28);
      --shadow-elevated: 0 18px 42px rgba(2, 6, 23, 0.48);
      --scroll-track: #0d1525;
      --scroll-thumb: #2b3e5e;
      --radius: 14px;
      --radius-sm: 9px;
      --focus-ring: #60a5fa;
      color-scheme: dark;
    }
    html[data-theme="light"] {
      --bg: #f1f5fb;
      --bg-accent: radial-gradient(1200px 420px at 15% -10%, rgba(37, 99, 235, 0.08), transparent 60%), radial-gradient(900px 380px at 88% -12%, rgba(13, 148, 136, 0.07), transparent 58%);
      --surface: #ffffff;
      --surface-glass: rgba(255, 255, 255, 0.9);
      --surface-2: #f6f9fe;
      --surface-hover: #ebf2fc;
      --border: #d4dfee;
      --border-strong: #94afd3;
      --text: #0f172a;
      --text-muted: #475569;
      --primary: #1d4ed8;
      --primary-hover: #1e40af;
      --primary-soft: #e0ecff;
      --accent: #0f766e;
      --accent-hover: #115e59;
      --danger: #b91c1c;
      --ok-bg: #dcfce7;
      --ok-border: #86efac;
      --ok-text: #166534;
      --warn-bg: #fef3c7;
      --warn-border: #fcd34d;
      --warn-text: #92400e;
      --err-bg: #fee2e2;
      --err-border: #fca5a5;
      --err-text: #991b1b;
      --info-bg: #e0f2fe;
      --info-border: #7dd3fc;
      --info-text: #0369a1;
      --shadow-card: 0 6px 20px rgba(15, 23, 42, 0.05);
      --shadow-elevated: 0 18px 42px rgba(15, 23, 42, 0.14);
      --scroll-track: #edf2f9;
      --scroll-thumb: #b9cbe3;
      --focus-ring: #2563eb;
      color-scheme: light;
    }
    *, *::before, *::after { box-sizing: border-box; }
    [hidden] { display: none !important; }
    ::-webkit-scrollbar { width: 8px; height: 8px; }
    ::-webkit-scrollbar-track { background: var(--scroll-track); border-radius: 8px; }
    ::-webkit-scrollbar-thumb { background: var(--scroll-thumb); border-radius: 8px; }
    ::-webkit-scrollbar-thumb:hover { background: var(--border-strong); }
    body {
      margin: 0;
      min-height: 100vh;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
      background-color: var(--bg);
      background-image: var(--bg-accent);
      background-attachment: fixed;
      color: var(--text);
      line-height: 1.5;
      -webkit-font-smoothing: antialiased;
    }
    button, input, select, textarea, a.btn { font: inherit; text-decoration: none; }
    :focus-visible { outline: 2px solid var(--focus-ring); outline-offset: 2px; }
    .mono { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-variant-numeric: tabular-nums; }
    @keyframes paneFadeIn {
      from { opacity: 0; transform: translateY(4px); }
      to { opacity: 1; transform: translateY(0); }
    }
    @keyframes tapRippleAnim {
      0% { transform: translate(-50%, -50%) scale(0.3); opacity: 0.95; }
      100% { transform: translate(-50%, -50%) scale(2.1); opacity: 0; }
    }
    .tab-animated { animation: paneFadeIn 0.18s cubic-bezier(0.16, 1, 0.3, 1); }
    @media (prefers-reduced-motion: reduce) { .tab-animated { animation: none; } }
    .btn {
      appearance: none;
      border: 1px solid transparent;
      border-radius: var(--radius-sm);
      min-height: 40px;
      padding: 8px 14px;
      font-size: 0.855rem;
      font-weight: 600;
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 7px;
      transition: background-color 0.15s ease, border-color 0.15s ease, transform 0.1s ease, box-shadow 0.15s ease, opacity 0.15s ease;
    }
    .btn:active:not(:disabled) { transform: scale(0.985); }
    .btn:disabled, .btn.is-busy { opacity: 0.56; cursor: not-allowed; }
    .btn-sm { min-height: 34px; padding: 5px 11px; font-size: 0.78rem; }
    .btn-primary { background: var(--primary); color: #fff; box-shadow: 0 2px 8px rgba(37, 99, 235, 0.28); }
    .btn-primary:hover:not(:disabled) { background: var(--primary-hover); }
    .btn-accent { background: var(--accent); color: #fff; box-shadow: 0 2px 8px rgba(13, 148, 136, 0.24); }
    .btn-accent:hover:not(:disabled) { background: var(--accent-hover); }
    .btn-secondary { background: var(--surface-2); border-color: var(--border); color: var(--text); }
    .btn-secondary:hover:not(:disabled) { background: var(--surface-hover); border-color: var(--border-strong); }
    .btn-outline { background: transparent; border-color: var(--border); color: var(--text); }
    .btn-outline:hover:not(:disabled) { background: var(--surface-2); border-color: var(--border-strong); }
    .btn-danger { background: var(--err-bg); border-color: var(--err-border); color: var(--err-text); }
    .btn-danger:hover:not(:disabled) { filter: brightness(1.08); }
    .input {
      width: 100%;
      min-height: 40px;
      padding: 8px 12px;
      border-radius: var(--radius-sm);
      border: 1px solid var(--border);
      background: var(--surface-2);
      color: var(--text);
      font-size: 0.875rem;
      transition: border-color 0.15s ease, box-shadow 0.15s ease;
    }
    .input:focus { border-color: var(--primary); box-shadow: 0 0 0 3px var(--primary-soft); outline: none; }
    .tag {
      display: inline-flex;
      align-items: center;
      gap: 5px;
      padding: 3px 9px;
      border-radius: 6px;
      font-size: 0.75rem;
      font-weight: 600;
      font-variant-numeric: tabular-nums;
      background: var(--surface-2);
      border: 1px solid var(--border);
      color: var(--text-muted);
    }
    .tag-ok { background: var(--ok-bg); border-color: var(--ok-border); color: var(--ok-text); }
    .tag-warn { background: var(--warn-bg); border-color: var(--warn-border); color: var(--warn-text); }
    .tag-err { background: var(--err-bg); border-color: var(--err-border); color: var(--err-text); }
    .tag-info { background: var(--info-bg); border-color: var(--info-border); color: var(--info-text); }

    /* Màn hình Đăng nhập Admin */
    .login-screen {
      min-height: 100vh;
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 20px;
    }
    .login-card {
      width: 100%;
      max-width: 410px;
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: var(--radius);
      padding: 28px;
      box-shadow: 0 18px 40px rgba(2, 6, 23, 0.45);
    }

    /* Bố cục chính */
    .topbar {
      position: sticky;
      top: 0;
      z-index: 40;
      background: var(--surface-glass);
      -webkit-backdrop-filter: blur(14px);
      backdrop-filter: blur(14px);
      border-bottom: 1px solid var(--border);
    }
    .topbar-inner {
      max-width: 1440px;
      margin: 0 auto;
      padding: 11px 18px;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      flex-wrap: wrap;
    }
    .brand-title { margin: 0; font-size: 1.15rem; font-weight: 700; letter-spacing: -0.015em; }
    .brand-sub { margin: 2px 0 0; font-size: 0.76rem; color: var(--text-muted); }
    .topbar-actions { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }

    .nav-bar {
      max-width: 1440px;
      margin: 0 auto;
      padding: 0 18px;
      display: flex;
      gap: 6px;
      border-top: 1px solid var(--border);
      overflow-x: auto;
    }
    .nav-btn {
      appearance: none;
      background: transparent;
      border: none;
      border-bottom: 3px solid transparent;
      color: var(--text-muted);
      font-weight: 600;
      font-size: 0.86rem;
      min-height: 44px;
      padding: 9px 16px;
      cursor: pointer;
      white-space: nowrap;
      transition: color 0.15s ease, border-color 0.15s ease;
    }
    .nav-btn:hover { color: var(--text); }
    .nav-btn.is-active { color: var(--text); border-bottom-color: var(--primary); }

    .workspace {
      max-width: 1440px;
      margin: 0 auto;
      padding: 18px;
    }
    .kpi-grid {
      display: grid;
      grid-template-columns: repeat(5, minmax(0, 1fr));
      gap: 12px;
      margin-bottom: 16px;
    }
    .kpi-card {
      position: relative;
      overflow: hidden;
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: var(--radius-sm);
      padding: 13px 15px 12px;
      box-shadow: var(--shadow-card);
    }
    .kpi-card::before {
      content: "";
      position: absolute;
      left: 0;
      top: 0;
      right: 0;
      height: 3px;
      background: var(--primary);
      opacity: 0.85;
    }
    .kpi-card.is-cardreader::before { background: #38bdf8; }
    .kpi-card.is-paluzz::before { background: #10b981; }
    .kpi-card.is-hw::before { background: #8b5cf6; }
    .kpi-card.is-live::before { background: #f59e0b; }
    .kpi-label { font-size: 0.74rem; font-weight: 600; color: var(--text-muted); display: block; }
    .kpi-val { font-size: 1.28rem; font-weight: 700; font-variant-numeric: tabular-nums; margin-top: 3px; display: block; letter-spacing: -0.01em; }

    .fleet-layout {
      display: grid;
      grid-template-columns: 390px minmax(0, 1fr);
      gap: 18px;
      align-items: start;
    }
    .fleet-sidebar {
      position: sticky;
      top: 114px;
    }
    .panel {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: var(--radius);
      padding: 16px;
      box-shadow: var(--shadow-card);
    }
    .panel-title { margin: 0; font-size: 1rem; font-weight: 700; }
    .panel-sub { margin: 2px 0 0; font-size: 0.78rem; color: var(--text-muted); }

    .chip-strip {
      display: flex;
      flex-wrap: wrap;
      gap: 6px;
      margin: 8px 0;
    }
    .filter-chip {
      appearance: none;
      border: 1px solid var(--border);
      background: var(--surface-2);
      color: var(--text-muted);
      border-radius: 999px;
      padding: 4px 10px;
      font-size: 0.75rem;
      font-weight: 600;
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      gap: 5px;
      transition: all 0.14s;
    }
    .filter-chip:hover { border-color: var(--border-strong); color: var(--text); background: var(--surface-hover); }
    .filter-chip.is-active { background: var(--primary); border-color: var(--primary); color: #fff; }
    .filter-chip.is-tag.is-active { background: var(--accent); border-color: var(--accent); color: #fff; }

    .device-list {
      display: flex;
      flex-direction: column;
      gap: 10px;
      max-height: 72vh;
      overflow-y: auto;
      margin-top: 10px;
      padding-right: 2px;
    }
    .group-section {
      border: 1px solid var(--border);
      border-radius: var(--radius-sm);
      background: rgba(15, 23, 42, 0.18);
      overflow: hidden;
    }
    html[data-theme="light"] .group-section { background: var(--surface-2); }
    .group-header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      padding: 7px 10px;
      background: var(--surface-2);
      border-bottom: 1px solid var(--border);
      font-size: 0.78rem;
      font-weight: 700;
    }
    .group-header-title {
      display: flex;
      align-items: center;
      gap: 6px;
      color: var(--text);
      cursor: pointer;
      user-select: none;
      flex: 1;
      min-width: 0;
    }
    .group-items {
      display: flex;
      flex-direction: column;
      gap: 7px;
      padding: 8px;
    }
    .dev-item {
      text-align: left;
      width: 100%;
      padding: 10px 11px;
      border-radius: var(--radius-sm);
      border: 1px solid var(--border);
      background: var(--surface);
      color: var(--text);
      cursor: pointer;
      display: flex;
      flex-direction: column;
      gap: 5px;
      transition: background-color 0.14s ease, border-color 0.14s ease, box-shadow 0.14s ease;
    }
    .dev-item:hover { border-color: var(--border-strong); background: var(--surface-hover); }
    .dev-item.is-active { border-color: var(--primary); background: var(--primary-soft); box-shadow: inset 3px 0 0 var(--primary); }
    .dev-row-top { display: flex; align-items: center; justify-content: space-between; gap: 6px; }
    .dev-name { font-weight: 700; font-size: 0.875rem; display: flex; align-items: center; gap: 7px; min-width: 0; flex: 1; }
    .dev-name-txt { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .dev-mini-btn {
      appearance: none;
      border: 1px solid var(--border);
      background: var(--surface-2);
      color: var(--text-muted);
      border-radius: 6px;
      padding: 2px 7px;
      font-size: 0.7rem;
      font-weight: 600;
      cursor: pointer;
      flex-shrink: 0;
      transition: all 0.14s ease;
    }
    .dev-mini-btn:hover { border-color: var(--primary); color: var(--text); background: var(--surface-hover); }
    .dot { width: 9px; height: 9px; border-radius: 50%; background: #10b981; box-shadow: 0 0 0 3px rgba(16, 185, 129, 0.2); flex-shrink: 0; }
    .dot.is-off { background: #ef4444; box-shadow: none; }
    .dev-school { font-size: 0.74rem; color: var(--info-text); font-weight: 600; }
    .dev-meta { font-size: 0.73rem; color: var(--text-muted); font-variant-numeric: tabular-nums; }

    .batch-checklist {
      border: 1px solid var(--border);
      border-radius: var(--radius-sm);
      background: var(--surface-2);
      max-height: 280px;
      overflow-y: auto;
      padding: 8px;
      display: flex;
      flex-direction: column;
      gap: 6px;
      margin-bottom: 10px;
    }
    .batch-group-label {
      font-size: 0.74rem;
      font-weight: 700;
      color: var(--info-text);
      padding: 4px 6px 2px;
      display: flex;
      justify-content: space-between;
      align-items: center;
    }
    /* Đường kẻ Cấu trúc Nhánh Cây đa tầng (Mạng LAN -> Máy IP -> Phần mềm) */
    .central-tree-children {
      position: relative;
      margin-left: 13px;
      padding: 7px 6px 7px 13px;
      display: flex;
      flex-direction: column;
      gap: 7px;
    }
    .central-tree-children::before {
      content: "";
      position: absolute;
      left: 0;
      top: 0;
      bottom: 14px;
      width: 1.5px;
      background: var(--border-strong);
    }
    .central-tree-branch {
      position: relative;
      border: 1px solid var(--border);
      border-radius: 8px;
      background: var(--surface-2);
      overflow: hidden;
    }
    .central-tree-branch::before {
      content: "";
      position: absolute;
      left: -13px;
      top: 16px;
      width: 12px;
      height: 1.5px;
      background: var(--border-strong);
    }
    .central-tree-branch-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 6px;
      padding: 6px 9px;
      font-size: 0.76rem;
      font-weight: 700;
      cursor: pointer;
      user-select: none;
      background: var(--surface-2);
    }
    .central-tree-branch-head:hover { background: var(--surface-hover); }
    .central-tree-leaves {
      position: relative;
      margin-left: 12px;
      padding: 6px 7px 7px 12px;
      display: flex;
      flex-direction: column;
      gap: 6px;
      border-top: 1px dashed var(--border);
    }
    .central-tree-leaves::before {
      content: "";
      position: absolute;
      left: 0;
      top: 0;
      bottom: 14px;
      width: 1.5px;
      background: var(--border);
    }
    .central-tree-leaf-wrap {
      position: relative;
    }
    .central-tree-leaf-wrap::before {
      content: "";
      position: absolute;
      left: -12px;
      top: 22px;
      width: 11px;
      height: 1.5px;
      background: var(--border);
    }
    .batch-check-item {
      display: flex;
      align-items: center;
      gap: 9px;
      padding: 7px 9px;
      border-radius: 7px;
      border: 1px solid var(--border);
      background: var(--surface);
      cursor: pointer;
      font-size: 0.82rem;
    }
    .batch-check-item:hover { border-color: var(--border-strong); background: var(--surface-hover); }
    .batch-check-item.is-checked { border-color: var(--primary); background: var(--primary-soft); }
    .selected-summary-box {
      padding: 9px 12px;
      border-radius: var(--radius-sm);
      border: 1px solid var(--info-border);
      background: var(--info-bg);
      color: var(--text);
      font-size: 0.8rem;
      margin-bottom: 12px;
    }

    .detail-grid {
      display: grid;
      grid-template-columns: 1.05fr 0.95fr;
      gap: 16px;
      align-items: start;
    }
    .stack { display: flex; flex-direction: column; gap: 16px; }
    .preview-box {
      position: relative;
      width: 100%;
      aspect-ratio: 16 / 9;
      background: #050811;
      border-radius: var(--radius-sm);
      border: 1.5px solid var(--border);
      overflow: hidden;
      display: flex;
      align-items: center;
      justify-content: center;
      margin-top: 12px;
      transition: border-color 0.16s ease, box-shadow 0.16s ease;
    }
    .preview-box.is-touchable { cursor: crosshair; border-color: var(--accent); }
    .preview-box.is-touchable:hover { box-shadow: 0 0 0 3px rgba(13, 148, 136, 0.16); }
    .preview-img { width: 100%; height: 100%; object-fit: contain; user-select: none; }
    .preview-empty { padding: 20px; text-align: center; color: #a8b8cf; font-size: 0.85rem; max-width: 42ch; }
    .preview-hud {
      position: absolute;
      left: 10px;
      bottom: 10px;
      padding: 3px 10px;
      border-radius: 999px;
      background: rgba(7, 13, 25, 0.82);
      border: 1px solid rgba(255, 255, 255, 0.14);
      color: #e2e8f0;
      font-size: 0.7rem;
      font-weight: 600;
      pointer-events: none;
      font-variant-numeric: tabular-nums;
    }
    .tap-ripple {
      position: absolute;
      width: 28px;
      height: 28px;
      border-radius: 50%;
      border: 2px solid #38bdf8;
      background: rgba(56, 189, 248, 0.28);
      pointer-events: none;
      animation: tapRippleAnim 0.46s cubic-bezier(0.16, 1, 0.3, 1) forwards;
    }
    .status-bar { display: flex; flex-wrap: wrap; gap: 7px; margin: 12px 0; }
    .btn-grid-2 { display: grid; grid-template-columns: 1fr 1fr; gap: 9px; }
    .btn-grid-3 { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; }

    .segmented-3 {
      display: grid;
      grid-template-columns: repeat(3, minmax(0, 1fr));
      gap: 5px;
      background: var(--surface-2);
      padding: 4px;
      border-radius: var(--radius-sm);
      border: 1px solid var(--border);
      margin-bottom: 12px;
    }
    .seg-btn {
      appearance: none;
      border: none;
      border-radius: 6px;
      padding: 7px 8px;
      background: transparent;
      color: var(--text-muted);
      font-weight: 600;
      font-size: 0.8rem;
      cursor: pointer;
      display: flex;
      flex-direction: column;
      align-items: center;
    }
    .seg-btn.is-active { background: var(--primary); color: #fff; }
    .seg-sub { font-size: 0.68rem; opacity: 0.85; font-weight: 500; }

    .route-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
    .route-btn {
      text-align: left;
      padding: 10px 12px;
      border-radius: var(--radius-sm);
      border: 1px solid var(--border);
      background: var(--surface-2);
      color: var(--text);
      cursor: pointer;
      display: flex;
      flex-direction: column;
      gap: 2px;
    }
    .route-btn:hover { border-color: var(--border-strong); background: var(--surface-hover); }
    .route-btn.is-current { border-color: var(--primary); background: var(--primary-soft); }
    .route-title { font-size: 0.83rem; font-weight: 700; }
    .route-desc { font-size: 0.72rem; color: var(--text-muted); }

    .form-grid-2 { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
    .field { display: flex; flex-direction: column; gap: 5px; margin-bottom: 10px; }
    .label { font-size: 0.78rem; font-weight: 600; color: var(--text-muted); }
    .row-form { display: flex; gap: 8px; }
    .dpad {
      display: grid;
      grid-template-columns: repeat(3, 46px);
      gap: 6px;
      justify-content: center;
    }
    .log-box {
      max-height: 190px;
      overflow-y: auto;
      font-size: 0.75rem;
      display: flex;
      flex-direction: column;
      gap: 5px;
      margin-top: 8px;
    }
    .log-line { padding: 5px 8px; border-radius: 6px; background: var(--surface-2); border: 1px solid var(--border); }
    .modal-backdrop {
      position: fixed;
      inset: 0;
      z-index: 100;
      background: rgba(2, 6, 23, 0.74);
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 16px;
    }
    .modal-card {
      width: 100%;
      max-width: 480px;
      background: var(--surface);
      border: 1px solid var(--border-strong);
      border-radius: var(--radius);
      padding: 22px;
    }
    .toast-box {
      position: fixed;
      right: 16px;
      bottom: 16px;
      z-index: 150;
      display: flex;
      flex-direction: column;
      gap: 8px;
      max-width: 360px;
    }
    .toast {
      padding: 11px 14px;
      border-radius: var(--radius-sm);
      font-size: 0.82rem;
      font-weight: 600;
      background: var(--ok-bg);
      border: 1px solid var(--ok-border);
      color: var(--ok-text);
      box-shadow: 0 12px 26px rgba(0, 0, 0, 0.35);
    }
    .toast.is-err { background: var(--err-bg); border-color: var(--err-border); color: var(--err-text); }

    @media (max-width: 1080px) {
      .fleet-layout, .detail-grid { grid-template-columns: 1fr; }
      .fleet-sidebar { position: static; }
      .kpi-grid { grid-template-columns: repeat(2, 1fr); }
    }
    @media (max-width: 560px) {
      .route-grid, .form-grid-2, .btn-grid-2, .btn-grid-3, .segmented-3 { grid-template-columns: 1fr; }
    }
  </style>
</head>
<body>
  <!-- MÀN HÌNH ĐĂNG NHẬP QUẢN TRỊ VIÊN -->
  <section id="loginView" class="login-screen" hidden>
    <div class="login-card">
      <h1 class="brand-title">Trung Tâm Điều Khiển TV Box</h1>
      <p class="panel-sub" style="margin-bottom:18px">Đăng nhập Quản trị viên để điều khiển toàn bộ TV Box các trường từ xa</p>
      <form id="loginForm">
        <div class="field">
          <label class="label" for="loginUser">Tài khoản Quản trị</label>
          <input id="loginUser" class="input" type="text" value="admin" autocomplete="username" required>
        </div>
        <div class="field">
          <label class="label" for="loginPass">Mật khẩu</label>
          <input id="loginPass" class="input" type="password" placeholder="Mặc định lần đầu: admin123" autocomplete="current-password" required>
        </div>
        <p id="loginErr" style="color:var(--err-text);font-size:0.8rem;margin:6px 0" hidden></p>
        <button id="btnLoginSubmit" type="submit" class="btn btn-primary" style="width:100%;margin-top:8px">Đăng nhập Hệ thống</button>
      </form>
    </div>
  </section>

  <!-- GIAO DIỆN CHÍNH SAU ĐĂNG NHẬP -->
  <div id="appView" hidden>
    <header class="topbar">
      <div class="topbar-inner">
        <div>
          <h1 id="topServerTitle" class="brand-title">Trung Tâm Điều Khiển TV Box Từ Xa</h1>
          <p id="topServerAddress" class="brand-sub mono">Đang kết nối Server...</p>
        </div>
        <div class="topbar-actions">
          <span id="wsLiveBadge" class="tag tag-ok">Trực tuyến</span>
          <button id="btnOpenPairModal" type="button" class="btn btn-sm btn-primary">+ Ghép TV Box mới (Mã 6 số)</button>
          <button id="btnTheme" type="button" class="btn btn-sm btn-outline">Đổi giao diện Sáng/Tối</button>
          <button id="btnLogoutAdmin" type="button" class="btn btn-sm btn-outline">Đăng xuất</button>
        </div>
      </div>
      <nav class="nav-bar" role="tablist">
        <button type="button" class="nav-btn is-active" data-main-tab="fleet">Điều Khiển Từng Thiết Bị (Chia Theo Tên &amp; Nhóm)</button>
        <button type="button" class="nav-btn" data-main-tab="batch">Chọn Theo Tên &amp; Điều Khiển Nhiều Máy</button>
        <button type="button" class="nav-btn" data-main-tab="remote">Truy Cập Từ Nhà (Internet) &amp; Bảo Mật</button>
      </nav>
    </header>

    <main class="workspace">
      <div id="defaultPassNotice" class="panel" style="margin-bottom:14px;background:var(--warn-bg);border-color:var(--warn-border)" hidden>
        <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap">
          <span style="font-size:0.85rem;font-weight:600">Bạn đang dùng mật khẩu mặc định (admin123). Trước khi mở truy cập từ Internet về nhà, hãy đổi sang mật khẩu riêng!</span>
          <button id="btnJumpSecurity" type="button" class="btn btn-sm btn-primary">Đổi mật khẩu ngay</button>
        </div>
      </div>

      <!-- 5 Ô THỐNG KÊ TOÀN HỆ THỐNG (TÁCH RÕ 2 PHÂN LOẠI: cardreader & paluzz) -->
      <div class="kpi-grid">
        <div class="kpi-card"><span class="kpi-label">Tổng thiết bị (Online / Tổng)</span><strong id="kpiTotal" class="kpi-val">0 / 0</strong></div>
        <div class="kpi-card is-cardreader"><span class="kpi-label">🟦 Box Quẹt Thẻ (cardreader)</span><strong id="kpiTvBoxes" class="kpi-val" style="color:var(--info-text)">0 / 0</strong></div>
        <div class="kpi-card is-paluzz"><span class="kpi-label">🟩 Box Chấm Công (paluzz)</span><strong id="kpiPaluzzBoxes" class="kpi-val" style="color:var(--ok-text)">0 / 0</strong></div>
        <div class="kpi-card is-hw"><span class="kpi-label">Đầu đọc USB / Máy Chấm LAN</span><strong id="kpiScanners" class="kpi-val">0 / 0</strong></div>
        <div class="kpi-card is-live"><span class="kpi-label">Trực 24/7 • Lượt chấm / Chờ bù</span><strong id="kpiOfflineCards" class="kpi-val">0 / 0</strong></div>
      </div>

      <!-- TAB 1: ĐIỀU KHIỂN CHI TIẾT THEO PHÂN LOẠI (cardreader & paluzz) -->
      <section id="main-tab-fleet" class="tab-animated">
        <div class="fleet-layout">
          <!-- Cột danh sách các trường & Phân loại theo tên rõ ràng -->
          <aside class="panel fleet-sidebar">
            <div style="display:flex;justify-content:space-between;align-items:center;gap:8px">
              <h2 class="panel-title">Phân Loại &amp; Chọn Thiết Bị</h2>
              <span id="listCountTag" class="tag">0 máy</span>
            </div>
            <!-- Tầng 1: Chia theo Loại Ứng Dụng -->
            <div class="segmented-3" style="margin-top:10px;margin-bottom:8px">
              <button type="button" class="seg-btn is-active" data-cat-filter="ALL">
                <span>Tất Cả</span><span id="catCountAll" class="seg-sub">0 thiết bị</span>
              </button>
              <button type="button" class="seg-btn" data-cat-filter="TV_BOX">
                <span>cardreader</span><span id="catCountTv" class="seg-sub">0 Box Thẻ</span>
              </button>
              <button type="button" class="seg-btn" data-cat-filter="PALUZZ_BOX">
                <span>paluzz</span><span id="catCountPaluzz" class="seg-sub">0 Box Chấm</span>
              </button>
            </div>

            <!-- Tầng 1B: Bộ lọc nhanh Trạng thái Sức khỏe & Cảnh báo -->
            <div id="healthFilterBar" class="chip-strip" style="margin:0 0 6px">
              <button type="button" class="filter-chip is-active" data-health-filter="ALL">Tất cả</button>
              <button type="button" class="filter-chip" data-health-filter="ONLINE">🟢 Online</button>
              <button type="button" class="filter-chip" data-health-filter="OFFLINE">🔴 Offline</button>
              <button type="button" class="filter-chip" data-health-filter="ALERT">⚠ Cần chú ý <span id="healthAlertCountTxt">(0)</span></button>
            </div>

            <!-- Tầng 2: Dải nút Chia chọn nhanh theo Tên Nhóm / Phân loại -->
            <div class="label" style="font-size:0.73rem;margin-top:4px">Chọn nhanh theo Nhóm / Phân loại tên:</div>
            <div id="groupChipsBar" class="chip-strip"></div>
            <div id="tagChipsBar" class="chip-strip" hidden></div>

            <!-- Tầng 3: Kiểu chia khối & Tìm kiếm theo tên -->
            <div style="display:grid;grid-template-columns:1fr;gap:7px;margin-top:6px">
              <select id="groupByModeSelect" class="input" style="min-height:36px;padding:5px 10px;font-size:0.8rem" aria-label="Cách chia nhánh cây danh sách">
                <option value="TREE_HOST_SW">🌳 Nhánh Cây: Mạng LAN ▸ Máy (IP) ▸ Phần Mềm</option>
                <option value="TREE_SW_HOST">🌳 Nhánh Cây: Mạng LAN ▸ Phần Mềm ▸ Các Máy</option>
                <option value="GROUP">📁 Chia khối theo Tên Nhóm / Trường</option>
                <option value="CATEGORY">🧩 Chia khối theo Loại Máy (cardreader / paluzz)</option>
                <option value="NAME_AZ">🔤 Xếp phẳng theo Tên Thiết Bị (A → Z)</option>
              </select>
              <select id="schoolFilterSelect" class="input" hidden>
                <option value="">Tất cả các nhóm</option>
              </select>
              <input id="searchBoxInput" class="input" style="min-height:38px" type="text" placeholder="🔍 Tìm theo tên máy, nhóm, vị trí, mã 6 số, IP...">
            </div>
            <div id="deviceListContainer" class="device-list"></div>
          </aside>

          <!-- Khu vực điều khiển chi tiết máy đang chọn -->
          <div id="emptySelectionPanel" class="panel" style="padding:36px;text-align:center">
            <h2 class="panel-title">Chưa có TV Box nào kết nối về Server Trung Tâm</h2>
            <p class="panel-sub" style="max-width:62ch;margin:8px auto 18px">
              Server Trung Tâm này quản lý chung <strong>2 phân loại ứng dụng TV Box tách biệt</strong>:<br>
              1. <strong>cardreader</strong> (TV Box Quẹt Thẻ USB Đón Trả / Điểm Danh) &amp; 2. <strong>paluzz</strong> (TV Box Cầu Nối Máy Chấm Công Hikvision &amp; FK).<br>
              Nếu cắm cùng mạng LAN với máy tính Server: Cả 2 ứng dụng đều <strong>tự động hiện lên sau vài giây (0 cần cài đặt)</strong>. Nếu đặt ở trường/cơ quan xa: Nhập địa chỉ Server bên dưới vào cài đặt <em>Server Trung Tâm</em> trên Box.
            </p>
            <div id="quickServerUrlBox" class="mono tag tag-info" style="font-size:0.85rem;padding:8px 14px"></div>
          </div>

          <div id="deviceDetailPanel" hidden>
            <div class="panel" style="margin-bottom:16px;display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap">
              <div>
                <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
                  <span id="detCategoryTag" class="tag tag-info">TV BOX</span>
                  <h2 id="detTitle" class="panel-title" style="font-size:1.18rem">Thiết bị</h2>
                  <span id="detSchoolTag" class="tag">📁 Nhóm</span>
                  <span id="detCustomTagBadge" class="tag tag-info" hidden>🏷 Vị trí</span>
                  <span id="detOnlineTag" class="tag tag-ok">Trực tuyến</span>
                  <span id="detPendingSyncTag" class="tag tag-warn" hidden>Đang chờ thiết bị nhận cấu hình mới</span>
                </div>
                <p id="detSubMeta" class="panel-sub mono" style="margin-top:4px"></p>
              </div>
              <div style="display:flex;gap:8px;flex-wrap:wrap">
                <button id="btnOpenClassifyCurrent" type="button" class="btn btn-sm btn-secondary">✎ Đặt Tên &amp; Phân Loại</button>
                <a id="btnOpenDirectLanUrl" href="#" target="_blank" rel="noopener" class="btn btn-sm btn-outline" hidden title="Mở trực tiếp địa chỉ Localhost LAN của thiết bị (khi đang cùng mạng LAN)">🏠 Mở Localhost LAN</a>
                <button id="btnOpenFullPaluzzConsole" type="button" class="btn btn-sm btn-accent" title="Mở nguyên vẹn giao diện Localhost riêng của thiết bị này từ xa qua Web Tổng">🌐 Mở Web Riêng Từ Xa</button>
                <button id="btnDeleteDevice" type="button" class="btn btn-sm btn-danger">Xóa khỏi danh sách</button>
              </div>
            </div>

            <!-- PHÂN LOẠI 1: GIAO DIỆN ĐIỀU KHIỂN DÀNH RIÊNG CHO TV BOX QUẸT THẺ (TV_BOX) -->
            <div id="tvBoxDetailSection" class="detail-grid">
              <!-- Cột trái: Màn hình trực tiếp + Thao tác chính + Tài khoản -->
              <div class="stack">
                <div class="panel">
                  <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">
                    <div>
                      <h3 class="panel-title">Hình Ảnh Trực Tiếp Trên TV</h3>
                      <p class="panel-sub">Chỉ truyền ảnh khi bạn đang mở xem máy này (tiết kiệm mạng)</p>
                    </div>
                    <div style="display:flex;align-items:center;gap:10px">
                      <label style="font-size:0.8rem;display:inline-flex;align-items:center;gap:6px;cursor:pointer">
                        <input id="chkRemoteTap" type="checkbox"> Chạm ảnh để click TV
                      </label>
                      <button id="btnForceShot" type="button" class="btn btn-sm btn-outline">Chụp mới</button>
                    </div>
                  </div>

                  <div id="remotePreviewBox" class="preview-box">
                    <img id="remotePreviewImg" class="preview-img" alt="Màn hình TV Box từ xa" hidden draggable="false">
                    <div id="remotePreviewEmpty" class="preview-empty">Đang yêu cầu hình ảnh trực tiếp từ TV Box...</div>
                    <span id="remotePreviewHud" class="preview-hud" hidden>Trực tiếp</span>
                  </div>

                  <div class="status-bar">
                    <span id="detScreenBadge" class="tag">Màn hình: —</span>
                    <span id="detLoginBadge" class="tag">Tài khoản: —</span>
                    <span id="detUsbBadge" class="tag tag-ok">USB: 0 đầu đọc</span>
                    <span id="detOfflineCardBadge" class="tag tag-warn" hidden>Lưu tạm: 0 thẻ</span>
                  </div>

                  <div class="btn-grid-2">
                    <button type="button" class="btn btn-primary" data-dev-action="connect_now">Mở màn hình Đón Trả</button>
                    <button type="button" class="btn btn-secondary" data-dev-action="relogin">Đăng nhập lại</button>
                    <button type="button" class="btn btn-secondary" data-dev-action="reload">Tải lại trang Web</button>
                    <button type="button" class="btn btn-secondary" data-dev-action="open_settings">Về màn Cài đặt trên TV</button>
                  </div>
                </div>

                <!-- Cấu hình Tài khoản & Trường học từ xa (Lưu được kể cả khi Box đang tắt điện!) -->
                <div class="panel">
                  <h3 class="panel-title">Cấu Hình Tài Khoản &amp; Định Danh Từ Xa</h3>
                  <p class="panel-sub" style="margin-bottom:12px">Cập nhật từ nhà — Nếu Box ở trường đang tắt điện, Server sẽ giữ cấu hình và tự nạp ngay khi Box bật lại</p>
                  <form id="remoteConfigForm">
                    <div class="form-grid-2">
                      <div class="field">
                        <label class="label" for="rcSchoolGroup">Tên Trường / Khu vực</label>
                        <input id="rcSchoolGroup" class="input" type="text" placeholder="VD: Trường MN Thần Khê">
                      </div>
                      <div class="field">
                        <label class="label" for="rcDeviceName">Tên TV Box (vị trí cổng)</label>
                        <input id="rcDeviceName" class="input" type="text" placeholder="VD: TV Box Cổng Chính">
                      </div>
                    </div>
                    <div class="form-grid-2">
                      <div class="field">
                        <label class="label" for="rcTargetUrl">Hệ thống Web</label>
                        <select id="rcTargetUrl" class="input">
                          <option value="https://dontrahs.com">Đón Trả — dontrahs.com (Mặc định)</option>
                          <option value="https://diemdanhhs.com">Điểm Danh — diemdanhhs.com</option>
                          <option value="https://paluzz.com">PALUZZ — paluzz.com</option>
                        </select>
                      </div>
                      <div class="field">
                        <label class="label" for="rcAutoRoute">Trang tự mở sau đăng nhập</label>
                        <select id="rcAutoRoute" class="input">
                          <option value="/check-in-out">Quẹt thẻ (/check-in-out)</option>
                          <option value="/tin-hieu-toan-truong">Tín hiệu toàn trường</option>
                          <option value="/tin-hieu-don-tra">Tín hiệu đón trả / điểm danh</option>
                          <option value="/danh-sach-don-tra">Danh sách đón trả / điểm danh</option>
                          <option value="/trang-thai-don-tra">Trạng thái sĩ số</option>
                          <option value="">Trang mặc định của hệ thống</option>
                        </select>
                      </div>
                    </div>
                    <div class="form-grid-2">
                      <div class="field">
                        <label class="label" for="rcUsername">Tài khoản đăng nhập Web</label>
                        <input id="rcUsername" class="input" type="text" placeholder="Nhập tài khoản trường...">
                      </div>
                      <div class="field">
                        <label class="label" for="rcPassword">Mật khẩu Web</label>
                        <input id="rcPassword" class="input" type="password" placeholder="Bỏ trống nếu giữ mật khẩu cũ">
                      </div>
                    </div>
                    <div class="form-grid-2">
                      <div class="field">
                        <label class="label" for="rcNewPin">Khóa PIN cổng LAN tại trường (tùy chọn)</label>
                        <input id="rcNewPin" class="input" type="password" placeholder="Bỏ trống nếu không đổi">
                      </div>
                      <div class="field">
                        <label class="label" for="rcCountdown">Đếm ngược màn chờ (giây)</label>
                        <input id="rcCountdown" class="input" type="number" min="3" max="300" value="30">
                      </div>
                    </div>
                    <label style="font-size:0.8rem;display:flex;align-items:center;gap:8px;margin:6px 0 8px;cursor:pointer">
                      <input id="rcWatchdog" type="checkbox" checked> Tự đưa màn hình Đón Trả nổi lên lại sau 18s nếu bị bấm nhầm nút Home
                    </label>
                    <label style="font-size:0.8rem;display:flex;align-items:center;gap:8px;margin:0 0 14px;cursor:pointer">
                      <input id="rcAutoOta" type="checkbox" checked> Tự động tải &amp; cài đặt bản mới khi GitHub có bản phát hành mới
                    </label>
                    <div class="btn-grid-2">
                      <button type="submit" class="btn btn-primary">Lưu &amp; Mở Ngay Trên TV Box</button>
                      <button id="btnSaveConfigQuiet" type="button" class="btn btn-secondary">Chỉ lưu cấu hình</button>
                    </div>
                  </form>
                </div>
              </div>

              <!-- Cột phải: Đổi nhanh hệ thống/trang + Quẹt thẻ thử + Remote D-Pad + OTA GitHub + Nhật ký -->
              <div class="stack">
                <div class="panel">
                  <h3 class="panel-title">Chuyển Nhanh Hệ Thống &amp; Trang Hiển Thị</h3>
                  <p class="panel-sub" style="margin-bottom:10px">Bấm 1 chạm để đổi trực tiếp màn hình TV tại trường</p>
                  <div class="segmented-3">
                    <button type="button" class="seg-btn" data-quick-domain="https://dontrahs.com">
                      <span>Đón Trả</span><span class="seg-sub">dontrahs.com</span>
                    </button>
                    <button type="button" class="seg-btn" data-quick-domain="https://diemdanhhs.com">
                      <span>Điểm Danh</span><span class="seg-sub">diemdanhhs.com</span>
                    </button>
                    <button type="button" class="seg-btn" data-quick-domain="https://paluzz.com">
                      <span>PALUZZ</span><span class="seg-sub">paluzz.com</span>
                    </button>
                  </div>
                  <div id="quickRouteGrid" class="route-grid"></div>
                </div>

                <div class="panel">
                  <h3 class="panel-title">Quẹt Thẻ Thử Từ Xa &amp; Điều Khiển TV</h3>
                  <form id="remoteCardForm" class="row-form" style="margin-top:10px">
                    <input id="remoteCardInput" class="input" type="text" placeholder="Nhập mã thẻ học sinh để test từ xa...">
                    <button type="submit" class="btn btn-primary">Gửi mã thẻ</button>
                  </form>

                  <div style="margin-top:14px;display:grid;grid-template-columns:auto 1fr;gap:14px;align-items:center">
                    <div class="dpad">
                      <span></span>
                      <button type="button" class="btn btn-secondary btn-sm" data-rkey="UP">Lên</button>
                      <span></span>
                      <button type="button" class="btn btn-secondary btn-sm" data-rkey="LEFT">Trái</button>
                      <button type="button" class="btn btn-primary btn-sm" data-rkey="ENTER">OK</button>
                      <button type="button" class="btn btn-secondary btn-sm" data-rkey="RIGHT">Phải</button>
                      <span></span>
                      <button type="button" class="btn btn-secondary btn-sm" data-rkey="DOWN">Xuống</button>
                      <span></span>
                    </div>
                    <div class="stack" style="gap:8px">
                      <div class="btn-grid-2">
                        <button type="button" class="btn btn-secondary btn-sm" data-rkey="BACK">Phím Back</button>
                        <button type="button" class="btn btn-secondary btn-sm" data-dev-action="back">Lùi trang Web</button>
                        <button type="button" class="btn btn-secondary btn-sm" data-rscroll="-350">Cuộn lên</button>
                        <button type="button" class="btn btn-secondary btn-sm" data-rscroll="350">Cuộn xuống</button>
                      </div>
                      <div class="btn-grid-3">
                        <button type="button" class="btn btn-outline btn-sm" data-rzoom="85">Chữ Nhỏ</button>
                        <button type="button" class="btn btn-outline btn-sm" data-rzoom="100">Chữ Chuẩn</button>
                        <button type="button" class="btn btn-outline btn-sm" data-rzoom="120">Chữ Lớn</button>
                      </div>
                    </div>
                  </div>

                  <div class="btn-grid-2" style="margin-top:12px">
                    <button type="button" class="btn btn-accent btn-sm" data-dev-action="sync_offline_now">🔄 Đẩy Bù Thẻ Offline Ngay</button>
                    <button id="btnRemoteExportOfflineCsv" type="button" class="btn btn-secondary btn-sm">📥 Tải CSV Thẻ Offline</button>
                    <button type="button" class="btn btn-secondary btn-sm" data-dev-action="clear_ram_soft">🧹 Dọn RAM Mượt (Giữ Phiên)</button>
                    <button type="button" class="btn btn-secondary btn-sm" data-dev-action="hard_reload">Xóa Cache &amp; Tải lại</button>
                  </div>
                  <div style="margin-top:8px">
                    <button type="button" class="btn btn-danger btn-sm" style="width:100%" data-dev-action="logout_web">Đăng xuất Web trên TV</button>
                  </div>
                </div>

                <div class="panel">
                  <div style="display:flex;justify-content:space-between;align-items:center">
                    <h3 class="panel-title">Cập Nhật APK Từ Xa Qua GitHub</h3>
                    <span id="detOtaTag" class="tag">IDLE</span>
                  </div>
                  <p id="detOtaMsg" class="panel-sub" style="margin:6px 0 10px">Kiểm tra và nâng cấp APK từ xa không cần đến trường</p>
                  <div class="btn-grid-2">
                    <button id="btnRemoteCheckOta" type="button" class="btn btn-secondary btn-sm">Kiểm tra bản mới</button>
                    <button id="btnRemoteInstallOta" type="button" class="btn btn-accent btn-sm">Cập nhật APK ngay</button>
                  </div>
                </div>

                <div class="panel">
                  <div style="display:flex;justify-content:space-between;align-items:center">
                    <h3 class="panel-title">Nhật Ký Hoạt Động Của TV Box</h3>
                    <button type="button" class="btn btn-outline btn-sm" data-dev-action="clear_logs">Xóa log</button>
                  </div>
                  <div id="detLogs" class="log-box mono"></div>
                </div>
              </div>
            </div>

            <!-- PHÂN LOẠI 2: GIAO DIỆN ĐIỀU KHIỂN DÀNH RIÊNG CHO TV BOX MÁY CHẤM CÔNG (paluzz — Hikvision & FKAttend) -->
            <div id="chamCongDetailSection" class="detail-grid" hidden>
              <!-- Cột trái: Màn hình TV Box trực tiếp + D-Pad + Trực 24/7 + Chuyển chế độ + Tài khoản đơn vị -->
              <div class="stack">
                <div class="panel">
                  <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">
                    <div>
                      <h3 class="panel-title">Màn Hình Trực Tiếp TV Box Chấm Công (paluzz)</h3>
                      <p class="panel-sub">Chạm trực tiếp lên hình hoặc dùng phím D-Pad để điều khiển TV Box từ nhà</p>
                    </div>
                    <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap">
                      <label style="font-size:0.8rem;display:inline-flex;align-items:center;gap:6px;cursor:pointer">
                        <input id="chkCcRemoteTap" type="checkbox" checked> Chạm ảnh để click TV
                      </label>
                      <button id="btnCcForceShot" type="button" class="btn btn-sm btn-outline">Chụp mới</button>
                    </div>
                  </div>

                  <div id="ccPreviewBox" class="preview-box is-touchable">
                    <img id="ccPreviewImg" class="preview-img" alt="Màn hình TV Box Chấm Công paluzz" hidden draggable="false">
                    <div id="ccPreviewEmpty" class="preview-empty">Đang yêu cầu khung hình trực tiếp từ TV Box Chấm Công...</div>
                    <span id="ccPreviewHud" class="preview-hud" hidden>Trực tiếp</span>
                  </div>

                  <div class="status-bar">
                    <span id="ccRunningBadge" class="tag">Trạng thái: —</span>
                    <span id="ccEditionBadge" class="tag tag-info">Chế độ: —</span>
                    <span id="ccOrgBadge" class="tag">Đơn vị: —</span>
                    <span id="ccTerminalsBadge" class="tag tag-ok">Máy chấm LAN: 0/0</span>
                    <span id="ccTodayBadge" class="tag tag-info">Hôm nay: 0 lượt</span>
                  </div>

                  <div class="btn-grid-2">
                    <button id="btnCcStart" type="button" class="btn btn-accent">▶ Bắt Đầu Trực 24/7</button>
                    <button id="btnCcStop" type="button" class="btn btn-danger">⏸ Tạm Dừng Trực</button>
                    <button id="btnCcScanLan" type="button" class="btn btn-primary">🔍 Quét &amp; Nối LAN (Hik + FK)</button>
                    <button id="btnCcReconnectAll" type="button" class="btn btn-secondary">🔌 Nối Lại Toàn Bộ Máy</button>
                  </div>

                  <div style="margin-top:12px;padding-top:12px;border-top:1px solid var(--border);display:grid;grid-template-columns:auto 1fr;gap:12px;align-items:center">
                    <div class="dpad">
                      <span></span>
                      <button type="button" class="btn btn-secondary btn-sm" data-cc-rkey="DPAD_UP">Lên</button>
                      <span></span>
                      <button type="button" class="btn btn-secondary btn-sm" data-cc-rkey="DPAD_LEFT">Trái</button>
                      <button type="button" class="btn btn-primary btn-sm" data-cc-rkey="DPAD_CENTER">OK</button>
                      <button type="button" class="btn btn-secondary btn-sm" data-cc-rkey="DPAD_RIGHT">Phải</button>
                      <span></span>
                      <button type="button" class="btn btn-secondary btn-sm" data-cc-rkey="DPAD_DOWN">Xuống</button>
                      <span></span>
                    </div>
                    <div class="stack" style="gap:8px">
                      <div class="btn-grid-2">
                        <button type="button" class="btn btn-secondary btn-sm" data-cc-rkey="BACK">Quay lại (Back)</button>
                        <button type="button" class="btn btn-secondary btn-sm" data-cc-sys="open_app">Đưa App lên TV</button>
                        <button type="button" class="btn btn-secondary btn-sm" data-cc-sys="open_wifi">Mở Wi-Fi TV</button>
                        <button type="button" class="btn btn-secondary btn-sm" data-cc-sys="open_settings">Cài đặt Android</button>
                      </div>
                      <button id="btnOpenFullPaluzzConsole2" type="button" class="btn btn-accent btn-sm">🎛 Mở Toàn Bộ Giao Diện 5 Phân Khu Gốc Của Box (Hikvision / Khuôn Mặt / Word)</button>
                    </div>
                  </div>
                </div>

                <div class="panel">
                  <h3 class="panel-title">Chế Độ Phần Mềm &amp; Tài Khoản Đơn Vị Từ Xa</h3>
                  <p class="panel-sub" style="margin-bottom:10px">Đổi chế độ (PALUZZ / Điểm danh / Đón trả) và tài khoản từ nhà — Nếu Box đang tắt điện, Server giữ cấu hình và tự nạp ngay khi Box bật lại</p>
                  <div class="segmented-3">
                    <button type="button" class="seg-btn" data-cc-mode="PALUZZ">
                      <span>PALUZZ Cơ Quan</span><span class="seg-sub">api.paluzz.com</span>
                    </button>
                    <button type="button" class="seg-btn" data-cc-mode="DIEMDANH">
                      <span>Điểm Danh HS</span><span class="seg-sub">api.diemdanhhs.com</span>
                    </button>
                    <button type="button" class="seg-btn" data-cc-mode="DONTRA">
                      <span>Đón Trả HS</span><span class="seg-sub">api.dontrahs.com</span>
                    </button>
                  </div>
                  <form id="ccConfigForm">
                    <div class="form-grid-2">
                      <div class="field">
                        <label class="label" for="ccSchoolGroup">Tên Nhóm Trường / Cơ Quan</label>
                        <input id="ccSchoolGroup" class="input" type="text" placeholder="VD: Trường TH Đông Hưng / Công ty A">
                      </div>
                      <div class="field">
                        <label class="label" for="ccDeviceName">Tên Hiển Thị TV Box</label>
                        <input id="ccDeviceName" class="input" type="text" placeholder="VD: TV Box Chấm Công Cổng 1">
                      </div>
                    </div>
                    <div class="form-grid-2">
                      <div class="field">
                        <label class="label" for="ccAppMode">Chế độ hoạt động</label>
                        <select id="ccAppMode" class="input">
                          <option value="PALUZZ">PALUZZ Cơ quan (api.paluzz.com)</option>
                          <option value="DIEMDANH">Điểm danh HS (api.diemdanhhs.com)</option>
                          <option value="DONTRA">Đón trả HS (api.dontrahs.com)</option>
                        </select>
                      </div>
                      <div class="field">
                        <label class="label" for="ccUsername">Tài khoản đăng nhập hệ thống</label>
                        <input id="ccUsername" class="input" type="text" placeholder="Nhập tài khoản đơn vị...">
                      </div>
                    </div>
                    <div class="field">
                      <label class="label" for="ccPassword">Mật khẩu hệ thống</label>
                      <input id="ccPassword" class="input" type="password" placeholder="Bỏ trống nếu giữ mật khẩu cũ">
                    </div>
                    <label style="font-size:0.8rem;display:flex;align-items:center;gap:8px;margin:4px 0 10px;cursor:pointer">
                      <input id="ccAutoOta" type="checkbox" checked> Tự động tải &amp; cài đặt bản mới khi GitHub (paluzz) có bản phát hành mới
                    </label>
                    <div class="btn-grid-2" style="margin-top:6px">
                      <button type="submit" class="btn btn-primary">Lưu &amp; Bắt Đầu Trực 24/7</button>
                      <button id="btnCcSaveQuiet" type="button" class="btn btn-secondary">Chỉ lưu cấu hình</button>
                    </div>
                  </form>
                </div>
              </div>

              <!-- Cột phải: Máy chấm công Hikvision + FKAttend + Đồng bộ nhân sự + Đọc/Xóa người + OTA paluzz + Nhật ký -->
              <div class="stack">
                <div class="panel">
                  <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">
                    <div>
                      <h3 class="panel-title">Danh Sách Máy Chấm Công (Hikvision &amp; FK)</h3>
                      <p class="panel-sub">Các máy nhận diện khuôn mặt Hikvision (cổng 80/443) &amp; vân tay/thẻ FK (cổng 5005) nối vào TV Box</p>
                    </div>
                  </div>

                  <div id="ccTerminalsList" class="stack" style="gap:8px;margin:12px 0"></div>

                  <form id="ccAddTerminalForm" style="border-top:1px solid var(--border);padding-top:12px">
                    <div class="label" style="margin-bottom:8px">＋ Thêm Máy Chấm Công Mới Vào TV Box Từ Xa:</div>
                    <div class="form-grid-2" style="margin-bottom:8px">
                      <select id="ccNewTermProto" class="input">
                        <option value="HIKVISION">Hikvision ISAPI (Khuôn mặt/Thẻ - cổng 80)</option>
                        <option value="FK">Máy FKAttend (Vân tay/Thẻ - cổng 5005)</option>
                      </select>
                      <input id="ccNewTermName" class="input" type="text" placeholder="Tên gọi (VD: Cổng chính)">
                    </div>
                    <div style="display:grid;grid-template-columns:1.3fr 90px 1fr auto;gap:8px;align-items:center">
                      <input id="ccNewTermIp" class="input mono" type="text" placeholder="IP (VD: 192.168.1.8)" required>
                      <input id="ccNewTermPort" class="input mono" type="number" value="80" min="1" max="65535">
                      <input id="ccNewTermHikPass" class="input" type="password" placeholder="MK Hikvision (nếu có)">
                      <button type="submit" class="btn btn-primary btn-sm">Thêm &amp; Nối</button>
                    </div>
                  </form>
                </div>

                <div class="panel">
                  <h3 class="panel-title">Đồng Bộ Nhân Sự &amp; Người Dùng Trên Máy Chấm</h3>
                  <p class="panel-sub" style="margin-bottom:10px">Đẩy nhân sự / học sinh &amp; ảnh mặt từ Web tổng xuống máy chấm công hoặc kiểm tra người đang lưu trên máy</p>
                  <div class="field">
                    <label class="label" for="ccTargetTerminalSelect">Chọn máy chấm công đích</label>
                    <select id="ccTargetTerminalSelect" class="input">
                      <option value="ALL">Tất cả máy chấm đang kết nối</option>
                    </select>
                  </div>
                  <div class="btn-grid-2">
                    <button id="btnCcPushMembers" type="button" class="btn btn-accent btn-sm">📥 Đồng Bộ Nhân Sự Ngay</button>
                    <button id="btnCcReadUsers" type="button" class="btn btn-secondary btn-sm">📋 Đọc Người Dùng Trên Máy</button>
                  </div>
                  <p id="ccLastPushSummary" class="panel-sub" style="margin-top:8px;color:var(--ok-text)" hidden></p>

                  <div id="ccDeviceUsersWrap" style="margin-top:12px;border-top:1px solid var(--border);padding-top:10px" hidden>
                    <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:8px">
                      <span id="ccDeviceUsersTitle" class="label" style="color:var(--info-text)">Danh sách trên máy</span>
                      <input id="ccUserSearchInput" class="input" style="max-width:220px;min-height:32px;padding:4px 8px;font-size:0.78rem" type="text" placeholder="Tìm mã hoặc tên...">
                    </div>
                    <div id="ccDeviceUsersList" class="log-box mono" style="max-height:220px"></div>
                  </div>
                </div>

                <div class="panel">
                  <div style="display:flex;justify-content:space-between;align-items:center">
                    <h3 class="panel-title">Cập Nhật OTA Từ GitHub (danhhoa20005/paluzz)</h3>
                    <span id="ccOtaTag" class="tag">OTA</span>
                  </div>
                  <p id="ccOtaMsg" class="panel-sub" style="margin:6px 0 10px">Kiểm tra và nâng cấp APK từ xa cho TV Box Chấm Công</p>
                  <div class="btn-grid-2">
                    <button id="btnCcCheckOta" type="button" class="btn btn-secondary btn-sm">Kiểm tra bản mới</button>
                    <button id="btnCcInstallOta" type="button" class="btn btn-accent btn-sm">Tải &amp; Cài APK OTA</button>
                  </div>
                </div>

                <div class="panel">
                  <div style="display:flex;justify-content:space-between;align-items:center">
                    <h3 class="panel-title">Nhật Ký Chấm Công Trực Tiếp 24/7</h3>
                    <button id="btnCcClearLogs" type="button" class="btn btn-outline btn-sm">Xóa log</button>
                  </div>
                  <div id="ccLogs" class="log-box mono"></div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      <!-- TAB 2: CHỌN THIẾT BỊ THEO TÊN & ĐIỀU KHIỂN NHIỀU MÁY THEO 2 PHÂN LOẠI TÁCH BIỆT -->
      <section id="main-tab-batch" hidden>
        <div class="panel" style="margin-bottom:16px">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;margin-bottom:10px">
            <div>
              <h2 class="panel-title">Chia Nhóm &amp; Tích Chọn Từng Thiết Bị Theo Tên</h2>
              <p class="panel-sub">Tích chọn chính xác từng máy theo tên (hoặc bấm chọn nhanh cả nhóm phân loại) — bạn luôn nhìn thấy rõ những máy nào sẽ nhận lệnh</p>
            </div>
            <div style="display:flex;gap:7px;flex-wrap:wrap">
              <button id="btnBatchSelectAll" type="button" class="btn btn-sm btn-secondary">☑ Chọn tất cả</button>
              <button id="btnBatchSelectOnline" type="button" class="btn btn-sm btn-secondary">🟢 Chỉ chọn máy Online</button>
              <button id="btnBatchClearSelection" type="button" class="btn btn-sm btn-outline">☐ Bỏ chọn hết</button>
            </div>
          </div>

          <div style="display:grid;grid-template-columns:minmax(220px,1fr) 2fr;gap:12px;align-items:center;flex-wrap:wrap">
            <input id="batchSearchInput" class="input" style="min-height:38px" type="text" placeholder="🔍 Lọc nhanh tên thiết bị, nhóm, vị trí, IP...">
            <div>
              <span class="label" style="font-size:0.73rem">Bấm để tích chọn / bỏ chọn nhanh cả 1 nhóm phân loại:</span>
              <div id="batchGroupQuickBar" class="chip-strip" style="margin:4px 0 0"></div>
            </div>
          </div>

          <!-- Gán Nhóm Phân Loại & Nhãn Vị Trí Hàng Loạt Cho Các Máy Đang Tích Chọn -->
          <div style="margin-top:12px;padding-top:12px;border-top:1px solid var(--border);display:flex;gap:8px;align-items:center;flex-wrap:wrap">
            <span class="label" style="color:var(--info-text)">🏷 Phân loại nhanh các máy đang tích chọn:</span>
            <input id="batchAssignGroupInput" list="existingGroupsDatalist" class="input" style="max-width:240px;min-height:36px" type="text" placeholder="Nhập tên Nhóm / Trường (VD: MN Thần Khê)">
            <input id="batchAssignTagInput" class="input" style="max-width:190px;min-height:36px" type="text" placeholder="Nhãn vị trí (VD: Cổng Chính)">
            <button id="btnBatchAssignGroup" type="button" class="btn btn-sm btn-primary">Lưu Phân Loại Cho Máy Đã Tích</button>
          </div>
          <select id="batchScopeSelect" hidden><option value="ALL">ALL</option></select>
        </div>

        <div class="detail-grid">
          <!-- KHỐI 1: DANH SÁCH CHỌN THEO TÊN & ĐIỀU KHIỂN BOX QUẸT THẺ (cardreader) -->
          <div class="panel">
            <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:6px">
              <span class="tag tag-info">PHÂN LOẠI 1: BOX QUẸT THẺ (cardreader)</span>
              <div style="display:flex;gap:6px">
                <button id="btnSelectAllTvCol" type="button" class="dev-mini-btn">Chọn hết cột này</button>
                <button id="btnClearTvCol" type="button" class="dev-mini-btn">Bỏ chọn</button>
              </div>
            </div>
            <h2 class="panel-title">Chọn Từng Box Quẹt Thẻ Theo Tên</h2>
            <p class="panel-sub" style="margin-bottom:10px">Tích vào các Box cardreader bạn muốn điều khiển hoặc gán tài khoản:</p>

            <div id="batchTvChecklist" class="batch-checklist"></div>
            <div id="batchTvSelectedSummary" class="selected-summary-box">Chưa chọn Box Quẹt Thẻ nào.</div>

            <div class="btn-grid-2" style="margin-bottom:18px">
              <button id="btnBatchConnectAll" type="button" class="btn btn-primary">Mở màn hình Đón Trả các máy đã chọn</button>
              <button id="btnBatchReloadAll" type="button" class="btn btn-secondary">Tải lại trang Web các máy đã chọn</button>
              <button id="btnBatchSyncOfflineAll" type="button" class="btn btn-accent">🔄 Đẩy bù thẻ Offline các máy đã chọn</button>
              <button id="btnBatchClearRamAll" type="button" class="btn btn-secondary">🧹 Dọn RAM mượt các máy đã chọn</button>
              <button id="btnBatchCheckOtaAll" type="button" class="btn btn-secondary">Kiểm tra OTA các máy đã chọn</button>
              <button id="btnBatchInstallOtaAll" type="button" class="btn btn-accent">Tải &amp; Cập nhật APK các máy đã chọn</button>
            </div>

            <hr style="border:none;border-top:1px solid var(--border);margin:16px 0">
            <h3 class="panel-title" style="margin-bottom:10px">Gán Tài Khoản / Hệ Thống Web Cho Các Box cardreader Đã Chọn</h3>
            <form id="batchConfigForm">
              <div class="form-grid-2">
                <div class="field">
                  <label class="label" for="bcTargetUrl">Hệ thống Web</label>
                  <select id="bcTargetUrl" class="input">
                    <option value="https://dontrahs.com">Đón Trả — dontrahs.com</option>
                    <option value="https://diemdanhhs.com">Điểm Danh — diemdanhhs.com</option>
                    <option value="https://paluzz.com">PALUZZ — paluzz.com</option>
                  </select>
                </div>
                <div class="field">
                  <label class="label" for="bcAutoRoute">Trang hiển thị mặc định</label>
                  <select id="bcAutoRoute" class="input">
                    <option value="/check-in-out">Quẹt thẻ (/check-in-out)</option>
                    <option value="/tin-hieu-toan-truong">Tín hiệu toàn trường</option>
                    <option value="/tin-hieu-don-tra">Tín hiệu đón trả / điểm danh</option>
                  </select>
                </div>
              </div>
              <div class="form-grid-2">
                <div class="field">
                  <label class="label" for="bcUsername">Tài khoản trường (bỏ trống nếu không đổi)</label>
                  <input id="bcUsername" class="input" type="text" placeholder="Tài khoản Web...">
                </div>
                <div class="field">
                  <label class="label" for="bcPassword">Mật khẩu (bỏ trống nếu giữ nguyên)</label>
                  <input id="bcPassword" class="input" type="password" placeholder="Mật khẩu...">
                </div>
              </div>
              <button type="submit" class="btn btn-primary">Áp dụng cho các Box cardreader đã chọn &amp; Mở ngay</button>
            </form>
          </div>

          <!-- KHỐI 2: DANH SÁCH CHỌN THEO TÊN & ĐIỀU KHIỂN BOX MÁY CHẤM CÔNG (paluzz) -->
          <div class="panel">
            <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:6px">
              <span class="tag tag-ok">PHÂN LOẠI 2: BOX MÁY CHẤM CÔNG (paluzz)</span>
              <div style="display:flex;gap:6px">
                <button id="btnSelectAllPzCol" type="button" class="dev-mini-btn">Chọn hết cột này</button>
                <button id="btnClearPzCol" type="button" class="dev-mini-btn">Bỏ chọn</button>
              </div>
            </div>
            <h2 class="panel-title">Chọn Từng Box Máy Chấm Công Theo Tên</h2>
            <p class="panel-sub" style="margin-bottom:10px">Tích vào các Box paluzz (Hikvision &amp; FKAttend) bạn muốn điều khiển:</p>

            <div id="batchPzChecklist" class="batch-checklist"></div>
            <div id="batchPzSelectedSummary" class="selected-summary-box">Chưa chọn Box Máy Chấm Công nào.</div>

            <div class="btn-grid-2" style="margin-bottom:18px">
              <button id="btnBatchCcStartAll" type="button" class="btn btn-accent">▶ Bắt đầu trực 24/7 các máy đã chọn</button>
              <button id="btnBatchCcStopAll" type="button" class="btn btn-danger">⏸ Tạm dừng trực các máy đã chọn</button>
              <button id="btnBatchCcScanAll" type="button" class="btn btn-primary">🔍 Quét &amp; nối LAN các máy đã chọn</button>
              <button id="btnBatchCcPushAll" type="button" class="btn btn-secondary">📥 Đồng bộ nhân sự các máy đã chọn</button>
              <button id="btnBatchCcCheckOtaAll" type="button" class="btn btn-secondary">Kiểm tra OTA paluzz các máy đã chọn</button>
              <button id="btnBatchCcInstallOtaAll" type="button" class="btn btn-accent">Tải &amp; Cài OTA paluzz các máy đã chọn</button>
            </div>

            <hr style="border:none;border-top:1px solid var(--border);margin:16px 0">
            <h3 class="panel-title" style="margin-bottom:10px">Gán Chế Độ &amp; Tài Khoản Cho Các Box paluzz Đã Chọn</h3>
            <form id="batchCcConfigForm">
              <div class="field">
                <label class="label" for="bccAppMode">Chế độ hoạt động</label>
                <select id="bccAppMode" class="input">
                  <option value="">Giữ nguyên chế độ hiện tại của từng Box</option>
                  <option value="PALUZZ">PALUZZ Cơ quan (api.paluzz.com)</option>
                  <option value="DIEMDANH">Điểm danh HS (api.diemdanhhs.com)</option>
                  <option value="DONTRA">Đón trả HS (api.dontrahs.com)</option>
                </select>
              </div>
              <div class="form-grid-2">
                <div class="field">
                  <label class="label" for="bccUsername">Tài khoản đơn vị (trống = giữ nguyên)</label>
                  <input id="bccUsername" class="input" type="text" placeholder="Tài khoản trường / cơ quan...">
                </div>
                <div class="field">
                  <label class="label" for="bccPassword">Mật khẩu đơn vị (trống = giữ nguyên)</label>
                  <input id="bccPassword" class="input" type="password" placeholder="Mật khẩu...">
                </div>
              </div>
              <button type="submit" class="btn btn-accent">Áp dụng cho các Box paluzz đã chọn &amp; Trực 24/7</button>
            </form>
          </div>
        </div>
      </section>

      <!-- TAB 3: TRUY CẬP TỪ NHÀ QUA INTERNET & BẢO MẬT ADMIN -->
      <section id="main-tab-remote" hidden>
        <div class="detail-grid">
          <div class="panel">
            <h2 class="panel-title">Cấu Hình Truy Cập Từ Nhà Qua Internet (Xuyên Mọi Modem)</h2>
            <p class="panel-sub" style="margin-bottom:14px">
              Máy tính này đang cắm dây LAN tại văn phòng/trường. Để bạn ngồi ở nhà (hoặc dùng 4G trên điện thoại) điều khiển được tất cả các trường mà không cần mở port modem:
            </p>

            <div class="panel" style="background:var(--surface-2);margin-bottom:14px">
              <div class="label">Địa chỉ kết nối trong cùng mạng dây LAN / Wi-Fi hiện tại:</div>
              <div id="infoLanUrls" class="mono" style="font-weight:700;margin-top:4px;color:var(--info-text)"></div>
              <div class="label" style="margin-top:10px">Địa chỉ Internet (Public URL) để truy cập từ nhà &amp; cho TV Box tỉnh xa gọi về:</div>
              <div id="infoPublicUrl" class="mono" style="font-weight:700;margin-top:4px;color:var(--ok-text)">Chưa thiết lập</div>
            </div>

            <form id="serverSettingsForm">
              <div class="field">
                <label class="label" for="ssPublicUrl">Địa chỉ Tên miền cố định của Server (nếu đã trỏ Cloudflare Tunnel / DDNS)</label>
                <input id="ssPublicUrl" class="input mono" type="text" placeholder="VD: https://box.tencongty.com">
              </div>
              <div class="field">
                <label class="label" for="ssTunnelToken">Hoặc dán Cloudflare Named Tunnel Token (tự động chạy ngầm khi mở Server)</label>
                <input id="ssTunnelToken" class="input mono" type="password" placeholder="eyJhIjoi... (Lấy miễn phí trong Cloudflare Zero Trust -> Tunnels)">
              </div>
              <label style="font-size:0.8rem;display:flex;align-items:center;gap:8px;margin:8px 0 14px;cursor:pointer">
                <input id="ssAutoApprove" type="checkbox" checked> Tự động chấp nhận ngay các TV Box biết đúng địa chỉ Server này
              </label>
              <button type="submit" class="btn btn-primary">Lưu Cấu Hình Server &amp; Đồng Bộ Xuống Dàn Box</button>
            </form>

            <hr style="border:none;border-top:1px solid var(--border);margin:18px 0">
            <h3 class="panel-title">Bật Nhanh Cloudflare Tunnel Ngay Trên Máy Tính Này</h3>
            <p id="tunnelStatusText" class="panel-sub" style="margin:6px 0 12px"></p>
            <div class="btn-grid-3">
              <button id="btnStartQuickTunnel" type="button" class="btn btn-accent btn-sm">Bật Link Test Nhanh (0 cần tên miền)</button>
              <button id="btnStartTokenTunnel" type="button" class="btn btn-primary btn-sm">Chạy Tunnel Theo Token Cố Định</button>
              <button id="btnStopTunnel" type="button" class="btn btn-outline btn-sm">Dừng Tunnel</button>
            </div>
            <p class="panel-sub" style="margin-top:10px">
              * Mẹo cài <code>cloudflared</code> 1 lần trên máy tính Server:<br>
              • Windows (PowerShell): <code class="mono">winget install Cloudflare.cloudflared</code><br>
              • macOS: <code class="mono">brew install cloudflared</code> &nbsp;|&nbsp; Ubuntu/Linux: <code class="mono">sudo apt install cloudflared</code>
            </p>
          </div>

          <div class="stack">
            <div class="panel">
              <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:6px">
                <h2 class="panel-title">Tự Động Cập Nhật GitHub Cho Cả 3 (Web Tổng + CardReader + Paluzz)</h2>
                <span id="srvOtaStatusTag" class="tag tag-ok">Tự động OTA</span>
              </div>
              <p class="panel-sub" style="margin-bottom:10px">
                Tự động kiểm tra và nạp bản mới ngay khi bạn đẩy code/APK lên GitHub cho cả <strong>Web Tổng (nhánh <code>server</code>)</strong>, <strong>Box Quẹt Thẻ (<code>cardreader</code>)</strong> và <strong>Box Chấm Công (<code>paluzz</code>)</strong> — có kiểm tra cú pháp &amp; tự khôi phục chống lỗi 100%.
              </p>
              <div class="status-bar" style="margin-top:6px;margin-bottom:10px">
                <span id="srvOtaCurVerBadge" class="tag tag-info mono">Web Tổng: v1.0.28</span>
                <span id="srvOtaLatestVerBadge" class="tag mono">GitHub: —</span>
                <span id="srvOtaCheckedTimeBadge" class="tag">Chưa kiểm tra</span>
              </div>
              <p id="srvOtaMsgText" class="panel-sub" style="margin-bottom:10px;color:var(--ok-text)"></p>

              <label style="font-size:0.82rem;display:flex;align-items:center;gap:8px;margin:8px 0 12px;cursor:pointer;font-weight:600">
                <input id="chkServerAutoOta" type="checkbox" checked>
                Tự động tải &amp; khởi động nóng Web Tổng ngay khi nhánh GitHub <code>server</code> có phiên bản mới (mỗi 15 phút)
              </label>

              <div class="form-grid-2" style="margin-bottom:10px">
                <div class="field" style="margin-bottom:0">
                  <label class="label" for="srvOtaRepoInput">Kho GitHub của Web Tổng</label>
                  <input id="srvOtaRepoInput" class="input mono" type="text" placeholder="danhhoa20005/cardreader">
                </div>
                <div class="field" style="margin-bottom:0">
                  <label class="label" for="srvOtaBranchInput">Nhánh chứa code Server</label>
                  <input id="srvOtaBranchInput" class="input mono" type="text" placeholder="server" value="server">
                </div>
              </div>

              <div class="btn-grid-3" style="margin-bottom:9px">
                <button id="btnSrvOtaCheck" type="button" class="btn btn-secondary btn-sm">🔍 Kiểm tra GitHub</button>
                <button id="btnSrvOtaInstall" type="button" class="btn btn-primary btn-sm">⬇ Cập nhật Web Tổng</button>
                <button id="btnSrvOtaSaveCfg" type="button" class="btn btn-outline btn-sm">Lưu nguồn GitHub</button>
              </div>
              <button id="btnSyncOtaAllThree" type="button" class="btn btn-accent btn-sm" style="width:100%">
                ⚡ Bật Tự Động OTA &amp; Kiểm Tra Bản Mới Đồng Loạt Cho Cả 3 (Web Tổng + Mọi TV Box)
              </button>
            </div>

            <div class="panel">
              <h2 class="panel-title">Chống Sập &amp; Tự Phục Hồi Khi Mất Điện / Khởi Động Lại</h2>
              <p class="panel-sub" style="margin-bottom:10px">
                • Khi máy tính Server này bị tắt điện hoặc mất mạng: <strong>Toàn bộ TV Box ở các trường vẫn hoạt động độc lập 100% bình thường</strong>.<br>
                • Ngay khi máy tính có điện/mạng lại: Server tự phục hồi và mọi TV Box ở các trường tự động kết nối về trong vài giây.
              </p>
              <div class="status-bar" style="margin-top:8px;margin-bottom:12px">
                <span id="infoWatchdogBadge" class="tag tag-ok">Watchdog tự phục hồi: Đang bảo vệ</span>
                <span id="infoAutoStartBadge" class="tag">Tự bật cùng máy tính: Đang kiểm tra...</span>
              </div>
              <div class="btn-grid-2">
                <button id="btnEnableAutoStart" type="button" class="btn btn-accent btn-sm">Bật Tự Khởi Động Cùng Máy Tính</button>
                <button id="btnDisableAutoStart" type="button" class="btn btn-outline btn-sm">Tắt Tự Khởi Động</button>
              </div>
              <p id="infoAutoStartPath" class="panel-sub mono" style="margin-top:8px;word-break:break-all"></p>
            </div>

            <div class="panel">
              <h2 class="panel-title">Sao Lưu, Khôi Phục &amp; Xuất Báo Cáo Excel Toàn Hệ Thống</h2>
              <p class="panel-sub" style="margin-bottom:12px">
                Sao lưu toàn bộ danh sách TV Box, mã ghép nối, nhóm trường, nhãn vị trí &amp; cài đặt Web Tổng ra tệp <code>.json</code> (để chuyển sang máy tính mới trong 3 giây) hoặc xuất bảng kiểm kê <code>.csv</code> mở bằng Excel.
              </p>
              <div class="btn-grid-2" style="margin-bottom:9px">
                <button id="btnExportCentralBackup" type="button" class="btn btn-primary btn-sm">💾 Tải Bản Sao Lưu Web Tổng (.json)</button>
                <button id="btnExportFleetCsv" type="button" class="btn btn-accent btn-sm">📊 Xuất Bảng Thiết Bị Excel (.csv)</button>
              </div>
              <input id="centralBackupFileInput" type="file" accept=".json,application/json" hidden>
              <div class="btn-grid-2">
                <button id="btnImportCentralMerge" type="button" class="btn btn-secondary btn-sm">📂 Khôi Phục Gộp (Giữ máy hiện có)</button>
                <button id="btnImportCentralReplace" type="button" class="btn btn-outline btn-sm">♻ Khôi Phục Toàn Phần (Thay thế)</button>
              </div>
            </div>

            <div class="panel">
              <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:6px">
                <h2 class="panel-title">🔔 Cảnh Báo Sự Cố Toàn Hệ Thống (Telegram / Webhook)</h2>
                <span id="centralAlertStateBadge" class="tag">Đang tắt</span>
              </div>
              <p class="panel-sub" style="margin-bottom:12px">
                Tự động gửi tin nhắn báo động ngay khi bất kỳ trường học / cơ quan nào bị <strong>mất điện / đứt mạng Internet quá số phút quy định</strong> (kể cả khi cả trường sập điện nên TV Box không tự báo được), khi thiết bị kết nối lại, hoặc khi tồn đọng nhiều lượt chờ bù.
              </p>
              <form id="centralAlertsForm">
                <label style="font-size:0.82rem;display:flex;align-items:center;gap:8px;margin-bottom:10px;cursor:pointer;font-weight:600">
                  <input id="caEnabled" type="checkbox"> Bật giám sát 24/7 &amp; gửi tin nhắn báo động tự động
                </label>
                <div class="form-grid-2">
                  <div class="field">
                    <label class="label" for="caTgToken">Telegram Bot Token</label>
                    <input id="caTgToken" class="input mono" type="password" placeholder="123456789:ABC-DEF...">
                  </div>
                  <div class="field">
                    <label class="label" for="caTgChatId">Telegram Chat ID (Nhóm / Cá nhân)</label>
                    <input id="caTgChatId" class="input mono" type="text" placeholder="VD: -100123456789">
                  </div>
                </div>
                <div class="field">
                  <label class="label" for="caWebhookUrl">Hoặc Webhook URL (Zalo / Slack / Discord / Hệ thống riêng)</label>
                  <input id="caWebhookUrl" class="input mono" type="text" placeholder="https://hooks.example.com/...">
                </div>
                <div class="form-grid-2">
                  <div class="field">
                    <label class="label" for="caOfflineMin">Báo mất mạng sau (phút)</label>
                    <input id="caOfflineMin" class="input" type="number" min="1" max="240" value="5">
                  </div>
                  <div class="field">
                    <label class="label" for="caPendingLimit">Báo tồn thẻ Offline từ (lượt)</label>
                    <input id="caPendingLimit" class="input" type="number" min="5" max="2000" value="30">
                  </div>
                </div>
                <label style="font-size:0.8rem;display:flex;align-items:center;gap:8px;margin:2px 0 12px;cursor:pointer">
                  <input id="caNotifyRecovery" type="checkbox" checked> Báo tin khi TV Box ở trường có điện / mạng hoạt động trở lại
                </label>
                <div class="btn-grid-2">
                  <button type="submit" class="btn btn-primary btn-sm">Lưu Cấu Hình Cảnh Báo</button>
                  <button id="btnTestCentralAlert" type="button" class="btn btn-accent btn-sm">📨 Gửi Thử Tin Nhắn Ngay</button>
                </div>
              </form>

              <div style="margin-top:14px;padding-top:12px;border-top:1px solid var(--border)">
                <div style="display:flex;justify-content:space-between;align-items:center;gap:8px">
                  <span class="label" style="color:var(--info-text)">📋 Nhật Ký Sự Kiện Toàn Hệ Thống Gần Đây</span>
                  <button id="btnClearFleetEvents" type="button" class="btn btn-outline btn-sm" style="min-height:28px;padding:3px 9px">Xóa nhật ký</button>
                </div>
                <div id="fleetEventsList" class="log-box mono" style="max-height:180px"></div>
              </div>
            </div>

            <div class="panel">
              <h2 class="panel-title">Đổi Tài Khoản &amp; Mật Khẩu Quản Trị Viên</h2>
              <p class="panel-sub" style="margin-bottom:14px">Bảo vệ trang điều khiển trung tâm khi mở truy cập qua Internet từ nhà</p>
              <form id="changePassForm">
                <div class="field">
                  <label class="label" for="cpUser">Tên đăng nhập Admin</label>
                  <input id="cpUser" class="input" type="text" value="admin" required>
                </div>
                <div class="field">
                  <label class="label" for="cpOld">Mật khẩu hiện tại</label>
                  <input id="cpOld" class="input" type="password" required>
                </div>
                <div class="field">
                  <label class="label" for="cpNew">Mật khẩu mới (tối thiểu 6 ký tự)</label>
                  <input id="cpNew" class="input" type="password" required>
                </div>
                <button type="submit" class="btn btn-primary">Cập Nhật Mật Khẩu Admin</button>
              </form>
            </div>

            <div class="panel">
              <h3 class="panel-title">Khóa Đăng Ký Thiết Bị (Enrollment Key)</h3>
              <p class="panel-sub" style="margin-bottom:8px">Dùng khi muốn khóa chặt chỉ cho phép Box có khóa này mới được tự thêm vào Server:</p>
              <div id="infoEnrollKey" class="mono tag tag-info" style="font-size:0.88rem;padding:8px 12px"></div>
            </div>
          </div>
        </div>
      </section>
    </main>
  </div>

  <datalist id="existingGroupsDatalist"></datalist>

  <!-- MODAL ĐẶT TÊN & PHÂN LOẠI THIẾT BỊ NHANH 1 CHẠM -->
  <div id="classifyModal" class="modal-backdrop" hidden>
    <div class="modal-card" style="max-width:520px">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:6px">
        <h2 class="panel-title">✎ Đặt Tên &amp; Phân Loại Thiết Bị</h2>
        <span id="clsAppTypeBadge" class="tag tag-info">TV BOX</span>
      </div>
      <p id="clsMetaLine" class="panel-sub mono" style="margin-bottom:14px"></p>
      <form id="classifyForm">
        <input id="clsDeviceId" type="hidden">
        <div class="field">
          <label class="label" for="clsDeviceName">1. Tên Thiết Bị (hiển thị rõ để phân biệt từng máy)</label>
          <input id="clsDeviceName" class="input" type="text" placeholder="VD: Cổng Chính Số 1 / Nhà Xe Giáo Viên / Tầng 1 Khu A" required>
        </div>
        <div class="field">
          <label class="label" for="clsSchoolGroup">2. Xếp vào Nhóm Phân Loại / Trường / Cơ Quan (chọn bên dưới hoặc gõ tên nhóm mới)</label>
          <input id="clsSchoolGroup" list="existingGroupsDatalist" class="input" type="text" placeholder="VD: Trường MN Thần Khê / Trường TH Đông Hưng / Công ty A">
          <div id="clsGroupQuickChips" class="chip-strip" style="margin-top:6px"></div>
        </div>
        <div class="field">
          <label class="label" for="clsCustomTag">3. Nhãn Vị Trí / Khu Vực Phụ (tùy chọn để lọc nhanh)</label>
          <input id="clsCustomTag" class="input" type="text" placeholder="VD: Cổng Chính, Cổng Phụ, Phòng Bảo Vệ, Văn Phòng...">
          <div id="clsTagQuickChips" class="chip-strip" style="margin-top:6px">
            <button type="button" class="filter-chip" data-preset-tag="Cổng Chính">Cổng Chính</button>
            <button type="button" class="filter-chip" data-preset-tag="Cổng Phụ">Cổng Phụ</button>
            <button type="button" class="filter-chip" data-preset-tag="Phòng Bảo Vệ">Phòng Bảo Vệ</button>
            <button type="button" class="filter-chip" data-preset-tag="Nhà Xe">Nhà Xe</button>
            <button type="button" class="filter-chip" data-preset-tag="Khu Văn Phòng">Khu Văn Phòng</button>
            <button type="button" class="filter-chip" data-preset-tag="Khối Mầm Non">Khối Mầm Non</button>
            <button type="button" class="filter-chip" data-preset-tag="Khối Tiểu Học">Khối Tiểu Học</button>
          </div>
        </div>
        <div class="field">
          <label class="label" for="clsNotes">4. Ghi chú riêng (tùy chọn)</label>
          <input id="clsNotes" class="input" type="text" placeholder="VD: Cắm chung Switch phòng bảo vệ số 2...">
        </div>
        <div class="btn-grid-2" style="margin-top:12px">
          <button id="btnCloseClassifyModal" type="button" class="btn btn-outline">Đóng</button>
          <button type="submit" class="btn btn-primary">Lưu Tên &amp; Phân Loại</button>
        </div>
      </form>
    </div>
  </div>

  <!-- MODAL GHÉP NỐI TV BOX MỚI BẰNG MÃ 6 SỐ -->
  <div id="pairModal" class="modal-backdrop" hidden>
    <div class="modal-card">
      <h2 class="panel-title">Ghép Nối &amp; Cài Đặt TV Box Mới Bằng Mã 6 Số</h2>
      <p class="panel-sub" style="margin-bottom:14px">Nhập Mã 6 số hiển thị trên màn hình TV Box ở trường để nhận máy và nạp sẵn tài khoản</p>
      <form id="pairForm">
        <div class="field">
          <label class="label" for="pairCodeInput">Mã Ghép Nối 6 Số trên TV (VD: 482-915)</label>
          <input id="pairCodeInput" class="input mono" type="text" placeholder="123-456" required>
        </div>
        <div class="form-grid-2">
          <div class="field">
            <label class="label" for="pairSchoolInput">Tên Trường</label>
            <input id="pairSchoolInput" class="input" type="text" placeholder="VD: Trường MN Thần Khê">
          </div>
          <div class="field">
            <label class="label" for="pairNameInput">Tên Vị Trí Box</label>
            <input id="pairNameInput" class="input" type="text" placeholder="VD: TV Box Cổng 1">
          </div>
        </div>
        <div class="form-grid-2">
          <div class="field">
            <label class="label" for="pairUser">Tài khoản trường (tùy chọn)</label>
            <input id="pairUser" class="input" type="text" placeholder="Tài khoản quẹt thẻ...">
          </div>
          <div class="field">
            <label class="label" for="pairPass">Mật khẩu (tùy chọn)</label>
            <input id="pairPass" class="input" type="password" placeholder="Mật khẩu...">
          </div>
        </div>
        <div class="btn-grid-2" style="margin-top:12px">
          <button id="btnClosePairModal" type="button" class="btn btn-outline">Đóng</button>
          <button type="submit" class="btn btn-primary">Ghép Nối &amp; Mở Ngay</button>
        </div>
      </form>
    </div>
  </div>

  <div id="toastBox" class="toast-box"></div>

  <script>
    (function () {
      'use strict';

      const DOMAIN_ROUTES = {
        'https://dontrahs.com': [
          { path: '/check-in-out', label: 'Quẹt thẻ Đón / Trả', desc: 'Màn hình chính quẹt thẻ cổng trường' },
          { path: '/tin-hieu-toan-truong', label: 'Tín hiệu toàn trường', desc: 'Bảng trực tiếp toàn trường' },
          { path: '/tin-hieu-don-tra', label: 'Tín hiệu đón trả', desc: 'Theo dõi đón trả theo lớp' },
          { path: '/danh-sach-don-tra', label: 'Danh sách đón trả', desc: 'Học sinh đã quẹt hôm nay' },
          { path: '/trang-thai-don-tra', label: 'Trạng thái đón trả', desc: 'Tổng hợp sĩ số đến / về' },
          { path: '/', label: 'Trang chủ', desc: 'Giao diện trang chủ gốc' }
        ],
        'https://diemdanhhs.com': [
          { path: '/check-in-out', label: 'Quẹt thẻ Điểm danh', desc: 'Màn hình chính quẹt thẻ cổng trường' },
          { path: '/tin-hieu-toan-truong', label: 'Tín hiệu toàn trường', desc: 'Bảng trực tiếp toàn trường' },
          { path: '/tin-hieu-diem-danh', label: 'Tín hiệu điểm danh', desc: 'Theo dõi điểm danh theo lớp' },
          { path: '/danh-sach-diem-danh', label: 'Danh sách điểm danh', desc: 'Học sinh đã điểm danh' },
          { path: '/trang-thai-diem-danh', label: 'Trạng thái điểm danh', desc: 'Tổng hợp có mặt / vắng' },
          { path: '/', label: 'Trang chủ', desc: 'Giao diện trang chủ gốc' }
        ],
        'https://paluzz.com': [
          { path: '/check-in-out', label: 'Quẹt thẻ PALUZZ', desc: 'Màn hình chính chờ quẹt thẻ' },
          { path: '/tin-hieu-toan-don-vi', label: 'Tín hiệu toàn đơn vị', desc: 'Bảng hiển thị toàn đơn vị' },
          { path: '/tin-hieu-diem-danh', label: 'Tín hiệu điểm danh', desc: 'Tín hiệu theo lớp / nhóm' },
          { path: '/danh-sach-diem-danh', label: 'Danh sách điểm danh', desc: 'Danh sách đã quẹt trong ngày' },
          { path: '/trang-thai-diem-danh', label: 'Trạng thái điểm danh', desc: 'Tổng hợp chuyên cần' },
          { path: '/', label: 'Trang chủ', desc: 'Giao diện trang chủ PALUZZ' }
        ]
      };

      const state = {
        token: localStorage.getItem('cr_central_token') || '',
        overview: null,
        selectedDeviceId: '',
        mainTab: 'fleet',
        categoryFilter: 'ALL',
        healthFilter: 'ALL',
        schoolFilter: '',
        tagFilter: '',
        groupByMode: localStorage.getItem('cr_group_by_mode') || 'TREE_HOST_SW',
        collapsedGroups: {},
        batchSelectedIds: new Set(),
        batchSelectionInitialized: false,
        batchSearchQuery: '',
        searchQuery: '',
        ccUserFilter: '',
        formDirtyForDevice: '',
        ws: null,
        wsCmdSeq: 1,
        wsCmdWaiters: {},
        shotTimer: null,
        lastBlobUrl: '',
        isFetchingShot: false,
        renderSigs: {}
      };

      function $(id) { return document.getElementById(id); }

      function sigChanged(key, nextSig) {
        if (state.renderSigs[key] === nextSig) return false;
        state.renderSigs[key] = nextSig;
        return true;
      }

      function spawnTapRipple(containerEl, nx, ny) {
        if (!containerEl) return;
        const rp = document.createElement('span');
        rp.className = 'tap-ripple';
        rp.style.left = (nx * 100) + '%';
        rp.style.top = (ny * 100) + '%';
        containerEl.appendChild(rp);
        setTimeout(function () { if (rp.parentNode) rp.parentNode.removeChild(rp); }, 480);
      }

      function toast(msg, isErr) {
        const box = $('toastBox');
        if (!box || !msg) return;
        const el = document.createElement('div');
        el.className = 'toast' + (isErr ? ' is-err' : '');
        el.textContent = msg;
        box.appendChild(el);
        setTimeout(function () { if (el.parentNode) el.parentNode.removeChild(el); }, 3600);
      }

      function authHeaders(isJson) {
        const h = {};
        if (isJson) h['Content-Type'] = 'application/json';
        if (state.token) h['Authorization'] = 'Bearer ' + state.token;
        return h;
      }

      async function api(method, url, body) {
        try {
          const resp = await fetch(url, {
            method: method,
            headers: authHeaders(body !== undefined),
            body: body !== undefined ? JSON.stringify(body) : undefined
          });
          if (resp.status === 401 && !url.includes('/api/auth/login')) {
            showLoginView();
            return null;
          }
          const data = await resp.json().catch(function () { return { ok: false, message: 'Phản hồi không hợp lệ' }; });
          if (!resp.ok || data.ok === false) {
            toast(data.message || ('Lỗi HTTP ' + resp.status), true);
            return null;
          }
          return data;
        } catch (_) {
          toast('Không kết nối được tới máy chủ Trung Tâm.', true);
          return null;
        }
      }

      function showLoginView() {
        $('loginView').hidden = false;
        $('appView').hidden = true;
        if (state.ws) { try { state.ws.close(); } catch (_) {} state.ws = null; }
      }

      function showAppView() {
        $('loginView').hidden = true;
        $('appView').hidden = false;
        connectAdminWebSocket();
        refreshOverview();
      }

      function connectAdminWebSocket() {
        if (state.ws) { try { state.ws.close(); } catch (_) {} }
        const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
        const q = state.token ? ('?session=' + encodeURIComponent(state.token)) : '';
        const ws = new WebSocket(proto + '//' + location.host + '/ws/admin' + q);
        state.ws = ws;

        ws.onopen = function () {
          $('wsLiveBadge').textContent = '⚡ WebSocket 2 Chiều';
          $('wsLiveBadge').className = 'tag tag-ok';
          if (state.selectedDeviceId && state.mainTab === 'fleet') {
            ws.send(JSON.stringify({ type: 'watch_device', deviceId: state.selectedDeviceId }));
          }
        };
        ws.onmessage = function (ev) {
          try {
            const msg = JSON.parse(ev.data);
            if (msg.type === 'admin_cmd_res' && msg.reqId && state.wsCmdWaiters[msg.reqId]) {
              const waiter = state.wsCmdWaiters[msg.reqId];
              clearTimeout(waiter.timer);
              delete state.wsCmdWaiters[msg.reqId];
              waiter.resolve(msg.result || { ok: false, message: 'Không có phản hồi' });
              return;
            }
            if (msg.type === 'overview' && msg.data) {
              applyOverview(msg.data);
            } else if (msg.type === 'device_updated' && msg.device) {
              mergeSingleDevice(msg.device);
            } else if (msg.type === 'screenshot_ready' && msg.deviceId === state.selectedDeviceId) {
              fetchLiveScreenshot();
            } else if (msg.type === 'server_restarting_ota') {
              toast(msg.message || ('⚡ Web Tổng vừa cập nhật lên v' + (msg.version || '') + ' từ GitHub!'));
              setTimeout(refreshOverview, 1200);
            }
          } catch (_) {}
        };
        ws.onclose = function () {
          Object.keys(state.wsCmdWaiters).forEach(function (k) {
            clearTimeout(state.wsCmdWaiters[k].timer);
            state.wsCmdWaiters[k].resolve(undefined);
          });
          state.wsCmdWaiters = {};
          $('wsLiveBadge').textContent = 'Đang nối lại WS...';
          $('wsLiveBadge').className = 'tag tag-warn';
          if (!$('appView').hidden) {
            setTimeout(connectAdminWebSocket, 2500);
          }
        };
      }

      async function refreshOverview() {
        const data = await api('GET', '/api/admin/overview');
        if (data) applyOverview(data);
      }

      function mergeSingleDevice(updatedDev) {
        if (!state.overview || !Array.isArray(state.overview.devices)) {
          refreshOverview();
          return;
        }
        const list = state.overview.devices;
        const idx = list.findIndex(function (d) { return d.deviceId === updatedDev.deviceId; });
        if (idx >= 0) list[idx] = updatedDev;
        else list.unshift(updatedDev);
        recomputeSummaryAndRender();
      }

      function isPaluzzBox(d) {
        if (!d) return false;
        const c = String(d.deviceCategory || '').toUpperCase();
        return c === 'PALUZZ_BOX' || c === 'CHAM_CONG_BOX';
      }

      function recomputeSummaryAndRender() {
        if (!state.overview) return;
        const devs = state.overview.devices || [];
        const tvBoxes = devs.filter(function (d) { return !isPaluzzBox(d); });
        const pzBoxes = devs.filter(function (d) { return isPaluzzBox(d); });
        const prevSum = state.overview.summary || {};
        state.overview.summary = {
          ...prevSum,
          totalDevices: devs.length,
          onlineDevices: devs.filter(function (d) { return d.online; }).length,
          offlineDevices: devs.filter(function (d) { return !d.online; }).length,
          tvBoxTotal: tvBoxes.length,
          tvBoxOnline: tvBoxes.filter(function (d) { return d.online; }).length,
          paluzzBoxTotal: pzBoxes.length,
          paluzzBoxOnline: pzBoxes.filter(function (d) { return d.online; }).length,
          chamCongRunningCount: pzBoxes.filter(function (d) { return d.online && d.attendanceRunning; }).length,
          totalCheckInsToday: pzBoxes.reduce(function (s, d) { return s + (d.totalCheckInsToday || 0); }, 0),
          totalUsbScanners: tvBoxes.reduce(function (s, d) { return s + (d.online ? d.usbScannersCount : 0); }, 0),
          totalFkTerminalsConnected: pzBoxes.reduce(function (s, d) { return s + (d.online ? (d.fkTerminalsConnected || 0) : 0); }, 0),
          totalFkTerminals: pzBoxes.reduce(function (s, d) { return s + (d.fkTerminalsTotal || 0); }, 0),
          totalOfflinePendingCards: tvBoxes.reduce(function (s, d) { return s + d.offlinePendingCards; }, 0) +
            pzBoxes.reduce(function (s, d) { return s + (d.pendingCheckInCount || 0); }, 0)
        };
        renderAll();
      }

      function applyOverview(data) {
        state.overview = data;
        const devs = data.devices || [];
        if (!state.batchSelectionInitialized && devs.length > 0) {
          devs.forEach(function (d) { state.batchSelectedIds.add(d.deviceId); });
          state.batchSelectionInitialized = true;
        } else {
          // Bỏ các ID đã bị xóa
          const validIds = new Set(devs.map(function (d) { return d.deviceId; }));
          Array.from(state.batchSelectedIds).forEach(function (id) {
            if (!validIds.has(id)) state.batchSelectedIds.delete(id);
          });
        }
        if (!state.selectedDeviceId && devs.length > 0) {
          state.selectedDeviceId = devs[0].deviceId;
        } else if (state.selectedDeviceId && devs && !devs.some(function (d) { return d.deviceId === state.selectedDeviceId; })) {
          state.selectedDeviceId = devs.length > 0 ? devs[0].deviceId : '';
        }
        renderAll();
      }

      function collectGroupStats(devices) {
        const map = new Map();
        const tagMap = new Map();
        (devices || []).forEach(function (d) {
          const g = d.schoolGroup || 'Chưa đặt nhóm phân loại';
          if (!map.has(g)) map.set(g, { name: g, total: 0, online: 0 });
          const st = map.get(g);
          st.total += 1;
          if (d.online) st.online += 1;
          if (d.customTag) {
            tagMap.set(d.customTag, (tagMap.get(d.customTag) || 0) + 1);
          }
        });
        const groups = Array.from(map.values()).sort(function (a, b) {
          if (a.name === 'Chưa đặt nhóm phân loại') return 1;
          if (b.name === 'Chưa đặt nhóm phân loại') return -1;
          return a.name.localeCompare(b.name, 'vi');
        });
        const tags = Array.from(tagMap.entries()).map(function (e) { return { tag: e[0], count: e[1] }; }).sort(function (a, b) {
          return a.tag.localeCompare(b.tag, 'vi');
        });
        return { groups: groups, tags: tags };
      }

      function openClassifyModal(dev) {
        if (!dev) return;
        const isPaluzz = isPaluzzBox(dev);
        $('clsDeviceId').value = dev.deviceId;
        $('clsAppTypeBadge').textContent = isPaluzz ? 'PALUZZ • BOX CHẤM CÔNG' : 'CARDREADER • BOX QUẸT THẺ';
        $('clsAppTypeBadge').className = 'tag ' + (isPaluzz ? 'tag-ok' : 'tag-info');
        $('clsMetaLine').textContent = 'Mã Box: ' + (dev.pairingCode || dev.deviceId) + (dev.lanIp ? (' • LAN: ' + dev.lanIp) : '') + (dev.schoolName ? (' • Tài khoản đơn vị: ' + dev.schoolName) : '');
        $('clsDeviceName').value = dev.deviceName || '';
        $('clsSchoolGroup').value = (dev.schoolGroup === 'Chưa đặt nhóm phân loại' || dev.schoolGroup === 'Chưa phân nhóm trường') ? (dev.schoolName || '') : (dev.schoolGroup || '');
        $('clsCustomTag').value = dev.customTag || '';
        $('clsNotes').value = dev.notes || '';

        const quickGroups = $('clsGroupQuickChips');
        quickGroups.textContent = '';
        const stats = collectGroupStats((state.overview && state.overview.devices) || []);
        stats.groups.forEach(function (g) {
          if (g.name === 'Chưa đặt nhóm phân loại') return;
          const b = document.createElement('button');
          b.type = 'button';
          b.className = 'filter-chip';
          b.textContent = '📁 ' + g.name;
          b.addEventListener('click', function () {
            $('clsSchoolGroup').value = g.name;
          });
          quickGroups.appendChild(b);
        });

        $('classifyModal').hidden = false;
        $('clsDeviceName').focus();
        $('clsDeviceName').select();
      }

      function renderAll() {
        const ov = state.overview;
        if (!ov) return;
        $('topServerTitle').textContent = ov.serverTitle || 'Trung Tâm Điều Khiển TV Box Từ Xa';
        const lanStr = (ov.lanUrls && ov.lanUrls.length) ? ov.lanUrls.join(' • ') : ('http://localhost:' + ov.port);
        const pubStr = ov.effectivePublicUrl ? (' • Từ nhà (Internet): ' + ov.effectivePublicUrl) : '';
        $('topServerAddress').textContent = 'LAN: ' + lanStr + pubStr;
        $('quickServerUrlBox').textContent = 'Địa chỉ nhập vào TV Box: ' + (ov.effectivePublicUrl || (ov.lanUrls && ov.lanUrls[0]) || location.origin);

        $('defaultPassNotice').hidden = !ov.mustChangeDefaultPassword;

        const sum = ov.summary || {};
        $('kpiTotal').textContent = String(sum.onlineDevices || 0) + ' / ' + String(sum.totalDevices || 0);
        $('kpiTvBoxes').textContent = String(sum.tvBoxOnline || 0) + ' / ' + String(sum.tvBoxTotal || 0) + ' Box';
        $('kpiPaluzzBoxes').textContent = String(sum.paluzzBoxOnline || 0) + ' / ' + String(sum.paluzzBoxTotal || 0) + ' Box';
        $('kpiScanners').textContent = 'USB: ' + String(sum.totalUsbScanners || 0) + ' • Máy chấm: ' + String(sum.totalFkTerminalsConnected || 0) + '/' + String(sum.totalFkTerminals || 0);
        $('kpiOfflineCards').textContent = String(sum.chamCongRunningCount || 0) + ' trực • ' + String(sum.totalCheckInsToday || 0) + ' lượt • ' + String(sum.totalOfflinePendingCards || 0) + ' chờ';

        $('catCountAll').textContent = String(sum.totalDevices || 0) + ' TV Box';
        $('catCountTv').textContent = String(sum.tvBoxTotal || 0) + ' Box Thẻ';
        $('catCountPaluzz').textContent = String(sum.paluzzBoxTotal || 0) + ' Box Chấm';
        document.querySelectorAll('[data-cat-filter]').forEach(function (b) {
          b.classList.toggle('is-active', b.getAttribute('data-cat-filter') === state.categoryFilter);
        });

        // Cập nhật danh sách Nhóm phân loại, Chip chọn nhanh & Bảng chọn nhiều máy theo tên
        const allDevs = ov.devices || [];
        const gStats = collectGroupStats(allDevs);
        const groupNames = gStats.groups.map(function (g) { return g.name; });
        if (state.schoolFilter && !groupNames.includes(state.schoolFilter)) state.schoolFilter = '';
        if (state.tagFilter && !gStats.tags.some(function (t) { return t.tag === state.tagFilter; })) state.tagFilter = '';

        if ($('groupByModeSelect')) $('groupByModeSelect').value = state.groupByMode;
        const dl = $('existingGroupsDatalist');
        if (dl) {
          dl.textContent = '';
          groupNames.forEach(function (gn) {
            if (gn === 'Chưa đặt nhóm phân loại') return;
            const opt = document.createElement('option');
            opt.value = gn;
            dl.appendChild(opt);
          });
        }

        renderGroupAndTagFilterChips(allDevs, gStats);
        syncSchoolDropdowns(groupNames);
        renderDeviceList(allDevs);
        renderBatchSelectionTab(allDevs, gStats);
        renderSelectedDevice();
        renderRemoteAccessTab(ov);
      }

      function renderGroupAndTagFilterChips(devices, gStats) {
        const catScoped = devices.filter(function (d) {
          const cat = isPaluzzBox(d) ? 'PALUZZ_BOX' : 'TV_BOX';
          return state.categoryFilter === 'ALL' || cat === state.categoryFilter;
        });
        const scopedStats = collectGroupStats(catScoped);
        const chipSig = JSON.stringify([state.categoryFilter, state.schoolFilter, state.tagFilter, catScoped.length, scopedStats]);
        if (!sigChanged('chips', chipSig)) return;
        const gBar = $('groupChipsBar');
        gBar.textContent = '';

        const allChip = document.createElement('button');
        allChip.type = 'button';
        allChip.className = 'filter-chip' + (!state.schoolFilter ? ' is-active' : '');
        allChip.textContent = 'Tất cả nhóm (' + catScoped.length + ')';
        allChip.addEventListener('click', function () {
          state.schoolFilter = '';
          renderAll();
        });
        gBar.appendChild(allChip);

        scopedStats.groups.forEach(function (g) {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'filter-chip' + (state.schoolFilter === g.name ? ' is-active' : '');
          btn.textContent = '📁 ' + g.name + ' (' + g.online + '/' + g.total + ')';
          btn.addEventListener('click', function () {
            state.schoolFilter = (state.schoolFilter === g.name) ? '' : g.name;
            renderAll();
          });
          gBar.appendChild(btn);
        });

        const tBar = $('tagChipsBar');
        tBar.textContent = '';
        if (scopedStats.tags.length > 0) {
          tBar.hidden = false;
          const allTagBtn = document.createElement('button');
          allTagBtn.type = 'button';
          allTagBtn.className = 'filter-chip is-tag' + (!state.tagFilter ? ' is-active' : '');
          allTagBtn.textContent = 'Mọi vị trí';
          allTagBtn.addEventListener('click', function () {
            state.tagFilter = '';
            renderAll();
          });
          tBar.appendChild(allTagBtn);

          scopedStats.tags.forEach(function (t) {
            const tb = document.createElement('button');
            tb.type = 'button';
            tb.className = 'filter-chip is-tag' + (state.tagFilter === t.tag ? ' is-active' : '');
            tb.textContent = '🏷 ' + t.tag + ' (' + t.count + ')';
            tb.addEventListener('click', function () {
              state.tagFilter = (state.tagFilter === t.tag) ? '' : t.tag;
              renderAll();
            });
            tBar.appendChild(tb);
          });
        } else {
          tBar.hidden = true;
        }
      }

      function syncSchoolDropdowns(schools) {
        const filterSel = $('schoolFilterSelect');
        const prevFilter = state.schoolFilter;
        filterSel.textContent = '';
        const allOpt = document.createElement('option');
        allOpt.value = '';
        allOpt.textContent = 'Tất cả các trường / địa điểm (' + ((state.overview && state.overview.devices.length) || 0) + ' máy)';
        filterSel.appendChild(allOpt);
        schools.forEach(function (g) {
          const o = document.createElement('option');
          o.value = g;
          o.textContent = g;
          filterSel.appendChild(o);
        });
        filterSel.value = schools.includes(prevFilter) ? prevFilter : '';

        const batchSel = $('batchScopeSelect');
        const prevBatch = batchSel.value || 'ALL';
        batchSel.textContent = '';
        const bAll = document.createElement('option');
        bAll.value = 'ALL';
        bAll.textContent = 'Toàn bộ TV Box tất cả các trường';
        batchSel.appendChild(bAll);
        schools.forEach(function (g) {
          const o = document.createElement('option');
          o.value = 'SCHOOL:' + g;
          o.textContent = 'Riêng trường: ' + g;
          batchSel.appendChild(o);
        });
        if (Array.from(batchSel.options).some(function (o) { return o.value === prevBatch; })) {
          batchSel.value = prevBatch;
        }
      }

      function getDeviceHealthAlerts(d) {
        const alerts = [];
        const isPz = isPaluzzBox(d);
        if (!d.online) {
          alerts.push('Mất kết nối');
          return alerts;
        }
        const pend = isPz ? (d.pendingCheckInCount || 0) : (d.offlinePendingCards || 0);
        if (pend > 0) alerts.push('Chờ bù ' + pend + ' lượt');
        if (isPz) {
          if (d.loginState === 'LOGGED_OUT') alerts.push('Chưa đăng nhập');
          else if (!d.attendanceRunning) alerts.push('Đang dừng trực');
          if ((d.fkTerminalsTotal || 0) > 0 && (d.fkTerminalsConnected || 0) < d.fkTerminalsTotal) {
            alerts.push('Rớt máy chấm (' + (d.fkTerminalsConnected || 0) + '/' + d.fkTerminalsTotal + ')');
          }
        } else {
          if (!d.config || !d.config.username) alerts.push('Chưa cài TK');
        }
        if (d.updateAvailable) alerts.push('Có bản mới ' + (d.updateLatestVersion || ''));
        return alerts;
      }

      function buildSingleDeviceCardElement(d) {
        const isPaluzz = isPaluzzBox(d);
        const card = document.createElement('div');
        card.className = 'dev-item' + (d.deviceId === state.selectedDeviceId ? ' is-active' : '');
        card.setAttribute('role', 'button');
        card.tabIndex = 0;

        const top = document.createElement('div');
        top.className = 'dev-row-top';
        const nameWrap = document.createElement('div');
        nameWrap.className = 'dev-name';
        const dot = document.createElement('span');
        dot.className = 'dot' + (d.online ? '' : ' is-off');
        const nameTxt = document.createElement('span');
        nameTxt.className = 'dev-name-txt';
        nameTxt.textContent = d.deviceName;
        nameTxt.title = d.deviceName;
        nameWrap.appendChild(dot);
        nameWrap.appendChild(nameTxt);

        const rightTop = document.createElement('div');
        rightTop.style.display = 'flex';
        rightTop.style.alignItems = 'center';
        rightTop.style.gap = '4px';

        const editBtn = document.createElement('button');
        editBtn.type = 'button';
        editBtn.className = 'dev-mini-btn';
        editBtn.textContent = '✎ Tên/Nhóm';
        editBtn.title = 'Đặt tên riêng & phân loại nhóm cho thiết bị này';
        editBtn.addEventListener('click', function (ev) {
          ev.stopPropagation();
          openClassifyModal(d);
        });

        const codeTag = document.createElement('span');
        codeTag.className = 'tag mono';
        codeTag.style.padding = '2px 6px';
        codeTag.style.fontSize = '0.7rem';
        codeTag.textContent = d.pairingCode || d.deviceId.slice(0, 6);
        rightTop.appendChild(editBtn);
        rightTop.appendChild(codeTag);

        top.appendChild(nameWrap);
        top.appendChild(rightTop);

        const catRow = document.createElement('div');
        catRow.style.display = 'flex';
        catRow.style.alignItems = 'center';
        catRow.style.justifyContent = 'space-between';
        catRow.style.gap = '6px';
        catRow.style.flexWrap = 'wrap';

        const leftBadges = document.createElement('div');
        leftBadges.style.display = 'flex';
        leftBadges.style.alignItems = 'center';
        leftBadges.style.gap = '5px';
        leftBadges.style.flexWrap = 'wrap';

        const catBadge = document.createElement('span');
        catBadge.className = 'tag ' + (isPaluzz ? 'tag-ok' : 'tag-info');
        catBadge.style.fontSize = '0.68rem';
        catBadge.style.padding = '1px 7px';
        catBadge.textContent = isPaluzz
          ? ('🟩 PALUZZ • ' + (d.modeLabel || d.mode || 'CHẤM CÔNG'))
          : '🟦 CARDREADER • QUẸT THẺ';
        leftBadges.appendChild(catBadge);

        if (d.customTag) {
          const posBadge = document.createElement('span');
          posBadge.className = 'tag';
          posBadge.style.fontSize = '0.67rem';
          posBadge.style.padding = '1px 6px';
          posBadge.textContent = '🏷 ' + d.customTag;
          leftBadges.appendChild(posBadge);
        }

        const schoolLine = document.createElement('span');
        schoolLine.className = 'dev-school';
        schoolLine.textContent = '📁 ' + (d.schoolGroup || 'Chưa đặt nhóm');
        catRow.appendChild(leftBadges);
        catRow.appendChild(schoolLine);

        const healthAlerts = getDeviceHealthAlerts(d);
        if (d.online && healthAlerts.length > 0) {
          const warnBadge = document.createElement('span');
          warnBadge.className = 'tag tag-warn';
          warnBadge.style.fontSize = '0.67rem';
          warnBadge.style.padding = '1px 6px';
          warnBadge.textContent = '⚠ ' + healthAlerts.join(' • ');
          leftBadges.appendChild(warnBadge);
        }

        const metaLine = document.createElement('div');
        metaLine.className = 'dev-meta';
        if (isPaluzz) {
          metaLine.textContent = (d.online ? (d.attendanceRunning ? 'TRỰC 24/7' : 'Tạm dừng') : 'Ngoại tuyến') +
            ' • Máy chấm: ' + (d.fkTerminalsConnected || 0) + '/' + (d.fkTerminalsTotal || 0) +
            ' • Hôm nay: ' + (d.totalCheckInsToday || 0) +
            (d.lanIp ? (' • ' + d.lanIp) : '');
        } else {
          metaLine.textContent = (d.online ? 'Online' : 'Ngoại tuyến') +
            (d.config && d.config.username ? (' • TK: ' + d.config.username) : '') +
            (d.lanIp ? (' • ' + d.lanIp) : '') +
            ' • USB: ' + d.usbScannersCount +
            (d.pendingConfigSync ? ' • Chờ nạp' : '');
        }

        card.appendChild(top);
        card.appendChild(catRow);
        card.appendChild(metaLine);
        card.addEventListener('click', function () {
          selectDevice(d.deviceId);
        });
        card.addEventListener('keydown', function (ev) {
          if (ev.key === 'Enter' || ev.key === ' ') {
            ev.preventDefault();
            selectDevice(d.deviceId);
          }
        });
        return card;
      }

      function extractLanSubnetLabel(ipStr) {
        const clean = String(ipStr || '').trim();
        const parts = clean.split('.');
        if (parts.length === 4 && parts.every(function (x) { return /^\d+$/.test(x); })) {
          return parts[0] + '.' + parts[1] + '.' + parts[2] + '.0/24';
        }
        return '';
      }

      function resolveDeviceLanTreeRoot(d) {
        const subnet = extractLanSubnetLabel(d.lanIp);
        const grp = (d.schoolGroup || '').trim();
        const wan = (d.publicIp || '').trim();
        if (grp) {
          const key = 'grp:' + grp + (subnet ? ('|lan:' + subnet) : '');
          const title = '🌐 ' + grp + (subnet ? (' • LAN ' + subnet) : '');
          return { key: key, title: title, subnet: subnet };
        }
        const siteId = (wan ? ('WAN ' + wan) : 'Cục bộ') + (subnet ? (' • LAN ' + subnet) : '');
        return {
          key: 'lan:' + (wan || 'local') + '|' + (subnet || 'unknown'),
          title: '🌐 Mạng ' + (subnet || 'LAN chưa đặt nhóm') + (wan && wan !== '127.0.0.1' ? (' (' + wan + ')') : ''),
          subnet: subnet
        };
      }

      function resolveDeviceSoftwareBranch(d) {
        if (isPaluzzBox(d)) {
          const mLbl = d.modeLabel || d.mode || 'PALUZZ';
          return {
            key: 'PZ_' + (d.mode || 'PALUZZ'),
            shortBadge: '🟩 Paluzz :' + (d.lanPort || 8080),
            title: '🟩 Paluzz Chấm Công • ' + mLbl + ' (:' + (d.lanPort || 8080) + ')'
          };
        }
        const tUrl = String((d.config && d.config.targetUrl) || d.targetUrl || 'https://dontrahs.com').toLowerCase();
        const port = d.lanPort || 8686;
        if (tUrl.includes('diemdanhhs.com')) {
          return {
            key: 'CR_DIEMDANH',
            shortBadge: '🟦 CardReader :' + port,
            title: '🟦 CardReader • Phần mềm Điểm Danh (diemdanhhs.com)'
          };
        }
        if (tUrl.includes('paluzz.com')) {
          return {
            key: 'CR_PALUZZ_WEB',
            shortBadge: '🟦 CardReader :' + port,
            title: '🟦 CardReader • Phần mềm PALUZZ Web (paluzz.com)'
          };
        }
        return {
          key: 'CR_DONTRA',
          shortBadge: '🟦 CardReader :' + port,
          title: '🟦 CardReader • Phần mềm Đón Trả (dontrahs.com)'
        };
      }

      function resolveDeviceHostKey(d) {
        const ip = String(d.lanIp || '').trim();
        return ip || ('dev:' + d.deviceId);
      }

      function renderDeviceList(devices) {
        const alertCount = devices.filter(function (d) { return getDeviceHealthAlerts(d).length > 0; }).length;
        if ($('healthAlertCountTxt')) {
          $('healthAlertCountTxt').textContent = '(' + alertCount + ')';
        }
        document.querySelectorAll('[data-health-filter]').forEach(function (b) {
          b.classList.toggle('is-active', b.getAttribute('data-health-filter') === state.healthFilter);
        });

        const q = state.searchQuery.trim().toLowerCase();
        const filtered = devices.filter(function (d) {
          const cat = isPaluzzBox(d) ? 'PALUZZ_BOX' : 'TV_BOX';
          if (state.categoryFilter !== 'ALL' && cat !== state.categoryFilter) return false;
          if (state.healthFilter === 'ONLINE' && !d.online) return false;
          if (state.healthFilter === 'OFFLINE' && d.online) return false;
          if (state.healthFilter === 'ALERT' && getDeviceHealthAlerts(d).length === 0) return false;
          if (state.schoolFilter && d.schoolGroup !== state.schoolFilter) return false;
          if (state.tagFilter && (d.customTag || '') !== state.tagFilter) return false;
          if (!q) return true;
          const sw = resolveDeviceSoftwareBranch(d);
          const hay = (d.deviceName + ' ' + d.schoolGroup + ' ' + sw.title + ' ' + (d.customTag || '') + ' ' + (d.notes || '') + ' ' + (d.schoolName || '') + ' ' + (d.appEditionLabel || '') + ' ' + (d.modeLabel || '') + ' ' + d.pairingCode + ' ' + d.lanIp + ' ' + d.publicIp + ' ' + (d.config.username || '')).toLowerCase();
          return hay.includes(q);
        });

        $('listCountTag').textContent = filtered.length + ' phần mềm';
        const listSig = JSON.stringify([
          state.selectedDeviceId,
          state.groupByMode,
          state.collapsedGroups,
          filtered.map(function (d) {
            return [
              d.deviceId, d.deviceName, d.schoolGroup, d.customTag, d.online, d.pairingCode,
              d.deviceCategory, d.modeLabel, d.mode, d.attendanceRunning, d.fkTerminalsConnected,
              d.fkTerminalsTotal, d.totalCheckInsToday, d.lanIp, d.lanPort, d.publicIp, d.usbScannersCount,
              d.pendingConfigSync, d.config && d.config.username, d.config && d.config.targetUrl
            ];
          })
        ]);
        if (!sigChanged('deviceList', listSig)) return;
        const box = $('deviceListContainer');
        const prevScroll = box.scrollTop;
        box.textContent = '';

        if (!filtered.length) {
          const p = document.createElement('p');
          p.className = 'panel-sub';
          p.textContent = 'Không có nhánh máy hay phần mềm nào khớp với phân loại / từ khóa đang chọn.';
          box.appendChild(p);
          return;
        }

        if (state.groupByMode === 'NAME_AZ') {
          const sortedByName = filtered.slice().sort(function (a, b) {
            return a.deviceName.localeCompare(b.deviceName, 'vi');
          });
          sortedByName.forEach(function (d) {
            box.appendChild(buildSingleDeviceCardElement(d));
          });
          return;
        }

        // Chế độ Nhánh Cây 3 Tầng: Mạng LAN -> Máy (IP) -> Phần mềm HOẶC Mạng LAN -> Phần mềm -> Máy (IP)
        if (state.groupByMode === 'TREE_HOST_SW' || state.groupByMode === 'TREE_SW_HOST') {
          const lanRoots = new Map();
          filtered.forEach(function (d) {
            const r = resolveDeviceLanTreeRoot(d);
            if (!lanRoots.has(r.key)) {
              lanRoots.set(r.key, { key: r.key, title: r.title, items: [] });
            }
            lanRoots.get(r.key).items.push(d);
          });

          Array.from(lanRoots.values()).sort(function (a, b) {
            return a.title.localeCompare(b.title, 'vi');
          }).forEach(function (lanNode) {
            const items = lanNode.items;
            const onlineInLan = items.filter(function (x) { return x.online; }).length;
            const hostSet = new Set(items.map(resolveDeviceHostKey));
            const rootCollapseKey = 'tree_root:' + lanNode.key;
            const isRootCollapsed = !!state.collapsedGroups[rootCollapseKey];

            const sec = document.createElement('div');
            sec.className = 'group-section';

            const head = document.createElement('div');
            head.className = 'group-header';

            const headTitle = document.createElement('div');
            headTitle.className = 'group-header-title';
            const caret = document.createElement('span');
            caret.textContent = isRootCollapsed ? '▸' : '▾';
            const titleTxt = document.createElement('span');
            titleTxt.style.overflow = 'hidden';
            titleTxt.style.textOverflow = 'ellipsis';
            titleTxt.style.whiteSpace = 'nowrap';
            titleTxt.textContent = lanNode.title + ' (' + hostSet.size + ' máy • ' + onlineInLan + '/' + items.length + ' PM)';
            headTitle.appendChild(caret);
            headTitle.appendChild(titleTxt);
            headTitle.addEventListener('click', function () {
              state.collapsedGroups[rootCollapseKey] = !state.collapsedGroups[rootCollapseKey];
              renderDeviceList(devices);
            });

            const pickLanBtn = document.createElement('button');
            pickLanBtn.type = 'button';
            pickLanBtn.className = 'dev-mini-btn';
            pickLanBtn.textContent = '☑ Chọn LAN';
            pickLanBtn.title = 'Tích chọn toàn bộ các máy và phần mềm trong nhánh mạng LAN này';
            pickLanBtn.addEventListener('click', function (ev) {
              ev.stopPropagation();
              state.batchSelectedIds.clear();
              items.forEach(function (x) { state.batchSelectedIds.add(x.deviceId); });
              switchMainTab('batch');
              renderAll();
              toast('Đã chọn ' + items.length + ' phần mềm trong "' + lanNode.title + '".');
            });

            head.appendChild(headTitle);
            head.appendChild(pickLanBtn);
            sec.appendChild(head);

            if (!isRootCollapsed) {
              const treeChildren = document.createElement('div');
              treeChildren.className = 'central-tree-children';

              const subMap = new Map();
              if (state.groupByMode === 'TREE_SW_HOST') {
                items.forEach(function (d) {
                  const sw = resolveDeviceSoftwareBranch(d);
                  if (!subMap.has(sw.key)) {
                    subMap.set(sw.key, {
                      key: rootCollapseKey + '|sw:' + sw.key,
                      title: sw.title,
                      countSuffix: 'máy',
                      devs: []
                    });
                  }
                  subMap.get(sw.key).devs.push(d);
                });
              } else {
                items.forEach(function (d) {
                  const hk = resolveDeviceHostKey(d);
                  if (!subMap.has(hk)) {
                    subMap.set(hk, {
                      key: rootCollapseKey + '|host:' + hk,
                      ip: d.lanIp || '',
                      primaryName: d.deviceName,
                      countSuffix: 'PM',
                      devs: []
                    });
                  }
                  const entry = subMap.get(hk);
                  if (!isPaluzzBox(d) && d.deviceName) entry.primaryName = d.deviceName;
                  entry.devs.push(d);
                });
                Array.from(subMap.values()).forEach(function (entry) {
                  entry.title = '📺 Máy ' + entry.primaryName + (entry.ip ? (' (' + entry.ip + ')') : '');
                });
              }

              Array.from(subMap.values()).forEach(function (branch) {
                const bCollapsed = !!state.collapsedGroups[branch.key];
                const bDevs = branch.devs.slice().sort(function (a, b) {
                  if (a.online !== b.online) return a.online ? -1 : 1;
                  return a.deviceName.localeCompare(b.deviceName, 'vi');
                });

                const bEl = document.createElement('div');
                bEl.className = 'central-tree-branch';

                const bHead = document.createElement('div');
                bHead.className = 'central-tree-branch-head';

                const bLeft = document.createElement('div');
                bLeft.style.display = 'flex';
                bLeft.style.alignItems = 'center';
                bLeft.style.gap = '6px';
                bLeft.style.minWidth = '0';
                bLeft.style.flex = '1';

                const bCaret = document.createElement('span');
                bCaret.textContent = bCollapsed ? '▸' : '▾';
                const bTxt = document.createElement('span');
                bTxt.style.overflow = 'hidden';
                bTxt.style.textOverflow = 'ellipsis';
                bTxt.style.whiteSpace = 'nowrap';
                bTxt.textContent = branch.title + ' (' + bDevs.length + ' ' + branch.countSuffix + ')';
                bLeft.appendChild(bCaret);
                bLeft.appendChild(bTxt);

                bHead.appendChild(bLeft);
                if (bDevs.length >= 1) {
                  const bPick = document.createElement('button');
                  bPick.type = 'button';
                  bPick.className = 'dev-mini-btn';
                  bPick.textContent = '☑ Nhánh';
                  bPick.title = 'Tích chọn nhánh con này để gửi lệnh hàng loạt';
                  bPick.addEventListener('click', function (ev) {
                    ev.stopPropagation();
                    state.batchSelectedIds.clear();
                    bDevs.forEach(function (x) { state.batchSelectedIds.add(x.deviceId); });
                    switchMainTab('batch');
                    renderAll();
                    toast('Đã chọn ' + bDevs.length + ' mục thuộc "' + branch.title + '".');
                  });
                  bHead.appendChild(bPick);
                }

                bHead.addEventListener('click', function () {
                  state.collapsedGroups[branch.key] = !state.collapsedGroups[branch.key];
                  renderDeviceList(devices);
                });
                bEl.appendChild(bHead);

                if (!bCollapsed) {
                  const leaves = document.createElement('div');
                  leaves.className = 'central-tree-leaves';
                  bDevs.forEach(function (d) {
                    const wrap = document.createElement('div');
                    wrap.className = 'central-tree-leaf-wrap';
                    wrap.appendChild(buildSingleDeviceCardElement(d));
                    leaves.appendChild(wrap);
                  });
                  bEl.appendChild(leaves);
                }

                treeChildren.appendChild(bEl);
              });

              sec.appendChild(treeChildren);
            }

            box.appendChild(sec);
          });
          box.scrollTop = prevScroll;
          return;
        }

        const buckets = new Map();
        filtered.forEach(function (d) {
          const key = state.groupByMode === 'CATEGORY'
            ? (isPaluzzBox(d) ? '🟩 Box Máy Chấm Công (paluzz)' : '🟦 Box Quẹt Thẻ USB (cardreader)')
            : ('📁 ' + (d.schoolGroup || 'Chưa đặt nhóm phân loại'));
          if (!buckets.has(key)) buckets.set(key, []);
          buckets.get(key).push(d);
        });

        Array.from(buckets.entries()).forEach(function (entry) {
          const bucketTitle = entry[0];
          const items = entry[1].slice().sort(function (a, b) {
            if (a.online !== b.online) return a.online ? -1 : 1;
            return a.deviceName.localeCompare(b.deviceName, 'vi');
          });
          const onlineInBucket = items.filter(function (x) { return x.online; }).length;
          const isCollapsed = !!state.collapsedGroups[bucketTitle];

          const sec = document.createElement('div');
          sec.className = 'group-section';

          const head = document.createElement('div');
          head.className = 'group-header';

          const headTitle = document.createElement('div');
          headTitle.className = 'group-header-title';
          const caret = document.createElement('span');
          caret.textContent = isCollapsed ? '▸' : '▾';
          const titleTxt = document.createElement('span');
          titleTxt.style.overflow = 'hidden';
          titleTxt.style.textOverflow = 'ellipsis';
          titleTxt.style.whiteSpace = 'nowrap';
          titleTxt.textContent = bucketTitle + ' (' + onlineInBucket + '/' + items.length + ')';
          headTitle.appendChild(caret);
          headTitle.appendChild(titleTxt);
          headTitle.addEventListener('click', function () {
            state.collapsedGroups[bucketTitle] = !state.collapsedGroups[bucketTitle];
            renderDeviceList(devices);
          });

          const pickGroupBtn = document.createElement('button');
          pickGroupBtn.type = 'button';
          pickGroupBtn.className = 'dev-mini-btn';
          pickGroupBtn.textContent = '☑ Chọn nhóm';
          pickGroupBtn.title = 'Tích chọn đúng các thiết bị trong nhóm này để điều khiển hàng loạt';
          pickGroupBtn.addEventListener('click', function (ev) {
            ev.stopPropagation();
            state.batchSelectedIds.clear();
            items.forEach(function (x) { state.batchSelectedIds.add(x.deviceId); });
            switchMainTab('batch');
            renderAll();
            toast('Đã chọn ' + items.length + ' thiết bị thuộc "' + bucketTitle + '".');
          });

          head.appendChild(headTitle);
          head.appendChild(pickGroupBtn);
          sec.appendChild(head);

          if (!isCollapsed) {
            const itemsWrap = document.createElement('div');
            itemsWrap.className = 'group-items';
            items.forEach(function (d) {
              itemsWrap.appendChild(buildSingleDeviceCardElement(d));
            });
            sec.appendChild(itemsWrap);
          }
          box.appendChild(sec);
        });
        box.scrollTop = prevScroll;
      }

      function renderBatchSelectionTab(devices, gStats) {
        const quickBar = $('batchGroupQuickBar');
        if (!quickBar) return;
        const batchSig = JSON.stringify([
          state.batchSearchQuery,
          Array.from(state.batchSelectedIds).sort(),
          gStats.groups,
          devices.map(function (d) {
            return [
              d.deviceId, d.deviceName, d.schoolGroup, d.customTag, d.online,
              d.deviceCategory, d.modeLabel, d.mode, d.fkTerminalsConnected,
              d.fkTerminalsTotal, d.lanIp, d.usbScannersCount, d.config && d.config.username
            ];
          })
        ]);
        if (!sigChanged('batchTab', batchSig)) return;
        const tvScroll = $('batchTvChecklist') ? $('batchTvChecklist').scrollTop : 0;
        const pzScroll = $('batchPzChecklist') ? $('batchPzChecklist').scrollTop : 0;
        quickBar.textContent = '';

        gStats.groups.forEach(function (g) {
          const groupDevs = devices.filter(function (d) { return (d.schoolGroup || 'Chưa đặt nhóm phân loại') === g.name; });
          const allSelected = groupDevs.length > 0 && groupDevs.every(function (d) { return state.batchSelectedIds.has(d.deviceId); });
          const chip = document.createElement('button');
          chip.type = 'button';
          chip.className = 'filter-chip' + (allSelected ? ' is-active' : '');
          chip.textContent = (allSelected ? '☑ ' : '+ ') + '📁 ' + g.name + ' (' + groupDevs.length + ')';
          chip.addEventListener('click', function () {
            if (allSelected) {
              groupDevs.forEach(function (d) { state.batchSelectedIds.delete(d.deviceId); });
            } else {
              groupDevs.forEach(function (d) { state.batchSelectedIds.add(d.deviceId); });
            }
            renderBatchSelectionTab(devices, gStats);
          });
          quickBar.appendChild(chip);
        });

        const bq = (state.batchSearchQuery || '').trim().toLowerCase();
        const filterFn = function (d) {
          if (!bq) return true;
          const hay = (d.deviceName + ' ' + d.schoolGroup + ' ' + (d.customTag || '') + ' ' + d.lanIp + ' ' + d.pairingCode + ' ' + (d.config.username || '')).toLowerCase();
          return hay.includes(bq);
        };

        const tvDevs = devices.filter(function (d) { return !isPaluzzBox(d) && filterFn(d); });
        const pzDevs = devices.filter(function (d) { return isPaluzzBox(d) && filterFn(d); });

        renderSingleBatchColumn('batchTvChecklist', 'batchTvSelectedSummary', tvDevs, devices.filter(function (d) { return !isPaluzzBox(d); }), false);
        renderSingleBatchColumn('batchPzChecklist', 'batchPzSelectedSummary', pzDevs, devices.filter(function (d) { return isPaluzzBox(d); }), true);
        if ($('batchTvChecklist')) $('batchTvChecklist').scrollTop = tvScroll;
        if ($('batchPzChecklist')) $('batchPzChecklist').scrollTop = pzScroll;
      }

      function renderSingleBatchColumn(containerId, summaryId, visibleDevs, allCategoryDevs, isPaluzz) {
        const box = $(containerId);
        const sumEl = $(summaryId);
        if (!box || !sumEl) return;
        box.textContent = '';

        if (!allCategoryDevs.length) {
          const empty = document.createElement('div');
          empty.className = 'panel-sub';
          empty.textContent = isPaluzz ? 'Chưa có Box Chấm Công (paluzz) nào.' : 'Chưa có Box Quẹt Thẻ (cardreader) nào.';
          box.appendChild(empty);
        } else if (!visibleDevs.length) {
          const empty = document.createElement('div');
          empty.className = 'panel-sub';
          empty.textContent = 'Không có thiết bị nào khớp ô lọc tên.';
          box.appendChild(empty);
        } else {
          const byLanRoot = new Map();
          visibleDevs.forEach(function (d) {
            const lanRoot = resolveDeviceLanTreeRoot(d);
            if (!byLanRoot.has(lanRoot.key)) byLanRoot.set(lanRoot.key, { title: lanRoot.title, devs: [] });
            byLanRoot.get(lanRoot.key).devs.push(d);
          });
          Array.from(byLanRoot.entries()).forEach(function (entry) {
            const gInfo = entry[1];
            const gList = gInfo.devs.slice().sort(function (a, b) { return a.deviceName.localeCompare(b.deviceName, 'vi'); });

            const gHead = document.createElement('div');
            gHead.className = 'batch-group-label';
            const gTitle = document.createElement('span');
            gTitle.textContent = gInfo.title + ' (' + gList.length + ' máy)';
            const gToggle = document.createElement('button');
            gToggle.type = 'button';
            gToggle.className = 'dev-mini-btn';
            const allGroupChecked = gList.every(function (x) { return state.batchSelectedIds.has(x.deviceId); });
            gToggle.textContent = allGroupChecked ? 'Bỏ LAN này' : 'Chọn LAN này';
            gToggle.addEventListener('click', function () {
              gList.forEach(function (x) {
                if (allGroupChecked) state.batchSelectedIds.delete(x.deviceId);
                else state.batchSelectedIds.add(x.deviceId);
              });
              renderAll();
            });
            gHead.appendChild(gTitle);
            gHead.appendChild(gToggle);
            box.appendChild(gHead);

            // Tách nhánh con theo từng Phần mềm bên dưới mỗi Mạng LAN
            const swBuckets = new Map();
            gList.forEach(function (d) {
              const sw = resolveDeviceSoftwareBranch(d);
              if (!swBuckets.has(sw.key)) swBuckets.set(sw.key, { title: sw.title, list: [] });
              swBuckets.get(sw.key).list.push(d);
            });

            const treeWrap = document.createElement('div');
            treeWrap.className = 'central-tree-children';

            Array.from(swBuckets.values()).forEach(function (swNode) {
              const swBranch = document.createElement('div');
              swBranch.className = 'central-tree-branch';

              const swHead = document.createElement('div');
              swHead.className = 'central-tree-branch-head';
              const swLbl = document.createElement('span');
              swLbl.textContent = swNode.title + ' (' + swNode.list.length + ')';
              const allSwChecked = swNode.list.every(function (x) { return state.batchSelectedIds.has(x.deviceId); });
              const swBtn = document.createElement('button');
              swBtn.type = 'button';
              swBtn.className = 'dev-mini-btn';
              swBtn.textContent = allSwChecked ? 'Bỏ nhánh' : 'Chọn nhánh';
              swBtn.addEventListener('click', function () {
                swNode.list.forEach(function (x) {
                  if (allSwChecked) state.batchSelectedIds.delete(x.deviceId);
                  else state.batchSelectedIds.add(x.deviceId);
                });
                renderAll();
              });
              swHead.appendChild(swLbl);
              swHead.appendChild(swBtn);
              swBranch.appendChild(swHead);

              const swLeaves = document.createElement('div');
              swLeaves.className = 'central-tree-leaves';

              swNode.list.forEach(function (d) {
                const checked = state.batchSelectedIds.has(d.deviceId);
                const leafWrap = document.createElement('div');
                leafWrap.className = 'central-tree-leaf-wrap';

                const lbl = document.createElement('label');
                lbl.className = 'batch-check-item' + (checked ? ' is-checked' : '');

                const cb = document.createElement('input');
                cb.type = 'checkbox';
                cb.checked = checked;
                cb.addEventListener('change', function () {
                  if (cb.checked) state.batchSelectedIds.add(d.deviceId);
                  else state.batchSelectedIds.delete(d.deviceId);
                  renderAll();
                });

                const dot = document.createElement('span');
                dot.className = 'dot' + (d.online ? '' : ' is-off');

                const info = document.createElement('div');
                info.style.flex = '1';
                info.style.minWidth = '0';

                const line1 = document.createElement('div');
                line1.style.fontWeight = '700';
                line1.style.display = 'flex';
                line1.style.alignItems = 'center';
                line1.style.gap = '6px';
                line1.style.flexWrap = 'wrap';
                line1.textContent = '📺 ' + d.deviceName + (d.lanIp ? (' (' + d.lanIp + ':' + (d.lanPort || (isPaluzz ? 8080 : 8686)) + ')') : '');
                if (d.customTag) {
                  const tSpan = document.createElement('span');
                  tSpan.className = 'tag';
                  tSpan.style.fontSize = '0.67rem';
                  tSpan.style.padding = '1px 6px';
                  tSpan.textContent = '🏷 ' + d.customTag;
                  line1.appendChild(tSpan);
                }

                const line2 = document.createElement('div');
                line2.className = 'dev-meta';
                line2.textContent = isPaluzz
                  ? ((d.modeLabel || d.mode || 'PALUZZ') + ' • Máy chấm: ' + (d.fkTerminalsConnected || 0) + '/' + (d.fkTerminalsTotal || 0))
                  : ((d.config && d.config.username ? ('TK: ' + d.config.username + ' • ') : '') + 'Đầu đọc USB: ' + d.usbScannersCount);

                info.appendChild(line1);
                info.appendChild(line2);
                lbl.appendChild(cb);
                lbl.appendChild(dot);
                lbl.appendChild(info);
                leafWrap.appendChild(lbl);
                swLeaves.appendChild(leafWrap);
              });

              swBranch.appendChild(swLeaves);
              treeWrap.appendChild(swBranch);
            });

            box.appendChild(treeWrap);
          });
        }

        const selectedInCat = allCategoryDevs.filter(function (d) { return state.batchSelectedIds.has(d.deviceId); });
        if (selectedInCat.length === 0) {
          sumEl.textContent = '⚠ Hiện chưa tích chọn máy ' + (isPaluzz ? 'paluzz' : 'cardreader') + ' nào ở cột này.';
        } else {
          const namesPreview = selectedInCat.slice(0, 6).map(function (d) { return d.deviceName; }).join(', ') +
            (selectedInCat.length > 6 ? (' ... (+' + (selectedInCat.length - 6) + ' máy)') : '');
          sumEl.textContent = '☑ Đang chọn ' + selectedInCat.length + '/' + allCategoryDevs.length + ' máy: ' + namesPreview;
        }
      }

      function selectDevice(deviceId) {
        if (state.selectedDeviceId && state.ws && state.ws.readyState === 1) {
          state.ws.send(JSON.stringify({ type: 'unwatch_device', deviceId: state.selectedDeviceId }));
        }
        state.selectedDeviceId = deviceId;
        state.formDirtyForDevice = '';
        renderAll();
        if (deviceId) {
          if (state.ws && state.ws.readyState === 1) {
            state.ws.send(JSON.stringify({ type: 'watch_device', deviceId: deviceId }));
          }
          api('POST', '/api/admin/devices/' + encodeURIComponent(deviceId) + '/watch', {});
          setTimeout(fetchLiveScreenshot, 350);
        }
      }

      function getSelectedDevice() {
        if (!state.overview || !state.selectedDeviceId) return null;
        return (state.overview.devices || []).find(function (d) { return d.deviceId === state.selectedDeviceId; }) || null;
      }

      function detectDomainKey(url) {
        const l = String(url || '').toLowerCase();
        if (l.includes('diemdanhhs.com')) return 'https://diemdanhhs.com';
        if (l.includes('paluzz.com')) return 'https://paluzz.com';
        return 'https://dontrahs.com';
      }

      function extractPath(urlStr) {
        try { return new URL(urlStr).pathname.replace(/\/+$/, '') || '/'; } catch (_) { return ''; }
      }

      function renderSelectedDevice() {
        const dev = getSelectedDevice();
        if (!dev) {
          $('emptySelectionPanel').hidden = false;
          $('deviceDetailPanel').hidden = true;
          return;
        }
        $('emptySelectionPanel').hidden = true;
        $('deviceDetailPanel').hidden = false;

        const isPaluzz = isPaluzzBox(dev);
        $('detCategoryTag').textContent = isPaluzz
          ? ('BOX MÁY CHẤM CÔNG (paluzz) • ' + (dev.modeLabel || dev.mode || 'PALUZZ'))
          : 'BOX QUẸT THẺ (cardreader)';
        $('detCategoryTag').className = 'tag ' + (isPaluzz ? 'tag-ok' : 'tag-info');
        $('btnOpenFullPaluzzConsole').hidden = false;
        $('btnOpenFullPaluzzConsole').textContent = isPaluzz
          ? '🎛 Mở Web Riêng 5 Phân Khu Từ Xa'
          : '🌐 Mở Giao Diện Localhost Từ Xa';
        const directLanBtn = $('btnOpenDirectLanUrl');
        if (directLanBtn) {
          const lanUrl = dev.webConsoleUrl || (dev.lanIp ? ('http://' + dev.lanIp + ':' + (dev.lanPort || (isPaluzz ? 8080 : 8686))) : '');
          if (lanUrl) {
            directLanBtn.hidden = false;
            directLanBtn.href = lanUrl;
            directLanBtn.textContent = '🏠 Localhost LAN (' + (dev.lanIp ? (dev.lanIp + ':' + (dev.lanPort || (isPaluzz ? 8080 : 8686))) : 'Mở') + ')';
          } else {
            directLanBtn.hidden = true;
          }
        }

        $('detTitle').textContent = dev.deviceName;
        $('detSchoolTag').textContent = '📁 ' + (dev.schoolGroup || dev.schoolName || 'Chưa đặt nhóm');
        if ($('detCustomTagBadge')) {
          $('detCustomTagBadge').hidden = !dev.customTag;
          $('detCustomTagBadge').textContent = '🏷 ' + (dev.customTag || '');
        }
        $('detOnlineTag').textContent = dev.online ? (dev.wsConnected ? 'Trực tuyến (Tức thì)' : 'Trực tuyến') : 'Đang tắt / Mất mạng';
        $('detOnlineTag').className = 'tag ' + (dev.online ? 'tag-ok' : 'tag-err');
        $('detPendingSyncTag').hidden = !dev.pendingConfigSync;
        $('detSubMeta').textContent =
          'Mã ghép nối: ' + (dev.pairingCode || '—') +
          (isPaluzz && dev.deviceModel ? (' • Phần cứng TV Box: ' + dev.deviceModel) : '') +
          ' • LAN: ' + (dev.lanIp ? (dev.lanIp + ':' + dev.lanPort) : '—') +
          (dev.publicIp ? (' • WAN: ' + dev.publicIp) : '') +
          ' • v' + dev.versionName +
          (dev.notes ? (' • Ghi chú: ' + dev.notes) : '');

        $('tvBoxDetailSection').hidden = isPaluzz;
        $('chamCongDetailSection').hidden = !isPaluzz;

        if (isPaluzz) {
          renderPaluzzBoxDetail(dev);
          return;
        }

        $('detScreenBadge').textContent = dev.currentScreen === 'WEBVIEW' ? ('Đang mở Web (' + (extractPath(dev.currentUrl) || '/') + ')') : ('Màn hình: ' + dev.currentScreen);
        $('detScreenBadge').className = 'tag ' + (dev.currentScreen === 'WEBVIEW' ? 'tag-ok' : 'tag-warn');

        $('detLoginBadge').textContent = dev.loginState === 'LOGGED_IN'
          ? ('Đã đăng nhập: ' + (dev.loggedInUser || dev.config.username || 'OK'))
          : ('Tài khoản: ' + (dev.config.username || 'Chưa cài'));
        $('detLoginBadge').className = 'tag ' + (dev.loginState === 'LOGGED_IN' ? 'tag-ok' : '');

        $('detUsbBadge').textContent = 'Máy quét USB: ' + dev.usbScannersCount + ' đầu đọc';
        if (dev.offlinePendingCards > 0) {
          $('detOfflineCardBadge').hidden = false;
          $('detOfflineCardBadge').textContent = 'Thẻ lưu ngoại tuyến: ' + dev.offlinePendingCards;
        } else {
          $('detOfflineCardBadge').hidden = true;
        }

        // Hệ thống & Route nhanh
        const domainKey = detectDomainKey(dev.config.targetUrl);
        document.querySelectorAll('[data-quick-domain]').forEach(function (b) {
          b.classList.toggle('is-active', b.getAttribute('data-quick-domain') === domainKey);
        });
        const routes = DOMAIN_ROUTES[domainKey] || DOMAIN_ROUTES['https://dontrahs.com'];
        const curPath = extractPath(dev.currentUrl);
        const routeSig = dev.deviceId + '|' + domainKey + '|' + curPath;
        if (sigChanged('quickRoutes', routeSig)) {
          const rGrid = $('quickRouteGrid');
          rGrid.textContent = '';
          routes.forEach(function (r) {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'route-btn' + (curPath === r.path ? ' is-current' : '');
            const t = document.createElement('span');
            t.className = 'route-title';
            t.textContent = r.label;
            const d = document.createElement('span');
            d.className = 'route-desc';
            d.textContent = curPath === r.path ? 'Đang mở trên TV' : r.desc;
            btn.appendChild(t);
            btn.appendChild(d);
            btn.addEventListener('click', function () {
              sendDeviceCommand('action', {
                action: 'select_web_interface',
                payload: { route: r.path, saveAsDefault: true }
              });
            });
            rGrid.appendChild(btn);
          });
        }

        // Điền form cấu hình nếu người dùng chưa gõ dở trên thiết bị này
        if (state.formDirtyForDevice !== dev.deviceId) {
          $('rcSchoolGroup').value = (dev.schoolGroup === 'Chưa đặt nhóm phân loại' || dev.schoolGroup === 'Chưa phân nhóm trường') ? '' : dev.schoolGroup;
          $('rcDeviceName').value = dev.config.deviceName || '';
          $('rcTargetUrl').value = domainKey;
          $('rcAutoRoute').value = dev.config.autoRouteAfterLogin || '/check-in-out';
          $('rcUsername').value = dev.config.username || '';
          $('rcPassword').value = '';
          $('rcPassword').placeholder = dev.config.hasPassword ? 'Đã lưu mật khẩu — bỏ trống nếu không đổi' : 'Nhập mật khẩu trường...';
          $('rcNewPin').value = '';
          $('rcCountdown').value = dev.config.countdownSeconds || 30;
          $('rcWatchdog').checked = dev.config.kioskWatchdogEnabled !== false;
          if ($('rcAutoOta')) $('rcAutoOta').checked = dev.config.autoInstallUpdate !== false;
        }

        // OTA & Logs
        $('detOtaTag').textContent = dev.updateStatus || 'IDLE';
        $('detOtaMsg').textContent = dev.updateMessage || (dev.updateAvailable ? ('Có bản mới: ' + dev.updateLatestVersion) : ('Đang chạy bản v' + dev.versionName));

        const detLogSig = dev.deviceId + '|' + JSON.stringify(dev.logs || []);
        if (sigChanged('detLogs', detLogSig)) {
          const logBox = $('detLogs');
          const prevLogScroll = logBox.scrollTop;
          logBox.textContent = '';
          if (!dev.logs || !dev.logs.length) {
            const empty = document.createElement('div');
            empty.className = 'panel-sub';
            empty.textContent = 'Chưa có nhật ký mới.';
            logBox.appendChild(empty);
          } else {
            dev.logs.forEach(function (item) {
              const row = document.createElement('div');
              row.className = 'log-line';
              row.textContent = '[' + (item.time || '--:--') + '] ' + (item.message || '');
              logBox.appendChild(row);
            });
          }
          logBox.scrollTop = prevLogScroll;
        }
      }

      function renderRemoteAccessTab(ov) {
        $('infoLanUrls').textContent = (ov.lanUrls && ov.lanUrls.length) ? ov.lanUrls.join('  |  ') : ('http://localhost:' + ov.port);
        $('infoPublicUrl').textContent = ov.effectivePublicUrl || 'Chưa bật (Bấm "Bật Link Test Nhanh" bên dưới hoặc nhập tên miền Cloudflare Tunnel)';
        if (document.activeElement !== $('ssPublicUrl')) {
          $('ssPublicUrl').value = ov.publicServerUrl || '';
        }
        $('ssAutoApprove').checked = ov.autoApproveAllBoxes !== false;
        $('tunnelStatusText').textContent = (ov.tunnel && ov.tunnel.message) || '';
        $('infoEnrollKey').textContent = ov.enrollmentKey || '';

        const wdBadge = $('infoWatchdogBadge');
        if (wdBadge) {
          wdBadge.textContent = ov.watchdogActive
            ? 'Watchdog chống sập: Đang bật (tự phục hồi sau 1.5s)'
            : 'Watchdog chống sập: Chế độ trực tiếp';
          wdBadge.className = 'tag ' + (ov.watchdogActive ? 'tag-ok' : 'tag-info');
        }
        const as = ov.autoStart || {};
        const asBadge = $('infoAutoStartBadge');
        const asPath = $('infoAutoStartPath');
        if (asBadge) {
          asBadge.textContent = as.enabled
            ? ('Tự chạy khi bật máy (' + (as.platformLabel || as.platform || 'OS') + '): ĐÃ BẬT')
            : ('Tự chạy khi bật máy (' + (as.platformLabel || as.platform || 'OS') + '): Chưa bật');
          asBadge.className = 'tag ' + (as.enabled ? 'tag-ok' : 'tag-warn');
        }
        if (asPath) {
          asPath.textContent = as.enabled && as.targetPath ? ('File khởi động: ' + as.targetPath) : '';
        }

        const sOta = ov.serverOta || {};
        if ($('srvOtaCurVerBadge')) {
          $('srvOtaCurVerBadge').textContent = 'Web Tổng: v' + (sOta.currentVersion || ov.serverVersion || '1.0');
        }
        if ($('srvOtaLatestVerBadge')) {
          $('srvOtaLatestVerBadge').textContent = 'GitHub (' + (sOta.branch || 'server') + '): ' + (sOta.latestVersion ? ('v' + sOta.latestVersion) : '—');
          $('srvOtaLatestVerBadge').className = 'tag mono ' + (sOta.updateAvailable ? 'tag-warn' : 'tag-ok');
        }
        if ($('srvOtaCheckedTimeBadge')) {
          $('srvOtaCheckedTimeBadge').textContent = sOta.lastCheckedText ? ('Kiểm tra: ' + sOta.lastCheckedText) : 'Tự dò mỗi 15 phút';
        }
        if ($('srvOtaStatusTag')) {
          $('srvOtaStatusTag').textContent = sOta.updateAvailable
            ? ('Có bản mới v' + sOta.latestVersion)
            : (sOta.autoUpdateEnabled !== false ? 'Tự động OTA: Đang bật' : 'Tự động OTA: Tắt');
          $('srvOtaStatusTag').className = 'tag ' + (sOta.updateAvailable ? 'tag-warn' : (sOta.autoUpdateEnabled !== false ? 'tag-ok' : ''));
        }
        if ($('srvOtaMsgText')) {
          $('srvOtaMsgText').textContent = sOta.message || 'Đang theo dõi nhánh server trên GitHub tự động 24/7.';
          $('srvOtaMsgText').style.color = sOta.status === 'ERROR' ? 'var(--err-text)' : 'var(--ok-text)';
        }
        if ($('chkServerAutoOta') && document.activeElement !== $('chkServerAutoOta')) {
          $('chkServerAutoOta').checked = sOta.autoUpdateEnabled !== false;
        }
        if ($('srvOtaRepoInput') && document.activeElement !== $('srvOtaRepoInput') && !state.srvOtaInputDirty) {
          $('srvOtaRepoInput').value = sOta.repo || 'danhhoa20005/cardreader';
        }
        if ($('srvOtaBranchInput') && document.activeElement !== $('srvOtaBranchInput') && !state.srvOtaInputDirty) {
          $('srvOtaBranchInput').value = sOta.branch || 'server';
        }

        const al = ov.alerts || {};
        if ($('centralAlertStateBadge')) {
          $('centralAlertStateBadge').textContent = al.enabled ? 'Đang giám sát 24/7' : 'Đang tắt';
          $('centralAlertStateBadge').className = 'tag ' + (al.enabled ? 'tag-ok' : '');
        }
        if ($('caEnabled') && !state.alertsFormDirty) {
          $('caEnabled').checked = Boolean(al.enabled);
          $('caTgToken').placeholder = al.hasTelegramToken ? 'Đã lưu Bot Token (trống = giữ nguyên)' : '123456789:ABC-DEF...';
          $('caTgChatId').value = al.telegramChatId || '';
          $('caWebhookUrl').value = al.webhookUrl || '';
          $('caOfflineMin').value = al.offlineThresholdMin || 5;
          $('caPendingLimit').value = al.pendingCardsThreshold || 30;
          $('caNotifyRecovery').checked = al.notifyOnRecovery !== false;
        }

        const evBox = $('fleetEventsList');
        if (evBox) {
          const evs = Array.isArray(ov.fleetEvents) ? ov.fleetEvents : [];
          const evSig = JSON.stringify(evs);
          if (sigChanged('fleetEvents', evSig)) {
            evBox.textContent = '';
            if (!evs.length) {
              const empty = document.createElement('div');
              empty.className = 'panel-sub';
              empty.textContent = 'Hệ thống hoạt động ổn định — chưa có sự cố nào được ghi nhận.';
              evBox.appendChild(empty);
            } else {
              evs.forEach(function (ev) {
                const row = document.createElement('div');
                row.className = 'log-line';
                if (ev.level === 'ERROR' || ev.level === 'WARN') {
                  row.style.borderColor = 'var(--warn-border)';
                  row.style.color = ev.level === 'ERROR' ? 'var(--err-text)' : 'var(--warn-text)';
                } else if (ev.level === 'SUCCESS') {
                  row.style.borderColor = 'var(--ok-border)';
                }
                row.textContent = '[' + (ev.time || '--:--') + '] ' + (ev.title ? (ev.title + ': ') : '') + (ev.detail || '');
                evBox.appendChild(row);
              });
            }
          }
        }
      }

      function renderPaluzzBoxDetail(dev) {
        const runBadge = $('ccRunningBadge');
        if (dev.loginState === 'LOGGED_OUT') {
          runBadge.textContent = 'Chưa đăng nhập tài khoản đơn vị';
          runBadge.className = 'tag tag-warn';
        } else if (dev.attendanceRunning) {
          runBadge.textContent = 'ĐANG TRỰC QUÉT 24/7';
          runBadge.className = 'tag tag-ok';
        } else {
          runBadge.textContent = 'ĐANG TẠM DỪNG TRỰC';
          runBadge.className = 'tag tag-err';
        }

        const activeMode = String(dev.mode || (dev.config && dev.config.appMode) || 'PALUZZ').toUpperCase();
        $('ccEditionBadge').textContent = 'Chế độ: ' + (dev.modeLabel || activeMode);
        $('ccOrgBadge').textContent = (dev.schoolId || dev.loginState === 'LOGGED_IN')
          ? ('Đơn vị: ' + (dev.schoolName || dev.loggedInUser || dev.config.username || 'Đã đăng nhập'))
          : 'Chưa đăng nhập đơn vị';
        $('ccOrgBadge').className = 'tag ' + ((dev.schoolId || dev.loginState === 'LOGGED_IN') ? 'tag-ok' : 'tag-warn');
        $('ccTerminalsBadge').textContent = 'Máy chấm LAN: ' + (dev.fkTerminalsConnected || 0) + '/' + (dev.fkTerminalsTotal || 0) + ' máy';
        $('ccTerminalsBadge').className = 'tag ' + ((dev.fkTerminalsConnected || 0) > 0 ? 'tag-ok' : 'tag-warn');
        $('ccTodayBadge').textContent = 'Hôm nay: ' + (dev.totalCheckInsToday || 0) + ' lượt' + ((dev.pendingCheckInCount || 0) > 0 ? (' • Chờ bù: ' + dev.pendingCheckInCount) : '');

        document.querySelectorAll('[data-cc-mode]').forEach(function (b) {
          b.classList.toggle('is-active', b.getAttribute('data-cc-mode') === activeMode);
        });

        if (state.formDirtyForDevice !== dev.deviceId) {
          $('ccSchoolGroup').value = (dev.schoolGroup === 'Chưa đặt nhóm phân loại' || dev.schoolGroup === 'Chưa phân nhóm trường') ? (dev.schoolName || '') : dev.schoolGroup;
          $('ccDeviceName').value = dev.config.deviceName || dev.deviceName || '';
          $('ccAppMode').value = activeMode;
          $('ccUsername').value = dev.config.username || '';
          $('ccPassword').value = '';
          $('ccPassword').placeholder = dev.config.hasPassword ? 'Đã lưu mật khẩu — bỏ trống nếu không đổi' : 'Nhập mật khẩu đơn vị...';
          if ($('ccAutoOta')) $('ccAutoOta').checked = dev.config.autoInstallUpdate !== false;
        }
        $('ccNewTermHikPass').placeholder = dev.hasSavedHikAuth
          ? 'Đã nhớ MK Hikvision (trống = dùng lại)'
          : 'Mật khẩu Hikvision (nhập 1 lần tự nhớ)';

        $('ccOtaTag').textContent = dev.updateAvailable ? ('Có v' + dev.updateLatestVersion) : ('v' + dev.versionName);
        $('ccOtaTag').className = 'tag ' + (dev.updateAvailable ? 'tag-warn' : 'tag-ok');
        $('ccOtaMsg').textContent = dev.updateMessage || (dev.updateAvailable
          ? ('Đã có bản mới v' + dev.updateLatestVersion + ' trên danhhoa20005/paluzz')
          : ('Đang chạy bản v' + dev.versionName + ' • Kho: ' + (dev.config.githubRepo || 'danhhoa20005/paluzz')));

        // Danh sách máy chấm công Hikvision & FKAttend gắn với TV Box paluzz này
        const termBox = $('ccTerminalsList');
        termBox.textContent = '';
        const terminals = Array.isArray(dev.fkTerminals) ? dev.fkTerminals : [];
        const targetSel = $('ccTargetTerminalSelect');
        const prevTarget = targetSel.value || 'ALL';
        targetSel.textContent = '';
        const allOpt = document.createElement('option');
        allOpt.value = 'ALL';
        allOpt.textContent = 'Tất cả máy chấm đang kết nối (' + (dev.fkTerminalsConnected || 0) + ' máy)';
        targetSel.appendChild(allOpt);

        if (!terminals.length) {
          const emptyT = document.createElement('div');
          emptyT.className = 'panel-sub';
          emptyT.textContent = 'Chưa có máy chấm công nào trong danh sách của Box này. Hãy bấm "Quét & Nối LAN (Hik + FK)" hoặc thêm IP bên dưới.';
          termBox.appendChild(emptyT);
        } else {
          terminals.forEach(function (t) {
            const isHik = String(t.protocol || '').toUpperCase() === 'HIKVISION';
            const termKey = t.key || t.ip;
            if (t.connected) {
              const opt = document.createElement('option');
              opt.value = termKey;
              opt.textContent = (t.name || t.ip) + ' (' + (isHik ? 'Hikvision' : 'FK') + ' • ' + t.ip + ':' + (t.port || (isHik ? 80 : 5005)) + ')';
              targetSel.appendChild(opt);
            }

            const row = document.createElement('div');
            row.style.display = 'flex';
            row.style.alignItems = 'center';
            row.style.justifyContent = 'space-between';
            row.style.gap = '8px';
            row.style.padding = '8px 10px';
            row.style.borderRadius = '8px';
            row.style.background = 'var(--surface-2)';
            row.style.border = '1px solid var(--border)';
            row.style.flexWrap = 'wrap';

            const info = document.createElement('div');
            const title = document.createElement('div');
            title.style.fontWeight = '700';
            title.style.fontSize = '0.84rem';
            title.textContent = '[' + (isHik ? 'Hikvision' : 'FK') + '] ' + (t.name || '(Chưa đặt tên)') + '  •  ' + t.ip + ':' + (t.port || (isHik ? 80 : 5005));
            const sub = document.createElement('div');
            sub.style.fontSize = '0.75rem';
            sub.style.color = t.connected ? 'var(--ok-text)' : 'var(--err-text)';
            sub.textContent = t.status || (t.connected ? 'Đã kết nối' : 'Chưa kết nối');
            info.appendChild(title);
            info.appendChild(sub);

            const acts = document.createElement('div');
            acts.style.display = 'flex';
            acts.style.gap = '6px';
            acts.style.flexWrap = 'wrap';

            if (isHik && t.connected) {
              const btnDoor = document.createElement('button');
              btnDoor.type = 'button';
              btnDoor.className = 'btn btn-accent btn-sm';
              btnDoor.textContent = 'Mở cửa';
              btnDoor.addEventListener('click', function () {
                sendDeviceCommand('chamcong', { action: 'hik_door', payload: { key: termKey, cmd: 'open' } });
              });
              acts.appendChild(btnDoor);
            }

            const btnRec = document.createElement('button');
            btnRec.type = 'button';
            btnRec.className = 'btn btn-outline btn-sm';
            btnRec.textContent = 'Nối lại';
            btnRec.addEventListener('click', function () {
              sendDeviceCommand('chamcong', { action: 'reconnect_terminal', payload: { key: termKey, ip: t.ip } });
            });

            const btnRen = document.createElement('button');
            btnRen.type = 'button';
            btnRen.className = 'btn btn-outline btn-sm';
            btnRen.textContent = 'Đổi tên';
            btnRen.addEventListener('click', function () {
              const nextName = window.prompt('Nhập tên phòng / cổng cho máy chấm ' + t.ip + ':', t.rawName || t.name || '');
              if (nextName === null) return;
              sendDeviceCommand('chamcong', { action: 'rename_terminal', payload: { key: termKey, ip: t.ip, name: nextName.trim() } });
            });

            const btnDel = document.createElement('button');
            btnDel.type = 'button';
            btnDel.className = 'btn btn-danger btn-sm';
            btnDel.textContent = 'Xóa';
            btnDel.addEventListener('click', function () {
              if (!window.confirm('Xóa máy chấm công ' + (t.name || t.ip) + ' khỏi TV Box này?')) return;
              sendDeviceCommand('chamcong', { action: 'remove_terminal', payload: { key: termKey, ip: t.ip } });
            });

            acts.appendChild(btnRec);
            acts.appendChild(btnRen);
            acts.appendChild(btnDel);
            row.appendChild(info);
            row.appendChild(acts);
            termBox.appendChild(row);
          });
        }
        if (Array.from(targetSel.options).some(function (o) { return o.value === prevTarget; })) {
          targetSel.value = prevTarget;
        }

        const pushSum = $('ccLastPushSummary');
        if (dev.lastPushSummary) {
          pushSum.hidden = false;
          pushSum.textContent = dev.lastPushSummary;
        } else {
          pushSum.hidden = true;
        }

        // Bảng danh sách người trên máy chấm công (nếu đã bấm Đọc danh sách)
        const usersWrap = $('ccDeviceUsersWrap');
        const report = dev.cachedDeviceUsers;
        if (report && Array.isArray(report.machines)) {
          usersWrap.hidden = false;
          $('ccDeviceUsersTitle').textContent = 'Người đang lưu trên máy (' + (report.totalUsers || 0) + ' người • đọc lúc ' + (report.fetchedAt || '') + ')';
          const listEl = $('ccDeviceUsersList');
          listEl.textContent = '';
          const q = (state.ccUserFilter || '').trim().toLowerCase();
          let shown = 0;
          report.machines.forEach(function (m) {
            (m.users || []).forEach(function (u) {
              const lineStr = String(u.cardId) + ' ' + (u.nameOnDevice || '') + ' ' + (u.systemName || '') + ' ' + (m.name || m.ip || '');
              if (q && !lineStr.toLowerCase().includes(q)) return;
              shown++;
              const item = document.createElement('div');
              item.className = 'log-line';
              item.style.display = 'flex';
              item.style.justifyContent = 'space-between';
              item.style.alignItems = 'center';
              item.style.gap = '8px';

              const left = document.createElement('span');
              const faceTag = (u.faceCount !== undefined && u.faceCount > 0) ? (' • Mặt: ' + u.faceCount) : '';
              left.textContent = '[' + (m.name || m.ip) + '] Mã ' + u.cardId + ' • Trên máy: ' + (u.nameOnDevice || '—') +
                (u.systemName ? (' • Hệ thống: ' + u.systemName) : '') + faceTag;

              const delU = document.createElement('button');
              delU.type = 'button';
              delU.className = 'btn btn-danger btn-sm';
              delU.style.minHeight = '26px';
              delU.style.padding = '2px 8px';
              delU.textContent = 'Xóa';
              delU.addEventListener('click', function () {
                if (!window.confirm('Xóa người mã ' + u.cardId + ' (' + (u.systemName || u.nameOnDevice || '') + ') khỏi máy ' + (m.name || m.ip) + '?')) return;
                sendDeviceCommand('chamcong', {
                  action: 'delete_terminal_user',
                  payload: {
                    key: m.key || '',
                    ip: m.ip || '',
                    employeeNo: String(u.employeeNo || u.cardId || ''),
                    enrollNumber: (u.enrollNumber !== undefined ? Number(u.enrollNumber) : -1)
                  }
                });
              });

              item.appendChild(left);
              item.appendChild(delU);
              listEl.appendChild(item);
            });
          });
          if (shown === 0) {
            const none = document.createElement('div');
            none.className = 'panel-sub';
            none.textContent = 'Không có người nào khớp từ khóa.';
            listEl.appendChild(none);
          }
        } else {
          usersWrap.hidden = true;
        }

        // Nhật ký Máy Chấm Công
        const ccLogSig = dev.deviceId + '|' + JSON.stringify(dev.logs || []);
        if (sigChanged('ccLogs', ccLogSig)) {
          const logBox = $('ccLogs');
          const prevCcScroll = logBox.scrollTop;
          logBox.textContent = '';
          if (!dev.logs || !dev.logs.length) {
            const empty = document.createElement('div');
            empty.className = 'panel-sub';
            empty.textContent = 'Chưa có nhật ký mới.';
            logBox.appendChild(empty);
          } else {
            dev.logs.forEach(function (item) {
              const row = document.createElement('div');
              row.className = 'log-line';
              if (item.ok === false || item.level === 'WARN') {
                row.style.borderColor = 'var(--err-border)';
                row.style.color = 'var(--err-text)';
              } else if (item.isAttendance) {
                row.style.borderColor = 'var(--ok-border)';
              }
              row.textContent = '[' + (item.time || '--:--') + '] ' + (item.message || '');
              logBox.appendChild(row);
            });
          }
          logBox.scrollTop = prevCcScroll;
        }
      }

      async function fetchLiveScreenshot() {
        if (state.isFetchingShot || document.hidden || state.mainTab !== 'fleet' || !state.selectedDeviceId) return;
        const dev = getSelectedDevice();
        const isPaluzz = isPaluzzBox(dev);
        const img = $(isPaluzz ? 'ccPreviewImg' : 'remotePreviewImg');
        const empty = $(isPaluzz ? 'ccPreviewEmpty' : 'remotePreviewEmpty');
        const hud = $(isPaluzz ? 'ccPreviewHud' : 'remotePreviewHud');
        if (!dev || !dev.online) {
          img.hidden = true;
          if (hud) hud.hidden = true;
          empty.hidden = false;
          empty.textContent = isPaluzz
            ? 'TV Box Máy Chấm Công (paluzz) hiện đang tắt hoặc mất kết nối Internet.'
            : 'TV Box Quẹt Thẻ (cardreader) hiện đang tắt nguồn hoặc mất Internet tại trường.';
          return;
        }
        state.isFetchingShot = true;
        try {
          const resp = await fetch('/api/admin/devices/' + encodeURIComponent(dev.deviceId) + '/screenshot?t=' + Date.now(), {
            headers: authHeaders(false),
            cache: 'no-store'
          });
          if (resp.status === 200) {
            const blob = await resp.blob();
            const nextUrl = URL.createObjectURL(blob);
            const pre = new Image();
            pre.src = nextUrl;
            if (typeof pre.decode === 'function') {
              await pre.decode().catch(function () {});
            }
            const prevUrl = state.lastBlobUrl;
            state.lastBlobUrl = nextUrl;
            img.src = nextUrl;
            img.hidden = false;
            empty.hidden = true;
            if (hud) {
              const nowStr = new Date().toLocaleTimeString('vi-VN', { hour12: false });
              hud.textContent = '● Trực tiếp • ' + nowStr;
              hud.hidden = false;
            }
            if (prevUrl) setTimeout(function () { URL.revokeObjectURL(prevUrl); }, 120);
          } else {
            if (hud) hud.hidden = true;
            empty.textContent = (!isPaluzz && dev.currentScreen === 'BACKGROUND')
              ? 'Ứng dụng trên TV đang ở nền. Bấm "Mở màn hình Đón Trả" bên dưới để bật lên TV.'
              : 'Đang chờ khung hình trực tiếp từ TV Box...';
          }
        } catch (_) {
        } finally {
          state.isFetchingShot = false;
        }
      }

      function sendCommandOverAdminWs(deviceId, commandType, payload) {
        return new Promise(function (resolve) {
          if (!state.ws || state.ws.readyState !== 1) {
            resolve(undefined);
            return;
          }
          const reqId = 'adm_cmd_' + (state.wsCmdSeq++) + '_' + Date.now();
          const timer = setTimeout(function () {
            delete state.wsCmdWaiters[reqId];
            resolve(undefined);
          }, 5600);
          state.wsCmdWaiters[reqId] = { resolve: resolve, timer: timer };
          try {
            state.ws.send(JSON.stringify({
              type: 'admin_cmd',
              reqId: reqId,
              deviceId: deviceId,
              commandType: commandType,
              payload: payload
            }));
          } catch (_) {
            clearTimeout(timer);
            delete state.wsCmdWaiters[reqId];
            resolve(undefined);
          }
        });
      }

      async function sendDeviceCommand(commandType, payload) {
        const dev = getSelectedDevice();
        if (!dev) return;
        let res = await sendCommandOverAdminWs(dev.deviceId, commandType, payload);
        if (res !== undefined) {
          if (!res || res.ok === false) {
            toast((res && res.message) || 'Thiết bị báo lỗi khi thực thi lệnh.', true);
            return;
          }
          toast(res.message || 'Đã thực thi lệnh qua WebSocket.');
          setTimeout(fetchLiveScreenshot, 650);
          return;
        }
        res = await api('POST', '/api/admin/devices/' + encodeURIComponent(dev.deviceId) + '/command', {
          commandType: commandType,
          payload: payload
        });
        if (res) {
          toast(res.message || 'Đã gửi lệnh.');
          setTimeout(fetchLiveScreenshot, 750);
        }
      }

      async function saveSelectedDeviceConfig(connectNow) {
        const dev = getSelectedDevice();
        if (!dev) return;
        const payload = {
          schoolGroup: $('rcSchoolGroup').value.trim(),
          deviceName: $('rcDeviceName').value.trim(),
          targetUrl: $('rcTargetUrl').value,
          autoRouteAfterLogin: $('rcAutoRoute').value,
          username: $('rcUsername').value.trim(),
          password: $('rcPassword').value,
          keepExistingPassword: true,
          countdownSeconds: Number($('rcCountdown').value) || 30,
          kioskWatchdogEnabled: $('rcWatchdog').checked,
          autoInstallUpdate: $('rcAutoOta') ? $('rcAutoOta').checked : true,
          connectNow: connectNow
        };
        const pinVal = $('rcNewPin').value.trim();
        if (pinVal) payload.newPin = pinVal;

        const res = await api('POST', '/api/admin/devices/' + encodeURIComponent(dev.deviceId) + '/config', payload);
        if (res) {
          state.formDirtyForDevice = '';
          $('rcPassword').value = '';
          $('rcNewPin').value = '';
          toast(res.message || 'Đã lưu cấu hình.');
          if (res.device) mergeSingleDevice(res.device);
        }
      }

      function switchMainTab(tab) {
        state.mainTab = tab;
        document.querySelectorAll('[data-main-tab]').forEach(function (b) {
          b.classList.toggle('is-active', b.getAttribute('data-main-tab') === tab);
        });
        $('main-tab-fleet').hidden = tab !== 'fleet';
        $('main-tab-batch').hidden = tab !== 'batch';
        $('main-tab-remote').hidden = tab !== 'remote';
        if (tab === 'fleet') fetchLiveScreenshot();
      }

      function bindUiEvents() {
        $('loginForm').addEventListener('submit', async function (ev) {
          ev.preventDefault();
          $('loginErr').hidden = true;
          const resp = await fetch('/api/auth/login', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              username: $('loginUser').value.trim(),
              password: $('loginPass').value
            })
          });
          const data = await resp.json().catch(function () { return {}; });
          if (!resp.ok || !data.ok) {
            $('loginErr').textContent = data.message || 'Đăng nhập thất bại.';
            $('loginErr').hidden = false;
            return;
          }
          state.token = data.token || '';
          localStorage.setItem('cr_central_token', state.token);
          $('loginPass').value = '';
          showAppView();
        });

        $('btnLogoutAdmin').addEventListener('click', async function () {
          await api('POST', '/api/auth/logout', {});
          state.token = '';
          localStorage.removeItem('cr_central_token');
          showLoginView();
        });

        function syncThemeButtonLabel() {
          const cur = document.documentElement.getAttribute('data-theme') || 'dark';
          $('btnTheme').textContent = cur === 'light' ? '🌙 Nền tối' : '☀ Nền sáng';
        }
        syncThemeButtonLabel();
        $('btnTheme').addEventListener('click', function () {
          const cur = document.documentElement.getAttribute('data-theme');
          const next = cur === 'light' ? 'dark' : 'light';
          document.documentElement.setAttribute('data-theme', next);
          localStorage.setItem('cr_central_theme', next);
          syncThemeButtonLabel();
        });

        document.addEventListener('keydown', function (ev) {
          if (ev.key === 'Escape') {
            if ($('classifyModal') && !$('classifyModal').hidden) $('classifyModal').hidden = true;
            if ($('pairModal') && !$('pairModal').hidden) $('pairModal').hidden = true;
          } else if (ev.key === '/' && !['INPUT', 'TEXTAREA', 'SELECT'].includes((document.activeElement && document.activeElement.tagName) || '')) {
            if (!$('appView').hidden && state.mainTab === 'fleet' && $('searchBoxInput')) {
              ev.preventDefault();
              $('searchBoxInput').focus();
            }
          }
        });

        document.querySelectorAll('[data-main-tab]').forEach(function (btn) {
          btn.addEventListener('click', function () {
            switchMainTab(this.getAttribute('data-main-tab'));
          });
        });

        $('btnJumpSecurity').addEventListener('click', function () {
          switchMainTab('remote');
          $('cpOld').focus();
        });

        document.querySelectorAll('[data-cat-filter]').forEach(function (btn) {
          btn.addEventListener('click', function () {
            state.categoryFilter = this.getAttribute('data-cat-filter') || 'ALL';
            if (state.overview) {
              const visible = (state.overview.devices || []).filter(function (d) {
                const cat = isPaluzzBox(d) ? 'PALUZZ_BOX' : 'TV_BOX';
                return state.categoryFilter === 'ALL' || cat === state.categoryFilter;
              });
              if (visible.length > 0 && !visible.some(function (d) { return d.deviceId === state.selectedDeviceId; })) {
                selectDevice(visible[0].deviceId);
                return;
              }
              renderAll();
            }
          });
        });

        $('schoolFilterSelect').addEventListener('change', function () {
          state.schoolFilter = this.value;
          renderAll();
        });

        $('groupByModeSelect').addEventListener('change', function () {
          state.groupByMode = this.value || 'GROUP';
          localStorage.setItem('cr_group_by_mode', state.groupByMode);
          if (state.overview) renderDeviceList(state.overview.devices || []);
        });

        $('searchBoxInput').addEventListener('input', function () {
          state.searchQuery = this.value;
          if (state.overview) renderDeviceList(state.overview.devices || []);
        });

        // Modal Đặt Tên & Phân Loại Thiết Bị 1 chạm
        $('btnOpenClassifyCurrent').addEventListener('click', function () {
          const dev = getSelectedDevice();
          if (dev) openClassifyModal(dev);
        });
        $('btnCloseClassifyModal').addEventListener('click', function () {
          $('classifyModal').hidden = true;
        });
        document.querySelectorAll('[data-preset-tag]').forEach(function (b) {
          b.addEventListener('click', function () {
            $('clsCustomTag').value = this.getAttribute('data-preset-tag') || '';
          });
        });
        $('classifyForm').addEventListener('submit', async function (ev) {
          ev.preventDefault();
          const id = $('clsDeviceId').value;
          if (!id) return;
          const res = await api('POST', '/api/admin/devices/' + encodeURIComponent(id) + '/classify', {
            deviceName: $('clsDeviceName').value.trim(),
            schoolGroup: $('clsSchoolGroup').value.trim(),
            customTag: $('clsCustomTag').value.trim(),
            notes: $('clsNotes').value.trim()
          });
          if (res) {
            $('classifyModal').hidden = true;
            toast(res.message || 'Đã lưu Tên & Phân loại.');
            if (res.device) mergeSingleDevice(res.device);
            else refreshOverview();
          }
        });

        // Chạm hình ảnh TV để click từ xa
        $('chkRemoteTap').addEventListener('change', function () {
          $('remotePreviewBox').classList.toggle('is-touchable', this.checked);
        });

        $('remotePreviewBox').addEventListener('click', function (ev) {
          if (!$('chkRemoteTap').checked) return;
          const img = $('remotePreviewImg');
          if (img.hidden) return;
          const r = img.getBoundingClientRect();
          if (r.width <= 0 || r.height <= 0) return;
          const nx = Math.max(0, Math.min(1, (ev.clientX - r.left) / r.width));
          const ny = Math.max(0, Math.min(1, (ev.clientY - r.top) / r.height));
          const boxRect = $('remotePreviewBox').getBoundingClientRect();
          spawnTapRipple($('remotePreviewBox'), (ev.clientX - boxRect.left) / Math.max(1, boxRect.width), (ev.clientY - boxRect.top) / Math.max(1, boxRect.height));
          sendDeviceCommand('action', { action: 'tap', payload: { nx: nx, ny: ny } });
        });

        $('btnForceShot').addEventListener('click', async function () {
          const dev = getSelectedDevice();
          if (!dev) return;
          await api('POST', '/api/admin/devices/' + encodeURIComponent(dev.deviceId) + '/watch', {});
          setTimeout(fetchLiveScreenshot, 500);
        });

        document.querySelectorAll('[data-dev-action]').forEach(function (btn) {
          btn.addEventListener('click', function () {
            sendDeviceCommand('action', { action: this.getAttribute('data-dev-action'), payload: {} });
          });
        });

        document.querySelectorAll('[data-quick-domain]').forEach(function (btn) {
          btn.addEventListener('click', async function () {
            const dev = getSelectedDevice();
            if (!dev) return;
            const dom = this.getAttribute('data-quick-domain');
            const res = await api('POST', '/api/admin/devices/' + encodeURIComponent(dev.deviceId) + '/config', {
              targetUrl: dom,
              keepExistingPassword: true,
              connectNow: true
            });
            if (res) {
              toast(res.message);
              if (res.device) mergeSingleDevice(res.device);
            }
          });
        });

        $('remoteCardForm').addEventListener('submit', function (ev) {
          ev.preventDefault();
          const code = $('remoteCardInput').value.trim();
          if (!code) return;
          sendDeviceCommand('card_scan', { cardCode: code, submit: true });
          $('remoteCardInput').value = '';
        });

        document.querySelectorAll('[data-rkey]').forEach(function (btn) {
          btn.addEventListener('click', function () {
            sendDeviceCommand('action', { action: 'key', payload: { key: this.getAttribute('data-rkey') } });
          });
        });

        document.querySelectorAll('[data-rscroll]').forEach(function (btn) {
          btn.addEventListener('click', function () {
            sendDeviceCommand('action', { action: 'scroll', payload: { dx: 0, dy: Number(this.getAttribute('data-rscroll')) } });
          });
        });

        document.querySelectorAll('[data-rzoom]').forEach(function (btn) {
          btn.addEventListener('click', function () {
            sendDeviceCommand('action', { action: 'zoom', payload: { zoomPercent: Number(this.getAttribute('data-rzoom')) } });
          });
        });

        ['rcSchoolGroup', 'rcDeviceName', 'rcTargetUrl', 'rcAutoRoute', 'rcUsername', 'rcPassword', 'rcNewPin', 'rcCountdown', 'rcWatchdog', 'rcAutoOta'].forEach(function (id) {
          if (!$(id)) return;
          $(id).addEventListener('input', function () { state.formDirtyForDevice = state.selectedDeviceId; });
          $(id).addEventListener('change', function () { state.formDirtyForDevice = state.selectedDeviceId; });
        });

        $('remoteConfigForm').addEventListener('submit', function (ev) {
          ev.preventDefault();
          saveSelectedDeviceConfig(true);
        });
        $('btnSaveConfigQuiet').addEventListener('click', function () {
          saveSelectedDeviceConfig(false);
        });

        $('btnRemoteCheckOta').addEventListener('click', function () {
          sendDeviceCommand('update_check', { repoOverride: '' });
        });
        $('btnRemoteInstallOta').addEventListener('click', function () {
          sendDeviceCommand('update_install', { forceInstall: false, directApkUrl: '' });
        });
        if ($('btnRemoteExportOfflineCsv')) {
          $('btnRemoteExportOfflineCsv').addEventListener('click', function () {
            const dev = getSelectedDevice();
            if (!dev) return;
            if (!dev.online || !dev.wsConnected) {
              toast('TV Box hiện đang ngoại tuyến — hãy đợi máy có mạng hoặc tải trực tiếp qua Localhost LAN (:8686) tại trường.', true);
              return;
            }
            const slug = String(dev.deviceName || dev.deviceId).replace(/[^a-zA-Z0-9_-]+/g, '_') || 'tvbox';
            downloadAdminFile(
              '/api/admin/devices/' + encodeURIComponent(dev.deviceId) + '/offline-cards-csv',
              'the_ngoai_tuyen_' + slug + '.csv'
            );
          });
        }

        // Sự kiện điều khiển riêng cho Phân loại 2: TV Box Máy Chấm Công (paluzz)
        function openFullPaluzzRemoteConsole() {
          const dev = getSelectedDevice();
          if (!dev) return;
          if (!dev.online || !dev.wsConnected) {
            toast('Thiết bị hiện đang ngoại tuyến — nếu đang ở cùng mạng LAN bạn có thể bấm nút "Localhost LAN", hoặc dùng Cấu hình chờ bên dưới.', true);
            return;
          }
          window.open('/remote-console/' + encodeURIComponent(dev.deviceId) + '/', '_blank');
        }
        $('btnOpenFullPaluzzConsole').addEventListener('click', openFullPaluzzRemoteConsole);
        $('btnOpenFullPaluzzConsole2').addEventListener('click', openFullPaluzzRemoteConsole);

        $('chkCcRemoteTap').addEventListener('change', function () {
          $('ccPreviewBox').classList.toggle('is-touchable', this.checked);
        });
        $('ccPreviewBox').addEventListener('click', function (ev) {
          if (!$('chkCcRemoteTap').checked) return;
          const img = $('ccPreviewImg');
          if (img.hidden) return;
          const r = img.getBoundingClientRect();
          if (r.width <= 0 || r.height <= 0) return;
          const nx = Math.max(0, Math.min(1, (ev.clientX - r.left) / r.width));
          const ny = Math.max(0, Math.min(1, (ev.clientY - r.top) / r.height));
          const boxRect = $('ccPreviewBox').getBoundingClientRect();
          spawnTapRipple($('ccPreviewBox'), (ev.clientX - boxRect.left) / Math.max(1, boxRect.width), (ev.clientY - boxRect.top) / Math.max(1, boxRect.height));
          sendDeviceCommand('chamcong', { action: 'tap', payload: { nx: nx, ny: ny } });
        });
        document.querySelectorAll('[data-cc-rkey]').forEach(function (btn) {
          btn.addEventListener('click', function () {
            sendDeviceCommand('chamcong', { action: 'key', payload: { key: this.getAttribute('data-cc-rkey') } });
          });
        });
        document.querySelectorAll('[data-cc-sys]').forEach(function (btn) {
          btn.addEventListener('click', function () {
            sendDeviceCommand('chamcong', { action: this.getAttribute('data-cc-sys'), payload: {} });
          });
        });
        document.querySelectorAll('[data-cc-mode]').forEach(function (btn) {
          btn.addEventListener('click', async function () {
            const dev = getSelectedDevice();
            if (!dev) return;
            const m = this.getAttribute('data-cc-mode');
            if (dev.online) {
              sendDeviceCommand('chamcong', { action: 'switch_mode', payload: { mode: m } });
            } else {
              const res = await api('POST', '/api/admin/devices/' + encodeURIComponent(dev.deviceId) + '/config', {
                appMode: m,
                keepExistingPassword: true,
                connectNow: true
              });
              if (res) {
                toast(res.message);
                if (res.device) mergeSingleDevice(res.device);
              }
            }
          });
        });

        $('btnCcForceShot').addEventListener('click', async function () {
          const dev = getSelectedDevice();
          if (!dev) return;
          await api('POST', '/api/admin/devices/' + encodeURIComponent(dev.deviceId) + '/watch', {});
          setTimeout(fetchLiveScreenshot, 450);
        });
        $('btnCcStart').addEventListener('click', function () {
          sendDeviceCommand('chamcong', { action: 'start_attendance', payload: {} });
        });
        $('btnCcStop').addEventListener('click', function () {
          sendDeviceCommand('chamcong', { action: 'stop_attendance', payload: {} });
        });
        $('btnCcScanLan').addEventListener('click', function () {
          sendDeviceCommand('chamcong', { action: 'scan_lan', payload: {} });
        });
        $('btnCcReconnectAll').addEventListener('click', function () {
          sendDeviceCommand('chamcong', { action: 'reconnect_all', payload: {} });
        });
        $('ccNewTermProto').addEventListener('change', function () {
          const isHik = this.value === 'HIKVISION';
          $('ccNewTermPort').value = isHik ? '80' : '5005';
          $('ccNewTermHikPass').hidden = !isHik;
        });
        $('ccAddTerminalForm').addEventListener('submit', function (ev) {
          ev.preventDefault();
          const protocol = $('ccNewTermProto').value || 'HIKVISION';
          const ip = $('ccNewTermIp').value.trim();
          const port = Number($('ccNewTermPort').value) || (protocol === 'HIKVISION' ? 80 : 5005);
          const name = $('ccNewTermName').value.trim();
          const accessPassword = $('ccNewTermHikPass').value;
          if (!ip) return;
          sendDeviceCommand('chamcong', {
            action: 'add_terminal',
            payload: { protocol: protocol, ip: ip, port: port, name: name, accessPassword: accessPassword }
          });
          $('ccNewTermIp').value = '';
          $('ccNewTermName').value = '';
          $('ccNewTermHikPass').value = '';
        });
        $('btnCcPushMembers').addEventListener('click', function () {
          const selVal = $('ccTargetTerminalSelect').value || 'ALL';
          sendDeviceCommand('chamcong', {
            action: 'push_members',
            payload: { targetKey: selVal, targetIp: selVal }
          });
        });
        $('btnCcReadUsers').addEventListener('click', function () {
          const selVal = $('ccTargetTerminalSelect').value || 'ALL';
          sendDeviceCommand('chamcong', {
            action: 'read_terminal_users',
            payload: { targetKey: selVal, targetIp: selVal }
          });
        });
        $('ccUserSearchInput').addEventListener('input', function () {
          state.ccUserFilter = this.value;
          const dev = getSelectedDevice();
          if (isPaluzzBox(dev)) renderPaluzzBoxDetail(dev);
        });
        $('btnCcCheckOta').addEventListener('click', function () {
          sendDeviceCommand('update_check', { repoOverride: '' });
        });
        $('btnCcInstallOta').addEventListener('click', function () {
          sendDeviceCommand('update_install', { forceInstall: false });
        });
        $('btnCcClearLogs').addEventListener('click', function () {
          sendDeviceCommand('chamcong', { action: 'clear_logs', payload: {} });
        });

        ['ccSchoolGroup', 'ccDeviceName', 'ccAppMode', 'ccUsername', 'ccPassword', 'ccAutoOta'].forEach(function (id) {
          if (!$(id)) return;
          $(id).addEventListener('input', function () { state.formDirtyForDevice = state.selectedDeviceId; });
          $(id).addEventListener('change', function () { state.formDirtyForDevice = state.selectedDeviceId; });
        });

        async function savePaluzzBoxConfig(autoStartNow) {
          const dev = getSelectedDevice();
          if (!dev) return;
          const payload = {
            schoolGroup: $('ccSchoolGroup').value.trim(),
            deviceName: $('ccDeviceName').value.trim(),
            appMode: $('ccAppMode').value,
            username: $('ccUsername').value.trim(),
            password: $('ccPassword').value,
            autoInstallUpdate: $('ccAutoOta') ? $('ccAutoOta').checked : true,
            keepExistingPassword: true,
            connectNow: autoStartNow
          };
          const res = await api('POST', '/api/admin/devices/' + encodeURIComponent(dev.deviceId) + '/config', payload);
          if (res) {
            state.formDirtyForDevice = '';
            $('ccPassword').value = '';
            toast(res.message || 'Đã lưu cấu hình cho TV Box Máy Chấm Công (paluzz).');
            if (res.device) mergeSingleDevice(res.device);
          }
        }
        $('ccConfigForm').addEventListener('submit', function (ev) {
          ev.preventDefault();
          savePaluzzBoxConfig(true);
        });
        $('btnCcSaveQuiet').addEventListener('click', function () {
          savePaluzzBoxConfig(false);
        });

        $('btnDeleteDevice').addEventListener('click', async function () {
          const dev = getSelectedDevice();
          if (!dev) return;
          if (!window.confirm('Xóa "' + dev.deviceName + '" khỏi danh sách quản lý?')) return;
          const res = await api('DELETE', '/api/admin/devices/' + encodeURIComponent(dev.deviceId));
          if (res) {
            toast(res.message);
            state.selectedDeviceId = '';
            refreshOverview();
          }
        });

        // Batch theo đúng danh sách các thiết bị đã tích chọn theo tên ở từng phân loại!
        $('batchSearchInput').addEventListener('input', function () {
          state.batchSearchQuery = this.value;
          renderAll();
        });
        $('btnBatchSelectAll').addEventListener('click', function () {
          ((state.overview && state.overview.devices) || []).forEach(function (d) { state.batchSelectedIds.add(d.deviceId); });
          renderAll();
        });
        $('btnBatchSelectOnline').addEventListener('click', function () {
          state.batchSelectedIds.clear();
          ((state.overview && state.overview.devices) || []).forEach(function (d) { if (d.online) state.batchSelectedIds.add(d.deviceId); });
          renderAll();
        });
        $('btnBatchClearSelection').addEventListener('click', function () {
          state.batchSelectedIds.clear();
          renderAll();
        });
        $('btnSelectAllTvCol').addEventListener('click', function () {
          ((state.overview && state.overview.devices) || []).forEach(function (d) { if (!isPaluzzBox(d)) state.batchSelectedIds.add(d.deviceId); });
          renderAll();
        });
        $('btnClearTvCol').addEventListener('click', function () {
          ((state.overview && state.overview.devices) || []).forEach(function (d) { if (!isPaluzzBox(d)) state.batchSelectedIds.delete(d.deviceId); });
          renderAll();
        });
        $('btnSelectAllPzCol').addEventListener('click', function () {
          ((state.overview && state.overview.devices) || []).forEach(function (d) { if (isPaluzzBox(d)) state.batchSelectedIds.add(d.deviceId); });
          renderAll();
        });
        $('btnClearPzCol').addEventListener('click', function () {
          ((state.overview && state.overview.devices) || []).forEach(function (d) { if (isPaluzzBox(d)) state.batchSelectedIds.delete(d.deviceId); });
          renderAll();
        });

        $('btnBatchAssignGroup').addEventListener('click', async function () {
          const targets = Array.from(state.batchSelectedIds);
          if (!targets.length) {
            toast('Vui lòng tích chọn ít nhất 1 thiết bị bên dưới trước khi gán phân loại.', true);
            return;
          }
          const groupVal = $('batchAssignGroupInput').value.trim();
          const tagVal = $('batchAssignTagInput').value.trim();
          if (!groupVal && !tagVal) {
            toast('Nhập Tên Nhóm Phân Loại hoặc Nhãn Vị Trí cần gán.', true);
            $('batchAssignGroupInput').focus();
            return;
          }
          const payload = { targets: targets, operation: 'classify' };
          if (groupVal) payload.schoolGroup = groupVal;
          if (tagVal) payload.customTag = tagVal;
          const res = await api('POST', '/api/admin/batch', payload);
          if (res) {
            $('batchAssignGroupInput').value = '';
            $('batchAssignTagInput').value = '';
            toast(res.message);
            refreshOverview();
          }
        });

        function resolveBatchCriteria(categoryFilter) {
          const allDevs = (state.overview && state.overview.devices) || [];
          const picked = allDevs.filter(function (d) {
            const matchCat = categoryFilter === 'PALUZZ_BOX' ? isPaluzzBox(d) : !isPaluzzBox(d);
            return matchCat && state.batchSelectedIds.has(d.deviceId);
          }).map(function (d) { return d.deviceId; });
          return { targets: picked, categoryFilter: categoryFilter };
        }

        async function runBatchCommand(categoryFilter, commandType, payload) {
          const criteria = resolveBatchCriteria(categoryFilter);
          if (!criteria.targets || criteria.targets.length === 0) {
            toast('Chưa có thiết bị nào được tích chọn ở cột này! Hãy tích chọn ít nhất 1 máy theo tên.', true);
            return;
          }
          const res = await api('POST', '/api/admin/batch', {
            ...criteria,
            operation: 'command',
            commandType: commandType,
            payload: payload
          });
          if (res) toast(res.message);
        }

        $('btnBatchConnectAll').addEventListener('click', function () {
          runBatchCommand('TV_BOX', 'action', { action: 'connect_now', payload: {} });
        });
        $('btnBatchReloadAll').addEventListener('click', function () {
          runBatchCommand('TV_BOX', 'action', { action: 'reload', payload: {} });
        });
        if ($('btnBatchSyncOfflineAll')) {
          $('btnBatchSyncOfflineAll').addEventListener('click', function () {
            runBatchCommand('TV_BOX', 'action', { action: 'sync_offline_now', payload: {} });
          });
        }
        if ($('btnBatchClearRamAll')) {
          $('btnBatchClearRamAll').addEventListener('click', function () {
            runBatchCommand('TV_BOX', 'action', { action: 'clear_ram_soft', payload: {} });
          });
        }
        $('btnBatchCheckOtaAll').addEventListener('click', function () {
          runBatchCommand('TV_BOX', 'update_check', {});
        });
        $('btnBatchInstallOtaAll').addEventListener('click', function () {
          runBatchCommand('TV_BOX', 'update_install', { forceInstall: false });
        });

        $('batchConfigForm').addEventListener('submit', async function (ev) {
          ev.preventDefault();
          const criteria = resolveBatchCriteria('TV_BOX');
          if (!criteria.targets || !criteria.targets.length) {
            toast('Vui lòng tích chọn ít nhất 1 Box Quẹt Thẻ (cardreader) ở danh sách trên.', true);
            return;
          }
          const cfg = {
            targetUrl: $('bcTargetUrl').value,
            autoRouteAfterLogin: $('bcAutoRoute').value,
            keepExistingPassword: true,
            connectNow: true
          };
          if ($('bcUsername').value.trim()) cfg.username = $('bcUsername').value.trim();
          if ($('bcPassword').value) cfg.password = $('bcPassword').value;

          const res = await api('POST', '/api/admin/batch', {
            ...criteria,
            operation: 'config',
            config: cfg
          });
          if (res) {
            $('bcPassword').value = '';
            toast(res.message);
          }
        });

        // Batch riêng cho Phân loại 2: TV Box Máy Chấm Công (paluzz)
        $('btnBatchCcStartAll').addEventListener('click', function () {
          runBatchCommand('PALUZZ_BOX', 'chamcong', { action: 'start_attendance', payload: {} });
        });
        $('btnBatchCcStopAll').addEventListener('click', function () {
          runBatchCommand('PALUZZ_BOX', 'chamcong', { action: 'stop_attendance', payload: {} });
        });
        $('btnBatchCcScanAll').addEventListener('click', function () {
          runBatchCommand('PALUZZ_BOX', 'chamcong', { action: 'scan_lan', payload: {} });
        });
        $('btnBatchCcPushAll').addEventListener('click', function () {
          runBatchCommand('PALUZZ_BOX', 'chamcong', { action: 'push_members', payload: { targetKey: 'ALL' } });
        });
        $('btnBatchCcCheckOtaAll').addEventListener('click', function () {
          runBatchCommand('PALUZZ_BOX', 'update_check', {});
        });
        $('btnBatchCcInstallOtaAll').addEventListener('click', function () {
          runBatchCommand('PALUZZ_BOX', 'update_install', { forceInstall: false });
        });

        $('batchCcConfigForm').addEventListener('submit', async function (ev) {
          ev.preventDefault();
          const criteria = resolveBatchCriteria('PALUZZ_BOX');
          if (!criteria.targets || !criteria.targets.length) {
            toast('Vui lòng tích chọn ít nhất 1 Box Máy Chấm Công (paluzz) ở danh sách trên.', true);
            return;
          }
          const cfg = {
            keepExistingPassword: true,
            connectNow: true
          };
          if ($('bccAppMode').value) cfg.appMode = $('bccAppMode').value;
          if ($('bccUsername').value.trim()) cfg.username = $('bccUsername').value.trim();
          if ($('bccPassword').value) cfg.password = $('bccPassword').value;
          if (!cfg.appMode && !cfg.username && !cfg.password) {
            toast('Vui lòng chọn Chế độ hoặc nhập Tài khoản cần áp dụng.', true);
            return;
          }
          const res = await api('POST', '/api/admin/batch', {
            ...criteria,
            operation: 'config',
            config: cfg
          });
          if (res) {
            $('bccPassword').value = '';
            toast(res.message);
          }
        });

        // Tab Truy cập từ nhà & Bảo mật
        $('serverSettingsForm').addEventListener('submit', async function (ev) {
          ev.preventDefault();
          const res = await api('POST', '/api/admin/server-settings', {
            publicServerUrl: $('ssPublicUrl').value.trim(),
            cloudflareTunnelToken: $('ssTunnelToken').value.trim(),
            autoApproveAllBoxes: $('ssAutoApprove').checked
          });
          if (res) {
            $('ssTunnelToken').value = '';
            toast(res.message);
            if (res.overview) applyOverview(res.overview);
          }
        });

        $('btnStartQuickTunnel').addEventListener('click', async function () {
          const res = await api('POST', '/api/admin/tunnel', { action: 'quick' });
          if (res) {
            toast(res.message);
            setTimeout(refreshOverview, 2200);
            setTimeout(refreshOverview, 5000);
          }
        });

        $('btnStartTokenTunnel').addEventListener('click', async function () {
          const res = await api('POST', '/api/admin/tunnel', {
            action: 'token',
            token: $('ssTunnelToken').value.trim()
          });
          if (res) {
            $('ssTunnelToken').value = '';
            toast(res.message);
            setTimeout(refreshOverview, 2200);
          }
        });

        $('btnStopTunnel').addEventListener('click', async function () {
          const res = await api('POST', '/api/admin/tunnel', { action: 'stop' });
          if (res) {
            toast(res.message);
            refreshOverview();
          }
        });

        $('btnEnableAutoStart').addEventListener('click', async function () {
          const res = await api('POST', '/api/admin/autostart', { action: 'install' });
          if (res) {
            toast(res.message);
            refreshOverview();
          }
        });

        $('btnDisableAutoStart').addEventListener('click', async function () {
          const res = await api('POST', '/api/admin/autostart', { action: 'uninstall' });
          if (res) {
            toast(res.message);
            refreshOverview();
          }
        });

        if ($('srvOtaRepoInput')) {
          $('srvOtaRepoInput').addEventListener('input', function () { state.srvOtaInputDirty = true; });
        }
        if ($('srvOtaBranchInput')) {
          $('srvOtaBranchInput').addEventListener('input', function () { state.srvOtaInputDirty = true; });
        }
        if ($('chkServerAutoOta')) {
          $('chkServerAutoOta').addEventListener('change', async function () {
            const res = await api('POST', '/api/admin/server-ota', {
              action: 'settings',
              autoUpdateServerFromGithub: $('chkServerAutoOta').checked
            });
            if (res) {
              toast(res.message);
              refreshOverview();
            }
          });
        }
        if ($('btnSrvOtaSaveCfg')) {
          $('btnSrvOtaSaveCfg').addEventListener('click', async function () {
            const res = await api('POST', '/api/admin/server-ota', {
              action: 'settings',
              autoUpdateServerFromGithub: $('chkServerAutoOta').checked,
              serverGithubRepo: $('srvOtaRepoInput').value.trim(),
              serverGithubBranch: $('srvOtaBranchInput').value.trim()
            });
            if (res) {
              state.srvOtaInputDirty = false;
              toast(res.message);
              refreshOverview();
            }
          });
        }
        if ($('btnSrvOtaCheck')) {
          $('btnSrvOtaCheck').addEventListener('click', async function () {
            toast('Đang kiểm tra phiên bản mới trên nhánh server GitHub...');
            const res = await api('POST', '/api/admin/server-ota', { action: 'check', autoApply: false });
            if (res) {
              toast(res.message);
              refreshOverview();
            }
          });
        }
        if ($('btnSrvOtaInstall')) {
          $('btnSrvOtaInstall').addEventListener('click', async function () {
            toast('Đang tải, kiểm tra cú pháp & cập nhật nóng Web Tổng từ GitHub...');
            const res = await api('POST', '/api/admin/server-ota', { action: 'install' });
            if (res) {
              toast(res.message);
              setTimeout(refreshOverview, 1500);
            }
          });
        }
        if ($('btnSyncOtaAllThree')) {
          $('btnSyncOtaAllThree').addEventListener('click', async function () {
            toast('Đang kích hoạt tự động cập nhật GitHub cho cả 3 (Web Tổng + CardReader + Paluzz)...');
            const res = await api('POST', '/api/admin/server-ota', { action: 'sync_all_three' });
            if (res) {
              toast(res.message);
              setTimeout(refreshOverview, 1600);
            }
          });
        }

        document.querySelectorAll('[data-health-filter]').forEach(function (btn) {
          btn.addEventListener('click', function () {
            state.healthFilter = this.getAttribute('data-health-filter') || 'ALL';
            if (state.overview) renderDeviceList(state.overview.devices || []);
          });
        });

        async function downloadAdminFile(apiUrl, fallbackName) {
          try {
            const resp = await fetch(apiUrl, { headers: authHeaders(false) });
            if (resp.status === 401) { showLoginView(); return; }
            if (!resp.ok) { toast('Không tải được tệp (HTTP ' + resp.status + ').', true); return; }
            const blob = await resp.blob();
            const cd = resp.headers.get('content-disposition') || '';
            const m = cd.match(/filename="([^"]+)"/i);
            const fname = (m && m[1]) ? m[1] : fallbackName;
            const a = document.createElement('a');
            a.href = URL.createObjectURL(blob);
            a.download = fname;
            document.body.appendChild(a);
            a.click();
            document.body.removeChild(a);
            setTimeout(function () { URL.revokeObjectURL(a.href); }, 3000);
            toast('Đã tải xuống: ' + fname);
          } catch (_) {
            toast('Lỗi kết nối khi tải tệp.', true);
          }
        }

        if ($('btnExportCentralBackup')) {
          $('btnExportCentralBackup').addEventListener('click', function () {
            downloadAdminFile('/api/admin/backup/export', 'chamcongbox_webtong_backup.json');
          });
        }
        if ($('btnExportFleetCsv')) {
          $('btnExportFleetCsv').addEventListener('click', function () {
            downloadAdminFile('/api/admin/devices/export-csv', 'danh_sach_tvbox.csv');
          });
        }
        let pendingBackupImportMode = 'merge';
        if ($('btnImportCentralMerge') && $('centralBackupFileInput')) {
          $('btnImportCentralMerge').addEventListener('click', function () {
            pendingBackupImportMode = 'merge';
            $('centralBackupFileInput').value = '';
            $('centralBackupFileInput').click();
          });
        }
        if ($('btnImportCentralReplace') && $('centralBackupFileInput')) {
          $('btnImportCentralReplace').addEventListener('click', function () {
            if (!window.confirm('Khôi phục toàn phần sẽ thay thế danh sách thiết bị hiện tại bằng bản sao lưu (hệ thống tự lưu bản .pre-restore.bak an toàn trước khi nạp). Tiếp tục?')) return;
            pendingBackupImportMode = 'replace';
            $('centralBackupFileInput').value = '';
            $('centralBackupFileInput').click();
          });
        }
        if ($('centralBackupFileInput')) {
          $('centralBackupFileInput').addEventListener('change', function () {
            const f = this.files && this.files[0];
            if (!f) return;
            const reader = new FileReader();
            reader.onload = async function () {
              let parsed = null;
              try {
                parsed = JSON.parse(String(reader.result || ''));
              } catch (_) {
                toast('Tệp sao lưu JSON không hợp lệ.', true);
                return;
              }
              const res = await api('POST', '/api/admin/backup/import', {
                backup: parsed,
                mode: pendingBackupImportMode
              });
              if (res) {
                toast(res.message);
                if (res.overview) applyOverview(res.overview);
                else refreshOverview();
              }
            };
            reader.readAsText(f, 'utf-8');
          });
        }

        ['caEnabled', 'caTgToken', 'caTgChatId', 'caWebhookUrl', 'caOfflineMin', 'caPendingLimit', 'caNotifyRecovery'].forEach(function (id) {
          if ($(id)) {
            $(id).addEventListener('input', function () { state.alertsFormDirty = true; });
            $(id).addEventListener('change', function () { state.alertsFormDirty = true; });
          }
        });

        function collectCentralAlertsPayload(actionName) {
          return {
            action: actionName || 'save',
            enabled: $('caEnabled') ? $('caEnabled').checked : false,
            telegramBotToken: $('caTgToken') ? $('caTgToken').value.trim() : '',
            telegramChatId: $('caTgChatId') ? $('caTgChatId').value.trim() : '',
            webhookUrl: $('caWebhookUrl') ? $('caWebhookUrl').value.trim() : '',
            offlineThresholdMin: Number(($('caOfflineMin') && $('caOfflineMin').value) || 5),
            pendingCardsThreshold: Number(($('caPendingLimit') && $('caPendingLimit').value) || 30),
            notifyOnRecovery: $('caNotifyRecovery') ? $('caNotifyRecovery').checked : true
          };
        }

        if ($('centralAlertsForm')) {
          $('centralAlertsForm').addEventListener('submit', async function (ev) {
            ev.preventDefault();
            const res = await api('POST', '/api/admin/alerts', collectCentralAlertsPayload('save'));
            if (res) {
              state.alertsFormDirty = false;
              if ($('caTgToken')) $('caTgToken').value = '';
              toast(res.message);
              refreshOverview();
            }
          });
        }

        if ($('btnTestCentralAlert')) {
          $('btnTestCentralAlert').addEventListener('click', async function () {
            toast('Đang gửi thử tin nhắn cảnh báo Telegram / Webhook...');
            const res = await api('POST', '/api/admin/alerts', collectCentralAlertsPayload('test'));
            if (res) {
              state.alertsFormDirty = false;
              if ($('caTgToken')) $('caTgToken').value = '';
              toast(res.message);
              refreshOverview();
            }
          });
        }

        if ($('btnClearFleetEvents')) {
          $('btnClearFleetEvents').addEventListener('click', async function () {
            const res = await api('POST', '/api/admin/events/clear', {});
            if (res) {
              toast(res.message);
              refreshOverview();
            }
          });
        }

        $('changePassForm').addEventListener('submit', async function (ev) {
          ev.preventDefault();
          const res = await api('POST', '/api/auth/change-password', {
            newUsername: $('cpUser').value.trim(),
            currentPassword: $('cpOld').value,
            newPassword: $('cpNew').value
          });
          if (res) {
            $('cpOld').value = '';
            $('cpNew').value = '';
            toast(res.message);
            refreshOverview();
          }
        });

        // Modal ghép nối mã 6 số
        $('btnOpenPairModal').addEventListener('click', function () {
          $('pairModal').hidden = false;
          $('pairCodeInput').focus();
        });
        $('btnClosePairModal').addEventListener('click', function () {
          $('pairModal').hidden = true;
        });
        $('pairForm').addEventListener('submit', async function (ev) {
          ev.preventDefault();
          const payload = {
            pairingCode: $('pairCodeInput').value.trim(),
            schoolGroup: $('pairSchoolInput').value.trim(),
            deviceName: $('pairNameInput').value.trim(),
            keepExistingPassword: true,
            connectNow: true
          };
          if ($('pairUser').value.trim()) payload.username = $('pairUser').value.trim();
          if ($('pairPass').value) payload.password = $('pairPass').value;

          const res = await api('POST', '/api/admin/pair', payload);
          if (res) {
            $('pairModal').hidden = true;
            $('pairCodeInput').value = '';
            $('pairPass').value = '';
            toast(res.message);
            if (res.device) {
              state.selectedDeviceId = res.device.deviceId;
              refreshOverview();
            }
          }
        });
      }

      async function boot() {
        const savedTheme = localStorage.getItem('cr_central_theme');
        if (savedTheme) document.documentElement.setAttribute('data-theme', savedTheme);
        bindUiEvents();

        state.shotTimer = setInterval(fetchLiveScreenshot, 2400);
        setInterval(function () {
          if (!$('appView').hidden) refreshOverview();
        }, 12000);

        const me = await fetch('/api/auth/me', { headers: authHeaders(false) })
          .then(function (r) { return r.ok ? r.json() : null; })
          .catch(function () { return null; });

        if (me && me.authenticated) {
          showAppView();
        } else {
          showLoginView();
        }
      }

      boot();
    })();
  </script>
</body>
</html>`;

// ============================================================================
// 8B. TỰ ĐỘNG CẬP NHẬT WEB TỔNG (SERVER TRUNG TÂM) TỪ NHÁNH `server` TRÊN GITHUB
// ============================================================================

const SERVER_OTA_CHECK_INTERVAL_MS = 15 * 60 * 1000; // Tự động kiểm tra nhánh server trên GitHub mỗi 15 phút
let serverOtaBusy = false;
const serverOtaState = {
  status: 'IDLE',
  currentVersion: SERVER_VERSION,
  latestVersion: '',
  updateAvailable: false,
  lastCheckedAtMs: 0,
  lastCheckedText: '',
  sourceRepo: '',
  notes: '',
  message: 'Tự động theo dõi nhánh server trên GitHub (kiểm tra mỗi 15 phút).'
};

function sanitizeGithubRepoSlug(raw) {
  const s = String(raw || '').trim()
    .replace(/^https?:\/\/(?:www\.)?github\.com\//i, '')
    .replace(/\.git$/i, '')
    .replace(/^\/+|\/+$/g, '');
  const parts = s.split('/').filter(Boolean);
  if (parts.length >= 2 && /^[A-Za-z0-9_.-]+$/.test(parts[0]) && /^[A-Za-z0-9_.-]+$/.test(parts[1])) {
    return `${parts[0]}/${parts[1]}`;
  }
  return 'danhhoa20005/cardreader';
}

function parseSemverNumbers(verStr) {
  return String(verStr || '')
    .trim()
    .replace(/^[vV]/, '')
    .split(/[^0-9]+/)
    .filter(Boolean)
    .slice(0, 5)
    .map((n) => Number(n) || 0);
}

function isNewerSemver(remoteVer, localVer) {
  const rClean = String(remoteVer || '').trim().replace(/^[vV]/, '');
  const lClean = String(localVer || '').trim().replace(/^[vV]/, '');
  if (!rClean || rClean === lClean) return false;
  const rNums = parseSemverNumbers(rClean);
  const lNums = parseSemverNumbers(lClean);
  const len = Math.max(rNums.length, lNums.length);
  for (let i = 0; i < len; i++) {
    const rv = rNums[i] || 0;
    const lv = lNums[i] || 0;
    if (rv !== lv) return rv > lv;
  }
  return false;
}

function getServerOtaPublicSnapshot() {
  return {
    status: serverOtaState.status,
    currentVersion: SERVER_VERSION,
    latestVersion: serverOtaState.latestVersion,
    updateAvailable: serverOtaState.updateAvailable,
    autoUpdateEnabled: db.settings.autoUpdateServerFromGithub !== false,
    repo: sanitizeGithubRepoSlug(db.settings.serverGithubRepo || 'danhhoa20005/cardreader'),
    fallbackRepo: sanitizeGithubRepoSlug(db.settings.serverGithubFallbackRepo || 'danhhoa20005/paluzz'),
    branch: String(db.settings.serverGithubBranch || 'server').trim() || 'server',
    lastCheckedAtMs: serverOtaState.lastCheckedAtMs,
    lastCheckedText: serverOtaState.lastCheckedText,
    sourceRepo: serverOtaState.sourceRepo,
    notes: serverOtaState.notes,
    message: serverOtaState.message
  };
}

function fetchRemoteUrlText(rawUrl, timeoutMs = 15000, redirectsLeft = 5) {
  return new Promise((resolve, reject) => {
    let parsed;
    try {
      parsed = new URL(rawUrl);
    } catch (e) {
      reject(new Error('URL cập nhật không hợp lệ'));
      return;
    }
    const client = parsed.protocol === 'https:' ? https : http;
    const req = client.get(
      parsed,
      {
        timeout: timeoutMs,
        headers: {
          'User-Agent': `CardReader-CentralServer/${SERVER_VERSION}`,
          'Accept': '*/*',
          'Cache-Control': 'no-cache'
        }
      },
      (res) => {
        const code = res.statusCode || 0;
        if (code >= 301 && code <= 308 && res.headers.location) {
          res.resume();
          if (redirectsLeft <= 0) {
            reject(new Error('Quá nhiều lần chuyển hướng HTTP'));
            return;
          }
          const nextUrl = new URL(res.headers.location, parsed).toString();
          fetchRemoteUrlText(nextUrl, timeoutMs, redirectsLeft - 1).then(resolve, reject);
          return;
        }
        if (code < 200 || code >= 300) {
          res.resume();
          reject(new Error(`HTTP ${code}`));
          return;
        }
        const chunks = [];
        let total = 0;
        res.on('data', (chunk) => {
          total += chunk.length;
          if (total > 15 * 1024 * 1024) {
            req.destroy(new Error('Tệp nguồn vượt quá giới hạn 15MB'));
            return;
          }
          chunks.push(chunk);
        });
        res.on('end', () => {
          resolve(Buffer.concat(chunks).toString('utf8'));
        });
      }
    );
    req.on('timeout', () => req.destroy(new Error('Hết thời gian chờ kết nối GitHub')));
    req.on('error', reject);
  });
}

function extractServerVersionFromScript(scriptText) {
  const m = String(scriptText || '').match(/const\s+SERVER_VERSION\s*=\s*['"]([0-9A-Za-z._-]+)['"]/);
  return m ? m[1].trim() : '';
}

async function fetchCandidateServerReleaseFromSource(manifestUrl, scriptUrl, label) {
  let manifest = null;
  if (manifestUrl) {
    try {
      const rawJson = await fetchRemoteUrlText(manifestUrl, 10000);
      const parsed = JSON.parse(rawJson);
      if (parsed && typeof parsed === 'object' && parsed.version) {
        manifest = parsed;
      }
    } catch (_) {}
  }

  const effectiveScriptUrl = (manifest && manifest.scriptUrl) ? String(manifest.scriptUrl).trim() : scriptUrl;
  let scriptText = '';
  let scriptVer = '';
  if (effectiveScriptUrl) {
    try {
      scriptText = await fetchRemoteUrlText(effectiveScriptUrl, 18000);
      scriptVer = extractServerVersionFromScript(scriptText);
    } catch (err) {
      if (!manifest) throw err;
    }
  }

  const bestVer = (scriptVer && (!manifest || isNewerSemver(scriptVer, manifest.version) || scriptVer === manifest.version))
    ? scriptVer
    : (manifest ? String(manifest.version).trim() : '');
  if (!bestVer) {
    throw new Error('Không đọc được thông tin phiên bản trên nhánh server.');
  }

  const sha256 = (manifest && String(manifest.version).trim() === bestVer && typeof manifest.sha256 === 'string')
    ? manifest.sha256.trim().toLowerCase()
    : '';
  return {
    version: bestVer,
    scriptUrl: effectiveScriptUrl,
    scriptText,
    sha256,
    notes: (manifest && manifest.notes) ? String(manifest.notes) : '',
    sourceLabel: label
  };
}

async function checkAndApplyServerGithubUpdate(options = {}) {
  const autoApply = Boolean(options.autoApply);
  const forceReinstall = Boolean(options.forceReinstall);
  if (serverOtaBusy) {
    return { ok: false, message: 'Web Tổng đang kiểm tra hoặc tải bản cập nhật khác.' };
  }
  serverOtaBusy = true;
  serverOtaState.status = 'CHECKING';
  serverOtaState.message = 'Đang kiểm tra nhánh server trên GitHub...';
  broadcastAdminOverview();

  try {
    const cacheBust = `t=${Math.floor(Date.now() / 30000)}`;
    const candidates = [];
    if (process.env.CR_OTA_MANIFEST_URL) {
      candidates.push({
        label: 'Custom OTA Endpoint',
        manifestUrl: process.env.CR_OTA_MANIFEST_URL,
        scriptUrl: process.env.CR_OTA_SCRIPT_URL || ''
      });
    } else {
      const primaryRepo = sanitizeGithubRepoSlug(db.settings.serverGithubRepo || 'danhhoa20005/cardreader');
      const fallbackRepo = sanitizeGithubRepoSlug(db.settings.serverGithubFallbackRepo || 'danhhoa20005/paluzz');
      const branch = encodeURIComponent(String(db.settings.serverGithubBranch || 'server').trim() || 'server');
      const repos = primaryRepo === fallbackRepo ? [primaryRepo] : [primaryRepo, fallbackRepo];
      for (const r of repos) {
        candidates.push({
          label: `${r}@${branch}`,
          manifestUrl: `https://raw.githubusercontent.com/${r}/${branch}/server-version.json?${cacheBust}`,
          scriptUrl: `https://raw.githubusercontent.com/${r}/${branch}/cardreader-central-server.js?${cacheBust}`
        });
      }
    }

    let bestCandidate = null;
    let lastErr = null;
    for (const c of candidates) {
      try {
        const fetched = await fetchCandidateServerReleaseFromSource(c.manifestUrl, c.scriptUrl, c.label);
        if (!bestCandidate || isNewerSemver(fetched.version, bestCandidate.version)) {
          bestCandidate = fetched;
        }
      } catch (err) {
        lastErr = err;
      }
    }

    const nowTime = new Date().toLocaleTimeString('vi-VN', { hour12: false });
    serverOtaState.lastCheckedAtMs = Date.now();
    serverOtaState.lastCheckedText = nowTime;

    if (!bestCandidate) {
      const errMsg = `Chưa kết nối được nhánh server trên GitHub (${lastErr ? lastErr.message : 'lỗi mạng'}).`;
      serverOtaState.status = 'ERROR';
      serverOtaState.message = errMsg;
      broadcastAdminOverview();
      return { ok: false, message: errMsg };
    }

    serverOtaState.latestVersion = bestCandidate.version;
    serverOtaState.sourceRepo = bestCandidate.sourceLabel;
    serverOtaState.notes = bestCandidate.notes;
    const newer = isNewerSemver(bestCandidate.version, SERVER_VERSION);
    serverOtaState.updateAvailable = newer;

    if (!newer && !forceReinstall) {
      const upMsg = `Web Tổng đang ở bản mới nhất (v${SERVER_VERSION} • GitHub ${bestCandidate.sourceLabel}: v${bestCandidate.version}).`;
      serverOtaState.status = 'UP_TO_DATE';
      serverOtaState.message = upMsg;
      broadcastAdminOverview();
      return { ok: true, updated: false, message: upMsg };
    }

    if (!autoApply) {
      const availMsg = `Phát hiện bản mới v${bestCandidate.version} trên GitHub (${bestCandidate.sourceLabel})! Bấm "Cập nhật Web Tổng" để nâng cấp ngay.`;
      serverOtaState.status = 'UPDATE_AVAILABLE';
      serverOtaState.message = availMsg;
      broadcastAdminOverview();
      return { ok: true, updated: false, updateAvailable: true, message: availMsg };
    }

    // Tiến hành tải (nếu chưa có sẵn) và kiểm định 3 cổng an toàn trước khi cập nhật nóng
    serverOtaState.status = 'INSTALLING';
    serverOtaState.message = `Đang tải & kiểm định cú pháp bản v${bestCandidate.version} từ ${bestCandidate.sourceLabel}...`;
    broadcastAdminOverview();

    const scriptContent = bestCandidate.scriptText || await fetchRemoteUrlText(bestCandidate.scriptUrl, 20000);
    if (!scriptContent || scriptContent.length < 40000 || !scriptContent.includes('CARDREADER CENTRAL SERVER')) {
      throw new Error('Nội dung file Server tải về không đầy đủ hoặc sai định dạng.');
    }

    const embeddedVer = extractServerVersionFromScript(scriptContent);
    if (!embeddedVer) {
      throw new Error('Không tìm thấy hằng số SERVER_VERSION hợp lệ trong file tải về.');
    }

    if (bestCandidate.sha256 && bestCandidate.sha256.length === 64 && embeddedVer === bestCandidate.version) {
      const actualSha = crypto.createHash('sha256').update(Buffer.from(scriptContent, 'utf8')).digest('hex');
      if (actualSha.toLowerCase() !== bestCandidate.sha256.toLowerCase()) {
        throw new Error('Sai mã kiểm tra toàn vẹn SHA-256 — đã hủy cập nhật để bảo vệ Server.');
      }
    }

    // Kiểm tra biên dịch cú pháp CommonJS JavaScript ngay trong RAM (giống hệt node --check) trước khi chạm vào ổ cứng
    try {
      const strippedShebang = scriptContent.replace(/^#![^\r\n]*/, '');
      new vm.Script(Module.wrap(strippedShebang), { filename: 'cardreader-central-server.ota-check.js' });
    } catch (syntaxErr) {
      throw new Error(`Mã nguồn mới có lỗi cú pháp JS (${syntaxErr.message}) — đã chặn cập nhật an toàn.`);
    }

    // Lưu DB, tạo bản sao .bak và ghi đè nguyên tử
    saveDatabaseNow();
    try {
      if (fs.existsSync(SCRIPT_ABS_PATH)) {
        fs.copyFileSync(SCRIPT_ABS_PATH, `${SCRIPT_ABS_PATH}.bak`);
      }
    } catch (_) {}

    const tmpOtaFile = `${SCRIPT_ABS_PATH}.ota.tmp.${process.pid}`;
    const fd = fs.openSync(tmpOtaFile, 'w', 0o755);
    try {
      fs.writeFileSync(fd, scriptContent, 'utf8');
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    fs.renameSync(tmpOtaFile, SCRIPT_ABS_PATH);

    const okMsg = `Đã cập nhật Web Tổng lên v${embeddedVer} thành công — đang tự khởi động nóng (< 0.5s)...`;
    serverOtaState.status = 'UP_TO_DATE';
    serverOtaState.updateAvailable = false;
    serverOtaState.message = okMsg;
    for (const ws of adminSockets) {
      ws.sendJson({ type: 'server_restarting_ota', version: embeddedVer, message: okMsg });
    }

    if (process.env.CR_WORKER === '1') {
      setTimeout(() => {
        saveDatabaseNow();
        stopCloudflareTunnel(false);
        process.exit(OTA_RESTART_EXIT_CODE);
      }, 320);
    } else {
      console.log(`[OTA GitHub] Đã ghi bản mới v${embeddedVer} vào ${SCRIPT_ABS_PATH}.`);
    }

    return { ok: true, updated: true, newVersion: embeddedVer, message: okMsg };
  } catch (err) {
    const failMsg = `Cập nhật Web Tổng thất bại: ${err.message}`;
    serverOtaState.status = 'ERROR';
    serverOtaState.message = failMsg;
    broadcastAdminOverview();
    return { ok: false, message: failMsg };
  } finally {
    serverOtaBusy = false;
  }
}

function startServerGithubAutoUpdateLoop() {
  setTimeout(() => {
    if (db.settings.autoUpdateServerFromGithub !== false) {
      checkAndApplyServerGithubUpdate({ autoApply: true, manual: false }).catch(() => {});
    }
  }, 12000).unref();

  setInterval(() => {
    if (db.settings.autoUpdateServerFromGithub !== false) {
      checkAndApplyServerGithubUpdate({ autoApply: true, manual: false }).catch(() => {});
    }
  }, SERVER_OTA_CHECK_INTERVAL_MS).unref();
}

// ============================================================================
// 8C. GIÁM SÁT SỨC KHỎE ĐỘI NGŨ TV BOX 24/7 & CẢNH BÁO TELEGRAM / WEBHOOK
// ============================================================================

const offlineSinceByDevice = new Map(); // deviceId -> epochMs
const offlineAlertedDevices = new Set(); // deviceId
const pendingAlertedDevices = new Set(); // deviceId

function formatVnDateTime(epochMs = Date.now()) {
  try {
    return new Date(epochMs).toLocaleString('vi-VN', { hour12: false });
  } catch (_) {
    return new Date(epochMs).toISOString();
  }
}

function appendFleetEvent(level, title, detail, deviceId = '') {
  if (!Array.isArray(db.fleetEvents)) db.fleetEvents = [];
  const now = Date.now();
  db.fleetEvents.unshift({
    id: `ev_${now}_${randomToken(3)}`,
    timestampMs: now,
    time: formatVnDateTime(now),
    level: String(level || 'INFO').toUpperCase(),
    title: String(title || '').slice(0, 140),
    detail: String(detail || '').slice(0, 420),
    deviceId: String(deviceId || '')
  });
  if (db.fleetEvents.length > 120) {
    db.fleetEvents.length = 120;
  }
  scheduleSaveDatabase();
}

function getSanitizedAlertsConfig() {
  const a = (db.settings && db.settings.alerts) || {};
  const tok = String(a.telegramBotToken || '').trim();
  return {
    enabled: Boolean(a.enabled),
    hasTelegramToken: tok.length > 10,
    telegramChatId: String(a.telegramChatId || ''),
    webhookUrl: String(a.webhookUrl || ''),
    offlineThresholdMin: Math.max(1, Number(a.offlineThresholdMin) || 5),
    pendingCardsThreshold: Math.max(5, Number(a.pendingCardsThreshold) || 30),
    notifyOnRecovery: a.notifyOnRecovery !== false
  };
}

function postJsonOverHttpOrHttps(rawUrl, payloadObj, timeoutMs = 10000) {
  return new Promise((resolve, reject) => {
    let parsed;
    try {
      parsed = new URL(rawUrl);
    } catch (_) {
      reject(new Error('URL không hợp lệ'));
      return;
    }
    const bodyBuf = Buffer.from(JSON.stringify(payloadObj), 'utf8');
    const client = parsed.protocol === 'https:' ? https : http;
    const req = client.request(
      parsed,
      {
        method: 'POST',
        timeout: timeoutMs,
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'Content-Length': bodyBuf.length,
          'User-Agent': `CardReader-CentralServer/${SERVER_VERSION}`
        }
      },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          const code = res.statusCode || 0;
          if (code >= 200 && code < 300) {
            resolve({ ok: true, statusCode: code, body: text });
          } else {
            reject(new Error(`HTTP ${code}: ${text.slice(0, 140)}`));
          }
        });
      }
    );
    req.on('timeout', () => req.destroy(new Error('Hết thời gian chờ (Timeout)')));
    req.on('error', reject);
    req.write(bodyBuf);
    req.end();
  });
}

async function dispatchExternalAlertNotification({ level = 'WARN', title = '', detail = '', device = null, forceSendEvenIfDisabled = false }) {
  const cfg = (db.settings && db.settings.alerts) || {};
  if (!cfg.enabled && !forceSendEvenIfDisabled) {
    return { ok: false, message: 'Chế độ cảnh báo đang tắt.' };
  }
  const tgToken = String(cfg.telegramBotToken || '').trim();
  const tgChatId = String(cfg.telegramChatId || '').trim();
  const webhookUrl = String(cfg.webhookUrl || '').trim();
  const hasTg = tgToken.length > 10 && tgChatId.length > 0;
  const hasWh = /^https?:\/\//i.test(webhookUrl);

  if (!hasTg && !hasWh) {
    return { ok: false, message: 'Vui lòng nhập Telegram Bot Token + Chat ID hoặc Webhook URL trước khi gửi.' };
  }

  const icon = level === 'ERROR' ? '🔴' : (level === 'SUCCESS' ? '🟢' : (level === 'WARN' ? '⚠️' : '🔔'));
  const textMsg = [
    `${icon} [${db.settings.serverTitle || 'Web Tổng TV Box'}]`,
    title,
    detail,
    `Thời gian: ${formatVnDateTime()}`
  ].filter(Boolean).join('\n');

  const results = [];
  const errors = [];

  if (hasTg) {
    try {
      await postJsonOverHttpOrHttps(`https://api.telegram.org/bot${tgToken}/sendMessage`, {
        chat_id: tgChatId,
        text: textMsg,
        disable_web_page_preview: true
      });
      results.push('Telegram');
    } catch (err) {
      errors.push(`Telegram lỗi (${err.message})`);
    }
  }

  if (hasWh) {
    try {
      await postJsonOverHttpOrHttps(webhookUrl, {
        app: 'CardReaderCentralServer',
        version: SERVER_VERSION,
        level,
        title,
        detail,
        text: textMsg,
        timestampMs: Date.now(),
        device: device ? {
          deviceId: device.deviceId,
          deviceName: device.deviceName,
          schoolGroup: resolveEffectiveGroup(device),
          category: device.deviceCategory
        } : null
      });
      results.push('Webhook');
    } catch (err) {
      errors.push(`Webhook lỗi (${err.message})`);
    }
  }

  if (results.length > 0) {
    const suffix = errors.length > 0 ? ` (Lưu ý: ${errors.join('; ')})` : '';
    return { ok: true, message: `Đã gửi thông báo qua ${results.join(' + ')} thành công!${suffix}` };
  }
  return { ok: false, message: errors.join('; ') || 'Không gửi được cảnh báo.' };
}

async function evaluateCentralFleetHealthTick(nowMs = Date.now()) {
  const cfg = (db.settings && db.settings.alerts) || {};
  const offlineThresholdMs = Math.max(1, Number(cfg.offlineThresholdMin) || 5) * 60 * 1000;
  const pendingLimit = Math.max(5, Number(cfg.pendingCardsThreshold) || 30);
  const validIds = new Set();
  let stateChanged = false;

  for (const dev of Object.values(db.devices)) {
    if (!dev || !dev.deviceId || dev.approved === false) continue;
    validIds.add(dev.deviceId);
    const online = isDeviceOnline(dev, nowMs);
    const grp = resolveEffectiveGroup(dev);
    const catLabel = isPaluzzCategory(dev.deviceCategory) ? 'Paluzz Chấm Công' : 'CardReader Quẹt Thẻ';
    const rep = dev.reportedStatus || {};
    const displayName = `${dev.deviceName || dev.deviceId} [${grp}]`;

    if (online) {
      offlineSinceByDevice.delete(dev.deviceId);
      if (offlineAlertedDevices.delete(dev.deviceId)) {
        const recDetail = `${displayName} (${catLabel} • LAN ${rep.lanIp || '—'}) đã có điện / Internet kết nối trở lại.`;
        appendFleetEvent('SUCCESS', 'TV Box đã kết nối trở lại', recDetail, dev.deviceId);
        stateChanged = true;
        if (cfg.enabled && cfg.notifyOnRecovery !== false) {
          dispatchExternalAlertNotification({
            level: 'SUCCESS',
            title: 'TV BOX ĐÃ KẾT NỐI LẠI',
            detail: recDetail,
            device: dev
          }).catch(() => {});
        }
      }
    } else if ((dev.lastSeenMs || 0) > 0) {
      if (!offlineSinceByDevice.has(dev.deviceId)) {
        offlineSinceByDevice.set(dev.deviceId, dev.lastSeenMs || nowMs);
      }
      const offlineSince = offlineSinceByDevice.get(dev.deviceId) || nowMs;
      if ((nowMs - offlineSince) >= offlineThresholdMs && !offlineAlertedDevices.has(dev.deviceId)) {
        offlineAlertedDevices.add(dev.deviceId);
        const mins = Math.max(1, Math.round((nowMs - offlineSince) / 60000));
        const offDetail = `${displayName} (${catLabel} • LAN ${rep.lanIp || '—'}) đã mất kết nối ${mins} phút.`;
        appendFleetEvent('ERROR', 'Cảnh báo mất kết nối TV Box', offDetail, dev.deviceId);
        stateChanged = true;
        if (cfg.enabled) {
          dispatchExternalAlertNotification({
            level: 'ERROR',
            title: 'MẤT KẾT NỐI TV BOX TẠI TRƯỜNG / CƠ QUAN',
            detail: offDetail,
            device: dev
          }).catch(() => {});
        }
      }
    }

    const pendingCount = isPaluzzCategory(dev.deviceCategory)
      ? Number(rep.pendingCheckInCount || rep.offlinePendingCards || 0)
      : Number(rep.offlinePendingCards || 0);
    if (pendingCount >= pendingLimit && !pendingAlertedDevices.has(dev.deviceId)) {
      pendingAlertedDevices.add(dev.deviceId);
      const pendDetail = `${displayName} (${catLabel}) đang tồn ${pendingCount} lượt thẻ/chấm công chờ đồng bộ lên máy chủ.`;
      appendFleetEvent('WARN', 'Tồn đọng lượt chờ đồng bộ bù', pendDetail, dev.deviceId);
      stateChanged = true;
      if (cfg.enabled) {
        dispatchExternalAlertNotification({
          level: 'WARN',
          title: 'CẢNH BÁO TỒN ĐỌNG LƯỢT CHỜ BÙ',
          detail: pendDetail,
          device: dev
        }).catch(() => {});
      }
    } else if (pendingCount < Math.max(1, Math.floor(pendingLimit / 2))) {
      pendingAlertedDevices.delete(dev.deviceId);
    }
  }

  for (const k of Array.from(offlineSinceByDevice.keys())) {
    if (!validIds.has(k)) offlineSinceByDevice.delete(k);
  }
  for (const k of Array.from(offlineAlertedDevices)) {
    if (!validIds.has(k)) offlineAlertedDevices.delete(k);
  }
  for (const k of Array.from(pendingAlertedDevices)) {
    if (!validIds.has(k)) pendingAlertedDevices.delete(k);
  }
  if (stateChanged) {
    broadcastAdminOverview();
  }
}

function startCentralFleetHealthMonitor() {
  setInterval(() => {
    evaluateCentralFleetHealthTick(Date.now()).catch(() => {});
  }, 30000).unref();
}

// ============================================================================
// 9. KHỞI CHẠY SERVER TRUNG TÂM
// ============================================================================

loadDatabase();

const server = http.createServer((req, res) => {
  handleHttpRequest(req, res).catch((err) => {
    console.error('[HTTP Error]', err);
    if (!res.headersSent) {
      sendJson(res, 500, { ok: false, error: 'INTERNAL_ERROR', message: 'Lỗi xử lý nội bộ trên Server.' });
    }
  });
});

server.on('upgrade', (req, socket) => {
  try {
    handleWebSocketUpgrade(req, socket);
  } catch (_) {
    socket.destroy();
  }
});

server.listen(DEFAULT_PORT, BIND_HOST, () => {
  const addr = server.address();
  activeBoundPort = (addr && typeof addr === 'object' && addr.port) ? addr.port : DEFAULT_PORT;
  startUdpLanBeacon();
  startServerGithubAutoUpdateLoop();
  startCentralFleetHealthMonitor();

  if (db.settings.autoStartTunnel) {
    if (db.settings.tunnelMode === 'QUICK' && !db.settings.cloudflareTunnelToken) {
      startCloudflareTunnel('QUICK');
    } else if (db.settings.cloudflareTunnelToken) {
      startCloudflareTunnel('TOKEN');
    }
  }

  const lanList = getLocalLanIpv4List();
  console.log('======================================================================');
  console.log('  CARDREADER CENTRAL SERVER v' + SERVER_VERSION + ' — ĐÃ SẴN SÀNG HOẠT ĐỘNG 24/7');
  console.log('======================================================================');
  if (lanList.length > 0) {
    for (const item of lanList) {
      console.log(`  • Truy cập mạng LAN (${item.name}): http://${item.ip}:${activeBoundPort}`);
    }
  } else {
    console.log(`  • Truy cập trên máy này:          http://127.0.0.1:${activeBoundPort}`);
  }
  if (db.settings.publicServerUrl) {
    console.log(`  • Truy cập từ nhà (Internet):     ${db.settings.publicServerUrl}`);
  }
  console.log(`  • Tài khoản Admin:                ${db.admin.username}` + (db.admin.mustChangeDefaultPassword ? ' (Mật khẩu lần đầu: admin123)' : ''));
  console.log(`  • File lưu trữ dữ liệu:           ${DB_FILE}`);
  console.log('  • Phát sóng tự nhận Box cùng LAN: Đang bật (UDP ' + UDP_BEACON_PORT + ')');
  console.log('  • Bảo vệ chống sập 24/7:          ' + (process.env.CR_WORKER === '1' ? 'Watchdog tự phục hồi 1.5s + Sao lưu DB .bak' : 'Sao lưu DB .bak'));
  console.log('======================================================================');
});

process.on('uncaughtException', (err) => {
  console.error('[FATAL] Lỗi ngoại lệ không mong muốn — Đang lưu an toàn cơ sở dữ liệu:', err);
  saveDatabaseNow();
  if (process.env.CR_WORKER === '1') {
    stopCloudflareTunnel(false);
    process.exit(1);
  }
});

process.on('unhandledRejection', (reason) => {
  console.error('[WARN] Promise rejection chưa bắt:', reason);
  scheduleSaveDatabase();
});

process.on('SIGINT', () => {
  saveDatabaseNow();
  stopCloudflareTunnel(true);
  process.exit(0);
});
process.on('SIGTERM', () => {
  saveDatabaseNow();
  stopCloudflareTunnel(true);
  process.exit(0);
});
