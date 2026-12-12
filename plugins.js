// Socin Studio: Thư viện plugin.
// Mỗi plugin là một thư mục có socin-plugin.json (plugins/<id>/ đi kèm S Hub, <workspace>/socin-studio/plugins/<id>/ do người dùng cài):
//   { id, name, icon, version, category, description, tools: [tên lệnh], skills, run: { lazy, idleMinutes }, needs, permissions, ui }
// - Tắt plugin: lệnh của nó không đưa cho AI, gọi cũng bị từ chối.
// - Plugin "lazy": lệnh không nằm sẵn trong danh sách gửi cho model (bớt token mỗi lượt). AI tìm bằng socin_find, gọi bằng socin_run;
//   gọi rồi thì plugin "đang dùng" và lệnh hiện thẳng cho model; rảnh quá idleMinutes (mặc định 10 phút) thì cất lại vào thư viện.
// Trạng thái bật/tắt lưu ở <workspace>/socin-studio/plugins.json.
const fs = require('fs');
const path = require('path');
const AI = require('./public/aicore.js');

const ID_RE = /^[a-z0-9][a-z0-9-]{0,39}$/;
const TOOL_RE = /^[a-z][a-z0-9_]{1,63}$/;
const CATS = { socin: 'Socin', system: 'Hệ thống', dev: 'Lập trình', content: 'Nội dung', design: 'Thiết kế & 3D', data: 'Dữ liệu' };
const strs = (a, n = 40, len = 200) => (Array.isArray(a) ? a : []).map((x) => String(x || '').trim().slice(0, len)).filter(Boolean).slice(0, n);

/** Kiểm tra và chuẩn hoá socin-plugin.json; sai thì trả null. */
function cleanManifest(m, source) {
  if (!m || typeof m !== 'object' || !ID_RE.test(String(m.id || ''))) return null;
  const run = m.run && typeof m.run === 'object' ? m.run : {};
  return {
    id: m.id, name: String(m.name || m.id).slice(0, 60), icon: String(m.icon || '🧩').slice(0, 8), version: String(m.version || '0.0.0').slice(0, 20),
    category: CATS[m.category] ? m.category : 'system', description: String(m.description || '').slice(0, 400),
    tools: strs(m.tools, 60, 64).filter((t) => TOOL_RE.test(t)), skills: strs(m.skills, 30), needs: strs(m.needs, 10), permissions: strs(m.permissions, 10, 30),
    run: { lazy: run.lazy !== false, idleMinutes: Math.min(240, Math.max(1, Number(run.idleMinutes) || 10)) },
    ui: typeof m.ui === 'string' && /^\/[a-z0-9._\/-]{1,80}$/i.test(m.ui) ? m.ui : '', source,
  };
}

