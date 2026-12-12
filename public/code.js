// Socin Code: màn lập trình kiểu Claude Code trong Socin Studio.
// Vòng lặp agent chạy ở trình duyệt (AICore.runTurn), model qua /api/ai/socin hoặc /api/ai/llm/chat (profile code),
// lệnh đọc/sửa/chạy qua /api/code/* (server giữ mọi thao tác trong thư mục dự án, kiểm tra quyền lần nữa).
(() => {
'use strict';
const A = window.AICore, K = window.CodeCore;
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const api = async (method, p, data, signal) => { const r = await fetch(p, { method, signal, headers: { 'content-type': 'application/json' }, body: data ? JSON.stringify(data) : undefined }); let j = {}; try { j = await r.json(); } catch {} if (!r.ok && !('ok' in j)) throw new Error(j.error || 'HTTP ' + r.status); return j; };
const store = { get(k, d) { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } }, set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} } };

const S = { sessions: [], currentId: null, workspaces: [], wsId: store.get('scode.ws', ''), projects: [], tools: [], mode: K.cleanMode(store.get('scode.mode', 'ask')), llm: null, account: { linked: false }, busy: false, queue: [], pending: null, phase: null, turn: null, engine: null, panel: null, mentions: [], ctx: null, changes: null, compact: {}, roles: null, offline: false, saved: 0 };
const MODE_LABEL = { auto: 'Tự động', socin: 'AI Socin', local: 'Trên máy' };
const ENGINE_NAME = { auto: 'Tự chọn', socin: 'AI Socin (Claude)', claude: 'Claude Code', device: 'Model trên máy', gemini: 'Gemini', jcode: 'jcode', opencode: 'OpenCode', codex: 'Codex' };
const ws = () => S.workspaces.find((w) => w.id === S.wsId) || null;
const current = () => S.sessions.find((c) => c.id === S.currentId) || null;
const project = (id) => S.projects.find((p) => p.id === id) || null;

// ---------- lưu ----------
let saveT = null;
const persist = () => { clearTimeout(saveT); saveT = setTimeout(() => api('POST', '/api/code/sessions', { sessions: S.sessions }).catch(() => {}), 500); };
const putSess = (c) => { S.sessions = [c, ...S.sessions.filter((x) => x.id !== c.id)]; persist(); renderList(); };

// ---------- markdown gọn ----------
function md(src) {
  return String(src || '').split(/```/).map((b, i) => {
    if (i % 2) { const nl = b.indexOf('\n'); return `<pre><code>${esc(nl >= 0 ? b.slice(nl + 1) : b)}</code></pre>`; }
    let out = '', list = null, para = [];
    const inline = (t) => esc(t).replace(/`([^`]+)`/g, '<code>$1</code>').replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>').replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>');
    const close = () => { if (list) { out += `</${list}>`; list = null; } };
    const flush = () => { if (para.length) { out += `<p>${para.map(inline).join('<br>')}</p>`; para = []; } };
    for (const l of b.split('\n')) {
      let m;
      if ((m = /^\s*[-*•]\s+(.*)$/.exec(l))) { flush(); if (list !== 'ul') { close(); out += '<ul>'; list = 'ul'; } out += `<li>${inline(m[1])}</li>`; }
      else if ((m = /^\s*\d+[.)]\s+(.*)$/.exec(l))) { flush(); if (list !== 'ol') { close(); out += '<ol>'; list = 'ol'; } out += `<li>${inline(m[1])}</li>`; }
      else if ((m = /^#{1,4}\s+(.*)$/.exec(l))) { flush(); close(); out += `<h4>${inline(m[1])}</h4>`; }
      else if (!l.trim()) { flush(); close(); } else { close(); para.push(l); }
    }
    flush(); close(); return out;
  }).join('');
}

// ---------- diff ----------
function diffHtml(text) {
  let o = 0, n = 0; const rows = [];
  for (const l of String(text || '').split('\n')) {
    if (/^(---|\+\+\+) /.test(l)) continue;
    const h = /^@@ -(\d+)(?:,\d+)? \+(\d+)/.exec(l);
    if (h) { o = +h[1]; n = +h[2]; rows.push(`<div class="h">${esc(l)}</div>`); continue; }
    if (l.startsWith('+')) rows.push(`<div class="a"><i>${n++}</i>${esc(l)}</div>`);
    else if (l.startsWith('-')) rows.push(`<div class="d"><i>${o++}</i>${esc(l)}</div>`);
    else if (l.startsWith('… ')) rows.push(`<div class="h">${esc(l)}</div>`);
    else { rows.push(`<div><i>${n}</i>${esc(l)}</div>`); o++; n++; }
  }
  return `<div class="diff">${rows.join('')}</div>`;
}
const fileCard = (m, extra = '') => `<div class="fcard ${m.reverted ? 'reverted' : ''}"><div class="fh"><span>${m.isNew ? '🆕' : '✎'}</span><span class="fn" title="${esc(m.file)}">${esc(m.file)}</span><span class="add">+${m.added}</span><span class="del">−${m.removed}</span>${extra}</div>${diffHtml(m.diff)}</div>`;
const todoHtml = (todos, head) => `<ul class="todos">${head ? `<li class="hd">${esc(head)}</li>` : ''}${todos.map((t) => `<li class="${t.status}"><span class="c">${t.status === 'done' ? '☑' : t.status === 'doing' ? '▶' : '☐'}</span><span>${esc(t.content)}</span></li>`).join('')}</ul>`;

// ---------- tải ----------
async function loadWorkspaces() { try { const r = await api('GET', '/api/code/workspaces'); S.workspaces = r.workspaces || []; S.suggest = r.suggestions || []; S.root = r.root || ''; } catch { S.workspaces = []; } if (S.wsId && !ws()) S.wsId = ''; }
async function loadTools() { try { S.tools = (await api('GET', '/api/code/tools')).tools || []; } catch { S.tools = []; } }
async function loadAccount() { try { S.account = await api('GET', '/api/ai/account'); } catch { S.account = { linked: false }; } renderAcct(); }
async function refreshLlm() { try { S.llm = await api('GET', '/api/ai/llm'); } catch { S.llm = null; } renderModelBtn(); return S.llm; }
async function loadContext() { if (!ws()) { S.ctx = null; return null; } try { S.ctx = await api('GET', '/api/code/context?ws=' + encodeURIComponent(S.wsId)); } catch { S.ctx = null; } renderHead(); return S.ctx; }
async function loadChanges() { if (!ws()) return (S.changes = null); try { S.changes = await api('GET', '/api/code/changes?ws=' + encodeURIComponent(S.wsId)); } catch { S.changes = null; } $('chgN').textContent = S.changes && S.changes.files && S.changes.files.length ? S.changes.files.length : ''; return S.changes; }

// ---------- rail ----------
function renderWs() {
  const w = ws();
  $('wsName').textContent = w ? '📂 ' + w.name : 'Chưa chọn thư mục';
  $('wsPath').textContent = w ? w.path : 'Bấm để chọn thư mục dự án'; $('wsPath').classList.toggle('path', !!w);
}
function renderList() {
  const list = S.sessions.filter((c) => !S.wsId || c.workspaceId === S.wsId);
  $('sessList').innerHTML = list.slice(0, 100).map((c) => `<li data-id="${esc(c.id)}" class="${c.id === S.currentId ? 'on' : ''}"><span class="ci" title="${esc(c.title)}">${esc(c.title)}</span><span class="ca"><button data-a="ren" title="Đổi tên">✎</button><button data-a="del" title="Xoá">✕</button></span></li>`).join('') || '<li class="empty">Chưa có phiên nào trong thư mục này</li>';
}
$('sessList').onclick = (e) => {
  const li = e.target.closest('li[data-id]'); if (!li || S.busy) return;
  const id = li.dataset.id; const a = e.target.closest('button')?.dataset.a; const c = S.sessions.find((x) => x.id === id);
  if (a === 'del') { if (!confirm(`Xoá phiên "${c.title}"?`)) return; S.sessions = S.sessions.filter((x) => x.id !== id); if (S.currentId === id) S.currentId = null; persist(); renderAll(); return; }
  if (a === 'ren') { const v = prompt('Tên phiên', c.title); if (v && v.trim()) { c.title = v.trim().slice(0, 120); persist(); renderAll(); } return; }
  S.currentId = id; renderAll(); if (S.panel === 'plan') renderPanel();
};
$('newSess').onclick = () => { if (S.busy) return; S.currentId = null; renderAll(); if (S.panel === 'plan') renderPanel(); $('input').focus(); };
$('wsBtn').onclick = () => openPicker();
function renderAcct() {
  const a = S.account;
  $('acct').innerHTML = a.linked ? `<div class="who"><span class="av">${esc(((a.me && a.me.name) || 'S').slice(0, 1).toUpperCase())}</span><span><b>${esc((a.me && a.me.name) || 'Tài khoản Socin')}</b><small><span class="dot ${a.online && !a.error ? 'on' : 'off'}"></span>${esc(a.me && a.me.tenant ? a.me.tenant : (a.baseUrl || '').replace(/^https?:\/\//, ''))}</small></span></div>`
    : `<div class="who"><span class="av">⌁</span><span><b>Đang dùng offline</b><small>Model trên máy · đăng nhập ở Trò chuyện</small></span></div>`;
}

// ---------- đầu trang ----------
function renderHead() {
  const c = current(); const w = ws();
  $('title').textContent = c ? c.title : 'Phiên lập trình mới';
  const g = S.ctx && S.ctx.git;
  $('crumb').innerHTML = w ? `📂 ${esc(w.name)}${g ? ` · <span class="mono">⎇ ${esc(g.branch)}</span>${g.status ? ` · ${g.status.split('\n').length} file đổi` : ''}` : ' · chưa là repo git'}${S.ctx && S.ctx.memory ? ` · đọc ${esc(S.ctx.memory.file)}` : ''}` : 'Socin Code';
  const todos = c ? c.todos || [] : [];
  const doneN = todos.filter((t) => t.status === 'done').length;
  $('todoN').textContent = todos.length ? `${doneN}/${todos.length}` : '';
  const now = todos.find((t) => t.status === 'doing') || todos.find((t) => t.status !== 'done');
  const pb = $('planBar');
  if (pb) { pb.hidden = !todos.length || !now || S.busy; if (!pb.hidden) pb.innerHTML = `<span class="pg"><i style="width:${Math.round(doneN / todos.length * 100)}%"></i></span><span>${doneN}/${todos.length}</span><b>${now ? (now.status === 'doing' ? '▶ ' : '') + esc(now.content) : 'Xong cả kế hoạch'}</b><span>Xem</span>`; }
  const e = S.engine; const ai = S.account.ai;
  $('engine').textContent = (S.offline ? '⚡ Mất mạng · ' : '') + (e === 'socin' ? `AI Socin${ai ? ' · ' + (ai.provider_label || ai.provider) : ''}` : e === 'device' ? `Trên máy · ${S.llm ? S.llm.config.model : ''}` : e === 'gemini' ? 'Gemini' : e === 'claude' ? `Claude Code${S.roles && S.roles.config.claude && S.roles.config.claude.model ? ' · ' + S.roles.config.claude.model : ''}` : e === 'rules' ? 'Không có model' : '') + (S.saved ? ` · thư ký gọn ${S.saved.toLocaleString('vi-VN')} token` : '');
  $('engine').title = S.engineWhy || '';
  $('engine').hidden = !e;
}
function renderAll() {
  renderWs(); renderList(); renderHead();
  $('v-pick').hidden = !!ws(); $('v-code').hidden = !ws();
  if (!ws()) renderPickView(); else renderMsgs();
  document.querySelectorAll('#mode button').forEach((b) => b.classList.toggle('on', b.dataset.m === S.mode));
}

