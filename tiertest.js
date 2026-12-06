// Test điều phối 3 tầng: lõi thuần (public/tiercore.js), phạm vi sửa + CSDL chỉ đọc trong Socin Code,
// thợ phụ chạy trong worktree riêng (jcode giả), chạy song song, trả lại file ngoài phạm vi, gộp/bỏ. Không cần mạng, không cần model.
const { execSync } = require('child_process'); const fs = require('fs'); const os = require('os'); const path = require('path');
const T = require('./public/tiercore.js');
const K = require('./public/codecore.js');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'tier-')); const WS = path.join(TMP, 'ws'); const REPO = path.join(TMP, 'demo'); const BIN = path.join(TMP, 'bin');
let pass = 0, fail = 0; const ok = (c, m) => { c ? pass++ : (fail++, console.log('FAIL', m)); if (c) console.log('ok  ', m); };
const sh = (c, cwd = REPO) => execSync(c, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

(async () => {
  // ---------- phạm vi ----------
  ok(JSON.stringify(T.cleanScope('src/ui\n./src/api/**\n../x\n/etc\n\n*')) === '["src/ui","src/api/"]', 'phạm vi: chuẩn hoá, bỏ .., đường dẫn tuyệt đối, *');
  ok(T.inScope('src/ui/a.js', ['src/ui']) && T.inScope('src/ui', ['src/ui/']) && !T.inScope('src/uix/a.js', ['src/ui']) && !T.inScope('src/api/b.js', ['src/ui']) && T.inScope('x.js', []), 'phạm vi: khớp thư mục, không khớp tiền tố giả (src/uix), rỗng = cả dự án');
  ok(T.inScope('src/a.test.js', ['**/*.test.js']) && !T.inScope('src/a.js', ['**/*.test.js']), 'phạm vi dạng glob');
  ok(T.overlaps(T.cleanTasks([{ task: 'a', scope: ['src/ui'] }, { task: 'b', scope: ['src/api'] }])).length === 0 && T.overlaps(T.cleanTasks([{ task: 'a', scope: ['src'] }, { task: 'b', scope: ['src/api'] }])).length === 1 && T.overlaps(T.cleanTasks([{ task: 'a', scope: [] }, { task: 'b', scope: ['x'] }])).length === 1, 'gói song song: phát hiện phạm vi chồng nhau hoặc thiếu phạm vi');
  ok(T.cleanTasks(Array.from({ length: 9 }, (_, i) => ({ task: 't' + i, scope: ['d' + i] }))).length === 4, 'tối đa 4 thợ song song');

  // ---------- SQL chỉ đọc ----------
  const good = ['SELECT * FROM users LIMIT 5', 'select id, "comment", replace(name, \'a\', \'b\') from t;', 'WITH x AS (SELECT 1) SELECT * FROM x', 'EXPLAIN SELECT 1', 'PRAGMA table_info(users)', "SELECT 'drop table x; delete' AS s", 'SELECT * FROM settings -- update later'];
  const badq = ['DELETE FROM users', 'SELECT 1; DROP TABLE users', 'WITH d AS (DELETE FROM t RETURNING *) SELECT * FROM d', 'SELECT * INTO backup FROM users', 'UPDATE t SET a=1', 'PRAGMA journal_mode=WAL', 'EXPLAIN ANALYZE DELETE FROM t', "SELECT pg_read_file('/etc/passwd')", 'SELECT * FROM t FOR UPDATE', '\\copy t to x', 'ATTACH DATABASE "x" AS y', "SELECT set_config('a','b',false)", 'SELECT nextval(\'s\')', ''];
  ok(good.every((q) => T.readOnlySql(q).ok), 'SQL đọc hợp lệ được chạy (kể cả chữ "drop" trong chuỗi, cột tên comment, hàm replace)');
  const missed = badq.filter((q) => T.readOnlySql(q).ok); ok(!missed.length, 'chặn câu ghi, nhiều câu, CTE xoá, SELECT INTO, PRAGMA gán, hàm đọc file/đổi trạng thái: ' + missed.join(' | '));
  const pe = T.pgEnv('postgres://ro:p%40ss@db.local:6543/app?sslmode=require');
  ok(pe.PGUSER === 'ro' && pe.PGPASSWORD === 'p@ss' && pe.PGPORT === '6543' && pe.PGDATABASE === 'app' && pe.PGSSLMODE === 'require' && /default_transaction_read_only=on/.test(pe.PGOPTIONS), 'Postgres: mật khẩu qua biến môi trường, phiên mặc định chỉ đọc');
  ok(T.maskUrl('postgres://ro:secret@h/db') === 'postgres://ro:***@h/db', 'ẩn mật khẩu khi hiển thị');

  // ---------- kiểm định ----------
  const diff = ['diff --git a/src/a.js b/src/a.js', '--- a/src/a.js', '+++ b/src/a.js', '@@ -1,2 +1,4 @@', ' x', '+const key = "sk-ant-' + 'b'.repeat(30) + '";', '+const ok = process.env.API_KEY;', ' y', '+<<<<<<< HEAD',
    'diff --git a/.env b/.env', 'new file mode 100644', '--- /dev/null', '+++ b/.env', '@@ -0,0 +1 @@', '+X=1',
    'diff --git a/docs/x.md b/docs/x.md', '--- a/docs/x.md', '+++ b/docs/x.md', '@@ -1 +1 @@', '+password = "<your-password>"'].join('\n');
  const pf = T.parseDiff(diff);
  ok(pf.length === 3 && pf[0].added[0].line === 2 && pf[0].added[2].line === 5 && pf[1].status === 'added', 'đọc diff: file, dòng thêm, số dòng mới');
  const g = T.guard(pf, { scope: ['src'] });
  ok(!g.pass && g.findings.some((f) => /khoá API AI/.test(f.msg) && f.line === 2) && g.findings.some((f) => f.file === '.env' && /bí mật/.test(f.msg)) && g.findings.some((f) => /xung đột/.test(f.msg)) && g.findings.some((f) => f.file === 'docs/x.md' && /phạm vi/.test(f.msg)), 'kiểm định chặn: khoá lộ, file .env, dấu xung đột, ngoài phạm vi');
  ok(!g.findings.some((f) => f.line === 3) && !g.findings.some((f) => f.file === 'docs/x.md' && /mật khẩu/.test(f.msg)), 'không báo nhầm process.env và chỗ giữ chỗ <your-password>');
  ok(T.parseVerdict('KẾT LUẬN: CHƯA ĐẠT\n- a') === 'fail' && T.parseVerdict('Kết luận: Đạt') === 'pass' && T.parseVerdict('VERDICT: PASS') === 'pass' && T.parseVerdict('ừm') === '', 'đọc kết luận AI duyệt');
  const rc = T.reviewConfig({ review: { scope: ['src/ui'], ai_block: 'true' } });
  ok(rc.enabled && rc.ai && rc.aiBlock && rc.scope[0] === 'src/ui' && !T.reviewConfig({ review: { enabled: false } }).enabled, 'cấu hình review: trong .socin-ci.yml');
  // người rà thứ hai: Gemini rà bảo mật
  ok(/BẢO MẬT: SẠCH/.test(T.securityPrompt({ title: 't', files: ['a.js'], diff: 'd' })) && /DIFF:\nd/.test(T.securityPrompt({ diff: 'd' })), 'lời nhờ rà bảo mật có định dạng kết luận và diff');
  const s1 = T.parseSecurity('BẢO MẬT: 2 VẤN ĐỀ\n- [CAO] a.js:3: SQL ghép chuỗi\n- [THẤP] b.js:1: log token'); const s2 = T.parseSecurity('Bảo mật: sạch');
  ok(s1.count === 2 && s1.high === 1 && !s1.clean && s2.clean && T.parseSecurity('không rõ').count === null, 'đọc kết quả rà bảo mật');
  ok(/Bảo mật: 2 vấn đề/.test(T.statusLine({ block: 0, warn: 0 }, 'pass', s1)) && /Bảo mật: sạch/.test(T.statusLine({ block: 0, warn: 0 }, '', s2)) && !/Bảo mật/.test(T.statusLine({ block: 0, warn: 0 }, 'pass')), 'dòng trạng thái có kết quả bảo mật');
  ok(T.reviewConfig({}).security === null && T.reviewConfig({ review: { security: 'true' } }).security === true && T.reviewConfig({ review: { security: false } }).security === false, 'review.security trong .socin-ci.yml (bỏ trống = theo cài đặt Socin CI)');
  ok(/Rà bảo mật \(gemini-4-carbon\)/.test(T.commentMd({ g, ai: 'pass', aiText: '', ok: true, sec: s1, secText: 'BẢO MẬT: 2', secModel: 'gemini-4-carbon' })), 'bình luận PR có phần rà bảo mật');
  ok(T.statusLine({ block: 0, warn: 2 }, 'pass').length <= 139 && /CHƯA ĐẠT/.test(T.commentMd({ g, ai: 'fail', aiText: 'x', ok: false })), 'dòng trạng thái và bình luận PR');
  ok(K.allowed('plan', 'query') && K.needsAsk('edit', 'query'), 'db_query dùng được ở chế độ Kế hoạch nhưng luôn hỏi');

  // ---------- Socin Code: phạm vi + CSDL ----------
  fs.mkdirSync(path.join(REPO, 'src', 'ui'), { recursive: true }); fs.mkdirSync(path.join(REPO, 'src', 'api'), { recursive: true });
  fs.writeFileSync(path.join(REPO, 'src', 'ui', 'view.js'), 'module.exports = 1;\n');
  fs.writeFileSync(path.join(REPO, 'src', 'api', 'srv.js'), 'module.exports = 2;\n');
  fs.writeFileSync(path.join(REPO, '.gitignore'), 'node_modules\n');
  sh('git init -q -b main && git add -A && git -c user.email=a@b -c user.name=t commit -qm init');
  const code = require('./socincode.js')({ WS, json: () => {}, body: async () => ({}) });
  const w = code.addWorkspace(REPO, 'demo');
  const list = code.workspaces(); list[0].scope = T.cleanScope(['src/ui']); fs.writeFileSync(path.join(WS, 'socin-studio', 'code.json'), JSON.stringify({ workspaces: list }));
  let r = await code.callTool('edit_file', { path: 'src/api/srv.js', old_string: '2', new_string: '3' }, { ws: w.id, session: 's1', mode: 'edit' });
  ok(r.isError && /ngoài phạm vi/.test(r.text) && fs.readFileSync(path.join(REPO, 'src/api/srv.js'), 'utf8').includes('2'), 'Socin Code: sửa ngoài phạm vi của thư mục bị chặn');
  r = await code.callTool('edit_file', { path: 'src/ui/view.js', old_string: '1', new_string: '10' }, { ws: w.id, session: 's1', mode: 'edit' });
  ok(!r.isError, 'Socin Code: sửa trong phạm vi vẫn được');
  sh('git checkout -q -- .');
  ok(code.context(w.id).scope[0] === 'src/ui' && /Phạm vi được sửa: src\/ui/.test(K.contextText(code.context(w.id))), 'ngữ cảnh gửi agent có phạm vi');

  // CSDL SQLite (dùng sqlite3 nếu có, không thì node:sqlite)
  const dbf = path.join(TMP, 'app.db');
  execSync(`node --no-warnings -e "const {DatabaseSync}=require('node:sqlite');const d=new DatabaseSync(process.argv[1]);d.exec('CREATE TABLE users(id INTEGER, name TEXT); INSERT INTO users VALUES (1,\\'An\\'),(2,\\'Bình\\')')" ${dbf}`);
  r = await code.callTool('db_query', { sql: 'SELECT * FROM users' }, { ws: w.id, session: 's1', mode: 'plan', confirmed: true });
  ok(r.isError && /Chưa gắn/.test(r.text), 'db_query: chưa gắn CSDL thì báo');
  fs.writeFileSync(path.join(WS, 'socin-studio', 'code-db.json'), JSON.stringify({ [w.id]: { kind: 'sqlite', path: dbf } }));
  r = await code.callTool('db_query', { sql: 'SELECT * FROM users' }, { ws: w.id, session: 's1', mode: 'plan' });
  ok(r.isError && /đồng ý/.test(r.text), 'db_query: chưa đồng ý thì không chạy');
  r = await code.callTool('db_query', { sql: 'SELECT id, name FROM users ORDER BY id' }, { ws: w.id, session: 's1', mode: 'plan', confirmed: true });
  ok(!r.isError && /id\tname/.test(r.text) && /Bình/.test(r.text) && /\(2 dòng\)/.test(r.text), 'db_query: đọc được ở chế độ Kế hoạch sau khi người dùng đồng ý: ' + r.text.split('\n')[0]);
  r = await code.callTool('db_query', { sql: 'DELETE FROM users' }, { ws: w.id, session: 's1', mode: 'ask', confirmed: true });
  ok(r.isError && /Chỉ được SELECT/.test(r.text), 'db_query: câu xoá bị chặn trước khi chạy');
  r = await code.callTool('db_query', { sql: "SELECT * FROM users WHERE name = 'x'; DROP TABLE users" }, { ws: w.id, session: 's1', mode: 'ask', confirmed: true });
  ok(r.isError && /một câu/.test(r.text), 'db_query: hai câu bị chặn');
  const pvq = code.preview('db_query', { sql: 'SELECT 1' }, w.id);
  ok(pvq.kind === 'query' && /SQLite app\.db/.test(pvq.db), 'xem trước truy vấn để hỏi người dùng');

  // ---------- thợ phụ trong worktree riêng (jcode giả) ----------
  fs.mkdirSync(BIN, { recursive: true });
  // jcode giả: viết file theo dòng "WRITE:<đường dẫn>" trong lời giao việc, ở thư mục -C; ghi lại thư mục đã chạy
  fs.writeFileSync(path.join(BIN, 'jcode'), `#!/usr/bin/env node
const fs=require('fs'),path=require('path');const a=process.argv.slice(2);const dir=a[a.indexOf('-C')+1];const prompt=a[a.length-1];
fs.appendFileSync(${JSON.stringify(path.join(TMP, 'dirs.log'))}, dir+'\\n');
for (const m of prompt.matchAll(/WRITE:(\\S+)/g)) { const f=path.join(dir,m[1]); fs.mkdirSync(path.dirname(f),{recursive:true}); fs.writeFileSync(f,'// '+m[1]+'\\n'); }
setTimeout(()=>process.stdout.write(JSON.stringify({final_text:'Đã làm xong'})), 300);
`, { mode: 0o755 });
  const ai = { socinPing: async () => false, listModels: async () => null, llmStatus: async () => ({ ready: false, config: {} }) };
  const roles = require('./socinroles.js')({ WS, json: () => {}, body: async () => ({}), ai, fetchImpl: async () => ({ ok: true }), bins: { jcode: path.join(BIN, 'jcode'), codex: '' } });
  code.setDelegate(roles.delegate, roles.killDelegate);
  const ws2 = code.workspaces()[0];
  r = await code.callTool('delegate_task', { task: 'Làm giao diện WRITE:src/ui/new.js WRITE:src/api/hack.js', engine: 'jcode', scope: ['src/ui'], name: 'Giao diện' }, { ws: ws2.id, session: 's2', mode: 'ask', confirmed: true });
  const wid = (/id (t\w+)/.exec(r.text) || [])[1];
  const ran = fs.readFileSync(path.join(TMP, 'dirs.log'), 'utf8').trim().split('\n');
  ok(!r.isError && wid && ran[0] !== REPO && ran[0].includes('worktrees'), 'thợ jcode chạy trong worktree riêng, không phải thư mục dự án: ' + ran[0]);
  ok(/Đã trả lại 1 file sửa ngoài phạm vi/.test(r.text) && /src\/api\/hack\.js/.test(r.text) && !fs.existsSync(path.join(REPO, 'src/ui/new.js')) && !fs.existsSync(path.join(REPO, 'src/api/hack.js')), 'file ngoài phạm vi bị trả lại; thư mục dự án chưa đổi');
  ok(/PHẠM VI: chỉ được sửa\/tạo file trong: src\/ui/.test(T.scopeRule(['src/ui'])), 'lời giao việc ghi rõ phạm vi');
  const x = code.WT.get(ws2.id, wid);
  ok(x.state === 'ready' && x.files.join() === 'src/ui/new.js' && sh(`git show --name-only --format= ${x.branch}`) === 'src/ui/new.js', 'nhánh của thợ chỉ có file trong phạm vi: ' + x.branch);
  r = await code.callTool('list_workers', {}, { ws: ws2.id, session: 's2', mode: 'plan' });
  ok(new RegExp(wid).test(r.text) && /ready/.test(r.text), 'list_workers liệt kê việc chờ gộp');
  r = await code.callTool('list_workers', { id: wid }, { ws: ws2.id, session: 's2', mode: 'plan' });
  ok(/\+\/\/ src\/ui\/new\.js/.test(r.text), 'list_workers id: xem diff để kiểm định');
  r = await code.callTool('apply_worker', { id: wid, action: 'apply' }, { ws: ws2.id, session: 's2', mode: 'edit' });
  ok(r.isError && /đồng ý/.test(r.text), 'gộp việc của thợ luôn hỏi người dùng, kể cả chế độ Tự sửa file');
  const pvw = code.preview('apply_worker', { id: wid, action: 'apply' }, ws2.id);
  ok(pvw.kind === 'worker' && pvw.files[0] === 'src/ui/new.js' && /new\.js/.test(pvw.diff), 'xem trước khi gộp có diff');
  r = await code.callTool('apply_worker', { id: wid, action: 'apply' }, { ws: ws2.id, session: 's2', mode: 'ask', confirmed: true });
  ok(!r.isError && fs.existsSync(path.join(REPO, 'src/ui/new.js')) && !sh('git branch --list "socin/*"') && sh('git status --porcelain').includes('src/ui/new.js'), 'gộp: file vào thư mục dự án (chưa commit), dọn worktree và nhánh');
  sh('git add -A && git -c user.email=a@b -c user.name=t commit -qm "gop tho"');

  // song song: 2 gói, 2 worktree, chạy cùng lúc
  fs.writeFileSync(path.join(TMP, 'dirs.log'), '');
  const t0 = Date.now();
  r = await code.callTool('delegate_task', { engine: 'jcode', tasks: [{ name: 'Giao diện', task: 'WRITE:src/ui/p1.js', scope: ['src/ui'], engine: 'jcode' }, { name: 'Máy chủ', task: 'WRITE:src/api/p2.js', scope: ['src/api'], engine: 'jcode' }] }, { ws: ws2.id, session: 's3', mode: 'ask', confirmed: true });
  const dirs = fs.readFileSync(path.join(TMP, 'dirs.log'), 'utf8').trim().split('\n');
  ok(!r.isError && /2 thợ chạy song song · 2 xong/.test(r.text) && new Set(dirs).size === 2 && Date.now() - t0 < 2500, 'tasks: 2 thợ song song, mỗi thợ một worktree');
  const ready = code.WT.list(ws2.id).filter((y) => y.state === 'ready');
  ok(ready.length === 2 && ready.some((y) => y.files.join() === 'src/ui/p1.js') && ready.some((y) => y.files.join() === 'src/api/p2.js'), 'mỗi thợ một nhánh, đúng file trong phạm vi của mình');
  r = await code.callTool('delegate_task', { tasks: [{ task: 'a', scope: ['src'] }, { task: 'b', scope: ['src/api'] }] }, { ws: ws2.id, session: 's4', mode: 'ask', confirmed: true });
  ok(r.isError && /không chồng nhau/.test(r.text), 'gói song song chồng phạm vi bị từ chối');
  // gộp lần lượt hai gói không xung đột; gói thứ hai vẫn gộp được sau gói đầu
  for (const y of ready) { const a2 = code.WT.apply(ws2, y.id); ok(a2.ok, 'gộp ' + (y.name || y.id)); }
  ok(fs.existsSync(path.join(REPO, 'src/ui/p1.js')) && fs.existsSync(path.join(REPO, 'src/api/p2.js')), 'hai gói đều vào thư mục dự án');
  // chồng với thay đổi đang có: không đụng gì
  sh('git add -A && git -c user.email=a@b -c user.name=t commit -qm "song song"');
  r = await code.callTool('delegate_task', { task: 'WRITE:src/ui/view.js', engine: 'jcode', scope: ['src/ui'] }, { ws: ws2.id, session: 's5', mode: 'ask', confirmed: true });
  const wid2 = (/id (t\w+)/.exec(r.text) || [])[1];
  fs.writeFileSync(path.join(REPO, 'src/ui/view.js'), 'local change\n');
  const a3 = code.WT.apply(ws2, wid2);
  ok(!a3.ok && /chồng/.test(a3.text) && fs.readFileSync(path.join(REPO, 'src/ui/view.js'), 'utf8') === 'local change\n', 'gộp chồng với thay đổi chưa commit: báo, không ghi đè');
  const d3 = code.WT.discard(ws2, wid2);
  ok(d3.ok && !sh('git branch --list "socin/*"') && !sh('git worktree list').includes('worktrees/' + wid2), 'bỏ việc của thợ: xoá worktree và nhánh');

  // không phải repo git: thợ chạy thẳng, cảnh báo ngoài phạm vi
  const PLAIN = path.join(TMP, 'plain'); fs.mkdirSync(PLAIN);
  const wp = code.addWorkspace(PLAIN, 'plain');
  r = await code.callTool('delegate_task', { task: 'WRITE:a.js', engine: 'jcode' }, { ws: wp.id, session: 's6', mode: 'ask', confirmed: true });
  ok(!r.isError && fs.existsSync(path.join(PLAIN, 'a.js')) && !/Worktree riêng/.test(r.text), 'thư mục không phải repo: thợ chạy thẳng như cũ');

  console.log(`\n${pass} đạt, ${fail} lỗi`);
  fs.rmSync(TMP, { recursive: true, force: true });
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
