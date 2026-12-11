const PORT = require('./testport.js'); const PORT_4793 = PORT();
// Test Socin Studio: lõi trợ lý (aicore), sổ lệnh, Socin giả (AI có gọi lệnh, kho plugin), máy chủ MCP giả (HTTP + stdio),
// cổng MCP của S Hub và cầu nối stdio. Không cần mạng, không cần Ollama.
const { spawn } = require('child_process'); const http = require('http'); const fs = require('fs'); const os = require('os'); const path = require('path');
const A = require('./public/aicore.js');
const { parseRpcBody } = require('./mcpclient.js');
const bridge = require('./mcp-stdio.js');
const T = fs.mkdtempSync(path.join(os.tmpdir(), 'shubai-')); const WS = path.join(T, 'ws');
let pass = 0, fail = 0; const ok = (c, m) => { c ? pass++ : (fail++, console.log('FAIL', m)); if (c) console.log('ok  ', m); };
const SPCR = 'spcr_chat_key_0123456789abcdef';
const P = PORT_4793;
const req = (p, o, headers = {}) => new Promise((res) => { const rq = http.request({ host: '127.0.0.1', port: P, path: p, method: o !== undefined ? 'POST' : 'GET', headers: { ...(o !== undefined ? { Origin: 'http://127.0.0.1:' + P, 'content-type': 'application/json' } : {}), ...headers } }, (r) => { let d = ''; r.on('data', (x) => (d += x)); r.on('end', () => res({ s: r.statusCode, h: r.headers, t: d, j: (() => { try { return JSON.parse(d || '{}'); } catch { return {}; } })() })); }); rq.end(o !== undefined ? JSON.stringify(o) : undefined); });

