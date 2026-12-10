// S Terminal trong Socin Studio: phiên (thẻ), gõ lệnh, output chạy dần, gửi chữ vào lệnh đang chờ nhập, menu lệnh nhanh sửa được.
(() => {
'use strict';
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const api = async (method, p, data) => { const r = await fetch(p, { method, headers: { 'content-type': 'application/json' }, body: data ? JSON.stringify(data) : undefined }); let j = {}; try { j = await r.json(); } catch {} if (!r.ok) throw new Error(j.error || 'Lỗi ' + r.status); return j; };
const store = { get(k, d) { try { const v = localStorage.getItem(k); return v === null ? d : JSON.parse(v); } catch { return d; } }, set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} } };

let S = null; // { sessions, quick, home, workspace, shell }
let cur = store.get('term.cur', 'main');
let view = null; // phiên đang xem (có entries)
let editing = false, timer = null, hist = [], hpos = -1, tick = 0;
const short = (p) => (S && S.home && p.startsWith(S.home) ? '~' + p.slice(S.home.length) : p);

async function load() {
  S = await api('GET', '/api/term/state');
  if (!S.sessions.some((s) => s.id === cur)) cur = 'main';
  $('pill').textContent = `${S.shell} · ${S.platform === 'darwin' ? 'macOS' : S.platform}`;
  renderSide(); await poll(true);
}

function renderTabs() {
  $('tabs').innerHTML = S.sessions.map((s) => `<button data-s="${esc(s.id)}" class="${s.id === cur ? 'on' : ''}" title="${esc(s.cwd)}">${s.running ? '<i class="run"></i>' : ''}${esc(s.name)}${s.id !== 'main' ? `<span class="x" data-x="${esc(s.id)}" title="Đóng phiên">×</span>` : ''}</button>`).join('') +
    `<button id="newTab" title="Phiên mới (cùng thư mục)">＋</button>`;
}

function renderLog(stick) {
  const log = $('log'); const atEnd = stick || log.scrollHeight - log.scrollTop - log.clientHeight < 40;
  const es = (view && view.entries) || [];
  log.innerHTML = es.length ? es.map((e) => `<div class="e"><div class="c"><span class="p">${esc(short(e.cwd))} $</span> ${esc(e.cmd)}${e.by === 'ai' ? '<span class="ai">Socin AI</span>' : ''}</div>${e.out ? `<pre>${esc(e.out)}</pre>` : ''}${e.running ? '<div class="f">đang chạy…</div>' : `<div class="f${e.code ? ' bad' : ''}">${e.killed ? 'dừng: ' + esc(e.killed) : 'mã thoát ' + e.code}${e.ms ? ' · ' + (e.ms / 1000).toFixed(1) + ' giây' : ''}</div>`}</div>`).join('')
    : `<div class="empty">Phiên ${esc(view ? view.name : '')} chưa chạy lệnh nào. Gõ lệnh bên dưới hoặc bấm một lệnh nhanh bên phải.\nMỗi lệnh chạy riêng bằng ${esc(S.shell)}, cd được giữ cho lệnh sau. Không dùng cho chương trình toàn màn hình (vim, top).</div>`;
  if (atEnd) log.scrollTop = log.scrollHeight;
  const running = !!(view && view.running);
  const sc = view ? short(view.cwd) : ''; const parts = sc.split('/');
  $('cwd').textContent = view ? (parts.length > 3 ? '…/' + parts.slice(-2).join('/') : sc) + ' $' : '';
  $('cwd').title = view ? view.cwd : '';
  $('stop').hidden = !running;
  $('form').classList.toggle('stdin', running);
  $('cmd').placeholder = running ? 'Lệnh đang chạy: gõ chữ rồi Enter để gửi vào lệnh (ví dụ y)' : 'Gõ lệnh rồi Enter (↑↓ xem lệnh cũ)';
}

