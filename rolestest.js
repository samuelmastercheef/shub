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
  const all = { online: true, socin: true, device: true, gemini: true, jcode: true, codex: true };
  ok(R.pick('lead', {}, all).engines.join() === 'socin,gemini,device', 'Điều phối: Claude (AI Socin) trước, rồi Gemini, rồi trên máy');
  ok(R.pick('clerk', {}, all).engines[0] === 'device', 'Thư ký: model trên máy');
  ok(R.pick('worker', {}, all).engines.join() === 'gemini,jcode,codex,device', 'Thợ phụ: Gemini, jcode, Codex, trên máy');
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
  ok(R.cleanConfig({ roles: { lead: 'xx' }, compressAt: 5, gemini: { model: 'a b' } }).roles.lead === 'auto' && R.cleanConfig({ compressAt: 5 }).compressAt === 3000 && R.cleanConfig({ gemini: { model: 'a b' } }).gemini.model === 'gemini-3.8-flash', 'làm sạch cấu hình');

  // ---- lõi lỗi thì tạm nghỉ ----
  ok(R.failClass({ status: 429 }) === 'quota' && R.failClass({ status: 401 }) === 'auth' && R.failClass({ offline: true }) === 'network' && R.failClass({ status: 529 }) === 'server' && R.failClass({ error: 'Not logged in' }) === 'auth' && R.failClass({ status: 400, error: 'Thiếu tin nhắn' }) === 'other', 'phân loại lỗi lõi');
  let cl = R.noteFail({}, 'socin', { status: 429, error: 'hết hạn mức' }, 1000);
  ok(cl.socin.until === 1000 + 600000 && R.cooling(cl, 'socin', 2000), 'AI Socin hết hạn mức: nghỉ 10 phút');
  ok(R.pick('lead', {}, all, cl, 2000).engines.join() === 'gemini,device,socin' && /tạm nghỉ/.test(R.pick('lead', {}, all, cl, 2000).reason), 'lõi đang nghỉ xếp cuối, lý do nói rõ');
  ok(R.pick('lead', {}, all, cl, 1000 + 600001).engines[0] === 'socin', 'hết giờ nghỉ: quay về lõi chính');
  ok(R.noteFail({}, 'gemini', { status: 400, error: 'yêu cầu sai' }).gemini === undefined, 'lỗi do yêu cầu không cho nghỉ');
  ok(R.coolMs('server', 1) === 60000 && R.coolMs('server', 3) === 240000 && R.coolMs('network', 9) === 900000, 'mất kết nối/quá tải: nghỉ 1 phút tăng dần tới 15 phút');


  // ---- Gemini: model mới, đọc rộng, giá ----
  ok(R.cleanConfig({ gemini: { model: 'gemini-2.5-pro', wideModel: 'gemini-2.0-flash' } }).gemini.model === 'gemini-3.8-flash' && R.cleanConfig({ gemini: { wideModel: 'gemini-1.5-pro' } }).gemini.wideModel === 'gemini-3.8-flash', 'model Gemini đã ngừng (2.5/2.0/1.5) tự đổi sang 3.8 Flash');
  ok(R.cleanConfig({}).gemini.reviewModel === 'gemini-4-carbon' && R.GEMINI_MODELS.includes('gemini-4-carbon') && !R.GEMINI_MODELS.some((m) => /2\.5/.test(m)), 'mặc định rà bảo mật bằng Gemini 4 Carbon, danh sách không còn 2.5');
  ok(R.cleanConfig({ gemini: { wideAt: 5, wideBudget: 5e6 } }).gemini.wideAt === 10000 && R.cleanConfig({ gemini: { wideBudget: 5e6 } }).gemini.wideBudget === 950000, 'ngưỡng và ngân sách đọc rộng bị kẹp trong giới hạn');
  ok(R.wideSkip('node_modules/a/index.js') && R.wideSkip('web/dist/app.js') && R.wideSkip('img/logo.png') && R.wideSkip('package-lock.json') && R.wideSkip('a.min.js') && !R.wideSkip('src/app.ts') && !R.wideSkip('README.md'), 'đọc rộng bỏ thư mục build, ảnh, lockfile, file nén');
  const wp = R.widePick([{ path: 'src/deep/big.js', tokens: 700 }, { path: 'a.js', tokens: 300 }, { path: 'src/b.js', tokens: 400 }], 800);
  ok(wp.take.map((f) => f.path).join() === 'a.js,src/b.js' && wp.skipped.length === 1 && wp.tokens === 700, 'đọc rộng chọn file vừa ngân sách, gần gốc và nhỏ trước');
  ok(R.geminiCost('gemini-4-carbon', 500000, 10000) === 2.2 && R.geminiCost('gemini-3.8-flash', 1e6, 0) === 0.75 && R.geminiCost('khong-co', 1, 1) === null, 'ước tính chi phí Gemini theo bảng giá');
  ok(R.shouldWide(60000, R.cleanConfig({})) && !R.shouldWide(20000, R.cleanConfig({})), 'trên 50.000 token thì giao Gemini đọc');
  ok(/===== FILE: src\/a\.js =====\nx/.test(R.widePack([{ path: 'src/a.js', text: 'x' }])) && /CÂU HỎI: luồng đăng nhập/.test(R.widePrompt('luồng đăng nhập', { root: 'social', count: 3 })), 'gói đọc rộng có tiêu đề file và câu hỏi');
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
  const gemFetch = async (url, o) => { if (/openai\/chat/.test(url)) { calls.push(['gemini', JSON.parse(o.body)]); return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: 'Gemini trả lời' } }], usage: { prompt_tokens: 10, completion_tokens: 5 } }) }; } if (!socinUp) throw new Error('mất mạng'); return { ok: true, status: 200, json: async () => ({}) }; };
  // jcode/codex giả: ghi file và in kết quả
  const BIN = path.join(T, 'bin'); fs.mkdirSync(BIN);
  fs.writeFileSync(path.join(BIN, 'jcode'), '#!/bin/sh\necho "$@" > "$PWD/.jcode-args"\necho fix > fixed.txt\necho \'{"final_text":"jcode đã sửa fixed.txt"}\'\n', { mode: 0o755 });
  fs.writeFileSync(path.join(BIN, 'opencode'), '#!/bin/sh\necho "$@" > "$PWD/.oc-args"\necho oc > oc.txt\necho "OpenCode đã sửa oc.txt"\n', { mode: 0o755 });
  fs.writeFileSync(path.join(BIN, 'codex'), '#!/bin/sh\nwhile [ $# -gt 0 ]; do if [ "$1" = "-o" ]; then shift; echo "codex xong" > "$1"; fi; shift; done\n', { mode: 0o755 });
  // Claude Code giả: ghi tham số + lời nhắc, trả JSON kiểu `claude -p --output-format json`; có tệp .cc-nologin thì báo chưa đăng nhập
  fs.writeFileSync(path.join(BIN, 'claude'), `#!/bin/sh\nprintf '%s\\n' "$@" > "${T}/cc-args"\ncat > "${T}/cc-prompt"\nif [ -f "${T}/.cc-nologin" ]; then echo '{"type":"result","subtype":"success","is_error":true,"result":"Not logged in · Please run /login"}'; exit 1; fi\nprintf '%s\\n' '{"type":"result","subtype":"success","is_error":false,"result":"Em đọc file trước.\\n<tool_call>{\\"name\\":\\"read_file\\",\\"input\\":{\\"path\\":\\"a.js\\"}}</tool_call>\\nKết quả: bịa","usage":{"input_tokens":120,"cache_read_input_tokens":30,"output_tokens":20}}'\n`, { mode: 0o755 });
  const roles = require('./socinroles.js')({ WS, json: () => {}, body: async () => ({}), ai, fetchImpl: gemFetch, bins: { jcode: path.join(BIN, 'jcode'), codex: path.join(BIN, 'codex'), opencode: path.join(BIN, 'opencode'), claude: '' } });
  const rolesCC = require('./socinroles.js')({ WS, json: () => {}, body: async () => ({}), ai, fetchImpl: gemFetch, bins: { jcode: '', codex: '', opencode: '', claude: path.join(BIN, 'claude') } });
  let st = await roles.status(true);
  ok(st.picks.lead.engine === 'socin' && st.picks.clerk.engine === 'device' && st.health.jcode && !st.geminiKey, 'trạng thái: Claude điều phối, thư ký trên máy, thấy jcode');
  let r = await roles.ask({ role: 'lead', messages: [u('chào')], profile: 'code' });
  ok(r.ok && r.engine === 'socin' && calls[calls.length - 1][1].profile === 'code', 'hỏi Điều phối: đi AI Socin, chế độ code');
  socinFails = true; calls.length = 0;
  r = await roles.ask({ role: 'lead', messages: [u('chào')] });
  ok(r.ok && r.engine === 'device' && /chuyển sang/.test(r.reason) && calls.map((c) => c[0]).join() === 'socin,device', 'AI Socin rớt mạng giữa chừng: tự chuyển sang model trên máy');
  r = await roles.ask({ role: 'lead', messages: [u('chào')] });
  ok(r.ok && r.engine === 'device' && r.offline, 'sau khi rớt mạng: đi thẳng model trên máy, báo đang offline');
  let st2 = await roles.status();
  ok(st2.cooling.some((x) => x.engine === 'socin') && st2.switches[0].from === 'socin' && st2.switches[0].to === 'device' && st2.switches[0].role === 'lead', 'trạng thái: AI Socin đang nghỉ + nhật ký lần chuyển sang máy');
  socinFails = false; socinUp = true; await roles.health(true);
  ok(!(await roles.status()).cooling.some((x) => x.engine === 'socin'), 'có mạng lại: AI Socin hết nghỉ ngay');
  fs.writeFileSync(path.join(WS, 'socin-studio', 'roles-keys.json'), JSON.stringify({ gemini: 'k'.repeat(30) }));
  fs.writeFileSync(path.join(WS, 'socin-studio', 'roles.json'), JSON.stringify({ roles: { lead: 'gemini' } }));
  await roles.health(true);
  r = await roles.ask({ role: 'lead', messages: hist, tools: [{ name: 'read_file', description: 'đọc', input_schema: { type: 'object', properties: {} } }], context: 'ngữ cảnh' });
  const gb = calls[calls.length - 1][1];
  ok(r.ok && r.engine === 'gemini' && gb.model === 'gemini-3.8-flash' && gb.messages[0].role === 'system' && gb.tools[0].function.name === 'read_file', 'Gemini làm Điều phối qua cổng OpenAI, có lệnh');
  fs.writeFileSync(path.join(WS, 'socin-studio', 'roles.json'), JSON.stringify({}));

  // đọc rộng: gom repo (bỏ .env, node_modules, file ngoài thư mục), gửi Gemini, trả tóm tắt
  const WR = path.join(T, 'wide'); fs.mkdirSync(path.join(WR, 'src'), { recursive: true }); fs.mkdirSync(path.join(WR, 'node_modules', 'x'), { recursive: true });
  fs.writeFileSync(path.join(WR, 'src', 'login.js'), 'function login() { return 1 }\n'); fs.writeFileSync(path.join(WR, 'README.md'), '# Dự án\n');
  fs.writeFileSync(path.join(WR, '.env'), 'SECRET=abc\n'); fs.writeFileSync(path.join(WR, 'node_modules', 'x', 'i.js'), 'bỏ\n'); fs.writeFileSync(path.join(WR, 'logo.png'), 'PNG');
  calls.length = 0;
  let wr = await roles.wideRead({ path: WR }, { question: 'luồng đăng nhập ở đâu?' });
  const wb = calls.find((c) => c[0] === 'gemini')[1]; const sent = wb.messages[1].content;
  ok(!wr.isError && /Gemini trả lời/.test(wr.text) && /Đọc rộng: gemini-3\.8-flash · 2 file/.test(wr.text) && /1 file bí mật/.test(wr.text), 'đọc rộng: gửi Gemini 3.8 Flash, báo số file và file bí mật đã bỏ');
  ok(/FILE: src\/login\.js/.test(sent) && /FILE: README\.md/.test(sent) && !/SECRET=abc/.test(sent) && !/node_modules/.test(sent) && !/logo\.png/.test(sent), 'đọc rộng không gửi .env, node_modules, ảnh');
  calls.length = 0;
  wr = await roles.wideRead({ path: WR }, { question: 'chỉ src', paths: ['src'], model: 'gemini-4-carbon' });
  ok(!wr.isError && /gemini-4-carbon · 1 file/.test(wr.text) && calls[0][1].model === 'gemini-4-carbon', 'đọc rộng chỉ thư mục chọn, đổi được model');
  wr = await roles.wideRead({ path: WR }, { question: 'x', paths: ['../ngoai'] }).catch((e) => ({ isError: true, text: e.message }));
  ok(wr.isError && /ngoài thư mục/.test(wr.text), 'đọc rộng không cho đọc ngoài thư mục dự án');
  ok((await roles.wideRead({ path: WR }, {})).isError, 'đọc rộng thiếu câu hỏi thì báo lỗi');
  calls.length = 0;
  const sr = await roles.securityReview({ prompt: 'BẢO MẬT diff' });
  ok(sr.ok && sr.model === 'gemini-4-carbon' && calls[0][1].model === 'gemini-4-carbon' && typeof sr.cost === 'number', 'rà bảo mật PR dùng Gemini 4 Carbon, có ước tính chi phí');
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

  // ---- đội model tại máy: Claude chỉ thiết kế, thợ Ollama tự sửa file trong worktree + tự chạy test ----
  ok(R.pick('worker', { team: { design: true } }, all).engines[0] === 'device', 'Claude chỉ thiết kế: thợ trên máy nhận việc trước');
  ok(R.pick('worker', {}, all).engines[0] === 'gemini', 'không bật thì giữ thứ tự cũ');
  const cc = R.cleanConfig({ device: { worker: 'qwen3-coder:30b', clerk: 'x y' }, team: { design: 1, verify: 'npm test\nrm -rf /', rounds: 9 } });
  ok(cc.device.worker === 'qwen3-coder:30b' && cc.device.clerk === '' && cc.team.design && cc.team.verify === '' && cc.team.rounds === 5, 'cấu hình đội: model từng vai, lệnh kiểm tra một dòng, giới hạn số lần');
  fs.writeFileSync(path.join(WS, 'socin-studio', 'roles.json'), JSON.stringify({ team: { design: true }, device: { lead: 'qwen3-coder-next', clerk: 'qwen3.5:9b', worker: 'qwen3-coder:30b' } }));
  socinUp = true; await roles.health(true);
  calls.length = 0;
  r = await roles.ask({ role: 'lead', messages: [u('thêm hàm nhân')], profile: 'code', context: 'ctx' });
  ok(r.engine === 'socin' && /KIẾN TRÚC SƯ|kiến trúc sư/.test(calls[0][1].context) && /delegate_task/.test(calls[0][1].context), 'Điều phối nhận luật đội model (chia gói, giao thợ, duyệt diff)');
  const seenModels = [];
  ai.llmChat = async (m, tools, ctx, prof, d, sig, model) => { seenModels.push(model); return { ok: true, content: txt('- tóm tắt') }; };
  await roles.compress(long);
  ok(seenModels[0] === 'qwen3.5:9b', 'Thư ký dùng model riêng (qwen3.5:9b)');
  // thợ trên máy: lượt 1 viết hàm sai, test đỏ; lượt 2 sửa đúng, test xanh
  const REPO2 = path.join(T, 'repo2'); fs.mkdirSync(REPO2);
  fs.writeFileSync(path.join(REPO2, 'math.js'), 'exports.add = (a, b) => a + b;\n');
  fs.writeFileSync(path.join(REPO2, 'mtest.js'), "const m = require('./math.js'); if (!m.mul || m.mul(2, 3) !== 6) { console.log('mul sai'); process.exit(1); } console.log('ok');\n");
  execSync('git init -q && git add -A && git -c user.email=a@b -c user.name=t commit -q -m i', { cwd: REPO2 });
  const code = require('./socincode.js')({ WS, json: () => {}, body: async () => ({}) });
  const wsr = await (async () => { const fsx = path.join(WS, 'socin-studio', 'code.json'); fs.writeFileSync(fsx, JSON.stringify({ workspaces: [{ id: 'w2', name: 'r2', path: fs.realpathSync(REPO2) }] })); return { id: 'w2', path: fs.realpathSync(REPO2) }; })();
  const WT2 = require('./socinworktree.js')({ WS });
  let turn = 0; const agentSeen = [];
  ai.llmChat = async (m, tools, ctx, prof, d, sig, model, opts) => {
    agentSeen.push({ model, system: opts && opts.system, tools: tools.map((t) => t.name), last: m[m.length - 1] });
    turn++;
    const tu = (name, input) => ({ ok: true, content: [{ type: 'tool_use', id: 'k' + turn, name, input }] });
    if (turn === 1) return tu('read_file', { path: 'math.js' });
    if (turn === 2) return tu('edit_file', { path: 'math.js', old_string: 'exports.add = (a, b) => a + b;', new_string: 'exports.add = (a, b) => a + b;\nexports.mul = (a, b) => a + b;' });
    if (turn === 3) return tu('run_command', { command: 'rm -rf ~' });
    if (turn === 4) return { ok: true, content: txt('Đã thêm mul') };
    if (turn === 5) return tu('edit_file', { path: 'math.js', old_string: 'exports.mul = (a, b) => a + b;', new_string: 'exports.mul = (a, b) => a * b;' });
    return { ok: true, content: txt('Đã sửa mul thành nhân') };
  };
  d = await roles.delegate(wsr, { task: 'thêm hàm mul vào math.js', scope: ['math.js'], verify: 'node mtest.js' }, 's9', WT2, code.codeTools);
  ok(!d.isError && d.engine === 'device' && d.worker, 'thợ trên máy (auto) nhận việc, chạy trong worktree riêng');
  ok(agentSeen[0].model === 'qwen3-coder:30b' && /thợ code chạy trên máy/.test(agentSeen[0].system) && !agentSeen[0].tools.includes('run_command'), 'thợ dùng model riêng, lời nhắc thợ, không có lệnh terminal');
  ok(/không có lệnh run_command/.test(R.msgText(agentSeen[3].last)), 'thợ gọi lệnh ngoài bộ cho phép thì bị từ chối');
  ok(/còn lỗi/.test(R.msgText(agentSeen[4].last)) && /mul sai/.test(R.msgText(agentSeen[4].last)), 'test đỏ: gửi lỗi lại cho thợ sửa tiếp');
  ok(/✗ lần 1/.test(d.text) && /✓ lần 2/.test(d.text) && /Đã sửa mul/.test(d.text), 'báo cáo: lần 1 đỏ, lần 2 xanh');
  ok(fs.readFileSync(path.join(REPO2, 'math.js'), 'utf8').indexOf('mul') < 0, 'thư mục dự án chưa đổi cho tới khi gộp');
  const wk = WT2.get('w2', d.worker);
  ok(wk.state === 'ready' && wk.files.join() === 'math.js', 'worktree của thợ sẵn sàng gộp, đúng 1 file');
  const ap = WT2.apply({ id: 'w2', path: fs.realpathSync(REPO2) }, d.worker);
  ok(ap.ok && /a \* b/.test(fs.readFileSync(path.join(REPO2, 'math.js'), 'utf8')), 'gộp xong: hàm mul đúng trong thư mục dự án');
  // ---- đội mạnh hơn: trí nhớ đội, thử nhiều bản, soát chéo ----
  ok(roles.lessonsRead(wsr).some((l) => /LỖI ĐÃ SỬA: Test đỏ "mul sai" → thợ đã tự sửa qua/.test(l)), 'trí nhớ đội: ghi lại lỗi test đỏ thợ đã tự sửa');
  ok(/\[Soát chéo · /.test(d.text), 'thợ xong thì một model khác soát chéo diff');
  ok(R.pickBest([{ state: 'ready', size: 4, verified: false }, { state: 'ready', size: 30, verified: true }, { state: 'ready', size: 9, verified: true }]).best === 2, 'chọn bản: qua kiểm tra trước, rồi gọn nhất');
  ok(R.pickBest([{ state: 'error' }, { state: 'empty', size: 0 }]).best === -1, 'không bản nào dùng được thì báo');
  ok(/chưa bản nào qua/i.test(R.pickBest([{ state: 'ready', size: 3, verified: false }]).why), 'không bản nào qua test: vẫn chọn tạm, nói rõ cần kiểm định kỹ');
  ok(R.parseReview('KẾT LUẬN: ĐẠT').pass && !R.parseReview('KẾT LUẬN: CẦN SỬA\n- thiếu kiểm tra null').pass && R.parseReview('KẾT LUẬN: CẦN SỬA\n- thiếu kiểm tra null').issues[0] === 'thiếu kiểm tra null', 'đọc kết luận soát chéo');
  ok(R.reviewEngine({}, { online: true, gemini: true, device: true }, 'gemini', true) === 'device' && R.reviewEngine({}, { online: true, gemini: true, device: true }, 'device', true) === 'gemini' && R.reviewEngine({ team: { review: '' } }, { online: true, gemini: true }, 'device') === '', 'soát chéo: luôn là model khác thợ; tắt được');
  ok(R.reviewEngine({ team: { review: 'device' } }, { online: false, device: true }, 'device', false) === 'device' && R.reviewEngine({}, { online: false, device: true }, 'device', true) === '', 'mất mạng: Thư ký trên máy soát được nếu khác model thợ');
  ok(R.relevantLessons(['- a LỖI ĐÃ SỬA: auth.js thiếu await', '- b GHI CHÚ: test chạy TZ=UTC', '- c GHI CHÚ: khác'], 'sửa đăng nhập trong auth.js', 1)[0].includes('auth.js'), 'thợ đọc bài học khớp việc trước');
  // thử 2 bản song song: bản đầu viết sai (test đỏ), bản sau đúng → giữ bản đúng, bỏ bản sai; Thư ký trên máy soát chéo và nhắc 1 ý
  const REPO3 = path.join(T, 'repo3'); fs.mkdirSync(REPO3);
  fs.writeFileSync(path.join(REPO3, 'math.js'), 'exports.add = (a, b) => a + b;\n');
  fs.writeFileSync(path.join(REPO3, 'dtest.js'), "const m = require('./math.js'); if (!m.div || m.div(6, 3) !== 2) { console.log('div sai'); process.exit(1); } console.log('ok');\n");
  execSync('git init -q && git add -A && git -c user.email=a@b -c user.name=t commit -q -m i', { cwd: REPO3 });
  const ws3 = { id: 'w3', path: fs.realpathSync(REPO3) };
  fs.writeFileSync(path.join(WS, 'socin-studio', 'code.json'), JSON.stringify({ workspaces: [{ id: 'w2', name: 'r2', path: fs.realpathSync(REPO2) }, { id: 'w3', name: 'r3', path: ws3.path }] }));
  const prevCfg = JSON.parse(fs.readFileSync(path.join(WS, 'socin-studio', 'roles.json'), 'utf8'));
  fs.writeFileSync(path.join(WS, 'socin-studio', 'roles.json'), JSON.stringify({ ...prevCfg, device: { ...(prevCfg.device || {}), worker: 'qwen3-coder:30b', clerk: 'qwen3.5:9b' }, team: { ...(prevCfg.team || {}), review: 'device', memory: true } }));
  const plans = new WeakMap(); let arrivals = 0; const prompts3 = []; let reviewSeen = null;
  ai.llmChat = async (m, tools, ctx, prof, d2, sig, model, opts) => {
    const q = R.msgText(m[0]);
    if (/người soát mã độc lập/.test(q)) { reviewSeen = { model, q }; return { ok: true, content: txt('KẾT LUẬN: CẦN SỬA\n- chia cho 0 chưa xử lý ở math.js') }; }
    if (!plans.has(m)) { plans.set(m, { k: arrivals++, n: 0 }); prompts3.push(q); }
    const p = plans.get(m); p.n++;
    const tu = (name, input) => ({ ok: true, content: [{ type: 'tool_use', id: `b${p.k}-${p.n}`, name, input }] });
    if (p.n === 1) return tu('edit_file', { path: 'math.js', old_string: 'exports.add = (a, b) => a + b;', new_string: p.k === 0 ? 'exports.add = (a, b) => a + b;\nexports.div = (a, b) => a * b;' : 'exports.add = (a, b) => a + b;\n// chia\nexports.div = (a, b) => a / b;' });
    return { ok: true, content: txt(p.k === 0 ? 'xong bản sai' : 'xong bản đúng') };
  };
  d = await roles.delegate(ws3, { task: 'thêm hàm div vào math.js', scope: ['math.js'], verify: 'node dtest.js', rounds: 0, attempts: 2, engine: 'device' }, 's20', WT2, code.codeTools);
  ok(arrivals === 2 && !d.isError && /\[Thử 2 bản song song\]/.test(d.text) && /1\/2 bản qua kiểm tra/.test(d.text), 'thử 2 bản song song, 1 bản qua kiểm tra');
  ok(d.worker && /a \/ b/.test(WT2.diff('w3', d.worker)) && /xong bản đúng/.test(d.text), 'giữ đúng bản qua test');
  ok(WT2.list('w3').filter((x) => x.state === 'discarded').length === 1, 'bản còn lại đã bỏ (xoá worktree + nhánh)');
  ok(reviewSeen && reviewSeen.model === 'qwen3.5:9b' && /a \/ b/.test(reviewSeen.q) && /\[Soát chéo · Model trên máy \(Ollama\) · qwen3\.5:9b\] CẦN SỬA/.test(d.text) && /chia cho 0/.test(d.text), 'Thư ký (model khác thợ) soát chéo diff, kết luận CẦN SỬA kèm ý');
  ok(roles.lessonsRead(ws3).some((l) => /SOÁT CHÉO: chia cho 0/.test(l)), 'ý soát chéo vào trí nhớ đội');
  // lần sau: thợ đọc bài học liên quan trong lời nhắc
  arrivals = 0; prompts3.length = 0;
  fs.writeFileSync(path.join(WS, 'socin-studio', 'roles.json'), JSON.stringify({ ...prevCfg, device: { ...(prevCfg.device || {}), worker: 'qwen3-coder:30b', clerk: 'qwen3.5:9b' }, team: { ...(prevCfg.team || {}), review: '', memory: true } }));
  ok(roles.lessons(ws3, { action: 'add', text: 'math.js: div phải ném lỗi khi chia cho 0' }).text.includes('Đã ghi') && /2\/2 bài học|bài học:/.test(roles.lessons(ws3, { action: 'list', query: 'math.js' }).text), 'Điều phối ghi/xem bài học bằng team_lessons');
  d = await roles.delegate(ws3, { task: 'sửa hàm div trong math.js', scope: ['math.js'], verify: 'node dtest.js', rounds: 0, engine: 'device' }, 's21', WT2, code.codeTools);
  ok(/BÀI HỌC CỦA ĐỘI/.test(prompts3[0]) && /chia cho 0/.test(prompts3[0]) && !/\[Soát chéo/.test(d.text), 'thợ lần sau nhận bài học liên quan; tắt soát chéo thì không soát');
  ok(code.codeTools.defs(['team_lessons']).length === 1, 'Socin Code có lệnh team_lessons');
  fs.writeFileSync(path.join(WS, 'socin-studio', 'roles.json'), JSON.stringify(prevCfg));
  // không có worktree (ngoài Socin Code): thợ trên máy chỉ trả mã đề xuất như cũ
  ai.llmChat = async () => ({ ok: true, content: txt('```js\n// đề xuất\n```') });
  d = await roles.delegate({ path: REPO }, { task: 'đề xuất', engine: 'device' }, 's10');
  ok(!d.isError && /đề xuất/.test(d.text) && !d.worker, 'không có worktree: thợ trên máy chỉ đề xuất mã');
  socinUp = false; await roles.health(true);
  d = await roles.delegate({ path: REPO }, { task: 'tạo oc.txt', engine: 'opencode' }, 's11');
  const ocargs = fs.readFileSync(path.join(REPO, '.oc-args'), 'utf8');
  ok(!d.isError && /OpenCode đã sửa/.test(d.text) && /^run --model ollama\/qwen3-coder:30b /.test(ocargs), 'OpenCode: chạy offline bằng Ollama, nhận model Thợ (ollama/<model>)');
  ok(R.pick('worker', { team: { design: true } }, { online: false, device: true, opencode: true }).engines.join() === 'device,opencode', 'mất mạng: thợ trên máy rồi OpenCode');
  socinUp = true; await roles.health(true);
  st = await roles.status(true);
  ok(Array.isArray(st.deviceModels) && st.config.team.design, 'trạng thái trả danh sách model trên máy và cấu hình đội');

  // ---- lõi Claude Code (gói Claude của người dùng, lệnh claude -p) ----
  ok(R.pick('lead', {}, { ...all, claude: true }).engines.join() === 'socin,claude,gemini,device', 'Điều phối tự chọn: AI Socin, rồi Claude Code, rồi Gemini, trên máy');
  ok(R.pick('lead', { roles: { lead: 'claude' } }, { ...all, claude: true }).engines[0] === 'claude', 'chọn tay Claude Code làm Điều phối');
  ok(!R.usable('claude', { online: false, claude: true }), 'Claude Code cần mạng');
  ok(R.cleanConfig({ claude: { model: 'opus' } }).claude.model === 'opus' && R.cleanConfig({ claude: { model: '--x; rm' } }).claude.model === '', 'model Claude Code: nhận tên hợp lệ, chặn chuỗi lạ');
  const cp = R.claudeCodePrompt(hist, [{ name: 'read_file', description: 'Đọc tệp', input_schema: { type: 'object', properties: { path: { type: 'string' } } } }], 'HỆ THỐNG');
  ok(/HỆ THỐNG/.test(cp.system) && /<tool_call>/.test(cp.system) && /read_file: Đọc tệp/.test(cp.system), 'lời nhắc Claude Code: có luật gọi lệnh + danh sách lệnh');
  ok(/\[NGƯỜI DÙNG\]\nđọc a\.js/.test(cp.prompt) && /<tool_call>\{"name":"read_file","input":\{"path":"a\.js"\}\}<\/tool_call>/.test(cp.prompt) && /\[KẾT QUẢ LỆNH/.test(cp.prompt) && /\[BẠN\]$/.test(cp.prompt), 'bản ghi hội thoại: lệnh cũ thành thẻ, kết quả lệnh thành khối riêng');
  let pc = R.parseClaudeCode('Đọc nhé\n<tool_call>{"name":"read_file","input":{"path":"a"}}</tool_call>\n<tool_call>```json\n{"name":"list_dir","input":{}}\n```</tool_call> bịa thêm', ['read_file', 'list_dir'], 'z');
  ok(pc.length === 3 && pc[0].text === 'Đọc nhé' && pc[1].type === 'tool_use' && pc[1].id === 'cc_z_0' && pc[2].name === 'list_dir' && !pc.some((b) => /bịa/.test(b.text || '')), 'đọc trả lời: chữ trước thẻ + nhiều lệnh, bỏ chữ bịa sau thẻ');
  pc = R.parseClaudeCode('<tool_call>{"name":"rm_all","input":{}}</tool_call><tool_call>{hỏng</tool_call>', ['read_file']);
  ok(pc.length === 1 && /Bỏ qua 2 lệnh/.test(pc[0].text), 'lệnh lạ hoặc JSON hỏng: không chạy, báo lại');
  ok(R.parseClaudeCode('Chào anh', [])[0].text === 'Chào anh', 'không có thẻ: trả lời chữ');
  await rolesCC.health(true);
  let rc = await rolesCC.ask({ role: 'lead', messages: [u('sửa a.js')], tools: [{ name: 'read_file', description: 'Đọc', input_schema: { type: 'object' } }], context: 'NGỮ CẢNH X', profile: 'code' });
  ok(rc.ok && rc.engine === 'socin', 'có AI Socin thì vẫn dùng AI Socin trước');
  fs.writeFileSync(path.join(WS, 'socin-studio', 'roles.json'), JSON.stringify({ roles: { lead: 'claude' }, claude: { model: 'opus' }, team: { design: true } }));
  rc = await rolesCC.ask({ role: 'lead', messages: [u('sửa a.js')], tools: [{ name: 'read_file', description: 'Đọc', input_schema: { type: 'object' } }], context: 'NGỮ CẢNH X', profile: 'code' });
  const ccArgs = fs.readFileSync(path.join(T, 'cc-args'), 'utf8').split('\n');
  ok(rc.ok && rc.engine === 'claude' && rc.content[0].text === 'Em đọc file trước.' && rc.content[1].type === 'tool_use' && rc.content[1].name === 'read_file' && rc.content.length === 2, 'chọn Claude Code: trả khối tool_use cho Studio chạy (vẫn qua bước hỏi trước)');
  ok(ccArgs.includes('-p') && ccArgs[ccArgs.indexOf('--tools') + 1] === '' && ccArgs.includes('--strict-mcp-config') && ccArgs[ccArgs.indexOf('--model') + 1] === 'opus', 'gọi claude -p: tắt công cụ sẵn có + MCP riêng của Claude Code, đúng model');
  const sysArg = ccArgs.slice(ccArgs.indexOf('--system-prompt') + 1).join('\n');
  ok(/ĐỘI MODEL TẠI MÁY/.test(sysArg) && /NGỮ CẢNH X/.test(sysArg) && /sửa a\.js/.test(fs.readFileSync(path.join(T, 'cc-prompt'), 'utf8')), 'luật "Claude chỉ thiết kế" + ngữ cảnh vào lời nhắc hệ thống, hội thoại qua stdin');
  const ccUse = R.usageSummary(JSON.parse(fs.readFileSync(path.join(WS, 'socin-studio', 'roles-usage.json'), 'utf8')), 7);
  ok(ccUse.cloud >= 170, 'sổ token ghi lượt Claude Code (cả token đọc cache)');
  fs.writeFileSync(path.join(T, '.cc-nologin'), '');
  const tc = await rolesCC.testClaude();
  ok(!tc.ok && tc.login && /gõ claude rồi đăng nhập/.test(tc.error), 'chưa đăng nhập Claude Code: báo cách đăng nhập');
  rc = await rolesCC.ask({ role: 'lead', messages: [u('sửa a.js')], tools: [], context: '', profile: 'code' });
  ok(rc.ok && rc.engine === 'socin' && /Claude Code .*lỗi .*đăng nhập/.test(rc.reason || ''), 'Claude Code lỗi thì tự chuyển sang lõi kế tiếp và nói lý do');
  fs.rmSync(path.join(T, '.cc-nologin'));
  ok((await rolesCC.testClaude()).ok, 'nút Thử: Claude Code trả lời được');
  fs.writeFileSync(path.join(WS, 'socin-studio', 'roles-keys.json'), '{}'); await roles.health(true);
  ok(/Chưa nhập khoá Gemini/.test((await roles.wideRead({ path: WR }, { question: 'x' })).text), 'chưa có khoá Gemini: đọc rộng báo cần khoá trả phí');
})().catch((e) => { fail++; console.log('FAIL lỗi', e.stack); }).finally(() => { console.log(`\n${pass} đạt, ${fail} lỗi`); fs.rmSync(T, { recursive: true, force: true }); process.exit(fail ? 1 : 0); });
