// Socin Code: lập trình kiểu Claude Code bên trong Socin Studio.
// Agent (AI Socin hoặc model trên máy, vòng lặp chạy ở trình duyệt bằng AICore.runTurn) dùng các lệnh dưới đây
// để đọc, tìm, sửa file và chạy lệnh trong MỘT thư mục dự án người dùng đã chọn.
// An toàn: mọi đường dẫn bị giữ trong thư mục dự án (realpath), không ghi vào .git, không đọc file bí mật (.env, khoá),
// sửa file/chạy lệnh cần người dùng đồng ý (trừ chế độ "Tự sửa file" và lệnh chỉ đọc), mỗi lần sửa có bản lưu để hoàn tác.
// Dữ liệu: <workspace>/socin-studio/code.json (thư mục dự án), code-sessions.json (phiên), code-snaps/ (bản lưu trước khi sửa).
const fs = require('fs');
const path = require('path');
const os = require('os');
const { spawn, spawnSync } = require('child_process');
const C = require('./public/codecore.js');
const T = require('./public/tiercore.js');

const IGNORE = new Set(['.git', 'node_modules', 'dist', 'build', 'out', '.next', '.nuxt', '.cache', '__pycache__', '.venv', 'venv', 'target', '.turbo', 'coverage', '.DS_Store', 'Pods', 'DerivedData', '.gradle']);
const MAX_READ = 2 * 1024 * 1024, MAX_OUT = 30000;
const obj = (props = {}, required = []) => ({ type: 'object', properties: props, ...(required.length ? { required } : {}) });
const str = (description, extra = {}) => ({ type: 'string', description, ...extra });

