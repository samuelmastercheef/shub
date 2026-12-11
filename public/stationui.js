// Trang Máy trạm trên chính máy trạm: ghép cặp, bật/tắt, mức quyền tối đa cho máy khác, nhật ký việc được giao từ xa.
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const api = async (method, p, data) => { const r = await fetch(p, { method, headers: { 'content-type': 'application/json' }, body: data ? JSON.stringify(data) : undefined }); let j = {}; try { j = await r.json(); } catch {} if (!r.ok) throw new Error(j.error || 'HTTP ' + r.status); return j; };
const hm = (t) => new Date(t).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' });
let S = null, busy = false, AIM = [];
const MODES = { read: 'Chỉ xem (không thao tác)', edit: 'Xem và thao tác (lệnh lớn vẫn hỏi)', full: 'Đầy đủ (lệnh lớn vẫn hỏi)' };

async function load() { S = await api('GET', '/api/station/status'); AIM = S.aiSource ? (await api('GET', '/api/station/ai-models').catch(() => ({ models: [] }))).models : []; render(); }
function render() {
  const p = $('pill');
  p.textContent = !S.paired ? 'Chưa ghép cặp' : !S.enabled ? 'Đang tắt' : S.connected ? 'Đang kết nối' : 'Đang nối lại…';
  const root = $('root');
  if (!S.paired) {
    root.innerHTML = `
    <div class="box stbig"><div class="ic">🛰</div><div style="flex:1"><b>Biến máy này thành máy trạm</b>
      <div class="mut">Chat với Socin Studio trên máy này từ laptop, điện thoại hay trình duyệt khác, giống Claude Code Remote. Máy này tự nối ra Socin, không cần mở cổng. Model, Socin Code, Flow, Agent, file và lệnh đều chạy ở đây; Socin chỉ chuyển chữ.</div></div></div>
    ${S.lastError ? `<div class="box" style="border-color:var(--bad)"><b style="color:var(--bad)">${esc(S.lastError)}</b></div>` : ''}
    <div class="grid2">
      <div class="box form"><b>Cách 1 · Một chạm</b>
        <div class="mut sm">${S.canAccountPair ? 'Studio đang đăng nhập Socin: bấm là xong, máy trạm gắn với tài khoản đó.' : 'Cần đăng nhập Socin trong Studio trước (góc trái dưới ở màn Trò chuyện).'}</div>
        <label>Tên máy trạm<input id="nm1" value="${esc(S.hostname)}" maxlength="60"></label>
        <div class="row"><button class="cta" id="one" ${S.canAccountPair ? '' : 'disabled'}>Bật máy trạm</button></div></div>
      <div class="box form"><b>Cách 2 · Mã ghép cặp</b>
        <ol class="how"><li>Trên máy khác: đăng nhập Socin → <b>Máy trạm</b> → <b>Tạo mã ghép cặp</b>.</li><li>Gõ mã 8 ký tự vào đây (hết hạn sau 10 phút).</li></ol>
        <label>Mã ghép cặp<input id="code" class="code" placeholder="ABCD-EFGH" maxlength="9" autocomplete="off"></label>
        <label>Tên máy trạm<input id="nm2" value="${esc(S.hostname)}" maxlength="60"></label>
        <details class="sm"><summary>Địa chỉ Socin khác</summary><label>Địa chỉ<input id="base" placeholder="https://app.socin.org" value="${esc(S.baseUrl)}"></label></details>
        <div class="row"><button class="cta" id="pair">Ghép cặp</button></div></div>
    </div>
    <div class="box"><b>An toàn</b><ul class="how"><li>Mỗi máy trạm có khoá riêng (lưu trên máy này, mode 600), gỡ trên web là thu hồi ngay.</li><li>Lệnh thay đổi lớn, sửa file, chạy lệnh luôn hiện nút <b>Cho phép</b> ở máy đang chat.</li><li>Bạn đặt mức quyền tối đa máy khác được dùng; có thể tắt Socin Code cho máy khác.</li><li>Ảnh gửi bản thu nhỏ; bản sao lịch sử dạng chữ trên Socin tắt được cho từng máy.</li></ul></div>`;
    $('one').onclick = () => act(async () => { await api('POST', '/api/station/pair-account', { name: $('nm1').value }); });
    $('pair').onclick = () => act(async () => { await api('POST', '/api/station/pair', { code: $('code').value, name: $('nm2').value, baseUrl: $('base').value }); });
    $('code').oninput = (e) => { const v = e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8); e.target.value = v.length > 4 ? v.slice(0, 4) + '-' + v.slice(4) : v; };
    return;
  }
  root.innerHTML = `
  <div class="box stbig"><div class="ic">🛰</div><div style="flex:1"><b><span class="dot ${S.connected && S.enabled ? 'on' : ''}"></span>${esc(S.name)}</b>
    <div class="mut">${!S.enabled ? 'Đang tắt: máy khác không gửi việc tới được.' : S.connected ? `Đang kết nối ${esc(S.baseUrl)}${S.user ? ' · tài khoản ' + esc(S.user) : ''}. Sẵn sàng nhận việc từ máy khác.` : esc(S.lastError || 'Đang nối lại…')}</div></div>
    <div class="row"><a class="pill" href="${esc(S.stationUrl)}" target="_blank" rel="noopener">Mở chat trên web ↗</a></div></div>
  <div class="grid2">
    <div class="box form"><b>Cài đặt</b>
      <label><span><input type="checkbox" id="en" ${S.enabled ? 'checked' : ''}> Nhận việc từ máy khác</span></label>
      <label>Quyền tối đa cho máy khác<select id="mx">${Object.entries(MODES).map(([k, v]) => `<option value="${k}" ${k === S.maxMode ? 'selected' : ''}>${v}</option>`).join('')}</select></label>
      <label><span><input type="checkbox" id="ac" ${S.allowCode ? 'checked' : ''}> Cho máy khác dùng Socin Code (đọc, sửa file, chạy lệnh trong thư mục dự án; luôn hỏi trước)</span></label>
      <label><span><input type="checkbox" id="ais" ${S.aiSource ? 'checked' : ''}> Cho Socin dùng model trên máy này làm nguồn AI cho các dự án (cổng API AI)</span></label>
      ${S.aiSource ? `<div class="mut sm">Dự án gọi app.socin.org bằng khoá Socin cấp; Socin chuyển yêu cầu xuống đây, máy chạy bằng Ollama rồi trả chữ về. Không kèm lệnh, file hay dự án nào của máy này. Máy tắt hoặc bận thì Socin chuyển nhà cung cấp dự phòng.</div>
      <label>Số yêu cầu cùng lúc<select id="aimx">${[1, 2, 3, 4].map((n) => `<option ${n === S.aiMax ? 'selected' : ''}>${n}</option>`).join('')}</select></label>
      <div class="sm" id="aimods">${AIM.length ? AIM.map((m) => `<label><span><input type="checkbox" data-aim="${esc(m)}" ${!S.aiModels.length || S.aiModels.includes(m) ? 'checked' : ''}> ${esc(m)}</span></label>`).join('') : '<span class="mut">Chưa thấy model nào trong Ollama.</span>'}</div>
      <div class="mut sm">Đã phục vụ ${S.aiRun.served} yêu cầu${S.aiRun.failed ? `, lỗi ${S.aiRun.failed}` : ''}${S.aiRun.running ? `, đang chạy ${S.aiRun.running}` : ''}${S.aiRun.last ? ` · lần cuối ${esc(S.aiRun.last.model)} ${(S.aiRun.last.ms / 1000).toFixed(1)} giây` : ''}.</div>` : ''}
      <div class="row"><button class="ghost sm" id="unpair">Gỡ ghép cặp</button></div></div>
    <div class="box"><b>Đang làm</b>${S.running.length ? `<ul class="log">${S.running.map((r) => `<li><span class="flex">⏳ ${esc(r.title || r.sid)}</span><button class="ghost sm" data-stop="${esc(r.sid)}">Dừng</button></li>`).join('')}</ul>` : '<p class="mut sm">Không có việc nào đang chạy.</p>'}
      <b>Cuộc trò chuyện từ xa</b>${S.sessions.length ? `<ul class="log">${S.sessions.map((s) => `<li><time>${s.updated ? hm(s.updated) : ''}</time><span>${s.kind === 'code' ? '⌨️ ' : '💬 '}${esc(s.title || s.sid)}</span></li>`).join('')}</ul>` : '<p class="mut sm">Chưa có.</p>'}</div>
  </div>
  <div class="box"><b>Nhật ký</b>${S.log.length ? `<ul class="log">${S.log.map((l) => `<li><time>${hm(l.at)}</time><span class="${esc(l.kind)}">${esc(l.text)}</span></li>`).join('')}</ul>` : '<p class="mut sm">Chưa có hoạt động.</p>'}</div>`;
  $('en').onchange = (e) => act(() => api('POST', '/api/station/config', { enabled: e.target.checked }));
  $('mx').onchange = (e) => act(() => api('POST', '/api/station/config', { maxMode: e.target.value }));
  $('ac').onchange = (e) => act(() => api('POST', '/api/station/config', { allowCode: e.target.checked }));
  $('ais').onchange = (e) => act(() => api('POST', '/api/station/config', { aiSource: e.target.checked }));
  if ($('aimx')) $('aimx').onchange = (e) => act(() => api('POST', '/api/station/config', { aiMax: Number(e.target.value) }));
  root.querySelectorAll('[data-aim]').forEach((c) => { c.onchange = () => act(() => api('POST', '/api/station/config', { aiModels: [...root.querySelectorAll('[data-aim]')].filter((x) => x.checked).map((x) => x.dataset.aim) })); });
  $('unpair').onclick = () => { if (confirm('Gỡ ghép cặp? Máy khác sẽ không chat với máy này được nữa cho tới khi ghép lại.')) act(() => api('POST', '/api/station/unpair', {})); };
  root.querySelectorAll('[data-stop]').forEach((b) => { b.onclick = () => act(() => api('POST', '/api/station/stop', { sid: b.dataset.stop })); });
}
async function act(fn) { if (busy) return; busy = true; try { await fn(); } catch (e) { alert(e.message); } finally { busy = false; await load(); } }
load().catch((e) => { $('root').innerHTML = `<p class="mut">Lỗi: ${esc(e.message)}</p>`; });
setInterval(() => { if (!busy && !document.hidden && !document.activeElement.matches('input,select')) load().catch(() => {}); }, 4000);
