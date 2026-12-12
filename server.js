#!/usr/bin/env node
// Test Hub - server không phụ thuộc thư viện ngoài (chỉ cần Node 18+, git).
const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { spawn, spawnSync } = require('child_process');

const ROOT = __dirname; const STARTED = Date.now();
// Chạy trong app desktop (Electron, desktop/main.js): ELECTRON_RUN_AS_NODE chỉ dành cho tiến trình này.
// Bỏ khỏi môi trường để lệnh con (Socin Code, kiểm thử repo) không chạy nhầm app Electron khác ở chế độ Node;
// chỗ nào tự gọi lại process.execPath thì thêm lại biến này (NODE_RUN, zoom.js, socinai.js).
const NODE_RUN = process.versions.electron ? 'ELECTRON_RUN_AS_NODE=1 ' : '';
delete process.env.ELECTRON_RUN_AS_NODE;
const expand = (p) => p.replace(/^~(?=$|\/)/, os.homedir());
let cfg = { apps: null, port: 4777, workspace: '~/TestHubWorkspace', githubToken: '', owner: '', timeoutMinutes: 10 };
try { cfg = { ...cfg, ...JSON.parse(fs.readFileSync(process.env.SHUB_CONFIG || path.join(ROOT, 'config.json'), 'utf8')) }; } catch {}
cfg.githubToken = process.env.GITHUB_TOKEN || cfg.githubToken;
const DEFAULT_APPS = [
  { id: 'build', name: 'S Build Hub', icon: '🛠', type: 'web', titleMatch: 'Build Hub', url: '', startCommand: '', desc: 'Build app Mac / Win / Android / iOS từ repo GitHub' },
  { id: 'ci', name: 'Socin CI', icon: '🚦', type: 'internal', path: '/ci.html', desc: 'CI riêng thay GitHub Actions: tự chạy test mọi repo khi có commit/PR, báo xanh/đỏ lên GitHub, một token cho mọi repo' },
  { id: 'test', name: 'S Test Hub', icon: '🧪', type: 'internal', path: '/test.html', desc: 'Lint, build, test, bảo mật, giao diện cho repo GitHub' },
  { id: 'vps', name: 'S VPS', icon: '🖥', type: 'internal', path: '/vps.html', desc: 'Quản lý VPS: deploy từ GitHub, tự cập nhật, dọn rác tự động' },
  { id: 'github', name: 'S GitHub', icon: '🐙', type: 'internal', path: '/github.html', desc: 'Quản lý repo: tạo, public/private, thống kê' },
  { id: 'files', name: 'Kho file', icon: '🗂', type: 'internal', path: '/files.html', desc: 'File tải về, quản lý theo danh mục' },
  { id: 'claude', name: 'S Claude', icon: '✨', type: 'internal', path: '/claude.html', desc: 'Workflow agent, dọn cache, plugin, MCP, artifacts, dự án' },
  { id: 'creator', name: 'S Creator', icon: '🎬', type: 'internal', path: '/creator.html', desc: 'Tạo content, ảnh, video từ concept và đăng theo lịch qua Socin' },
  { id: 'zoom', name: 'S Zoom worker', icon: '🎥', type: 'internal', path: '/zoom.html', desc: 'Chạy zoom-worker cho Zoom giữ phòng của Socin ngay trên máy này' },
  { id: 'remote', name: 'S Remote', icon: '🖱', type: 'internal', path: '/remote.html', desc: 'Điều khiển máy Windows của bạn từ Mac này: bấm Kết nối là vào (RustDesk qua Tailscale)' },
  { id: 'sgame', name: 'S Game', icon: '🎮', type: 'internal', path: '/sgame.html', desc: 'Kiểm tra máy đủ công cụ làm game, dựng nhân vật 3D, video 3D chibi vinyl chưa; thiếu thì bấm là cài' },
  { id: 'browser', name: 'Trình duyệt Socin', icon: '🌐', type: 'internal', path: '/browser.html', desc: 'Tiện ích Chrome/Edge: AI đọc trang, bấm, điền form, lấy dữ liệu ra CSV theo lời bạn' },
  { id: 'skills', name: 'Skill & MCP', icon: '🧩', type: 'internal', path: '/skills.html', desc: 'Thư viện skill và lệnh MCP theo từng sản phẩm Socin: xem, tìm, bật tắt' },
  { id: 'xpub', name: 'S Xpub', icon: '🔑', type: 'internal', path: '/xpub.html', desc: 'Tạo cụm 12 từ, xpub và địa chỉ nạp USDT BEP20/TRC20 cho S Prime (offline), QR, in, gom tiền BEP20' },
  { id: 'chat', name: 'S Chat', icon: '💬', type: 'launch', command: 'open -a "S Chat"', desc: 'Chat Telegram đa tài khoản' },
  { id: 'vpn', name: 'S VPN', icon: '🔒', type: 'launch', command: 'open -a "S VPN"', desc: 'VPN riêng WireGuard' },
  { id: 'clean', name: 'S Clean', icon: '🧹', type: 'launch', command: 'open -a "S Clean"', desc: 'Dọn dẹp MacBook' },
  { id: 'terminal', name: 'S Terminal', icon: '⌨️', type: 'internal', path: '/terminal.html', desc: 'Terminal ngay trong Studio: nhiều phiên, menu lệnh nhanh, AI chạy lệnh khi bạn đồng ý' },
];
const APPS = Array.isArray(cfg.apps) && cfg.apps.length ? [...cfg.apps] : [...DEFAULT_APPS];
if (!APPS.some((a) => a.id === 'vps')) APPS.splice(2, 0, DEFAULT_APPS.find((a) => a.id === 'vps'));
if (!APPS.some((a) => a.id === 'ci')) { const i = APPS.findIndex((a) => a.id === 'test'); APPS.splice(i >= 0 ? i : 0, 0, DEFAULT_APPS.find((a) => a.id === 'ci')); }
for (const id of ['github', 'files', 'claude', 'creator', 'xpub', 'zoom', 'remote', 'sgame', 'browser', 'skills']) if (!APPS.some((a) => a.id === id)) { const i = APPS.findIndex((a) => a.id === 'vps'); APPS.splice(i >= 0 ? i + 1 : APPS.length, 0, DEFAULT_APPS.find((a) => a.id === id)); }
// App "Terminal Socin" riêng trên Mac đã thay bằng S Terminal trong Studio: đổi mục mặc định cũ (config.json chép từ bản trước) sang trang mới.
{ const i = APPS.findIndex((a) => a.id === 'terminal' && a.type === 'launch' && /Terminal Socin/.test(String(a.command || ''))); if (i >= 0) APPS[i] = DEFAULT_APPS.find((a) => a.id === 'terminal'); }
const appById = (id) => APPS.find((a) => a.id === id);
const WS = expand(cfg.workspace);
// Mã giao diện: chỉ giao diện Studio (mở từ app desktop/start.command) mới quản lý được cổng MCP, máy chủ MCP (uiauth.js)
const UiAuth = require('./uiauth');
const UI_KEY = UiAuth.loadKey(path.join(WS, 'socin-studio'));
const REPOS = path.join(WS, 'repos');
const REPORTS = path.join(WS, 'reports');
fs.mkdirSync(REPOS, { recursive: true });
fs.mkdirSync(REPORTS, { recursive: true });

