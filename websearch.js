// Socin Studio: tìm web ngay trên máy, để AI tự tìm khi cần mà không phụ thuộc admin Socin đã bật tìm web hay chưa.
// Thứ tự trong lệnh web_search (socinai.js): máy chủ Socin (nếu đã đăng nhập và admin đã bật) → nguồn trên máy này.
// Nguồn trên máy:
//   - duckduckgo: không cần khoá (đọc trang kết quả bản HTML của DuckDuckGo). Mặc định, đủ dùng cá nhân; có thể bị chặn nếu tìm dồn dập.
//   - brave / tavily: khoá API riêng của người dùng (gói miễn phí), ổn định hơn.
//   - searxng: máy SearXNG tự host (cần bật định dạng json).
// Cấu hình lưu ở <workspace>/socin-studio/websearch.json (mode 600), không dùng .env. Kết quả cùng định dạng với máy chủ Socin
// ("[1] tiêu đề — địa chỉ") để khung chat hiện chip Nguồn như cũ.

const LIMITS = { queryChars: 300, maxResults: 10, snippetChars: 400, cacheMs: 10 * 60 * 1000 };
const PROVIDERS = {
  duckduckgo: { label: 'DuckDuckGo (không cần khoá)', needsKey: false, needsUrl: false, help: 'Mặc định, không cần đăng ký. Tìm dồn dập có thể bị DuckDuckGo tạm chặn: khi đó cài khoá Brave hoặc Tavily.' },
  brave: { label: 'Brave Search API', needsKey: true, needsUrl: false, help: 'Tạo khoá ở api-dashboard.search.brave.com (gói Free 2.000 lượt/tháng).' },
  tavily: { label: 'Tavily', needsKey: true, needsUrl: false, help: 'Tạo khoá tvly-… ở app.tavily.com (1.000 lượt/tháng miễn phí).' },
  searxng: { label: 'SearXNG tự host', needsKey: false, needsUrl: true, help: 'Địa chỉ máy SearXNG, ví dụ http://127.0.0.1:8888; cần bật định dạng json trong settings.yml (search.formats).' },
};
// Nguồn: auto = máy chủ Socin trước (khi đã đăng nhập và admin bật), không được thì tìm trên máy; socin = chỉ máy chủ Socin; device = chỉ trên máy.
const SOURCES = ['auto', 'socin', 'device'];

class SearchError extends Error { constructor(m, code = 502) { super(m); this.code = code; } }

