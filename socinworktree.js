// Worktree riêng cho từng thợ phụ (tầng 2 của điều phối 3 tầng):
// - Mỗi lần giao việc cho jcode/Codex: tạo `git worktree` + nhánh `socin/tho-<id>` từ HEAD, thợ chỉ sửa trong đó (không giẫm file của nhau khi chạy song song).
// - Xong việc: file sửa ngoài phạm vi bị trả lại như cũ, phần còn lại commit vào nhánh của thợ.
// - Điều phối/người dùng xem rồi "Gộp" (áp diff vào thư mục dự án, chưa commit) hoặc "Bỏ" (xoá worktree + nhánh).
// Dữ liệu: <workspace>/socin-studio/worktrees/<id>/ (thư mục làm việc), worktrees/workers.json (sổ thợ).
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const T = require('./public/tiercore.js');

const LINKS = ['node_modules', '.venv', 'venv']; // dùng chung thư viện đã cài của dự án (symlink, không commit)

module.exports = function socinWorktree({ WS }) {
  const DIR = path.join(WS, 'socin-studio', 'worktrees');
  const META = path.join(DIR, 'workers.json');
  fs.mkdirSync(DIR, { recursive: true });
  const ENV = { ...process.env, GIT_TERMINAL_PROMPT: '0', PAGER: 'cat', GIT_PAGER: 'cat', NO_COLOR: '1' };
  const bad = (m, code = 400) => { const e = new Error(m); e.code = code; throw e; };
  const git = (cwd, args, input) => { const r = spawnSync('git', args, { cwd, encoding: 'utf8', env: ENV, input, timeout: 60000, maxBuffer: 50 * 1024 * 1024 }); return { code: r.status ?? 1, out: String(r.stdout || ''), err: String(r.stderr || '') }; };
  const rj = () => { try { const v = JSON.parse(fs.readFileSync(META, 'utf8')); return Array.isArray(v) ? v : []; } catch { return []; } };
  const wj = (list) => { fs.writeFileSync(META + '.tmp', JSON.stringify(list.slice(-200))); fs.renameSync(META + '.tmp', META); };
  const save = (x) => { const list = rj(); const i = list.findIndex((y) => y.id === x.id); if (i >= 0) list[i] = x; else list.push(x); wj(list); return x; };
  const isRepo = (p) => git(p, ['rev-parse', '--is-inside-work-tree']).out.trim() === 'true';
  const lines = (s) => String(s || '').split('\n').map((x) => x.trim()).filter(Boolean);
  const EXCL = LINKS.map((l) => ':!' + l);

  /** Tạo worktree cho một thợ. w: thư mục dự án { id, path }. */
  function create(w, { task = '', engine = '', scope = [], name = '' } = {}) {
    if (!isRepo(w.path)) bad('Thư mục dự án chưa là repo git nên không tạo được worktree riêng cho thợ (chạy "git init" và commit trước).');
    const head = git(w.path, ['rev-parse', 'HEAD']);
    if (head.code) bad('Repo chưa có commit nào, commit một lần trước khi giao việc cho thợ.');
    const id = 't' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
    const branch = 'socin/tho-' + id; const wtPath = path.join(DIR, id);
    const r = git(w.path, ['worktree', 'add', '-q', '-b', branch, wtPath, head.out.trim()]);
    if (r.code) bad('Không tạo được worktree: ' + (r.err || r.out).trim().split('\n').pop());
    for (const l of LINKS) { const src = path.join(w.path, l); const dst = path.join(wtPath, l); try { if (fs.existsSync(src) && !fs.existsSync(dst)) fs.symlinkSync(src, dst, 'dir'); } catch {} }
    const dirty = lines(git(w.path, ['status', '--porcelain']).out).length;
    return save({ id, ws: w.id, repo: w.path, branch, path: wtPath, base: head.out.trim(), task: String(task).slice(0, 600), engine, name: String(name || '').slice(0, 40), scope: T.cleanScope(scope), created: Date.now(), state: 'running', dirtyMain: dirty });
  }

  /** Thợ xong: trả lại file ngoài phạm vi, commit phần còn lại vào nhánh của thợ. */
  function finish(x, { message = '' } = {}) {
    const p = x.path;
    git(p, ['add', '-A', '--', '.', ...EXCL]);
    const changed = lines(git(p, ['diff', '--cached', '--name-only', '--no-renames', x.base]).out);
    const out = T.outOfScope(changed, x.scope);
    const reverted = [];
    for (const f of out) {
      const existed = git(p, ['cat-file', '-e', `${x.base}:${f}`]).code === 0;
      if (existed) git(p, ['checkout', x.base, '--', f]);
      else { git(p, ['rm', '-q', '--cached', '-f', '--', f]); try { fs.rmSync(path.join(p, f), { force: true }); } catch {} }
      reverted.push(f);
    }
    git(p, ['add', '-A', '--', '.', ...EXCL]);
    const files = lines(git(p, ['diff', '--cached', '--name-only', x.base]).out);
    x.reverted = reverted; x.files = files; x.finished = Date.now();
    if (!files.length) { removeTree(x); x.state = 'empty'; return save(x); }
    const msg = (message || `Thợ phụ ${x.engine || ''}: ${x.task}`).replace(/\s+/g, ' ').trim().slice(0, 200);
    const c = git(p, ['-c', 'user.name=Socin thợ phụ', '-c', 'user.email=tho-phu@socin.local', '-c', 'commit.gpgsign=false', 'commit', '-q', '--no-verify', '-m', msg]);
    if (c.code) { x.state = 'error'; x.error = (c.err || c.out).trim().split('\n').pop(); return save(x); }
    x.stat = git(p, ['diff', '--stat', x.base, 'HEAD']).out.trim().split('\n').slice(-12).join('\n');
    x.state = 'ready';
    return save(x);
  }
  function removeTree(x) {
    for (const l of LINKS) { try { const d = path.join(x.path, l); if (fs.lstatSync(d).isSymbolicLink()) fs.unlinkSync(d); } catch {} }
    git(x.repo, ['worktree', 'remove', '--force', x.path]);
    try { fs.rmSync(x.path, { recursive: true, force: true }); } catch {}
    git(x.repo, ['worktree', 'prune']);
    git(x.repo, ['branch', '-D', x.branch]);
  }
  const fail = (x, why) => { try { removeTree(x); } catch {} x.state = 'error'; x.error = String(why || '').slice(0, 300); return save(x); };

  const list = (wsId) => rj().filter((x) => !wsId || x.ws === wsId).slice(-40).reverse().map((x) => ({ ...x, exists: fs.existsSync(x.path) }));
  const get = (wsId, id) => rj().find((x) => x.id === id && (!wsId || x.ws === wsId)) || bad('Không có thợ ' + id + ' trong thư mục này.', 404);
  /** Diff của thợ so với lúc bắt đầu (để xem trước khi gộp). */
  function diff(wsId, id) { const x = get(wsId, id); if (x.state !== 'ready') return ''; return git(x.repo, ['diff', '--no-color', x.base, x.branch]).out; }

  /** Gộp: áp diff của nhánh thợ vào thư mục dự án (không commit). Lỗi chồng thì không đụng gì, báo file chồng. */
  function apply(w, id) {
    const x = get(w.id, id);
    if (x.state !== 'ready') bad(`Thợ ${id} không có gì để gộp (${x.state}).`);
    const patch = git(x.repo, ['diff', '--binary', x.base, x.branch]).out;
    if (!patch.trim()) { removeTree(x); x.state = 'empty'; save(x); return { ok: true, files: [], text: 'Nhánh thợ không có thay đổi.' }; }
    const chk = git(w.path, ['apply', '--check', '--whitespace=nowarn', '-'], patch);
    if (chk.code) {
      const where = lines(chk.err).filter((l) => /^error:/.test(l)).slice(0, 8).join('\n');
      return { ok: false, files: x.files, text: `Không gộp được vì chồng với thay đổi hiện có trong thư mục dự án:\n${where}\nCommit/cất thay đổi hiện tại rồi gộp lại, hoặc gộp tay nhánh ${x.branch}.` };
    }
    const r = git(w.path, ['apply', '--whitespace=nowarn', '-'], patch);
    if (r.code) return { ok: false, files: x.files, text: 'git apply lỗi: ' + r.err.trim().split('\n').pop() };
    removeTree(x); x.state = 'applied'; x.applied = Date.now(); save(x);
    return { ok: true, files: x.files, text: `Đã gộp ${x.files.length} file của thợ ${x.name || x.id} vào thư mục dự án (chưa commit): ${x.files.join(', ')}` };
  }
  function discard(w, id) { const x = get(w.id, id); if (['ready', 'running', 'error'].includes(x.state) && fs.existsSync(x.path)) removeTree(x); x.state = 'discarded'; save(x); return { ok: true, text: `Đã bỏ việc của thợ ${x.name || x.id} (xoá worktree và nhánh ${x.branch}).` }; }

  return { DIR, create, finish, fail, list, get, diff, apply, discard, isRepo };
};