module.exports = function socinCode({ WS, json, body }) {
  const DIR = path.join(WS, 'socin-studio');
  const SNAPS = path.join(DIR, 'code-snaps');
  fs.mkdirSync(SNAPS, { recursive: true });
  const F = { ws: path.join(DIR, 'code.json'), sessions: path.join(DIR, 'code-sessions.json'), clones: path.join(WS, 'code'), db: path.join(DIR, 'code-db.json') };
  const WT = require('./socinworktree.js')({ WS });
  const rj = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } };
  const wj = (f, v) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(v)); };
  const bad = (m, code = 400) => { const e = new Error(m); e.code = code; throw e; };
  const ENV = { ...process.env, PATH: `${process.env.PATH}:/opt/homebrew/bin:/usr/local/bin`, FORCE_COLOR: '0', NO_COLOR: '1', GIT_TERMINAL_PROMPT: '0', PAGER: 'cat', GIT_PAGER: 'cat', TERM: 'dumb' };
  const has = (b) => spawnSync('sh', ['-c', `command -v ${b}`], { env: ENV }).status === 0;
  const RG = has('rg');

  // ---------- thư mục dự án ----------
  const expand = (p) => String(p || '').trim().replace(/^~(?=$|[\/\\])/, os.homedir());
  const workspaces = () => (rj(F.ws, {}).workspaces || []).filter((w) => w && typeof w.id === 'string' && typeof w.path === 'string');
  const saveWs = (list) => wj(F.ws, { ...rj(F.ws, {}), workspaces: list.slice(0, 50) });
  // Chỗ mặc định để tạo dự án mới / clone repo (đổi được ở hộp chọn thư mục).
  const DEF_ROOT = path.join(os.homedir(), 'SocinProjects');
  const projRoot = () => { const r = rj(F.ws, {}).root; return typeof r === 'string' && r ? r : DEF_ROOT; };
  function setRoot(p) {
    const v = String(p || '').trim();
    if (!v) { const o = rj(F.ws, {}); delete o.root; wj(F.ws, o); return DEF_ROOT; }
    const abs = path.resolve(expand(v));
    if (abs === path.parse(abs).root) bad('Không đặt thư mục gốc là cả ổ đĩa.');
    fs.mkdirSync(abs, { recursive: true });
    wj(F.ws, { ...rj(F.ws, {}), root: abs }); return abs;
  }
  /** Tạo thư mục dự án mới (trong `parent` hoặc thư mục gốc), tuỳ chọn git init, rồi mở luôn. */
  function createWorkspace({ name, parent, path: full, git } = {}) {
    let dest;
    if (full) dest = path.resolve(expand(full));
    else {
      const n = String(name || '').trim().replace(/[\\/:*?"<>|\x00-\x1f]/g, '-').replace(/^\.+/, '').slice(0, 80);
      if (!n) bad('Đặt tên cho dự án mới.');
      dest = path.join(path.resolve(expand(parent || projRoot())), n);
    }
    if (dest === path.parse(dest).root || dest === os.homedir()) bad('Chọn một thư mục dự án cụ thể, không chọn cả ổ đĩa hay cả thư mục nhà.');
    if (fs.existsSync(dest) && !fs.statSync(dest).isDirectory()) bad('Đã có một file trùng tên: ' + dest);
    fs.mkdirSync(dest, { recursive: true });
    if (git && !fs.existsSync(path.join(dest, '.git'))) spawnSync('git', ['init', '-q'], { cwd: dest, env: ENV });
    return addWorkspace(dest, name);
  }
  const wsById = (id) => workspaces().find((w) => w.id === id) || bad('Chưa chọn thư mục dự án (hoặc thư mục đã bị gỡ).', 404);
  function addWorkspace(p, name) {
    const abs = path.resolve(expand(p));
    let real; try { real = fs.realpathSync(abs); } catch { bad('Không thấy thư mục: ' + abs); }
    if (!fs.statSync(real).isDirectory()) bad('Đây không phải thư mục: ' + real);
    if (real === path.parse(real).root || real === fs.realpathSync(os.homedir())) bad('Chọn một thư mục dự án cụ thể, không chọn cả ổ đĩa hay cả thư mục nhà.');
    const list = workspaces(); const old = list.find((w) => w.path === real);
    if (old) return old;
    const w = { id: 'w' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5), name: String(name || path.basename(real)).slice(0, 60), path: real, addedAt: Date.now() };
    saveWs([w, ...list]); return w;
  }
  /** Đường dẫn tuyệt đối trong thư mục dự án; chặn thoát ra ngoài kể cả qua symlink. */
  function resolveIn(w, rel, { write = false } = {}) {
    const root = w.path;
    const r0 = String(rel ?? '.') || '.';
    const p = path.isAbsolute(r0) ? path.resolve(r0) : path.resolve(root, r0);
    const inside = (x) => x === root || x.startsWith(root + path.sep);
    if (!inside(p)) bad(`Đường dẫn "${rel}" nằm ngoài thư mục dự án.`);
    let probe = p; while (!fs.existsSync(probe) && probe !== root) probe = path.dirname(probe);
    let real; try { real = fs.realpathSync(probe); } catch { real = probe; }
    if (!inside(real)) bad(`Đường dẫn "${rel}" trỏ ra ngoài thư mục dự án (symlink).`);
    const relp = path.relative(root, p).split(path.sep).join('/');
    if (write && (relp === '.git' || relp.startsWith('.git/'))) bad('Không ghi trực tiếp vào thư mục .git.');
    return { abs: p, rel: relp || '.' };
  }
  const isBinary = (buf) => buf.subarray(0, 8000).includes(0);
  function readText(abs) {
    const st = fs.statSync(abs);
    if (st.size > MAX_READ) bad(`File quá lớn (${Math.round(st.size / 1024)} KB), đọc theo đoạn bằng run_command (head/sed) nếu cần.`);
    const b = fs.readFileSync(abs); if (isBinary(b)) bad('File nhị phân, không đọc dạng chữ được.');
    return b.toString('utf8');
  }
  const clip = (s, n = MAX_OUT) => { s = String(s || ''); return s.length <= n ? s : s.slice(0, Math.floor(n * 0.4)) + `\n… (lược ${s.length - n} ký tự) …\n` + s.slice(-Math.floor(n * 0.6)); };

  function walk(root, startAbs, { maxDepth = 12, max = 2000 } = {}) {
    const out = []; const stack = [[startAbs, 0]];
    while (stack.length && out.length < max) {
      const [d, depth] = stack.pop(); let ents; try { ents = fs.readdirSync(d, { withFileTypes: true }); } catch { continue; }
      ents.sort((a, b) => b.name.localeCompare(a.name));
      for (const e of ents) {
        if (IGNORE.has(e.name)) continue;
        const abs = path.join(d, e.name); const rel = path.relative(root, abs).split(path.sep).join('/');
        if (e.isDirectory()) { out.push(rel + '/'); if (depth + 1 < maxDepth) stack.push([abs, depth + 1]); }
        else if (e.isFile() || e.isSymbolicLink()) out.push(rel);
        if (out.length >= max) break;
      }
    }
    return out.sort();
  }
  const globRe = (g) => { let re = ''; const s = String(g); for (let i = 0; i < s.length; i++) { const c = s[i]; if (c === '*' && s[i + 1] === '*') { if (s[i + 2] === '/') { re += '(?:.*/)?'; i += 2; } else { re += '.*'; i++; } } else if (c === '*') re += '[^/]*'; else if (c === '?') re += '[^/]'; else if (c === '{') { const j = s.indexOf('}', i); if (j > i) { re += '(?:' + s.slice(i + 1, j).split(',').map((x) => x.replace(/[.+^$()|[\]\\]/g, '\\$&')).join('|') + ')'; i = j; } else re += '\\{'; } else re += c.replace(/[.+^${}()|[\]\\]/g, '\\$&'); } return new RegExp('^' + re + '$'); };

  function git(w, args, { timeout = 20000 } = {}) {
    const r = spawnSync('git', args, { cwd: w.path, encoding: 'utf8', env: ENV, timeout, maxBuffer: 20 * 1024 * 1024 });
    return { code: r.status ?? 1, out: (r.stdout || '') + (r.stderr ? (r.stdout ? '\n' : '') + r.stderr : '') };
  }
  const isRepo = (w) => git(w, ['rev-parse', '--is-inside-work-tree']).out.trim() === 'true';

  // ---------- bản lưu trước khi sửa (hoàn tác) ----------
  const snapFile = (sid) => path.join(SNAPS, String(sid || 'none').replace(/[^\w-]/g, '_').slice(0, 40) + '.json');
  const snaps = (sid) => rj(snapFile(sid), []);
  function addSnap(sid, w, rel, before, after) {
    const list = snaps(sid);
    const s = { id: 's' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5), ws: w.id, file: rel, before: (before || '').length + (after || '').length > 4e6 ? undefined : before, after, at: Date.now() };
    if (before !== null && s.before === undefined) s.tooBig = true;
    list.push(s); wj(snapFile(sid), list.slice(-80)); return s.id;
  }
  /** Hoàn tác từ lần sửa mới nhất lùi về đến snapId (gồm cả snapId). Dừng nếu file đã bị đổi sau đó. */
  function undo(sid, snapId) {
    const list = snaps(sid); const idx = list.findIndex((s) => s.id === snapId);
    if (idx < 0) bad('Không còn bản lưu để hoàn tác.');
    const done = [];
    for (let i = list.length - 1; i >= idx; i--) {
      const s = list[i]; if (s.reverted) continue;
      const w = wsById(s.ws); const { abs } = resolveIn(w, s.file, { write: true });
      const cur = fs.existsSync(abs) ? fs.readFileSync(abs, 'utf8') : null;
      if (s.tooBig) bad(`File ${s.file} quá lớn, không có bản lưu.`);
      if (cur !== s.after) bad(`${s.file} đã bị thay đổi sau lần sửa này, không hoàn tác tự động được.${done.length ? ' Đã hoàn tác: ' + done.join(', ') : ''}`);
      if (s.before === null) fs.unlinkSync(abs); else fs.writeFileSync(abs, s.before);
      s.reverted = true; done.push(s.file);
    }
    wj(snapFile(sid), list);
    return { ok: true, files: [...new Set(done)], reverted: list.filter((s) => s.reverted).map((s) => s.id) };
  }

  // ---------- chạy lệnh ----------
  const running = new Map(); // phiên → tiến trình
  let delegateFn = null, killDelegate = null, lessonsFn = null, cfgAttempts = null; // thợ phụ + trí nhớ đội (socinroles.js) gắn sau
  let wideFn = null; // đọc rộng bằng Gemini (socinroles.js) gắn sau
  function runCommand(w, sid, command, timeoutSec) {
    const cmd = String(command || '').trim(); if (!cmd) bad('Thiếu lệnh.');
    const t = Math.min(600, Math.max(5, Number(timeoutSec) || 120)) * 1000;
    return new Promise((resolve) => {
      const shell = process.platform === 'win32' ? 'cmd.exe' : fs.existsSync('/bin/bash') ? '/bin/bash' : '/bin/sh';
      const p = spawn(shell, process.platform === 'win32' ? ['/d', '/s', '/c', cmd] : ['-c', cmd], { cwd: w.path, env: ENV, detached: process.platform !== 'win32' });
      running.set(sid, p);
      let out = ''; let killed = '';
      const feed = (d) => { out += d.toString(); if (out.length > 4 * MAX_OUT) out = out.slice(0, MAX_OUT) + '\n…\n' + out.slice(-2 * MAX_OUT); };
      p.stdout.on('data', feed); p.stderr.on('data', feed);
      const kill = (why) => { killed = why; try { process.kill(-p.pid, 'SIGKILL'); } catch { try { p.kill('SIGKILL'); } catch {} } };
      p.kill2 = kill;
      const timer = setTimeout(() => kill(`quá ${t / 1000} giây`), t);
      const t0 = Date.now();
      p.on('close', (code) => { clearTimeout(timer); running.delete(sid); resolve({ code: code ?? 1, out, killed, ms: Date.now() - t0 }); });
      p.on('error', (e) => { clearTimeout(timer); running.delete(sid); resolve({ code: 1, out: out + String(e.message || e), killed, ms: Date.now() - t0 }); });
    });
  }

  // ---------- cơ sở dữ liệu chỉ đọc (cho agent dữ liệu) ----------
  // code-db.json (mode 600): { "<id thư mục>": { kind: 'sqlite', path } | { kind: 'postgres', url } }. API không trả mật khẩu.
  const dbAll = () => rj(F.db, {});
  const dbOf = (wsId) => { try { return T.cleanDb(dbAll()[wsId]); } catch { return null; } };
  function dbSet(wsId, raw) {
    const all = dbAll(); const d = raw ? T.cleanDb(raw) : null;
    if (d && d.kind === 'sqlite') { const w = wsById(wsId); const abs = path.resolve(w.path, expand(d.path)); if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) bad('Không thấy file SQLite: ' + abs); d.path = abs; }
    if (d) all[wsId] = d; else delete all[wsId];
    fs.writeFileSync(F.db, JSON.stringify(all), { mode: 0o600 }); try { fs.chmodSync(F.db, 0o600); } catch {}
    return dbPublic(wsId);
  }
  const dbPublic = (wsId) => { const d = dbOf(wsId); return d ? { kind: d.kind, label: d.kind === 'sqlite' ? d.path : T.maskUrl(d.url) } : null; };
  const tsv = (rows, n) => { const head = rows[0] || []; const body = rows.slice(1); const shown = body.slice(0, n); return { text: [head.join('\t'), ...shown.map((r) => r.join('\t'))].join('\n') + (body.length > n ? `\n… còn ${body.length - n} dòng (thêm LIMIT/WHERE để lọc)` : `\n(${body.length} dòng)`), rows: body.length }; };
  function dbQuery(w, a) {
    const d = dbOf(w.id); if (!d) bad('Chưa gắn cơ sở dữ liệu cho thư mục này. Người dùng cài ở bảng Thợ → CSDL chỉ đọc.');
    const chk = T.readOnlySql(a.sql); if (!chk.ok) bad(chk.reason);
    const n = Math.min(T.LIMITS.rows, Math.max(1, Number(a.limit) || 50));
    let r;
    if (d.kind === 'postgres') {
      const env = { ...ENV, ...T.pgEnv(d.url) };
      r = spawnSync('psql', ['-X', '-q', '-A', '-F', '\t', '-P', 'footer=off', '-v', 'ON_ERROR_STOP=1', '-c', 'BEGIN READ ONLY', '-c', chk.sql, '-c', 'ROLLBACK'], { env, encoding: 'utf8', timeout: 30000, maxBuffer: 20 * 1024 * 1024 });
      if (r.error && r.error.code === 'ENOENT') bad('Máy chưa có psql (cài: brew install libpq, rồi brew link --force libpq).');
      if (r.status !== 0) bad('Postgres báo lỗi: ' + String(r.stderr || r.stdout).trim().split('\n').slice(0, 3).join(' '));
      const rows = String(r.stdout || '').split('\n').filter((l) => l !== '').map((l) => l.split('\t'));
      const t = tsv(rows, n); return { text: clip(t.text, 20000), meta: { kind: 'query', rows: t.rows } };
    }
    // SQLite: sqlite3 (có sẵn trên macOS) mở -readonly; không có thì dùng node:sqlite ở tiến trình con, cũng chỉ đọc
    if (has('sqlite3')) {
      r = spawnSync('sqlite3', ['-readonly', '-bail', '-header', '-separator', '\t', '-cmd', '.timeout 5000', d.path, chk.sql], { env: ENV, encoding: 'utf8', timeout: 30000, maxBuffer: 20 * 1024 * 1024 });
      if (r.status !== 0) bad('SQLite báo lỗi: ' + String(r.stderr || r.stdout).trim().split('\n')[0]);
      const rows = String(r.stdout || '').split('\n').filter((l) => l !== '').map((l) => l.split('\t'));
      const t = tsv(rows, n); return { text: clip(t.text, 20000), meta: { kind: 'query', rows: t.rows } };
    }
    const script = "const {DatabaseSync}=require('node:sqlite');const [f,q,n]=JSON.parse(require('fs').readFileSync(0,'utf8'));const db=new DatabaseSync(f,{readOnly:true});const st=db.prepare(q);const out=[];let cols=null;for(const row of st.iterate()){if(!cols)cols=Object.keys(row);out.push(cols.map(c=>row[c]===null?'NULL':String(row[c]).replace(/[\\t\\n]/g,' ')));if(out.length>n)break;}process.stdout.write(JSON.stringify([cols||[],...out]));";
    r = spawnSync('node', ['--no-warnings', '-e', script], { env: ENV, input: JSON.stringify([d.path, chk.sql, n]), encoding: 'utf8', timeout: 30000, maxBuffer: 20 * 1024 * 1024 });
    if (r.status !== 0) bad('SQLite báo lỗi: ' + String(r.stderr || '').trim().split('\n').filter((l) => /Error/.test(l)).slice(0, 1).join('') || 'không chạy được (cần sqlite3 hoặc Node 22.5+)');
    const rows = JSON.parse(r.stdout || '[[]]'); const t = tsv(rows, n);
    return { text: clip(t.text, 20000), meta: { kind: 'query', rows: t.rows } };
  }

  // ---------- sổ lệnh của agent ----------
  const editPreview = (w, a, name) => {
    const { abs, rel } = resolveIn(w, a.path, { write: true });
    if (C.isSecretPath(rel)) bad(`Không sửa file bí mật ${rel} qua agent.`);
    if (!T.inScope(rel, w.scope)) bad(`${rel} nằm ngoài phạm vi được sửa của thư mục này (${T.scopeText(w.scope)}). Báo người dùng nếu thật sự cần sửa, hoặc giao cho thợ có phạm vi đó.`);
    const exists = fs.existsSync(abs);
    if (exists && fs.statSync(abs).isDirectory()) bad(`${rel} là thư mục.`);
    const before = exists ? readText(abs) : null;
    let after;
    if (name === 'write_file') { if (typeof a.content !== 'string') bad('Thiếu content.'); after = a.content; }
    else {
      if (!exists) bad(`Chưa có file ${rel}. Dùng write_file để tạo file mới.`);
      const o = String(a.old_string ?? ''), n = String(a.new_string ?? '');
      if (!o) bad('old_string trống. Dùng write_file để viết lại cả file.');
      if (o === n) bad('old_string và new_string giống nhau.');
      const count = before.split(o).length - 1;
      if (!count) bad(`Không tìm thấy old_string trong ${rel}. Đọc lại file (read_file) và chép đúng từng ký tự, kể cả khoảng trắng.`);
      if (count > 1 && !a.replace_all) bad(`old_string xuất hiện ${count} lần trong ${rel}. Thêm vài dòng xung quanh cho duy nhất, hoặc đặt replace_all=true.`);
      after = a.replace_all ? before.split(o).join(n) : before.replace(o, () => n);
    }
    const d = C.unified(rel, before, after);
    return { abs, rel, before, after, isNew: !exists, diff: d.text, added: d.added, removed: d.removed };
  };

  const TOOLS = [
    { name: 'list_files', title: 'Liệt kê file', access: 'read', description: 'Liệt kê file và thư mục (bỏ qua node_modules, .git, dist...). Có pattern dạng glob (ví dụ "src/**/*.ts") thì chỉ trả file khớp.', inputSchema: obj({ path: str('thư mục con, mặc định gốc dự án'), pattern: str('glob lọc, ví dụ **/*.test.js') }),
      run(w, a) {
        const { abs, rel } = resolveIn(w, a.path || '.');
        if (!fs.existsSync(abs) || !fs.statSync(abs).isDirectory()) bad(`Không có thư mục ${rel}.`);
        let list = walk(w.path, abs, { maxDepth: a.pattern ? 14 : 3, max: a.pattern ? 5000 : 400 });
        if (a.pattern) { const re = globRe(a.pattern); const re2 = globRe('**/' + a.pattern); list = list.filter((x) => !x.endsWith('/') && (re.test(x) || (!String(a.pattern).includes('/') && re2.test(x)))); }
        const shown = list.slice(0, 300);
        return { text: shown.length ? shown.join('\n') + (list.length > 300 ? `\n… và ${list.length - 300} mục khác (lọc bằng pattern)` : '') : 'Không có file nào khớp.' };
      } },
    { name: 'read_file', title: 'Đọc file', access: 'read', description: 'Đọc file chữ, trả từng dòng kèm số dòng. File dài thì đọc theo đoạn bằng offset (dòng bắt đầu, từ 1) và limit (số dòng, mặc định 400).', inputSchema: obj({ path: str('đường dẫn file'), offset: { type: 'number', description: 'dòng bắt đầu (từ 1)' }, limit: { type: 'number', description: 'số dòng, tối đa 2000' } }, ['path']),
      run(w, a) {
        const { abs, rel } = resolveIn(w, a.path);
        if (C.isSecretPath(rel)) bad(`${rel} có thể chứa khoá bí mật nên Socin Code không gửi nội dung cho AI. Mở file bằng trình soạn thảo nếu cần.`);
        if (!fs.existsSync(abs)) bad(`Không có file ${rel}.`);
        if (fs.statSync(abs).isDirectory()) bad(`${rel} là thư mục, dùng list_files.`);
        const lines = C.splitLines(readText(abs)); const from = Math.max(1, Number(a.offset) || 1); const n = Math.min(2000, Math.max(1, Number(a.limit) || 400));
        const part = lines.slice(from - 1, from - 1 + n).map((l, i) => `${String(from + i).padStart(5)}→${l.length > 600 ? l.slice(0, 600) + '…' : l}`);
        return { text: (part.join('\n') || '(file trống)') + (from - 1 + n < lines.length ? `\n… còn ${lines.length - (from - 1 + n)} dòng (đọc tiếp với offset=${from + n})` : ''), file: rel };
      } },
    { name: 'search', title: 'Tìm trong mã', access: 'read', description: 'Tìm theo biểu thức chính quy trong nội dung file, trả "file:dòng: nội dung". Có thể lọc thư mục (path) và glob (ví dụ *.ts).', inputSchema: obj({ pattern: str('biểu thức tìm (regex)'), path: str('thư mục con'), glob: str('lọc file, ví dụ *.js'), ignore_case: { type: 'boolean' } }, ['pattern']),
      run(w, a) {
        const { abs, rel } = resolveIn(w, a.path || '.'); const pat = String(a.pattern || ''); if (!pat) bad('Thiếu pattern.');
        let lines = [];
        if (RG) {
          const args = ['-n', '--no-heading', '--color', 'never', '--max-columns', '300', '--max-count', '50', ...(a.ignore_case ? ['-i'] : []), ...(a.glob ? ['--glob', String(a.glob)] : []), '--glob', '!.env*', '-e', pat, rel === '.' ? '.' : rel];
          const r = spawnSync('rg', args, { cwd: w.path, encoding: 'utf8', env: ENV, timeout: 20000, maxBuffer: 20 * 1024 * 1024 });
          if (r.status === 2) bad('Lỗi tìm: ' + String(r.stderr).trim().split('\n')[0]);
          lines = String(r.stdout || '').split('\n').filter(Boolean).map((l) => l.replace(/^\.\//, ''));
        } else {
          let re; try { re = new RegExp(pat, a.ignore_case ? 'i' : ''); } catch (e) { bad('Biểu thức sai: ' + e.message); }
          const g = a.glob ? globRe(String(a.glob).includes('/') ? a.glob : '**/' + a.glob) : null;
          for (const f of walk(w.path, abs, { max: 8000 })) {
            if (f.endsWith('/') || (g && !g.test(f)) || C.isSecretPath(f)) continue;
            let t; try { const b = fs.readFileSync(path.join(w.path, f)); if (b.length > MAX_READ || isBinary(b)) continue; t = b.toString('utf8'); } catch { continue; }
            t.split('\n').forEach((l, i) => { if (lines.length < 400 && re.test(l)) lines.push(`${f}:${i + 1}:${l.slice(0, 300)}`); });
            if (lines.length >= 400) break;
          }
        }
        return { text: lines.length ? lines.slice(0, 200).join('\n') + (lines.length > 200 ? `\n… và ${lines.length - 200} dòng khác` : '') : 'Không tìm thấy.' };
      } },
    { name: 'edit_file', title: 'Sửa file', access: 'edit', description: 'Thay một đoạn trong file: old_string (khớp từng ký tự, phải duy nhất trong file) thành new_string. replace_all=true để thay mọi chỗ. Đọc file trước khi sửa.', inputSchema: obj({ path: str('đường dẫn file'), old_string: str('đoạn cũ, chép đúng từ file'), new_string: str('đoạn mới'), replace_all: { type: 'boolean' } }, ['path', 'old_string', 'new_string']),
      run(w, a, sid) { const p = editPreview(w, a, 'edit_file'); fs.writeFileSync(p.abs, p.after); const snap = addSnap(sid, w, p.rel, p.before, p.after); return { text: `Đã sửa ${p.rel} (+${p.added} −${p.removed}).\n${clip(p.diff, 4000)}`, meta: { kind: 'diff', file: p.rel, diff: p.diff, added: p.added, removed: p.removed, snap } }; } },
    { name: 'write_file', title: 'Ghi file', access: 'edit', description: 'Tạo file mới hoặc viết lại toàn bộ file với content. Sửa một phần thì dùng edit_file.', inputSchema: obj({ path: str('đường dẫn file'), content: str('toàn bộ nội dung') }, ['path', 'content']),
      run(w, a, sid) { const p = editPreview(w, a, 'write_file'); fs.mkdirSync(path.dirname(p.abs), { recursive: true }); fs.writeFileSync(p.abs, p.after); const snap = addSnap(sid, w, p.rel, p.before, p.after); return { text: `${p.isNew ? 'Đã tạo' : 'Đã ghi'} ${p.rel} (${C.splitLines(p.after).length} dòng, +${p.added} −${p.removed}).`, meta: { kind: 'diff', file: p.rel, diff: p.diff, added: p.added, removed: p.removed, snap, isNew: p.isNew } }; } },
    { name: 'run_command', title: 'Chạy lệnh', access: 'run', description: 'Chạy lệnh terminal trong thư mục dự án (bash), ví dụ npm test, npm run build, python -m pytest. Trả mã thoát và output (cắt bớt nếu dài). Không dùng cho lệnh chạy mãi (server dev) trừ khi đặt timeout ngắn.', inputSchema: obj({ command: str('lệnh'), timeout: { type: 'number', description: 'giây, mặc định 120, tối đa 600' } }, ['command']),
      async run(w, a, sid) {
        const r = await runCommand(w, sid, a.command, a.timeout);
        const head = `$ ${a.command}\n`; const tail = r.killed ? `\n[dừng: ${r.killed}]` : `\n[mã thoát ${r.code} · ${(r.ms / 1000).toFixed(1)} giây]`;
        return { text: head + clip(r.out) + tail, isError: r.code !== 0, meta: { kind: 'term', command: a.command, code: r.code, killed: r.killed, ms: r.ms } };
      } },
    { name: 'git_status', title: 'Git: trạng thái', access: 'read', description: 'git status ngắn: nhánh, file đã sửa/chưa theo dõi.', inputSchema: obj(),
      run(w) { if (!isRepo(w)) return { text: 'Thư mục này chưa là repo git (chạy "git init" nếu muốn).' }; return { text: git(w, ['status', '--short', '--branch']).out.trim() || 'Sạch.' }; } },
    { name: 'git_diff', title: 'Git: thay đổi', access: 'read', description: 'Xem thay đổi chưa commit (git diff). staged=true để xem phần đã stage. path để lọc một file/thư mục.', inputSchema: obj({ path: str('lọc theo file/thư mục'), staged: { type: 'boolean' } }),
      run(w, a) {
        if (!isRepo(w)) bad('Chưa là repo git.');
        const args = ['diff', '--no-color', ...(a.staged ? ['--cached'] : []), ...(a.path ? ['--', resolveIn(w, a.path).rel] : [])];
        const d = git(w, args).out; const un = a.staged ? '' : git(w, ['ls-files', '--others', '--exclude-standard']).out.trim();
        return { text: clip((d.trim() || 'Không có thay đổi đã theo dõi.') + (un ? `\n\nFile mới chưa theo dõi:\n${un}` : '')) };
      } },
    { name: 'git_log', title: 'Git: lịch sử', access: 'read', description: 'Các commit gần đây (một dòng mỗi commit).', inputSchema: obj({ n: { type: 'number', description: 'số commit, mặc định 10' } }),
      run(w, a) { if (!isRepo(w)) bad('Chưa là repo git.'); return { text: git(w, ['log', '--oneline', '--decorate', '-n', String(Math.min(50, Math.max(1, Number(a.n) || 10)))]).out.trim() || 'Chưa có commit.' }; } },
    { name: 'git_commit', title: 'Git: commit', access: 'run', description: 'Stage và commit. files: danh sách file cần stage (bỏ trống = tất cả thay đổi). Không push.', inputSchema: obj({ message: str('thông điệp commit'), files: { type: 'array', items: { type: 'string' }, description: 'file cần commit' } }, ['message']),
      run(w, a) {
        if (!isRepo(w)) bad('Chưa là repo git.');
        const msg = String(a.message || '').trim(); if (!msg) bad('Thiếu thông điệp commit.');
        const files = Array.isArray(a.files) && a.files.length ? a.files.map((f) => resolveIn(w, f).rel) : null;
        const add = git(w, ['add', ...(files ? ['--', ...files] : ['-A'])]); if (add.code) bad('git add lỗi: ' + add.out);
        const c = git(w, ['commit', '-m', msg]);
        return { text: c.out.trim(), isError: c.code !== 0 };
      } },
    { name: 'delegate_task', title: 'Giao việc cho thợ phụ', access: 'run', description: 'Giao việc code trọn gói cho thợ phụ (tầng 2 của điều phối 3 tầng). jcode/Codex tự sửa file trong WORKTREE GIT RIÊNG (nhánh socin/tho-<id>), không đụng thư mục dự án cho tới khi gộp bằng apply_worker; Model trên máy (Ollama, vd Qwen3 Coder) cũng tự sửa file trong worktree riêng và tự chạy verify; Gemini chỉ trả mã đề xuất. scope: thư mục/file thợ được sửa (vd ["src/ui"]), file sửa ngoài phạm vi bị trả lại. Nhiều gói độc lập thì truyền tasks (tối đa 4, mỗi gói một scope không chồng nhau) để các thợ chạy SONG SONG. engine: auto, jcode, opencode, codex, gemini, device. attempts 2-3: cùng một việc giao 2-3 thợ làm song song (xoay vòng các lõi), giữ bản qua verify và gọn nhất, bỏ các bản khác (nên kèm verify). Sau đó một model KHÁC thợ soát chéo diff (ĐẠT / CẦN SỬA). Thợ đọc trí nhớ đội (team_lessons) trước khi làm. Xong: xem list_workers, kiểm định (đọc diff, chạy test) rồi apply_worker.', inputSchema: obj({ task: str('việc cần làm, ghi rõ file và tiêu chí xong (bỏ trống nếu dùng tasks)'), engine: str('auto | jcode | opencode | codex | gemini | device', { enum: ['auto', 'jcode', 'opencode', 'codex', 'gemini', 'device'] }), verify: str('lệnh kiểm tra chạy trong worktree sau khi thợ xong, vd "npm test"; đỏ thì thợ trên máy tự sửa tiếp (rounds lần)'), rounds: { type: 'number', description: 'số lần thợ trên máy tự sửa khi verify đỏ, mặc định theo cài đặt (2)' }, attempts: { type: 'number', description: 'số bản làm thử song song cho một việc (1-3), mặc định theo cài đặt; việc khó hoặc dễ sai thì để 2-3 kèm verify' }, scope: { type: 'array', items: { type: 'string' }, description: 'thư mục/file được sửa, vd ["src/ui"]; bỏ trống = phạm vi của thư mục dự án' }, files: { type: 'array', items: { type: 'string' }, description: 'file liên quan' }, tasks: { type: 'array', description: 'nhiều gói chạy song song', items: obj({ name: str('tên ngắn, vd Giao diện'), task: str('việc'), scope: { type: 'array', items: { type: 'string' } }, engine: str('auto | jcode | opencode | codex | gemini | device'), files: { type: 'array', items: { type: 'string' } } }, ['task', 'scope']) }, isolate: { type: 'boolean', description: 'mặc định true: jcode/Codex chạy trong worktree riêng' }, timeout: { type: 'number', description: 'giây, mặc định 900, tối đa 1800' } }),
      run: async (w, a, session) => (delegateFn ? delegateFn(w, a, session, WT, CT) : { text: 'Chưa bật thợ phụ (Vai trò model).', isError: true }) },
    { name: 'team_lessons', title: 'Trí nhớ đội', access: 'read', description: 'Trí nhớ chung của đội thợ cho thư mục này: lỗi đã gặp và cách sửa, ý soát chéo, ghi chú của Điều phối. Thợ tự đọc bài học liên quan trước khi làm. action "list" (query để lọc theo việc), "add" (text: một bài học ngắn, vd "test cần chạy với TZ=UTC") .', inputSchema: obj({ action: str('list | add', { enum: ['list', 'add'] }), query: str('lọc bài học theo việc/tên file'), text: str('bài học cần ghi (action add)') }),
      run: async (w, a) => (lessonsFn ? lessonsFn(w, a) : { text: 'Chưa bật trí nhớ đội.', isError: true }) },
    { name: 'list_workers', title: 'Xem việc của thợ', access: 'read', description: 'Danh sách việc thợ phụ đã làm trong worktree riêng: id, nhánh, file đổi, file bị trả lại vì ngoài phạm vi, trạng thái (ready = chờ gộp). id có thì trả kèm diff để kiểm định trước khi gộp.', inputSchema: obj({ id: str('id thợ để xem diff') }),
      run(w, a) {
        if (a.id) { const x = WT.get(w.id, String(a.id)); return { text: `Thợ ${x.name || x.id} · ${x.engine} · nhánh ${x.branch} · ${x.state}\nPhạm vi: ${T.scopeText(x.scope)}${x.reverted && x.reverted.length ? `\nĐã trả lại (ngoài phạm vi): ${x.reverted.join(', ')}` : ''}\n\n${clip(WT.diff(w.id, x.id) || '(không có diff)')}` }; }
        const list = WT.list(w.id).filter((x) => ['ready', 'running', 'error'].includes(x.state));
        return { text: list.length ? list.map((x) => `- ${x.id}${x.name ? ' (' + x.name + ')' : ''} · ${x.engine} · ${x.state} · ${x.branch} · ${(x.files || []).length} file${x.reverted && x.reverted.length ? ` · trả lại ${x.reverted.length} file ngoài phạm vi` : ''} · ${String(x.task).slice(0, 80)}`).join('\n') : 'Chưa có việc nào của thợ đang chờ gộp.' };
      } },
    { name: 'apply_worker', title: 'Gộp / bỏ việc của thợ', access: 'run', description: 'Sau khi kiểm định (đọc diff bằng list_workers id, chạy test): action "apply" áp thay đổi của thợ vào thư mục dự án (chưa commit; chồng với thay đổi hiện có thì không đụng gì và báo), "discard" bỏ worktree và nhánh của thợ.', inputSchema: obj({ id: str('id thợ'), action: str('apply | discard', { enum: ['apply', 'discard'] }) }, ['id', 'action']),
      run(w, a) {
        if (a.action === 'discard') return { text: WT.discard(w, String(a.id)).text };
        const r = WT.apply(w, String(a.id));
        const bad2 = r.files.filter((f) => !T.inScope(f, w.scope));
        return { text: r.text + (bad2.length ? `\nLưu ý: ${bad2.join(', ')} ngoài phạm vi của thư mục dự án.` : ''), isError: !r.ok };
      } },
    { name: 'db_query', title: 'Truy vấn CSDL (chỉ đọc)', access: 'query', description: 'Chạy MỘT câu SQL chỉ đọc (SELECT / WITH / EXPLAIN / SHOW / PRAGMA đọc) trên cơ sở dữ liệu người dùng đã gắn cho thư mục này (SQLite hoặc Postgres, cài ở bảng Thợ). Câu ghi/xoá/sửa bảng bị chặn; kết nối mở ở chế độ chỉ đọc. Trả tối đa 200 dòng. Luôn hỏi người dùng trước vì dữ liệu có thể nhạy cảm.', inputSchema: obj({ sql: str('câu SQL chỉ đọc'), limit: { type: 'number', description: 'số dòng tối đa, mặc định 50, tối đa 200' } }, ['sql']),
      run: (w, a) => dbQuery(w, a) },
    { name: 'wide_read', title: 'Đọc rộng (Gemini)', access: 'run', description: 'Nhờ Gemini (ngữ cảnh 1 triệu token) đọc cả dự án hoặc vài thư mục rồi trả lời ngắn kèm đường dẫn file. Dùng khi cần đọc nhiều hơn khoảng 50.000 token: hiểu kiến trúc, lần luồng dữ liệu qua nhiều thư mục, tìm mọi chỗ dùng một khái niệm, tóm tắt tài liệu dài. Đỡ token hơn đọc từng file. Tự bỏ file bí mật (.env, khoá), build, nhị phân. Mã được gửi sang Google nên luôn hỏi người dùng trước. Sau đó vẫn read_file đúng chỗ trước khi sửa.', inputSchema: obj({ question: str('câu hỏi cụ thể cần Gemini trả lời'), paths: { type: 'array', items: { type: 'string' }, description: 'chỉ đọc các thư mục/file này (bỏ trống = cả dự án)' }, model: str('bỏ trống = model đọc rộng trong Vai trò model') }, ['question']),
      run: async (w, a) => (wideFn ? wideFn(w, a) : { text: 'Chưa bật đọc rộng (Vai trò model).', isError: true }) },
    { name: 'todo_write', title: 'Kế hoạch', access: 'read', description: 'Ghi/cập nhật danh sách việc của nhiệm vụ hiện tại (thay cả danh sách). status: todo, doing, done. Chỉ một việc "doing" một lúc.', inputSchema: obj({ todos: { type: 'array', items: obj({ content: str('việc cần làm'), status: str('todo | doing | done', { enum: ['todo', 'doing', 'done'] }) }, ['content', 'status']) } }, ['todos']),
      run(w, a) { const t = C.cleanTodos(a.todos); return { text: `Đã cập nhật kế hoạch: ${t.filter((x) => x.status === 'done').length}/${t.length} việc xong.`, meta: { kind: 'todos', todos: t } }; } },
  ];
  const BY = new Map(TOOLS.map((t) => [t.name, t]));
  /** Lệnh mã cho thợ tại máy (socinroles.js): chạy thẳng trên worktree riêng của thợ, không hỏi (worktree cách ly, gộp mới hỏi). */
  const CT = {
    defs: (names) => TOOLS.filter((t) => names.includes(t.name)).map((t) => ({ name: t.name, description: t.description, input_schema: t.inputSchema })),
    async run(w, name, input, sid) { const t = BY.get(name); if (!t) return { text: `Không có lệnh "${name}".`, isError: true }; try { return await t.run(w, input && typeof input === 'object' ? input : {}, sid); } catch (e) { return { text: String(e.message || e), isError: true }; } },
  };
  const toolDefs = () => TOOLS.map((t) => ({ name: t.name, title: t.title, description: t.description, inputSchema: t.inputSchema, access: t.access }));

  /** Gọi lệnh: kiểm tra chế độ quyền và sự đồng ý của người dùng ở đây (không tin hoàn toàn trình duyệt). */
  async function callTool(name, input, { ws, session, mode = 'ask', confirmed = false } = {}) {
    const t = BY.get(name); if (!t) return { text: `Không có lệnh "${name}".`, isError: true };
    const a = input && typeof input === 'object' ? input : {};
    mode = C.cleanMode(mode);
    if (!C.allowed(mode, t.access)) return { text: `Đang ở chế độ "${C.MODES[mode].label}": chỉ đọc mã và lập kế hoạch. Trình bày kế hoạch để người dùng duyệt rồi chuyển chế độ.`, isError: true };
    if (C.needsAsk(mode, t.access, a) && !confirmed) return { text: 'Lệnh này cần người dùng đồng ý trước.', isError: true };
    try { const w = wsById(ws); return await t.run(w, a, session); } catch (e) { return { text: String(e.message || e), isError: true }; }
  }
  /** Xem trước thay đổi để hỏi người dùng (không ghi gì). */
  function preview(name, input, ws) {
    const w = wsById(ws);
    if (name === 'edit_file' || name === 'write_file') { const p = editPreview(w, input || {}, name); return { kind: 'diff', file: p.rel, diff: p.diff, added: p.added, removed: p.removed, isNew: p.isNew }; }
    if (name === 'run_command') return { kind: 'term', command: String((input || {}).command || '') };
    if (name === 'wide_read') { const i = input || {}; return { kind: 'wide', question: String(i.question || '').slice(0, 2000), paths: Array.isArray(i.paths) ? i.paths.map(String).slice(0, 30) : [] }; }
    if (name === 'delegate_task') {
      const i = input || {}; const tasks = T.cleanTasks(i.tasks);
      const ov = tasks.length > 1 ? T.overlaps(tasks) : [];
      return { kind: 'delegate', attempts: Math.max(1, Math.min(3, Math.round(+i.attempts) || (cfgAttempts ? cfgAttempts() : 1))), engine: String(i.engine || 'auto'), task: String(i.task || '').slice(0, 4000), verify: String(i.verify || '').slice(0, 300), scope: T.cleanScope(i.scope && i.scope.length ? i.scope : w.scope), isolate: i.isolate !== false && isRepo(w), tasks, overlap: ov.map(([a, b, why]) => `gói ${a + 1} và ${b + 1}: ${why}`) };
    }
    if (name === 'db_query') { const chk = T.readOnlySql((input || {}).sql); if (!chk.ok) bad(chk.reason); const d = dbOf(w.id); if (!d) bad('Chưa gắn cơ sở dữ liệu cho thư mục này (bảng Thợ → CSDL chỉ đọc).'); return { kind: 'query', sql: chk.sql, db: d.kind === 'sqlite' ? 'SQLite ' + path.basename(d.path) : 'Postgres ' + T.maskUrl(d.url) }; }
    if (name === 'apply_worker') { const x = WT.get(w.id, String((input || {}).id || '')); return { kind: 'worker', action: (input || {}).action === 'discard' ? 'discard' : 'apply', id: x.id, name: x.name, branch: x.branch, files: x.files || [], diff: (input || {}).action === 'discard' ? '' : clip(WT.diff(w.id, x.id), 60000) }; }
    if (name === 'git_commit') return { kind: 'commit', message: String((input || {}).message || ''), status: isRepo(w) ? git(w, ['status', '--short']).out.trim() : '' };
    return {};
  }

  // ---------- ngữ cảnh mỗi lượt ----------
  function context(ws) {
    const w = wsById(ws);
    let tree = []; try { tree = fs.readdirSync(w.path, { withFileTypes: true }).filter((e) => !IGNORE.has(e.name)).map((e) => e.name + (e.isDirectory() ? '/' : '')).sort().slice(0, 60); } catch {}
    const repo = isRepo(w);
    const gitInfo = repo ? { branch: git(w, ['rev-parse', '--abbrev-ref', 'HEAD']).out.trim(), status: git(w, ['status', '--short']).out.trim().split('\n').filter(Boolean).slice(0, 25).join('\n') } : null;
    let memory = null;
    for (const f of ['SOCIN.md', 'AGENTS.md', 'CLAUDE.md']) { const p = path.join(w.path, f); if (fs.existsSync(p)) { try { memory = { file: f, text: fs.readFileSync(p, 'utf8').slice(0, 16000) }; break; } catch {} } }
    const d = dbOf(w.id);
    const workers = WT.list(w.id).filter((x) => x.state === 'ready').map((x) => ({ id: x.id, name: x.name, files: (x.files || []).length }));
    return { workspace: { id: w.id, name: w.name, path: w.path }, platform: `${os.platform()} ${os.arch()}`, git: gitInfo, tree, memory, scope: T.cleanScope(w.scope), db: d ? d.kind : '', workers };
  }

  // ---------- duyệt thư mục để chọn, clone repo ----------
  function browse(p) {
    const abs = path.resolve(expand(p || '~'));
    let ents; try { ents = fs.readdirSync(abs, { withFileTypes: true }); } catch { bad('Không mở được thư mục ' + abs); }
    const dirs = ents.filter((e) => e.isDirectory() && !e.name.startsWith('.') && !IGNORE.has(e.name)).map((e) => e.name).sort((a, b) => a.localeCompare(b)).slice(0, 300);
    return { path: abs, parent: path.dirname(abs) !== abs ? path.dirname(abs) : null, dirs, isRepo: fs.existsSync(path.join(abs, '.git')) };
  }
  function suggestions() {
    const out = [];
    const push = (p, why) => { try { if (fs.existsSync(p) && fs.statSync(p).isDirectory()) out.push({ path: p, why }); } catch {} };
    for (const base of [projRoot(), F.clones, path.join(WS, 'repos')]) { try { for (const d of fs.readdirSync(base)) push(path.join(base, d), base === projRoot() ? 'thư mục dự án Socin' : base === F.clones ? 'đã clone' : 'S Test Hub'); } catch {} }
    for (const d of ['Projects', 'Code', 'code', 'Developer', 'dev', 'src', 'GitHub', 'Downloads/ClaudeCode']) push(path.join(os.homedir(), d), 'thư mục hay dùng');
    return out.slice(0, 30);
  }
  function clone(url) {
    const u = String(url || '').trim();
    if (!/^(https:\/\/[\w.-]+\/[\w.\/-]+?|git@[\w.-]+:[\w.\/-]+?)(\.git)?$/.test(u)) bad('Địa chỉ repo không hợp lệ (https://github.com/owner/repo).');
    const name = u.replace(/\.git$/, '').split(/[\/:]/).pop().replace(/[^\w.-]/g, '_');
    const old = path.join(F.clones, name);
    if (fs.existsSync(old)) return Promise.resolve(addWorkspace(old, name));
    const dest = path.join(projRoot(), name);
    if (fs.existsSync(dest)) return Promise.resolve(addWorkspace(dest, name));
    fs.mkdirSync(projRoot(), { recursive: true });
    return new Promise((resolve, reject) => {
      const p = spawn('git', ['clone', '--', u, dest], { env: ENV }); let err = '';
      p.stderr.on('data', (d) => { err = (err + d).slice(-800); });
      const t = setTimeout(() => p.kill('SIGKILL'), 300000);
      p.on('close', (c) => { clearTimeout(t); c === 0 ? resolve(addWorkspace(dest, name)) : reject(Object.assign(new Error('Clone lỗi: ' + err.trim().split('\n').pop()), { code: 400 })); });
    });
  }

  // ---------- HTTP /api/code/* ----------
  const MAXB = 16 * 1024 * 1024;
  const bigBody = (req) => new Promise((resolve, reject) => { let n = 0; const parts = []; req.on('data', (d) => { n += d.length; if (n > MAXB) { reject(Object.assign(new Error('Gói gửi quá lớn'), { code: 413 })); req.destroy(); } else parts.push(d); }); req.on('end', () => { try { resolve(JSON.parse(Buffer.concat(parts).toString('utf8') || '{}')); } catch { resolve({}); } }); });

  const handler = async (req, res, u) => {
    if (!u.pathname.startsWith('/api/code/')) return false;
    const r = u.pathname.slice(10); const post = req.method === 'POST'; const q = (k) => u.searchParams.get(k) || '';
    // Lệnh POST phải gửi JSON (trang web lạ không gửi được JSON tới 127.0.0.1 khi chưa qua CORS)
    if (post && !/^application\/json/.test(String(req.headers['content-type'] || ''))) return json(res, 415, { error: 'Cần content-type application/json' }), true;
    try {
      if (r === 'tools') return json(res, 200, { tools: toolDefs(), modes: C.MODES, rg: RG }), true;
      if (r === 'workspaces' && !post) return json(res, 200, { workspaces: workspaces().map((w) => ({ ...w, exists: fs.existsSync(w.path) })), suggestions: suggestions(), root: projRoot(), defaultRoot: DEF_ROOT }), true;
      if (r === 'workspaces' && post) { const b = await body(req); return json(res, 200, { workspace: b.create ? createWorkspace(b) : addWorkspace(b.path, b.name) }), true; }
      if (r === 'root' && !post) return json(res, 200, { root: projRoot(), defaultRoot: DEF_ROOT }), true;
      if (r === 'root' && post) { const b = await body(req); return json(res, 200, { root: setRoot(b.root), defaultRoot: DEF_ROOT }), true; }
      if (r === 'workspaces/update' && post) { const b = await body(req); const list = workspaces(); const w = list.find((x) => x.id === b.id) || bad('Không có thư mục này.', 404); if (b.projectId !== undefined) w.projectId = String(b.projectId || '').slice(0, 40); if (typeof b.name === 'string' && b.name.trim()) w.name = b.name.trim().slice(0, 60); if (b.scope !== undefined) w.scope = T.cleanScope(b.scope); saveWs(list); return json(res, 200, { workspace: w }), true; }
      if (r === 'workspaces/remove' && post) { const b = await body(req); saveWs(workspaces().filter((w) => w.id !== b.id)); return json(res, 200, { ok: true }), true; }
      if (r === 'browse') return json(res, 200, browse(q('path'))), true;
      if (r === 'clone' && post) { const b = await body(req); return json(res, 200, { workspace: await clone(b.url) }), true; }
      if (r === 'context') return json(res, 200, context(q('ws'))), true;
      if (r === 'files') { const w = wsById(q('ws')); const k = q('q').toLowerCase(); const all = walk(w.path, w.path, { max: 6000 }).filter((f) => !f.endsWith('/')); return json(res, 200, { files: (k ? all.filter((f) => f.toLowerCase().includes(k)) : all).slice(0, 50) }), true; }
      if (r === 'file') { const w = wsById(q('ws')); const { abs, rel } = resolveIn(w, q('path')); if (C.isSecretPath(rel)) bad('File bí mật, không hiển thị.'); return json(res, 200, { path: rel, text: readText(abs) }), true; }
      if (r === 'changes') {
        const w = wsById(q('ws')); if (!isRepo(w)) return json(res, 200, { repo: false }), true;
        const st = git(w, ['status', '--porcelain=v1', '--branch']).out.split('\n').filter(Boolean);
        const branch = (st[0] || '').replace(/^## /, ''); const files = st.slice(1).map((l) => ({ code: l.slice(0, 2), file: l.slice(3) }));
        return json(res, 200, { repo: true, branch, files, diff: clip(git(w, ['diff', '--no-color', 'HEAD']).out, 200000) }), true;
      }
      if (r === 'call' && post) { const b = await bigBody(req); return json(res, 200, await callTool(String(b.name || ''), b.input || {}, { ws: String(b.ws || ''), session: String(b.session || ''), mode: b.mode, confirmed: b.confirmed === true })), true; }
      if (r === 'preview' && post) { const b = await bigBody(req); try { return json(res, 200, { ok: true, ...preview(String(b.name || ''), b.input || {}, String(b.ws || '')) }), true; } catch (e) { return json(res, 200, { ok: false, error: e.message }), true; } }
      if (r === 'undo' && post) { const b = await body(req); return json(res, 200, undo(String(b.session || ''), String(b.snap || ''))), true; }
      if (r === 'kill' && post) { const b = await body(req); const p = running.get(String(b.session || '')); if (p) p.kill2('người dùng bấm Dừng'); const k2 = killDelegate ? killDelegate(String(b.session || '')) : false; return json(res, 200, { ok: true, killed: !!p || k2 }), true; }
      if (r === 'db' && !post) return json(res, 200, { db: dbPublic(wsById(q('ws')).id), psql: has('psql'), sqlite3: has('sqlite3') }), true;
      if (r === 'db' && post) { const b = await body(req); return json(res, 200, { db: dbSet(wsById(String(b.ws || '')).id, b.kind ? b : null) }), true; }
      if (r === 'workers' && !post) { const w = wsById(q('ws')); return json(res, 200, { workers: WT.list(w.id).filter((x) => x.state !== 'discarded').slice(0, 20), scope: T.cleanScope(w.scope) }), true; }
      if (r === 'workers/diff' && !post) { const w = wsById(q('ws')); return json(res, 200, { diff: clip(WT.diff(w.id, q('id')), 200000) }), true; }
      if (r === 'workers/apply' && post) { const b = await body(req); const w = wsById(String(b.ws || '')); return json(res, 200, b.action === 'discard' ? WT.discard(w, String(b.id || '')) : WT.apply(w, String(b.id || ''))), true; }
      if (r === 'sessions' && !post) return json(res, 200, { sessions: C.cleanSessions(rj(F.sessions, [])) }), true;
      if (r === 'sessions' && post) { const b = await bigBody(req); wj(F.sessions, C.cleanSessions(b.sessions)); return json(res, 200, { ok: true }), true; }
      return json(res, 404, { error: 'not found' }), true;
    } catch (e) { return json(res, e.code === 413 ? 413 : e.code === 404 ? 404 : 400, { error: String(e.message || e) }), true; }
  };
  handler.WT = WT; handler.dbQuery = dbQuery; handler.callTool = callTool; handler.workspaces = workspaces; handler.addWorkspace = addWorkspace; handler.createWorkspace = createWorkspace; handler.projRoot = projRoot; handler.preview = preview; handler.undo = undo; handler.context = context; handler.TOOLS = TOOLS;
  handler.setDelegate = (fn, kill, lessons, attempts) => { delegateFn = fn; killDelegate = kill; lessonsFn = lessons || null; cfgAttempts = attempts || null; };
  handler.setWide = (fn) => { wideFn = typeof fn === 'function' ? fn : null; };
  handler.codeTools = CT;
  return handler;
};