// ---- lõi (thuần) ----
(async () => {
  const apps = [{ id: 'vps', name: 'S VPS' }, { id: 'zoom', name: 'S Zoom worker' }, { id: 'build', name: 'S Build Hub' }];
  const names = ['hub_status', 'open_app', 'zoom_start', 'zoom_stop', 'vps_servers', 'list_plugins'];
  ok(A.localPlan('mở s vps', { toolNames: names, apps }).calls[0]?.input.id === 'vps', 'bộ hiểu lệnh: "mở s vps" → open_app vps');
  ok(A.localPlan('bật zoom worker giúp mình', { toolNames: names, apps }).calls[0]?.name === 'zoom_start', 'bộ hiểu lệnh: bật zoom');
  ok(A.localPlan('/open_app build', { toolNames: names, apps, firstArg: { open_app: 'id' } }).calls[0]?.input.id === 'build', 'lệnh gạch chéo có tham số đầu');
  ok(A.localPlan('/vps_servers {"x":1}', { toolNames: names }).calls[0]?.input.x === 1, 'lệnh gạch chéo nhận JSON');
  ok(/hiểu các lệnh/.test(A.localPlan('xin chào', { toolNames: names }).text), 'câu lạ → hướng dẫn lệnh');
  ok(A.allowedBy('read', 'edit') === false && A.allowedBy('edit', 'files') === true && A.needsAsk('files'), 'quyền: chỉ xem chặn thao tác; lệnh lớn hỏi trước');
  let step = 0; const ran = [];
  const res = await A.runTurn([{ role: 'user', content: [{ type: 'text', text: 'trạng thái?' }] }], {
    model: async () => (step++ === 0 ? { ok: true, content: [{ type: 'tool_use', id: 't1', name: 'hub_status', input: {} }] } : { ok: true, content: [{ type: 'text', text: 'Ổn.' }] }),
    runTool: async (n) => { ran.push(n); return { text: 'ok' }; }, onUpdate: () => {}, aborted: () => false,
  });
  ok(ran[0] === 'hub_status' && res.messages.length === 4 && res.messages[2].content[0].type === 'tool_result', 'vòng lặp: model gọi lệnh → kết quả → trả lời');
  const fb = await A.runTurn([{ role: 'user', content: [{ type: 'text', text: 'mở s vps' }] }], { model: async () => ({ ok: false, fallback: true, error: 'x' }), localCtx: { toolNames: names, apps }, runTool: async () => ({ text: 'ok' }), onUpdate: () => {}, aborted: () => false });
  ok(fb.source === 'local', 'model báo fallback → bộ hiểu lệnh');
  const oc = A.fromOllama({ content: '```json\n{"name":"hub_status","arguments":{}}\n```' }, new Set(['hub_status']));
  ok(oc[0]?.type === 'tool_use' && oc[0].name === 'hub_status', 'Ollama: nhận lệnh viết dạng JSON trong chữ');
  const ob = A.ollamaBody('qwen3.5:4b', [{ role: 'user', content: [{ type: 'text', text: 'hi' }] }], [{ name: 'hub_status', description: 'x', input_schema: { type: 'object' } }], 'ctx');
  ok(ob.model === 'qwen3.5:4b' && ob.messages[0].role === 'system' && /Socin AI/.test(ob.messages[0].content) && ob.tools[0].function.name === 'hub_status', 'gói Ollama đúng dạng, mặc định Qwen3.5 4B');
  ok(A.cleanLlmConfig({ mode: 'x', model: 'bad model!' }).model === 'qwen3.5:4b' && A.cleanLlmConfig({}).mode === 'auto', 'cấu hình model mặc định');
  // máy trạm lớn: hồ sơ theo RAM, ngữ cảnh chỉnh được, Ollama ở máy khác
  ok(A.machineProfile(16).id === 'small' && A.machineProfile(32).id === 'mid' && A.machineProfile(96).id === 'big' && A.machineProfile(96).worker === 'qwen3.6:35b-a3b-coding' && A.machineProfile(96).clerk === 'qwen3-coder:30b', 'hồ sơ máy theo RAM (96 GB = máy trạm lớn, thợ Qwen3.6 coding, thư ký Qwen3 Coder 30B)');
  ok(A.llmLimits({}, 96).numCtx === 65536 && A.llmLimits({ numCtx: 32768 }, 96).numCtx === 32768 && A.llmLimits({}, 16).numCtx === 16384, 'ngữ cảnh: theo máy (64K) hoặc chọn tay');
  ok(A.cleanLlmConfig({ numCtx: 999 }).numCtx === 4096 && A.cleanLlmConfig({ numCtx: 1e9 }).numCtx === 262144, 'ngữ cảnh giới hạn 4K–256K');
  ok(A.cleanLlmConfig({ url: 'http://mac-studio:11434/' }).url === 'http://mac-studio:11434' && A.cleanLlmConfig({ url: 'http://u:p@x/evil' }).url === A.OLLAMA_URL && A.cleanLlmConfig({ url: 'file:///etc' }).url === A.OLLAMA_URL, 'địa chỉ Ollama: nhận máy khác, chặn tài khoản/đường dẫn lạ');
  ok(A.isLocalUrl('http://127.0.0.1:11434') && !A.isLocalUrl('http://mac-studio:11434'), 'phân biệt Ollama trên máy và máy khác');
  ok(A.cleanLlmConfig({ model: 'qwen3.6:35b-a3b-coding' }).model === 'qwen3.6:35b-a3b-coding' && A.LOCAL_MODELS.some((m) => m.id === 'qwen3-coder:30b' && m.big) && !A.LOCAL_MODELS.some((m) => m.id === 'qwen3-coder-next'), 'có model lớn cho máy 64 GB+');
  const many = Array.from({ length: 100 }, (_, i) => ({ name: 't' + i, description: 'x', input_schema: { type: 'object' } }));
  const big = A.ollamaBody('qwen3-coder:30b', [{ role: 'user', content: [{ type: 'text', text: 'hi' }] }], many, '', 'SYS', { numCtx: 65536, toolsMax: 80 });
  ok(big.options.num_ctx === 65536 && big.tools.length === 80 && A.ollamaBody('m', [], many, '').tools.length === 40, 'máy lớn: ngữ cảnh 64K, 80 lệnh; mặc định vẫn 16K, 40 lệnh');
  const ctx = A.contextText({ project: { name: 'VPS khách', instructions: 'Luôn kiểm tra trước', notes: [{ title: 'Quy trình', text: 'B1...' }] } });
  ok(/VPS khách/.test(ctx) && /Luôn kiểm tra/.test(ctx) && /Quy trình/.test(ctx), 'ngữ cảnh dự án gồm hướng dẫn và tài liệu');
  ok(parseRpcBody('event: message\ndata: {"jsonrpc":"2.0","id":3,"result":{"x":1}}\n\n', 'text/event-stream', 3).result.x === 1, 'đọc trả lời MCP dạng SSE');
})();

