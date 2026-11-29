// Test trả lời chạy chữ dần (Socin Studio): gom NDJSON của Ollama, đọc SSE của AI Socin (máy chủ mới) và JSON (máy chủ cũ),
// đường /api/ai/llm/chat và /api/ai/socin trả NDJSON cho trình duyệt, AICore.streamPost đọc lại được, ẩn chữ dạng lệnh JSON.
// Không cần mạng, không cần Ollama: Ollama và Socin đều giả bằng fetchImpl.
const fs = require('fs'); const os = require('os'); const path = require('path'); const http = require('http');
const A = require('./public/aicore.js');
let pass = 0, fail = 0; const ok = (c, m) => { c ? pass++ : (fail++, console.log('FAIL', m)); if (c) console.log('ok  ', m); };

const T = fs.mkdtempSync(path.join(os.tmpdir(), 'shubstream-')); const WS = path.join(T, 'ws');
fs.mkdirSync(path.join(WS, 'creator'), { recursive: true });
fs.writeFileSync(path.join(WS, 'creator', 'settings.json'), JSON.stringify({ socin: { baseUrl: 'http://127.0.0.1:9', token: 'spcr_test_key_0123456789abcdef' } }));

/** Thân trả lời dạng stream, cắt thành nhiều mẩu (có mẩu cắt giữa dòng) để thử ghép dòng. */
const streamRes = (text, ct, status = 200) => {
  const bytes = new TextEncoder().encode(text); const cuts = [0, 7, 23, Math.floor(bytes.length / 2), bytes.length];
  const body = new ReadableStream({ start(c) { for (let i = 1; i < cuts.length; i++) if (cuts[i] > cuts[i - 1]) c.enqueue(bytes.slice(cuts[i - 1], cuts[i])); c.close(); } });
  return { ok: status < 300, status, headers: new Headers({ 'content-type': ct }), body, json: async () => JSON.parse(text), text: async () => text };
};
const jsonRes = (o, status = 200) => ({ ok: status < 300, status, headers: new Headers({ 'content-type': 'application/json' }), body: null, json: async () => o, text: async () => JSON.stringify(o) });

let socinMode = 'sse'; let seen = [];
const fetchImpl = async (url, init = {}) => {
  if (init.signal && init.signal.aborted) throw Object.assign(new Error('This operation was aborted'), { name: 'AbortError' });
  const b = init.body ? JSON.parse(init.body) : null; seen.push({ url, body: b, headers: init.headers || {} });
  if (url.endsWith('/api/tags')) return jsonRes({ models: [{ name: 'qwen3.5:4b' }] });
  if (url.endsWith('/api/chat')) {
    if (!b.stream) return jsonRes({ message: { role: 'assistant', content: 'Một lần' } });
    const lines = [
      { message: { role: 'assistant', content: 'Xin ' }, done: false },
      { message: { role: 'assistant', content: 'chào ' }, done: false },
      { message: { role: 'assistant', content: 'anh.', tool_calls: [{ function: { name: 'hub_status', arguments: {} } }] }, done: false },
      { message: { role: 'assistant', content: '' }, done: true },
    ];
    return streamRes(lines.map((l) => JSON.stringify(l)).join('\n') + '\n', 'application/x-ndjson');
  }
  if (url.endsWith('/api/integration/creator/ai/agent')) {
    if (socinMode === 'old' || !b.stream) return jsonRes({ content: [{ type: 'text', text: 'Bản cũ' }], provider: 'anthropic', model: 'm' });
    if (socinMode === 'cut') return streamRes('data: {"d":"Đang "}\n\n', 'text/event-stream');
    if (socinMode === 'err') return streamRes('data: {"done":true,"ok":false,"status":429,"error":"ai_limit","message":"Hết lượt","fallback":true}\n\n', 'text/event-stream');
    return streamRes(['{"d":"Chào "}', '{"d":"từ Claude"}', JSON.stringify({ done: true, ok: true, content: [{ type: 'text', text: 'Chào từ Claude' }], provider: 'anthropic', model: 'claude' })].map((x) => `data: ${x}\n\n`).join(''), 'text/event-stream');
  }
  throw new Error('không mạng: ' + url);
};

const json = (res, code, o) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(o)); };
const body = (req) => new Promise((r) => { let d = ''; req.on('data', (x) => (d += x)); req.on('end', () => { try { r(JSON.parse(d || '{}')); } catch { r({}); } }); });
const ai = require('./socinai.js')({ WS, cfg: { port: 1 }, json, body, ROOT: __dirname, fetchImpl });

