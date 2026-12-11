const PORT = require('./testport.js'); const PORT_4796 = PORT();
// Test S Creator dùng công cụ chung của Socin Studio: bộ chọn model (ưu tiên trên máy → AI Socin → Claude Code)
// và lệnh creator_* cho trợ lý, agent, Flow (qua cổng MCP). Socin giả, không cần mạng.
const { spawn, spawnSync } = require('child_process'); const http = require('http'); const fs = require('fs'); const os = require('os'); const path = require('path');
const T = fs.mkdtempSync(path.join(os.tmpdir(), 'shubcai-')); const WS = path.join(T, 'ws');
let pass = 0, fail = 0; const ok = (c, m) => { c ? pass++ : (fail++, console.log('FAIL', m)); if (c) console.log('ok  ', m); };
const KEY = 'spcr_creator_ai_0123456789abcdef'; const P = PORT_4796;
const asked = [];
const IDEAS = [{ title: 'Mẹo tiết kiệm', hook: 'Bạn có biết?', angle: 'tiền', format: 'video' }, { title: 'Sai lầm hay gặp', hook: 'Dừng lại!', angle: 'cảnh báo', format: 'video' }];
const SCRIPT = { title: '3 mẹo tiết kiệm', hook: 'Dừng lại!', scenes: [{ seconds: 3, narration: 'Xin chào', text: 'Mẹo 1', visual: 'v', icon: '💡', imagePrompt: 'p' }, { seconds: 3, narration: 'Tạm biệt', text: 'Mẹo 2', visual: 'v', icon: '💰', imagePrompt: 'p' }], captions: { tiktok: { title: 't', text: 'c', hashtags: ['#tiet-kiem'] }, facebook: { title: 'f', text: 'c', hashtags: [] } } };
const socin = http.createServer((q, r) => { let b = ''; q.on('data', (d) => (b += d)); q.on('end', () => {
  const j = (c, o) => { r.writeHead(c, { 'Content-Type': 'application/json' }); r.end(JSON.stringify(o)); };
  if (q.url === '/healthz') return j(200, { ok: true });
  if (q.headers.authorization !== 'Bearer ' + KEY) return j(401, { error: 'unauthorized' });
  if (q.url === '/api/integration/creator/ai/agent') {
    const m = JSON.parse(b); const t = m.messages[0].content[0].text; asked.push({ t, ctx: m.context, tools: (m.tools || []).length });
    if (/6 ý tưởng/.test(t)) return j(200, { content: [{ type: 'text', text: 'Đây nhé: ' + JSON.stringify(IDEAS) }] });
    if (/biên kịch/.test(t)) return j(200, { content: [{ type: 'text', text: JSON.stringify(SCRIPT) }] });
    return j(200, { content: [{ type: 'text', text: 'ok' }] });
  }
  if (q.url === '/api/integration/creator/posts') return j(201, { id: 'post-1' });
  j(404, { error: 'not found' });
}); });
const req = (p, o, headers = {}) => new Promise((res) => { const rq = http.request({ host: '127.0.0.1', port: P, path: p, method: o !== undefined ? 'POST' : 'GET', headers: { ...(o !== undefined ? { Origin: 'http://127.0.0.1:' + P, 'content-type': 'application/json' } : {}), ...headers } }, (r) => { let d = ''; r.on('data', (x) => (d += x)); r.on('end', () => { let j = null; try { j = JSON.parse(d); } catch {} res({ s: r.statusCode, j, t: d }); }); }); rq.on('error', () => res({ s: 0 })); if (o !== undefined) rq.write(JSON.stringify(o)); rq.end(); });
// Máy có Ollama thật thì "ưu tiên trên máy" sẽ dùng nó: bỏ qua các kiểm tra phụ thuộc việc máy KHÔNG có model.
const hasOllama = () => spawnSync('sh', ['-c', 'command -v ollama'], { env: { ...process.env, PATH: `${process.env.PATH}:/opt/homebrew/bin:/usr/local/bin` } }).status === 0;