const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const s = (v) => (typeof v === 'string' ? v : '');
const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'", '#x27': "'", nbsp: ' ' };
const clean = (t, n) => String(t || '').replace(/<[^>]+>/g, '').replace(/&(amp|lt|gt|quot|#39|#x27|nbsp);/g, (m, e) => ENT[e] || m).replace(/&#(\d+);/g, (m, d) => String.fromCodePoint(+d)).replace(/\s+/g, ' ').trim().slice(0, n);

/** Chuẩn hoá cấu hình người dùng gửi lên / đọc từ file. */
function cleanConfig(c) {
  const x = isObj(c) ? c : {};
  const provider = PROVIDERS[x.provider] ? x.provider : 'duckduckgo';
  const source = SOURCES.includes(x.source) ? x.source : 'auto';
  const key = s(x.key).trim().slice(0, 200);
  let url = s(x.url).trim().slice(0, 200).replace(/\/+$/, '');
  if (url && !/^https?:\/\/[\w.-]+(:\d+)?(\/[\w./-]*)?$/.test(url)) url = '';
  return { provider, source, key, url };
}
const ready = (c) => (!PROVIDERS[c.provider].needsKey || !!c.key) && (!PROVIDERS[c.provider].needsUrl || !!c.url);
/** Cấu hình cho giao diện: không trả khoá. */
const publicConfig = (c) => ({ provider: c.provider, source: c.source, url: c.url, has_key: !!c.key, ready: ready(c), providers: Object.entries(PROVIDERS).map(([id, p]) => ({ id, ...p })), sources: SOURCES });

/** Chỉ http(s), bỏ trùng địa chỉ, cắt đoạn trích. */
function normalizeHits(raw, n) {
  const seen = new Set(); const out = [];
  for (const r of raw) {
    let u; try { u = new URL(s(r.url)); } catch { continue; }
    if (!/^https?:$/.test(u.protocol)) continue;
    u.hash = ''; const k = u.href.replace(/\/$/, '');
    if (seen.has(k)) continue; seen.add(k);
    const pub = clean(r.published, 40);
    out.push({ title: clean(r.title, 200) || u.hostname, url: u.href, snippet: clean(r.snippet, LIMITS.snippetChars), site: u.hostname.replace(/^www\./, ''), ...(pub ? { published: pub } : {}) });
    if (out.length >= n) break;
  }
  return out;
}

/** Trang kết quả bản HTML của DuckDuckGo → [{ title, url, snippet }]. Địa chỉ thật nằm trong tham số uddg của link chuyển hướng; bỏ quảng cáo. */
function parseDdg(html) {
  const out = []; const h = String(html || '');
  const re = /<a[^>]+class="[^"]*\bresult__a\b[^"]*"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/g;
  let m;
  while ((m = re.exec(h))) {
    let href = m[1].replace(/&amp;/g, '&');
    if (href.startsWith('//')) href = 'https:' + href;
    try { const u = new URL(href, 'https://duckduckgo.com'); if (/duckduckgo\.com$/.test(u.hostname) && u.searchParams.get('uddg')) href = u.searchParams.get('uddg'); if (/duckduckgo\.com$/.test(new URL(href).hostname)) continue; } catch { continue; }
    if (/[?&]ad_provider=|\/y\.js\?/.test(href)) continue;
    const rest = h.slice(re.lastIndex, re.lastIndex + 4000);
    const next = rest.search(/class="[^"]*\bresult__a\b/);
    const seg = next >= 0 ? rest.slice(0, next) : rest;
    const sn = /class="[^"]*\bresult__snippet\b[^"]*"[^>]*>([\s\S]*?)<\/(a|div|td)>/.exec(seg);
    out.push({ title: m[2], url: href, snippet: sn ? sn[1] : '' });
  }
  return out;
}

const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36';
const DDG_REGION = { vi: 'vn-vi', en: 'us-en', ja: 'jp-jp', ko: 'kr-kr', zh: 'cn-zh', fr: 'fr-fr', de: 'de-de' };

/** Một lượt tìm trên máy theo cấu hình. Lỗi trả tiếng Việt, không lộ khoá. */
async function search(cfg, q, n = 6, lang = 'vi', fetchImpl = fetch) {
  const c = cleanConfig(cfg);
  const query = String(q || '').replace(/\s+/g, ' ').trim().slice(0, LIMITS.queryChars); if (query.length < 2) throw new SearchError('Thiếu câu tìm', 400);
  if (!ready(c)) throw new SearchError(`Nguồn tìm ${PROVIDERS[c.provider].label} chưa đủ cài đặt (${PROVIDERS[c.provider].needsKey ? 'thiếu khoá' : 'thiếu địa chỉ'}). Mở nút Model → Tìm web.`, 409);
  const count = Math.min(Math.max(Math.round(Number(n)) || 6, 1), LIMITS.maxResults);
  const lg = /^[a-z]{2}$/.test(String(lang || '')) ? lang : 'vi';
  const call = async (url, init, as = 'json') => {
    let r;
    try { r = await fetchImpl(url, { ...init, headers: { accept: as === 'json' ? 'application/json' : 'text/html', 'user-agent': as === 'json' ? 'socin-studio' : UA, ...(init.headers || {}) }, signal: AbortSignal.timeout(20000) }); }
    catch { throw new SearchError(c.provider === 'searxng' ? 'Không kết nối được máy SearXNG (kiểm tra địa chỉ)' : 'Không kết nối được dịch vụ tìm web (mất mạng?)'); }
    if (!r.ok && !(c.provider === 'duckduckgo' && r.status === 202)) {
      const why = r.status === 401 || r.status === 403 ? 'Dịch vụ tìm web từ chối khoá (sai, hết hạn, hoặc SearXNG chưa bật định dạng json)' : r.status === 429 ? 'Dịch vụ tìm web đang giới hạn tốc độ hoặc hết hạn mức tháng' : `Dịch vụ tìm web trả lỗi ${r.status}`;
      throw new SearchError(why, r.status === 429 ? 429 : 502);
    }
    return as === 'json' ? r.json().catch(() => null) : r.text();
  };
  if (c.provider === 'brave') {
    const j = await call(`https://api.search.brave.com/res/v1/web/search?q=${encodeURIComponent(query)}&count=${count}&search_lang=${encodeURIComponent(lg)}&safesearch=moderate`, { method: 'GET', headers: { 'x-subscription-token': c.key } });
    const rs = isObj(j) && isObj(j.web) && Array.isArray(j.web.results) ? j.web.results : [];
    return normalizeHits(rs.filter(isObj).map((r) => ({ title: r.title, url: r.url, snippet: r.description, published: r.page_age || r.age })), count);
  }
  if (c.provider === 'tavily') {
    const j = await call('https://api.tavily.com/search', { method: 'POST', headers: { authorization: 'Bearer ' + c.key, 'content-type': 'application/json' }, body: JSON.stringify({ query, max_results: count, search_depth: 'basic', include_answer: false, include_raw_content: false }) });
    const rs = isObj(j) && Array.isArray(j.results) ? j.results : [];
    return normalizeHits(rs.filter(isObj).map((r) => ({ title: r.title, url: r.url, snippet: r.content, published: r.published_date })), count);
  }
  if (c.provider === 'searxng') {
    const j = await call(`${c.url}/search?q=${encodeURIComponent(query)}&format=json&language=${encodeURIComponent(lg)}&safesearch=1`, { method: 'GET', headers: c.key ? { authorization: 'Bearer ' + c.key } : {} });
    const rs = isObj(j) && Array.isArray(j.results) ? j.results : [];
    return normalizeHits(rs.filter(isObj).map((r) => ({ title: r.title, url: r.url, snippet: r.content, published: r.publishedDate })), count);
  }
  const html = await call('https://html.duckduckgo.com/html/', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ q: query, kl: DDG_REGION[lg] || 'wt-wt' }).toString() }, 'html');
  const hits = normalizeHits(parseDdg(html), count);
  if (!hits.length && /anomaly|captcha|challenge/i.test(html)) throw new SearchError('DuckDuckGo đang tạm chặn tìm tự động từ máy này. Đợi ít phút, hoặc cài khoá Brave/Tavily ở nút Model → Tìm web.', 429);
  return hits;
}

