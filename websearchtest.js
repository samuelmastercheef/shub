// Test tìm web trên máy (websearch.js) + lệnh web_search tự chuyển nguồn (socinai.js). Không cần mạng: fetch giả.
const fs = require('fs');
const os = require('os');
const path = require('path');
const W = require('./websearch.js');
const AI = require('./public/aicore.js');

let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log('ok  ', m); } else { fail++; console.log('FAIL', m); } };
const J = (status, data) => ({ ok: status < 300, status, json: async () => data, text: async () => JSON.stringify(data), headers: new Map() });
const H = (status, html) => ({ ok: status < 300, status, json: async () => null, text: async () => html, headers: new Map() });

const DDG = `<html><body>
<div class="result results_links results_links_deep result--ad"><a rel="nofollow" class="result__a" href="https://duckduckgo.com/y.js?ad_provider=bing&amp;u3=x">Quảng cáo</a></div>
<div class="result results_links"><h2 class="result__title"><a rel="nofollow" class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fsjc.com.vn%2Fgia-vang&amp;rut=abc">Giá vàng <b>SJC</b> hôm nay</a></h2>
<a class="result__snippet" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fsjc.com.vn%2Fgia-vang">Bảng giá vàng &amp; bạc cập nhật 10/12</a></div>
<div class="result results_links"><h2 class="result__title"><a rel="nofollow" class="result__a" href="https://vnexpress.net/gia-vang">Giá vàng - VnExpress</a></h2>
<a class="result__snippet">Tin giá vàng mới nhất</a></div>
<div class="result"><a class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fsjc.com.vn%2Fgia-vang%23top">Trùng</a></div>
</body></html>`;

