// Khung bên của tiện ích Socin: người dùng giao việc bằng lời, xem từng thao tác, trả lời thẻ xin phép, tải dữ liệu.
const P = window.SocinPolicy;
const A = window.SocinAgent;
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const el = (tag, cls, html) => { const e = document.createElement(tag); if (cls) e.className = cls; if (html !== undefined) e.innerHTML = html; return e; };

let S = { conn: null, mode: 'ask_risky', readOnlyExtra: [], bridge: true, sites: [], profiles: [], profileActive: '' };
let history = [];
let tabId = null;
let job = null; // { aborted, ctl: AbortController, cards:Set, once:Set }

async function load() {
  const s = await chrome.storage.local.get(['conn', 'mode', 'readOnlyExtra', 'bridge', 'sites', 'profiles', 'profileActive']);
  S = { conn: s.conn || null, mode: P.cleanMode(s.mode), readOnlyExtra: Array.isArray(s.readOnlyExtra) ? s.readOnlyExtra : [], bridge: s.bridge !== false, sites: Array.isArray(s.sites) ? s.sites : [], profiles: Array.isArray(s.profiles) ? s.profiles : [], profileActive: s.profileActive || '' };
  $('mode').value = S.mode;
  renderConn();
}
const save = (patch) => { S = { ...S, ...patch }; return chrome.storage.local.set(patch); };

