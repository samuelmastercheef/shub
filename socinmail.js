// Mail xác minh cho tiện ích Socin: đọc hộp thư của chính người dùng qua IMAP (mật khẩu ứng dụng) để lấy mã hoặc link xác nhận
// khi người dùng nhờ Socin đăng ký tài khoản trên một trang.
// - Chỉ mở hộp thư ở chế độ chỉ đọc (EXAMINE + BODY.PEEK): không đánh dấu đã đọc, không xoá, không gửi.
// - Chỉ lấy mail mới (mặc định 15 phút qua) của đúng tên miền trang đang đăng ký; trả về một mã và một link, không trả cả mail.
// - Không cần thư viện ngoài (tls của Node). Gmail: imap.gmail.com:993 + mật khẩu ứng dụng (myaccount.google.com/apppasswords).
const tls = require('tls');
const net = require('net');
const crypto = require('crypto');

const PRESETS = {
  'gmail.com': 'imap.gmail.com', 'googlemail.com': 'imap.gmail.com',
  'yahoo.com': 'imap.mail.yahoo.com', 'yahoo.com.vn': 'imap.mail.yahoo.com', 'ymail.com': 'imap.mail.yahoo.com',
  'icloud.com': 'imap.mail.me.com', 'me.com': 'imap.mail.me.com', 'mac.com': 'imap.mail.me.com',
  'zoho.com': 'imap.zoho.com', 'zohomail.com': 'imap.zoho.com', 'yandex.com': 'imap.yandex.com', 'gmx.com': 'imap.gmx.com', 'aol.com': 'imap.aol.com',
};
const OAUTH_ONLY = /(^|\.)(outlook\.com|hotmail\.com|live\.com|msn\.com)$/i;
const hostFor = (email) => PRESETS[String(email || '').split('@')[1]?.toLowerCase()] || '';

