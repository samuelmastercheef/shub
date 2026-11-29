// Luật an toàn của tiện ích Socin trên trình duyệt. Thuần (không gọi API trình duyệt) để chạy được cả trong tiện ích lẫn test Node.
// - Trang chỉ đọc: Facebook, Messenger, Instagram, Threads, LinkedIn, Zalo... cấm bot tự thao tác (điều khoản, dễ khoá nick):
//   Socin chỉ đọc và soạn sẵn; người dùng tự bấm đăng ("Chép + mở").
// - Thao tác rủi ro (gửi form, đăng, mua, thanh toán, xoá, chuyển tiền, đăng ký...) luôn hỏi trước.
// - Ô mật khẩu, thẻ, mã OTP: không đọc giá trị, không điền. Ngoại lệ duy nhất: mã xác minh Socin lấy từ mail của chính người dùng
//   cho đúng trang đang đăng ký (lệnh fill_code, mã không đưa cho AI).
// - CAPTCHA: không bấm, không gõ, không giải, không gọi dịch vụ giải thuê. Socin dừng lại để người dùng tự làm (wait_for_user).
// - Hồ sơ tự điền: nhận diện ô form (họ tên, email, SĐT, địa chỉ...) để điền từ hồ sơ người dùng soạn sẵn.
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
  const READ_TOOLS = new Set(['read_page', 'get_text', 'find', 'extract_tables', 'extract_list', 'screenshot', 'tabs_list', 'wait', 'scroll', 'save_data', 'draft_for_manual_post', 'wait_for_user', 'get_verification_email']);
  /** Lệnh đổi trang hiện tại (bấm, gõ, điền, phím). */
  const ACT_TOOLS = new Set(['click', 'type', 'fill_form', 'press_key', 'fill_profile', 'fill_code']);
  /** Lệnh mở/chuyển trang (không đổi dữ liệu trên trang). */
  const NAV_TOOLS = new Set(['navigate', 'tab_open', 'tab_switch', 'open_verification_link']);

  const RISK_WORDS = [
    ['thanh toan', 'Thanh toán'], ['checkout', 'Thanh toán'], ['pay', 'Thanh toán'], ['dat hang', 'Đặt hàng'], ['dat mua', 'Đặt hàng'], ['mua ngay', 'Mua'], ['mua hang', 'Mua'], ['mua luon', 'Mua'], ['buy', 'Mua'], ['purchase', 'Mua'], ['place order', 'Đặt hàng'], ['order', 'Đặt hàng'],
    ['chuyen tien', 'Chuyển tiền'], ['chuyen khoan', 'Chuyển tiền'], ['transfer', 'Chuyển tiền'], ['rut tien', 'Rút tiền'], ['withdraw', 'Rút tiền'], ['nap tien', 'Nạp tiền'], ['deposit', 'Nạp tiền'],
    ['xoa', 'Xoá'], ['delete', 'Xoá'], ['remove', 'Xoá'], ['go bo', 'Xoá'], ['huy don', 'Huỷ'], ['huy dang ky', 'Huỷ'], ['unsubscribe', 'Huỷ'], ['cancel order', 'Huỷ'],
    ['dang bai', 'Đăng'], ['dang tin', 'Đăng'], ['dang len', 'Đăng'], ['post', 'Đăng'], ['publish', 'Đăng'], ['xuat ban', 'Đăng'], ['chia se', 'Chia sẻ'], ['share', 'Chia sẻ'], ['binh luan', 'Bình luận'], ['comment', 'Bình luận'], ['tweet', 'Đăng'],
    ['gui', 'Gửi'], ['send', 'Gửi'], ['submit', 'Gửi'], ['nop', 'Gửi'], ['xac nhan', 'Xác nhận'], ['confirm', 'Xác nhận'], ['dong y', 'Đồng ý'], ['agree', 'Đồng ý'], ['accept', 'Đồng ý'],
    ['dang ky', 'Đăng ký'], ['sign up', 'Đăng ký'], ['tao tai khoan', 'Đăng ký'], ['create account', 'Đăng ký'], ['create an account', 'Đăng ký'], ['register', 'Đăng ký'], ['subscribe', 'Đăng ký'], ['ket ban', 'Kết bạn'], ['follow', 'Theo dõi'], ['theo doi', 'Theo dõi'],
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
    if (tool === 'open_verification_link') return { allow: true, ask: mode === 'ask_all', label: 'Mở link xác nhận trong mail' };
    if (READ_TOOLS.has(tool) || tool === 'tab_switch') return { allow: true, ask: false };
    if (!ACT_TOOLS.has(tool)) return { allow: false, reason: `Không có lệnh "${tool}".` };
    if (mode === 'read_only') return { allow: false, reason: 'Đang ở chế độ Chỉ đọc: Socin chỉ đọc trang, không bấm hay gõ. Đổi chế độ ở dưới khung chat nếu muốn cho thao tác.' };
    const ro = readOnlySite(url, readOnlyExtra);
    if (ro) return { allow: false, readOnly: true, reason: `${ro.name} chỉ cho Socin đọc và soạn sẵn. ${ro.why} Hãy dùng draft_for_manual_post để soạn nội dung và để người dùng tự bấm đăng.` };
    if (el && el.captcha && tool !== 'press_key') return { allow: false, captcha: true, reason: 'Đây là CAPTCHA: Socin không bấm, không gõ, không giải. Gọi wait_for_user để người dùng tự làm rồi chạy tiếp.' };
    if (tool === 'fill_code') {
      if (!input.hasCode) return { allow: false, reason: 'Chưa có mã xác minh cho trang này. Gọi get_verification_email trước.' };
      if (el && (el.secret || el.captcha)) return { allow: false, reason: 'Ô này không phải ô mã xác minh (mật khẩu, thẻ hoặc CAPTCHA): Socin không điền.' };
      return { allow: true, ask: mode === 'ask_all', label: 'Điền mã xác minh từ mail', reason: el && el.name ? `"${String(el.name).slice(0, 80)}"` : '' };
    }
    if (tool === 'fill_profile') return { allow: true, ask: true, label: 'Điền hồ sơ của bạn', reason: '' };
    if (el && el.sensitive && (tool === 'type' || tool === 'fill_form')) return { allow: false, reason: 'Đây là ô mật khẩu, thẻ hoặc mã OTP: Socin không đọc và không điền. Mật khẩu: nhờ người dùng tự gõ hoặc dùng gợi ý mật khẩu mạnh của trình duyệt. Mã OTP từ mail: dùng get_verification_email rồi fill_code.' };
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

  /** Ô bí mật không phải mã xác minh: mật khẩu, thẻ, CVV, PIN, cụm từ khôi phục. */
  function isSecret(d) {
    if (!d) return false;
    if (String(d.type || '').toLowerCase() === 'password') return true;
    const ac = String(d.autocomplete || '').toLowerCase();
    if (/(^|\s)(cc-number|cc-csc|cc-exp|cc-exp-month|cc-exp-year|current-password|new-password)(\s|$)/.test(ac)) return true;
    const s = norm([d.name, d.id, d.label].join(' ')).replace(/[_\-.]+/g, ' ');
    return /\b(password|passwd|mat khau|cvv|cvc|csc|ma pin|pin code|card ?number|so the|seed|private key|khoa rieng)\b/.test(s);
  }
  /** Ô nhập mã xác minh gửi qua mail/SMS (OTP), không phải mật khẩu hay thẻ. */
  function isCodeField(d) {
    if (!d || isSecret(d)) return false;
    if (/(^|\s)one-time-code(\s|$)/.test(String(d.autocomplete || '').toLowerCase())) return true;
    const s = norm(splitCamel([d.name, d.id, d.label, d.placeholder].join(' '))).replace(/[_\-.]+/g, ' ');
    return /\b(otp|one time|verification|verify|confirmation code|code|ma xac (minh|nhan|thuc)|ma kich hoat|ma otp)\b/.test(s) && !/\b(captcha|coupon|promo|voucher|referral|gioi thieu|zip|postal|buu chinh|country code|ma vung)\b/.test(s);
  }

  // ---------- CAPTCHA ----------
  const CAPTCHA_SRC = /(recaptcha|hcaptcha|challenges\.cloudflare\.com|turnstile|arkoselabs|funcaptcha|geetest|captcha)/i;
  /** Phần tử là CAPTCHA (hoặc nằm trong khung CAPTCHA): { name, id, label, cls, src, inCaptcha } */
  function isCaptcha(d) {
    if (!d) return false;
    if (d.inCaptcha) return true;
    if (d.src && CAPTCHA_SRC.test(String(d.src))) return true;
    const s = norm([d.name, d.id, d.label, d.cls, d.placeholder].join(' ')).replace(/[_\-.'’]+/g, ' ');
    return /\b(captcha|recaptcha|hcaptcha|turnstile|i ?m not a robot|toi khong phai (la )?nguoi may|xac minh ban la con nguoi|verify you are human)\b/.test(s);
  }

  // ---------- hồ sơ tự điền ----------
  /** Các mục của hồ sơ, theo thứ tự hiện trong Cài đặt. */
  const PROFILE_FIELDS = [
    ['fullName', 'Họ và tên'], ['lastName', 'Họ'], ['firstName', 'Tên'], ['email', 'Email'], ['phone', 'Số điện thoại'],
    ['birthday', 'Ngày sinh (YYYY-MM-DD)'], ['gender', 'Giới tính'], ['username', 'Tên đăng nhập muốn dùng'],
    ['address', 'Địa chỉ'], ['city', 'Tỉnh/Thành phố'], ['state', 'Bang/Vùng (nước ngoài)'], ['zip', 'Mã bưu chính'], ['country', 'Quốc gia'],
    ['company', 'Công ty'], ['jobTitle', 'Chức danh'], ['website', 'Website'],
  ];
  const PROFILE_KEYS = new Set(PROFILE_FIELDS.map((f) => f[0]));
  const splitCamel = (s) => String(s || '').replace(/([a-z])([A-Z])/g, '$1 $2');
  const AC_MAP = { name: 'fullName', 'given-name': 'firstName', 'family-name': 'lastName', 'additional-name': '', email: 'email', tel: 'phone', 'tel-national': 'phone', 'tel-local': 'phone', bday: 'birthday', 'bday-day': 'bdayDay', 'bday-month': 'bdayMonth', 'bday-year': 'bdayYear', sex: 'gender', 'street-address': 'address', 'address-line1': 'address', 'address-level2': 'city', 'address-level1': 'state', 'postal-code': 'zip', country: 'country', 'country-name': 'country', organization: 'company', 'organization-title': 'jobTitle', url: 'website', username: 'username', nickname: 'username' };
  /**
   * Ô form này ứng với mục nào của hồ sơ. d: { tag, type, autocomplete, name, id, label, placeholder }.
   * Trả khoá trong PROFILE_FIELDS, hoặc bdayDay/bdayMonth/bdayYear, hoặc '' (không điền).
   */
  function classifyField(d) {
    if (!d) return '';
    const type = String(d.type || '').toLowerCase();
    if (['password', 'hidden', 'submit', 'button', 'reset', 'image', 'file', 'search', 'range', 'color', 'checkbox'].includes(type)) return '';
    if (isSecret(d) || isCaptcha(d)) return '';
    const s = ' ' + norm(splitCamel([d.name, d.id, d.label, d.placeholder].join(' '))).replace(/[_\-.\[\]()/:*]+/g, ' ').replace(/\s+/g, ' ') + ' ';
    if (/\b(captcha|coupon|promo|voucher|referral|ma gioi thieu|nguoi gioi thieu|search|tim kiem|otp|verification code|ma xac (minh|nhan|thuc)|message|tin nhan|ghi chu|comment|note)\b/.test(s)) return '';
    const acs = String(d.autocomplete || '').toLowerCase().split(/\s+/).filter((x) => x && !/^(section-|shipping|billing|home|work|mobile|fax|pager|on|off)/.test(x));
    for (const a of acs) if (a in AC_MAP) return AC_MAP[a];
    if (type === 'email') return 'email';
    if (type === 'tel') return 'phone';
    if (type === 'url') return 'website';
    const has = (re) => re.test(s);
    if (has(/\b(e ?mail|thu dien tu)\b/)) return 'email';
    if (has(/\b(phone|mobile|telephone|tel|so dien thoai|dien thoai|sdt|di dong|so dt)\b/)) return 'phone';
    if (has(/\b(birth|dob|ngay sinh|sinh nhat|birthday|bday)\b/) || type === 'date' && has(/\b(sinh|birth)\b/)) {
      if (has(/\b(month|thang|mm)\b/)) return 'bdayMonth';
      if (has(/\b(year|yyyy|yy)\b/) || has(/\bnam sinh\b/)) return 'bdayYear';
      if (has(/\b(day|dd)\b/)) return 'bdayDay';
      return 'birthday';
    }
    if (has(/\b(gender|sex|gioi tinh)\b/)) return 'gender';
    if (has(/\b(user ?name|login|ten dang nhap|tai khoan|nick ?name|user id|handle|screen name)\b/)) return 'username';
    if (has(/\b(company|organi[sz]ation|cong ty|doanh nghiep|business name|ten cua hang|employer)\b/)) return 'company';
    if (has(/\b(job ?title|position|chuc vu|chuc danh|occupation|nghe nghiep)\b/)) return 'jobTitle';
    if (has(/\b(website|homepage|trang web|web site)\b/)) return 'website';
    if (has(/\b(full ?name|ho va ten|ho ten|ten day du|your name|ho va ten day du)\b/)) return 'fullName';
    if (has(/\b(last ?name|family ?name|surname|lname|ho)\b/)) return 'lastName';
    if (has(/\b(first ?name|given ?name|fname|ten)\b/)) return 'firstName';
    if (has(/\b(zip|postal|post ?code|postcode|ma buu chinh|buu chinh)\b/)) return 'zip';
    if (has(/\b(country|quoc gia|nation)\b/)) return 'country';
    if (has(/\b(address ?(line)? ?2|apt|suite|apartment)\b/)) return '';
    if (has(/\b(address|dia chi|street|so nha)\b/)) return 'address';
    if (has(/\b(city|town|thanh pho|tinh thanh|tinh tp|tinh)\b/)) return 'city';
    if (has(/\b(state|province|region)\b/)) return 'state';
    if (has(/\bname\b/)) return 'fullName';
    return '';
  }
  /** Bổ sung các mục suy ra được: họ tên đầy đủ ↔ họ + tên (kiểu Việt: họ trước, tên là chữ cuối), ngày/tháng/năm sinh. */
  function expandProfile(p) {
    const o = {};
    for (const k of PROFILE_KEYS) o[k] = String((p && p[k]) || '').trim().slice(0, 200);
    if (!o.fullName && (o.lastName || o.firstName)) o.fullName = [o.lastName, o.firstName].filter(Boolean).join(' ');
    if (o.fullName && (!o.firstName || !o.lastName)) {
      const w = o.fullName.split(/\s+/);
      if (!o.firstName) o.firstName = w.length > 1 ? w[w.length - 1] : w[0];
      if (!o.lastName) o.lastName = w.length > 1 ? w.slice(0, -1).join(' ') : '';
    }
    const m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(o.birthday);
    if (m) { o.bdayYear = m[1]; o.bdayMonth = String(Number(m[2])); o.bdayDay = String(Number(m[3])); o.birthday = `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`; }
    else o.bdayYear = o.bdayMonth = o.bdayDay = '';
    return o;
  }
  const GENDER = { nam: ['nam', 'male', 'man', 'm', 'mr', 'ong', 'anh', 'boy'], nu: ['nu', 'female', 'woman', 'f', 'ms', 'mrs', 'ba', 'chi', 'girl'], khac: ['khac', 'other', 'non binary', 'nonbinary', 'prefer not to say', 'khong muon tiet lo'] };
  const genderKey = (v) => { const n = norm(v); for (const [k, list] of Object.entries(GENDER)) if (list.includes(n)) return k; return ''; };
  const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
  const COUNTRY_VN = ['viet nam', 'vietnam', 'vn', 'vnm', 'viet nam vn', 'socialist republic of vietnam'];
  /**
   * Chọn lựa chọn hợp với giá trị hồ sơ trong một ô chọn/nhóm radio. options: [{ value, text }]. Trả chỉ số hoặc -1.
   */
  function matchOption(key, value, options) {
    const v = norm(value); if (!v || !Array.isArray(options)) return -1;
    const opts = options.map((o) => ({ v: norm(o.value), t: norm(o.text) }));
    const find = (fn) => opts.findIndex(fn);
    if (key === 'gender') { const g = genderKey(value) || v; return find((o) => genderKey(o.t) === g || genderKey(o.v) === g); }
    if (key === 'bdayMonth') {
      const n = Number(v); const mon = MONTHS[n - 1];
      return find((o) => Number(o.v) === n || Number(o.t) === n || o.t === 'thang ' + n || o.t === 'thg ' + n || (mon && (o.t.startsWith(mon) || o.v.startsWith(mon))));
    }
    if (key === 'bdayDay' || key === 'bdayYear') { const n = Number(v); return find((o) => Number(o.v) === n || Number(o.t) === n); }
    let i = find((o) => o.t === v || o.v === v);
    if (i >= 0) return i;
    if (key === 'country' && COUNTRY_VN.includes(v)) { i = find((o) => COUNTRY_VN.includes(o.t) || COUNTRY_VN.includes(o.v)); if (i >= 0) return i; }
    if (v.length >= 3) { i = find((o) => o.t && (o.t.includes(v) || (o.t.length >= 4 && v.includes(o.t)))); if (i >= 0) return i; }
    return -1;
  }

  // ---------- tên miền ----------
  const SLD = new Set(['com.vn', 'net.vn', 'org.vn', 'edu.vn', 'gov.vn', 'biz.vn', 'info.vn', 'name.vn', 'pro.vn', 'health.vn', 'co.uk', 'org.uk', 'ac.uk', 'com.au', 'net.au', 'co.jp', 'ne.jp', 'or.jp', 'co.kr', 'com.br', 'com.cn', 'com.sg', 'com.my', 'com.ph', 'co.th', 'co.id', 'co.in', 'com.tw', 'com.hk', 'co.nz', 'com.mx', 'com.tr']);
  /** Tên miền gốc để khớp mail: app.notion.so → notion.so, shop.abc.com.vn → abc.com.vn. */
  function siteDomain(host) {
    const h = String(host || '').toLowerCase().replace(/\.$/, '');
    if (!h || /^\d+\.\d+\.\d+\.\d+$/.test(h) || !h.includes('.')) return h;
    const p = h.split('.');
    const last2 = p.slice(-2).join('.');
    return SLD.has(last2) && p.length >= 3 ? p.slice(-3).join('.') : last2;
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

  return { norm, READONLY_SITES, READ_TOOLS, ACT_TOOLS, NAV_TOOLS, MODES, cleanMode, hostOf, originOf, patternOf, matchHost, canTouch, readOnlySite, judge, wordHit, isSensitive, isSecret, isCodeField, isCaptcha, CAPTCHA_SRC, PROFILE_FIELDS, PROFILE_KEYS, classifyField, expandProfile, matchOption, genderKey, siteDomain, toCsv, cleanTable };
});