// ---------- tin nhắn: dòng thời gian kiểu Claude Code ----------
const toolDef = (n) => S.tools.find((t) => t.name === n);
const SPIN = '<span class="spin" aria-hidden="true"></span>';
function opLabel(b) {
  const i = b.input || {};
  switch (b.name) {
    case 'read_file': return ['Đọc', i.path + (i.offset ? ` (từ dòng ${i.offset})` : '')];
    case 'list_files': return ['Liệt kê', (i.path || '.') + (i.pattern ? ' · ' + i.pattern : '')];
    case 'search': return ['Tìm', `"${i.pattern}"${i.path ? ' trong ' + i.path : ''}${i.glob ? ' · ' + i.glob : ''}`];
    case 'git_status': return ['Git', 'status'];
    case 'git_diff': return ['Git', 'diff' + (i.staged ? ' --staged' : '') + (i.path ? ' ' + i.path : '')];
    case 'git_log': return ['Git', 'log'];
    case 'edit_file': return ['Sửa', i.path];
    case 'write_file': return ['Ghi', i.path];
    case 'run_command': return ['Chạy', i.command];
    case 'git_commit': return ['Commit', `"${i.message || ''}"`];
    case 'todo_write': return ['Kế hoạch', ''];
    case 'wide_read': return ['Đọc rộng', (i.paths && i.paths.length ? i.paths.join(', ') + ' · ' : '') + (i.question || '')];
    case 'delegate_task': return ['Giao thợ phụ', (ENGINE_NAME[i.engine] || 'Tự chọn') + (i.task ? ' · ' + i.task : '')];
    default: return [(toolDef(b.name) || {}).title || b.name, JSON.stringify(i)];
  }
}
// trạng thái mở/đóng do người dùng bấm, giữ qua các lần vẽ lại
const openMap = new Map();
const isOpen = (k, def) => (openMap.has(k) ? openMap.get(k) : def);
function stepHtml({ key, st, verb, arg, sum, sumHtml, body, peek, open, extra = '', cls = '' }) {
  const canOpen = !!body;
  return `<div class="step ${st} ${cls} ${canOpen && open ? 'open' : ''}" data-k="${esc(key)}">
    <div class="sr" ${canOpen ? 'data-tog' : ''}><span class="dot"></span><b>${esc(verb)}</b>${arg ? `<code title="${esc(arg)}">${esc(arg)}</code>` : ''}${sumHtml || sum ? `<span class="sum">${sumHtml || esc(sum)}</span>` : ''}${extra}${canOpen ? '<span class="chev" aria-hidden="true"></span>' : ''}</div>
    ${peek ? `<div class="peek">${peek}</div>` : ''}${canOpen ? `<div class="sb">${body}</div>` : ''}</div>`;
}
const outText = (r) => (r ? r.content.filter((x) => x.type === 'text').map((x) => x.text).join('\n') : '');
function stepState(b, r) {
  if (r) return r.is_error ? 'err' : 'ok';
  if (S.pending && S.pending.id === b.id) return 'wait';
  return S.busy ? 'run' : 'skip';
}
function toolStep(it, sess) {
  const b = it.use, r = it.result; const st = stepState(b, r);
  const [verb, arg] = opLabel(b); const m = r && r.meta;
  let sum = K.toolSummary(b.name, b.input, r); let sumHtml = '';
  const pend = S.pending && S.pending.id === b.id ? askHtml(S.pending) : '';
  if (st === 'run') sumHtml = b.name === 'run_command' ? `đang chạy… <i class="el" data-t0="${S.stepT0 || Date.now()}"></i>` : 'đang làm…';
  if (st === 'skip') sum = 'chưa chạy';
  const key = b.id;
  if (b.name === 'todo_write') {
    const t = K.cleanTodos((b.input || {}).todos);
    return stepHtml({ key, st, verb: it.latest ? 'Kế hoạch' : 'Cập nhật kế hoạch', sum, body: todoHtml(t), open: isOpen(key, !!it.latest && !S.busy), cls: 'todo' });
  }
  if ((b.name === 'edit_file' || b.name === 'write_file')) {
    if (m && m.kind === 'diff') {
      const rev = (sess.reverted || []).includes(m.snap);
      const undoBtn = rev ? '<span class="tag">Đã hoàn tác</span>' : `<button class="ghost sm" data-undo="${esc(m.snap)}" title="Trả file về như trước lần sửa này (và các lần sửa sau)">Hoàn tác</button>`;
      return stepHtml({ key, st, verb: m.isNew ? 'Tạo' : verb, arg, sum: '', extra: `<span class="add">+${m.added}</span><span class="del">−${m.removed}</span>${undoBtn}`, body: diffHtml(m.diff), open: isOpen(key, true), cls: rev ? 'reverted' : '' });
    }
    return stepHtml({ key, st, verb, arg, sum, sumHtml, body: pend || (r ? `<div class="opout">${esc(outText(r))}</div>` : ''), open: !!pend || isOpen(key, st === 'err') });
  }
  if (b.name === 'run_command' || b.name === 'git_commit') {
    const out = outText(r).replace(/^\$ [^\n]*\n/, '').replace(/\n\[(mã thoát|dừng)[^\]]*\]$/, '');
    const lines = out.split('\n').filter((l) => l.trim());
    const peek = r && !pend ? `<pre>${esc(lines.slice(-3).join('\n') || '(không có output)')}${lines.length > 3 ? `\n<span class="more">… ${lines.length - 3} dòng nữa, bấm để xem</span>` : ''}</pre>` : '';
    const body = pend || (r ? `<pre class="tout">${esc(out || '(không có output)')}</pre>` : '');
    return stepHtml({ key, st, verb, arg, sum, sumHtml, body, peek, open: !!pend || isOpen(key, false), cls: 'cmd' });
  }
  const out = outText(r);
  return stepHtml({ key, st, verb, arg, sum, sumHtml, body: pend || (out ? `<div class="opout">${esc(out)}</div>` : ''), open: !!pend || isOpen(key, false) });
}
function groupStep(g) {
  const key = 'g' + g.steps[0].use.id;
  const running = g.steps.some((s) => !s.result) && S.busy;
  const err = g.steps.some((s) => s.result && s.result.is_error);
  const inner = g.steps.map((s) => toolStep({ use: s.use, result: s.result }, current() || {})).join('');
  return stepHtml({ key, st: running ? 'run' : err ? 'err' : 'ok', verb: running ? 'Đang xem mã' : 'Đã xem mã', arg: '', sum: K.groupSummary(g.steps), body: `<div class="sub">${inner}</div>`, open: isOpen(key, false), cls: 'grp' });
}
function askHtml(p) {
  const pv = p.pv; let what = '', body = '', always = '';
  if (pv.kind === 'diff') { what = pv.isNew ? `Tạo file ${pv.file}?` : `Sửa ${pv.file}?`; body = fileCard(pv); always = 'Có, và tự sửa file trong phiên này'; }
  else if (pv.kind === 'term') { what = 'Chạy lệnh này?'; body = `<div class="term"><div class="th"><span>$</span><code>${esc(pv.command)}</code></div></div>`; always = `Có, và không hỏi lại với <code>${esc(K.commandKey(pv.command))}</code>`; }
  else if (pv.kind === 'wide') { what = 'Gửi mã dự án cho Gemini đọc?'; body = `<div class="term"><div class="th"><span>🔭</span><code>${esc(pv.paths && pv.paths.length ? pv.paths.join(', ') : 'Cả dự án (bỏ .env, khoá, build)')}</code></div><pre>${esc(pv.question)}\n\nMã được gửi sang Google. Chỉ nên dùng khoá Gemini trả phí (gói miễn phí Google dùng dữ liệu để cải thiện sản phẩm).</pre></div>`; }
  else if (pv.kind === 'delegate' && pv.tasks && pv.tasks.length) {
    what = `Giao ${pv.tasks.length} gói cho ${pv.tasks.length} thợ chạy song song (mỗi thợ một worktree riêng)?`;
    body = pv.tasks.map((t, i) => `<div class="term"><div class="th"><span>🛠</span><code>${esc((t.name || 'Gói ' + (i + 1)) + ' · ' + (ENGINE_NAME[t.engine] || 'Tự chọn'))}</code></div><div class="sm mut" style="padding:2px 10px">Phạm vi: ${esc(t.scope.join(', ') || 'cả dự án')}</div><pre>${esc(t.task)}</pre>${t.verify ? `<div class="sm mut" style="padding:2px 10px">Kiểm tra: <code>${esc(t.verify)}</code></div>` : ''}</div>`).join('') + (pv.overlap && pv.overlap.length ? `<p class="err sm">Phạm vi chồng nhau (${esc(pv.overlap.join('; '))}): Socin Code sẽ từ chối, bảo agent chia lại.</p>` : '');
  }
  else if (pv.kind === 'delegate') { what = 'Giao việc này cho thợ phụ?'; body = `<div class="term"><div class="th"><span>🛠</span><code>${esc(ENGINE_NAME[pv.engine] || 'Tự chọn theo Vai trò')}</code></div><div class="sm mut" style="padding:2px 10px">Phạm vi: ${esc((pv.scope || []).join(', ') || 'cả dự án')}${pv.isolate ? ' · thợ chạy trong worktree riêng, chưa đụng thư mục dự án' : ''}</div><pre>${esc(pv.task)}</pre>${pv.verify ? `<div class="sm mut" style="padding:2px 10px">Lệnh kiểm tra sau khi xong: <code>${esc(pv.verify)}</code></div>` : ''}${pv.attempts > 1 ? `<div class="sm mut" style="padding:2px 10px">${pv.attempts} thợ làm thử song song, giữ bản qua kiểm tra và gọn nhất.</div>` : ''}</div>`; }
  else if (pv.kind === 'query') { what = 'Chạy truy vấn chỉ đọc này?'; body = `<div class="term"><div class="th"><span>🗄</span><code>${esc(pv.db)}</code></div><pre>${esc(pv.sql)}</pre></div><p class="sm mut">Kết quả (tối đa 200 dòng) sẽ gửi cho AI. Câu lệnh ghi bị chặn, kết nối mở chỉ đọc.</p>`; always = 'Có, và không hỏi lại truy vấn trong phiên này'; }
  else if (pv.kind === 'worker') { what = pv.action === 'discard' ? `Bỏ việc của thợ ${pv.name || pv.id}?` : `Gộp việc của thợ ${pv.name || pv.id} vào thư mục dự án?`; body = `<div class="sm mut">Nhánh <code>${esc(pv.branch)}</code> · ${pv.files.length} file: ${esc(pv.files.join(', '))}</div>${pv.diff ? String(pv.diff).split(/^diff --git /m).filter(Boolean).map((d) => `<div class="fcard"><div class="fh"><span class="fn">${esc((/ b\/(.+)\n/.exec(d) || [])[1] || '')}</span></div>${diffHtml(d.slice(d.indexOf('\n@@') + 1))}</div>`).join('') : ''}`; }
  else if (pv.kind === 'commit') { what = 'Tạo commit này?'; body = `<div class="term"><div class="th"><span>$</span><code>git commit -m "${esc(pv.message)}"</code></div>${pv.status ? `<pre>${esc(pv.status)}</pre>` : ''}</div>`; }
  else what = `${p.def.title || p.def.name}?`;
  const opts = [['once', 'Có'], ...(always ? [['always', always]] : []), ['deny', 'Không, bảo Socin Code làm khác']];
  return `<div class="ask2" id="ask2"><div class="aq">${esc(what)}</div>${body}
    <div class="aopts">${opts.map(([v, l], i) => `<button class="aopt ${i === 0 ? 'first' : ''}" data-v="${v}"><kbd>${i + 1}</kbd><span>${l}</span></button>`).join('')}</div>
    <input id="askWhy" placeholder="Muốn làm khác thế nào? (Enter để gửi, bỏ trống = chỉ từ chối)">
    <div class="ahint">Phím ${opts.map((_, i) => i + 1).join(' / ')} để chọn · Esc từ chối</div></div>`;
}
function markHtml(k, copyText) {
  const sec = k.ms >= 60000 ? `${Math.floor(k.ms / 60000)} phút ${Math.round((k.ms % 60000) / 1000)}s` : `${Math.max(1, Math.round(k.ms / 1000))}s`;
  const files = k.files && k.files.length ? ` · sửa ${k.files.length > 2 ? k.files.length + ' file' : k.files.map(esc).join(', ')}` : '';
  const head = k.stopped ? '<span class="stopx">■ Đã dừng theo yêu cầu</span>' : k.error ? '<span class="errx">Lượt bị lỗi</span>' : 'Xong';
  return `<div class="mark">${head} · ${sec}${k.tools ? ` · ${k.tools} lệnh` : ''}${files}${copyText ? `<button class="ghost sm" data-copy="${esc(copyText)}" title="Chép câu trả lời cuối">Chép</button>` : ''}</div>`;
}
function helloHtml() {
  const w = ws(); const c = S.ctx;
  const starters = [
    ['/explain', 'Giải thích dự án', 'Cấu trúc, luồng chạy, file quan trọng'],
    ['/init', 'Tạo SOCIN.md', 'Ghi nhớ lệnh build/test, quy ước cho agent'],
    ['/review', 'Review thay đổi', 'Đọc git diff, tìm lỗi trước khi commit'],
    ['/test', 'Chạy test và sửa', 'Chạy test, đọc lỗi, sửa đến khi qua'],
  ];
  return `<div class="hello"><h2>Hôm nay mình code gì trong ${esc(w.name)}?</h2>
    <p class="mut">Giao việc như cho một lập trình viên: Socin Code tự đọc mã, sửa file, chạy lệnh và báo từng bước. Sửa file hay chạy lệnh đều hỏi bạn trước (trừ khi bạn cho phép).</p>
    <div class="starters">${starters.map((s) => `<button class="starter" data-q="${esc(s[0])}"><b>${esc(s[1])}</b><span>${esc(s[2])}</span></button>`).join('')}</div>
    <div class="tips"><div><code>@src/app.js</code> chèn nội dung file vào câu hỏi</div><div><code>!npm test</code> chạy lệnh ngay, không cần model</div><div><kbd>Shift</kbd>+<kbd>Tab</kbd> đổi chế độ: Hỏi trước · Tự sửa file · Kế hoạch</div><div>Đang chạy vẫn gõ tiếp được: tin nhắn được chuyển cho agent ở bước sau. <kbd>Esc</kbd> để dừng.</div><div>${c && c.memory ? `Đang đọc <code>${esc(c.memory.file)}</code> làm ghi nhớ dự án` : 'Chưa có <code>SOCIN.md</code>: gõ <code>/init</code> để tạo'}</div></div></div>`;
}
function statusHtml() {
  if (!S.busy) return '';
  const c = current(); const todos = c ? c.todos || [] : [];
  const verb = S.pending ? 'Chờ bạn cho phép' : S.phase || 'Đang nghĩ';
  return `<div class="status" id="status"><div class="sl">${S.pending ? '<span class="dot wait"></span>' : SPIN}<b>${esc(verb)}…</b><span class="el" data-t0="${S.turn ? S.turn.t0 : Date.now()}"></span><span class="mut">· Esc để dừng</span></div>
    ${todos.length && todos.some((t) => t.status !== 'done') ? todoHtml(todos) : ''}
    ${S.queue.length ? `<div class="queued">${S.queue.map((x, i) => `<div><span class="mut">Sẽ gửi ở bước sau:</span> ${esc(x.text)}<b data-unq="${i}" title="Bỏ">✕</b></div>`).join('')}</div>` : ''}</div>`;
}
const nearBottom = () => { const sc = $('scroll'); return sc.scrollHeight - sc.scrollTop - sc.clientHeight < 120; };
function renderMsgs(force) {
  const c = current(); const box = $('msgs');
  if (!c || !c.messages.length) {
    box.innerHTML = helloHtml();
    box.querySelectorAll('.starter').forEach((b) => { b.onclick = () => send(b.dataset.q); });
    return;
  }
  const stick = force || nearBottom();
  const items = K.timeline(c.messages, c.marks);
  let html = ''; let inAi = false; let lastText = '';
  const openAi = () => { if (!inAi) { html += '<div class="msg-ai">'; inAi = true; } };
  const closeAi = () => { if (inAi) { html += '</div>'; inAi = false; } };
  items.forEach((it) => {
    if (it.kind === 'user') {
      closeAi(); lastText = '';
      html += it.note ? `<div class="unote">${esc(it.text)}</div>` : `<div class="urow"><div class="msg-user">${esc(it.text)}</div>${S.busy ? '' : `<button class="ghost sm uact" data-rw="${it.idx}" title="Quay lại đây: bỏ phần hội thoại sau, đưa câu này vào ô nhập để sửa (file đã sửa giữ nguyên, dùng Hoàn tác nếu cần)">Sửa</button>`}</div>`;
    } else if (it.kind === 'text') { openAi(); lastText = it.text; html += `<div class="md">${md(it.text)}</div>`; }
    else if (it.kind === 'tool') { openAi(); html += toolStep(it, c); }
    else if (it.kind === 'group') { openAi(); html += groupStep(it); }
    else if (it.kind === 'mark') { openAi(); html += markHtml(it, lastText); closeAi(); }
  });
  closeAi();
  const live = S.busy ? A.liveVisible(S.live) : '';
  if (live) html += `<div class="msg-ai live"><div class="md">${md(live)}</div></div>`;
  html += statusHtml();
  box.innerHTML = html;
  tick();
  const sc = $('scroll'); if (stick) sc.scrollTop = sc.scrollHeight;
  $('jump').hidden = stick || sc.scrollHeight - sc.scrollTop - sc.clientHeight < 120;
  if (S.pending) bindAsk();
}
// bấm vào dòng lệnh để mở/đóng, hoàn tác, chép, quay lại
$('msgs').addEventListener('click', (e) => {
  const u = e.target.closest('[data-undo]'); if (u) { e.stopPropagation(); return undo(u.dataset.undo); }
  const cp = e.target.closest('[data-copy]'); if (cp) { navigator.clipboard && navigator.clipboard.writeText(cp.dataset.copy).then(() => { cp.textContent = 'Đã chép'; setTimeout(() => { cp.textContent = 'Chép'; }, 1200); }).catch(() => {}); return; }
  const rw = e.target.closest('[data-rw]'); if (rw) return rewind(+rw.dataset.rw);
  const uq = e.target.closest('[data-unq]'); if (uq) { S.queue.splice(+uq.dataset.unq, 1); renderMsgs(); return; }
  if (e.target.closest('.aopt,#askWhy,button,a,input')) return;
  const row = e.target.closest('.sr[data-tog], .peek'); if (!row) return;
  const st = row.closest('.step'); const k = st.dataset.k; const v = !st.classList.contains('open');
  st.classList.toggle('open', v); openMap.set(k, v);
});
$('scroll').addEventListener('scroll', () => { $('jump').hidden = nearBottom(); });
$('jump').onclick = () => { const sc = $('scroll'); sc.scrollTop = sc.scrollHeight; $('jump').hidden = true; };
// đồng hồ: chỉ cập nhật các ô thời gian, không vẽ lại
function tick() { document.querySelectorAll('#msgs .el[data-t0]').forEach((el) => { const s = Math.floor((Date.now() - +el.dataset.t0) / 1000); el.textContent = s >= 60 ? `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}` : `${s}s`; }); }
setInterval(() => { if (S.busy) tick(); }, 1000);

