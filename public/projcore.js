// Lõi ngữ cảnh dự án của Socin Studio (kiểu Claude Projects), dùng chung cho trình duyệt (window.ProjCore) và server Node.
// - Dự án: Hướng dẫn (cố định), Trí nhớ (AI tự ghi/sửa, người dùng xem và chỉnh), Tệp (tìm đoạn liên quan kiểu RAG), Artifacts (sản phẩm có phiên bản).
// - Ngữ cảnh gọn theo ngân sách ký tự để vừa model nhỏ trên máy (Qwen3.5 4B): hướng dẫn > trí nhớ > đoạn tệp liên quan > danh mục.
// - Luồng (threads): nhận diện tin nhắn mới thuộc luồng nào. Định kỳ: lịch hằng ngày / mỗi giờ / hằng tuần / mỗi N phút / cron.
(function (root, factory) {
  const m = factory();
  if (typeof module === 'object' && module.exports) module.exports = m; else root.ProjCore = m;
})(typeof self !== 'undefined' ? self : this, function () {
  const LIMITS = {
    instructions: 4000, memory: 60, memoryText: 400, files: 40, fileBytes: 300000, artifacts: 60, artifactBytes: 400000, versions: 20,
    budget: { large: 3800, small: 2400, mid: 6000, big: 12000 }, // ký tự ngữ cảnh dự án gửi kèm mỗi lượt (AI Socin / model nhỏ trên máy / máy vừa ngữ cảnh 32K / máy trạm lớn ngữ cảnh 64K+)
    threads: 80, threadMessages: 300, schedules: 40,
  };
  /** Mức chi tiết theo ngân sách: độ dài hướng dẫn, trí nhớ, số tệp/artifact liệt kê, độ dài mỗi đoạn tệp, số đoạn RAG. */
  const TIERS = {
    small: { instr: 1000, mem: 700, files: 8, arts: 6, hit: 600, hits: 3 },
    large: { instr: 1800, mem: 1100, files: 15, arts: 12, hit: 900, hits: 0 }, // hits 0 = theo cài đặt RAG (mặc định 4)
    mid: { instr: 2500, mem: 1600, files: 20, arts: 15, hit: 1200, hits: 6 },
    big: { instr: 4000, mem: 3000, files: 40, arts: 25, hit: 1800, hits: 8 },
  };
  const BUDGETS = Object.keys(TIERS);
  /** Ngân sách cho model trên máy theo ngữ cảnh thật (hồ sơ máy hoặc chỉnh tay): 64K+ → big, 32K → mid, còn lại small. */
  const budgetForCtx = (numCtx) => { const n = Number(numCtx) || 0; return n >= 65536 ? 'big' : n >= 32768 ? 'mid' : 'small'; };
  const cleanBudget = (b) => (BUDGETS.includes(b) ? b : 'large');
  const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
  const str = (v, n) => (typeof v === 'string' ? v : '').slice(0, n);
  const norm = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/gi, 'd').toLowerCase();
  const rid = (p) => p + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

  // ---------- dự án ----------
  const ART_KINDS = { markdown: 'Tài liệu', html: 'Trang HTML', code: 'Mã nguồn', text: 'Văn bản', json: 'Dữ liệu JSON', svg: 'Hình SVG', mermaid: 'Sơ đồ Mermaid', react: 'Thành phần React' };
  function cleanMemory(raw) {
    if (!Array.isArray(raw)) return [];
    return raw.filter((m) => isObj(m) && typeof m.text === 'string' && m.text.trim()).slice(0, LIMITS.memory).map((m) => ({
      id: str(m.id, 40) || rid('m'), text: m.text.trim().replace(/\s+/g, ' ').slice(0, LIMITS.memoryText),
      by: m.by === 'ai' ? 'ai' : 'user', at: Number(m.at) || Date.now(), ...(m.pinned ? { pinned: true } : {}),
    }));
  }
  /** Danh mục tệp (nội dung lưu riêng trên đĩa). */
  function cleanFileMeta(raw) {
    if (!Array.isArray(raw)) return [];
    return raw.filter((f) => isObj(f) && typeof f.id === 'string' && typeof f.name === 'string').slice(0, LIMITS.files).map((f) => ({
      id: f.id.slice(0, 40), name: f.name.slice(0, 120), size: Number(f.size) || 0, chars: Number(f.chars) || 0, at: Number(f.at) || Date.now(), ...(f.summary ? { summary: str(f.summary, 300) } : {}), ...(f.source ? { source: str(f.source, 300) } : {}), ...(f.kind ? { kind: str(f.kind, 10) } : {}),
    }));
  }
  function cleanArtifactMeta(raw) {
    if (!Array.isArray(raw)) return [];
    return raw.filter((a) => isObj(a) && typeof a.id === 'string' && typeof a.title === 'string').slice(0, LIMITS.artifacts).map((a) => ({
      id: a.id.slice(0, 40), title: a.title.slice(0, 120), kind: ART_KINDS[a.kind] ? a.kind : 'text', lang: str(a.lang, 20), version: Number(a.version) || 1, at: Number(a.at) || Date.now(), by: a.by === 'user' ? 'user' : 'ai', ...(a.chatId ? { chatId: str(a.chatId, 40) } : {}),
    }));
  }
  /** Dự án đầy đủ. Tương thích bản cũ: notes (tài liệu dán chữ) vẫn giữ để chuyển thành tệp. */
  function cleanProject(p) {
    return {
      id: p.id.slice(0, 40), name: str(p.name, 80) || 'Dự án', icon: str(p.icon, 8) || '📁',
      description: str(p.description, 300),
      instructions: str(p.instructions, LIMITS.instructions),
      memory: cleanMemory(p.memory), memoryAuto: p.memoryAuto !== false,
      files: cleanFileMeta(p.files), artifacts: cleanArtifactMeta(p.artifacts),
      notes: Array.isArray(p.notes) ? p.notes.filter((x) => isObj(x) && typeof x.text === 'string').slice(0, 30).map((x) => ({ id: str(x.id, 40) || rid('n'), title: str(x.title, 80), text: x.text.slice(0, 8000) })) : [],
      createdAt: Number(p.createdAt) || Date.now(), updatedAt: Number(p.updatedAt) || 0,
    };
  }
  function cleanProjects(raw) {
    if (!Array.isArray(raw)) return [];
    return raw.filter((p) => isObj(p) && typeof p.id === 'string' && typeof p.name === 'string').slice(0, 100).map(cleanProject);
  }

  // ---------- tìm đoạn liên quan trong tệp (RAG nhẹ, không cần model nhúng) ----------
  const STOP = new Set('va la cua co cho cac nhung mot nay khi thi de duoc trong voi ve tu den o tai nhu hay hoac khong da dang se can toi ban minh chung ta no nao gi sao the vay roi cung lai ra vao len xuong the the a i the and the of to in is for on with that this it be as at by or an are from'.split(' '));
  function tokens(s) { return norm(s).split(/[^a-z0-9_]+/).filter((w) => w.length > 1 && !STOP.has(w)); }
  /** Cắt chữ thành đoạn ~size ký tự, ưu tiên ngắt ở đoạn văn / tiêu đề, chồng lấn nhẹ. */
  function chunk(text, size = 900) {
    const src = String(text || '').replace(/\r\n/g, '\n');
    const paras = src.split(/\n(?=#{1,6}\s)|\n{2,}/);
    const out = []; let cur = '';
    for (const p of paras) {
      if (cur && cur.length + p.length > size) { out.push(cur.trim()); cur = cur.slice(-120); }
      if (p.length > size * 1.5) { for (let i = 0; i < p.length; i += size) out.push(p.slice(i, i + size).trim()); cur = ''; continue; }
      cur += (cur ? '\n\n' : '') + p;
    }
    if (cur.trim()) out.push(cur.trim());
    return out.filter(Boolean);
  }
  /** Chỉ mục BM25 cho các đoạn: [{ fileId, name, i, text }]. */
  function buildIndex(chunks) {
    const docs = chunks.map((c) => { const t = tokens(c.name + ' ' + c.text); const tf = new Map(); for (const w of t) tf.set(w, (tf.get(w) || 0) + 1); return { ...c, tf, len: t.length }; });
    const df = new Map(); for (const d of docs) for (const w of d.tf.keys()) df.set(w, (df.get(w) || 0) + 1);
    const avg = docs.reduce((s, d) => s + d.len, 0) / (docs.length || 1);
    return { docs, df, avg, N: docs.length };
  }
  function search(index, query, k = 4) {
    const q = [...new Set(tokens(query))]; if (!q.length || !index.N) return [];
    const k1 = 1.4, b = 0.75;
    const scored = index.docs.map((d) => {
      let s = 0;
      for (const w of q) { const f = d.tf.get(w); if (!f) continue; const idf = Math.log(1 + (index.N - index.df.get(w) + 0.5) / (index.df.get(w) + 0.5)); s += idf * (f * (k1 + 1)) / (f + k1 * (1 - b + b * d.len / (index.avg || 1))); }
      return { d, s };
    }).filter((x) => x.s > 0).sort((a, b2) => b2.s - a.s).slice(0, k);
    return scored.map(({ d, s }) => ({ fileId: d.fileId, name: d.name, i: d.i, text: d.text, score: Math.round(s * 100) / 100 }));
  }

  // ---------- cắt đoạn cha-con + tìm kiếm lai (học từ cách Dify làm Knowledge) ----------
  // Đoạn cha (~1200 ký tự, theo tiêu đề/đoạn văn) là phần đưa cho model; đoạn con (~320 ký tự, theo câu) là phần đem so khớp.
  // So khớp con thì chính xác, trả cha thì đủ ý. Điểm = trọng số ngữ nghĩa × cosine (embedding) + trọng số từ khoá × BM25 chuẩn hoá.
  const CHUNK_VERSION = 2;
  function chunkTree(text, parentSize = 1200, childSize = 320) {
    // PDF: không ghép hai trang vào một đoạn cha để trích dẫn đúng trang
    const pages = String(text || '').split(/\n+(?=\[Trang \d+\])/);
    return pages.flatMap((pg) => chunk(pg, parentSize)).map((ptext, i) => {
      const sents = ptext.split(/(?<=[.!?…;:])\s+|\n+/).map((x) => x.trim()).filter(Boolean);
      const children = []; let cur = '';
      for (const x of sents) { if (cur && cur.length + x.length > childSize) { children.push(cur); cur = ''; } if (x.length > childSize * 1.6) { for (let j = 0; j < x.length; j += childSize) children.push(x.slice(j, j + childSize)); continue; } cur += (cur ? ' ' : '') + x; }
      if (cur) children.push(cur);
      return { i, text: ptext, children: children.length ? children : [ptext.slice(0, childSize)] };
    });
  }
  /** Trang (PDF đánh dấu [Trang n]) của đoạn cha: dấu trong đoạn, không có thì dấu gần nhất phía trước. */
  function pageOf(fullTextBefore, ptext) { const m = /\[Trang (\d+)\]/.exec(ptext) || [...String(fullTextBefore).matchAll(/\[Trang (\d+)\]/g)].pop(); return m ? Number(m[1]) : 0; }
  const cosine = (a, b) => { let d = 0, x = 0, y = 0; for (let i = 0; i < a.length; i++) { d += a[i] * b[i]; x += a[i] * a[i]; y += b[i] * b[i]; } return x && y ? d / Math.sqrt(x * y) : 0; };
  /** kids: [{ key, fileId, name, p, text, vec? }], parents: Map key "fileId#p" → { text, page }.
   *  o: { query, qvec, k, semantic (0..1), threshold } → [{ fileId, name, p, page, text, score, kw, sem, cite }] theo đoạn cha. */
  function hybridSearch(index, kids, parents, o) {
    const k = o.k || 4; const ws = o.qvec ? (typeof o.semantic === 'number' ? o.semantic : 0.7) : 0; const wk = 1 - ws;
    const kw = new Map(); for (const h of search(index, o.query, Math.min(60, kids.length))) kw.set(h.fileId + '#' + h.i, h.score);
    const maxKw = Math.max(0, ...kw.values()) || 1;
    const best = new Map();
    for (let n = 0; n < kids.length; n++) {
      const c = kids[n]; const kws = (kw.get(c.fileId + '#' + n) || 0) / maxKw; const sem = o.qvec && c.vec ? Math.max(0, cosine(o.qvec, c.vec)) : 0;
      const score = ws * sem + wk * kws; if (score <= (o.threshold ?? 0.12)) continue;
      const pk = c.fileId + '#' + c.p; const b = best.get(pk);
      if (!b || score > b.score) best.set(pk, { fileId: c.fileId, name: c.name, p: c.p, score, kw: kws, sem, child: c.text });
    }
    return [...best.values()].sort((a, b) => b.score - a.score).slice(0, k).map((h) => { const par = parents.get(h.fileId + '#' + h.p) || { text: h.child, page: 0 }; return { ...h, text: par.text, page: par.page, score: Math.round(h.score * 100) / 100, kw: Math.round(h.kw * 100) / 100, sem: Math.round(h.sem * 100) / 100, cite: `${h.name} §${h.p + 1}${par.page ? ' tr.' + par.page : ''}` }; });
  }

  // ---------- ngữ cảnh gọn ----------
  /** o: { project, hits:[{name,text}], budget:'large'|'small', threads:[{title,status}] } → chữ ngữ cảnh dự án trong ngân sách. */
  function contextText(o) {
    const p = o.project; if (!p) return '';
    const max = typeof o.budget === 'number' ? o.budget : LIMITS.budget[cleanBudget(o.budget)];
    const T = typeof o.budget === 'number' ? (max <= LIMITS.budget.small ? TIERS.small : TIERS.large) : TIERS[cleanBudget(o.budget)];
    const sec = [];
    sec.push(`Dự án đang mở: ${p.icon || ''} ${p.name}${p.description ? ' · ' + p.description : ''}`.trim());
    if (p.instructions) sec.push(`Hướng dẫn của dự án (luôn theo):\n${p.instructions.slice(0, T.instr)}`);
    const mem = [...(p.memory || [])].sort((a, b) => Number(!!b.pinned) - Number(!!a.pinned) || b.at - a.at);
    if (mem.length) {
      let room = T.mem; const lines = [];
      for (const m of mem) { const l = `- ${m.text}`; if (l.length > room) break; lines.push(l); room -= l.length + 1; }
      if (lines.length) sec.push(`Trí nhớ dự án (điều đã biết, dùng lại; sai thì sửa bằng lệnh project_memory):\n${lines.join('\n')}${lines.length < mem.length ? `\n(… còn ${mem.length - lines.length} mục)` : ''}`);
    }
    let text = sec.join('\n\n');
    const tail = [];
    const files = p.files || [], arts = p.artifacts || [];
    if (files.length) tail.push(`Tệp của dự án (${files.length}): ${files.slice(0, T.files).map((f) => f.name).join(', ')}${files.length > T.files ? '…' : ''}. Tra nội dung bằng lệnh project_files_search.`);
    if (arts.length) tail.push(`Artifacts (${arts.length}): ${arts.slice(0, T.arts).map((a) => `${a.title} [${a.id} v${a.version}]`).join(', ')}. Sửa bằng artifact_update, xem bằng artifact_read.`);
    if (o.threads && o.threads.length) tail.push(`Luồng đang mở: ${o.threads.slice(0, 6).map((t) => `${t.title} [${t.id}] (${THREAD_STATUS[t.status] || t.status})`).join('; ')}. Gửi thêm việc cho luồng bằng thread_message.`);
    const tailText = tail.join('\n');
    const hits = o.hits || [];
    if (hits.length) {
      let room = max - text.length - tailText.length - 60; const parts = [];
      for (const h of hits) { if (room < 200) break; const t = `[${h.cite || h.name}] ${h.text.slice(0, Math.min(room - 30, T.hit))}`; parts.push(t); room -= t.length + 2; }
      if (parts.length) text += `\n\nĐoạn liên quan trong tệp dự án (dùng thì ghi nguồn trong ngoặc vuông, ví dụ [${hits[0].cite || hits[0].name}]):\n${parts.join('\n---\n')}`;
    }
    if (tailText) text += '\n\n' + tailText;
    return text.slice(0, max);
  }
  /** Bảng chia ngữ cảnh (cho khung Ngữ cảnh hiển thị). */
  function contextParts(text) {
    const parts = []; const re = /(^|\n\n)(Hướng dẫn của dự án|Trí nhớ dự án|Đoạn liên quan trong tệp dự án|Tệp của dự án|Artifacts|Luồng đang mở)/g; let m;
    while ((m = re.exec(text))) parts.push({ name: m[2], at: m.index });
    return parts.map((p, i) => ({ name: p.name, chars: (i + 1 < parts.length ? parts[i + 1].at : text.length) - p.at }));
  }

  // ---------- trí nhớ: AI đề xuất ghi nhớ ----------
  /** Thao tác trí nhớ từ lệnh: add/update/remove. Trả { memory, changed, note }. */
  function applyMemory(memory, op) {
    const list = cleanMemory(memory); const text = String(op.text || '').trim().replace(/\s+/g, ' ').slice(0, LIMITS.memoryText);
    if (op.action === 'add') {
      if (!text) return { memory: list, changed: false, note: 'Thiếu nội dung cần nhớ' };
      const dup = list.find((m) => norm(m.text) === norm(text));
      if (dup) return { memory: list, changed: false, note: 'Đã có trong trí nhớ', id: dup.id };
      const it = { id: rid('m'), text, by: op.by === 'user' ? 'user' : 'ai', at: Date.now() };
      const kept = list.length >= LIMITS.memory ? list.filter((m) => m.pinned).concat(list.filter((m) => !m.pinned).sort((a, b) => b.at - a.at).slice(0, LIMITS.memory - 1 - list.filter((m) => m.pinned).length)) : list;
      return { memory: [it, ...kept], changed: true, note: 'Đã ghi nhớ', id: it.id };
    }
    const i = list.findIndex((m) => m.id === op.id || (op.match && norm(m.text).includes(norm(op.match))));
    if (i < 0) return { memory: list, changed: false, note: 'Không thấy mục trí nhớ này' };
    if (op.action === 'remove') { const id = list[i].id; list.splice(i, 1); return { memory: list, changed: true, note: 'Đã xoá khỏi trí nhớ', id }; }
    if (op.action === 'update') { if (!text) return { memory: list, changed: false, note: 'Thiếu nội dung mới' }; list[i] = { ...list[i], text, at: Date.now(), by: op.by === 'user' ? 'user' : list[i].by }; return { memory: list, changed: true, note: 'Đã sửa trí nhớ', id: list[i].id }; }
    if (op.action === 'pin') { list[i] = { ...list[i], pinned: !list[i].pinned }; return { memory: list, changed: true, note: list[i].pinned ? 'Đã ghim' : 'Đã bỏ ghim', id: list[i].id }; }
    return { memory: list, changed: false, note: 'Thao tác không hợp lệ' };
  }

  // ---------- artifacts ----------
  function guessKind(content, hint) {
    if (ART_KINDS[hint]) return hint;
    const c = String(content || '').trimStart();
    if (/^<svg[\s>]/i.test(c)) return 'svg';
    if (/^(graph\s+(TD|TB|BT|RL|LR)|flowchart\b|sequenceDiagram|classDiagram|stateDiagram|erDiagram|gantt\b|mindmap|timeline\b|journey\b)/.test(c)) return 'mermaid';
    if (/export\s+default\b/.test(c) && /return\s*\(?\s*</.test(c) && !/^</.test(c)) return 'react';
    if (/^(<!doctype html|<html[\s>])/i.test(c) || /<(body|div|section|style|script)[\s>]/i.test(c.slice(0, 400))) return 'html';
    if (/^[{[]/.test(c)) { try { JSON.parse(c); return 'json'; } catch {} }
    if (/^#{1,3}\s|\n#{1,3}\s|\n[-*]\s/.test(c)) return 'markdown';
    return 'text';
  }
  /** Sửa artifact: thay toàn bộ (content) hoặc thay một đoạn (old → new, phải xuất hiện đúng một lần). */
  function editContent(cur, op) {
    if (typeof op.content === 'string') return { ok: true, content: op.content };
    if (typeof op.old === 'string' && typeof op.new === 'string') {
      const n = op.old ? cur.split(op.old).length - 1 : 0;
      if (n !== 1) return { ok: false, error: n ? `Đoạn cần thay xuất hiện ${n} lần, cần đúng một lần` : 'Không thấy đoạn cần thay trong bản hiện tại' };
      return { ok: true, content: cur.replace(op.old, () => op.new) };
    }
    return { ok: false, error: 'Cần content (thay toàn bộ) hoặc old + new (thay một đoạn)' };
  }
  /** Khác biệt theo dòng giữa hai phiên bản (gọn, cho xem nhanh). */
  function lineDiff(a, b, max = 400) {
    const A = String(a).split('\n'), B = String(b).split('\n');
    const n = A.length, m = B.length;
    if (n * m > 4e6) return [{ t: '~', s: `(tệp lớn: ${n} → ${m} dòng)` }];
    const L = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
    for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) L[i][j] = A[i] === B[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
    const out = []; let i = 0, j = 0;
    while ((i < n || j < m) && out.length < max) {
      if (i < n && j < m && A[i] === B[j]) { out.push({ t: ' ', s: A[i] }); i++; j++; }
      else if (j < m && (i >= n || L[i][j + 1] >= L[i + 1][j])) { out.push({ t: '+', s: B[j] }); j++; }
      else { out.push({ t: '-', s: A[i] }); i++; }
    }
    return out;
  }

  // ---------- luồng ----------
  const THREAD_STATUS = { working: 'đang làm', waiting: 'chờ bạn', done: 'xong', failed: 'lỗi', stopped: 'đã dừng', idle: 'chờ việc' };
  /** Nhận diện tin nhắn thuộc luồng nào: @tên luồng, "luồng X", hoặc độ trùng từ khoá với tiêu đề/việc/tóm tắt.
   *  threads: [{ id, title, task, summary, status, updatedAt }] → { id, score, why } | null. score ≥ 0.6: chắc, 0.35–0.6: nên hỏi. */
  function routeMessage(text, threads) {
    const t = String(text || '').trim(); if (!t || !threads || !threads.length) return null;
    const n = norm(t);
    if (/^(luong moi|tach luong|mo luong)\b/.test(n)) return null;
    for (const th of threads) {
      const tn = norm(th.title);
      if (tn && (n.startsWith('@' + tn) || new RegExp(`(^|\\s)(luong|@)\\s*"?${tn.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}"?`).test(n))) return { id: th.id, score: 1, why: 'gọi tên luồng' };
    }
    const q = new Set(tokens(t)); if (q.size < 2) return null;
    let best = null;
    for (const th of threads) {
      const ref = tokens(`${th.title} ${th.title} ${th.task || ''} ${th.summary || ''}`); const rs = new Set(ref); if (!rs.size) continue;
      let hit = 0; for (const w of q) if (rs.has(w)) hit++;
      const titleHit = tokens(th.title).filter((w) => q.has(w)).length;
      let score = hit / Math.min(q.size, 8) * 0.7 + Math.min(titleHit, 3) / 3 * 0.3;
      if (/\b(luong do|viec do|tiep|tiep tuc|con nua|sua lai|them)\b/.test(n) && th.status !== 'done') score += 0.08;
      if (Date.now() - (th.updatedAt || 0) < 15 * 60000) score += 0.05;
      if (!best || score > best.score) best = { id: th.id, score: Math.min(1, Math.round(score * 100) / 100), why: `trùng ${hit} từ khoá` };
    }
    return best && best.score >= 0.35 ? best : null;
  }
  /** Tóm tắt kết quả luồng gửi về khung chính (≤ 600 ký tự). */
  function reportText(th) {
    const head = th.status === 'done' ? `✅ Luồng "${th.title}" xong` : th.status === 'waiting' ? `⏸ Luồng "${th.title}" đang chờ bạn duyệt` : th.status === 'failed' ? `⚠️ Luồng "${th.title}" lỗi` : `Luồng "${th.title}": ${THREAD_STATUS[th.status] || th.status}`;
    const body = th.status === 'waiting' && th.pending ? th.pending.title : th.status === 'failed' ? th.error : th.result;
    return `${head}${body ? ':\n' + String(body).trim().slice(0, 560) : '.'}`;
  }
  function cleanThread(t) {
    return {
      id: str(t.id, 40), title: str(t.title, 120) || 'Luồng', projectId: str(t.projectId, 40), parentId: str(t.parentId, 40), task: str(t.task, 4000),
      status: THREAD_STATUS[t.status] ? t.status : 'idle', via: str(t.via, 40) || 'chat', scheduleId: str(t.scheduleId, 40), mode: ['read', 'edit', 'full'].includes(t.mode) ? t.mode : 'edit',
      messages: Array.isArray(t.messages) ? t.messages.slice(-LIMITS.threadMessages) : [], result: str(t.result, 6000), summary: str(t.summary, 400), error: str(t.error, 1000),
      pending: isObj(t.pending) ? { name: str(t.pending.name, 80), title: str(t.pending.title, 200), input: t.pending.input, paid: !!t.pending.paid, at: Number(t.pending.at) || 0 } : null,
      engine: str(t.engine, 20), createdAt: Number(t.createdAt) || Date.now(), updatedAt: Number(t.updatedAt) || Date.now(),
    };
  }

  // ---------- định kỳ ----------
  const DAYS = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'];
  const hm = (s) => { const m = /^(\d{1,2}):(\d{2})$/.exec(String(s || '')); return m && +m[1] < 24 && +m[2] < 60 ? [+m[1], +m[2]] : null; };
  function cleanWhen(w) {
    const o = isObj(w) ? w : {};
    const kind = ['daily', 'hourly', 'weekly', 'every', 'cron', 'once'].includes(o.kind) ? o.kind : 'daily';
    const time = hm(o.time) ? String(o.time).padStart(5, '0') : '08:00';
    const days = Array.isArray(o.days) ? [...new Set(o.days.map(Number).filter((d) => d >= 0 && d <= 6))].sort() : [1, 2, 3, 4, 5];
    const minute = Math.max(0, Math.min(59, Number(o.minute) || 0));
    const every = Math.max(5, Math.min(1440, Number(o.every) || 60));
    const cron = typeof o.cron === 'string' ? o.cron.trim().slice(0, 60) : '';
    const at = Number(o.at) || 0;
    return { kind, time, days: days.length ? days : [1, 2, 3, 4, 5], minute, every, cron, at };
  }
  /** Cron 5 trường (phút giờ ngày tháng thứ): *, số, a-b, a,b, *\/n. */
  function cronField(f, lo, hi) {
    const set = new Set();
    for (const part of String(f).split(',')) {
      const m = /^(\*|\d+(?:-\d+)?)(?:\/(\d+))?$/.exec(part.trim()); if (!m) return null;
      let [a, b] = m[1] === '*' ? [lo, hi] : m[1].split('-').map(Number); if (b === undefined) b = m[2] ? hi : a;
      const step = Number(m[2] || 1); if (a < lo || b > hi || a > b || !step) return null;
      for (let x = a; x <= b; x += step) set.add(x);
    }
    return set;
  }
  function parseCron(s) {
    const f = String(s || '').trim().split(/\s+/); if (f.length !== 5) return null;
    const r = [cronField(f[0], 0, 59), cronField(f[1], 0, 23), cronField(f[2], 1, 31), cronField(f[3], 1, 12), cronField(f[4].replace(/7/g, '0'), 0, 6)];
    return r.every(Boolean) ? { min: r[0], hour: r[1], dom: r[2], mon: r[3], dow: r[4], anyDom: f[2] === '*', anyDow: f[4] === '*' } : null;
  }
  /** Lần chạy kế tiếp sau thời điểm from (ms, giờ máy). Trả ms hoặc 0 nếu không còn. */
  function nextRun(when, from = Date.now()) {
    const w = cleanWhen(when);
    const d = new Date(from); d.setSeconds(0, 0); d.setMinutes(d.getMinutes() + 1);
    if (w.kind === 'once') return w.at > from ? w.at : 0;
    if (w.kind === 'every') { const step = w.every * 60000; return Math.floor(from / step) * step + step; }
    if (w.kind === 'hourly') { if (d.getMinutes() > w.minute) d.setHours(d.getHours() + 1); d.setMinutes(w.minute); return d.getTime(); }
    if (w.kind === 'daily' || w.kind === 'weekly') {
      const [h, m] = hm(w.time);
      for (let i = 0; i < 8; i++) {
        const c = new Date(d); c.setDate(c.getDate() + i); c.setHours(h, m, 0, 0);
        if (c.getTime() < d.getTime()) continue;
        if (w.kind === 'weekly' && !w.days.includes(c.getDay())) continue;
        return c.getTime();
      }
      return 0;
    }
    const c = parseCron(w.cron); if (!c) return 0;
    for (let i = 0; i < 60 * 24 * 366; i++) {
      const mon = d.getMonth() + 1, dom = d.getDate(), dow = d.getDay();
      const dayOk = c.anyDom && c.anyDow ? true : c.anyDom ? c.dow.has(dow) : c.anyDow ? c.dom.has(dom) : c.dom.has(dom) || c.dow.has(dow);
      if (!c.mon.has(mon) || !dayOk) { d.setDate(d.getDate() + 1); d.setHours(0, 0, 0, 0); continue; }
      if (!c.hour.has(d.getHours())) { d.setHours(d.getHours() + 1, 0, 0, 0); continue; }
      if (c.min.has(d.getMinutes())) return d.getTime();
      d.setMinutes(d.getMinutes() + 1);
    }
    return 0;
  }
  function describeWhen(when) {
    const w = cleanWhen(when);
    if (w.kind === 'daily') return `Hằng ngày lúc ${w.time}`;
    if (w.kind === 'hourly') return `Mỗi giờ, phút ${String(w.minute).padStart(2, '0')}`;
    if (w.kind === 'weekly') return `${w.days.map((x) => DAYS[x]).join(', ')} lúc ${w.time}`;
    if (w.kind === 'every') return w.every % 60 === 0 ? `Mỗi ${w.every / 60} giờ` : `Mỗi ${w.every} phút`;
    if (w.kind === 'once') return w.at ? `Một lần lúc ${new Date(w.at).toLocaleString('vi-VN')}` : 'Một lần';
    return parseCron(w.cron) ? `Cron "${w.cron}"` : `Cron chưa hợp lệ "${w.cron}"`;
  }
  /** Câu tiếng Việt → lịch (dùng cho lệnh schedule_create và ô nhập nhanh). "8h sáng hằng ngày", "thứ 2 và thứ 6 lúc 9:30", "mỗi 30 phút", "mỗi giờ". */
  function parseWhen(text) {
    const n = norm(text).replace(/\s+/g, ' ');
    const cron = /\b((?:[\d*\/,-]+\s+){4}[\d*\/,-]+)\b/.exec(String(text || ''));
    if (cron && parseCron(cron[1])) return cleanWhen({ kind: 'cron', cron: cron[1] });
    let m;
    if ((m = /moi (\d+) phut/.exec(n))) return cleanWhen({ kind: 'every', every: +m[1] });
    if ((m = /moi (\d+) (gio|tieng)/.exec(n))) return cleanWhen({ kind: 'every', every: +m[1] * 60 });
    let time = null;
    if ((m = /(\d{1,2})[:h](\d{2})/.exec(n))) time = [+m[1], +m[2]];
    else if ((m = /(\d{1,2}) ?(h|gio)\b/.exec(n))) time = [+m[1], 0];
    if (time && /(chieu|toi)/.test(n) && time[0] < 12) time[0] += 12;
    const t = time ? `${String(time[0] % 24).padStart(2, '0')}:${String(time[1]).padStart(2, '0')}` : '08:00';
    if (/moi gio|hang gio|tung gio/.test(n)) return cleanWhen({ kind: 'hourly', minute: time ? time[1] : 0 });
    const days = [];
    const map = { 'chu nhat': 0, cn: 0, 'thu 2': 1, 'thu hai': 1, t2: 1, 'thu 3': 2, 'thu ba': 2, t3: 2, 'thu 4': 3, 'thu tu': 3, t4: 3, 'thu 5': 4, 'thu nam': 4, t5: 4, 'thu 6': 5, 'thu sau': 5, t6: 5, 'thu 7': 6, 'thu bay': 6, t7: 6 };
    for (const [k, v] of Object.entries(map)) if (new RegExp(`\\b${k}\\b`).test(n)) days.push(v);
    if (/ngay (lam viec|thuong)|thu 2 (den|-) thu 6/.test(n)) days.push(1, 2, 3, 4, 5);
    if (/cuoi tuan/.test(n)) days.push(0, 6);
    if (days.length) return cleanWhen({ kind: 'weekly', time: t, days });
    if (/hang tuan|moi tuan/.test(n)) return cleanWhen({ kind: 'weekly', time: t, days: [1] });
    return cleanWhen({ kind: 'daily', time: t });
  }
  function cleanSchedule(s) {
    const o = isObj(s) ? s : {};
    const t = isObj(o.target) ? o.target : {};
    const kind = ['prompt', 'flow', 'agent'].includes(t.kind) ? t.kind : 'prompt';
    return {
      id: str(o.id, 40) || rid('s'), name: str(o.name, 80) || 'Việc định kỳ', projectId: str(o.projectId, 40), enabled: o.enabled !== false,
      target: { kind, prompt: str(t.prompt, 4000), flowId: str(t.flowId, 40), agentId: str(t.agentId, 40) },
      when: cleanWhen(o.when), mode: ['read', 'edit', 'full'].includes(o.mode) ? o.mode : 'edit',
      lastRun: Number(o.lastRun) || 0, lastThreadId: str(o.lastThreadId, 40), lastStatus: str(o.lastStatus, 20), runs: Number(o.runs) || 0, createdAt: Number(o.createdAt) || Date.now(),
    };
  }

  return { CHUNK_VERSION, chunkTree, pageOf, cosine, hybridSearch, LIMITS, TIERS, BUDGETS, budgetForCtx, cleanBudget, ART_KINDS, THREAD_STATUS, DAYS, norm, rid, tokens, cleanMemory, cleanFileMeta, cleanArtifactMeta, cleanProject, cleanProjects, chunk, buildIndex, search, contextText, contextParts, applyMemory, guessKind, editContent, lineDiff, routeMessage, reportText, cleanThread, cleanWhen, parseCron, nextRun, describeWhen, parseWhen, cleanSchedule };
});
