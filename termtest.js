// Test S Terminal (socinterminal.js): chạy lệnh, giữ thư mục sau cd, output dần, gửi chữ vào lệnh đang chờ, dừng lệnh,
// phiên, lệnh nhanh, lệnh AI (terminal_run luôn hỏi, không qua cổng MCP), và server.js nối đúng (trang, menu, ứng dụng). Không cần mạng.
const PORT = require('./testport.js');
const { spawn } = require('child_process'); const http = require('http'); const fs = require('fs'); const os = require('os'); const path = require('path');
const term = require('./socinterminal.js'); const C = term.core;
let pass = 0, fail = 0; const ok = (c, m) => { c ? pass++ : (fail++, console.log('FAIL', m)); if (c) console.log('ok  ', m); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// realpath: trên macOS os.tmpdir() là /var/folders/… còn pwd trả /private/var/folders/…
const T = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'shubterm-'))); const WS = path.join(T, 'ws'); fs.mkdirSync(WS);

// ---------- lõi ----------
{
  const t = C.takeCwd(`hi\nthere\n\n${C.MARK}/tmp/x\n`);
  ok(t.out === 'hi\nthere\n' && t.cwd === '/tmp/x', 'tách dấu thư mục khỏi output');
  ok(C.takeCwd('không có dấu').cwd === '', 'không có dấu thì giữ nguyên');
  ok(C.crFold('10%\r50%\r100%\nxong') === '100%\nxong', 'thanh tiến độ (\\r) chỉ giữ phần cuối');
  ok(C.stripAnsi('\x1b[31mđỏ\x1b[0m') === 'đỏ', 'bỏ mã màu ANSI');
  ok(C.capOut('x'.repeat(1000), 100).length < 200, 'cắt output dài');
  const q = C.cleanQuick([{ label: 'A', cmd: 'ls' }, { label: '', cmd: 'x' }, { label: 'B' }, null]);
  ok(q.length === 1 && q[0].group === 'Khác', 'lệnh nhanh: bỏ dòng thiếu tên/lệnh, nhóm mặc định');
}

