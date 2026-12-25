'use strict';
const __env = require('./_env');
/**
 * v4.6.0 — Kiểm chứng Sơ đồ Mạng LAN, Cây Bezier 3 Trục (Vùng/Trường/Địa bàn), Cây Đơn vị & Bộ 8 Hình Minh họa Chuẩn Vector:
 *  1. Đủ 8 tệp hình minh họa vector trong `frontend/public/illustrations/*.svg` (0 emoji, chuẩn SVG),
 *     được phục vụ trực tiếp trên cùng cổng Backend + Frontend (:5008) và đóng gói đầy đủ trong `Server_TrungTam.zip`.
 *  2. Sơ đồ LAN (`buildVisualSvgLanTopoHtml`): gắn hình minh họa Máy chủ, Switch LAN, Trạm TV Box (hoặc ảnh chụp màn TV thật),
 *     Đầu đọc RFID USB & Máy Khuôn mặt/Vân tay + nút xem Hình minh họa đấu nối chuẩn & Tải sơ đồ (.svg).
 *  3. Cây Bezier (`renderCmisMapTab` & `renderCmisBezierTreeGraph`): hỗ trợ đủ 3 trục (`Theo Trường`, `Theo Vùng`, `Tỉnh › Xã`),
 *     hình minh họa trên từng nút `.cmis-gnode`, tải sơ đồ nhánh (.svg) & ghim nhanh tọa độ GPS Tỉnh/Thành 1 chạm trên Bản đồ.
 *  4. Sơ đồ Kiến trúc chuẩn giao diện Sáng mặc định + đường gióng nhánh cây `.std-tree-children` + luồng trực quan 4 bước Vùng quản lý (`#uxRgVisualFlowCard`) + sơ đồ đấu nối trong Hướng dẫn (`#uxGuideWiringBanner`).
 */
const assert = require('assert');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const vm = require('vm');
const { execFileSync, spawn } = require('child_process');

const SERVER_JS = path.join(__env.SERVER_DIR, 'cardreader-central-server.js');

let baseSrc = fs.readFileSync(path.join(__dirname, 'e2e-v400-frontend-dom-runtime.js'), 'utf8');
baseSrc = baseSrc.slice(0, baseSrc.indexOf('(async () => {'));
baseSrc = baseSrc.replace(
  "if (k === 'hidden') child.hidden = true;",
  "if (k === 'hidden') child.hidden = true; else if (k === 'checked') { child.checked = true; child.setAttribute(k, v); }"
);
const mod = { exports: {} };
new Function('require', 'module', 'exports', '__dirname', baseSrc + '\nmodule.exports = { createSandbox, MiniElement, buildBundles };')(require, mod, mod.exports, __dirname);
const { createSandbox, buildBundles } = mod.exports;

const ILLUSTRATIONS = [
  'security-shield-2fa.svg',
  'server-cloud.svg',
  'lan-switch.svg',
  'tvbox-kiosk.svg',
  'scanner-usb-rfid.svg',
  'scanner-face-fp.svg',
  'unit-zone-province.svg',
  'unit-school-campus.svg'
];

function httpGet(port, urlPath) {
  return new Promise((resolve, reject) => {
    const r = http.get({ hostname: '127.0.0.1', port, path: urlPath, timeout: 5000 }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({
        status: res.statusCode,
        headers: res.headers,
        text: Buffer.concat(chunks).toString('utf8')
      }));
    });
    r.on('error', reject);
    r.on('timeout', () => r.destroy(new Error('timeout')));
  });
}