(async () => {
  // ---- phân tích trang DuckDuckGo ----
  const raw = W.parseDdg(DDG);
  ok(raw.length === 3 && raw[0].url === 'https://sjc.com.vn/gia-vang' && raw[1].url === 'https://vnexpress.net/gia-vang', 'DuckDuckGo: lấy địa chỉ thật từ uddg, bỏ quảng cáo');
  const hits = W.normalizeHits(raw, 6);
  ok(hits.length === 2 && hits[0].title === 'Giá vàng SJC hôm nay' && hits[0].snippet === 'Bảng giá vàng & bạc cập nhật 10/12' && hits[0].site === 'sjc.com.vn', 'bỏ thẻ HTML, giải mã &amp;, bỏ trùng địa chỉ (#)');

  // ---- cấu hình ----
  const c0 = W.cleanConfig({});
  ok(c0.provider === 'duckduckgo' && c0.source === 'auto' && W.ready(c0), 'mặc định: Tự động + DuckDuckGo, dùng được ngay không cần khoá');
  ok(!W.ready(W.cleanConfig({ provider: 'brave' })) && W.ready(W.cleanConfig({ provider: 'brave', key: 'k' })), 'Brave cần khoá');
  ok(W.cleanConfig({ provider: 'searxng', url: 'javascript:alert(1)' }).url === '' && W.cleanConfig({ provider: 'searxng', url: 'http://127.0.0.1:8888/' }).url === 'http://127.0.0.1:8888', 'địa chỉ SearXNG chỉ nhận http(s)');
  ok(!('key' in W.publicConfig(W.cleanConfig({ provider: 'tavily', key: 'tvly-secret' }))) && W.publicConfig(W.cleanConfig({ provider: 'tavily', key: 'x' })).has_key, 'giao diện không nhận lại khoá');

  // ---- gọi nhà cung cấp ----
  const seen = [];
  const f = async (url, init) => {
    seen.push({ url, init });
    if (url === 'https://html.duckduckgo.com/html/') return H(200, DDG);
    if (url.startsWith('https://api.search.brave.com/')) return init.headers['x-subscription-token'] === 'bk' ? J(200, { web: { results: [{ title: 'B', url: 'https://b.vn/', description: 'brave' }] } }) : J(401, {});
    if (url === 'https://api.tavily.com/search') return J(200, { results: [{ title: 'T', url: 'https://t.vn/a', content: 'tavily' }] });
    if (url.startsWith('http://127.0.0.1:8888/search')) return J(200, { results: [{ title: 'S', url: 'https://s.vn/', content: 'searx' }] });
    throw new Error('offline');
  };
  const d = await W.search({}, 'giá vàng', 5, 'vi', f);
  ok(d.length === 2 && /q=gi%C3%A1\+v%C3%A0ng|q=gi%C3%A1%20v%C3%A0ng/.test(seen[0].init.body) && /kl=vn-vi/.test(seen[0].init.body), 'DuckDuckGo: POST câu tìm + vùng vn-vi');
  ok((await W.search({ provider: 'brave', key: 'bk' }, 'x y', 3, 'vi', f))[0].snippet === 'brave', 'Brave: khoá ở header');
  let e1 = ''; try { await W.search({ provider: 'brave', key: 'zz-wrong-key' }, 'x y', 3, 'vi', f); } catch (e) { e1 = e.message; }
  ok(/từ chối khoá/.test(e1) && !/zz-wrong-key/.test(e1), 'Brave sai khoá: báo tiếng Việt, không lộ khoá');
  ok((await W.search({ provider: 'tavily', key: 'tk' }, 'x y', 3, 'vi', f))[0].url === 'https://t.vn/a', 'Tavily');
  ok((await W.search({ provider: 'searxng', url: 'http://127.0.0.1:8888' }, 'x y', 3, 'vi', f))[0].site === 's.vn', 'SearXNG tự host (cho phép địa chỉ máy này)');
  let e2 = ''; try { await W.search({}, 'x y', 3, 'vi', async () => H(202, '<html>anomaly detected</html>')); } catch (e) { e2 = e.message; }
  ok(/tạm chặn/.test(e2), 'DuckDuckGo chặn: gợi ý cài khoá Brave/Tavily');
  ok(/Hôm nay là \d\d\/\d\d\/\d{4}/.test(W.todayLine(new Date(2026, 11, 10, 9, 5))) && W.todayLine(new Date(2026, 11, 10, 9, 5)).includes('10/12/2026, 09:05'), 'dòng ngày giờ cho model');

  // ---- model nhỏ trên máy luôn có lệnh tìm web ----
  const many = Array.from({ length: 60 }, (_, i) => ({ name: 'cmd_' + i, description: 'x' })).concat([{ name: 'web_search', description: 'tìm' }, { name: 'web_read', description: 'đọc' }]);
  const lt = AI.localTools(many).map((t) => t.name);
  ok(lt.length === 40 && lt[0] === 'web_search' && lt[1] === 'web_read', 'model trên máy: web_search, web_read luôn nằm trong 40 lệnh');

  // ---- lệnh web_search trong Studio: tự chọn nguồn ----
  const WS = fs.mkdtempSync(path.join(os.tmpdir(), 'wst-'));
  const json = (res, code, obj) => { res.code = code; res.body = obj; };
  const body = async (req) => req.body || {};
  let socinMode = 'off';
  const calls = [];
  const fetchImpl = async (url, init = {}) => {
    calls.push(url);
    if (url.startsWith('https://app.socin.test/api/integration/creator/search/status')) return J(200, { enabled: socinMode === 'on', provider: socinMode === 'on' ? 'brave' : null });
    if (url.startsWith('https://app.socin.test/api/integration/creator/search')) return socinMode === 'on' ? J(200, { hits: [{ title: 'Từ Socin', url: 'https://socin.vn/', site: 'socin.vn' }], text: '[1] Từ Socin — https://socin.vn/\nok' }) : J(409, { error: 'not_configured', message: 'Admin Socin chưa bật tìm web (Cài đặt → Tìm web)' });
    if (url.startsWith('https://app.socin.test/api/integration/creator/ai/agent')) return J(200, { content: [{ type: 'text', text: 'xong' }], _ctx: JSON.parse(init.body).context });
    return f(url, init);
  };
  const ai = require('./socinai')({ WS, cfg: { port: 1 }, json, body, ROOT: __dirname, fetchImpl });
  const names = (await ai.allTools(true)).map((t) => t.name);
  ok(names.includes('web_search'), 'chưa đăng nhập Socin vẫn có web_search');
  const a = await ai.callTool('web_search', { q: 'giá vàng hôm nay' }, { mode: 'read' });
  ok(!a.isError && /tìm trên máy qua DuckDuckGo/.test(a.text) && a.sources[0].site === 'sjc.com.vn', 'chưa đăng nhập: tìm ngay trên máy, có nguồn');

  const credPath = path.join(WS, 'creator', 'settings.json'); // khoá Socin dùng chung với S Creator
  fs.mkdirSync(path.dirname(credPath), { recursive: true });
  fs.writeFileSync(credPath, JSON.stringify({ socin: { baseUrl: 'https://app.socin.test', token: 'spcr_x' } }));

  calls.length = 0;
  const b = await ai.callTool('web_search', { q: 'tỷ giá usd' }, { mode: 'read' });
  ok(!b.isError && /DuckDuckGo/.test(b.text) && calls[0].includes('/creator/search?') && calls.some((u) => u.includes('duckduckgo')), 'admin Socin chưa bật: hỏi Socin trước rồi tự tìm trên máy');
  socinMode = 'on';
  const c = await ai.callTool('web_search', { q: 'tỷ giá euro' }, { mode: 'read' });
  ok(!c.isError && /Từ Socin/.test(c.text) && c.sources[0].site === 'socin.vn', 'admin Socin đã bật: dùng máy chủ Socin');

  const res = {};
  await ai({ method: 'POST', body: { source: 'device' } }, res, new URL('http://x/api/ai/websearch'));
  ok(res.code === 200 && res.body.source === 'device', 'đổi nguồn: Chỉ trên máy');
  calls.length = 0;
  const dv = await ai.callTool('web_search', { q: 'tỷ giá yen' }, { mode: 'read' });
  ok(!dv.isError && !calls.some((u) => u.includes('app.socin.test')), 'Chỉ trên máy: không gọi máy chủ Socin');
  await ai({ method: 'POST', body: { provider: 'brave', key: 'bk' } }, res, new URL('http://x/api/ai/websearch'));
  const st = JSON.parse(fs.readFileSync(path.join(WS, 'socin-studio', 'websearch.json'), 'utf8'));
  ok(st.key === 'bk' && (fs.statSync(path.join(WS, 'socin-studio', 'websearch.json')).mode & 0o777) === 0o600 && res.body.has_key && !('key' in res.body), 'khoá lưu mode 600, không trả về giao diện');
  const g = {}; await ai({ method: 'GET' }, g, new URL('http://x/api/ai/websearch'));
  ok(g.body.linked && g.body.socin && g.body.socin.enabled && g.body.provider === 'brave', 'trạng thái: nguồn trên máy + máy chủ Socin');
  const t = {}; await ai({ method: 'POST', body: { q: 'thử' } }, t, new URL('http://x/api/ai/websearch/test'));
  ok(t.body.ok && t.body.sources[0].site === 'b.vn', 'nút Thử tìm');

  console.log(`\n${pass} đạt, ${fail} lỗi`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
