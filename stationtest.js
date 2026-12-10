// Test Máy trạm (station.js): ghép cặp, kết nối ra ngoài (SSE) tới Socin giả, nhận việc, chạy vòng lặp model ↔ lệnh trên máy trạm,
// xin phép máy đang chat (Cho phép / Từ chối), mức quyền tối đa, Socin Code qua máy trạm, dừng, bị gỡ. Không cần mạng thật.
const http = require('http'); const fs = require('fs'); const os = require('os'); const path = require('path');
const station = require('./station.js');
const T = fs.mkdtempSync(path.join(os.tmpdir(), 'shubstation-')); const WS = path.join(T, 'ws');
let pass = 0, fail = 0; const ok = (c, m) => { c ? pass++ : (fail++, console.log('FAIL', m)); if (c) console.log('ok  ', m); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms = 5000) => { for (let i = 0; i < ms / 25; i++) { const v = fn(); if (v) return v; await sleep(25); } return fn(); };

// ---- hàm thuần ----
{
  const got = []; const feed = station.sseParser((e, d) => got.push([e, d]));
  feed('retry: 5000\n\n: hb\n\nevent: cmd\ndata: {"t":"hel'); feed('lo"}\n\nevent: cmd\r\ndata: {"t":"x"}\r\n\r\ndata: không phải json\n\n');
  ok(got.length === 2 && got[0][0] === 'cmd' && got[0][1].t === 'hello' && got[1][1].t === 'x', 'đọc SSE: ghép mảnh, bỏ chú thích, CRLF, data hỏng');
  ok(station.capMode('full', 'edit') === 'edit' && station.capMode('read', 'full') === 'read' && station.capMode('zzz', 'read') === 'read', 'quyền trò chuyện không vượt mức máy trạm cho');
  ok(station.capCodeMode('edit', 'read') === 'plan' && station.capCodeMode('edit', 'edit') === 'edit' && station.capCodeMode('bad', 'full') === 'ask', 'Socin Code: máy trạm chỉ cho xem thì ép Kế hoạch');
}

// ---- Socin giả ----
const TOKEN = 'sts_' + 'A'.repeat(43);
const S = { events: [], hello: null, link: null, pairs: [], unpaired: 0, revoked: false, aiResults: [] };
const sendCmd = (cmd) => S.link && S.link.write(`event: cmd\ndata: ${JSON.stringify(cmd)}\n\n`);
const socin = http.createServer((q, r) => {
  let b = ''; q.on('data', (d) => (b += d)); q.on('end', () => {
    const j = (() => { try { return JSON.parse(b || '{}'); } catch { return {}; } })();
    const auth = q.headers.authorization;
    const send = (code, o) => { r.writeHead(code, { 'content-type': 'application/json' }); r.end(JSON.stringify(o)); };
    if (q.url === '/api/integration/station/pair') { S.pairs.push(j); return j.code === 'ABCD-EFGH' ? send(201, { token: TOKEN, station_id: 'st-1', name: j.name, user: 'Lucid' }) : send(400, { message: 'Mã ghép cặp sai hoặc đã hết hạn' }); }
    if (q.url === '/api/integration/creator/station/pair') return auth === 'Bearer spcr_key_0123456789abcdefghij' ? send(201, { token: TOKEN, station_id: 'st-2', name: j.name, user: 'Lucid' }) : send(401, {});
    if (auth !== 'Bearer ' + TOKEN || S.revoked) return send(401, { error: 'unauthorized' });
    if (q.url === '/api/integration/station/hello') { S.hello = j; return send(200, { ok: true }); }
    if (q.url === '/api/integration/station/events') { S.events.push(...j.events); return send(200, { ok: true }); }
    if (q.url === '/api/integration/station/ai-result') { S.aiResults.push(j); return send(200, { ok: true }); }
    if (q.url === '/api/integration/station/unpair') { S.unpaired++; return send(200, { ok: true }); }
    if (q.url === '/api/integration/station/link') { r.writeHead(200, { 'content-type': 'text/event-stream' }); r.write('retry: 5000\n\n'); r.write(`event: cmd\ndata: ${JSON.stringify({ t: 'hello', station: { id: 'st-1', name: 'Mac Studio' } })}\n\n`); S.link = r; r.on('close', () => { if (S.link === r) S.link = null; }); return; }
    send(404, {});
  });
});

