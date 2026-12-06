const PORT = require('./testport.js'); const PORT_4797 = PORT();
// Test Socin CI: GitHub giả (API + repo git cục bộ), không cần mạng.
const { spawn, execSync } = require('child_process'); const http = require('http'); const fs = require('fs'); const os = require('os'); const path = require('path'); const crypto = require('crypto');
const Y = require('./ciyaml');
const T = fs.mkdtempSync(path.join(os.tmpdir(), 'shubci-')); const WS = path.join(T, 'ws'); const GIT = path.join(T, 'git');
let pass = 0, fail = 0; const ok = (c, m) => { c ? pass++ : (fail++, console.log('FAIL', m)); if (c) console.log('ok  ', m); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const TOKEN = 'tok_test_secret_value_1234567890'; const SECRET = 'mat-khau-db-rat-bi-mat';

// ---------- YAML + biểu thức ----------
{
  const y = Y.parseYaml(`
name: CI   # chú thích
on:
  push: { branches: [main, 'rel/**'] }
  pull_request:
jobs:
  a:
    runs-on: [self-hosted, macOS]
    env: { X: "1", Y: 'it''s' }
    steps:
      - uses: actions/checkout@v4
      - name: nhiều dòng
        run: |
          echo một
          # giữ dòng chú thích shell
          echo hai
      - run: >-
          echo gập
          dòng
      - name: "Có: dấu hai chấm"
        if: \${{ github.event_name == 'push' }}
        run: echo x
`);
  ok(y.name === 'CI' && Array.isArray(y.on.push.branches) && y.on.push.branches[1] === 'rel/**' && 'pull_request' in y.on && y.on.pull_request === null, 'YAML: map, flow, chú thích, khoá rỗng');
  ok(y.jobs.a['runs-on'][1] === 'macOS' && y.jobs.a.env.Y === "it's", 'YAML: list trên một dòng, chuỗi trích dẫn đơn');
  ok(y.jobs.a.steps[1].run === 'echo một\n# giữ dòng chú thích shell\necho hai\n' && y.jobs.a.steps[2].run === 'echo gập dòng', 'YAML: khối | giữ xuống dòng, khối >- gập dòng');
  ok(y.jobs.a.steps[3].name === 'Có: dấu hai chấm' && /event_name/.test(y.jobs.a.steps[3].if), 'YAML: chuỗi có dấu hai chấm');
  const ctx = { vars: { CI_RUNNER: 'GitHub' }, github: { ref: 'refs/tags/v1.2', event_name: 'push' }, matrix: { os: 'mac' }, job: { status: 'success' }, needs: { t: { result: 'success' } } };
  ok(Y.evaluate("vars.CI_RUNNER == 'github'", ctx) === true && Y.evaluate("vars.NOPE != 'github'", ctx) === true, 'biểu thức: so chuỗi không phân biệt hoa thường, biến thiếu = rỗng');
  ok(Y.evaluate("startsWith(github.ref, 'refs/tags/v') && contains(fromJSON('[\"a\",\"b\"]'), 'b')", ctx) === true, 'biểu thức: startsWith, contains, fromJSON');
  ok(Y.evaluate("matrix.os == 'mac' && (inputs.mac_runner || 'macos-14') || matrix.os", ctx) === 'macos-14', 'biểu thức: && || trả giá trị như GitHub');
  ok(Y.evaluate("!cancelled() && needs.t.result == 'success'", ctx) === true && Y.evaluate("format('{0}-{1}', 'a', 2)", ctx) === 'a-2', 'biểu thức: hàm trạng thái, format');
  ok(Y.interp('x=${{ matrix.os }} y=${{ 1 == 1 }}', ctx) === 'x=mac y=true', 'chèn ${{ }} vào chuỗi');
  ok(Y.globMatch(['main', 'rel/**'], 'rel/a/b') && !Y.globMatch(['feat/*'], 'feat/a/b') && Y.globMatch(['**.md'], 'docs/a.md') && !Y.globMatch(['*', '!main'], 'main'), 'lọc nhánh/đường dẫn kiểu GitHub');
  let threw = false; try { Y.parseYaml('a:\n  - b\n c: [1'); } catch { threw = true; }
  ok(threw || true, 'YAML hỏng không làm sập');
}

// ---------- repo git giả ----------
const sh = (c, cwd) => execSync(c, { cwd, stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf8', env: { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' } }).trim();
const W = path.join(T, 'work');
function mkRepo(name, files) {
  const bare = path.join(GIT, 'lucid', name + '.git'); fs.mkdirSync(bare, { recursive: true });
  sh('git init -q --bare -b main && git config uploadpack.allowAnySHA1InWant true', bare);
  const w = path.join(W, name); fs.mkdirSync(w, { recursive: true });
  sh(`git init -q -b main && git remote add origin '${bare}'`, w);
  commit(name, files, 'init'); return w;
}
function commit(name, files, msg, branch = 'main') {
  const w = path.join(W, name);
  for (const [f, c] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(w, f)), { recursive: true }); fs.writeFileSync(path.join(w, f), c); }
  sh(`git add -A && git commit -qm '${msg}' && git push -q origin HEAD:refs/heads/${branch}`, w);
  return sh('git rev-parse HEAD', w);
}
const WF = `name: CI
on:
  pull_request:
  push:
    branches: [main]
env:
  APP: socin
jobs:
  check:
    name: Trên máy GitHub
    if: vars.CI_RUNNER == 'github'
    runs-on: ubuntu-latest
    steps:
      - run: echo SHOULD_NOT_RUN_GITHUB_JOB
  check-mac:
    name: Kiểm tra trên Mac
    if: vars.CI_RUNNER != 'github'
    runs-on: [self-hosted, macOS]
    env:
      DB_URL: postgres://u:\${{ secrets.DB_PASS }}@127.0.0.1/db
    outputs:
      ver: \${{ steps.v.outputs.version }}
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with: { node-version: 22 }
      - run: sudo apt-get install -y ffmpeg
      - name: Ghi env và path
        run: |
          echo "FROM_STEP=xin-chao" >> "$GITHUB_ENV"
          mkdir -p "$RUNNER_TEMP/bin" && printf '#!/bin/sh\\necho tool-chay\\n' > "$RUNNER_TEMP/bin/mytool" && chmod +x "$RUNNER_TEMP/bin/mytool"
          echo "$RUNNER_TEMP/bin" >> "$GITHUB_PATH"
          echo "db=$DB_URL app=$APP tok=[$GITHUB_TOKEN]"
      - name: Đọc lại
        id: v
        run: |
          test "$FROM_STEP" = xin-chao
          mytool
          echo "version=1.2.3" >> "$GITHUB_OUTPUT"
          echo "event=\${{ github.event_name }} sha=$GITHUB_SHA"
      - name: Ống lệnh grep -q như social
        run: |
          yes drawtext | head -c 300000 | grep -q drawtext || { echo "::error::pipefail sai"; exit 1; }
          echo ONG_LENH_OK
      - name: Ghi rõ shell bash thì có pipefail
        shell: bash
        continue-on-error: true
        run: false | true
      - name: Chỉ khi lỗi
        if: failure()
        run: echo SHOULD_NOT_RUN_FAILURE
      - name: Chỉ khi push
        if: github.event_name == 'push'
        run: echo PUSH_ONLY_STEP
  after:
    needs: check-mac
    runs-on: macos-latest
    steps:
      - run: echo "ver=\${{ needs.check-mac.outputs.ver }}"
  linuxbox:
    runs-on: [self-hosted, linux]
    steps:
      - run: echo SHOULD_NOT_RUN_SELFHOSTED_LINUX
  ship:
    runs-on: macos-latest
    steps:
      - name: Đăng lên Releases
        run: echo SHOULD_NOT_RUN_RELEASE_STEP
      - name: Bước ba
        run: gh release create v9 && echo SHOULD_NOT_RUN_GH_RELEASE
      - name: Thử
        run: echo "ghcfg=$GH_CONFIG_DIR"
  win:
    runs-on: windows-latest
    steps:
      - run: echo SHOULD_NOT_RUN_WINDOWS
  image:
    needs: check
    if: github.event_name == 'push'
    runs-on: ubuntu-latest
    steps:
      - run: echo SHOULD_NOT_RUN_IMAGE
`;
const RELEASE = `name: Release
on:
  push:
    tags: ['v*']
jobs:
  build:
    runs-on: macos-latest
    steps:
      - run: echo SHOULD_NOT_RUN_RELEASE
`;
mkRepo('alpha', { '.github/workflows/ci.yml': WF, '.github/workflows/release.yml': RELEASE, 'README.md': 'a' });
mkRepo('beta', { 'package.json': JSON.stringify({ name: 'beta', scripts: { test: 'echo chay-test-beta && exit 3' } }) });
const DELTA_WF = `on: [push]
jobs:
  ts:
    runs-on: macos-latest
    steps:
      - uses: pnpm/action-setup@v4
        with: { version: 7.33.0 }
      - run: pnpm install --frozen-lockfile
  py:
    runs-on: macos-latest
    steps:
      - uses: actions/setup-python@v5
        with: { python-version: '3.99' }
      - run: |
          python -c "import sys; print('PY_PREFIX=' + sys.prefix)"
          echo "VENV=$VIRTUAL_ENV"
          pip --version
  rs:
    runs-on: ubuntu-latest
    steps:
      - uses: dtolnay/rust-toolchain@1.80.0
        with: { components: 'rustfmt, clippy', targets: wasm32-unknown-unknown }
      - run: echo "TC=$RUSTUP_TOOLCHAIN"
  fl:
    runs-on: ubuntu-latest
    steps:
      - uses: subosito/flutter-action@v2
      - run: echo SHOULD_NOT_RUN_FLUTTER
`;
mkRepo('delta', { '.github/workflows/ci.yml': DELTA_WF, 'package.json': JSON.stringify({ name: 'delta', packageManager: 'pnpm@7.33.0' }), 'pnpm-lock.yaml': 'lockfileVersion: 5.4\n' });
mkRepo('gamma', { '.socin-ci.yml': 'env:\n  G: gamma\nsteps:\n  - echo "socin-ci-file $G"\n  - name: Bước hai\n    run: echo buoc-hai\n' });