// ---- Socin giả ----
let gpuSeen = null; let estSeen = null; let aiRunSeen = null; let gpuBatchSeen = null; let proposalSeen = null; let agentSeen = null; let loginSeen = null; let libCalls = 0;
const socin = http.createServer((q, r) => {
  const j = (c, o) => { r.writeHead(c, { 'Content-Type': 'application/json' }); r.end(JSON.stringify(o)); };
  let b = ''; q.on('data', (d) => (b += d)); q.on('end', () => {
    if (q.url === '/api/integration/creator/login') { const x = JSON.parse(b); loginSeen = x; return x.username === 'lucid' && x.password === 'Mat-khau-dai-123' ? j(201, { api_key: SPCR, key_name: 'Socin Studio · ' + x.device, user: { username: 'lucid' } }) : j(401, { error: 'invalid_credentials', message: 'Sai tên đăng nhập hoặc mật khẩu' }); }
    if (q.headers.authorization !== 'Bearer ' + SPCR) return j(401, { error: 'unauthorized' });
    if (q.url === '/api/integration/creator/me') return j(200, { name: 'Lucid', admin: true, owner: true, tenant: 'Socin' });
    if (q.url === '/api/integration/creator/ai/info') return j(200, { enabled: true, provider: 'anthropic', provider_label: 'Claude (Anthropic)', model: 'claude-sonnet-5-5', source: 'main' });
    if (q.url === '/api/integration/creator/plugins') return j(200, { version: 1, plugins: [{ id: 'sdraw', name: 'S Draw', icon: '📐', category: 'design', kind: 'mcp-http', url: 'auto', needsSocin: false, offline: true, description: 'x' }, { id: 'socin', name: 'Socin', icon: '🌐', category: 'socin', kind: 'builtin', needsSocin: true, offline: false, description: 'y' }], store: [{ code: 'ai', kind: 'ai', name: 'Gói AI', description: 'Thêm lượt', price_vnd: 100000, recurring: true }], store_url: 'https://app.socin.test/#store' });
    if (q.url.startsWith('/api/integration/creator/knowledge/search')) { const sp = new URL(q.url, 'http://x').searchParams; return j(200, { hits: [{ doc_id: 'rule.facebook', status: 'ap-dung', text: 'Luật Facebook: AI soạn, người bấm. q=' + sp.get('q') + (sp.get('product') ? ' product=' + sp.get('product') : '') }, { doc_id: 'skill.sclean.don-dep-an-toan', status: 'nhap', text: 'Dọn dẹp vào Thùng rác.' }] }); }
    if (q.url === '/api/integration/creator/knowledge/library') { libCalls++; return j(200, { pack: 'socin-library', products: [{ id: 'sclean', name: 'S Clean', icon: '🧹', ai: true, counts: { skill: 1, mcp: 0 }, docs: [{ id: 'skill.sclean.don-dep-an-toan', title: 'Dọn dẹp', type: 'skill', status: 'nhap', summary: 'x' }], mcp: { servers: [], tools: [], plugins: [] } }, { id: 'studio', name: 'Socin Studio', icon: '🧭', ai: true, counts: { skill: 0, mcp: 1 }, docs: [], mcp: { servers: [{ id: 'socin-hub', name: 'S Hub' }], tools: [{ name: 'hub_status', access: 'read', description: 'x', server: 'socin-hub' }], plugins: [] } }] }); }
    if (q.url === '/api/integration/creator/knowledge/proposals' && q.method === 'POST') { proposalSeen = JSON.parse(b); return j(201, { id: 'p1', doc_id: 'playbook.thu', status: 'pending' }); }
    if (q.url === '/api/integration/creator/knowledge') return j(200, { hash: 'h1', brief: '# Luật cốt lõi\n1. Tiếng Việt.' });
    if (q.url === '/api/integration/creator/gpu/models') return j(200, { allowed: true, mode: 'auto', limits: { daily_usd: 10 }, spent: { today_usd: 0 }, models: [{ id: 'flux-dev', name: 'Flux dev', kind: 'image', description: 'prompt', ready: true, provider: 'fal', est_usd: 0.025, est_sec: 6 }] });
    if (q.url === '/api/integration/creator/gpu/estimate') { estSeen = JSON.parse(b); return j(200, { model: 'flux-dev', model_name: 'Flux dev', provider: 'fal', provider_name: 'fal.ai', mock: false, count: estSeen.count, est_usd_each: 0.025, est_usd_total: 0.25, est_vnd_total: 6500, est_sec_each: 6, allowed: true, within_limits: true, limit_message: null, batch: { now_in_window: false, start_hour: 23, end_hour: 6, min_jobs: 5 } }); }
    if (q.url === '/api/integration/creator/ai/run') { aiRunSeen = JSON.parse(b); return j(200, { text: 'Bài viết thử', feature: aiRunSeen.feature }); }
    if (q.url === '/api/integration/creator/gpu/jobs' && q.method === 'POST' && JSON.parse(b).priority === 'batch') { gpuBatchSeen = JSON.parse(b); return j(201, { id: '11111111-2222-3333-4444-666666666666', model_name: 'Flux dev', provider_name: 'fal.ai', status: 'queued', est_usd: 0.025, batch: true }); }
    if (q.url === '/api/integration/creator/gpu/jobs' && q.method === 'POST') { gpuSeen = JSON.parse(b); return j(201, { id: '11111111-2222-3333-4444-555555555555', model_name: 'Flux dev', provider_name: 'fal.ai', status: 'succeeded', gpu_seconds: 4.1, cost_usd: 0.025, cost_vnd: 650, est_usd: 0.025, output: { images: [{ url: 'https://fal.media/x.png' }] } }); }
    if (q.url.startsWith('/api/integration/creator/gpu/jobs/11111111-2222-3333-4444-555555555555')) return j(200, { id: '11111111-2222-3333-4444-555555555555', model_name: 'Flux dev', provider_name: 'fal.ai', status: 'running', est_usd: 0.025 });
    if (q.url === '/api/integration/creator/accounts') return j(200, { accounts: [{ id: 'a1', platform: 'tiktok', display_name: 'TikTok A' }] });
    if (q.url === '/api/integration/creator/ai/agent') { agentSeen = JSON.parse(b); return j(200, { content: [{ type: 'text', text: 'Chào từ AI Socin' }], provider: 'anthropic', model: 'claude-sonnet-5-5' }); }
    j(404, {});
  });
});