async function undo(snap) {
  const c = current(); if (!c || S.busy) return;
  try {
    const r = await api('POST', '/api/code/undo', { session: c.id, snap });
    c.reverted = [...new Set([...(c.reverted || []), ...(r.reverted || [])])];
    c.messages = A.appendUser(c.messages, [{ type: 'text', text: `[Người dùng đã hoàn tác thay đổi ở: ${r.files.join(', ')}. Nội dung các file này đã trở về như trước.]`, shown: `↩ Đã hoàn tác: ${r.files.join(', ')}` }]);
    putSess({ ...c }); renderMsgs(); loadChanges().then(() => { if (S.panel === 'changes') renderPanel(); });
  } catch (e) { alert(e.message); }
}
function rewind(idx) {
  const c = current(); if (!c || S.busy) return;
  const r = K.rewindTo(c.messages, idx, c.marks);
  putSess({ ...c, messages: r.messages, marks: r.marks, updatedAt: Date.now() });
  $('input').value = r.text; autosize(); $('input').focus(); renderMsgs(true);
}

// ---------- quyền (hỏi ngay tại dòng lệnh, phím 1/2/3) ----------
const always = new Map(); // phiên → Set('edit' | 'cmd:npm test' | 'git_commit')
function answerAsk(v) {
  const p = S.pending; if (!p) return;
  const why = ($('askWhy') || {}).value || '';
  S.pending = null; p.resolve({ v, why });
}
function bindAsk() {
  const box = $('ask2'); if (!box) return;
  box.querySelectorAll('.aopt').forEach((b) => { b.onclick = () => answerAsk(b.dataset.v); });
  const w = $('askWhy'); w.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); answerAsk('deny'); } else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); answerAsk('deny'); } };
  if (!box.dataset.f && document.activeElement !== w && !(document.activeElement === $('input') && $('input').value)) { box.querySelector('.aopt').focus({ preventScroll: true }); }
  box.dataset.f = '1';
}
async function askPermission(def, input, id) {
  const pv = await api('POST', '/api/code/preview', { name: def.name, input, ws: S.wsId }).catch((e) => ({ ok: false, error: e.message }));
  if (pv && pv.ok === false) return { v: 'error', error: pv.error };
  return new Promise((resolve) => { S.pending = { id, def, input, pv, resolve }; renderMsgs(true); });
}
async function runTool(sessId, name, input, id) {
  const def = toolDef(name);
  if (!def) return { text: `Không có lệnh "${name}"`, isError: true };
  if (!K.allowed(S.mode, def.access)) return { text: `Đang ở chế độ "Kế hoạch": chỉ đọc mã. Trình bày kế hoạch để người dùng duyệt (họ sẽ chuyển sang "Hỏi trước" hoặc "Tự sửa file").`, isError: true };
  let confirmed = false;
  if (name === 'todo_write') { const c = S.sessions.find((x) => x.id === sessId); if (c) { c.todos = K.cleanTodos(input.todos); renderHead(); if (S.panel === 'plan') renderPanel(); } }
  else if (K.needsAsk(S.mode, def.access, input)) {
    const set = always.get(sessId) || new Set();
    const key = def.access === 'edit' ? 'edit' : name === 'run_command' ? 'cmd:' + K.commandKey(input.command) : name;
    if (set.has(key)) confirmed = true;
    else {
      S.phase = 'Chờ bạn cho phép';
      const a = await askPermission(def, input, id);
      if (a.v === 'error') return { text: a.error, isError: true };
      if (a.v === 'deny') return { text: 'Người dùng đã từ chối.' + (a.why ? ` Họ nói: "${a.why}"` : ' Dừng lại và hỏi người dùng muốn làm thế nào.'), isError: true };
      if (a.v === 'always' && name !== 'git_commit') { set.add(key); always.set(sessId, set); }
      confirmed = true;
    }
  }
  S.phase = name === 'run_command' ? `Đang chạy ${input.command}` : def.access === 'edit' ? `Đang sửa ${input.path || ''}` : name === 'todo_write' ? 'Đang cập nhật kế hoạch' : 'Đang xem mã';
  S.stepT0 = Date.now(); renderMsgs();
  const r = await api('POST', '/api/code/call', { name, input, ws: S.wsId, session: sessId, mode: S.mode, confirmed });
  if (def.access !== 'read') loadChanges().then(() => { if (S.panel === 'changes') renderPanel(); });
  return r;
}

