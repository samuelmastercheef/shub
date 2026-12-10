// Lõi điều phối 3 tầng của Socin Studio (hàm thuần, dùng chung trình duyệt và Node để test):
// - Tầng 1 Điều phối giao gói việc có PHẠM VI (thư mục/file được sửa) cho từng thợ.
// - Tầng 2 Thợ chạy trong worktree git riêng; file sửa ngoài phạm vi bị trả lại.
// - Lệnh truy vấn cơ sở dữ liệu chỉ đọc (chặn mọi câu lệnh ghi, nhiều câu lệnh, lệnh quản trị).
// - Tầng 3 Kiểm định: soát diff (khoá lộ, file bí mật, dấu xung đột, ngoài phạm vi) + đọc kết luận của AI duyệt.
(function (root, factory) {
  const m = factory();
  if (typeof module === 'object' && module.exports) module.exports = m; else root.TierCore = m;
})(typeof self !== 'undefined' ? self : this, function () {
  const LIMITS = { scope: 40, workers: 4, rows: 200, sqlChars: 8000, findings: 60 };

  // ---------- phạm vi ----------
  /** Chuẩn hoá danh sách phạm vi: đường dẫn tương đối, dùng '/', bỏ '..' và đường dẫn tuyệt đối. Chuỗi nhiều dòng hoặc mảng. */
  function cleanScope(raw) {
    const list = Array.isArray(raw) ? raw : String(raw == null ? '' : raw).split(/[\n,]+/);
    const out = [];
    for (const x of list) {
      let s = String(x == null ? '' : x).trim().replace(/\\/g, '/').replace(/^\.\/+/, '').replace(/\/{2,}/g, '/');
      if (!s || s === '.' || s === '/' || s === '**' || s === '*') continue;
      if (s.startsWith('/') || /^[a-z]:\//i.test(s) || s.split('/').includes('..')) continue;
      s = s.replace(/\/\*\*?$/, '/');
      if (!out.includes(s)) out.push(s.slice(0, 200));
      if (out.length >= LIMITS.scope) break;
    }
    return out;
  }
  const hasGlob = (s) => /[*?]/.test(s);
  function globRe(g) {
    let re = '';
    for (let i = 0; i < g.length; i++) {
      const c = g[i];
      if (c === '*' && g[i + 1] === '*') { if (g[i + 2] === '/') { re += '(?:.*/)?'; i += 2; } else { re += '.*'; i++; } }
      else if (c === '*') re += '[^/]*';
      else if (c === '?') re += '[^/]';
      else re += c.replace(/[.+^${}()|[\]\\]/g, '\\$&');
    }
    return new RegExp('^' + re + '$');
  }
  /** File (đường dẫn tương đối) có nằm trong phạm vi không. Phạm vi rỗng = cả dự án. "src/ui" khớp src/ui và mọi thứ bên trong; có * thì so như glob. */
  function inScope(rel, scope) {
    const sc = cleanScope(scope); if (!sc.length) return true;
    const f = String(rel || '').replace(/\\/g, '/').replace(/^\.\/+/, '');
    return sc.some((s) => {
      if (hasGlob(s)) return globRe(s).test(f);
      const d = s.replace(/\/$/, '');
      return f === d || f.startsWith(d + '/');
    });
  }
  const outOfScope = (files, scope) => (files || []).filter((f) => !inScope(f, scope));
  const scopeText = (scope) => { const sc = cleanScope(scope); return sc.length ? sc.join(', ') : 'cả dự án'; };

  /** Lời giao việc cho thợ có phạm vi (ghép thêm vào workerPrompt). */
  function scopeRule(scope) {
    const sc = cleanScope(scope); if (!sc.length) return '';
    return `PHẠM VI: chỉ được sửa/tạo file trong: ${sc.join(', ')}. Mọi chỗ khác chỉ đọc. Cần sửa ngoài phạm vi thì DỪNG và ghi rõ trong câu trả lời, không tự sửa (file ngoài phạm vi sẽ bị trả lại).`;
  }

  /** Làm sạch danh sách gói việc chạy song song. */
  function cleanTasks(raw) {
    const list = Array.isArray(raw) ? raw : [];
    return list.map((t) => (t && typeof t === 'object' ? t : { task: t }))
      .map((t) => ({ task: String(t.task || '').trim().slice(0, 8000), engine: String(t.engine || 'auto'), scope: cleanScope(t.scope), files: Array.isArray(t.files) ? t.files.map(String).slice(0, 30) : [], name: String(t.name || '').trim().slice(0, 40), ...(t.verify ? { verify: String(t.verify).trim().slice(0, 300) } : {}) }))
      .filter((t) => t.task).slice(0, LIMITS.workers);
  }
  /** Hai gói song song không được chồng phạm vi (nếu không sẽ giẫm file của nhau khi gộp). */
  function overlaps(tasks) {
    const out = [];
    for (let i = 0; i < tasks.length; i++) for (let j = i + 1; j < tasks.length; j++) {
      const a = cleanScope(tasks[i].scope), b = cleanScope(tasks[j].scope);
      if (!a.length || !b.length) { out.push([i, j, 'một gói chưa có phạm vi']); continue; }
      const hit = a.find((x) => b.some((y) => !hasGlob(x) && !hasGlob(y) && (inScope(x, [y]) || inScope(y, [x]))));
      if (hit) out.push([i, j, hit]);
    }
    return out;
  }

  // ---------- SQL chỉ đọc ----------
  /** Bỏ chú thích và chuỗi để soát từ khoá (không sinh SQL, chỉ để kiểm). */
  function stripSql(sql) {
    let s = String(sql || ''); let out = ''; let i = 0;
    while (i < s.length) {
      const c = s[i], n = s[i + 1];
      if (c === '-' && n === '-') { const j = s.indexOf('\n', i); i = j < 0 ? s.length : j; continue; }
      if (c === '/' && n === '*') { const j = s.indexOf('*/', i + 2); i = j < 0 ? s.length : j + 2; out += ' '; continue; }
      if (c === "'" || c === '"' || c === '`') {
        let j = i + 1; while (j < s.length && !(s[j] === c && s[j + 1] !== c)) j += s[j] === c ? 2 : 1;
        out += c === "'" ? " '' " : ' x '; i = j + 1; continue;
      }
      if (c === '$') { const m = /^\$[A-Za-z_]*\$/.exec(s.slice(i)); if (m) { const j = s.indexOf(m[0], i + m[0].length); out += " '' "; i = j < 0 ? s.length : j + m[0].length; continue; } }
      out += c; i++;
    }
    return out;
  }
  // Từ khoá ghi có thể nằm giữa câu SELECT/WITH (CTE sửa dữ liệu, SELECT INTO...). Lớp chặn thứ hai: kết nối chỉ đọc (Postgres) / mở file -readonly (SQLite).
  const WRITE = /\b(insert|update|delete|merge|upsert|create|alter|drop|truncate|grant|revoke|vacuum|reindex|copy|execute|prepare|lock|listen|notify|refresh|attach|detach|into)\b/i;
  const DANGER_FN = /\b(pg_read_file|pg_read_binary_file|pg_ls_dir|pg_stat_file|lo_import|lo_export|lo_get|dblink\w*|pg_sleep\w*|pg_terminate_backend|pg_cancel_backend|set_config|pg_reload_conf|load_extension|readfile|writefile|edit|fts3_tokenizer|nextval|setval)\s*\(/i;
  /** Câu SQL có chắc chắn chỉ đọc không. Trả { ok, reason, sql } (sql đã bỏ dấu ; cuối). */
  function readOnlySql(sql) {
    const raw = String(sql || '').trim();
    if (!raw) return { ok: false, reason: 'Thiếu câu SQL.' };
    if (raw.length > LIMITS.sqlChars) return { ok: false, reason: `Câu SQL quá dài (tối đa ${LIMITS.sqlChars} ký tự).` };
    const body = raw.replace(/;\s*$/, '');
    const bare = stripSql(body).trim();
    if (bare.includes(';')) return { ok: false, reason: 'Chỉ chạy một câu lệnh mỗi lần (không dùng dấu ; giữa các câu).' };
    if (/^\\|\n\s*\\|^\./.test(bare)) return { ok: false, reason: 'Không dùng lệnh riêng của psql/sqlite3 (bắt đầu bằng \\ hoặc .).' };
    const first = (bare.match(/^\(*\s*(\w+)/) || [])[1];
    const lead = String(first || '').toLowerCase();
    if (!['select', 'with', 'explain', 'show', 'values', 'table', 'pragma'].includes(lead)) return { ok: false, reason: 'Chỉ được SELECT / WITH / EXPLAIN / SHOW / VALUES / PRAGMA đọc.' };
    if (lead === 'pragma' && /=/.test(bare)) return { ok: false, reason: 'PRAGMA chỉ được đọc (không gán giá trị).' };
    if (lead === 'explain' && /\banalyze\b/i.test(bare)) return { ok: false, reason: 'EXPLAIN ANALYZE chạy thật câu lệnh, không cho phép.' };
    const w = WRITE.exec(bare);
    if (w) return { ok: false, reason: `Có từ khoá ghi/quản trị "${w[1].toUpperCase()}", không cho phép.` };
    if (/\bfor\s+(update|share|no\s+key\s+update|key\s+share)\b/i.test(bare)) return { ok: false, reason: 'SELECT ... FOR UPDATE khoá dữ liệu, không cho phép.' };
    const f = DANGER_FN.exec(bare);
    if (f) return { ok: false, reason: `Hàm ${f[1]} có thể đọc file hệ thống hoặc thay đổi trạng thái, không cho phép.` };
    return { ok: true, sql: body };
  }
  /** Chuỗi kết nối Postgres → biến môi trường PG* (mật khẩu không nằm trên dòng lệnh). */
  function pgEnv(url) {
    let u; try { u = new URL(String(url || '')); } catch { return null; }
    if (!/^postgres(ql)?:$/.test(u.protocol)) return null;
    const env = { PGHOST: decodeURIComponent(u.hostname || 'localhost'), PGPORT: u.port || '5432', PGDATABASE: decodeURIComponent(u.pathname.replace(/^\//, '')) };
    if (u.username) env.PGUSER = decodeURIComponent(u.username);
    if (u.password) env.PGPASSWORD = decodeURIComponent(u.password);
    const ssl = u.searchParams.get('sslmode'); if (ssl) env.PGSSLMODE = ssl;
    // lớp chặn thứ hai: phiên mặc định chỉ đọc, hết giờ sau 15 giây
    env.PGOPTIONS = '-c default_transaction_read_only=on -c statement_timeout=15000';
    return env;
  }
  /** Ẩn mật khẩu khi hiển thị chuỗi kết nối. */
  const maskUrl = (url) => String(url || '').replace(/(\/\/[^:/@]+:)[^@]*@/, '$1***@');
  function cleanDb(raw) {
    const r = raw && typeof raw === 'object' ? raw : {};
    const kind = r.kind === 'postgres' ? 'postgres' : r.kind === 'sqlite' ? 'sqlite' : '';
    if (kind === 'postgres') { const url = String(r.url || '').trim(); if (!pgEnv(url)) throw new Error('Chuỗi kết nối Postgres cần dạng postgres://người_dùng:mật_khẩu@máy:5432/tên_db'); return { kind, url }; }
    if (kind === 'sqlite') { const p = String(r.path || '').trim(); if (!p) throw new Error('Thiếu đường dẫn file SQLite.'); return { kind, path: p.slice(0, 500) }; }
    return null;
  }

  // ---------- Kiểm định (tầng 3) ----------
  const SECRET_RE = [
    [/-----BEGIN [A-Z ]*PRIVATE KEY-----/, 'khoá riêng (PRIVATE KEY)'],
    [/\bAKIA[0-9A-Z]{16}\b/, 'khoá AWS'],
    [/\bgh[pousr]_[A-Za-z0-9]{30,}\b/, 'token GitHub'],
    [/\bgithub_pat_[A-Za-z0-9_]{40,}\b/, 'token GitHub'],
    [/\bsk-(ant-|proj-)?[A-Za-z0-9_-]{24,}\b/, 'khoá API AI (OpenAI/Anthropic)'],
    [/\bAIza[0-9A-Za-z_-]{35}\b/, 'khoá Google API'],
    [/\bxox[abpr]-[A-Za-z0-9-]{10,}\b/, 'token Slack'],
    [/\b\d{8,10}:AA[A-Za-z0-9_-]{30,}\b/, 'token bot Telegram'],
    [/\bEAA[A-Za-z0-9]{60,}\b/, 'token Facebook'],
    [/\b(postgres(ql)?|mysql|mongodb(\+srv)?|redis):\/\/[^\s:@/]+:[^\s@/]{3,}@/, 'chuỗi kết nối có mật khẩu'],
    [/\b(password|passwd|secret|api[_-]?key|token|private[_-]?key)\b\s*[:=]\s*["'][^"'\s]{8,}["']/i, 'mật khẩu/khoá viết thẳng trong mã'],
  ];
  const SECRET_FILE = /(^|\/)(\.env(\.[\w-]+)?|id_rsa|id_ed25519|[\w.-]+\.(pem|key|p12|pfx|keystore|jks)|credentials\.json|\.npmrc|\.netrc|service-account[\w.-]*\.json)$/i;
  const isSecretFile = (f) => SECRET_FILE.test(String(f || '')) && !/\.env\.(example|sample|template)$/i.test(String(f || ''));
  const PLACEHOLDER = /(x{6,}|\*{4,}|<[^>]+>|\$\{|process\.env|example|your[_-]|changeme|placeholder|dummy|test[_-]?key)/i;

  /** Tách diff hợp nhất (git diff) thành từng file: { file, status, added: [{line, text}] }. */
  function parseDiff(diff) {
    const files = []; let cur = null; let ln = 0;
    for (const l of String(diff || '').split('\n')) {
      if (l.startsWith('diff --git ')) { const m = / b\/(.+)$/.exec(l); cur = { file: m ? m[1] : '', status: 'modified', added: [] }; files.push(cur); continue; }
      if (!cur) continue;
      if (l.startsWith('new file mode')) cur.status = 'added';
      else if (l.startsWith('deleted file mode')) cur.status = 'removed';
      else if (l.startsWith('Binary files')) cur.binary = true;
      else if (l.startsWith('+++ ')) { const f = l.slice(4).replace(/^b\//, ''); if (f !== '/dev/null') cur.file = f; }
      else if (l.startsWith('@@')) { const m = /\+(\d+)/.exec(l); ln = m ? Number(m[1]) : 0; }
      else if (l.startsWith('+')) { cur.added.push({ line: ln, text: l.slice(1) }); ln++; }
      else if (!l.startsWith('-') && !l.startsWith('\\')) ln++;
    }
    return files;
  }
  /** Từ danh sách file của GitHub compare (filename, status, patch) dựng cùng dạng parseDiff. */
  function fromGithubFiles(list) {
    return (list || []).map((f) => {
      const added = []; let ln = 0;
      for (const l of String(f.patch || '').split('\n')) {
        if (l.startsWith('@@')) { const m = /\+(\d+)/.exec(l); ln = m ? Number(m[1]) : 0; }
        else if (l.startsWith('+')) { added.push({ line: ln, text: l.slice(1) }); ln++; }
        else if (!l.startsWith('-') && !l.startsWith('\\')) ln++;
      }
      return { file: f.filename, status: f.status === 'removed' ? 'removed' : f.status === 'added' ? 'added' : 'modified', added, binary: !f.patch && f.status !== 'removed', changes: f.changes || 0 };
    });
  }

  /**
   * Soát các file đã đổi. opts: { scope, maxFileLines (mặc định 3000) }.
   * Trả { pass, block, warn, findings: [{ level: 'block'|'warn', file, line, msg }] }. pass = không có mục 'block'.
   */
  function guard(files, opts = {}) {
    const scope = cleanScope(opts.scope); const maxLines = Number(opts.maxFileLines) || 3000;
    const findings = [];
    const add = (level, file, line, msg) => { if (findings.length < LIMITS.findings) findings.push({ level, file, line: line || 0, msg }); };
    for (const f of files || []) {
      if (!f || !f.file) continue;
      if (f.status !== 'removed' && isSecretFile(f.file)) add('block', f.file, 0, 'Thêm/sửa file bí mật (.env, khoá). Bỏ khỏi commit và thêm vào .gitignore.');
      if (scope.length && !inScope(f.file, scope)) add('block', f.file, 0, `Ngoài phạm vi được giao (${scope.join(', ')}).`);
      if (f.status === 'removed') continue;
      if ((f.added || []).length > maxLines) add('warn', f.file, 0, `Thêm ${f.added.length} dòng trong một file: kiểm tra có phải file sinh tự động/dữ liệu lớn không.`);
      for (const a of f.added || []) {
        if (/^(<{7}|>{7}|={7})( |$)/.test(a.text)) { add('block', f.file, a.line, 'Còn dấu xung đột merge (<<<<<<< / >>>>>>>).'); continue; }
        for (const [re, name] of SECRET_RE) {
          const m = re.exec(a.text);
          if (m && !PLACEHOLDER.test(m[0])) { add('block', f.file, a.line, `Có vẻ lộ ${name}. Chuyển vào biến môi trường hoặc kho khoá.`); break; }
        }
        if (/\beval\s*\(|new Function\s*\(|child_process'\)\.exec\(|\bexecSync\s*\(\s*`[^`]*\$\{/.test(a.text)) add('warn', f.file, a.line, 'Chạy mã/lệnh động (eval, exec với chuỗi ghép): kiểm tra đầu vào.');
        if (/\b(it|test|describe)\.(skip|only)\s*\(|\bxit\s*\(|@pytest\.mark\.skip|\bt\.Skip\(/.test(a.text)) add('warn', f.file, a.line, 'Bỏ qua/chỉ chạy một test (.skip/.only): đừng tắt test để cho xanh.');
      }
    }
    const block = findings.filter((x) => x.level === 'block').length;
    return { pass: block === 0, block, warn: findings.length - block, findings };
  }

  /** Lời nhờ AI duyệt: chỉ đọc diff, trả kết luận một dòng đầu. */
  function reviewPrompt({ title = '', files = [], diff = '', scope = [], tests = '' } = {}) {
    return [
      'Bạn là agent KIỂM ĐỊNH (tầng 3) trước khi merge. Bạn KHÔNG sửa mã, chỉ đọc diff và kết luận.',
      'Soát: lỗi logic rõ ràng, lỗ hổng bảo mật (lộ khoá, SQL ghép chuỗi, thiếu kiểm quyền, XSS, chạy lệnh từ đầu vào), xoá/tắt test, sửa ngoài phạm vi, thiếu xử lý lỗi gây sập.',
      'Dòng ĐẦU TIÊN phải đúng một trong hai: "KẾT LUẬN: ĐẠT" hoặc "KẾT LUẬN: CHƯA ĐẠT". Sau đó tối đa 8 gạch đầu dòng, mỗi dòng "file:dòng: vấn đề", tiếng Việt, ngắn. Chỉ nêu vấn đề thật, không khen.',
      title ? 'PR: ' + String(title).slice(0, 200) : '',
      cleanScope(scope).length ? 'Phạm vi được giao: ' + cleanScope(scope).join(', ') : '',
      tests ? 'Kết quả CI: ' + String(tests).slice(0, 300) : '',
      files.length ? 'File đổi: ' + files.slice(0, 60).join(', ') : '',
      'DIFF:\n' + String(diff || '').slice(0, 60000),
    ].filter(Boolean).join('\n');
  }
  /** Đọc kết luận của AI duyệt: 'pass' | 'fail' | '' (không rõ). */
  function parseVerdict(text) {
    const t = String(text || '').slice(0, 400).normalize('NFC');
    if (/K[ẾE]T\s*LU[ẬA]N\s*:\s*CH[ƯU]A\s*[ĐD][ẠA]T/i.test(t)) return 'fail';
    if (/K[ẾE]T\s*LU[ẬA]N\s*:\s*[ĐD][ẠA]T/i.test(t)) return 'pass';
    if (/\bVERDICT\s*:\s*(FAIL|REJECT)/i.test(t)) return 'fail';
    if (/\bVERDICT\s*:\s*(PASS|APPROVE)/i.test(t)) return 'pass';
    return '';
  }
  /** Cấu hình kiểm định trong .socin-ci.yml (khối review:). */
  /** Lời nhờ Gemini (mặc định Gemini 4 Carbon) rà bảo mật diff PR. Chỉ báo cáo, không quyết định merge. */
  function securityPrompt({ title = '', files = [], diff = '' } = {}) {
    return [
      'Rà BẢO MẬT diff PR dưới đây (người rà thứ hai, sau agent Kiểm định). Không sửa mã, không khen.',
      'Tìm: lộ khoá/token, SQL hoặc lệnh shell ghép từ đầu vào, thiếu kiểm quyền/xác thực, IDOR, XSS, SSRF, đường dẫn thoát khỏi thư mục, giải mã/ký sai, so sánh bí mật không hằng thời gian, ghi log dữ liệu nhạy cảm, phụ thuộc lạ, lỗi logic tiền/hạn mức.',
      'Dòng ĐẦU TIÊN đúng một trong hai: "BẢO MẬT: SẠCH" hoặc "BẢO MẬT: N VẤN ĐỀ" (N là số). Sau đó tối đa 10 dòng, mỗi dòng "[CAO|VỪA|THẤP] file:dòng: vấn đề, cách sửa ngắn". Chỉ nêu vấn đề có thật trong diff.',
      title ? 'PR: ' + String(title).slice(0, 200) : '',
      files.length ? 'File đổi: ' + files.slice(0, 100).join(', ') : '',
      'DIFF:\n' + String(diff || '').slice(0, 1500000),
    ].filter(Boolean).join('\n');
  }
  /** Đọc kết quả rà bảo mật: { clean, count, high } (count null nếu không đọc được). */
  function parseSecurity(text) {
    const t = String(text || '').normalize('NFC');
    const head = t.slice(0, 300);
    const high = (t.match(/\[\s*CAO\s*\]/gi) || []).length;
    const items = (t.match(/^\s*[-*•]?\s*\[\s*(CAO|V[ỪU]A|TH[ẤA]P)\s*\]/gim) || []).length;
    if (/B[ẢA]O\s*M[ẬA]T\s*:\s*S[ẠA]CH/i.test(head)) return { clean: true, count: 0, high: 0 };
    const m = head.match(/B[ẢA]O\s*M[ẬA]T\s*:\s*(\d+)/i);
    if (m) return { clean: +m[1] === 0, count: +m[1], high };
    return { clean: false, count: items || null, high };
  }
  function reviewConfig(c) {
    const r = c && typeof c === 'object' && c.review && typeof c.review === 'object' ? c.review : {};
    const bool = (v, d) => (v === undefined || v === null || v === '' ? d : v === true || /^(true|yes|on|1)$/i.test(String(v)));
    return { enabled: bool(r.enabled, true), scope: cleanScope(r.scope), ai: bool(r.ai, true), security: r.security === undefined || r.security === null || r.security === '' ? null : bool(r.security, false), aiBlock: bool(r.ai_block !== undefined ? r.ai_block : r.aiBlock, false), maxFileLines: Number(r.max_file_lines || r.maxFileLines) || 3000 };
  }
  /** Mô tả ngắn (≤139 ký tự) cho commit status. */
  function statusLine(g, ai, sec) {
    const parts = [];
    parts.push(g.block ? `${g.block} lỗi chặn` : 'Không lỗi chặn');
    if (g.warn) parts.push(`${g.warn} cảnh báo`);
    if (ai === 'pass') parts.push('AI duyệt: đạt'); else if (ai === 'fail') parts.push('AI duyệt: chưa đạt');
    if (sec) parts.push(sec.clean ? 'Bảo mật: sạch' : `Bảo mật: ${sec.count === null ? 'có ghi chú' : sec.count + ' vấn đề'}`);
    return parts.join(' · ').slice(0, 139);
  }
  /** Bình luận PR (markdown) tóm tắt kết quả kiểm định. */
  function commentMd({ g, ai, aiText, ok, sec, secText, secModel }) {
    const rows = g.findings.slice(0, 30).map((f) => `- ${f.level === 'block' ? '⛔' : '⚠️'} \`${f.file}${f.line ? ':' + f.line : ''}\` ${f.msg}`);
    return [`### Socin Kiểm định: ${ok ? 'ĐẠT ✅' : 'CHƯA ĐẠT ⛔'}`, '', statusLine(g, ai, sec), '', ...(rows.length ? rows : ['Không thấy vấn đề trong diff.']),
      ...(aiText ? ['', '<details><summary>Ý kiến AI duyệt</summary>', '', String(aiText).slice(0, 6000), '', '</details>'] : []),
      ...(secText ? ['', `<details><summary>Rà bảo mật (${String(secModel || 'Gemini')})</summary>`, '', String(secText).slice(0, 6000), '', '</details>'] : []), '', '_Socin CI · Kiểm định tự động, chỉ đọc. Merge vẫn do người bấm._'].join('\n');
  }

  return { LIMITS, cleanScope, inScope, outOfScope, scopeText, scopeRule, cleanTasks, overlaps, stripSql, readOnlySql, pgEnv, maskUrl, cleanDb, isSecretFile, parseDiff, fromGithubFiles, guard, reviewPrompt, parseVerdict, securityPrompt, parseSecurity, reviewConfig, statusLine, commentMd };
});
