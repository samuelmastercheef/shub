// Test tự đăng ký tài khoản bằng tiện ích Socin: hồ sơ tự điền (khớp ô form), luật CAPTCHA + ô mã xác minh (policy.js),
// mail xác minh (socinmail.js: tách mail, tìm mã + link, IMAP chỉ đọc với máy chủ IMAP giả), và đường /api/browser/mail* của Studio.
// Không cần mạng. Chạy: node signuptest.js
const http = require('http'); const net = require('net'); const fs = require('fs'); const os = require('os'); const path = require('path');
const P = require('./extension/socin-browser/policy.js');
const A = require('./extension/socin-browser/agentcore.js');
const M = require('./socinmail.js');
const socinBrowser = require('./socinbrowser.js');
let pass = 0, fail = 0; const ok = (c, m) => { c ? pass++ : (fail++, console.log('FAIL', m)); if (c) console.log('ok  ', m); };

// ---------- hồ sơ: khớp ô form ----------
{
  const c = (d) => P.classifyField(d);
  ok(c({ name: 'email' }) === 'email' && c({ type: 'email', name: 'x' }) === 'email' && c({ label: 'Nhập lại email' }) === 'email', 'ô email (kể cả ô nhập lại email)');
  ok(c({ label: 'Họ và tên' }) === 'fullName' && c({ name: 'firstName' }) === 'firstName' && c({ name: 'last_name' }) === 'lastName' && c({ autocomplete: 'given-name' }) === 'firstName', 'họ tên, tên, họ (tiếng Việt, camelCase, autocomplete)');
  ok(c({ label: 'Tên đăng nhập' }) === 'username' && c({ label: 'Tên công ty' }) === 'company', '"Tên đăng nhập", "Tên công ty" không nhầm là tên người');
  ok(c({ label: 'Số điện thoại' }) === 'phone' && c({ type: 'tel' }) === 'phone' && c({ label: 'SĐT' }) === 'phone', 'số điện thoại');
  ok(c({ name: 'birth_month' }) === 'bdayMonth' && c({ name: 'dob_year' }) === 'bdayYear' && c({ label: 'Ngày sinh' }) === 'birthday', 'ngày sinh, tách ngày/tháng/năm');
  ok(c({ label: 'Tỉnh/Thành' }) === 'city' && c({ label: 'Địa chỉ' }) === 'address' && c({ label: 'Quốc gia' }) === 'country' && c({ name: 'zip' }) === 'zip', 'địa chỉ, tỉnh thành, quốc gia, mã bưu chính');
  ok(c({ type: 'password', name: 'pw' }) === '' && c({ label: 'Mật khẩu' }) === '' && c({ name: 'captcha' }) === '' && c({ label: 'Mã giới thiệu' }) === '' && c({ label: 'Mã xác minh' }) === '' && c({ type: 'checkbox', name: 'agree' }) === '', 'không điền mật khẩu, CAPTCHA, mã giới thiệu, mã xác minh, ô đồng ý');
  const pf = P.expandProfile({ fullName: 'Hoàng Văn Lucid', birthday: '1990-3-5', evil: 'x' });
  ok(pf.firstName === 'Lucid' && pf.lastName === 'Hoàng Văn' && pf.birthday === '1990-03-05' && pf.bdayMonth === '3' && pf.bdayDay === '5' && !('evil' in pf), 'suy ra họ/tên kiểu Việt, ngày/tháng/năm; bỏ mục lạ');
  ok(P.expandProfile({ lastName: 'Hoàng', firstName: 'Lucid' }).fullName === 'Hoàng Lucid', 'ghép họ + tên thành họ tên');
  ok(P.matchOption('gender', 'nam', [{ value: '', text: 'Chọn' }, { value: 'F', text: 'Nữ' }, { value: 'M', text: 'Nam' }]) === 2 && P.matchOption('gender', 'nu', [{ value: 'male', text: 'Male' }, { value: 'female', text: 'Female' }]) === 1, 'giới tính khớp tiếng Việt/Anh');
  ok(P.matchOption('country', 'Việt Nam', [{ value: 'US', text: 'United States' }, { value: 'VN', text: 'Vietnam' }]) === 1, 'quốc gia "Việt Nam" khớp "Vietnam"');
  ok(P.matchOption('bdayMonth', '3', [{ value: '', text: 'Month' }, { value: '1', text: 'January' }, { value: '2', text: 'February' }, { value: '3', text: 'March' }]) === 3 && P.matchOption('bdayMonth', '3', [{ value: 'a', text: 'Tháng 1' }, { value: 'b', text: 'Tháng 3' }]) === 1, 'tháng sinh khớp số, tên tháng, "Tháng 3"');
  ok(P.matchOption('city', 'Đà Nẵng', [{ value: '', text: 'Chọn' }, { value: 'hn', text: 'Hà Nội' }, { value: 'dn', text: 'TP Đà Nẵng' }]) === 2, 'tỉnh thành khớp gần đúng');
}

