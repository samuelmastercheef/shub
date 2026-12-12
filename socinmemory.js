// Trí nhớ về người dùng của Socin Studio (lõi thuần ở public/memcore.js): chung cho mọi cuộc trò chuyện, lưu ở máy.
// - GET  /api/memory                 trạng thái + danh sách
// - POST /api/memory/op              { action: add|update|remove|pin, id, text, cat }   (người dùng)
// - POST /api/memory/settings        { on, auto }
// - GET  /api/memory/context?q=&budget=small   đoạn ngữ cảnh gửi model
// - POST /api/memory/extract         { messages, chatId }  thư ký (model trên máy, theo Vai trò model) tự rút điều đáng nhớ
// - lệnh user_memory cho trợ lý khi người dùng nhờ "nhớ giúp / quên đi".
// Dữ liệu: <workspace>/socin-studio/memory.json (không gửi đi đâu, chỉ đoạn ngữ cảnh đi kèm câu hỏi).
const fs = require('fs');
const path = require('path');
const M = require('./public/memcore.js');

module.exports = function socinMemory({ WS, json, body, ai, roles }) {
  const DIR = path.join(WS, 'socin-studio'); fs.mkdirSync(DIR, { recursive: true });
  const F = path.join(DIR, 'memory.json');
  const rj = (d) => { try { return JSON.parse(fs.readFileSync(F, 'utf8')); } catch { return d; } };
  const state = () => M.cleanState(rj({}));
  const save = (s) => { fs.writeFileSync(F, JSON.stringify(M.cleanState(s))); return state(); };
  const bad = (m, code = 400) => { const e = new Error(m); e.code = code; throw e; };

  function op(o, by) {
    const s = state(); const r = M.apply(s.items, { ...o, by });
    if (r.changed) save({ ...s, items: r.items });
    return { ...r, items: undefined, item: r.id ? (r.changed ? r.items : s.items).find((m) => m.id === r.id) || null : null };
  }

  /** Thư ký rút điều đáng nhớ. Không có model nào cho vai thư ký thì bỏ qua (không lỗi). */
  async function extract(messages, chatId) {
    const s = state(); if (!s.on || !s.auto) return { ok: true, skipped: 'off', applied: [] };
    if (!Array.isArray(messages) || !messages.length) return { ok: true, applied: [] };
    if (!roles || typeof roles.ask !== 'function') return { ok: false, error: 'Chưa có thư ký', applied: [] };
    const r = await roles.ask({ role: 'clerk', messages: [{ role: 'user', content: [{ type: 'text', text: M.extractPrompt(messages, s.items) }] }] });
    if (!r.ok) return { ok: false, error: r.error, applied: [] };
    const ops = M.parseOps((r.content || []).filter((b) => b.type === 'text').map((b) => b.text).join('\n'));
    const applied = [];
    for (const o of ops) { const x = op({ ...o, chatId }, 'auto'); if (x.changed) applied.push({ action: o.action, note: x.note, id: x.id, text: x.item ? x.item.text : o.text || '', cat: x.item ? x.item.cat : o.cat || '' }); }
    return { ok: true, applied, engine: r.engine };
  }

  if (ai && typeof ai.register === 'function') ai.register([
    { name: 'user_memory', title: 'Trí nhớ về người dùng', access: 'edit', annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false }, plugin: 'studio',
      description: 'Ghi, sửa hoặc xoá một điều lâu dài về NGƯỜI DÙNG dùng cho mọi cuộc trò chuyện (khác project_memory là theo dự án). Dùng khi người dùng nhờ "nhớ giúp", "từ nay...", "quên ... đi", hoặc nói rõ sở thích / vai trò / cách làm. Mỗi điều một câu ngắn ngôi thứ ba. Không ghi mật khẩu, khoá, OTP, số thẻ. action list để xem danh sách kèm id.',
      inputSchema: { type: 'object', properties: { action: { type: 'string', enum: ['add', 'update', 'remove', 'list'] }, text: { type: 'string' }, cat: { type: 'string', enum: Object.keys(M.CATS), description: 'profile: về người dùng · preference: sở thích, cách làm · context: đang làm · fact: điều cần nhớ' }, id: { type: 'string', description: 'id (update/remove)' } }, required: ['action'] },
      async run(a, ctx) {
        const s = state();
        if (!s.on) return { text: 'Người dùng đang tắt trí nhớ chung (Ngữ cảnh → Trí nhớ về bạn).', isError: true };
        if (a.action === 'list') return { text: s.items.length ? s.items.map((m) => `${m.id} [${M.CATS[m.cat]}] ${m.text}`).join('\n') : 'Trí nhớ chung đang trống.' };
        const r = op({ action: a.action, id: a.id, text: a.text, cat: a.cat, chatId: ctx && ctx.chatId }, 'ai');
        return { text: `${r.note}${r.id ? ` (id ${r.id})` : ''}.`, isError: !r.changed && r.note !== 'Đã có trong trí nhớ', meta: r.changed ? { userMemory: { action: a.action, text: r.item ? r.item.text : '' } } : undefined };
      } },
  ]);

  const handler = async (req, res, u) => {
    if (!u.pathname.startsWith('/api/memory')) return false;
    const r = u.pathname.slice('/api/memory'.length); const post = req.method === 'POST';
    try {
      if (r === '' && !post) return json(res, 200, { ...state(), cats: M.CATS }), true;
      if (r === '/op' && post) { const b = await body(req); if (!['add', 'update', 'remove', 'pin'].includes(b.action)) bad('action phải là add, update, remove hoặc pin'); const x = op(b, 'user'); if (!x.changed && b.action !== 'add') bad(x.note); return json(res, 200, { ok: x.changed, note: x.note, id: x.id, ...state() }), true; }
      if (r === '/settings' && post) { const b = await body(req); const s = state(); return json(res, 200, { ok: true, ...save({ ...s, ...(typeof b.on === 'boolean' ? { on: b.on } : {}), ...(typeof b.auto === 'boolean' ? { auto: b.auto } : {}) }) }), true; }
      if (r === '/clear' && post) { const s = state(); return json(res, 200, { ok: true, ...save({ ...s, items: [] }) }), true; }
      if (r === '/context' && !post) return json(res, 200, { text: M.contextText(state(), u.searchParams.get('q') || '', u.searchParams.get('budget') === 'small') }), true;
      if (r === '/extract' && post) {
        const b = await body(req);
        const msgs = (Array.isArray(b.messages) ? b.messages : []).slice(-M.LIMITS.extractMessages).filter((m) => m && (m.role === 'user' || m.role === 'assistant') && Array.isArray(m.content));
        return json(res, 200, await extract(msgs, String(b.chatId || '').slice(0, 40))), true;
      }
      return json(res, 404, { error: 'not found' }), true;
    } catch (e) { return json(res, e.code && e.code < 600 ? e.code : 500, { error: e.message }), true; }
  };
  handler.state = state; handler.contextText = (q, small) => M.contextText(state(), q, small); handler.extract = extract;
  return handler;
};