socin.listen(0, async () => {
  fs.mkdirSync(path.join(WS, 'creator'), { recursive: true });
  fs.writeFileSync(path.join(WS, 'creator', 'settings.json'), JSON.stringify({ socin: { baseUrl: 'http://127.0.0.1:' + socin.address().port, token: KEY } }));
  fs.writeFileSync(path.join(T, 'c.json'), JSON.stringify({ port: P, workspace: WS }));
  const srv = spawn('node', ['server.js'], { cwd: __dirname, env: { ...process.env, SHUB_CONFIG: path.join(T, 'c.json'), SHUB_CLAUDE_BIN: path.join(T, 'khong-co-claude'), SHUB_NO_TIMER: '1' }, stdio: 'ignore' });
  await new Promise((r) => setTimeout(r, 1000));
  const noOllama = !hasOllama() && !(await fetch('http://127.0.0.1:11434/api/tags', { signal: AbortSignal.timeout(1500) }).then(() => true).catch(() => false));
  try {
    const st = (await req('/api/cr/settings')).j.settings;
    ok(st.aiMode === 'offline' && st.studioAi === true, 'mặc định: ưu tiên AI trên máy, đã nối trợ lý Socin AI');
    ok((await req('/api/cr/settings/save', { aiMode: 'gpt' })).s === 400, 'chặn chế độ AI lạ');
    await req('/api/cr/project/save', { name: 'Tiết kiệm', concept: 'Mẹo tiết kiệm cho sinh viên', channels: [{ platform: 'tiktok', accountId: 'acc1', adapter: 'socin' }] });
    const id = 'tiet-kiem';

    if (noOllama) {
      const r = await req('/api/cr/ai/ideas', { id });
      ok(r.j.ok && r.j.project.ideas.length === 2 && r.j.project.ai === 'socin', 'ưu tiên trên máy: máy chưa có model thì chuyển sang AI Socin');
      ok(asked[0] && /S Creator/.test(asked[0].ctx) && asked[0].tools === 0, 'hỏi AI Socin kèm vai S Creator, không kèm lệnh');
      await req('/api/cr/settings/save', { aiMode: 'local' });
      const l = await req('/api/cr/ai/ideas', { id });
      ok(l.s === 503 && /Model trên máy/.test(l.j.error), 'chỉ trên máy: chưa có model thì báo rõ, không gọi online');
    } else console.log('bỏ qua: máy có Ollama thật, không thử nhánh "chưa có model"');

    await req('/api/cr/settings/save', { aiMode: 'claude' });
    const c = await req('/api/cr/ai/ideas', { id });
    ok(c.s === 503 && /Claude Code/.test(c.j.error), 'chỉ Claude Code: chưa cài thì báo rõ');
    await req('/api/cr/settings/save', { aiMode: 'socin' });
    const s = await req('/api/cr/ai/script', { id, idea: 1 });
    ok(s.j.ok && s.j.project.script.scenes.length === 2 && s.j.project.ai === 'socin', 'chỉ AI Socin: viết kịch bản');

    // ---- lệnh creator_* qua cổng MCP (trợ lý, agent, Flow dùng chung sổ lệnh này) ----
    const gw = (await req('/api/ai/gateway', { enabled: true, mode: 'full' }, { 'x-socin-ui': fs.readFileSync(path.join(WS, 'socin-studio', 'ui-key'), 'utf8').trim() })).j; const H = { authorization: 'Bearer ' + gw.token };
    const call = async (name, args) => (await req('/mcp', { jsonrpc: '2.0', id: 9, method: 'tools/call', params: { name, arguments: args } }, H)).j.result;
    const list = (await req('/mcp', { jsonrpc: '2.0', id: 1, method: 'tools/list' }, H)).j.result.tools;
    const want = ['creator_projects', 'creator_project', 'creator_create', 'creator_ideas', 'creator_script', 'creator_render', 'creator_schedule'];
    ok(want.every((n) => list.some((t) => t.name === n)), 'sổ lệnh có đủ 7 lệnh S Creator');
    ok(list.find((t) => t.name === 'creator_schedule').annotations.destructiveHint === true, 'lên lịch đăng là lệnh lớn (hỏi trước)');
    const cr = await call('creator_create', { name: 'Bán bánh', concept: 'Video giới thiệu bánh mì nhà làm', channels: [{ platform: 'tiktok', account_id: 'acc1', account_name: 'shop' }, { platform: 'facebook' }], auto: 'script' });
    ok(!cr.isError && /id ban-banh/.test(cr.content[0].text), 'creator_create tạo dự án và viết luôn kịch bản');
    const pj = JSON.parse((await req('/api/cr/project?id=ban-banh')).t).project;
    ok(pj.script && pj.script.scenes.length === 2 && pj.channels[0].adapter === 'socin' && pj.channels[1].adapter === 'export', 'TikTok có tài khoản → nháp Socin; Facebook → xuất gói (người tự bấm đăng)');
    const v = await call('creator_project', { id: 'ban-banh' });
    ok(/0\. Mẹo tiết kiệm/.test(v.content[0].text) && /"images": "0\/2"/.test(v.content[0].text), 'creator_project: ý tưởng đánh số, số ảnh đã có');
    const id2 = await call('creator_ideas', { id: 'ban-banh' }); ok(!id2.isError, 'creator_ideas đề xuất lại');
    const sc2 = await call('creator_script', { id: 'ban-banh', idea: 1 }); ok(!sc2.isError && /Xin chào/.test(sc2.content[0].text), 'creator_script viết từ ý tưởng 1, trả lời thoại từng cảnh');
    const day = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
    const sch = await call('creator_schedule', { id: 'ban-banh', start_date: day, hours: [19] });
    const pj2 = JSON.parse((await req('/api/cr/project?id=ban-banh')).t).project;
    ok(!sch.isError && pj2.schedule.length === 2 && pj2.schedule.every((x) => x.status === 'queued'), 'creator_schedule xếp lịch 2 kênh, chưa gửi gì');
    const bad = await call('creator_project', { id: '../x' }); ok(bad.isError, 'mã dự án sai bị chặn');
    ok((await req('/api/cr/settings/save', { aiModel: 'qwen3.5:9b; rm -rf' })).s === 400, 'chặn tên model lạ');
    const sm = (await req('/api/cr/settings/save', { aiModel: 'qwen3.5:9b' })).j.settings;
    ok(sm.aiModel === 'qwen3.5:9b' && sm.localModels.some((m) => m.id === 'qwen3.5:9b'), 'chọn model riêng để viết (Qwen3.5 9B), có danh sách model');

    // ---- model riêng: chưa tải thì dùng model của Studio (chạy trong tiến trình, AI giả) ----
    const W2 = path.join(T, 'ws2'); fs.mkdirSync(path.join(W2, 'creator'), { recursive: true });
    fs.writeFileSync(path.join(W2, 'creator', 'settings.json'), JSON.stringify({ aiMode: 'local', aiModel: 'qwen3.5:9b' }));
    let nextBody = {}; let out = null; const seen = [];
    const h = require('./creator.js')({ WS: W2, json: (res, code, o) => { out = { code, ...o }; }, body: async () => nextBody });
    h.setAi({ ask: async ({ pref, model }) => { seen.push(pref + '|' + (model || '')); return model ? { ok: false, error: 'model "qwen3.5:9b" not found, try pulling it first' } : { ok: true, engine: 'device', content: [{ type: 'text', text: JSON.stringify(IDEAS) }] }; } });
    const hit = async (p, b) => { nextBody = b; await h({ method: 'POST' }, {}, new URL('http://x' + p)); return out; };
    await hit('/api/cr/project/save', { name: 'Bánh', concept: 'Video bánh mì nhà làm' });
    const r2 = await hit('/api/cr/ai/ideas', { id: 'banh' });
    ok(r2.ok && r2.project.ai === 'local' && seen.join(',') === 'local|qwen3.5:9b,local|', 'viết bằng 9B; máy chưa tải 9B thì tự dùng model của Studio');
  } catch (e) { fail++; console.log('FAIL lỗi', e); }
  srv.kill(); socin.close(); fs.rmSync(T, { recursive: true, force: true });
  console.log(`\n${pass} đạt, ${fail} lỗi`); process.exit(fail ? 1 : 0);
});