// ---------- CAPTCHA + ô mã xác minh ----------
{
  ok(P.isCaptcha({ cls: 'g-recaptcha' }) && P.isCaptcha({ src: 'https://www.google.com/recaptcha/api2/anchor' }) && P.isCaptcha({ label: "I'm not a robot" }) && P.isCaptcha({ label: 'Tôi không phải là người máy' }) && !P.isCaptcha({ name: 'email' }), 'nhận ra CAPTCHA');
  const cap = P.judge({ tool: 'click', el: { name: 'Tôi không phải người máy', captcha: true }, url: 'https://a.vn' });
  ok(!cap.allow && cap.captcha && /wait_for_user/.test(cap.reason), 'không cho bấm CAPTCHA, chỉ cách wait_for_user');
  ok(!P.judge({ tool: 'type', el: { captcha: true }, url: 'https://a.vn' }).allow && !P.judge({ tool: 'fill_form', el: { captcha: true }, url: 'https://a.vn' }).allow, 'không cho gõ vào ô CAPTCHA');
  ok(P.judge({ tool: 'wait_for_user', url: 'https://a.vn' }).allow && P.judge({ tool: 'get_verification_email', url: 'https://a.vn' }).allow, 'cho dừng chờ người dùng, tìm mail');
  ok(P.isCodeField({ label: 'Mã xác minh' }) && P.isCodeField({ autocomplete: 'one-time-code' }) && P.isCodeField({ name: 'otp' }) && !P.isCodeField({ type: 'password', name: 'otp' }) && !P.isCodeField({ label: 'Mã giới thiệu' }) && !P.isCodeField({ label: 'Mã bưu chính' }), 'nhận ra ô mã xác minh, không nhầm mật khẩu / mã giới thiệu / bưu chính');
  ok(P.isSecret({ type: 'password' }) && P.isSecret({ autocomplete: 'cc-number' }) && !P.isSecret({ autocomplete: 'one-time-code' }), 'ô bí mật thật (mật khẩu, thẻ) khác ô mã');
  ok(!P.judge({ tool: 'fill_code', input: {}, el: { name: 'Mã' }, url: 'https://a.vn' }).allow, 'fill_code cần có mã lấy từ mail trước');
  ok(!P.judge({ tool: 'fill_code', input: { hasCode: true }, el: { secret: true }, url: 'https://a.vn' }).allow, 'fill_code không điền vào ô mật khẩu/thẻ');
  const fc = P.judge({ tool: 'fill_code', input: { hasCode: true }, el: { name: 'Mã xác minh', codeField: true }, url: 'https://a.vn' });
  ok(fc.allow && !fc.ask, 'fill_code điền mã vào ô mã (không hỏi ở chế độ mặc định)');
  ok(!P.judge({ tool: 'fill_code', input: { hasCode: true }, el: {}, url: 'https://www.facebook.com/x' }).allow && !P.judge({ tool: 'fill_profile', url: 'https://www.facebook.com/x' }).allow, 'trang chỉ đọc (Facebook): không điền hồ sơ, không điền mã');
  const fp = P.judge({ tool: 'fill_profile', url: 'https://a.vn' });
  ok(fp.allow && fp.ask, 'điền hồ sơ luôn hỏi người dùng trước');
  ok(!P.judge({ tool: 'type', el: { sensitive: true }, url: 'https://a.vn' }).allow, 'type vẫn không điền ô mật khẩu/OTP');
  ok(P.siteDomain('app.notion.so') === 'notion.so' && P.siteDomain('shop.abc.com.vn') === 'abc.com.vn' && P.siteDomain('github.com') === 'github.com' && P.siteDomain('127.0.0.1') === '127.0.0.1', 'tên miền gốc để khớp mail');
  ok(['fill_profile', 'wait_for_user', 'get_verification_email', 'fill_code', 'open_verification_link'].every((n) => A.TOOL_NAMES.has(n)), 'AI có 5 lệnh mới cho đăng ký tài khoản');
  ok(/tuyệt đối không bấm, không gõ, không tìm cách giải hay vượt/.test(A.RULES) && /không tạo tài khoản hàng loạt/i.test(A.RULES), 'lời nhắc AI: không giải CAPTCHA, không tạo tài khoản hàng loạt');
}