// ---- máy chủ MCP giả (HTTP, trả SSE, có phiên) ----
let mcpAuth = '';
const fakeMcp = http.createServer((q, r) => {
  let b = ''; q.on('data', (d) => (b += d)); q.on('end', () => {
    mcpAuth = q.headers.authorization || '';
    const m = JSON.parse(b || '{}');
    if (m.id === undefined) { r.writeHead(202); return r.end(); }
    const reply = (result) => { r.writeHead(200, { 'Content-Type': 'text/event-stream', 'mcp-session-id': 'sess1' }); r.end(`event: message\ndata: ${JSON.stringify({ jsonrpc: '2.0', id: m.id, result })}\n\n`); };
    if (m.method === 'initialize') return reply({ protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'fake' } });
    if (q.headers['mcp-session-id'] !== 'sess1') { r.writeHead(400); return r.end(); }
    if (m.method === 'tools/list') return reply({ tools: [{ name: 'echo', description: 'Lặp lại', inputSchema: { type: 'object', properties: { text: { type: 'string' } } }, annotations: { readOnlyHint: true } }, { name: 'wipe', description: 'Xoá', inputSchema: { type: 'object' }, annotations: { destructiveHint: true } }] });
    if (m.method === 'tools/call') return reply({ content: [{ type: 'text', text: 'echo: ' + (m.params.arguments.text || '') }] });
    reply({});
  });
});
// máy chủ MCP stdio giả
const STDIO = path.join(T, 'stdio-mcp.js');
fs.writeFileSync(STDIO, `let b='';process.stdin.on('data',d=>{b+=d;let i;while((i=b.indexOf('\\n'))>=0){const l=b.slice(0,i);b=b.slice(i+1);if(!l.trim())continue;const m=JSON.parse(l);if(m.id===undefined)continue;const out=(result)=>process.stdout.write(JSON.stringify({jsonrpc:'2.0',id:m.id,result})+'\\n');if(m.method==='initialize')out({protocolVersion:'2025-06-18',capabilities:{}});else if(m.method==='tools/list')out({tools:[{name:'add',description:'Cộng',inputSchema:{type:'object'},annotations:{readOnlyHint:true}}]});else if(m.method==='tools/call')out({content:[{type:'text',text:String(m.params.arguments.a+m.params.arguments.b)}]});}});`);

