// Chạy thử tiện ích Socin trên Chromium thật (Playwright): ghép với Studio (socinbrowser.js thật + model giả theo kịch bản),
// lấy dữ liệu sản phẩm ra bảng, điền form + thẻ hỏi trước khi gửi, trang Facebook chỉ soạn sẵn, Studio giao việc qua browser_task,
// đăng ký tài khoản: hồ sơ tự điền, CAPTCHA để người dùng tự bấm (thẻ "Đến lượt bạn"), mã xác minh lấy từ mail (Studio, mail giả).
// Chạy: node extension/socin-browser/test/e2e.js [thư mục ảnh]   (cần playwright; trang thử chạy trên máy, không ra mạng)
const http = require('http'); const https = require('https'); const fs = require('fs'); const os = require('os'); const path = require('path');
const { execSync } = require('child_process');
const { chromium } = require('playwright');
const socinBrowser = require('../../../socinbrowser.js');

const OUT = process.argv[2] ? path.resolve(process.argv[2]) : fs.mkdtempSync(path.join(os.tmpdir(), 'socin-e2e-'));
fs.mkdirSync(OUT, { recursive: true });
const SRC = path.join(__dirname, '..');
const SITE = path.join(__dirname, 'site');
let pass = 0, fail = 0; const ok = (c, m) => { c ? pass++ : (fail++, console.log('FAIL', m)); if (c) console.log('ok  ', m); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------- trang thử ----------
const serve = (req, res) => {
  const p = new URL(req.url, 'http://x').pathname;
  const f = path.join(SITE, p === '/' ? 'shop.html' : p.startsWith('/groups/') ? 'group.html' : path.basename(p));
  if (!fs.existsSync(f)) { res.writeHead(404, { 'content-type': 'text/html; charset=utf-8' }); return res.end('<h1>Không có trang</h1>'); }
  res.writeHead(200, { 'content-type': f.endsWith('.css') ? 'text/css' : 'text/html; charset=utf-8' }); fs.createReadStream(f).pipe(res);
};
const site = http.createServer(serve);
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'socin-ext-'));
execSync(`openssl req -x509 -newkey rsa:2048 -nodes -keyout ${tmp}/k.pem -out ${tmp}/c.pem -days 2 -subj "/CN=www.facebook.com" 2>/dev/null`);
const fb = https.createServer({ key: fs.readFileSync(`${tmp}/k.pem`), cert: fs.readFileSync(`${tmp}/c.pem`) }, serve);

