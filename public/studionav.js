// Socin Studio: thanh trái dùng chung (Trò chuyện, Code, Trình duyệt, Máy trạm).
// Bốn mục chính luôn hiện (Trò chuyện, Dự án, Socin Code, Thư viện); các công cụ ít dùng gom vào nhóm "Công cụ" (nhớ mở/đóng). Thanh trái thu gọn được.
// Trang chat dùng data-view (chat.js gắn sự kiện), trang khác dùng liên kết /#view.
(() => {
'use strict';
const nav = document.getElementById('railnav');
if (!nav) return;
const page = nav.dataset.page || 'chat';
const onChat = page === 'chat';
const store = { get(k, d) { try { const v = localStorage.getItem(k); return v === null ? d : JSON.parse(v); } catch { return d; } }, set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} } };

const P = 'fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"';
const svg = (d) => `<svg viewBox="0 0 24 24" width="18" height="18" ${P} aria-hidden="true">${d}</svg>`;
const ICON = {
  chat: svg('<path d="M4 5h16v11H9l-5 4z"/>'),
  projects: svg('<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>'),
  code: svg('<path d="m8 8-4 4 4 4M16 8l4 4-4 4M13.5 5l-3 14"/>'),
  flows: svg('<circle cx="6" cy="6" r="2.5"/><circle cx="18" cy="18" r="2.5"/><circle cx="18" cy="6" r="2.5"/><path d="M8.5 6h7M18 8.5v7"/>'),
  agents: svg('<rect x="5" y="8" width="14" height="11" rx="3"/><path d="M12 4v4M9.5 13h0M14.5 13h0"/>'),
  schedules: svg('<circle cx="12" cy="12" r="8"/><path d="M12 8v4l3 2"/>'),
  browser: svg('<circle cx="12" cy="12" r="8"/><path d="M4 12h16M12 4c2.5 2.5 2.5 13.5 0 16M12 4c-2.5 2.5-2.5 13.5 0 16"/>'),
  terminal: svg('<rect x="3" y="4" width="18" height="16" rx="2"/><path d="m7 9 3 3-3 3M13 15h4"/>'),
  station: svg('<rect x="3" y="5" width="18" height="12" rx="2"/><path d="M8 21h8M12 17v4"/>'),
  apps: svg('<rect x="4" y="4" width="6" height="6" rx="1.5"/><rect x="14" y="4" width="6" height="6" rx="1.5"/><rect x="4" y="14" width="6" height="6" rx="1.5"/><rect x="14" y="14" width="6" height="6" rx="1.5"/>'),
  plugins: svg('<path d="M4 19V5M9 19V5M14 19l-2-14M17 5l3 14"/>'),
  more: svg('<path d="m9 6 6 6-6 6"/>'),
  side: svg('<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M9 4v16"/>'),
};
window.StudioIcon = ICON;

// [id, nhãn, view trong chat (hoặc null), địa chỉ khi ở trang khác, trang]
const MAIN = [
  ['chat', 'Trò chuyện', 'chat', '/', 'chat'],
  ['projects', 'Dự án', 'projects', '/#projects', null],
  ['code', 'Socin Code', null, '/code.html', 'code'],
  ['plugins', 'Thư viện', 'plugins', '/#plugins', null],
];
const TOOLS = [
  ['flows', 'Flow', 'flows', '/#flows', null],
  ['agents', 'Agent', 'agents', '/#agents', null],
  ['schedules', 'Định kỳ', 'schedules', '/#schedules', null],
  ['browser', 'Trình duyệt', null, '/browser.html', 'browser'],
  ['terminal', 'S Terminal', null, '/terminal.html', 'terminal'],
  ['station', 'Máy trạm', null, '/station.html', 'station'],
  ['apps', 'Ứng dụng', null, '/apps.html', null],
];
const item = ([id, label, view, href, pg]) => {
  const on = pg === page && !(onChat && id !== 'chat' && view) ? ' class="on"' : '';
  const attr = onChat && view ? `data-view="${view}"` : `href="${href}"`;
  return `<a ${attr}${on} data-nav="${id}"${id === 'code' ? ' id="toCode"' : id === 'apps' ? ' id="toApps"' : ''}><span class="i">${ICON[id]}</span><span class="lb">${label}</span></a>`;
};
const toolsOpen = store.get('studio.tools', false) || TOOLS.some((t) => t[4] === page);
nav.innerHTML = MAIN.map(item).join('') +
  `<details class="navmore"${toolsOpen ? ' open' : ''}><summary><span class="i">${ICON.more}</span><span class="lb">Công cụ</span></summary>${TOOLS.map(item).join('')}</details>`;
const det = nav.querySelector('.navmore');
det.addEventListener('toggle', () => store.set('studio.tools', det.open));
// trong chat: mục đang mở nằm trong "Công cụ" thì mở nhóm cho thấy
if (onChat) new MutationObserver(() => { if (det.querySelector('a.on') && !det.open) det.open = true; }).observe(det, { subtree: true, attributes: true, attributeFilter: ['class'] });

// ---------- thu gọn thanh trái ----------
const rail = nav.closest('.rail');
const brand = rail && rail.querySelector('.brand');
// thanh trái sáng ở giao diện sáng: dùng logo chữ tối
const wm = brand && brand.querySelector('img.wm');
if (wm) { const mq = window.matchMedia('(prefers-color-scheme: dark)'); const set = () => { wm.src = mq.matches ? '/brand/socin-logo-dark.svg' : '/brand/socin-logo.svg'; }; set(); mq.addEventListener && mq.addEventListener('change', set); }
if (brand) {
  const b = document.createElement('button'); b.className = 'railtog'; b.type = 'button'; b.title = 'Thu gọn thanh bên'; b.setAttribute('aria-label', 'Thu gọn thanh bên'); b.innerHTML = ICON.side;
  b.onclick = () => setRail(false); brand.appendChild(b);
}
const open = document.createElement('button'); open.className = 'railopen'; open.type = 'button'; open.title = 'Mở thanh bên'; open.setAttribute('aria-label', 'Mở thanh bên'); open.innerHTML = ICON.side;
open.onclick = () => setRail(true);
const place = () => { const top = document.querySelector('.main .top'); if (top) top.prepend(open); else document.body.appendChild(open); };
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', place); else place();
const mobile = () => window.matchMedia('(max-width: 900px)').matches;
function setRail(v) {
  if (mobile()) { document.body.classList.toggle('rail-show', v); return; }
  document.body.classList.toggle('rail-off', !v); store.set('studio.rail', v);
}
if (store.get('studio.rail', true) === false) document.body.classList.add('rail-off');
// điện thoại: bấm một mục thì đóng thanh trái
if (rail) rail.addEventListener('click', (e) => { if (mobile() && e.target.closest('a[data-view],a[href],.chatlist .ci')) document.body.classList.remove('rail-show'); });
})();