// ---- AI và lệnh giả ----
const calls = []; let script = [];
const TOOLS = [
  { name: 'hub_status', title: 'Trạng thái S Hub', access: 'read', description: 'x', inputSchema: { type: 'object' } },
  { name: 'open_app', title: 'Mở ứng dụng', access: 'edit', description: 'x', inputSchema: { type: 'object' } },
  { name: 'vps_backup', title: 'Sao lưu VPS', access: 'files', description: 'x', inputSchema: { type: 'object' } },
  { name: 'vps_deploy', title: 'Triển khai VPS', access: 'paid', description: 'x', inputSchema: { type: 'object' } },
];
const asked = [];
// Ollama giả (chuẩn OpenAI /v1)
const ollamaHits = [];
const ollama = http.createServer((q, r) => { let b = ''; q.on('data', (d) => (b += d)); q.on('end', () => {
  const j = JSON.parse(b || '{}'); ollamaHits.push({ url: q.url, body: j });
  const send = (code, o) => { r.writeHead(code, { 'content-type': 'application/json' }); r.end(JSON.stringify(o)); };
  if (j.model === 'slow') return setTimeout(() => send(200, { choices: [{ message: { content: 'chậm' } }] }), 300);
  if (q.url === '/v1/chat/completions') return send(200, { id: 'c1', model: j.model, choices: [{ index: 0, message: { role: 'assistant', content: 'Chào từ Ollama' }, finish_reason: 'stop' }], usage: { prompt_tokens: 5, completion_tokens: 3 } });
  if (q.url === '/v1/embeddings') return send(200, { object: 'list', model: j.model, data: [{ index: 0, embedding: [0.1, 0.2] }] });
  send(404, {});
}); });
let OLLAMA = '';
const ai = {
  ollamaUrl: () => OLLAMA,
  listModels: async () => ['qwen3-coder:30b', 'bge-m3', 'slow', 'private:7b'],
  allTools: async () => TOOLS,
  projects: () => [{ id: 'p1', name: 'Socin', instructions: 'Luôn trả lời ngắn', notes: [] }],
  llmStatus: async () => ({ ready: true, config: { model: 'qwen3.5:4b' } }),
  ask: async (o) => { asked.push(o); const next = script.shift(); return next ? { ok: true, content: next } : { ok: true, content: [{ type: 'text', text: '(hết kịch bản)' }] }; },
  callTool: async (name, input, opt) => { calls.push({ name, input, opt }); return name === 'hub_status' && input.art ? { text: 'Đã tạo artifact', artifact: { projectId: '_chat', id: 'a1', title: 'Thánh Gióng', kind: 'svg', version: 2 } } : { text: `đã chạy ${name}` }; },
};
const proj = { readArt: (pid, id) => (pid === '_chat' && id === 'a1' ? { id: 'a1', versions: [{ v: 1, content: '<svg>cũ</svg>' }, { v: 2, content: '<svg>mới</svg>' }] } : null) };
const codeCalls = [];
const code = {
  workspaces: () => [{ id: 'w1', name: 'social', path: '/tmp/social' }],
  context: (ws) => { if (ws !== 'w1') throw new Error('Chưa chọn thư mục dự án.'); return { workspace: { id: 'w1', name: 'social', path: '/tmp/social' }, platform: 'test', git: null, tree: ['src/'], memory: null }; },
  TOOLS: [{ name: 'read_file', title: 'Đọc file', access: 'read', description: 'x', inputSchema: { type: 'object' } }, { name: 'edit_file', title: 'Sửa file', access: 'edit', description: 'x', inputSchema: { type: 'object' } }, { name: 'run_command', title: 'Chạy lệnh', access: 'run', description: 'x', inputSchema: { type: 'object' } }],
  preview: (name, input) => (name === 'edit_file' ? { kind: 'diff', file: input.path, diff: '--- a/x\n+++ b/x\n-cũ\n+mới', added: 1, removed: 1 } : { kind: 'term', command: input.command }),
  callTool: async (name, input, opt) => { codeCalls.push({ name, input, opt }); return { text: `ok ${name}`, meta: name === 'edit_file' ? { file: input.path } : undefined }; },
};
const json = (res, code, o) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(o)); };
const body = (req) => new Promise((r) => { let b = ''; req.on('data', (d) => (b += d)); req.on('end', () => { try { r(JSON.parse(b || '{}')); } catch { r({}); } }); });

