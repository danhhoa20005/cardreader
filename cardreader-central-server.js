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
const zlib = require('node:zlib');
const vm = require('node:vm');
const Module = require('node:module');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const dgram = require('node:dgram');
const { spawn } = require('node:child_process');

const SCRIPT_ABS_PATH = path.resolve(__filename);
const SCRIPT_WORK_DIR = path.dirname(SCRIPT_ABS_PATH);

// Tự động nạp biến môi trường từ file .env (chuẩn cmis-web, 0 cần cài thư viện dotenv)
(function loadDotEnvIfPresent() {
  const envCandidates = [
    path.join(process.cwd(), '.env'),
    path.join(SCRIPT_WORK_DIR, '.env'),
    path.resolve(SCRIPT_WORK_DIR, '..', '.env')
  ];
  for (const envFile of envCandidates) {
    try {
      if (!fs.existsSync(envFile)) continue;
      const envText = fs.readFileSync(envFile, 'utf8').replace(/^\uFEFF/, '');
      for (const raw of envText.split(/\r?\n/)) {
        const line = raw.trim();
        if (!line || line.startsWith('#')) continue;
        const eq = line.indexOf('=');
        if (eq <= 0) continue;
        const key = line.slice(0, eq).replace(/^export\s+/, '').trim();
        let val = line.slice(eq + 1).trim();
        if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
          val = val.slice(1, -1);
        } else {
          val = val.replace(/\s+#.*$/, '');
        }
        if (key && process.env[key] === undefined) {
          process.env[key] = val;
        }
      }
      break;
    } catch (_) {}
  }
})();

const SERVER_VERSION = '2.2.2';
const OTA_RESTART_EXIT_CODE = 75;
const DEFAULT_PORT = Number(process.env.PORT || 9090);
const BIND_HOST = process.env.HOST || '0.0.0.0';
const DATA_DIR = path.resolve(process.env.DATA_DIR || process.env.CARDREADER_DATA_DIR || SCRIPT_WORK_DIR);
const DB_FILE = path.join(DATA_DIR, 'cardreader-central-db.json');
const LEGACY_CMIS_DB_FILE = path.join(DATA_DIR, 'db.json');
const BACKUPS_DIR = path.join(DATA_DIR, 'backups');
const BIN_DIR = path.join(DATA_DIR, 'bin');
const MAX_AUTO_BACKUPS = 14;
const PRIMARY_DOMAIN = String(process.env.PRIMARY_DOMAIN || 'cmis.io.vn').trim() || 'cmis.io.vn';
const COOKIE_SECURE_FORCE = process.env.COOKIE_SECURE === '1';
const TRUST_PROXY = process.env.TRUST_PROXY !== '0';
const SEED_DEMO = process.env.SEED_DEMO === '1';
const SESSION_HOURS = Math.max(1, Number(process.env.SESSION_HOURS || 24));
const COMMAND_TTL_MS = 30 * 60 * 1000;
const UDP_BEACON_PORT = 53541;
const UDP_MULTICAST_GROUP = '239.255.80.80';
const MDNS_PORT = Number(process.env.CR_MDNS_PORT || 5353);
const MDNS_MULTICAST_ADDR = '224.0.0.251';
const DEVICE_ONLINE_THRESHOLD_MS = 38000;
const SESSION_TTL_MS = SESSION_HOURS * 3600 * 1000;
const REMEMBER_SESSION_TTL_MS = 14 * 24 * 3600 * 1000;
const MAX_BODY_BYTES = 10 * 1024 * 1024;
const MAX_SCREENSHOT_BYTES = 2 * 1024 * 1024;
const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';

const CMIS_FAVICON_SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#2563EB"/><stop offset="100%" stop-color="#06B6D4"/></linearGradient></defs><rect width="64" height="64" rx="15" fill="url(#g)"/><text x="32" y="41" text-anchor="middle" font-family="system-ui,-apple-system,sans-serif" font-weight="800" font-size="25" fill="#fff">CM</text></svg>';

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
      const hasCaffeinate = fs.existsSync('/usr/bin/caffeinate');
      const progArgsXml = hasCaffeinate
        ? [
            '    <string>/usr/bin/caffeinate</string>',
            '    <string>-isu</string>',
            `    <string>${escapeXml(nodeBin)}</string>`,
            `    <string>${escapeXml(SCRIPT_ABS_PATH)}</string>`
          ].join('\n')
        : [
            `    <string>${escapeXml(nodeBin)}</string>`,
            `    <string>${escapeXml(SCRIPT_ABS_PATH)}</string>`
          ].join('\n');
      const plist = [
        '<?xml version="1.0" encoding="UTF-8"?>',
        '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">',
        '<plist version="1.0">',
        '<dict>',
        '  <key>Label</key>',
        '  <string>com.cardreader.centralserver</string>',
        '  <key>ProgramArguments</key>',
        '  <array>',
        progArgsXml,
        '  </array>',
        '  <key>WorkingDirectory</key>',
        `  <string>${escapeXml(SCRIPT_WORK_DIR)}</string>`,
        '  <key>EnvironmentVariables</key>',
        '  <dict>',
        '    <key>PATH</key>',
        '    <string>/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin</string>',
        '    <key>PORT</key>',
        `    <string>${escapeXml(String(DEFAULT_PORT))}</string>`,
        '    <key>CARDREADER_DATA_DIR</key>',
        `    <string>${escapeXml(path.resolve(DATA_DIR))}</string>`,
        '  </dict>',
        '  <key>RunAtLoad</key>',
        '  <true/>',
        '  <key>KeepAlive</key>',
        '  <true/>',
        '  <key>ThrottleInterval</key>',
        '  <integer>2</integer>',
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

function newEntityId(prefix) {
  return `${prefix}_${Date.now().toString(36)}${crypto.randomBytes(3).toString('hex')}`;
}

function createDefaultDb() {
  const initialAdminUser = (process.env.ADMIN_USER || 'admin').trim().toLowerCase() || 'admin';
  const initialAdminPass = process.env.ADMIN_PASSWORD || 'admin123';
  const adminHash = hashPasswordScrypt(initialAdminPass);
  const mustChange = initialAdminPass === 'admin123';
  const now = Date.now();
  return {
    schemaVersion: 2,
    createdAtMs: now,
    admin: {
      username: initialAdminUser,
      passwordHash: adminHash,
      mustChangeDefaultPassword: mustChange,
      updatedAtMs: now
    },
    users: [
      {
        id: 'u_root_admin',
        username: initialAdminUser,
        name: 'Quản trị tổng',
        role: 'admin',
        provinceIds: [],
        passwordHash: adminHash,
        mustChangePassword: mustChange,
        active: true,
        createdMs: now,
        lastLoginMs: 0
      }
    ],
    provinces: [],
    wards: [],
    schools: [],
    branches: [],
    commands: [],
    audit: [],
    acks: {},
    settings: {
      serverTitle: `CMIS · Trung Tâm Giám Sát & Điều Khiển Thiết Bị (${PRIMARY_DOMAIN})`,
      primaryDomain: PRIMARY_DOMAIN,
      mdnsHostName: 'cmis',
      heartbeatSeconds: 30,
      publicServerUrl: normalizeServerUrl(process.env.PUBLIC_SERVER_URL || ''),
      cloudflareTunnelToken: process.env.CLOUDFLARE_TUNNEL_TOKEN || '',
      autoStartTunnel: Boolean(process.env.CLOUDFLARE_TUNNEL_TOKEN),
      tunnelMode: process.env.CLOUDFLARE_TUNNEL_TOKEN ? 'TOKEN' : 'NONE',
      enrollmentKey: randomToken(10),
      agentKeys: [
        {
          id: newEntityId('k'),
          label: 'Mã kết nối CMIS mặc định',
          key: 'cmis-' + crypto.randomBytes(12).toString('base64url'),
          createdMs: now
        }
      ],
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
      },
      schedules: {
        morningSyncEnabled: true,
        morningSyncTime: '05:45',
        nightlyOtaEnabled: true,
        nightlyOtaTime: '02:30',
        dailyReportEnabled: false,
        dailyReportTime: '18:00',
        lastRunByJob: {}
      }
    },
    sessions: {},
    fleetEvents: [],
    serverErrors: [],
    devices: {}
  };
}

let db = createDefaultDb();
let saveTimer = null;

function ensureCmisAndUsersStructure() {
  if (!Array.isArray(db.provinces)) db.provinces = [];
  if (!Array.isArray(db.wards)) db.wards = [];
  if (!Array.isArray(db.schools)) db.schools = [];
  if (!Array.isArray(db.branches)) db.branches = [];
  if (!Array.isArray(db.commands)) db.commands = [];
  if (!Array.isArray(db.audit)) db.audit = [];
  if (!Array.isArray(db.serverErrors)) db.serverErrors = [];
  if (!db.acks || typeof db.acks !== 'object') db.acks = {};
  if (!db.settings || typeof db.settings !== 'object') db.settings = {};
  if (!db.settings.primaryDomain) db.settings.primaryDomain = PRIMARY_DOMAIN;
  if (!db.settings.heartbeatSeconds) db.settings.heartbeatSeconds = 30;
  if (!Array.isArray(db.settings.agentKeys) || db.settings.agentKeys.length === 0) {
    db.settings.agentKeys = [
      {
        id: newEntityId('k'),
        label: 'Mã kết nối CMIS mặc định',
        key: 'cmis-' + crypto.randomBytes(12).toString('base64url'),
        createdMs: Date.now()
      }
    ];
  }
  if (!Array.isArray(db.users)) db.users = [];
  // Chuyển đổi định dạng user { salt, hash } từ cmis-web (nếu có) sang passwordHash thống nhất
  db.users = db.users
    .filter((u) => u && typeof u === 'object' && u.username)
    .map((u) => {
      const pwHash = u.passwordHash || ((u.salt && u.hash) ? `${u.salt}:${u.hash}` : '');
      return {
        id: String(u.id || newEntityId('u')),
        username: String(u.username).trim().toLowerCase(),
        name: String(u.name || u.username).trim(),
        role: ['admin', 'operator', 'viewer'].includes(u.role) ? u.role : 'viewer',
        provinceIds: Array.isArray(u.provinceIds) ? u.provinceIds.map(String) : [],
        passwordHash: pwHash || db.admin.passwordHash,
        mustChangePassword: Boolean(u.mustChangePassword),
        active: u.active !== false,
        createdMs: Number(u.createdMs) || Date.now(),
        lastLoginMs: Number(u.lastLoginMs) || 0
      };
    });

  const adminUsername = String((db.admin && db.admin.username) || 'admin').trim().toLowerCase() || 'admin';
  const existingAdmin = db.users.find((u) => u.username === adminUsername) || db.users.find((u) => u.role === 'admin');
  if (!existingAdmin) {
    db.users.unshift({
      id: 'u_root_admin',
      username: adminUsername,
      name: 'Quản trị tổng',
      role: 'admin',
      provinceIds: [],
      passwordHash: db.admin.passwordHash,
      mustChangePassword: Boolean(db.admin.mustChangeDefaultPassword),
      active: true,
      createdMs: Date.now(),
      lastLoginMs: 0
    });
  } else if (db.users.length === 1 && db.admin && db.admin.passwordHash) {
    // Đồng bộ 2 chiều với db.admin
    db.admin.username = existingAdmin.username;
    db.admin.passwordHash = existingAdmin.passwordHash;
    db.admin.mustChangeDefaultPassword = Boolean(existingAdmin.mustChangePassword);
  }
}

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
    if (!parsed && fs.existsSync(LEGACY_CMIS_DB_FILE)) {
      parsed = tryReadAndParseJson(LEGACY_CMIS_DB_FILE);
      if (parsed) {
        recoveredFromBackup = true;
        console.log('[DB] Đã tự động tích hợp dữ liệu từ db.json (cmis-web) sang cơ sở dữ liệu hợp nhất CMIS!');
      }
    }

    if (parsed) {
      const loadedDevices = parsed.devices && typeof parsed.devices === 'object' ? parsed.devices : {};
      for (const [k, dev] of Object.entries(loadedDevices)) {
        if (dev && typeof dev === 'object') {
          if (!dev.deviceId) dev.deviceId = String(dev.key || k);
          if (!Array.isArray(dev.pendingCommands)) dev.pendingCommands = [];
        }
      }
      db = {
        ...db,
        ...parsed,
        admin: { ...db.admin, ...(parsed.admin || {}) },
        users: Array.isArray(parsed.users) ? parsed.users : db.users,
        provinces: Array.isArray(parsed.provinces) ? parsed.provinces : [],
        wards: Array.isArray(parsed.wards) ? parsed.wards : [],
        schools: Array.isArray(parsed.schools) ? parsed.schools : [],
        branches: Array.isArray(parsed.branches) ? parsed.branches : [],
        commands: Array.isArray(parsed.commands) ? parsed.commands.slice(-2000) : [],
        audit: Array.isArray(parsed.audit) ? parsed.audit.slice(-2000) : [],
        acks: (parsed.acks && typeof parsed.acks === 'object') ? parsed.acks : {},
        settings: {
          ...db.settings,
          ...(parsed.settings || {}),
          alerts: { ...(db.settings.alerts || {}), ...((parsed.settings && parsed.settings.alerts) || {}) },
          schedules: {
            ...(db.settings.schedules || {}),
            ...((parsed.settings && parsed.settings.schedules) || {}),
            lastRunByJob: {
              ...((db.settings.schedules && db.settings.schedules.lastRunByJob) || {}),
              ...((parsed.settings && parsed.settings.schedules && parsed.settings.schedules.lastRunByJob) || {})
            }
          }
        },
        sessions: (parsed.sessions && typeof parsed.sessions === 'object') ? parsed.sessions : {},
        fleetEvents: Array.isArray(parsed.fleetEvents) ? parsed.fleetEvents.slice(0, 120) : [],
        serverErrors: Array.isArray(parsed.serverErrors) ? parsed.serverErrors.slice(0, 160) : [],
        devices: loadedDevices
      };
      ensureCmisAndUsersStructure();
      // Phục hồi phiên đăng nhập Admin/User còn hạn để không bị văng đăng nhập khi Web Tổng tự cập nhật nóng (Hot-OTA 0.25s) hoặc mất điện bật lại
      adminSessions.clear();
      const nowLoad = Date.now();
      for (const [tok, sess] of Object.entries(db.sessions || {})) {
        const exp = Number((sess && (sess.expiresAtMs || sess.expiresMs)) || 0);
        if (tok && sess && typeof sess === 'object' && exp > nowLoad) {
          const matchedU = db.users.find((u) => (sess.userId && u.id === sess.userId) || (sess.username && u.username === String(sess.username).toLowerCase()));
          adminSessions.set(tok, {
            userId: matchedU ? matchedU.id : String(sess.userId || ''),
            username: matchedU ? matchedU.username : String(sess.username || db.admin.username),
            expiresAtMs: exp
          });
        }
      }
      syncPersistedSessionsToDb();
      if (recoveredFromBackup) {
        saveDatabaseNow();
      }
    } else {
      ensureCmisAndUsersStructure();
      if (SEED_DEMO) {
        seedCmisDemoData(false);
      }
      if (!fs.existsSync(DB_FILE)) {
        saveDatabaseNow();
      }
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
      recordServerError('ERR_DB_WRITE', 'Database', 'critical', 'Lỗi ghi cơ sở dữ liệu xuống ổ đĩa', err.message || String(err));
    }
}

function recordServerError(code, component, level, title, detail, extra = {}) {
  try {
    if (!db || typeof db !== 'object') return;
    if (!Array.isArray(db.serverErrors)) db.serverErrors = [];
    const now = Date.now();
    const cleanCode = String(code || 'ERR_SERVER_RUNTIME').toUpperCase().slice(0, 48);
    const cleanTitle = String(title || 'Lỗi hệ thống máy chủ').slice(0, 180);
    const cleanDetail = String(detail || '').slice(0, 500);
    // Gộp lỗi trùng lặp liên tiếp trong vòng 90 giây để tránh tràn danh sách
    const recentDup = db.serverErrors.find(
      (e) => e && e.code === cleanCode && e.title === cleanTitle && e.detail === cleanDetail && (now - (e.sinceMs || 0)) < 90000
    );
    if (recentDup) {
      recentDup.sinceMs = now;
      recentDup.occurrences = (Number(recentDup.occurrences) || 1) + 1;
      return;
    }
    db.serverErrors.unshift({
      id: `srverr:${now}_${crypto.randomBytes(3).toString('hex')}`,
      code: cleanCode,
      component: String(component || 'Server').slice(0, 60),
      level: ['critical', 'warning', 'info'].includes(level) ? level : 'critical',
      title: cleanTitle,
      detail: cleanDetail,
      causeHint: String(extra.causeHint || ''),
      fixHint: String(extra.fixHint || ''),
      occurrences: 1,
      sinceMs: now
    });
    if (db.serverErrors.length > 160) {
      db.serverErrors.length = 160;
    }
  } catch (_) {}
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

const ROLE_RANK = { viewer: 1, operator: 2, admin: 3 };

function canUserRole(user, minRole) {
  if (!user || user.active === false) return false;
  return (ROLE_RANK[user.role] || 0) >= (ROLE_RANK[minRole] || 99);
}

function publicUserView(u) {
  if (!u) return null;
  return {
    id: u.id,
    username: u.username,
    name: u.name || u.username,
    role: u.role || 'viewer',
    provinceIds: Array.isArray(u.provinceIds) ? u.provinceIds : [],
    active: u.active !== false,
    mustChangePassword: Boolean(u.mustChangePassword),
    lastLoginMs: Number(u.lastLoginMs) || 0
  };
}

function recordAuditLog(user, action, target = '', detail = '') {
  if (!Array.isArray(db.audit)) db.audit = [];
  db.audit.push({
    t: Date.now(),
    user: user ? (user.username || user.name || 'admin') : 'hệ thống',
    action: String(action || '').slice(0, 140),
    target: String(target || '').slice(0, 160),
    detail: String(detail || '').slice(0, 260)
  });
  if (db.audit.length > 2500) {
    db.audit = db.audit.slice(-2500);
  }
  scheduleSaveDatabase();
}

function syncPersistedSessionsToDb() {
  const out = {};
  const now = Date.now();
  for (const [tok, sess] of adminSessions.entries()) {
    if (sess && sess.expiresAtMs > now) {
      out[tok] = { userId: sess.userId || '', username: sess.username, expiresAtMs: sess.expiresAtMs };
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
    token = cookies['cmis_session'] || cookies['cr_central_session'] || '';
  }
  if (!token) {
    try {
      const u = new URL(req.url, 'http://localhost');
      token = u.searchParams.get('session') || '';
    } catch (_) {}
  }
  if (!token) return null;
  let sess = adminSessions.get(token);
  let resolvedKey = token;
  if (!sess) {
    // Tương thích với phiên băm SHA-256 của cmis-web
    const shaKey = crypto.createHash('sha256').update(token).digest('hex');
    if (adminSessions.has(shaKey)) {
      sess = adminSessions.get(shaKey);
      resolvedKey = shaKey;
    }
  }
  if (!sess) return null;
  if (sess.expiresAtMs <= Date.now()) {
    adminSessions.delete(resolvedKey);
    return null;
  }
  ensureCmisAndUsersStructure();
  const userObj = db.users.find((u) => (sess.userId && u.id === sess.userId) || (sess.username && u.username === String(sess.username).toLowerCase()));
  if (!userObj || userObj.active === false) {
    adminSessions.delete(resolvedKey);
    return null;
  }
  return { token: resolvedKey, username: userObj.username, role: userObj.role, user: userObj };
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
    this.fragOpcode = 0;
    this.fragChunks = [];
    this.fragTotalBytes = 0;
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
    if (typeof this.socket.writableLength === 'number' && this.socket.writableLength > MAX_BODY_BYTES * 2) {
      return;
    }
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
    try {
      this.socket.write(Buffer.concat([header, payloadBuf]));
    } catch (_) {
      this._handleClose();
    }
  }

  _deliverPayload(payloadBuf, opcode) {
    if (typeof this.onMessage !== 'function') return;
    try {
      this.onMessage(opcode === 0x01 ? payloadBuf.toString('utf8') : payloadBuf, opcode);
    } catch (_) {}
  }

  _onData(chunk) {
    if (this.closed) return;
    this.recvBuffer = this.recvBuffer.length === 0 ? chunk : Buffer.concat([this.recvBuffer, chunk]);
    if (this.recvBuffer.length > MAX_BODY_BYTES) {
      this.close();
      return;
    }

    while (this.recvBuffer.length >= 2) {
      const b0 = this.recvBuffer[0];
      const b1 = this.recvBuffer[1];
      const fin = (b0 & 0x80) !== 0;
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

      // Control frames (RFC 6455 Section 5.4: có thể xen giữa các data frame phân mảnh)
      if (opcode === 0x08) {
        this.close();
        return;
      }
      if (opcode === 0x09) {
        this._sendFrame(0x0a, payload);
        continue;
      }
      if (opcode === 0x0a) {
        continue;
      }

      // Data frames & RFC 6455 Fragmentation (hỗ trợ Cloudflare Tunnel / Nginx chia nhỏ gói ảnh & HTML lớn)
      if (opcode === 0x01 || opcode === 0x02) {
        if (fin) {
          this.fragOpcode = 0;
          this.fragChunks = [];
          this.fragTotalBytes = 0;
          this._deliverPayload(payload, opcode);
        } else {
          this.fragOpcode = opcode;
          this.fragChunks = [payload];
          this.fragTotalBytes = payload.length;
        }
      } else if (opcode === 0x00) {
        if (this.fragOpcode === 0) continue;
        if (this.fragTotalBytes + payload.length > MAX_BODY_BYTES) {
          this.fragOpcode = 0;
          this.fragChunks = [];
          this.fragTotalBytes = 0;
          this.close();
          return;
        }
        this.fragChunks.push(payload);
        this.fragTotalBytes += payload.length;
        if (fin) {
          const fullPayload = Buffer.concat(this.fragChunks, this.fragTotalBytes);
          const completedOpcode = this.fragOpcode;
          this.fragOpcode = 0;
          this.fragChunks = [];
          this.fragTotalBytes = 0;
          this._deliverPayload(fullPayload, completedOpcode);
        }
      }
    }
  }

  _handleClose() {
    if (this.closed) return;
    this.closed = true;
    this.fragOpcode = 0;
    this.fragChunks = [];
    this.fragTotalBytes = 0;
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
  installing: false,
  mode: 'NONE', // 'NONE' | 'QUICK' | 'TOKEN'
  lastRequestedMode: 'NONE',
  manualStop: false,
  reconnectTimer: null,
  detectedUrl: '',
  lastMessage: 'Chưa bật đường hầm Internet (đang hoạt động trong mạng LAN).',
  proc: null
};

function resolveCloudflaredBinaryPath() {
  const exeName = process.platform === 'win32' ? 'cloudflared.exe' : 'cloudflared';
  const candidates = [];
  if (process.env.CR_CLOUDFLARED_BIN) {
    candidates.push(process.env.CR_CLOUDFLARED_BIN);
  }
  candidates.push(path.join(BIN_DIR, exeName));
  if (process.platform === 'win32') {
    const pf86 = process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';
    const pf = process.env.ProgramFiles || 'C:\\Program Files';
    const localApp = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
    candidates.push(
      path.join(pf86, 'cloudflared', 'cloudflared.exe'),
      path.join(pf, 'cloudflared', 'cloudflared.exe'),
      path.join(localApp, 'Microsoft', 'WinGet', 'Links', 'cloudflared.exe')
    );
  } else {
    candidates.push(
      '/opt/homebrew/bin/cloudflared',
      '/usr/local/bin/cloudflared',
      '/usr/bin/cloudflared'
    );
  }
  const pathEnv = String(process.env.PATH || '');
  for (const dir of pathEnv.split(path.delimiter)) {
    const cleanDir = dir.trim();
    if (cleanDir) candidates.push(path.join(cleanDir, exeName));
  }
  for (const p of candidates) {
    try {
      if (p && fs.existsSync(p)) {
        const st = fs.statSync(p);
        if (st.isFile() && st.size > 1024) return p;
      }
    } catch (_) {}
  }
  return '';
}

function resolveCloudflaredDownloadSpec() {
  const plat = process.platform;
  const arch = process.arch;
  const base = 'https://github.com/cloudflare/cloudflared/releases/latest/download';
  if (plat === 'win32') {
    const asset = arch === 'ia32' ? 'cloudflared-windows-386.exe' : 'cloudflared-windows-amd64.exe';
    return { url: `${base}/${asset}`, isTgz: false, exeName: 'cloudflared.exe' };
  }
  if (plat === 'darwin') {
    const asset = arch === 'arm64' ? 'cloudflared-darwin-arm64.tgz' : 'cloudflared-darwin-amd64.tgz';
    return { url: `${base}/${asset}`, isTgz: true, exeName: 'cloudflared' };
  }
  if (plat === 'linux') {
    const asset = arch === 'arm64'
      ? 'cloudflared-linux-arm64'
      : (arch === 'arm' ? 'cloudflared-linux-arm' : (arch === 'ia32' ? 'cloudflared-linux-386' : 'cloudflared-linux-amd64'));
    return { url: `${base}/${asset}`, isTgz: false, exeName: 'cloudflared' };
  }
  return null;
}

function downloadStreamToFile(rawUrl, destFile, onProgressBytes, timeoutMs = 180000, redirectsLeft = 6) {
  return new Promise((resolve, reject) => {
    let parsed;
    try {
      parsed = new URL(rawUrl);
    } catch (_) {
      reject(new Error('URL tải công cụ không hợp lệ'));
      return;
    }
    const client = parsed.protocol === 'https:' ? https : http;
    const req = client.get(
      parsed,
      {
        timeout: timeoutMs,
        headers: {
          'User-Agent': `CardReader-CentralServer/${SERVER_VERSION}`,
          'Accept': '*/*'
        }
      },
      (res) => {
        const code = res.statusCode || 0;
        if (code >= 301 && code <= 308 && res.headers.location) {
          res.resume();
          if (redirectsLeft <= 0) {
            reject(new Error('Quá nhiều lần chuyển hướng khi tải cloudflared'));
            return;
          }
          const nextUrl = new URL(res.headers.location, parsed).toString();
          downloadStreamToFile(nextUrl, destFile, onProgressBytes, timeoutMs, redirectsLeft - 1).then(resolve, reject);
          return;
        }
        if (code < 200 || code >= 300) {
          res.resume();
          reject(new Error(`HTTP ${code}`));
          return;
        }
        const totalBytes = Number(res.headers['content-length'] || 0);
        let received = 0;
        let lastReportMs = 0;
        const out = fs.createWriteStream(destFile);
        res.on('data', (chunk) => {
          received += chunk.length;
          const now = Date.now();
          if (typeof onProgressBytes === 'function' && (now - lastReportMs > 900)) {
            lastReportMs = now;
            onProgressBytes(received, totalBytes);
          }
        });
        res.pipe(out);
        out.on('finish', () => {
          out.close(() => resolve({ bytes: received }));
        });
        out.on('error', (err) => {
          try { fs.unlinkSync(destFile); } catch (_) {}
          reject(err);
        });
      }
    );
    req.on('timeout', () => req.destroy(new Error('Quá thời gian chờ tải cloudflared')));
    req.on('error', reject);
  });
}

async function downloadAndInstallCloudflaredBinary() {
  const existing = resolveCloudflaredBinaryPath();
  if (existing) {
    return { ok: true, binaryPath: existing, message: `Đã có sẵn công cụ cloudflared tại: ${existing}` };
  }
  if (tunnelState.installing) {
    return { ok: true, installing: true, message: 'Đang tự động tải công cụ cloudflared trong nền, vui lòng đợi vài giây...' };
  }
  const spec = resolveCloudflaredDownloadSpec();
  if (!spec) {
    return { ok: false, message: `Hệ điều hành ${process.platform}/${process.arch} không hỗ trợ tải tự động cloudflared.` };
  }
  tunnelState.installing = true;
  tunnelState.lastMessage = 'Đang tự động tải công cụ Cloudflare Tunnel chính hãng (chỉ tải 1 lần đầu tiên)...';
  broadcastAdminOverview();
  const tmpDownload = path.join(BIN_DIR, `cloudflared.tmp.${process.pid}${spec.isTgz ? '.tgz' : ''}`);
  const finalBin = path.join(BIN_DIR, spec.exeName);
  try {
    fs.mkdirSync(BIN_DIR, { recursive: true });
    await downloadStreamToFile(spec.url, tmpDownload, (gotBytes, totalBytes) => {
      const mb = (gotBytes / (1024 * 1024)).toFixed(1);
      const pct = totalBytes > 0 ? ` (${Math.min(99, Math.round((gotBytes * 100) / totalBytes))}%)` : '';
      tunnelState.lastMessage = `Đang tự tải công cụ Cloudflare Tunnel: ${mb} MB${pct}...`;
      broadcastAdminOverview();
    });

    if (spec.isTgz) {
      await new Promise((resolve, reject) => {
        const tarProc = spawn('tar', ['-xzf', tmpDownload, '-C', BIN_DIR], { stdio: 'ignore' });
        tarProc.on('error', reject);
        tarProc.on('exit', (code) => {
          if (code === 0 && fs.existsSync(finalBin)) resolve();
          else reject(new Error(`Giải nén cloudflared thất bại (mã ${code})`));
        });
      });
      try { fs.unlinkSync(tmpDownload); } catch (_) {}
    } else {
      if (fs.existsSync(finalBin)) {
        try { fs.unlinkSync(finalBin); } catch (_) {}
      }
      fs.renameSync(tmpDownload, finalBin);
    }

    if (process.platform !== 'win32') {
      try { fs.chmodSync(finalBin, 0o755); } catch (_) {}
    }
    tunnelState.lastMessage = `Đã tự cài đặt thành công công cụ Cloudflare Tunnel (${finalBin})!`;
    appendFleetEvent('SUCCESS', 'Tự cài đặt Cloudflare Tunnel (cloudflared)', `Đã tự động tải và cài đặt cloudflared vào ${finalBin}.`);
    broadcastAdminOverview();
    return { ok: true, binaryPath: finalBin, message: tunnelState.lastMessage };
  } catch (err) {
    try { if (fs.existsSync(tmpDownload)) fs.unlinkSync(tmpDownload); } catch (_) {}
    tunnelState.lastMessage = `Không thể tự tải cloudflared (${err.message}). Vui lòng kiểm tra mạng Internet trên máy tính Server.`;
    recordServerError(
      'ERR_TUNNEL_INSTALL',
      'Cloudflare Tunnel',
      'warning',
      'Không thể tự tải công cụ cloudflared',
      err.message || String(err),
      {
        causeHint: 'Máy tính chạy Server chưa thông Internet ra GitHub hoặc bị tường lửa chặn tải tệp.',
        fixHint: 'Kiểm tra kết nối mạng trên máy chủ rồi bấm tải lại Cloudflared trong mục Tên miền & Cài đặt.'
      }
    );
    broadcastAdminOverview();
    return { ok: false, message: tunnelState.lastMessage };
  } finally {
    tunnelState.installing = false;
  }
}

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

  const binPath = resolveCloudflaredBinaryPath();
  if (!binPath) {
    if (process.env.CR_DISABLE_CLOUDFLARED_AUTODOWNLOAD === '1') {
      tunnelState.lastMessage = 'Máy tính này chưa cài công cụ "cloudflared". Bấm "Tự tải & cài Cloudflared" ngay trên Web Tổng.';
      broadcastAdminOverview();
      return { ok: false, message: tunnelState.lastMessage };
    }
    downloadAndInstallCloudflaredBinary().then((dlRes) => {
      if (dlRes.ok && !tunnelState.manualStop) {
        startCloudflareTunnel(effectiveMode, token);
      }
    }).catch(() => {});
    return {
      ok: true,
      installing: true,
      message: 'Máy tính chưa có cloudflared — Web Tổng đang tự động tải & cài đặt công cụ Cloudflare chính hãng rồi mở đường hầm ngay...'
    };
  }

  const args = useToken
    ? ['tunnel', '--no-autoupdate', 'run', '--token', token]
    : ['tunnel', '--no-autoupdate', '--url', `http://127.0.0.1:${activeBoundPort}`];

  try {
    const child = spawn(binPath, args, { stdio: ['ignore', 'pipe', 'pipe'] });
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
        recordServerError('ERR_TUNNEL_PROC', 'Cloudflare Tunnel', 'warning', 'Tiến trình Cloudflare Tunnel báo lỗi', err.message || String(err));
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

function getHeartbeatSeconds() {
  return Math.min(600, Math.max(5, Number(db.settings && db.settings.heartbeatSeconds) || 30));
}

function isDeviceOnline(dev, nowMs = Date.now()) {
  if (!dev || dev.archived) return false;
  if (dev.demo) {
    if (dev.demoDead || (dev.rebootUntil && dev.rebootUntil > nowMs)) return false;
    return (nowMs - (dev.lastSeenMs || 0)) < (getHeartbeatSeconds() * 3 + 15) * 1000;
  }
  const id = dev.deviceId || dev.key;
  const ws = id ? deviceSockets.get(id) : null;
  if (ws && !ws.closed) return true;
  const thresholdMs = dev.agentProtocol === 'CMIS_HEARTBEAT'
    ? (getHeartbeatSeconds() * 3 + 15) * 1000
    : Math.max(DEVICE_ONLINE_THRESHOLD_MS, (getHeartbeatSeconds() * 2 + 10) * 1000);
  return (nowMs - (dev.lastSeenMs || 0)) <= thresholdMs;
}

function isAgentOrEnrollmentKeyValid(token) {
  const clean = String(token || '').trim();
  if (!clean) return false;
  if (db.settings && db.settings.enrollmentKey && safeTimingEqual(clean, db.settings.enrollmentKey)) {
    return true;
  }
  const keys = (db.settings && Array.isArray(db.settings.agentKeys)) ? db.settings.agentKeys : [];
  return keys.some((k) => k && k.key && safeTimingEqual(clean, k.key));
}

function findDeviceByIdOrKey(rawKey, includeArchived = false) {
  const k = String(rawKey || '').trim();
  if (!k) return null;
  if (db.devices[k] && (includeArchived || !db.devices[k].archived)) {
    return db.devices[k];
  }
  const upper = k.toUpperCase();
  for (const dev of Object.values(db.devices)) {
    if (!dev || (!includeArchived && dev.archived)) continue;
    if (dev.deviceId === k || dev.key === k) return dev;
    if (dev.mac && (`MAC:${dev.mac.toUpperCase()}` === upper || dev.mac.toUpperCase() === upper)) return dev;
  }
  return null;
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

function resolveDeviceBranchChain(dev) {
  if (!dev || !dev.branchId) return {};
  const branch = db.branches.find((b) => b.id === dev.branchId) || null;
  if (!branch) return {};
  const school = db.schools.find((s) => s.id === branch.schoolId) || null;
  const ward = school ? (db.wards.find((w) => w.id === school.wardId) || null) : null;
  const province = ward ? (db.provinces.find((p) => p.id === ward.provinceId) || null) : null;
  return { branch, school, ward, province };
}

function computeActiveMacCounts() {
  const counts = {};
  for (const d of Object.values(db.devices)) {
    if (d && !d.archived && d.mac) {
      const m = String(d.mac).toUpperCase();
      counts[m] = (counts[m] || 0) + 1;
    }
  }
  return counts;
}

function synthesizeStableMacForDevice(dev) {
  if (dev.mac) return String(dev.mac).toUpperCase();
  const seed = String(dev.deviceId || dev.key || 'box');
  const h = crypto.createHash('sha256').update(seed).digest();
  // Locally administered unicast MAC prefix 02:CM:15:...
  const hex = (b) => b.toString(16).toUpperCase().padStart(2, '0');
  return `02:C5:${hex(h[0])}:${hex(h[1])}:${hex(h[2])}:${hex(h[3])}`;
}

function projectUnifiedScannersForDevice(dev, online) {
  const rep = dev.reportedStatus || {};
  const discoveredMap = new Map();

  if (Array.isArray(dev.scanners)) {
    for (const s of dev.scanners) {
      if (!s) continue;
      const ip = String(s.ip || '').trim();
      if (!ip) continue;
      discoveredMap.set(ip, {
        ip,
        name: String(s.name || ''),
        model: String(s.model || ''),
        online: online ? Boolean(s.online) : null,
        latencyMs: s.latencyMs ? Number(s.latencyMs) : null
      });
    }
  }

  if (Array.isArray(rep.fkTerminals)) {
    for (const t of rep.fkTerminals) {
      if (!t) continue;
      const ip = String(t.ip || t.key || '').trim();
      if (!ip) continue;
      const isHik = String(t.protocol || '').toUpperCase() === 'HIKVISION';
      if (!discoveredMap.has(ip)) {
        discoveredMap.set(ip, {
          ip,
          name: String(t.name || t.rawName || ip),
          model: isHik ? 'Hikvision Face' : 'FKAttend Vân tay/Mặt',
          online: online ? Boolean(t.connected) : null,
          latencyMs: t.latencyMs ? Number(t.latencyMs) : (t.connected ? 12 : null)
        });
      }
    }
  }

  const usbCount = Number(rep.usbScannersCount) || 0;
  if (discoveredMap.size === 0 && !isPaluzzCategory(dev.deviceCategory) && usbCount > 0) {
    for (let idx = 0; idx < Math.min(usbCount, 12); idx++) {
      const usbKey = `USB-HID-${idx + 1}`;
      discoveredMap.set(usbKey, {
        ip: usbKey,
        name: `Đầu đọc thẻ USB #${idx + 1}`,
        model: 'USB RFID Reader',
        online: online ? true : null,
        latencyMs: online ? 2 : null
      });
    }
  }

  const discoveredAll = Array.from(discoveredMap.values());
  const filterIps = Array.isArray(dev.scannerIps) && dev.scannerIps.length > 0 ? dev.scannerIps : null;
  const watched = filterIps ? discoveredAll.filter((s) => filterIps.includes(s.ip)) : discoveredAll;
  const scanOk = watched.filter((s) => s.online === true).length;
  return {
    discovered: discoveredAll.map((s) => ({ ip: s.ip, model: s.model || '', name: s.name || '' })),
    scanners: watched,
    scanOk,
    scanTotal: watched.length
  };
}

function sanitizeDeviceForAdmin(dev, precomputedMacCounts = null) {
  const now = Date.now();
  const online = isDeviceOnline(dev, now);
  const canonicalId = String(dev.deviceId || dev.key || '');
  const canonicalKey = String(dev.key || dev.deviceId || '');
  const liveSock = deviceSockets.get(canonicalId) || deviceSockets.get(canonicalKey);
  const wsConnected = Boolean(liveSock && !liveSock.closed);
  const desired = dev.desiredConfig || {};
  const reported = dev.reportedStatus || {};
  const runtime = dev.runtime || {};
  const hardware = dev.hardware || {};
  const network = dev.network || {};
  const pendingConfigSync = (dev.desiredRevision || 0) > (dev.appliedRevision || 0);
  const queuedCmdCount = Array.isArray(dev.pendingCommands) ? dev.pendingCommands.length : 0;
  const shot = screenshotCache.get(canonicalId) || screenshotCache.get(canonicalKey);
  const deviceCategory = normalizeDeviceCategory(dev.deviceCategory || reported.deviceCategory, canonicalId);
  const isPaluzz = deviceCategory === 'PALUZZ_BOX';
  const defaultTitle = isPaluzz ? 'TV Box Máy Chấm Công (paluzz)' : 'TV Box Quẹt Thẻ (cardreader)';

  const chain = resolveDeviceBranchChain(dev);
  const branchLabel = chain.branch && chain.school ? `${chain.school.name} › ${chain.branch.name}` : '';
  const effectiveGroup = branchLabel || resolveEffectiveGroup(dev);
  const displayTitle = String(dev.name || desired.deviceName || reported.deviceName || dev.deviceName || defaultTitle).trim();
  const effectiveLanIp = String(reported.lanIp || (Array.isArray(network.lanIps) && network.lanIps[0]) || '').trim();
  const effectiveMac = dev.mac ? String(dev.mac).toUpperCase() : synthesizeStableMacForDevice(dev);
  const mc = precomputedMacCounts || computeActiveMacCounts();
  const duplicateMac = Boolean(dev.mac && (mc[String(dev.mac).toUpperCase()] || 0) > 1);
  const scanProj = projectUnifiedScannersForDevice(dev, online);

  let cmisStatus = 'ok';
  if (!chain.branch) cmisStatus = 'pending';
  else if (dev.maintenance) cmisStatus = 'maint';
  else if (!online) cmisStatus = 'down';
  else if (scanProj.scanners.some((s) => s.online === false)) cmisStatus = 'warn';
  else cmisStatus = 'ok';

  const hwModel = String(
    reported.deviceModel ||
    [hardware.manufacturer, hardware.model].filter(Boolean).join(' ') ||
    (isPaluzz ? 'Android Box Chấm Công' : 'Android TV Box')
  ).trim();
  const verStr = String(dev.appVersion || reported.versionName || '1.0');
  const shotAtMs = shot ? shot.capturedAtMs : (dev.lastScreenshot ? dev.lastScreenshot.atMs : 0);

  return {
    // Trường khóa chung cho cả cmis-web (key/mac/name) và Server_TrungTam (deviceId/deviceName)
    key: canonicalKey,
    deviceId: canonicalId,
    agentProtocol: dev.agentProtocol || (wsConnected ? 'WEBSOCKET' : 'SYNC'),
    mac: effectiveMac,
    rawMac: String(dev.mac || ''),
    name: displayTitle,
    reportedName: String(reported.deviceName || dev.deviceName || displayTitle),
    deviceCategory,
    pairingCode: dev.pairingCode || '',
    approved: dev.approved !== false,
    branchId: chain.branch ? chain.branch.id : null,
    branchName: chain.branch ? chain.branch.name : '',
    schoolName: chain.school ? chain.school.name : String(reported.orgName || reported.schoolName || ''),
    reportedOrgName: String(reported.orgName || reported.schoolName || ''),
    wardName: chain.ward ? chain.ward.name : '',
    provinceName: chain.province ? chain.province.name : '',
    provinceId: chain.province ? chain.province.id : null,
    location: String(dev.location || dev.customTag || ''),
    allowReset: dev.allowReset !== false,
    maintenance: Boolean(dev.maintenance),
    demo: Boolean(dev.demo),
    status: cmisStatus,
    duplicateMac,
    schoolGroup: effectiveGroup,
    rawSchoolGroup: String(dev.schoolGroup || ''),
    customTag: String(dev.customTag || dev.location || ''),
    deviceName: displayTitle,
    notes: dev.notes || '',
    online,
    wsConnected,
    lastSeenMs: dev.lastSeenMs || 0,
    firstSeenMs: dev.firstSeenMs || 0,
    publicIp: dev.publicIp || '',
    ip: effectiveLanIp,
    lanIp: effectiveLanIp,
    lanPort: reported.lanPort !== undefined ? Number(reported.lanPort) : (isPaluzz ? 8080 : 8686),
    webConsoleUrl: String(reported.webConsoleUrl || ''),
    supportsWebConsoleTunnel: Boolean(dev.agentProtocol !== 'CMIS_HEARTBEAT' && reported.supportsWebConsoleTunnel !== false),
    transport: reported.transport || 'LAN',
    internetConnected: reported.internetConnected !== false,
    model: hwModel,
    android: String(hardware.androidVersion || ''),
    rooted: Boolean(hardware.rooted),
    appVersion: verStr,
    versionName: verStr,
    screen: String(runtime.screen || reported.currentScreen || (isPaluzz ? 'ATTENDANCE_STOPPED' : 'WEBVIEW')),
    currentScreen: String(reported.currentScreen || runtime.screen || (isPaluzz ? 'ATTENDANCE_STOPPED' : 'WEBVIEW')),
    loginState: String(reported.loginState || runtime.loginState || 'IDLE'),
    loggedInUser: reported.loggedInUser || '',
    currentUrl: reported.currentUrl || '',
    zoomPercent: reported.zoomPercent || 100,
    usbScannersCount: Number(reported.usbScannersCount) || 0,
    offlinePendingCards: Number(reported.offlinePendingCards) || 0,
    uptimeSeconds: Number(reported.uptimeSeconds || runtime.uptimeSeconds) || 0,
    scanners: scanProj.scanners,
    scanOk: scanProj.scanOk,
    scanTotal: scanProj.scanTotal,
    discovered: scanProj.discovered,
    updateStatus: reported.updateStatus || 'IDLE',
    updateLatestVersion: reported.updateLatestVersion || '',
    updateAvailable: Boolean(reported.updateAvailable),
    updateProgress: Number(reported.updateProgress) || 0,
    updateMessage: reported.updateMessage || '',
    pinRequiredOnLan: Boolean(reported.pinRequired),
    mode: String(desired.appMode || reported.mode || 'PALUZZ'),
    modeLabel: String(reported.modeLabel || ''),
    appBrand: String(reported.appBrand || ''),
    appEditionLabel: String(reported.appEditionLabel || ''),
    apiDomain: String(reported.apiDomain || ''),
    deviceModel: hwModel,
    schoolId: String(reported.schoolId || ''),
    attendanceRunning: Boolean(reported.attendanceRunning),
    busyScanningOrConnecting: Boolean(reported.busyScanningOrConnecting),
    statusHint: String(reported.statusHint || ''),
    totalCheckInsToday: Number(reported.totalCheckInsToday) || 0,
    pendingCheckInCount: Number(reported.pendingCheckInCount || reported.offlinePendingCards) || 0,
    lastAutoPushText: String(reported.lastAutoPushText || ''),
    nextAutoPushText: String(reported.nextAutoPushText || ''),
    hasSavedHikAuth: Boolean(reported.hasSavedHikAuth),
    savedHikUser: String(reported.savedHikUser || 'admin'),
    fkTerminalsTotal: Number(reported.fkTerminalsTotal) || scanProj.scanTotal,
    fkTerminalsConnected: Number(reported.fkTerminalsConnected) || scanProj.scanOk,
    fkTerminals: Array.isArray(reported.fkTerminals) ? reported.fkTerminals.slice(0, 64) : [],
    lastPushSummary: String(reported.lastPushSummary || ''),
    cachedDeviceUsers: reported.cachedDeviceUsers || null,
    pendingConfigSync,
    desiredRevision: dev.desiredRevision || 0,
    appliedRevision: dev.appliedRevision || 0,
    queuedCmdCount,
    hasScreenshot: Boolean((shot && shot.jpegBuffer) || dev.lastScreenshot),
    screenshotCapturedAtMs: shotAtMs,
    lastScreenshot: shotAtMs ? { atMs: shotAtMs } : null,
    config: {
      username: desired.username !== undefined ? desired.username : (reported.username || ''),
      hasPassword: Boolean(desired.password || reported.hasPassword),
      appMode: desired.appMode || reported.mode || 'PALUZZ',
      targetUrl: desired.targetUrl || reported.targetUrl || (isPaluzz ? 'https://paluzz.com' : 'https://dontrahs.com'),
      autoRouteAfterLogin: desired.autoRouteAfterLogin !== undefined
        ? desired.autoRouteAfterLogin
        : (reported.autoRouteAfterLogin || ''),
      deviceName: displayTitle,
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

function isDeviceVisibleToUser(sanitizedDev, user, includePending = true) {
  if (!sanitizedDev) return false;
  const scope = (user && Array.isArray(user.provinceIds)) ? user.provinceIds : [];
  if (sanitizedDev.status === 'pending') {
    return Boolean(includePending && scope.length === 0);
  }
  return scope.length === 0 || (sanitizedDev.provinceId && scope.includes(sanitizedDev.provinceId));
}

function getVisibleSanitizedDevices(user, includePending = true) {
  const mc = computeActiveMacCounts();
  return Object.values(db.devices)
    .filter((d) => d && !d.archived)
    .map((d) => sanitizeDeviceForAdmin(d, mc))
    .filter((v) => isDeviceVisibleToUser(v, user, includePending));
}

function computeUnitsTreeForUser(user) {
  const scope = (user && Array.isArray(user.provinceIds)) ? user.provinceIds : [];
  const provinces = db.provinces.filter((p) => !scope.length || scope.includes(p.id));
  const pIds = new Set(provinces.map((p) => p.id));
  const wards = db.wards.filter((w) => pIds.has(w.provinceId));
  const wIds = new Set(wards.map((w) => w.id));
  const schools = db.schools.filter((s) => wIds.has(s.wardId));
  const sIds = new Set(schools.map((s) => s.id));
  const branches = db.branches.filter((b) => sIds.has(b.schoolId));
  const devs = getVisibleSanitizedDevices(user, false);

  const zero = () => ({ branches: 0, schools: 0, boxTotal: 0, boxOn: 0, scanTotal: 0, scanOk: 0, ok: 0, warn: 0, down: 0, maint: 0, empty: 0 });
  const rank = { ok: 0, maint: 1, warn: 2, down: 3 };
  const bStats = {};
  for (const b of branches) {
    const ds = devs.filter((d) => d.branchId === b.id);
    const s = zero();
    s.branches = 1;
    s.boxTotal = ds.length;
    s.boxOn = ds.filter((d) => d.online).length;
    s.scanTotal = ds.reduce((a, d) => a + d.scanTotal, 0);
    s.scanOk = ds.reduce((a, d) => a + d.scanOk, 0);
    const st = ds.length ? ds.reduce((a, d) => ((rank[d.status] || 0) > (rank[a] || 0) ? d.status : a), 'ok') : 'empty';
    s[st] = (s[st] || 0) + 1;
    s.status = st;
    bStats[b.id] = s;
  }
  const sumStats = (list) => {
    const s = zero();
    for (const x of list) {
      const t = x.stats || zero();
      for (const k of Object.keys(s)) s[k] += t[k] || 0;
    }
    s.status = s.down ? 'down' : s.warn ? 'warn' : s.maint ? 'maint' : s.ok ? 'ok' : 'empty';
    return s;
  };
  const B = branches.map((b) => ({ ...b, stats: bStats[b.id] || zero() }));
  const S = schools.map((s) => {
    const st = sumStats(B.filter((b) => b.schoolId === s.id));
    st.schools = 1;
    return { ...s, stats: st };
  });
  const W = wards.map((w) => ({ ...w, stats: sumStats(S.filter((s) => s.wardId === w.id)) }));
  const P = provinces.map((p) => ({ ...p, stats: sumStats(W.filter((w) => w.provinceId === p.id)) }));
  const total = sumStats(P);
  return { provinces: P, wards: W, schools: S, branches: B, total };
}

function computeActiveAlertsForUser(user) {
  const out = [];
  const now = Date.now();
  for (const d of getVisibleSanitizedDevices(user, true)) {
    const where = d.branchId ? `${d.schoolName} › ${d.branchName}` : (d.schoolGroup || 'Chưa gán phân hiệu');
    if (d.status === 'down' || (!d.branchId && !d.online && d.lastSeenMs > 0 && !d.maintenance)) {
      out.push({
        id: 'offline:' + d.key,
        code: 'ERR_BOX_OFFLINE',
        source: 'BOX_OFFLINE',
        level: 'critical',
        title: `${d.name || d.mac} mất tín hiệu`,
        where,
        deviceKey: d.key,
        deviceId: d.deviceId,
        branchId: d.branchId,
        sinceMs: d.lastSeenMs || d.firstSeenMs || now,
        provinceId: d.provinceId || '',
        provinceName: d.provinceName || ''
      });
    }
    for (const s of d.scanners) {
      if (d.online && s.online === false) {
        out.push({
          id: `scanner:${d.key}:${s.ip}`,
          code: 'ERR_SCANNER_OFFLINE',
          source: 'SCANNER_HW',
          level: 'warning',
          title: `Máy quét ${s.name || s.ip} không phản hồi`,
          where,
          deviceKey: d.key,
          deviceId: d.deviceId,
          branchId: d.branchId,
          sinceMs: d.lastSeenMs || now,
          provinceId: d.provinceId || '',
          provinceName: d.provinceName || ''
        });
      }
    }
    if (d.online && !d.maintenance && isPaluzzCategory(d.deviceCategory) && !d.attendanceRunning && d.loginState !== 'LOGGED_OUT') {
      out.push({
        id: 'stopped:' + d.key,
        code: 'ERR_PALUZZ_STOPPED',
        source: 'SCANNER_HW',
        level: 'warning',
        title: `${d.name || d.mac} đang tạm dừng chế độ trực chấm công 24/7`,
        where,
        deviceKey: d.key,
        deviceId: d.deviceId,
        branchId: d.branchId,
        sinceMs: d.lastSeenMs || now,
        provinceId: d.provinceId || '',
        provinceName: d.provinceName || ''
      });
    }
    if (d.duplicateMac) {
      out.push({
        id: 'dupmac:' + d.key,
        code: 'ERR_DUP_MAC',
        source: 'SYNC_QUEUE',
        level: 'warning',
        title: `Trùng địa chỉ MAC ${d.mac}`,
        where,
        deviceKey: d.key,
        deviceId: d.deviceId,
        branchId: d.branchId,
        sinceMs: d.firstSeenMs || now,
        provinceId: d.provinceId || '',
        provinceName: d.provinceName || ''
      });
    }
    const pendCount = isPaluzzCategory(d.deviceCategory) ? (d.pendingCheckInCount || 0) : (d.offlinePendingCards || 0);
    const pendLimit = Math.max(5, Number((db.settings && db.settings.alerts && db.settings.alerts.pendingCardsThreshold) || 30));
    if (pendCount >= pendLimit) {
      out.push({
        id: 'pendingcards:' + d.key,
        code: 'ERR_PENDING_CARDS',
        source: 'SYNC_QUEUE',
        level: 'warning',
        title: `${d.name || d.mac} đang tồn ${pendCount} lượt chờ đồng bộ bù`,
        where,
        deviceKey: d.key,
        deviceId: d.deviceId,
        branchId: d.branchId,
        sinceMs: d.lastSeenMs || now,
        provinceId: d.provinceId || '',
        provinceName: d.provinceName || ''
      });
    }
    if (String(d.updateStatus || '').toUpperCase() === 'ERROR') {
      out.push({
        id: 'otaerr:' + d.key,
        code: 'ERR_BOX_OTA_FAIL',
        source: 'SYNC_QUEUE',
        level: 'warning',
        title: `Lỗi cập nhật APK trên ${d.name || d.mac}`,
        where,
        deviceKey: d.key,
        deviceId: d.deviceId,
        branchId: d.branchId,
        sinceMs: d.lastSeenMs || now,
        provinceId: d.provinceId || '',
        provinceName: d.provinceName || ''
      });
    }
    if (d.status === 'pending' && (now - (d.firstSeenMs || now)) > 24 * 3600 * 1000) {
      out.push({
        id: 'pending:' + d.key,
        code: 'ERR_UNASSIGNED_24H',
        source: 'SYNC_QUEUE',
        level: 'info',
        title: `Box ${d.name || d.mac} chờ gán phân hiệu quá 24 giờ`,
        where: 'Chưa gán phân hiệu',
        deviceKey: d.key,
        deviceId: d.deviceId,
        branchId: null,
        sinceMs: d.firstSeenMs || now,
        provinceId: '',
        provinceName: ''
      });
    }
  }
  if (!user || !(user.provinceIds || []).length) {
    const liveIds = new Set(out.map((a) => a.id));
    const managedPrefixes = ['offline:', 'scanner:', 'stopped:', 'dupmac:', 'pendingcards:', 'otaerr:', 'pending:'];
    for (const ackId of Object.keys(db.acks || {})) {
      if (managedPrefixes.some((p) => ackId.startsWith(p)) && !liveIds.has(ackId)) {
        delete db.acks[ackId];
      }
    }
  }
  const order = { critical: 0, warning: 1, info: 2 };
  return out
    .map((a) => ({ ...a, ack: (db.acks && db.acks[a.id]) || null }))
    .sort((a, b) => (order[a.level] - order[b.level]) || ((b.sinceMs || 0) - (a.sinceMs || 0)));
}

const DIAG_SOURCE_LABELS = {
  SERVER: 'Máy chủ Server',
  BOX_OFFLINE: 'Mất tín hiệu TV Box',
  SCANNER_HW: 'Máy quét & Phần cứng',
  SYNC_QUEUE: 'Đồng bộ & Cấu hình',
  COMMAND_FAIL: 'Lệnh từ xa lỗi',
  DEVICE_LOG: 'Nhật ký lỗi (Log)'
};

function isErrorLikeDeviceLogEntry(entry) {
  if (!entry) return false;
  if (entry.ok === false || entry.isError === true) return true;
  const lv = String(entry.level || '').toUpperCase();
  if (lv === 'ERROR' || lv === 'WARN' || lv === 'WARNING' || lv === 'CRITICAL') return true;
  const msg = String(entry.message || entry.text || '').trim();
  if (!msg) return false;
  if (/\b(0\s+lỗi|không\s+có\s+lỗi|no\s+error)\b/i.test(msg)) return false;
  return /(lỗi|error|exception|failed|thất bại|timeout|quá thời gian|mất kết nối|mất phản hồi|không phản hồi|không thể|từ chối|unauthorized|crash)/i.test(msg);
}

function collectUnifiedSystemDiagnostics(user, queryParams = {}) {
  const now = Date.now();
  const isGlobalScope = !user || !Array.isArray(user.provinceIds) || user.provinceIds.length === 0;
  const isAdmin = canUserRole(user, 'admin');
  const visibleDevs = getVisibleSanitizedDevices(user, true);
  const devByIdOrKey = new Map();
  for (const d of visibleDevs) {
    if (d.key) devByIdOrKey.set(d.key, d);
    if (d.deviceId) devByIdOrKey.set(d.deviceId, d);
  }

  const items = [];
  const pushDiag = (entry) => {
    const id = String(entry.id);
    items.push({
      id,
      code: String(entry.code || 'ERR_UNKNOWN'),
      source: entry.source || 'SERVER',
      sourceLabel: DIAG_SOURCE_LABELS[entry.source] || 'Hệ thống',
      level: ['critical', 'warning', 'info'].includes(entry.level) ? entry.level : 'warning',
      title: String(entry.title || ''),
      detail: String(entry.detail || ''),
      causeHint: String(entry.causeHint || ''),
      fixHint: String(entry.fixHint || ''),
      quickFix: entry.quickFix || null,
      deviceKey: entry.deviceKey || '',
      deviceId: entry.deviceId || '',
      deviceName: entry.deviceName || '',
      deviceCategory: entry.deviceCategory || 'SERVER',
      mac: entry.mac || '',
      lanIp: entry.lanIp || '',
      where: entry.where || 'Máy chủ CMIS',
      provinceId: entry.provinceId || '',
      provinceName: entry.provinceName || '',
      branchId: entry.branchId || null,
      sinceMs: Number(entry.sinceMs) || now,
      occurrences: Number(entry.occurrences) || 1,
      ack: (db.acks && db.acks[id]) || null
    });
  };

  // 1. CHẨN ĐOÁN NỘI BỘ MÁY CHỦ SERVER (SERVER)
  if (isGlobalScope) {
    if (serverOtaState && serverOtaState.status === 'ERROR') {
      pushDiag({
        id: 'srvlive:ota_error',
        code: 'ERR_SERVER_OTA',
        source: 'SERVER',
        level: 'warning',
        title: 'Máy chủ chưa kiểm tra / tải được bản cập nhật OTA từ GitHub',
        detail: serverOtaState.message || 'Lỗi kết nối kho GitHub nhánh server.',
        causeHint: 'Đường truyền Internet từ máy chủ tới raw.githubusercontent.com bị chập chờn hoặc sai tên nhánh/repo.',
        fixHint: 'Kiểm tra kết nối mạng máy chủ hoặc bấm Kiểm tra lại OTA ngay bên cạnh.',
        quickFix: isAdmin ? { type: 'retry_ota', label: 'Kiểm tra lại OTA' } : null,
        deviceName: 'Máy chủ CMIS',
        deviceCategory: 'SERVER',
        where: `Máy chủ CMIS (${db.settings.primaryDomain || PRIMARY_DOMAIN})`,
        sinceMs: serverOtaState.lastCheckedAtMs || now
      });
    }

    if (db.settings && db.settings.autoStartTunnel && !tunnelState.running && !tunnelState.installing) {
      pushDiag({
        id: 'srvlive:tunnel_down',
        code: 'ERR_TUNNEL_DOWN',
        source: 'SERVER',
        level: 'critical',
        title: 'Đường hầm Cloudflare Tunnel đang bị ngắt kết nối',
        detail: tunnelState.lastMessage || 'Chế độ tự động mở Tunnel đang bật nhưng tiến trình cloudflared không chạy.',
        causeHint: 'Mất mạng Internet trên máy chủ, Token Cloudflare Tunnel không hợp lệ hoặc chưa tải được công cụ cloudflared.',
        fixHint: 'Bấm Khởi động lại Tunnel hoặc kiểm tra Token trong mục Tên miền & Cài đặt.',
        quickFix: isAdmin ? { type: 'restart_tunnel', label: 'Bật lại Tunnel' } : null,
        deviceName: 'Cloudflare Tunnel',
        deviceCategory: 'SERVER',
        where: `Máy chủ CMIS (${db.settings.primaryDomain || PRIMARY_DOMAIN})`,
        sinceMs: now
      });
    }

    const memRssMb = Math.round((process.memoryUsage().rss / (1024 * 1024)) * 10) / 10;
    if (memRssMb > 700) {
      pushDiag({
        id: 'srvlive:high_ram',
        code: 'ERR_SERVER_HIGH_RAM',
        source: 'SERVER',
        level: 'warning',
        title: `Bộ nhớ RAM tiến trình Server đang cao (${memRssMb} MB)`,
        detail: `RSS: ${memRssMb} MB • Cache ảnh màn hình: ${screenshotCache.size} thiết bị • Kết nối WS: ${deviceSockets.size} Box.`,
        causeHint: 'Đang mở đồng thời rất nhiều luồng xem ảnh trực tiếp (TV Wall) trong thời gian dài.',
        fixHint: 'Hệ thống sẽ tự giải phóng cache ảnh sau 15 phút không xem, hoặc đóng bớt tab TV Wall khi không giám sát.',
        deviceName: 'Máy chủ CMIS',
        deviceCategory: 'SERVER',
        where: os.hostname(),
        sinceMs: now
      });
    }

    if (isAdmin && (db.admin.mustChangeDefaultPassword || (user && user.mustChangePassword))) {
      pushDiag({
        id: 'srvlive:default_password',
        code: 'WARN_DEFAULT_PASSWORD',
        source: 'SERVER',
        level: 'info',
        title: 'Tài khoản quản trị vẫn đang dùng mật khẩu mặc định ban đầu',
        detail: `Tài khoản "${(user && user.username) || db.admin.username}" chưa đổi mật khẩu khởi tạo.`,
        causeHint: 'Máy chủ vừa cài đặt mới hoặc chưa cập nhật mật khẩu riêng.',
        fixHint: 'Đổi sang mật khẩu mạnh (>= 8 ký tự) trước khi mở truy cập công khai qua tên miền Internet.',
        quickFix: { type: 'change_pass', label: 'Đổi mật khẩu ngay' },
        deviceName: 'Bảo mật Tài khoản',
        deviceCategory: 'SERVER',
        where: `Máy chủ CMIS (${db.settings.primaryDomain || PRIMARY_DOMAIN})`,
        sinceMs: db.createdAtMs || now
      });
    }

    for (const se of (Array.isArray(db.serverErrors) ? db.serverErrors : [])) {
      if (!se || !se.id) continue;
      pushDiag({
        id: se.id,
        code: se.code || 'ERR_SERVER_RUNTIME',
        source: 'SERVER',
        level: se.level || 'critical',
        title: se.title + ((se.occurrences || 1) > 1 ? ` (lặp ${se.occurrences} lần)` : ''),
        detail: `[${se.component || 'Server'}] ${se.detail || ''}`,
        causeHint: se.causeHint || 'Phát sinh ngoại lệ nội bộ trong quá trình xử lý tác vụ trên máy chủ.',
        fixHint: se.fixHint || 'Kiểm tra chi tiết thông báo kỹ thuật bên trên; nếu đã khắc phục xong hãy bấm Xác nhận.',
        deviceName: se.component || 'Máy chủ CMIS',
        deviceCategory: 'SERVER',
        where: `Máy chủ CMIS (${db.settings.primaryDomain || PRIMARY_DOMAIN})`,
        sinceMs: se.sinceMs || now,
        occurrences: se.occurrences || 1
      });
    }
  }

  // 2. CHẨN ĐOÁN TỪNG TV BOX & PHẦN CỨNG MÁY QUÉT (BOX_OFFLINE, SCANNER_HW, SYNC_QUEUE, DEVICE_LOG)
  const pendLimit = Math.max(5, Number((db.settings && db.settings.alerts && db.settings.alerts.pendingCardsThreshold) || 30));
  for (const d of visibleDevs) {
    const isPz = isPaluzzCategory(d.deviceCategory);
    const boxTitle = d.name || d.deviceName || d.mac;
    const where = d.branchId ? `${d.schoolName} › ${d.branchName}` : (d.schoolGroup || 'Chưa gán phân hiệu');
    const baseMeta = {
      deviceKey: d.key,
      deviceId: d.deviceId,
      deviceName: boxTitle,
      deviceCategory: d.deviceCategory,
      mac: d.mac,
      lanIp: d.lanIp,
      where,
      provinceId: d.provinceId || '',
      provinceName: d.provinceName || '',
      branchId: d.branchId
    };

    // 2A. Box mất tín hiệu
    if (d.status === 'down' || (!d.branchId && !d.online && d.lastSeenMs > 0 && !d.maintenance)) {
      const offMins = d.lastSeenMs ? Math.max(1, Math.round((now - d.lastSeenMs) / 60000)) : 0;
      pushDiag({
        ...baseMeta,
        id: 'offline:' + d.key,
        code: 'ERR_BOX_OFFLINE',
        source: 'BOX_OFFLINE',
        level: 'critical',
        title: `${boxTitle} mất tín hiệu kết nối (${offMins > 0 ? offMins + ' phút' : 'ngoại tuyến'})`,
        detail: `Loại: ${isPz ? 'Paluzz Chấm Công' : 'CardReader Quẹt Thẻ'} • IP LAN cuối: ${d.lanIp || '—'} • WAN: ${d.publicIp || '—'} • MAC: ${d.mac}`,
        causeHint: 'TV Box tại điểm trường bị rút nguồn/mất điện, tuột dây mạng LAN/Wi-Fi, hoặc đường truyền Internet của trường đang gián đoạn.',
        fixHint: 'Kiểm tra nguồn điện & dây LAN tại cổng trường. Bạn vẫn có thể mở Box để lưu sẵn Cấu hình chờ — Box sẽ tự áp dụng ngay khi có điện lại.',
        quickFix: { type: 'open_box', label: 'Mở Box / Đặt cấu hình chờ' },
        sinceMs: d.lastSeenMs || d.firstSeenMs || now
      });
    }

    // 2B. Máy quét Hikvision / FKAttend mất phản hồi trên LAN
    for (const s of (d.scanners || [])) {
      if (d.online && s.online === false) {
        pushDiag({
          ...baseMeta,
          id: `scanner:${d.key}:${s.ip}`,
          code: 'ERR_SCANNER_OFFLINE',
          source: 'SCANNER_HW',
          level: 'warning',
          title: `Máy quét "${s.name || s.ip}" (${s.model || 'LAN'}) không phản hồi`,
          detail: `TV Box "${boxTitle}" đang trực tuyến (${d.lanIp || 'LAN'}) nhưng không kết nối được tới máy quét tại địa chỉ ${s.ip}.`,
          causeHint: 'Máy chấm công khuôn mặt/vân tay bị mất nguồn, lỏng dây mạng nối vào Switch trường, hoặc bị modem cấp đổi IP LAN khác.',
          fixHint: 'Bấm "Quét & Nối lại LAN" để TV Box tự dò lại IP mới và khôi phục kết nối tới máy chấm công.',
          quickFix: isPz
            ? { type: 'cmis_cmd', action: 'scan_lan', label: 'Quét & Nối lại LAN' }
            : { type: 'open_box', label: 'Kiểm tra Box' },
          sinceMs: d.lastSeenMs || now
        });
      }
    }

    // 2C. Box Paluzz đang bị tạm dừng trực quét 24/7
    if (d.online && !d.maintenance && isPz && !d.attendanceRunning) {
      if (d.loginState === 'LOGGED_OUT') {
        pushDiag({
          ...baseMeta,
          id: 'loginerr:' + d.key,
          code: 'ERR_BOX_LOGGED_OUT',
          source: 'SCANNER_HW',
          level: 'warning',
          title: `${boxTitle} chưa đăng nhập tài khoản đơn vị chấm công`,
          detail: `Chế độ: ${d.modeLabel || d.mode || 'PALUZZ'} • IP LAN: ${d.lanIp || '—'}`,
          causeHint: 'Box mới cài đặt hoặc vừa đăng xuất tài khoản trường/cơ quan nên chưa thể đẩy dữ liệu chấm công lên hệ thống.',
          fixHint: 'Mở điều khiển chi tiết Box để nhập tài khoản đơn vị và bấm Lưu & Bắt đầu trực 24/7.',
          quickFix: { type: 'open_box', label: 'Cấu hình đăng nhập' },
          sinceMs: d.lastSeenMs || now
        });
      } else {
        pushDiag({
          ...baseMeta,
          id: 'stopped:' + d.key,
          code: 'ERR_PALUZZ_STOPPED',
          source: 'SCANNER_HW',
          level: 'warning',
          title: `${boxTitle} đang tạm dừng chế độ trực chấm công 24/7`,
          detail: `Máy chấm LAN: ${d.fkTerminalsConnected || 0}/${d.fkTerminalsTotal || 0} máy • Hôm nay: ${d.totalCheckInsToday || 0} lượt.`,
          causeHint: 'Ai đó vừa bấm Tạm dừng trực trên màn hình TV / Localhost hoặc chưa kích hoạt trực sau khi cấu hình.',
          fixHint: 'Bấm "Bật trực 24/7 ngay" để TV Box thu nhận lại sự kiện khuôn mặt & vân tay tức thì.',
          quickFix: { type: 'cmis_cmd', action: 'start_attendance', label: 'Bật trực 24/7 ngay' },
          sinceMs: d.lastSeenMs || now
        });
      }
    }

    // 2D. Box CardReader đang mở màn hình quẹt thẻ nhưng 0 nhận đầu đọc thẻ USB
    if (d.online && !d.maintenance && !isPz && d.agentProtocol !== 'CMIS_HEARTBEAT') {
      if ((Number(d.usbScannersCount) || 0) === 0 && d.currentScreen === 'WEBVIEW') {
        pushDiag({
          ...baseMeta,
          id: 'usberr:' + d.key,
          code: 'ERR_USB_READER_NONE',
          source: 'SCANNER_HW',
          level: 'warning',
          title: `${boxTitle} không nhận thấy đầu đọc thẻ USB nào (0 đầu đọc)`,
          detail: `Đang mở trang: ${d.currentUrl || 'WebView'} • Đầu đọc USB: 0 • IP LAN: ${d.lanIp || '—'}`,
          causeHint: 'Đầu đọc thẻ RFID bị tuột cáp USB khỏi cổng Android TV Box, lỏng hub chia USB hoặc dây nối dài USB bị suy hao nguồn.',
          fixHint: 'Cắm chặt lại đầu đọc thẻ vào cổng USB chính trên thân TV Box (tránh dây nối dài kém chất lượng).',
          quickFix: { type: 'open_box', label: 'Xem màn hình TV' },
          sinceMs: d.lastSeenMs || now
        });
      }
      if (d.loginState === 'LOGGED_OUT' && !(d.config && d.config.username)) {
        pushDiag({
          ...baseMeta,
          id: 'loginerr:' + d.key,
          code: 'ERR_BOX_NO_ACCOUNT',
          source: 'SCANNER_HW',
          level: 'info',
          title: `${boxTitle} chưa cài đặt tài khoản trường học tự động đăng nhập`,
          detail: `Hệ thống: ${(d.config && d.config.targetUrl) || 'https://dontrahs.com'} • Chưa lưu username.`,
          causeHint: 'TV Box chưa được gán tài khoản đăng nhập Web đón trả / điểm danh.',
          fixHint: 'Mở điều khiển Box để điền tài khoản & mật khẩu trường từ xa.',
          quickFix: { type: 'open_box', label: 'Gán tài khoản trường' },
          sinceMs: d.lastSeenMs || now
        });
      }
    }

    // 2E. Tồn đọng thẻ Offline / lượt chấm công chờ bù, Trùng MAC, Lỗi OTA APK, Chờ gán > 24h
    const pendCount = isPz ? (d.pendingCheckInCount || 0) : (d.offlinePendingCards || 0);
    if (pendCount > 0) {
      const isHigh = pendCount >= pendLimit;
      pushDiag({
        ...baseMeta,
        id: isHigh ? ('pendingcards:' + d.key) : ('pendingcards_low:' + d.key),
        code: 'ERR_PENDING_CARDS',
        source: 'SYNC_QUEUE',
        level: isHigh ? 'warning' : 'info',
        title: `${boxTitle} đang lưu tạm ${pendCount} lượt chờ đồng bộ bù lên Web`,
        detail: `Ngưỡng cảnh báo: ${pendLimit} lượt • Trạng thái Box: ${d.online ? 'Đang trực tuyến' : 'Đang mất mạng'}.`,
        causeHint: 'Mạng Internet tại trường vừa chập chờn lúc học sinh/nhân sự quẹt thẻ nên Box tự động lưu tạm vào bộ nhớ chống mất dữ liệu.',
        fixHint: d.online
          ? 'Bấm "Đẩy bù dữ liệu ngay" để đồng bộ toàn bộ lượt lưu tạm lên hệ thống Web.'
          : 'Ngay khi trường có Internet trở lại, TV Box sẽ tự động đẩy bù toàn bộ dữ liệu này.',
        quickFix: d.online
          ? (isPz
              ? { type: 'cmis_cmd', action: 'start_attendance', label: 'Đồng bộ bù ngay' }
              : { type: 'box_cmd', commandType: 'action', payload: { action: 'sync_offline_now', payload: {} }, label: 'Đẩy bù thẻ ngay' })
          : { type: 'open_box', label: 'Kiểm tra Box' },
        sinceMs: d.lastSeenMs || now
      });
    }

    if (d.duplicateMac) {
      pushDiag({
        ...baseMeta,
        id: 'dupmac:' + d.key,
        code: 'ERR_DUP_MAC',
        source: 'SYNC_QUEUE',
        level: 'warning',
        title: `Xung đột trùng địa chỉ MAC ${d.mac} trên thiết bị ${boxTitle}`,
        detail: `Có từ 2 bản ghi thiết bị đang cùng báo địa chỉ MAC ${d.mac} (IP hiện tại: ${d.lanIp || '—'}).`,
        causeHint: 'Thay thế/cài lại ứng dụng trên cùng phần cứng TV Box hoặc bản ROM TV Box giá rẻ dùng chung MAC xuất xưởng.',
        fixHint: 'Mở mục Gán Box cho phân hiệu và bấm "Thay thế Box cũ" để hợp nhất lịch sử và lưu trữ bản ghi cũ.',
        quickFix: { type: 'open_assign', label: 'Xử lý trùng MAC' },
        sinceMs: d.firstSeenMs || now
      });
    }

    if (String(d.updateStatus || '').toUpperCase() === 'ERROR') {
      pushDiag({
        ...baseMeta,
        id: 'otaerr:' + d.key,
        code: 'ERR_BOX_OTA_FAIL',
        source: 'SYNC_QUEUE',
        level: 'warning',
        title: `Cập nhật APK từ xa thất bại trên ${boxTitle}`,
        detail: d.updateMessage || `Trạng thái OTA: ${d.updateStatus} • Phiên bản hiện tại: v${d.versionName}`,
        causeHint: 'Mạng trường bị rớt giữa chừng khi đang tải tệp APK từ GitHub hoặc bộ nhớ trong của TV Box bị đầy.',
        fixHint: 'Bấm "Thử kiểm tra OTA lại" hoặc mở màn hình TV Box để kiểm tra dung lượng trống.',
        quickFix: { type: 'cmis_cmd', action: 'check_update', label: 'Thử kiểm tra OTA lại' },
        sinceMs: d.lastSeenMs || now
      });
    }

    if (d.status === 'pending' && (now - (d.firstSeenMs || now)) > 24 * 3600 * 1000) {
      pushDiag({
        ...baseMeta,
        id: 'pending:' + d.key,
        code: 'ERR_UNASSIGNED_24H',
        source: 'SYNC_QUEUE',
        level: 'info',
        title: `TV Box mới "${boxTitle}" chờ gán vào Phân hiệu quá 24 giờ`,
        detail: `MAC: ${d.mac} • Mã 6 số: ${d.pairingCode || '—'} • IP LAN: ${d.lanIp || '—'}`,
        causeHint: 'Thiết bị đã cắm mạng báo về Server nhưng chưa được phân vào Tỉnh › Phường/Xã › Trường › Phân hiệu.',
        fixHint: 'Gán Box vào Phân hiệu để theo dõi trên Sơ đồ kết nối 4 cấp và Bản đồ số.',
        quickFix: { type: 'open_assign', label: 'Gán phân hiệu ngay' },
        sinceMs: d.firstSeenMs || now
      });
    }

    // 2F. Trích xuất thông minh các dòng Log báo lỗi trực tiếp từ bên trong TV Box
    if (Array.isArray(d.logs) && d.logs.length > 0) {
      let boxLogErrCount = 0;
      for (const lg of d.logs) {
        if (boxLogErrCount >= 4) break;
        if (!isErrorLikeDeviceLogEntry(lg)) continue;
        boxLogErrCount++;
        const msgStr = String(lg.message || lg.text || '').trim();
        const timeStr = String(lg.time || '').trim();
        const logHash = crypto.createHash('sha1').update(`${d.key}|${timeStr}|${msgStr}`).digest('hex').slice(0, 12);
        const isCritLog = /(crash|fatal|renderprocessgone|exception|không thể đăng nhập|sai mật khẩu)/i.test(msgStr);
        pushDiag({
          ...baseMeta,
          id: `logerr:${d.key}:${logHash}`,
          code: 'ERR_DEVICE_LOG',
          source: 'DEVICE_LOG',
          level: isCritLog ? 'warning' : 'info',
          title: `Log lỗi từ ${boxTitle}: ${msgStr.slice(0, 110)}${msgStr.length > 110 ? '…' : ''}`,
          detail: `[${timeStr || 'Gần đây'}] ${msgStr}`,
          causeHint: 'Ứng dụng trên TV Box vừa ghi nhận sự cố thực tế trong quá trình vận hành tại trường.',
          fixHint: 'Mở điều khiển chi tiết Box để xem đầy đủ luồng nhật ký và hình ảnh màn hình TV trực tiếp.',
          quickFix: { type: 'open_box', label: 'Mở nhật ký & Màn hình Box' },
          sinceMs: Number(lg.timestampMs) || d.lastSeenMs || now
        });
      }
    }
  }

  // 3. LỖI THỰC THI LỆNH ĐIỀU KHIỂN TỪ XA (COMMAND_FAIL — trong 48 giờ qua)
  const cmdCutoff = now - 48 * 3600 * 1000;
  const recentFailedCmds = (Array.isArray(db.commands) ? db.commands : [])
    .filter((c) => c && (c.status === 'failed' || c.status === 'expired') && (c.createdMs || 0) >= cmdCutoff)
    .slice(-60)
    .reverse();
  for (const c of recentFailedCmds) {
    const d = devByIdOrKey.get(c.deviceKey);
    if (!d) continue;
    const isFailed = c.status === 'failed';
    pushDiag({
      id: `cmderr:${c.id}`,
      code: isFailed ? 'ERR_CMD_FAILED' : 'ERR_CMD_EXPIRED',
      source: 'COMMAND_FAIL',
      level: isFailed ? 'warning' : 'info',
      title: `Lệnh "${c.label || c.action}" tới ${d.name || d.deviceName} bị ${isFailed ? 'thất bại' : 'quá hạn chờ'}`,
      detail: `${c.message ? ('Phản hồi: ' + c.message + ' • ') : ''}Người gửi: ${c.requestedByName || c.requestedBy || 'admin'}`,
      causeHint: isFailed
        ? 'Thiết bị đang ngoại tuyến tại thời điểm yêu cầu tức thì (như chụp ảnh màn hình / ping) hoặc từ chối thao tác.'
        : 'Lệnh nằm trong hàng đợi quá 30 phút mà TV Box vẫn chưa có mạng trở lại để nhận.',
      fixHint: d.online ? 'TV Box hiện đã trực tuyến — bấm "Gửi thử lại lệnh" để thực thi ngay.' : 'Đợi TV Box trực tuyến trở lại rồi gửi lại lệnh.',
      quickFix: (d.online && CMIS_REMOTE_ACTIONS[c.action])
        ? { type: 'cmis_cmd', action: c.action, label: 'Gửi thử lại lệnh' }
        : { type: 'open_box', label: 'Mở Box kiểm tra' },
      deviceKey: d.key,
      deviceId: d.deviceId,
      deviceName: d.name || d.deviceName,
      deviceCategory: d.deviceCategory,
      mac: d.mac,
      lanIp: d.lanIp,
      where: d.branchId ? `${d.schoolName} › ${d.branchName}` : (d.schoolGroup || 'Chưa gán phân hiệu'),
      provinceId: d.provinceId || '',
      provinceName: d.provinceName || '',
      branchId: d.branchId,
      sinceMs: c.updatedMs || c.createdMs || now
    });
  }

  // 4. SỰ KIỆN LỖI / CẢNH BÁO GHI NHẬN TRONG NHẬT KÝ HỆ THỐNG (db.fleetEvents)
  for (const ev of (Array.isArray(db.fleetEvents) ? db.fleetEvents : [])) {
    if (!ev || (ev.level !== 'ERROR' && ev.level !== 'WARN')) continue;
    const linkedDev = ev.deviceId ? devByIdOrKey.get(ev.deviceId) : null;
    if (ev.deviceId && !linkedDev && !isGlobalScope) continue;
    // Tránh nhân đôi nếu đã có cảnh báo offline trực tiếp đang hiện cho đúng Box đó
    if (ev.title === 'Cảnh báo mất kết nối TV Box' && linkedDev && !linkedDev.online) continue;
    pushDiag({
      id: `flev:${ev.id}`,
      code: ev.level === 'ERROR' ? 'ERR_FLEET_EVENT' : 'WARN_FLEET_EVENT',
      source: linkedDev ? 'DEVICE_LOG' : 'SERVER',
      level: ev.level === 'ERROR' ? 'warning' : 'info',
      title: ev.title || 'Sự kiện cảnh báo hệ thống',
      detail: ev.detail || '',
      causeHint: linkedDev
        ? 'Sự kiện biến động kết nối hoặc xung đột mã định danh đã được hệ thống ghi lại.'
        : 'Sự kiện cảnh báo cấp hệ thống trên máy chủ trung tâm.',
      fixHint: linkedDev ? 'Kiểm tra thiết bị liên quan hoặc xác nhận đã xem nếu sự cố đã qua.' : 'Kiểm tra chi tiết nhật ký sự kiện máy chủ.',
      quickFix: linkedDev ? { type: 'open_box', label: 'Mở thiết bị' } : null,
      deviceKey: linkedDev ? linkedDev.key : '',
      deviceId: linkedDev ? linkedDev.deviceId : (ev.deviceId || ''),
      deviceName: linkedDev ? (linkedDev.name || linkedDev.deviceName) : 'Nhật ký Hệ thống',
      deviceCategory: linkedDev ? linkedDev.deviceCategory : 'SERVER',
      mac: linkedDev ? linkedDev.mac : '',
      lanIp: linkedDev ? linkedDev.lanIp : '',
      where: linkedDev
        ? (linkedDev.branchId ? `${linkedDev.schoolName} › ${linkedDev.branchName}` : (linkedDev.schoolGroup || 'Chưa gán'))
        : `Máy chủ CMIS (${db.settings.primaryDomain || PRIMARY_DOMAIN})`,
      provinceId: linkedDev ? (linkedDev.provinceId || '') : '',
      provinceName: linkedDev ? (linkedDev.provinceName || '') : '',
      branchId: linkedDev ? linkedDev.branchId : null,
      sinceMs: ev.timestampMs || now
    });
  }

  // Sắp xếp theo độ ưu tiên: Chưa ACK lên trước -> Nghiêm trọng -> Cảnh báo -> Thông tin -> Mới nhất
  const lvRank = { critical: 0, warning: 1, info: 2 };
  items.sort((a, b) => {
    const ackDiff = (a.ack ? 1 : 0) - (b.ack ? 1 : 0);
    if (ackDiff !== 0) return ackDiff;
    const rDiff = (lvRank[a.level] ?? 9) - (lvRank[b.level] ?? 9);
    if (rDiff !== 0) return rDiff;
    return (b.sinceMs || 0) - (a.sinceMs || 0);
  });

  const showAck = Boolean(queryParams.showAck === true || queryParams.showAck === '1' || queryParams.showAck === 'true');
  const baseVisible = items.filter((it) => showAck || !it.ack);

  // Thống kê tổng hợp theo từng nguồn & mức độ (trước khi áp bộ lọc source/level/q để các thẻ đếm luôn hiển thị chuẩn)
  const counts = {
    total: baseVisible.length,
    unackedTotal: items.filter((it) => !it.ack).length,
    ackedTotal: items.filter((it) => Boolean(it.ack)).length,
    byLevel: { critical: 0, warning: 0, info: 0 },
    bySource: {
      SERVER: 0,
      BOX_OFFLINE: 0,
      SCANNER_HW: 0,
      SYNC_QUEUE: 0,
      COMMAND_FAIL: 0,
      DEVICE_LOG: 0
    }
  };
  for (const it of baseVisible) {
    counts.byLevel[it.level] = (counts.byLevel[it.level] || 0) + 1;
    counts.bySource[it.source] = (counts.bySource[it.source] || 0) + 1;
  }

  // Áp bộ lọc đa chiều: source, level, provinceId, category, q
  const wantSource = String(queryParams.source || '').trim().toUpperCase();
  const wantLevel = String(queryParams.level || '').trim().toLowerCase();
  const wantProv = String(queryParams.provinceId || '').trim();
  const wantCat = String(queryParams.category || '').trim().toUpperCase();
  const rawQuery = String(queryParams.q || '').trim().toLowerCase();
  const qTokens = rawQuery ? rawQuery.split(/\s+/).filter(Boolean) : [];

  const filtered = baseVisible.filter((it) => {
    if (wantSource) {
      if (wantSource === 'SYNC_AND_CMD') {
        if (it.source !== 'SYNC_QUEUE' && it.source !== 'COMMAND_FAIL') return false;
      } else if (it.source !== wantSource) {
        return false;
      }
    }
    if (wantLevel && it.level !== wantLevel) return false;
    if (wantProv && it.provinceId !== wantProv) return false;
    if (wantCat && it.deviceCategory !== wantCat) return false;
    if (qTokens.length > 0) {
      const hay = [
        it.code,
        it.sourceLabel,
        it.title,
        it.detail,
        it.causeHint,
        it.fixHint,
        it.deviceName,
        it.mac,
        it.lanIp,
        it.where,
        it.provinceName
      ].join(' ').toLowerCase();
      for (const tok of qTokens) {
        const cleanTok = tok.replace(/[:\-\s]/g, '');
        if (!hay.includes(tok) && !(cleanTok.length >= 3 && hay.replace(/[:\-\s]/g, '').includes(cleanTok))) {
          return false;
        }
      }
    }
    return true;
  });

  return {
    checkedAtMs: now,
    counts,
    totalMatched: filtered.length,
    items: filtered
  };
}

function buildDiagnosticsCsvBuffer(diagItems) {
  const csvEsc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const lvVi = { critical: 'Nghiem trong', warning: 'Canh bao', info: 'Thong tin' };
  const lines = [
    '\uFEFFSTT,Muc_Do,Ma_Loi,Nguon_Loi,Tieu_De_Su_Co,Chi_Tiet_Ky_Thuat,Thiet_Bi,Phan_Loai,Don_Vi_Vi_Tri,Tinh_Thanh,IP_LAN,MAC,Thoi_Diem,Chan_Doan_Nguyen_Nhan,Huong_Xu_Ly,Trang_Thai_Xac_Nhan'
  ];
  (diagItems || []).forEach((it, idx) => {
    lines.push([
      idx + 1,
      csvEsc(lvVi[it.level] || it.level),
      csvEsc(it.code),
      csvEsc(it.sourceLabel),
      csvEsc(it.title),
      csvEsc(it.detail),
      csvEsc(it.deviceName),
      csvEsc(it.deviceCategory),
      csvEsc(it.where),
      csvEsc(it.provinceName),
      csvEsc(it.lanIp),
      csvEsc(it.mac),
      csvEsc(formatVnDateTime(it.sinceMs)),
      csvEsc(it.causeHint),
      csvEsc(it.fixHint),
      csvEsc(it.ack ? `Da xac nhan (${it.ack.by})` : 'Chua xu ly')
    ].join(','));
  });
  return Buffer.from(lines.join('\r\n') + '\r\n', 'utf8');
}

function formatCommandRecordForView(c) {
  const d = findDeviceByIdOrKey(c.deviceKey, true) || {};
  const ch = resolveDeviceBranchChain(d);
  return {
    id: c.id,
    deviceKey: c.deviceKey,
    deviceId: d.deviceId || c.deviceKey,
    deviceName: d.name || d.deviceName || d.mac || c.deviceKey,
    mac: d.mac || '',
    where: ch.branch && ch.school ? `${ch.school.name} › ${ch.branch.name}` : (resolveEffectiveGroup(d) || ''),
    action: c.action,
    label: c.label,
    status: c.status,
    message: c.message || '',
    requestedBy: c.requestedByName || c.requestedBy || 'admin',
    createdMs: c.createdMs || 0,
    updatedMs: c.updatedMs || 0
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
    const enrollMatches = Boolean(suppliedEnrollKey && isAgentOrEnrollmentKeyValid(suppliedEnrollKey));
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
    // Xác thực deviceToken (hoặc tự đồng bộ êm nếu khôi phục DB .bak cũ / cài mới Server khi bật tự tiếp nhận và thiết bị đang ngoại tuyến)
    if (dev.deviceToken && !dev.allowTokenRebind) {
      const enrollMatches = Boolean(suppliedEnrollKey && isAgentOrEnrollmentKeyValid(suppliedEnrollKey));
      const pairingMatchesAutoApprove =
        db.settings.autoApproveAllBoxes !== false &&
        Boolean(dev.pairingCode) &&
        normalizePairingCode(body.pairingCode) === dev.pairingCode &&
        suppliedToken.length >= 16;
      const offlineAutoApproveRebind =
        db.settings.autoApproveAllBoxes !== false &&
        suppliedToken.length >= 16 &&
        !wsConnectedFor(rawId) &&
        (now - (dev.lastSeenMs || 0) > 45000);
      if (!safeTimingEqual(suppliedToken, dev.deviceToken) && !enrollMatches && !pairingMatchesAutoApprove && !offlineAutoApproveRebind) {
        return {
          status: 401,
          json: { ok: false, error: 'INVALID_DEVICE_TOKEN', message: 'Sai khóa xác thực thiết bị (deviceToken).' }
        };
      }
      if ((enrollMatches || pairingMatchesAutoApprove || offlineAutoApproveRebind) && suppliedToken.length >= 16 && !safeTimingEqual(suppliedToken, dev.deviceToken)) {
        dev.deviceToken = suppliedToken;
        if (body.pairingCode) {
          dev.pairingCode = ensureUniquePairingCode(body.pairingCode, rawId);
        }
        appendFleetEvent(
          'INFO',
          'Tự động đồng bộ lại khóa xác thực TV Box',
          `Đã tự phục hồi kết nối cho "${dev.name || dev.deviceName || rawId}" sau khi đồng bộ dữ liệu máy chủ.`,
          rawId
        );
      }
    } else {
      dev.deviceToken = suppliedToken.length >= 16 ? suppliedToken : randomToken(24);
      dev.allowTokenRebind = false;
    }
    if (!Array.isArray(dev.pendingCommands)) {
      dev.pendingCommands = [];
    }
  }

  dev.key = dev.key || rawId;
  dev.archived = false;
  const candidateMac = String(body.mac || (body.status && body.status.mac) || '').trim().toUpperCase().replace(/-/g, ':');
  if (
    /^[0-9A-F]{2}(:[0-9A-F]{2}){5}$/.test(candidateMac) &&
    candidateMac !== '02:00:00:00:00:00' &&
    candidateMac !== '00:00:00:00:00:00' &&
    candidateMac !== 'FF:FF:FF:FF:FF:FF'
  ) {
    dev.mac = candidateMac;
  }
  const incomingHw = (body.hardware && typeof body.hardware === 'object')
    ? body.hardware
    : ((body.status && body.status.hardware && typeof body.status.hardware === 'object') ? body.status.hardware : null);
  if (incomingHw) {
    dev.hardware = {
      ...(dev.hardware || {}),
      manufacturer: String(incomingHw.manufacturer || (dev.hardware && dev.hardware.manufacturer) || '').trim().slice(0, 64),
      model: String(incomingHw.model || (dev.hardware && dev.hardware.model) || '').trim().slice(0, 64),
      androidVersion: String(incomingHw.androidVersion || (dev.hardware && dev.hardware.androidVersion) || '').trim().slice(0, 32),
      rooted: incomingHw.rooted !== undefined ? Boolean(incomingHw.rooted) : Boolean(dev.hardware && dev.hardware.rooted)
    };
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
      deviceModel: String(rep.deviceModel || body.deviceModel || ''),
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
      // Nếu thiết bị đã được gán Phân hiệu 4 cấp trên CMIS (dev.branchId && dev.name), không để tên mặc định từ Box ghi đè mất mã định danh CMIS
      const repName = String(dev.reportedStatus.deviceName || '').trim();
      const isGenericBoxName = !repName || /^(tv box|android box)/i.test(repName);
      if (!(dev.branchId && dev.name && isGenericBoxName)) {
        dev.deviceName = repName || dev.deviceName;
      }
      const incomingGroupRaw =
        typeof rep.schoolGroup === 'string'
          ? rep.schoolGroup
          : (typeof body.schoolGroup === 'string' ? body.schoolGroup : undefined);
      if (incomingGroupRaw !== undefined && !dev.branchId) {
        const trimmedGrp = incomingGroupRaw.trim();
        if (trimmedGrp || (dev.desiredRevision || 0) > 0) {
          dev.schoolGroup = trimmedGrp;
        }
      }
      dev.desiredConfig = {
        ...dev.desiredConfig,
        deviceName: dev.name || dev.deviceName || dev.reportedStatus.deviceName,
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

function buildAdminOverviewPayload(currentUser = null) {
  const effectiveUser = currentUser || { id: 'u_root_admin', username: db.admin.username, name: 'Quản trị tổng', role: 'admin', provinceIds: [], active: true };
  const isAdmin = canUserRole(effectiveUser, 'admin');
  const lanList = getLocalLanIpv4List();
  const lanUrls = lanList.map((item) => `http://${item.ip}:${activeBoundPort}`);
  const mdnsHostName = sanitizeMdnsHostName(db.settings.mdnsHostName);
  const mdnsUrl = `http://${mdnsHostName}.local:${activeBoundPort}`;
  const cfBinPath = resolveCloudflaredBinaryPath();
  const mem = process.memoryUsage();
  let dbFileSizeBytes = 0;
  try {
    if (fs.existsSync(DB_FILE)) dbFileSizeBytes = fs.statSync(DB_FILE).size;
  } catch (_) {}

  const devicesArr = getVisibleSanitizedDevices(effectiveUser, true)
    .sort((a, b) => {
      if (a.online !== b.online) return a.online ? -1 : 1;
      const g = a.schoolGroup.localeCompare(b.schoolGroup, 'vi');
      if (g !== 0) return g;
      return a.deviceName.localeCompare(b.deviceName, 'vi');
    });

  const cmisUnits = computeUnitsTreeForUser(effectiveUser);
  const cmisAlerts = computeActiveAlertsForUser(effectiveUser);
  const cmisDiag = collectUnifiedSystemDiagnostics(effectiveUser, { showAck: false });
  const unackedAlertsCount = cmisAlerts.filter((a) => !a.ack).length;
  const unackedDiagCount = cmisDiag.counts ? cmisDiag.counts.unackedTotal : unackedAlertsCount;
  const pendingAssignCount = devicesArr.filter((d) => d.status === 'pending').length;

  return {
    ok: true,
    serverVersion: SERVER_VERSION,
    primaryDomain: db.settings.primaryDomain || PRIMARY_DOMAIN,
    heartbeatSeconds: getHeartbeatSeconds(),
    currentUser: publicUserView(effectiveUser),
    serverTitle: db.settings.serverTitle,
    port: activeBoundPort,
    mdnsHostName,
    mdnsUrl,
    lanIps: lanList.map((i) => i.ip),
    lanUrls,
    publicServerUrl: db.settings.publicServerUrl || '',
    effectivePublicUrl: detectEffectivePublicUrl(),
    enrollmentKey: isAdmin ? db.settings.enrollmentKey : '',
    agentKeys: isAdmin ? (db.settings.agentKeys || []) : [],
    autoApproveAllBoxes: db.settings.autoApproveAllBoxes !== false,
    hasCloudflareToken: Boolean(db.settings.cloudflareTunnelToken),
    mustChangeDefaultPassword: Boolean(effectiveUser.mustChangePassword || (isAdmin && db.admin.mustChangeDefaultPassword)),
    watchdogActive: process.env.CR_WORKER === '1',
    uptimeSeconds: Math.floor(process.uptime()),
    autoStart: getAutoStartStatus(),
    serverOta: getServerOtaPublicSnapshot(),
    alerts: getSanitizedAlertsConfig(),
    schedules: getSanitizedSchedulesConfig(),
    localBackups: isAdmin ? listLocalBackups() : [],
    cmisUnits,
    cmisAlerts: cmisAlerts.slice(0, 60),
    cmisAlertsCount: unackedAlertsCount,
    cmisDiagCount: unackedDiagCount,
    cmisDiagnostics: {
      counts: cmisDiag.counts,
      items: cmisDiag.items.slice(0, 80)
    },
    cmisPendingAssignCount: pendingAssignCount,
    hasDemoDevices: Object.values(db.devices).some((d) => d && d.demo && !d.archived),
    serverHealth: {
      nodeVersion: process.version,
      platform: `${process.platform} (${process.arch})`,
      hostname: os.hostname(),
      uptimeSeconds: Math.floor(process.uptime()),
      rssMb: Math.round((mem.rss / (1024 * 1024)) * 10) / 10,
      heapUsedMb: Math.round((mem.heapUsed / (1024 * 1024)) * 10) / 10,
      dbSizeKb: Math.round((dbFileSizeBytes / 1024) * 10) / 10,
      wsDeviceConnections: deviceSockets.size,
      wsAdminConnections: adminSockets.size,
      screenshotCacheCount: screenshotCache.size,
      mdnsActive: Boolean(mdnsResponderSocket),
      mdnsUrl,
      udpBeaconActive: Boolean(udpBeaconSocket),
      cloudflaredInstalled: Boolean(cfBinPath),
      cloudflaredPath: cfBinPath || ''
    },
    fleetEvents: Array.isArray(db.fleetEvents) ? db.fleetEvents.slice(0, 60) : [],
    tunnel: {
      running: tunnelState.running,
      installing: Boolean(tunnelState.installing),
      binaryInstalled: Boolean(cfBinPath),
      binaryPath: cfBinPath || '',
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
        totalScannersOk: devicesArr.reduce((acc, d) => acc + (d.scanOk || 0), 0),
        totalScannersAll: devicesArr.reduce((acc, d) => acc + (d.scanTotal || 0), 0),
        totalOfflinePendingCards: tvBoxes.reduce((acc, d) => acc + d.offlinePendingCards, 0) +
          paluzzBoxes.reduce((acc, d) => acc + (d.pendingCheckInCount || 0), 0),
        cmisTotal: cmisUnits.total,
        cmisAlertCount: unackedAlertsCount,
        cmisPendingCount: pendingAssignCount,
        groupsSummary,
        customTags: Array.from(tagSet).sort((a, b) => a.localeCompare(b, 'vi'))
      };
    })(),
    devices: devicesArr
  };
}

function broadcastAdminOverview() {
  if (adminSockets.size === 0) return;
  for (const ws of adminSockets) {
    ws.sendJson({ type: 'overview', data: buildAdminOverviewPayload(ws.adminUser || null) });
  }
}

function broadcastDeviceUpdateToAdmins(dev) {
  if (!dev || dev.archived) return;
  if (adminSockets.size > 0) {
    const sanitized = sanitizeDeviceForAdmin(dev);
    for (const ws of adminSockets) {
      if (isDeviceVisibleToUser(sanitized, ws.adminUser || null, true)) {
        ws.sendJson({ type: 'device_updated', device: sanitized });
      }
    }
  }
  pushLiveUpdateToRemoteConsoleSockets(dev.deviceId || dev.key);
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
let mdnsResponderSocket = null;
let activeBoundPort = DEFAULT_PORT;

function sanitizeMdnsHostName(raw) {
  const clean = String(raw || 'webtong')
    .trim()
    .toLowerCase()
    .replace(/\.local\.?$/i, '')
    .replace(/[^a-z0-9-]/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32);
  return clean || 'webtong';
}

function selectBestLanIpForPeer(peerIp) {
  const lanList = getLocalLanIpv4List();
  if (lanList.length === 0) return '';
  let best = lanList[0];
  if (peerIp && lanList.length > 1) {
    const prefix = String(peerIp).split('.').slice(0, 3).join('.');
    const matched = lanList.find((item) => item.ip.startsWith(prefix + '.'));
    if (matched) best = matched;
  }
  return best ? best.ip : '';
}

function decodeDnsQName(buf, startOffset) {
  const labels = [];
  let pos = startOffset;
  let nextOffset = -1;
  let hops = 0;
  while (pos < buf.length && hops < 16) {
    hops++;
    const len = buf[pos];
    if (len === 0) {
      if (nextOffset === -1) nextOffset = pos + 1;
      return { name: labels.join('.').toLowerCase(), nextOffset };
    }
    if ((len & 0xc0) === 0xc0) {
      if (pos + 1 >= buf.length) return null;
      if (nextOffset === -1) nextOffset = pos + 2;
      pos = ((len & 0x3f) << 8) | buf[pos + 1];
      continue;
    }
    if ((len & 0xc0) !== 0 || len > 63 || pos + 1 + len > buf.length) {
      return null;
    }
    labels.push(buf.subarray(pos + 1, pos + 1 + len).toString('utf8'));
    pos += 1 + len;
  }
  return null;
}

function encodeDnsQName(fqdn) {
  const parts = String(fqdn || '').replace(/\.+$/, '').split('.').filter(Boolean);
  const bufs = [];
  for (const part of parts) {
    const b = Buffer.from(part, 'utf8').subarray(0, 63);
    bufs.push(Buffer.from([b.length]), b);
  }
  bufs.push(Buffer.from([0x00]));
  return Buffer.concat(bufs);
}

function buildMdnsResponseIfMatched(packet, peerIp, peerPort) {
  if (!Buffer.isBuffer(packet) || packet.length < 12) return null;
  const queryId = packet.readUInt16BE(0);
  const flags = packet.readUInt16BE(2);
  // Chỉ phản hồi gói truy vấn (QR === 0)
  if ((flags & 0x8000) !== 0) return null;
  const qdCount = packet.readUInt16BE(4);
  if (qdCount <= 0 || qdCount > 24) return null;

  const primaryHost = sanitizeMdnsHostName(db.settings && db.settings.mdnsHostName);
  const acceptedNames = new Set([
    `${primaryHost}.local`,
    'cmis.local',
    'webtong.local',
    'serverchamcong.local'
  ]);

  let offset = 12;
  let matchedName = '';
  let wantsUnicast = peerPort !== 5353;

  for (let i = 0; i < qdCount; i++) {
    const decoded = decodeDnsQName(packet, offset);
    if (!decoded || decoded.nextOffset + 4 > packet.length) return null;
    offset = decoded.nextOffset;
    const qtype = packet.readUInt16BE(offset);
    const qclassRaw = packet.readUInt16BE(offset + 2);
    offset += 4;
    const qclass = qclassRaw & 0x7fff;
    if ((qclassRaw & 0x8000) !== 0) wantsUnicast = true;
    if ((qclass === 1 || qclass === 255) && (qtype === 1 || qtype === 255)) {
      if (acceptedNames.has(decoded.name)) {
        matchedName = decoded.name;
        break;
      }
    }
  }

  if (!matchedName) return null;
  const lanIp = selectBestLanIpForPeer(peerIp) || (peerIp === '127.0.0.1' ? '127.0.0.1' : '');
  const octets = lanIp.split('.').map(Number);
  if (octets.length !== 4 || octets.some((n) => Number.isNaN(n) || n < 0 || n > 255)) {
    return null;
  }

  const header = Buffer.alloc(12);
  header.writeUInt16BE(wantsUnicast ? queryId : 0, 0);
  header.writeUInt16BE(0x8400, 2); // QR=1, AA=1
  header.writeUInt16BE(0, 4);      // QDCOUNT=0
  header.writeUInt16BE(1, 6);      // ANCOUNT=1
  header.writeUInt16BE(0, 8);
  header.writeUInt16BE(0, 10);

  const nameBuf = encodeDnsQName(matchedName);
  const rrMeta = Buffer.alloc(10);
  rrMeta.writeUInt16BE(1, 0); // TYPE A (IPv4)
  rrMeta.writeUInt16BE(wantsUnicast ? 0x0001 : 0x8001, 2); // CLASS IN (+ cache-flush cho multicast)
  rrMeta.writeUInt32BE(120, 4); // TTL 120s
  rrMeta.writeUInt16BE(4, 8);   // RDLENGTH 4 bytes
  const ipBuf = Buffer.from(octets);

  return {
    buffer: Buffer.concat([header, nameBuf, rrMeta, ipBuf]),
    unicast: wantsUnicast
  };
}

function startMdnsLanResponder() {
  if (process.env.CR_DISABLE_MDNS === '1') return;
  try {
    const sock = dgram.createSocket({ type: 'udp4', reuseAddr: true });
    sock.on('error', () => {
      if (mdnsResponderSocket === sock) mdnsResponderSocket = null;
      try { sock.close(); } catch (_) {}
    });
    sock.on('message', (msg, rinfo) => {
      try {
        const res = buildMdnsResponseIfMatched(msg, rinfo.address, rinfo.port);
        if (!res) return;
        if (res.unicast) {
          sock.send(res.buffer, rinfo.port, rinfo.address, () => {});
        } else {
          sock.send(res.buffer, MDNS_PORT, MDNS_MULTICAST_ADDR, () => {});
        }
      } catch (_) {}
    });
    sock.bind(MDNS_PORT, () => {
      try {
        sock.setMulticastTTL(255);
        sock.setMulticastLoopback(true);
        const lanList = getLocalLanIpv4List();
        if (lanList.length > 0) {
          for (const iface of lanList) {
            try { sock.addMembership(MDNS_MULTICAST_ADDR, iface.ip); } catch (_) {}
          }
        } else {
          try { sock.addMembership(MDNS_MULTICAST_ADDR); } catch (_) {}
        }
        mdnsResponderSocket = sock;
      } catch (_) {}
    });
  } catch (_) {}
}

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
  if (TRUST_PROXY) {
    const cfIp = req.headers['cf-connecting-ip'];
    if (cfIp) return String(cfIp).trim();
    const xff = req.headers['x-forwarded-for'];
    if (xff) return String(xff).split(',')[0].trim();
  }
  return String(req.socket.remoteAddress || '').replace(/^::ffff:/, '');
}

const BASE_SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'SAMEORIGIN',
  'Referrer-Policy': 'same-origin'
};

let cachedPortalUtf8 = null;
let cachedPortalGzip = null;

function isHttpsRequest(req) {
  if (COOKIE_SECURE_FORCE) return true;
  if (!req) return false;
  if (req.socket && req.socket.encrypted) return true;
  if (TRUST_PROXY) {
    const proto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase();
    return proto === 'https';
  }
  return false;
}

function buildSessionSetCookies(req, token, ttlMs) {
  const maxAgeSec = Math.max(0, Math.floor(ttlMs / 1000));
  const secureFlag = isHttpsRequest(req) ? '; Secure' : '';
  const enc = token ? encodeURIComponent(token) : '';
  return [
    `cmis_session=${enc}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSec}${secureFlag}`,
    `cr_central_session=${enc}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSec}${secureFlag}`
  ];
}

function acceptsGzipEncoding(req) {
  if (!req || !req.headers) return false;
  return /\bgzip\b/i.test(String(req.headers['accept-encoding'] || ''));
}

function sendJson(res, statusCode, obj, extraHeaders = {}, reqForGzip = null) {
  const rawBody = Buffer.from(JSON.stringify(obj), 'utf8');
  const useGzip = Boolean(reqForGzip && rawBody.length >= 1024 && acceptsGzipEncoding(reqForGzip));
  const outBody = useGzip ? zlib.gzipSync(rawBody, { level: 6 }) : rawBody;
  const headers = {
    ...BASE_SECURITY_HEADERS,
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': outBody.length,
    'Cache-Control': 'no-store',
    ...extraHeaders
  };
  if (useGzip) {
    headers['Content-Encoding'] = 'gzip';
    headers['Vary'] = 'Accept-Encoding';
  }
  res.writeHead(statusCode, headers);
  res.end(outBody);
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
    if (dev.name) dev.name = dev.deviceName;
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
  const hasNewCredentials =
    typeof body.username === 'string' &&
    body.username.trim().length > 0 &&
    ((typeof body.password === 'string' && body.password.length > 0) || Boolean(desired.password));
  const notLoggedInYet = !dev.reportedStatus || dev.reportedStatus.loginState !== 'LOGGED_IN';
  if (body.connectNow !== undefined) {
    desired.connectNowOnSync = Boolean(body.connectNow);
  } else if (hasNewCredentials && notLoggedInYet) {
    desired.connectNowOnSync = true;
  }

  dev.desiredConfig = desired;
  dev.desiredRevision = (dev.desiredRevision || 0) + 1;
}

// ============================================================================
// 7B. GIAO THỨC CMIS AGENT HEARTBEAT, ĐƠN VỊ 4 CẤP, GÁN BOX & DỮ LIỆU DEMO
// ============================================================================

const CMIS_UNIT_DEFS = {
  provinces: { parent: null, fields: ['name', 'code'] },
  wards: { parent: ['provinceId', 'provinces'], fields: ['name', 'code'] },
  schools: { parent: ['wardId', 'wards'], fields: ['name', 'code', 'contact'] },
  branches: { parent: ['schoolId', 'schools'], fields: ['name', 'code', 'address', 'contact', 'lat', 'lng'] }
};
const CMIS_UNIT_CHILD = {
  provinces: ['wards', 'provinceId'],
  wards: ['schools', 'wardId'],
  schools: ['branches', 'schoolId']
};

const CMIS_REMOTE_ACTIONS = {
  reboot_device: { type: 'reboot_device', label: 'Reset (khởi động lại) box' },
  restart_app: { type: 'restart_app', label: 'Khởi động lại ứng dụng' },
  open_attendance: { type: 'lan_action', payload: { action: 'connect_now' }, label: 'Mở màn điểm danh và tự đăng nhập' },
  reload: { type: 'lan_action', payload: { action: 'reload' }, label: 'Tải lại trang điểm danh' },
  hard_reload: { type: 'lan_action', payload: { action: 'hard_reload' }, label: 'Tải lại, xóa cache trang' },
  relogin: { type: 'lan_action', payload: { action: 'relogin' }, label: 'Đăng nhập lại tài khoản trường' },
  home: { type: 'lan_action', payload: { action: 'key', payload: { key: 'HOME' } }, label: 'Về màn hình chính của ứng dụng' },
  back: { type: 'lan_action', payload: { action: 'back' }, label: 'Quay lại' },
  tap: { type: 'lan_action', payload: { action: 'tap' }, label: 'Chạm màn hình' },
  screenshot: { type: 'screenshot', label: 'Chụp màn hình box' },
  refresh_info: { type: 'refresh_info', label: 'Gửi lại thông tin phần cứng' },
  check_update: { type: 'check_update', label: 'Kiểm tra cập nhật ứng dụng' },
  ping: { type: 'ping', label: 'Kiểm tra phản hồi' },
  start_attendance: { type: 'chamcong', payload: { action: 'start_attendance' }, label: 'Bắt đầu trực quét chấm công' },
  stop_attendance: { type: 'chamcong', payload: { action: 'stop_attendance' }, label: 'Tạm dừng trực quét chấm công' },
  scan_lan: { type: 'chamcong', payload: { action: 'scan_lan' }, label: 'Quét & nối máy chấm LAN (Hik + FK)' }
};

const cleanStr = (v, maxLen = 200) => String(v == null ? '' : v).trim().slice(0, maxLen);
const cleanOptNum = (v) => (v === '' || v == null || !Number.isFinite(Number(v)) ? null : Number(v));

function resolveCmisHeartbeatDeviceKey(body) {
  const mac = String(body.mac || '').trim().toUpperCase();
  const id = String(body.deviceId || '').trim();
  if (id && db.devices[id]) return id;
  if (!mac) return id ? ('id:' + id) : '';
  const macKey = 'mac:' + mac;
  const ex = db.devices[macKey];
  const exHwId = ex ? String(ex.reportedDeviceId || '') : '';
  if (ex && exHwId && id && exHwId !== id && isDeviceOnline(ex)) {
    return `mac:${mac}|${id}`;
  }
  if (!ex && id && db.devices['id:' + id]) {
    db.devices[macKey] = Object.assign(db.devices['id:' + id], { key: macKey, deviceId: macKey });
    delete db.devices['id:' + id];
    for (const c of db.commands) {
      if (c.deviceKey === 'id:' + id) c.deviceKey = macKey;
    }
  }
  return macKey;
}

function handleCmisAgentHeartbeat(req, body, clientIp) {
  const key = resolveCmisHeartbeatDeviceKey(body || {});
  if (!key) return { status: 400, json: { ok: false, message: 'Thiếu deviceId hoặc mac' } };
  const now = Date.now();
  const prev = db.devices[key] || {
    key,
    deviceId: key,
    deviceCategory: normalizeDeviceCategory(body.deviceCategory, body.deviceId || key),
    pairingCode: ensureUniquePairingCode(body.pairingCode, key),
    approved: true,
    firstSeenMs: now,
    pendingCommands: [],
    reportedStatus: {}
  };
  const macUpper = String(body.mac || prev.mac || '').trim().toUpperCase();
  const lanIps = (body.network && Array.isArray(body.network.lanIps)) ? body.network.lanIps : [];
  const primaryLanIp = String(lanIps[0] || (prev.reportedStatus && prev.reportedStatus.lanIp) || '').trim();
  const hw = (body.hardware && typeof body.hardware === 'object') ? body.hardware : (prev.hardware || {});
  const rt = (body.runtime && typeof body.runtime === 'object') ? body.runtime : (prev.runtime || {});

  const dev = Object.assign(prev, {
    key,
    deviceId: prev.deviceId || key,
    reportedDeviceId: String(body.deviceId || prev.reportedDeviceId || '').trim(),
    agentProtocol: wsConnectedFor(prev.deviceId || key) ? prev.agentProtocol : 'CMIS_HEARTBEAT',
    mac: macUpper,
    deviceName: cleanStr(body.deviceName || prev.deviceName || 'Android Box CMIS', 120),
    appVersion: cleanStr(body.appVersion || prev.appVersion || '1.0', 40),
    hardware: hw,
    network: (body.network && typeof body.network === 'object') ? body.network : (prev.network || {}),
    runtime: rt,
    supportedCommands: Array.isArray(body.supportedCommands) ? body.supportedCommands.slice(0, 50) : (prev.supportedCommands || []),
    lastSeenMs: now,
    publicIp: clientIp || prev.publicIp || '',
    archived: false
  });
  if (!dev.pairingCode) dev.pairingCode = ensureUniquePairingCode('', dev.deviceId);
  dev.reportedStatus = {
    ...(dev.reportedStatus || {}),
    deviceName: dev.name || dev.deviceName,
    lanIp: primaryLanIp,
    versionName: dev.appVersion || '1.0',
    deviceModel: [hw.manufacturer, hw.model].filter(Boolean).join(' '),
    currentScreen: String(rt.screen || (dev.reportedStatus && dev.reportedStatus.currentScreen) || 'Điểm danh'),
    loginState: String(rt.loginState || (dev.reportedStatus && dev.reportedStatus.loginState) || 'IDLE'),
    uptimeSeconds: Number(rt.uptimeSeconds || 0)
  };

  if (Array.isArray(body.scanners)) {
    dev.scanners = body.scanners.slice(0, 24).map((s) => ({
      ip: cleanStr(s && s.ip, 64),
      name: cleanStr(s && s.name, 60),
      model: cleanStr(s && s.model, 60),
      online: Boolean(s && s.online),
      latencyMs: (s && Number(s.latencyMs)) ? Number(s.latencyMs) : null
    })).filter((s) => s.ip);
  }
  db.devices[key] = dev;

  const ackResults = [];
  for (const r of (Array.isArray(body.results) ? body.results.slice(0, 50) : [])) {
    if (!r || !r.commandId) continue;
    const cmd = db.commands.find((c) => c.id === r.commandId && (c.deviceKey === key || c.deviceKey === dev.deviceId));
    if (cmd) {
      cmd.status = ['running', 'done', 'failed', 'expired'].includes(r.status) ? r.status : 'done';
      cmd.message = cleanStr(r.message, 300);
      cmd.updatedMs = now;
      if (cmd.type === 'screenshot' && r.data && typeof r.data.imageBase64 === 'string' && r.data.imageBase64.length < 2 * 1024 * 1024) {
        dev.lastScreenshot = { atMs: now, mime: r.data.mime || 'image/jpeg', b64: r.data.imageBase64 };
        try {
          const buf = Buffer.from(r.data.imageBase64, 'base64');
          if (buf.length > 0 && buf.length <= MAX_SCREENSHOT_BYTES) {
            storeDeviceScreenshot(dev.deviceId, buf);
          }
        } catch (_) {}
      }
    }
    ackResults.push(r.commandId);
  }

  let assign;
  if (dev.branchId) {
    const ch = resolveDeviceBranchChain(dev);
    const want = {
      deviceName: dev.name || dev.deviceName || '',
      siteCode: ch.branch ? (ch.branch.code || ch.branch.id) : '',
      assetCode: dev.name || dev.deviceName || '',
      installLocation: dev.location || ''
    };
    if (Object.keys(want).some((k) => String(body[k] || '') !== String(want[k]))) {
      assign = want;
    }
  }

  const commands = db.commands
    .filter((c) => (c.deviceKey === key || c.deviceKey === dev.deviceId) && (c.status === 'queued' || c.status === 'sent'))
    .map((c) => {
      if (now > (c.expiresAtMs || 0)) {
        c.status = 'expired';
        return null;
      }
      c.status = 'sent';
      c.sentMs = c.sentMs || now;
      return { id: c.id, type: c.type, payload: c.payload, expiresAtMs: c.expiresAtMs, requestedBy: c.requestedBy };
    })
    .filter(Boolean);

  scheduleSaveDatabase();
  broadcastDeviceUpdateToAdmins(dev);
  return {
    status: 200,
    json: {
      ok: true,
      serverTimeMs: now,
      heartbeatSeconds: getHeartbeatSeconds(),
      ackResults,
      assign,
      commands
    }
  };
}

function simulateCmisDemoCommand(cmd) {
  const d = findDeviceByIdOrKey(cmd.deviceKey, true);
  setTimeout(() => {
    if (!d || d.demoDead) return;
    cmd.status = 'sent';
    cmd.sentMs = Date.now();
    setTimeout(() => {
      cmd.status = cmd.type === 'screenshot' ? 'failed' : 'done';
      cmd.updatedMs = Date.now();
      cmd.message = cmd.type === 'screenshot'
        ? 'Box mẫu (Demo) không có màn hình phần cứng thật.'
        : (cmd.type === 'reboot_device' ? 'Box mẫu đã khởi động lại thành công.' : 'Đã thực hiện trên Box mẫu.');
      if (cmd.type === 'reboot_device') {
        d.lastSeenMs = Date.now() - 10 * 60000;
        d.rebootUntil = Date.now() + 20000;
      }
      scheduleSaveDatabase();
      broadcastDeviceUpdateToAdmins(d);
    }, 900);
  }, 600);
}

async function executeUnifiedCmisAction(user, dev, actionName, extra = {}) {
  const actDef = CMIS_REMOTE_ACTIONS[actionName];
  if (!actDef) {
    return { status: 400, json: { ok: false, message: 'Thao tác lệnh từ xa không hợp lệ.' } };
  }
  if (actionName === 'reboot_device' && dev.allowReset === false) {
    return { status: 403, json: { ok: false, message: 'Box này đang khóa chức năng Reset từ xa (có thể mở lại trong mục Gán box).' } };
  }
  const now = Date.now();
  let payload = actDef.payload ? JSON.parse(JSON.stringify(actDef.payload)) : {};
  if (actionName === 'tap') {
    const rawX = extra.nx !== undefined ? extra.nx : (extra.x !== undefined ? extra.x : (extra.payload && (extra.payload.nx !== undefined ? extra.payload.nx : extra.payload.x)));
    const rawY = extra.ny !== undefined ? extra.ny : (extra.y !== undefined ? extra.y : (extra.payload && (extra.payload.ny !== undefined ? extra.payload.ny : extra.payload.y)));
    const nx = Math.min(1, Math.max(0, Number(rawX)));
    const ny = Math.min(1, Math.max(0, Number(rawY)));
    payload.payload = { nx: Number.isFinite(nx) ? nx : 0.5, ny: Number.isFinite(ny) ? ny : 0.5 };
  } else if (actionName === 'reboot_device') {
    payload = { reason: 'Lệnh từ website quản trị CMIS', delaySeconds: 4 };
  }

  const canonicalKey = dev.key || dev.deviceId;
  const cmdRec = {
    id: newEntityId('cmd'),
    deviceKey: canonicalKey,
    action: actionName,
    label: actDef.label,
    type: actDef.type,
    payload,
    requestedBy: user.username,
    requestedByName: user.name || user.username,
    status: 'queued',
    message: '',
    createdMs: now,
    expiresAtMs: now + COMMAND_TTL_MS
  };
  db.commands.push(cmdRec);
  if (db.commands.length > 3000) db.commands = db.commands.slice(-3000);
  recordAuditLog(user, 'Gửi lệnh: ' + actDef.label, dev.name || dev.deviceName || dev.mac || canonicalKey);

  if (dev.demo) {
    simulateCmisDemoCommand(cmdRec);
    scheduleSaveDatabase();
    return { status: 200, json: { ok: true, command: formatCommandRecordForView(cmdRec) } };
  }

  const liveWs = deviceSockets.get(dev.deviceId) || deviceSockets.get(canonicalKey);
  const isHeartbeatOnly = dev.agentProtocol === 'CMIS_HEARTBEAT' && (!liveWs || liveWs.closed);
  if (isHeartbeatOnly) {
    scheduleSaveDatabase();
    return { status: 200, json: { ok: true, command: formatCommandRecordForView(cmdRec) } };
  }

  // Cầu nối trực tiếp sang giao thức WebSocket 2 chiều của cardreader & paluzz!
  const isPaluzz = isPaluzzCategory(dev.deviceCategory);
  if (actionName === 'screenshot') {
    watchScreenUntil.set(dev.deviceId, Date.now() + 14000);
    if (liveWs && !liveWs.closed) {
      liveWs.sendJson({ type: 'capture_screenshot_now', watchDurationMs: 14000 });
      cmdRec.status = 'done';
      cmdRec.updatedMs = Date.now();
      cmdRec.message = 'Đã yêu cầu truyền ảnh màn hình trực tiếp qua WebSocket.';
    } else {
      cmdRec.status = 'failed';
      cmdRec.updatedMs = Date.now();
      cmdRec.message = 'Box hiện đang mất kết nối WebSocket.';
    }
    scheduleSaveDatabase();
    return { status: 200, json: { ok: true, command: formatCommandRecordForView(cmdRec) } };
  }

  if (actionName === 'ping' || actionName === 'refresh_info') {
    if (liveWs && !liveWs.closed) {
      liveWs.ping();
      cmdRec.status = 'done';
      cmdRec.updatedMs = Date.now();
      cmdRec.message = 'Kết nối WebSocket 2 chiều đang thông suốt (< 50ms).';
    } else {
      cmdRec.status = 'failed';
      cmdRec.updatedMs = Date.now();
      cmdRec.message = 'Thiết bị đang ngoại tuyến.';
    }
    scheduleSaveDatabase();
    return { status: 200, json: { ok: true, command: formatCommandRecordForView(cmdRec) } };
  }

  let wsCmdType = 'action';
  let wsCmdPayload = { action: actionName, payload: {} };
  if (actionName === 'check_update') {
    wsCmdType = 'update_check';
    wsCmdPayload = { autoInstall: false };
  } else if (actionName === 'tap') {
    wsCmdType = isPaluzz ? 'chamcong' : 'action';
    wsCmdPayload = { action: 'tap', payload: payload.payload || { nx: 0.5, ny: 0.5 } };
  } else if (actionName === 'home') {
    if (isPaluzz) {
      wsCmdType = 'key';
      wsCmdPayload = { key: 'HOME' };
    } else {
      wsCmdType = 'action';
      wsCmdPayload = { action: 'key', payload: { key: 'HOME' } };
    }
  } else if (actionName === 'back') {
    if (isPaluzz) {
      wsCmdType = 'key';
      wsCmdPayload = { key: 'BACK' };
    } else {
      wsCmdType = 'action';
      wsCmdPayload = { action: 'key', payload: { key: 'BACK' } };
    }
  } else if (actionName === 'open_attendance' || actionName === 'start_attendance') {
    if (isPaluzz) {
      wsCmdType = 'chamcong';
      wsCmdPayload = { action: 'start_attendance', payload: {} };
    } else {
      wsCmdType = 'action';
      wsCmdPayload = { action: 'connect_now', payload: {} };
    }
  } else if (actionName === 'stop_attendance' || actionName === 'scan_lan') {
    wsCmdType = 'chamcong';
    wsCmdPayload = { action: actionName, payload: {} };
  } else if (isPaluzz && (actionName === 'reload' || actionName === 'hard_reload' || actionName === 'sync_offline_now')) {
    wsCmdType = 'chamcong';
    wsCmdPayload = { action: 'reconnect_all', payload: {} };
  } else if (isPaluzz && (actionName === 'relogin' || actionName === 'restart_app' || actionName === 'reboot_device')) {
    wsCmdType = 'chamcong';
    wsCmdPayload = { action: actionName, payload: {} };
  } else {
    wsCmdType = 'action';
    wsCmdPayload = { action: actionName, payload: payload.payload || {} };
  }

  const disp = await dispatchCommandToDevice(dev, wsCmdType, wsCmdPayload, { waitMs: 3800, queueIfOffline: true });
  cmdRec.status = disp.queued ? 'queued' : (disp.ok ? 'done' : 'failed');
  cmdRec.message = disp.message || '';
  cmdRec.updatedMs = Date.now();
  scheduleSaveDatabase();
  return { status: 200, json: { ok: true, command: formatCommandRecordForView(cmdRec), message: disp.message } };
}

function autoImportExistingGroupsToCmisUnits(user, autoAssignBoxes = true) {
  let defaultProv = db.provinces[0];
  if (!defaultProv) {
    defaultProv = { id: newEntityId('pr'), name: 'Tỉnh / Thành phố Mặc định', code: 'TQ' };
    db.provinces.push(defaultProv);
  }
  let defaultWard = db.wards.find((w) => w.provinceId === defaultProv.id);
  if (!defaultWard) {
    defaultWard = { id: newEntityId('wa'), provinceId: defaultProv.id, name: 'Phường / Xã Trung tâm', code: 'TT' };
    db.wards.push(defaultWard);
  }

  let createdSchools = 0;
  let createdBranches = 0;
  let assignedBoxes = 0;

  for (const dev of Object.values(db.devices)) {
    if (!dev || dev.archived || dev.branchId) continue;
    const grp = resolveEffectiveGroup(dev);
    if (!grp || GENERIC_DEFAULT_GROUP_NAMES.has(grp.toLowerCase())) continue;

    const parts = grp.split(/\s*(?:›|-|–|\|)\s*/).map((s) => s.trim()).filter(Boolean);
    const schoolTitle = parts[0] || grp;
    const branchTitle = parts[1] || 'Phân hiệu Chính';

    let school = db.schools.find((s) => s.name.toLowerCase() === schoolTitle.toLowerCase());
    if (!school) {
      const codeGuess = schoolTitle.split(/\s+/).map((w) => w[0] || '').join('').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6) || 'TR';
      school = { id: newEntityId('sc'), wardId: defaultWard.id, name: schoolTitle, code: codeGuess, contact: '' };
      db.schools.push(school);
      createdSchools++;
    }
    let branch = db.branches.find((b) => b.schoolId === school.id && b.name.toLowerCase() === branchTitle.toLowerCase());
    if (!branch) {
      branch = {
        id: newEntityId('br'),
        schoolId: school.id,
        name: branchTitle,
        code: `${defaultProv.code || 'VN'}-${school.code || 'TR'}-A`,
        address: schoolTitle,
        contact: '',
        lat: null,
        lng: null
      };
      db.branches.push(branch);
      createdBranches++;
    }
    if (autoAssignBoxes) {
      dev.branchId = branch.id;
      if (!dev.name) dev.name = dev.deviceName || `BOX-${branch.code}`;
      if (!dev.location && dev.customTag) dev.location = dev.customTag;
      assignedBoxes++;
    }
  }
  recordAuditLog(user, 'Đồng bộ Nhóm Trường sang Đơn vị 4 cấp', `${createdSchools} trường, ${createdBranches} phân hiệu, ${assignedBoxes} box`);
  saveDatabaseNow();
  broadcastAdminOverview();
  return { createdSchools, createdBranches, assignedBoxes };
}

function seedCmisDemoData(saveAfter = true) {
  let s = 20251207;
  const r = () => { s = (s * 16807) % 2147483647; return (s - 1) / 2147483646; };
  const GEO = [
    ['Hà Nội', 'HN', 21.0285, 105.8542, [['Phường Cầu Giấy', 'CG'], ['Phường Hoàn Kiếm', 'HK'], ['Phường Long Biên', 'LB']]],
    ['Bắc Ninh', 'BN', 21.1861, 106.0763, [['Phường Kinh Bắc', 'KB'], ['Xã Yên Phong', 'YP']]],
    ['Hải Phòng', 'HP', 20.8449, 106.6881, [['Phường Lê Chân', 'LC'], ['Xã An Lão', 'AL']]],
    ['Hưng Yên', 'HY', 20.6464, 106.0511, [['Phường Phố Hiến', 'PH']]],
    ['Ninh Bình', 'NB', 20.2506, 105.9745, [['Phường Hoa Lư', 'HL'], ['Phường Nam Định', 'ND']]],
    ['Quảng Ninh', 'QN', 20.9599, 107.0425, [['Phường Hạ Long', 'HLG']]]
  ];
  const SCH = [
    ['THCS Nguyễn Trãi', 'NT'], ['Tiểu học Kim Đồng', 'KD'], ['THPT Lê Quý Đôn', 'LQD'],
    ['Liên cấp Ngôi Sao', 'NS'], ['THCS Chu Văn An', 'CVA'], ['Mầm non Thần Khê', 'TK'],
    ['THCS Trần Phú', 'TP'], ['Tiểu học Đoàn Thị Điểm', 'DTD']
  ];
  const STREETS = ['Trần Duy Hưng', 'Nguyễn Văn Cừ', 'Lê Lợi', 'Hoàng Quốc Việt', 'Phạm Văn Đồng', 'Lý Thường Kiệt', 'Hùng Vương', 'Quang Trung'];
  const hex = () => Math.floor(r() * 256).toString(16).toUpperCase().padStart(2, '0');
  let si = 0;
  let createdBoxes = 0;

  for (const [pn, pc, plat, plng, wards] of GEO) {
    let pv = db.provinces.find((x) => x.code === pc || x.name === pn);
    if (!pv) {
      pv = { id: newEntityId('pr'), name: pn, code: pc, demo: true };
      db.provinces.push(pv);
    }
    for (const [wn, wc] of wards) {
      let w = db.wards.find((x) => x.provinceId === pv.id && x.name === wn);
      if (!w) {
        w = { id: newEntityId('wa'), provinceId: pv.id, name: wn, code: wc, demo: true };
        db.wards.push(w);
      }
      const wlat = plat + (r() - 0.5) * 0.06;
      const wlng = plng + (r() - 0.5) * 0.06;
      for (let k = 0; k < 2; k++) {
        const [sn, sc] = SCH[si++ % SCH.length];
        const sObj = { id: newEntityId('sc'), wardId: w.id, name: sn, code: sc, contact: 'Ban giám hiệu', demo: true };
        db.schools.push(sObj);
        const nb = 2;
        for (let bi = 0; bi < nb; bi++) {
          const L = String.fromCharCode(65 + bi);
          const b = {
            id: newEntityId('br'),
            schoolId: sObj.id,
            name: 'Phân hiệu ' + L,
            code: `${pc}-${sc}-${L}`,
            address: `${12 + Math.floor(r() * 160)} ${STREETS[Math.floor(r() * STREETS.length)]}, ${wn}, ${pn}`,
            contact: 'Phụ trách thiết bị · 09xx xxx ' + (100 + Math.floor(r() * 899)),
            lat: +(wlat + (r() - 0.5) * 0.025).toFixed(6),
            lng: +(wlng + (r() - 0.5) * 0.025).toFixed(6),
            demo: true
          };
          db.branches.push(b);
          const isPaluzzDemo = r() < 0.55;
          const mac = `A4:5E:60:${hex()}:${hex()}:${hex()}`;
          const x = r();
          const nsc = 1 + Math.floor(r() * 2);
          const scs = [];
          for (let i = 0; i < nsc; i++) {
            scs.push({
              ip: isPaluzzDemo ? ('192.168.1.' + (64 + i)) : `USB-HID-${i + 1}`,
              name: ['Cổng chính', 'Cổng phụ'][i] || 'Cổng trường',
              model: isPaluzzDemo ? (r() < 0.65 ? 'Hikvision DS-K1T343' : 'FKAttend Vân tay') : 'USB RFID Reader',
              online: r() > 0.08,
              latencyMs: isPaluzzDemo ? (18 + Math.floor(r() * 35)) : 2
            });
          }
          const name = `BOX-${pc}-${sc}-${L}01`;
          const key = (isPaluzzDemo ? 'paluzz_demo_' : 'cr_demo_') + mac.replace(/:/g, '').toLowerCase();
          const isDead = x < 0.06;
          db.devices[key] = {
            key,
            deviceId: key,
            deviceCategory: isPaluzzDemo ? 'PALUZZ_BOX' : 'TV_BOX',
            agentProtocol: 'DEMO',
            demo: true,
            demoDead: isDead,
            mac,
            pairingCode: ensureUniquePairingCode('', key),
            approved: true,
            deviceName: name,
            name,
            schoolGroup: `${sn} - Phân hiệu ${L}`,
            customTag: scs[0] ? scs[0].name : 'Cổng chính',
            branchId: b.id,
            location: scs[0] ? scs[0].name : 'Cổng chính',
            allowReset: true,
            appVersion: isPaluzzDemo ? '2.19.1' : '1.0.29',
            hardware: { manufacturer: r() < 0.5 ? 'Rockchip' : 'Amlogic', model: r() < 0.5 ? 'RK3566' : 'S905X4', androidVersion: '12', rooted: true },
            network: { lanIps: ['192.168.1.' + (20 + bi)] },
            runtime: { screen: isPaluzzDemo ? 'Trực chấm công 24/7' : 'Đón trả HS', loginState: 'LOGGED_IN', uptimeSeconds: Math.floor(r() * 25 * 86400) },
            scanners: scs,
            reportedStatus: {
              deviceCategory: isPaluzzDemo ? 'PALUZZ_BOX' : 'TV_BOX',
              deviceName: name,
              lanIp: '192.168.1.' + (20 + bi),
              lanPort: isPaluzzDemo ? 8080 : 8686,
              versionName: isPaluzzDemo ? '2.19.1' : '1.0.29',
              currentScreen: isPaluzzDemo ? 'ATTENDANCE_RUNNING' : 'WEBVIEW',
              loginState: 'LOGGED_IN',
              loggedInUser: sc.toLowerCase(),
              currentUrl: isPaluzzDemo ? 'https://paluzz.com' : 'https://dontrahs.com/tin-hieu-don-tra',
              usbScannersCount: isPaluzzDemo ? 0 : nsc,
              attendanceRunning: isPaluzzDemo && !isDead,
              mode: isPaluzzDemo ? 'PALUZZ' : 'DONTRA',
              modeLabel: isPaluzzDemo ? 'Paluzz Khuôn Mặt & Vân Tay' : 'Đón Trả Học Sinh',
              schoolName: sn,
              orgName: sn,
              totalCheckInsToday: isPaluzzDemo ? Math.floor(r() * 320) : 0,
              fkTerminalsTotal: isPaluzzDemo ? nsc : 0,
              fkTerminalsConnected: isPaluzzDemo ? scs.filter((z) => z.online).length : 0,
              fkTerminals: isPaluzzDemo ? scs.map((z) => ({
                key: z.ip,
                ip: z.ip,
                port: z.model.includes('Hikvision') ? 80 : 5005,
                name: z.name,
                protocol: z.model.includes('Hikvision') ? 'HIKVISION' : 'FK',
                connected: z.online,
                status: z.online ? 'Đã kết nối' : 'Mất phản hồi LAN'
              })) : [],
              offlinePendingCards: (!isPaluzzDemo && x > 0.88) ? (32 + Math.floor(r() * 18)) : 0,
              pendingCheckInCount: (isPaluzzDemo && x > 0.9) ? (35 + Math.floor(r() * 20)) : 0,
              logs: scs.some((z) => !z.online)
                ? [
                    {
                      time: '07:42:15',
                      level: 'ERROR',
                      ok: false,
                      message: `Lỗi kết nối LAN tới máy quét ${scs.find((z) => !z.online).ip} (Connection timeout 3000ms)`
                    }
                  ]
                : []
            },
            firstSeenMs: Date.now() - Math.floor(r() * 45) * 86400000,
            lastSeenMs: isDead ? (Date.now() - (20 + Math.floor(r() * 120)) * 60000) : Date.now(),
            maintenance: x > 0.96,
            pendingCommands: []
          };
          createdBoxes++;
        }
      }
    }
  }
  // 3 Box mới cắm mạng chờ gán phân hiệu
  const PEND = [['192.168.1.45', 2, 6, true], ['192.168.0.108', 2, 18, false], ['10.0.0.35', 1, 55, true]];
  for (const [ip, n, minAgo, isPz] of PEND) {
    const mac = `A4:5E:60:${hex()}:${hex()}:${hex()}`;
    const key = (isPz ? 'paluzz_pend_' : 'cr_pend_') + mac.replace(/:/g, '').toLowerCase();
    db.devices[key] = {
      key,
      deviceId: key,
      deviceCategory: isPz ? 'PALUZZ_BOX' : 'TV_BOX',
      agentProtocol: 'DEMO',
      demo: true,
      mac,
      pairingCode: ensureUniquePairingCode('', key),
      approved: true,
      deviceName: isPz ? 'rk3566_paluzz_box' : 's905x4_cardreader_box',
      appVersion: isPz ? '2.19.1' : '1.0.29',
      hardware: { manufacturer: 'Rockchip', model: 'RK3566', androidVersion: '12', rooted: true },
      network: { lanIps: [ip] },
      runtime: { screen: 'Cài đặt', loginState: 'LOGGED_OUT' },
      scanners: Array.from({ length: n }, (_, i) => ({
        ip: isPz ? ip.replace(/\.\d+$/, '.' + (64 + i)) : `USB-HID-${i + 1}`,
        name: `Máy quét #${i + 1}`,
        model: isPz ? 'Hikvision DS-K1T343' : 'USB RFID Reader',
        online: true
      })),
      reportedStatus: {
        deviceCategory: isPz ? 'PALUZZ_BOX' : 'TV_BOX',
        deviceName: isPz ? 'rk3566_paluzz_box' : 's905x4_cardreader_box',
        lanIp: ip,
        lanPort: isPz ? 8080 : 8686,
        versionName: isPz ? '2.19.1' : '1.0.29',
        usbScannersCount: isPz ? 0 : n,
        fkTerminalsTotal: isPz ? n : 0,
        fkTerminalsConnected: isPz ? n : 0
      },
      publicIp: `113.190.${Math.floor(r() * 250)}.${Math.floor(r() * 250)}`,
      firstSeenMs: Date.now() - minAgo * 60000,
      lastSeenMs: Date.now(),
      pendingCommands: []
    };
    createdBoxes++;
  }
  if (saveAfter) {
    saveDatabaseNow();
    broadcastAdminOverview();
  }
  return { branches: db.branches.length, boxes: createdBoxes };
}

function clearCmisDemoData(user) {
  let removedBoxes = 0;
  for (const [k, d] of Object.entries(db.devices)) {
    if (d && d.demo) {
      delete db.devices[k];
      removedBoxes++;
    }
  }
  const usedBranchIds = new Set(Object.values(db.devices).map((d) => d && d.branchId).filter(Boolean));
  db.branches = db.branches.filter((b) => !b.demo || usedBranchIds.has(b.id));
  const usedSchoolIds = new Set(db.branches.map((b) => b.schoolId));
  db.schools = db.schools.filter((s) => !s.demo || usedSchoolIds.has(s.id));
  const usedWardIds = new Set(db.schools.map((s) => s.wardId));
  db.wards = db.wards.filter((w) => !w.demo || usedWardIds.has(w.id));
  const usedProvIds = new Set(db.wards.map((w) => w.provinceId));
  db.provinces = db.provinces.filter((p) => !p.demo || usedProvIds.has(p.id));
  db.commands = db.commands.filter((c) => Boolean(db.devices[c.deviceKey]));
  recordAuditLog(user, 'Xóa dữ liệu mẫu Demo', `${removedBoxes} box mẫu`);
  saveDatabaseNow();
  broadcastAdminOverview();
  return { removedBoxes };
}

async function handleHttpRequest(req, res) {
  const parsedUrl = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const pathname = parsedUrl.pathname.replace(/\/+$/, '') || '/';
  const method = req.method.toUpperCase();
  const clientIp = getClientIp(req);

  // 1. Giao diện Web Quản Trị Hợp Nhất CMIS (cmis.io.vn) & Biểu tượng Favicon SVG
  if (method === 'GET' && pathname === '/favicon.svg') {
    const svgBuf = Buffer.from(CMIS_FAVICON_SVG, 'utf8');
    res.writeHead(200, {
      ...BASE_SECURITY_HEADERS,
      'Content-Type': 'image/svg+xml; charset=utf-8',
      'Content-Length': svgBuf.length,
      'Cache-Control': 'public, max-age=86400'
    });
    res.end(svgBuf);
    return;
  }

  if (method === 'GET' && (pathname === '/' || pathname === '/admin' || pathname === '/index.html')) {
    if (!cachedPortalUtf8) {
      cachedPortalUtf8 = Buffer.from(ADMIN_PORTAL_HTML, 'utf8');
      cachedPortalGzip = zlib.gzipSync(cachedPortalUtf8, { level: 6 });
    }
    const useGzip = acceptsGzipEncoding(req);
    const outBuf = useGzip ? cachedPortalGzip : cachedPortalUtf8;
    const hdrs = {
      ...BASE_SECURITY_HEADERS,
      'Content-Type': 'text/html; charset=utf-8',
      'Content-Length': outBuf.length,
      'Cache-Control': 'no-store',
      'Vary': 'Accept-Encoding'
    };
    if (useGzip) hdrs['Content-Encoding'] = 'gzip';
    res.writeHead(200, hdrs);
    res.end(outBuf);
    return;
  }

  if (method === 'GET' && pathname === '/api/health') {
    sendJson(res, 200, {
      ok: true,
      app: 'CMIS-CardReader-CentralServer',
      domain: db.settings.primaryDomain || PRIMARY_DOMAIN,
      version: SERVER_VERSION,
      port: activeBoundPort,
      mdnsHost: `${sanitizeMdnsHostName(db.settings.mdnsHostName)}.local`,
      uptimeSeconds: Math.floor(process.uptime())
    });
    return;
  }

  // 1B. Giao thức CMIS Agent Heartbeat chuẩn cmis-web (POST /api/agent/v1/heartbeat)
  if (method === 'POST' && pathname === '/api/agent/v1/heartbeat') {
    const bearerTok = String(req.headers['authorization'] || '').replace(/^Bearer\s+/i, '').trim();
    if (!bearerTok || !isAgentOrEnrollmentKeyValid(bearerTok)) {
      sendJson(res, 401, { ok: false, message: 'Mã kết nối không đúng' });
      return;
    }
    const body = await readJsonBody(req, res);
    if (!body) return;
    const hbRes = handleCmisAgentHeartbeat(req, body, clientIp);
    sendJson(res, hbRes.status, hbRes.json);
    return;
  }

  // 2. API Xác thực Đa Tài Khoản Phân Quyền RBAC (admin / operator / viewer)
  if (method === 'POST' && pathname === '/api/auth/login') {
    const rl = loginRateLimit.get(clientIp) || { count: 0, resetAtMs: Date.now() + 10 * 60000 };
    if (Date.now() > rl.resetAtMs) {
      rl.count = 0;
      rl.resetAtMs = Date.now() + 10 * 60000;
    }
    if (rl.count >= 8) {
      const waitMin = Math.max(1, Math.ceil((rl.resetAtMs - Date.now()) / 60000));
      sendJson(res, 429, { ok: false, message: `Đăng nhập sai quá nhiều lần. Thử lại sau ${waitMin} phút.` });
      return;
    }

    const body = await readJsonBody(req, res);
    if (!body) return;
    ensureCmisAndUsersStructure();
    const uname = String(body.username || '').trim().toLowerCase();
    const pass = String(body.password || '');
    const matchedUser = db.users.find((u) => u.username === uname && u.active !== false);

    if (matchedUser && verifyPasswordScrypt(pass, matchedUser.passwordHash)) {
      loginRateLimit.delete(clientIp);
      const sessionToken = randomToken(32);
      const ttlMs = body.remember ? REMEMBER_SESSION_TTL_MS : SESSION_TTL_MS;
      adminSessions.set(sessionToken, {
        userId: matchedUser.id,
        username: matchedUser.username,
        expiresAtMs: Date.now() + ttlMs
      });
      matchedUser.lastLoginMs = Date.now();
      syncPersistedSessionsToDb();
      recordAuditLog(matchedUser, 'Đăng nhập hệ thống', clientIp);
      saveDatabaseNow();
      sendJson(
        res,
        200,
        {
          ok: true,
          token: sessionToken,
          username: matchedUser.username,
          user: publicUserView(matchedUser),
          mustChangeDefaultPassword: Boolean(matchedUser.mustChangePassword)
        },
        { 'Set-Cookie': buildSessionSetCookies(req, sessionToken, ttlMs) }
      );
    } else {
      rl.count += 1;
      loginRateLimit.set(clientIp, rl);
      sendJson(res, 401, { ok: false, message: 'Tên đăng nhập hoặc mật khẩu không đúng.' });
    }
    return;
  }

  if (method === 'POST' && pathname === '/api/auth/logout') {
    const sess = extractAdminSession(req);
    if (sess) {
      adminSessions.delete(sess.token);
      syncPersistedSessionsToDb();
      recordAuditLog(sess.user, 'Đăng xuất');
      scheduleSaveDatabase();
    }
    sendJson(
      res,
      200,
      { ok: true },
      { 'Set-Cookie': buildSessionSetCookies(req, '', 0) }
    );
    return;
  }

  if (method === 'GET' && pathname === '/api/auth/me') {
    const sess = extractAdminSession(req);
    if (!sess) {
      sendJson(res, 401, { ok: false, authenticated: false, message: 'Chưa đăng nhập' });
      return;
    }
    sendJson(res, 200, {
      ok: true,
      authenticated: true,
      username: sess.username,
      user: publicUserView(sess.user),
      heartbeatSeconds: getHeartbeatSeconds(),
      mustChangeDefaultPassword: Boolean(sess.user.mustChangePassword)
    });
    return;
  }

  if (method === 'POST' && pathname === '/api/auth/password') {
    const sess = extractAdminSession(req);
    if (!sess) {
      sendJson(res, 401, { ok: false, message: 'Chưa đăng nhập' });
      return;
    }
    const body = await readJsonBody(req, res);
    if (!body) return;
    const curPw = String(body.current || body.currentPassword || '');
    const nextPw = String(body.next || body.newPassword || '');
    if (!verifyPasswordScrypt(curPw, sess.user.passwordHash)) {
      sendJson(res, 400, { ok: false, message: 'Mật khẩu hiện tại không đúng.' });
      return;
    }
    if (nextPw.length < 6) {
      sendJson(res, 400, { ok: false, message: 'Mật khẩu mới cần ít nhất 6 ký tự.' });
      return;
    }
    const newHash = hashPasswordScrypt(nextPw);
    sess.user.passwordHash = newHash;
    sess.user.mustChangePassword = false;
    if (sess.user.username === db.admin.username || sess.user.id === 'u_root_admin') {
      db.admin.passwordHash = newHash;
      db.admin.mustChangeDefaultPassword = false;
      db.admin.updatedAtMs = Date.now();
    }
    recordAuditLog(sess.user, 'Đổi mật khẩu tài khoản');
    saveDatabaseNow();
    sendJson(res, 200, { ok: true, user: publicUserView(sess.user), message: 'Đã cập nhật mật khẩu thành công.' });
    return;
  }

  // 3. API Dành Cho TV Box cardreader & paluzz (Client ở các trường gửi lên)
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

  // 3B. Hệ thống REST API Chuẩn CMIS (/api/summary, /api/units, /api/devices, /api/commands, /api/alerts, /api/diagnostics, /api/users, /api/audit, /api/settings)
  const isCmisApiRoute = (
    pathname === '/api/summary' ||
    pathname === '/api/units' || pathname.startsWith('/api/units/') ||
    pathname === '/api/devices' || pathname.startsWith('/api/devices/') ||
    pathname === '/api/commands' ||
    pathname === '/api/alerts' || pathname.startsWith('/api/alerts/') ||
    pathname === '/api/diagnostics' || pathname.startsWith('/api/diagnostics/') ||
    pathname === '/api/users' || pathname.startsWith('/api/users/') ||
    pathname === '/api/audit' ||
    pathname === '/api/settings' || pathname.startsWith('/api/settings/')
  );
  if (isCmisApiRoute) {
    const cmisSess = extractAdminSession(req);
    if (!cmisSess) {
      sendJson(res, 401, { ok: false, error: 'AUTH_REQUIRED', message: 'Chưa đăng nhập hoặc phiên đã hết hạn.' });
      return;
    }
    const curUser = cmisSess.user;
    if (method !== 'GET' && !canUserRole(curUser, 'operator')) {
      sendJson(res, 403, { ok: false, message: 'Tài khoản chỉ có quyền xem (Viewer).' });
      return;
    }

    if (pathname === '/api/summary' && method === 'GET') {
      const uTree = computeUnitsTreeForUser(curUser);
      const devs = getVisibleSanitizedDevices(curUser, true);
      const al = computeActiveAlertsForUser(curUser);
      const since24h = Date.now() - 24 * 3600 * 1000;
      const visibleKeys = new Set(devs.flatMap((d) => [d.key, d.deviceId]));
      const versionsMap = {};
      for (const d of devs) {
        const vLabel = `${isPaluzzCategory(d.deviceCategory) ? 'Paluzz' : 'CardReader'} v${d.appVersion || '1.0'}`;
        versionsMap[vLabel] = (versionsMap[vLabel] || 0) + 1;
      }
      sendJson(res, 200, {
        ok: true,
        total: uTree.total,
        provinces: uTree.provinces.map((x) => ({ id: x.id, name: x.name, code: x.code || '', stats: x.stats })),
        pending: devs.filter((d) => d.status === 'pending').length,
        alerts: al.slice(0, 10),
        alertCount: al.filter((a) => !a.ack).length,
        versions: Object.entries(versionsMap).sort((a, b) => b[1] - a[1]),
        commands24h: db.commands.filter((c) => c.createdMs > since24h && visibleKeys.has(c.deviceKey)).length,
        offline: devs.filter((d) => !d.online && !d.maintenance).slice(0, 10)
      }, {}, req);
      return;
    }

    if (pathname === '/api/units' && method === 'GET') {
      sendJson(res, 200, { ok: true, ...computeUnitsTreeForUser(curUser) }, {}, req);
      return;
    }

    if (pathname === '/api/units/auto-import-groups' && method === 'POST') {
      if (!canUserRole(curUser, 'admin')) {
        sendJson(res, 403, { ok: false, message: 'Chỉ Quản trị viên mới được phép tạo cấu trúc đơn vị tự động.' });
        return;
      }
      const body = await readJsonBody(req, res);
      if (!body) return;
      const stats = autoImportExistingGroupsToCmisUnits(curUser, body.autoAssign !== false);
      sendJson(res, 200, {
        ok: true,
        ...stats,
        message: `Đã tự tạo ${stats.createdSchools} trường, ${stats.createdBranches} phân hiệu và gán ${stats.assignedBoxes} TV Box hiện có!`
      });
      return;
    }

    const unitMatch = pathname.match(/^\/api\/units\/(provinces|wards|schools|branches)(?:\/([\w-]+))?$/);
    if (unitMatch) {
      if (!canUserRole(curUser, 'admin')) {
        sendJson(res, 403, { ok: false, message: 'Chỉ Quản trị viên được thêm/sửa/xóa đơn vị.' });
        return;
      }
      const kind = unitMatch[1];
      const id = unitMatch[2];
      const def = CMIS_UNIT_DEFS[kind];
      if (method === 'POST' && !id) {
        const b = await readJsonBody(req, res);
        if (!b) return;
        const item = { id: newEntityId(kind.slice(0, 2)) };
        if (def.parent) {
          item[def.parent[0]] = cleanStr(b[def.parent[0]], 48);
          if (!db[def.parent[1]].some((x) => x.id === item[def.parent[0]])) {
            sendJson(res, 400, { ok: false, message: 'Đơn vị cấp trên không tồn tại.' });
            return;
          }
        }
        for (const f of def.fields) {
          item[f] = (f === 'lat' || f === 'lng') ? cleanOptNum(b[f]) : cleanStr(b[f], 200);
        }
        if (!item.name) {
          sendJson(res, 400, { ok: false, message: 'Cần nhập tên đơn vị.' });
          return;
        }
        db[kind].push(item);
        recordAuditLog(curUser, 'Thêm đơn vị', item.name);
        saveDatabaseNow();
        broadcastAdminOverview();
        sendJson(res, 200, { ok: true, item });
        return;
      }
      const item = db[kind].find((x) => x.id === id);
      if (!item) {
        sendJson(res, 404, { ok: false, message: 'Không tìm thấy đơn vị.' });
        return;
      }
      if (method === 'PUT') {
        const b = await readJsonBody(req, res);
        if (!b) return;
        for (const f of def.fields) {
          if (f in b) item[f] = (f === 'lat' || f === 'lng') ? cleanOptNum(b[f]) : cleanStr(b[f], 200);
        }
        recordAuditLog(curUser, 'Sửa đơn vị', item.name);
        saveDatabaseNow();
        broadcastAdminOverview();
        sendJson(res, 200, { ok: true, item });
        return;
      }
      if (method === 'DELETE') {
        const ch = CMIS_UNIT_CHILD[kind];
        if (ch && db[ch[0]].some((x) => x[ch[1]] === id)) {
          sendJson(res, 400, { ok: false, message: 'Còn đơn vị cấp dưới trực thuộc — vui lòng xóa cấp dưới trước.' });
          return;
        }
        if (kind === 'branches' && Object.values(db.devices).some((d) => d && !d.archived && d.branchId === id)) {
          sendJson(res, 400, { ok: false, message: 'Phân hiệu này đang có Box được gán — hãy gỡ hoặc chuyển Box trước.' });
          return;
        }
        db[kind] = db[kind].filter((x) => x !== item);
        recordAuditLog(curUser, 'Xóa đơn vị', item.name);
        saveDatabaseNow();
        broadcastAdminOverview();
        sendJson(res, 200, { ok: true });
        return;
      }
    }

    if (pathname === '/api/devices' && method === 'GET') {
      let list = getVisibleSanitizedDevices(curUser, true);
      const st = parsedUrl.searchParams.get('status');
      const br = parsedUrl.searchParams.get('branchId');
      const cat = (parsedUrl.searchParams.get('category') || '').toUpperCase();
      const q = (parsedUrl.searchParams.get('q') || '').toLowerCase().replace(/[:\-\s]/g, '');
      if (st) list = list.filter((d) => (st === 'assigned' ? d.status !== 'pending' : d.status === st));
      if (br) list = list.filter((d) => d.branchId === br);
      if (cat === 'TV_BOX' || cat === 'PALUZZ_BOX') list = list.filter((d) => d.deviceCategory === cat);
      if (q) {
        list = list.filter((d) => (
          d.mac + d.name + d.deviceName + d.schoolName + d.branchName + d.schoolGroup + d.ip + d.pairingCode
        ).toLowerCase().replace(/[:\-\s]/g, '').includes(q));
      }
      sendJson(res, 200, { ok: true, devices: list }, {}, req);
      return;
    }

    const cmisDevMatch = pathname.match(/^\/api\/devices\/([^/]+)(\/[a-z-]+)?$/i);
    if (cmisDevMatch) {
      const rawKey = decodeURIComponent(cmisDevMatch[1]);
      const sub = (cmisDevMatch[2] || '').toLowerCase();
      const d = findDeviceByIdOrKey(rawKey, false);
      const v = d ? sanitizeDeviceForAdmin(d) : null;
      if (!d || !v || !isDeviceVisibleToUser(v, curUser, true)) {
        sendJson(res, 404, { ok: false, message: 'Không tìm thấy Box hoặc ngoài phạm vi phân quyền.' });
        return;
      }
      const matchCmdKeys = new Set([d.key, d.deviceId].filter(Boolean));

      if (!sub && method === 'GET') {
        const cmds = db.commands
          .filter((c) => matchCmdKeys.has(c.deviceKey))
          .slice(-35)
          .reverse()
          .map(formatCommandRecordForView);
        sendJson(res, 200, { ok: true, device: v, commands: cmds });
        return;
      }

      if (sub === '/screenshot' && method === 'GET') {
        watchScreenUntil.set(d.deviceId, Date.now() + 12000);
        const ws = deviceSockets.get(d.deviceId);
        const cached = screenshotCache.get(d.deviceId);
        if (ws && !ws.closed && (!cached || Date.now() - cached.capturedAtMs > 1800)) {
          ws.sendJson({ type: 'capture_screenshot_now', watchDurationMs: 12000 });
        }
        if (cached && cached.jpegBuffer) {
          res.writeHead(200, {
            ...BASE_SECURITY_HEADERS,
            'Content-Type': 'image/jpeg',
            'Content-Length': cached.jpegBuffer.length,
            'Cache-Control': 'no-store'
          });
          res.end(cached.jpegBuffer);
          return;
        }
        if (d.lastScreenshot && d.lastScreenshot.b64) {
          const buf = Buffer.from(d.lastScreenshot.b64, 'base64');
          res.writeHead(200, {
            ...BASE_SECURITY_HEADERS,
            'Content-Type': d.lastScreenshot.mime || 'image/jpeg',
            'Content-Length': buf.length,
            'Cache-Control': 'no-store'
          });
          res.end(buf);
          return;
        }
        sendJson(res, 404, { ok: false, message: 'Chưa có ảnh màn hình' });
        return;
      }

      if (sub === '/assign' && method === 'POST') {
        const b = await readJsonBody(req, res);
        if (!b) return;
        const branch = db.branches.find((x) => x.id === b.branchId);
        if (!branch) {
          sendJson(res, 400, { ok: false, message: 'Chưa chọn phân hiệu hợp lệ.' });
          return;
        }
        const ch = resolveDeviceBranchChain({ branchId: branch.id });
        if ((curUser.provinceIds || []).length && (!ch.province || !curUser.provinceIds.includes(ch.province.id))) {
          sendJson(res, 403, { ok: false, message: 'Phân hiệu nằm ngoài phạm vi Tỉnh/Thành được giao.' });
          return;
        }
        const name = cleanStr(b.name, 60).toUpperCase();
        if (!name) {
          sendJson(res, 400, { ok: false, message: 'Cần đặt tên quản lý cho Box.' });
          return;
        }
        if (Object.values(db.devices).some((x) => x && x !== d && !x.archived && String(x.name || '').toUpperCase() === name)) {
          sendJson(res, 400, { ok: false, message: `Tên "${name}" đã được dùng cho một Box khác.` });
          return;
        }
        if (b.replaceKey) {
          const oldDev = findDeviceByIdOrKey(b.replaceKey, false);
          if (oldDev && oldDev !== d) {
            oldDev.archived = true;
            oldDev.branchId = null;
          }
        }
        const beforeBranch = d.branchId;
        const locationStr = cleanStr(b.location, 80);
        const groupTitle = ch.school ? `${ch.school.name} - ${branch.name}` : branch.name;
        Object.assign(d, {
          branchId: branch.id,
          name,
          location: locationStr,
          allowReset: b.allowReset !== false,
          scannerIps: Array.isArray(b.scannerIps) ? b.scannerIps.map((x) => cleanStr(x, 64)).filter(Boolean).slice(0, 24) : [],
          assignedMs: Date.now(),
          approved: true
        });
        // Đồng bộ tên Box & Nhóm Trường/Phân hiệu xuống thẳng TV Box qua WebSocket / DesiredState!
        applyDesiredConfigModification(d, {
          deviceName: name,
          schoolGroup: groupTitle,
          customTag: locationStr || d.customTag || '',
          keepExistingPassword: true,
          connectNow: false
        });
        pushDesiredConfigToDeviceNow(d);
        recordAuditLog(
          curUser,
          beforeBranch ? 'Chuyển Box sang phân hiệu khác' : 'Gán Box vào phân hiệu',
          `${name} (${v.mac})`,
          `${ch.school ? ch.school.name : ''} › ${branch.name}`
        );
        saveDatabaseNow();
        broadcastAdminOverview();
        sendJson(res, 200, { ok: true, device: sanitizeDeviceForAdmin(d) });
        return;
      }

      if (sub === '/unassign' && method === 'POST') {
        recordAuditLog(curUser, 'Gỡ gán Box khỏi phân hiệu', `${d.name || d.deviceName} (${v.mac})`);
        d.branchId = null;
        saveDatabaseNow();
        broadcastAdminOverview();
        sendJson(res, 200, { ok: true });
        return;
      }

      if (sub === '/maintenance' && method === 'POST') {
        const b = await readJsonBody(req, res);
        if (!b) return;
        d.maintenance = Boolean(b.on);
        recordAuditLog(curUser, d.maintenance ? 'Bật chế độ bảo trì' : 'Tắt chế độ bảo trì', d.name || d.deviceName || v.mac);
        saveDatabaseNow();
        broadcastAdminOverview();
        sendJson(res, 200, { ok: true, maintenance: d.maintenance });
        return;
      }

      if (sub === '/archive' && method === 'POST') {
        if (!canUserRole(curUser, 'admin')) {
          sendJson(res, 403, { ok: false, message: 'Chỉ Quản trị viên được lưu trữ Box.' });
          return;
        }
        d.archived = true;
        d.branchId = null;
        recordAuditLog(curUser, 'Lưu trữ Box', d.name || d.deviceName || v.mac);
        saveDatabaseNow();
        broadcastAdminOverview();
        sendJson(res, 200, { ok: true });
        return;
      }

      if (sub === '/commands' && method === 'GET') {
        const cmds = db.commands
          .filter((c) => matchCmdKeys.has(c.deviceKey))
          .slice(-40)
          .reverse()
          .map(formatCommandRecordForView);
        sendJson(res, 200, { ok: true, commands: cmds });
        return;
      }

      if (sub === '/commands' && method === 'POST') {
        const b = await readJsonBody(req, res);
        if (!b) return;
        const outcome = await executeUnifiedCmisAction(curUser, d, cleanStr(b.action, 48), b);
        broadcastAdminOverview();
        sendJson(res, outcome.status, outcome.json);
        return;
      }
    }

    if (pathname === '/api/commands' && method === 'GET') {
      const visibleKeys = new Set(getVisibleSanitizedDevices(curUser, true).flatMap((x) => [x.key, x.deviceId]));
      const list = db.commands
        .filter((c) => visibleKeys.has(c.deviceKey))
        .slice(-300)
        .reverse()
        .map(formatCommandRecordForView);
      sendJson(res, 200, { ok: true, commands: list }, {}, req);
      return;
    }

    if (pathname === '/api/diagnostics/errors' && method === 'GET') {
      const diag = collectUnifiedSystemDiagnostics(curUser, {
        q: parsedUrl.searchParams.get('q') || '',
        source: parsedUrl.searchParams.get('source') || '',
        level: parsedUrl.searchParams.get('level') || '',
        provinceId: parsedUrl.searchParams.get('provinceId') || '',
        category: parsedUrl.searchParams.get('category') || '',
        showAck: parsedUrl.searchParams.get('showAck') || ''
      });
      if ((parsedUrl.searchParams.get('format') || '').toLowerCase() === 'csv') {
        const stamp = getVnDateAndHm().dateKey.replace(/-/g, '');
        const csvBuf = buildDiagnosticsCsvBuffer(diag.items);
        res.writeHead(200, {
          ...BASE_SECURITY_HEADERS,
          'Content-Type': 'text/csv; charset=utf-8',
          'Content-Length': csvBuf.length,
          'Cache-Control': 'no-store',
          'Content-Disposition': `attachment; filename="cmis_chan_doan_loi_${stamp}.csv"`
        });
        res.end(csvBuf);
        return;
      }
      sendJson(res, 200, { ok: true, ...diag }, {}, req);
      return;
    }

    if (pathname === '/api/diagnostics/ack-bulk' && method === 'POST') {
      const body = await readJsonBody(req, res);
      if (!body) return;
      const ids = Array.isArray(body.ids) ? body.ids.map((x) => String(x || '').trim()).filter(Boolean).slice(0, 500) : [];
      const nowAck = Date.now();
      for (const id of ids) {
        db.acks[id] = { by: curUser.name || curUser.username, atMs: nowAck };
      }
      recordAuditLog(curUser, 'Xác nhận hàng loạt cảnh báo / lỗi', `${ids.length} mục`);
      saveDatabaseNow();
      broadcastAdminOverview();
      sendJson(res, 200, { ok: true, ackedCount: ids.length, message: `Đã đánh dấu xác nhận ${ids.length} mục sự cố.` });
      return;
    }

    if (pathname === '/api/diagnostics/clear-server-errors' && method === 'POST') {
      if (!canUserRole(curUser, 'admin')) {
        sendJson(res, 403, { ok: false, message: 'Chỉ Quản trị viên (Admin) được xóa lịch sử lỗi nội bộ Server.' });
        return;
      }
      const clearedSrv = Array.isArray(db.serverErrors) ? db.serverErrors.length : 0;
      db.serverErrors = [];
      db.fleetEvents = (Array.isArray(db.fleetEvents) ? db.fleetEvents : []).filter((ev) => ev && ev.level !== 'ERROR' && ev.level !== 'WARN');
      recordAuditLog(curUser, 'Dọn lịch sử log lỗi máy chủ', `${clearedSrv} bản ghi`);
      saveDatabaseNow();
      broadcastAdminOverview();
      sendJson(res, 200, { ok: true, message: 'Đã dọn sạch lịch sử log lỗi cũ trên máy chủ.' });
      return;
    }

    if (pathname === '/api/alerts' && method === 'GET') {
      const alerts = computeActiveAlertsForUser(curUser);
      scheduleSaveDatabase();
      sendJson(res, 200, { ok: true, alerts }, {}, req);
      return;
    }

    const alertAckMatch = pathname.match(/^\/api\/alerts\/(.+)\/ack$/);
    if (alertAckMatch && method === 'POST') {
      const alertId = decodeURIComponent(alertAckMatch[1]);
      db.acks[alertId] = { by: curUser.name || curUser.username, atMs: Date.now() };
      recordAuditLog(curUser, 'Xác nhận đã nắm cảnh báo', alertId);
      saveDatabaseNow();
      broadcastAdminOverview();
      sendJson(res, 200, { ok: true });
      return;
    }

    // Quản trị người dùng, nhật ký thao tác & mã kết nối CMIS (Yêu cầu quyền Admin)
    if (pathname.startsWith('/api/users') || pathname.startsWith('/api/settings') || pathname === '/api/audit') {
      if (!canUserRole(curUser, 'admin')) {
        sendJson(res, 403, { ok: false, message: 'Chỉ Quản trị viên (Admin) được truy cập mục này.' });
        return;
      }

      if (pathname === '/api/audit' && method === 'GET') {
        sendJson(res, 200, { ok: true, audit: (db.audit || []).slice(-300).reverse() }, {}, req);
        return;
      }

      if (pathname === '/api/users' && method === 'GET') {
        ensureCmisAndUsersStructure();
        sendJson(res, 200, { ok: true, users: db.users.map(publicUserView) });
        return;
      }

      if (pathname === '/api/users' && method === 'POST') {
        const b = await readJsonBody(req, res);
        if (!b) return;
        const username = cleanStr(b.username, 40).toLowerCase();
        if (!/^[a-z0-9._-]{3,40}$/.test(username)) {
          sendJson(res, 400, { ok: false, message: 'Tên đăng nhập 3–40 ký tự: chữ thường, số, dấu chấm, gạch ngang/dưới.' });
          return;
        }
        if (db.users.some((x) => x.username === username)) {
          sendJson(res, 400, { ok: false, message: 'Tên đăng nhập này đã tồn tại.' });
          return;
        }
        const pw = String(b.password || '');
        if (pw.length < 6) {
          sendJson(res, 400, { ok: false, message: 'Mật khẩu tạm cần ít nhất 6 ký tự.' });
          return;
        }
        const newUser = {
          id: newEntityId('u'),
          username,
          name: cleanStr(b.name, 80) || username,
          role: ROLE_RANK[b.role] ? b.role : 'viewer',
          provinceIds: Array.isArray(b.provinceIds) ? b.provinceIds.map(String).slice(0, 64) : [],
          passwordHash: hashPasswordScrypt(pw),
          mustChangePassword: Boolean(b.mustChangePassword !== false),
          active: true,
          createdMs: Date.now(),
          lastLoginMs: 0
        };
        db.users.push(newUser);
        recordAuditLog(curUser, 'Tạo tài khoản người dùng', `${username} (${newUser.role})`);
        saveDatabaseNow();
        sendJson(res, 200, { ok: true, user: publicUserView(newUser) });
        return;
      }

      const userIdMatch = pathname.match(/^\/api\/users\/([\w-]+)$/);
      if (userIdMatch) {
        const targetUser = db.users.find((x) => x.id === userIdMatch[1]);
        if (!targetUser) {
          sendJson(res, 404, { ok: false, message: 'Không tìm thấy tài khoản.' });
          return;
        }
        if (method === 'PUT') {
          const b = await readJsonBody(req, res);
          if (!b) return;
          if (targetUser.id === curUser.id && ((b.role && b.role !== 'admin') || b.active === false)) {
            sendJson(res, 400, { ok: false, message: 'Không thể tự hạ quyền hoặc tự khóa tài khoản đang đăng nhập.' });
            return;
          }
          if (b.name != null) targetUser.name = cleanStr(b.name, 80) || targetUser.username;
          if (ROLE_RANK[b.role]) targetUser.role = b.role;
          if (Array.isArray(b.provinceIds)) targetUser.provinceIds = b.provinceIds.map(String).slice(0, 64);
          if (typeof b.active === 'boolean') {
            targetUser.active = b.active;
            if (!b.active) {
              for (const [tok, s] of adminSessions.entries()) {
                if (s.userId === targetUser.id || s.username === targetUser.username) adminSessions.delete(tok);
              }
              syncPersistedSessionsToDb();
            }
          }
          if (b.password) {
            if (String(b.password).length < 6) {
              sendJson(res, 400, { ok: false, message: 'Mật khẩu mới cần ít nhất 6 ký tự.' });
              return;
            }
            targetUser.passwordHash = hashPasswordScrypt(String(b.password));
            targetUser.mustChangePassword = Boolean(b.mustChangePassword !== false);
            if (targetUser.username === db.admin.username) {
              db.admin.passwordHash = targetUser.passwordHash;
              db.admin.mustChangeDefaultPassword = targetUser.mustChangePassword;
            }
          }
          recordAuditLog(curUser, 'Cập nhật tài khoản', targetUser.username);
          saveDatabaseNow();
          sendJson(res, 200, { ok: true, user: publicUserView(targetUser) });
          return;
        }
        if (method === 'DELETE') {
          if (targetUser.id === curUser.id) {
            sendJson(res, 400, { ok: false, message: 'Không thể xóa tài khoản của chính mình.' });
            return;
          }
          db.users = db.users.filter((x) => x !== targetUser);
          for (const [tok, s] of adminSessions.entries()) {
            if (s.userId === targetUser.id || s.username === targetUser.username) adminSessions.delete(tok);
          }
          syncPersistedSessionsToDb();
          recordAuditLog(curUser, 'Xóa tài khoản', targetUser.username);
          saveDatabaseNow();
          sendJson(res, 200, { ok: true });
          return;
        }
      }

      if (pathname === '/api/settings' && method === 'GET') {
        sendJson(res, 200, {
          ok: true,
          settings: {
            primaryDomain: db.settings.primaryDomain || PRIMARY_DOMAIN,
            heartbeatSeconds: getHeartbeatSeconds(),
            enrollmentKey: db.settings.enrollmentKey,
            agentKeys: (db.settings.agentKeys || []).map((k) => ({
              id: k.id,
              label: k.label,
              key: k.key,
              createdMs: k.createdMs
            }))
          }
        });
        return;
      }

      if (pathname === '/api/settings' && method === 'PUT') {
        const b = await readJsonBody(req, res);
        if (!b) return;
        if (b.heartbeatSeconds != null) {
          db.settings.heartbeatSeconds = Math.min(600, Math.max(5, Number(b.heartbeatSeconds) || 30));
        }
        if (typeof b.primaryDomain === 'string' && b.primaryDomain.trim()) {
          db.settings.primaryDomain = cleanStr(b.primaryDomain, 80);
        }
        recordAuditLog(curUser, 'Cập nhật cài đặt CMIS', `Heartbeat ${db.settings.heartbeatSeconds}s`);
        saveDatabaseNow();
        broadcastAdminOverview();
        sendJson(res, 200, { ok: true, heartbeatSeconds: getHeartbeatSeconds() });
        return;
      }

      if (pathname === '/api/settings/agent-keys' && method === 'POST') {
        const b = await readJsonBody(req, res);
        if (!b) return;
        const k = {
          id: newEntityId('k'),
          label: cleanStr(b.label, 60) || 'Mã kết nối CMIS',
          key: 'cmis-' + crypto.randomBytes(12).toString('base64url'),
          createdMs: Date.now()
        };
        db.settings.agentKeys.push(k);
        recordAuditLog(curUser, 'Tạo mã kết nối Box mới', k.label);
        saveDatabaseNow();
        broadcastAdminOverview();
        sendJson(res, 200, { ok: true, key: k });
        return;
      }

      const delKeyMatch = pathname.match(/^\/api\/settings\/agent-keys\/([\w-]+)$/);
      if (delKeyMatch && method === 'DELETE') {
        if ((db.settings.agentKeys || []).length <= 1) {
          sendJson(res, 400, { ok: false, message: 'Cần giữ lại ít nhất 1 mã kết nối hệ thống.' });
          return;
        }
        db.settings.agentKeys = db.settings.agentKeys.filter((k) => k.id !== delKeyMatch[1]);
        recordAuditLog(curUser, 'Thu hồi mã kết nối Box', delKeyMatch[1]);
        saveDatabaseNow();
        broadcastAdminOverview();
        sendJson(res, 200, { ok: true });
        return;
      }

      if (pathname === '/api/settings/seed-demo' && method === 'POST') {
        const stats = seedCmisDemoData(true);
        recordAuditLog(curUser, 'Tạo dữ liệu mẫu Demo 6 tỉnh', `${stats.branches} phân hiệu, ${stats.boxes} box`);
        sendJson(res, 200, { ok: true, ...stats, message: `Đã khởi tạo dữ liệu mẫu (${stats.branches} phân hiệu, ${stats.boxes} Box) để trải nghiệm đầy đủ Sơ đồ & Bản đồ!` });
        return;
      }

      if (pathname === '/api/settings/clear-demo' && method === 'POST') {
        const stats = clearCmisDemoData(curUser);
        sendJson(res, 200, { ok: true, ...stats, message: `Đã dọn sạch ${stats.removedBoxes} Box dữ liệu mẫu Demo.` });
        return;
      }
    }
  }

  // 4. Toàn bộ API Quản Trị (/api/admin/* & /api/auth/change-password) — KIỂM TRA PHÂN QUYỀN RBAC
  if (pathname.startsWith('/api/admin') || pathname === '/api/auth/change-password') {
    const adminSess = extractAdminSession(req);
    if (!adminSess) {
      sendJson(res, 401, { ok: false, error: 'AUTH_REQUIRED', message: 'Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.' });
      return;
    }

    if (method === 'POST' && pathname === '/api/auth/change-password') {
      const body = await readJsonBody(req, res);
      if (!body) return;
      const currentPassword = String(body.currentPassword || body.current || '');
      const newPassword = String(body.newPassword || body.next || '');
      const newUsername = String(body.newUsername || adminSess.user.username).trim().toLowerCase();
      if (!verifyPasswordScrypt(currentPassword, adminSess.user.passwordHash)) {
        sendJson(res, 400, { ok: false, message: 'Mật khẩu hiện tại không đúng.' });
        return;
      }
      if (newPassword.length < 6) {
        sendJson(res, 400, { ok: false, message: 'Mật khẩu mới phải có ít nhất 6 ký tự.' });
        return;
      }
      const nextHash = hashPasswordScrypt(newPassword);
      if (newUsername && newUsername !== adminSess.user.username && !db.users.some((u) => u !== adminSess.user && u.username === newUsername)) {
        if (adminSess.user.username === db.admin.username) db.admin.username = newUsername;
        adminSess.user.username = newUsername;
      }
      adminSess.user.passwordHash = nextHash;
      adminSess.user.mustChangePassword = false;
      if (adminSess.user.username === db.admin.username || adminSess.user.id === 'u_root_admin') {
        db.admin.passwordHash = nextHash;
        db.admin.mustChangeDefaultPassword = false;
        db.admin.updatedAtMs = Date.now();
      }
      recordAuditLog(adminSess.user, 'Đổi mật khẩu tài khoản');
      saveDatabaseNow();
      sendJson(res, 200, { ok: true, user: publicUserView(adminSess.user), message: 'Đã cập nhật mật khẩu thành công.' });
      return;
    }

    // Phân quyền RBAC cho nhóm /api/admin/*
    const isViewerAllowed = (
      (method === 'GET' && (pathname === '/api/admin/overview' || pathname === '/api/admin/devices/export-csv')) ||
      (method === 'GET' && /^\/api\/admin\/devices\/[^/]+(?:\/screenshot)?$/i.test(pathname)) ||
      (method === 'POST' && /^\/api\/admin\/devices\/[^/]+\/watch$/i.test(pathname))
    );
    const isOperatorAllowed = (
      isViewerAllowed ||
      (method === 'POST' && (pathname === '/api/admin/pair' || pathname === '/api/admin/batch')) ||
      /^\/api\/admin\/devices\/[^/]+\/(classify|config|command|offline-cards-csv)$/i.test(pathname)
    );
    if (!isViewerAllowed && !canUserRole(adminSess.user, 'operator')) {
      sendJson(res, 403, { ok: false, message: 'Tài khoản Chỉ xem (Viewer) không được phép điều khiển hoặc thay đổi cấu hình.' });
      return;
    }
    if (!isOperatorAllowed && !canUserRole(adminSess.user, 'admin')) {
      sendJson(res, 403, { ok: false, message: 'Chỉ Quản trị viên (Admin) mới được phép thay đổi cài đặt máy chủ.' });
      return;
    }

    if (method === 'GET' && pathname === '/api/admin/overview') {
      sendJson(res, 200, buildAdminOverviewPayload(adminSess.user), {}, req);
      return;
    }

    if (method === 'GET' && pathname === '/api/admin/backups/list') {
      sendJson(res, 200, { ok: true, backups: listLocalBackups() });
      return;
    }

    if (method === 'POST' && pathname === '/api/admin/backups/create') {
      const snapRes = writeLocalAutoBackup('manual', true);
      broadcastAdminOverview();
      sendJson(res, snapRes.ok ? 200 : 500, {
        ...snapRes,
        backups: listLocalBackups()
      });
      return;
    }

    if (method === 'GET' && pathname === '/api/admin/backups/download') {
      const rawName = String(parsedUrl.searchParams.get('name') || '').trim();
      const targetPath = resolveSafeBackupFilePath(rawName);
      if (!targetPath || !fs.existsSync(targetPath)) {
        sendJson(res, 404, { ok: false, message: 'Không tìm thấy bản sao lưu yêu cầu trên máy chủ.' });
        return;
      }
      const buf = fs.readFileSync(targetPath);
      res.writeHead(200, {
        ...BASE_SECURITY_HEADERS,
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Length': buf.length,
        'Cache-Control': 'no-store',
        'Content-Disposition': `attachment; filename="${rawName}"`
      });
      res.end(buf);
      return;
    }

    if (method === 'POST' && pathname === '/api/admin/backups/restore-local') {
      const body = await readJsonBody(req, res);
      if (!body) return;
      const rawName = String(body.name || '').trim();
      const targetPath = resolveSafeBackupFilePath(rawName);
      if (!targetPath || !fs.existsSync(targetPath)) {
        sendJson(res, 404, { ok: false, message: 'Không tìm thấy bản sao lưu cần khôi phục trên máy chủ.' });
        return;
      }
      const parsedSnap = tryReadAndParseJson(targetPath);
      if (!parsedSnap) {
        sendJson(res, 400, { ok: false, message: 'Tệp sao lưu bị hỏng hoặc sai định dạng JSON.' });
        return;
      }
      if (!rawName.includes('pre-restore')) {
        writeLocalAutoBackup('pre-restore', true);
      }
      const mode = String(body.mode || 'merge').toLowerCase();
      const restoreOutcome = applyBackupSnapshotToDatabase(parsedSnap, mode, body.restoreSettings !== false);
      if (!restoreOutcome.ok) {
        sendJson(res, 400, restoreOutcome);
        return;
      }
      appendFleetEvent(
        'SUCCESS',
        'Khôi phục bản sao lưu cục bộ trên Server',
        `Đã nạp bản sao lưu "${rawName}" (chế độ ${mode === 'replace' ? 'Thay thế toàn phần' : 'Gộp an toàn'} • ${restoreOutcome.importedCount} thiết bị).`
      );
      saveDatabaseNow();
      broadcastAdminOverview();
      sendJson(res, 200, {
        ok: true,
        importedCount: restoreOutcome.importedCount,
        message: `Đã khôi phục thành công ${restoreOutcome.importedCount} thiết bị từ bản "${rawName}"!`,
        overview: buildAdminOverviewPayload()
      }, {}, req);
      return;
    }

    if (method === 'GET' && pathname === '/api/admin/backup/export') {
      const stamp = getVnDateAndHm().dateKey.replace(/-/g, '');
      const snapshot = buildBackupSnapshotObject('manual-export');
      const buf = Buffer.from(JSON.stringify(snapshot, null, 2), 'utf8');
      res.writeHead(200, {
        ...BASE_SECURITY_HEADERS,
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
      writeLocalAutoBackup('pre-restore', true);
      const mode = String(body.mode || 'merge').toLowerCase();
      const restoreOutcome = applyBackupSnapshotToDatabase(incoming, mode, body.restoreSettings !== false);
      if (!restoreOutcome.ok) {
        sendJson(res, 400, restoreOutcome);
        return;
      }
      appendFleetEvent(
        'SUCCESS',
        'Khôi phục dữ liệu từ tệp sao lưu tải lên',
        `Đã khôi phục ${restoreOutcome.importedCount} thiết bị (chế độ ${mode === 'replace' ? 'Thay thế' : 'Gộp'}).`
      );
      saveDatabaseNow();
      broadcastAdminOverview();
      sendJson(res, 200, {
        ok: true,
        importedCount: restoreOutcome.importedCount,
        message: `Đã khôi phục thành công ${restoreOutcome.importedCount} thiết bị vào Web Tổng (đã tự lưu bản an toàn trước khi nạp).`,
        overview: buildAdminOverviewPayload()
      }, {}, req);
      return;
    }

    if (method === 'GET' && pathname === '/api/admin/devices/export-csv') {
      const stamp = new Date().toISOString().slice(0, 10).replace(/-/g, '');
      const list = buildAdminOverviewPayload(adminSess.user).devices || [];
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
      if (typeof body.mdnsHostName === 'string' && body.mdnsHostName.trim()) {
        db.settings.mdnsHostName = sanitizeMdnsHostName(body.mdnsHostName);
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
      }, {}, req);
      return;
    }

    if (method === 'POST' && pathname === '/api/admin/tunnel') {
      const body = await readJsonBody(req, res);
      if (!body) return;
      const act = String(body.action || '').toLowerCase();
      if (act === 'install_binary') {
        const dlRes = await downloadAndInstallCloudflaredBinary();
        sendJson(res, dlRes.ok ? 200 : 400, {
          ...dlRes,
          overview: buildAdminOverviewPayload()
        });
        return;
      }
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

    if (method === 'POST' && pathname === '/api/admin/schedules') {
      const body = await readJsonBody(req, res);
      if (!body) return;
      const act = String(body.action || 'save').toLowerCase();
      if (!db.settings.schedules || typeof db.settings.schedules !== 'object') {
        db.settings.schedules = { lastRunByJob: {} };
      }
      const sch = db.settings.schedules;
      if (typeof body.morningSyncEnabled === 'boolean') sch.morningSyncEnabled = body.morningSyncEnabled;
      if (typeof body.morningSyncTime === 'string') sch.morningSyncTime = normalizeHmTime(body.morningSyncTime, '05:45');
      if (typeof body.nightlyOtaEnabled === 'boolean') sch.nightlyOtaEnabled = body.nightlyOtaEnabled;
      if (typeof body.nightlyOtaTime === 'string') sch.nightlyOtaTime = normalizeHmTime(body.nightlyOtaTime, '02:30');
      if (typeof body.dailyReportEnabled === 'boolean') sch.dailyReportEnabled = body.dailyReportEnabled;
      if (typeof body.dailyReportTime === 'string') sch.dailyReportTime = normalizeHmTime(body.dailyReportTime, '18:00');
      saveDatabaseNow();
      broadcastAdminOverview();

      if (act === 'run_now') {
        const jobId = String(body.jobId || '').trim();
        const runRes = await executeScheduledJobNow(jobId, true);
        broadcastAdminOverview();
        sendJson(res, runRes.ok ? 200 : 400, {
          ...runRes,
          schedules: getSanitizedSchedulesConfig()
        });
        return;
      }

      sendJson(res, 200, {
        ok: true,
        message: 'Đã lưu lịch trình tự động vận hành 24/7 cho toàn hệ thống!',
        schedules: getSanitizedSchedulesConfig()
      });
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
        targetDevices = targetIds.map((id) => findDeviceByIdOrKey(id, false)).filter(Boolean);
      } else if (schoolFilter && op !== 'classify') {
        targetDevices = Object.values(db.devices).filter((d) => resolveEffectiveGroup(d) === schoolFilter || (d.schoolGroup || '') === schoolFilter);
      }

      if (categoryFilter === 'TV_BOX' || categoryFilter === 'PALUZZ_BOX') {
        const wantedCat = categoryFilter === 'TV_BOX' ? 'TV_BOX' : 'PALUZZ_BOX';
        targetDevices = targetDevices.filter(
          (d) => normalizeDeviceCategory(d.deviceCategory || (d.reportedStatus && d.reportedStatus.deviceCategory), d.deviceId) === wantedCat
        );
      }
      targetDevices = targetDevices.filter((d) => d && !d.archived && isDeviceVisibleToUser(sanitizeDeviceForAdmin(d), adminSess.user, true));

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
      const rawDeviceParam = decodeURIComponent(devMatch[1]);
      const subAction = (devMatch[2] || '').toLowerCase();
      const dev = findDeviceByIdOrKey(rawDeviceParam, false);
      if (!dev) {
        sendJson(res, 404, { ok: false, message: `Không tìm thấy TV Box (${rawDeviceParam}).` });
        return;
      }
      if (!isDeviceVisibleToUser(sanitizeDeviceForAdmin(dev), adminSess.user, true)) {
        sendJson(res, 403, { ok: false, message: 'TV Box nằm ngoài phạm vi Tỉnh/Thành được phân quyền.' });
        return;
      }
      const deviceId = dev.deviceId;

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
        writeLocalAutoBackup('pre-delete', true);
        const removedName = dev.name || dev.deviceName || deviceId;
        const ws = deviceSockets.get(deviceId) || deviceSockets.get(dev.key);
        if (ws) ws.close();
        deviceSockets.delete(deviceId);
        if (dev.key) deviceSockets.delete(dev.key);
        screenshotCache.delete(deviceId);
        if (dev.key) screenshotCache.delete(dev.key);
        for (const [k, v] of Object.entries(db.devices)) {
          if (v === dev || k === deviceId || (dev.key && k === dev.key)) {
            delete db.devices[k];
          }
        }
        recordAuditLog(adminSess.user, 'Xóa thiết bị khỏi danh sách', `${removedName} (${deviceId})`);
        appendFleetEvent('WARN', 'Xóa thiết bị khỏi danh sách quản lý', `Đã xóa "${removedName}" (${deviceId}) — đã tự lưu bản sao lưu dự phòng trước khi xóa.`);
        saveDatabaseNow();
        broadcastAdminOverview();
        sendJson(res, 200, { ok: true, message: `Đã xóa "${removedName}" khỏi danh sách quản lý (đã tự lưu bản sao lưu an toàn).` });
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
    const dev = findDeviceByIdOrKey(deviceId, false);
    const canonicalDevId = dev ? dev.deviceId : deviceId;
    const ws = deviceSockets.get(canonicalDevId) || deviceSockets.get(deviceId);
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
        `function rw(u){if(typeof u!=='string')return u;if(u.indexOf('/api/')===0)return BASE+u;if(u.indexOf('api/')===0)return BASE+'/'+u;return u;}` +
        `function rwIn(i){if(typeof i==='string')return rw(i);if(i&&typeof i.url==='string'){try{var u=new URL(i.url,location.href);if(u.origin===location.origin&&u.pathname.indexOf('/api/')===0)return new Request(BASE+u.pathname+u.search,i);}catch(_){}}return i;}` +
        `var of=window.fetch;window.fetch=function(i,init){return of.call(this,rwIn(i),init);};` +
        `if(window.XMLHttpRequest){var xo=XMLHttpRequest.prototype.open;XMLHttpRequest.prototype.open=function(m,u){var a=Array.prototype.slice.call(arguments);a[1]=rw(u);return xo.apply(this,a);};}` +
        `var oo=window.open;window.open=function(u,t,f){return oo.call(this,rw(u),t,f);};` +
        `if(window.WebSocket){var OWS=window.WebSocket;window.WebSocket=function(url,pr){` +
        `try{var s=String(url||'');var u=new URL(s,location.href);if(u.pathname==='/ws'||u.pathname==='/api/ws'){u.pathname=BASE+'/ws';s=u.toString();}}catch(_){}` +
        `return pr!==undefined?new OWS(s,pr):new OWS(s);};window.WebSocket.prototype=OWS.prototype;` +
        `window.WebSocket.CONNECTING=0;window.WebSocket.OPEN=1;window.WebSocket.CLOSING=2;window.WebSocket.CLOSED=3;}` +
        `var d=Object.getOwnPropertyDescriptor(HTMLImageElement.prototype,'src');` +
        `if(d&&d.set){Object.defineProperty(HTMLImageElement.prototype,'src',{get:d.get,set:function(v){d.set.call(this,rw(v));}});}` +
        `document.addEventListener('click',function(e){var a=e.target&&e.target.closest?e.target.closest('a[href]'):null;if(a){var h=a.getAttribute('href')||'';if(h.indexOf('/api/')===0)a.setAttribute('href',BASE+h);else if(h.indexOf('api/')===0)a.setAttribute('href',BASE+'/'+h);}},true);` +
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
    ws.adminUser = sess.user;
    adminSockets.add(ws);
    ws.sendJson({ type: 'overview', data: buildAdminOverviewPayload(ws.adminUser) });

    ws.onMessage = async (raw) => {
      if (typeof raw !== 'string') return;
      try {
        const msg = JSON.parse(raw);
        if (msg.type === 'ping') {
          ws.sendJson({ type: 'pong', ts: Date.now() });
        } else if (msg.type === 'watch_device' && msg.deviceId) {
          const d = findDeviceByIdOrKey(String(msg.deviceId), false);
          if (!d || !isDeviceVisibleToUser(sanitizeDeviceForAdmin(d), ws.adminUser, true)) return;
          const id = d.deviceId;
          watchScreenUntil.set(id, Date.now() + 14000);
          const devWs = deviceSockets.get(id);
          if (devWs && !devWs.closed) {
            devWs.sendJson({ type: 'capture_screenshot_now', watchDurationMs: 14000 });
          }
        } else if (msg.type === 'watch_wall' && Array.isArray(msg.deviceIds)) {
          const nowWall = Date.now();
          const ids = msg.deviceIds.slice(0, 36).map((x) => String(x || '').trim()).filter(Boolean);
          for (const rawId of ids) {
            const d = findDeviceByIdOrKey(rawId, false);
            if (!d || !isDeviceVisibleToUser(sanitizeDeviceForAdmin(d), ws.adminUser, true)) continue;
            const id = d.deviceId;
            watchScreenUntil.set(id, nowWall + 14000);
            const devWs = deviceSockets.get(id);
            const cached = screenshotCache.get(id);
            if (devWs && !devWs.closed && (!cached || (nowWall - cached.capturedAtMs) > 2500)) {
              devWs.sendJson({ type: 'capture_screenshot_now', watchDurationMs: 14000 });
            }
          }
        } else if (msg.type === 'unwatch_device' && msg.deviceId) {
          const d = findDeviceByIdOrKey(String(msg.deviceId), false);
          watchScreenUntil.delete(d ? d.deviceId : String(msg.deviceId));
        } else if (msg.type === 'admin_cmd' && msg.deviceId && msg.reqId) {
          if (!canUserRole(ws.adminUser, 'operator')) {
            ws.sendJson({ type: 'admin_cmd_res', reqId: msg.reqId, result: { ok: false, message: 'Tài khoản Chỉ xem (Viewer) không có quyền điều khiển thiết bị.' } });
            return;
          }
          const dev = findDeviceByIdOrKey(String(msg.deviceId), false);
          if (!dev || !isDeviceVisibleToUser(sanitizeDeviceForAdmin(dev), ws.adminUser, true)) {
            ws.sendJson({ type: 'admin_cmd_res', reqId: msg.reqId, result: { ok: false, message: 'Không tìm thấy thiết bị hoặc ngoài phạm vi phân quyền.' } });
            return;
          }
          const id = dev.deviceId;
          const cmdType = String(msg.commandType || 'action');
          const payload = msg.payload || {};
          recordAuditLog(ws.adminUser, `Điều khiển trực tiếp (${cmdType})`, dev.name || dev.deviceName || id);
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
    const rawWsDevId = decodeURIComponent(remoteWsMatch[1]);
    const dev = findDeviceByIdOrKey(rawWsDevId, false);
    const deviceId = dev ? dev.deviceId : rawWsDevId;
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
<html lang="vi" data-theme="light">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover">
  <title>CMIS · Trung Tâm Giám Sát &amp; Điều Khiển Thiết Bị (cmis.io.vn)</title>
  <link rel="icon" href="/favicon.svg" type="image/svg+xml">
  <link rel="stylesheet" href="https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.min.css">
  <script src="https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.min.js" defer></script>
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
      --shadow-card: none;
      --shadow-elevated: 0 4px 12px rgba(2, 6, 23, 0.25);
      --scroll-track: #0d1525;
      --scroll-thumb: #2b3e5e;
      --radius: 14px;
      --radius-sm: 9px;
      --focus-ring: #60a5fa;
      color-scheme: dark;
    }
    html[data-theme="light"] {
      --bg: #f3f6fb;
      --bg-accent: radial-gradient(1200px 420px at 15% -10%, rgba(37, 99, 235, 0.065), transparent 60%), radial-gradient(900px 380px at 88% -12%, rgba(13, 148, 136, 0.055), transparent 58%);
      --surface: #ffffff;
      --surface-glass: rgba(255, 255, 255, 0.92);
      --surface-2: #f8fafd;
      --surface-hover: #eef4fc;
      --border: #dfe7f2;
      --border-strong: #9fb7d8;
      --text: #0f172a;
      --text-muted: #475569;
      --primary: #2563eb;
      --primary-hover: #1d4ed8;
      --primary-soft: #e6effe;
      --accent: #0d9488;
      --accent-hover: #0f766e;
      --danger: #dc2626;
      --ok-bg: #ecfdf5;
      --ok-border: #86efac;
      --ok-text: #15803d;
      --warn-bg: #fffbeb;
      --warn-border: #fcd34d;
      --warn-text: #b45309;
      --err-bg: #fef2f2;
      --err-border: #fca5a5;
      --err-text: #b91c1c;
      --info-bg: #f0f9ff;
      --info-border: #7dd3fc;
      --info-text: #0369a1;
      --shadow-card: none;
      --shadow-elevated: 0 4px 12px rgba(15, 23, 42, 0.08);
      --scroll-track: #edf2f9;
      --scroll-thumb: #b9cbe3;
      --focus-ring: #2563eb;
      color-scheme: light;
    }
    *, *::before, *::after { box-sizing: border-box; animation: none !important; transition: none !important; }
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
      color: var(--text);
      line-height: 1.5;
      -webkit-font-smoothing: antialiased;
    }
    button, input, select, textarea, a.btn { font: inherit; text-decoration: none; }
    :focus-visible { outline: 2px solid var(--focus-ring); outline-offset: 2px; }
    .mono { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-variant-numeric: tabular-nums; }
    .tab-animated { animation: none; }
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
      background: var(--surface);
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
      display: none !important;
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

    .wall-grid {
      display: grid;
      grid-template-columns: repeat(var(--wall-cols, 3), minmax(0, 1fr));
      gap: 14px;
    }
    .wall-card {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: var(--radius);
      padding: 12px;
      display: flex;
      flex-direction: column;
      gap: 8px;
      box-shadow: var(--shadow-card);
      transition: border-color 0.15s ease, box-shadow 0.15s ease;
    }
    .wall-card:hover { border-color: var(--border-strong); }
    .wall-screen {
      position: relative;
      width: 100%;
      aspect-ratio: 16 / 9;
      background: #050811;
      border-radius: var(--radius-sm);
      border: 1px solid var(--border);
      overflow: hidden;
      display: flex;
      align-items: center;
      justify-content: center;
      cursor: pointer;
    }
    .wall-screen img { width: 100%; height: 100%; object-fit: contain; user-select: none; }
    .health-kv-grid {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 8px;
    }
    .health-kv {
      padding: 8px 10px;
      border-radius: 8px;
      background: var(--surface-2);
      border: 1px solid var(--border);
      display: flex;
      flex-direction: column;
      gap: 2px;
    }
      .sched-row {
      padding: 10px 12px;
      border-radius: 9px;
      background: var(--surface-2);
      border: 1px solid var(--border);
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 10px;
      flex-wrap: wrap;
      margin-bottom: 8px;
    }

    /* === GIAO DIỆN HỢP NHẤT CMIS (cmis.io.vn) === */
    .cmis-logo {
      width: 40px;
      height: 40px;
      border-radius: 11px;
      background: linear-gradient(135deg, #2563eb, #06b6d4);
      display: inline-flex;
      align-items: center;
      justify-content: center;
      color: #fff;
      font-weight: 800;
      font-size: 0.98rem;
      letter-spacing: 0.02em;
      box-shadow: 0 6px 18px rgba(37, 99, 235, 0.34);
      flex-shrink: 0;
    }
    .cmis-login {
      min-height: 100vh;
      display: grid;
      grid-template-columns: minmax(0, 1.12fr) minmax(390px, 0.88fr);
    }
    .cmis-login-art {
      position: relative;
      overflow: hidden;
      background: radial-gradient(1200px 620px at 10% 0%, #1e3a8a 0%, #0b1220 58%);
      color: #e2e8f0;
      padding: 44px 52px;
      display: flex;
      flex-direction: column;
    }
    .cmis-login-art svg.cmis-net {
      position: absolute;
      right: -70px;
      top: 36px;
      width: 540px;
      opacity: 0.48;
      pointer-events: none;
    }
    .cmis-login-art h1 {
      font-size: 2.25rem;
      line-height: 1.18;
      margin: auto 0 14px;
      max-width: 560px;
      color: #fff;
      letter-spacing: -0.02em;
    }
    .cmis-login-art p.cmis-lead {
      font-size: 0.98rem;
      color: #94a3b8;
      max-width: 530px;
      margin: 0 0 26px;
      line-height: 1.62;
    }
    .cmis-facts {
      display: grid;
      grid-template-columns: repeat(3, minmax(0, 1fr));
      gap: 12px;
      max-width: 600px;
      margin-bottom: auto;
    }
    .cmis-fact {
      background: rgba(255, 255, 255, 0.045);
      border: 1px solid rgba(255, 255, 255, 0.09);
      border-radius: 12px;
      padding: 13px 14px;
    }
    .cmis-fact b { display: block; font-size: 1.22rem; color: #fff; }
    .cmis-fact span { font-size: 0.76rem; color: #94a3b8; }
    .cmis-login-right {
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 32px;
      background: var(--surface);
    }
    .pw-eye-wrap { position: relative; }
    .pw-eye-wrap .input { padding-right: 44px; }
    .pw-eye-btn {
      position: absolute;
      right: 5px;
      top: 50%;
      transform: translateY(-50%);
      width: 32px;
      height: 32px;
      border: none;
      background: transparent;
      color: var(--text-muted);
      cursor: pointer;
      border-radius: 7px;
      font-size: 0.85rem;
    }
    .pw-eye-btn:hover { background: var(--surface-hover); color: var(--text); }

    /* Khung Sidebar trái + Topbar chuẩn CMIS */
    .cmis-app { display: flex; min-height: 100vh; }
    .cmis-side {
      width: 256px;
      flex: none;
      background: #0b1220;
      color: #cbd5e1;
      display: flex;
      flex-direction: column;
      padding: 16px 12px;
      position: sticky;
      top: 0;
      height: 100vh;
      overflow-y: auto;
      border-right: 1px solid #1e293b;
      z-index: 45;
    }
    .cmis-side-brand {
      display: flex;
      align-items: center;
      gap: 11px;
      padding: 2px 8px 14px;
      border-bottom: 1px solid #1e293b;
      margin-bottom: 4px;
    }
    .cmis-side-brand b { display: block; color: #fff; font-size: 1.05rem; letter-spacing: 0.04em; }
    .cmis-side-brand span { display: block; font-size: 0.72rem; color: #94a3b8; }
    .cmis-nav-sec {
      font-size: 0.66rem;
      letter-spacing: 0.1em;
      color: #64748b;
      padding: 14px 11px 5px;
      font-weight: 700;
      text-transform: uppercase;
    }
    .cmis-nav-btn {
      appearance: none;
      width: 100%;
      border: 1px solid transparent;
      background: transparent;
      color: #cbd5e1;
      padding: 9px 11px;
      border-radius: 9px;
      font-size: 0.835rem;
      font-weight: 500;
      text-align: left;
      cursor: pointer;
      display: flex;
      align-items: center;
      gap: 10px;
      margin-bottom: 3px;
      transition: background-color 0.15s ease, color 0.15s ease, border-color 0.15s ease;
    }
    .cmis-nav-ic {
      width: 18px;
      height: 18px;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      flex-shrink: 0;
      color: #94a3b8;
      transition: color 0.15s ease;
    }
    .cmis-nav-btn:hover { background: rgba(255, 255, 255, 0.06); color: #fff; }
    .cmis-nav-btn:hover .cmis-nav-ic { color: #e2e8f0; }
    .cmis-nav-btn.is-active {
      background: linear-gradient(90deg, rgba(37, 99, 235, 0.24), rgba(37, 99, 235, 0.08));
      border-color: rgba(59, 130, 246, 0.3);
      color: #fff;
      font-weight: 700;
      box-shadow: inset 3px 0 0 #3b82f6;
    }
    .cmis-nav-btn.is-active .cmis-nav-ic { color: #60a5fa; }
    .cmis-badge {
      margin-left: auto;
      background: #dc2626;
      color: #fff;
      border-radius: 999px;
      font-size: 0.68rem;
      font-weight: 700;
      padding: 1px 7px;
      font-variant-numeric: tabular-nums;
    }
    .cmis-badge.is-blue { background: #2563eb; }
    .cmis-side-foot {
      margin-top: auto;
      background: #111a2e;
      border: 1px solid #1e293b;
      border-radius: 11px;
      padding: 11px 12px;
      font-size: 0.74rem;
      color: #94a3b8;
      line-height: 1.55;
    }
    .cmis-side-foot b { color: #e2e8f0; display: flex; align-items: center; gap: 7px; margin-bottom: 2px; }
    .cmis-main { flex: 1; min-width: 0; display: flex; flex-direction: column; }
    .cmis-top {
      min-height: 62px;
      display: flex;
      align-items: center;
      gap: 10px;
      padding: 8px 22px;
      background: var(--surface);
      border-bottom: 1px solid var(--border);
      position: sticky;
      top: 0;
      z-index: 35;
      flex-wrap: wrap;
    }
    .cmis-mobile-menu-btn { display: none; }
    .cmis-gsearch { flex: 1; min-width: 210px; max-width: 490px; position: relative; }
    .cmis-gsearch .input { padding-left: 34px; min-height: 38px; }
    .cmis-gsearch-ic { position: absolute; left: 11px; top: 50%; transform: translateY(-50%); color: var(--text-muted); font-size: 0.85rem; pointer-events: none; }
    .cmis-gresults {
      position: absolute;
      top: 44px;
      left: 0;
      right: 0;
      background: var(--surface);
      border: 1px solid var(--border-strong);
      border-radius: 12px;
      box-shadow: var(--shadow-elevated);
      padding: 6px;
      z-index: 60;
      max-height: 380px;
      overflow-y: auto;
    }
    .cmis-gres-item {
      width: 100%;
      border: none;
      background: transparent;
      color: var(--text);
      text-align: left;
      display: flex;
      align-items: center;
      gap: 10px;
      padding: 8px 10px;
      border-radius: 8px;
      cursor: pointer;
    }
    .cmis-gres-item:hover { background: var(--primary-soft); }
    .workspace { max-width: 1520px; width: 100%; margin: 0 auto; padding: 20px 22px 36px; }

    /* Bảng, Thẻ KPI, Sơ đồ Bezier, Bản đồ & Topology LAN của CMIS */
    .cmis-page-head { display: flex; justify-content: space-between; align-items: flex-end; gap: 14px; flex-wrap: wrap; margin-bottom: 16px; }
    .cmis-page-head h1 { margin: 0; font-size: 1.35rem; letter-spacing: -0.015em; }
    .cmis-page-head p { margin: 3px 0 0; color: var(--text-muted); font-size: 0.82rem; }
    .cmis-kpis-4 { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 13px; margin-bottom: 16px; }
    .cmis-kpi-box {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: var(--radius);
      padding: 15px;
      display: flex;
      gap: 13px;
      align-items: flex-start;
      box-shadow: var(--shadow-card);
    }
    .cmis-kpi-ic {
      width: 44px;
      height: 44px;
      border-radius: 11px;
      background: var(--surface-2);
      border: 1px solid var(--border);
      display: flex;
      align-items: center;
      justify-content: center;
      flex-shrink: 0;
    }
    .cmis-kpi-val { font-size: 1.55rem; font-weight: 800; font-variant-numeric: tabular-nums; letter-spacing: -0.02em; line-height: 1.2; margin: 2px 0; }
    .cmis-grid-3-1 { display: grid; grid-template-columns: minmax(0, 1.9fr) minmax(300px, 1fr); gap: 16px; margin-bottom: 16px; }
    .cmis-grid-2 { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 16px; margin-bottom: 16px; }
    .cmis-prov-row {
      display: grid;
      grid-template-columns: 150px 1fr 68px;
      gap: 12px;
      align-items: center;
      padding: 9px 6px;
      border-bottom: 1px solid var(--border);
      cursor: pointer;
      border-radius: 7px;
    }
    .cmis-prov-row:hover { background: var(--surface-hover); }
    .cmis-prov-row:last-child { border-bottom: none; }
    .cmis-bar { height: 7px; background: var(--surface-2); border-radius: 999px; overflow: hidden; border: 1px solid var(--border); }
    .cmis-bar > span { display: block; height: 100%; border-radius: 999px; }
    table.cmis-tbl { width: 100%; border-collapse: collapse; font-size: 0.82rem; }
    table.cmis-tbl th {
      text-align: left;
      font-weight: 700;
      font-size: 0.72rem;
      text-transform: uppercase;
      letter-spacing: 0.03em;
      color: var(--text-muted);
      padding: 10px;
      border-bottom: 1px solid var(--border);
      background: var(--surface-2);
      white-space: nowrap;
    }
    table.cmis-tbl td { padding: 10px; border-bottom: 1px solid var(--border); vertical-align: middle; }
    table.cmis-tbl tr:last-child td { border-bottom: none; }
    table.cmis-tbl tr.is-clickable { cursor: pointer; }
    table.cmis-tbl tr.is-clickable:hover td { background: var(--surface-hover); }
    table.cmis-tbl tr.is-selected td { background: var(--primary-soft); }
    table.cmis-tbl tr.is-subrow td { background: var(--surface-2); font-size: 0.78rem; }

    /* Sơ đồ cây Bezier & Topology LAN */
    .cmis-filters-bar { display: flex; flex-wrap: wrap; gap: 10px; align-items: flex-end; margin-bottom: 14px; }
    .cmis-filters-bar .field { margin: 0; min-width: 155px; flex: 1 1 155px; }
    .cmis-map-layout { display: grid; grid-template-columns: 270px minmax(0, 1fr); gap: 16px; align-items: start; }
    .cmis-unit-tree { max-height: calc(100vh - 220px); overflow-y: auto; position: sticky; top: 82px; padding: 10px; }
    .cmis-tree-row {
      width: 100%;
      border: none;
      background: transparent;
      color: var(--text);
      display: flex;
      align-items: center;
      gap: 7px;
      padding: 7px 8px;
      border-radius: 8px;
      text-align: left;
      font-size: 0.82rem;
      cursor: pointer;
    }
    .cmis-tree-row:hover { background: var(--surface-hover); }
    .cmis-tree-row.is-path { background: var(--surface-2); font-weight: 600; }
    .cmis-tree-row.is-cur { background: var(--primary-soft); font-weight: 700; color: var(--primary); }
    .cmis-graph-wrap {
      overflow: auto;
      border-radius: 10px;
      background-color: var(--surface-2);
      background-image: radial-gradient(var(--border) 1px, transparent 1px);
      background-size: 18px 18px;
      border: 1px solid var(--border);
    }
    .cmis-graph { position: relative; }
    .cmis-gnode {
      position: absolute;
      height: 56px;
      display: flex;
      align-items: center;
      gap: 10px;
      padding: 0 12px 0 8px;
      background: var(--surface);
      color: var(--text);
      border: 1.5px solid var(--border);
      border-radius: 12px;
      box-shadow: var(--shadow-card);
      text-align: left;
      cursor: pointer;
      transition: transform 0.12s ease, border-color 0.12s ease;
    }
    .cmis-gnode:hover { transform: translateY(-1px); border-color: var(--primary); }
    .cmis-gnode.is-root { background: #0f172a; border-color: #1e293b; color: #fff; cursor: default; }
    .cmis-gnode.is-root:hover { transform: none; }
    .cmis-gnode-ic {
      position: relative;
      width: 40px;
      height: 40px;
      border-radius: 9px;
      background: var(--surface-2);
      display: flex;
      align-items: center;
      justify-content: center;
      flex-shrink: 0;
    }
    .cmis-gnode.is-root .cmis-gnode-ic { background: #fff; }
    .cmis-gnode-dot {
      position: absolute;
      right: -3px;
      bottom: -3px;
      width: 11px;
      height: 11px;
      border-radius: 50%;
      border: 2px solid var(--surface);
    }
    .cmis-gnode-txt { min-width: 0; flex: 1; }
    .cmis-gnode-txt b { display: block; font-size: 0.81rem; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .cmis-gnode-txt span { display: block; font-size: 0.71rem; color: var(--text-muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .cmis-gnode.is-root .cmis-gnode-txt span { color: #94a3b8; }
    .cmis-topo { position: relative; margin: 0 auto; }
    .cmis-tnode {
      position: absolute;
      height: 50px;
      display: flex;
      align-items: center;
      gap: 7px;
      padding: 0 9px 0 6px;
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 10px;
      box-shadow: var(--shadow-card);
    }
    .cmis-tnode b { display: block; font-size: 0.76rem; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .cmis-tnode span { display: block; font-size: 0.67rem; color: var(--text-muted); white-space: nowrap; }
    #cmisLeafMap { height: 320px; border-radius: 10px; border: 1px solid var(--border); z-index: 1; }
    .cmis-map-empty {
      height: 320px;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      gap: 8px;
      background: var(--surface-2);
      border-radius: 10px;
      border: 1px dashed var(--border);
      color: var(--text-muted);
      text-align: center;
      padding: 20px;
      font-size: 0.84rem;
    }
    .cmis-pin-lbl {
      background: #0f172a;
      color: #fff;
      font-weight: 700;
      font-size: 0.72rem;
      padding: 2px 8px;
      border-radius: 6px;
      white-space: nowrap;
      box-shadow: 0 2px 6px rgba(0,0,0,0.28);
    }
    .cmis-steps {
      list-style: none;
      margin: 0 0 16px;
      padding: 0;
      display: grid;
      grid-template-columns: repeat(4, minmax(0, 1fr));
      gap: 11px;
    }
    .cmis-steps li {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 11px;
      padding: 11px 13px;
      display: flex;
      align-items: center;
      gap: 10px;
    }
    .cmis-steps li.is-on { border-color: var(--primary); background: var(--primary-soft); }
    .cmis-step-num {
      width: 27px;
      height: 27px;
      border-radius: 50%;
      background: var(--primary);
      color: #fff;
      font-weight: 800;
      font-size: 0.78rem;
      display: flex;
      align-items: center;
      justify-content: center;
      flex-shrink: 0;
    }
    .cmis-units-grid {
      display: grid;
      grid-template-columns: repeat(4, minmax(0, 1fr));
      gap: 13px;
      align-items: start;
    }
    .cmis-crumbs { display: flex; flex-wrap: wrap; gap: 4px; align-items: center; font-size: 0.8rem; margin-top: 4px; }
    .cmis-crumbs button { border: none; background: transparent; color: var(--primary); font-weight: 600; cursor: pointer; padding: 2px 5px; border-radius: 5px; }
    .cmis-crumbs button:hover { background: var(--primary-soft); }
    .cmis-code-box {
      font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
      background: var(--surface-2);
      border: 1px solid var(--border);
      border-radius: 8px;
      padding: 8px 11px;
      font-size: 0.79rem;
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 8px;
      word-break: break-all;
    }
    .cmis-side-backdrop {
      position: fixed;
      inset: 0;
      background: rgba(2, 6, 23, 0.55);
      z-index: 42;
    }

    /* === TRUNG TÂM TÌM KIẾM & CHẨN ĐOÁN LỖI SERVER (DIAGNOSTICS CENTER) === */
    .diag-matrix {
      display: grid;
      grid-template-columns: repeat(6, minmax(0, 1fr));
      gap: 11px;
      margin-bottom: 15px;
    }
    .diag-src-card {
      appearance: none;
      text-align: left;
      background: var(--surface);
      border: 1.5px solid var(--border);
      border-radius: 12px;
      padding: 12px 13px;
      cursor: pointer;
      display: flex;
      flex-direction: column;
      gap: 6px;
      box-shadow: var(--shadow-card);
      transition: border-color 0.15s ease, transform 0.12s ease, background-color 0.15s ease, box-shadow 0.15s ease;
    }
    .diag-src-card:hover {
      border-color: var(--border-strong);
      transform: translateY(-1px);
      background: var(--surface-hover);
    }
    .diag-src-card.is-active {
      border-color: var(--primary);
      background: var(--primary-soft);
      box-shadow: 0 0 0 3px rgba(37, 99, 235, 0.12);
    }
    .diag-src-top {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
    }
    .diag-src-ic {
      width: 32px;
      height: 32px;
      border-radius: 9px;
      background: var(--surface-2);
      border: 1px solid var(--border);
      display: inline-flex;
      align-items: center;
      justify-content: center;
      color: var(--primary);
      flex-shrink: 0;
    }
    .diag-src-card.is-active .diag-src-ic {
      background: var(--primary);
      border-color: var(--primary);
      color: #fff;
    }
    .diag-src-num {
      font-size: 1.42rem;
      font-weight: 800;
      font-variant-numeric: tabular-nums;
      letter-spacing: -0.02em;
      line-height: 1;
      color: var(--text);
    }
    .diag-src-num.has-crit { color: var(--err-text); }
    .diag-src-num.has-warn { color: var(--warn-text); }
    .diag-src-lbl {
      font-size: 0.78rem;
      font-weight: 700;
      color: var(--text);
      line-height: 1.25;
    }
    .diag-src-sub {
      font-size: 0.7rem;
      color: var(--text-muted);
      line-height: 1.3;
    }
    .diag-search-panel {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: var(--radius);
      padding: 15px 16px;
      margin-bottom: 15px;
      box-shadow: var(--shadow-card);
    }
    .diag-search-box {
      position: relative;
      display: flex;
      align-items: center;
    }
    .diag-search-box .diag-s-ic {
      position: absolute;
      left: 14px;
      top: 50%;
      transform: translateY(-50%);
      color: var(--primary);
      display: inline-flex;
      pointer-events: none;
    }
    .diag-search-input {
      width: 100%;
      min-height: 46px;
      padding: 10px 104px 10px 42px;
      border-radius: 11px;
      border: 1.5px solid var(--border-strong);
      background: var(--surface-2);
      color: var(--text);
      font-size: 0.92rem;
      font-weight: 500;
      transition: border-color 0.15s ease, box-shadow 0.15s ease, background-color 0.15s ease;
    }
    .diag-search-input:focus {
      background: var(--surface);
      border-color: var(--primary);
      box-shadow: 0 0 0 4px var(--primary-soft);
      outline: none;
    }
    .diag-search-right {
      position: absolute;
      right: 10px;
      top: 50%;
      transform: translateY(-50%);
      display: inline-flex;
      align-items: center;
      gap: 6px;
    }
    .diag-kbd {
      font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
      font-size: 0.7rem;
      font-weight: 700;
      padding: 2px 7px;
      border-radius: 5px;
      border: 1px solid var(--border);
      background: var(--surface);
      color: var(--text-muted);
    }
    .diag-kw-strip {
      display: flex;
      align-items: center;
      flex-wrap: wrap;
      gap: 6px;
      margin-top: 10px;
      padding-bottom: 11px;
      border-bottom: 1px solid var(--border);
    }
    .diag-kw-btn {
      appearance: none;
      border: 1px dashed var(--border-strong);
      background: var(--surface-2);
      color: var(--text-muted);
      border-radius: 999px;
      padding: 3.5px 10px;
      font-size: 0.73rem;
      font-weight: 600;
      cursor: pointer;
      transition: all 0.14s ease;
    }
    .diag-kw-btn:hover {
      border-style: solid;
      border-color: var(--primary);
      color: var(--primary);
      background: var(--primary-soft);
    }
    .diag-kw-btn.is-on {
      border-style: solid;
      border-color: var(--primary);
      background: var(--primary);
      color: #fff;
    }
    .diag-toolbar {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 9px;
      margin-top: 11px;
    }
    .diag-toolbar .input {
      width: auto;
      min-height: 36px;
      padding: 5px 10px;
      font-size: 0.8rem;
    }
    .diag-list {
      display: flex;
      flex-direction: column;
      gap: 11px;
    }
    .diag-card {
      position: relative;
      background: var(--surface);
      border: 1px solid var(--border);
      border-left: 4px solid var(--primary);
      border-radius: 12px;
      padding: 14px 16px;
      box-shadow: var(--shadow-card);
      transition: border-color 0.15s ease, box-shadow 0.15s ease;
    }
    .diag-card:hover {
      box-shadow: 0 8px 24px rgba(15, 23, 42, 0.08);
    }
    .diag-card.is-critical { border-left-color: #dc2626; }
    .diag-card.is-warning { border-left-color: #d97706; }
    .diag-card.is-info { border-left-color: #0284c7; }
    .diag-card.is-acked {
      border-left-color: #94a3b8;
      opacity: 0.82;
    }
    .diag-head {
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      gap: 12px;
      flex-wrap: wrap;
    }
    .diag-badges {
      display: flex;
      align-items: center;
      flex-wrap: wrap;
      gap: 6px;
      margin-bottom: 5px;
    }
    .diag-code {
      appearance: none;
      font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
      font-size: 0.71rem;
      font-weight: 700;
      padding: 2.5px 8px;
      border-radius: 6px;
      border: 1px solid var(--border-strong);
      background: var(--surface-2);
      color: var(--text);
      cursor: pointer;
      transition: background-color 0.12s ease, border-color 0.12s ease;
    }
    .diag-code:hover {
      border-color: var(--primary);
      background: var(--primary-soft);
      color: var(--primary);
    }
    .diag-title {
      margin: 0;
      font-size: 0.96rem;
      font-weight: 700;
      color: var(--text);
      line-height: 1.38;
    }
    .diag-meta-row {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 8px 14px;
      font-size: 0.77rem;
      color: var(--text-muted);
      margin-top: 6px;
    }
    .diag-meta-item {
      display: inline-flex;
      align-items: center;
      gap: 5px;
    }
    .diag-detail-box {
      margin-top: 9px;
      padding: 8px 11px;
      border-radius: 8px;
      background: var(--surface-2);
      border: 1px solid var(--border);
      font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
      font-size: 0.77rem;
      color: var(--text);
      word-break: break-word;
      line-height: 1.45;
    }
    .diag-hints-grid {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 10px;
      margin-top: 9px;
    }
    .diag-hint-cell {
      padding: 8px 11px;
      border-radius: 8px;
      background: var(--surface-2);
      border: 1px dashed var(--border);
      font-size: 0.77rem;
      line-height: 1.45;
    }
    .diag-hint-cell b {
      display: block;
      font-size: 0.71rem;
      text-transform: uppercase;
      letter-spacing: 0.03em;
      color: var(--text-muted);
      margin-bottom: 2px;
    }
    .diag-foot {
      display: flex;
      justify-content: space-between;
      align-items: center;
      flex-wrap: wrap;
      gap: 8px;
      margin-top: 11px;
      padding-top: 10px;
      border-top: 1px solid var(--border);
    }
    .diag-actions {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 7px;
      margin-left: auto;
    }
    mark.diag-hl {
      background: #fde047;
      color: #0f172a;
      padding: 0 3px;
      border-radius: 3px;
      font-weight: 700;
    }
    .diag-healthy-grid {
      display: grid;
      grid-template-columns: repeat(3, minmax(0, 1fr));
      gap: 10px;
      max-width: 780px;
      margin: 16px auto 0;
      text-align: left;
    }
    .diag-healthy-item {
      padding: 10px 12px;
      border-radius: 10px;
      background: var(--surface-2);
      border: 1px solid var(--ok-border);
      display: flex;
      align-items: center;
      gap: 9px;
      font-size: 0.79rem;
      font-weight: 600;
    }
    .cmis-gres-sec {
      font-size: 0.67rem;
      font-weight: 800;
      letter-spacing: 0.07em;
      text-transform: uppercase;
      color: var(--text-muted);
      padding: 7px 10px 3px;
    }

    @media (max-width: 1120px) {
      .fleet-layout, .detail-grid, .cmis-grid-3-1, .cmis-grid-2, .cmis-map-layout { grid-template-columns: 1fr; }
      .fleet-sidebar, .cmis-unit-tree { position: static; max-height: 320px; }
      .kpi-grid, .cmis-kpis-4, .cmis-units-grid, .cmis-steps { grid-template-columns: repeat(2, 1fr); }
      .diag-matrix { grid-template-columns: repeat(3, minmax(0, 1fr)); }
      .diag-hints-grid, .diag-healthy-grid { grid-template-columns: 1fr; }
      .wall-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
    }
    @media (max-width: 900px) {
      .cmis-login { grid-template-columns: 1fr; }
      .cmis-login-art { display: none; }
      .cmis-side {
        position: fixed;
        left: 0;
        top: 0;
        bottom: 0;
        transform: translateX(-102%);
        transition: transform 0.2s ease;
      }
      .cmis-side.is-open { transform: translateX(0); }
      .cmis-mobile-menu-btn { display: inline-flex; }
    }
    @media (max-width: 560px) {
      .route-grid, .form-grid-2, .btn-grid-2, .btn-grid-3, .segmented-3, .wall-grid, .health-kv-grid, .cmis-kpis-4, .cmis-units-grid, .cmis-steps { grid-template-columns: 1fr; }
      .diag-matrix { grid-template-columns: repeat(2, minmax(0, 1fr)); }
    }
  </style>
</head>
<body>
  <!-- MÀN HÌNH ĐĂNG NHẬP SPLIT-SCREEN CHUẨN CMIS (cmis.io.vn) -->
  <section id="loginView" class="cmis-login" hidden>
    <div class="cmis-login-art">
      <div style="display:flex;align-items:center;gap:12px">
        <div class="cmis-logo">CM</div>
        <div>
          <b style="font-size:1.15rem;color:#fff;letter-spacing:0.05em">CMIS</b>
          <div id="loginDomainSubtitle" style="font-size:0.78rem;color:#94a3b8">cmis.io.vn · Hệ thống quản trị tập trung</div>
        </div>
      </div>
      <svg class="cmis-net" viewBox="0 0 560 520" aria-hidden="true">
        <g stroke="#3B82F6" stroke-opacity=".5" fill="none" stroke-width="1.5">
          <path d="M280 60 L140 200 M280 60 L420 200 M140 200 L70 340 M140 200 L210 340 M420 200 L350 340 M420 200 L490 340 M70 340 L40 460 M70 340 L110 460 M210 340 L180 460 M210 340 L250 460 M350 340 L320 460 M350 340 L390 460 M490 340 L460 460 M490 340 L530 460"/>
        </g>
        <g fill="#0EA5E9"><circle cx="280" cy="60" r="10"/></g>
        <g fill="#3B82F6"><circle cx="140" cy="200" r="8"/><circle cx="420" cy="200" r="8"/></g>
        <g fill="#60A5FA"><circle cx="70" cy="340" r="6"/><circle cx="210" cy="340" r="6"/><circle cx="350" cy="340" r="6"/><circle cx="490" cy="340" r="6"/></g>
        <g fill="#22C55E"><circle cx="40" cy="460" r="4"/><circle cx="110" cy="460" r="4"/><circle cx="180" cy="460" r="4"/><circle cx="320" cy="460" r="4"/><circle cx="390" cy="460" r="4"/><circle cx="460" cy="460" r="4"/><circle cx="530" cy="460" r="4"/></g>
        <g fill="#F59E0B"><circle cx="250" cy="460" r="4"/></g>
      </svg>
      <h1>Giám sát &amp; điều khiển tập trung thiết bị điểm danh trường học</h1>
      <p class="cmis-lead">
        Dung hợp toàn diện mô hình 4 cấp hành chính (Tỉnh/Thành › Phường/Xã › Trường › Phân hiệu), bản đồ số &amp; sơ đồ mạng LAN với công nghệ điều khiển trực tiếp màn hình TV Box 2 chiều theo thời gian thực.
      </p>
      <div class="cmis-facts">
        <div class="cmis-fact"><b>⚡ Tức thì</b><span>WebSocket 2 chiều &amp; Heartbeat</span></div>
        <div class="cmis-fact"><b>4 cấp</b><span>Tỉnh › Xã › Trường › Phân hiệu</span></div>
        <div class="cmis-fact"><b>Đa thiết bị</b><span>CardReader · Paluzz · Hik/FK</span></div>
      </div>
      <div style="font-size:0.76rem;color:#64748b;margin-top:28px">© CMIS · Hệ thống giám sát &amp; điều khiển thiết bị trường học (cmis.io.vn)</div>
    </div>

    <div class="cmis-login-right">
      <div class="login-card" style="box-shadow:var(--shadow-elevated)">
        <div class="cmis-logo" style="margin-bottom:16px">CM</div>
        <h2 class="brand-title" style="font-size:1.45rem">Đăng nhập hệ thống</h2>
        <p class="panel-sub" style="margin-bottom:20px">Sử dụng tài khoản Quản trị viên, Kỹ thuật vận hành hoặc Chỉ xem</p>
        <form id="loginForm">
          <div class="field">
            <label class="label" for="loginUser">Tên đăng nhập</label>
            <input id="loginUser" class="input" type="text" value="admin" autocomplete="username" autocapitalize="none" spellcheck="false" required>
          </div>
          <div class="field">
            <label class="label" for="loginPass">Mật khẩu</label>
            <div class="pw-eye-wrap">
              <input id="loginPass" class="input" type="password" placeholder="Nhập mật khẩu..." autocomplete="current-password" required>
              <button id="btnToggleLoginPass" type="button" class="pw-eye-btn" title="Hiện / Ẩn mật khẩu">👁</button>
            </div>
          </div>
          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin:4px 0 14px">
            <label style="font-size:0.8rem;display:inline-flex;align-items:center;gap:7px;cursor:pointer">
              <input id="loginRemember" type="checkbox" checked> Ghi nhớ đăng nhập 14 ngày
            </label>
          </div>
          <p id="loginErr" style="color:var(--err-text);font-size:0.82rem;margin:6px 0;padding:8px 10px;border-radius:8px;background:var(--err-bg)" hidden></p>
          <button id="btnLoginSubmit" type="submit" class="btn btn-primary" style="width:100%;min-height:44px">Đăng nhập CMIS</button>
          <p class="panel-sub" style="margin:18px 0 0;font-size:0.75rem">🔒 Kết nối bảo mật HTTPS qua tên miền chính thức <strong>cmis.io.vn</strong> hoặc mạng nội bộ <strong>cmis.local</strong></p>
        </form>
      </div>
    </div>
  </section>

  <!-- GIAO DIỆN CHÍNH HỢP NHẤT SAU ĐĂNG NHẬP -->
  <div id="appView" hidden>
    <div id="cmisSideBackdrop" class="cmis-side-backdrop" hidden></div>
    <div class="cmis-app">
      <!-- SIDEBAR ĐIỀU HƯỚNG CHUẨN CMIS -->
      <aside id="cmisSidebar" class="cmis-side" aria-label="Menu điều hướng CMIS">
        <div class="cmis-side-brand">
          <div class="cmis-logo" style="width:38px;height:38px;font-size:0.9rem">CM</div>
          <div style="min-width:0">
            <b>CMIS</b>
            <span id="sideDomainText">cmis.io.vn · v2.0.0</span>
          </div>
        </div>

        <nav style="display:flex;flex-direction:column">
          <div class="cmis-nav-sec">GIÁM SÁT &amp; CHẨN ĐOÁN</div>
          <button type="button" class="cmis-nav-btn is-active" data-main-tab="overview">
            <span class="cmis-nav-ic"><svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="7" height="9" rx="1.5"/><rect x="14" y="3" width="7" height="5" rx="1.5"/><rect x="14" y="12" width="7" height="9" rx="1.5"/><rect x="3" y="16" width="7" height="5" rx="1.5"/></svg></span>
            <span>Tổng quan vận hành</span>
          </button>
          <button type="button" class="cmis-nav-btn" data-main-tab="map">
            <span class="cmis-nav-ic"><svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><circle cx="6" cy="6" r="2.5"/><circle cx="18" cy="6" r="2.5"/><circle cx="12" cy="18" r="2.5"/><path d="M8 7.5L10.8 16M16 7.5L13.2 16M8.5 6h7"/></svg></span>
            <span>Sơ đồ kết nối &amp; Bản đồ</span>
          </button>
          <button type="button" class="cmis-nav-btn" data-main-tab="wall">
            <span class="cmis-nav-ic"><svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="4" width="20" height="13" rx="2"/><path d="M8 21h8M12 17v4"/></svg></span>
            <span>Tường màn hình (TV Wall)</span>
          </button>
          <button type="button" class="cmis-nav-btn" data-main-tab="alerts">
            <span class="cmis-nav-ic"><svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="7"/><path d="M21 21l-4.35-4.35M11 8v3.5M11 14.5h.01"/></svg></span>
            <span>Tìm kiếm &amp; Chẩn đoán lỗi</span>
            <span id="navBadgeAlerts" class="cmis-badge" hidden>0</span>
          </button>

          <div class="cmis-nav-sec">VẬN HÀNH &amp; ĐIỀU KHIỂN</div>
          <button type="button" class="cmis-nav-btn" data-main-tab="fleet">
            <span class="cmis-nav-ic"><svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="4" width="16" height="16" rx="2.5"/><rect x="9" y="9" width="6" height="6" rx="1"/><path d="M9 2v2M15 2v2M9 20v2M15 20v2M2 9h2M2 15h2M20 9h2M20 15h2"/></svg></span>
            <span>Điều khiển từng TV Box</span>
          </button>
          <button type="button" class="cmis-nav-btn" data-main-tab="batch" data-min-role="operator">
            <span class="cmis-nav-ic"><svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M9 11l3 3L22 4"/><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"/></svg></span>
            <span>Điều khiển nhiều máy</span>
          </button>
          <button type="button" class="cmis-nav-btn" data-main-tab="assign" data-min-role="operator">
            <span class="cmis-nav-ic"><svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/></svg></span>
            <span>Gán Box cho phân hiệu</span>
            <span id="navBadgePending" class="cmis-badge is-blue" hidden>0</span>
          </button>
          <button type="button" class="cmis-nav-btn" data-main-tab="commands">
            <span class="cmis-nav-ic"><svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><polyline points="4 17 10 11 4 5"/><line x1="12" y1="19" x2="20" y2="19"/></svg></span>
            <span>Nhật ký lệnh từ xa</span>
          </button>

          <div class="cmis-nav-sec" data-min-role="admin">QUẢN TRỊ HỆ THỐNG</div>
          <button type="button" class="cmis-nav-btn" data-main-tab="units" data-min-role="admin">
            <span class="cmis-nav-ic"><svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M3 21h18M5 21V7l7-4 7 4v14M9 11h2M13 11h2M9 15h2M13 15h2"/></svg></span>
            <span>Đơn vị &amp; Phân hiệu</span>
          </button>
          <button type="button" class="cmis-nav-btn" data-main-tab="users" data-min-role="admin">
            <span class="cmis-nav-ic"><svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75"/></svg></span>
            <span>Người dùng &amp; Phân quyền</span>
          </button>
          <button type="button" class="cmis-nav-btn" data-main-tab="remote" data-min-role="admin">
            <span class="cmis-nav-ic"><svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M3.6 9h16.8M3.6 15h16.8M12 3a14.5 14.5 0 0 1 0 18M12 3a14.5 14.5 0 0 0 0 18"/></svg></span>
            <span>Tên miền cmis.io.vn &amp; Cài đặt</span>
          </button>
        </nav>

        <div class="cmis-side-foot" style="margin-top:18px">
          <b><span class="dot"></span> Máy chủ hoạt động 24/7</b>
          <div id="sideLiveSummaryText">Đang đồng bộ trạng thái...</div>
          <div id="topServerTitle" style="font-size:0.7rem;color:#64748b;margin-top:4px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">CMIS Central Server</div>
          <div id="topServerAddress" class="mono" style="font-size:0.68rem;color:#64748b;overflow:hidden;text-overflow:ellipsis;white-space:nowrap"></div>
        </div>
      </aside>

      <!-- KHU VỰC NỘI DUNG CHÍNH -->
      <div class="cmis-main">
        <header class="cmis-top">
          <button id="btnToggleSidebar" type="button" class="btn btn-sm btn-secondary cmis-mobile-menu-btn" aria-label="Mở menu">☰ Menu</button>
          <div class="cmis-gsearch">
            <span class="cmis-gsearch-ic"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="8"/><path d="M21 21l-4.3-4.3"/></svg></span>
            <input id="cmisGlobalSearch" class="input" type="text" placeholder="Tìm nhanh lỗi Server, mã ERR_, tên Box, trường, MAC, IP... (Ctrl+K)" autocomplete="off">
            <div id="cmisGlobalResults" class="cmis-gresults" hidden></div>
          </div>
          <div style="flex:1"></div>
          <div class="topbar-actions">
            <span id="wsLiveBadge" class="tag tag-ok">⚡ WebSocket 2 Chiều</span>
            <span id="cmisLivePctPill" class="tag tag-info">100% Box bật</span>
            <button id="btnOpenPairModal" type="button" class="btn btn-sm btn-primary" data-min-role="operator">+ Ghép Box (Mã 6 số)</button>
            <button id="btnTopAlerts" type="button" class="btn btn-sm btn-secondary" title="Mở Trung tâm Tìm kiếm &amp; Chẩn đoán lỗi">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="7"/><path d="M21 21l-4.35-4.35M11 8v3.5M11 14.5h.01"/></svg>
              <span>Lỗi &amp; Sự cố:</span>
              <b id="topAlertCountTxt">0</b>
            </button>
            <button id="btnTheme" type="button" class="btn btn-sm btn-outline">Nền tối</button>
            <span id="cmisUserRoleBadge" class="tag" style="font-weight:700">Quản trị</span>
            <button id="btnLogoutAdmin" type="button" class="btn btn-sm btn-outline">Đăng xuất</button>
          </div>
        </header>

        <main class="workspace">
          <div id="defaultPassNotice" class="panel" style="margin-bottom:14px;background:var(--warn-bg);border-color:var(--warn-border)" hidden>
            <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap">
              <span style="font-size:0.85rem;font-weight:600">⚠ Tài khoản đang dùng mật khẩu mặc định hoặc mật khẩu tạm cấp lần đầu. Hãy đổi sang mật khẩu riêng để bảo mật tên miền cmis.io.vn!</span>
              <button id="btnJumpSecurity" type="button" class="btn btn-sm btn-primary">Đổi mật khẩu ngay</button>
            </div>
          </div>

          <!-- 5 Ô THỐNG KÊ NHANH PHẦN CỨNG 2 DÒNG TV BOX (HIỂN THỊ KHI ĐIỀU KHIỂN SÂU / TV WALL / HÀNG LOẠT) -->
          <div id="fleetHardwareKpiBar" class="kpi-grid" hidden>
            <div class="kpi-card"><span class="kpi-label">Tổng thiết bị (Online / Tổng)</span><strong id="kpiTotal" class="kpi-val">0 / 0</strong></div>
            <div class="kpi-card is-cardreader"><span class="kpi-label">🟦 Box Quẹt Thẻ (cardreader)</span><strong id="kpiTvBoxes" class="kpi-val" style="color:var(--info-text)">0 / 0</strong></div>
            <div class="kpi-card is-paluzz"><span class="kpi-label">🟩 Box Chấm Công (paluzz)</span><strong id="kpiPaluzzBoxes" class="kpi-val" style="color:var(--ok-text)">0 / 0</strong></div>
            <div class="kpi-card is-hw"><span class="kpi-label">Đầu đọc USB / Máy Chấm LAN</span><strong id="kpiScanners" class="kpi-val">0 / 0</strong></div>
            <div class="kpi-card is-live"><span class="kpi-label">Trực 24/7 • Lượt chấm / Chờ bù</span><strong id="kpiOfflineCards" class="kpi-val">0 / 0</strong></div>
          </div>

          <!-- PHÂN MỤC CMIS 1: TỔNG QUAN VẬN HÀNH TOÀN QUỐC -->
          <section id="main-tab-overview" class="tab-animated"></section>

          <!-- PHÂN MỤC CMIS 2: SƠ ĐỒ KẾT NỐI 4 CẤP, BẢN ĐỒ SỐ & TOPOLOGY MẠNG LAN -->
          <section id="main-tab-map" class="tab-animated" hidden></section>

          <!-- PHÂN MỤC CMIS 3: CẢNH BÁO SỰ CỐ & XÁC NHẬN -->
          <section id="main-tab-alerts" class="tab-animated" hidden></section>

          <!-- TAB ĐIỀU KHIỂN CHI TIẾT THEO PHÂN LOẠI (cardreader & paluzz) -->
          <section id="main-tab-fleet" class="tab-animated" hidden>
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
                  <form id="remoteTextForm" class="row-form" style="margin-top:8px">
                    <input id="remoteTextInput" class="input" type="text" placeholder="⌨ Gõ chữ / mật khẩu trực tiếp vào ô trên TV...">
                    <button type="submit" class="btn btn-secondary">Gõ chữ</button>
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
                        <button type="button" class="btn btn-secondary btn-sm" data-rkey="HOME">🏠 Phím Home</button>
                        <button type="button" class="btn btn-secondary btn-sm" data-dev-action="back">Lùi trang Web</button>
                        <button type="button" class="btn btn-outline btn-sm" data-dev-action="open_accessibility">♿ Mở Trợ năng TV</button>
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
                        <button type="button" class="btn btn-secondary btn-sm" data-cc-rkey="HOME">🏠 Phím Home</button>
                        <button type="button" class="btn btn-secondary btn-sm" data-cc-sys="open_app">Đưa App lên TV</button>
                        <button type="button" class="btn btn-secondary btn-sm" data-cc-sys="open_wifi">Mở Wi-Fi TV</button>
                        <button type="button" class="btn btn-secondary btn-sm" data-cc-sys="open_settings">Cài đặt Android</button>
                        <button type="button" class="btn btn-outline btn-sm" data-cc-sys="open_accessibility">♿ Mở Trợ năng TV</button>
                      </div>
                      <button id="btnOpenFullPaluzzConsole2" type="button" class="btn btn-accent btn-sm">🎛 Mở Toàn Bộ Giao Diện 5 Phân Khu Gốc Của Box (Hikvision / Khuôn Mặt / Word)</button>
                    </div>
                  </div>
                  <form id="ccRemoteTextForm" class="row-form" style="margin-top:10px">
                    <input id="ccRemoteTextInput" class="input" type="text" placeholder="⌨ Gõ chữ / mật khẩu Wi-Fi / Hikvision trực tiếp lên màn hình TV Box...">
                    <button type="submit" class="btn btn-secondary btn-sm">Gõ lên TV</button>
                  </form>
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

      <!-- TAB MỚI: TƯỜNG MÀN HÌNH TRỰC TIẾP ĐA TRƯỜNG (TV WALL 24/7) -->
      <section id="main-tab-wall" class="tab-animated" hidden>
        <div class="panel" style="margin-bottom:14px">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap">
            <div>
              <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
                <h2 class="panel-title">📺 Tường Màn Hình Trực Tiếp Toàn Hệ Thống (TV Wall)</h2>
                <span id="wallCountBadge" class="tag tag-info">0 màn hình</span>
              </div>
              <p class="panel-sub">Quan sát đồng thời màn hình của tất cả TV Box các trường theo thời gian thực — bấm vào màn hình bất kỳ để mở điều khiển chi tiết ngay</p>
            </div>
            <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
              <select id="wallCatSelect" class="input" style="width:auto;min-height:36px;padding:4px 10px;font-size:0.8rem">
                <option value="ALL">Tất cả loại Box</option>
                <option value="TV_BOX">🟦 Chỉ Box Quẹt Thẻ (cardreader)</option>
                <option value="PALUZZ_BOX">🟩 Chỉ Box Chấm Công (paluzz)</option>
              </select>
              <select id="wallGroupSelect" class="input" style="width:auto;min-height:36px;padding:4px 10px;font-size:0.8rem">
                <option value="">Tất cả nhóm / trường</option>
              </select>
              <select id="wallColsSelect" class="input" style="width:auto;min-height:36px;padding:4px 10px;font-size:0.8rem">
                <option value="2">Lưới 2 cột lớn</option>
                <option value="3" selected>Lưới 3 cột chuẩn</option>
                <option value="4">Lưới 4 cột thu gọn</option>
              </select>
              <label style="font-size:0.8rem;display:inline-flex;align-items:center;gap:6px;cursor:pointer;padding:0 4px">
                <input id="wallOnlyOnlineChk" type="checkbox" checked> Chỉ máy Online
              </label>
              <button id="btnWallRefreshNow" type="button" class="btn btn-sm btn-primary">📸 Chụp mới tất cả</button>
            </div>
          </div>
        </div>
        <div id="wallGridContainer" class="wall-grid"></div>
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

      <!-- PHÂN MỤC CMIS: GÁN BOX CHO PHÂN HIỆU 4 CẤP -->
      <section id="main-tab-assign" class="tab-animated" hidden></section>

      <!-- PHÂN MỤC CMIS: NHẬT KÝ LỆNH TỪ XA -->
      <section id="main-tab-commands" class="tab-animated" hidden></section>

      <!-- PHÂN MỤC CMIS: ĐƠN VỊ & PHÂN HIỆU 4 CẤP (CÓ CHỌN TỌA ĐỘ BẢN ĐỒ) -->
      <section id="main-tab-units" class="tab-animated" hidden></section>

      <!-- PHÂN MỤC CMIS: NGƯỜI DÙNG, PHÂN QUYỀN TỈNH/THÀNH & NHẬT KÝ THAO TÁC -->
      <section id="main-tab-users" class="tab-animated" hidden></section>

      <!-- TAB HỆ THỐNG: TÊN MIỀN cmis.io.vn, MÃ KẾT NỐI BOX, CLOUDFLARE TUNNEL, LỊCH 24/7 & SAO LƯU -->
      <section id="main-tab-remote" class="tab-animated" hidden>
        <!-- KHỐI HỢP NHẤT CMIS: TÊN MIỀN CHÍNH THỨC cmis.io.vn, SETUP VPS NGINX/CERTBOT & MÃ KẾT NỐI BOX -->
        <div id="cmisSettingsTopMount" style="margin-bottom:16px"></div>

        <div class="detail-grid">
          <div class="panel">
            <h2 class="panel-title">Cấu Hình Truy Cập Từ Nhà Qua Internet (Xuyên Mọi Modem)</h2>
            <p class="panel-sub" style="margin-bottom:14px">
              Máy tính này đang cắm dây LAN tại văn phòng/trường. Để bạn ngồi ở nhà (hoặc dùng 4G trên điện thoại) điều khiển được tất cả các trường mà không cần mở port modem:
            </p>

            <div class="panel" style="background:var(--surface-2);margin-bottom:14px">
              <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">
                <div class="label">Tên miền nội bộ mạng LAN (không lo modem đổi IP máy tính):</div>
                <button id="btnCopyMdnsUrl" type="button" class="dev-mini-btn">📋 Sao chép</button>
              </div>
              <div id="infoMdnsUrl" class="mono" style="font-weight:700;margin-top:3px;color:var(--ok-text)">http://webtong.local:9090</div>
              <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-top:10px">
                <div class="label">Địa chỉ IP dây LAN / Wi-Fi hiện tại:</div>
                <button id="btnCopyLanUrl" type="button" class="dev-mini-btn">📋 Sao chép IP</button>
              </div>
              <div id="infoLanUrls" class="mono" style="font-weight:700;margin-top:3px;color:var(--info-text)"></div>
              <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-top:10px">
                <div class="label">Địa chỉ Internet (Public URL) để điều khiển từ nhà &amp; cho TV Box tỉnh xa:</div>
                <button id="btnCopyPublicUrl" type="button" class="dev-mini-btn">📋 Sao chép Link</button>
              </div>
              <div id="infoPublicUrl" class="mono" style="font-weight:700;margin-top:3px;color:var(--ok-text)">Chưa thiết lập</div>
            </div>

            <form id="serverSettingsForm">
              <div class="form-grid-2">
                <div class="field">
                  <label class="label" for="ssServerTitle">Tên hiển thị của Web Tổng</label>
                  <input id="ssServerTitle" class="input" type="text" placeholder="Trung Tâm Điều Khiển TV Box Từ Xa">
                </div>
                <div class="field">
                  <label class="label" for="ssMdnsHost">Tên miền nội bộ (.local)</label>
                  <input id="ssMdnsHost" class="input mono" type="text" placeholder="webtong">
                </div>
              </div>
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
            <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">
              <h3 class="panel-title">Bật Nhanh Cloudflare Tunnel Ngay Trên Máy Tính Này</h3>
              <span id="cloudflaredBinBadge" class="tag">Đang kiểm tra cloudflared...</span>
            </div>
            <p id="tunnelStatusText" class="panel-sub" style="margin:6px 0 12px"></p>
            <div class="btn-grid-2" style="margin-bottom:8px">
              <button id="btnStartQuickTunnel" type="button" class="btn btn-accent btn-sm">⚡ Bật Link Truy Cập Từ Xa (0 cần tên miền)</button>
              <button id="btnStartTokenTunnel" type="button" class="btn btn-primary btn-sm">🌐 Chạy Tunnel Theo Token Cố Định</button>
            </div>
            <div class="btn-grid-2">
              <button id="btnInstallCloudflared" type="button" class="btn btn-secondary btn-sm">⬇ Tự Tải &amp; Cài Cloudflared 1-Chạm</button>
              <button id="btnStopTunnel" type="button" class="btn btn-outline btn-sm">⏹ Dừng Tunnel</button>
            </div>
            <p class="panel-sub" style="margin-top:10px">
              * Tự động 100%: Nếu máy tính này chưa có <code>cloudflared</code>, khi bấm bật Tunnel hệ thống sẽ <strong>tự động tải bản chính hãng từ Cloudflare</strong> vào thư mục Server và kết nối ngay không cần gõ lệnh!
            </p>

            <hr style="border:none;border-top:1px solid var(--border);margin:18px 0">
            <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:8px">
              <h3 class="panel-title">⏰ Lịch Trình Vận Hành Tự Động 24/7 (Giờ Việt Nam)</h3>
              <span class="tag tag-ok">Tự động hằng ngày</span>
            </div>
            <p class="panel-sub" style="margin-bottom:12px">
              Hệ thống tự động chăm sóc toàn bộ dàn TV Box hằng ngày (kể cả Box tắt điện ban đêm cũng được xếp hàng đợi để nhận lệnh ngay khi mở điện buổi sáng):
            </p>
            <form id="schedulesForm">
              <div class="sched-row">
                <label style="display:flex;align-items:center;gap:8px;font-size:0.82rem;font-weight:600;cursor:pointer;flex:1;min-width:210px">
                  <input id="schMorningEnabled" type="checkbox" checked>
                  <span>🌅 Bảo trì đầu ngày (Đồng bộ nhân sự Paluzz + Đẩy bù thẻ &amp; Dọn RAM CardReader)</span>
                </label>
                <div style="display:flex;align-items:center;gap:6px">
                  <input id="schMorningTime" class="input mono" type="time" value="05:45" style="width:116px;min-height:34px;padding:4px 8px">
                  <button type="button" class="btn btn-outline btn-sm" data-run-job="morning_sync">▶ Chạy ngay</button>
                </div>
              </div>
              <div class="sched-row">
                <label style="display:flex;align-items:center;gap:8px;font-size:0.82rem;font-weight:600;cursor:pointer;flex:1;min-width:210px">
                  <input id="schOtaEnabled" type="checkbox" checked>
                  <span>🌙 Tự kiểm tra &amp; Cập nhật OTA ban đêm (Web Tổng + Toàn bộ TV Box)</span>
                </label>
                <div style="display:flex;align-items:center;gap:6px">
                  <input id="schOtaTime" class="input mono" type="time" value="02:30" style="width:116px;min-height:34px;padding:4px 8px">
                  <button type="button" class="btn btn-outline btn-sm" data-run-job="nightly_ota">▶ Chạy ngay</button>
                </div>
              </div>
              <div class="sched-row">
                <label style="display:flex;align-items:center;gap:8px;font-size:0.82rem;font-weight:600;cursor:pointer;flex:1;min-width:210px">
                  <input id="schReportEnabled" type="checkbox">
                  <span>📊 Gửi báo cáo tổng kết cuối ngày qua Telegram / Webhook</span>
                </label>
                <div style="display:flex;align-items:center;gap:6px">
                  <input id="schReportTime" class="input mono" type="time" value="18:00" style="width:116px;min-height:34px;padding:4px 8px">
                  <button type="button" class="btn btn-outline btn-sm" data-run-job="daily_report">▶ Chạy ngay</button>
                </div>
              </div>
              <button type="submit" class="btn btn-primary btn-sm" style="width:100%;margin-top:4px">Lưu Lịch Trình Tự Động 24/7</button>
            </form>

            <hr style="border:none;border-top:1px solid var(--border);margin:18px 0">
            <h3 class="panel-title" style="margin-bottom:8px">🩺 Chẩn Đoán Sức Khỏe Máy Chủ (Server Health 24/7)</h3>
            <div id="serverHealthBox" class="health-kv-grid"></div>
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
                <button id="btnImportCentralMerge" type="button" class="btn btn-secondary btn-sm">📂 Khôi Phục Gộp (Từ tệp .json)</button>
                <button id="btnImportCentralReplace" type="button" class="btn btn-outline btn-sm">♻ Khôi Phục Toàn Phần (Từ tệp .json)</button>
              </div>
              <div style="margin-top:14px;padding-top:12px;border-top:1px solid var(--border)">
                <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:6px">
                  <span class="label" style="color:var(--info-text)">📸 Bản Sao Lưu Tự Động Trên Máy Chủ (Giữ 14 bản gần nhất)</span>
                  <button id="btnCreateLocalSnapNow" type="button" class="btn btn-outline btn-sm" style="min-height:28px;padding:3px 10px">+ Tạo bản sao lưu ngay</button>
                </div>
                <div id="localBackupsList" class="log-box mono" style="max-height:195px"></div>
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
    </div>
  </div>

  <!-- MODAL ĐỘNG CHO THÊM/SỬA ĐƠN VỊ 4 CẤP (CÓ BẢN ĐỒ LEAFLET), NGƯỜI DÙNG & XÁC NHẬN -->
  <div id="cmisDynamicModal" class="modal-backdrop" hidden>
    <div id="cmisDynamicModalCard" class="modal-card" style="max-width:560px;max-height:92vh;overflow-y:auto"></div>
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
        currentUser: null,
        overview: null,
        selectedDeviceId: '',
        mainTab: 'overview',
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
        wallCatFilter: 'ALL',
        wallGroupFilter: '',
        wallCols: Number(localStorage.getItem('cr_wall_cols') || 3) || 3,
        wallOnlyOnline: true,
        wallBlobUrls: {},
        wallLastFetchMs: {},
        wallFetchingIds: new Set(),
        schedulesFormDirty: false,
        renderSigs: {},
        cmisMap: { p: '', w: '', s: '', b: '', issues: false, hot: '', leaflet: null, leafletBranchId: '' },
        cmisAlerts: { q: '', source: '', level: '', provinceId: '', category: '', showAck: false, list: [], counts: null, checkedAtMs: 0, loading: false },
        cmisAssign: { tab: 'pending', selKey: '', q: '', moving: null, form: null },
        cmisCommands: { q: '', list: [] },
        cmisUnits: { sel: ['', '', ''] },
        cmisUsers: { users: [], audit: [] },
        cmisRevealedKeys: {}
      };

      const CMIS_ROLE_RANK = { viewer: 1, operator: 2, admin: 3 };
      const CMIS_ROLE_LABEL = { admin: 'Quản trị viên', operator: 'Kỹ thuật vận hành', viewer: 'Chỉ xem' };
      const CMIS_ST_COLOR = { ok: '#16A34A', warn: '#D97706', down: '#DC2626', maint: '#6B7280', empty: '#94A3B8', pending: '#2563EB', info: '#0284C7' };
      const CMIS_ST_LABEL = { ok: 'Bình thường', warn: 'Cảnh báo', down: 'Mất tín hiệu', maint: 'Bảo trì', empty: 'Chưa có Box', pending: 'Chờ gán', info: 'Thông tin' };

      const CMIS_DEV_ICONS = {
        internet: "<svg aria-hidden='true' width='SZ' height='SZ' viewBox='0 0 64 64'><circle cx='32' cy='32' r='27' fill='#3A7DC4'/><path d='M19 13c6 2 9 7 6 11s-9 3-10 9c-1 4 2 8-1 11-4-4-8-10-8-16 0-6 5-12 13-15z' fill='#8DB33A'/><path d='M38 9c5 3 3 8 8 9s8 4 9 10c-4 1-6-2-9 0s0 8-4 11-8-1-7-6 6-6 4-10-6-3-5-8 2-6 4-6z' fill='#8DB33A'/><circle cx='32' cy='32' r='27' fill='none' stroke='#2C5F96' stroke-width='2'/></svg>",
        modem: "<svg aria-hidden='true' width='SZ' height='SZ' viewBox='0 0 64 64'><line x1='17' y1='26' x2='14' y2='11' stroke='#4A4E57' stroke-width='3' stroke-linecap='round'/><line x1='47' y1='26' x2='50' y2='11' stroke='#4A4E57' stroke-width='3' stroke-linecap='round'/><polygon points='12,25 52,25 57,31 7,31' fill='#6B707A'/><rect x='7' y='31' width='50' height='15' rx='2' fill='#4A4E57'/><rect x='12' y='36' width='12' height='3' rx='1' fill='#60A5FA'/><circle cx='38' cy='38' r='1.8' fill='#F59E0B'/><circle cx='43' cy='38' r='1.8' fill='#F59E0B'/><circle cx='48' cy='38' r='1.8' fill='#F59E0B'/><circle cx='53' cy='38' r='1.8' fill='#F59E0B'/></svg>",
        switch: "<svg aria-hidden='true' width='SZ' height='SZ' viewBox='0 0 64 64'><polygon points='8,22 56,22 61,28 3,28' fill='#4B5A70'/><rect x='3' y='28' width='58' height='14' rx='2' fill='#2E3A4B'/><rect x='7' y='32' width='5' height='4' rx='1' fill='#EF4444'/><rect x='16' y='31' width='4' height='6' rx='1' fill='#E5EDF7'/><rect x='24' y='31' width='4' height='6' rx='1' fill='#E5EDF7'/><rect x='32' y='31' width='4' height='6' rx='1' fill='#E5EDF7'/><rect x='40' y='31' width='4' height='6' rx='1' fill='#E5EDF7'/><rect x='48' y='31' width='4' height='6' rx='1' fill='#E5EDF7'/></svg>",
        box: "<svg aria-hidden='true' width='SZ' height='SZ' viewBox='0 0 64 64'><polygon points='6,27 36,18 58,25 28,34' fill='#6AA8E0'/><polygon points='6,27 28,34 28,49 6,42' fill='#2F6FB5'/><polygon points='28,34 58,25 58,40 28,49' fill='#245A96'/><circle cx='50' cy='34' r='1.8' fill='#A7F3D0'/><line x1='33' y1='40' x2='43' y2='37' stroke='#6AA8E0' stroke-width='1.5'/></svg>",
        scanner: "<svg aria-hidden='true' width='SZ' height='SZ' viewBox='0 0 64 64'><rect x='29' y='44' width='6' height='12' fill='#9CA3AF'/><rect x='21' y='55' width='22' height='4' rx='2' fill='#6B7280'/><rect x='15' y='3' width='34' height='43' rx='5' fill='#2F6FB5'/><rect x='19' y='10' width='26' height='31' rx='2' fill='#0F2A4A'/><circle cx='32' cy='22' r='6' fill='none' stroke='#7DD3FC' stroke-width='1.8'/><path d='M22 38c2-6 6-8 10-8s8 2 10 8' fill='none' stroke='#7DD3FC' stroke-width='1.8'/></svg>",
        server: "<svg aria-hidden='true' width='SZ' height='SZ' viewBox='0 0 64 64'><polygon points='18,8 42,8 48,4 24,4' fill='#6AA8E0'/><polygon points='42,8 48,4 48,56 42,60' fill='#245A96'/><rect x='18' y='8' width='24' height='52' fill='#2F6FB5'/><rect x='22' y='14' width='16' height='4' fill='#6AA8E0'/><rect x='22' y='21' width='16' height='4' fill='#6AA8E0'/><rect x='22' y='28' width='16' height='4' fill='#6AA8E0'/><circle cx='34' cy='52' r='2' fill='#A7F3D0'/></svg>",
        school: "<svg aria-hidden='true' width='SZ' height='SZ' viewBox='0 0 64 64'><line x1='32' y1='4' x2='32' y2='14' stroke='#92400E' stroke-width='2'/><polygon points='32,4 42,6.5 32,9' fill='#DC2626'/><polygon points='4,27 32,13 60,27' fill='#B45309'/><rect x='8' y='27' width='48' height='29' fill='#FDE68A' stroke='#B45309' stroke-width='2'/><rect x='28' y='42' width='8' height='14' fill='#92400E'/><rect x='13' y='32' width='8' height='7' fill='#60A5FA'/><rect x='43' y='32' width='8' height='7' fill='#60A5FA'/></svg>",
        province: "<svg aria-hidden='true' width='SZ' height='SZ' viewBox='0 0 64 64'><ellipse cx='32' cy='58' rx='14' ry='3' fill='#CBD5E1'/><path d='M32 4c-11 0-20 9-20 20 0 15 20 34 20 34s20-19 20-34c0-11-9-20-20-20z' fill='#1D4ED8'/><circle cx='32' cy='24' r='8' fill='#FFFFFF'/></svg>",
        ward: "<svg aria-hidden='true' width='SZ' height='SZ' viewBox='0 0 64 64'><ellipse cx='32' cy='58' rx='14' ry='3' fill='#CBD5E1'/><path d='M32 4c-11 0-20 9-20 20 0 15 20 34 20 34s20-19 20-34c0-11-9-20-20-20z' fill='#0891B2'/><circle cx='32' cy='24' r='8' fill='#FFFFFF'/></svg>",
        branch: "<svg aria-hidden='true' width='SZ' height='SZ' viewBox='0 0 64 64'><rect x='10' y='14' width='30' height='44' rx='2' fill='#E0E7FF' stroke='#4338CA' stroke-width='2'/><rect x='40' y='28' width='16' height='30' rx='2' fill='#C7D2FE' stroke='#4338CA' stroke-width='2'/><rect x='15' y='20' width='7' height='6' fill='#6366F1'/><rect x='28' y='20' width='7' height='6' fill='#6366F1'/><rect x='15' y='31' width='7' height='6' fill='#6366F1'/><rect x='28' y='31' width='7' height='6' fill='#6366F1'/><rect x='21' y='46' width='8' height='12' fill='#4338CA'/></svg>"
      };

      function cmisDevIcon(kind, size) {
        const tpl = CMIS_DEV_ICONS[kind] || CMIS_DEV_ICONS.box;
        return tpl.replace(/SZ/g, String(size || 32));
      }

      function escHtml(s) {
        return String(s == null ? '' : s)
          .replace(/&/g, '&amp;')
          .replace(/</g, '&lt;')
          .replace(/>/g, '&gt;')
          .replace(/"/g, '&quot;')
          .replace(/'/g, '&#39;');
      }

      function highlightMatchHtml(rawText, queryStr) {
        const src = String(rawText == null ? '' : rawText);
        const q = String(queryStr || '').trim().toLowerCase();
        if (!q || !src) return escHtml(src);
        const parts = q.split(' ').filter(function (t) { return t.length >= 1; });
        const token = parts[0] || '';
        if (!token) return escHtml(src);
        const lower = src.toLowerCase();
        let out = '';
        let pos = 0;
        while (pos < src.length) {
          const idx = lower.indexOf(token, pos);
          if (idx < 0) {
            out += escHtml(src.slice(pos));
            break;
          }
          out += escHtml(src.slice(pos, idx));
          out += '<mark class="diag-hl">' + escHtml(src.slice(idx, idx + token.length)) + '</mark>';
          pos = idx + token.length;
        }
        return out;
      }

      const CMIS_UI_SVG = {
        all_err: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="7"/><path d="M21 21l-4.35-4.35M11 8v3.5M11 14.5h.01"/></svg>',
        srv_err: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="3" width="20" height="7" rx="2"/><rect x="2" y="14" width="20" height="7" rx="2"/><circle cx="6" cy="6.5" r="1"/><circle cx="6" cy="17.5" r="1"/></svg>',
        off_err: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M1 1l22 22M16.72 11.06A10.94 10.94 0 0 1 19 12.55M5 12.55a10.94 10.94 0 0 1 5.17-2.39M10.71 5.05A16 16 0 0 1 22.58 9M1.42 9a15.91 15.91 0 0 1 4.7-2.88M8.53 16.11a6 6 0 0 1 6.95 0M12 20h.01"/></svg>',
        hw_err: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="4" width="16" height="16" rx="2"/><rect x="9" y="9" width="6" height="6"/><path d="M9 1v3M15 1v3M9 20v3M15 20v3M20 9h3M20 14h3M1 9h3M1 14h3"/></svg>',
        sync_err: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="23 4 23 10 17 10"/><polyline points="1 20 1 14 7 14"/><path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15"/></svg>',
        log_err: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="4 17 10 11 4 5"/><line x1="12" y1="19" x2="20" y2="19"/></svg>'
      };

      function cmisStatusTag(st, customLabel) {
        const key = st || 'empty';
        const lbl = customLabel || CMIS_ST_LABEL[key] || key;
        let cls = 'tag';
        if (key === 'ok') cls = 'tag tag-ok';
        else if (key === 'warn') cls = 'tag tag-warn';
        else if (key === 'down') cls = 'tag tag-err';
        else if (key === 'pending' || key === 'info') cls = 'tag tag-info';
        return '<span class="' + cls + '">' + escHtml(lbl) + '</span>';
      }

      function cmisAgo(ms) {
        if (!ms) return 'chưa rõ';
        const diffSec = Math.max(0, Math.floor((Date.now() - Number(ms)) / 1000));
        if (diffSec < 45) return 'vừa xong';
        const mins = Math.floor(diffSec / 60);
        if (mins < 60) return mins + ' phút trước';
        const hrs = Math.floor(mins / 60);
        if (hrs < 24) return hrs + ' giờ trước';
        return Math.floor(hrs / 24) + ' ngày trước';
      }

      function cmisFmtDt(ms) {
        if (!ms) return '—';
        try { return new Date(Number(ms)).toLocaleString('vi-VN', { hour12: false }); }
        catch (_) { return '—'; }
      }

      function canUserMinRole(minRole) {
        const u = state.currentUser || (state.overview && state.overview.currentUser) || { role: 'admin' };
        return (CMIS_ROLE_RANK[u.role] || 1) >= (CMIS_ROLE_RANK[minRole] || 99);
      }

      function applyRbacUiVisibility() {
        const u = state.currentUser || (state.overview && state.overview.currentUser);
        if (u && $('cmisUserRoleBadge')) {
          const scopeTxt = (Array.isArray(u.provinceIds) && u.provinceIds.length > 0)
            ? (' · ' + u.provinceIds.length + ' tỉnh')
            : ' · Toàn quốc';
          $('cmisUserRoleBadge').textContent = (u.name || u.username) + ' · ' + (CMIS_ROLE_LABEL[u.role] || u.role) + scopeTxt;
        }
        document.querySelectorAll('[data-min-role]').forEach(function (el) {
          const reqRole = el.getAttribute('data-min-role');
          el.hidden = !canUserMinRole(reqRole);
        });
        if ((state.mainTab === 'units' || state.mainTab === 'users' || state.mainTab === 'remote') && !canUserMinRole('admin')) {
          switchMainTab('overview');
        } else if ((state.mainTab === 'assign' || state.mainTab === 'batch') && !canUserMinRole('operator')) {
          switchMainTab('overview');
        }
      }

      function openCmisModal(htmlContent, maxWidthPx) {
        const wrap = $('cmisDynamicModal');
        const card = $('cmisDynamicModalCard');
        if (!wrap || !card) return null;
        card.style.maxWidth = (maxWidthPx || 560) + 'px';
        card.innerHTML = htmlContent;
        wrap.hidden = false;
        return card;
      }

      function closeCmisModal() {
        const wrap = $('cmisDynamicModal');
        const card = $('cmisDynamicModalCard');
        if (wrap) wrap.hidden = true;
        if (card) card.innerHTML = '';
      }

      function $(id) { return document.getElementById(id); }

      function sigChanged(key, nextSig) {
        if (state.renderSigs[key] === nextSig) return false;
        state.renderSigs[key] = nextSig;
        return true;
      }

      function spawnTapRipple() {
        return;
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
            } else if (msg.type === 'screenshot_ready') {
              if (state.mainTab === 'fleet' && msg.deviceId === state.selectedDeviceId) {
                fetchLiveScreenshot();
              } else if (state.mainTab === 'wall' && msg.deviceId) {
                fetchSingleWallCardShot(msg.deviceId);
              }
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
        if (data.currentUser) state.currentUser = data.currentUser;
        applyRbacUiVisibility();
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
        const mdnsPart = ov.mdnsUrl ? (ov.mdnsUrl + ' • ') : '';
        const pubStr = ov.effectivePublicUrl ? (' • Từ nhà (Internet): ' + ov.effectivePublicUrl) : '';
        $('topServerAddress').textContent = 'LAN: ' + mdnsPart + lanStr + pubStr;
        $('quickServerUrlBox').textContent = 'Địa chỉ nhập vào TV Box: ' + (ov.effectivePublicUrl || ov.mdnsUrl || (ov.lanUrls && ov.lanUrls[0]) || location.origin);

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
        renderTvWallTab(allDevs, groupNames);
        renderBatchSelectionTab(allDevs, gStats);
        renderSelectedDevice();
        renderRemoteAccessTab(ov);
        updateCmisShellBadgesAndActiveTab(ov);
      }

      function getFilteredWallDevices(allDevs) {
        return (allDevs || []).filter(function (d) {
          if (state.wallOnlyOnline && !d.online) return false;
          const cat = isPaluzzBox(d) ? 'PALUZZ_BOX' : 'TV_BOX';
          if (state.wallCatFilter !== 'ALL' && cat !== state.wallCatFilter) return false;
          if (state.wallGroupFilter && d.schoolGroup !== state.wallGroupFilter) return false;
          return true;
        });
      }

      function renderTvWallTab(allDevs, groupNames) {
        const gSel = $('wallGroupSelect');
        if (gSel) {
          const prevVal = state.wallGroupFilter;
          const gSig = JSON.stringify(groupNames || []);
          if (sigChanged('wallGroups', gSig)) {
            gSel.textContent = '';
            const oAll = document.createElement('option');
            oAll.value = '';
            oAll.textContent = 'Tất cả nhóm / trường';
            gSel.appendChild(oAll);
            (groupNames || []).forEach(function (gn) {
              const o = document.createElement('option');
              o.value = gn;
              o.textContent = gn;
              gSel.appendChild(o);
            });
          }
          if (prevVal && !(groupNames || []).includes(prevVal)) state.wallGroupFilter = '';
          gSel.value = state.wallGroupFilter;
        }
        if ($('wallColsSelect')) $('wallColsSelect').value = String(state.wallCols || 3);
        const grid = $('wallGridContainer');
        if (!grid) return;
        grid.style.setProperty('--wall-cols', String(state.wallCols || 3));

        const filtered = getFilteredWallDevices(allDevs);
        if ($('wallCountBadge')) {
          $('wallCountBadge').textContent = filtered.length + ' màn hình';
        }
        if (state.mainTab !== 'wall') return;

        const wallSig = JSON.stringify([
          state.wallCols,
          filtered.map(function (d) {
            return [
              d.deviceId, d.deviceName, d.schoolGroup, d.online, d.deviceCategory,
              d.usbScannersCount, d.fkTerminalsConnected, d.fkTerminalsTotal,
              d.attendanceRunning, d.totalCheckInsToday, d.offlinePendingCards, d.pendingCheckInCount
            ];
          })
        ]);
        if (!sigChanged('tvWallGrid', wallSig)) return;

        grid.textContent = '';
        if (!filtered.length) {
          const empty = document.createElement('div');
          empty.className = 'panel';
          empty.style.gridColumn = '1 / -1';
          empty.style.textAlign = 'center';
          empty.style.padding = '32px';
          empty.textContent = state.wallOnlyOnline
            ? 'Hiện chưa có TV Box nào đang trực tuyến khớp bộ lọc (bỏ tích "Chỉ máy Online" nếu muốn xem cả máy đang tắt).'
            : 'Chưa có TV Box nào trong danh sách.';
          grid.appendChild(empty);
          return;
        }

        filtered.forEach(function (d) {
          const isPz = isPaluzzBox(d);
          const card = document.createElement('div');
          card.className = 'wall-card';

          const top = document.createElement('div');
          top.style.display = 'flex';
          top.style.justifyContent = 'space-between';
          top.style.alignItems = 'center';
          top.style.gap = '6px';

          const leftTitle = document.createElement('div');
          leftTitle.style.display = 'flex';
          leftTitle.style.alignItems = 'center';
          leftTitle.style.gap = '7px';
          leftTitle.style.minWidth = '0';
          leftTitle.style.flex = '1';
          const dot = document.createElement('span');
          dot.className = 'dot' + (d.online ? '' : ' is-off');
          const nm = document.createElement('strong');
          nm.style.fontSize = '0.86rem';
          nm.style.overflow = 'hidden';
          nm.style.textOverflow = 'ellipsis';
          nm.style.whiteSpace = 'nowrap';
          nm.textContent = d.deviceName;
          leftTitle.appendChild(dot);
          leftTitle.appendChild(nm);

          const catTag = document.createElement('span');
          catTag.className = 'tag ' + (isPz ? 'tag-ok' : 'tag-info');
          catTag.style.fontSize = '0.68rem';
          catTag.style.padding = '2px 7px';
          catTag.textContent = isPz ? '🟩 Paluzz' : '🟦 CardReader';
          top.appendChild(leftTitle);
          top.appendChild(catTag);

          const screen = document.createElement('div');
          screen.className = 'wall-screen';
          screen.title = 'Bấm để mở điều khiển chi tiết máy "' + d.deviceName + '"';
          const img = document.createElement('img');
          img.id = 'wall-img-' + d.deviceId;
          img.alt = d.deviceName;
          const existingBlob = state.wallBlobUrls[d.deviceId];
          if (existingBlob && d.online) {
            img.src = existingBlob;
            img.hidden = false;
          } else {
            img.hidden = true;
          }
          const ph = document.createElement('div');
          ph.id = 'wall-empty-' + d.deviceId;
          ph.className = 'preview-empty';
          ph.style.fontSize = '0.78rem';
          ph.hidden = Boolean(existingBlob && d.online);
          ph.textContent = d.online ? 'Đang tải khung hình trực tiếp...' : 'Thiết bị đang ngoại tuyến';

          const hud = document.createElement('span');
          hud.className = 'preview-hud';
          hud.textContent = '📁 ' + (d.schoolGroup || 'Chưa đặt nhóm');
          screen.appendChild(img);
          screen.appendChild(ph);
          screen.appendChild(hud);
          screen.addEventListener('click', function () {
            selectDevice(d.deviceId);
            switchMainTab('fleet');
          });

          const foot = document.createElement('div');
          foot.style.display = 'flex';
          foot.style.justifyContent = 'space-between';
          foot.style.alignItems = 'center';
          foot.style.gap = '6px';
          foot.style.flexWrap = 'wrap';

          const meta = document.createElement('span');
          meta.className = 'dev-meta';
          meta.textContent = isPz
            ? ((d.attendanceRunning ? 'Trực 24/7' : 'Tạm dừng') + ' • Máy: ' + (d.fkTerminalsConnected || 0) + '/' + (d.fkTerminalsTotal || 0) + ' • Nay: ' + (d.totalCheckInsToday || 0))
            : ('USB: ' + (d.usbScannersCount || 0) + ' đầu đọc' + ((d.offlinePendingCards || 0) > 0 ? (' • Tồn: ' + d.offlinePendingCards) : ''));

          const btnWrap = document.createElement('div');
          btnWrap.style.display = 'flex';
          btnWrap.style.gap = '5px';
          const btnCtrl = document.createElement('button');
          btnCtrl.type = 'button';
          btnCtrl.className = 'dev-mini-btn';
          btnCtrl.textContent = '🎛 Điều khiển';
          btnCtrl.addEventListener('click', function () {
            selectDevice(d.deviceId);
            switchMainTab('fleet');
          });
          btnWrap.appendChild(btnCtrl);
          if (d.online && d.wsConnected) {
            const btnWeb = document.createElement('button');
            btnWeb.type = 'button';
            btnWeb.className = 'dev-mini-btn';
            btnWeb.textContent = '🌐 Web riêng';
            btnWeb.addEventListener('click', function () {
              window.open('/remote-console/' + encodeURIComponent(d.deviceId) + '/', '_blank');
            });
            btnWrap.appendChild(btnWeb);
          }

          foot.appendChild(meta);
          foot.appendChild(btnWrap);
          card.appendChild(top);
          card.appendChild(screen);
          card.appendChild(foot);
          grid.appendChild(card);
        });
      }

      async function fetchSingleWallCardShot(deviceId) {
        if (!deviceId || state.mainTab !== 'wall' || document.hidden) return;
        if (state.wallFetchingIds.has(deviceId)) return;
        if (state.wallFetchingIds.size >= 4) return;
        state.wallFetchingIds.add(deviceId);
        state.wallLastFetchMs[deviceId] = Date.now();
        try {
          const resp = await fetch('/api/admin/devices/' + encodeURIComponent(deviceId) + '/screenshot?t=' + Date.now(), {
            headers: authHeaders(false),
            cache: 'no-store'
          });
          if (resp.status === 200) {
            const blob = await resp.blob();
            const nextUrl = URL.createObjectURL(blob);
            const prevUrl = state.wallBlobUrls[deviceId];
            state.wallBlobUrls[deviceId] = nextUrl;
            const imgEl = $('wall-img-' + deviceId);
            const emptyEl = $('wall-empty-' + deviceId);
            if (imgEl) {
              imgEl.src = nextUrl;
              imgEl.hidden = false;
            }
            if (emptyEl) emptyEl.hidden = true;
            if (prevUrl) setTimeout(function () { URL.revokeObjectURL(prevUrl); }, 200);
          }
        } catch (_) {
        } finally {
          state.wallFetchingIds.delete(deviceId);
        }
      }

      function refreshWallScreenshotsTick(forceNow) {
        if (state.mainTab !== 'wall' || document.hidden || !state.overview) return;
        const visibleOnline = getFilteredWallDevices(state.overview.devices || []).filter(function (d) { return d.online; }).slice(0, 36);
        if (!visibleOnline.length) return;
        const ids = visibleOnline.map(function (d) { return d.deviceId; });
        if (state.ws && state.ws.readyState === 1) {
          try { state.ws.send(JSON.stringify({ type: 'watch_wall', deviceIds: ids })); } catch (_) {}
        }
        const now = Date.now();
        ids.forEach(function (id, idx) {
          const lastMs = state.wallLastFetchMs[id] || 0;
          if (forceNow || (now - lastMs) >= 4200) {
            setTimeout(function () { fetchSingleWallCardShot(id); }, idx * 140);
          }
        });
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
        if (parts.length === 4 && parts.every(function (x) { return /^[0-9]+$/.test(x); })) {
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
        try { return new URL(urlStr).pathname.replace(/[/]+$/, '') || '/'; } catch (_) { return ''; }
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

      function formatUptimeVi(sec) {
        const s = Math.max(0, Number(sec) || 0);
        const days = Math.floor(s / 86400);
        const hrs = Math.floor((s % 86400) / 3600);
        const mins = Math.floor((s % 3600) / 60);
        if (days > 0) return days + ' ngày ' + hrs + ' giờ ' + mins + ' phút';
        if (hrs > 0) return hrs + ' giờ ' + mins + ' phút';
        return mins + ' phút ' + (s % 60) + ' giây';
      }

      function renderRemoteAccessTab(ov) {
        if ($('infoMdnsUrl')) {
          $('infoMdnsUrl').textContent = ov.mdnsUrl || ('http://webtong.local:' + ov.port);
        }
        $('infoLanUrls').textContent = (ov.lanUrls && ov.lanUrls.length) ? ov.lanUrls.join('  |  ') : ('http://localhost:' + ov.port);
        $('infoPublicUrl').textContent = ov.effectivePublicUrl || 'Chưa bật (Bấm "Bật Link Truy Cập Từ Xa" bên dưới hoặc nhập tên miền Cloudflare Tunnel)';
        if ($('ssServerTitle') && document.activeElement !== $('ssServerTitle')) {
          $('ssServerTitle').value = ov.serverTitle || 'Trung Tâm Điều Khiển TV Box Từ Xa';
        }
        if ($('ssMdnsHost') && document.activeElement !== $('ssMdnsHost')) {
          $('ssMdnsHost').value = ov.mdnsHostName || 'webtong';
        }
        if (document.activeElement !== $('ssPublicUrl')) {
          $('ssPublicUrl').value = ov.publicServerUrl || '';
        }
        $('ssAutoApprove').checked = ov.autoApproveAllBoxes !== false;
        $('tunnelStatusText').textContent = (ov.tunnel && ov.tunnel.message) || '';
        $('infoEnrollKey').textContent = ov.enrollmentKey || '';

        const cfBadge = $('cloudflaredBinBadge');
        if (cfBadge && ov.tunnel) {
          if (ov.tunnel.installing) {
            cfBadge.textContent = '⬇ Đang tự tải cloudflared...';
            cfBadge.className = 'tag tag-warn';
          } else if (ov.tunnel.binaryInstalled) {
            cfBadge.textContent = '✓ Cloudflared sẵn sàng';
            cfBadge.className = 'tag tag-ok';
          } else {
            cfBadge.textContent = 'Chưa có cloudflared (tự tải khi bật)';
            cfBadge.className = 'tag tag-info';
          }
        }

        const sch = ov.schedules || {};
        if ($('schedulesForm') && !state.schedulesFormDirty) {
          if ($('schMorningEnabled')) $('schMorningEnabled').checked = sch.morningSyncEnabled !== false;
          if ($('schMorningTime') && document.activeElement !== $('schMorningTime')) $('schMorningTime').value = sch.morningSyncTime || '05:45';
          if ($('schOtaEnabled')) $('schOtaEnabled').checked = sch.nightlyOtaEnabled !== false;
          if ($('schOtaTime') && document.activeElement !== $('schOtaTime')) $('schOtaTime').value = sch.nightlyOtaTime || '02:30';
          if ($('schReportEnabled')) $('schReportEnabled').checked = Boolean(sch.dailyReportEnabled);
          if ($('schReportTime') && document.activeElement !== $('schReportTime')) $('schReportTime').value = sch.dailyReportTime || '18:00';
        }

        const hBox = $('serverHealthBox');
        if (hBox && ov.serverHealth) {
          const sh = ov.serverHealth;
          const hSig = JSON.stringify(sh);
          if (sigChanged('serverHealth', hSig)) {
            hBox.textContent = '';
            const metrics = [
              ['Thời gian chạy liên tục', formatUptimeVi(sh.uptimeSeconds)],
              ['Bộ nhớ RAM Server', sh.rssMb + ' MB RSS (Heap ' + sh.heapUsedMb + ' MB)'],
              ['Kết nối WebSocket sống', sh.wsDeviceConnections + ' TV Box • ' + sh.wsAdminConnections + ' Quản trị'],
              ['Cơ sở dữ liệu & Ảnh Cache', sh.dbSizeKb + ' KB DB • ' + sh.screenshotCacheCount + ' ảnh RAM'],
              ['Phát sóng tự nhận LAN', (sh.udpBeaconActive ? 'UDP 53541: Đang bật' : 'UDP: Tắt') + ' • ' + (sh.mdnsActive ? 'mDNS .local: Bật' : 'mDNS: Chế độ OS')],
              ['Nền tảng Máy Chủ', sh.platform + ' • Node ' + sh.nodeVersion]
            ];
            metrics.forEach(function (pair) {
              const cell = document.createElement('div');
              cell.className = 'health-kv';
              const k = document.createElement('span');
              k.className = 'label';
              k.style.fontSize = '0.72rem';
              k.textContent = pair[0];
              const v = document.createElement('strong');
              v.className = 'mono';
              v.style.fontSize = '0.8rem';
              v.textContent = pair[1];
              cell.appendChild(k);
              cell.appendChild(v);
              hBox.appendChild(cell);
            });
          }
        }

        const bkBox = $('localBackupsList');
        if (bkBox) {
          const bks = Array.isArray(ov.localBackups) ? ov.localBackups : [];
          const bkSig = JSON.stringify(bks);
          if (sigChanged('localBackups', bkSig)) {
            bkBox.textContent = '';
            if (!bks.length) {
              const emptyBk = document.createElement('div');
              emptyBk.className = 'panel-sub';
              emptyBk.textContent = 'Chưa có bản sao lưu cục bộ nào (tự tạo sau vài giây khởi chạy).';
              bkBox.appendChild(emptyBk);
            } else {
              bks.forEach(function (b) {
                const row = document.createElement('div');
                row.className = 'log-line';
                row.style.display = 'flex';
                row.style.justifyContent = 'space-between';
                row.style.alignItems = 'center';
                row.style.gap = '8px';
                row.style.flexWrap = 'wrap';

                const info = document.createElement('span');
                const cntTxt = (b.deviceCount !== null && b.deviceCount !== undefined) ? (' • ' + b.deviceCount + ' máy') : '';
                info.textContent = b.name + ' (' + (b.modifiedAtText || '') + cntTxt + ' • ' + b.sizeKb + ' KB)';

                const acts = document.createElement('div');
                acts.style.display = 'flex';
                acts.style.gap = '5px';

                const btnDl = document.createElement('button');
                btnDl.type = 'button';
                btnDl.className = 'dev-mini-btn';
                btnDl.textContent = '⬇ Tải';
                btnDl.addEventListener('click', function () {
                  window._crDownloadLocalBackup(b.name);
                });

                const btnRes = document.createElement('button');
                btnRes.type = 'button';
                btnRes.className = 'dev-mini-btn';
                btnRes.textContent = '♻ Khôi phục';
                btnRes.addEventListener('click', function () {
                  window._crRestoreLocalBackup(b.name);
                });

                acts.appendChild(btnDl);
                acts.appendChild(btnRes);
                row.appendChild(info);
                row.appendChild(acts);
                bkBox.appendChild(row);
              });
            }
          }
        }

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
        const isScanningLan = Boolean(dev.busyScanningOrConnecting && /quét|dò|discover|scan/i.test(String(dev.statusHint || '')));
        if ($('btnCcScanLan')) {
          $('btnCcScanLan').textContent = isScanningLan ? '⏹ Dừng Quét LAN Ngay' : '🔍 Quét & Nối LAN (Hik + FK)';
          $('btnCcScanLan').className = 'btn ' + (isScanningLan ? 'btn-danger' : 'btn-primary');
        }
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

      // ======================================================================
      // CÁC PHÂN MỤC HỢP NHẤT CMIS (cmis.io.vn): TỔNG QUAN, SƠ ĐỒ BEZIER & BẢN ĐỒ,
      // CẢNH BÁO, GÁN BOX 4 CẤP, NHẬT KÝ LỆNH, ĐƠN VỊ, NGƯỜI DÙNG & MÃ KẾT NỐI
      // ======================================================================

      function updateCmisShellBadgesAndActiveTab(ov) {
        if (!ov) return;
        const dom = ov.primaryDomain || 'cmis.io.vn';
        if ($('sideDomainText')) $('sideDomainText').textContent = dom + ' · v' + (ov.serverVersion || '2.0.0');
        if ($('loginDomainSubtitle')) $('loginDomainSubtitle').textContent = dom + ' · Hệ thống quản trị tập trung';
        const sum = ov.summary || {};
        const totBox = Number(sum.totalDevices) || 0;
        const onBox = Number(sum.onlineDevices) || 0;
        const pct = totBox > 0 ? Math.round((onBox / totBox) * 1000) / 10 : 100;
        if ($('cmisLivePctPill')) {
          $('cmisLivePctPill').textContent = totBox > 0 ? (pct + '% Box đang bật') : 'Chưa có Box';
          $('cmisLivePctPill').className = 'tag ' + (totBox === 0 ? 'tag-info' : (pct >= 95 ? 'tag-ok' : 'tag-warn'));
        }
        if ($('sideLiveSummaryText')) {
          $('sideLiveSummaryText').textContent =
            onBox + '/' + totBox + ' Box trực tuyến · ' +
            (sum.totalScannersOk || 0) + '/' + (sum.totalScannersAll || 0) + ' máy quét';
        }
        const alCnt = Number(ov.cmisDiagCount !== undefined ? ov.cmisDiagCount : ov.cmisAlertsCount) || 0;
        const pendCnt = Number(ov.cmisPendingAssignCount) || 0;
        if ($('navBadgeAlerts')) {
          $('navBadgeAlerts').hidden = alCnt <= 0;
          $('navBadgeAlerts').textContent = alCnt > 99 ? '99+' : String(alCnt);
        }
        if ($('topAlertCountTxt')) {
          $('topAlertCountTxt').textContent = String(alCnt);
        }
        if ($('btnTopAlerts')) {
          $('btnTopAlerts').className = 'btn btn-sm ' + (alCnt > 0 ? 'btn-danger' : 'btn-secondary');
        }
        if ($('navBadgePending')) {
          $('navBadgePending').hidden = pendCnt <= 0;
          $('navBadgePending').textContent = pendCnt > 99 ? '99+' : String(pendCnt);
        }
        if ($('fleetHardwareKpiBar')) {
          $('fleetHardwareKpiBar').hidden = !(state.mainTab === 'fleet' || state.mainTab === 'wall' || state.mainTab === 'batch');
        }
        if ($('cpUser') && state.currentUser && document.activeElement !== $('cpUser')) {
          $('cpUser').value = state.currentUser.username || 'admin';
        }

        if (state.mainTab === 'overview') renderCmisOverviewTab();
        else if (state.mainTab === 'map') renderCmisMapTab();
        else if (state.mainTab === 'alerts') renderCmisAlertsTab(false);
        else if (state.mainTab === 'assign') renderCmisAssignTab();
        else if (state.mainTab === 'remote') renderCmisSettingsTopPanel(ov);
      }

      function jumpToFleetDevice(deviceIdOrKey) {
        const all = (state.overview && state.overview.devices) || [];
        const matched = all.find(function (d) { return d.deviceId === deviceIdOrKey || d.key === deviceIdOrKey; });
        if (matched) {
          state.categoryFilter = 'ALL';
          state.healthFilter = 'ALL';
          state.schoolFilter = '';
          state.tagFilter = '';
          switchMainTab('fleet');
          selectDevice(matched.deviceId);
        } else {
          switchMainTab('fleet');
        }
      }

      function renderCmisOverviewTab() {
        const el = $('main-tab-overview');
        const ov = state.overview;
        if (!el || !ov) return;
        const uTree = ov.cmisUnits || { provinces: [], wards: [], schools: [], branches: [], total: { branches: 0, schools: 0, boxTotal: 0, boxOn: 0, scanTotal: 0, scanOk: 0, down: 0, warn: 0 } };
        const sum = ov.summary || {};
        const devs = ov.devices || [];
        const alerts = ov.cmisAlerts || [];
        const alCnt = Number(ov.cmisAlertsCount) || 0;
        const pendCnt = Number(ov.cmisPendingAssignCount) || 0;
        const u = state.currentUser || ov.currentUser || { provinceIds: [] };
        const scopeTxt = (u.provinceIds && u.provinceIds.length) ? (u.provinceIds.length + ' tỉnh/thành được giao') : 'Toàn quốc';
        const totBoxes = Number(sum.totalDevices) || 0;
        const onBoxes = Number(sum.onlineDevices) || 0;
        const totScan = Number(sum.totalScannersAll) || 0;
        const okScan = Number(sum.totalScannersOk) || 0;
        const pct = function (a, b) { return b ? (Math.round((a / b) * 1000) / 10) : 0; };

        const versionsMap = {};
        devs.forEach(function (d) {
          const lbl = (isPaluzzBox(d) ? 'Paluzz Chấm Công v' : 'CardReader Quẹt Thẻ v') + (d.appVersion || d.versionName || '1.0');
          versionsMap[lbl] = (versionsMap[lbl] || 0) + 1;
        });
        const versionsArr = Object.keys(versionsMap).map(function (k) { return [k, versionsMap[k]]; }).sort(function (a, b) { return b[1] - a[1]; });
        const offlineList = devs.filter(function (d) { return !d.online && !d.maintenance; }).slice(0, 8);

        const ovSig = JSON.stringify([
          uTree.provinces.map(function (p) { return [p.id, p.name, p.stats]; }),
          totBoxes, onBoxes, totScan, okScan, alCnt, pendCnt, ov.hasDemoDevices,
          alerts.slice(0, 6).map(function (a) { return [a.id, a.ack]; }),
          offlineList.map(function (d) { return [d.key, d.lastSeenMs]; }),
          versionsArr
        ]);
        if (!sigChanged('cmisOverviewTab', ovSig)) return;

        const lvlMap = { critical: ['down', 'Nghiêm trọng'], warning: ['warn', 'Cảnh báo'], info: ['info', 'Thông tin'] };
        let provHtml = '';
        if (uTree.provinces.length > 0) {
          provHtml = uTree.provinces.map(function (p) {
            const st = p.stats || {};
            const r = pct(st.boxOn || 0, st.boxTotal || 0);
            const c = r >= 99 ? '#16A34A' : (r >= 95 ? '#D97706' : '#DC2626');
            return '<div class="cmis-prov-row" data-jump-prov="' + escHtml(p.id) + '">' +
              '<span style="display:flex;align-items:center;gap:8px"><span class="dot" style="background:' + (CMIS_ST_COLOR[st.status] || '#94A3B8') + ';box-shadow:none"></span><b>' + escHtml(p.name) + '</b></span>' +
              '<div><div class="cmis-bar"><span style="width:' + (st.boxTotal ? r : 0) + '%;background:' + c + '"></span></div>' +
              '<span class="panel-sub" style="font-size:0.74rem">' + (st.branches || 0) + ' phân hiệu · Box ' + (st.boxOn || 0) + '/' + (st.boxTotal || 0) + ' · Máy quét ' + (st.scanOk || 0) + '/' + (st.scanTotal || 0) + '</span></div>' +
              '<b style="text-align:right;color:' + (st.boxTotal ? c : 'var(--text-muted)') + ';font-variant-numeric:tabular-nums">' + (st.boxTotal ? (r + '%') : '—') + '</b>' +
              '</div>';
          }).join('');
        } else {
          provHtml = '<div style="padding:22px;text-align:center">' +
            '<b style="display:block;margin-bottom:6px">Chưa khai báo danh mục Tỉnh/Thành › Trường › Phân hiệu 4 cấp</b>' +
            '<p class="panel-sub" style="max-width:54ch;margin:0 auto 14px">Bạn có thể tự động chuyển các Nhóm Trường hiện có của TV Box thành sơ đồ 4 cấp chỉ bằng 1 chạm, hoặc nạp bộ dữ liệu mẫu 6 tỉnh để xem thử bản đồ &amp; sơ đồ cây.</p>' +
            (canUserMinRole('admin')
              ? ('<div style="display:flex;gap:8px;justify-content:center;flex-wrap:wrap">' +
                 (totBoxes > 0 ? '<button type="button" class="btn btn-sm btn-primary" id="btnOvAutoImportUnits">⚡ Tự tạo Đơn vị 4 cấp từ Nhóm Trường hiện có</button>' : '') +
                 '<button type="button" class="btn btn-sm btn-secondary" id="btnOvGoUnits">🏫 Khai báo Tỉnh / Trường thủ công</button>' +
                 '<button type="button" class="btn btn-sm btn-accent" id="btnOvSeedDemo">✨ Tạo dữ liệu mẫu 6 tỉnh xem thử</button>' +
                 '</div>')
              : '') +
            '</div>';
        }

        el.innerHTML =
          '<div class="cmis-page-head">' +
            '<div><h1>Tổng quan vận hành (' + escHtml(ov.primaryDomain || 'cmis.io.vn') + ')</h1>' +
            '<p>Phạm vi: <b>' + escHtml(scopeTxt) + '</b> · 🟦 CardReader: <b>' + (sum.tvBoxOnline || 0) + '/' + (sum.tvBoxTotal || 0) + '</b> · 🟩 Paluzz: <b>' + (sum.paluzzBoxOnline || 0) + '/' + (sum.paluzzBoxTotal || 0) + '</b> (' + (sum.totalCheckInsToday || 0) + ' lượt chấm hôm nay)</p></div>' +
            '<div style="display:flex;gap:8px;flex-wrap:wrap">' +
              (ov.hasDemoDevices && canUserMinRole('admin') ? '<button type="button" class="btn btn-sm btn-danger" id="btnOvClearDemo">Xóa dữ liệu mẫu Demo</button>' : '') +
              '<button type="button" class="btn btn-sm btn-secondary" id="btnOvOpenDiag">Tìm kiếm &amp; Chẩn đoán lỗi</button>' +
              '<button type="button" class="btn btn-sm btn-secondary" id="btnOvOpenMap">Mở sơ đồ kết nối</button>' +
              '<button type="button" class="btn btn-sm btn-secondary" id="btnOvOpenFleet">Điều khiển sâu TV Box</button>' +
              (canUserMinRole('operator') && pendCnt > 0 ? ('<button type="button" class="btn btn-sm btn-primary" id="btnOvOpenAssign">' + pendCnt + ' Box chờ gán phân hiệu</button>') : '') +
            '</div>' +
          '</div>' +

          '<div class="cmis-kpis-4">' +
            '<div class="cmis-kpi-box"><div class="cmis-kpi-ic">' + cmisDevIcon('branch', 30) + '</div><div><div class="kpi-label">Phân hiệu đang giám sát</div><div class="cmis-kpi-val">' + (uTree.total.branches || 0) + '</div><div class="panel-sub">' + (uTree.total.schools || 0) + ' trường · ' + uTree.provinces.length + ' tỉnh/thành</div></div></div>' +
            '<div class="cmis-kpi-box"><div class="cmis-kpi-ic">' + cmisDevIcon('box', 30) + '</div><div><div class="kpi-label">Android TV Box đang bật</div><div class="cmis-kpi-val" style="color:' + (onBoxes < totBoxes ? 'var(--err-text)' : 'var(--ok-text)') + '">' + onBoxes + '<span style="font-size:1rem;color:var(--text-muted)">/' + totBoxes + '</span></div><div class="panel-sub">' + pct(onBoxes, totBoxes) + '% trực tuyến · ' + (totBoxes - onBoxes) + ' mất tín hiệu</div></div></div>' +
            '<div class="cmis-kpi-box"><div class="cmis-kpi-ic">' + cmisDevIcon('scanner', 30) + '</div><div><div class="kpi-label">Máy quét Mặt / Vân tay / USB</div><div class="cmis-kpi-val" style="color:' + (okScan < totScan ? 'var(--warn-text)' : 'var(--ok-text)') + '">' + okScan + '<span style="font-size:1rem;color:var(--text-muted)">/' + totScan + '</span></div><div class="panel-sub">USB: ' + (sum.totalUsbScanners || 0) + ' · Hik/FK LAN: ' + (sum.totalFkTerminalsConnected || 0) + '/' + (sum.totalFkTerminals || 0) + '</div></div></div>' +
            '<div class="cmis-kpi-box"><div class="cmis-kpi-ic">' + cmisDevIcon('server', 30) + '</div><div><div class="kpi-label">Cảnh báo chưa xác nhận</div><div class="cmis-kpi-val" style="color:' + (alCnt > 0 ? 'var(--err-text)' : 'var(--ok-text)') + '">' + alCnt + '</div><div class="panel-sub">' + (uTree.total.down || 0) + ' điểm mất kết nối · ' + (sum.totalOfflinePendingCards || 0) + ' lượt chờ bù</div></div></div>' +
          '</div>' +

          '<div class="cmis-grid-3-1">' +
            '<div class="panel"><div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px"><h3 class="panel-title">Tình trạng theo Tỉnh / Thành phố</h3><span class="panel-sub">Nhấp vào tỉnh để mở Sơ đồ kết nối</span></div>' + provHtml + '</div>' +
            '<div class="panel"><div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px"><h3 class="panel-title">Cảnh báo sự cố mới nhất</h3><button type="button" class="dev-mini-btn" id="btnOvSeeAllAlerts">Xem tất cả</button></div>' +
              (alerts.length
                ? alerts.slice(0, 7).map(function (a) {
                    const lv = lvlMap[a.level] || ['info', 'Thông tin'];
                    return '<div style="display:flex;gap:8px;align-items:flex-start;padding:8px 0;border-bottom:1px solid var(--border)">' +
                      cmisStatusTag(lv[0], lv[1]) +
                      '<div style="flex:1;min-width:0"><b style="font-size:0.82rem;display:block">' + escHtml(a.title) + '</b><span class="panel-sub" style="font-size:0.73rem">' + escHtml(a.where) + ' · ' + cmisAgo(a.sinceMs) + '</span></div></div>';
                  }).join('')
                : '<div class="panel-sub" style="padding:20px 0;text-align:center">✅ Không có cảnh báo — toàn bộ thiết bị hoạt động ổn định.</div>') +
            '</div>' +
          '</div>' +

          '<div class="cmis-grid-2">' +
            '<div class="panel"><div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px"><h3 class="panel-title">TV Box đang mất tín hiệu</h3><span class="panel-sub">Nhấp để mở kiểm tra &amp; đặt cấu hình chờ</span></div>' +
              (offlineList.length
                ? ('<div style="overflow-x:auto"><table class="cmis-tbl"><thead><tr><th>Thiết bị</th><th>Đơn vị / Nhóm</th><th>Tín hiệu cuối</th></tr></thead><tbody>' +
                   offlineList.map(function (d) {
                     const whereTxt = d.branchId ? (d.schoolName + ' › ' + d.branchName) : (d.schoolGroup || 'Chưa gán');
                     return '<tr class="is-clickable" data-ov-dev="' + escHtml(d.deviceId) + '"><td><b>' + escHtml(d.name || d.deviceName) + '</b><div class="mono panel-sub" style="font-size:0.72rem">' + escHtml(d.mac) + (d.lanIp ? (' · ' + escHtml(d.lanIp)) : '') + '</div></td><td>' + escHtml(whereTxt) + '</td><td style="white-space:nowrap">' + cmisAgo(d.lastSeenMs) + '</td></tr>';
                   }).join('') + '</tbody></table></div>')
                : '<div class="panel-sub" style="padding:20px 0;text-align:center">🟢 Không có Box nào mất tín hiệu!</div>') +
            '</div>' +
            '<div class="panel"><div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px"><h3 class="panel-title">Phân bố phiên bản ứng dụng trên TV Box</h3><span class="panel-sub">Tự động OTA qua GitHub</span></div>' +
              (versionsArr.length
                ? versionsArr.map(function (pair) {
                    const w = totBoxes > 0 ? Math.round((pair[1] / totBoxes) * 100) : 0;
                    return '<div style="margin-bottom:11px"><div style="display:flex;justify-content:space-between;font-size:0.8rem;margin-bottom:5px"><b>' + escHtml(pair[0]) + '</b><span class="panel-sub">' + pair[1] + ' Box (' + w + '%)</span></div><div class="cmis-bar"><span style="width:' + w + '%;background:var(--primary)"></span></div></div>';
                  }).join('')
                : '<div class="panel-sub" style="padding:20px 0;text-align:center">Chưa có TV Box nào kết nối về máy chủ.</div>') +
            '</div>' +
          '</div>';

        if ($('btnOvOpenDiag')) $('btnOvOpenDiag').onclick = function () { switchMainTab('alerts'); };
        if ($('btnOvOpenMap')) $('btnOvOpenMap').onclick = function () { switchMainTab('map'); };
        if ($('btnOvOpenFleet')) $('btnOvOpenFleet').onclick = function () { switchMainTab('fleet'); };
        if ($('btnOvOpenAssign')) $('btnOvOpenAssign').onclick = function () { switchMainTab('assign'); };
        if ($('btnOvSeeAllAlerts')) $('btnOvSeeAllAlerts').onclick = function () { switchMainTab('alerts'); };
        if ($('btnOvGoUnits')) $('btnOvGoUnits').onclick = function () { switchMainTab('units'); };
        if ($('btnOvAutoImportUnits')) {
          $('btnOvAutoImportUnits').onclick = async function () {
            const res = await api('POST', '/api/units/auto-import-groups', { autoAssign: true });
            if (res) { toast(res.message); refreshOverview(); }
          };
        }
        if ($('btnOvSeedDemo')) {
          $('btnOvSeedDemo').onclick = async function () {
            const res = await api('POST', '/api/settings/seed-demo', {});
            if (res) { toast(res.message); refreshOverview(); }
          };
        }
        if ($('btnOvClearDemo')) {
          $('btnOvClearDemo').onclick = async function () {
            if (!window.confirm('Xóa toàn bộ các Box và Phân hiệu dữ liệu mẫu Demo? (Thiết bị thật của bạn được giữ nguyên 100%)')) return;
            const res = await api('POST', '/api/settings/clear-demo', {});
            if (res) { toast(res.message); refreshOverview(); }
          };
        }
        el.querySelectorAll('[data-jump-prov]').forEach(function (row) {
          row.onclick = function () {
            state.cmisMap.p = row.getAttribute('data-jump-prov') || '';
            state.cmisMap.w = '';
            state.cmisMap.s = '';
            state.cmisMap.b = '';
            switchMainTab('map');
          };
        });
        el.querySelectorAll('[data-ov-dev]').forEach(function (row) {
          row.onclick = function () { jumpToFleetDevice(row.getAttribute('data-ov-dev')); };
        });
      }

      // ----------------------------------------------------------------------
      // PHÂN MỤC 2: SƠ ĐỒ KẾT NỐI 4 CẤP (BEZIER SVG) + BẢN ĐỒ LEAFLET + TOPOLOGY LAN
      // ----------------------------------------------------------------------
      function destroyCmisLeafletMap() {
        if (state.cmisMap.leaflet) {
          try { state.cmisMap.leaflet.remove(); } catch (_) {}
          state.cmisMap.leaflet = null;
          state.cmisMap.leafletBranchId = '';
        }
      }

      function renderCmisMapTab() {
        const el = $('main-tab-map');
        const ov = state.overview;
        if (!el || !ov) return;
        const U = ov.cmisUnits || { provinces: [], wards: [], schools: [], branches: [], total: { branches: 0, schools: 0, boxTotal: 0, boxOn: 0, scanTotal: 0, scanOk: 0, down: 0, warn: 0, status: 'empty' } };
        const assignedDevs = (ov.devices || []).filter(function (d) { return Boolean(d.branchId); });
        const S = state.cmisMap;

        if (S.b) {
          const bFound = U.branches.find(function (x) { return x.id === S.b; });
          if (bFound) S.s = bFound.schoolId; else S.b = '';
        }
        if (S.s) {
          const sFound = U.schools.find(function (x) { return x.id === S.s; });
          if (sFound) S.w = sFound.wardId; else S.s = '';
        }
        if (S.w) {
          const wFound = U.wards.find(function (x) { return x.id === S.w; });
          if (wFound) S.p = wFound.provinceId; else S.w = '';
        }
        if (S.p && !U.provinces.some(function (x) { return x.id === S.p; })) S.p = '';

        if (!el.querySelector('#cmisMapRightPane')) {
          destroyCmisLeafletMap();
          el.innerHTML =
            '<div class="cmis-page-head"><div><h1>Sơ đồ kết nối &amp; Bản đồ điểm trường</h1><nav id="cmisMapCrumbs" class="cmis-crumbs"></nav></div>' +
            '<div class="panel-sub">⚡ WebSocket thời gian thực + Chu kỳ Heartbeat ' + (ov.heartbeatSeconds || 30) + 's</div></div>' +
            '<div class="panel cmis-filters-bar">' +
              '<div class="field"><label class="label">Tỉnh / Thành phố</label><select id="cmisFp" class="input"></select></div>' +
              '<div class="field"><label class="label">Phường / Xã</label><select id="cmisFw" class="input"></select></div>' +
              '<div class="field"><label class="label">Trường</label><select id="cmisFs" class="input"></select></div>' +
              '<div class="field"><label class="label">Phân hiệu</label><select id="cmisFb" class="input"></select></div>' +
              '<label style="display:inline-flex;align-items:center;gap:7px;min-height:40px;padding:0 12px;border:1px solid var(--border);border-radius:9px;font-size:0.82rem;cursor:pointer;background:var(--surface-2)"><input id="cmisFissues" type="checkbox"> Chỉ nơi có sự cố</label>' +
              '<button id="cmisFreset" type="button" class="btn btn-sm btn-outline" style="min-height:40px">Xóa lọc</button>' +
            '</div>' +
            '<div id="cmisMapKpis" class="cmis-kpis-4"></div>' +
            '<div class="cmis-map-layout">' +
              '<aside id="cmisMapTree" class="panel cmis-unit-tree"></aside>' +
              '<div id="cmisMapRightPane" class="stack"></div>' +
            '</div>';

          $('cmisFp').onchange = function (e) { Object.assign(S, { p: e.target.value, w: '', s: '', b: '', hot: '' }); renderCmisMapTab(); };
          $('cmisFw').onchange = function (e) { Object.assign(S, { w: e.target.value, s: '', b: '', hot: '' }); renderCmisMapTab(); };
          $('cmisFs').onchange = function (e) { Object.assign(S, { s: e.target.value, b: '', hot: '' }); renderCmisMapTab(); };
          $('cmisFb').onchange = function (e) { Object.assign(S, { b: e.target.value, hot: '' }); renderCmisMapTab(); };
          $('cmisFissues').onchange = function (e) { S.issues = e.target.checked; renderCmisMapTab(); };
          $('cmisFreset').onclick = function () { Object.assign(S, { p: '', w: '', s: '', b: '', issues: false, hot: '' }); $('cmisFissues').checked = false; renderCmisMapTab(); };
        }

        const fillSel = function (selId, list, val, ph, dis) {
          const sel = $(selId);
          if (!sel) return;
          sel.innerHTML = '<option value="">' + escHtml(ph) + '</option>' + list.map(function (x) {
            return '<option value="' + escHtml(x.id) + '"' + (x.id === val ? ' selected' : '') + '>' + escHtml(x.name) + '</option>';
          }).join('');
          sel.disabled = Boolean(dis);
        };

        const wardsOfP = U.wards.filter(function (w) { return w.provinceId === S.p; });
        const schoolsOfW = U.schools.filter(function (s) { return s.wardId === S.w; });
        const branchesOfS = U.branches.filter(function (b) { return b.schoolId === S.s; });
        fillSel('cmisFp', U.provinces, S.p, 'Tất cả (' + U.provinces.length + ' tỉnh/thành)', false);
        fillSel('cmisFw', S.p ? wardsOfP : [], S.w, 'Tất cả phường/xã', !S.p);
        fillSel('cmisFs', S.w ? schoolsOfW : [], S.s, 'Tất cả trường', !S.w);
        fillSel('cmisFb', S.s ? branchesOfS : [], S.b, 'Chọn phân hiệu...', !S.s);
        if ($('cmisFissues')) $('cmisFissues').checked = Boolean(S.issues);

        const curProv = U.provinces.find(function (x) { return x.id === S.p; });
        const curWard = U.wards.find(function (x) { return x.id === S.w; });
        const curSchool = U.schools.find(function (x) { return x.id === S.s; });
        const curBranch = U.branches.find(function (x) { return x.id === S.b; });
        const focusNode = curBranch || curSchool || curWard || curProv || null;

        const crumbs = [['Toàn hệ thống', { p: '', w: '', s: '', b: '' }]];
        if (curProv) crumbs.push([curProv.name, { p: S.p, w: '', s: '', b: '' }]);
        if (curWard) crumbs.push([curWard.name, { p: S.p, w: S.w, s: '', b: '' }]);
        if (curSchool) crumbs.push([curSchool.name, { p: S.p, w: S.w, s: S.s, b: '' }]);
        if (curBranch) crumbs.push([curBranch.name, { p: S.p, w: S.w, s: S.s, b: S.b }]);
        $('cmisMapCrumbs').innerHTML = crumbs.map(function (c, idx) {
          return (idx ? '<span style="color:var(--text-muted)">›</span>' : '') + '<button type="button" data-cidx="' + idx + '">' + escHtml(c[0]) + '</button>';
        }).join('');
        $('cmisMapCrumbs').querySelectorAll('[data-cidx]').forEach(function (btn) {
          btn.onclick = function () {
            const target = crumbs[Number(btn.getAttribute('data-cidx'))][1];
            Object.assign(S, target, { hot: '' });
            renderCmisMapTab();
          };
        });

        const st = focusNode ? (focusNode.stats || {}) : (U.total || {});
        $('cmisMapKpis').innerHTML =
          '<div class="cmis-kpi-box"><div><div class="kpi-label">Phân hiệu trong phạm vi</div><div class="cmis-kpi-val">' + (st.branches || 0) + '</div><div class="panel-sub">' + (curBranch && curSchool ? escHtml(curSchool.name) : ((st.schools || 0) + ' trường')) + '</div></div></div>' +
          '<div class="cmis-kpi-box"><div><div class="kpi-label">TV Box đang bật</div><div class="cmis-kpi-val" style="color:' + ((st.boxOn || 0) < (st.boxTotal || 0) ? 'var(--err-text)' : 'var(--ok-text)') + '">' + (st.boxOn || 0) + '/' + (st.boxTotal || 0) + '</div><div class="panel-sub">' + ((st.boxTotal || 0) - (st.boxOn || 0)) + ' Box tắt hoặc mất mạng</div></div></div>' +
          '<div class="cmis-kpi-box"><div><div class="kpi-label">Máy quét đang kết nối</div><div class="cmis-kpi-val" style="color:' + ((st.scanOk || 0) < (st.scanTotal || 0) ? 'var(--warn-text)' : 'var(--ok-text)') + '">' + (st.scanOk || 0) + '/' + (st.scanTotal || 0) + '</div><div class="panel-sub">Kiểm tra trực tiếp qua LAN / USB</div></div></div>' +
          '<div class="cmis-kpi-box"><div><div class="kpi-label">Phân hiệu có sự cố</div><div class="cmis-kpi-val" style="color:' + ((st.down || 0) > 0 ? 'var(--err-text)' : 'inherit') + '">' + ((st.down || 0) + (st.warn || 0)) + '</div><div class="panel-sub">' + (st.down || 0) + ' mất kết nối · ' + (st.warn || 0) + ' cảnh báo</div></div></div>';

        const keepUnit = function (n) { return !S.issues || (n.stats && (n.stats.status === 'down' || n.stats.status === 'warn')); };
        const treeRows = [];
        const pushTreeRow = function (node, depth, isOnPath, isCur, rightTxt) {
          const stKey = (node.stats && node.stats.status) || 'empty';
          const badCnt = (node.stats && ((node.stats.down || 0) + (node.stats.warn || 0))) || 0;
          treeRows.push(
            '<button type="button" class="cmis-tree-row' + (isCur ? ' is-cur' : (isOnPath ? ' is-path' : '')) + '" style="padding-left:' + (8 + depth * 14) + 'px" data-td="' + depth + '" data-tid="' + escHtml(node.id) + '">' +
            '<span style="width:11px;font-size:0.7rem;color:var(--text-muted)">' + (depth === 3 ? '•' : (isOnPath ? '▾' : '▸')) + '</span>' +
            '<span class="dot" style="background:' + (CMIS_ST_COLOR[stKey] || '#94A3B8') + ';box-shadow:none"></span>' +
            '<span style="flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">' + escHtml(node.name) + '</span>' +
            (depth < 3 && badCnt > 0 ? ('<span class="cmis-badge" style="margin-left:0">' + badCnt + '</span>') : '') +
            '<span class="panel-sub" style="font-size:0.7rem">' + escHtml(rightTxt) + '</span></button>'
          );
        };
        U.provinces.filter(keepUnit).forEach(function (p) {
          const onP = p.id === S.p;
          pushTreeRow(p, 0, onP, onP && !S.w, (p.stats.branches || 0) + ' PH');
          if (!onP) return;
          U.wards.filter(function (w) { return w.provinceId === p.id && keepUnit(w); }).forEach(function (w) {
            const onW = w.id === S.w;
            pushTreeRow(w, 1, onW, onW && !S.s, (w.stats.branches || 0) + ' PH');
            if (!onW) return;
            U.schools.filter(function (s) { return s.wardId === w.id && keepUnit(s); }).forEach(function (s) {
              const onS = s.id === S.s;
              pushTreeRow(s, 2, onS, onS && !S.b, (s.stats.branches || 0) + ' PH');
              if (!onS) return;
              U.branches.filter(function (b) { return b.schoolId === s.id && keepUnit(b); }).forEach(function (b) {
                pushTreeRow(b, 3, b.id === S.b, b.id === S.b, (b.stats.boxOn || 0) + '/' + (b.stats.boxTotal || 0) + ' Box');
              });
            });
          });
        });
        $('cmisMapTree').innerHTML =
          '<div style="display:flex;justify-content:space-between;align-items:center;padding:4px 6px 8px;border-bottom:1px solid var(--border);margin-bottom:6px"><b style="font-size:0.82rem">Cây đơn vị</b><span class="panel-sub" style="font-size:0.7rem">Tỉnh › Xã › Trường › PH</span></div>' +
          (treeRows.join('') || '<div class="panel-sub" style="padding:18px 8px;text-align:center">Chưa có đơn vị phù hợp.</div>');
        $('cmisMapTree').querySelectorAll('[data-tid]').forEach(function (btn) {
          btn.onclick = function () {
            const d = Number(btn.getAttribute('data-td'));
            const id = btn.getAttribute('data-tid');
            if (d === 0) Object.assign(S, S.p === id && !S.w ? { p: '', w: '', s: '', b: '' } : { p: id, w: '', s: '', b: '' });
            else if (d === 1) Object.assign(S, { w: id, s: '', b: '' });
            else if (d === 2) Object.assign(S, { s: id, b: '' });
            else Object.assign(S, { b: id });
            renderCmisMapTab();
          };
        });

        const rightPane = $('cmisMapRightPane');
        if (curBranch) {
          renderCmisSingleBranchDetail(rightPane, U, curProv, curWard, curSchool, curBranch, assignedDevs);
        } else {
          destroyCmisLeafletMap();
          renderCmisBezierTreeGraph(rightPane, U, curProv, curWard, curSchool, assignedDevs, keepUnit);
        }
      }

      function renderCmisBezierTreeGraph(rightPane, U, curProv, curWard, curSchool, assignedDevs, keepUnit) {
        const S = state.cmisMap;
        const level = curSchool ? 3 : (curWard ? 2 : (curProv ? 1 : 0));
        const focus = curSchool || curWard || curProv || null;
        const children = (
          level === 0 ? U.provinces :
          level === 1 ? U.wards.filter(function (w) { return w.provinceId === S.p; }) :
          level === 2 ? U.schools.filter(function (s) { return s.wardId === S.w; }) :
          U.branches.filter(function (b) { return b.schoolId === S.s; })
        ).filter(keepUnit);

        const grandOf = function (n) {
          if (level === 0) return [];
          if (level === 3) return assignedDevs.filter(function (d) { return d.branchId === n.id; });
          if (level === 1) return U.wards.filter(function (w) { return w.provinceId === n.id; });
          if (level === 2) return U.branches.filter(function (b) { return b.schoolId === n.id; }).filter(keepUnit);
          return [];
        };
        if (level === 1) {
          // level 1 children = wards, grandchildren = schools!
        }
        const grandResolved = function (n) {
          if (level === 0) return [];
          if (level === 1) return U.schools.filter(function (s) { return s.wardId === n.id; }).filter(keepUnit);
          if (level === 2) return U.branches.filter(function (b) { return b.schoolId === n.id; }).filter(keepUnit);
          return assignedDevs.filter(function (d) { return d.branchId === n.id; });
        };

        const titles = [
          'Toàn hệ thống › Tỉnh / Thành phố',
          (curProv ? curProv.name : '') + ' › Phường/Xã › Trường',
          (curWard ? curWard.name : '') + ' › Trường › Phân hiệu',
          (curSchool ? curSchool.name : '') + ' › Phân hiệu › Android TV Box'
        ];

        if (!children.length) {
          rightPane.innerHTML =
            '<div class="panel" style="padding:32px;text-align:center">' +
            '<h3 class="panel-title">' + escHtml(S.issues ? 'Không có đơn vị nào đang gặp sự cố trong phạm vi này' : 'Chưa có đơn vị cấp dưới') + '</h3>' +
            '<p class="panel-sub" style="margin:8px 0 14px">Khai báo Tỉnh › Phường/Xã › Trường › Phân hiệu hoặc bấm Tự tạo từ Nhóm Trường hiện có để hiển thị sơ đồ mạng lưới.</p>' +
            (canUserMinRole('admin') ? '<button type="button" class="btn btn-sm btn-primary" id="btnGraphGoUnits">🏫 Quản lý Đơn vị &amp; Phân hiệu</button>' : '') +
            '</div>';
          if ($('btnGraphGoUnits')) $('btnGraphGoUnits').onclick = function () { switchMainTab('units'); };
          return;
        }

        const W = Math.max(660, (rightPane.clientWidth || 760) - 36);
        const ROW = 68, NH = 56, topPad = 28;
        const cols = level === 0 ? [18, Math.round(W * 0.37)] : [12, Math.round(W * 0.345), Math.round(W * 0.685)];
        const NW = level === 0 ? [Math.round(W * 0.29), Math.round(W * 0.58)] : [Math.round(W * 0.28), Math.round(W * 0.28), Math.round(W * 0.295)];
        let rowIdx = 0;
        const placed = children.map(function (k) {
          const g = grandResolved(k);
          const ys = g.map(function () { return topPad + (rowIdx++) * ROW + NH / 2; });
          if (!ys.length) ys.push(topPad + (rowIdx++) * ROW + NH / 2);
          const avgY = ys.reduce(function (a, b) { return a + b; }, 0) / ys.length;
          return { k: k, g: g, ys: ys, y: avgY };
        });
        const H = Math.max(300, topPad * 2 + rowIdx * ROW);
        const rootY = placed.reduce(function (a, b) { return a + b.y; }, 0) / placed.length;

        const E = { ok: '', warn: '', down: '', maint: '' };
        const bez = function (x1, y1, x2, y2) {
          const m = Math.round((x1 + x2) / 2);
          return 'M' + x1 + ' ' + y1 + ' C' + m + ' ' + y1 + ' ' + m + ' ' + y2 + ' ' + x2 + ' ' + y2 + ' ';
        };
        const edgeBucket = function (stKey) {
          return (stKey === 'down' || stKey === 'warn' || stKey === 'ok') ? stKey : 'maint';
        };
        const stOfNode = function (n) { return n.deviceId !== undefined ? n.status : ((n.stats && n.stats.status) || 'empty'); };
        const subOfNode = function (n) {
          if (n.deviceId !== undefined) {
            return (isPaluzzBox(n) ? 'Paluzz' : 'CardReader') + ' · ' + (n.lanIp || n.mac) + ' · ' + (n.online ? 'Đang bật' : ('Mất tín hiệu ' + cmisAgo(n.lastSeenMs)));
          }
          const st = n.stats || {};
          if (level === 0) return (st.schools || 0) + ' trường · ' + (st.branches || 0) + ' PH · Box ' + (st.boxOn || 0) + '/' + (st.boxTotal || 0) + ' · Máy quét ' + (st.scanOk || 0) + '/' + (st.scanTotal || 0);
          if (n.schoolId) return (st.boxOn || 0) + '/' + (st.boxTotal || 0) + ' Box · ' + (st.scanOk || 0) + '/' + (st.scanTotal || 0) + ' máy quét';
          return (st.branches || 0) + ' phân hiệu · Box ' + (st.boxOn || 0) + '/' + (st.boxTotal || 0);
        };
        const iconOfLevel = function (n, lv) {
          if (n.deviceId !== undefined) return 'box';
          return ['province', 'ward', 'school', 'branch'][lv] || 'branch';
        };

        const nodesHtml = [];
        const rootSt = focus ? ((focus.stats && focus.stats.status) || 'empty') : ((U.total && U.total.status) || 'empty');
        const domName = (state.overview && state.overview.primaryDomain) || 'cmis.io.vn';
        nodesHtml.push(
          '<div class="cmis-gnode is-root" style="left:' + cols[0] + 'px;top:' + Math.round(rootY - NH / 2) + 'px;width:' + NW[0] + 'px">' +
          '<span class="cmis-gnode-ic">' + cmisDevIcon(level === 0 ? 'server' : ['province', 'province', 'ward', 'school'][level], 30) +
          '<span class="cmis-gnode-dot" style="background:' + (CMIS_ST_COLOR[rootSt] || '#94A3B8') + '"></span></span>' +
          '<span class="cmis-gnode-txt"><b>' + escHtml(focus ? focus.name : 'Máy chủ CMIS') + '</b>' +
          '<span>' + escHtml(focus ? ((focus.stats.branches || 0) + ' phân hiệu · Box ' + (focus.stats.boxOn || 0) + '/' + (focus.stats.boxTotal || 0)) : (domName + ' · ' + U.provinces.length + ' tỉnh/thành')) + '</span></span></div>'
        );

        placed.forEach(function (item) {
          const k = item.k;
          const kSt = stOfNode(k);
          E[edgeBucket(kSt)] += bez(cols[0] + NW[0], Math.round(rootY), cols[1], Math.round(item.y));
          nodesHtml.push(
            '<button type="button" class="cmis-gnode" data-glv="' + level + '" data-gid="' + escHtml(k.id) + '" style="left:' + cols[1] + 'px;top:' + Math.round(item.y - NH / 2) + 'px;width:' + NW[1] + 'px;' + ((kSt === 'down' || kSt === 'warn') ? ('border-color:' + CMIS_ST_COLOR[kSt]) : '') + '">' +
            '<span class="cmis-gnode-ic">' + cmisDevIcon(iconOfLevel(k, level), 30) + '<span class="cmis-gnode-dot" style="background:' + (CMIS_ST_COLOR[kSt] || '#94A3B8') + '"></span></span>' +
            '<span class="cmis-gnode-txt"><b>' + escHtml(k.name) + '</b><span>' + escHtml(subOfNode(k)) + '</span></span></button>'
          );
          item.g.forEach(function (gn, j) {
            const gSt = stOfNode(gn);
            E[edgeBucket(gSt)] += bez(cols[1] + NW[1], Math.round(item.y), cols[2], Math.round(item.ys[j]));
            const isBox = gn.deviceId !== undefined;
            nodesHtml.push(
              '<button type="button" class="cmis-gnode" data-glv="' + (level + 1) + '" data-gid="' + escHtml(isBox ? gn.branchId : gn.id) + '" data-gbox="' + escHtml(isBox ? gn.deviceId : '') + '" style="left:' + cols[2] + 'px;top:' + Math.round(item.ys[j] - NH / 2) + 'px;width:' + NW[2] + 'px;' + ((gSt === 'down' || gSt === 'warn') ? ('border-color:' + CMIS_ST_COLOR[gSt]) : '') + '">' +
              '<span class="cmis-gnode-ic">' + cmisDevIcon(iconOfLevel(gn, level + 1), 30) + '<span class="cmis-gnode-dot" style="background:' + (CMIS_ST_COLOR[gSt] || '#94A3B8') + '"></span></span>' +
              '<span class="cmis-gnode-txt"><b>' + escHtml(gn.name || gn.deviceName || gn.mac) + '</b><span>' + escHtml(subOfNode(gn)) + '</span></span></button>'
            );
          });
        });

        rightPane.innerHTML =
          '<div class="panel">' +
            '<div style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;margin-bottom:12px">' +
              '<div><h3 class="panel-title">' + escHtml(titles[level]) + '</h3><p class="panel-sub">Nhấp vào nút bất kỳ để đi sâu xuống cấp dưới — chọn Phân hiệu để xem Bản đồ số, Topology mạng LAN &amp; Điều khiển Box</p></div>' +
              '<div style="display:flex;gap:12px;flex-wrap:wrap;font-size:0.75rem;color:var(--text-muted)">' +
                '<span><i style="display:inline-block;width:14px;height:3px;background:#16A34A;vertical-align:middle;margin-right:4px"></i>Bình thường</span>' +
                '<span><i style="display:inline-block;width:14px;height:3px;background:#D97706;vertical-align:middle;margin-right:4px"></i>Cảnh báo</span>' +
                '<span><i style="display:inline-block;width:14px;height:3px;background:#DC2626;vertical-align:middle;margin-right:4px"></i>Mất kết nối</span>' +
                '<span><i style="display:inline-block;width:14px;height:3px;background:#9CA3AF;vertical-align:middle;margin-right:4px"></i>Bảo trì / Trống</span>' +
              '</div>' +
            '</div>' +
            '<div class="cmis-graph-wrap"><div class="cmis-graph" style="width:' + W + 'px;height:' + H + 'px">' +
              '<svg width="' + W + '" height="' + H + '" style="position:absolute;inset:0" aria-hidden="true">' +
                '<path d="' + E.ok + '" fill="none" stroke="#16A34A" stroke-width="2" opacity="0.8"/>' +
                '<path d="' + E.maint + '" fill="none" stroke="#9CA3AF" stroke-width="2"/>' +
                '<path d="' + E.warn + '" fill="none" stroke="#D97706" stroke-width="2.5"/>' +
                '<path d="' + E.down + '" fill="none" stroke="#DC2626" stroke-width="2.5" stroke-dasharray="6 5"/>' +
              '</svg>' +
              nodesHtml.join('') +
            '</div></div>' +
          '</div>';

        rightPane.querySelectorAll('[data-glv]').forEach(function (btn) {
          btn.onclick = function () {
            const lv = Number(btn.getAttribute('data-glv'));
            const id = btn.getAttribute('data-gid');
            const boxId = btn.getAttribute('data-gbox');
            if (lv === 0) Object.assign(S, { p: id, w: '', s: '', b: '' });
            else if (lv === 1) Object.assign(S, { w: id, s: '', b: '' });
            else if (lv === 2) Object.assign(S, { s: id, b: '' });
            else Object.assign(S, { b: id, hot: boxId || '' });
            renderCmisMapTab();
          };
        });
      }

      function renderCmisSingleBranchDetail(rightPane, U, curProv, curWard, curSchool, b, assignedDevs) {
        const S = state.cmisMap;
        const devs = assignedDevs.filter(function (d) { return d.branchId === b.id; });
        if (!rightPane.querySelector('#cmisBranchHeadCard') || S.leafletBranchId !== b.id) {
          destroyCmisLeafletMap();
          rightPane.innerHTML =
            '<div id="cmisBranchHeadCard" class="panel"></div>' +
            '<div class="cmis-grid-2" style="margin-bottom:0">' +
              '<div class="panel"><div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px"><h3 class="panel-title">📍 Vị trí bản đồ phân hiệu</h3><span class="panel-sub mono">' + (b.lat != null && b.lng != null ? (b.lat + ', ' + b.lng) : 'Chưa gắn tọa độ') + '</span></div><div id="cmisBranchMapMount"></div></div>' +
              '<div class="panel"><div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px"><h3 class="panel-title">🖧 Sơ đồ mạng LAN tại điểm</h3><span class="panel-sub">Modem › Switch › TV Box › Máy quét</span></div><div id="cmisBranchTopoMount" style="overflow-x:auto"></div></div>' +
            '</div>' +
            '<div id="cmisBranchDevTableCard" class="panel"></div>';
          S.leafletBranchId = b.id;
          mountCmisBranchLeafletMap(b, curSchool, U);
        }

        $('cmisBranchHeadCard').innerHTML =
          '<div style="display:flex;justify-content:space-between;align-items:center;gap:14px;flex-wrap:wrap">' +
            '<div style="display:flex;gap:14px;align-items:center">' +
              '<div class="cmis-kpi-ic" style="width:54px;height:54px">' + cmisDevIcon('branch', 38) + '</div>' +
              '<div>' +
                '<div class="panel-sub">' + escHtml((curProv ? curProv.name : '') + ' › ' + (curWard ? curWard.name : '') + ' › ' + (curSchool ? curSchool.name : '')) + '</div>' +
                '<h2 class="panel-title" style="font-size:1.22rem;display:flex;align-items:center;gap:8px;margin-top:2px">' + escHtml(b.name) + ' ' + cmisStatusTag(b.stats && b.stats.status) + '</h2>' +
                '<div style="font-size:0.82rem;margin-top:2px">' + escHtml(b.address || 'Chưa cập nhật địa chỉ chi tiết') + (b.contact ? (' · ' + escHtml(b.contact)) : '') + (b.code ? (' · Mã ' + escHtml(b.code)) : '') + '</div>' +
              '</div>' +
            '</div>' +
            '<div style="display:flex;gap:8px;flex-wrap:wrap">' +
              (b.lat != null && b.lng != null ? ('<a class="btn btn-sm btn-outline" target="_blank" rel="noopener" href="https://www.google.com/maps/search/?api=1&query=' + b.lat + ',' + b.lng + '">🗺 Google Maps</a>') : '') +
              (canUserMinRole('admin') ? '<button type="button" class="btn btn-sm btn-secondary" id="btnBranchEditCoords">✎ Sửa thông tin / Tọa độ</button>' : '') +
              (canUserMinRole('operator') ? '<button type="button" class="btn btn-sm btn-primary" id="btnBranchAssignMore">+ Gán thêm Box</button>' : '') +
            '</div>' +
          '</div>';

        if ($('btnBranchAssignMore')) $('btnBranchAssignMore').onclick = function () { switchMainTab('assign'); };
        if ($('btnBranchEditCoords')) {
          $('btnBranchEditCoords').onclick = function () {
            state.cmisUnits.sel = [S.p, S.w, S.s];
            switchMainTab('units');
            setTimeout(function () { openCmisUnitEditModal(3, b.id); }, 80);
          };
        }

        // Vẽ Topology Mạng LAN tại điểm
        const topoMount = $('cmisBranchTopoMount');
        if (!devs.length) {
          topoMount.innerHTML = '<div class="cmis-map-empty" style="height:240px"><b>Chưa có TV Box nào được gán vào phân hiệu này</b><span>Bấm "+ Gán thêm Box" để đưa thiết bị lên sơ đồ mạng LAN.</span></div>';
        } else {
          const allScans = [];
          devs.forEach(function (d) {
            (d.scanners || []).forEach(function (sc) { allScans.push({ ip: sc.ip, name: sc.name, model: sc.model, online: sc.online, boxKey: d.key }); });
          });
          const TW = Math.max(390, Math.max(devs.length, allScans.length) * 134 + 24);
          const NW = 122, NH = 50;
          const cx = function (cnt, idx) { return Math.round(TW / 2 + (idx - (cnt - 1) / 2) * (NW + 10)); };
          const tNodes = [];
          const TE = { lan: '', ok: '', lost: '' };
          const pushTNode = function (x, y, w, icName, title, sub, dotColor) {
            tNodes.push(
              '<div class="cmis-tnode" style="left:' + Math.round(x) + 'px;top:' + Math.round(y) + 'px;width:' + w + 'px">' +
              '<span style="position:relative;display:flex">' + cmisDevIcon(icName, 28) + '<span class="cmis-gnode-dot" style="width:9px;height:9px;background:' + dotColor + '"></span></span>' +
              '<div style="min-width:0"><b>' + escHtml(title) + '</b><span>' + escHtml(sub) + '</span></div></div>'
            );
          };
          pushTNode(TW / 2 - 82, 6, 164, 'modem', 'Internet · Modem', 'Kết nối về ' + ((state.overview && state.overview.primaryDomain) || 'cmis.io.vn'), '#16A34A');
          const subLanLabel = devs[0].lanIp ? devs[0].lanIp.replace(/[.][0-9]+$/, '.0/24') : 'Mạng LAN nội bộ';
          pushTNode(TW / 2 - 82, 84, 164, 'switch', 'Switch LAN Trường', subLanLabel, '#16A34A');
          TE.lan += 'M' + Math.round(TW / 2) + ' ' + (6 + NH) + ' L' + Math.round(TW / 2) + ' 84 ';
          const boxCenterX = {};
          devs.forEach(function (d, idx) {
            const x = cx(devs.length, idx);
            boxCenterX[d.key] = x;
            TE.lan += 'M' + Math.round(TW / 2) + ' ' + (84 + NH) + ' C' + Math.round(TW / 2) + ' 150 ' + x + ' 142 ' + x + ' 168 ';
            pushTNode(x - NW / 2, 168, NW, 'box', d.name || d.deviceName, d.online ? (isPaluzzBox(d) ? 'Paluzz · Bật' : 'CardReader · Bật') : 'Mất tín hiệu', CMIS_ST_COLOR[d.online ? 'ok' : 'down']);
          });
          allScans.forEach(function (sc, idx) {
            const x = cx(allScans.length, idx);
            const px = boxCenterX[sc.boxKey] || Math.round(TW / 2);
            const bKey = sc.online === false ? 'lost' : (sc.online === true ? 'ok' : 'lan');
            TE[bKey] += 'M' + px + ' ' + (168 + NH) + ' C' + px + ' 236 ' + x + ' 232 ' + x + ' 256 ';
            pushTNode(x - NW / 2, 256, NW, 'scanner', sc.name || 'Máy quét', sc.ip, sc.online == null ? '#94A3B8' : (sc.online ? '#16A34A' : '#DC2626'));
          });
          const TH = allScans.length ? 316 : 228;
          topoMount.innerHTML =
            '<div class="cmis-topo" style="width:' + TW + 'px;height:' + TH + 'px">' +
              '<svg width="' + TW + '" height="' + TH + '" style="position:absolute;inset:0" aria-hidden="true">' +
                '<path d="' + TE.lan + '" fill="none" stroke="#94A3B8" stroke-width="2"/>' +
                '<path d="' + TE.ok + '" fill="none" stroke="#16A34A" stroke-width="2.5"/>' +
                '<path d="' + TE.lost + '" fill="none" stroke="#DC2626" stroke-width="2.5" stroke-dasharray="6 5"/>' +
              '</svg>' +
              tNodes.join('') +
            '</div>';
        }

        // Vẽ bảng thiết bị & máy quét trực thuộc Phân hiệu
        const canOp = canUserMinRole('operator');
        const rowsHtml = devs.map(function (d) {
          const isPz = isPaluzzBox(d);
          const scanSummary = !d.online ? '<span class="panel-sub">—</span>' : (d.scanTotal ? ('<b style="color:' + (d.scanOk === d.scanTotal ? 'var(--ok-text)' : 'var(--warn-text)') + '">' + d.scanOk + '/' + d.scanTotal + ' máy quét</b>') : '<span class="panel-sub">Chưa báo máy quét</span>');
          const mainRow =
            '<tr class="' + (S.hot === d.deviceId || S.hot === d.key ? 'is-selected' : '') + '">' +
              '<td><div style="display:flex;gap:10px;align-items:center">' + cmisDevIcon('box', 30) +
                '<div><b>' + escHtml(d.name || d.deviceName) + '</b> <span class="tag ' + (isPz ? 'tag-ok' : 'tag-info') + '" style="font-size:0.68rem">' + (isPz ? 'Paluzz' : 'CardReader') + '</span>' +
                '<div class="panel-sub" style="font-size:0.73rem">' + escHtml(d.model || 'Android Box') + ' · v' + escHtml(d.appVersion || d.versionName) + (d.location ? (' · ' + escHtml(d.location)) : '') + '</div></div></div></td>' +
              '<td class="mono">' + escHtml(d.mac) + '<div class="panel-sub" style="font-size:0.72rem">' + escHtml(d.lanIp ? (d.lanIp + ':' + d.lanPort) : '—') + '</div></td>' +
              '<td>' + cmisStatusTag(d.maintenance ? 'maint' : (d.online ? 'ok' : 'down'), d.maintenance ? 'Bảo trì' : (d.online ? (d.wsConnected ? '⚡ Đang bật (WS)' : 'Đang bật') : 'Mất tín hiệu')) + '<div class="panel-sub" style="font-size:0.71rem;margin-top:2px">' + cmisAgo(d.lastSeenMs) + '</div></td>' +
              '<td>' + scanSummary + '</td>' +
              '<td style="text-align:right;white-space:nowrap">' +
                '<button type="button" class="btn btn-sm btn-primary" data-br-fleet="' + escHtml(d.deviceId) + '">🎛 Điều khiển sâu</button> ' +
                (d.online && d.wsConnected ? ('<button type="button" class="btn btn-sm btn-accent" data-br-web="' + escHtml(d.deviceId) + '">🌐 Web riêng</button> ') : '') +
                (canOp ? ('<button type="button" class="btn btn-sm btn-outline" data-br-maint="' + escHtml(d.key) + '" data-cur-maint="' + (d.maintenance ? '1' : '0') + '">' + (d.maintenance ? 'Bật lại GS' : '🛠 Bảo trì') + '</button> ') : '') +
                (canOp ? ('<button type="button" class="btn btn-sm btn-danger" data-br-reset="' + escHtml(d.key) + '"' + (d.allowReset === false ? ' disabled title="Box này đang khóa Reset từ xa"' : '') + '>🔄 Reset</button>') : '') +
              '</td>' +
            '</tr>';
          const subRows = (d.scanners || []).map(function (sc) {
            return '<tr class="is-subrow"><td><div style="display:flex;gap:9px;align-items:center;padding-left:20px"><span style="color:var(--text-muted)">└</span>' + cmisDevIcon('scanner', 24) +
              '<div><b>' + escHtml(sc.name || 'Máy quét') + '</b><div class="panel-sub" style="font-size:0.7rem">' + escHtml(sc.model || '') + '</div></div></div></td>' +
              '<td class="mono panel-sub">' + escHtml(sc.ip) + '</td>' +
              '<td>' + (sc.online == null ? cmisStatusTag('empty', 'Chưa rõ') : (sc.online ? cmisStatusTag('ok', 'Đã kết nối') : cmisStatusTag('down', 'Không phản hồi'))) + '</td>' +
              '<td class="panel-sub">' + (sc.online && sc.latencyMs ? ('Phản hồi ' + sc.latencyMs + ' ms') : '') + '</td><td></td></tr>';
          }).join('');
          return mainRow + subRows;
        }).join('');

        $('cmisBranchDevTableCard').innerHTML =
          '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px"><h3 class="panel-title">Thiết bị đang lắp đặt tại ' + escHtml(b.name) + ' (' + devs.length + ' Box · ' + devs.reduce(function (a, x) { return a + (x.scanTotal || 0); }, 0) + ' máy quét)</h3><span class="panel-sub">Xem màn hình trực tiếp &amp; điều khiển tức thì</span></div>' +
          (devs.length
            ? ('<div style="overflow-x:auto"><table class="cmis-tbl"><thead><tr><th>Thiết bị</th><th>MAC / IP LAN</th><th>Trạng thái</th><th>Máy quét</th><th style="text-align:right">Thao tác từ xa</th></tr></thead><tbody>' + rowsHtml + '</tbody></table></div>')
            : '<div class="panel-sub" style="padding:18px;text-align:center">Phân hiệu này chưa có TV Box nào. Hãy gán Box ở mục "Gán Box cho phân hiệu".</div>');

        $('cmisBranchDevTableCard').querySelectorAll('[data-br-fleet]').forEach(function (btn) {
          btn.onclick = function () { jumpToFleetDevice(btn.getAttribute('data-br-fleet')); };
        });
        $('cmisBranchDevTableCard').querySelectorAll('[data-br-web]').forEach(function (btn) {
          btn.onclick = function () { window.open('/remote-console/' + encodeURIComponent(btn.getAttribute('data-br-web')) + '/', '_blank'); };
        });
        $('cmisBranchDevTableCard').querySelectorAll('[data-br-maint]').forEach(function (btn) {
          btn.onclick = async function () {
            const k = btn.getAttribute('data-br-maint');
            const nextOn = btn.getAttribute('data-cur-maint') !== '1';
            const res = await api('POST', '/api/devices/' + encodeURIComponent(k) + '/maintenance', { on: nextOn });
            if (res) { toast(nextOn ? 'Đã chuyển Box sang chế độ Bảo trì.' : 'Đã bật lại giám sát bình thường.'); refreshOverview(); }
          };
        });
        $('cmisBranchDevTableCard').querySelectorAll('[data-br-reset]').forEach(function (btn) {
          btn.onclick = async function () {
            const k = btn.getAttribute('data-br-reset');
            if (!window.confirm('Xác nhận gửi lệnh Reset (khởi động lại) từ xa tới Box này? Lệnh sẽ được ghi vào Nhật ký thao tác.')) return;
            const res = await api('POST', '/api/devices/' + encodeURIComponent(k) + '/commands', { action: 'reboot_device' });
            if (res) { toast('Đã gửi lệnh Reset tới Box!'); refreshOverview(); }
          };
        });
      }

      function mountCmisBranchLeafletMap(b, curSchool, U) {
        const mount = $('cmisBranchMapMount');
        if (!mount) return;
        if (b.lat == null || b.lng == null) {
          mount.innerHTML = '<div class="cmis-map-empty"><span>📍</span><b style="color:var(--text)">Phân hiệu chưa có tọa độ GPS</b><span>' + (canUserMinRole('admin') ? 'Bấm "Sửa thông tin / Tọa độ" phía trên để chấm vị trí trên bản đồ.' : 'Liên hệ Quản trị viên để bổ sung tọa độ.') + '</span></div>';
          return;
        }
        if (!window.L) {
          mount.innerHTML = '<div class="cmis-map-empty">Đang tải thư viện bản đồ OpenStreetMap (cần kết nối Internet)...</div>';
          return;
        }
        mount.innerHTML = '<div id="cmisLeafMap"></div>';
        const mp = window.L.map($('cmisLeafMap'), { scrollWheelZoom: false }).setView([b.lat, b.lng], 15);
        state.cmisMap.leaflet = mp;
        window.L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© OpenStreetMap' }).addTo(mp);
        const makePin = function (color, label, isBig) {
          const w = isBig ? 30 : 22, h = isBig ? 38 : 28;
          return window.L.divIcon({
            className: '',
            iconSize: [w, h],
            iconAnchor: [Math.round(w / 2), h],
            html: '<div style="position:relative"><svg viewBox="0 0 30 38" width="' + w + '" height="' + h + '"><path d="M15 37S2 22 2 14a13 13 0 0 1 26 0c0 8-13 23-13 23z" fill="' + color + '" stroke="#fff" stroke-width="2"/><circle cx="15" cy="14" r="5" fill="#fff"/></svg>' +
              (label ? ('<div class="cmis-pin-lbl" style="position:absolute;left:50%;bottom:' + (h + 4) + 'px;transform:translateX(-50%)">' + escHtml(label) + '</div>') : '') + '</div>'
          });
        };
        const pts = [[b.lat, b.lng]];
        if (curSchool) {
          U.branches.filter(function (o) { return o.schoolId === curSchool.id && o.id !== b.id && o.lat != null && o.lng != null; }).forEach(function (o) {
            pts.push([o.lat, o.lng]);
            const stKey = (o.stats && o.stats.status) || 'empty';
            window.L.marker([o.lat, o.lng], { icon: makePin(CMIS_ST_COLOR[stKey] || '#64748B', '', false) })
              .addTo(mp)
              .bindTooltip(o.name)
              .on('click', function () { state.cmisMap.b = o.id; renderCmisMapTab(); });
          });
        }
        window.L.marker([b.lat, b.lng], { icon: makePin('#DC2626', b.name, true), zIndexOffset: 1000 }).addTo(mp);
        if (pts.length > 1) mp.fitBounds(pts, { padding: [40, 40], maxZoom: 15 });
        setTimeout(function () { if (state.cmisMap.leaflet) state.cmisMap.leaflet.invalidateSize(); }, 80);
      }

      // ----------------------------------------------------------------------
      // PHÂN MỤC 3: TRUNG TÂM TÌM KIẾM & CHẨN ĐOÁN LỖI HỆ THỐNG SERVER (6 TẦNG)
      // ----------------------------------------------------------------------
      const DIAG_QUICK_KEYWORDS = [
        { label: 'Mất tín hiệu Box', q: 'mất tín hiệu' },
        { label: 'Máy quét không phản hồi', q: 'máy quét' },
        { label: 'Tạm dừng trực 24/7', q: 'tạm dừng' },
        { label: '0 đầu đọc USB', q: 'ERR_USB_READER_NONE' },
        { label: 'Chờ đồng bộ bù', q: 'đồng bộ bù' },
        { label: 'Lệnh từ xa lỗi', q: 'ERR_CMD_' },
        { label: 'Trùng địa chỉ MAC', q: 'ERR_DUP_MAC' },
        { label: 'Lỗi Server / OTA / Tunnel', q: 'Máy chủ' }
      ];

      function openDiagSearchWithQuery(queryText, optSource) {
        state.cmisAlerts.q = String(queryText || '').trim();
        state.cmisAlerts.source = optSource || '';
        state.cmisAlerts.level = '';
        switchMainTab('alerts');
        setTimeout(function () {
          const inp = $('diagSearchInput');
          if (inp) {
            inp.value = state.cmisAlerts.q;
            inp.focus();
          }
          renderCmisAlertsTab(false);
        }, 40);
      }

      function ensureDiagPageShellMounted(el) {
        if (el.querySelector('#diagPageShell')) return;
        el.innerHTML =
          '<div id="diagPageShell">' +
            '<div class="cmis-page-head">' +
              '<div>' +
                '<h1>Trung tâm Tìm kiếm &amp; Chẩn đoán lỗi Server</h1>' +
                '<p>Hợp nhất &amp; tra cứu tức thì mọi lỗi từ 6 tầng: <b>Máy chủ CMIS</b> · <b>Tín hiệu TV Box</b> · <b>Máy quét Hik/FK/USB</b> · <b>Hàng đợi đồng bộ</b> · <b>Lệnh từ xa</b> · <b>Nhật ký lỗi trực tiếp</b></p>' +
              '</div>' +
              '<div id="diagHeaderActions" style="display:flex;gap:8px;flex-wrap:wrap"></div>' +
            '</div>' +

            '<div id="diagMatrixMount" class="diag-matrix"></div>' +

            '<div class="diag-search-panel">' +
              '<div class="diag-search-box">' +
                '<span class="diag-s-ic"><svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="8"/><path d="M21 21l-4.35-4.35"/></svg></span>' +
                '<input id="diagSearchInput" class="diag-search-input" type="text" placeholder="Nhập mã lỗi (ERR_...), nội dung log, tên TV Box, trường học, IP LAN, địa chỉ MAC, nguyên nhân..." autocomplete="off" spellcheck="false">' +
                '<div class="diag-search-right">' +
                  '<button id="diagClearQBtn" type="button" class="dev-mini-btn" hidden>Xóa</button>' +
                  '<span class="diag-kbd">/</span>' +
                '</div>' +
              '</div>' +

              '<div id="diagKwStrip" class="diag-kw-strip"></div>' +

              '<div class="diag-toolbar">' +
                '<select id="diagLevelSelect" class="input" aria-label="Lọc theo mức độ lỗi">' +
                  '<option value="">Mọi mức độ ưu tiên</option>' +
                  '<option value="critical">Nghiêm trọng (Critical)</option>' +
                  '<option value="warning">Cảnh báo (Warning)</option>' +
                  '<option value="info">Thông tin / Nhắc nhở</option>' +
                '</select>' +
                '<select id="diagCatSelect" class="input" aria-label="Lọc theo loại nguồn">' +
                  '<option value="">Mọi thành phần (Server + Box)</option>' +
                  '<option value="SERVER">Chỉ Máy chủ CMIS (Server)</option>' +
                  '<option value="PALUZZ_BOX">Chỉ Box Chấm Công (paluzz)</option>' +
                  '<option value="TV_BOX">Chỉ Box Quẹt Thẻ (cardreader)</option>' +
                '</select>' +
                '<select id="diagProvSelect" class="input" aria-label="Lọc theo Tỉnh/Thành phố">' +
                  '<option value="">Tất cả Tỉnh / Thành phố</option>' +
                '</select>' +
                '<label style="font-size:0.81rem;display:inline-flex;align-items:center;gap:7px;cursor:pointer;padding:6px 11px;border-radius:8px;border:1px solid var(--border);background:var(--surface-2)">' +
                  '<input id="chkAlertsShowAck" type="checkbox"> Hiện cả mục đã xác nhận' +
                '</label>' +
                '<button id="diagResetFiltersBtn" type="button" class="btn btn-sm btn-outline" hidden>Đặt lại bộ lọc</button>' +
                '<span id="diagCountSummary" class="panel-sub" style="margin-left:auto;font-weight:600"></span>' +
              '</div>' +
            '</div>' +

            '<div id="diagResultsMount"></div>' +
          '</div>';

        const inp = $('diagSearchInput');
        inp.value = state.cmisAlerts.q || '';
        inp.addEventListener('input', function () {
          state.cmisAlerts.q = inp.value;
          if ($('diagClearQBtn')) $('diagClearQBtn').hidden = !inp.value.length;
          renderDiagFilteredResultsOnly();
        });
        $('diagClearQBtn').addEventListener('click', function () {
          state.cmisAlerts.q = '';
          inp.value = '';
          $('diagClearQBtn').hidden = true;
          inp.focus();
          renderDiagFilteredResultsOnly();
        });
        $('diagLevelSelect').addEventListener('change', function (e) {
          state.cmisAlerts.level = e.target.value || '';
          renderDiagFilteredResultsOnly();
        });
        $('diagCatSelect').addEventListener('change', function (e) {
          state.cmisAlerts.category = e.target.value || '';
          renderDiagFilteredResultsOnly();
        });
        $('diagProvSelect').addEventListener('change', function (e) {
          state.cmisAlerts.provinceId = e.target.value || '';
          renderDiagFilteredResultsOnly();
        });
        $('chkAlertsShowAck').addEventListener('change', function (e) {
          state.cmisAlerts.showAck = Boolean(e.target.checked);
          renderCmisAlertsTab(true);
        });
        $('diagResetFiltersBtn').addEventListener('click', function () {
          Object.assign(state.cmisAlerts, { q: '', source: '', level: '', provinceId: '', category: '' });
          inp.value = '';
          $('diagClearQBtn').hidden = true;
          $('diagLevelSelect').value = '';
          $('diagCatSelect').value = '';
          $('diagProvSelect').value = '';
          renderDiagFilteredResultsOnly();
        });
      }

      function getFilteredClientDiagItems() {
        const S = state.cmisAlerts;
        const base = (Array.isArray(S.list) ? S.list : []).filter(function (it) {
          return S.showAck || !it.ack;
        });
        const counts = {
          total: base.length,
          critical: 0,
          warning: 0,
          info: 0,
          SERVER: 0,
          BOX_OFFLINE: 0,
          SCANNER_HW: 0,
          SYNC_AND_CMD: 0,
          DEVICE_LOG: 0
        };
        base.forEach(function (it) {
          counts[it.level] = (counts[it.level] || 0) + 1;
          if (it.source === 'SYNC_QUEUE' || it.source === 'COMMAND_FAIL') counts.SYNC_AND_CMD++;
          else if (counts[it.source] !== undefined) counts[it.source]++;
        });

        const rawQ = String(S.q || '').trim().toLowerCase();
        const tokens = rawQ ? rawQ.split(/[ ]+/).filter(Boolean) : [];
        const filtered = base.filter(function (it) {
          if (S.source) {
            if (S.source === 'SYNC_AND_CMD') {
              if (it.source !== 'SYNC_QUEUE' && it.source !== 'COMMAND_FAIL') return false;
            } else if (it.source !== S.source) {
              return false;
            }
          }
          if (S.level && it.level !== S.level) return false;
          if (S.provinceId && it.provinceId !== S.provinceId) return false;
          if (S.category && it.deviceCategory !== S.category) return false;
          if (tokens.length > 0) {
            const hay = [
              it.code, it.sourceLabel, it.title, it.detail,
              it.causeHint, it.fixHint, it.deviceName, it.mac,
              it.lanIp, it.where, it.provinceName
            ].join(' ').toLowerCase();
            const compactHay = hay.replace(/[: -]/g, '');
            for (let i = 0; i < tokens.length; i++) {
              const tk = tokens[i];
              const compactTk = tk.replace(/[: -]/g, '');
              if (!hay.includes(tk) && !(compactTk.length >= 3 && compactHay.includes(compactTk))) {
                return false;
              }
            }
          }
          return true;
        });

        return { base: base, counts: counts, filtered: filtered };
      }

      async function runDiagQuickFixAction(item) {
        if (!item || !item.quickFix) return;
        const qf = item.quickFix;
        if (qf.type === 'open_box') {
          jumpToFleetDevice(item.deviceId || item.deviceKey);
          return;
        }
        if (qf.type === 'open_assign') {
          switchMainTab('assign');
          return;
        }
        if (qf.type === 'change_pass') {
          if ($('btnJumpSecurity')) $('btnJumpSecurity').click();
          return;
        }
        if (qf.type === 'retry_ota') {
          toast('Đang kiểm tra lại nhánh server trên GitHub...');
          const r = await api('POST', '/api/admin/server-ota', { action: 'check', autoApply: false });
          if (r) { toast(r.message); await refreshOverview(); renderCmisAlertsTab(true); }
          return;
        }
        if (qf.type === 'restart_tunnel') {
          toast('Đang khởi động lại Cloudflare Tunnel...');
          const mode = (state.overview && state.overview.hasCloudflareToken) ? 'token' : 'quick';
          const r = await api('POST', '/api/admin/tunnel', { action: mode });
          if (r) { toast(r.message); setTimeout(function () { refreshOverview(); renderCmisAlertsTab(true); }, 1800); }
          return;
        }
        if (qf.type === 'cmis_cmd' && (item.deviceKey || item.deviceId)) {
          toast('Đang gửi lệnh khắc phục "' + qf.label + '" tới ' + (item.deviceName || 'TV Box') + '...');
          const r = await api('POST', '/api/devices/' + encodeURIComponent(item.deviceKey || item.deviceId) + '/commands', { action: qf.action });
          if (r) {
            toast((r.command && r.command.message) || r.message || 'Đã gửi lệnh khắc phục thành công!');
            setTimeout(function () { refreshOverview(); renderCmisAlertsTab(true); }, 1100);
          }
          return;
        }
        if (qf.type === 'box_cmd' && item.deviceId) {
          toast('Đang đẩy lệnh "' + qf.label + '" trực tiếp xuống ' + (item.deviceName || 'TV Box') + '...');
          const r = await api('POST', '/api/admin/devices/' + encodeURIComponent(item.deviceId) + '/command', {
            commandType: qf.commandType || 'action',
            payload: qf.payload || {}
          });
          if (r) {
            toast(r.message || 'Đã thực thi lệnh khắc phục.');
            setTimeout(function () { refreshOverview(); renderCmisAlertsTab(true); }, 1100);
          }
        }
      }

      function renderDiagFilteredResultsOnly() {
        const el = $('main-tab-alerts');
        if (!el || !el.querySelector('#diagPageShell')) return;
        const S = state.cmisAlerts;
        const U = (state.overview && state.overview.cmisUnits) || { provinces: [] };
        const calc = getFilteredClientDiagItems();
        const counts = calc.counts;
        const filtered = calc.filtered;
        const canOp = canUserMinRole('operator');
        const canAdm = canUserMinRole('admin');

        // Đồng bộ danh sách tỉnh/thành
        const provSel = $('diagProvSelect');
        if (provSel) {
          const pSig = JSON.stringify((U.provinces || []).map(function (p) { return [p.id, p.name]; }));
          if (sigChanged('diagProvs', pSig)) {
            provSel.innerHTML = '<option value="">Tất cả Tỉnh / Thành phố</option>' + (U.provinces || []).map(function (p) {
              return '<option value="' + escHtml(p.id) + '">' + escHtml(p.name) + '</option>';
            }).join('');
          }
          provSel.value = S.provinceId || '';
        }
        if ($('diagLevelSelect')) $('diagLevelSelect').value = S.level || '';
        if ($('diagCatSelect')) $('diagCatSelect').value = S.category || '';
        if ($('chkAlertsShowAck')) $('chkAlertsShowAck').checked = Boolean(S.showAck);
        if ($('diagClearQBtn')) $('diagClearQBtn').hidden = !(S.q && S.q.length > 0);
        const hasAnyFilter = Boolean(S.q || S.source || S.level || S.provinceId || S.category);
        if ($('diagResetFiltersBtn')) $('diagResetFiltersBtn').hidden = !hasAnyFilter;

        // Nút thao tác góc trên bên phải
        const unackedInFiltered = filtered.filter(function (x) { return !x.ack; });
        const hdr = $('diagHeaderActions');
        if (hdr) {
          hdr.innerHTML =
            '<button type="button" class="btn btn-sm btn-primary" id="btnAlertsRefreshNow">' + (S.loading ? 'Đang quét...' : 'Quét chẩn đoán lại') + '</button>' +
            '<button type="button" class="btn btn-sm btn-secondary" id="btnDiagExportCsv">Xuất CSV (' + filtered.length + ')</button>' +
            (canOp && unackedInFiltered.length > 1
              ? ('<button type="button" class="btn btn-sm btn-accent" id="btnDiagAckBulk">✓ Xác nhận tất cả (' + unackedInFiltered.length + ')</button>')
              : '') +
            (canAdm
              ? '<button type="button" class="btn btn-sm btn-outline" id="btnDiagClearSrvLogs" title="Xóa lịch sử log lỗi nội bộ cũ trên máy chủ">Dọn log cũ Server</button>'
              : '');

          $('btnAlertsRefreshNow').onclick = function () { renderCmisAlertsTab(true); };
          $('btnDiagExportCsv').onclick = async function () {
            const qs = [
              'format=csv',
              'showAck=' + (S.showAck ? '1' : '0'),
              S.q ? ('q=' + encodeURIComponent(S.q.trim())) : '',
              S.source ? ('source=' + encodeURIComponent(S.source)) : '',
              S.level ? ('level=' + encodeURIComponent(S.level)) : '',
              S.provinceId ? ('provinceId=' + encodeURIComponent(S.provinceId)) : '',
              S.category ? ('category=' + encodeURIComponent(S.category)) : ''
            ].filter(Boolean).join('&');
            try {
              const resp = await fetch('/api/diagnostics/errors?' + qs, { headers: authHeaders(false) });
              if (!resp.ok) { toast('Không xuất được báo cáo CSV.', true); return; }
              const blob = await resp.blob();
              const a = document.createElement('a');
              a.href = URL.createObjectURL(blob);
              a.download = 'cmis_chan_doan_loi.csv';
              document.body.appendChild(a);
              a.click();
              document.body.removeChild(a);
              setTimeout(function () { URL.revokeObjectURL(a.href); }, 2500);
              toast('Đã tải báo cáo lỗi CSV (' + filtered.length + ' dòng).');
            } catch (_) {
              toast('Lỗi kết nối khi tải báo cáo CSV.', true);
            }
          };
          if ($('btnDiagAckBulk')) {
            $('btnDiagAckBulk').onclick = async function () {
              const ids = unackedInFiltered.map(function (x) { return x.id; });
              const res = await api('POST', '/api/diagnostics/ack-bulk', { ids: ids });
              if (res) {
                toast(res.message || 'Đã xác nhận toàn bộ mục đang lọc.');
                await renderCmisAlertsTab(true);
                refreshOverview();
              }
            };
          }
          if ($('btnDiagClearSrvLogs')) {
            $('btnDiagClearSrvLogs').onclick = async function () {
              if (!window.confirm('Dọn sạch lịch sử log lỗi runtime và sự kiện cảnh báo cũ đã lưu trên máy chủ?')) return;
              const res = await api('POST', '/api/diagnostics/clear-server-errors', {});
              if (res) {
                toast(res.message);
                await renderCmisAlertsTab(true);
                refreshOverview();
              }
            };
          }
        }

        // 6 Thẻ Ma trận Nguồn Lỗi (nhấp để lọc tức thì)
        const cardsDef = [
          { key: '', label: 'Tất cả lỗi & sự cố', sub: counts.critical + ' nghiêm trọng · ' + counts.warning + ' cảnh báo', num: counts.total, ic: CMIS_UI_SVG.all_err, crit: counts.critical > 0 },
          { key: 'SERVER', label: 'Máy chủ Server', sub: 'OTA · Tunnel · DB · Bảo mật', num: counts.SERVER, ic: CMIS_UI_SVG.srv_err, crit: false },
          { key: 'BOX_OFFLINE', label: 'Mất tín hiệu Box', sub: 'Sập điện · Đứt mạng trường', num: counts.BOX_OFFLINE, ic: CMIS_UI_SVG.off_err, crit: counts.BOX_OFFLINE > 0 },
          { key: 'SCANNER_HW', label: 'Máy quét & Trực', sub: 'Hikvision · FK · USB · Dừng trực', num: counts.SCANNER_HW, ic: CMIS_UI_SVG.hw_err, crit: false },
          { key: 'SYNC_AND_CMD', label: 'Đồng bộ & Lệnh lỗi', sub: 'Chờ bù thẻ · Lệnh fail · MAC', num: counts.SYNC_AND_CMD, ic: CMIS_UI_SVG.sync_err, crit: false },
          { key: 'DEVICE_LOG', label: 'Log lỗi trực tiếp', sub: 'Trích xuất nhật ký từ Box', num: counts.DEVICE_LOG, ic: CMIS_UI_SVG.log_err, crit: false }
        ];
        const matEl = $('diagMatrixMount');
        if (matEl) {
          matEl.innerHTML = cardsDef.map(function (c) {
            const numCls = c.num > 0 ? (c.crit ? ' has-crit' : ' has-warn') : '';
            return '<button type="button" class="diag-src-card' + (S.source === c.key ? ' is-active' : '') + '" data-diag-src="' + c.key + '">' +
              '<div class="diag-src-top"><span class="diag-src-ic">' + c.ic + '</span><span class="diag-src-num' + numCls + '">' + c.num + '</span></div>' +
              '<span class="diag-src-lbl">' + escHtml(c.label) + '</span>' +
              '<span class="diag-src-sub">' + escHtml(c.sub) + '</span>' +
            '</button>';
          }).join('');
          matEl.querySelectorAll('[data-diag-src]').forEach(function (btn) {
            btn.onclick = function () {
              const picked = btn.getAttribute('data-diag-src') || '';
              S.source = (S.source === picked && picked !== '') ? '' : picked;
              renderDiagFilteredResultsOnly();
            };
          });
        }

        // Dải từ khóa gợi ý tìm kiếm nhanh 1-chạm
        const kwEl = $('diagKwStrip');
        if (kwEl) {
          const curQ = String(S.q || '').trim().toLowerCase();
          kwEl.innerHTML = '<span class="panel-sub" style="font-size:0.73rem;font-weight:600;margin-right:2px">Tra cứu nhanh:</span>' +
            DIAG_QUICK_KEYWORDS.map(function (kw) {
              const isOn = curQ === kw.q.toLowerCase();
              return '<button type="button" class="diag-kw-btn' + (isOn ? ' is-on' : '') + '" data-diag-kw="' + escHtml(kw.q) + '">' + escHtml(kw.label) + '</button>';
            }).join('');
          kwEl.querySelectorAll('[data-diag-kw]').forEach(function (btn) {
            btn.onclick = function () {
              const val = btn.getAttribute('data-diag-kw') || '';
              S.q = (String(S.q || '').trim().toLowerCase() === val.toLowerCase()) ? '' : val;
              if ($('diagSearchInput')) $('diagSearchInput').value = S.q;
              renderDiagFilteredResultsOnly();
            };
          });
        }

        if ($('diagCountSummary')) {
          const timeHint = S.checkedAtMs ? (' · Quét lúc ' + new Date(S.checkedAtMs).toLocaleTimeString('vi-VN', { hour12: false })) : '';
          $('diagCountSummary').textContent = 'Hiển thị ' + filtered.length + ' / ' + calc.base.length + ' mục' + timeHint;
        }

        // Kết quả danh sách Thẻ Chẩn Đoán Lỗi
        const resMount = $('diagResultsMount');
        if (!resMount) return;
        if (!filtered.length) {
          if (hasAnyFilter && calc.base.length > 0) {
            resMount.innerHTML =
              '<div class="panel" style="padding:36px 20px;text-align:center">' +
                '<b style="font-size:1rem;display:block;margin-bottom:6px">Không tìm thấy lỗi nào khớp với bộ lọc hiện tại</b>' +
                '<p class="panel-sub" style="margin:0 auto 14px;max-width:48ch">Đang có ' + calc.base.length + ' mục ở các nhóm khác. Hãy thử từ khóa khác hoặc bấm nút bên dưới để xem toàn bộ.</p>' +
                '<button type="button" class="btn btn-sm btn-primary" id="btnDiagEmptyClear">Xem tất cả ' + calc.base.length + ' mục</button>' +
              '</div>';
            if ($('btnDiagEmptyClear')) $('btnDiagEmptyClear').onclick = function () { $('diagResetFiltersBtn').click(); };
          } else {
            resMount.innerHTML =
              '<div class="panel" style="padding:34px 20px;text-align:center">' +
                '<div style="width:48px;height:48px;border-radius:50%;background:var(--ok-bg);border:1px solid var(--ok-border);color:var(--ok-text);display:inline-flex;align-items:center;justify-content:center;font-size:1.3rem;font-weight:800;margin-bottom:10px">✓</div>' +
                '<h3 class="panel-title" style="font-size:1.1rem">Toàn bộ Server &amp; Dàn thiết bị hoạt động hoàn hảo (0 lỗi phát hiện)</h3>' +
                '<p class="panel-sub" style="max-width:56ch;margin:6px auto 0">Đã kiểm tra tự động tất cả 6 tầng vận hành của hệ thống CMIS theo thời gian thực:</p>' +
                '<div class="diag-healthy-grid">' +
                  '<div class="diag-healthy-item"><span style="color:var(--ok-text)">●</span> Tiến trình Máy chủ &amp; DB an toàn</div>' +
                  '<div class="diag-healthy-item"><span style="color:var(--ok-text)">●</span> Kết nối WebSocket &amp; OTA thông suốt</div>' +
                  '<div class="diag-healthy-item"><span style="color:var(--ok-text)">●</span> Tín hiệu toàn dàn TV Box ổn định</div>' +
                  '<div class="diag-healthy-item"><span style="color:var(--ok-text)">●</span> Máy quét Hikvision / FK / USB sẵn sàng</div>' +
                  '<div class="diag-healthy-item"><span style="color:var(--ok-text)">●</span> Không tồn đọng thẻ chờ đồng bộ bù</div>' +
                  '<div class="diag-healthy-item"><span style="color:var(--ok-text)">●</span> 0 lỗi thực thi lệnh hoặc log bất thường</div>' +
                '</div>' +
              '</div>';
          }
          return;
        }

        const lvlMeta = {
          critical: ['down', 'Nghiêm trọng'],
          warning: ['warn', 'Cảnh báo'],
          info: ['info', 'Thông tin']
        };
        const catBadgeOf = function (cat) {
          if (cat === 'SERVER') return '<span class="tag">Máy chủ CMIS</span>';
          if (cat === 'PALUZZ_BOX') return '<span class="tag tag-ok">Paluzz Chấm Công</span>';
          return '<span class="tag tag-info">CardReader Quẹt Thẻ</span>';
        };

        resMount.innerHTML = '<div class="diag-list">' + filtered.map(function (it, idx) {
          const lv = lvlMeta[it.level] || ['info', 'Thông tin'];
          const cardCls = 'diag-card is-' + (it.ack ? 'acked' : (it.level || 'warning'));
          const qStr = S.q || '';
          return '<article class="' + cardCls + '">' +
            '<div class="diag-head">' +
              '<div style="min-width:0;flex:1">' +
                '<div class="diag-badges">' +
                  cmisStatusTag(lv[0], lv[1]) +
                  '<button type="button" class="diag-code" title="Bấm để sao chép mã lỗi" data-copy-errcode="' + escHtml(it.code) + '">' + highlightMatchHtml(it.code, qStr) + '</button>' +
                  '<span class="tag">' + escHtml(it.sourceLabel || it.source) + '</span>' +
                  catBadgeOf(it.deviceCategory) +
                '</div>' +
                '<h3 class="diag-title">' + highlightMatchHtml(it.title, qStr) + '</h3>' +
              '</div>' +
              '<div style="text-align:right;white-space:nowrap">' +
                '<b style="font-size:0.8rem;display:block">' + escHtml(cmisAgo(it.sinceMs)) + '</b>' +
                '<span class="panel-sub mono" style="font-size:0.71rem">' + escHtml(cmisFmtDt(it.sinceMs)) + '</span>' +
              '</div>' +
            '</div>' +

            '<div class="diag-meta-row">' +
              '<span class="diag-meta-item"><b>Nguồn / Thiết bị:</b> ' + highlightMatchHtml(it.deviceName || 'Máy chủ CMIS', qStr) + '</span>' +
              '<span class="diag-meta-item"><b>Vị trí:</b> ' + highlightMatchHtml(it.where || '—', qStr) + (it.provinceName ? (' (' + highlightMatchHtml(it.provinceName, qStr) + ')') : '') + '</span>' +
              (it.lanIp ? ('<span class="diag-meta-item mono"><b>IP LAN:</b> ' + highlightMatchHtml(it.lanIp, qStr) + '</span>') : '') +
              (it.mac ? ('<span class="diag-meta-item mono"><b>MAC:</b> ' + highlightMatchHtml(it.mac, qStr) + '</span>') : '') +
            '</div>' +

            (it.detail ? ('<div class="diag-detail-box">' + highlightMatchHtml(it.detail, qStr) + '</div>') : '') +

            ((it.causeHint || it.fixHint)
              ? ('<div class="diag-hints-grid">' +
                  (it.causeHint ? ('<div class="diag-hint-cell"><b>Chẩn đoán nguyên nhân</b>' + highlightMatchHtml(it.causeHint, qStr) + '</div>') : '') +
                  (it.fixHint ? ('<div class="diag-hint-cell"><b>Hướng khắc phục khuyến nghị</b>' + highlightMatchHtml(it.fixHint, qStr) + '</div>') : '') +
                 '</div>')
              : '') +

            '<div class="diag-foot">' +
              '<div class="panel-sub" style="font-size:0.75rem">' +
                (it.ack
                  ? ('✓ Đã xác nhận xử lý bởi <b>' + escHtml(it.ack.by) + '</b> · ' + escHtml(cmisAgo(it.ack.atMs)))
                  : '● Chưa xác nhận xử lý') +
              '</div>' +
              '<div class="diag-actions">' +
                (it.quickFix && (canOp || it.quickFix.type === 'open_box')
                  ? ('<button type="button" class="btn btn-sm btn-primary" data-diag-qfix="' + idx + '">' + escHtml(it.quickFix.label) + '</button>')
                  : '') +
                ((it.deviceId || it.deviceKey) && it.deviceCategory !== 'SERVER' && (!it.quickFix || it.quickFix.type !== 'open_box')
                  ? ('<button type="button" class="btn btn-sm btn-secondary" data-al-open="' + escHtml(it.deviceId || it.deviceKey) + '">Điều khiển Box</button>')
                  : '') +
                (it.branchId
                  ? ('<button type="button" class="btn btn-sm btn-outline" data-diag-map="' + escHtml(it.branchId) + '" data-diag-box="' + escHtml(it.deviceId || '') + '">Sơ đồ LAN</button>')
                  : '') +
                (!it.ack && canOp
                  ? ('<button type="button" class="btn btn-sm btn-outline" data-al-ack="' + escHtml(it.id) + '">✓ Đã xử lý</button>')
                  : '') +
              '</div>' +
            '</div>' +
          '</article>';
        }).join('') + '</div>';

        resMount.querySelectorAll('[data-copy-errcode]').forEach(function (btn) {
          btn.onclick = function () {
            const c = btn.getAttribute('data-copy-errcode') || '';
            if (navigator.clipboard && navigator.clipboard.writeText) {
              navigator.clipboard.writeText(c).then(function () { toast('Đã sao chép mã lỗi: ' + c); });
            }
          };
        });
        resMount.querySelectorAll('[data-diag-qfix]').forEach(function (btn) {
          btn.onclick = function () {
            const item = filtered[Number(btn.getAttribute('data-diag-qfix'))];
            if (item) runDiagQuickFixAction(item);
          };
        });
        resMount.querySelectorAll('[data-al-open]').forEach(function (btn) {
          btn.onclick = function () { jumpToFleetDevice(btn.getAttribute('data-al-open')); };
        });
        resMount.querySelectorAll('[data-diag-map]').forEach(function (btn) {
          btn.onclick = function () {
            state.cmisMap.b = btn.getAttribute('data-diag-map') || '';
            state.cmisMap.hot = btn.getAttribute('data-diag-box') || '';
            switchMainTab('map');
          };
        });
        resMount.querySelectorAll('[data-al-ack]').forEach(function (btn) {
          btn.onclick = async function () {
            const id = btn.getAttribute('data-al-ack');
            const res = await api('POST', '/api/alerts/' + encodeURIComponent(id) + '/ack', {});
            if (res) {
              toast('Đã đánh dấu xác nhận xử lý.');
              await renderCmisAlertsTab(true);
              refreshOverview();
            }
          };
        });
      }

      async function renderCmisAlertsTab(fetchFresh) {
        const el = $('main-tab-alerts');
        if (!el) return;
        ensureDiagPageShellMounted(el);
        const S = state.cmisAlerts;
        if (!fetchFresh && !S.showAck && state.overview && state.overview.cmisDiagnostics && Array.isArray(state.overview.cmisDiagnostics.items)) {
          S.list = state.overview.cmisDiagnostics.items;
          if (!S.checkedAtMs) S.checkedAtMs = Date.now();
        }
        if (fetchFresh || (!S.list.length && S.checkedAtMs === 0)) {
          S.loading = true;
          renderDiagFilteredResultsOnly();
          const r = await api('GET', '/api/diagnostics/errors?showAck=1');
          S.loading = false;
          if (r && Array.isArray(r.items)) {
            S.list = r.items;
            S.counts = r.counts || null;
            S.checkedAtMs = r.checkedAtMs || Date.now();
          }
        }
        renderDiagFilteredResultsOnly();
      }

      // ----------------------------------------------------------------------
      // PHÂN MỤC 4: GÁN BOX CHO PHÂN HIỆU 4 CẤP (CHUẨN CMIS + ĐỒNG BỘ TÊN WEBSOCKET)
      // ----------------------------------------------------------------------
      function renderCmisAssignTab() {
        const el = $('main-tab-assign');
        const ov = state.overview;
        if (!el || !ov) return;
        if (document.activeElement && el.contains(document.activeElement) && ['INPUT', 'SELECT'].includes(document.activeElement.tagName)) {
          return;
        }
        const U = ov.cmisUnits || { provinces: [], wards: [], schools: [], branches: [] };
        const allDevs = ov.devices || [];
        const pending = allDevs.filter(function (d) { return !d.branchId; }).sort(function (a, b) { return (b.firstSeenMs || 0) - (a.firstSeenMs || 0); });
        const assigned = allDevs.filter(function (d) { return Boolean(d.branchId); });
        const S = state.cmisAssign;

        const pickBox = function (devObj) {
          if (!devObj) { S.selKey = ''; S.form = null; return; }
          S.selKey = devObj.key;
          S.form = {
            p: '', w: '', s: '', b: '',
            name: devObj.branchId ? (devObj.name || '') : '',
            autoName: !devObj.branchId,
            location: devObj.location || devObj.customTag || '',
            allowReset: devObj.allowReset !== false,
            scannerIps: (devObj.discovered || []).map(function (x) { return x.ip; }),
            replaceKey: ''
          };
        };

        if (S.tab === 'pending') {
          if (S.moving) {
            if (!S.form) pickBox(S.moving);
          } else {
            const curFound = pending.find(function (d) { return d.key === S.selKey; });
            if (!curFound) pickBox(pending[0] || null);
          }
        }

        const suggestBoxCode = function (branch) {
          const sc = U.schools.find(function (x) { return x.id === branch.schoolId; }) || {};
          const wd = U.wards.find(function (x) { return x.id === sc.wardId; }) || {};
          const pv = U.provinces.find(function (x) { return x.id === wd.provinceId; }) || {};
          const rawBase = branch.code || [pv.code, sc.code, String(branch.name || '').split(/[ ]+/).pop()].filter(Boolean).join('-');
          const base = String(rawBase || 'CMIS').toUpperCase().replace(/[^A-Z0-9-]/g, '');
          let seq = assigned.filter(function (d) { return d.branchId === branch.id; }).length + 1;
          let candidate = '';
          do {
            candidate = 'BOX-' + base + (seq < 10 ? ('0' + seq) : String(seq));
            seq++;
          } while (allDevs.some(function (d) { return String(d.name || '').toUpperCase() === candidate; }));
          return candidate;
        };

        const activeDev = S.moving || pending.find(function (d) { return d.key === S.selKey; }) || null;
        let bodyHtml = '';

        if (S.tab === 'assigned') {
          const ql = String(S.q || '').toLowerCase().replace(/[: -]/g, '');
          const list = assigned.filter(function (d) {
            return !ql || (d.name + d.mac + d.schoolName + d.branchName + d.lanIp).toLowerCase().replace(/[: -]/g, '').includes(ql);
          });
          bodyHtml =
            '<div class="panel">' +
              '<div style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;margin-bottom:12px">' +
                '<h3 class="panel-title">Danh sách TV Box đã gán phân hiệu (' + assigned.length + ' Box)</h3>' +
                '<input id="cmisAssignFilterInput" class="input" style="max-width:300px;min-height:36px" value="' + escHtml(S.q) + '" placeholder="🔍 Lọc theo tên Box, MAC, trường...">' +
              '</div>' +
              (list.length
                ? ('<div style="overflow-x:auto"><table class="cmis-tbl"><thead><tr><th>Tên Box</th><th>Loại / MAC / IP</th><th>Đơn vị 4 cấp</th><th>Trạng thái</th><th style="text-align:right">Thao tác</th></tr></thead><tbody>' +
                   list.map(function (d) {
                     return '<tr>' +
                       '<td><b class="mono">' + escHtml(d.name || d.deviceName) + '</b><div class="panel-sub" style="font-size:0.72rem">' + escHtml(d.location || '') + '</div></td>' +
                       '<td class="mono">' + escHtml(d.mac) + '<div class="panel-sub" style="font-size:0.72rem">' + (isPaluzzBox(d) ? '🟩 Paluzz' : '🟦 CardReader') + (d.lanIp ? (' · ' + escHtml(d.lanIp)) : '') + '</div></td>' +
                       '<td>' + escHtml(d.provinceName + ' › ' + d.wardName + ' › ') + '<b>' + escHtml(d.schoolName + ' › ' + d.branchName) + '</b></td>' +
                       '<td>' + cmisStatusTag(d.status) + '</td>' +
                       '<td style="text-align:right;white-space:nowrap">' +
                         '<button type="button" class="btn btn-sm btn-secondary" data-asg-move="' + escHtml(d.key) + '">Đổi phân hiệu</button> ' +
                         '<button type="button" class="btn btn-sm btn-danger" data-asg-un="' + escHtml(d.key) + '">Gỡ gán</button>' +
                       '</td></tr>';
                   }).join('') + '</tbody></table></div>')
                : '<div class="panel-sub" style="padding:24px;text-align:center">Chưa có Box nào khớp bộ lọc.</div>') +
            '</div>';
        } else {
          const f = S.form || { p: '', w: '', s: '', b: '', name: '', location: '', allowReset: true, scannerIps: [], replaceKey: '' };
          const optHtml = function (arr, val, ph) {
            return '<option value="">' + escHtml(ph) + '</option>' + arr.map(function (x) {
              return '<option value="' + escHtml(x.id) + '"' + (x.id === val ? ' selected' : '') + '>' + escHtml(x.name) + '</option>';
            }).join('');
          };
          const dupDev = (activeDev && activeDev.duplicateMac)
            ? assigned.find(function (x) { return x.mac === activeDev.mac && x.key !== activeDev.key; })
            : null;

          const rightFormHtml = !activeDev
            ? '<div class="panel-sub" style="padding:36px 16px;text-align:center"><b style="display:block;color:var(--text);margin-bottom:6px">Chọn một TV Box ở bảng bên trái</b>để gán vào Tỉnh › Phường/Xã › Trường › Phân hiệu.</div>'
            : ('<div style="display:flex;gap:12px;align-items:center;padding-bottom:12px;border-bottom:1px solid var(--border);margin-bottom:12px">' +
                 cmisDevIcon('box', 42) +
                 '<div><div class="panel-sub">' + (S.moving ? 'Chuyển Box sang phân hiệu khác' : 'TV Box đang chọn') + '</div>' +
                 '<b class="mono" style="font-size:1rem">' + escHtml(activeDev.deviceName) + ' (' + escHtml(activeDev.mac) + ')</b>' +
                 '<div class="panel-sub">' + (isPaluzzBox(activeDev) ? '🟩 Paluzz Chấm Công' : '🟦 CardReader Quẹt Thẻ') + ' · v' + escHtml(activeDev.appVersion) + (activeDev.lanIp ? (' · LAN ' + escHtml(activeDev.lanIp)) : '') + '</div></div>' +
               '</div>' +
               (dupDev ? ('<div style="padding:10px;border-radius:8px;background:var(--err-bg);color:var(--err-text);font-size:0.8rem;margin-bottom:10px"><b>⚠ Trùng MAC với ' + escHtml(dupDev.name) + '</b> (' + escHtml(dupDev.schoolName + ' › ' + dupDev.branchName) + '). <button type="button" class="dev-mini-btn" id="btnAsgReplaceOld" data-rep="' + escHtml(dupDev.key) + '">Thay thế Box cũ</button></div>') : '') +
               '<form id="cmisAssignForm">' +
                 '<div class="form-grid-2">' +
                   '<div class="field"><label class="label">1. Tỉnh / Thành phố</label><select name="p" class="input">' + optHtml(U.provinces, f.p, 'Chọn tỉnh/thành...') + '</select></div>' +
                   '<div class="field"><label class="label">2. Phường / Xã</label><select name="w" class="input"' + (f.p ? '' : ' disabled') + '>' + optHtml(U.wards.filter(function (x) { return x.provinceId === f.p; }), f.w, 'Chọn phường/xã...') + '</select></div>' +
                   '<div class="field"><label class="label">3. Trường</label><select name="s" class="input"' + (f.w ? '' : ' disabled') + '>' + optHtml(U.schools.filter(function (x) { return x.wardId === f.w; }), f.s, 'Chọn trường...') + '</select></div>' +
                   '<div class="field"><label class="label">4. Phân hiệu</label><select name="b" class="input"' + (f.s ? '' : ' disabled') + '>' + optHtml(U.branches.filter(function (x) { return x.schoolId === f.s; }), f.b, 'Chọn phân hiệu...') + '</select></div>' +
                 '</div>' +
                 (!U.provinces.length ? '<div class="panel-sub" style="margin-bottom:10px;color:var(--warn-text)">⚠ Chưa có danh mục Tỉnh/Trường. Bấm nút "⚡ Tự tạo từ Nhóm Trường" góc phải phía trên hoặc vào mục Đơn vị &amp; Phân hiệu.</div>' : '') +
                 '<div class="form-grid-2">' +
                   '<div class="field"><label class="label">Tên định danh Box (tự đồng bộ xuống TV Box)</label><input name="name" class="input mono" value="' + escHtml(f.name) + '" placeholder="VD: BOX-HN-NT-A01" required></div>' +
                   '<div class="field"><label class="label">Vị trí lắp đặt</label><input name="location" class="input" value="' + escHtml(f.location) + '" placeholder="VD: Cổng chính"></div>' +
                 '</div>' +
                 '<div class="panel" style="background:var(--surface-2);padding:10px 12px;margin-bottom:10px">' +
                   '<div class="label" style="margin-bottom:6px">Máy quét gắn với TV Box này (' + (activeDev.discovered ? activeDev.discovered.length : 0) + ' thiết bị):</div>' +
                   ((activeDev.discovered && activeDev.discovered.length)
                     ? activeDev.discovered.map(function (sc) {
                         const chk = f.scannerIps.includes(sc.ip);
                         return '<label style="display:flex;align-items:center;gap:8px;font-size:0.8rem;margin-top:5px;cursor:pointer"><input type="checkbox" name="scanIp" value="' + escHtml(sc.ip) + '"' + (chk ? ' checked' : '') + '> <span class="mono">' + escHtml(sc.ip) + '</span> <span class="panel-sub">' + escHtml(sc.name || sc.model || '') + '</span></label>';
                       }).join('')
                     : '<div class="panel-sub">Box chưa báo máy quét (có thể gán trước, máy quét cắm vào sau sẽ tự hiện).</div>') +
                 '</div>' +
                 '<label style="display:flex;align-items:center;gap:8px;font-size:0.82rem;margin-bottom:12px;cursor:pointer"><input type="checkbox" name="allowReset"' + (f.allowReset ? ' checked' : '') + '> Cho phép Reset (khởi động lại) Box từ website quản trị</label>' +
                 '<div style="display:flex;gap:8px">' +
                   '<button type="submit" class="btn btn-primary" style="flex:1"' + (f.b ? '' : ' disabled') + '>' + (S.moving ? 'Lưu chuyển phân hiệu &amp; Đồng bộ xuống Box' : '🔗 Gán vào phân hiệu &amp; Đẩy tên xuống Box') + '</button>' +
                   (S.moving ? '<button type="button" class="btn btn-outline" id="btnAsgCancelMove">Hủy</button>' : '') +
                 '</div>' +
               '</form>');

          bodyHtml =
            '<div class="cmis-grid-3-1" style="grid-template-columns:minmax(0,1.35fr) minmax(360px,1fr);align-items:start">' +
              '<div class="panel"><div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px"><h3 class="panel-title">TV Box chờ gán phân hiệu (' + pending.length + ')</h3><span class="panel-sub">Nhấp chọn Box để gán</span></div>' +
                (pending.length
                  ? ('<div style="overflow-x:auto"><table class="cmis-tbl"><thead><tr><th>Thiết bị / Nhóm hiện tại</th><th>MAC / Mã 6 số</th><th>IP LAN / WAN</th><th>Máy quét</th></tr></thead><tbody>' +
                     pending.map(function (x) {
                       return '<tr class="is-clickable' + (x.key === S.selKey ? ' is-selected' : '') + '" data-pend-key="' + escHtml(x.key) + '">' +
                         '<td><b>' + escHtml(x.deviceName) + '</b><div class="panel-sub" style="font-size:0.72rem">' + (isPaluzzBox(x) ? '🟩 Paluzz' : '🟦 CardReader') + ' · ' + escHtml(x.schoolGroup || '') + '</div></td>' +
                         '<td class="mono">' + escHtml(x.mac) + '<div class="panel-sub" style="font-size:0.72rem">Mã: ' + escHtml(x.pairingCode || '—') + '</div></td>' +
                         '<td class="mono">' + escHtml(x.lanIp || '—') + '<div class="panel-sub" style="font-size:0.72rem">' + escHtml(x.publicIp || '') + '</div></td>' +
                         '<td>' + (x.discovered && x.discovered.length ? (x.discovered.length + ' máy') : '—') + '</td></tr>';
                     }).join('') + '</tbody></table></div>')
                  : '<div class="panel-sub" style="padding:28px;text-align:center">🎉 Toàn bộ TV Box đã được gán vào Phân hiệu đầy đủ!</div>') +
              '</div>' +
              '<div class="panel">' + rightFormHtml + '</div>' +
            '</div>';
        }

        el.innerHTML =
          '<div class="cmis-page-head">' +
            '<div><h1>Gán TV Box cho Phân hiệu 4 cấp</h1><p>Gán các TV Box (CardReader, Paluzz, CMIS Agent) vào Phân hiệu để quản lý trên Sơ đồ kết nối &amp; Bản đồ số</p></div>' +
            (canUserMinRole('admin') && pending.length > 0 ? '<button type="button" class="btn btn-sm btn-accent" id="btnAsgAutoImport">⚡ Tự tạo Phân hiệu &amp; Gán nhanh từ Nhóm Trường hiện có</button>' : '') +
          '</div>' +
          '<ol class="cmis-steps">' +
            '<li><span class="cmis-step-num">1</span><div><b style="font-size:0.82rem;display:block">Cắm TV Box vào mạng</b><span class="panel-sub" style="font-size:0.72rem">Tự nhận LAN hoặc qua cmis.io.vn</span></div></li>' +
            '<li><span class="cmis-step-num">2</span><div><b style="font-size:0.82rem;display:block">Box tự báo cấu hình về</b><span class="panel-sub" style="font-size:0.72rem">MAC, IP, đầu đọc USB, Hik/FK</span></div></li>' +
            '<li class="is-on"><span class="cmis-step-num">3</span><div><b style="font-size:0.82rem;display:block">Gán vào Phân hiệu 4 cấp</b><span class="panel-sub" style="font-size:0.72rem">Tỉnh › Xã › Trường › Phân hiệu</span></div></li>' +
            '<li><span class="cmis-step-num">4</span><div><b style="font-size:0.82rem;display:block">Đồng bộ xuống TV Box</b><span class="panel-sub" style="font-size:0.72rem">Hiện ngay lên Sơ đồ &amp; Bản đồ</span></div></li>' +
          '</ol>' +
          '<div style="display:flex;gap:8px;margin-bottom:14px">' +
            '<button type="button" class="btn btn-sm ' + (S.tab === 'pending' ? 'btn-primary' : 'btn-secondary') + '" data-asg-tab="pending">Chờ gán (' + pending.length + ')</button>' +
            '<button type="button" class="btn btn-sm ' + (S.tab === 'assigned' ? 'btn-primary' : 'btn-secondary') + '" data-asg-tab="assigned">Đã gán (' + assigned.length + ')</button>' +
          '</div>' +
          bodyHtml;

        if ($('btnAsgAutoImport')) {
          $('btnAsgAutoImport').onclick = async function () {
            const res = await api('POST', '/api/units/auto-import-groups', { autoAssign: true });
            if (res) { toast(res.message); refreshOverview(); }
          };
        }
        el.querySelectorAll('[data-asg-tab]').forEach(function (b) {
          b.onclick = function () { S.tab = b.getAttribute('data-asg-tab'); S.moving = null; renderCmisAssignTab(); };
        });
        el.querySelectorAll('[data-pend-key]').forEach(function (row) {
          row.onclick = function () {
            S.moving = null;
            const found = pending.find(function (d) { return d.key === row.getAttribute('data-pend-key'); });
            pickBox(found);
            renderCmisAssignTab();
          };
        });
        if ($('cmisAssignFilterInput')) {
          $('cmisAssignFilterInput').oninput = function (e) {
            S.q = e.target.value;
            renderCmisAssignTab();
            const inp = $('cmisAssignFilterInput');
            if (inp) { inp.focus(); inp.setSelectionRange(inp.value.length, inp.value.length); }
          };
        }
        el.querySelectorAll('[data-asg-move]').forEach(function (b) {
          b.onclick = function () {
            const d = assigned.find(function (x) { return x.key === b.getAttribute('data-asg-move'); });
            if (!d) return;
            S.moving = d;
            S.tab = 'pending';
            pickBox(d);
            renderCmisAssignTab();
          };
        });
        el.querySelectorAll('[data-asg-un]').forEach(function (b) {
          b.onclick = async function () {
            const k = b.getAttribute('data-asg-un');
            if (!window.confirm('Gỡ Box này khỏi Phân hiệu và đưa về danh sách Chờ gán?')) return;
            const res = await api('POST', '/api/devices/' + encodeURIComponent(k) + '/unassign', {});
            if (res) { toast('Đã gỡ gán Box.'); refreshOverview(); }
          };
        });

        const fm = $('cmisAssignForm');
        if (fm && activeDev && S.form) {
          const f = S.form;
          fm.p.onchange = function () { Object.assign(f, { p: fm.p.value, w: '', s: '', b: '' }); renderCmisAssignTab(); };
          fm.w.onchange = function () { Object.assign(f, { w: fm.w.value, s: '', b: '' }); renderCmisAssignTab(); };
          fm.s.onchange = function () { Object.assign(f, { s: fm.s.value, b: '' }); renderCmisAssignTab(); };
          fm.b.onchange = function () {
            f.b = fm.b.value;
            const br = U.branches.find(function (x) { return x.id === f.b; });
            if (br && (!f.name || f.autoName)) {
              f.name = suggestBoxCode(br);
              f.autoName = true;
            }
            renderCmisAssignTab();
          };
          fm.name.oninput = function () { f.name = fm.name.value.toUpperCase(); f.autoName = false; };
          fm.location.oninput = function () { f.location = fm.location.value; };
          fm.allowReset.onchange = function () { f.allowReset = fm.allowReset.checked; };
          fm.querySelectorAll('[name="scanIp"]').forEach(function (cb) {
            cb.onchange = function () {
              f.scannerIps = Array.from(fm.querySelectorAll('[name="scanIp"]:checked')).map(function (x) { return x.value; });
            };
          });
          if ($('btnAsgCancelMove')) {
            $('btnAsgCancelMove').onclick = function () { S.moving = null; S.tab = 'assigned'; renderCmisAssignTab(); };
          }
          if ($('btnAsgReplaceOld')) {
            $('btnAsgReplaceOld').onclick = function () {
              const oldKey = $('btnAsgReplaceOld').getAttribute('data-rep');
              const oldDev = assigned.find(function (x) { return x.key === oldKey; });
              if (!oldDev) return;
              const br = U.branches.find(function (x) { return x.id === oldDev.branchId; });
              const sc = br && U.schools.find(function (x) { return x.id === br.schoolId; });
              const wd = sc && U.wards.find(function (x) { return x.id === sc.wardId; });
              if (br && sc && wd) {
                Object.assign(f, { p: wd.provinceId, w: wd.id, s: sc.id, b: br.id, name: oldDev.name, location: oldDev.location, replaceKey: oldDev.key, autoName: false });
                renderCmisAssignTab();
              }
            };
          }
          fm.onsubmit = async function (ev) {
            ev.preventDefault();
            if (!f.b || !f.name.trim()) return;
            const res = await api('POST', '/api/devices/' + encodeURIComponent(activeDev.key) + '/assign', {
              branchId: f.b,
              name: f.name.trim(),
              location: f.location.trim(),
              allowReset: f.allowReset,
              scannerIps: f.scannerIps,
              replaceKey: f.replaceKey || undefined
            });
            if (res) {
              toast('Đã gán ' + res.device.name + ' vào ' + res.device.schoolName + ' › ' + res.device.branchName + ' và đẩy tên xuống TV Box!');
              S.moving = null;
              S.selKey = '';
              S.form = null;
              refreshOverview();
            }
          };
        }
      }

      // ----------------------------------------------------------------------
      // PHÂN MỤC 5: NHẬT KÝ LỆNH TỪ XA
      // ----------------------------------------------------------------------
      async function renderCmisCommandsTab(fetchFresh) {
        const el = $('main-tab-commands');
        if (!el) return;
        if (fetchFresh) {
          const r = await api('GET', '/api/commands');
          if (r && Array.isArray(r.commands)) state.cmisCommands.list = r.commands;
        }
        const S = state.cmisCommands;
        const ql = String(S.q || '').toLowerCase();
        const rows = S.list.filter(function (c) {
          return !ql || (c.deviceName + ' ' + c.mac + ' ' + c.requestedBy + ' ' + c.label + ' ' + c.where).toLowerCase().includes(ql);
        });
        const stMap = { queued: ['pending', 'Chờ gửi'], sent: ['warn', 'Đã gửi'], running: ['warn', 'Đang chạy'], done: ['ok', 'Hoàn tất'], failed: ['down', 'Thất bại'], expired: ['maint', 'Hết hạn'] };

        el.innerHTML =
          '<div class="cmis-page-head"><div><h1>Nhật ký lệnh điều khiển từ xa</h1><p>300 lệnh gần nhất gửi tới các TV Box qua WebSocket &amp; Heartbeat</p></div>' +
          '<button type="button" class="btn btn-sm btn-secondary" id="btnCmdsRefresh">🔄 Làm mới</button></div>' +
          '<div class="panel">' +
            '<div style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;margin-bottom:12px">' +
              '<h3 class="panel-title">Lịch sử thực thi lệnh (' + rows.length + ')</h3>' +
              '<input id="cmisCmdSearchInput" class="input" style="max-width:300px;min-height:36px" value="' + escHtml(S.q) + '" placeholder="🔍 Lọc theo Box, người gửi, tên lệnh...">' +
            '</div>' +
            (rows.length
              ? ('<div style="overflow-x:auto"><table class="cmis-tbl"><thead><tr><th>Thời gian</th><th>Lệnh thực thi</th><th>Thiết bị &amp; Đơn vị</th><th>Người gửi</th><th>Kết quả</th></tr></thead><tbody>' +
                 rows.map(function (c) {
                   const st = stMap[c.status] || ['maint', c.status];
                   return '<tr>' +
                     '<td style="white-space:nowrap">' + cmisFmtDt(c.createdMs) + '</td>' +
                     '<td><b>' + escHtml(c.label) + '</b></td>' +
                     '<td><b class="mono">' + escHtml(c.deviceName) + '</b><div class="panel-sub" style="font-size:0.72rem">' + escHtml(c.where) + '</div></td>' +
                     '<td>' + escHtml(c.requestedBy) + '</td>' +
                     '<td>' + cmisStatusTag(st[0], st[1]) + (c.message ? ('<div class="panel-sub" style="font-size:0.72rem;margin-top:2px">' + escHtml(c.message) + '</div>') : '') + '</td></tr>';
                 }).join('') + '</tbody></table></div>')
              : '<div class="panel-sub" style="padding:28px;text-align:center">Chưa có lệnh nào được ghi nhận.</div>') +
          '</div>';

        if ($('btnCmdsRefresh')) $('btnCmdsRefresh').onclick = function () { renderCmisCommandsTab(true); };
        if ($('cmisCmdSearchInput')) {
          $('cmisCmdSearchInput').oninput = function (e) {
            S.q = e.target.value;
            renderCmisCommandsTab(false);
            const inp = $('cmisCmdSearchInput');
            if (inp) { inp.focus(); inp.setSelectionRange(inp.value.length, inp.value.length); }
          };
        }
      }

      // ----------------------------------------------------------------------
      // PHÂN MỤC 6: ĐƠN VỊ & PHÂN HIỆU 4 CẤP (CÓ BẢN ĐỒ LEAFLET CHỌN TỌA ĐỘ)
      // ----------------------------------------------------------------------
      const CMIS_UNIT_KINDS = [
        { k: 'provinces', title: '1. Tỉnh / Thành phố', one: 'tỉnh/thành phố', parent: null, ph: 'Hà Nội', codePh: 'HN' },
        { k: 'wards', title: '2. Phường / Xã', one: 'phường/xã', parent: 'provinceId', ph: 'Phường Cầu Giấy', codePh: 'CG' },
        { k: 'schools', title: '3. Trường', one: 'trường', parent: 'wardId', ph: 'THCS Nguyễn Trãi', codePh: 'NT' },
        { k: 'branches', title: '4. Phân hiệu', one: 'phân hiệu', parent: 'schoolId', ph: 'Phân hiệu A', codePh: 'HN-NT-A' }
      ];

      function renderCmisUnitsTab() {
        const el = $('main-tab-units');
        const ov = state.overview;
        if (!el || !ov) return;
        const U = ov.cmisUnits || { provinces: [], wards: [], schools: [], branches: [] };
        const sel = state.cmisUnits.sel;
        if (sel[0] && !U.provinces.some(function (x) { return x.id === sel[0]; })) sel[0] = '';
        if (sel[1] && !U.wards.some(function (x) { return x.id === sel[1] && x.provinceId === sel[0]; })) sel[1] = '';
        if (sel[2] && !U.schools.some(function (x) { return x.id === sel[2] && x.wardId === sel[1]; })) sel[2] = '';

        const listOfCol = function (colIdx) {
          if (colIdx === 0) return U.provinces;
          if (colIdx === 1) return U.wards.filter(function (x) { return x.provinceId === sel[0]; });
          if (colIdx === 2) return U.schools.filter(function (x) { return x.wardId === sel[1]; });
          return U.branches.filter(function (x) { return x.schoolId === sel[2]; });
        };

        const colsHtml = CMIS_UNIT_KINDS.map(function (K, i) {
          const enabled = i === 0 || Boolean(sel[i - 1]);
          const list = enabled ? listOfCol(i) : [];
          return '<div class="panel" style="padding:12px">' +
            '<div style="display:flex;justify-content:space-between;align-items:center;padding-bottom:8px;border-bottom:1px solid var(--border);margin-bottom:8px">' +
              '<b style="font-size:0.86rem">' + K.title + ' <span class="panel-sub">(' + (enabled ? list.length : 0) + ')</span></b>' +
              '<button type="button" class="btn btn-sm btn-primary" style="min-height:30px;padding:3px 9px" data-unit-add="' + i + '"' + (enabled ? '' : ' disabled') + '>+ Thêm</button>' +
            '</div>' +
            '<div style="max-height:62vh;overflow-y:auto">' +
              (!enabled
                ? ('<div class="panel-sub" style="padding:20px 8px;text-align:center">Chọn ' + CMIS_UNIT_KINDS[i - 1].one + ' ở cột bên trái trước.</div>')
                : (list.length
                    ? list.map(function (x) {
                        const stKey = (x.stats && x.stats.status) || 'empty';
                        const isSelected = sel[i] === x.id;
                        return '<div class="cmis-tree-row' + (isSelected ? ' is-cur' : '') + '" data-unit-col="' + i + '" data-unit-id="' + escHtml(x.id) + '" style="justify-content:space-between">' +
                          '<div style="display:flex;align-items:center;gap:7px;min-width:0;flex:1">' +
                            '<span class="dot" style="background:' + (CMIS_ST_COLOR[stKey] || '#94A3B8') + ';box-shadow:none"></span>' +
                            '<span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">' + escHtml(x.name) + '</span>' +
                            (i === 3 && x.lat == null ? '<span class="tag tag-warn" style="font-size:0.65rem;padding:1px 5px">Thiếu GPS</span>' : '') +
                          '</div>' +
                          '<div style="display:flex;align-items:center;gap:6px;flex-shrink:0">' +
                            '<span class="panel-sub" style="font-size:0.7rem">' + (i === 3 ? ((x.stats.boxTotal || 0) + ' Box') : ((x.stats.branches || 0) + ' PH')) + '</span>' +
                            '<button type="button" class="dev-mini-btn" data-unit-edit="' + i + ':' + escHtml(x.id) + '" title="Sửa">✎</button>' +
                          '</div></div>';
                      }).join('')
                    : ('<div class="panel-sub" style="padding:20px 8px;text-align:center">Chưa có ' + K.one + ' nào.</div>'))) +
            '</div></div>';
        }).join('');

        el.innerHTML =
          '<div class="cmis-page-head">' +
            '<div><h1>Đơn vị &amp; Phân hiệu 4 cấp</h1><p>Mô hình hành chính chuẩn CMIS: Tỉnh/Thành phố › Phường/Xã › Trường › Phân hiệu (chấm tọa độ GPS trực tiếp trên bản đồ)</p></div>' +
            '<button type="button" class="btn btn-sm btn-accent" id="btnUnitsAutoFromGroups">⚡ Tự tạo nhanh từ Nhóm Trường của TV Box hiện có</button>' +
          '</div>' +
          '<div class="cmis-units-grid">' + colsHtml + '</div>';

        if ($('btnUnitsAutoFromGroups')) {
          $('btnUnitsAutoFromGroups').onclick = async function () {
            const res = await api('POST', '/api/units/auto-import-groups', { autoAssign: true });
            if (res) { toast(res.message); refreshOverview(); }
          };
        }
        el.querySelectorAll('[data-unit-add]').forEach(function (btn) {
          btn.onclick = function () { openCmisUnitEditModal(Number(btn.getAttribute('data-unit-add')), null); };
        });
        el.querySelectorAll('[data-unit-col]').forEach(function (row) {
          row.onclick = function (ev) {
            const editBtn = ev.target.closest('[data-unit-edit]');
            if (editBtn) {
              const parts = editBtn.getAttribute('data-unit-edit').split(':');
              openCmisUnitEditModal(Number(parts[0]), parts[1]);
              return;
            }
            const col = Number(row.getAttribute('data-unit-col'));
            const id = row.getAttribute('data-unit-id');
            if (col === 3) {
              openCmisUnitEditModal(3, id);
              return;
            }
            sel[col] = id;
            for (let j = col + 1; j < 3; j++) sel[j] = '';
            renderCmisUnitsTab();
          };
        });
      }

      function openCmisUnitEditModal(colIdx, itemId) {
        const ov = state.overview;
        if (!ov) return;
        const U = ov.cmisUnits || { provinces: [], wards: [], schools: [], branches: [] };
        const K = CMIS_UNIT_KINDS[colIdx];
        const existing = itemId ? (U[K.k] || []).find(function (x) { return x.id === itemId; }) : null;
        const item = existing || {};
        const isBranch = K.k === 'branches';

        const card = openCmisModal(
          '<h2 class="panel-title" style="margin-bottom:12px">' + (itemId ? ('Sửa ' + K.one) : ('Thêm ' + K.one + ' mới')) + '</h2>' +
          '<form id="cmisUnitModalForm">' +
            '<div class="form-grid-2">' +
              '<div class="field"><label class="label">Tên ' + K.one + '</label><input name="name" class="input" required value="' + escHtml(item.name || '') + '" placeholder="VD: ' + escHtml(K.ph) + '"></div>' +
              '<div class="field"><label class="label">Mã viết tắt</label><input name="code" class="input mono" value="' + escHtml(item.code || '') + '" placeholder="VD: ' + escHtml(K.codePh) + '"></div>' +
            '</div>' +
            ((isBranch || K.k === 'schools')
              ? ('<div class="field"><label class="label">Người phụ trách / Điện thoại liên hệ</label><input name="contact" class="input" value="' + escHtml(item.contact || '') + '" placeholder="VD: Thầy Nam · 09xx xxx xxx"></div>')
              : '') +
            (isBranch
              ? ('<div class="field"><label class="label">Địa chỉ phân hiệu</label><input name="address" class="input" value="' + escHtml(item.address || '') + '" placeholder="Số nhà, đường, phường/xã, tỉnh/thành"></div>' +
                 '<div class="form-grid-2">' +
                   '<div class="field"><label class="label">Vĩ độ (lat)</label><input name="lat" class="input mono" value="' + (item.lat != null ? item.lat : '') + '" placeholder="21.028500"></div>' +
                   '<div class="field"><label class="label">Kinh độ (lng)</label><input name="lng" class="input mono" value="' + (item.lng != null ? item.lng : '') + '" placeholder="105.854200"></div>' +
                 '</div>' +
                 '<div class="panel-sub" style="margin-bottom:6px">📍 Nhấp trực tiếp lên bản đồ bên dưới để lấy tọa độ GPS chính xác:</div>' +
                 '<div id="cmisUnitPickMap" style="height:230px;border-radius:10px;border:1px solid var(--border);margin-bottom:12px"></div>')
              : '') +
            '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-top:14px">' +
              (itemId ? '<button type="button" class="btn btn-sm btn-danger" id="btnUnitModalDelete">🗑 Xóa ' + K.one + '</button>' : '<span></span>') +
              '<div style="display:flex;gap:8px"><button type="button" class="btn btn-outline" id="btnUnitModalClose">Đóng</button><button type="submit" class="btn btn-primary">' + (itemId ? 'Lưu thay đổi' : 'Thêm mới') + '</button></div>' +
            '</div>' +
          '</form>',
          isBranch ? 640 : 480
        );
        if (!card) return;

        let pickLeaflet = null;
        const cleanupModal = function () {
          if (pickLeaflet) { try { pickLeaflet.remove(); } catch (_) {} pickLeaflet = null; }
          closeCmisModal();
        };
        $('btnUnitModalClose').onclick = cleanupModal;

        if (isBranch && window.L && $('cmisUnitPickMap')) {
          const refBr = (U.branches || []).find(function (x) { return x.lat != null && x.lng != null; });
          const lat0 = item.lat != null ? item.lat : (refBr ? refBr.lat : 21.0285);
          const lng0 = item.lng != null ? item.lng : (refBr ? refBr.lng : 105.8542);
          pickLeaflet = window.L.map($('cmisUnitPickMap')).setView([lat0, lng0], item.lat != null ? 15 : 11);
          window.L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© OpenStreetMap' }).addTo(pickLeaflet);
          let marker = item.lat != null ? window.L.circleMarker([item.lat, item.lng], { radius: 8, color: '#DC2626', fillOpacity: 0.9 }).addTo(pickLeaflet) : null;
          pickLeaflet.on('click', function (ev) {
            const fm = $('cmisUnitModalForm');
            if (!fm) return;
            fm.lat.value = ev.latlng.lat.toFixed(6);
            fm.lng.value = ev.latlng.lng.toFixed(6);
            if (marker) marker.setLatLng(ev.latlng);
            else marker = window.L.circleMarker(ev.latlng, { radius: 8, color: '#DC2626', fillOpacity: 0.9 }).addTo(pickLeaflet);
          });
          setTimeout(function () { if (pickLeaflet) pickLeaflet.invalidateSize(); }, 80);
        }

        if ($('btnUnitModalDelete')) {
          $('btnUnitModalDelete').onclick = async function () {
            if (!window.confirm('Xác nhận xóa "' + (item.name || '') + '"? (Chỉ xóa được khi không còn đơn vị cấp dưới hoặc Box đang gán)')) return;
            const res = await api('DELETE', '/api/units/' + K.k + '/' + encodeURIComponent(itemId));
            if (res) {
              toast('Đã xóa đơn vị.');
              if (state.cmisUnits.sel[colIdx] === itemId) state.cmisUnits.sel[colIdx] = '';
              cleanupModal();
              await refreshOverview();
              renderCmisUnitsTab();
            }
          };
        }

        $('cmisUnitModalForm').onsubmit = async function (ev) {
          ev.preventDefault();
          const fm = ev.target;
          const payload = { name: fm.name.value.trim(), code: fm.code.value.trim() };
          if (fm.contact) payload.contact = fm.contact.value.trim();
          if (isBranch) {
            payload.address = fm.address.value.trim();
            payload.lat = fm.lat.value.trim();
            payload.lng = fm.lng.value.trim();
          }
          if (!itemId && K.parent) {
            payload[K.parent] = state.cmisUnits.sel[colIdx - 1];
          }
          const res = itemId
            ? await api('PUT', '/api/units/' + K.k + '/' + encodeURIComponent(itemId), payload)
            : await api('POST', '/api/units/' + K.k, payload);
          if (res) {
            toast(itemId ? 'Đã cập nhật thông tin đơn vị.' : ('Đã thêm ' + payload.name + '!'));
            if (!itemId && res.item && colIdx < 3) {
              state.cmisUnits.sel[colIdx] = res.item.id;
            }
            cleanupModal();
            await refreshOverview();
            renderCmisUnitsTab();
          }
        };
      }

      // ----------------------------------------------------------------------
      // PHÂN MỤC 7: NGƯỜI DÙNG, PHÂN QUYỀN RBAC THEO TỈNH & NHẬT KÝ AUDIT
      // ----------------------------------------------------------------------
      async function renderCmisUsersTab(fetchFresh) {
        const el = $('main-tab-users');
        const ov = state.overview;
        if (!el || !ov) return;
        if (fetchFresh || !state.cmisUsers.users.length) {
          const [uRes, aRes] = await Promise.all([api('GET', '/api/users'), api('GET', '/api/audit')]);
          if (uRes && Array.isArray(uRes.users)) state.cmisUsers.users = uRes.users;
          if (aRes && Array.isArray(aRes.audit)) state.cmisUsers.audit = aRes.audit;
        }
        const U = ov.cmisUnits || { provinces: [] };
        const users = state.cmisUsers.users;
        const audit = state.cmisUsers.audit;
        const curMe = state.currentUser || ov.currentUser || {};

        const provNames = function (ids) {
          if (!Array.isArray(ids) || !ids.length) return 'Toàn quốc';
          return ids.map(function (id) {
            const p = U.provinces.find(function (x) { return x.id === id; });
            return p ? p.name : id;
          }).join(', ');
        };

        el.innerHTML =
          '<div class="cmis-page-head"><div><h1>Người dùng &amp; Phân quyền Tỉnh/Thành (RBAC)</h1><p>Phân cấp tài khoản Quản trị viên, Kỹ thuật vận hành và Chỉ xem — hỗ trợ giới hạn phạm vi quản lý theo từng Tỉnh/Thành phố</p></div>' +
          '<button type="button" class="btn btn-sm btn-primary" id="btnAddCmisUser">+ Thêm tài khoản mới</button></div>' +
          '<div class="panel" style="margin-bottom:16px">' +
            '<div style="overflow-x:auto"><table class="cmis-tbl"><thead><tr><th>Họ tên &amp; Tài khoản</th><th>Vai trò</th><th>Phạm vi Tỉnh/Thành</th><th>Đăng nhập cuối</th><th>Trạng thái</th><th style="text-align:right">Thao tác</th></tr></thead><tbody>' +
            users.map(function (u) {
              return '<tr>' +
                '<td><b>' + escHtml(u.name) + '</b><div class="mono panel-sub" style="font-size:0.74rem">' + escHtml(u.username) + '</div></td>' +
                '<td><b>' + escHtml(CMIS_ROLE_LABEL[u.role] || u.role) + '</b></td>' +
                '<td>' + escHtml(provNames(u.provinceIds)) + '</td>' +
                '<td style="white-space:nowrap">' + (u.lastLoginMs ? cmisAgo(u.lastLoginMs) : 'Chưa đăng nhập') + '</td>' +
                '<td>' + (u.active ? (u.mustChangePassword ? cmisStatusTag('warn', 'Chờ đổi MK') : cmisStatusTag('ok', 'Hoạt động')) : cmisStatusTag('maint', 'Đã khóa')) + '</td>' +
                '<td style="text-align:right;white-space:nowrap">' +
                  '<button type="button" class="btn btn-sm btn-secondary" data-usr-edit="' + escHtml(u.id) + '">Sửa</button>' +
                  (u.id !== curMe.id ? (' <button type="button" class="btn btn-sm btn-danger" data-usr-del="' + escHtml(u.id) + '">Xóa</button>') : '') +
                '</td></tr>';
            }).join('') +
            '</tbody></table></div>' +
          '</div>' +
          '<div class="panel">' +
            '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px"><h3 class="panel-title">📋 Nhật ký thao tác quản trị (Audit Log)</h3><span class="panel-sub">300 thao tác gần nhất</span></div>' +
            '<div style="max-height:400px;overflow-y:auto">' +
              (audit.length
                ? ('<table class="cmis-tbl"><thead><tr><th>Thời gian</th><th>Tài khoản</th><th>Hành động</th><th>Đối tượng / Chi tiết</th></tr></thead><tbody>' +
                   audit.map(function (a) {
                     return '<tr><td style="white-space:nowrap">' + cmisFmtDt(a.t) + '</td><td class="mono">' + escHtml(a.user) + '</td><td><b>' + escHtml(a.action) + '</b></td><td>' + escHtml(a.target) + (a.detail ? (' · ' + escHtml(a.detail)) : '') + '</td></tr>';
                   }).join('') + '</tbody></table>')
                : '<div class="panel-sub" style="padding:20px;text-align:center">Chưa có nhật ký thao tác.</div>') +
            '</div>' +
          '</div>';

        if ($('btnAddCmisUser')) $('btnAddCmisUser').onclick = function () { openCmisUserModal(null); };
        el.querySelectorAll('[data-usr-edit]').forEach(function (btn) {
          btn.onclick = function () {
            const target = users.find(function (x) { return x.id === btn.getAttribute('data-usr-edit'); });
            if (target) openCmisUserModal(target);
          };
        });
        el.querySelectorAll('[data-usr-del]').forEach(function (btn) {
          btn.onclick = async function () {
            const target = users.find(function (x) { return x.id === btn.getAttribute('data-usr-del'); });
            if (!target) return;
            if (!window.confirm('Xóa tài khoản "' + target.username + '"? Người dùng này sẽ bị đăng xuất ngay lập tức.')) return;
            const res = await api('DELETE', '/api/users/' + encodeURIComponent(target.id));
            if (res) { toast('Đã xóa tài khoản ' + target.username); renderCmisUsersTab(true); }
          };
        });
      }

      function openCmisUserModal(u) {
        const isNew = !u;
        const userObj = u || { role: 'operator', provinceIds: [], active: true };
        const provinces = (state.overview && state.overview.cmisUnits && state.overview.cmisUnits.provinces) || [];
        const roleDescs = [
          ['admin', 'Quản trị viên (Admin)', 'Toàn quyền: đơn vị 4 cấp, tài khoản, tên miền cmis.io.vn, điều khiển & cài đặt máy chủ'],
          ['operator', 'Kỹ thuật vận hành (Operator)', 'Gán Box vào phân hiệu, điều khiển TV Box từ xa, xem màn hình & xác nhận cảnh báo'],
          ['viewer', 'Chỉ xem (Viewer)', 'Chỉ theo dõi Tổng quan, Sơ đồ kết nối, Tường màn hình & Cảnh báo (không được điều khiển)']
        ];

        openCmisModal(
          '<h2 class="panel-title" style="margin-bottom:12px">' + (isNew ? 'Tạo tài khoản người dùng mới' : ('Sửa tài khoản: ' + escHtml(userObj.username))) + '</h2>' +
          '<form id="cmisUserModalForm">' +
            '<div class="form-grid-2">' +
              '<div class="field"><label class="label">Họ và tên hiển thị</label><input name="name" class="input" required value="' + escHtml(userObj.name || '') + '" placeholder="VD: Kỹ thuật Hà Nội"></div>' +
              '<div class="field"><label class="label">Tên đăng nhập</label><input name="username" class="input mono" value="' + escHtml(userObj.username || '') + '"' + (isNew ? ' required placeholder="vd: kythuat.hn"' : ' disabled') + '></div>' +
            '</div>' +
            '<div class="field"><label class="label">Phân quyền vai trò</label>' +
              roleDescs.map(function (r) {
                return '<label style="display:flex;gap:9px;align-items:flex-start;padding:8px 10px;border:1px solid var(--border);border-radius:9px;margin-bottom:6px;cursor:pointer;background:var(--surface-2)">' +
                  '<input type="radio" name="role" value="' + r[0] + '"' + (userObj.role === r[0] ? ' checked' : '') + ' style="margin-top:3px">' +
                  '<div><b style="font-size:0.83rem">' + r[1] + '</b><div class="panel-sub" style="font-size:0.73rem">' + r[2] + '</div></div></label>';
              }).join('') +
            '</div>' +
            '<div class="field"><label class="label">Giới hạn phạm vi Tỉnh/Thành (bỏ trống = Toàn quốc)</label>' +
              '<div class="chip-strip">' +
                (provinces.length
                  ? provinces.map(function (p) {
                      const chk = Array.isArray(userObj.provinceIds) && userObj.provinceIds.includes(p.id);
                      return '<label class="filter-chip" style="cursor:pointer"><input type="checkbox" name="prov" value="' + escHtml(p.id) + '"' + (chk ? ' checked' : '') + '> ' + escHtml(p.name) + '</label>';
                    }).join('')
                  : '<span class="panel-sub">Chưa khai báo Tỉnh/Thành (mặc định xem Toàn quốc).</span>') +
              '</div>' +
            '</div>' +
            '<div class="form-grid-2">' +
              '<div class="field"><label class="label">' + (isNew ? 'Mật khẩu khởi tạo (>= 6 ký tự)' : 'Cấp lại mật khẩu (bỏ trống nếu giữ nguyên)') + '</label>' +
              '<input name="password" type="text" class="input mono"' + (isNew ? ' required minlength="6"' : '') + ' placeholder="Nhập mật khẩu..."></div>' +
              (isNew
                ? '<div class="field"><label class="label">Đổi MK lần đầu</label><label style="display:flex;align-items:center;gap:8px;min-height:40px;font-size:0.82rem;cursor:pointer"><input type="checkbox" name="mustChange"> Yêu cầu đổi MK khi đăng nhập</label></div>'
                : ('<div class="field"><label class="label">Trạng thái tài khoản</label><label style="display:flex;align-items:center;gap:8px;min-height:40px;font-size:0.82rem;cursor:pointer"><input type="checkbox" name="active"' + (userObj.active !== false ? ' checked' : '') + '> Cho phép đăng nhập</label></div>')) +
            '</div>' +
            '<div style="display:flex;justify-content:flex-end;gap:8px;margin-top:12px">' +
              '<button type="button" class="btn btn-outline" id="btnCloseUserModal">Hủy</button>' +
              '<button type="submit" class="btn btn-primary">' + (isNew ? 'Tạo tài khoản' : 'Lưu cập nhật') + '</button>' +
            '</div>' +
          '</form>',
          580
        );
        if ($('btnCloseUserModal')) $('btnCloseUserModal').onclick = closeCmisModal;
        $('cmisUserModalForm').onsubmit = async function (ev) {
          ev.preventDefault();
          const fm = ev.target;
          const roleEl = fm.querySelector('[name="role"]:checked');
          const provIds = Array.from(fm.querySelectorAll('[name="prov"]:checked')).map(function (x) { return x.value; });
          const payload = {
            name: fm.name.value.trim(),
            role: roleEl ? roleEl.value : 'viewer',
            provinceIds: provIds
          };
          if (fm.password.value.trim()) payload.password = fm.password.value.trim();
          if (isNew) {
            payload.username = fm.username.value.trim();
            payload.mustChangePassword = fm.mustChange ? fm.mustChange.checked : false;
            const res = await api('POST', '/api/users', payload);
            if (res) { toast('Đã tạo tài khoản ' + payload.username + '!'); closeCmisModal(); renderCmisUsersTab(true); }
          } else {
            payload.active = fm.active ? fm.active.checked : true;
            payload.mustChangePassword = false;
            const res = await api('PUT', '/api/users/' + encodeURIComponent(userObj.id), payload);
            if (res) { toast('Đã lưu phân quyền cho ' + userObj.username + '!'); closeCmisModal(); renderCmisUsersTab(true); }
          }
        };
      }

      // ----------------------------------------------------------------------
      // KHỐI TÊN MIỀN cmis.io.vn, SETUP VPS UBUNTU NGINX/CERTBOT & MÃ KẾT NỐI BOX
      // ----------------------------------------------------------------------
      function renderCmisSettingsTopPanel(ov) {
        const mount = $('cmisSettingsTopMount');
        if (!mount || !ov || !canUserMinRole('admin')) return;
        if (document.activeElement && mount.contains(document.activeElement) && document.activeElement.tagName === 'INPUT') return;

        const dom = ov.primaryDomain || 'cmis.io.vn';
        const keys = Array.isArray(ov.agentKeys) ? ov.agentKeys : [];
        const hbSec = Number(ov.heartbeatSeconds) || 30;
        const vpsCmd = 'sudo bash deploy/install-vps-cmis.sh ' + dom;
        const srvUrl = ov.effectivePublicUrl || ('https://' + dom);

        const sig = JSON.stringify([dom, hbSec, srvUrl, ov.hasDemoDevices, keys, state.cmisRevealedKeys]);
        if (!sigChanged('cmisSettingsTop', sig)) return;

        mount.innerHTML =
          '<div class="panel">' +
            '<div style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;margin-bottom:12px">' +
              '<div><h2 class="panel-title">🌐 Tên Miền Chính Thức ' + escHtml(dom) + ' &amp; Mã Kết Nối Box (Chuẩn Triển Khai CMIS)</h2>' +
              '<p class="panel-sub">Hỗ trợ song song cả 2 cách vận hành: <b>VPS Ubuntu (Nginx + Certbot SSL + systemd)</b> và <b>Máy tính cắm dây LAN (Cloudflare Tunnel + cmis.local)</b></p></div>' +
              '<div style="display:flex;gap:8px;flex-wrap:wrap">' +
                '<button type="button" class="btn btn-sm btn-accent" id="btnSetSeedDemo">✨ Tạo dữ liệu mẫu 6 tỉnh</button>' +
                (ov.hasDemoDevices ? '<button type="button" class="btn btn-sm btn-danger" id="btnSetClearDemo">🧹 Xóa dữ liệu mẫu</button>' : '') +
              '</div>' +
            '</div>' +

            '<div class="cmis-grid-2">' +
              '<div class="panel" style="background:var(--surface-2)">' +
                '<h3 class="panel-title" style="font-size:0.9rem">Cách 1: Chuẩn VPS Ubuntu + Nginx + HTTPS (' + escHtml(dom) + ')</h3>' +
                '<p class="panel-sub" style="margin:4px 0 10px">Trỏ bản ghi DNS <code>A</code> của <b>' + escHtml(dom) + '</b> và <b>www.' + escHtml(dom) + '</b> về IP VPS Ubuntu 22.04/24.04, sau đó chạy đúng 1 lệnh tự động cài Node.js + systemd (<code>cmis.service</code>) + Nginx WebSocket + SSL Let&#39;s Encrypt:</p>' +
                '<div class="cmis-code-box"><span>' + escHtml(vpsCmd) + '</span><button type="button" class="dev-mini-btn" data-cmis-copy="' + escHtml(vpsCmd) + '">📋 Chép lệnh</button></div>' +
                '<div class="panel-sub" style="margin-top:8px;font-size:0.74rem">• Đã tích hợp sẵn cấu hình nâng cấp WebSocket <code>/ws/device</code>, <code>/ws/admin</code> &amp; <code>/remote-console/</code> trong <code>deploy/nginx-cmis.conf</code>.</div>' +
              '</div>' +

              '<div class="panel" style="background:var(--surface-2)">' +
                '<h3 class="panel-title" style="font-size:0.9rem">Cách 2: Máy Tính Cắm Dây LAN + Chu Kỳ Báo Trạng Thái</h3>' +
                '<p class="panel-sub" style="margin:4px 0 10px">Nếu chạy trên máy tính tại văn phòng/trường: trỏ Cloudflare Named Tunnel của tên miền <b>https://' + escHtml(dom) + '</b> vào cổng <code>localhost:' + ov.port + '</code> bên dưới (0 cần thuê VPS, 0 cần mở port modem).</p>' +
                '<form id="cmisHbForm" style="display:flex;gap:8px;align-items:flex-end;flex-wrap:wrap">' +
                  '<div class="field" style="margin:0;flex:1;min-width:150px"><label class="label">Tên miền chính</label><input name="primaryDomain" class="input mono" value="' + escHtml(dom) + '"></div>' +
                  '<div class="field" style="margin:0;width:130px"><label class="label">Chu kỳ Heartbeat (s)</label><input name="hb" type="number" min="5" max="600" class="input mono" value="' + hbSec + '"></div>' +
                  '<button type="submit" class="btn btn-sm btn-primary" style="min-height:40px">Lưu</button>' +
                '</form>' +
              '</div>' +
            '</div>' +

            '<div style="border-top:1px solid var(--border);padding-top:12px">' +
              '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:8px">' +
                '<div><b style="font-size:0.88rem">🔑 Mã kết nối Box (Agent Keys — dùng cho cả CMIS Heartbeat &amp; TV Box tỉnh xa)</b>' +
                '<span class="panel-sub" style="margin-left:8px">Địa chỉ Server nhập trên Box: <code class="mono">' + escHtml(srvUrl) + '</code></span></div>' +
                '<button type="button" class="btn btn-sm btn-secondary" id="btnAddCmisAgentKey">+ Tạo mã kết nối mới</button>' +
              '</div>' +
              '<div style="overflow-x:auto"><table class="cmis-tbl"><thead><tr><th>Tên đội lắp đặt / Tỉnh</th><th>Mã kết nối (Bearer / Enrollment)</th><th>Ngày tạo</th><th style="text-align:right">Thao tác</th></tr></thead><tbody>' +
                keys.map(function (k) {
                  const shown = Boolean(state.cmisRevealedKeys[k.id]);
                  return '<tr>' +
                    '<td><b>' + escHtml(k.label) + '</b></td>' +
                    '<td class="mono">' + escHtml(shown ? k.key : (String(k.key || '').slice(0, 10) + '••••••••••••')) + '</td>' +
                    '<td>' + cmisFmtDt(k.createdMs) + '</td>' +
                    '<td style="text-align:right;white-space:nowrap">' +
                      '<button type="button" class="dev-mini-btn" data-ak-toggle="' + escHtml(k.id) + '">' + (shown ? 'Ẩn' : '👁 Hiện') + '</button> ' +
                      '<button type="button" class="dev-mini-btn" data-cmis-copy="' + escHtml(k.key) + '">📋 Chép mã</button> ' +
                      (keys.length > 1 ? ('<button type="button" class="dev-mini-btn" style="color:var(--err-text)" data-ak-del="' + escHtml(k.id) + '">Thu hồi</button>') : '') +
                    '</td></tr>';
                }).join('') +
              '</tbody></table></div>' +
            '</div>' +
          '</div>';

        mount.querySelectorAll('[data-cmis-copy]').forEach(function (btn) {
          btn.onclick = function () {
            const val = btn.getAttribute('data-cmis-copy') || '';
            if (navigator.clipboard && navigator.clipboard.writeText) {
              navigator.clipboard.writeText(val).then(function () { toast('Đã sao chép: ' + val); }).catch(function () { window.prompt('Sao chép:', val); });
            } else {
              window.prompt('Sao chép:', val);
            }
          };
        });
        mount.querySelectorAll('[data-ak-toggle]').forEach(function (btn) {
          btn.onclick = function () {
            const id = btn.getAttribute('data-ak-toggle');
            state.cmisRevealedKeys[id] = !state.cmisRevealedKeys[id];
            renderCmisSettingsTopPanel(state.overview);
          };
        });
        mount.querySelectorAll('[data-ak-del]').forEach(function (btn) {
          btn.onclick = async function () {
            const id = btn.getAttribute('data-ak-del');
            if (!window.confirm('Thu hồi mã kết nối này? Các Box đang dùng mã này sẽ cần nhập mã mới.')) return;
            const res = await api('DELETE', '/api/settings/agent-keys/' + encodeURIComponent(id));
            if (res) { toast('Đã thu hồi mã kết nối.'); refreshOverview(); }
          };
        });
        if ($('btnAddCmisAgentKey')) {
          $('btnAddCmisAgentKey').onclick = async function () {
            const lbl = window.prompt('Nhập tên gợi nhớ cho mã kết nối mới (VD: Đội lắp đặt Hà Nội):', 'Đội lắp đặt tỉnh');
            if (lbl === null) return;
            const res = await api('POST', '/api/settings/agent-keys', { label: lbl.trim() || 'Mã kết nối CMIS' });
            if (res && res.key) {
              state.cmisRevealedKeys[res.key.id] = true;
              toast('Đã tạo mã kết nối mới: ' + res.key.label);
              refreshOverview();
            }
          };
        }
        if ($('cmisHbForm')) {
          $('cmisHbForm').onsubmit = async function (ev) {
            ev.preventDefault();
            const fm = ev.target;
            const res = await api('PUT', '/api/settings', {
              primaryDomain: fm.primaryDomain.value.trim(),
              heartbeatSeconds: Number(fm.hb.value) || 30
            });
            if (res) { toast('Đã lưu cấu hình tên miền & chu kỳ báo trạng thái.'); refreshOverview(); }
          };
        }
        if ($('btnSetSeedDemo')) {
          $('btnSetSeedDemo').onclick = async function () {
            const res = await api('POST', '/api/settings/seed-demo', {});
            if (res) { toast(res.message); refreshOverview(); }
          };
        }
        if ($('btnSetClearDemo')) {
          $('btnSetClearDemo').onclick = async function () {
            if (!window.confirm('Xóa toàn bộ dữ liệu mẫu Demo?')) return;
            const res = await api('POST', '/api/settings/clear-demo', {});
            if (res) { toast(res.message); refreshOverview(); }
          };
        }
      }

      function setupCmisGlobalSearch() {
        const inp = $('cmisGlobalSearch');
        const box = $('cmisGlobalResults');
        if (!inp || !box) return;
        inp.addEventListener('click', function (ev) { ev.stopPropagation(); });
        box.addEventListener('click', function (ev) { ev.stopPropagation(); });
        document.addEventListener('click', function () { box.hidden = true; });

        inp.addEventListener('keydown', function (ev) {
          if (ev.key === 'Enter') {
            const raw = inp.value.trim();
            if (raw.length > 0) {
              ev.preventDefault();
              box.hidden = true;
              inp.value = '';
              openDiagSearchWithQuery(raw);
            }
          }
        });

        inp.addEventListener('input', function () {
          const rawTrim = inp.value.trim();
          const q = rawTrim.toLowerCase();
          if (q.length < 1 || !state.overview) { box.hidden = true; return; }
          const ov = state.overview;
          const U = ov.cmisUnits || { provinces: [], wards: [], schools: [], branches: [] };
          const diagItems = (ov.cmisDiagnostics && Array.isArray(ov.cmisDiagnostics.items))
            ? ov.cmisDiagnostics.items
            : (Array.isArray(state.cmisAlerts.list) ? state.cmisAlerts.list : []);

          const errMatches = [];
          const devMatches = [];
          const unitMatches = [];

          diagItems.forEach(function (it) {
            if (errMatches.length >= 5) return;
            const hay = (it.code + ' ' + it.title + ' ' + it.detail + ' ' + it.deviceName + ' ' + it.where + ' ' + it.lanIp + ' ' + it.mac + ' ' + it.sourceLabel).toLowerCase();
            if (hay.includes(q) || q === 'lỗi' || q === 'loi' || q === 'error' || q === 'err') {
              errMatches.push({
                kind: it.deviceCategory === 'SERVER' ? 'server' : 'scanner',
                badge: it.code,
                level: it.level,
                title: it.title,
                sub: (it.sourceLabel || 'Sự cố') + ' · ' + (it.where || 'Máy chủ CMIS'),
                onPick: function () { openDiagSearchWithQuery(it.code); }
              });
            }
          });

          (ov.devices || []).forEach(function (d) {
            if (devMatches.length >= 6) return;
            const hay = (d.name + ' ' + d.deviceName + ' ' + d.mac + ' ' + d.lanIp + ' ' + d.pairingCode + ' ' + d.schoolGroup + ' ' + d.schoolName + ' ' + d.branchName).toLowerCase();
            if (hay.includes(q)) {
              devMatches.push({
                kind: 'box',
                title: (d.name || d.deviceName) + ' (' + (isPaluzzBox(d) ? 'Paluzz' : 'CardReader') + ')',
                sub: (d.online ? '● Online' : '○ Offline') + ' · ' + (d.lanIp || d.mac) + ' · ' + (d.branchId ? (d.schoolName + ' › ' + d.branchName) : d.schoolGroup),
                onPick: function () { jumpToFleetDevice(d.deviceId); }
              });
            }
          });

          (U.branches || []).forEach(function (b) {
            if (unitMatches.length >= 4) return;
            const sc = U.schools.find(function (s) { return s.id === b.schoolId; });
            const title = (sc ? (sc.name + ' › ') : '') + b.name;
            if ((title + ' ' + (b.address || '')).toLowerCase().includes(q)) {
              unitMatches.push({
                kind: 'branch',
                title: title,
                sub: b.address || 'Phân hiệu',
                onPick: function () {
                  state.cmisMap.b = b.id;
                  switchMainTab('map');
                }
              });
            }
          });
          (U.schools || []).forEach(function (s) {
            if (unitMatches.length >= 6) return;
            if (s.name.toLowerCase().includes(q)) {
              unitMatches.push({
                kind: 'school',
                title: s.name,
                sub: 'Trường học',
                onPick: function () {
                  state.cmisMap.b = '';
                  state.cmisMap.s = s.id;
                  switchMainTab('map');
                }
              });
            }
          });

          box.innerHTML = '';
          const appendGroup = function (secTitle, arr) {
            if (!arr.length) return;
            const hd = document.createElement('div');
            hd.className = 'cmis-gres-sec';
            hd.textContent = secTitle;
            box.appendChild(hd);
            arr.forEach(function (it) {
              const btn = document.createElement('button');
              btn.type = 'button';
              btn.className = 'cmis-gres-item';
              const badgeHtml = it.badge ? ('<span class="mono tag ' + (it.level === 'critical' ? 'tag-err' : 'tag-warn') + '" style="font-size:0.66rem;padding:1px 6px;margin-right:4px">' + escHtml(it.badge) + '</span>') : '';
              btn.innerHTML = cmisDevIcon(it.kind, 25) + '<div style="min-width:0;flex:1"><b style="display:block;font-size:0.81rem">' + badgeHtml + escHtml(it.title) + '</b><span class="panel-sub" style="font-size:0.72rem">' + escHtml(it.sub) + '</span></div>';
              btn.onclick = function () {
                box.hidden = true;
                inp.value = '';
                it.onPick();
              };
              box.appendChild(btn);
            });
          };

          appendGroup('Sự cố & Lỗi chẩn đoán (' + errMatches.length + ')', errMatches);
          appendGroup('Thiết bị TV Box (' + devMatches.length + ')', devMatches);
          appendGroup('Đơn vị & Phân hiệu (' + unitMatches.length + ')', unitMatches);

          const jumpDiagBtn = document.createElement('button');
          jumpDiagBtn.type = 'button';
          jumpDiagBtn.className = 'cmis-gres-item';
          jumpDiagBtn.style.borderTop = '1px solid var(--border)';
          jumpDiagBtn.style.marginTop = '4px';
          jumpDiagBtn.innerHTML = '<span style="color:var(--primary);display:inline-flex">' + CMIS_UI_SVG.all_err + '</span><div style="min-width:0"><b style="font-size:0.8rem;color:var(--primary)">Tra cứu chuyên sâu "' + escHtml(rawTrim) + '" trong Trung tâm Chẩn đoán lỗi →</b><span class="panel-sub" style="font-size:0.7rem;display:block">Nhấn Enter để lọc toàn bộ log lỗi Server, máy quét &amp; TV Box</span></div>';
          jumpDiagBtn.onclick = function () {
            box.hidden = true;
            inp.value = '';
            openDiagSearchWithQuery(rawTrim);
          };
          box.appendChild(jumpDiagBtn);

          box.hidden = false;
        });
      }

      function toggleMobileSidebar(forceOpen) {
        const side = $('cmisSidebar');
        const bd = $('cmisSideBackdrop');
        if (!side || !bd) return;
        const open = forceOpen !== undefined ? Boolean(forceOpen) : !side.classList.contains('is-open');
        side.classList.toggle('is-open', open);
        bd.hidden = !open;
      }

      function switchMainTab(tab) {
        if ((tab === 'units' || tab === 'users' || tab === 'remote') && !canUserMinRole('admin')) {
          toast('Chỉ Quản trị viên (Admin) được mở mục này.', true);
          return;
        }
        if ((tab === 'assign' || tab === 'batch') && !canUserMinRole('operator')) {
          toast('Tài khoản Chỉ xem (Viewer) không có quyền thao tác mục này.', true);
          return;
        }
        state.mainTab = tab;
        toggleMobileSidebar(false);
        document.querySelectorAll('[data-main-tab]').forEach(function (b) {
          b.classList.toggle('is-active', b.getAttribute('data-main-tab') === tab);
        });
        const allTabs = ['overview', 'map', 'wall', 'alerts', 'fleet', 'batch', 'assign', 'commands', 'units', 'users', 'remote'];
        allTabs.forEach(function (tName) {
          const sec = $('main-tab-' + tName);
          if (sec) sec.hidden = tName !== tab;
        });
        if ($('fleetHardwareKpiBar')) {
          $('fleetHardwareKpiBar').hidden = !(tab === 'fleet' || tab === 'wall' || tab === 'batch');
        }

        if (tab === 'overview') {
          state.renderSigs['cmisOverviewTab'] = '';
          renderCmisOverviewTab();
        } else if (tab === 'map') {
          renderCmisMapTab();
          setTimeout(function () { if (state.cmisMap.leaflet) state.cmisMap.leaflet.invalidateSize(); }, 90);
        } else if (tab === 'alerts') {
          renderCmisAlertsTab(true);
        } else if (tab === 'assign') {
          renderCmisAssignTab();
        } else if (tab === 'commands') {
          renderCmisCommandsTab(true);
        } else if (tab === 'units') {
          renderCmisUnitsTab();
        } else if (tab === 'users') {
          renderCmisUsersTab(true);
        } else if (tab === 'remote') {
          state.renderSigs['cmisSettingsTop'] = '';
          if (state.overview) renderCmisSettingsTopPanel(state.overview);
        } else if (tab === 'fleet') {
          if (state.selectedDeviceId && state.ws && state.ws.readyState === 1) {
            try { state.ws.send(JSON.stringify({ type: 'watch_device', deviceId: state.selectedDeviceId })); } catch (_) {}
          }
          fetchLiveScreenshot();
        } else if (tab === 'wall') {
          state.renderSigs['tvWallGrid'] = '';
          if (state.overview) {
            const gStats = collectGroupStats(state.overview.devices || []);
            renderTvWallTab(state.overview.devices || [], gStats.groups.map(function (g) { return g.name; }));
          }
          refreshWallScreenshotsTick(true);
        }
      }

      function bindUiEvents() {
        if ($('btnToggleLoginPass')) {
          $('btnToggleLoginPass').addEventListener('click', function () {
            const inp = $('loginPass');
            if (!inp) return;
            inp.type = inp.type === 'password' ? 'text' : 'password';
          });
        }
        if ($('btnToggleSidebar')) {
          $('btnToggleSidebar').addEventListener('click', function () { toggleMobileSidebar(); });
        }
        if ($('cmisSideBackdrop')) {
          $('cmisSideBackdrop').addEventListener('click', function () { toggleMobileSidebar(false); });
        }
        if ($('btnTopAlerts')) {
          $('btnTopAlerts').addEventListener('click', function () { switchMainTab('alerts'); });
        }
        setupCmisGlobalSearch();

        $('loginForm').addEventListener('submit', async function (ev) {
          ev.preventDefault();
          $('loginErr').hidden = true;
          const resp = await fetch('/api/auth/login', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              username: $('loginUser').value.trim(),
              password: $('loginPass').value,
              remember: $('loginRemember') ? $('loginRemember').checked : true
            })
          });
          const data = await resp.json().catch(function () { return {}; });
          if (!resp.ok || !data.ok) {
            $('loginErr').textContent = data.message || 'Đăng nhập thất bại.';
            $('loginErr').hidden = false;
            return;
          }
          state.token = data.token || '';
          state.currentUser = data.user || null;
          localStorage.setItem('cr_central_token', state.token);
          $('loginPass').value = '';
          applyRbacUiVisibility();
          showAppView();
        });

        $('btnLogoutAdmin').addEventListener('click', async function () {
          await api('POST', '/api/auth/logout', {});
          state.token = '';
          state.currentUser = null;
          localStorage.removeItem('cr_central_token');
          showLoginView();
        });

        function syncThemeButtonLabel() {
          const cur = document.documentElement.getAttribute('data-theme') || 'light';
          $('btnTheme').textContent = cur === 'light' ? 'Giao diện tối' : 'Giao diện sáng';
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
          if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 'k') {
            if (!$('appView').hidden && $('cmisGlobalSearch')) {
              ev.preventDefault();
              $('cmisGlobalSearch').focus();
              return;
            }
          }
          if (ev.key === 'Escape') {
            if ($('cmisDynamicModal') && !$('cmisDynamicModal').hidden) closeCmisModal();
            if ($('classifyModal') && !$('classifyModal').hidden) $('classifyModal').hidden = true;
            if ($('pairModal') && !$('pairModal').hidden) $('pairModal').hidden = true;
            if ($('cmisGlobalResults')) $('cmisGlobalResults').hidden = true;
          } else if (ev.key === '/' && !['INPUT', 'TEXTAREA', 'SELECT'].includes((document.activeElement && document.activeElement.tagName) || '')) {
            if (!$('appView').hidden) {
              ev.preventDefault();
              if (state.mainTab === 'alerts' && $('diagSearchInput')) $('diagSearchInput').focus();
              else if (state.mainTab === 'fleet' && $('searchBoxInput')) $('searchBoxInput').focus();
              else if ($('cmisGlobalSearch')) $('cmisGlobalSearch').focus();
            }
          }
        });

        document.querySelectorAll('[data-main-tab]').forEach(function (btn) {
          btn.addEventListener('click', function () {
            switchMainTab(this.getAttribute('data-main-tab'));
          });
        });

        $('btnJumpSecurity').addEventListener('click', function () {
          if (canUserMinRole('admin')) {
            switchMainTab('remote');
            if ($('cpOld')) $('cpOld').focus();
          } else {
            openCmisModal(
              '<h2 class="panel-title" style="margin-bottom:10px">Đổi mật khẩu tài khoản</h2>' +
              '<form id="cmisQuickPwForm">' +
                '<div class="field"><label class="label">Mật khẩu hiện tại</label><input name="cur" type="password" class="input" required></div>' +
                '<div class="field"><label class="label">Mật khẩu mới (>= 6 ký tự)</label><input name="nxt" type="password" minlength="6" class="input" required></div>' +
                '<div style="display:flex;justify-content:flex-end;gap:8px;margin-top:12px"><button type="button" class="btn btn-outline" id="btnCloseQuickPw">Hủy</button><button type="submit" class="btn btn-primary">Lưu mật khẩu</button></div>' +
              '</form>',
              420
            );
            if ($('btnCloseQuickPw')) $('btnCloseQuickPw').onclick = closeCmisModal;
            $('cmisQuickPwForm').onsubmit = async function (e) {
              e.preventDefault();
              const res = await api('POST', '/api/auth/password', { current: e.target.cur.value, next: e.target.nxt.value });
              if (res) { toast('Đã đổi mật khẩu thành công!'); closeCmisModal(); refreshOverview(); }
            };
          }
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

        if ($('remoteTextForm')) {
          $('remoteTextForm').addEventListener('submit', function (ev) {
            ev.preventDefault();
            const txt = $('remoteTextInput').value;
            if (!txt) return;
            sendDeviceCommand('action', { action: 'input_text', payload: { text: txt, submit: false } });
            $('remoteTextInput').value = '';
          });
        }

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
          const dev = getSelectedDevice();
          const isScanning = Boolean(dev && dev.busyScanningOrConnecting && /quét|dò|discover|scan/i.test(String(dev.statusHint || '')));
          sendDeviceCommand('chamcong', { action: isScanning ? 'stop_scan_lan' : 'scan_lan', payload: {} });
        });
        if ($('ccRemoteTextForm')) {
          $('ccRemoteTextForm').addEventListener('submit', function (ev) {
            ev.preventDefault();
            const txt = $('ccRemoteTextInput').value;
            if (!txt) return;
            sendDeviceCommand('chamcong', { action: 'text', payload: { text: txt, submit: false } });
            $('ccRemoteTextInput').value = '';
          });
        }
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

        // Sự kiện Tường Màn Hình Trực Tiếp (TV Wall)
        if ($('wallCatSelect')) {
          $('wallCatSelect').addEventListener('change', function () {
            state.wallCatFilter = this.value || 'ALL';
            state.renderSigs['tvWallGrid'] = '';
            renderAll();
            refreshWallScreenshotsTick(true);
          });
        }
        if ($('wallGroupSelect')) {
          $('wallGroupSelect').addEventListener('change', function () {
            state.wallGroupFilter = this.value || '';
            state.renderSigs['tvWallGrid'] = '';
            renderAll();
            refreshWallScreenshotsTick(true);
          });
        }
        if ($('wallColsSelect')) {
          $('wallColsSelect').addEventListener('change', function () {
            state.wallCols = Number(this.value) || 3;
            localStorage.setItem('cr_wall_cols', String(state.wallCols));
            state.renderSigs['tvWallGrid'] = '';
            renderAll();
          });
        }
        if ($('wallOnlyOnlineChk')) {
          $('wallOnlyOnlineChk').addEventListener('change', function () {
            state.wallOnlyOnline = this.checked;
            state.renderSigs['tvWallGrid'] = '';
            renderAll();
            refreshWallScreenshotsTick(true);
          });
        }
        if ($('btnWallRefreshNow')) {
          $('btnWallRefreshNow').addEventListener('click', function () {
            toast('Đang làm mới hình ảnh trực tiếp toàn bộ TV Box trên Tường Màn Hình...');
            refreshWallScreenshotsTick(true);
          });
        }

        function copyTextToClipboard(txt, label) {
          if (!txt) {
            toast('Chưa có ' + label + ' để sao chép.', true);
            return;
          }
          if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(txt).then(function () {
              toast('Đã sao chép ' + label + ': ' + txt);
            }).catch(function () {
              window.prompt('Sao chép ' + label + ':', txt);
            });
          } else {
            window.prompt('Sao chép ' + label + ':', txt);
          }
        }
        if ($('btnCopyMdnsUrl')) {
          $('btnCopyMdnsUrl').addEventListener('click', function () {
            copyTextToClipboard(state.overview && state.overview.mdnsUrl, 'địa chỉ nội bộ .local');
          });
        }
        if ($('btnCopyLanUrl')) {
          $('btnCopyLanUrl').addEventListener('click', function () {
            const firstLan = state.overview && state.overview.lanUrls && state.overview.lanUrls[0];
            copyTextToClipboard(firstLan || location.origin, 'địa chỉ IP LAN');
          });
        }
        if ($('btnCopyPublicUrl')) {
          $('btnCopyPublicUrl').addEventListener('click', function () {
            copyTextToClipboard(state.overview && state.overview.effectivePublicUrl, 'địa chỉ truy cập từ nhà');
          });
        }

        // Tab Truy cập từ nhà & Bảo mật
        $('serverSettingsForm').addEventListener('submit', async function (ev) {
          ev.preventDefault();
          const res = await api('POST', '/api/admin/server-settings', {
            serverTitle: $('ssServerTitle') ? $('ssServerTitle').value.trim() : undefined,
            mdnsHostName: $('ssMdnsHost') ? $('ssMdnsHost').value.trim() : undefined,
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

        if ($('btnInstallCloudflared')) {
          $('btnInstallCloudflared').addEventListener('click', async function () {
            toast('Đang tự động tải & cài đặt công cụ Cloudflare chính hãng vào máy chủ...');
            const res = await api('POST', '/api/admin/tunnel', { action: 'install_binary' });
            if (res) {
              toast(res.message);
              if (res.overview) applyOverview(res.overview);
              else refreshOverview();
            }
          });
        }

        ['schMorningEnabled', 'schMorningTime', 'schOtaEnabled', 'schOtaTime', 'schReportEnabled', 'schReportTime'].forEach(function (id) {
          if ($(id)) {
            $(id).addEventListener('input', function () { state.schedulesFormDirty = true; });
            $(id).addEventListener('change', function () { state.schedulesFormDirty = true; });
          }
        });
        function collectSchedulesPayload(actName, jobId) {
          return {
            action: actName || 'save',
            jobId: jobId || '',
            morningSyncEnabled: $('schMorningEnabled') ? $('schMorningEnabled').checked : true,
            morningSyncTime: $('schMorningTime') ? $('schMorningTime').value : '05:45',
            nightlyOtaEnabled: $('schOtaEnabled') ? $('schOtaEnabled').checked : true,
            nightlyOtaTime: $('schOtaTime') ? $('schOtaTime').value : '02:30',
            dailyReportEnabled: $('schReportEnabled') ? $('schReportEnabled').checked : false,
            dailyReportTime: $('schReportTime') ? $('schReportTime').value : '18:00'
          };
        }
        if ($('schedulesForm')) {
          $('schedulesForm').addEventListener('submit', async function (ev) {
            ev.preventDefault();
            const res = await api('POST', '/api/admin/schedules', collectSchedulesPayload('save'));
            if (res) {
              state.schedulesFormDirty = false;
              toast(res.message);
              refreshOverview();
            }
          });
        }
        document.querySelectorAll('[data-run-job]').forEach(function (btn) {
          btn.addEventListener('click', async function () {
            const jid = this.getAttribute('data-run-job');
            toast('Đang kích hoạt chạy ngay tác vụ tự động...');
            const res = await api('POST', '/api/admin/schedules', collectSchedulesPayload('run_now', jid));
            if (res) {
              state.schedulesFormDirty = false;
              toast(res.message);
              refreshOverview();
            }
          });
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

        window._crDownloadLocalBackup = function (fileName) {
          downloadAdminFile('/api/admin/backups/download?name=' + encodeURIComponent(fileName), fileName);
        };
        window._crRestoreLocalBackup = async function (fileName) {
          if (!window.confirm('Khôi phục dữ liệu từ bản sao lưu trên máy chủ "' + fileName + '" (chế độ Gộp an toàn — giữ thiết bị hiện có & tự lưu bản dự phòng trước khi nạp)?')) {
            return;
          }
          const res = await api('POST', '/api/admin/backups/restore-local', { name: fileName, mode: 'merge' });
          if (res) {
            toast(res.message);
            if (res.overview) applyOverview(res.overview);
            else refreshOverview();
          }
        };
        if ($('btnCreateLocalSnapNow')) {
          $('btnCreateLocalSnapNow').addEventListener('click', async function () {
            const res = await api('POST', '/api/admin/backups/create', {});
            if (res) {
              toast(res.message);
              refreshOverview();
            }
          });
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

        state.shotTimer = setInterval(function () {
          if (document.hidden || $('appView').hidden) return;
          if (state.mainTab === 'fleet') fetchLiveScreenshot();
          else if (state.mainTab === 'wall') refreshWallScreenshotsTick(false);
        }, 2400);
        setInterval(function () {
          if (document.hidden || $('appView').hidden) return;
          refreshOverview();
        }, 12000);
        document.addEventListener('visibilitychange', function () {
          if (!document.hidden && !$('appView').hidden) {
            refreshOverview();
            if (state.mainTab === 'fleet') fetchLiveScreenshot();
            else if (state.mainTab === 'wall') refreshWallScreenshotsTick(false);
          }
        });

        const me = await fetch('/api/auth/me', { headers: authHeaders(false) })
          .then(function (r) { return r.ok ? r.json() : null; })
          .catch(function () { return null; });

        if (me && me.authenticated) {
          state.currentUser = me.user || null;
          applyRbacUiVisibility();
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

    // Kiểm tra biên dịch cú pháp CommonJS JavaScript + cú pháp JS trình duyệt trong ADMIN_PORTAL_HTML ngay trong RAM trước khi chạm vào ổ cứng
    try {
      const strippedShebang = scriptContent.replace(/^#![^\r\n]*/, '');
      new vm.Script(Module.wrap(strippedShebang), { filename: 'cardreader-central-server.ota-check.js' });
      const hStart = scriptContent.indexOf('const ADMIN_PORTAL_HTML = `');
      const hEnd = scriptContent.indexOf('</html>`;', hStart);
      if (hStart > 0 && hEnd > hStart) {
        const htmlRaw = scriptContent.slice(hStart + 'const ADMIN_PORTAL_HTML = `'.length, hEnd + '</html>'.length);
        const evaluatedHtml = vm.runInNewContext('`' + htmlRaw + '`', Object.create(null), { timeout: 1500 });
        const sc1 = evaluatedHtml.indexOf('<script>');
        const sc2 = evaluatedHtml.lastIndexOf('</script>');
        if (sc1 > 0 && sc2 > sc1) {
          new vm.Script(evaluatedHtml.slice(sc1 + 8, sc2), { filename: 'admin-portal-browser.ota-check.js' });
        }
      }
    } catch (syntaxErr) {
      throw new Error(`Mã nguồn mới có lỗi cú pháp JS (${syntaxErr.message}) — đã chặn cập nhật an toàn.`);
    }

    // Lưu bản sao lưu tự động pre-ota, lưu DB, tạo bản sao .bak và ghi đè nguyên tử
    writeLocalAutoBackup('pre-ota', true);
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
    recordServerError('ERR_SERVER_OTA', 'GitHub OTA', 'warning', 'Lỗi cập nhật OTA cho Web Tổng', err.message || String(err));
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
// 8D. SAO LƯU TỰ ĐỘNG XOAY VÒNG 14 BẢN & BỘ LẬP LỊCH TỰ ĐỘNG TOÀN HỆ THỐNG 24/7
// ============================================================================

function getVnDateAndHm(epochMs = Date.now()) {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Ho_Chi_Minh',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false
    }).formatToParts(new Date(epochMs));
    const map = {};
    for (const p of parts) map[p.type] = p.value;
    const hr = map.hour === '24' ? '00' : (map.hour || '00');
    const dateKey = `${map.year}-${map.month}-${map.day}`;
    const hm = `${hr}:${map.minute || '00'}`;
    const compactStamp = `${map.year}${map.month}${map.day}-${hr}${map.minute || '00'}${map.second || '00'}`;
    return { dateKey, hm, compactStamp };
  } catch (_) {
    const vn = new Date(epochMs + 7 * 3600 * 1000);
    const iso = vn.toISOString();
    const dateKey = iso.slice(0, 10);
    const hm = iso.slice(11, 16);
    const compactStamp = dateKey.replace(/-/g, '') + '-' + iso.slice(11, 19).replace(/:/g, '');
    return { dateKey, hm, compactStamp };
  }
}

function normalizeHmTime(raw, fallback = '05:45') {
  const m = String(raw || '').trim().match(/^([01]?\d|2[0-3]):([0-5]\d)$/);
  if (!m) return fallback;
  return `${m[1].padStart(2, '0')}:${m[2]}`;
}

function buildBackupSnapshotObject(reason = 'auto') {
  const now = Date.now();
  return {
    app: 'CMIS-CardReaderCentralServer',
    backupVersion: 2,
    serverVersion: SERVER_VERSION,
    reason: String(reason || 'auto'),
    exportedAtMs: now,
    exportedAtText: formatVnDateTime(now),
    deviceCount: Object.keys(db.devices || {}).length,
    settings: db.settings,
    provinces: db.provinces,
    wards: db.wards,
    schools: db.schools,
    branches: db.branches,
    users: db.users,
    acks: db.acks,
    audit: Array.isArray(db.audit) ? db.audit.slice(-500) : [],
    commands: Array.isArray(db.commands) ? db.commands.slice(-500) : [],
    fleetEvents: Array.isArray(db.fleetEvents) ? db.fleetEvents.slice(0, 120) : [],
    devices: db.devices
  };
}

function resolveSafeBackupFilePath(fileName) {
  const clean = String(fileName || '').trim();
  if (!/^[a-zA-Z0-9._-]+\.json$/.test(clean)) return '';
  const absDir = path.resolve(BACKUPS_DIR);
  const absTarget = path.resolve(absDir, clean);
  if (path.dirname(absTarget) !== absDir) return '';
  return absTarget;
}

function pruneOldAutoBackups() {
  try {
    if (!fs.existsSync(BACKUPS_DIR)) return;
    const entries = fs.readdirSync(BACKUPS_DIR)
      .filter((f) => f.endsWith('.json') && !f.includes('.tmp.'))
      .map((f) => {
        const full = path.join(BACKUPS_DIR, f);
        let mtimeMs = 0;
        try { mtimeMs = fs.statSync(full).mtimeMs; } catch (_) {}
        return { name: f, full, mtimeMs };
      })
      .sort((a, b) => b.mtimeMs - a.mtimeMs);
    for (let i = MAX_AUTO_BACKUPS; i < entries.length; i++) {
      try { fs.unlinkSync(entries[i].full); } catch (_) {}
    }
  } catch (_) {}
}

function writeLocalAutoBackup(tag = 'daily', force = false) {
  try {
    fs.mkdirSync(BACKUPS_DIR, { recursive: true });
    const { dateKey, compactStamp } = getVnDateAndHm();
    const safeTag = String(tag || 'daily').toLowerCase().replace(/[^a-z0-9_-]/g, '').slice(0, 24) || 'daily';
    const fileName = safeTag === 'daily'
      ? `auto-daily-${dateKey}.json`
      : `snap-${compactStamp}-${safeTag}.json`;
    const targetPath = path.join(BACKUPS_DIR, fileName);
    if (!force && fs.existsSync(targetPath)) {
      return { ok: true, skipped: true, name: fileName, message: `Đã có sẵn bản sao lưu ngày ${dateKey}.` };
    }
    const snap = buildBackupSnapshotObject(safeTag);
    const serialized = JSON.stringify(snap, null, 2);
    const tmpFile = `${targetPath}.tmp.${process.pid}`;
    fs.writeFileSync(tmpFile, serialized, 'utf8');
    fs.renameSync(tmpFile, targetPath);
    pruneOldAutoBackups();
    return {
      ok: true,
      name: fileName,
      message: `Đã tạo bản sao lưu "${fileName}" (${snap.deviceCount} thiết bị) trên máy chủ!`
    };
  } catch (err) {
    recordServerError('ERR_BACKUP_WRITE', 'Auto Backup', 'warning', 'Không thể tạo bản sao lưu tự động', err.message || String(err));
    return { ok: false, message: `Không thể tạo bản sao lưu tự động: ${err.message}` };
  }
}

function listLocalBackups() {
  try {
    if (!fs.existsSync(BACKUPS_DIR)) return [];
    return fs.readdirSync(BACKUPS_DIR)
      .filter((f) => /^[a-zA-Z0-9._-]+\.json$/.test(f) && !f.includes('.tmp.'))
      .map((f) => {
        const full = path.join(BACKUPS_DIR, f);
        let st;
        try { st = fs.statSync(full); } catch (_) { return null; }
        if (!st || !st.isFile()) return null;
        let reason = f.startsWith('auto-daily-') ? 'Tự động hằng ngày' : 'Snapshot hệ thống';
        let deviceCount = null;
        try {
          if (st.size <= 5 * 1024 * 1024) {
            const head = fs.readFileSync(full, 'utf8').slice(0, 640);
            const rm = head.match(/"reason"\s*:\s*"([^"]+)"/);
            const dm = head.match(/"deviceCount"\s*:\s*(\d+)/);
            if (rm && rm[1]) reason = rm[1];
            if (dm && dm[1]) deviceCount = Number(dm[1]);
          }
        } catch (_) {}
        return {
          name: f,
          sizeBytes: st.size,
          sizeKb: Math.max(0.1, Math.round((st.size / 1024) * 10) / 10),
          modifiedAtMs: Math.round(st.mtimeMs),
          modifiedAtText: formatVnDateTime(st.mtimeMs),
          reason,
          deviceCount
        };
      })
      .filter(Boolean)
      .sort((a, b) => b.modifiedAtMs - a.modifiedAtMs)
      .slice(0, MAX_AUTO_BACKUPS);
  } catch (_) {
    return [];
  }
}

function applyBackupSnapshotToDatabase(incoming, mode = 'merge', restoreSettings = true) {
  const incomingDevs = (incoming && incoming.devices && typeof incoming.devices === 'object') ? incoming.devices : null;
  const incomingSettings = (incoming && incoming.settings && typeof incoming.settings === 'object') ? incoming.settings : null;
  if (!incomingDevs && !incomingSettings) {
    return { ok: false, message: 'Tệp sao lưu Web Tổng không hợp lệ (thiếu danh sách devices/settings).' };
  }
  try {
    if (fs.existsSync(DB_FILE)) {
      fs.copyFileSync(DB_FILE, `${DB_FILE}.pre-restore.bak`);
    }
  } catch (_) {}

  let importedCount = 0;
  if (incomingSettings && restoreSettings) {
    db.settings = {
      ...db.settings,
      ...incomingSettings,
      alerts: {
        ...(db.settings.alerts || {}),
        ...((incomingSettings && incomingSettings.alerts) || {})
      },
      schedules: {
        ...(db.settings.schedules || {}),
        ...((incomingSettings && incomingSettings.schedules) || {}),
        lastRunByJob: {
          ...((db.settings.schedules && db.settings.schedules.lastRunByJob) || {}),
          ...((incomingSettings && incomingSettings.schedules && incomingSettings.schedules.lastRunByJob) || {})
        }
      }
    };
  }
  if (Array.isArray(incoming.provinces)) {
    if (mode === 'replace') db.provinces = incoming.provinces;
    else {
      for (const p of incoming.provinces) if (p && p.id && !db.provinces.some((x) => x.id === p.id)) db.provinces.push(p);
    }
  }
  if (Array.isArray(incoming.wards)) {
    if (mode === 'replace') db.wards = incoming.wards;
    else {
      for (const w of incoming.wards) if (w && w.id && !db.wards.some((x) => x.id === w.id)) db.wards.push(w);
    }
  }
  if (Array.isArray(incoming.schools)) {
    if (mode === 'replace') db.schools = incoming.schools;
    else {
      for (const s of incoming.schools) if (s && s.id && !db.schools.some((x) => x.id === s.id)) db.schools.push(s);
    }
  }
  if (Array.isArray(incoming.branches)) {
    if (mode === 'replace') db.branches = incoming.branches;
    else {
      for (const b of incoming.branches) if (b && b.id && !db.branches.some((x) => x.id === b.id)) db.branches.push(b);
    }
  }
  if (Array.isArray(incoming.users) && restoreSettings) {
    for (const u of incoming.users) {
      if (u && u.username && !db.users.some((x) => x.username === String(u.username).toLowerCase())) {
        db.users.push(u);
      }
    }
    ensureCmisAndUsersStructure();
  }
  if (incomingDevs) {
    if (mode === 'replace') {
      db.devices = {};
    }
    for (const [rawId, rawDev] of Object.entries(incomingDevs)) {
      const cleanId = String(rawId || '').trim().slice(0, 64);
      if (!cleanId || cleanId.length < 4 || !rawDev || typeof rawDev !== 'object') continue;
      const existing = db.devices[cleanId];
      if (!existing || mode === 'replace') {
        db.devices[cleanId] = {
          ...rawDev,
          key: rawDev.key || cleanId,
          deviceId: rawDev.deviceId || cleanId,
          pendingCommands: Array.isArray(rawDev.pendingCommands) ? rawDev.pendingCommands.slice(0, 30) : []
        };
      } else {
        db.devices[cleanId] = {
          ...existing,
          branchId: rawDev.branchId || existing.branchId || null,
          name: rawDev.name || existing.name || '',
          location: rawDev.location || existing.location || '',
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
  return { ok: true, importedCount };
}

function getSanitizedSchedulesConfig() {
  const s = (db.settings && db.settings.schedules) || {};
  return {
    morningSyncEnabled: s.morningSyncEnabled !== false,
    morningSyncTime: normalizeHmTime(s.morningSyncTime, '05:45'),
    nightlyOtaEnabled: s.nightlyOtaEnabled !== false,
    nightlyOtaTime: normalizeHmTime(s.nightlyOtaTime, '02:30'),
    dailyReportEnabled: Boolean(s.dailyReportEnabled),
    dailyReportTime: normalizeHmTime(s.dailyReportTime, '18:00'),
    lastRunByJob: (s.lastRunByJob && typeof s.lastRunByJob === 'object') ? s.lastRunByJob : {}
  };
}

let schedulerJobBusy = false;

async function executeScheduledJobNow(jobId, isManual = false) {
  const cleanJob = String(jobId || '').trim().toLowerCase();
  if (!['morning_sync', 'nightly_ota', 'daily_report'].includes(cleanJob)) {
    return { ok: false, message: `Mã tác vụ lập lịch không hợp lệ: ${jobId}` };
  }
  if (schedulerJobBusy) {
    return { ok: false, message: 'Hệ thống đang thực thi một tác vụ lập lịch khác, vui lòng thử lại sau giây lát.' };
  }
  schedulerJobBusy = true;
  try {
    const { dateKey } = getVnDateAndHm();
    if (!db.settings.schedules || typeof db.settings.schedules !== 'object') {
      db.settings.schedules = { lastRunByJob: {} };
    }
    if (!db.settings.schedules.lastRunByJob || typeof db.settings.schedules.lastRunByJob !== 'object') {
      db.settings.schedules.lastRunByJob = {};
    }
    if (!isManual) {
      db.settings.schedules.lastRunByJob[cleanJob] = dateKey;
      scheduleSaveDatabase();
    }

    const approvedDevs = Object.values(db.devices).filter((d) => d && d.approved !== false);

    if (cleanJob === 'morning_sync') {
      let pzSent = 0;
      let crSent = 0;
      let queued = 0;
      await Promise.all(
        approvedDevs.map(async (dev) => {
          if (isPaluzzCategory(dev.deviceCategory)) {
            const r = await dispatchCommandToDevice(
              dev,
              'chamcong',
              { action: 'push_members', payload: { targetKey: 'ALL' } },
              { waitMs: 2000, queueIfOffline: true }
            );
            if (r.queued) queued++;
            else if (r.ok) pzSent++;
          } else {
            const r1 = await dispatchCommandToDevice(
              dev,
              'action',
              { action: 'sync_offline_now', payload: {} },
              { waitMs: 1800, queueIfOffline: true }
            );
            await dispatchCommandToDevice(
              dev,
              'action',
              { action: 'clear_ram_soft', payload: {} },
              { waitMs: 1800, queueIfOffline: true }
            );
            if (r1.queued) queued++;
            else if (r1.ok) crSent++;
          }
        })
      );
      const summaryMsg = `Đã chạy Bảo trì & Đồng bộ đầu ngày cho ${approvedDevs.length} TV Box (Paluzz đồng bộ nhân sự: ${pzSent} máy, CardReader đẩy bù thẻ & dọn RAM: ${crSent} máy, xếp hàng chờ mở điện: ${queued} máy).`;
      appendFleetEvent('SUCCESS', isManual ? 'Chạy thủ công: Bảo trì đầu ngày' : 'Lịch tự động: Bảo trì đầu ngày', summaryMsg);
      return { ok: true, message: summaryMsg };
    }

    if (cleanJob === 'nightly_ota') {
      writeLocalAutoBackup('pre-ota', true);
      let liveBoxes = 0;
      let queuedBoxes = 0;
      await Promise.all(
        approvedDevs.map(async (dev) => {
          const r = await dispatchCommandToDevice(
            dev,
            'update_check',
            { autoInstall: true, safeBackground: true },
            { waitMs: 2000, queueIfOffline: true }
          );
          if (r.queued) queuedBoxes++;
          else if (r.ok) liveBoxes++;
        })
      );
      const srvOutcome = await checkAndApplyServerGithubUpdate({ autoApply: true, manual: isManual });
      const otaMsg = `Đã chạy Kiểm tra & Cập nhật OTA tự động cho cả 3: ${srvOutcome.message} • TV Box kiểm tra ngay: ${liveBoxes}, chờ mở điện: ${queuedBoxes}.`;
      appendFleetEvent('INFO', isManual ? 'Chạy thủ công: Kiểm tra OTA toàn hệ thống' : 'Lịch tự động: Kiểm tra OTA ban đêm', otaMsg);
      return { ok: true, message: otaMsg };
    }

    // cleanJob === 'daily_report'
    const ov = buildAdminOverviewPayload();
    const sum = ov.summary || {};
    const attentionLines = (ov.devices || [])
      .filter((d) => !d.online || (d.offlinePendingCards || 0) > 0 || (d.pendingCheckInCount || 0) > 0)
      .slice(0, 12)
      .map((d) => {
        const pend = isPaluzzCategory(d.deviceCategory) ? (d.pendingCheckInCount || 0) : (d.offlinePendingCards || 0);
        return `• ${d.deviceName} [${d.schoolGroup}]: ${d.online ? 'Online' : 'Offline'}${pend > 0 ? `, chờ bù ${pend} lượt` : ''}`;
      });

    const reportText = [
      `Tổng thiết bị: ${sum.onlineDevices || 0}/${sum.totalDevices || 0} trực tuyến (${sum.offlineDevices || 0} ngoại tuyến)`,
      `• CardReader (Quẹt thẻ): ${sum.tvBoxOnline || 0}/${sum.tvBoxTotal || 0} Box • ${sum.totalUsbScanners || 0} đầu đọc USB`,
      `• Paluzz (Chấm công): ${sum.paluzzBoxOnline || 0}/${sum.paluzzBoxTotal || 0} Box • ${sum.totalFkTerminalsConnected || 0}/${sum.totalFkTerminals || 0} máy chấm • Hôm nay: ${sum.totalCheckInsToday || 0} lượt`,
      `• Tổng lượt chờ đồng bộ bù: ${sum.totalOfflinePendingCards || 0} lượt`,
      attentionLines.length > 0 ? `Thiết bị cần lưu ý:\n${attentionLines.join('\n')}` : 'Toàn bộ TV Box đều trực tuyến & không tồn lượt chờ bù!'
    ].join('\n');

    appendFleetEvent('INFO', `Báo cáo tổng kết ngày (${dateKey})`, reportText.replace(/\n/g, ' | '));
    const notifyRes = await dispatchExternalAlertNotification({
      level: 'INFO',
      title: `📊 BÁO CÁO TỔNG KẾT HỆ THỐNG (${dateKey})`,
      detail: reportText,
      forceSendEvenIfDisabled: true
    });
    if (notifyRes.ok) {
      return { ok: true, message: `Đã lập & gửi Báo cáo tổng kết ngày (${notifyRes.message})` };
    }
    return {
      ok: true,
      message: `Đã ghi Báo cáo tổng kết ngày vào Nhật ký hệ thống (Chưa gửi Telegram/Webhook: ${notifyRes.message})`
    };
  } finally {
    schedulerJobBusy = false;
  }
}

async function evaluateFleetSchedulesTick(nowMs = Date.now()) {
  const sch = getSanitizedSchedulesConfig();
  const { dateKey, hm } = getVnDateAndHm(nowMs);
  const lastRun = sch.lastRunByJob || {};

  if (sch.morningSyncEnabled && hm === sch.morningSyncTime && lastRun.morning_sync !== dateKey) {
    await executeScheduledJobNow('morning_sync', false);
  }
  if (sch.nightlyOtaEnabled && hm === sch.nightlyOtaTime && lastRun.nightly_ota !== dateKey) {
    await executeScheduledJobNow('nightly_ota', false);
  }
  if (sch.dailyReportEnabled && hm === sch.dailyReportTime && lastRun.daily_report !== dateKey) {
    await executeScheduledJobNow('daily_report', false);
  }
}

function startAutoBackupAndSchedulerLoops() {
  setTimeout(() => {
    writeLocalAutoBackup('daily', false);
  }, 4000).unref();

  setInterval(() => {
    writeLocalAutoBackup('daily', false);
  }, 60 * 60 * 1000).unref();

  setInterval(() => {
    evaluateFleetSchedulesTick(Date.now()).catch(() => {});
  }, 25000).unref();

  // Giữ nhịp trực tuyến tự động cho các thiết bị dữ liệu mẫu (SEED_DEMO)
  setInterval(() => {
    const now = Date.now();
    for (const d of Object.values(db.devices)) {
      if (d && d.demo && !d.demoDead && !(d.rebootUntil > now)) {
        d.lastSeenMs = now;
      }
    }
  }, 8000).unref();
}

// ============================================================================
// 9. KHỞI CHẠY SERVER TRUNG TÂM
// ============================================================================

loadDatabase();

const server = http.createServer((req, res) => {
  handleHttpRequest(req, res).catch((err) => {
    console.error('[HTTP Error]', err);
    recordServerError(
      'ERR_HTTP_500',
      'HTTP API',
      'critical',
      `Lỗi xử lý HTTP ${req.method || ''} ${(req.url || '').split('?')[0]}`,
      err && (err.stack || err.message) ? String(err.message) : String(err)
    );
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

let hasBoundServerOnce = false;

server.on('error', (err) => {
  if (err && err.code === 'EADDRINUSE') {
    const probeReq = http.get(
      { host: '127.0.0.1', port: DEFAULT_PORT, path: '/api/health', timeout: 2200 },
      (probeRes) => {
        let raw = '';
        probeRes.on('data', (c) => { if (raw.length < 4096) raw += c.toString('utf8'); });
        probeRes.on('end', () => {
          try {
            const j = JSON.parse(raw);
            if (j && j.ok && String(j.app || '').includes('CentralServer')) {
              console.log(`[CMIS 24/7] Server CMIS (v${j.version || SERVER_VERSION}) đã đang chạy ngầm ổn định tại http://127.0.0.1:${DEFAULT_PORT} — Không bật thêm bản trùng lặp.`);
              process.exit(0);
              return;
            }
          } catch (_) {}
          console.error(`[LỖI CỔNG :${DEFAULT_PORT}] Cổng ${DEFAULT_PORT} đang bị một phần mềm khác chiếm giữ (EADDRINUSE).`);
          process.exit(0);
        });
      }
    );
    probeReq.on('error', () => {
      console.error(`[LỖI CỔNG :${DEFAULT_PORT}] Không thể mở cổng ${DEFAULT_PORT} (EADDRINUSE).`);
      process.exit(0);
    });
    probeReq.on('timeout', () => {
      probeReq.destroy();
      process.exit(0);
    });
    return;
  }
  console.error('[SERVER SOCKET ERROR]', err);
});

server.listen(DEFAULT_PORT, BIND_HOST, () => {
  hasBoundServerOnce = true;
  const addr = server.address();
  activeBoundPort = (addr && typeof addr === 'object' && addr.port) ? addr.port : DEFAULT_PORT;
  startUdpLanBeacon();
  startMdnsLanResponder();
  startServerGithubAutoUpdateLoop();
  startCentralFleetHealthMonitor();
  startAutoBackupAndSchedulerLoops();

  if (db.settings.autoStartTunnel) {
    if (db.settings.tunnelMode === 'QUICK' && !db.settings.cloudflareTunnelToken) {
      startCloudflareTunnel('QUICK');
    } else if (db.settings.cloudflareTunnelToken) {
      startCloudflareTunnel('TOKEN');
    }
  }

  const lanList = getLocalLanIpv4List();
  const mdnsHost = sanitizeMdnsHostName(db.settings.mdnsHostName);
  const altMdnsHost = mdnsHost === 'cmis' ? 'webtong' : 'cmis';
  console.log('======================================================================');
  console.log(`  CMIS CENTRAL SERVER v${SERVER_VERSION} (${db.settings.primaryDomain || PRIMARY_DOMAIN}) — SẴN SÀNG 24/7`);
  console.log('======================================================================');
  console.log(`  • Tên miền chính thức (VPS/Tunnel): https://${db.settings.primaryDomain || PRIMARY_DOMAIN}`);
  console.log(`  • Tên miền mạng LAN (.local):       http://${mdnsHost}.local:${activeBoundPort} (hoặc http://${altMdnsHost}.local:${activeBoundPort})`);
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
  console.error('[FATAL] Lỗi ngoại lệ không mong muốn:', err);
  if (hasBoundServerOnce) {
    recordServerError('ERR_UNCAUGHT_EXCEPTION', 'Node Process', 'critical', 'Ngoại lệ hệ thống chưa bắt (uncaughtException)', err && err.message ? err.message : String(err));
    saveDatabaseNow();
  }
  if (process.env.CR_WORKER === '1') {
    stopCloudflareTunnel(false);
    process.exit(hasBoundServerOnce ? 1 : 0);
  }
});

process.on('unhandledRejection', (reason) => {
  console.error('[WARN] Promise rejection chưa bắt:', reason);
  recordServerError('ERR_UNHANDLED_REJECTION', 'Node Process', 'warning', 'Tác vụ bất đồng bộ báo lỗi (unhandledRejection)', reason && reason.message ? reason.message : String(reason));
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
