// Test trí nhớ về người dùng (public/memcore.js + socinmemory.js): nhóm, trùng lặp, chặn bí mật, ngữ cảnh gửi model,
// thư ký tự rút (giả), lệnh user_memory, đường /api/memory/*. Không cần mạng, không cần Ollama.
const fs = require('fs'); const os = require('os'); const path = require('path'); const http = require('http');
const M = require('./public/memcore.js'); const A = require('./public/aicore.js');
let pass = 0, fail = 0; const ok = (c, m) => { c ? pass++ : (fail++, console.log('FAIL', m)); if (c) console.log('ok  ', m); };
const U = (t) => ({ role: 'user', content: [{ type: 'text', text: t }] }); const AI = (t) => ({ role: 'assistant', content: [{ type: 'text', text: t }] });

let r = M.apply([], { action: 'add', cat: 'preference', text: '  Người dùng muốn  được gọi là anh ', by: 'user' });
ok(r.changed && r.items[0].text === 'Người dùng muốn được gọi là anh' && r.items[0].cat === 'preference', 'thêm: gọn khoảng trắng, đúng nhóm');
let items = r.items;
r = M.apply(items, { action: 'add', text: 'người dùng muốn được gọi là Anh', by: 'auto' });
ok(!r.changed && r.note === 'Đã có trong trí nhớ', 'trùng (không dấu, hoa thường) thì bỏ qua');
r = M.apply(items, { action: 'add', text: 'Người dùng muốn được gọi là anh và trả lời ngắn gọn', by: 'ai' });
ok(r.changed && r.items.length === 1 && /ngắn gọn/.test(r.items[0].text), 'điều mới đầy đủ hơn: cập nhật điều cũ, không nhân đôi');
ok(!M.apply(items, { action: 'add', text: 'Người dùng muốn được gọi là anh, luôn luôn như vậy', by: 'auto' }).changed, 'tự rút không ghi đè điều người dùng tự thêm');
for (const t of ['Mật khẩu Gmail là abc123', 'api key: sk-abcdefgh12345', 'Số thẻ 4111 1111 1111 1111', 'mã OTP 123456', 'token=ghp_xxxxxxxxxxxx'])
  if (M.apply([], { action: 'add', text: t }).changed) ok(false, 'lọt bí mật: ' + t);
ok(true, 'không lưu mật khẩu, khoá, số thẻ, OTP, token');
ok(M.apply([], { action: 'add', text: 'Người dùng muốn tiết kiệm token khi dùng Claude' }).changed, 'chữ "token" bình thường vẫn lưu được');
items = M.apply(items, { action: 'add', cat: 'context', text: 'Người dùng đang làm Socin Studio cho shop nội thất', by: 'auto' }).items;
const id = items[0].id;
ok(M.apply(items, { action: 'pin', id }).items[0].pinned === true, 'ghim');
ok(M.apply(items, { action: 'update', id, text: 'Người dùng đang làm Socin Studio', by: 'user' }).items[0].by === 'user', 'sửa tay đổi thành "Bạn thêm"');
ok(M.apply(items, { action: 'remove', id }).items.length === 1, 'quên');
const many = Array.from({ length: M.LIMITS.items }, (_, i) => ({ id: 'x' + i, text: 'điều số ' + i + ' về chủ đề ' + 'abcdefghij'[i % 10] + i, at: i + 1, by: 'auto', cat: 'fact', pinned: i === 0 }));
const full = M.apply(many, { action: 'add', text: 'Một điều hoàn toàn mới lạ' });
ok(full.items.length === M.LIMITS.items && full.items.some((m) => m.id === 'x0') && !full.items.some((m) => m.id === 'x1'), 'đầy: bỏ điều cũ nhất chưa ghim');

