// Test xem trực tiếp artifact / khối mã (public/artview.js): nhận loại khối, tách khối mã, trang srcdoc cho HTML, SVG, Mermaid, React.
// Phần trình duyệt (Playwright, nếu có) chạy trang trong iframe sandbox như Studio: HTML/SVG hiện được, mã không đọc được trang cha,
// thiếu mạng thì báo và hiện mã gốc. Có ARTVIEW_CDN_DIR (thư mục chứa gói npm đã giải nén) thì thử luôn Mermaid và React thật.
const fs = require('fs'); const path = require('path');
const V = require('./public/artview.js');
const P = require('./public/projcore.js');
let pass = 0, fail = 0; const ok = (c, m) => { c ? pass++ : (fail++, console.log('FAIL', m)); if (c) console.log('ok  ', m); };

ok(V.kindOf('html', '<div>x</div>') === 'html' && V.kindOf('svg', '<svg></svg>') === 'svg' && V.kindOf('html', '<svg viewBox="0 0 1 1"></svg>') === 'svg', 'nhận khối html / svg');
ok(V.kindOf('mermaid', 'graph TD; A-->B') === 'mermaid' && V.kindOf('', 'flowchart LR\n A-->B') === 'mermaid' && V.kindOf('', 'sequenceDiagram\nA->>B: hi') === 'mermaid', 'nhận sơ đồ Mermaid (có hoặc không ghi tên)');
ok(V.kindOf('jsx', 'export default function App(){return <b/>}') === 'react' && V.kindOf('js', 'export default function App() { return (<div/>); }') === 'react', 'nhận thành phần React');
ok(V.kindOf('js', 'console.log(1)') === null && V.kindOf('python', 'print(1)') === null && V.kindOf('html', '  ') === null && V.kindOf('', 'chữ thường') === null, 'mã thường không có nút xem trước');
const bl = V.codeBlocks('Đây:\n```html\n<h1>A</h1>\n```\nvà\n```python\nprint(1)\n```\nđang chạy ```mermaid\ngraph TD');
ok(bl.length === 2 && bl[0].kind === 'html' && bl[0].code === '<h1>A</h1>\n' && bl[1].kind === null, 'tách khối mã, bỏ khối chưa đóng khi đang chạy chữ');
ok(V.titleFor('html', '<title>Trang bán hàng</title>') === 'Trang bán hàng' && V.titleFor('react', 'function Counter(){}') === 'Counter' && /Sơ đồ flowchart/.test(V.titleFor('mermaid', 'flowchart LR')), 'đặt tên khi lưu artifact');
const sm = V.srcdoc('mermaid', 'graph TD\nA["</script><script>alert(1)</script>"]-->B');
ok(!/<\/script><script>alert/.test(sm) && /securityLevel:'strict'/.test(sm) && sm.includes(V.CDN.mermaid), 'Mermaid: mã nhúng không phá được thẻ script, chế độ strict');
ok(V.srcdoc('html', '<p>x</p>').startsWith('<!doctype html>') && V.srcdoc('html', '<!doctype html><html><body>y</body></html>') === '<!doctype html><html><body>y</body></html>', 'HTML: thêm khung trang khi chỉ có đoạn, giữ nguyên trang đầy đủ');
ok(V.srcdoc('react', 'export default function App(){return <b>hi</b>}').includes(V.CDN.babel), 'React: nạp React + Babel');
ok(P.guessKind('flowchart LR\nA-->B') === 'mermaid' && P.guessKind('import x from "react";\nexport default function App() {\n  return (<div/>);\n}') === 'react' && P.ART_KINDS.mermaid && P.ART_KINDS.react, 'artifact có thêm loại Mermaid và React');

