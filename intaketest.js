// Test Lễ tân (public/intakecore.js + socinintake.js + đường Máy trạm trong station.js): phân loại bằng luật, đọc JSON model,
// chọn nơi nhận việc, chọn model đang nạp sẵn, /api/intake/*, lệnh studio_intake, Máy trạm đi qua lễ tân + vai Điều phối.
// Không cần mạng, không cần Ollama (Ollama giả).
const fs = require('fs'); const os = require('os'); const path = require('path'); const http = require('http');
const I = require('./public/intakecore.js');
let pass = 0, fail = 0; const ok = (c, m) => { c ? pass++ : (fail++, console.log('FAIL', m)); if (c) console.log('ok  ', m); };

// ---- luật từ khoá ----
const rc = (t, ag) => I.ruleClassify(t, ag);
ok(rc('cảm ơn nhé').cat === 'hello' && rc('ok').cat === 'hello', 'chào / cảm ơn → Chào hỏi');
ok(rc('Sửa lỗi TypeError trong file server.js giúp mình').cat === 'code', 'lỗi mã → Code');
ok(rc('Dựng 3D tủ áo 2m4 trong S Draw').cat === 'design', 'S Draw → Thiết kế');
ok(rc('Tạo ảnh bìa cho video mới').cat === 'media', 'tạo ảnh → Ảnh / video');
ok(rc('Viết bài đăng Facebook giới thiệu sản phẩm').cat === 'content', 'bài đăng → Nội dung');
ok(rc('Tóm tắt đoạn này: abc').cat === 'quick' && rc('Tóm tắt đoạn này: abc').difficulty === 1, 'tóm tắt → Việc nhỏ, dễ');
ok(rc('Tại sao trời xanh?').cat === 'chat' && rc('Tại sao trời xanh?').difficulty === 2, 'câu hỏi cần hiểu biết → Hỏi đáp, độ khó 2');
ok(rc('Lập kế hoạch nâng cấp toàn bộ hệ thống Socin').difficulty === 3, 'kế hoạch toàn bộ → độ khó 3');
ok(rc('Mật khẩu email của tôi là abc, lưu giúp').private && rc('chỉ chạy trên máy thôi nhé').private && !rc('Viết bài về bảo mật').private, 'nhận ra dữ liệu riêng tư');
ok(rc('Nhờ Kế toán làm báo cáo tháng', [{ id: 'a1', name: 'Kế toán', role: 'sổ sách' }]).agent === 'Kế toán', 'tên agent trong tin → khớp agent');

// ---- đọc JSON model ----
const ags = [{ id: 'a1', name: 'Kế toán', role: 'sổ sách' }];
const p1 = I.parseTicket('<think>x</think>```json\n{"cat":"code","difficulty":3,"private":false,"web":false,"summary":"Sửa đăng nhập","steps":["đọc auth.js","sửa","chạy test"],"agent":"Kế toán"}\n```', ags);
ok(p1 && p1.cat === 'code' && p1.difficulty === 3 && p1.steps.length === 3 && p1.agent === 'Kế toán', 'đọc JSON: bỏ <think>, ```json');
ok(I.parseTicket('{"cat":"bay","difficulty":1}') === null && I.parseTicket('không phải json') === null, 'loại lạ / không JSON → null');
ok(I.parseTicket('{"cat":"chat","difficulty":9,"agent":"Ma"}', ags).difficulty === 2 && I.parseTicket('{"cat":"chat","difficulty":1,"agent":"Ma"}', ags).agent === '', 'độ khó sai → 2, agent không có thật → rỗng');
ok(I.merge({ cat: 'chat', difficulty: 1, private: false, web: false, summary: '', steps: [], agent: '' }, rc('mật khẩu là 123')).private, 'gộp: luật thấy riêng tư thì giữ cờ dù model bỏ sót');