(async () => {
  await new Promise((r) => socin.listen(0, '127.0.0.1', r));
  await new Promise((r) => ollama.listen(0, '127.0.0.1', r)); OLLAMA = `http://127.0.0.1:${ollama.address().port}`;
  const BASE = `http://127.0.0.1:${socin.address().port}`;
  const h = station({ WS, cfg: {}, json, body, ai, code, proj, autoStart: false, reconnectMs: 50 });
  const hub = http.createServer(async (q, r) => { const u = new URL(q.url, 'http://x'); if (!(await h(q, r, u))) json(r, 404, {}); });
  await new Promise((r) => hub.listen(0, '127.0.0.1', r));
  const P = hub.address().port;
  const api = (p, o) => new Promise((res) => { const rq = http.request({ host: '127.0.0.1', port: P, path: p, method: o ? 'POST' : 'GET', headers: { 'content-type': 'application/json' } }, (x) => { let d = ''; x.on('data', (c) => (d += c)); x.on('end', () => res({ s: x.statusCode, j: JSON.parse(d || '{}') })); }); rq.end(o ? JSON.stringify(o) : undefined); });

  // ghép cặp
  let st = (await api('/api/station/status')).j;
  ok(!st.paired && !st.canAccountPair, 'ban đầu chưa ghép cặp, chưa đăng nhập Socin');
  ok((await api('/api/station/pair', { code: '', baseUrl: BASE })).s === 400, 'mã trống bị từ chối');
  const bad = await api('/api/station/pair', { code: 'ZZZZ-ZZZZ', baseUrl: BASE });
  ok(bad.s === 400 && /hết hạn/.test(bad.j.error), 'mã sai: báo lỗi của Socin');
  const pr = await api('/api/station/pair', { code: 'ABCD-EFGH', baseUrl: BASE, name: 'Mac Studio' });
  ok(pr.s === 200 && pr.j.user === 'Lucid', 'ghép cặp bằng mã');
  const confFile = path.join(WS, 'socin-studio', 'station.json');
  ok((fs.statSync(confFile).mode & 0o777) === 0o600 && JSON.parse(fs.readFileSync(confFile, 'utf8')).token === TOKEN, 'khoá máy trạm lưu mode 600');
  ok(S.pairs.at(-1).hostname && S.pairs.at(-1).os && S.pairs.at(-1).name === 'Mac Studio', 'gửi tên máy, hệ điều hành khi ghép');
  ok(!JSON.stringify((await api('/api/station/status')).j).includes(TOKEN), 'trang trạng thái không lộ khoá');

  // kết nối ra ngoài
  h.loop();
  await until(() => S.link && h.state.connected)
  ok(!!S.link && h.state.connected, 'máy trạm tự nối ra Socin (SSE), không mở cổng');
  ok(S.hello && S.hello.workspaces[0].name === 'social' && !JSON.stringify(S.hello).includes('/tmp/social') && S.hello.projects[0].name === 'Socin' && S.hello.models.local === 'qwen3.5:4b', 'báo tên thư mục/dự án/model, không gửi đường dẫn');

  // việc 1: lệnh đọc chạy luôn, lệnh tốn phí xin phép → Cho phép
  script = [
    [{ type: 'text', text: 'Để mình xem.' }, { type: 'tool_use', id: 't1', name: 'hub_status', input: {} }],
    [{ type: 'tool_use', id: 't2', name: 'vps_deploy', input: { project: 'socin' } }],
    [{ type: 'text', text: 'Đã triển khai xong.' }],
  ];
  sendCmd({ t: 'send', sid: 'sabc123', text: 'Triển khai Socin lên VPS', kind: 'chat', mode: 'full', pref: 'auto', project: 'p1', by: 'Lucid', images: [{ media_type: 'image/jpeg', data: 'QUJD' }] });
  const ask1 = await until(() => S.events.find((e) => e.t === 'ask'));
  ok(ask1 && ask1.kind === 'paid' && ask1.always === false && /vps_deploy/.test(ask1.preview), 'lệnh tốn phí: gửi thẻ xin phép, không có "luôn cho phép"');
  ok(calls.length === 1 && calls[0].name === 'hub_status', 'lệnh chỉ đọc chạy ngay, lệnh lớn chờ duyệt');
  ok(asked[0].context.includes('Luôn trả lời ngắn') && asked[0].context.includes('MÁY TRẠM') && asked[0].pref === 'auto', 'ngữ cảnh: dự án Studio + biết đang chạy ở máy trạm');
  ok(asked[0].messages[0].content.some((b) => b.type === 'image'), 'ảnh thu nhỏ tới được model trên máy trạm');
  ok(asked[0].tools.some((t) => t.name === 'vps_deploy'), 'quyền "edit" của máy trạm vẫn có lệnh paid (chỉ cần duyệt)');
  sendCmd({ t: 'decide', sid: 'sabc123', rid: ask1.rid, decision: 'once', by: 'Lucid' });
  await until(() => S.events.find((e) => e.t === 'done' && e.sid === 'sabc123'));
  ok(calls[1] && calls[1].name === 'vps_deploy' && calls[1].opt.confirmed === true && calls[1].opt.mode === 'edit', 'sau khi Cho phép: chạy với confirmed, quyền bị chặn ở mức tối đa (edit)');
  const ev1 = S.events.filter((e) => e.sid === 'sabc123').map((e) => e.t);
  ok(['title', 'state', 'text', 'tool', 'ask', 'asked', 'done'].every((t) => ev1.includes(t)), 'đẩy đủ sự kiện: tiêu đề, trạng thái, chữ, lệnh, xin phép, xong');
  ok(S.events.some((e) => e.t === 'text' && e.text === 'Đã triển khai xong.') && S.events.some((e) => e.t === 'tool' && e.name === 'vps_deploy' && e.ok), 'chữ trả lời và tóm tắt lệnh về máy đang chat');
  ok(S.events.find((e) => e.t === 'asked').by === 'Lucid', 'ghi ai đã duyệt');

  // việc 2: Từ chối lệnh files
  S.events = []; calls.length = 0;
  script = [[{ type: 'tool_use', id: 't3', name: 'vps_backup', input: {} }], [{ type: 'text', text: 'Ok, không sao lưu.' }]];
  sendCmd({ t: 'send', sid: 'sabc123', text: 'Sao lưu VPS', kind: 'chat', mode: 'edit', by: 'Lucid' });
  const ask2 = await until(() => S.events.find((e) => e.t === 'ask'));
  ok(ask2.always === true, 'lệnh files có "luôn cho phép"');
  sendCmd({ t: 'decide', sid: 'sabc123', rid: ask2.rid, decision: 'deny' });
  await until(() => S.events.find((e) => e.t === 'done'));
  ok(calls.length === 0 && asked.at(-1).messages.at(-1).content[0].is_error, 'Từ chối: lệnh không chạy, model nhận kết quả lỗi');
  ok(asked.at(-1).messages.length > 4, 'giữ lịch sử cuộc trò chuyện trên máy trạm giữa các lượt');

  // artifact tạo khi chat từ máy khác: gửi bản mới nhất về khung chat (trang máy trạm không có khung bên)
  S.events = []; calls.length = 0;
  script = [[{ type: 'tool_use', id: 't9', name: 'hub_status', input: { art: 1 } }], [{ type: 'text', text: 'Xong hình.' }]];
  sendCmd({ t: 'send', sid: 'sart001', text: 'Vẽ Thánh Gióng', kind: 'chat', mode: 'edit', by: 'Lucid' });
  await until(() => S.events.find((e) => e.t === 'done' && e.sid === 'sart001'));
  const art = S.events.find((e) => e.t === 'artifact');
  ok(art && art.title === 'Thánh Gióng' && art.kind === 'svg' && art.content === '<svg>mới</svg>' && !art.big, 'artifact: gửi nội dung bản mới nhất về máy đang chat');
  ok(calls[0].opt.ctx && calls[0].opt.ctx.remote === true, 'lệnh biết đang chạy từ máy khác (không nói "khung bên")');

  // quyền "Chỉ xem" ở máy trạm: không đưa lệnh edit/files/paid cho model
  await api('/api/station/config', { maxMode: 'read' });
  script = [[{ type: 'text', text: 'Chỉ xem được.' }]];
  S.events = [];
  sendCmd({ t: 'send', sid: 'sread01', text: 'Mở S VPS', kind: 'chat', mode: 'full' });
  await until(() => S.events.find((e) => e.t === 'done'));
  ok(asked.at(-1).tools.map((t) => t.name).join() === 'hub_status', 'máy trạm để "Chỉ xem": máy khác chọn "Đầy đủ" cũng chỉ có lệnh đọc');

  // Socin Code qua máy trạm: sửa file xin phép kèm diff, "luôn cho phép" nhớ trong phiên
  await api('/api/station/config', { maxMode: 'edit' });
  S.events = [];
  script = [[{ type: 'tool_use', id: 'c1', name: 'edit_file', input: { path: 'a.js', old_string: 'cũ', new_string: 'mới' } }], [{ type: 'tool_use', id: 'c2', name: 'edit_file', input: { path: 'b.js', old_string: 'x', new_string: 'y' } }, { type: 'tool_use', id: 'c3', name: 'run_command', input: { command: 'git status' } }], [{ type: 'text', text: 'Xong.' }]];
  sendCmd({ t: 'send', sid: 'scode01', text: 'Sửa lỗi', kind: 'code', mode: 'ask', ws: 'w1' });
  const ask3 = await until(() => S.events.find((e) => e.t === 'ask'));
  ok(ask3.kind === 'diff' && /\+mới/.test(ask3.preview) && /Sửa a\.js/.test(ask3.title), 'Socin Code: thẻ xin phép kèm diff');
  sendCmd({ t: 'decide', sid: 'scode01', rid: ask3.rid, decision: 'always' });
  await until(() => S.events.find((e) => e.t === 'done' && e.sid === 'scode01'));
  ok(S.events.filter((e) => e.t === 'ask').length === 1 && codeCalls.length === 3, '"luôn cho phép" sửa file áp cho cả phiên; lệnh chỉ đọc tự chạy');
  ok(codeCalls.every((c) => c.opt.ws === 'w1' && c.opt.confirmed !== undefined) && codeCalls[0].opt.confirmed === true && asked.at(-1).profile === 'code', 'Socin Code dùng đúng thư mục + lời nhắc lập trình');
  S.events = [];
  sendCmd({ t: 'send', sid: 'scode02', text: 'x', kind: 'code', mode: 'ask', ws: 'w9' });
  await until(() => S.events.find((e) => e.t === 'error'));
  ok(/thư mục/.test(S.events.find((e) => e.t === 'error').text), 'thư mục không có: báo lỗi rõ');
  await api('/api/station/config', { allowCode: false });
  S.events = [];
  sendCmd({ t: 'send', sid: 'scode03', text: 'x', kind: 'code', ws: 'w1' });
  await until(() => S.events.find((e) => e.t === 'error'));
  ok(/tắt Socin Code/.test(S.events.find((e) => e.t === 'error').text), 'tắt Socin Code cho máy khác thì từ chối');

  // Dừng giữa lúc chờ duyệt
  S.events = [];
  script = [[{ type: 'tool_use', id: 't9', name: 'vps_backup', input: {} }], [{ type: 'text', text: 'không tới đây' }]];
  sendCmd({ t: 'send', sid: 'sstop01', text: 'Sao lưu', kind: 'chat', mode: 'edit' });
  await until(() => S.events.find((e) => e.t === 'ask'));
  sendCmd({ t: 'stop', sid: 'sstop01' });
  await until(() => S.events.find((e) => e.t === 'done'));
  ok(S.events.some((e) => e.t === 'asked' && e.decision === 'deny') && S.events.some((e) => e.t === 'text' && /Đã dừng/.test(e.text)), 'Dừng: huỷ thẻ xin phép, báo đã dừng');
  ok(fs.existsSync(path.join(WS, 'socin-studio', 'station-sessions.json')) || (await sleep(400), fs.existsSync(path.join(WS, 'socin-studio', 'station-sessions.json'))), 'cuộc trò chuyện đầy đủ lưu trên máy trạm');

  // mất kết nối → tự nối lại
  S.link.destroy(); await sleep(30);
  await until(() => S.link && h.state.connected, 4000);
  ok(!!S.link, 'mất kết nối thì tự nối lại');

  // nguồn AI cho cổng API AI của Socin
  ok(S.hello.ai_source && S.hello.ai_source.on === false && S.hello.ai_source.models.length === 0, 'nguồn AI mặc định tắt, không báo model');
  sendCmd({ t: 'ai', rid: 'airid0001', op: 'chat', body: { model: 'qwen3-coder:30b', messages: [{ role: 'user', content: 'hi' }] } });
  await until(() => S.aiResults.length === 1);
  ok(S.aiResults[0].status === 403 && !S.aiResults[0].ok && ollamaHits.length === 0, 'chưa bật: từ chối, không gọi Ollama');
  ok((await api('/api/station/config', { aiMax: 9 })).s === 400, 'số lượt cùng lúc 1–4');
  st = (await api('/api/station/config', { aiSource: true, aiMax: 1, aiModels: ['qwen3-coder:30b', 'bge-m3', 'slow'] })).j;
  ok(st.aiSource && st.aiMax === 1, 'bật nguồn AI, chọn model');
  await until(() => S.hello.ai_source.on);
  ok(JSON.stringify(S.hello.ai_source.models) === JSON.stringify(['qwen3-coder:30b', 'bge-m3', 'slow']), 'báo Socin đúng model đã chọn (model không chọn thì không báo)');
  sendCmd({ t: 'ai', rid: 'airid0002', op: 'chat', body: { model: 'qwen3-coder:30b', messages: [{ role: 'user', content: 'hi' }], stream: true, keep_alive: -1 } });
  await until(() => S.aiResults.length === 2);
  const r2 = S.aiResults[1];
  ok(r2.ok && r2.rid === 'airid0002' && r2.body.choices[0].message.content === 'Chào từ Ollama', 'chạy chat bằng Ollama, gửi kết quả lên Socin');
  ok(ollamaHits[0].url === '/v1/chat/completions' && ollamaHits[0].body.stream === false && ollamaHits[0].body.keep_alive === undefined, 'gọi /v1/chat/completions, không stream, bỏ trường điều khiển máy');
  sendCmd({ t: 'ai', rid: 'airid0003', op: 'embed', body: { model: 'bge-m3', input: ['a'] } });
  await until(() => S.aiResults.length === 3);
  ok(S.aiResults[2].ok && ollamaHits[1].url === '/v1/embeddings', 'nhúng bằng /v1/embeddings');
  sendCmd({ t: 'ai', rid: 'airid0004', op: 'chat', body: { model: 'private:7b', messages: [] } });
  await until(() => S.aiResults.length === 4);
  ok(S.aiResults[3].status === 404 && ollamaHits.length === 2, 'model không cho dùng: từ chối');
  sendCmd({ t: 'ai', rid: 'airid0005', op: 'chat', body: { model: 'slow', messages: [] } });
  await until(() => ollamaHits.length === 3);
  sendCmd({ t: 'ai', rid: 'airid0006', op: 'chat', body: { model: 'qwen3-coder:30b', messages: [] } });
  await until(() => S.aiResults.length === 6, 3000);
  ok(S.aiResults.find((x) => x.rid === 'airid0006').status === 429 && S.aiResults.find((x) => x.rid === 'airid0005').ok, 'quá số lượt cùng lúc: báo bận để Socin chuyển dự phòng');
  st = (await api('/api/station/status')).j;
  ok(st.aiRun.served === 3 && st.aiRun.running === 0, 'đếm số yêu cầu đã phục vụ');
  await api('/api/station/config', { aiSource: false });
  await until(() => S.hello.ai_source.on === false);

  // bị gỡ trên web
  S.revoked = true; sendCmd({ t: 'revoked' });
  await until(() => !(JSON.parse(fs.readFileSync(confFile, 'utf8')).token));
  st = (await api('/api/station/status')).j;
  ok(!st.paired && /gỡ/.test(st.lastError), 'bị gỡ trên Socin: xoá khoá, báo cần ghép lại');

  // một chạm khi Studio đã đăng nhập Socin
  S.revoked = false;
  fs.mkdirSync(path.join(WS, 'creator'), { recursive: true });
  fs.writeFileSync(path.join(WS, 'creator', 'settings.json'), JSON.stringify({ socin: { baseUrl: BASE, token: 'spcr_key_0123456789abcdefghij' } }));
  ok((await api('/api/station/status')).j.canAccountPair, 'đã đăng nhập Socin: có nút bật một chạm');
  const one = await api('/api/station/pair-account', { name: 'Mac mini' });
  ok(one.s === 200 && one.j.name === 'Mac mini', 'bật máy trạm một chạm bằng tài khoản đang đăng nhập');
  await until(() => S.link && h.state.connected, 4000);
  const un = await api('/api/station/unpair', {});
  ok(un.s === 200 && !un.j.paired && S.unpaired === 1, 'gỡ ghép cặp: báo Socin thu hồi khoá');

  h.close(); hub.close(); if (S.link) S.link.destroy(); socin.close(); ollama.close();
  try { fs.rmSync(T, { recursive: true, force: true }); } catch {}
  console.log(`\n${pass} đạt, ${fail} lỗi`); process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
