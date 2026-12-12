// Socin Studio: Luồng (đa luồng như Claude Projects) và Định kỳ (việc lặp lại theo lịch).
// - Khung chat chính điều phối; mỗi việc lớn tách thành một luồng chạy song song ở server S Hub (không phụ thuộc tab trình duyệt).
//   Trạng thái: đang làm, chờ bạn (lệnh lớn cần duyệt), xong, lỗi, đã dừng. Kết quả gom về khung chính dưới dạng báo cáo.
// - Định kỳ: hằng ngày / mỗi giờ / hằng tuần / mỗi N phút / cron / một lần cho một yêu cầu, một flow hoặc một agent;
//   mỗi lần chạy mở một luồng mới trong dự án. Lịch "Bắt đầu hằng ngày" trong Flow vẫn chạy như cũ và hiện kèm ở trang Định kỳ.
// Dữ liệu: <workspace>/socin-studio/threads.json, schedules.json.
const fs = require('fs');
const path = require('path');
const AI = require('./public/aicore.js');
const P = require('./public/projcore.js');

const INBOX_MAX = 10;
const INBOX_NOTE = 'Người dùng nhắn thêm trong lúc bạn đang làm (ưu tiên làm theo, đổi hướng nếu cần):';
const THREAD_SYSTEM = (th) => `Bạn đang làm một LUỒNG riêng tên "${th.title}" trong Socin Studio, chạy song song với khung chat chính. Việc được giao:\n${th.task}\nLàm lần lượt bằng các lệnh được phép, không hỏi lại trừ khi thiếu thông tin bắt buộc. Nội dung dài (báo cáo, kế hoạch, trang, mã) thì tạo artifact. Xong thì trả lời ngắn gọn kết quả cuối cùng: đã làm gì, kết quả ở đâu, việc còn lại.`;