// ---- chọn nơi nhận ----
const T = (o) => ({ cat: 'chat', difficulty: 1, private: false, web: false, summary: '', steps: [], agent: '', ...o });
const env = { linked: true, online: true, deviceReady: true, mode: 'auto', agents: ags };
ok(I.route(T({ cat: 'hello' }), env).target === 'device', 'chào hỏi → model trên máy');
ok(I.route(T({ cat: 'quick' }), env).target === 'device', 'tóm tắt/dịch dễ → model trên máy');
ok(I.route(T({ cat: 'chat', difficulty: 1 }), env).target === 'socin', 'hỏi kiến thức (kể cả dễ) → Claude, model nhỏ dễ bịa');
ok(I.route(T({ cat: 'quick' }), env, { localEasy: false }).target === 'socin', 'tắt "việc dễ cho máy" → Claude');
ok(I.route(T({ cat: 'code', difficulty: 3 }), env).target === 'socin' && I.route(T({ cat: 'code', difficulty: 3 }), env).suggest === 'code', 'code khó → Claude + gợi ý Socin Code');
ok(I.route(T({ cat: 'plan', difficulty: 3 }), env).target === 'thread', 'việc lớn → tự mở luồng riêng');
ok(I.route(T({ cat: 'plan', difficulty: 3 }), env, { autoThread: false }).suggest === 'thread' && I.route(T({ cat: 'plan', difficulty: 3 }), env, { autoThread: false }).target === 'socin', 'tắt tự mở luồng → chỉ gợi ý, giao Claude');
const mp = I.route(T({ cat: 'content', difficulty: 2, parts: ['Viết bài Facebook về tủ áo', 'Viết kịch bản TikTok về bàn ăn'] }), env);
ok(mp.target === 'thread' && mp.tasks.length === 2 && /2 luồng song song/.test(I.badge(T({ cat: 'content', difficulty: 2 }), mp)), 'nhiều việc độc lập → mỗi việc một luồng song song');
ok(I.route(T({ cat: 'code', difficulty: 3 }), env).target === 'socin', 'code lớn không tách luồng (để Socin Code)');
ok(I.route(T({ cat: 'plan', difficulty: 3, private: true }), env).target === 'device', 'riêng tư không tách luồng');
ok(I.route(T({ cat: 'plan', difficulty: 3 }), { ...env, threads: false }).target === 'socin', 'nơi không có luồng (Máy trạm) → không tách');
ok(I.parseTicket('{"cat":"content","difficulty":2,"parts":["Viết bài Facebook về tủ áo","Viết kịch bản TikTok bàn ăn","x"]}').parts.length === 2 && I.parseTicket('{"cat":"content","difficulty":2,"parts":["Viết bài Facebook về tủ áo"]}').parts.length === 0, 'đọc parts: bỏ việc quá ngắn, một việc thì rỗng');
ok(I.route(T({ cat: 'code', private: true, difficulty: 2 }), env).target === 'device', 'riêng tư → chỉ trên máy');
ok(I.route(T({ cat: 'code', private: true }), { ...env, deviceReady: false }).warn === true, 'riêng tư mà máy chưa có model → báo, vẫn như cũ');
ok(I.route(T({ cat: 'quick' }), { ...env, hasImages: true }).target === 'socin', 'có ảnh → Claude');
ok(I.route(T({ cat: 'quick', web: true }), env).target === 'socin', 'cần tin mới → Claude');
ok(I.route(T({ agent: 'Kế toán' }), env).target === 'agent' && I.route(T({ agent: 'Kế toán' }), env).agent.id === 'a1', 'khớp agent → agent');
ok(I.route(T({ cat: 'chat', difficulty: 2 }), { ...env, online: false }).target === 'device', 'mất mạng → model trên máy');
ok(I.route(T({ cat: 'chat', difficulty: 2 }), { ...env, mode: 'local' }).target === 'device', 'chế độ Trên máy được tôn trọng');
ok(I.route(T({ cat: 'quick' }), { ...env, mode: 'socin' }).target === 'socin', 'chế độ Chỉ AI Socin → không dùng máy');
ok(I.route(T(), { linked: false, deviceReady: false }).target === 'none', 'không có AI nào → none');
ok(I.route(T({ cat: 'design', difficulty: 2 }), env, { routes: { design: 'device' } }).target === 'device', 'bạn đặt loại chạy trên máy → theo cấu hình');
ok(/độ khó 3\/3/.test(I.noteFor(T({ cat: 'code', difficulty: 3, summary: 'x', steps: ['a', 'b'] }), { suggest: 'code' })) && /1\) a 2\) b/.test(I.noteFor(T({ cat: 'code', difficulty: 3, steps: ['a', 'b'] }))), 'phiếu gửi kèm: loại, độ khó, bước');
ok(I.badge(T({ cat: 'code', difficulty: 2 }), { target: 'socin' }) === '🧑‍💻 Code · độ khó 2 → AI Socin (Claude)', 'dòng hiển thị ngắn');

