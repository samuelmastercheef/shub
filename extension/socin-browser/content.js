// Chạy trong trang (isolated world), tiện ích nạp khi cần bằng chrome.scripting. Đọc trang thành danh sách phần tử có mã [r12],
// bấm, gõ, điền form, cuộn, trích bảng/danh sách, điền hồ sơ, điền mã xác minh từ mail. Không bao giờ đọc giá trị ô mật khẩu, thẻ, OTP.
// Không chạm CAPTCHA: chỉ báo có CAPTCHA để người dùng tự làm. policy.js được nạp trước (window.SocinPolicy).
(() => {
  if (window.__socin && window.__socin.v === 3) return;
  const P = window.SocinPolicy;
  const MARK = 'data-socin-ref';
  const refs = new Map();
  let seq = 0;
  const MAX_SNAPSHOT = 14000;

  const norm = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/gi, 'd').toLowerCase().replace(/\s+/g, ' ').trim();
  const clip = (s, n) => { const t = String(s || '').replace(/\s+/g, ' ').trim(); return t.length > n ? t.slice(0, n - 1) + '…' : t; };

  function refOf(el) {
    let r = el.getAttribute(MARK);
    if (!r || refs.get(r)?.deref() !== el) { r = 'r' + (++seq); el.setAttribute(MARK, r); }
    refs.set(r, new WeakRef(el));
    return r;
  }
  function byRef(r) {
    const id = String(r || '').replace(/^\[|\]$/g, '');
    let el = refs.get(id)?.deref();
    if (!el || !el.isConnected) el = document.querySelector(`[${MARK}="${CSS.escape(id)}"]`);
    if (!el) throw new Error(`Không thấy phần tử ${id} (trang đã đổi?). Gọi read_page để lấy mã mới.`);
    return el;
  }
  function visible(el) {
    if (!(el instanceof Element)) return false;
    const st = getComputedStyle(el);
    if (st.display === 'none' || st.visibility === 'hidden' || st.visibility === 'collapse' || Number(st.opacity) === 0 && el.tagName !== 'INPUT') return false;
    const r = el.getBoundingClientRect();
    if (r.width < 1 && r.height < 1) return !!(el.tagName === 'INPUT' && (el.type === 'checkbox' || el.type === 'radio') && el.labels && el.labels.length);
    return !el.closest('[aria-hidden="true"]');
  }

  // ---------- vai trò + tên ----------
  function roleOf(el) {
    const r = el.getAttribute('role'); if (r) return r.split(' ')[0];
    const t = el.tagName;
    if (t === 'A' && el.hasAttribute('href')) return 'link';
    if (t === 'BUTTON' || t === 'SUMMARY') return 'button';
    if (t === 'SELECT') return el.multiple ? 'listbox' : 'combobox';
    if (t === 'TEXTAREA') return 'textbox';
    if (t === 'INPUT') {
      const ty = (el.type || 'text').toLowerCase();
      if (['button', 'submit', 'reset', 'image'].includes(ty)) return 'button';
      if (ty === 'checkbox') return 'checkbox';
      if (ty === 'radio') return 'radio';
      if (ty === 'range') return 'slider';
      if (ty === 'file') return 'file';
      if (ty === 'hidden') return '';
      if (ty === 'search') return 'searchbox';
      if (ty === 'password') return 'password';
      return 'textbox';
    }
    if (el.isContentEditable && (!el.parentElement || !el.parentElement.isContentEditable)) return 'textbox';
    if (/^H[1-6]$/.test(t)) return 'heading';
    if (t === 'IMG' && el.alt) return 'img';
    return '';
  }
  const INTERACTIVE = new Set(['link', 'button', 'combobox', 'listbox', 'textbox', 'searchbox', 'checkbox', 'radio', 'slider', 'file', 'password', 'switch', 'tab', 'menuitem', 'menuitemcheckbox', 'menuitemradio', 'option', 'spinbutton']);
  function labelText(el) {
    if (el.labels && el.labels.length) return [...el.labels].map((l) => { const c = l.cloneNode(true); c.querySelectorAll('input,select,textarea,button,option').forEach((x) => x.remove()); return c.textContent; }).join(' ');
    const lb = el.getAttribute('aria-labelledby');
    if (lb) return lb.split(/\s+/).map((id) => document.getElementById(id)?.innerText || '').join(' ');
    return '';
  }
  function nameOf(el) {
    const a = el.getAttribute('aria-label'); if (a) return clip(a, 100);
    const l = labelText(el); if (l.trim()) return clip(l, 100);
    const t = el.tagName;
    if (t === 'INPUT' && ['button', 'submit', 'reset'].includes(el.type)) return clip(el.value || el.type, 100);
    if (t === 'INPUT' && el.type === 'image') return clip(el.alt || 'image', 100);
    if (t === 'INPUT' || t === 'TEXTAREA' || t === 'SELECT') return clip(el.placeholder || el.getAttribute('name') || el.title || '', 100);
    if (t === 'IMG') return clip(el.alt, 100);
    const txt = clip(el.innerText || el.textContent, 100);
    if (txt) return txt;
    const img = el.querySelector && el.querySelector('img[alt]'); if (img) return clip(img.alt, 100);
    return clip(el.title || '', 100);
  }
  function sensitive(el) {
    if (el.tagName !== 'INPUT' && el.tagName !== 'TEXTAREA') return false;
    const d = { type: el.type, autocomplete: el.getAttribute('autocomplete'), name: el.getAttribute('name'), id: el.id, label: labelText(el) || el.placeholder || el.getAttribute('aria-label') || '' };
    if (String(d.type || '').toLowerCase() === 'password') return true;
    const ac = String(d.autocomplete || '').toLowerCase();
    if (/(^|\s)(cc-number|cc-csc|cc-exp|cc-exp-month|cc-exp-year|one-time-code|current-password|new-password)(\s|$)/.test(ac)) return true;
    return /\b(password|passwd|mat khau|cvv|cvc|csc|otp|ma pin|pin code|card ?number|so the|ma xac thuc|seed|private key|khoa rieng)\b/.test(norm([d.name, d.id, d.label].join(' ')).replace(/[_\-.]+/g, ' '));
  }
  function valueOf(el, role) {
    if (sensitive(el)) return null;
    if (role === 'checkbox' || role === 'radio' || role === 'switch') return el.checked !== undefined ? (el.checked ? '☑' : '☐') : (el.getAttribute('aria-checked') === 'true' ? '☑' : '☐');
    if (el.tagName === 'SELECT') return clip([...el.selectedOptions].map((o) => o.text).join(', '), 80);
    if (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA') return el.value ? clip(el.value, 120) : '';
    if (el.isContentEditable) return clip(el.innerText, 120);
    return '';
  }
  const absUrl = (h) => { try { return new URL(h, location.href).href; } catch { return ''; } };
  const shortUrl = (h) => { const a = absUrl(h); if (!a) return ''; try { const u = new URL(a); return u.origin === location.origin ? (u.pathname + u.search).slice(0, 80) : a.slice(0, 100); } catch { return a.slice(0, 100); } };

  function line(el) {
    const role = roleOf(el);
    if (!role) return '';
    const r = refOf(el);
    const name = nameOf(el);
    if (isCaptchaEl(el)) return `[${r}] ${role} "${name}" (CAPTCHA: Socin không chạm, người dùng tự làm)`;
    if (P && el.tagName === 'INPUT' && P.isCodeField(fieldDesc(el))) return `[${r}] textbox "${name}" (ô mã xác minh: dùng get_verification_email rồi fill_code)`;
    if (role === 'password' || sensitive(el)) return `[${r}] ${role === 'password' ? 'password' : 'textbox'} "${name}" (ô bí mật: Socin không đọc, không điền)`;
    let s = `[${r}] ${role}${name ? ` "${name.replace(/"/g, "'")}"` : ''}`;
    const v = valueOf(el, role);
    if (role === 'checkbox' || role === 'radio' || role === 'switch') s += ' ' + v;
    else if (v) s += ` = "${v.replace(/"/g, "'")}"`;
    if (role === 'link') { const u = shortUrl(el.getAttribute('href')); if (u && !u.startsWith('javascript')) s += ` → ${u}`; }
    if (el.tagName === 'SELECT') { const o = [...el.options].slice(0, 12).map((x) => clip(x.text, 30)); s += ` lựa chọn: ${o.join(' | ')}${el.options.length > 12 ? ` …(+${el.options.length - 12})` : ''}`; }
    if (el.disabled || el.getAttribute('aria-disabled') === 'true') s += ' (tắt)';
    if (el.required) s += ' (bắt buộc)';
    return s;
  }

  /** Đọc trang: mode 'interactive' (chỉ phần tử bấm/gõ được + tiêu đề) hoặc 'all' (kèm đoạn chữ). */
  function readPage({ mode = 'all' } = {}) {
    const out = [];
    let len = 0, cut = false;
    const push = (s) => { if (!s) return; if (len + s.length > MAX_SNAPSHOT) { cut = true; return; } out.push(s); len += s.length + 1; };
    const walker = document.createTreeWalker(document.body || document.documentElement, NodeFilter.SHOW_ELEMENT, {
      acceptNode(n) {
        if (['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'SVG', 'svg', 'IFRAME', 'CANVAS'].includes(n.tagName)) return NodeFilter.FILTER_REJECT;
        if (n.id === 'socin-overlay') return NodeFilter.FILTER_REJECT;
        return NodeFilter.FILTER_ACCEPT;
      },
    });
    const seenText = new Set();
    let n;
    while ((n = walker.nextNode()) && !cut) {
      const role = roleOf(n);
      if (INTERACTIVE.has(role)) { if (visible(n)) push(line(n)); continue; }
      if (role === 'heading') { if (visible(n)) { const lv = Number((n.tagName.match(/\d/) || [n.getAttribute('aria-level') || 2])[0]); push(`${'#'.repeat(Math.min(lv, 4))} ${clip(n.innerText, 160)}`); } continue; }
      if (mode !== 'all') continue;
      if (['P', 'LI', 'TD', 'TH', 'DT', 'DD', 'BLOCKQUOTE', 'FIGCAPTION', 'LABEL', 'SPAN', 'DIV', 'PRE'].includes(n.tagName)) {
        // chỉ lấy chữ nằm trực tiếp trong phần tử (tránh lặp chữ của con)
        let own = '';
        for (const c of n.childNodes) if (c.nodeType === 3) own += c.nodeValue;
        own = clip(own, 300);
        if (own.length >= 2 && !seenText.has(own) && visible(n)) { seenText.add(own); push(own); }
      }
    }
    const cap = captchaOnPage();
    const head = `Trang: ${clip(document.title, 120)}\nĐịa chỉ: ${location.href.slice(0, 300)}\nCuộn: ${Math.round(scrollY)}/${Math.max(0, document.documentElement.scrollHeight - innerHeight)}px${cap ? `\n⚠️ Trang có ${cap}: Socin không bấm, không giải. Gọi wait_for_user để người dùng tự làm, rồi đọc lại trang.` : ''}`;
    return `${head}\n---\n${out.join('\n')}${cut ? '\n…(trang dài, đã cắt bớt; dùng find hoặc get_text để xem phần còn lại)' : ''}`;
  }

  function getText() {
    const main = document.querySelector('main, article, [role="main"]') || document.body;
    const t = (main.innerText || '').replace(/\n{3,}/g, '\n\n').trim();
    return `Trang: ${clip(document.title, 120)}\nĐịa chỉ: ${location.href.slice(0, 300)}\n---\n${t.slice(0, 15000)}${t.length > 15000 ? '\n…(đã cắt bớt)' : ''}`;
  }

  function find({ query }) {
    const q = norm(query); if (!q) throw new Error('Thiếu chữ cần tìm');
    const words = q.split(' ');
    const hits = [];
    for (const el of document.querySelectorAll('a[href],button,input,select,textarea,summary,[role],[contenteditable="true"],h1,h2,h3,h4,label')) {
      if (hits.length >= 25) break;
      if (!visible(el)) continue;
      const target = el.tagName === 'LABEL' && el.control ? el.control : el;
      const hay = norm([nameOf(el), el.getAttribute('placeholder'), el.getAttribute('name'), el.id, el.title].join(' '));
      if (words.every((w) => hay.includes(w))) { const s = line(target) || `${el.tagName.toLowerCase()} "${nameOf(el)}"`; if (!hits.includes(s)) hits.push(s); }
    }
    if (hits.length < 5) {
      // tìm trong chữ thường
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      let t; let k = 0;
      while ((t = walker.nextNode()) && k < 8) { const v = t.nodeValue; if (v && norm(v).includes(q) && t.parentElement && visible(t.parentElement)) { hits.push('chữ: ' + clip(v, 200)); k++; } }
    }
    return hits.length ? hits.join('\n') : `Không thấy "${query}" trên trang.`;
  }

  // ---------- CAPTCHA ----------
  const CAPTCHA_SEL = '.g-recaptcha, .h-captcha, .cf-turnstile, [data-sitekey], [data-hcaptcha-widget-id], iframe[src*="recaptcha"], iframe[src*="hcaptcha"], iframe[src*="challenges.cloudflare.com"], iframe[src*="arkoselabs"], iframe[src*="funcaptcha"], iframe[src*="geetest"], iframe[title*="captcha" i], iframe[title*="reCAPTCHA"]';
  function fieldDesc(el) {
    return { tag: el.tagName, type: el.type || '', autocomplete: el.getAttribute('autocomplete') || '', name: el.getAttribute('name') || '', id: el.id || '', label: labelText(el) || el.getAttribute('aria-label') || '', placeholder: el.getAttribute('placeholder') || '', cls: typeof el.className === 'string' ? el.className : '', src: el.getAttribute('src') || '' };
  }
  function isCaptchaEl(el) {
    if (!el || !el.closest) return false;
    if (el.closest(CAPTCHA_SEL)) return true;
    const d = fieldDesc(el); d.label = d.label || nameOf(el);
    return P ? P.isCaptcha(d) : /captcha/i.test(d.name + d.id + d.cls);
  }
  /** Trang có CAPTCHA đang hiện không: tên loại hoặc ''. */
  function captchaOnPage() {
    for (const n of document.querySelectorAll(CAPTCHA_SEL)) {
      if (!visible(n)) continue;
      const src = (n.getAttribute('src') || '') + ' ' + (typeof n.className === 'string' ? n.className : '');
      return /hcaptcha|h-captcha/i.test(src) ? 'hCaptcha' : /cloudflare|turnstile/i.test(src) ? 'Cloudflare Turnstile' : /recaptcha/i.test(src) ? 'reCAPTCHA' : /arkose|funcaptcha/i.test(src) ? 'Arkose' : /geetest/i.test(src) ? 'GeeTest' : 'CAPTCHA';
    }
    const img = [...document.querySelectorAll('img[src*="captcha" i], img[alt*="captcha" i], input[name*="captcha" i], input[id*="captcha" i]')].find(visible);
    return img ? 'CAPTCHA (ảnh mã)' : '';
  }

  // ---------- mô tả phần tử để xét rủi ro ----------
  function describe({ ref }) {
    const el = ref ? byRef(ref) : document.activeElement;
    if (!el || el === document.body) return { tag: 'body', role: '', name: '', inForm: false, submits: false, sensitive: false };
    const role = roleOf(el);
    const form = el.form || el.closest('form');
    const t = el.tagName;
    const btnType = (el.getAttribute('type') || (t === 'BUTTON' ? 'submit' : '')).toLowerCase();
    const submits = !!form && ((t === 'BUTTON' && btnType === 'submit') || (t === 'INPUT' && ['submit', 'image'].includes(el.type)));
    const searchLike = !!(form && (form.getAttribute('role') === 'search' || form.querySelector('input[type="search"]') || /search|tim|tra cuu|query|^q$/.test(norm([form.id, form.className, form.getAttribute('action'), form.getAttribute('name')].join(' '))))) || el.type === 'search' || role === 'searchbox' || /^(tim|tim kiem|search|tra cuu|loc|filter)$/.test(norm(nameOf(el)));
    const d = fieldDesc(el);
    return { tag: t.toLowerCase(), type: el.type || '', role, name: nameOf(el), value: t === 'INPUT' && ['submit', 'button'].includes(el.type) ? el.value : '', inForm: !!form, submits, searchLike, sensitive: sensitive(el), secret: P ? P.isSecret(d) : sensitive(el), codeField: !!(P && P.isCodeField(d)), captcha: isCaptchaEl(el), href: t === 'A' ? absUrl(el.getAttribute('href')) : '' };
  }

  // ---------- thao tác ----------
  function flash(el) {
    try {
      const r = el.getBoundingClientRect();
      const d = document.createElement('div');
      d.style.cssText = `position:absolute;left:${r.left + scrollX - 3}px;top:${r.top + scrollY - 3}px;width:${r.width + 6}px;height:${r.height + 6}px;border:2px solid #FFB020;border-radius:8px;box-shadow:0 0 0 4px rgba(255,176,32,.25);z-index:2147483646;pointer-events:none;transition:opacity .6s`;
      document.documentElement.appendChild(d);
      setTimeout(() => { d.style.opacity = '0'; }, 500); setTimeout(() => d.remove(), 1200);
    } catch {}
  }
  function prep(el) { el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' }); flash(el); }
  function fire(el, type, init = {}) { el.dispatchEvent(new (type.startsWith('key') ? KeyboardEvent : type.startsWith('pointer') ? PointerEvent : MouseEvent)(type, { bubbles: true, cancelable: true, composed: true, view: window, ...init })); }

  function click({ ref }) {
    const el = byRef(ref);
    if (el.disabled) throw new Error('Nút đang tắt (disabled).');
    if (isCaptchaEl(el)) throw new Error('Đây là CAPTCHA: Socin không bấm. Nhờ người dùng tự làm (wait_for_user).');
    prep(el);
    const r = el.getBoundingClientRect(); const xy = { clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 };
    fire(el, 'pointerdown', xy); fire(el, 'mousedown', xy);
    if (el.focus) el.focus({ preventScroll: true });
    fire(el, 'pointerup', xy); fire(el, 'mouseup', xy);
    el.click();
    return `Đã bấm ${roleOf(el) || el.tagName.toLowerCase()} "${nameOf(el)}".`;
  }

  function setValue(el, v) {
    const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    const set = Object.getOwnPropertyDescriptor(proto, 'value').set;
    set.call(el, v);
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  }
  function typeInto(el, text, clear = true) {
    if (sensitive(el)) throw new Error('Ô bí mật (mật khẩu, thẻ, OTP): Socin không điền.');
    if (isCaptchaEl(el)) throw new Error('Ô CAPTCHA: Socin không gõ. Nhờ người dùng tự làm (wait_for_user).');
    if (el.disabled || el.readOnly) throw new Error('Ô này đang khoá, không gõ được.');
    prep(el); el.focus({ preventScroll: true });
    if (el.isContentEditable) {
      if (clear) { document.getSelection().selectAllChildren(el); document.execCommand('delete'); }
      document.execCommand('insertText', false, text);
      return;
    }
    if (el.tagName !== 'INPUT' && el.tagName !== 'TEXTAREA') throw new Error('Phần tử này không gõ chữ được.');
    setValue(el, (clear ? '' : el.value) + text);
  }
  function submitFrom(el) {
    const form = el.form || el.closest('form');
    if (form) { if (form.requestSubmit) form.requestSubmit(); else form.submit(); return 'Đã gửi form.'; }
    pressKey({ key: 'Enter' }, el); return 'Đã bấm Enter.';
  }
  function type({ ref, text, clear = true, submit = false }) {
    const el = byRef(ref);
    typeInto(el, String(text ?? ''), clear !== false);
    let s = `Đã gõ ${String(text ?? '').length} ký tự vào "${nameOf(el)}".`;
    if (submit) s += ' ' + submitFrom(el);
    return s;
  }
  const truthy = (v) => v === true || /^(true|1|yes|co|x|on|chon|bat|☑|checked)$/i.test(norm(v));
  function fillForm({ fields }) {
    if (!Array.isArray(fields) || !fields.length) throw new Error('Thiếu fields: [{ref, value}]');
    const done = [], fail = [];
    for (const f of fields.slice(0, 60)) {
      try {
        const el = byRef(f.ref);
        const role = roleOf(el);
        if (sensitive(el)) throw new Error('ô bí mật, bỏ qua');
        if (el.tagName === 'SELECT') {
          const want = norm(f.value);
          const opt = [...el.options].find((o) => norm(o.value) === want || norm(o.text) === want) || [...el.options].find((o) => norm(o.text).includes(want));
          if (!opt) throw new Error(`không có lựa chọn "${f.value}"`);
          prep(el); el.value = opt.value; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true }));
        } else if (role === 'checkbox' || role === 'switch') {
          const cur = el.checked !== undefined ? el.checked : el.getAttribute('aria-checked') === 'true';
          if (cur !== truthy(f.value)) { prep(el); el.click(); }
        } else if (role === 'radio') { if (truthy(f.value) || f.value === undefined) { prep(el); el.click(); } }
        else typeInto(el, String(f.value ?? ''), true);
        done.push(`${f.ref} "${nameOf(el)}"`);
      } catch (e) { fail.push(`${f.ref}: ${e.message}`); }
    }
    return `Đã điền ${done.length} ô${done.length ? ': ' + done.join(', ') : ''}.${fail.length ? ' Chưa điền được: ' + fail.join('; ') : ''}`;
  }
  const KEYS = { Enter: 13, Tab: 9, Escape: 27, Backspace: 8, ArrowDown: 40, ArrowUp: 38, ArrowLeft: 37, ArrowRight: 39, PageDown: 34, PageUp: 33, Home: 36, End: 35, Space: 32 };
  function pressKey({ key }, target) {
    const el = target || document.activeElement || document.body;
    const k = Object.keys(KEYS).find((x) => x.toLowerCase() === String(key || '').toLowerCase()) || String(key || '');
    const init = { key: k === 'Space' ? ' ' : k, code: k === 'Space' ? 'Space' : k, keyCode: KEYS[k] || 0, which: KEYS[k] || 0 };
    fire(el, 'keydown', init);
    if (k === 'Enter' || k.length === 1) fire(el, 'keypress', init);
    fire(el, 'keyup', init);
    if (k === 'Enter' && !target && (el.tagName === 'INPUT') && (el.form || el.closest('form'))) { const f = el.form || el.closest('form'); if (f.requestSubmit) f.requestSubmit(); }
    if (k === 'Tab') { const all = [...document.querySelectorAll('a[href],button,input,select,textarea,[tabindex]:not([tabindex="-1"])')].filter(visible); const i = all.indexOf(el); if (all[i + 1]) all[i + 1].focus(); }
    return `Đã bấm phím ${k}.`;
  }
  function scroll({ direction = 'down', ref, amount }) {
    if (ref) { const el = byRef(ref); el.scrollIntoView({ block: 'center', behavior: 'instant' }); flash(el); return `Đã cuộn tới "${nameOf(el)}".`; }
    const h = Number(amount) > 0 ? Number(amount) : Math.round(innerHeight * 0.8);
    const map = { down: [0, h], up: [0, -h], top: null, bottom: null };
    if (direction === 'top') window.scrollTo(0, 0); else if (direction === 'bottom') window.scrollTo(0, document.documentElement.scrollHeight);
    else { const d = map[direction] || map.down; window.scrollBy(d[0], d[1]); }
    return `Đã cuộn ${direction}. Vị trí ${Math.round(scrollY)}/${Math.max(0, document.documentElement.scrollHeight - innerHeight)}px.`;
  }

  // ---------- trích dữ liệu ----------
  const cellText = (c) => clip(c.innerText || c.textContent, 500);
  function tableData(t, maxRows = 300) {
    const rowsEl = [...t.querySelectorAll(':scope > thead > tr, :scope > tbody > tr, :scope > tfoot > tr, :scope > tr, [role="row"]')];
    let headers = [];
    const thead = t.querySelector('thead tr');
    if (thead) headers = [...thead.children].map(cellText);
    else if (rowsEl[0] && [...rowsEl[0].children].every((c) => c.tagName === 'TH' || c.getAttribute('role') === 'columnheader')) headers = [...rowsEl[0].children].map(cellText);
    const body = rowsEl.filter((r) => r !== thead && !(headers.length && r === rowsEl[0] && !thead));
    const rows = body.map((r) => [...r.children].filter((c) => /^(TD|TH)$/.test(c.tagName) || /cell|gridcell|rowheader/.test(c.getAttribute('role') || '')).map(cellText)).filter((r) => r.some((x) => x));
    const width = Math.max(headers.length, ...rows.map((r) => r.length), 0);
    if (!headers.length) headers = Array.from({ length: width }, (_, i) => 'Cột ' + (i + 1));
    return { headers: headers.slice(0, 40), rows: rows.slice(0, maxRows).map((r) => r.slice(0, 40)), totalRows: rows.length };
  }
  function extractTables({ index, maxRows = 300 } = {}) {
    const all = [...document.querySelectorAll('table, [role="table"], [role="grid"]')].filter((t) => visible(t) && !t.parentElement.closest('table, [role="table"], [role="grid"]'));
    if (!all.length) return { tables: [], note: 'Trang không có bảng. Thử extract_list (danh sách, thẻ sản phẩm) hoặc read_page.' };
    const pick = index !== undefined && index !== null && index !== '' ? [all[Number(index)]].filter(Boolean) : all.slice(0, 8);
    return {
      tables: pick.map((t) => {
        const d = tableData(t, index !== undefined ? maxRows : Math.min(maxRows, 60));
        const cap = t.querySelector('caption')?.innerText || t.getAttribute('aria-label') || t.previousElementSibling?.innerText || '';
        return { index: all.indexOf(t), caption: clip(cap, 120), ...d };
      }),
      count: all.length,
    };
  }
  const sig = (el) => el.tagName + '.' + [...el.classList].filter((c) => !/\d{3,}|active|selected|hover/.test(c)).sort().join('.');
  function extractList({ selector, maxItems = 200 } = {}) {
    let items = [];
    if (selector) {
      try { items = [...document.querySelectorAll(selector)].filter(visible); } catch { throw new Error('Bộ chọn CSS không hợp lệ: ' + selector); }
    } else {
      // tự tìm nhóm phần tử lặp lại (cùng thẻ + class) có nhiều chữ nhất
      let best = null, bestScore = 0;
      for (const p of document.querySelectorAll('body *')) {
        if (p.children.length < 3 || p.closest('nav, header, footer, #socin-overlay')) continue;
        const groups = new Map();
        for (const c of p.children) { const k = sig(c); groups.set(k, (groups.get(k) || []).concat(c)); }
        for (const g of groups.values()) {
          if (g.length < 3) continue;
          const lens = g.slice(0, 30).map((c) => (c.innerText || '').trim().length);
          const avg = lens.reduce((a, b) => a + b, 0) / lens.length;
          if (avg < 12) continue;
          const score = g.length * Math.min(avg, 300) * (g[0].querySelector('a[href]') ? 1.3 : 1);
          if (score > bestScore && visible(g[0])) { bestScore = score; best = g; }
        }
      }
      items = best || [];
    }
    const out = items.slice(0, maxItems).map((el) => {
      const parts = (el.innerText || '').split('\n').map((s) => s.trim()).filter(Boolean).slice(0, 12).map((s) => clip(s, 200));
      const a = el.matches('a[href]') ? el : el.querySelector('a[href]');
      const img = el.querySelector('img');
      return { text: parts, link: a ? absUrl(a.getAttribute('href')) : '', image: img ? absUrl(img.currentSrc || img.src) : '' };
    });
    return { items: out, total: items.length, selector: selector || (items[0] ? sig(items[0]).toLowerCase().replace(/^(\w+)\./, '$1.').replace(/\.$/, '') : ''), note: out.length ? '' : 'Không thấy danh sách lặp lại. Thử truyền selector CSS hoặc dùng read_page.' };
  }

  // ---------- hồ sơ tự điền ----------
  /**
   * Tìm các ô của form đăng ký ứng với hồ sơ, chưa điền gì. Trả { fields: [{ ref, key, name, value }], captcha }.
   * value là chữ để điền (ô chọn: chữ hiển thị của lựa chọn hợp; radio: 'true'). Ô đồng ý điều khoản không tích: người dùng tự quyết.
   */
  function profilePlan({ profile }) {
    if (!P) throw new Error('Chưa nạp luật an toàn');
    const pf = P.expandProfile(profile || {});
    const cands = [];
    for (const el of document.querySelectorAll('input, select, textarea')) {
      if (!visible(el) || el.disabled || el.readOnly || el.closest('#socin-overlay')) continue;
      if (isCaptchaEl(el)) continue;
      const d = fieldDesc(el);
      if (el.type === 'radio') {
        const grp = el.closest('fieldset, [role="radiogroup"]');
        const gd = { ...d, label: [grp ? (grp.querySelector('legend') || {}).innerText || grp.getAttribute('aria-label') || '' : '', el.getAttribute('name') || ''].join(' ') };
        const key = P.classifyField({ ...gd, type: 'text' });
        if (key === 'gender' && pf.gender) cands.push({ el, key, radio: true, text: labelText(el) || el.value });
        continue;
      }
      const key = P.classifyField(d);
      if (!key || !pf[key]) continue;
      if (el.tagName === 'SELECT') { if (el.selectedIndex > 0 && el.value) continue; }
      else if (el.value) continue;
      cands.push({ el, key });
    }
    // Trang có nhiều form (đăng ký + nhận tin ở chân trang): chỉ điền form có nhiều ô hợp nhất.
    const byForm = new Map();
    for (const c of cands) { const f = c.el.form || c.el.closest('form') || null; byForm.set(f, (byForm.get(f) || 0) + 1); }
    let best = null, bestN = 0; for (const [f, n] of byForm) if (n > bestN) { best = f; bestN = n; }
    const pick = byForm.size > 1 && bestN >= 2 ? cands.filter((c) => (c.el.form || c.el.closest('form') || null) === best) : cands;
    const fields = [];
    const doneRadio = new Set();
    for (const c of pick) {
      const el = c.el;
      if (c.radio) {
        const g = el.getAttribute('name') || ''; if (doneRadio.has(g)) continue;
        const group = g ? [...document.querySelectorAll(`input[type="radio"][name="${CSS.escape(g)}"]`)] : [el];
        if (group.some((x) => x.checked)) { doneRadio.add(g); continue; }
        const i = P.matchOption('gender', pf.gender, group.map((x) => ({ value: x.value, text: labelText(x) || x.value })));
        if (i >= 0) { doneRadio.add(g); fields.push({ ref: refOf(group[i]), key: 'gender', name: nameOf(group[i]) || 'Giới tính', value: 'true' }); }
        continue;
      }
      let value = pf[c.key];
      if (el.tagName === 'SELECT') {
        const opts = [...el.options].map((o) => ({ value: o.value, text: o.text }));
        const i = P.matchOption(c.key, value, opts);
        if (i < 0 || !opts[i].value && !opts[i].text) continue;
        value = opts[i].text;
      } else if (c.key === 'birthday' && el.type !== 'date') {
        const [y, m, d] = value.split('-'); value = `${d}/${m}/${y}`;
      } else if (c.key === 'gender') {
        const g = P.genderKey(value); value = g === 'nam' ? 'Nam' : g === 'nu' ? 'Nữ' : value;
      }
      fields.push({ ref: refOf(el), key: c.key, name: nameOf(el), value: String(value) });
    }
    return { fields: fields.slice(0, 40), captcha: captchaOnPage() };
  }

  /** Điền mã xác minh: một ô, hoặc mã chia thành nhiều ô một ký tự đứng cạnh nhau. Chỉ ô mã, không phải ô mật khẩu/thẻ. */
  function fillCode({ ref, code }) {
    const el = byRef(ref);
    const c = String(code || '').trim(); if (!c) throw new Error('Không có mã.');
    if (el.tagName !== 'INPUT' || isCaptchaEl(el) || (P && P.isSecret(fieldDesc(el)))) throw new Error('Ô này không phải ô mã xác minh.');
    const ml = Number(el.getAttribute('maxlength'));
    if (ml === 1 && c.length > 1) {
      const scope = el.closest('form') || el.parentElement.parentElement || document.body;
      const boxes = [...scope.querySelectorAll('input')].filter((x) => visible(x) && Number(x.getAttribute('maxlength')) === 1 && !x.disabled);
      const start = boxes.indexOf(el);
      const use = boxes.slice(start, start + c.length);
      if (use.length < c.length) throw new Error(`Mã có ${c.length} ký tự nhưng chỉ thấy ${use.length} ô.`);
      use.forEach((b, i) => { prep(b); b.focus({ preventScroll: true }); setValue(b, c[i]); fire(b, 'keyup', { key: c[i] }); });
      return `Đã điền mã xác minh vào ${use.length} ô.`;
    }
    prep(el); el.focus({ preventScroll: true }); setValue(el, c);
    return `Đã điền mã xác minh (${c.length} ký tự) vào "${nameOf(el)}".`;
  }

  // ---------- viền "Socin đang thao tác" + nút Dừng ----------
  function overlay({ on, label }) {
    let o = document.getElementById('socin-overlay');
    if (!on) { if (o) o.remove(); return 'ok'; }
    if (!o) {
      o = document.createElement('div'); o.id = 'socin-overlay';
      const sh = o.attachShadow({ mode: 'closed' });
      sh.innerHTML = `<style>
        .glow{position:fixed;inset:0;pointer-events:none;z-index:2147483645;box-shadow:inset 0 0 0 3px #0B7F8F,inset 0 0 28px rgba(11,127,143,.45);animation:p 2s ease-in-out infinite}
        @keyframes p{50%{box-shadow:inset 0 0 0 3px #2BC0D2,inset 0 0 40px rgba(43,192,210,.5)}}
        .pill{position:fixed;left:50%;bottom:18px;transform:translateX(-50%);z-index:2147483647;display:flex;gap:10px;align-items:center;background:#06111C;color:#E8F1F5;border-radius:999px;padding:8px 8px 8px 14px;font:500 13px/1.2 "Be Vietnam Pro",-apple-system,"Segoe UI",sans-serif;box-shadow:0 6px 24px rgba(0,0,0,.35)}
        .dot{width:8px;height:8px;border-radius:50%;background:#2BC0D2;box-shadow:0 0 0 4px rgba(43,192,210,.25)}
        button{all:unset;cursor:pointer;background:#D6453D;color:#fff;border-radius:999px;padding:6px 12px;font-weight:600}
        button:hover{filter:brightness(1.1)}
      </style><div class="glow"></div><div class="pill"><span class="dot"></span><span class="lb"></span><button type="button">Dừng</button></div>`;
      sh.querySelector('button').addEventListener('click', () => { try { chrome.runtime.sendMessage({ type: 'socin:stop', from: 'page' }); } catch {} o.remove(); });
      o._lb = sh.querySelector('.lb');
      document.documentElement.appendChild(o);
    }
    o._lb.textContent = label || 'Socin đang thao tác trên trang';
    return 'ok';
  }

  const API = { readPage, getText, find, describe, click, type, fillForm, pressKey: (a) => pressKey(a), scroll, extractTables, extractList, overlay, profilePlan, fillCode };
  window.__socin = {
    v: 3,
    run(name, args) {
      const fn = API[name];
      if (!fn) return { error: 'Không có thao tác ' + name };
      try { return { ok: true, value: fn(args || {}) }; } catch (e) { return { error: String(e && e.message || e) }; }
    },
  };
})();