// ---------- kết nối ----------
function renderConn(bridgeStatus) {
  const c = S.conn; const pill = $('pill');
  if (!c) { pill.textContent = 'Chưa kết nối'; pill.className = 'pill off'; $('who').textContent = 'Mở ⚙ để kết nối Socin'; }
  else if (c.kind === 'studio') { pill.textContent = 'Socin Studio'; pill.className = 'pill on'; $('who').textContent = c.name ? 'Đã ghép · ' + c.name : 'Đã ghép với Studio trên máy'; }
  else { pill.textContent = 'AI Socin'; pill.className = 'pill on'; $('who').textContent = c.user ? 'Đăng nhập: ' + c.user : 'Đã đăng nhập Socin'; }
  $('unpair').hidden = !(c && c.kind === 'studio'); $('logout').hidden = !(c && c.kind === 'socin');
  if (c && c.kind === 'studio') { $('studioUrl').value = c.url; $('pref').value = c.pref || 'auto'; }
  if (c && c.kind === 'socin') $('socinUrl').value = c.url;
  $('bridge').checked = S.bridge;
  if (bridgeStatus) $('bridgeStatus').textContent = bridgeStatus.online ? '● Studio đang nhận việc từ trình duyệt này' : bridgeStatus.error ? '○ ' + bridgeStatus.error : '';
}
function setMsg(t, ok) { const m = $('setMsg'); m.textContent = t || ''; m.className = 'msg ' + (ok ? 'ok' : t ? 'bad' : ''); }
function browserName() { const ua = navigator.userAgent; const b = /Edg\//.test(ua) ? 'Edge' : /OPR\//.test(ua) ? 'Opera' : /Brave/.test(ua) ? 'Brave' : 'Chrome'; const os = /Mac/.test(ua) ? 'Mac' : /Windows/.test(ua) ? 'Windows' : /Linux/.test(ua) ? 'Linux' : ''; return `${b}${os ? ' trên ' + os : ''}`; }

$('pair').onclick = async () => {
  const url = $('studioUrl').value.trim().replace(/\/+$/, '') || 'http://127.0.0.1:4777';
  if (!/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(url)) return setMsg('Địa chỉ Studio phải là http://127.0.0.1:<cổng> (Studio chỉ chạy trên máy này).');
  const code = $('pairCode').value.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (code.length < 6) return setMsg('Nhập mã ghép 6 ký tự (Studio → Trình duyệt → Tạo mã ghép).');
  setMsg('Đang ghép…', true);
  try {
    const r = await fetch(url + '/api/browser/pair', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code, name: browserName() }) });
    const d = await r.json().catch(() => ({}));
    if (!r.ok || !d.token) return setMsg(d.error || 'Studio trả ' + r.status);
    await save({ conn: { kind: 'studio', url, token: d.token, pref: $('pref').value, name: browserName() } });
    $('pairCode').value = ''; setMsg('Đã ghép với Socin Studio.', true); renderConn();
    chrome.runtime.sendMessage({ type: 'socin:repoll' }).catch(() => {});
  } catch { setMsg('Không thấy Socin Studio ở ' + url + '. Studio đã bật chưa?'); }
};
$('unpair').onclick = async () => {
  const c = S.conn;
  try { await fetch(c.url + '/api/browser/unpair-self', { method: 'POST', headers: { authorization: 'Bearer ' + c.token } }); } catch {}
  await save({ conn: null }); setMsg('Đã gỡ ghép.', true); renderConn();
};
$('pref').onchange = () => { if (S.conn && S.conn.kind === 'studio') save({ conn: { ...S.conn, pref: $('pref').value } }); };
$('bridge').onchange = () => save({ bridge: $('bridge').checked });
$('login').onclick = async () => {
  const url = $('socinUrl').value.trim().replace(/\/+$/, '') || 'https://app.socin.org';
  if (!/^https:\/\/[\w.-]+(:\d+)?$/.test(url)) return setMsg('Địa chỉ Socin phải là https://…');
  const username = $('user').value.trim(); const password = $('pass').value;
  if (!username || !password) return setMsg('Nhập tên đăng nhập và mật khẩu.');
  const pattern = url + '/*';
  if (!(await chrome.permissions.contains({ origins: [pattern] })) && !(await chrome.permissions.request({ origins: [pattern] }))) return setMsg('Cần cho phép kết nối tới ' + url);
  setMsg('Đang đăng nhập…', true);
  try {
    const r = await fetch(url + '/api/integration/creator/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username, password, device: 'Tiện ích ' + browserName() }) });
    const d = await r.json().catch(() => ({}));
    $('pass').value = '';
    if (r.status === 404) return setMsg('Máy chủ Socin chưa có đăng nhập bằng mật khẩu (cần bản 0.166.0).');
    if (r.status !== 201 || !d.api_key) return setMsg(d.message || 'Socin trả ' + r.status);
    await save({ conn: { kind: 'socin', url, token: d.api_key, user: (d.user && (d.user.name || d.user.username)) || username } });
    setMsg('Đã đăng nhập Socin.', true); renderConn();
  } catch { setMsg('Không kết nối được ' + url); }
};
$('logout').onclick = async () => { await save({ conn: null }); setMsg('Đã đăng xuất.', true); renderConn(); };
document.querySelectorAll('.seg button').forEach((b) => b.onclick = () => {
  document.querySelectorAll('.seg button').forEach((x) => x.classList.toggle('on', x === b));
  $('kStudio').hidden = b.dataset.k !== 'studio'; $('kSocin').hidden = b.dataset.k !== 'socin'; setMsg('');
});

// ---------- cài đặt: trang ----------
const OWN = /^(http:\/\/(127\.0\.0\.1|localhost)|https:\/\/app\.socin\.org)\//;
async function renderSites() {
  const ul = $('allowed'); ul.innerHTML = '';
  if (!S.sites.length) ul.innerHTML = '<li><span class="mut">Chưa cho phép trang nào.</span></li>';
  for (const o of S.sites) {
    const li = el('li', '', `<span>${esc(o.replace(/\/\*$/, ''))}</span>`); const b = el('button', 'ghost', 'Gỡ');
    b.onclick = async () => { await save({ sites: S.sites.filter((x) => x !== o) }); if (!OWN.test(o)) await chrome.permissions.remove({ origins: [o] }).catch(() => {}); renderSites(); refreshSite(); }; li.append(b); ul.append(li);
  }
  const ro = $('readonly'); ro.innerHTML = '';
  const seen = new Set();
  for (const s of P.READONLY_SITES) { if (seen.has(s.name)) continue; seen.add(s.name); ro.append(el('li', '', `<span>${esc(s.name)} <span class="mut">· ${esc(P.READONLY_SITES.filter((x) => x.name === s.name).map((x) => x.host).join(', '))}</span></span><span class="lock">có sẵn</span>`)); }
  for (const h of S.readOnlyExtra) { const li = el('li', '', `<span>${esc(h)}</span>`); const b = el('button', 'ghost', 'Gỡ'); b.onclick = async () => { await save({ readOnlyExtra: S.readOnlyExtra.filter((x) => x !== h) }); renderSites(); refreshSite(); }; li.append(b); ro.append(li); }
}
$('roAddBtn').onclick = async () => {
  const h = $('roAdd').value.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '');
  if (!/^[a-z0-9.-]+\.[a-z]{2,}$/.test(h)) return;
  if (!S.readOnlyExtra.includes(h)) await save({ readOnlyExtra: [...S.readOnlyExtra, h].slice(0, 100) });
  $('roAdd').value = ''; renderSites(); refreshSite();
};
// ---------- cài đặt: hồ sơ tự điền ----------
const pfCur = () => S.profiles.find((p) => p.id === S.profileActive) || S.profiles[0] || null;
function pickProfile(name) {
  if (name) { const n = P.norm(name); const f = S.profiles.find((p) => P.norm(p.name) === n) || S.profiles.find((p) => P.norm(p.name).includes(n)); if (f) return f.data; }
  const c = pfCur(); return c && Object.values(c.data || {}).some((v) => String(v || '').trim()) ? c.data : null;
}
function renderProfile() {
  const sel = $('pfSel'); const cur = pfCur();
  sel.innerHTML = S.profiles.length ? S.profiles.map((p) => `<option value="${esc(p.id)}"${cur && p.id === cur.id ? ' selected' : ''}>${esc(p.name)}</option>`).join('') : '<option value="">Hồ sơ của tôi (chưa lưu)</option>';
  $('pfDel').hidden = !cur;
  const d = (cur && cur.data) || {};
  const box = $('pfForm');
  box.innerHTML = `<label>Tên hồ sơ<input id="pf__name" value="${esc(cur ? cur.name : 'Hồ sơ của tôi')}" autocomplete="off" spellcheck="false"></label>` + P.PROFILE_FIELDS.map(([k, lb]) => {
    if (k === 'gender') return `<label>${esc(lb)}<select id="pf_${k}"><option value="">Không điền</option>${[['nam', 'Nam'], ['nu', 'Nữ'], ['khac', 'Khác']].map(([v, t]) => `<option value="${v}"${P.genderKey(d[k]) === v ? ' selected' : ''}>${t}</option>`).join('')}</select></label>`;
    const type = k === 'birthday' ? 'date' : k === 'email' ? 'email' : k === 'phone' ? 'tel' : 'text';
    return `<label>${esc(lb)}<input id="pf_${k}" type="${type}" value="${esc(d[k] || '')}" autocomplete="off" spellcheck="false"></label>`;
  }).join('');
}
$('pfSel').onchange = async () => { await save({ profileActive: $('pfSel').value }); renderProfile(); };
$('pfNew').onclick = async () => { const id = 'pf' + Date.now().toString(36); await save({ profiles: [...S.profiles, { id, name: 'Hồ sơ ' + (S.profiles.length + 1), data: {} }].slice(0, 10), profileActive: id }); renderProfile(); $('pf__name').focus(); };
$('pfDel').onclick = async () => { const c = pfCur(); if (!c) return; await save({ profiles: S.profiles.filter((p) => p.id !== c.id), profileActive: '' }); renderProfile(); pfMsg('Đã xoá hồ sơ.', true); };
function pfMsg(t, ok) { const m = $('pfMsg'); m.textContent = t || ''; m.className = 'msg ' + (ok ? 'ok' : t ? 'bad' : ''); }
$('pfSave').onclick = async () => {
  const data = {}; for (const [k] of P.PROFILE_FIELDS) data[k] = String($('pf_' + k).value || '').trim().slice(0, 200);
  if (data.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(data.email)) return pfMsg('Email chưa đúng dạng.');
  const name = String($('pf__name').value || '').trim().slice(0, 40) || 'Hồ sơ của tôi';
  const c = pfCur();
  const id = c ? c.id : 'pf' + Date.now().toString(36);
  const list = c ? S.profiles.map((p) => (p.id === id ? { ...p, name, data } : p)) : [...S.profiles, { id, name, data }];
  await save({ profiles: list, profileActive: id }); renderProfile(); pfMsg('✓ Đã lưu hồ sơ.', true);
};