// ---- chọn model ----
ok(I.pickModel({}, ['qwen3.6:35b-a3b-coding', 'qwen3-coder:30b'], ['qwen3-coder:30b', 'qwen3.6:35b-a3b-coding']).model === 'qwen3-coder:30b', 'ưu tiên model Thư ký nếu đang nạp');
ok(I.pickModel({}, ['nomic-embed-text:latest', 'qwen3.6:35b-a3b-coding'], ['qwen3-coder:30b']).model === 'qwen3.6:35b-a3b-coding', 'không có Thư ký thì dùng model đang nạp khác (bỏ model nhúng)');
ok(I.pickModel({}, [], ['qwen3-coder:30b']).why === 'sẽ nạp khi cần' && I.pickModel({ model: 'llama3:8b' }, ['x'], []).model === 'llama3:8b', 'không model nào nạp / bạn tự chọn');
ok(I.quickOnly('ok') && I.quickOnly('/lệnh') && !I.quickOnly('Sửa lỗi đăng nhập giúp mình'), 'tin ngắn / lệnh gõ tắt: không gọi model');
ok(I.cleanConfig({ on: false, model: 'bad model!', routes: { code: 'device', x: 'socin', chat: 'auto' } }).routes.code === 'device' && !I.cleanConfig({ routes: { x: 'socin' } }).routes.x && I.cleanConfig({ model: 'bad model!' }).model === '', 'làm sạch cấu hình');
ok(I.stats([{ cat: 'code', target: 'socin', by: 'model', ms: 100 }, { cat: 'hello', target: 'device', by: 'rules' }]).avgMs === 100, 'thống kê phiếu');

