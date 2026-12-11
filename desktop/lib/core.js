// Phần lõi của app desktop Socin Studio, không phụ thuộc Electron để test được bằng Node thường (desktoptest.js).
'use strict';
const fs = require('fs');
const path = require('path');
const os = require('os');
const http = require('http');
const { spawnSync } = require('child_process');

// Thư mục chứa server.js: trong bản cài là <Resources>/server (extraResources), khi chạy từ mã nguồn là thư mục cha.
function serverDir({ isPackaged, resourcesPath, here }) {
  return isPackaged ? path.join(resourcesPath, 'server') : path.resolve(here, '..');
}

// config.json của bản cài nằm trong thư mục dữ liệu người dùng (thư mục app chỉ đọc, bị thay mỗi lần cập nhật).
// Lần đầu tạo từ config.example.json; bỏ các app "launch" dùng `open -a` khi không phải macOS.
function ensureConfig({ userData, srvDir, platform }) {
  const file = path.join(userData, 'config.json');
  if (fs.existsSync(file)) return file;
  fs.mkdirSync(userData, { recursive: true });
  let cfg = {};
  try { cfg = JSON.parse(fs.readFileSync(path.join(srvDir, 'config.example.json'), 'utf8')); } catch {}
  if (platform !== 'darwin' && Array.isArray(cfg.apps)) cfg.apps = cfg.apps.filter((a) => !(a.type === 'launch' && /^open\s+-a\b/.test(a.command || '')));
  if (!cfg.workspace) cfg.workspace = '~/TestHubWorkspace'; // dùng chung dữ liệu với bản chạy bằng start.command
  if (!cfg.port) cfg.port = 4777;
  fs.writeFileSync(file, JSON.stringify(cfg, null, 2), { mode: 0o600 });
  return file;
}

function readConfig(file) { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return {}; } }

// App mở từ Finder/Dock chỉ có PATH tối thiểu (/usr/bin:/bin...), không thấy git, gh, brew, node, ollama.
// Lấy PATH từ shell đăng nhập của người dùng rồi thêm các chỗ hay cài.
function loginShellPath(platform, env = process.env) {
  if (platform === 'win32') return '';
  const sh = env.SHELL || (platform === 'darwin' ? '/bin/zsh' : '/bin/bash');
  try {
    const r = spawnSync(sh, ['-ilc', 'printf "__P__%s__P__" "$PATH"'], { encoding: 'utf8', timeout: 4000, env: { ...env, ELECTRON_RUN_AS_NODE: '' } });
    const m = /__P__(.*?)__P__/.exec(r.stdout || '');
    return m ? m[1] : '';
  } catch { return ''; }
}

function augmentPath({ platform, current = '', shellPath = '', home = '' }) {
  const sep = platform === 'win32' ? ';' : ':';
  const extra = platform === 'darwin'
    ? ['/opt/homebrew/bin', '/opt/homebrew/sbin', '/usr/local/bin', path.join(home, '.local/bin'), '/usr/bin', '/bin', '/usr/sbin', '/sbin']
    : platform === 'linux' ? ['/usr/local/bin', path.join(home, '.local/bin'), '/usr/bin', '/bin', '/snap/bin'] : [];
  const seen = new Set(); const out = [];
  for (const p of [...shellPath.split(sep), ...current.split(sep), ...extra]) { if (p && !seen.has(p)) { seen.add(p); out.push(p); } }
  return out.join(sep);
}

// Linux không có setLoginItemSettings: dùng ~/.config/autostart/socin-studio.desktop (chuẩn XDG).
function linuxAutostartFile(home) { return path.join(home, '.config', 'autostart', 'socin-studio.desktop'); }
function setLinuxAutostart(enable, { home, exec }) {
  const f = linuxAutostartFile(home);
  if (!enable) { try { fs.unlinkSync(f); } catch {} return f; }
  fs.mkdirSync(path.dirname(f), { recursive: true });
  const q = /\s/.test(exec) ? `"${exec}"` : exec;
  fs.writeFileSync(f, `[Desktop Entry]\nType=Application\nName=Socin Studio\nComment=Máy trạm Socin AI\nExec=${q} --hidden\nIcon=socin-studio\nTerminal=false\nX-GNOME-Autostart-enabled=true\n`);
  return f;
}
function linuxAutostartOn(home) { return fs.existsSync(linuxAutostartFile(home)); }