const st = { on: true, items: [{ id: 'a', cat: 'fact', text: 'Kho hàng ở Bình Dương', at: 1 }, { id: 'b', cat: 'preference', text: 'Trả lời ngắn gọn', at: 2 }, { id: 'c', cat: 'context', text: 'Đang chạy quảng cáo TikTok', at: 3, pinned: true }] };
const ctx = M.contextText(st, 'kho hàng còn bao nhiêu');
ok(/Về người dùng/.test(ctx) && ctx.indexOf('TikTok') < ctx.indexOf('Kho hàng') && ctx.indexOf('Kho hàng') < ctx.indexOf('ngắn gọn'), 'ngữ cảnh: điều ghim trước, rồi điều khớp câu hỏi');
ok(M.contextText({ ...st, on: false }, 'x') === '' && M.contextText({ items: [] }, 'x') === '', 'tắt / trống: không gửi gì');
const bigSt = { items: Array.from({ length: 100 }, (_, i) => ({ id: 'i' + i, text: 'Một điều khá dài để thử giới hạn số chữ gửi model mỗi lượt ' + i, at: i })) };
ok(M.contextText(bigSt, '', true).length < M.LIMITS.smallChars + 200 && /còn \d+ điều/.test(M.contextText(bigSt, '')), 'giới hạn số chữ (bản gọn cho model trên máy)');

ok(M.parseOps('<think>hmm</think>```json\n{"ops":[{"action":"add","cat":"profile","text":"Người dùng là chủ shop"},{"action":"remove","id":"a"},{"action":"x"},{"action":"add"}]}\n```').length === 2, 'đọc JSON thư ký: bỏ <think>, ```json, thao tác hỏng');
ok(M.parseOps('không có gì').length === 0 && M.parseOps('{"ops":[]}').length === 0, 'thư ký không trả JSON: không làm gì');
ok(/Hội thoại:\nNgười dùng: gọi tôi là anh/.test(M.extractPrompt([U('gọi tôi là anh'), AI('Dạ')], [])) && /TUYỆT ĐỐI không ghi mật khẩu/.test(M.extractPrompt([], [])), 'lời nhờ thư ký có hội thoại và luật cấm bí mật');
ok(!M.dueExtract([U('a'), AI('b'), U('c')], 0) && M.dueExtract([U('a'), AI('b'), U('c'), AI('d'), U('e')], 0) && !M.dueExtract([U('a'), AI('b'), U('c'), AI('d'), U('e')], 2), 'rút sau mỗi 3 câu hỏi mới');
ok(A.cleanChats([{ id: 'c', title: 't', messages: [U('a'), AI('b')], memAt: 2 }])[0].memAt === 2, 'cleanChats giữ mốc rút trí nhớ của chat');

// ---- máy chủ ----
const T = fs.mkdtempSync(path.join(os.tmpdir(), 'shubmem-')); const WS = path.join(T, 'ws');
const json = (res, code, o) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(o)); };
const body = (req) => new Promise((rs) => { let d = ''; req.on('data', (x) => (d += x)); req.on('end', () => { try { rs(JSON.parse(d || '{}')); } catch { rs({}); } }); });
const registered = []; const fakeAi = { register: (defs) => registered.push(...defs) };
let clerkReply = '{"ops":[{"action":"add","cat":"profile","text":"Người dùng là chủ shop nội thất ở Đà Nẵng"},{"action":"add","cat":"fact","text":"Mật khẩu shop là 123"}]}'; let clerkSeen = null;
const roles = { ask: async (o) => { clerkSeen = o; return clerkReply === null ? { ok: false, error: 'Chưa có model' } : { ok: true, content: [{ type: 'text', text: clerkReply }], engine: 'device' }; } };
const mem = require('./socinmemory.js')({ WS, json, body, ai: fakeAi, roles });

