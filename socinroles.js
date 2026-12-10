// Nhiều model theo vai trò cho Socin Studio (lõi thuần ở public/rolecore.js):
// - Điều phối (Claude qua AI Socin, dự phòng Gemini rồi model trên máy), Thư ký (Ollama trên máy), Thợ phụ (Gemini, jcode, Codex).
// - Tự kiểm tra mạng: mất mạng thì mọi vai chuyển sang lõi trên máy; có mạng lại thì quay về như cũ.
// - Thư ký tóm tắt lịch sử dài trước khi gửi Claude (đỡ token), ghi nhật ký dự án ở <workspace>/socin-studio/journal/ (đọc được khi mất mạng).
// - Thợ phụ jcode/Codex nhận việc trọn gói qua dòng lệnh, chạy trong thư mục dự án (Socin Code hỏi người dùng trước khi giao).
// Dữ liệu: roles.json (cấu hình), roles-keys.json (khoá Gemini, mode 600), roles-usage.json (sổ token), journal/<dự án>.md.
const fs = require('fs');
const path = require('path');
const os = require('os');
const { spawn, spawnSync } = require('child_process');
const R = require('./public/rolecore.js');
const AI = require('./public/aicore.js');
const CodeCore = require('./public/codecore.js');
const T = require('./public/tiercore.js');

const GEMINI_URL = 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions';