// ---------- tách mail, tìm mã + link ----------
const CRLF = (s) => s.replace(/\r?\n/g, '\r\n');
const MAIL_NOTION = (code, date) => Buffer.from(CRLF(`From: =?UTF-8?B?Tm90aW9u?= <notify@mail.notion.so>
To: me@gmail.com
Subject: =?UTF-8?Q?Your_Notion_signup_code_${code}?=
Date: ${date}
MIME-Version: 1.0
Content-Type: multipart/alternative; boundary="b1"

--b1
Content-Type: text/plain; charset=utf-8
Content-Transfer-Encoding: quoted-printable

Hi,
Your temporary signup code is:

${code}

S5 OK fake line inside a mail body
Questions? Call 0901234567 or visit https://www.notion.so/help
--b1
Content-Type: text/html; charset=utf-8
Content-Transfer-Encoding: base64

${Buffer.from(`<p>Hi,</p><p>Your code: <b>${code}</b></p><a href="https://www.notion.so/unsubscribe?u=1">Unsubscribe</a> <a href="https://www.notion.so/verify-email?token=abc&amp;e=me">X&aacute;c nh&#7853;n email</a>`).toString('base64')}
--b1--
`), 'utf8');
{
  const m = M.parseMessage(MAIL_NOTION('483920', 'Sat, 29 Nov 2026 05:10:00 +0000'));
  ok(m.subject === 'Your Notion signup code 483920' && /notify@mail\.notion\.so/.test(m.from) && /483920/.test(m.text) && /verify-email/.test(m.html), 'tách mail nhiều phần (QP + base64), giải tiêu đề mã hoá');
  const x = M.extract(m, 'notion.so');
  ok(x.code === '483920', 'tìm đúng mã 6 số, không nhầm số điện thoại');
  ok(x.link === 'https://www.notion.so/verify-email?token=abc&e=me', 'tìm đúng link xác nhận, bỏ link huỷ đăng ký');
  ok(M.belongs(m, 'notion.so') && !M.belongs(m, 'github.com'), 'mail thuộc đúng trang (người gửi cùng tên miền)');
  ok(M.findCode('Mã xác minh', 'Mã của bạn là: 123-456. Hết hạn sau 10 phút.') === '123456', 'mã dạng 123-456');
  ok(M.findCode('Hoá đơn', 'Tổng 1.250.000đ, đơn 2026, giá $1999') === '', 'không nhầm giá tiền, năm thành mã');
  ok(M.findCode('Welcome to Shop', 'Order number 55443322 shipped') === '', 'số đơn hàng không có chữ "mã/code" thì không coi là mã');
  ok(M.findLink('', 'Confirm your account: https://accounts.example.com/confirm?k=1.', 'example.com') === 'https://accounts.example.com/confirm?k=1', 'link xác nhận trong mail chữ thường');
  ok(M.findLink('<a href="http://a.com/verify">Verify</a>', '', 'a.com') === '', 'không mở link http không mã hoá');
  ok(M.decodeWords('=?UTF-8?B?TcOjIHjDoWMgbWluaA==?=') === 'Mã xác minh', 'giải tiêu đề tiếng Việt');
}

// ---------- IMAP giả ----------
function fakeImap({ now, msgs, password = 'good' }) {
  const seen = [];
  const srv = net.createServer((sock) => {
    let box = ''; let buf = '';
    sock.write('* OK IMAP4rev1 ready\r\n');
    sock.on('data', (d) => {
      buf += d.toString('latin1');
      let i;
      while ((i = buf.indexOf('\r\n')) >= 0) {
        const line = buf.slice(0, i); buf = buf.slice(i + 2);
        const [tag, ...rest] = line.split(' '); const cmd = rest.join(' '); seen.push(cmd);
        const up = cmd.toUpperCase();
        if (up.startsWith('LOGIN')) { sock.write(cmd.includes(`"${password}"`) ? `${tag} OK logged in\r\n` : `${tag} NO [AUTHENTICATIONFAILED] Invalid credentials\r\n`); }
        else if (up.startsWith('LIST')) sock.write(`* LIST (\\HasNoChildren) "/" "INBOX"\r\n* LIST (\\HasNoChildren \\Junk) "/" "[Gmail]/Spam"\r\n${tag} OK\r\n`);
        else if (up.startsWith('EXAMINE')) { box = /"([^"]+)"/.exec(cmd)[1]; sock.write(`* 3 EXISTS\r\n${tag} OK [READ-ONLY] done\r\n`); }
        else if (up.startsWith('UID SEARCH')) {
          const from = /FROM "([^"]+)"/.exec(cmd);
          const list = msgs.filter((m) => m.box === box && (!from || m.from.includes(from[1]))).map((m) => m.uid);
          sock.write(`* SEARCH${list.length ? ' ' + list.join(' ') : ''}\r\n${tag} OK\r\n`);
        } else if (up.startsWith('UID FETCH')) {
          const uids = /UID FETCH ([\d,]+)/i.exec(cmd)[1].split(',').map(Number);
          for (const m of msgs.filter((x) => x.box === box && uids.includes(x.uid))) {
            const d = new Date(m.at); const mon = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][d.getUTCMonth()];
            const idate = `${String(d.getUTCDate()).padStart(2, '0')}-${mon}-${d.getUTCFullYear()} ${d.toISOString().slice(11, 19)} +0000`;
            sock.write(`* ${m.uid} FETCH (UID ${m.uid} INTERNALDATE "${idate}" BODY[]<0> {${m.raw.length}}\r\n`); sock.write(m.raw); sock.write(')\r\n');
          }
          sock.write(`${tag} OK\r\n`);
        } else if (up.startsWith('LOGOUT')) { sock.write(`* BYE\r\n${tag} OK\r\n`); sock.end(); }
        else sock.write(`${tag} BAD unknown\r\n`);
      }
    });
    sock.on('error', () => {});
  });
  return { srv, seen };
}

(async () => {
  const NOW = Date.parse('2026-11-29T05:15:00Z');
  const OTHER = Buffer.from(CRLF(`From: Ngân hàng <otp@bank.vn>\nSubject: Ma OTP 999999\nDate: x\nContent-Type: text/plain\n\nMa OTP cua quy khach: 999999\n`));
  const msgs = [
    { uid: 5, box: 'INBOX', from: 'bank.vn', at: NOW - 60e3, raw: OTHER },
    { uid: 7, box: 'INBOX', from: 'notion.so', at: NOW - 40 * 60e3, raw: MAIL_NOTION('111111', 'x') },
    { uid: 9, box: 'INBOX', from: 'notion.so', at: NOW - 2 * 60e3, raw: MAIL_NOTION('483920', 'x') },
    { uid: 3, box: '[Gmail]/Spam', from: 'github.com', at: NOW - 60e3, raw: Buffer.from(CRLF(`From: GitHub <noreply@github.com>\nSubject: [GitHub] Please verify your device\nContent-Type: text/plain\n\nVerification code: 778899\n`)) },
  ];
  const { srv, seen } = fakeImap({ now: NOW, msgs });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const conf = { host: '127.0.0.1', port: srv.address().port, secure: false, user: 'me@gmail.com', pass: 'good' };

  const r = await M.findVerification(conf, { domain: 'notion.so', now: NOW });
  ok(r.found && r.code === '483920' && /verify-email/.test(r.link) && r.from === 'notify@mail.notion.so', 'IMAP: lấy mã + link của mail mới nhất đúng tên miền');
  ok(!JSON.stringify(r).includes('999999') && !JSON.stringify(r).includes('111111'), 'không lấy mail của trang khác hay mail cũ quá 15 phút');
  ok(seen.some((c) => /^EXAMINE "INBOX"/.test(c)) && !seen.some((c) => /^SELECT|STORE|EXPUNGE|COPY|MOVE|APPEND/i.test(c)) && seen.filter((c) => /UID FETCH/.test(c)).every((c) => /BODY\.PEEK\[\]/.test(c)), 'mở hộp thư chỉ đọc (EXAMINE + BODY.PEEK): không đánh dấu đã đọc, không xoá');
  ok(!seen.some((c) => /FETCH [\d,]*5[,\s]/.test(c) && /FROM/.test(c)), 'tìm theo người gửi trước khi quét hộp thư');
  const gh = await M.findVerification(conf, { domain: 'github.com', now: NOW });
  ok(gh.found && gh.code === '778899', 'tìm cả trong thư rác (hộp \\Junk)');
  const none = await M.findVerification(conf, { domain: 'shopee.vn', now: NOW });
  ok(!none.found, 'không có mail thì báo chưa thấy');
  let slept = 0;
  const w = await M.waitVerification(conf, { domain: 'shopee.vn', waitSeconds: 20, everyMs: 8000, sleep: async (ms) => { slept += ms; }, now: (() => { let t = NOW; return () => (t += 4000); })() });
  ok(!w.found && slept >= 8000, 'chờ mail: hỏi lại theo chu kỳ tới hết giờ');
  let badErr = null; try { await M.findVerification({ ...conf, pass: 'sai' }, { domain: 'notion.so', now: NOW }); } catch (e) { badErr = e; }
  ok(badErr && badErr.auth && /mật khẩu ứng dụng/.test(badErr.message), 'sai mật khẩu ứng dụng thì báo rõ');
  let oe = null; try { M.cleanConf({ user: 'a@outlook.com', pass: 'x' }); } catch (e) { oe = e; }
  ok(oe && /OAuth/.test(oe.message), 'Outlook báo chưa hỗ trợ (cần OAuth)');
  const cg = M.cleanConf({ user: 'me@gmail.com', pass: 'abcd efgh ijkl mnop' });
  ok(cg.host === 'imap.gmail.com' && cg.port === 993 && cg.pass === 'abcdefghijklmnop', 'Gmail: tự điền máy chủ, bỏ dấu cách của mật khẩu ứng dụng');

  // ---------- Studio: /api/browser/mail* ----------
  const T = fs.mkdtempSync(path.join(os.tmpdir(), 'shubsignup-')); const WS = path.join(T, 'ws');
  const ai = { register: () => {}, ask: async () => ({ ok: true, content: [] }), callTool: async () => ({ text: 'ok' }) };
  const json = (res, code, o) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(o)); };
  const body = (req) => new Promise((rs) => { let b = ''; req.on('data', (d) => (b += d)); req.on('end', () => { try { rs(JSON.parse(b || '{}')); } catch { rs({}); } }); });
  const mailImpl = { ...M, cleanConf: (b) => ({ ...M.cleanConf({ ...b, host: '127.0.0.1' }), port: conf.port, secure: false }), waitVerification: (c, o) => M.findVerification(c, { domain: o.domain, now: NOW }) };
  const H = socinBrowser({ WS, json, body, ai, pollMs: 300, mail: mailImpl });
  const st = http.createServer(async (req, res) => {
    const u = new URL(req.url, 'http://x'); const origin = req.headers.origin;
    const extOk = !!origin && /^(chrome|moz)-extension:\/\/[a-z0-9-]{10,64}$/i.test(origin) && H.extPath(u.pathname);
    const originOk = !origin || /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(origin) || extOk;
    if ((req.method !== 'GET' && !originOk) || (origin && /-extension:/.test(origin) && !extOk)) return json(res, 403, { error: 'forbidden' });
    if (await H(req, res, u)) return; json(res, 404, {});
  });
  await new Promise((rs) => st.listen(0, '127.0.0.1', rs));
  const base = `http://127.0.0.1:${st.address().port}`;
  const EXT = 'chrome-extension://abcdefghijklmnopabcdefghijklmnop';
  const call = async (p, data, h = {}, method = 'POST') => { const x = await fetch(base + p, { method, headers: { 'content-type': 'application/json', ...h }, body: method === 'POST' ? JSON.stringify(data || {}) : undefined }); let j = {}; try { j = await x.json(); } catch {} return { status: x.status, j }; };
  const code = (await call('/api/browser/code', {})).j.code;
  const tok = (await call('/api/browser/pair', { code, name: 'Chrome' }, { origin: EXT })).j.token;
  const AUTH = { origin: EXT, authorization: 'Bearer ' + tok };

  ok((await call('/api/browser/mail', { domain: 'notion.so' }, { origin: EXT })).status === 401, 'mail: tiện ích phải có khoá ghép');
  const nc = await call('/api/browser/mail', { domain: 'notion.so' }, AUTH);
  ok(nc.status === 200 && !nc.j.ok && /chưa bật Mail xác minh/.test(nc.j.error), 'chưa bật Mail xác minh thì báo cách bật');
  ok((await call('/api/browser/mail-config', { user: 'me@gmail.com', pass: 'good' }, { origin: EXT })).status === 403, 'tiện ích không tự cài hộp thư được');
  const bad = await call('/api/browser/mail-config', { user: 'me@gmail.com', pass: 'sai' });
  ok(bad.status === 400 && /mật khẩu ứng dụng/.test(bad.j.error) && !(await call('/api/browser/mail-config', null, {}, 'GET')).j.configured, 'sai mật khẩu thì không lưu');
  const on = await call('/api/browser/mail-config', { user: 'me@gmail.com', pass: 'good' });
  ok(on.status === 200 && on.j.configured && on.j.user === 'me@gmail.com' && !('pass' in on.j), 'bật Mail xác minh sau khi đăng nhập thử được');
  const mf = path.join(WS, 'socin-studio', 'mail.json');
  ok((fs.statSync(mf).mode & 0o777) === 0o600, 'mật khẩu ứng dụng lưu file mode 600');
  const stj = (await call('/api/browser/status', null, {}, 'GET')).j;
  ok(stj.mail.configured && !JSON.stringify(stj).includes('"good"'), 'trang Studio thấy trạng thái, không lộ mật khẩu');
  ok((await call('/api/browser/mail', { domain: 'javascript:alert(1)' }, AUTH)).status === 400, 'tên miền lạ bị từ chối');
  const got = await call('/api/browser/mail', { domain: 'notion.so', waitSeconds: 5 }, AUTH);
  ok(got.j.ok && got.j.found && got.j.code === '483920' && /verify-email/.test(got.j.link), 'tiện ích nhận mã + link qua Studio');
  ok((await call('/api/browser/status', null, {}, 'GET')).j.log.some((l) => /Mail xác minh từ notion\.so \(có mã\)/.test(l.text) && !/483920/.test(l.text)), 'nhật ký ghi có mail, không ghi mã');
  await call('/api/browser/mail-clear', {});
  ok(!fs.existsSync(mf) && !(await call('/api/browser/mail-config', null, {}, 'GET')).j.configured, 'tắt Mail xác minh thì xoá mật khẩu đã lưu');

  srv.close(); st.close();
  console.log(`\n${pass} đạt, ${fail} lỗi`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