$('openSettings').onclick = () => { $('chatView').hidden = true; $('setView').hidden = false; renderSites(); renderProfile(); pfMsg(''); chrome.runtime.sendMessage({ type: 'socin:pending' }).then((r) => r && renderConn(r.status)).catch(() => {}); };
$('back').onclick = () => { $('setView').hidden = true; $('chatView').hidden = false; };

// ---------- thẻ đang làm ----------
/** Thẻ đang xem ở cửa sổ trình duyệt thường (bỏ qua cửa sổ bật lên của chính Socin). */
async function activeTab() {
  let [t] = await chrome.tabs.query({ active: true, lastFocusedWindow: true, windowType: 'normal' });
  if (!t) { const all = await chrome.tabs.query({ active: true, windowType: 'normal' }); t = all.sort((a, b) => (b.lastAccessed || 0) - (a.lastAccessed || 0))[0]; }
  return t || null;
}
const siteAllowed = (pattern) => S.sites.includes(pattern) || !!(job && job.once.has(pattern));
async function refreshSite() {
  const t = job && tabId ? await chrome.tabs.get(tabId).catch(() => null) : await activeTab();
  const host = t ? P.hostOf(t.url) : '';
  $('host').textContent = host || (t ? 'Trang nội bộ trình duyệt' : 'Không có thẻ');
  $('fav').src = t && t.favIconUrl && /^https?:|^data:/.test(t.favIconUrl) ? t.favIconUrl : 'icons/icon16.png';
  const tag = $('siteTag');
  if (!host) { tag.textContent = ''; tag.className = 'tag'; return; }
  const ro = P.readOnlySite(t.url, S.readOnlyExtra);
  const ok = siteAllowed(P.patternOf(t.url)) && (await chrome.permissions.contains({ origins: [P.patternOf(t.url)] }));
  if (ro) { tag.textContent = '👁 Chỉ đọc · ' + ro.name; tag.className = 'tag ro'; tag.title = ro.why; }
  else if (ok) { tag.textContent = '✓ Đã cho phép'; tag.className = 'tag ok'; tag.title = ''; }
  else { tag.textContent = 'Chưa cho phép'; tag.className = 'tag no'; tag.title = 'Socin sẽ hỏi khi cần'; }
}
chrome.tabs.onActivated.addListener(() => { if (!job) refreshSite(); });
chrome.tabs.onUpdated.addListener((id, ch) => { if (ch.status === 'complete' || ch.url) refreshSite(); });