async function poll(force) {
  clearTimeout(timer);
  try {
    const r = await api('GET', `/api/term/session?id=${encodeURIComponent(cur)}&ver=${force || !view || view.id !== cur ? -1 : view.ver}`);
    if (!r.same) {
      view = r; const t = S.sessions.find((s) => s.id === r.id); if (t) Object.assign(t, { cwd: r.cwd, running: r.running, name: r.name });
      renderTabs(); renderLog(force);
    } else if (view.running !== r.running) { view.running = r.running; renderTabs(); renderLog(); }
    // phiên khác có lệnh AI chạy: làm mới danh sách thẻ thỉnh thoảng
    if (!view.running && ++tick % 3 === 0) { const st = await api('GET', '/api/term/state'); S.sessions = st.sessions; renderTabs(); }
  } catch (e) { if (/Không có phiên/.test(e.message)) { cur = 'main'; return load(); } }
  timer = setTimeout(poll, view && view.running ? 400 : 2500);
}

function renderSide() {
  const groups = [];
  for (const q of S.quick) { let g = groups.find((x) => x.name === q.group); if (!g) groups.push(g = { name: q.group, items: [] }); g.items.push(q); }
  $('side').innerHTML = editing ? `
    <h3>Sửa lệnh nhanh</h3>
    <div class="note">Mỗi dòng: <code>Nhóm | Tên | lệnh</code>. Dòng trống hoặc bắt đầu bằng # bị bỏ qua.</div>
    <textarea id="qtext" spellcheck="false">${esc(S.quick.map((q) => `${q.group} | ${q.label} | ${q.cmd}`).join('\n'))}</textarea>
    <div class="row" style="display:flex;gap:6px;flex-wrap:wrap"><button class="cta sm" id="qsave">Lưu</button><button class="ghost sm" id="qcancel">Huỷ</button><button class="ghost sm" id="qreset">Về mặc định</button></div>`
    : `
    <h3>Lệnh nhanh <button class="ghost sm" id="qedit">Sửa</button></h3>
    ${groups.map((g) => `<div><div class="g">${esc(g.name)}</div><div class="qs">${g.items.map((q) => `<button data-q="${esc(q.cmd)}" title="${esc(q.cmd)}">${esc(q.label)}</button>`).join('')}</div></div>`).join('') || '<div class="note">Chưa có lệnh nhanh.</div>'}
    <h3>Thư mục</h3>
    <div class="qs"><button data-cd="${esc(S.home)}">Thư mục nhà</button><button data-cd="${esc(S.workspace)}">Workspace Studio</button><button data-cd="${esc(S.workspace + '/repos')}">Repo đã tải</button></div>
    <div class="note">Bấm lệnh nhanh là chạy ngay trong phiên đang mở. Trợ lý Socin AI cũng chạy lệnh được (lệnh <code>terminal_run</code>), nhưng luôn hỏi bạn trước từng lệnh và chạy ở phiên "Socin AI".</div>
    <div class="note"><button class="ghost sm" id="clear">Xoá màn hình phiên này</button></div>`;
}

async function runCmd(cmd) {
  cmd = String(cmd || '').trim(); if (!cmd) return;
  if (cmd === 'clear' || cmd === 'cls') return clearLog();
  hist = hist.filter((h) => h !== cmd); hist.push(cmd); hist = hist.slice(-100); store.set('term.hist', hist); hpos = -1;
  try { await api('POST', '/api/term/run', { id: cur, cmd }); } catch (e) { alert(e.message); }
  poll(true);
}
async function clearLog() { await api('POST', '/api/term/clear', { id: cur }).catch(() => {}); poll(true); }

