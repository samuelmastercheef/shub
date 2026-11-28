// Nhập dự án và cuộc trò chuyện từ AI khác (Claude, ChatGPT, Gemini) vào Socin Studio.
// Chỉ đọc file xuất dữ liệu chính thức mà người dùng tự tải về, không đăng nhập hộ, không gọi API của nền tảng khác:
// - Claude: Cài đặt → Quyền riêng tư → Xuất dữ liệu → ZIP có conversations.json, projects.json (hướng dẫn + tài liệu dự án), memories.json (nếu có).
// - ChatGPT: Cài đặt → Kiểm soát dữ liệu → Xuất dữ liệu → ZIP có conversations.json (cuộc trò chuyện trong Project có gizmo_id "g-p-…").
// - Gemini: Google Takeout → Hoạt động của tôi → Ứng dụng Gemini (định dạng JSON) → MyActivity.json.
// - Dán tay: tên, hướng dẫn, tài liệu (markdown/chữ) của một dự án ở bất kỳ AI nào.
// Kết quả chuẩn: { source, projects: [{ key, name, description, instructions, memory: [], docs: [{ name, text }] }], conversations: [{ id, title, createdAt, projectKey, messages: [{ role, text }] }] }
const DX = require('./docextract.js');

const SOURCES = { claude: 'Claude', chatgpt: 'ChatGPT', gemini: 'Gemini', paste: 'Dán tay' };
const str = (v) => (typeof v === 'string' ? v : '');
const ts = (v) => { if (typeof v === 'number') return v < 1e12 ? Math.round(v * 1000) : v; const t = Date.parse(str(v)); return Number.isFinite(t) ? t : 0; };
const decode = (s) => s.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos|nbsp);/gi, (m, e) => (e[0] === '#' ? String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : +e.slice(1)) : { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' }[e.toLowerCase()]));
const htmlToText = (h) => decode(String(h || '').replace(/<(br|hr)\s*\/?>/gi, '\n').replace(/<\/(p|div|li|h\d|pre|tr)>/gi, '\n').replace(/<li[^>]*>/gi, '- ').replace(/<[^>]+>/g, '')).replace(/\n{3,}/g, '\n\n').trim();

// ---------- ẩn khoá, mật khẩu lọt trong nội dung ----------
const SECRET_RES = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
  /\bsk-(?:proj-|ant-[a-z0-9]+-)?[A-Za-z0-9_-]{20,}/g, // OpenAI, Anthropic
  /\bAKIA[0-9A-Z]{16}\b/g, // AWS
  /\bgh[pousr]_[A-Za-z0-9]{30,}\b/g, /\bgithub_pat_[A-Za-z0-9_]{40,}\b/g,
  /\bxox[abprs]-[A-Za-z0-9-]{10,}/g, // Slack
  /\bAIza[0-9A-Za-z_-]{35}\b/g, // Google
  /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g, // JWT
  /\b\d{8,10}:AA[A-Za-z0-9_-]{30,}\b/g, // Telegram bot
];
const LABELED = /((?:mật khẩu|mat khau|password|passwd|pwd|passphrase|secret|token|api[ _-]?key|khoá riêng|khóa riêng|private key)\s*[:=]\s*["']?)([^\s"'`,;]{6,})/gi;
/** Thay khoá/mật khẩu bằng [đã ẩn]. Trả { text, hidden } */
function scrub(text) {
  let hidden = 0; let t = String(text || '');
  for (const re of SECRET_RES) t = t.replace(re, () => (hidden++, '[đã ẩn]'));
  t = t.replace(LABELED, (m, k, v) => (v === '[đã' ? m : (hidden++, k + '[đã ẩn]')));
  return { text: t, hidden };
}

// ---------- Claude ----------
function claudeText(m) {
  const parts = [];
  if (Array.isArray(m.content) && m.content.length) {
    for (const c of m.content) if (c && c.type === 'text' && str(c.text)) parts.push(c.text);
  } else if (str(m.text)) parts.push(m.text);
  for (const a of Array.isArray(m.attachments) ? m.attachments : []) if (a && str(a.extracted_content)) parts.push(`[Tệp đính kèm ${str(a.file_name) || ''}]\n${a.extracted_content}`);
  return parts.join('\n\n').trim();
}
// tiêu đề (# …, **…**, dòng kết thúc bằng :) không phải điều cần nhớ
function memLines(s) { return str(s).split('\n').filter((l) => !/^\s*#/.test(l) && !/^\s*\*\*[^*]+\*\*:?\s*$/.test(l) && !/:\s*$/.test(l)).map((l) => l.replace(/^\s*(?:[-*•]|\d+[.)])\s+/, '').replace(/\*\*/g, '').trim()).filter((l) => l.length > 3 && l.length < 400).slice(0, 30); }
function parseClaude(files) {
  const projects = []; const conversations = [];
  const pj = files.projects; const mem = files.memories && typeof files.memories === 'object' ? (Array.isArray(files.memories) ? files.memories[0] || {} : files.memories) : {};
  const pmem = mem && typeof mem.project_memories === 'object' && mem.project_memories ? mem.project_memories : {};
  for (const p of Array.isArray(pj) ? pj : []) {
    if (!p || typeof p !== 'object' || p.is_starter_project) continue;
    const key = 'claude:' + (str(p.uuid) || projects.length);
    projects.push({ key, name: str(p.name) || 'Dự án Claude', description: str(p.description), instructions: str(p.prompt_template), memory: memLines(pmem[p.uuid]),
      docs: (Array.isArray(p.docs) ? p.docs : []).filter((d) => d && str(d.content).trim()).map((d) => ({ name: str(d.filename) || 'Tài liệu', text: d.content })), createdAt: ts(p.created_at) });
  }
  for (const c of Array.isArray(files.conversations) ? files.conversations : []) {
    if (!c || !Array.isArray(c.chat_messages)) continue;
    const messages = c.chat_messages.map((m) => ({ role: m.sender === 'human' ? 'user' : 'assistant', text: claudeText(m) })).filter((m) => m.text);
    if (!messages.length) continue;
    const pk = str(c.project_uuid || (c.project && c.project.uuid));
    conversations.push({ id: 'claude:' + (str(c.uuid) || conversations.length), title: str(c.name) || messages[0].text.slice(0, 60), createdAt: ts(c.created_at), projectKey: pk && projects.some((p) => p.key === 'claude:' + pk) ? 'claude:' + pk : '', messages });
  }
  const general = memLines(mem.conversations_memory);
  return { source: 'claude', projects, conversations, generalMemory: general };
}

// ---------- ChatGPT ----------
function gptPart(p) {
  if (typeof p === 'string') return p;
  if (p && typeof p === 'object') { if (str(p.text)) return p.text; if (p.content_type === 'image_asset_pointer') return '[ảnh]'; }
  return '';
}
function parseChatGPT(list) {
  const conversations = []; const groups = new Map();
  for (const c of Array.isArray(list) ? list : []) {
    if (!c || typeof c.mapping !== 'object' || !c.mapping) continue;
    // đi từ current_node ngược lên gốc để lấy đúng nhánh đang hiện
    const chain = []; let id = c.current_node; const seen = new Set();
    if (!id || !c.mapping[id]) { const leaves = Object.values(c.mapping).filter((n) => n && (!n.children || !n.children.length)); id = leaves.length ? leaves[leaves.length - 1].id : null; }
    while (id && c.mapping[id] && !seen.has(id)) { seen.add(id); chain.push(c.mapping[id]); id = c.mapping[id].parent; }
    chain.reverse();
    const messages = []; let instr = '';
    for (const n of chain) {
      const m = n.message; if (!m || !m.author) continue;
      const ct = m.content || {};
      if (ct.content_type === 'user_editable_context') { instr = [str(ct.user_profile), str(ct.user_instructions)].filter(Boolean).join('\n\n'); continue; }
      if (m.metadata && m.metadata.is_visually_hidden_from_conversation) continue;
      const role = m.author.role; if (role !== 'user' && role !== 'assistant') continue;
      let text = '';
      if (Array.isArray(ct.parts)) text = ct.parts.map(gptPart).filter(Boolean).join('\n');
      else if (str(ct.text)) text = ct.text;
      if (ct.content_type === 'code' && text) text = '```\n' + text + '\n```';
      if (text.trim()) messages.push({ role, text: text.trim() });
    }
    if (!messages.length) continue;
    const g = str(c.gizmo_id); const isProject = /^g-p-/.test(g) || c.gizmo_type === 'snorlax';
    let projectKey = '';
    if (isProject) {
      projectKey = 'chatgpt:' + g;
      if (!groups.has(projectKey)) groups.set(projectKey, { key: projectKey, name: '', description: '', instructions: '', memory: [], docs: [], createdAt: ts(c.create_time), titles: [] });
      const gr = groups.get(projectKey); gr.titles.push(str(c.title)); if (instr && !gr.instructions) gr.instructions = instr;
    }
    conversations.push({ id: 'chatgpt:' + (str(c.conversation_id || c.id) || conversations.length), title: str(c.title) || messages[0].text.slice(0, 60), createdAt: ts(c.create_time), projectKey, messages });
  }
  let n = 0;
  const projects = [...groups.values()].map((g) => ({ ...g, name: `Dự án ChatGPT ${++n}${g.titles[0] ? ' (' + g.titles[0].slice(0, 40) + ')' : ''}`, titles: undefined }));
  return { source: 'chatgpt', projects, conversations };
}

// ---------- Gemini (Google Takeout, Hoạt động của tôi) ----------
function parseGemini(list) {
  const items = (Array.isArray(list) ? list : []).filter((x) => x && /gemini|bard/i.test(str(x.header) + ' ' + (Array.isArray(x.products) ? x.products.join(' ') : '')))
    .map((x) => ({ at: ts(x.time), prompt: str(x.title).replace(/^(Prompted|Đã nhập câu lệnh|Đã đưa ra câu lệnh|Bạn đã hỏi)\s*/i, '').trim(), answer: (Array.isArray(x.safeHtmlItem) ? x.safeHtmlItem : []).map((h) => htmlToText(h && h.html)).join('\n\n').trim() }))
    .filter((x) => x.prompt || x.answer).sort((a, b) => a.at - b.at);
  // Takeout không ghi mã cuộc trò chuyện: gom các lượt cách nhau dưới 30 phút thành một cuộc
  const conversations = []; let cur = null;
  for (const it of items) {
    if (!cur || it.at - cur.last > 30 * 60e3) { cur = { id: 'gemini:' + (it.at || conversations.length), title: it.prompt.slice(0, 60) || 'Gemini', createdAt: it.at, projectKey: '', messages: [], last: it.at }; conversations.push(cur); }
    if (it.prompt) cur.messages.push({ role: 'user', text: it.prompt });
    if (it.answer) cur.messages.push({ role: 'assistant', text: it.answer });
    cur.last = it.at;
  }
  conversations.forEach((c) => delete c.last);
  return { source: 'gemini', projects: [], conversations };
}

// ---------- nhận diện ----------
const base = (n) => n.split('/').pop().toLowerCase();
function fromJson(name, data) {
  const b = base(name);
  if (Array.isArray(data) && data.length && data[0] && 'chat_messages' in data[0]) return parseClaude({ conversations: data });
  if (Array.isArray(data) && data.length && data[0] && 'prompt_template' in data[0]) return parseClaude({ projects: data });
  if (Array.isArray(data) && data.length && data[0] && 'mapping' in data[0]) return parseChatGPT(data);
  if (Array.isArray(data) && (/myactivity/.test(b) || (data[0] && 'safeHtmlItem' in data[0]) || (data[0] && /gemini/i.test(str(data[0].header))))) return parseGemini(data);
  return null;
}
/** Đọc một file người dùng chọn (ZIP hoặc JSON) → kết quả chuẩn. */
function parseExport(name, buf) {
  const n = String(name || '').toLowerCase();
  if (/\.zip$/.test(n) || (buf.length > 4 && buf.readUInt32LE(0) === 0x04034b50)) {
    const e = DX.zipEntries(buf); const byBase = new Map(); for (const k of e.keys()) if (!k.endsWith('/')) byBase.set(base(k), k);
    const read = (b) => { const k = byBase.get(b); if (!k) return undefined; try { return JSON.parse(DX.zipRead(buf, e.get(k), 400e6)); } catch (err) { throw new Error(`Không đọc được ${b} trong ZIP: ${err.message}`); } };
    const conv = byBase.has('conversations.json') ? read('conversations.json') : undefined;
    if (byBase.has('projects.json') || (Array.isArray(conv) && conv[0] && 'chat_messages' in conv[0])) return parseClaude({ conversations: conv, projects: read('projects.json'), memories: read('memories.json') });
    if (Array.isArray(conv)) return parseChatGPT(conv);
    const act = [...byBase.keys()].find((b) => b === 'myactivity.json' && /gemini|bard/i.test(byBase.get(b)));
    if (act) return parseGemini(read(act));
    throw new Error('Không nhận ra file xuất này. Hỗ trợ ZIP xuất dữ liệu của Claude, ChatGPT, hoặc Google Takeout (Ứng dụng Gemini, JSON).');
  }
  let data; try { data = JSON.parse(buf.toString('utf8')); } catch { throw new Error('File không phải ZIP hay JSON. Với tài liệu chữ hãy dùng mục Dán tay hoặc nạp vào Tệp của dự án.'); }
  const r = fromJson(n, data); if (!r) throw new Error('Không nhận ra cấu trúc JSON này (cần conversations.json, projects.json của Claude/ChatGPT hoặc MyActivity.json của Gemini).');
  return r;
}
/** Dán tay: { name, instructions, docs: [{ name, text }] } → một dự án. */
function fromPaste(o) {
  const name = str(o.name).trim() || 'Dự án nhập';
  const docs = (Array.isArray(o.docs) ? o.docs : []).filter((d) => d && str(d.text).trim()).map((d, i) => ({ name: str(d.name).trim() || `Tài liệu ${i + 1}.md`, text: d.text }));
  return { source: 'paste', projects: [{ key: 'paste:1', name, description: str(o.description), instructions: str(o.instructions), memory: memLines(o.memory), docs }], conversations: [] };
}

// ---------- chuyển sang Socin ----------
const WHO = { claude: 'Claude', chatgpt: 'ChatGPT', gemini: 'Gemini', paste: 'AI' };
const day = (t) => (t ? new Date(t).toLocaleDateString('vi-VN') : '');
function transcript(c, source) {
  const who = WHO[source] || 'AI';
  return `## ${c.title}\n_Nguồn: ${SOURCES[source] || source}${c.createdAt ? ' · ' + day(c.createdAt) : ''}_\n\n` + c.messages.map((m) => `**${m.role === 'user' ? 'Bạn' : who}:** ${m.text}`).join('\n\n');
}
/** Gom bản ghi các cuộc trò chuyện thành vài tệp markdown (mỗi tệp ≤ max byte) để tìm kiếm được trong dự án. */
function transcriptFiles(convs, source, max = 250000) {
  const out = []; let cur = '';
  for (const c of convs) {
    let t = transcript(c, source); if (Buffer.byteLength(t) > max) t = t.slice(0, Math.floor(max / 3)) + '\n\n…(cắt bớt)';
    if (cur && Buffer.byteLength(cur) + Buffer.byteLength(t) > max) { out.push(cur); cur = ''; }
    cur += (cur ? '\n\n---\n\n' : '') + t;
  }
  if (cur) out.push(cur);
  return out.map((text, i) => ({ name: `Trò chuyện ${SOURCES[source] || source}${out.length > 1 ? ' ' + (i + 1) : ''}.md`, text }));
}
/** Tin nhắn chuẩn → tin nhắn của luồng (vai xen kẽ, gộp tin liền nhau cùng vai, bắt đầu bằng người dùng). */
function toThreadMessages(msgs) {
  const out = [];
  for (const m of msgs) {
    const role = m.role === 'user' ? 'user' : 'assistant';
    if (!out.length && role !== 'user') out.push({ role: 'user', content: [{ type: 'text', text: '(Cuộc trò chuyện nhập từ AI khác)' }] });
    const last = out[out.length - 1];
    if (last && last.role === role) last.content[0].text += '\n\n' + m.text; else out.push({ role, content: [{ type: 'text', text: m.text }] });
  }
  return out;
}
/** Bản xem trước gọn (không gửi toàn bộ nội dung về trình duyệt). */
function preview(r) {
  const count = (k) => r.conversations.filter((c) => c.projectKey === k).length;
  return {
    source: r.source, sourceName: SOURCES[r.source] || r.source,
    projects: r.projects.map((p) => ({ key: p.key, name: p.name, description: p.description.slice(0, 300), instructions: p.instructions.slice(0, 600), instructionsChars: p.instructions.length, memory: p.memory.slice(0, 10), docs: p.docs.map((d) => ({ name: d.name, chars: d.text.length })), conversations: count(p.key) })),
    conversations: r.conversations.map((c) => ({ id: c.id, title: c.title.slice(0, 120), createdAt: c.createdAt, projectKey: c.projectKey, messages: c.messages.length, chars: c.messages.reduce((n, m) => n + m.text.length, 0) })).sort((a, b) => b.createdAt - a.createdAt),
    generalMemory: (r.generalMemory || []).slice(0, 10),
  };
}

module.exports = { SOURCES, scrub, parseExport, parseClaude, parseChatGPT, parseGemini, fromPaste, preview, transcript, transcriptFiles, toThreadMessages, htmlToText, memLines };
