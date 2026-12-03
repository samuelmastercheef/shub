// Nhiều model theo vai trò cho Socin Studio (lõi thuần ở public/rolecore.js):
// - Điều phối (Claude qua AI Socin, dự phòng Gemini rồi model trên máy), Thư ký (Ollama trên máy), Thợ phụ (Gemini, DeepSeek, jcode, Codex).
// - Tự kiểm tra mạng: mất mạng thì mọi vai chuyển sang lõi trên máy; có mạng lại thì quay về như cũ.
// - Thư ký tóm tắt lịch sử dài trước khi gửi Claude (đỡ token), ghi nhật ký dự án ở <workspace>/socin-studio/journal/ (đọc được khi mất mạng).
// - Thợ phụ jcode/Codex nhận việc trọn gói qua dòng lệnh, chạy trong thư mục dự án (Socin Code hỏi người dùng trước khi giao).
// Dữ liệu: roles.json (cấu hình), roles-keys.json (khoá Gemini/DeepSeek, mode 600), roles-usage.json (sổ token), journal/<dự án>.md.
const fs = require('fs');
const path = require('path');
const os = require('os');
const { spawn, spawnSync } = require('child_process');
const R = require('./public/rolecore.js');
const AI = require('./public/aicore.js');
const CodeCore = require('./public/codecore.js');

const GEMINI_URL = 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions';
// DeepSeek: cổng chuẩn OpenAI (api-docs.deepseek.com), khoá lấy ở platform.deepseek.com/api_keys.
const DEEPSEEK_URL = 'https://api.deepseek.com/chat/completions';

