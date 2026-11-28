// Dải thông báo cập nhật hiện ngay trên trang Socin Studio (ngoài thông báo hệ thống và menu khay).
'use strict';

function bannerScript(u) {
  const esc = (s) => String(s || '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  let text = '', btn = '', later = true;
  if (!u || u.phase === 'none') return `(()=>{const b=document.getElementById('socin-desktop-update');if(b)b.remove();})()`;
  if (u.phase === 'available') { text = `Có bản Socin Studio mới <b>${esc(u.version)}</b> (đang dùng ${esc(u.current)}).`; btn = 'Cập nhật'; }
  else if (u.phase === 'downloading') { text = `Đang tải bản ${esc(u.version)}… ${Math.round(u.percent || 0)}%`; later = false; }
  else if (u.phase === 'ready') { text = `Đã tải xong bản ${esc(u.version)}. Khởi động lại để cài, máy trạm tự nối lại.`; btn = 'Khởi động lại'; }
  else if (u.phase === 'manual') { text = `Có bản ${esc(u.version)}. Máy này chưa tự cài được (${esc(u.reason)}).`; btn = 'Tải bản cài'; }
  else return '';
  const html = `<span>${text}</span>${btn ? `<button data-act="go">${btn}</button>` : ''}${later ? '<button data-act="later" class="l">Để sau</button>' : ''}`;
  return `(()=>{let b=document.getElementById('socin-desktop-update');
if(!b){b=document.createElement('div');b.id='socin-desktop-update';
b.style.cssText='position:fixed;left:0;right:0;margin:0 auto;width:fit-content;top:12px;z-index:2147483647;display:flex;gap:10px;align-items:center;max-width:calc(100% - 32px);padding:10px 14px;border-radius:12px;background:#0B7F8F;color:#fff;font:14px/1.4 "Be Vietnam Pro",system-ui,sans-serif;box-shadow:0 6px 24px rgba(0,0,0,.25)';
const st=document.createElement('style');st.textContent='#socin-desktop-update button{border:0;border-radius:8px;padding:6px 12px;font:inherit;font-weight:600;cursor:pointer;background:#FFB020;color:#10212a}#socin-desktop-update button.l{background:transparent;color:#fff;text-decoration:underline;font-weight:400}';
b.appendChild(st);const c=document.createElement('div');c.className='c';c.style.cssText='display:flex;gap:10px;align-items:center;flex-wrap:wrap';b.appendChild(c);
b.addEventListener('click',(e)=>{const a=e.target&&e.target.dataset&&e.target.dataset.act;if(!a||!window.socinDesktop)return;if(a==='go')window.socinDesktop.installUpdate();else{window.socinDesktop.skipUpdate();b.remove();}});
document.body.appendChild(b);}
b.querySelector('.c').innerHTML=${JSON.stringify(html)};})()`;
}

module.exports = { bannerScript };