(async () => {
  const emojiRe = /[\p{Extended_Pictographic}\u2600-\u27BF]/gu;

  // 1. Kiểm tra đủ 8 tệp hình minh họa vector trên đĩa
  for (const name of ILLUSTRATIONS) {
    const fp = path.join(__env.SERVER_DIR, 'frontend', 'public', 'illustrations', name);
    assert.ok(fs.existsSync(fp), 'Thiếu tệp hình minh họa: ' + name);
    const svg = fs.readFileSync(fp, 'utf8');
    assert.ok(svg.includes('<svg') && svg.includes('xmlns="http://www.w3.org/2000/svg"'), 'SVG không hợp lệ: ' + name);
    assert.strictEqual((svg.match(emojiRe) || []).length, 0, 'Hình minh họa không được chứa emoji: ' + name);
  }

  // 2. Kiểm tra mã nguồn Sơ đồ & Cây đơn vị trong portal-core.js và cmis-ux.css/js
  const coreJs = fs.readFileSync(path.join(__env.SERVER_DIR, 'frontend', 'core', 'portal-core.js'), 'utf8');
  const { css, js } = buildBundles();
  assert.strictEqual((css.match(emojiRe) || []).length, 0);
  assert.strictEqual((js.match(emojiRe) || []).length, 0);
  assert.ok(!/<svg[\s>]/i.test(js), 'Module UX không được chèn thẻ <svg> trực tiếp');

  assert.ok(coreJs.includes('data-export-topo-svg="1"') && coreJs.includes('data-open-wiring-illu="1"'), 'Sơ đồ LAN phải có thanh tải sơ đồ .svg & xem hình đấu nối chuẩn');
  assert.ok(coreJs.includes('data-map-axis="ZONE"') && coreJs.includes('btnGraphExportSvg'), 'Cây Bezier phải hỗ trợ trục Theo Vùng & xuất file .svg');
  assert.ok(coreJs.includes('btnQuickPinBranchProvGps'), 'Bản đồ phân hiệu phải hỗ trợ ghim nhanh tọa độ GPS Tỉnh/Thành 1 chạm');
  assert.ok(!coreJs.includes('wiring-guide-banner.svg') && coreJs.includes('fill="#EFF6FF"'), 'Sơ đồ Kiến trúc phải gỡ bỏ poster giả wiring-guide-banner.svg và tương thích giao diện Sáng');
  assert.ok(css.includes('.std-tree-children') && css.includes('.ux-rg-flow-strip'), 'CSS phải có đường gióng cây phân cấp & luồng trực quan Vùng quản lý');

  // 3. Kiểm tra hiển thị luồng trực quan 4 bước trên Vùng quản lý (#uxRgVisualFlowCard)
  const adm = createSandbox('?ui=v4', 'admin');
  if (!adm.core.state.overview.cmisUnits) adm.core.state.overview.cmisUnits = { provinces: [], wards: [], schools: [], branches: [] };
  adm.core.state.overview.cmisUnits.zones = [
    {
      id: 'zn_1',
      name: 'Vùng Miền Bắc',
      code: 'MB',
      color: '#2563eb',
      provinceIds: ['pr_1'],
      provinceNames: ['Hà Nội'],
      wardIds: [],
      managers: [{ id: 'u1', name: 'KTV Bắc', role: 'operator' }],
      stats: { schools: 2, branches: 3, boxTotal: 5, boxOn: 5, scanTotal: 8, scanOk: 8, status: 'ok' }
    }
  ];
  new vm.Script(js, { filename: 'cmis-ux.js' }).runInContext(adm.sandbox);
  const UX = adm.sandbox.window.__CMIS_UX__;
  UX.navigate('zones');
  adm.core.renderAll();
  const rgDetail = adm.doc.getElementById('uxRgDetail');
  assert.ok(rgDetail && rgDetail.innerHTML.includes('uxRgVisualFlowCard') && rgDetail.innerHTML.includes('unit-zone-province.svg'), 'Chi tiết Vùng phải hiển thị sơ đồ luồng trực quan 4 bước kèm hình minh họa');

  // 4. Đóng gói ZIP -> Giải nén thư mục độc lập -> Chạy Server (Backend kẹp Frontend chung 1 cổng) -> Phục vụ đủ 8 hình minh họa 200 OK
  const tmpWork = fs.mkdtempSync(path.join(os.tmpdir(), 'cmis-v460-zip-'));
  const zipOut = path.join(tmpWork, 'Server_TrungTam.zip');
  const extDir = path.join(tmpWork, 'ext');
  fs.mkdirSync(extDir, { recursive: true });
  let proc = null;
  try {
    execFileSync(process.execPath, [path.join(__env.SERVER_DIR, 'backend', 'pack-release-zip.js'), `--out=${zipOut}`], {
      cwd: __env.SERVER_DIR,
      stdio: 'pipe',
      timeout: 30000
    });
    execFileSync('unzip', ['-q', zipOut, '-d', extDir]);
    const pkgDir = path.join(extDir, 'Server_TrungTam');
    assert.ok(fs.existsSync(path.join(pkgDir, 'server.bat')), 'ZIP phải có sẵn server.bat ở ngoài cùng');

    const port = 19300 + Math.floor(Math.random() * 500);
    proc = spawn(process.execPath, [path.join(pkgDir, 'backend', 'server.js')], {
      cwd: pkgDir,
      env: {
        ...process.env,
        PORT: String(port),
        HOST: '127.0.0.1',
        DATA_DIR: pkgDir,
        MONGODB_ENABLED: '0',
        CR_NO_SUPERVISOR: '1',
        CR_SKIP_AUTOSTART_TUNNEL: '1',
        CR_DISABLE_UDP_BEACON: '1',
        CR_DISABLE_MDNS: '1'
      },
      stdio: 'ignore'
    });
    let up = false;
    for (let i = 0; i < 80 && !up; i++) {
      try { up = (await httpGet(port, '/api/health')).status === 200; } catch (_) {}
      if (!up) await new Promise((r) => setTimeout(r, 100));
    }
    assert.ok(up, 'Server giải nén từ ZIP không khởi động được');

    const homeRes = await httpGet(port, '/');
    assert.strictEqual(homeRes.status, 200);
    assert.ok(homeRes.text.includes('data-theme="light"') && homeRes.text.includes(`v=${__env.EXPECTED_VERSION}-`), 'Backend phải phục vụ trực tiếp Frontend v4.6.0 trên cùng cổng');

    for (const name of ILLUSTRATIONS) {
      const illRes = await httpGet(port, '/frontend/public/illustrations/' + name);
      assert.strictEqual(illRes.status, 200, 'Backend phải phục vụ 200 OK cho hình minh họa ' + name);
      assert.ok(String(illRes.headers['content-type'] || '').includes('image/svg+xml'), 'Sai Content-Type SVG cho ' + name);
    }
  } finally {
    if (proc) {
      await new Promise((resolve) => {
        proc.once('exit', resolve);
        proc.kill('SIGTERM');
        setTimeout(() => { try { proc.kill('SIGKILL'); } catch (_) {} resolve(); }, 1200);
      });
    }
    fs.rmSync(tmpWork, { recursive: true, force: true });
  }

  console.log('[PASS] e2e-v460-illustrated-diagrams-trees: Đạt 100% Sơ đồ, Cây đơn vị, 8 hình minh họa & gói ZIP Backend+Frontend v4.6.0');
})().catch((err) => {
  console.error('[FAIL] e2e-v460-illustrated-diagrams-trees:', err);
  process.exit(1);
});