// ---------- module (gọi thẳng) ----------
async function unit() {
  const reg = []; const res = () => { const r = { code: 0, data: null, writeHead(c) { r.code = c; }, end(s) { r.data = JSON.parse(s); } }; return r; };
  const json = (r, c, o) => { r.writeHead(c); r.end(JSON.stringify(o)); };
  let next = {}; const body = async () => next;
  const h = term({ WS, json, body, ai: { register: (d) => reg.push(...d) }, shell: '/bin/sh' });
  const call = async (p, b) => { next = b || {}; const r = res(); await h({ method: b ? 'POST' : 'GET' }, r, new URL('http://x' + p)); return r; };
  const st = (await call('/api/term/state')).data;
  ok(st.sessions.length === 1 && st.sessions[0].id === 'main' && st.quick.length >= 5, 'có phiên Chính và lệnh nhanh mặc định');

  let { done } = h.run('main', `cd ${T} && mkdir -p sub && cd sub && echo ở-đây`);
  let e = await done;
  ok(e.code === 0 && e.out.trim() === 'ở-đây' && !e.out.includes(C.MARK), 'chạy lệnh, output sạch');
  ok(h.sessions.get('main').cwd === path.join(T, 'sub'), 'cd trong lệnh được giữ cho lệnh sau');
  e = await h.run('main', 'pwd').done; ok(e.out.trim() === path.join(T, 'sub'), 'lệnh sau chạy ở thư mục mới');
  e = await h.run('main', 'cd ..').done; ok(h.sessions.get('main').cwd === T && e.code === 0, 'cd đơn giản xử lý không cần shell');
  e = await h.run('main', 'cd khong-co').done; ok(e.code === 1 && /không có thư mục/.test(e.out), 'cd sai báo lỗi');
  // thư mục đi qua symlink (giống /var → /private/var trên macOS): cwd lưu là đường dẫn thật, khớp pwd
  fs.symlinkSync(path.join(T, 'sub'), path.join(T, 'lienket'));
  e = await h.run('main', `cd ${path.join(T, 'lienket')}`).done; ok(h.sessions.get('main').cwd === path.join(T, 'sub'), 'cd qua symlink lưu đường dẫn thật');
  e = await h.run('main', 'pwd -P').done; ok(e.out.trim() === h.sessions.get('main').cwd, 'pwd khớp thư mục đã lưu');
  e = await h.run('main', `cd ${T}`).done;
  e = await h.run('main', 'echo lỗi >&2; exit 3').done; ok(e.code === 3 && e.out.includes('lỗi'), 'mã thoát và stderr');

  // lệnh chờ nhập: gửi chữ vào
  ({ done } = h.run('main', 'read x; echo "nhận $x"'));
  let busy = await call('/api/term/run', { id: 'main', cmd: 'ls' }); ok(busy.code === 409, 'phiên đang chạy thì không nhận lệnh mới');
  await sleep(150); await call('/api/term/input', { id: 'main', text: 'có' });
  e = await done; ok(/nhận có/.test(e.out), 'gửi chữ vào lệnh đang chờ nhập');

  // dừng
  ({ done } = h.run('main', 'sleep 30'));
  await sleep(150); await call('/api/term/stop', { id: 'main' });
  e = await done; ok(e.killed && !h.sessions.get('main').proc, 'bấm Dừng thì dừng lệnh');

  // poll theo phiên bản
  const s1 = (await call('/api/term/session?id=main&ver=-1')).data;
  ok(Array.isArray(s1.entries) && s1.entries.length >= 6, 'xem output phiên');
  ok((await call(`/api/term/session?id=main&ver=${s1.ver}`)).data.same, 'không đổi thì trả gọn');

  // phiên mới, đổi tên, đóng
  const n = (await call('/api/term/new', { from: 'main' })).data; ok(n.cwd === T, 'phiên mới cùng thư mục');
  ok((await call('/api/term/rename', { id: n.id, name: 'Server' })).data.name === 'Server', 'đổi tên phiên');
  ok((await call('/api/term/close', { id: 'main' })).code === 400, 'không đóng được phiên Chính');
  ok((await call('/api/term/cd', { id: n.id, dir: '~' })).data.cwd === fs.realpathSync(os.homedir()), 'đổi thư mục ~');
  // lệnh nhanh lưu và đọc lại khi khởi động lại
  await call('/api/term/quick', { quick: [{ group: 'Của tôi', label: 'Xem', cmd: 'ls -la' }] });
  const h2 = term({ WS, json, body, ai: null, shell: '/bin/sh' });
  next = {}; const r2 = res(); await h2({ method: 'GET' }, r2, new URL('http://x/api/term/state'));
  ok(r2.data.quick.length === 1 && r2.data.quick[0].cmd === 'ls -la' && r2.data.sessions.some((s) => s.name === 'Server'), 'lệnh nhanh và phiên lưu lại sau khởi động lại');
  await call('/api/term/close', { id: n.id });

  // lệnh AI
  const run = reg.find((d) => d.name === 'terminal_run'); const read = reg.find((d) => d.name === 'terminal_read');
  ok(run && run.access === 'files' && run.noAlways && run.gateway === false, 'terminal_run: luôn hỏi, không có "luôn cho phép", không qua cổng MCP');
  ok(read && read.access === 'read' && read.gateway === false, 'terminal_read chỉ đọc, không qua cổng MCP');
  const AI = require('./public/aicore.js');
  ok(AI.decide(run, { terminal_run: 'always' }) === 'ask', 'đặt "luôn cho phép" vẫn hỏi');
  let out = await run.run({ command: 'echo từ-ai', cwd: T });
  ok(/từ-ai/.test(out.text) && !out.isError && h.sessions.get('ai').entries.at(-1).by === 'ai', 'AI chạy lệnh ở phiên Socin AI');
  out = await run.run({ command: 'sudo ls' }); ok(out.isError && /sudo/.test(out.text), 'AI không chạy sudo');
  out = await run.run({ command: 'read x; echo "[$x]"' }); ok(/\[\]/.test(out.text), 'lệnh AI không treo khi chờ nhập (stdin đóng)');
  out = await run.run({ command: 'sleep 20', timeout: 5 }); ok(/dừng: quá 5 giây/.test(out.text), 'lệnh AI có giới hạn thời gian');
  const rd = await read.run({ session: 'ai', count: 2 }); ok(/sleep 20/.test(rd) && /dừng/.test(rd), 'AI đọc output gần đây');
}