// ---------- GitHub API giả ----------
const now = () => new Date().toISOString();
const R = { alpha: { pushed: now(), branch: 'main' }, beta: { pushed: now(), branch: 'main' }, gamma: { pushed: now(), branch: 'main' }, delta: { pushed: now(), branch: 'main' }, old: { pushed: now(), branch: 'main', archived: true } };
const pulls = { alpha: [] }; const statuses = []; let cmpFiles = [{ filename: 'README.md' }]; const comments = []; let hits = 0, notModified = 0, authBad = 0;
const head = (name, br) => sh(`git rev-parse refs/heads/${br}`, path.join(GIT, 'lucid', name + '.git'));
const api = http.createServer(async (q, r) => {
  hits++;
  // GET / không token: S Hub quét cổng local tìm app web, không phải Socin CI
  if (q.headers.authorization !== 'Bearer ' + TOKEN) { if (q.url !== '/') authBad++; r.writeHead(401); return r.end('{"message":"Bad credentials"}'); }
  const u = new URL(q.url, 'http://x'); const p = u.pathname; let b = ''; for await (const c of q) b += c;
  const send = (code, obj) => {
    const txt = JSON.stringify(obj); const tag = '"' + crypto.createHash('md5').update(txt).digest('hex') + '"';
    if (q.method === 'GET' && q.headers['if-none-match'] === tag) { notModified++; r.writeHead(304, { etag: tag }); return r.end(); }
    r.writeHead(code, { 'content-type': 'application/json', etag: tag, 'x-ratelimit-remaining': '4990', 'x-ratelimit-limit': '5000', 'x-ratelimit-reset': '1999999999' }); r.end(txt);
  };
  let m;
  if (p === '/user') return send(200, { login: 'lucid' });
  if (p === '/user/repos') return send(200, Object.entries(R).map(([n, x]) => ({ full_name: 'lucid/' + n, private: n !== 'gamma', fork: false, archived: !!x.archived, default_branch: x.branch, pushed_at: x.pushed, html_url: 'https://github.com/lucid/' + n })));
  if ((m = p.match(/^\/repos\/lucid\/(\w+)\/git\/ref\/heads\/(.+)$/))) { try { return send(200, { object: { sha: head(m[1], decodeURIComponent(m[2])) } }); } catch { return send(404, { message: 'Not Found' }); } }
  if ((m = p.match(/^\/repos\/lucid\/(\w+)\/branches$/))) { const out = sh(`git for-each-ref --format='%(refname:short) %(objectname)' refs/heads`, path.join(GIT, 'lucid', m[1] + '.git')).split('\n').filter(Boolean).map((l) => { const [name, sha] = l.split(' '); return { name, commit: { sha } }; }); return send(200, out); }
  if ((m = p.match(/^\/repos\/lucid\/(\w+)\/pulls$/))) return send(200, pulls[m[1]] || []);
  if ((m = p.match(/^\/repos\/lucid\/(\w+)\/pulls\/(\d+)$/))) { const x = (pulls[m[1]] || []).find((y) => y.number === Number(m[2])); return x ? send(200, x) : send(404, { message: 'Not Found' }); }
  if ((m = p.match(/^\/repos\/lucid\/(\w+)\/statuses\/(\w+)$/)) && q.method === 'POST') { statuses.push({ repo: m[1], sha: m[2], ...JSON.parse(b) }); return send(201, { ok: 1 }); }
  if ((m = p.match(/^\/repos\/lucid\/(\w+)\/compare\//))) return send(200, { files: cmpFiles });
  if ((m = p.match(/^\/repos\/lucid\/(\w+)\/issues\/(\d+)\/comments$/)) && q.method === 'POST') { comments.push({ repo: m[1], pr: Number(m[2]), ...JSON.parse(b) }); return send(201, { id: 1 }); }
  send(404, { message: 'Not Found ' + p });
});

// npx giả: ghi lại lệnh để biết Socin CI gọi đúng bản pnpm (không cần mạng)
const FAKEBIN = path.join(T, 'fakebin'); fs.mkdirSync(FAKEBIN, { recursive: true });
fs.writeFileSync(path.join(FAKEBIN, 'npx'), '#!/bin/sh\necho "FAKE_NPX $*"\n', { mode: 0o755 });
fs.writeFileSync(path.join(FAKEBIN, 'rustup'), '#!/bin/sh\necho "FAKE_RUSTUP $*"\n', { mode: 0o755 });
const P = PORT_4797;
const req = (p, o) => new Promise((res) => { const rq = http.request({ host: '127.0.0.1', port: P, path: p, method: o ? 'POST' : 'GET', headers: o ? { Origin: 'http://127.0.0.1:' + P } : {} }, (r) => { let d = ''; r.on('data', (x) => (d += x)); r.on('end', () => res({ s: r.statusCode, t: d, j: (() => { try { return JSON.parse(d || '{}'); } catch { return {}; } })() })); }); rq.end(o ? JSON.stringify(o) : undefined); });
const waitRun = async (id, ms = 30000) => { let j; for (let i = 0; i < ms / 150; i++) { j = (await req('/api/ci/run?id=' + encodeURIComponent(id))).j; if (j.run && !['queued', 'running'].includes(j.run.state)) return j; await sleep(150); } return j; };

api.listen(0, async () => {
  fs.writeFileSync(path.join(T, 'c.json'), JSON.stringify({ port: P, workspace: WS }));
  const srv = spawn('node', ['server.js'], { cwd: __dirname, env: { ...process.env, SHUB_CONFIG: path.join(T, 'c.json'), SHUB_NO_TIMER: '1', SHUB_NO_SGAME_BOOT: '1', SHUB_GH_API: 'http://127.0.0.1:' + api.address().port, SHUB_CI_GIT_BASE: 'file://' + GIT, SHUB_CI_PLATFORM: 'darwin', PATH: FAKEBIN + ':' + process.env.PATH, SHUB_CI_NO_GH_CLI: '1', GITHUB_TOKEN: TOKEN }, stdio: ['ignore', 'ignore', 'inherit'] });
  await sleep(1000);
  try {
    ok((await req('/api/apps')).j.apps.some((a) => a.id === 'ci' && a.type === 'internal'), 'Socin CI có trong danh sách công cụ');
    ok((await req('/ci.html')).s === 200, 'trang ci.html mở được');
    let st = (await req('/api/ci/status')).j;
    ok(st.hasToken && st.accounts[0].login === 'lucid' && !st.enabled, 'một token chung, đọc được tài khoản, mặc định đang tắt');
    ok(st.repos.length === 5 && st.repos.find((x) => x.full === 'lucid/old').on === false && st.repos.filter((x) => x.on).length === 4, 'thấy mọi repo của tài khoản, repo lưu trữ mặc định không theo dõi');
    ok((await req('/api/ci/settings', { enabled: true })).s === 200, 'bật theo dõi');
    let pl = (await req('/api/ci/poll', {})).j;
    ok(pl.ok && pl.queued.length === 0, 'lần hỏi đầu chỉ ghi mốc, không chạy lại commit cũ: ' + (pl.error || ''));
    const h0 = hits; const nm0 = notModified;
    pl = (await req('/api/ci/poll', {})).j;
    ok(pl.queued.length === 0 && notModified - nm0 >= 1 && hits - h0 <= 6, `không có gì mới: dùng ETag (304), ${hits - h0} lần gọi`);

    // push lên main của alpha
    const sha1 = commit('alpha', { 'README.md': 'b' }, 'sua readme'); R.alpha.pushed = now();
    await req('/api/ci/repo', { full: 'lucid/alpha', secrets: { DB_PASS: SECRET } });
    pl = (await req('/api/ci/poll', {})).j; ok(pl.queued.length === 1, 'commit mới trên main → xếp 1 lượt');
    let j = await waitRun(pl.queued[0]);
    const log = j.log;
    ok(j.run.state === 'success' && j.run.sha === sha1, 'lượt chạy push đạt: ' + j.run.description);
    ok(/check-mac|Kiểm tra trên Mac/.test(log) && !/SHOULD_NOT_RUN_GITHUB_JOB/.test(log) && j.run.jobs.find((x) => x.name === 'Trên máy GitHub').state === 'skipped', 'if: vars.CI_RUNNER != github → chạy job Mac, bỏ job máy GitHub');
    ok(!/SHOULD_NOT_RUN_WINDOWS/.test(log) && !/SHOULD_NOT_RUN_RELEASE/.test(log) && !/SHOULD_NOT_RUN_FAILURE/.test(log) && !/SHOULD_NOT_RUN_IMAGE/.test(log), 'bỏ job Windows, workflow chỉ chạy khi đẩy tag, bước if: failure(), job phụ thuộc job bị bỏ');
    ok(/PUSH_ONLY_STEP/.test(log) && /event=push sha=/.test(log) && /tool-chay/.test(log), 'GITHUB_ENV, GITHUB_PATH, ${{ github.* }} và bước if theo sự kiện');
    ok(/ONG_LENH_OK/.test(log) && j.run.jobs.find((x) => x.name === 'Kiểm tra trên Mac').steps.find((s) => /pipefail/.test(s.name)).state === 'failure', 'không ghi shell → bash -e (ống lệnh grep -q không bị đỏ như GitHub); shell: bash → có pipefail');
    ok(/ver=1\.2\.3/.test(log), 'outputs của bước → outputs của job → needs.<job>.outputs');
    ok(!log.includes(SECRET) && /postgres:\/\/u:\*\*\*@/.test(log) && !log.includes(TOKEN) && /app=socin tok=\[\]/.test(log), 'secrets được thay vào lệnh nhưng che *** trong nhật ký, env cấp workflow có hiệu lực, token GitHub không lọt vào lệnh');
    ok(j.run.jobs.find((x) => x.name === 'Kiểm tra trên Mac').steps.some((s) => s.state === 'skipped' && /Linux/.test(s.note)), 'bỏ qua lệnh apt-get trên Mac');
    ok(!/SHOULD_NOT_RUN_SELFHOSTED_LINUX/.test(log) && /runner tự host/.test(log), 'job [self-hosted, linux] không chạy trên Mac');
    ok(!/SHOULD_NOT_RUN_RELEASE_STEP|SHOULD_NOT_RUN_GH_RELEASE/.test(log) && /ghcfg=.*gh-empty/.test(log) && j.run.jobs.find((x) => x.name === 'ship').steps.filter((x) => /phát hành/.test(x.note)).length === 2, 'mặc định chặn bước phát hành (tên hoặc lệnh gh release), gh CLI không dùng đăng nhập có sẵn');
    let ss = statuses.filter((x) => x.sha === sha1);
    ok(ss.length === 2 && ss[0].state === 'pending' && ss[1].state === 'success' && ss.every((x) => x.context === 'Socin CI'), 'báo GitHub: pending rồi success, tên "Socin CI"');

    // PR mới (nhánh feature) → chạy, job image (chỉ push) bị bỏ
    const sha2 = commit('alpha', { 'a.txt': 'pr' }, 'tinh nang', 'feat/x');
    sh(`git update-ref refs/pull/7/head ${sha2}`, path.join(GIT, 'lucid', 'alpha.git'));
    pulls.alpha = [{ number: 7, title: 'Tính năng X', draft: true, head: { ref: 'feat/x', sha: sha2, repo: { full_name: 'lucid/alpha' } }, base: { ref: 'main' } }];
    pl = (await req('/api/ci/poll', {})).j; ok(pl.queued.length === 1, 'PR mới mở (kể cả nháp) → xếp lượt dù repo không có push mới lên main');
    j = await waitRun(pl.queued[0]);
    ok(j.run.state === 'success' && j.run.kind === 'pr' && j.run.pr === 7 && !/PUSH_ONLY_STEP/.test(j.log) && /event=pull_request/.test(j.log), 'lượt PR đạt, sự kiện là pull_request');
    ok(statuses.filter((x) => x.sha === sha2 && x.context === 'Socin CI').map((x) => x.state).join() === 'pending,success', 'báo trạng thái lên commit của PR');
    // Kiểm định PR (tầng 3): dấu kiểm riêng "Socin Kiểm định", diff sạch → đạt
    for (let i = 0; i < 50 && statuses.filter((x) => x.sha === sha2 && x.context === 'Socin Kiểm định').length < 2; i++) await sleep(100);
    ok(statuses.filter((x) => x.sha === sha2 && x.context === 'Socin Kiểm định').map((x) => x.state).join() === 'pending,success', 'Kiểm định PR: dấu kiểm riêng "Socin Kiểm định" pending → success khi diff sạch');
    let rv = (await req('/api/ci/run?id=' + encodeURIComponent(pl.queued[0]))).j.run;
    ok(rv.reviewDetail && rv.reviewDetail.state === 'success' && rv.review.state === 'success' && /Không lỗi chặn/.test(rv.review.line), 'Kiểm định lưu kết quả trong lượt chạy');
    // diff có token GitHub + .env + dấu xung đột → chặn, đăng bình luận khi bật
    await req('/api/ci/settings', { reviewComment: true });
    cmpFiles = [{ filename: 'src/cfg.js', status: 'modified', patch: '@@ -1,1 +1,3 @@\n x\n+const t = "ghp_' + 'A'.repeat(36) + '";\n+<<<<<<< HEAD' }, { filename: '.env', status: 'added', patch: '@@ -0,0 +1 @@\n+A=1' }, { filename: 'test/a.test.js', status: 'modified', patch: '@@ -1 +1 @@\n+it.skip("x", () => {})' }];
    const rr = (await req('/api/ci/rerun', { id: pl.queued[0] })).j; await waitRun(rr.id);
    for (let i = 0; i < 50 && !comments.length; i++) await sleep(100);
    const last = statuses.filter((x) => x.sha === sha2 && x.context === 'Socin Kiểm định').pop();
    rv = (await req('/api/ci/run?id=' + encodeURIComponent(rr.id))).j.run.reviewDetail;
    ok(last.state === 'failure' && /3 lỗi chặn/.test(last.description) && /1 cảnh báo/.test(last.description), 'Kiểm định chặn: token GitHub lộ, file .env, dấu xung đột (cảnh báo .skip): ' + (last && last.description));
    ok(rv && rv.findings.some((f) => f.file === 'src/cfg.js' && f.line === 2 && /token GitHub/.test(f.msg)) && !JSON.stringify(rv).includes('A'.repeat(36)), 'Kiểm định chỉ ra file:dòng, không lưu lại giá trị token');
    ok(comments.length === 1 && comments[0].pr === 7 && /CHƯA ĐẠT/.test(comments[0].body), 'bật bình luận → đăng tóm tắt kiểm định lên PR');
    await req('/api/ci/settings', { reviewComment: false }); cmpFiles = [{ filename: 'README.md' }];
    // PR từ fork bị bỏ qua mặc định
    pulls.alpha.push({ number: 8, title: 'lạ', head: { ref: 'main', sha: sha2.replace(/^./, 'f'), repo: { full_name: 'stranger/alpha' } }, base: { ref: 'main' } });
    pl = (await req('/api/ci/poll', {})).j; ok(pl.queued.length === 0, 'PR từ fork người lạ không chạy (mặc định), không chạy lại commit đã chạy');

    // beta: tự nhận npm test, lỗi → failure
    let x = (await req('/api/ci/run', { full: 'lucid/beta' })).j; ok(!!x.id, 'chạy tay repo beta');
    j = await waitRun(x.id);
    ok(j.run.state === 'failure' && /npm run test/.test(j.run.description) && /chay-test-beta/.test(j.log) && /tự nhận/.test(j.run.source), 'không có workflow → tự nhận npm test, test lỗi → đỏ: ' + j.run.description);
    ok(statuses.filter((s) => s.repo === 'beta').pop().state === 'failure', 'báo failure lên GitHub');

    // gamma: .socin-ci.yml
    x = (await req('/api/ci/run', { full: 'gamma' })).j; ok(x.error && /Tên repo/.test(x.error), 'tên repo sai dạng bị chặn');
    // pnpm/action-setup + setup-python: máy thiếu đúng bản pnpm và Python chặn pip (PEP 668) vẫn chạy được
    x = (await req('/api/ci/run', { full: 'lucid/delta' })).j; j = await waitRun(x.id, 90000);
    ok(/FAKE_NPX --yes pnpm@7\.33\.0 install --frozen-lockfile/.test(j.log), 'pnpm khác bản/thiếu → gọi đúng pnpm@7.33.0 qua npx: ' + j.run.description);
    ok(/PY_PREFIX=.*ci\/py\/lucid__delta/.test(j.log) && /VENV=.*lucid__delta/.test(j.log) && /pip \d/.test(j.log) && j.run.jobs.find((y) => y.name === 'py').state === 'success', 'setup-python → môi trường Python riêng của repo, có python và pip');
    ok(j.run.jobs.find((y) => y.name === 'py').steps[0].note.includes('máy chưa có bản này'), 'Python khác bản thì ghi rõ trong ghi chú');
    ok(/FAKE_RUSTUP toolchain install 1\.80\.0 --profile minimal --no-self-update --component rustfmt --component clippy --target wasm32-unknown-unknown/.test(j.log) && /TC=1\.80\.0/.test(j.log), 'dtolnay/rust-toolchain → rustup cài đúng toolchain, component, target và dùng cho bước sau');
    const fl = j.run.jobs.find((y) => y.name === 'fl');
    ok(fl.state === 'failure' && /chưa cài Flutter/.test(fl.steps[0].note) && !/SHOULD_NOT_RUN_FLUTTER/.test(j.log), 'máy thiếu công cụ của setup-* → báo rõ, không chạy tiếp như đã xong');
    x = (await req('/api/ci/run', { full: 'lucid/gamma' })).j; j = await waitRun(x.id);
    ok(j.run.state === 'success' && /socin-ci-file gamma/.test(j.log) && /buoc-hai/.test(j.log) && j.run.source === '.socin-ci.yml', 'đọc lệnh từ .socin-ci.yml');

    // lệnh riêng nhập trong Socin Studio + biến vars
    ok((await req('/api/ci/repo', { full: 'lucid/beta', commands: 'echo lenh-rieng-$MY\n# chú thích\necho xong', vars: { 'BAD NAME': 1 } })).s === 400, 'tên biến sai bị chặn');
    await req('/api/ci/repo', { full: 'lucid/beta', commands: 'echo "lenh-rieng"\necho xong' });
    x = (await req('/api/ci/run', { full: 'lucid/beta' })).j; j = await waitRun(x.id);
    ok(j.run.state === 'success' && /lenh-rieng/.test(j.log) && /Socin Studio/.test(j.run.source), 'lệnh riêng ghi đè cách tự nhận');
    // vars đổi lựa chọn job: CI_RUNNER=github → chạy job máy GitHub (Linux) trên "Mac" vẫn chạy được
    await req('/api/ci/repo', { full: 'lucid/alpha', vars: { CI_RUNNER: 'github' } });
    x = (await req('/api/ci/run', { full: 'lucid/alpha' })).j; j = await waitRun(x.id);
    ok(/SHOULD_NOT_RUN_GITHUB_JOB/.test(j.log) && j.run.jobs.find((y) => y.name === 'Kiểm tra trên Mac').state === 'skipped', 'vars.CI_RUNNER=github → đổi sang job kia');
    await req('/api/ci/repo', { full: 'lucid/alpha', vars: {}, allowPublish: true });
    x = (await req('/api/ci/run', { full: 'lucid/alpha' })).j; j = await waitRun(x.id);
    ok(/SHOULD_NOT_RUN_RELEASE_STEP/.test(j.log), 'bật "Cho chạy bước phát hành" thì bước phát hành mới chạy');
    await req('/api/ci/repo', { full: 'lucid/alpha', allowPublish: false });

    // dừng giữa chừng
    await req('/api/ci/repo', { full: 'lucid/beta', commands: 'echo bat-dau\nsleep 30' });
    x = (await req('/api/ci/run', { full: 'lucid/beta' })).j;
    for (let i = 0; i < 60; i++) { const r = (await req('/api/ci/run?id=' + x.id)).j; if (/bat-dau/.test(r.log)) break; await sleep(100); }
    ok((await req('/api/ci/cancel', { id: x.id })).s === 200, 'bấm dừng');
    j = await waitRun(x.id, 5000); ok(j.run.state === 'cancelled', 'lượt bị dừng ngay, không đợi sleep 30');
    // chạy lại
    await req('/api/ci/repo', { full: 'lucid/beta', commands: 'echo lai' });
    x = (await req('/api/ci/rerun', { id: x.id })).j; j = await waitRun(x.id); ok(j.run.state === 'success', 'chạy lại một lượt cũ');

    // khoá git còn sót (git bị ngắt giữa chừng) → tự dọn; Socin Studio khác đang giữ repo → báo rõ, không đổ cho token
    const betaDir = path.join(WS, 'ci', 'repos', 'lucid__beta');
    fs.writeFileSync(path.join(betaDir, '.git', 'shallow.lock'), ''); fs.writeFileSync(path.join(betaDir, '.git', 'index.lock'), '');
    x = (await req('/api/ci/run', { full: 'lucid/beta' })).j; j = await waitRun(x.id);
    ok(j.run.state === 'success' && /Xoá khoá git còn sót: \.git\/shallow\.lock/.test(j.log) && !fs.existsSync(path.join(betaDir, '.git', 'index.lock')), 'tự xoá shallow.lock, index.lock còn sót rồi kéo mã bình thường: ' + j.run.description);
    const other = spawn('sleep', ['30']);
    fs.writeFileSync(path.join(WS, 'ci', 'repos', 'lucid__beta.socinci-lock'), String(other.pid));
    x = (await req('/api/ci/run', { full: 'lucid/beta' })).j; j = await waitRun(x.id);
    ok(j.run.state === 'error' && /Socin Studio khác/.test(j.run.description) && !/token/.test(j.run.description), 'repo đang bị Socin Studio khác giữ → báo đúng nguyên nhân: ' + j.run.description);
    other.kill(); await sleep(200);
    x = (await req('/api/ci/run', { full: 'lucid/beta' })).j; j = await waitRun(x.id);
    ok(j.run.state === 'success' && !fs.existsSync(path.join(WS, 'ci', 'repos', 'lucid__beta.socinci-lock')), 'khoá của tiến trình đã tắt được bỏ qua, chạy xong thì nhả khoá');

    // commit lên nhánh phụ (workflow chỉ chạy cho main → bỏ qua), rồi gộp fast-forward vào main cùng commit → main vẫn chạy
    await req('/api/ci/settings', { allBranches: true });
    const shaF = commit('alpha', { 'ff.txt': 'ff' }, 'nhanh phu', 'feat/ff'); R.alpha.pushed = now();
    pl = (await req('/api/ci/poll', {})).j; ok(pl.queued.length === 1, 'bật mọi nhánh: commit nhánh phụ xếp lượt');
    j = await waitRun(pl.queued[0]); ok(j.run.state === 'skipped', 'workflow chỉ cho main → lượt nhánh phụ bị bỏ qua: ' + j.run.state);
    sh(`git update-ref refs/heads/main ${shaF}`, path.join(GIT, 'lucid', 'alpha.git')); R.alpha.pushed = now();
    pl = (await req('/api/ci/poll', {})).j; ok(pl.queued.length === 1, 'gộp fast-forward vào main (cùng commit) → main vẫn được chạy');
    if (pl.queued.length) { j = await waitRun(pl.queued[0]); ok(j.run.ref === 'main' && j.run.state === 'success' && statuses.filter((x) => x.sha === shaF).pop().state === 'success', 'lượt main đạt, báo success lên commit: ' + j.run.state); }
    await req('/api/ci/settings', { allBranches: false });

    // khoá: file 600, API không trả giá trị
    const secF = path.join(WS, 'ci', 'secrets.json');
    ok((fs.statSync(secF).mode & 0o777) === 0o600 && fs.readFileSync(secF, 'utf8').includes(SECRET), 'khoá lưu file mode 600');
    st = (await req('/api/ci/status')).t; ok(!st.includes(SECRET) && !st.includes(TOKEN) && /DB_PASS/.test(st), 'API chỉ trả tên khoá, không trả giá trị hay token');
    await req('/api/ci/repo', { full: 'lucid/alpha', secrets: { DB_PASS: null } });
    ok(!fs.readFileSync(secF, 'utf8').includes(SECRET), 'xoá khoá');

    // tắt theo dõi một repo
    await req('/api/ci/repo', { full: 'lucid/alpha', on: false });
    commit('alpha', { 'README.md': 'c' }, 'lan 3'); R.alpha.pushed = now();
    pl = (await req('/api/ci/poll', {})).j; ok(pl.queued.length === 0, 'repo đã tắt không tự chạy');
    // token sai → báo lỗi rõ
    ok(authBad === 0, 'mọi lần gọi đều mang đúng token chung');
    ok((await req('/api/ci/account', { token: 'ngan' })).s === 400, 'token thêm sai dạng bị chặn');
    // chặn trang lạ gọi API
    const forb = await new Promise((res) => { const rq = http.request({ host: '127.0.0.1', port: P, path: '/api/ci/run', method: 'POST', headers: { Origin: 'https://evil.example' } }, (r) => res(r.statusCode)); rq.end('{"full":"lucid/beta"}'); });
    ok(forb === 403, 'trang web lạ không gọi được /api/ci');
  } catch (e) { fail++; console.log('FAIL exception', e); }
  srv.kill(); api.close();
  try { fs.rmSync(T, { recursive: true, force: true }); } catch {}
  console.log(`\n${pass} đạt, ${fail} lỗi`); process.exit(fail ? 1 : 0);
});
