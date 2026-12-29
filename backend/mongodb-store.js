'use strict';
/**
 * ============================================================================
 * CMIS BACKEND — MONGODB FULL STORAGE ENGINE (`backend/mongodb-store.js`)
 * ============================================================================
 * Tầng lưu trữ chính thức trên MongoDB (Local `mongod` 24/7 hoặc MongoDB Atlas `mongodb+srv://`):
 *  1. Chuẩn hóa thành 12 Collections có đánh Index đầy đủ (vượt hoàn toàn giới hạn 16MB/document,
 *     sẵn sàng cho 50.000+ TV Box và hàng triệu bản ghi lệnh / kiểm toán):
 *     - `system_meta`, `users`, `sessions`, `zones`, `provinces`, `wards`,
 *       `schools`, `branches`, `devices`, `commands`, `audit_logs`, `system_events`.
 *  2. Tự động bật tiến trình `mongod` nền (`--dbpath <DATA_DIR>/mongodb-data`) nếu URI trỏ về
 *     `127.0.0.1:27017` / `localhost:27017` mà dịch vụ MongoDB trên máy chưa bật.
 *  3. Tự động chuyển 100% dữ liệu hiện có từ `cardreader-central-db.json` sang MongoDB ở lần kết nối
 *     đầu tiên; từ các lần sau nạp trực tiếp từ MongoDB khi khởi động.
 *  4. Đồng bộ vi sai (Incremental Diff `bulkWrite`): mỗi lần ghi chỉ đẩy đúng những bản ghi thay đổi
 *     (< 2ms cho 1 nhịp heartbeat TV Box), kết hợp giữ bản sao dự phòng cục bộ chống mất dữ liệu.
 * ============================================================================
 */

const crypto = require('node:crypto');
const fs = require('node:fs');
const net = require('node:net');
const path = require('node:path');
const { spawn, execFileSync } = require('node:child_process');

let MongoClient = null;
try {
  ({ MongoClient } = require('mongodb'));
} catch (_) {
  MongoClient = null;
}

const COLLECTION_NAMES = [
  'system_meta',
  'users',
  'sessions',
  'zones',
  'provinces',
  'wards',
  'schools',
  'branches',
  'devices',
  'commands',
  'audit_logs',
  'system_events'
];

function stripRuntimeReplacer(key, value) {
  if (key && key.length > 1 && key.charCodeAt(0) === 95 && key !== '_id') return undefined;
  return value;
}

function cloneCleanDoc(obj) {
  return JSON.parse(JSON.stringify(obj || {}, stripRuntimeReplacer));
}

function fastDocHash(doc) {
  return crypto.createHash('sha1').update(JSON.stringify(doc)).digest('hex');
}

function maskMongoUri(uri) {
  const s = String(uri || '').trim();
  if (!s) return '';
  return s.replace(/^(mongodb(?:\+srv)?:\/\/[^:/@]+:)([^@]+)(@.+)$/i, '$1******$3');
}

function hasCredentialsInMongoUri(uri) {
  return /^mongodb(?:\+srv)?:\/\/[^/@]+:[^/@]+@/i.test(String(uri || '').trim());
}

