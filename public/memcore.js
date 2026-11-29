// Trí nhớ về người dùng (chung cho mọi cuộc trò chuyện) của Socin Studio, hàm thuần dùng chung trình duyệt và Node để test.
// Có cấu trúc theo nhóm (Về bạn, Sở thích & cách làm, Đang làm, Điều cần nhớ); thư ký (model trên máy) tự rút điều đáng nhớ sau vài câu,
// trợ lý ghi khi người dùng nhờ "nhớ giúp", người dùng xem / sửa / ghim / xoá. Không bao giờ lưu mật khẩu, khoá, mã OTP, số thẻ.
// Khác "Trí nhớ dự án" (ProjCore): cái đó theo từng dự án; cái này theo người dùng.
// Học ý tưởng từ LobeChat (trí nhớ có cấu trúc) và Claude (trí nhớ chung); mã tự viết.
(function (root, factory) {
  const m = factory();
  if (typeof module === 'object' && module.exports) module.exports = m; else root.MemCore = m;
})(typeof self !== 'undefined' ? self : this, function () {
  const CATS = { profile: 'Về bạn', preference: 'Sở thích & cách làm', context: 'Đang làm', fact: 'Điều cần nhớ' };
  const BY = { user: 'Bạn thêm', ai: 'Trợ lý ghi', auto: 'Tự rút' };
  const LIMITS = { items: 200, text: 300, contextChars: 1500, smallChars: 600, extractMessages: 16, extractChars: 9000, ops: 8, every: 3 };
  const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
  const rid = () => 'u' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  const norm = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/gi, 'd').toLowerCase();
  const words = (s) => new Set(norm(s).split(/[^a-z0-9]+/).filter((w) => w.length > 1));
  const clip = (s) => String(s || '').trim().replace(/\s+/g, ' ').slice(0, LIMITS.text);

  /** Nội dung nhạy cảm không được nhớ: mật khẩu, khoá, OTP, số thẻ / tài khoản dài. */
  const SECRET = /(mật khẩu|mat khau|password|passwd|passcode|\botp\b|mã xác (minh|thực)|api[ _-]?key|\b(token|secret)\s*[:=]|private key|seed phrase|cvv|số thẻ|\bsk-[A-Za-z0-9_-]{8,}|\bspcr_|\bghp_|\bAKIA[0-9A-Z]{12}|\b\d[\d -]{11,}\d\b)/i;
  const isSecret = (t) => SECRET.test(String(t || ''));

  /** Hai điều gần như trùng (theo từ, không dấu). */
  function similar(a, b) {
    const A = words(a), B = words(b); if (!A.size || !B.size) return norm(a).trim() === norm(b).trim();
    let n = 0; for (const w of A) if (B.has(w)) n++;
    return n / Math.min(A.size, B.size) >= 0.8 || n / new Set([...A, ...B]).size >= 0.7;
  }

  function cleanItem(m) {
    if (!isObj(m) || typeof m.text !== 'string' || !m.text.trim() || isSecret(m.text)) return null;
    return { id: String(m.id || rid()).slice(0, 40), cat: CATS[m.cat] ? m.cat : 'fact', text: clip(m.text), at: Number(m.at) || Date.now(), by: BY[m.by] ? m.by : 'user', ...(m.pinned ? { pinned: true } : {}), ...(m.chatId ? { chatId: String(m.chatId).slice(0, 40) } : {}) };
  }
  function cleanState(raw) {
    const r = isObj(raw) ? raw : {};
    const seen = new Set();
    const items = (Array.isArray(r.items) ? r.items : []).map(cleanItem).filter((m) => m && !seen.has(m.id) && seen.add(m.id)).slice(0, LIMITS.items);
    return { on: r.on !== false, auto: r.auto !== false, items };
  }

  /** Thao tác: add / update / remove / pin. Trả { items, changed, note, id }. */
  function apply(items0, op) {
    const items = (Array.isArray(items0) ? items0 : []).map(cleanItem).filter(Boolean);
    const text = clip(op && op.text); const by = BY[op && op.by] ? op.by : 'user';
    if (!op || !op.action) return { items, changed: false, note: 'Thiếu thao tác' };
    if ((op.action === 'add' || op.action === 'update') && text && isSecret(text)) return { items, changed: false, note: 'Không lưu mật khẩu, khoá, mã OTP hay số thẻ vào trí nhớ' };
    if (op.action === 'add') {
      if (!text) return { items, changed: false, note: 'Thiếu nội dung cần nhớ' };
      const dup = items.find((m) => similar(m.text, text));
      if (dup) {
        // điều mới đầy đủ hơn thì thay chữ, giữ vị trí và ghim; người dùng đã sửa tay thì tự rút không ghi đè
        if (text.length > dup.text.length && !(dup.by === 'user' && by === 'auto')) { const i = items.indexOf(dup); items[i] = { ...dup, text, at: Date.now(), cat: CATS[op.cat] ? op.cat : dup.cat }; return { items, changed: true, note: 'Đã cập nhật điều đã nhớ', id: dup.id }; }
        return { items, changed: false, note: 'Đã có trong trí nhớ', id: dup.id };
      }
      const it = cleanItem({ text, cat: op.cat, by, chatId: op.chatId });
      let kept = items;
      if (items.length >= LIMITS.items) { const drop = [...items].filter((m) => !m.pinned).sort((a, b) => a.at - b.at)[0]; kept = items.filter((m) => m !== drop); }
      return { items: [it, ...kept], changed: true, note: 'Đã ghi nhớ', id: it.id };
    }
    const i = items.findIndex((m) => m.id === op.id);
    if (i < 0) return { items, changed: false, note: 'Không thấy điều này trong trí nhớ' };
    if (op.action === 'remove') { const id = items[i].id; items.splice(i, 1); return { items, changed: true, note: 'Đã quên', id }; }
    if (op.action === 'update') {
      if (!text && !CATS[op.cat]) return { items, changed: false, note: 'Thiếu nội dung mới' };
      if (by === 'auto' && items[i].by === 'user') return { items, changed: false, note: 'Người dùng đã sửa tay, giữ nguyên', id: items[i].id };
      items[i] = { ...items[i], ...(text ? { text } : {}), ...(CATS[op.cat] ? { cat: op.cat } : {}), at: Date.now(), ...(by === 'user' ? { by: 'user' } : {}) };
      return { items, changed: true, note: 'Đã sửa', id: items[i].id };
    }
    if (op.action === 'pin') { items[i] = { ...items[i], pinned: !items[i].pinned }; if (!items[i].pinned) delete items[i].pinned; return { items, changed: true, note: items[i].pinned ? 'Đã ghim' : 'Đã bỏ ghim', id: items[i].id }; }
    return { items, changed: false, note: 'Thao tác không hợp lệ' };
  }

  /** Đoạn ngữ cảnh gửi model mỗi lượt: điều đã ghim trước, rồi điều khớp câu hỏi, rồi điều mới; giới hạn số chữ. */
  function contextText(state, query, small) {
    const s = cleanState(state); if (!s.on || !s.items.length) return '';
    const q = words(query); const max = small ? LIMITS.smallChars : LIMITS.contextChars;
    const score = (m) => { let n = 0; for (const w of words(m.text)) if (q.has(w)) n++; return (m.pinned ? 1000 : 0) + (m.cat === 'profile' || m.cat === 'preference' ? 5 : 0) + n * 10 + m.at / 1e13; };
    const lines = []; let len = 0;
    for (const m of [...s.items].sort((a, b) => score(b) - score(a))) { const l = `- [${CATS[m.cat]}] ${m.text}`; if (len + l.length > max) break; lines.push(l); len += l.length + 1; }
    return lines.length ? `Về người dùng (trí nhớ chung, dùng để trả lời hợp ý; đừng nhắc lại nguyên văn; người dùng nhờ nhớ/quên thì dùng lệnh user_memory):\n${lines.join('\n')}${lines.length < s.items.length ? `\n(… còn ${s.items.length - lines.length} điều)` : ''}` : '';
  }

  const textOfMsg = (m) => (Array.isArray(m.content) ? m.content : []).filter((b) => b.type === 'text').map((b) => b.text).join('\n').trim();
  /** Lời nhờ thư ký rút điều đáng nhớ từ đoạn hội thoại gần đây. */
  function extractPrompt(messages, items) {
    const recent = (Array.isArray(messages) ? messages : []).slice(-LIMITS.extractMessages).map((m) => { const t = textOfMsg(m); return t ? `${m.role === 'assistant' ? 'Trợ lý' : 'Người dùng'}: ${t.slice(0, 1200)}` : ''; }).filter(Boolean).join('\n').slice(-LIMITS.extractChars);
    const have = (Array.isArray(items) ? items : []).slice(0, 60).map((m) => `${m.id} [${m.cat}] ${m.text}`).join('\n') || '(trống)';
    return `Bạn là thư ký ghi nhớ của Socin Studio. Đọc đoạn hội thoại và rút ra những điều LÂU DÀI về NGƯỜI DÙNG đáng nhớ cho các cuộc trò chuyện sau.
Nhóm: profile (tên gọi, vai trò, công ty, lĩnh vực), preference (cách xưng hô, giọng văn, định dạng, công cụ ưa dùng), context (dự án, mục tiêu đang theo đuổi), fact (thông tin kinh doanh, quy tắc riêng cần nhớ).
Quy tắc:
- Chỉ điều người dùng nói rõ hoặc thể hiện rõ; không đoán. Không ghi việc vặt chỉ dùng một lần, không ghi nội dung câu trả lời của trợ lý.
- TUYỆT ĐỐI không ghi mật khẩu, khoá API, mã OTP, số thẻ, số tài khoản, thông tin riêng của người khác.
- Mỗi điều một câu ngắn tiếng Việt, ngôi thứ ba ("Người dùng ..."). Tối đa ${LIMITS.ops} thao tác.
- Điều đã có thì bỏ qua; đã có nhưng nay khác thì update theo id; người dùng nói điều cũ sai / không còn đúng thì remove theo id.
Chỉ trả về JSON đúng dạng: {"ops":[{"action":"add","cat":"preference","text":"..."},{"action":"update","id":"...","text":"..."},{"action":"remove","id":"..."}]}. Không có gì thì {"ops":[]}.

Điều đã nhớ:
${have}

Hội thoại:
${recent}`;
  }
  /** Đọc JSON thao tác từ trả lời của thư ký (chịu được ```json, chữ thừa, <think>). */
  function parseOps(text) {
    const t = String(text || '').replace(/<think>[\s\S]*?<\/think>/g, '');
    const a = t.indexOf('{'); const b = t.lastIndexOf('}'); if (a < 0 || b <= a) return [];
    let o; try { o = JSON.parse(t.slice(a, b + 1)); } catch { return []; }
    const ops = Array.isArray(o) ? o : Array.isArray(o.ops) ? o.ops : [];
    return ops.filter((x) => isObj(x) && ['add', 'update', 'remove'].includes(x.action) && (x.action === 'add' ? typeof x.text === 'string' && x.text.trim() : typeof x.id === 'string'))
      .slice(0, LIMITS.ops).map((x) => ({ action: x.action, ...(x.id ? { id: String(x.id).slice(0, 40) } : {}), ...(x.text ? { text: clip(x.text) } : {}), ...(CATS[x.cat] ? { cat: x.cat } : {}) }));
  }
  /** Đến lúc rút trí nhớ chưa: đủ số câu hỏi mới kể từ lần rút trước. */
  function dueExtract(messages, lastAt) {
    const msgs = Array.isArray(messages) ? messages : []; const from = Math.max(0, Number(lastAt) || 0);
    let asks = 0; for (let i = from; i < msgs.length; i++) if (msgs[i].role === 'user' && textOfMsg(msgs[i])) asks++;
    return asks >= LIMITS.every;
  }

  return { CATS, BY, LIMITS, isSecret, similar, cleanItem, cleanState, apply, contextText, extractPrompt, parseOps, dueExtract };
});
