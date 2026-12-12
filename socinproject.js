// Socin Studio: ngữ cảnh dự án kiểu Claude Projects.
// - Hướng dẫn: trong projects.json (sửa ở trang Dự án).
// - Trí nhớ: AI tự ghi/sửa bằng lệnh project_memory (người dùng tắt được), người dùng xem, sửa, ghim, xoá.
// - Tệp: nội dung chữ lưu ở <workspace>/socin-studio/project-data/<dự án>/files/, tìm đoạn liên quan (BM25) mỗi lượt.
// - Artifacts: tài liệu, trang HTML, mã... AI tạo bằng artifact_create/artifact_update, mỗi lần sửa là một phiên bản.
// Ngữ cảnh gọn (ProjCore.contextText) dùng chung cho chat, luồng, Socin Code và Agent.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const P = require('./public/projcore.js');
const AI = require('./public/aicore.js');
const DX = require('./docextract.js');

module.exports = function socinProject({ WS, json, ai, fetchImpl, ollamaUrl = AI.OLLAMA_URL }) {
  const doFetch = fetchImpl || fetch;
  const DIR = path.join(WS, 'socin-studio');
  const F = { projects: path.join(DIR, 'projects.json'), data: path.join(DIR, 'project-data'), rag: path.join(DIR, 'project-data', 'rag.json') };
  const rj = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } };
  const wj = (f, v) => { fs.mkdirSync(path.dirname(f), { recursive: true }); const tmp = f + '.tmp'; fs.writeFileSync(tmp, JSON.stringify(v)); fs.renameSync(tmp, f); };
  const bad = (m, code = 400) => { const e = new Error(m); e.code = code; throw e; };
  const ID = /^[\w-]{1,40}$/;
  const NONE = '_chat'; // artifact của cuộc trò chuyện không thuộc dự án

  // ---------- dự án ----------
  const all = () => P.cleanProjects(rj(F.projects, []));
  function get(id) { return id ? all().find((p) => p.id === id) || null : null; }
  function find(key) { const s = String(key || '').trim(); if (!s) return null; const list = all(); return list.find((p) => p.id === s) || list.find((p) => P.norm(p.name) === P.norm(s)) || null; }
  function update(id, fn) {
    const list = all(); const i = list.findIndex((p) => p.id === id); if (i < 0) bad('Không thấy dự án', 404);
    const next = P.cleanProject({ ...fn(list[i]), id, updatedAt: Date.now() }); list[i] = next; wj(F.projects, list); return next;
  }
  /** Trang Dự án gửi cả danh sách: chỉ nhận phần người dùng sửa ở đó, giữ trí nhớ/tệp/artifact trên đĩa (AI có thể vừa ghi). */
  function saveFromBrowser(raw) {
    const cur = new Map(all().map((p) => [p.id, p]));
    const list = P.cleanProjects(raw).map((p) => { const o = cur.get(p.id); return o ? { ...o, name: p.name, icon: p.icon, description: p.description, instructions: p.instructions, memoryAuto: p.memoryAuto, notes: p.notes, updatedAt: Date.now() } : { ...p, memory: [], files: [], artifacts: [] }; });
    for (const id of cur.keys()) if (!list.some((p) => p.id === id)) { try { fs.rmSync(dataDir(id), { recursive: true, force: true }); } catch {} }
    wj(F.projects, list); migrateNotes(); return all();
  }
  /** Tạo dự án mới ở server (nhập từ AI khác...). */
  function createProject(o = {}) {
    const list = all(); const p = P.cleanProject({ id: P.rid('p'), name: o.name, icon: o.icon || '📥', description: o.description, instructions: o.instructions, memory: [], files: [], artifacts: [], createdAt: Date.now(), updatedAt: Date.now() });
    wj(F.projects, [p, ...list]); return p;
  }
  function addMemory(pid, texts, by = 'ai') {
    let n = 0; update(pid, (x) => { let mem = x.memory; for (const t of texts) { const r = P.applyMemory(mem, { action: 'add', text: t, by }); if (r.changed) { mem = r.memory; n++; } } return { ...x, memory: mem }; }); return n;
  }
  const dataDir = (pid) => { if (pid !== NONE && !ID.test(pid)) bad('Mã dự án không hợp lệ'); return path.join(F.data, pid); };

  // ---------- tệp ----------
  const filePath = (pid, fid) => { if (!ID.test(fid)) bad('Mã tệp không hợp lệ'); return path.join(dataDir(pid), 'files', fid + '.txt'); };
  const readFile = (pid, fid) => { try { return fs.readFileSync(filePath(pid, fid), 'utf8'); } catch { return ''; } };
  function addFile(pid, name, text, extra = {}) {
    const t = String(text || ''); const n = String(name || '').trim().replace(/[\\/]/g, '_').slice(0, 120) || 'Tài liệu';
    if (!t.trim()) bad('Tệp trống hoặc không đọc được chữ');
    if (Buffer.byteLength(t) > P.LIMITS.fileBytes) bad(`Tệp quá lớn (tối đa ${Math.round(P.LIMITS.fileBytes / 1000)} KB chữ)`);
    const p = get(pid) || bad('Không thấy dự án', 404);
    if (p.files.length >= P.LIMITS.files && !p.files.some((f) => f.name === n)) bad(`Dự án đã đủ ${P.LIMITS.files} tệp`);
    const old = p.files.find((f) => f.name === n);
    const id = old ? old.id : P.rid('f');
    fs.mkdirSync(path.dirname(filePath(pid, id)), { recursive: true }); fs.writeFileSync(filePath(pid, id), t);
    const summary = t.replace(/^#+\s*/gm, '').replace(/\s+/g, ' ').trim().slice(0, 200);
    update(pid, (x) => ({ ...x, files: [{ id, name: n, size: Buffer.byteLength(t), chars: t.length, at: Date.now(), summary, ...(extra.source ? { source: String(extra.source).slice(0, 300) } : {}), ...(extra.kind ? { kind: extra.kind } : {}) }, ...x.files.filter((f) => f.id !== id)] }));
    idxCache.delete(pid); try { fs.unlinkSync(vecPath(pid, id)); } catch {}
    embedLater(pid);
    return { id, name: n, replaced: !!old };
  }
  function removeFile(pid, fid) { try { fs.unlinkSync(filePath(pid, fid)); } catch {} try { fs.unlinkSync(vecPath(pid, fid)); } catch {} update(pid, (x) => ({ ...x, files: x.files.filter((f) => f.id !== fid) })); idxCache.delete(pid); }
  /** Tài liệu dán chữ của bản cũ (notes) → tệp, một lần. */
  function migrateNotes() {
    for (const p of all()) {
      if (!p.notes.length) continue;
      for (const n of p.notes) { try { addFile(p.id, (n.title || 'Ghi chú') + '.md', n.text); } catch {} }
      update(p.id, (x) => ({ ...x, notes: [] }));
    }
  }
  // ---------- chỉ mục: đoạn cha-con, BM25, embedding trên máy (Ollama) ----------
  const ragCfg = () => { const c = rj(F.rag, {}); return { enabled: c.enabled !== false, embedModel: typeof c.embedModel === 'string' && /^[\w.:/-]{2,60}$/.test(c.embedModel) ? c.embedModel : 'bge-m3', semantic: Math.max(0, Math.min(1, typeof c.semantic === 'number' ? c.semantic : 0.7)), topK: Math.max(1, Math.min(8, Number(c.topK) || 4)) }; };
  const vecPath = (pid, fid) => path.join(dataDir(pid), 'vec', fid + '.json');
  const sigOf = (t) => crypto.createHash('sha1').update(P.CHUNK_VERSION + '|' + t).digest('hex').slice(0, 16);
  const idxCache = new Map();
  function index(pid) {
    const p = get(pid); if (!p || !p.files.length) return null;
    const sig = p.files.map((f) => f.id + f.at).join('|');
    const c = idxCache.get(pid); if (c && c.sig === sig) return c;
    const kids = []; const parents = new Map(); const perFile = [];
    for (const f of p.files) {
      const t = readFile(pid, f.id); const tree = P.chunkTree(t); let before = ''; const start = kids.length;
      for (const par of tree) { parents.set(f.id + '#' + par.i, { text: par.text, page: P.pageOf(before, par.text) }); before += par.text; for (const ch of par.children) kids.push({ i: kids.length, fileId: f.id, name: f.name, p: par.i, text: ch }); }
      perFile.push({ fileId: f.id, start, end: kids.length, sig: sigOf(t) });
    }
    const out = { sig, kids, parents, perFile, idx: P.buildIndex(kids), vecLoaded: false };
    idxCache.set(pid, out); return out;
  }
  /** Gắn vector đã lưu (đúng model, đúng nội dung) vào đoạn con. Trả số đoạn có vector. */
  function loadVecs(pid, ix, model) {
    let n = 0;
    for (const pf of ix.perFile) {
      const v = rj(vecPath(pid, pf.fileId), null);
      const ok = v && v.model === model && v.sig === pf.sig && Array.isArray(v.vecs) && v.vecs.length === pf.end - pf.start;
      for (let i = pf.start; i < pf.end; i++) { ix.kids[i].vec = ok ? Array.from(new Float32Array(new Uint8Array(Buffer.from(v.vecs[i - pf.start], 'base64')).buffer)) : null; if (ok) n++; }
    }
    ix.vecLoaded = model; ix.vecCount = n; return n;
  }
  async function embed(texts, model, timeout = 120000) {
    const r = await doFetch((typeof ollamaUrl === 'function' ? ollamaUrl() : ollamaUrl) + '/api/embed', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ model, input: texts, keep_alive: '10m' }), signal: AbortSignal.timeout(timeout) });
    const d = await r.json().catch(() => ({}));
    if (!r.ok || !Array.isArray(d.embeddings)) throw new Error(d.error || 'Ollama embed trả ' + r.status);
    return d.embeddings;
  }
  // Nhúng nền: từng dự án, từng tệp còn thiếu; lỗi (chưa có Ollama/model) thì dừng, tìm kiếm vẫn chạy bằng từ khoá.
  const embedState = new Map(); // pid → { running, done, total, error }
  function embedLater(pid) { const c = ragCfg(); if (!c.enabled) return; setTimeout(() => embedProject(pid).catch(() => {}), 50); }
  async function embedProject(pid) {
    // Job đang chạy (vd nạp nhiều tệp liên tiếp): đánh dấu chạy lại khi xong, không bỏ qua tệp mới.
    const st = embedState.get(pid) || {}; if (st.running) { st.again = true; return st; }
    const c = ragCfg(); const ix = index(pid); if (!ix) return {};
    const todo = ix.perFile.filter((pf) => { const v = rj(vecPath(pid, pf.fileId), null); return !(v && v.model === c.embedModel && v.sig === pf.sig); });
    const s2 = { running: true, done: 0, total: todo.reduce((a, pf) => a + pf.end - pf.start, 0), error: '' }; embedState.set(pid, s2);
    try {
      for (const pf of todo) {
        const texts = ix.kids.slice(pf.start, pf.end).map((k) => `${k.name}: ${k.text}`); const vecs = [];
        for (let i = 0; i < texts.length; i += 32) { vecs.push(...await embed(texts.slice(i, i + 32), c.embedModel)); s2.done = Math.min(s2.total, s2.done + 32); }
        fs.mkdirSync(path.dirname(vecPath(pid, pf.fileId)), { recursive: true });
        wj(vecPath(pid, pf.fileId), { model: c.embedModel, sig: pf.sig, dims: vecs[0] ? vecs[0].length : 0, at: Date.now(), vecs: vecs.map((v) => Buffer.from(new Float32Array(v).buffer).toString('base64')) });
      }
    } catch (e) { s2.error = /fetch failed|ECONNREFUSED|abort/i.test(String(e.message)) ? 'Chưa chạy Ollama: đang tìm theo từ khoá' : /not found|pull/i.test(String(e.message)) ? `Chưa có model ${c.embedModel}: bấm "Tải model nhúng"` : e.message; }
    // Nạp lại vector cho chỉ mục đang dùng: trong lúc nhúng, thêm tệp đã tạo chỉ mục mới (cache), gán cho bản cũ thì tìm kiếm vẫn ở chế độ từ khoá.
    ix.vecLoaded = false; const cur = idxCache.get(pid); if (cur) cur.vecLoaded = false;
    s2.running = false;
    if (s2.again && !s2.error) return embedProject(pid);
    return s2;
  }
  /** Tìm kiếm lai: từ khoá (BM25) + ngữ nghĩa (cosine embedding) nếu đã nhúng; trả đoạn cha kèm nguồn trích dẫn. */
  async function search(pid, q, k) {
    const ix = index(pid); if (!ix || !String(q || '').trim()) return [];
    const c = ragCfg(); let qvec = null;
    if (c.enabled) { if (ix.vecLoaded !== c.embedModel) loadVecs(pid, ix, c.embedModel); if (ix.vecCount) { try { qvec = (await embed([q], c.embedModel, 4000))[0]; } catch {} } }
    return P.hybridSearch(ix.idx, ix.kids, ix.parents, { query: q, qvec, k: k || c.topK, semantic: c.semantic });
  }
  function ragStatus(pid) {
    const c = ragCfg(); const ix = pid ? index(pid) : null;
    if (ix && ix.vecLoaded !== c.embedModel) loadVecs(pid, ix, c.embedModel);
    return { config: c, chunks: ix ? ix.kids.length : 0, parents: ix ? ix.parents.size : 0, embedded: ix ? ix.vecCount || 0 : 0, job: embedState.get(pid) || null, mode: ix && ix.vecCount ? 'lai' : 'từ khoá' };
  }

  // ---------- artifacts ----------
  const artPath = (pid, aid) => { if (!ID.test(aid)) bad('Mã artifact không hợp lệ'); return path.join(dataDir(pid || NONE), 'artifacts', aid + '.json'); };
  const readArt = (pid, aid) => rj(artPath(pid, aid), null);
  function listArts(pid) {
    if (pid && pid !== NONE) return (get(pid) || { artifacts: [] }).artifacts;
    try { return fs.readdirSync(path.join(dataDir(NONE), 'artifacts')).filter((f) => f.endsWith('.json')).map((f) => rj(path.join(dataDir(NONE), 'artifacts', f), null)).filter(Boolean).map((a) => ({ id: a.id, title: a.title, kind: a.kind, lang: a.lang, version: a.versions.length, at: a.versions[a.versions.length - 1].at, by: a.by, chatId: a.chatId })).sort((a, b) => b.at - a.at); } catch { return []; }
  }
  function saveArt(pid, a) {
    const f = artPath(pid, a.id); a.versions = a.versions.slice(-P.LIMITS.versions); wj(f, a);
    const last = a.versions[a.versions.length - 1];
    const meta = { id: a.id, title: a.title, kind: a.kind, lang: a.lang, version: last.v, at: last.at, by: a.by, ...(a.chatId ? { chatId: a.chatId } : {}) };
    if (pid && pid !== NONE) update(pid, (x) => ({ ...x, artifacts: [meta, ...x.artifacts.filter((y) => y.id !== a.id)] }));
    return meta;
  }
  function createArt(pid, o) {
    const content = String(o.content || ''); if (!content.trim()) bad('Artifact trống');
    if (Buffer.byteLength(content) > P.LIMITS.artifactBytes) bad('Artifact quá lớn');
    if (pid && pid !== NONE) { const p = get(pid) || bad('Không thấy dự án', 404); if (p.artifacts.length >= P.LIMITS.artifacts) bad(`Dự án đã đủ ${P.LIMITS.artifacts} artifact, xoá bớt trước`); }
    const a = { id: P.rid('a'), title: String(o.title || 'Artifact').slice(0, 120), kind: P.guessKind(content, o.kind), lang: String(o.lang || '').slice(0, 20), by: o.by === 'user' ? 'user' : 'ai', chatId: String(o.chatId || '').slice(0, 40), versions: [{ v: 1, content, at: Date.now(), by: o.by === 'user' ? 'user' : 'ai', note: String(o.note || 'Tạo mới').slice(0, 200) }] };
    return saveArt(pid || NONE, a);
  }
  function editArt(pid, aid, op) {
    const a = readArt(pid || NONE, aid) || bad('Không thấy artifact ' + aid + (pid ? '' : ' (cuộc trò chuyện này không thuộc dự án, artifact nằm ở dự án khác?)'), 404);
    const cur = a.versions[a.versions.length - 1].content;
    const r = P.editContent(cur, op); if (!r.ok) bad(r.error);
    if (r.content === cur) return { meta: saveArt(pid || NONE, a), same: true };
    if (Buffer.byteLength(r.content) > P.LIMITS.artifactBytes) bad('Artifact quá lớn');
    if (op.title) a.title = String(op.title).slice(0, 120);
    a.versions.push({ v: a.versions[a.versions.length - 1].v + 1, content: r.content, at: Date.now(), by: op.by === 'user' ? 'user' : 'ai', note: String(op.note || '').slice(0, 200) });
    if (!op.keepKind) a.kind = P.guessKind(r.content, op.kind || a.kind);
    return { meta: saveArt(pid || NONE, a) };
  }
  function removeArt(pid, aid) { try { fs.unlinkSync(artPath(pid || NONE, aid)); } catch {} if (pid && pid !== NONE) update(pid, (x) => ({ ...x, artifacts: x.artifacts.filter((y) => y.id !== aid) })); }

  // ---------- ngữ cảnh ----------
  /** Ngữ cảnh dự án cho một lượt: hướng dẫn + trí nhớ + đoạn tệp khớp câu hỏi + danh mục tệp/artifact (+ luồng đang mở). */
  async function contextFor(pid, query, o = {}) {
    const p = get(pid); if (!p) return { text: '', parts: [], hits: [] };
    const budget = P.cleanBudget(o.budget); const T = P.TIERS[budget];
    // Máy lớn lấy nhiều đoạn hơn cài đặt RAG (topK), máy nhỏ ít hơn; contextText vẫn cắt theo ngân sách ký tự.
    const hits = query ? await search(pid, query, T.hits ? (budget === 'small' ? T.hits : Math.max(T.hits, ragCfg().topK)) : undefined) : [];
    const text = P.contextText({ project: p, hits, budget, threads: o.threads });
    return { text, parts: P.contextParts(text), hits: hits.map((h) => ({ name: h.name, cite: h.cite, score: h.score, kw: h.kw, sem: h.sem, chars: h.text.length })) };
  }

  // ---------- lệnh cho trợ lý ----------
  const pidOf = (args, ctx) => { const k = (args && args.project) || (ctx && ctx.projectId) || ''; const p = k ? find(k) : null; return p ? p.id : ''; };
  const need = (args, ctx) => pidOf(args, ctx) || bad('Cuộc trò chuyện này chưa thuộc dự án nào. Nhờ người dùng chọn dự án ở nút Ngữ cảnh, hoặc truyền project.');
  const PROJ = { project: { type: 'string', description: 'id hoặc tên dự án (bỏ trống = dự án của cuộc trò chuyện)' } };
  const wrap = (fn) => async (args, ctx) => { try { return await fn(args || {}, ctx || {}); } catch (e) { return { text: e.message, isError: true }; } };
  ai.register([
    { name: 'project_memory', title: 'Ghi nhớ của dự án', access: 'edit', annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false }, plugin: 'studio',
      description: 'Ghi, sửa hoặc xoá một điều cần nhớ lâu dài trong dự án (sở thích, quyết định, thông tin cố định người dùng vừa cho biết). Mỗi mục một câu ngắn, viết lại bằng lời của mình. Không ghi khoá, mật khẩu, dữ liệu nhạy cảm. Mục đã có trong "Trí nhớ dự án" của ngữ cảnh thì không ghi lại.',
      inputSchema: { type: 'object', properties: { action: { type: 'string', enum: ['add', 'update', 'remove'] }, text: { type: 'string', description: 'nội dung (add/update)' }, id: { type: 'string', description: 'id mục (update/remove), hoặc dùng match' }, match: { type: 'string', description: 'một đoạn chữ của mục cần sửa/xoá' }, ...PROJ }, required: ['action'] },
      run: wrap(async (a, ctx) => {
        const pid = need(a, ctx); const p = get(pid);
        if (a.action === 'add' && !p.memoryAuto) return { text: 'Người dùng đã tắt tự ghi nhớ cho dự án này; hãy đề nghị họ tự thêm ở trang Dự án → Trí nhớ.', isError: true };
        if (/(mat khau|password|private key|seed|cum tu khoi phuc|spcr_|sk-[a-z0-9]{8})/i.test(P.norm(a.text || ''))) return { text: 'Không ghi khoá, mật khẩu hay dữ liệu bí mật vào trí nhớ.', isError: true };
        const r = P.applyMemory(p.memory, { ...a, by: 'ai' });
        if (r.changed) update(pid, (x) => ({ ...x, memory: r.memory }));
        return { text: `${r.note}${r.id ? ` (id ${r.id})` : ''}.`, isError: !r.changed && r.note !== 'Đã có trong trí nhớ', meta: { memory: r.changed ? a.action : '' } };
      }) },
    { name: 'project_files_search', title: 'Tìm trong tệp dự án', access: 'read', annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false }, plugin: 'studio',
      description: 'Tìm các đoạn liên quan trong tệp của dự án (tài liệu, PDF, Word, trang web đã nạp, quy trình, dữ liệu khách...) bằng tìm kiếm lai từ khoá + ngữ nghĩa. Trả đoạn kèm nguồn [tệp §đoạn tr.trang] để trích dẫn.',
      inputSchema: { type: 'object', properties: { q: { type: 'string', description: 'câu hỏi hoặc từ khoá' }, ...PROJ }, required: ['q'] },
      run: wrap(async (a, ctx) => { const pid = need(a, ctx); const hits = await search(pid, a.q, 6); return hits.length ? hits.map((h) => `[${h.cite}] (điểm ${h.score})\n${h.text}`).join('\n\n---\n\n').slice(0, 9000) + '\n\nKhi dùng nội dung trên, ghi nguồn trong ngoặc vuông như [tên tệp §n].' : 'Không thấy đoạn nào khớp. Thử từ khoá khác hoặc project_file_read để đọc cả tệp.'; }) },
    { name: 'project_file_read', title: 'Đọc tệp dự án', access: 'read', annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false }, plugin: 'studio',
      description: 'Đọc nội dung một tệp của dự án theo tên hoặc id (dài thì đọc từng phần, part bắt đầu từ 1).',
      inputSchema: { type: 'object', properties: { name: { type: 'string', description: 'tên hoặc id tệp' }, part: { type: 'number' }, ...PROJ }, required: ['name'] },
      run: wrap(async (a, ctx) => {
        const pid = need(a, ctx); const p = get(pid); const k = P.norm(a.name);
        const f = p.files.find((x) => x.id === a.name) || p.files.find((x) => P.norm(x.name) === k) || p.files.find((x) => P.norm(x.name).includes(k));
        if (!f) return { text: `Không có tệp "${a.name}". Tệp đang có: ${p.files.map((x) => x.name).join(', ') || '(chưa có)'}`, isError: true };
        const t = readFile(pid, f.id); const size = 8000; const parts = Math.max(1, Math.ceil(t.length / size)); const i = Math.min(parts, Math.max(1, Number(a.part) || 1));
        return `${f.name} (phần ${i}/${parts}):\n${t.slice((i - 1) * size, i * size)}`;
      }) },
    { name: 'artifact_create', title: 'Tạo artifact', access: 'edit', annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false }, plugin: 'studio',
      description: 'Tạo một sản phẩm hoàn chỉnh để người dùng xem và dùng lại: tài liệu (markdown), trang HTML (một file, CSS/JS nội tuyến), mã nguồn, dữ liệu JSON, hình SVG, sơ đồ Mermaid (kind mermaid: quy trình, sơ đồ tổ chức, luồng), thành phần React một file (kind react: export default function App, chỉ dùng React, không import thư viện khác). Dùng cho nội dung dài hoặc sẽ sửa tiếp (bài viết, kế hoạch, báo cáo, trang giới thiệu, script); câu trả lời ngắn thì trả lời thường. Người dùng thấy bản xem trước ở khung bên.',
      inputSchema: { type: 'object', properties: { title: { type: 'string' }, content: { type: 'string', description: 'toàn bộ nội dung' }, kind: { type: 'string', enum: Object.keys(P.ART_KINDS) }, lang: { type: 'string', description: 'ngôn ngữ lập trình nếu là mã' }, ...PROJ }, required: ['title', 'content'] },
      run: wrap(async (a, ctx) => { const pid = pidOf(a, ctx); const m = createArt(pid, { ...a, chatId: ctx.chatId, by: 'ai' }); return { text: `Đã tạo artifact "${m.title}" (id ${m.id}, ${P.ART_KINDS[m.kind]}, v1)${pid ? '' : ' trong cuộc trò chuyện'}. ${ctx.remote ? 'Người dùng đang chat từ máy khác (app.socin.org/station): artifact hiện ngay trong khung chat, không có khung bên.' : 'Người dùng đang xem ở khung bên.'}`, artifact: { projectId: pid || NONE, ...m }, meta: { artifact: { projectId: pid || NONE, ...m } } }; }) },
    { name: 'artifact_update', title: 'Sửa artifact', access: 'edit', annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false }, plugin: 'studio',
      description: 'Sửa artifact đã có, tạo phiên bản mới. Sửa nhỏ: old (đoạn cũ, đúng một lần) + new. Viết lại: content. Luôn ghi note ngắn nói đã đổi gì.',
      inputSchema: { type: 'object', properties: { id: { type: 'string' }, content: { type: 'string' }, old: { type: 'string' }, new: { type: 'string' }, title: { type: 'string' }, note: { type: 'string' }, ...PROJ }, required: ['id'] },
      run: wrap(async (a, ctx) => { const pid = pidOf(a, ctx); const r = editArt(pid, a.id, { ...a, by: 'ai' }); return { text: r.same ? 'Nội dung không đổi.' : `Đã lưu "${r.meta.title}" bản v${r.meta.version}.`, artifact: { projectId: pid || NONE, ...r.meta }, meta: { artifact: { projectId: pid || NONE, ...r.meta } } }; }) },
    { name: 'artifact_read', title: 'Xem artifact', access: 'read', annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false }, plugin: 'studio',
      description: 'Đọc nội dung một artifact (bản mới nhất hoặc version chỉ định) trước khi sửa.',
      inputSchema: { type: 'object', properties: { id: { type: 'string' }, version: { type: 'number' }, ...PROJ }, required: ['id'] },
      run: wrap(async (a, ctx) => { const pid = pidOf(a, ctx); const x = readArt(pid || NONE, a.id) || bad('Không thấy artifact ' + a.id, 404); const v = x.versions.find((y) => y.v === Number(a.version)) || x.versions[x.versions.length - 1]; return `${x.title} (v${v.v}/${x.versions.length}, ${P.ART_KINDS[x.kind]}):\n${v.content.slice(0, 16000)}`; }) },
  ]);

  // ---------- HTTP /api/proj/* ----------
  const MAXB = 4 * 1024 * 1024;
  const bigBody = (req) => new Promise((resolve, reject) => { let n = 0; const parts = []; req.on('data', (d) => { n += d.length; if (n > MAXB) { reject(Object.assign(new Error('Gói gửi quá lớn'), { code: 413 })); req.destroy(); } else parts.push(d); }); req.on('end', () => { try { resolve(JSON.parse(Buffer.concat(parts).toString('utf8') || '{}')); } catch { resolve({}); } }); });
  const handler = async (req, res, u) => {
    if (!u.pathname.startsWith('/api/proj/')) return false;
    const r = u.pathname.slice(10); const post = req.method === 'POST'; const q = (k) => u.searchParams.get(k) || '';
    try {
      const b = post ? await bigBody(req) : {};
      const pid = String(b.projectId || q('project') || '');
      if (r === 'list') return json(res, 200, { projects: all() }), true;
      if (r === 'context') return json(res, 200, await contextFor(pid, q('q'), { budget: q('budget') === 'local' ? (ai.localBudget ? ai.localBudget() : 'small') : P.cleanBudget(q('budget')) })), true;
      if (r === 'search') return json(res, 200, { hits: await search(pid, q('q'), 8) }), true;
      if (r === 'rag' && !post) return json(res, 200, ragStatus(pid)), true;
      if (r === 'rag' && post) { const c = { ...ragCfg(), ...(typeof b.enabled === 'boolean' ? { enabled: b.enabled } : {}), ...(typeof b.embedModel === 'string' ? { embedModel: b.embedModel.trim() } : {}), ...(typeof b.semantic === 'number' ? { semantic: b.semantic } : {}), ...(b.topK ? { topK: Number(b.topK) } : {}) }; wj(F.rag, c); idxCache.clear(); return json(res, 200, ragStatus(pid)), true; }
      if (r === 'rag/embed' && post) { get(pid) || bad('Không thấy dự án', 404); embedProject(pid).catch(() => {}); await new Promise((x) => setTimeout(x, 150)); return json(res, 200, ragStatus(pid)), true; }
      if (r === 'file/upload' && post) {
        const name = String(b.name || 'tai-lieu').slice(0, 120); const buf = Buffer.from(String(b.b64 || ''), 'base64');
        if (!buf.length) bad('Tệp trống'); if (buf.length > 25e6) bad('Tệp quá lớn (tối đa 25 MB)');
        const text = DX.officeText(name, buf); if (text.length < 20) bad('Không lấy được chữ trong tệp (tệp scan/ảnh cần OCR)');
        return json(res, 200, { ok: true, ...addFile(pid, name.replace(/\.(docx|pptx|odt)$/i, '') + '.md', text.slice(0, P.LIMITS.fileBytes - 2000), { kind: (/\.(\w+)$/.exec(name) || [, 'doc'])[1].toLowerCase() }), truncated: Buffer.byteLength(text) > P.LIMITS.fileBytes - 2000, project: get(pid) }), true;
      }
      if (r === 'file/url' && post) {
        const pg = await DX.fetchPage(b.url, doFetch);
        const text = `Nguồn: ${pg.url}\n\n# ${pg.title}\n\n${pg.text}`.slice(0, P.LIMITS.fileBytes - 2000);
        return json(res, 200, { ok: true, ...addFile(pid, pg.title.replace(/[\\/:*?"<>|]/g, ' ').slice(0, 80) + '.md', text, { source: pg.url, kind: 'web' }), project: get(pid) }), true;
      }
      if (r === 'memory' && post) {
        const p = get(pid) || bad('Không thấy dự án', 404);
        if (b.action === 'auto') return json(res, 200, { project: update(pid, (x) => ({ ...x, memoryAuto: !!b.on })) }), true;
        const x = P.applyMemory(p.memory, { action: b.action, id: b.id, text: b.text, by: 'user' }); if (!x.changed) bad(x.note);
        return json(res, 200, { project: update(pid, (y) => ({ ...y, memory: x.memory })) }), true;
      }
      if (r === 'file' && !post) { const p = get(pid) || bad('Không thấy dự án', 404); const f = p.files.find((x) => x.id === q('id')) || bad('Không thấy tệp', 404); return json(res, 200, { file: f, text: readFile(pid, f.id) }), true; }
      if (r === 'file/add' && post) return json(res, 200, { ok: true, ...addFile(pid, b.name, b.text, { kind: b.kind === 'pdf' ? 'pdf' : '' }), project: get(pid) }), true;
      if (r === 'file/remove' && post) { removeFile(pid, String(b.id || '')); return json(res, 200, { ok: true, project: get(pid) }), true; }
      if (r === 'artifacts') return json(res, 200, { artifacts: listArts(pid || NONE) }), true;
      if (r === 'artifact' && !post) { const a = readArt(pid || NONE, q('id')) || bad('Không thấy artifact', 404); return json(res, 200, { artifact: a }), true; }
      if (r === 'artifact/create' && post) return json(res, 200, { ok: true, artifact: createArt(pid, { ...b, by: 'user' }) }), true;
      if (r === 'artifact/save' && post) return json(res, 200, { ok: true, ...editArt(pid, String(b.id || ''), { content: String(b.content ?? ''), title: b.title, note: b.note || 'Người dùng sửa', by: 'user', keepKind: true }) }), true;
      if (r === 'artifact/restore' && post) { const a = readArt(pid || NONE, String(b.id || '')) || bad('Không thấy artifact', 404); const v = a.versions.find((x) => x.v === Number(b.version)) || bad('Không có phiên bản này'); return json(res, 200, { ok: true, ...editArt(pid, a.id, { content: v.content, note: `Khôi phục v${v.v}`, by: 'user' }) }), true; }
      if (r === 'artifact/remove' && post) { removeArt(pid, String(b.id || '')); return json(res, 200, { ok: true }), true; }
      return json(res, 404, { error: 'not found' }), true;
    } catch (e) { return json(res, [404, 413].includes(e.code) ? e.code : 400, { error: String(e.message || e) }), true; }
  };
  try { migrateNotes(); } catch {}
  Object.assign(handler, { all, get, find, update, createProject, addMemory, saveFromBrowser, contextFor, search, ragStatus, embedProject, addFile, createArt, editArt, readArt, listArts, NONE });
  return handler;
};