// ---------- server.js ----------
const P = PORT();
const req = (p, o) => new Promise((res) => { const rq = http.request({ host: '127.0.0.1', port: P, path: p, method: o ? 'POST' : 'GET', headers: o ? { Origin: 'http://127.0.0.1:' + P } : {} }, (r) => { let d = ''; r.on('data', (x) => (d += x)); r.on('end', () => res({ s: r.statusCode, t: d, j: (() => { try { return JSON.parse(d || '{}'); } catch { return {}; } })() })); }); rq.end(o ? JSON.stringify(o) : undefined); });
const reqEvil = (p, o) => new Promise((res) => { const rq = http.request({ host: '127.0.0.1', port: P, path: p, method: 'POST', headers: { Origin: 'https://evil.example' } }, (r) => { r.resume(); r.on('end', () => res(r.statusCode)); }); rq.end(JSON.stringify(o)); });

(async () => {
  try { await unit(); } catch (e) { fail++; console.log('FAIL unit', e); }
  const WS2 = path.join(T, 'ws2');
  fs.writeFileSync(path.join(T, 'c.json'), JSON.stringify({ port: P, workspace: WS2, apps: [{ id: 'terminal', name: 'Terminal Socin', icon: '⌨️', type: 'launch', command: 'open -a "Terminal Socin"' }, { id: 'vps', name: 'S VPS', type: 'internal', path: '/vps.html' }] }));
  const srv = spawn('node', ['server.js'], { cwd: __dirname, env: { ...process.env, SHUB_CONFIG: path.join(T, 'c.json'), SHUB_NO_TIMER: '1', GITHUB_TOKEN: '' }, stdio: 'ignore' });
  await sleep(1000);
  try {
    ok((await req('/terminal.html')).s === 200 && (await req('/terminalui.js')).s === 200, 'trang S Terminal mở được');
    ok(/'terminal', 'S Terminal'/.test((await req('/studionav.js')).t), 'S Terminal có trong nhóm Công cụ ở thanh trái');
    const a = (await req('/api/apps')).j.apps.find((x) => x.id === 'terminal');
    ok(a && a.type === 'internal' && a.name === 'S Terminal', 'mục "Terminal Socin" cũ trong config chuyển sang S Terminal trong Studio');
    ok((await req('/api/term/state')).j.sessions.length >= 1, 'API S Terminal chạy trong server');
    ok((await reqEvil('/api/term/run', { id: 'main', cmd: 'touch /tmp/x' })) === 403, 'trang web lạ không gọi được lệnh terminal');
    await req('/api/term/run', { id: 'main', cmd: 'echo qua-server' }); await sleep(600);
    ok(/qua-server/.test(JSON.stringify((await req('/api/term/session?id=main&ver=-1')).j.entries)), 'chạy lệnh qua server');
    const pl = (await req('/api/plugins')).j; const p = pl && (pl.plugins || []).find((x) => x.id === 'terminal');
    ok(!pl.plugins || (p && p.tools.includes('terminal_run')), 'S Terminal có trong Thư viện plugin');
  } catch (e) { fail++; console.log('FAIL server', e); }
  srv.kill();
  fs.rmSync(T, { recursive: true, force: true });
  console.log(`\n${pass} đạt, ${fail} lỗi`); process.exit(fail ? 1 : 0);
})();
