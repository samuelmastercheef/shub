// Socin CI: CI riêng chạy ngay trên máy này, thay cho GitHub Actions.
// - Một token GitHub dùng chung cho mọi repo (không phải đăng ký runner/khoá ở từng repo). Có thể thêm token của tài khoản khác.
// - Máy tự hỏi GitHub định kỳ (mặc định 60 giây, dùng ETag nên lần không đổi gần như không tốn gì), không cần VPS hay webhook.
// - Thấy commit mới ở nhánh mặc định hoặc PR đang mở: kéo đúng commit đó, chạy lệnh, báo xanh/đỏ lên GitHub (commit status "Socin CI").
// - PR: sau khi chạy xong, agent Kiểm định (tầng 3) soát diff (khoá lộ, file bí mật, dấu xung đột, ngoài phạm vi, tắt test) + AI duyệt nếu có,
//   báo commit status riêng "Socin Kiểm định" (bật "bắt buộc" trong bảo vệ nhánh GitHub để chặn merge). Cấu hình: khối review: trong .socin-ci.yml.
// - Lệnh chạy lấy theo thứ tự: lệnh riêng nhập trong Socin Studio → file .socin-ci.yml/.json trong repo
//   → workflow có sẵn ở .github/workflows (chạy các bước run:, hiểu if/needs/env/matrix) → tự nhận (npm test, pytest, go test).
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, spawnSync } = require('child_process');
const { parseYaml, evaluate, interp, globMatch, truthy, toStr } = require('./ciyaml');
const T = require('./public/tiercore.js');

