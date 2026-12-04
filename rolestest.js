// Test "nhiều model theo vai trò": lõi thuần (public/rolecore.js) và socinroles.js với AI Socin, Ollama, Gemini giả,
// jcode/Codex giả (script shell). Không cần mạng, không cần model thật.
const fs = require('fs'); const os = require('os'); const path = require('path'); const { execSync } = require('child_process');
const R = require('./public/rolecore.js');
let pass = 0, fail = 0; const ok = (c, m) => { c ? pass++ : (fail++, console.log('FAIL', m)); if (c) console.log('ok  ', m); };
const T = fs.mkdtempSync(path.join(os.tmpdir(), 'sroles-'));
const txt = (s) => [{ type: 'text', text: s }];
const u = (s) => ({ role: 'user', content: txt(s) });
const a = (s) => ({ role: 'assistant', content: txt(s) });

(async () => {
  // ---- chọn lõi ----
  const all = { online: true, socin: true, device: true, gemini: true, deepseek: true, jcode: true, codex: true };
  ok(R.pick('lead', {}, all).engines.join() === 'socin,gemini,deepseek,device', 'Điều phối: Claude (AI Socin) trước, rồi Gemini, DeepSeek, rồi trên máy');
  ok(R.pick('clerk', {}, all).engines[0] === 'device', 'Thư ký: model trên máy');
  ok(R.pick('worker', {}, all).engines.join() === 'gemini,deepseek,jcode,codex,device', 'Thợ phụ: Gemini, DeepSeek, jcode, Codex, trên máy');
  const off = { ...all, online: false };
  const po = R.pick('lead', {}, off);
  ok(po.engines.join() === 'device' && po.offline && /Mất mạng/.test(po.reason), 'mất mạng: Điều phối tự sang model trên máy');
  ok(R.pick('worker', {}, off).engines.join() === 'jcode,device', 'mất mạng: thợ phụ còn jcode (chạy bằng Ollama) và trên máy');
  ok(R.pick('worker', {}, { ...off, device: false }).engines.length === 0, 'mất mạng, không Ollama: không còn thợ phụ');
  ok(R.pick('worker', { codex: { oss: true } }, off).engines.length === 2 && !R.usable('codex', off), 'Codex cần mạng (trừ khi bật --oss và có cờ codexOss)');
  ok(R.usable('codex', { ...off, codex: true, codexOss: true, device: true }), 'Codex --oss chạy offline bằng Ollama');
  ok(R.pick('lead', { roles: { lead: 'jcode' } }, all).engines.every((e) => R.ENGINES[e].chat), 'Điều phối không nhận lõi chỉ làm việc trọn gói');
  ok(R.pick('lead', { roles: { lead: 'gemini' } }, all).engines[0] === 'gemini', 'chọn tay Gemini làm Điều phối');
  ok(/chưa dùng được/.test(R.pick('lead', { roles: { lead: 'gemini' } }, { ...all, gemini: false }).reason), 'lõi chọn tay chưa dùng được thì báo lý do');
  ok(R.cleanConfig({ roles: { lead: 'xx' }, compressAt: 5, gemini: { model: 'a b' } }).roles.lead === 'auto' && R.cleanConfig({ compressAt: 5 }).compressAt === 3000 && R.cleanConfig({ gemini: { model: 'a b' } }).gemini.model === 'gemini-2.5-flash', 'làm sạch cấu hình');

  // ---- nén lịch sử ----
  const long = []; for (let i = 0; i < 20; i++) { long.push(u('việc ' + i + ' ' + 'x'.repeat(3000))); long.push({ role: 'assistant', content: [{ type: 'tool_use', id: 't' + i, name: 'read_file', input: { path: 'a' + i + '.js' } }] }); long.push({ role: 'user', content: [{ type: 'tool_result', tool_use_id: 't' + i, content: txt('nội dung') }] }); long.push(a('xong ' + i)); }
  const plan = R.compressPlan(long, {});
  ok(plan.need && plan.cut > 0 && long[plan.cut].role === 'user' && long[plan.cut].content[0].type === 'text', 'nén: cắt đúng trước câu người dùng, không tách tool_use/tool_result');
  ok(!R.compressPlan([u('chào'), a('chào')], {}).need, 'lịch sử ngắn không nén');
  const comp = R.applySummary(long, plan.cut, 'tóm tắt');
  ok(comp[0].role === 'user' && comp[1].role === 'assistant' && R.historyTokens(comp) < plan.before / 2, 'nén xong giảm hơn nửa token');
  ok(/việc 0/.test(R.roughSummary(long.slice(0, plan.cut))) && /read_file a0\.js/.test(R.roughSummary(long.slice(0, plan.cut))), 'tóm tắt thô khi không có model');
  ok(R.classify('soạn commit cho thay đổi này') === 'clerk' && R.classify('sửa lỗi đăng nhập') === 'lead', 'đoán việc nhỏ cho thư ký');

  // ---- đổi định dạng ----
  const hist = [u('đọc a.js'), { role: 'assistant', content: [{ type: 'text', text: 'đọc nhé' }, { type: 'tool_use', id: 'c1', name: 'read_file', input: { path: 'a.js' } }] }, { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'c1', content: txt('1: x') }] }];
  const oa = R.toOpenAI(hist, 'SYS');
  ok(oa[0].role === 'system' && oa[2].tool_calls[0].function.name === 'read_file' && oa[3].role === 'tool' && oa[3].tool_call_id === 'c1', 'đổi sang kiểu OpenAI (system, tool_calls, tool)');
  const back = R.fromOpenAI({ content: 'xem', tool_calls: [{ id: 'z', function: { name: 'search', arguments: '{"pattern":"a"}' } }] });
  ok(back[0].text === 'xem' && back[1].type === 'tool_use' && back[1].input.pattern === 'a', 'đổi trả lời OpenAI về khối Anthropic');

  // ---- sổ token ----
  let L = R.addUsage({}, { engine: 'socin', input: 1000, output: 200 }); L = R.addUsage(L, { engine: 'device', input: 500, output: 100, saved: 4000 });
  const sm = R.usageSummary(L, 7); ok(sm.cloud === 1200 && sm.local === 600 && sm.saved === 4000, 'sổ token: đám mây, trên máy, tiết kiệm');
  ok(/✓ đã sửa/.test(R.journalLine({ text: 'đã sửa', kind: 'done' })), 'dòng nhật ký');

  // ---- socinroles.js với lõi giả ----
  const WS = path.join(T, 'ws'); fs.mkdirSync(path.join(WS, 'socin-studio'), { recursive: true });
  const calls = []; let socinUp = true, socinFails = false;
  const ai = {
    socinPing: async () => socinUp, socinLinked: () => true, listModels: async () => ['qwen3.5:4b'], llmStatus: async () => ({ ready: true, config: { model: 'qwen3.5:4b' } }),
    socinAgent: async (b) => { calls.push(['socin', b]); return socinFails ? { ok: false, error: 'Không kết nối được Socin (mất mạng?)', fallback: true, offline: true } : { ok: true, content: txt('Claude trả lời') }; },
    llmChat: async (m) => { calls.push(['device', m]); const q = R.msgText(m[0]); return { ok: true, content: txt(/Tóm tắt/.test(q) ? '- mục tiêu: sửa add\n- đã sửa src/math.js' : /nhật ký/.test(q) ? 'XONG: sửa hàm add\nRỦI RO: chưa chạy test' : 'trên máy trả lời') }; },
  };
  const gemFetch = async (url, o) => { if (/api\.deepseek\.com\/chat\/completions/.test(url)) { calls.push(['deepseek', JSON.parse(o.body), o.headers]); return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: null, tool_calls: [{ id: 'c1', type: 'function', function: { name: 'read_file', arguments: '{"path":"a.js"}' } }] } }], usage: { prompt_tokens: 12, completion_tokens: 3 } }) }; } if (/openai\/chat/.test(url)) { calls.push(['gemini', JSON.parse(o.body)]); return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: 'Gemini trả lời' } }], usage: { prompt_tokens: 10, completion_tokens: 5 } }) }; } if (!socinUp) throw new Error('mất mạng'); return { ok: true, status: 200, json: async () => ({}) }; };
  // jcode/codex giả: ghi file và in kết quả
  const BIN = path.join(T, 'bin'); fs.mkdirSync(BIN);
  fs.writeFileSync(path.join(BIN, 'jcode'), '#!/bin/sh\necho "$@" > "$PWD/.jcode-args"\necho fix > fixed.txt\necho \'{"final_text":"jcode đã sửa fixed.txt"}\'\n', { mode: 0o755 });
  fs.writeFileSync(path.join(BIN, 'codex'), '#!/bin/sh\nwhile [ $# -gt 0 ]; do if [ "$1" = "-o" ]; then shift; echo "codex xong" > "$1"; fi; shift; done\n', { mode: 0o755 });
  const roles = require('./socinroles.js')({ WS, json: () => {}, body: async () => ({}), ai, fetchImpl: gemFetch, bins: { jcode: path.join(BIN, 'jcode'), codex: path.join(BIN, 'codex') } });
  let st = await roles.status(true);
  ok(st.picks.lead.engine === 'socin' && st.picks.clerk.engine === 'device' && st.health.jcode && !st.geminiKey, 'trạng thái: Claude điều phối, thư ký trên máy, thấy jcode');
  let r = await roles.ask({ role: 'lead', messages: [u('chào')], profile: 'code' });
  ok(r.ok && r.engine === 'socin' && calls[calls.length - 1][1].profile === 'code', 'hỏi Điều phối: đi AI Socin, chế độ code');
  socinFails = true; calls.length = 0;
  r = await roles.ask({ role: 'lead', messages: [u('chào')] });
  ok(r.ok && r.engine === 'device' && /chuyển sang/.test(r.reason) && calls.map((c) => c[0]).join() === 'socin,device', 'AI Socin rớt mạng giữa chừng: tự chuyển sang model trên máy');
  r = await roles.ask({ role: 'lead', messages: [u('chào')] });
  ok(r.ok && r.engine === 'device' && r.offline, 'sau khi rớt mạng: đi thẳng model trên máy, báo đang offline');
  socinFails = false; socinUp = true; await roles.health(true);
  fs.writeFileSync(path.join(WS, 'socin-studio', 'roles-keys.json'), JSON.stringify({ gemini: 'k'.repeat(30) }));
  fs.writeFileSync(path.join(WS, 'socin-studio', 'roles.json'), JSON.stringify({ roles: { lead: 'gemini' } }));
  await roles.health(true);
  r = await roles.ask({ role: 'lead', messages: hist, tools: [{ name: 'read_file', description: 'đọc', input_schema: { type: 'object', properties: {} } }], context: 'ngữ cảnh' });
  const gb = calls[calls.length - 1][1];
  ok(r.ok && r.engine === 'gemini' && gb.model === 'gemini-2.5-flash' && gb.messages[0].role === 'system' && gb.tools[0].function.name === 'read_file', 'Gemini làm Điều phối qua cổng OpenAI, có lệnh');
  // DeepSeek (khoá riêng) làm Điều phối
  fs.writeFileSync(path.join(WS, 'socin-studio', 'roles-keys.json'), JSON.stringify({ gemini: 'k'.repeat(30), deepseek: 'sk-' + 'd'.repeat(32) }));
  fs.writeFileSync(path.join(WS, 'socin-studio', 'roles.json'), JSON.stringify({ roles: { lead: 'deepseek' } }));
  await roles.health(true);
  r = await roles.ask({ role: 'lead', messages: hist, tools: [{ name: 'read_file', description: 'đọc', input_schema: { type: 'object', properties: {} } }], context: 'ngữ cảnh' });
  const db = calls[calls.length - 1];
  ok(r.ok && r.engine === 'deepseek' && db[1].model === 'deepseek-flash' && db[1].thinking.type === 'disabled' && db[2].authorization === 'Bearer sk-' + 'd'.repeat(32) && db[1].tools[0].function.name === 'read_file', 'DeepSeek làm Điều phối qua cổng OpenAI, model deepseek-flash, tắt chế độ suy nghĩ');
  ok(r.content[0].type === 'tool_use' && r.content[0].name === 'read_file' && r.content[0].input.path === 'a.js', 'DeepSeek gọi lệnh: đổi về tool_use');
  st = await roles.status(true);
  ok(st.deepseekKey && st.health.deepseek && st.deepseekModels.includes('deepseek-v4-pro'), 'trạng thái thấy khoá DeepSeek và danh sách model');
  ok(R.cleanConfig({ deepseek: { model: 'deepseek-v4-pro' } }).deepseek.model === 'deepseek-v4-pro' && R.cleanConfig({ deepseek: { model: 'x y' } }).deepseek.model === 'deepseek-flash', 'làm sạch model DeepSeek');
  fs.writeFileSync(path.join(WS, 'socin-studio', 'roles.json'), JSON.stringify({}));
  calls.length = 0;
  const c = await roles.compress(long);
  ok(c.compressed && c.by === 'device' && /mục tiêu/.test(c.messages[0].content[0].text) && c.saved > 10000 && calls[0][0] === 'device', 'thư ký trên máy tóm tắt lịch sử, đỡ hơn 10.000 token');
  const jl = await (async () => { roles.journalAdd('p1', { text: 'chốt dùng Claude điều phối', kind: 'decision', who: 'Anh' }); return roles.journalRead('p1'); })();
  ok(jl.length === 1 && /◆ chốt/.test(jl[0]), 'ghi nhật ký dự án trên máy');

  // thợ phụ jcode / codex
  const REPO = path.join(T, 'repo'); fs.mkdirSync(REPO); execSync('git init -q && git -c user.email=a@b -c user.name=t commit -q --allow-empty -m i', { cwd: REPO });
  const w = { path: REPO };
  let d = await roles.delegate(w, { task: 'tạo fixed.txt', engine: 'jcode' }, 's1');
  ok(!d.isError && /jcode đã sửa/.test(d.text) && /fixed\.txt/.test(d.text) && fs.existsSync(path.join(REPO, 'fixed.txt')), 'giao jcode: chạy trong thư mục dự án, báo file thay đổi');
  const jargs = fs.readFileSync(path.join(REPO, '.jcode-args'), 'utf8');
  ok(/^run --json --quiet --no-update -C /.test(jargs) && /VIỆC: tạo fixed\.txt/.test(jargs) && /Không git commit/.test(jargs), 'jcode nhận lời giao việc rõ phạm vi, không commit');
  socinUp = false; fs.writeFileSync(path.join(WS, 'socin-studio', 'roles-keys.json'), '{}'); await roles.health(true);
  d = await roles.delegate(w, { task: 'việc offline', engine: 'jcode' }, 's2');
  ok(/-p ollama -m qwen3\.5:4b/.test(fs.readFileSync(path.join(REPO, '.jcode-args'), 'utf8')), 'mất mạng: jcode tự dùng Ollama với model trên máy');
  d = await roles.delegate(w, { task: 'x', engine: 'codex' }, 's3');
  ok(d.isError && /mất mạng/.test(d.text), 'mất mạng: Codex (đám mây) bị từ chối, báo rõ');
  socinUp = true; await roles.health(true);
  d = await roles.delegate(w, { task: 'viết test', engine: 'codex' }, 's4');
  ok(!d.isError && /codex xong/.test(d.text), 'giao Codex: đọc kết quả cuối từ -o');
  d = await roles.delegate(w, { task: '' }, 's5'); ok(d.isError, 'thiếu nội dung việc thì báo lỗi');
  ok(R.usageSummary(JSON.parse(fs.readFileSync(path.join(WS, 'socin-studio', 'roles-usage.json'), 'utf8')), 1).saved > 10000, 'sổ token ghi lại phần thư ký tiết kiệm');
})().catch((e) => { fail++; console.log('FAIL lỗi', e.stack); }).finally(() => { console.log(`\n${pass} đạt, ${fail} lỗi`); fs.rmSync(T, { recursive: true, force: true }); process.exit(fail ? 1 : 0); });