module.exports = function socinRoles({ WS, json, body, ai, fetchImpl, bins }) {
  const DIR = path.join(WS, 'socin-studio');
  const JDIR = path.join(DIR, 'journal');
  fs.mkdirSync(JDIR, { recursive: true });
  const F = { cfg: path.join(DIR, 'roles.json'), keys: path.join(DIR, 'roles-keys.json'), usage: path.join(DIR, 'roles-usage.json'), switches: path.join(DIR, 'roles-switches.json') };
  const rj = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } };
  const wj = (f, v, mode) => { fs.writeFileSync(f, JSON.stringify(v), mode ? { mode } : undefined); if (mode) try { fs.chmodSync(f, mode); } catch {} };
  const doFetch = fetchImpl || fetch;
  const bad = (m, code = 400) => { const e = new Error(m); e.code = code; throw e; };
  const ENV = { ...process.env, PATH: `${process.env.PATH}:/opt/homebrew/bin:/usr/local/bin:${path.join(os.homedir(), '.local', 'bin')}:${path.join(os.homedir(), '.jcode', 'bin')}`, NO_COLOR: '1', FORCE_COLOR: '0', TERM: 'dumb' };
  const which = (b) => { if (bins && b in bins) return bins[b]; const r = spawnSync('sh', ['-c', `command -v ${b}`], { encoding: 'utf8', env: ENV }); return r.status === 0 ? r.stdout.trim() : ''; };

  const config = () => R.cleanConfig(rj(F.cfg, {}));
  const geminiKey = () => String((rj(F.keys, {}).gemini) || '');
  const usage = () => rj(F.usage, {});
  const record = (u) => { try { wj(F.usage, R.addUsage(usage(), u)); } catch {} };

  // ---------- sức khoẻ các lõi (lưu 15 giây) ----------
  let healthCache = null;
  let cool = {}; // lõi đang tạm nghỉ sau khi lỗi: { engine: { cls, fails, until, at, error } }
  async function health(force) {
    if (!force && healthCache && Date.now() - healthCache.at < 15000) return healthCache.h;
    const c = config(); const key = geminiKey();
    const [socinUp, models] = await Promise.all([ai.socinPing ? ai.socinPing() : Promise.resolve(false), ai.listModels ? ai.listModels() : Promise.resolve(null)]);
    // Có mạng không: tới được Socin là có; chưa đăng nhập Socin thì thử trang kiểm tra công khai của Socin hoặc Google.
    let online = socinUp;
    for (const probe of online ? [] : [key ? 'https://generativelanguage.googleapis.com/' : '', 'https://app.socin.org/healthz'].filter(Boolean)) {
      try { await doFetch(probe, { method: 'HEAD', signal: AbortSignal.timeout(3000) }); online = true; break; } catch {}
    }
    let device = false;
    if (models) { try { const st = await ai.llmStatus(); device = !!st.ready; } catch { device = models.length > 0; } }
    const h = { online, socin: socinUp && (!ai.socinLinked || ai.socinLinked()), device, gemini: !!key, claude: !!which('claude'), jcode: !!which('jcode'), opencode: !!which('opencode'), codex: !!which('codex'), codexOss: c.codex.oss };
    healthCache = { at: Date.now(), h };
    // Có mạng lại: lõi đám mây đang nghỉ vì mất kết nối được thử lại ngay (lỗi khoá/hạn mức vẫn nghỉ đủ giờ)
    if (online) for (const [e, x] of Object.entries(cool)) if (x.cls === 'network' && h[e]) cool = R.noteOk(cool, e);
    return h;
  }
  // ---------- lõi đang tạm nghỉ + nhật ký lần chuyển ----------
  // Lõi vừa lỗi (hết hạn mức, khoá sai, quá tải, mất kết nối) được cho nghỉ để lượt sau dùng ngay lõi kế; nhật ký giữ 50 lần chuyển gần nhất.
  const switches = () => { const v = rj(F.switches, []); return Array.isArray(v) ? v : []; };
  const logSwitch = (x) => { try { wj(F.switches, [{ at: Date.now(), ...x }, ...switches()].slice(0, 50)); } catch {} };
  const markOffline = () => { if (healthCache) healthCache.h = { ...healthCache.h, online: false, socin: false }; };

  // ---------- gọi từng lõi ----------
  // Gemini đọc được 1 triệu token nên ngữ cảnh gửi Gemini được dài hơn nhiều (lõi khác giữ 24.000 ký tự).
  const systemFor = (profile, context, limit = 24000) => [profile === 'code' ? CodeCore.CODE_SYSTEM : AI.SYSTEM, context ? String(context).slice(0, limit) : ''].filter(Boolean).join('\n\n');
  async function callGemini(messages, tools, context, profile) {
    const key = geminiKey(); if (!key) return { ok: false, error: 'Chưa nhập khoá Gemini.' };
    const c = config();
    let r;
    try {
      r = await doFetch(GEMINI_URL, { method: 'POST', headers: { authorization: 'Bearer ' + key, 'content-type': 'application/json' }, signal: AbortSignal.timeout(170000),
        body: JSON.stringify({ model: c.gemini.model, messages: R.toOpenAI(AI.trimHistory(messages), systemFor(profile, context, 400000)), ...(tools && tools.length ? { tools: R.toOpenAITools(AI.pickTools(tools, messages)) } : {}) }) });
    } catch (e) { return { ok: false, error: 'Không gọi được Gemini (mất mạng?)', offline: true }; }
    const d = await r.json().catch(() => ({}));
    const err = Array.isArray(d) ? d[0] && d[0].error : d.error;
    if (!r.ok || err) return { ok: false, error: 'Gemini: ' + ((err && err.message) || 'HTTP ' + r.status), quota: r.status === 429 };
    const ch = d.choices && d.choices[0];
    return { ok: true, content: R.fromOpenAI(ch && ch.message), usage: d.usage ? { input: d.usage.prompt_tokens, output: d.usage.completion_tokens } : null };
  }
  // Claude Code: `claude -p` với gói Claude của người dùng. Tắt mọi công cụ sẵn có và MCP của Claude Code (--tools "", --strict-mcp-config),
  // chạy trong thư mục trống; lệnh của Studio đi qua thẻ <tool_call> (xem RoleCore.claudeCodePrompt) để Studio vẫn hỏi trước khi sửa/chạy.
  const CC_DIR = path.join(DIR, 'claude-lead');
  function runClaude(args, input, timeoutSec = 300) {
    const bin = which('claude'); if (!bin) return Promise.resolve({ code: 127, out: '', err: 'Chưa cài Claude Code (lệnh claude).' });
    fs.mkdirSync(CC_DIR, { recursive: true });
    return new Promise((resolve) => {
      const p = spawn(bin, args, { cwd: CC_DIR, env: ENV, stdio: ['pipe', 'pipe', 'pipe'] });
      let out = '', err = '', done = false;
      const fin = (r) => { if (!done) { done = true; clearTimeout(t); resolve(r); } };
      const t = setTimeout(() => { try { p.kill('SIGKILL'); } catch {} fin({ code: 124, out, err: `Claude Code quá ${timeoutSec} giây` }); }, timeoutSec * 1000);
      p.stdout.on('data', (d) => { out = (out + d).slice(-2000000); });
      p.stderr.on('data', (d) => { err = (err + d).slice(-20000); });
      p.on('error', (e) => fin({ code: 1, out, err: err + e.message }));
      p.on('close', (code) => fin({ code: code ?? 1, out, err }));
      p.stdin.on('error', () => {}); p.stdin.end(input);
    });
  }
  /** Đọc kết quả `--output-format json` của Claude Code. Trả { ok, text, usage } hoặc { ok:false, error }. */
  function claudeResult(r) {
    let j = null; const s = String(r.out || '').trim();
    try { j = JSON.parse(s); } catch { const last = s.split('\n').reverse().find((l) => /^\{/.test(l)); try { j = last ? JSON.parse(last) : null; } catch {} }
    if (j && j.type === 'result' && !j.is_error && typeof j.result === 'string') {
      const u = j.usage || {};
      return { ok: true, text: j.result, usage: { input: (u.input_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0), output: u.output_tokens || 0 }, cost: j.total_cost_usd };
    }
    const msg = (j && (j.result || j.error)) || String(r.err || '').trim() || `claude thoát mã ${r.code}`;
    const login = /log ?in|login|authenticat|api key|unauthori[sz]ed|401/i.test(String(msg));
    return { ok: false, error: 'Claude Code: ' + String(msg).slice(0, 300) + (login ? ' · Mở Terminal, gõ claude rồi đăng nhập (gói Pro/Max hoặc khoá API), xong thử lại.' : ''), login, offline: /ENOTFOUND|ECONNREFUSED|network|fetch failed/i.test(String(msg)) };
  }
  const claudeArgs = (system) => { const m = config().claude.model; return ['-p', '--output-format', 'json', '--tools', '', '--strict-mcp-config', '--disable-slash-commands', '--no-session-persistence', '--system-prompt', system, ...(m ? ['--model', m] : [])]; };
  async function callClaudeCode(messages, tools, context, profile) {
    const picked = tools && tools.length ? AI.pickTools(tools, messages) : [];
    const { system, prompt } = R.claudeCodePrompt(AI.trimHistory(messages), picked, systemFor(profile, context));
    const r = claudeResult(await runClaude(claudeArgs(system), prompt));
    if (!r.ok) return r;
    return { ok: true, content: R.parseClaudeCode(r.text, picked.map((t) => t.name), Date.now().toString(36)), usage: r.usage };
  }
  /** Nút "Thử Claude Code": hỏi một câu rất ngắn để biết đã cài + đăng nhập chưa. */
  async function testClaude() {
    if (!which('claude')) return { ok: false, error: 'Chưa cài Claude Code. Cài: npm install -g @anthropic-ai/claude-code (hoặc theo claude.com/claude-code), rồi gõ claude để đăng nhập.' };
    const r = claudeResult(await runClaude(claudeArgs('Trả lời đúng một từ: OK'), 'Kiểm tra kết nối', 90));
    return r.ok ? { ok: true, text: r.text.trim().slice(0, 80), model: config().claude.model || 'mặc định' } : r;
  }
  async function callEngine(engine, { messages, tools, context, profile, role }) {
    if (engine === 'socin') { const r = await ai.socinAgent({ messages, tools, context: profile === 'code' ? String(context || '').slice(0, 22000) : CodeCore.socinContext(String(context || '')), profile }); if (r.offline) markOffline(); return r; }
    if (engine === 'claude') { const r = await callClaudeCode(messages, tools, context, profile); if (r.offline) markOffline(); return r; }
    if (engine === 'gemini') { const r = await callGemini(messages, tools, context, profile); if (r.offline) markOffline(); return r; }
    if (engine === 'device') { const m = role && config().device[role]; return ai.llmChat(messages, tools, context, profile === 'code' || profile === 'browser' ? profile : '', undefined, undefined, m || undefined); }
    return { ok: false, error: `${(R.ENGINES[engine] || {}).label || engine} chỉ nhận việc trọn gói (lệnh delegate_task), không trò chuyện từng bước.` };
  }

  /** Hỏi theo vai: thử lần lượt các lõi dùng được. Trả { ok, content, engine, offline, reason, tried }. */
  async function ask({ role = 'lead', messages = [], tools = [], context = '', profile = '' }) {
    const h = await health();
    const p = R.pick(role, config(), h, cool);
    if (!p.engines.length) return { ok: false, offline: p.offline, error: p.offline ? 'Mất mạng và chưa có model trên máy. Cài Ollama và tải model ở nút Model để làm việc offline.' : 'Chưa có lõi nào dùng được cho vai này. Đăng nhập Socin, nhập khoá Gemini hoặc cài model trên máy.' };
    // Claude chỉ thiết kế: vai Điều phối ở Socin Code nhận thêm luật chia việc cho thợ tại máy
    if (role === 'lead' && profile === 'code' && config().team.design) context = R.TEAM_RULE + (context ? '\n\n' + context : '');
    const tried = [];
    for (const e of p.engines) {
      const r = await callEngine(e, { messages, tools, context, profile, role });
      tried.push({ engine: e, ok: !!r.ok, error: r.ok ? '' : r.error });
      if (!r.ok && !r.aborted) {
        const before = cool[e]; cool = R.noteFail(cool, e, r);
        if (cool[e] !== before) { // lõi bị cho nghỉ (lỗi do nội dung thì không): ghi lần chuyển
          const stop = e === 'socin' && r.fallback === false && !r.offline && r.status && r.status < 500;
          const next = stop ? '' : p.engines[p.engines.indexOf(e) + 1] || '';
          logSwitch({ role, from: e, to: next, why: `${R.COOL_LABEL[cool[e].cls]}: ${String(r.error || '').slice(0, 160)}`, coolS: Math.round((cool[e].until - Date.now()) / 1000) });
        }
      }
      if (r.ok) {
        cool = R.noteOk(cool, e);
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
      const r = await callEngine(clerk, { messages: [{ role: 'user', content: [{ type: 'text', text: R.compressPrompt(old, opts.kind) }] }], tools: [], context: '', profile: '', role: 'clerk' });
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
      const r = await callEngine(clerk, { messages: [{ role: 'user', content: [{ type: 'text', text: prompt }] }], tools: [], context: '', profile: '', role: 'clerk' });
      if (r.ok) text = (r.content || []).filter((b) => b.type === 'text').map((b) => b.text).join('\n');
    }
    const lines = text.split('\n').map((l) => l.trim().replace(/^[-*•]\s*/, '')).filter((l) => /^(XONG|DỞ|RỦI RO)\s*:/i.test(l)).slice(0, 3);
    if (!lines.length) { const last = [...recent].reverse().find((m) => m.role === 'user' && m.content.some((b) => b.type === 'text')); if (last) lines.push('XONG: ' + R.msgText(last).slice(0, 200)); }
    for (const l of lines) { const kind = /^XONG/i.test(l) ? 'done' : /^DỞ/i.test(l) ? 'todo' : 'risk'; journalAdd(project, { who: who || 'Thư ký', text: l.replace(/^[^:]+:\s*/, ''), kind }); }
    return journalRead(project, 20);
  }

  // ---------- trí nhớ đội: bài học theo dự án (lỗi đã sửa, soát chéo nhắc, ghi chú của Điều phối) ----------
  const LDIR = path.join(DIR, 'team-lessons');
  const lkey = (w) => { const p = String((w && w.path) || 'chung'); return (path.basename(p).replace(/[^\w.-]/g, '_').slice(0, 40) || 'chung') + '-' + require('crypto').createHash('sha1').update(p).digest('hex').slice(0, 8); };
  const lfile = (w) => path.join(LDIR, lkey(w) + '.md');
  const lessonsRead = (w) => { try { return fs.readFileSync(lfile(w), 'utf8').split('\n').filter((l) => l.startsWith('- ')); } catch { return []; } };
  function lessonAdd(w, entry) {
    if (!config().team.memory && entry.kind !== 'note') return;
    const t = String(entry.text || '').trim(); if (!t) return;
    fs.mkdirSync(LDIR, { recursive: true }); const f = lfile(w);
    const line = R.lessonLine(entry);
    const have = lessonsRead(w); if (have.some((l) => l.slice(13) === line.slice(13))) return; // trùng nội dung thì bỏ
    if (!fs.existsSync(f)) fs.writeFileSync(f, `# Bài học của đội · ${String((w && w.path) || 'chung')}\n\n`);
    fs.appendFileSync(f, line + '\n');
    if (have.length > 400) { const head = fs.readFileSync(f, 'utf8').split('\n').slice(0, 2); fs.writeFileSync(f, [...head, ...lessonsRead(w).slice(-300), ''].join('\n')); }
  }
  /** Lệnh team_lessons của Điều phối: xem bài học liên quan hoặc ghi thêm một bài học. */
  function lessons(w, a) {
    const x = a || {};
    if (x.action === 'add') { const t = String(x.text || '').trim(); if (!t) return { text: 'Thiếu nội dung bài học (text).', isError: true }; lessonAdd(w, { kind: 'note', text: t }); return { text: 'Đã ghi vào trí nhớ đội. Lần sau thợ nhận việc liên quan sẽ đọc.' }; }
    if (x.action === 'clear') { try { fs.unlinkSync(lfile(w)); } catch {} return { text: 'Đã xoá trí nhớ đội của thư mục này.' }; }
    const all = lessonsRead(w); const rel = x.query ? R.relevantLessons(all, x.query, 30) : all.slice(-30);
    return { text: rel.length ? `${rel.length}/${all.length} bài học:\n${rel.join('\n')}` : 'Chưa có bài học nào cho thư mục này.' };
  }

  // ---------- thợ phụ dòng lệnh (jcode, Codex) ----------
  const running = new Map();
  function runCli(bin, args, cwd, session, timeoutSec) {
    return new Promise((resolve) => {
      const p = spawn(bin, args, { cwd, env: ENV, stdio: ['ignore', 'pipe', 'pipe'] });
      let out = '', err = '', killed = '';
      const kill = (why) => { killed = why; try { p.kill('SIGTERM'); setTimeout(() => { try { p.kill('SIGKILL'); } catch {} }, 3000); } catch {} };
      p.kill2 = kill; if (session) running.set(session, p);
      p.on('close', () => { if (running.get(session) === p) running.delete(session); });
      const t = setTimeout(() => kill(`quá ${timeoutSec} giây`), timeoutSec * 1000);
      p.stdout.on('data', (d) => { out = (out + d).slice(-400000); });
      p.stderr.on('data', (d) => { err = (err + d).slice(-20000); });
      p.on('error', (e) => { clearTimeout(t); resolve({ code: 1, out, err: err + e.message, killed }); });
      p.on('close', (code) => { clearTimeout(t); resolve({ code: code ?? 1, out, err, killed }); });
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

  /**
   * Giao việc cho thợ phụ. w: thư mục dự án (của Socin Code), wt: socinworktree (worktree riêng). Trả { text, isError }.
   * a.tasks (mảng gói có scope) → các thợ chạy song song, mỗi thợ một worktree; không thì một gói a.task.
   */
  async function delegate(w, a, session, wt, ct) {
    if (Array.isArray(a.tasks) && a.tasks.length) {
      const tasks = T.cleanTasks(a.tasks);
      if (!tasks.length) return { text: 'tasks trống.', isError: true };
      const ov = T.overlaps(tasks);
      if (tasks.length > 1 && ov.length) return { text: `Các gói chạy song song phải có phạm vi riêng, không chồng nhau: ${ov.map(([i, j, why]) => `gói ${i + 1} và ${j + 1} (${why})`).join('; ')}. Chia lại scope rồi giao.`, isError: true };
      if (tasks.length > 1 && !wt) return { text: 'Chạy song song cần worktree riêng (chỉ có trong Socin Code).', isError: true };
      const res = await Promise.all(tasks.map((t, i) => strongOne(w, { ...t, timeout: a.timeout, rounds: a.rounds, verify: a.verify, isolate: true, attempts: 1 }, `${session}#${i}`, wt, ct).catch((e) => ({ text: String(e.message || e), isError: true }))));
      const okN = res.filter((r) => !r.isError).length;
      return { text: `[${tasks.length} thợ chạy song song · ${okN} xong]\n\n` + res.map((r, i) => `── Gói ${i + 1}${tasks[i].name ? ' · ' + tasks[i].name : ''} (phạm vi ${T.scopeText(tasks[i].scope)})\n${r.text}`).join('\n\n') + '\n\nBước tiếp: kiểm định từng gói (list_workers id, chạy test) rồi apply_worker.', isError: okN === 0 };
    }
    return strongOne(w, a, session, wt, ct);
  }
  /**
   * Một gói việc theo kiểu "đội mạnh hơn": thử nhiều bản song song (mỗi bản một worktree, xoay vòng các thợ tự sửa file được),
   * giữ bản qua kiểm tra và gọn nhất, bỏ các bản còn lại; rồi nhờ một model khác soát chéo diff.
   */
  async function strongOne(w, a, session, wt, ct) {
    const c = config(); const h = await health();
    const n = Math.max(1, Math.min(3, Number.isFinite(+a.attempts) && +a.attempts > 0 ? Math.round(+a.attempts) : c.team.attempts));
    const canIso = !!wt && a.isolate !== false && wt.isRepo(w.path);
    let r;
    const pool = !canIso || n < 2 ? [] : a.engine && a.engine !== 'auto' ? [String(a.engine)] : R.pick('worker', c, h, cool).engines.filter((e) => (e === 'device' ? !!ct : ['jcode', 'opencode', 'codex'].includes(e)));
    if (pool.length) {
      const runs = await Promise.all(Array.from({ length: n }, (_, i) => delegateOne(w, { ...a, engine: pool[i % pool.length], name: `${a.name ? a.name + ' · ' : ''}bản ${i + 1}`, isolate: true }, `${session}#b${i}`, wt, ct).catch((e) => ({ text: String(e.message || e), isError: true }))));
      const info = runs.map((x) => ({ id: x.worker, state: x.state || 'error', verified: x.verified, size: x.worker && x.state === 'ready' ? R.diffSize(wt.diff(w.id, x.worker)) : 0 }));
      const p = R.pickBest(info);
      for (const [i, x] of info.entries()) if (i !== p.best && x.id && x.state === 'ready') { try { wt.discard(w, x.id); } catch {} }
      const line = (x, i) => `bản ${i + 1} (${(R.ENGINES[x.engine] || {}).label || 'thợ'}): ${info[i].state === 'ready' ? `${info[i].size} dòng đổi, ${x.verified === true ? 'qua kiểm tra' : x.verified === false ? 'kiểm tra đỏ' : 'chưa kiểm'}` : info[i].state === 'empty' ? 'không thay đổi' : 'lỗi'}`;
      const sum = `[Thử ${n} bản song song] ${runs.map(line).join(' · ')}\n${p.why}`;
      if (p.best < 0) return { text: `${sum}\n\n${runs.map((x, i) => `── Bản ${i + 1}\n${String(x.text).slice(0, 3000)}`).join('\n\n')}`, isError: true };
      r = { ...runs[p.best], text: `${sum} Các bản khác đã bỏ.\n\n${runs[p.best].text}` };
    } else r = await delegateOne(w, a, session, wt, ct);
    if (r.worker && r.state === 'ready' && !r.isError) r = await crossReview(w, a, r, wt);
    return r;
  }
  /** Soát chéo: model khác thợ đọc diff, kết luận ĐẠT / CẦN SỬA; ý cần sửa ghi vào trí nhớ đội. */
  async function crossReview(w, a, r, wt) {
    const c = config(); const h = await health();
    const sameModel = r.engine === 'device' && (c.device.clerk || '') === (c.device.worker || '');
    const e = R.reviewEngine(c, h, r.engine, sameModel); if (!e) return r;
    const d = wt.diff(w.id, r.worker); if (!d.trim()) return r;
    const label = R.ENGINES[e].label + (e === 'device' && c.device.clerk ? ' · ' + c.device.clerk : '');
    const prompt = R.reviewPrompt(a.task, d, r.verified == null ? '' : `${r.verifyCmd || ''} → ${r.verified ? 'qua' : 'còn đỏ'}`);
    const x = await callEngine(e, { messages: [{ role: 'user', content: [{ type: 'text', text: prompt }] }], tools: [], context: '', profile: '', role: e === 'device' ? 'clerk' : undefined });
    if (!x.ok) return { ...r, text: `${r.text}\n\n[Soát chéo · ${label}] không chạy được: ${x.error}` };
    const t = (x.content || []).filter((b) => b.type === 'text').map((b) => b.text).join('\n');
    record({ engine: e, input: (x.usage && x.usage.input) || R.tokens(prompt), output: (x.usage && x.usage.output) || R.tokens(t) });
    const v = R.parseReview(t);
    for (const i of v.issues) lessonAdd(w, { kind: 'review', text: i });
    return { ...r, review: v, reviewer: e, text: `${r.text}\n\n[Soát chéo · ${label}] ${v.pass ? 'ĐẠT' : 'CẦN SỬA'}${v.issues.length ? '\n' + v.issues.map((i) => '- ' + i).join('\n') : ''}${v.pass ? '' : '\nKiểm định: sửa theo các ý trên (giao lại thợ kèm ý soát, hoặc tự sửa) trước khi apply_worker.'}` };
  }
  async function delegateOne(w, a, session, wt, ct) {
    const task = String(a.task || '').trim(); if (!task) return { text: 'Thiếu nội dung việc (task).', isError: true };
    const h = await health(); const c = config();
    let engine = String(a.engine || 'auto');
    if (engine === 'auto') engine = R.pick('worker', c, h, cool).engines[0] || '';
    if (!engine) return { text: 'Chưa có thợ phụ nào dùng được. Nhập khoá Gemini, cài jcode hoặc Codex, hoặc cài model trên máy.', isError: true };
    if (!R.usable(engine, h)) return { text: `${(R.ENGINES[engine] || {}).label || engine} chưa dùng được trên máy này${!h.online ? ' (đang mất mạng)' : ''}.`, isError: true };
    const scope = T.cleanScope(a.scope && (Array.isArray(a.scope) ? a.scope.length : String(a.scope).trim()) ? a.scope : w.scope);
    const cli = engine === 'jcode' || engine === 'codex' || engine === 'opencode';
    // model trên máy tự sửa file (agent tại máy) khi có worktree riêng + bộ lệnh mã; không thì chỉ trả mã đề xuất như trước
    const agent = engine === 'device' && !!ct && !!wt && a.isolate !== false && wt.isRepo(w.path);
    let box = null; // worktree riêng của thợ
    if ((cli || agent) && wt && a.isolate !== false && wt.isRepo(w.path)) { try { box = wt.create(w, { task, engine, scope, name: a.name }); } catch (e) { return { text: String(e.message || e), isError: true }; } }
    const cwd = box ? box.path : w.path;
    const lessonList = c.team.memory ? R.relevantLessons(lessonsRead(w), task + ' ' + T.scopeText(scope), 10) : [];
    const prompt = [R.workerPrompt(task, { files: Array.isArray(a.files) ? a.files.map(String) : [], context: a.context, lessons: lessonList }), T.scopeRule(scope)].filter(Boolean).join('\n');
    const verifyCmd = R.cleanVerify(a.verify) || c.team.verify;
    let verified = null; // true/false khi có lệnh kiểm tra, null khi không kiểm
    const before = gitShort(cwd);
    const timeoutSec = Math.max(60, Math.min(1800, Number(a.timeout) || 900));
    let text = '', ok = true, extra = '';
    if (agent) {
      const r = await localAgent(box, { prompt, scope, verify: verifyCmd, rounds: Number.isFinite(+a.rounds) ? Math.max(0, Math.min(5, Math.round(+a.rounds))) : c.team.rounds, steps: c.team.steps, model: c.device.worker, timeoutSec }, session, ct);
      ok = r.ok; text = r.text; if (r.verified !== undefined) verified = r.verified;
      if (r.fixed) lessonAdd(w, { kind: 'fix', text: `${r.fixed} (việc: ${task.slice(0, 120)})` });
      record({ engine, input: r.tokensIn, output: r.tokensOut });
    } else if (cli) {
      const bin = which(engine);
      let args;
      if (engine === 'opencode') {
        // OpenCode chạy trong thư mục làm việc (worktree); model: Thợ của đội, không thì model chung ở nút Model
        const llm = await ai.llmStatus().catch(() => null);
        const model = c.device.worker || (llm && llm.config.model) || '';
        args = ['run', ...(model ? ['--model', 'ollama/' + model] : []), prompt];
      } else if (engine === 'jcode') {
        const off = !h.online; const llm = off || c.jcode.provider === 'ollama' ? (await ai.llmStatus().catch(() => null)) : null;
        const provider = off ? 'ollama' : c.jcode.provider;
        const model = off ? (llm && llm.config.model) : c.jcode.model || (provider === 'ollama' && llm ? llm.config.model : '');
        args = ['run', '--json', '--quiet', '--no-update', '-C', cwd, ...(provider && provider !== 'auto' ? ['-p', provider] : []), ...(model ? ['-m', model] : []), prompt];
      } else {
        const outFile = path.join(os.tmpdir(), `socin-codex-${process.pid}-${Date.now()}.txt`);
        args = ['exec', '--skip-git-repo-check', '--sandbox', 'workspace-write', '-C', cwd, '-o', outFile, ...(c.codex.oss || !h.online ? ['--oss'] : []), prompt];
        extra = outFile;
      }
      const r = await runCli(bin, args, cwd, session, timeoutSec);
      if (engine === 'codex') { try { text = fs.readFileSync(extra, 'utf8').trim(); fs.unlinkSync(extra); } catch {} if (!text) text = r.out.trim().slice(-4000); }
      else if (engine === 'opencode') text = r.out.trim().slice(-6000);
      else text = jcodeText(r.out);
      if (r.killed) { ok = false; text = `Đã dừng thợ phụ (${r.killed}).\n` + text; }
      else if (r.code !== 0) { ok = false; text = `${R.ENGINES[engine].label} thoát mã ${r.code}: ${(r.err || r.out).trim().split('\n').slice(-6).join('\n')}`; }
      record({ engine, input: R.tokens(prompt), output: R.tokens(text) });
      // thợ dòng lệnh trong worktree riêng: Socin tự chạy lệnh kiểm tra để biết bản này có qua không
      if (ok && box && verifyCmd) {
        const v = await runCli('/bin/bash', ['-c', verifyCmd], box.path, session + '-v', Math.max(30, Math.min(600, timeoutSec)));
        verified = v.code === 0 && !v.killed;
        const vout = (v.out + (v.err ? '\n' + v.err : '')).trim();
        text += `\nKiểm tra: ${verified ? '✓' : '✗'} ${verifyCmd} → ${v.killed ? 'dừng (' + v.killed + ')' : 'mã thoát ' + v.code}${verified ? '' : '\n' + vout.split('\n').slice(-15).join('\n')}`;
      }
    } else {
      // Lõi trò chuyện (Gemini, model trên máy, AI Socin) làm thợ phụ: chỉ trả lời/đề xuất mã, Điều phối sẽ tự sửa file.
      const r = await callEngine(engine, { messages: [{ role: 'user', content: [{ type: 'text', text: prompt + '\nTrả về mã đề xuất (khối ``` kèm đường dẫn file), không tự sửa file.' }] }], tools: [], context: '', profile: 'code' });
      ok = !!r.ok; text = r.ok ? (r.content || []).filter((b) => b.type === 'text').map((b) => b.text).join('\n') : r.error;
      if (r.ok) record({ engine, input: R.tokens(prompt), output: R.tokens(text) });
    }
    const head = `[Thợ phụ: ${R.ENGINES[engine].label}${a.name ? ' · ' + a.name : ''}]`;
    if (box) {
      let x;
      try { x = ok ? wt.finish(box, {}) : wt.fail(box, text.split('\n')[0]); } catch (e) { x = wt.fail(box, e.message); }
      const rev = x.reverted && x.reverted.length ? `\nĐã trả lại ${x.reverted.length} file sửa ngoài phạm vi (${T.scopeText(scope)}): ${x.reverted.join(', ')}` : '';
      const tail = x.state === 'ready' ? `\nWorktree riêng: nhánh ${x.branch}, id ${x.id}, ${x.files.length} file: ${x.files.join(', ')}${rev}\n${x.stat || ''}\nThư mục dự án CHƯA đổi. Kiểm định: list_workers {"id":"${x.id}"} rồi apply_worker để gộp.`
        : x.state === 'empty' ? `\nThợ không để lại thay đổi nào trong phạm vi${rev}. Đã dọn worktree.` : `\nWorktree lỗi: ${x.error || ''}. Đã dọn.`;
      return { text: `${head}\n${String(text).slice(0, 16000)}${tail}`, isError: !ok || x.state === 'error', engine, worker: x.id, state: x.state, verified, verifyCmd };
    }
    const after = gitShort(cwd);
    const changed = after !== null && after !== before ? `\nFile thay đổi (git status):\n${after || '(không còn thay đổi)'}` : '';
    let warn = '';
    if (cli && scope.length && after) { const was = new Set(String(before || '').split('\n').filter(Boolean)); const files = after.split('\n').filter((l) => l && !was.has(l)).map((l) => l.slice(3).replace(/^"|"$/g, '').split(' -> ').pop()); const out = T.outOfScope(files, scope); if (out.length) warn = `\nCẢNH BÁO: thợ sửa ngoài phạm vi (${T.scopeText(scope)}): ${out.join(', ')}. Không chạy trong worktree riêng nên chưa trả lại tự động: xem git_diff và hoàn tác nếu cần.`; }
    return { text: `${head}\n${String(text).slice(0, 20000)}${changed}${warn}`, isError: !ok, engine };
  }
  /**
   * Thợ code tại máy: model Ollama (vd Qwen3 Coder) gọi lệnh đọc/tìm/sửa file trong worktree riêng, vòng lặp tới khi xong
   * hoặc hết số bước; rồi Socin chạy lệnh kiểm tra (verify), đỏ thì gửi lỗi lại cho thợ sửa tiếp (rounds lần).
   * Không có lệnh terminal cho model: chỉ lệnh verify người dùng đã duyệt mới được chạy.
   */
  const AGENT_TOOLS = ['list_files', 'read_file', 'search', 'edit_file', 'write_file'];
  async function localAgent(box, { prompt, scope, verify, rounds, steps, model, timeoutSec }, session, ct) {
    let real = box.path; try { real = fs.realpathSync(box.path); } catch {}
    const wb = { id: 'wt-' + box.id, name: box.name || box.id, path: real, scope };
    const tools = ct.defs(AGENT_TOOLS);
    const ac = new AbortController(); const deadline = Date.now() + timeoutSec * 1000;
    const key = session + '#agent'; running.set(key, { kill2: () => ac.abort() });
    const messages = [{ role: 'user', content: [{ type: 'text', text: prompt + (verify ? `\nSau khi bạn xong, Socin sẽ chạy: ${verify}` : '') }] }];
    let tokensIn = 0, tokensOut = 0, step = 0, edits = 0, round = 0, last = '', checks = [], firstFail = '';
    const sid = 'tho-' + box.id;
    try {
      for (;;) {
        // một lượt làm việc của thợ: gọi lệnh tới khi trả lời chữ
        while (step < steps) {
          if (ac.signal.aborted) return { ok: false, text: 'Đã dừng thợ trên máy (người dùng bấm Dừng).', tokensIn, tokensOut };
          if (Date.now() > deadline) return { ok: false, text: `Thợ trên máy quá ${timeoutSec} giây (${step} bước, ${edits} lần sửa).`, tokensIn, tokensOut };
          step++;
          tokensIn += R.historyTokens(messages);
          const r = await ai.llmChat(messages, tools, '', 'code', undefined, ac.signal, model || undefined, { system: R.WORKER_SYSTEM, timeoutMs: Math.max(30000, deadline - Date.now()) });
          if (!r.ok) return { ok: false, text: `Model trên máy lỗi ở bước ${step}: ${r.error}`, tokensIn, tokensOut };
          const content = r.content || []; tokensOut += R.historyTokens([{ content }]);
          messages.push({ role: 'assistant', content });
          const uses = content.filter((b) => b.type === 'tool_use');
          if (!uses.length) { last = content.filter((b) => b.type === 'text').map((b) => b.text).join('\n').trim(); break; }
          const results = [];
          for (const u of uses) {
            const x = AGENT_TOOLS.includes(u.name) ? await ct.run(wb, u.name, u.input, sid) : { text: `Thợ trên máy không có lệnh ${u.name}. Dùng: ${AGENT_TOOLS.join(', ')}.`, isError: true };
            if (!x.isError && (u.name === 'edit_file' || u.name === 'write_file')) edits++;
            results.push({ type: 'tool_result', tool_use_id: u.id, content: [{ type: 'text', text: String(x.text || '').slice(0, 12000) }], ...(x.isError ? { is_error: true } : {}) });
          }
          messages.push({ role: 'user', content: results });
        }
        if (step >= steps && !last) last = `(hết ${steps} bước)`;
        if (!verify) break;
        // tự kiểm: chạy lệnh test trong worktree của thợ
        const v = await runCli('/bin/bash', ['-c', verify], real, key + '-v', Math.max(30, Math.min(600, Math.round((deadline - Date.now()) / 1000))));
        const out = (v.out + (v.err ? '\n' + v.err : '')).trim();
        const pass = v.code === 0 && !v.killed;
        checks.push(`${pass ? '✓' : '✗'} lần ${round + 1}: ${verify} → ${v.killed ? 'dừng (' + v.killed + ')' : 'mã thoát ' + v.code}`);
        if (!pass && !firstFail) firstFail = out.split('\n').map((l) => l.trim()).filter((l) => /error|lỗi|fail|assert|expected|✗|not ok/i.test(l)).slice(0, 2).join(' | ').slice(0, 300) || out.split('\n').map((l) => l.trim()).filter(Boolean).slice(-1).join('').slice(0, 300) || `${verify} mã thoát ${v.code}`;
        if (pass || round >= rounds || step >= steps || ac.signal.aborted || Date.now() > deadline) {
          const tail = pass ? '' : '\n' + out.split('\n').slice(-25).join('\n');
          return { ok: true, verified: pass, fixed: pass && firstFail ? `Test đỏ "${firstFail}" → thợ đã tự sửa qua` : '', text: `${last || '(thợ không ghi chú)'}\n\n[${step} bước · ${edits} lần sửa]\nKiểm tra:\n${checks.join('\n')}${tail ? '\nLỗi còn lại:' + tail : ''}${pass ? '' : '\nTEST CÒN ĐỎ: kiểm định kỹ, sửa tiếp hoặc giao lại với đặc tả rõ hơn.'}`, tokensIn, tokensOut };
        }
        round++; last = '';
        messages.push({ role: 'user', content: [{ type: 'text', text: `Lệnh kiểm tra "${verify}" còn lỗi (mã thoát ${v.code}). Đọc lỗi, sửa tiếp trong phạm vi được giao:\n${out.slice(-6000)}` }] });
      }
      return { ok: true, text: `${last || '(thợ không ghi chú)'}\n\n[${step} bước · ${edits} lần sửa · không có lệnh kiểm tra]`, tokensIn, tokensOut };
    } finally { if (running.get(key) && running.get(key).kill2) running.delete(key); }
  }
  const killDelegate = (session) => { const s = String(session || ''); let n = 0; for (const [k, p] of running) if (k === s || k.startsWith(s + '#')) { p.kill2('người dùng bấm Dừng'); n++; } return n > 0; };

  // ---------- Gemini đọc rộng + rà bảo mật ----------
  /** Gọi Gemini một lượt, không lệnh, không lịch sử. Trả { ok, text, usage, cost, model }. */
  async function geminiOnce(model, system, user, timeoutMs = 600000) {
    const key = geminiKey(); if (!key) return { ok: false, error: 'Chưa nhập khoá Gemini (Vai trò model → Gemini).' };
    let r;
    try {
      r = await doFetch(GEMINI_URL, { method: 'POST', headers: { authorization: 'Bearer ' + key, 'content-type': 'application/json' }, signal: AbortSignal.timeout(timeoutMs),
        body: JSON.stringify({ model, messages: [{ role: 'system', content: system }, { role: 'user', content: user }] }) });
    } catch (e) { markOffline(); return { ok: false, error: 'Không gọi được Gemini (mất mạng hoặc quá giờ chờ).', offline: true }; }
    const d = await r.json().catch(() => ({}));
    const err = Array.isArray(d) ? d[0] && d[0].error : d.error;
    if (!r.ok || err) return { ok: false, error: 'Gemini: ' + ((err && err.message) || 'HTTP ' + r.status), quota: r.status === 429 };
    const ch = d.choices && d.choices[0]; const text = String((ch && ch.message && ch.message.content) || '').trim();
    const input = (d.usage && d.usage.prompt_tokens) || R.tokens(system) + R.tokens(user); const output = (d.usage && d.usage.completion_tokens) || R.tokens(text);
    record({ engine: 'gemini', input, output });
    return { ok: true, text, model, usage: { input, output }, cost: R.geminiCost(model, input, output) };
  }
  /** Liệt kê file trong thư mục dự án: repo git thì theo git (tôn trọng .gitignore), không thì đi cây thư mục. */
  function listProjectFiles(root) {
    const g = spawnSync('git', ['ls-files', '-co', '--exclude-standard', '-z'], { cwd: root, encoding: 'utf8', env: ENV, maxBuffer: 64 * 1024 * 1024 });
    if (g.status === 0) return g.stdout.split('\0').filter(Boolean).slice(0, 50000);
    const out = []; const walk = (dir, rel) => {
      if (out.length >= 20000) return;
      let ents = []; try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
      for (const e of ents) { const r = rel ? rel + '/' + e.name : e.name; if (e.isDirectory()) { if (!R.wideSkip(r + '/')) walk(path.join(dir, e.name), r); } else if (e.isFile()) out.push(r); }
    };
    walk(root, ''); return out;
  }
  /** Gom mã dự án (bỏ bí mật, build, nhị phân, file > 300KB) trong ngân sách token. paths: chỉ lấy các thư mục/file này. */
  function gatherWide(root, paths, budget) {
    const base = fs.realpathSync(root);
    const want = (Array.isArray(paths) ? paths : []).map((p) => String(p || '').replace(/\\/g, '/').replace(/^\.\/+/, '').replace(/\/+$/, '')).filter((p) => p && p !== '.');
    for (const p of want) { const abs = path.resolve(base, p); if (abs !== base && !abs.startsWith(base + path.sep)) bad(`"${p}" nằm ngoài thư mục dự án.`); }
    let secret = 0, big = 0; const cand = [];
    for (const f of listProjectFiles(base)) {
      if (want.length && !want.some((p) => f === p || f.startsWith(p + '/'))) continue;
      if (CodeCore.isSecretPath(f)) { secret++; continue; }
      if (R.wideSkip(f)) continue;
      let st; try { st = fs.lstatSync(path.join(base, f)); } catch { continue; }
      if (!st.isFile()) continue;
      if (st.size > 300 * 1024) { big++; continue; }
      if (st.size === 0) continue;
      cand.push({ path: f, tokens: Math.ceil(st.size / 3) });
    }
    const pick = R.widePick(cand, budget);
    const files = [];
    for (const f of pick.take) {
      let text = ''; try { text = fs.readFileSync(path.join(base, f.path), 'utf8'); } catch { continue; }
      if (text.includes('\u0000')) continue; // nhị phân
      files.push({ path: f.path, text });
    }
    return { files, skipped: pick.skipped.length, secret, big, tokens: files.reduce((n, f) => n + R.tokens(f.text), 0), total: cand.length };
  }
  /** Lệnh wide_read của Socin Code: Gemini đọc cả repo (hoặc vài thư mục) rồi trả tóm tắt ≤ 4.000 ký tự cho Điều phối. */
  async function wideRead(w, a) {
    const q = String((a && a.question) || '').trim(); if (!q) return { text: 'Thiếu câu hỏi (question).', isError: true };
    const c = config(); const h = await health();
    if (!h.gemini) return { text: 'Chưa nhập khoá Gemini nên chưa đọc rộng được. Vào Vai trò model → Gemini để nhập khoá trả phí (gói miễn phí Google dùng dữ liệu để cải thiện sản phẩm, không nên gửi mã nguồn).', isError: true };
    if (!h.online) return { text: 'Đang mất mạng nên không gọi được Gemini. Đọc từng file bằng read_file/search, hoặc nhờ model trên máy.', isError: true };
    const budget = Math.min(c.gemini.wideBudget, Number(a.budget) > 0 ? Number(a.budget) : c.gemini.wideBudget);
    const pack = gatherWide(w.path, a.paths, budget);
    if (!pack.files.length) return { text: 'Không có file nào để đọc (đã bỏ file bí mật, build, nhị phân).', isError: true };
    const model = a.model && R.GEMINI_MODELS.includes(a.model) ? a.model : c.gemini.wideModel;
    const r = await geminiOnce(model, R.widePrompt(q, { root: path.basename(w.path), count: pack.files.length, skipped: pack.skipped }), R.widePack(pack.files));
    if (!r.ok) return { text: r.error, isError: true };
    const note = [`[Đọc rộng: ${model} · ${pack.files.length} file · ~${Math.round(r.usage.input / 1000)}k token vào${r.cost !== null ? ` · ~$${r.cost}` : ''}]`,
      pack.secret ? `Đã bỏ ${pack.secret} file bí mật (.env, khoá).` : '', pack.skipped ? `${pack.skipped} file không vừa ngân sách, chưa đọc: thu hẹp bằng paths nếu cần.` : '', pack.big ? `${pack.big} file > 300KB bị bỏ.` : ''].filter(Boolean).join(' ');
    const body = r.text.length > 4000 ? r.text.slice(0, 4000) + '\n… (cắt bớt, hỏi hẹp hơn nếu cần chi tiết)' : r.text;
    return { text: `${note}\n${body}`, meta: { kind: 'wide', model, files: pack.files.length, tokens: r.usage.input, cost: r.cost } };
  }
  /** Rà bảo mật diff PR bằng Gemini (mặc định Gemini 4 Carbon). Chỉ báo cáo, không chặn merge. */
  async function securityReview({ title = '', files = [], diff = '', prompt } = {}) {
    const c = config(); const h = await health();
    if (!h.gemini) return { ok: false, error: 'Chưa nhập khoá Gemini' };
    const model = c.gemini.reviewModel;
    const r = await geminiOnce(model, 'Bạn là chuyên gia rà bảo mật mã nguồn. Chỉ đọc, không sửa mã. Trả lời tiếng Việt.', prompt || `PR: ${title}\nFile: ${files.join(', ')}\n${diff}`);
    return r.ok ? { ok: true, text: r.text, model, cost: r.cost } : { ok: false, error: r.error };
  }

  async function status(force) {
    const c = config(); const h = await health(force);
    const picks = {}; for (const r of R.ROLE_IDS) { const p = R.pick(r, c, h, cool); picks[r] = { engine: p.engines[0] || '', label: p.engines[0] ? R.ENGINES[p.engines[0]].label : 'chưa có', reason: p.reason }; }
    const deviceModels = (ai.listModels ? await ai.listModels().catch(() => null) : null) || [];
    return { config: c, health: h, picks, deviceModels, machine: ai.machine ? ai.machine() : null, roles: R.ROLES, engines: R.ENGINES, geminiModels: R.GEMINI_MODELS, geminiPrice: R.GEMINI_PRICE, claudeModels: R.CLAUDE_MODELS, geminiKey: !!geminiKey(), usage: R.usageSummary(usage(), 7),
      cooling: Object.entries(cool).filter(([e]) => R.cooling(cool, e)).map(([e, x]) => ({ engine: e, label: (R.ENGINES[e] || {}).label || e, why: R.COOL_LABEL[x.cls], error: x.error, secondsLeft: Math.round((x.until - Date.now()) / 1000) })),
      switches: switches().slice(0, 20) };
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
        wj(F.cfg, R.cleanConfig({ ...config(), ...b, roles: { ...config().roles, ...(b.roles || {}) }, gemini: { ...config().gemini, ...(b.gemini || {}) }, jcode: { ...config().jcode, ...(b.jcode || {}) }, claude: { ...config().claude, ...(b.claude || {}) }, codex: { ...config().codex, ...(b.codex || {}) }, device: { ...config().device, ...(b.device || {}) }, team: { ...config().team, ...(b.team || {}) } }));
        if (typeof b.geminiKey === 'string') { const k = b.geminiKey.trim(); if (k && !/^[\w-]{20,120}$/.test(k)) bad('Khoá Gemini không đúng dạng (lấy ở aistudio.google.com/apikey).'); wj(F.keys, { ...rj(F.keys, {}), gemini: k }, 0o600); }
        healthCache = null;
        return json(res, 200, await status(true)), true;
      }
      if (r === 'lessons' && !post) { const p = String(u.searchParams.get('path') || ''); if (!path.isAbsolute(p)) bad('Thiếu đường dẫn thư mục.'); const w = { path: p }; return json(res, 200, { lines: lessonsRead(w).slice(-100) }), true; }
      if (r === 'lessons' && post) { const b = await body(req); if (!path.isAbsolute(String(b.path || ''))) bad('Thiếu đường dẫn thư mục.'); return json(res, 200, lessons({ path: b.path }, { action: b.action === 'clear' ? 'clear' : 'add', text: b.text })), true; }
      if (r === 'claude/test' && post) return json(res, 200, await testClaude()), true;
      if (r === 'cool/reset' && post) { cool = {}; return json(res, 200, await status()), true; }
      if (r === 'ask' && post) { const b = await bigBody(req); return json(res, 200, await ask({ role: R.ROLES[b.role] ? b.role : 'lead', messages: Array.isArray(b.messages) ? b.messages : [], tools: Array.isArray(b.tools) ? b.tools : [], context: String(b.context || ''), profile: b.profile === 'code' ? 'code' : '' })), true; }
      if (r === 'compress' && post) { const b = await bigBody(req); return json(res, 200, await compress(Array.isArray(b.messages) ? b.messages : [], { kind: b.kind === 'chat' ? 'chat' : '', force: b.force === true })), true; }
      if (r === 'journal' && !post) return json(res, 200, { lines: journalRead(u.searchParams.get('project') || 'chung', 200) }), true;
      if (r === 'journal' && post) { const b = await bigBody(req); if (Array.isArray(b.messages)) return json(res, 200, { lines: await journalFromTurn(b.project, b.messages, b.who) }), true; if (!String(b.text || '').trim()) bad('Thiếu nội dung'); journalAdd(b.project, { text: b.text, kind: b.kind, who: String(b.who || 'Anh').slice(0, 30) }); return json(res, 200, { lines: journalRead(b.project, 20) }), true; }
      return json(res, 404, { error: 'not found' }), true;
    } catch (e) { return json(res, [413, 404].includes(e.code) ? e.code : 400, { error: String(e.message || e) }), true; }
  };
  handler.ask = ask; handler.wideRead = wideRead; handler.securityReview = securityReview; handler.gatherWide = gatherWide; handler.compress = compress; handler.delegate = delegate; handler.killDelegate = killDelegate; handler.health = health; handler.status = status; handler.journalAdd = journalAdd; handler.journalRead = journalRead; handler.testClaude = testClaude; handler.lessons = lessons; handler.lessonsRead = lessonsRead; handler.attempts = () => config().team.attempts;
  return handler;
};
