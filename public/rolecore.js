// Lõi "nhiều model theo vai trò" của Socin Studio, dùng chung cho trình duyệt (window.RoleCore) và server Node.
// Ý tưởng: Claude (qua AI Socin) điều phối và làm việc khó; model trên máy (Ollama) làm thư ký: tóm tắt lịch sử cho gọn,
// ghi nhật ký dự án, soạn commit, trả lời việc nhỏ; các lõi khác (Gemini, jcode, Codex) làm thợ phụ để code nhanh và đỡ token.
// Mất mạng thì mọi vai chuyển sang model trên máy để dự án vẫn chạy được.
// File này chỉ có hàm thuần (không gọi mạng): chọn lõi cho từng vai, ước lượng token, nén lịch sử, đổi định dạng tin nhắn
// giữa kiểu Anthropic (Socin dùng) và kiểu OpenAI (Gemini, Ollama /v1), sổ token đã dùng và đã tiết kiệm.
(function (root, factory) {
  const m = factory();
  if (typeof module === 'object' && module.exports) module.exports = m; else root.RoleCore = m;
})(typeof self !== 'undefined' ? self : this, function () {
  // Lõi (engine) có thể gắn vào vai. cloud=true: cần mạng.
  const ENGINES = {
    socin: { label: 'AI Socin (Claude)', cloud: true, chat: true, note: 'Claude/GPT/Gemini do admin Socin cài, tính vào hạn mức doanh nghiệp' },
    claude: { label: 'Claude Code (gói của anh)', cloud: true, chat: true, cli: 'claude', note: 'Lệnh claude đã đăng nhập trên máy (gói Pro/Max hoặc khoá API của anh), không qua máy chủ Socin' },
    device: { label: 'Model trên máy (Ollama)', cloud: false, chat: true, note: 'Miễn phí, mã không rời máy, chạy cả khi mất mạng' },
    gemini: { label: 'Gemini (khoá riêng)', cloud: true, chat: true, note: 'Khoá Google AI Studio của anh, có gói miễn phí theo hạn mức của Google' },
    jcode: { label: 'jcode', cloud: false, chat: false, cli: 'jcode', note: 'Lõi agent mã nguồn mở (MIT), nhận cả việc code lớn; dùng Ollama khi mất mạng' },
    opencode: { label: 'OpenCode', cloud: false, chat: false, cli: 'opencode', note: 'Agent code mã nguồn mở (MIT) chạy bằng Ollama trên máy; Socin truyền model Thợ (ollama/<model>)' },
    codex: { label: 'Codex (OpenAI)', cloud: true, chat: false, cli: 'codex', note: 'Cần đăng nhập ChatGPT hoặc khoá API của chính anh' },
  };
  // Vai trò. order: thứ tự lõi mặc định (lõi đầu tiên dùng được sẽ được chọn).
  const ROLES = {
    lead: { label: 'Điều phối', icon: '🧭', desc: 'Hiểu yêu cầu, lập kế hoạch, sửa mã nhiều bước, quyết định giao việc cho ai.', order: ['socin', 'claude', 'gemini', 'device'], engines: ['socin', 'claude', 'gemini', 'device'] },
    clerk: { label: 'Thư ký', icon: '📝', desc: 'Tóm tắt lịch sử để đỡ token, ghi nhật ký dự án, soạn commit, trả lời việc nhỏ. Luôn chạy trên máy.', order: ['device'], engines: ['device', 'gemini'] },
    worker: { label: 'Thợ phụ', icon: '🛠', desc: 'Nhận việc code được giao (viết test, sửa lặt vặt, việc lặp lại) để Claude đỡ tốn token. Model trên máy (vd Qwen3 Coder) tự sửa file trong worktree riêng và tự chạy test.', order: ['gemini', 'jcode', 'opencode', 'codex', 'device'], engines: ['gemini', 'jcode', 'opencode', 'codex', 'device', 'socin'] },
  };
  const ROLE_IDS = Object.keys(ROLES);
  const TEAM_WORKER_ORDER = ['device', 'opencode', 'jcode', 'codex', 'gemini'];
  /** Luật cho vai Điều phối khi bật "Claude chỉ thiết kế": viết đặc tả, giao thợ tại máy, duyệt diff; tự sửa chỉ khi thợ làm hỏng nhiều lần. */
  const TEAM_RULE = [
    'CHẾ ĐỘ ĐỘI MODEL TẠI MÁY: bạn là kiến trúc sư hệ thống, KHÔNG tự viết mã trừ khi thật cần.',
    '1. Đọc mã đủ để hiểu (list_files, read_file, search), rồi chia việc thành gói nhỏ: mỗi gói 1 mục tiêu, ít file, phạm vi (scope) rõ.',
    '2. Mỗi gói giao bằng delegate_task (engine auto = thợ trên máy) kèm ĐẶC TẢ: file cần sửa, hàm/hành vi mong muốn, ràng buộc, tiêu chí xong, và verify = lệnh test kiểm được gói đó (vd "node mathtest.js", "npm test -- auth").',
    '3. Gói độc lập thì giao song song bằng tasks (tối đa 4, scope không chồng nhau). Gói khó hoặc dễ sai: attempts 2-3 kèm verify để nhiều thợ làm thử, Socin giữ bản qua test và gọn nhất.',
    '4. Thợ xong: đọc kết luận [Soát chéo] và diff (list_workers id), chạy test nếu cần, rồi apply_worker gộp hoặc bỏ và giao lại với đặc tả rõ hơn (kèm ý soát chéo).',
    '4b. Gặp bài học đáng nhớ cho dự án (lệnh test đặc biệt, bẫy hay gặp): ghi bằng team_lessons add để thợ lần sau tránh.',
    '5. Thợ trên máy hỏng 2 lần cùng một gói, hoặc việc cần sửa nhiều file liên quan chặt: tự làm và nói rõ lý do.',
    'Trả lời người dùng ngắn: đã chia mấy gói, gói nào xong, test ra sao, còn gì.',
  ].join('\n');
  /** Lời nhắc hệ thống cho thợ code tại máy (model Ollama tự sửa file trong worktree riêng). */
  const WORKER_SYSTEM = [
    'Bạn là thợ code chạy trên máy, nhận một gói việc từ kiến trúc sư (Claude). Làm việc trong một worktree git riêng.',
    'Dùng lệnh: list_files, search, read_file để hiểu mã; edit_file (old_string phải khớp từng ký tự, đọc file trước) hoặc write_file để sửa.',
    'Chỉ sửa file trong phạm vi được giao, sửa ít nhất có thể, giữ phong cách mã sẵn có. Không đọc .env hay khoá bí mật.',
    'Không có lệnh chạy terminal: Socin tự chạy lệnh kiểm tra sau khi bạn xong và gửi lại lỗi nếu có.',
    'Xong thì dừng gọi lệnh và trả lời ngắn bằng tiếng Việt: đã sửa file nào, vì sao, còn điều gì chưa chắc.',
  ].join('\n');

  // Model Gemini đang mở cho khoá mới (12/2026). Dòng 2.5 Google chỉ mở cho người đã dùng từ trước, 2.0/1.5 đã tắt.
  const GEMINI_MODELS = ['gemini-3.8-flash', 'gemini-3.5-flash-lite', 'gemini-4-carbon', 'gemini-4-argon'];
  const GEMINI_RETIRED = /^gemini-(1\.|2\.0|pro$|2\.5-)/;
  /** Giá tham khảo (USD / 1 triệu token, gói trả phí, 12/2026) để ước tính chi phí. Google có thể đổi giá. */
  const GEMINI_PRICE = { 'gemini-3.8-flash': [0.75, 3.75], 'gemini-3.5-flash-lite': [0.3, 2.5], 'gemini-4-carbon': [4, 20], 'gemini-4-argon': [4, 20] };
  // Model cho lõi Claude Code ('' = mặc định của Claude Code; tên ngắn sonnet/opus/haiku hoặc mã đầy đủ claude-…)
  const CLAUDE_MODELS = ['', 'sonnet', 'opus', 'haiku'];
  // device: model Ollama riêng cho từng vai ('' = model chung ở nút Model). team: đội model tại máy
  // (design = Claude chỉ thiết kế + duyệt, thợ tại máy code; verify = lệnh kiểm tra mặc định; rounds = số lần thợ tự sửa khi test đỏ; steps = số bước tối đa).
  const DEFAULTS = { roles: { lead: 'auto', clerk: 'auto', worker: 'auto' }, gemini: { model: 'gemini-3.8-flash', wideModel: 'gemini-3.8-flash', reviewModel: 'gemini-4-carbon', wideAt: 50000, wideBudget: 800000 }, jcode: { provider: 'auto', model: '' }, claude: { model: '' }, codex: { oss: false }, device: { lead: '', clerk: '', worker: '' }, team: { design: false, verify: '', rounds: 2, steps: 40, attempts: 1, review: 'auto', memory: true }, compressAt: 12000, keepRecent: 8, offlineAuto: true };
  // Soát chéo: '' = tắt, 'auto' = model khác thợ (Claude Code → Gemini → AI Socin → Thư ký trên máy), hoặc chọn hẳn một lõi
  const REVIEW_OPTS = ['', 'auto', 'claude', 'gemini', 'socin', 'device'];
  const REVIEW_ORDER = ['claude', 'gemini', 'socin', 'device'];
  const MODEL_RE = /^[\w.:\/-]{2,80}$/;
  /** Lệnh kiểm tra: một dòng, không ký tự điều khiển, tối đa 300 ký tự (người dùng vẫn duyệt khi giao việc). */
  const cleanVerify = (v) => { const t = String(v || '').trim(); return t && t.length <= 300 && !/[\r\n\0]/.test(t) ? t : ''; };

  /** Làm sạch cấu hình vai trò (lưu ở <workspace>/socin-studio/roles.json; khoá Gemini lưu riêng mode 600). */
  function cleanConfig(c) {
    const x = c && typeof c === 'object' ? c : {};
    const roles = {};
    for (const r of ROLE_IDS) { const v = x.roles && x.roles[r]; roles[r] = v === 'auto' || ROLES[r].engines.includes(v) ? v : 'auto'; }
    const num = (v, lo, hi, d) => (Number.isFinite(+v) ? Math.max(lo, Math.min(hi, Math.round(+v))) : d);
    const g = x.gemini && typeof x.gemini === 'object' ? x.gemini : {};
    const gname = (v, d) => (typeof v === 'string' && /^[\w.-]{3,60}$/.test(v) && !GEMINI_RETIRED.test(v) ? v : d);
    const gm = gname(g.model, DEFAULTS.gemini.model);
    const gemini = { model: gm, wideModel: gname(g.wideModel, DEFAULTS.gemini.wideModel), reviewModel: gname(g.reviewModel, DEFAULTS.gemini.reviewModel), wideAt: num(g.wideAt, 10000, 900000, DEFAULTS.gemini.wideAt), wideBudget: num(g.wideBudget, 20000, 950000, DEFAULTS.gemini.wideBudget) };
    const jp = x.jcode && typeof x.jcode.provider === 'string' && /^[\w-]{2,40}$/.test(x.jcode.provider) ? x.jcode.provider : 'auto';
    const jm = x.jcode && typeof x.jcode.model === 'string' && /^[\w.:\/-]{0,80}$/.test(x.jcode.model) ? x.jcode.model : '';
    const cm = x.claude && typeof x.claude.model === 'string' && /^(|[a-z][\w.\[\]-]{1,60})$/.test(x.claude.model) ? x.claude.model : '';
    const dv = {}; for (const r of ROLE_IDS) { const v = x.device && x.device[r]; dv[r] = typeof v === 'string' && MODEL_RE.test(v) ? v : ''; }
    const tm = x.team && typeof x.team === 'object' ? x.team : {};
    const team = { design: !!tm.design, verify: cleanVerify(tm.verify), rounds: num(tm.rounds, 0, 5, DEFAULTS.team.rounds), steps: num(tm.steps, 5, 120, DEFAULTS.team.steps),
      attempts: num(tm.attempts, 1, 3, DEFAULTS.team.attempts), review: REVIEW_OPTS.includes(tm.review) ? tm.review : DEFAULTS.team.review, memory: tm.memory !== false };
    return { roles, gemini, jcode: { provider: jp, model: jm }, claude: { model: cm }, codex: { oss: !!(x.codex && x.codex.oss) }, device: dv, team, compressAt: num(x.compressAt, 3000, 200000, DEFAULTS.compressAt), keepRecent: num(x.keepRecent, 2, 40, DEFAULTS.keepRecent), offlineAuto: x.offlineAuto !== false };
  }

  /** Lõi nào đang dùng được. health: { online, socin, device, gemini, jcode, codex } (true/false). */
  function usable(engine, health) {
    const h = health || {}; const e = ENGINES[engine]; if (!e) return false;
    if (e.cloud && !h.online && engine !== 'codex') return false;
    // jcode chạy được khi mất mạng nếu máy có Ollama (jcode dùng Ollama làm model)
    if (engine === 'jcode') return !!h.jcode && (h.online || !!h.device);
    // OpenCode dùng Ollama trên máy: cần có Ollama, không cần mạng
    if (engine === 'opencode') return !!h.opencode && !!h.device;
    // Codex chạy offline được khi bật --oss (gpt-oss qua Ollama)
    if (engine === 'codex') return !!h.codex && (h.online || (!!h.codexOss && !!h.device));
    return !!h[engine];
  }

  // ---------- sức khoẻ lõi: lõi vừa lỗi thì tạm nghỉ, lượt sau dùng lõi kế ----------
  // Lỗi mạng/quá tải nghỉ 1 phút tăng dần tới 15 phút; hết hạn mức 10 phút; khoá sai 30 phút. Hết giờ nghỉ thì thử lại một lượt.
  const MIN = 60000;
  /** Phân loại kết quả lỗi của một lõi: { status, offline, error } → auth | quota | network | server | other. */
  function failClass(r) {
    const x = r || {}; const st = Number(x.status) || 0; const msg = String(x.error || '');
    if (st === 401 || st === 403 || /từ chối khoá|khoá sai|chưa đăng nhập|not logged in|unauthori[sz]ed|invalid api key/i.test(msg)) return 'auth';
    if (st === 429 || /hạn mức|giới hạn tốc độ|rate limit|quota/i.test(msg)) return 'quota';
    if (x.offline || /kết nối|mất mạng|timeout|quá thời gian|ECONNREFUSED|fetch failed/i.test(msg)) return 'network';
    if (st >= 500 || /quá tải|overloaded|tạm lỗi/i.test(msg)) return 'server';
    return 'other';
  }
  function coolMs(cls, fails) {
    if (cls === 'other') return 0; // lỗi do nội dung/yêu cầu: lõi vẫn khoẻ, không cho nghỉ
    if (cls === 'auth') return 30 * MIN;
    if (cls === 'quota') return 10 * MIN;
    return Math.min(15 * MIN, MIN * Math.pow(2, Math.max(0, (fails || 1) - 1)));
  }
  const COOL_LABEL = { auth: 'khoá sai / chưa đăng nhập', quota: 'hết hạn mức', network: 'mất kết nối / quá thời gian', server: 'quá tải', other: 'lỗi' };
  /** Ghi một lần lỗi của lõi vào bảng sức khoẻ (trả bảng mới, không sửa bảng cũ). */
  function noteFail(cool, engine, r, now = Date.now()) {
    const c = { ...(cool || {}) }; const prev = c[engine]; const cls = failClass(r); const fails = (prev ? prev.fails : 0) + 1;
    if (!coolMs(cls, fails)) return c;
    c[engine] = { cls, fails, until: now + coolMs(cls, fails), at: now, error: String((r && r.error) || '').slice(0, 200) };
    return c;
  }
  function noteOk(cool, engine) { const c = { ...(cool || {}) }; delete c[engine]; return c; }
  const cooling = (cool, engine, now = Date.now()) => !!(cool && cool[engine] && cool[engine].until > now);
  /** Xếp lõi đang nghỉ xuống cuối (vẫn giữ làm phương án cuối nếu mọi lõi đều nghỉ). */
  const byHealth = (engines, cool, now = Date.now()) => [...engines.filter((e) => !cooling(cool, e, now)), ...engines.filter((e) => cooling(cool, e, now))];

  /** Danh sách lõi theo thứ tự thử cho một vai. Mất mạng: chỉ lõi trên máy. cool: bảng sức khoẻ (lõi đang nghỉ xếp cuối). Trả { engines, offline, reason }. */
  function pick(role, config, health, cool, now = Date.now()) {
    const R = ROLES[role] || ROLES.lead; const c = cleanConfig(config); const h = health || {};
    const chosen = c.roles[role] || 'auto';
    // Đội model tại máy (Claude chỉ thiết kế): thợ tại máy nhận việc trước, rồi jcode/Codex, cuối cùng mới Gemini
    const order = role === 'worker' && c.team.design ? TEAM_WORKER_ORDER : R.order;
    let list = chosen === 'auto' ? order.slice() : [chosen, ...order.filter((e) => e !== chosen)];
    // Vai Điều phối và Thư ký cần trò chuyện từng bước (gọi lệnh) nên bỏ lõi chỉ nhận việc trọn gói (jcode, codex)
    if (role !== 'worker') list = list.filter((e) => ENGINES[e].chat);
    const offline = !h.online;
    const ok0 = list.filter((e) => usable(e, h));
    const ok = byHealth(ok0, cool, now);
    let reason = '';
    if (offline && c.offlineAuto) reason = 'Mất mạng: chuyển sang lõi trên máy.';
    else if (ok0[0] && ok[0] !== ok0[0]) { const x = cool[ok0[0]]; reason = `${ENGINES[ok0[0]].label} đang tạm nghỉ (${COOL_LABEL[x.cls] || 'lỗi'}, còn ${Math.max(1, Math.round((x.until - now) / MIN))} phút), tạm dùng ${ENGINES[ok[0]].label}.`; }
    else if (chosen !== 'auto' && ok[0] !== chosen) reason = `${ENGINES[chosen].label} chưa dùng được, tạm dùng ${ok[0] ? ENGINES[ok[0]].label : 'lõi khác'}.`;
    return { engines: offline && !c.offlineAuto ? [] : ok, offline, reason };
  }

  // ---------- token ----------
  /** Ước lượng token: tiếng Việt có dấu tốn hơn tiếng Anh, lấy khoảng 3 ký tự một token. */
  const tokens = (s) => Math.ceil(String(s || '').length / 3);
  function blockText(b) {
    if (!b) return '';
    if (b.type === 'text') return b.text || '';
    if (b.type === 'tool_use') return b.name + ' ' + JSON.stringify(b.input || {});
    if (b.type === 'tool_result') return (Array.isArray(b.content) ? b.content : [{ type: 'text', text: String(b.content || '') }]).map(blockText).join('\n');
    if (b.type === 'image') return '[ảnh]';
    return '';
  }
  const msgText = (m) => (Array.isArray(m.content) ? m.content.map(blockText).join('\n') : String(m.content || ''));
  const historyTokens = (messages) => (messages || []).reduce((n, m) => n + tokens(msgText(m)) + 4, 0);

  /** Chỗ cắt an toàn: chỉ cắt trước một câu của người dùng (không phải kết quả lệnh), để không tách cặp tool_use/tool_result. */
  function safeCut(messages, keepRecent) {
    let i = Math.max(0, messages.length - keepRecent);
    while (i > 0 && !(messages[i] && messages[i].role === 'user' && messages[i].content.some((b) => b.type !== 'tool_result'))) i--;
    return i;
  }

  /** Có nên nhờ thư ký tóm tắt không. Trả { need, cut, before } (cut: số tin cũ sẽ gói lại). */
  function compressPlan(messages, config, force) {
    const c = cleanConfig(config); const list = messages || [];
    const before = historyTokens(list);
    // force (người dùng bấm "Nén ngay"): bỏ qua ngưỡng token, chỉ giữ lại ít tin gần nhất hơn
    const keep = force ? Math.min(c.keepRecent, 4) : c.keepRecent;
    if ((!force && before < c.compressAt) || list.length < keep + 2) return { need: false, cut: 0, before };
    const cut = safeCut(list, keep);
    return { need: cut >= 2, cut, before };
  }

  /** Lời nhờ thư ký tóm tắt phần lịch sử cũ (đưa cho model trên máy, không kèm lệnh). */
  function compressPrompt(old, kind) {
    const lines = old.map((m) => `${m.role === 'user' ? 'NGƯỜI DÙNG' : 'TRỢ LÝ'}: ${msgText(m).replace(/\s+/g, ' ').slice(0, 1500)}`);
    if (kind === 'chat') return 'Tóm tắt đoạn trò chuyện dưới đây để trợ lý làm tiếp mà không cần đọc lại. Giữ: người dùng muốn gì, điều đã thống nhất, số liệu/tên/đường dẫn quan trọng, lệnh đã chạy và kết quả, việc còn dở hoặc câu còn chờ trả lời. Bỏ lời chào và chi tiết thừa. Viết gạch đầu dòng tiếng Việt, tối đa 250 từ.\n\n' + lines.join('\n').slice(-24000);
    return 'Tóm tắt đoạn hội thoại lập trình dưới đây để trợ lý khác làm tiếp. Giữ: mục tiêu, quyết định đã chốt, file đã sửa (đường dẫn), lệnh đã chạy và kết quả, lỗi còn lại, việc còn dở. Bỏ lời chào và chi tiết thừa. Viết gạch đầu dòng tiếng Việt, tối đa 250 từ.\n\n' + lines.join('\n').slice(-24000);
  }
  /** Tóm tắt dự phòng khi không có model: giữ câu hỏi của người dùng và tên lệnh đã gọi. */
  function roughSummary(old) {
    const asks = [], tools = new Set();
    for (const m of old) for (const b of m.content || []) {
      if (m.role === 'user' && b.type === 'text' && b.text) asks.push('- ' + (b.shown || b.text).replace(/\s+/g, ' ').slice(0, 160));
      if (b.type === 'tool_use') tools.add(b.name + (b.input && b.input.path ? ' ' + b.input.path : ''));
    }
    return `Yêu cầu trước đó:\n${(asks.length > 12 ? [...asks.slice(0, 3), '- …', ...asks.slice(-9)] : asks).join('\n')}${tools.size ? `\nĐã dùng lệnh: ${[...tools].slice(-20).join(', ')}` : ''}`;
  }
  /** Thay phần lịch sử cũ bằng một bản tóm tắt. Tin đầu là của người dùng để model nào cũng nhận. */
  function applySummary(messages, cut, summary) {
    const head = { role: 'user', content: [{ type: 'text', text: `[Tóm tắt phần trước do thư ký Socin ghi]\n${String(summary || '').slice(0, 6000)}`, summary: true }] };
    const ack = { role: 'assistant', content: [{ type: 'text', text: 'Đã nắm phần trước, làm tiếp.' }] };
    return [head, ack, ...messages.slice(cut)];
  }

  // ---------- giao việc ----------
  /** Đoán việc nhỏ cho thư ký (không cần Claude): đặt tên, commit, tóm tắt, giải thích ngắn. Trả 'clerk' | 'lead'. */
  function classify(text) {
    const t = String(text || '').toLowerCase().trim();
    if (!t) return 'lead';
    if (/^(soạn|viết|đặt) (thông điệp )?commit|^tóm tắt|^đặt tên|^dịch |^giải thích (ngắn|nhanh)|^ghi (nhật ký|chú)|^nhắc lại|^liệt kê việc/.test(t)) return 'clerk';
    return 'lead';
  }
  /** Lời giao việc trọn gói cho thợ phụ (jcode, Codex): rõ phạm vi, không commit, không đẩy lên mạng. */
  function workerPrompt(task, { files = [], context = '', lessons = [] } = {}) {
    return [
      'Bạn là thợ phụ nhận việc từ Socin Code. Làm đúng việc dưới đây trong thư mục hiện tại, sửa ít nhất có thể.',
      'Không git commit, không git push, không cài thêm gói nếu không được yêu cầu, không đọc file bí mật (.env, khoá).',
      'Xong thì trả lời ngắn bằng tiếng Việt: đã sửa file nào, chạy kiểm tra gì, kết quả ra sao, còn gì chưa xong.',
      context ? 'Bối cảnh: ' + String(context).slice(0, 3000) : '',
      files.length ? 'File liên quan: ' + files.slice(0, 30).join(', ') : '',
      lessons.length ? 'BÀI HỌC CỦA ĐỘI (lỗi đã gặp trong dự án này, tránh lặp lại):\n' + lessons.join('\n') : '',
      'VIỆC: ' + String(task || '').slice(0, 8000),
    ].filter(Boolean).join('\n');
  }

  // ---------- đọc rộng (Gemini 1 triệu token) ----------
  // Claude giữ việc lập kế hoạch và sửa mã; việc ĐỌC nhiều (cả repo, nhiều thư mục, tài liệu > ~50.000 token) giao Gemini đọc rồi chỉ trả tóm tắt ngắn.
  const WIDE_SKIP_DIR = /(^|\/)(node_modules|\.git|dist|build|out|coverage|vendor|\.next|\.nuxt|\.cache|\.venv|venv|__pycache__|target|Pods|DerivedData|\.turbo|\.parcel-cache|tmp)(\/|$)/;
  const WIDE_SKIP_FILE = /(\.(png|jpe?g|gif|webp|ico|icns|bmp|tiff?|psd|mp[34]|mov|wav|ogg|m4a|webm|zip|gz|tgz|bz2|xz|7z|rar|dmg|pkg|exe|dll|so|dylib|a|o|class|jar|wasm|pdf|woff2?|ttf|otf|eot|glb|gltf|fbx|obj|blend|bin|dat|db|sqlite3?|pem|key|p12|pfx|crt|cer|min\.js|min\.css|map)$)|(^|\/)(package-lock\.json|pnpm-lock\.yaml|yarn\.lock|Cargo\.lock|poetry\.lock|composer\.lock|Gemfile\.lock|go\.sum)$/i;
  /** File có nên bỏ khi gom cho Gemini (thư mục build, file nhị phân, khoá, lockfile). Kiểm file bí mật (.env…) làm riêng bằng isSecretPath. */
  const wideSkip = (p) => { const f = String(p || '').replace(/\\/g, '/'); return !f || WIDE_SKIP_DIR.test(f) || WIDE_SKIP_FILE.test(f); };
  /** Chọn file vừa ngân sách token: file nhỏ, gần gốc trước (đọc được nhiều file nhất). files: [{ path, tokens }]. */
  function widePick(files, budget) {
    const list = (files || []).filter((f) => f && f.path && f.tokens > 0).slice().sort((a, b) => (a.path.split('/').length - b.path.split('/').length) || a.tokens - b.tokens || (a.path < b.path ? -1 : 1));
    const take = [], skipped = []; let used = 0;
    for (const f of list) { if (used + f.tokens <= budget) { take.push(f); used += f.tokens; } else skipped.push(f); }
    take.sort((a, b) => (a.path < b.path ? -1 : 1));
    return { take, skipped, tokens: used };
  }
  /** Gói nội dung gửi Gemini: mỗi file có tiêu đề đường dẫn để Gemini trích được file:dòng. */
  const widePack = (files) => (files || []).map((f) => `===== FILE: ${f.path} =====\n${String(f.text || '')}`).join('\n\n');
  function widePrompt(question, { root = '', count = 0, skipped = 0 } = {}) {
    return [
      'Bạn là trợ lý ĐỌC RỘNG cho một agent lập trình (Claude). Agent không đủ chỗ đọc hết mã nên nhờ bạn đọc toàn bộ các file dưới đây rồi trả lời câu hỏi.',
      'Trả lời bằng tiếng Việt, NGẮN và CỤ THỂ (tối đa khoảng 600 từ): nêu đường dẫn file (và tên hàm/dòng nếu có) cho từng ý để agent tự mở ra đọc kỹ. Không chép lại cả đoạn mã dài. Không bịa file không có trong gói.',
      'Nếu gói thiếu file cần thiết để trả lời chắc chắn, nói rõ cần đọc thêm thư mục nào.',
      root ? `Dự án: ${String(root).slice(0, 120)} · ${count} file trong gói${skipped ? `, ${skipped} file bị bỏ vì vượt ngân sách` : ''}.` : '',
      'CÂU HỎI: ' + String(question || '').slice(0, 4000),
    ].filter(Boolean).join('\n');
  }
  /** Ước tính chi phí (USD) một lượt gọi Gemini theo bảng giá tham khảo. */
  function geminiCost(model, input, output) {
    const p = GEMINI_PRICE[model]; if (!p) return null;
    return Math.round(((Number(input) || 0) * p[0] + (Number(output) || 0) * p[1]) / 1e6 * 10000) / 10000;
  }
  /** Có nên giao việc đọc cho Gemini không: ước tính token cần đọc vượt ngưỡng wideAt. */
  const shouldWide = (tokens, cfg) => Number(tokens) >= ((cfg && cfg.gemini && cfg.gemini.wideAt) || DEFAULTS.gemini.wideAt);

  // ---------- đổi định dạng tin nhắn ----------
  /** Kiểu Anthropic (Socin) → kiểu OpenAI chat (Gemini qua cổng OpenAI, Ollama /v1). */
  function toOpenAI(messages, system) {
    const out = system ? [{ role: 'system', content: system }] : [];
    for (const m of messages || []) {
      const blocks = Array.isArray(m.content) ? m.content : [{ type: 'text', text: String(m.content || '') }];
      if (m.role === 'assistant') {
        const text = blocks.filter((b) => b.type === 'text').map((b) => b.text).join('\n');
        const calls = blocks.filter((b) => b.type === 'tool_use').map((b) => ({ id: b.id, type: 'function', function: { name: b.name, arguments: JSON.stringify(b.input || {}) } }));
        out.push({ role: 'assistant', content: text || null, ...(calls.length ? { tool_calls: calls } : {}) });
      } else {
        for (const b of blocks) if (b.type === 'tool_result') out.push({ role: 'tool', tool_call_id: b.tool_use_id, content: blockText(b).slice(0, 30000) || (b.is_error ? 'lỗi' : 'xong') });
        const parts = blocks.filter((b) => b.type === 'text' || b.type === 'image');
        if (parts.length) {
          const hasImg = parts.some((b) => b.type === 'image');
          out.push({ role: 'user', content: hasImg ? parts.map((b) => (b.type === 'text' ? { type: 'text', text: b.text } : { type: 'image_url', image_url: { url: `data:${b.source && b.source.media_type};base64,${b.source && b.source.data}` } })) : parts.map((b) => b.text).join('\n') });
        }
      }
    }
    return out;
  }
  const toOpenAITools = (tools) => (tools || []).map((t) => ({ type: 'function', function: { name: t.name, description: String(t.description || '').slice(0, 1000), parameters: t.input_schema || t.inputSchema || { type: 'object', properties: {} } } }));
  /** Trả lời kiểu OpenAI → khối kiểu Anthropic. */
  function fromOpenAI(msg) {
    const m = msg || {}; const out = [];
    if (typeof m.content === 'string' && m.content.trim()) out.push({ type: 'text', text: m.content });
    let n = 0;
    for (const c of m.tool_calls || []) {
      const f = c.function || {}; let input = {};
      try { input = typeof f.arguments === 'string' ? JSON.parse(f.arguments || '{}') : f.arguments || {}; } catch { input = {}; }
      out.push({ type: 'tool_use', id: c.id || `call_${Date.now().toString(36)}_${n++}`, name: String(f.name || ''), input });
    }
    return out.length ? out : [{ type: 'text', text: '(không có trả lời)' }];
  }

  // ---------- lõi Claude Code (lệnh `claude -p`, gói Claude của người dùng) ----------
  // Claude Code ở chế độ -p không trả khối tool_use cho lệnh của Studio, nên lệnh được mô tả trong lời nhắc hệ thống
  // và Claude gọi bằng thẻ <tool_call>{"name":…,"input":…}</tool_call>; Studio đọc thẻ thành khối tool_use như mọi lõi khác,
  // nên vẫn hỏi người dùng trước khi sửa file / chạy lệnh đúng như cũ.
  const CC_TOOL_RULE = [
    'CÁCH GỌI LỆNH: bạn không có công cụ sẵn; chỉ dùng các lệnh của Socin Studio liệt kê dưới đây.',
    'Muốn gọi lệnh, viết đúng dạng (mỗi lệnh một thẻ, JSON hợp lệ trên một dòng):',
    '<tool_call>{"name":"tên_lệnh","input":{...}}</tool_call>',
    'Có thể gọi nhiều lệnh độc lập trong một lượt. Viết xong thẻ thì DỪNG: không tự đoán kết quả, Studio sẽ chạy và gửi lại trong khối [KẾT QUẢ LỆNH].',
    'Không cần lệnh nữa thì trả lời bình thường, không có thẻ.',
  ].join('\n');
  /** Lời nhắc hệ thống + bản ghi hội thoại (văn bản) cho `claude -p`. */
  function claudeCodePrompt(messages, tools, system) {
    const list = (tools || []).map((t) => `- ${t.name}: ${String(t.description || '').replace(/\s+/g, ' ').slice(0, 600)}\n  input: ${JSON.stringify(t.input_schema || t.inputSchema || { type: 'object', properties: {} }).slice(0, 2500)}`).join('\n');
    const sys = [system || '', list ? CC_TOOL_RULE + '\n\nDANH SÁCH LỆNH:\n' + list : 'Lượt này không có lệnh nào: chỉ trả lời bằng chữ.'].filter(Boolean).join('\n\n');
    const parts = [];
    for (const m of messages || []) {
      const blocks = Array.isArray(m.content) ? m.content : [{ type: 'text', text: String(m.content || '') }];
      if (m.role === 'assistant') {
        const t = blocks.map((b) => (b.type === 'text' ? b.text : b.type === 'tool_use' ? `<tool_call>${JSON.stringify({ name: b.name, input: b.input || {} })}</tool_call>` : '')).filter(Boolean).join('\n');
        if (t) parts.push('[BẠN]\n' + t);
      } else {
        for (const b of blocks) if (b.type === 'tool_result') parts.push(`[KẾT QUẢ LỆNH${b.is_error ? ' · LỖI' : ''}]\n` + (blockText(b).slice(0, 30000) || (b.is_error ? 'lỗi' : 'xong')));
        const t = blocks.filter((b) => b.type === 'text' || b.type === 'image').map((b) => (b.type === 'text' ? b.text : '[ảnh: lõi Claude Code chưa nhận ảnh qua Studio]')).join('\n');
        if (t) parts.push('[NGƯỜI DÙNG]\n' + t);
      }
    }
    parts.push('[BẠN]');
    return { system: sys, prompt: 'Hội thoại tới giờ (trả lời tiếp lượt [BẠN] cuối):\n\n' + parts.join('\n\n') };
  }
  /** Đọc trả lời của Claude Code: chữ trước thẻ lệnh + các thẻ <tool_call> thành khối tool_use (bỏ chữ Claude tự bịa sau thẻ). */
  function parseClaudeCode(text, toolNames, idSeed) {
    const s = String(text || ''); const names = toolNames ? new Set(toolNames) : null;
    const re = /<tool_call>\s*([\s\S]*?)\s*<\/tool_call>/g; const calls = []; let m; let first = -1; const bad = [];
    while ((m = re.exec(s))) {
      if (first < 0) first = m.index;
      let raw = m[1].trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
      let j = null; try { j = JSON.parse(raw); } catch { bad.push(raw.slice(0, 80)); continue; }
      const name = j && typeof j.name === 'string' ? j.name : '';
      if (!name || (names && !names.has(name))) { bad.push(name || raw.slice(0, 80)); continue; }
      calls.push({ type: 'tool_use', id: `cc_${idSeed || Date.now().toString(36)}_${calls.length}`, name, input: j.input && typeof j.input === 'object' && !Array.isArray(j.input) ? j.input : {} });
    }
    const out = [];
    const lead = (first < 0 ? s : s.slice(0, first)).trim();
    if (lead) out.push({ type: 'text', text: lead });
    if (bad.length) out.push({ type: 'text', text: `(Bỏ qua ${bad.length} lệnh không hợp lệ: ${bad.join(', ')})` });
    out.push(...calls);
    return out.length ? out : [{ type: 'text', text: '(không có trả lời)' }];
  }

  // ---------- đội mạnh hơn: thử nhiều bản, soát chéo, trí nhớ đội ----------
  /** Số dòng thêm/bớt trong một diff git (để chọn bản gọn nhất). */
  const diffSize = (d) => String(d || '').split('\n').filter((l) => /^[+-]/.test(l) && !/^(\+\+\+|---)\s/.test(l)).length;
  /**
   * Chọn bản tốt nhất trong các bản thợ làm thử. a: [{ id, state, verified, size, isError }].
   * Ưu tiên: qua kiểm tra → ít dòng đổi nhất; không bản nào qua thì bản sẵn sàng ít dòng nhất (đánh dấu chưa kiểm).
   * Trả { best (chỉ số hoặc -1), verified, why }.
   */
  function pickBest(a) {
    const list = (a || []).map((x, i) => ({ ...x, i })).filter((x) => x.state === 'ready' && x.size > 0);
    if (!list.length) return { best: -1, verified: false, why: 'Không bản nào để lại thay đổi dùng được.' };
    const pass = list.filter((x) => x.verified === true);
    const pool = pass.length ? pass : list;
    pool.sort((x, y) => x.size - y.size || x.i - y.i);
    const b = pool[0];
    return { best: b.i, verified: !!pass.length, why: pass.length ? `${pass.length}/${(a || []).length} bản qua kiểm tra, chọn bản ${b.i + 1} (gọn nhất, ${b.size} dòng đổi).` : `Chưa bản nào qua kiểm tra${list.some((x) => x.verified === false) ? '' : ' (không có lệnh kiểm tra)'}; tạm chọn bản ${b.i + 1} ít thay đổi nhất (${b.size} dòng), cần kiểm định kỹ.` };
  }
  /** Chọn lõi soát chéo: khác lõi của thợ; thợ trên máy thì Thư ký trên máy được soát nếu khác model. */
  function reviewEngine(config, health, workerEngine, sameDeviceModel) {
    const c = cleanConfig(config); const want = c.team.review; if (!want) return '';
    const list = want === 'auto' ? REVIEW_ORDER : [want, ...REVIEW_ORDER.filter((e) => e !== want)];
    return list.find((e) => usable(e, health) && (e !== workerEngine || (e === 'device' && !sameDeviceModel))) || '';
  }
  function reviewPrompt(task, diff, verifyText) {
    return [
      'Bạn là người soát mã độc lập (model khác với thợ đã viết). Đọc VIỆC và DIFF, tìm lỗi thật: sai logic, thiếu trường hợp, phá vỡ chỗ khác, lỗ hổng bảo mật, làm sai yêu cầu, sửa thừa.',
      'Không khen, không chê vặt kiểu đặt tên. Trả lời đúng dạng:',
      'KẾT LUẬN: ĐẠT hoặc CẦN SỬA',
      '- vấn đề 1 (file:dòng nếu có, vì sao, cách sửa ngắn)',
      '- ...',
      'Tối đa 6 vấn đề, tiếng Việt.',
      'VIỆC: ' + String(task || '').slice(0, 4000),
      verifyText ? 'KIỂM TRA ĐÃ CHẠY: ' + String(verifyText).slice(0, 800) : '',
      'DIFF:\n' + String(diff || '').slice(0, 60000),
    ].filter(Boolean).join('\n');
  }
  /** Đọc kết luận soát chéo. Trả { pass, issues[] }. */
  function parseReview(text) {
    const s = String(text || '');
    const m = s.match(/KẾT LUẬN\s*:\s*(ĐẠT|CẦN SỬA)/i);
    const issues = s.split('\n').map((l) => l.trim()).filter((l) => /^[-*•]\s+\S/.test(l)).map((l) => l.replace(/^[-*•]\s+/, '').slice(0, 300)).slice(0, 6);
    const pass = m ? /ĐẠT/i.test(m[1]) && !/CẦN/i.test(m[1]) : !issues.length;
    return { pass, issues: pass ? [] : issues };
  }
  /** Một dòng bài học của đội (lưu ở socin-studio/team-lessons/<dự án>.md). */
  function lessonLine({ kind = 'note', text = '', at = Date.now() }) {
    const tag = { fix: 'LỖI ĐÃ SỬA', review: 'SOÁT CHÉO', note: 'GHI CHÚ', reject: 'BỊ BỎ' }[kind] || 'GHI CHÚ';
    return `- ${new Date(at).toISOString().slice(0, 10)} ${tag}: ${String(text).replace(/\s+/g, ' ').trim().slice(0, 400)}`;
  }
  /** Bài học liên quan tới việc: khớp từ khoá (tên file, từ ≥4 ký tự) trước, rồi bài mới nhất; tối đa n dòng. */
  function relevantLessons(lines, task, n = 12) {
    const all = (lines || []).filter((l) => /^- /.test(l));
    if (!all.length) return [];
    const words = new Set(String(task || '').toLowerCase().split(/[^\p{L}\p{N}_./-]+/u).filter((w) => w.length >= 4));
    const score = (l) => { const t = l.toLowerCase(); let k = 0; for (const w of words) if (t.includes(w)) k++; return k; };
    const scored = all.map((l, i) => ({ l, i, k: score(l) }));
    const hit = scored.filter((x) => x.k > 0).sort((a, b) => b.k - a.k || b.i - a.i).slice(0, n);
    const rest = scored.filter((x) => x.k === 0).sort((a, b) => b.i - a.i).slice(0, Math.max(0, Math.min(4, n - hit.length)));
    return [...hit, ...rest].sort((a, b) => a.i - b.i).map((x) => x.l);
  }

  // ---------- sổ token ----------
  /** Cộng vào sổ theo ngày: dùng bao nhiêu token ở từng lõi, tiết kiệm bao nhiêu nhờ thư ký và thợ phụ. */
  function addUsage(ledger, { engine, input = 0, output = 0, saved = 0, at = Date.now() }) {
    const L = ledger && typeof ledger === 'object' ? { ...ledger } : {};
    const day = new Date(at).toISOString().slice(0, 10);
    const d = { ...(L[day] || {}) }; const e = { ...(d[engine] || { input: 0, output: 0, calls: 0 }) };
    e.input += Math.max(0, input | 0); e.output += Math.max(0, output | 0); e.calls += 1;
    d[engine] = e; d.saved = (d.saved || 0) + Math.max(0, saved | 0); L[day] = d;
    const days = Object.keys(L).sort(); while (days.length > 60) delete L[days.shift()];
    return L;
  }
  function usageSummary(ledger, days = 7, now = Date.now()) {
    const out = { cloud: 0, local: 0, saved: 0, byEngine: {} };
    for (let i = 0; i < days; i++) {
      const d = (ledger || {})[new Date(now - i * 86400000).toISOString().slice(0, 10)]; if (!d) continue;
      out.saved += d.saved || 0;
      for (const [k, v] of Object.entries(d)) {
        if (k === 'saved' || !ENGINES[k]) continue;
        const n = (v.input || 0) + (v.output || 0);
        out.byEngine[k] = (out.byEngine[k] || 0) + n;
        if (ENGINES[k].cloud) out.cloud += n; else out.local += n;
      }
    }
    return out;
  }

  // ---------- nhật ký dự án ----------
  /** Một dòng nhật ký dự án (thư ký ghi trên máy, đọc được cả khi mất mạng). */
  function journalLine({ at = Date.now(), who = 'Thư ký', text = '', kind = 'note' }) {
    const ts = new Date(at).toISOString().replace('T', ' ').slice(0, 16);
    const tag = { note: '', done: '✓ ', todo: '○ ', risk: '⚠ ', decision: '◆ ' }[kind] || '';
    return `- ${ts} · ${who}: ${tag}${String(text).replace(/\s+/g, ' ').trim().slice(0, 600)}`;
  }

  return { failClass, coolMs, COOL_LABEL, noteFail, noteOk, cooling, byHealth, ENGINES, ROLES, ROLE_IDS, GEMINI_MODELS, GEMINI_RETIRED, GEMINI_PRICE, wideSkip, widePick, widePack, widePrompt, geminiCost, shouldWide, CLAUDE_MODELS, CC_TOOL_RULE, claudeCodePrompt, parseClaudeCode, REVIEW_OPTS, diffSize, pickBest, reviewEngine, reviewPrompt, parseReview, lessonLine, relevantLessons, DEFAULTS, TEAM_RULE, WORKER_SYSTEM, TEAM_WORKER_ORDER, cleanVerify, cleanConfig, usable, pick, tokens, msgText, historyTokens, safeCut, compressPlan, compressPrompt, roughSummary, applySummary, classify, workerPrompt, toOpenAI, toOpenAITools, fromOpenAI, addUsage, usageSummary, journalLine };
});
