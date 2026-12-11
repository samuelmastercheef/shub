// Test mã giao diện (uiauth.js): đường cần mã, đọc cookie/header, so mã, mở bằng ?k=, tạo tệp ui-key mode 600, lệnh `url`.
const fs = require('fs'); const os = require('os'); const path = require('path'); const { spawnSync } = require('child_process');
const U = require('./uiauth.js');
let pass = 0, fail = 0; const ok = (c, m) => { c ? pass++ : (fail++, console.log('FAIL', m)); if (c) console.log('ok  ', m); };
const T = fs.mkdtempSync(path.join(os.tmpdir(), 'uiauth-'));
try {
  ok(U.protectedPath('/api/ai/gateway', 'GET') && U.protectedPath('/api/ai/gateway/codex', 'POST') && U.protectedPath('/api/ai/gateway', 'POST'), 'cổng MCP: xem và đổi đều cần mã');
  ok(U.protectedPath('/api/ai/mcp/servers', 'POST') && U.protectedPath('/api/ai/mcp/toggle', 'POST') && U.protectedPath('/api/ai/mcp/remove', 'POST') && !U.protectedPath('/api/ai/mcp/servers', 'GET'), 'máy chủ MCP: thêm/bật tắt/gỡ cần mã, xem danh sách thì không');
  ok(!U.protectedPath('/api/ai/gatewayx', 'GET') && !U.protectedPath('/mcp', 'POST') && !U.protectedPath('/api/env', 'GET'), 'đường khác không đổi');
  const dir = path.join(T, 'ws', 'socin-studio');
  const k = U.loadKey(dir); const f = U.keyFile(dir);
  ok(/^[A-Za-z0-9_-]{43}$/.test(k) && (fs.statSync(f).mode & 0o777) === 0o600, 'tạo mã 32 byte, tệp mode 600');
  ok(U.loadKey(dir) === k, 'chạy lại giữ nguyên mã (cookie cũ vẫn dùng được)');
  fs.chmodSync(f, 0o644); U.loadKey(dir); ok((fs.statSync(f).mode & 0o777) === 0o600, 'tệp bị nới quyền thì đặt lại 600');
  fs.writeFileSync(f, 'ngan'); const k2 = U.loadKey(dir); ok(k2 !== 'ngan' && /^[A-Za-z0-9_-]{43}$/.test(k2), 'tệp hỏng thì tạo mã mới');
  ok(U.cookieOf('a=1; socin_ui=abc ; b=2') === 'abc' && U.cookieOf('socin_uix=1') === '' && U.cookieOf('') === '', 'đọc cookie socin_ui');
  ok(U.authorized({ cookie: 'socin_ui=' + k2 }, k2) && U.authorized({ 'x-socin-ui': k2 }, k2), 'cookie hoặc header đúng mã thì qua');
  ok(!U.authorized({}, k2) && !U.authorized({ cookie: 'socin_ui=' }, k2) && !U.authorized({ 'x-socin-ui': k2.slice(1) }, k2) && !U.authorized({ 'x-socin-ui': '' }, ''), 'thiếu, rỗng, sai mã thì chặn');
  ok(U.setCookie(k2) === `socin_ui=${k2}; Path=/; HttpOnly; SameSite=Strict; Max-Age=31536000`, 'cookie HttpOnly, SameSite=Strict');
  const L = (s) => U.fromLaunchUrl(new URL(s, 'http://x'), k2);
  ok(L('/?k=' + k2) === '/' && L('/code.html?k=' + k2 + '&a=1') === '/code.html?a=1', 'mở bằng ?k= đúng: trả địa chỉ sạch');
  ok(L('/?k=sai') === null && L('/') === null && L('/api/env?k=' + k2) === null && L('/mcp?k=' + k2) === null, 'sai mã, không mã, đường API: không đặt cookie');
  const cfg = path.join(T, 'c.json'); fs.writeFileSync(cfg, JSON.stringify({ workspace: path.join(T, 'ws') }));
  const out = spawnSync(process.execPath, [path.join(__dirname, 'uiauth.js'), 'url', '4790'], { env: { ...process.env, SHUB_CONFIG: cfg }, encoding: 'utf8' }).stdout;
  ok(out === 'http://127.0.0.1:4790/?k=' + k2, 'lệnh `node uiauth.js url <cổng>` cho start.command');
  fs.writeFileSync(cfg, JSON.stringify({ workspace: path.join(T, 'khong-co') }));
  ok(spawnSync(process.execPath, [path.join(__dirname, 'uiauth.js'), 'url', '4790'], { env: { ...process.env, SHUB_CONFIG: cfg }, encoding: 'utf8' }).stdout === 'http://127.0.0.1:4790/', 'chưa có mã: địa chỉ thường');
} finally { fs.rmSync(T, { recursive: true, force: true }); }
console.log(`\nuiauth: ${pass} đạt, ${fail} lỗi`); process.exit(fail ? 1 : 0);
