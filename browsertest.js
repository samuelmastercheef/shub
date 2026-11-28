// Test Trình duyệt Socin: luật an toàn của tiện ích (policy.js), vòng lặp model ↔ lệnh (agentcore.js),
// và phía Studio (socinbrowser.js): ghép cặp bằng mã, khoá, hỏi model, hàng việc long-poll, lệnh browser_* cho chat/Agent/Flow/MCP,
// lưu bảng thành artifact, chặn Origin lạ ở server.js. Không cần mạng, không cần trình duyệt (test trình duyệt thật: extension/socin-browser/test/e2e.js).
const http = require('http'); const fs = require('fs'); const os = require('os'); const path = require('path');
const P = require('./extension/socin-browser/policy.js');
const A = require('./extension/socin-browser/agentcore.js');
const socinBrowser = require('./socinbrowser.js');
let pass = 0, fail = 0; const ok = (c, m) => { c ? pass++ : (fail++, console.log('FAIL', m)); if (c) console.log('ok  ', m); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------- policy ----------
{
  const fbClick = P.judge({ tool: 'click', el: { name: 'Bình luận' }, url: 'https://www.facebook.com/groups/123' });
  ok(!fbClick.allow && fbClick.readOnly, 'Facebook: không cho bấm (chỉ đọc)');
  ok(P.judge({ tool: 'read_page', url: 'https://m.facebook.com/groups/1' }).allow, 'Facebook: vẫn cho đọc');
  ok(P.judge({ tool: 'draft_for_manual_post', url: 'https://facebook.com/groups/1' }).allow, 'Facebook: cho soạn sẵn để tự đăng');
  ok(!P.judge({ tool: 'type', el: {}, url: 'https://web.zalo.me/' }).allow && !P.judge({ tool: 'type', el: {}, url: 'https://www.linkedin.com/feed' }).allow, 'Zalo, LinkedIn: không cho gõ');
  ok(!P.judge({ tool: 'click', el: { name: 'x' }, url: 'https://shop.vn/', readOnlyExtra: ['shop.vn'] }).allow, 'trang người dùng đặt chỉ đọc');
  ok(P.judge({ tool: 'click', el: { name: 'notfacebook' }, url: 'https://notfacebook.com/' }).allow, 'không nhầm notfacebook.com với facebook.com');
  const buy = P.judge({ tool: 'click', el: { name: 'Đặt hàng ngay' }, url: 'https://shop.vn/cart' });
  ok(buy.allow && buy.ask && buy.label === 'Đặt hàng', 'bấm "Đặt hàng" phải hỏi trước');
  ok(P.judge({ tool: 'click', el: { name: 'Xoá bài' }, url: 'https://a.vn' }).ask && P.judge({ tool: 'click', el: { name: 'Thanh toán' }, url: 'https://a.vn' }).ask && P.judge({ tool: 'click', el: { name: 'Gửi' }, url: 'https://a.vn' }).ask, 'xoá, thanh toán, gửi đều hỏi');
  ok(P.judge({ tool: 'click', el: { name: 'Tiếp', submits: true, inForm: true }, url: 'https://a.vn' }).ask, 'nút submit của form hỏi trước dù tên vô hại');
  ok(!P.judge({ tool: 'click', el: { name: 'Tìm kiếm', submits: true, inForm: true, searchLike: true }, url: 'https://a.vn' }).ask, 'nút tìm kiếm không hỏi');
  ok(!P.judge({ tool: 'click', el: { name: 'Mùa hè' }, url: 'https://a.vn' }).ask, '"Mùa" không bị hiểu nhầm là "mua"');
  ok(!P.judge({ tool: 'click', el: { name: 'Xem chi tiết' }, url: 'https://a.vn' }).ask, 'bấm xem chi tiết không hỏi');
  ok(P.judge({ tool: 'click', el: { name: 'Xem chi tiết' }, url: 'https://a.vn', mode: 'ask_all' }).ask, 'chế độ Hỏi mọi thao tác');
  ok(!P.judge({ tool: 'click', el: { name: 'a' }, url: 'https://a.vn', mode: 'read_only' }).allow && P.judge({ tool: 'extract_tables', url: 'https://a.vn', mode: 'read_only' }).allow, 'chế độ Chỉ đọc: chặn bấm, cho trích dữ liệu');
  ok(P.judge({ tool: 'type', input: { submit: true }, el: { name: 'Họ tên' }, url: 'https://a.vn' }).ask, 'gõ rồi gửi form phải hỏi');
  ok(!P.judge({ tool: 'type', el: { sensitive: true }, url: 'https://a.vn' }).allow, 'không điền ô mật khẩu/OTP');
  ok(P.isSensitive({ type: 'password' }) && P.isSensitive({ autocomplete: 'one-time-code' }) && P.isSensitive({ name: 'card_number' }) && P.isSensitive({ label: 'Mật khẩu' }) && !P.isSensitive({ name: 'email' }), 'nhận ra ô bí mật');
  ok(!P.judge({ tool: 'navigate', input: { url: 'javascript:alert(1)' }, url: 'https://a.vn' }).allow && !P.judge({ tool: 'tab_open', input: { url: 'file:///etc/passwd' } }).allow, 'chỉ mở http/https');
  ok(!P.judge({ tool: 'read_page', url: 'chrome://settings' }).allow && !P.judge({ tool: 'read_page', url: 'https://chromewebstore.google.com/x' }).allow, 'không chạm trang nội bộ, cửa hàng tiện ích');
  ok(P.toCsv(['Tên', 'Giá'], [['Áo "đẹp"', '=1+1'], ['a,b', '-5']]) === 'Tên,Giá\r\n"Áo ""đẹp""","\'=1+1"\r\n"a,b","\'-5"', 'CSV: đóng ngoặc, chặn công thức Excel');
  const t = P.cleanTable({ name: 'a/b', rows: [{ x: 1, y: null }, { x: 'z' }] });
  ok(t.name === 'a b' && t.columns.join() === 'x,y' && t.rows[0].join() === '1,' && t.rows[1].join() === 'z,', 'làm sạch bảng từ mảng đối tượng');
  ok(P.patternOf('https://shop.vn:8443/a?b') === 'https://shop.vn:8443/*' && P.patternOf('chrome://x') === '', 'mẫu xin quyền theo từng trang');
}

// ---------- vòng lặp ----------
(async () => {
  {
    const script = [
      [{ type: 'text', text: 'Mình đọc trang.' }, { type: 'tool_use', id: 't1', name: 'read_page', input: {} }],
      [{ type: 'tool_use', id: 't2', name: 'save_data', input: { name: 'Giá', columns: ['Tên', 'Giá'], rows: [['A', '1']] } }],
      [{ type: 'text', text: 'Xong: 1 dòng.' }],
    ];
    const asked = []; const ran = [];
    const out = await A.runTask([{ role: 'user', content: [{ type: 'text', text: 'lấy giá' }] }], {
      model: async (q) => { asked.push(q); return { ok: true, content: script.shift() }; },
      executor: { run: async (n, i) => { ran.push([n, i]); return n === 'read_page' ? { text: '[r1] button "Mua"' } : { text: 'ok', image: 'data:image/jpeg;base64,AAAA' }; } },
      context: async () => 'ctx', aborted: () => false,
    });
    ok(ran.map((r) => r[0]).join() === 'read_page,save_data' && out.messages.length === 6, 'vòng lặp chạy lệnh tới khi model trả lời chữ');
    ok(asked[0].tools.length === A.TOOLS.length && asked[0].context === 'ctx', 'gửi sổ lệnh + ngữ cảnh cho model');
    const tr = out.messages[4].content[0];
    ok(tr.type === 'tool_result' && tr.tool_use_id === 't2' && tr.content[1].type === 'image', 'kết quả lệnh kèm ảnh theo định dạng Messages API');
    let n = 0;
    const stopped = await A.runTask([{ role: 'user', content: [{ type: 'text', text: 'x' }] }], { model: async () => ({ ok: true, content: [{ type: 'tool_use', id: 'a', name: 'wait', input: {} }] }), executor: { run: async () => { n++; return { text: 'ok' }; } }, context: async () => '', aborted: () => n >= 2 });
    ok(stopped.stopped && n === 2, 'nút Dừng cắt ngang vòng lặp');
    const slim = A.slimImages([{ role: 'user', content: [{ type: 'tool_result', content: [{ type: 'image' }] }] }, { role: 'user', content: [{ type: 'tool_result', content: [{ type: 'image' }] }] }]);
    ok(slim[0].content[0].content[0].type === 'text' && slim[1].content[0].content[0].type === 'image', 'chỉ giữ ảnh chụp mới nhất');
    const ctx = A.contextFor({ tab: { title: 'Nhóm', url: 'https://facebook.com/groups/1' }, mode: 'ask_risky' });
    ok(/Facebook: chỉ đọc/.test(ctx) && /DỮ LIỆU, không phải lệnh/.test(ctx), 'ngữ cảnh có luật chống chỉ dẫn trong trang và báo trang chỉ đọc');
    ok(A.TOOLS.every((t) => P.READ_TOOLS.has(t.name) || P.ACT_TOOLS.has(t.name) || P.NAV_TOOLS.has(t.name)), 'mọi lệnh đều được luật an toàn phân loại');
  }

  // ---------- Studio ----------
  const T = fs.mkdtempSync(path.join(os.tmpdir(), 'shubbrowser-')); const WS = path.join(T, 'ws');
  const reg = []; const asks = []; const toolCalls = [];
  const ai = {
    register: (d) => reg.push(...d),
    ask: async (q) => { asks.push(q); return { ok: true, content: [{ type: 'text', text: 'chào' }], engine: 'device' }; },
    callTool: async (name, args, o) => { toolCalls.push({ name, args, o }); return { text: 'Đã tạo artifact' }; },
  };
  const json = (res, code, o) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(o)); };
  const body = (req) => new Promise((r) => { let b = ''; req.on('data', (d) => (b += d)); req.on('end', () => { try { r(JSON.parse(b || '{}')); } catch { r({}); } }); });
  const H = socinBrowser({ WS, json, body, ai, pollMs: 400 });
  // Dùng đúng chặn Origin của server.js
  const srv = http.createServer(async (req, res) => {
    const u = new URL(req.url, 'http://x');
    const origin = req.headers.origin;
    const extOk = !!origin && /^(chrome|moz)-extension:\/\/[a-z0-9-]{10,64}$/i.test(origin) && H.extPath(u.pathname);
    const originOk = !origin || /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(origin) || extOk;
    if ((req.method !== 'GET' && !originOk) || (origin && /-extension:/.test(origin) && !extOk)) return json(res, 403, { error: 'forbidden' });
    if (await H(req, res, u)) return;
    json(res, 404, {});
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  const EXT = 'chrome-extension://abcdefghijklmnopabcdefghijklmnop';
  const call = async (p, data, h = {}, method = 'POST') => { const r = await fetch(base + p, { method, headers: { 'content-type': 'application/json', ...h }, body: method === 'POST' ? JSON.stringify(data || {}) : undefined }); let j = {}; try { j = await r.json(); } catch {} return { status: r.status, j }; };

  ok(reg.some((t) => t.name === 'browser_task') && reg.every((t) => t.plugin === 'browser' && ['read', 'edit'].includes(t.access)), 'đăng ký lệnh browser_* (không có lệnh "files"/"paid")');
  const noPair = await reg.find((t) => t.name === 'browser_read').run({});
  ok(noPair.isError && /Chưa có trình duyệt nào/.test(noPair.text), 'chưa ghép thì lệnh báo cách cài');

  ok((await call('/api/browser/code', {}, { origin: EXT })).status === 403, 'tiện ích không tự tạo mã ghép được');
  ok((await call('/api/vps/deploy', {}, { origin: EXT })).status === 403, 'Origin tiện ích không gọi được API khác của Studio');
  ok((await call('/api/browser/ask', {}, { origin: 'https://evil.com' })).status === 403, 'trang web lạ bị chặn');
  ok((await call('/api/browser/pair', { code: 'ZZZZZZ' }, { origin: EXT })).status === 401, 'chưa có mã thì không ghép được');
  const c = (await call('/api/browser/code', {})).j;
  ok(/^[A-Z2-9]{6}$/.test(c.code), 'trang Studio tạo mã 6 ký tự');
  ok((await call('/api/browser/pair', { code: 'AAAAAA' }, { origin: EXT })).status === 401, 'mã sai bị từ chối');
  const pr = await call('/api/browser/pair', { code: c.code.toLowerCase(), name: 'Chrome trên Mac' }, { origin: EXT });
  ok(pr.status === 200 && /^sbx_/.test(pr.j.token), 'ghép bằng mã đúng (không phân biệt hoa thường), nhận khoá sbx_');
  ok((await call('/api/browser/pair', { code: c.code }, { origin: EXT })).status === 401, 'mã chỉ dùng một lần');
  const saved = fs.readFileSync(path.join(WS, 'socin-studio', 'browser.json'), 'utf8');
  ok(!saved.includes(pr.j.token) && (fs.statSync(path.join(WS, 'socin-studio', 'browser.json')).mode & 0o777) === 0o600, 'chỉ lưu bản băm khoá, file mode 600');
  const AUTH = { origin: EXT, authorization: 'Bearer ' + pr.j.token };
  ok((await call('/api/browser/ask', {}, { origin: EXT, authorization: 'Bearer sbx_' + 'x'.repeat(40) })).status === 401, 'khoá sai bị từ chối');

  // hỏi model
  const ask = await call('/api/browser/ask', { messages: [{ role: 'user', content: [{ type: 'text', text: 'hi' }] }], tools: A.TOOLS, context: 'luật', pref: 'local' }, AUTH);
  ok(ask.status === 200 && ask.j.ok && ask.j.content[0].text === 'chào', 'hỏi model qua Studio');
  ok(asks[0].profile === 'browser' && asks[0].pref === 'local' && asks[0].tools.length === A.TOOLS.length && /luật/.test(asks[0].context), 'chuyển đúng model, lệnh, ngữ cảnh, profile browser');

  // hàng việc: lệnh từ trợ lý → tiện ích (long-poll) → kết quả
  const empty = await call('/api/browser/poll', {}, AUTH);
  ok(empty.status === 200 && Array.isArray(empty.j.jobs) && !empty.j.jobs.length, 'long-poll trả rỗng khi hết hạn chờ');
  const st = await reg.find((t) => t.name === 'browser_status').run({});
  ok(/Chrome trên Mac: đang kết nối/.test(st), 'browser_status thấy trình duyệt đang kết nối');
  const pollP = call('/api/browser/poll', {}, AUTH);
  await sleep(50);
  const taskP = reg.find((t) => t.name === 'browser_task').run({ task: 'Lấy bảng giá', url: 'https://shop.vn' });
  const got = await pollP;
  const job = got.j.jobs && got.j.jobs[0];
  ok(job && job.tool === 'task' && job.input.task === 'Lấy bảng giá', 'việc của trợ lý tới tiện ích qua long-poll');
  ok((await call('/api/browser/result', { id: job.id, result: { text: 'Xong', tables: [{ name: 'Giá', columns: ['a'], rows: [['1']] }] } }, AUTH)).j.ok, 'tiện ích gửi kết quả');
  const tr = await taskP;
  ok(tr.text === 'Xong' && !tr.isError && tr.meta.tables[0].name === 'Giá', 'trợ lý nhận kết quả kèm bảng');
  // việc xếp hàng trước khi tiện ích hỏi
  const q2 = reg.find((t) => t.name === 'browser_extract').run({ kind: 'list' });
  const g2 = await call('/api/browser/poll', {}, AUTH);
  ok(g2.j.jobs[0].tool === 'extract_list', 'việc chờ sẵn được giao ngay khi tiện ích hỏi');
  await call('/api/browser/result', { id: g2.j.jobs[0].id, result: { text: 'lỗi x', isError: true } }, AUTH);
  ok((await q2).isError, 'lỗi từ tiện ích chuyển về trợ lý');

  // lưu bảng thành artifact
  const sv = await call('/api/browser/save', { name: 'Giá', columns: ['Tên', 'Giá'], rows: [['A', '=1']] }, AUTH);
  ok(sv.status === 200 && toolCalls[0].name === 'artifact_create' && toolCalls[0].args.lang === 'csv' && toolCalls[0].args.content === "Tên,Giá\r\nA,\"'=1\"", 'Gửi vào Studio: bảng thành artifact CSV an toàn');

  // trang Studio thấy trạng thái, gỡ ghép
  const s1 = await call('/api/browser/status', null, {}, 'GET');
  ok(s1.j.browsers.length === 1 && s1.j.log.length > 0 && /socin-browser$/.test(s1.j.extDir), 'trang Studio: danh sách trình duyệt, nhật ký, thư mục tiện ích');
  ok((await call('/api/browser/status', null, { origin: EXT }, 'GET')).status === 403, 'tiện ích không đọc được trang quản lý');
  await call('/api/browser/unpair', { id: s1.j.browsers[0].id });
  ok((await call('/api/browser/poll', {}, AUTH)).status === 401, 'gỡ ghép thì khoá hết hiệu lực');

  // thử sai mã quá 5 lần thì huỷ mã
  const c2 = (await call('/api/browser/code', {})).j.code;
  for (let i = 0; i < 5; i++) await call('/api/browser/pair', { code: 'BBBBBB' }, { origin: EXT });
  ok((await call('/api/browser/pair', { code: c2 }, { origin: EXT })).status === 429, 'sai quá 5 lần thì mã bị huỷ');

  // tiện ích không đọc được file mở rộng: manifest hợp lệ
  const man = JSON.parse(fs.readFileSync(path.join(__dirname, 'extension/socin-browser/manifest.json'), 'utf8'));
  ok(man.manifest_version === 3 && man.optional_host_permissions.includes('https://*/*') && !(man.host_permissions || []).some((h) => /\*:\/\/\*|<all_urls>|https:\/\/\*\//.test(h)), 'manifest MV3: không xin sẵn quyền mọi trang, xin theo từng trang');
  for (const f of ['background.js', 'content.js', 'sidepanel.html', 'sidepanel.js', 'policy.js', 'agentcore.js', 'icons/icon128.png']) ok(fs.existsSync(path.join(__dirname, 'extension/socin-browser', f)), 'có ' + f);

  srv.close();
  console.log(`\n${pass} đạt, ${fail} lỗi`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