// ---------- vòng lặp agent ----------
let abort = false, ctl = null;
const MAX_STEPS = 100;
async function expandMentions(q) {
  const names = [...new Set([...S.mentions, ...[...q.matchAll(/(?:^|\s)@([\w./-]+)/g)].map((m) => m[1])])];
  const blocks = [];
  for (const f of names.slice(0, 6)) {
    try { const r = await api('GET', `/api/code/file?ws=${encodeURIComponent(S.wsId)}&path=${encodeURIComponent(f)}`); if (r.text !== undefined) blocks.push(`<file path="${r.path}">\n${r.text.slice(0, 20000)}\n</file>`); } catch {}
  }
  return blocks.join('\n');
}
const sessOf = (id) => S.sessions.find((x) => x.id === id);
function setMsgs(sessId, messages) {
  const c = sessOf(sessId); if (!c) return;
  S.sessions = [{ ...c, updatedAt: Date.now(), messages }, ...S.sessions.filter((x) => x.id !== sessId)];
  persist(); if (S.currentId === sessId) renderMsgs();
}
/** Hỏi model kiểu chạy chữ dần: chữ đang viết vào S.live và hiện ngay trên khung trả lời cuối; bấm Dừng thì huỷ yêu cầu. */
async function streamAsk(path, data, sessId, signal) {
  S.live = '';
  try {
    return await A.streamPost(path, data, (t) => { S.live += t; if (S.currentId === sessId) renderLive(); }, signal);
  } catch (e) { if (signal && signal.aborted) return { ok: false, error: 'Đã dừng' }; throw e; }
  finally { S.live = ''; }
}
let liveRaf = 0;
function renderLive() {
  if (liveRaf) return;
  liveRaf = requestAnimationFrame(() => {
    liveRaf = 0;
    const t = A.liveVisible(S.live); if (!t || !S.busy) return;
    const stick = nearBottom(); const box = $('msgs');
    let el = box.querySelector('.msg-ai.live');
    if (!el) { el = document.createElement('div'); el.className = 'msg-ai live'; el.innerHTML = '<div class="md"></div>'; const st = box.querySelector('#status'); box.insertBefore(el, st); }
    el.firstElementChild.innerHTML = md(t);
    if (stick) { const sc = $('scroll'); sc.scrollTop = sc.scrollHeight; }
  });
}
/** Một lượt: hỏi model → chạy từng lệnh (hiện ngay khi xong) → lặp đến khi model trả lời không gọi lệnh. Tin nhắn gõ thêm khi đang chạy được nối vào bước sau. */
async function agentLoop(sessId, model) {
  for (let step = 0; step < MAX_STEPS; step++) {
    if (abort) return 'stopped';
    if (S.queue.length) { const qs = S.queue.splice(0); setMsgs(sessId, A.appendUser(sessOf(sessId).messages, qs.map((x) => ({ type: 'text', text: x.text })))); }
    S.phase = 'Đang nghĩ'; renderMsgs();
    const r = await model(sessOf(sessId).messages);
    if (abort) return 'stopped';
    if (!r.ok) { setMsgs(sessId, [...sessOf(sessId).messages, { role: 'assistant', content: [{ type: 'text', text: `Không hỏi được model: ${r.error}` }] }]); return 'error'; }
    const content = r.content && r.content.length ? r.content : [{ type: 'text', text: '(không có trả lời)' }];
    const base = [...sessOf(sessId).messages, { role: 'assistant', content }];
    setMsgs(sessId, base);
    const calls = content.filter((b) => b.type === 'tool_use');
    if (!calls.length) { if (S.queue.length) continue; return 'done'; }
    const results = [];
    for (const c of calls) {
      let res;
      if (abort) res = { text: 'Người dùng đã dừng trước khi chạy lệnh này.', isError: true };
      else { S.turn.tools++; try { res = await runTool(sessId, c.name, c.input || {}, c.id); } catch (e) { res = { text: String((e && e.message) || e), isError: true }; } }
      if (res.meta && res.meta.kind === 'diff' && res.meta.file) S.turn.files.add(res.meta.file);
      results.push({ type: 'tool_result', tool_use_id: c.id, content: [{ type: 'text', text: String(res.text || '').slice(0, 20000) || '(xong)' }], ...(res.isError ? { is_error: true } : {}), ...(res.meta ? { meta: res.meta } : {}) });
      setMsgs(sessId, [...base, { role: 'user', content: [...results] }]);
    }
  }
  setMsgs(sessId, [...sessOf(sessId).messages, { role: 'assistant', content: [{ type: 'text', text: `Đã làm ${MAX_STEPS} bước liên tiếp nên tạm dừng. Gõ "tiếp tục" nếu muốn làm tiếp.` }] }]);
  return 'done';
}
async function send(text) {
  let q = String(text ?? $('input').value).trim();
  if (!q || !ws()) return;
  if (S.busy) { // như Claude Code: đang chạy vẫn gõ được, tin nhắn chuyển cho agent ở bước sau
    S.queue.push({ text: q }); $('input').value = ''; autosize(); closeSlash(); renderMsgs(true); return;
  }
  const slash = /^\/(\w+)\s*([\s\S]*)$/.exec(q); const sc = slash && K.SLASH.find((s) => s.name === slash[1]);
  if (sc && sc.name === 'clear') { $('input').value = ''; $('newSess').onclick(); return; }
  if (sc && sc.name === 'diff') { $('input').value = ''; openPanel('changes'); return; }
  const shown = q;
  if (sc && sc.prompt) q = sc.prompt + (slash[2] ? `\nYêu cầu thêm: ${slash[2]}` : '');
  const files = await expandMentions(q);
  $('input').value = ''; S.mentions = []; renderMentions(); autosize(); closeSlash();
  abort = false; ctl = new AbortController(); const signal = ctl.signal;
  let sess = current();
  if (!sess) { sess = { id: 'k' + Date.now().toString(36), title: A.titleFrom(sc ? sc.title : shown), updatedAt: Date.now(), workspaceId: S.wsId, todos: [], messages: [] }; S.currentId = sess.id; }
  const content = [{ type: 'text', text: files ? `${q}\n\n${files}` : q, ...(files || sc ? { shown } : {}) }];
  const sessId = sess.id; const base = sess;
  putSess({ ...sess, updatedAt: Date.now(), messages: A.appendUser(K.repairHistory(sess.messages), content) });
  S.busy = true; S.phase = 'Đang nghĩ'; S.turn = { t0: Date.now(), tools: 0, files: new Set() }; setBusy(); renderAll(); renderMsgs(true);
  let outcome = 'done', err = '';
  try {
    await loadTools();
    const visible = S.tools.filter((d) => K.allowed(S.mode, d.access));
    const apiTools = visible.map((d) => ({ name: d.name, description: d.description, input_schema: d.inputSchema }));
    const ctxRaw = await loadContext();
    const p = project((ws() || {}).projectId);
    // Ngữ cảnh dự án kiểu Claude: hướng dẫn + trí nhớ + đoạn tệp khớp yêu cầu (máy chủ chọn độ dài theo ngữ cảnh model trên máy: 16K gọn, 64K+ đầy đủ)
    const projectText = p ? await api('GET', `/api/proj/context?project=${encodeURIComponent(p.id)}&budget=local&q=${encodeURIComponent(q.slice(0, 300))}`).then((r) => r.text || '').catch(() => '') : '';
    // Máy chủ Socin mới có chế độ "code" (lời nhắc lập trình, ngữ cảnh 24k); máy chủ cũ thì nhét luật Socin Code vào 6000 ký tự ngữ cảnh
    const codeProfile = !!(S.account.ai && Array.isArray(S.account.ai.profiles) && S.account.ai.profiles.includes('code'));
    const ctxText = (max) => K.contextText({ ...(ctxRaw || {}), project: p, projectText, todos: (sessOf(sessId) || {}).todos }, max) + (S.mode === 'plan' ? '\nCHẾ ĐỘ KẾ HOẠCH: chỉ đọc mã, cuối cùng trình bày kế hoạch từng bước để người dùng duyệt; chưa sửa file, chưa chạy lệnh.' : '');
    const llm = await refreshLlm(); const pref = llm ? llm.config.mode : 'auto';
    // Vai trò model: Điều phối = AI Socin (Claude), dự phòng Gemini rồi model trên máy; mất mạng thì tự sang model trên máy.
    // Thư ký (model trên máy) tóm tắt phần lịch sử cũ trước khi gửi để đỡ token; lịch sử trên màn hình giữ nguyên.
    const roles = S.roles || (S.roles = await api('GET', '/api/roles/status').catch(() => null));
    const useRoles = !!roles && pref !== 'local' && pref !== 'socin';
    const compact = (messages) => { const k = S.compact[sessId]; return k && messages.length > k.cut ? [...k.head, ...messages.slice(k.cut)] : messages; };
    if (useRoles) {
      const all = (S.sessions.find((x) => x.id === sessId) || {}).messages || [];
      const k = S.compact[sessId]; const tail = k ? [...k.head, ...all.slice(k.cut)] : all;
      if (window.RoleCore && RoleCore.compressPlan(tail, roles.config).need) {
        const c = await api('POST', '/api/roles/compress', { messages: K.forModel(all) }).catch(() => null);
        if (c && c.compressed) { S.compact[sessId] = { cut: c.cut, head: c.messages.slice(0, 2) }; S.saved = (S.saved || 0) + c.saved; }
      }
    }
    const socin = (S.account.linked || useRoles) && pref !== 'local' ? async (messages) => {
      if (useRoles) {
        const r = await api('POST', '/api/roles/ask', { role: 'lead', messages: A.trimHistory(K.forModel(compact(messages))), tools: apiTools, context: codeProfile ? ctxText(22000) : ctxText(), profile: 'code' }, signal);
        if (r.ok) { S.engine = r.engine; S.offline = !!r.offline; S.engineWhy = r.reason || ''; renderHead(); return { ok: true, content: r.content }; }
        S.offline = !!r.offline; return { ok: false, fallback: false, error: r.error || 'lỗi' };
      }
      const msgs = A.trimHistory(K.forModel(messages));
      const r = await streamAsk('/api/ai/socin', codeProfile ? { messages: msgs, tools: apiTools, context: ctxText(22000), profile: 'code' } : { messages: msgs, tools: apiTools, context: K.socinContext(ctxText()) }, sessId, signal);
      return r.ok ? { ok: true, content: r.content } : { ok: false, fallback: !!r.fallback, error: r.error || 'lỗi' };
    } : null;
    const device = llm && llm.ready && pref !== 'socin' ? async (messages) => {
      const r = await streamAsk('/api/ai/llm/chat', { messages: K.forModel(messages), tools: apiTools, context: ctxText(), profile: 'code' }, sessId, signal);
      return r.ok ? { ok: true, content: r.content } : { ok: false, fallback: false, error: r.error };
    } : null;
    let onDevice = !socin;
    const model = socin || device ? async (messages) => {
      if (!onDevice && socin) { const r = await socin(messages); if (r.ok) { if (!useRoles) S.engine = 'socin'; renderHead(); return r; } if (!r.fallback || !device) return r; onDevice = true; }
      S.engine = 'device'; renderHead(); return device(messages);
    } : null;
    if (!model || q.startsWith('!')) {
      // không có model hoặc "!lệnh": bộ hiểu lệnh cục bộ
      const res = await A.runTurn(sessOf(sessId).messages, {
        model: null, localCtx: { toolNames: visible.map((d) => d.name), parseArgs: A.parseArgs },
        runTool: (name, input) => { S.turn.tools++; return runTool(sessId, name, input, (sessOf(sessId).messages.slice(-1)[0].content.find((b) => b.type === 'tool_use' && b.name === name) || {}).id); },
        onUpdate: (messages) => { setMsgs(sessId, messages); },
        aborted: () => abort,
      });
      if (!model) S.engine = 'rules';
      // bộ hiểu lệnh tự thêm "Xong." sau "!lệnh": bỏ đi cho gọn
      const c = sessOf(sessId);
      if (res.source === 'local' && c) { const last = c.messages[c.messages.length - 1]; if (last && last.role === 'assistant' && last.content.length === 1 && /^(Xong\.|Có \d+ lệnh)/.test(last.content[0].text || '')) { c.messages = c.messages.slice(0, -1); persist(); } }
      if (abort) outcome = 'stopped';
    } else {
      outcome = await agentLoop(sessId, model);
      // Thư ký ghi nhật ký dự án (xong / dở / rủi ro) trên máy, đọc lại được cả khi mất mạng
      if (useRoles && outcome !== 'stopped') { const done = sessOf(sessId); if (done) api('POST', '/api/roles/journal', { project: p ? p.id : 'code-' + S.wsId, messages: K.forModel(done.messages.slice(-12)), who: 'Thư ký' }).catch(() => {}); }
    }
  } catch (e) {
    if (abort || (e && e.name === 'AbortError')) outcome = 'stopped';
    else { outcome = 'error'; err = e.message; const c = sessOf(sessId) || base; setMsgs(sessId, [...K.repairHistory(c.messages), { role: 'assistant', content: [{ type: 'text', text: 'Lỗi: ' + e.message }] }]); }
  } finally {
    const c = sessOf(sessId);
    if (c) {
      if (outcome === 'stopped') c.messages = K.repairHistory(c.messages);
      c.marks = [...(c.marks || []).filter((k) => k.at < c.messages.length), { at: c.messages.length, ms: Date.now() - S.turn.t0, tools: S.turn.tools, files: [...S.turn.files], ...(outcome === 'stopped' ? { stopped: true } : {}), ...(outcome === 'error' ? { error: err || 'lỗi' } : {}) }];
      persist();
    }
    S.busy = false; S.phase = null; S.pending = null; ctl = null; setBusy(); renderAll(); renderMsgs(true); loadContext(); loadChanges().then(() => { if (S.panel) renderPanel(); });
    // tin nhắn gõ khi lượt vừa kết thúc: gửi luôn
    if (S.queue.length && outcome !== 'stopped') { const qs = S.queue.splice(0); send(qs.map((x) => x.text).join('\n\n')); }
    else if (outcome === 'stopped' && S.queue.length) { $('input').value = S.queue.splice(0).map((x) => x.text).join('\n\n'); autosize(); }
  }
}
const SEND_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 19V5M6 11l6-6 6 6"/></svg>';
const STOP_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="7" y="7" width="10" height="10" rx="2" fill="currentColor"/></svg>';
function setBusy() {
  const b = $('send'); const typing = S.busy && $('input').value.trim();
  b.innerHTML = S.busy && !typing ? STOP_ICON : SEND_ICON; b.className = S.busy && !typing ? 'busy' : '';
  b.title = S.busy ? (typing ? 'Gửi thêm cho agent (Enter)' : 'Dừng (Esc)') : 'Gửi (Enter)'; b.setAttribute('aria-label', S.busy && !typing ? 'Dừng' : 'Gửi');
  $('input').placeholder = S.busy ? 'Gõ thêm để chỉnh hướng, agent đọc ở bước sau… (Esc dừng)' : 'Giao việc cho Socin Code… (/ lệnh nhanh, @ chèn file, ! chạy lệnh)';
}
setBusy();
function stop() {
  abort = true; if (ctl) ctl.abort();
  const c = current(); if (c) api('POST', '/api/code/kill', { session: c.id }).catch(() => {});
  if (S.pending) answerAsk('deny');
}
$('send').onclick = () => (S.busy && !$('input').value.trim() ? stop() : send());
const MODE_ORDER = ['ask', 'edit', 'plan'];
function cycleMode() { S.mode = MODE_ORDER[(MODE_ORDER.indexOf(S.mode) + 1) % MODE_ORDER.length]; store.set('scode.mode', S.mode); renderAll(); }
document.addEventListener('keydown', (e) => {
  if (S.pending) {
    const inWhy = document.activeElement === $('askWhy');
    const typing = document.activeElement === $('input') && $('input').value;
    if (!inWhy && !typing && /^[123]$/.test(e.key)) {
      const opts = [...document.querySelectorAll('#ask2 .aopt')]; const b = opts[+e.key - 1];
      if (b) { e.preventDefault(); if (b.dataset.v === 'deny') $('askWhy').focus(); else answerAsk(b.dataset.v); }
      return;
    }
    if (e.key === 'Escape' && !inWhy && $('slash').hidden) { e.preventDefault(); answerAsk('deny'); return; }
  }
  if (e.key === 'Escape' && S.busy && $('slash').hidden && !document.querySelector('dialog[open]')) stop();
});