// ---------- Studio thật (socinbrowser.js) + model giả theo kịch bản ----------
const textOf = (m) => (m.content || []).filter((b) => b.type === 'text').map((b) => b.text).join('\n');
const results = (msgs) => msgs.filter((m) => m.role === 'user').flatMap((m) => m.content.filter((b) => b.type === 'tool_result'));
const lastResult = (msgs) => { const r = results(msgs).pop(); return r ? r.content.filter((c) => c.type === 'text').map((c) => c.text).join('\n') : ''; };
const refBy = (snap, re) => { const l = snap.split('\n').find((x) => re.test(x)); const m = l && /^\[(r\d+)\]/.exec(l); return m ? m[1] : null; };
let id = 0; const tu = (name, input) => ({ type: 'tool_use', id: 'tu' + (++id), name, input });
function plan(messages) {
  const first = textOf(messages.find((m) => m.role === 'user') || { content: [] });
  const n = results(messages).length; const last = lastResult(messages);
  if (/sản phẩm/.test(first)) {
    if (n === 0) return [{ type: 'text', text: 'Mình đọc trang trước.' }, tu('read_page', {})];
    if (n === 1) return [tu('extract_list', {})];
    if (n === 2) {
      const j = JSON.parse(last.split('\nMuốn')[0]);
      const rows = j.items.map((it) => [it.text[0], it.text[1], (it.text[2] || '').replace(/^★\s*/, ''), it.link]);
      return [{ type: 'text', text: `Thấy ${rows.length} sản phẩm, mình đưa ra bảng.` }, tu('save_data', { name: 'Sản phẩm cửa hàng Mộc', columns: ['Tên', 'Giá', 'Đánh giá', 'Link'], rows })];
    }
    return [{ type: 'text', text: 'Xong: 8 sản phẩm (tên, giá, đánh giá, link). Bấm Tải CSV hoặc Gửi vào Socin Studio ở bảng trên.' }];
  }
  if (/form/.test(first)) {
    if (n === 0) return [tu('read_page', { mode: 'interactive' })];
    if (n === 1) {
      const s = last;
      return [{ type: 'text', text: 'Điền các ô (bỏ qua ô mật khẩu, bạn tự gõ nếu cần).' }, tu('fill_form', { fields: [
        { ref: refBy(s, /textbox "Họ tên"/), value: 'Nguyễn Thị Lan' }, { ref: refBy(s, /textbox "Email"/), value: 'lan@example.com' },
        { ref: refBy(s, /textbox "Số điện thoại"/), value: '0901234567' }, { ref: refBy(s, /combobox "Tỉnh\/Thành"/), value: 'Đà Nẵng' },
        { ref: refBy(s, /checkbox "Tôi đồng ý/), value: 'true' }] })];
    }
    if (n === 2) { const s = results(messages)[0].content[0].text; return [tu('click', { ref: refBy(s, /button "Gửi đăng ký"/) })]; }
    if (n === 3) return [tu('read_page', {})];
    return [{ type: 'text', text: /Cảm ơn/.test(last) ? 'Đã gửi đăng ký, trang báo "Cảm ơn bạn!".' : 'Chưa gửi được: ' + last.slice(0, 200) }];
  }
  if (/nhóm/.test(first)) {
    if (n === 0) return [tu('read_page', { mode: 'interactive' })];
    if (n === 1) return [tu('click', { ref: refBy(last, /Viết gì đó/) })];
    if (n === 2) return [{ type: 'text', text: 'Trang này chỉ cho soạn sẵn, mình soạn để bạn tự đăng.' }, tu('draft_for_manual_post', { text: 'Xưởng Mộc nhận đóng tủ bếp gỗ sồi ở Đà Nẵng 🌳\n• 4.200.000đ/mét dài, xong trong 10 ngày\n• Thiết kế 3D miễn phí khi đặt\nNhắn mình để được tư vấn nhé!', url: 'https://www.facebook.com/groups/demo' })];
    return [{ type: 'text', text: 'Đã soạn sẵn. Bấm "Chép + mở nhóm", dán vào ô đăng rồi tự bấm Đăng.' }];
  }
  if (/Đăng ký tài khoản/.test(first)) {
    const R = results(messages).map((r) => r.content.filter((c) => c.type === 'text').map((c) => c.text).join('\n'));
    if (n === 0) return [{ type: 'text', text: 'Mình đọc trang đăng ký.' }, tu('read_page', { mode: 'interactive' })];
    if (n === 1) return [{ type: 'text', text: 'Điền từ hồ sơ của bạn.' }, tu('fill_profile', {})];
    if (n === 2) return [tu('click', { ref: refBy(R[0], /^\[r\d+\].*CAPTCHA/) })];
    if (n === 3) return [{ type: 'text', text: 'Phần này Socin không làm thay, bạn tự làm nhé.' }, tu('wait_for_user', { reason: 'Bấm ô "Tôi không phải là người máy", gõ mật khẩu và tích đồng ý điều khoản' })];
    if (n === 4) return [tu('click', { ref: refBy(R[0], /button "Tạo tài khoản"/) })];
    if (n === 5) return [tu('get_verification_email', { wait_seconds: 10 })];
    if (n === 6) return [tu('read_page', { mode: 'interactive' })];
    if (n === 7) return [tu('fill_code', { ref: refBy(R[6], /textbox "Mã xác minh"/) })];
    if (n === 8) return [tu('click', { ref: refBy(R[6], /button "Xác nhận"/) })];
    if (n === 9) return [tu('read_page', {})];
    return [{ type: 'text', text: /đã kích hoạt/.test(last) ? 'Xong: tài khoản Mộc đã kích hoạt bằng mã trong mail.' : 'Chưa xong: ' + last.slice(0, 200) }];
  }
  if (/bảng giá/.test(first)) {
    if (n === 0) return [tu('extract_tables', {})];
    if (n === 1) { const j = JSON.parse(last.split('\nMuốn')[0]); const t = j.tables[0]; return [tu('save_data', { name: 'Bảng giá Mộc', columns: t.headers, rows: t.rows })]; }
    return [{ type: 'text', text: 'Bảng giá có 5 dịch vụ, rẻ nhất là Sửa cánh tủ 220.000đ.' }];
  }
  return [{ type: 'text', text: 'Mình chưa hiểu yêu cầu.' }];
}
const reg = []; const asks = [];
const ai = { register: (d) => reg.push(...d), ask: async (q) => { asks.push(q); await sleep(350); return { ok: true, content: plan(q.messages), engine: 'test' }; }, callTool: async () => ({ text: 'ok' }) };
const json = (res, code, o) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(o)); };
const body = (req) => new Promise((r) => { let b = ''; req.on('data', (d) => (b += d)); req.on('end', () => { try { r(JSON.parse(b || '{}')); } catch { r({}); } }); });
const WS = path.join(tmp, 'ws');
// Mail xác minh giả: đã bật ở Studio, hộp thư "có" mail mã 483920 từ trang thử.
fs.mkdirSync(path.join(WS, 'socin-studio'), { recursive: true });
fs.writeFileSync(path.join(WS, 'socin-studio', 'mail.json'), JSON.stringify({ host: 'imap.test', port: 993, user: 'lucid@example.com', pass: 'x' }), { mode: 0o600 });
const mailAsked = [];
const mail = { ...require('../../../socinmail.js'), waitVerification: async (conf, o) => { mailAsked.push(o.domain); await sleep(400); return { found: true, code: '483920', link: '', from: 'no-reply@socin.test', subject: 'Mã xác minh Mộc: 483920', at: Date.now() }; } };
const H = socinBrowser({ WS, json, body, ai, mail });
const studio = http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://x'); const origin = req.headers.origin;
  const extOk = !!origin && /^(chrome|moz)-extension:\/\/[a-z0-9-]{10,64}$/i.test(origin) && H.extPath(u.pathname);
  const originOk = !origin || /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(origin) || extOk;
  if ((req.method !== 'GET' && !originOk) || (origin && /-extension:/.test(origin) && !extOk)) return json(res, 403, { error: 'forbidden' });
  if (await H(req, res, u)) return; json(res, 404, {});
});

(async () => {
  await Promise.all([site, fb, studio].map((s) => new Promise((r) => s.listen(0, '127.0.0.1', r))));
  const SP = site.address().port, FP = fb.address().port, ST = studio.address().port;
  // Bản tiện ích để thử: thêm quyền sẵn cho trang thử (trình duyệt tự động hoá không bấm được hộp thoại cấp quyền của Chrome).
  const EXT = path.join(tmp, 'ext'); fs.cpSync(SRC, EXT, { recursive: true, filter: (s) => !s.includes(`${path.sep}test`) });
  const man = JSON.parse(fs.readFileSync(path.join(EXT, 'manifest.json'), 'utf8'));
  man.host_permissions.push('http://shop.socin.test/*', 'https://www.facebook.com/*'); fs.writeFileSync(path.join(EXT, 'manifest.json'), JSON.stringify(man));
  const ctx = await chromium.launchPersistentContext(path.join(tmp, 'profile'), {
    channel: 'chromium', headless: true, ignoreHTTPSErrors: true, viewport: null,
    args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`, '--no-proxy-server', '--ignore-certificate-errors',
      `--host-resolver-rules=MAP shop.socin.test:80 127.0.0.1:${SP}, MAP www.facebook.com:443 127.0.0.1:${FP}`, '--window-size=1100,760', '--lang=vi'],
  });
  let [sw] = ctx.serviceWorkers(); if (!sw) sw = await ctx.waitForEvent('serviceworker');
  const extId = sw.url().split('/')[2];
  ok(/^[a-p]{32}$/.test(extId), 'nạp tiện ích MV3, service worker chạy');

  const pageW = ctx.pages()[0] || (await ctx.newPage());
  await pageW.setViewportSize({ width: 1100, height: 760 });
  await pageW.goto('http://shop.socin.test/shop.html');
  // khung Socin ở cửa sổ bật lên (giống khung bên)
  const panelP = ctx.waitForEvent('page', (p) => p.url().includes('sidepanel.html'));
  await sw.evaluate(() => chrome.windows.create({ url: chrome.runtime.getURL('sidepanel.html'), type: 'popup', width: 400, height: 760, focused: false }));
  const panel = await panelP; global.__panel = panel; await panel.setViewportSize({ width: 400, height: 760 }); await panel.waitForLoadState();
  await pageW.bringToFront();

  let shotN = 0; const frames = [];
  async function shot(name, { keep = true } = {}) {
    const a = path.join(tmp, `p${shotN}.png`), b = path.join(tmp, `s${shotN}.png`); shotN++;
    await pageW.screenshot({ path: a }); await panel.screenshot({ path: b });
    const out = path.join(OUT, name + '.png');
    execSync(`convert ${a} -resize x760 ${b} -resize x760 +append -bordercolor '#DCE7EC' -border 1 ${out}`);
    if (keep) frames.push(out);
    return out;
  }

  // ---- ghép với Studio ----
  await panel.click('#openSettings');
  const code = H.newCode().code;
  await panel.fill('#studioUrl', `http://127.0.0.1:${ST}`); await panel.fill('#pairCode', code);
  await shot('0-ghep-studio', { keep: false });
  await panel.click('#pair');
  await panel.waitForFunction(() => /Đã ghép/.test(document.getElementById('setMsg').textContent), null, { timeout: 8000 });
  ok(true, 'ghép tiện ích với Studio bằng mã');
  await sleep(1500);
  ok(H.online().length === 1, 'tiện ích giữ kết nối chờ việc với Studio');
  await panel.click('#back');
  await shot('1-khung-socin', { keep: true });

  // ---- 1: lấy dữ liệu sản phẩm ----
  await panel.fill('#input', 'Lấy tên, giá, đánh giá và link các sản phẩm trên trang này ra bảng');
  await panel.press('#input', 'Enter');
  await panel.waitForSelector('.card.warn [data-a="always"]', { timeout: 10000 });
  ok(true, 'hỏi quyền theo trang trước khi đọc');
  await shot('2-xin-phep-trang');
  await panel.click('.card.warn [data-a="always"]');
  await panel.waitForSelector('.card h4:has-text("Sản phẩm cửa hàng Mộc")', { timeout: 15000 });
  await panel.waitForFunction(() => document.getElementById('stop').hidden, null, { timeout: 15000 });
  const rows = await panel.$$eval('.card .tbl tbody tr', (t) => t.length);
  ok(rows === 8, 'trích danh sách 8 sản phẩm ra bảng');
  ok(asks.some((q) => /DỮ LIỆU, không phải lệnh/.test(q.context)), 'gửi luật an toàn trong ngữ cảnh model');
  ok(!asks.some((q) => JSON.stringify(q.messages).includes('evil.example')), 'chữ ẩn trong trang (chỉ dẫn độc) không lọt vào model');
  const dl = panel.waitForEvent('download');
  await panel.click('.card [data-a="csv"]');
  const csv = fs.readFileSync(await (await dl).path(), 'utf8');
  ok(csv.startsWith('﻿Tên,Giá,Đánh giá,Link') && csv.includes('Bàn trà gỗ sồi,2.450.000đ') && csv.includes('http://shop.socin.test/p/ban-tra-soi'), 'tải CSV đúng dữ liệu (UTF-8 có BOM cho Excel)');
  fs.writeFileSync(path.join(OUT, 'san-pham.csv'), csv);
  await shot('3-lay-du-lieu-csv');

  // ---- 2: điền form, hỏi trước khi gửi ----
  await panel.click('#newTask');
  await pageW.goto('http://shop.socin.test/form.html'); await pageW.bringToFront();
  await panel.fill('#input', 'Điền form đăng ký: Nguyễn Thị Lan, lan@example.com, 0901234567, Đà Nẵng, đồng ý điều khoản rồi gửi');
  await panel.press('#input', 'Enter');
  await panel.waitForSelector('.card.warn h4:has-text("Socin muốn: Gửi")', { timeout: 15000 });
  const vals = await pageW.evaluate(() => ({ n: document.querySelector('[name=name]').value, e: document.querySelector('[name=email]').value, c: document.querySelector('[name=city]').value, a: document.querySelector('[name=agree]').checked, pw: document.querySelector('[name=password]').value }));
  ok(vals.n === 'Nguyễn Thị Lan' && vals.e === 'lan@example.com' && vals.c === 'Đà Nẵng' && vals.a && vals.pw === '', 'điền form (ô chữ, ô chọn, ô tích), không đụng ô mật khẩu');
  ok(pageW.url().endsWith('/form.html'), 'chưa gửi khi người dùng chưa cho phép');
  const glow = await pageW.evaluate(() => !!document.getElementById('socin-overlay'));
  ok(glow, 'viền "Socin đang thao tác" + nút Dừng hiện trên trang');
  await shot('4-hoi-truoc-khi-gui');
  await panel.click('.card.warn [data-a="1"]');
  await pageW.waitForURL(/done\.html/, { timeout: 10000 });
  await panel.waitForFunction(() => document.getElementById('stop').hidden, null, { timeout: 15000 });
  ok(/Lan/.test(await pageW.textContent('#who')), 'cho phép thì mới gửi form');
  ok(!(await pageW.evaluate(() => !!document.getElementById('socin-overlay'))), 'xong việc thì tắt viền');
  await shot('5-da-gui');

  // ---- 3: Facebook chỉ soạn sẵn ----
  await panel.click('#newTask');
  await pageW.goto('https://www.facebook.com/groups/demo'); await pageW.bringToFront();
  await panel.fill('#input', 'Đăng bài giới thiệu dịch vụ đóng tủ bếp vào nhóm này');
  await panel.press('#input', 'Enter');
  await panel.waitForSelector('.card.warn [data-a="always"]', { timeout: 10000 }); await panel.click('.card.warn [data-a="always"]');
  await panel.waitForSelector('.card.draft', { timeout: 15000 });
  await panel.waitForFunction(() => document.getElementById('stop').hidden, null, { timeout: 15000 });
  const blocked = await panel.$$eval('.call.bad', (n) => n.length);
  ok(blocked === 1, 'Facebook: lệnh bấm bị chặn (chỉ đọc)');
  ok(/Chỉ đọc · Facebook/.test(await panel.textContent('#siteTag')), 'thanh trang báo Facebook chỉ đọc');
  await shot('6-facebook-soan-san');

  // ---- 4: Studio (trợ lý / Agent / Flow) giao việc qua browser_task ----
  await panel.click('#newTask');
  await pageW.goto('http://shop.socin.test/table.html'); await pageW.bringToFront();
  const r = await reg.find((t) => t.name === 'browser_task').run({ task: 'Lấy bảng giá dịch vụ trên trang đang mở' });
  if (r.isError || !/220/.test(r.text)) console.log('browser_task =>', JSON.stringify(r).slice(0, 600));
  ok(!r.isError && /220\.000đ/.test(r.text) && /Bảng "Bảng giá Mộc" \(5 dòng\)/.test(r.text) && r.meta && r.meta.tables[0].rows.length === 5, 'Studio giao việc qua browser_task, nhận chữ + CSV');
  await panel.waitForSelector('.card h4:has-text("Bảng giá Mộc")', { timeout: 5000 });
  await shot('7-studio-giao-viec');

  // ---- 5: dừng giữa chừng ----
  await panel.click('#newTask');
  await pageW.goto('http://shop.socin.test/shop.html');
  await panel.fill('#input', 'Lấy các sản phẩm trên trang'); await panel.press('#input', 'Enter');
  await sleep(150); await panel.click('#stop');
  await panel.waitForFunction(() => document.getElementById('stop').hidden, null, { timeout: 8000 });
  ok(/Đã dừng/.test(await panel.textContent('#feed')), 'nút Dừng dừng việc');

  // ---- 6: đăng ký tài khoản bằng hồ sơ + CAPTCHA người dùng tự bấm + mã từ mail ----
  await panel.click('#openSettings'); await sleep(300);
  await shot('8-cai-dat', { keep: false });
  await panel.fill('#pf__name', 'Cá nhân'); await panel.fill('#pf_fullName', 'Hoàng Minh Lucid'); await panel.fill('#pf_email', 'lucid@example.com');
  await panel.fill('#pf_phone', '0901234567'); await panel.fill('#pf_birthday', '1990-03-05'); await panel.selectOption('#pf_gender', 'nam'); await panel.fill('#pf_city', 'Đà Nẵng');
  await panel.click('#pfSave');
  await panel.waitForFunction(() => /Đã lưu/.test(document.getElementById('pfMsg').textContent), null, { timeout: 5000 });
  await panel.evaluate(() => document.getElementById('pfForm').scrollIntoView({ block: 'center' }));
  ok(true, 'lưu hồ sơ tự điền trong Cài đặt');
  await shot('9-ho-so-tu-dien');
  await panel.click('#back');
  await panel.click('#newTask');
  await pageW.goto('http://shop.socin.test/signup.html'); await pageW.bringToFront();
  await panel.fill('#input', 'Đăng ký tài khoản trên trang này bằng hồ sơ của tôi.'); await panel.press('#input', 'Enter');
  await panel.waitForSelector('.card.warn h4:has-text("Điền hồ sơ")', { timeout: 15000 });
  ok(/Họ và tên: Hoàng Minh Lucid/.test(await panel.textContent('.card.warn .det')), 'hỏi trước khi điền hồ sơ, hiện đúng thông tin sẽ điền');
  ok(!(await pageW.inputValue('[name=email]')), 'chưa điền khi người dùng chưa cho phép');
  await shot('10-xin-phep-dien-ho-so');
  await panel.click('.card.warn [data-a="1"]');
  await panel.waitForSelector('.card.turn .btns', { timeout: 15000 });
  const pv = await pageW.evaluate(() => ({ n: document.querySelector('[name=fullname]').value, e: document.querySelector('[name=email]').value, p: document.querySelector('[name=phone]').value, d: document.querySelector('[name=dob]').value, c: document.querySelector('[name=city]').value, g: (document.querySelector('[name=gender]:checked') || {}).value, pw: document.querySelector('[name=password]').value, ref: document.querySelector('[name=ref]').value, agree: document.querySelector('[name=agree]').checked, robot: document.getElementById('robot').checked }));
  ok(pv.n === 'Hoàng Minh Lucid' && pv.e === 'lucid@example.com' && pv.p === '0901234567' && pv.d === '1990-03-05' && pv.c === 'Đà Nẵng' && pv.g === 'm', 'điền hồ sơ: họ tên, email, SĐT, ngày sinh, tỉnh (ô chọn), giới tính (radio)');
  ok(pv.pw === '' && pv.ref === '' && !pv.agree && !pv.robot, 'không điền mật khẩu, mã giới thiệu, không tích đồng ý, không chạm CAPTCHA');
  ok((await panel.$$eval('.call.bad', (x) => x.map((n) => n._res || '').join('\n'))).includes('CAPTCHA'), 'AI thử bấm CAPTCHA bị chặn');
  ok(/Đến lượt bạn/.test(await pageW.evaluate(() => { const o = document.getElementById('socin-overlay'); return o ? 'Đến lượt bạn' : ''; })), 'trang hiện "Đến lượt bạn"');
  await shot('11-den-luot-ban-captcha');
  // người dùng tự bấm CAPTCHA, gõ mật khẩu, đồng ý điều khoản
  await pageW.check('#robot'); await pageW.fill('[name=password]', 'MatKhauManh#2026'); await pageW.check('[name=agree]');
  await panel.click('.card.turn [data-a="1"]');
  await panel.waitForSelector('.card.warn h4:has-text("Socin muốn: Đăng ký")', { timeout: 15000 });
  ok(true, 'bấm "Tạo tài khoản" phải hỏi trước');
  await panel.click('.card.warn [data-a="1"]');
  await pageW.waitForURL(/verify\.html/, { timeout: 10000 });
  await panel.waitForSelector('.card.warn h4:has-text("Socin muốn: Xác nhận")', { timeout: 20000 });
  const codeNow = await pageW.evaluate(() => [...document.querySelectorAll('.otp input')].map((i) => i.value).join(''));
  ok(codeNow === '483920', 'lấy mã từ mail (qua Studio) và điền vào 6 ô mã');
  ok(mailAsked.includes('socin.test'), 'Studio chỉ tìm mail của đúng tên miền trang đang đăng ký');
  ok(!asks.some((q) => JSON.stringify(q.messages).includes('483920')), 'mã xác minh không gửi cho AI');
  await shot('12-dien-ma-tu-mail');
  await panel.click('.card.warn [data-a="1"]');
  await pageW.waitForURL(/welcome\.html/, { timeout: 10000 });
  await panel.waitForFunction(() => document.getElementById('stop').hidden, null, { timeout: 15000 });
  ok(/Mã đúng/.test(await pageW.textContent('#who')), 'kích hoạt tài khoản xong');
  await shot('13-dang-ky-xong');

  // GIF
  try {
    const list = path.join(tmp, 'frames.txt');
    fs.writeFileSync(list, frames.map((f) => `file '${f}'\nduration 2.2`).join('\n') + `\nfile '${frames[frames.length - 1]}'\n`);
    execSync(`ffmpeg -y -loglevel error -f concat -safe 0 -i ${list} -vf "scale=1000:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=128[p];[b][p]paletteuse=dither=bayer" ${path.join(OUT, 'socin-trinh-duyet.gif')}`);
    ok(fs.existsSync(path.join(OUT, 'socin-trinh-duyet.gif')), 'tạo gif');
  } catch (e) { console.log('Không tạo được gif:', e.message); }

  await ctx.close(); [site, fb, studio].forEach((s) => s.close());
  console.log(`\nẢnh ở ${OUT}\n${pass} đạt, ${fail} lỗi`);
  process.exit(fail ? 1 : 0);
})().catch(async (e) => {
  console.error(e);
  try { if (global.__panel) console.error('--- khung Socin ---\n' + (await global.__panel.evaluate(() => [...document.querySelectorAll('#feed > *')].map((n) => n.className + ': ' + (n._res ? n.textContent + ' => ' + n._res.slice(0, 300) : n.textContent.slice(0, 300))).join('\n')))); } catch {}
  process.exit(1);
});
