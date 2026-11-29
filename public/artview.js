// Xem trực tiếp artifact và khối mã trong chat (Socin Studio): HTML, SVG, sơ đồ Mermaid, thành phần React.
// Mọi bản xem chạy trong iframe sandbox="allow-scripts" (không cùng nguồn gốc): mã của AI không đọc được Studio, khoá, file hay localStorage.
// Mermaid / React tải thư viện từ CDN (cần mạng lần đầu); không có mạng thì hiện mã gốc kèm lời báo.
// Học ý tưởng từ LibreChat (artifact xem trực tiếp) và LobeChat; mã tự viết, hàm thuần dùng chung trình duyệt và Node để test.
(function (root, factory) {
  const m = factory();
  if (typeof module === 'object' && module.exports) module.exports = m; else root.ArtView = m;
})(typeof self !== 'undefined' ? self : this, function () {
  const CDN = {
    mermaid: 'https://cdn.jsdelivr.net/npm/mermaid@11.4.1/dist/mermaid.min.js',
    react: 'https://unpkg.com/react@18.3.1/umd/react.production.min.js',
    reactDom: 'https://unpkg.com/react-dom@18.3.1/umd/react-dom.production.min.js',
    babel: 'https://unpkg.com/@babel/standalone@7.26.4/babel.min.js',
  };
  const KINDS = { html: 'Trang HTML', svg: 'Hình SVG', mermaid: 'Sơ đồ Mermaid', react: 'Thành phần React' };
  const MERMAID_START = /^\s*(graph\s+(TD|TB|BT|RL|LR)|flowchart\b|sequenceDiagram|classDiagram|stateDiagram(-v2)?|erDiagram|gantt|pie\b|mindmap|timeline|journey|gitGraph|quadrantChart|xychart-beta|block-beta)/;
  const isReact = (code) => /export\s+default\b/.test(code) && /return\s*\(?\s*</.test(code) || /\bReact\.|from\s+['"]react['"]/.test(code) && /<[A-Za-z][\w.]*[\s/>]/.test(code);

  /** Khối mã ```lang có xem trước được không: 'html' | 'svg' | 'mermaid' | 'react' | null. */
  function kindOf(lang, code) {
    const l = String(lang || '').trim().toLowerCase(); const c = String(code || '');
    if (!c.trim()) return null;
    if (l === 'mermaid' || l === 'mmd') return 'mermaid';
    if (l === 'svg' || (l === 'xml' && /^\s*<svg[\s>]/i.test(c))) return 'svg';
    if (l === 'html' || l === 'htm') return /^\s*<svg[\s>]/i.test(c) ? 'svg' : 'html';
    if (['jsx', 'tsx', 'react'].includes(l)) return 'react';
    if (['js', 'javascript', 'ts', 'typescript'].includes(l) && isReact(c)) return 'react';
    if (!l && MERMAID_START.test(c)) return 'mermaid';
    if (!l && /^\s*(<!doctype html|<html[\s>])/i.test(c)) return 'html';
    return null;
  }

  /** Các khối mã trong một câu trả lời (theo thứ tự), kèm loại xem trước. Khối chưa đóng (đang chạy chữ) bị bỏ qua. */
  function codeBlocks(text) {
    const parts = String(text || '').split(/```/); const out = [];
    for (let i = 1; i < parts.length - 1; i += 2) {
      const b = parts[i]; const nl = b.indexOf('\n');
      const lang = nl >= 0 ? b.slice(0, nl).trim() : ''; const code = nl >= 0 ? b.slice(nl + 1) : b;
      out.push({ index: out.length, lang, code, kind: kindOf(lang, code) });
    }
    return out;
  }

  const escText = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  // Trong <script> nội tuyến: chặn "</script" làm vỡ thẻ.
  const jsStr = (s) => JSON.stringify(String(s)).replace(/<\/(script)/gi, '<\\/$1').replace(/<!--/g, '<\\!--').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
  const BASE_CSS = 'body{margin:0;font:14px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif;color:#0d1b2a;background:#fff}.err{color:#b42318;white-space:pre-wrap;padding:12px;font:12px/1.5 ui-monospace,monospace}';
  const OFFLINE = (what) => `<p class="err">Không tải được ${what} (cần mạng). Mã gốc:</p>`;

  /** Toàn bộ trang cho iframe srcdoc. */
  function srcdoc(kind, code) {
    const c = String(code || '');
    if (kind === 'html') return /<html[\s>]|<!doctype/i.test(c) ? c : `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><body>${c}</body>`;
    if (kind === 'svg') return `<!doctype html><meta charset="utf-8"><style>${BASE_CSS}body{display:grid;place-items:center;min-height:100vh}svg{max-width:100%;height:auto}</style><body>${c}</body>`;
    if (kind === 'mermaid') {
      return `<!doctype html><meta charset="utf-8"><style>${BASE_CSS}body{padding:16px}#d svg{max-width:100%;height:auto}</style><body><div id="d"></div>
<script src="${CDN.mermaid}"></script>
<script>(async()=>{const src=${jsStr(c)};const d=document.getElementById('d');
if(!window.mermaid){d.innerHTML=${jsStr(OFFLINE('thư viện Mermaid'))};const p=document.createElement('pre');p.className='err';p.textContent=src;d.append(p);return;}
try{mermaid.initialize({startOnLoad:false,securityLevel:'strict',theme:'default'});const r=await mermaid.render('m'+Date.now(),src);d.innerHTML=r.svg;}
catch(e){const p=document.createElement('pre');p.className='err';p.textContent='Sơ đồ lỗi: '+(e&&e.message||e)+'\\n\\n'+src;d.replaceChildren(p);}})();</script>`;
    }
    if (kind === 'react') {
      // Bỏ import (React có sẵn toàn cục), export default → gắn vào App để hiển thị.
      return `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${BASE_CSS}</style><body><div id="root"></div>
<script src="${CDN.react}"></script><script src="${CDN.reactDom}"></script><script src="${CDN.babel}"></script>
<script>(()=>{const src=${jsStr(c)};const root=document.getElementById('root');
const show=(m)=>{const p=document.createElement('pre');p.className='err';p.textContent=m;root.replaceChildren(p);};
if(!window.React||!window.ReactDOM||!window.Babel){root.innerHTML=${jsStr(OFFLINE('React'))};const p=document.createElement('pre');p.className='err';p.textContent=src;root.append(p);return;}
window.onerror=(m)=>{show('Lỗi khi chạy: '+m);};
try{let code=src.replace(/^\\s*import\\s+[^;]*?from\\s+['"][^'"]+['"];?\\s*$/gm,'').replace(/^\\s*import\\s+['"][^'"]+['"];?\\s*$/gm,'');
let name='';code=code.replace(/export\\s+default\\s+function\\s+([A-Za-z_$][\\w$]*)/,(m,n)=>{name=n;return 'function '+n;})
.replace(/export\\s+default\\s+class\\s+([A-Za-z_$][\\w$]*)/,(m,n)=>{name=n;return 'class '+n;})
.replace(/export\\s+default\\s+([A-Za-z_$][\\w$]*)\\s*;?\\s*$/m,(m,n)=>{name=n;return '';})
.replace(/export\\s+default\\s+/,'const __App = ');if(!name&&/const __App =/.test(code))name='__App';
code=code.replace(/^\\s*export\\s+(?=(const|let|function|class)\\b)/gm,'');
if(!name){const m=code.match(/function\\s+(App|[A-Z][\\w$]*)\\s*\\(/)||code.match(/const\\s+(App|[A-Z][\\w$]*)\\s*=/);name=m?m[1]:'';}
if(!name){show('Không thấy thành phần để hiển thị (cần export default hoặc function App).');return;}
const out=Babel.transform('const {useState,useEffect,useMemo,useRef,useCallback,useReducer,useContext,createContext,Fragment}=React;\\n'+code+'\\n;window.__C='+name+';',{presets:[['react',{runtime:'classic'}],['typescript',{isTSX:true,allExtensions:true}]],filename:'App.tsx'}).code;
(0,eval)(out);ReactDOM.createRoot(root).render(React.createElement(window.__C));}catch(e){show('Lỗi mã: '+(e&&e.message||e));}})();</script>`;
    }
    return `<!doctype html><meta charset="utf-8"><style>${BASE_CSS}</style><pre class="err">${escText(c)}</pre>`;
  }

  /** Tên gợi ý khi lưu khối mã thành artifact. */
  function titleFor(kind, code) {
    const c = String(code || '');
    const t = (/<title>([^<]{1,80})<\/title>/i.exec(c) || /<h1[^>]*>([^<]{1,80})<\/h1>/i.exec(c) || [])[1];
    if (t) return t.trim();
    if (kind === 'react') { const m = /(?:function|const|class)\s+([A-Z][\w$]*)/.exec(c); if (m) return m[1]; }
    if (kind === 'mermaid') { const m = MERMAID_START.exec(c); return 'Sơ đồ ' + (m ? m[1].split(/\s/)[0] : ''); }
    return KINDS[kind] || 'Artifact';
  }

  return { CDN, KINDS, kindOf, codeBlocks, srcdoc, titleFor };
});