const Sys = require('./syscmd');
const has = (bin) => !!Sys.whichBin(bin);
const safeName = (s) => String(s).replace(/[^a-zA-Z0-9._-]/g, '_');

// ---------- Danh sách repo ----------
async function listRepos() {
  if (cfg.githubToken) {
    const out = [];
    for (let page = 1; page <= 5; page++) {
      const r = await fetch(`https://api.github.com/user/repos?per_page=100&page=${page}&sort=pushed&affiliation=owner,collaborator`, {
        headers: { Authorization: `Bearer ${cfg.githubToken}`, 'User-Agent': 'test-hub', Accept: 'application/vnd.github+json' },
      });
      if (!r.ok) throw new Error('GitHub API lỗi ' + r.status + ' - kiểm tra githubToken');
      const j = await r.json();
      out.push(...j.map((x) => ({ name: x.full_name, url: x.clone_url, private: x.private, pushed: x.pushed_at })));
      if (j.length < 100) break;
    }
    return out;
  }
  if (has('gh')) {
    const r = spawnSync('gh', ['repo', 'list', ...(cfg.owner ? [String(cfg.owner)] : []), '--limit', '100', '--json', 'nameWithOwner,url,isPrivate,pushedAt'], { encoding: 'utf8' });
    if (r.status === 0) {
      return JSON.parse(r.stdout).map((x) => ({ name: x.nameWithOwner, url: x.url + '.git', private: x.isPrivate, pushed: x.pushedAt }));
    }
  }
  return [];
}

// ---------- Chạy lệnh có stream ----------
// cmd là mảng [chương trình, ...tham số]: chạy thẳng, không qua shell (dùng khi có dữ liệu từ ngoài như URL, nhánh).
// cmd là chuỗi: chỉ dùng cho lệnh cố định của Test Hub (npm/pnpm/pip/go), cần shell để chạy được npm.cmd trên Windows.
function run(cmd, cwd, emit, { timeoutMs = cfg.timeoutMinutes * 60000, env = {} } = {}) {
  return new Promise((resolve) => {
    const opt = { cwd, env: { ...process.env, CI: '1', FORCE_COLOR: '0', ...env }, detached: true };
    const p = Array.isArray(cmd) ? spawn(cmd[0], cmd.slice(1), opt) : spawn(cmd, { shell: true, ...opt });
    let out = '';
    const feed = (d) => { const s = d.toString(); out += s; emit(s); };
    p.stdout.on('data', feed); p.stderr.on('data', feed);
    const t = setTimeout(() => { emit('\n[Test Hub] Quá thời gian, dừng lệnh\n'); try { process.kill(-p.pid, 'SIGKILL'); } catch {} }, timeoutMs);
    p.on('close', (code) => { clearTimeout(t); resolve({ code: code ?? 1, out }); });
    p.on('error', (e) => { clearTimeout(t); resolve({ code: 1, out: out + String(e) }); });
  });
}