// ---------- khung chat ----------
const feed = $('feed');
function add(node) { $('empty').hidden = true; feed.append(node); feed.scrollTop = feed.scrollHeight; return node; }
const calls = new Map(); // tool_use id → node
function renderMessages(msgs, from) {
  for (let i = from; i < msgs.length; i++) {
    const m = msgs[i];
    if (m.role === 'assistant') {
      for (const b of m.content) {
        if (b.type === 'text' && b.text.trim()) add(el('div', 'msg-a' + (/^Không hỏi được AI/.test(b.text) ? ' err' : ''), esc(b.text.trim())));
        if (b.type === 'tool_use') {
          const n = add(el('div', 'call run', `<span class="st"></span><span class="tx">${esc(A.describeCall(b.name, b.input))}</span>`));
          n.onclick = () => { const r = n.nextElementSibling; if (r && r.classList.contains('callres')) r.remove(); else if (n._res) n.after(el('div', 'callres', esc(n._res))); };
          calls.set(b.id, n);
        }
      }
    } else if (m.role === 'user') {
      for (const b of m.content) {
        if (b.type === 'tool_result') { const n = calls.get(b.tool_use_id); if (n) { n.classList.remove('run'); n.classList.add(b.is_error ? 'bad' : 'ok'); n._res = (b.content || []).filter((c) => c.type === 'text').map((c) => c.text).join('\n').slice(0, 4000); } }
      }
    }
  }
}

