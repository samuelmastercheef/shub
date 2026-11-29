// Test nhóm agent (public/groupcore.js + socinflow.js): 4 chế độ Lần lượt, Song song, Làm – duyệt, Tranh luận,
// người tổng hợp / duyệt, lệnh lớn của agent chạy song song xếp hàng chờ duyệt, lệnh cho trợ lý chat, đường /api/flow/groups*.
// Model giả (ai.ask) trả lời theo tên agent trong ngữ cảnh. Không cần mạng.
const fs = require('fs'); const os = require('os'); const path = require('path'); const http = require('http');
const GC = require('./public/groupcore.js');
let pass = 0, fail = 0; const ok = (c, m) => { c ? pass++ : (fail++, console.log('FAIL', m)); if (c) console.log('ok  ', m); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---- lõi ----
let threw = ''; try { GC.cleanGroup({ name: 'X', mode: 'parallel', members: ['a'] }); } catch (e) { threw = e.message; }
ok(/ít nhất 2 agent/.test(threw), 'song song cần ít nhất 2 agent');
threw = ''; try { GC.cleanGroup({ name: 'X', mode: 'loop', members: ['a'] }); } catch (e) { threw = e.message; }
ok(/người duyệt/.test(threw) && GC.cleanGroup({ name: 'X', mode: 'loop', members: ['a'], judge: 'b' }).judge === 'b', 'làm – duyệt cần người duyệt (judge hoặc thành viên thứ hai)');
const g0 = GC.cleanGroup({ name: ' Viết bài ', mode: 'zzz', members: ['a', 'a', 'b', 'bad id!', 'c', 'd', 'e', 'f', 'g'], rounds: 99 });
ok(g0.mode === 'sequential' && g0.members.join() === 'a,b,c,d,e,f' && g0.rounds === 5 && g0.icon === '➡️', 'làm sạch nhóm: chế độ lạ → lần lượt, bỏ trùng / id hỏng, tối đa 6 agent, 5 vòng');
ok(GC.verdict('ĐẠT. Bài ổn').pass && GC.verdict('**ĐẠT**\nổn').pass && !GC.verdict('CHƯA ĐẠT\n- thiếu giá').pass && GC.verdict('CHƯA ĐẠT\n- thiếu giá').feedback === '- thiếu giá' && !GC.verdict('Không đạt').pass, 'đọc kết luận người duyệt');
const seqT = GC.memberTask({ ...g0, members: ['a', 'b'] }, 'Viết bài', { index: 1, prev: 'Bản nháp', prevName: 'Soạn' });
ok(/bước 2\/2/.test(seqT) && /Bản nháp/.test(seqT) && /\(Soạn\)/.test(seqT), 'lần lượt: bước sau nhận kết quả bước trước');
const deb = GC.memberTask({ name: 'N', mode: 'debate', members: ['a', 'b'], rounds: 3 }, 'Chọn A hay B', { round: 2, mine: 'Chọn A', others: [{ name: 'Bên B', text: 'Chọn B' }] });
ok(/Vòng 2\/3/.test(deb) && /\[Bên B\]\nChọn B/.test(deb) && /Phản biện/.test(deb), 'tranh luận: thấy ý của mình và của bên khác');
ok(/Chốt kết luận/.test(GC.mergeTask({ name: 'N', mode: 'debate' }, 't', [{ name: 'A', text: 'x' }])) && /Gộp thành/.test(GC.mergeTask({ name: 'N', mode: 'parallel' }, 't', [])), 'lời nhờ tổng hợp theo chế độ');
ok(GC.describe({ mode: 'loop', members: ['a', 'b'], judge: '', rounds: 3 }, (id) => id.toUpperCase()) === 'Làm – duyệt: A làm, B duyệt, tối đa 3 vòng', 'mô tả nhóm');

// ---- máy chủ với model giả ----
const T = fs.mkdtempSync(path.join(os.tmpdir(), 'shubgroup-')); const WS = path.join(T, 'ws');
const json = (res, code, o) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(o)); };
const body = (req) => new Promise((rs) => { let d = ''; req.on('data', (x) => (d += x)); req.on('end', () => { try { rs(JSON.parse(d || '{}')); } catch { rs({}); } }); });
const registered = []; const calls = []; let reviews = 0; const active = { n: 0, max: 0 };
const TOOLS = [{ name: 'hub_status', title: 'Trạng thái', access: 'read', description: 'x', inputSchema: { type: 'object' } }, { name: 'vps_backup', title: 'Sao lưu VPS', access: 'files', description: 'x', inputSchema: { type: 'object' } }];
const ai = {
  register: (d) => registered.push(...d),
  allTools: async () => TOOLS,
  policies: () => ({}),
  callTool: async (name) => { calls.push(name); return { text: name + ' ok' }; },
  ask: async ({ messages, context }) => {
    active.n++; active.max = Math.max(active.max, active.n); await sleep(30); active.n--;
    const who = (/Bạn là agent "([^"]+)"|Tên: ([^\n]+)|agent ([^\n.]+)/.exec(context) || [])[0] || '';
    const first = messages[0].content.find((c) => c.type === 'text').text; const last = messages[messages.length - 1];
    const name = ['Soạn', 'Biên tập', 'Duyệt', 'Lạc quan', 'Thận trọng', 'Sao lưu', 'Tổng hợp'].find((n) => context.includes(n)) || '?';
    if (name === 'Sao lưu') return last.content.some((c) => c.type === 'tool_result') ? { ok: true, content: [{ type: 'text', text: 'Đã sao lưu' }], engine: 'socin' } : { ok: true, content: [{ type: 'tool_use', id: 't' + Math.random(), name: 'vps_backup', input: {} }], engine: 'socin' };
    if (name === 'Duyệt') { reviews++; return { ok: true, content: [{ type: 'text', text: reviews >= 2 ? 'ĐẠT. Đủ giá và ưu đãi.' : 'CHƯA ĐẠT\n- thiếu giá' }], engine: 'socin' }; }
    if (name === 'Tổng hợp') return { ok: true, content: [{ type: 'text', text: 'KẾT LUẬN: ' + (first.match(/\[[^\]]+\]/g) || []).join(' ') }], engine: 'socin' };
    const tag = /góp ý/.test(first) ? 'bản sửa' : /Vòng 2/.test(first) ? 'ý cập nhật' : /Kết quả của bước trước/.test(first) ? 'đã biên tập' : 'bản đầu';
    void who; return { ok: true, content: [{ type: 'text', text: `${name}: ${tag}` }], engine: 'socin' };
  },
};
const flow = require('./socinflow.js')({ WS, json, body, ai, tickMs: 0 });

