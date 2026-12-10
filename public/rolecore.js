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
    device: { label: 'Model trên máy (Ollama)', cloud: false, chat: true, note: 'Miễn phí, mã không rời máy, chạy cả khi mất mạng' },
    gemini: { label: 'Gemini (khoá riêng)', cloud: true, chat: true, note: 'Khoá Google AI Studio của anh, có gói miễn phí theo hạn mức của Google' },
    jcode: { label: 'jcode', cloud: false, chat: false, cli: 'jcode', note: 'Lõi agent mã nguồn mở (MIT), nhận cả việc code lớn; dùng Ollama khi mất mạng' },
    opencode: { label: 'OpenCode', cloud: false, chat: false, cli: 'opencode', note: 'Agent code mã nguồn mở (MIT) chạy bằng Ollama trên máy; Socin truyền model Thợ (ollama/<model>)' },
    codex: { label: 'Codex (OpenAI)', cloud: true, chat: false, cli: 'codex', note: 'Cần đăng nhập ChatGPT hoặc khoá API của chính anh' },
  };
  // Vai trò. order: thứ tự lõi mặc định (lõi đầu tiên dùng được sẽ được chọn).
  const ROLES = {
    lead: { label: 'Điều phối', icon: '🧭', desc: 'Hiểu yêu cầu, lập kế hoạch, sửa mã nhiều bước, quyết định giao việc cho ai.', order: ['socin', 'gemini', 'device'], engines: ['socin', 'gemini', 'device'] },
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
    '3. Gói độc lập thì giao song song bằng tasks (tối đa 4, scope không chồng nhau).',
    '4. Thợ xong: đọc diff (list_workers id), chạy test nếu cần, rồi apply_worker gộp hoặc bỏ và giao lại với đặc tả rõ hơn.',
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
  // device: model Ollama riêng cho từng vai ('' = model chung ở nút Model). team: đội model tại máy
  // (design = Claude chỉ thiết kế + duyệt, thợ tại máy code; verify = lệnh kiểm tra mặc định; rounds = số lần thợ tự sửa khi test đỏ; steps = số bước tối đa).
  const DEFAULTS = { roles: { lead: 'auto', clerk: 'auto', worker: 'auto' }, gemini: { model: 'gemini-3.8-flash', wideModel: 'gemini-3.8-flash', reviewModel: 'gemini-4-carbon', wideAt: 50000, wideBudget: 800000 }, jcode: { provider: 'auto', model: '' }, codex: { oss: false }, device: { lead: '', clerk: '', worker: '' }, team: { design: false, verify: '', rounds: 2, steps: 40 }, compressAt: 12000, keepRecent: 8, offlineAuto: true };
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
    const dv = {}; for (const r of ROLE_IDS) { const v = x.device && x.device[r]; dv[r] = typeof v === 'string' && MODEL_RE.test(v) ? v : ''; }
    const tm = x.team && typeof x.team === 'object' ? x.team : {};
    const team = { design: !!tm.design, verify: cleanVerify(tm.verify), rounds: num(tm.rounds, 0, 5, DEFAULTS.team.rounds), steps: num(tm.steps, 5, 120, DEFAULTS.team.steps) };
    return { roles, gemini, jcode: { provider: jp, model: jm }, codex: { oss: !!(x.codex && x.codex.oss) }, device: dv, team, compressAt: num(x.compressAt, 3000, 200000, DEFAULTS.compressAt), keepRecent: num(x.keepRecent, 2, 40, DEFAULTS.keepRecent), offlineAuto: x.offlineAuto !== false };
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

  /** Danh sách lõi theo thứ tự thử cho một vai. Mất mạng: chỉ lõi trên máy. Trả { engines, offline, reason }. */
  function pick(role, config, health) {
    const R = ROLES[role] || ROLES.lead; const c = cleanConfig(config); const h = health || {};
    const chosen = c.roles[role] || 'auto';
    // Đội model tại máy (Claude chỉ thiết kế): thợ tại máy nhận việc trước, rồi jcode/Codex, cuối cùng mới Gemini
    const order = role === 'worker' && c.team.design ? TEAM_WORKER_ORDER : R.order;
    let list = chosen === 'auto' ? order.slice() : [chosen, ...order.filter((e) => e !== chosen)];
    // Vai Điều phối và Thư ký cần trò chuyện từng bước (gọi lệnh) nên bỏ lõi chỉ nhận việc trọn gói (jcode, codex)
    if (role !== 'worker') list = list.filter((e) => ENGINES[e].chat);
    const offline = !h.online;
    const ok = list.filter((e) => usable(e, h));
    let reason = '';
    if (offline && c.offlineAuto) reason = 'Mất mạng: chuyển sang lõi trên máy.';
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
  function workerPrompt(task, { files = [], context = '' } = {}) {
    return [
      'Bạn là thợ phụ nhận việc từ Socin Code. Làm đúng việc dưới đây trong thư mục hiện tại, sửa ít nhất có thể.',
      'Không git commit, không git push, không cài thêm gói nếu không được yêu cầu, không đọc file bí mật (.env, khoá).',
      'Xong thì trả lời ngắn bằng tiếng Việt: đã sửa file nào, chạy kiểm tra gì, kết quả ra sao, còn gì chưa xong.',
      context ? 'Bối cảnh: ' + String(context).slice(0, 3000) : '',
      files.length ? 'File liên quan: ' + files.slice(0, 30).join(', ') : '',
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

  return { ENGINES, ROLES, ROLE_IDS, GEMINI_MODELS, GEMINI_RETIRED, GEMINI_PRICE, DEFAULTS, wideSkip, widePick, widePack, widePrompt, geminiCost, shouldWide, TEAM_RULE, WORKER_SYSTEM, TEAM_WORKER_ORDER, cleanVerify, cleanConfig, usable, pick, tokens, msgText, historyTokens, safeCut, compressPlan, compressPrompt, roughSummary, applySummary, classify, workerPrompt, toOpenAI, toOpenAITools, fromOpenAI, addUsage, usageSummary, journalLine };
});
