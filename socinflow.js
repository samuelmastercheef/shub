// Socin Studio: Flow (thiết kế luồng công việc kéo thả) và Agent (tác tử thực thi).
// - Flow lưu ở <workspace>/socin-studio/flows/<id>.json, agent ở agents.json, lịch sử chạy ở runs.json.
// - Chạy ở server S Hub: bước Lệnh gọi sổ lệnh chung (S Hub, Socin, MCP), bước AI và Agent dùng model của Socin Studio
//   (AI Socin hoặc Ollama trên máy). Lệnh thay đổi lớn và bước Chờ duyệt dừng lại chờ người bấm Duyệt.
// - Thêm lệnh list_flows, run_flow, list_agents, ask_agent vào sổ lệnh để trợ lý chat (và AI khác qua MCP) dùng được.
const fs = require('fs');
const path = require('path');
const AI = require('./public/aicore.js');
const FC = require('./public/flowcore.js');
const GC = require('./public/groupcore.js');
const Learn = require('./socinlearn.js');

module.exports = function socinFlow({ WS, json, body, ai, now = () => Date.now(), tickMs = 30000, pageFetch }) {
  const DIR = path.join(WS, 'socin-studio'); const FLOWS = path.join(DIR, 'flows');
  const F = { groups: path.join(DIR, 'agent-groups.json'), agents: path.join(DIR, 'agents.json'), runs: path.join(DIR, 'runs.json'), sched: path.join(DIR, 'flow-schedule.json') };
  fs.mkdirSync(FLOWS, { recursive: true });
  const rj = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } };
  const wj = (f, v) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(v)); };
  const bad = (m, code = 400) => { const e = new Error(m); e.code = code; throw e; };
  const ID = /^[\w-]{1,40}$/;
  const slug = (s) => String(s).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 32) || 'flow';

  // ---------- lưu trữ ----------
  const fp = (id) => path.join(FLOWS, id + '.json');
  const getFlow = (id) => (ID.test(String(id || '')) ? rj(fp(id), null) : null);
  const listFlows = () => { try { return fs.readdirSync(FLOWS).filter((f) => f.endsWith('.json')).map((f) => rj(path.join(FLOWS, f), null)).filter((x) => x && x.id).sort((a, b) => b.updated - a.updated); } catch { return []; } };
  const brief = (f) => ({ id: f.id, name: f.name, icon: f.icon, summary: f.summary, steps: f.nodes.length, schedule: (f.nodes.find((n) => n.type === 'trigger' && n.cfg.schedule) || { cfg: {} }).cfg.schedule || '', updated: f.updated, types: f.nodes.reduce((a, n) => ((a[n.type] = (a[n.type] || 0) + 1), a), {}) });
  function saveFlow(raw, id) {
    if (!id) { const base = slug(raw && raw.name); let n = base, i = 2; while (fs.existsSync(fp(n))) n = base + '-' + i++; id = n; }
    if (!ID.test(id)) bad('Mã flow không hợp lệ');
    if (!fs.existsSync(fp(id)) && listFlows().length >= FC.LIMITS.flows) bad('Đã đủ ' + FC.LIMITS.flows + ' flow, xoá bớt trước');
    const f = FC.cleanFlow({ ...raw, updated: now() }, id); wj(fp(id), f); return f;
  }
  const agents = () => { const a = rj(F.agents, []); return Array.isArray(a) ? a.map((x) => { try { return FC.cleanAgent(x); } catch { return null; } }).filter(Boolean) : []; };
  const findAgent = (k) => { const s = String(k || '').trim(); const list = agents(); return list.find((a) => a.id === s) || list.find((a) => FC.norm(a.name) === FC.norm(s)) || null; };
  const findFlow = (k) => { const s = String(k || '').trim(); return getFlow(s) || listFlows().find((f) => FC.norm(f.name) === FC.norm(s)) || listFlows().find((f) => s && FC.norm(f.name).includes(FC.norm(s))) || null; };

  const groups = () => { const a = rj(F.groups, []); return Array.isArray(a) ? a.map((x) => { try { return GC.cleanGroup(x); } catch { return null; } }).filter(Boolean) : []; };
  const findGroup = (k) => { const s = String(k || '').trim(); const list = groups(); return list.find((g) => g.id === s) || list.find((g) => FC.norm(g.name) === FC.norm(s)) || null; };
  const agentName = (id) => { const a = agents().find((x) => x.id === id); return a ? a.name : ''; };

  // ---------- lượt chạy ----------
  const runs = new Map();
  const waiters = new Map(); // runId → resolve(decision)
  (rj(F.runs, []) || []).forEach((r) => { if (r && r.id) { if (r.status === 'running' || r.status === 'waiting') { r.status = 'error'; r.error = 'S Hub đã khởi động lại giữa chừng'; r.pending = null; } runs.set(r.id, r); } });
  let saveT = null;
  const persistRuns = () => { clearTimeout(saveT); saveT = setTimeout(() => { try { wj(F.runs, [...runs.values()].slice(-60)); } catch {} }, 300); };
  const pub = (r) => ({ id: r.id, kind: r.kind, flowId: r.flowId, agentId: r.agentId, groupId: r.groupId, loop: r.loop, title: r.title, icon: r.icon, status: r.status, via: r.via, input: r.input, result: r.result, error: r.error, startedAt: r.startedAt, endedAt: r.endedAt, pending: r.pending, steps: r.steps });
  function newRun(o) {
    const r = { id: 'r' + now().toString(36) + Math.random().toString(36).slice(2, 5), status: 'running', steps: [], startedAt: now(), endedAt: 0, result: '', error: '', pending: null, stop: false, ...o };
    runs.set(r.id, r); while (runs.size > 60) runs.delete(runs.keys().next().value); persistRuns(); return r;
  }
  /** Dừng lại chờ người dùng: kind approval (bước Chờ duyệt) hoặc tool (lệnh thay đổi lớn). Trả 'ok' | 'no'. */
  function waitFor(run, pending) {
    // nhóm agent song song: nhiều lệnh cùng chờ duyệt thì xếp hàng, hỏi từng cái một
    const prev = run.waitChain || Promise.resolve();
    const p = prev.then(() => waitOne(run, pending)); run.waitChain = p.catch(() => {}); return p;
  }
  function waitOne(run, pending) {
    if (run.stop) return Promise.resolve('no');
    run.status = 'waiting'; run.pending = { ...pending, at: now() }; persistRuns();
    return new Promise((resolve) => waiters.set(run.id, (d) => { waiters.delete(run.id); run.pending = null; if (!run.stop) run.status = 'running'; persistRuns(); resolve(d); }));
  }
  function decide(id, decision) {
    const r = runs.get(id); if (!r) bad('Không thấy lượt chạy', 404);
    const w = waiters.get(id); if (!w) bad('Lượt chạy này không chờ duyệt');
    w(decision === 'ok' ? 'ok' : 'no'); return pub(r);
  }
  function stopRun(id) {
    const r = runs.get(id); if (!r) bad('Không thấy lượt chạy', 404);
    r.stop = true; const w = waiters.get(id); if (w) w('no');
    if (r.status === 'running' || r.status === 'waiting') { r.status = 'stopped'; r.endedAt = now(); }
    persistRuns(); return pub(r);
  }

  // ---------- model và lệnh ----------
  const textOf = (content) => (content || []).filter((b) => b.type === 'text').map((b) => b.text).join('\n').trim();
  async function askText(prompt, system, pref) {
    const r = await ai.ask({ messages: [{ role: 'user', content: [{ type: 'text', text: prompt }] }], tools: [], context: system || '', pref });
    if (!r.ok) throw new Error(r.error || 'Không hỏi được model');
    return { text: textOf(r.content), engine: r.engine };
  }
  async function toolDefs() { return (await ai.allTools(true)).filter((t) => t.plugin !== 'flow' && t.plugin !== 'thread'); }

  /** Chạy lệnh trong flow/agent: kiểm quyền theo mode, lệnh lớn thì chờ duyệt. */
  async function runToolStep(run, step, name, args, mode, who) {
    const def = (await toolDefs()).find((t) => t.name === name);
    if (!def) return { text: `Không có lệnh "${name}" trên máy này`, isError: true };
    if (!AI.allowedBy(mode, def.access)) return { text: `${who} đang để quyền "${FC.MODES[mode]}", lệnh ${name} chưa được phép.`, isError: true };
    const pol = AI.decide(def, typeof ai.policies === 'function' ? ai.policies() : {});
    if (pol === 'deny') return { text: `Người dùng đã chặn lệnh "${name}".`, isError: true };
    if (pol === 'ask') {
      let cost = '';
      if (name === 'gpu_run' && args && args.model) { try { const e = await ai.callTool('gpu_estimate', { model: args.model, provider: args.provider, count: 1 }, { confirmed: true, mode: 'read', via: 'chat' }); if (e && !e.isError && e.text) cost = '\n💰 ' + String(e.text).slice(0, 500); } catch { /* không có ước tính thì vẫn hỏi duyệt như cũ */ } }
      const d = await waitFor(run, { kind: 'tool', stepId: step.id, title: `${who} muốn chạy: ${def.title || name}`, detail: `${name} ${JSON.stringify(args)}${cost}`, paid: def.access === 'paid' });
      if (d !== 'ok') return { text: 'Người dùng đã từ chối lệnh này.', isError: true };
    }
    const call = { name, title: def.title || name, input: args, at: now() }; step.calls = [...(step.calls || []), call]; persistRuns();
    const r = await ai.callTool(name, args, { confirmed: true, mode, via: 'chat', ctx: { projectId: run.projectId || '' } });
    call.ok = !r.isError; call.out = String(r.text || '').slice(0, 1500); persistRuns();
    return r;
  }

  /** Agent làm một việc: vòng lặp model ↔ lệnh (AICore.runTurn), lệnh theo quyền của agent. */
  async function runAgent(run, step, agent, task, depth) {
    const all = await toolDefs();
    let tools = FC.agentTools(agent, all, AI.allowedBy);
    const flows = agent.flows.map(getFlow).filter(Boolean);
    if (flows.length && depth < 2) tools = [...tools, { name: 'run_flow', title: 'Chạy flow', access: 'edit', description: `Chạy một flow được gắn cho agent này. Có: ${flows.map((f) => `${f.id} (${f.name})`).join(', ')}.`, inputSchema: { type: 'object', properties: { flow: { type: 'string', description: 'id flow' }, input: { type: 'string', description: 'dữ liệu vào' } }, required: ['flow'] } }];
    // Ngữ cảnh dự án kiểu Claude (hướng dẫn, trí nhớ, đoạn tệp khớp việc được giao) qua socinproject; bản cũ thì hướng dẫn + ghi chú.
    let projText = '';
    if (agent.projectId) {
      if (ai.projectContext) projText = (await ai.projectContext(agent.projectId, task, { budget: agent.model === 'local' ? (ai.localBudget ? ai.localBudget() : 'small') : ai.budget ? ai.budget() : 'large' })).text;
      else { const proj = (ai.projects ? ai.projects() : []).find((p) => p.id === agent.projectId); projText = proj ? AI.contextText({ project: proj }) : ''; }
    }
    const context = FC.agentContext(agent, projText);
    const apiTools = tools.map((t) => ({ name: t.name, description: t.description, input_schema: t.inputSchema }));
    let engine = '';
    const res = await AI.runTurn([{ role: 'user', content: [{ type: 'text', text: task }] }], {
      model: async (messages) => {
        const r = await ai.ask({ messages, tools: apiTools, context, pref: agent.model });
        if (r.ok) { engine = r.engine; step.engine = engine; return r; }
        return { ok: false, fallback: !!r.noModel, error: r.error };
      },
      localCtx: { toolNames: tools.map((t) => t.name), apps: [] },
      runTool: async (name, input) => {
        if (name === 'run_flow') {
          const f = flows.find((x) => x.id === input.flow || FC.norm(x.name) === FC.norm(input.flow));
          if (!f) return { text: 'Flow này không gắn cho agent', isError: true };
          const sub = await execFlow(f, String(input.input || ''), { via: 'agent:' + agent.id, depth: depth + 1, parent: run });
          return { text: sub.status === 'done' ? sub.result || '(xong)' : `Flow dừng: ${sub.error || sub.status}`, isError: sub.status !== 'done' };
        }
        if (!tools.some((t) => t.name === name)) return { text: `Lệnh ${name} không nằm trong danh sách được phép của agent`, isError: true };
        return runToolStep(run, step, name, input, agent.mode, 'Agent ' + agent.name);
      },
      onUpdate: () => {},
      aborted: () => run.stop,
      maxSteps: agent.maxSteps,
    });
    if (res.source === 'local') step.engine = 'rules';
    const last = [...res.messages].reverse().find((m) => m.role === 'assistant');
    const text = last ? textOf(last.content) : '';
    if (res.error) throw new Error(res.error);
    return text || '(agent không trả lời)';
  }

  /** Chạy flow. Trả về lượt chạy khi xong (hoặc khi dừng). */
  async function execFlow(flow, input, { via = 'tay', depth = 0, parent = null, run: given } = {}) {
    const run = given || newRun({ kind: 'flow', flowId: flow.id, title: flow.name, icon: flow.icon, via, input: String(input || '').slice(0, 20000) });
    const order = FC.topo(flow);
    const fin = (status, error) => { run.status = run.stop ? 'stopped' : status; run.error = error || ''; run.endedAt = now(); run.pending = null; persistRuns(); return run; };
    if (!order) return fin('error', 'Flow có vòng lặp, chưa chạy được');
    if (depth > 2) return fin('error', 'Flow gọi lồng quá sâu');
    const outs = {}; const ctx = { input: run.input };
    for (const id of order) {
      if (run.stop) return fin('stopped');
      const n = flow.nodes.find((x) => x.id === id); const c = n.cfg;
      const step = { id, name: n.name, type: n.type, status: 'running', startedAt: now() };
      let inText = '';
      if (n.type !== 'trigger') {
        const live = flow.edges.filter((e) => e.to === id && outs[e.from] && outs[e.from].ports.includes(e.port));
        if (!live.length) { run.steps.push({ ...step, status: 'skipped' }); continue; }
        inText = live.map((e) => outs[e.from].text).filter(Boolean).join('\n\n');
      }
      run.steps.push(step); persistRuns();
      const vars = { ...ctx, input: n.type === 'trigger' ? run.input : inText };
      let text = '', ports = ['out'];
      try {
        if (n.type === 'trigger') text = run.input || c.sample || '';
        else if (n.type === 'ai') {
          const prompt = FC.interp(c.prompt || '{{input}}', vars);
          const r = await askText(/\{\{\s*input\s*\}\}/.test(c.prompt || '{{input}}') ? prompt : prompt + '\n\n' + inText, FC.interp(c.system, vars), c.model);
          text = r.text; step.engine = r.engine;
        } else if (n.type === 'agent') {
          const ag = agents().find((a) => a.id === c.agentId); if (!ag) throw new Error('Chưa chọn agent hoặc agent đã bị xoá');
          step.agent = ag.name;
          text = await runAgent(run, step, ag, FC.interp(c.task || '{{input}}', vars) || inText, depth);
        } else if (n.type === 'tool') {
          if (!c.tool) throw new Error('Chưa chọn lệnh');
          const r = await runToolStep(run, step, c.tool, FC.toolArgs(c.args, vars), flow.mode, 'Flow');
          if (r.isError) throw new Error(r.text);
          text = String(r.text || '');
        } else if (n.type === 'condition') {
          text = inText;
          let yes;
          if (c.how === 'ai') { const r = await askText(`Trả lời đúng một từ: CO hoặc KHONG.\nCâu hỏi: ${FC.interp(c.value, vars)}\n\nNội dung:\n${inText.slice(0, 8000)}`, '', 'auto'); yes = /^(co|yes|dung)\b/.test(FC.norm(r.text).replace(/[^a-z ]/g, '').trim()); step.note = 'AI: ' + r.text.slice(0, 60); }
          else yes = FC.checkText(c.how, FC.interp(c.value, vars), inText);
          ports = [yes ? 'true' : 'false']; step.port = ports[0];
        } else if (n.type === 'approval') {
          text = inText;
          const d = await waitFor(run, { kind: 'approval', stepId: id, title: FC.interp(c.message, vars) || 'Duyệt bước tiếp theo?', detail: inText.slice(0, 3000) });
          if (run.stop) return fin('stopped');
          ports = [d === 'ok' ? 'ok' : 'no']; step.port = ports[0];
        } else if (n.type === 'output') {
          text = FC.interp(c.template || '{{input}}', vars); ports = [];
          run.result = (run.result ? run.result + '\n\n' : '') + text;
        }
        outs[id] = { text, ports }; ctx[n.name] = text; ctx[n.id] = text;
        Object.assign(step, { status: 'done', endedAt: now(), out: String(text).slice(0, 4000) }); persistRuns();
      } catch (e) {
        Object.assign(step, { status: 'error', endedAt: now(), out: String(e.message || e) });
        return fin('error', `${n.name}: ${e.message || e}`);
      }
    }
    if (!run.result) { const last = [...run.steps].reverse().find((s) => s.status === 'done' && s.out); run.result = last ? last.out : ''; }
    return fin('done');
  }

  /** Giao việc thẳng cho agent (không qua flow). */
  async function execAgent(agent, task, { via = 'tay', run: given } = {}) {
    const run = given || newRun({ kind: 'agent', agentId: agent.id, projectId: agent.projectId, title: agent.name, icon: agent.icon, via, input: String(task).slice(0, 20000) });
    const step = { id: 'agent', name: agent.name, type: 'agent', agent: agent.name, status: 'running', startedAt: now() }; run.steps.push(step); persistRuns();
    try {
      const text = await runAgent(run, step, agent, run.input, 0);
      Object.assign(step, { status: 'done', endedAt: now(), out: text.slice(0, 4000) }); run.result = text;
      run.status = run.stop ? 'stopped' : 'done';
    } catch (e) { Object.assign(step, { status: 'error', endedAt: now(), out: e.message }); run.status = run.stop ? 'stopped' : 'error'; run.error = e.message; }
    run.endedAt = now(); run.pending = null; persistRuns(); return run;
  }
  /** Chạy nhóm agent theo chế độ (public/groupcore.js). Mỗi lượt của một agent là một bước trong lượt chạy. */
  async function execGroup(group, task, { via = 'tay', run: given } = {}) {
    const run = given || newRun({ kind: 'group', groupId: group.id, projectId: group.projectId, title: group.name, icon: group.icon, via, input: String(task).slice(0, GC.LIMITS.taskChars) });
    const T = run.input; const byId = new Map(agents().map((a) => [a.id, a]));
    const need = (id) => { const a = byId.get(id); if (!a) throw new Error(`Agent ${id} trong nhóm không còn (đã xoá?)`); return a; };
    const turn = async (id, prompt, label) => {
      if (run.stop) throw new Error('Đã dừng');
      const a = need(id); const step = { id: 's' + run.steps.length, name: `${a.icon || '🤖'} ${a.name}${label ? ' · ' + label : ''}`, type: 'agent', agent: a.name, status: 'running', startedAt: now(), input: prompt.slice(0, 1500) };
      run.steps.push(step); persistRuns();
      try { const text = await runAgent(run, step, a, prompt, 1); Object.assign(step, { status: 'done', endedAt: now(), out: text.slice(0, 4000) }); persistRuns(); return { id, name: a.name, text }; }
      catch (e) { Object.assign(step, { status: 'error', endedAt: now(), out: e.message }); persistRuns(); throw e; }
    };
    const merge = async (outputs) => {
      if (group.judge) return (await turn(group.judge, GC.mergeTask(group, T, outputs), 'tổng hợp')).text;
      const step = { id: 's' + run.steps.length, name: '🧩 Tổng hợp', type: 'ai', status: 'running', startedAt: now() }; run.steps.push(step); persistRuns();
      try { const out = await askText(GC.mergeTask(group, T, outputs), 'Bạn tổng hợp kết quả của nhiều agent. Trả lời tiếng Việt, rõ ràng.', 'auto'); Object.assign(step, { status: 'done', endedAt: now(), out: out.text.slice(0, 4000), engine: out.engine }); persistRuns(); return out.text; }
      catch (e) { Object.assign(step, { status: 'error', endedAt: now(), out: 'Không có model tổng hợp, ghép nguyên kết quả: ' + e.message }); persistRuns(); return GC.joinOutputs(outputs); }
    };
    try {
      let result = '';
      if (group.mode === 'sequential') {
        let prev = null;
        for (let i = 0; i < group.members.length; i++) prev = await turn(group.members[i], GC.memberTask(group, T, { index: i, prev: prev && prev.text, prevName: prev && prev.name }), `bước ${i + 1}`);
        result = prev.text;
      } else if (group.mode === 'parallel') {
        const outs = await Promise.all(group.members.map((id) => turn(id, GC.memberTask(group, T), 'song song')));
        result = await merge(outs);
      } else if (group.mode === 'loop') {
        const { maker, reviewer } = GC.loopRoles(group); let draft = null; let fb = ''; let passed = false; let r = 1;
        for (; r <= group.rounds; r++) {
          draft = await turn(maker, GC.memberTask(group, T, { round: r, prev: draft && draft.text, feedback: fb }), `vòng ${r}`);
          const v = GC.verdict((await turn(reviewer, GC.reviewTask(group, T, draft.text, r), `duyệt vòng ${r}`)).text);
          if (v.pass) { passed = true; break; }
          fb = v.feedback;
        }
        run.loop = { rounds: Math.min(r, group.rounds), passed };
        result = draft.text + (passed ? '' : `\n\n(Sau ${group.rounds} vòng người duyệt vẫn chưa đạt. Góp ý cuối: ${fb.slice(0, 600)})`);
      } else if (group.mode === 'debate') {
        let cur = await Promise.all(group.members.map((id) => turn(id, GC.memberTask(group, T), 'vòng 1')));
        for (let r = 2; r <= group.rounds; r++) {
          const prev = cur;
          cur = await Promise.all(prev.map((me) => turn(me.id, GC.memberTask(group, T, { round: r, mine: me.text, others: prev.filter((x) => x.id !== me.id) }), `vòng ${r}`)));
        }
        result = await merge(cur);
      }
      run.result = result; run.status = run.stop ? 'stopped' : 'done';
    } catch (e) { run.status = run.stop ? 'stopped' : 'error'; run.error = e.message; }
    run.endedAt = now(); run.pending = null; persistRuns(); return run;
  }

  /** Bắt đầu chạy nền; chờ tối đa waitMs (xong sớm thì trả luôn). */
  async function start(kind, target, input, via, waitMs = 0) {
    const run = kind === 'flow'
      ? newRun({ kind: 'flow', flowId: target.id, title: target.name, icon: target.icon, via, input: String(input || '').slice(0, 20000) })
      : kind === 'group' ? newRun({ kind: 'group', groupId: target.id, projectId: target.projectId, title: target.name, icon: target.icon, via, input: String(input || '').slice(0, 20000) })
      : newRun({ kind: 'agent', agentId: target.id, projectId: target.projectId, title: target.name, icon: target.icon, via, input: String(input || '').slice(0, 20000) });
    const p = (kind === 'flow' ? execFlow(target, input, { via, run }) : kind === 'group' ? execGroup(target, input, { via, run }) : execAgent(target, input, { via, run })).catch((e) => { run.status = 'error'; run.error = e.message; run.endedAt = now(); persistRuns(); });
    if (waitMs) await Promise.race([p, new Promise((r) => setTimeout(r, waitMs)), new Promise((r) => { const t = setInterval(() => { if (run.status === 'waiting') { clearInterval(t); r(); } }, 200); p.finally(() => clearInterval(t)); })]);
    return run;
  }

  // ---------- chạy theo giờ ----------
  function tick() {
    const d = new Date(now()); const hm = String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0'); const day = d.toISOString().slice(0, 10);
    const done = rj(F.sched, {});
    for (const f of listFlows()) {
      const t = f.nodes.find((n) => n.type === 'trigger' && n.cfg.schedule === hm); if (!t) continue;
      const key = f.id + '@' + t.id; if (done[key] === day) continue;
      done[key] = day; wj(F.sched, done);
      start('flow', f, t.cfg.sample || '', 'lịch ' + hm);
    }
  }
  const timer = tickMs ? setInterval(() => { try { tick(); } catch {} }, tickMs) : null; if (timer && timer.unref) timer.unref();

  // ---------- lệnh cho trợ lý chat ----------
  const summary = (r) => r.status === 'done' ? `${r.kind === 'group' ? 'Nhóm agent' : 'Flow/agent'} "${r.title}" chạy xong.\nKết quả:\n${r.result || '(trống)'}` : r.status === 'waiting' ? `"${r.title}" đang chờ bạn duyệt: ${r.pending && r.pending.title}. Mở menu ${r.kind === 'flow' ? 'Flow' : 'Agent'} để bấm Duyệt hoặc Từ chối (lượt ${r.id}).` : r.status === 'running' ? `"${r.title}" đang chạy (lượt ${r.id}). Xem tiến độ ở menu ${r.kind === 'flow' ? 'Flow' : 'Agent'}.` : `"${r.title}" dừng: ${r.error || r.status}`;
  /** Nhập agent/skill từ link hoặc chữ dán: đọc, chuyển thành bản nháp agent (chưa lưu). useAi: nhờ model chọn thêm lệnh khi skill không ghi allowed-tools. */
  async function importDraft({ url, text, useAi }) {
    const tools = await toolDefs(); let src = { title: '', url: '' }, raw = String(text || '');
    if (!raw.trim()) { if (!url) bad('Dán địa chỉ (SKILL.md trên GitHub, trang mẫu prompt) hoặc nội dung'); const p = await Learn.readLink(url, pageFetch); src = { title: p.title, url: p.url }; raw = p.text; }
    let d = Learn.draftAgent(raw, tools, src);
    if (useAi && !d.kept.length) { try { const out = await askText(Learn.pickToolsPrompt(d, tools), 'Bạn chọn lệnh cho agent. Chỉ trả JSON.', 'auto'); d = Learn.applyPicked(d, out.text, tools); } catch { /* không có model: giữ bản không AI */ } }
    const exists = agents().some((x) => FC.norm(x.name) === FC.norm(d.agent.name));
    return { ...d, source: src, exists, body: Learn.frontmatter(raw).body.trim().slice(0, 20000), agent: { ...FC.cleanAgent({ ...d.agent, id: undefined, source: src.url }), id: '' } };
  }

  ai.register([
    { name: 'list_flows', title: 'Danh sách flow', access: 'read', annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false }, plugin: 'flow', description: 'Các flow (quy trình tự động) đã thiết kế trong menu Flow của Socin Studio: id, tên, mô tả, số bước, lịch chạy.', inputSchema: { type: 'object', properties: {} },
      async run() { return JSON.stringify(listFlows().map(brief), null, 1).slice(0, 12000); } },
    { name: 'run_flow', title: 'Chạy flow', access: 'edit', annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true }, plugin: 'flow', description: 'Chạy một flow theo id hoặc tên (xem list_flows) với dữ liệu vào. Lệnh lớn trong flow vẫn chờ người dùng duyệt ở menu Flow.', inputSchema: { type: 'object', properties: { flow: { type: 'string', description: 'id hoặc tên flow' }, input: { type: 'string', description: 'dữ liệu vào cho bước Bắt đầu' } }, required: ['flow'] },
      async run({ flow, input }) { const f = findFlow(flow); if (!f) return { text: `Không thấy flow "${flow}". Dùng list_flows.`, isError: true }; const r = await start('flow', f, input || '', 'chat', 90000); return { text: summary(r), isError: r.status === 'error', run: { id: r.id, status: r.status, kind: 'flow', title: r.title } }; } },
    { name: 'list_agents', title: 'Danh sách agent', access: 'read', annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false }, plugin: 'flow', description: 'Các agent đã tạo trong menu Agent: id, tên, vai trò, model, quyền, lệnh được phép, flow gắn kèm.', inputSchema: { type: 'object', properties: {} },
      async run() { return JSON.stringify(agents().map((a) => ({ id: a.id, name: a.name, role: a.role, model: a.model, mode: a.mode, tools: a.tools.length ? a.tools : 'mọi lệnh hợp quyền', flows: a.flows })), null, 1).slice(0, 12000); } },
    { name: 'ask_agent', title: 'Giao việc cho agent', access: 'edit', annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true }, plugin: 'flow', description: 'Giao một việc cho agent (theo id hoặc tên, xem list_agents hoặc mục "Agent có sẵn" trong ngữ cảnh); agent tự gọi lệnh trong phạm vi quyền của nó rồi trả kết quả. Tự giao khi việc khớp vai trò của một agent, hoặc khi người dùng gọi @tên agent.', inputSchema: { type: 'object', properties: { agent: { type: 'string', description: 'id hoặc tên agent' }, task: { type: 'string', description: 'việc cần làm' } }, required: ['agent', 'task'] },
      async run({ agent, task }) { const a = findAgent(agent); if (!a) return { text: `Không thấy agent "${agent}". Dùng list_agents.`, isError: true }; const r = await start('agent', a, task || '', 'chat', 120000); return { text: summary(r), isError: r.status === 'error', run: { id: r.id, status: r.status, kind: 'agent', title: r.title, icon: a.icon } }; } },
    { name: 'list_agent_groups', title: 'Danh sách nhóm agent', access: 'read', annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false }, plugin: 'flow', description: 'Các nhóm agent (nhiều agent cùng làm một việc theo chế độ Lần lượt, Song song, Làm – duyệt, Tranh luận): id, tên, chế độ, thành viên.', inputSchema: { type: 'object', properties: {} },
      async run() { const g = groups(); return g.length ? g.map((x) => `${x.icon} ${x.name} [${x.id}] · ${GC.describe(x, agentName)}${x.goal ? ' · ' + x.goal : ''}`).join('\n') : 'Chưa có nhóm agent. Tạo ở menu Agent → Nhóm agent, hoặc dùng create_agent_group.'; } },
    { name: 'ask_agent_group', title: 'Giao việc cho nhóm agent', access: 'edit', annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true }, plugin: 'flow', description: 'Giao một việc cho nhóm agent (theo id hoặc tên, xem list_agent_groups). Dùng khi việc cần nhiều góc nhìn, cần soạn rồi duyệt, hoặc người dùng gọi tên nhóm. Lệnh lớn của từng agent vẫn hỏi người dùng.', inputSchema: { type: 'object', properties: { group: { type: 'string', description: 'id hoặc tên nhóm' }, task: { type: 'string', description: 'việc cần làm' } }, required: ['group', 'task'] },
      async run({ group, task }) { const g = findGroup(group); if (!g) return { text: `Không thấy nhóm "${group}". Dùng list_agent_groups.`, isError: true }; const r = await start('group', g, task || '', 'chat', 120000); return { text: summary(r), isError: r.status === 'error', run: { id: r.id, status: r.status, kind: 'group', title: r.title, icon: r.icon } }; } },
    { name: 'create_agent_group', title: 'Tạo nhóm agent', access: 'edit', annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false }, plugin: 'flow', description: 'Tạo nhóm từ các agent đã có (xem list_agents). mode: sequential (lần lượt, agent sau nhận kết quả agent trước), parallel (song song rồi tổng hợp), loop (agent đầu làm, judge hoặc agent thứ hai duyệt, làm lại tới khi đạt), debate (tranh luận nhiều vòng rồi tổng hợp). judge: agent tổng hợp/duyệt (tuỳ chọn). rounds: số vòng 1-5.', inputSchema: { type: 'object', properties: { name: { type: 'string' }, mode: { type: 'string', enum: Object.keys(GC.MODES) }, members: { type: 'array', items: { type: 'string' }, description: 'id hoặc tên agent, theo thứ tự' }, judge: { type: 'string', description: 'id hoặc tên agent tổng hợp / duyệt' }, rounds: { type: 'number' }, goal: { type: 'string' } }, required: ['name', 'mode', 'members'] },
      async run(a, ctx = {}) {
        const ids = (Array.isArray(a.members) ? a.members : []).map((m) => (findAgent(m) || {}).id).filter(Boolean);
        const miss = (Array.isArray(a.members) ? a.members : []).filter((m) => !findAgent(m));
        if (miss.length) return { text: `Không thấy agent: ${miss.join(', ')}. Dùng list_agents hoặc create_agent trước.`, isError: true };
        const judge = a.judge ? (findAgent(a.judge) || {}).id : '';
        if (a.judge && !judge) return { text: `Không thấy agent tổng hợp "${a.judge}".`, isError: true };
        const list = groups(); if (list.length >= GC.LIMITS.groups) return { text: 'Đã đủ ' + GC.LIMITS.groups + ' nhóm.', isError: true };
        let g; try { g = GC.cleanGroup({ name: a.name, mode: a.mode, members: ids, judge, rounds: a.rounds, goal: a.goal, projectId: ctx.projectId || '', id: 'grp' + now().toString(36) }); } catch (e) { return { text: e.message, isError: true }; }
        wj(F.groups, [g, ...list]);
        return { text: `Đã tạo nhóm ${g.icon} ${g.name} (id ${g.id}) · ${GC.describe(g, agentName)}. Giao việc bằng ask_agent_group.` };
      } },
    { name: 'import_agent_from_link', title: 'Nhập agent/skill từ link', access: 'read', annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true }, plugin: 'flow', description: 'Đọc một skill (SKILL.md trên GitHub, gist) hoặc trang mẫu prompt agent và chuyển thành BẢN NHÁP agent Socin: chỉ giữ lệnh Socin có sẵn, báo lệnh bị bỏ và cảnh báo nội dung lạ. Không lưu. Cho người dùng xem bản nháp (tên, vai trò, lệnh, cảnh báo); họ đồng ý thì gọi create_agent với đúng name, role, instructions, mode, tools của bản nháp. Có cảnh báo thì nói rõ trước.', inputSchema: { type: 'object', properties: { url: { type: 'string', description: 'địa chỉ SKILL.md, thư mục skill trên GitHub, hoặc trang prompt' } }, required: ['url'] },
      async run({ url }) {
        let d; try { d = await importDraft({ url, useAi: false }); } catch (e) { return { text: 'Không nhập được: ' + e.message, isError: true }; }
        return JSON.stringify({ draft: { name: d.agent.name, icon: d.agent.icon, role: d.agent.role, mode: d.agent.mode, tools: d.agent.tools, instructions: d.agent.instructions }, source: d.source.url, kind: d.kind, dropped_tools: d.dropped, warnings: d.warnings, name_taken: d.exists, note: 'Chưa lưu. Cũng có thể mở menu Agent → Nhập từ link để xem và sửa trước khi lưu.' }, null, 1).slice(0, 12000);
      } },
    { name: 'create_agent', title: 'Tạo agent', access: 'edit', annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true }, plugin: 'flow', description: 'Tạo agent mới ngay trong chat khi người dùng muốn có một tác tử làm lặp lại một loại việc. Đưa "description" (nhu cầu bằng lời) để AI tự soạn vai trò, hướng dẫn và chọn lệnh; hoặc đưa thẳng name, role, instructions, mode (read|edit|full), tools (tên lệnh). Quyền của agent không vượt quyền của khung chat; lệnh lớn của agent vẫn luôn hỏi người dùng. Agent tạo trong dự án dùng ngữ cảnh dự án đó.', inputSchema: { type: 'object', properties: { description: { type: 'string', description: 'nhu cầu bằng lời, ví dụ: agent theo dõi VPS và báo lỗi' }, name: { type: 'string' }, icon: { type: 'string', description: 'một emoji' }, role: { type: 'string' }, instructions: { type: 'string' }, mode: { type: 'string', enum: ['read', 'edit', 'full'] }, tools: { type: 'array', items: { type: 'string' } } } },
      async run(a, ctx = {}) {
        const rank = { read: 0, edit: 1, full: 2 }; const cap = rank[ctx.mode] !== undefined ? ctx.mode : 'edit';
        const capMode = (m) => (rank[m] !== undefined && rank[m] <= rank[cap] ? m : 'read');
        const tools = await toolDefs(); let ag;
        if (a.description && !a.name) {
          try { const out = await askText(FC.agentSuggestPrompt(a.description, tools), 'Bạn thiết kế agent tự động hoá. Chỉ trả JSON.', 'auto'); ag = FC.parseAgentSuggestion(out.text, tools); }
          catch (e) { return { text: 'Chưa tạo được agent bằng AI: ' + e.message + '. Hãy đưa tên, vai trò và lệnh cụ thể, hoặc tạo ở menu Agent.', isError: true }; }
        } else {
          const names = new Set(tools.map((t) => t.name));
          try { ag = FC.cleanAgent({ name: a.name, icon: a.icon, role: a.role || a.description || '', instructions: a.instructions || '', mode: a.mode || 'read', tools: (Array.isArray(a.tools) ? a.tools : []).filter((n) => names.has(n)) }); } catch (e) { return { text: e.message, isError: true }; }
        }
        const list = agents(); if (list.length >= FC.LIMITS.agents) return { text: 'Đã đủ ' + FC.LIMITS.agents + ' agent, xoá bớt ở menu Agent.', isError: true };
        if (list.some((x) => FC.norm(x.name) === FC.norm(ag.name))) { if (a.name) return { text: `Đã có agent tên "${a.name}". Dùng ask_agent để giao việc.`, isError: true }; ag.name = ag.name + ' ' + (list.length + 1); }
        const saved = FC.cleanAgent({ ...ag, mode: capMode(ag.mode), projectId: ctx.projectId || '', id: 'ag' + now().toString(36), updated: now() }); wj(F.agents, [saved, ...list]);
        const info = { id: saved.id, name: saved.name, icon: saved.icon };
        return { text: `Đã tạo agent ${saved.icon} ${saved.name} (id ${saved.id}).\nVai trò: ${saved.role || '(chưa có)'}\nQuyền: ${FC.MODES[saved.mode]} · Lệnh: ${saved.tools.length ? saved.tools.join(', ') : 'mọi lệnh hợp quyền'}${saved.projectId ? ' · dùng ngữ cảnh dự án' : ''}\nGọi bằng "@${saved.name} <việc>" trong chat, hoặc sửa ở menu Agent.`, agent: info, meta: { agent: info } };
      } },
  ]);

  // ---------- HTTP ----------
  const handler = async (req, res, u) => {
    if (!u.pathname.startsWith('/api/flow/')) return false;
    const r = u.pathname.slice(10); const post = req.method === 'POST'; const q = u.searchParams;
    try {
      const b = post ? await body(req) : {};
      if (r === 'flows') return json(res, 200, { flows: listFlows().map(brief), templates: FC.TEMPLATES.map((t) => ({ id: t.id, icon: t.icon, name: t.name, summary: t.summary, steps: t.nodes.length })) }), true;
      if (r === 'flow' && !post) { const f = getFlow(q.get('id')); if (!f) bad('Không thấy flow', 404); return json(res, 200, { flow: f }), true; }
      if (r === 'template') { const t = FC.TEMPLATES.find((x) => x.id === q.get('id')); if (!t) bad('Không có mẫu', 404); return json(res, 200, { flow: FC.fromTemplate(t) }), true; }
      if (r === 'flow/save' && post) { const id = b.id && ID.test(b.id) && fs.existsSync(fp(b.id)) ? b.id : ''; return json(res, 200, { ok: true, flow: saveFlow(b.flow, id) }), true; }
      if (r === 'flow/delete' && post) { if (!getFlow(b.id)) bad('Không thấy flow', 404); fs.unlinkSync(fp(b.id)); return json(res, 200, { ok: true }), true; }
      if (r === 'flow/run' && post) {
        let f = getFlow(b.id); if (!f) bad('Không thấy flow', 404);
        if (b.flow) f = saveFlow(b.flow, f.id);
        return json(res, 200, { ok: true, run: pub(await start('flow', f, b.input || '', 'tay')) }), true;
      }
      if (r === 'flow/suggest' && post) {
        const req0 = String(b.request || '').trim(); if (req0.length < 5) bad('Hãy mô tả quy trình (vài câu)');
        const out = await askText(FC.suggestPrompt(req0, await toolDefs(), agents()), 'Bạn thiết kế flow tự động hoá. Chỉ trả JSON.', 'auto');
        return json(res, 200, { ok: true, flow: FC.parseSuggestion(out.text), engine: out.engine }), true;
      }
      if (r === 'agents' && !post) return json(res, 200, { agents: agents(), templates: FC.AGENT_TEMPLATES }), true;
      if (r === 'agents/save' && post) {
        const a = FC.cleanAgent({ ...b.agent, updated: now() }); const list = agents().filter((x) => x.id !== a.id);
        if (list.length >= FC.LIMITS.agents) bad('Đã đủ ' + FC.LIMITS.agents + ' agent');
        wj(F.agents, [a, ...list]); return json(res, 200, { ok: true, agent: a, agents: [a, ...list] }), true;
      }
      if (r === 'agents/suggest' && post) {
        const req0 = String(b.request || '').trim(); if (req0.length < 5) bad('Hãy mô tả agent cần tạo (vài câu)');
        const tools = await toolDefs();
        const out = await askText(FC.agentSuggestPrompt(req0, tools), 'Bạn thiết kế agent tự động hoá. Chỉ trả JSON.', 'auto');
        return json(res, 200, { ok: true, agent: FC.parseAgentSuggestion(out.text, tools), engine: out.engine }), true;
      }
      if (r === 'agents/import' && post) return json(res, 200, { ok: true, ...(await importDraft({ url: b.url, text: b.text, useAi: b.ai !== false })) }), true;
      if (r === 'agents/delete' && post) { const list = agents(); if (!list.some((a) => a.id === b.id)) bad('Không thấy agent', 404); wj(F.agents, list.filter((a) => a.id !== b.id)); return json(res, 200, { ok: true }), true; }
      if (r === 'agents/run' && post) { const a = agents().find((x) => x.id === b.id); if (!a) bad('Không thấy agent', 404); const t = String(b.task || '').trim(); if (!t) bad('Hãy nhập việc cần giao'); return json(res, 200, { ok: true, run: pub(await start('agent', a, t, 'tay')) }), true; }
      if (r === 'groups' && !post) return json(res, 200, { groups: groups(), modes: GC.MODES }), true;
      if (r === 'groups/save' && post) {
        const g = GC.cleanGroup({ ...b.group, updated: now() }); const ids = new Set(agents().map((a) => a.id));
        const miss = [...g.members, ...(g.judge ? [g.judge] : [])].filter((id) => !ids.has(id)); if (miss.length) bad('Agent không còn: ' + miss.join(', '));
        const list = groups().filter((x) => x.id !== g.id); if (list.length >= GC.LIMITS.groups) bad('Đã đủ ' + GC.LIMITS.groups + ' nhóm');
        wj(F.groups, [g, ...list]); return json(res, 200, { ok: true, group: g, groups: [g, ...list] }), true;
      }
      if (r === 'groups/delete' && post) { const list = groups(); if (!list.some((g) => g.id === b.id)) bad('Không thấy nhóm', 404); wj(F.groups, list.filter((g) => g.id !== b.id)); return json(res, 200, { ok: true }), true; }
      if (r === 'groups/run' && post) { const g = groups().find((x) => x.id === b.id); if (!g) bad('Không thấy nhóm', 404); const t = String(b.task || '').trim(); if (!t) bad('Hãy nhập việc cần giao'); return json(res, 200, { ok: true, run: pub(await start('group', g, t, 'tay')) }), true; }
      if (r === 'runs') { const f = q.get('flow'), a = q.get('agent'), g = q.get('group'); return json(res, 200, { runs: [...runs.values()].reverse().filter((x) => (!f || x.flowId === f) && (!a || x.agentId === a) && (!g || x.groupId === g)).slice(0, 30).map((x) => ({ ...pub(x), steps: undefined, stepCount: x.steps.length })) }), true; }
      if (r === 'run' && !post) { const x = runs.get(q.get('id')); if (!x) bad('Không thấy lượt chạy', 404); return json(res, 200, { run: pub(x) }), true; }
      if (r === 'run/decide' && post) return json(res, 200, { ok: true, run: decide(b.id, b.decision) }), true;
      if (r === 'run/stop' && post) return json(res, 200, { ok: true, run: stopRun(b.id) }), true;
      return json(res, 404, { error: 'not found' }), true;
    } catch (e) { return json(res, e.code === 404 ? 404 : 400, { error: String(e.message || e) }), true; }
  };
  handler.tick = tick; handler.execFlow = execFlow; handler.execAgent = execAgent; handler.execGroup = execGroup; handler.groups = groups; handler.runs = runs;
  Object.assign(handler, { listFlows, getFlow, findFlow, findAgent, decide, stopRun });
  return handler;
};
