// Lệnh hệ thống gọi thẳng chương trình, không qua shell: tìm chương trình trong PATH (thay `sh -c "command -v x"`),
// lấy token gh, đọc cổng đang nghe từ lsof. Tham số luôn đi dạng mảng nên không bị chèn lệnh.
const fs = require('fs'); const path = require('path'); const { spawnSync } = require('child_process');

const isExec = (p, platform) => { try { if (!fs.statSync(p).isFile()) return false; if (platform !== 'win32') fs.accessSync(p, fs.constants.X_OK); return true; } catch { return false; } };

/** Đường dẫn đầy đủ của chương trình `name` trong PATH, hoặc '' nếu không có.
 *  opts: PATH (mặc định process.env.PATH), platform, exists(p) (để test), PATHEXT (Windows). */
function whichBin(name, { PATH = process.env.PATH || '', platform = process.platform, exists, PATHEXT = process.env.PATHEXT || '.COM;.EXE;.BAT;.CMD' } = {}) {
  const n = String(name || '').trim(); if (!n || /[\0\n]/.test(n)) return '';
  const ok = exists || ((p) => isExec(p, platform));
  const P = platform === 'win32' ? path.win32 : path.posix;
  const exts = platform === 'win32' ? ['', ...PATHEXT.split(';').filter(Boolean).map((e) => e.toLowerCase())] : [''];
  if (/[\\/]/.test(n)) { for (const e of exts) if (ok(n + e)) return n + e; return ''; }
  for (const dir of String(PATH).split(platform === 'win32' ? ';' : ':')) {
    if (!dir) continue;
    for (const e of exts) { const p = P.join(dir, n + e); if (ok(p)) return p; }
  }
  return '';
}

/** Token của GitHub CLI (`gh auth token`), '' nếu chưa đăng nhập hoặc chưa cài gh. */
function ghToken({ run = spawnSync } = {}) {
  const r = run('gh', ['auth', 'token'], { encoding: 'utf8', timeout: 5000 });
  return r && r.status === 0 ? String(r.stdout || '').trim() : '';
}

/** Cổng TCP đang nghe, đọc từ kết quả `lsof -iTCP -sTCP:LISTEN -P -n` (cột NAME, ví dụ 127.0.0.1:4777 hoặc *:3000). */
function listenPorts(text) {
  const set = new Set();
  for (const line of String(text || '').split('\n').slice(1)) {
    const f = line.trim().split(/\s+/); const name = f[8] || '';
    const m = /:(\d{1,5})$/.exec(name); if (m) set.add(Number(m[1]));
  }
  return [...set].sort((a, b) => a - b);
}
function scanListenPorts({ run = spawnSync } = {}) {
  const r = run('lsof', ['-iTCP', '-sTCP:LISTEN', '-P', '-n'], { encoding: 'utf8', timeout: 8000 });
  return listenPorts(r && r.stdout);
}

module.exports = { whichBin, ghToken, listenPorts, scanListenPorts };
