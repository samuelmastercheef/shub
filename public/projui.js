// Socin Studio: giao diện Dự án kiểu Claude Projects (Hướng dẫn, Trí nhớ, Tệp, Artifacts), khung xem Artifact có phiên bản,
// và trang Định kỳ. chat.js truyền H: { api, esc, md, S, go, newChat, openChat, openThread, saveProjects, side, refreshProjects, toast }.
(() => {
'use strict';
const P = window.ProjCore;
const $ = (id) => document.getElementById(id);
const ST_ICON = { working: '◐', waiting: '⏸', done: '✓', failed: '⚠', stopped: '■', idle: '○' };
const KIND_ICON = { markdown: '📄', html: '🌐', code: '⌨️', text: '📝', json: '🧾', svg: '🖼', mermaid: '🔀', react: '⚛️' };
const ago = (t) => { const s = (Date.now() - t) / 1000; return s < 60 ? 'vừa xong' : s < 3600 ? Math.round(s / 60) + ' phút trước' : s < 86400 ? Math.round(s / 3600) + ' giờ trước' : new Date(t).toLocaleDateString('vi-VN'); };
const kb = (n) => (n < 1000 ? n + ' B' : n < 1e6 ? Math.round(n / 100) / 10 + ' KB' : Math.round(n / 1e5) / 10 + ' MB');
let H = null;

// ---------- danh sách dự án ----------
function renderList(el) {
  const { S, esc } = H;
  const last = (p) => Math.max(p.updatedAt || 0, p.createdAt || 0, ...S.chats.filter((c) => c.projectId === p.id).map((c) => c.updatedAt || 0), ...S.threads.filter((x) => x.projectId === p.id).map((x) => x.updatedAt || 0));
  const list = [...S.projects].sort((a, b) => last(b) - last(a));
  el.innerHTML = `<div class="page"><div class="pagein">
    <div class="pjhead"><h2>Dự án</h2><button class="ghost" id="pjImport" title="Nhập dự án, tài liệu và cuộc trò chuyện từ Claude, ChatGPT, Gemini">Nhập từ AI khác</button><button class="cta" id="pjNew">＋ Dự án mới</button></div>
    <p class="mut" style="margin:0">Mỗi dự án có hướng dẫn, trí nhớ, tệp và artifacts riêng. Chat, Socin Code và Agent trong dự án đều đọc ngữ cảnh này.</p>
    ${list.length > 6 ? '<input class="pjsearch" id="pjFind" placeholder="Tìm dự án…">' : ''}
    <div class="pjcards">${list.map((p) => { const n = S.chats.filter((c) => c.projectId === p.id).length + S.threads.filter((x) => x.projectId === p.id).length; const t = last(p); return `<div class="pjcard" data-p="${esc(p.id)}" data-q="${esc(P.norm(p.name + ' ' + (p.description || '')))}"><b>${esc(p.icon)} ${esc(p.name)}</b><p>${esc((p.description || p.instructions || 'Chưa có mô tả').slice(0, 160))}</p><small>${n ? n + ' cuộc trò chuyện · ' : ''}${t ? 'cập nhật ' + ago(t) : 'mới tạo'}</small></div>`; }).join('') || '<p class="mut">Chưa có dự án nào. Bấm “Dự án mới” để bắt đầu.</p>'}</div>
  </div></div>`;
  if ($('pjFind')) $('pjFind').oninput = () => { const q = P.norm($('pjFind').value); el.querySelectorAll('.pjcard').forEach((c) => { c.hidden = !!q && !c.dataset.q.includes(q); }); };
  $('pjNew').onclick = async () => { const p = P.cleanProject({ id: 'p' + Date.now().toString(36), name: 'Dự án mới', icon: '📁' }); S.projects.unshift(p); await H.saveProjects(); openProject(el, p.id); };
  $('pjImport').onclick = () => renderImport(el);
  el.querySelectorAll('[data-p]').forEach((c) => { c.onclick = () => openProject(el, c.dataset.p); });
}

// ---------- nhập từ AI khác ----------
const IMPORT_SRC = [
  { id: 'claude', icon: '🟠', name: 'Claude', how: 'claude.ai → Cài đặt → Quyền riêng tư → <b>Xuất dữ liệu</b>. Thư gửi link tải ZIP (có cuộc trò chuyện, dự án gồm hướng dẫn và tài liệu, trí nhớ). Chọn nguyên file ZIP.' },
  { id: 'chatgpt', icon: '🟢', name: 'ChatGPT', how: 'chatgpt.com → Cài đặt → Kiểm soát dữ liệu → <b>Xuất dữ liệu</b>. Chọn file ZIP nhận qua thư (cuộc trò chuyện trong Project được gom theo dự án, hướng dẫn tuỳ chỉnh đi kèm).' },
  { id: 'gemini', icon: '🔵', name: 'Gemini', how: 'takeout.google.com → chỉ chọn <b>Hoạt động của tôi</b> → Ứng dụng Gemini, định dạng <b>JSON</b>. Chọn file ZIP Takeout hoặc MyActivity.json (các lượt gần nhau được gom thành một cuộc).' },
  { id: 'paste', icon: '📋', name: 'Dán tay', how: 'AI khác không có file xuất (Gems, GPTs, Perplexity, Copilot…): chép hướng dẫn và tài liệu của dự án rồi dán vào đây.' },
];
const b64 = (file) => new Promise((resolve, reject) => { const r = new FileReader(); r.onload = () => resolve(String(r.result).split(',')[1] || ''); r.onerror = () => reject(new Error('Không đọc được file')); r.readAsDataURL(file); });
function renderImport(el, pv) {
  const { esc, api, S } = H;
  H.head('📥 Nhập từ AI khác', '<a id="imBack">Dự án</a>'); $('imBack').onclick = () => H.go('projects');
  if (!pv) {
    el.innerHTML = `<div class="page"><div class="pagein">
      <p class="mut" style="margin:0">Mang dự án đang làm ở AI khác sang Socin: hướng dẫn thành <b>Hướng dẫn</b>, tài liệu thành <b>Tệp</b>, trí nhớ thành <b>Trí nhớ</b>, cuộc trò chuyện thành tệp tra cứu được và (tuỳ chọn) <b>luồng</b> để nhắn tiếp. Bạn xem trước và chọn mục trước khi nhập. File chỉ đọc trên máy này; khoá và mật khẩu lọt trong nội dung được thay bằng [đã ẩn].</p>
      <div class="cards">${IMPORT_SRC.map((x) => `<div class="pcard imsrc" data-src="${x.id}"><div class="hd"><span class="ic">${x.icon}</span><b>${x.name}</b></div><p>${x.how}</p><div class="ft">${x.id === 'paste' ? '<button class="cta sm" data-paste="1">Dán nội dung</button>' : `<label class="cta sm filebtn">Chọn file ZIP/JSON<input type="file" accept=".zip,.json,application/zip,application/json" hidden data-file="${x.id}"></label>`}</div></div>`).join('')}</div>
      <div class="box" id="imPaste" hidden><b>Dán dự án</b>
        <input id="ipName" placeholder="Tên dự án" style="margin-top:8px;width:100%">
        <textarea id="ipIns" rows="5" placeholder="Hướng dẫn / chỉ dẫn hệ thống của dự án (custom instructions, Gem, GPT…)" style="width:100%;margin-top:6px"></textarea>
        <textarea id="ipMem" rows="3" placeholder="Điều AI cũ đã nhớ về bạn (mỗi dòng một điều, tuỳ chọn)" style="width:100%;margin-top:6px"></textarea>
        <textarea id="ipDoc" rows="6" placeholder="Tài liệu (markdown hoặc chữ). Nhiều tài liệu: tách bằng dòng --- và dòng đầu mỗi phần là tên tài liệu." style="width:100%;margin-top:6px"></textarea>
        <div class="row" style="margin-top:6px"><span class="flex"></span><button class="cta sm" id="ipGo">Xem trước</button></div></div>
      <div class="mut sm" id="imMsg"></div>
    </div></div>`;
    const msg = (t, bad) => { $('imMsg').innerHTML = bad ? `<span style="color:var(--bad)">${esc(t)}</span>` : esc(t); };
    el.querySelectorAll('[data-file]').forEach((inp) => { inp.onchange = async () => {
      const f = inp.files[0]; if (!f) return;
      if (f.size > 110e6) return msg('File quá lớn (tối đa khoảng 110 MB). Với Gemini hãy chỉ chọn Ứng dụng Gemini trong Takeout.', true);
      msg(`Đang đọc ${f.name} (${kb(f.size)})…`);
      try { renderImport(el, await api('POST', '/api/import/preview', { name: f.name, b64: await b64(f) })); } catch (e) { msg(e.message, true); }
    }; });
    el.querySelector('[data-paste]').onclick = () => { $('imPaste').hidden = false; $('ipName').focus(); };
    $('ipGo').onclick = async () => {
      const docs = $('ipDoc').value.split(/\n-{3,}\n/).map((part, i) => { const lines = part.trim().split('\n'); const multi = $('ipDoc').value.includes('\n---'); return multi && lines.length > 1 ? { name: lines[0].replace(/^#+\s*/, '').slice(0, 80) + '.md', text: lines.slice(1).join('\n') } : { name: `Tài liệu ${i + 1}.md`, text: part }; }).filter((d) => d.text.trim());
      try { renderImport(el, await api('POST', '/api/import/preview', { paste: { name: $('ipName').value, instructions: $('ipIns').value, memory: $('ipMem').value, docs } })); } catch (e) { msg(e.message, true); }
    };
    return;
  }
  // xem trước và chọn
  const projKeys = new Set(pv.projects.map((p) => p.key));
  const loose = pv.conversations.filter((c) => !c.projectKey || !projKeys.has(c.projectKey));
  const day = (t) => (t ? new Date(t).toLocaleDateString('vi-VN') : '');
  const convRow = (c) => `<label class="pjrow imconv" data-q="${esc(P.norm(c.title))}"><input type="checkbox" data-conv="${esc(c.id)}" checked><b>${esc(c.title)}</b><span class="tag">${c.messages} tin</span><span class="mut sm">${day(c.createdAt)}</span></label>`;
  el.innerHTML = `<div class="page"><div class="pagein">
    <div class="box"><b>${esc(pv.sourceName)}</b>: đọc được ${pv.projects.length} dự án, ${pv.conversations.length} cuộc trò chuyện${pv.hidden ? ` · <span class="tag warn">đã ẩn ${pv.hidden} khoá/mật khẩu</span>` : ''}. Bỏ chọn những gì không muốn mang sang.</div>
    ${pv.projects.length ? `<h2>Dự án</h2>${pv.projects.map((p) => `<div class="box improj"><label class="row" style="flex-wrap:nowrap"><input type="checkbox" data-proj="${esc(p.key)}" checked><input data-pname="${esc(p.key)}" value="${esc(p.name)}" style="flex:1;font-weight:600"></label>
      <div class="ft row" style="margin-top:6px">${p.instructionsChars ? `<span class="tag">📌 hướng dẫn ${p.instructionsChars} ký tự</span>` : '<span class="tag">không có hướng dẫn</span>'}<span class="tag">📎 ${p.docs.length} tài liệu</span>${p.memory.length ? `<span class="tag">🧠 ${p.memory.length} trí nhớ</span>` : ''}<span class="tag">💬 ${p.conversations} trò chuyện</span></div>
      ${p.instructions ? `<pre>${esc(p.instructions)}${p.instructionsChars > p.instructions.length ? '…' : ''}</pre>` : ''}
      ${p.docs.length ? `<div class="mut sm" style="margin-top:4px">${p.docs.slice(0, 12).map((d) => esc(d.name)).join(' · ')}${p.docs.length > 12 ? ' …' : ''}</div>` : ''}
      ${p.conversations ? `<details style="margin-top:6px"><summary class="sm">Chọn cuộc trò chuyện (${p.conversations})</summary><div class="pjlist">${pv.conversations.filter((c) => c.projectKey === p.key).map(convRow).join('')}</div></details>` : ''}</div>`).join('')}` : ''}
    ${loose.length ? `<h2>Cuộc trò chuyện ${pv.projects.length ? 'ngoài dự án' : ''} (${loose.length})</h2>
      <div class="box"><div class="row"><input id="imFind" placeholder="Lọc theo tiêu đề…" style="flex:1"><button class="ghost sm" id="imAll">Chọn tất cả</button><button class="ghost sm" id="imNone">Bỏ chọn</button></div>
        <div class="pjlist imlist" style="max-height:320px;overflow:auto;margin-top:8px">${loose.map(convRow).join('')}</div>
        <div class="row" style="margin-top:8px"><span class="sm">Đưa vào</span><select id="imTarget"><option value="new">Dự án mới…</option>${pv.projects.map((p, i) => `<option value="proj:${esc(p.key)}" ${i === 0 ? 'selected' : ''}>${esc(p.name)} (đang nhập)</option>`).join('')}${S.projects.map((p) => `<option value="${esc(p.id)}">${esc(p.icon + ' ' + p.name)}</option>`).join('')}</select><input id="imNewName" value="Trò chuyện từ ${esc(pv.sourceName)}" style="flex:1" ${pv.projects.length ? 'hidden' : ''}></div></div>` : ''}
    <div class="box"><b>Tuỳ chọn</b>
      <label class="row sm" style="margin-top:6px"><input type="checkbox" id="imTr" checked> Lưu bản ghi trò chuyện vào Tệp (trợ lý tra cứu và trích nguồn được)</label>
      <label class="row sm"><input type="checkbox" id="imTh" checked> Mở tối đa 20 cuộc gần nhất thành luồng để nhắn tiếp</label>
      <label class="row sm"><input type="checkbox" id="imSum"> AI tóm tắt thành trí nhớ dự án (dùng AI Socin hoặc model trên máy)</label>
      <div class="row" style="margin-top:10px"><span class="mut sm" id="imMsg"></span><span class="flex"></span><button class="ghost" id="imCancel">Huỷ</button><button class="cta" id="imGo">📥 Nhập vào Socin</button></div></div>
  </div></div>`;
  const tg = $('imTarget'); if (tg) tg.onchange = () => { $('imNewName').hidden = tg.value !== 'new'; };
  if ($('imFind')) {
    $('imFind').oninput = () => { const q = P.norm($('imFind').value); el.querySelectorAll('.imlist .imconv').forEach((r) => { r.hidden = !!q && !r.dataset.q.includes(q); }); };
    const setAll = (v) => el.querySelectorAll('.imlist .imconv').forEach((r) => { if (!r.hidden) r.querySelector('input').checked = v; });
    $('imAll').onclick = () => setAll(true); $('imNone').onclick = () => setAll(false);
  }
  $('imCancel').onclick = () => renderImport(el);
  $('imGo').onclick = async () => {
    const projects = [...el.querySelectorAll('[data-proj]')].filter((x) => x.checked).map((x) => x.dataset.proj);
    const names = {}; el.querySelectorAll('[data-pname]').forEach((x) => { names[x.dataset.pname] = x.value; });
    const conversations = [...el.querySelectorAll('[data-conv]')].filter((x) => x.checked).map((x) => x.dataset.conv);
    $('imGo').disabled = true; $('imMsg').textContent = $('imSum').checked ? 'Đang nhập và nhờ AI tóm tắt…' : 'Đang nhập…';
    try {
      const r = await api('POST', '/api/import/commit', { importId: pv.importId, projects, names, conversations, looseTarget: tg ? tg.value : 'new', looseName: $('imNewName') ? $('imNewName').value : '', transcripts: $('imTr').checked, threads: $('imTh').checked, summarize: $('imSum').checked });
      S.projects = r.projects; if (H.pollNow) H.pollNow();
      el.innerHTML = `<div class="page"><div class="pagein"><div class="box"><b>✓ Đã nhập từ ${esc(pv.sourceName)}</b></div>
        <div class="cards">${r.results.map((x) => `<div class="pcard" data-p="${esc(x.projectId)}" style="cursor:pointer"><div class="hd"><span class="ic">📥</span><b>${esc(x.name)}</b></div><div class="ft"><span class="tag">${x.files} tệp</span><span class="tag">${x.memory} trí nhớ</span><span class="tag">${x.threads} luồng</span></div>${x.notes.length ? `<p class="sm">${x.notes.map(esc).join('<br>')}</p>` : ''}</div>`).join('')}</div>
        <div class="row"><button class="ghost" id="imMore">Nhập tiếp</button></div></div></div>`;
      el.querySelectorAll('[data-p]').forEach((c) => { c.onclick = () => openProject(el, c.dataset.p); });
      $('imMore').onclick = () => renderImport(el);
    } catch (e) { $('imGo').disabled = false; $('imMsg').innerHTML = `<span style="color:var(--bad)">${esc(e.message)}</span>`; }
  };
}

// ---------- một dự án ----------
async function openProject(el, id) {
  const { S, esc, api } = H;
  await H.refreshProjects();
  const p = S.projects.find((x) => x.id === id); if (!p) return renderList(el);
  H.head(p.icon + ' ' + p.name, '<a id="pjBack">Dự án</a>'); $('pjBack').onclick = () => H.go('projects');
  const chats = S.chats.filter((c) => c.projectId === p.id);
  const ths = S.threads.filter((t) => t.projectId === p.id);
  const scheds = ((await api('GET', '/api/threads/schedules').catch(() => ({ schedules: [] }))).schedules || []).filter((s) => s.projectId === p.id);
  const [ctx, rag] = await Promise.all([api('GET', `/api/proj/context?project=${encodeURIComponent(p.id)}&budget=${H.budget()}`).catch(() => ({ text: '', parts: [] })), api('GET', `/api/proj/rag?project=${encodeURIComponent(p.id)}`).catch(() => null)]);
  const max = P.LIMITS.budget[H.budget()];
  const mem = [...p.memory].sort((a, b) => Number(!!b.pinned) - Number(!!a.pinned) || b.at - a.at);
  const items = [...chats.map((c) => ({ kind: 'chat', id: c.id, title: c.title, at: c.updatedAt })), ...ths.map((t) => ({ kind: 'thread', id: t.id, title: t.title, at: t.updatedAt, status: t.status, via: t.via }))].sort((a, b) => b.at - a.at);
  el.innerHTML = `<div class="page"><div class="pjgrid">
    <div class="pjmain">
      <div class="pjtitle"><input id="pjIcon" value="${esc(p.icon)}" maxlength="4" title="Biểu tượng"><input id="pjName" value="${esc(p.name)}" title="Tên dự án"></div>
      <input id="pjDesc" value="${esc(p.description)}" placeholder="Thêm mô tả ngắn…">
      <div class="box pjstart"><textarea id="pjAsk" rows="2" placeholder="Bắt đầu trò chuyện trong ${esc(p.name)}… (Enter gửi)"></textarea>
        <div class="row"><span class="mut sm">Trợ lý đọc hướng dẫn, trí nhớ và tệp của dự án.</span><span class="flex"></span><button class="ghost sm" id="pjThread" title="Mở thành luồng riêng chạy song song">🧵 Mở luồng</button><button class="cta sm" id="pjGo">Gửi</button></div></div>
      <h2>Trò chuyện và luồng</h2>
      <div class="pjlist">${items.map((x) => x.kind === 'chat' ? `<div class="pjrow" data-c="${esc(x.id)}"><span class="ic">💬</span><b>${esc(x.title)}</b><span class="mut sm">${ago(x.at)}</span></div>` : `<div class="pjrow" data-t="${esc(x.id)}"><span class="st st-${x.status}" title="${esc(P.THREAD_STATUS[x.status])}">${ST_ICON[x.status]}</span><b>${esc(x.title)}</b><span class="tag">${x.via === 'định kỳ' ? '⏰ định kỳ' : x.via === 'import' ? '📥 đã nhập' : 'luồng'} · ${esc(P.THREAD_STATUS[x.status])}</span><span class="mut sm">${ago(x.at)}</span></div>`).join('') || '<p class="mut">Chưa có cuộc trò chuyện nào.</p>'}</div>
      <h2>Artifacts</h2>
      <div class="cards">${p.artifacts.map((a) => `<div class="pcard art" data-a="${esc(a.id)}"><div class="hd"><span class="ic">${KIND_ICON[a.kind] || '📄'}</span><b>${esc(a.title)}</b></div><div class="ft"><span class="tag">${esc(P.ART_KINDS[a.kind])}</span><span class="tag">v${a.version}</span><span class="mut sm">${a.by === 'ai' ? 'AI' : 'Bạn'} · ${ago(a.at)}</span></div></div>`).join('') || '<p class="mut sm">Chưa có. Nhờ trợ lý "viết thành tài liệu", "làm trang giới thiệu"… sản phẩm sẽ nằm ở đây, có phiên bản.</p>'}</div>
      <h2>Việc định kỳ</h2>
      <div class="pjlist">${scheds.map((s) => `<div class="pjrow" data-s="${esc(s.id)}"><span class="ic">⏰</span><b>${esc(s.name)}</b><span class="tag">${esc(s.desc)}</span><span class="mut sm">${s.enabled && s.next ? 'lần tới ' + new Date(s.next).toLocaleString('vi-VN', { hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit' }) : 'đang tắt'}</span></div>`).join('') || '<p class="mut sm">Chưa có. Nói với trợ lý "mỗi sáng 8h tổng hợp…" hoặc đặt ở menu Định kỳ.</p>'}</div>
    </div>
    <aside class="pjside">
      <div class="kn">
      <div class="box sect"><div class="sh"><b>Hướng dẫn</b><span class="mut sm" id="pjSaved"></span></div>
        <textarea id="pjIns" rows="6" placeholder="Giọng văn, quy tắc, mục tiêu, ứng dụng hay dùng… Ví dụ: Dự án vận hành VPS khách hàng. Luôn kiểm tra vps_status trước khi triển khai, báo kết quả gạch đầu dòng.">${esc(p.instructions)}</textarea>
        <div class="mut sm">${p.instructions.length}/${P.LIMITS.instructions} ký tự · luôn gửi kèm mỗi lượt</div></div>
      <div class="box sect"><div class="sh"><b>Trí nhớ</b><span class="tag">${p.memory.length}</span><span class="flex"></span><label class="sm sw"><input type="checkbox" id="memAuto" ${p.memoryAuto ? 'checked' : ''}> Trợ lý tự ghi</label></div>
        <ul class="memlist">${mem.map((m) => `<li data-m="${esc(m.id)}"><span class="mt">${m.pinned ? '📌 ' : ''}${esc(m.text)}</span><span class="mb">${m.by === 'ai' ? 'AI ghi' : 'Bạn'} · ${ago(m.at)}</span><span class="ma"><button data-ma="pin" title="Ghim">📌</button><button data-ma="edit" title="Sửa">✎</button><button data-ma="remove" title="Xoá">✕</button></span></li>`).join('') || '<li class="mut sm">Trống. Trợ lý ghi lại điều quan trọng khi trò chuyện (sở thích, quyết định, thông tin cố định).</li>'}</ul>
        <div class="row" style="flex-wrap:nowrap"><input id="memNew" placeholder="Thêm điều cần nhớ…"><button class="ghost sm" id="memAdd">Thêm</button></div></div>
      <div class="box sect"><div class="sh"><b>Tệp</b><span class="tag">${p.files.length}/${P.LIMITS.files}</span><span class="flex"></span><label class="ghost sm filebtn">＋ Thêm tệp<input type="file" id="fAdd" multiple accept=".pdf,.docx,.pptx,.odt,.txt,.md,.markdown,.csv,.json,.html,.htm,.xml,.yaml,.yml,.js,.ts,.py,.sql,.log,.ini,.toml,text/*" hidden></label></div>
        <div class="drop" id="fDrop">Kéo thả PDF, Word, PowerPoint hoặc tệp chữ vào đây. Trợ lý tự tìm đoạn liên quan và ghi nguồn.</div>
        <div class="row" style="flex-wrap:nowrap"><input id="fUrl" placeholder="Nạp trang web: https://…"><button class="ghost sm" id="fUrlGo">Nạp</button></div>
        <div class="mut sm" id="fMsg"></div>
        <ul class="flist">${p.files.map((f) => `<li data-f="${esc(f.id)}"><span class="ic">${({ pdf: '📕', docx: '📘', pptx: '📙', odt: '📘', web: '🌐' })[f.kind] || '📄'}</span><span class="fn" title="${esc(f.summary || '')}">${esc(f.name)}</span><span class="mut sm">${kb(f.size)}</span><button data-fa="rm" title="Gỡ">✕</button></li>`).join('')}</ul>
        <details class="sm"><summary>Dán chữ thành tệp</summary><input id="fName" placeholder="Tên tệp, ví dụ quy-trinh.md"><textarea id="fText" rows="3" placeholder="Dán nội dung"></textarea><button class="ghost sm" id="fPaste">Lưu thành tệp</button></details>
        ${rag ? `<details class="adv"><summary>Tìm kiếm trong tệp · ${rag.embedded}/${rag.chunks} đoạn đã nhúng</summary><div class="ragbox"><div class="row"><b class="sm">Tìm kiếm ${rag.mode === 'lai' ? 'lai: từ khoá + ngữ nghĩa' : 'theo từ khoá'}</b><span class="flex"></span><span class="tag ${rag.embedded && rag.embedded === rag.chunks ? 'ok' : ''}">${rag.embedded}/${rag.chunks} đoạn đã nhúng</span></div>
          <div class="mut sm">${rag.parents} đoạn cha · ${rag.chunks} đoạn con · model nhúng ${esc(rag.config.embedModel)} (Ollama trên máy)${rag.job && rag.job.running ? ` · đang nhúng ${rag.job.done}/${rag.job.total}` : ''}${rag.job && rag.job.error ? ` · <span class="err">${esc(rag.job.error)}</span>` : ''}</div>
          <div class="row"><label class="sm" style="flex:1">Ngữ nghĩa ${Math.round(rag.config.semantic * 100)}% · từ khoá ${100 - Math.round(rag.config.semantic * 100)}%<input type="range" id="ragW" min="0" max="100" step="10" value="${Math.round(rag.config.semantic * 100)}"></label></div>
          <div class="row">${rag.chunks && rag.embedded < rag.chunks ? '<button class="ghost sm" id="ragEmbed">Nhúng ngay</button>' : ''}${rag.job && /model/.test(rag.job.error || '') ? `<button class="cta sm" id="ragPull">Tải model nhúng ${esc(rag.config.embedModel)} (~1,2 GB)</button>` : ''}<select id="ragModel" class="sm" style="width:auto">${['bge-m3', 'qwen3-embedding:0.6b', 'nomic-embed-text'].map((m) => `<option ${m === rag.config.embedModel ? 'selected' : ''}>${m}</option>`).join('')}</select></div>
          <div class="row" style="flex-wrap:nowrap"><input id="ragQ" placeholder="Thử tìm: câu hỏi về tài liệu…"><button class="ghost sm" id="ragTry">Thử</button></div><div id="ragHits"></div></div></details>` : ''}</div>
      </div>
      <div class="ctxline"><div class="row"><span>Gửi kèm mỗi lượt</span><span class="flex"></span><span>${ctx.text.length.toLocaleString('vi-VN')} / ${max.toLocaleString('vi-VN')} ký tự</span></div>
        <div class="bar"><i style="width:${Math.min(100, Math.round(ctx.text.length / max * 100))}%"></i></div>
        <span>${(ctx.parts || []).map((x) => `${esc(x.name)} ${x.chars}`).join(' · ') || 'Chưa có gì'}. Đoạn tệp chọn theo từng câu hỏi (tối đa ${((k) => (H.budget() === 'small' ? P.TIERS.small.hits : Math.max(P.TIERS[H.budget()].hits, k)))(rag && rag.config ? rag.config.topK : 4)} đoạn). Model trên máy nhận theo ngữ cảnh máy: 16K ${P.LIMITS.budget.small}, 32K ${P.LIMITS.budget.mid}, 64K+ ${P.LIMITS.budget.big} ký tự.</span></div>
      <button class="ghost sm danger" id="pjDel">Xoá dự án</button>
    </aside></div></div>`;
  const q = (s) => el.querySelectorAll(s);
  const reopen = () => openProject(el, p.id);
  // thông tin + hướng dẫn
  const save = async () => { p.name = $('pjName').value.trim() || 'Dự án'; p.icon = $('pjIcon').value.trim() || '📁'; p.description = $('pjDesc').value.trim(); p.instructions = $('pjIns').value; await H.saveProjects(); $('pjSaved').textContent = 'Đã lưu ' + new Date().toLocaleTimeString('vi-VN'); H.head(p.icon + ' ' + p.name, '<a id="pjBack">Dự án</a>'); $('pjBack').onclick = () => H.go('projects'); };
  ['pjName', 'pjIcon', 'pjDesc', 'pjIns'].forEach((k) => { $(k).onblur = save; });
  $('pjDel').onclick = async () => { if (!confirm(`Xoá dự án "${p.name}" cùng trí nhớ, tệp và artifact của nó? Cuộc trò chuyện vẫn giữ, chỉ bỏ khỏi dự án.`)) return; S.projects = S.projects.filter((x) => x.id !== p.id); S.chats.forEach((c) => { if (c.projectId === p.id) c.projectId = null; }); H.persist(); await H.saveProjects(); H.go('projects'); };
  // bắt đầu
  const start = (asThread) => { const t = $('pjAsk').value.trim(); if (!t) return $('pjAsk').focus(); if (asThread) { api('POST', '/api/threads/start', { title: '', task: t, projectId: p.id, mode: S.mode }).then((r) => { H.pollNow(); H.openThread(r.thread.id); }).catch((e) => alert(e.message)); } else { H.newChat(p.id); H.send(t); } };
  $('pjGo').onclick = () => start(false); $('pjThread').onclick = () => start(true);
  $('pjAsk').onkeydown = (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); start(false); } };
  q('[data-c]').forEach((r) => { r.onclick = () => H.openChat(r.dataset.c); });
  q('[data-t]').forEach((r) => { r.onclick = () => H.openThread(r.dataset.t); });
  q('[data-s]').forEach((r) => { r.onclick = () => H.go('schedules'); });
  q('[data-a]').forEach((c) => { c.onclick = () => openArtifact(p.id, c.dataset.a); });
  // trí nhớ
  $('memAuto').onchange = async (e) => { await api('POST', '/api/proj/memory', { projectId: p.id, action: 'auto', on: e.target.checked }); };
  const memAdd = async () => { const t = $('memNew').value.trim(); if (!t) return; try { await api('POST', '/api/proj/memory', { projectId: p.id, action: 'add', text: t }); reopen(); } catch (e) { alert(e.message); } };
  $('memAdd').onclick = memAdd; $('memNew').onkeydown = (e) => { if (e.key === 'Enter') memAdd(); };
  q('[data-ma]').forEach((b) => { b.onclick = async () => {
    const id = b.closest('[data-m]').dataset.m; const a = b.dataset.ma; const m = p.memory.find((x) => x.id === id);
    if (a === 'edit') { const v = prompt('Sửa điều cần nhớ', m.text); if (v === null || !v.trim()) return; await api('POST', '/api/proj/memory', { projectId: p.id, action: 'update', id, text: v }); }
    else await api('POST', '/api/proj/memory', { projectId: p.id, action: a, id });
    reopen();
  }; });
  // tệp
  const msg = (t, err) => { const m = $('fMsg'); if (m) { m.textContent = t; m.className = err ? 'err sm' : 'mut sm'; } };
  const addFiles = async (files) => {
    for (const f of files) {
      msg('Đang nạp ' + f.name + '…');
      try {
        if (/\.pdf$/i.test(f.name) || f.type === 'application/pdf') {
          if (f.size > 40e6) throw new Error('PDF quá lớn (tối đa 40 MB)');
          const text = await pdfText(f, (n, t) => msg(`Đang đọc ${f.name}: trang ${n}/${t}`));
          if (text.replace(/\[Trang \d+\]/g, '').trim().length < 30) throw new Error('PDF không có lớp chữ (bản scan cần OCR trước)');
          await api('POST', '/api/proj/file/add', { projectId: p.id, name: f.name.replace(/\.pdf$/i, '') + '.md', text: text.slice(0, P.LIMITS.fileBytes - 2000), kind: 'pdf' });
        } else if (/\.(docx|pptx|odt)$/i.test(f.name)) {
          if (f.size > 25e6) throw new Error('Tệp quá lớn (tối đa 25 MB)');
          const b64 = await new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(String(r.result).split(',')[1] || ''); r.onerror = () => no(new Error('Không đọc được tệp')); r.readAsDataURL(f); });
          const r = await api('POST', '/api/proj/file/upload', { projectId: p.id, name: f.name, b64 }); if (r.error) throw new Error(r.error);
        } else {
          if (f.size > P.LIMITS.fileBytes) throw new Error(`quá lớn (tối đa ${Math.round(P.LIMITS.fileBytes / 1000)} KB chữ)`);
          const text = await f.text();
          if (/\u0000/.test(text.slice(0, 2000))) throw new Error('không phải tệp chữ (hỗ trợ PDF, .docx, .pptx, .odt, tệp chữ)');
          const r = await api('POST', '/api/proj/file/add', { projectId: p.id, name: f.name, text }); if (r.error) throw new Error(r.error);
        }
      } catch (e) { alert(f.name + ': ' + e.message); }
    }
    reopen();
  };
  $('fUrlGo').onclick = async () => { const u = $('fUrl').value.trim(); if (!u) return; msg('Đang tải ' + u + '…'); try { const r = await api('POST', '/api/proj/file/url', { projectId: p.id, url: /^https?:\/\//.test(u) ? u : 'https://' + u }); if (r.error) throw new Error(r.error); reopen(); } catch (e) { msg(e.message, true); } };
  const ragSet = async (o) => { await api('POST', '/api/proj/rag', { projectId: p.id, ...o }); reopen(); };
  if ($('ragW')) {
    $('ragW').onchange = (e) => ragSet({ semantic: Number(e.target.value) / 100 });
    $('ragModel').onchange = (e) => ragSet({ embedModel: e.target.value });
    if ($('ragEmbed')) $('ragEmbed').onclick = async () => { await api('POST', '/api/proj/rag/embed', { projectId: p.id }); setTimeout(reopen, 1500); };
    if ($('ragPull')) $('ragPull').onclick = async () => { $('ragPull').textContent = 'Đang tải…'; try { await api('POST', '/api/ai/llm/pull', { model: rag.config.embedModel }); } catch (e) { alert(e.message); } };
    const tryQ = async () => { const t = $('ragQ').value.trim(); if (!t) return; const r = await api('GET', `/api/proj/search?project=${encodeURIComponent(p.id)}&q=${encodeURIComponent(t)}`); $('ragHits').innerHTML = (r.hits || []).map((h) => `<div class="raghit"><div class="row"><b class="sm">[${esc(h.cite)}]</b><span class="flex"></span><span class="tag">điểm ${h.score}</span><span class="mut sm">từ khoá ${h.kw} · nghĩa ${h.sem}</span></div><div class="sm">${esc(h.text.slice(0, 260))}${h.text.length > 260 ? '…' : ''}</div></div>`).join('') || '<p class="mut sm">Không thấy đoạn nào khớp.</p>'; };
    $('ragTry').onclick = tryQ; $('ragQ').onkeydown = (e) => { if (e.key === 'Enter') tryQ(); };
  }
  $('fAdd').onchange = (e) => addFiles([...e.target.files]);
  const dz = $('fDrop'); dz.ondragover = (e) => { e.preventDefault(); dz.classList.add('on'); }; dz.ondragleave = () => dz.classList.remove('on');
  dz.ondrop = (e) => { e.preventDefault(); dz.classList.remove('on'); addFiles([...e.dataTransfer.files]); };
  $('fPaste').onclick = async () => { const t = $('fText').value; if (!t.trim()) return; try { await api('POST', '/api/proj/file/add', { projectId: p.id, name: $('fName').value || 'ghi-chu.md', text: t }); reopen(); } catch (e) { alert(e.message); } };
  q('[data-f]').forEach((li) => { li.onclick = async (e) => {
    if (e.target.dataset.fa === 'rm') { if (!confirm('Gỡ tệp này khỏi dự án?')) return; await api('POST', '/api/proj/file/remove', { projectId: p.id, id: li.dataset.f }); return reopen(); }
    const r = await api('GET', `/api/proj/file?project=${encodeURIComponent(p.id)}&id=${encodeURIComponent(li.dataset.f)}`);
    const sd = H.side('📄 ' + r.file.name); sd.innerHTML = `<div class="mut sm">${kb(r.file.size)} · thêm ${ago(r.file.at)}</div><pre class="artcode">${esc(r.text)}</pre>`;
  }; });
}

// PDF đọc ở trình duyệt bằng pdf.js (tải từ cdnjs khi cần), giữ dấu [Trang n] để trích dẫn theo trang.
let pdfjs = null;
async function pdfText(file, onPage) {
  if (!pdfjs) {
    await new Promise((ok, no) => { const sc = document.createElement('script'); sc.src = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js'; sc.onload = ok; sc.onerror = () => no(new Error('Không tải được pdf.js (cần mạng lần đầu). Có thể lưu PDF thành .txt rồi nạp.')); document.head.append(sc); });
    pdfjs = window.pdfjsLib; pdfjs.GlobalWorkerOptions.workerSrc = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
  }
  const doc = await pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise;
  const out = [];
  for (let i = 1; i <= Math.min(doc.numPages, 500); i++) {
    onPage && onPage(i, doc.numPages);
    const tc = await (await doc.getPage(i)).getTextContent();
    let line = '', lastY = null; const lines = [];
    for (const it of tc.items) { const y = it.transform ? Math.round(it.transform[5]) : 0; if (lastY !== null && Math.abs(y - lastY) > 2) { lines.push(line); line = ''; } line += it.str + (it.hasEOL ? '\n' : ''); lastY = y; }
    lines.push(line);
    out.push(`[Trang ${i}]\n` + lines.join('\n').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim());
  }
  return out.join('\n\n');
}

// ---------- artifact ----------
/** Khung xem trước cách ly (sandbox allow-scripts, không cùng nguồn gốc với Studio) cho HTML, SVG, Mermaid, React. */
function previewFrame(kind, content) {
  const f = document.createElement('iframe'); f.className = 'artframe'; f.setAttribute('sandbox', 'allow-scripts'); f.setAttribute('referrerpolicy', 'no-referrer');
  f.srcdoc = window.ArtView ? window.ArtView.srcdoc(kind, content) : content; return f;
}
async function openArtifact(projectId, id, ver) {
  const { api, esc, md } = H;
  let a;
  try { a = (await api('GET', `/api/proj/artifact?project=${encodeURIComponent(projectId || '')}&id=${encodeURIComponent(id)}`)).artifact; } catch (e) { const sd = H.side('Artifact'); sd.innerHTML = `<p class="err">${esc(e.message)}</p>`; return; }
  const v = a.versions.find((x) => x.v === ver) || a.versions[a.versions.length - 1];
  const prev = a.versions[a.versions.indexOf(v) - 1];
  const sd = H.side((KIND_ICON[a.kind] || '📄') + ' ' + a.title, true);
  const tab = H.S.artTab || 'view';
  const viewable = ['html', 'svg', 'markdown', 'mermaid', 'react'].includes(a.kind);
  sd.innerHTML = `<div class="arthead"><select id="artVer">${[...a.versions].reverse().map((x) => `<option value="${x.v}" ${x.v === v.v ? 'selected' : ''}>v${x.v} · ${x.by === 'ai' ? 'AI' : 'Bạn'} · ${esc(x.note || '')} · ${new Date(x.at).toLocaleString('vi-VN', { hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit' })}</option>`).join('')}</select>
    <div class="seg">${viewable ? `<a data-tab="view" class="${tab === 'view' ? 'on' : ''}">Xem trước</a>` : ''}<a data-tab="code" class="${tab === 'code' || !viewable ? 'on' : ''}">Nội dung</a>${prev ? `<a data-tab="diff" class="${tab === 'diff' ? 'on' : ''}">Thay đổi</a>` : ''}<a data-tab="edit" class="${tab === 'edit' ? 'on' : ''}">Sửa</a></div>
    <span class="flex"></span><button class="ghost sm" id="artCopy">Sao chép</button><button class="ghost sm" id="artDl">Tải về</button></div>
    <div class="artbody" id="artBody"></div>
    <div class="row sm mut"><span>${esc(P.ART_KINDS[a.kind])} · ${a.versions.length} phiên bản · ${v.content.length.toLocaleString('vi-VN')} ký tự</span><span class="flex"></span>${v.v !== a.versions[a.versions.length - 1].v ? '<button class="ghost sm" id="artRestore">Khôi phục bản này</button>' : ''}<button class="ghost sm danger" id="artDel">Xoá</button></div>`;
  const body = $('artBody'); const t = !viewable && tab === 'view' ? 'code' : tab;
  if (t === 'view' && a.kind !== 'markdown') body.append(previewFrame(a.kind, v.content));
  else if (t === 'view') body.innerHTML = `<div class="md artmd">${md(v.content)}</div>`;
  else if (t === 'diff' && prev) body.innerHTML = `<pre class="artcode diff">${P.lineDiff(prev.content, v.content).map((x) => `<span class="d${x.t === '+' ? 'a' : x.t === '-' ? 'r' : ''}">${x.t} ${esc(x.s)}</span>`).join('\n')}</pre>`;
  else if (t === 'edit') { body.innerHTML = `<textarea id="artEd" class="artcode" spellcheck="false">${esc(v.content)}</textarea><div class="row"><input id="artNote" placeholder="Ghi chú phiên bản (tuỳ chọn)" style="flex:1"><button class="cta sm" id="artSave">Lưu phiên bản mới</button></div>`; $('artSave').onclick = async () => { await api('POST', '/api/proj/artifact/save', { projectId, id, content: $('artEd').value, note: $('artNote').value }); H.S.artTab = viewable ? 'view' : 'code'; openArtifact(projectId, id); H.refreshProjects(); }; }
  else body.innerHTML = `<pre class="artcode">${esc(v.content)}</pre>`;
  $('artVer').onchange = (e) => openArtifact(projectId, id, Number(e.target.value));
  sd.querySelectorAll('[data-tab]').forEach((x) => { x.onclick = () => { H.S.artTab = x.dataset.tab; openArtifact(projectId, id, v.v); }; });
  $('artCopy').onclick = () => { navigator.clipboard?.writeText(v.content); $('artCopy').textContent = 'Đã chép'; };
  $('artDl').onclick = () => { const ext = { html: 'html', svg: 'svg', mermaid: 'mmd', react: 'jsx', markdown: 'md', json: 'json', text: 'txt', code: ({ javascript: 'js', js: 'js', python: 'py', py: 'py', typescript: 'ts', ts: 'ts', css: 'css', sh: 'sh', bash: 'sh', sql: 'sql' })[(a.lang || '').toLowerCase()] || 'txt' }[a.kind]; const u = URL.createObjectURL(new Blob([v.content], { type: 'text/plain;charset=utf-8' })); const l = document.createElement('a'); l.href = u; l.download = a.title.replace(/[\\/:*?"<>|]/g, '_') + '.' + ext; l.click(); setTimeout(() => URL.revokeObjectURL(u), 1000); };
  if ($('artRestore')) $('artRestore').onclick = async () => { await api('POST', '/api/proj/artifact/restore', { projectId, id, version: v.v }); openArtifact(projectId, id); };
  $('artDel').onclick = async () => { if (!confirm(`Xoá artifact "${a.title}" và mọi phiên bản?`)) return; await api('POST', '/api/proj/artifact/remove', { projectId, id }); H.closeSide(); H.refreshProjects(); };
}

// ---------- định kỳ ----------
async function renderSchedules(el, editId) {
  const { S, esc, api } = H;
  const [d, fl, ag] = await Promise.all([api('GET', '/api/threads/schedules').catch(() => ({ schedules: [], flows: [] })), api('GET', '/api/flow/flows').catch(() => ({ flows: [] })), api('GET', '/api/flow/agents').catch(() => ({ agents: [] }))]);
  const list = d.schedules || []; const runs = S.threads.filter((t) => t.scheduleId).slice(0, 12);
  const ed = editId === 'new' ? P.cleanSchedule({ name: '', projectId: S.projectId || '', when: { kind: 'daily', time: '08:00' } }) : list.find((s) => s.id === editId);
  const projName = (id) => { const p = S.projects.find((x) => x.id === id); return p ? p.icon + ' ' + p.name : 'Không thuộc dự án'; };
  const tgt = (s) => s.target.kind === 'flow' ? '🔀 Flow ' + ((fl.flows || []).find((f) => f.id === s.target.flowId) || { name: s.target.flowId }).name : s.target.kind === 'agent' ? '🤖 Agent ' + ((ag.agents || []).find((a) => a.id === s.target.agentId) || { name: s.target.agentId }).name : '💬 ' + s.target.prompt.slice(0, 80);
  const when = ed ? ed.when : null;
  el.innerHTML = `<div class="page"><div class="pagein">
    <div class="row"><p class="mut" style="margin:0;flex:1">Việc lặp lại cho AI Socin: đến giờ, S Hub mở một <b>luồng mới</b> (trong dự án nếu có) để làm việc đó, rồi báo kết quả về khung chính. S Hub cần đang chạy trên máy; máy tắt lâu thì bỏ lần lỡ. Có thể nói với trợ lý: "mỗi sáng 8h tổng hợp tình hình máy".</p><button class="cta" id="scNew">＋ Việc định kỳ</button></div>
    ${ed ? `<div class="box form scform">
      <div class="row"><label style="flex:1">Tên<input id="scName" value="${esc(ed.name)}" placeholder="Ví dụ: Báo cáo sáng"></label><label>Dự án<select id="scProj"><option value="">Không thuộc dự án</option>${S.projects.map((p) => `<option value="${esc(p.id)}" ${p.id === ed.projectId ? 'selected' : ''}>${esc(p.icon + ' ' + p.name)}</option>`).join('')}</select></label></div>
      <div class="row"><label>Việc<select id="scKind"><option value="prompt" ${ed.target.kind === 'prompt' ? 'selected' : ''}>Yêu cầu cho AI</option><option value="flow" ${ed.target.kind === 'flow' ? 'selected' : ''}>Chạy flow</option><option value="agent" ${ed.target.kind === 'agent' ? 'selected' : ''}>Giao cho agent</option></select></label>
        <label id="scFlowL" style="flex:1" ${ed.target.kind === 'flow' ? '' : 'hidden'}>Flow<select id="scFlow">${(fl.flows || []).map((f) => `<option value="${esc(f.id)}" ${f.id === ed.target.flowId ? 'selected' : ''}>${esc((f.icon || '') + ' ' + f.name)}</option>`).join('') || '<option value="">Chưa có flow</option>'}</select></label>
        <label id="scAgL" style="flex:1" ${ed.target.kind === 'agent' ? '' : 'hidden'}>Agent<select id="scAg">${(ag.agents || []).map((a) => `<option value="${esc(a.id)}" ${a.id === ed.target.agentId ? 'selected' : ''}>${esc((a.icon || '') + ' ' + a.name)}</option>`).join('') || '<option value="">Chưa có agent</option>'}</select></label></div>
      <label><span id="scPromptL">${ed.target.kind === 'prompt' ? 'Yêu cầu mỗi lần chạy' : 'Dữ liệu vào / việc giao (tuỳ chọn)'}</span><textarea id="scPrompt" rows="3" placeholder="Ví dụ: Xem trạng thái S Hub, VPS và kiểm thử gần đây, tóm tắt 5 gạch đầu dòng, việc nào lỗi thì nêu cách xử lý.">${esc(ed.target.prompt)}</textarea></label>
      <div class="row"><label style="flex:1">Lịch (gõ tự nhiên)<input id="scWhenText" placeholder="8h sáng hằng ngày · thứ 2 và thứ 6 lúc 9:30 · mỗi 30 phút · 0 9 * * 1-5"></label><span class="tag ok" id="scWhenDesc">${esc(P.describeWhen(when))}</span></div>
      <div class="row whenrow"><select id="scWk"><option value="daily">Hằng ngày</option><option value="weekly">Hằng tuần</option><option value="hourly">Mỗi giờ</option><option value="every">Mỗi N phút</option><option value="cron">Cron</option><option value="once">Một lần</option></select>
        <input id="scTime" type="time" value="${esc(when.time)}"><span id="scDays">${P.DAYS.map((x, i) => `<label class="day"><input type="checkbox" value="${i}" ${when.days.includes(i) ? 'checked' : ''}>${x}</label>`).join('')}</span>
        <input id="scMin" type="number" min="0" max="59" value="${when.minute}" title="phút" style="width:70px"><input id="scEvery" type="number" min="5" max="1440" value="${when.every}" title="phút" style="width:80px"><input id="scCron" value="${esc(when.cron)}" placeholder="phút giờ ngày tháng thứ" style="width:170px"><input id="scAt" type="datetime-local" value="${when.at ? new Date(when.at - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16) : ''}"></div>
      <div class="row"><label>Quyền của luồng<select id="scMode"><option value="read" ${ed.mode === 'read' ? 'selected' : ''}>Chỉ xem</option><option value="edit" ${ed.mode === 'edit' ? 'selected' : ''}>Xem và thao tác</option><option value="full" ${ed.mode === 'full' ? 'selected' : ''}>Đầy đủ (lệnh lớn vẫn chờ bạn duyệt)</option></select></label><span class="flex"></span><span class="err" id="scErr"></span><button class="ghost" id="scCancel">Huỷ</button><button class="cta" id="scSave">Lưu</button></div>
    </div>` : ''}
    <div class="cards">${list.map((s) => `<div class="pcard sched ${s.enabled ? '' : 'off'}"><div class="hd"><span class="ic">⏰</span><b>${esc(s.name)}</b><span class="flex"></span><label class="sw sm"><input type="checkbox" data-tog="${esc(s.id)}" ${s.enabled ? 'checked' : ''}> Bật</label></div>
      <p>${esc(tgt(s))}</p><div class="ft"><span class="tag ok">${esc(s.desc)}</span><span class="tag">${esc(projName(s.projectId))}</span></div>
      <div class="ft mut sm">${s.enabled && s.next ? 'Lần tới: ' + new Date(s.next).toLocaleString('vi-VN') : 'Đang tắt'}${s.runs ? ` · đã chạy ${s.runs} lần, lần cuối ${esc(P.THREAD_STATUS[s.lastStatus] || s.lastStatus || '')}` : ''}</div>
      <div class="ft"><button class="ghost sm" data-run="${esc(s.id)}">▶ Chạy ngay</button><button class="ghost sm" data-ed="${esc(s.id)}">Sửa</button>${s.lastThreadId ? `<button class="ghost sm" data-th="${esc(s.lastThreadId)}">Luồng gần nhất</button>` : ''}<span class="flex"></span><button class="ghost sm" data-rm="${esc(s.id)}">Xoá</button></div></div>`).join('') || (ed ? '' : '<p class="mut">Chưa có việc định kỳ nào.</p>')}</div>
    ${(d.flows || []).length ? `<h2>Lịch trong Flow (bước Bắt đầu hằng ngày)</h2><div class="pjlist">${d.flows.map((f) => `<div class="pjrow" data-flow="${esc(f.flowId)}"><span class="ic">${esc(f.icon || '🔀')}</span><b>${esc(f.name)}</b><span class="tag">${esc(f.desc)}</span><span class="mut sm">lần tới ${new Date(f.next).toLocaleString('vi-VN', { hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit' })}</span></div>`).join('')}</div>` : ''}
    <h2>Lần chạy gần đây</h2>
    <div class="pjlist">${runs.map((t) => `<div class="pjrow" data-th="${esc(t.id)}"><span class="st st-${t.status}">${ST_ICON[t.status]}</span><b>${esc(t.title)}</b><span class="tag">${esc(P.THREAD_STATUS[t.status])}</span><span class="mut sm">${esc((t.summary || t.error || '').slice(0, 90))}</span><span class="mut sm">${ago(t.updatedAt)}</span></div>`).join('') || '<p class="mut sm">Chưa có lần chạy nào.</p>'}</div>
  </div></div>`;
  const q = (s) => el.querySelectorAll(s);
  $('scNew').onclick = () => renderSchedules(el, 'new');
  q('[data-ed]').forEach((b) => { b.onclick = () => renderSchedules(el, b.dataset.ed); });
  q('[data-th]').forEach((b) => { b.onclick = () => H.openThread(b.dataset.th); });
  q('[data-flow]').forEach((b) => { b.onclick = () => H.go('flows', b.dataset.flow); });
  q('[data-run]').forEach((b) => { b.onclick = async () => { try { const r = await api('POST', '/api/threads/schedules/run', { id: b.dataset.run }); H.pollNow(); H.openThread(r.thread.id); } catch (e) { alert(e.message); } }; });
  q('[data-rm]').forEach((b) => { b.onclick = async () => { if (!confirm('Xoá việc định kỳ này?')) return; await api('POST', '/api/threads/schedules/remove', { id: b.dataset.rm }); renderSchedules(el); }; });
  q('[data-tog]').forEach((b) => { b.onchange = async () => { const s = list.find((x) => x.id === b.dataset.tog); await api('POST', '/api/threads/schedules/save', { schedule: { ...s, enabled: b.checked } }); renderSchedules(el); }; });
  if (!ed) return;
  const wk = $('scWk'); wk.value = when.kind;
  const showWhen = () => { const k = wk.value; $('scTime').hidden = !['daily', 'weekly'].includes(k); $('scDays').hidden = k !== 'weekly'; $('scMin').hidden = k !== 'hourly'; $('scEvery').hidden = k !== 'every'; $('scCron').hidden = k !== 'cron'; $('scAt').hidden = k !== 'once'; $('scWhenDesc').textContent = P.describeWhen(readWhen()); };
  const readWhen = () => ({ kind: wk.value, time: $('scTime').value || '08:00', days: [...$('scDays').querySelectorAll('input:checked')].map((x) => +x.value), minute: +$('scMin').value, every: +$('scEvery').value, cron: $('scCron').value, at: $('scAt').value ? new Date($('scAt').value).getTime() : 0 });
  const setWhen = (w) => { wk.value = w.kind; $('scTime').value = w.time; $('scMin').value = w.minute; $('scEvery').value = w.every; $('scCron').value = w.cron; $('scDays').querySelectorAll('input').forEach((x) => { x.checked = w.days.includes(+x.value); }); showWhen(); };
  el.querySelectorAll('.whenrow input, .whenrow select').forEach((x) => { x.oninput = showWhen; x.onchange = showWhen; });
  $('scWhenText').oninput = () => { const t = $('scWhenText').value.trim(); if (t.length >= 3) setWhen(P.parseWhen(t)); };
  $('scKind').onchange = () => { const k = $('scKind').value; $('scFlowL').hidden = k !== 'flow'; $('scAgL').hidden = k !== 'agent'; $('scPromptL').textContent = k === 'prompt' ? 'Yêu cầu mỗi lần chạy' : 'Dữ liệu vào / việc giao (tuỳ chọn)'; };
  showWhen();
  $('scCancel').onclick = () => renderSchedules(el);
  $('scSave').onclick = async () => {
    const s = { ...(editId === 'new' ? {} : ed), name: $('scName').value.trim() || 'Việc định kỳ', projectId: $('scProj').value, target: { kind: $('scKind').value, prompt: $('scPrompt').value, flowId: $('scFlow').value, agentId: $('scAg').value }, when: readWhen(), mode: $('scMode').value, enabled: editId === 'new' ? true : ed.enabled };
    try { await api('POST', '/api/threads/schedules/save', { schedule: s }); renderSchedules(el); } catch (e) { $('scErr').textContent = e.message; }
  };
}

window.ProjUI = { init(h) { H = h; }, renderList, renderImport, openProject, openArtifact, previewFrame, renderSchedules, ST_ICON, KIND_ICON, ago };
})();
