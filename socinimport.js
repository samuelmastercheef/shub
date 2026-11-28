// Socin Studio: nhập dự án từ AI khác (Claude, ChatGPT, Gemini, dán tay).
// Bước 1 /api/import/preview: đọc file xuất (ZIP/JSON) hoặc nội dung dán, giữ bản đọc trong bộ nhớ 30 phút, trả bản xem trước gọn.
// Bước 2 /api/import/commit: người dùng chọn dự án và cuộc trò chuyện → tạo dự án Socin:
//   hướng dẫn, tài liệu (thành Tệp), trí nhớ (có sẵn trong file xuất, hoặc AI tóm tắt nếu bật), bản ghi trò chuyện (Tệp tìm kiếm được),
//   tối đa 20 cuộc gần nhất mở thành Luồng để nhắn tiếp. Khoá, mật khẩu lọt trong nội dung được thay bằng [đã ẩn] trước khi lưu.
const IC = require('./importcore.js');
const P = require('./public/projcore.js');

module.exports = function socinImport({ json, ai, proj, threads, now = () => Date.now() }) {
  const cache = new Map(); // importId → { at, data }
  const bad = (m, code = 400) => { const e = new Error(m); e.code = code; throw e; };
  const sweep = () => { for (const [k, v] of cache) if (now() - v.at > 30 * 60e3) cache.delete(k); };
  const MAX_THREADS = 20;

  function scrubAll(r) {
    let hidden = 0; const s = (t) => { const x = IC.scrub(t); hidden += x.hidden; return x.text; };
    for (const p of r.projects) { p.name = s(p.name); p.description = s(p.description); p.instructions = s(p.instructions); p.memory = p.memory.map(s); p.docs.forEach((d) => { d.text = s(d.text); }); }
    for (const c of r.conversations) { c.title = s(c.title); c.messages.forEach((m) => { m.text = s(m.text); }); }
    r.generalMemory = (r.generalMemory || []).map(s);
    r.hidden = hidden; return r;
  }
  function load(data) {
    sweep(); const id = P.rid('imp'); scrubAll(data); cache.set(id, { at: now(), data });
    return { importId: id, hidden: data.hidden, ...IC.preview(data) };
  }

  async function summarize(src, p, convs) {
    if (!ai || !ai.ask) return { items: [], note: 'chưa có model để tóm tắt' };
    const sample = [p && p.instructions ? 'Hướng dẫn dự án:\n' + p.instructions.slice(0, 3000) : '', ...convs.slice(0, 12).map((c) => IC.transcript(c, src).slice(0, 1500))].filter(Boolean).join('\n\n---\n\n').slice(0, 14000);
    if (!sample.trim()) return { items: [], note: 'không có nội dung để tóm tắt' };
    const prompt = `Dưới đây là hướng dẫn và các cuộc trò chuyện người dùng đã có với ${IC.SOURCES[src] || 'một AI khác'}. Rút ra tối đa 8 điều nên nhớ lâu dài về người dùng và dự án (sở thích, quy ước, bối cảnh, quyết định đã chốt). Mỗi điều một dòng, bắt đầu bằng "- ", tiếng Việt, ngắn gọn. Không ghi mật khẩu, khoá hay số tài khoản.\n\n${sample}`;
    try {
      const r = await ai.ask({ messages: [{ role: 'user', content: [{ type: 'text', text: prompt }] }], pref: 'auto' });
      if (!r.ok) return { items: [], note: r.error || 'model không trả lời' };
      const text = (r.content || []).filter((b) => b.type === 'text').map((b) => b.text).join('\n');
      return { items: IC.memLines(text.split('\n').filter((l) => /^\s*[-*•]/.test(l)).join('\n')).map((t) => IC.scrub(t).text).filter((t) => !t.includes('[đã ẩn]')).slice(0, 8), note: '' };
    } catch (e) { return { items: [], note: e.message }; }
  }

  /** Đưa một nhóm (dự án gốc hoặc trò chuyện lẻ) vào một dự án Socin. */
  async function fill(pid, src, p, convs, o, out) {
    const r = { projectId: pid, files: 0, memory: 0, threads: 0, notes: [] };
    if (p) {
      if (p.instructions.length > P.LIMITS.instructions) { proj.addFile(pid, `Hướng dẫn gốc (${IC.SOURCES[src]}).md`, p.instructions.slice(0, P.LIMITS.fileBytes - 1000), { kind: 'import' }); r.files++; r.notes.push('Hướng dẫn dài nên bản đầy đủ nằm trong Tệp'); }
      for (const d of p.docs) { try { proj.addFile(pid, d.name, d.text.slice(0, P.LIMITS.fileBytes - 1000), { kind: 'import' }); r.files++; } catch (e) { r.notes.push(`${d.name}: ${e.message}`); } }
      if (p.memory.length) r.memory += proj.addMemory(pid, p.memory, 'user');
    }
    if (convs.length && o.transcripts !== false) for (const f of IC.transcriptFiles(convs, src)) { try { proj.addFile(pid, f.name, f.text, { kind: 'import' }); r.files++; } catch (e) { r.notes.push(`${f.name}: ${e.message}`); } }
    if (o.threads && threads && out.threadsLeft > 0) {
      for (const c of [...convs].sort((a, b) => b.createdAt - a.createdAt).slice(0, out.threadsLeft)) {
        threads.adopt({ title: c.title, projectId: pid, task: `Trò chuyện nhập từ ${IC.SOURCES[src]}: ${c.title}`, messages: IC.toThreadMessages(c.messages), via: 'import', createdAt: c.createdAt || now() });
        r.threads++; out.threadsLeft--;
      }
    }
    if (o.summarize) { const s = await summarize(src, p, convs); if (s.items.length) r.memory += proj.addMemory(pid, s.items, 'ai'); else if (s.note) r.notes.push('Chưa tóm tắt trí nhớ: ' + s.note); }
    return r;
  }

  async function commit(b) {
    const c = cache.get(String(b.importId || '')) || bad('Bản đọc đã hết hạn, hãy chọn lại file', 410);
    const d = c.data; const src = d.source;
    const pick = new Set(Array.isArray(b.projects) ? b.projects.map(String) : []);
    const convPick = new Set(Array.isArray(b.conversations) ? b.conversations.map(String) : []);
    const o = { threads: !!b.threads, summarize: !!b.summarize, transcripts: b.transcripts !== false };
    const out = { threadsLeft: MAX_THREADS, results: [] };
    const made = new Map(); // key dự án gốc → pid Socin
    for (const p of d.projects.filter((x) => pick.has(x.key))) {
      const np = proj.createProject({ name: b.names && typeof b.names[p.key] === 'string' && b.names[p.key].trim() ? b.names[p.key].trim() : p.name, description: p.description || `Nhập từ ${IC.SOURCES[src]}`, instructions: p.instructions, icon: '📥' });
      made.set(p.key, np.id);
      const convs = d.conversations.filter((x) => x.projectKey === p.key && convPick.has(x.id));
      out.results.push({ name: np.name, ...(await fill(np.id, src, p, convs, o, out)) });
    }
    // trò chuyện lẻ (không thuộc dự án đã chọn): vào dự án đích người dùng chọn
    const loose = d.conversations.filter((x) => convPick.has(x.id) && !made.has(x.projectKey));
    if (loose.length) {
      let pid = '';
      const t = String(b.looseTarget || 'new');
      if (t.startsWith('proj:') && made.has(t.slice(5))) pid = made.get(t.slice(5));
      else if (t !== 'new' && proj.get(t)) pid = t;
      if (!pid) { const np = proj.createProject({ name: String(b.looseName || '').trim() || `Trò chuyện từ ${IC.SOURCES[src]}`, description: `${loose.length} cuộc trò chuyện nhập từ ${IC.SOURCES[src]}`, icon: '📥' }); pid = np.id; }
      const r = await fill(pid, src, null, loose, o, out);
      if (d.generalMemory && d.generalMemory.length && b.generalMemory !== false) r.memory += proj.addMemory(pid, d.generalMemory, 'user');
      out.results.push({ name: proj.get(pid).name, ...r });
    }
    if (!out.results.length) bad('Chưa chọn dự án hay cuộc trò chuyện nào');
    return { ok: true, results: out.results, projects: proj.all() };
  }

  const MAXB = 160 * 1024 * 1024;
  const bigBody = (req) => new Promise((resolve, reject) => { let n = 0; const parts = []; req.on('data', (x) => { n += x.length; if (n > MAXB) { reject(Object.assign(new Error('File quá lớn (tối đa khoảng 110 MB)'), { code: 413 })); req.destroy(); } else parts.push(x); }); req.on('end', () => { try { resolve(JSON.parse(Buffer.concat(parts).toString('utf8') || '{}')); } catch { resolve({}); } }); });
  const handler = async (req, res, u) => {
    if (!u.pathname.startsWith('/api/import/')) return false;
    const r = u.pathname.slice(12);
    try {
      if (req.method !== 'POST') return json(res, 405, { error: 'POST' }), true;
      const b = await bigBody(req);
      if (r === 'preview') {
        if (b.paste) return json(res, 200, load(IC.fromPaste(b.paste))), true;
        const buf = Buffer.from(String(b.b64 || ''), 'base64'); if (!buf.length) bad('Chưa chọn file');
        return json(res, 200, load(IC.parseExport(String(b.name || ''), buf))), true;
      }
      if (r === 'commit') return json(res, 200, await commit(b)), true;
      return json(res, 404, { error: 'not found' }), true;
    } catch (e) { return json(res, [404, 410, 413].includes(e.code) ? e.code : 400, { error: String(e.message || e) }), true; }
  };
  Object.assign(handler, { load, commit, cache });
  return handler;
};