// ---------- IMAP tối giản ----------
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const imapDate = (ms) => { const d = new Date(ms); return `${d.getUTCDate()}-${MON[d.getUTCMonth()]}-${d.getUTCFullYear()}`; };
const q = (s) => '"' + String(s).replace(/\\/g, '\\\\').replace(/"/g, '\\"') + '"';

/** Mở phiên IMAP. opts: { host, port, secure, user, pass, timeoutMs }. Trả { cmd(text) → Buffer, close() }. */
function openImap({ host, port = 993, secure = true, user, pass, timeoutMs = 20000 }) {
  return new Promise((resolve, reject) => {
    let buf = Buffer.alloc(0); let waiter = null; let done = false; let seq = 0;
    const sock = secure ? tls.connect({ host, port, servername: net.isIP(host) ? undefined : host }) : net.connect({ host, port });
    sock.setTimeout(timeoutMs);
    const fail = (e) => { if (done) return; done = true; try { sock.destroy(); } catch {} const w = waiter; waiter = null; if (w) w.reject(e); else reject(e); };
    sock.on('timeout', () => fail(new Error('Máy chủ mail không trả lời (hết giờ).')));
    sock.on('error', (e) => fail(new Error(/ENOTFOUND|EAI_AGAIN/.test(e.code) ? `Không tìm thấy máy chủ mail ${host}.` : /ECONNREFUSED/.test(e.code) ? `Máy chủ ${host}:${port} từ chối kết nối.` : 'Lỗi kết nối mail: ' + e.message)));
    sock.on('close', () => fail(new Error('Máy chủ mail đã đóng kết nối.')));
    // Tìm dòng kết thúc của lệnh, bỏ qua nội dung literal {n} (thân mail có thể chứa bất kỳ chữ gì).
    const scan = () => {
      if (!waiter) return;
      let pos = 0;
      for (;;) {
        const i = buf.indexOf('\r\n', pos); if (i < 0) return;
        const line = buf.slice(pos, i).toString('latin1');
        const lit = /\{(\d+)\}$/.exec(line);
        if (lit) { const end = i + 2 + Number(lit[1]); if (buf.length < end) return; pos = end; continue; }
        const w = waiter;
        if (w.tag === '*' ? line.startsWith('* ') : line.startsWith(w.tag + ' ')) {
          const out = buf.slice(0, i + 2); buf = buf.slice(i + 2); waiter = null;
          const st = w.tag === '*' ? 'OK' : line.slice(w.tag.length + 1, w.tag.length + 4).trim();
          if (st === 'OK' || w.tag === '*') w.resolve(out); else w.reject(Object.assign(new Error(line.slice(w.tag.length + 1)), { imap: true }));
          return;
        }
        pos = i + 2;
      }
    };
    sock.on('data', (d) => { buf = Buffer.concat([buf, d]); if (buf.length > 40 * 1024 * 1024) return fail(new Error('Phản hồi mail quá lớn.')); scan(); });
    const wait = (tag) => new Promise((res, rej) => { waiter = { tag, resolve: res, reject: rej }; scan(); });
    const cmd = (text) => { if (done) return Promise.reject(new Error('Phiên mail đã đóng.')); const tag = 'S' + (++seq); sock.write(`${tag} ${text}\r\n`); return wait(tag); };
    const close = () => { if (done) return; try { sock.write(`S${++seq} LOGOUT\r\n`); } catch {} done = true; setTimeout(() => { try { sock.destroy(); } catch {} }, 200); };
    (async () => {
      const hello = await wait('*');
      if (!/^\* (OK|PREAUTH)/.test(hello.toString('latin1'))) throw new Error('Máy chủ mail từ chối: ' + hello.toString('latin1').slice(0, 120));
      try { await cmd(`LOGIN ${q(user)} ${q(pass)}`); }
      catch (e) { if (e.imap) throw Object.assign(new Error('Đăng nhập mail không được: sai email hoặc mật khẩu ứng dụng (Gmail cần bật xác minh 2 bước rồi tạo mật khẩu ứng dụng).'), { auth: true }); throw e; }
      resolve({ cmd, close });
    })().catch(fail);
  });
}

/** Tách các thư trong phản hồi FETCH: [{ uid, internal, raw }]. */
function parseFetch(buf) {
  const items = []; let cur = null; let pos = 0;
  for (;;) {
    const i = buf.indexOf('\r\n', pos); if (i < 0) break;
    const line = buf.slice(pos, i).toString('latin1');
    if (line.startsWith('* ')) cur = { meta: '' };
    if (cur) cur.meta += line + ' ';
    const lit = /\{(\d+)\}$/.exec(line);
    if (lit) {
      const n = Number(lit[1]);
      if (cur && !cur.raw && /BODY\[\](<\d+>)? \{\d+\}$/.test(line)) { cur.raw = buf.slice(i + 2, i + 2 + n); items.push(cur); }
      pos = i + 2 + n; continue;
    }
    pos = i + 2;
  }
  return items.map((m) => {
    const uid = /UID (\d+)/.exec(m.meta); const idate = /INTERNALDATE "([^"]+)"/.exec(m.meta);
    return { uid: uid ? Number(uid[1]) : 0, internal: idate ? Date.parse(idate[1].replace(/^\s*(\d+)-(\w+)-(\d+)/, '$2 $1 $3')) : NaN, raw: m.raw };
  });
}