// thẻ xin phép trang
function siteCard({ host, pattern, url, from }) {
  return new Promise((resolve) => {
    const ro = P.readOnlySite(url || 'https://' + host + '/', S.readOnlyExtra);
    const what = ro ? `${ro.name} chỉ cho đọc và soạn sẵn: Socin không bấm, không gõ, không đăng thay bạn.` : 'Socin sẽ đọc trang và thao tác theo yêu cầu. Gửi, đăng, mua, xoá vẫn hỏi lại bạn.';
    const c = add(el('div', 'card warn', `<h4>🔐 Cho phép Socin ${ro ? 'đọc' : ''} trên <b>${esc(host)}</b>?</h4>${from === 'studio' ? '<div class="from">Socin Studio (trợ lý / Agent / Flow) muốn dùng trang này</div>' : ''}<div class="mut small">${esc(what)}</div><div class="btns"><button data-a="once">Chỉ lần này</button><button data-a="always" class="ghost">Luôn cho phép</button><button data-a="no" class="ghost">Không</button></div>`));
    const finish = (ok, text) => { c.querySelector('.btns').replaceWith(el('div', 'done', text)); c.classList.remove('warn'); resolve(ok); };
    c.querySelectorAll('button').forEach((b) => b.onclick = () => {
      const a = b.dataset.a;
      if (a === 'no') return finish(false, 'Đã từ chối.');
      chrome.permissions.request({ origins: [pattern] }).then((ok) => {
        if (!ok) return finish(false, 'Trình duyệt chưa cấp quyền.');
        if (a === 'once' && job && from !== 'studio') job.once.add(pattern);
        if (a === 'always' && !S.sites.includes(pattern)) save({ sites: [...S.sites, pattern].slice(0, 500) });
        finish(true, a === 'once' ? '✓ Cho phép lần này' : '✓ Luôn cho phép'); refreshSite();
      });
    });
    if (job) job.cards.add(() => finish(false, 'Đã dừng.'));
  });
}
// thẻ hỏi trước thao tác rủi ro
function confirmCard({ label, detail, host, from }) {
  return new Promise((resolve) => {
    const c = add(el('div', 'card warn', `<h4>⚠️ Socin muốn: ${esc(label)}</h4><div class="mut small">Trên ${esc(host || 'trang này')}${from === 'studio' ? ' · việc do Socin Studio giao' : ''}</div>${detail ? `<pre class="det">${esc(detail)}</pre>` : ''}<div class="btns"><button data-a="1">Cho phép</button><button data-a="0" class="ghost">Không</button></div>`));
    const finish = (ok, text) => { const b = c.querySelector('.btns'); if (!b) return; b.replaceWith(el('div', 'done', text)); c.classList.remove('warn'); resolve(ok); };
    c.querySelectorAll('button').forEach((b) => b.onclick = () => finish(b.dataset.a === '1', b.dataset.a === '1' ? '✓ Đã cho phép' : 'Đã từ chối'));
    if (job) job.cards.add(() => finish(false, 'Đã dừng.'));
  });
}
// thẻ "Đến lượt bạn": CAPTCHA, mật khẩu, đồng ý điều khoản... người dùng tự làm trên trang rồi bấm Tiếp tục
function waitCard({ reason, host, from }) {
  return new Promise((resolve) => {
    const c = add(el('div', 'card warn turn', `<h4>🧩 Đến lượt bạn</h4><div class="mut small">Trên ${esc(host || 'trang này')}${from === 'studio' ? ' · việc do Socin Studio giao' : ''}</div><div>${esc(reason)}</div><div class="mut small">Socin đã dừng và không chạm vào phần này (CAPTCHA, mật khẩu…). Làm xong trên trang rồi bấm Tiếp tục.</div><div class="btns"><button data-a="1">Tiếp tục</button><button data-a="0" class="ghost">Dừng việc</button></div>`));
    const finish = (ok, text) => { const b = c.querySelector('.btns'); if (!b) return; b.replaceWith(el('div', 'done', text)); c.classList.remove('warn'); resolve(ok); };
    c.querySelectorAll('button').forEach((b) => b.onclick = () => finish(b.dataset.a === '1', b.dataset.a === '1' ? '✓ Bạn đã làm xong, Socin chạy tiếp' : 'Đã dừng'));
    if (job) job.cards.add(() => finish(false, 'Đã dừng.'));
  });
}
/** Hỏi Socin Studio tìm mail xác minh (IMAP, cấu hình ở Studio). */
async function askMail({ domain, waitSeconds }) {
  if (!S.conn || S.conn.kind !== 'studio') return { ok: false, error: 'Đọc mail xác minh cần ghép tiện ích với Socin Studio (⚙ Cài đặt). Nhờ người dùng tự mở mail, hoặc wait_for_user.' };
  try {
    const r = await fetch(S.conn.url + '/api/browser/mail', { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + S.conn.token }, body: JSON.stringify({ domain, waitSeconds }), signal: job && job.ctl.signal });
    const d = await r.json().catch(() => ({}));
    return r.ok ? d : { ok: false, error: d.error || 'Studio trả ' + r.status };
  } catch (e) { return { ok: false, error: e && e.name === 'AbortError' ? 'Đã dừng.' : 'Không kết nối được Socin Studio.' }; }
}
// thẻ dữ liệu
function dataCard(t, from) {
  const head = t.columns.map((c) => `<th>${esc(c)}</th>`).join('');
  const rows = t.rows.slice(0, 8).map((r) => `<tr>${r.map((v) => `<td title="${esc(v)}">${esc(v)}</td>`).join('')}</tr>`).join('');
  const c = add(el('div', 'card', `<h4>📊 ${esc(t.name)}</h4><div class="mut small">${t.rows.length} dòng · ${t.columns.length} cột${from === 'studio' ? ' · việc do Socin Studio giao' : ''}${t.rows.length > 8 ? ' · đang xem 8 dòng đầu' : ''}</div><div class="tbl"><table><thead><tr>${head}</tr></thead><tbody>${rows}</tbody></table></div><div class="btns"><button data-a="csv">Tải CSV</button><button data-a="copy" class="ghost">Chép</button>${S.conn && S.conn.kind === 'studio' ? '<button data-a="studio" class="ghost">Gửi vào Socin Studio</button>' : ''}</div><div class="done" hidden></div>`));
  const done = c.querySelector('.done');
  const say = (s) => { done.hidden = false; done.textContent = s; };
  c.querySelector('[data-a="csv"]').onclick = () => {
    const blob = new Blob(['﻿' + P.toCsv(t.columns, t.rows)], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `${t.name}.csv`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000); say('✓ Đã tải ' + t.name + '.csv');
  };
  c.querySelector('[data-a="copy"]').onclick = async () => { await navigator.clipboard.writeText([t.columns.join('\t'), ...t.rows.map((r) => r.join('\t'))].join('\n')); say('✓ Đã chép (dán được vào Excel, Google Sheets)'); };
  const st = c.querySelector('[data-a="studio"]');
  if (st) st.onclick = async () => {
    st.disabled = true;
    try {
      const r = await fetch(S.conn.url + '/api/browser/save', { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + S.conn.token }, body: JSON.stringify(t) });
      const d = await r.json().catch(() => ({})); say(r.ok ? '✓ ' + (d.text || 'Đã gửi vào Socin Studio') : (d.error || 'Studio trả ' + r.status));
    } catch { say('Không kết nối được Socin Studio.'); }
    st.disabled = false;
  };
}
// thẻ soạn sẵn để người dùng tự đăng
function draftCard(d, from) {
  const c = add(el('div', 'card draft', `<h4>✍️ Soạn sẵn để bạn tự đăng</h4><div class="mut small">${esc(d.note || 'Socin không bấm đăng thay bạn trên trang này. Bấm "Chép + mở", dán vào ô đăng rồi tự bấm Đăng.')}${from === 'studio' ? ' · từ Socin Studio' : ''}</div><textarea>${esc(d.text)}</textarea><div class="btns"><button data-a="open">${d.url ? 'Chép + mở nhóm' : 'Chép nội dung'}</button>${d.url ? '<button data-a="copy" class="ghost">Chỉ chép</button>' : ''}</div><div class="done" hidden></div>`));
  const ta = c.querySelector('textarea'); const done = c.querySelector('.done');
  const copy = async () => { await navigator.clipboard.writeText(ta.value); done.hidden = false; done.textContent = '✓ Đã chép. Dán vào ô đăng (Ctrl/⌘+V) rồi tự bấm Đăng.'; };
  c.querySelector('[data-a="open"]').onclick = async () => { await copy(); if (d.url) chrome.tabs.create({ url: d.url, active: true }); };
  const o = c.querySelector('[data-a="copy"]'); if (o) o.onclick = copy;
}