function extractDbNameFromUri(uri, fallback = 'cmis') {
  try {
    const m = String(uri || '').trim().match(/^mongodb(?:\+srv)?:\/\/[^/]+\/([^?/#]+)/i);
    if (m && m[1] && m[1].trim()) return decodeURIComponent(m[1].trim());
  } catch (_) {}
  return fallback || 'cmis';
}

function parseLocalMongoEndpoint(uri) {
  const s = String(uri || '').trim();
  if (!s.startsWith('mongodb://') || s.includes(',')) return null;
  const m = s.match(/^mongodb:\/\/(?:[^@]+@)?(127\.0\.0\.1|localhost)(?::(\d+))?(?:\/|$|\?)/i);
  if (!m) return null;
  return { host: '127.0.0.1', port: Number(m[2] || 27017) || 27017 };
}

function checkTcpPortOpen(host, port, timeoutMs = 600) {
  return new Promise((resolve) => {
    const sock = new net.Socket();
    let settled = false;
    const finish = (ok) => {
      if (settled) return;
      settled = true;
      try { sock.destroy(); } catch (_) {}
      resolve(ok);
    };
    sock.setTimeout(timeoutMs);
    sock.once('connect', () => finish(true));
    sock.once('timeout', () => finish(false));
    sock.once('error', () => finish(false));
    sock.connect(port, host);
  });
}

function resolvePreferredMongodPaths(rootDir, dataDir, port) {
  const isDefaultPort = Number(port) === 27017;
  const isMainServerDataDir = path.resolve(dataDir) === path.resolve(rootDir);
  if (isDefaultPort && isMainServerDataDir && process.env.CMIS_ISOLATED_MONGOD_DBPATH !== '1' && process.platform !== 'win32') {
    for (const [sysDbDir, sysLogFile] of [
      ['/opt/homebrew/var/mongodb', '/opt/homebrew/var/log/mongodb/mongo.log'],
      ['/usr/local/var/mongodb', '/usr/local/var/log/mongodb/mongo.log']
    ]) {
      try {
        if (fs.existsSync(sysDbDir) && fs.statSync(sysDbDir).isDirectory()) {
          fs.accessSync(sysDbDir, fs.constants.R_OK | fs.constants.W_OK);
          let logPath = path.join(sysDbDir, 'mongod-cmis.log');
          try {
            fs.mkdirSync(path.dirname(sysLogFile), { recursive: true });
            fs.accessSync(path.dirname(sysLogFile), fs.constants.W_OK);
            logPath = sysLogFile;
          } catch (_) {}
          return { dbPath: sysDbDir, logPath, usingSystemDbPath: true };
        }
      } catch (_) {}
    }
  }
  const localDbDir = path.join(dataDir, 'mongodb-data');
  fs.mkdirSync(localDbDir, { recursive: true });
  try { fs.chmodSync(localDbDir, 0o700); } catch (_) {}
  return { dbPath: localDbDir, logPath: path.join(localDbDir, 'mongod.log'), usingSystemDbPath: false };
}

function mergeLegacySnapshotsIntoDb(targetDb, candidateJsonPaths = [], decryptFn = null) {
  if (!targetDb || typeof targetDb !== 'object') return { filesScanned: 0, importedRecords: 0 };
  const uniquePaths = [...new Set(candidateJsonPaths.filter((p) => p && fs.existsSync(p)))];
  // Sắp xếp từ cũ -> mới theo mtime để bản mới hơn luôn được ưu tiên trạng thái cuối cùng, bản cũ bổ sung lịch sử/thiết bị thiếu
  uniquePaths.sort((a, b) => {
    try { return fs.statSync(a).mtimeMs - fs.statSync(b).mtimeMs; } catch (_) { return 0; }
  });

  let filesScanned = 0;
  let importedRecords = 0;

  const mergeById = (destArr, incomingArr, keyField = 'id') => {
    if (!Array.isArray(incomingArr) || !incomingArr.length) return;
    const byKey = new Map();
    for (const item of destArr) {
      if (item && item[keyField]) byKey.set(String(item[keyField]), item);
    }
    for (const raw of incomingArr) {
      if (!raw || typeof raw !== 'object' || !raw[keyField]) continue;
      const k = String(raw[keyField]);
      if (!byKey.has(k)) {
        destArr.push(raw);
        byKey.set(k, raw);
        importedRecords += 1;
      } else {
        const cur = byKey.get(k);
        Object.assign(cur, { ...raw, ...cur });
      }
    }
  };

  if (!Array.isArray(targetDb.provinces)) targetDb.provinces = [];
  if (!Array.isArray(targetDb.wards)) targetDb.wards = [];
  if (!Array.isArray(targetDb.schools)) targetDb.schools = [];
  if (!Array.isArray(targetDb.branches)) targetDb.branches = [];
  if (!Array.isArray(targetDb.zones)) targetDb.zones = [];
  if (!Array.isArray(targetDb.users)) targetDb.users = [];
  if (!Array.isArray(targetDb.commands)) targetDb.commands = [];
  if (!Array.isArray(targetDb.audit)) targetDb.audit = [];
  if (!Array.isArray(targetDb.fleetEvents)) targetDb.fleetEvents = [];
  if (!Array.isArray(targetDb.serverErrors)) targetDb.serverErrors = [];
  if (!targetDb.devices || typeof targetDb.devices !== 'object') targetDb.devices = {};
  if (!targetDb.acks || typeof targetDb.acks !== 'object') targetDb.acks = {};

  const cmdIds = new Set(targetDb.commands.map((c) => c && c.id).filter(Boolean));
  const auditSig = (a) => `${a.t || a.timestampMs || 0}|${a.user || ''}|${a.action || ''}|${a.target || ''}|${a.detail || ''}`;
  const auditSet = new Set(targetDb.audit.map((a) => (a ? auditSig(a) : '')));
  const evIds = new Set(targetDb.fleetEvents.map((e) => (e ? (e.id || `${e.timestampMs}|${e.title}`) : '')));

  for (const fp of uniquePaths) {
    let parsed = null;
    try {
      parsed = JSON.parse(fs.readFileSync(fp, 'utf8'));
    } catch (_) {
      continue;
    }
    if (!parsed || typeof parsed !== 'object') continue;
    if (typeof decryptFn === 'function') {
      try { decryptFn(parsed); } catch (_) {}
    }
    filesScanned += 1;

    mergeById(targetDb.provinces, parsed.provinces, 'id');
    mergeById(targetDb.wards, parsed.wards, 'id');
    mergeById(targetDb.schools, parsed.schools, 'id');
    mergeById(targetDb.branches, parsed.branches, 'id');
    mergeById(targetDb.zones, parsed.zones, 'id');

    // Gộp người dùng theo username (giữ nguyên tài khoản hiện tại trên targetDb, chỉ thêm tài khoản cũ còn thiếu)
    if (Array.isArray(parsed.users)) {
      const existingUsers = new Set(targetDb.users.map((u) => String((u && u.username) || '').toLowerCase()));
      for (const u of parsed.users) {
        if (!u || !u.username) continue;
        const uname = String(u.username).toLowerCase();
        if (!existingUsers.has(uname)) {
          targetDb.users.push(u);
          existingUsers.add(uname);
          importedRecords += 1;
        }
      }
    }

    // Gộp thiết bị TV Box (ưu tiên bản có lastSeenMs mới hơn nhưng giữ nguyên branchId, shortId, hwBoxId, firstSeenMs nếu bản mới thiếu)
    if (parsed.devices && typeof parsed.devices === 'object') {
      for (const [rawKey, d] of Object.entries(parsed.devices)) {
        if (!d || typeof d !== 'object') continue;
        const devId = String(d.deviceId || rawKey);
        const cur = targetDb.devices[devId];
        if (!cur) {
          targetDb.devices[devId] = { ...d, deviceId: devId, key: d.key || devId };
          importedRecords += 1;
        } else {
          const incomingNewer = (Number(d.lastSeenMs) || 0) > (Number(cur.lastSeenMs) || 0);
          const older = incomingNewer ? cur : d;
          const newer = incomingNewer ? d : cur;
          targetDb.devices[devId] = {
            ...older,
            ...newer,
            deviceId: devId,
            firstSeenMs: Math.min(Number(older.firstSeenMs) || Infinity, Number(newer.firstSeenMs) || Infinity) === Infinity
              ? (newer.firstSeenMs || older.firstSeenMs || Date.now())
              : Math.min(Number(older.firstSeenMs) || Date.now(), Number(newer.firstSeenMs) || Date.now()),
            branchId: newer.branchId || older.branchId || null,
            shortId: newer.shortId || older.shortId || '',
            seqNum: newer.seqNum || older.seqNum || 0,
            hwBoxId: newer.hwBoxId || older.hwBoxId || '',
            hwFingerprint: newer.hwFingerprint || older.hwFingerprint || '',
            pinLocked: newer.pinLocked !== undefined ? Boolean(newer.pinLocked) : Boolean(older.pinLocked),
            pinLockHash: newer.pinLocked !== undefined ? (newer.pinLockHash || '') : (older.pinLockHash || ''),
            pinLockedAtMs: newer.pinLocked !== undefined ? (Number(newer.pinLockedAtMs) || 0) : (Number(older.pinLockedAtMs) || 0),
            pinLockedBy: newer.pinLocked !== undefined ? (newer.pinLockedBy || '') : (older.pinLockedBy || ''),
            pinLockNote: newer.pinLocked !== undefined ? (newer.pinLockNote || '') : (older.pinLockNote || ''),
            desiredConfig: { ...(older.desiredConfig || {}), ...(newer.desiredConfig || {}) }
          };
        }
      }
    }

    if (Array.isArray(parsed.commands)) {
      for (const c of parsed.commands) {
        if (c && c.id && !cmdIds.has(c.id)) {
          targetDb.commands.push(c);
          cmdIds.add(c.id);
          importedRecords += 1;
        }
      }
    }

    if (Array.isArray(parsed.audit)) {
      for (const a of parsed.audit) {
        if (!a || typeof a !== 'object') continue;
        const sig = auditSig(a);
        if (!auditSet.has(sig)) {
          targetDb.audit.push(a);
          auditSet.add(sig);
          importedRecords += 1;
        }
      }
    }

    if (Array.isArray(parsed.fleetEvents)) {
      for (const ev of parsed.fleetEvents) {
        if (!ev || typeof ev !== 'object') continue;
        const ek = ev.id || `${ev.timestampMs}|${ev.title}`;
        if (!evIds.has(ek)) {
          targetDb.fleetEvents.push(ev);
          evIds.add(ek);
          importedRecords += 1;
        }
      }
    }

    if (parsed.acks && typeof parsed.acks === 'object') {
      targetDb.acks = { ...parsed.acks, ...targetDb.acks };
    }
  }

  targetDb.commands.sort((a, b) => (Number(a.createdMs || a.createdAtMs) || 0) - (Number(b.createdMs || b.createdAtMs) || 0));
  if (targetDb.commands.length > 3000) targetDb.commands = targetDb.commands.slice(-3000);
  targetDb.audit.sort((a, b) => (Number(b.t || b.timestampMs) || 0) - (Number(a.t || a.timestampMs) || 0));
  if (targetDb.audit.length > 3000) targetDb.audit = targetDb.audit.slice(0, 3000);
  targetDb.fleetEvents.sort((a, b) => (Number(b.timestampMs) || 0) - (Number(a.timestampMs) || 0));
  if (targetDb.fleetEvents.length > 300) targetDb.fleetEvents = targetDb.fleetEvents.slice(0, 300);

  return { filesScanned, importedRecords };
}

function locateMongodBinary(rootDir) {
  if (process.env.MONGOD_BIN && fs.existsSync(process.env.MONGOD_BIN)) {
    return process.env.MONGOD_BIN;
  }
  const exe = process.platform === 'win32' ? 'mongod.exe' : 'mongod';
  const staticCandidates = [
    path.join(rootDir, 'bin', 'mongodb', 'bin', exe),
    path.join(rootDir, 'bin', exe),
    '/opt/homebrew/bin/mongod',
    '/opt/homebrew/opt/mongodb-community@7.0/bin/mongod',
    '/opt/homebrew/opt/mongodb-community/bin/mongod',
    '/usr/local/bin/mongod',
    '/usr/local/opt/mongodb-community@7.0/bin/mongod',
    '/usr/bin/mongod'
  ];
  for (const c of staticCandidates) {
    if (c && fs.existsSync(c)) return c;
  }
  try {
    const cmd = process.platform === 'win32' ? 'where' : 'which';
    const out = execFileSync(cmd, [exe], { encoding: 'utf8', timeout: 2000 }).trim().split(/\r?\n/)[0];
    if (out && fs.existsSync(out.trim())) return out.trim();
  } catch (_) {}
  if (process.platform === 'win32') {
    const pf = process.env.ProgramFiles || 'C:\\Program Files';
    const serverBase = path.join(pf, 'MongoDB', 'Server');
    try {
      if (fs.existsSync(serverBase)) {
        const vers = fs.readdirSync(serverBase).sort().reverse();
        for (const v of vers) {
          const p = path.join(serverBase, v, 'bin', 'mongod.exe');
          if (fs.existsSync(p)) return p;
        }
      }
    } catch (_) {}
  }
  return '';
}

class CmisMongoStore {
  constructor(options = {}) {
    this.rootDir = options.rootDir || process.cwd();
    this.dataDir = options.dataDir || this.rootDir;
    this.enabled = false;
    this.connected = false;
    this.connecting = false;
    this.uri = '';
    this.dbName = 'cmis';
    this.client = null;
    this.db = null;
    this.mongoVersion = '';
    this.pingMs = 0;
    this.localMongodManaged = false;
    this.mongodBinPath = '';
    this.lastSyncedAtMs = 0;
    this.totalWrites = 0;
    this.lastError = '';
    this.cachedStats = {
      storageSizeKb: 0,
      dataSizeKb: 0,
      totalDocuments: 0,
      collections: {},
      refreshedAtMs: 0
    };
    this.syncedHashesByCol = new Map();
    this._syncInFlight = false;
    this._pendingSnapshot = null;
  }

  isDriverAvailable() {
    return Boolean(MongoClient);
  }

  async ensureLocalMongodIfNeeded(uri) {
    const localEp = parseLocalMongoEndpoint(uri);
    if (!localEp) return { local: false, started: false };
    const alreadyOpen = await checkTcpPortOpen(localEp.host, localEp.port, 550);
    if (alreadyOpen) {
      return { local: true, started: false, alreadyRunning: true };
    }
    if (process.env.CMIS_NO_AUTOSTART_MONGOD === '1') {
      return { local: true, started: false, alreadyRunning: false };
    }
    const bin = locateMongodBinary(this.rootDir);
    if (!bin) {
      return { local: true, started: false, alreadyRunning: false, missingBinary: true };
    }
    this.mongodBinPath = bin;
    const { dbPath: mongoDataDir, logPath, usingSystemDbPath } = resolvePreferredMongodPaths(this.rootDir, this.dataDir, localEp.port);
    this.activeDbPath = mongoDataDir;
    this.usingSystemDbPath = usingSystemDbPath;

    const child = spawn(bin, [
      '--dbpath', mongoDataDir,
      '--bind_ip', '127.0.0.1',
      '--port', String(localEp.port),
      '--logpath', logPath,
      '--logappend'
    ], {
      cwd: this.dataDir,
      detached: true,
      stdio: 'ignore'
    });
    child.unref();

    for (let i = 0; i < 45; i++) {
      const up = await checkTcpPortOpen(localEp.host, localEp.port, 400);
      if (up) {
        this.localMongodManaged = true;
        return { local: true, started: true, alreadyRunning: false, bin, dbPath: mongoDataDir };
      }
      await new Promise((r) => setTimeout(r, 180));
    }
    return { local: true, started: false, alreadyRunning: false, bin };
  }

  async ensureIndexes() {
    if (!this.db) return;
    await Promise.all([
      this.db.collection('users').createIndex({ username: 1 }, { background: true }),
      this.db.collection('users').createIndex({ role: 1 }, { background: true }),
      this.db.collection('sessions').createIndex({ expiresAtMs: 1 }, { background: true }),
      this.db.collection('sessions').createIndex({ userId: 1 }, { background: true }),
      this.db.collection('zones').createIndex({ code: 1 }, { background: true }),
      this.db.collection('wards').createIndex({ provinceId: 1 }, { background: true }),
      this.db.collection('schools').createIndex({ provinceId: 1 }, { background: true }),
      this.db.collection('branches').createIndex({ schoolId: 1 }, { background: true }),
      this.db.collection('branches').createIndex({ provinceId: 1, wardId: 1 }, { background: true }),
      this.db.collection('devices').createIndex({ shortId: 1 }, { background: true }),
      this.db.collection('devices').createIndex({ branchId: 1, schoolId: 1, provinceId: 1 }, { background: true }),
      this.db.collection('devices').createIndex({ deviceCategory: 1, lastSeenMs: -1 }, { background: true }),
      this.db.collection('commands').createIndex({ createdMs: -1 }, { background: true }),
      this.db.collection('commands').createIndex({ deviceKey: 1, deviceId: 1 }, { background: true }),
      this.db.collection('audit_logs').createIndex({ t: -1, timestampMs: -1 }, { background: true }),
      this.db.collection('system_events').createIndex({ kind: 1, timestampMs: -1 }, { background: true })
    ]).catch(() => {});
  }

  buildCollectionDocuments(encryptedSnapshot) {
    const snap = cloneCleanDoc(encryptedSnapshot);
    const acksPairs = Object.entries(snap.acks || {});
    const metaDoc = {
      _id: 'core',
      schemaVersion: snap.schemaVersion || 2,
      createdAtMs: snap.createdAtMs || Date.now(),
      updatedAtMs: Date.now(),
      admin: snap.admin || {},
      settings: snap.settings || {},
      acksEntries: acksPairs
    };

    const mapArrayDocs = (arr, idField, fallbackPrefix) => {
      const out = [];
      if (!Array.isArray(arr)) return out;
      for (let i = 0; i < arr.length; i++) {
        const item = arr[i];
        if (!item || typeof item !== 'object') continue;
        const id = String(item[idField] || item.id || `${fallbackPrefix}_${i}`);
        out.push({ ...item, _id: id, _orderIdx: i });
      }
      return out;
    };

    const sessionDocs = [];
    for (const [tokHash, sess] of Object.entries(snap.sessions || {})) {
      if (!tokHash || !sess || typeof sess !== 'object') continue;
      sessionDocs.push({ ...sess, _id: String(tokHash) });
    }

    const deviceDocs = [];
    for (const [devKey, dev] of Object.entries(snap.devices || {})) {
      if (!dev || typeof dev !== 'object') continue;
      const id = String(dev.deviceId || devKey);
      deviceDocs.push({ ...dev, deviceId: id, _id: id, _mapKey: String(devKey) });
    }

    const eventDocs = [];
    if (Array.isArray(snap.fleetEvents)) {
      for (let i = 0; i < snap.fleetEvents.length; i++) {
        const ev = snap.fleetEvents[i];
        if (!ev || typeof ev !== 'object') continue;
        const id = String(ev.id || `fev_${ev.timestampMs || 0}_${i}`);
        eventDocs.push({ ...ev, _id: `fe:${id}`, kind: 'fleet_event', _orderIdx: i });
      }
    }
    if (Array.isArray(snap.serverErrors)) {
      for (let i = 0; i < snap.serverErrors.length; i++) {
        const er = snap.serverErrors[i];
        if (!er || typeof er !== 'object') continue;
        const id = String(er.id || `serr_${er.sinceMs || 0}_${i}`);
        eventDocs.push({ ...er, _id: `se:${id}`, kind: 'server_error', timestampMs: er.sinceMs || 0, _orderIdx: i });
      }
    }

    const auditDocs = [];
    if (Array.isArray(snap.audit)) {
      for (let i = 0; i < snap.audit.length; i++) {
        const a = snap.audit[i];
        if (!a || typeof a !== 'object') continue;
        const ts = Number(a.t || a.timestampMs) || 0;
        const sigHash = crypto.createHash('sha1')
          .update(`${ts}|${a.user || ''}|${a.action || ''}|${a.target || ''}|${a.detail || ''}`)
          .digest('hex')
          .slice(0, 12);
        const id = String(a.id || `aud_${ts}_${sigHash}`);
        auditDocs.push({ ...a, _id: id, _orderIdx: i });
      }
    }

    return {
      system_meta: [metaDoc],
      users: mapArrayDocs(snap.users, 'id', 'usr'),
      sessions: sessionDocs,
      zones: mapArrayDocs(snap.zones, 'id', 'zn'),
      provinces: mapArrayDocs(snap.provinces, 'id', 'prov'),
      wards: mapArrayDocs(snap.wards, 'id', 'ward'),
      schools: mapArrayDocs(snap.schools, 'id', 'sch'),
      branches: mapArrayDocs(snap.branches, 'id', 'br'),
      devices: deviceDocs,
      commands: mapArrayDocs(snap.commands, 'id', 'cmd'),
      audit_logs: auditDocs,
      system_events: eventDocs
    };
  }

  async readAllCollectionsIntoDbObject() {
    if (!this.db) return null;
    const meta = await this.db.collection('system_meta').findOne({ _id: 'core' });
    if (!meta) return null;

    const [
      users,
      sessionsArr,
      zones,
      provinces,
      wards,
      schools,
      branches,
      devicesArr,
      commands,
      auditLogs,
      sysEvents
    ] = await Promise.all([
      this.db.collection('users').find({}).sort({ _orderIdx: 1 }).toArray(),
      this.db.collection('sessions').find({}).toArray(),
      this.db.collection('zones').find({}).sort({ _orderIdx: 1 }).toArray(),
      this.db.collection('provinces').find({}).sort({ _orderIdx: 1 }).toArray(),
      this.db.collection('wards').find({}).sort({ _orderIdx: 1 }).toArray(),
      this.db.collection('schools').find({}).sort({ _orderIdx: 1 }).toArray(),
      this.db.collection('branches').find({}).sort({ _orderIdx: 1 }).toArray(),
      this.db.collection('devices').find({}).toArray(),
      this.db.collection('commands').find({}).sort({ _orderIdx: 1 }).toArray(),
      this.db.collection('audit_logs').find({}).sort({ _orderIdx: 1 }).toArray(),
      this.db.collection('system_events').find({}).sort({ _orderIdx: 1 }).toArray()
    ]);

    const stripMetaFields = (doc) => {
      const copy = { ...doc };
      delete copy._id;
      delete copy._orderIdx;
      delete copy._mapKey;
      delete copy.kind;
      return copy;
    };

    const sessionsObj = {};
    for (const s of sessionsArr) {
      if (!s || !s._id) continue;
      sessionsObj[String(s._id)] = stripMetaFields(s);
    }

    const devicesObj = {};
    for (const d of devicesArr) {
      if (!d || !d._id) continue;
      const k = String(d._mapKey || d.deviceId || d._id);
      const cleaned = stripMetaFields(d);
      if (!cleaned.deviceId) cleaned.deviceId = String(d._id);
      if (!Array.isArray(cleaned.pendingCommands)) cleaned.pendingCommands = [];
      devicesObj[k] = cleaned;
    }

    const acksObj = {};
    if (Array.isArray(meta.acksEntries)) {
      for (const pair of meta.acksEntries) {
        if (Array.isArray(pair) && pair.length >= 2 && pair[0]) {
          acksObj[String(pair[0])] = pair[1];
        }
      }
    }

    const fleetEvents = [];
    const serverErrors = [];
    for (const ev of sysEvents) {
      if (!ev) continue;
      if (ev.kind === 'server_error') serverErrors.push(stripMetaFields(ev));
      else fleetEvents.push(stripMetaFields(ev));
    }

    return {
      schemaVersion: meta.schemaVersion || 2,
      createdAtMs: meta.createdAtMs || Date.now(),
      admin: meta.admin || {},
      settings: meta.settings || {},
      acks: acksObj,
      users: users.map(stripMetaFields),
      sessions: sessionsObj,
      zones: zones.map(stripMetaFields),
      provinces: provinces.map(stripMetaFields),
      wards: wards.map(stripMetaFields),
      schools: schools.map(stripMetaFields),
      branches: branches.map(stripMetaFields),
      devices: devicesObj,
      commands: commands.map(stripMetaFields),
      audit: auditLogs.map(stripMetaFields),
      fleetEvents,
      serverErrors
    };
  }

  seedHashBaseline(encryptedSnapshot) {
    const colDocs = this.buildCollectionDocuments(encryptedSnapshot);
    this.syncedHashesByCol.clear();
    for (const colName of COLLECTION_NAMES) {
      const m = new Map();
      for (const doc of (colDocs[colName] || [])) {
        m.set(String(doc._id), fastDocHash(doc));
      }
      this.syncedHashesByCol.set(colName, m);
    }
  }

  async connectAndHydrate({ uri, dbName, currentEncryptedSnapshot, forceFullPush = false }) {
    this.enabled = true;
    this.uri = String(uri || 'mongodb://127.0.0.1:27017/cmis').trim() || 'mongodb://127.0.0.1:27017/cmis';
    this.dbName = String(dbName || extractDbNameFromUri(this.uri, 'cmis')).trim() || 'cmis';
    if (!MongoClient) {
      this.connected = false;
      this.lastError = 'Chưa cài đặt gói driver `mongodb` (chạy `npm install mongodb`).';
      return { ok: false, error: this.lastError };
    }

    this.connecting = true;
    try {
      await this.ensureLocalMongodIfNeeded(this.uri);
      if (this.client) {
        try { await this.client.close(); } catch (_) {}
        this.client = null;
        this.db = null;
      }

      const client = new MongoClient(this.uri, {
        maxPoolSize: 16,
        minPoolSize: 1,
        serverSelectionTimeoutMS: 4500,
        connectTimeoutMS: 4500,
        socketTimeoutMS: 20000
      });
      const t0 = Date.now();
      await client.connect();
      const dbInst = client.db(this.dbName);
      await dbInst.command({ ping: 1 });
      this.pingMs = Math.max(1, Date.now() - t0);

      try {
        const bi = await dbInst.admin().command({ buildInfo: 1 });
        if (bi && bi.version) this.mongoVersion = String(bi.version);
      } catch (_) {}

      this.client = client;
      this.db = dbInst;
      this.connected = true;
      this.lastError = '';

      await this.ensureIndexes();

      if (!forceFullPush) {
        const existingDb = await this.readAllCollectionsIntoDbObject();
        if (existingDb) {
          this.seedHashBaseline(existingDb);
          this.lastSyncedAtMs = Date.now();
          await this.refreshStats();
          return {
            ok: true,
            hydratedFromMongo: true,
            migratedToMongo: false,
            parsedDb: existingDb
          };
        }
      }

      // Database MongoDB mới tinh (hoặc yêu cầu đẩy toàn bộ) -> Tự động nạp 100% dữ liệu hiện có lên 12 Collections!
      this.syncedHashesByCol.clear();
      await this.syncSnapshotNow(currentEncryptedSnapshot, true);
      await this.refreshStats();
      return {
        ok: true,
        hydratedFromMongo: false,
        migratedToMongo: true,
        parsedDb: null
      };
    } catch (err) {
      this.connected = false;
      this.lastError = err && err.message ? err.message : String(err);
      return { ok: false, error: this.lastError };
    } finally {
      this.connecting = false;
    }
  }

  async syncSnapshotNow(encryptedSnapshot, fullReplace = false) {
    if (!this.enabled || !this.connected || !this.db || !encryptedSnapshot) return false;
    if (this._syncInFlight) {
      this._pendingSnapshot = { snap: encryptedSnapshot, fullReplace };
      return true;
    }
    this._syncInFlight = true;
    try {
      const colDocs = this.buildCollectionDocuments(encryptedSnapshot);
      if (fullReplace) this.syncedHashesByCol.clear();

      const tasks = [];
      let opsExecuted = 0;

      for (const colName of COLLECTION_NAMES) {
        const docs = colDocs[colName] || [];
        let prevMap = this.syncedHashesByCol.get(colName);
        if (!prevMap) {
          prevMap = new Map();
          this.syncedHashesByCol.set(colName, prevMap);
        }
        const nextMap = new Map();
        const bulkOps = [];

        for (const doc of docs) {
          const id = String(doc._id);
          const h = fastDocHash(doc);
          nextMap.set(id, h);
          if (fullReplace || prevMap.get(id) !== h) {
            bulkOps.push({
              replaceOne: {
                filter: { _id: id },
                replacement: doc,
                upsert: true
              }
            });
          }
        }

        const deletedIds = [];
        for (const oldId of prevMap.keys()) {
          if (!nextMap.has(oldId)) deletedIds.push(oldId);
        }
        if (deletedIds.length > 0) {
          bulkOps.push({
            deleteMany: { filter: { _id: { $in: deletedIds } } }
          });
        } else if (fullReplace && docs.length > 0) {
          bulkOps.push({
            deleteMany: { filter: { _id: { $nin: docs.map((d) => String(d._id)) } } }
          });
        } else if (fullReplace && docs.length === 0) {
          bulkOps.push({ deleteMany: { filter: {} } });
        }

        if (bulkOps.length > 0) {
          opsExecuted += bulkOps.length;
          const col = this.db.collection(colName);
          tasks.push(
            col.bulkWrite(bulkOps, { ordered: false }).then(() => {
              this.syncedHashesByCol.set(colName, nextMap);
            })
          );
        }
      }

      if (tasks.length > 0) {
        await Promise.all(tasks);
        this.totalWrites += opsExecuted;
      }
      this.lastSyncedAtMs = Date.now();
      this.lastError = '';
      return true;
    } catch (err) {
      this.lastError = err && err.message ? err.message : String(err);
      return false;
    } finally {
      this._syncInFlight = false;
      if (this._pendingSnapshot) {
        const next = this._pendingSnapshot;
        this._pendingSnapshot = null;
        this.syncSnapshotNow(next.snap, next.fullReplace).catch(() => {});
      }
    }
  }

  async refreshStats() {
    if (!this.connected || !this.db) return this.cachedStats;
    try {
      const t0 = Date.now();
      const stats = await this.db.command({ dbStats: 1, scale: 1024 });
      this.pingMs = Math.max(1, Date.now() - t0);
      const counts = await Promise.all(
        COLLECTION_NAMES.map(async (name) => [name, await this.db.collection(name).estimatedDocumentCount()])
      );
      const colMap = {};
      let totalDocs = 0;
      for (const [k, c] of counts) {
        colMap[k] = Number(c) || 0;
        totalDocs += colMap[k];
      }
      this.cachedStats = {
        storageSizeKb: Math.round((Number(stats.storageSize) || 0) * 10) / 10,
        dataSizeKb: Math.round((Number(stats.dataSize) || 0) * 10) / 10,
        totalDocuments: totalDocs,
        collections: colMap,
        refreshedAtMs: Date.now()
      };
    } catch (err) {
      this.lastError = err && err.message ? err.message : String(err);
    }
    return this.cachedStats;
  }

  async testCandidateConnection(uri, dbName) {
    if (!MongoClient) {
      return { ok: false, message: 'Chưa cài đặt driver `mongodb`.' };
    }
    const cleanUri = String(uri || '').trim();
    if (!/^mongodb(?:\+srv)?:\/\//i.test(cleanUri)) {
      return { ok: false, message: 'MongoDB URI phải bắt đầu bằng mongodb:// hoặc mongodb+srv://' };
    }
    const targetDb = String(dbName || extractDbNameFromUri(cleanUri, 'cmis')).trim() || 'cmis';
    await this.ensureLocalMongodIfNeeded(cleanUri);
    let tmpClient = null;
    try {
      tmpClient = new MongoClient(cleanUri, {
        maxPoolSize: 2,
        serverSelectionTimeoutMS: 4500,
        connectTimeoutMS: 4500
      });
      const t0 = Date.now();
      await tmpClient.connect();
      const d = tmpClient.db(targetDb);
      await d.command({ ping: 1 });
      const pingMs = Math.max(1, Date.now() - t0);
      let ver = '';
      try {
        const bi = await d.admin().command({ buildInfo: 1 });
        if (bi && bi.version) ver = String(bi.version);
      } catch (_) {}
      return {
        ok: true,
        pingMs,
        mongoVersion: ver,
        dbName: targetDb,
        maskedUri: maskMongoUri(cleanUri),
        message: `Kết nối MongoDB${ver ? ' v' + ver : ''} thành công (DB: ${targetDb} · độ trễ ${pingMs}ms)!`
      };
    } catch (err) {
      return { ok: false, message: `Không kết nối được MongoDB: ${err && err.message ? err.message : err}` };
    } finally {
      if (tmpClient) {
        try { await tmpClient.close(); } catch (_) {}
      }
    }
  }

  async close() {
    this.connected = false;
    if (this.client) {
      const c = this.client;
      this.client = null;
      this.db = null;
      try { await c.close(); } catch (_) {}
    }
  }

  getPublicSnapshot() {
    const hasCreds = hasCredentialsInMongoUri(this.uri);
    const lastText = this.lastSyncedAtMs
      ? new Date(this.lastSyncedAtMs).toLocaleTimeString('vi-VN', { hour12: false })
      : '';
    return {
      enabled: this.enabled,
      connected: this.connected,
      driverInstalled: Boolean(MongoClient),
      mongoVersion: this.mongoVersion || '',
      localMongodManaged: this.localMongodManaged,
      maskedUri: maskMongoUri(this.uri || 'mongodb://127.0.0.1:27017/cmis'),
      editableUri: hasCreds ? '' : (this.uri || 'mongodb://127.0.0.1:27017/cmis'),
      hasCredentialsInUri: hasCreds,
      dbName: this.dbName || 'cmis',
      pingMs: this.pingMs || 0,
      collectionCount: COLLECTION_NAMES.length,
      totalDocuments: this.cachedStats.totalDocuments || 0,
      dataSizeKb: this.cachedStats.dataSizeKb || 0,
      storageSizeKb: this.cachedStats.storageSizeKb || 0,
      collections: this.cachedStats.collections || {},
      totalWrites: this.totalWrites || 0,
      lastSyncedAtMs: this.lastSyncedAtMs || 0,
      lastSyncedText: lastText,
      lastError: this.lastError || ''
    };
  }
}

module.exports = {
  CmisMongoStore,
  COLLECTION_NAMES,
  maskMongoUri,
  extractDbNameFromUri,
  locateMongodBinary,
  mergeLegacySnapshotsIntoDb
};