// ---------- Nhận diện dự án ----------
function detect(dir) {
  const f = (n) => fs.existsSync(path.join(dir, n));
  const types = [];
  let pkg = null;
  if (f('package.json')) { try { pkg = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')); } catch {} types.push('node'); }
  if (f('requirements.txt') || f('pyproject.toml') || f('setup.py')) types.push('python');
  if (f('go.mod')) types.push('go');
  const pm = f('pnpm-lock.yaml') ? 'pnpm' : f('yarn.lock') ? 'yarn' : f('bun.lockb') ? 'bun' : 'npm';
  return { types, pkg, pm, ts: f('tsconfig.json') };
}

// ---------- Quét secret ----------
const SECRET_RULES = [
  ['AWS Access Key', /AKIA[0-9A-Z]{16}/g],
  ['GitHub token', /gh[pousr]_[A-Za-z0-9]{36,}/g],
  ['Private key', /-----BEGIN (?:RSA |EC |OPENSSH |DSA )?PRIVATE KEY-----/g],
  ['Telegram bot token', /\b\d{8,10}:AA[A-Za-z0-9_-]{33}\b/g],
  ['Google API key', /AIza[0-9A-Za-z_-]{35}/g],
  ['Slack token', /xox[baprs]-[A-Za-z0-9-]{10,}/g],
  ['Stripe live key', /sk_live_[0-9a-zA-Z]{20,}/g],
  ['Gán khóa/mật khẩu cứng', /(?:api[_-]?key|secret|passwd|password|token)\s*[:=]\s*['"][A-Za-z0-9_\-\/+=]{16,}['"]/gi],
];
function scanSecrets(dir) {
  const skip = new Set(['node_modules', '.git', 'dist', 'build', '.next', 'vendor', 'venv', '.venv', 'coverage', '__pycache__']);
  const findings = [];
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      if (skip.has(e.name)) continue;
      const p = path.join(d, e.name);
      if (e.isDirectory()) { walk(p); continue; }
      if (!e.isFile()) continue;
      const rel = path.relative(dir, p);
      if (/^\.env(\.|$)/.test(e.name) && !/example|sample|template/.test(e.name))
        findings.push({ file: rel, line: 0, rule: 'File .env nằm trong repo', sample: '' });
      let st; try { st = fs.statSync(p); } catch { continue; }
      if (st.size > 1024 * 1024 || /\.(png|jpe?g|gif|ico|pdf|zip|woff2?|ttf|mp[34]|lock|map|min\.js)$/i.test(e.name)) continue;
      let txt; try { txt = fs.readFileSync(p, 'utf8'); } catch { continue; }
      if (txt.includes('\u0000')) continue;
      txt.split('\n').forEach((ln, i) => {
        if (ln.length > 2000) return;
        for (const [rule, re] of SECRET_RULES) {
          re.lastIndex = 0;
          const m = re.exec(ln);
          if (m) findings.push({ file: rel, line: i + 1, rule, sample: m[0].slice(0, 6) + '…' + m[0].slice(-3) });
        }
      });
    }
  };
  walk(dir);
  return findings;
}

// ---------- UI smoke test ----------
async function uiTest(dir, info, emit, reportDir) {
  const scripts = (info.pkg && info.pkg.scripts) || {};
  const start = ['preview', 'start', 'dev'].find((s) => scripts[s]);
  if (!start) return { status: 'skip', note: 'Không có script preview/start/dev' };
  emit(`[UI] Khởi động: ${info.pm} run ${start}\n`);
  const p = spawn(`${info.pm} run ${start}`, { shell: true, cwd: dir, env: { ...process.env, BROWSER: 'none', CI: '', PORT: '0' }, detached: true });
  let buf = '';
  let port = null;
  const onData = (d) => { buf += d.toString(); const m = buf.match(/https?:\/\/(?:localhost|127\.0\.0\.1|\[::1\]|0\.0\.0\.0):(\d{2,5})/); if (m && !port) port = m[1]; };
  p.stdout.on('data', onData); p.stderr.on('data', onData);
  const kill = () => { try { process.kill(-p.pid, 'SIGKILL'); } catch {} };
  try {
    for (let i = 0; i < 60 && !port; i++) await new Promise((r) => setTimeout(r, 1000));
    if (!port) { emit(buf.slice(-1500)); return { status: 'fail', note: 'Server không báo cổng sau 60 giây' }; }
    const url = `http://127.0.0.1:${port}/`;
    emit(`[UI] Server chạy tại ${url}\n`);
    let res;
    for (let i = 0; i < 20; i++) {
      try { res = await fetch(url); break; } catch { await new Promise((r) => setTimeout(r, 1000)); }
    }
    if (!res) return { status: 'fail', note: 'Không kết nối được ' + url };
    const html = await res.text();
    const issues = [];
    if (res.status >= 400) issues.push('HTTP ' + res.status);
    if (!/<title>[^<]+<\/title>/i.test(html)) issues.push('Thiếu thẻ <title>');
    let shot = null;
    let pw = null;
    try { pw = require('playwright'); } catch {}
    if (pw) {
      try {
        const br = await pw.chromium.launch();
        const pg = await br.newPage({ viewport: { width: 1280, height: 800 } });
        const errs = [];
        pg.on('console', (m) => { if (m.type() === 'error') errs.push('console: ' + m.text()); });
        pg.on('pageerror', (e) => errs.push('pageerror: ' + e.message));
        pg.on('requestfailed', (r) => errs.push('request lỗi: ' + r.url()));
        await pg.goto(url, { waitUntil: 'networkidle', timeout: 30000 });
        shot = 'screenshot.png';
        await pg.screenshot({ path: path.join(reportDir, shot), fullPage: true });
        await br.close();
        errs.slice(0, 20).forEach((e) => issues.push(e));
        emit('[UI] Đã chụp màn hình bằng Playwright\n');
      } catch (e) { emit('[UI] Playwright lỗi: ' + e.message + '\n'); issues.push('Playwright: ' + e.message.split('\n')[0]); }
    } else emit('[UI] Chưa cài Playwright, chỉ kiểm tra HTTP (chạy: npm i playwright && npx playwright install chromium)\n');
    return { status: issues.length ? 'fail' : 'pass', note: issues.join(' | ') || (pw ? 'Trang tải sạch, không lỗi console' : 'HTTP OK (chưa có Playwright)'), screenshot: shot };
  } finally { kill(); }
}

// ---------- Chạy toàn bộ kiểm tra ----------
const runs = new Map(); // id -> {log:[], clients:Set, done}
async function runChecks(repo, id, opts) {
  const R = runs.get(id);
  const emit = (s) => { R.log.push(s); R.clients.forEach((c) => c.write(`data: ${JSON.stringify({ t: 'log', s })}\n\n`)); };
  const step = (name, status, note) => { const e = { t: 'step', name, status, note: note || '' }; R.steps.push(e); R.clients.forEach((c) => c.write(`data: ${JSON.stringify(e)}\n\n`)); };
  const results = [];
  const record = (name, status, note, extra = {}) => { results.push({ name, status, note, ...extra }); step(name, status, note); };
  const reportDir = path.join(REPORTS, id);
  fs.mkdirSync(reportDir, { recursive: true });
  const started = Date.now();
  try {
    const dir = path.join(REPOS, safeName(repo.name));
    const url = repo.url.includes('github.com') && cfg.githubToken && !/^git@/.test(repo.url)
      ? repo.url.replace('https://', `https://x-access-token:${cfg.githubToken}@`) : repo.url;
    step('Tải mã nguồn', 'running');
    let r;
    if (fs.existsSync(path.join(dir, '.git'))) {
      // URL và nhánh đi dạng tham số riêng (không ghép vào chuỗi shell)
      for (const a of [['remote', 'set-url', 'origin', url], ['fetch', '--all', '--prune'], ['reset', '--hard', opts.branch ? 'origin/' + opts.branch : '@{u}'], ['clean', '-fdx', '-e', 'node_modules']]) { r = await run(['git', ...a], dir, emit); if (r.code !== 0) break; }
    } else {
      r = await run(['git', 'clone', '--depth', '50', ...(opts.branch ? ['-b', opts.branch] : []), '--', url, dir], REPOS, emit);
    }
    if (r.code !== 0) { record('Tải mã nguồn', 'fail', 'git lỗi, kiểm tra quyền truy cập repo'); return; }
    const head = String(spawnSync('git', ['log', '-1', '--pretty=%h %s'], { cwd: dir, encoding: 'utf8' }).stdout || '').trim();
    record('Tải mã nguồn', 'pass', head);

    const info = detect(dir);
    emit(`\n[Test Hub] Loại dự án: ${info.types.join(', ') || 'không rõ'}\n`);
    const checks = opts.checks;
    const scripts = (info.pkg && info.pkg.scripts) || {};
    const pm = info.pm;

    if (info.types.includes('node')) {
      const rr = (s) => (pm === 'npm' ? `npm run ${s}` : `${pm} run ${s}`);
      step('Cài thư viện', 'running');
      const inst = await run(pm === 'npm' ? (fs.existsSync(path.join(dir, 'package-lock.json')) ? 'npm ci --no-audit --no-fund' : 'npm install --no-audit --no-fund') : `${pm} install`, dir, emit);
      record('Cài thư viện', inst.code === 0 ? 'pass' : 'fail', inst.code === 0 ? '' : 'Cài thất bại');
      if (inst.code === 0) {
        if (checks.lint) {
          const s = ['lint', 'eslint'].find((x) => scripts[x]);
          if (!s) record('Lint', 'skip', 'Không có script lint');
          else { step('Lint', 'running'); const x = await run(rr(s), dir, emit); record('Lint', x.code === 0 ? 'pass' : 'fail', x.code === 0 ? '' : tail(x.out)); }
        }
        if (checks.typecheck) {
          const s = ['typecheck', 'type-check', 'tsc'].find((x) => scripts[x]);
          if (s) { step('Type-check', 'running'); const x = await run(rr(s), dir, emit); record('Type-check', x.code === 0 ? 'pass' : 'fail', x.code === 0 ? '' : tail(x.out)); }
          else if (info.ts) { step('Type-check', 'running'); const x = await run('npx --no-install tsc --noEmit', dir, emit); record('Type-check', x.code === 0 ? 'pass' : 'fail', x.code === 0 ? '' : tail(x.out)); }
          else record('Type-check', 'skip', 'Không dùng TypeScript');
        }
        if (checks.build) {
          if (!scripts.build) record('Build', 'skip', 'Không có script build');
          else { step('Build', 'running'); const x = await run(rr('build'), dir, emit); record('Build', x.code === 0 ? 'pass' : 'fail', x.code === 0 ? '' : tail(x.out)); }
        }
        if (checks.test) {
          if (!scripts.test || /no test specified/.test(scripts.test)) record('Unit/API test', 'skip', 'Chưa có test. Gợi ý: nhờ Claude viết test cho các route chính');
          else { step('Unit/API test', 'running'); const x = await run(rr('test'), dir, emit, { env: { CI: '1' } }); record('Unit/API test', x.code === 0 ? 'pass' : 'fail', x.code === 0 ? summarize(x.out) : tail(x.out)); }
        }
      }
    }
    if (info.types.includes('python') && checks.test) {
      step('Python test', 'running');
      const req = fs.existsSync(path.join(dir, 'requirements.txt')) ? 'pip install -q -r requirements.txt && ' : '';
      const x = await run(`python3 -m venv .thvenv && . .thvenv/bin/activate && ${req}pip install -q pytest && pytest -q`, dir, emit);
      record('Python test', x.code === 0 ? 'pass' : x.code === 5 ? 'skip' : 'fail', x.code === 5 ? 'Không có test' : tail(x.out));
    }
    if (info.types.includes('go') && checks.build) {
      step('Go vet + test', 'running');
      const x = await run('go vet ./... && go test ./...', dir, emit);
      record('Go vet + test', x.code === 0 ? 'pass' : 'fail', x.code === 0 ? '' : tail(x.out));
    }
    if (checks.security) {
      if (info.types.includes('node')) {
        step('Lỗ hổng thư viện (npm audit)', 'running');
        const x = await run(`${pm === 'npm' ? 'npm' : 'npm'} audit --json --omit=dev`, dir, () => {});
        try {
          const j = JSON.parse(x.out); const v = (j.metadata && j.metadata.vulnerabilities) || {};
          const bad = (v.high || 0) + (v.critical || 0);
          const note = `critical ${v.critical || 0}, high ${v.high || 0}, moderate ${v.moderate || 0}, low ${v.low || 0}`;
          record('Lỗ hổng thư viện (npm audit)', bad ? 'fail' : 'pass', note);
        } catch { record('Lỗ hổng thư viện (npm audit)', 'skip', 'Không chạy được npm audit (cần package-lock.json)'); }
      }
      step('Quét khóa bí mật', 'running');
      const f = scanSecrets(dir);
      record('Quét khóa bí mật', f.length ? 'fail' : 'pass', f.length ? `${f.length} chỗ nghi lộ khóa` : 'Không thấy khóa lộ', { findings: f.slice(0, 100) });
      f.slice(0, 30).forEach((x) => emit(`[SECRET] ${x.file}:${x.line} ${x.rule} ${x.sample}\n`));
    }
    if (checks.ui && info.types.includes('node')) {
      step('Test giao diện', 'running');
      const u = await uiTest(dir, info, emit, reportDir);
      record('Test giao diện', u.status, u.note, u.screenshot ? { screenshot: u.screenshot } : {});
    }
  } catch (e) {
    emit('\n[Test Hub] Lỗi: ' + (e.stack || e) + '\n');
    record('Hệ thống', 'fail', String(e.message || e));
  } finally {
    const failed = results.filter((x) => x.status === 'fail').length;
    const report = { id, repo: repo.name, at: new Date().toISOString(), seconds: Math.round((Date.now() - started) / 1000), results, failed, passed: results.filter((x) => x.status === 'pass').length };
    fs.writeFileSync(path.join(reportDir, 'report.json'), JSON.stringify(report, null, 2));
    fs.writeFileSync(path.join(reportDir, 'log.txt'), R.log.join(''));
    R.done = report;
    R.clients.forEach((c) => { c.write(`data: ${JSON.stringify({ t: 'done', report })}\n\n`); c.end(); });
  }
}
const tail = (s) => s.trim().split('\n').slice(-12).join('\n').slice(-1500);
const summarize = (s) => (s.match(/(Tests?:.*|\d+ passed.*|ok\s+\S+.*)/i) || [''])[0].slice(0, 200);

// ---------- Hub: phát hiện app web đang chạy ----------
let scanCache = { at: 0, map: [] };
async function scanLocalApps() {
  if (Date.now() - scanCache.at < 8000) return scanCache.map;
  let ports = Sys.scanListenPorts().filter((p) => p >= 1024 && p !== cfg.port).slice(0, 60);
  // SHUB_SCAN_PORTS (test): chỉ xét các cổng này, để app thật đang chạy trên máy (vd S Build Hub) không lẫn vào kết quả
  if (process.env.SHUB_SCAN_PORTS !== undefined) { const only = new Set(String(process.env.SHUB_SCAN_PORTS).split(',').map(Number).filter(Boolean)); ports = ports.filter((p) => only.has(p)); }
  const map = [];
  await Promise.all(ports.map(async (p) => {
    try {
      const c = new AbortController(); const t = setTimeout(() => c.abort(), 900);
      const x = await fetch(`http://127.0.0.1:${p}/`, { signal: c.signal }); clearTimeout(t);
      const m = (await x.text()).slice(0, 20000).match(/<title>([^<]*)<\/title>/i);
      map.push({ port: p, title: m ? m[1].trim() : '' });
    } catch {}
  }));
  scanCache = { at: Date.now(), map };
  return map;
}
async function appStatus(a) {
  if (a.type === 'internal') return { online: true, url: a.path };
  if (a.type === 'launch') return { online: null, url: null };
  let url = a.url;
  if (!url && a.titleMatch) { const f = (await scanLocalApps()).find((x) => x.title.toLowerCase().includes(a.titleMatch.toLowerCase())); if (f) url = `http://127.0.0.1:${f.port}/`; }
  if (!url) return { online: false, url: null };
  try { const c = new AbortController(); setTimeout(() => c.abort(), 1500); await fetch(url, { signal: c.signal }); return { online: true, url }; } catch { return { online: false, url }; }
}

// ---------- S Build Hub: tự tìm chỗ cài và lệnh khởi động ----------
// Thứ tự: thư mục đã lưu từ giao diện → "buildHubDir" trong config.json → các chỗ hay đặt → app .app trong Applications.
const BH_FILE = path.join(WS, 'buildhub.json');
const BH_LOG = path.join(WS, 'buildhub.log');
const shq = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`;
const isDir = (p) => { try { return fs.statSync(p).isDirectory(); } catch { return false; } };
const isFile = (p) => { try { return fs.statSync(p).isFile(); } catch { return false; } };
const bhSaved = () => { try { return JSON.parse(fs.readFileSync(BH_FILE, 'utf8')).dir || ''; } catch { return ''; } };
const BH_GUESS = ['~/SPrimeBuilds/build-hub', '~/SPrimeBuilds/sprime-build-hub', '~/SPrimeBuilds/buildhub', '~/SPrimeBuilds/sbuildapp', '~/sprime-build-hub', '~/build-hub', '~/buildhub', '~/sbuildapp', '~/SBuildHub', '~/Downloads/sprime-build-hub', '~/Downloads/build-hub', '~/Downloads/sbuildapp'];
const BH_APPS = ['S Build Hub', 'SPrime Build Hub', 'Build Hub', 'SBuildHub'];
function buildHubCmdForDir(d) {
  if (/\.app\/?$/.test(d) && isDir(d)) return `${process.env.SHUB_OPEN_BIN || 'open'} ${shq(d)}`;
  if (!isDir(d)) return '';
  const cd = `cd ${shq(d)} && `, log = ` >> ${shq(BH_LOG)} 2>&1`;
  let pkg = null; try { pkg = JSON.parse(fs.readFileSync(path.join(d, 'package.json'), 'utf8')); } catch {}
  const deps = pkg && Object.keys({ ...pkg.dependencies }).length ? '([ -d node_modules ] || npm install) && ' : '';
  if (pkg && pkg.scripts && pkg.scripts.start) return `${cd}${deps}npm start${log}`;
  for (const f of ['server.js', 'index.js', 'app.js']) if (isFile(path.join(d, f))) return `${cd}${deps}${NODE_RUN}${shq(process.execPath)} ${f}${log}`;
  for (const f of ['start.command', 'start.sh']) if (isFile(path.join(d, f))) return `${cd}bash ${f}${log}`;
  return '';
}
function findBuildHub() {
  const dirs = [bhSaved(), cfg.buildHubDir, ...BH_GUESS].filter(Boolean).map((p) => path.resolve(expand(p)));
  for (const d of dirs) { const cmd = buildHubCmdForDir(d); if (cmd) return { dir: d, cmd }; }
  for (const n of BH_APPS) for (const base of ['/Applications', path.join(os.homedir(), 'Applications')]) {
    const d = path.join(base, n + '.app'); const cmd = buildHubCmdForDir(d); if (cmd) return { dir: d, cmd };
  }
  return null;
}
// Lệnh khởi động thật của một app: lấy trong config, riêng "build" để trống thì tự tìm.
const startCmdOf = (a) => (a.type === 'launch' ? a.command : a.startCommand) || (a.id === 'build' ? (findBuildHub() || {}).cmd || '' : '');

// ---------- HTTP ----------
const json = (res, code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' }); res.end(JSON.stringify(obj)); };
const body = (req) => new Promise((r) => { let b = ''; req.on('data', (d) => (b += d)); req.on('end', () => { try { r(JSON.parse(b || '{}')); } catch { r({}); } }); });
const MIME = { '.woff2': 'font/woff2', '.svg': 'image/svg+xml', '.html': 'text/html; charset=utf-8', '.png': 'image/png', '.js': 'text/javascript', '.css': 'text/css; charset=utf-8', '.txt': 'text/plain; charset=utf-8' };

const vpsHandle = require('./vps')({ WS, json, body });
const ghHandle = require('./github')({ WS, cfg, json, body });
// Socin CI: CI riêng chạy trên máy này thay GitHub Actions (hỏi GitHub định kỳ, báo commit status)
const ciHandle = require('./socinci')({ WS, cfg, json, body });
const filesHandle = require('./files')({ WS, cfg, json, body });
const claudeHandle = require('./claude')({ WS, json, body });
const creatorHandle = require('./creator')({ WS, json, body });
const zoomHandle = require('./zoom')({ WS, cfg, json, body });
const remoteHandle = require('./remote')({ WS, json, body });
const sgameHandle = require('./sgame')({ WS, cfg, json, body });
const cotichHandle = require('./cotich')({ cfg, json });
const aiHandle = require('./socinai')({ WS, cfg, json, body, ROOT });
// S Creator viết ý tưởng, kịch bản bằng bộ chọn model chung của Studio (mặc định ưu tiên model trên máy)
creatorHandle.setAi(aiHandle);
const flowHandle = require('./socinflow')({ WS, json, body, ai: aiHandle });
const codeHandle = require('./socincode')({ WS, json, body });
const rolesHandle = require('./socinroles')({ WS, json, body, ai: aiHandle });
codeHandle.setDelegate(rolesHandle.delegate, rolesHandle.killDelegate, rolesHandle.lessons, rolesHandle.attempts);
codeHandle.setWide(rolesHandle.wideRead);
// Socin CI: agent Kiểm định PR dùng vai Điều phối (Claude…) để đọc diff, chỉ đọc
ciHandle.setReviewer(rolesHandle.ask);
// Người rà thứ hai: Gemini (mặc định Gemini 4 Carbon) rà bảo mật diff PR, chỉ báo cáo
ciHandle.setSecurityReviewer(rolesHandle.securityReview);
// Trí nhớ về người dùng (chung cho mọi cuộc trò chuyện): thư ký tự rút, người dùng xem/sửa/xoá
const memoryHandle = require('./socinmemory')({ WS, json, body, ai: aiHandle, roles: rolesHandle });
// Ngữ cảnh dự án kiểu Claude (hướng dẫn, trí nhớ, tệp, artifacts), luồng chạy song song và việc định kỳ
const projHandle = require('./socinproject')({ WS, json, ai: aiHandle, ollamaUrl: () => aiHandle.ollamaUrl() });
aiHandle.proj = projHandle; aiHandle.projectContext = projHandle.contextFor;
const threadHandle = require('./socinthreads')({ WS, json, body, ai: aiHandle, proj: projHandle, flow: flowHandle });
// Nhập dự án từ AI khác (Claude, ChatGPT, Gemini, dán tay)
const importHandle = require('./socinimport')({ json, ai: aiHandle, proj: projHandle, threads: threadHandle });
// Lễ tân: model trên máy (đang nạp sẵn) đọc tin đầu vào, phân tích, phân loại rồi chọn AI nhận việc
const intakeHandle = require('./socinintake')({ WS, json, body, ai: aiHandle });
const stationHandle = require('./station')({ WS, cfg, json, body, ai: aiHandle, code: codeHandle, proj: projHandle });
// Máy trạm (chat từ app.socin.org/station): qua lễ tân rồi vai Điều phối (Claude trước), không đi thẳng model trên máy
stationHandle.setRouting({ roles: rolesHandle, intake: intakeHandle });
// Tiện ích Socin trên Chrome/Edge (extension/socin-browser): ghép cặp, hỏi model, nhận việc từ chat/Agent/Flow/MCP
const browserHandle = require('./socinbrowser')({ WS, json, body, ai: aiHandle });
// Điều khiển ứng dụng máy tính qua agent-desktop (tuỳ chọn, mặc định tắt, mỗi thao tác hỏi người dùng)
const desktopHandle = require('./socindesktop')({ WS, json, body, ai: aiHandle });
// Thư viện plugin: plugins/<id>/socin-plugin.json; lệnh plugin cất trong thư viện, AI gọi khi cần (socin_find, socin_run)
// S Terminal: terminal trong Studio (nhóm Công cụ), lệnh terminal_run cho AI luôn hỏi trước
const termHandle = require('./socinterminal')({ WS, json, body, ai: aiHandle });
const pluginsHandle = require('./plugins')({ WS, ROOT, json, body, ai: aiHandle });
const server = http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://x');
  // Chặn truy cập từ trang web lạ / DNS rebinding: chỉ nhận Host và Origin là local
  const hostOk = /^(127\.0\.0\.1|localhost)(:\d+)?$/.test(req.headers.host || '');
  const origin = req.headers.origin;
  // Tiện ích Socin (chrome-extension://) chỉ được gọi các đường /api/browser/ dành riêng và phải có khoá ghép cặp (socinbrowser.js kiểm tra).
  const extOk = !!origin && /^(chrome|moz)-extension:\/\/[a-z0-9-]{10,64}$/i.test(origin) && browserHandle.extPath(u.pathname);
  const originOk = !origin || /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(origin) || extOk;
  if (!hostOk || (req.method !== 'GET' && !originOk) || (origin && /-extension:/.test(origin) && !extOk)) return json(res, 403, { error: 'forbidden' });
  // Mở trang kèm ?k=<mã giao diện> (app desktop, start.command): đặt cookie rồi chuyển về địa chỉ sạch
  if (req.method === 'GET') { const clean = UiAuth.fromLaunchUrl(u, UI_KEY); if (clean) { res.writeHead(302, { Location: clean, 'Set-Cookie': UiAuth.setCookie(UI_KEY), 'Cache-Control': 'no-store' }); return res.end(); } }
  if (UiAuth.protectedPath(u.pathname, req.method) && !UiAuth.authorized(req.headers, UI_KEY)) return json(res, 401, { error: UiAuth.NEED, code: 'ui_key' });
  try {
    if (await vpsHandle(req, res, u)) return;
    if (await ghHandle(req, res, u)) return;
    if (await ciHandle(req, res, u)) return;
    if (await filesHandle(req, res, u)) return;
    if (await claudeHandle(req, res, u)) return;
    if (await creatorHandle(req, res, u)) return;
    if (await zoomHandle(req, res, u)) return;
    if (await remoteHandle(req, res, u)) return;
    if (await sgameHandle(req, res, u)) return;
    if (await cotichHandle(req, res, u)) return;
    if (await pluginsHandle(req, res, u)) return;
    if (await aiHandle(req, res, u)) return;
    if (await flowHandle(req, res, u)) return;
    if (await codeHandle(req, res, u)) return;
    if (await rolesHandle(req, res, u)) return;
    if (await memoryHandle(req, res, u)) return;
    if (await intakeHandle(req, res, u)) return;
    if (await stationHandle(req, res, u)) return;
    if (await browserHandle(req, res, u)) return;
    if (await desktopHandle(req, res, u)) return;
    if (await termHandle(req, res, u)) return;
    if (await projHandle(req, res, u)) return;
    if (await threadHandle(req, res, u)) return;
    if (await importHandle(req, res, u)) return;
    if (u.pathname === '/api/apps') {
      const out = await Promise.all(APPS.map(async (a) => ({ id: a.id, name: a.name, icon: a.icon, type: a.type, desc: a.desc, canStart: !!startCmdOf(a), ...(await appStatus(a)) })));
      return json(res, 200, { apps: out });
    }
    if (u.pathname === '/api/launch' && req.method === 'POST') {
      const a = appById((await body(req)).id);
      const cmd = a && startCmdOf(a);
      if (!cmd) return json(res, 400, { error: 'App chưa cấu hình lệnh khởi động trong config.json' });
      if (a.id === 'build') fs.appendFileSync(BH_LOG, `\n[S Hub] ${new Date().toISOString()} khởi động: ${cmd}\n`);
      spawn(cmd, { shell: true, detached: true, stdio: 'ignore' }).unref();
      scanCache.at = 0;
      return json(res, 200, { ok: true });
    }
    if (u.pathname === '/api/buildhub') {
      if (req.method === 'POST') {
        const raw = String((await body(req)).dir || '').trim();
        if (!raw) { try { fs.unlinkSync(BH_FILE); } catch {} return json(res, 200, { ok: true, found: findBuildHub() }); }
        const dir = path.resolve(expand(raw));
        if (!buildHubCmdForDir(dir)) return json(res, 400, { error: 'Thư mục này không có package.json (có lệnh start), server.js, start.command, và cũng không phải file .app.' });
        fs.writeFileSync(BH_FILE, JSON.stringify({ dir }, null, 2));
        return json(res, 200, { ok: true, found: findBuildHub() });
      }
      let tail = ''; try { tail = fs.readFileSync(BH_LOG, 'utf8').slice(-1500); } catch {}
      return json(res, 200, { saved: bhSaved(), found: findBuildHub(), log: BH_LOG, tail });
    }
    if (u.pathname === '/api/repos') {
      let repos = [], error = '';
      try { repos = await listRepos(); } catch (e) { error = String(e.message || e); }
      return json(res, 200, { repos, error, hasToken: !!cfg.githubToken, hasGh: has('gh') });
    }
    if (u.pathname === '/api/env') return json(res, 200, { node: process.version, git: has('git'), python: has('python3'), go: has('go'), gh: has('gh'), playwright: (() => { try { require.resolve('playwright'); return true; } catch { return false; } })(), workspace: WS, pid: process.pid, started: STARTED });
    if (u.pathname === '/api/run' && req.method === 'POST') {
      const b = await body(req);
      if (!b.url || !b.name) return json(res, 400, { error: 'Thiếu name/url' });
      if (!/^(https:\/\/|git@|\/)/.test(b.url)) return json(res, 400, { error: 'URL phải là https hoặc git@' });
      const id = new Date().toISOString().replace(/[:.]/g, '-') + '_' + safeName(b.name);
      runs.set(id, { log: [], steps: [], clients: new Set(), done: null });
      runChecks({ name: b.name, url: b.url }, id, { branch: b.branch && safeName(b.branch), checks: { lint: 1, typecheck: 1, build: 1, test: 1, security: 1, ui: 1, ...(b.checks || {}) } });
      return json(res, 200, { id });
    }
    if (u.pathname === '/api/stream') {
      const R = runs.get(u.searchParams.get('id'));
      if (!R) return json(res, 404, {});
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
      R.steps.forEach((e) => res.write(`data: ${JSON.stringify(e)}\n\n`));
      res.write(`data: ${JSON.stringify({ t: 'log', s: R.log.join('') })}\n\n`);
      if (R.done) { res.write(`data: ${JSON.stringify({ t: 'done', report: R.done })}\n\n`); return res.end(); }
      R.clients.add(res); req.on('close', () => R.clients.delete(res)); return;
    }
    if (u.pathname === '/api/reports') {
      const all = fs.readdirSync(REPORTS).sort().reverse().map((d) => { try { return JSON.parse(fs.readFileSync(path.join(REPORTS, d, 'report.json'), 'utf8')); } catch { return null; } }).filter(Boolean);
      const q = u.searchParams; const repo = (q.get('repo') || '').toLowerCase(); const st = q.get('status') || '';
      let list = all.filter((r) => (!repo || JSON.stringify(r).toLowerCase().includes(repo)) && (!st || (st === 'fail' ? r.failed > 0 : !r.failed)));
      if (q.get('all') === '1') return json(res, 200, { reports: all.slice(0, 500), total: all.length });
      const size = Math.min(100, Math.max(5, Number(q.get('size') || 10))); const page = Math.max(1, Number(q.get('page') || 1));
      return json(res, 200, { reports: list.slice((page - 1) * size, page * size), total: list.length, page, size });
    }
    if (u.pathname.startsWith('/reports/')) {
      const p = path.join(REPORTS, path.normalize(u.pathname.slice(9)).replace(/^(\.\.[\/\\])+/, ''));
      if (!p.startsWith(REPORTS) || !fs.existsSync(p)) return json(res, 404, {});
      res.writeHead(200, { 'Content-Type': MIME[path.extname(p)] || 'application/octet-stream' }); return fs.createReadStream(p).pipe(res);
    }
    // Màn chính là Socin Studio; trang Ứng dụng (S Hub cũ) ở /apps.html
    const f = u.pathname === '/' ? 'chat.html' : u.pathname === '/index.html' ? 'apps.html' : u.pathname.slice(1);
    const p = path.join(ROOT, 'public', path.normalize(f));
    if (p.startsWith(path.join(ROOT, 'public')) && fs.existsSync(p)) { res.writeHead(200, { 'Content-Type': MIME[path.extname(p)] || 'text/plain', ...(p.endsWith('.woff2') ? { 'Cache-Control': 'public, max-age=31536000, immutable' } : {}) }); return fs.createReadStream(p).pipe(res); }
    json(res, 404, { error: 'not found' });
  } catch (e) { json(res, 500, { error: String(e.message || e) }); }
});
// Cổng bận vì một S Hub khác đang chạy cùng workspace (vd bản cũ chưa tắt): không mở bản thứ hai ở cổng khác,
// vì hai bản cùng chạy Socin CI, giao diện vẫn gọi bản cũ ở cổng cũ.
async function sameStudioOn(port) {
  try { const r = await fetch(`http://127.0.0.1:${port}/api/env`, { signal: AbortSignal.timeout(1500) }); const j = await r.json(); return j && j.workspace === WS ? j : null; } catch { return null; }
}
function listen(port, tries) {
  server.once('error', async (e) => {
    if (e.code === 'EADDRINUSE' && !process.env.SOCIN_DESKTOP) {
      const other = await sameStudioOn(port);
      if (other) {
        console.error(`\nSocin Studio (S Hub) đang chạy sẵn ở http://127.0.0.1:${port} cho workspace này${other.pid ? ` (tiến trình ${other.pid}${other.started ? ', mở lúc ' + new Date(other.started).toLocaleString() : ''})` : ''}.\nKhông mở thêm bản thứ hai. Muốn chạy bản mới: tắt bản kia trước${other.pid ? ` (kill ${other.pid})` : ''} rồi chạy lại lệnh này.`);
        process.exit(1);
      }
    }
    if (e.code === 'EADDRINUSE' && tries > 0) { console.log(`Cổng ${port} đang bận, thử cổng ${port + 1}…`); return listen(port + 1, tries - 1); }
    console.error('Không mở được server: ' + e.message); process.exit(1);
  });
  server.listen(port, '127.0.0.1', () => {
    if (server.address().port !== port) return; // callback của lần thử cổng trước (bận) cũng chạy khi lần sau mở được
    cfg.port = port;
    aiHandle.onListen(port);
    if (process.send) try { process.send({ type: 'listening', port, workspace: WS, uiKey: UI_KEY }); } catch {} // app desktop (desktop/main.js) đợi tin này, đặt cookie mã giao diện
    // Bản desktop ghi stdout vào tệp log nên không in mã; chạy tay (start.command, node server.js) thì in địa chỉ có mã để mở
    console.log(`\nSocin Studio (S Hub) chạy tại http://127.0.0.1:${port}${process.env.SOCIN_DESKTOP ? '' : `\nMở giao diện (có mã quản lý cổng MCP): http://127.0.0.1:${port}/?k=${UI_KEY}`}\nWorkspace: ${WS}\n(Giữ cửa sổ này mở. Nhấn Ctrl+C để tắt.)`);
  });
}
listen(cfg.port, 10);
