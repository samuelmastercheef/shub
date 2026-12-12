// Trình duyệt: nối tiện ích Socin trên Chrome/Edge (extension/socin-browser) với Socin Studio.
// - Ghép cặp bằng mã 6 ký tự tạo ở trang Trình duyệt của Studio; tiện ích nhận khoá sbx_… (Studio chỉ lưu bản băm, mode 600).
// - Tiện ích hỏi model qua Studio (/api/browser/ask → AI Socin hoặc Ollama trên máy, cùng nút Model của Studio).
// - Tiện ích giữ một yêu cầu chờ việc (/api/browser/poll). Trợ lý chat, Agent, Flow và AI khác qua cổng MCP gọi các lệnh browser_*
//   → Studio xếp việc → tiện ích chạy trên trình duyệt (vẫn theo luật an toàn của tiện ích) → trả kết quả (/api/browser/result).
// - "Gửi vào Socin Studio": bảng dữ liệu lấy từ trang thành artifact CSV trong Studio.
// - Mail xác minh (socinmail.js): khi người dùng nhờ đăng ký tài khoản, tiện ích hỏi /api/browser/mail để lấy mã hoặc link xác nhận
//   trong hộp thư của chính người dùng (IMAP, mật khẩu ứng dụng lưu mode 600). Chỉ mail mới của đúng tên miền trang đang đăng ký.
// Các đường /api/browser/{pair,ask,poll,result,save,unpair-self,mail} nhận Origin chrome-extension:// (server.js) nhưng bắt buộc khoá.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');
const socinMail = require('./socinmail');

const EXT_DIR = path.join(__dirname, 'extension', 'socin-browser');
const CODE_TTL = 10 * 60 * 1000;
const POLL_MS = 25000;
const ONLINE_MS = 45000;
const ALPHA = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const EXT_PATHS = new Set(['pair', 'ask', 'poll', 'result', 'save', 'unpair-self', 'mail']);

const sha = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
const csvCell = (v) => { const s = v === null || v === undefined ? '' : String(v); return /[",\n\r;]/.test(s) || /^[=+\-@]/.test(s) ? '"' + (/^[=+\-@]/.test(s) ? "'" : '') + s.replace(/"/g, '""') + '"' : s; };
const toCsv = (cols, rows) => [cols.map(csvCell).join(','), ...rows.map((r) => r.map(csvCell).join(','))].join('\r\n');

const BROWSER_CONTEXT = 'Đang được tiện ích Socin trên trình duyệt của người dùng gọi. Làm theo hướng dẫn trong ngữ cảnh của tiện ích; chỉ dùng các lệnh trình duyệt được đưa.';