(async () => {
  let pw; try { pw = require('playwright'); } catch { console.log('(bỏ qua phần trình duyệt: không có Playwright)'); return done(); }
  const cdnDir = process.env.ARTVIEW_CDN_DIR;
  const local = cdnDir && {
    [V.CDN.mermaid]: path.join(cdnDir, 'mermaid-11.4.1/package/dist/mermaid.min.js'),
    [V.CDN.react]: path.join(cdnDir, 'react-18.3.1/package/umd/react.production.min.js'),
    [V.CDN.reactDom]: path.join(cdnDir, 'react-dom-18.3.1/package/umd/react-dom.production.min.js'),
    [V.CDN.babel]: path.join(cdnDir, 'babel-standalone-7.26.4/package/babel.min.js'),
  };
  const browser = await pw.chromium.launch();
  const page = await browser.newPage();
  await page.route('**/*', (r) => { const u = r.request().url(); if (local && local[u] && fs.existsSync(local[u])) return r.fulfill({ body: fs.readFileSync(local[u]), contentType: 'text/javascript' }); if (/^https?:/.test(u)) return r.abort(); return r.continue(); });
  await page.setContent('<html><body><script>window.SECRET="khoa-studio";</script></body></html>');
  const frame = async (kind, code) => {
    await page.evaluate(({ doc }) => { document.querySelectorAll('iframe').forEach((f) => f.remove()); const f = document.createElement('iframe'); f.setAttribute('sandbox', 'allow-scripts'); f.style.width = '600px'; f.style.height = '400px'; f.srcdoc = doc; document.body.append(f); }, { doc: V.srcdoc(kind, code) });
    await page.waitForTimeout(kind === 'react' || kind === 'mermaid' ? 2500 : 400);
    return page.frames().find((f) => f !== page.mainFrame());
  };
  let f = await frame('html', '<h1 id="t">Xin chào</h1><script>document.getElementById("t").dataset.parent = (()=>{try{return String(parent.SECRET)}catch(e){return "chặn"}})();</script>');
  ok((await f.textContent('#t')) === 'Xin chào' && (await f.getAttribute('#t', 'data-parent')) === 'chặn', 'HTML chạy trong khung cách ly: không đọc được biến của Studio');
  f = await frame('svg', '<svg width="40" height="40"><circle id="c" cx="20" cy="20" r="10"/></svg>');
  ok(!!(await f.$('svg #c')), 'SVG hiện trong khung');
  if (!local) {
    f = await frame('mermaid', 'graph TD\nA-->B');
    ok(/Không tải được thư viện Mermaid/.test(await f.textContent('body')) && /graph TD/.test(await f.textContent('body')), 'Mermaid không có mạng: báo và hiện mã gốc');
    f = await frame('react', 'export default function App(){return <b>hi</b>}');
    ok(/Không tải được React/.test(await f.textContent('body')), 'React không có mạng: báo và hiện mã gốc');
  } else {
    f = await frame('mermaid', 'flowchart LR\n  A[Khách hỏi] --> B{Còn hàng?}\n  B -->|Có| C[Chốt đơn]\n  B -->|Không| D[Báo hết]');
    ok(!!(await f.$('#d svg')) && /Chốt đơn/.test(await f.textContent('#d')), 'Mermaid thật: vẽ được sơ đồ có chữ tiếng Việt');
    f = await frame('mermaid', 'graph TD\nA-->');
    ok(/Sơ đồ lỗi/.test(await f.textContent('body')), 'Mermaid sai cú pháp: báo lỗi kèm mã');
    f = await frame('react', "import React, { useState } from 'react';\nexport default function Counter() {\n  const [n, setN] = useState(0);\n  return (<button id=\"b\" onClick={() => setN(n + 1)}>Đếm {n}</button>);\n}");
    await f.click('#b'); await f.click('#b');
    ok((await f.textContent('#b')) === 'Đếm 2', 'React thật: thành phần có state chạy, bấm được');
    f = await frame('react', 'type P = { x: number };\nconst App = () => { const p: P = { x: 3 }; return <i id="i">{p.x}</i>; };\nexport default App;');
    ok((await f.textContent('#i')) === '3', 'React viết TypeScript, export default ở cuối');
    f = await frame('react', 'export default function App(){ return <div>{undefinedThing.x}</div> }');
    ok(/Lỗi/.test(await f.textContent('body')), 'React lỗi khi chạy: báo lỗi trong khung, không treo');
  }
  await browser.close();
  done();
})().catch((e) => { console.error(e); process.exit(1); });

function done() { console.log(`\n${pass} đạt, ${fail} lỗi`); process.exit(fail ? 1 : 0); }
