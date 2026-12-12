// Lễ tân của Socin Studio (lõi thuần ở public/intakecore.js): model trên máy đọc tin đầu vào, phân tích, phân loại,
// rồi chọn AI nhận việc (model trên máy, AI Socin/Claude, agent). Dùng model ĐANG NẠP trong Ollama để không chiếm thêm RAM.
// - GET  /api/intake            cấu hình + model lễ tân + thống kê
// - POST /api/intake/config     { on, model, localEasy, routes }
// - POST /api/intake/classify   { text, hasImages, linked, deviceReady, mode, agents } → { ticket, route, note, badge, model, ms }
// - GET  /api/intake/log        nhật ký phiếu gần đây
// - lệnh studio_intake (chỉ đọc) cho AI ngoài qua cổng MCP: "việc này nên giao ai".
// Dữ liệu: <workspace>/socin-studio/intake.json (cấu hình), intake-log.json (200 phiếu gần nhất, chỉ 160 ký tự đầu mỗi tin).
const fs = require('fs');
const path = require('path');
const I = require('./public/intakecore.js');
const R = require('./public/rolecore.js');

module.exports = function socinIntake({ WS, json, body, ai, fetchImpl }) {
  const DIR = path.join(WS, 'socin-studio'); fs.mkdirSync(DIR, { recursive: true });
  const F = { cfg: path.join(DIR, 'intake.json'), log: path.join(DIR, 'intake-log.json'), roles: path.join(DIR, 'roles.json'), llm: path.join(DIR, 'llm.json') };
  const rj = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } };
  const wj = (f, v) => fs.writeFileSync(f, JSON.stringify(v));
  const doFetch = fetchImpl || fetch;
  const bad = (m, code = 400) => { const e = new Error(m); e.code = code; throw e; };
  const config = () => I.cleanConfig(rj(F.cfg, {}));
  const url = () => (ai && typeof ai.ollamaUrl === 'function' ? ai.ollamaUrl() : 'http://127.0.0.1:11434');

  /** Model đang nạp trong Ollama (/api/ps). Ollama chưa chạy thì []. */
  async function loaded() {
    try { const r = await doFetch(url() + '/api/ps', { signal: AbortSignal.timeout(2000) }); if (!r.ok) return []; const d = await r.json(); return (d.models || []).map((m) => m.name || m.model).filter(Boolean); } catch { return []; }
  }
  /** Thứ tự ưu tiên: model Thư ký, model Thợ, model chung ở nút Model. */
  function prefer() {
    const rc = R.cleanConfig(rj(F.roles, {}));
    let main = ''; try { main = require('./public/aicore.js').cleanLlmConfig(rj(F.llm, {})).model; } catch {}
    return [rc.device.clerk, rc.device.worker, main];
  }
  async function chosen() { return I.pickModel(config(), await loaded(), prefer()); }

  /** Hỏi model lễ tân. Dùng đúng num_ctx như các lượt khác để Ollama không nạp lại model. */
  async function askModel(model, text, agents) {
    const numCtx = ai && typeof ai.machine === 'function' ? ai.machine().numCtx : undefined;
    const r = await doFetch(url() + '/api/chat', {
      method: 'POST', signal: AbortSignal.timeout(45000),
      body: JSON.stringify({ model, stream: false, think: false, format: 'json', keep_alive: '30m', options: { temperature: 0, num_predict: 400, ...(numCtx ? { num_ctx: numCtx } : {}) },
        messages: [{ role: 'system', content: I.systemPrompt(agents) }, { role: 'user', content: String(text).slice(0, I.LIMITS.text) }] }),
    });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.error || 'Ollama trả ' + r.status);
    return (d.message && d.message.content) || '';
  }

  /** Phân tích + phân loại + chọn nơi nhận. Lỗi model thì dùng luật, không bao giờ chặn tin nhắn. */
  async function classify({ text, hasImages = false, linked = false, deviceReady = false, mode = 'auto', online, agents = [], threads = true } = {}) {
    const t0 = Date.now(); const cfg = config();
    const ags = (Array.isArray(agents) ? agents : []).filter((a) => a && typeof a.name === 'string').slice(0, 30).map((a) => ({ id: String(a.id || '').slice(0, 60), name: a.name.slice(0, 60), role: String(a.role || '').slice(0, 200) }));
    const q = String(text || '').slice(0, I.LIMITS.text);
    const rules = I.ruleClassify(q, ags);
    let fromModel = null, model = '', error = '';
    if (cfg.on && q && !I.quickOnly(q)) {
      const pick = await chosen(); model = pick.model;
      if (model && (deviceReady || pick.why === 'đang nạp sẵn' || pick.why === 'bạn chọn')) {
        try { fromModel = I.parseTicket(await askModel(model, q, ags), ags); if (!fromModel) error = 'Model trả sai mẫu, dùng luật'; } catch (e) { error = e.message; }
      }
    }
    const ticket = I.merge(fromModel, rules);
    const r = I.route(ticket, { linked, deviceReady, mode, online, hasImages, agents: ags, threads: threads !== false }, cfg);
    const ms = Date.now() - t0;
    const log = rj(F.log, []); log.push(I.logEntry(q, ticket, r, { ms, ...(ticket.by === 'model' ? { model } : {}) }));
    try { wj(F.log, log.slice(-I.LIMITS.log)); } catch {}
    return { ok: true, on: cfg.on, ticket, route: r, note: I.noteFor(ticket, r), badge: I.badge(ticket, r), model: ticket.by === 'model' ? model : '', ms, ...(error ? { error } : {}) };
  }

  if (ai && typeof ai.register === 'function') ai.register([
    { name: 'studio_intake', title: 'Lễ tân: việc này nên giao ai', access: 'read', annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false }, plugin: 'studio',
      description: 'Phân tích và phân loại một yêu cầu bằng model trên máy (lễ tân Socin): loại việc, độ khó 1-3, có dữ liệu riêng tư không, các bước gợi ý, và AI nên nhận việc (model trên máy / AI Socin / agent). Dùng khi cần quyết định giao việc cho ai trước khi làm.',
      inputSchema: { type: 'object', properties: { text: { type: 'string', description: 'Yêu cầu cần phân loại' } }, required: ['text'] },
      async run(a) {
        const x = await classify({ text: a.text, linked: !!(ai.socinLinked && ai.socinLinked()), deviceReady: true });
        const t = x.ticket;
        return { text: `${x.badge}\nLý do: ${x.route.reason}${t.summary ? '\nÝ chính: ' + t.summary : ''}${t.steps.length ? '\nBước: ' + t.steps.join(' → ') : ''}\n(phân loại bằng ${t.by === 'model' ? 'model ' + x.model : 'luật từ khoá'}, ${x.ms} ms)` };
      } },
  ]);

  const handler = async (req, res, u) => {
    if (!u.pathname.startsWith('/api/intake')) return false;
    const r = u.pathname.slice('/api/intake'.length); const post = req.method === 'POST';
    try {
      if (r === '' && !post) { const pick = await chosen(); return json(res, 200, { config: config(), model: pick.model, why: pick.why, loaded: await loaded(), cats: I.CATS, stats: I.stats(rj(F.log, [])) }), true; }
      if (r === '/config' && post) { const b = await body(req); if (b.model && !/^[\w.:\/-]{2,80}$/.test(String(b.model))) bad('Tên model không hợp lệ'); wj(F.cfg, I.cleanConfig({ ...config(), ...b })); return json(res, 200, { ok: true, config: config() }), true; }
      if (r === '/classify' && post) { const b = await body(req); return json(res, 200, await classify(b)), true; }
      if (r === '/log' && !post) { const log = rj(F.log, []); return json(res, 200, { log: log.slice(-50).reverse(), stats: I.stats(log) }), true; }
      return json(res, 404, { error: 'not found' }), true;
    } catch (e) { return json(res, e.code && e.code < 600 ? e.code : 500, { error: e.message }), true; }
  };
  handler.classify = classify; handler.config = config;
  return handler;
};