module.exports = function socinThreads({ WS, json, body, ai, proj, flow, now = () => Date.now(), tickMs = 30000, maxParallel = 3 }) {
  const DIR = path.join(WS, 'socin-studio');
  const F = { threads: path.join(DIR, 'threads.json'), schedules: path.join(DIR, 'schedules.json') };
  const rj = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } };
  const wj = (f, v) => { fs.mkdirSync(path.dirname(f), { recursive: true }); const tmp = f + '.tmp'; fs.writeFileSync(tmp, JSON.stringify(v)); fs.renameSync(tmp, f); };
  const bad = (m, code = 400) => { const e = new Error(m); e.code = code; throw e; };

  // ---------- lưu ----------
  const saved = rj(F.threads, {});
  const threads = new Map();
  for (const t of Array.isArray(saved.threads) ? saved.threads : []) {
    const th = P.cleanThread(t);
    if (th.status === 'working' || th.status === 'waiting') { th.status = 'stopped'; th.error = 'S Hub đã khởi động lại giữa chừng. Nhắn "tiếp tục" để chạy lại.'; th.pending = null; }
    threads.set(th.id, th);
  }
  let reports = Array.isArray(saved.reports) ? saved.reports.filter((r) => r && r.id).slice(-200) : [];
  let saveT = null;
  const persist = () => { clearTimeout(saveT); saveT = setTimeout(() => { try { wj(F.threads, { threads: [...threads.values()].slice(-P.LIMITS.threads), reports: reports.slice(-200) }); } catch {} }, 250); };
  const brief = (t) => ({ id: t.id, title: t.title, projectId: t.projectId, parentId: t.parentId, task: t.task.slice(0, 300), status: t.status, via: t.via, scheduleId: t.scheduleId, summary: t.summary, result: t.result.slice(0, 600), error: t.error, pending: t.pending, engine: t.engine, mode: t.mode, createdAt: t.createdAt, updatedAt: t.updatedAt, messages: t.messages.length, queued: !!t.queued, inbox: (t.inbox || []).length });
  function report(th) {
    reports.push({ id: P.rid('rp'), threadId: th.id, parentId: th.parentId, projectId: th.projectId, title: th.title, status: th.status, via: th.via, text: P.reportText(th), at: now(), delivered: false });
    persist();
  }

  // ---------- chạy luồng ----------
  const waiters = new Map();
  let running = 0; const queue = [];
  const slot = () => (running < maxParallel ? (running++, Promise.resolve()) : new Promise((r) => queue.push(r)));
  const release = () => { running--; const n = queue.shift(); if (n) { running++; n(); } };
  function waitFor(th, pending) {
    if (th.stop) return Promise.resolve('no');
    th.status = 'waiting'; th.pending = { ...pending, at: now() }; th.updatedAt = now(); report(th);
    return new Promise((resolve) => waiters.set(th.id, (d) => { waiters.delete(th.id); th.pending = null; if (!th.stop) th.status = 'working'; th.updatedAt = now(); persist(); resolve(d); }));
  }
  const lastText = (msgs) => { const m = [...msgs].reverse().find((x) => x.role === 'assistant' && AI.textOf(x)); return m ? AI.textOf(m) : ''; };

  /** Một lượt của luồng: thêm tin người dùng (nếu có) rồi chạy vòng lặp model ↔ lệnh. */
  async function turn(th, text) {
    if (text) th.messages = AI.appendUser(th.messages, [{ type: 'text', text: String(text).slice(0, 20000) }]);
    th.status = 'working'; th.error = ''; th.stop = false; th.queued = running >= maxParallel; th.updatedAt = now(); persist();
    await slot(); th.queued = false; persist();
    try {
      if (th.flowRun) return await runFlowTarget(th);
      const tools = (await ai.allTools(true)).filter((t) => t.plugin !== 'thread' && AI.allowedBy(th.mode, t.access));
      const apiTools = tools.filter((t) => !t.lazy).map((t) => ({ name: t.name, description: t.description, input_schema: t.inputSchema }));
      const q = `${th.task}\n${AI.textOf(th.messages[th.messages.length - 1] || { content: [] })}`;
      const budget = ai.budget ? ai.budget() : 'large';
      const pc = proj && th.projectId ? (await proj.contextFor(th.projectId, q, { budget })).text : '';
      const context = `${THREAD_SYSTEM(th)}${pc ? '\n\n' + pc : ''}`;
      const res = await AI.runTurn(th.messages, {
        model: async (messages) => {
          const r = await ai.ask({ messages, tools: apiTools, context, pref: 'auto' });
          if (r.ok) { th.engine = r.engine || ''; return r; }
          return { ok: false, fallback: !!r.noModel, error: r.error };
        },
        localCtx: { toolNames: tools.map((t) => t.name), apps: [] },
        runTool: async function exec(name, input) {
          const w = AI.unwrapRun(name, input);
          if (w) { if (!w.name || w.name === 'socin_run') return { text: 'Thiếu tên lệnh (lấy từ socin_find)', isError: true }; const r = await exec(w.name, w.input); return { ...r, text: AI.capText(r.text, w.offset) }; }
          const def = tools.find((t) => t.name === name);
          if (!def) return { text: `Lệnh ${name} không có hoặc vượt quyền "${AI.MODES[th.mode]}" của luồng`, isError: true };
          if (AI.needsAsk(def.access)) {
            const d = await waitFor(th, { name, title: `Luồng muốn chạy: ${def.title || name}`, input, paid: def.access === 'paid' });
            if (d !== 'ok') return { text: 'Người dùng đã từ chối lệnh này.', isError: true };
          }
          return ai.callTool(name, input, { confirmed: true, mode: th.mode, via: 'chat', ctx: { projectId: th.projectId, chatId: th.parentId, threadId: th.id } });
        },
        onUpdate: (msgs) => { th.messages = msgs.slice(-P.LIMITS.threadMessages); th.updatedAt = now(); persist(); },
        aborted: () => !!th.stop,
        inbox: () => { const t = th.inbox || []; th.inbox = []; return t.length ? [`${INBOX_NOTE}\n${t.join('\n\n')}`] : []; },
        maxSteps: 20,
      });
      th.messages = res.messages.slice(-P.LIMITS.threadMessages);
      if (res.source === 'local') th.engine = 'rules';
      th.result = lastText(th.messages).slice(0, 6000);
      th.summary = th.result.replace(/\s+/g, ' ').slice(0, 300);
      th.status = th.stop ? 'stopped' : res.error ? 'failed' : 'done'; th.error = res.error || '';
    } catch (e) { th.status = th.stop ? 'stopped' : 'failed'; th.error = String(e.message || e); }
    finally { release(); th.pending = null; th.updatedAt = now(); report(th); }
    // tin đến sát lúc vừa xong: chạy tiếp một lượt thay vì bỏ sót
    if (th.inbox && th.inbox.length) { const t = th.inbox; th.inbox = []; if (!th.stop) turn(th, t.join('\n\n')).catch(() => {}); }
    return th;
  }
  /** Luồng chạy một flow hoặc agent (từ lịch): theo dõi lượt chạy của Flow, chờ duyệt thì báo "chờ bạn". */
  async function runFlowTarget(th) {
    const { kind, target, input } = th.flowRun;
    th.messages = AI.appendUser(th.messages, [{ type: 'text', text: `${kind === 'flow' ? 'Chạy flow' : 'Giao việc cho agent'} "${target.name}"${input ? ': ' + input : ''}` }]);
    const p = kind === 'flow' ? flow.execFlow(target, input, { via: 'định kỳ' }) : flow.execAgent(target, input, { via: 'định kỳ' });
    let runId = '';
    const watch = setInterval(() => {
      const r = [...flow.runs.values()].reverse().find((x) => (kind === 'flow' ? x.flowId === target.id : x.agentId === target.id) && x.startedAt >= th.createdAt - 1000);
      if (!r) return; runId = r.id;
      if (th.stop && r.status !== 'stopped') { try { flow.stopRun(r.id); } catch {} }
      if (r.status === 'waiting' && th.status !== 'waiting') { th.status = 'waiting'; th.pending = { name: 'flow', title: r.pending ? r.pending.title : 'Chờ duyệt', input: { runId: r.id }, at: now() }; report(th); }
      else if (r.status === 'running' && th.status === 'waiting') { th.status = 'working'; th.pending = null; persist(); }
    }, 500);
    try {
      const run = await p;
      th.messages = [...th.messages, { role: 'assistant', content: [{ type: 'text', text: run.status === 'done' ? run.result || '(xong)' : `Dừng: ${run.error || run.status}` }] }];
      th.result = String(run.result || '').slice(0, 6000); th.summary = th.result.replace(/\s+/g, ' ').slice(0, 300);
      th.status = run.status === 'done' ? 'done' : run.status === 'stopped' ? 'stopped' : 'failed'; th.error = run.status === 'done' ? '' : run.error || run.status;
      th.flowRunId = runId || run.id;
    } finally { clearInterval(watch); delete th.flowRun; }
    return th;
  }

  function create(o) {
    const th = P.cleanThread({ id: P.rid('t'), title: o.title || AI.titleFrom(o.task), projectId: o.projectId, parentId: o.parentId, task: o.task, via: o.via || 'chat', scheduleId: o.scheduleId, mode: o.mode, status: 'working', messages: [] });
    if (!th.task.trim()) bad('Hãy mô tả việc cho luồng');
    threads.set(th.id, th);
    const extra = [...threads.values()].sort((a, b) => a.updatedAt - b.updatedAt);
    while (threads.size > P.LIMITS.threads && extra.length) { const x = extra.shift(); if (x.status !== 'working' && x.status !== 'waiting') threads.delete(x.id); else break; }
    persist(); return th;
  }
  /** Luồng đã xong, nạp sẵn tin nhắn (cuộc trò chuyện nhập từ AI khác) để nhắn tiếp. */
  function adopt(o) {
    const msgs = Array.isArray(o.messages) ? o.messages : [];
    const lastA = [...msgs].reverse().find((m) => m.role === 'assistant');
    const th = P.cleanThread({ id: P.rid('t'), title: o.title, projectId: o.projectId, task: o.task || o.title, via: o.via || 'import', status: 'done', messages: msgs, result: lastA ? AI.textOf(lastA).slice(0, 6000) : '', summary: String(o.summary || '').slice(0, 400), createdAt: o.createdAt || now(), updatedAt: o.updatedAt || now() });
    threads.set(th.id, th);
    const extra = [...threads.values()].sort((a, b) => a.updatedAt - b.updatedAt);
    while (threads.size > P.LIMITS.threads && extra.length) { const x = extra.shift(); if (x.status !== 'working' && x.status !== 'waiting' && x.id !== th.id) threads.delete(x.id); }
    persist(); return th;
  }
  function start(o) { const th = create(o); if (o.flowRun) th.flowRun = o.flowRun; turn(th, o.flowRun ? '' : th.task).catch(() => {}); return th; }
  const getT = (id) => threads.get(String(id || '')) || bad('Không thấy luồng', 404);
  /** Nhắn vào luồng. Luồng đang chạy thì tin vào hộp thư, AI đọc ở bước kế tiếp (sửa hướng giữa chừng, không phải dừng). */
  function message(id, text, mode) {
    const th = getT(id);
    if (!String(text || '').trim()) bad('Tin nhắn trống');
    if (th.status === 'working' || th.status === 'waiting') {
      if (th.flowRun) bad('Luồng đang chạy flow, chờ xong hoặc bấm Dừng trước');
      th.inbox = [...(th.inbox || []), String(text).slice(0, 20000)].slice(-INBOX_MAX); th.updatedAt = now(); persist(); return th;
    }
    if (mode && ['read', 'edit', 'full'].includes(mode)) th.mode = mode;
    turn(th, text).catch(() => {}); return th;
  }
  function decide(id, decision) {
    const th = getT(id);
    if (th.pending && th.pending.name === 'flow' && th.pending.input && th.pending.input.runId) { flow.decide(th.pending.input.runId, decision); th.pending = null; th.status = 'working'; persist(); return th; }
    const w = waiters.get(th.id); if (!w) bad('Luồng này không chờ duyệt'); w(decision === 'ok' ? 'ok' : 'no'); return th;
  }
  function stop(id) { const th = getT(id); th.stop = true; th.inbox = []; const w = waiters.get(th.id); if (w) w('no'); if (th.status === 'waiting') { th.status = 'stopped'; th.updatedAt = now(); persist(); } return th; }

  // ---------- định kỳ ----------
  const schedules = () => (Array.isArray(rj(F.schedules, [])) ? rj(F.schedules, []) : []).map(P.cleanSchedule);
  const saveSchedules = (list) => wj(F.schedules, list.slice(0, P.LIMITS.schedules));
  const pubSched = (s) => ({ ...s, desc: P.describeWhen(s.when), next: s.enabled ? P.nextRun(s.when, Math.max(now(), s.lastRun)) : 0 });
  function saveSchedule(raw) {
    const s = P.cleanSchedule({ ...raw, lastRun: raw.lastRun || 0 });
    if (s.target.kind === 'prompt' && !s.target.prompt.trim()) bad('Hãy nhập yêu cầu cho việc định kỳ');
    if (s.target.kind === 'flow' && !(flow && flow.getFlow(s.target.flowId))) bad('Chưa chọn flow');
    if (s.target.kind === 'agent' && !(flow && flow.findAgent(s.target.agentId))) bad('Chưa chọn agent');
    if (s.when.kind === 'cron' && !P.parseCron(s.when.cron)) bad('Biểu thức cron chưa đúng (5 trường: phút giờ ngày tháng thứ)');
    const list = schedules(); const i = list.findIndex((x) => x.id === s.id);
    if (i < 0 && list.length >= P.LIMITS.schedules) bad(`Đã đủ ${P.LIMITS.schedules} việc định kỳ`);
    if (i >= 0) { s.lastRun = list[i].lastRun; s.runs = list[i].runs; s.lastThreadId = list[i].lastThreadId; s.lastStatus = list[i].lastStatus; s.createdAt = list[i].createdAt; list[i] = s; } else list.unshift({ ...s, createdAt: now() });
    saveSchedules(list); return pubSched(s);
  }
  function runSchedule(s, via) {
    let o;
    if (s.target.kind === 'prompt') o = { title: `${s.name} · ${new Date(now()).toLocaleDateString('vi-VN')}`, task: s.target.prompt, projectId: s.projectId, parentId: s.parentId || '', via, scheduleId: s.id, mode: s.mode };
    else {
      const target = s.target.kind === 'flow' ? flow.getFlow(s.target.flowId) : flow.findAgent(s.target.agentId);
      if (!target) return null;
      o = { title: `${s.name} · ${new Date(now()).toLocaleDateString('vi-VN')}`, task: s.target.prompt || `${s.target.kind === 'flow' ? 'Flow' : 'Agent'} ${target.name}`, projectId: s.projectId, via, scheduleId: s.id, mode: s.mode, flowRun: { kind: s.target.kind, target, input: s.target.prompt } };
    }
    const th = start(o);
    const list = schedules(); const x = list.find((y) => y.id === s.id);
    if (x) { x.lastRun = now(); x.runs++; x.lastThreadId = th.id; x.lastStatus = 'working'; saveSchedules(list); }
    return th;
  }
  function tick() {
    const t = now(); const list = schedules(); let dirty = false;
    for (const s of list) {
      if (!s.enabled) continue;
      const due = P.nextRun(s.when, s.lastRun || s.createdAt);
      if (!due || due > t) continue;
      if (t - due > 6 * 3600 * 1000) { s.lastRun = t; dirty = true; continue; } // máy tắt lâu: bỏ lần lỡ, chờ lần sau
      if (s.when.kind === 'once') { s.enabled = false; dirty = true; }
      if (dirty) saveSchedules(list), (dirty = false);
      runSchedule(s, 'định kỳ');
    }
    if (dirty) saveSchedules(list);
    // cập nhật trạng thái lần chạy gần nhất
    const l2 = schedules(); let d2 = false;
    for (const s of l2) { const th = threads.get(s.lastThreadId); if (th && th.status !== s.lastStatus) { s.lastStatus = th.status; d2 = true; } }
    if (d2) saveSchedules(l2);
  }
  const timer = tickMs ? setInterval(() => { try { tick(); } catch {} }, tickMs) : null; if (timer && timer.unref) timer.unref();
  /** Lịch đặt trong bước Bắt đầu của Flow (hằng ngày HH:MM), hiện kèm ở trang Định kỳ. */
  const flowSchedules = () => (flow ? flow.listFlows() : []).flatMap((f) => f.nodes.filter((n) => n.type === 'trigger' && n.cfg.schedule).map((n) => ({ flowId: f.id, name: f.name, icon: f.icon, time: n.cfg.schedule, desc: `Hằng ngày lúc ${n.cfg.schedule}`, next: P.nextRun({ kind: 'daily', time: n.cfg.schedule }, now()) })));

  // ---------- lệnh cho trợ lý ----------
  const wrap = (fn) => async (a, ctx) => { try { return await fn(a || {}, ctx || {}); } catch (e) { return { text: e.message, isError: true }; } };
  const findT = (k) => { const s = String(k || '').trim(); return threads.get(s) || [...threads.values()].reverse().find((t) => P.norm(t.title) === P.norm(s)) || [...threads.values()].reverse().find((t) => s && P.norm(t.title).includes(P.norm(s))); };
  ai.register([
    { name: 'thread_start', title: 'Mở luồng mới', access: 'edit', annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true }, plugin: 'thread',
      description: 'Tách một việc lớn hoặc chạy lâu (nhiều bước, kiểm thử, soạn tài liệu dài, triển khai...) thành LUỒNG riêng chạy song song; khung chính vẫn trò chuyện tiếp. Kết quả luồng tự báo về khung chính. Mỗi luồng một việc rõ ràng; nhiều việc độc lập thì mở nhiều luồng.',
      inputSchema: { type: 'object', properties: { title: { type: 'string', description: 'tên ngắn 3-6 chữ, bắt đầu bằng động từ' }, task: { type: 'string', description: 'mô tả đầy đủ việc cần làm, kèm thông tin cần thiết' } }, required: ['title', 'task'] },
      run: wrap(async (a, ctx) => { if (ctx.threadId) return { text: 'Đang ở trong một luồng, không mở luồng lồng nhau.', isError: true }; const th = start({ title: a.title, task: a.task, projectId: ctx.projectId, parentId: ctx.chatId, via: 'chat', mode: ctx.mode }); return { text: `Đã mở luồng "${th.title}" (id ${th.id}), đang chạy song song. Kết quả sẽ báo về khung này.`, thread: brief(th), meta: { thread: { id: th.id, title: th.title } } }; }) },
    { name: 'thread_message', title: 'Gửi việc vào luồng', access: 'edit', annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true }, plugin: 'thread',
      description: 'Gửi thêm yêu cầu hoặc thông tin vào một luồng đã có (theo id hoặc tên) khi người dùng nói về việc của luồng đó.',
      inputSchema: { type: 'object', properties: { thread: { type: 'string', description: 'id hoặc tên luồng' }, text: { type: 'string' } }, required: ['thread', 'text'] },
      run: wrap(async (a) => { const th = findT(a.thread); if (!th) return { text: `Không thấy luồng "${a.thread}". Dùng thread_list.`, isError: true }; message(th.id, a.text); return { text: `Đã chuyển vào luồng "${th.title}".`, thread: brief(th), meta: { thread: { id: th.id, title: th.title } } }; }) },
    { name: 'thread_list', title: 'Danh sách luồng', access: 'read', annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false }, plugin: 'thread',
      description: 'Các luồng gần đây: tên, trạng thái (đang làm, chờ bạn, xong, lỗi), tóm tắt kết quả.',
      inputSchema: { type: 'object', properties: {} },
      run: wrap(async (a, ctx) => JSON.stringify([...threads.values()].reverse().filter((t) => !ctx.projectId || t.projectId === ctx.projectId).slice(0, 15).map((t) => ({ id: t.id, title: t.title, status: P.THREAD_STATUS[t.status], via: t.via, summary: t.summary || t.error })), null, 1)) },
    { name: 'schedule_create', title: 'Đặt việc định kỳ', access: 'files', annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true }, plugin: 'thread',
      description: 'Đặt một việc lặp lại cho AI Socin (mỗi lần chạy mở một luồng mới, báo kết quả về khung chính). when là câu tiếng Việt ("8h sáng hằng ngày", "thứ 2 và thứ 6 lúc 9:30", "mỗi 30 phút", "mỗi giờ") hoặc cron 5 trường. Việc có thể là yêu cầu (prompt), một flow hoặc một agent.',
      inputSchema: { type: 'object', properties: { name: { type: 'string' }, when: { type: 'string' }, prompt: { type: 'string', description: 'yêu cầu cho AI mỗi lần chạy' }, flow: { type: 'string', description: 'id/tên flow (thay cho prompt)' }, agent: { type: 'string', description: 'id/tên agent (thay cho prompt)' } }, required: ['name', 'when'] },
      run: wrap(async (a, ctx) => {
        const f = a.flow ? flow && (flow.getFlow(a.flow) || flow.listFlows().find((x) => P.norm(x.name) === P.norm(a.flow))) : null;
        const ag = a.agent ? flow && flow.findAgent(a.agent) : null;
        if (a.flow && !f) return { text: `Không thấy flow "${a.flow}"`, isError: true };
        if (a.agent && !ag) return { text: `Không thấy agent "${a.agent}"`, isError: true };
        const s = saveSchedule({ name: a.name, projectId: ctx.projectId, parentId: ctx.chatId, when: P.parseWhen(a.when), target: f ? { kind: 'flow', flowId: f.id, prompt: a.prompt } : ag ? { kind: 'agent', agentId: ag.id, prompt: a.prompt } : { kind: 'prompt', prompt: a.prompt || a.name }, mode: ctx.mode });
        return `Đã đặt "${s.name}": ${s.desc}. Lần tới: ${s.next ? new Date(s.next).toLocaleString('vi-VN') : 'không có'}. Sửa ở menu Định kỳ.`;
      }) },
    { name: 'schedule_list', title: 'Việc định kỳ', access: 'read', annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false }, plugin: 'thread',
      description: 'Các việc định kỳ đã đặt (lịch, lần chạy tới, kết quả lần gần nhất) và lịch trong Flow.',
      inputSchema: { type: 'object', properties: {} },
      run: wrap(async () => JSON.stringify({ schedules: schedules().map(pubSched).map((s) => ({ id: s.id, name: s.name, when: s.desc, enabled: s.enabled, next: s.next ? new Date(s.next).toLocaleString('vi-VN') : '', last: s.lastStatus })), flows: flowSchedules() }, null, 1)) },
  ]);

  // ---------- HTTP /api/threads/* ----------
  const handler = async (req, res, u) => {
    if (!u.pathname.startsWith('/api/threads/')) return false;
    const r = u.pathname.slice(13); const post = req.method === 'POST'; const q = (k) => u.searchParams.get(k) || '';
    try {
      const b = post ? await body(req) : {};
      if (r === 'state') return json(res, 200, { threads: [...threads.values()].reverse().map(brief), reports: reports.filter((x) => !x.delivered).slice(-50), running, queued: queue.length }), true;
      if (r === 'get') return json(res, 200, { thread: getT(q('id')) }), true;
      if (r === 'start' && post) return json(res, 200, { ok: true, thread: brief(start({ title: b.title, task: b.task, projectId: b.projectId, parentId: b.parentId, mode: b.mode, via: 'tay' })) }), true;
      if (r === 'message' && post) return json(res, 200, { ok: true, thread: brief(message(b.id, b.text, b.mode)) }), true;
      if (r === 'decide' && post) return json(res, 200, { ok: true, thread: brief(decide(b.id, b.decision)) }), true;
      if (r === 'stop' && post) return json(res, 200, { ok: true, thread: brief(stop(b.id)) }), true;
      if (r === 'rename' && post) { const th = getT(b.id); th.title = String(b.title || th.title).slice(0, 120); persist(); return json(res, 200, { ok: true, thread: brief(th) }), true; }
      if (r === 'move' && post) { const th = getT(b.id); th.projectId = String(b.projectId || '').slice(0, 40); persist(); return json(res, 200, { ok: true, thread: brief(th) }), true; }
      if (r === 'remove' && post) { const th = getT(b.id); if (th.status === 'working' || th.status === 'waiting') bad('Dừng luồng trước khi xoá'); threads.delete(th.id); persist(); return json(res, 200, { ok: true }), true; }
      if (r === 'ack' && post) { const ids = new Set(Array.isArray(b.ids) ? b.ids : []); reports.forEach((x) => { if (ids.has(x.id)) x.delivered = true; }); reports = reports.filter((x) => !x.delivered || now() - x.at < 86400000); persist(); return json(res, 200, { ok: true }), true; }
      if (r === 'schedules') return json(res, 200, { schedules: schedules().map(pubSched), flows: flowSchedules() }), true;
      if (r === 'schedules/save' && post) return json(res, 200, { ok: true, schedule: saveSchedule(b.schedule || {}) }), true;
      if (r === 'schedules/remove' && post) { saveSchedules(schedules().filter((s) => s.id !== b.id)); return json(res, 200, { ok: true }), true; }
      if (r === 'schedules/run' && post) { const s = schedules().find((x) => x.id === b.id) || bad('Không thấy việc định kỳ', 404); const th = runSchedule(s, 'chạy thử'); if (!th) bad('Flow/agent của lịch này không còn'); return json(res, 200, { ok: true, thread: brief(th) }), true; }
      if (r === 'schedules/parse' && post) { const w = P.parseWhen(b.text); return json(res, 200, { when: w, desc: P.describeWhen(w), next: P.nextRun(w, now()) }), true; }
      return json(res, 404, { error: 'not found' }), true;
    } catch (e) { return json(res, e.code === 404 ? 404 : 400, { error: String(e.message || e) }), true; }
  };
  Object.assign(handler, { tick, start, adopt, message, decide, stop, threads, reports: () => reports, schedules, saveSchedule, runSchedule, brief });
  return handler;
};
