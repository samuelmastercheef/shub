// Lõi hội thoại của Socin Studio (hàm thuần, dùng chung trình duyệt và Node để test):
// - Phiên bản câu hỏi (kiểu Claude): sửa câu đã gửi hoặc "Hỏi lại" thì giữ câu trả lời cũ thành phiên bản, chuyển qua lại bằng ‹ 1/2 ›.
// - Rẽ nhánh: tách phần hội thoại tới một câu trả lời thành cuộc trò chuyện mới.
// - Nén hội thoại dài: phần cũ thay bằng bản tóm tắt khi gửi cho model; trên màn hình vẫn giữ nguyên.
// Học ý tưởng từ LibreChat (rẽ nhánh, nén theo yêu cầu) và LobeChat (thao tác trên từng tin); mã tự viết.
(function (root, factory) {
  const m = factory();
  if (typeof module === 'object' && module.exports) module.exports = m; else root.ConvCore = m;
})(typeof self !== 'undefined' ? self : this, function () {
  const LIMITS = { forks: 30, versions: 8, versionMessages: 200, summaryChars: 6000 };
  const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);

  /** Tin của người dùng có chữ/ảnh (không phải lượt chỉ chứa kết quả lệnh). */
  const isAsk = (m) => !!m && m.role === 'user' && Array.isArray(m.content) && m.content.some((b) => b.type !== 'tool_result');

  // ---------- phiên bản ----------
  /** Thay phần hội thoại từ câu hỏi ở vị trí at bằng newTail, giữ phần cũ thành một phiên bản.
   *  Phiên bản cũ mang theo các nhánh sâu hơn của nó; nhánh trước at giữ nguyên. Bản tóm tắt (nén) còn dùng được nếu chỉ phủ phần trước at. */
  function fork(chat, at, newTail = []) {
    const msgs = chat.messages || [];
    if (!isAsk(msgs[at])) return chat;
    const forks = chat.forks || [];
    const tail = msgs.slice(at); const deeper = forks.filter((f) => f.at > at);
    const keep = forks.filter((f) => f.at < at); const ex = forks.find((f) => f.at === at);
    let versions, cur;
    if (ex) { versions = ex.versions.slice(); versions[ex.cur] = { m: tail, f: deeper }; versions.push(null); cur = versions.length - 1; }
    else { versions = [{ m: tail, f: deeper }, null]; cur = 1; }
    while (versions.length > LIMITS.versions) { const drop = versions.findIndex((v) => v !== null); versions.splice(drop, 1); if (drop < cur) cur--; }
    return { ...chat, messages: [...msgs.slice(0, at), ...newTail], forks: [...keep, { at, cur, versions }].slice(-LIMITS.forks), compact: keepCompact(chat.compact, at) };
  }
  /** Chuyển sang phiên bản k của câu hỏi ở vị trí at. */
  function switchVersion(chat, at, k) {
    const forks = chat.forks || []; const ex = forks.find((f) => f.at === at);
    if (!ex || k === ex.cur || !ex.versions[k]) return chat;
    const msgs = chat.messages || [];
    const versions = ex.versions.slice();
    versions[ex.cur] = { m: msgs.slice(at), f: forks.filter((f) => f.at > at) };
    const v = versions[k]; versions[k] = null;
    return { ...chat, messages: [...msgs.slice(0, at), ...v.m], forks: [...forks.filter((f) => f.at < at), { at, cur: k, versions }, ...(v.f || [])], compact: keepCompact(chat.compact, at) };
  }
  /** { cur, total } nếu câu hỏi ở vị trí at có nhiều phiên bản. */
  function versionInfo(chat, at) {
    const ex = (chat.forks || []).find((f) => f.at === at);
    return ex && ex.versions.length > 1 ? { cur: ex.cur, total: ex.versions.length } : null;
  }
  const keepCompact = (c, at) => (c && c.cut <= at ? c : null);

  // ---------- rẽ nhánh ----------
  /** Cuộc trò chuyện mới gồm phần hội thoại tới hết tin ở vị trí upto (không mang phiên bản cũ). */
  function branchOut(chat, upto, id) {
    const msgs = (chat.messages || []).slice(0, upto + 1);
    const t = String(chat.title || 'Cuộc trò chuyện').replace(/^↳\s*/, '');
    return { id, title: ('↳ ' + t).slice(0, 120), updatedAt: Date.now(), projectId: chat.projectId || null, messages: msgs, branchOf: { id: chat.id, at: upto }, ...(keepCompact(chat.compact, upto + 1) ? { compact: chat.compact } : {}) };
  }

  // ---------- nén hội thoại dài ----------
  /** Lịch sử gửi cho model: phần trước cut thay bằng bản tóm tắt (tin đầu của người dùng để model nào cũng nhận). */
  function forModel(messages, compact) {
    if (!compact || !compact.summary || !(compact.cut > 0) || compact.cut >= messages.length || !isAsk(messages[compact.cut])) return messages;
    return [
      { role: 'user', content: [{ type: 'text', text: `[Tóm tắt phần trước của cuộc trò chuyện]\n${String(compact.summary).slice(0, LIMITS.summaryChars)}` }] },
      { role: 'assistant', content: [{ type: 'text', text: 'Đã nắm phần trước, mình làm tiếp.' }] },
      ...messages.slice(compact.cut),
    ];
  }

  // ---------- lưu trữ ----------
  /** Ảnh trong phiên bản cũ thay bằng chữ cho nhẹ file lưu. */
  const lite = (m) => ({ role: m.role === 'assistant' ? 'assistant' : 'user', content: (Array.isArray(m.content) ? m.content : []).map((b) => (b.type === 'image' ? { type: 'text', text: '[ảnh]' } : b.type === 'tool_result' ? { ...b, content: (b.content || []).map((x) => (x.type === 'image' ? { type: 'text', text: '[ảnh]' } : x)) } : b)) });
  function cleanForks(raw, len, depth = 0) {
    if (!Array.isArray(raw) || depth > 6) return [];
    const seen = new Set();
    return raw.filter((f) => isObj(f) && Number.isInteger(f.at) && f.at >= 0 && (len === undefined || f.at < len) && Array.isArray(f.versions) && Number.isInteger(f.cur) && f.versions[f.cur] === null && !seen.has(f.at) && seen.add(f.at))
      .slice(-LIMITS.forks)
      .map((f) => ({ at: f.at, cur: f.cur, versions: f.versions.slice(0, LIMITS.versions).map((v) => (v === null ? null : isObj(v) && Array.isArray(v.m) ? { m: v.m.slice(0, LIMITS.versionMessages).map(lite), f: cleanForks(v.f, undefined, depth + 1) } : { m: [], f: [] })) }))
      .filter((f) => f.cur < f.versions.length);
  }
  function cleanCompact(c, len) {
    return isObj(c) && Number.isInteger(c.cut) && c.cut > 0 && c.cut < len && typeof c.summary === 'string' && c.summary.trim()
      ? { cut: c.cut, summary: c.summary.slice(0, LIMITS.summaryChars), by: String(c.by || '').slice(0, 20), at: Number(c.at) || 0, saved: Number(c.saved) || 0 } : null;
  }

  return { LIMITS, isAsk, fork, switchVersion, versionInfo, branchOut, forModel, cleanForks, cleanCompact };
});