const STATUS_FN = /\b(success|failure|always|cancelled)\s*\(/i;
const CONTEXT = 'Socin CI';
const REVIEW_CONTEXT = 'Socin Kiểm định';

module.exports = function init({ WS, cfg, json, body }) {
  const API = process.env.SHUB_GH_API || 'https://api.github.com';
  const GIT_HOST = process.env.SHUB_CI_GIT_BASE || 'https://github.com';
  const DIR = path.join(WS, 'ci');
  const F = { settings: path.join(DIR, 'settings.json'), secrets: path.join(DIR, 'secrets.json'), state: path.join(DIR, 'state.json') };
  const REPOS = path.join(DIR, 'repos'); const RUNS = path.join(DIR, 'runs');
  for (const d of [DIR, REPOS, RUNS]) fs.mkdirSync(d, { recursive: true });
  const rj = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } };
  const wj = (f, v, mode) => { fs.writeFileSync(f + '.tmp', JSON.stringify(v, null, 1), mode ? { mode } : undefined); fs.renameSync(f + '.tmp', f); if (mode) try { fs.chmodSync(f, mode); } catch {} };
  const bad = (m, status = 400) => { const e = new Error(m); e.status = status; throw e; };
  const FULL = /^[\w-]{1,39}\/[\w.-]{1,100}$/;
  const PLATFORM = process.env.SHUB_CI_PLATFORM || process.platform;
  const RUNNER_OS = PLATFORM === 'darwin' ? 'macOS' : PLATFORM === 'win32' ? 'Windows' : 'Linux';

  // ---------- Cài đặt, khoá, trạng thái ----------
  const DEF = { enabled: false, intervalSec: 60, concurrency: 1, allBranches: false, buildPRs: true, forkPRs: false, timeoutMinutes: 30, context: CONTEXT, review: true, reviewAi: true, reviewSecurity: false, reviewComment: false, reviewContext: REVIEW_CONTEXT, repos: {} };
  const settings = () => { const s = { ...DEF, ...rj(F.settings, {}) }; s.repos = s.repos && typeof s.repos === 'object' ? s.repos : {}; return s; };
  const saveSettings = (s) => wj(F.settings, s);
  // secrets.json (mode 600): { accounts: [{id, token}], repos: { "owner/repo": { KEY: value } } }. API không bao giờ trả giá trị.
  const secrets = () => { const s = rj(F.secrets, {}); return { accounts: Array.isArray(s.accounts) ? s.accounts : [], repos: s.repos && typeof s.repos === 'object' ? s.repos : {} }; };
  const saveSecrets = (s) => wj(F.secrets, s, 0o600);
  const state = rj(F.state, {}); state.seen = state.seen || {}; state.known = state.known || {}; state.pushed = state.pushed || {};
  const saveState = () => wj(F.state, state);

  let ghCliCache = { at: 0, v: '' };
  const defaultToken = () => {
    if (process.env.GITHUB_TOKEN !== undefined && process.env.GITHUB_TOKEN !== '') return process.env.GITHUB_TOKEN;
    if (cfg.githubToken) return cfg.githubToken;
    if (process.env.SHUB_CI_NO_GH_CLI) return '';
    if (Date.now() - ghCliCache.at < 300000) return ghCliCache.v;
    const r = spawnSync('gh auth token', { shell: true, encoding: 'utf8', timeout: 5000 });
    ghCliCache = { at: Date.now(), v: r.status === 0 ? r.stdout.trim() : '' }; return ghCliCache.v;
  };
  // Tài khoản: "main" = token chung của Socin Studio (S GitHub / gh auth), cộng các token thêm ở màn Socin CI
  const accounts = () => {
    const out = []; const t = defaultToken(); if (t) out.push({ id: 'main', token: t, extra: false });
    for (const a of secrets().accounts) if (a && a.id && a.token) out.push({ id: a.id, token: a.token, extra: true });
    return out;
  };
  const tokenOf = (acct) => { const a = accounts().find((x) => x.id === acct) || accounts()[0]; return a ? a.token : ''; };

  // ---------- GitHub API (ETag: trả 304 thì không tính vào giới hạn) ----------
  const etags = new Map(); const rate = { remaining: null, limit: null, reset: null };
  async function gh(method, p, data, acct, { cache = false } = {}) {
    const t = tokenOf(acct); if (!t) bad('Chưa có token GitHub. Vào S GitHub dán token (quyền repo) hoặc chạy gh auth login, hoặc thêm token ở mục Tài khoản.', 401);
    const key = acct + ' ' + p; const hit = cache && method === 'GET' ? etags.get(key) : null;
    const headers = { Authorization: `Bearer ${t}`, Accept: 'application/vnd.github+json', 'User-Agent': 'socin-ci', 'X-GitHub-Api-Version': '2022-11-28' };
    if (hit) headers['If-None-Match'] = hit.etag; if (data) headers['Content-Type'] = 'application/json';
    const r = await fetch(API + p, { method, headers, body: data ? JSON.stringify(data) : undefined, signal: AbortSignal.timeout(30000) });
    if (r.headers.get('x-ratelimit-remaining')) { rate.remaining = Number(r.headers.get('x-ratelimit-remaining')); rate.limit = Number(r.headers.get('x-ratelimit-limit')); rate.reset = Number(r.headers.get('x-ratelimit-reset')) * 1000; }
    if (r.status === 304 && hit) return { data: hit.data, headers: r.headers, cached: true };
    const txt = await r.text(); let j = null; try { j = txt ? JSON.parse(txt) : null; } catch {}
    if (!r.ok) {
      const msg = (j && j.message) || r.statusText;
      const hint = r.status === 401 ? ' (token sai hoặc hết hạn)' : r.status === 403 || r.status === 404 ? ' (token thiếu quyền: cần "repo", hoặc token chi tiết có Contents: Read, Commit statuses: Read and write, Pull requests: Read)' : '';
      bad(`GitHub ${r.status}: ${msg}${hint}`, r.status);
    }
    if (cache && method === 'GET' && r.headers.get('etag')) etags.set(key, { etag: r.headers.get('etag'), data: j });
    return { data: j, headers: r.headers, cached: false };
  }

  // ---------- Danh sách repo của mọi tài khoản ----------
  const logins = new Map(); // acct -> login
  let repoCache = { at: 0, list: [] };
  async function listRepos(force) {
    if (!force && repoCache.list.length && Date.now() - repoCache.at < 30000) return repoCache.list;
    const out = []; const seen = new Set(); const errs = [];
    for (const a of accounts()) {
      try {
        if (!logins.has(a.id)) logins.set(a.id, (await gh('GET', '/user', null, a.id, { cache: true })).data.login);
        for (let pg = 1; pg <= 5; pg++) {
          const { data } = await gh('GET', `/user/repos?per_page=100&page=${pg}&sort=pushed&affiliation=owner,organization_member`, null, a.id, { cache: true });
          for (const x of data) {
            if (seen.has(x.full_name)) continue; seen.add(x.full_name);
            out.push({ full: x.full_name, acct: a.id, login: logins.get(a.id), private: !!x.private, fork: !!x.fork, archived: !!x.archived, branch: x.default_branch || 'main', pushed: x.pushed_at, url: x.html_url });
          }
          if (data.length < 100) break;
        }
      } catch (e) { errs.push(`${a.id}: ${e.message}`); }
    }
    repoCache = { at: Date.now(), list: out, errs }; return out;
  }
  const repoOn = (r, s = settings()) => { const o = s.repos[r.full]; if (o && typeof o.enabled === 'boolean') return o.enabled; return !r.archived && !r.fork; };

  // ---------- Hàng đợi và lượt chạy ----------
  const runs = new Map(); // id -> run (bộ nhớ, 300 gần nhất)
  const queue = []; const active = new Map(); // id -> { run, child }
  for (const d of fs.readdirSync(RUNS).sort().slice(-300)) {
    const r = rj(path.join(RUNS, d, 'run.json'), null);
    if (r && r.id) { if (r.state === 'running' || r.state === 'queued') { r.state = 'cancelled'; r.description = 'Socin Studio đã tắt giữa chừng'; } runs.set(r.id, r); }
  }
  const saveRun = (r) => { fs.mkdirSync(path.join(RUNS, r.id), { recursive: true }); wj(path.join(RUNS, r.id, 'run.json'), r); };
  const trimRuns = () => {
    const ids = [...runs.keys()].sort(); while (ids.length > 300) { const id = ids.shift(); if (active.has(id)) continue; runs.delete(id); try { fs.rmSync(path.join(RUNS, id), { recursive: true, force: true }); } catch {} }
  };
  const brief = (r) => ({ id: r.id, full: r.full, kind: r.kind, ref: r.ref, pr: r.pr, title: r.title, sha: r.sha, state: r.state, description: r.description, source: r.source, trigger: r.trigger, created: r.created, started: r.started, finished: r.finished, statusError: r.statusError || '', review: r.review ? { state: r.review.state, line: r.review.line, ai: r.review.ai } : null });

  function enqueue(t, trigger) {
    // t: { full, acct, kind: 'branch'|'pr', ref, pr, title, base, sha, before, fork }
    const key = t.kind === 'pr' ? 'pr/' + t.pr : 'branch/' + t.ref;
    if (trigger === 'poll') {
      // cùng commit đã/đang chạy (nhánh và PR trùng commit) thì thôi. Lượt bị bỏ qua (workflow không chạy cho nhánh đó) hay lỗi kéo mã thì không tính:
      // vd commit đẩy lên nhánh phụ trước (bỏ qua), rồi gộp fast-forward vào main cùng commit → main vẫn phải chạy.
      const dup = [...runs.values()].some((r) => r.full === t.full && r.sha === t.sha && !['cancelled', 'skipped', 'error'].includes(r.state));
      if (dup) return null;
    }
    // commit mới thay commit cũ cùng nhánh/PR: bỏ lượt đang chờ, dừng lượt đang chạy
    for (let i = queue.length - 1; i >= 0; i--) { const q = runs.get(queue[i]); if (q && q.full === t.full && q.key === key) { q.state = 'cancelled'; q.description = 'Có commit mới hơn'; saveRun(q); queue.splice(i, 1); } }
    for (const [id, a] of active) if (a.run.full === t.full && a.run.key === key && a.run.sha !== t.sha) cancel(id, 'Có commit mới hơn');
    const ts = new Date().toISOString().replace(/[-:.TZ]/g, '').slice(0, 17);
    const id = `${ts}_${t.full.replace('/', '__')}_${t.sha.slice(0, 7)}`;
    const run = { id, key, ...t, trigger, state: 'queued', created: Date.now(), jobs: [], description: 'Đang chờ' };
    runs.set(id, run); queue.push(id); saveRun(run); trimRuns(); setImmediate(pump);
    return run;
  }
  function cancel(id, why) {
    const r = runs.get(id); if (!r) return false;
    const qi = queue.indexOf(id); if (qi >= 0) { queue.splice(qi, 1); r.state = 'cancelled'; r.description = why || 'Đã dừng'; saveRun(r); return true; }
    const a = active.get(id); if (!a) return false;
    a.cancelled = why || 'Đã dừng'; if (a.child) try { process.kill(-a.child.pid, 'SIGKILL'); } catch {}
    return true;
  }
  function pump() {
    const s = settings(); const max = Math.max(1, Math.min(4, Number(s.concurrency) || 1));
    while (active.size < max && queue.length) {
      // hai lượt cùng repo không chạy song song (dùng chung một bản clone)
      const busy = new Set([...active.values()].map((a) => a.run.full));
      const qi = queue.findIndex((x) => { const q = runs.get(x); return !q || q.state !== 'queued' || !busy.has(q.full); });
      if (qi < 0) break;
      const id = queue.splice(qi, 1)[0]; const r = runs.get(id); if (!r || r.state !== 'queued') continue;
      const slot = { run: r, child: null, cancelled: '' }; active.set(id, slot);
      execute(r, slot).catch((e) => { r.state = 'error'; r.description = String(e.message || e).slice(0, 300); })
        .then(() => (r.kind === 'pr' && !slot.cancelled && ['success', 'failure'].includes(r.state) ? review(r, slot).catch((e) => { r.review = { state: 'error', line: String(e.message || e).slice(0, 139), findings: [] }; }) : null)).finally(() => { unlockRepo(r.full); r.finished = Date.now(); saveRun(r); active.delete(id); setImmediate(pump); });
    }
  }

  // ---------- Báo trạng thái lên GitHub ----------
  async function postStatus(r, st, desc) {
    const s = settings();
    try {
      await gh('POST', `/repos/${r.full}/statuses/${r.sha}`, { state: st, context: String(s.context || CONTEXT).slice(0, 100), description: String(desc).slice(0, 139), ...(s.targetUrl ? { target_url: String(s.targetUrl).replace('{id}', r.id) } : {}) }, r.acct);
      r.statusError = '';
    } catch (e) { r.statusError = 'Không báo được trạng thái lên GitHub: ' + e.message; }
  }

  // ---------- Lấy mã: một bản clone mỗi repo, kéo đúng commit ----------
  const gitEnv = (acct) => {
    const t = tokenOf(acct); const env = { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_ASKPASS: 'echo' };
    if (t && /^https:/.test(GIT_HOST)) { env.GIT_CONFIG_COUNT = '1'; env.GIT_CONFIG_KEY_0 = `http.${GIT_HOST}/.extraheader`; env.GIT_CONFIG_VALUE_0 = 'AUTHORIZATION: basic ' + Buffer.from('x-access-token:' + t).toString('base64'); }
    return env;
  };
  function git(args, cwd, acct, log) {
    return new Promise((resolve) => {
      const p = spawn('git', args, { cwd, env: gitEnv(acct) }); let out = '';
      const feed = (d) => { out += d; log(d.toString()); };
      p.stdout.on('data', feed); p.stderr.on('data', feed);
      const t = setTimeout(() => { try { p.kill('SIGKILL'); } catch {} }, 10 * 60000);
      p.on('close', (code) => { clearTimeout(t); resolve({ code, out }); }); p.on('error', (e) => { clearTimeout(t); resolve({ code: 1, out: String(e) }); });
    });
  }
  // Khoá theo repo giữa các tiến trình: hai Socin Studio dùng chung thư mục làm việc không được cùng kéo một repo.
  const repoLocks = new Set();
  const pidAlive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };
  function lockRepo(full) {
    fs.mkdirSync(REPOS, { recursive: true });
    const f = path.join(REPOS, full.replace('/', '__') + '.socinci-lock');
    for (let i = 0; i < 2; i++) {
      try { fs.writeFileSync(f, String(process.pid), { flag: 'wx' }); repoLocks.add(full); return; } catch (e) { if (e.code !== 'EEXIST') throw e; }
      const pid = Number(String(fs.readFileSync(f, 'utf8')).trim());
      if (pid && pid !== process.pid && pidAlive(pid)) bad(`Một Socin Studio khác (tiến trình ${pid}) đang chạy repo này trong cùng thư mục làm việc. Chỉ nên mở một Socin Studio bật Socin CI.`);
      try { fs.rmSync(f, { force: true }); } catch {}
    }
    bad('Không tạo được khoá cho repo ' + full);
  }
  function unlockRepo(full) {
    if (!repoLocks.delete(full)) return;
    try { fs.rmSync(path.join(REPOS, full.replace('/', '__') + '.socinci-lock'), { force: true }); } catch {}
  }
  // Khoá git (*.lock) còn sót khi git bị ngắt giữa chừng (tắt máy, tắt Studio, quá giờ). Đang giữ khoá repo thì chắc chắn không còn git nào của Socin CI chạy ở đây.
  function clearGitLocks(dir, log) {
    const g = path.join(dir, '.git'); const found = [];
    const walk = (d, depth) => {
      let ents = []; try { ents = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
      for (const e of ents) {
        const f = path.join(d, e.name);
        if (e.isDirectory()) { if (depth < 6 && e.name !== 'objects') walk(f, depth + 1); }
        else if (e.name.endsWith('.lock')) found.push(f);
      }
    };
    walk(g, 0);
    for (const f of found) { try { fs.rmSync(f, { force: true }); log(`[Socin CI] Xoá khoá git còn sót: ${path.relative(dir, f)}\n`); } catch {} }
  }
  function fetchError(out) {
    const o = String(out || '');
    if (/\.lock'?: File exists|Another git process/i.test(o)) return 'Không kéo được mã: khoá git đang bị giữ (có tiến trình git khác trong repo này).';
    if (/Could not resolve host|Failed to connect|timed out|Connection (reset|refused)|Network is unreachable|SSL|TLS/i.test(o)) return 'Không kéo được mã: lỗi mạng tới GitHub. Kiểm tra Internet rồi chạy lại.';
    if (/Authentication failed|could not read Username|terminal prompts disabled|returned error: 40[134]|Repository not found|not found/i.test(o)) return 'Không kéo được mã: token không đọc được repo này (hết hạn hoặc thiếu quyền Contents: Read).';
    if (/No space left/i.test(o)) return 'Không kéo được mã: ổ đĩa đầy.';
    const line = o.split('\n').map((x) => x.trim()).find((x) => /^(fatal|error):/i.test(x));
    return 'Không kéo được mã (git fetch lỗi)' + (line ? ': ' + line.slice(0, 200) : '.');
  }
  async function checkout(r, log) {
    const dir = path.join(REPOS, r.full.replace('/', '__'));
    lockRepo(r.full);
    if (fs.existsSync(path.join(dir, '.git'))) clearGitLocks(dir, log);
    if (!fs.existsSync(path.join(dir, '.git'))) {
      fs.mkdirSync(dir, { recursive: true });
      await git(['init', '-q'], dir, r.acct, log);
      await git(['remote', 'add', 'origin', `${GIT_HOST}/${r.full}.git`], dir, r.acct, log);
    } else await git(['remote', 'set-url', 'origin', `${GIT_HOST}/${r.full}.git`], dir, r.acct, log);
    let f = await git(['fetch', '-q', '--depth', '50', '--no-tags', 'origin', r.sha], dir, r.acct, log);
    if (f.code !== 0) f = await git(['fetch', '-q', '--depth', '50', '--no-tags', 'origin', r.kind === 'pr' ? `refs/pull/${r.pr}/head` : `refs/heads/${r.ref}`], dir, r.acct, log);
    if (f.code !== 0) bad(fetchError(f.out));
    const c = await git(['-c', 'advice.detachedHead=false', 'checkout', '-q', '-f', '--detach', r.sha], dir, r.acct, log);
    if (c.code !== 0) bad('Không checkout được commit ' + r.sha.slice(0, 7));
    await git(['clean', '-ffdxq', '-e', 'node_modules', '-e', '.venv'], dir, r.acct, log);
    return dir;
  }

  // ---------- Lên kế hoạch: chạy gì ----------
  const linesToSteps = (txt) => String(txt).split('\n').map((x) => x.trim()).filter((x) => x && !x.startsWith('#')).map((run) => ({ name: run.slice(0, 80), run }));
  function fileSteps(arr) {
    return (Array.isArray(arr) ? arr : []).map((x) => (typeof x === 'string' ? { name: x.split('\n')[0].slice(0, 80), run: x } : x && typeof x === 'object' ? { ...x, name: x.name || String(x.run || x.uses || '').split('\n')[0].slice(0, 80) } : null)).filter(Boolean);
  }
  function normOn(on) {
    if (typeof on === 'string') return { [on]: null };
    if (Array.isArray(on)) return Object.fromEntries(on.map((x) => [String(x), null]));
    return on && typeof on === 'object' ? on : {};
  }
  async function triggered(on, r, changed) {
    const o = normOn(on);
    const ev = r.kind === 'pr' ? (('pull_request' in o) ? 'pull_request' : ('pull_request_target' in o) ? 'pull_request_target' : '') : ('push' in o ? 'push' : '');
    if (!ev) return { ok: false, why: r.kind === 'pr' ? 'không chạy khi có PR' : 'không chạy khi push' };
    const c = o[ev] || {};
    if (ev === 'push' && (c.tags || c['tags-ignore']) && !c.branches && !c['branches-ignore']) return { ok: false, why: 'chỉ chạy khi đẩy tag' };
    const br = r.kind === 'pr' ? r.base : r.ref;
    if (c.branches && !globMatch(c.branches, br)) return { ok: false, why: `nhánh ${br} không nằm trong branches` };
    if (c['branches-ignore'] && globMatch(c['branches-ignore'], br)) return { ok: false, why: `nhánh ${br} bị loại (branches-ignore)` };
    if (c.paths || c['paths-ignore']) {
      const files = await changed();
      if (files && files.length) {
        if (c.paths && !files.some((f) => globMatch(c.paths, f))) return { ok: false, why: 'không đụng tới thư mục trong paths' };
        if (c['paths-ignore'] && files.every((f) => globMatch(c['paths-ignore'], f))) return { ok: false, why: 'chỉ đổi file trong paths-ignore' };
      }
    }
    return { ok: true };
  }
  function matrixCombos(strategy) {
    const m = strategy && strategy.matrix; if (!m || typeof m !== 'object' || typeof m === 'string') return [null];
    const keys = Object.keys(m).filter((k) => k !== 'include' && k !== 'exclude' && Array.isArray(m[k]));
    let combos = [{}];
    for (const k of keys) { const next = []; for (const c of combos) for (const v of m[k]) next.push({ ...c, [k]: v }); combos = next; }
    if (!keys.length) combos = [];
    const exc = Array.isArray(m.exclude) ? m.exclude : [];
    combos = combos.filter((c) => !exc.some((e) => e && Object.entries(e).every(([k, v]) => JSON.stringify(c[k]) === JSON.stringify(v))));
    for (const inc of Array.isArray(m.include) ? m.include : []) {
      if (!inc || typeof inc !== 'object') continue;
      const hit = combos.filter((c) => Object.keys(inc).every((k) => !(k in c) || keys.indexOf(k) < 0 || JSON.stringify(c[k]) === JSON.stringify(inc[k])) && keys.some((k) => k in inc));
      if (hit.length) hit.forEach((c) => Object.assign(c, inc)); else combos.push({ ...inc });
    }
    return combos.length ? combos.slice(0, 12) : [null];
  }
  async function planWorkflows(dir, r, changed, rs) {
    const wd = path.join(dir, '.github', 'workflows'); if (!fs.existsSync(wd)) return null;
    const files = fs.readdirSync(wd).filter((f) => /\.ya?ml$/.test(f)).sort();
    if (!files.length) return null;
    const jobs = []; const notes = [];
    const only = String(rs.onlyJobs || '').split(',').map((x) => x.trim().toLowerCase()).filter(Boolean);
    for (const f of files) {
      let wf; try { wf = parseYaml(fs.readFileSync(path.join(wd, f), 'utf8')); } catch (e) { notes.push(`${f}: không đọc được (${e.message})`); continue; }
      if (!wf || typeof wf !== 'object' || !wf.jobs) continue;
      const tg = await triggered(wf.on, r, changed);
      if (!tg.ok) { notes.push(`${f}: bỏ qua, ${tg.why}`); continue; }
      for (const [jid, j] of Object.entries(wf.jobs)) {
        if (!j || typeof j !== 'object') continue;
        if (only.length && !only.includes(jid.toLowerCase()) && !only.includes(String(j.name || '').toLowerCase())) { notes.push(`${f} › ${jid}: bỏ qua (không nằm trong "Chỉ chạy job")`); continue; }
        if (j.uses) { notes.push(`${f} › ${jid}: bỏ qua (gọi workflow khác: ${j.uses})`); continue; }
        for (const combo of matrixCombos(j.strategy)) {
          const label = (j.name ? String(j.name) : jid) + (combo ? ` (${Object.values(combo).filter((v) => typeof v !== 'object').join(', ')})` : '');
          jobs.push({ uid: `${f}#${jid}${combo ? '#' + JSON.stringify(combo) : ''}`, wfFile: f, id: jid, name: label, wf, job: j, matrix: combo, needs: [].concat(j.needs || []).map(String) });
        }
      }
    }
    if (!jobs.length) return { source: 'workflow trong .github/workflows', jobs: [], notes };
    return { source: 'workflow trong .github/workflows', jobs, notes };
  }
  function planAuto(dir) {
    const f = (n) => fs.existsSync(path.join(dir, n)); const steps = [];
    if (f('package.json')) {
      let pkg = {}; try { pkg = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')); } catch {}
      const sc = pkg.scripts || {}; const pm = f('pnpm-lock.yaml') ? 'pnpm' : f('yarn.lock') ? 'yarn' : f('bun.lockb') ? 'bun' : 'npm';
      const want = ['typecheck', 'lint', 'build', 'test'].filter((s) => sc[s] && !(s === 'test' && /no test specified/.test(sc[s])));
      if (want.length) {
        steps.push({ name: 'Cài thư viện', run: pm === 'npm' ? (f('package-lock.json') ? 'npm ci --no-audit --no-fund' : 'npm install --no-audit --no-fund') : `${pm} install` });
        for (const s of want) steps.push({ name: `${pm} run ${s}`, run: `${pm} run ${s}` });
      }
    }
    if (f('requirements.txt') || f('pyproject.toml')) {
      const hasTests = fs.existsSync(path.join(dir, 'tests')) || fs.existsSync(path.join(dir, 'test'));
      if (hasTests) steps.push({ name: 'pytest', run: `python3 -m venv .venv && . .venv/bin/activate && ${f('requirements.txt') ? 'pip install -q -r requirements.txt && ' : ''}pip install -q pytest && pytest -q` });
    }
    if (f('go.mod')) steps.push({ name: 'go vet + go test', run: 'go vet ./... && go test ./...' });
    return steps.length ? { source: 'tự nhận (không có workflow)', jobs: [{ uid: 'auto', id: 'auto', name: 'Socin CI', job: { steps }, needs: [] }], notes: [] } : null;
  }
  async function makePlan(dir, r, changed) {
    const rs = settings().repos[r.full] || {};
    if (rs.commands && String(rs.commands).trim()) return { source: 'lệnh riêng trong Socin Studio', jobs: [{ uid: 'custom', id: 'custom', name: 'Socin CI', job: { steps: linesToSteps(rs.commands) }, needs: [] }], notes: [] };
    for (const n of ['.socin-ci.yml', '.socin-ci.yaml', '.socin-ci.json']) {
      const p = path.join(dir, n); if (!fs.existsSync(p)) continue;
      let c; try { const txt = fs.readFileSync(p, 'utf8'); c = n.endsWith('.json') ? JSON.parse(txt) : parseYaml(txt); } catch (e) { bad(`${n} sai cú pháp: ${e.message}`); }
      if (c && c.on) { const tg = await triggered(c.on, r, changed); if (!tg.ok) return { source: n, jobs: [], notes: [`${n}: bỏ qua, ${tg.why}`] }; }
      if (c && c.jobs && typeof c.jobs === 'object') {
        return { source: n, jobs: Object.entries(c.jobs).map(([id, j]) => ({ uid: id, id, name: (j && j.name) || id, job: { ...j, steps: fileSteps(j && j.steps), env: { ...(c.env || {}), ...((j && j.env) || {}) } }, needs: [].concat((j && j.needs) || []).map(String) })), notes: [] };
      }
      return { source: n, jobs: [{ uid: 'file', id: 'socin-ci', name: 'Socin CI', job: { steps: fileSteps(c && (c.steps || c)), env: (c && c.env) || {}, 'timeout-minutes': c && c['timeout-minutes'] }, needs: [] }], notes: [] };
    }
    return (await planWorkflows(dir, r, changed, rs)) || planAuto(dir) || { source: 'không có', jobs: [], notes: ['Không thấy workflow, .socin-ci.yml hay script test nào'] };
  }

  // ---------- Chạy ----------
  const SKIP_ACTIONS = /^(actions\/(cache|upload-artifact|download-artifact|github-script|labeler|stale|configure-pages|upload-pages-artifact|deploy-pages)|docker\/|softprops\/|peaceiris\/|codecov\/|github\/codeql-action)/i;
  const SETUP_ACTIONS = /^(actions\/setup-(node|python|go|java|dotnet)|pnpm\/action-setup|oven-sh\/setup-bun|subosito\/flutter-action|dtolnay\/rust-toolchain|actions-rs\/toolchain|ruby\/setup-ruby|denoland\/setup-deno|astral-sh\/setup-uv)/i;
  // bước phát hành/triển khai: mặc định không chạy (CI chỉ kiểm tra), bật riêng từng repo bằng "Cho chạy bước phát hành"
  const PUBLISH_NAME = /(release|publish|deploy|phát hành|triển khai|đăng lên|upload|tải lên|push image|đẩy lên)/i;
  const PUBLISH_RUN = /(\bgh\s+release\b|\bnpm\s+publish\b|\byarn\s+(npm\s+)?publish\b|\bpnpm\s+publish\b|\bdocker\s+push\b|\bgit\s+push\b|\btwine\s+upload\b|\bcargo\s+publish\b|\bfastlane\b|\baltool\b|\bnotarytool\s+submit\b|\bvercel\b.*--prod|\bnetlify\s+deploy\b|\bwrangler\s+(deploy|publish)\b|\bfirebase\s+deploy\b|\bflyctl\s+deploy\b|\bgsutil\s+(cp|rsync)\b|\baws\s+s3\s+(cp|sync)\b|\brsync\b.*@|\bscp\b|\bssh\s+\S+@|uploads\.github\.com|\/releases\b)/i;
  const LINUX_ONLY = /(^|[;&|\s(])(sudo\s+)?(apt-get|apt|yum|dnf|apk)\s+(update|install|upgrade|add)\b/;
  function parseKV(file) {
    // định dạng GITHUB_ENV / GITHUB_OUTPUT: KEY=value hoặc KEY<<EOF ... EOF
    const out = {}; let txt = ''; try { txt = fs.readFileSync(file, 'utf8'); } catch { return out; }
    const L = txt.split('\n');
    for (let i = 0; i < L.length; i++) {
      const m = L[i].match(/^([^=<\s]+)<<(.+)$/);
      if (m) { const val = []; i++; while (i < L.length && L[i] !== m[2]) val.push(L[i++]); out[m[1]] = val.join('\n'); continue; }
      const k = L[i].indexOf('='); if (k > 0) out[L[i].slice(0, k)] = L[i].slice(k + 1);
    }
    return out;
  }
  const evalStr = (v, ctx) => (v === null || v === undefined ? '' : typeof v === 'string' ? interp(v, ctx) : typeof v === 'object' ? JSON.stringify(v) : String(v));
  const evalEnv = (obj, ctx) => { const o = {}; if (obj && typeof obj === 'object') for (const [k, v] of Object.entries(obj)) o[k] = evalStr(v, { ...ctx, env: { ...ctx.env, ...o } }); return o; };
  function cond(c, ctx, implicitOk) {
    if (c === undefined || c === null || c === '') return implicitOk;
    if (typeof c === 'boolean') return c && implicitOk;
    let e = String(c).trim(); const m = e.match(/^\$\{\{([\s\S]*)\}\}$/); if (m) e = m[1];
    const v = truthy(evaluate(e, ctx));
    return STATUS_FN.test(e) ? v : v && implicitOk;
  }

  // ---------- Công cụ thay cho actions/setup-* (máy GitHub có sẵn, máy mình phải tự lo) ----------
  // ~/.cargo/bin: rustup cài cargo ở đây, nhưng Socin Studio mở từ Dock không đọc .zshrc nên PATH thường thiếu
  const COMMON_BIN = [...(PLATFORM === 'darwin' ? ['/opt/homebrew/bin', '/usr/local/bin'] : PLATFORM === 'linux' ? ['/usr/local/bin'] : []), path.join(os.homedir(), '.cargo', 'bin')];
  const pathWith = (extra) => [...extra, process.env.PATH || '', ...COMMON_BIN].filter(Boolean).join(path.delimiter);
  const whichIn = (bin, extra) => { const r = spawnSync('sh', ['-c', `command -v ${bin}`], { encoding: 'utf8', env: { ...process.env, PATH: pathWith(extra) } }); return r.status === 0 ? r.stdout.trim().split('\n')[0] : ''; };
  const verOf = (bin, extra) => { const r = spawnSync(bin, ['--version'], { encoding: 'utf8', env: { ...process.env, PATH: pathWith(extra) }, timeout: 20000 }); return r.status === 0 ? (String(r.stdout || r.stderr).match(/\d+\.\d+(\.\d+)?/) || [''])[0] : ''; };
  // pnpm: dùng bản workflow/packageManager yêu cầu. Thiếu hoặc khác bản thì tạo lệnh "pnpm" gọi đúng bản qua npx (npm có sẵn cùng Node).
  function ensurePnpm(dir, want, toolDir, extra, log) {
    let ver = String(want || '').trim();
    if (!ver) { try { const pm = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')).packageManager || ''; const m = String(pm).match(/^pnpm@(\d[^+\s]*)/); if (m) ver = m[1]; } catch {} }
    const usesPnpm = ver || fs.existsSync(path.join(dir, 'pnpm-lock.yaml'));
    if (!usesPnpm) return '';
    const have = whichIn('pnpm', extra) ? verOf('pnpm', extra) : '';
    const major = (v) => String(v).replace(/^[^\d]*/, '').split('.')[0];
    if (have && (!ver || major(have) === major(ver))) return `pnpm ${have} có sẵn trên máy`;
    if (!whichIn('npx', extra)) throw new Error('Máy chưa có Node/npm nên không dựng được pnpm');
    fs.mkdirSync(toolDir, { recursive: true });
    const spec = 'pnpm@' + (ver || '10');
    fs.writeFileSync(path.join(toolDir, 'pnpm'), `#!/bin/sh\nexec npx --yes ${spec} "$@"\n`, { mode: 0o755 });
    fs.writeFileSync(path.join(toolDir, 'pnpx'), `#!/bin/sh\nexec npx --yes ${spec} dlx "$@"\n`, { mode: 0o755 });
    if (!extra.includes(toolDir)) extra.unshift(toolDir);
    log(`[Socin CI] pnpm ${have ? have + ' khác bản' : 'chưa cài'} → dùng ${spec} qua npx\n`);
    return `dùng ${spec} (qua npx)${have ? `, máy có ${have}` : ''}`;
  }
  // Rust (dtolnay/rust-toolchain, actions-rs/toolchain): có rustup thì cài đúng toolchain + component + target; không có Rust thì báo lỗi rõ, không coi là xong.
  const listOf = (v) => String(v || '').split(/[\s,]+/).map((x) => x.trim()).filter((x) => /^[\w.+-]+$/.test(x));
  function ensureRust(u, w, extra, dynEnv, log) {
    const ref = (String(u).split('@')[1] || '').trim();
    let tc = String(w.toolchain || '').trim() || (/^(stable|beta|nightly|\d+\.\d+(\.\d+)?|nightly-\d{4}-\d{2}-\d{2})$/.test(ref) ? ref : 'stable');
    if (!/^[\w.+-]+$/.test(tc)) tc = 'stable';
    const comps = listOf(w.components); const targets = listOf(w.targets || w.target);
    const rustup = whichIn('rustup', extra);
    if (rustup) {
      const args = ['toolchain', 'install', tc, '--profile', 'minimal', '--no-self-update', ...comps.flatMap((c) => ['--component', c]), ...targets.flatMap((t) => ['--target', t])];
      log(`[Socin CI] rustup ${args.join(' ')}\n`);
      const r = spawnSync(rustup, args, { encoding: 'utf8', env: { ...process.env, PATH: pathWith(extra) }, timeout: 15 * 60000 });
      log(String(r.stdout || '') + String(r.stderr || ''));
      if (r.status !== 0) throw new Error(`rustup không cài được toolchain ${tc}`);
      dynEnv.RUSTUP_TOOLCHAIN = tc;
      return `Rust ${tc} qua rustup${comps.length ? ', ' + comps.join(', ') : ''}${targets.length ? ', target ' + targets.join(', ') : ''}`;
    }
    if (whichIn('cargo', extra)) {
      const miss = comps.filter((c) => (c === 'rustfmt' || c === 'clippy') && spawnSync('cargo', [c === 'rustfmt' ? 'fmt' : 'clippy', '--version'], { env: { ...process.env, PATH: pathWith(extra) } }).status !== 0);
      if (miss.length) throw new Error(`Máy có cargo nhưng thiếu ${miss.join(', ')} (không có rustup để cài thêm). Cài Rust bằng rustup: curl https://sh.rustup.rs -sSf | sh -s -- -y`);
      return `Rust có sẵn trên máy (${verOf('cargo', extra) || 'cargo'}), không có rustup nên không đổi toolchain`;
    }
    throw new Error('Máy chưa cài Rust (không có cargo, rustup). Cài một lần trong Terminal: curl https://sh.rustup.rs -sSf | sh -s -- -y rồi chạy lại.');
  }
  // setup-* khác: máy GitHub tự cài, máy mình phải có sẵn. Không có thì báo rõ thay vì để bước sau lỗi "command not found".
  const SETUP_BIN = [[/setup-go/i, 'go', 'Go'], [/setup-java/i, 'java', 'Java'], [/setup-dotnet/i, 'dotnet', '.NET'], [/setup-bun/i, 'bun', 'Bun'], [/flutter-action/i, 'flutter', 'Flutter'], [/setup-ruby/i, 'ruby', 'Ruby'], [/setup-deno/i, 'deno', 'Deno'], [/setup-uv/i, 'uv', 'uv']];
  // Python: tạo môi trường ảo riêng cho repo (như setup-python), để "python", "pip install" chạy được cả khi Python của Homebrew chặn cài gói (PEP 668)
  function ensurePython(full, dir, want, extra, dynEnv, log) {
    let w = String(want || '').trim();
    if (!w) { try { w = fs.readFileSync(path.join(dir, '.python-version'), 'utf8').trim().split('\n')[0]; } catch {} }
    const mm = (w.match(/(\d+)\.(\d+)/) || [])[0] || '';
    const cands = [];
    if (mm) cands.push('python' + mm, ...COMMON_BIN.map((b) => path.join(b, 'python' + mm)));
    cands.push('python3', ...COMMON_BIN.map((b) => path.join(b, 'python3')), '/usr/bin/python3');
    let py = ''; for (const c of cands) { const p = c.includes('/') ? (fs.existsSync(c) ? c : '') : whichIn(c, extra); if (p) { py = p; break; } }
    if (!py) throw new Error('Máy chưa có Python 3 (cài: brew install python)');
    const pv = verOf(py, extra);
    const venv = path.join(DIR, 'py', full.replace('/', '__') + '-' + (pv.split('.').slice(0, 2).join('.') || 'py'));
    const vpy = path.join(venv, 'bin', 'python');
    if (!fs.existsSync(vpy) || spawnSync(vpy, ['-V']).status !== 0) {
      try { fs.rmSync(venv, { recursive: true, force: true }); } catch {}
      fs.mkdirSync(path.dirname(venv), { recursive: true });
      const c = spawnSync(py, ['-m', 'venv', venv], { encoding: 'utf8', timeout: 120000 });
      if (c.status !== 0) throw new Error('Không tạo được môi trường Python: ' + String(c.stderr || c.stdout).trim().slice(-300));
      log(`[Socin CI] Tạo môi trường Python riêng cho repo: ${venv}\n`);
    }
    const bin = path.join(venv, 'bin'); if (!extra.includes(bin)) extra.unshift(bin);
    dynEnv.VIRTUAL_ENV = venv; dynEnv.pythonLocation = venv; delete dynEnv.PYTHONHOME;
    return `Python ${pv}${mm && !pv.startsWith(mm) ? ` (workflow muốn ${w}, máy chưa có bản này)` : ''}, môi trường riêng của repo`;
  }

  async function execute(r, slot) {
    const s = settings(); const sec = secrets().repos[r.full] || {};
    const masks = [tokenOf(r.acct), ...Object.values(sec)].filter((x) => x && String(x).length >= 4).map(String);
    const logFile = path.join(RUNS, r.id, 'log.txt'); fs.mkdirSync(path.dirname(logFile), { recursive: true });
    const mask = (t) => { let x = t; for (const m of masks) x = x.split(m).join('***'); return x; };
    const log = (t) => { try { fs.appendFileSync(logFile, mask(String(t))); } catch {} };
    r.state = 'running'; r.started = Date.now(); r.description = 'Đang kéo mã'; saveRun(r);
    log(`[Socin CI] ${r.full} ${r.kind === 'pr' ? `PR #${r.pr}` : `nhánh ${r.ref}`} @ ${r.sha.slice(0, 7)} trên ${os.hostname()} (${RUNNER_OS})\n`);
    const deadline = Date.now() + Math.max(1, Math.min(360, Number(s.timeoutMinutes) || 30)) * 60000;
    let dir;
    try { dir = await checkout(r, log); slot.dir = dir; } catch (e) { r.state = 'error'; r.description = e.message; log('\n[Socin CI] ' + e.message + '\n'); await postStatus(r, 'error', e.message); return; }
    if (slot.cancelled) { r.state = 'cancelled'; r.description = slot.cancelled; return; }
    let changedCache;
    const changed = async () => {
      if (changedCache !== undefined) return changedCache;
      const base = r.kind === 'pr' ? r.base : r.before;
      if (!base) return (changedCache = null);
      try { const { data } = await gh('GET', `/repos/${r.full}/compare/${encodeURIComponent(base)}...${r.sha}`, null, r.acct); changedCache = (data.files || []).map((x) => x.filename); if ((data.files || []).length >= 300) changedCache = null; } catch { changedCache = null; }
      return changedCache;
    };
    let plan;
    try { plan = await makePlan(dir, r, changed); } catch (e) { r.state = 'error'; r.description = e.message; log('\n[Socin CI] ' + e.message + '\n'); await postStatus(r, 'error', e.message); return; }
    r.source = plan.source; plan.notes.forEach((n) => log(`[Socin CI] ${n}\n`));
    if (!plan.jobs.length) { r.state = 'skipped'; r.description = plan.notes[plan.notes.length - 1] || 'Không có gì để chạy'; log('[Socin CI] Không có job nào phải chạy cho sự kiện này.\n'); return; }
    log(`[Socin CI] Lệnh lấy từ: ${plan.source}\n`);
    r.description = 'Đang chạy'; saveRun(r);
    await postStatus(r, 'pending', `Đang chạy trên ${os.hostname()}`.slice(0, 139));

    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'socinci-'));
    const ghCtx = r.kind === 'pr'
      ? { event_name: 'pull_request', ref: `refs/pull/${r.pr}/merge`, ref_name: `${r.pr}/merge`, head_ref: r.ref, base_ref: r.base, event: { number: r.pr, pull_request: { number: r.pr, title: r.title, draft: !!r.draft, head: { ref: r.ref, sha: r.sha }, base: { ref: r.base } } } }
      : { event_name: 'push', ref: `refs/heads/${r.ref}`, ref_name: r.ref, head_ref: '', base_ref: '', event: { before: r.before || '', after: r.sha } };
    const github = { ...ghCtx, sha: r.sha, repository: r.full, repository_owner: r.full.split('/')[0], workspace: dir, server_url: 'https://github.com', api_url: 'https://api.github.com', run_id: r.id, run_number: '1', run_attempt: '1', actor: r.full.split('/')[0], job: '', token: '', action: '' };
    const rs = s.repos[r.full] || {};
    const vars = rs.vars && typeof rs.vars === 'object' ? rs.vars : {};
    const results = {}; // uid hoặc id -> { result, outputs }
    let anyFail = false; let failedAt = '';
    const order = []; const pending = [...plan.jobs];
    // sắp theo needs (job chưa đủ phụ thuộc thì đợi; vòng lặp hỏng thì chạy luôn)
    while (pending.length) {
      const i = pending.findIndex((j) => j.needs.every((n) => order.some((o) => o.id === n) || !plan.jobs.some((p) => p.id === n)));
      order.push(...pending.splice(i >= 0 ? i : 0, 1));
    }
    for (const pj of order) {
      const jr = { name: pj.name, state: 'running', steps: [], note: '' }; r.jobs.push(jr); saveRun(r);
      const j = pj.job; const wf = pj.wf || {};
      const needs = {}; for (const n of pj.needs) needs[n] = results[n] || { result: 'skipped', outputs: {} };
      const needOk = pj.needs.every((n) => needs[n].result === 'success');
      const needStatus = pj.needs.some((n) => needs[n].result === 'failure') ? 'failure' : pj.needs.some((n) => needs[n].result === 'cancelled') ? 'cancelled' : 'success';
      const ctx = { github: { ...github, job: pj.id }, vars, secrets: { ...sec }, matrix: pj.matrix || {}, strategy: {}, needs, inputs: {}, runner: { os: RUNNER_OS, arch: os.arch() === 'arm64' ? 'ARM64' : 'X64', temp: tmp, name: os.hostname() }, job: { status: needStatus }, steps: {}, env: {} };
      const finish = (st, note) => { jr.state = st; jr.note = note || jr.note; const prev = results[pj.id]; results[pj.id] = { result: prev && prev.result === 'failure' ? 'failure' : st === 'skipped' ? (prev ? prev.result : 'skipped') : st, outputs: { ...(prev && prev.outputs), ...(jr.outputs || {}) } }; saveRun(r); };
      let ok;
      try { ok = cond(j.if, ctx, needOk); } catch (e) { log(`\n[Socin CI] ${pj.name}: điều kiện if lỗi (${e.message}), bỏ qua job\n`); finish('skipped', 'if lỗi: ' + e.message); continue; }
      if (!ok) { log(`\n[Socin CI] ── ${pj.name}: bỏ qua (điều kiện if không đạt)\n`); finish('skipped', 'điều kiện if không đạt'); continue; }
      let runsOn = ''; try { runsOn = [].concat(j['runs-on'] || '').map((x) => evalStr(x, ctx)).join(' ').toLowerCase(); } catch {}
      if (/windows/.test(runsOn) && RUNNER_OS !== 'Windows') { log(`\n[Socin CI] ── ${pj.name}: bỏ qua (cần máy Windows: ${runsOn})\n`); finish('skipped', 'cần máy Windows'); continue; }
      // runner tự host có nhãn hệ điều hành khác máy này (vd [self-hosted, linux] trên Mac): bỏ qua, đó là việc của máy kia
      if (/self-hosted/.test(runsOn) && ((/\blinux\b/.test(runsOn) && RUNNER_OS !== 'Linux') || (/\bmacos\b/.test(runsOn) && RUNNER_OS !== 'macOS'))) { log(`\n[Socin CI] ── ${pj.name}: bỏ qua (job dành cho runner tự host khác: ${runsOn})\n`); finish('skipped', `dành cho runner tự host ${runsOn}`); continue; }
      if (/macos/.test(runsOn) && RUNNER_OS !== 'macOS') { log(`\n[Socin CI] ── ${pj.name}: bỏ qua (cần máy Mac: ${runsOn})\n`); finish('skipped', 'cần máy Mac'); continue; }
      if (/(ubuntu|linux)/.test(runsOn) && RUNNER_OS !== 'Linux') jr.note = `job viết cho ${runsOn}, chạy trên ${RUNNER_OS}`;
      log(`\n[Socin CI] ══ Job: ${pj.name}${pj.wfFile ? ` (${pj.wfFile})` : ''}${jr.note ? ' · ' + jr.note : ''}\n`);
      if (j.services && typeof j.services === 'object') log(`[Socin CI] Job cần dịch vụ ${Object.keys(j.services).join(', ')} (container). Socin CI không tự dựng container: hãy cài sẵn dịch vụ này trên máy.\n`);
      ctx.env = { ...evalEnv(wf.env, ctx) }; ctx.env = { ...ctx.env, ...evalEnv(j.env, ctx) };
      const defaults = { ...((wf.defaults || {}).run || {}), ...((j.defaults || {}).run || {}) };
      const jobDeadline = Math.min(deadline, j['timeout-minutes'] ? Date.now() + Number(j['timeout-minutes']) * 60000 : deadline);
      const files = { GITHUB_ENV: path.join(tmp, 'env'), GITHUB_PATH: path.join(tmp, 'path'), GITHUB_OUTPUT: path.join(tmp, 'output'), GITHUB_STEP_SUMMARY: path.join(tmp, 'summary') };
      let dynEnv = {}; let extraPath = []; let jobStatus = 'success'; jr.outputs = {};
      const toolDir = path.join(tmp, 'tools-' + r.jobs.length);
      // repo dùng pnpm (pnpm-lock.yaml / packageManager) mà máy thiếu: chuẩn bị sẵn, kể cả khi workflow không có pnpm/action-setup
      try { ensurePnpm(dir, '', toolDir, extraPath, log); } catch (e) { log(`[Socin CI] ${e.message}\n`); }
      const steps = Array.isArray(j.steps) ? j.steps : [];
      for (let si = 0; si < steps.length; si++) {
        const st = steps[si] || {}; ctx.job.status = jobStatus;
        const sname = String(st.name ? evalStr(st.name, ctx) : st.uses ? 'Dùng ' + st.uses : String(st.run || '').split('\n')[0]).slice(0, 100) || `Bước ${si + 1}`;
        const sr = { name: sname, state: 'running', seconds: 0, note: '' }; jr.steps.push(sr); saveRun(r);
        let coe = false; try { const v = st['continue-on-error']; coe = typeof v === 'boolean' ? v : v !== undefined && v !== null && evalStr(v, ctx).trim().toLowerCase() === 'true'; } catch {}
        const stepDone = (state, note) => { sr.state = state; sr.note = note || ''; if (st.id) ctx.steps[st.id] = { outcome: state, conclusion: state === 'failure' && coe ? 'success' : state, outputs: ctx.steps[st.id] ? ctx.steps[st.id].outputs : {} }; saveRun(r); };
        if (slot.cancelled) { stepDone('cancelled'); jobStatus = 'cancelled'; continue; }
        let go; try { go = cond(st.if, { ...ctx, env: { ...ctx.env, ...dynEnv } }, jobStatus === 'success'); } catch (e) { log(`[Socin CI] ${sname}: if lỗi (${e.message}), bỏ qua\n`); stepDone('skipped', 'if lỗi'); continue; }
        if (!go) { stepDone('skipped', 'điều kiện if không đạt'); continue; }
        if (st.uses) {
          const u = String(st.uses);
          if (/^actions\/checkout@/i.test(u)) { log(`[Socin CI] ▸ ${sname}: mã đã sẵn ở ${dir}\n`); stepDone('success', 'đã có mã'); continue; }
          if (SETUP_ACTIONS.test(u)) {
            let note = 'dùng bản có sẵn trên máy';
            const w = st.with || {};
            try {
              if (/pnpm\/action-setup/i.test(u)) note = ensurePnpm(dir, evalStr(w.version, ctx), toolDir, extraPath, log) || note;
              else if (/setup-python/i.test(u)) note = ensurePython(r.full, dir, evalStr(w['python-version'], ctx), extraPath, dynEnv, log);
              else if (/rust-toolchain|actions-rs\/toolchain/i.test(u)) note = ensureRust(u, Object.fromEntries(Object.entries(w).map(([k, v]) => [k, evalStr(v, ctx)])), extraPath, dynEnv, log);
              else { const sb = SETUP_BIN.find(([re]) => re.test(u)); if (sb && !whichIn(sb[1], extraPath)) throw new Error(`Máy chưa cài ${sb[2]} (không có lệnh ${sb[1]}). Cài trên máy rồi chạy lại.`); }
            } catch (e) { log(`[Socin CI] ✗ ${sname}: ${e.message}\n`); stepDone('failure', e.message); jobStatus = 'failure'; failedAt = failedAt || sname; continue; }
            if (/setup-node/i.test(u)) { const want = String((st.with || {})['node-version'] || ''); const have = spawnSync('node', ['-v'], { encoding: 'utf8' }).stdout.trim(); note = `Node trên máy ${have || 'chưa có'}${want ? `, workflow muốn ${want}` : ''}`; if (want && have && !have.replace(/^v/, '').startsWith(String(want).replace(/\.x$/, '').split('.')[0] + '.')) note += ' (khác bản, có thể lệch kết quả)'; }
            log(`[Socin CI] ▸ ${sname}: ${note}\n`); stepDone('success', note); continue;
          }
          const why = SKIP_ACTIONS.test(u) ? 'việc của máy GitHub, bỏ qua trên máy này' : 'Socin CI chỉ chạy lệnh run:, bỏ qua action này';
          log(`[Socin CI] ▸ ${sname}: ${why}\n`); stepDone('skipped', why); continue;
        }
        if (st.run === undefined || st.run === null) { stepDone('skipped', 'bước trống'); continue; }
        let script, shell, cwd, stepEnv;
        try {
          const sctx = { ...ctx, env: { ...ctx.env, ...dynEnv } };
          script = evalStr(st.run, sctx); stepEnv = evalEnv(st.env, sctx);
          // như GitHub: không ghi shell thì chạy "bash -e" (không pipefail); ghi rõ "shell: bash" mới thêm -o pipefail
          shell = String(st.shell || defaults.shell || '');
          const wd = st['working-directory'] || defaults['working-directory'];
          cwd = wd ? path.resolve(dir, evalStr(wd, sctx)) : dir;
        } catch (e) { log(`[Socin CI] ${sname}: biểu thức lỗi (${e.message})\n`); stepDone('failure', 'biểu thức lỗi: ' + e.message); jobStatus = 'failure'; failedAt = failedAt || sname; continue; }
        if (!cwd.startsWith(dir)) { stepDone('failure', 'working-directory ra ngoài repo'); jobStatus = 'failure'; failedAt = failedAt || sname; continue; }
        if (!rs.allowPublish && (PUBLISH_RUN.test(script) || PUBLISH_NAME.test(sname))) { log(`[Socin CI] ▸ ${sname}: bỏ qua (bước phát hành/triển khai, Socin CI chỉ kiểm tra; bật "Cho chạy bước phát hành" ở ⚙ repo nếu muốn)\n`); stepDone('skipped', 'bước phát hành, chưa cho phép'); continue; }
        if (RUNNER_OS !== 'Linux' && LINUX_ONLY.test(script)) { log(`[Socin CI] ▸ ${sname}: bỏ qua (lệnh cài gói của Linux, trên ${RUNNER_OS} hãy cài sẵn bằng tay)\n`); stepDone('skipped', 'lệnh cài gói của Linux'); continue; }
        let argv; const sf = path.join(tmp, `step${r.jobs.length}_${si}`);
        if (!shell) { fs.writeFileSync(sf + '.sh', script); argv = ['bash', '-e', sf + '.sh']; }
        else if (/^bash\b/.test(shell)) { fs.writeFileSync(sf + '.sh', script); argv = shell === 'bash' ? ['bash', '--noprofile', '--norc', '-eo', 'pipefail', sf + '.sh'] : [...shell.replace('{0}', sf + '.sh').split(/\s+/)]; if (!shell.includes('{0}') && shell !== 'bash') argv.push(sf + '.sh'); }
        else if (/^sh\b/.test(shell)) { fs.writeFileSync(sf + '.sh', script); argv = ['sh', '-e', sf + '.sh']; }
        else if (/^python/.test(shell)) { fs.writeFileSync(sf + '.py', script); argv = ['python3', sf + '.py']; }
        else { log(`[Socin CI] ▸ ${sname}: bỏ qua (shell ${shell} chưa hỗ trợ trên máy này)\n`); stepDone('skipped', `shell ${shell}`); continue; }
        for (const k of Object.values(files)) try { fs.writeFileSync(k, ''); } catch {}
        const env = { ...process.env, ...ctx.env, ...dynEnv, ...stepEnv, CI: 'true', GITHUB_SHA: r.sha, GITHUB_REF: github.ref, GITHUB_REF_NAME: github.ref_name, GITHUB_HEAD_REF: github.head_ref, GITHUB_BASE_REF: github.base_ref, GITHUB_REPOSITORY: r.full, GITHUB_REPOSITORY_OWNER: github.repository_owner, GITHUB_EVENT_NAME: github.event_name, GITHUB_WORKSPACE: dir, GITHUB_JOB: pj.id, GITHUB_RUN_ID: r.id, GITHUB_SERVER_URL: 'https://github.com', RUNNER_OS, RUNNER_TEMP: tmp, SOCIN_CI: '1', ...files };
        // không cho lệnh của repo dùng đăng nhập GitHub có sẵn trên máy (gh CLI, git credential) khi chưa cho phép phát hành
        if (!rs.allowPublish) {
          env.GH_CONFIG_DIR = path.join(tmp, 'gh-empty'); fs.mkdirSync(env.GH_CONFIG_DIR, { recursive: true });
          const n = Number(env.GIT_CONFIG_COUNT) || 0; env[`GIT_CONFIG_KEY_${n}`] = 'credential.helper'; env[`GIT_CONFIG_VALUE_${n}`] = ''; env.GIT_CONFIG_COUNT = String(n + 1); env.GIT_TERMINAL_PROMPT = '0';
        }
        // token GitHub của Socin Studio không lọt vào lệnh của repo (workflow cần thì nhập ở secrets)
        if (process.env.GITHUB_TOKEN && env.GITHUB_TOKEN === process.env.GITHUB_TOKEN) delete env.GITHUB_TOKEN;
        if (process.env.GH_TOKEN && env.GH_TOKEN === process.env.GH_TOKEN) delete env.GH_TOKEN;
        env.PATH = [...extraPath, env.PATH || process.env.PATH, ...COMMON_BIN].join(path.delimiter);
        log(`[Socin CI] ▸ ${sname}\n`);
        const t0 = Date.now(); slot.timedOut = false;
        const code = await new Promise((resolve) => {
          const p = spawn(argv[0], argv.slice(1), { cwd, env, detached: true }); slot.child = p;
          p.stdout.on('data', log); p.stderr.on('data', log);
          const left = Math.max(1000, jobDeadline - Date.now());
          const tm = setTimeout(() => { log(`\n[Socin CI] Quá thời gian, dừng lệnh\n`); slot.timedOut = true; try { process.kill(-p.pid, 'SIGKILL'); } catch {} }, left);
          p.on('close', (c) => { clearTimeout(tm); slot.child = null; resolve(c === null ? 1 : c); });
          p.on('error', (e) => { clearTimeout(tm); slot.child = null; log(String(e) + '\n'); resolve(1); });
        });
        sr.seconds = Math.round((Date.now() - t0) / 1000);
        const de = parseKV(files.GITHUB_ENV); dynEnv = { ...dynEnv, ...de };
        try { extraPath = [...fs.readFileSync(files.GITHUB_PATH, 'utf8').split('\n').map((x) => x.trim()).filter(Boolean).reverse(), ...extraPath]; } catch {}
        const outs = parseKV(files.GITHUB_OUTPUT);
        if (slot.cancelled) { stepDone('cancelled'); jobStatus = 'cancelled'; continue; }
        if (code === 0) { stepDone('success'); if (st.id) ctx.steps[st.id].outputs = outs; }
        else if (coe && !slot.timedOut) { log(`[Socin CI] (lỗi mã ${code}, được phép tiếp tục)\n`); stepDone('failure', `mã ${code}, cho phép tiếp tục`); }
        else { log(`[Socin CI] ✗ ${sname} lỗi (mã ${code})${slot.timedOut ? ', quá thời gian' : ''}\n`); stepDone('failure', slot.timedOut ? 'quá thời gian' : `mã ${code}`); jobStatus = 'failure'; failedAt = failedAt || sname; }
        if (Date.now() > jobDeadline) { jobStatus = 'failure'; failedAt = failedAt || sname + ' (quá thời gian)'; }
      }
      if (j.outputs && typeof j.outputs === 'object') try { jr.outputs = evalEnv(j.outputs, ctx); } catch {}
      if (jobStatus === 'failure') anyFail = true;
      finish(jobStatus === 'success' ? 'success' : jobStatus);
      if (slot.cancelled) break;
    }
    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {}
    const ran = r.jobs.filter((x) => x.state !== 'skipped');
    const secs = Math.round((Date.now() - r.started) / 1000); const dur = secs >= 60 ? `${Math.floor(secs / 60)} phút ${secs % 60}s` : `${secs}s`;
    if (slot.cancelled) { r.state = 'cancelled'; r.description = slot.cancelled; log(`\n[Socin CI] Đã dừng: ${slot.cancelled}\n`); await postStatus(r, 'error', `Đã dừng: ${slot.cancelled}`); return; }
    if (!ran.length) { r.state = 'skipped'; r.description = 'Mọi job đều bị bỏ qua trên máy này'; log('\n[Socin CI] Mọi job đều bị bỏ qua.\n'); await postStatus(r, 'success', 'Không có job nào chạy trên máy này (bỏ qua)'); return; }
    if (anyFail) { r.state = 'failure'; r.description = `Lỗi ở bước: ${failedAt}`.slice(0, 300); }
    else { r.state = 'success'; r.description = `${ran.length} job đạt · ${dur}`; }
    log(`\n[Socin CI] Kết quả: ${r.state === 'success' ? 'ĐẠT' : 'LỖI'} · ${dur}\n`);
    await postStatus(r, r.state, r.state === 'success' ? `Đạt ${ran.length} job trong ${dur} (máy ${os.hostname()})` : r.description);
  }

  // ---------- Kiểm định PR (tầng 3: chỉ đọc, chặn trước merge) ----------
  let reviewer = null; // roles.ask của Socin Studio (Claude điều phối…), gắn từ server.js
  let securityReviewer = null; // roles.securityReview: Gemini (mặc định Gemini 4 Carbon) rà bảo mật, chỉ báo cáo
  async function review(r, slot) {
    const s = settings(); const rs = s.repos[r.full] || {};
    if (!s.review || rs.review === false) return;
    let c = null;
    for (const n of ['.socin-ci.yml', '.socin-ci.yaml', '.socin-ci.json']) { const p = slot.dir && path.join(slot.dir, n); if (p && fs.existsSync(p)) { try { const txt = fs.readFileSync(p, 'utf8'); c = n.endsWith('.json') ? JSON.parse(txt) : parseYaml(txt); } catch {} break; } }
    const rc = T.reviewConfig(c); if (!rc.enabled) return;
    const logFile = path.join(RUNS, r.id, 'log.txt'); const log = (t) => { try { fs.appendFileSync(logFile, t); } catch {} };
    const ctxName = String(s.reviewContext || REVIEW_CONTEXT).slice(0, 100);
    const post = async (st, desc) => { try { await gh('POST', `/repos/${r.full}/statuses/${r.sha}`, { state: st, context: ctxName, description: String(desc).slice(0, 139), ...(s.targetUrl ? { target_url: String(s.targetUrl).replace('{id}', r.id) } : {}) }, r.acct); } catch (e) { r.statusError = 'Không báo được Kiểm định lên GitHub: ' + e.message; } };
    log(`\n[Socin Kiểm định] Soát diff PR #${r.pr} (${r.base}...${r.sha.slice(0, 7)})\n`);
    await post('pending', 'Đang kiểm định');
    const { data } = await gh('GET', `/repos/${r.full}/compare/${encodeURIComponent(r.base)}...${r.sha}`, null, r.acct);
    const files = T.fromGithubFiles(data.files || []);
    const g = T.guard(files, { scope: rc.scope, maxFileLines: rc.maxFileLines });
    if ((data.files || []).length >= 300) g.findings.push({ level: 'warn', file: '', line: 0, msg: 'PR quá 300 file, chỉ soát được 300 file đầu.' });
    let ai = '', aiText = '';
    if (s.reviewAi && rc.ai && reviewer && files.length) {
      const diff = (data.files || []).filter((f) => f.patch).map((f) => `diff --git a/${f.filename} b/${f.filename}\n${f.patch}`).join('\n');
      try {
        const res = await reviewer({ role: 'lead', messages: [{ role: 'user', content: [{ type: 'text', text: T.reviewPrompt({ title: r.title, files: files.map((f) => f.file), diff, scope: rc.scope, tests: `${r.state === 'success' ? 'ĐẠT' : 'LỖI'}: ${r.description}` }) }] }], tools: [], context: '', profile: '' });
        if (res && res.ok) { aiText = (res.content || []).filter((b) => b.type === 'text').map((b) => b.text).join('\n').trim(); ai = T.parseVerdict(aiText); }
        else log(`[Socin Kiểm định] AI duyệt không chạy được: ${(res && res.error) || 'không rõ'}\n`);
      } catch (e) { log(`[Socin Kiểm định] AI duyệt lỗi: ${e.message}\n`); }
    }
    // Người rà thứ hai: Gemini rà bảo mật (bật ở Socin CI hoặc review.security trong .socin-ci.yml). Chỉ báo cáo, không chặn merge.
    let sec = null, secText = '', secModel = '';
    const wantSec = rc.security === null ? !!s.reviewSecurity : rc.security;
    if (wantSec && securityReviewer && files.length) {
      const diff = (data.files || []).filter((f) => f.patch).map((f) => `diff --git a/${f.filename} b/${f.filename}\n${f.patch}`).join('\n');
      try {
        const res = await securityReviewer({ prompt: T.securityPrompt({ title: r.title, files: files.map((f) => f.file), diff }) });
        if (res && res.ok) { secText = String(res.text || '').trim(); secModel = res.model || ''; sec = T.parseSecurity(secText); log(`[Socin Kiểm định] Rà bảo mật (${secModel}${res.cost !== null && res.cost !== undefined ? `, ~$${res.cost}` : ''}):\n${secText}\n`); }
        else log(`[Socin Kiểm định] Rà bảo mật không chạy được: ${(res && res.error) || 'không rõ'}\n`);
      } catch (e) { log(`[Socin Kiểm định] Rà bảo mật lỗi: ${e.message}\n`); }
    }
    const ok = g.pass && !(rc.aiBlock && ai === 'fail');
    const line = T.statusLine(g, ai, sec);
    r.review = { state: ok ? 'success' : 'failure', line, findings: g.findings, ai, aiText: aiText.slice(0, 6000), sec, secText: secText.slice(0, 6000), secModel, at: Date.now(), scope: rc.scope };
    for (const f of g.findings) log(`[Socin Kiểm định] ${f.level === 'block' ? 'CHẶN' : 'cảnh báo'} ${f.file}${f.line ? ':' + f.line : ''} ${f.msg}\n`);
    if (aiText) log(`[Socin Kiểm định] AI duyệt:\n${aiText}\n`);
    log(`[Socin Kiểm định] Kết quả: ${ok ? 'ĐẠT' : 'CHƯA ĐẠT'} · ${line}\n`);
    await post(ok ? 'success' : 'failure', line);
    if (s.reviewComment) { try { await gh('POST', `/repos/${r.full}/issues/${r.pr}/comments`, { body: T.commentMd({ g, ai, aiText, ok, sec, secText, secModel }) }, r.acct); } catch (e) { log(`[Socin Kiểm định] Không đăng được bình luận: ${e.message}\n`); } }
    saveRun(r);
  }

  // ---------- Hỏi GitHub định kỳ ----------
  const S = { lastPoll: 0, lastError: '', polling: false, nextPoll: 0 };
  async function scanRepo(repo, s) {
    const first = !state.known[repo.full]; const seen = (state.seen[repo.full] = state.seen[repo.full] || {});
    const targets = [];
    if (first || state.pushed[repo.full] !== repo.pushed) {
      if (s.allBranches) {
        const { data } = await gh('GET', `/repos/${repo.full}/branches?per_page=100`, null, repo.acct, { cache: true });
        for (const b of data) targets.push({ kind: 'branch', ref: b.name, sha: b.commit.sha });
      } else {
        const { data } = await gh('GET', `/repos/${repo.full}/git/ref/heads/${encodeURIComponent(repo.branch)}`, null, repo.acct, { cache: true }).catch(() => ({ data: null }));
        if (data && data.object) targets.push({ kind: 'branch', ref: repo.branch, sha: data.object.sha });
      }
    }
    if (s.buildPRs) {
      const { data } = await gh('GET', `/repos/${repo.full}/pulls?state=open&per_page=50&sort=updated&direction=desc`, null, repo.acct, { cache: true });
      for (const p of data || []) {
        const fork = !p.head.repo || p.head.repo.full_name !== repo.full;
        if (fork && !s.forkPRs) continue;
        targets.push({ kind: 'pr', ref: p.head.ref, pr: p.number, title: p.title, base: p.base.ref, sha: p.head.sha, draft: !!p.draft, fork });
      }
    }
    const queued = [];
    for (const t of targets) {
      const key = t.kind === 'pr' ? 'pr/' + t.pr : 'branch/' + t.ref;
      const before = seen[key];
      if (before === t.sha) continue;
      seen[key] = t.sha;
      if (first) continue; // lần đầu thấy repo: chỉ ghi mốc, không chạy lại cả lịch sử
      const r = enqueue({ full: repo.full, acct: repo.acct, ...t, before: t.kind === 'branch' ? before : undefined }, 'poll');
      if (r) queued.push(r.id);
    }
    state.known[repo.full] = Date.now(); state.pushed[repo.full] = repo.pushed;
    return queued;
  }
  async function poll(force) {
    if (S.polling) return { ok: true, busy: true };
    S.polling = true; S.lastPoll = Date.now(); const s = settings(); const queued = [];
    try {
      const repos = await listRepos(force);
      if (!accounts().length) throw new Error('Chưa có token GitHub');
      const errs = [...(repoCache.errs || [])];
      for (const repo of repos) {
        if (!repoOn(repo, s)) continue;
        try { queued.push(...await scanRepo(repo, s)); } catch (e) { errs.push(`${repo.full}: ${e.message}`); }
      }
      S.lastError = errs.slice(0, 5).join(' · ');
      saveState();
    } catch (e) { S.lastError = String(e.message || e); }
    finally { S.polling = false; }
    return { ok: !S.lastError, queued, error: S.lastError };
  }
  let timer = null;
  function schedule() {
    clearTimeout(timer); timer = null; const s = settings();
    if (!s.enabled || process.env.SHUB_NO_TIMER) { S.nextPoll = 0; return; }
    const ms = Math.max(20, Math.min(3600, Number(s.intervalSec) || 60)) * 1000;
    S.nextPoll = Date.now() + ms;
    timer = setTimeout(async () => { await poll(); schedule(); }, ms); timer.unref && timer.unref();
  }
  if (settings().enabled && !process.env.SHUB_NO_TIMER) setTimeout(() => poll().finally(schedule), 5000).unref();

  // lượt chạy tay: tìm commit mới nhất của nhánh/PR
  async function manual(b) {
    const full = String(b.full || ''); if (!FULL.test(full)) bad('Tên repo không hợp lệ');
    const repos = await listRepos(); const repo = repos.find((x) => x.full.toLowerCase() === full.toLowerCase());
    if (!repo) bad(`Không thấy repo ${full} trong các tài khoản đã kết nối`, 404);
    if (b.pr) {
      const n = Number(b.pr); if (!Number.isInteger(n) || n < 1) bad('Số PR không hợp lệ');
      const { data: p } = await gh('GET', `/repos/${repo.full}/pulls/${n}`, null, repo.acct);
      return enqueue({ full: repo.full, acct: repo.acct, kind: 'pr', ref: p.head.ref, pr: n, title: p.title, base: p.base.ref, sha: p.head.sha, draft: !!p.draft }, 'manual');
    }
    const br = b.branch ? String(b.branch) : repo.branch; if (!/^[\w.\/-]{1,200}$/.test(br)) bad('Tên nhánh không hợp lệ');
    const { data } = await gh('GET', `/repos/${repo.full}/git/ref/heads/${encodeURIComponent(br)}`, null, repo.acct);
    return enqueue({ full: repo.full, acct: repo.acct, kind: 'branch', ref: br, sha: data.object.sha }, 'manual');
  }

  // ---------- HTTP ----------
  async function status() {
    const s = settings(); const sec = secrets();
    let repos = []; let repoErr = '';
    try { repos = await listRepos(); } catch (e) { repoErr = e.message; }
    const last = {}; for (const r of [...runs.values()].sort((a, b) => a.created - b.created)) last[r.full] = brief(r);
    const acc = accounts().map((a) => ({ id: a.id, login: logins.get(a.id) || '', extra: a.extra }));
    return {
      ok: true, enabled: !!s.enabled, intervalSec: s.intervalSec, concurrency: s.concurrency, allBranches: !!s.allBranches, buildPRs: !!s.buildPRs, forkPRs: !!s.forkPRs, timeoutMinutes: s.timeoutMinutes, context: s.context, targetUrl: s.targetUrl || '',
      review: !!s.review, reviewAi: !!s.reviewAi, reviewSecurity: !!s.reviewSecurity, securityReviewer: !!securityReviewer, reviewComment: !!s.reviewComment, reviewContext: s.reviewContext || REVIEW_CONTEXT, reviewer: !!reviewer,
      host: os.hostname(), os: RUNNER_OS, accounts: acc, hasToken: acc.length > 0, rate, lastPoll: S.lastPoll, nextPoll: S.nextPoll, polling: S.polling, lastError: S.lastError || repoErr || (repoCache.errs || []).join(' · '),
      queue: queue.length, running: [...active.values()].map((a) => brief(a.run)),
      repos: repos.map((r) => { const o = s.repos[r.full] || {}; return { full: r.full, acct: r.acct, private: r.private, archived: r.archived, fork: r.fork, branch: r.branch, pushed: r.pushed, on: repoOn(r, s), commands: o.commands || '', onlyJobs: o.onlyJobs || '', allowPublish: !!o.allowPublish, review: o.review !== false, vars: o.vars || {}, secretNames: Object.keys(sec.repos[r.full] || {}), last: last[r.full] || null }; }),
      runs: [...runs.values()].sort((a, b) => b.created - a.created).slice(0, 40).map(brief),
    };
  }
  const handle = async function handle(req, res, u) {
    if (!u.pathname.startsWith('/api/ci/')) return false;
    try {
      const route = u.pathname.slice(8); const b = req.method === 'POST' ? await body(req) : {};
      if (route === 'status') return json(res, 200, await status()), true;
      if (route === 'settings' && req.method === 'POST') {
        const s = settings();
        if (b.enabled !== undefined) s.enabled = !!b.enabled;
        if (b.intervalSec !== undefined) s.intervalSec = Math.max(20, Math.min(3600, Number(b.intervalSec) || 60));
        if (b.concurrency !== undefined) s.concurrency = Math.max(1, Math.min(4, Number(b.concurrency) || 1));
        if (b.timeoutMinutes !== undefined) s.timeoutMinutes = Math.max(1, Math.min(360, Number(b.timeoutMinutes) || 30));
        for (const k of ['allBranches', 'buildPRs', 'forkPRs', 'review', 'reviewAi', 'reviewSecurity', 'reviewComment']) if (b[k] !== undefined) s[k] = !!b[k];
        if (b.reviewContext !== undefined) { const c = String(b.reviewContext).trim(); if (!c || c.length > 100) bad('Tên kiểm định phải từ 1 đến 100 ký tự'); s.reviewContext = c; }
        if (b.context !== undefined) { const c = String(b.context).trim(); if (!c || c.length > 100) bad('Tên kiểm tra phải từ 1 đến 100 ký tự'); s.context = c; }
        if (b.targetUrl !== undefined) { const t = String(b.targetUrl).trim(); if (t && !/^https:\/\/[^\s]+$/.test(t)) bad('Link xem kết quả phải là https://…'); s.targetUrl = t; }
        saveSettings(s); schedule();
        if (b.enabled && !process.env.SHUB_NO_TIMER) setImmediate(() => poll());
        return json(res, 200, { ok: true }), true;
      }
      if (route === 'repo' && req.method === 'POST') {
        const full = String(b.full || ''); if (!FULL.test(full)) bad('Tên repo không hợp lệ');
        const s = settings(); const o = { ...(s.repos[full] || {}) };
        if (b.on !== undefined) o.enabled = !!b.on;
        if (b.commands !== undefined) { const c = String(b.commands); if (c.length > 20000) bad('Lệnh quá dài'); o.commands = c; }
        if (b.allowPublish !== undefined) o.allowPublish = !!b.allowPublish;
        if (b.review !== undefined) o.review = !!b.review;
        if (b.onlyJobs !== undefined) o.onlyJobs = String(b.onlyJobs).slice(0, 500);
        if (b.vars !== undefined) {
          if (!b.vars || typeof b.vars !== 'object' || Array.isArray(b.vars)) bad('Biến phải là danh sách TÊN=giá trị');
          const v = {}; for (const [k, x] of Object.entries(b.vars)) { if (!/^[A-Za-z_][A-Za-z0-9_]{0,99}$/.test(k)) bad(`Tên biến "${k}" không hợp lệ`); v[k] = String(x).slice(0, 2000); } o.vars = v;
        }
        s.repos[full] = o; saveSettings(s);
        if (b.secrets && typeof b.secrets === 'object') {
          const sec = secrets(); const cur = { ...(sec.repos[full] || {}) };
          for (const [k, x] of Object.entries(b.secrets)) { if (!/^[A-Za-z_][A-Za-z0-9_]{0,99}$/.test(k)) bad(`Tên khoá "${k}" không hợp lệ`); if (x === null || x === '') delete cur[k]; else cur[k] = String(x).slice(0, 10000); }
          sec.repos[full] = cur; saveSecrets(sec);
        }
        return json(res, 200, { ok: true }), true;
      }
      if (route === 'account' && req.method === 'POST') {
        const sec = secrets();
        if (b.remove) { sec.accounts = sec.accounts.filter((a) => a.id !== b.remove); saveSecrets(sec); logins.delete(String(b.remove)); repoCache.at = 0; return json(res, 200, { ok: true }), true; }
        const tok = String(b.token || '').trim(); if (!/^[\w-]{20,255}$/.test(tok)) bad('Token GitHub không đúng dạng');
        const r = await fetch(API + '/user', { headers: { Authorization: 'Bearer ' + tok, 'User-Agent': 'socin-ci', Accept: 'application/vnd.github+json' }, signal: AbortSignal.timeout(20000) });
        if (!r.ok) bad('GitHub từ chối token này (HTTP ' + r.status + ')');
        const login = (await r.json()).login; const id = 'acct_' + String(login).toLowerCase();
        if (accounts().some((a) => a.id === id || logins.get(a.id) === login)) bad(`Tài khoản ${login} đã có`);
        sec.accounts.push({ id, token: tok }); saveSecrets(sec); logins.set(id, login); repoCache.at = 0;
        return json(res, 200, { ok: true, login }), true;
      }
      if (route === 'poll' && req.method === 'POST') { const r = await poll(true); schedule(); return json(res, 200, r), true; }
      if (route === 'run' && req.method === 'POST') { const r = await manual(b); return json(res, 200, { ok: true, id: r.id }), true; }
      if (route === 'cancel' && req.method === 'POST') { if (!cancel(String(b.id || ''), 'Người dùng bấm dừng')) bad('Lượt này không còn chạy', 404); return json(res, 200, { ok: true }), true; }
      if (route === 'rerun' && req.method === 'POST') {
        const o = runs.get(String(b.id || '')); if (!o) bad('Không thấy lượt chạy', 404);
        const r = enqueue({ full: o.full, acct: o.acct, kind: o.kind, ref: o.ref, pr: o.pr, title: o.title, base: o.base, sha: o.sha, before: o.before, draft: o.draft }, 'manual');
        return json(res, 200, { ok: true, id: r.id }), true;
      }
      if (route === 'run' || route === 'log') {
        const r = runs.get(String(u.searchParams.get('id') || '')); if (!r) bad('Không thấy lượt chạy', 404);
        let txt = ''; try { txt = fs.readFileSync(path.join(RUNS, r.id, 'log.txt'), 'utf8'); } catch {}
        const from = Math.max(0, Number(u.searchParams.get('from')) || 0);
        return json(res, 200, { ok: true, run: { ...brief(r), jobs: r.jobs, reviewDetail: r.review || null }, log: txt.slice(from, from + 400000), size: txt.length }), true;
      }
      return json(res, 404, { ok: false, error: 'not found' }), true;
    } catch (e) { json(res, e.status && e.status >= 400 && e.status < 600 ? e.status : 500, { ok: false, error: String(e.message || e) }); return true; }
  };
  handle.status = status; handle.poll = poll; handle.review = review;
  handle.setReviewer = (fn) => { reviewer = typeof fn === 'function' ? fn : null; };
  handle.setSecurityReviewer = (fn) => { securityReviewer = typeof fn === 'function' ? fn : null; };
  return handle;
};