(async () => {
  const srv = http.createServer(async (req, res) => { const u = new URL(req.url, 'http://x'); if (!(await flow(req, res, u))) { res.writeHead(404); res.end(); } });
  await new Promise((rs) => srv.listen(0, '127.0.0.1', rs)); const base = `http://127.0.0.1:${srv.address().port}`;
  const get = (p) => fetch(base + p).then((x) => x.json());
  const post = (p, o) => fetch(base + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(o) }).then(async (x) => ({ status: x.status, ...(await x.json()) }));
  const until = async (id, want = ['done', 'error', 'stopped'], ms = 6000) => { for (let i = 0; i < ms / 50; i++) { const r = (await get('/api/flow/run?id=' + id)).run; if (want.includes(r.status)) return r; await sleep(50); } return (await get('/api/flow/run?id=' + id)).run; };

  const mk = async (name, role, mode = 'edit') => (await post('/api/flow/agents/save', { agent: { id: 'ag' + name.normalize('NFD').replace(/[^\w]/g, ''), name, role, mode, model: 'auto' } })).agent.id;
  const soan = await mk('Soạn', 'Soạn bài'); const bt = await mk('Biên tập', 'Sửa câu chữ'); const duyet = await mk('Duyệt', 'Chấm bài');
  const lq = await mk('Lạc quan', 'Nhìn mặt tốt'); const tt = await mk('Thận trọng', 'Nhìn rủi ro'); const th = await mk('Tổng hợp', 'Chốt kết luận'); const sl = await mk('Sao lưu', 'Sao lưu', 'full');

  let r = await post('/api/flow/groups/save', { group: { name: 'Dây chuyền', mode: 'sequential', members: [soan, bt] } });
  ok(r.ok && r.group.id && (await get('/api/flow/groups')).groups.length === 1, 'lưu nhóm');
  const seq = r.group;
  ok((await post('/api/flow/groups/save', { group: { name: 'Lỗi', mode: 'parallel', members: [soan, 'agkhongco'] } })).status === 400, 'agent không có thì không lưu được');
  let run = await until((await post('/api/flow/groups/run', { id: seq.id, task: 'Viết bài sofa' })).run.id);
  ok(run.status === 'done' && run.steps.length === 2 && run.result === 'Biên tập: đã biên tập' && run.kind === 'group' && run.groupId === seq.id, 'lần lượt: kết quả là bước cuối, bước 2 nhận bước 1');

  const par = (await post('/api/flow/groups/save', { group: { name: 'Hai góc nhìn', mode: 'parallel', members: [lq, tt], judge: th } })).group;
  active.max = 0; run = await until((await post('/api/flow/groups/run', { id: par.id, task: 'Có nên mở chi nhánh?' })).run.id);
  ok(run.status === 'done' && active.max >= 2 && /KẾT LUẬN: \[Lạc quan\] \[Thận trọng\]/.test(run.result) && run.steps.at(-1).name.includes('tổng hợp'), 'song song: chạy cùng lúc, người tổng hợp gộp');

  const parNoJudge = (await post('/api/flow/groups/save', { group: { name: 'Không tổng hợp', mode: 'parallel', members: [lq, tt] } })).group;
  run = await until((await post('/api/flow/groups/run', { id: parNoJudge.id, task: 'x' })).run.id);
  ok(run.status === 'done' && run.steps.at(-1).name === '🧩 Tổng hợp', 'không chọn người tổng hợp: dùng model chung (hoặc ghép nguyên khi không có model)');

  const loop = (await post('/api/flow/groups/save', { group: { name: 'Soạn – duyệt', mode: 'loop', members: [soan], judge: duyet, rounds: 3 } })).group;
  reviews = 0; run = await until((await post('/api/flow/groups/run', { id: loop.id, task: 'Bài bán sofa' })).run.id);
  ok(run.status === 'done' && run.loop.passed && run.loop.rounds === 2 && run.result === 'Soạn: bản sửa' && run.steps.length === 4, 'làm – duyệt: chưa đạt thì làm lại theo góp ý, đạt thì dừng');
  const loop1 = (await post('/api/flow/groups/save', { group: { name: 'Một vòng', mode: 'loop', members: [soan, duyet], rounds: 1 } })).group;
  reviews = -5; run = await until((await post('/api/flow/groups/run', { id: loop1.id, task: 'x' })).run.id);
  ok(run.status === 'done' && !run.loop.passed && /vẫn chưa đạt/.test(run.result), 'hết vòng mà chưa đạt: trả bản cuối kèm góp ý');

  const deb = (await post('/api/flow/groups/save', { group: { name: 'Tranh luận', mode: 'debate', members: [lq, tt], judge: th, rounds: 2 } })).group;
  run = await until((await post('/api/flow/groups/run', { id: deb.id, task: 'Chọn A hay B' })).run.id);
  ok(run.status === 'done' && run.steps.length === 5 && run.steps[2].out === 'Lạc quan: ý cập nhật' && /KẾT LUẬN/.test(run.result), 'tranh luận: 2 vòng, vòng 2 đọc ý nhau, rồi chốt');

  // lệnh lớn trong nhóm song song: xếp hàng chờ duyệt từng cái
  const sl2 = await mk('Sao lưu 2', 'Sao lưu', 'full');
  const bk = (await post('/api/flow/groups/save', { group: { name: 'Sao lưu kép', mode: 'parallel', members: [sl, sl2] } })).group;
  const rid = (await post('/api/flow/groups/run', { id: bk.id, task: 'sao lưu' })).run.id;
  let w = await until(rid, ['waiting']);
  ok(w.status === 'waiting' && /Sao lưu VPS/.test(w.pending.title), 'lệnh lớn của agent trong nhóm: chờ người dùng duyệt');
  await post('/api/flow/run/decide', { id: rid, decision: 'ok' }); await sleep(150);
  w = await until(rid, ['waiting', 'done']);
  ok(w.status === 'waiting', 'agent thứ hai chờ duyệt sau (xếp hàng, không đè nhau)');
  await post('/api/flow/run/decide', { id: rid, decision: 'no' });
  w = await until(rid);
  ok(w.status === 'done' && calls.filter((c) => c === 'vps_backup').length === 1, 'duyệt 1, từ chối 1: chỉ chạy đúng lệnh được duyệt');

  // lệnh cho trợ lý chat
  const tl = registered.find((t) => t.name === 'list_agent_groups'); const ta = registered.find((t) => t.name === 'ask_agent_group'); const tc = registered.find((t) => t.name === 'create_agent_group');
  ok(/Dây chuyền.*Lần lượt: 🤖 Soạn → 🤖 Biên tập|Dây chuyền.*Lần lượt: Soạn → Biên tập/.test(await tl.run()), 'list_agent_groups mô tả nhóm');
  const x = await ta.run({ group: 'dây chuyền', task: 'Viết bài' });
  ok(!x.isError && /Nhóm agent "Dây chuyền" chạy xong/.test(x.text) && x.run.kind === 'group', 'ask_agent_group theo tên (không dấu, hoa thường)');
  const c1 = await tc.run({ name: 'Nhóm mới', mode: 'debate', members: ['Lạc quan', 'Thận trọng'], judge: 'Tổng hợp', rounds: 3 }, { projectId: 'p1' });
  ok(!c1.isError && /Tranh luận: Lạc quan, Thận trọng, 3 vòng; tổng hợp: Tổng hợp/.test(c1.text), 'create_agent_group theo tên agent');
  ok((await tc.run({ name: 'Sai', mode: 'parallel', members: ['Lạc quan', 'Không có'] })).isError, 'create_agent_group: agent lạ bị từ chối');
  ok((await post('/api/flow/groups/delete', { id: seq.id })).ok && !(await get('/api/flow/groups')).groups.some((g) => g.id === seq.id), 'xoá nhóm');
  ok((await get('/api/flow/runs?group=' + par.id)).runs.length >= 1, 'lịch sử chạy lọc theo nhóm');

  srv.close(); fs.rmSync(T, { recursive: true, force: true });
  console.log(`\n${pass} đạt, ${fail} lỗi`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