// ---------- ô nhập: "/", "@" ----------
const input = $('input');
function autosize() { input.style.height = 'auto'; input.style.height = Math.min(240, input.scrollHeight) + 'px'; }
let slashSel = 0, hits = [], hitKind = '';
async function openSlash() {
  const v = input.value; const at = /(?:^|\s)@([\w./-]*)$/.exec(v.slice(0, input.selectionStart));
  if (at && ws()) {
    const r = await api('GET', `/api/code/files?ws=${encodeURIComponent(S.wsId)}&q=${encodeURIComponent(at[1])}`).catch(() => ({ files: [] }));
    hits = (r.files || []).slice(0, 12).map((f) => ({ name: f, title: '' })); hitKind = '@';
  } else {
    const m = /^\/([\w-]*)$/.exec(v.trim()); if (!m) return closeSlash();
    const k = A.norm(m[1]);
    hits = [...K.SLASH.map((s) => ({ name: s.name, title: s.title, grp: 'Lệnh nhanh' })), ...S.tools.map((t) => ({ name: t.name, title: t.title, grp: 'Gọi trực tiếp' }))].filter((t) => !k || A.norm(t.name + ' ' + t.title).includes(k)); hitKind = '/';
  }
  if (!hits.length) return closeSlash();
  slashSel = Math.min(slashSel, hits.length - 1); let g = ''; let html = '';
  hits.forEach((t, i) => { if (t.grp && t.grp !== g) { g = t.grp; html += `<li class="grp">${esc(g)}</li>`; } html += `<li data-i="${i}" class="${i === slashSel ? 'on' : ''}"><code>${hitKind === '@' ? '@' : '/'}${esc(t.name)}</code><span>${esc(t.title)}</span></li>`; });
  $('slash').innerHTML = html; $('slash').hidden = false;
  $('slash').querySelectorAll('li[data-i]').forEach((li) => { li.onmousedown = (e) => { e.preventDefault(); pick(+li.dataset.i); }; });
}
function closeSlash() { $('slash').hidden = true; hits = []; }
function pick(i) {
  const t = hits[i]; if (!t) return;
  if (hitKind === '@') { const pos = input.selectionStart; const before = input.value.slice(0, pos).replace(/@([\w./-]*)$/, ''); input.value = before + input.value.slice(pos); if (!S.mentions.includes(t.name)) S.mentions.push(t.name); renderMentions(); }
  else input.value = '/' + t.name + ' ';
  closeSlash(); input.focus(); autosize();
}
function renderMentions() { $('mentions').innerHTML = S.mentions.map((f, i) => `<span>@${esc(f)}<b data-i="${i}">✕</b></span>`).join(''); $('mentions').querySelectorAll('b').forEach((b) => { b.onclick = () => { S.mentions.splice(+b.dataset.i, 1); renderMentions(); }; }); }
input.addEventListener('input', () => { autosize(); slashSel = 0; openSlash(); if (S.busy) setBusy(); });
input.addEventListener('keydown', (e) => {
  if (!$('slash').hidden) {
    if (e.key === 'ArrowDown') { slashSel = Math.min(slashSel + 1, hits.length - 1); openSlash(); e.preventDefault(); return; }
    if (e.key === 'ArrowUp') { slashSel = Math.max(slashSel - 1, 0); openSlash(); e.preventDefault(); return; }
    if (e.key === 'Tab' || (e.key === 'Enter' && !e.shiftKey)) { pick(slashSel); e.preventDefault(); return; }
    if (e.key === 'Escape') { closeSlash(); e.stopPropagation(); return; }
  }
  if (e.key === 'Tab' && e.shiftKey) { e.preventDefault(); cycleMode(); return; }
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); send(); }
});
document.querySelectorAll('#mode button').forEach((b) => { b.onclick = () => { S.mode = b.dataset.m; store.set('scode.mode', S.mode); renderAll(); }; });