let srv;
socin.listen(0, () => fakeMcp.listen(0, async () => {
  const SOCIN = 'http://127.0.0.1:' + socin.address().port; const MCPURL = `http://127.0.0.1:${fakeMcp.address().port}/mcp`;
  const cfgFile = path.join(T, 'config.json');
  fs.writeFileSync(cfgFile, JSON.stringify({ port: P, workspace: WS }));
  srv = spawn(process.execPath, ['server.js'], { cwd: __dirname, env: { ...process.env, SHUB_CONFIG: cfgFile, SDRAW_USERDATA: path.join(T, 'no-sdraw'), SHUB_GEMINI_HOME: path.join(T, 'gh'), CODEX_HOME: path.join(T, 'codex') }, stdio: ['ignore', 'pipe', 'inherit'] });
  for (let i = 0; i < 40; i++) { await new Promise((r) => setTimeout(r, 200)); if ((await req('/api/env').catch(() => ({}))).s === 200) break; }
  // mã giao diện (uiauth.js): server tạo ở <workspace>/socin-studio/ui-key, giao diện gửi qua cookie
  const UIK = fs.readFileSync(path.join(WS, 'socin-studio', 'ui-key'), 'utf8').trim();
  const UH = { 'x-socin-ui': UIK };
  try {
    ok(/^[A-Za-z0-9_-]{43}$/.test(UIK) && (fs.statSync(path.join(WS, 'socin-studio', 'ui-key')).mode & 0o777) === 0o600, 'mã giao diện: 32 byte ngẫu nhiên, tệp mode 600');
    ok((await req('/api/ai/gateway')).s === 401 && (await req('/api/ai/gateway', { enabled: true, mode: 'full' })).s === 401, 'không có mã giao diện: không đọc hay đổi được cổng MCP');
    ok((await req('/api/ai/gateway', { enabled: true }, { 'x-socin-ui': 'sai' + UIK.slice(3) })).s === 401 && (await req('/api/ai/gateway/claude-code', {})).s === 401, 'mã sai cũng bị chặn, cả các nút thêm vào IDE');
    ok((await req('/api/ai/mcp/servers', { name: 'X', kind: 'mcp-stdio', command: 'touch', args: ['/tmp/x'] })).s === 401 && (await req('/api/ai/mcp/toggle', { id: 'sdraw', enabled: false })).s === 401 && (await req('/api/ai/mcp/remove', { id: 'sdraw' })).s === 401, 'không có mã: không thêm, bật tắt, gỡ máy chủ MCP (lệnh chạy trên máy)');
    ok((await req('/api/ai/mcp/servers')).s === 200, 'xem danh sách máy chủ MCP không cần mã');
    const lk = await req('/?k=' + UIK + '&p=1'); ok(lk.s === 302 && lk.h.location === '/?p=1' && new RegExp('^socin_ui=' + UIK + '; Path=/; HttpOnly; SameSite=Strict').test(String(lk.h['set-cookie'])), 'mở /?k=<mã>: đặt cookie HttpOnly SameSite=Strict, bỏ k khỏi địa chỉ');
    const lk2 = await req('/?k=sai'); ok(lk2.s === 200 && !lk2.h['set-cookie'], 'mở bằng mã sai: không đặt cookie');
    ok((await req('/api/ai/gateway', undefined, { cookie: 'a=1; socin_ui=' + UIK })).s === 200, 'giao diện có cookie: xem được cổng MCP');
    const home = await req('/'); ok(home.s === 200 && /Socin Studio/.test(home.t) && /chat\.js/.test(home.t), 'trang chính là Socin Studio');
    ok((await req('/apps.html')).t.includes('CATS'), 'trang Ứng dụng (S Hub cũ) vẫn còn');
    let tools = (await req('/api/ai/tools')).j.tools.map((t) => t.name);
    ok(tools.includes('hub_status') && tools.includes('open_app') && !tools.some((n) => n.startsWith('socin_') && n !== 'socin_find' && n !== 'socin_run'), 'sổ lệnh: lệnh S Hub có, lệnh Socin ẩn khi offline');
    ok(!tools.includes('xpub') && !tools.some((n) => /xpub|sweep/.test(n)), 'không có lệnh ví');
    const st = await req('/api/ai/call', { name: 'hub_status', input: {} });
    ok(!st.j.isError && /apps/.test(st.j.text), 'chạy lệnh hub_status');
    ok((await req('/api/ai/call', { name: 'vps_deploy', input: { server: 'x', project: 'y' } })).j.isError, 'lệnh lớn chưa đồng ý thì không chạy');
    ok((await req('/api/ai/call', { name: 'zoom_start', input: {}, mode: 'read' })).j.isError, 'quyền Chỉ xem chặn lệnh thao tác');
    ok((await req('/api/ai/call', { name: 'hub_status', input: {} }, { Origin: 'https://evil.example' })).s === 403, 'trang web lạ không gọi được lệnh');
    const op = await req('/api/ai/call', { name: 'open_app', input: { id: 'vps' } });
    ok(op.j.open && op.j.open.id === 'vps', 'open_app trả thông tin để mở ở khung bên');
    ok((await req('/api/ai/account')).j.linked === false, 'chưa đăng nhập Socin');
    ok((await req('/api/ai/socin', { messages: [], tools: [] })).j.fallback === true, 'AI Socin khi offline → fallback');
    ok((await req('/api/ai/plugins')).j.source === 'offline', 'kho plugin offline khi chưa đăng nhập');

    // đăng nhập Socin (lưu chung với S Creator)
    const bad = await req('/api/ai/login', { baseUrl: SOCIN, username: 'lucid', password: 'sai-mat-khau' });
    ok(bad.s === 401 && /Sai tên đăng nhập/.test(bad.j.error), 'đăng nhập sai mật khẩu: báo lỗi của Socin');
    ok((await req('/api/ai/account')).j.linked === false, 'sai mật khẩu thì chưa liên kết');
    const lg = await req('/api/ai/login', { baseUrl: SOCIN + '/', username: 'lucid', password: 'Mat-khau-dai-123' });
    ok(lg.s === 200 && lg.j.ok && loginSeen.device.length > 0, 'đăng nhập bằng mật khẩu: Socin cấp khoá cho máy này');
    const crf = fs.readFileSync(path.join(WS, 'creator', 'settings.json'), 'utf8');
    ok(crf.includes(SPCR) && !crf.includes('Mat-khau-dai-123') && (fs.statSync(path.join(WS, 'creator', 'settings.json')).mode & 0o777) === 0o600, 'lưu khoá (mode 600), không lưu mật khẩu');
    ok((await req('/api/ai/login', { baseUrl: 'http://evil.example', username: 'a', password: 'b' })).s === 400, 'chặn địa chỉ không phải https');
    const acc = (await req('/api/ai/account')).j;
    ok(acc.linked && acc.me.name === 'Lucid' && acc.ai.provider === 'anthropic', 'thông tin tài khoản và AI doanh nghiệp');
    tools = (await req('/api/ai/tools')).j.tools.map((t) => t.name);
    ok(tools.includes('socin_accounts') && tools.includes('socin_create_draft'), 'lệnh Socin hiện sau khi đăng nhập');
    ok(/TikTok A/.test((await req('/api/ai/call', { name: 'socin_accounts', input: {} })).j.text), 'lệnh Socin gọi API Socin bằng khoá S Creator');
    ok(/flux-dev/.test((await req('/api/ai/call', { name: 'gpu_models', input: {} })).j.text), 'GPU: xem model trên Socin');
    ok((await req('/api/ai/call', { name: 'gpu_run', input: { model: 'flux-dev', input: { prompt: 'ghế' } } })).j.isError && !gpuSeen, 'GPU: chạy model tốn phí phải hỏi trước');
    const gr = (await req('/api/ai/call', { name: 'gpu_run', input: { model: 'flux-dev', input: { prompt: 'ghế' }, source: 'agent' }, confirmed: true })).j;
    ok(/fal\.ai: xong/.test(gr.text) && /fal\.media\/x\.png/.test(gr.text) && /650đ/.test(gr.text) && gpuSeen.source === 'agent' && gpuSeen.wait === 50 && gpuSeen.input.prompt === 'ghế', 'GPU: chạy model, trả chi phí và link kết quả');
    ok(/gpu_job/.test((await req('/api/ai/call', { name: 'gpu_job', input: { id: '11111111-2222-3333-4444-555555555555' } })).j.text), 'GPU: job còn chạy thì hướng dẫn xem lại');
    const est = (await req('/api/ai/call', { name: 'gpu_estimate', input: { model: 'flux-dev', count: 10 } })).j;
    ok(!est.isError && /\$0\.25/.test(est.text) && /6\.500đ/.test(est.text) && /23h/.test(est.text) && estSeen.count === 10, 'GPU: ước tính chi phí trước khi chạy (không cần hỏi)');
    const gb = (await req('/api/ai/call', { name: 'gpu_run', input: { model: 'flux-dev', input: { prompt: 'ghế' }, source: 'flow', priority: 'batch' }, confirmed: true })).j;
    ok(/hàng chờ gom lô/.test(gb.text) && gpuBatchSeen.priority === 'batch' && gpuBatchSeen.wait === undefined, 'GPU: job gom lô vào hàng chờ, không chờ 50 giây');
    const ar = (await req('/api/ai/call', { name: 'ai_run', input: { prompt: 'Viết bài', feature: 'fbpage_ai' } })).j;
    ok(!ar.isError && /Bài viết thử/.test(ar.text) && aiRunSeen.feature === 'fbpage_ai' && aiRunSeen.quality === 'fast', 'ai_run: viết bằng AI Socin, mặc định tiết kiệm');
    ok(/AI soạn, người bấm\. q=đăng nhóm/.test((await req('/api/ai/call', { name: 'knowledge_search', input: { q: 'đăng nhóm' } })).j.text), 'tra kho tri thức Socin');
    ok((await req('/api/ai/call', { name: 'knowledge_propose', input: { type: 'playbook', title: 'Thử', summary: 'Một quy trình thử.', body: '## Bước\nLàm thử.' } })).j.isError && !proposalSeen, 'đề xuất tri thức phải hỏi trước');
    const kp = await req('/api/ai/call', { name: 'knowledge_propose', input: { type: 'playbook', title: 'Thử', summary: 'Một quy trình thử.', body: '## Bước\nLàm thử.' }, confirmed: true });
    ok(!kp.j.isError && /hàng chờ/.test(kp.j.text) && proposalSeen.source === 'studio' && proposalSeen.title === 'Thử', 'đề xuất tri thức gửi lên Socin sau khi đồng ý');
    // màn Skill & MCP: thư viện từ Socin (lưu bản gần nhất), bật tắt lệnh và skill
    const lib = (await req('/api/ai/library')).j;
    ok(lib.source === 'socin' && lib.products.length === 2 && lib.tools.some((t) => t.name === 'hub_status' && t.enabled), 'thư viện skill + MCP lấy từ Socin, kèm lệnh trên máy');
    ok((await req('/api/ai/library')).j.source === 'cache' && libCalls === 1, 'thư viện dùng bản lưu, không gọi Socin mỗi lần');
    ok(/product=sclean/.test((await req('/api/ai/call', { name: 'knowledge_search', input: { q: 'dọn', product: 'sclean' } })).j.text), 'tra kho lọc theo sản phẩm');
    ok((await req('/api/ai/library/toggle', { kind: 'tool', id: 'hub_status', enabled: false })).j.ok, 'tắt một lệnh');
    ok(!(await req('/api/ai/tools')).j.tools.some((t) => t.name === 'hub_status'), 'lệnh tắt không còn trong sổ lệnh của trợ lý');
    ok(/đang tắt/.test((await req('/api/ai/call', { name: 'hub_status', input: {} })).j.text), 'gọi lệnh đã tắt bị từ chối');
    ok((await req('/api/ai/library')).j.tools.some((t) => t.name === 'hub_status' && !t.enabled), 'màn Skill & MCP vẫn thấy lệnh đã tắt');
    await req('/api/ai/library/toggle', { kind: 'tool', id: 'hub_status', enabled: true });
    ok((await req('/api/ai/tools')).j.tools.some((t) => t.name === 'hub_status'), 'bật lại lệnh');
    await req('/api/ai/library/toggle', { kind: 'skill', id: 'skill.sclean.don-dep-an-toan', enabled: false });
    ok(!/Thùng rác/.test((await req('/api/ai/call', { name: 'knowledge_search', input: { q: 'dọn' } })).j.text), 'skill tắt bị bỏ khỏi kết quả tra kho');
    ok((await req('/api/ai/library/toggle', { kind: 'x', id: 'a' })).s === 400, 'toggle sai loại bị từ chối');
    const ag = await req('/api/ai/socin', { messages: [{ role: 'user', content: [{ type: 'text', text: 'chào' }] }], tools: [{ name: 'hub_status', description: 'x', input_schema: { type: 'object' } }], context: 'Dự án: A' });
    ok(ag.j.ok && ag.j.content[0].text === 'Chào từ AI Socin' && agentSeen.tools[0].name === 'hub_status' && agentSeen.context === 'Dự án: A', 'AI Socin: gửi lịch sử + lệnh + ngữ cảnh, nhận khối trả lời');
    const many = Array.from({ length: 260 }, (_, i) => ({ name: i === 200 ? 'vps_deploy' : 'mcp_x_tool' + i, description: i === 200 ? 'Triển khai repo lên VPS' : 'Lệnh MCP thử ' + i + ' ' + 'mô tả dài '.repeat(40), input_schema: { type: 'object' } }));
    await req('/api/ai/socin', { messages: [{ role: 'user', content: [{ type: 'text', text: 'triển khai bản mới lên VPS' }] }], tools: many });
    ok(agentSeen.tools.length <= 120 && agentSeen.tools.length > 0 && agentSeen.tools[0].name === 'vps_deploy' && JSON.stringify(agentSeen.tools).length <= 180000, 'nhiều lệnh (260): gửi tối đa 120, lệnh hợp câu hỏi đứng đầu (giới hạn 160 lệnh của Socin)');
    const pl = (await req('/api/ai/plugins')).j;
    ok(pl.source === 'socin' && pl.store[0].name === 'Gói AI' && pl.servers.some((s) => s.id === 'sdraw'), 'kho plugin từ Socin + Store, S Draw có sẵn');

    // máy chủ MCP khác
    ok((await req('/api/ai/mcp/servers', { name: 'Fake', kind: 'mcp-http', url: MCPURL, token: 'tok_fake_1234' }, UH)).j.server.hasToken, 'thêm máy chủ MCP HTTP (mã khoá không trả về)');
    ok(!(await req('/api/ai/mcp/servers')).t.includes('tok_fake_1234'), 'mã khoá máy chủ MCP không lộ ra trình duyệt');
    const tst = (await req('/api/ai/mcp/test', { id: 'fake' })).j;
    ok(tst.ok && tst.tools.length === 2 && mcpAuth === 'Bearer tok_fake_1234', 'thử máy chủ MCP: initialize + phiên + tools/list qua SSE');
    tools = (await req('/api/ai/tools')).j.tools;
    const echo = tools.find((t) => t.name === 'mcp_fake__echo'); const wipe = tools.find((t) => t.name === 'mcp_fake__wipe');
    ok(echo && echo.access === 'read' && wipe && wipe.access === 'files', 'lệnh MCP vào sổ lệnh, quyền theo annotations');
    ok((await req('/api/ai/call', { name: 'mcp_fake__echo', input: { text: 'xin chào' } })).j.text === 'echo: xin chào', 'gọi lệnh MCP HTTP');
    ok((await req('/api/ai/call', { name: 'mcp_fake__wipe', input: {} })).j.isError, 'lệnh MCP phá huỷ phải hỏi trước');
    ok((await req('/api/ai/mcp/servers', { name: 'Calc', kind: 'mcp-stdio', command: process.execPath, args: [STDIO] }, UH)).j.server.id === 'calc', 'thêm máy chủ MCP stdio');
    ok((await req('/api/ai/call', { name: 'mcp_calc__add', input: { a: 2, b: 3 } })).j.text === '5', 'gọi lệnh MCP stdio');
    const sd = (await req('/api/ai/mcp/test', { id: 'sdraw' })).j;
    ok(!sd.ok && /S Draw chưa mở/.test(sd.error), 'S Draw chưa bật cổng → báo rõ');

    // cổng MCP của S Hub
    ok((await req('/mcp', { jsonrpc: '2.0', id: 1, method: 'initialize' })).s === 503, 'cổng MCP mặc định tắt');
    const gw = (await req('/api/ai/gateway', { enabled: true }, UH)).j;
    ok(gw.enabled && gw.token.length >= 24 && /\/mcp$/.test(gw.url), 'bật cổng MCP, sinh mã khoá');
    ok((await req('/mcp', { jsonrpc: '2.0', id: 1, method: 'initialize' })).s === 401, 'cổng MCP cần mã khoá');
    ok(/^claude mcp add socin --scope user -e SHUB_WORKSPACE=\S+ -- \S+ \S*mcp-stdio\.js$/.test(gw.claudeCodeCmd) && !gw.claudeCodeCmd.includes(gw.token), 'lệnh cài cho Claude Code: stdio, phạm vi user, không chứa mã khoá');
    fs.mkdirSync(path.join(T, 'gh', '.gemini'), { recursive: true }); fs.writeFileSync(path.join(T, 'gh', '.gemini', 'settings.json'), JSON.stringify({ theme: 'Dracula', mcpServers: { khac: { command: 'x' } } }));
    const gm = (await req('/api/ai/gateway/gemini', {}, UH)).j; const gj = JSON.parse(fs.readFileSync(path.join(T, 'gh', '.gemini', 'settings.json'), 'utf8'));
    ok(gm.ok && gj.theme === 'Dracula' && gj.mcpServers.khac && /mcp-stdio\.js$/.test(gj.mcpServers.socin.args[0]) && gj.mcpServers.socin.env.SHUB_WORKSPACE && !JSON.stringify(gj).includes(gw.token) && fs.existsSync(path.join(T, 'gh', '.gemini', 'settings.json.bak-shub')), 'Thêm vào Gemini CLI: giữ cấu hình cũ, stdio, không chứa mã khoá, có sao lưu');
    fs.mkdirSync(path.join(T, 'codex'), { recursive: true }); fs.writeFileSync(path.join(T, 'codex', 'config.toml'), 'model = "gpt-5"\n\n[mcp_servers.socin]\ncommand = "cu"\n\n[mcp_servers.socin.env]\nA = "1"\n\n[mcp_servers.khac]\ncommand = "y"\n');
    await req('/api/ai/gateway/codex', {}, UH); const cx = (await req('/api/ai/gateway/codex', {}, UH)).j; const ct = fs.readFileSync(path.join(T, 'codex', 'config.toml'), 'utf8');
    ok(cx.ok && /^model = "gpt-5"/.test(ct) && /\[mcp_servers\.khac\]\ncommand = "y"/.test(ct) && (ct.match(/\[mcp_servers\.socin\]/g) || []).length === 1 && !ct.includes('"cu"') && !ct.includes('mcp_servers.socin.env') && /args = \[".*mcp-stdio\.js"\]/.test(ct) && /env = \{ SHUB_WORKSPACE = "/.test(ct) && !ct.includes(gw.token), 'Thêm vào Codex: thay bảng socin cũ (kể cả bảng con), giữ phần khác, bấm 2 lần không nhân đôi');
    const gw2 = (await req('/api/ai/gateway', undefined, UH)).j; ok(gw2.gemini.added && gw2.codex.added, 'cổng MCP báo đã nối Gemini CLI + Codex');
    const H = { Authorization: 'Bearer ' + gw.token };
    const ini = await req('/mcp', { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18' } }, H);
    ok(ini.j.result.serverInfo.name === 'socin-hub', 'initialize qua cổng MCP');
    const tl = (await req('/mcp', { jsonrpc: '2.0', id: 2, method: 'tools/list' }, H)).j.result.tools.map((t) => t.name);
    ok(tl.includes('hub_status') && !tl.includes('vps_deploy') && !tl.some((n) => n.startsWith('mcp_')), 'tools/list theo quyền (edit: không có triển khai), không mở lại lệnh MCP khác');
    const tc = (await req('/mcp', { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'hub_status', arguments: {} } }, H)).j.result;
    ok(!tc.isError && /apps/.test(tc.content[0].text), 'tools/call qua cổng MCP');
    ok((await req('/mcp', { jsonrpc: '2.0', method: 'notifications/initialized' }, H)).s === 202, 'thông báo MCP trả 202');
    // cầu nối stdio đọc run.json + mcp.json trong workspace
    const line = await bridge.forwardLine(JSON.stringify({ jsonrpc: '2.0', id: 9, method: 'tools/list' }), () => bridge.target(WS));
    ok(JSON.parse(line).result.tools.length > 5, 'cầu nối stdio cho Claude Desktop chuyển tiếp được');
    ok(JSON.parse(await bridge.forwardLine('{"jsonrpc":"2.0","id":1,"method":"ping"}', () => null)).error.message.includes('S Hub chưa chạy'), 'cầu nối báo rõ khi S Hub chưa chạy');

    // cuộc trò chuyện + dự án
    await req('/api/ai/projects', { projects: [{ id: 'p1', name: 'VPS khách', instructions: 'Kiểm tra trước', notes: [{ title: 'QT', text: 'B1' }] }] });
    await req('/api/ai/chats', { chats: [{ id: 'c1', title: 'Thử', updatedAt: 1, projectId: 'p1', messages: [{ role: 'user', content: [{ type: 'text', text: 'hi' }] }] }] });
    ok((await req('/api/ai/chats')).j.chats[0].projectId === 'p1' && (await req('/api/ai/projects')).j.projects[0].files[0].name === 'QT.md', 'lưu cuộc trò chuyện và dự án (tài liệu cũ thành tệp dự án)');
    await req('/api/ai/chats', { chats: [{ id: 'k1', title: 'Một', updatedAt: 1, messages: [] }, { id: 'k2', title: 'Hai', updatedAt: 2, messages: [] }, { id: 'c1', title: 'Thử', updatedAt: 1, projectId: 'p1', messages: [{ role: 'user', content: [{ type: 'text', text: 'hi' }] }] }] });
    await req('/api/ai/chats/upsert', { chats: [{ id: 'k1', title: 'Một sửa', updatedAt: 9, messages: [] }], remove: ['k2'] });
    const kc = (await req('/api/ai/chats')).j.chats;
    ok(kc.length === 2 && kc[0].title === 'Một sửa' && !kc.some((c) => c.id === 'k2') && kc.some((c) => c.id === 'c1'), 'lưu riêng cuộc trò chuyện vừa đổi (thêm/sửa/xoá), giữ nguyên các cuộc khác');
    const llm = (await req('/api/ai/llm')).j;
    ok(llm.config.model === 'qwen3.5:4b' && llm.config.mode === 'auto' && llm.choices.length >= 3, 'trạng thái model trên máy, mặc định Qwen3.5 4B, Tự động');
    ok((await req('/api/ai/llm/config', { mode: 'local' })).j.config.mode === 'local', 'đổi chế độ Model');
  } catch (e) { fail++; console.log('FAIL lỗi', e); }
  srv.kill(); socin.close(); fakeMcp.close();
  console.log(`\n${pass} đạt, ${fail} lỗi`); process.exit(fail ? 1 : 0);
}));