// ---------- chạy một việc ----------
function setRunning(on) { $('send').hidden = on; $('stop').hidden = !on; $('input').disabled = false; }
async function send(text) {
  if (job) return;
  if (!S.conn) { add(el('div', 'msg-a err', 'Chưa kết nối Socin. Bấm ⚙ để ghép với Socin Studio trên máy hoặc đăng nhập Socin.')); return; }
  const t = await activeTab();
  tabId = t ? t.id : null;
  history = [...history, { role: 'user', content: [{ type: 'text', text }] }];
  add(el('div', 'msg-u', esc(text)));
  job = { aborted: false, ctl: new AbortController(), cards: new Set(), once: new Set() };
  setRunning(true);
  const ex = A.createExecutor({
    getTabId: () => tabId, setTabId: (id) => { tabId = id; refreshSite(); },
    settings: () => ({ mode: S.mode, readOnlyExtra: S.readOnlyExtra }),
    askSite: siteCard, confirm: confirmCard, siteAllowed,
    blockedOrigins: () => (S.conn && S.conn.kind === 'studio' ? [S.conn.url] : []),
    onData: async (tb) => { dataCard(tb); return ''; },
    onDraft: async (d) => draftCard(d),
    profile: async (name) => pickProfile(name),
    waitUser: waitCard,
    mail: askMail,
    aborted: () => !job || job.aborted,
  });
  const model = A.createModel(S.conn);
  let from = history.length;
  const thinking = add(el('div', 'call run', '<span class="st"></span><span class="tx">Socin đang nghĩ…</span>'));
  await ex.overlay(true, 'Socin đang thao tác trên trang');
  try {
    const out = await A.runTask(history, {
      model: (q) => { thinking.remove(); return model({ ...q, signal: job.ctl.signal }).then((r) => r); },
      executor: ex,
      aborted: () => job.aborted,
      context: async () => A.contextFor({ tab: await ex.currentTab().catch(() => null), mode: S.mode, readOnlyExtra: S.readOnlyExtra }),
      onUpdate: (msgs) => { renderMessages(msgs, from); from = msgs.length; history = msgs; },
    });
    history = out.messages;
    if (out.auth) add(el('div', 'msg-a err', 'Mở ⚙ Cài đặt để kết nối lại.'));
  } catch (e) { add(el('div', 'msg-a err', 'Lỗi: ' + esc(e.message || e))); }
  finally {
    thinking.remove();
    await ex.overlay(false);
    for (const p of job.once) if (!S.sites.includes(p) && !OWN.test(p)) await chrome.permissions.remove({ origins: [p] }).catch(() => {});
    job = null; setRunning(false); refreshSite();
  }
}
function stop() {
  if (!job) return;
  job.aborted = true; job.ctl.abort();
  for (const f of job.cards) f();
}
$('stop').onclick = stop;
$('composer').onsubmit = (e) => { e.preventDefault(); const v = $('input').value.trim(); if (!v || job) return; $('input').value = ''; send(v); };
$('input').addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); $('composer').requestSubmit(); } });
$('mode').onchange = () => save({ mode: $('mode').value });
$('sugs').onclick = (e) => { const b = e.target.closest('button'); if (!b) return; const q = b.dataset.q; if (/: $/.test(q)) { $('input').value = q; $('input').focus(); } else send(q); };
$('newTask').onclick = () => { if (job) return; history = []; calls.clear(); feed.querySelectorAll(':scope > :not(#empty)').forEach((n) => n.remove()); $('empty').hidden = false; };