/** Kết quả dạng chữ có đánh số để model trích nguồn [1], [2]… (giống máy chủ Socin). */
function hitsText(q, hits, via) {
  if (!hits.length) return `Không có kết quả cho "${q}". Thử từ khoá khác (có thể bằng tiếng Anh).`;
  return [`Kết quả tìm web cho "${q}"${via ? ` (${via})` : ''} (trích nguồn bằng [số](địa chỉ); cần chi tiết thì đọc trang bằng web_read):`, ...hits.map((h, i) => `[${i + 1}] ${h.title} — ${h.url}${h.published ? ` (${h.published})` : ''}\n${h.snippet}`)].join('\n\n');
}

/** Bộ đệm 10 phút để AI hỏi lại cùng câu không tốn lượt. */
function makeCache(now = () => Date.now()) {
  const m = new Map();
  return {
    get(k) { const v = m.get(k); return v && now() - v.at < LIMITS.cacheMs ? v.hits : null; },
    set(k, hits) { if (m.size > 200) m.delete(m.keys().next().value); m.set(k, { at: now(), hits }); },
  };
}

/** Dòng ngày giờ đưa vào ngữ cảnh: model biết hôm nay là ngày nào để tự nhận ra khi cần tìm thông tin mới. */
function todayLine(d = new Date()) {
  const p = (x) => String(x).padStart(2, '0');
  return `Hôm nay là ${p(d.getDate())}/${p(d.getMonth() + 1)}/${d.getFullYear()}, ${p(d.getHours())}:${p(d.getMinutes())} giờ máy người dùng. Kiến thức có sẵn của bạn có thể đã cũ: câu hỏi về tin tức, giá, tỷ giá, thời tiết, lịch, phiên bản phần mềm, sự kiện gần đây, hay có chữ "mới nhất", "hiện nay", "hôm nay" thì tự gọi web_search trước rồi trả lời kèm nguồn, không cần hỏi người dùng.`;
}

module.exports = { LIMITS, PROVIDERS, SOURCES, SearchError, cleanConfig, ready, publicConfig, normalizeHits, parseDdg, search, hitsText, makeCache, todayLine };
