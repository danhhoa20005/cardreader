#!/usr/bin/env node
'use strict';
/**
 * npm test — chạy tuần tự toàn bộ bộ E2E trong tests/e2e (mỗi file 1 tiến trình riêng).
 * - Thoát mã 1 nếu có bất kỳ file nào FAIL (GitHub Actions dùng để chặn bản lỗi khỏi kênh server-stable).
 * - In tổng kết PASS / FAIL / NOT_RUN. NOT_RUN chỉ áp dụng cho kiểm tra xuyên repo Android khi thiếu mã nguồn.
 * - Lọc theo tên: `npm test -- v402 v403`.
 */
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const E2E_DIR = path.join(__dirname, 'e2e');
const filters = process.argv.slice(2).filter(Boolean);
const files = fs.readdirSync(E2E_DIR)
  .filter((f) => /^e2e-.*\.js$/.test(f))
  .filter((f) => !filters.length || filters.some((k) => f.includes(k)))
  .sort();

if (!files.length) {
  console.error('Không tìm thấy file E2E nào khớp bộ lọc.');
  process.exit(1);
}

const results = [];
const t0 = Date.now();
for (const f of files) {
  const started = Date.now();
  const r = spawnSync(process.execPath, [path.join(E2E_DIR, f)], {
    cwd: path.resolve(__dirname, '..'),
    encoding: 'utf8',
    env: {
      ...process.env,
      HOST: '127.0.0.1',
      CR_SKIP_AUTOSTART_TUNNEL: '1',
      CR_DISABLE_UDP_BEACON: '1',
      CR_DISABLE_MDNS: '1'
    },
    timeout: 6 * 60 * 1000,
    maxBuffer: 64 * 1024 * 1024
  });
  const out = (r.stdout || '') + (r.stderr || '');
  const notRun = (out.match(/\[NOT_RUN\][^\n]*/g) || []);
  const ok = r.status === 0 && !r.error;
  const secs = ((Date.now() - started) / 1000).toFixed(1);
  results.push({ f, ok, notRun, secs });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${f}  (${secs}s)${notRun.length ? `  [NOT_RUN x${notRun.length}]` : ''}`);
  if (!ok) {
    const tail = out.split('\n').slice(-40).join('\n');
    console.log('------ log (40 dòng cuối) ------\n' + tail + (r.error ? '\n' + r.error.message : '') + '\n--------------------------------');
  }
}

const failed = results.filter((x) => !x.ok);
const notRunAll = results.flatMap((x) => x.notRun.map((m) => `${x.f}: ${m}`));
console.log('\n================ TỔNG KẾT E2E ================');
console.log(`PASS: ${results.length - failed.length}/${results.length}   FAIL: ${failed.length}   NOT_RUN (phần xuyên repo): ${notRunAll.length}   Thời gian: ${((Date.now() - t0) / 1000).toFixed(1)}s`);
if (notRunAll.length) notRunAll.forEach((m) => console.log('  ' + m));
if (failed.length) {
  console.log('FAIL: ' + failed.map((x) => x.f).join(', '));
  process.exit(1);
}