// ---------- việc từ Socin Studio (qua service worker) ----------
const shownCards = new Set();
function studioCard(card) {
  if (shownCards.has(card.id)) return; shownCards.add(card.id);
  const p = card.kind === 'site' ? siteCard({ ...card, from: 'studio' }) : card.kind === 'wait' ? waitCard({ ...card, from: 'studio' }) : confirmCard({ ...card, from: 'studio' });
  p.then((ok) => chrome.runtime.sendMessage({ type: 'socin:answer', id: card.id, ok }));
}
chrome.runtime.onMessage.addListener((msg) => {
  if (!msg || typeof msg.type !== 'string') return;
  if (msg.type === 'socin:card') studioCard(msg.card);
  if (msg.type === 'socin:data') dataCard(P.cleanTable(msg.table), 'studio');
  if (msg.type === 'socin:draft') draftCard(msg.draft, 'studio');
  if (msg.type === 'socin:bridge') renderConn(msg.status);
  if (msg.type === 'socin:stop' || msg.type === 'socin:stop-all') stop();
});
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && job) stop(); });

load().then(() => { refreshSite(); chrome.runtime.sendMessage({ type: 'socin:pending' }).then((r) => { if (r) { renderConn(r.status); (r.cards || []).forEach(studioCard); } }).catch(() => {}); });
chrome.storage.onChanged.addListener((ch) => { if (ch.conn || ch.readOnlyExtra || ch.mode || ch.bridge || ch.sites || ch.profiles || ch.profileActive) load().then(refreshSite); });