// Gọi API của server local. Không gửi Origin để qua lớp chặn DNS rebinding của server.js.
function api(port, method, p, body, timeout = 4000) {
  return new Promise((resolve, reject) => {
    const data = body ? Buffer.from(JSON.stringify(body)) : null;
    const req = http.request({ host: '127.0.0.1', port, path: p, method, timeout,
      headers: { host: `127.0.0.1:${port}`, ...(data ? { 'content-type': 'application/json', 'content-length': data.length } : {}) } }, (res) => {
      let s = ''; res.setEncoding('utf8'); res.on('data', (d) => { s += d; });
      res.on('end', () => { let j = null; try { j = JSON.parse(s); } catch {} resolve({ status: res.statusCode, json: j, text: s }); });
    });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', reject);
    if (data) req.write(data);
    req.end();
  });
}

// Có Socin Studio (S Hub) nào đang chạy ở cổng này chưa (ví dụ bản mở bằng start.command)?
// withEnv: trả về thông tin /api/env (có workspace) thay vì true, để đọc mã giao diện của bản đó.
async function probeStudio(port, withEnv = false) {
  try { const r = await api(port, 'GET', '/api/env', null, 1500); const ok = r.status === 200 && !!(r.json && r.json.workspace); return ok && withEnv ? r.json : ok; } catch { return false; }
}

// Mã giao diện của Studio (<workspace>/socin-studio/ui-key, mode 600, server tạo); không có thì chuỗi rỗng.
function readUiKey(workspace) {
  if (!workspace) return '';
  try { const k = fs.readFileSync(path.join(String(workspace).replace(/^~(?=$|[\/\\])/, os.homedir()), 'socin-studio', 'ui-key'), 'utf8').trim(); return /^[A-Za-z0-9_-]{32,}$/.test(k) ? k : ''; } catch { return ''; }
}

// Server chết bất thường thì khởi động lại, nhưng không quá 5 lần trong 2 phút.
function shouldRestart(history, now, max = 5, windowMs = 120000) {
  const recent = history.filter((t) => now - t < windowMs);
  return { ok: recent.length < max, history: [...recent, now] };
}

// Nhật ký server (stdout/stderr), xoay vòng khi quá 2 MB.
function openLog(file, maxBytes = 2 * 1024 * 1024) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  try { if (fs.statSync(file).size > maxBytes) fs.renameSync(file, file + '.1'); } catch {}
  const st = fs.createWriteStream(file, { flags: 'a' });
  return { write: (s) => { try { st.write(s); } catch {} }, end: () => st.end(), file };
}

function loadPrefs(file) { try { return { openAtLogin: true, skipVersion: '', ...JSON.parse(fs.readFileSync(file, 'utf8')) }; } catch { return { openAtLogin: true, skipVersion: '', firstRun: true }; } }
function savePrefs(file, p) { const { firstRun, ...rest } = p; fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(rest, null, 2)); }

// Nhãn trạng thái máy trạm cho menu khay, từ GET /api/station/status.
function stationLabel(s) {
  if (!s) return 'Máy trạm: đang khởi động…';
  if (!s.paired) return 'Máy trạm: chưa ghép cặp';
  if (!s.enabled) return 'Máy trạm: đang tắt';
  if (s.connected) return `Máy trạm: đã nối Socin${s.user ? ' (' + s.user + ')' : ''}`;
  return 'Máy trạm: đang nối lại…';
}

// Trang tải bản cài khi không tự cập nhật được (ví dụ bản Mac chưa ký Developer ID).
function releasePage(publish) {
  const p = (Array.isArray(publish) ? publish : [publish]).find((x) => x && x.provider === 'github');
  return p ? `https://github.com/${p.owner}/${p.repo}/releases/latest` : 'https://socin.org';
}

module.exports = { serverDir, ensureConfig, readConfig, loginShellPath, augmentPath, linuxAutostartFile, setLinuxAutostart, linuxAutostartOn, api, probeStudio, readUiKey, shouldRestart, openLog, loadPrefs, savePrefs, stationLabel, releasePage };