module.exports = function socinPlugins({ WS, ROOT, json, body, ai, now = () => Date.now() }) {
  const DIRS = [{ dir: path.join(ROOT, 'plugins'), source: 'builtin' }, { dir: path.join(WS, 'socin-studio', 'plugins'), source: 'user' }];
  const PREFS = path.join(WS, 'socin-studio', 'plugins.json');
  const rj = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } };
  const bad = (m, code = 400) => { const e = new Error(m); e.code = code; throw e; };
  let plugins = new Map(); let byTool = new Map();
  const lastUse = new Map();

  function load() {
    const next = new Map();
    for (const { dir, source } of DIRS) {
      let names = []; try { names = fs.readdirSync(dir, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name); } catch {}
      for (const n of names.sort()) {
        const m = cleanManifest(rj(path.join(dir, n, 'socin-plugin.json'), null), source);
        if (m && m.id === n && !(source === 'user' && next.has(m.id))) next.set(m.id, m); // người dùng không ghi đè plugin đi kèm
      }
    }
    plugins = next; byTool = new Map();
    for (const p of plugins.values()) for (const t of p.tools) if (!byTool.has(t)) byTool.set(t, p.id);
    return plugins;
  }
  load();
  const off = () => new Set(strs(rj(PREFS, {}).off, 200, 40));
  const setOff = (set) => { fs.mkdirSync(path.dirname(PREFS), { recursive: true }); fs.writeFileSync(PREFS, JSON.stringify({ ...rj(PREFS, {}), off: [...set] })); };
  const active = (p) => !p.run.lazy || now() - (lastUse.get(p.id) || 0) < p.run.idleMinutes * 60000;
  const pluginOf = (name) => plugins.get(byTool.get(name)) || null;

  /** Cổng cho sổ lệnh (socinai): lệnh nào bị tắt, lệnh nào đang cất trong thư viện, ghi nhận lần dùng. */
  const gate = {
    disabled: (name) => { const p = pluginOf(name); return !!p && off().has(p.id); },
    lazy: (name) => { const p = pluginOf(name); return !!p && !active(p); },
    touch: (name) => { const p = pluginOf(name); if (p) lastUse.set(p.id, now()); },
    plugin: (name) => { const p = pluginOf(name); return p ? p.id : ''; },
  };
  if (ai && ai.setGate) ai.setGate(gate);

  async function list() {
    const defs = ai ? await ai.allTools(false, { includeOff: true }).catch(() => []) : [];
    const have = new Set(defs.map((d) => d.name)); const o = off();
    return [...plugins.values()].map((p) => ({ ...p, enabled: !o.has(p.id), active: !o.has(p.id) && active(p), lastUse: lastUse.get(p.id) || 0, available: p.tools.filter((t) => have.has(t)).length, missing: p.tools.filter((t) => !have.has(t)) }));
  }

  // ---------- lệnh gốc: tìm và gọi lệnh trong thư viện ----------
  const score = (q, d, p) => {
    const words = AI.norm(q).split(/[^a-z0-9_]+/).filter((w) => w.length > 1); if (!words.length) return 0;
    const hay = AI.norm(`${d.name} ${d.title || ''} ${d.description || ''} ${p ? p.name + ' ' + p.description : ''}`);
    return words.reduce((s, w) => s + (AI.norm(d.name).includes(w) ? 3 : 0) + (hay.includes(w) ? 1 : 0), 0);
  };
  const summary = () => { const o = off(); return [...plugins.values()].filter((p) => !o.has(p.id)).map((p) => `${p.name} (${p.id})`).join(', '); };
  ai.register([
    { name: 'socin_find', title: 'Tìm lệnh trong thư viện', access: 'read', annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false }, plugin: 'studio', root: true,
      get description() { return `Tìm lệnh trong Thư viện Socin theo việc cần làm, trả tên lệnh, mô tả và tham số để gọi bằng socin_run. Plugin có trong thư viện: ${summary() || 'chưa có'}. Lệnh của plugin không nằm sẵn trong danh sách, hãy tìm ở đây trước khi nói là không làm được.`; },
      inputSchema: { type: 'object', properties: { q: { type: 'string', description: 'việc cần làm, ví dụ "xem log vps", "chạy test repo"' }, plugin: { type: 'string', description: 'tuỳ chọn: chỉ tìm trong một plugin (id)' } } },
      async run(a) {
        const o = off(); const defs = (await ai.allTools(false)).filter((d) => d.name !== 'socin_find' && d.name !== 'socin_run');
        const pid = String(a.plugin || '').trim();
        let hits = defs.map((d) => ({ d, p: pluginOf(d.name) })).filter((x) => !pid || (x.p && x.p.id === pid));
        if (a.q) hits = hits.map((x) => ({ ...x, s: score(a.q, x.d, x.p) })).filter((x) => x.s > 0).sort((x, y) => y.s - x.s);
        hits = hits.slice(0, pid && !a.q ? 30 : 8);
        if (!hits.length) return `Không thấy lệnh khớp "${a.q || pid}". Plugin đang bật: ${summary() || 'không có'}.${[...o].length ? ` Plugin đang tắt: ${[...o].join(', ')} (bật ở Thư viện).` : ''}`;
        for (const x of hits.slice(0, 3)) if (x.p) lastUse.set(x.p.id, now()); // chỉ mở plugin của vài kết quả đầu
        return JSON.stringify(hits.map(({ d, p }) => ({ name: d.name, title: d.title, plugin: p ? p.id : 'lõi', access: d.access, description: String(d.description || '').slice(0, 240), input: d.inputSchema })), null, 1).slice(0, 12000);
      } },
    { name: 'socin_run', title: 'Gọi lệnh trong thư viện', access: 'edit', annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true }, plugin: 'studio', root: true,
      description: 'Gọi một lệnh trong Thư viện Socin theo tên (lấy từ socin_find), arguments là tham số JSON của lệnh đó. Lệnh lớn vẫn hỏi người dùng như gọi thẳng. Kết quả dài được cắt 4.000 ký tự; đọc tiếp bằng offset.',
      inputSchema: { type: 'object', properties: { name: { type: 'string' }, arguments: { type: 'object' }, offset: { type: 'number', description: 'đọc tiếp kết quả từ ký tự này' } }, required: ['name'] },
      async run(a, ctx) {
        const w = AI.unwrapRun('socin_run', a);
        if (!w.name || w.name === 'socin_run') return { text: 'Thiếu tên lệnh (lấy từ socin_find)', isError: true };
        const r = await ai.callTool(w.name, w.input, { confirmed: false, mode: ctx.mode, via: ctx.via, ctx });
        return { ...r, text: AI.capText(r.text, w.offset) };
      } },
  ]);

  // ---------- HTTP /api/plugins ----------
  const handler = async (req, res, u) => {
    if (u.pathname !== '/api/plugins' && !u.pathname.startsWith('/api/plugins/')) return false;
    const r = u.pathname.slice(13); const post = req.method === 'POST';
    try {
      if (r === '' && !post) return json(res, 200, { plugins: await list(), cats: CATS }), true;
      if (r === 'toggle' && post) {
        const b = await body(req); const p = plugins.get(String(b.id || '')) || bad('Không thấy plugin', 404);
        const set = off(); if (b.enabled) set.delete(p.id); else { set.add(p.id); lastUse.delete(p.id); } setOff(set);
        return json(res, 200, { ok: true, plugins: await list() }), true;
      }
      if (r === 'reload' && post) { load(); return json(res, 200, { ok: true, plugins: await list() }), true; }
      return json(res, 404, { error: 'not found' }), true;
    } catch (e) { return json(res, e.code === 404 ? 404 : 400, { error: String(e.message || e) }), true; }
  };
  Object.assign(handler, { gate, list, load, plugins: () => plugins, lastUse });
  return handler;
};
module.exports.cleanManifest = cleanManifest;
