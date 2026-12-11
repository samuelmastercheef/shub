// Máy trạm: cho máy này (Socin Studio chạy đầy đủ) nhận việc từ máy khác cùng tài khoản Socin, kiểu Claude Code Remote.
// - Máy trạm tự mở kết nối RA NGOÀI tới Socin (luồng SSE giữ mở để nhận lệnh + POST để đẩy kết quả). Không mở cổng, không cần IP tĩnh.
// - Người dùng đăng nhập Socin trên laptop/điện thoại/trình duyệt (app.socin.org/station), chọn máy trạm, chat. Vòng lặp model ↔ lệnh
//   chạy NGAY TRÊN MÁY TRẠM (AI Socin hoặc Ollama ở đây), lệnh chạy ở đây, file ở lại đây. Socin chỉ nhận chữ trả lời + tóm tắt lệnh.
// - Thao tác lớn (lệnh "files"/"paid" của Studio, sửa file / chạy lệnh của Socin Code) gửi thẻ xin phép về máy đang chat và chờ bấm.
// - Ghép cặp một lần: bằng mã tạo trên web, hoặc một chạm khi Studio đã đăng nhập Socin. Khoá máy trạm (sts_...) lưu mode 600.
// Dữ liệu: <workspace>/socin-studio/station.json (cấu hình + khoá), station-sessions.json (cuộc trò chuyện đầy đủ, chỉ ở máy này).
const fs = require('fs');
const path = require('path');
const os = require('os');
const AI = require('./public/aicore.js');
const C = require('./public/codecore.js');
const { socinBase } = require('./socinurl.js');

const VERSION = process.env.SOCIN_STUDIO_VERSION || '1.0.0'; // app desktop truyền phiên bản bản cài
const RANK = { read: 0, edit: 1, full: 2 };
const ASK_TIMEOUT_MS = 15 * 60 * 1000;
const MAX_SESSIONS = 50;
const AI_MODEL_RE = /^[A-Za-z0-9@._\-:\/]{2,100}$/; // tên model Ollama (vd qwen3-coder:30b, bge-m3)

/** Đọc luồng SSE: trả về hàm nhận từng mảnh chữ, gọi onEvent(event, dataObj) khi đủ một sự kiện. Thuần, để test. */
function sseParser(onEvent) {
  let buf = '';
  return (chunk) => {
    buf += chunk;
    let i;
    while ((i = buf.search(/\r?\n\r?\n/)) >= 0) {
      const block = buf.slice(0, i); buf = buf.slice(i).replace(/^\r?\n\r?\n/, '');
      let ev = 'message'; const data = [];
      for (const line of block.split(/\r?\n/)) {
        if (line.startsWith(':')) continue;
        if (line.startsWith('event:')) ev = line.slice(6).trim();
        else if (line.startsWith('data:')) data.push(line.slice(5).replace(/^ /, ''));
      }
      if (!data.length) continue;
      let obj = null; try { obj = JSON.parse(data.join('\n')); } catch { continue; }
      onEvent(ev, obj);
    }
  };
}
/** Mức quyền thực tế cho trò chuyện: không vượt mức tối đa máy trạm cho phép. */
const capMode = (want, max) => { const w = RANK[want] !== undefined ? want : 'edit'; const m = RANK[max] !== undefined ? max : 'edit'; return RANK[w] <= RANK[m] ? w : m; };
/** Chế độ Socin Code thực tế: máy trạm chỉ cho "xem" thì ép về Kế hoạch. */
const capCodeMode = (want, max) => (max === 'read' ? 'plan' : C.cleanMode(want));
/** Tóm tắt kết quả lệnh gửi về máy đang chat (ngắn, không kèm ảnh/meta). */
const summarize = (r) => String((r && r.text) || '').slice(0, 1500);
/** Bỏ ảnh ở các tin cũ khi lưu (giữ chữ), để file phiên không phình. */
function compact(messages) {
  const list = messages.slice(-80); const last = list.map((m) => m.role).lastIndexOf('user');
  return list.map((m, i) => (m.role === 'user' && i !== last ? { ...m, content: m.content.map((b) => (b.type === 'image' ? { type: 'text', text: '[ảnh]' } : b)) } : m));
}

