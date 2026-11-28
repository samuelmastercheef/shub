// Luật an toàn của tiện ích Socin trên trình duyệt. Thuần (không gọi API trình duyệt) để chạy được cả trong tiện ích lẫn test Node.
// - Trang chỉ đọc: Facebook, Messenger, Instagram, Threads, LinkedIn, Zalo... cấm bot tự thao tác (điều khoản, dễ khoá nick):
//   Socin chỉ đọc và soạn sẵn; người dùng tự bấm đăng ("Chép + mở").
// - Thao tác rủi ro (gửi form, đăng, mua, thanh toán, xoá, chuyển tiền, đăng ký...) luôn hỏi trước.
// - Ô mật khẩu, thẻ, mã OTP: không đọc giá trị, không điền.
(function (root, factory) {
  const m = factory();
  if (typeof module === 'object' && module.exports) module.exports = m; else root.SocinPolicy = m;
})(typeof self !== 'undefined' ? self : this, function () {
  const norm = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/gi, 'd').toLowerCase().replace(/\s+/g, ' ').trim();

  /** Trang cấm bot tự thao tác. Không gỡ được trong cài đặt; người dùng chỉ thêm được trang khác. */
  const READONLY_SITES = [
    { host: 'facebook.com', name: 'Facebook', why: 'Điều khoản Meta cấm công cụ tự động bấm, đăng, nhắn thay người; nick và nhóm dễ bị khoá.' },
    { host: 'fb.com', name: 'Facebook', why: 'Điều khoản Meta cấm công cụ tự động thao tác.' },
    { host: 'messenger.com', name: 'Messenger', why: 'Điều khoản Meta cấm tự động nhắn tin thay người.' },
    { host: 'instagram.com', name: 'Instagram', why: 'Điều khoản Meta cấm công cụ tự động thao tác.' },
    { host: 'threads.net', name: 'Threads', why: 'Điều khoản Meta cấm công cụ tự động thao tác (đăng Threads qua Socin bằng API chính thức).' },
    { host: 'threads.com', name: 'Threads', why: 'Điều khoản Meta cấm công cụ tự động thao tác (đăng Threads qua Socin bằng API chính thức).' },
    { host: 'linkedin.com', name: 'LinkedIn', why: 'Điều khoản LinkedIn cấm bot và tiện ích tự động thao tác.' },
    { host: 'zalo.me', name: 'Zalo', why: 'Zalo cấm tự động nhắn tin, kết bạn bằng tài khoản cá nhân.' },
  ];
  /** Trang trình duyệt không cho tiện ích chạm vào. */
  const BLOCKED_SCHEMES = /^(chrome|edge|about|brave|opera|vivaldi|chrome-extension|moz-extension|devtools|view-source|file|data|javascript):/i;
  const STORE_HOSTS = ['chromewebstore.google.com', 'chrome.google.com', 'microsoftedge.microsoft.com'];

  function hostOf(url) { try { const u = new URL(url); return u.protocol === 'http:' || u.protocol === 'https:' ? u.hostname.toLowerCase() : ''; } catch { return ''; } }
  function originOf(url) { try { const u = new URL(url); return u.protocol === 'http:' || u.protocol === 'https:' ? u.origin : ''; } catch { return ''; } }
  /** Mẫu xin quyền cho một trang: https://shop.vn/* */
  const patternOf = (url) => { const o = originOf(url); return o ? o + '/*' : ''; };
  const matchHost = (host, rule) => { const r = String(rule || '').toLowerCase().replace(/^\*?\.?/, '').replace(/^https?:\/\//, '').replace(/\/.*$/, ''); return !!r && (host === r || host.endsWith('.' + r)); };

  /** Trang có được tiện ích chạm vào không: { ok, why } */
  function canTouch(url) {
    if (!url) return { ok: false, why: 'Chưa có trang nào đang mở.' };
    if (BLOCKED_SCHEMES.test(url)) return { ok: false, why: 'Trình duyệt không cho tiện ích đọc hay thao tác trang nội bộ (chrome://, trang tiện ích, file trên máy).' };
    const h = hostOf(url);
    if (!h) return { ok: false, why: 'Chỉ làm việc với trang http/https.' };
    if (STORE_HOSTS.includes(h)) return { ok: false, why: 'Cửa hàng tiện ích không cho tiện ích khác thao tác.' };
    return { ok: true };
  }
  /** Trang chỉ đọc (danh sách có sẵn + trang người dùng thêm): trả rule hoặc null. */
  function readOnlySite(url, extra = []) {
    const h = hostOf(url); if (!h) return null;
    const hit = READONLY_SITES.find((s) => matchHost(h, s.host));
    if (hit) return hit;
    const mine = (extra || []).find((s) => matchHost(h, s));
    return mine ? { host: String(mine), name: String(mine), why: 'Bạn đã đặt trang này ở chế độ chỉ đọc.' } : null;
  }

  // ---------- thao tác ----------
  /** Lệnh chỉ đọc (không đổi gì trên trang). */
  const READ_TOOLS = new Set(['read_page', 'get_text', 'find', 'extract_tables', 'extract_list', 'screenshot', 'tabs_list', 'wait', 'scroll', 'save_data', 'draft_for_manual_post']);
  /** Lệnh đổi trang hiện tại (bấm, gõ, điền, phím). */
  const ACT_TOOLS = new Set(['click', 'type', 'fill_form', 'press_key']);
  /** Lệnh mở/chuyển trang (không đổi dữ liệu trên trang). */
  const NAV_TOOLS = new Set(['navigate', 'tab_open', 'tab_switch']);

  const RISK_WORDS = [
    ['thanh toan', 'Thanh toán'], ['checkout', 'Thanh toán'], ['pay', 'Thanh toán'], ['dat hang', 'Đặt hàng'], ['dat mua', 'Đặt hàng'], ['mua ngay', 'Mua'], ['mua hang', 'Mua'], ['mua luon', 'Mua'], ['buy', 'Mua'], ['purchase', 'Mua'], ['place order', 'Đặt hàng'], ['order', 'Đặt hàng'],
    ['chuyen tien', 'Chuyển tiền'], ['chuyen khoan', 'Chuyển tiền'], ['transfer', 'Chuyển tiền'], ['rut tien', 'Rút tiền'], ['withdraw', 'Rút tiền'], ['nap tien', 'Nạp tiền'], ['deposit', 'Nạp tiền'],
    ['xoa', 'Xoá'], ['delete', 'Xoá'], ['remove', 'Xoá'], ['go bo', 'Xoá'], ['huy don', 'Huỷ'], ['huy dang ky', 'Huỷ'], ['unsubscribe', 'Huỷ'], ['cancel order', 'Huỷ'],
    ['dang bai', 'Đăng'], ['dang tin', 'Đăng'], ['dang len', 'Đăng'], ['post', 'Đăng'], ['publish', 'Đăng'], ['xuat ban', 'Đăng'], ['chia se', 'Chia sẻ'], ['share', 'Chia sẻ'], ['binh luan', 'Bình luận'], ['comment', 'Bình luận'], ['tweet', 'Đăng'],
    ['gui', 'Gửi'], ['send', 'Gửi'], ['submit', 'Gửi'], ['nop', 'Gửi'], ['xac nhan', 'Xác nhận'], ['confirm', 'Xác nhận'], ['dong y', 'Đồng ý'], ['agree', 'Đồng ý'], ['accept', 'Đồng ý'],
    ['dang ky', 'Đăng ký'], ['sign up', 'Đăng ký'], ['register', 'Đăng ký'], ['subscribe', 'Đăng ký'], ['ket ban', 'Kết bạn'], ['follow', 'Theo dõi'], ['theo doi', 'Theo dõi'],
  ];
  const wordHit = (text) => {
    const t = ' ' + norm(text).replace(/[^a-z0-9 ]+/g, ' ') + ' ';
    for (const [w, label] of RISK_WORDS) if (t.includes(' ' + w + ' ')) return label;
    return '';
  };

  /**
   * Thao tác có cần hỏi người dùng không.
   * tool: tên lệnh · input: tham số · el: mô tả phần tử từ trang ({ tag, type, role, name, inForm, submits, sensitive })
   * mode: 'ask_risky' (mặc định) | 'ask_all' | 'read_only'
   * Trả { allow, ask, label, reason } — allow=false là chặn hẳn.
   */
  function judge({ tool, input = {}, el = null, url = '', mode = 'ask_risky', readOnlyExtra = [] }) {
    const t = canTouch(url);
    if (!t.ok && tool !== 'tab_open' && tool !== 'navigate' && tool !== 'tabs_list' && tool !== 'tab_switch' && tool !== 'wait' && tool !== 'save_data' && tool !== 'draft_for_manual_post') return { allow: false, reason: t.why };
    if (tool === 'navigate' || tool === 'tab_open') {
      const u = String(input.url || '');
      if (u && u !== 'back' && u !== 'forward' && !/^https?:\/\//i.test(u)) return { allow: false, reason: 'Chỉ mở được địa chỉ http:// hoặc https://.' };
      return { allow: true, ask: mode === 'ask_all', label: 'Mở trang', reason: u };
    }
    if (READ_TOOLS.has(tool) || tool === 'tab_switch') return { allow: true, ask: false };
    if (!ACT_TOOLS.has(tool)) return { allow: false, reason: `Không có lệnh "${tool}".` };
    if (mode === 'read_only') return { allow: false, reason: 'Đang ở chế độ Chỉ đọc: Socin chỉ đọc trang, không bấm hay gõ. Đổi chế độ ở dưới khung chat nếu muốn cho thao tác.' };
    const ro = readOnlySite(url, readOnlyExtra);
    if (ro) return { allow: false, readOnly: true, reason: `${ro.name} chỉ cho Socin đọc và soạn sẵn. ${ro.why} Hãy dùng draft_for_manual_post để soạn nội dung và để người dùng tự bấm đăng.` };
    if (el && el.sensitive && (tool === 'type' || tool === 'fill_form')) return { allow: false, reason: 'Đây là ô mật khẩu, thẻ hoặc mã OTP: Socin không đọc và không điền. Nhờ người dùng tự gõ.' };
    // Thao tác rủi ro
    let label = '';
    if (tool === 'click' && el) {
      label = wordHit([el.name, el.value].join(' '));
      if (!label && el.submits && !el.searchLike) label = 'Gửi form';
    }
    if (tool === 'type' && input.submit && !(el && el.searchLike)) label = 'Gửi form';
    if (tool === 'press_key' && /^enter$/i.test(String(input.key || '')) && el && (el.inForm || el.role === 'textbox' || el.role === 'searchbox')) label = el.searchLike ? '' : 'Gửi form';
    if (label) return { allow: true, ask: true, label, reason: el && el.name ? `"${String(el.name).slice(0, 80)}"` : '' };
    return { allow: true, ask: mode === 'ask_all', label: tool === 'click' ? 'Bấm' : tool === 'press_key' ? 'Bấm phím' : 'Điền', reason: el && el.name ? `"${String(el.name).slice(0, 80)}"` : '' };
  }

  /** Phần tử bí mật: mật khẩu, số thẻ, CVV, OTP, mã PIN. Chạy được trên mô tả thuần { type, autocomplete, name, id, label }. */
  function isSensitive(d) {
    if (!d) return false;
    if (String(d.type || '').toLowerCase() === 'password') return true;
    const ac = String(d.autocomplete || '').toLowerCase();
    if (/(^|\s)(cc-number|cc-csc|cc-exp|cc-exp-month|cc-exp-year|one-time-code|current-password|new-password)(\s|$)/.test(ac)) return true;
    const s = norm([d.name, d.id, d.label].join(' ')).replace(/[_\-.]+/g, ' ');
    return /\b(password|passwd|mat khau|cvv|cvc|csc|otp|ma pin|pin code|card ?number|so the|ma xac thuc|seed|private key|khoa rieng)\b/.test(s);
  }

  // ---------- dữ liệu ----------
  const csvCell = (v) => { const s = v === null || v === undefined ? '' : String(v); return /[",\n\r;]/.test(s) || /^[=+\-@]/.test(s) ? '"' + (/^[=+\-@]/.test(s) ? "'" : '') + s.replace(/"/g, '""') + '"' : s; };
  /** Bảng → CSV (UTF-8, có BOM để Excel đọc đúng tiếng Việt khi tải). Chặn công thức Excel (=, +, -, @). */
  function toCsv(columns, rows) {
    const cols = (columns || []).map(String);
    const lines = [cols.map(csvCell).join(',')];
    for (const r of rows || []) lines.push((Array.isArray(r) ? r : cols.map((c) => (r || {})[c])).map(csvCell).join(','));
    return lines.join('\r\n');
  }
  /** Làm sạch bảng AI đưa: tối đa 50 cột, 5.000 dòng, mỗi ô 2.000 ký tự. */
  function cleanTable(t) {
    const o = t && typeof t === 'object' ? t : {};
    let columns = Array.isArray(o.columns) ? o.columns.map((c) => String(c).slice(0, 120)).slice(0, 50) : [];
    let rows = Array.isArray(o.rows) ? o.rows.slice(0, 5000) : [];
    if (!columns.length && rows.length && rows[0] && typeof rows[0] === 'object' && !Array.isArray(rows[0])) columns = Object.keys(rows[0]).slice(0, 50);
    rows = rows.map((r) => (Array.isArray(r) ? r : columns.map((c) => (r || {})[c])).slice(0, columns.length || 50).map((v) => (v === null || v === undefined ? '' : String(typeof v === 'object' ? JSON.stringify(v) : v).slice(0, 2000))));
    if (!columns.length && rows.length) columns = rows[0].map((_, i) => 'Cột ' + (i + 1));
    return { name: String(o.name || 'Dữ liệu').replace(/[\\/:*?"<>|]+/g, ' ').trim().slice(0, 80) || 'Dữ liệu', columns, rows };
  }

  const MODES = { ask_risky: 'Hỏi trước khi gửi, đăng, mua, xoá', ask_all: 'Hỏi trước mọi thao tác', read_only: 'Chỉ đọc' };
  const cleanMode = (m) => (MODES[m] ? m : 'ask_risky');

  return { norm, READONLY_SITES, READ_TOOLS, ACT_TOOLS, NAV_TOOLS, MODES, cleanMode, hostOf, originOf, patternOf, matchHost, canTouch, readOnlySite, judge, wordHit, isSensitive, toCsv, cleanTable };
});