module.exports = function socinRoles({ WS, json, body, ai, fetchImpl, bins }) {
  const DIR = path.join(WS, 'socin-studio');
  const JDIR = path.join(DIR, 'journal');
  fs.mkdirSync(JDIR, { recursive: true });
  const F = { cfg: path.join(DIR, 'roles.json'), keys: path.join(DIR, 'roles-keys.json'), usage: path.join(DIR, 'roles-usage.json') };
  const rj = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } };
  const wj = (f, v, mode) => { fs.writeFileSync(f, JSON.stringify(v), mode ? { mode } : undefined); if (mode) try { fs.chmodSync(f, mode); } catch {} };
  const doFetch = fetchImpl || fetch;
  const bad = (m, code = 400) => { const e = new Error(m); e.code = code; throw e; };
  const ENV = { ...process.env, PATH: `${process.env.PATH}:/opt/homebrew/bin:/usr/local/bin:${path.join(os.homedir(), '.local', 'bin')}:${path.join(os.homedir(), '.jcode', 'bin')}`, NO_COLOR: '1', FORCE_COLOR: '0', TERM: 'dumb' };
  const which = (b) => { if (bins && b in bins) return bins[b]; const r = spawnSync('sh', ['-c', `command -v ${b}`], { encoding: 'utf8', env: ENV }); return r.status === 0 ? r.stdout.trim() : ''; };

  const config = () => R.cleanConfig(rj(F.cfg, {}));
  const geminiKey = () => String((rj(F.keys, {}).gemini) || '');
  const deepseekKey = () => String((rj(F.keys, {}).deepseek) || '');
  const usage = () => rj(F.usage, {});
  const record = (u) => { try { wj(F.usage, R.addUsage(usage(), u)); } catch {} };

  // ---------- sức khoẻ các lõi (lưu 15 giây) ----------
  let healthCache = null;
  async function health(force) {
    if (!force && healthCache && Date.now() - healthCache.at < 15000) return healthCache.h;
    const c = config(); const key = geminiKey(); const dsKey = deepseekKey();
    const [socinUp, models] = await Promise.all([ai.socinPing ? ai.socinPing() : Promise.resolve(false), ai.listModels ? ai.listModels() : Promise.resolve(null)]);
    // Có mạng không: tới được Socin là có; chưa đăng nhập Socin thì thử trang kiểm tra công khai của Socin hoặc Google.
    let online = socinUp;
    for (const probe of online ? [] : [key ? 'https://generativelanguage.googleapis.com/' : '', dsKey ? 'https://api.deepseek.com/' : '', 'https://app.socin.org/healthz'].filter(Boolean)) {
      try { await doFetch(probe, { method: 'HEAD', signal: AbortSignal.timeout(3000) }); online = true; break; } catch {}
    }
    let device = false;
    if (models) { try { const st = await ai.llmStatus(); device = !!st.ready; } catch { device = models.length > 0; } }
    const h = { online, socin: socinUp && (!ai.socinLinked || ai.socinLinked()), device, gemini: !!key, deepseek: !!dsKey, jcode: !!which('jcode'), codex: !!which('codex'), codexOss: c.codex.oss };
    healthCache = { at: Date.now(), h };
    return h;
  }
  const markOffline = () => { if (healthCache) healthCache.h = { ...healthCache.h, online: false, socin: false }; };

  // ---------- gọi từng lõi ----------
  const systemFor = (profile, context) => [profile === 'code' ? CodeCore.CODE_SYSTEM : AI.SYSTEM, context ? String(context).slice(0, 24000) : ''].filter(Boolean).join('\n\n');
  /** Gọi một cổng chuẩn OpenAI (Gemini, DeepSeek) bằng khoá riêng của người dùng. */
  async function callOpenAICompat({ name, url, key, model, extra }, messages, tools, context, profile) {
    if (!key) return { ok: false, error: `Chưa nhập khoá ${name}.` };
    let r;
    try {
      r = await doFetch(url, { method: 'POST', headers: { authorization: 'Bearer ' + key, 'content-type': 'application/json' }, signal: AbortSignal.timeout(170000),
        body: JSON.stringify({ model, messages: R.toOpenAI(AI.trimHistory(messages), systemFor(profile, context)), ...(tools && tools.length ? { tools: R.toOpenAITools(AI.pickTools(tools, messages)) } : {}), ...(extra || {}) }) });
    } catch (e) { return { ok: false, error: `Không gọi được ${name} (mất mạng?)`, offline: true }; }
    const d = await r.json().catch(() => ({}));
    const err = Array.isArray(d) ? d[0] && d[0].error : d.error;
    if (!r.ok || err) return { ok: false, error: `${name}: ` + ((err && err.message) || 'HTTP ' + r.status), quota: r.status === 429 || r.status === 402 };
    const ch = d.choices && d.choices[0];
    return { ok: true, content: R.fromOpenAI(ch && ch.message), usage: d.usage ? { input: d.usage.prompt_tokens, output: d.usage.completion_tokens } : null };
  }
  const callGemini = (messages, tools, context, profile) => callOpenAICompat({ name: 'Gemini', url: GEMINI_URL, key: geminiKey(), model: config().gemini.model }, messages, tools, context, profile);
  // DeepSeek V4 mặc định bật "suy nghĩ"; khi gọi lệnh ở chế độ đó phải gửi lại reasoning_content từng lượt, nên tắt đi cho gọn và rẻ.
  const callDeepseek = (messages, tools, context, profile) => callOpenAICompat({ name: 'DeepSeek', url: DEEPSEEK_URL, key: deepseekKey(), model: config().deepseek.model, extra: { thinking: { type: 'disabled' } } }, messages, tools, context, profile);
  async function callEngine(engine, { messages, tools, context, profile }) {
    if (engine === 'socin') { const r = await ai.socinAgent({ messages, tools, context: profile === 'code' ? String(context || '').slice(0, 22000) : CodeCore.socinContext(String(context || '')), profile }); if (r.offline) markOffline(); return r; }
    if (engine === 'gemini') { const r = await callGemini(messages, tools, context, profile); if (r.offline) markOffline(); return r; }
    if (engine === 'deepseek') { const r = await callDeepseek(messages, tools, context, profile); if (r.offline) markOffline(); return r; }
    if (engine === 'device') return ai.llmChat(messages, tools, context, profile === 'code' || profile === 'browser' ? profile : '');
    return { ok: false, error: `${(R.ENGINES[engine] || {}).label || engine} chỉ nhận việc trọn gói (lệnh delegate_task), không trò chuyện từng bước.` };
  }

  /** Hỏi theo vai: thử lần lượt các lõi dùng được. Trả { ok, content, engine, offline, reason, tried }. */
  async function ask({ role = 'lead', messages = [], tools = [], context = '', profile = '' }) {
    const h = await health();
    const p = R.pick(role, config(), h);
    if (!p.engines.length) return { ok: false, offline: p.offline, error: p.offline ? 'Mất mạng và chưa có model trên máy. Cài Ollama và tải model ở nút Model để làm việc offline.' : 'Chưa có lõi nào dùng được cho vai này. Đăng nhập Socin, nhập khoá Gemini/DeepSeek hoặc cài model trên máy.' };
    const tried = [];
    for (const e of p.engines) {
      const r = await callEngine(e, { messages, tools, context, profile });
      tried.push({ engine: e, ok: !!r.ok, error: r.ok ? '' : r.error });
      if (r.ok) {
        const inTok = (r.usage && (r.usage.input || r.usage.input_tokens)) || R.historyTokens(messages) + R.tokens(context);
        const outTok = (r.usage && (r.usage.output || r.usage.output_tokens)) || R.historyTokens([{ content: r.content }]);
        record({ engine: e, input: inTok, output: outTok });
        return { ok: true, content: r.content, engine: e, engineLabel: R.ENGINES[e].label, offline: p.offline || !h.online, reason: tried.length > 1 ? `${R.ENGINES[tried[0].engine].label} lỗi (${tried[0].error}), đã chuyển sang ${R.ENGINES[e].label}.` : p.reason, tried };
      }
      // AI Socin trả lỗi nghiệp vụ (hết hạn mức, không có quyền) mà không cho chuyển thì dừng, trừ khi mất mạng
      if (e === 'socin' && r.fallback === false && !r.offline && r.status && r.status < 500) return { ok: false, error: r.error, engine: e, tried };
    }
    return { ok: false, error: tried.map((t) => `${R.ENGINES[t.engine].label}: ${t.error}`).join(' · '), offline: p.offline, tried };
  }

  /** Thư ký tóm tắt lịch sử cũ. Không có model trên máy thì tóm tắt thô (vẫn đỡ token). */
  /** opts.kind: 'chat' (Trò chuyện) hoặc mặc định (Socin Code); opts.force: người dùng bấm "Nén ngay". */
  async function compress(messages, opts = {}) {
    const c = config(); const plan = R.compressPlan(messages, c, !!opts.force);
    if (!plan.need) return { compressed: false, messages, before: plan.before, after: plan.before, saved: 0 };
    const old = messages.slice(0, plan.cut);
    let summary = '', by = 'rough';
    const h = await health();
    const clerk = R.pick('clerk', c, h).engines[0];
    if (clerk) {
      const r = await callEngine(clerk, { messages: [{ role: 'user', content: [{ type: 'text', text: R.compressPrompt(old, opts.kind) }] }], tools: [], context: '', profile: '' });
      const t = r.ok ? (r.content || []).filter((b) => b.type === 'text').map((b) => b.text).join('\n').trim() : '';
      if (t) { summary = t; by = clerk; record({ engine: clerk, input: R.historyTokens(old), output: R.tokens(t) }); }
    }
    if (!summary) summary = R.roughSummary(old);
    const out = R.applySummary(messages, plan.cut, summary);
    const after = R.historyTokens(out); const saved = Math.max(0, plan.before - after);
    record({ engine: by === 'rough' ? 'device' : by, saved });
    return { compressed: true, messages: out, before: plan.before, after, saved, by, cut: plan.cut, summary };
  }

  // ---------- nhật ký dự án ----------
  const jfile = (project) => { const id = String(project || 'chung').replace(/[^\w-]/g, '_').slice(0, 60) || 'chung'; return path.join(JDIR, id + '.md'); };
  function journalAdd(project, entry) {
    const f = jfile(project);
    if (!fs.existsSync(f)) fs.writeFileSync(f, `# Nhật ký dự án ${String(project || 'chung').slice(0, 60)}\n\n`);
    fs.appendFileSync(f, R.journalLine(entry) + '\n');
    try { const st = fs.statSync(f); if (st.size > 512 * 1024) { const lines = fs.readFileSync(f, 'utf8').split('\n'); fs.writeFileSync(f, [lines[0], '', ...lines.slice(-2000)].join('\n')); } } catch {}
  }
  const journalRead = (project, n = 80) => { try { const lines = fs.readFileSync(jfile(project), 'utf8').split('\n').filter((l) => l.startsWith('- ')); return lines.slice(-n); } catch { return []; } };
  /** Thư ký ghi lại một lượt làm việc: việc xong, việc dở, rủi ro (một dòng mỗi ý). */
  async function journalFromTurn(project, messages, who) {
    const recent = (messages || []).slice(-12);
    const h = await health(); const clerk = R.pick('clerk', config(), h).engines[0];
    let text = '';
    if (clerk) {
      const prompt = 'Ghi nhật ký dự án cho lượt làm việc dưới đây, 1 đến 3 dòng, mỗi dòng bắt đầu bằng XONG:, DỞ: hoặc RỦI RO:, tiếng Việt, ngắn.\n\n' + recent.map((m) => `${m.role === 'user' ? 'NGƯỜI DÙNG' : 'TRỢ LÝ'}: ${R.msgText(m).replace(/\s+/g, ' ').slice(0, 800)}`).join('\n');
      const r = await callEngine(clerk, { messages: [{ role: 'user', content: [{ type: 'text', text: prompt }] }], tools: [], context: '', profile: '' });
      if (r.ok) text = (r.content || []).filter((b) => b.type === 'text').map((b) => b.text).join('\n');
    }
    const lines = text.split('\n').map((l) => l.trim().replace(/^[-*•]\s*/, '')).filter((l) => /^(XONG|DỞ|RỦI RO)\s*:/i.test(l)).slice(0, 3);
    if (!lines.length) { const last = [...recent].reverse().find((m) => m.role === 'user' && m.content.some((b) => b.type === 'text')); if (last) lines.push('XONG: ' + R.msgText(last).slice(0, 200)); }
    for (const l of lines) { const kind = /^XONG/i.test(l) ? 'done' : /^DỞ/i.test(l) ? 'todo' : 'risk'; journalAdd(project, { who: who || 'Thư ký', text: l.replace(/^[^:]+:\s*/, ''), kind }); }
    return journalRead(project, 20);
  }

  // ---------- thợ phụ dòng lệnh (jcode, Codex) ----------
  const running = new Map();
  function runCli(bin, args, cwd, session, timeoutSec) {
    return new Promise((resolve) => {
      const p = spawn(bin, args, { cwd, env: ENV, stdio: ['ignore', 'pipe', 'pipe'] });
      let out = '', err = '', killed = '';
      const kill = (why) => { killed = why; try { p.kill('SIGTERM'); setTimeout(() => { try { p.kill('SIGKILL'); } catch {} }, 3000); } catch {} };
      p.kill2 = kill; if (session) running.set(session, p);
      const t = setTimeout(() => kill(`quá ${timeoutSec} giây`), timeoutSec * 1000);
      p.stdout.on('data', (d) => { out = (out + d).slice(-400000); });
      p.stderr.on('data', (d) => { err = (err + d).slice(-20000); });
      p.on('error', (e) => { clearTimeout(t); running.delete(session); resolve({ code: 1, out, err: err + e.message, killed }); });
      p.on('close', (code) => { clearTimeout(t); running.delete(session); resolve({ code: code ?? 1, out, err, killed }); });
    });
  }
  const gitShort = (cwd) => { const r = spawnSync('git', ['status', '--short'], { cwd, encoding: 'utf8', env: ENV }); return r.status === 0 ? r.stdout.trim() : null; };
  /** Kết quả cuối của jcode run --json (định dạng có thể đổi theo bản: đọc các trường hay gặp, không thì lấy đuôi stdout). */
  function jcodeText(out) {
    const s = String(out || '').trim();
    try { const j = JSON.parse(s); return String(j.final_text || j.finalText || j.text || j.result || j.response || j.message || s); } catch {}
    const last = s.split('\n').reverse().find((l) => /^\{/.test(l)); if (last) { try { const j = JSON.parse(last); return String(j.final_text || j.text || j.result || s.slice(-4000)); } catch {} }
    return s.slice(-4000);
  }

  /** Giao việc trọn gói cho thợ phụ. w: thư mục dự án (của Socin Code). Trả { text, isError }. */
  async function delegate(w, a, session) {
    const task = String(a.task || '').trim(); if (!task) return { text: 'Thiếu nội dung việc (task).', isError: true };
    const h = await health(); const c = config();
    let engine = String(a.engine || 'auto');
    if (engine === 'auto') engine = R.pick('worker', c, h).engines[0] || '';
    if (!engine) return { text: 'Chưa có thợ phụ nào dùng được. Nhập khoá Gemini hoặc DeepSeek, cài jcode hoặc Codex, hoặc cài model trên máy.', isError: true };
    if (!R.usable(engine, h)) return { text: `${(R.ENGINES[engine] || {}).label || engine} chưa dùng được trên máy này${!h.online ? ' (đang mất mạng)' : ''}.`, isError: true };
    const prompt = R.workerPrompt(task, { files: Array.isArray(a.files) ? a.files.map(String) : [], context: a.context });
    const before = gitShort(w.path);
    const timeoutSec = Math.max(60, Math.min(1800, Number(a.timeout) || 900));
    let text = '', ok = true, extra = '';
    if (engine === 'jcode' || engine === 'codex') {
      const bin = which(engine);
      let args;
      if (engine === 'jcode') {
        const off = !h.online; const llm = off || c.jcode.provider === 'ollama' ? (await ai.llmStatus().catch(() => null)) : null;
        const provider = off ? 'ollama' : c.jcode.provider;
        const model = off ? (llm && llm.config.model) : c.jcode.model || (provider === 'ollama' && llm ? llm.config.model : '');
        args = ['run', '--json', '--quiet', '--no-update', '-C', w.path, ...(provider && provider !== 'auto' ? ['-p', provider] : []), ...(model ? ['-m', model] : []), prompt];
      } else {
        const outFile = path.join(os.tmpdir(), `socin-codex-${process.pid}-${Date.now()}.txt`);
        args = ['exec', '--skip-git-repo-check', '--sandbox', 'workspace-write', '-C', w.path, '-o', outFile, ...(c.codex.oss || !h.online ? ['--oss'] : []), prompt];
        extra = outFile;
      }
      const r = await runCli(bin, args, w.path, session, timeoutSec);
      if (engine === 'codex') { try { text = fs.readFileSync(extra, 'utf8').trim(); fs.unlinkSync(extra); } catch {} if (!text) text = r.out.trim().slice(-4000); }
      else text = jcodeText(r.out);
      if (r.killed) { ok = false; text = `Đã dừng thợ phụ (${r.killed}).\n` + text; }
      else if (r.code !== 0) { ok = false; text = `${R.ENGINES[engine].label} thoát mã ${r.code}: ${(r.err || r.out).trim().split('\n').slice(-6).join('\n')}`; }
      record({ engine, input: R.tokens(prompt), output: R.tokens(text) });
    } else {
      // Lõi trò chuyện (Gemini, DeepSeek, model trên máy, AI Socin) làm thợ phụ: chỉ trả lời/đề xuất mã, Điều phối sẽ tự sửa file.
      const r = await callEngine(engine, { messages: [{ role: 'user', content: [{ type: 'text', text: prompt + '\nTrả về mã đề xuất (khối ``` kèm đường dẫn file), không tự sửa file.' }] }], tools: [], context: '', profile: 'code' });
      ok = !!r.ok; text = r.ok ? (r.content || []).filter((b) => b.type === 'text').map((b) => b.text).join('\n') : r.error;
      if (r.ok) record({ engine, input: R.tokens(prompt), output: R.tokens(text) });
    }
    const after = gitShort(w.path);
    const changed = after !== null && after !== before ? `\nFile thay đổi (git status):\n${after || '(không còn thay đổi)'}` : '';
    return { text: `[Thợ phụ: ${R.ENGINES[engine].label}]\n${String(text).slice(0, 20000)}${changed}`, isError: !ok, engine };
  }
  const killDelegate = (session) => { const p = running.get(String(session || '')); if (p) p.kill2('người dùng bấm Dừng'); return !!p; };

  async function status(force) {
    const c = config(); const h = await health(force);
    const picks = {}; for (const r of R.ROLE_IDS) { const p = R.pick(r, c, h); picks[r] = { engine: p.engines[0] || '', label: p.engines[0] ? R.ENGINES[p.engines[0]].label : 'chưa có', reason: p.reason }; }
    return { config: c, health: h, picks, roles: R.ROLES, engines: R.ENGINES, geminiModels: R.GEMINI_MODELS, geminiKey: !!geminiKey(), deepseekModels: R.DEEPSEEK_MODELS, deepseekKey: !!deepseekKey(), usage: R.usageSummary(usage(), 7) };
  }

  // ---------- HTTP /api/roles/* ----------
  const MAXB = 16 * 1024 * 1024;
  const bigBody = (req) => new Promise((resolve, reject) => { let n = 0; const parts = []; req.on('data', (d) => { n += d.length; if (n > MAXB) { reject(Object.assign(new Error('Gói gửi quá lớn'), { code: 413 })); req.destroy(); } else parts.push(d); }); req.on('end', () => { try { resolve(JSON.parse(Buffer.concat(parts).toString('utf8') || '{}')); } catch { resolve({}); } }); });
  const handler = async (req, res, u) => {
    if (!u.pathname.startsWith('/api/roles/')) return false;
    const r = u.pathname.slice(11); const post = req.method === 'POST';
    if (post && !/^application\/json/.test(String(req.headers['content-type'] || ''))) return json(res, 415, { error: 'Cần content-type application/json' }), true;
    try {
      if (r === 'status' && !post) return json(res, 200, await status(u.searchParams.get('refresh') === '1')), true;
      if (r === 'config' && post) {
        const b = await body(req);
        wj(F.cfg, R.cleanConfig({ ...config(), ...b, roles: { ...config().roles, ...(b.roles || {}) }, gemini: { ...config().gemini, ...(b.gemini || {}) }, deepseek: { ...config().deepseek, ...(b.deepseek || {}) }, jcode: { ...config().jcode, ...(b.jcode || {}) }, codex: { ...config().codex, ...(b.codex || {}) } }));
        if (typeof b.geminiKey === 'string') { const k = b.geminiKey.trim(); if (k && !/^[\w-]{20,120}$/.test(k)) bad('Khoá Gemini không đúng dạng (lấy ở aistudio.google.com/apikey).'); wj(F.keys, { ...rj(F.keys, {}), gemini: k }, 0o600); }
        if (typeof b.deepseekKey === 'string') { const k = b.deepseekKey.trim(); if (k && !/^[\w-]{20,200}$/.test(k)) bad('Khoá DeepSeek không đúng dạng (lấy ở platform.deepseek.com/api_keys).'); wj(F.keys, { ...rj(F.keys, {}), deepseek: k }, 0o600); }
        healthCache = null;
        return json(res, 200, await status(true)), true;
      }
      if (r === 'ask' && post) { const b = await bigBody(req); return json(res, 200, await ask({ role: R.ROLES[b.role] ? b.role : 'lead', messages: Array.isArray(b.messages) ? b.messages : [], tools: Array.isArray(b.tools) ? b.tools : [], context: String(b.context || ''), profile: b.profile === 'code' ? 'code' : '' })), true; }
      if (r === 'compress' && post) { const b = await bigBody(req); return json(res, 200, await compress(Array.isArray(b.messages) ? b.messages : [], { kind: b.kind === 'chat' ? 'chat' : '', force: b.force === true })), true; }
      if (r === 'journal' && !post) return json(res, 200, { lines: journalRead(u.searchParams.get('project') || 'chung', 200) }), true;
      if (r === 'journal' && post) { const b = await bigBody(req); if (Array.isArray(b.messages)) return json(res, 200, { lines: await journalFromTurn(b.project, b.messages, b.who) }), true; if (!String(b.text || '').trim()) bad('Thiếu nội dung'); journalAdd(b.project, { text: b.text, kind: b.kind, who: String(b.who || 'Anh').slice(0, 30) }); return json(res, 200, { lines: journalRead(b.project, 20) }), true; }
      return json(res, 404, { error: 'not found' }), true;
    } catch (e) { return json(res, [413, 404].includes(e.code) ? e.code : 400, { error: String(e.message || e) }), true; }
  };
  handler.ask = ask; handler.compress = compress; handler.delegate = delegate; handler.killDelegate = killDelegate; handler.health = health; handler.status = status; handler.journalAdd = journalAdd; handler.journalRead = journalRead;
  return handler;
};