module.exports = function station({ WS, cfg, json, body, ai, code, proj, fetchImpl, autoStart = true, reconnectMs = 1000 }) {
  // Artifact (hình SVG, tài liệu, trang HTML...) tạo/sửa trong lúc chat từ máy khác: gửi bản mới nhất về khung chat của máy đó
  // (trang máy trạm không có khung bên). Tối đa 200 KB; lớn hơn thì chỉ báo tên để mở trên máy trạm.
  const ART_MAX = 200 * 1024;
  function artifactEvent(m) {
    try {
      const a = proj && proj.readArt ? proj.readArt(m.projectId, m.id) : null;
      const v = a && a.versions && a.versions[a.versions.length - 1];
      const content = v ? String(v.content || '') : '';
      const big = Buffer.byteLength(content) > ART_MAX;
      return { id: String(m.id || ''), title: String(m.title || 'Artifact'), kind: String(m.kind || 'text'), version: Number(m.version) || (v && v.v) || 1, content: big ? '' : content, big };
    } catch { return null; }
  }
  const DIR = path.join(WS, 'socin-studio');
  const F = { conf: path.join(DIR, 'station.json'), sessions: path.join(DIR, 'station-sessions.json'), creator: path.join(WS, 'creator', 'settings.json') };
  const rj = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } };
  const wj = (f, v, mode) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(v), mode ? { mode } : undefined); if (mode) try { fs.chmodSync(f, mode); } catch {} };
  const doFetch = fetchImpl || fetch;
  const bad = (m, code = 400) => { const e = new Error(m); e.code = code; throw e; };
  const conf = () => {
    const c = rj(F.conf, {});
    return { baseUrl: typeof c.baseUrl === 'string' ? c.baseUrl : '', token: typeof c.token === 'string' && /^sts_[A-Za-z0-9_-]{30,80}$/.test(c.token) ? c.token : '', stationId: c.stationId || '', name: c.name || '', user: c.user || '',
      enabled: c.enabled !== false, maxMode: RANK[c.maxMode] !== undefined ? c.maxMode : 'edit', allowCode: c.allowCode !== false,
      aiSource: c.aiSource === true, aiMax: Math.max(1, Math.min(4, Math.round(Number(c.aiMax) || 2))), aiModels: Array.isArray(c.aiModels) ? c.aiModels.filter((m) => typeof m === 'string' && AI_MODEL_RE.test(m)).slice(0, 30) : [] };
  };
  const saveConf = (patch) => wj(F.conf, { ...conf(), ...patch }, 0o600);
  const hostname = () => (os.hostname() || 'máy tính').replace(/\.local$/i, '').slice(0, 60);
  const osName = () => `${process.platform === 'darwin' ? 'macOS' : process.platform === 'win32' ? 'Windows' : process.platform} ${os.release()} ${os.arch()}`;
  const okBase = (b) => /^https:\/\/[\w.-]+(:\d+)?$/.test(b) || /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(b);

  // ---------- nhật ký hoạt động (hiện ở trang Máy trạm trên máy này) ----------
  const st = { connected: false, lastError: '', since: 0, log: [] };
  const note = (text, kind = 'info') => { st.log.unshift({ at: Date.now(), text: String(text).slice(0, 300), kind }); st.log.length = Math.min(st.log.length, 60); };

  // ---------- cuộc trò chuyện (đầy đủ, chỉ lưu ở máy này) ----------
  let sessions = rj(F.sessions, {}); if (!sessions || typeof sessions !== 'object' || Array.isArray(sessions)) sessions = {};
  let saveT = null;
  const persist = () => { clearTimeout(saveT); saveT = setTimeout(() => { try { const keep = Object.entries(sessions).sort((a, b) => (b[1].updated || 0) - (a[1].updated || 0)).slice(0, MAX_SESSIONS); sessions = Object.fromEntries(keep); wj(F.sessions, Object.fromEntries(keep.map(([k, v]) => [k, { ...v, messages: compact(v.messages || []) }])), 0o600); } catch {} }, 300); };
  const busy = new Map(); // sid → { stop:boolean }
  const asks = new Map(); // rid → { sid, resolve, timer }

  // ---------- đẩy sự kiện lên Socin (gom 80ms) ----------
  let queue = [], flushT = null, flushing = false;
  async function flush() {
    flushT = null; if (flushing || !queue.length) return;
    const c = conf(); if (!c.token) { queue = []; return; }
    flushing = true; const batch = queue.splice(0, 100);
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const r = await doFetch(c.baseUrl + '/api/integration/station/events', { method: 'POST', headers: { authorization: 'Bearer ' + c.token, 'content-type': 'application/json' }, body: JSON.stringify({ events: batch }), signal: AbortSignal.timeout(20000) });
        if (r.status === 401) { revoked('Socin báo khoá máy trạm không còn hiệu lực.'); break; }
        if (r.ok) break;
      } catch {}
      await new Promise((res) => setTimeout(res, 500 * (attempt + 1)));
    }
    flushing = false; if (queue.length) flushT = setTimeout(flush, 0);
  }
  const emit = (e) => { queue.push(e); if (!flushT) flushT = setTimeout(flush, 80); };

  // ---------- xin phép máy đang chat ----------
  function ask(sid, req) {
    const rid = 'r' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
    emit({ t: 'ask', sid, rid, ...req });
    emit({ t: 'state', sid, state: 'waiting', step: req.title });
    note(`Chờ người dùng duyệt: ${req.title}`, 'ask');
    return new Promise((resolve) => {
      const done = (decision, by) => { const a = asks.get(rid); if (!a) return; clearTimeout(a.timer); asks.delete(rid); emit({ t: 'asked', sid, rid, decision, by: by || '' }); emit({ t: 'state', sid, state: 'running', step: '' }); resolve(decision); };
      asks.set(rid, { sid, resolve: done, timer: setTimeout(() => done('timeout'), ASK_TIMEOUT_MS) });
    });
  }
  const denyAll = (sid) => { for (const [, a] of asks) if (!sid || a.sid === sid) a.resolve('deny', 'máy trạm'); };

  // ---------- một lượt làm việc ----------
  async function turn(cmd) {
    const sid = String(cmd.sid || '');
    if (!/^[a-z0-9]{6,32}$/.test(sid)) return;
    if (busy.has(sid)) { emit({ t: 'error', sid, text: 'Máy trạm đang làm việc trong cuộc trò chuyện này. Bấm Dừng rồi gửi lại.' }); return; }
    const c = conf();
    const kind = cmd.kind === 'code' ? 'code' : 'chat';
    if (kind === 'code' && !c.allowCode) { emit({ t: 'error', sid, text: 'Máy trạm này đang tắt Socin Code cho máy khác.' }); emit({ t: 'done', sid }); return; }
    const S = sessions[sid] || (sessions[sid] = { kind, title: '', messages: [], always: [], created: Date.now() });
    if (S.kind !== kind) { S.kind = kind; S.always = []; }
    const images = (Array.isArray(cmd.images) ? cmd.images : []).slice(0, 4).map((im) => AI.imageBlock(`data:${im.media_type};base64,${im.data}`)).filter(Boolean);
    const text = String(cmd.text || '').slice(0, 20000);
    S.messages = AI.appendUser(S.messages || [], [...images, ...(text ? [{ type: 'text', text }] : [])]);
    if (!S.title) { S.title = AI.titleFrom(text || 'Ảnh'); emit({ t: 'title', sid, title: S.title }); }
    S.updated = Date.now(); persist();
    const ctl = { stop: false }; busy.set(sid, ctl);
    note(`${cmd.by || 'Máy khác'} giao việc${kind === 'code' ? ' (Socin Code)' : ''}: ${text.slice(0, 120) || '[ảnh]'}`);
    emit({ t: 'state', sid, state: 'running', step: '' });
    try {
      const plan = kind === 'code' ? await codePlan(cmd, S, sid, c) : await chatPlan(cmd, S, sid, c);
      if (!plan) return;
      let seen = S.messages.length;
      const res = await AI.runTurn(S.messages, {
        model: plan.model, localCtx: plan.localCtx, runTool: plan.runTool, aborted: () => ctl.stop, maxSteps: kind === 'code' ? 30 : 16,
        onUpdate: (msgs) => {
          for (const m of msgs.slice(seen)) if (m.role === 'assistant') { const t = m.content.filter((b) => b.type === 'text').map((b) => b.text).join('\n').trim(); if (t) emit({ t: 'text', sid, text: t }); }
          seen = msgs.length; S.messages = msgs; S.updated = Date.now(); persist();
        },
      });
      if (res.error) note('Lỗi model: ' + res.error, 'error');
      if (ctl.stop) emit({ t: 'text', sid, text: '_Đã dừng theo yêu cầu._' });
    } catch (e) {
      emit({ t: 'error', sid, text: 'Máy trạm gặp lỗi: ' + (e.message || e) });
      note('Lỗi: ' + (e.message || e), 'error');
    } finally {
      busy.delete(sid); denyAll(sid);
      emit({ t: 'done', sid }); persist();
    }
  }

  // Lễ tân + vai Điều phối (gắn từ server.js). Không gắn thì chạy như cũ (ai.ask theo chế độ Model).
  let routing = null;
  /** Chế độ thật: máy đang chat chọn socin/local thì theo đó, "auto" thì theo nút Model của máy trạm. */
  const effMode = (pref) => (pref === 'socin' || pref === 'local' ? pref : (ai.llmMode && ai.llmMode()) || 'auto');
  /** Model cho một lượt. target: socin = vai Điều phối (Claude trước, mất mạng mới về máy, Socin Code có luật "Claude chỉ thiết kế");
   *  device = model trên máy; không có = như cũ. Vòng lặp chạy ở đây. */
  const modelFor = (pref, tools, context, profile, target) => async (messages) => {
    const lead = routing && routing.roles && effMode(pref) !== 'local' && (target === 'socin' || (!target && profile === 'code'));
    const r = lead ? await routing.roles.ask({ role: 'lead', messages, tools, context, profile })
      : await ai.ask({ messages, tools, context, pref: target === 'device' ? 'local' : pref, profile });
    return r.ok ? { ok: true, content: r.content } : { ok: false, fallback: !!r.noModel, error: r.error };
  };
  /** Lễ tân đọc tin trước: trả { target, note } (note = phiếu gửi kèm ngữ cảnh). Lỗi thì null (chạy như cũ). */
  async function intakeFor(cmd, text, hasImages) {
    if (!routing || !routing.intake || !text) return null;
    try {
      const mode = effMode(cmd.pref);
      const x = await routing.intake.classify({ text, hasImages, linked: !!(ai.socinLinked && ai.socinLinked()), deviceReady: true, mode, threads: false });
      if (!x || !x.on || !x.route || x.route.target === 'none') return null;
      return { target: x.route.target === 'device' ? 'device' : 'socin', note: x.note, badge: x.badge, reason: x.route.reason, suggest: x.route.suggest };
    } catch { return null; }
  }

  async function chatPlan(cmd, S, sid, c) {
    const mode = capMode(cmd.mode, c.maxMode);
    const all = (await ai.allTools(true)).filter((t) => AI.allowedBy(mode, t.access));
    const apiTools = all.filter((t) => !t.lazy).map((t) => ({ name: t.name, description: t.description, input_schema: t.inputSchema }));
    const project = cmd.project ? (ai.projects() || []).find((p) => p.id === cmd.project) : null;
    const context = [AI.contextText({ now: new Date().toLocaleString('vi-VN'), project }),
      `Bạn đang chạy trên MÁY TRẠM "${c.name || hostname()}". Người dùng${cmd.by ? ' ' + cmd.by : ''} nhắn từ máy khác qua Socin: họ không nhìn thấy màn hình máy trạm, nên nói rõ kết quả bằng chữ. Ứng dụng mở bằng open_app hiện trên màn hình máy trạm.`].join('\n');
    const it = await intakeFor(cmd, String(cmd.text || ''), Array.isArray(cmd.images) && cmd.images.length > 0);
    if (it) emit({ t: 'state', sid, state: 'running', step: '🛎 ' + it.badge });
    const hint = it && it.suggest === 'code' ? '\nViệc code nhiều bước: nếu cần sửa nhiều file trong repo, nói người dùng chuyển sang tab Socin Code ở app.socin.org/station (chọn thư mục dự án trên máy trạm).' : '';
    return {
      model: modelFor(cmd.pref, apiTools, context + (it && it.note ? '\n\n' + it.note : '') + hint, '', it ? it.target : undefined),
      localCtx: { toolNames: all.map((t) => t.name), apps: [] },
      runTool: async function exec(name, input) {
        const w = AI.unwrapRun(name, input);
        if (w) { if (!w.name || w.name === 'socin_run') return { text: 'Thiếu tên lệnh (lấy từ socin_find)', isError: true }; const r = await exec(w.name, w.input); return { ...r, text: AI.capText(r.text, w.offset) }; }
        const def = all.find((t) => t.name === name);
        if (!def) return { text: `Lệnh "${name}" không có hoặc vượt mức quyền đang chọn.`, isError: true };
        let confirmed = false;
        if (AI.needsAsk(def.access)) {
          if (def.access === 'files' && !def.noAlways && S.always.includes(name)) confirmed = true;
          else {
            const d = await ask(sid, { name, title: def.title || name, kind: def.access === 'paid' ? 'paid' : 'tool', preview: `${name} ${JSON.stringify(input || {}, null, 1)}`.slice(0, 4000), always: def.access !== 'paid' && !def.noAlways });
            if (d !== 'once' && d !== 'always') return { text: d === 'timeout' ? 'Hết giờ chờ người dùng duyệt nên không chạy.' : 'Người dùng đã từ chối lệnh này.', isError: true };
            if (d === 'always' && def.access === 'files') S.always.push(name);
            confirmed = true;
          }
        }
        emit({ t: 'state', sid, state: 'running', step: def.title || name });
        const r = await ai.callTool(name, input, { confirmed, mode, via: 'chat', ctx: { remote: true } });
        emit({ t: 'tool', sid, name, title: def.title || name, ok: !r.isError, summary: summarize(r) });
        if (!r.isError && r.artifact) { const ev = artifactEvent(r.artifact); if (ev) emit({ t: 'artifact', sid, ...ev }); }
        return r;
      },
    };
  }

  async function codePlan(cmd, S, sid, c) {
    const ws = String(cmd.ws || S.ws || '');
    let ctx;
    try { ctx = code.context(ws); } catch (e) { emit({ t: 'error', sid, text: e.message + ' Thêm thư mục ở Socin Code trên máy trạm.' }); emit({ t: 'done', sid }); return null; }
    S.ws = ws;
    const mode = capCodeMode(cmd.mode, c.maxMode);
    const defs = code.TOOLS.map((t) => ({ name: t.name, title: t.title, access: t.access, description: t.description, inputSchema: t.inputSchema }));
    const apiTools = defs.map((t) => ({ name: t.name, description: t.description, input_schema: t.inputSchema }));
    const project = cmd.project ? (ai.projects() || []).find((p) => p.id === cmd.project) : null;
    const context = C.contextText({ ...ctx, project, todos: S.todos }) + `\nNgười dùng nhắn từ máy khác qua Socin (máy trạm "${c.name || hostname()}").` + (mode === 'plan' ? '\nCHẾ ĐỘ KẾ HOẠCH: chỉ đọc mã, cuối cùng trình bày kế hoạch từng bước để người dùng duyệt; chưa sửa file, chưa chạy lệnh.' : '');
    return {
      model: modelFor(cmd.pref, apiTools, context, 'code'),
      localCtx: { toolNames: defs.map((t) => t.name), apps: [] },
      runTool: async (name, input) => {
        const def = defs.find((t) => t.name === name);
        if (!def) return { text: `Không có lệnh "${name}"`, isError: true };
        if (!C.allowed(mode, def.access)) return { text: 'Đang ở chế độ "Kế hoạch": chỉ đọc mã. Trình bày kế hoạch để người dùng duyệt.', isError: true };
        if (name === 'todo_write') S.todos = C.cleanTodos(input && input.todos);
        let confirmed = false;
        if (C.needsAsk(mode, def.access, input)) {
          const key = def.access === 'edit' ? 'edit' : name === 'run_command' ? 'cmd:' + C.commandKey(input && input.command) : name;
          if (S.always.includes(key)) confirmed = true;
          else {
            let pv = {}; try { pv = code.preview(name, input || {}, ws); } catch (e) { return { text: e.message, isError: true }; }
            const title = pv.kind === 'diff' ? `${pv.isNew ? 'Tạo file' : 'Sửa'} ${pv.file} (+${pv.added} −${pv.removed})` : pv.kind === 'term' ? `Chạy lệnh: ${pv.command}` : pv.kind === 'commit' ? `Commit: ${pv.message}` : def.title;
            const preview = pv.kind === 'diff' ? pv.diff : pv.kind === 'term' ? '$ ' + pv.command : pv.kind === 'commit' ? `${pv.message}\n\n${pv.status || ''}` : JSON.stringify(input || {}, null, 1);
            const d = await ask(sid, { name, title, kind: pv.kind || 'tool', preview: String(preview).slice(0, 6000), always: name !== 'git_commit' });
            if (d !== 'once' && d !== 'always') return { text: d === 'timeout' ? 'Hết giờ chờ duyệt nên không làm.' : 'Người dùng đã từ chối. Dừng lại và hỏi người dùng muốn làm thế nào.', isError: true };
            if (d === 'always' && name !== 'git_commit') S.always.push(key);
            confirmed = true;
          }
        }
        emit({ t: 'state', sid, state: 'running', step: name === 'run_command' ? 'Chạy: ' + String((input || {}).command || '').slice(0, 80) : def.title });
        const r = await code.callTool(name, input, { ws, session: 'st-' + sid, mode, confirmed });
        emit({ t: 'tool', sid, name, title: name === 'run_command' ? '$ ' + String((input || {}).command || '').slice(0, 100) : (r.meta && r.meta.file ? `${def.title} ${r.meta.file}` : def.title), ok: !r.isError, summary: summarize(r) });
        return r;
      },
    };
  }

  // ---------- nguồn AI cho cổng API AI của Socin ----------
  // Socin gửi yêu cầu kiểu OpenAI (chat/nhúng) của dự án khác xuống qua kết nối máy trạm; máy này chạy bằng Ollama tại máy rồi gửi kết quả lên.
  // Mặc định tắt. Chỉ model đã cài và được chọn; không có lệnh, file hay ngữ cảnh dự án nào của máy này đi kèm.
  const aiRun = { n: 0, served: 0, failed: 0, last: null };
  async function aiModelsNow(c) {
    const have = ai && ai.listModels ? await ai.listModels().catch(() => null) : null;
    if (!have) return [];
    return c.aiModels.length ? have.filter((m) => c.aiModels.includes(m)) : have;
  }
  async function aiSourceInfo(c) { return { on: c.aiSource, models: c.aiSource ? (await aiModelsNow(c)).slice(0, 30) : [], max: c.aiMax }; }
  async function postAiResult(c, rid, r) {
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const x = await doFetch(c.baseUrl + '/api/integration/station/ai-result', { method: 'POST', headers: { authorization: 'Bearer ' + c.token, 'content-type': 'application/json' }, body: JSON.stringify({ rid, ...r }), signal: AbortSignal.timeout(20000) });
        if (x.ok || x.status === 404 || x.status === 401) return;
      } catch {}
      await new Promise((res) => setTimeout(res, 300 * (attempt + 1)));
    }
  }
  async function aiCmd(cmd) {
    const c = conf(); const rid = String(cmd.rid || ''); if (!/^[A-Za-z0-9_-]{4,64}$/.test(rid)) return;
    const fail = (status, message) => postAiResult(c, rid, { ok: false, status, body: { error: { message } } });
    if (!c.aiSource) return fail(403, 'Máy trạm chưa bật "Cho Socin dùng model trên máy này"');
    const op = cmd.op === 'embed' ? 'embed' : 'chat';
    const b = cmd.body && typeof cmd.body === 'object' && !Array.isArray(cmd.body) ? { ...cmd.body } : {};
    const model = String(b.model || '');
    if (!(await aiModelsNow(c)).includes(model)) return fail(404, `Máy trạm không có model ${model} (hoặc chưa cho dùng)`);
    if (aiRun.n >= c.aiMax) return fail(429, 'Máy trạm đang bận');
    aiRun.n++; const t0 = Date.now();
    try {
      delete b.stream; delete b.keep_alive; delete b.options;
      const url = (ai && ai.ollamaUrl ? ai.ollamaUrl() : 'http://127.0.0.1:11434') + (op === 'chat' ? '/v1/chat/completions' : '/v1/embeddings');
      const r = await doFetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(op === 'chat' ? { ...b, stream: false } : b), signal: AbortSignal.timeout(600000) });
      const j = await r.json().catch(() => ({}));
      await postAiResult(c, rid, { ok: r.ok, status: r.status, body: j && typeof j === 'object' && !Array.isArray(j) ? j : {} });
      if (r.ok) aiRun.served++; else aiRun.failed++;
      aiRun.last = { at: Date.now(), model, op, ok: r.ok, ms: Date.now() - t0 };
      if (!r.ok) note(`Cổng API AI: ${model} trả lỗi ${r.status}${j && j.error ? ' (' + String(j.error.message || j.error).slice(0, 120) + ')' : ''}`, 'error');
    } catch (e) {
      aiRun.failed++; aiRun.last = { at: Date.now(), model, op, ok: false, ms: Date.now() - t0 };
      await fail(502, /abort|timeout/i.test(String(e && e.name)) ? 'Ollama quá thời gian' : 'Không gọi được Ollama trên máy trạm');
      note('Cổng API AI: không gọi được Ollama (' + (e.message || e) + ')', 'error');
    } finally { aiRun.n--; }
  }

  // ---------- lệnh từ Socin ----------
  function onCmd(ev, cmd) {
    if (ev !== 'cmd' || !cmd || typeof cmd !== 'object') return;
    if (cmd.t === 'hello' && cmd.station) { saveConf({ stationId: cmd.station.id, name: cmd.station.name }); return; }
    if (cmd.t === 'send') { turn(cmd).catch(() => {}); return; }
    if (cmd.t === 'ai') { aiCmd(cmd).catch(() => {}); return; }
    if (cmd.t === 'decide') { const a = asks.get(String(cmd.rid || '')); if (a && a.sid === cmd.sid) a.resolve(['once', 'always', 'deny'].includes(cmd.decision) ? cmd.decision : 'deny', cmd.by); return; }
    if (cmd.t === 'stop') { const b = busy.get(String(cmd.sid || '')); if (b) { b.stop = true; denyAll(cmd.sid); note('Người dùng bấm Dừng'); } return; }
    if (cmd.t === 'forget') { delete sessions[cmd.sid]; persist(); return; }
    if (cmd.t === 'revoked') { revoked('Máy trạm đã bị gỡ trên Socin.'); return; }
    if (cmd.t === 'replaced') { note('Một Socin Studio khác dùng cùng khoá máy trạm vừa kết nối; máy này nhường.', 'error'); return; }
  }
  function revoked(why) {
    saveConf({ token: '', stationId: '' });
    for (const b of busy.values()) b.stop = true; denyAll();
    st.lastError = why + ' Ghép cặp lại để dùng tiếp.'; note(st.lastError, 'error');
    kick();
  }

  // ---------- kết nối ra ngoài, tự nối lại ----------
  let ctl = null, wake = null, stopped = false;
  const kick = () => { if (ctl) try { ctl.abort(); } catch {} if (wake) wake(); };
  const sleep = (ms) => new Promise((r) => { const t = setTimeout(r, ms); wake = () => { clearTimeout(t); r(); }; });
  async function hello(c) {
    const code0 = code && code.workspaces ? code.workspaces() : [];
    const llm = await ai.llmStatus().catch(() => null);
    const r = await doFetch(c.baseUrl + '/api/integration/station/hello', { method: 'POST', headers: { authorization: 'Bearer ' + c.token, 'content-type': 'application/json' }, signal: AbortSignal.timeout(15000),
      body: JSON.stringify({ hostname: hostname(), os: osName(), version: VERSION, max_mode: c.maxMode, allow_code: c.allowCode, workspaces: code0.map((w) => ({ id: w.id, name: w.name })), projects: (ai.projects() || []).map((p) => ({ id: p.id, name: p.name })), models: { socin: !!(rj(F.creator, {}).socin || {}).token, local: llm && llm.ready ? llm.config.model : '' }, ai_source: await aiSourceInfo(c) }) });
    if (r.status === 401) { revoked('Khoá máy trạm không còn hiệu lực.'); return false; }
    if (!r.ok) throw new Error('Socin trả ' + r.status);
    return true;
  }
  async function loop() {
    let backoff = reconnectMs;
    while (!stopped) {
      const c = conf();
      if (!c.enabled || !c.token || !okBase(c.baseUrl)) { st.connected = false; await sleep(60000); continue; }
      ctl = new AbortController();
      let lastData = Date.now();
      const watchdog = setInterval(() => { if (Date.now() - lastData > 75000 && ctl) ctl.abort(); }, 10000);
      try {
        if (await hello(c)) {
          const r = await doFetch(c.baseUrl + '/api/integration/station/link', { headers: { authorization: 'Bearer ' + c.token, accept: 'text/event-stream' }, signal: ctl.signal });
          if (r.status === 401) revoked('Khoá máy trạm không còn hiệu lực.');
          else if (!r.ok || !r.body) throw new Error('Socin trả ' + r.status);
          else {
            st.connected = true; st.since = Date.now(); st.lastError = ''; backoff = reconnectMs; note('Đã kết nối Socin, sẵn sàng nhận việc từ máy khác.', 'ok');
            const feed = sseParser(onCmd); const dec = new TextDecoder();
            for await (const chunk of r.body) { lastData = Date.now(); feed(dec.decode(chunk, { stream: true })); }
          }
        }
      } catch (e) {
        if (!stopped && conf().enabled && conf().token) st.lastError = /abort/i.test(String(e && e.name)) ? 'Mất tín hiệu, đang nối lại…' : `Không kết nối được Socin (${e.message || e}). Đang thử lại…`;
      }
      clearInterval(watchdog);
      if (st.connected) note('Mất kết nối Socin, đang nối lại.', 'error');
      st.connected = false; ctl = null;
      if (stopped) break;
      await sleep(backoff); backoff = Math.min(backoff * 2, 60000);
    }
  }
  if (autoStart) setTimeout(() => loop().catch(() => {}), 1500);

  // ---------- ghép cặp ----------
  const creatorLink = () => { const s = rj(F.creator, {}).socin || {}; return s.baseUrl && s.token ? { baseUrl: socinBase(s.baseUrl), token: s.token } : null; };
  async function pairWith(url, init, baseUrl) {
    let r; try { r = await doFetch(url, { method: 'POST', headers: { 'content-type': 'application/json', ...(init.auth ? { authorization: 'Bearer ' + init.auth } : {}) }, body: JSON.stringify(init.body), signal: AbortSignal.timeout(20000) }); }
    catch { bad(`Không kết nối được ${baseUrl}. Kiểm tra mạng.`, 502); }
    let d = {}; try { d = await r.json(); } catch {}
    if (r.status === 404) bad('Máy chủ Socin chưa có Máy trạm (cần bản 0.168.0).', 409);
    if (r.status !== 201 || !d.token) bad(d.message || `Socin trả ${r.status}`, r.status === 429 ? 429 : 400);
    saveConf({ baseUrl, token: d.token, stationId: d.station_id, name: d.name, user: d.user || '', enabled: true });
    st.lastError = ''; note(`Đã ghép cặp máy trạm "${d.name}"${d.user ? ' với tài khoản ' + d.user : ''}.`, 'ok'); kick();
    return { ok: true, name: d.name, user: d.user };
  }
  const deviceInfo = (name) => ({ name: String(name || '').trim().slice(0, 60) || hostname(), hostname: hostname(), os: osName(), version: VERSION });

  const pub = () => { const c = conf(); return { paired: !!c.token, enabled: c.enabled, connected: st.connected, since: st.since, lastError: st.lastError, name: c.name || hostname(), user: c.user, baseUrl: c.baseUrl, maxMode: c.maxMode, allowCode: c.allowCode, aiSource: c.aiSource, aiMax: c.aiMax, aiModels: c.aiModels, aiRun: { running: aiRun.n, served: aiRun.served, failed: aiRun.failed, last: aiRun.last }, canAccountPair: !!creatorLink(), hostname: hostname(),
    stationUrl: c.baseUrl ? c.baseUrl + '/station' : 'https://app.socin.org/station', log: st.log.slice(0, 30), running: [...busy.keys()].map((sid) => ({ sid, title: (sessions[sid] || {}).title || '' })),
    sessions: Object.entries(sessions).sort((a, b) => (b[1].updated || 0) - (a[1].updated || 0)).slice(0, 20).map(([sid, s]) => ({ sid, title: s.title, kind: s.kind, updated: s.updated, n: (s.messages || []).length })) }; };

  const handler = async (req, res, u) => {
    if (!u.pathname.startsWith('/api/station/')) return false;
    const r = u.pathname.slice(13); const post = req.method === 'POST';
    try {
      if (r === 'status') return json(res, 200, pub()), true;
      if (r === 'ai-models') return json(res, 200, { models: (ai && ai.listModels ? await ai.listModels().catch(() => null) : null) || [] }), true;
      if (r === 'pair' && post) {
        const b = await body(req); const baseUrl = socinBase(b.baseUrl || conf().baseUrl || (creatorLink() || {}).baseUrl || 'https://app.socin.org');
        if (!okBase(baseUrl)) bad('Địa chỉ Socin phải là https://…');
        if (!String(b.code || '').trim()) bad('Nhập mã ghép cặp (tạo ở Socin → Máy trạm).');
        return json(res, 200, await pairWith(baseUrl + '/api/integration/station/pair', { body: { code: b.code, ...deviceInfo(b.name) } }, baseUrl)), true;
      }
      if (r === 'pair-account' && post) {
        const b = await body(req); const l = creatorLink(); if (!l) bad('Chưa đăng nhập Socin trong Studio. Đăng nhập trước, hoặc dùng mã ghép cặp.', 409);
        return json(res, 200, await pairWith(l.baseUrl + '/api/integration/creator/station/pair', { auth: l.token, body: deviceInfo(b.name) }, l.baseUrl)), true;
      }
      if (r === 'config' && post) {
        const b = await body(req); const patch = {};
        if (typeof b.enabled === 'boolean') patch.enabled = b.enabled;
        if (RANK[b.maxMode] !== undefined) patch.maxMode = b.maxMode;
        if (typeof b.allowCode === 'boolean') patch.allowCode = b.allowCode;
        if (typeof b.aiSource === 'boolean') patch.aiSource = b.aiSource;
        if (b.aiMax !== undefined) { const n = Number(b.aiMax); if (!Number.isInteger(n) || n < 1 || n > 4) bad('Số lượt AI cùng lúc 1–4'); patch.aiMax = n; }
        if (Array.isArray(b.aiModels)) patch.aiModels = b.aiModels.filter((m) => typeof m === 'string' && AI_MODEL_RE.test(m)).slice(0, 30);
        if (patch.aiSource !== undefined && patch.aiSource !== conf().aiSource) note(patch.aiSource ? 'Đã cho Socin dùng model trên máy này làm nguồn AI cho dự án.' : 'Đã tắt nguồn AI cho Socin.');
        const was = conf().enabled; saveConf(patch);
        if (patch.enabled === false) { for (const x of busy.values()) x.stop = true; denyAll(); note('Đã tắt máy trạm: không nhận việc từ máy khác.'); }
        if (patch.enabled !== undefined && patch.enabled !== was) kick(); // bật/tắt: nối lại hoặc ngắt
        else if (st.connected) hello(conf()).catch(() => {}); // đổi quyền: báo Socin, giữ kết nối
        return json(res, 200, pub()), true;
      }
      if (r === 'unpair' && post) {
        const c = conf();
        if (c.token) { try { await doFetch(c.baseUrl + '/api/integration/station/unpair', { method: 'POST', headers: { authorization: 'Bearer ' + c.token }, signal: AbortSignal.timeout(10000) }); } catch {} }
        saveConf({ token: '', stationId: '', user: '' }); for (const x of busy.values()) x.stop = true; denyAll();
        note('Đã gỡ ghép cặp máy trạm.'); kick();
        return json(res, 200, pub()), true;
      }
      if (r === 'stop' && post) { const b = await body(req); const x = busy.get(String(b.sid || '')); if (x) { x.stop = true; denyAll(b.sid); } return json(res, 200, { ok: !!x }), true; }
      return json(res, 404, { error: 'not found' }), true;
    } catch (e) { return json(res, [401, 409, 429, 502].includes(e.code) ? e.code : 400, { error: String(e.message || e) }), true; }
  };
  handler.close = () => { stopped = true; kick(); };
  handler.setRouting = (r) => { routing = r || null; };
  handler.turn = turn; handler.onCmd = onCmd; handler.loop = loop; handler.state = st; handler.flush = flush;
  return handler;
};
module.exports.sseParser = sseParser;
module.exports.capMode = capMode;
module.exports.capCodeMode = capCodeMode;
