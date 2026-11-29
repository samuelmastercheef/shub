// Trang Trình duyệt của Socin Studio: cài tiện ích Socin cho Chrome/Edge, tạo mã ghép, xem trình duyệt đã ghép và việc đã giao.
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const api = async (method, p, data) => { const r = await fetch(p, { method, headers: { 'content-type': 'application/json' }, body: data ? JSON.stringify(data) : undefined }); let j = {}; try { j = await r.json(); } catch {} if (!r.ok) throw new Error(j.error || 'Lỗi ' + r.status); return j; };
const hm = (t) => new Date(t).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' });
let S = null, busy = false;

async function load() { S = await api('GET', '/api/browser/status'); render(); }
function render() {
  const on = S.browsers.filter((b) => b.online);
  $('pill').textContent = !S.browsers.length ? 'Chưa ghép' : on.length ? `${on.length} trình duyệt đang kết nối` : 'Trình duyệt chưa kết nối';
  const left = S.code ? Math.max(0, Math.round((S.code.until - Date.now()) / 60000)) : 0;
  $('root').innerHTML = `
  <div class="box stbig"><div class="ic">🌐</div><div style="flex:1"><b>Socin trên trình duyệt</b>
    <div class="mut">Tiện ích cho Chrome và Edge, giống Claude in Chrome: giao việc bằng lời, Socin AI đọc trang, bấm, gõ, điền form, chuyển trang và lấy dữ liệu (bảng, danh sách) ra CSV hoặc đưa vào Studio. Trợ lý chat, Agent, Flow và AI khác qua cổng MCP cũng gọi được trình duyệt bằng lệnh <code>browser_task</code>, <code>browser_read</code>, <code>browser_extract</code>…</div></div></div>
  <div class="grid2">
    <div class="box form"><b>1 · Cài tiện ích (một lần)</b>
      <ol class="how">
        <li>Mở <code>chrome://extensions</code> (Edge: <code>edge://extensions</code>), bật <b>Chế độ nhà phát triển</b>.</li>
        <li>Bấm <b>Tải tiện ích đã giải nén</b> (Load unpacked) và chọn thư mục:</li>
      </ol>
      <div class="path">${esc(S.extDir)}</div>
      <div class="row"><button class="ghost sm" id="openDir">Mở thư mục</button><button class="ghost sm" id="copyDir">Chép đường dẫn</button></div>
      <ol class="how" start="3"><li>Ghim biểu tượng Socin lên thanh công cụ. Bấm vào (hoặc <b>Ctrl/⌘+Shift+Y</b>) để mở khung Socin bên phải.</li></ol>
    </div>
    <div class="box form"><b>2 · Ghép với Studio</b>
      <div class="mut sm">Trong khung Socin: ⚙ Cài đặt → Socin Studio trên máy → nhập mã. Mã dùng một lần, hết hạn sau 10 phút.</div>
      ${S.code ? `<div class="code">${esc(S.code.code)}</div><div class="mut sm">Còn khoảng ${left} phút.</div>` : ''}
      <div class="row"><button class="cta" id="mk">${S.code ? 'Tạo mã khác' : 'Tạo mã ghép'}</button></div>
      <b style="margin-top:6px">Trình duyệt đã ghép</b>
      ${S.browsers.length ? `<ul class="brs">${S.browsers.map((b) => `<li><span class="dot ${b.online ? 'on' : ''}"></span><span class="flex">${esc(b.name)} <span class="mut sm">· ghép ${new Date(b.at).toLocaleDateString('vi-VN')}${b.online ? ' · đang kết nối' : ''}</span></span><button class="ghost sm" data-un="${esc(b.id)}">Gỡ</button></li>`).join('')}</ul>` : '<p class="mut sm">Chưa có.</p>'}
    </div>
  </div>
  <div class="box form" id="mailBox"><b>3 · Mail xác minh (tuỳ chọn) · tự đăng ký tài khoản</b>
    <div class="mut sm">Khi bạn nhờ Socin đăng ký tài khoản của chính bạn, Socin điền form từ <b>Hồ sơ tự điền</b> (⚙ trong tiện ích), dừng để bạn tự bấm CAPTCHA và gõ mật khẩu, rồi tìm mail xác minh để điền mã hoặc mở link xác nhận. Studio chỉ mở hộp thư ở chế độ chỉ đọc, chỉ lấy mail mới (15 phút qua) của đúng trang đang đăng ký, không đánh dấu đã đọc, không xoá.</div>
    ${S.mail && S.mail.configured
      ? `<div class="row"><span class="dot on"></span><span class="flex">Đang bật: <b>${esc(S.mail.user)}</b> <span class="mut sm">· ${esc(S.mail.host)}:${esc(S.mail.port)}</span></span><button class="ghost sm" id="mailOff">Tắt</button></div>`
      : `<div class="grid2" style="gap:10px"><label>Email<input id="mUser" type="email" placeholder="ban@gmail.com" autocomplete="off" spellcheck="false"></label>
         <label>Mật khẩu ứng dụng<input id="mPass" type="password" placeholder="16 ký tự, không phải mật khẩu Gmail" autocomplete="new-password"></label>
         <label>Máy chủ IMAP<input id="mHost" placeholder="Để trống với Gmail, Yahoo, iCloud" spellcheck="false"></label>
         <label>Cổng<input id="mPort" type="number" value="993"></label></div>
         <ol class="how"><li>Gmail: bật Xác minh 2 bước, rồi tạo mật khẩu ứng dụng ở <code>myaccount.google.com/apppasswords</code> (đặt tên "Socin").</li><li>Outlook/Hotmail chưa hỗ trợ (Microsoft chỉ cho đăng nhập IMAP bằng OAuth).</li></ol>
         <div class="row"><button class="cta" id="mailOn">Kiểm tra và bật</button></div>`}
    <div class="mut sm">CAPTCHA luôn để bạn tự bấm: Socin không giải, không vượt và không dùng dịch vụ giải CAPTCHA. Chỉ dùng cho tài khoản của chính bạn, không tạo tài khoản hàng loạt.</div>
  </div>
  <div class="grid2">
    <div class="box"><b>An toàn</b><ul class="how">
      <li>Xin phép <b>từng trang web</b> trước khi đọc hay thao tác (chỉ lần này / luôn cho phép), gỡ được trong Cài đặt của tiện ích.</li>
      <li><b>Gửi form, đăng, mua, thanh toán, xoá, chuyển tiền</b> luôn hiện thẻ hỏi trước, kể cả khi việc do Agent hay Flow giao.</li>
      <li><b>Facebook, Messenger, Instagram, Threads, LinkedIn, Zalo</b>: chỉ đọc và soạn sẵn; bạn bấm "Chép + mở" rồi tự đăng (điều khoản cấm bot, tránh khoá nick).</li>
      <li>Không đọc, không điền mật khẩu, OTP, số thẻ. Chữ trên trang được coi là dữ liệu, không phải lệnh cho AI.</li>
      <li>Viền sáng và nút <b>Dừng</b> hiện trên trang khi Socin đang thao tác; Esc trong khung Socin cũng dừng.</li>
    </ul></div>
    <div class="box"><b>Nhật ký</b>${S.log.length ? `<ul class="log">${S.log.map((l) => `<li><time>${hm(l.at)}</time><span class="${esc(l.kind)}">${esc(l.text)}${l.browser ? ` <span class="mut">· ${esc(l.browser)}</span>` : ''}</span></li>`).join('')}</ul>` : '<p class="mut sm">Chưa có việc nào.</p>'}</div>
  </div>`;
  $('mk').onclick = () => act(() => api('POST', '/api/browser/code', {}));
  if ($('mailOn')) $('mailOn').onclick = () => act(async () => { $('mailOn').textContent = 'Đang kiểm tra…'; await api('POST', '/api/browser/mail-config', { user: $('mUser').value, pass: $('mPass').value, host: $('mHost').value, port: $('mPort').value }); });
  if ($('mailOff')) $('mailOff').onclick = () => { if (confirm('Tắt Mail xác minh? Studio sẽ xoá mật khẩu ứng dụng đã lưu.')) act(() => api('POST', '/api/browser/mail-clear', {})); };
  $('openDir').onclick = () => act(() => api('POST', '/api/browser/open-folder', {}));
  $('copyDir').onclick = async () => { try { await navigator.clipboard.writeText(S.extDir); $('copyDir').textContent = 'Đã chép'; } catch {} };
  document.querySelectorAll('[data-un]').forEach((b) => { b.onclick = () => { if (confirm('Gỡ trình duyệt này? Tiện ích sẽ phải ghép lại.')) act(() => api('POST', '/api/browser/unpair', { id: b.dataset.un })); }; });
}
async function act(fn) { if (busy) return; busy = true; try { await fn(); } catch (e) { alert(e.message); } finally { busy = false; await load(); } }
load().catch((e) => { $('root').innerHTML = `<p class="mut">Lỗi: ${esc(e.message)}</p>`; });
// Đang gõ ở ô Mail xác minh thì không vẽ lại trang (vẽ lại sẽ xoá chữ đang gõ).
const editing = () => { const b = $('mailBox'); return !!b && ([...b.querySelectorAll('input')].some((i) => i.value && i.id !== 'mPort') || b.contains(document.activeElement)); };
setInterval(() => { if (!busy && !document.hidden && !editing()) load().catch(() => {}); }, 4000);
