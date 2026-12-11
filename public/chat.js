// Socin Studio: màn chính của S Hub. Trò chuyện với trợ lý Socin AI, quản lý luồng hội thoại, dự án (ngữ cảnh), plugin/MCP.
// Vòng lặp chat chạy ở trình duyệt (AICore.runTurn), model và lệnh gọi qua server S Hub (/api/ai/*).
(() => {
'use strict';
const A = window.AICore;
const CC = window.ConvCore;
const PC = window.ProjCore;
const UI = window.ProjUI;
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const api = async (method, p, data) => { const r = await fetch(p, { method, headers: { 'content-type': 'application/json' }, body: data ? JSON.stringify(data) : undefined }); let j = {}; try { j = await r.json(); } catch {} if (!r.ok && !('ok' in j)) throw new Error(j.error || 'HTTP ' + r.status); return j; };
const store = { get(k, d) { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } }, set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} } };

const S = { chats: [], currentId: null, projects: [], projectId: store.get('sc.project', null), busy: false, running: null, mode: store.get('sc.mode', 'edit'), llm: null, account: { linked: false }, tools: [], apps: [], images: [], view: 'chat', engine: null, filter: '', agents: [], threads: [], threadId: null, thread: null, artTab: 'view', queue: [], queueChat: null, forceScroll: true };
const MODE_LABEL = { auto: 'Tự động', socin: 'AI Socin', local: 'Trên máy' };
const SEND_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 19V5M6 11l6-6 6 6"/></svg>';
const STOP_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="7" y="7" width="10" height="10" rx="2" fill="currentColor"/></svg>';
const FIRST_ARG = { open_app: 'id', run_tests: 'repo', vps_status: 'server', vps_logs: 'server', vps_backup: 'server', remote_connect: 'target', list_repos: 'q', files_list: 'q', creator_projects: 'q', test_reports: 'repo', ci_status: 'repo', ci_run: 'repo', seo_page_check: 'url', seo_sitemap: 'site' };
const current = () => S.chats.find((c) => c.id === S.currentId) || null;
const project = (id) => S.projects.find((p) => p.id === id) || null;

// ---------- lưu ----------
// Chỉ gửi cuộc trò chuyện vừa đổi (không gửi cả kho mỗi lần): persist(id) sửa, persist(id, true) xoá, persist() gửi hết.
let saveT = null; const dirty = new Set(); const removed = new Set(); let saveAll = false;
function persist(id, del) {
  if (!id) saveAll = true; else if (del) { removed.add(id); dirty.delete(id); } else dirty.add(id);
  clearTimeout(saveT);
  saveT = setTimeout(() => {
    const all = saveAll; const ids = [...dirty]; const rm = [...removed]; saveAll = false; dirty.clear(); removed.clear();
    const req = all ? api('POST', '/api/ai/chats', { chats: S.chats }) : api('POST', '/api/ai/chats/upsert', { chats: S.chats.filter((c) => ids.includes(c.id)), remove: rm });
    req.catch(() => { saveAll = true; });
  }, 600);
}
function putChat(c) { S.chats = [c, ...S.chats.filter((x) => x.id !== c.id)]; persist(c.id); renderList(); }
const saveProjects = () => api('POST', '/api/ai/projects', { projects: S.projects }).then((r) => { S.projects = r.projects; }).catch(() => {});
const refreshProjects = async () => { try { S.projects = (await api('GET', '/api/ai/projects')).projects || []; } catch {} return S.projects; };
const threadOf = (id) => S.threads.find((t) => t.id === id) || null;
const budget = () => (!S.account.linked || (S.llm && S.llm.config.mode === 'local') ? PC.budgetForCtx(S.llm && S.llm.machine && S.llm.machine.numCtx) : 'large');

// ---------- markdown gọn, an toàn ----------
// Nhớ kết quả: vẽ lại cuộc trò chuyện không phải dựng lại markdown của những tin cũ.
const mdCache = new Map();
function md(src) {
  const k = String(src || ''); const hit = mdCache.get(k); if (hit !== undefined) return hit;
  const v = mdRaw(k); if (mdCache.size >= 600) mdCache.delete(mdCache.keys().next().value); mdCache.set(k, v); return v;
}
function mdRaw(src) {
  const blocks = String(src || '').split(/```/);
  return blocks.map((b, i) => {
    if (i % 2) {
      const nl = b.indexOf('\n'); const lang = nl >= 0 ? b.slice(0, nl).trim() : ''; const code = nl >= 0 ? b.slice(nl + 1) : b;
      const kind = i < blocks.length - 1 && window.ArtView ? ArtView.kindOf(lang, code) : null;
      if (!kind) return `<pre><code>${esc(code)}</code></pre>`;
      return `<div class="pvcode" data-kind="${kind}"><div class="pvbar"><span>${esc(ArtView.KINDS[kind])}</span><span class="flex"></span><button class="ghost sm" data-pv="view">▶ Xem trước</button><button class="ghost sm" data-pv="save">Lưu thành artifact</button><button class="ghost sm" data-pv="copy">Sao chép</button></div><pre><code>${esc(code)}</code></pre></div>`;
    }
    const lines = b.split('\n'); let out = '', list = null;
    const inline = (t) => esc(t).replace(/`([^`]+)`/g, '<code>$1</code>').replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>').replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<i>$2</i>')
      .replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>');
    const close = () => { if (list) { out += `</${list}>`; list = null; } };
    let para = [];
    const flush = () => { if (para.length) { out += `<p>${para.map(inline).join('<br>')}</p>`; para = []; } };
    for (const l of lines) {
      let m;
      if ((m = /^\s*[-*•]\s+(.*)$/.exec(l))) { flush(); if (list !== 'ul') { close(); out += '<ul>'; list = 'ul'; } out += `<li>${inline(m[1])}</li>`; }
      else if ((m = /^\s*\d+[.)]\s+(.*)$/.exec(l))) { flush(); if (list !== 'ol') { close(); out += '<ol>'; list = 'ol'; } out += `<li>${inline(m[1])}</li>`; }
      else if ((m = /^#{1,4}\s+(.*)$/.exec(l))) { flush(); close(); out += `<h4>${inline(m[1])}</h4>`; }
      else if (!l.trim()) { flush(); close(); }
      else { close(); para.push(l); }
    }
    flush(); close(); return out;
  }).join('');
}

// ---------- tải dữ liệu ----------
async function loadTools() { try { const r = await api('GET', '/api/ai/tools'); S.tools = r.tools || []; S.policies = r.policies || {}; } catch { S.tools = []; } await loadAgents(); }
/** Đặt chế độ duyệt cho một lệnh (ask · always · deny), lưu ở máy. */
async function setPolicy(name, policy) {
  try { const r = await api('POST', '/api/ai/policy', { name, policy }); S.policies = r.policies || {}; return true; } catch (e) { S.policyErr = e.message; return false; }
}
async function loadAgents() { try { S.agents = (await api('GET', '/api/flow/agents')).agents || []; } catch { S.agents = S.agents || []; } try { S.groups = (await api('GET', '/api/flow/groups')).groups || []; } catch { S.groups = S.groups || []; } return S.agents; }
async function loadApps() { try { S.apps = (await api('GET', '/api/apps')).apps || []; } catch { S.apps = []; } }
async function loadAccount() { try { S.account = await api('GET', '/api/ai/account'); } catch { S.account = { linked: false }; } renderAcct(); renderEngine(); }
async function refreshLlm() { try { S.llm = await api('GET', '/api/ai/llm'); } catch { S.llm = null; } renderModelBtn(); return S.llm; }

// ---------- rail ----------
function renderThreads() {
  const pid = S.projectId;
  const list = S.threads.filter((t) => (t.status === 'working' || t.status === 'waiting' || Date.now() - t.updatedAt < 36 * 3600e3) && (!pid || !t.projectId || t.projectId === pid)).slice(0, 8);
  const pp = paneProject(); if (paneOn() && S.view === 'chat' && (pp || S.threads.length)) { for (let i = list.length - 1; i >= 0; i--) if (!pp || list[i].projectId === pp.id) list.splice(i, 1); }
  $('thrTitle').hidden = $('thrList').hidden = !list.length;
  const busy = S.threads.filter((t) => t.status === 'working').length, wait = S.threads.filter((t) => t.status === 'waiting').length;
  $('thrTitle').textContent = `Luồng${busy ? ' · ' + busy + ' đang làm' : ''}${wait ? ' · ' + wait + ' chờ bạn' : ''}`;
  renderPane();
  $('thrList').innerHTML = list.map((t) => `<li data-t="${esc(t.id)}" class="${t.id === S.threadId && S.view === 'chat' ? 'on' : ''}"><span class="ci" title="${esc(t.title)} · ${esc(PC.THREAD_STATUS[t.status])}"><span class="st st-${t.status}">${UI.ST_ICON[t.status]}</span>${t.via === 'định kỳ' ? '⏰ ' : ''}${esc(t.title)}</span></li>`).join('');
}
// ---------- cột dự án bên phải (như Claude): luồng, trò chuyện, kiến thức của dự án đang mở ----------
const paneOn = () => store.get('sc.pjpane', true);
function paneProject() { if (S.view !== 'chat') return null; const t = S.threadId ? (S.thread || threadOf(S.threadId)) : null; const c = current(); return project(t ? t.projectId : c ? c.projectId : S.projectId); }
const ST_LABEL = { working: 'Đang chạy', waiting: 'Đang chờ bạn', done: 'Xong', failed: 'Lỗi', stopped: 'Đã dừng', idle: 'Chưa chạy' };
function paneThreads(p) { return S.threads.filter((t) => !p || t.projectId === p.id).sort((a, b) => (b.status === 'waiting') - (a.status === 'waiting') || (b.status === 'working') - (a.status === 'working') || b.updatedAt - a.updatedAt).slice(0, 40); }
function renderPane() {
  const p = paneProject(); const pane = $('pjpane');
  const show = S.view === 'chat' && (p || S.threads.length);
  $('ppBtn').hidden = !show; $('ppBtn').textContent = p ? 'Dự án' : 'Luồng'; $('ppBtn').classList.toggle('on', !!show && paneOn());
  pane.hidden = !show || !paneOn(); if (pane.hidden) return;
  // luồng đang mở to ở khung chính thì không mở thêm ở cột phải
  if (S.dock && S.dock === S.threadId) S.dock = null;
  $('ppName').textContent = p ? `${p.icon} ${p.name}` : 'Luồng';
  const ths = paneThreads(p);
  const n = (st) => S.threads.filter((t) => (!p || t.projectId === p.id) && t.status === st).length;
  const strip = `<div class="ppstrip">${[['working', n('working')], ['waiting', n('waiting')], ['done', n('done')], ['failed', n('failed')]].filter((x) => x[1]).map(([st, k]) => `<span class="stc st-${st}"><i></i>${k} ${ST_LABEL[st].toLowerCase()}</span>`).join('') }</div>`;
  pane.classList.toggle('docked', !!S.dock);
  if (S.dock) return renderDock(p, '');
  const chs = p ? S.chats.filter((c) => c.projectId === p.id).slice(0, 30) : [];
  const curC = S.threadId ? null : S.currentId;
  $('ppBody').innerHTML = `<div class="ppact"><button class="ghost sm${S.draftThread ? ' on' : ''}" id="ppThread" title="Mở một cuộc trò chuyện riêng chạy song song">＋ Luồng mới</button>${p ? '<button class="ghost sm" id="ppChat">＋ Trò chuyện</button>' : ''}</div>${strip}
    <div class="pptitle">Luồng <span class="mut">· bấm để chat song song bên này</span></div>
    <ul class="pplist">${ths.map((t) => `<li data-t="${esc(t.id)}" class="row-${t.status}${t.id === S.threadId ? ' on' : ''}"><span class="sd sd-${t.status}" title="${esc(ST_LABEL[t.status])}"></span><span class="pt"><b>${t.via === 'định kỳ' ? '⏰ ' : ''}${esc(t.title)}</b><small><em class="stt st-${t.status}">${esc(ST_LABEL[t.status])}</em>${t.queued ? ' · xếp hàng' : ''} · ${UI.ago(t.updatedAt)}</small></span></li>`).join('') || '<li class="empty">Chưa có luồng. Bấm “Luồng mới” hoặc nhờ trợ lý mở luồng cho việc lớn.</li>'}</ul>
    ${p ? `<div class="pptitle">Trò chuyện</div>
    <ul class="pplist">${chs.map((c) => `<li data-c="${esc(c.id)}" class="${c.id === curC ? 'on' : ''}"><span class="sd sd-chat"></span><span class="pt"><b>${esc(c.title)}</b><small>${UI.ago(c.updatedAt || Date.now())}</small></span></li>`).join('') || '<li class="empty">Chưa có.</li>'}</ul>
    <div class="pptitle">Kiến thức dự án</div>
    <ul class="ppkn" id="ppKn"><li>Hướng dẫn<span>${p.instructions ? p.instructions.length + ' ký tự' : 'chưa có'}</span></li><li>Trí nhớ<span>${p.memory.length}</span></li><li>Tệp<span>${p.files.length}</span></li><li>Artifacts<span>${p.artifacts.length}</span></li></ul>` : ''}`;
  const q = (sel) => $('ppBody').querySelectorAll(sel);
  q('[data-t]').forEach((li) => { li.onclick = () => (li.dataset.t === S.threadId ? null : dockThread(li.dataset.t)); });
  q('[data-c]').forEach((li) => { li.onclick = () => { if (!S.busy || li.dataset.c === S.currentId) openChat(li.dataset.c); }; });
  if ($('ppKn')) $('ppKn').onclick = () => go('projects', p.id);
  if ($('ppChat')) $('ppChat').onclick = () => newChat(p.id);
  $('ppThread').onclick = () => newThread(p ? p.id : S.projectId);
}
// ---------- chat luồng song song ở cột phải: khung chính vẫn trò chuyện bình thường ----------
function closeDock() { S.dock = null; S.dockThread = null; renderPane(); }
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && S.dock && document.activeElement && document.activeElement.id === 'ppInput') closeDock(); });
let dockSig = '';
async function dockThread(id) { S.dock = id; S.dockThread = null; dockSig = ''; renderPane(); await loadDock(); }
async function loadDock() {
  if (!S.dock) return;
  try { S.dockThread = (await api('GET', '/api/threads/get?id=' + encodeURIComponent(S.dock))).thread; } catch { S.dock = null; S.dockThread = null; }
  renderPane();
}
function renderDock(p, strip) {
  const brief = threadOf(S.dock); const th = S.dockThread;
  const sig = brief ? brief.status + brief.updatedAt : '';
  if (th && sig && sig !== dockSig && sig !== th.status + th.updatedAt) { dockSig = sig; loadDock(); }
  const t = th || brief; if (!t) { S.dock = null; return renderPane(); }
  const scroller = $('ppMsgs'); const atEnd = !scroller || scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 40;
  const draft = $('ppInput') ? $('ppInput').value : ''; const hadFocus = document.activeElement && document.activeElement.id === 'ppInput';
  let msgs = '';
  if (th) {
    const results = new Map();
    for (const m of th.messages) if (m.role === 'user') for (const b of m.content) if (b.type === 'tool_result') results.set(b.tool_use_id, b);
    th.messages.forEach((m, i) => {
      if (m.role === 'user') { const txt = m.content.filter((b) => b.type === 'text').map((b) => b.text).join('\n'); if (txt) msgs += i === 0 ? `<div class="thrtask"><b>Việc của luồng</b>${md(txt)}</div>` : `<div class="msg-user">${esc(txt)}</div>`; return; }
      msgs += '<div class="msg-ai">' + m.content.map((b) => (b.type === 'text' ? `<div class="md">${md(b.text)}</div>` : b.type === 'tool_use' ? toolHtml(b, results.get(b.id)) : '')).join('') + '</div>';
    });
    if (t.status === 'working') msgs += `<div class="thinking">${t.queued ? 'Đang xếp hàng…' : 'Luồng đang làm…'}</div>`;
    if (t.status === 'failed' && t.error) msgs += `<div class="md err">Lỗi: ${esc(t.error)}</div>`;
  } else msgs = '<div class="thinking">Đang mở luồng…</div>';
  const pend = th && th.status === 'waiting' && th.pending;
  $('ppBody').innerHTML = `${strip}<div class="dockhd row-${t.status}"><button class="ibtn" id="dkBack" title="Đóng, về danh sách luồng (Esc)">✕</button><span class="pt"><b title="${esc(t.title)}">${esc(t.title)}</b><small><em class="stt st-${t.status}">${esc(ST_LABEL[t.status])}</em> · ${UI.ago(t.updatedAt)}</small></span><button class="ibtn" id="dkBig" title="Mở to ở khung chính">↗</button>${t.status === 'working' || t.status === 'waiting' ? '<button class="ibtn" id="dkStop" title="Dừng luồng">■</button>' : ''}</div>
    <div class="dockmsgs" id="ppMsgs">${msgs}</div>
    ${pend ? `<div class="askcard dockask"><b>${esc(th.pending.title)}${th.pending.paid ? ' (tốn phí)' : ''}</b><code>${esc(th.pending.name)} ${esc(JSON.stringify(th.pending.input || {}))}</code><div class="row"><button class="cta sm" data-d="ok">Cho phép</button><button class="ghost sm" data-d="no">Từ chối</button></div></div>` : ''}
    <div class="dockin"><textarea id="ppInput" rows="2" placeholder="Nhắn vào luồng này… (Enter gửi)"></textarea><button id="ppSend" title="Gửi vào luồng" aria-label="Gửi vào luồng">${SEND_ICON}</button></div>`;
  const box = $('ppMsgs'); if (atEnd) box.scrollTop = box.scrollHeight;
  const inp = $('ppInput'); inp.value = draft; if (hadFocus) { inp.focus(); inp.setSelectionRange(draft.length, draft.length); }
  $('dkBack').onclick = closeDock;
  $('dkBig').onclick = () => { const id = S.dock; S.dock = null; openThread(id); };
  if ($('dkStop')) $('dkStop').onclick = async () => { await api('POST', '/api/threads/stop', { id: S.dock }).catch(() => {}); await pollNow(); loadDock(); };
  $('ppBody').querySelectorAll('.dockask button').forEach((b) => { b.onclick = async () => { await api('POST', '/api/threads/decide', { id: th.id, decision: b.dataset.d }).catch((e) => alert(e.message)); await pollNow(); loadDock(); }; });
  box.querySelectorAll('[data-art]').forEach((el) => { el.onclick = () => { const o = JSON.parse(el.dataset.art); UI.openArtifact(o.projectId, o.id); }; });
  const sendDock = async () => {
    const q = inp.value.trim(); if (!q) return;
    if (t.status === 'working' || t.status === 'waiting') { alert('Luồng đang chạy, chờ xong hoặc bấm Dừng.'); return; }
    inp.value = '';
    try { await api('POST', '/api/threads/message', { id: t.id, text: q, mode: S.mode }); } catch (e) { inp.value = q; alert(e.message); return; }
    await pollNow(); loadDock();
  };
  $('ppSend').onclick = sendDock;
  inp.onkeydown = (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); sendDock(); } };
  inp.oninput = () => { inp.style.height = 'auto'; inp.style.height = Math.min(140, inp.scrollHeight) + 'px'; };
}
$('ppName').onclick = () => { const p = paneProject(); if (p) go('projects', p.id); else { S.dock = null; renderPane(); } };
$('ppClose').onclick = () => { store.set('sc.pjpane', false); renderPane(); };
$('ppBtn').onclick = () => { store.set('sc.pjpane', !paneOn()); renderPane(); };
$('thrList').onclick = (e) => { const li = e.target.closest('li[data-t]'); if (li) openThread(li.dataset.t); };
function renderList() {
  renderThreads();
  const q = A.norm(S.filter);
  const list = S.chats.filter((c) => (!q || A.norm(c.title).includes(q)) && (!S.projectId || S.view !== 'chat' || true));
  $('listTitle').textContent = q ? `Kết quả (${list.length})` : 'Gần đây';
  $('chatList').innerHTML = list.slice(0, 120).map((c) => `<li data-id="${esc(c.id)}" class="${c.id === S.currentId && S.view === 'chat' ? 'on' : ''}"><span class="ci" title="${esc(c.title)}">${c.pinned ? '★ ' : ''}${esc(c.title)}${c.projectId && project(c.projectId) ? `<small>${esc(project(c.projectId).icon)}</small>` : ''}</span><span class="ca"><button data-a="pin" title="Ghim">☆</button><button data-a="ren" title="Đổi tên">✎</button><button data-a="del" title="Xoá">✕</button></span></li>`).join('') || '<li class="empty">Chưa có cuộc trò chuyện nào</li>';
}
$('chatList').onclick = (e) => {
  const li = e.target.closest('li[data-id]'); if (!li) return;
  const id = li.dataset.id; const a = e.target.closest('button')?.dataset.a; const c = S.chats.find((x) => x.id === id);
  if (a === 'del') { if (S.busy && id === S.currentId) return; if (!confirm(`Xoá "${c.title}"?`)) return; S.chats = S.chats.filter((x) => x.id !== id); if (S.currentId === id) S.currentId = null; persist(id, true); renderAll(); return; }
  if (a === 'pin') { c.pinned = !c.pinned; persist(c.id); S.chats = A.cleanChats(S.chats); renderList(); return; }
  if (a === 'ren') {
    const inp = document.createElement('input'); inp.value = c.title; li.replaceChildren(inp); inp.focus(); inp.select();
    const done = () => { if (inp.value.trim()) { c.title = inp.value.trim().slice(0, 120); persist(c.id); } renderList(); if (id === S.currentId) renderHead(); };
    inp.onkeydown = (ev) => { if (ev.key === 'Enter') done(); if (ev.key === 'Escape') renderList(); }; inp.onblur = done; return;
  }
  if (S.busy && id !== S.currentId) return;
  openChat(id);
};
function openChat(id) { S.forceScroll = true; S.draftThread = false; S.threadId = null; S.thread = null; S.currentId = id; const ch = current(); if (ch && ch.projectId !== undefined) S.projectId = ch.projectId || null; go('chat'); }
$('chatSearch').oninput = (e) => { S.filter = e.target.value; renderList(); };
$('newChat').onclick = () => newChat(S.projectId);
$('newThr').onclick = () => newThread(S.projectId);
/** Luồng mới như Claude: mở một khung trò chuyện trống riêng; tin nhắn đầu tiên tạo luồng chạy song song, nhắn tiếp ngay trong luồng. */
function newThread(projectId) { S.threadId = null; S.thread = null; S.currentId = null; S.projectId = projectId || null; S.draftThread = true; go('chat'); $('input').focus(); }
async function startDraftThread(q) {
  if (!q) return;
  $('input').value = ''; autosize(); closeSlash();
  try { const r = await api('POST', '/api/threads/start', { title: '', task: q, projectId: S.projectId || '', mode: S.mode }); S.draftThread = false; await pollNow(); openThread(r.thread.id); }
  catch (e) { $('input').value = q; alert(e.message); }
}
function newChat(projectId) { if (S.busy) return; S.forceScroll = true; S.draftThread = false; S.threadId = null; S.thread = null; S.currentId = null; S.projectId = projectId || null; store.set('sc.project', S.projectId); go('chat'); $('input').focus(); }
document.querySelectorAll('.railnav a[data-view]').forEach((a) => { a.onclick = () => go(a.dataset.view); });