// ---------- MIME ----------
function decodeQP(s) { return Buffer.from(String(s).replace(/=\r?\n/g, '').replace(/=([0-9A-Fa-f]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16))), 'latin1'); }
function toText(bytes, charset) {
  const cs = String(charset || 'utf-8').toLowerCase().replace(/^(us-ascii|ascii)$/, 'utf-8');
  try { return new TextDecoder(cs).decode(bytes); } catch { return new TextDecoder('utf-8').decode(bytes); }
}
/** =?UTF-8?B?...?= và =?UTF-8?Q?...?= trong tiêu đề, người gửi. */
function decodeWords(s) {
  return String(s || '').replace(/\?=\s+=\?/g, '?==?').replace(/=\?([^?]+)\?([BbQq])\?([^?]*)\?=/g, (_, cs, enc, data) => {
    try { return toText(/b/i.test(enc) ? Buffer.from(data, 'base64') : decodeQP(data.replace(/_/g, ' ')), cs); } catch { return data; }
  });
}
function headersOf(text) {
  const h = {};
  for (const line of text.replace(/\r?\n[ \t]+/g, ' ').split(/\r?\n/)) { const m = /^([\w-]+):\s*(.*)$/.exec(line); if (m && !(m[1].toLowerCase() in h)) h[m[1].toLowerCase()] = m[2]; }
  return h;
}
const param = (v, name) => { const m = new RegExp(`(?:^|;)\\s*${name}\\s*=\\s*(?:"([^"]*)"|([^;\\s]*))`, 'i').exec(String(v || '')); return m ? (m[1] !== undefined ? m[1] : m[2]) : ''; };
/** Thư thô → { headers, subject, from, date, text, html }. Bỏ qua tệp đính kèm. */
function parseMessage(raw) {
  const res = { text: '', html: '' };
  const walk = (bytes, depth) => {
    const s = bytes.toString('latin1');
    const cut = s.search(/\r?\n\r?\n/); const headText = cut < 0 ? s : s.slice(0, cut); const bodyStart = cut < 0 ? s.length : cut + (s.slice(cut).startsWith('\r\n\r\n') ? 4 : 2);
    const h = headersOf(headText);
    if (depth === 0) res.headers = h;
    const ct = String(h['content-type'] || 'text/plain').toLowerCase();
    const body = bytes.slice(bodyStart);
    if (ct.startsWith('multipart/') && depth < 6) {
      const b = param(h['content-type'], 'boundary'); if (!b) return;
      const parts = body.toString('latin1').split('--' + b);
      for (const p of parts.slice(1)) { if (p.startsWith('--')) break; walk(Buffer.from(p.replace(/^\r?\n/, ''), 'latin1'), depth + 1); }
      return;
    }
    if (/attachment/i.test(h['content-disposition'] || '')) return;
    const cte = String(h['content-transfer-encoding'] || '').toLowerCase();
    const dec = cte === 'base64' ? Buffer.from(body.toString('latin1').replace(/[^A-Za-z0-9+/=]/g, ''), 'base64') : cte === 'quoted-printable' ? decodeQP(body.toString('latin1')) : body;
    const txt = toText(dec, param(h['content-type'], 'charset'));
    if (ct.startsWith('text/html') && !res.html) res.html = txt.slice(0, 400000);
    else if (ct.startsWith('text/plain') && !res.text) res.text = txt.slice(0, 200000);
  };
  walk(Buffer.isBuffer(raw) ? raw : Buffer.from(String(raw), 'utf8'), 0);
  const h = res.headers || {};
  return { headers: h, subject: decodeWords(h.subject || '').trim(), from: decodeWords(h.from || '').trim(), date: Date.parse(h.date || '') || NaN, text: res.text, html: res.html };
}

// ---------- tìm mã + link ----------
const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
const unent = (s) => String(s).replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e) => (e[0] === '#' ? String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : Number(e.slice(1))) : ENT[e.toLowerCase()] ?? m));
function htmlText(html) {
  return unent(String(html || '').replace(/<(style|script|head)[\s\S]*?<\/\1>/gi, ' ').replace(/<br\s*\/?>/gi, '\n').replace(/<\/(p|div|tr|li|h\d|td|table)>/gi, '\n').replace(/<[^>]+>/g, ' ')).replace(/[ \t ]+/g, ' ').replace(/\n\s*/g, '\n').trim();
}
const norm = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/gi, 'd').toLowerCase();
const hostOf = (u) => { try { return new URL(u).hostname.toLowerCase(); } catch { return ''; } };
const onDomain = (host, domain) => !!host && !!domain && (host === domain || host.endsWith('.' + domain));
const fromAddr = (from) => { const m = /<([^>]+)>/.exec(from) || /([\w.+-]+@[\w.-]+)/.exec(from); return m ? m[1].toLowerCase() : ''; };