module.exports = function socinBrowser({ WS, json, body, ai, now = () => Date.now(), pollMs = POLL_MS, mail = socinMail }) {
  const DIR = path.join(WS, 'socin-studio');
  const F = path.join(DIR, 'browser.json');
  const MAILF = path.join(DIR, 'mail.json');
  const mailConf = () => { try { const c = JSON.parse(fs.readFileSync(MAILF, 'utf8')); return c && c.user && c.pass ? c : null; } catch { return null; } };
  const saveMail = (c) => { fs.mkdirSync(DIR, { recursive: true }); fs.writeFileSync(MAILF, JSON.stringify(c), { mode: 0o600 }); try { fs.chmodSync(MAILF, 0o600); } catch {} };
  const mailPub = () => { const c = mailConf(); return c ? { configured: true, user: c.user, host: c.host, port: c.port, at: c.at } : { configured: false }; };
  const mailBusy = new Set();
  const rj = (d) => { try { return JSON.parse(fs.readFileSync(F, 'utf8')); } catch { return d; } };
  const wj = (v) => { fs.mkdirSync(DIR, { recursive: true }); fs.writeFileSync(F, JSON.stringify(v), { mode: 0o600 }); try { fs.chmodSync(F, 0o600); } catch {} };
  const state = () => { const s = rj({}); return { browsers: Array.isArray(s.browsers) ? s.browsers : [] }; };
  const bad = (m, code = 400) => { const e = new Error(m); e.code = code; throw e; };

  let code = null; // { value, until, tries }
  const waiting = new Map(); // browserId → { res, timer }
  const queue = []; // { id, tool, input, title, browser?, at }
  const pendingJobs = new Map(); // job id → { resolve, timer, job }
  const seen = new Map(); // browserId → lastSeen
  const log = [];
  const note = (e) => { log.unshift({ at: now(), ...e }); log.length = Math.min(log.length, 40); };

  // ---------- khoá ----------
  function auth(req) {
    const h = String(req.headers.authorization || ''); const tok = h.startsWith('Bearer ') ? h.slice(7).trim() : '';
    if (!/^sbx_[A-Za-z0-9_-]{30,}$/.test(tok)) return null;
    const hash = sha(tok);
    const b = state().browsers.find((x) => x.hash.length === hash.length && crypto.timingSafeEqual(Buffer.from(x.hash), Buffer.from(hash)));
    if (b) seen.set(b.id, now());
    return b || null;
  }
  function newCode() { let v = ''; const bytes = crypto.randomBytes(6); for (const x of bytes) v += ALPHA[x % ALPHA.length]; code = { value: v, until: now() + CODE_TTL, tries: 0 }; return { code: v, until: code.until }; }
  function pair(b) {
    const c = String(b.code || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (!code || now() > code.until) bad('Mã ghép đã hết hạn hoặc chưa tạo. Tạo mã mới ở Socin Studio → Trình duyệt.', 401);
    if (++code.tries > 5) { code = null; bad('Nhập sai quá 5 lần, mã đã huỷ. Tạo mã mới.', 429); }
    const a = Buffer.from(c), w = Buffer.from(code.value);
    if (a.length !== w.length || !crypto.timingSafeEqual(a, w)) bad('Mã ghép không đúng.', 401);
    code = null;
    const token = 'sbx_' + crypto.randomBytes(30).toString('base64url');
    const s = state();
    const item = { id: crypto.randomBytes(6).toString('hex'), name: String(b.name || 'Trình duyệt').replace(/[^\p{L}\p{N} ._-]/gu, '').slice(0, 40) || 'Trình duyệt', hash: sha(token), at: now() };
    s.browsers = [item, ...s.browsers].slice(0, 10);
    wj(s);
    note({ kind: 'pair', text: `Đã ghép ${item.name}` });
    return { token, id: item.id, name: item.name };
  }
  function unpair(id) {
    const s = state(); const b = s.browsers.find((x) => x.id === id); if (!b) bad('Không thấy trình duyệt này', 404);
    s.browsers = s.browsers.filter((x) => x.id !== id); wj(s);
    const w = waiting.get(id); if (w) { clearTimeout(w.timer); waiting.delete(id); try { json(w.res, 401, { error: 'unpaired' }); } catch {} }
    seen.delete(id);
    note({ kind: 'unpair', text: `Đã gỡ ${b.name}` });
  }
  const online = () => state().browsers.filter((b) => waiting.has(b.id) || now() - (seen.get(b.id) || 0) < ONLINE_MS);

  // ---------- hàng việc ----------
  function flush() {
    if (!queue.length) return;
    for (const [bid, w] of waiting) {
      const i = queue.findIndex((j) => !j.browser || j.browser === bid);
      if (i < 0) continue;
      const job = queue.splice(i, 1)[0];
      clearTimeout(w.timer); waiting.delete(bid);
      json(w.res, 200, { jobs: [{ id: job.id, tool: job.tool, input: job.input, title: job.title }] });
      if (!queue.length) return;
    }
  }
  /** Gửi một việc cho tiện ích và chờ kết quả. tool: lệnh của tiện ích (read_page, click...) hoặc 'task' (cả việc nhiều bước). */
  function dispatch(tool, input, { title = '', timeoutMs = 90000 } = {}) {
    if (!state().browsers.length) return Promise.resolve({ text: 'Chưa có trình duyệt nào ghép với Socin Studio. Mở Socin Studio → Trình duyệt để cài tiện ích Socin và ghép.', isError: true });
    if (!online().length) return Promise.resolve({ text: 'Tiện ích Socin trên trình duyệt chưa kết nối (trình duyệt đang tắt, hoặc đã tắt "Cho Studio dùng trình duyệt này"). Mở Chrome/Edge rồi thử lại.', isError: true });
    const job = { id: 'bj_' + crypto.randomBytes(6).toString('hex'), tool, input: input || {}, title, at: now() };
    note({ kind: 'job', text: title || tool });
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        pendingJobs.delete(job.id); const qi = queue.indexOf(job); if (qi >= 0) queue.splice(qi, 1);
        note({ kind: 'timeout', text: title || tool });
        resolve({ text: `Trình duyệt chưa trả lời sau ${Math.round(timeoutMs / 1000)} giây (có thể đang chờ người dùng bấm Cho phép trong khung Socin).`, isError: true });
      }, timeoutMs);
      pendingJobs.set(job.id, { resolve, timer, job });
      queue.push(job); flush();
    });
  }
  function result(b, browser) {
    const p = pendingJobs.get(String(b.id || '')); if (!p) return false;
    clearTimeout(p.timer); pendingJobs.delete(p.job.id);
    const r = b.result && typeof b.result === 'object' ? b.result : {};
    const out = { text: String(r.text || '(xong)').slice(0, 30000), isError: !!r.isError };
    if (typeof r.image === 'string' && /^data:image\/(png|jpeg|webp);base64,/.test(r.image) && r.image.length < 3000000) out.image = r.image;
    if (Array.isArray(r.tables) && r.tables.length) out.meta = { tables: r.tables.slice(0, 5).map((t) => ({ name: String(t.name || '').slice(0, 80), columns: (t.columns || []).slice(0, 50), rows: (t.rows || []).slice(0, 2000) })) };
    note({ kind: out.isError ? 'error' : 'ok', text: (p.job.title || p.job.tool) + (out.isError ? ': ' + out.text.slice(0, 120) : ''), browser: browser.name });
    p.resolve(out);
    return true;
  }

  // ---------- lệnh cho trợ lý / Agent / Flow / cổng MCP ----------
  const S = (description, extra = {}) => ({ type: 'string', description, ...extra });
  const TAB = { tab_id: { type: 'number', description: 'id thẻ (browser_tabs), bỏ trống = thẻ đang mở' } };
  const wrap = (fn) => async (a) => { try { return await fn(a || {}); } catch (e) { return { text: String(e.message || e), isError: true }; } };
  const D = (tool, title, timeoutMs) => wrap((a) => dispatch(tool, a, { title, timeoutMs }));
  ai.register([
    { name: 'browser_status', title: 'Trình duyệt đã ghép', access: 'read', annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false }, plugin: 'browser', description: 'Trình duyệt Chrome/Edge nào đã cài tiện ích Socin, ghép với Studio và đang kết nối.', inputSchema: { type: 'object', properties: {} },
      run: wrap(async () => { const on = new Set(online().map((b) => b.id)); const l = state().browsers.map((b) => `${b.name}: ${on.has(b.id) ? 'đang kết nối' : 'chưa kết nối'}`); return l.length ? l.join('\n') : 'Chưa ghép trình duyệt nào (Socin Studio → Trình duyệt).'; }) },
    { name: 'browser_task', title: 'Giao việc cho trình duyệt', access: 'edit', annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true }, plugin: 'browser',
      description: 'Giao một việc nhiều bước cho tiện ích Socin trên trình duyệt của người dùng: mở trang, đọc, bấm, gõ, điền form, lấy dữ liệu (bảng, danh sách) ra CSV, đăng ký tài khoản của chính người dùng bằng hồ sơ tự điền (CAPTCHA để người dùng tự bấm). Tiện ích tự làm từng bước và trả kết quả (kèm CSV nếu lấy dữ liệu). Gửi form, đăng, mua, xoá sẽ hỏi người dùng trên trình duyệt; Facebook và trang cấm bot chỉ đọc và soạn sẵn.',
      inputSchema: { type: 'object', properties: { task: S('việc cần làm, viết rõ (trang nào, lấy gì, điền gì)'), url: S('địa chỉ mở trước, tuỳ chọn') }, required: ['task'] },
      run: D('task', 'Việc trên trình duyệt', 20 * 60 * 1000) },
    { name: 'browser_tabs', title: 'Thẻ đang mở', access: 'read', annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false }, plugin: 'browser', description: 'Danh sách thẻ đang mở trên trình duyệt đã ghép.', inputSchema: { type: 'object', properties: {} }, run: D('tabs_list', 'Xem các thẻ') },
    { name: 'browser_open', title: 'Mở trang trên trình duyệt', access: 'edit', annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true }, plugin: 'browser', description: 'Mở một địa chỉ ở thẻ mới trên trình duyệt của người dùng.', inputSchema: { type: 'object', properties: { url: S('https://…') }, required: ['url'] }, run: D('tab_open', 'Mở trang') },
    { name: 'browser_read', title: 'Đọc trang trên trình duyệt', access: 'read', annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true }, plugin: 'browser', description: 'Đọc trang đang mở trên trình duyệt: mode "page" (phần tử có mã r12 để bấm/gõ) hoặc "text" (chữ nội dung chính).', inputSchema: { type: 'object', properties: { mode: S('page hoặc text', { enum: ['page', 'text'] }), ...TAB } },
      run: wrap((a) => dispatch(a.mode === 'text' ? 'get_text' : 'read_page', a, { title: 'Đọc trang' })) },
    { name: 'browser_extract', title: 'Lấy dữ liệu từ trang', access: 'read', annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true }, plugin: 'browser', description: 'Trích bảng (kind=tables, index để lấy đủ một bảng) hoặc danh sách lặp lại (kind=list, selector CSS tuỳ chọn) từ trang đang mở.', inputSchema: { type: 'object', properties: { kind: S('tables hoặc list', { enum: ['tables', 'list'] }), index: { type: 'number' }, selector: S('CSS selector, tuỳ chọn'), ...TAB } },
      run: wrap((a) => dispatch(a.kind === 'list' ? 'extract_list' : 'extract_tables', a, { title: 'Lấy dữ liệu' })) },
    { name: 'browser_click', title: 'Bấm trên trình duyệt', access: 'edit', annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true }, plugin: 'browser', description: 'Bấm phần tử theo mã (từ browser_read). Thao tác rủi ro sẽ hỏi người dùng trên trình duyệt.', inputSchema: { type: 'object', properties: { ref: S('mã phần tử, ví dụ r12'), ...TAB }, required: ['ref'] }, run: D('click', 'Bấm', 4 * 60 * 1000) },
    { name: 'browser_type', title: 'Gõ trên trình duyệt', access: 'edit', annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true }, plugin: 'browser', description: 'Gõ chữ vào ô nhập theo mã; submit=true để gửi form (sẽ hỏi người dùng).', inputSchema: { type: 'object', properties: { ref: S('mã ô'), text: S('nội dung'), submit: { type: 'boolean' }, ...TAB }, required: ['ref', 'text'] }, run: D('type', 'Gõ chữ', 4 * 60 * 1000) },
    { name: 'browser_fill', title: 'Điền form trên trình duyệt', access: 'edit', annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true }, plugin: 'browser', description: 'Điền nhiều ô của form một lần (không gửi). Không điền mật khẩu, thẻ, OTP.', inputSchema: { type: 'object', properties: { fields: { type: 'array', items: { type: 'object', properties: { ref: S('mã ô'), value: S('giá trị') }, required: ['ref', 'value'] } }, ...TAB }, required: ['fields'] }, run: D('fill_form', 'Điền form', 4 * 60 * 1000) },
  ]);

  // ---------- HTTP ----------
  const MAXB = 12 * 1024 * 1024;
  const bigBody = (req) => new Promise((resolve, reject) => { let n = 0; const parts = []; req.on('data', (d) => { n += d.length; if (n > MAXB) { reject(Object.assign(new Error('Gói gửi quá lớn'), { code: 413 })); req.destroy(); } else parts.push(d); }); req.on('end', () => { try { resolve(JSON.parse(Buffer.concat(parts).toString('utf8') || '{}')); } catch { resolve({}); } }); });

  const handler = async (req, res, u) => {
    if (!u.pathname.startsWith('/api/browser/')) return false;
    const r = u.pathname.slice(13); const post = req.method === 'POST';
    const fromExt = /^(chrome|moz)-extension:\/\//.test(String(req.headers.origin || ''));
    try {
      // ----- gọi từ tiện ích (khoá sbx_) -----
      if (EXT_PATHS.has(r)) {
        if (!post) return json(res, 405, {}), true;
        if (r === 'pair') { const b = await body(req); return json(res, 200, pair(b)), true; }
        const br = auth(req); if (!br) return json(res, 401, { error: 'Khoá không hợp lệ. Ghép lại tiện ích với Socin Studio.' }), true;
        if (r === 'unpair-self') { unpair(br.id); return json(res, 200, { ok: true }), true; }
        if (r === 'poll') {
          await body(req);
          const old = waiting.get(br.id); if (old) { clearTimeout(old.timer); waiting.delete(br.id); try { json(old.res, 200, { jobs: [] }); } catch {} }
          const w = { res, timer: setTimeout(() => { if (waiting.get(br.id) === w) { waiting.delete(br.id); seen.set(br.id, now()); json(res, 200, { jobs: [] }); } }, pollMs) };
          waiting.set(br.id, w);
          req.on('close', () => { if (waiting.get(br.id) === w && !res.writableEnded) { clearTimeout(w.timer); waiting.delete(br.id); } });
          flush();
          return true;
        }
        if (r === 'result') { const b = await bigBody(req); return json(res, 200, { ok: result(b, br) }), true; }
        if (r === 'ask') {
          const b = await bigBody(req);
          const tools = (Array.isArray(b.tools) ? b.tools : []).slice(0, 40).map((t) => ({ name: String(t.name || '').slice(0, 64), description: String(t.description || '').slice(0, 1200), inputSchema: t.inputSchema && typeof t.inputSchema === 'object' ? t.inputSchema : { type: 'object', properties: {} } })).filter((t) => /^[a-z_][a-z0-9_]*$/.test(t.name));
          const x = await ai.ask({ messages: Array.isArray(b.messages) ? b.messages : [], tools, context: [String(b.context || '').slice(0, 5000), BROWSER_CONTEXT].join('\n'), pref: ['auto', 'socin', 'local'].includes(b.pref) ? b.pref : 'auto', profile: 'browser' });
          return json(res, 200, x.ok ? { ok: true, content: x.content, engine: x.engine } : { ok: false, error: x.error }), true;
        }
        if (r === 'mail') {
          const b = await body(req);
          const domain = String(b.domain || '').toLowerCase().trim();
          if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(domain) || domain.length > 120) bad('Tên miền không hợp lệ');
          const conf = mailConf();
          if (!conf) return json(res, 200, { ok: false, error: 'Socin Studio chưa bật Mail xác minh. Nhờ người dùng mở Studio → Trình duyệt → Mail xác minh để nhập Gmail + mật khẩu ứng dụng, hoặc tự mở mail (wait_for_user).' }), true;
          if (mailBusy.has(br.id)) bad('Đang tìm mail cho việc khác, thử lại sau giây lát.', 429);
          mailBusy.add(br.id);
          const ac = new AbortController(); req.on('close', () => { if (!res.writableEnded) ac.abort(); });
          try {
            const x = await mail.waitVerification(conf, { domain, waitSeconds: Math.min(180, Math.max(1, Number(b.waitSeconds) || 90)), signal: ac.signal });
            note({ kind: x.found ? 'mail' : 'timeout', text: x.found ? `Mail xác minh từ ${domain}${x.code ? ' (có mã)' : ''}${x.link ? ' (có link)' : ''}` : `Chưa thấy mail xác minh từ ${domain}`, browser: br.name });
            return json(res, 200, { ok: true, ...x }), true;
          } catch (e) {
            note({ kind: 'error', text: 'Mail: ' + String(e.message || e).slice(0, 120), browser: br.name });
            return json(res, 200, { ok: false, error: String(e.message || e) }), true;
          } finally { mailBusy.delete(br.id); }
        }
        if (r === 'save') {
          const b = await bigBody(req);
          const cols = (Array.isArray(b.columns) ? b.columns : []).slice(0, 50).map((c) => String(c).slice(0, 120));
          const rows = (Array.isArray(b.rows) ? b.rows : []).slice(0, 5000).map((x) => (Array.isArray(x) ? x : []).slice(0, cols.length).map((v) => String(v ?? '').slice(0, 2000)));
          if (!cols.length || !rows.length) bad('Bảng trống');
          const name = String(b.name || 'Dữ liệu từ trình duyệt').slice(0, 80);
          const x = await ai.callTool('artifact_create', { title: name, content: toCsv(cols, rows), kind: 'code', lang: 'csv', ...(b.project ? { project: String(b.project).slice(0, 60) } : {}) }, { confirmed: true, mode: 'edit', via: 'browser' });
          if (x.isError) bad(x.text);
          note({ kind: 'save', text: `${name} (${rows.length} dòng)`, browser: br.name });
          return json(res, 200, { ok: true, text: `Đã lưu "${name}" (${rows.length} dòng) thành artifact CSV trong Socin Studio.` }), true;
        }
      }
      // ----- trang Trình duyệt của Studio (chỉ trang local, không nhận từ tiện ích) -----
      if (fromExt) return json(res, 403, { error: 'forbidden' }), true;
      if (r === 'status' && !post) {
        const on = new Set(online().map((b) => b.id));
        return json(res, 200, { browsers: state().browsers.map((b) => ({ id: b.id, name: b.name, at: b.at, online: on.has(b.id), lastSeen: seen.get(b.id) || null })), code: code && now() < code.until ? { code: code.value, until: code.until } : null, log: log.slice(0, 30), queue: queue.length, extDir: EXT_DIR, mail: mailPub() }), true;
      }
      if (r === 'code' && post) return json(res, 200, newCode()), true;
      if (r === 'mail-config' && !post) return json(res, 200, mailPub()), true;
      if (r === 'mail-config' && post) {
        const b = await body(req);
        const conf = mail.cleanConf(b);
        const sess = await mail.openImap(conf).catch((e) => bad(e.message, 400)); sess.close();
        saveMail({ ...conf, at: now() });
        note({ kind: 'ok', text: `Đã bật Mail xác minh (${conf.user})` });
        return json(res, 200, { ok: true, ...mailPub() }), true;
      }
      if (r === 'mail-clear' && post) { try { fs.unlinkSync(MAILF); } catch {} note({ kind: 'ok', text: 'Đã tắt Mail xác minh' }); return json(res, 200, { ok: true, ...mailPub() }), true; }
      if (r === 'unpair' && post) { const b = await body(req); unpair(String(b.id || '')); return json(res, 200, { ok: true }), true; }
      if (r === 'open-folder' && post) {
        const cmd = process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'explorer' : 'xdg-open';
        try { spawn(cmd, [EXT_DIR], { detached: true, stdio: 'ignore' }).unref(); } catch {}
        return json(res, 200, { ok: true, path: EXT_DIR }), true;
      }
      return json(res, 404, { error: 'not found' }), true;
    } catch (e) { return json(res, [401, 404, 413, 429].includes(e.code) ? e.code : 400, { error: String(e.message || e) }), true; }
  };
  handler.extPath = (pathname) => pathname.startsWith('/api/browser/') && EXT_PATHS.has(pathname.slice(13));
  handler.dispatch = dispatch; handler.newCode = newCode; handler.online = online;
  return handler;
};
module.exports.EXT_DIR = EXT_DIR;