function renderAcct() {
  const a = S.account;
  if (!a.linked) { $('acct').innerHTML = `<div class="who"><span class="av">⌁</span><span><b>Đang dùng offline</b><small>Model trên máy, lệnh S Hub</small></span></div><button id="loginBtn">Đăng nhập tài khoản Socin</button>`; }
  else {
    const name = (a.me && (a.me.name || '')) || 'Tài khoản Socin';
    $('acct').innerHTML = `<div class="who"><span class="av">${esc(name.slice(0, 1).toUpperCase())}</span><span><b>${esc(name)}</b><small><span class="dot ${a.online && !a.error ? 'on' : 'off'}"></span>${esc(a.me && a.me.tenant ? a.me.tenant : a.baseUrl.replace(/^https?:\/\//, ''))}${a.error ? ' · ' + esc(a.error) : ''}</small></span></div><button id="loginBtn">Đổi tài khoản</button>`;
  }
  $('loginBtn').onclick = openLogin;
}

// ---------- đăng nhập Socin ----------
const fixUrl = (u) => { u = String(u || '').trim().replace(/\/+$/, ''); if (u && !/^[a-z]+:\/\//i.test(u)) u = 'https://' + u; return /^https?:\/\/([\w-]+\.)*(sprimet?\.net|socin\.org)(:\d+)?(\/|$)/i.test(u) && !/^https?:\/\/app\.socin\.org/i.test(u) ? 'https://app.socin.org' : u; }; // tên miền cũ/gõ nhầm
const lgMsg = (t, ok) => { const el = $('lgErr'); el.textContent = t; el.style.color = ok ? 'var(--ok)' : ''; };
function openLogin() { lgMsg(''); $('lgUrl').value = fixUrl(S.account.baseUrl) || 'https://app.socin.org'; $('lgKey').value = ''; $('lgPw').value = ''; $('login').showModal(); }
$('lgOff').onclick = () => $('login').close();
$('lgSave').onclick = async (e) => {
  e.preventDefault();
  const url = fixUrl($('lgUrl').value); $('lgUrl').value = url; const key = $('lgKey').value.trim();
  if (!/^https:\/\//.test(url) && !/^http:\/\/(127\.0\.0\.1|localhost)/.test(url)) { lgMsg('Địa chỉ phải bắt đầu bằng https://'); return; }
  const user = $('lgUser').value.trim(), pw = $('lgPw').value;
  if (!key && !(user && pw)) { lgMsg('Nhập tên đăng nhập và mật khẩu Socin (hoặc khoá S Creator)'); return; }
  $('lgSave').disabled = true; $('lgSave').textContent = 'Đang đăng nhập…'; lgMsg('Đang kết nối ' + url.replace(/^https?:\/\//, '') + '…', true);
  try {
    if (!key && user && pw) { const r = await api('POST', '/api/ai/login', { baseUrl: url, username: user, password: pw }); if (r.error) throw new Error(r.error); }
    else { const r = await api('POST', '/api/cr/settings/save', { socinBaseUrl: url, ...(key ? { socinToken: key } : {}) }); if (r.error) throw new Error(r.error); }
  } catch (err) { lgMsg('Đăng nhập không được: ' + (err.message || 'lỗi không rõ')); $('lgSave').disabled = false; $('lgSave').textContent = 'Đăng nhập'; return; }
  $('lgPw').value = ''; await loadAccount(); $('lgSave').disabled = false; $('lgSave').textContent = 'Đăng nhập';
  if (S.account.error && !S.account.outdated) { lgMsg('Đã lưu khoá nhưng chưa kết nối được: ' + S.account.error); return; }
  lgMsg('Đăng nhập thành công' + (S.account.me && S.account.me.name ? ': ' + S.account.me.name : '') + (S.account.outdated ? '. ' + S.account.error : ''), true);
  await loadTools(); renderAll(); setTimeout(() => $('login').close(), S.account.outdated ? 4000 : 1200);
};

// ---------- điều hướng ----------
function go(view, openId) {
  if (S.view === 'flows' && view !== 'flows' && window.FlowUI && !window.FlowUI.leave()) return;
  S.view = view;
  for (const v of ['chat', 'projects', 'plugins', 'flows', 'agents', 'schedules']) $('v-' + v).hidden = v !== view;
  document.querySelectorAll('.railnav a[data-view]').forEach((a) => a.classList.toggle('on', a.dataset.view === view));
  $('ctxBtn').hidden = view !== 'chat'; $('artBtn').hidden = view !== 'chat'; $('engine').hidden = view !== 'chat' || !S.engine;
  if (view !== 'chat') { hideRouteHint(); if (!$('side').hidden && $('sideFrame').hidden && /^(Ngữ cảnh|Artifacts)/.test($('sideTitle').textContent)) closeSide(); }
  if (view === 'projects') { if (openId) UI.openProject($('v-projects'), openId); else UI.renderList($('v-projects')); }
  if (view === 'schedules') UI.renderSchedules($('v-schedules'));
  if (view === 'plugins') renderPlugins();
  renderAll();
  if ((view === 'flows' || view === 'agents') && window.FlowUI) {
    loadTools().then(() => window.FlowUI.render(view, $('v-' + view), { api, esc, openId, tools: () => S.tools, loadTools, projects: () => S.projects, go, head: setHead }));
  }
}
/** Tiêu đề trang: chỉ giữ đường dẫn có liên kết (Dự án / Tên); lời mô tả chuyển thành chú thích khi rê chuột. */
function setHead(t, crumb) { const c = String(crumb || ''); const link = /<a[\s>]/.test(c); $('title').textContent = t; $('title').title = link ? '' : c.replace(/<[^>]+>/g, ''); $('crumb').innerHTML = link ? c : ''; }
function renderHead() {
  ['thrState', 'thrStop', 'thrBack'].forEach((k) => { $(k).hidden = true; });
  $('input').placeholder = S.threadId && S.view === 'chat' ? 'Nhắn thêm vào luồng này (yêu cầu tiếp, sửa, bổ sung…)' : S.draftThread ? 'Giao việc cho luồng mới… (chạy song song, xong sẽ báo)' : 'Nhắn cho Socin AI, hoặc gõ / để chọn lệnh';
  if (S.draftThread && S.view === 'chat') { const dp = project(S.projectId); setHead('Luồng mới', dp ? `<a data-p="${esc(dp.id)}">${esc(dp.icon)} ${esc(dp.name)}</a>` : ''); const a1 = $('crumb').querySelector('a'); if (a1) a1.onclick = () => go('projects', a1.dataset.p); return; }
  const c = current(); const p = project(c ? c.projectId : S.projectId);
  if (S.view === 'projects') { setHead('Dự án', ''); return; }
  if (S.view === 'flows' || S.view === 'agents') return; // FlowUI tự đặt tiêu đề
  if (S.view === 'schedules') { setHead('Định kỳ', 'Việc lặp lại cho AI Socin, mỗi lần chạy là một luồng'); return; }
  const t = S.threadId && S.view === 'chat' ? (S.thread || threadOf(S.threadId)) : null;
  if (t) {
    const tp = project(t.projectId);
    $('title').textContent = t.title;
    $('crumb').innerHTML = `${tp ? `<a data-p="${esc(tp.id)}">${esc(tp.icon)} ${esc(tp.name)}</a> · ` : ''}Luồng${t.via === 'định kỳ' ? ' định kỳ' : t.via === 'chạy thử' ? ' (chạy thử định kỳ)' : ''}`;
    const st = $('thrState'); st.hidden = false; st.className = 'pill st-' + t.status; st.textContent = `${PC.THREAD_STATUS[t.status]}${t.queued ? ' · xếp hàng' : ''}`;
    $('thrStop').hidden = !(t.status === 'working' || t.status === 'waiting');
    $('thrBack').hidden = false;
    const a0 = $('crumb').querySelector('a'); if (a0) a0.onclick = () => go('projects', a0.dataset.p);
    return;
  }
  if (S.view === 'plugins') { setHead('Thư viện', 'Plugin trên máy, kho plugin Socin, máy chủ MCP, cổng MCP cho AI khác'); return; }
  $('title').textContent = c ? c.title : 'Cuộc trò chuyện mới';
  $('crumb').innerHTML = p ? `<a data-p="${esc(p.id)}">${esc(p.icon)} ${esc(p.name)}</a>` : '';
  const a = $('crumb').querySelector('a'); if (a) a.onclick = () => go('projects', a.dataset.p);
}
function renderEngine() {
  const e = S.engine; const el = $('engine');
  const ai = S.account.ai;
  el.textContent = e === 'socin' ? `AI Socin${S.engineModel ? ' · ' + S.engineModel : ai ? ' · ' + (ai.provider_label || ai.provider) : ''}` : e === 'device' ? `Trên máy · ${S.llm ? S.llm.config.model : ''}` : e === 'rules' ? 'Bộ hiểu lệnh' : '';
  el.title = e === 'socin' && S.engineNote ? S.engineNote : '';
  el.hidden = !e || S.view !== 'chat';
}
function renderAll() { renderHead(); renderList(); if (S.view === 'chat') renderMsgs(); renderEngine(); }

// ---------- tin nhắn ----------
const toolDef = (n) => S.tools.find((t) => t.name === n);
const toolTitle = (n) => (toolDef(n) || {}).title || n;
function renderMsgs() {
  const th = S.threadId ? S.thread : null;
  const c = th ? { messages: th.messages || [] } : current(); const box = $('msgs');
  const busy = th ? th.status === 'working' : S.busy;
  renderThreadAsk();
  if (S.threadId && !th) { box._html = ''; box.innerHTML = '<div class="thinking">Đang mở luồng…</div>'; return; }
  if (!c || !c.messages.length) { box._html = ''; box.innerHTML = th ? `<div class="thinking">${th.queued ? 'Luồng đang xếp hàng (đã đủ số luồng chạy cùng lúc)…' : 'Luồng đang bắt đầu…'}</div>` : helloHtml(); if (!th) bindHello(); return; }
  const results = new Map();
  for (const m of c.messages) if (m.role === 'user') for (const b of m.content) if (b.type === 'tool_result') results.set(b.tool_use_id, b);
  let html = ''; let pend = []; let anySrc = false;
  const lastAi = [...c.messages.keys()].reverse().find((i) => c.messages[i].role === 'assistant');
  c.messages.forEach((m, idx) => {
    if (m.role === 'user') {
      const parts = m.content.filter((b) => b.type !== 'tool_result');
      if (!parts.length) return;
      pend = [];
      if (th && idx === 0) { html += `<div class="thrtask"><b>Việc của luồng</b>${md(A.textOf(m))}</div>`; return; }
      if (!th && c.compact && idx === c.compact.cut) html += compactHtml(c.compact);
      const bubble = `<div class="msg-user">${parts.map((b) => b.type === 'image' ? `<img src="data:${esc(b.source.media_type)};base64,${b.source.data}" alt="">` : esc(b.text)).join('')}</div>`;
      if (th) { html += bubble; return; }
      if (S.editIdx === idx && !busy) { html += `<div class="urow editing"><div class="uedit"><textarea id="ueText" rows="3" aria-label="Sửa câu hỏi">${esc(A.textOf(m))}</textarea><div class="ueb"><span class="mut">Câu trả lời cũ được giữ thành phiên bản trước.</span><button class="ghost sm" data-uecancel>Huỷ</button><button class="sm" data-uesend="${idx}">Gửi</button></div></div></div>`; return; }
      const vi = CC.versionInfo(c, idx);
      const itk = S.intake && S.intake.chatId === c.id && S.intake.idx === idx ? S.intake : null;
      const itHtml = itk ? `<div class="mut sm intake" title="${esc(itk.reason)}${itk.by === 'model' ? ' · ' + esc(itk.model) + ' · ' + itk.ms + ' ms' : ' · phân loại bằng luật'}">🛎 ${esc(itk.badge)}${itk.suggest === 'code' ? ' · <a href="/code.html">Mở Socin Code</a>' : ''}</div>` : '';
      html += `<div class="urow">${bubble}${itHtml}<div class="uacts">${vi ? `<span class="vnav"><button class="ghost xs" data-ver="${idx}:${vi.cur - 1}" ${vi.cur === 0 || busy ? 'disabled' : ''} aria-label="Phiên bản trước">‹</button>${vi.cur + 1}/${vi.total}<button class="ghost xs" data-ver="${idx}:${vi.cur + 1}" ${vi.cur === vi.total - 1 || busy ? 'disabled' : ''} aria-label="Phiên bản sau">›</button></span>` : ''}${busy ? '' : `<a data-ucopy="${idx}">Sao chép</a><a data-uedit="${idx}" title="Sửa câu này rồi gửi lại; câu trả lời cũ giữ thành phiên bản trước">Sửa</a>`}</div></div>`;
      return;
    }
    html += '<div class="msg-ai">';
    for (const b of m.content) {
      if (b.type === 'text' && b.stay) html += `<div class="act"><button class="ghost sm" data-reroute="${esc(b.stay)}">Không đúng luồng? Gửi ở khung chính</button></div>`;
      else if (b.type === 'text' && b.report && b.report.routed) html += `<div class="md routed">${md(b.text)} <a data-thr="${esc(b.report.threadId)}">Mở luồng ↗</a></div>`;
      else if (b.type === 'text' && b.report) html += reportHtml(b);
      else if (b.type === 'text') html += `<div class="md">${md(b.text)}</div>`;
      else if (b.type === 'tool_use') { html += toolHtml(b, results.get(b.id)); pend.push(...sourcesOf(b, results.get(b.id))); }
    }
    if (m.content.some((b) => b.type === 'text') && !m.content.some((b) => b.type === 'tool_use') && pend.length) { html += sourcesHtml(pend); pend = []; anySrc = true; }
    if (idx === lastAi && !busy && !th) html += `<div class="actions"><a data-act="copy">Sao chép</a><a data-act="retry" title="Hỏi lại câu vừa rồi; câu trả lời này giữ thành phiên bản trước">Hỏi lại</a><a data-branch="${idx}" title="Mở cuộc trò chuyện mới chứa phần hội thoại tới đây">Rẽ nhánh</a>${S.account.linked ? `<a data-act="learn" title="Nhờ Socin AI soạn đề xuất lưu điều dùng lại được vào kho tri thức (admin duyệt trước)">📚 Đề xuất lưu</a>` : ''}</div>`;
    else if (!th && !busy && m.content.some((b) => b.type === 'text') && CC.isAsk(c.messages[idx + 1])) html += `<div class="actions hov"><a data-acopy="${idx}">Sao chép</a><a data-branch="${idx}" title="Mở cuộc trò chuyện mới chứa phần hội thoại tới đây">Rẽ nhánh</a></div>`;
    html += '</div>';
  });
  const live = !th && busy && !S.running ? A.liveVisible(S.live) : '';
  if (live) html += `<div class="msg-ai live"><div class="md">${md(live)}</div></div>`;
  if (!live && !th) html += memNoteHtml(c);
  else if (busy) html += `<div class="thinking">${th ? (th.queued ? 'Luồng đang xếp hàng…' : 'Luồng đang làm…') : S.running ? 'Đang chạy: ' + esc(S.running) : 'Socin AI đang nghĩ…'}</div>`;
  if (th && th.status === 'failed' && th.error) html += `<div class="msg-ai"><div class="md err">Lỗi: ${esc(th.error)}</div></div>`;
  if (th && th.status === 'stopped' && th.error) html += `<div class="msg-ai"><div class="md mut">${esc(th.error)}</div></div>`;
  if (th && th.inbox) html += `<div class="mut sm inboxnote">✉ ${th.inbox} tin nhắn thêm đang chờ, AI sẽ đọc ở bước kế tiếp.</div>`;
  if (!th && S.queue.length && S.queueChat === (c && c.id)) html += `<div class="mut sm inboxnote">✉ Đã xếp hàng ${S.queue.length} tin, gửi tiếp khi Socin AI trả lời xong. <a data-unqueue="1">Bỏ hàng chờ</a></div>`;
  const sc = $('scroll'); const stick = S.forceScroll || sc.scrollHeight - sc.scrollTop - sc.clientHeight < 80; S.forceScroll = false;
  if (html === box._html) { if (stick) sc.scrollTop = sc.scrollHeight; return; } // không đổi gì: không dựng lại DOM (giữ khung lệnh đang mở, chữ đang chọn)
  box._html = html;
  box.innerHTML = html;
  box.querySelectorAll('[data-unqueue]').forEach((el) => { el.onclick = () => { S.queue = []; renderMsgs(); }; });
  box.querySelectorAll('[data-art]').forEach((el) => { el.onclick = () => { const o = JSON.parse(el.dataset.art); UI.openArtifact(o.projectId, o.id); }; });
  box.querySelectorAll('[data-thr]').forEach((el) => { el.onclick = () => openThread(el.dataset.thr); });
  box.querySelectorAll('[data-memp]').forEach((el) => { el.onclick = () => { const ch = current(); const pid = th ? th.projectId : ch && ch.projectId; if (pid) go('projects', pid); }; });
  box.querySelectorAll('[data-reroute]').forEach((el) => { el.onclick = () => send(el.dataset.reroute, { stay: true }); });
  box.querySelectorAll('[data-open]').forEach((el) => { el.onclick = () => openApp(JSON.parse(el.dataset.open)); });
  if (th) { if (stick) sc.scrollTop = sc.scrollHeight; return; }
  box.querySelectorAll('[data-act=copy]').forEach((el) => { el.onclick = () => { const m = c.messages[lastAi]; navigator.clipboard?.writeText(A.textOf(m)); el.textContent = 'Đã chép'; }; });
  box.querySelectorAll('[data-act=retry]').forEach((el) => { el.onclick = retry; });
  box.querySelectorAll('[data-act=learn]').forEach((el) => { el.onclick = () => send('Từ câu trả lời trên, hãy chọn điều dùng lại được lâu dài (cách làm, luật, thông số) và soạn thành một đề xuất tri thức ngắn, viết lại bằng lời của bạn, kèm sources là các trang đã đọc. Gửi bằng knowledge_propose (mình sẽ bấm Cho phép). Nếu không có gì đáng lưu thì nói vậy.'); });
  bindMsgActions(box, c);
  void anySrc;
  if (stick) sc.scrollTop = sc.scrollHeight;
}
/** Vạch "đã nén": phần phía trên model chỉ đọc bản tóm tắt; bấm để xem tóm tắt. */
function compactHtml(k) {
  return `<div class="compacted"><details><summary>Đã nén ${k.cut} tin nhắn phía trên thành bản tóm tắt${k.by === 'rough' ? ' (tóm tắt thô, chưa có model trên máy)' : ''}. Model chỉ đọc tóm tắt, màn hình vẫn giữ nguyên.</summary><div class="md">${md(k.summary)}</div></details></div>`;
}
/** Sửa câu đã gửi, chuyển phiên bản, sao chép, rẽ nhánh. */
function bindMsgActions(box, c) {
  const on = (sel, fn) => box.querySelectorAll(sel).forEach((el) => { el.onclick = () => fn(el); });
  on('[data-uedit]', (el) => { S.editIdx = +el.dataset.uedit; renderMsgs(); const t = $('ueText'); if (t) { t.focus(); t.setSelectionRange(t.value.length, t.value.length); } });
  on('[data-uecancel]', () => { S.editIdx = null; renderMsgs(); });
  on('[data-uesend]', () => editSend(+box.querySelector('[data-uesend]').dataset.uesend));
  const ta = $('ueText'); if (ta) ta.onkeydown = (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); editSend(S.editIdx); } if (e.key === 'Escape') { S.editIdx = null; renderMsgs(); } };
  on('[data-ucopy]', (el) => { navigator.clipboard?.writeText(A.textOf(c.messages[+el.dataset.ucopy])); el.textContent = 'Đã chép'; });
  on('[data-acopy]', (el) => { navigator.clipboard?.writeText(A.textOf(c.messages[+el.dataset.acopy])); el.textContent = 'Đã chép'; });
  on('[data-ver]', (el) => { if (S.busy) return; const [at, k] = el.dataset.ver.split(':').map(Number); const ch = current(); if (ch) { putChat({ ...CC.switchVersion(ch, at, k) }); renderMsgs(); } });
  on('[data-branch]', (el) => { const ch = current(); if (!ch || S.busy) return; const nc = CC.branchOut(ch, +el.dataset.branch, 'c' + Date.now().toString(36)); putChat(nc); openChat(nc.id); });
}
/** Ảnh trong một tin → data URL để gửi lại khi sửa / hỏi lại. */
const imagesOf = (m) => (m.content || []).filter((b) => b.type === 'image').map((b) => `data:${b.source.media_type};base64,${b.source.data}`);
/** Gửi câu đã sửa: phần từ câu đó trở đi giữ thành phiên bản cũ, câu mới gửi như bình thường. */
async function editSend(idx) {
  const c = current(); const t = $('ueText'); if (!c || S.busy || !t) return;
  const q = t.value.trim(); const imgs = imagesOf(c.messages[idx] || {});
  if (!q && !imgs.length) return;
  S.editIdx = null; putChat({ ...CC.fork(c, idx, []), updatedAt: Date.now() });
  await send(q, { stay: true, images: imgs, keepInput: true });
}
/** Nén hội thoại: nhờ thư ký (model trên máy, không có thì tóm tắt thô) tóm tắt phần cũ. force: người dùng bấm "Nén ngay". */
async function compactChat(chatId, force) {
  const c = S.chats.find((x) => x.id === chatId); if (!c) return null;
  const base = CC.forModel(c.messages, c.compact); const off = base !== c.messages ? c.compact.cut - 2 : 0;
  const r = await api('POST', '/api/roles/compress', { messages: base, kind: 'chat', force: !!force }).catch(() => null);
  if (!r || !r.compressed || !r.summary) return r;
  const c2 = S.chats.find((x) => x.id === chatId); const cut = off + r.cut;
  if (!c2 || !CC.isAsk(c2.messages[cut])) return null;
  putChat({ ...c2, compact: { cut, summary: r.summary, by: r.by || '', at: Date.now(), saved: ((c2.compact && c2.compact.saved) || 0) + (r.saved || 0) } });
  return r;
}
/** Chữ đang chạy: chỉ vẽ lại khung trả lời cuối (không vẽ cả cuộc trò chuyện), tối đa mỗi khung hình một lần; giữ cuộn ở đáy nếu đang ở đáy. */
let liveRaf = 0;
function renderLive() {
  if (liveRaf) return;
  liveRaf = requestAnimationFrame(() => {
    liveRaf = 0;
    if (S.threadId || S.view !== 'chat') return;
    const box = $('msgs'); const sc = $('scroll'); const atBottom = sc.scrollHeight - sc.scrollTop - sc.clientHeight < 80;
    const t = A.liveVisible(S.live); if (!t) return;
    let el = box.querySelector('.msg-ai.live');
    if (!el) { const th = box.querySelector('.thinking'); el = document.createElement('div'); el.className = 'msg-ai live'; if (th) th.replaceWith(el); else box.appendChild(el); }
    if (!el._head) { el.innerHTML = '<div class="md"></div><div class="md"></div>'; el._head = el.firstElementChild; el._tail = el.lastElementChild; el._h = null; }
    box._html = ''; // DOM đã khác bản vẽ trước: lần renderMsgs sau vẽ lại
    const cut = liveCut(t); const head = t.slice(0, cut); const tail = t.slice(cut);
    if (head !== el._h) { el._h = head; el._head.innerHTML = head ? md(head) : ''; }
    el._tail.innerHTML = md(tail);
    if (atBottom) sc.scrollTop = sc.scrollHeight;
  });
}
/** Chỗ cắt chữ đang chạy: đoạn trống cuối cùng nằm ngoài khối mã (số dấu ``` phía trước chẵn). */
function liveCut(t) {
  let i = t.lastIndexOf('\n\n');
  while (i > 0 && (t.slice(0, i).split('```').length - 1) % 2) i = t.lastIndexOf('\n\n', i - 1);
  return i > 0 ? i + 2 : 0;
}
/** Nguồn web trong kết quả lệnh web_search ("[1] tiêu đề — địa chỉ") và web_read ("Nguồn: tiêu đề — địa chỉ"). */
function sourcesOf(b, r) {
  if (!r || r.is_error || (b.name !== 'web_search' && b.name !== 'web_read')) return [];
  const t = r.content.filter((x) => x.type === 'text').map((x) => x.text).join('\n'); const out = [];
  const re = b.name === 'web_search' ? /^\[(\d+)\] (.+?) — (https?:\/\/\S+)/gm : /^Nguồn: (.+?) — (https?:\/\/\S+)/m;
  if (b.name === 'web_search') for (const m of t.matchAll(re)) out.push({ title: m[2], url: m[3] });
  else { const m = re.exec(t); if (m) out.push({ title: m[1], url: m[2] }); }
  return out;
}
function sourcesHtml(list) {
  const seen = new Set(); const u = list.filter((x) => !seen.has(x.url) && seen.add(x.url)).slice(0, 12);
  const site = (x) => { try { return new URL(x.url).hostname.replace(/^www\./, ''); } catch { return x.url; } };
  return `<div class="srcs"><span class="mut sm">🌐 Nguồn</span>${u.map((x, i) => `<a href="${esc(x.url)}" target="_blank" rel="noopener noreferrer" title="${esc(x.title)}"><b>${i + 1}</b>${esc(site(x))}</a>`).join('')}</div>`;
}
function toolHtml(b, r) {
  const st = !r ? (S.busy ? 'run' : '') : r.is_error ? 'err' : 'ok';
  const out = r ? r.content.filter((x) => x.type === 'text').map((x) => x.text).join('\n') : '';
  const img = r && r.content.find((x) => x.type === 'image');
  const vals = Object.values(b.input || {}).map((v) => (typeof v === 'string' ? v : JSON.stringify(v))).join(' · ');
  return `<details class="tool ${st}"><summary><span class="dot"></span><span class="tn">${esc(toolTitle(b.name))}</span><span class="hint" title="${esc(b.name)}">${esc(vals)}</span><span class="st">${st === 'run' ? 'Đang chạy' : st === 'err' ? 'Lỗi' : st === 'ok' ? 'Xong' : ''}</span></summary>
    <pre>${esc(JSON.stringify(b.input || {}, null, 1))}</pre>${out ? `<pre>${esc(out)}</pre>` : ''}${img ? `<img src="data:${esc(img.source.media_type)};base64,${img.source.data}" alt="">` : ''}
    </details>${r && r.meta && r.meta.artifact ? `<div class="artcard" data-art='${esc(JSON.stringify({ projectId: r.meta.artifact.projectId, id: r.meta.artifact.id }))}'><span class="ic">${UI.KIND_ICON[r.meta.artifact.kind] || '📄'}</span><span><b>${esc(r.meta.artifact.title)}</b><small>${esc(PC.ART_KINDS[r.meta.artifact.kind] || '')} · v${r.meta.artifact.version}</small></span><span class="flex"></span><span class="sm">Mở ↗</span></div>` : ''}${r && r.meta && r.meta.thread ? `<div class="artcard" data-thr="${esc(r.meta.thread.id)}"><span class="ic">🧵</span><span><b>${esc(r.meta.thread.title)}</b><small>Luồng chạy song song · kết quả sẽ báo về đây</small></span><span class="flex"></span><span class="sm">Mở luồng ↗</span></div>` : ''}${r && r.meta && r.meta.agent ? `<div class="artcard"><span class="ic">${esc(r.meta.agent.icon || '🤖')}</span><span><b>Agent ${esc(r.meta.agent.name)}</b><small>Gõ @${esc(r.meta.agent.name)} để giao việc · sửa ở menu Agent</small></span></div>` : ''}${r && r.meta && r.meta.memory ? `<div class="mut sm memnote">🧠 Trí nhớ dự án đã cập nhật · <a data-memp="1">xem</a></div>` : ''}${r && r.open && r.open.type !== 'launch' ? `<div class="act"><button class="ghost sm" data-open='${esc(JSON.stringify(r.open))}'>↗ Mở ${esc(r.open.name)} ở khung bên</button></div>` : ''}`;
}
function reportHtml(b) {
  const t = threadOf(b.report.threadId);
  const st = t ? t.status : b.report.status;
  return `<div class="report rp-${esc(st)}"><div class="md">${md(b.text)}</div><div class="row"><button class="ghost sm" data-thr="${esc(b.report.threadId)}">Mở luồng ↗</button>${t ? `<span class="mut sm">${esc(PC.THREAD_STATUS[t.status])}</span>` : ''}</div></div>`;
}
function helloHtml() {
  if (S.draftThread) { const dp = project(S.projectId); return `<div class="hello"><h2>Luồng mới${dp ? ' · ' + esc(dp.name) : ''}</h2><p class="mut">Mỗi luồng là một cuộc trò chuyện riêng chạy song song. Giao việc ở ô dưới; luồng tự làm, cần bạn duyệt thì báo, xong thì báo về. Bạn nhắn tiếp ngay trong luồng.</p></div>`; }
  const p = project(S.projectId);
  const online = S.apps.filter((a) => a.type !== 'launch').slice(0, 10);
  const starters = [
    ['Máy đang chạy gì?', 'Xem trạng thái S Hub, Zoom worker, VPS', 'Tình hình máy và các ứng dụng Socin hiện thế nào?'],
    ['Triển khai lên VPS', 'Cập nhật dự án từ GitHub', 'Liệt kê server VPS và dự án, mình muốn triển khai bản mới.'],
    ['Kiểm thử một repo', 'Lint, build, test, bảo mật', 'Kiểm thử repo shub giúp mình.'],
    ['Tạo agent bằng lời', 'Mô tả nhu cầu, AI soạn agent', 'Tạo agent theo dõi VPS, thấy lỗi thì báo mình.'],
  ];
  const ags = (S.agents || []).slice(0, 8);
  return `<div class="hello"><h2>${p ? esc(p.icon + ' ' + p.name) : 'Hôm nay mình vận hành gì?'}</h2>
    <p class="mut">${p ? `Trợ lý đọc hướng dẫn, ${p.memory.length} trí nhớ và ${p.files.length} tệp của dự án.` : 'Gõ / để chọn lệnh, @ để gọi agent.'}</p>
    <div class="starters">${starters.map((s) => `<button class="starter" data-q="${esc(s[2])}"><b>${esc(s[0])}</b><span>${esc(s[1])}</span></button>`).join('')}</div>
    ${ags.length ? `<h2 class="mut sub">Agent</h2><div class="appchips">${ags.map((a) => `<span class="chip" data-agent="${esc(a.name)}" title="${esc(a.role || '')}">${esc(a.icon)} @${esc(a.name)}</span>`).join('')}</div>` : ''}
    <h2 class="mut sub">Mở nhanh</h2>
    <div class="appchips">${online.map((a) => `<span class="chip" data-app="${esc(a.id)}"><span class="d ${a.online ? 'on' : ''}"></span>${esc(a.icon || '')} ${esc(a.name)}</span>`).join('')}<a class="chip" href="/apps.html">🧭 Tất cả ứng dụng</a></div></div>`;
}
function bindHello() {
  $('msgs').querySelectorAll('[data-agent]').forEach((b) => { b.onclick = () => { $('input').value = '@' + b.dataset.agent + ' '; autosize(); $('input').focus(); }; });
  $('msgs').querySelectorAll('.starter').forEach((b) => { b.onclick = () => { $('input').value = b.dataset.q; autosize(); $('input').focus(); }; });
  $('msgs').querySelectorAll('[data-app]').forEach((b) => { b.onclick = () => { const a = S.apps.find((x) => x.id === b.dataset.app); if (a) openApp({ id: a.id, name: a.name, type: a.type }); }; });
}

// ---------- khung bên: ứng dụng / ngữ cảnh ----------
async function openApp(o) {
  await loadApps();
  const a = S.apps.find((x) => x.id === o.id); if (!a) return;
  if (a.type === 'launch') return;
  let url = a.url;
  if (!url && a.type === 'web') { $('side').hidden = false; $('sideTitle').textContent = a.name; $('sideFrame').hidden = true; $('sideBody').hidden = false; $('sideBody').innerHTML = '<p class="mut">Đang khởi động…</p>'; for (let i = 0; i < 20 && !url; i++) { await new Promise((r) => setTimeout(r, 1500)); await loadApps(); const n = S.apps.find((x) => x.id === o.id); if (n && n.online) url = n.url; } }
  if (!url) { $('sideBody').innerHTML = `<p>${esc(a.name)} chưa chạy. Mở ở trang <a href="/apps.html#${esc(a.id)}">Ứng dụng</a> để xem hướng dẫn.</p>`; return; }
  $('side').hidden = false; $('side').classList.remove('narrow'); $('sideTitle').textContent = (a.icon ? a.icon + ' ' : '') + a.name;
  $('sideBody').hidden = true; $('sideFrame').hidden = false; $('sideFrame').src = url;
  $('sideFull').hidden = false; $('sideFull').onclick = () => { location.href = '/apps.html#' + a.id; };
}
$('sideClose').onclick = () => { $('side').hidden = true; $('sideFrame').src = 'about:blank'; };
new MutationObserver(() => { const open = !$('side').hidden && $('sideFrame').hidden; const t = $('sideTitle').textContent; $('ctxBtn').classList.toggle('on', open && t === 'Ngữ cảnh'); $('artBtn').classList.toggle('on', open && /^Artifact/.test(t)); }).observe($('side'), { attributes: true, attributeFilter: ['hidden'], subtree: true, childList: true, characterData: true });
$('ctxBtn').onclick = () => { if (!$('side').hidden && !$('sideBody').hidden) { $('side').hidden = true; return; } showContext(); };
/** Ngữ cảnh mỗi lượt: phần chung (giờ, tài khoản, ứng dụng) + ngữ cảnh dự án kiểu Claude (hướng dẫn, trí nhớ, đoạn tệp khớp câu hỏi, artifact, luồng). */
async function contextNow(query) {
  const c = current(); const pid = c ? c.projectId : S.projectId; const p = project(pid);
  const a = S.account;
  const base = A.contextText({ now: new Date().toLocaleString('vi-VN'), user: a.linked && a.me ? `${a.me.name}${a.me.tenant ? ' (' + a.me.tenant + ')' : ''}` : 'chưa đăng nhập Socin (offline)', apps: S.apps.map((x) => `${x.name}[${x.id}]${x.online === true ? ' đang chạy' : ''}`).join(', ').slice(0, budget() === 'small' ? 500 : 1200) });
  const open = S.threads.filter((t) => (t.parentId === (c && c.id) || (pid && t.projectId === pid)) && (t.status === 'working' || t.status === 'waiting' || Date.now() - t.updatedAt < 6 * 3600e3)).slice(0, 6);
  const thr = open.length ? `\nLuồng gần đây: ${open.map((t) => `${t.title} [${t.id}] ${PC.THREAD_STATUS[t.status]}${t.summary ? ': ' + t.summary.slice(0, 100) : ''}`).join('; ')}. Việc mới lớn/lâu → thread_start; nói về việc của một luồng → thread_message.` : '\nViệc lớn, nhiều bước hoặc chạy lâu → mở luồng riêng bằng thread_start. Nội dung dài để dùng lại → artifact_create.';
  const ags = (S.agents || []).filter((g) => !g.projectId || g.projectId === pid).slice(0, 8);
  const agt = ags.length ? `\nAgent có sẵn (tự giao việc khớp vai trò bằng ask_agent): ${ags.map((g) => `${g.name}: ${g.role.slice(0, 80)}`).join('; ')}.` : '';
  const grs = (S.groups || []).filter((g) => !g.projectId || g.projectId === pid).slice(0, 6);
  const grt = grs.length && window.GroupCore ? `\nNhóm agent (việc cần nhiều góc nhìn / soạn rồi duyệt → ask_agent_group): ${grs.map((g) => `${g.name} (${GroupCore.MODES[g.mode].label})`).join('; ')}.` : '';
  let um = ''; try { um = (await api('GET', `/api/memory/context?budget=${budget()}&q=${encodeURIComponent(String(query || '').slice(0, 300))}`)).text || ''; } catch {}
  if (um) um = '\n' + um;
  if (!p) return (base + um + thr + agt + grt).slice(0, A.LIMITS.contextChars);
  let pc = '';
  try { pc = (await api('GET', `/api/proj/context?project=${encodeURIComponent(p.id)}&budget=${budget()}&q=${encodeURIComponent(String(query || '').slice(0, 300))}`)).text || ''; } catch { pc = A.contextText({ project: p }); }
  return `${base}${um}\n${pc}${thr}${agt}${grt}`.slice(0, A.LIMITS.contextChars);
}
async function showContext() {
  const c = current(); const pid = c ? c.projectId || '' : S.projectId || '';
  $('side').hidden = false; $('side').classList.add('narrow'); $('sideTitle').textContent = 'Ngữ cảnh'; $('sideFrame').hidden = true; $('sideFull').hidden = true; $('sideBody').hidden = false;
  const lastQ = (() => { const ch = current(); const m = ch ? [...ch.messages].reverse().find((x) => x.role === 'user' && A.textOf(x)) : null; return m ? A.textOf(m) : ''; })();
  const ctx = await contextNow(lastQ);
  const p0 = project(pid); const pct = Math.round(ctx.length / A.LIMITS.contextChars * 100);
  const mcpN = S.tools.filter((t) => /^mcp_/.test(t.name)).length;
  $('sideBody').innerHTML = `<p class="lbl">Dự án</p><select id="ctxProj"><option value="">Không thuộc dự án</option>${S.projects.map((p) => `<option value="${esc(p.id)}" ${p.id === pid ? 'selected' : ''}>${esc(p.icon + ' ' + p.name)}</option>`).join('')}</select>
    <ul class="ctxsum">
      ${p0 ? `<li>Hướng dẫn<span>${p0.instructions ? p0.instructions.length + ' ký tự' : 'chưa có'}</span></li><li>Trí nhớ<span>${p0.memory.length} điều</span></li><li>Tệp<span>${p0.files.length} tệp · lấy đoạn khớp câu hỏi</span></li><li>Artifacts<span>${p0.artifacts.length}</span></li>` : '<li>Ngữ cảnh dự án<span>không có</span></li>'}
      <li>Trí nhớ về bạn<span id="ctxUmem">…</span></li>
      <li>Lệnh dùng được<span>${S.tools.length}${mcpN ? ` · ${mcpN} từ MCP` : ''}</span></li>
      <li>Gửi kèm mỗi lượt<span>${ctx.length.toLocaleString('vi-VN')} / ${A.LIMITS.contextChars.toLocaleString('vi-VN')} ký tự</span></li>
    </ul>
    <div class="bar"><i style="width:${pct}%"></i></div>
    <details><summary>Xem đúng văn bản trợ lý nhận (${{ small: 'bản gọn cho model trên máy', mid: 'bản vừa cho model trên máy ngữ cảnh 32K', big: 'bản lớn cho máy trạm ngữ cảnh 64K+' }[budget()] || 'bản đầy đủ'}, tối đa ${PC.LIMITS.budget[budget()]} ký tự ngữ cảnh dự án)</summary><pre style="white-space:pre-wrap;font-size:12px;background:var(--soft);border-radius:8px;padding:8px;max-height:46vh;overflow:auto;margin:8px 0 0">${esc(ctx)}</pre></details>
    <button class="ghost sm" id="ctxEdit">${p0 ? 'Sửa hướng dẫn, trí nhớ, tệp của dự án' : 'Mở Dự án'}</button>
    ${c && c.messages.length ? `<p class="lbl" style="margin-top:14px">Hội thoại</p><ul class="ctxsum"><li>Tin nhắn<span>${c.messages.length}</span></li><li>Đã nén<span>${c.compact ? `${c.compact.cut} tin cũ → tóm tắt` : 'chưa'}</span></li>${(c.grants || []).length ? `<li>Cho phép trong cuộc này<span>${c.grants.map(esc).join(', ')} <a href="#" id="ctxGrants">bỏ</a></span></li>` : ''}</ul>
    <p class="mut" style="font-size:12.5px;margin:4px 0 8px">Hội thoại dài sẽ tự nén: phần cũ được tóm tắt để model đọc nhanh và đỡ token, màn hình vẫn giữ đủ.</p>
    <div style="display:flex;gap:8px;flex-wrap:wrap"><button class="ghost sm" id="ctxCompact" ${S.busy || c.messages.length < 6 ? 'disabled' : ''}>Nén ngay</button>${c.compact ? '<button class="ghost sm" id="ctxUncompact">Bỏ nén</button>' : ''}</div><p class="mut" id="ctxCmsg" style="font-size:12.5px"></p>` : ''}`;
  $('ctxProj').onchange = (e) => { const v = e.target.value || null; const ch = current(); if (ch) { ch.projectId = v; putChat({ ...ch }); } S.projectId = v; store.set('sc.project', v); renderHead(); showContext(); };
  $('ctxEdit').onclick = () => { const v = $('ctxProj').value; go('projects', v || undefined); };
  const cb = $('ctxCompact'); if (cb) cb.onclick = async () => { cb.disabled = true; $('ctxCmsg').textContent = 'Đang nén…'; const r = await compactChat(c.id, true); $('ctxCmsg').textContent = r && r.compressed ? `Đã nén, bớt khoảng ${(r.saved || 0).toLocaleString('vi-VN')} token mỗi lượt.` : 'Chưa nén được: hội thoại còn ngắn.'; renderMsgs(); setTimeout(showContext, 1200); };
  api('GET', '/api/memory').then((m) => { const el = $('ctxUmem'); if (el) el.innerHTML = `${m.on ? m.items.length + ' điều' : 'đang tắt'} · <a href="#" data-usermem="1">quản lý</a>`; }).catch(() => { const el = $('ctxUmem'); if (el) el.textContent = 'không đọc được'; });
  const gb = $('ctxGrants'); if (gb) gb.onclick = (e) => { e.preventDefault(); const ch = current(); if (ch) { putChat({ ...ch, grants: [] }); showContext(); } };
  const ub = $('ctxUncompact'); if (ub) ub.onclick = () => { const ch = current(); if (ch) { putChat({ ...ch, compact: null }); renderMsgs(); showContext(); } };
}

// ---------- quyền và lệnh ----------
// Mỗi lệnh lớn có chế độ duyệt: Hỏi mỗi lần (mặc định) · Luôn cho phép (lưu ở máy) · Chặn. "Cho phép trong cuộc này" lưu vào cuộc trò chuyện (grants).
let answer = null;
function askPermission(def, input) {
  return new Promise((resolve) => {
    answer = resolve;
    const paid = def.access === 'paid'; const more = A.canAlways(def);
    $('ask').hidden = false;
    $('ask').innerHTML = `<b>${def.noAlways ? esc(def.title) : `Socin AI muốn ${paid ? 'chạy lệnh tốn phí' : 'thực hiện thay đổi quan trọng'}: ${esc(def.title || def.name)}`}</b><code>${esc(def.name)} ${esc(typeof input === 'string' ? input : JSON.stringify(input))}</code>
      <div class="row"><button class="cta sm" data-v="once">Cho phép</button>${more ? '<button class="ghost sm" data-v="chat">Cho phép trong cuộc này</button><button class="ghost sm" data-v="always" title="Lưu ở máy này, đổi lại ở bảng lệnh">Luôn cho phép lệnh này</button>' : ''}<button class="ghost sm" data-v="deny">Từ chối</button>${def.noAlways ? '' : '<button class="ghost sm" data-v="block" title="Không hỏi nữa, model sẽ được báo là lệnh bị chặn">Chặn lệnh này</button>'}</div>
      ${paid ? '<p class="mut sm">Lệnh tốn phí luôn hỏi trước.</p>' : ''}`;
    $('ask').querySelectorAll('button').forEach((b) => { b.onclick = () => { $('ask').hidden = true; const f = answer; answer = null; f && f(b.dataset.v); }; });
  });
}
async function runTool(chatId, name, input) {
  const w = A.unwrapRun(name, input); // socin_run: hỏi quyền và chạy như gọi thẳng lệnh bên trong
  if (w) { if (!w.name || w.name === 'socin_run') return { text: 'Thiếu tên lệnh (lấy từ socin_find)', isError: true }; const r = await runTool(chatId, w.name, w.input); return r && typeof r.text === 'string' ? { ...r, text: A.capText(r.text, w.offset) } : r; }
  const def = toolDef(name);
  if (!def) return { text: `Không có lệnh "${name}"`, isError: true };
  if (!A.allowedBy(S.mode, def.access)) return { text: `Trợ lý đang để quyền "${A.MODES[S.mode]}", lệnh ${name} chưa được phép. Nhờ người dùng đổi ô "Quyền" dưới khung chat.`, isError: true };
  const ch0 = S.chats.find((x) => x.id === chatId);
  const d = A.decide(def, S.policies, ch0 && ch0.grants);
  if (d === 'deny') return { text: `Người dùng đã chặn lệnh "${name}". Đừng gọi lại, hãy làm cách khác hoặc hỏi người dùng.`, isError: true };
  let confirmed = d === 'run';
  if (d === 'ask') {
    const v = await askPermission(def, input);
    if (v === 'deny') return { text: 'Người dùng đã từ chối lệnh này.', isError: true };
    if (v === 'block') { await setPolicy(name, 'deny'); return { text: `Người dùng đã chặn lệnh "${name}". Đừng gọi lại.`, isError: true }; }
    if (v === 'always') await setPolicy(name, 'always');
    if (v === 'chat') { const ch = S.chats.find((x) => x.id === chatId); if (ch) putChat({ ...ch, grants: [...new Set([...(ch.grants || []), name])] }); }
    confirmed = true;
  }
  S.running = def.title || name; renderMsgs();
  try {
    const ch = S.chats.find((x) => x.id === chatId);
    let r = await api('POST', '/api/ai/call', { name, input, confirmed, mode: S.mode, ctx: { projectId: (ch ? ch.projectId : S.projectId) || '', chatId } });
    if (r.run && (r.run.status === 'running' || r.run.status === 'waiting')) r = await followRun(r.run);
    if (r.agent) loadAgents();
    if (r.open) { lastOpen = r.open; if (r.open.type !== 'launch') openApp(r.open); }
    if (r.meta && r.meta.artifact) { UI.openArtifact(r.meta.artifact.projectId, r.meta.artifact.id); refreshProjects(); }
    if (r.meta && (r.meta.thread || r.meta.memory)) { pollNow(); refreshProjects(); }
    return r;
  } finally { S.running = null; }
}
let lastOpen = null;
/** Theo dõi lượt chạy của agent/flow ngay trong chat: lệnh lớn hiện thẻ Cho phép ở khung chat, chờ đến khi xong. */
async function followRun(run0) {
  const label = (run0.icon ? run0.icon + ' ' : '') + run0.title;
  for (let i = 0; i < 1800; i++) {
    if (abort) { await api('POST', '/api/flow/run/stop', { id: run0.id }).catch(() => {}); return { text: 'Người dùng đã dừng ' + label + '.', isError: true }; }
    let run; try { run = (await api('GET', '/api/flow/run?id=' + encodeURIComponent(run0.id))).run; } catch (e) { return { text: e.message, isError: true }; }
    if (!run) return { text: 'Không thấy lượt chạy', isError: true };
    const last = run.steps[run.steps.length - 1]; const call = last && last.calls && last.calls[last.calls.length - 1];
    S.running = `${label} ${run.kind === 'agent' ? 'đang làm' : 'đang chạy'}${call ? ': ' + (call.title || call.name) : last && run.kind !== 'agent' ? ': ' + last.name : ''}`; renderMsgs();
    if (run.status === 'waiting' && run.pending) {
      const v = await askPermission({ name: run.pending.kind === 'tool' ? (run.pending.detail || '').split(' ')[0] : 'duyệt', title: run.pending.title, access: run.pending.paid ? 'paid' : 'files', noAlways: true }, run.pending.kind === 'tool' ? (run.pending.detail || '').replace(/^\S+\s*/, '') : (run.pending.detail || '').slice(0, 400));
      await api('POST', '/api/flow/run/decide', { id: run.id, decision: v === 'deny' ? 'no' : 'ok' }).catch(() => {});
      continue;
    }
    if (run.status !== 'running' && run.status !== 'waiting') {
      const calls = run.steps.flatMap((s) => s.calls || []);
      const used = calls.length ? `\n\nĐã gọi: ${calls.map((c) => (c.ok === false ? '✗ ' : '') + (c.title || c.name)).join(', ')}` : '';
      if (run.status === 'done') return { text: `${label} xong.\n${run.result || '(trống)'}${used}` };
      return { text: `${label} dừng: ${run.error || run.status}${used}`, isError: true };
    }
    await new Promise((r) => setTimeout(r, 700));
  }
  return { text: label + ' chạy quá lâu, xem tiếp ở menu ' + (run0.kind === 'flow' ? 'Flow' : 'Agent') + '.', isError: true };
}

// ---------- gửi ----------
let abort = false;
async function send(text, opt = {}) {
  const q = String(text ?? $('input').value).trim();
  const images = opt.images || S.images.slice();
  if (S.threadId) return sendThread(q);
  if (S.draftThread) return startDraftThread(q);
  if (!q && !images.length) return;
  // Tự nhận diện luồng: tin nhắn nói về việc của một luồng thì chuyển vào luồng đó (chắc chắn), hoặc hỏi (chưa chắc).
  // Luồng đang chạy vẫn nhận: tin vào hộp thư của luồng, AI đọc ở bước kế tiếp.
  if (q && !opt.stay && !images.length && !A.mentionAgent(q, S.agents || [])) {
    const c0 = current(); const pid = c0 ? c0.projectId : S.projectId;
    const cands = S.threads.filter((t) => (!c0 || t.parentId === c0.id || (pid && t.projectId === pid)) && t.status !== 'stopped' && Date.now() - t.updatedAt < 48 * 3600e3);
    const hit = PC.routeMessage(q, cands);
    if (hit && hit.score >= 0.6) return routeTo(hit.id, q, true);
    if (hit) { showRouteHint(hit, q); return; }
  }
  hideRouteHint();
  // Khung đang trả lời: không khoá ô gõ, tin xếp hàng và tự gửi khi lượt hiện tại xong (bấm Dừng thì trả lại ô gõ).
  if (S.busy) {
    if (S.queueChat !== S.currentId) S.queue = [];
    S.queue.push({ q, images }); S.queueChat = S.currentId;
    if (!opt.keepInput) { $('input').value = ''; S.images = []; renderThumbs(); autosize(); closeSlash(); }
    S.forceScroll = true; renderMsgs(); return;
  }
  if (!opt.keepInput) { $('input').value = ''; S.images = []; renderThumbs(); autosize(); closeSlash(); }
  abort = false; S.forceScroll = true;
  let chat = current();
  if (!chat) { chat = { id: 'c' + Date.now().toString(36), title: A.titleFrom(q || 'Ảnh'), updatedAt: Date.now(), projectId: S.projectId || null, messages: [] }; S.currentId = chat.id; }
  const content = [...images.map(A.imageBlock).filter(Boolean), ...(q ? [{ type: 'text', text: q }] : [])];
  const chatId = chat.id; const base = chat;
  putChat({ ...chat, updatedAt: Date.now(), messages: A.appendUser(chat.messages, content) });
  S.busy = true; setBusy(); renderAll();
  try {
    // hội thoại dài: nén phần cũ trước khi hỏi (thư ký tự quyết theo ngưỡng token trong Vai trò model)
    if ((current() || {}).messages.length >= 12 && !opt.model) { S.running = 'Đang nén phần hội thoại cũ'; renderMsgs(); await compactChat(chatId, false); S.running = null; }
    await Promise.all([loadTools(), loadApps()]);
    const visible = S.tools.filter((d) => A.allowedBy(S.mode, d.access));
    // lệnh plugin đang cất trong Thư viện không gửi sẵn cho model (bớt token); model tìm bằng socin_find, gọi bằng socin_run
    const apiTools = visible.filter((d) => !d.lazy).map((d) => ({ name: d.name, description: d.description, input_schema: d.inputSchema }));
    let context = await contextNow(q);
    const llm = await refreshLlm();
    const pref = llm ? llm.config.mode : 'auto';
    // Lễ tân: model trên máy đọc tin trước, phân loại rồi chọn AI nhận việc; phiếu phân tích gửi kèm ngữ cảnh.
    let it = null;
    if (q && !opt.model && !A.mentionAgent(q, S.agents || [])) {
      S.running = 'Lễ tân đang đọc tin'; renderMsgs();
      it = await api('POST', '/api/intake/classify', { text: q, hasImages: images.length > 0, linked: !!S.account.linked, deviceReady: !!(llm && llm.ready), mode: pref, agents: (S.agents || []).map((a) => ({ id: a.id, name: a.name, role: a.role })) }).catch(() => null);
      S.running = null;
      if (it && it.on && it.route && it.route.target !== 'none') {
        S.intake = { chatId, idx: ((current() || {}).messages || []).length - 1, badge: it.badge, reason: it.route.reason, by: it.ticket.by, model: it.model, ms: it.ms, suggest: it.route.suggest };
        if (it.note) context = context ? context + '\n\n' + it.note : it.note;
      } else it = null;
    }
    // Lễ tân thấy việc lớn hoặc nhiều việc độc lập: tự mở luồng riêng (mỗi việc một luồng) chạy song song, khung chính rảnh tay.
    if (it && it.route.target === 'thread') {
      const tasks = it.route.tasks && it.route.tasks.length ? it.route.tasks : [q];
      const made = [];
      for (const task of tasks) {
        try { const r = await api('POST', '/api/threads/start', { title: A.titleFrom(task), task: it.note ? task + '\n\n' + it.note : task, projectId: (current() || {}).projectId || S.projectId || '', parentId: chatId, mode: S.mode }); made.push(r.thread); }
        catch (e) { made.push({ error: e.message, title: A.titleFrom(task) }); }
      }
      const okT = made.filter((t) => t && t.id);
      if (okT.length) {
        const fail = made.filter((t) => t && t.error);
        const text = `🧵 Lễ tân đã mở ${okT.length > 1 ? okT.length + ' luồng chạy song song' : 'luồng riêng chạy nền'}: ${okT.map((t) => '**' + t.title + '**').join(', ')}. Kết quả sẽ báo về khung này; bạn cứ trò chuyện tiếp.${fail.length ? `\n\nKhông mở được: ${fail.map((t) => t.title + ' (' + t.error + ')').join('; ')}` : ''}`;
        const c = current(); if (c) putChat({ ...c, updatedAt: Date.now(), messages: [...c.messages, { role: 'assistant', content: [{ type: 'text', text }] }] });
        await pollNow().catch(() => {});
        return;
      }
    }
    // Trả lời chạy chữ dần: chữ model đang viết vào S.live, vẽ ngay; xong lượt thì runTurn ghi khối đầy đủ vào cuộc trò chuyện.
    // Bấm Dừng: huỷ yêu cầu (máy chủ huỷ luôn yêu cầu tới model), giữ phần chữ đã có.
    const ask = async (path, data) => {
      S.live = ''; const ctl = new AbortController(); S.ctl = ctl;
      try {
        const r = await A.streamPost(path, data, (t) => { S.live += t; if (S.currentId === chatId) renderLive(); }, ctl.signal);
        return r;
      } catch (e) {
        if (ctl.signal.aborted) return { ok: false, aborted: true };
        throw e;
      } finally { if (S.ctl === ctl) S.ctl = null; }
    };
    const stopped = () => { const t = A.liveVisible(S.live); S.live = ''; return { ok: true, content: [{ type: 'text', text: (t ? t + '\n\n' : '') + '(đã dừng)' }] }; };
    // AI Socin hết hạn mức (429), quá tải (5xx) hay mất mạng thì cũng chuyển sang model trên máy (máy chủ cũ chỉ báo fallback khi lỗi tạm).
    const finish = (r, fallbackOk) => { if (r.aborted || abort) return stopped(); S.live = ''; if (r.ok) { S.engineModel = r.switched && r.model ? r.model : ''; S.engineNote = r.switched || ''; } return r.ok ? { ok: true, content: r.content } : { ok: false, fallback: fallbackOk && (!!r.fallback || !!r.offline || r.status === 429 || Number(r.status) >= 500), error: r.error || 'lỗi' }; };
    const cmp = () => (S.chats.find((x) => x.id === chatId) || {}).compact; // phần cũ đã nén thì gửi bản tóm tắt thay cho phần đó
    const socin = S.account.linked && pref !== 'local' ? async (messages) => finish(await ask('/api/ai/socin', { messages: A.trimHistory(CC.forModel(messages, cmp())), tools: apiTools, context }), true) : null;
    const device = llm && llm.ready && pref !== 'socin' ? async (messages) => finish(await ask('/api/ai/llm/chat', { messages: CC.forModel(messages, cmp()), tools: apiTools, context }), false) : null;
    let onDevice = !socin || (!!it && it.route.target === 'device' && !!device);
    const real = opt.model ? opt.model : socin || device ? async (messages) => {
      if (!onDevice && socin) {
        const r = await socin(messages);
        if (r.ok) { S.engine = 'socin'; renderEngine(); return r; }
        if (!r.fallback || !device) return r;
        onDevice = true;
      }
      S.engine = 'device'; renderEngine();
      return device(messages);
    } : null;
    // "@Tên agent việc": gọi thẳng agent, không cần model đoán; sau đó model (nếu có) tóm tắt, không có thì đưa nguyên kết quả.
    let men = q && A.mentionAgent(q, S.agents || []);
    if (!men && it && it.route.target === 'agent' && it.route.agent) { const ag = (S.agents || []).find((a) => a.id === it.route.agent.id || a.name === it.route.agent.name); if (ag) men = { agent: ag, task: q }; }
    let menStep = 0;
    const model = men && visible.some((d) => d.name === 'ask_agent') ? async (messages) => {
      if (menStep++ === 0) return { ok: true, content: [{ type: 'text', text: `Giao cho ${men.agent.icon || ''} ${men.agent.name}.` }, { type: 'tool_use', id: A.toolUseId(), name: 'ask_agent', input: { agent: men.agent.id, task: men.task || q } }] };
      const last = messages[messages.length - 1]; const tr = last && last.content.find((b) => b.type === 'tool_result');
      return { ok: true, content: [{ type: 'text', text: tr ? tr.content.filter((c) => c.type === 'text').map((c) => c.text).join('\n') : 'Xong.' }] };
    } : real;
    const res = await A.runTurn(current() ? current().messages : [], {
      model,
      localCtx: { toolNames: visible.map((d) => d.name), apps: S.apps, firstArg: FIRST_ARG },
      runTool: (name, input) => runTool(chatId, name, input),
      onUpdate: (messages) => {
        const c = S.chats.find((x) => x.id === chatId) || base;
        // gắn nút "Mở ứng dụng" vào kết quả lệnh open_app vừa chạy
        if (lastOpen) { const last = messages[messages.length - 1]; if (last && last.role === 'user') for (const b of last.content) if (b.type === 'tool_result' && !b.open) { b.open = lastOpen; } lastOpen = null; }
        S.chats = [{ ...c, updatedAt: Date.now(), messages }, ...S.chats.filter((x) => x.id !== chatId)]; persist(chatId);
        if (S.currentId === chatId) renderMsgs();
      },
      aborted: () => abort,
    });
    if (res.source === 'local') S.engine = 'rules';
    else if (!abort) memoryAfterTurn(chatId);
    if (res.source === 'local' && !model && !current().messages.some((m) => m.role === 'assistant' && m.hinted)) {
      // gợi ý bật model lần đầu
    }
  } catch (e) {
    const c = current(); if (c) putChat({ ...c, messages: [...c.messages, { role: 'assistant', content: [{ type: 'text', text: 'Lỗi: ' + e.message }] }] });
  } finally { S.busy = false; S.running = null; S.live = ''; S.ctl = null; setBusy(); renderAll(); drainQueue(); }
}
/** Gửi tin đã xếp hàng khi lượt trước xong. Bấm Dừng: không gửi, trả các tin về ô gõ để sửa. */
function drainQueue() {
  if (!S.queue.length) return;
  if (S.queueChat !== S.currentId) { S.queue = []; return; }
  if (abort) { const t = S.queue.map((x) => x.q).filter(Boolean).join('\n\n'); S.queue = []; const inp = $('input'); inp.value = [t, inp.value].filter(Boolean).join('\n\n'); autosize(); renderMsgs(); return; }
  const n = S.queue.shift();
  setTimeout(() => send(n.q, { stay: true, images: n.images, keepInput: true }), 0);
}
// ---------- trí nhớ về bạn (chung mọi cuộc trò chuyện, public/memcore.js) ----------
/** Sau mỗi vài câu hỏi: nhờ thư ký rút điều đáng nhớ về người dùng (chạy nền, không chặn chat). */
async function memoryAfterTurn(chatId) {
  const c = S.chats.find((x) => x.id === chatId); if (!c || !window.MemCore || !MemCore.dueExtract(c.messages, c.memAt)) return;
  const at = c.messages.length; putChat({ ...c, memAt: at });
  const msgs = c.messages.slice(-MemCore.LIMITS.extractMessages).map((m) => ({ role: m.role, content: (m.content || []).filter((b) => b.type === 'text').map((b) => ({ type: 'text', text: String(b.text).slice(0, 2000) })) })).filter((m) => m.content.length);
  let r; try { r = await api('POST', '/api/memory/extract', { messages: msgs, chatId }); } catch { return; }
  if (r && r.applied && r.applied.length) { S.memNote = { chatId, at: Date.now(), items: r.applied }; if (S.currentId === chatId) renderMsgs(); }
}
function memNoteHtml(c) {
  const n = S.memNote; if (!n || !c || n.chatId !== c.id || Date.now() - n.at > 10 * 60e3) return '';
  const what = n.items.map((x) => (x.action === 'remove' ? 'quên một điều cũ' : esc(x.text))).slice(0, 3).join(' · ');
  return `<div class="mut sm memnote">🧠 Đã nhớ về bạn: ${what}${n.items.length > 3 ? ` (+${n.items.length - 3})` : ''} · <a data-usermem="1">xem / sửa</a></div>`;
}
async function openUserMemory(editId) {
  const sd = side('🧠 Trí nhớ về bạn');
  let st; try { st = await api('GET', '/api/memory'); } catch (e) { sd.innerHTML = `<p class="err">${esc(e.message)}</p>`; return; }
  const cats = st.cats || MemCore.CATS;
  const item = (m) => editId === m.id
    ? `<li class="umem edit"><select id="umCat">${Object.entries(cats).map(([k, v]) => `<option value="${k}" ${k === m.cat ? 'selected' : ''}>${esc(v)}</option>`).join('')}</select><textarea id="umText" rows="2">${esc(m.text)}</textarea><div class="row"><button class="cta sm" data-umsave="${esc(m.id)}">Lưu</button><button class="ghost sm" data-umcancel="1">Huỷ</button></div></li>`
    : `<li class="umem${m.pinned ? ' pin' : ''}"><span>${m.pinned ? '📌 ' : ''}${esc(m.text)}<small>${esc(MemCore.BY[m.by] || '')} · ${new Date(m.at).toLocaleDateString('vi-VN')}</small></span><span class="umacts"><a data-umpin="${esc(m.id)}" title="${m.pinned ? 'Bỏ ghim' : 'Ghim: luôn gửi kèm'}">${m.pinned ? 'Bỏ ghim' : 'Ghim'}</a><a data-umedit="${esc(m.id)}">Sửa</a><a data-umdel="${esc(m.id)}">Quên</a></span></li>`;
  const groups = Object.keys(cats).map((k) => { const list = st.items.filter((m) => m.cat === k); return list.length ? `<p class="lbl">${esc(cats[k])} <span class="mut">${list.length}</span></p><ul class="umlist">${list.map(item).join('')}</ul>` : ''; }).join('');
  sd.innerHTML = `<p class="mut" style="font-size:12.5px;margin:0 0 8px">Những điều Socin AI nhớ về bạn, dùng cho mọi cuộc trò chuyện để trả lời hợp ý. Lưu ở máy này; mỗi lượt chỉ gửi kèm vài điều liên quan. Không bao giờ lưu mật khẩu, khoá, mã OTP, số thẻ.</p>
    <label class="umchk"><input type="checkbox" id="umOn" ${st.on ? 'checked' : ''}> Dùng trí nhớ về bạn</label>
    <label class="umchk"><input type="checkbox" id="umAuto" ${st.auto ? 'checked' : ''} ${st.on ? '' : 'disabled'}> Thư ký tự rút điều đáng nhớ sau mỗi ${MemCore.LIMITS.every} câu hỏi (model trên máy)</label>
    <div class="umadd"><select id="umNewCat">${Object.entries(cats).map(([k, v]) => `<option value="${k}">${esc(v)}</option>`).join('')}</select><input id="umNew" placeholder="Thêm một điều, ví dụ: Gọi tôi là anh, trả lời ngắn gọn" style="flex:1"><button class="cta sm" id="umAdd">Thêm</button></div>
    <p class="err sm" id="umErr" hidden></p>
    ${groups || '<p class="mut">Chưa nhớ điều gì. Cứ trò chuyện bình thường, hoặc nói "nhớ giúp…".</p>'}
    ${st.items.length ? `<p style="margin-top:14px"><a class="mut sm" href="#" id="umClear">Quên hết ${st.items.length} điều</a></p>` : ''}`;
  const err = (m) => { const e = $('umErr'); e.hidden = !m; e.textContent = m || ''; };
  const call = async (p, b, keep) => { try { const r = await api('POST', p, b); if (r.ok === false && r.note) return err(r.note); openUserMemory(keep); } catch (e) { err(e.message); } };
  $('umOn').onchange = (e) => call('/api/memory/settings', { on: e.target.checked });
  $('umAuto').onchange = (e) => call('/api/memory/settings', { auto: e.target.checked });
  $('umAdd').onclick = () => { const t = $('umNew').value.trim(); if (t) call('/api/memory/op', { action: 'add', cat: $('umNewCat').value, text: t }); };
  $('umNew').onkeydown = (e) => { if (e.key === 'Enter' && !e.isComposing) $('umAdd').click(); };
  sd.querySelectorAll('[data-umpin]').forEach((a) => { a.onclick = () => call('/api/memory/op', { action: 'pin', id: a.dataset.umpin }); });
  sd.querySelectorAll('[data-umedit]').forEach((a) => { a.onclick = () => openUserMemory(a.dataset.umedit); });
  sd.querySelectorAll('[data-umdel]').forEach((a) => { a.onclick = () => call('/api/memory/op', { action: 'remove', id: a.dataset.umdel }); });
  sd.querySelectorAll('[data-umcancel]').forEach((a) => { a.onclick = () => openUserMemory(); });
  sd.querySelectorAll('[data-umsave]').forEach((a) => { a.onclick = () => call('/api/memory/op', { action: 'update', id: a.dataset.umsave, text: $('umText').value, cat: $('umCat').value }); });
  const cl = $('umClear'); if (cl) cl.onclick = (e) => { e.preventDefault(); if (confirm('Quên hết mọi điều Socin AI nhớ về bạn?')) call('/api/memory/clear', {}); };
}
document.addEventListener('click', (e) => { const a = e.target.closest && e.target.closest('[data-usermem]'); if (a) { e.preventDefault(); openUserMemory(); } });

// ---------- luồng ----------
function hideRouteHint() { $('routeHint').hidden = true; }
let flashT = 0;
function flashRoute(text, threadId) {
  const el = $('routeHint'); el.hidden = false; clearTimeout(flashT);
  el.innerHTML = `<span>${esc(text)}</span><span class="flex"></span><button class="ghost sm" id="rhOpen">Mở luồng</button>`;
  $('rhOpen').onclick = () => { hideRouteHint(); openThread(threadId); };
  flashT = setTimeout(hideRouteHint, 5000);
}
function showRouteHint(hit, q) {
  const t = threadOf(hit.id); const el = $('routeHint');
  el.hidden = false;
  el.innerHTML = `<span>Tin này có vẻ thuộc luồng <b>🧵 ${esc(t.title)}</b> (${esc(PC.THREAD_STATUS[t.status])}, ${esc(hit.why)}).</span><span class="flex"></span><button class="cta sm" id="rhGo">${t.status === 'working' || t.status === 'waiting' ? 'Nhắn thêm vào luồng' : 'Chuyển vào luồng'}</button><button class="ghost sm" id="rhStay">Gửi ở khung chính</button>`;
  $('rhGo').onclick = () => { hideRouteHint(); routeTo(t.id, q, false); };
  $('rhStay').onclick = () => { hideRouteHint(); send(q, { stay: true }); };
}
async function routeTo(threadId, q, auto) {
  const t = threadOf(threadId); $('input').value = ''; autosize(); closeSlash(); hideRouteHint();
  try { await api('POST', '/api/threads/message', { id: threadId, text: q, mode: S.mode }); } catch (e) { alert(e.message); return; }
  const live = t.status === 'working' || t.status === 'waiting';
  if (S.busy) { flashRoute(`↪ ${live ? 'Đã nhắn thêm vào' : 'Đã chuyển vào'} luồng "${t.title}".`, threadId); pollNow(); return; }
  let chat = current();
  if (!chat) { chat = { id: 'c' + Date.now().toString(36), title: A.titleFrom(q), updatedAt: Date.now(), projectId: S.projectId || null, messages: [] }; S.currentId = chat.id; }
  const note = { type: 'text', text: live ? `↪ ${auto ? 'Tự nhắn thêm' : 'Đã nhắn thêm'} vào luồng đang chạy "${t.title}": AI đọc ở bước kế tiếp, kết quả báo về đây.` : `↪ ${auto ? 'Tự chuyển' : 'Đã chuyển'} vào luồng "${t.title}". Kết quả sẽ báo về đây.`, report: { threadId, status: 'working', routed: true } };
  putChat({ ...chat, updatedAt: Date.now(), messages: [...A.appendUser(chat.messages, [{ type: 'text', text: q }]), { role: 'assistant', content: [note, ...(auto ? [{ type: 'text', text: '', stay: q }] : [])] }] });
  pollNow(); renderAll();
}
async function openThread(id) {
  S.forceScroll = true; S.draftThread = false;
  S.threadId = id; S.thread = null; const t = threadOf(id); if (t && t.projectId) S.projectId = t.projectId;
  go('chat'); await loadThread(); $('input').focus();
}
async function loadThread() {
  if (!S.threadId) return;
  try { S.thread = (await api('GET', '/api/threads/get?id=' + encodeURIComponent(S.threadId))).thread; } catch { S.thread = null; S.threadId = null; }
  if (S.view === 'chat') { renderHead(); renderMsgs(); }
}
function renderThreadAsk() {
  const th = S.threadId ? S.thread : null; const el = $('ask');
  if (!th || th.status !== 'waiting' || !th.pending) { if (el.dataset.thr) { el.hidden = true; delete el.dataset.thr; } return; }
  el.hidden = false; el.dataset.thr = th.id;
  el.innerHTML = `<b>${esc(th.pending.title)}${th.pending.paid ? ' (tốn phí)' : ''}</b><code>${esc(th.pending.name)} ${esc(JSON.stringify(th.pending.input || {}))}</code><div class="row"><button class="cta sm" data-d="ok">Cho phép</button><button class="ghost sm" data-d="no">Từ chối</button></div>`;
  el.querySelectorAll('button').forEach((b) => { b.onclick = async () => { el.hidden = true; delete el.dataset.thr; await api('POST', '/api/threads/decide', { id: th.id, decision: b.dataset.d }).catch((e) => alert(e.message)); loadThread(); pollNow(); }; });
}
async function sendThread(q) {
  const th = S.thread; if (!q || !th) return;
  $('input').value = ''; autosize(); closeSlash(); S.forceScroll = true; // luồng đang chạy: tin vào hộp thư, AI đọc ở bước kế tiếp
  try { await api('POST', '/api/threads/message', { id: th.id, text: q, mode: S.mode }); } catch (e) { alert(e.message); return; }
  await pollNow(); loadThread();
}
$('thrStop').onclick = async () => { if (!S.threadId) return; await api('POST', '/api/threads/stop', { id: S.threadId }).catch(() => {}); await pollNow(); loadThread(); };
$('thrBack').onclick = () => { const t = S.thread || threadOf(S.threadId); const parent = t && t.parentId && S.chats.find((c) => c.id === t.parentId); if (parent) openChat(parent.id); else { const m = S.chats.find((c) => c.id === MAIN_ID); m ? openChat(m.id) : newChat(t ? t.projectId : null); } };
// Báo cáo từ luồng gom về khung chính: luồng không có cuộc trò chuyện cha (việc định kỳ) thì về "📌 Khung chính".
const MAIN_ID = 'main';
let polling = false, lastSig = '';
async function pollNow() {
  if (polling) return; polling = true;
  try {
    const st = await api('GET', '/api/threads/state');
    S.threads = st.threads || [];
    const sig = S.threads.map((t) => t.id + t.status + t.updatedAt).join('|');
    const reps = st.reports || [];
    if (reps.length) {
      for (const r of reps) {
        let chat = r.parentId && S.chats.find((c) => c.id === r.parentId);
        if (!chat) { chat = S.chats.find((c) => c.id === MAIN_ID) || { id: MAIN_ID, title: '📌 Khung chính', pinned: true, updatedAt: Date.now(), projectId: null, messages: [] }; }
        const msg = { role: 'assistant', content: [{ type: 'text', text: r.text, report: { threadId: r.threadId, status: r.status } }] };
        const lastM = chat.messages[chat.messages.length - 1];
        const msgs = lastM && lastM.role === 'assistant' ? [...chat.messages.slice(0, -1), { ...lastM, content: [...lastM.content, ...msg.content] }] : [...chat.messages, msg];
        const nc = { ...chat, updatedAt: Date.now(), messages: r.parentId && chat.id === r.parentId && S.busy && S.currentId === chat.id ? chat.messages : msgs };
        if (nc.messages === chat.messages) continue; // khung đang trả lời: để lần sau
        S.chats = [nc, ...S.chats.filter((x) => x.id !== nc.id)]; persist(nc.id);
      }
      await api('POST', '/api/threads/ack', { ids: reps.filter((r) => !(r.parentId && S.busy && S.currentId === r.parentId)).map((r) => r.id) }).catch(() => {});
      notify(reps[reps.length - 1].text);
    }
    if (sig !== lastSig || reps.length) { lastSig = sig; renderList(); if (S.view === 'chat') { if (S.threadId) await loadThread(); else if (!S.busy) renderMsgs(); } }
  } catch {} finally { polling = false; }
}
function notify(text) { if (document.hidden && 'Notification' in window && Notification.permission === 'granted') { try { new Notification('Socin Studio', { body: text.slice(0, 160) }); } catch {} } }
setInterval(() => { const active = S.threads.some((t) => t.status === 'working' || t.status === 'waiting'); if (active || Date.now() % 10000 < 2600) pollNow(); }, 2500);
const PH0 = $('input').placeholder;
function setBusy() { $('input').placeholder = S.busy ? 'Nhắn tiếp: tin xếp hàng, hoặc tự vào đúng luồng nếu nói về việc của luồng' : PH0; const b = $('send'); b.innerHTML = S.busy ? STOP_ICON : SEND_ICON; b.className = S.busy ? 'busy' : ''; b.title = S.busy ? 'Dừng (Esc)' : 'Gửi (Enter)'; b.setAttribute('aria-label', S.busy ? 'Dừng' : 'Gửi'); }
setBusy();
$('send').onclick = () => { if (S.busy) { abort = true; if (S.ctl) S.ctl.abort(); if (answer) { const f = answer; answer = null; $('ask').hidden = true; f('deny'); } } else send(); };
async function retry() {
  const c = current(); if (!c || S.busy) return;
  let i = c.messages.length - 1;
  while (i >= 0 && !(c.messages[i].role === 'user' && c.messages[i].content.some((b) => b.type === 'text'))) i--;
  if (i < 0) return;
  // câu trả lời cũ giữ thành phiên bản trước (‹ 1/2 › dưới câu hỏi)
  const q = A.textOf(c.messages[i]); const imgs = imagesOf(c.messages[i]);
  putChat({ ...CC.fork(c, i, []), updatedAt: Date.now() }); await send(q, { stay: true, images: imgs, keepInput: true });
}

// ---------- ô nhập, lệnh "/" ----------
const input = $('input');
function autosize() { input.style.height = 'auto'; input.style.height = Math.min(220, input.scrollHeight) + 'px'; }
let slashSel = 0, slashHits = [];
function groupOf(t) { return /^mcp_/.test(t.name) ? (t.title || '').split(':')[0] : t.plugin === 'socin' ? 'Socin' : 'S Hub'; }
function openSlash() {
  const am = /^@([^\n]*)$/.exec(input.value); if (am && !/\s{2}|:/.test(am[1])) return openMention(am[1]);
  const m = /^\/([\w-]*)$/.exec(input.value.trim()); if (!m) return closeSlash();
  const q = A.norm(m[1]);
  slashHits = S.tools.filter((t) => !q || A.norm(t.name + ' ' + t.title).includes(q)).slice(0, 40);
  if (!slashHits.length) return closeSlash();
  slashSel = Math.min(slashSel, slashHits.length - 1);
  let g = ''; let html = '';
  slashHits.forEach((t, i) => { const gg = groupOf(t); if (gg !== g) { g = gg; html += `<li class="grp">${esc(g)}</li>`; } html += `<li data-i="${i}" class="${i === slashSel ? 'on' : ''}"><code>/${esc(t.name)}</code><span>${esc(t.title || '')}</span>${A.needsAsk(t.access) ? `<span class="acc ${t.access}">hỏi trước</span>` : ''}</li>`; });
  $('slash').innerHTML = html; $('slash').hidden = false;
  $('slash').querySelectorAll('li[data-i]').forEach((li) => { li.onmousedown = (e) => { e.preventDefault(); pickSlash(+li.dataset.i); }; });
}
function openMention(qs) {
  const q = A.norm(qs.trim());
  const list = (S.agents || []).filter((a) => !q || A.norm(a.name).includes(q) || q.startsWith(A.norm(a.name)));
  if (list.some((a) => q.startsWith(A.norm(a.name) + ' '))) return closeSlash();
  slashHits = list.map((a) => ({ agent: a })).concat([{ create: true }]).slice(0, 20);
  slashSel = Math.min(slashSel, slashHits.length - 1);
  $('slash').innerHTML = '<li class="grp">Agent</li>' + slashHits.map((h, i) => h.create ? `<li data-i="${i}" class="${i === slashSel ? 'on' : ''}"><code>＋</code><span>Tạo agent mới bằng lời…</span></li>` : `<li data-i="${i}" class="${i === slashSel ? 'on' : ''}"><code>${esc(h.agent.icon)} @${esc(h.agent.name)}</code><span>${esc((h.agent.role || '').slice(0, 70))}</span></li>`).join('');
  $('slash').hidden = false;
  $('slash').querySelectorAll('li[data-i]').forEach((li) => { li.onmousedown = (e) => { e.preventDefault(); pickSlash(+li.dataset.i); }; });
}
function closeSlash() { $('slash').hidden = true; slashHits = []; }
function pickSlash(i) { const t = slashHits[i]; if (!t) return;
  if (t.create) { input.value = 'Tạo agent '; closeSlash(); input.focus(); autosize(); return; }
  if (t.agent) { input.value = '@' + t.agent.name + ' '; closeSlash(); input.focus(); autosize(); return; } input.value = '/' + t.name + ' '; closeSlash(); input.focus(); autosize(); }
input.addEventListener('input', () => { autosize(); slashSel = 0; openSlash(); });
input.addEventListener('keydown', (e) => {
  if (!$('slash').hidden) {
    if (e.key === 'ArrowDown') { slashSel = Math.min(slashSel + 1, slashHits.length - 1); openSlash(); e.preventDefault(); return; }
    if (e.key === 'ArrowUp') { slashSel = Math.max(slashSel - 1, 0); openSlash(); e.preventDefault(); return; }
    if (e.key === 'Tab' || (e.key === 'Enter' && !e.shiftKey)) { pickSlash(slashSel); e.preventDefault(); return; }
    if (e.key === 'Escape') { closeSlash(); return; }
  }
  if (e.key === 'Escape' && S.busy) { $('send').click(); return; }
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); send(); }
});
input.addEventListener('paste', (e) => { for (const it of e.clipboardData?.items || []) if (it.type.startsWith('image/')) { addImage(it.getAsFile()); e.preventDefault(); } });
$('file').onchange = (e) => { for (const f of e.target.files) addImage(f); e.target.value = ''; };
function addImage(f) {
  if (!f || f.size > 8e6) return;
  const r = new FileReader();
  r.onload = () => { const img = new Image(); img.onload = () => { const k = Math.min(1, 1280 / Math.max(img.width, img.height)); const c = document.createElement('canvas'); c.width = img.width * k; c.height = img.height * k; c.getContext('2d').drawImage(img, 0, 0, c.width, c.height); S.images.push(c.toDataURL('image/jpeg', 0.85)); renderThumbs(); }; img.src = r.result; };
  r.readAsDataURL(f);
}
function renderThumbs() { $('thumbs').innerHTML = S.images.map((u, i) => `<span><img src="${u}" alt=""><b data-i="${i}">✕</b></span>`).join(''); $('thumbs').querySelectorAll('b').forEach((b) => { b.onclick = () => { S.images.splice(+b.dataset.i, 1); renderThumbs(); }; }); }
$('mode').value = S.mode;
$('mode').onchange = (e) => { S.mode = e.target.value; store.set('sc.mode', S.mode); };

// bảng lệnh
$('toolsBtn').onclick = () => { if (!$('toolPop').hidden) { $('toolPop').hidden = true; return; } $('modelPop').hidden = true; renderToolPop(''); };
function renderToolPop(q) {
  const k = A.norm(q); const groups = {};
  for (const t of S.tools) if (!k || A.norm(t.name + ' ' + t.title + ' ' + t.description).includes(k)) (groups[groupOf(t)] = groups[groupOf(t)] || []).push(t);
  const pol = S.policies || {}; const nPol = Object.keys(pol).length;
  const sel = (t) => { const v = pol[t.name] || 'ask'; const opts = A.canAlways(t) ? ['ask', 'always', 'deny'] : ['ask', 'deny'];
    return `<select class="pol ${v}" data-n="${esc(t.name)}" title="Chế độ duyệt lệnh này">${opts.map((o) => `<option value="${o}"${o === v ? ' selected' : ''}>${o === 'ask' && !A.needsAsk(t.access) ? 'Cho chạy' : A.POLICIES[o]}</option>`).join('')}</select>`; };
  $('toolPop').hidden = false;
  $('toolPop').innerHTML = `<input id="tpq" placeholder="Tìm lệnh (${S.tools.length})" value="${esc(q)}">${S.policyErr ? `<p class="err sm">${esc(S.policyErr)}</p>` : ''}${Object.entries(groups).map(([g, ts]) => `<h4>${esc(g)}</h4>${ts.map((t) => `<div class="it${pol[t.name] === 'deny' ? ' off' : ''}" data-n="${esc(t.name)}"><code>/${esc(t.name)}</code><span class="mut">${esc(t.title || '')}</span>${A.needsAsk(t.access) ? `<span class="acc ${t.access}">${t.access === 'paid' ? 'tốn phí' : 'lớn'}</span>` : ''}${sel(t)}</div>`).join('')}`).join('') || '<p class="mut">Không có lệnh</p>'}<p class="mut sm">Ô bên phải mỗi lệnh: <b>Hỏi mỗi lần</b>, <b>Luôn cho phép</b> (lưu ở máy) hoặc <b>Chặn</b>. Lệnh tốn phí luôn hỏi.${nPol ? ` <a href="#" id="polReset">Đặt lại ${nPol} lệnh về mặc định</a>` : ''} Thêm lệnh bằng cách cài plugin ở mục Plugin &amp; kết nối.</p>`;
  S.policyErr = '';
  const qi = $('tpq'); qi.oninput = () => { renderToolPop(qi.value); const n = $('tpq'); n.focus(); n.setSelectionRange(n.value.length, n.value.length); };
  $('toolPop').querySelectorAll('.it').forEach((el) => { el.onclick = (e) => { if (e.target.closest('select')) return; input.value = '/' + el.dataset.n + ' '; $('toolPop').hidden = true; input.focus(); autosize(); }; });
  $('toolPop').querySelectorAll('select.pol').forEach((el) => { el.onclick = (e) => e.stopPropagation(); el.onchange = async () => { await setPolicy(el.dataset.n, el.value); renderToolPop($('tpq').value); }; });
  const rs = $('polReset'); if (rs) rs.onclick = async (e) => { e.preventDefault(); try { S.policies = (await api('POST', '/api/ai/policy', { reset: true })).policies || {}; } catch (er) { S.policyErr = er.message; } renderToolPop($('tpq').value); };
}

// ---------- nút Model ----------
function renderModelBtn() { const m = S.llm ? S.llm.config.mode : 'auto'; $('modelBtn').textContent = 'Model: ' + MODE_LABEL[m]; }
$('modelBtn').onclick = async () => { if (!$('modelPop').hidden) { $('modelPop').hidden = true; return; } $('toolPop').hidden = true; await refreshLlm(); S.web = await api('GET', '/api/ai/websearch').catch(() => null); renderModelPop(); };
let pollT = null;
/** Máy này (hồ sơ theo RAM), ngữ cảnh, địa chỉ Ollama (máy khác qua Tailscale), model gõ tay. */
function machineBox(l) {
  const m = l.machine; if (!m) return '';
  const ctx = l.config.numCtx || 0; const k = (n) => Math.round(n / 1024) + 'K';
  return `<h4>Máy này</h4><div class="sm">${m.ramGb} GB RAM · ${esc(m.profile.label)} · ngữ cảnh ${k(m.numCtx)} · tối đa ${m.toolsMax} lệnh${m.profile.id === 'big' ? ` · gợi ý thợ code <b>${esc(m.profile.worker)}</b>, thư ký <b>${esc(m.profile.clerk)}</b>` : ''}</div>
    <div class="row sm"><label>Ngữ cảnh <select id="llmCtx"><option value="0" ${!ctx ? 'selected' : ''}>Theo máy (${k(m.profile.numCtx)})</option>${(A.CTX_CHOICES || []).map((n) => `<option value="${n}" ${ctx === n ? 'selected' : ''}>${k(n)}</option>`).join('')}</select></label></div>
    <div class="row sm"><input id="llmModelIn" placeholder="Model khác (tên trong ollama list)" value="${A.LOCAL_MODELS.some((x) => x.id === l.config.model) ? '' : esc(l.config.model)}" style="flex:1;min-width:150px;padding:5px 8px;font-size:12.5px"><button class="ghost sm" id="llmModelSave">Dùng</button></div>
    <div class="row sm"><input id="llmUrl" value="${esc(l.config.url || '')}" placeholder="http://127.0.0.1:11434" style="flex:1;min-width:150px;padding:5px 8px;font-size:12.5px"><button class="ghost sm" id="llmUrlSave">Lưu địa chỉ</button></div>
    <div class="sm mut">${l.remote ? '⚠ Đang dùng Ollama ở máy khác: câu hỏi và mã gửi tới máy đó. Chỉ dùng trong mạng riêng (Tailscale).' : 'Ollama ở máy khác (vd Mac Studio qua Tailscale): nhập http://tên-máy:11434, máy đó chạy Ollama với OLLAMA_HOST=0.0.0.0.'}</div>`;
}
function renderModelPop() {
  const l = S.llm; const pop = $('modelPop'); pop.hidden = false;
  if (!l) { pop.innerHTML = '<p class="mut">Không đọc được trạng thái model.</p>'; return; }
  const ai = S.account.ai;
  const cur = A.LOCAL_MODELS.find((m) => m.id === l.config.model) || { label: l.config.model, sizeGb: '?', ramGb: '?' };
  const socinLine = !S.account.linked ? 'Chưa đăng nhập Socin.' : ai ? (ai.enabled ? `${esc(ai.provider_label || ai.provider)} · ${esc(ai.model)} (khoá trong admin Socin)` : 'Doanh nghiệp chưa bật AI: admin cài ở Socin → Cài đặt → AI.') : 'Không đọc được AI của Socin.';
  let local;
  if (l.pulling) local = `<div>Đang tải ${esc(l.pulling.model)}: ${l.pulling.percent}% <span class="mut sm">${esc(l.pulling.text)}</span></div><div class="bar"><i style="width:${l.pulling.percent}%"></i></div>`;
  else if (l.installing && l.installing.running) local = `<div>Đang cài Ollama… <span class="mut sm">${esc(l.installing.text || '')}</span></div>`;
  else if (!l.installed) local = `<div class="mut">Chưa có Ollama trên máy. ${l.brew ? 'S Hub cài bằng Homebrew.' : 'Chưa có Homebrew: S Hub mở trang tải Ollama.'}</div><div class="row"><button class="cta sm" id="llmInstall">Cài Ollama</button><button class="ghost sm" id="llmRecheck">Kiểm tra lại</button></div>`;
  else if (!l.running) local = `<div class="mut">Ollama đã cài nhưng chưa chạy.</div><div class="row"><button class="cta sm" id="llmStart">Khởi động Ollama</button></div>`;
  else if (!l.ready) local = `<div>Chưa có model ${esc(cur.label)} trên máy. Tải khoảng ${cur.sizeGb} GB, khi chạy dùng chừng ${cur.ramGb} GB RAM. Ollama dùng chung với S Draw nên model đã tải ở đó dùng luôn được.</div><div class="row"><button class="cta sm" id="llmPull">Đồng ý tải ${esc(cur.label)}</button></div>`;
  else local = `<div><span class="tag ok">Sẵn sàng</span> ${esc(cur.label)} chạy trên máy, không cần mạng.</div>`;
  pop.innerHTML = `<h4>Chế độ</h4><div class="modes">${['auto', 'socin', 'local'].map((m) => `<div class="opt ${l.config.mode === m ? 'on' : ''}" data-m="${m}"><b>${MODE_LABEL[m]}</b><span>${m === 'auto' ? 'AI Socin khi có mạng, mất mạng dùng model trên máy' : m === 'socin' ? 'Chỉ dùng AI của Socin' : 'Chỉ chạy trên máy, không gửi lên mạng'}</span></div>`).join('')}</div>
    <h4>AI Socin</h4><div class="sm">${socinLine}${!S.account.linked ? ' <a href="#" id="llmLogin">Đăng nhập</a>' : ''}</div>
    <h4>Model trên máy (Ollama)</h4>
    <div class="modes" style="grid-template-columns:1fr 1fr">${A.LOCAL_MODELS.map((m) => `<div class="opt ${l.config.model === m.id ? 'on' : ''}" data-model="${esc(m.id)}"><b>${esc(m.label)}${m.recommended ? ' · đề xuất' : ''}${l.models.some((x) => x === m.id || x === m.id + ':latest') ? ' ✓' : ''}</b><span>${m.sizeGb} GB tải · ~${m.ramGb} GB RAM. ${esc(m.note)}</span></div>`).join('')}</div>
    ${local}${l.installing && !l.installing.running && l.installing.text ? `<div class="sm ${l.installing.ok ? '' : 'err'}">${esc(l.installing.text)}</div>` : ''}
    ${machineBox(l)}
    ${webHtml()}
    <h4>Lễ tân</h4><div id="intakeBox" class="sm mut">Đang đọc…</div>`;
  renderIntakeBox();
  pop.querySelectorAll('[data-m]').forEach((el) => { el.onclick = async () => { S.llm = await api('POST', '/api/ai/llm/config', { mode: el.dataset.m }); renderModelBtn(); renderModelPop(); }; });
  pop.querySelectorAll('[data-model]').forEach((el) => { el.onclick = async () => { S.llm = await api('POST', '/api/ai/llm/config', { model: el.dataset.model }); renderModelPop(); }; });
  const saveMachine = async (patch) => { S.llm = await api('POST', '/api/ai/llm/config', patch).catch((er) => { alert(er.message); return S.llm; }); renderModelPop(); };
  const mc = $('llmCtx'); if (mc) mc.onchange = () => saveMachine({ numCtx: Number(mc.value) });
  const mu = $('llmUrlSave'); if (mu) mu.onclick = () => saveMachine({ url: $('llmUrl').value.trim() || 'http://127.0.0.1:11434' });
  const mm = $('llmModelSave'); if (mm) mm.onclick = () => { const v = $('llmModelIn').value.trim(); if (v) saveMachine({ model: v }); };
  const bind = (id, fn) => { const el = $(id); if (el) el.onclick = fn; };
  bindWeb();
  bind('llmLogin', (e) => { e.preventDefault(); openLogin(); });
  bind('llmInstall', async () => { S.llm = await api('POST', '/api/ai/llm/install'); renderModelPop(); poll(); });
  bind('llmRecheck', async () => { await refreshLlm(); renderModelPop(); });
  bind('llmStart', async (e) => { e.target.textContent = 'Đang khởi động…'; S.llm = await api('POST', '/api/ai/llm/start').catch((er) => { alert(er.message); return S.llm; }); renderModelPop(); });
  bind('llmPull', async () => { S.llm = await api('POST', '/api/ai/llm/pull', { model: l.config.model }).catch((er) => { alert(er.message); return S.llm; }); renderModelPop(); poll(); });
}
/** Lễ tân: bật/tắt, cho model trên máy làm việc dễ, model nào đang làm lễ tân, thống kê phiếu. */
async function renderIntakeBox() {
  const el = $('intakeBox'); if (!el) return;
  let d; try { d = await api('GET', '/api/intake'); } catch (e) { el.textContent = e.message; return; }
  const c = d.config; const st = d.stats || {}; const T = { device: 'trên máy', socin: 'AI Socin', agent: 'agent', thread: 'luồng riêng', none: 'chưa có AI' };
  el.className = 'sm';
  el.innerHTML = `<label class="row"><input type="checkbox" id="itOn" ${c.on ? 'checked' : ''}> Model trên máy đọc tin trước, phân loại rồi giao cho AI phù hợp</label>
    <label class="row"><input type="checkbox" id="itEasy" ${c.localEasy ? 'checked' : ''}> Việc dễ (chào hỏi, tóm tắt, dịch, viết lại) để model trên máy làm, đỡ token Claude</label>
    <label class="row"><input type="checkbox" id="itThr" ${c.autoThread ? 'checked' : ''}> Việc lớn hoặc nhiều việc độc lập: tự mở luồng riêng chạy song song (tối đa 3 luồng chạy cùng lúc)</label>
    <div class="mut">Model lễ tân: ${d.model ? `<b>${esc(d.model)}</b> (${esc(d.why)})` : 'chưa có, đang phân loại bằng luật từ khoá'}. Câu hỏi cần kiến thức hay suy luận luôn giao Claude.</div>
    ${st.total ? `<div class="mut">${st.total} phiếu gần đây: ${Object.entries(st.byTarget).map(([k, v]) => `${esc(T[k] || k)} ${v}`).join(' · ')}${st.byModel ? ` · trung bình ${st.avgMs} ms/phiếu` : ''}</div>` : ''}`;
  const save = async (patch) => { await api('POST', '/api/intake/config', patch).catch((er) => alert(er.message)); renderIntakeBox(); };
  $('itOn').onchange = (e) => save({ on: e.target.checked });
  $('itEasy').onchange = (e) => save({ localEasy: e.target.checked });
  $('itThr').onchange = (e) => save({ autoThread: e.target.checked });
}
// Tìm web: AI tự gọi web_search khi cần. Nguồn Tự động = máy chủ Socin (nếu admin đã bật) rồi tới tìm ngay trên máy (mặc định DuckDuckGo, không cần khoá).
const WEB_SRC = { auto: 'Tự động', socin: 'Chỉ qua Socin', device: 'Chỉ trên máy' };
function webHtml() {
  const w = S.web; if (!w) return '';
  const p = (w.providers || []).find((x) => x.id === w.provider) || {};
  const socinLine = !w.linked ? 'chưa đăng nhập Socin' : !w.socin ? 'không đọc được trạng thái máy chủ' : w.socin.enabled ? `máy chủ Socin đã bật (${esc(w.socin.provider || '')})` : 'admin Socin chưa bật tìm web';
  return `<h4>Tìm web</h4><div class="sm mut">AI tự tìm trên web khi câu hỏi cần thông tin mới, không cần bật từng lần. Hiện tại: ${socinLine}.</div>
    <div class="modes">${Object.entries(WEB_SRC).map(([k, v]) => `<div class="opt ${w.source === k ? 'on' : ''}" data-ws="${k}"><b>${v}</b><span>${k === 'auto' ? 'Socin trước, không được thì tìm trên máy' : k === 'socin' ? 'Dùng khoá tìm web của admin Socin' : 'Không qua máy chủ Socin'}</span></div>`).join('')}</div>
    <label class="sm">Nguồn tìm trên máy <select id="wsProv">${(w.providers || []).map((x) => `<option value="${esc(x.id)}" ${x.id === w.provider ? 'selected' : ''}>${esc(x.label)}</option>`).join('')}</select></label>
    <div class="sm mut">${esc(p.help || '')}</div>
    ${p.needsKey ? `<div class="row"><input id="wsKey" type="password" autocomplete="off" placeholder="${w.has_key ? 'Đã lưu khoá (nhập để thay)' : 'Dán khoá API'}" style="flex:1"><button class="ghost sm" id="wsSaveKey">Lưu khoá</button></div>` : ''}
    ${p.needsUrl ? `<div class="row"><input id="wsUrl" placeholder="http://127.0.0.1:8888" value="${esc(w.url || '')}" style="flex:1"><button class="ghost sm" id="wsSaveUrl">Lưu</button></div>` : ''}
    <div class="row"><button class="ghost sm" id="wsTest">Thử tìm</button><span class="sm" id="wsMsg">${w.ready ? '' : '<span class="err">Nguồn trên máy chưa đủ cài đặt.</span>'}</span></div>`;
}
function bindWeb() {
  const save = async (b) => { try { S.web = { ...S.web, ...(await api('POST', '/api/ai/websearch', b)) }; } catch (e) { alert(e.message); } renderModelPop(); };
  $('modelPop').querySelectorAll('[data-ws]').forEach((el) => { el.onclick = () => save({ source: el.dataset.ws }); });
  const pv = $('wsProv'); if (pv) pv.onchange = () => save({ provider: pv.value });
  const sk = $('wsSaveKey'); if (sk) sk.onclick = () => { const v = $('wsKey').value.trim(); if (v) save({ key: v }); };
  const su = $('wsSaveUrl'); if (su) su.onclick = () => save({ url: $('wsUrl').value.trim() });
  const t = $('wsTest'); if (t) t.onclick = async () => { t.disabled = true; $('wsMsg').textContent = 'Đang tìm…'; try { const r = await api('POST', '/api/ai/websearch/test', { q: 'Socin' }); $('wsMsg').innerHTML = r.ok ? `✓ ${r.sources.length} kết quả: ${r.sources.slice(0, 2).map((x) => esc(x.site)).join(', ')}` : `<span class="err">${esc(r.text)}</span>`; } catch (e) { $('wsMsg').innerHTML = `<span class="err">${esc(e.message)}</span>`; } t.disabled = false; };
}
function poll() { clearInterval(pollT); pollT = setInterval(async () => { await refreshLlm(); if (!$('modelPop').hidden) renderModelPop(); if (!S.llm || (!S.llm.pulling && !(S.llm.installing && S.llm.installing.running))) clearInterval(pollT); }, 1500); }
document.addEventListener('mousedown', (e) => { if (!e.target.closest('#modelPop,#modelBtn')) $('modelPop').hidden = true; if (!e.target.closest('#toolPop,#toolsBtn')) $('toolPop').hidden = true; });

// ---------- dự án, artifact, định kỳ (projui.js) ----------
function side(title, wide) {
  $('side').hidden = false; $('side').classList.toggle('narrow', !wide); $('side').classList.toggle('wide', !!wide);
  $('sideTitle').textContent = title; $('sideFrame').hidden = true; $('sideFrame').src = 'about:blank'; $('sideFull').hidden = true; $('sideBody').hidden = false;
  return $('sideBody');
}
const closeSide = () => { $('side').hidden = true; };
// Khối mã HTML / SVG / Mermaid / React trong câu trả lời: xem trước ở khung bên (cách ly), lưu thành artifact, sao chép.
document.addEventListener('click', async (e) => {
  const btn = e.target.closest && e.target.closest('[data-pv]'); if (!btn) return;
  const box = btn.closest('.pvcode'); if (!box) return;
  const kind = box.dataset.kind; const code = box.querySelector('code').textContent;
  if (btn.dataset.pv === 'copy') { navigator.clipboard?.writeText(code); btn.textContent = 'Đã chép'; return; }
  if (btn.dataset.pv === 'view') {
    const sd = side((UI.KIND_ICON[kind] || '🌐') + ' ' + ArtView.titleFor(kind, code), true);
    sd.innerHTML = `<div class="arthead"><span class="mut sm">${esc(ArtView.KINDS[kind])} · xem trước, chưa lưu</span><span class="flex"></span><button class="ghost sm" id="pvSave">Lưu thành artifact</button></div><div class="artbody" id="pvBody"></div>`;
    $('pvBody').append(UI.previewFrame(kind, code));
    $('pvSave').onclick = () => saveBlock(kind, code, $('pvSave'));
    return;
  }
  if (btn.dataset.pv === 'save') saveBlock(kind, code, btn);
});
async function saveBlock(kind, code, btn) {
  const c = current(); const pid = (c && c.projectId) || S.projectId || '';
  btn.disabled = true;
  try {
    const r = await api('POST', '/api/proj/artifact/create', { projectId: pid, title: ArtView.titleFor(kind, code), content: code, kind, lang: kind === 'react' ? 'jsx' : '', chatId: c ? c.id : '' });
    btn.textContent = 'Đã lưu'; refreshProjects(); UI.openArtifact(pid || r.artifact.projectId || '', r.artifact.id);
  } catch (er) { btn.disabled = false; btn.textContent = 'Lỗi: ' + er.message.slice(0, 60); }
}
UI.init({ api, esc, md, S, go, newChat, openChat, openThread, send: (t) => send(t), saveProjects, refreshProjects, persist, budget, pollNow, side, closeSide, head: setHead });
$('artBtn').onclick = async () => {
  const c = current(); const pid = (c ? c.projectId : S.projectId) || '';
  const list = (await api('GET', `/api/proj/artifacts?project=${encodeURIComponent(pid)}`).catch(() => ({ artifacts: [] }))).artifacts.filter((a) => pid || !c || a.chatId === c.id);
  const sd = side('Artifacts' + (project(pid) ? ' · ' + project(pid).name : ''));
  sd.innerHTML = list.map((a) => `<div class="artcard" data-art='${esc(JSON.stringify({ projectId: pid, id: a.id }))}'><span class="ic">${UI.KIND_ICON[a.kind] || '📄'}</span><span><b>${esc(a.title)}</b><small>${esc(PC.ART_KINDS[a.kind])} · v${a.version} · ${UI.ago(a.at)}</small></span></div>`).join('') || '<p class="mut">Chưa có artifact. Nhờ trợ lý soạn tài liệu, trang HTML, mã… sản phẩm hiện ở đây, có phiên bản.</p>';
  sd.querySelectorAll('[data-art]').forEach((el) => { el.onclick = () => { const o = JSON.parse(el.dataset.art); UI.openArtifact(o.projectId, o.id); }; });
};

// ---------- plugin & kết nối ----------
// Điều khiển ứng dụng máy tính (agent-desktop): tuỳ chọn, mặc định tắt, mỗi thao tác hỏi người dùng.
function desktopBox(d) {
  const perm = d.permissions && d.permissions.accessibility ? d.permissions.accessibility.state : '';
  const permTxt = { granted: 'đã cấp quyền Trợ năng', denied: 'chưa cấp quyền Trợ năng', not_required: 'không cần cấp quyền' }[perm] || (perm ? 'quyền: ' + perm : '');
  return `<h2>Điều khiển ứng dụng máy tính</h2>
    <div class="box form">
      <div class="row"><div style="flex:1"><b>🖥 Cho Socin AI đọc và thao tác ứng dụng trên máy</b><div class="mut sm">Finder, Excel, phần mềm kế toán... qua cây trợ năng của hệ điều hành (agent-desktop của Vercel Labs, Apache-2.0, chạy offline, không chụp màn hình). Đọc thì chạy ngay; mỗi lần bấm, gõ, nhấn phím, mở ứng dụng đều hỏi bạn. Không điều khiển Facebook, trình duyệt (dùng tiện ích trình duyệt Socin), trình quản lý mật khẩu; không gõ mật khẩu, OTP.</div></div>
        <span class="tag ${d.enabled ? 'ok' : ''}">${d.enabled ? 'Đang bật' : 'Đang tắt'}</span><button class="${d.enabled ? 'ghost' : 'cta'}" id="dkTog" ${d.installed || d.enabled ? '' : 'disabled title="Cài agent-desktop trước"'}>${d.enabled ? 'Tắt' : 'Bật'}</button></div>
      <div class="row sm"><span style="flex:1">${d.installed ? `✓ agent-desktop ${esc(d.version || '')} · <span class="mut">${esc(d.bin)}</span>${permTxt ? ` · <span class="${perm === 'denied' ? 'err' : ''}">${esc(permTxt)}</span>` : ''}` : d.installing ? 'Đang cài agent-desktop…' : 'Chưa cài agent-desktop trên máy này.'}${d.error ? ` · <span class="err">${esc(d.error)}</span>` : ''}</span>
        ${d.installed ? (perm && perm !== 'granted' && perm !== 'not_required' ? '<button class="ghost sm" id="dkPerm">Cấp quyền</button>' : '') : '<button class="cta sm" id="dkInst">Cài agent-desktop</button>'}</div>
      <div class="sm mut" id="dkRes">${d.platform === 'darwin' && d.installed ? 'macOS: cần cấp quyền Trợ năng (Accessibility) cho Socin Studio trong Cài đặt hệ thống → Quyền riêng tư & Bảo mật.' : ''}</div>
      ${d.log && d.log.length ? `<div class="sm mut">Gần đây: ${d.log.slice(0, 8).map((l) => `${esc(l.text || l.tool)} ${l.ok ? '✓' : '✗'}`).join(' · ')}</div>` : ''}
    </div>`;
}
function bindDesktop(el) {
  const res = (t, err) => { const o = el.querySelector('#dkRes'); if (o) o.innerHTML = err ? `<span class="err">${esc(t)}</span>` : esc(t); };
  const tog = el.querySelector('#dkTog'); if (tog) tog.onclick = async () => { try { await api('POST', '/api/desktop/toggle', { enabled: tog.textContent.trim() === 'Bật' }); await loadTools(); renderPlugins(); } catch (e) { res(e.message, true); } };
  const inst = el.querySelector('#dkInst'); if (inst) inst.onclick = async () => { inst.disabled = true; res('Đang cài agent-desktop (npm, khoảng 1 phút)…'); try { await api('POST', '/api/desktop/install', {}); renderPlugins(); } catch (e) { inst.disabled = false; res(e.message, true); } };
  const perm = el.querySelector('#dkPerm'); if (perm) perm.onclick = async () => { const r = await api('POST', '/api/desktop/permissions', {}).catch((e) => ({ error: e.message })); res(r.error ? r.error : 'Đã mở Cài đặt hệ thống. Cấp quyền xong mở lại Thư viện để kiểm tra.', !!r.error); };
}
/** Plugin trên máy (plugins/<id>/socin-plugin.json): lệnh cất trong thư viện, AI gọi khi cần; tắt thì AI không thấy. */
function libHtml(lib) {
  const list = (lib && lib.plugins) || []; if (!list.length) return '';
  const cats = lib.cats || {};
  const st = (p) => !p.enabled ? '<span class="tag">Đã tắt</span>' : p.active ? '<span class="tag ok">Đang dùng</span>' : '<span class="tag">Cất trong thư viện</span>';
  return `<h2>Plugin trên máy <span class="mut sm">${list.filter((p) => p.enabled).length}/${list.length} đang bật</span></h2>
    <p class="mut sm" style="margin:-4px 0 10px">Lệnh của plugin không gửi sẵn cho AI mỗi lượt (bớt token). Khi cần, AI tìm trong thư viện rồi gọi; rảnh ${list[0].run.idleMinutes} phút thì cất lại. Tắt plugin thì AI không thấy, không gọi được.</p>
    <div class="cards">${list.map((p) => `<div class="pcard"><div class="hd"><span class="ic">${esc(p.icon)}</span><b>${esc(p.name)}</b><span class="mut sm">v${esc(p.version)}</span></div><p>${esc(p.description)}</p>
      <div class="ft">${st(p)}<span class="tag">${esc(cats[p.category] || p.category)}</span><span class="tag" title="${esc(p.tools.join(', '))}">${p.available ? p.available + ' lệnh' : 'Chưa sẵn sàng'}</span>${p.source === 'user' ? '<span class="tag">Tự cài</span>' : ''}</div>
      ${p.needs.length ? `<p class="mut sm">Cần: ${esc(p.needs.join(' · '))}</p>` : ''}
      <div class="ft"><button class="${p.enabled ? 'ghost' : 'cta'} sm" data-libtog="${esc(p.id)}" data-on="${p.enabled ? 0 : 1}">${p.enabled ? 'Tắt' : 'Bật'}</button>${p.ui ? `<a class="sm" href="${esc(p.ui)}">Mở màn hình</a>` : ''}</div></div>`).join('')}</div>`;
}
/** Mẫu cấu hình HTTP cho cổng MCP: Cursor/Windsurf dùng mcpServers + url; VS Code dùng servers + type "http". token '' = che. */
function gwHttp(gw, kind, token) {
  const headers = { Authorization: 'Bearer ' + (token || '••••••') };
  return kind === 'vscode' ? { servers: { socin: { type: 'http', url: gw.url, headers } } } : { mcpServers: { socin: { url: gw.url, headers } } };
}
async function renderPlugins() {
  const el = $('v-plugins');
  el.innerHTML = '<div class="page"><div class="pagein"><p class="mut">Đang tải…</p></div></div>';
  const [cat, gw, dk, lib] = await Promise.all([api('GET', '/api/ai/plugins').catch(() => ({ plugins: [], servers: [], store: [] })), api('GET', '/api/ai/gateway').catch((e) => ({ locked: true, error: e.message })), api('GET', '/api/desktop/status').catch(() => null), api('GET', '/api/plugins').catch(() => ({ plugins: [], cats: {} }))]);
  const servers = cat.servers || [];
  const instOf = (p) => servers.find((s) => s.pluginId === p.id);
  const a = S.account;
  const cats = { socin: 'Socin', design: 'Thiết kế & 3D', dev: 'Lập trình', content: 'Nội dung', data: 'Dữ liệu', system: 'Hệ thống' };
  el.innerHTML = `<div class="page"><div class="pagein">
    <div class="box row"><div style="flex:1"><b>${a.linked ? 'Đã đăng nhập Socin' : 'Đang dùng offline'}</b><div class="mut sm">${a.linked ? `${esc((a.me && a.me.name) || '')} ${a.me && a.me.tenant ? '· ' + esc(a.me.tenant) : ''} · ${esc(a.baseUrl)}. Kho plugin lấy từ Socin.` : 'Kho plugin dùng bản có sẵn trong S Hub. Đăng nhập để dùng AI Socin, lệnh Socin và kho plugin mới nhất.'}</div></div><button class="${a.linked ? 'ghost' : 'cta'}" id="plLogin">${a.linked ? 'Đổi tài khoản' : 'Đăng nhập Socin'}</button></div>
    ${libHtml(lib)}
    <h2>Kho plugin ${cat.source === 'socin' ? 'Socin' : '(offline)'}</h2>
    <div class="cards">${cat.plugins.map((p) => { const s = instOf(p); const builtin = p.kind === 'builtin'; const blocked = p.needsSocin && !a.linked;
      const state = builtin ? (blocked ? '<span class="tag warn">Cần đăng nhập Socin</span>' : '<span class="tag ok">Có sẵn</span>') : s ? (!s.enabled ? '<span class="tag">Đã tắt</span>' : s.error ? '<span class="tag warn">Chưa kết nối được</span>' : `<span class="tag ok">Đã bật${s.tools != null ? ' · ' + s.tools + ' lệnh' : ''}</span>`) : '';
      return `<div class="pcard"><div class="hd"><span class="ic">${esc(p.icon)}</span><b>${esc(p.name)}</b></div><p>${esc(p.description)}</p>
        <div class="ft">${state}<span class="tag">${esc(cats[p.category] || p.category)}</span>${p.offline ? '<span class="tag">Chạy offline</span>' : '<span class="tag">Cần mạng</span>'}${p.requires ? `<span class="tag">cần ${esc(p.requires.join(', '))}</span>` : ''}</div>
        <div class="ft">${builtin ? (blocked ? '<button class="cta sm" data-login="1">Đăng nhập</button>' : '') : s ? `<button class="ghost sm" data-test="${esc(s.id)}">Thử</button><button class="ghost sm" data-tog="${esc(s.id)}" data-on="${s.enabled ? 0 : 1}">${s.enabled ? 'Tắt' : 'Bật'}</button>` : `<button class="cta sm" data-inst="${esc(p.id)}">Cài</button>`}${p.homepage ? `<a class="sm" href="${esc(p.homepage)}" target="_blank" rel="noopener">Trang chủ</a>` : ''}</div><div class="sm mut" data-res="${esc(s ? s.id : p.id)}"></div></div>`; }).join('')}</div>
    ${cat.store && cat.store.length ? `<h2>Dịch vụ trong Store Socin</h2><div class="cards">${cat.store.map((i) => `<div class="pcard"><b>${esc(i.name)}</b><p>${esc(i.description)}</p><div class="ft"><span class="tag">${Number(i.price_vnd).toLocaleString('vi-VN')}đ${i.recurring ? '/tháng' : ''}</span>${cat.storeUrl ? `<a class="sm" href="${esc(cat.storeUrl)}" target="_blank" rel="noopener">Mua trong Socin</a>` : ''}</div></div>`).join('')}</div>` : ''}
    ${dk ? desktopBox(dk) : ''}
    <h2>Máy chủ MCP đã kết nối</h2>
    <div class="box">${servers.map((s) => `<div class="row" style="padding:6px 0;border-bottom:1px solid var(--line)"><b style="min-width:150px">${esc(s.name)}</b><span class="mut sm" style="flex:1;word-break:break-all">${esc(s.kind === 'mcp-http' ? (s.url === 'auto' ? 'tự dò cổng S Draw' : s.url) : [s.command, ...(s.args || [])].join(' '))}${s.hasToken ? ' · có mã khoá' : ''}${s.error ? ` · <span class="err">${esc(s.error)}</span>` : ''}</span><span class="tag ${s.enabled ? 'ok' : ''}">${s.enabled ? 'Bật' : 'Tắt'}</span><button class="ghost sm" data-test="${esc(s.id)}">Thử</button><button class="ghost sm" data-tog="${esc(s.id)}" data-on="${s.enabled ? 0 : 1}">${s.enabled ? 'Tắt' : 'Bật'}</button>${s.builtin ? '' : `<button class="ghost sm" data-rm="${esc(s.id)}">Gỡ</button>`}</div><div class="sm mut" data-res="${esc(s.id)}"></div>`).join('') || '<p class="mut">Chưa có.</p>'}
      <details style="margin-top:10px"><summary style="cursor:pointer"><b>Thêm máy chủ MCP khác</b></summary><div class="form" style="margin-top:10px">
        <div class="row"><label style="flex:1">Tên<input id="mxName" placeholder="Ví dụ: Notion của tôi"></label><label>Kiểu<select id="mxKind"><option value="mcp-http">HTTP (URL)</option><option value="mcp-stdio">Chạy lệnh trên máy (stdio)</option></select></label></div>
        <label id="mxUrlL">Địa chỉ<input id="mxUrl" placeholder="https://…/mcp hoặc http://127.0.0.1:cổng/mcp"></label>
        <div class="row" id="mxCmdL" hidden><label style="width:140px">Lệnh<input id="mxCmd" placeholder="npx"></label><label style="flex:1">Tham số<input id="mxArgs" placeholder="-y @scope/server"></label></div>
        <label>Mã khoá (tuỳ chọn, gửi dạng Bearer; lưu trên máy này)<input id="mxTok" type="password" autocomplete="off"></label>
        <div class="row"><span class="err" id="mxErr"></span><span class="flex"></span><button class="cta" id="mxAdd">Thêm</button></div></div></details></div>
    ${gw && gw.locked ? `<h2>Cổng MCP của S Hub</h2><div class="box sm">${esc(gw.error)} Đóng tab này rồi mở lại Studio từ app Socin Studio hoặc start.command.</div>` : ''}
    ${gw && !gw.locked ? `<h2>Cổng MCP của S Hub: cho Claude, ChatGPT, Cursor gọi vào các ứng dụng Socin</h2>
    <div class="box form">
      <div class="row"><b style="flex:1">Cho AI khác kết nối</b><span class="tag ${gw.enabled ? 'ok' : ''}">${gw.enabled ? 'Đang bật' : 'Đang tắt'}</span><button class="${gw.enabled ? 'ghost' : 'cta'}" id="gwTog">${gw.enabled ? 'Tắt' : 'Bật'}</button></div>
      <label>Bộ lệnh đưa cho AI bên ngoài<select id="gwSet"><option value="all" ${gw.toolset === 'all' ? 'selected' : ''}>Đủ: mọi lệnh như trước (tốn token nhất)</option><option value="lean" ${gw.toolset === 'lean' ? 'selected' : ''}>Vừa: lệnh lõi + plugin đang dùng, plugin khác gọi qua thư viện</option><option value="compact" ${gw.toolset === 'compact' ? 'selected' : ''}>Gọn: 4 lệnh gốc (socin_find, socin_run…), ít token nhất</option></select></label>
      <label>Quyền của AI bên ngoài<select id="gwMode"><option value="read" ${gw.mode === 'read' ? 'selected' : ''}>Chỉ xem</option><option value="edit" ${gw.mode === 'edit' ? 'selected' : ''}>Xem và thao tác (không triển khai, không tạo bài)</option><option value="full" ${gw.mode === 'full' ? 'selected' : ''}>Đầy đủ (cả triển khai VPS, tạo bài nháp Socin)</option></select></label>
      <div class="sm"><b>Claude Desktop</b> (stdio, không lộ mã khoá trong file cấu hình): <button class="ghost sm" id="gwClaude">Thêm vào Claude Desktop</button> <span class="mut" id="gwClaudeRes"></span><pre>${esc(JSON.stringify({ mcpServers: { socin: gw.stdio } }, null, 2))}</pre></div>
      <div class="sm"><b>Claude Code</b> (stdio, mọi thư mục, không lộ mã khoá): <button class="${gw.claudeCode ? 'cta' : 'ghost'} sm" id="gwCC">Thêm vào Claude Code</button> <span class="mut" id="gwCCRes">${gw.claudeCode ? '' : 'Máy này chưa có lệnh claude: cài Claude Code rồi bấm, hoặc chép lệnh dưới chạy trong Terminal.'}</span><pre>${esc(gw.claudeCodeCmd || '')}</pre></div>
      <div class="sm"><b>Gemini CLI</b> (stdio, ghi ~/.gemini/settings.json, có bản sao lưu): <button class="${gw.gemini && gw.gemini.added ? 'ghost' : 'cta'} sm" id="gwGem">${gw.gemini && gw.gemini.added ? 'Đã nối · nối lại' : 'Thêm vào Gemini CLI'}</button> <span class="mut" id="gwGemRes"></span></div>
      <div class="sm"><b>Codex</b> (CLI, app Codex, tiện ích IDE dùng chung ~/.codex/config.toml): <button class="${gw.codex && gw.codex.added ? 'ghost' : 'cta'} sm" id="gwCodex">${gw.codex && gw.codex.added ? 'Đã nối · nối lại' : 'Thêm vào Codex'}</button> <span class="mut" id="gwCodexRes"></span></div>
      <div class="sm"><b>Cursor, Windsurf, VS Code</b> (HTTP): địa chỉ <code>${esc(gw.url)}</code>, header <code>Authorization: Bearer …</code> <button class="ghost sm" id="gwShow">Hiện mã khoá</button> <button class="ghost sm" id="gwNew">Đổi mã khoá</button>
        <div class="mut">Cursor, Windsurf (~/.cursor/mcp.json, mcp_config.json):</div><pre id="gwCursor">${esc(JSON.stringify(gwHttp(gw, 'cursor', ''), null, 2))}</pre>
        <div class="mut">VS Code (.vscode/mcp.json, hoặc lệnh MCP: Add Server):</div><pre id="gwVsc">${esc(JSON.stringify(gwHttp(gw, 'vscode', ''), null, 2))}</pre>
        <div class="mut">Cổng 4777 bận thì Studio tự nhảy sang cổng khác và mẫu HTTP phải sửa lại; Claude Code/Desktop dùng stdio nên không bị.</div></div>
      <div class="sm mut"><b>ChatGPT</b> chỉ kết nối máy chủ MCP qua https công khai, chưa gọi thẳng được vào máy này; dùng Claude Desktop hoặc Cursor, hoặc mở cổng qua đường hầm (Tailscale Funnel, Cloudflare Tunnel) nếu thật sự cần.</div>
      ${gw.log && gw.log.length ? `<div class="sm mut">Gọi gần đây: ${gw.log.map((l) => `${esc(l.tool)} ${l.ok ? '✓' : '✗'} ${new Date(l.at).toLocaleTimeString('vi-VN')}`).join(' · ')}</div>` : ''}
    </div>` : ''}
  </div></div>`;
  const q = (s) => el.querySelectorAll(s);
  $('plLogin').onclick = openLogin; q('[data-login]').forEach((b) => { b.onclick = openLogin; });
  q('[data-inst]').forEach((b) => { b.onclick = async () => {
    const p = cat.plugins.find((x) => x.id === b.dataset.inst);
    let token = '';
    if (p.tokenLabel) { token = prompt(p.tokenLabel + ' (lưu trên máy này, không gửi lên Socin)') || ''; if (!token) return; }
    let args = p.args;
    if (p.id === 'filesystem') { const d = prompt('Thư mục cho AI đọc/ghi', args[args.length - 1]); if (!d) return; args = [...args.slice(0, -1), d]; }
    try { await api('POST', '/api/ai/mcp/servers', { pluginId: p.id, id: p.id, name: p.name, kind: p.kind, url: p.url, command: p.command, args, token }); await loadTools(); renderPlugins(); } catch (e) { alert(e.message); }
  }; });
  q('[data-tog]').forEach((b) => { b.onclick = async () => { await api('POST', '/api/ai/mcp/toggle', { id: b.dataset.tog, enabled: b.dataset.on === '1' }); await loadTools(); renderPlugins(); }; });
  q('[data-rm]').forEach((b) => { b.onclick = async () => { if (!confirm('Gỡ máy chủ MCP này?')) return; await api('POST', '/api/ai/mcp/remove', { id: b.dataset.rm }); await loadTools(); renderPlugins(); }; });
  q('[data-test]').forEach((b) => { b.onclick = async () => {
    const out = el.querySelector(`[data-res="${b.dataset.test}"]`); if (out) out.textContent = 'Đang thử…';
    const r = await api('POST', '/api/ai/mcp/test', { id: b.dataset.test });
    if (out) out.innerHTML = r.ok ? `✓ ${r.tools.length} lệnh: ${r.tools.slice(0, 12).map((t) => esc(t.name)).join(', ')}${r.tools.length > 12 ? '…' : ''}` : `<span class="err">${esc(r.error)}</span>`;
    await loadTools();
  }; });
  if (dk) bindDesktop(el);
  q('[data-libtog]').forEach((b) => { b.onclick = async () => { b.disabled = true; try { await api('POST', '/api/plugins/toggle', { id: b.dataset.libtog, enabled: b.dataset.on === '1' }); await loadTools(); } catch (e) { alert(e.message); } renderPlugins(); }; });
  $('mxKind').onchange = () => { const st = $('mxKind').value === 'mcp-stdio'; $('mxUrlL').hidden = st; $('mxCmdL').hidden = !st; };
  $('mxAdd').onclick = async () => { try { await api('POST', '/api/ai/mcp/servers', { name: $('mxName').value, kind: $('mxKind').value, url: $('mxUrl').value, command: $('mxCmd').value, args: $('mxArgs').value, token: $('mxTok').value }); await loadTools(); renderPlugins(); } catch (e) { $('mxErr').textContent = e.message; } };
  if (gw && !gw.locked) {
    $('gwTog').onclick = async () => { await api('POST', '/api/ai/gateway', { enabled: !gw.enabled }); renderPlugins(); };
    $('gwMode').onchange = async (e) => { await api('POST', '/api/ai/gateway', { mode: e.target.value }); };
    $('gwSet').onchange = async (e) => { await api('POST', '/api/ai/gateway', { toolset: e.target.value }); };
    $('gwClaude').onclick = async () => { try { const r = await api('POST', '/api/ai/gateway/claude-desktop'); $('gwClaudeRes').textContent = r.error ? r.error : `Đã ghi ${r.path}. ${r.note}${gw.enabled ? '' : ' Nhớ bật cổng.'}`; } catch (e) { $('gwClaudeRes').textContent = e.message; } };
    $('gwShow').onclick = async () => { const g = await api('GET', '/api/ai/gateway'); $('gwCursor').textContent = JSON.stringify(gwHttp(g, 'cursor', g.token), null, 2); $('gwVsc').textContent = JSON.stringify(gwHttp(g, 'vscode', g.token), null, 2); };
    const gwAdd = (btn, res, url) => { $(btn).onclick = async () => { const b = $(btn); b.disabled = true; $(res).textContent = 'Đang thêm…'; try { const r = await api('POST', url); $(res).textContent = r.error ? r.error : r.note; if (!r.error) b.textContent = 'Đã nối · nối lại'; if (!gw.enabled) renderPlugins(); } catch (e) { $(res).textContent = e.message; } b.disabled = false; }; };
    gwAdd('gwGem', 'gwGemRes', '/api/ai/gateway/gemini'); gwAdd('gwCodex', 'gwCodexRes', '/api/ai/gateway/codex');
    $('gwCC').onclick = async () => { const b = $('gwCC'); b.disabled = true; $('gwCCRes').textContent = 'Đang thêm…'; try { const r = await api('POST', '/api/ai/gateway/claude-code'); $('gwCCRes').textContent = r.error ? r.error : r.note; if (!gw.enabled) renderPlugins(); } catch (e) { $('gwCCRes').textContent = e.message; } b.disabled = false; };
    $('gwNew').onclick = async () => { if (!confirm('Đổi mã khoá? Client HTTP đang dùng mã cũ phải cập nhật lại.')) return; await api('POST', '/api/ai/gateway', { newToken: true }); renderPlugins(); };
  }
}

// ---------- khởi động ----------
(async () => {
  renderAcct(); renderModelBtn();
  const [c, p] = await Promise.all([api('GET', '/api/ai/chats').catch(() => ({ chats: [] })), api('GET', '/api/ai/projects').catch(() => ({ projects: [] }))]);
  S.chats = c.chats || []; S.projects = p.projects || [];
  if (S.projectId && !project(S.projectId)) S.projectId = null;
  await loadApps(); renderAll();
  await Promise.all([loadAccount(), loadTools(), refreshLlm()]);
  renderAll();
  const h = location.hash.slice(1);
  if (['plugins', 'projects', 'flows', 'agents', 'schedules'].includes(h)) go(h);
  pollNow();
  if (h === 'model') $('modelBtn').click();
  if (!S.account.linked && !store.get('sc.offlineOk', false)) { openLogin(); store.set('sc.offlineOk', true); }
  setInterval(() => { if (!S.busy) loadApps(); }, 20000);
})();
})();