const CODE_WORDS = /\b(code|ma|otp|pin|passcode|verification|verify|xac minh|xac nhan|xac thuc|one[- ]time|kich hoat|confirm|security)\b/;
/** Mã xác minh trong tiêu đề + nội dung: chuỗi 4–8 số (hoặc 123-456, hoặc mã chữ hoa + số) gần chữ "mã/code/OTP". */
function findCode(subject, text) {
  const src = [{ t: String(subject || ''), bonus: 3 }, { t: String(text || '').slice(0, 30000), bonus: 0 }];
  let best = null;
  for (const { t, bonus } of src) {
    const re = /(?<![\w./:@#$-])(\d{3}[- ]\d{3}|\d{4,8}|(?=[A-Z0-9]*\d)(?=[A-Z0-9]*[A-Z])[A-Z0-9]{5,8})(?![\w/@%-]|[.,]\d)/g;
    let m;
    while ((m = re.exec(t))) {
      const raw = m[1]; const code = raw.replace(/[- ]/g, '');
      if (/^(19|20)\d{2}$/.test(code)) continue; // năm
      const before = t.slice(Math.max(0, m.index - 70), m.index); const after = t.slice(m.index + raw.length, m.index + raw.length + 30);
      if (/[$€£₫]\s*$/.test(before) || /^\s*(đ|vnd|usd|%|px|ngày|days?|giờ|phút|minutes?)\b/i.test(after)) continue;
      if (/(tel|phone|hotline|sdt|dien thoai|fax)[^\n]{0,15}$/.test(norm(before))) continue;
      let score = bonus;
      if (CODE_WORDS.test(norm(before))) score += 6;
      if (/^\d+$/.test(code)) score += 1; else if (!CODE_WORDS.test(norm(before + after))) continue;
      const lineStart = t.lastIndexOf('\n', m.index) + 1; const lineEnd = t.indexOf('\n', m.index); const ln = t.slice(lineStart, lineEnd < 0 ? t.length : lineEnd).trim();
      if (ln === raw) score += 4;
      if (code.length === 6) score += 1;
      if (!best || score > best.score) best = { code, score };
    }
  }
  return best && best.score >= 5 ? best.code : '';
}
const BAD_LINK = /(unsubscribe|opt-?out|privacy|terms|policy|legal|preferences|manage[-_]?(email|notification)|help|support|faq|facebook\.com|twitter\.com|x\.com\/|instagram|linkedin|youtube|tiktok|apps\.apple|play\.google|\.(png|jpe?g|gif|svg|webp)(\?|$))/i;
const GOOD_URL = /(verif|confirm|activat|validat|xac-?nhan|xac-?minh|kich-?hoat|magic|token=|signup|sign-up|register|onboard|email[-_]?confirm|complete[-_]?registration|auth\/email)/i;
const GOOD_TEXT = /(verify|confirm|activate|validate|xac nhan|xac minh|kich hoat|get started|bat dau|complete|hoan tat|sign in|dang nhap|continue)/;
/** Link xác nhận trong mail: trả link có điểm cao nhất (chữ nút hoặc đường dẫn có "verify/confirm/xác nhận"). */
function findLink(html, text, domain) {
  const cands = [];
  for (const m of String(html || '').matchAll(/<a\b[^>]*\bhref\s*=\s*("([^"]*)"|'([^']*)')[^>]*>([\s\S]*?)<\/a>/gi)) cands.push({ url: unent(m[2] ?? m[3] ?? '').trim(), label: htmlText(m[4]) });
  for (const m of String(text || '').matchAll(/https?:\/\/[^\s<>"')\]]+/g)) cands.push({ url: m[0].replace(/[.,;]+$/, ''), label: '' });
  let best = null;
  for (const c of cands) {
    if (!/^https:\/\//i.test(c.url) || c.url.length > 2000) continue;
    if (BAD_LINK.test(c.url) || /(unsubscribe|huy dang ky|privacy|chinh sach)/.test(norm(c.label))) continue;
    let score = 0;
    if (GOOD_URL.test(c.url)) score += 5;
    if (GOOD_TEXT.test(norm(c.label))) score += 5;
    if (onDomain(hostOf(c.url), domain)) score += 2;
    if (!best || score > best.score) best = { url: c.url, score };
  }
  return best && best.score >= 5 ? best.url : '';
}
/** Mail này có phải của trang (tên miền) không: người gửi, link trong mail, hoặc tên thương hiệu trong tiêu đề/người gửi. */
function belongs(msg, domain) {
  const d = String(domain || '').toLowerCase(); if (!d) return false;
  const fa = fromAddr(msg.from); if (onDomain(fa.split('@')[1] || '', d)) return true;
  const links = String(msg.html || msg.text || '').match(/https?:\/\/[^\s"'<>]+/g) || [];
  const brand = d.split('.')[0];
  const linkHit = links.some((u) => onDomain(hostOf(u), d));
  return linkHit && brand.length >= 3 && norm(msg.subject + ' ' + msg.from).includes(brand);
}
/** Lấy mã + link từ một thư đã phân tích. */
function extract(msg, domain) {
  const text = msg.text || htmlText(msg.html);
  return { code: findCode(msg.subject, text), link: findLink(msg.html, text, domain) };
}

// ---------- tìm mail xác minh ----------
/**
 * Tìm mail xác minh mới nhất của tên miền. conf: { host, port, secure, user, pass }.
 * Trả { found, code, link, from, subject, at } (found=false nếu chưa có).
 */
async function findVerification(conf, { domain, sinceMs = 15 * 60 * 1000, now = Date.now(), maxScan = 12 } = {}) {
  const s = await openImap(conf);
  try {
    const boxes = ['INBOX'];
    try { const l = (await s.cmd('LIST "" "*"')).toString('utf8'); for (const m of l.matchAll(/^\* LIST \(([^)]*)\) (?:"[^"]*"|NIL) (?:"((?:[^"\\]|\\.)*)"|(\S+))/gm)) if (/\\Junk/i.test(m[1])) boxes.push((m[2] ?? m[3]).replace(/\\(.)/g, '$1')); } catch {}
    const since = imapDate(now - sinceMs - 24 * 3600 * 1000);
    let best = null;
    for (const box of boxes.slice(0, 2)) {
      try { await s.cmd(`EXAMINE ${q(box)}`); } catch { continue; }
      const uids = new Set();
      for (const crit of [`SINCE ${since} FROM ${q(domain)}`, `SINCE ${since}`]) {
        const r = (await s.cmd(`UID SEARCH ${crit}`)).toString('latin1');
        const m = /^\* SEARCH([\d ]*)$/m.exec(r);
        const list = m ? m[1].trim().split(/\s+/).filter(Boolean).map(Number) : [];
        list.slice(-maxScan).forEach((u) => uids.add(u));
        if (uids.size) break; // có mail từ đúng tên miền thì khỏi quét thêm
      }
      if (!uids.size) continue;
      const fetched = parseFetch(await s.cmd(`UID FETCH ${[...uids].sort((a, b) => a - b).join(',')} (UID INTERNALDATE BODY.PEEK[]<0.300000>)`));
      for (const f of fetched) {
        const msg = parseMessage(f.raw);
        const at = Number.isFinite(f.internal) ? f.internal : msg.date;
        if (!Number.isFinite(at) || at < now - sinceMs) continue;
        if (!belongs(msg, domain)) continue;
        const x = extract(msg, domain);
        if (!x.code && !x.link) continue;
        if (!best || at > best.at) best = { found: true, code: x.code, link: x.link, from: fromAddr(msg.from) || msg.from.slice(0, 120), subject: msg.subject.slice(0, 200), at };
      }
    }
    return best || { found: false };
  } finally { s.close(); }
}

/** Chờ mail xác minh tới (gọi lại mỗi everyMs) trong tối đa waitSeconds. */
async function waitVerification(conf, { domain, waitSeconds = 90, everyMs = 8000, sinceMs, signal, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), now = () => Date.now() } = {}) {
  const end = now() + Math.min(180, Math.max(1, waitSeconds)) * 1000;
  for (;;) {
    const r = await findVerification(conf, { domain, sinceMs, now: now() });
    if (r.found || now() + everyMs > end || (signal && signal.aborted)) return r;
    await sleep(everyMs);
  }
}

/** Cấu hình mail lưu ở Studio (mode 600). Kiểm tra trước khi lưu. */
function cleanConf(b) {
  const user = String(b.user || '').trim().slice(0, 200);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(user)) throw Object.assign(new Error('Email chưa đúng dạng.'), { code: 400 });
  if (OAUTH_ONLY.test(user.split('@')[1] || '')) throw Object.assign(new Error('Outlook/Hotmail chỉ cho đăng nhập IMAP bằng OAuth, Socin chưa hỗ trợ. Dùng Gmail, Yahoo, iCloud hoặc mail tên miền riêng.'), { code: 400 });
  const host = String(b.host || hostFor(user)).trim().toLowerCase().slice(0, 200);
  if (!/^[a-z0-9.-]+$/.test(host) || !host.includes('.') && host !== 'localhost') throw Object.assign(new Error('Nhập máy chủ IMAP (ví dụ imap.gmail.com).'), { code: 400 });
  const port = Number(b.port) || 993;
  if (port < 1 || port > 65535) throw Object.assign(new Error('Cổng không hợp lệ.'), { code: 400 });
  let pass = String(b.pass || '').trim();
  if (/^([a-z]{4}\s+){3}[a-z]{4}$/i.test(pass)) pass = pass.replace(/\s+/g, ''); // mật khẩu ứng dụng Gmail hiện theo nhóm 4 chữ
  if (!pass) throw Object.assign(new Error('Nhập mật khẩu ứng dụng.'), { code: 400 });
  return { host, port, secure: b.secure !== false, user, pass };
}

module.exports = { openImap, parseFetch, parseMessage, decodeWords, htmlText, findCode, findLink, belongs, extract, findVerification, waitVerification, cleanConf, hostFor, imapDate, id: () => crypto.randomBytes(4).toString('hex') };
