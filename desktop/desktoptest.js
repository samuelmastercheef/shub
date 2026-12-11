// Test phần lõi app desktop (không cần Electron): node desktoptest.js
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const assert = require('assert');
const core = require('./lib/core');
const { bannerScript } = require('./lib/banner');

let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; console.log('  ✓ ' + m); };
const T = fs.mkdtempSync(path.join(os.tmpdir(), 'socin-desktop-'));

(async () => {
  // serverDir
  ok(core.serverDir({ isPackaged: true, resourcesPath: '/R', here: '/x/desktop' }) === path.join('/R', 'server'), 'bản cài: server ở Resources/server');
  ok(core.serverDir({ isPackaged: false, resourcesPath: '/R', here: path.join(__dirname) }) === path.resolve(__dirname, '..'), 'chạy từ mã nguồn: server ở thư mục cha');

  // ensureConfig
  const ud = path.join(T, 'ud-win');
  const f = core.ensureConfig({ userData: ud, srvDir: path.resolve(__dirname, '..'), platform: 'win32' });
  const c = JSON.parse(fs.readFileSync(f, 'utf8'));
  ok(c.port === 4777 && c.workspace === '~/TestHubWorkspace', 'config mặc định: cổng 4777, workspace chung với start.command');
  ok(!c.apps.some((a) => /^open -a/.test(a.command || '')), 'Windows: bỏ app "open -a" của Mac');
  ok(c.apps.some((a) => a.id === 'vps'), 'giữ công cụ nội bộ');
  if (process.platform !== 'win32') ok((fs.statSync(f).mode & 0o777) === 0o600, 'config.json mode 600 (có thể chứa token)');
  fs.writeFileSync(f, JSON.stringify({ port: 5000 }));
  core.ensureConfig({ userData: ud, srvDir: path.resolve(__dirname, '..'), platform: 'win32' });
  ok(core.readConfig(f).port === 5000, 'không ghi đè config đã có');
  const fm = core.ensureConfig({ userData: path.join(T, 'ud-mac'), srvDir: path.resolve(__dirname, '..'), platform: 'darwin' });
  ok(core.readConfig(fm).apps.some((a) => a.id === 'clean'), 'macOS: giữ app "open -a"');

  // augmentPath
  const p = core.augmentPath({ platform: 'darwin', current: '/usr/bin:/bin', shellPath: '/Users/a/.nvm/bin:/usr/bin', home: '/Users/a' }).split(':');
  ok(p[0] === '/Users/a/.nvm/bin' && p.includes('/opt/homebrew/bin') && p.includes('/usr/local/bin'), 'PATH Mac: shell đăng nhập + Homebrew');
  ok(new Set(p).size === p.length, 'PATH không trùng');
  ok(core.augmentPath({ platform: 'win32', current: 'C:\\a;C:\\b' }) === 'C:\\a;C:\\b', 'PATH Windows giữ nguyên');

  // Linux autostart
  const home = path.join(T, 'home');
  const af = core.setLinuxAutostart(true, { home, exec: '/opt/Socin Studio/socin-studio' });
  const txt = fs.readFileSync(af, 'utf8');
  ok(/Exec="\/opt\/Socin Studio\/socin-studio" --hidden/.test(txt) && core.linuxAutostartOn(home), 'Linux: tạo autostart .desktop, chạy ẩn');
  core.setLinuxAutostart(false, { home, exec: 'x' });
  ok(!core.linuxAutostartOn(home), 'Linux: tắt autostart xoá file');

  // shouldRestart
  let h = []; let r;
  for (let i = 0; i < 5; i++) { r = core.shouldRestart(h, 1000 + i); h = r.history; ok(r.ok, `chạy lại server lần ${i + 1}`); }
  r = core.shouldRestart(h, 1010); ok(!r.ok, 'quá 5 lần trong 2 phút: dừng chạy lại');
  ok(core.shouldRestart(h, 1000 + 200000).ok, 'sau 2 phút lại cho chạy lại');

  // prefs
  const pf = path.join(T, 'p', 'desktop.json');
  let pr = core.loadPrefs(pf); ok(pr.firstRun && pr.openAtLogin, 'lần đầu: bật mở cùng máy');
  pr.firstRun = false; pr.skipVersion = '1.2.0'; core.savePrefs(pf, pr);
  pr = core.loadPrefs(pf); ok(!pr.firstRun && pr.skipVersion === '1.2.0', 'lưu tuỳ chọn');

  // stationLabel, releasePage
  ok(core.stationLabel(null).includes('khởi động') && core.stationLabel({ paired: false }).includes('chưa ghép') && core.stationLabel({ paired: true, enabled: true, connected: true, user: 'lucid' }).includes('lucid'), 'nhãn trạng thái máy trạm');
  ok(core.releasePage([{ provider: 'github', owner: 'o', repo: 'r' }]) === 'https://github.com/o/r/releases/latest', 'trang tải bản cài');

  // banner
  ok(bannerScript({ phase: 'available', version: '1.1.0', current: '1.0.0' }).includes('Cập nhật'), 'dải báo cập nhật có nút Cập nhật');
  ok(!bannerScript({ phase: 'available', version: '<img src=x onerror=alert(1)>', current: '1' }).includes('<img'), 'dải báo thoát HTML');
  ok(bannerScript({ phase: 'none' }).includes('remove'), 'không có bản mới: gỡ dải báo');

  // Bản cài phải chép đủ các thư mục server cần (thêm thư mục mới ở gốc repo thì thêm vào extraResources)
  const filter = require('./package.json').build.extraResources[0].filter;
  const dirs = fs.readdirSync(path.join(__dirname, '..'), { withFileTypes: true }).filter((e) => e.isDirectory() && !e.name.startsWith('.') && !['desktop', 'node_modules'].includes(e.name)).map((e) => e.name);
  ok(dirs.every((d) => filter.includes(d + '/**')), 'bản cài chép đủ thư mục: ' + dirs.join(', '));

  // api + probeStudio với server giả
  let seenOrigin = 'x';
  const srv = http.createServer((q, s) => { seenOrigin = q.headers.origin; s.setHeader('content-type', 'application/json'); s.end(q.url === '/api/env' ? JSON.stringify({ workspace: '/w' }) : '{}'); });
  await new Promise((res) => srv.listen(0, '127.0.0.1', res));
  const port = srv.address().port;
  ok(await core.probeStudio(port), 'nhận ra Socin Studio đang chạy');
  ok(seenOrigin === undefined, 'gọi API local không gửi Origin');
  ok((await core.probeStudio(port, true)).workspace === '/w', 'probeStudio(withEnv) trả về workspace của bản đang chạy');
  const uw = path.join(T, 'uiws'); fs.mkdirSync(path.join(uw, 'socin-studio'), { recursive: true });
  ok(core.readUiKey(uw) === '' && core.readUiKey('') === '', 'chưa có mã giao diện: chuỗi rỗng');
  fs.writeFileSync(path.join(uw, 'socin-studio', 'ui-key'), 'A'.repeat(43) + '\n'); ok(core.readUiKey(uw) === 'A'.repeat(43), 'đọc mã giao diện của workspace');
  fs.writeFileSync(path.join(uw, 'socin-studio', 'ui-key'), 'ngắn'); ok(core.readUiKey(uw) === '', 'mã giao diện sai dạng thì bỏ qua');
  srv.close();
  ok(!(await core.probeStudio(port)), 'cổng trống: không có Studio');

  // server.js báo cổng qua IPC khi chạy dưới app desktop
  const { fork } = require('child_process');
  const cfgFile = path.join(T, 'srv.json'); fs.writeFileSync(cfgFile, JSON.stringify({ port: 4791, workspace: path.join(T, 'ws') }));
  const ch = fork(path.join(__dirname, '..', 'server.js'), [], { cwd: path.join(__dirname, '..'), stdio: ['ignore', 'ignore', 'ignore', 'ipc'], env: { ...process.env, SHUB_CONFIG: cfgFile, SHUB_NO_TIMER: '1', SHUB_NO_SGAME_BOOT: '1', HOME: T, ELECTRON_RUN_AS_NODE: '1' } });
  const m = await new Promise((res) => { const t = setTimeout(() => res(null), 15000); ch.on('message', (x) => { clearTimeout(t); res(x); }); });
  ok(m && m.type === 'listening' && m.port >= 4791, 'server.js gửi {type:"listening", port} cho app');
  ok(m && m.uiKey && m.uiKey === core.readUiKey(path.join(T, 'ws')), 'server.js gửi kèm mã giao diện, khớp tệp ui-key');
  const st = await core.api(m.port, 'GET', '/api/station/status');
  ok(st.status === 200 && st.json && st.json.paired === false, 'đọc trạng thái máy trạm qua API');
  ch.kill();

  console.log(`\nDesktop: ${n} kiểm tra đạt`);
  fs.rmSync(T, { recursive: true, force: true });
})().catch((e) => { console.error(e); process.exit(1); });