// ---- server với Ollama giả ----
(async () => {
  const WS = fs.mkdtempSync(path.join(os.tmpdir(), 'intake-'));
  fs.mkdirSync(path.join(WS, 'socin-studio'), { recursive: true });
  fs.writeFileSync(path.join(WS, 'socin-studio', 'roles.json'), JSON.stringify({ device: { clerk: 'qwen3-coder:30b' } }));
  const seen = []; let reply = '{"cat":"code","difficulty":3,"private":false,"web":false,"summary":"Sửa lỗi đăng nhập","steps":["đọc auth.js","sửa","chạy test"],"agent":""}'; let psDown = false;
  const fakeFetch = async (url, opt = {}) => {
    seen.push({ url, body: opt.body ? JSON.parse(opt.body) : null });
    if (url.endsWith('/api/ps')) { if (psDown) throw new Error('ECONNREFUSED'); return { ok: true, json: async () => ({ models: [{ name: 'qwen3.6:35b-a3b-coding' }, { name: 'qwen3-coder:30b' }] }) }; }
    if (url.endsWith('/api/chat')) return { ok: true, json: async () => ({ message: { content: reply } }) };
    throw new Error('lạ ' + url);
  };
  const reg = [];
  const ai = { ollamaUrl: () => 'http://127.0.0.1:11434', machine: () => ({ numCtx: 65536 }), register: (d) => reg.push(...d), socinLinked: () => true };
  const json = (res, code, o) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(o)); };
  const body = (req) => new Promise((r) => { let b = ''; req.on('data', (d) => (b += d)); req.on('end', () => { try { r(JSON.parse(b || '{}')); } catch { r({}); } }); });
  const h = require('./socinintake.js')({ WS, json, body, ai, fetchImpl: fakeFetch });
  const srv = http.createServer(async (q, r) => { if (!(await h(q, r, new URL(q.url, 'http://x')))) json(r, 404, {}); });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const P = srv.address().port;
  const api = (p, o) => new Promise((res) => { const rq = http.request({ host: '127.0.0.1', port: P, path: p, method: o ? 'POST' : 'GET', headers: { 'content-type': 'application/json' } }, (x) => { let d = ''; x.on('data', (c) => (d += c)); x.on('end', () => res({ s: x.statusCode, j: JSON.parse(d || '{}') })); }); rq.end(o ? JSON.stringify(o) : undefined); });

  let st = (await api('/api/intake')).j;
  ok(st.config.on && st.model === 'qwen3-coder:30b' && st.why === 'đang nạp sẵn', 'GET: lễ tân dùng model Thư ký đang nạp sẵn');
  let x = (await api('/api/intake/classify', { text: 'Sửa lỗi đăng nhập trong repo social', linked: true, deviceReady: true, mode: 'auto' })).j;
  const call = seen.find((s) => s.url.endsWith('/api/chat'));
  ok(x.ticket.by === 'model' && x.ticket.cat === 'code' && x.route.target === 'socin' && x.route.suggest === 'code' && x.model === 'qwen3-coder:30b', 'phân loại bằng model: Code khó → Claude + gợi ý Socin Code');
  ok(call.body.format === 'json' && call.body.think === false && call.body.options.num_ctx === 65536 && call.body.options.temperature === 0 && call.body.model === 'qwen3-coder:30b', 'gọi Ollama: JSON, tắt think, cùng num_ctx (không nạp lại model)');
  ok(/Phiếu lễ tân/.test(x.note) && /đọc auth\.js/.test(x.note), 'trả phiếu gửi kèm ngữ cảnh');
  seen.length = 0;
  x = (await api('/api/intake/classify', { text: 'ok', linked: true, deviceReady: true })).j;
  ok(!seen.some((s) => s.url.endsWith('/api/chat')) && x.ticket.by === 'rules' && x.route.target === 'device', 'tin ngắn: không gọi model, chào hỏi → máy');
  reply = 'xin lỗi tôi không hiểu';
  x = (await api('/api/intake/classify', { text: 'Viết bài đăng Facebook giới thiệu tủ áo', linked: true, deviceReady: true })).j;
  ok(x.ticket.by === 'rules' && x.ticket.cat === 'content' && /sai mẫu/.test(x.error), 'model trả sai mẫu → dùng luật, không chặn');
  psDown = true; reply = '{}';
  fs.writeFileSync(path.join(WS, 'socin-studio', 'roles.json'), '{}');
  x = (await api('/api/intake/classify', { text: 'Tóm tắt giúp đoạn văn sau đây nhé', linked: true, deviceReady: false })).j;
  ok(x.ticket.by === 'rules' && x.route.target === 'socin', 'Ollama tắt: phân loại bằng luật, giao AI Socin');
  ok((await api('/api/intake/config', { on: false, localEasy: false })).j.config.on === false, 'tắt lễ tân');
  ok((await api('/api/intake/config', { model: 'tên sai!' })).s === 400, 'tên model sai bị từ chối');
  x = (await api('/api/intake/classify', { text: 'Sửa lỗi đăng nhập trong repo social', linked: true, deviceReady: true })).j;
  ok(x.on === false && x.ticket.by === 'rules', 'tắt: không gọi model, chat chạy như cũ');
  const lg = (await api('/api/intake/log')).j;
  ok(lg.log.length >= 4 && lg.stats.total >= 4 && lg.log.every((e) => e.text.length <= 160), 'nhật ký phiếu: chỉ giữ 160 ký tự đầu');
  ok(reg.some((d) => d.name === 'studio_intake' && d.access === 'read'), 'lệnh studio_intake (chỉ đọc) cho AI ngoài qua MCP');
  await api('/api/intake/config', { on: true }); psDown = false; reply = '{"cat":"plan","difficulty":3,"summary":"Kế hoạch","steps":["a"]}';
  const tr = await reg.find((d) => d.name === 'studio_intake').run({ text: 'Lập kế hoạch tích hợp kho dữ liệu chung' });
  ok(/Việc lớn · độ khó 3 → Luồng riêng/.test(tr.text) && /Lý do/.test(tr.text), 'studio_intake trả loại, độ khó, lý do');
  srv.close();

  // ---- Máy trạm: qua lễ tân, việc cho Claude đi vai Điều phối (roles.ask lead), không đi thẳng Ollama ----
  const station = require('./station.js');
  const SW = fs.mkdtempSync(path.join(os.tmpdir(), 'intake-st-'));
  const asks = [], leads = [];
  const sai = { allTools: async () => [], projects: () => [], llmStatus: async () => ({ ready: true, config: { model: 'q' } }), llmMode: () => 'auto', socinLinked: () => true,
    ask: async (o) => { asks.push(o); return { ok: true, content: [{ type: 'text', text: 'máy trả lời' }] }; }, callTool: async () => ({ text: '' }) };
  const code = { workspaces: () => [{ id: 'w1', name: 'social', path: '/tmp/social' }], context: () => ({ workspace: { id: 'w1', name: 'social', path: '/tmp/s' }, platform: 't', git: null, tree: [], memory: null }), TOOLS: [], preview: () => ({}), callTool: async () => ({ text: '' }) };
  const sh = station({ WS: SW, cfg: {}, json, body, ai: sai, code, autoStart: false });
  let target = 'socin';
  sh.setRouting({ roles: { ask: async (o) => { leads.push(o); return { ok: true, content: [{ type: 'text', text: 'Claude trả lời' }] }; } },
    intake: { classify: async () => ({ on: true, route: { target, reason: 'r' }, note: 'Phiếu lễ tân: loại Hỏi đáp', badge: '💬 Hỏi đáp · độ khó 2 → AI Socin (Claude)' }) } });
  await sh.turn({ sid: 'sint001', text: 'Vì sao doanh thu tháng này giảm?', kind: 'chat', mode: 'read', pref: 'auto' });
  ok(leads.length === 1 && asks.length === 0 && leads[0].role === 'lead' && /Phiếu lễ tân/.test(leads[0].context), 'máy trạm: câu hỏi cần suy luận → vai Điều phối (Claude), kèm phiếu');
  target = 'device';
  await sh.turn({ sid: 'sint002', text: 'cảm ơn bạn nhiều', kind: 'chat', mode: 'read', pref: 'auto' });
  ok(asks.length === 1 && asks[0].pref === 'local', 'máy trạm: việc dễ → model trên máy');
  sai.llmMode = () => 'local'; target = 'socin';
  await sh.turn({ sid: 'sint003', text: 'Vì sao?', kind: 'chat', mode: 'read', pref: 'auto' });
  ok(asks.length === 2 && leads.length === 1, 'máy trạm để chế độ Trên máy: không gửi Claude (tôn trọng cài đặt)');
  sai.llmMode = () => 'auto';
  await sh.turn({ sid: 'sint004', text: 'Sửa lỗi', kind: 'code', mode: 'ask', ws: 'w1', pref: 'auto' });
  ok(leads.length === 2 && leads[1].profile === 'code' && leads[1].role === 'lead', 'máy trạm Socin Code → vai Điều phối (có luật "Claude chỉ thiết kế" khi bật)');
  sh.close && sh.close();

  console.log(`\n${pass} đạt, ${fail} lỗi`);
  process.exit(fail ? 1 : 0);
})();