(async () => {
  const srv = http.createServer(async (req, res) => { const u = new URL(req.url, 'http://x'); if (!(await mem(req, res, u))) { res.writeHead(404); res.end(); } });
  await new Promise((rs) => srv.listen(0, '127.0.0.1', rs)); const base = `http://127.0.0.1:${srv.address().port}`;
  const get = (p) => fetch(base + p).then((x) => x.json());
  const post = (p, o) => fetch(base + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(o) }).then(async (x) => ({ status: x.status, ...(await x.json()) }));

  let s = await get('/api/memory');
  ok(s.on && s.auto && s.items.length === 0 && s.cats.profile, 'mặc định: bật, tự rút, trống');
  let x = await post('/api/memory/op', { action: 'add', cat: 'preference', text: 'Trả lời bằng tiếng Việt, ngắn gọn' });
  ok(x.ok && x.items.length === 1 && x.items[0].by === 'user', 'người dùng thêm');
  x = await post('/api/memory/op', { action: 'add', text: 'password: hunter2' });
  ok(!x.ok && /Không lưu mật khẩu/.test(x.note), 'máy chủ chặn bí mật');
  x = await post('/api/memory/extract', { messages: [U('Mình là chủ shop nội thất ở Đà Nẵng, mật khẩu shop là 123'), AI('Chào anh')], chatId: 'c1' });
  ok(x.ok && x.applied.length === 1 && /Đà Nẵng/.test(x.applied[0].text), 'thư ký tự rút: lưu điều hợp lệ, bỏ điều có mật khẩu');
  ok(clerkSeen.role === 'clerk' && /chủ shop nội thất/.test(clerkSeen.messages[0].content[0].text), 'gọi đúng vai thư ký kèm hội thoại');
  s = await get('/api/memory');
  ok(s.items.find((m) => m.by === 'auto').chatId === 'c1', 'điều tự rút nhớ cuộc trò chuyện nguồn');
  clerkReply = null; x = await post('/api/memory/extract', { messages: [U('hi')] });
  ok(!x.ok && x.applied.length === 0, 'không có thư ký: bỏ qua, không lỗi');
  const ctx = await get('/api/memory/context?q=shop&budget=small');
  ok(/Đà Nẵng/.test(ctx.text) && /tiếng Việt/.test(ctx.text), 'đoạn ngữ cảnh cho model');
  await post('/api/memory/settings', { auto: false });
  clerkReply = '{"ops":[{"action":"add","text":"x mới"}]}'; x = await post('/api/memory/extract', { messages: [U('hi')] });
  ok(x.skipped === 'off' && (await get('/api/memory')).items.length === 2, 'tắt tự rút: thư ký không chạy');
  await post('/api/memory/settings', { on: false });
  ok((await get('/api/memory/context?q=x')).text === '', 'tắt trí nhớ: không gửi kèm');
  const tool = registered.find((t) => t.name === 'user_memory');
  ok(tool && tool.access === 'edit' && (await tool.run({ action: 'add', text: 'abc' }, {})).isError, 'lệnh user_memory: tắt trí nhớ thì báo');
  await post('/api/memory/settings', { on: true });
  const t1 = await tool.run({ action: 'add', cat: 'context', text: 'Người dùng đang chuẩn bị khai trương chi nhánh mới' }, { chatId: 'c2' });
  ok(!t1.isError && t1.meta.userMemory.action === 'add', 'trợ lý ghi khi người dùng nhờ "nhớ giúp"');
  const list = await tool.run({ action: 'list' }, {});
  ok(/khai trương/.test(list.text) && /\[Đang làm\]/.test(list.text), 'trợ lý xem danh sách kèm nhóm');
  const idd = (await get('/api/memory')).items[0].id;
  ok((await post('/api/memory/op', { action: 'remove', id: idd })).items.length === 2 && (await post('/api/memory/op', { action: 'remove', id: 'khong-co' })).status === 400, 'quên theo id; id lạ báo lỗi');
  ok((await post('/api/memory/clear', {})).items.length === 0, 'quên hết');
  ok(JSON.parse(fs.readFileSync(path.join(WS, 'socin-studio', 'memory.json'), 'utf8')).on === true, 'lưu ở máy: socin-studio/memory.json');

  srv.close(); fs.rmSync(T, { recursive: true, force: true });
  console.log(`\n${pass} đạt, ${fail} lỗi`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