// ---------- Model ----------
function renderModelBtn() { $('modelBtn').textContent = 'Model: ' + MODE_LABEL[S.llm ? S.llm.config.mode : 'auto']; }
$('modelBtn').onclick = async () => {
  const pop = $('modelPop'); if (!pop.hidden) { pop.hidden = true; return; }
  const l = await refreshLlm(); pop.hidden = false;
  if (!l) { pop.innerHTML = '<p class="mut">Không đọc được trạng thái model.</p>'; return; }
  const ai = S.account.ai;
  pop.innerHTML = `<h4>Model cho Socin Code</h4><div class="modes">${['auto', 'socin', 'local'].map((m) => `<div class="opt ${l.config.mode === m ? 'on' : ''}" data-m="${m}"><b>${MODE_LABEL[m]}</b><span>${m === 'auto' ? 'AI Socin khi có mạng, mất mạng dùng model trên máy' : m === 'socin' ? 'Chỉ AI Socin (Claude/GPT/Gemini do admin cài)' : 'Chỉ chạy trên máy, mã không rời máy'}</span></div>`).join('')}</div>
    <div class="sm">AI Socin: ${S.account.linked ? (ai && ai.enabled ? `${esc(ai.provider_label || ai.provider)} · ${esc(ai.model)}` : 'doanh nghiệp chưa bật AI') : 'chưa đăng nhập (đăng nhập ở màn Trò chuyện)'}</div>
    <div class="sm">Trên máy: ${l.ready ? `<span class="tag ok">Sẵn sàng</span> ${esc(l.config.model)}` : l.installed ? `chưa có model ${esc(l.config.model)}` : 'chưa cài Ollama'} · <a href="/#model">Cài đặt model</a></div>
    <div class="sm mut">Lập trình nhiều bước cần model mạnh: nên dùng Claude (AI Socin, hoặc Claude Code bằng gói của anh: chọn ở Vai trò model → Điều phối). Model 4B trên máy hợp với việc nhỏ, đọc và giải thích mã.</div>`;
  pop.querySelectorAll('[data-m]').forEach((el) => { el.onclick = async () => { S.llm = await api('POST', '/api/ai/llm/config', { mode: el.dataset.m }); renderModelBtn(); $('modelPop').hidden = true; }; });
  pop.insertAdjacentHTML('beforeend', '<div id="rolesBox" class="roles"><p class="sm mut">Đang đọc vai trò model…</p></div>');
  renderRoles(await api('GET', '/api/roles/status?refresh=1').catch(() => null));
};
// ---------- Vai trò model: Điều phối / Thư ký / Thợ phụ ----------
/** Đội model tại máy: model Ollama riêng cho từng vai, bật "Claude chỉ thiết kế", lệnh kiểm tra mặc định. */
function teamBox(st) {
  const c = st.config; const t = c.team || {}; const dv = c.device || {}; const list = st.deviceModels || []; const m = st.machine;
  const sel = (role, hint) => `<select data-dev="${role}"><option value="">Model chung${hint ? ' (gợi ý ' + esc(hint) + ')' : ''}</option>${[...new Set([...list, dv[role]].filter(Boolean))].map((x) => `<option ${dv[role] === x ? 'selected' : ''}>${esc(x)}</option>`).join('')}</select>`;
  const p = m && m.profile;
  return `<h4>Đội model tại máy</h4>
    <label class="sm" style="display:flex;gap:6px;align-items:flex-start"><input type="checkbox" id="teamDesign" ${t.design ? 'checked' : ''}><span><b>Claude chỉ thiết kế</b>: Claude viết đặc tả, chia gói, duyệt diff; thợ trên máy sửa file trong worktree riêng và tự chạy test.</span></label>
    <div class="row sm"><span style="width:70px">🛠 Thợ</span>${sel('worker', p && p.worker)}</div>
    <div class="row sm"><span style="width:70px">📝 Thư ký</span>${sel('clerk', p && p.clerk)}</div>
    <div class="row sm"><input id="teamVerify" value="${esc(t.verify || '')}" placeholder="Lệnh kiểm tra mặc định, vd npm test" style="flex:1;min-width:150px;padding:5px 8px;font-size:12.5px">
      <select id="teamRounds" title="Số lần thợ tự sửa khi test đỏ">${[0, 1, 2, 3, 4, 5].map((k) => `<option value="${k}" ${t.rounds === k ? 'selected' : ''}>tự sửa ${k} lần</option>`).join('')}</select><button class="ghost sm" id="teamSave">Lưu</button></div>
    <h4>Đội mạnh hơn</h4>
    <div class="row sm"><span style="width:110px">Thử nhiều bản</span><select id="teamAttempts" title="Cùng một việc giao nhiều thợ làm song song, giữ bản qua test và gọn nhất">${[1, 2, 3].map((k) => `<option value="${k}" ${(t.attempts || 1) === k ? 'selected' : ''}>${k === 1 ? '1 bản (tắt)' : k + ' bản song song'}</option>`).join('')}</select></div>
    <div class="row sm"><span style="width:110px">Soát chéo</span><select id="teamReview" title="Model khác thợ đọc diff, kết luận ĐẠT / CẦN SỬA">${[['', 'Tắt'], ['auto', 'Tự chọn model khác thợ'], ['claude', 'Claude Code'], ['gemini', 'Gemini'], ['socin', 'AI Socin'], ['device', 'Thư ký trên máy']].map(([v, l]) => `<option value="${v}" ${(t.review == null ? 'auto' : t.review) === v ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
    <label class="sm" style="display:flex;gap:6px;align-items:center"><input type="checkbox" id="teamMemory" ${t.memory !== false ? 'checked' : ''}><span><b>Trí nhớ đội</b>: ghi lỗi đã sửa + ý soát chéo, thợ đọc trước khi làm.</span> <a href="#" id="teamLessons">Xem</a></label>
    <div class="sm mut" id="teamLessonsBox" hidden></div>
    ${m ? `<div class="sm mut">${m.ramGb} GB RAM · ${esc(p.label)} · ngữ cảnh ${Math.round(m.numCtx / 1024)}K.${p.id === 'big' ? ' Thợ + Thư ký cùng nạp (~23 GB + 18 GB) vừa bộ nhớ GPU; tránh model trên 50 GB khi chạy song song (macOS chỉ cho GPU ~75% RAM).' : ''}</div>` : ''}`;
}
/** Dự phòng giữa các lõi: lõi vừa lỗi tạm nghỉ (lượt sau dùng lõi kế), nhật ký lần chuyển gần nhất. */
function failoverBox(st) {
  const cool = st.cooling || []; const sw = (st.switches || []).slice(0, 5);
  const name = (e) => esc(((st.engines || {})[e] || {}).label || e || '—');
  const t = (ms) => new Date(ms).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' });
  if (!cool.length && !sw.length) return '<div class="sm mut">Dự phòng: lõi lỗi (hết hạn mức, khoá sai, quá tải, mất mạng) sẽ tạm nghỉ và tự chuyển sang lõi kế. Chưa có lần chuyển nào.</div>';
  return `<h4>Dự phòng</h4>
    ${cool.map((c) => `<div class="sm">⏸ <b>${esc(c.label)}</b> nghỉ còn ${Math.max(1, Math.round(c.secondsLeft / 60))} phút · ${esc(c.why)}</div>`).join('')}
    ${sw.map((x) => `<div class="sm mut">${t(x.at)} · ${esc((st.roles[x.role] || {}).label || x.role)}: ${name(x.from)} → ${x.to ? name(x.to) : 'dừng'} · ${esc(x.why)}</div>`).join('')}
    ${cool.length ? '<button class="ghost sm" id="coolReset">Thử lại ngay</button>' : ''}`;
}
/** Lõi Claude Code: dùng lệnh claude đã đăng nhập trên máy (gói Pro/Max hoặc khoá API), không qua máy chủ Socin. */
function claudeBox(st) {
  const c = (st.config.claude || {}); const list = st.claudeModels || ['', 'sonnet', 'opus', 'haiku'];
  return `<div class="row sm"><span style="flex:1">${st.health.claude ? '✓' : '✗'} <b>Claude Code</b> ${st.health.claude ? 'đã cài' : 'chưa cài (cài rồi gõ claude để đăng nhập)'}</span>
      <select id="ccModel" title="Model Claude Code dùng khi làm Điều phối">${[...new Set([...list, c.model || ''])].map((m) => `<option value="${esc(m)}" ${(c.model || '') === m ? 'selected' : ''}>${m ? esc(m) : 'Model mặc định'}</option>`).join('')}</select>
      <button class="ghost sm" id="ccTest" ${st.health.claude ? '' : 'disabled'}>Thử</button></div><div class="sm mut" id="ccRes"></div>`;
}
function renderRoles(st) {
  const box = $('rolesBox'); if (!box) return;
  if (!st) { box.innerHTML = '<p class="sm mut">Không đọc được vai trò model.</p>'; return; }
  S.roles = st;
  const h = st.health; const dot = (on) => `<span class="dot ${on ? 'on' : 'off'}"></span>`;
  const u = st.usage || {}; const n = (x) => Number(x || 0).toLocaleString('vi-VN');
  box.innerHTML = `<h4>Vai trò model ${h.online ? '' : '<span class="tag">⚡ Mất mạng</span>'}</h4>
    ${Object.entries(st.roles).map(([id, r]) => `<div class="role"><span class="ri">${r.icon}</span><span class="rt"><b>${esc(r.label)}</b><small>${esc(r.desc)}</small><small>Đang dùng: <b>${esc(st.picks[id].label)}</b>${st.picks[id].reason ? ' · ' + esc(st.picks[id].reason) : ''}</small></span>
      <select data-role="${id}"><option value="auto">Tự chọn</option>${r.engines.map((e) => `<option value="${e}" ${st.config.roles[id] === e ? 'selected' : ''}>${esc(st.engines[e].label)}</option>`).join('')}</select></div>`).join('')}
    <div class="sm">Lõi: ${['socin', 'claude', 'device', 'gemini', 'jcode', 'opencode', 'codex'].map((e) => `${dot(h[e])}${esc(ENGINE_NAME[e])}`).join(' · ')}</div>
    <div class="row sm"><input id="gemKey" type="password" placeholder="${st.geminiKey ? 'Đã có khoá Gemini (nhập để đổi)' : 'Khoá Gemini (aistudio.google.com/apikey)'}" style="flex:1;min-width:150px;padding:5px 8px;font-size:12.5px">
      <select id="gemModel">${st.geminiModels.map((m) => `<option ${st.config.gemini.model === m ? 'selected' : ''}>${m}</option>`).join('')}</select><button class="ghost sm" id="gemSave">Lưu</button></div>
    <div class="row sm"><span class="mut">Đọc rộng (&gt;${n(st.config.gemini.wideAt)} token):</span><select id="gemWide">${st.geminiModels.map((m) => `<option ${st.config.gemini.wideModel === m ? 'selected' : ''}>${m}</option>`).join('')}</select>
      <span class="mut">Rà bảo mật PR:</span><select id="gemReview">${st.geminiModels.map((m) => `<option ${st.config.gemini.reviewModel === m ? 'selected' : ''}>${m}</option>`).join('')}</select></div>
    <div class="sm mut">Gemini đọc cả repo cho Claude (lệnh wide_read, luôn hỏi trước) và rà bảo mật PR ở Socin Kiểm định (bật trong Socin CI). Dùng khoá trả phí: gói miễn phí Google dùng dữ liệu để cải thiện sản phẩm.</div>
    ${failoverBox(st)}
    ${claudeBox(st)}
    ${teamBox(st)}
    <div class="sm mut">7 ngày: đám mây ${n(u.cloud)} token · trên máy ${n(u.local)} token · thư ký tiết kiệm ${n(u.saved)} token. Chưa có jcode/Codex thì cài theo hướng dẫn của từng dự án, Socin tự nhận.</div>`;
  box.querySelectorAll('select[data-role]').forEach((el) => { el.onchange = async () => renderRoles(await api('POST', '/api/roles/config', { roles: { [el.dataset.role]: el.value } }).catch((e) => (alert(e.message), st))); });
  const saveRoles = async (patch) => renderRoles(await api('POST', '/api/roles/config', patch).catch((e) => (alert(e.message), st)));
  box.querySelectorAll('select[data-dev]').forEach((el) => { el.onchange = () => saveRoles({ device: { [el.dataset.dev]: el.value } }); });
  const td = $('teamDesign'); if (td) td.onchange = () => saveRoles({ team: { design: td.checked } });
  const ta = $('teamAttempts'); if (ta) ta.onchange = () => saveRoles({ team: { attempts: Number(ta.value) } });
  const tr = $('teamReview'); if (tr) tr.onchange = () => saveRoles({ team: { review: tr.value } });
  const tm = $('teamMemory'); if (tm) tm.onchange = () => saveRoles({ team: { memory: tm.checked } });
  const tl = $('teamLessons'); if (tl) tl.onclick = async (e) => {
    e.preventDefault(); const b = $('teamLessonsBox'); if (!b.hidden) { b.hidden = true; return; }
    const w = ws(); if (!w) { b.hidden = false; b.textContent = 'Mở một thư mục dự án để xem trí nhớ đội của nó.'; return; }
    const r = await api('GET', '/api/roles/lessons?path=' + encodeURIComponent(w.path)).catch((x) => ({ lines: [], error: x.message }));
    b.hidden = false; b.innerHTML = r.lines && r.lines.length ? `<div style="max-height:180px;overflow:auto;white-space:pre-wrap">${esc(r.lines.join('\n'))}</div><button class="ghost sm" id="teamLessonsClear">Xoá trí nhớ của thư mục này</button>` : esc(r.error || 'Chưa có bài học nào cho thư mục này.');
    const cl = $('teamLessonsClear'); if (cl) cl.onclick = async () => { if (!confirm('Xoá toàn bộ trí nhớ đội của thư mục này?')) return; await api('POST', '/api/roles/lessons', { path: w.path, action: 'clear' }).catch(() => {}); b.hidden = true; };
  };
  const tv = $('teamSave'); if (tv) tv.onclick = () => saveRoles({ team: { verify: $('teamVerify').value.trim(), rounds: Number($('teamRounds').value) } });
  const cs = $('ccModel'); if (cs) cs.onchange = () => saveRoles({ claude: { model: cs.value } });
  const ct = $('ccTest'); if (ct) ct.onclick = async () => { ct.disabled = true; $('ccRes').textContent = 'Đang hỏi thử Claude Code…'; const r = await api('POST', '/api/roles/claude/test', {}).catch((e) => ({ ok: false, error: e.message })); $('ccRes').textContent = r.ok ? `Dùng được (model ${r.model}). Chọn "Claude Code" ở vai Điều phối để dùng gói Claude của anh.` : r.error; ct.disabled = false; };
  const cr = $('coolReset'); if (cr) cr.onclick = async () => renderRoles(await api('POST', '/api/roles/cool/reset', {}).catch((e) => (alert(e.message), st)));
  $('gemSave').onclick = async () => { const k = $('gemKey').value.trim(); renderRoles(await api('POST', '/api/roles/config', { gemini: { model: $('gemModel').value, wideModel: $('gemWide').value, reviewModel: $('gemReview').value }, ...(k ? { geminiKey: k } : {}) }).catch((e) => (alert(e.message), st))); };
}
document.addEventListener('mousedown', (e) => { if (!e.target.closest('#modelPop,#modelBtn')) $('modelPop').hidden = true; });

// ---------- khung bên ----------
document.querySelectorAll('#panelTabs button').forEach((b) => { b.onclick = () => (S.panel === b.dataset.p && !$('side').hidden ? closePanel() : openPanel(b.dataset.p)); });
$('sideClose').onclick = () => closePanel();
$('planBar').onclick = () => (S.panel === 'plan' && !$('side').hidden ? closePanel() : openPanel('plan'));
$('sideRefresh').onclick = () => openPanel(S.panel);
function closePanel() { $('side').hidden = true; S.panel = null; document.querySelectorAll('#panelTabs button').forEach((x) => x.classList.remove('on')); }
async function openPanel(p) {
  if (!ws()) return;
  S.panel = p; $('side').hidden = false;
  document.querySelectorAll('#panelTabs button').forEach((x) => x.classList.toggle('on', x.dataset.p === p));
  if (p === 'changes') await loadChanges();
  if (p === 'context') await loadContext();
  renderPanel();
}
let fileQ = '';
async function renderPanel() {
  const body = $('sideBody'); const p = S.panel; if (!p) return;
  $('sideTitle').textContent = { changes: 'Thay đổi chưa commit', plan: 'Kế hoạch', files: 'File trong dự án', context: 'Ngữ cảnh gửi cho agent', workers: 'Thợ, phạm vi và CSDL' }[p];
  if (p === 'changes') {
    const ch = S.changes;
    if (!ch) { body.innerHTML = '<p class="mut">Không đọc được.</p>'; return; }
    if (!ch.repo) { body.innerHTML = '<p class="mut">Thư mục này chưa là repo git. Gõ <code>!git init</code> để bắt đầu theo dõi thay đổi.</p>'; return; }
    const parts = String(ch.diff || '').split(/^diff --git /m).filter(Boolean);
    body.innerHTML = `<div class="sm mut">Nhánh <b class="mono">${esc(ch.branch)}</b> · ${ch.files.length} file</div>
      <ul class="flist">${ch.files.map((f) => `<li data-f="${esc(f.file)}"><span class="st">${esc(f.code.trim() || '?')}</span>${esc(f.file)}</li>`).join('') || '<li class="mut">Không có thay đổi.</li>'}</ul>
      ${parts.map((d) => { const name = (/ b\/(.+)\n/.exec(d) || [])[1] || ''; const add = (d.match(/^\+(?!\+\+)/gm) || []).length, del = (d.match(/^-(?!--)/gm) || []).length; return `<div class="fcard"><div class="fh"><span class="fn">${esc(name)}</span><span class="add">+${add}</span><span class="del">−${del}</span></div>${diffHtml(d.slice(d.indexOf('\n@@') + 1))}</div>`; }).join('')}
      ${ch.files.length ? '<div class="row"><button class="ghost sm" id="pcReview">Nhờ agent review</button><button class="ghost sm" id="pcCommit">Nhờ agent tạo commit</button></div>' : ''}`;
    const rv = $('pcReview'); if (rv) rv.onclick = () => send('/review');
    const cm = $('pcCommit'); if (cm) cm.onclick = () => send('/commit');
    body.querySelectorAll('[data-f]').forEach((li) => { li.onclick = () => { S.panel = 'files'; showFile(li.dataset.f); }; });
  } else if (p === 'plan') {
    const c = current(); const t = c ? c.todos || [] : [];
    body.innerHTML = t.length ? todoHtml(t) + `<div class="sm mut">${t.filter((x) => x.status === 'done').length}/${t.length} việc xong. Agent tự cập nhật khi làm.</div>` : '<p class="mut">Chưa có kế hoạch. Việc nhiều bước, agent sẽ tự ghi kế hoạch ở đây. Muốn duyệt trước khi sửa, chọn chế độ <b>Kế hoạch</b>.</p>';
  } else if (p === 'files') {
    const r = await api('GET', `/api/code/files?ws=${encodeURIComponent(S.wsId)}&q=${encodeURIComponent(fileQ)}`).catch(() => ({ files: [] }));
    body.innerHTML = `<input id="fq" placeholder="Tìm file" value="${esc(fileQ)}"><ul class="flist">${(r.files || []).map((f) => `<li data-f="${esc(f)}">${esc(f)}</li>`).join('') || '<li class="mut">Không có.</li>'}</ul>`;
    const fq = $('fq'); fq.oninput = () => { fileQ = fq.value; clearTimeout(fq.t); fq.t = setTimeout(async () => { await renderPanel(); const n = $('fq'); n.focus(); n.setSelectionRange(n.value.length, n.value.length); }, 200); };
    body.querySelectorAll('[data-f]').forEach((li) => { li.onclick = () => showFile(li.dataset.f); });
  } else if (p === 'workers') {
    const w = ws();
    const [wk, db] = await Promise.all([api('GET', `/api/code/workers?ws=${encodeURIComponent(S.wsId)}`).catch(() => ({ workers: [], scope: [] })), api('GET', `/api/code/db?ws=${encodeURIComponent(S.wsId)}`).catch(() => ({}))]);
    const ST = { ready: 'chờ kiểm định/gộp', running: 'đang làm', applied: 'đã gộp', empty: 'không đổi gì', error: 'lỗi' };
    const live = (wk.workers || []).filter((x) => ['ready', 'running', 'error'].includes(x.state));
    const old = (wk.workers || []).filter((x) => !['ready', 'running', 'error'].includes(x.state)).slice(0, 5);
    body.innerHTML = `<div class="sm mut">Điều phối 3 tầng: agent chính lập kế hoạch và giao gói (<code>delegate_task</code>), thợ jcode/Codex làm song song trong worktree riêng, bạn hoặc agent kiểm định diff + test rồi mới gộp.</div>
      <label class="mut sm" style="margin-top:8px;display:block"><b>Phạm vi được sửa</b> của thư mục này (mỗi dòng một thư mục/file, vd <code>src/ui</code>; bỏ trống = cả dự án). Agent và thợ sửa ngoài phạm vi bị chặn/trả lại.</label>
      <textarea id="wkScope" rows="3" style="width:100%" placeholder="src/ui&#10;src/api">${esc((wk.scope || []).join('\n'))}</textarea>
      <div class="row"><button class="ghost sm" id="wkScopeSave">Lưu phạm vi</button></div>
      <label class="mut sm" style="margin-top:8px;display:block"><b>CSDL chỉ đọc</b> cho lệnh <code>db_query</code> (lưu trên máy này, mode 600, không vào git)</label>
      ${db.db ? `<div class="sm">Đang gắn: <b>${esc(db.db.kind === 'sqlite' ? 'SQLite' : 'Postgres')}</b> <code>${esc(db.db.label)}</code> <button class="ghost sm" id="dbClear">Gỡ</button></div>` : `<div class="row"><select id="dbKind"><option value="sqlite">SQLite (file)</option><option value="postgres">Postgres</option></select><input id="dbVal" placeholder="data/app.db hoặc postgres://user:pass@host:5432/db" style="flex:1"><button class="ghost sm" id="dbSave">Gắn</button></div><div class="sm mut">${db.psql ? '' : 'Postgres cần psql (brew install libpq). '}Nên dùng tài khoản DB chỉ có quyền đọc.</div>`}
      <div class="sm mut" style="margin-top:10px"><b>Việc của thợ</b></div>
      ${live.map((x) => `<div class="fcard"><div class="fh"><span class="fn">${esc(x.name || x.id)} · ${esc(x.engine)}</span><span class="tag">${esc(ST[x.state] || x.state)}</span></div>
        <div class="sm mut" style="padding:4px 10px">Nhánh <code>${esc(x.branch)}</code> · phạm vi ${esc((x.scope || []).join(', ') || 'cả dự án')} · ${(x.files || []).length} file${x.reverted && x.reverted.length ? ` · <span class="err">trả lại ${x.reverted.length} file ngoài phạm vi</span>` : ''}${x.error ? ` · <span class="err">${esc(x.error)}</span>` : ''}</div>
        <div class="sm" style="padding:0 10px">${esc(String(x.task).slice(0, 200))}</div>
        <div class="row" style="padding:4px 10px">${x.state === 'ready' ? `<button class="ghost sm" data-wdiff="${esc(x.id)}">Xem diff</button><button class="ghost sm" data-wapply="${esc(x.id)}">Gộp vào dự án</button>` : ''}<button class="ghost sm" data-wdrop="${esc(x.id)}">Bỏ</button></div><div id="wd-${esc(x.id)}"></div></div>`).join('') || '<p class="mut sm">Chưa có việc nào đang chờ. Nhờ agent: "chia việc này cho thợ, mỗi thợ một phạm vi".</p>'}
      ${old.length ? `<div class="sm mut">Gần đây: ${old.map((x) => `${esc(x.name || x.id)} (${esc(ST[x.state] || x.state)})`).join(' · ')}</div>` : ''}`;
    $('wkScopeSave').onclick = async () => { const r = await api('POST', '/api/code/workspaces/update', { id: w.id, scope: $('wkScope').value }).catch((e) => ({ error: e.message })); if (r.error) return alert(r.error); w.scope = r.workspace.scope; await loadContext(); renderPanel(); };
    const ds = $('dbSave'); if (ds) ds.onclick = async () => { const kind = $('dbKind').value; const v = $('dbVal').value.trim(); const r = await api('POST', '/api/code/db', { ws: S.wsId, kind, ...(kind === 'sqlite' ? { path: v } : { url: v }) }).catch((e) => ({ error: e.message })); if (r.error) return alert(r.error); await loadContext(); renderPanel(); };
    const dc = $('dbClear'); if (dc) dc.onclick = async () => { await api('POST', '/api/code/db', { ws: S.wsId }).catch(() => {}); await loadContext(); renderPanel(); };
    body.querySelectorAll('[data-wdiff]').forEach((b) => { b.onclick = async () => { const r = await api('GET', `/api/code/workers/diff?ws=${encodeURIComponent(S.wsId)}&id=${encodeURIComponent(b.dataset.wdiff)}`).catch(() => ({ diff: '' })); $('wd-' + b.dataset.wdiff).innerHTML = String(r.diff || '').split(/^diff --git /m).filter(Boolean).map((d) => `<div class="fcard"><div class="fh"><span class="fn">${esc((/ b\/(.+)\n/.exec(d) || [])[1] || '')}</span></div>${diffHtml(d.slice(d.indexOf('\n@@') + 1))}</div>`).join(''); }; });
    body.querySelectorAll('[data-wapply],[data-wdrop]').forEach((b) => { b.onclick = async () => { const id = b.dataset.wapply || b.dataset.wdrop; const action = b.dataset.wapply ? 'apply' : 'discard'; if (action === 'discard' && !confirm('Bỏ việc của thợ này (xoá worktree và nhánh)?')) return; const r = await api('POST', '/api/code/workers/apply', { ws: S.wsId, id, action }).catch((e) => ({ ok: false, text: e.message })); if (!r.ok) alert(r.text || r.error); await loadChanges(); renderPanel(); }; });
  } else if (p === 'context') {
    const c = S.ctx; const w = ws();
    const pj = project(w.projectId);
    const projectText = pj ? await api('GET', `/api/proj/context?project=${encodeURIComponent(pj.id)}&budget=local`).then((r) => r.text || '').catch(() => '') : '';
    const txt = c ? K.contextText({ ...c, project: pj, projectText, todos: (current() || {}).todos }) : '';
    body.innerHTML = `<label class="mut sm">Gắn với dự án Studio (hướng dẫn, trí nhớ và đoạn tệp liên quan của dự án đi kèm mỗi lượt)</label><select id="ctxProj"><option value="">Không gắn</option>${S.projects.map((x) => `<option value="${esc(x.id)}" ${x.id === w.projectId ? 'selected' : ''}>${esc(x.icon + ' ' + x.name)}</option>`).join('')}</select>
      <div class="sm mut">Agent nhận kèm mỗi lượt (${txt.length} ký tự):</div><pre class="viewer" style="white-space:pre-wrap">${esc(txt)}</pre>
      <div class="sm mut">Ghi nhớ dự án: ${c && c.memory ? `<b>${esc(c.memory.file)}</b>` : 'chưa có SOCIN.md (gõ /init để agent tạo)'} · ${S.tools.length} lệnh agent dùng được.</div>
      <div class="row"><button class="ghost sm" id="ctxRm">Gỡ thư mục khỏi Socin Code</button></div>`;
    $('ctxProj').onchange = async (e) => { w.projectId = e.target.value || ''; await api('POST', '/api/code/workspaces/update', { id: w.id, projectId: w.projectId }).catch(() => {}); renderPanel(); };
    $('ctxRm').onclick = async () => { if (!confirm(`Gỡ ${w.name} khỏi danh sách? (Không xoá file nào trên máy.)`)) return; await api('POST', '/api/code/workspaces/remove', { id: w.id }); S.wsId = ''; store.set('scode.ws', ''); closePanel(); await loadWorkspaces(); renderAll(); };
  }
}
async function showFile(f) {
  const body = $('sideBody'); $('sideTitle').textContent = f;
  try { const r = await api('GET', `/api/code/file?ws=${encodeURIComponent(S.wsId)}&path=${encodeURIComponent(f)}`); body.innerHTML = `<div class="row"><button class="ghost sm" id="fvBack">← Danh sách</button><button class="ghost sm" id="fvAt">Chèn @${esc(f)} vào câu hỏi</button></div><pre class="viewer">${esc(r.text).split('\n').map((l, i) => `<span class="mut">${String(i + 1).padStart(4)}  </span>${l}`).join('\n')}</pre>`; }
  catch (e) { body.innerHTML = `<div class="row"><button class="ghost sm" id="fvBack">← Danh sách</button></div><p class="err">${esc(e.message)}</p>`; }
  $('fvBack').onclick = () => { S.panel = 'files'; renderPanel(); };
  const at = $('fvAt'); if (at) at.onclick = () => { if (!S.mentions.includes(f)) S.mentions.push(f); renderMentions(); input.focus(); };
}

// ---------- chọn thư mục ----------
function renderPickView() {
  const sug = S.suggest || [];
  $('v-pick').innerHTML = `<div class="pick"><h2>Mở một thư mục dự án để bắt đầu</h2>
    <p class="mut">Socin Code làm việc như một lập trình viên ngồi cạnh bạn: đọc mã, sửa file, chạy test, dùng git. Mọi thao tác chỉ trong thư mục bạn chọn, sửa và chạy lệnh đều hỏi trước.</p>
    <div class="row"><button class="cta" id="pvNew">Tạo dự án mới…</button><button class="ghost" id="pvPick">Chọn thư mục có sẵn…</button><button class="ghost" id="pvClone">Clone repo GitHub…</button></div>
    <p class="sm mut">Dự án mới và repo clone được tạo tự động trong <span class="mono">${esc(S.root || '~/SocinProjects')}</span> (đổi ở hộp chọn thư mục).</p>
    ${S.workspaces.length ? `<h2 class="mut" style="font-size:13px">Đã mở trước đây</h2><div class="cards">${S.workspaces.map((w) => `<div class="pcard" data-w="${esc(w.id)}" style="cursor:pointer"><div class="hd"><span class="ic">📂</span><b>${esc(w.name)}</b></div><p class="mono" style="font-size:11.5px;word-break:break-all">${esc(w.path)}</p>${w.exists === false ? '<span class="tag warn">Không còn trên máy</span>' : ''}</div>`).join('')}</div>` : ''}
    ${sug.length ? `<h2 class="mut" style="font-size:13px">Gợi ý trên máy này</h2><div class="cards">${sug.slice(0, 9).map((s) => `<div class="pcard" data-s="${esc(s.path)}" style="cursor:pointer"><b>${esc(s.path.split(/[\\/]/).pop())}</b><p class="mono" style="font-size:11.5px;word-break:break-all">${esc(s.path)}</p><span class="tag">${esc(s.why)}</span></div>`).join('')}</div>` : ''}</div>`;
  $('pvPick').onclick = () => openPicker();
  $('pvClone').onclick = () => openPicker(true);
  $('pvNew').onclick = () => openPicker('new');
  $('v-pick').querySelectorAll('[data-w]').forEach((el) => { el.onclick = () => useWs(el.dataset.w); });
  $('v-pick').querySelectorAll('[data-s]').forEach((el) => { el.onclick = () => addWs(el.dataset.s); });
}
async function useWs(id) { S.wsId = id; store.set('scode.ws', id); S.currentId = (S.sessions.find((c) => c.workspaceId === id) || {}).id || null; S.engine = null; renderAll(); await Promise.all([loadContext(), loadChanges()]); renderAll(); if (S.panel) openPanel(S.panel); }
async function addWs(p, opts) {
  try {
    let r = await api('POST', '/api/code/workspaces', { path: p, ...(opts || {}) });
    if (r.error && /^Không thấy thư mục/.test(r.error) && confirm(r.error + '\n\nTạo thư mục này luôn?')) r = await api('POST', '/api/code/workspaces', { path: p, create: true, git: true });
    if (r.error) throw new Error(r.error);
    await loadWorkspaces(); if ($('pickDlg').open) $('pickDlg').close(); await useWs(r.workspace.id);
  } catch (e) { $('pkErr').textContent = e.message; if (!$('pickDlg').open) alert(e.message); }
}
function showRoot() { $('pkRoot').textContent = S.root || ''; const where = $('pkNewWhere').value === 'here' ? pkPath : S.root; const n = $('pkNewName').value.trim(); $('pkNewAt').textContent = n ? '→ ' + String(where || '').replace(/[\\/]$/, '') + '/' + n : ''; }
async function setRoot(v) { const r = await api('POST', '/api/code/root', { root: v }); if (r.error) { $('pkErr').textContent = r.error; return; } S.root = r.root; showRoot(); }
let pkPath = '';
async function browseTo(p) {
  try {
    const r = await api('GET', '/api/code/browse?path=' + encodeURIComponent(p || ''));
    pkPath = r.path; $('pkPath').value = r.path; $('pkErr').textContent = ''; showRoot();
    $('pkList').innerHTML = `<div class="cur">${esc(r.path)}${r.isRepo ? ' · repo git' : ''}</div>${r.parent ? `<div class="it" data-d="${esc(r.parent)}">⬆︎ ..</div>` : ''}${r.dirs.map((d) => `<div class="it" data-d="${esc(r.path.replace(/[\\/]$/, '') + '/' + d)}">📁 ${esc(d)}</div>`).join('') || '<div class="it mut">Không có thư mục con</div>'}`;
    $('pkList').querySelectorAll('[data-d]').forEach((el) => { el.onclick = () => browseTo(el.dataset.d); });
  } catch (e) { $('pkErr').textContent = e.message; }
}
async function openPicker(clone) {
  $('pkErr').textContent = ''; $('pickDlg').showModal();
  await browseTo(clone === 'new' ? (S.root || '~') : ws() ? ws().path : '~');
  $('pkNewBox').open = clone === 'new'; if (clone === 'new') setTimeout(() => $('pkNewName').focus(), 0);
  const d = $('pkUrl').closest('details'); d.open = clone === true;
  if (clone === true) {
    $('pkRepos').textContent = 'Đang tải repo của bạn…';
    const r = await api('GET', '/api/repos').catch(() => ({ repos: [] }));
    $('pkRepos').innerHTML = (r.repos || []).slice(0, 30).map((x) => `<a href="#" data-u="${esc(x.url)}">${esc(x.name)}</a>`).join(' · ') || 'Chưa đọc được repo GitHub (cài token ở S GitHub), dán địa chỉ ở trên.';
    $('pkRepos').querySelectorAll('[data-u]').forEach((a) => { a.onclick = (e) => { e.preventDefault(); $('pkUrl').value = a.dataset.u; }; });
  }
}
$('pkGo').onclick = () => browseTo($('pkPath').value);
$('pkPath').onkeydown = (e) => { if (e.key === 'Enter') browseTo($('pkPath').value); };
$('pkUse').onclick = () => addWs($('pkPath').value || pkPath);
$('pkCancel').onclick = () => $('pickDlg').close();
$('pkNewName').oninput = showRoot; $('pkNewWhere').onchange = showRoot;
$('pkNewName').onkeydown = (e) => { if (e.key === 'Enter') $('pkNew').click(); };
$('pkNew').onclick = () => { const n = $('pkNewName').value.trim(); if (!n) { $('pkErr').textContent = 'Đặt tên cho dự án mới.'; return; } addWs('', { create: true, name: n, git: $('pkNewGit').checked, parent: $('pkNewWhere').value === 'here' ? pkPath : '' }); };
$('pkRootHere').onclick = (e) => { e.preventDefault(); setRoot(pkPath); };
$('pkRootReset').onclick = (e) => { e.preventDefault(); setRoot(''); };
$('pkClone').onclick = async () => {
  const u = $('pkUrl').value.trim(); if (!u) return;
  $('pkClone').textContent = 'Đang clone…'; $('pkClone').disabled = true;
  try { const r = await api('POST', '/api/code/clone', { url: u }); if (r.error) throw new Error(r.error); await loadWorkspaces(); $('pickDlg').close(); await useWs(r.workspace.id); }
  catch (e) { $('pkErr').textContent = e.message; } finally { $('pkClone').textContent = 'Clone'; $('pkClone').disabled = false; }
};

// ---------- khởi động ----------
(async () => {
  renderModelBtn();
  const [s, p] = await Promise.all([api('GET', '/api/code/sessions').catch(() => ({ sessions: [] })), api('GET', '/api/ai/projects').catch(() => ({ projects: [] })), loadWorkspaces(), loadTools()]);
  S.sessions = s.sessions || []; S.projects = p.projects || [];
  if (ws()) { S.currentId = (S.sessions.find((c) => c.workspaceId === S.wsId) || {}).id || null; }
  renderAll();
  await Promise.all([loadAccount(), refreshLlm(), loadContext(), loadChanges()]);
  renderAll();
  const h = location.hash.slice(1); if (['changes', 'plan', 'files', 'context'].includes(h)) openPanel(h);
})();
})();