$('form').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const v = $('cmd').value; $('cmd').value = '';
  if (view && view.running) { try { await api('POST', '/api/term/input', { id: cur, text: v }); } catch (e) { alert(e.message); } return poll(); }
  runCmd(v);
});
$('cmd').addEventListener('keydown', (ev) => {
  if (ev.key === 'c' && ev.ctrlKey && view && view.running) { ev.preventDefault(); api('POST', '/api/term/stop', { id: cur }).then(() => poll()); return; }
  if (ev.key === 'l' && ev.ctrlKey) { ev.preventDefault(); clearLog(); return; }
  if (ev.key !== 'ArrowUp' && ev.key !== 'ArrowDown') return;
  if (!hist.length) return; ev.preventDefault();
  if (ev.key === 'ArrowUp') hpos = hpos < 0 ? hist.length - 1 : Math.max(0, hpos - 1); else hpos = hpos < 0 ? -1 : hpos + 1;
  if (hpos >= hist.length) hpos = -1;
  $('cmd').value = hpos < 0 ? '' : hist[hpos];
});
$('stop').onclick = () => api('POST', '/api/term/stop', { id: cur }).then(() => poll());
$('log').addEventListener('click', () => { if (!getSelection().toString()) $('cmd').focus(); });

$('tabs').addEventListener('click', async (ev) => {
  const x = ev.target.closest('[data-x]');
  if (x) { ev.stopPropagation(); const s = S.sessions.find((t) => t.id === x.dataset.x); if (s && s.running && !confirm(`Phiên "${s.name}" đang chạy lệnh. Đóng sẽ dừng lệnh, tiếp tục?`)) return; await api('POST', '/api/term/close', { id: x.dataset.x }).catch((e) => alert(e.message)); if (cur === x.dataset.x) cur = 'main'; store.set('term.cur', cur); S = await api('GET', '/api/term/state'); return poll(true); }
  if (ev.target.closest('#newTab')) { try { const s = await api('POST', '/api/term/new', { from: cur }); S.sessions.push(s); cur = s.id; store.set('term.cur', cur); } catch (e) { alert(e.message); } return poll(true); }
  const b = ev.target.closest('[data-s]');
  if (b && b.dataset.s !== cur) { cur = b.dataset.s; store.set('term.cur', cur); poll(true); $('cmd').focus(); }
});
$('tabs').addEventListener('dblclick', async (ev) => {
  const b = ev.target.closest('[data-s]'); if (!b) return;
  const s = S.sessions.find((t) => t.id === b.dataset.s); const name = prompt('Tên phiên', s ? s.name : ''); if (!name) return;
  await api('POST', '/api/term/rename', { id: b.dataset.s, name }).catch((e) => alert(e.message)); S = await api('GET', '/api/term/state'); poll(true);
});

$('side').addEventListener('click', async (ev) => {
  const t = ev.target;
  const q = t.closest('[data-q]'); if (q) { if (view && view.running) return alert('Phiên đang chạy lệnh. Bấm Dừng hoặc mở phiên mới (＋).'); return runCmd(q.dataset.q); }
  const cd = t.closest('[data-cd]'); if (cd) { try { await api('POST', '/api/term/cd', { id: cur, dir: cd.dataset.cd }); } catch (e) { alert(e.message); } return poll(true); }
  if (t.id === 'clear') return clearLog();
  if (t.id === 'qedit') { editing = true; return renderSide(); }
  if (t.id === 'qcancel') { editing = false; return renderSide(); }
  if (t.id === 'qreset') { if (!confirm('Đưa lệnh nhanh về danh sách mặc định?')) return; S.quick = (await api('POST', '/api/term/quick', { reset: true })).quick; editing = false; return renderSide(); }
  if (t.id === 'qsave') {
    const quick = $('qtext').value.split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('#')).map((l) => { const p = l.split('|'); if (p.length < 3) return null; return { group: p[0].trim(), label: p[1].trim(), cmd: p.slice(2).join('|').trim() }; }).filter(Boolean);
    try { S.quick = (await api('POST', '/api/term/quick', { quick })).quick; editing = false; renderSide(); } catch (e) { alert(e.message); }
  }
});

hist = store.get('term.hist', []);
load().then(() => $('cmd').focus()).catch((e) => { $('log').innerHTML = `<div class="empty">Không tải được S Terminal: ${esc(e.message)}</div>`; });
})();