(async () => {
  // ---- thuần ----
  const acc = A.ollamaStreamAcc();
  ok(acc.push('{"message":{"content":"A"}}') === 'A' && acc.push('rác') === '' && acc.push('{"message":{"content":"B","tool_calls":[{"function":{"name":"x","arguments":{}}}]}}') === 'B', 'gom NDJSON Ollama: trả từng đoạn chữ, bỏ dòng hỏng');
  ok(acc.message().content === 'AB' && acc.message().tool_calls.length === 1, 'gom NDJSON Ollama: đủ chữ và lệnh');
  let threw = false; try { A.ollamaStreamAcc().push('{"error":"model not found"}'); } catch (e) { threw = /model not found/.test(e.message); }
  ok(threw, 'Ollama báo lỗi giữa chừng thì ném lỗi');
  ok(A.liveVisible('{"name":"hub_status"') === '' && A.liveVisible('```json\n{"a"') === '' && A.liveVisible('<think>nghĩ') === '' && A.liveVisible('<think>x</think> Chào') === 'Chào' && A.liveVisible('Chào anh') === 'Chào anh', 'chữ đang chạy: ẩn lệnh JSON và phần <think>');

  // ---- model trên máy ----
  const got = [];
  const r1 = await ai.llmChat([{ role: 'user', content: [{ type: 'text', text: 'hi' }] }], [{ name: 'hub_status', description: 'x', input_schema: { type: 'object' } }], '', '', (t) => got.push(t));
  ok(got.join('') === 'Xin chào anh.' && got.length === 3, 'Ollama stream: báo 3 đoạn chữ theo thứ tự');
  ok(r1.ok && r1.content[0].text === 'Xin chào anh.' && r1.content[1].type === 'tool_use' && r1.content[1].name === 'hub_status', 'Ollama stream: kết quả cuối có chữ + lệnh như bản không stream');
  ok(seen.find((x) => x.url.endsWith('/api/chat')).body.stream === true, 'Ollama stream: gửi stream:true');
  const r0 = await ai.llmChat([{ role: 'user', content: [{ type: 'text', text: 'hi' }] }], [], '', '');
  ok(r0.ok && r0.content[0].text === 'Một lần', 'không có onDelta thì hỏi một lần như cũ');
  const ctl = new AbortController(); ctl.abort();
  const ra = await ai.llmChat([{ role: 'user', content: [{ type: 'text', text: 'hi' }] }], [], '', '', () => {}, ctl.signal);
  ok(!ra.ok && (ra.aborted || /dừng|abort/i.test(ra.error)), 'bấm Dừng: huỷ yêu cầu tới Ollama');

  // ---- AI Socin ----
  const msgs = [{ role: 'user', content: [{ type: 'text', text: 'chào' }] }];
  seen = []; const g2 = [];
  const s1 = await ai.socinAgent({ messages: msgs, tools: [] }, (t) => g2.push(t));
  ok(g2.join('') === 'Chào từ Claude' && s1.ok && s1.content[0].text === 'Chào từ Claude' && s1.provider === 'anthropic', 'AI Socin SSE: chữ chạy dần + kết quả cuối');
  ok(seen[0].body.stream === true && seen[0].headers.authorization === 'Bearer spcr_test_key_0123456789abcdef', 'AI Socin SSE: gửi stream:true kèm khoá');
  socinMode = 'old'; const s2 = await ai.socinAgent({ messages: msgs, tools: [] }, () => {});
  ok(s2.ok && s2.content[0].text === 'Bản cũ', 'máy chủ Socin cũ trả JSON: vẫn chạy');
  socinMode = 'err'; const s3 = await ai.socinAgent({ messages: msgs, tools: [] }, () => {});
  ok(!s3.ok && s3.status === 429 && s3.error === 'Hết lượt' && s3.fallback === true, 'AI Socin báo lỗi trong stream: giữ status, lời báo, fallback');
  socinMode = 'cut'; const s4 = await ai.socinAgent({ messages: msgs, tools: [] }, () => {});
  ok(!s4.ok && s4.fallback === true, 'AI Socin ngắt giữa chừng: báo lỗi và cho chuyển sang model trên máy');
  socinMode = 'sse'; const s5 = await ai.socinAgent({ messages: msgs, tools: [] });
  ok(s5.ok && s5.content[0].text === 'Bản cũ', 'không có onDelta: gọi kiểu JSON như cũ');

  // ---- đường HTTP cho trình duyệt + AICore.streamPost ----
  const srv = http.createServer(async (req, res) => { const u = new URL(req.url, 'http://x'); if (!(await ai(req, res, u))) { res.writeHead(404); res.end(); } });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r)); const base = `http://127.0.0.1:${srv.address().port}`;
  const g3 = [];
  const h1 = await A.streamPost(base + '/api/ai/llm/chat', { messages: msgs, tools: [], context: '' }, (t) => g3.push(t));
  ok(g3.join('') === 'Xin chào anh.' && h1.ok && h1.content[0].text === 'Xin chào anh.' && !('done' in h1), '/api/ai/llm/chat stream → NDJSON, streamPost đọc đủ');
  const g4 = [];
  const h2 = await A.streamPost(base + '/api/ai/socin', { messages: msgs, tools: [] }, (t) => g4.push(t));
  ok(g4.join('') === 'Chào từ Claude' && h2.ok, '/api/ai/socin stream → NDJSON');
  const h3 = await fetch(base + '/api/ai/llm/chat', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ messages: msgs, tools: [] }) }).then((r) => r.json());
  ok(h3.ok && h3.content[0].text === 'Một lần', '/api/ai/llm/chat không stream: JSON như cũ');
  const jsonSrv = http.createServer((q, r) => { r.writeHead(200, { 'content-type': 'application/json' }); r.end('{"ok":true,"content":[{"type":"text","text":"cũ"}]}'); });
  await new Promise((r) => jsonSrv.listen(0, '127.0.0.1', r));
  const h4 = await A.streamPost(`http://127.0.0.1:${jsonSrv.address().port}/x`, {}, () => {});
  ok(h4.ok && h4.content[0].text === 'cũ', 'streamPost: Studio cũ trả JSON vẫn đọc được');
  srv.close(); jsonSrv.close();

  console.log(`\n${pass} đạt, ${fail} lỗi`);
  fs.rmSync(T, { recursive: true, force: true });
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
